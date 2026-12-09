const Main = imports.ui.main;
const Clutter = imports.gi.Clutter;
const AppDisplay = imports.ui.appDisplay;

const LAUNCHPAD_ID = 'launchpad.desktop';
const DOCK_UUID = 'ubuntu-dock@ubuntu.com';

let patches = [];   // [prototype, methodName, original]
let dockProto = null;
let stateId = 0;

function toggleLaunchpad() {
    const v = Main.overview.viewSelector;
    if (Main.overview.visible && v._showAppsButton.checked)
        Main.overview.hide();
    else
        v.showApps();
}

function patch(proto, name, makeReplacement) {
    const original = proto[name];
    proto[name] = makeReplacement(original);
    patches.push([proto, name, original]);
}

// Clicking the Launchpad icon must toggle the grid here, inside the shell:
// otherwise the shell first hides the overview, then launches the app, which reopens it.
function interceptActivate(original) {
    return function (...args) {
        if (this.app && this.app.get_id() === LAUNCHPAD_ID) {
            toggleLaunchpad();
            return;
        }
        return original.apply(this, args);
    };
}

function patchDock() {
    const ext = Main.extensionManager.lookup(DOCK_UUID);
    if (!ext || !ext.imports || !ext.imports.appIcons) return;
    const proto = ext.imports.appIcons.MyAppIcon.prototype;
    if (proto === dockProto) return;
    dockProto = proto;
    patch(proto, 'activate', interceptActivate);
}

// Clicking empty space in the app grid closes it, like Launchpad.
// Icons, buttons and the search entry handle their own clicks, so only clicks that
// nobody handled bubble up to the stage. A press that moves (page drag) is ignored.
let pressId = 0, releaseId = 0, pressAt = null;

function inBlankGrid(event) {
    const v = Main.overview.viewSelector;
    if (!Main.overview.visible || !v._showAppsButton.checked || v._searchActive) return false;
    if (Main.modalCount > 1) return false;                       // a folder or menu is open
    let inGrid = false;
    for (let a = event.get_source(); a; a = a.get_parent()) {
        const name = a.constructor ? a.constructor.name : '';
        if (/Popup/.test(name) || a._currentPopup) return false;  // inside an open folder
        if (a === v.appDisplay) inGrid = true;
    }
    return inGrid;
}

function watchBlankClicks() {
    pressId = global.stage.connect('button-press-event', (s, event) => {
        pressAt = event.get_button() === 1 && inBlankGrid(event) ? event.get_coords() : null;
        return Clutter.EVENT_PROPAGATE;
    });
    releaseId = global.stage.connect('button-release-event', (s, event) => {
        if (!pressAt) return Clutter.EVENT_PROPAGATE;
        const [x0, y0] = pressAt, [x, y] = event.get_coords();
        pressAt = null;
        if (Math.hypot(x - x0, y - y0) < 10 && inBlankGrid(event)) {
            Main.overview.hide();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    });
}

function init() {}

function enable() {
    // Esc on the app grid closes it in one press
    patch(Object.getPrototypeOf(Main.overview.viewSelector), '_onStageKeyPress', original =>
        function (actor, event) {
            if (Main.modalCount <= 1 &&
                event.get_key_symbol() === Clutter.KEY_Escape &&
                !this._searchActive && this._showAppsButton.checked) {
                Main.overview.hide();   // close the app grid completely
                return Clutter.EVENT_STOP;
            }
            return original.call(this, actor, event);
        });

    // Launchpad icon in the app grid itself
    patch(AppDisplay.AppIcon.prototype, 'activate', interceptActivate);

    // Launchpad icon in the dock (Ubuntu Dock may load after us)
    patchDock();
    stateId = Main.extensionManager.connect('extension-state-changed', (mgr, ext) => {
        if (ext.uuid === DOCK_UUID) patchDock();
    });

    watchBlankClicks();
}

function disable() {
    if (pressId) global.stage.disconnect(pressId);
    if (releaseId) global.stage.disconnect(releaseId);
    pressId = releaseId = 0;
    pressAt = null;
    if (stateId) Main.extensionManager.disconnect(stateId);
    stateId = 0;
    patches.reverse().forEach(([proto, name, original]) => { proto[name] = original; });
    patches = [];
    dockProto = null;
}
