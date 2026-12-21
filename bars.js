import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Glass, TitleGlass, isDark, rectToGlass} from './water.js';

const TITLE_HEIGHT = 46;
const CORNER = 15;
const UNFOCUSED = 0.6;
const FILES = /nautilus/i;
const GNOME_APP = /^org\.gnome\./i;
const PICTURES = /loupe|eog|totem|showtime|celluloid|clapper|evince|papers|shotwell|photos|gimp|inkscape|snapshot|cheese|boxes|virt|remmina|connections|epiphany|firefox|thunderbird|libreoffice/i;
const PANEL_SHADE = 'background-color: rgba(0, 0, 0, 0.28);';
const PANEL_SHADOW = 8;
const PANEL_BLUR = 0.3;
const BEYOND = 60;

const CLEAR = `
uniform sampler2D tex;
uniform vec2 size;
uniform vec4 frame;
uniform vec4 amount;
vec3 sampleAt(float x){return texture2D(tex,(vec2(frame.x+frame.z*x,frame.y+4.0)+vec2(2.0))/(size+vec2(3.0))).rgb;}
float gapTo(vec3 a,vec3 b){vec3 gap=abs(a-b);return max(gap.r,max(gap.g,gap.b));}
vec4 clear(vec2 uv){
vec4 c=texture2D(tex,uv);
vec2 p=uv*(size+vec2(3.0))-vec2(2.0)-frame.xy;
if(p.x<0.0||p.x>frame.z||p.y<0.0||p.y>frame.w||c.a<0.02)return c;
vec3 left=sampleAt(0.06),middle=sampleAt(0.5),right=sampleAt(0.94);
float toLeft=gapTo(c.rgb,left),toMiddle=gapTo(c.rgb,middle),toRight=gapTo(c.rgb,right);
float gap=min(toLeft,min(toMiddle,toRight));
vec3 base=gap==toRight?right:(gap==toMiddle?middle:left);
bool beside=toLeft<toRight-0.004;
float below=beside?amount.y:amount.z;
float see=mix(amount.x,below,smoothstep(amount.w-8.0,amount.w,p.y));
float light=smoothstep(0.45,0.92,dot(base,vec3(0.3,0.59,0.11)));
see*=1.0-0.78*light;
float cut=see*(1.0-smoothstep(0.02,0.42,gap))*c.a;
return vec4(max(c.rgb-base*cut,vec3(0.0)),c.a-cut);}
`;

const ClearEffect = GObject.registerClass({
    GTypeName: 'VelvetClearEffect',
}, class ClearEffect extends Shell.GLSLEffect {
    vfunc_build_pipeline() {
        this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT, CLEAR,
            'cogl_color_out=clear(cogl_tex_coord_in[0].xy)*cogl_color_in.a;', true);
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

export class PanelGlass {
    constructor(settings) {
        this._settings = settings;
        this._box = Main.layoutManager.panelBox;
        this._style = Main.panel.style;
        this._glass = new Glass(St.Side.TOP);
        this._box.get_parent().insert_child_below(this._glass, this._box);

        this._box.connectObject(
            'notify::visible', () => this._sync(),
            'notify::allocation', () => this._syncSoon(), this);
        Main.layoutManager.connectObject('monitors-changed', () => this._sync(), this);
        Main.overview.connectObject(
            'showing', () => this._sync(),
            'hidden', () => this._sync(), this);
        settings.connectObject(
            'changed::border', () => this._sync(),
            'changed::blur', () => this._sync(), this);
        this._sync();
    }

    destroy() {
        this._settings.disconnectObject(this);
        this._box.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        Main.overview.disconnectObject(this);
        if (this._later)
            global.compositor.get_laters().remove(this._later);
        Main.panel.style = this._style;
        if (!this._glass.gone)
            this._glass.destroy();
    }

    _syncSoon() {
        this._later ||= global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._later = 0;
            this._sync();
            return false;
        });
    }

    _sync() {
        if (this._glass.gone)
            return;
        const {x, y, width, height} = this._box;
        const shown = this._box.visible && !Main.overview.visible && width > 0 && height > 0;
        this._glass.visible = shown;
        Main.panel.style = shown ? PANEL_SHADE : this._style;
        if (!shown)
            return;
        this._glass.frost(this._settings.get_int('blur') * PANEL_BLUR);
        this._glass.cover({x, y, width, height: height + PANEL_SHADOW});
        this._glass.set({
            bar: rectToGlass(St.Side.TOP, {
                x: x - BEYOND,
                y: y - BEYOND,
                width: width + BEYOND * 2,
                height: height + BEYOND,
            }),
            border: [this._settings.get_double('border')],
        });
    }
}

function isDialog(window) {
    const type = window.get_window_type();
    return type === Meta.WindowType.DIALOG || type === Meta.WindowType.MODAL_DIALOG;
}

