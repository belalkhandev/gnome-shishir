import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

const PERIOD_MS = 640;
const MAX_BEATS = 12;

export class LaunchPulse {
    constructor(onStart) {
        this._onStart = onStart;
        this._launches = new Map();
        this._appSystem = Shell.AppSystem.get_default();
        this._stateId = this._appSystem.connect('app-state-changed',
            (_system, app) => this._onStateChanged(app));
    }

    destroy() {
        this._appSystem.disconnect(this._stateId);
        this._launches.clear();
    }

    get active() {
        return this._launches.size > 0;
    }

    _onStateChanged(app) {
        const now = GLib.get_monotonic_time() / 1000;
        const launch = this._launches.get(app);
        if (app.state === Shell.AppState.STARTING) {
            if (!launch || launch.endAt !== null)
                this._launches.set(app, {startAt: now, endAt: null});
            this._onStart();
        } else if (launch && launch.endAt === null) {
            const beats = Math.max(1, Math.ceil((now - launch.startAt) / PERIOD_MS));
            launch.endAt = launch.startAt + beats * PERIOD_MS;
        }
    }

    prune(now) {
        for (const [app, launch] of this._launches) {
            if (now >= this._endOf(launch))
                this._launches.delete(app);
        }
    }

    _endOf(launch) {
        return Math.min(launch.endAt ?? Infinity, launch.startAt + MAX_BEATS * PERIOD_MS);
    }

    beatOf(app, now) {
        const launch = app ? this._launches.get(app) : null;
        if (!launch || now >= this._endOf(launch) || !St.Settings.get().enable_animations)
            return null;
        return (now - launch.startAt) / PERIOD_MS % 1;
    }
}
