// Heritage: a storied classical ground, modernized with care. Colonnades
// crown the rim, glass club levels and a press box sit inside the masonry
// shell, and each board stands in a monumental stone frame between towers.
// Variant 0 is limestone and bronze; variant 1 is brick and green iron.
import { at, from, normalAt, corner, EAST, NORTH, WEST, SOUTH, bays, grow, runAt } from "./bowl.js";
import { K, mix, clamp, lerp, UP, DOWN } from "./kit.js";
import { tier, blend, dye, bankAt, M, grey } from "./parts.js";
import { sideSpan, endSpan, walk, deckOver } from "./common.js";
import { backdrop } from "./backdrop.js";
import { SIGN, aspect, signUV } from "./signs.js";

export const vary = 2;
export const sceneryKind = "city";
const PI = Math.PI;

const k3 = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const LIME = [0.68, 0.53, 0.33];
const RED = [0.33, 0.105, 0.055];

export function palette(v) {
  const brick = v.variant === 1;
  const iron = brick ? [0.022, 0.075, 0.042] : [0.12, 0.08, 0.04];
  return {
    conc: [brick ? k3(RED, 0.85) : [0.47, 0.38, 0.26], brick ? K.brick : K.stone],
    concD: [grey(0.17, 0.08), K.concrete],
    concL: [k3(LIME, 0.85), K.concrete],
    riser: [grey(0.2, 0.1), K.concrete],
    portal: [k3(LIME, 0.9), K.concrete],
    steel: [iron, K.steel],
    alu: [brick ? [0.05, 0.12, 0.075] : [0.28, 0.19, 0.09], K.steel],
    clad: [brick ? k3(RED, 0.7) : [0.4, 0.33, 0.24], brick ? K.brick : K.stone],
    railTone: 0,
  };
}

