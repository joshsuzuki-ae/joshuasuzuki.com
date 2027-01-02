// Keeps a collision's reaction out of the bodies around him. What would
// carry his hips or trunk toward a neighbour is held back, and some of it
// is shown as a turn of the shoulders and a drop instead.
import { clamp, smooth } from "../../locomotion/math.js";
import { BUMP } from "./shape.js";

export const createRoom = () => ({ lx: 0, ly: 0, step: 1, crowd: 0, way: 0 });
export function resetRoom(R) { R.lx = R.ly = R.crowd = R.way = 0; R.step = 1; }

const A0 = new Float64Array(4), B0 = new Float64Array(4), V = new Float64Array(2);
// Pelvis and neck on the ground, in world yards.
function axis(m, o) {
  const f = m.frame, g = m.fk.gp, c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k;
  o[0] = f.x + g[5] * c - g[3] * s; o[1] = f.y + g[5] * s + g[3] * c;
  o[2] = f.x + g[17] * c - g[15] * s; o[3] = f.y + g[17] * s + g[15] * c;
  return o;
}
// Nearest approach of two flat segments; fills V with the way from a to b.
function between(a, b) {
  let best = Infinity;
  for (let i = 0; i < 4; i++) {
    const P = i < 2 ? a : b, Q = i < 2 ? b : a, j = (i & 1) * 2;
    const ux = Q[2] - Q[0], uy = Q[3] - Q[1], l2 = ux * ux + uy * uy;
    const u = l2 > 1e-8 ? clamp(((P[j] - Q[0]) * ux + (P[j + 1] - Q[1]) * uy) / l2, 0, 1) : 0;
    const dx = Q[0] + ux * u - P[j], dy = Q[1] + uy * u - P[j + 1], d = dx * dx + dy * dy;
    if (d < best) { best = d; V[0] = i < 2 ? dx : -dx; V[1] = i < 2 ? dy : -dy; }
  }
  return Math.sqrt(best);
}

// `one`, `two`: the men he collided with; `into`: the one he means to
// drive into. Edits A in place.
export function keepRoom(R, A, m, F, one, two, into, dt, snap, drive = false) {
  const k = m.frame.k || 1, f = m.frame, torso = m.sk.torso || 0.55;
  // The hips stay near where the simulation has him.
  let dx = A.dx * BUMP.shift, dy = A.dy * BUMP.shift;
  const l = Math.hypot(dx, dy);
  if (l > BUMP.most) { dx *= BUMP.most / l; dy *= BUMP.most / l; }
  let lx = A.lx, ly = A.ly, step = 1, crowd = 0;
  const L = F.items, far = 2.6 * k;
  axis(m, A0);
  for (let i = 0; i < L.length; i++) {
    const it = L[i], id = it.p.id;
    if (id === m.id || Math.abs(it.x - f.x) > far || Math.abs(it.y - f.y) > far) continue;
    const o = (F.man && F.man(id)) || (F.last && F.last(id));
    let d;
    if (o && o.fk && o.frame) d = between(A0, axis(o, B0));
    else { V[0] = it.x - f.x; V[1] = it.y - f.y; d = Math.hypot(V[0], V[1]); }
    if (d < 1e-4) continue;
    const nx = V[0] / d, ny = V[1] / d;
    d /= k;
    if (d > 1.6) continue;
    // Room left before the two trunks meet.
    const mine = id === one || id === two;
    const room = Math.max(0, d - (id === into ? (drive ? BUMP.into + 0.06 : BUMP.into) : mine ? BUMP.room * 0.8 : drive ? BUMP.press : BUMP.room));
    crowd = Math.max(crowd, mine ? 0 : 1 - smooth(0.45, 0.8, d));
    let along = dx * nx + dy * ny;
    if (along > 0) {
      const keep = Math.min(along, room * 0.3);
      dx -= nx * (along - keep); dy -= ny * (along - keep); along = keep;
    } else along = 0;
    const lean = lx * nx + ly * ny;
    if (lean > 0) {
      const keep = Math.min(lean, Math.max(0, room - along) / torso);
      lx -= nx * (lean - keep); ly -= ny * (lean - keep);
    }
    const go = A.cx * nx + A.cy * ny;
    if (go > 0 && A.step > 0) step = Math.min(step, 1 - go * (1 - smooth(0.4, 0.9, d)));
  }
  const ex = lx - A.lx, ey = ly - A.ly;
  if (snap) { R.lx = ex; R.ly = ey; R.step = step; R.crowd = crowd; }
  else {
    // Held back quickly, given back gently.
    const b = 1 - Math.exp(-dt / (Math.hypot(ex, ey) > Math.hypot(R.lx, R.ly) ? (drive && into != null ? 0.015 : 0.05) : 0.12));
    R.lx += (ex - R.lx) * b; R.ly += (ey - R.ly) * b;
    R.step += (step - R.step) * (1 - Math.exp(-dt / 0.08));
    R.crowd += (crowd - R.crowd) * (1 - Math.exp(-dt / 0.06));
  }
  // Never more held back than was asked.
  A.dx = dx; A.dy = dy;
  const asked = Math.hypot(A.lx, A.ly), cut = Math.hypot(R.lx, R.ly);
  if (cut > 1e-5) {
    const c = Math.min(1, asked / cut);
    A.lx += R.lx * c; A.ly += R.ly * c;
    const lost = Math.min(0.5, cut * c);
    A.sink += lost * 0.08;
    A.hx += R.lx * c * 0.5; A.hy += R.ly * c * 0.5;
  }
  // The shoulders turn the way he was turning, and keep to it.
  const way = clamp(A.twist * 4, -1, 1);
  R.way = snap ? way : R.way + (way - R.way) * (1 - Math.exp(-dt / 0.08));
  A.twist += R.way * Math.min(0.5, Math.min(cut, asked)) * 0.6;
  A.step *= R.step;
  A.bal *= 1 - 0.6 * R.crowd;
  A.hips *= 1 - 0.7 * R.crowd;
}
