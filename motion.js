import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Glass, fromGlass, isDark, rectToGlass, toGlass} from './water.js';

const FADE_MS = 75;
const FOLLOW_MS = 55;
const MELT = 18;
const ROOM = 50;
const FAR_AWAY = 100000;
const PANE_READY_FRAMES = 3;
const DOCK_BLUR = 0.3;

const clamp = (value, low, high) => Math.min(Math.max(value, low), high);

function pictureEnd(actor, side) {
    let picture = actor.icon?.icon ?? actor.icon;
    if (!picture || picture === actor)
        return 1;
    const {width, height} = picture;
    let x = 0;
    let y = 0;
    for (; picture && picture !== actor; picture = picture.get_parent()) {
        x += picture.allocation.x1;
        y += picture.allocation.y1;
    }
    switch (side) {
    case St.Side.TOP:
        return y / actor.height;
    case St.Side.LEFT:
        return x / actor.width;
    case St.Side.RIGHT:
        return (x + width) / actor.width;
    default:
        return (y + height) / actor.height;
    }
}

export class DockMotion {
    constructor(dock, dockSettings, settings, pulse, onDestroy) {
        this._dock = dock;
        this._dockSettings = dockSettings;
        this._dash = dock.dash;
        this._settings = settings;
        this._pulse = pulse;
        this._onDestroy = onDestroy;
        this._side = dock.position;
        this._upright = this._side === St.Side.TOP || this._side === St.Side.BOTTOM;
        this._strength = 0;
        this._pointer = 0;
        this._glide = 0;
        this._menuOpen = false;
        this._dragging = false;
        this._grown = new Map();
        this._panes = new Set();
        this._lastTime = 0;

        this._glass = new Glass(this._side);
        this._layer = new Clutter.Actor({reactive: false});
        this._layer.connect('destroy', () => {
            this._layer.gone = true;
        });
        this._dash._background.opacity = 0;

        this._timeline = new Clutter.Timeline({
            actor: Main.layoutManager.uiGroup,
            duration: 1000,
            repeat_count: -1,
        });
        this._timeline.connect('new-frame', () => {
            for (const pane of this._panes)
                pane.frames++;
            this._update();
        });

        dock._box.connectObject('notify::hover', () => this.wake(), this);
        dock._slider.connectObject('notify::slide-x', () => this._placeGlass(), this);
        this._dash._background.connectObject('notify::allocation', () => this.wake(), this);
        this._dash.connectObject(
            'menu-opened', () => this._setMenuOpen(true),
            'menu-closed', () => this._setMenuOpen(false),
            this);
        Main.overview.connectObject(
            'item-drag-begin', () => this._setDragging(true),
            'item-drag-end', () => this._setDragging(false),
            'item-drag-cancelled', () => this._setDragging(false),
            this);
        Main.layoutManager.connectObject('monitors-changed', () => this.wake(), this);
        dock.connectObject(
            'parent-set', () => this.wake(),
            'notify::visible', () => this.wake(),
            'notify::allocation', () => this.wake(),
            'destroy', () => this._dispose(true),
            this);
        settings.connectObject('changed', () => this.wake(), this);
        St.Settings.get().connectObject('notify::color-scheme', () => this.wake(), this);
        this._attach();
        this.wake();
    }

    get monitorIndex() {
        return this._dock.monitorIndex;
    }

    get attached() {
        return this._layer.get_parent() !== null;
    }

    get side() {
        return this._side;
    }

    destroy() {
        this._dispose(false);
    }

