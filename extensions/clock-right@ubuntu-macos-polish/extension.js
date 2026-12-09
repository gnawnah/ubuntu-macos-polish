// macOS menu bar layout for the right side of the top bar:
//   sound, battery, Wi-Fi, Spotlight, Control Center, date and time
// The icons themselves come from icons/status in the repo (installed into WhiteSur-Mac).
const { St, Clutter } = imports.gi;
const Main = imports.ui.main;

let container = null, origParent = null, origIndex = 0;
let label = null, textId = 0;
let battery = null, percent = null, percentId = 0;
let netIndex = -1;
let spotlight = null, controlCenter = null;
let sized = [];
let arrow = null;
let appText = null;
let spacingBox = null, spacingId = 0, sleepId = 0;

// St doesn't always copy the CSS spacing into the box's layout (after waking from suspend
// the icons ended up 2 px apart instead of 16); copy it ourselves whenever the style changes
function syncSpacing() {
    if (!spacingBox || !spacingBox.layout_manager) return;
    spacingBox.layout_manager.spacing = Math.round(spacingBox.get_theme_node().get_length('spacing'));
}

// after waking from suspend some icons can come back blank (Wi-Fi did): reload them
function reloadIcons() {
    const agg = Main.panel.statusArea.aggregateMenu;
    agg._indicators.get_children().forEach(c => {
        const icons = c instanceof St.Icon ? [c] : (c.get_children ? c.get_children() : []);
        icons.forEach(i => {
            if (!(i instanceof St.Icon)) return;
            const st = i.get_style();
            i.set_style(st ? st + ' ' : 'padding: 0;');
            i.set_style(st);
        });
    });
    syncSpacing();
}

// Width of each symbol in px, measured from a macOS Tahoe menu bar and scaled to this
// 28 px bar. Sizes are even so every symbol centres on the bar's middle line. The icons'
// canvases are exactly as wide as their symbols, so the gaps between symbols are just the
// box spacing set in the theme CSS, and all equal.
const SIZE = { sound: 18, battery: 18, wifi: 16, spotlight: 12,
               controlCenter: 12, bluetooth: 16 };

function size(icon, px) {
    if (!icon) return;
    icon.set_style(`icon-size: ${px}px; padding: 0;`);
    sized.push(icon);
}

// GNOME writes the time with the ratio sign U+2236 ("11∶45"); fonts without it (SF Pro)
// fall back to a CJK font whose ratio sign is full width. Use a plain colon, and put the
// day before the month ("Tue 8 Dec"), as the macOS menu bar does.
function fixClock() {
    const t = label.get_text();
    let u = t.replace(/∶/g, ':');
    u = u.replace(/^(\S+) ([A-Za-z]+) (\d{1,2})(?=\s)/, '$1 $3 $2');
    if (u !== t) label.set_text(u);
}

// GNOME writes "100 %" with a thin space; the Mac writes "100%"
function fixPercent() {
    const t = percent.clutter_text.text, u = t.replace(/[\s\u2009\u202f]+%/, '%');
    if (u !== t) percent.clutter_text.text = u;
}

function statusIcon(name) {
    return new St.Icon({ icon_name: name, style_class: 'system-status-icon' });
}

function init() {}

