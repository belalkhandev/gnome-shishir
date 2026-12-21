import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Background from 'resource:///org/gnome/shell/ui/background.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const AXES = {
    [St.Side.BOTTOM]: [1, 0, 0, 1],
    [St.Side.TOP]: [1, 0, 0, -1],
    [St.Side.RIGHT]: [0, 1, 1, 0],
    [St.Side.LEFT]: [0, 1, -1, 0],
};
const NOTHING = [0, 0, 0, 0];
const CORNER = 24;
const FROST_ROOM = 60;

const GLASS = `
uniform sampler2D tex;
uniform vec4 area;
uniform vec4 axes;
uniform vec4 bar;
uniform vec4 lens;
uniform vec4 win;
uniform vec4 winfx;
uniform vec4 lamp;
uniform float border;
uniform float round;
uniform float calm;
uniform float mood;
float rbox(vec2 p,vec4 b,float r){vec2 q=abs(p-b.xy)-b.zw+vec2(r);return length(max(q,vec2(0.0)))+min(max(q.x,q.y),0.0)-r;}
float melt(float a,float b,float k){float h=max(k-abs(a-b),0.0)/k;return min(a,b)-h*h*k*0.25;}
float field(vec2 p){
float d=rbox(p,bar,min(bar.w,round));
if(lens.z>1.0)d=melt(d,rbox(p,lens,min(lens.z,lens.w)),16.0);
if(win.z>1.0)d=melt(d,rbox(p,win,winfx.x),34.0);
return d;}
vec3 look(vec2 p){
vec2 real=vec2(axes.x*p.x+axes.z*p.y,axes.y*p.x+axes.w*p.y);
return texture2D(tex,(clamp(real,area.xy+vec2(2.5),area.xy+area.zw-vec2(1.5))-area.xy)/area.zw).rgb;}
float brightness(vec3 c){return dot(c,vec3(0.3,0.59,0.11));}
vec3 hold(vec3 c,float low,float room){
float b=brightness(c);
return b>low?c*(low+room*(1.0-exp((low-b)/room)))/b:c;}
float behind(){
float sum=0.0;
for(int i=0;i<12;i++)sum+=brightness(look(bar.xy+vec2(bar.z*(float(i)-5.5)/6.0,bar.w*(mod(float(i),3.0)-1.0)*0.7)));
return sum/12.0;}
vec4 glass(vec2 p){
float d=field(p);
if(d>16.0)return vec4(0.0);
float solid=0.0;
if(win.z>1.0&&rbox(p,win,winfx.x)<rbox(p,bar,min(bar.w,round)))solid=winfx.y;
float live=1.0-solid;
float body=smoothstep(0.7,-0.7,d);
float dusk=mood>0.0?mood*live*smoothstep(0.3,0.75,behind()):0.0;
float shadow=0.30*exp(-max(d,0.0)/5.0)*live*border*(1.0+dusk);
vec2 n=vec2(field(p+vec2(1.0,0.0))-field(p-vec2(1.0,0.0)),field(p+vec2(0.0,1.0))-field(p-vec2(0.0,1.0)));
n=n/max(length(n),0.001);
float depth=max(-d,0.0);
float slope=pow(1.0-clamp(depth/20.0,0.0,1.0),2.0);
vec2 bend=-n*slope*34.0;
bend*=live;
float soft=1.6*live;
vec3 c=vec3(0.0);
for(int i=0;i<4;i++){
vec2 o=vec2(i<2?-soft:soft,(i==0||i==2)?-soft:soft);
c.r+=look(p+bend*0.94+o).r;c.g+=look(p+bend+o).g;c.b+=look(p+bend*1.07+o).b;}
c*=0.25;
float grey=brightness(c);
c=mix(c,mix(vec3(grey),c,1.25)*0.88+vec3(0.13),live);
c=mix(c,hold(c,0.16,0.10),calm);
c=mix(c,hold(c,0.16,0.30)*(1.0-0.16*clamp((p.y-bar.y)/bar.w,-1.0,1.0)),dusk);
float rim=smoothstep(2.6,0.2,depth)*border;
float lit=pow(abs(dot(vec2(axes.x*n.x+axes.z*n.y,axes.y*n.x+axes.w*n.y),normalize(vec2(-0.45,-0.9)))),2.5);
c+=vec3(rim*(0.16+0.75*lit)*live);
c+=vec3(slope*0.10*max(-n.y,0.0)*live);
if(lamp.z>0.0){
float high=bar.y-bar.w;
float onbar=smoothstep(high-34.0,high-8.0,p.y)*live*lamp.z;
float up=clamp((bar.y+bar.w-p.y)/(2.0*bar.w),0.0,1.0);
float dx=p.x-lamp.x;
vec3 split=vec3(dx+9.0,dx,dx-9.0);
vec3 fan=exp(-split*split/(700.0+3800.0*up))*(0.30+0.70*exp(-up*up*9.0));
float w1=sin(p.x*0.10+sin(p.y*0.12+lamp.w*1.1)*1.7+lamp.w*0.9);
float w2=sin(p.x*0.065-p.y*0.15-lamp.w*1.4);
float web=pow(1.0-0.5*abs(w1+w2),7.0);
c+=fan*(0.20+0.42*web)*onbar;
c+=exp(-split*split/6500.0)*(rim*0.85+slope*0.20)*onbar;
c+=vec3(rim*0.30*exp(-abs(dx)/190.0))*onbar;
}
float a=max(body,shadow*(1.0-body));
return vec4(min(c,vec3(1.0))*body,a);}
`;
const PAINT = `
vec2 real=area.xy+cogl_tex_coord_in[0].xy*area.zw;
cogl_color_out=glass(vec2(axes.x*real.x+axes.y*real.y,axes.z*real.x+axes.w*real.y))*cogl_color_in.a;
`;

