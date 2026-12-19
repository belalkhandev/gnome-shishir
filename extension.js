import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {PanelGlass, WindowGlasses} from './bars.js';
import {FolderIcons} from './folders.js';
import {FolderHover} from './hover.js';
import {DockMotion} from './motion.js';
import {LaunchPulse} from './pulse.js';
import {WindowMotion} from './windows.js';

const WINDOW_KEYS = ['title-glass', 'window-glass', 'sidebar-glass', 'folder-glass'];
const GLASS_KEYS = [...WINDOW_KEYS, 'panel-glass', 'folder-style', 'folder-motion'];
const DOCK_UUIDS = ['dash-to-dock@micxgx.gmail.com', 'ubuntu-dock@ubuntu.com'];

async function findDockManager() {
    for (const uuid of DOCK_UUIDS) {
        const dockExtension = Main.extensionManager.lookup(uuid);
        if (!dockExtension?.dir)
            continue;
        try {
            const uri = dockExtension.dir.get_child('docking.js').get_uri();
            const {DockManager} = await import(uri);
            const manager = DockManager.getDefault();
            if (manager)
                return manager;
        } catch (e) {
            console.warn(`Dock Motion: cannot reach ${uuid}: ${e.message}`);
        }
    }
    return null;
}

export default class DockMotionExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._motions = new Map();
        this._manager = null;
        this._managerIds = [];
        this._lookupToken = 0;
        this._pulse = new LaunchPulse(() => this._wakeAll());
        this._windows = new WindowMotion(this._settings, window => this._dockFor(window));
        Main.extensionManager.connectObject(
            'extension-state-changed', () => this._findManager(), this);
        this._findManager();
        this._parts = new Map();
        for (const key of GLASS_KEYS)
            this._settings.connectObject(`changed::${key}`, () => this._syncGlass(), this);
        this._syncGlass();
    }

    disable() {
        this._settings.disconnectObject(this);
        const locked = Main.sessionMode.currentMode === 'unlock-dialog';
        for (const part of this._parts.values())
            part.destroy(locked);
        this._parts = null;
        this._lookupToken++;
        Main.extensionManager.disconnectObject(this);
        this._windows.destroy();
        this._windows = null;
        this._setManager(null);
        this._pulse.destroy();
        this._pulse = null;
        this._motions = null;
        this._settings = null;
    }

    _syncGlass() {
        const on = key => this._settings.get_boolean(key);
        this._syncPart(PanelGlass, on('panel-glass'));
        this._syncPart(WindowGlasses, WINDOW_KEYS.some(on));
        this._syncPart(FolderIcons, true);
        this._syncPart(FolderHover,
            this._settings.get_string('folder-style') !== 'system' && on('folder-motion'));
    }

    _syncPart(Part, wanted) {
        if (wanted === this._parts.has(Part))
            return;
        if (wanted) {
            this._parts.set(Part, new Part(this._settings, this.dir));
        } else {
            this._parts.get(Part).destroy();
            this._parts.delete(Part);
        }
    }

    async _findManager() {
        const token = ++this._lookupToken;
        const manager = await findDockManager();
        if (token !== this._lookupToken)
            return;
        if (manager !== this._manager)
            this._setManager(manager);
    }

    _setManager(manager) {
        for (const id of this._managerIds)
            this._manager.disconnect(id);
        this._managerIds = [];
        for (const motion of [...this._motions.values()])
            motion.destroy();
        this._motions.clear();

        this._manager = manager;
        if (!manager)
            return;
        this._managerIds = [
            manager.connect('docks-ready', () => this._syncDocks()),
            manager.connect('docks-destroyed', () => this._syncDocks()),
            manager.connect('destroy', () => this._setManager(null)),
        ];
        this._syncDocks();
    }

    _syncDocks() {
        const docks = this._manager?._allDocks ?? [];
        for (const [dock, motion] of this._motions) {
            if (!docks.includes(dock))
                motion.destroy();
        }
        for (const dock of docks) {
            if (this._motions.has(dock))
                continue;
            const motion = new DockMotion(dock, this._manager.settings, this._settings, this._pulse,
                () => this._motions?.delete(dock));
            this._motions.set(dock, motion);
        }
    }

    _wakeAll() {
        for (const motion of this._motions?.values() ?? [])
            motion.wake();
    }

    _dockFor(window) {
        const motion = [...this._motions.values()]
            .find(({attached, monitorIndex}) => attached && monitorIndex === window.get_monitor());
        if (!motion)
            return null;
        const app = Shell.WindowTracker.get_default().get_window_app(window);
        return {motion, source: motion.sourceOf(app)};
    }
}
