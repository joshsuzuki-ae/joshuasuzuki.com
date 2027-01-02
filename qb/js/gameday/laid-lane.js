// The way the back in a play-action fake goes round the quarterback when
// the simulation lays the fake out itself (state.playAction). He is given
// room on the side the two are planned to meet on, which is fixed at the
// snap, so a replay takes the same lane.
import { isSolid } from "../sim/solid-read.js";

// Whether the simulation laid a fake out for `p`.
export function fakeLaneOn(state, p) {
  const F = state.playAction;
  return state.physics === 2 && !!F && F.rb != null && F.rb === p.id && (F.side === 1 || F.side === -1);
}

// { ux, uy } along the way he passes the quarterback, { nx, ny } toward the
// side he passes on.
export function fakeLane(state) {
  const F = state.playAction;
  if (!F.cross) return { ux: 0, uy: 1, nx: F.side, ny: 0 };
  // Crossing in front of him: moved on ahead of him, square to his way.
  let nx = F.at && F.qb ? F.at.x - F.qb.x : 0;
  let ny = F.at && F.qb ? F.at.y - F.qb.y : 1;
  const l = Math.hypot(nx, ny);
  if (l > 0.1 && ny > 0) { nx /= l; ny /= l; } else { nx = 0; ny = 1; }
  return { ux: ny * F.side, uy: -nx * F.side, nx, ny };
}

// The side, in x, a spare back sets off to in a pocket the simulation
// shapes itself (state.pocket), or 0 for any other man. With nobody to
// block he steps out to his own side of where the pocket sets, and to +x
// from straight behind the ball, unless the simulation sent him out of
// the fake's way (k.side, fixed at the snap).
export function spareSide(state, p) {
  const k = p.block;
  if (state.physics !== 2 || !state.pocket || !k || !k.help || k.rusherId || !p.home || !Number.isFinite(state.ballX)) return 0;
  const home = p.home.x - state.ballX;
  if (p.pos === "TE" && Math.abs(home) > 3.2) return 0;
  const way = Math.abs(home) < 0.3 && k.side && isSolid(state) ? k.side : home <= -0.3 ? -1 : 1;
  const off = state.ballX + (state.bootSide || 0) * 7 + way * 1.2 - state.qbStart.x;
  return Math.abs(off) > 0.3 ? Math.sign(off) : 0;
}

// The side, in x, on which a laid-out fake meets the back, or 0 when none
// is laid out. One who crosses in front is met on the side he comes from.
export function fakeSide(state) {
  const F = state.playAction;
  if (state.physics !== 2 || !F || (F.side !== 1 && F.side !== -1)) return 0;
  return F.cross ? -F.side : F.side;
}
