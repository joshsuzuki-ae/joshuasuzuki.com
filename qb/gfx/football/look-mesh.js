// The shape of the new renderer's football: four slightly swollen panels
// drawn in at their seams, and raised laces that dive into punched holes.
// Same frame and outline as shape.js. Arrays are built once and shared.
import { profile, slope, LACES, laceAt, laceReach } from "./shape.js";

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// Lacing as this look draws it, inside the footprint shape.js gives.
export const CORD = {
  half: LACES.half,
  pitch: (LACES.half * 2) / LACES.count,
  width: 0.0132, // half width of a cross lace
  thick: 0.005, // half thickness
  spine: 0.0072, // half width of the lengthwise lace
  spineEnd: LACES.half - 0.016,
};
export const reachOf = (i) => laceReach(i);

// How far the skin stands off shape.js's outline at height y, angle a.
// `r` is profile(y) when the caller has it.
export function swell(y, a, r = profile(y)) {
  const q = a / (Math.PI / 2);
  const f = q - Math.floor(q); // 0..1 across a panel
  const k = clamp(r / 0.305);
  const d = Math.min(f, 1 - f) * (Math.PI / 2) * r; // distance to the seam
  let s = (0.004 * Math.sqrt(Math.sin(Math.PI * f)) - 0.0035) * k;
  if (d < 0.014) s -= 0.0035 * (1 - smooth(0, 0.014, d)) * (0.3 + 0.7 * k);
  // The laced stretch is pulled in a little harder.
  if (d < 0.03 && Math.abs(y) < LACES.half + 0.06 && Math.cos(a) > 0.9) s -= 0.003 * (1 - smooth(LACES.half, LACES.half + 0.06, Math.abs(y))) * (1 - smooth(0.004, 0.03, d));
  return s;
}

// Arc length along the outline from the middle.
const ARC = (() => {
  const n = 256, t = new Float32Array(n + 1);
  for (let i = 1; i <= n; i++) {
    const y0 = ((i - 1) / n) * 0.5, y1 = (i / n) * 0.5;
    t[i] = t[i - 1] + Math.hypot(y1 - y0, profile(y1) - profile(y0));
  }
  return t;
})();
export function arcAt(y) {
  const f = clamp(Math.abs(y) * 2) * 256, i = Math.min(255, Math.floor(f));
  return Math.sign(y) * (ARC[i] + (ARC[i + 1] - ARC[i]) * (f - i));
}

function skinAt(y, a, out, r0 = profile(y)) {
  const r = Math.max(0.0006, r0 + swell(y, a, r0));
  out[0] = r * Math.cos(a); out[1] = y; out[2] = -r * Math.sin(a);
  return out;
}

