// The way the back in a play-action fake goes round the quarterback when
// the simulation lays the fake out itself (state.playAction). He is given
// room on the side the two are planned to meet on, which is fixed at the
// snap, so a replay takes the same lane.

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
// block he steps out to his own side, and to +x from straight behind.
export function spareSide(state, p) {
  const P = state.pocket, k = p.block;
  if (state.physics !== 2 || !P || !k || k.role !== "back" || !k.help || !Number.isFinite(P.x)) return 0;
  const off = P.x + (k.side || 1) * 1.2 - state.qbStart.x;
  return Math.abs(off) > 0.3 ? Math.sign(off) : 0;
}

// The side, in x, on which a laid-out fake meets the back, or 0 when none
// is laid out. One who crosses in front is met on the side he comes from.
export function fakeSide(state) {
  const F = state.playAction;
  if (state.physics !== 2 || !F || (F.side !== 1 && F.side !== -1)) return 0;
  return F.cross ? -F.side : F.side;
}
