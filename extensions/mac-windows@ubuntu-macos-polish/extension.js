// Round all four corners of every window by the same radius, as on macOS, give it a
// macOS shadow, and put the desktops side by side in a row like macOS Spaces.
//
// Mutter 3.36 rounds only what a window's frame theme rounds (WhiteSur: the top two
// corners of windows with a window-manager title bar), and never the app's own content,
// so Java IDEs, older X11 apps and Electron apps get square bottom corners. Here a
// small shader cuts the corners of each window's picture (its surface) to one radius.
// Maximized, tiled and fullscreen windows stay square, as on a Mac.
//
// Shadows: GNOME draws its shadow round a window's square outline and never under it, so
// a rounded corner showed a bright notch; apps such as Chrome, VS Code and GTK apps draw
// their own, each differently. So for the windows rounded here GNOME's shadow is off, the
// shader clears the margin where apps draw theirs, and one macOS shadow that follows the
// rounded outline sits behind the window's picture, inside the window's own actor, so it
// moves, animates and fades with the window (darker for the focused window, as on a Mac).
// It's a small 9-slice image (shadows/, drawn by make-shadows.py) shared by all windows and
// stretched by the GPU, so resizing costs nothing. Menus, utility windows and splash
// screens keep GNOME's own shadow.
const { Clutter, GLib, GObject, Meta, St } = imports.gi;
const Me = imports.misc.extensionUtils.getCurrentExtension();
const Screenshots = Me.imports.screenshots;

const RADIUS = 10;   // px; the top corners WhiteSur already draws
const RADIUS_GTK = 12;   // GTK apps round their own corners by 12 px (WhiteSur); match them

// the shadow images' layout, from make-shadows.py: how far they reach outside the window
// (top, right, bottom, left) and inside it
const SHADOW_SLICE = { out: [38, 54, 70, 54], in: 48 };
const shadowStyle = (radius, focused) => {
    const [t, r, b, l] = SHADOW_SLICE.out, i = SHADOW_SLICE.in;
    const file = `${Me.path}/shadows/shadow-${radius}-${focused ? 'focused' : 'unfocused'}.png`;
    return `border-image: url("file://${file}") ${t + i} ${r + i} ${b + i} ${l + i};`;
};

const SHADER = `
uniform sampler2D tex;
uniform float W; uniform float H;                       // surface size
uniform float X; uniform float Y; uniform float FW; uniform float FH;   // the visible window in it
uniform float R;
void main() {
  vec4 c = texture2D(tex, cogl_tex_coord_in[0].st);
  vec2 p = cogl_tex_coord_in[0].xy * vec2(W, H) - vec2(X, Y);
  vec2 hs = vec2(FW, FH) * 0.5;
  vec2 d = p - hs;
  vec2 q = abs(d) - (hs - vec2(R, R));
  // clear the margin round the window where apps (Chrome, VS Code, GTK apps) draw their
  // own shadows; the window gets the one behind it instead
  if (q.x > R || q.y > R) {
    c = vec4(0.0);
  } else if (q.x > 0.0 && q.y > 0.0) {
    float r = length(q);
    // carry the window's 1 px edge round the curve: take its colour from the straight
    // top or bottom edge just past the corner
    vec2 s = sign(d);
    vec2 e = hs + vec2(s.x * (hs.x - R), s.y * (hs.y - 0.5));
    vec4 edge = texture2D(tex, (e + vec2(X, Y)) / vec2(W, H));
    c = mix(c, edge, clamp(r - (R - 1.5), 0.0, 1.0));
    c *= clamp(R + 0.5 - r, 0.0, 1.0);
  }
  cogl_color_out = c;
}`;

