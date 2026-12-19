# Shishir

Water and glass for the GNOME desktop. *Shishir* (শিশির) is the Bangla word for dew.
Supports GNOME Shell 50.

![Files as glass above another window, with the glass dock below](screenshots/files.png)

| | |
| --- | --- |
| ![A window pouring out of its dock icon](screenshots/opening.png) | ![Light gathering in the dock under the pointer](screenshots/dock.png) |
| ![Pocket folder icons in the light style](screenshots/folders.png) | ![The settings window](screenshots/settings.png) |

## Installation

### 1. Download

Download [dock-motion@belalkhandev.github.io.shell-extension.zip](https://github.com/belalkhandev/gnome-shishir/raw/main/dock-motion@belalkhandev.github.io.shell-extension.zip),
or from a terminal:

```sh
wget https://github.com/belalkhandev/gnome-shishir/raw/main/dock-motion@belalkhandev.github.io.shell-extension.zip
```

`dock-motion@belalkhandev.github.io` is the ID of the extension. It appears as **Shishir** in the Extensions app.

### 2. Install

```sh
gnome-extensions install --force dock-motion@belalkhandev.github.io.shell-extension.zip
```

### 3. Restart GNOME Shell

Log out and log back in.

### 4. Enable

```sh
gnome-extensions enable dock-motion@belalkhandev.github.io
```

You can also turn it on in the **Extensions** app. The dock and the top bar turn into glass right away.

### Update

Download the new zip and repeat steps 2 and 3.

### Uninstall

Disable the extension first, so that your own folder icons come back:

```sh
gnome-extensions disable dock-motion@belalkhandev.github.io
gnome-extensions uninstall dock-motion@belalkhandev.github.io
```

If you used the folder icons, you can also delete the icon theme it created:

```sh
rm -r ~/.local/share/icons/DockMotionGlass
```

### Build from source

```sh
git clone https://github.com/belalkhandev/gnome-shishir.git
cd gnome-shishir
gnome-extensions pack --force $(ls *.js | grep -vx -e extension.js -e prefs.js | sed 's/^/--extra-source=/') \
    --extra-source=icons --extra-source=LICENSE --extra-source=README.md .
```

This creates the zip in the same folder; install it with step 2.

## Requirements

The dock and the window animations need **Ubuntu Dock** (part of Ubuntu) or
[Dash to Dock](https://extensions.gnome.org/extension/307/dash-to-dock/).
Everything else also works without a dock extension.

## Features

- **Glass dock**: the bar bends what is behind it, rises under the pointer and gathers light there.
- **Window animations**: a window pours out of its dock icon when it opens or is restored, and flows
  back into it when you minimize it. Closing a window keeps the GNOME animation.
- **Glass top bar**, and glass behind the title bar of every app.
- **Glass windows**: the whole window of Settings, Text Editor and other GNOME apps.
- **Glass Files**: the sidebar and the folder area, each with its own switch.
- **Folder icons**: 3D glass, Pocket, Flow and Solid 3D, in the accent color of your desktop.
- **Moving folders**: in the grid view of Files, the folder under the pointer opens a little.

## Settings

Open them from the **Extensions** app, or with:

```sh
gnome-extensions prefs dock-motion@belalkhandev.github.io
```

| Group | What you can change |
| --- | --- |
| Dock | Light in the glass, border and shadow, swell under the pointer |
| Top bars and windows | Glass for the top bar, app title bars and whole windows |
| Files | Glass for the sidebar and the folder area, folder icons, folder movement |
| Look of the glass | Blur, and how clear the glass is |
| Windows | Opening and minimize time, from 200 to 1500 milliseconds |

The folder icons start as **System default**. Pick another style under **Files** to use them.

## Troubleshooting

### The extension is listed but will not enable

`gnome-extensions enable` runs without an error and the extension shows up in the **Extensions** app,
but it does not turn on and `gnome-extensions info` shows:

```
Enabled: No
State: INITIALIZED
```

This usually means user extensions are switched off for the whole system: the main
**Extensions** switch at the top of the **Extensions** app (or Extension Manager) is off.
While it is off, GNOME does not load any extension you installed yourself, even after you enable it.
Check it with:

```sh
gsettings get org.gnome.shell disable-user-extensions
```

If this prints `true`, turn user extensions back on:

```sh
gsettings set org.gnome.shell disable-user-extensions false
```

You can also turn on the main **Extensions** switch in the app.

### Windows open without the water animation

Check that animations are on in **Settings → Accessibility → Seeing → Reduced Motion**, or with:

```sh
gsettings get org.gnome.desktop.interface enable-animations
```

This should print `true`. The animation also needs a dock on the monitor where the window opens.

### Text is hard to read on the glass

Lower **How clear** or raise **Blur** in the settings.

## License

GPL-2.0-or-later. See [LICENSE](LICENSE).
