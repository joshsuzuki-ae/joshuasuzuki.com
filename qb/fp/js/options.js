// The depth first person turns on in the shared engine (off everywhere
// else), and the mark of the options a snap is keyed under: a file written
// for them carries it, and one written for any others is never used.
export const SNAP_OPTIONS = Object.freeze({ protectionCalls: true, scramble: true, fullCall: true });

// A key is the engine's read, with the engine working the eyes, whichever
// way the player works his own (snap-flow.js keySlot).
export const keyOptions = (options = SNAP_OPTIONS) => ({ ...options, playerEyes: false });

export function optionsMark(options = SNAP_OPTIONS) {
  const o = keyOptions(options);
  return Object.keys(o)
    .sort()
    .map((k) => `${k}=${o[k]}`)
    .join(",");
}

// Broadcast scrimmage and first-down lines on the grass: off by default in
// the helmet view (read the sideline sticks instead), on in the film camera,
// and switchable back on in the helmet view via the toggle or ?lines=1.
export function linesShown(mode, pref, param) {
  if (param === "1" || param === "on") return true;
  if (param === "0" || param === "off") return false;
  if (mode !== "helmet") return true;
  return pref === true;
}

// The camera a snap starts in, as Settings keeps it.
export const cameraPref = (pref) => (pref === "sky" ? "sky" : "helmet");
