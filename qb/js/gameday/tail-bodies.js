// Bodies stay solid while players coast to a stop after an incompletion
// (fp/js/incompletion-tail.js). The simulation's own solver has stopped
// by then, so two men who met at the catch would otherwise carry on
// through each other. Here a closing pair sheds the speed that brings
// them together, glances off sideways and eases apart. Works on velocity
// alone, so nobody jumps. The quarterback, whose eyes the camera is in,
// is never moved.
import { isSolid, bulkOf, gapOf, touchAt } from "../sim/solid-read.js";

export const TAIL_BODIES = {
  on: true,
  fit: 1.08, // times the simulation's touching distance kept between middles
  close: 0.95, // and between the two who fought for the ball, at first
  ease: 0.4, // seconds over which those two come out to the full distance
  ahead: 0.25, // seconds ahead a closing pair starts to give
  brake: 30, // yards a second each second taken off a closing pair before they meet
  glance: 0.55, // share of the speed taken off that carries on sideways
  bounce: 0.12, // share given back the other way
  part: 1.2, // yards a second at most that a pair eases apart
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lineman = (p) => p.pos === "OL" || p.pos === "DL";
// Whether this keeps the pair apart. Linemen let go of their blocks as
// they always have.
export const tailKeeps = (a, c) => !(lineman(a) && lineman(c));

// What the tail needs to keep its bodies apart, or null without solid bodies.
export function createTailBodies(state, all) {
  if (!TAIL_BODIES.on || !isSolid(state)) return null;
  const k = touchAt(state, state.t + 0.05);
  const fought = k && !k.lane && k.with != null ? [k.by, k.with] : null;
  const n = all.length, mass = new Float64Array(n), side = new Map(), start = new Map();
  for (let i = 0; i < n; i++) mass[i] = bulkOf(all[i]).mass;
  // How near each pair began, so that one already inside is not shoved.
  const gap = (i, j, t) => {
    const a = all[i], c = all[j], g = gapOf(a, c);
    const pair = fought && ((a.id === fought[0] && c.id === fought[1]) || (a.id === fought[1] && c.id === fought[0]));
    const u = clamp(t / TAIL_BODIES.ease, 0, 1);
    return g * (pair ? TAIL_BODIES.close + (TAIL_BODIES.fit - TAIL_BODIES.close) * u : TAIL_BODIES.fit);
  };
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const d = Math.hypot(all[j].x - all[i].x, all[j].y - all[i].y);
    if (d < gap(i, j, 0)) start.set(i * n + j, d);
  }
  return { all, qb: state.qb, mass, side, start, gap };
}

// Adjusts velocities before the step that ends `t` seconds into the tail.
export function stepTailBodies(B, dt, t) {
  const T = TAIL_BODIES, all = B.all, n = all.length;
  for (let pass = 0; pass < 3; pass++) for (let i = 0; i < n; i++) {
    const a = all[i];
    for (let j = i + 1; j < n; j++) {
      const c = all[j], dx = c.x - a.x, dy = c.y - a.y;
      if (dx > 6 || dx < -6 || dy > 6 || dy < -6) continue;
      if (!tailKeeps(a, c)) continue;
      const fa = a === B.qb || a.down > 0, fc = c === B.qb || c.down > 0;
      if (fa && fc) continue;
      const key = i * n + j, d = Math.hypot(dx, dy);
      let R = B.gap(i, j, t);
      const s0 = B.start.get(key);
      if (s0 !== undefined) R = Math.min(R, s0 + T.part * 0.6 * t);
      const nx = d > 1e-4 ? dx / d : 1, ny = d > 1e-4 ? dy / d : 0;
      const avx = a.vx || 0, avy = a.vy || 0, cvx = c.vx || 0, cvy = c.vy || 0;
      const wx = cvx - avx, wy = cvy - avy, closing = -(wx * nx + wy * ny);
      const wa = fa ? 0 : fc ? 1 : B.mass[j] / (B.mass[i] + B.mass[j]), wc = 1 - wa;
      // Fastest they may still close and stop short of touching.
      const room = d - R;
      const may = room > 0 ? Math.min(room / dt, Math.sqrt(2 * T.brake * room)) : 0;
      let push = 0, sx = 0, sy = 0;
      if (closing > may && (room <= 0 || room / closing < T.ahead)) {
        push = closing - may;
        if (room <= dt * closing + 0.02) push += Math.min(0.8, T.bounce * closing);
        // What was taken off carries on across, on the side they pass on.
        const lx = -ny, ly = nx;
        let s = B.side.get(key);
        if (s === undefined) {
          // Where c would pass a.
          const w2 = wx * wx + wy * wy, h = w2 > 1e-6 ? Math.max(0, -(dx * wx + dy * wy) / w2) : 0;
          const off = (dx + wx * h) * lx + (dy + wy * h) * ly;
          s = Math.abs(off) > 1e-3 ? Math.sign(off) : 1;
          B.side.set(key, s);
        }
        const g = pass === 0 ? Math.min(push, closing) * T.glance : 0;
        sx = lx * s * g; sy = ly * s * g;
      }
      if (room < 0 && pass === 0) {
        const out = Math.min(T.part, -room * 8);
        push = Math.max(push, closing + out);
      }
      if (push <= 0) continue;
      if (wa > 0) { a.vx = avx - (nx * push + sx) * wa; a.vy = avy - (ny * push + sy) * wa; }
      if (wc > 0) { c.vx = cvx + (nx * push + sx) * wc; c.vy = cvy + (ny * push + sy) * wc; }
    }
  }
}
