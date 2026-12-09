#!/usr/bin/env bash
# Checks that every part of ubuntu-macos-polish is installed and working in the running
# desktop. Prints one line per check, OK or FAIL, and exits 1 if anything failed.
# Usage: ./check.sh
set -uo pipefail

fails=0
ok()   { printf '  \033[32mOK\033[0m    %s\n' "$*"; }
bad()  { printf '  \033[31mFAIL\033[0m  %s\n' "$*"; fails=$((fails + 1)); }
info() { printf '  \033[33m--\033[0m    %s\n' "$*"; }
check() { if eval "$2" >/dev/null 2>&1; then ok "$1"; else bad "$1"; fi; }

shell_eval() {   # runs JavaScript in GNOME Shell, prints the result
  gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
    --method org.gnome.Shell.Eval "$1" 2>/dev/null |
    python3 -c '
import sys, ast, json
t = sys.stdin.read().strip().replace("(true,", "(True,", 1).replace("(false,", "(False,", 1)
try:
    ok, v = ast.literal_eval(t)
    v = json.loads(v) if v else ""
except Exception:
    ok, v = False, ""
print(v if ok else "EVAL-FAILED")'
}

echo "Extensions"
for u in user-theme@gnome-shell-extensions.gcampax.github.com clock-right@ubuntu-macos-polish \
         mac-dock@ubuntu-macos-polish mac-launchpad@ubuntu-macos-polish mac-windows@ubuntu-macos-polish; do
  st=$(shell_eval "let e=Main.extensionManager.lookup('$u'); e ? e.state + (e.error ? ' ' + e.error : '') : 'missing'")
  [[ "$st" == "1" ]] && ok "$u is running" || bad "$u is not running ($st)"
done

echo "Theme and settings"
check "WhiteSur-Light shell theme has this repo's style block" \
  "grep -q '>>> ubuntu-macos-polish dock >>>' \"$HOME/.themes/WhiteSur-Light/gnome-shell/gnome-shell.css\""
check "shell theme is WhiteSur-Light" "[[ \$(gsettings get org.gnome.shell.extensions.user-theme name) == \"'WhiteSur-Light'\" ]]"
check "icon theme is WhiteSur-Mac" "[[ \$(gsettings get org.gnome.desktop.interface icon-theme) == \"'WhiteSur-Mac'\" ]]"
check "Launchpad is second in the dock" \
  "gsettings get org.gnome.shell favorite-apps | python3 -c 'import sys,ast; f=ast.literal_eval(sys.stdin.read()); sys.exit(0 if len(f)>1 and f[1]==\"launchpad.desktop\" else 1)'"
check "the dock auto-hides" "[[ \$(gsettings get org.gnome.shell.extensions.dash-to-dock autohide) == true && \$(gsettings get org.gnome.shell.extensions.dash-to-dock dock-fixed) == false ]]"

