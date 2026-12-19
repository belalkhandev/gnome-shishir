import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {getPointerWatcher} from 'resource:///org/gnome/shell/ui/pointerWatcher.js';

import {TitleGlass} from './water.js';

const FILES = /nautilus/i;
const ACCESSIBLE = 'org.a11y.atspi.Accessible';
const COMPONENT = 'org.a11y.atspi.Component';
const PROPERTIES = 'org.freedesktop.DBus.Properties';
const ROOT = ['org.a11y.atspi.Registry', '/org/a11y/atspi/accessible/root'];
const CELL_ROLE = 56;
const GRID_ROLE_NAME = 'grid';
const TAB_ROLE_NAME = 'tab panel';
const DEEPEST = 24;
const WINDOW_COORDS = 1;
const GRID_PADDING = 24;
const SMALLEST_ICON = 40;
const LOOK_EVERY = 40;
const CHECK_EVERY = 60;
const CALL_TIMEOUT = 1000;
const REST_AFTER_ERROR = 1500;
const DRAWING = 62;
const LAYERS = ['rear', 'card', 'front', 'glow', 'mark'];
const MOVES = {
    glass: {up: 6.2, turn: 13, settle: 4, settleTurn: 2, center: [32.2, 31.9], foot: [39, 57], grow: 1.035},
    pocket: {up: 6, turn: -4, settle: 3.5, settleTurn: 3, center: [31, 43], foot: [31, 56], grow: 1.02},
    flow: {up: 3.2, turn: 0, settle: -3.2, settleTurn: 0, center: [31, 24], foot: [31, 56], grow: 1},
    solid: {up: 6.5, turn: -3, settle: 4, settleTurn: 2, center: [41, 29], foot: [31, 58], grow: 1},
};
const GLOW_SHARE = 0.35;
const MOST_SLEEPING = 2;
const LOAD_EVERY = 16;
const LOAD_TRIES = 25;
const HIDDEN_FILE_OPACITY = 140;
const FOLDER_NAME = 'DockMotionFolder';
const COVER = `
uniform sampler2D tex;
uniform vec2 size;
uniform vec4 hole;
uniform vec2 plain;
vec4 cover(vec2 uv){
vec2 p=uv*(size+vec2(3.0))-vec2(2.0);
if(p.x<hole.x||p.x>hole.x+hole.z||p.y<hole.y||p.y>hole.y+hole.w)return texture2D(tex,uv);
return texture2D(tex,(plain+vec2(2.5))/(size+vec2(3.0)));}
`;
const FRONT_SHEET = {x: 18.6, y: 24, width: 40.6, height: 31.8};

function ask(bus, name, path, iface, method, args = null) {
    return new Promise((resolve, reject) => {
        bus.call(name, path, iface, method, args, null,
            Gio.DBusCallFlags.NONE, CALL_TIMEOUT, null, (source, result) => {
                try {
                    resolve(source.call_finish(result).recursiveUnpack());
                } catch (e) {
                    reject(e);
                }
            });
    });
}

function readFile(file) {
    return new Promise((resolve, reject) => {
        file.load_contents_async(null, (source, result) => {
            try {
                resolve(new TextDecoder().decode(source.load_contents_finish(result)[1]));
            } catch (e) {
                reject(e);
            }
        });
    });
}

function describe(file) {
    return new Promise(resolve => {
        file.query_info_async('standard::type,standard::icon,metadata::custom-icon,metadata::custom-icon-name',
            Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, null, (source, result) => {
                try {
                    resolve(source.query_info_finish(result));
                } catch {
                    resolve(null);
                }
            });
    });
}

const CoverEffect = GObject.registerClass({
    GTypeName: 'DockMotionCoverEffect',
}, class CoverEffect extends Shell.GLSLEffect {
    vfunc_build_pipeline() {
        this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT, COVER,
            'cogl_color_out=cover(cogl_tex_coord_in[0].xy)*cogl_color_in.a;', true);
    }

    set(values) {
        for (const [name, value] of Object.entries(values))
            this.set_uniform_float(this.get_uniform_location(name), value.length, value);
        this.queue_repaint();
    }
});

class FilesReader {
    constructor() {
        this._processes = new Map();
        this._windows = new WeakMap();
        this._grids = new WeakMap();
    }

