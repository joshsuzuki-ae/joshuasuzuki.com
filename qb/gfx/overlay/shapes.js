// The shapes the overlay pass draws, kept as one record each. The shader
// in ./glsl.js works out every pixel from these: the paint, its keyline and
// its glow together, so edges stay smooth without multisampling.
import { THREE } from "../render/shared.js";

export const KIND = { RIBBON: 0, DIAL: 1, BEAM: 2, BAND: 3 };
// How a ribbon is finished.
export const RIB = { LINE: 0, ROUTE: 1, FOCUS: 2, TRACE: 3, MARK: 4, ARROW: 5, LINK: 6 };
// What a dial draws.
export const DIAL = { RING: 0, CLOCK: 1, RETICLE: 2, ZONE: 3, KEY: 4, TELE: 5, SPOT: 6, RUSH: 7, DOT: 8 };
// Flags in a record.
export const FLAG = { FOG: 1 };
export const STRIDE = 28;
// Cap codes of a free end and of a round joint where a path doubles back.
export const FREE = 100, ROUND = 200;

/*
  Record, seven vec4:
  A [ ox, oy, ux, uy ]  origin and the unit axis u; v runs across it
  B, C, F               the kind's own numbers
  D [ r, g, b, a ]      sRGB and alpha
  E [ kind, how, flags, least ]   least: fewest pixels across a stroke
  G [ key, keyA, glow, glowA ]    keyline width and alpha, glow reach and strength

  RIBBON  B [ L, h, on, period ]        dash on (0 solid) and period
          C [ c0, c1, run, total ]      caps, yards run before this piece, whole length
          F [ head, half, tail, fade ]  arrowhead length and half width, yards the
                                        start fades in over, alpha kept at the end
  DIAL    B [ rx, ry, h, share ]
          C [ fill, phase, reach, extra ]   reach: how far past the rim it draws
          F [ open, 0, 0, 0 ]           most it may stretch toward the eye when seen edge on
  BEAM    B [ L, half angle, 0, 0 ]
  BAND    B [ L, h, a0, a1 ]
          C [ cx, 0, 0, 0 ]             where across the band the spot is
  A cap is FREE, ROUND or the turn, in radians, of the cut that joins a neighbor.
*/

const colors = new Map();
const tmp = new THREE.Color(), rgb = { r: 0, g: 0, b: 0 };
export function tint(color) {
  if (Array.isArray(color)) return color;
  let t = colors.get(color);
  if (!t) {
    tmp.set(color).getRGB(rgb, THREE.SRGBColorSpace);
    colors.set(color, (t = [rgb.r, rgb.g, rgb.b]));
  }
  return t;
}

const PLAIN = { key: 0, keyA: 0, glow: 0, glowA: 0, least: 0, flags: 0 };

