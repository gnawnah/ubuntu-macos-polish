// Match windows to their launchers when the app doesn't say which launcher it belongs to.
//
// GNOME links a window to an app launcher (.desktop file) by the window's class. Many apps
// (Java/Eclipse IDEs such as Xilinx Vitis, installers, AppImages) open windows whose class
// matches nothing, so the dock shows a generic window icon instead of the app's Mac tile.
//
// For such a window, find the launcher whose program lives in the same install folder as the
// window's process (or one of its parents), or has the same program name. Then write the
// window's class into the user's copy of that launcher as StartupWMClass, so GNOME links
// this window now and the app's windows from then on.
const { GLib, Gio, Meta, Shell } = imports.gi;

const USER_APPS = GLib.build_filenamev([GLib.get_user_data_dir(), 'applications']);
// install folders too general to identify an app
const GENERIC = new Set(['/', '/usr', '/usr/local', '/opt', '/snap', '/bin', '/sbin', '/tmp',
    '/app', GLib.get_home_dir(), GLib.build_filenamev([GLib.get_home_dir(), '.local'])]);
const BIN_DIRS = new Set(['bin', 'sbin', 'lib', 'lib64', 'libexec']);

let windowCreatedId = 0, installedId = 0;
let relink = new Set();   // windows taught a class, waiting for GNOME to reread the launchers
let pending = new Set();

function later(ms, fn) {
    const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        pending.delete(id);
        fn();
        return GLib.SOURCE_REMOVE;
    });
    pending.add(id);
}

function readFile(path) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        // decode by hand: /proc/*/cmdline separates arguments with NULs, which
        // byteArray.toString would stop at
        return ok ? Array.from(bytes, b => String.fromCharCode(b)).join('') : null;
    } catch (e) {
        return null;
    }
}

function realpath(path) {
    try {
        const f = Gio.File.new_for_path(path);
        const info = f.query_info('standard::symlink-target', Gio.FileQueryInfoFlags.NONE, null);
        const t = info.get_symlink_target();
        if (!t) return path;
        return t.startsWith('/') ? t : GLib.build_filenamev([GLib.path_get_dirname(path), t]);
    } catch (e) {
        return path;
    }
}

