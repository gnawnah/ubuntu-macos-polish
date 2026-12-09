#!/usr/bin/env bash
# ubuntu-macos-polish installer
#
# Installs WhiteSur (theme, icons, cursors, wallpapers) into your home folder,
# then adds the macOS polish from this repo: dock, Launchpad, clock, icon tiles.
# Nothing is installed system-wide and sudo is never used.
#
# Usage: ./install.sh [--no-whitesur] [--latest] [--no-settings] [--firefox] [--wallpaper NAME]
#   --no-whitesur     skip downloading/installing WhiteSur and MacTahoe (already installed)
#   --latest          take WhiteSur's and MacTahoe's newest versions, not the tested ones
#   --no-settings     install files only; don't change any GNOME settings
#   --firefox         also give Firefox the WhiteSur (Safari-like) look
#   --wallpaper NAME  Ventura-light (default), Ventura-dark, Sonoma-light, Monterey, ...
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$HOME/.local/src/ubuntu-macos-polish"
STATE="$HOME/.config/ubuntu-macos-polish"
EXT_DIR="$HOME/.local/share/gnome-shell/extensions"
BIN="$HOME/.local/bin"
UUIDS=(clock-right@ubuntu-macos-polish mac-dock@ubuntu-macos-polish mac-launchpad@ubuntu-macos-polish mac-windows@ubuntu-macos-polish)
export TERM="${TERM:-xterm}"   # the WhiteSur installer needs a terminal type

WHITESUR=1; LATEST=0; SETTINGS=1; FIREFOX=0; WALLPAPER="Ventura-light"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-whitesur) WHITESUR=0 ;;
    --latest) LATEST=1 ;;
    --no-settings) SETTINGS=0 ;;
    --firefox) FIREFOX=1 ;;
    --wallpaper) WALLPAPER="$2"; shift ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
  shift
done

