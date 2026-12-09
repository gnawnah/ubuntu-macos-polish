const Main = imports.ui.main;
const GLib = imports.gi.GLib;
const Meta = imports.gi.Meta;
const Clutter = imports.gi.Clutter;
const St = imports.gi.St;
const Shell = imports.gi.Shell;

const WindowMatch = imports.misc.extensionUtils.getCurrentExtension().imports.windowmatch;

const DOCK_UUID = 'ubuntu-dock@ubuntu.com';

// Proportions measured from a real macOS dock, relative to icon size S
// (the dock height is H = S + 2 * PAD + 2px border):
//   padding around icons   ~0.18 * S (a real Mac is ~0.26; slightly bigger icons read better here)
//   gap between icons      ~0.17 * S
//   corner radius          ~0.30 * H (best circular fit to Apple's squircle)
//   running dot            centred in the bottom padding, ~1/10 * S wide, round
const PAD = 0.18;
const GAP = 0.17;
const RADIUS = 0.30;
const DOT = 1 / 10;

// Glass: live blur of whatever is behind the dock, plus a light tint (the Mac lifts
// what's behind by roughly +35 per channel).
const BLUR_SIGMA = 20;
const TINT = 'rgba(255, 255, 255, 0.12)';
const BORDER = 'rgba(255, 255, 255, 0.28)';

let original = null;
let patchedProto = null;
let stateId = 0;
let hooks = [];   // [object, signalId]

// Connect a signal and remember it for disable(). Ubuntu Dock rebuilds its actors
// (e.g. on theme changes), so forget the hooks of any actor that gets destroyed.
function addHook(obj, signal, callback) {
    hooks.push([obj, obj.connect(signal, callback)]);
    if (!obj._macDestroyHooked && obj instanceof Clutter.Actor) {
        obj._macDestroyHooked = true;
        obj.connect('destroy', () => { hooks = hooks.filter(([o]) => o !== obj); });
    }
}

// --- live frosted glass --------------------------------------------------------
// Shell.BlurEffect's BACKGROUND mode can't be used on the dock itself: Ubuntu Dock
// draws through an offscreen buffer for its slide animation, so there is nothing
// "behind" it to blur. Instead, a separate actor under the dock holds live clones of
// the wallpaper and the visible windows, lined up with the screen. It is blurred
// (ACTOR mode) and cut to the dock's rounded shape by a small shader, so the glass
// shows a real, live blur of whatever is behind the dock.

const MARGIN = 2 * BLUR_SIGMA;   // extra mirrored area so the blur has pixels to sample at the edges

const MASK_SHADER = `
uniform sampler2D tex;
uniform float W; uniform float H; uniform float R; uniform float M;
void main() {
  vec2 p = cogl_tex_coord_in[0].xy * vec2(W + 2.0 * M, H + 2.0 * M) - vec2(M, M);
  vec2 q = abs(p - vec2(W, H) * 0.5) - (vec2(W, H) * 0.5 - vec2(R, R));
  float dist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - R;
  float a = clamp(0.5 - dist, 0.0, 1.0);
  cogl_color_out = texture2D(tex, cogl_tex_coord_in[0].st) * a;
}`;

// GJS passes whole numbers as ints; the shader's uniforms are floats.
const asFloat = v => v + 0.0001;