// Widens the surface's paint area by the shadow's reach (beyond any margin the app already
// has). GNOME works out what to redraw, and what it can skip, from the window's paint area,
// which counts its picture but not other children such as the shadow; without this, moving
// a window would leave bits of shadow behind and a redraw beside a window would wipe them.
// It comes after the corner effect, which sizes its picture by the effects before it only,
// so that picture doesn't grow.
const GrowEffect = GObject.registerClass(
class GrowEffect extends Clutter.Effect {
    _init() {
        super._init();
        this.room = { left: 0, right: 0, top: 0, bottom: 0 };
    }

    vfunc_modify_paint_volume(volume) {
        const g = this.room;
        if (g.left || g.right || g.top || g.bottom) {
            const o = volume.get_origin();
            o.x -= g.left; o.y -= g.top;
            volume.set_origin(o);
            volume.set_width(volume.get_width() + g.left + g.right);
            volume.set_height(volume.get_height() + g.top + g.bottom);
        }
        return true;
    }
});

const TYPES = [Meta.WindowType.NORMAL, Meta.WindowType.DIALOG, Meta.WindowType.MODAL_DIALOG];
const PAD = 1;
const asFloat = v => v + 0.0001;   // GJS passes whole numbers as ints; uniforms are floats

let createdId = 0;
let enabled = false;
let timers = new Set();
let unmanaged = new WeakSet();
let tracked = new Map();   // MetaWindow -> { effect, surface, ids }

function update(win) {
    const t = tracked.get(win);
    if (!t) return;
    // maximized, tiled (GNOME counts these as maximized) and fullscreen windows are square
    const square = win.get_maximized() !== 0 || win.is_fullscreen();
    const buf = win.get_buffer_rect(), frame = win.get_frame_rect();
    // Square windows need no shader, only their margin cut off: clip them to the frame.
    // (The shader's texture also loses the right edge of a window that hangs off the
    // screen, as maximized windows do by 2 px, which left a strip of wallpaper.)
    const none = { left: 0, right: 0, top: 0, bottom: 0 };
    if (square) {
        t.grow.room = none;
        t.shadow.hide();
        t.effect.set_enabled(false);
        if (buf.width !== frame.width || buf.height !== frame.height)
            t.surface.set_clip(frame.x - buf.x, frame.y - buf.y, frame.width, frame.height);
        else
            t.surface.remove_clip();
        t.surface.queue_redraw();
        return;
    }
    t.surface.remove_clip();
    t.effect.set_enabled(frame.width > 2 * RADIUS_GTK && frame.height > 2 * RADIUS_GTK);
    t.effect.set_uniform_value('R', asFloat(t.radius));
    // the effect draws the window into a texture padded by 2 px on the left and top and 1 px
    // on the right and bottom (Clutter's _clutter_actor_box_enlarge_for_effects)
    t.effect.set_uniform_value('W', asFloat(buf.width + PAD * 3));
    t.effect.set_uniform_value('H', asFloat(buf.height + PAD * 3));
    t.effect.set_uniform_value('X', asFloat(frame.x - buf.x + PAD * 2));
    t.effect.set_uniform_value('Y', asFloat(frame.y - buf.y + PAD * 2));
    t.effect.set_uniform_value('FW', asFloat(frame.width));
    t.effect.set_uniform_value('FH', asFloat(frame.height));

    // the shadow, behind the window; a window too small for the image's corners gets none
    const [ot, or, ob, ol] = SHADOW_SLICE.out;
    if (frame.width < 2 * SHADOW_SLICE.in || frame.height < 2 * SHADOW_SLICE.in) {
        t.grow.room = none;
        t.shadow.hide();
        t.surface.queue_redraw();
        return;
    }
    const focused = win.appears_focused;
    if (t.focused !== focused) {
        t.focused = focused;
        t.shadow.set_style(shadowStyle(t.radius, focused));
    }
    t.shadow.set_position(frame.x - buf.x - ol, frame.y - buf.y - ot);
    t.shadow.set_size(frame.width + ol + or, frame.height + ot + ob);
    t.shadow.show();
    t.grow.room = {
        left: Math.max(0, ol - (frame.x - buf.x)),
        top: Math.max(0, ot - (frame.y - buf.y)),
        right: Math.max(0, or - (buf.x + buf.width - frame.x - frame.width)),
        bottom: Math.max(0, ob - (buf.y + buf.height - frame.y - frame.height)),
    };
    // the paint area changed: have GNOME measure it again
    t.surface.queue_redraw();
}

