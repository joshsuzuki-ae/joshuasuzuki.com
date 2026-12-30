// Whether the near goal post gets in the way of an All-22 replay. Decided
// once for a whole path, so the post never comes and goes within it.
import { CENTER_X, BODY, clamp, lerp, project } from "./replay-tape.js";

// The post on the near end line, in yards (as postBlocks() in
// qb/gfx/camera/geom.js has it). `middle` is the share of the open
// picture's width and height it may not stand in; `pad` is half a body.
export const NEAR_POST = Object.freeze({ y: -10, half: 3.08, bar: 3.33, top: 15, pad: 0.6, middle: 0.5, steps: 24 });

// `at(t, out)` places the camera; `area` is the open part of the picture.
export function postInWay(play, at, aspect, area) {
  const G = NEAR_POST;
  const c = {};
  const P = {};
  const a = {};
  const b = {};
  const q = {};
  const w = area.right - area.left;
  const h = area.bottom - area.top;
  const mu = (area.left + area.right) / 2;
  const mv = (area.top + area.bottom) / 2;
  const mw = (w * G.middle) / 2;
  const mh = (h * G.middle) / 2;
  // Whether the stretch from a to b on screen passes through a box.
  const crosses = (u0, u1, v0, v1) => {
    let t0 = 0;
    let t1 = 1;
    const du = b.u - a.u;
    const dv = b.v - a.v;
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
  };
  const parts = [
    [-G.half, G.bar, -G.half, G.top],
    [G.half, G.bar, G.half, G.top],
    [-G.half, G.bar, G.half, G.bar],
  ];
  const n = clamp(Math.ceil(play.len * 6), 4, G.steps);
  for (let i = 0; i <= n; i++) {
    const t = (play.len * i) / n;
    at(t, c);
    if (c.y > G.y - 0.3) continue;
    for (const [x0, z0, x1, z1] of parts) {
      // Only the stretch in front of the lens.
      project(c, aspect, CENTER_X + x0, G.y, z0, a);
      project(c, aspect, CENTER_X + x1, G.y, z1, b);
      if (a.d < 0.2 && b.d < 0.2) continue;
      if (a.d < 0.2 || b.d < 0.2) {
        const k = (0.2 - a.d) / (b.d - a.d);
        project(c, aspect, CENTER_X + lerp(x0, x1, k), G.y, lerp(z0, z1, k), a.d < 0.2 ? a : b);
      }
      if (crosses(mu - mw, mu + mw, mv - mh, mv + mh)) return true;
      if (Math.max(a.u, b.u) < area.left || Math.min(a.u, b.u) > area.right || Math.max(a.v, b.v) < area.top || Math.min(a.v, b.v) > area.bottom) continue;
      for (let j = 0; j < play.n; j++) {
        play.at(j, t, P);
        if (P.y <= G.y) continue;
        project(c, aspect, P.x - G.pad, P.y, 0, q);
        const u0 = Math.max(q.u, area.left);
        const v1 = Math.min(q.v, area.bottom);
        project(c, aspect, P.x + G.pad, P.y, BODY, q);
        const u1 = Math.min(q.u, area.right);
        const v0 = Math.max(q.v, area.top);
        if (u0 < u1 && v0 < v1 && crosses(u0, u1, v0, v1)) return true;
      }
    }
  }
  return false;
}