var LiveFrost = class LiveFrost {
    constructor(themeManager) {
        this._tm = themeManager;
        this._dock = themeManager._actor;
        this._c = themeManager._dash._container;
        this._signals = [];
        this._key = null;

        this._box = new St.Widget({ name: 'mac-dock-frost', reactive: false, clip_to_allocation: true });
        this._mirror = new Clutter.Actor();
        this._box.add_child(this._mirror);
        this._mask = new Clutter.ShaderEffect({ shader_type: Clutter.ShaderType.FRAGMENT_SHADER });
        this._mask.set_shader_source(MASK_SHADER);
        this._mask.set_uniform_value('tex', 0);
        // effects run innermost-last: blur the mirror, then cut the result to shape
        this._box.add_effect_with_name('mac-mask', this._mask);
        this._box.add_effect_with_name('mac-blur',
            new Shell.BlurEffect({ mode: Shell.BlurMode.ACTOR, sigma: BLUR_SIGMA, brightness: 1.0 }));
        this._dock.get_parent().insert_child_below(this._box, this._dock);

        const rebuild = () => this._queueRebuild();
        this._connect(global.display, 'restacked', rebuild);
        this._connect(global.display, 'window-created', rebuild);
        ['minimize', 'unminimize', 'map', 'destroy', 'switch-workspace'].forEach(s =>
            this._connect(global.window_manager, s, rebuild));
        this._connect(Main.layoutManager, 'monitors-changed', rebuild);
        this._connect(Main.overview, 'showing', () => this._setVisible());
        this._connect(Main.overview, 'hidden', () => this._setVisible());

        // follow the dock (it slides in and out; its size changes with the apps in it)
        const sync = () => this._queueSync();
        for (let a = this._c; a && a !== this._dock.get_parent(); a = a.get_parent())
            this._connect(a, 'notify::allocation', sync);
        this._connect(this._dock, 'destroy', () => this.destroy());

        this._offScreen = false;
        this._setVisible();
        this._rebuild();
        this._sync();
    }

    _connect(obj, signal, cb) {
        const entry = [obj, obj.connect(signal, cb)];
        this._signals.push(entry);
        // actors can be destroyed before us (Ubuntu Dock rebuilds its docks when displays
        // change); forget their handlers then, so we never touch a freed object
        if (obj instanceof Clutter.Actor && signal !== 'destroy')
            obj.connect('destroy', () => { entry[0] = null; });
    }

    // shown only outside the overview and while some of it is on the dock's screen
    _setVisible() {
        if (this._box) this._box.visible = !Main.overview.visible && !this._offScreen;
    }

    _queueSync() {
        if (this._syncLater) return;
        this._syncLater = Meta.later_add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._syncLater = 0;
            this._sync();
            return false;
        });
    }

    _queueRebuild() {
        if (this._rebuildLater) return;
        this._rebuildLater = Meta.later_add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._rebuildLater = 0;
            this._rebuild();
            return false;
        });
    }

    _clone(source) {
        const clone = new Clutter.Clone({ source });
        // keep each clone where its source is (windows move and resize)
        clone.add_constraint(new Clutter.BindConstraint({ source, coordinate: Clutter.BindCoordinate.POSITION }));
        this._mirror.add_child(clone);
    }

    _rebuild() {
        if (!this._box) return;
        this._mirror.destroy_all_children();
        // wallpaper(s)
        (Main.layoutManager._bgManagers || []).forEach(m => {
            if (m.backgroundActor) this._clone(m.backgroundActor);
            if (!m._macFrostHooked) {
                m._macFrostHooked = true;
                this._connect(m, 'changed', () => this._queueRebuild());
            }
        });
        // visible windows on the current workspace, bottom to top
        const ws = global.workspace_manager.get_active_workspace();
        global.get_window_actors().forEach(actor => {
            const w = actor.get_meta_window();
            if (!w || w.minimized || !actor.visible) return;
            if (!w.is_on_all_workspaces() && w.get_workspace() !== ws) return;
            this._clone(actor);
        });
    }

    _sync() {
        if (!this._box) return;
        const [x, y] = this._c.get_transformed_position();
        const [w, h] = this._c.get_transformed_size();
        const X = Math.round(x) - MARGIN, Y = Math.round(y) - MARGIN;
        const W = Math.round(w), H = Math.round(h);
        this._box.set_position(X, Y);
        this._box.set_size(W + 2 * MARGIN, H + 2 * MARGIN);
        this._mirror.set_position(-X, -Y);   // mirror stays aligned with the screen
        // only mirror this dock's own screen: with two screens the blur margin would
        // otherwise pull in the neighbouring screen (mirror coordinates are screen ones)
        const mon = Main.layoutManager.monitors[this._dock._monitorIndex];
        if (mon) this._mirror.set_clip(mon.x, mon.y, mon.width, mon.height);
        // The glass never leaves its dock's screen: a hidden dock slides off the screen
        // edge, and where another screen sits beyond that edge, the glass would slide onto
        // it as an empty tinted panel. Cut it at the edge, and hide it once it's past.
        const area = glassArea(X, Y, W + 2 * MARGIN, H + 2 * MARGIN, mon);
        if (area) this._box.set_clip(area.x - X, area.y - Y, area.width, area.height);
        else this._box.remove_clip();
        // hidden once the dock itself is off the screen (its blur margin may still overlap)
        const off = !!mon && (!area || !glassArea(X + MARGIN, Y + MARGIN, W, H, mon));
        if (off !== this._offScreen) { this._offScreen = off; this._setVisible(); }
        const R = this._c._macRadius || Math.round(RADIUS * H);
        const key = `${W}x${H}r${R}`;
        if (key !== this._key) {
            this._key = key;
            this._mask.set_uniform_value('W', asFloat(W));
            this._mask.set_uniform_value('H', asFloat(H));
            this._mask.set_uniform_value('R', asFloat(R));
            this._mask.set_uniform_value('M', asFloat(MARGIN));
        }
    }

    destroy() {
        if (!this._box) return;
        if (this._syncLater) Meta.later_remove(this._syncLater);
        if (this._rebuildLater) Meta.later_remove(this._rebuildLater);
        this._signals.forEach(([obj, id]) => { if (obj) try { obj.disconnect(id); } catch (e) {} });
        this._signals = [];
        (Main.layoutManager._bgManagers || []).forEach(m => { delete m._macFrostHooked; });
        this._box.destroy();
        this._box = null;
        if (this._tm._macFrost === this) delete this._tm._macFrost;
    }
};

