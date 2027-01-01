// The recorded steps of a finished play, handed from the page
// (aftermath.js) to contact (pairs/takedown/past.js), so that a play
// skipped to its end is laid out from where the men met.
const kept = new WeakMap();
export const keepFrames = (s, frames) => { if (s && s.offense && frames && frames.length) kept.set(s.offense, frames); };
export const framesOf = (s) => (s && s.offense ? kept.get(s.offense) || null : null);