export function createShapes(capacity = 256) {
  let data = new Float32Array(capacity * STRIDE), n = 0, gen = 0;

  function put(kind, how, col, a, ox, oy, ux, uy, fin) {
    if (!(a > 0.002)) return -1;
    if (!Number.isFinite(ox + oy + ux + uy)) return -1;
    if ((n + 1) * STRIDE > data.length) {
      const more = new Float32Array(data.length * 2);
      more.set(data);
      data = more; gen++;
    }
    const o = n++ * STRIDE, t = tint(col), f = fin || PLAIN;
    data.fill(0, o, o + STRIDE);
    data[o] = ox; data[o + 1] = oy; data[o + 2] = ux; data[o + 3] = uy;
    data[o + 12] = t[0]; data[o + 13] = t[1]; data[o + 14] = t[2]; data[o + 15] = Math.min(1, a);
    data[o + 16] = kind; data[o + 17] = how; data[o + 18] = f.flags || 0; data[o + 19] = f.least || 0;
    data[o + 24] = f.key || 0; data[o + 25] = f.keyA || 0; data[o + 26] = f.glow || 0; data[o + 27] = f.glowA || 0;
    return o;
  }
  const set = (o, a, b, c, d) => { data[o] = a; data[o + 1] = b; data[o + 2] = c; data[o + 3] = d; };

  const segs = [];
  return {
    get data() { return data; },
    get count() { return n; },
    get generation() { return gen; },
    begin() { n = 0; },
    // A path through pts. o: { dash: [on, off], head, half, tail, fade, phase }
    ribbon(pts, how, color, w, alpha, fin, o = PLAIN) {
      if (!pts || pts.length < 2 || !(w > 0)) return 0;
      segs.length = 0;
      let total = 0;
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1], dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
        if (!Number.isFinite(L)) return 0;
        if (L < 1e-3) continue;
        segs.push({ x: a.x, y: a.y, dx: dx / L, dy: dy / L, L, ang: Math.atan2(dy, dx) });
        total += L;
      }
      const on = o.dash ? o.dash[0] : 0, period = o.dash ? o.dash[0] + o.dash[1] : 1;
      const turn = (p, q, sign) => {
        const d = q.ang - p.ang, t = Math.atan2(Math.sin(d), Math.cos(d)) * 0.5;
        return Math.abs(t) > 1.05 ? ROUND : sign * t;
      };
      let run = o.phase || 0;
      const whole = total + run, fade = o.fade ?? 1;
      for (let i = 0; i < segs.length; i++) {
        const g = segs[i], prev = segs[i - 1], next = segs[i + 1];
        const at = put(KIND.RIBBON, how, color, alpha, g.x, g.y, g.dx, g.dy, fin);
        if (at < 0) return 0;
        set(at + 4, g.L, w / 2, on, period);
        set(at + 8, prev ? turn(prev, g, -1) : FREE, next ? turn(g, next, 1) : FREE, run, whole);
        // A head on a hook back is kept small enough to sit beside the stem.
        const head = !next && o.head > 0 ? Math.min(o.head, g.L * (prev && Math.abs(turn(prev, g, 1)) > 0.95 ? 0.6 : 1)) : 0;
        set(at + 20, head, head ? (o.half || o.head * 0.5) * (head / o.head) : 0, o.tail || 0, fade);
        run += g.L;
      }
      return segs.length;
    },
    // A round mark. o: { ry, share, fill, phase, reach, extra, angle, open }
    dial(x, y, r, w, how, color, alpha, fin, o = PLAIN) {
      const ry = o.ry || r;
      if (!(r > 0 && ry > 0)) return;
      const ang = o.angle || 0;
      const at = put(KIND.DIAL, how, color, alpha, x, y, Math.cos(ang), Math.sin(ang), fin);
      if (at < 0) return;
      set(at + 4, r, ry, Math.max(1e-3, w / 2), o.share ?? 1);
      set(at + 8, o.fill || 0, o.phase || 0, o.reach || 0, o.extra || 0);
      data[at + 20] = o.open || 1;
    },
    beam(x, y, angle, half, len, color, alpha, fin) {
      const at = put(KIND.BEAM, 0, color, alpha, x, y, Math.cos(angle), Math.sin(angle), fin);
      if (at >= 0) set(at + 4, len, half, 0, 0);
    },
    // A band across the field from y0 to y1, fading from a0 to a1.
    band(x0, y0, x1, y1, color, a0, a1, cx, fin) {
      const w = Math.abs(x1 - x0), l = Math.abs(y1 - y0);
      if (w < 1e-4 || l < 1e-4) return;
      const mid = (x0 + x1) / 2, dir = y1 > y0 ? 1 : -1;
      const at = put(KIND.BAND, 0, color, 1, mid, y0, 0, dir, fin);
      if (at < 0) return;
      set(at + 4, l, w / 2, a0, a1);
      // v runs toward -x when u runs up the field.
      set(at + 8, (mid - cx) * dir, 0, 0, 0);
    },
  };
}

// ---- Paths.