    destroy() {
        this._bus?.close(null, null);
        this._bus = null;
    }

    async _open() {
        if (this._bus && !this._bus.is_closed())
            return;
        const [address] = await ask(Gio.DBus.session,
            'org.a11y.Bus', '/org/a11y/bus', 'org.a11y.Bus', 'GetAddress');
        this._bus = await new Promise((resolve, reject) => {
            Gio.DBusConnection.new_for_address(address,
                Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT |
                Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION,
                null, null, (_source, result) => {
                    try {
                        resolve(Gio.DBusConnection.new_for_address_finish(result));
                    } catch (e) {
                        reject(e);
                    }
                });
        });
        this._bus.exit_on_close = false;
    }

    async _ask([name, path], iface, method, args) {
        if (!name)
            throw new Error('Files gave no address');
        return ask(this._bus, name, path, iface, method, args);
    }

    async role(node) {
        return (await this._ask(node, ACCESSIBLE, 'GetRole'))[0];
    }

    async _property(node, property) {
        return (await this._ask(node, PROPERTIES, 'Get',
            new GLib.Variant('(ss)', [ACCESSIBLE, property])))[0];
    }

    name(node) {
        return this._property(node, 'Name');
    }

    parent(node) {
        return this._property(node, 'Parent');
    }

    async box(node) {
        const [[x, y, width, height]] = await this._ask(node, COMPONENT, 'GetExtents',
            new GLib.Variant('(u)', [WINDOW_COORDS]));
        return {x, y, width, height};
    }

    async at(node, x, y) {
        const [found] = await this._ask(node, COMPONENT, 'GetAccessibleAtPoint',
            new GLib.Variant('(iiu)', [Math.round(x), Math.round(y), WINDOW_COORDS]));
        return found[0] ? found : null;
    }

    async _children(node) {
        return (await this._ask(node, ACCESSIBLE, 'GetChildren'))[0];
    }

    async _process(pid) {
        if (this._processes.has(pid))
            return this._processes.get(pid);
        await Promise.all((await this._children(ROOT)).map(async app => {
            try {
                const [owner] = await this._ask(['org.freedesktop.DBus', '/org/freedesktop/DBus'],
                    'org.freedesktop.DBus', 'GetConnectionUnixProcessID',
                    new GLib.Variant('(s)', [app[0]]));
                this._processes.set(owner, app);
            } catch {
            }
        }));
        return this._processes.get(pid) ?? null;
    }

    async window(window) {
        await this._open();
        const known = this._windows.get(window);
        if (known)
            return known;
        const app = await this._process(window.get_pid());
        if (!app)
            return null;
        const frame = window.get_frame_rect();
        for (const node of await this._children(app)) {
            const {width, height} = await this.box(node).catch(() => ({}));
            if (width !== frame.width || height !== frame.height ||
                await this.name(node) !== window.title)
                continue;
            this._windows.set(window, node);
            return node;
        }
        return null;
    }

    async _findGrid(root) {
        let level = [{node: root, tab: null}];
        for (let depth = 0; depth < DEEPEST && level.length; depth++) {
            const looked = await Promise.all(level.map(async ({node, tab}) => {
                try {
                    const [kind] = await this._ask(node, ACCESSIBLE, 'GetRoleName');
                    if (kind === GRID_ROLE_NAME)
                        return {grid: node, tab};
                    const children = await this._children(node);
                    return {children: children.map(child => ({
                        node: child,
                        tab: tab ?? (kind === TAB_ROLE_NAME ? {panel: node, page: child[1]} : null),
                    }))};
                } catch {
                    return {children: []};
                }
            }));
            const found = looked.find(({grid}) => grid);
            if (found)
                return found;
            level = looked.flatMap(({children}) => children);
        }
        return null;
    }

    async _isOpen({tab, grid}) {
        try {
            const {width} = await this.box(grid);
            return width > 0 && (!tab ||
                (await this._children(tab.panel)).some(([, path]) => path === tab.page));
        } catch {
            return false;
        }
    }

    async grid(window) {
        const root = await this.window(window);
        if (!root)
            return null;
        const {title} = window;
        const known = this._grids.get(window);
        if (known?.title === title && await this._isOpen(known))
            return known.grid;
        const found = await this._findGrid(root);
        if (!found)
            return null;
        this._grids.set(window, {title, ...found});
        return found.grid;
    }

