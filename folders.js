import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const THEME = 'DockMotionGlass';
const ACCENTS = {
    blue: ['#0073e5', '-blue'],
    teal: ['#308280', '-prussiangreen'],
    green: ['#4b8501', '-olive'],
    yellow: ['#c88800', '-yellow'],
    orange: ['#e95420', ''],
    red: ['#da3450', '-red'],
    pink: ['#b34cb3', '-magenta'],
    purple: ['#7764d8', '-purple'],
    slate: ['#657b69', '-sage'],
    brown: ['#927050', '-wartybrown'],
};
const WHITE = '#ffffff';
const NIGHT = '#00002a';

function mix(from, to, amount) {
    const channel = (color, at) => parseInt(color.slice(at, at + 2), 16);
    return `#${[1, 3, 5].map(at => Math.round(
        channel(from, at) * (1 - amount) + channel(to, at) * amount)
        .toString(16).padStart(2, '0')).join('')}`;
}

function shadesOf(color) {
    return {
        '@pale@': mix(color, WHITE, 0.84),
        '@light@': mix(color, WHITE, 0.56),
        '@soft@': mix(color, WHITE, 0.36),
        '@bright@': mix(color, WHITE, 0.2),
        '@main@': color,
        '@deep@': mix(color, NIGHT, 0.34),
        '@night@': mix(color, NIGHT, 0.55),
    };
}

function save(path, text) {
    const file = Gio.File.new_for_path(path);
    if (file.query_exists(null)) {
        const [, bytes] = file.load_contents(null);
        if (new TextDecoder().decode(bytes) === text)
            return;
    }
    GLib.file_set_contents(path, text);
}

export class FolderIcons {
    constructor(settings, dir) {
        this._settings = settings;
        this._icons = dir.get_child('icons');
        this._desktop = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._desktop.connectObject(
            'changed::icon-theme', () => this._wrapSoon(),
            'changed::accent-color', () => this._followAccent(), this);
        settings.connectObject('changed::folder-style', () => this._restyle(), this);
        this._wrap();
    }

    destroy(locked) {
        this._desktop.disconnectObject(this);
        this._settings.disconnectObject(this);
        if (this._idle)
            GLib.source_remove(this._idle);
        this._idle = 0;
        if (!locked && this._desktop.get_string('icon-theme') === THEME)
            this._unwrap();
    }

    _unwrap() {
        const before = this._settings.get_string('icon-theme-before');
        if (before)
            this._desktop.set_string('icon-theme', before);
        else
            this._desktop.reset('icon-theme');
    }

    get _accent() {
        return ACCENTS[this._desktop.get_string('accent-color')] ?? ACCENTS.orange;
    }

    _restyle() {
        if (this._desktop.get_string('icon-theme') === THEME)
            this._unwrap();
        else
            this._wrap();
    }

    _followAccent() {
        if (this._desktop.get_string('icon-theme') !== THEME)
            return;
        const before = this._settings.get_string('icon-theme-before') || 'Yaru';
        const [, variant] = this._accent;
        const parent = before.startsWith('Yaru')
            ? `Yaru${variant}${before.endsWith('-dark') ? '-dark' : ''}`
            : before;
        this._desktop.set_string('icon-theme', parent);
    }

    _wrapSoon() {
        this._idle ||= GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            this._idle = 0;
            this._wrap();
            return GLib.SOURCE_REMOVE;
        });
    }

    _wrap() {
        const current = this._desktop.get_string('icon-theme');
        const wrapped = current === THEME;
        const style = this._settings.get_string('folder-style');
        if (style === 'system') {
            if (wrapped)
                this._unwrap();
            return;
        }
        const parent = wrapped ? this._settings.get_string('icon-theme-before') || 'Yaru' : current;
        try {
            this._write(parent, style);
        } catch (e) {
            console.warn(`Dock Motion: cannot write the folder icons: ${e.message}`);
            return;
        }
        if (wrapped)
            return;
        this._settings.set_string('icon-theme-before', current);
        this._desktop.set_string('icon-theme', THEME);
    }

    _write(parent, style) {
        const theme = GLib.build_filenamev([GLib.get_user_data_dir(), 'icons', THEME]);
        const places = GLib.build_filenamev([theme, 'places']);
        GLib.mkdir_with_parents(places, 0o755);
        const shades = Object.entries(shadesOf(this._accent[0]));
        const drawings = this._icons.get_child(style);
        const files = drawings.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        for (let info = files.next_file(null); info; info = files.next_file(null)) {
            const fileName = info.get_name();
            const [, bytes] = drawings.get_child(fileName).load_contents(null);
            const drawn = new TextDecoder().decode(bytes);
            const svg = shades.reduce((text, [name, color]) => text.replaceAll(name, color), drawn);
            save(GLib.build_filenamev([places, fileName]), svg);
        }
        files.close(null);
        save(GLib.build_filenamev([theme, 'index.theme']), [
            '[Icon Theme]',
            'Name=Dock Motion Glass',
            `Inherits=${parent},Yaru,Adwaita,hicolor`,
            'Directories=places',
            '',
            '[places]',
            'Context=Places',
            'Size=64',
            'MinSize=8',
            'MaxSize=512',
            'Type=Scalable',
            '',
        ].join('\n'));
    }
}
