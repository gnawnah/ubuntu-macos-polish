#!/usr/bin/env bash
# Removes ubuntu-macos-polish and restores the GNOME settings you had before installing.
# Pass --keep-whitesur to leave the WhiteSur theme, MacTahoe and WhiteSur icons, cursors and wallpapers installed.
set -uo pipefail
STATE="$HOME/.config/ubuntu-macos-polish"
EXT_DIR="$HOME/.local/share/gnome-shell/extensions"
BIN="$HOME/.local/bin"
KEEP=0; [[ "${1:-}" == "--keep-whitesur" ]] && KEEP=1

echo "==> Stopping the icon watcher"
systemctl --user disable --now macify-icons.path >/dev/null 2>&1
systemctl --user disable --now mac-printkey.service >/dev/null 2>&1
"$BIN/macify-icons" --undo 2>/dev/null
rm -f "$HOME/.config/systemd/user/macify-icons."{path,service} "$HOME/.config/systemd/user/mac-printkey.service"
rm -f "$HOME/.config/environment.d/90-ubuntu-macos-polish.conf"
systemctl --user unset-environment FREETYPE_PROPERTIES 2>/dev/null || true
systemctl --user daemon-reload

echo "==> Restoring your previous settings"
if [[ -f "$STATE/restore.sh" ]]; then bash "$STATE/restore.sh"; rm -f "$STATE/restore.sh"; fi
# make sure our extensions are off even if they were enabled after the backup
python3 - <<'PY'
import ast, subprocess
v = subprocess.check_output(['gsettings', 'get', 'org.gnome.shell', 'enabled-extensions']).decode().replace('@as ', '')
ext = [e for e in ast.literal_eval(v) if not e.endswith('@ubuntu-macos-polish')]
subprocess.run(['gsettings', 'set', 'org.gnome.shell', 'enabled-extensions', str(ext)])
PY

echo "==> Removing files"
rm -rf "$EXT_DIR"/{clock-right,mac-dock,mac-launchpad,mac-windows}@ubuntu-macos-polish
rm -f "$BIN"/{macify-icons,mac-dock-blur,launchpad-toggle,mac-printkey}
rm -f "$HOME/.local/share/applications/launchpad.desktop"
rm -rf "$HOME/.local/share/icons/WhiteSur-Mac" "$HOME/.cache/mac-dock"
for css in "$HOME"/.themes/WhiteSur-*/gnome-shell/gnome-shell.css; do
  [[ -f "$css" ]] && sed -i '/>>> ubuntu-macos-polish dock >>>/,/<<< ubuntu-macos-polish dock <<</d' "$css"
done

if (( ! KEEP )); then
  echo "==> Removing WhiteSur"
  SRC="$HOME/.local/src/ubuntu-macos-polish"
  [[ -d "$SRC/WhiteSur-gtk-theme" ]] && (cd "$SRC/WhiteSur-gtk-theme" && TERM="${TERM:-xterm}" ./install.sh -r >/dev/null 2>&1; TERM="${TERM:-xterm}" ./tweaks.sh -f -r >/dev/null 2>&1)
  rm -rf "$HOME"/.local/share/icons/WhiteSur{,-dark,-light,-cursors} "$HOME"/.local/share/icons/MacTahoe{,-dark,-light}
  rm -rf "$HOME"/.local/share/backgrounds/{WhiteSur,Monterey,Ventura,Sonoma,Wallpaper-nord}
  rm -rf "$SRC"
fi
rmdir "$STATE" 2>/dev/null

if [[ "${XDG_SESSION_TYPE:-}" == "x11" ]]; then
  gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
    --method org.gnome.Shell.Eval 'Meta.restart("Restarting…")' >/dev/null 2>&1
  echo "Done."
else
  echo "Done. Log out and back in to finish."
fi
