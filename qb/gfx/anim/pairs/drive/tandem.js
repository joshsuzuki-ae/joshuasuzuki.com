// The turns of a double team on a run, taken from the simulation's fight.
// Stands in for tandemAt() of runblock/fight/tandem.js. Like it, this is
// read off the game clock and the defender alone, so that the pair solver
// and the second blocker agree.
import { fightNow, createFightNow } from "../../solid-read.js";
import { clamp, smooth } from "../math.js";
import { DRIVE, driven, fightOf, forceOf } from "./read.js";

const EVERY = 0.32;
const shove = (u) => (u <= 0 || u >= 1.3 ? 0 : u < 0.4 ? smooth(u / 0.4) : 1 - smooth((u - 0.6) / 0.7));
const now = createFightNow();
const durOf = (b) => (b.dur > 0 ? b.dur : 0.6);
const partsOf = (b) => Math.max(1, Math.min(3, Math.floor(durOf(b) / EVERY + 0.25)));

// Which blocker opens beat `i`: 0 the first, 1 the second. The second
// opens the beats the simulation gives him; otherwise they take turns.
const opener = (f, b, i) => (b.by !== f.by && b.by !== f.on ? 1 : i % 4 > 1 ? 1 : 0);

// Adds turn `j` of beat `i` at `u` turns in.
function turn(T, f, i, j, u) {
  const w0 = shove(u);
  if (w0 <= 0) return;
  const b = f.beats[i], span = durOf(b) / partsOf(b);
  const push = clamp(fightNow(f, b.t + j * span + 0.1, now).push * DRIVE.push, -1, 1);
  const w = w0 * forceOf(b.force) * DRIVE.tandem, mine = (opener(f, b, i) + j) & 1;
  let go = 1, both = 0, back = 0;
  if (b.by === f.on && push < DRIVE.turn) {
    // The defender digs back, and one blocker braces against it. Past
    // that the other answers unless he is still being driven.
    back = j ? (push < -DRIVE.turn ? 0.7 : 0.25) : 1;
    go = j ? (push < -DRIVE.turn ? 0.6 : 0.9) : 0.5;
  } else {
    go = 0.9 + 0.25 * Math.max(0, push);
    if (b.kind === "drive" && push > 0.2 && (j === 0 || push > 0.6)) both = 0.6 + 0.4 * push;
    else if (b.kind === "anchor" && !j) both = 0.5;
  }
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
  const b = B[i], parts = partsOf(b), span = durOf(b) / parts, c = Math.max(0, t - b.t) / span;
  // Past the end of the last beat the turns go on.
  const j = Math.floor(c);
  let n = j;
  for (let k = 0; k < i; k++) n += partsOf(B[k]);
  T.n = n; T.u = c - j; T.kind = (opener(f, b, i) + j) & 1;
  T.lead = T.mate = T.both = T.back = 0;
  turn(T, f, i, j, c - j);
  if (j > 0) turn(T, f, i, j - 1, c - j + 1);
  else if (i > 0) {
    const p = B[i - 1], sp = durOf(p) / partsOf(p), was = Math.max(0, b.t - p.t - 0.002) / sp, k = Math.floor(was);
    turn(T, f, i - 1, k, was - k + Math.max(0, t - b.t) / sp);
  }
  return T;
}
