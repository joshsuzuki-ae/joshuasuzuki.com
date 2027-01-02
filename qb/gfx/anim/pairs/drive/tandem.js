// The turns of a double team on a run, taken from the simulation's fight.
// Stands in for tandemAt() of runblock/fight/tandem.js. Like it, this is
// read off the game clock and the defender alone, so that the pair solver
// and the second blocker agree.
import { fightNow, createFightNow } from "../../solid-read.js";
import { clamp, smooth } from "../math.js";
import { DRIVE, driven, fightOf, forceOf } from "./read.js";

const EVERY = 0.3;
const shove = (u) => (u <= 0 || u >= 1.3 ? 0 : u < 0.4 ? smooth(u / 0.4) : 1 - smooth((u - 0.6) / 0.7));
const now = createFightNow();
const durOf = (b) => (b.dur > 0 ? b.dur : 0.6);
const partsOf = (b) => Math.max(1, Math.min(3, Math.round(durOf(b) / EVERY)));

// Which blocker opens beat `i`, whose first turn is `n`: 0 the first,
// 1 the second. The second opens the beats the simulation gives him;
// otherwise they take turns.
const opener = (f, b, n) => (b.by !== f.by && b.by !== f.on ? 1 : n & 1);

// Adds turn `j` of beat `i` at `u` turns in.
function turn(T, f, i, n, j, u) {
  const w0 = shove(u);
  if (w0 <= 0) return;
  const b = f.beats[i], span = durOf(b) / partsOf(b);
  const push = clamp(fightNow(f, b.t + j * span + 0.1, now).push * DRIVE.push, -1, 1);
  const w = w0 * forceOf(b.force) * DRIVE.tandem, mine = (opener(f, b, n) + j) & 1;
  let go = 1, both = 0, back = 0;
  if (b.by === f.on) {
    // The defender digs back. Past that the other blocker answers.
    if (!j) { back = push < 0 ? 1.15 : 0.9; go = 0.85; }
    else { go = push < -DRIVE.turn ? 0.8 : 1; back = push < -DRIVE.turn ? 0.5 : 0; }
  } else if (push < -DRIVE.turn && j) { back = 0.9; go = 0.85; }
  else if (!j && (b.kind === "drive" || (b.kind === "anchor" && push > 0.3)) && push > 0) both = 0.7 + 0.3 * push;
  const a = w * go, c = w * 0.6 * both;
  if (mine) { T.mate += a; T.lead += c; } else { T.lead += a; T.mate += c; }
  T.both += w * both; T.back += w * back;
}

// Fills `T` for the double team on defender `on` at `t`. `make` is tandemAt.
export function driveTandem(make, T, s, on, t, seed) {
  const f = driven(s) && on != null ? fightOf(s, null, on, t, true, 0.5) : null;
  const B = f && f.beats;
  if (!B || !B.length) return make(T, t, seed);
  let i = B.length - 1;
  while (i > 0 && B[i].t > t + 0.002) i--;
  const b = B[i], span = durOf(b) / partsOf(b), c = Math.max(0, t - b.t) / span;
  // Past the end of the last beat the turns go on.
  const j = Math.floor(c);
  let n = 0;
  for (let k = 0; k < i; k++) n += partsOf(B[k]);
  T.n = n + j; T.u = c - j; T.kind = (opener(f, b, n) + j) & 1;
  T.lead = T.mate = T.both = T.back = 0;
  turn(T, f, i, n, j, c - j);
  if (j > 0) turn(T, f, i, n, j - 1, c - j + 1);
  else if (i > 0) {
    const p = B[i - 1], m = partsOf(p), sp = durOf(p) / m, was = Math.max(0, b.t - p.t - 0.002) / sp, k = Math.floor(was);
    turn(T, f, i - 1, n - m, k, was - k + Math.max(0, t - b.t) / sp);
  }
  return T;
}
