// The pieces every venue is put together from: seating, walls, suites,
// decks, tunnels, boards, roofs, lights and scenery.
import { CENTER_X, MID_Y, dice, mix3 } from "../render/shared.js";
import { BOWL, PERIMETER, at, normalAt, grow, samples, bays, pieces, runAt, tOf, outside } from "./bowl.js";
import { K, shell, cards, tools, inward, outward, along, back, add, sub, norm, lerp, dist, mix, clamp, UP, DOWN } from "./kit.js";
import { signUV, aspect, SIGN } from "./signs.js";
import { grey, scale } from "./dye.js";

export { grey, scale, tame, blend, dye } from "./dye.js";

export const SCREEN = { d: 36, z: 38, w: 40, h: 20 };
const DEG = Math.PI / 180;
// One bank over each corner. weather/looks.js lists the third at -146°,
// beside the first; the fixture stands in the corner left empty.
export const BANK_DIRS = [[212, 42], [-32, 44], [146, 46], [34, 46]].map(([yaw, elev]) => ({ yaw: yaw * DEG, elev: elev * DEG }));
// Where a bank's direction from midfield crosses depth d.
export function bankAt(i, d) {
  const { yaw, elev } = BANK_DIRS[i], c = Math.cos(yaw), s = Math.sin(yaw);
  let r = 30;
  while (outside(CENTER_X + c * r, MID_Y + s * r) < d && r < 200) r += 0.25;
  return { p: [CENTER_X + c * r, MID_Y + s * r, r * Math.tan(elev)], t: tOf(CENTER_X + c * r, MID_Y + s * r), yaw, elev };
}

export const tier = (o) => {
  const T = { d0: 1.4, z0: 2.6, run: 0.92, rise: 0.45, rows: 28, ...o };
  T.d = (r) => T.d0 + r * T.run;
  T.z = (r) => T.z0 + r * T.rise;
  T.dEnd = T.d(T.rows); T.zEnd = T.z(T.rows - 1);
  T.holes = [];
  return T;
};
const cut = (spans, h) => spans.flatMap(([a, b]) => (h.t1 <= a || h.t0 >= b ? [[a, b]] : [[a, h.t0], [h.t1, b]].filter(([x, y]) => y - x > 0.02)));
export const open = (a, b, list) => list.reduce(cut, [[a, b]]);

// Regions of the live board, with their shapes. Their cards keep 0..1
// coordinates and the region's number until the board hands over its own.
export const LIVE = ["screen", "strip", "ribbon"];
export const LIVE_ASPECT = { screen: 2, strip: 8, ribbon: 16 };
const liveEx = (face) => [5, 1, LIVE.indexOf(face), 1];

// Sign modes.
export const M = { print: 0, video: 1, ribbon: 2, lit: 3, cloth: 4, board: 5 };