    _dispose(dockGone) {
        if (this._disposed)
            return;
        this._disposed = true;
        this._timeline.stop();
        this._timeline = null;
        this._settings.disconnectObject(this);
        St.Settings.get().disconnectObject(this);
        Main.overview.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        if (!dockGone) {
            this._dock.disconnectObject(this);
            this._dock._box.disconnectObject(this);
            this._dock._slider.disconnectObject(this);
            this._dash.disconnectObject(this);
            this._dash._background.disconnectObject(this);
            for (const actor of [...this._grown.keys()])
                this._release(actor);
            for (const {child, label} of this._containers()) {
                delete child.animateLaunch;
                label?.set_translation(0, 0, 0);
            }
            this._dash._background.opacity = 255;
        }
        for (const actor of [...this._panes, this._glass, this._layer]) {
            if (!actor.gone)
                actor.destroy();
        }
        this._panes.clear();
        this._onDestroy();
    }

    _attach() {
        const parent = this._dock.get_parent();
        for (const actor of [this._glass, this._layer]) {
            if (actor.get_parent() !== parent)
                actor.get_parent()?.remove_child(actor);
        }
        if (!parent)
            return false;
        if (!this._glass.get_parent())
            parent.insert_child_below(this._glass, this._dock);
        else if (this._panes.size === 0 && this._dock.get_previous_sibling() !== this._glass)
            parent.set_child_below_sibling(this._glass, this._dock);
        if (!this._layer.get_parent())
            parent.insert_child_above(this._layer, this._dock);
        else if (this._layer.get_previous_sibling() !== this._dock)
            parent.set_child_above_sibling(this._layer, this._dock);
        return true;
    }

    sourceOf(app) {
        const container = this._containers().find(({child}) => child?.app === app);
        const actor = container?.child ?? this._dash._background;
        const [x, y] = actor.get_transformed_position();
        const [width, height] = actor.get_transformed_size();
        const [along] = toGlass(this._side, x + width / 2, y + height / 2);
        const [, out] = rectToGlass(this._side, this._barRect());
        return {along, out, size: this._dash.iconSize};
    }

    addPane(actor, frame) {
        const pane = new Glass(this._side);
        pane.carry(actor, frame);
        const monitor = this._monitor();
        const bar = this._barRect();
        const left = Math.min(frame.x - frame.width * 0.1, bar.x - ROOM);
        const top = Math.min(frame.y - frame.height * 0.1, bar.y - ROOM);
        const right = Math.max(frame.x + frame.width * 1.1, bar.x + bar.width + ROOM);
        const bottom = Math.max(frame.y + frame.height * 1.1, bar.y + bar.height + ROOM);
        const x = Math.max(left, monitor.x);
        const y = Math.max(top, monitor.y);
        pane.cover({
            x,
            y,
            width: Math.min(right, monitor.x + monitor.width) - x,
            height: Math.min(bottom, monitor.y + monitor.height) - y,
        });
        this._dock.get_parent().insert_child_below(pane, this._dock);
        pane.frames = 0;
        this._panes.add(pane);
        this._update();
        this.wake();
        return pane;
    }

    removePane(pane) {
        if (!this._panes.delete(pane))
            return;
        this._placeGlass();
        pane.destroy();
    }

    wake() {
        if (this._disposed || this._timeline.is_playing())
            return;
        this._lastTime = GLib.get_monotonic_time() / 1000;
        this._timeline.start();
    }

    _setMenuOpen(open) {
        this._menuOpen = open;
        this.wake();
    }

    _setDragging(dragging) {
        this._dragging = dragging;
        this.wake();
    }

    _monitor() {
        return Main.layoutManager.monitors[this.monitorIndex] ?? Main.layoutManager.primaryMonitor;
    }

    _panelGap() {
        const {panel} = Main;
        const {x, y} = this._monitor();
        const underPanel = this._side === St.Side.TOP && this._dockSettings.dockFixed &&
            panel.x === x && panel.y === y;
        return underPanel ? panel.height : 0;
    }

    _shownDepth() {
        const {_slider: slider, _box: box} = this._dock;
        const full = this._upright ? box.height : box.width;
        const least = slider._slideoutSize ?? 0;
        return least + (full - least) * slider.slide_x + this._panelGap();
    }