class WindowGlass {
    constructor(actor, settings) {
        this._actor = actor;
        this._window = actor.meta_window;
        this._settings = settings;
        this._surface = actor.get_first_child();
        this._glass = new TitleGlass(actor);
        actor.insert_child_at_index(this._glass, 0);
        this._effect = new ClearEffect();
        this._surface.add_effect(this._effect);

        this._surface.connectObject('notify::allocation', () => this._mask(), this);
        this._window.connectObject(
            'position-changed', () => this.sync(),
            'size-changed', () => this.sync(),
            'notify::window-type', () => this.sync(),
            'notify::skip-taskbar', () => this.sync(),
            'notify::appears-focused', () => this.sync(),
            'notify::fullscreen', () => this.sync(),
            'notify::gtk-application-id', () => this.sync(),
            'notify::wm-class', () => this.sync(), this);
        this.sync();
    }

    destroy() {
        this._surface.disconnectObject(this);
        this._window.disconnectObject(this);
        this._surface.remove_effect(this._effect);
        this._glass.destroy();
    }

    _isPlainApp() {
        const id = this._window.get_gtk_application_id() ?? '';
        const name = this._window.get_wm_class() ?? '';
        return (id !== '' || GNOME_APP.test(name)) && !PICTURES.test(`${id} ${name}`);
    }

    _amounts() {
        const clear = this._settings.get_double('clear') *
            (this._window.appears_focused ? 1 : UNFOCUSED);
        const of = key => this._settings.get_boolean(key) ? clear : 0;
        const isFiles = FILES.test(this._window.get_wm_class() ?? '');
        if (isFiles)
            return [of('title-glass'), of('sidebar-glass'), of('folder-glass')];
        const inside = this._isPlainApp() ? of('window-glass') : 0;
        return [of('title-glass'), inside, inside];
    }

    _mask() {
        if (!this._shown)
            return;
        const {frame, buffer, amounts, height} = this._shown;
        this._effect.set({
            size: [buffer.width, buffer.height],
            frame: [
                frame.x - buffer.x - this._surface.x,
                frame.y - buffer.y - this._surface.y,
                frame.width,
                height,
            ],
            amount: [...amounts, TITLE_HEIGHT],
        });
    }

    sync() {
        const window = this._window;
        const frame = window.get_frame_rect();
        const buffer = window.get_buffer_rect();
        const isApp = isDialog(window) ||
            window.get_window_type() === Meta.WindowType.NORMAL && !window.skip_taskbar;
        const [title, beside, below] = this._amounts();
        const shown = isApp && title + beside + below > 0 && !window.is_fullscreen() &&
            frame.width > 0 && frame.height > TITLE_HEIGHT * 2;
        this._glass.visible = shown;
        this._effect.enabled = shown;
        this._shown = null;
        if (!shown)
            return;
        const {x, y, width} = frame;
        const whole = beside + below > 0;
        const height = whole ? frame.height : TITLE_HEIGHT;
        this._shown = {frame, buffer, height, amounts: [title, beside, below]};
        this._mask();
        this._glass.frost(this._settings.get_int('blur'));
        this._glass.cover({x, y, width, height}, buffer);
        this._glass.set({
            bar: rectToGlass(St.Side.BOTTOM, {x, y, width, height: whole ? height : height + BEYOND}),
            round: [window.maximized_horizontally || window.maximized_vertically ? 0 : CORNER],
            border: [this._settings.get_double('border')],
            calm: [isDark() ? 1 : 0],
        });
    }
}

export class WindowGlasses {
    constructor(settings) {
        this._settings = settings;
        this._glasses = new Map();
        global.window_manager.connectObject('map', (_wm, actor) => this._add(actor), this);
        const syncAll = () => {
            for (const glass of this._glasses.values())
                glass.sync();
        };
        settings.connectObject('changed', syncAll, this);
        St.Settings.get().connectObject('notify::color-scheme', syncAll, this);
        for (const actor of global.get_window_actors())
            this._add(actor);
    }

    destroy() {
        global.window_manager.disconnectObject(this);
        this._settings.disconnectObject(this);
        St.Settings.get().disconnectObject(this);
        for (const [actor, glass] of this._glasses) {
            actor.disconnectObject(this);
            glass.destroy();
        }
        this._glasses.clear();
    }

    _add(actor) {
        const window = actor.meta_window;
        if (this._glasses.has(actor) || !actor.get_first_child() || !window ||
            window.get_window_type() !== Meta.WindowType.NORMAL && !isDialog(window))
            return;
        this._glasses.set(actor, new WindowGlass(actor, this._settings));
        actor.connectObject('destroy', () => this._glasses.delete(actor), this);
    }
}