// the part of a glass box (screen coordinates) that lies on its screen; null if none
function glassArea(x, y, w, h, mon) {
    if (!mon) return null;
    const x0 = Math.max(x, mon.x), y0 = Math.max(y, mon.y);
    const x1 = Math.min(x + w, mon.x + mon.width), y1 = Math.min(y + h, mon.y + mon.height);
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}

// true if the glass draws anything outside its dock's screen
function glassOutside(f) {
    const b = f._box, mon = Main.layoutManager.monitors[f._dock._monitorIndex];
    if (!mon || !b.visible) return false;
    let [x0, y0, w, h] = [b.x, b.y, b.width, b.height];
    if (b.has_clip) {
        const [cx, cy, cw, ch] = b.get_clip();
        x0 += cx; y0 += cy; w = cw; h = ch;
    }
    if (w <= 0 || h <= 0) return false;
    return x0 < mon.x || y0 < mon.y || x0 + w > mon.x + mon.width || y0 + h > mon.y + mon.height;
}

function ensureFrost(tm) {
    if (!tm._macFrost && tm._actor && tm._actor.get_parent() && tm._dash && tm._dash._container)
        tm._macFrost = new LiveFrost(tm);
    else if (tm._macFrost)
        tm._macFrost._queueSync();
}

// --- dock layout -----------------------------------------------------------------

function dockModules() {
    const ext = Main.extensionManager.lookup(DOCK_UUID);
    if (!ext || !ext.imports || !ext.imports.theming) return null;
    return ext.imports;
}

function allDocks(m) {
    try { return m.docking.DockManager.allDocks || []; } catch (e) { return []; }
}

function geometry(dash) {
    const s = dash.iconSize || 48;
    const pad = Math.round(PAD * s);
    const gap = Math.round(GAP * s);
    const h = s + 2 * pad + 2;
    const radius = Math.round(RADIUS * h);
    const dot = Math.max(5, Math.round(DOT * s));
    // The icon row clips its children, so the space under each icon (where the dot goes)
    // must live inside the item: 'below' px of item padding + the rest as dock padding.
    const below = Math.max(pad - 3, dot + 2);
    const dotShift = Math.round(below / 2 + dot / 2);
    return { s, pad, gap, radius, dot, below, dotShift };
}

function styleDots(dash, g) {
    const items = dash._box ? dash._box.get_children() : [];
    items.forEach(item => {
        const icon = item.child;
        if (!icon) return;
        icon.set_style(`padding: 0 0 ${g.below}px 0;`);
        if (!icon._dot) return;
        icon._dot.set_style(`width: ${g.dot}px; height: ${g.dot}px; border-radius: ${g.dot / 2}px; margin-bottom: 0;`);
        icon._dot.translation_y = g.dotShift;
    });
}