export function isDark() {
    return St.Settings.get().color_scheme === St.SystemColorScheme.PREFER_DARK;
}

export function toGlass(side, x, y) {
    const [a, b, c, d] = AXES[side];
    return [a * x + b * y, c * x + d * y];
}

export function fromGlass(side, u, v) {
    const [a, b, c, d] = AXES[side];
    return [a * u + c * v, b * u + d * v];
}

export function rectToGlass(side, {x, y, width, height}) {
    const [u, v] = toGlass(side, x + width / 2, y + height / 2);
    const upright = side === St.Side.BOTTOM || side === St.Side.TOP;
    return upright ? [u, v, width / 2, height / 2] : [u, v, height / 2, width / 2];
}

const GlassEffect = GObject.registerClass({
    GTypeName: 'ShishirGlassEffect',
}, class GlassEffect extends Shell.GLSLEffect {
    vfunc_build_pipeline() {
        this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT, GLASS, PAINT, true);
    }

    set(values) {
        this._places ??= {};
        for (const [name, value] of Object.entries(values)) {
            this._places[name] ??= this.get_uniform_location(name);
            this.set_uniform_float(this._places[name], value.length, value);
        }
        this.queue_repaint();
    }
});

class Wallpaper {
    constructor() {
        this._users = 0;
    }

    copy() {
        if (this._users++ === 0)
            this._open();
        return new Clutter.Clone({source: this._group});
    }

    release() {
        if (--this._users === 0)
            this._close();
    }

    _open() {
        this._group = new Clutter.Actor({visible: false, reactive: false});
        Main.layoutManager.uiGroup.add_child(this._group);
        Main.layoutManager.connectObject('monitors-changed', () => this._fill(), this);
        this._managers = [];
        this._fill();
    }

    _fill() {
        this._empty();
        this._managers = Main.layoutManager.monitors.map(({index}) =>
            new Background.BackgroundManager({container: this._group, monitorIndex: index}));
        this._group.set_size(global.stage.width, global.stage.height);
    }

    _empty() {
        for (const manager of this._managers)
            manager.destroy();
        this._managers = [];
    }

    _close() {
        Main.layoutManager.disconnectObject(this);
        this._empty();
        this._group.destroy();
        this._group = null;
    }
}

const wallpaper = new Wallpaper();