    _barRect() {
        const background = this._dash._background;
        const {_slider: slider} = this._dock;
        const [x, y] = background.get_transformed_position();
        const [width, height] = background.get_transformed_size();
        const lag = this._shownDepth() - (this._upright ? slider.height : slider.width);
        const [moveX, moveY] = fromGlass(this._side, 0, -lag);
        return {x: x + moveX, y: y + moveY, width, height};
    }

    _placeGlass() {
        if (this._disposed)
            return;
        const shown = this._dock.visible;
        const bar = rectToGlass(this._side, this._barRect());
        if (!bar.every(Number.isFinite))
            return;
        const monitor = rectToGlass(this._side, this._monitor());
        const edge = monitor[1] + monitor[3];
        const depth = (this._upright ? this._dock._box.height : this._dock._box.width) + ROOM + this._panelGap();
        const start = Math.max(bar[0] - bar[2] - ROOM, monitor[0] - monitor[2]);
        const end = Math.min(bar[0] + bar[2] + ROOM, monitor[0] + monitor[2]);
        const [x1, y1] = fromGlass(this._side, start, edge - depth);
        const [x2, y2] = fromGlass(this._side, end, edge);
        this._glass.cover({
            x: Math.min(x1, x2),
            y: Math.min(y1, y2),
            width: Math.abs(x2 - x1),
            height: Math.abs(y2 - y1),
        });
        const covered = [...this._panes].some(({frames}) => frames >= PANE_READY_FRAMES);
        this._glass.visible = shown && !covered && bar[1] - bar[3] < edge;

        this._bar = bar;
        const drawn = shown ? bar : [bar[0], FAR_AWAY, bar[2], bar[3]];
        for (const glass of [this._glass, ...this._panes])
            glass.set({bar: drawn});
    }

    _isHovered() {
        return this._dock._box.hover && !this._menuOpen && !this._dragging &&
            St.Settings.get().enable_animations;
    }

    _containers() {
        const containers = this._dash._box.get_children()
            .filter(container => container.visible && container.child?.icon && !container.animatingOut);
        const apps = this._dash._showAppsIcon;
        if (apps?.visible && apps.child)
            containers.push(apps);
        return containers;
    }

    _measure() {
        const items = [];
        for (const container of this._containers()) {
            const actor = container.child;
            if (actor.animateLaunch)
                actor.animateLaunch = () => {};
            if (!container.mapped || !actor.width || !actor.height)
                continue;
            const [left, top] = container.get_transformed_position();
            const x = left + actor.allocation.x1;
            const y = top + actor.allocation.y1;
            const [along] = toGlass(this._side, x + actor.width / 2, y + actor.height / 2);
            items.push({container, actor, x, y, along});
        }
        return items.sort((a, b) => a.along - b.along);
    }

    _crest(pitch) {
        const [centre, middle, halfLength, halfDepth] = this._bar;
        const size = this._dash.iconSize;
        const speed = Math.min(Math.abs(this._pointer - this._glide) / pitch, 1);
        const power = this._settings.get_double('swell') * this._strength;
        const low = middle + halfDepth - MELT;
        const rise = size * 0.2;
        const high = middle - halfDepth + MELT -
            (MELT + rise * (1 - speed * 0.45)) * Math.min(power, 1) - Math.max(power - 1, 0) * rise;
        const half = size * (0.66 + speed * 0.3);
        const room = Math.max(halfLength - half - MELT, 0);
        return [
            clamp(this._glide, centre - room, centre + room),
            (low + high) / 2,
            half,
            Math.max((low - high) / 2, 0),
        ];
    }