    forget(window) {
        this._windows.delete(window);
        this._grids.delete(window);
        this._processes.clear();
    }
}

class LivingFolder {
    constructor(actor, {view, icon, drawing, cell, name}, move) {
        this._move = move;
        this._faint = name.startsWith('.');
        const frame = actor.meta_window.get_frame_rect();
        const size = icon.width;
        const unit = size / DRAWING;
        this._size = size;
        this.actor = new St.Widget({
            name: FOLDER_NAME,
            reactive: false,
            clip_to_allocation: true,
            offscreen_redirect: Clutter.OffscreenRedirect.AUTOMATIC_FOR_OPACITY,
            opacity: 0,
            x: frame.x - actor.x + view.x,
            y: frame.y - actor.y + view.y,
            width: view.width,
            height: view.height,
        });
        const folder = new Clutter.Actor({
            x: icon.x + GRID_PADDING - view.x,
            y: icon.y + GRID_PADDING - view.y,
            width: size,
            height: size,
        });
        this.actor.add_child(folder);
        const lines = drawing.replace('width="64" height="64"', `width="${size}" height="${size}"`).split('\n');
        this._layers = {};
        for (const layer of LAYERS) {
            if (!drawing.includes(`<g id="layer-${layer}"`))
                continue;
            const svg = lines.filter(line =>
                !line.startsWith('<g id="layer-') || line.startsWith(`<g id="layer-${layer}"`)).join('\n');
            const image = new St.Icon({
                gicon: Gio.BytesIcon.new(new TextEncoder().encode(svg)),
                icon_size: size,
                width: size,
                height: size,
            });
            this._layers[layer] = image;
            if (layer === 'glow') {
                const {x, y, width, height} = FRONT_SHEET;
                this._sheet = new Clutter.Actor({width: size, height: size});
                this._sheet.set_clip(x * unit, y * unit, width * unit, height * unit);
                this._sheet.add_child(image);
                folder.add_child(this._sheet);
            } else {
                folder.add_child(image);
            }
        }
        const {card, glow, front, mark} = this._layers;
        this._inner = [card, glow].filter(part => part);
        this._lid = [front, this._sheet, mark].filter(part => part);
        for (const part of this._inner)
            part.set_pivot_point(...move.center.map(at => at / DRAWING));
        for (const part of this._lid)
            part.set_pivot_point(...move.foot.map(at => at / DRAWING));
        actor.add_child(this.actor);
        this._place = this._placeOf(actor, view, icon, cell);
        let tries = 0;
        this._loading = GLib.timeout_add(GLib.PRIORITY_DEFAULT, LOAD_EVERY, () => {
            if (!this._isLoaded() && ++tries < LOAD_TRIES)
                return GLib.SOURCE_CONTINUE;
            this._loading = 0;
            this._wake();
            return GLib.SOURCE_REMOVE;
        });
    }

    _placeOf(actor, view, icon, cell) {
        const surface = actor.get_children().find(child =>
            !(child instanceof TitleGlass) && child.name !== FOLDER_NAME);
        const {x: left, y: top} = actor.meta_window.get_frame_rect();
        const {width, height} = actor.meta_window.get_buffer_rect();
        const shift = {x: left - actor.x - surface.x, y: top - actor.y - surface.y};
        const x = icon.x + GRID_PADDING;
        const y = Math.max(icon.y + GRID_PADDING, view.y);
        const bottom = Math.min(icon.y + GRID_PADDING + icon.height, view.y + view.height);
        return {
            surface,
            size: [width, height],
            hole: [x + shift.x, y + shift.y, icon.width, Math.max(bottom - y, 0)],
            plain: [cell.x - left + 5 + shift.x, (y + bottom) / 2 + shift.y],
        };
    }

    _isLoaded() {
        return Object.values(this._layers).every(image =>
            image.get_children().some(child => child.content));
    }