export const Glass = GObject.registerClass({
    GTypeName: 'ShishirGlass',
}, class Glass extends Clutter.Actor {
    _init(side) {
        super._init({reactive: false, clip_to_allocation: true});
        this._side = side;
        this._scene = new Clutter.Actor();
        this._scene.add_child(wallpaper.copy());
        this._windows = new Clutter.Actor();
        this._scene.add_child(this._windows);
        this._frost = new Clutter.Actor({clip_to_allocation: true});
        this._frost.add_child(this._scene);
        this.add_child(this._frost);

        this._effect = new GlassEffect();
        this.add_effect(this._effect);
        this._effect.set({
            axes: AXES[side],
            round: [CORNER],
            lens: NOTHING,
            win: NOTHING,
            winfx: NOTHING,
            lamp: NOTHING,
            calm: [0],
            mood: [0],
        });

        global.display.connectObject('restacked', () => this._copyWindows(), this);
        this._copyWindows();
        this.connect('destroy', () => {
            this.gone = true;
            wallpaper.release();
        });
    }

    _copyWindows() {
        const sources = this._sources();
        const same = sources.length === this._copied?.length &&
            sources.every(([, source], i) => source === this._copied[i]);
        if (same)
            return;
        this._copied = sources.map(([, source]) => source);
        this._windows.destroy_all_children();
        const sync = GObject.BindingFlags.SYNC_CREATE;
        for (const [actor, source] of sources) {
            const copy = new Clutter.Clone({source});
            actor.bind_property('x', copy, 'translation-x', sync);
            actor.bind_property('y', copy, 'translation-y', sync);
            actor.bind_property('visible', copy, 'visible', sync);
            actor.bind_property('opacity', copy, 'opacity', sync);
            this._windows.add_child(copy);
        }
    }

    _sources() {
        return global.get_window_actors().map(actor => [actor, actor]);
    }

    cover({x, y, width, height}, origin = {x: 0, y: 0}) {
        const left = Math.floor(x);
        const top = Math.floor(y);
        const wide = Math.ceil(x + width) - left;
        const high = Math.ceil(y + height) - top;
        const key = [left, top, wide, high, origin.x, origin.y].join();
        if (key === this._key)
            return;
        this._key = key;
        this.set_position(left - origin.x, top - origin.y);
        this.set_size(wide, high);
        const stage = {right: global.stage.width, bottom: global.stage.height};
        const startX = Math.max(left - FROST_ROOM, 0);
        const startY = Math.max(top - FROST_ROOM, 0);
        this._frost.set_position(startX - left, startY - top);
        this._frost.set_size(
            Math.max(Math.min(left + wide + FROST_ROOM, stage.right) - startX, 1),
            Math.max(Math.min(top + high + FROST_ROOM, stage.bottom) - startY, 1));
        this._scene.set_translation(-startX, -startY, 0);
        this._front?.set_position(-left, -top);
        this._effect.set({area: [left - 2, top - 2, wide + 3, high + 3]});
    }

    set(values) {
        this._effect.set(values);
    }

    frost(radius) {
        const wanted = Math.round(radius);
        if (wanted === this._radius)
            return;
        this._radius = wanted;
        if (!this._blur) {
            this._blur = new Shell.BlurEffect({mode: Shell.BlurMode.ACTOR, brightness: 1});
            this._frost.add_effect(this._blur);
        }
        this._blur.radius = Math.max(wanted, 1);
        this._blur.enabled = wanted > 0;
    }

    carry(actor, frame) {
        this._actor = actor;
        this._frame = frame;
        this._cargo = new Clutter.Clone({source: actor});
        this._front = new Clutter.Actor();
        this._front.add_child(this._cargo);
        this.add_child(this._front);
    }

    moveCargo([u, v, halfAlong, halfOut], radius, solid, opacity) {
        const [x, y] = fromGlass(this._side, u, v);
        const upright = this._side === St.Side.BOTTOM || this._side === St.Side.TOP;
        const [halfX, halfY] = upright ? [halfAlong, halfOut] : [halfOut, halfAlong];
        const scaleX = Math.max(halfX * 2 / this._frame.width, 0.001);
        const scaleY = Math.max(halfY * 2 / this._frame.height, 0.001);
        this._cargo.set_scale(scaleX, scaleY);
        this._cargo.set_position(
            x - halfX - (this._frame.x - this._actor.x) * scaleX,
            y - halfY - (this._frame.y - this._actor.y) * scaleY);
        this._cargo.opacity = 255 * opacity;
        this._effect.set({win: [u, v, halfAlong, halfOut], winfx: [radius, solid, 0, 0]});
    }
});

export const TitleGlass = GObject.registerClass({
    GTypeName: 'ShishirTitleGlass',
}, class TitleGlass extends Glass {
    _init(owner) {
        this._owner = owner;
        super._init(St.Side.BOTTOM);
    }

    _sources() {
        const actors = global.get_window_actors();
        return actors.slice(0, Math.max(actors.indexOf(this._owner), 0))
            .map(actor => [actor, actor.get_children().find(child => !(child instanceof Glass))])
            .filter(([, surface]) => surface);
    }
});
