// The mesh of an RPO, a read option or the shovel option on the measured
// clock (state.mesh of kind "rpo" or "option", with the spot the
// quarterback meets him at). The back runs through the mesh himself, close
// beside the quarterback, and a throw called for early waits until the
// ride is over (state.drop.ride). Everything here is read off the plan, so
// a replay has it too.

// Whether this snap's option mesh is run on the measured clock.
export function plannedMesh(state) {
  const m = state.mesh;
  return state.physics === 2 && !!m && (m.kind === "rpo" || m.kind === "option") && Number.isFinite(m.qx) && Number.isFinite(m.qy);
}

// Yards a planned meeting leaves between the two beyond `reach`: all the
// back still has to be drawn stepping in.
export function meshShort(state, reach) {
  const m = state.mesh;
  return Math.max(0, Math.hypot(m.x - m.qx, m.y - m.qy) - reach);
}

// Whether a throw called for at `t0` waits for the ride to end.
export function waitsForRide(state, t0, t = state.t) {
  const d = state.drop;
  if (state.physics !== 2 || !d || !d.ride || !(t0 < d.mesh)) return false;
  // (On a tape `scramble` may be one he takes up later.)
  return !(state.scramble && state.scramble.t0 <= t + 1e-6);
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const DOWNFIELD = Math.PI / 2;
const SETTLES = 1.2; // seconds after a give in which a lineman comes out of his pass set

// The way a lineman faces just after the ball is given on such a mesh, or
// null once that moment is over. He comes out of a pass set still drifting
// back, so with no man `d` in front of him he goes the way he moves only
// when that is forward or across, and he comes right round by way of
// downfield. `was`: how he faces now.
export function givenFace(p, state, d, was) {
  const since = state.t - (Number.isFinite(state.yacStart) ? state.yacStart : state.mesh.t);
  if (!(since < SETTLES)) return null;
  const vx = p.vx || 0, vy = p.vy || 0, sp = Math.hypot(vx, vy);
  const to = d ? Math.atan2(d.y - p.y, d.x - p.x) : sp > 1 && vy > -0.3 * sp ? Math.atan2(vy, vx) : was;
  const from = wrap(was - DOWNFIELD), e = wrap(to - DOWNFIELD), swing = e - from;
  return Math.abs(swing) > 2 ? DOWNFIELD + from + Math.sign(swing) * 2 : to;
}
