// From the live film camera into a replay that view.js frames (see feel.js).
import { clamp, smoother } from "./track.js";

// When the replay opens on the moment the live film camera was watching,
// the camera draws back from where it was over `time` seconds, longer for a
// long way back (up to `most`, inside the 1.1 s the replay holds there). A
// replay camera at another height, as on an upright phone, or further than
// `far` yards off is another shot and is cut to.
export const HAND = Object.freeze({ time: 0.9, most: 1, pace: 22, near: 0.25, level: 3, far: 18 });
const HANDED = ["x", "y", "z", "pitch", "fov"];
// The game state that holds the replay's loop, by the snap's offense.
const games = new WeakMap();
export function handLoop(s, app) {
  if (s && s.offense && s.phase === "dead") games.set(s.offense, app);
}
// Takes the handover's offset back off the view, leaving view.js its own.
export function handOff(f, view) {
  const h = f.hand;
  if (!h || !h.on) return;
  for (const c of HANDED) view[c] = h.own[c];
  h.on = false;
}
export function handOn(f, view, dt) {
  const h = f.hand;
  if (!h) return;
  if (h.fresh) {
    // (Measured on the first frame, once view.js has placed its camera.)
    for (const c of HANDED) h.off[c] = h.from[c] - view[c];
    const far = Math.hypot(h.off.x, h.off.y, h.off.z);
    if (Math.abs(h.off.z) > HAND.level || far > HAND.far) {
      f.hand = null;
      return;
    }
    h.T = clamp((1.875 * far) / HAND.pace, HAND.time, HAND.most);
    h.fresh = false;
  }
  if (h.still) {
    for (const c of HANDED) {
      h.own[c] = view[c];
      view[c] = h.shown[c];
    }
    h.on = true;
    return;
  }
  h.t += dt;
  if (h.t >= h.T) {
    f.hand = null;
    return;
  }
  const k = 1 - smoother(h.t / h.T);
  for (const c of HANDED) {
    h.own[c] = view[c];
    view[c] += h.off[c] * k;
    h.shown[c] = view[c];
  }
  h.on = true;
}

// Before the view moves: begins a handover or drops one. `fresh` is a new
// snap or camera, `keep` that a replay or the result slab has the framing.
export function handStart(f, view, s, ctx, fresh, keep) {
  if (fresh || !keep) f.hand = null;
  else if (!f.kept && f.free && f.what === "chase" && !ctx.calm && Math.abs(s.t - f.at) < HAND.near) {
    const from = {};
    for (const c of HANDED) from[c] = view[c];
    f.hand = { from, off: {}, own: {}, shown: {}, at: s.t, t: 0, T: 1, fresh: true, on: false, still: false };
  } else if (f.hand && view.snapped) f.hand = null;
  else if (f.hand && !f.hand.fresh) {
    // A scrub ends it with the cut that puts the players back on the tape.
    // A pause holds it where it is.
    const app = s.offense && games.get(s.offense);
    const lp = app && app.loopReplay;
    if (Math.abs(s.t - f.hand.at) > 1e-6 || (lp && !(lp.hold > 0))) f.hand = null;
    else f.hand.still = !!lp && !!lp.paused;
  }
}
