// Pair rules for men going for the same pass. See solid-rules.js.
// The man the ball is thrown to mostly holds his line to it. He and the
// defender playing it with him may hand fight closer than free bodies;
// everyone else gives way round them, and shares the knock if they meet.

import { gapOf } from "./solid-read.js";

export const CATCH_RULES = {
  on: true,
  fight: 0.8, // share of two free bodies' gap the target and his defender keep
  clear: 0.05, // yards more than that gap anyone else keeps off the target
  share: 0.15, // share of a crossing the target takes while the ball is far off
  near: 0.6, // seconds before arrival from which he takes none of a way round
  met: 0.4, // but this much of a hard collision with a third man, so he shoves nobody aside
  hard: 3, // yd/s of closing that makes it hard
  hold: 0.25, // seconds after the catch that the pair may still be that close
};

// A defender in a block, on the ground or rushing is someone else's.
const free = (state, d) => covering(d) && !(d.down > 0) && !(d.blockedUntil > state.t) && !(d.solid && d.solid.tie !== null);
const covering = (d) => !(d.rush && d.rush.phase !== "dropped");

// The defender playing the ball with the target: the one the plan names,
// or before there is a plan the nearest to him.
function foeOf(state, r) {
  const M = state.ball.meet;
  if (M && M.def) return M.def;
  let best = null;
  let least = 2.5;
  for (const d of state.defense) {
    if (!free(state, d)) continue;
    const g = Math.sqrt((d.x - r.x) * (d.x - r.x) + (d.y - r.y) * (d.y - r.y));
    if (g < least) {
      least = g;
      best = d.id;
    }
  }
  return best;
}

// Once a step, before any pair is looked at.
export function catchStep(state, dt, how) {
  const b = state.ball;
  if (!CATCH_RULES.on || state.phase !== "air" || !b || !b.targetId || b.throwaway) return;
  const r = state.byId[b.targetId];
  if (r) b.foe = foeOf(state, r);
}

// Adjusts `out` for the pair a, b. True when this settles the pair.
export function catchRule(state, a, b, how, out) {
  const R = CATCH_RULES;
  const ball = state.ball;
  if (!R.on || !ball || !ball.targetId || ball.throwaway || how !== "play") return false;
  if (state.phase === "yac") {
    const M = ball.meet;
    if (!M || !M.def || state.tackle || state.t - M.at > R.hold) return false;
    if (!((a.id === M.def && b.id === M.rec) || (b.id === M.def && a.id === M.rec))) return false;
    // Eased back out to arm's length as the run begins.
    const u = Math.min(1, Math.max(0, (state.t - M.at) / R.hold));
    out.gap = Math.min(0.6, gapOf(a, b)) * (R.fight + (1 - R.fight) * u);
    out.give = a.id === state.carrier ? 0.2 : 0.8;
    out.avoid = false;
    out.kind = "";
    return true;
  }
  if (state.phase !== "air") return false;
  const id = ball.targetId;
  const first = a.id === id;
  if (!first && b.id !== id) {
    // Two defenders going for it: the one playing it has the right of way.
    const M = ball.meet;
    if (M && M.def && a.side === "D" && b.side === "D" && (a.id === M.def || b.id === M.def)) {
      const o = a.id === M.def ? b : a;
      if (!free(state, o)) return false;
      out.give = a.id === M.def ? 0.3 : 0.7;
      out.kind = "";
      return true;
    }
    return false;
  }
  const o = first ? b : a;
  if (o.screenBlock || o.pos === "OL" || o.pos === "QB" || o.status === "blocking") return false;
  if (o.side === "D" && !free(state, o)) return false;
  if (o.side === "D" && o.id === ball.foe) {
    out.gap = gapOf(a, b) * R.fight;
    out.give = first ? 0.1 : 0.9;
    out.avoid = false;
    out.kind = "";
    return true;
  }
  const left = ball.T - (state.t - ball.releaseT);
  // With time to get back on his line he takes a little of a way round.
  // A hard collision he shares whenever it comes.
  const gap = gapOf(a, b) + R.clear;
  let g = left > R.near ? R.share : 0;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d2 = dx * dx + dy * dy;
  if (d2 < 1.4) {
    const d = Math.sqrt(d2) || 1e-4;
    const close = -((b.vx - a.vx) * dx + (b.vy - a.vy) * dy) / d;
    if (close > R.hard && d - gap < close / 30) g = R.met;
  }
  out.gap = gap;
  out.give = first ? g : 1 - g;
  // cover-space.js steers defenders round him until the last moments.
  const room = o.legs && o.legs.room;
  out.avoid = !(room && room.t === state.t && left >= R.near);
  return true;
}

// How much of the move (dx, dy) onto the ball receiver `r` may make
// without going into a defender.
export function roomOnto(state, r, dx, dy) {
  if (!CATCH_RULES.on) return 1;
  let k = 1;
  for (const d of state.defense) {
    const ox = r.x - d.x;
    const oy = r.y - d.y;
    if (ox > 1.2 || ox < -1.2 || oy > 1.2 || oy < -1.2) continue;
    const least = Math.min(gapOf(d, r) * CATCH_RULES.fight, Math.sqrt(ox * ox + oy * oy));
    const at = (f) => Math.sqrt((ox + dx * f) * (ox + dx * f) + (oy + dy * f) * (oy + dy * f));
    for (let i = 0; i < 6 && at(k) < least - 1e-6; i++) k *= 0.6;
    if (at(k) < least - 1e-6) return 0;
  }
  return k;
}
