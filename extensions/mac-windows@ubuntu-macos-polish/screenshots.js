// Screenshots while an app's menu is open.
//
// On X11, an open menu in many apps (Java and Eclipse IDEs such as Xilinx Vitis, older GTK
// and Qt apps) grabs the keyboard and mouse, so the Print key goes to the app and GNOME
// never sees it. The mac-printkey helper reads Print straight from the keyboard and calls
// printKey() here; if GNOME didn't get the key, the screenshot is taken here instead.
//
// Print saves the screen, Alt+Print the window, Shift+Print an area you select; with Ctrl
// it goes to the clipboard instead, as in GNOME. For an area, the screen is frozen first
// (menu included), the menu is closed so the app lets go of the mouse, and the area is
// selected on the frozen picture, like macOS.
const { Clutter, Cogl, GdkPixbuf, Gio, GLib, Shell, St } = imports.gi;
const Main = imports.ui.main;
const Screenshot = imports.ui.screenshot;

let accelId = 0, lastAccel = 0, busy = false, keyboard = null;

function enable() {
    // GNOME's screenshot keys are grabbed by the settings daemon through the shell: each
    // one that reaches GNOME passes through here
    accelId = global.display.connect('accelerator-activated', () => {
        lastAccel = GLib.get_monotonic_time();
    });
}

function disable() {
    if (accelId) global.display.disconnect(accelId);
    accelId = 0;
    keyboard = null;
}

// Called by mac-printkey a moment after Print is pressed. Returns what was done.
function printKey(shift, ctrl, alt) {
    if (busy) return 'busy';
    if (GLib.get_monotonic_time() - lastAccel < 1500000) return 'handled by GNOME';
    // only on the desktop itself: not on the lock screen, in the overview or a shell dialog
    if (Main.sessionMode.isLocked || Main.actionMode !== Shell.ActionMode.NORMAL || Main.modalCount > 0)
        return 'not now';
    busy = true;
    try {
        if (shift) freezeArea(ctrl);
        else capture(alt ? 'window' : 'screen', ctrl);
    } catch (e) {
        busy = false;
        logError(e, 'mac-windows screenshot');
        return 'failed';
    }
    return 'taken';
}

function capture(what, clip) {
    const shot = new Shell.Screenshot();
    const stream = Gio.MemoryOutputStream.new_resizable();
    const done = (finish, res) => {
        try {
            const [, area] = finish(res);
            stream.close(null);
            output(stream.steal_as_bytes(), clip, area);
        } catch (e) {
            logError(e, 'mac-windows screenshot');
        }
        busy = false;
    };
    if (what === 'window')
        shot.screenshot_window(true, false, stream, (o, res) => done(r => shot.screenshot_window_finish(r), res));
    else
        shot.screenshot(false, stream, (o, res) => done(r => shot.screenshot_finish(r), res));
}

function freezeArea(clip) {
    const shot = new Shell.Screenshot();
    const stream = Gio.MemoryOutputStream.new_resizable();
    shot.screenshot(false, stream, (o, res) => {
        let frozen = null;
        try {
            shot.screenshot_finish(res);
            stream.close(null);
            const loader = new GdkPixbuf.PixbufLoader();
            loader.write_bytes(stream.steal_as_bytes());
            loader.close();
            const pix = loader.get_pixbuf();
            // the screen as it was, menu included, over the live one
            const image = new Clutter.Image();
            image.set_data(pix.get_pixels(),
                pix.get_has_alpha() ? Cogl.PixelFormat.RGBA_8888 : Cogl.PixelFormat.RGB_888,
                pix.get_width(), pix.get_height(), pix.get_rowstride());
            frozen = new Clutter.Actor({ content: image, x: 0, y: 0,
                                         width: pix.get_width(), height: pix.get_height() });
            Main.uiGroup.add_child(frozen);
            Main.uiGroup.set_child_above_sibling(frozen, null);
            // close the app's menu (it gets Esc) so it lets go of the keyboard and mouse
            pressEscape();
            whenGrabbable(frozen, 60, ok => {
                if (!ok) { finish(frozen); return; }
                select(pix, frozen, clip);
            });
        } catch (e) {
            logError(e, 'mac-windows screenshot');
            finish(frozen);
        }
    });
}

function finish(frozen) {
    if (frozen) frozen.destroy();
    busy = false;
}

async function select(pix, frozen, clip) {
    try {
        const rect = await new Screenshot.SelectArea().selectAsync();
        // Esc or a click without a drag cancels, as in GNOME
        if (!rect || rect.width < 4 || rect.height < 4) { finish(frozen); return; }
        const x = Math.max(0, rect.x), y = Math.max(0, rect.y);
        const w = Math.min(rect.width, pix.get_width() - x), h = Math.min(rect.height, pix.get_height() - y);
        const [, buf] = pix.new_subpixbuf(x, y, w, h).save_to_bufferv('png', [], []);
        finish(frozen);
        output(GLib.Bytes.new(buf), clip, { x, y, width: w, height: h });
    } catch (e) {
        logError(e, 'mac-windows screenshot');
        finish(frozen);
    }
}

// wait (up to tries x 50 ms) until the app has let go and the shell can take the input
function whenGrabbable(actor, tries, cb) {
    if (Main.pushModal(actor)) {
        Main.popModal(actor);
        cb(true);
        return;
    }
    if (tries <= 0) { cb(false); return; }
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
        whenGrabbable(actor, tries - 1, cb);
        return GLib.SOURCE_REMOVE;
    });
}

function pressEscape() {
    if (!keyboard)
        keyboard = Clutter.get_default_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const t = GLib.get_monotonic_time();
    keyboard.notify_keyval(t, Clutter.KEY_Escape, Clutter.KeyState.PRESSED);
    keyboard.notify_keyval(t + 1000, Clutter.KEY_Escape, Clutter.KeyState.RELEASED);
}

// save to Pictures like GNOME ("Screenshot from 2026-12-09 08-40-12.png") or copy it
function output(bytes, clip, area) {
    if (clip) {
        St.Clipboard.get_default().set_content(St.ClipboardType.CLIPBOARD, 'image/png', bytes);
    } else {
        const dir = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES) || GLib.get_home_dir();
        const stamp = GLib.DateTime.new_now_local().format('%Y-%m-%d %H-%M-%S');
        let file = Gio.File.new_for_path(GLib.build_filenamev([dir, `Screenshot from ${stamp}.png`]));
        for (let i = 2; file.query_exists(null); i++)
            file = Gio.File.new_for_path(GLib.build_filenamev([dir, `Screenshot from ${stamp} - ${i}.png`]));
        file.replace_contents(bytes.toArray(), null, false, Gio.FileCreateFlags.NONE, null);
    }
    global.display.get_sound_player().play_from_theme('screen-capture', 'Screenshot taken', null);
    if (area) new Screenshot.Flashspot(area).fire();
}
