// The shapes of js/gameday/turf-art.js, taken through the same calls and
// kept as one record each. The shader in ./glsl.js works out every pixel's
// coverage from these, so edges stay smooth without multisampling.
import { THREE } from "../render/shared.js";

export const KIND = { BAR: 0, OVAL: 1, WEDGE: 2, SEAL: 3 };
// Flags in a record's last vec4.
export const FLAG = { FOG: 1 };
export const STRIDE = 20;
// Cap codes of a bar.
const FREE = 100, BUTT = 200;

/*
  Record, five vec4:
  [ ox, oy, ux, uy ]  origin and the unit axis u; v runs across it
  [ L, h, p, q ]      BAR:   length, half width, dash on (0 solid), dash period
                      OVAL:  rx, ry, half width (0 filled), share drawn
                      WEDGE: length to the base, half base, half width of a
                             shaft meeting the base (0 none)
                      SEAL:  length, inner offset, least and most edge width
  [ c0, c1, c2, c3 ]  BAR:   start cap, end cap, dash phase, least pixels across
  [ r, g, b, a ]      sRGB, alpha at the origin
  [ kind, a1, flags, 0 ]
  A cap is FREE (square), BUTT (no soft edge) or the turn, in radians, of
  the cut that joins it to its neighbor.
*/

export function createShapes(capacity = 512) {
  let data = new Float32Array(capacity * STRIDE), n = 0, gen = 0;
  const colors = new Map();
  const c = new THREE.Color(), rgb = { r: 0, g: 0, b: 0 };
  const tint = (color) => {
    let t = colors.get(color);
    if (!t) {
      c.set(color).getRGB(rgb, THREE.SRGBColorSpace);
      colors.set(color, (t = [rgb.r, rgb.g, rgb.b]));
    }
    return t;
  };
  let flags = 0, least = 0;

  function put(kind, col, a0, a1, ox, oy, ux, uy, b0, b1, b2, b3, c0 = 0, c1 = 0, c2 = 0, c3 = 0) {
    if (!(a0 > 0.002 || a1 > 0.002)) return;
    if (!Number.isFinite(ox + oy + ux + uy + b0 + b1 + b2 + b3 + c0 + c1 + c2 + c3)) return;
    if ((n + 1) * STRIDE > data.length) {
      const more = new Float32Array(data.length * 2);
      more.set(data);
      data = more; gen++;
    }
    const o = n++ * STRIDE, t = tint(col);
    data[o] = ox; data[o + 1] = oy; data[o + 2] = ux; data[o + 3] = uy;
    data[o + 4] = b0; data[o + 5] = b1; data[o + 6] = b2; data[o + 7] = b3;
    data[o + 8] = c0; data[o + 9] = c1; data[o + 10] = c2; data[o + 11] = c3;
    data[o + 12] = t[0]; data[o + 13] = t[1]; data[o + 14] = t[2]; data[o + 15] = Math.min(1, a0);
    data[o + 16] = kind; data[o + 17] = Math.min(1, a1); data[o + 18] = flags; data[o + 19] = 0;
  }

  const segs = [];
  const api = {
    get data() { return data; },
    get count() { return n; },
    get generation() { return gen; },
    // What follows takes these flags and is never thinner than `px` pixels.
    style(f = 0, px = 0) { flags = f; least = px; },
    begin() { n = 0; flags = 0; least = 0; },
    end() {},
    line(pts, color, w, alpha = 1, dash = null, arrow = 0) {
      if (pts.length < 2 || !(w > 0)) return;
      const h = w / 2, last = pts.length - 2;
      const on = dash ? dash[0] : 0, period = dash ? dash[0] + dash[1] : 1;
      segs.length = 0;
      for (let i = 0; i <= last; i++) {
        const a = pts[i], b = pts[i + 1], dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
        if (L < 1e-4) continue;
        const head = i === last && arrow;
        segs.push({ x: a.x, y: a.y, dx: dx / L, dy: dy / L, L, end: head ? Math.max(0, L - arrow * 0.8) : L, ang: Math.atan2(dy, dx), head: !!head, tip: b });
      }
      let run = 0;
      segs.forEach((g, i) => {
        // Half the turn at a joint: where the cut between two pieces lies.
        const turn = (p, q) => { const d = q.ang - p.ang; return Math.atan2(Math.sin(d), Math.cos(d)) * 0.5; };
        const prev = segs[i - 1], next = segs[i + 1];
        const c0 = !dash && prev ? -turn(prev, g) : FREE;
        const c1 = g.head ? BUTT : !dash && next ? turn(g, next) : FREE;
        if (g.end > 1e-4) put(KIND.BAR, color, alpha, alpha, g.x, g.y, g.dx, g.dy, g.end, h, on, period, c0, c1, run % period, least);
        run += g.L;
        if (g.head) {
          const len = g.L - g.end;
          put(KIND.WEDGE, color, alpha, alpha, g.tip.x, g.tip.y, -g.dx, -g.dy, len, arrow * 0.55, g.end > 1e-4 ? h : 0, 0);
        }
      });
    },
    disc(x, y, r, color, alpha = 1, _n = 20, ry = r) {
      if (r > 0 && ry > 0) put(KIND.OVAL, color, alpha, alpha, x, y, 1, 0, r, ry, 0, 1);
    },
    blob() {},
    ring(x, y, r, w, color, alpha = 1, steps = 36, ry = r, frac = 1) {
      const part = Math.max(1, Math.round(steps * frac)) / steps;
      if (!(part > 0) || !(r > 0)) return;
      put(KIND.OVAL, color, alpha, alpha, x, y, 1, 0, r, ry, Math.max(1e-3, w / 2), Math.min(1, part), 0, 0, 0, least);
    },
    wedge(x, y, angle, half, len, color, alpha) {
      put(KIND.WEDGE, color, alpha, 0, x, y, Math.cos(angle), Math.sin(angle), Math.cos(half) * len, Math.sin(half) * len, 0, 0);
    },
    rect(x0, y0, x1, y1, color, alpha0 = 1, alpha1 = alpha0) {
      const w = Math.abs(x1 - x0), l = Math.abs(y1 - y0);
      if (w < 1e-4 || l < 1e-4) return;
      put(KIND.BAR, color, alpha0, alpha1, (x0 + x1) / 2, y0, 0, y1 > y0 ? 1 : -1, l, w / 2, 0, 1, FREE, FREE, 0, least);
    },
    // A dark edging either side of the line across the field at y, never
    // thinner than 1.6 pixels.
    edging(x0, x1, y, color, alpha, inner, thin, thick) {
      put(KIND.SEAL, color, alpha, alpha, x0, y, 1, 0, x1 - x0, inner, thin, thick);
    },
  };
  return api;
}
