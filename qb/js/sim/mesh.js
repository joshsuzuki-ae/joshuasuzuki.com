// Handoffs and fakes on the measured clock: where the back and the
// quarterback meet, how the back gets there, and where the quarterback goes
// after.
//
// State a picture may read: s.mesh and s.carryOut.

import { clamp } from "./geom.js";
import { hypot } from "./math.js";
import { moveDir, brake } from "./players.js";

export const MESH = {
  start: 0.15, // seconds after the snap the back leaves
  speed: { gun: 4.2, pistol: 4.5, center: 5.6 }, // at the exchange
  window: 0.15,
  carry: { gun: 2.6, pistol: 3, center: 4.7 }, // yards the quarterback carries out
  carryFor: 1.2,
};

// `side`: the side the run goes to.
export function planMesh(state, side) {
  const d = state.drop;
  const rb = state.byRole.rb;
  state.mesh = null;
  state.carryOut = null;
  if (!rb || !(d.mesh || d.fake)) return;
  if (d.fake) {
    const L = state.dropPlan.legs[0];
    state.mesh = { kind: "fake", rb: rb.id, t0: d.fake - MESH.window, t: d.fake, t1: d.fake + MESH.window, x: L.x1, y: L.y1, given: false };
    return;
  }
  const kind = d.run ? "handoff" : d.option ? "option" : "rpo";
  const x = state.dropTarget.x + side * 0.7;
  const y = state.dropTarget.y - 0.2;
  state.mesh = { kind, rb: rb.id, t0: d.mesh - MESH.window, t: d.mesh, t1: d.mesh + MESH.window, x, y, given: null };
  const k = state.clock.kind;
  state.carryOut = { t0: d.mesh, t1: d.mesh + MESH.carryFor, x: state.dropTarget.x - side * MESH.carry[k], y: state.dropTarget.y - 1 };
}

const OPTS = { speed: 0, cruise: 7, drive: 1, brake: 1, turn: 1, free: true, planned: false };
// The back comes to the exchange so as to arrive on time and moving.
export function meshStep(state, rb, dt) {
  const m = state.mesh;
  rb.faceTarget = null;
  const v = MESH.speed[state.clock.kind];
  const d = hypot(m.x - rb.x, m.y - rb.y);
  const left = m.t - state.t;
  // He builds up to his exchange speed over the whole way.
  const need = (2 * d) / v;
  if (state.t < MESH.start || (left > need && hypot(rb.vx, rb.vy) < 0.1)) return brake(rb, dt);
  if (left <= 0.03 || d < 0.25) {
    OPTS.speed = v;
    return moveDir(rb, rb.vx, rb.vy + 0.5, 1, dt, OPTS);
  }
  const now = hypot(rb.vx, rb.vy);
  // The pace that, built up evenly from here, brings him there on time.
  const a = (2 * (d - now * left)) / (left * left);
  OPTS.speed = clamp(now + a * dt, 0.8, Math.max(v * 1.3, 6));
  moveDir(rb, m.x - rb.x, m.y - rb.y, 1, dt, OPTS);
}

export function meshDone(state, given) {
  const m = state.mesh;
  if (!m || m.given !== null) return;
  m.given = given;
  m.t = state.t;
  m.t0 = Math.min(m.t0, m.t - MESH.window);
  m.t1 = m.t + MESH.window;
  if (!given) state.carryOut = null;
  else if (state.carryOut) {
    state.carryOut.t0 = m.t;
    state.carryOut.t1 = m.t + MESH.carryFor;
  }
}
