// The turns of a double team on a run, taken from the simulation's fight.
// Stands in for tandemAt() of runblock/fight/tandem.js. Like it, this is
// read off the game clock and the defender alone, so that the pair solver
// and the second blocker agree.
import { fightNow, createFightNow } from "../../solid-read.js";
import { clamp, smooth } from "../math.js";
import { DRIVE, driven, drivenBack, fightOf, forceOf } from "./read.js";
import { pileMate } from "./pile.js";

const EVERY = 0.33;
// Seconds the next beat usually comes after the last one's end, and how
// long past it the last turn waits before the turns go on alone.
const LATE = 0.02, WAIT = 0.1;
const shove = (u) => (u <= 0 || u >= 1.3 ? 0 : u < 0.4 ? smooth(u / 0.4) : 1 - smooth((u - 0.6) / 0.7));
const now = createFightNow();
const durOf = (b) => (b.dur > 0 ? b.dur : 0.6) + LATE;
const partsOf = (b) => Math.max(1, Math.min(3, Math.round(durOf(b) / EVERY)));
const spanOf = (b) => durOf(b) / partsOf(b);
const helped = (f, b) => b.by !== f.by && b.by !== f.on;

// The turn under way `age` seconds into beat `b`.
function turnAt(b, age) {
  const m = partsOf(b), c = Math.max(0, age) / spanOf(b);
  return age < durOf(b) + WAIT ? Math.min(m - 1, Math.floor(c)) : Math.floor(c);
}

// Adds turn `j` of beat `i`, the `n`th of the fight, at `u` turns in.
function turn(T, f, i, n, j, u) {
  const w0 = shove(u);
  if (w0 <= 0) return;
  const b = f.beats[i];
  // Read as the turn began, so that it holds through it.
  const push = clamp(fightNow(f, b.t + j * spanOf(b), now).push * DRIVE.push, -1, 1);
  const w = w0 * forceOf(b.force) * DRIVE.tandem, mine = n & 1, lost = push < -DRIVE.turn;
  let go = 1, both = 0, back = 0;
  if (b.by === f.on) {
    // The defender digs back. Past that the other blocker answers.
    if (!j) { back = 0.8 + 0.3 * clamp(0.5 - push, 0, 1); go = 0.9; }
    else if (lost) { back = 0.5; go = 0.85; }
  } else if (lost && j) { back = 0.9; go = 0.9; }
  else if (!j && !lost && (b.kind === "drive" || b.kind === "anchor")) both = 0.7 + 0.3 * Math.max(0, push);
  // The second blocker joins in on the beat that is his.
  else if (helped(f, b) && !mine) both = 0.8;
  const a = w * go, c = w * 0.6 * both;
  if (mine) { T.mate += a; T.lead += c; } else { T.lead += a; T.mate += c; }
  T.both += w * both; T.back += w * back;
}

// Fills `T` for the double team on defender `on` at `t`. `make` is tandemAt.
export function driveTandem(make, T, s, on, t, seed) {
  const f = driven(s) && on != null ? fightOf(s, null, on, t, true, 0.5) : null;
  const B = f && f.beats;
  if (!B || !B.length) { if (T.pile) T.pile = null; return make(T, t, seed); }
  let i = B.length - 1;
  while (i > 0 && B[i].t > t + 0.002) i--;
  const b = B[i], age = Math.max(0, t - b.t), j = turnAt(b, age), c = age / spanOf(b);
  let n = 0, k = 0;
  for (let q = 0; q < i; q++) { k = turnAt(B[q], B[q + 1].t - B[q].t); n += k + 1; }
  T.n = n + j; T.u = Math.min(1, c - j); T.kind = T.n & 1;
  T.lead = T.mate = T.both = T.back = 0;
  turn(T, f, i, n + j, j, c - j);
  if (j > 0) turn(T, f, i, n + j - 1, j - 1, c - j + 1);
  else if (i > 0) turn(T, f, i - 1, n - 1, k, Math.max(0, t - B[i - 1].t) / spanOf(B[i - 1]) - k);
  T.lead = Math.min(T.lead, 1.3); T.mate = Math.min(T.mate, 1.3);
  T.both = Math.min(T.both, 1.15); T.back = Math.min(T.back, 1.15);
  // Driven back toward the ball carrier, the defender has the turns.
  const g = drivenBack(s, f, t);
  if (g > 0) {
    const swell = Math.min(1, T.lead + T.mate + T.back);
    T.back = Math.min(1.15, T.back + (Math.max(T.back, 0.5 + 0.6 * swell) - T.back) * g);
    T.both *= 1 - g; T.lead *= 1 - 0.5 * g; T.mate *= 1 - 0.5 * g;
  }
  T.pile = pileMate(s, f, on, t, T.pile);
  return T;
}