function applyLayout(dash) {
    if (!dash || !dash._container) return;
    const g = geometry(dash);
    if (dash._box) {
        dash._box.set_style(`spacing: ${g.gap}px;`);
        // St doesn't always copy the CSS spacing into the layout (e.g. after the dock is
        // rebuilt), which leaves icons touching: set it on the layout manager directly.
        if (dash._box.layout_manager) dash._box.layout_manager.spacing = g.gap;
    }
    // align the Show Applications button with the app icons (not their dot space below)
    if (dash._showAppsIcon) dash._showAppsIcon.translation_y = -g.below;
    styleDots(dash, g);
    return g;
}

function hookDash(dash, themeManager) {
    if (!dash || dash._macHooked) return;
    dash._macHooked = true;
    // Ubuntu Dock destroys docks when it rebuilds them; don't touch a destroyed one later
    if (!dash._macDestroyWatched) {
        dash._macDestroyWatched = true;
        dash.connect('destroy', () => { dash._macGone = true; });
    }
    const refresh = () => {
        themeManager._adjustTheme();
        return GLib.SOURCE_REMOVE;
    };
    addHook(dash, 'icon-size-changed', () => GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, refresh));
    if (dash._box)
        addHook(dash._box, 'actor-added', () => GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            if (!dash._macGone) styleDots(dash, geometry(dash));
            return GLib.SOURCE_REMOVE;
        }));
}

// --- self-repair ----------------------------------------------------------------
// Ubuntu Dock rebuilds and restyles its docks on many events (displays, settings, theme,
// lock screen). Rather than chase each one, check every dock against the Mac layout every
// couple of seconds (it's cheap: a few property reads) and put back whatever is off.

function dockProblems(d) {
    const dash = d.dash, c = dash && dash._container, tm = d._themeManager;
    if (!c || !dash._box || dash._macGone) return [];
    const g = geometry(dash), out = [];
    if (c._macRadius !== g.radius || !(c.get_style() || '').includes(`border-radius: ${g.radius}px`))
        out.push('shape');
    if (dash._box.layout_manager && dash._box.layout_manager.spacing !== g.gap) out.push('spacing');
    const want = `padding: 0 0 ${g.below}px 0;`;
    dash._box.get_children().forEach(item => {
        const icon = item.child;
        if (!icon) return;
        if (icon.get_style() !== want) out.push('icon space');
        else if (icon._dot && icon._dot.translation_y !== g.dotShift) out.push('dot');
    });
    if (dash._showAppsIcon && dash._showAppsIcon.translation_y !== -g.below) out.push('show-apps');
    const f = tm && tm._macFrost;
    if (!f || !f._box || !f._box.get_parent()) out.push('glass');
    else {
        const [x, y] = c.get_transformed_position();
        if (Math.abs(f._box.x - (Math.round(x) - MARGIN)) > 1 || Math.abs(f._box.y - (Math.round(y) - MARGIN)) > 1)
            out.push('glass position');
        if (glassOutside(f)) out.push('glass position');
    }
    return [...new Set(out)];
}

function healDocks() {
    const m = dockModules();
    if (!m || !patchedProto) return;
    allDocks(m).forEach(d => {
        let problems;
        try { problems = dockProblems(d); } catch (e) { return; }   // dock mid-teardown
        if (!problems.length) return;
        // the dock is still sliding or being built: its glass follows on its own
        if (problems.length === 1 && problems[0] === 'glass position') {
            if (d._themeManager._macFrost) d._themeManager._macFrost._queueSync();
            return;
        }
        log(`mac-dock: repaired ${problems.join(', ')} on the dock on display ${d._monitorIndex}`);
        try {
            hookDash(d.dash, d._themeManager);
            d._themeManager._adjustTheme();   // shape, spacing, icons, dots, glass
            styleDots(d.dash, geometry(d.dash));
        } catch (e) { logError(e, 'mac-dock repair'); }
    });
}

let healId = 0, healMonitorsId = 0;
function startHealing() {
    stopHealing();
    healId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 2, () => { healDocks(); return GLib.SOURCE_CONTINUE; });
    healMonitorsId = Main.layoutManager.connect('monitors-changed', () =>
        [300, 1500].forEach(ms => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { healDocks(); return GLib.SOURCE_REMOVE; })));
}
function stopHealing() {
    if (healId) GLib.source_remove(healId);
    if (healMonitorsId) Main.layoutManager.disconnect(healMonitorsId);
    healId = healMonitorsId = 0;
}

