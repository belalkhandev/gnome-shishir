import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {rectToGlass} from './water.js';

const CORNER = 14;

const clamp = value => Math.min(Math.max(value, 0), 1);
const mix = (from, to, t) => from + (to - from) * t;
const smooth = t => t * t * (3 - 2 * t);
const easeOut = t => 1 - (1 - t) ** 3;

function growth(presence, leaving, wobble) {
    if (leaving)
        return 1 - clamp((1 - presence) / 0.86) ** 2.2;
    if (presence < 0.16)
        return 0;
    const t = (presence - 0.16) / 0.84;
    return 1 - Math.exp(-6.5 * t) * Math.cos(wobble * t);
}

function pourAt(presence, leaving, home, source, corner) {
    const along = growth(presence, leaving, 8);
    const out = growth(presence, leaving, 10.5);
    const grown = clamp((along + out) / 2);
    const rise = easeOut(clamp(presence / 0.3));
    const halfAlong = mix(source.size * 0.34 * rise, home[2], along);
    const halfOut = mix(source.size * 0.4 * rise, home[3], out);
    const drop = source.out - rise * source.size * 1.15 * (1 - grown);
    return {
        box: [mix(source.along, home[0], grown), mix(drop, home[1], grown), halfAlong, halfOut],
        radius: mix(Math.min(halfAlong, halfOut), corner, smooth(clamp((grown - 0.3) / 0.7))),
        solid: smooth(clamp((presence - 0.42) / 0.5)),
        opacity: smooth(clamp((presence - 0.25) / 0.45)),
    };
}

export class WindowMotion {
    constructor(settings, findDock) {
        this._settings = settings;
        this._findDock = findDock;
        this._running = new Map();
        this._hooked = new Set();

        const wm = Main.wm;
        this._original = wm._shouldAnimateActor;
        wm._shouldAnimateActor = (actor, types) => {
            const animate = this._original.call(wm, actor, types);
            if (animate && St.Settings.get().enable_animations)
                this._hook(actor);
            return animate;
        };
        this._killId = global.window_manager.connect('kill-window-effects',
            (_wm, actor) => this._cancel(actor));
    }

    destroy() {
        delete Main.wm._shouldAnimateActor;
        if (Main.wm._shouldAnimateActor !== this._original)
            Main.wm._shouldAnimateActor = this._original;
        global.window_manager.disconnect(this._killId);
        for (const actor of [...this._hooked])
            this._unhook(actor);
        for (const run of [...this._running.values()])
            run.finish();
    }

    _hook(actor) {
        this._hooked.add(actor);
        actor.ease = params => {
            this._unhook(actor);
            const leaving = this._isLeaving(actor);
            const dock = leaving === null ? null : this._findDock(actor.meta_window);
            if (dock)
                this._start(actor, dock, leaving, params.onStopped);
            else
                actor.ease(params);
        };
    }

    _unhook(actor) {
        this._hooked.delete(actor);
        delete actor.ease;
    }

    _isLeaving(actor) {
        const wm = Main.wm;
        const normal = actor.meta_window?.get_window_type() === Meta.WindowType.NORMAL;
        if (wm._minimizing.has(actor))
            return true;
        if (wm._unminimizing.has(actor) || normal && wm._mapping.has(actor))
            return false;
        return null;
    }

    _start(actor, {motion, source}, leaving, onStopped) {
        this._cancel(actor);
        const window = actor.meta_window;
        const buffer = window.get_buffer_rect();
        const frame = window.get_frame_rect();
        const home = rectToGlass(motion.side, frame);
        const corner = window.maximized_horizontally || window.is_fullscreen() ? 0 : CORNER;

        actor.remove_all_transitions();
        actor.set_position(buffer.x, buffer.y);
        actor.set_pivot_point(0, 0);
        actor.set_scale(1, 1);
        actor.set_translation(0, 0, 0);
        actor.opacity = leaving ? 255 : 0;
        actor.show();

        const pane = motion.addPane(actor, frame);
        const fadeFrom = leaving ? 0.93 : 0.86;
        const pose = t => {
            const presence = leaving ? 1 - t : t;
            actor.opacity = 255 * clamp((presence - fadeFrom) / (1 - fadeFrom));
            if (pane.gone)
                return;
            const {box, radius, solid, opacity} = pourAt(presence, leaving, home, source, corner);
            pane.moveCargo(box, radius, solid, opacity);
        };

        const duration = Math.max(1, this._settings.get_uint(leaving ? 'close-duration' : 'open-duration') *
            St.Settings.get().slow_down_factor);
        const timeline = new Clutter.Timeline({actor: Main.layoutManager.uiGroup, duration});
        const stop = () => {
            this._running.delete(actor);
            timeline.stop();
            if (!pane.gone)
                motion.removePane(pane);
        };
        const destroyId = actor.connect('destroy', stop);
        const clear = () => {
            stop();
            actor.disconnect(destroyId);
            actor.opacity = 255;
        };
        const finish = () => {
            clear();
            onStopped?.(true);
        };
        timeline.connect('new-frame', () => pose(timeline.get_progress()));
        timeline.connect('completed', finish);
        this._running.set(actor, {clear, finish});

        pose(0);
        timeline.start();
    }

    _cancel(actor) {
        this._running.get(actor)?.clear();
    }
}