const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const turnAt = (a, b, c) => {
  const t = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x);
  return Math.abs(Math.atan2(Math.sin(t), Math.cos(t)));
};

// Drops repeated points and kinks too small to read.
export function tidy(pts, least = 0.35) {
  const out = [];
  for (const p of pts) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return [];
    if (out.length && dist(out[out.length - 1], p) < 1e-3) continue;
    out.push({ x: p.x, y: p.y });
  }
  // Interior points that sit close to a neighbor or barely bend the path.
  for (let i = 1; i < out.length - 1; ) {
    const a = out[i - 1], b = out[i], c = out[i + 1];
    const l1 = dist(a, b), l2 = dist(b, c), span = dist(a, c) || 1e-6;
    const off = Math.abs((c.x - a.x) * (a.y - b.y) - (a.x - b.x) * (c.y - a.y)) / span;
    if (off < 0.06 || l1 < least) out.splice(i, 1);
    else i++;
  }
  return out;
}

// A path ready to draw: corners eased into short curves, and a last leg
// long enough to carry an arrowhead `room` yards long.
export function smooth(pts, { bend = 0.9, room = 0 } = {}) {
  const p = tidy(pts);
  if (p.length < 3) return p;
  // A stub before the tip, as where a route meets the sideline, gives way
  // so the head has a leg to sit on.
  while (room > 0 && p.length > 2) {
    const [a, b, c] = p.slice(-3), l2 = dist(b, c);
    if (l2 >= room * 0.75) break;
    const turn = turnAt(a, b, c);
    if (turn > 1.9) break;
    if (turn > 0.6) p.pop(); else p.splice(p.length - 2, 1);
  }
  if (p.length < 3) return p;
  if (room > 0) {
    // A short hook back toward the quarterback opens out beside the stem,
    // far enough for its head to point the way back.
    const [a, b, c] = p.slice(-3), l1 = dist(a, b), l2 = dist(b, c), turn = turnAt(a, b, c);
    if (turn > 1.9 && l2 < room * 2) {
      const ux = (b.x - a.x) / l1, uy = (b.y - a.y) / l1, want = Math.max(l2, room * 1.5);
      const side = (ux * (c.y - b.y) - uy * (c.x - b.x)) < 0 ? -1 : 1;
      // Keep the tip clear of the stem.
      const most = Math.PI - Math.asin(Math.min(0.9, (room * 0.7) / want));
      const t = Math.min(turn, most) * side, cs = Math.cos(t), sn = Math.sin(t);
      p[p.length - 1] = { x: b.x + (ux * cs - uy * sn) * want, y: b.y + (ux * sn + uy * cs) * want };
    }
  }
  const out = [p[0]];
  for (let i = 1; i < p.length - 1; i++) {
    const a = p[i - 1], b = p[i], c = p[i + 1];
    const l1 = dist(a, b), l2 = dist(b, c);
    const ux = (b.x - a.x) / l1, uy = (b.y - a.y) / l1, vx = (c.x - b.x) / l2, vy = (c.y - b.y) / l2;
    const turn = Math.acos(Math.max(-1, Math.min(1, ux * vx + uy * vy)));
    const after = i === p.length - 2 ? Math.max(0, l2 - room) : l2 * 0.45;
    const r = Math.min(bend, l1 * 0.45, Math.min(l2 * 0.45, after));
    // Hairpins keep a plain joint.
    if (turn < 0.12 || turn > 2.5 || r < 0.12) { out.push(b); continue; }
    const steps = turn > 1.2 ? 4 : turn > 0.5 ? 3 : 2;
    const sx = b.x - ux * r, sy = b.y - uy * r, ex = b.x + vx * r, ey = b.y + vy * r;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps, m = 1 - t;
      out.push({ x: m * m * sx + 2 * m * t * b.x + t * t * ex, y: m * m * sy + 2 * m * t * b.y + t * t * ey });
    }
  }
  out.push(p[p.length - 1]);
  return out;
}

export function pathLength(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]);
  return L;
}
