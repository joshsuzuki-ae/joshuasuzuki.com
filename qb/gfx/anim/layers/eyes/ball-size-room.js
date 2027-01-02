// Keeps a hold carried further off in front of the back at the mesh. When
// he comes between the eye and where the ball would be, the whole hold is
// drawn in along the line of sight, never nearer than it was authored.
import { clamp, lerp, smooth, damp } from "../../locomotion/math.js";
import { P, toWorld } from "../../skeleton.js";
import { AUTHORED } from "./ball-size.js";

const NEAR = 2.2; // yards from the eye within which he is looked at
const AHEAD = [0, 0.05]; // seconds ahead he is looked for
const SPARE = 0.2; // share of the ball's length kept between its middle and him

// The share of the distance to `c` at which the hold stays clear of the
// balls in `parts` ([x, y, z, r] in view space).
export function clearShare(c, parts, size, least) {
  const L = Math.hypot(c[0], c[1], c[2]);
  if (!(L > 1e-6)) return 1;
  const u = [c[0] / L, c[1] / L, c[2] / L], spare = SPARE * size;
  let share = 1;
  for (const p of parts) {
    const t = p[0] * u[0] + p[1] * u[1] + p[2] * u[2];
    if (t <= 0) continue;
    const off = Math.sqrt(Math.max(0, p[0] * p[0] + p[1] * p[1] + p[2] * p[2] - t * t));
    const r = p[3] + spare, w = 1 - smooth(r * 0.8, r * 1.15, off);
    if (w <= 0) continue;
    const free = t - Math.sqrt(Math.max(0, r * r - Math.min(off, r) ** 2));
    share = Math.min(share, lerp(1, clamp(free / L, least, 1), w));
  }
  return share;
}

// The back's trunk and thighs as balls in view space. `toView` turns a
// world point into view space; `k` is rig units to the yard.
function partsOf(it, man, toView, k, scale, vx, vy) {
  const v = it.v || [it.p.vx || 0, it.p.vy || 0], W = [];
  const add = (a, b, r, n = 3) => { for (let i = 0; i <= n; i++) W.push([lerp(a[0], b[0], i / n), lerp(a[1], b[1], i / n), lerp(a[2], b[2], i / n), r * scale]); };
  if (man && man.fk && man.frame && man.sk && man.sk.sides) {
    const at = (i) => toWorld(man.frame, P(man.fk, i));
    const hips = at(1), l = at(8), r = at(18), chest = [0, 1, 2].map((i) => (l[i] + r[i]) / 2);
    add(hips, chest, 0.18); add(l, r, 0.15); add(chest, at(6), 0.12, 2);
    for (const S of man.sk.sides) add(at(S.leg.a), at(S.leg.b), 0.1, 2);
  } else add([it.x, it.y, 0.9 * scale], [it.x, it.y, 1.5 * scale], 0.22);
  const out = [];
  for (const a of AHEAD) {
    const dx = (v[0] - vx) * a, dy = (v[1] - vy) * a;
    for (const p of W) { const q = toView([p[0] + dx, p[1] + dy, p[2]]); out.push([q[0], q[1], q[2], p[3] * k]); }
  }
  return out;
}

// Whether the back `it` is near enough the eye `eye` to matter.
export const crowds = (it, eye, scale) => !!it && Math.hypot(it.x - eye[0], it.y - eye[1]) < NEAR * scale;

// The share of its distance the hold at `c` keeps this frame. `was`: the
// share it kept last frame. `far`: how far off it is carried (farther()).
export function roomFor(was, c, it, man, { toView, k, scale, vx, vy, size, far, dt, now }) {
  const least = Math.min(1, AUTHORED / far);
  const want = it && least < 1 ? clearShare(c, partsOf(it, man, toView, k, scale, vx, vy), size, least) : 1;
  if (now) return want;
  // In sooner than out again, and never in a rush.
  const next = lerp(was, want, damp(want < was ? 0.03 : 0.2, dt));
  return clamp(next, was - 2.2 * dt, was + 0.8 * dt);
}
