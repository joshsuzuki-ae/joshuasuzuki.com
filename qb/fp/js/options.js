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
