import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const FOLDER_STYLES = [
    ['system', 'System default'],
    ['glass', '3D glass'],
    ['pocket', 'Pocket'],
    ['flow', 'Flow'],
    ['solid', 'Solid 3D'],
];

export default class DockMotionPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings;
        const page = new Adw.PreferencesPage();
        window.add(page);

        const number = (group, key, title, subtitle, low, high, step, digits) => {
            const row = Adw.SpinRow.new_with_range(low, high, step);
            row.title = title;
            row.subtitle = subtitle;
            row.digits = digits;
            settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
            group.add(row);
        };
        const dock = new Adw.PreferencesGroup({title: 'Dock'});
        page.add(dock);
        number(dock, 'light', 'Light in the glass', '0 turns it off', 0, 1.6, 0.1, 1);
        number(dock, 'border', 'Border and shadow', '0 turns it off', 0, 1, 0.05, 2);
        number(dock, 'swell', 'Swell under the pointer', '0 turns it off', 0, 1.6, 0.1, 1);

        const toggle = (group, key, title, subtitle) => {
            const row = new Adw.SwitchRow({title, subtitle});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            group.add(row);
        };
        const bars = new Adw.PreferencesGroup({title: 'Top bars and windows'});
        page.add(bars);
        toggle(bars, 'panel-glass', 'Top bar glass', 'The bar at the top of the screen');
        toggle(bars, 'title-glass', 'App title bar glass', 'The top of every app window');
        toggle(bars, 'window-glass', 'Whole window glass', 'Settings, Text Editor and other GNOME apps');

        const files = new Adw.PreferencesGroup({title: 'Files'});
        page.add(files);
        toggle(files, 'sidebar-glass', 'Sidebar glass', 'The places on the left');
        toggle(files, 'folder-glass', 'Folder area glass', 'Behind your files and folders');
        const styles = FOLDER_STYLES.map(([style]) => style);
        const folders = new Adw.ComboRow({
            title: 'Folder icons',
            subtitle: 'In the accent color, also on the desktop',
            model: Gtk.StringList.new(FOLDER_STYLES.map(([, name]) => name)),
            selected: styles.indexOf(settings.get_string('folder-style')),
        });
        folders.connect('notify::selected', () =>
            settings.set_string('folder-style', styles[folders.selected]));
        settings.connect('changed::folder-style', () => {
            folders.selected = styles.indexOf(settings.get_string('folder-style'));
        });
        files.add(folders);
        toggle(files, 'folder-motion', 'Folders move under the pointer', 'In the grid view of Files, not with the system icons');

        const look = new Adw.PreferencesGroup({title: 'Look of the glass'});
        page.add(look);
        number(look, 'blur', 'Blur', 'Hides the text of what is behind, 0 turns it off', 0, 100, 5, 0);
        number(look, 'clear', 'How clear', 'Lower is easier to read', 0.2, 0.65, 0.05, 2);

        const windows = new Adw.PreferencesGroup({title: 'Windows'});
        page.add(windows);
        number(windows, 'open-duration', 'Window opening time',
            'Milliseconds, also used when a window is restored', 200, 1500, 20, 0);
        number(windows, 'close-duration', 'Window minimize time',
            'Milliseconds', 200, 1500, 20, 0);
    }
}
