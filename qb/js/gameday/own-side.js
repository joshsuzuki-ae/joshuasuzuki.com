// Route runners the simulation takes round the quarterback itself. In a
// pocket it shapes (state.pocket) it plans each measured route clear of the
// drop at the snap and picks the side as it sees fit. That plan
// (route.run.around) is cut short when a route is laid again, so a replay
// could read another side off it. Such a man is given what room he still
// lacks on the side of the quarterback he is on, which a replay has too,
// and is never drawn across him.

const SURE = 0.3; // yards off the quarterback's line at which he gets all of it

// Whether the simulation planned `p`'s way through the pocket.
export function ownSide(state, p) {
  if (state.physics !== 2 || !state.pocket || !p.route || !p.route.run || p.jetSnap) return false;
  if (state.screen && !state.screen.option) return false;
  const faker = state.drop && state.drop.fake && state.byRole ? state.byRole.rb : null;
  return !faker || faker.id !== p.id;
}

// Turns lane `L` to the side `l` yards off the line is on, while he has
// not been moved. Returns `l` measured toward that side.
export function keepSide(L, l) {
  if (l >= 0 || L.dx || L.dy) return l;
  L.nx = -L.nx;
  L.ny = -L.ny;
  L.v = -L.v;
  return -l;
}

const ease = (u) => {
  const c = Math.max(0, Math.min(1, u));
  return c * c * (3 - 2 * c);
};

// The share of the room a man `l` yards off the line is given. Straight in
// line with the quarterback he has no side yet, and running across that
// line (lane `L`, at `vx`, `vy`) he is on neither side for long.
export function sideShare(L, l, vx, vy) {
  const across = Math.abs(vx * L.nx + vy * L.ny);
  const along = Math.abs(vx * L.ux + vy * L.uy);
  return ease(l / SURE) * (1 - ease((across - 0.5 * along) / 2));
}