    _wake() {
        const {card, glow} = this._layers;
        const {up, turn, grow} = this._move;
        const unit = this._size / DRAWING;
        const out = Clutter.AnimationMode.EASE_OUT_BACK;
        const {surface, size, hole, plain} = this._place;
        this._cover = new CoverEffect();
        surface.add_effect(this._cover);
        this._cover.set({size, hole, plain});
        this.actor.opacity = this._faint ? HIDDEN_FILE_OPACITY : 255;
        for (const part of this._lid)
            part.ease({scale_x: grow, scale_y: grow, duration: 260, mode: out});
        glow?.ease({translation_y: -up * unit * GLOW_SHARE, rotation_angle_z: turn * 0.7, duration: 340, mode: out});
        card.ease({
            translation_y: -up * unit,
            rotation_angle_z: turn,
            duration: 340,
            mode: out,
            onComplete: () => this._sway(),
        });
    }

    _sway() {
        const {settle, settleTurn} = this._move;
        const unit = this._size / DRAWING;
        const swing = {
            duration: 700,
            mode: Clutter.AnimationMode.EASE_IN_OUT_SINE,
            repeatCount: 7,
            autoReverse: true,
        };
        this._layers.card.ease({translation_y: -settle * unit, rotation_angle_z: settleTurn, ...swing});
        this._layers.glow?.ease({
            translation_y: -settle * unit * GLOW_SHARE,
            rotation_angle_z: settleTurn * 0.5,
            ...swing,
        });
    }

    sleep() {
        if (this._loading) {
            this.destroy();
            return;
        }
        for (const part of [...this._inner, ...this._lid]) {
            part.remove_all_transitions();
            part.ease({
                translation_y: 0,
                rotation_angle_z: 0,
                scale_x: 1,
                scale_y: 1,
                duration: 220,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: part === this._layers.card ? () => this.destroy() : undefined,
            });
        }
    }

    destroy() {
        const actor = this.actor;
        if (!actor)
            return;
        this.actor = null;
        if (this._loading)
            GLib.source_remove(this._loading);
        this._loading = 0;
        if (this._cover)
            this._place.surface.remove_effect(this._cover);
        this._cover = null;
        this._place = null;
        actor.destroy();
    }
}

export class FolderHover {
    constructor(settings, dir) {
        this._settings = settings;
        this._names = dir.get_child('icons').get_child('glass');
        this._drawn = GLib.build_filenamev([GLib.get_user_data_dir(), 'icons', 'DockMotionGlass', 'places']);
        this._reader = new FilesReader();
        this._sleeping = new Set();
        this._ticket = 0;
        this._restUntil = 0;
        this._watch = getPointerWatcher().addWatch(LOOK_EVERY, (x, y) => this._moved(x, y));
        Main.overview.connectObject('showing', () => this._drop(), this);
        global.display.connectObject('grab-op-begin', () => this._drop(), this);
    }

    destroy() {
        this._watch.remove();
        Main.overview.disconnectObject(this);
        global.display.disconnectObject(this);
        this._drop();
        for (const folder of this._sleeping)
            folder.destroy();
        this._sleeping.clear();
        this._gone = true;
        this._reader.destroy();
    }

    _windowAt(x, y) {
        if (Main.overview.visible || Main.modalCount > 0)
            return null;
        let actor = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
        while (actor && !(actor instanceof Meta.WindowActor))
            actor = actor.get_parent();
        return actor && FILES.test(actor.meta_window?.get_wm_class() ?? '') &&
            actor.meta_window.get_gtk_window_object_path() ? actor : null;
    }

    _moved(x, y) {
        const actor = this._windowAt(x, y);
        const here = this._here;
        if (here) {
            const {cell} = here;
            if (actor === here.actor && x >= cell.x && y >= cell.y &&
                x < cell.x + cell.width && y < cell.y + cell.height)
                return;
            this._leave();
        }
        this._next = actor && Date.now() > this._restUntil ? {actor, x, y} : null;
        if (!this._looking)
            this._look().catch(() => {});
    }

    async _look() {
        this._looking = true;
        try {
            while (this._next && !this._gone) {
                const {actor, x, y} = this._next;
                this._next = null;
                const ticket = ++this._ticket;
                let found = null;
                try {
                    found = await this._find(actor.meta_window, x, y);
                } catch (e) {
                    this._problem = e;
                    this._restUntil = Date.now() + REST_AFTER_ERROR;
                    if (actor.meta_window)
                        this._reader.forget(actor.meta_window);
                }
                if (found && !this._next && !this._gone && ticket === this._ticket && actor.meta_window)
                    this._enter(actor, found);
            }
        } finally {
            this._looking = false;
        }
    }