export function* build(S, v) {
  const { B, T, P, use } = S;
  const brick = v.variant === 1;

  // ---- Materials ----
  const lime = brick ? [0.64, 0.56, 0.42] : LIME;
  const DRESS = [lime, K.concrete];
  const ROUGH = [k3(lime, 0.84), K.stone];
  const BRICK = [RED, K.brick];
  const WALL = brick ? BRICK : [k3(lime, 0.86), K.concrete];
  const WALL2 = brick ? [k3(RED, 0.82), K.brick] : [k3(lime, 0.78), K.stone];
  const BASE = brick ? BRICK : ROUGH;
  const iron = P.steel[0];
  const IRON = [iron, K.steel];
  const IRONP = [iron, K.panel];
  const LATTICE = [brick ? [0.04, 0.13, 0.075] : [0.17, 0.115, 0.06], K.steel];
  const GILT = [[0.62, 0.4, 0.13], K.steel, { rough: 0.3 }];
  const ROOF = brick ? [[0.07, 0.19, 0.14], K.decking] : [[0.12, 0.25, 0.2], K.decking];
  const IVY = [[0.07, 0.17, 0.035], K.hedge];
  const CEIL = [[0.38, 0.31, 0.23], K.soffit];
  const WOODC = [[0.28, 0.16, 0.075], K.wood];
  const TEAM = [P.trim[0], K.paint];
  const TEAM2 = [P.trim2[0], K.paint];
  // Long pennants lead with the more vivid of the team's two colors.
  const vivid = (c) => Math.max(...c) - Math.min(...c);
  const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const held = (c, lo, hi) => { const l = Math.max(luma(c), 1e-3); return k3(c, clamp(l, lo, hi) / l); };
  const order = (a, b) => (vivid(b) >= vivid(a) ? [b, a] : [a, b]);
  const LEAD = dye((a, b) => held(order(a, b)[0], 0.06, 0.42));
  const SECOND = dye((a, b) => held(order(a, b)[1], 0.07, 0.42));
  const FIELD = [blend(P.trim[0], [0.2, 0.16, 0.12], 0.3), K.paint, { rough: 0.8 }];
  const LOUVRE = [k3(iron, 1.3), K.slat];
  const DARK = [[0.035, 0.03, 0.026], K.paint];
  const GOLD = [[0.7, 0.45, 0.13], K.paint, { glow: 0.12, rough: 0.4 }];
  const CARVED = [[0.85, 0.56, 0.17], K.paint, { rough: 0.5 }];
  const LANTERN = [[0.5, 0.3, 0.12], K.glow, { glow: 0.45 }];
  const GLOW = [[1, 0.8, 0.55], K.glow, { glow: 1.1 }];
  // Painted arcade for faces the field only glimpses.
  const BLIND = [WALL[0], K.arch, { extra: brick ? 1 : 0 }];
  const CLOTH = [LEAD, K.paint, { rough: 0.85, glow: 0.1 }], CLOTH2 = [SECOND, K.paint, { rough: 0.85, glow: 0.1 }];
  const CREAM = [[0.72, 0.66, 0.54], K.paint, { rough: 0.85, glow: 0.08 }];
  const NICHE = [P.trimD[0], K.paint, { rough: 0.8, glow: 0.15 }];

  // ---- Shapes ----
  // A turned solid about an upright axis at c. prof: [[r, z], ...] going up.
  function lathe(c, prof, n = 10, { a0 = 0, a1 = 2 * PI, ao, flute = 0 } = {}) {
    const segN = [];
    for (let i = 0; i + 1 < prof.length; i++) {
      const dr = prof[i + 1][0] - prof[i][0], dz = prof[i + 1][1] - prof[i][1], l = Math.hypot(dr, dz) || 1;
      segN.push([dz / l, -dr / l]);
    }
    const ring = (i, nr, run) => {
      const [r, z] = prof[i], i0 = B.count, o = ao ? ao(z) : 1;
      for (let s = 0; s <= n; s++) {
        const a = mix(a0, a1, s / n), cs = Math.cos(a), sn = Math.sin(a);
        const groove = flute && s % 2, rr = groove ? r * (1 - flute) : r;
        B.vert([c[0] + cs * rr, c[1] + sn * rr, c[2] + z], [cs * nr[0], sn * nr[0], nr[1]], (s / n) * (a1 - a0) * Math.max(r, 0.3), run, groove ? o * 0.72 : o);
      }
      return i0;
    };
    let run = 0, prev = -1;
    for (let i = 0; i + 1 < prof.length; i++) {
      const len = Math.hypot(prof[i + 1][0] - prof[i][0], prof[i + 1][1] - prof[i][1]);
      if (len < 1e-5) { prev = -1; continue; }
      const N = segN[i];
      const sm = (j) => {
        const Q = segN[j];
        if (!Q || N[0] * Q[0] + N[1] * Q[1] < 0.75) return null;
        const x = N[0] + Q[0], y = N[1] + Q[1], l = Math.hypot(x, y) || 1;
        return [x / l, y / l];
      };
      const lo = sm(i - 1), hi = sm(i + 1);
      const a = lo && prev >= 0 ? prev : ring(i, lo || N, run);
      run += len;
      const b = ring(i + 1, hi || N, run);
      for (let s = 0; s < n; s++) B.quadI(a + s, a + s + 1, b + s + 1, b + s);
      prev = b;
    }
  }

  // A classical column standing at p, h tall, shaft radius r. `face` is
  // the bearing it is seen from; `fine` flutes the shaft.
  function column(p, h, r, { face = 0, fine = false, m = DRESS, gilt = false } = {}) {
    use(m);
    const span = fine ? PI * 1.4 : PI * 1.3;
    const o = { a0: face - span / 2, a1: face + span / 2 };
    const F = T.frame([p[0], p[1], 0], face + PI), z = p[2];
    const pl = r * 0.45, cap = r * 0.5, w = r * 1.3;
    F.box(-w, w, -w, w, z, z + pl, { bot: false });
    const z0 = pl, z1 = h - cap, c = [p[0], p[1], z];
    const shade = (zz) => 0.8 + 0.2 * clamp((zz - z0) / (h * 0.3)) - 0.18 * clamp((zz - (z1 - r * 2.5)) / (r * 2.5));
    if (fine) {
      lathe(c, [[r * 1.28, z0], [r * 1.25, z0 + r * 0.3], [r, z0 + r * 0.7]], 10, { ...o, ao: () => 0.85 });
      lathe(c, [[r, z0 + r * 0.7], [r * 0.97, mix(z0, z1, 0.4)], [r * 0.84, z1 - r * 1.1]], 14, { ...o, flute: 0.08, ao: shade });
      if (gilt) use(GOLD);
      lathe(c, [[r * 0.84, z1 - r * 1.1], [r * 0.95, z1 - r * 0.95], [r * 0.95, z1 - r * 0.5], [r * 1.32, z1]], 10, { ...o, ao: () => 0.85 });
      // Volutes under the abacus.
      for (const s of [-1, 1]) B.bar(F.P(s * r * 1.05, -r * 1.25, z + z1 - r * 0.3), F.P(s * r * 1.05, r * 0.6, z + z1 - r * 0.3), r * 0.32, 5);
      use(m);
    } else {
      lathe(c, [[r * 1.25, z0], [r, z0 + r * 0.6], [r * 0.84, z1 - r * 0.7], [r * 1.3, z1]], 6, { ...o, ao: shade });
    }
    F.box(-w, w, -w, w, z + z1, z + h, { top: false });
  }

  // A flat band in a frame's front between two rows of [x, z] points,
  // sharing its corners.
  function web(F, y, A, Bq, dir = -1, ao = 1) {
    const n = F.H(0, dir), i0 = B.count;
    for (let i = 0; i < A.length; i++) { B.vert(F.P(A[i][0], y, A[i][1]), n, A[i][0], A[i][1], ao); B.vert(F.P(Bq[i][0], y, Bq[i][1]), n, Bq[i][0], Bq[i][1], ao); }
    for (let i = 0; i + 1 < A.length; i++) {
      const k = i0 + i * 2, [ax, az] = A[i], [bx, bz] = A[i + 1], [cx, cz] = Bq[i + 1];
      const turn = (bx - ax) * (cz - az) - (bz - az) * (cx - ax) + (cx - ax) * (Bq[i][1] - az) - (cz - az) * (Bq[i][0] - ax);
      if (turn * -dir > 0) B.quadI(k, k + 2, k + 3, k + 1); else B.quadI(k, k + 1, k + 3, k + 2);
    }
  }
  // Concentric bands about (cx, cz) in a front: radii from the outside in,
  // one material between each pair. Angles run clockwise from the top.
  function rings(F, cx, y, cz, radii, mats, n = 20, a0 = 0, a1 = 2 * PI, ao) {
    const N = F.H(0, -1);
    for (let j = 0; j < mats.length; j++) {
      use(mats[j]);
      const i0 = B.count, r0 = radii[j], r1 = radii[j + 1];
      for (let i = 0; i <= n; i++) {
        const a = mix(a0, a1, i / n), sx = Math.sin(a), sz = Math.cos(a), o = ao ? ao(i) : 1;
        B.vert(F.P(cx + sx * r0, y, cz + sz * r0), N, sx * r0, sz * r0, o);
        B.vert(F.P(cx + sx * r1, y, cz + sz * r1), N, sx * r1, sz * r1, o);
        if (i) { const k = i0 + i * 2; B.quadI(k - 2, k - 1, k + 1, k); }
      }
    }
  }

  // A moulding across a frame from x0 to x1, wrapping its ends.
  // prof: [[out, up, material?], ...] going up the front.
  function mould(F, x0, x1, y, z, prof, { back = 1, ends = true, m = DRESS, top = true } = {}) {
    use(m);
    for (let i = 0; i + 1 < prof.length; i++) {
      const [o0, h0, mm] = prof[i], [o1, h1] = prof[i + 1];
      if (mm) use(mm);
      const sh = o1 > o0 + 0.05 ? { ao: [0.68, 0.68, 0.95, 0.95] } : undefined;
      F.quad([x0 - o0, y - o0, z + h0], [x1 + o0, y - o0, z + h0], [x1 + o1, y - o1, z + h1], [x0 - o1, y - o1, z + h1], [0, -(h1 - h0), -(o1 - o0)], sh);
      if (ends) for (const [x, s] of [[x0, -1], [x1, 1]]) F.quad([x + s * o0, y - o0, z + h0], [x + s * o0, y + back, z + h0], [x + s * o1, y + back, z + h1], [x + s * o1, y - o1, z + h1], [s * (h1 - h0), 0, -(o1 - o0)], sh);
    }
    const [o, h] = prof[prof.length - 1];
    if (top) F.top(x0 - o, x1 + o, y - o, y + back, z + h);
    return z + h;
  }
  const corniceProf = (k = 1) => [[0, 0], [0.25 * k, 0.5 * k], [0.9 * k, 0.75 * k], [0.9 * k, 1.2 * k], [1.2 * k, 1.6 * k]];
  const cornice = (F, x0, x1, y, z, k = 1, o) => mould(F, x0, x1, y, z, corniceProf(k), o);
  // A string course that returns to the wall above.
  const course = (F, x0, x1, y, z, h = 0.6, out = 0.5, o) => mould(F, x0, x1, y, z, [[0, 0], [out, 0.15], [out, h - 0.15], [0, h]], { top: false, ...o });
  const ledge = (F, x0, x1, y, z, h = 0.6, out = 0.5, o) => mould(F, x0, x1, y, z, [[0, 0], [out, 0.15], [out, h]], o);

  function dentils(F, x0, x1, y, z, { s = 0.45, out = 0.6, m = DRESS } = {}) {
    use(m);
    const n = Math.max(1, Math.round((x1 - x0) / (s * 2.6))), w = (x1 - x0) / n, N = F.H(0, -1), zb = z - s * 1.3;
    for (let i = 0; i < n; i++) {
      const a = x0 + i * w + w * 0.24, b = a + w * 0.52, k = B.count;
      B.vert(F.P(a, y - out, zb), N, a, zb, 0.9); B.vert(F.P(b, y - out, zb), N, b, zb, 0.9);
      B.vert(F.P(b, y - out, z), N, b, z, 0.8); B.vert(F.P(a, y - out, z), N, a, z, 0.8);
      B.quadI(k, k + 1, k + 2, k + 3);
      F.bot(a, b, y - out, y, zb, { ao: 0.6 });
    }
  }
  // Cornice with dentils tucked under its corona.
  const richCornice = (F, x0, x1, y, z, k = 1, o) => {
    dentils(F, x0, x1, y, z + 0.72 * k, { s: 0.36 * k, out: 0.8 * k });
    return cornice(F, x0, x1, y, z, k, o);
  };

  function sweepMould(t0, t1, d, z, prof, { m = DRESS, back = 1, ends = true, top = true } = {}) {
    use(m);
    for (let i = 0; i + 1 < prof.length; i++) {
      const [o0, h0, mm] = prof[i], [o1, h1] = prof[i + 1];
      if (mm) use(mm);
      T.strip(t0, t1, d - o0, z + h0, d - o1, z + h1, { v0: z + h0, v1: z + h1 + Math.abs(o1 - o0), ao: o1 > o0 + 0.05 ? [0.7, 0.95] : undefined });
    }
    const [o, h] = prof[prof.length - 1];
    if (top) T.strip(t0, t1, d - o, z + h, d + back, z + h);
    if (ends) {
      const pts = [[d + back, z], ...prof.map(([oo, hh]) => [d - oo, z + hh]), [d + back, z + h]];
      T.side(t0, -1, pts); T.side(t1, 1, pts);
    }
    return z + h;
  }

  // ---- Arches ----
  // One bay of wall with an arched opening. `rise` is the arch's height
  // over its half width. The back holds glass, `fill`, or is left open.
  function archBay(F, x0, x1, y, z0, z1, { w, sill = 0, head = 1, rise = 1, deep = 1, n = 6, m = WALL, ring = DRESS, rw = 0.6, key = true, glass = -1, fill, impost = true, through = false, bars = false, bell = false, back } = {}) {
    w = w || (x1 - x0) * 0.62;
    const cx = (x0 + x1) / 2, r = w / 2, rh = Math.min(r * rise, (z1 - head - z0 - sill) * 0.8), a = cx - r, b = cx + r;
    const zb = z0 + sill, zt = z1 - head, zs = zt - rh;
    const pt = (k, e = 0) => { const t = PI - (k / n) * PI; return [cx + Math.cos(t) * (r + e), zs + Math.sin(t) * (rh + e)]; };
    const arcOf = (e = 0) => Array.from({ length: n + 1 }, (_, k) => pt(k, e));
    const e = ring ? Math.max(0, Math.min(rw, head - 0.05, (x1 - x0 - w) / 2)) : 0;
    const inner = arcOf(), outer = e > 0 ? arcOf(e) : inner, lid = (A) => A.map(([x]) => [x, z1]);
    use(m);
    F.front(x0, x1, y, z0, zb);
    F.front(x0, a - e, y, zb, z1); F.front(b + e, x1, y, zb, z1);
    web(F, y, outer, lid(outer));
    if (e > 0) {
      use(ring);
      web(F, y, [[a, zb], ...inner, [b, zb]], [[a - e, zb], ...outer, [b + e, zb]]);
    }
    if (deep > 0) {
      use(m);
      // The soffit of the arch, smooth along its curve.
      const i0 = B.count;
      for (let k = 0; k <= n; k++) {
        const [x, zz] = inner[k], t = PI - (k / n) * PI, N = F.H(-Math.cos(t), 0, -Math.sin(t));
        B.vert(F.P(x, y, zz), N, (k / n) * r * 3, 0, 0.95); B.vert(F.P(x, y + deep, zz), N, (k / n) * r * 3, deep, 0.6);
        if (k) { const q = i0 + k * 2; B.quadI(q - 2, q - 1, q + 1, q); }
      }
      const sh = { ao: [0.95, 0.6, 0.6, 0.95] };
      F.flank(a, 1, y, y + deep, zb, zs, sh); F.flank(b, -1, y, y + deep, zb, zs, sh);
      if (sill > 0) F.top(a, b, y, y + deep, zb, { ao: [0.95, 0.95, 0.6, 0.6] });
    }
    if (key && e > 0) {
      use(ring);
      const kw = Math.max(0.35, r * 0.17);
      F.slab([[cx - kw * 0.7, zt - 0.1], [cx + kw * 0.7, zt - 0.1], [cx + kw, zt + e + 0.15], [cx - kw, zt + e + 0.15]], y - 0.5, y);
    }
    if (impost && e > 0) {
      use(ring);
      for (const [i0, i1] of [[a - e - 0.15, a + 0.12], [b - 0.12, b + e + 0.15]]) F.box(i0, i1, y - 0.5, y + Math.min(deep, 0.5), zs - 0.45, zs, { top: false });
    }
    const yb = y + deep;
    if (through) {
      use(m);
      F.rear(x0, x1, yb, z0, zb); F.rear(x0, a, yb, zb, z1); F.rear(b, x1, yb, zb, z1);
      web(F, yb, inner, lid(inner), 1);
    } else if (back) back({ F, a, b, zb, zs, zt, yb, cx, r, rh, inner });
    else if (glass >= 0) {
      S.pane(F, glass)(a, b, yb, zb, zt);
      if (bars) {
        use(IRON);
        const yy = yb - 0.3;
        F.front(a, b, yy, zs - 0.12, zs + 0.12);
        F.front(cx - 0.08, cx + 0.08, yy, zb, zs - 0.12);
        for (const f of [0.25, 0.75]) { const p = pt(f * n); F.bar([cx, yy + 0.1, zs], [p[0], yy + 0.1, p[1]], 0.07, 3); }
      }
    } else {
      use(fill || DARK);
      B.poly([[a, zb], [b, zb], ...[...inner].reverse()].map(([x, z]) => F.P(x, yb, z)), F.H(0, -1), 0.9);
      if (bell) {
        // A bronze bell hung in the belfry.
        const s = Math.min(r * 0.62, (zt - zb) * 0.24), c = F.P(cx, y + deep * 0.5, zs - s * 1.1);
        use(GOLD); lathe(c, [[s, 0], [s * 0.62, s * 0.6], [s * 0.5, s * 1.3], [0.05, s * 1.7]], 6, { a0: F.yaw + PI * 0.4, a1: F.yaw + PI * 1.6 });
        use(IRON); F.front(a, b, y + deep * 0.5, c[2] + s * 1.6, c[2] + s * 2.0 + 0.1);
      }
    }
    return { a, b, zb, zs, zt, yb };
  }
  // A run of arches along the bowl, each bay on its chord.
  function arcade(t0, t1, d, z0, z1, { bay = 6.5, pick, ...o } = {}) {
    return bays(t0, t1, d, bay).map((b, i) => {
      const m = (b.a + b.b) / 2, pa = at(b.a, d), pb = at(b.b, d), w = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
      const F = T.frame(lerp(pa, pb, 0.5), normalAt(m));
      return { F, w, b, ...archBay(F, -w / 2, w / 2, 0, z0, z1, { ...o, ...(pick ? pick(i, b) : {}) }) };
    });
  }

  function pilaster(F, x, y, z0, z1, w = 1.4, { out = 0.6, m = DRESS } = {}) {
    use(m);
    const h = w / 2, e = 0.2, f = Math.min(1, (z1 - z0) / 6);
    F.box(x - h - e, x + h + e, y - out - e, y, z0, z0 + f, { bot: false });
    F.box(x - h, x + h, y - out, y, z0 + f, z1 - 0.9 * f, { bot: false, top: false, ao: [0.85, 1] });
    F.box(x - h - e, x + h + e, y - out - e, y, z1 - 0.9 * f, z1, { top: false });
  }
  // Alternating long and short quoins up a corner.
  function quoins(F, x, s, y, z0, z1) {
    use(DRESS);
    const n = Math.max(2, Math.round((z1 - z0) / 1.9)), h = (z1 - z0) / n;
    for (let i = 0; i < n; i++) {
      const w = i % 2 ? 0.8 : 1.35;
      F.box(x + s * 0.5, x - s * w, y - 0.5, y + (i % 2 ? 1.0 : 0.6), z0 + i * h + 0.12, z0 + (i + 1) * h - 0.12, { top: false });
    }
  }

  // ---- Ornament ----
  function urn(p, s = 1, m = DRESS) {
    use(m);
    lathe(p, [[0.55, 0], [0.28, 0.9], [0.68, 1.6], [0.35, 2.3], [0.02, 2.9]].map(([r, z]) => [r * s, z * s]), 6);
  }
  function finial(p, s = 1, m = GILT) {
    use(m);
    lathe(p, [[0.4, 0], [0.2, 0.5], [0.58, 1.2], [0.15, 1.9], [0.02, 4]].map(([r, z]) => [r * s, z * s]), 5);
  }
  // A ribbed dome `h` tall under a lantern `lh` tall. `face` is the
  // bearing it is seen from; ribs go only on that side.
  function dome(p, r, { h = r, lh = r * 0.6, m = ROOF, ribs = 8, n = 16, full = 1, face = 0 } = {}) {
    use(m);
    const prof = [];
    for (let i = 0; i <= 5; i++) { const t = (i / 5) * PI * 0.44; prof.push([r * Math.cos(t) ** full, (h * Math.sin(t)) / Math.sin(PI * 0.44)]); }
    lathe(p, prof, n);
    use(GILT);
    for (let k = 0; k < ribs; k++) {
      const a = face + mix(-1.9, 1.9, k / (ribs - 1));
      B.tube(prof.map(([rr, z]) => [p[0] + Math.cos(a) * (rr + 0.1), p[1] + Math.sin(a) * (rr + 0.1), p[2] + z + 0.05]), Math.max(0.12, r * 0.035), 3);
    }
    const lr = r * 0.22, c = [p[0], p[1], p[2] + h - 0.1];
    use(GLOW); lathe(c, [[lr, 0], [lr, lh * 0.5]], 6);
    use(DRESS);
    for (let k = -2; k <= 2; k++) { const a = face + k * 0.8, x = c[0] + Math.cos(a) * lr * 1.2, y = c[1] + Math.sin(a) * lr * 1.2; B.bar([x, y, c[2]], [x, y, c[2] + lh * 0.5], lr * 0.16, 3); }
    use(m); lathe(c, [[lr * 1.45, lh * 0.5], [lr * 0.9, lh * 0.8], [0.05, lh + 0.1]], 6);
    return p[2] + h + lh;
  }
  // A roof over a rectangle, drawn in toward a smaller one. rings: [[inset 0..1, up], ...]
  function roofed(F, x0, x1, y0, y1, z, rings, m = ROOF) {
    use(m);
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, hw = (x1 - x0) / 2, hd = (y1 - y0) / 2;
    const rect = (f) => { const w = Math.max(0.05, hw * (1 - f)), d = Math.max(0.05, hd * (1 - f)); return [[cx - w, cy - d], [cx + w, cy - d], [cx + w, cy + d], [cx - w, cy + d]]; };
    const H = [[0, -1, 1], [1, 0, 1], [0, 1, 1], [-1, 0, 1]];
    for (let j = 0; j + 1 < rings.length; j++) {
      const lo = rect(rings[j][0]), hi = rect(rings[j + 1][0]), za = z + rings[j][1], zb = z + rings[j + 1][1];
      for (let i = 0; i < 4; i++) {
        const q = (i + 1) % 4, w = Math.hypot(lo[q][0] - lo[i][0], lo[q][1] - lo[i][1]);
        F.quad([...lo[i], za], [...lo[q], za], [...hi[q], zb], [...hi[i], zb], H[i], { uv: [0, rings[j][1], w, rings[j + 1][1] + 0.5] });
      }
    }
    const [f, h] = rings[rings.length - 1], r = rect(f);
    if (f < 0.99) F.top(r[0][0], r[1][0], r[0][1], r[2][1], z + h);
    return z + h;
  }
  // A frame on each face of an n-sided drum about c, x across the face.
  function drumFaces(c, r, n, a0 = 0) {
    const w = 2 * r * Math.sin(PI / n), ap = r * Math.cos(PI / n);
    return Array.from({ length: n }, (_, i) => {
      const a = a0 + ((i + 0.5) / n) * 2 * PI;
      return { F: T.frame([c[0] + Math.cos(a) * ap, c[1] + Math.sin(a) * ap, 0], a + PI), w, a: a0 + (i / n) * 2 * PI };
    });
  }

  // A clock dial built in one plane, its hands standing clear.
  function clock(F, cx, y, cz, R) {
    const P3 = (r, a, o = 0) => F.P(cx + Math.sin(a) * r + Math.cos(a) * o, y, cz + Math.cos(a) * r - Math.sin(a) * o), H = F.H(0, -1);
    const FACE = [[0.8, 0.74, 0.6], K.paint, { glow: 0.6 }], INK = [[0.02, 0.02, 0.02], K.paint];
    rings(F, cx, y, cz, [R, R * 0.9, R * 0.86], [GILT, INK], 24);
    use(FACE); B.poly(Array.from({ length: 24 }, (_, i) => P3(R * 0.86, (i / 24) * 2 * PI)), H);
    use(INK);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * 2 * PI, w = R * (i % 3 ? 0.035 : 0.06), q = (r, o) => { const p = P3(r, a, o); return [p[0] + H[0] * 0.2, p[1] + H[1] * 0.2, p[2]]; };
      B.face(q(R * 0.64, -w), q(R * 0.64, w), q(R * 0.82, w), q(R * 0.82, -w), H);
    }
    const hand = (a, len, w, yy) => {
      const d = [Math.sin(a), Math.cos(a)], s = [d[1], -d[0]];
      const q = (l, o) => F.P(cx + d[0] * l + s[0] * o, yy, cz + d[1] * l + s[1] * o);
      B.poly([q(-R * 0.15, -w), q(len * 0.8, -w), q(len, 0), q(len * 0.8, w), q(-R * 0.15, w)], H);
    };
    hand(-PI / 3, R * 0.5, R * 0.07, y - 0.4);
    hand(PI / 3, R * 0.76, R * 0.055, y - 0.6);
  }
  function roundel(F, cx, y, cz, R) {
    const N = 32, P3 = (r, a) => F.P(cx + Math.sin(a) * r, y, cz + Math.cos(a) * r), H = F.H(0, -1);
    rings(F, cx, y, cz, [R, R * 0.88, R * 0.78], [GILT, TEAM2], 32);
    const PALE = [[0.8, 0.74, 0.6], K.paint, { glow: 0.3 }];
    const rr = (j) => (j % 4 === 0 ? R * 0.74 : j % 2 === 0 ? R * 0.5 : R * 0.24), an = (j) => (j / N) * 2 * PI;
    const c = P3(0, 0);
    for (const [m, odd] of [[PALE, 0], [GOLD, 1]]) {
      use(m);
      const i0 = B.vert(c, H, 0, 0, 1);
      for (let i = odd; i < N; i += 2) { const k = B.vert(P3(rr(i), an(i)), H, 0, 1, 1); B.vert(P3(rr(i + 1), an(i + 1)), H, 1, 1, 1); B.tri(i0, k + 1, k); }
    }
    use(TEAM);
    const i0 = B.count;
    for (let i = 0; i <= N; i++) {
      B.vert(P3(R * 0.78, an(i)), H, 0, 0, 1); B.vert(P3(rr(i), an(i)), H, 0, 1, 1);
      if (i) { const k = i0 + i * 2; B.quadI(k - 2, k - 1, k + 1, k); }
    }
  }
  // A panel with a round recess holding `inner`.
  function oculus(F, x0, x1, z0, z1, y, cx, cz, R, inner, { m = WALL, deep = 0.6, ring = DRESS, n: N = 20 } = {}) {
    const H = F.H(0, -1), ang = (i) => (i / N) * 2 * PI;
    const c = (r, a, yy = y) => F.P(cx + Math.cos(a) * r, yy, cz + Math.sin(a) * r);
    const edge = (a) => {
      const dx = Math.cos(a), dz = Math.sin(a);
      const tx = dx > 1e-6 ? (x1 - cx) / dx : dx < -1e-6 ? (x0 - cx) / dx : 1e9, tz = dz > 1e-6 ? (z1 - cz) / dz : dz < -1e-6 ? (z0 - cz) / dz : 1e9;
      const t = Math.min(tx, tz);
      return F.P(cx + dx * t, y, cz + dz * t);
    };
    const corners = [[x1, z1], [x0, z1], [x0, z0], [x1, z0]].map(([x, z]) => ({ a: (Math.atan2(z - cz, x - cx) + 2 * PI) % (2 * PI), p: F.P(x, y, z) }));
    const R2 = R * 1.15, V = (p, o = 1) => B.vert(p, H, p[0] + p[1], p[2], o);
    use(m);
    for (let i = 0; i < N; i++) {
      const a = ang(i), b = ang(i + 1);
      const pts = [c(R2, a), edge(a), ...corners.filter((q) => q.a > a && q.a < b).map((q) => q.p), edge(b), c(R2, b)].map((p) => V(p));
      for (let k = 1; k + 1 < pts.length; k++) B.tri(pts[0], pts[k], pts[k + 1]);
    }
    rings(F, cx, y, cz, [R2, R], [ring], N);
    const i0 = B.count;
    for (let i = 0; i <= N; i++) {
      const a = ang(i), n = F.H(-Math.cos(a), 0, -Math.sin(a));
      B.vert(c(R, a), n, i, 0, 0.8); B.vert(c(R, a, y + deep), n, i, deep, 0.6);
      if (i) { const k = i0 + i * 2; B.quadI(k - 2, k, k + 1, k - 1); }
    }
    inner(F, cx, y + deep, cz, R);
  }

  // A pleated fan of bunting hung from z, in the team's colors.
  function swag(F, cx, y, z, R, n = 8) {
    rings(F, cx, y, z, [R, R * 0.62, R * 0.46, R * 0.22, 0.01], [CLOTH, CREAM, CLOTH2, GOLD], n, PI / 2, PI * 1.5, (i) => (i % 2 ? 0.78 : 1));
  }

  // A fanlight filling the head of an arch, its gilt spokes in one plane.
  function fanlight(F, o, m = NICHE, ray = GOLD, n = 8) {
    const { cx, zs, r, rh, yb } = o, H = F.H(0, -1), k = n / 2;
    const P3 = (f, u) => { const t = PI * u; return F.P(cx + Math.cos(t) * r * f, yb, zs + Math.sin(t) * rh * f); };
    const cut = (i) => [i / k + 0.12 / k, (i + 1) / k - 0.12 / k];
    use(m);
    for (let i = 0; i < k; i++) {
      const [u, v] = cut(i), w = (u + v) / 2;
      B.face(P3(0.32, u), P3(1, u), P3(1, w), P3(0.32, w), H); B.face(P3(0.32, w), P3(1, w), P3(1, v), P3(0.32, v), H);
    }
    use(ray);
    for (let i = 0; i <= k; i++) {
      const u = Math.max(0, i / k - 0.12 / k), v = Math.min(1, i / k + 0.12 / k);
      B.face(P3(0.32, u), P3(1, u), P3(1, v), P3(0.32, v), H);
    }
    B.poly(Array.from({ length: n + 1 }, (_, i) => P3(0.32, i / n)), H);
  }
  // The back of an arch: a card `w` by `h` set in `m` under a fanlight.
  const setIn = (F, w, h, fill, { m = NICHE, ray = GOLD, n = 10 } = {}) => (o) => {
    const z0 = o.zs - h - Math.max(0, (o.zs - o.zb - h) / 2);
    use(m); F.opening(o.a, o.b, o.zb, o.zs, o.cx - w / 2, o.cx + w / 2, z0, z0 + h, o.yb, 0, fill);
    fanlight(F, o, m, ray, n);
  };

  // A carved leaf in relief from (x, z) along `ang`, ridged down its middle.
  function leaf(F, x, z, ang, L, W, y, lift = 0.5) {
    const dx = Math.cos(ang), dz = Math.sin(ang);
    const q = (u, o, l) => F.P(x + dx * u * L - dz * o * W, y - l, z + dz * u * L + dx * o * W);
    const H = F.H(0, -1), mid = q(0.45, 0, lift), p0 = q(0, 0, 0), p1 = q(1, 0, 0.15);
    B.face(p0, q(0.45, 1, 0.1), p1, mid, H); B.face(p0, mid, p1, q(0.45, -1, 0.1), H, { ao: 0.8 });
  }
  // A rosette in relief.
  function rosette(F, x, z, R, y) {
    for (let i = 0; i < 6; i++) leaf(F, x, z, (i / 6) * 2 * PI, R, R * 0.36, y, R * 0.4);
  }

  // A triangular pediment springing at z. `sill` lifts it on a plain
  // course, so the cornice below hides none of its field from the turf.
  function pediment(F, cx, half, y, z, h, { deep = 6, k = 1, m = DRESS, field = FIELD, emblem = roundel, roof = ROOF, urns = true, sill = 1.4 * k } = {}) {
    if (sill > 0) {
      use(m); F.box(cx - half, cx + half, y, y + deep, z, z + sill, { bot: false, rear: true });
      z += sill;
    }
    const th = 1.3 * k, out = 0.9 * k, slope = h / half, lift = th * 0.3, top = z + h + lift, yf = y + 0.7;
    for (const s of [-1, 1]) {
      const xo = cx + s * (half + out), zo = z - out * slope + lift;
      use(m);
      // Two fascias on the raking cornice.
      F.quad([xo, y - out * 0.5, zo], [cx, y - out * 0.5, top], [cx, y - out * 0.5, top + th * 0.4], [xo, y - out * 0.5, zo + th * 0.4], [0, -1], { ao: 0.85 });
      F.quad([xo, y - out, zo + th * 0.4], [cx, y - out, top + th * 0.4], [cx, y - out * 0.5, top + th * 0.4], [xo, y - out * 0.5, zo + th * 0.4], [0, 0, -1], { ao: 0.65 });
      F.quad([xo, y - out, zo + th * 0.4], [cx, y - out, top + th * 0.4], [cx, y - out, top + th], [xo, y - out, zo + th], [0, -1]);
      F.quad([xo, y - out * 0.5, zo], [cx, y - out * 0.5, top], [cx, yf, top], [xo, yf, zo], [0, 0, -1], { ao: [0.8, 0.8, 0.55, 0.55] });
      F.flank(xo, s, y - out, y + deep, zo, zo + th);
      B.poly([F.P(cx, y + deep, z), F.P(xo, y + deep, zo), F.P(xo, y + deep, zo + th), F.P(cx, y + deep, top + th)], F.H(0, 1));
      use(roof);
      F.quad([xo, y - out, zo + th], [cx, y - out, top + th], [cx, y + deep, top + th], [xo, y + deep, zo + th], [s * slope, 0, 1], { uv: [0, 0, Math.hypot(half, h), deep] });
    }
    const zAt = (x) => top - Math.abs(x - cx) * slope, xw = (top - z) / slope, H = F.H(0, -1);
    use(field);
    if (emblem) {
      // The largest square that fits under the apex.
      const q = Math.min(h * 0.42, (top - z) / (2 + slope));
      oculus(F, cx - q, cx + q, z, z + 2 * q, yf, cx, z + q, q / 1.2, emblem, { m: field, deep: 0.5 });
      use(field);
      for (const s of [-1, 1]) B.poly([F.P(cx + s * q, yf, z), F.P(cx + s * xw, yf, z), F.P(cx + s * q, yf, zAt(cx + s * q))], H, 0.85);
      B.poly([F.P(cx - q, yf, z + 2 * q), F.P(cx + q, yf, z + 2 * q), F.P(cx + q, yf, zAt(cx + q)), F.P(cx, yf, top), F.P(cx - q, yf, zAt(cx - q))], H, 0.8);
      // A laurel bough running out from the emblem on either side.
      use(CARVED);
      for (const s of [-1, 1]) {
        const x0 = q * 1.15 + 1.2 * k, x1 = xw * 0.8, room = (x) => zAt(cx + x) - z;
        const zr = (x) => { const u = (x - x0) / (x1 - x0); return z + room(x) * 0.42 - Math.sin(u * PI) * room(x) * 0.1; };
        rosette(F, cx + s * (x0 + 0.3 * k), zr(x0), Math.min(1.5 * k, room(x0) * 0.26), yf - 0.1);
        let x = x0 + 1.2 * k;
        while (x < x1) {
          const L = Math.min(room(x) * 0.52, 3.8 * k);
          if (L < 0.9 * k) break;
          const dir = Math.atan2(zr(x + 1) - zr(x), 1);
          for (const o of [-1, 1]) {
            const a = dir + o * 0.55;
            leaf(F, cx + s * x, zr(x), s > 0 ? a : PI - a, L, L * 0.22, yf - 0.05, 0.6 * k + 0.1);
          }
          x += L * 0.72;
        }
        leaf(F, cx + s * x, zr(x), s > 0 ? -0.1 : PI + 0.1, 1.4 * k, 0.35 * k, yf - 0.05, 0.5);
        const stem = Array.from({ length: 5 }, (_, i) => { const u = mix(x0, x + 0.3, i / 4); return F.P(cx + s * u, yf - 0.3, zr(u)); });
        B.tube(stem, (u) => (0.24 - 0.14 * u) * k, 3);
      }
    } else B.poly([F.P(cx - xw, yf, z), F.P(cx + xw, yf, z), F.P(cx, yf, top)], H, 0.85);
    if (urns) {
      for (const s of [-1, 1]) {
        const x = cx + s * (half - 1.4 * k), zz = zAt(x) + th;
        use(m); F.box(x - 0.9 * k, x + 0.9 * k, y - 0.4, y + 1.4 * k, zz - 1.2 * k, zz + 1.0 * k, { bot: false, rear: true });
        urn(F.P(x, y + 0.5 * k, zz + 1.0 * k), 1.15 * k);
      }
      use(m); F.box(cx - 1.1 * k, cx + 1.1 * k, y - 0.4, y + 1.8 * k, top, top + th + 1 * k, { bot: false, rear: true });
    }
    return top + th + (urns ? 1 * k : 0);
  }

  // A long streamer on a gilt-tipped pole. Poles stop under the height limit.
  function pennant(p, { pole = 7, len = 8, tall = 2.2, k = 0 } = {}) {
    pole = Math.min(pole, 84.4 - p[2]);
    use(IRON); B.bar([p[0], p[1], p[2] - 0.5], [p[0], p[1], p[2] + pole], 0.14, 4, 0.1);
    use(GILT); lathe([p[0], p[1], p[2] + pole - 0.05], [[0.05, 0], [0.3, 0.25], [0.05, 0.5]], 4);
    S.flags.push({ at: [p[0], p[1], p[2] + pole - 0.2], len, tall, color: k % 2 ? SECOND : LEAD, trim: k % 2 ? LEAD : SECOND, kind: "flag" });
  }
  const flag = (p, pole = 7, len = 4.2) => S.flag(p, { pole, len, tall: len * 0.6 });

  // ---- Pavilions ----
  // The roof of a pavilion, `H` tall in all.
  function crownOf(F, half, deep, z, crown, H, k = 1) {
    const cy = deep / 2;
    if (crown === "dome") {
      const r = Math.min(half, deep / 2) * 0.92, za = z + Math.min(1.2, H * 0.08);
      use(WALL); F.box(-half + 0.2, half - 0.2, 0.2, deep - 0.2, z, za, { bot: false, rear: true });
      for (const sx of [-1, 1]) urn(F.P(sx * (half - 0.9), 0.9, za), 1.1 * k);
      const c = F.P(0, cy, za), dh = Math.min(H * 0.27, r * 0.7), n = 12, a0 = F.yaw + PI - PI / n;
      use(DRESS); lathe(c, [[r * 1.08, 0], [r * 1.08, dh * 0.16], [r * 0.97, dh * 0.2]], n, { a0, a1: a0 + 2 * PI });
      drumFaces(c, r, n, a0).forEach((q, i) => {
        const z0 = za + dh * 0.16, z1 = za + dh, seen = i < 4 || i > 8;
        use(WALL);
        if (!seen) { q.F.front(-q.w / 2, q.w / 2, 0, z0, z1); return; }
        q.F.opening(-q.w / 2, q.w / 2, z0, z1, -q.w * 0.28, q.w * 0.28, z0 + dh * 0.14, z1 - dh * 0.12, 0, 0.4, S.solid(q.F, LANTERN));
        use(DRESS);
        const x = c[0] + Math.cos(q.a) * (r + 0.15), y = c[1] + Math.sin(q.a) * (r + 0.15);
        B.bar([x, y, z0], [x, y, z1], r * 0.07, 4);
      });
      use(DRESS); lathe(c, [[r * 0.97, dh], [r * 1.1, dh * 1.06], [r * 1.1, dh * 1.18], [r * 0.98, dh * 1.22]], n, { a0, a1: a0 + 2 * PI });
      const rest = z + H - (za + dh * 1.2);
      return dome([c[0], c[1], za + dh * 1.2], r * 0.98, { h: rest * 0.78, lh: rest * 0.22, face: F.yaw + PI });
    }
    if (crown === "spire") {
      // A bell-cast spire with gilt hips and a dormer on its front.
      const o = 0.9 * k;
      const rings = [[0, 0], [0.12, H * 0.07], [0.24, H * 0.2], [0.34, H * 0.38], [0.62, H * 0.66], [1, H]];
      const t = roofed(F, -half - o, half + o, -o, deep + o, z, rings);
      use(GILT);
      for (const [sx, sy] of [[-1, -1], [1, -1]]) B.tube(rings.map(([f, up]) => F.P(sx * (half + o) * (1 - f), cy + sy * (cy + o) * (1 - f), z + up)), 0.15, 3);
      const lw = Math.min(half * 0.34, H * 0.2), ly = -0.2, lh = H * 0.36;
      use(DRESS); F.box(-lw, lw, ly, cy, z, z + lh, { front: false, bot: false, top: false });
      oculus(F, -lw, lw, z, z + lh, ly, 0, z + lh * 0.55, Math.min(lw, lh / 2) * 0.62, (G, x, y, cz, R) => {
        use(LANTERN); B.poly(Array.from({ length: 12 }, (_, i) => G.P(x + Math.cos((i / 12) * 2 * PI) * R, y, cz + Math.sin((i / 12) * 2 * PI) * R)), G.H(0, -1));
        use(IRON); G.front(x - 0.1, x + 0.1, y - 0.3, cz - R, cz + R); G.front(x - R, x + R, y - 0.3, cz - 0.1, cz + 0.1);
      }, { m: WALL, deep: 0.5, n: 12 });
      pediment(F, 0, lw, ly, z + lh, lw * 0.9, { deep: cy - ly, k: 0.4, emblem: null, urns: false, sill: 0, field: DRESS });
      for (const sx of [-1, 1]) finial(F.P(sx * (half + 0.3), -0.3, z), 1.0 * k);
      return t - 0.8;
    }
    // Flat, with urns at the corners.
    for (const sx of [-1, 1]) urn(F.P(sx * (half - 0.8), 0.8, z), 1.0 * k);
    return z;
  }

  // The clock tower over a board. Its shaft rises from z0 through the
  // broken entablature and carries a tall crown up to zMax.
  function clockCrown(G, ah, deep, z0, zMax) {
    const zs = z0 + 0.6, sh = 10.4, zt = zs + sh, tip = 2.0;
    use(DRESS); G.box(-ah - 0.4, ah + 0.4, -0.4, deep, z0, zs, { rear: true });
    const R = Math.min(ah * 0.68, sh / 2 * 0.84);
    oculus(G, -ah, ah, zs, zt, 0, 0, zs + sh / 2, R, clock, { m: WALL, deep: 1.0 });
    for (const s of [-1, 1]) {
      use(BLIND); G.flank(s * ah, s, 0, deep, zs, zt, { uv: [0, 0, 12, 8] });
      pilaster(G, s * (ah - 0.75), 0, zs, zt, 1.2, { out: 0.7 });
    }
    use(WALL); G.rear(-ah, ah, deep, zs, zt);
    use(DRESS); G.box(-ah, ah, 0, deep, zt, zt + 0.7, { top: false, bot: false, rear: true });
    use(TEAM); G.box(-ah, ah, 0, deep, zt + 0.7, zt + 1.5, { top: false, bot: false, rear: true });
    const zc = cornice(G, -ah, ah, 0, zt + 1.5, 0.85, { back: deep });
    use(DRESS); G.rear(-ah - 1, ah + 1, deep, zt + 1.5, zc);
    const H = zMax - tip - zc, r = Math.min(ah, deep / 2) * 0.84;
    // A dome stands forward, so the cornice hides less of it from the turf.
    const cy = brick ? deep / 2 : r + 0.5;
    let top;
    if (brick) {
      // A steep spire with corner pinnacles and a lucarne on its front.
      const w = Math.min(ah, cy) - 1.0;
      const rings = [[0, 0], [0.12, H * 0.05], [0.24, H * 0.15], [0.36, H * 0.34], [0.66, H * 0.68], [1, H]];
      top = roofed(G, -w, w, cy - w, cy + w, zc, rings);
      use(GILT);
      for (const [sx, sy] of [[-1, -1], [1, -1]]) B.tube(rings.map(([f, up]) => G.P(sx * w * (1 - f), cy + sy * w * (1 - f), zc + up)), 0.2, 3);
      const e = w * 0.64 + 0.15;
      G.box(-e, e, cy - e, cy + e, zc + H * 0.34 - 0.25, zc + H * 0.34 + 0.25, { rear: true });
      for (const sx of [-1, 1]) for (const sy of [-1]) {
        const x = sx * (ah - 0.9), y = cy + sy * (cy - 0.9);
        use(DRESS); G.box(x - 0.8, x + 0.8, y - 0.8, y + 0.8, zc, zc + 2.6, { bot: false, rear: true });
        roofed(G, x - 0.95, x + 0.95, y - 0.95, y + 0.95, zc + 2.6, [[0, 0], [1, 4.2]]);
        finial(G.P(x, y, zc + 6.4), 0.4);
      }
      const lw = 1.7, ly = cy - w + 0.2, lh = H * 0.2;
      use(DRESS); G.box(-lw, lw, ly, cy, zc, zc + lh, { front: false, bot: false, top: false });
      archBay(G, -lw, lw, ly, zc, zc + lh, { w: 1.8, sill: 0.6, head: 0.6, deep: 0.6, m: WALL, fill: LANTERN, impost: false, rw: 0.4 });
      pediment(G, 0, lw, ly, zc + lh, 2.2, { deep: cy - ly, k: 0.4, emblem: null, urns: false, sill: 0, field: DRESS });
      top -= 0.7;
    } else {
      const c = G.P(0, cy, zc), dh = H * 0.25, n = 12, a0 = G.yaw + PI - PI / n;
      drumFaces(c, r, n, a0).forEach((f, i) => {
        if (i >= 4 && i <= 8) { use(WALL); f.F.front(-f.w / 2, f.w / 2, 0, zc, zc + dh); return; }
        archBay(f.F, -f.w / 2, f.w / 2, 0, zc, zc + dh, { w: f.w * 0.5, sill: 0.6, head: 0.6, deep: 0.4, n: 4, rw: 0.3, key: false, impost: false, glass: 0 });
        use(DRESS);
        const x = c[0] + Math.cos(f.a) * (r + 0.25), y = c[1] + Math.sin(f.a) * (r + 0.25);
        B.bar([x, y, zc], [x, y, zc + dh], 0.42, 4);
      });
      use(DRESS); lathe(c, [[r * 0.95, dh], [r * 1.14, dh + 0.35], [r * 1.14, dh + 0.9], [r * 0.98, dh + 1.1]], n, { a0, a1: a0 + 2 * PI });
      const rest = H - dh - 1.1;
      top = dome([c[0], c[1], zc + dh + 1.1], r * 0.98, { h: rest * 0.8, lh: rest * 0.2, full: 1.25, face: G.yaw + PI });
      for (const sx of [-1, 1]) for (const sy of [-1]) urn(G.P(sx * (ah - 0.5), deep / 2 + sy * (deep / 2 - 0.5), zc), 1.1);
    }
    finial(G.P(0, cy, top), (zMax - top) / 4);
  }

  // A square masonry pavilion, its front at y = 0. Returns its top.
  // A stage with `cols` carries free columns before it and breaks the
  // entablature forward over them.
  function pavilion(F, half, deep, z0, stages, { m = WALL, crown = "dome", H = half * 1.6, k = 1, frieze = TEAM, foot, rich = false } = {}) {
    let z = z0, fwd = 0;
    if (foot !== undefined && foot < z0) { use(WALL2); F.box(-half, half, 0, deep, foot, z0, { top: false, bot: false, rear: true }); }
    const flanks = [F.turn(-half, deep / 2, -PI / 2), F.turn(half, deep / 2, PI / 2)];
    stages.forEach((st, si) => {
      const z1 = z + st.h, mm = st.m || m, quoined = brick && st.kind !== "clock" && half > 6 && !st.cols && st.pil !== false;
      const face = (G, hw, front) => {
        const kind = front ? st.kind : st.side || st.kind;
        if (st.draw && front) st.draw(G, hw, z, z1);
        else if (kind === "arch" || kind === "belfry") {
          const n = front ? st.n || 1 : st.sn || 1, w = (2 * hw) / n, belfry = kind === "belfry";
          if (!front && !belfry) { use(BLIND); G.front(-hw, hw, 0, z, z1, { uv: [0, 0, 6 * Math.max(1, Math.round(hw / 3)), 8] }); return; }
          for (let i = 0; i < n; i++) {
            const x0 = -hw + i * w, fill = belfry ? DARK : st.fill;
            const wf = st.wf || (n > 1 ? 0.56 : 0.46), aw = quoined ? Math.min(w * wf, w - (front ? 3.6 : 3.2)) : w * wf;
            archBay(G, x0, x0 + w, 0, z, z1, { w: aw, sill: st.sill ?? 1.2, head: st.head ?? 1.8, deep: belfry ? 1.6 : 1.0, m: mm, n: front ? 8 : 4, key: front, impost: front, rw: 0.7 * k, glass: fill ? -1 : st.glass ?? 0, fill, bars: front && !fill, bell: belfry && front, rise: st.rise || 1 });
          }
        } else if (kind === "clock") {
          oculus(G, -hw, hw, z, z1, 0, 0, z + st.h / 2, Math.min(hw, st.h / 2) * (st.rs || 0.7), st.inner || clock, { m: st.cm || mm, deep: 0.8 });
        } else if (kind === "rustic") {
          // Banded rustication.
          const n = Math.max(2, Math.round(st.h / 1.5)), h = st.h / n;
          use(mm);
          for (let i = 0; i < n; i++) {
            const a = z + i * h;
            G.quad([-hw, 0, a], [hw, 0, a], [hw, -0.25, a + 0.3], [-hw, -0.25, a + 0.3], [0, -1, -1], { ao: 0.6 });
            G.front(-hw, hw, -0.25, a + 0.3, a + h - 0.2);
            G.quad([-hw, -0.25, a + h - 0.2], [hw, -0.25, a + h - 0.2], [hw, 0, a + h], [-hw, 0, a + h], [0, -1, 1]);
          }
        } else { use(mm); G.front(-hw, hw, 0, z, z1); }
      };
      face(F, half, true);
      for (const G of flanks) face(G, deep / 2, false);
      use(mm); F.rear(-half, half, deep, z, z1);
      if (st.cols) {
        fwd = 2.2;
        use(DRESS); F.box(-half, half, -fwd, 0, z - 1.2, z, {});
        for (const s of [-1, 1]) for (const o of st.cols) column(F.P(s * (half - o), -1.1, z), st.h, 0.62, { face: F.yaw + PI });
      } else if (st.pil !== false) for (const s of [-1, 1]) {
        if (quoined) quoins(F, s * half, s, 0, z, z1);
        else pilaster(F, s * (half - 0.75), 0, z, z1, 1.2 * Math.min(k, 1.2));
      }
      z = z1;
      if (si < stages.length - 1) z = course(F, -half, half, 0, z, 0.8, 0.6, { back: deep });
    });
    if (fwd) { use(CEIL); F.bot(-half, half, -fwd, 0, z); }
    use(DRESS); F.box(-half, half, -fwd, deep, z, z + 1.0 * k, { top: false, bot: false, rear: true });
    use(frieze); F.box(-half, half, -fwd, deep, z + 1.0 * k, z + 2.2 * k, { top: false, bot: false, rear: true });
    z += 2.2 * k;
    z = (rich ? richCornice : cornice)(F, -half, half, -fwd, z, k, { back: deep + fwd });
    use(DRESS); F.rear(-half - 1.2 * k, half + 1.2 * k, deep, z - 1.6 * k, z);
    return crownOf(fwd ? F.turn(0, -fwd, 0) : F, half, deep + fwd, z, crown, H, k);
  }

  // ---- Colonnade along the rim ----
  // `ends` closes free ends with a square pier.
  function colonnade(t0, t1, d, z0, { h = 10, bay = 5.4, r = 0.85, deep = 6, back = null, banners = 3, flags = 3, k = 1.15, arches = brick, foot = 0, base = 2.6, attic = 1.6, ends = [false, false], accent = 0 } = {}) {
    if (runAt(t0, t1, d) < 4) return null;
    const zs = z0 + base, zt = zs + h;
    use(WALL2); T.strip(t0, t1, d - 1.6, z0, d - 1.6, zs - 0.5, { v0: z0, v1: zs - 0.5, ao: [0.8, 1] });
    sweepMould(t0, t1, d - 1.6, zs - 0.5, [[0, 0], [0.3, 0.1], [0.3, 0.5]], { back: deep + 1.6, ends: false });
    let list;
    if (arches) {
      list = arcade(t0, t1, d - 0.8, zs, zt, { bay: bay * 1.5, sill: 1.0, head: 1.5, rise: 1, deep: 1.6, n: 6, rw: 0.7, through: true, m: WALL, impost: false });
      list.forEach((q, i) => {
        if (back && accent && i % accent === 0) { use(back); q.F.front(q.a, q.b, 1.6, q.zb, q.zt); }
        else if (banners && i % banners === 1) S.banner(q.F, 0, 0.8, q.zt - 1.0, Math.min(h - 2.6, (q.b - q.a) * 1.6), i);
      });
      for (const [t, dir] of [[t0, -1], [t1, 1]]) { use(WALL); T.sideBox(t, dir, d - 0.8, d + 0.8, zs, zt); }
    } else {
      list = bays(t0, t1, d, bay);
      const ts = [...list.map((q) => q.a), t1];
      ts.forEach((t, i) => {
        const g = grow(t + (i ? -0.01 : 0.01), d), tt = i === 0 ? t + 1.2 / g : i === ts.length - 1 ? t - 1.2 / g : t;
        column(at(tt, d, zs), h, r, { face: normalAt(tt) + PI });
      });
      list.forEach((q, i) => { if (banners && i % banners === 1) S.banner(T.frameAt((q.a + q.b) / 2, d + 0.3), 0, 0, zt - 0.6, Math.min(7.5, h - 2.4, q.w * 1.5), (i / banners) | 0, 0.6); });
      S.arcRail(t0, t1, d, zs, 1.2, 0, 0);
    }
    const f = d - 1.1, ah = 1.0 * k, fh = 1.2 * k;
    use(CEIL); T.strip(t0, t1, d + deep, zt, f, zt, { v0: 0, v1: deep, ao: [0.8, 1] });
    use(DRESS); T.strip(t0, t1, f, zt, f, zt + ah, { v0: zt, v1: zt + ah });
    T.strip(t0, t1, f, zt + ah, f - 0.15, zt + ah + 0.15);
    use(TEAM); T.strip(t0, t1, f - 0.15, zt + ah + 0.15, f - 0.15, zt + ah + fh, { v0: 0, v1: fh });
    use(DRESS);
    for (const q of bays(t0, t1, f, bay)) {
      const w = 0.5 / grow((q.a + q.b) / 2, f);
      T.block(q.a, q.a + w * 2, f - 0.65, f - 0.15, zt + ah + 0.15, zt + ah + fh, { top: false, bot: true });
    }
    const zc = sweepMould(t0, t1, f - 0.15, zt + ah + fh, corniceProf(k), { back: deep + 1.25 });
    const za = zc + attic * k;
    use(WALL); T.strip(t0, t1, f + 0.4, zc, f + 0.4, za - 0.4, { v0: zc, v1: za });
    use(DRESS); T.strip(t0, t1, f + 0.4, za - 0.4, f + 0.2, za - 0.3); T.strip(t0, t1, f + 0.2, za - 0.3, f + 0.2, za); T.strip(t0, t1, f + 0.2, za, f + 1.4, za);
    T.strip(t0, t1, f + 1.4, za, f + 1.4, zc);
    use(P.clad); T.rear(t0, t1, d + deep, zt, zc); T.rear(t0, t1, d + deep, foot, zs);
    if (back && !accent) { use(back); T.wall(t0, t1, d + deep, zs, zt, { ao: [0.7, 0.9] }); use(P.clad); T.rear(t0, t1, d + deep, zs, zt); }
    else S.arcRail(t0, t1, d + deep - 0.3, zs, 1.2, 0, 0);
    [[t0, -1], [t1, 1]].forEach(([t, dir], i) => {
      use(WALL); T.sideBox(t, dir, d - 1.6, d + deep, foot, zs);
      use(DRESS); T.sideBox(t, dir, f, d + deep, zt, zc); T.sideBox(t, dir, f + 0.4, f + 1.4, zc, za);
      if (ends[i]) {
        // A pier that finishes the run, rising above the attic.
        const g = grow(t - dir * 0.1, d), F = T.frameAt(t - (dir * 1.0) / g, d - 2.6);
        use(WALL); F.box(-1.6, 1.6, 0, deep + 3.2, foot, za + 1.2, { bot: false, top: false, rear: true });
        pilaster(F, 0, 0, zs, zt, 1.6);
        const top = cornice(F, -1.6, 1.6, 0, za + 1.2, 0.6, { back: deep + 3.2 });
        use(DRESS); F.rear(-2.3, 2.3, deep + 3.2, za + 1.2, top);
        urn(F.P(0, 1.4, top), 1.3);
      }
    });
    if (flags) bays(t0, t1, d, bay * flags).forEach((q, i) => {
      const p = at((q.a + q.b) / 2, f + 0.8, za);
      if (i % 2) urn(p, 1.1); else flag(p, 6.5, 4);
    });
    return { zs, zt, top: za, zc };
  }
  const rimHeight = ({ h = 10, k = 1.15, base = 2.6, attic = 1.6 } = {}) => base + h + (2.2 + 1.6 + attic) * k;

  // ---- Lattice light tower ----
  function lightTower(i, p, foot, { w = 15, h = 6.6 } = {}) {
    const F = S.mainBank(i, p, { w, h, body: IRON });
    const z = p[2], zb = z - h / 2 - 1.3, yc = 2.6, H = zb - foot, r0 = 3.6, r1 = 1.5;
    const C = (k, u) => { const sx = k === 0 || k === 3 ? -1 : 1, sy = k < 2 ? -1 : 1, r = mix(r0, r1, u); return F.P(sx * r, yc + sy * r, foot + H * u); };
    use(LATTICE);
    const n = Math.max(3, Math.round(H / 4.5));
    for (let k = 0; k < 4; k++) {
      B.bar(C(k, 0), C(k, 1), 0.42, 4, 0.28);
      for (let j = 0; j < n; j++) {
        const u0 = j / n, u1 = (j + 1) / n, k2 = (k + 1) % 4;
        B.bar(C(k, u1), C(k2, u1), 0.18, 3);
        B.bar(C(k, u0), C(k2, u1), 0.16, 3); if (k !== 2) B.bar(C(k2, u0), C(k, u1), 0.16, 3);
      }
    }
    F.box(-w / 2 - 0.8, w / 2 + 0.8, -1.2, 4.4, zb, zb + 0.4, { rear: true });
    for (const s of [-1, 1]) {
      F.bar([s * 2.2, yc, zb - 7], [s * w * 0.48, 1.5, zb], 0.26, 4);
      F.bar([s * 1.9, yc, zb - 3.5], [s * w * 0.27, 1.5, zb], 0.2, 4);
      F.bar([s * w * 0.27, 1.5, zb - 3.4], [s * w * 0.27, 1.5, zb], 0.16, 4);
      F.beam([s * w * 0.3, 1.3, zb], [s * w * 0.3, 1.3, z + h / 2], 0.45);
      F.bar([s * w * 0.3, 3.8, zb], [s * w * 0.3, 1.3, z + h / 2 - 0.5], 0.16, 3);
    }
    S.rail(F.P(-w / 2 - 0.8, -1.1, zb + 0.4), F.P(w / 2 + 0.8, -1.1, zb + 0.4), 1.0, 0);
    use(IRON);
    F.box(-w / 2, w / 2, -0.7, 0.1, z - 0.12, z + 0.12);
    const zt = z + h / 2 + 0.2;
    F.box(-w / 2 - 0.4, w / 2 + 0.4, -0.3, 1.4, zt, zt + 0.5, { rear: true });
    use(TEAM); F.box(-w / 2 - 0.4, w / 2 + 0.4, -0.3, 1.4, zt + 0.5, zt + 1.2, { rear: true, bot: false });
    for (const s of [-1, 1]) finial(F.P(s * (w / 2), 0.5, zt + 1.2), 0.7);
    return F;
  }

  // ---- Lower bowl ----
  const L = tier({ rows: 29, z0: 2.9, rise: 0.47 });
  const TT = 7.8;
  [3, 7, 1, 5].forEach((leg, i) => S.tunnel(L, corner(leg, 45), { label: i % 2 ? SIGN.visitors : SIGN.home, style: "arch", body: BASE, ring: DRESS, trim: DRESS, top: TT }));
  // Between the tunnels of each end the stands break in two, with a
  // gallery wall across their middle.
  const reachE = from(corner(3, 45), NORTH) - 4.6;
  const A = tier({ rows: 12, z0: 2.9, rise: 0.34 });
  const G2 = tier({ d0: 15.4, z0: 12.8, rows: 12, rise: 0.27 });
  const zLow = G2.zEnd + G2.rise;
  const reachS = from(corner(1, 45), EAST) + 4.6;
  for (const c of [EAST, WEST]) {
    S.seating(L, c - reachS, c + reachS, { club: (s) => !s.curved && s.k > 1 && s.k < s.n - 2, portals: 2, w: 12.5, detail: 29, pitch: 0.57 });
    yield;
  }
  const z = L.zEnd + L.rise, cD = L.dEnd + 3.4;
  for (const c of [EAST, WEST]) walk(S, L, c - reachS, c + reachS, cD);
  // One word of a three-word ribbon, WA wide for each yard tall.
  const word = (i, j = 1) => signUV("ribbon", i, j / 3 + 0.02, (j + 1) / 3 - 0.02);
  const WA = 16 * (1 / 3 - 0.04);
  // A card set in a stretch of the bowl wall, the only face there.
  const inset = (t0, t1, d, z0, z1, h, asp, uv, e, m = NICHE) => {
    const W = runAt(t0, t1, d), f = Math.min(1, (h * asp) / W), mid = (t0 + t1) / 2, x0 = mid - ((t1 - t0) * f) / 2, x1 = mid + ((t1 - t0) * f) / 2, y0 = z0 + (z1 - z0 - h) / 2;
    use(m);
    T.strip(t0, t1, d, z0, d, y0); T.strip(t0, t1, d, y0 + h, d, z1);
    if (f < 0.999) { T.strip(t0, x0, d, y0, d, y0 + h); T.strip(x1, t1, d, y0, d, y0 + h); }
    S.arc(S.signs, x0, x1, d, y0, y0 + h, uv, e);
  };

  for (const c of [NORTH, SOUTH]) {
    const a = c - reachE, b = c + reachE;
    S.seating(A, a, b, { portals: 0, w: 11, detail: 12, pitch: 0.57 });
    S.seating(G2, a, b, { portals: 0, w: 14, detail: 0, pitch: 0.57, tint: (s) => (s.k % 2 ? P.seat2 : null) });
    const zA = A.zEnd + A.rise, dW = G2.d0 - 0.6, zW = G2.z0 + 0.1;
    use(P.floor); T.strip(a, b, A.dEnd, zA, dW, zA);
    // The gallery wall: plinth, a band of bays, cornice.
    const z0 = zA + 1.3, z1 = zW - 0.6, bh = z1 - z0;
    use(BASE); T.strip(a, b, dW, zA, dW, z0, { v0: zA, v1: z0, ao: [0.7, 1] });
    use(DRESS); T.strip(a, b, dW, z1, dW - 0.45, z1 + 0.15, { ao: [0.7, 0.9] });
    use(GOLD); T.strip(a, b, dW - 0.45, z1 + 0.15, dW - 0.45, z1 + 0.35);
    use(DRESS); T.strip(a, b, dW - 0.45, z1 + 0.35, dW - 0.45, zW); T.strip(a, b, dW - 0.45, zW, G2.d0, zW);
    T.strip(a, b, G2.d0, zW, G2.d0, G2.z0 - G2.rise * 0.6);
    S.arcRail(a, b, dW + 0.2, zW, 0.9, 0);
    const bay = (t0, t1) => { use(DRESS); T.strip(t0, t1, dW, z0, dW + 0.3, z0); T.strip(t0, t1, dW + 0.3, z1, dW, z1); return dW + 0.3; };
    const pier = (t0, t1) => { use(DRESS); T.block(t0, t1, dW - 0.4, dW + 0.3, zA, z1, { top: false }); };
    // Middle: the home side's name, large, between fans of bunting.
    const h0 = c - 15.67, h1 = c + 15.67, wh = bh - 0.5, wm = (wh * WA) / 2 + 0.3;
    pier(c - wm - 1.0, c - wm); pier(c + wm, c + wm + 1.0);
    inset(c - wm, c + wm, bay(c - wm, c + wm), z0, z1, wh, WA, word(0), S.ex(M.lit, 1.1), IRONP);
    // Arches of the gallery: lit windows or ivy.
    const arches = (p, q, w, k) => arcade(p, q, dW, z0, z1, { bay: w, head: 0.5, rise: 0.6, deep: 0.6, n: 8, rw: 0.45, key: false, impost: false, m: brick ? BRICK : WALL,
      pick: (i, s) => {
        if (k === "ivy") return { w: s.w * 0.74, fill: IVY };
        return { w: s.w * 0.74, back: (o) => { S.pane(o.F, 2)(o.a, o.b, o.yb, o.zb, o.zs); fanlight(o.F, o, NICHE, GOLD, 8); } };
      } });
    for (const [p, q] of [[h0, c - wm - 1.0], [c + wm + 1.0, h1]]) {
      const d = bay(p, q);
      use(brick ? IVY : NICHE); T.strip(p, q, d, z0, d, z1, { ao: [0.75, 1] });
      swag(T.frameAt((p + q) / 2, d - 0.55), 0, 0, z1 - 0.05, Math.min(bh - 0.3, (q - p) / 2 - 0.2), 10);
    }
    // Round the curves: an arcade, with a cheer in its middle bay.
    for (const [p, q] of [[a, h0], [h1, b]]) {
      const L3 = (q - p) / 3, u = p + L3 * 0.8, v = q - L3 * 0.8, e = 0.45 / grow(u, dW);
      arches(p, u, 7, brick ? "ivy" : "glass");
      arches(v, q, 7, brick ? "ivy" : "glass");
      pier(u, u + e); pier(v - e, v);
      const W = runAt(u + e, v - e, dW + 0.3) - 0.5;
      inset(u + e, v - e, bay(u + e, v - e), z0, z1, Math.min(bh - 0.8, W / WA), WA, word(8, (p < c ? 0 : 1) + (c === NORTH ? 0 : 1)), S.ex(M.lit, 1.0), IRONP);
    }
    // Cheeks closing the break against the side stands.
    for (const [t, dir] of [[a, -1], [b, 1]]) {
      const t2 = t - dir * 0.25, [x, y] = dir < 0 ? [t, t2] : [t2, t];
      const lim = (d) => 5 + 0.55 * d, Lz = (d) => L.z0 + ((d - L.d0) / L.run) * L.rise;
      const pts = [[A.dEnd, lim(A.dEnd)], [dW - 0.5, lim(dW - 0.5)], [G2.dEnd, Math.max(zLow, Lz(G2.dEnd)) + 1.0]];
      use(WALL);
      for (let i = 0; i < 2; i++) {
        const [da, za] = pts[i], [db, zb] = pts[i + 1];
        for (const [tt, dd] of [[t, dir], [t2, -dir]]) { use(WALL); T.side(tt, dd, [[da, zA - 1], [db, zA - 1], [db, zb], [da, za]]); }
        use(WALL2); T.strip(x, y, da, za, db, zb);
      }
      const zb = pts[2][1];
      use(WALL);
      for (const [tt, dd] of [[t, dir], [t2, -dir]]) T.sideBox(tt, dd, G2.dEnd, cD, zLow, zb);
      T.wall(x, y, A.dEnd, zA - 0.5, pts[0][1]); T.rear(x, y, cD, zLow, zb);
      use(DRESS); T.strip(x, y, G2.dEnd, zb, cD, zb);
    }
    use(P.floor); T.strip(a, b, G2.dEnd, zLow, 40, zLow, { v0: 0, v1: 14 });
    T.strip(a, b, 40, zLow, 62, zLow, { v0: 0, v1: 22, step: 30 });
    yield;
  }
  // Padded walls along the sidelines, ivy between piers behind the end zones.
  const capM = brick ? IRONP : DRESS;
  for (const c of [EAST, WEST]) S.fieldWall(L, ...sideSpan(c, 45), { cap: capM, railStyle: 0 });
  for (const c of [NORTH, SOUTH]) {
    const p = c - reachE, q = c + reachE, top = L.z0 + 0.2, padH = L.z0 - 0.3;
    use(DRESS);
    T.strip(p, q, 0, padH, 0, top - 0.08); T.strip(p, q, 0, top - 0.08, 0.08, top); T.strip(p, q, 0.08, top, 0.45, top); T.strip(p, q, 0.45, top, 0.45, L.z0);
    use(P.floor); T.strip(p, q, 0.45, L.z0, L.d0, L.z0);
    use(DRESS); T.sideBox(p, -1, 0, 0.45, 0, top); T.sideBox(q, 1, 0, 0.45, 0, top);
    S.arcRail(p, q, 0.25, top, 1.1, 0);
    const pw = (padH * aspect("pad")) / 2;
    S.arc(S.signs, c - pw, c + pw, 0, 0, padH, signUV("pad", 1), S.ex(M.print, 0.08));
    for (const [u, v] of [[p, c - pw], [c + pw, q]]) {
      const list = bays(u, v, 0, 8);
      for (const s of list) {
        const e = 0.4;
        use(BASE); T.wall(s.a, s.a + e, 0, 0, padH); T.wall(s.b - e, s.b, 0, 0, padH);
        use(DRESS); T.wall(s.a + e, s.b - e, 0, 0, 0.4, { ao: [0.8, 1] });
        use(IVY); T.wall(s.a + e, s.b - e, 0, 0.4, padH, { ao: [0.7, 1], u0: s.a });
      }
    }
  }

  // Keystones, imposts and a cornice on each tunnel.
  for (const h of L.holes) {
    if (h.r0 !== 0) continue;
    const c = (h.t0 + h.t1) / 2, F = T.frameAt(c, 0), H = TT - 3, dF = 3.4, W = Math.min(4.6 * grow(c, dF) - 0.4, 5.0);
    use(DRESS);
    F.slab([[-0.4, H - 0.15], [0.4, H - 0.15], [0.6, H + 0.75], [-0.6, H + 0.75]], dF - 0.8, dF);
    for (const s of [-1, 1]) {
      F.box(s * 2.95, s * 3.8, dF - 0.8, dF, H - 2.5, H - 2.0);
      F.box(s * (W - 0.8), s * (W + 0.1), dF - 1.0, dF - 0.4, 0, 1.0, { bot: false });
      F.box(s * (W - 0.8), s * (W + 0.1), dF - 1.0, dF - 0.4, TT - 1.0, TT - 0.3);
    }
    cornice(F, -W - 0.1, W + 0.1, dF - 0.6, TT + 0.1, 0.45, { back: 0.6 });
    // Lanterns on the cheek walls either side of the forecourt.
    for (const t of [h.t0 + 0.3, h.t1 - 0.3]) {
      const p = at(t, 0.9, L.z0 + 1.2);
      use(DRESS); lathe(p, [[0.42, 0], [0.42, 0.5], [0.2, 0.7]], 6);
      use(GLOW); lathe(p, [[0.22, 0.7], [0.32, 1.3]], 6);
      use(IRON); lathe(p, [[0.4, 1.3], [0.05, 1.7]], 6);
    }
  }

  yield;

  // ---- Club level ----
  const reach = 62;
  const sides = [[EAST, ...sideSpan(EAST, reach)], [WEST, ...sideSpan(WEST, reach)]];
  const gd = cD + 2.0;
  let clubTop = 0;
  for (const [, a, b] of sides) {
    const hA = 5.0;
    // Round the corners every third arch holds a fan of bunting or ivy.
    const list = arcade(a, b, cD, z, z + hA, {
      bay: 7, head: 0.8, rise: 0.55, deep: 1.4, n: 6, rw: 0.5, key: false, impost: false, m: BASE, glass: 2,
      pick: (i, q) => (q.curved ? (q.k % 3 === 1 ? { fill: brick ? IVY : NICHE, glass: -1, key: true } : {}) : i % 6 === 3 ? { fill: IVY, glass: -1 } : {}),
    });
    for (const q of list) {
      if (!q.b.curved) continue;
      if (q.b.k % 3 === 1 && !brick) swag(q.F, 0, 0.8, q.zs + 0.6, (q.b - q.a) / 2 - 0.2);
      // A pier with a gilt boss where bays meet.
      if (q.b.k % 3 === 0 && q.b.k) {
        const F = T.frameAt(q.b.a, cD);
        use(DRESS); F.box(-0.7, 0.7, -0.9, 0.3, z, z + hA - 0.6, { bot: false, top: false });
        F.box(-0.9, 0.9, -1.1, 0.3, z + hA - 0.6, z + hA, { top: false });
        rings(F, 0, -1.3, z + 3.0, [0.62, 0.4, 0.01], [GOLD, CLOTH], 10);
      }
    }
    const zA = sweepMould(a, b, cD, z + hA, [[0, 0], [0.5, 0.15], [0.5, 0.7]], { back: 2.0, ends: false });
    const top = S.suites(a, b, gd, zA, { floors: 2, fh: 3.9, lip: 1.6, slab: brick ? IRONP : DRESS, pier: IRON, ceil: CEIL, people: true, accent: TEAM, bay: 8, railStyle: 2 });
    bays(a, b, gd, 24).forEach((q, i, all) => {
      if (!i || q.curved !== all[i - 1].curved) return;
      const F = T.frameAt(q.a, gd - 2.2);
      use(WALL); F.box(-1.1, 1.1, 0, 2.2, zA + 0.8, top - 0.4, { bot: false, top: false });
      use(DRESS); F.box(-1.4, 1.4, -0.5, 2.2, top - 0.4, top + 0.6);
      F.box(-1.3, 1.3, -0.5, 2.2, zA, zA + 0.8, { bot: false });
    });
    for (const [t, dir] of [[a, -1], [b, 1]]) { use(WALL); T.sideBox(t, dir, cD, gd + 3.2, zLow, top); }
    use(BASE); T.strip(a, a + 3, cD, zLow, cD, z); T.strip(b - 3, b, cD, zLow, cD, z);
    clubTop = top;
    yield;
  }

  yield;

  // ---- Upper decks ----
  const meet = cD + 5.2;
  const decks = {};
  for (const [c, a, b] of sides) {
    use(P.floor); T.deck(a, b, gd, meet, clubTop);
    const east = c === EAST;
    const U = deckOver(clubTop, meet, { d0: 28, rows: east ? 20 : 18, rise: 0.62, clear: 0.8 });
    S.upperDeck(U, a, b, { meet, base: clubTop, lipM: DRESS, fascia: IRONP, cheek: WALL, soffit: brick ? WOODC : CEIL, backH: 0, portals: 3, portalRow: 7, flankM: WALL2, underM: LOUVRE, w: 16, railStyle: 0, ribbonO: { pick: (i) => [0, 3, 5, 7, 8, 0, 5, 1, 3, 8][i % 10] }, tint: (s) => (s.curved && s.k % 2 ? P.seat2 : null) });
    const dR = U.dEnd + 3;
    decks[east ? "e" : "w"] = { U, a, b, c, dR, d: dR + 1.6, zc: walk(S, U, a, b, dR) };
    yield;
  }

  // The rim of one side: colonnade broken by pedestals that carry the
  // light towers, and by whatever stands in the middle. It runs on past
  // the deck ends, behind the towers that flank the boards.
  function rim(dk, mid, opts, banks, more = []) {
    const { a, b, c, d, zc } = dk, pw = 5.2;
    const cuts = [[c - mid, c + mid], ...more];
    for (const i of banks) {
      const bk = bankAt(i, d + 3), t = c + from(bk.t, c), g = grow(t, d), hw = (pw + 0.4) / g;
      cuts.push([t - hw, t + hw, true]);
      const F = T.frameAt(t, d - 2.6);
      const top = pavilion(F, pw, 10.4, zc, [{ h: 6.5, kind: "arch", glass: 0, wf: 0.42, sill: 1.0, head: 1.4 }], { crown: "flat", k: 0.8, foot: 0 });
      // The bank stands over the pedestal, on its own bearing from midfield.
      lightTower(i, F.P(0, 2.6, Math.min(74, zc + 35)), top);
    }
    cuts.sort((p, q) => p[0] - q[0]);
    const ext = 16 / grow(a + 0.1, d);
    let t = a - ext, open0 = false;
    for (const [p, q, free] of cuts) { colonnade(t, p, d, zc, { ...opts, ends: [open0, !!free] }); t = q; open0 = !!free; }
    colonnade(t, b + ext, d, zc, { ...opts, ends: [open0, false] });
    // Masonry under the overhang of the rim past each deck end.
    use(WALL2);
    T.wall(a - ext, a, d - 1.6, zLow, zc); T.wall(b, b + ext, d - 1.6, zLow, zc);
    return rimHeight(opts);
  }

  yield;

  // ---- East: a glass press box held between masonry pylons ----
  {
    const dk = decks.e, { c, dR, d, zc } = dk, half = 23.5, pw = 7;
    const opts = { h: 10.5, bay: 5.4, r: 0.88, banners: brick ? 2 : 3, flags: 3, ...(brick ? { back: IVY, accent: 4 } : {}) };
    const H = rim(dk, half + pw * 2, opts, [1, 3]);
    for (const s of [-1, 1]) {
      const F = T.frameAt(c + s * (half + pw), d - 1.0);
      const top = pavilion(F, pw, 11, zc, [
        { h: 3, kind: "rustic", m: BASE, pil: false, side: "plain" },
        { h: 7.4, kind: "arch", n: 3, wf: 0.52, sill: 1.0, head: 1.4 },
        { h: H - 3 - 7.4 - 1.6 - 3.8 + 6.5, kind: "clock", inner: brick ? clock : roundel, side: "arch", rs: 0.78, cols: [0.9] },
      ], { crown: brick ? "spire" : "dome", k: 1, H: brick ? 12 : 11.5, foot: 0 });
      pennant(F.P(0, 4.4, top), { pole: 5.5, len: 7, k: s > 0 ? 1 : 0 });
    }
    const F = T.frameAt(c, dR);
    // The strip sits high enough on its base to clear the fans' heads.
    const back = 13, zs = zc + 1.5, zb = zs + 5.4;
    // Stone base with a live strip.
    use(WALL2); F.box(-half, half, 0, back, 0, zs + 1.8, { bot: false, top: false, rear: true });
    const lw = 22.4, lh = lw / 8;
    use(DRESS);
    F.opening(-half, half, zs + 1.8, zb, -lw / 2 - 0.3, lw / 2 + 0.3, zs + 2.0, zs + 2.6 + lh, 0, 0.3, (x0, x1, y, z0, z1) => {
      use(IRONP); F.opening(x0, x1, z0, z1, x0 + 0.3, x1 - 0.3, z0 + 0.3, z1 - 0.3, y, 0.15, S.board(F, "strip"));
    });
    use(WALL2); F.box(-half, half, 0, back, zs + 1.8, zb, { front: false, bot: false, top: false, rear: true });
    for (const s of [-1, 1]) {
      use(WALL); F.box(s * 13, s * 22, -0.5, 0, zs + 2.4, zs + 4.8, { front: false });
      const [x0, x1] = s > 0 ? [13, 22] : [-22, -13];
      F.opening(x0, x1, zs + 2.4, zs + 4.8, x0 + 0.5, x1 - 0.5, zs + 2.8, zs + 4.4, -0.5, 0.3, S.solid(F, IVY));
    }
    use(P.floor); F.top(-half, half, 0, back, zb);

    // A bowed glass floor from -w to w. `bow` pushes its middle forward.
    const bowY = (x, w, y, bow) => y - bow * (1 - (x / w) ** 2);
    function glassFloor(w, y, bow, z0, fh, { n = 10, lip = 1.0, kind = 0, fins = true, slab = IRONP, edge = 0.7 } = {}) {
      const xs = Array.from({ length: n + 1 }, (_, i) => mix(-w, w, i / n));
      const P2 = (x, o, zz) => F.P(x, bowY(x, w, y, bow) + o, zz);
      const zs = z0 + fh - edge, zt = z0 + fh;
      for (let i = 0; i < n; i++) {
        const x0 = xs[i], x1 = xs[i + 1], len = Math.hypot(x1 - x0, bowY(x1, w, y, bow) - bowY(x0, w, y, bow));
        S.glass.quad(P2(x0, 0, z0), P2(x1, 0, z0), P2(x1, 0, zs), P2(x0, 0, zs), [0, 0, len, zs - z0], [len, zs - z0, S.rnd() * 100, kind], [1, 0, 1, 0]);
        use(slab); B.face(P2(x0, -lip, zs), P2(x1, -lip, zs), P2(x1, -lip, zt), P2(x0, -lip, zt), F.H(0, -1));
        use(CEIL); B.face(P2(x0, -lip, zs), P2(x1, -lip, zs), P2(x1, 0, zs), P2(x0, 0, zs), DOWN);
        use(P.floor); B.face(P2(x0, -lip, zt), P2(x1, -lip, zt), F.P(x1, back, zt), F.P(x0, back, zt), UP);
        if (lip > 0.9) S.rail(P2(x0, -lip + 0.15, z0), P2(x1, -lip + 0.15, z0), 1.05, 2);
      }
      use(slab);
      for (const s of [-1, 1]) F.flank(s * w, s, y - lip, back, z0, zt);
      if (fins) {
        use(P.alu);
        for (const x of xs) { const yy = bowY(x, w, y, bow); F.box(x - 0.13, x + 0.13, yy - lip - 0.5, yy, z0, zt, { bot: true }); }
      }
      return zt;
    }
    // A thin roof slab over the same bow.
    function slabRoof(w, y, bow, z0, th, n = 10) {
      const xs = Array.from({ length: n + 1 }, (_, i) => mix(-w, w, i / n));
      const P2 = (x, zz) => F.P(x, bowY(x, w, y, bow), zz), Q = (x, zz) => F.P(x, back, zz);
      for (let i = 0; i < n; i++) {
        const x0 = xs[i], x1 = xs[i + 1];
        use(WOODC); B.face(P2(x0, z0), P2(x1, z0), Q(x1, z0), Q(x0, z0), DOWN);
        use(IRONP); B.face(P2(x0, z0), P2(x1, z0), P2(x1, z0 + th * 0.6), P2(x0, z0 + th * 0.6), F.H(0, -1));
        use(TEAM2); B.face(P2(x0, z0 + th * 0.6), P2(x1, z0 + th * 0.6), P2(x1, z0 + th), P2(x0, z0 + th), F.H(0, -1));
        use(P.floor); B.face(P2(x0, z0 + th), P2(x1, z0 + th), Q(x1, z0 + th), Q(x0, z0 + th), UP);
      }
      use(IRONP); for (const s of [-1, 1]) F.flank(s * w, s, y, back, z0, z0 + th);
      return z0 + th;
    }
    const fh = 4.0;
    let zp = glassFloor(half - 0.4, 4.2, 2.6, zb, fh, { n: 12 });
    zp = glassFloor(half - 0.4, 3.6, 2.6, zp, fh, { n: 12, slab: IRONP });
    // The middle climbs two floors more, stepping out over the stands.
    const cw = 13;
    let zm = glassFloor(cw, 3.0, 2.2, zp, fh, { n: 6 });
    zm = glassFloor(cw, 2.2, 2.2, zm, fh, { n: 6, slab: TEAM });
    // Underside where the top floor oversails the one below.
    use(CEIL);
    for (let i = 0; i < 6; i++) {
      const x0 = mix(-cw, cw, i / 6), x1 = mix(-cw, cw, (i + 1) / 6);
      B.face(F.P(x0, bowY(x0, cw, 2.2, 2.2) - 1, zm - fh), F.P(x1, bowY(x1, cw, 2.2, 2.2) - 1, zm - fh), F.P(x1, back, zm - fh), F.P(x0, back, zm - fh), DOWN);
    }
    // Glazed clerestory and a broad thin roof.
    for (let i = 0; i < 6; i++) {
      const w = cw - 2, x0 = mix(-w, w, i / 6), x1 = mix(-w, w, (i + 1) / 6), y0 = bowY(x0, w, 4, 1.6), y1 = bowY(x1, w, 4, 1.6);
      S.glass.quad(F.P(x0, y0, zm), F.P(x1, y1, zm), F.P(x1, y1, zm + 2.2), F.P(x0, y0, zm + 2.2), [0, 0, x1 - x0, 2.2], [x1 - x0, 2.2, i * 7, 1], [1, 0, 1, 0]);
    }
    use(IRONP); for (const s of [-1, 1]) F.flank(s * (cw - 2), s, 4, back, zm, zm + 2.2);
    const zr = slabRoof(cw + 3, 0.5, 3.0, zm + 2.2, 1.1);
    use(IRON); for (const x of [-cw + 1, cw - 1]) F.bar([x, 1.0, zm], [x, 1.0, zm + 2.2], 0.22, 6);
    S.adBoard(F, 0, -1.2, zr + 0.3, 3.2, "sign", SIGN.press, { mode: M.lit, gain: 1.1, body: IRONP });
    // Wings: a planted roof terrace under a lower canopy, lamps above.
    for (const s of [-1, 1]) {
      const x0 = s > 0 ? cw + 0.5 : -half + 0.8, x1 = s > 0 ? half - 0.8 : -cw - 0.5, xm = (x0 + x1) / 2;
      S.rail(F.P(x0, 3.2, zp), F.P(x1, 3.2, zp), 1.1, 2);
      S.standIn(F, x0 + 1, x1 - 1, 4.2, 6.5, zp, { gap: 1.2, rows: 2, upper: true });
      use(IRONP); F.box(x0, x1, 8, back, zp, zp + 3.6, { front: false, bot: false });
      S.pane(F, 0)(x0, x1, 8, zp, zp + 3.6);
      use(WOODC); F.bot(x0, x1, 4.5, 8, zp + 3.6);
      use(IRONP); F.box(x0, x1, 4.5, back, zp + 3.6, zp + 4.2, { bot: false });
      use(IRON); for (const o of [-3.5, 3.5]) F.box(xm + o - 0.2, xm + o + 0.2, 6.2, 6.6, zp + 4.2, zp + 5.4, { top: false, bot: false });
      S.lampBank(F, xm, 6, zp + 5.5, 9, 2.4, { power: 0.6, body: IRON });
    }
    use(P.clad); F.rear(-half, half, back, zb, zp); F.rear(-cw, cw, back, zp, zr);
  }

  yield;

  // ---- West: open colonnade and a temple front ----
  {
    const dk = decks.w, { c, d, zc } = dk, half = 17;
    const opts = { h: 10, bay: 5.4, r: 0.85, banners: brick ? 2 : 3, flags: 3, ...(brick ? { back: IVY, accent: 4 } : {}) };
    // Lesser pavilions break the long runs either side.
    const side = 34, sw = 5;
    rim(dk, half, opts, [0, 2], [[c - side - sw, c - side + sw], [c + side - sw, c + side + sw]]);
    for (const s of [-1, 1]) {
      const G = T.frameAt(c + s * side, d - 2.8);
      const top = pavilion(G, sw, 10, zc, [
        { h: 3, kind: "rustic", m: BASE, pil: false, side: "plain" },
        { h: 11.6, kind: "belfry", wf: 0.5, sill: 1.6, head: 2.0, side: "arch" },
      ], { crown: brick ? "spire" : "dome", H: brick ? 10 : 9, k: 0.9, foot: 0 });
      finial(G.P(0, 5, top), 0.9);
    }
    const F = T.frameAt(c, d - 3);
    const zs = zc + 4, zt = zs + 11.5, deep = 10;
    use(WALL2); F.box(-half, half, 0, deep, 0, zs - 0.6, { bot: false, top: false, rear: true });
    ledge(F, -half, half, 0, zs - 0.6, 0.6, 0.4, { back: deep });
    const mw = 15, mh = 10, mz = zs + 0.8;
    use(WALL);
    F.opening(-half, half, zs, zt, -mw / 2, mw / 2, mz, mz + mh, 5, 0.4, S.sign(F, "mural", 0, M.print, 0.5));
    F.box(-half, half, 5, deep, zs, zt, { front: false, top: false, bot: false, rear: true });
    for (const x of [-15.4, -12.2, -9, 9, 12.2, 15.4]) column(F.P(x, 1.6, zs), zt - zs, 0.95, { face: F.yaw + PI, fine: true });
    use(CEIL); F.bot(-half, half, 0.3, 5, zt);
    use(DRESS); F.box(-half, half, 0.3, deep, zt, zt + 1.2, { top: false, bot: false, rear: true });
    F.opening(-half, half, zt + 1.2, zt + 3.4, -14.4, 14.4, zt + 1.4, zt + 3.2, 0.3, 0.15, S.sign(F, "crest", 1, M.lit, 1.0));
    use(DRESS); F.box(-half, half, 0.3, deep, zt + 1.2, zt + 3.4, { front: false, top: false, bot: false, rear: true });
    const ztop = richCornice(F, -half, half, 0.3, zt + 3.4, 1.1, { back: deep - 0.3 });
    const pk = pediment(F, 0, half, 0.3, ztop, 7.6, { deep: deep - 0.3, k: 1, emblem: brick ? clock : roundel, sill: 1.2 });
    pennant(F.P(0, 1, pk), { pole: 6, len: 8 });
  }

  yield;

  // ---- Ends ----
  for (const [end, c] of [[1, NORTH], [-1, SOUTH]]) {
    const [a, b] = endSpan(c, 90 - reach);
    const R = S.mainScreen(end, { lip: 0.8, deep: 0.5, body: IRONP, thick: 6 });
    const F = R.F;
    const half = 29, yW = 0.8, deepB = 14, zE = R.z1 + 0.8;
    const clockTower = brick ? end > 0 : end < 0;
    const span = (s, i0, i1) => (s > 0 ? [i0, i1] : [-i1, -i0]);

    // Podium, brought forward over the back of the stands: the live strip
    // high over a row of bunting, between broad arches.
    const zP = 25.0, yP = -5.0, hp = 28.6;
    const sw = 32, sh = sw / 8, mid = sw / 2 + 1.0, sz = zP - 0.7 - sh, zB = sz - 0.7;
    use(DRESS);
    F.opening(-mid, mid, zB, zP, -sw / 2 - 0.35, sw / 2 + 0.35, sz - 0.35, sz + sh + 0.35, yP, 0.4, (x0, x1, y, z0, z1) => {
      use(GOLD); F.opening(x0, x1, z0, z1, x0 + 0.35, x1 - 0.35, z0 + 0.35, z1 - 0.35, y, 0.25, S.board(F, "strip"));
    });
    use(brick ? IVY : NICHE); F.front(-mid, mid, yP + 0.6, zLow, zB, { ao: [0.7, 0.7, 1, 1] });
    use(DRESS); F.bot(-mid, mid, yP, yP + 0.6, zB);
    for (let i = 0; i < 5; i++) {
      const x = (i - 2) * 6.8;
      swag(F, x, yP, zB, Math.min(3.1, zB - zLow - 0.3), 10);
    }
    for (const s of [-1, 1]) {
      const [x0, x1] = span(s, mid, hp), xm = (x0 + x1) / 2, mw = 9.0, mh = 6.0, mz = zP - 1.0 - mh;
      // A mural held high, clear of the crowd, in a stone frame.
      use(brick ? IVY : BASE); F.front(x0, x1, yP, zLow, mz - 0.5);
      use(BASE);
      F.opening(x0, x1, mz - 0.5, zP, xm - mw / 2 - 0.5, xm + mw / 2 + 0.5, mz - 0.5, mz + mh + 0.5, yP, 0.5, (p, q, y, r0, r1) => {
        use(GOLD); F.opening(p, q, r0, r1, p + 0.5, q - 0.5, r0 + 0.5, r1 - 0.5, y, 0.25, S.sign(F, "mural", s > 0 ? 1 : 0, M.lit, 0.85));
      });
      use(DRESS); F.box(xm - mw / 2 - 0.8, xm + mw / 2 + 0.8, yP - 0.5, yP, mz - 1.0, mz - 0.5);
      F.slab([[xm - 0.5, mz + mh + 0.5], [xm + 0.5, mz + mh + 0.5], [xm + 0.7, zP], [xm - 0.7, zP]], yP - 0.5, yP);
    }
    use(WALL2); F.box(-hp, hp, yP, deepB, zLow, zP, { front: false, top: false, bot: false, rear: true });
    const zS = cornice(F, -hp, hp, yP, zP, 0.7, { back: deepB - yP });
    // The step up to the screen.
    use(DRESS); F.box(-R.x1 - 1, R.x1 + 1, -1.6, yW, zS, R.z0, { bot: false });

    // The wall the screen is set in, and its stepped surround.
    use(WALL);
    F.front(R.x0, R.x1, yW, R.z1, zE);
    F.box(-half, half, yW, deepB, zS, zE, { front: false, top: false, bot: false, rear: true });
    const ringF = (o0, o1, y0, m) => {
      use(m);
      F.box(R.x0 - o1, R.x1 + o1, y0, yW, R.z1 + o0, Math.min(zE, R.z1 + o1), { top: false });
      for (const s of [-1, 1]) F.box(s * (R.x1 + o0), s * (R.x1 + o1), y0, yW, R.z0, R.z1 + o0, { top: false, bot: false });
    };
    ringF(0, 0.4, R.y, GILT);
    ringF(0.4, 0.8, R.y - 0.6, DRESS);
    // Either side of the screen, banners of honor in a tall niche beside
    // a gilt-capped column.
    for (const s of [-1, 1]) {
      const [x0, x1] = span(s, R.x1, half), [n0, n1] = span(s, 21.7, 26.9);
      use(WALL); F.front(x0, n0, yW, zS, zE); F.front(n1, x1, yW, zS, zE);
      const zN = zS + 2.6, bw = 4.6, bh = 9.2, zM = zN + 0.6 + bh + 0.8 + 2.3 + 0.9;
      archBay(F, n0, n1, yW, zN, zM, { w: bw, sill: 0.6, head: 0.9, deep: 0.7, n: 8, rw: 0.3, key: false, impost: false,
        back: setIn(F, bw, bh, S.sign(F, "banner", (end > 0 ? 3 : 4) + (s > 0 ? 1 : 0), M.lit, 0.9), { n: 8 }) });
      oculus(F, n0, n1, zM, zE, yW, (n0 + n1) / 2, (zM + zE) / 2, Math.min(1.9, (zE - zM) / 2 - 0.5), roundel, { m: WALL, deep: 0.5, n: 16 });
      const [p0, p1] = span(s, 21.7, half);
      use(DRESS); F.box(p0, p1, -2.6, yW, zS, zN - 0.4, { bot: false, top: false, front: false });
      F.opening(p0, p1, zS, zN - 0.4, p0 + 0.9, p1 - 0.9, zS + 0.45, zS + 0.45 + (p1 - p0 - 1.8) / 4, -2.6, 0.3, S.sign(F, "sign", s < 0 ? SIGN.home : SIGN.club, M.lit, 1.0));
      use(DRESS); F.box(p0, p1, -3.0, yW, zN - 0.4, zN, {});
      column(F.P(s * 27.9, -1.0, zN), zE - zN, 0.95, { face: F.yaw + PI, fine: true, gilt: true });
    }
    // Entablature. Over the pediment end it runs through and carries the
    // crest; on the clock end the tower breaks through its middle.
    const yE = -2.4, ah = 7.2;
    const entablature = (x0, x1, cw, fill, trig, ch = 2.5) => {
      use(CEIL); F.bot(x0, x1, yE, yW, zE);
      use(DRESS); F.box(x0, x1, yE, deepB, zE, zE + 0.8, { top: false, bot: false, rear: true });
      const zf = mould(F, x0, x1, yE, zE + 0.8, [[0, 0], [0.3, 0.15], [0.3, 0.3]], { back: deepB - yE, top: false });
      const fh = 3.0, cz0 = zf + (fh - ch) / 2, a = x0 - 0.3, b = x1 + 0.3, yf = yE - 0.3, xm = (x0 + x1) / 2;
      use(TEAM);
      F.opening(a, b, zf, zf + fh, xm - cw / 2, xm + cw / 2, cz0, cz0 + ch, yf, 0.25, fill);
      use(TEAM); F.box(a, b, yf, deepB, zf, zf + fh, { front: false, top: false, bot: false, rear: true });
      use(DRESS);
      for (const x of trig) F.box(x - 0.5, x + 0.5, yf - 0.5, yf, zf + 0.3, zf + fh, { top: false });
      const ck = 1.1;
      const t = richCornice(F, a, b, yf, zf + fh, ck, { back: deepB - yf });
      use(DRESS); F.rear(a - 1.2 * ck, b + 1.2 * ck, deepB, zf + fh, t);
      return t;
    };

    // Crown: a low pediment, or a clock tower between attic wings.
    if (!clockTower) {
      const trig = [-1, 1].flatMap((s) => [0, 1, 2, 3].map((i) => s * (21.8 + i * 2.0)));
      const zT = entablature(-half, half, 40, S.sign(F, "crest", end > 0 ? 0 : 1, M.lit, 1.1), trig);
      const pk = pediment(F, 0, half - 1, yE + 0.2, zT, 9.2, { deep: deepB - yE - 0.2, k: 1.25, emblem: brick ? clock : roundel, sill: 1.3 });
      pennant(F.P(0, yE + 1.2, pk), { pole: 5, len: 10, tall: 2.8 });
    } else {
      const attic = (s, i0, i1, y, z0, h, n) => {
        const [x0, x1] = span(s, i0, i1), w = (x1 - x0) / n, za = z0 + h;
        for (let i = 0; i < n; i++) archBay(F, x0 + i * w, x0 + (i + 1) * w, y, z0, za, { w: w * 0.58, sill: 1.0, head: 0.9, deep: 1.4, through: true, impost: false, key: false, rw: 0.5 });
        use(WALL); F.box(x0, x1, y + 1.4, deepB - 3, z0, za, { front: false, top: false, bot: false, rear: true });
        use(DARK); F.front(x0, x1, deepB - 3.6, z0, za);
        use(WALL); F.flank(x0, -1, y, y + 1.4, z0, za); F.flank(x1, 1, y, y + 1.4, z0, za);
        const t = cornice(F, x0, x1, y, za, 0.6, { back: deepB - 3 - y });
        use(DRESS); F.rear(x0 - 0.7, x1 + 0.7, deepB - 3, za, t);
        return t;
      };
      const card = (i) => (x0, x1, y, z0, z1) => F.card(S.signs, x0, x1, y, z0, z1, word(i), S.ex(M.lit, 1.1));
      for (const s of [-1, 1]) {
        const [x0, x1] = span(s, ah, half), xm = (x0 + x1) / 2;
        const zT = entablature(x0, x1, 2.6 * WA, card(s < 0 ? 5 : 3), [xm - 7.6, xm + 7.6, xm - 9.4, xm + 9.4], 2.6);
        const t1 = attic(s, ah, half - 1.5, -0.8, zT, 4.6, 5);
        const L = 6, hb = 3.6, curve = (u) => [s * (ah + L * u), t1 + 1.0 + (hb - 1.0) * (1 - u) ** 2];
        for (let i = 0; i < 6; i++) {
          const [xa, za] = curve(i / 6), [xb, zb] = curve((i + 1) / 6);
          use(WALL);
          F.quad([xa, 0.8, t1], [xb, 0.8, t1], [xb, 0.8, zb], [xa, 0.8, za], [0, -1]);
          use(DRESS);
          F.quad([xa, 0.3, za + 0.5], [xb, 0.3, zb + 0.5], [xb, 5.5, zb + 0.5], [xa, 5.5, za + 0.5], [0, 0, 1]);
          F.quad([xa, 0.3, za], [xb, 0.3, zb], [xb, 0.3, zb + 0.5], [xa, 0.3, za + 0.5], [0, -1]);
          F.quad([xa, 0.3, za], [xb, 0.3, zb], [xb, 0.8, zb], [xa, 0.8, za], [0, 0, -1]);
        }
        use(DRESS); F.box(s * (ah + L - 0.4), s * (ah + L + 1.4), -0.2, 6, t1, t1 + 2.0, { bot: false, rear: true });
        urn(F.P(s * (ah + L + 0.5), 1.0, t1 + 2.0), 1.1);
        pennant(F.P(s * (ah + 3.2), 4, t1 + 1), { pole: 8, len: 7, tall: 2.4, k: s > 0 ? 1 : 0 });
        urn(F.P(s * (half - 2.5), 0.2, t1), 1.3);
        const xl = s * (ah + 13.5);
        use(IRON); for (const o of [-3, 3]) F.box(xl + o - 0.2, xl + o + 0.2, 3.2, 3.6, t1, t1 + 1.2, { top: false, bot: false });
        S.lampBank(F, xl, 3, t1 + 1.3, 8, 2.4, { power: 0.6, body: IRON });
      }
      use(WALL); F.top(-ah, ah, yW, deepB, zE);
      clockCrown(F.turn(0, -3.2, 0), ah, 14.4, zE, brick ? 79 : 76);
    }

    yield;
    // Flanking towers, squared to the ends of the decks they close.
    for (const s of [-1, 1]) {
      // Seen from the field, +x runs toward smaller t.
      const te = s > 0 ? a : b, tw = 7, td = 12, dF = 34.6;
      const g = grow(te + s * 0.1, dF);
      const G = T.frameAt(te + (s * (tw + 1.0)) / g, dF);
      const champ = end > 0 ? (s < 0 ? 0 : 1) : (s < 0 ? 2 : 0);
      // The great arch, holding a championship banner under a gilt fanlight.
      const great = (H, hw, z0, z1) => {
        archBay(H, -hw, hw, 0, z0, z1, { w: 8.4, sill: 1.0, head: 1.5, rise: 0.8, deep: 1.0, n: 12, rw: 1.0, ring: DRESS,
          back: setIn(H, 6.6, 13.2, S.sign(H, "banner", champ, M.lit, 0.95), { n: 12 }) });
        use(DRESS); H.box(-5.4, 5.4, -0.6, 0, z0 + 0.4, z0 + 1.0);
      };
      const base = (H, hw, z0, z1) => {
        for (const [x0, x1] of [[-hw, 0], [0, hw]]) archBay(H, x0, x1, 0, z0, z1, { w: 4.4, sill: 1.6, head: 1.2, rise: 1, deep: 0.9, n: 8, rw: 0.6, m: BASE, impost: false,
          back: (q) => { if (brick) { use(IVY); H.front(q.a, q.b, q.yb, q.zb, q.zs); } else S.pane(H, 2)(q.a, q.b, q.yb, q.zb, q.zs); fanlight(H, q, NICHE, GOLD, 8); } });
      };
      const top = pavilion(G, tw, td, zLow, [
        { h: zS - zLow, kind: "arch", draw: base, m: BASE, pil: false },
        { h: 20.0, kind: "great", draw: great, side: "arch" },
        { h: 7.6, kind: "clock", inner: brick ? clock : roundel, side: "arch", rs: 0.8 },
      ], { crown: brick ? "spire" : "dome", k: 1.0, H: brick ? 11 : 10.5, rich: true });
      pennant(G.P(0, td / 2, top), { pole: 4.5, len: 8, tall: 2.4, k: s > 0 ? 1 : 0 });
      // A link that ties the tower to the board's frame.
      const inner = G.P(-s * tw, 3, 0), o = F.P(0, 0, 0), ex = F.H(1, 0), ey = F.H(0, 1);
      const lx = (inner[0] - o[0]) * ex[0] + (inner[1] - o[1]) * ex[1], ly = (inner[0] - o[0]) * ey[0] + (inner[1] - o[1]) * ey[1];
      use(WALL2); F.box(s * (half - 1), lx + s * 3, Math.max(ly, 1.5), deepB, zLow, zE - 1, { bot: false, rear: true });
      // And a wedge of masonry that closes the slot under the deck's end.
      const U = (s > 0 === end > 0 ? decks.e : decks.w).U;
      const gx = G.H(1, 0), gy = G.H(0, 1);
      const loc = (d) => { const p = at(te, d); return [(p[0] - G.o[0]) * gx[0] + (p[1] - G.o[1]) * gx[1], (p[0] - G.o[0]) * gy[0] + (p[1] - G.o[1]) * gy[1]]; };
      const xi = s * (tw - 0.4), d0 = dF + 0.8, d1 = U.dEnd + 0.4;
      const [xa, y0] = loc(d0), [xb, y1] = loc(d1), xo0 = xa + s * 0.3, xo1 = xb + s * 0.3;
      const rake = (d) => U.z0 + (d - U.d0) * (U.rise / U.run) + 0.6;
      use(WALL);
      G.front(Math.min(xi, xo0), Math.max(xi, xo0), y0, zLow, rake(d0));
      G.quad([xi, y0, rake(d0)], [xo0, y0, rake(d0)], [xo1, y1, rake(d1)], [xi, y1, rake(d1)], [0, 0, 1]);
      G.rear(Math.min(xi, xo1), Math.max(xi, xo1), y1, zLow, rake(d1));
      use(DRESS); G.box(xi, xo0, y0 - 0.5, y0, zS - 0.2, zS + 0.6);
      // A finial on a plinth finishes the end of the upper deck.
      const gg = grow(te - s * 0.1, 28.2), Q = T.frameAt(te - (s * 0.9) / gg, 27.5), zq = U.z0 + 1.6;
      use(DRESS); Q.box(-0.9, 0.9, 0, 1.8, U.z0, zq, { bot: false, rear: true });
      if (brick) finial(Q.P(0, 0.9, zq), 1.1, GOLD); else urn(Q.P(0, 0.9, zq), 1.3);
    }
    // A planted wall closing the view behind the board.
    const zw = z + 20;
    use(IVY); T.wall(a + 3, b - 3, 60, zLow, zw, 12);
    sweepMould(a + 3, b - 3, 60, zw, corniceProf(1), { back: 1.5 });
    use(P.clad); T.rear(a + 3, b - 3, 61.5, 0, zw + 1.6);
    yield;
  }

  backdrop(S, v);
  return { top: 58, depth: 66 };
}
