// Where everyone will be for the rest of a carry (see watch-clear.js).
// Once the ball is out nothing the player does changes the play, so a copy
// of the snap is played on ahead, a few steps a frame, and where each man
// stands is kept. The snap being watched is only ever read.

import { step, DT } from "../../../js/sim/engine.js";
import { copySnap } from "../../../js/sim/oracle-replay.js";

// It begins `early` seconds before the ball comes down and works out
// `pace` seconds of play for each second watched, `most` steps a frame at
// the outside and up to `reach` ahead of now. When the play goes another
// way it starts over, `tries` times in all.
export const AHEAD = Object.freeze({ early: 0.6, pace: 6, most: 18, reach: 3, tries: 2 });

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

const playable = (s) => s.physics === 2 && !!s.setup && !!s.byId && Array.isArray(s.offense) && Array.isArray(s.defense) && Array.isArray(s.events);

function begin(a, s) {
  a.tries++;
  // (A key still being worked out hangs on the snap as a promise.)
  const pending = s.callsAnalysisPromise || null;
  const sim = copySnap(s, s.setup, pending ? new Set([pending]) : null);
  if (!sim) {
    a.off = true;
    return false;
  }
  if (pending) sim.callsAnalysisPromise = null;
  a.sim = sim;
  a.men = sim.offense.concat(sim.defense);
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
  for (let i = 0; i <= steps; i++) {
    const done = sim.phase === "dead";
    if (a.id === null && sim.phase === "yac") {
      a.id = sim.carrier;
      a.ci = a.men.indexOf(sim.byId[a.id]);
      a.t0 = sim.t;
      a.tick = 0;
      keep(a);
    }
    if (a.id !== null && a.hit === Infinity && (done || (sim.tackle && sim.tackle.carrier === a.id))) a.hit = sim.t;
    if (done || (a.id !== null && (sim.carrier !== a.id || a.ci < 0))) {
      if (a.id !== null && a.tick % EVERY) keep(a);
      a.over = true;
      a.sim = null;
      return;
    }
    if (i === steps) return;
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
      if (!begin(a, s)) return;
    }
    if (!a.sim) return;
    a.owed += (dt * AHEAD.pace) / DT;
    let n = Math.min(Math.floor(a.owed), AHEAD.most);
    if (a.id !== null) n = Math.min(n, Math.ceil((s.t + AHEAD.reach - a.sim.t) / DT));
    if (n > 0) work(a, n);
    a.owed = n > 0 ? Math.min(a.owed - n, 1) : 0;
    if (c && !a.sure && !agrees(a, s, c)) drop(a);
  } catch {
    // A snap that can't be played on is watched as it comes.
    drop(a);
    a.off = true;
  }
}

// Lets go of the copy once it is no longer needed.
export function endAhead(a) {
  if (a.of === null) return;
  drop(a);
  a.of = null;
}