echo "Top bar"
r=$(shell_eval "
  let p=Main.panel, a=p.statusArea.aggregateMenu, b=a._indicators, kids=b.get_children(), out=[];
  let rb=p._rightBox.get_children();
  out.push(rb[rb.length-1]===p.statusArea.dateMenu.container ? 'clock-right:ok' : 'clock-right:bad');
  let sp=kids.filter(c=>c instanceof imports.gi.St.Button && c.child && c.child.icon_name==='mac-spotlight-symbolic').length;
  let cc=kids.filter(c=>c instanceof imports.gi.St.Icon && c.icon_name==='mac-control-center-symbolic').length;
  out.push('spotlight:'+sp, 'control:'+cc);
  out.push('spacing:'+b.layout_manager.spacing+'/'+Math.round(b.get_theme_node().get_length('spacing')));
  let t=p.statusArea.dateMenu._clockDisplay.text; out.push('clock:'+(/∶/.test(t)||/^\S+ [A-Za-z]+ \d/.test(t)?'bad':'ok'));
  let ni=a._network&&a._network._primaryIndicator; out.push('wifi:'+(!ni||!ni.visible||(ni.width>0&&ni.get_style())?'ok':'bad'));
  out.join(' ')")
[[ "$r" == *clock-right:ok* ]] && ok "date and time sit at the right end" || bad "date and time aren't at the right end ($r)"
[[ "$r" == *spotlight:1* && "$r" == *control:1* ]] && ok "Spotlight and Control Center appear once each" || bad "Spotlight/Control Center count is wrong ($r)"
sp=$(grep -o 'spacing:[0-9]*/[0-9]*' <<<"$r"); [[ "${sp#spacing:}" =~ ^([0-9]+)/([0-9]+)$ && ${BASH_REMATCH[1]} == ${BASH_REMATCH[2]} ]] \
  && ok "status icons are evenly spaced (${BASH_REMATCH[1]} px)" || bad "status icon spacing doesn't match the theme ($sp)"
[[ "$r" == *clock:ok* ]] && ok "clock reads like a Mac (Tue 8 Dec, plain colon)" || bad "clock format is wrong"
[[ "$r" == *wifi:ok* ]] && ok "Wi-Fi icon is drawn at Mac size" || bad "Wi-Fi icon is wrong ($r)"

echo "Dock"
r=$(shell_eval "
  let ext=Main.extensionManager.lookup('ubuntu-dock@ubuntu.com'), docks=[];
  try { docks=ext.imports.docking.DockManager.allDocks||[]; } catch(e) {}
  docks.map(d=>{ let tm=d._themeManager, c=d.dash._container;
    let frosts=d.get_parent().get_children().filter(x=>x.name==='mac-dock-frost').length;
    let items=d.dash._box.get_children().filter(i=>i.child&&i.child._dot);
    let bare=items.filter(i=>!i.child.get_style()||i.child._dot.translation_y===0).length;
    let b=tm._macFrost&&tm._macFrost._box, mon=Main.layoutManager.monitors[d._monitorIndex], spill=0;
    if (b&&b.visible&&mon) { let [x,y,w,h]=[b.x,b.y,b.width,b.height]; if (b.has_clip) { let k=b.get_clip(); x+=k[0]; y+=k[1]; w=k[2]; h=k[3]; }
      spill=(w>0&&h>0&&(x<mon.x||y<mon.y||x+w>mon.x+mon.width||y+h>mon.y+mon.height))?1:0; }
    return [c._macRadius?'shape':'noshape', 'bare='+bare, tm._macFrost&&tm._macFrost._box?'glass':'noglass', 'frosts='+frosts,
            'spill='+spill, 'gap='+(d.dash._box.layout_manager?d.dash._box.layout_manager.spacing:'?')].join(',');
  }).join(' ; ') || 'nodocks'")
if [[ "$r" == nodocks || "$r" == EVAL-FAILED ]]; then bad "no dock found ($r)"
else
  [[ "$r" != *noshape* ]] && ok "dock has the Mac shape" || bad "dock is missing the Mac shape ($r)"
  [[ "$r" != *noglass* ]] && ok "dock has live frosted glass" || bad "dock glass is missing ($r)"
  n=$(grep -o 'shape' <<<"$r" | wc -l); g=$(grep -o 'frosts=[0-9]*' <<<"$r" | head -1); g=${g#frosts=}
  (( g == n )) && ok "one glass layer per dock ($n dock(s))" || bad "$g glass layers for $n dock(s) ($r)"
  [[ "$r" == *spill=1* ]] && bad "dock glass shows outside its screen ($r)" || ok "dock glass stays on its own screen"
  [[ "$r" =~ bare=[1-9] ]] && bad "dock icons have lost their dot space: dots sit on the icons ($r)" || ok "icons sit above their running dots"
  [[ "$r" =~ gap=0[,\ ]|gap=0$ ]] && bad "dock icons have no gap ($r)" || ok "dock icons are spaced"
fi

echo "Launchpad"
r=$(shell_eval "let A=imports.ui.appDisplay.AppIcon.prototype.activate.toString(); /LAUNCHPAD_ID/.test(A)?'patched':'plain'")
[[ "$r" == patched ]] && ok "Launchpad toggles the app grid" || bad "Launchpad click handling isn't installed ($r)"
check "Launchpad launcher exists" "[[ -f \"$HOME/.local/share/applications/launchpad.desktop\" ]]"

echo "Windows"
r=$(shell_eval "
  let out=[];
  let wm=global.workspace_manager, a=wm.get_active_workspace();
  out.push('layout:'+(wm.n_workspaces<2||a.get_neighbor(Meta.MotionDirection.DOWN)===a?'row':'column'));
  let T=[Meta.WindowType.NORMAL,Meta.WindowType.DIALOG,Meta.WindowType.MODAL_DIALOG];
  let wins=global.get_window_actors().filter(x=>T.includes(x.meta_window.get_window_type()));
  let missing=wins.filter(x=>{let s=x.get_children().find(c=>/SurfaceActor/.test(c.toString())); return !s||s.get_effects().filter(e=>e.get_name&&e.get_name()==='mac-corners').length!==1;}).map(x=>x.meta_window.get_wm_class());
  out.push('corners:'+wins.length+'/'+(wins.length-missing.length)+':'+missing.join('|'));
  let badShadow=wins.filter(x=>{let w=x.meta_window, f=w.get_frame_rect(), s=x.get_children().find(c=>/SurfaceActor/.test(c.toString()));
    let sh=x.get_children().find(c=>c.name==='mac-window-shadow'); if(!s||!sh) return true;
    let names=s.get_effects().map(e=>e.get_name()), ok=names.indexOf('mac-corners')>=0&&names.indexOf('mac-corners')<names.indexOf('mac-shadow-room');
    let square=w.get_maximized()!==0||w.is_fullscreen()||f.width<96||f.height<96;
    return !ok||x.shadow_mode!==Meta.ShadowMode.FORCED_OFF||(square?sh.visible:!sh.visible);}).map(x=>x.meta_window.get_wm_class());
  out.push('shadows:'+wins.length+'/'+(wins.length-badShadow.length)+':'+badShadow.join('|'));
  let tr=imports.gi.Shell.WindowTracker.get_default();
  let unl=wins.filter(x=>!x.meta_window.is_skip_taskbar()&&!x.meta_window.get_transient_for()).filter(x=>{let ap=tr.get_window_app(x.meta_window); return !ap||!ap.get_app_info();}).map(x=>x.meta_window.get_wm_class());
  out.push('unlinked:'+unl.join('|'));
  out.join(' ')")
[[ "$r" == *layout:row* ]] && ok "desktops sit side by side" || bad "desktops are stacked vertically ($r)"
c=$(grep -o 'corners:[^ ]*' <<<"$r"); IFS=':/' read -r _ n m miss <<<"$c"
[[ -n "$n" && "$n" == "$m" ]] && ok "all $n windows have rounded corners" || bad "windows without rounded corners: ${miss:-?} ($c)"
c=$(grep -o 'shadows:[^ ]*' <<<"$r"); IFS=':/' read -r _ n m miss <<<"$c"
[[ -n "$n" && "$n" == "$m" ]] && ok "windows have macOS shadows (none when maximized)" || bad "windows with a wrong shadow: ${miss:-?} ($c)"
u=$(grep -o 'unlinked:[^ ]*' <<<"$r"); u=${u#unlinked:}
[[ -z "$u" ]] && ok "every window shows its app's icon in the dock" || info "windows with no launcher (dock shows their own icon): $u"

echo "Icons and fonts"
check "icon watcher is running" "systemctl --user is-active --quiet macify-icons.path"
check "WhiteSur-Mac icon cache is valid" "gtk-update-icon-cache --validate \"$HOME/.local/share/icons/WhiteSur-Mac\""
check "text is drawn like macOS (stem darkening, in this session)" \
  "tr '\\0' '\\n' < /proc/\$(pgrep -x gnome-shell | head -1)/environ | grep -q '^FREETYPE_PROPERTIES=.*no-stem-darkening=0'"
if [[ -f "$HOME/.local/share/fonts/SF-Pro/SF-Pro.ttf" ]]; then
  check "top bar uses Apple's SF Symbols" "[[ -f \"$HOME/.local/share/icons/WhiteSur-Mac/status/symbolic/mac-spotlight-symbolic.svg\" ]]"
  check "SF Pro is the interface font" "fc-match 'SF Pro Text' | grep -qi 'SF Pro'"
else
  info "SF Pro isn't installed: the top bar uses MacTahoe's icons"
fi

echo "Screenshots"
if id -nG "$USER" | grep -qw input; then
  check "Print works while an app's menu is open (mac-printkey)" "systemctl --user is-active --quiet mac-printkey.service"
else
  info "not in the input group: Print won't work while an app's menu is open (see the guide)"
fi

echo "Touchpad"
if command -v libinput-gestures >/dev/null; then
  check "three-finger swipe (libinput-gestures) is running" "pgrep -f '^python3 /usr/bin/libinput-gestures'"
else
  info "libinput-gestures isn't installed (optional)"
fi

echo
if (( fails )); then echo "$fails check(s) failed."; exit 1; else echo "Everything works."; fi