// Re-apply the Mac layout to every dock after Ubuntu Dock rebuilds them
let toggledId = 0, toggledManager = null;
function watchRebuilds(m) {
    let dm;
    try { dm = m.docking.DockManager.getDefault(); } catch (e) { return; }
    if (!dm || dm === toggledManager) return;
    unwatchRebuilds();
    toggledManager = dm;
    toggledId = dm.connect('toggled', () => {
        // twice: now, and once the new docks have filled with icons
        [50, 500].forEach(ms => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            const mm = dockModules();
            if (mm && patchedProto) refreshAll(mm);
            return GLib.SOURCE_REMOVE;
        }));
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1200, () => { healDocks(); return GLib.SOURCE_REMOVE; });
    });
}
function unwatchRebuilds() {
    if (toggledManager && toggledId) try { toggledManager.disconnect(toggledId); } catch (e) {}
    toggledManager = null; toggledId = 0;
}

function refreshAll(m) {
    allDocks(m).forEach(d => {
        try {
            hookDash(d.dash, d._themeManager);
            d._themeManager._adjustTheme();
        } catch (e) { logError(e, 'mac-dock'); }
    });
}

function patch() {
    const m = dockModules();
    if (!m) return;
    const proto = m.theming.ThemeManager.prototype;
    if (patchedProto === proto) { watchRebuilds(m); refreshAll(m); return; }
    unpatch();
    original = proto._adjustTheme;
    patchedProto = proto;
    watchRebuilds(m);
    proto._adjustTheme = function () {
        original.call(this);
        const dash = this._dash;
        const c = dash && dash._container;
        if (!c) return;
        const g = applyLayout(dash);
        // docks rebuilt by Ubuntu Dock (display changes, settings) are new dashes whose icons
        // arrive after this runs: hook each one so its icons get the dot space as they appear
        hookDash(dash, this);
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            if (!dash._macGone) styleDots(dash, geometry(dash));
            return GLib.SOURCE_REMOVE;
        });
        c._macRadius = g.radius;
        c.set_style((c.get_style() || '') +
            `border-radius: ${g.radius}px; border: 1px solid ${BORDER};` +
            `padding: ${g.pad}px ${g.pad}px ${g.pad - g.below}px ${g.pad}px; spacing: ${g.gap}px;` +
            `background-color: ${TINT}; box-shadow: none;`);
        try { ensureFrost(this); } catch (e) { logError(e, 'mac-dock frost'); }
    };
    refreshAll(m);
}

function unpatch() {
    if (patchedProto && original) patchedProto._adjustTheme = original;
    patchedProto = null;
    original = null;
}

function init() {}

function enable() {
    WindowMatch.enable();
    startHealing();
    patch();
    // Ubuntu Dock may load (or reload) after us: patch again whenever it changes state.
    stateId = Main.extensionManager.connect('extension-state-changed', (mgr, ext) => {
        if (ext.uuid === DOCK_UUID) patch();
    });
}

function disable() {
    stopHealing();
    WindowMatch.disable();
    if (stateId) Main.extensionManager.disconnect(stateId);
    stateId = 0;
    hooks.forEach(([obj, id]) => { try { obj.disconnect(id); } catch (e) {} });
    hooks = [];
    const m = dockModules();
    unwatchRebuilds();
    unpatch();
    if (m) allDocks(m).forEach(d => {
        try {
            if (d._themeManager._macFrost) d._themeManager._macFrost.destroy();
            d.dash._macHooked = false;
            delete d.dash._container._macRadius;
            if (d.dash._box) { d.dash._box.set_style(null); if (d.dash._box.layout_manager) d.dash._box.layout_manager.spacing = 0; }
            if (d.dash._showAppsIcon) d.dash._showAppsIcon.translation_y = 0;
            d.dash._box.get_children().forEach(i => { if (!i.child) return; i.child.set_style(null); if (i.child._dot) { i.child._dot.set_style(null); i.child._dot.translation_y = 0; } });
            d._themeManager._adjustTheme();
        } catch (e) {}
    });
}
