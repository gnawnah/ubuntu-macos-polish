# Guide

`install.sh` does all of this for you. This guide explains each step, shows how to do
it by hand, and covers the extras the installer leaves to you.

- [1. Install the tools](#1-install-the-tools)
- [2. WhiteSur theme, icons, cursors, wallpapers](#2-whitesur-theme-icons-cursors-wallpapers)
- [3. Turn on the theme](#3-turn-on-the-theme)
- [4. Dock](#4-dock)
- [5. Launchpad](#5-launchpad)
- [6. Clock on the right](#6-clock-on-the-right)
- [7. Mac icons for every app](#7-mac-icons-for-every-app)
- [8. Mac-like settings](#8-mac-like-settings)
- [9. Extras](#9-extras): login screen, Firefox, Chrome, two monitors
- [10. Troubleshooting](#10-troubleshooting)

## 1. Install the tools

```bash
sudo apt install -y wget sassc libxml2-utils libglib2.0-dev-bin libgtk-3-bin python3-pil gnome-shell-extensions gnome-tweaks
```

`sassc` builds the theme, `libxml2-utils` is checked for by the WhiteSur installer,
`python3-pil` draws the dock glass and icon tiles, and `gnome-shell-extensions` provides
**User Themes**, which lets the top bar use a custom theme.

## 2. WhiteSur theme, icons, cursors, wallpapers

All four install into your home folder without `sudo`:

```bash
mkdir -p ~/.local/src && cd ~/.local/src
for r in WhiteSur-gtk-theme WhiteSur-icon-theme WhiteSur-cursors; do
  wget -qO- https://github.com/vinceliuice/$r/archive/refs/heads/master.tar.gz | tar xz
done
wget -qO- https://github.com/vinceliuice/WhiteSur-wallpapers/archive/refs/heads/main.tar.gz | tar xz
wget -qO- https://github.com/vinceliuice/MacTahoe-icon-theme/archive/refs/heads/main.tar.gz | tar xz

(cd WhiteSur-gtk-theme-master && ./install.sh --shell -i apple)   # -i apple = Apple logo in the top bar
(cd MacTahoe-icon-theme-main && ./install.sh)                     # macOS Tahoe app icons
(cd WhiteSur-icon-theme-master && ./install.sh)                    # fills the gaps
(cd WhiteSur-cursors-master && ./install.sh)
mkdir -p ~/.local/share/gnome-background-properties              # see note below
(cd WhiteSur-wallpapers-main && ./install-gnome-backgrounds.sh -s 1080p)
```

Notes:

- Newer WhiteSur versions show workspace dots instead of the Apple logo unless you pass
  `--shell -i apple`.
- If you run the installer from a script or a non-terminal (for example an IDE), set
  `TERM=xterm` first, or it exits silently right after "Installing 'gnome-theme-switcher'".
- Create `~/.local/share/gnome-background-properties` before installing the wallpapers.
  If it doesn't exist, the wallpaper script copies a *file* to that path, and the
  wallpapers never show up in **Settings → Background**.

## 3. Turn on the theme

```bash
gsettings set org.gnome.desktop.interface gtk-theme 'WhiteSur-Light'
gsettings set org.gnome.desktop.wm.preferences theme 'WhiteSur-Light'
gsettings set org.gnome.desktop.interface icon-theme 'WhiteSur'        # WhiteSur-Mac after step 7
gsettings set org.gnome.desktop.interface cursor-theme 'WhiteSur-cursors'
gnome-extensions enable user-theme@gnome-shell-extensions.gcampax.github.com
gsettings set org.gnome.shell.extensions.user-theme name 'WhiteSur-Light'
```

On GNOME 3.36 the top bar theme loads only after the shell restarts. On X11, press
**Alt+F2**, type `r` and press Enter (your windows stay open). On Wayland, log out and
back in.

The top bar is mostly transparent with white text, so it looks like a plain dark bar
on Ubuntu's dark default wallpaper. Use a light macOS wallpaper to see the frosted effect:

```bash
gsettings set org.gnome.desktop.background picture-uri "file://$HOME/.local/share/backgrounds/Ventura/Ventura-light.jpg"
```

## 4. Dock

Ubuntu Dock settings for macOS behaviour:

```bash
D=org.gnome.shell.extensions.dash-to-dock
gsettings set $D dock-position 'BOTTOM'
gsettings set $D extend-height false
gsettings set $D dock-fixed false
gsettings set $D autohide true
gsettings set $D intellihide true
gsettings set $D require-pressure-to-show false   # reveal on touch, not only on a hard push
gsettings set $D show-delay 0.1         # short pause before the dock slides in
gsettings set $D animation-time 0.15    # slide duration
gsettings set $D transparency-mode 'DEFAULT'      # let the extension draw the glass
gsettings set $D running-indicator-style 'DEFAULT'
gsettings set $D click-action 'minimize-or-previews'
gsettings set $D show-trash true
gsettings set $D show-mounts false
```

Two things to know about `autohide` and `dock-fixed`:

- **Settings → Appearance → Auto-hide the Dock** only flips `dock-fixed`. If `autohide`
  is off at the same time, the hidden dock reappears only unreliably.
- `require-pressure-to-show` makes the dock wait for a firm push against the screen
  edge, which feels like it "doesn't trigger". Turn it off.

The **macOS dock** extension (`extensions/mac-dock@ubuntu-macos-polish`) adds the look.
Its proportions come from a real Mac dock and are relative to the icon size S:

| | Mac | Here |
|---|---|---|
| Icon tile as share of dock height | 56% | about 60% (icons a bit bigger) |
| Padding around icons | 0.26 × S | 0.18 × S |
| Gap between icons | 0.17 × S | 0.17 × S |
| Corner radius | 30% of dock height (best circular fit to Apple's squircle) | same |
| Glass | live blur of what's behind, lifted about +35 per channel | live blur (sigma 20) + white tint 0.12 |

To tweak them, edit the constants at the top of `extension.js` (`PAD`, `GAP`, `RADIUS`,
`DOT`, `BLUR_SIGMA`, `TINT`), then reinstall.

The glass is a **live** blur: windows behind the dock show through blurred, as on a Mac.
Fullscreen apps that bypass the compositor (some games and video players) can't be
mirrored, so behind those you'll see the plain tint.

## 5. Launchpad

Ubuntu Dock can only put **Show Applications** at either end. To get the Mac order
(Finder, Launchpad, ...), the installer hides that button and adds a **Launchpad**
launcher as the second favourite. The **mac-launchpad** extension makes:

- clicking Launchpad **toggle** the app grid. GNOME closes the overview before launching
  an app, so the extension intercepts the click inside the shell, otherwise a second
  click would just reopen the grid.
- **Esc** close the grid in one press. GNOME normally steps back to the windows view first.
- clicking empty space in the grid close it, like Launchpad. Dragging to change pages
  doesn't count as a click.

## 6. Clock on the right

The **clock-right** extension lays out the right side of the top bar like macOS:
sound, battery, Wi-Fi, Spotlight (click to search), Control Center (opens the system
menu), then the date and time ("Tue 8 Dec 11:56 AM"). The theme CSS makes the top bar
fully transparent like macOS Tahoe, gives it Mac spacing, and hides the app icon next
to the app name.

**Apple's own icons (SF Symbols).** macOS draws these icons with SF Symbols, which ship
inside Apple's SF Pro font. Apple's licence doesn't allow redistributing them, so this
repo builds the icons on your machine from your own copy of the font:

1. Download **SF Pro** from <https://developer.apple.com/fonts/> (free; read Apple's
   licence first) and extract `SF-Pro.ttf` from the `.dmg` and the `.pkg` inside it,
   for example with [7-Zip](https://www.7-zip.org/) (`7zz x`), which reads Apple's
   compression.
2. Copy it to `~/.local/share/fonts/SF-Pro/SF-Pro.ttf` and run `./install.sh --no-whitesur`,
   or run `python3 icons/make-menubar-icons.py` directly.

This replaces the top-bar icons (sound, battery, Wi-Fi, Spotlight, Control Center) and the
system menu's icons (brightness, night light, settings, lock, power, airplane mode,
location, microphone). Bluetooth keeps MacTahoe's icon, because SF Symbols has no
Bluetooth symbol. Without SF Pro the top bar keeps MacTahoe's icons.

For the macOS format, also set:

```bash
gsettings set org.gnome.desktop.interface clock-format '12h'
gsettings set org.gnome.desktop.interface clock-show-weekday true
```

## 7. Mac icons for every app

`bin/macify-icons` finds every visible app whose icon is in neither MacTahoe nor
WhiteSur, puts the app's own icon on a macOS tile, and saves the tiles into the
`WhiteSur-Mac` icon theme (MacTahoe, then WhiteSur, plus these tiles). A systemd user path unit re-runs it whenever an app is
installed:

```bash
systemctl --user status macify-icons.path   # the watcher
macify-icons                                # run it by hand
macify-icons --undo                         # remove the launcher copies it made
```

The installer also gives **VS Code** the light tile: MacTahoe and WhiteSur draw it on a dark
tile, which stands out next to the other apps.

**Windows that show the wrong icon in the dock.** GNOME links a window to its launcher by
the window's class. Some apps (Java and Eclipse IDEs such as Xilinx Vitis, installers,
AppImages) use a class that matches no launcher, so the dock shows the window's own icon
instead of the app's tile. The dock extension fixes this by itself: for such a window it
finds the launcher whose program sits in the same install folder as the window's process,
and writes `StartupWMClass=<the window's class>` into your copy of that launcher in
`~/.local/share/applications`. The window switches to the right icon within a few seconds,
and the app's windows match from then on. The log shows each link it makes:
`journalctl --user | grep "mac-dock: linked"`.

Apps that only ship a small icon will look a little soft on the tile. Windows without
an app launcher behind them (for example a running installer) can't be themed.

**Rounded window corners.** The **mac-windows** extension rounds all four corners of every
window by the same radius (10 px, the top radius WhiteSur already draws). Window themes
can't do this on GNOME 3.36: Mutter only rounds a window's title bar and always draws the
app's content as a full rectangle, so the bottom corners stay square. The extension cuts
the corners of each window's picture with a small shader instead, and carries the window's
thin edge round the curve. GTK apps keep their own 12 px corners. Change `RADIUS` at the
top of its `extension.js` to taste.

It also gives every rounded window the same macOS shadow, following the rounded corners:
larger and darker on the window you're using, lighter on the others. It replaces GNOME's
own shadow (square, so it left a bright notch at each rounded corner) and the ones apps such
as Chrome, VS Code and GTK apps draw in a transparent margin round their windows, which
the shader clears. Menus keep GNOME's shadow. To change the shadow, edit `STYLES` in the
extension's `shadows/make-shadows.py`, run it, and copy the numbers it prints into
`SHADOW_SLICE` in `extension.js`.

The same extension puts the desktops side by side in a row, like Mac Spaces. Switch with
**Ctrl+Alt+Left/Right**. GNOME removes a desktop as soon as it's empty and you leave it.

## 8. Mac-like settings

```bash
gsettings set org.gnome.desktop.wm.preferences button-layout 'close,minimize,maximize:'
gsettings set org.gnome.mutter center-new-windows true
gsettings set org.gnome.desktop.interface enable-hot-corners false
gsettings set org.gnome.desktop.peripherals.touchpad natural-scroll true
gsettings set org.gnome.desktop.peripherals.touchpad tap-to-click true
```

## 9. Extras

These aren't done by `install.sh`.

**Login screen** (needs `sudo`; changes system files):

```bash
cd ~/.local/src/ubuntu-macos-polish/WhiteSur-gtk-theme
sudo ./tweaks.sh -g -b ~/.local/share/backgrounds/Ventura/Ventura-light.jpg
# undo: sudo ./tweaks.sh -g -r
```

**Firefox**: run `./install.sh --firefox`, or `./tweaks.sh -f` in the WhiteSur folder
while Firefox is closed. Then open **☰ → More tools → Customize toolbar** and drag the
**+** (new tab) button into the title bar.

**Chrome**: open `chrome://settings/appearance`, set **Theme** to **GTK** and leave
**Use system title bar and borders** off. Chrome then follows the left-side window
buttons.

**Fonts**: the installer leaves fonts alone. If you've installed SF Pro for the top-bar
icons (see [6](#6-clock-on-the-right)), you can also make it the interface font, at your
own discretion under Apple's licence:

```bash
gsettings set org.gnome.desktop.interface font-name 'SF Pro Text 10.5'
```

Inter is the closest free alternative. Ubuntu's own font often reads better on
non-Retina screens and mixes better with CJK text.

The installer also turns on FreeType's *stem darkening*, which gives thin strokes a little
extra weight at small sizes, as macOS does. Without it, SF Pro and other narrow fonts look
thin and tall on Linux. It's set in `~/.config/environment.d/90-ubuntu-macos-polish.conf`
and applies to apps started after it's set (fully after the next login).

**Two monitors with different sizes** (for example a 14" laptop under a 24" monitor,
both 1080p): open **Settings → Displays**, pick the smaller screen and set **Scale** to
150% or 175%, leaving the bigger one at 100%. On X11 this needs the
`x11-randr-fractional-scaling` experimental feature, which Ubuntu 20.04 turns on when
you enable fractional scaling.

## 10. Troubleshooting

**Check everything at once.** `./check.sh` in the repo tests every part in the running
desktop (extensions, top bar, dock, Launchpad, window corners, icons, fonts, swipe) and
prints OK or FAIL for each. Most failures are fixed by reinstalling with
`./install.sh --no-whitesur`.

**Print does nothing while a menu is open** (in Vitis, Vivado or other Java and older
apps). Those menus take over the keyboard, so GNOME never sees the key. The `mac-printkey`
service reads Print straight from the keyboard and takes the screenshot instead: Print for
the screen, Alt+Print for the window, Shift+Print for an area (the screen freezes with the
menu showing, the menu closes, and you select on the frozen picture), and Ctrl with any of
them to copy instead of save. It needs read access to the keyboard, so you must be in the
`input` group: `sudo usermod -aG input $USER`, log out and in, then `./install.sh
--no-whitesur`. Check it with `systemctl --user status mac-printkey`.

**The top bar didn't change.** Check that User Themes is enabled
(`gnome-extensions info user-theme@gnome-shell-extensions.gcampax.github.com`), then
restart the shell (Alt+F2, `r`) or log out and back in.

**No Apple logo.** Reinstall the theme with `./install.sh --shell -i apple` in the
WhiteSur folder.

**Dock looks plain after a WhiteSur reinstall.** Reinstalling WhiteSur rewrites the
theme file and removes the dock style block. Run this repo's `./install.sh --no-whitesur`
again.

**Logs.** `journalctl --user -f | grep -i -E "mac-dock|ubuntu-macos-polish"`
