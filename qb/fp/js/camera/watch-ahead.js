// Where everyone will be for the rest of a carry (see watch-clear.js).
// Once the ball is out nothing the player does changes the play, so a copy
// of the snap is played on ahead, a few steps a frame, and where each man
// stands is kept. The snap being watched is only ever read.

import { step, DT } from "../../../js/sim/engine.js";
import { copySnap } from "../../../js/sim/oracle-replay.js";
import { markUnwatched } from "../../../js/sim/unseen.js";

// It begins `early` seconds before the ball comes down and works out
// `pace` seconds of play for each second watched (`hurry` while less than
// `need` is known), `most` steps a frame at the outside and up to `reach`
// ahead of now. Steps after contact cost about half as much and count
// for `cheap`; it stops `past` seconds after contact. When the play goes
// another way it starts over, `tries` times in all.
export const AHEAD = Object.freeze({ early: 1, pace: 2, hurry: 4, need: 1.5, most: 6, reach: 1.8, cheap: 0.5, past: 1.4, tries: 2 });

const EVERY = 3; // steps between the moments kept
const GAP = EVERY * DT;

export function createAhead() {
  return { of: null, sim: null, men: null, at: null, t0: 0, id: null, ci: -1, qi: -1, hit: Infinity, over: false, tick: 0, owed: 0, tries: 0, off: false, sure: false };
}

function drop(a) {
  a.sim = a.men = a.at = a.id = null;
  a.ci = a.qi = -1;
  a.hit = Infinity;
  a.over = a.sure = false;
  a.tick = a.owed = 0;
}

// (A replay's moment is no state to play on from.)
const playable = (s) => s.physics === 2 && !!s.setup && !!s.byId && !s.result && !s.scrubbable && Array.isArray(s.offense) && Array.isArray(s.defense) && Array.isArray(s.events);

const plain = (v) => typeof v !== "function" && (v === null || typeof v !== "object" || Array.isArray(v) || v instanceof Map || v instanceof Set || ArrayBuffer.isView(v) || Object.getPrototypeOf(v) === Object.prototype);

// A copy without what the page may hang on a snap beside the engine's own
// state, such as the promise of a key still being worked out.
function copyOf(s) {
  const pending = s.callsAnalysisPromise || null;
  let sim = copySnap(s, s.setup, pending ? new Set([pending]) : null);
  if (!sim) {
    const bare = { ...s };
    for (const k in bare) if (!plain(bare[k])) bare[k] = null;
    sim = copySnap(bare, s.setup);
  }
  if (sim && pending) sim.callsAnalysisPromise = null;
  return sim;
}

function begin(a, s) {
  a.tries++;
  const sim = copyOf(s);
  if (!sim) {
    a.off = true;
    return false;
  }
  // (What only the picture reads of it is left out.)
  markUnwatched(sim);
  a.sim = sim;
  a.men = sim.offense.concat(sim.defense);
  for (const p of a.men) if (p.kin) p.kin = null;
  a.qi = a.men.indexOf(sim.qb);
  a.at = [];
  return true;
}

// x, y and whether he is down, for each man.
function keep(a) {
  const f = new Float32Array(a.men.length * 3);
  for (let i = 0; i < a.men.length; i++) {
    const p = a.men[i];
    f[i * 3] = p.x;
    f[i * 3 + 1] = p.y;
    f[i * 3 + 2] = p.down > 0 ? 1 : 0;
  }
  a.at.push(f);
}

function work(a, steps) {
  const sim = a.sim;
  for (let i = 0; ; i += a.hit < Infinity ? AHEAD.cheap : 1) {
    const done = sim.phase === "dead";
    if (a.id === null && sim.phase === "yac") {
      a.id = sim.carrier;
      a.ci = a.men.indexOf(sim.byId[a.id]);
      a.t0 = sim.t;
      a.tick = 0;
      keep(a);
      // (The catch is the dearest step, so it ends the frame's work.)
      if (i > 0) i = steps;
    }
    if (a.id !== null && a.hit === Infinity && (done || (sim.tackle && sim.tackle.carrier === a.id))) a.hit = sim.t;
    if (done || (a.id !== null && (sim.carrier !== a.id || a.ci < 0 || sim.t >= a.hit + AHEAD.past))) {
      if (a.id !== null && a.tick % EVERY) keep(a);
      a.over = true;
      a.sim = null;
      return;
    }
    if (i >= steps) return;
    step(sim, DT);
    if (a.id !== null && ++a.tick % EVERY === 0) keep(a);
  }
}

// The moment kept nearest time t.
export function momentAt(a, t) {
  const i = Math.round((t - a.t0) / GAP);
  return a.at[i < 0 ? 0 : i >= a.at.length ? a.at.length - 1 : i];
}

// Up to when it is known.
export const knownTo = (a) => (a.over ? Infinity : a.t0 + (a.at.length - 1) * GAP);

// Whether it is still being worked out.
export const working = (a) => !!a.sim;

// Whether it knows where carrier c goes.
export const knows = (a, c) => a.sure && a.id === c.id;

// Whether the copy has him where the play does.
function agrees(a, s, c) {
  if (a.id === null) return !a.over;
  if (a.id !== c.id || a.ci < 0) return false;
  const i = (s.t - a.t0) / GAP;
  const k = Math.round(i);
  if (k < 0) return false;
  if (k >= a.at.length) return true;
  const f = a.at[k];
  const slack = 0.3 + Math.abs(i - k) * GAP * 12;
  a.sure = Math.abs(f[a.ci * 3] - c.x) < slack && Math.abs(f[a.ci * 3 + 1] - c.y) < slack;
  return a.sure;
}

// Works a little further on. `c` is the carrier, or null while the ball
// has `left` seconds to fly.
export function stepAhead(a, s, c, left, dt) {
  if (!(dt > 0)) return;
  if (a.of !== s) {
    drop(a);
    a.of = s;
    a.tries = 0;
    a.off = !playable(s);
  }
  if (a.off) return;
  try {
    if (c && (a.sim || a.over) && !agrees(a, s, c)) drop(a);
    if (!a.sim && !a.over) {
      if (a.tries >= AHEAD.tries) {
        a.off = true;
        return;
      }
      if (c ? !c.carry || s.phase !== "yac" || !!s.tackle : !(left < AHEAD.early && s.phase === "air")) return;
      // (The copy has a frame to itself.)
      begin(a, s);
      return;
    }
    if (!a.sim) return;
    const from = Math.max(s.t, a.t0);
    const short = a.id === null || a.sim.t - from < AHEAD.need;
    a.owed += (dt * (short ? AHEAD.hurry : AHEAD.pace)) / DT;
    let n = Math.min(Math.floor(a.owed), AHEAD.most);
    if (a.id !== null) n = Math.min(n, Math.ceil((from + AHEAD.reach - a.sim.t) / DT));
    if (n > 0) work(a, n);
    a.owed = n > 0 ? Math.min(a.owed - n, 1) : 0;
    if (c && !a.sure && !agrees(a, s, c)) drop(a);
  } catch {
    // A snap that can't be played on is watched as it comes.
    drop(a);
    a.off = true;
  }
}

// Whether the copy of snap `s` has carrier `c` brought down where the
// play does, for a tackle that comes with the catch.
export function metAt(a, s, c) {
  if (a.of !== s || a.off || a.id !== c.id || !(a.hit < Infinity)) return false;
  return Math.abs(a.hit - s.t) < 0.1 && agrees(a, s, c) && a.sure;
}

// Lets go of the copy once it is no longer needed.
export function endAhead(a) {
  if (a.of === null) return;
  drop(a);
  a.of = null;
}
