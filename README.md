# ubuntu-macos-polish

Make Ubuntu 20.04 (GNOME 3.36) look and work like macOS Tahoe: a floating glass dock
on every screen, Launchpad, the Tahoe menu bar, rounded windows and Mac icons for
every app, including apps that don't ship one.

![Ubuntu 20.04 with ubuntu-macos-polish](docs/images/desktop.png)

| Menu bar, left | Menu bar, right |
|---|---|
| ![Apple logo and app name](docs/images/menubar-left.png) | ![Status icons and clock](docs/images/menubar-right.png) |

| Dock | Mac tile for a non-Mac icon |
|---|---|
| ![Dock](docs/images/dock.png) | ![Icon tile](docs/images/icon-tile.png) |

It builds on vinceliuice's [WhiteSur](https://github.com/vinceliuice/WhiteSur-gtk-theme)
and [MacTahoe](https://github.com/vinceliuice/MacTahoe-icon-theme) themes and adds what a
theme alone can't do. The installer downloads the exact versions of both that this repo
is tested with, so an upstream change can't break the look. Everything installs into
your home folder, without `sudo`.

## Features

### Dock

- **Mac proportions** measured from a real Mac dock: padding, icon gaps, small
  running-app dots under the icons, and a corner radius of 30% of the dock's height.
  Everything scales with the icon size.
- **Floats** just above the screen edge with all four corners rounded. Ubuntu Dock
  normally squares off the bottom two.
- **Live frosted glass**: windows and wallpaper behind the dock are blurred in real time.
- **On every screen**: each monitor gets its own dock (Settings → Appearance → Show on).
- **Repairs itself**: GNOME rebuilds the docks after unlocking, a resume from suspend,
  a monitor change or a settings change, and sometimes drops their styling. The extension
  restyles each rebuilt dock and also checks every 2 seconds, fixing anything that's off.
  Each check takes about 0.06 ms and uses no extra memory.
- **The right icon for every window**: some apps (Java and Eclipse IDEs such as Xilinx
  Vitis and Vivado, installers, AppImages) open windows GNOME can't link to their
  launcher, so the dock shows a generic icon. The extension finds the launcher from the
  window's process and teaches GNOME the link, for good.

### Launchpad

A Launchpad icon sits second in the dock, after Finder. Click it to open the app grid
and again to close it. **Esc** closes the grid in one press (GNOME needs two), and so does
clicking empty space.

### Menu bar

- Fully transparent like macOS Tahoe, with Mac spacing and a right-sized Apple logo.
- The app name shows without an icon.
- Status icons in Mac order: sound, battery, Wi-Fi, Spotlight (opens search), Control
  Center (opens the system menu), then the clock as `Tue 8 Dec 2:39 PM`.
- With Apple's SF Pro font installed, the icons are Apple's own **SF Symbols**, built on
  your machine from your copy of the font ([how](docs/guide.md#6-clock-on-the-right)).

### Windows and desktops

- **Rounded corners** on all four corners of every window, as on a Mac. GNOME 3.36 leaves
  the bottom corners square on Java IDEs, older apps and Electron apps. Maximized, tiled
  and fullscreen windows stay square.
- **macOS window shadows** that follow the rounded corners: soft and dropped down, darker
  on the window you're using and lighter on the others. Every window gets the same one,
  in place of GNOME's square shadow and the different ones apps such as Chrome, VS Code
  and GTK apps draw themselves. Maximized, tiled and fullscreen windows have none.
- **Desktops side by side**, like Mac Spaces, instead of GNOME's vertical stack.
- **Screenshots with a menu open**: menus in Java IDEs such as Vitis and in older apps
  take over the keyboard, so GNOME never sees Print. A small helper catches the key
  anyway. Shift+Print freezes the screen with the menu showing, then lets you select an
  area, like macOS. This needs you in the `input` group (`sudo usermod -aG input $USER`).

### Icons

- macOS Tahoe icons from MacTahoe, with WhiteSur filling the gaps, plus macOS cursors and
  wallpapers.
- **A Mac tile for every other app**: apps neither set covers get a macOS squircle tile
  (Apple's icon grid, logo centred), the way macOS shows non-Mac icons. A background
  watcher does the same for apps you install later.

### Settings

Window buttons on the left, new windows centred, natural scrolling, no hot corner, and an
auto-hiding dock that reliably comes back on hover.
Text is drawn like macOS: thin strokes get a little extra weight at small sizes, so
narrow fonts such as SF Pro look full rather than thin and tall.

## Requirements

- Ubuntu 20.04 with the default GNOME 3.36 desktop and Ubuntu Dock.
- An **X11 session** is recommended. Wayland works too, but you'll need to log out and
  back in after installing.

The extensions use GNOME Shell 3.36 internals, so **they won't work on GNOME 40 or later**
(Ubuntu 22.04 and newer). The WhiteSur part works there; see [the guide](docs/guide.md).

## Install

```bash
sudo apt install -y wget sassc libxml2-utils libglib2.0-dev-bin libgtk-3-bin python3-pil gnome-shell-extensions gnome-tweaks
git clone https://github.com/gnawnah/ubuntu-macos-polish.git
cd ubuntu-macos-polish
./install.sh
```

Before changing anything, the installer saves your current GNOME settings so the
uninstaller can put them back.

| Option | What it does |
|---|---|
| `--wallpaper NAME` | `Ventura-light` (default), `Ventura-dark`, `Sonoma-light`, `Monterey`, `WhiteSur`, ... |
| `--firefox` | Also give Firefox the WhiteSur (Safari-like) look |
| `--no-whitesur` | Skip downloading WhiteSur and MacTahoe (if you already have them) |
| `--latest` | Use WhiteSur's and MacTahoe's newest versions instead of the tested ones |
| `--no-settings` | Install the files but don't change any settings |

## Check that it all works

```bash
./check.sh
```

This tests every part in the running desktop (extensions, menu bar, docks, Launchpad,
window corners and shadows, icons, fonts, touchpad gestures) and prints OK or FAIL for
each. Run it after an update or if something looks off.

## Uninstall

```bash
./uninstall.sh                 # remove everything and restore your previous settings
./uninstall.sh --keep-whitesur # keep WhiteSur and MacTahoe, remove only this repo's parts
```

## More

The [guide](docs/guide.md) explains each part and how to do it by hand. It also covers SF
Pro and SF Symbols, the login screen, Firefox, Chrome, two monitors of different sizes,
and troubleshooting.

## How it works

The installer sets up four GNOME Shell extensions, a style block in the WhiteSur shell
theme, an icon theme and a background icon watcher:

| Part | What it does |
|---|---|
| `mac-dock` | Hooks Ubuntu Dock's own theming function to apply the Mac geometry after it, adds the glass, watches for dock rebuilds and repairs them, and links unmatched windows to their launchers |
| `mac-launchpad` | Makes the Launchpad icon toggle the app grid, and closes the grid on Esc or a click on empty space |
| `clock-right` | Lays out the right side of the menu bar and sizes its icons |
| `mac-windows` | Rounds window corners, gives windows macOS shadows, puts the desktops in a row, and takes screenshots that menus would block |
| `mac-printkey` | A tiny service that reads the Print key from the keyboard (about 10 MB, no CPU while idle) and passes it on when an app's menu holds the keyboard |
| `macify-icons` | Renders Mac tiles into a small `WhiteSur-Mac` icon theme (which inherits MacTahoe, then WhiteSur), run by a systemd path unit whenever apps change |

Some details:

- **Live blur.** Shell's background blur can't be put on Ubuntu Dock directly, because the
  dock draws through an offscreen buffer for its slide animation, leaving nothing behind it
  to blur. Instead, a layer under the dock holds live clones of the wallpaper and the
  visible windows, blurred with `Shell.BlurEffect` and cut to the dock's shape by a small
  GLSL shader. It costs about 3% of one CPU core while the dock is showing.
- **Rounded windows.** A GLSL shader on each window's picture clears the margin round the
  window (where apps draw their own shadows) and cuts the corners to a 10 px radius, or 12
  px for GTK apps to match their own rounding. It carries the window's edge colour round
  each curve.
- **Window shadows.** GNOME draws its shadow round a window's square outline, so a
  rounded corner would show a bright notch. Instead, GNOME's shadow is off for those
  windows and a 9-slice image of a macOS shadow sits behind each one, inside the window's
  own actor, so it moves, animates and fades with the window. The image is drawn once by
  `make-shadows.py` (a Gaussian blur of a rounded box) and stretched by the GPU, so a
  resize costs nothing. A small effect widens the window's paint area to cover the
  shadow, so GNOME redraws it correctly when the window moves or something changes under
  it.
- **Window matching.** For a window GNOME can't link, the extension reads its process and
  parents in `/proc` and picks the launcher whose program shares their install folder. It
  then writes the window's class into your copy of that launcher as `StartupWMClass`.

## Credits and license

- [WhiteSur](https://github.com/vinceliuice/WhiteSur-gtk-theme) GTK theme, icons, cursors
  and wallpapers, and [MacTahoe](https://github.com/vinceliuice/MacTahoe-icon-theme) icons,
  by vinceliuice, GPL-3.0. They're downloaded at install time, not redistributed here.
- SF Pro and SF Symbols belong to Apple and aren't included. The installer only uses a
  copy you've downloaded yourself.
- macOS, Finder, Launchpad and Spotlight are trademarks of Apple Inc. This project isn't
  affiliated with Apple.
- This repo: [GPL-3.0](LICENSE).