function untrack(win) {
    const t = tracked.get(win);
    if (!t) return;
    t.ids.forEach(([obj, id]) => { try { obj.disconnect(id); } catch (e) {} });
    try { if (t.surface) { t.surface.remove_effect(t.effect); t.surface.remove_effect(t.grow); t.surface.remove_clip(); } } catch (e) {}
    try { t.shadow.destroy(); } catch (e) {}
    try { if (t.actor) t.actor.shadow_mode = Meta.ShadowMode.AUTO; } catch (e) {}
    tracked.delete(win);
}

// A window's actor and picture (surface) appear a moment after the window, and Mutter can
// replace the picture later (e.g. around fullscreen). Keep looking until it's there.
function retrack(win, tries = 20) {
    if (!enabled || tracked.has(win) || unmanaged.has(win)) return;
    if (track(win) || tries <= 0) return;
    const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
        timers.delete(id);
        retrack(win, tries - 1);
        return GLib.SOURCE_REMOVE;
    });
    timers.add(id);
}

function track(win) {
    if (tracked.has(win)) return true;
    if (!TYPES.includes(win.get_window_type())) return true;   // nothing to do: stop looking
    const actor = win.get_compositor_private();
    if (!actor) return false;
    // the surface is the window's picture; GNOME's shadow is drawn by its parent, not in it
    const surface = actor.get_children().find(c => /SurfaceActor/.test(c.toString()));
    if (!surface) return false;
    const effect = new Clutter.ShaderEffect({ shader_type: Clutter.ShaderType.FRAGMENT_SHADER });
    effect.set_shader_source(SHADER);
    effect.set_uniform_value('tex', 0);
    effect.set_uniform_value('R', asFloat(win.is_client_decorated() ? RADIUS_GTK : RADIUS));
    surface.add_effect_with_name('mac-corners', effect);
    // after the corner effect (see GrowEffect)
    const grow = new GrowEffect();
    surface.add_effect_with_name('mac-shadow-room', grow);
    const shadow = new St.Widget({ name: 'mac-window-shadow', visible: false });
    actor.insert_child_below(shadow, surface);
    const t = { effect, grow, shadow, focused: null, surface, actor, ids: [], radius: win.is_client_decorated() ? RADIUS_GTK : RADIUS };
    // this shader draws the shadow, following the rounded corners: GNOME's is off
    actor.shadow_mode = Meta.ShadowMode.FORCED_OFF;
    tracked.set(win, t);
    const on = (obj, sig, cb) => t.ids.push([obj, obj.connect(sig, cb)]);
    on(win, 'size-changed', () => update(win));
    on(win, 'notify::maximized-horizontally', () => update(win));
    on(win, 'notify::maximized-vertically', () => update(win));
    on(win, 'notify::fullscreen', () => update(win));
    on(win, 'notify::appears-focused', () => update(win));
    on(win, 'unmanaged', () => { unmanaged.add(win); untrack(win); });
    // the picture was replaced: round the new one
    on(surface, 'destroy', () => { t.surface = null; untrack(win); retrack(win); });
    update(win);
    return true;
}

function init() {}

// for the mac-printkey helper: Print pressed while an app's menu held the keyboard
function printKey(shift, ctrl, alt) {
    return enabled ? Screenshots.printKey(shift, ctrl, alt) : 'off';
}

function enable() {
    // desktops (Spaces) side by side in one row, as on a Mac, instead of GNOME's column
    global.workspace_manager.override_workspace_layout(Meta.DisplayCorner.TOPLEFT, false, 1, -1);
    // a window's actor and surface are made just after it's created: look once they exist
    enabled = true;
    Screenshots.enable();
    createdId = global.display.connect('window-created', (d, win) => retrack(win));
    global.get_window_actors().forEach(a => retrack(a.meta_window));
}

function disable() {
    global.workspace_manager.override_workspace_layout(Meta.DisplayCorner.TOPLEFT, false, -1, 1);
    enabled = false;
    Screenshots.disable();
    if (createdId) global.display.disconnect(createdId);
    createdId = 0;
    timers.forEach(id => GLib.source_remove(id));
    timers.clear();
    [...tracked.keys()].forEach(untrack);
}