    _update() {
        const now = GLib.get_monotonic_time() / 1000;
        const elapsed = clamp(now - this._lastTime, 0, 64);
        this._lastTime = now;
        if (!this._attach()) {
            this._timeline.stop();
            return;
        }
        this._placeGlass();
        if (!this._bar)
            return;

        const hovered = this._isHovered();
        if (hovered)
            [this._pointer] = toGlass(this._side, ...global.get_pointer());
        const goal = hovered ? 1 : 0;
        if (this._strength < 0.02)
            this._glide = this._pointer;
        this._glide += (this._pointer - this._glide) * (1 - Math.exp(-elapsed / FOLLOW_MS));
        this._strength += (goal - this._strength) * (1 - Math.exp(-elapsed / FADE_MS));
        if (Math.abs(goal - this._strength) < 0.004)
            this._strength = goal;
        this._pulse.prune(now);

        const items = this._measure();
        const pitch = items.length > 1
            ? (items.at(-1).along - items[0].along) / (items.length - 1)
            : this._dash.iconSize;
        this._growIcons(items, pitch, now);

        const lit = this._strength > 0.02;
        const [centre, middle, halfLength] = this._bar;
        const values = {
            border: [this._settings.get_double('border')],
            mood: [isDark() ? 1 : 0],
            lens: lit ? this._crest(pitch) : [0, 0, 0, 0],
            lamp: lit
                ? [clamp(this._glide, centre - halfLength, centre + halfLength), middle,
                    this._settings.get_double('light') * this._strength, now / 1000 % 600]
                : [0, 0, 0, 0],
        };
        const blur = this._settings.get_int('blur') * DOCK_BLUR;
        for (const glass of [this._glass, ...this._panes]) {
            glass.frost(blur);
            glass.set(values);
        }

        if (!hovered && this._strength === 0 && !this._pulse.active && this._panes.size === 0)
            this._timeline.stop();
    }

    _growIcons(items, pitch, now) {
        const size = this._dash.iconSize;
        const swell = this._settings.get_double('swell');
        const seen = new Set();
        for (const {container, actor, x, y, along} of items) {
            const near = this._strength * Math.max(0, 1 - Math.abs(along - this._glide) / pitch * 0.9);
            const beat = this._pulse.beatOf(actor.app ?? null, now);
            const throb = beat === null ? 0 : Math.sin(Math.PI * beat);
            const lift = near * size * 0.07 + throb * size * 0.1;
            const scale = 1 + 0.26 * near * swell;
            const active = scale > 1.001 || lift > 0.1;

            const {label} = container;
            label?.set_translation(...fromGlass(this._side, 0, active ? -lift - near * size * 0.3 : 0), 0);
            if (!active)
                continue;

            seen.add(actor);
            const copy = this._copyOf(actor);
            const [, localX, localY] = this._layer.get_parent().transform_stage_point(x, y);
            const end = pictureEnd(actor, this._side);
            copy.set_position(localX, localY);
            copy.set_size(actor.width, actor.height);
            copy.set_pivot_point(...this._upright ? [0.5, end] : [end, 0.5]);
            copy.set_scale(scale, scale);
            copy.set_translation(...fromGlass(this._side, 0, -lift), 0);
        }
        for (const actor of [...this._grown.keys()]) {
            if (!seen.has(actor))
                this._release(actor);
        }
    }

    _copyOf(actor) {
        let entry = this._grown.get(actor);
        if (!entry) {
            const copy = new Clutter.Clone({source: actor, reactive: false});
            this._layer.add_child(copy);
            const highlight = actor.icon instanceof St.Widget ? actor.icon : null;
            entry = {copy, opacity: actor.opacity, highlight, style: highlight?.style ?? null};
            if (highlight)
                highlight.style = [entry.style, 'background-color: transparent;'].filter(Boolean).join(' ');
            actor.opacity = 0;
            actor.connectObject('destroy', () => this._forget(actor), this);
            this._grown.set(actor, entry);
        }
        return entry.copy;
    }

    _release(actor) {
        const entry = this._grown.get(actor);
        if (!entry)
            return;
        this._forget(actor);
        actor.disconnectObject(this);
        actor.opacity = entry.opacity;
        if (entry.highlight)
            entry.highlight.style = entry.style;
    }

    _forget(actor) {
        const entry = this._grown.get(actor);
        this._grown.delete(actor);
        entry?.copy.destroy();
    }
}