// executables of the window's process and its parents, up to the session manager
function processPaths(pid) {
    const paths = [];
    for (let i = 0; i < 8 && pid > 1; i++) {
        const exe = realpath(`/proc/${pid}/exe`);
        // stop at the shell or session that started the app
        if (i > 0 && /\/(systemd|gnome-shell|gnome-session[^/]*|init)$/.test(exe || '')) break;
        if (exe && exe.startsWith('/')) paths.push(exe);
        const cmd = readFile(`/proc/${pid}/cmdline`);
        if (cmd) {
            // interpreters and launch scripts: the script path is in the arguments
            cmd.split('\0').filter(a => a.startsWith('/')).slice(0, 3).forEach(a => paths.push(a));
        }
        const stat = readFile(`/proc/${pid}/stat`);
        if (!stat) break;
        const ppid = parseInt(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
        if (!ppid) break;
        pid = ppid;
    }
    return paths;
}

// the launcher's program, and the app's install folder (the program's folder, or its
// parent when the program sits in bin/)
function launcherTarget(info) {
    let exec = info.get_executable();
    if (!exec) return null;
    if (!exec.startsWith('/')) exec = GLib.find_program_in_path(exec) || exec;
    if (!exec.startsWith('/')) return { exec, name: exec, root: null };
    exec = realpath(exec);
    let root = GLib.path_get_dirname(exec);
    if (BIN_DIRS.has(GLib.path_get_basename(root))) root = GLib.path_get_dirname(root);
    if (GENERIC.has(root) || root.split('/').length < 3) root = null;
    return { exec, name: GLib.path_get_basename(exec), root };
}

function findLauncher(win) {
    const pid = win.get_pid();
    if (!pid || pid <= 0) return null;
    // the shell's own windows belong to no launcher
    if (/\/gnome-shell$/.test(realpath(`/proc/${pid}/exe`))) return null;
    const paths = processPaths(pid);
    if (!paths.length) return null;
    const names = new Set(paths.map(p => GLib.path_get_basename(p)));
    // ties (several apps in one install folder) go to the launcher named like the window
    const cls = (win.get_wm_class() || '').toLowerCase();
    const named = a => cls && (a.get_name().toLowerCase().includes(cls) ||
        GLib.path_get_basename(a.get_executable() || '').toLowerCase() === cls) ? 0.5 : 0;
    let best = null, bestScore = 0, tie = false;
    for (const app of Shell.AppSystem.get_default().get_installed()) {
        if (!(app instanceof Gio.DesktopAppInfo) || app.get_nodisplay()) continue;
        const t = launcherTarget(app);
        if (!t) continue;
        let score = 0;
        if (paths.includes(t.exec)) score = 1000;
        else if (t.root && paths.some(p => p.startsWith(t.root + '/'))) score = t.root.length;
        else if (names.has(t.name) && !/^(sh|bash|dash|env|java|python\d*(\.\d+)?|node|electron|wine|mono)$/.test(t.name)) score = 1;
        if (score) score += named(app);
        if (score > bestScore) { best = app; bestScore = score; tie = false; }
        else if (score && score === bestScore && app.get_name() !== best.get_name()) tie = true;
    }
    return tie ? null : best;
}

function setWmClass(path, wmClass) {
    const text = readFile(path);
    if (text === null) return false;
    const lines = text.split('\n');
    const start = lines.findIndex(l => l.trim() === '[Desktop Entry]');
    if (start < 0) return false;
    let end = lines.findIndex((l, i) => i > start && l.startsWith('['));
    if (end < 0) end = lines.length;
    const i = lines.findIndex((l, j) => j > start && j < end && l.startsWith('StartupWMClass='));
    if (i >= 0) lines[i] = `StartupWMClass=${wmClass}`;
    else lines.splice(start + 1, 0, `StartupWMClass=${wmClass}`);
    return GLib.file_set_contents(path, lines.join('\n'));
}

function teach(win) {
    if (linked(win)) return;                          // already linked to a launcher
    if (win.is_skip_taskbar() || win.get_transient_for()) return;
    if (![Meta.WindowType.NORMAL, Meta.WindowType.DIALOG].includes(win.get_window_type())) return;
    const wmClass = win.get_wm_class();
    if (!wmClass) return;
    const info = findLauncher(win);
    if (!info) return;
    const file = info.get_filename();
    if (!file) return;
    // write into the user's own copy of the launcher; it takes precedence over the system one
    const id = info.get_id();
    const userFile = file.startsWith(USER_APPS + '/') ? file : GLib.build_filenamev([USER_APPS, id]);
    if (userFile !== file) {
        GLib.mkdir_with_parents(USER_APPS, 0o755);
        if (!GLib.file_test(userFile, GLib.FileTest.EXISTS))
            Gio.File.new_for_path(file).copy(Gio.File.new_for_path(userFile), Gio.FileCopyFlags.NONE, null, null);
    }
    if (!setWmClass(userFile, wmClass)) return;
    // macify-icons rebuilds launcher copies from the original: keep the class there too
    if (GLib.file_test(userFile + '.macify-bak', GLib.FileTest.EXISTS)) setWmClass(userFile + '.macify-bak', wmClass);
    log(`mac-dock: linked windows of class "${wmClass}" to ${id}`);
    // GNOME rereads the launchers some seconds later; until then, keep asking it to look
    // at the window again
    relink.add(win);
    retry(win, 15);
}

function linked(win) {
    const app = Shell.WindowTracker.get_default().get_window_app(win);
    return app && app.get_app_info();
}

function retry(win, tries) {
    later(2000, () => {
        if (!relink.has(win)) return;
        try { win.notify('wm-class'); } catch (e) { relink.delete(win); return; }
        if (linked(win) || tries <= 1) relink.delete(win);
        else retry(win, tries - 1);
    });
}

function relinkAll() {
    relink.forEach(w => {
        try { w.notify('wm-class'); } catch (e) { relink.delete(w); return; }
        if (linked(w)) relink.delete(w);
    });
}

function check(win) {
    // the class and pid arrive a moment after the window is created
    later(500, () => { try { teach(win); } catch (e) { logError(e, 'mac-dock window match'); } });
}

function enable() {
    windowCreatedId = global.display.connect('window-created', (d, win) => check(win));
    installedId = Shell.AppSystem.get_default().connect('installed-changed', () => later(200, relinkAll));
    global.get_window_actors().forEach(a => check(a.meta_window));
}

function disable() {
    if (windowCreatedId) global.display.disconnect(windowCreatedId);
    windowCreatedId = 0;
    if (installedId) Shell.AppSystem.get_default().disconnect(installedId);
    installedId = 0;
    relink.clear();
    pending.forEach(id => GLib.source_remove(id));
    pending.clear();
}
