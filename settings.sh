#!/usr/bin/env bash
# Applies the macOS-style GNOME settings.
# Usage: settings.sh RESTORE_FILE WALLPAPER
# Before the first change, every key's current value is written to RESTORE_FILE
# (only if it doesn't exist yet, so reinstalling never loses your original setup).
set -euo pipefail
RESTORE="$1"; WALLPAPER="${2:-Ventura-light}"

D=org.gnome.shell.extensions.dash-to-dock
I=org.gnome.desktop.interface
WALL_FILE="$(ls "$HOME"/.local/share/backgrounds/*/"$WALLPAPER".* 2>/dev/null | head -1 || true)"

# schema key value
SETTINGS=(
  "$I gtk-theme 'WhiteSur-Light'"
  "$I icon-theme 'WhiteSur-Mac'"
  "$I cursor-theme 'WhiteSur-cursors'"
  "$I clock-format '12h'"
  "$I clock-show-weekday true"
  "$I clock-show-date true"
  "$I enable-hot-corners false"
  "$I show-battery-percentage false"
  "org.gnome.desktop.wm.preferences theme 'WhiteSur-Light'"
  "org.gnome.desktop.wm.preferences button-layout 'close,minimize,maximize:'"
  "org.gnome.shell.extensions.user-theme name 'WhiteSur-Light'"
  "org.gnome.mutter center-new-windows true"
  "org.gnome.desktop.peripherals.touchpad natural-scroll true"
  "org.gnome.desktop.peripherals.touchpad tap-to-click true"
  "$D dock-position 'BOTTOM'"
  "$D extend-height false"
  "$D dock-fixed false"
  "$D autohide true"
  "$D intellihide true"
  "$D require-pressure-to-show false"
  "$D show-delay 0.1"
  "$D animation-time 0.15"
  "$D hide-delay 0.3"
  "$D dash-max-icon-size 48"
  "$D transparency-mode 'DEFAULT'"
  "$D running-indicator-style 'DEFAULT'"
  "$D custom-theme-shrink true"
  "$D click-action 'minimize-or-previews'"
  "$D show-trash true"
  "$D show-mounts false"
  "$D show-show-apps-button false"
)
if [[ -n "$WALL_FILE" ]]; then
  SETTINGS+=("org.gnome.desktop.background picture-uri 'file://$WALL_FILE'")
  SETTINGS+=("org.gnome.desktop.background picture-options 'zoom'")
  SETTINGS+=("org.gnome.desktop.screensaver picture-uri 'file://$WALL_FILE'")
fi
EXTRA_KEYS=("org.gnome.shell enabled-extensions" "org.gnome.shell favorite-apps")

if [[ ! -f "$RESTORE" ]]; then
  {
    echo "#!/usr/bin/env bash"
    echo "# Restores the GNOME settings you had before ubuntu-macos-polish was installed."
    for s in "${SETTINGS[@]}" "${EXTRA_KEYS[@]}"; do
      read -r schema key _ <<<"$s"
      v="$(gsettings get "$schema" "$key" 2>/dev/null)" || continue
      printf 'gsettings set %s %s %q\n' "$schema" "$key" "$v"
    done
  } > "$RESTORE"
fi

for s in "${SETTINGS[@]}"; do
  read -r schema key value <<<"$s"
  gsettings set "$schema" "$key" "$value" 2>/dev/null || echo "  (skipped $schema $key)"
done

# extensions: User Themes + ours
python3 - <<'EOF'
import ast, subprocess
def get(k): return ast.literal_eval(subprocess.check_output(['gsettings', 'get', 'org.gnome.shell', k]).decode().replace('@as ', ''))
def put(k, v): subprocess.run(['gsettings', 'set', 'org.gnome.shell', k, str(v)], check=True)
ext = get('enabled-extensions')
for u in ['user-theme@gnome-shell-extensions.gcampax.github.com', 'clock-right@ubuntu-macos-polish',
          'mac-dock@ubuntu-macos-polish', 'mac-launchpad@ubuntu-macos-polish',
          'mac-windows@ubuntu-macos-polish']:
    if u not in ext: ext.append(u)
put('enabled-extensions', ext)
fav = [f for f in get('favorite-apps') if f != 'launchpad.desktop']
fav.insert(1 if fav else 0, 'launchpad.desktop')   # second, right after Finder, like macOS
put('favorite-apps', fav)
EOF
