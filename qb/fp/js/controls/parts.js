// The further parts of the controls, each in a folder of its own. This list
// is the pure half: the settings a part adds and what it changes in the
// list of bindings. The half that runs on the page is in host.js.
import * as trackpad from "./trackpad/options.js";
import * as keyboard from "./keyboard/options.js";
import * as gamepad from "./gamepad/options.js";
import * as access from "./access/options.js";
import * as touch from "./touch/options.js";
import * as footing from "./footing/options.js";

// Each may export:
//   OPTIONS                 more settings, shaped like those in settings.js.
//                           `shown()` false keeps one off the list for now.
//   LOB_HOLD                more milliseconds for choices of "lobHold".
//   options(list)           the whole list of settings, changed or not.
//   bindings(device, values, groups)   groups for bindingsFor, changed or not.
//   legacy(device, values, sheet)      the older sheet, changed or not.
export const PARTS = [trackpad, keyboard, gamepad, access, touch, footing];

const fold = (name, start, ...args) => PARTS.reduce((acc, p) => (p[name] ? p[name](...args, acc) || acc : acc), start);

export const withOptions = (list) => fold("options", [...list, ...PARTS.flatMap((p) => p.OPTIONS || [])]);
export const withLobHold = (table) => Object.assign({ ...table }, ...PARTS.map((p) => p.LOB_HOLD || {}));
export const withBindings = (device, values, groups) => fold("bindings", groups, device, values);
export const withLegacy = (device, values, sheet) => fold("legacy", sheet, device, values);