export function createSite(pal, seed = 1) {
  const B = shell(), far = shell(), signs = cards(), live = cards(), glass = cards(), rails = cards();
  const T = tools(B), TF = tools(far);
  const { sweep, strip, wall, rear, deck, under, side, sideBox, block, frame, frameAt } = T;
  const rnd = dice(seed);
  const seats = [], screens = [], lamps = [], flags = [], banks = [];
  let section = 0, ribbonI = seed % 10, padI = seed;
  const use = (m, o) => (Array.isArray(m[0]) ? B.use(m[0], m[1], o ? { ...m[2], ...o } : m[2]) : B.use(m, K.paint, o));
  const P = {
    conc: [grey(0.32, 0.04), K.concrete], concD: [grey(0.18, 0.03), K.concrete], concL: [grey(0.44, 0.04), K.concrete],
    floor: [grey(0.18, 0.03), K.floor], riser: [grey(0.2, 0.04), K.concrete],
    steel: [[0.08, 0.085, 0.095], K.steel], white: [[0.62, 0.62, 0.6], K.panel], dark: [[0.025, 0.026, 0.03], K.paint],
    alu: [[0.4, 0.41, 0.43], K.steel], soffit: [grey(0.3), K.soffit], clad: [grey(0.3), K.panel],
    ...pal,
  };
  const S = { B, far, T, TF, P, rnd, seats, screens, lamps, flags, banks, use, signs, live, glass, rails, seed };

  // ---- Cards ---------------------------------------------------------------
  // A card on the bowl wall, reading left to right from the field.
  const arc = (C, t0, t1, d, z0, z1, [u0, v0, u1, v1], e, l0 = 0, loc) => {
    const ts = samples(t0, t1, d, 40), len = runAt(t0, t1, d);
    let run = 0;
    for (let i = 0; i + 1 < ts.length; i++) {
      const a = ts[i], b = ts[i + 1], w = dist(at(a, d), at(b, d));
      const s0 = run / len, s1 = i + 2 === ts.length ? 1 : (run + w) / len;
      C.quad(at(b, d, z0), at(a, d, z0), at(a, d, z1), at(b, d, z1), [mix(u1, u0, s1), v0, mix(u1, u0, s0), v1], e, loc || [l0 + len - run - w, 0, l0 + len - run, z1 - z0]);
      run += w;
    }
  };
  const ex = (mode, gain, phase = 0) => [mode, gain ?? (mode === M.print || mode === M.cloth ? 0 : mode === M.ribbon ? 0.95 : 1), phase, 1];
  // fill functions for openings
  const sign = (F, name, i, mode = M.video, gain) => (x0, x1, y, z0, z1) => F.card(signs, x0, x1, y, z0, z1, signUV(name, i), ex(mode, gain, rnd()));
  const board = (F, face = "screen") => (x0, x1, y, z0, z1) => F.card(live, x0, x1, y, z0, z1, [0, 0, 1, 1], liveEx(face));
  const pane = (F, kind = 0) => (x0, x1, y, z0, z1) => F.card(glass, x0, x1, y, z0, z1, [0, 0, x1 - x0, z1 - z0], [x1 - x0, z1 - z0, rnd() * 100, kind], [1, 0, 1, 0]);
  const solid = (F, m, uv) => (x0, x1, y, z0, z1) => { use(m); F.front(x0, x1, y, z0, z1, uv ? { uv } : undefined); };
  const lampFace = (F, cols, rows, power = 1, glow = 2) => (x0, x1, y, z0, z1) => {
    B.use([0.5, 0.5, 0.5], K.lamp, { glow });
    F.front(x0, x1, y, z0, z1, { uv: [0, 0, cols, rows] });
    const c = F.P((x0 + x1) / 2, y, (z0 + z1) / 2);
    lamps.push({ at: c, aim: norm(sub([CENTER_X, MID_Y, 0], c)), w: x1 - x0, h: z1 - z0, cols, rows, power, draw: "glare" });
  };
  // A front split into cells side by side, each its own face: no overlaps.
  // cells: [[width, fill | null], ...] from x0; null leaves the wall.
  const row = (F, x0, y, z0, z1, cells, { gap = 0.3, deep = 0.25, wallM, revealM } = {}) => {
    let x = x0;
    cells.forEach(([w, fill, o = {}], i) => {
      if (wallM) use(wallM);
      if (i && gap) F.front(x, x + gap, y, z0, z1);
      if (i) x += gap;
      if (!fill) F.front(x, x + w, y, z0, z1);
      else F.opening(x, x + w, z0, z1, x, x + w, z0 + (o.b || 0), z1 - (o.t || 0), y, o.deep ?? deep, fill, { reveal: revealM && (() => use(revealM)) });
      x += w;
    });
    return x;
  };
  const rowW = (cells, gap = 0.3) => cells.reduce((s, c) => s + c[0], 0) + gap * (cells.length - 1);
  // A housing holding a row of cells.
  const housing = (F, cx, y0, y1, z0, h, cells, { lip = 0.6, gap = 0.3, deep = 0.3, body = P.steel, face = P.dark, ...o } = {}) => {
    const w = rowW(cells, gap), x0 = cx - w / 2, x1 = cx + w / 2;
    use(body); F.box(x0 - lip, x1 + lip, y0, y1, z0 - lip, z0 + h + lip, { front: false, rear: true, ...o });
    use(face);
    F.front(x0 - lip, x1 + lip, y0, z0 - lip, z0); F.front(x0 - lip, x1 + lip, y0, z0 + h, z0 + h + lip);
    F.front(x0 - lip, x0, y0, z0, z0 + h); F.front(x1, x1 + lip, y0, z0, z0 + h);
    row(F, x0, y0, z0, z0 + h, cells, { gap, deep, wallM: face });
    return { x0: x0 - lip, x1: x1 + lip, z0: z0 - lip, z1: z0 + h + lip };
  };
  const arcGlass = (t0, t1, d, z0, z1, kind = 0) => {
    const w = runAt(t0, t1, d);
    arc(glass, t0, t1, d, z0, z1, [0, 0, w, z1 - z0], [w, z1 - z0, rnd() * 100, kind], 0, [1, 0, 1, 0]);
  };
  // A ribbon board along the bowl, the only face there.
  const ribbon = (t0, t1, d, z0, z1, { gain = 0.95, pick, game = true } = {}) => {
    const h = z1 - z0, full = h * 16;
    const run = (a, b) => {
      if (b - a < 0.05) return;
      for (const s of bays(a, b, d, full)) {
        const i = pick ? pick(ribbonI++) : ribbonI++, k = s.w / full;
        // Short lengths show one third or two of a three-word panel.
        if (k < 0.8) { const n = k < 0.5 ? 1 : 2; arc(signs, s.a, s.b, d, z0, z1, signUV("ribbon", i % 2 ? 3 : 0, 0, n / 3), ex(M.ribbon, gain, rnd()), s.a * 2); }
        else arc(signs, s.a, s.b, d, z0, z1, signUV("ribbon", i), ex(M.ribbon, gain, rnd()), s.a * 2);
      }
    };
    for (const p of pieces(t0, t1)) {
      // The middle of each straight run shows the score.
      if (game && !p.curved && p.len > full * 1.5) {
        const m = (p.a + p.b) / 2;
        arc(live, m - full / 2, m + full / 2, d, z0, z1, [0, 0, 1, 1], liveEx("ribbon"));
        run(p.a, m - full / 2); run(m + full / 2, p.b);
      } else run(p.a, p.b);
    }
  };
  const rail = (a, b, h = 1.1, style = 0, off = 0, tone = P.railTone ?? (style === 1 ? 1 : 0.3)) => {
    const l = dist(a, b);
    rails.quad(a, b, [b[0], b[1], b[2] + h], [a[0], a[1], a[2] + h], [off, 0, off + l, h], [style, h, tone, 1]);
    return off + l;
  };
  const arcRail = (t0, t1, d, z, h = 1.1, style = 0, tone) => {
    const ts = samples(t0, t1, d, 40);
    let o = 0;
    for (let i = 0; i + 1 < ts.length; i++) o = rail(at(ts[i], d, z), at(ts[i + 1], d, z), h, style, o, tone);
  };
  // A band of the bowl wall with one inset face between two lips.
  const band = (t0, t1, d, z0, z1, lip, deep, fill, m = P.dark) => {
    use(m);
    if (lip > 0) { strip(t0, t1, d, z0, d, z0 + lip); strip(t0, t1, d, z1 - lip, d, z1); }
    if (deep > 0) { strip(t0, t1, d, z0 + lip, d + deep, z0 + lip); strip(t0, t1, d + deep, z1 - lip, d, z1 - lip); }
    fill(t0, t1, d + deep, z0 + lip, z1 - lip);
  };

  // ---- People ----------------------------------------------------------------
  const stand = (pts, yaw, { upper = false, row: r = 0 } = {}) => {
    if (pts.length < 4) return;
    const sec = 1000 + section++;
    for (const p of pts) seats.push({ x: p[0], y: p[1], z: p[2], yaw: typeof yaw === "function" ? yaw(p) : yaw, sky: 1, section: sec, upper, row: r, stand: true });
  };
  const standArc = (t0, t1, d0, d1, z, { gap = 1.1, rows = 2, upper = false } = {}) => {
    for (const b of bays(t0, t1, d0, 24)) {
      const n = Math.floor(b.w / gap), pts = [];
      for (let j = 0; j < rows; j++) for (let k = 0; k < n; k++) {
        if (j && rnd() < 0.4) continue;
        const t = mix(b.a, b.b, (k + 0.2 + rnd() * 0.6) / n);
        pts.push(at(t, mix(d0, d1, (j + rnd() * 0.6) / rows), z));
      }
      stand(pts, (p) => normalAt(tOf(p[0], p[1])) + Math.PI, { upper });
    }
  };
  const standIn = (F, x0, x1, y0, y1, z, { gap = 1.1, rows = 2, upper = false } = {}) => {
    const n = Math.floor((x1 - x0) / gap), pts = [];
    for (let j = 0; j < rows; j++) for (let k = 0; k < n; k++) {
      if (j && rnd() < 0.4) continue;
      pts.push(F.P(mix(x0, x1, (k + 0.2 + rnd() * 0.6) / n), mix(y0, y1, (j + rnd() * 0.6) / rows), z));
    }
    stand(pts, F.yaw + Math.PI, { upper });
  };

  // ---- Seating -----------------------------------------------------------------
  function portal(Tr, tm, r0, { w = 3.6, h = 2.8, m = P.conc, cap = P.portal || P.concL, label } = {}) {
    const d0 = Tr.d(r0), z0 = Tr.z(r0 - 1);
    const rows = Math.ceil((h + 0.35) / Tr.rise);
    if (r0 + rows > Tr.rows) return;
    const g = grow(tm, d0), hw = w / 2 / g, th = 0.35 / g;
    const t0 = tm - hw, t1 = tm + hw, dEnd = Tr.d(r0 + rows);
    Tr.holes.push({ t0, t1, r0, r1: r0 + rows });
    const zR = Math.max(z0 + h + 0.4, Tr.z(r0 + rows - 1) + 0.05), zc = zR - 0.55;
    use(m);
    for (const [a, b] of [[t0, t0 + th], [t1 - th, t1]]) {
      wall(a, b, d0, z0, zc); sideBox(a, -1, d0, dEnd, z0, zc); sideBox(b, 1, d0, dEnd, z0, zc);
    }
    use(cap);
    const lw = Math.min(hw, (0.55 * 2) / g);
    wall(t0, tm - lw, d0, zc, zR); wall(tm + lw, t1, d0, zc, zR);
    arc(signs, tm - lw, tm + lw, d0, zc, zR, signUV("num", label ?? Math.floor(tm)), ex(M.lit, 0.7));
    deck(t0, t1, d0, dEnd, zR); sideBox(t0, -1, d0, dEnd, zc, zR); sideBox(t1, 1, d0, dEnd, zc, zR);
    const top = Tr.z(r0 + rows);
    if (top > zR + 0.01) Tr.holes[Tr.holes.length - 1].roof = zR; else rear(t0, t1, dEnd, Tr.z(r0 + rows) - 0.01, zR);
    use(P.concD, { ao: 0.7 });
    const dB = dEnd + 4;
    sideBox(t0 + th, 1, dEnd, dB, z0, zc, { ao: [1, 0.5, 0.5, 1] }); sideBox(t1 - th, -1, dEnd, dB, z0, zc, { ao: [1, 0.5, 0.5, 1] });
    under(t0 + th, t1 - th, d0, dB, zc, { ao: [1, 0.5] });
    use(P.floor); deck(t0 + th, t1 - th, d0, dB, z0, { ao: [1, 0.5] });
    B.use([0.12, 0.1, 0.09], K.concrete, { glow: 0.3, ao: 0.6 }); wall(t0 + th, t1 - th, dB, z0, zc - 0.4);
    B.use([1, 0.85, 0.65], K.glow, { glow: 0.6 }); wall(t0 + th, t1 - th, dB, zc - 0.4, zc);
    arcRail(t0, t1, d0 + 0.1, zR, 1.0);
    rail(at(t0 + th / 2, d0 + 0.1, zR), at(t0 + th / 2, dEnd, zR), 1.0); rail(at(t1 - th / 2, d0 + 0.1, zR), at(t1 - th / 2, dEnd, zR), 1.0);
  }

  // Rows of a tier over [t0, t1], split into sections about `w` wide.
  // `rowsAt(t)` may shorten the tier per section. Returns the sections.
  function seating(Tr, t0, t1, { w = 13, upper = false, detail = upper ? 0 : 40, portals = 2, portalRow, club, rowsAt, seatC = P.seat, pitch = 0.6, r0 = 0, skip, tint: tone } = {}) {
    const secs = bays(t0, t1, Tr.d(Tr.rows / 2), w).map((b) => ({ ...b, i: section++, rows: rowsAt ? clamp(Math.round(rowsAt((b.a + b.b) / 2)), 2, Tr.rows) : Tr.rows }));
    const pr = portalRow ?? Math.floor(Tr.rows * 0.5);
    secs.forEach((s, i) => {
      const m = (s.a + s.b) / 2;
      if (portals && i % portals === portals - 1 && s.w > 8 && !Tr.holes.some((h) => h.t1 > s.a - 1 && h.t0 < s.b + 1) && pr + 9 <= s.rows) portal(Tr, m, pr, { label: s.i });
    });
    for (const s of secs) {
      if (skip && skip(s)) continue;
      const mine = Tr.holes.filter((h) => h.t1 > s.a && h.t0 < s.b);
      const isClub = club && club(s), col = isClub ? P.clubSeat : (tone && tone(s)) || seatC;
      // Runs of rows with the same openings share one far surface.
      let r = r0;
      while (r < s.rows) {
        const hs = mine.filter((h) => r >= h.r0 && r < h.r1);
        const d = Tr.d(r), z = Tr.z(r), g = grow((s.a + s.b) / 2, d), gap = 0.7 / g;
        const spans = open(s.a, s.b, hs);
        const near = r < detail;
        let r1 = r + 1;
        if (!near) while (r1 < s.rows && r1 - r < 8 && mine.filter((h) => r1 >= h.r0 && r1 < h.r1).length === hs.length && hs.every((h) => r1 < h.r1)) r1++;
        for (const h of mine) {
          const x = Math.max(s.a, h.t0), y = Math.min(s.b, h.t1);
          if (h.r1 === r && h.roof !== undefined) { use(P.riser); strip(x, y, d, h.roof, d, near ? z : z - Tr.rise * 0.6); continue; }
          if (near) continue;
          if (h.r1 === r && r !== r0 && r !== detail) { use(P.riser); strip(x, y, d, z - Tr.rise, d, z - Tr.rise * 0.6); }
          if (h.r0 === r1 && r1 < s.rows) { use(P.riser); strip(x, y, Tr.d(r1), Tr.z(r1) - Tr.rise * 0.6, Tr.d(r1), Tr.z(r1 - 1)); }
        }
        for (const [a, b] of spans) {
          const A = Math.max(a, s.a + gap), Bq = Math.min(b, s.b - gap);
          if (near) {
            use(P.riser);
            const roofed = mine.filter((h) => h.r1 === r && h.roof !== undefined);
            for (const [x, y] of roofed.length ? open(a, b, roofed) : [[a, b]]) strip(x, y, d, z - Tr.rise, d, z, { ao: [0.55, 1], v0: z - Tr.rise, v1: z });
            use(P.floor); strip(a, b, d, z, d + Tr.run, z, { ao: [1, 0.6] });
            for (const [x, y, dir] of [[a, Math.min(b, s.a + gap), 1], [Math.max(a, s.b - gap), b, -1]]) {
              if (y - x < 0.05 || r === r0) continue;
              const e = dir > 0 ? y : x;
              B.use(grey(0.12, 0.03), K.aisle);
              strip(x, y, d - Tr.run / 2, z - Tr.rise / 2, d, z - Tr.rise / 2, { v0: 0, v1: 1 });
              use(P.riser); strip(x, y, d - Tr.run / 2, z - Tr.rise, d - Tr.run / 2, z - Tr.rise / 2, { ao: [0.6, 1] });
              sideBox(e, dir, d - Tr.run / 2, d, z - Tr.rise, z - Tr.rise / 2);
            }
            if (Bq - A > 0.5 && r < 12) {
              B.use(col, K.paint, { rough: 0.45 });
              strip(A, Bq, d + 0.78, z + 0.4, d + 0.84, z + 0.95, { ao: [0.6, 1] });
              strip(A, Bq, d + 0.4, z + 0.45, d + 0.78, z + 0.45, { ao: [1, 0.6] });
            }
          } else {
            // One slope through the seats' feet stands in for the steps.
            // The last run climbs to the walk behind, so no step shares a
            // plane with a wall standing there.
            const dE = Tr.d(r1), lo = z - Tr.rise * 0.6, hi = Tr.z(r1) - (r1 === s.rows ? 0 : Tr.rise * 0.6);
            if (r === r0 || r === detail) { use(P.riser); strip(a, b, d, z - Tr.rise, d, lo, { ao: [0.6, 1] }); }
            if (Bq - A > 0.3) { B.use(col, K.seat); strip(A, Bq, d, lo, dE, hi, { v0: r, v1: r1 }); }
            for (const [x, y] of [[a, Math.min(b, A)], [Math.max(a, Bq), b]]) if (y - x > 0.02) { B.use(grey(0.1, 0.03), K.floor); strip(x, y, d, lo, dE, hi, { v0: d, v1: dE }); }
          }
          for (let q = r; q < r1; q++) {
            const dq = Tr.d(q), gq = grow((s.a + s.b) / 2, dq), gq2 = 0.7 / gq;
            const a2 = Math.max(a, s.a + gq2), b2 = Math.min(b, s.b - gq2);
            const n = Math.floor(((b2 - a2) * gq) / (isClub ? pitch * 1.15 : pitch));
            const zq = Tr.z(q), step = (b2 - a2) / n;
            for (let k = 0; k < n; k++) {
              const t = a2 + step * (k + 0.5), p = at(t, dq + Tr.run * 0.6, zq);
              const o = { x: p[0], y: p[1], z: zq, yaw: normalAt(t) + Math.PI, sky: 1, section: s.i, upper, row: q };
              if (isClub) o.club = true;
              seats.push(o);
            }
          }
        }
        r = r1;
      }
      // Handrails down the aisles of the near rows.
      use(P.alu);
      for (let q = r0 + 2; q + 4 <= Math.min(s.rows, upper ? 0 : detail + 6); q += 6) {
        if (s.a === t0 && t1 - t0 < PERIMETER - 0.1) break;
        if (mine.some((h) => h.t0 <= s.a + 0.5 && q + 4 > h.r0 && q < h.r1)) continue;
        const p = (k, h) => at(s.a, Tr.d(k) - 0.2, Tr.z(k) + h);
        B.bar(p(q, 0.95), p(q + 4, 0.95), 0.045, 4); B.bar(p(q, -0.1), p(q, 0.95), 0.035, 3); B.bar(p(q + 4, -0.1), p(q + 4, 0.95), 0.035, 3);
      }
    }
    // Cheeks where neighbouring sections differ in depth.
    if (rowsAt) secs.forEach((s, i) => {
      const n = secs[i + 1];
      if (n && n.rows !== s.rows) {
        const [hi, lo, dir] = s.rows > n.rows ? [s, n, 1] : [n, s, -1];
        use(Tr.cheek || P.conc);
        const up = Tr.cheekUp || 1.2;
        side(s.b, dir, [[Tr.d(lo.rows), Tr.z(lo.rows - 1) - 1.5], [Tr.d(hi.rows) + 0.6, Tr.z(hi.rows - 1) - 1.5], [Tr.d(hi.rows) + 0.6, Tr.z(hi.rows - 1) + up], [Tr.d(lo.rows), Tr.z(lo.rows - 1) + up]]);
      }
    });
    return secs;
  }

  // ---- Field wall --------------------------------------------------------------
  function fieldWall(Tr, t0 = 0, t1 = PERIMETER, { cap = P.concL, railStyle = 1, led = false, order = [0, 1, 0, 3, 2, 0, 4, 0, 6, 5, 0, 7] } = {}) {
    const top = Tr.z0 + 0.2, padH = Tr.z0 - 0.3;
    for (const [a, b] of open(t0, t1, Tr.holes.filter((h) => h.r0 === 0))) {
      use(cap);
      strip(a, b, 0, padH, 0, top - 0.08); strip(a, b, 0, top - 0.08, 0.08, top); strip(a, b, 0.08, top, 0.45, top);
      strip(a, b, 0.45, top, 0.45, Tr.z0);
      use(P.floor); strip(a, b, 0.45, Tr.z0, Tr.d0, Tr.z0);
      if (a > t0 || t0 !== 0 || t1 !== PERIMETER) { use(cap); sideBox(a, -1, 0, 0.45, 0, top); sideBox(b, 1, 0, 0.45, 0, top); }
      arcRail(a, b, 0.25, top, 1.1, railStyle);
      for (const s of bays(a, b, 0, padH * aspect("pad"))) {
        const k = s.w / (padH * aspect("pad")), end = s.leg === 2 || s.leg === 6;
        let i = order[padI++ % order.length];
        if (end && s.n > 1) i = s.k === 0 ? 1 : s.k === 1 ? 4 : 2;
        arc(signs, s.a, s.b, 0, 0, padH, k < 0.7 ? signUV("pad", 0, 0, k) : signUV("pad", i), ex(M.print, led ? 0.25 : 0.04));
      }
    }
  }

  // ---- Tunnels -----------------------------------------------------------------
  // A players' tunnel cut through the front rows at t.
  function tunnel(Tr, c, { hw = 4.6, style = "arch", label = SIGN.home, body = P.concL, trim = P.trim, ring = trim, glowC = [1, 0.9, 0.75], dF = 3.4, top = 8.4 } = {}) {
    const rows = Math.max(6, Math.round((top - 0.6 - Tr.z0) / Tr.rise) + 1);
    // The roof never lies level with the row behind it.
    if (Math.abs(top - Tr.z(rows)) < 0.15) top = Tr.z(rows) + 0.15;
    const t0 = c - hw, t1 = c + hw, dEnd = Tr.d(rows), zEnd = Tr.z(rows - 1);
    Tr.holes.push({ t0, t1, r0: 0, r1: rows });
    const R = 3.1, H = top - 3.0;
    const W = Math.min(hw * grow(c, dF) - 0.4, 5.0);
    const F = frameAt(c, 0), e0 = at(t0, dEnd), back0 = Math.min(dEnd, (e0[0] - F.o[0]) * Math.cos(F.yaw) + (e0[1] - F.o[1]) * Math.sin(F.yaw));
    // Retaining walls stepping up beside the cut.
    const th = 0.6;
    for (const [t, dir] of [[t0, 1], [t1, -1]]) {
      const inner = t + dir * th, [x, y] = dir > 0 ? [t, inner] : [inner, t];
      const steps = [[0, dF * 0.5, Tr.z0 + 1.2], [dF * 0.5, dF, mix(Tr.z0, top, 0.6)], [dF, dEnd, top]];
      steps.forEach(([da, db, zt], k) => {
        use(body);
        if (k < 2) {
          block(x, y, da, db, 0, zt - 0.2, { top: false, cell: 3 });
          use(trim); block(x, y, da, db, zt - 0.2, zt);
          rail(at((x + y) / 2, da + 0.15, zt), at((x + y) / 2, db - 0.15, zt), 0.8);
        } else { sideBox(t, -dir, da, db, 0, zt, 3); wall(x, y, da, mix(Tr.z0, top, 0.6), zt); }
      });
    }
    // Fill between the rigid portal and the splayed cut.
    for (const [t, e] of [[t0, W], [t1, -W]]) {
      use(body); B.face(F.P(e, dF, 0), at(t, dF, 0), at(t, dF, top), F.P(e, dF, top), F.H(0, -1));
      use(P.floor); const q = at(t, dEnd, top), x = (q[0] - F.o[0]) * F.H(1, 0)[0] + (q[1] - F.o[1]) * F.H(1, 0)[1];
      if (Math.abs(x) > W) B.face(at(t, dF, top), F.P(e, dF, top), F.P(e, back0, top), q, UP);
    }
    use(P.floor); F.top(-W, W, dF, back0, top);
    if (back0 < dEnd - 0.01) B.poly([F.P(-W, back0, top), F.P(W, back0, top), at(c - hw / 2, dEnd, top), at(c, dEnd, top), at(c + hw / 2, dEnd, top)], UP);
    use(body);
    if (top > zEnd + Tr.rise) rear(t0, t1, dEnd, zEnd + Tr.rise, top); else wall(t0, t1, dEnd, top, zEnd + Tr.rise);
    // Forecourt and passage floor, a step above the turf.
    const fz = 0.12, deep = dF + 18;
    use(P.floor);
    B.face(at(t0 + th, 0, fz), at(t1 - th, 0, fz), at(t1 - th, dF, fz), at(t0 + th, dF, fz), UP);
    wall(t0 + th, t1 - th, 0, -0.1, fz);
    F.top(-R, R, dF, deep, fz, { ao: [1, 1, 0.35, 0.35] });
    // The mouth's outline, left to right, grown by `o`.
    const spring = style === "arch" ? H - 2.0 : style === "chamfer" ? H - 1.2 : H;
    const outline = (o) => {
      const r = R + o, h = H + o;
      if (style === "arch") return Array.from({ length: 15 }, (_, k) => { const a = Math.PI - (k / 14) * Math.PI; return [Math.cos(a) * r, spring + Math.sin(a) * (h - spring)]; });
      if (style === "chamfer") return [[-r, spring], [-r + 1.2, h], [r - 1.2, h], [r, spring]];
      return [[-r, h], [r, h]];
    };
    const prof = outline(0), rim = outline(0.5), lint = H + 0.5, yR = dF - 0.3;
    use(body);
    F.front(-W, -R - 0.5, dF, 0, lint, 3); F.front(R + 0.5, W, dF, 0, lint, 3);
    const n = prof.length - 1;
    for (let k = 0; k < n; k++) {
      const [ax, az] = prof[k], [bx, bz] = prof[k + 1], [cx, cz] = rim[k], [dx, dz] = rim[k + 1];
      use(body); if (lint - Math.min(cz, dz) > 1e-3) F.quad([cx, dF, cz], [dx, dF, dz], [dx, dF, lint], [cx, dF, lint], [0, -1]);
      // Moulded ring round the mouth.
      use(ring); F.quad([ax, yR, az], [bx, yR, bz], [dx, yR, dz], [cx, yR, cz], [0, -1]);
      F.quad([cx, yR, cz], [dx, yR, dz], [dx, dF, dz], [cx, dF, cz], [(cx + dx) / 2, 0, 1]);
      const hint = [-(ax + bx) * 0.25, 0, -1];
      F.quad([ax, yR, az], [bx, yR, bz], [bx, dF, bz], [ax, dF, az], hint);
      // Passage ceiling in lengths, each with a band of light.
      const lit = n < 4 || (k >= 3 && k < n - 3);
      for (let j = 0; j < 7; j++) {
        const y0 = dF + j * 2.57, ao = 1 - j * 0.1;
        use(P.concD, { ao }); F.quad([ax, y0, az], [bx, y0, bz], [bx, y0 + 2.2, bz], [ax, y0 + 2.2, az], hint);
        if (lit) B.use(glowC, K.glow, { glow: 1.8 }); else use(P.trimD, { ao });
        F.quad([ax, y0 + 2.2, az], [bx, y0 + 2.2, bz], [bx, y0 + 2.57, bz], [ax, y0 + 2.57, az], hint);
      }
    }
    for (const s of [-1, 1]) {
      const zs = Math.min(spring, 2.0);
      use(P.trimD); F.flank(s * R, -s, dF, deep, fz, zs, { ao: [1, 0.35, 0.35, 1] });
      if (spring > zs) { use(P.concD); F.flank(s * R, -s, dF, deep, zs, spring, { ao: [1, 0.35, 0.35, 1] }); }
      use(ring); F.box(s * R, s * (R + 0.5), yR, dF, 0, spring, { bot: false, top: false });
      // Pilasters at the portal's edges.
      use(body); F.box(s * (W - 0.6), s * W, dF - 0.5, dF, 0, top, { bot: false, bevel: 0.12 });
    }
    B.use([0.16, 0.14, 0.12], K.concrete, { glow: 0.3 }); F.front(-R, R, deep, fz, H);
    // Sign over the mouth, set in a louvred band.
    const sh = Math.min(top - lint - 0.6, 1.9), sw = Math.min(W - 0.8, sh * 2), zs0 = lint + (top - 0.3 - lint - sh) / 2;
    use([P.trimD[0], K.slat]);
    F.opening(-W, W, lint, top - 0.3, -sw, sw, zs0, zs0 + sh, dF, 0.15, sign(F, "sign", label, M.lit, 1.2));
    use(trim); F.box(-W - 0.1, W + 0.1, dF - 0.6, dF + 0.4, top - 0.3, top + 0.1, { rear: true });
    rail(F.P(-W, dF + 0.3, top), F.P(W, dF + 0.3, top), 1.1);
    standIn(F, -W + 0.6, W - 0.6, dF + 1.3, Math.min(dEnd - 0.5, dF + 4), top, { gap: 0.9, rows: 3 });
  }

  // ---- Suites --------------------------------------------------------------------
  // Floors of glazed suites. Returns the top.
  function suites(t0, t1, d, z0, { floors = 2, fh = 4.2, step = 0, lip = 1.6, slab = P.concL, pier = P.steel, bay = 8.5, kind = 0, railStyle = 2, ceil = P.soffit, people = false, accent, edge = 0.6, pierW = 0.3, parapet = 0, lights = true } = {}) {
    const part = t1 - t0 < PERIMETER - 0.1;
    for (let f = 0; f < floors; f++) {
      const last = f === floors - 1;
      const z = z0 + f * fh, gd = d + f * step, ld = gd - lip, zt = z + fh, zs = zt - edge, ztop = zt + (last ? parapet : 0);
      use(last && accent ? accent : slab); strip(t0, t1, ld, zs, ld, ztop, { v0: zs, v1: ztop });
      use(ceil); strip(t0, t1, gd, zs, ld, zs, { ao: [0.7, 1], v0: 0, v1: lip });
      if (!last) { use(P.floor); strip(t0, t1, ld, zt, gd + step, zt); }
      else if (parapet) { use(P.concL); strip(t0, t1, ld, ztop, ld + 0.4, ztop); strip(t0, t1, ld + 0.4, ztop, ld + 0.4, zt); }
      else { use(P.floor); strip(t0, t1, ld, zt, gd, zt); }
      if (railStyle >= 0 && lip > 0.8) arcRail(t0, t1, ld + 0.15, z, 1.05, railStyle);
      if (people && lip > 1.1) standArc(t0, t1, ld + 0.6, gd - 0.3, z, { gap: 2.2, rows: 1, upper: true });
      for (const b of bays(t0, t1, gd, bay)) {
        const g = grow((b.a + b.b) / 2, gd), pw = pierW / g;
        arcGlass(b.a + pw, b.b - pw, gd, z, zs, kind);
        use(pier);
        // End piers keep inside any wall that closes the run.
        const e0 = part && b.a === t0 ? 0.15 / g : 0, e1 = part && b.b === t1 ? 0.15 / g : 0;
        block(b.a + e0, b.a + pw + e0, gd - 0.5, gd, z, zs, { top: false }); block(b.b - pw - e1, b.b - e1, gd - 0.5, gd, z, zs, { top: false });
        if (lights && lip > 0.7) {
          B.use([1, 0.88, 0.7], K.glow, { glow: 1.5 });
          const q0 = mix(b.a, b.b, 0.3), q1 = mix(b.a, b.b, 0.7);
          strip(q0, q1, gd - 0.4, zs - 0.15, gd - 0.7, zs - 0.15);
        }
        // A slim mullion mid-bay gives the glass some depth.
        if (b.w > 6 && kind === 0) { use(P.alu); const m = (b.a + b.b) / 2, e = 0.06 / g; block(m - e, m + e, gd - 0.2, gd, z, zs, { top: false }); }
      }
      for (const [e, dir] of [[t0, -1], [t1, 1]]) if (part) { use(slab); sideBox(e - (dir * 0.3) / grow(e - dir * 0.1, gd), dir, ld, gd + 0.01, zs, ztop); }
    }
    return z0 + floors * fh;
  }

  // ---- Upper deck ------------------------------------------------------------------
  // A cantilevered deck with a ribbon on its front. `back` is the depth
  // where its underside meets the building below.
  function upperDeck(Tr, t0, t1, { meet = Tr.d0 + 8, base, drop = 2.6, front = "ribbon", fascia = P.dark, lipM = P.trim, cheek = P.concL, soffit = P.concD, closed = [true, true], railStyle = 2, backH = 3, backM = P.concD, underM = [grey(0.1), K.slat], flankM = P.clad, ribbonO, ...o } = {}) {
    const secs = seating(Tr, t0, t1, { w: 17, upper: true, ...o });
    const fd = Tr.d0 - 0.6, slope = Tr.rise / Tr.run;
    const under_ = (d) => Tr.z0 - drop + (d - Tr.d0) * slope;
    const zb = under_(fd), zt = Tr.z0 + 0.35;
    if (front === "ribbon") {
      use(lipM); strip(t0, t1, fd + 0.8, zb - 0.7, fd, zb);
      band(t0, t1, fd, zb, zt, 0.22, 0.12, (a, b, d, z0, z1) => ribbon(a, b, d, z0, z1, ribbonO), fascia);
    } else if (front === "slim") {
      use(lipM); strip(t0, t1, fd + 0.8, zb - 0.7, fd, zb); strip(t0, t1, fd, zb, fd, zb + 0.4);
      use(fascia); strip(t0, t1, fd, zb + 0.4, fd, zt - 1.7, { v0: zb, v1: zt });
      band(t0, t1, fd, zt - 1.7, zt, 0.15, 0.1, (a, b, d, z0, z1) => ribbon(a, b, d, z0, z1, ribbonO), P.dark);
    } else {
      use(lipM); strip(t0, t1, fd + 0.8, zb - 0.7, fd, zb); strip(t0, t1, fd, zb, fd, zb + 0.5);
      use(fascia); strip(t0, t1, fd, zb + 0.5, fd, zt, { v0: zb, v1: zt });
    }
    use(P.steel); strip(t0, t1, fd, zt, Tr.d0, zt);
    use(P.riser); strip(t0, t1, Tr.d0, zt, Tr.d0, Tr.z0);
    if (railStyle >= 0) arcRail(t0, t1, fd + 0.25, zt, 0.85, railStyle);
    use(soffit); sweep(t0, t1, fd + 0.8, zb - 0.7, meet, under_(meet), DOWN, { cell: 5 });
    // Raker beams.
    use(P.conc);
    for (const s of secs.slice(1)) {
      const w = 0.9 / grow(s.a, Tr.d0 + 3), a = s.a - w / 2, b = s.a + w / 2;
      const p = [fd + 1.2, under_(fd + 1.2) - 0.8], q = [meet, under_(meet) - (base === undefined ? 1.0 : Math.min(1.0, Math.max(0.1, under_(meet) - base)))];
      side(a, -1, [p, q, [meet, under_(meet)], [fd + 1.2, under_(fd + 1.2)]]); side(b, 1, [p, q, [meet, under_(meet)], [fd + 1.2, under_(fd + 1.2)]]);
      sweep(a, b, p[0], p[1], q[0], q[1], DOWN);
    }
    if (base !== undefined && under_(meet) > base) { use(underM); wall(t0, t1, meet, base, under_(meet) + 0.05, { v0: base }); }
    for (const s of o.rowsAt ? secs : [{ a: t0, b: t1, rows: Tr.rows }]) {
      const dE = Tr.d(s.rows), zE = Tr.z(s.rows - 1);
      if (backH <= 0) continue;
      use(backM); wall(s.a, s.b, dE, zE + Tr.rise, zE + backH, { v0: zE + Tr.rise });
      use(P.concL); deck(s.a, s.b, dE, dE + 0.6, zE + backH);
      use(P.clad); rear(s.a, s.b, dE + 0.6, base ?? 0, zE + backH);
    }
    [[t0, -1, secs[0]], [t1, 1, secs[secs.length - 1]]].forEach(([e, dir, s], i) => {
      if (!closed[i]) return;
      const dE = Tr.d(s.rows), zE = Tr.z(s.rows - 1), g = grow(e - dir * 0.1, Tr.d0 + 10);
      // The cheek stands a little proud of the deck's end, so walls that
      // close what lies under it never share its plane.
      const o1 = e + (dir * 0.3) / g, o2 = e + (dir * 0.7) / g;
      use(cheek);
      side(o1, dir, [[fd, zb], [dE + 0.6, under_(dE)], [dE + 0.6, zE + 1.3], [fd, zt + 1.0]], 5);
      // A raking stripe along the cheek.
      use(lipM);
      side(o2, dir, [[fd + 1, zb + 0.3], [dE, under_(dE) + 0.4], [dE, under_(dE) + 1.8], [fd + 1, zb + 1.3]]);
      use(cheek);
      const e2 = e - (dir * 0.4) / g, [x, y] = dir < 0 ? [o1, e2] : [e2, o1];
      sweep(x, y, fd, zt + 1.0, dE + 0.6, zE + 1.3, UP);
      sweep(x, y, fd, zt, fd, zt + 1.0, inward);
      sweep(Math.min(e, o1), Math.max(e, o1), fd, zb, fd, zt, inward);
      side(e2, -dir, [[fd, zt - 0.5], [dE + 0.6, zE], [dE + 0.6, zE + 1.3], [fd, zt + 1.0]]);
      if (base !== undefined) { use(flankM); side(e - (dir * 0.6) / g, dir, [[meet, base], [dE + 0.6, base], [dE + 0.6, under_(dE) + 0.5], [meet, under_(meet) + 0.5]], 6); }
    });
    return { secs, under: under_, fd, zb };
  }

  // Closes the end of a lower tier.
  function cheekWall(Tr, t, dir, { r0 = 0, r1 = Tr.rows, m = P.conc, up = 1.1, foot = 0 } = {}) {
    use(m);
    const d0 = Tr.d(r0), d1 = Tr.d(r1), a = Tr.z(r0) + up, b = Tr.z(r1 - 1) + up;
    side(t, dir, [[d0, foot], [d1, foot], [d1, b], [d0, a]], 5);
    const t2 = t - (dir * 0.4) / grow(t - dir * 0.1, (d0 + d1) / 2), [x, y] = dir < 0 ? [t, t2] : [t2, t];
    sweep(x, y, d0, a, d1, b, UP); wall(x, y, d0, Tr.z(r0) - Tr.rise, a);
    side(t2, -dir, [[d0, a - up - 0.6], [d1, b - up - 0.6], [d1, b], [d0, a]]);
  }

  // ---- Boards ----------------------------------------------------------------------
  // The frame of a main screen: x across, y back from the screen's face.
  const screenFrame = (end) => frame([CENTER_X, MID_Y + end * (BOWL.hl + SCREEN.d), 0], end > 0 ? Math.PI / 2 : -Math.PI / 2);
  // The main screen in its housing. Returns the housing's extents.
  function mainScreen(end, { lip = 0.8, deep = 0.4, thick = 5, body = P.steel, face = P.dark, wings = [], gap = 0.5 } = {}) {
    const F = screenFrame(end), { w, h, z } = SCREEN;
    const left = wings.map((c) => c(F, -1)), right = wings.map((c) => c(F, 1)).reverse();
    const box = housing(F, 0, -deep, thick, z - h / 2, h, [...left, [w, board(F)], ...right], { lip, gap, deep, body, face });
    screens[end > 0 ? 0 : 1] = { at: F.P(0, 0, z), w, h, facing: [0, -end, 0] };
    return { F, ...box, y: -deep, back: thick };
  }
  const wing = (name = "wing", k = 0) => (F, s) => [SCREEN.h * aspect(name), sign(F, name, (s > 0 ? 1 : 0) + k)];
  // A small live board.
  function auxBoard(F, x, y, z, w = 20, o = {}) {
    return housing(F, x, y, y + 1.5, z, w / 8, [[w, board(F, "strip")]], { lip: 0.35, deep: 0.2, ...o });
  }
  function adBoard(F, x, y, z, h, name = "ad", i = 0, o = {}) {
    return housing(F, x, y, y + 1, z, h, [[h * aspect(name), sign(F, name, i, o.mode ?? M.video, o.gain)]], { lip: 0.3, deep: 0.15, ...o });
  }

  // ---- Lights, flags, dressing -------------------------------------------------------
  function lampBank(F, x, y, z, w, h, { power = 1, cols = Math.round(w / 1.1), rows = Math.max(1, Math.round(h / 1.1)), body = P.steel } = {}) {
    return housing(F, x, y, y + 0.8, z, h, [[w, lampFace(F, cols, rows, power, power >= 1 ? 2.4 : 1.6)]], { lip: 0.2, deep: 0.15, body });
  }
  // A frame at p facing midfield.
  const facing = (p) => frame([p[0], p[1], 0], Math.atan2(p[1] - MID_Y, p[0] - CENTER_X));
  function mainBank(i, p, { w = 12, h = 4.4, body, yaw } = {}) {
    const F = yaw === undefined ? facing(p) : frame([p[0], p[1], 0], yaw);
    lampBank(F, 0, 0, p[2] - h / 2, w, h, { power: 1, body });
    banks[i] = { at: [...p], yaw: BANK_DIRS[i].yaw, elev: BANK_DIRS[i].elev };
    return F;
  }
  // A free-standing light tower.
  function lightTower(p, { foot = 0, m = P.white, w = 13, h = 6, i = -1, style = "mast" } = {}) {
    const F = facing(p), z = p[2];
    use(m);
    if (style === "lattice") {
      const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [F.P(a * 2.6, 2 + b * 2.6, foot), F.P(a * 1, 2 + b * 1, z)]);
      for (let k = 0; k < 4; k++) {
        const [a0, a1] = c[k], [b0, b1] = c[(k + 1) % 4];
        B.bar(a0, a1, 0.25, 5);
        const n = Math.round((z - foot) / 5);
        for (let j = 0; j < n; j++) B.bar(lerp(j % 2 ? a0 : b0, j % 2 ? a1 : b1, j / n), lerp(j % 2 ? b0 : a0, j % 2 ? b1 : a1, (j + 1) / n), 0.1, 3);
      }
    } else {
      B.bar(F.P(0, 2, foot), F.P(0, 2, z + h / 2), 1.3, 10, 0.7);
      F.beam([-w / 2, 1.2, z - h / 2 - 0.6], [w / 2, 1.2, z - h / 2 - 0.6], 1.6, 0.3);
      for (const s of [-1, 1]) F.bar([0, 2, z - h - 6], [s * w * 0.4, 1.2, z - h / 2 - 0.6], 0.25, 5);
    }
    if (i >= 0) mainBank(i, p, { w, h }); else lampBank(F, 0, 0, z - h / 2, w, h, { power: 0.8 });
    use(P.steel); F.box(-w / 2, w / 2, 0.8, 2.2, z - 0.3, z + 0.3, { rear: true });
    return F;
  }
  function flag(p, { pole = 6, len = 3, tall = 2, k = flags.length } = {}) {
    use(P.alu); B.bar(p, [p[0], p[1], p[2] + pole], 0.09, 4);
    flags.push({ at: [p[0], p[1], p[2] + pole - 0.1], len, tall, color: k % 3 === 1 ? P.flag2 : k % 3 === 2 ? [0.7, 0.7, 0.7] : P.flag, trim: P.flag2, kind: "flag" });
  }
  // A banner hanging from z, seen from both sides.
  function banner(F, x, y, z, h = 6, i = 0, hang = 0) {
    const w = h / 2, uv = signUV("banner", i), e = ex(M.cloth, 0.3, rnd());
    F.card(signs, x - w / 2, x + w / 2, y, z - h, z, uv, e);
    signs.quad(F.P(x + w / 2, y, z - h), F.P(x - w / 2, y, z - h), F.P(x - w / 2, y, z), F.P(x + w / 2, y, z), uv, e);
    use(P.steel); F.bar([x - w / 2 - 0.1, y, z + 0.05], [x + w / 2 + 0.1, y, z + 0.05], 0.06, 4);
    if (hang) for (const s of [-0.35, 0.35]) F.bar([x + s * w, y, z], [x + s * w, y, z + hang], 0.03, 3);
  }
  function speakers(F, x, y, z, hang = 3) {
    use(P.steel); F.bar([x, y, z], [x, y, z + hang], 0.05, 3);
    for (let k = 0; k < 6; k++) {
      const zz = z - k * 0.55, yy = y + k * k * 0.025;
      B.use([0.05, 0.05, 0.055], K.grille);
      F.box(x - 0.8, x + 0.8, yy - 0.5, yy + 0.5, zz - 0.5, zz, { rear: true });
    }
  }
  // A blob of foliage.
  function blob(G, c, r, sq = 0.8, n = 7) {
    const rings = [];
    for (let j = 0; j <= 4; j++) {
      const v = -Math.PI / 2 + (j / 4) * Math.PI, ring = [];
      for (let i = 0; i <= n; i++) {
        const a = ((i % n) / n) * Math.PI * 2, q = j === 0 || j === 4 ? 0 : r * (0.85 + 0.3 * Math.sin(i * 12.9 + j * 7.1 + c[0]));
        ring.push([c[0] + Math.cos(a) * Math.cos(v) * q, c[1] + Math.sin(a) * Math.cos(v) * q, c[2] + Math.sin(v) * r * sq]);
      }
      rings.push(ring);
    }
    G.sheet(rings, (j, i, p) => (j === 0 ? sub(rings[1][i], c) : sub(p, c)), { ao: (j) => 0.5 + j * 0.13 });
  }
  function tree(p, h = 8, { kind = "round", G = B, c = [0.06, 0.11, 0.035] } = {}) {
    G.use([0.12, 0.09, 0.07], K.wood);
    if (kind === "palm") {
      const lean = [Math.sin(p[0]) * 0.8, Math.cos(p[1]) * 0.8, 0], top = add(add(p, lean), UP, h);
      G.tube([p, add(add(p, lean, 0.3), UP, h / 2), top], (u) => 0.3 - 0.12 * u, 5);
      G.use(c, K.leaf);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * 6.283 + p[0], d = [Math.cos(a), Math.sin(a), 0], s = [-d[1], d[0], 0], L = h * 0.38;
        const m = add(add(top, d, L * 0.5), UP, 0.6), e = add(add(top, d, L), UP, -1.4);
        for (const hint of [UP, DOWN]) {
          G.face(top, add(m, s, 0.6), e, add(m, s, -0.6), hint);
        }
      }
      return;
    }
    G.bar(p, add(p, UP, h * 0.5), h * 0.035, 5);
    G.use(c, K.leaf);
    if (kind === "pine") {
      for (let k = 0; k < 3; k++) G.bar(add(p, UP, h * (0.2 + k * 0.22)), add(p, UP, h * (0.62 + k * 0.19)), h * (0.26 - k * 0.06), 7, 0.01);
      return;
    }
    blob(G, add(p, UP, h * 0.68), h * 0.3);
    blob(G, add(p, [h * 0.15, h * 0.08, h * 0.55]), h * 0.22);
  }

  // ---- Roofs -------------------------------------------------------------------------
  // A canopy along the bowl. edge(t) and backD give depths; zf(t, u) the
  // height at u = 0 (back) .. 1 (edge).
  function canopy(t0, t1, { backD, edge, zf, bay = 16, K: nk = 6, sub: ns = 3, skin, top = P.white, rim = P.white, rimH = 1.4, truss = P.alu, depth = 2.5, belly = 0, lights = true, foot, closed = true, hangers = true, thick = 0.4, accent = P.trim, purlins = true, chord = 0.36, hangAt = 0.6, hangIf, cast = true, lightIf }) {
    const bs = bays(t0, t1, backD - 10, bay);
    const Pt = (t, u, dz = 0) => at(t, mix(backD, edge(t), u), zf(t, u) + dz);
    bs.forEach((b, bi) => {
      const G = [], Gt = [];
      for (let k = 0; k <= nk; k++) {
        const r = [], r2 = [];
        for (let j = 0; j <= ns; j++) {
          const u = k / nk, s = j / ns, t = mix(b.a, b.b, s), dz = belly * Math.sin(s * Math.PI) * Math.sin(u * Math.PI);
          r.push(Pt(t, u, dz)); r2.push(Pt(t, u, dz + thick));
        }
        G.push(r); Gt.push(r2);
      }
      const len = runAt(b.a, b.b, backD - 10), span = backD - edge((b.a + b.b) / 2);
      const shade = cast ? undefined : { cast: false };
      for (let k = 0; k < nk; k++) {
        use(skin(k / nk, bi, k), shade);
        B.sheet([G[k], G[k + 1]], DOWN, { uv: (j, i) => [(bi + i / ns) * len, ((k + j) / nk) * span] });
      }
      use(top, shade); B.sheet(Gt, UP);
      // Leading edge.
      for (let j = 0; j < ns; j++) {
        const a = mix(b.a, b.b, j / ns), c = mix(b.a, b.b, (j + 1) / ns);
        const e0 = Pt(a, 1), e1 = Pt(c, 1), i0 = inward(a), i1 = inward(c);
        const o = (p, n, f2, dz) => [p[0] + n[0] * f2, p[1] + n[1] * f2, p[2] + dz];
        use(rim);
        B.face(o(e0, i0, 0.3, -rimH * 0.4), o(e1, i1, 0.3, -rimH * 0.4), o(e1, i1, 0.3, thick * 0.6), o(e0, i0, 0.3, thick * 0.6), i0);
        B.face(o(e0, i0, 0.3, thick * 0.6), o(e1, i1, 0.3, thick * 0.6), o(e1, i1, 0, thick), o(e0, i0, 0, thick), UP);
        use(accent); B.face(o(e0, i0, 0, -rimH * 0.7), o(e1, i1, 0, -rimH * 0.7), o(e1, i1, 0.3, -rimH * 0.4), o(e0, i0, 0.3, -rimH * 0.4), [i0[0], i0[1], -1]);
        const q0 = Pt(a, 1 - 2.2 / span, -rimH * 0.7), q1 = Pt(c, 1 - 2.2 / span, -rimH * 0.7);
        if (lights && span > 12 && (!lightIf || lightIf(a))) { B.use([0.5, 0.5, 0.5], K.lamp, { glow: 1.4 }); B.face(q0, q1, o(e1, i1, 0, -rimH * 0.7), o(e0, i0, 0, -rimH * 0.7), DOWN, { uv: [0, 0, Math.max(1, Math.round(dist(q0, q1) / 1.2)), 1] }); }
        else { use(P.steel); B.face(q0, q1, o(e1, i1, 0, -rimH * 0.7), o(e0, i0, 0, -rimH * 0.7), DOWN); }
        use(P.steel); B.face(q0, q1, Pt(c, 1 - 2.2 / span), Pt(a, 1 - 2.2 / span), outward(a));
        use(rim); B.face(Pt(a, 0), Pt(c, 0), Pt(c, 0, thick), Pt(a, 0, thick), outward(a));
      }
      const m = (b.a + b.b) / 2;
      if (purlins && truss) {
        use(truss);
        for (let k = 1; k < nk; k += 1) if (k % 2 === 0 || nk < 5) for (let j = 0; j < ns; j++) B.bar(add(G[k][j], DOWN, 0.3), add(G[k][j + 1], DOWN, 0.3), 0.16, 4);
        if (bi % 2 === 0) for (let k = 0; k + 1 < nk; k += 2) B.bar(add(G[k][0], DOWN, 0.5), add(G[Math.min(nk, k + 2)][ns], DOWN, 0.5), 0.06, 3);
      }
      if (lights && span > 12 && bi % 3 === 1 && (!lightIf || lightIf(m))) { const c = Pt(m, 0.97, -rimH); lamps.push({ at: c, aim: norm(sub([CENTER_X, MID_Y, 0], c)), w: 4, h: 1.2, cols: 4, rows: 1, power: 0.4, draw: "glare" }); }
      if (truss) {
        const one = (t) => {
          use(truss);
          const sp = backD - edge(t), n = Math.max(2, Math.round(sp / 5)), hi = [], lo = [];
          for (let k = 0; k <= n; k++) { const u = (k / n) * 0.93; hi.push(Pt(t, u, -0.35)); lo.push(Pt(t, u, -0.6 - depth * Math.sin(Math.min(1, 0.25 + u) * Math.PI * 0.95) * Math.min(1, sp / 25))); }
          B.truss(hi, lo, chord, chord * 0.45, 5);
          if (foot) { const f0 = foot(t); B.bar(f0, lo[1] || lo[0], 0.55, 6, 0.45); if (lo[3]) B.bar(add(f0, UP, 0.6), lo[3], 0.25, 5); }
        };
        if (bi || closed) one(b.a + 0.01);
        if (bi === bs.length - 1 && closed) one(b.b - 0.01);
      }
      if (hangers && span > 18 && (!hangIf || hangIf(m))) {
        const p = Pt(m, hangAt), F = frame(p, normalAt(m));
        if (bi % 2) banner(F, 0, 0, p[2] - 4, 7.5, bi >> 1, 4); else speakers(F, 0, 0, p[2] - 4, 4);
      }
    });
    if (closed) for (const [e, dir] of [[t0, -1], [t1, 1]]) for (let k = 0; k < nk; k++) {
      use(rim); B.face(Pt(e, k / nk), Pt(e, (k + 1) / nk), Pt(e, (k + 1) / nk, thick), Pt(e, k / nk, thick), dir > 0 ? along(e) : back(e));
    }
    return { Pt, bays: bs, zAt: (t, d) => zf(t, clamp((backD - d) / (backD - edge(t)))) };
  }

  // ---- Scenery -----------------------------------------------------------------------
  // Ground beyond the stadium, and what stands on it. Drawn apart, casts no shadow.
  function ground(c = [0.07, 0.08, 0.06], { water } = {}) {
    const R0 = 60, n = 32;
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * PERIMETER, a1 = ((i + 1) / n) * PERIMETER;
      const p = (t, d) => at(t, d, -0.5);
      const mid = at((a0 + a1) / 2, 200);
      const wet = water && water(mid);
      far.use(c, K.hill); far.face(p(a0, 20), p(a1, 20), p(a1, R0 + 60), p(a0, R0 + 60), UP);
      if (wet) far.use([0.03, 0.05, 0.07], K.water); else far.use(c, K.hill);
      far.face(p(a0, R0 + 60), p(a1, R0 + 60), p(a1, 700), p(a0, 700), UP);
    }
  }
  // A cluster of towers around bearing `a` (radians) at distance r.
  function skyline(a, r, { n = 26, spread = 0.5, h = 90, c = [0.3, 0.32, 0.35] } = {}) {
    for (let i = 0; i < n; i++) {
      const q = (rnd() - 0.5) * 2, ang = a + q * spread, rr = r + rnd() * 160;
      const x = CENTER_X + Math.cos(ang) * rr, y = MID_Y + Math.sin(ang) * rr;
      const H = h * (0.3 + 0.7 * rnd()) * (1 - 0.6 * Math.abs(q)), w = 10 + rnd() * 12, dd = 10 + rnd() * 10;
      const F = TF.frame([x, y, 0], ang + (rnd() - 0.5) * 0.8);
      const col = mix3(scale(c, 0.6 + rnd() * 0.7), rnd() < 0.3 ? [0.35, 0.28, 0.22] : [0.2, 0.26, 0.33], 0.4);
      far.use(col, K.tower); F.box(-w, w, -dd, dd, -1, H, { bot: false, top: false });
      far.use(scale(col, 0.7), K.paint); F.top(-w, w, -dd, dd, H);
      const k = rnd();
      if (k < 0.35) { far.use(col, K.tower); F.box(-w * 0.6, w * 0.6, -dd * 0.6, dd * 0.6, H, H * 1.18, { bot: false }); }
      else if (k < 0.5) { far.use(scale(col, 0.8), K.steel); far.bar([x, y, H], [x, y, H * 1.3], w * 0.5, 4, 0.5); }
    }
  }
  // Ridges around the horizon between bearings a0 and a1.
  function hills(a0, a1, r, h, { c = [0.16, 0.15, 0.1], peaks = 0, n = 48, snow = false } = {}) {
    const ph = rnd() * 10, G = [[], [], []];
    for (let i = 0; i <= n; i++) {
      const u = i / n, a = mix(a0, a1, u), env = Math.sin(u * Math.PI) ** 0.5;
      let z = 0.55 + 0.25 * Math.sin(u * 9 + ph) + 0.15 * Math.sin(u * 23 + ph * 2) + 0.08 * Math.sin(u * 51 + ph);
      if (peaks) z = z * 0.6 + 0.6 * Math.abs(Math.sin(u * peaks * Math.PI + ph)) ** 2 + 0.1 * (rnd() - 0.5);
      z *= h * env;
      const p = (rr, zz) => [CENTER_X + Math.cos(a) * rr, MID_Y + Math.sin(a) * rr, zz];
      G[0].push(p(r - 120, -2)); G[1].push(p(r - 40, z * 0.55)); G[2].push(p(r + (rnd() - 0.5) * 30, z));
    }
    const hint = (j, i, p) => [CENTER_X - p[0], MID_Y - p[1], 200];
    far.use(c, K.hill); far.sheet([G[0], G[1]], hint, { flat: !!peaks });
    far.use(snow ? [0.6, 0.62, 0.66] : scale(c, 1.1), K.hill); far.sheet([G[1], G[2]], hint, { flat: !!peaks });
  }
  function treeline(a0, a1, r, n = 40, o = {}) {
    for (let i = 0; i < n; i++) {
      const a = mix(a0, a1, (i + rnd()) / n), rr = r + rnd() * 60;
      tree([CENTER_X + Math.cos(a) * rr, MID_Y + Math.sin(a) * rr, -1], 14 + rnd() * 12, { G: far, ...o });
    }
  }

  return Object.assign(S, { arc, ex, sign, board, pane, solid, lampFace, row, rowW, housing, arcGlass, ribbon, rail, arcRail, band, stand, standArc, standIn, portal, seating, fieldWall, tunnel, suites, upperDeck, cheekWall, screenFrame, mainScreen, wing, auxBoard, adBoard, lampBank, facing, mainBank, lightTower, flag, banner, speakers, blob, tree, canopy, ground, skyline, hills, treeline });
}