    async _find(window, x, y) {
        const reader = this._reader;
        const grid = await reader.grid(window);
        if (!grid)
            return null;
        const frame = window.get_frame_rect();
        let cell = await reader.at(grid, x - frame.x - GRID_PADDING, y - frame.y - GRID_PADDING);
        for (let i = 0; cell && cell[1] !== grid[1] && await reader.role(cell) !== CELL_ROLE; i++) {
            if (i > 4)
                return null;
            cell = await reader.parent(cell);
        }
        if (!cell || cell[1] === grid[1])
            return null;
        const [cellBox, view] = await Promise.all([reader.box(cell), reader.box(grid)]);
        const middle = cellBox.x + cellBox.width / 2;
        const image = await reader.at(grid, middle, Math.max(cellBox.y, view.y) + 6);
        if (!image)
            return null;
        const icon = await reader.box(image);
        if (icon.width !== icon.height || icon.width < SMALLEST_ICON)
            return null;
        const label = await reader.at(grid, middle, icon.y + icon.height + 14);
        const name = label && await reader.name(label);
        const kind = name && await this._kindOf(window, name);
        if (!kind)
            return null;
        const drawing = await readFile(Gio.File.new_for_path(
            GLib.build_filenamev([this._drawn, `${kind}.svg`])));
        return {
            image, label, name, icon, view, drawing,
            cell: {
                x: frame.x + cellBox.x + GRID_PADDING,
                y: frame.y + cellBox.y + GRID_PADDING,
                width: cellBox.width,
                height: cellBox.height,
            },
        };
    }

    async _kindOf(window, name) {
        const [open] = await ask(Gio.DBus.session, 'org.freedesktop.FileManager1',
            '/org/freedesktop/FileManager1', PROPERTIES, 'Get',
            new GLib.Variant('(ss)', ['org.freedesktop.FileManager1', 'OpenWindowsWithLocations']));
        for (const place of open[window.get_gtk_window_object_path()] ?? []) {
            const info = await describe(Gio.File.new_for_uri(place).get_child_for_display_name(name));
            if (info?.get_file_type() !== Gio.FileType.DIRECTORY)
                continue;
            if (info.get_attribute_string('metadata::custom-icon') ||
                info.get_attribute_string('metadata::custom-icon-name'))
                return null;
            const names = info.get_icon()?.get_names?.() ?? [];
            return names.find(icon => this._names.get_child(`${icon}.svg`).query_exists(null)) ?? null;
        }
        return null;
    }

    _enter(actor, found) {
        this._drop();
        const move = MOVES[this._settings.get_string('folder-style')];
        if (!move)
            return;
        const folder = new LivingFolder(actor, found, move);
        this._here = {actor, folder, ...found};
        actor.connectObject('destroy', () => this._drop(), this);
        actor.meta_window.connectObject('size-changed', () => this._drop(), this);
        this._check = GLib.timeout_add(GLib.PRIORITY_DEFAULT, CHECK_EVERY, () => {
            this._compare(this._here);
            return GLib.SOURCE_CONTINUE;
        });
    }

    async _compare(here) {
        if (this._comparing)
            return;
        this._comparing = true;
        let same = false;
        try {
            const [icon, name] = await Promise.all([
                this._reader.box(here.image), this._reader.name(here.label)]);
            same = name === here.name && icon.x === here.icon.x && icon.y === here.icon.y &&
                icon.width === here.icon.width;
        } catch {
        }
        this._comparing = false;
        if (same || this._here !== here || this._gone)
            return;
        this._drop();
        const [x, y] = global.get_pointer();
        this._moved(x, y);
    }

    _forget() {
        const here = this._here;
        this._here = null;
        this._ticket++;
        if (this._check)
            GLib.source_remove(this._check);
        this._check = 0;
        here?.actor.disconnectObject(this);
        here?.actor.meta_window?.disconnectObject(this);
        return here?.folder ?? null;
    }

    _leave() {
        const folder = this._forget();
        if (!folder)
            return;
        this._sleeping.add(folder);
        folder.actor.connect('destroy', () => this._sleeping.delete(folder));
        folder.sleep();
        if (this._sleeping.size > MOST_SLEEPING)
            [...this._sleeping][0].destroy();
    }

    _drop() {
        this._forget()?.destroy();
    }
}