say() { printf '\n\033[1;34m==>\033[0m %s\n' "$*"; }
die() { printf '\n\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

# ---------------------------------------------------------------- checks
say "Checking your system"
SHELL_VER="$(gnome-shell --version 2>/dev/null | grep -oE '[0-9]+\.[0-9]+' | head -1 || true)"
[[ -n "$SHELL_VER" ]] || die "GNOME Shell not found. This project is for Ubuntu's GNOME desktop."
if [[ "$SHELL_VER" != "3.36" ]]; then
  echo "This was built and tested on GNOME 3.36 (Ubuntu 20.04). You have GNOME $SHELL_VER."
  echo "The theme parts may work, but the extensions rely on 3.36 internals and probably won't."
  read -r -p "Continue anyway? [y/N] " a; [[ "$a" == [yY]* ]] || exit 1
fi
missing=()
for c in wget sassc xmllint glib-compile-resources gtk-update-icon-cache gsettings; do
  command -v "$c" >/dev/null || missing+=("$c")
done
python3 -c 'import PIL' 2>/dev/null || missing+=("python3-pil")
if (( ${#missing[@]} )); then
  echo "Missing: ${missing[*]}"
  echo "Install them with:"
  echo "  sudo apt install -y wget sassc libxml2-utils libglib2.0-dev-bin libgtk-3-bin python3-pil gnome-shell-extensions gnome-tweaks"
  exit 1
fi
mkdir -p "$SRC" "$STATE" "$EXT_DIR" "$BIN"

# ---------------------------------------------------------------- WhiteSur
# The exact versions this repo is tested with, so an upstream change can't break the look.
# --latest takes each project's newest version instead.
declare -A PIN=(
  [WhiteSur-gtk-theme]=d5782652d412137e26fb8ff55b55a5572e4c6995
  [WhiteSur-icon-theme]=73d8040da51a9ed74e47c7366e7e9ff437601a5c
  [MacTahoe-icon-theme]=839848b9a8a38a92a6936e30c4abe35cc6f2546d
  [WhiteSur-cursors]=e190baf618ed95ee217d2fd45589bd309b37672b
  [WhiteSur-wallpapers]=5c1d7ca20b8de0a7efe443792c19e49277262e02
)
fetch() {  # fetch <repo> <branch>
  local d="$SRC/$1" url="https://github.com/vinceliuice/$1/archive/${PIN[$1]}.tar.gz"
  (( LATEST )) && url="https://github.com/vinceliuice/$1/archive/refs/heads/$2.tar.gz"
  rm -rf "$d"; mkdir -p "$d"
  wget -q "$url" -O "$d.tgz" || die "Couldn't download $1"
  tar xzf "$d.tgz" -C "$d" --strip-components=1 && rm "$d.tgz"
}
if (( WHITESUR )); then
  say "Downloading WhiteSur and MacTahoe icons by vinceliuice (GPL-3.0)"
  fetch WhiteSur-gtk-theme master
  fetch WhiteSur-icon-theme master
  fetch MacTahoe-icon-theme main
  fetch WhiteSur-cursors master
  fetch WhiteSur-wallpapers main
  say "Installing WhiteSur theme (with the Apple logo in the top bar)"
  (cd "$SRC/WhiteSur-gtk-theme" && ./install.sh --shell -i apple >/dev/null)
  (( FIREFOX )) && { say "Theming Firefox"; (cd "$SRC/WhiteSur-gtk-theme" && ./tweaks.sh -f >/dev/null); }
  say "Installing MacTahoe and WhiteSur icons, and cursors"
  (cd "$SRC/MacTahoe-icon-theme" && ./install.sh >/dev/null)
  (cd "$SRC/WhiteSur-icon-theme" && ./install.sh >/dev/null)
  (cd "$SRC/WhiteSur-cursors" && ./install.sh >/dev/null)
  say "Installing macOS wallpapers"
  # WhiteSur's script copies a file *to* this path if the folder doesn't exist yet
  [[ -f "$HOME/.local/share/gnome-background-properties" ]] && rm "$HOME/.local/share/gnome-background-properties"
  mkdir -p "$HOME/.local/share/gnome-background-properties"
  (cd "$SRC/WhiteSur-wallpapers" && bash ./install-gnome-backgrounds.sh -s 1080p >/dev/null)
fi
[[ -d "$HOME/.themes/WhiteSur-Light/gnome-shell" ]] || die "WhiteSur isn't installed. Run without --no-whitesur."

# ---------------------------------------------------------------- dock style
say "Adding the dock style to the WhiteSur shell themes"
for css in "$HOME"/.themes/WhiteSur-*/gnome-shell/gnome-shell.css; do
  sed -i '/>>> ubuntu-macos-polish dock >>>/,/<<< ubuntu-macos-polish dock <<</d' "$css"
  cat "$REPO/theme/dock.css" >> "$css"
done

# ---------------------------------------------------------------- our files
say "Installing extensions and helpers"
for u in "${UUIDS[@]}"; do rm -rf "${EXT_DIR:?}/$u"; cp -r "$REPO/extensions/$u" "$EXT_DIR/"; done
install -m 755 "$REPO"/bin/macify-icons "$REPO"/bin/launchpad-toggle "$REPO"/bin/mac-printkey "$BIN/"
mkdir -p "$HOME/.local/share/applications" "$HOME/.config/systemd/user"
sed "s|@BIN@|$BIN|" "$REPO/launchpad.desktop.in" > "$HOME/.local/share/applications/launchpad.desktop"
cp "$REPO/systemd/macify-icons.service" "$REPO/systemd/mac-printkey.service" "$HOME/.config/systemd/user/"
{
  echo "[Unit]"; echo "Description=Watch app launchers for new installs"; echo; echo "[Path]"
  for d in /usr/share/applications /usr/local/share/applications "$HOME/.local/share/applications" \
           /var/lib/snapd/desktop/applications /var/lib/flatpak/exports/share/applications; do
    [[ -d "$d" ]] && echo "PathChanged=$d"
  done
  echo "Unit=macify-icons.service"; echo; echo "[Install]"; echo "WantedBy=default.target"
} > "$HOME/.config/systemd/user/macify-icons.path"

say "Giving non-Mac app icons a macOS tile"
"$BIN/macify-icons" || true

# VS Code: MacTahoe and WhiteSur draw it on a dark tile; use the light tile like the other apps
VSC=""
for t in MacTahoe WhiteSur; do
  f="$HOME/.local/share/icons/$t/apps/scalable/visual-studio-code.svg"
  [[ -z "$VSC" && -f "$f" ]] && VSC="$f"
done
MAC_ICONS="$HOME/.local/share/icons/WhiteSur-Mac/apps/512"
if [[ -n "$VSC" && -d "$MAC_ICONS" ]]; then
  sed -e 's/stop-color="#292929"/stop-color="#eae8e9"/; s/stop-color="#4d4d4d"/stop-color="#f9f8f9"/' \
      -e 's/stop-color="#141414"/stop-color="#eae8e9"/; s/stop-color="#323131"/stop-color="#f9f8f9"/' \
    "$VSC" > "$MAC_ICONS/visual-studio-code.svg"
  for n in vscode visualstudiocode com.visualstudio.code code; do
    ln -sf visual-studio-code.svg "$MAC_ICONS/$n.svg"
  done
fi
# Top-bar icons: Apple's SF Symbols, built from the SF Pro font if it's installed
# (see docs/guide.md); otherwise MacTahoe's icons are used
SF_FONT="$HOME/.local/share/fonts/SF-Pro/SF-Pro.ttf"
if [[ -f "$SF_FONT" ]]; then
  python3 "$REPO/icons/make-menubar-icons.py" "$SF_FONT" "$HOME/.local/share/icons/WhiteSur-Mac/status/symbolic" >/dev/null
else
  echo "  SF Pro isn't installed, so the top bar keeps MacTahoe's icons (see docs/guide.md)."
fi
gtk-update-icon-cache -f -t "$HOME/.local/share/icons/WhiteSur-Mac" >/dev/null 2>&1 || true
systemctl --user daemon-reload
systemctl --user enable --now macify-icons.path >/dev/null 2>&1 || true
# Print key while an app's menu is open: reads the keyboard, so needs the input group
if id -nG "$USER" | grep -qw input; then
  systemctl --user enable mac-printkey.service >/dev/null 2>&1 || true
  systemctl --user restart mac-printkey.service >/dev/null 2>&1 || true
else
  echo "  To take screenshots while an app's menu is open (e.g. in Vitis), run"
  echo "  'sudo usermod -aG input $USER', log out and in, and run ./install.sh again."
fi

# ---------------------------------------------------------------- settings
if (( SETTINGS )); then
  say "Applying macOS-style settings (your current values are saved for uninstall)"
  bash "$REPO/settings.sh" "$STATE/restore.sh" "$WALLPAPER"

  # Text drawn like macOS: FreeType's stem darkening gives thin strokes at small sizes a
  # little more weight, as macOS does. Without it, narrow fonts such as SF Pro look thin,
  # tall and spindly. Every app started after the next login gets it; apps started from
  # the dock get it right away.
  say "Drawing text like macOS (fuller strokes)"
  FT='cff:no-stem-darkening=0 autofitter:no-stem-darkening=0'
  mkdir -p "$HOME/.config/environment.d"
  printf '# ubuntu-macos-polish: draw text like macOS (stem darkening)\nFREETYPE_PROPERTIES="%s"\n' "$FT" \
    > "$HOME/.config/environment.d/90-ubuntu-macos-polish.conf"
  systemctl --user set-environment FREETYPE_PROPERTIES="$FT" 2>/dev/null || true
  gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
    --method org.gnome.Shell.Eval "imports.gi.GLib.setenv('FREETYPE_PROPERTIES', '$FT', true)" >/dev/null 2>&1 || true
fi

# ---------------------------------------------------------------- reload
say "Reloading GNOME Shell"
if [[ "${XDG_SESSION_TYPE:-}" == "x11" ]]; then
  gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
    --method org.gnome.Shell.Eval 'Meta.restart("Restarting…")' >/dev/null || true
  echo "Done. Your open windows stay open."
else
  echo "Done. Log out and back in to load the extensions (Wayland can't reload the shell in place)."
fi
echo "To undo everything: $REPO/uninstall.sh"
