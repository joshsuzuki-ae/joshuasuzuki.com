// Keeps a hold carried further off in sight beside the back at the mesh.
// Where his shoulders or head would come between the eye and the ball,
// the hold slides across the picture to the nearest clear spot and keeps
// its distance from the eye, so the ball does not swell.
import { clamp, lerp, spring } from "../../locomotion/math.js";
import { AUTHORED } from "./ball-size.js";
import { P, toWorld } from "../../skeleton.js";

export const MOST = 0.36; // furthest the hold slides, in tangents across the view
const STEP = 0.04;
const SPARE = 0.6; // share of the ball's length kept between its middle and him

const KEEP = 0.7; // share of the reach toward him that is kept
export const createRoom = () => ({ x: 0, v: 0, side: 0, out: { x: 0, v: 0 } });
export const clearRoom = (R) => { R.x = R.v = R.side = R.out.x = R.out.v = 0; return R; };

// Slides the ball at `c` across by `by` and a little up, about as far
// from the eye as it was. Halfway between one distance and one depth
// keeps its size in the picture.
export function slide(c, by, o = c) {
  const L = Math.hypot(c[0], c[1], c[2]);
  if (!by || !(c[2] > 1e-3)) { o[0] = c[0]; o[1] = c[1]; o[2] = c[2]; return o; }
  const x = c[0] + by * c[2], y = c[1] + 0.25 * Math.abs(by) * c[2], n = Math.hypot(x, y, c[2]), k = (L / n) * clamp(Math.sqrt(n / L), 0.95, 1.05);
  o[0] = x * k; o[1] = y * k; o[2] = c[2] * k;
  return o;
}

// How deep `c` lies behind the balls in `parts` ([x, y, z, r] in view space).
function sunk(c, parts, spare) {
  const L = Math.hypot(c[0], c[1], c[2]), ux = c[0] / L, uy = c[1] / L, uz = c[2] / L;
  let deep = 0;
  for (const p of parts) {
    const t = p[0] * ux + p[1] * uy + p[2] * uz, r = p[3] + spare;
    if (t <= 0) continue;
    const off = p[0] * p[0] + p[1] * p[1] + p[2] * p[2] - t * t;
    if (off < r * r) deep = Math.max(deep, L - (t - Math.sqrt(r * r - off)));
  }
  return deep;
}

// The least slide toward `side` that brings the ball at `c` clear of `parts`.
export function clearBy(c, parts, size, side) {
  const spare = SPARE * size, q = [0, 0, 0];
  if (!(c[2] > 0.1)) return 0;
  let best = 0, least = sunk(c, parts, spare);
  for (let i = 1; least > 0 && i * STEP <= MOST + 1e-6; i++) {
    const by = side * i * STEP, deep = sunk(slide(c, by, q), parts, spare);
    if (deep < least) { least = deep; best = by; }
  }
  return best;
}

// The back's trunk, head and thighs as balls in view space, his chest
// first. `toView` turns a world point into view space; `k` is rig units
// to the yard.
function partsOf(man, toView, k, scale) {
  const at = (i) => toView(toWorld(man.frame, P(man.fk, i))), W = [];
  const add = (a, b, r, n = 4) => { for (let i = 0; i <= n; i++) W.push([lerp(a[0], b[0], i / n), lerp(a[1], b[1], i / n), lerp(a[2], b[2], i / n), r * scale * k]); };
  const hips = at(1), l = at(8), r = at(18), chest = [0, 1, 2].map((i) => (l[i] + r[i]) / 2);
  add(chest, hips, 0.18); add(l, r, 0.15); add(chest, at(6), 0.18, 3);
  for (const S of man.sk.sides) add(at(S.leg.a), at(S.leg.b), 0.1, 2);
  return W;
}

// Whether the back `man` meets the ball out in front of the eye, where
// there is room beside him. Only the mesh room leaves a meeting on him.
export const meets = (man) => !!(man && man.meet && man.meet.on && man.fk && man.frame && man.sk && man.sk.sides);

// Steps the slide for this frame. `c`: where the hold would be. The hold
// is drawn half way across toward the meeting afterwards, so that is
// allowed for. It always gives way off his chest.
export function roomFor(R, c, man, { toView, k, scale, size, L, far, dt, now }) {
  let want = 0, out = 0;
  if (meets(man)) {
    const M = man.meet, to = toView(M.at), share = to[2] > 0.1 ? 0.5 * (M.w || 0) : 0, cap = 0.3 * L * (M.w || 0);
    // The hold as authored reaches out toward him, and so draws smaller.
    // This one is out there already and is given most of that reach.
    const was = c[2] * Math.min(1, AUTHORED / far), reach = (z) => clamp((to[2] - z) * share, 0, cap);
    out = KEEP * Math.max(0, reach(was) / was - reach(c[2]) / c[2]);
    const q = [c[0] + clamp((to[0] - c[0]) * share, -cap, cap), c[1], c[2] * (1 + out)];
    const parts = partsOf(man, toView, k, scale), ch = parts[0];
    const side = R.side || (ch[0] / Math.max(0.1, ch[2]) > q[0] / Math.max(0.1, q[2]) ? -1 : 1);
    want = clamp(clearBy(q, parts, size, side) / (1 - share * 0.8), -MOST * 1.4, MOST * 1.4);
  }
  if (now) { R.x = want; R.v = 0; R.out.x = out; R.out.v = 0; }
  else { spring(R, want, Math.abs(want) > Math.abs(R.x) ? 0.025 : 0.15, dt); spring(R.out, out, 0.06, dt); }
  if (!want && Math.abs(R.x) < 1e-3) R.x = R.v = R.side = 0;
  else if (want) R.side = Math.sign(want);
  if (!out && R.out.x < 1e-3) R.out.x = R.out.v = 0;
  return R;
}