function enable() {
    const dateMenu = Main.panel.statusArea.dateMenu;
    container = dateMenu.container;
    origParent = container.get_parent();
    origIndex = origParent.get_children().indexOf(container);
    origParent.remove_child(container);
    Main.panel._rightBox.add_child(container);

    const agg = Main.panel.statusArea.aggregateMenu;
    const box = agg._indicators;

    // battery: wide icon, percentage on its left
    if (agg._power && agg._power._indicator) {
        battery = agg._power._indicator;
        size(battery, SIZE.battery);
        percent = agg._power._percentageLabel || null;
        if (percent) {
            agg._power.set_child_below_sibling(percent, battery);
            percentId = percent.clutter_text.connect('notify::text', fixPercent);
            fixPercent();
        }
    }
    // Wi-Fi after the battery
    if (agg._network && agg._power) {
        netIndex = box.get_children().indexOf(agg._network);
        if (netIndex >= 0) box.set_child_above_sibling(agg._network, agg._power);
    }
    // Spotlight (opens the search) and the Control Center glyph (the menu itself)
    spotlight = new St.Button({ child: statusIcon('mac-spotlight-symbolic'),
                                reactive: true, can_focus: false, track_hover: true });
    spotlight.connect('clicked', () => {
        if (agg.menu.isOpen) agg.menu.close();
        Main.overview.focusSearch();
    });
    controlCenter = statusIcon('mac-control-center-symbolic');
    size(spotlight.child, SIZE.spotlight);
    size(controlCenter, SIZE.controlCenter);
    // the muted speaker is drawn on the same canvas as the speaker with waves, so one size
    // fits both
    if (agg._volume) size(agg._volume._primaryIndicator, SIZE.sound);
    if (agg._network) size(agg._network._primaryIndicator, SIZE.wifi);
    if (agg._bluetooth) size(agg._bluetooth._indicator, SIZE.bluetooth);
    const after = agg._network || agg._power;
    box.insert_child_above(spotlight, after);
    box.insert_child_above(controlCenter, spotlight);

    // the menu's down arrow is invisible in WhiteSur but still takes a gap: hide it
    arrow = box.get_children().find(c => c instanceof St.Icon && c.style_class === 'popup-menu-arrow') || null;
    if (arrow) arrow.hide();

    // Text and status icons sit 1 px below the bar's middle line, level with the bottom of
    // the Apple logo's mass as on a Mac. Only the contents move; the hover capsules stay put.
    // The clock's capsule is drawn on its label, so move the label's text instead.
    appText = Main.panel.statusArea.appMenu && Main.panel.statusArea.appMenu._label;
    if (appText) appText.clutter_text.translation_y = 1;
    box.translation_y = 1;

    spacingBox = box;
    spacingId = box.connect('style-changed', syncSpacing);
    syncSpacing();
    const lm = imports.misc.loginManager.getLoginManager();
    sleepId = lm.connect('prepare-for-sleep', (m, aboutToSuspend) => {
        if (!aboutToSuspend) imports.mainloop.timeout_add(1500, () => { reloadIcons(); return false; });
    });

    label = dateMenu._clockDisplay;
    if (label) {
        textId = label.connect('notify::text', fixClock);
        fixClock();
    }
}

function disable() {
    const agg = Main.panel.statusArea.aggregateMenu;
    agg._indicators.translation_y = 0;
    if (spacingBox && spacingId) spacingBox.disconnect(spacingId);
    spacingBox = null; spacingId = 0;
    if (sleepId) imports.misc.loginManager.getLoginManager().disconnect(sleepId);
    sleepId = 0;
    if (appText) appText.clutter_text.translation_y = 0;
    appText = null;
    // reset the sizes first: two of these icons are destroyed just below
    sized.forEach(i => { try { i.set_style(null); } catch (e) {} });
    sized = [];
    if (spotlight) spotlight.destroy();
    if (controlCenter) controlCenter.destroy();
    spotlight = controlCenter = null;
    if (arrow) arrow.show();
    arrow = null;
    if (percent && percentId) percent.clutter_text.disconnect(percentId);
    percentId = 0;
    if (percent && battery) agg._power.set_child_above_sibling(percent, battery);
    battery = percent = null;
    if (agg._network && netIndex >= 0) agg._indicators.set_child_at_index(agg._network, netIndex);
    netIndex = -1;
    if (label && textId) label.disconnect(textId);
    if (label) label.clutter_text.translation_y = 0;
    if (label) label.set_text(Main.panel.statusArea.dateMenu._clock.clock);
    label = null;
    textId = 0;
    if (!container) return;
    container.get_parent().remove_child(container);
    origParent.insert_child_at_index(container, origIndex);
    container = null;
}
