// Whether the near goal post crosses the play on a teach tape. Asked once
// for a whole tape, so the post never comes and goes within it.
import { CENTER_X, BODY, clamp, lerp, project } from "./replay-tape.js";
import { teachArea } from "./teach-path.js";

// The post on the near end line, in yards: two uprights, the crossbar and
// the stem under it, each [x0, z0, x1, z1] off the middle of the field.
const POST_Y = -10;
const HALF = 3.08, BAR = 3.33, TOP = 15;
const PARTS = [[-HALF, BAR, -HALF, TOP], [HALF, BAR, HALF, TOP], [-HALF, BAR, HALF, BAR], [0, 0, 0, BAR]];
const PAD = 0.7; // half the width kept clear around a man
const NEAR = 0.2;

// Whether the segment a-b on screen passes through the box.
function crosses(a, b, u0, u1, v0, v1) {
  if (u0 >= u1 || v0 >= v1) return false;
  let t0 = 0, t1 = 1;
  const du = b.u - a.u, dv = b.v - a.v;
  for (let s = 0; s < 4; s++) {
    const p = s === 0 ? -du : s === 1 ? du : s === 2 ? -dv : dv;
    const r = s === 0 ? a.u - u0 : s === 1 ? u1 - a.u : s === 2 ? a.v - v0 : v1 - a.v;
    if (p === 0) {
      if (r < 0) return false;
    } else if (p < 0) t0 = Math.max(t0, r / p);
    else t1 = Math.min(t1, r / p);
    if (t0 > t1) return false;
  }
  return true;
}

// `at(t, out)` places the camera; `beats` and `shape` as bakeTeach() takes them.
export function postCrosses(play, beats, at, shape) {
  const aspect = shape.aspect > 0 ? shape.aspect : 16 / 9;
  const area = teachArea(shape);
  const c = {}, P = {}, a = {}, b = {}, q = {};
  const over = (x, y, pad) => {
    if (y <= POST_Y) return false;
    project(c, aspect, x - pad, y, 0, q);
    const u0 = Math.max(q.u, area.left), v1 = Math.min(q.v, area.bottom);
    project(c, aspect, x + pad, y, BODY, q);
    return crosses(a, b, u0, Math.min(q.u, area.right), Math.max(q.v, area.top), v1);
  };
  const n = clamp(Math.ceil(play.len * 6), 4, 24);
  const moments = beats.map((k) => ({ t: k.t, marks: k.marks }));
  for (let i = 0; i <= n; i++) moments.push({ t: (play.len * i) / n, marks: [] });
  for (const { t, marks } of moments) {
    at(t, c);
    if (c.y > POST_Y - 0.3) continue;
    for (const [x0, z0, x1, z1] of PARTS) {
      project(c, aspect, CENTER_X + x0, POST_Y, z0, a);
      project(c, aspect, CENTER_X + x1, POST_Y, z1, b);
      if (a.d < NEAR && b.d < NEAR) continue;
      if (a.d < NEAR || b.d < NEAR) {
        const k = (NEAR - a.d) / (b.d - a.d);
        project(c, aspect, CENTER_X + lerp(x0, x1, k), POST_Y, lerp(z0, z1, k), a.d < NEAR ? a : b);
      }
      if (!crosses(a, b, area.left, area.right, area.top, area.bottom)) continue;
      for (const m of marks) if (over(m.x, m.y, PAD * 2)) return true;
      for (let j = 0; j < play.n; j++) {
        play.at(j, t, P);
        if (over(P.x, P.y, PAD)) return true;
      }
    }
  }
  return false;
}