// Attributes: position, normal, aSkin (arc, angle, part, shade),
// aCord (along, across), aFold.
function build({ rings, across, stations, sides }, { P, N, A, F, C, I }) {
  const first = P.length / 3, start = I.length;
  // Columns crowd toward each seam.
  const cols = [];
  for (let p = 0; p < 4; p++)
    for (let i = 0; i < across; i++) {
      const t = (i / across) * 2 - 1;
      const e = 0.45 * t + 0.55 * Math.sign(t) * Math.sin((Math.abs(t) * Math.PI) / 2);
      cols.push((p + 0.5 + 0.5 * e) * (Math.PI / 2));
    }
  const M = cols.length;
  const ys = [];
  for (let j = 0; j <= rings; j++) {
    const t = (j / rings) * 2 - 1;
    ys.push(0.5 * (0.6 * t + 0.4 * Math.sin((t * Math.PI) / 2)));
  }
  const ca = cols.map(Math.cos), sa = cols.map(Math.sin);
  const o0 = P.length;
  for (let j = 0; j <= rings; j++) {
    const y = ys[j], end = j === 0 || j === rings, r0 = profile(y), arc = arcAt(y);
    for (let i = 0; i < M; i++) {
      const a = cols[i], r = end ? 0 : Math.max(0.0006, r0 + swell(y, a, r0));
      P.push(r * ca[i], y, -r * sa[i]);
      A.push(arc, a, 0, 1);
      F.push(0, 0, 0);
      C.push(0, 0);
    }
  }
  // Normals from the neighbours on the grid.
  for (let j = 0; j <= rings; j++) {
    const y = ys[j], tip = smooth(0.47, 0.5, Math.abs(y)) * 0.6;
    for (let i = 0; i < M; i++) {
      if (j === 0 || j === rings) { N.push(0, Math.sign(y), 0); continue; }
      const r = o0 + j * M * 3, l = r + ((i + M - 1) % M) * 3, g = r + ((i + 1) % M) * 3, d = r + i * 3 - M * 3, u = r + i * 3 + M * 3;
      const ux = P[g] - P[l], uz = P[g + 2] - P[l + 2];
      const vx = P[u] - P[d], vy = P[u + 1] - P[d + 1], vz = P[u + 2] - P[d + 2];
      let nx = -uz * vy, ny = uz * vx - ux * vz, nz = ux * vy;
      const l1 = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      // Ease into the tip.
      nx *= l1 * (1 - tip); nz *= l1 * (1 - tip); ny = ny * l1 * (1 - tip) + Math.sign(y) * tip;
      const l2 = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      N.push(nx * l2, ny * l2, nz * l2);
    }
  }
  for (let j = 0; j < rings; j++)
    for (let i = 0; i < M; i++) {
      const a = first + j * M + i, b = first + j * M + ((i + 1) % M);
      I.push(a, b, a + M, b, b + M, a + M);
    }
  const shellCount = I.length - start;

  // Frame on the skin: point, outward normal.
  const frame = (y, s) => {
    const r = profile(y), a = s / r, k = slope(y), n = 1 / Math.hypot(1, k);
    const o = skinAt(y, a, [0, 0, 0], r);
    return { o, up: [Math.cos(a) * n, -k * n, -Math.sin(a) * n], a };
  };
  const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

  // Cross-section of a cord, from just under one edge, over the top, to
  // just under the other: a squared-off strap with rolled edges. Normals
  // lean outward more than the section does, so the strap reads round.
  const pw = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);
  const section = [];
  for (let m = 0; m <= sides; m++) {
    const th = -0.35 + (m / sides) * (Math.PI + 0.7), c = Math.cos(th), s = Math.sin(th);
    section.push([pw(c, 0.7), pw(s, 0.8), pw(c, 1.1) * 1.3, pw(s, 1.1), 0.7 + 0.3 * smooth(-0.1, 0.9, s)]);
  }
  // A flattened cord swept along stations { y, s, h, w, t, shade }.
  function cord(path, width, thick, part) {
    const base = P.length / 3;
    const fr = path.map((q) => frame(q.y, q.s));
    const mid = path.map((q, i) => fr[i].o.map((v, c) => v + fr[i].up[c] * q.h));
    let run = 0;
    for (let i = 0; i < path.length; i++) {
      const q = path[i], f = fr[i];
      if (i) run += Math.hypot(...sub(mid[i], mid[i - 1]));
      const T = norm(sub(mid[Math.min(path.length - 1, i + 1)], mid[Math.max(0, i - 1)]));
      const S = norm(cross(T, f.up)), U = cross(S, T);
      const under = f.o.map((v, c) => v - f.up[c] * 0.02);
      const arc = arcAt(q.y);
      for (let m = 0; m <= sides; m++) {
        const [ex, ey, gx0, gy0, lit] = section[m];
        const gx = gx0 / width, gy = gy0 / thick, gl = 1 / Math.sqrt(gx * gx + gy * gy);
        for (let k = 0; k < 3; k++) {
          const o = mid[i][k] + S[k] * ex * width * q.w + U[k] * ey * thick * q.t;
          P.push(o); N.push((S[k] * gx + U[k] * gy) * gl); F.push(under[k] - o);
        }
        A.push(arc, f.a, part, q.shade * lit);
        C.push(run, ex);
      }
    }
    const row = sides + 1;
    for (let i = 0; i + 1 < path.length; i++)
      for (let m = 0; m < sides; m++) {
        const a = base + i * row + m, b = a + row;
        I.push(a, b, a + 1, a + 1, b, b + 1);
      }
    // Make sure faces point outward.
    const i0 = I.length - 6 * sides * (path.length - 1) + 6 * Math.floor(sides / 2) + 6 * sides * Math.floor(path.length / 2);
    const at = (arr, i) => arr.slice(i * 3, i * 3 + 3);
    const [ia, ib, ic] = [I[i0], I[i0 + 1], I[i0 + 2]];
    const g = cross(sub(at(P, ib), at(P, ia)), sub(at(P, ic), at(P, ia))), n = at(N, ia);
    if (g[0] * n[0] + g[1] * n[1] + g[2] * n[2] < 0)
      for (let i = I.length - 6 * sides * (path.length - 1); i < I.length; i += 3) [I[i + 1], I[i + 2]] = [I[i + 2], I[i + 1]];
  }

  // Lengthwise lace, lying in the channel and pinched under each cross lace.
  const spine = [];
  const nS = stations > 12 ? 64 : 24;
  for (let i = 0; i <= nS; i++) {
    const y = ((i / nS) * 2 - 1) * (CORD.spineEnd + 0.004);
    const ph = (y + CORD.half) / CORD.pitch - 0.5;
    const gap = Math.abs(ph - Math.round(ph)) * 2; // 0 under a cross lace
    const endK = smooth(CORD.spineEnd - 0.016, CORD.spineEnd, Math.abs(y));
    spine.push({ y, s: 0, h: 0.0012 + 0.0022 * smooth(0.3, 1, gap) - 0.008 * endK, w: 1 - 0.12 * (1 - gap), t: 0.8 + 0.3 * gap, shade: 0.4 + 0.42 * smooth(0.4, 1, gap) });
  }
  cord(spine, CORD.spine, 0.004, 2);

  for (let i = 0; i < LACES.count; i++) {
    const y0 = laceAt(i), R = reachOf(i), path = [];
    // Hand-laced: each stitch sits a hair off true.
    const skew = (((i * 7) % 5) - 2) * 0.0012, fat = 1 + (((i * 3) % 4) - 1.5) * 0.035, bow = (((i * 5) % 7) - 3) * 0.0005;
    for (let m = 0; m <= stations; m++) {
      const u = (m / stations) * 2 - 1;
      const t = Math.sign(u) * (1 - Math.pow(1 - Math.abs(u), 1.6)) * 0.6 + u * 0.4;
      const s = t * (R + 0.005), as = Math.abs(s);
      const hump = Math.exp(-((as / 0.02) ** 2));
      // Taut over the middle, then a short tight bend down into the slit.
      const dive = clamp((as - (R - 0.011)) / 0.016);
      const bend = 1 - Math.sqrt(Math.max(0, 1 - dive * dive));
      path.push({
        y: y0 + skew * t + bow * (1 - t * t),
        s,
        h: 0.0028 + 0.0012 * (1 - t * t) + 0.005 * hump - 0.016 * bend - 0.0015 * dive,
        w: fat * (1 - 0.22 * dive) * (1 - 0.06 * hump),
        t: 1 - 0.15 * dive,
        shade: (1 - 0.6 * smooth(0.1, 0.9, dive)) * (0.94 + 0.06 * hump),
      });
    }
    cord(path, CORD.width, CORD.thick, 1);
  }
  return { start, count: I.length - start, shellCount };
}

const LEVELS = [
  { rings: 48, across: 20, stations: 22, sides: 10 },
  { rings: 24, across: 10, stations: 8, sides: 6 },
];
let cache = null;
// One set of arrays holding both levels of detail: ranges[0] full detail,
// ranges[1] for a ball small on screen. Each is { start, count } of the
// index, the shell's `shellCount` indices first.
export function ballShape() {
  if (cache) return cache;
  const b = { P: [], N: [], A: [], F: [], C: [], I: [] };
  const ranges = LEVELS.map((l) => build(l, b));
  return (cache = {
    position: new Float32Array(b.P), normal: new Float32Array(b.N), aSkin: new Float32Array(b.A),
    aFold: new Float32Array(b.F), aCord: new Float32Array(b.C), index: new Uint16Array(b.I), ranges,
  });
}
export function dropShape() { cache = null; }
