// Sculpted pieces: bands swept along curves, solid ribs, smooth rims,
// finished deck ends and the aprons that carry a board's live strip.
import { at, grow, bays, runAt, pieces, normalAt } from "./bowl.js";
import { K, add, sub, cross, norm, dot, mix, clamp, smooth, UP, DOWN, inward, outward, along } from "./kit.js";
import { M } from "./parts.js";
import { signUV, aspect } from "./signs.js";

const val = (v, u) => (typeof v === "function" ? v(u) : v);

// A smooth path through points of any length.
export function spline(pts, n = 6) {
  const out = [], P = (i) => pts[clamp(i, 0, pts.length - 1)], dim = pts[0].length;
  for (let i = 0; i + 1 < pts.length; i++) for (let k = 0; k < n; k++) {
    const u = k / n, a = P(i - 1), b = P(i), c = P(i + 1), d = P(i + 2), q = [];
    for (let j = 0; j < dim; j++) q.push(0.5 * (2 * b[j] + (c[j] - a[j]) * u + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * u * u + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * u * u * u));
    out.push(q);
  }
  out.push([...pts[pts.length - 1]]);
  return out;
}

// A solid swept along a path of world points. Its section is a chamfered
// rectangle `w` across (along `side`) and `h` deep; both may vary with
// 0..1 along the path. `mats` may dress single faces: `low` and `high`
// (against and along `side`), `right` and `left` (along and against
// tangent × side), `edge`, `cap`.
export function loft(S, path, { w = 1, h = 1, side = [1, 0, 0], m = S.P.white, mats = {}, bevel = 0.2, caps = true, off = 0 } = {}) {
  const n = path.length, B = S.B;
  const T = path.map((p, i) => norm(sub(path[Math.min(n - 1, i + 1)], path[Math.max(0, i - 1)])));
  const secs = path.map((p, i) => {
    const u = i / (n - 1), sd = typeof side === "function" ? side(u, i) : side;
    const U = norm(add(sd, T[i], -dot(sd, T[i]))), V = cross(T[i], U);
    const hw = val(w, u) / 2, hh = val(h, u) / 2, e = Math.min(bevel, hw * 0.6, hh * 0.6);
    const c = add(p, V, val(off, u));
    const q = [[-hw + e, -hh], [hw - e, -hh], [hw, -hh + e], [hw, hh - e], [hw - e, hh], [-hw + e, hh], [-hw, hh - e], [-hw, -hh + e]];
    return { c, U, V, pts: q.map(([a, b]) => add(add(c, U, a), V, b)) };
  });
  const names = ["left", "edge", "high", "edge", "right", "edge", "low", "edge"];
  for (let k = 0; k < 8; k++) {
    const k2 = (k + 1) % 8;
    S.use(mats[names[k]] || (names[k] === "edge" && (mats.edge || mats[names[(k + 1) % 8]])) || m);
    B.sheet([secs.map((s) => s.pts[k]), secs.map((s) => s.pts[k2])], (j, i) => sub(add(secs[i].pts[k], sub(secs[i].pts[k2], secs[i].pts[k]), 0.5), secs[i].c));
  }
  if (caps) {
    S.use(mats.cap || m);
    B.poly(secs[0].pts, T[0].map((v) => -v)); B.poly(secs[n - 1].pts, T[n - 1]);
  }
  return secs;
}

// A band in the elevation of frame F along [[x, z, y?], ...]: `w` thick in
// elevation, `deep` from front to back. The path is the band's middle.
export function ribbonBand(S, F, pts, { w = 1.5, deep = 3, y = 0, m = S.P.white, face, inner, outer, edge, n = 6, bevel = 0.25, caps = true, raw = false } = {}) {
  const P3 = pts.map((p) => [p[0], p[2] ?? y, p[1]]);
  const path = (raw ? P3 : spline(P3, n)).map((p) => F.P(...p));
  // side looks back from the viewer, so `low` is the front and `high` the back.
  return loft(S, path, { w: deep, h: w, side: F.H(0, 1), m, bevel, caps, mats: { low: face, left: outer, right: inner, edge } });
}

// A rib standing across the stands at t, through [[d, z], ...].
export function rib(S, t, pts, { w = 0.8, h = 1.6, m = S.P.white, n = 5, mats, bevel = 0.15, caps = true } = {}) {
  return loft(S, spline(pts, n).map(([d, z]) => at(t, d, z)), { w, h, side: along(t), m, mats, bevel, caps });
}

// A solid along the bowl through f(t) -> [d, z].
export function girderAlong(S, t0, t1, f, { w = 1.5, h = 1.5, m = S.P.white, mats, n = Math.max(4, Math.ceil((t1 - t0) / 2.5)), bevel = 0.25, caps = true } = {}) {
  const ts = Array.from({ length: n + 1 }, (_, k) => mix(t0, t1, k / n));
  // `low` looks into the bowl, `left` up, `right` down.
  const f2 = mats && { low: mats.face, right: mats.under, left: mats.top, high: mats.rear, edge: mats.edge, cap: mats.cap };
  return loft(S, ts.map((t) => { const [d, z] = f(t); return at(t, d, z); }), { w, h, side: (u, i) => outward(ts[i]), m, mats: f2, bevel, caps });
}

// A rim behind a deck whose sections vary in depth, smoothed so that it
// flows. It never cuts into a section. Returns { zAt(t), dAt(t), rAt(t) }.
export function flowRim(S, U, secs, { h = 3, m = S.P.concD, cap = S.P.concL, stripe, th = 1, foot = 0, rear = S.P.clad, soft = 8, lip = 0.3, band = 1.0 } = {}) {
  const t0 = secs[0].a, t1 = secs[secs.length - 1].b, N = Math.max(8, Math.ceil((t1 - t0) / 1.5));
  const ts = Array.from({ length: N + 1 }, (_, k) => mix(t0, t1, k / N)), dt = (t1 - t0) / N;
  const need = ts.map((t) => Math.max(...secs.filter((s) => s.a <= t + dt && s.b >= t - dt).map((s) => s.rows)));
  const R = Math.max(1, Math.round(soft / dt));
  let rs = need.map((_, i) => Math.max(...need.slice(Math.max(0, i - R), i + R + 1)));
  for (let pass = 0; pass < 3; pass++) {
    const r2 = Math.max(1, Math.round(R / 2));
    rs = rs.map((_, i) => { let s = 0, c = 0; for (let k = -r2; k <= r2; k++) { s += rs[clamp(i + k, 0, N)]; c++; } return s / c; });
  }
  rs = rs.map((r, i) => Math.max(r, need[i]));
  const rAt = (t) => { const f = clamp((t - t0) / dt, 0, N), i = Math.min(N - 1, Math.floor(f)); return mix(rs[i], rs[i + 1], f - i); };
  const dAt = (t) => U.d(rAt(t)), zAt = (t) => U.z(rAt(t) - 1) + h;
  S.use(S.P.floor);
  for (const s of secs) {
    const far = Math.max(rAt(s.a), rAt(s.b), rAt((s.a + s.b) / 2));
    if (far > s.rows + 0.01) S.T.deck(s.a, s.b, U.d(s.rows), U.d(far) + 0.3, U.z(s.rows));
  }
  // The rim runs a little past the cheek walls at its ends.
  const ext = (i) => (i === 0 ? -0.35 : i === N ? 0.35 : 0) / grow(clamp(ts[i], t0 + 0.1, t1 - 0.1), U.d(rs[i]));
  const row = (dd, dz) => ts.map((t, i) => at(t + ext(i), U.d(rs[i]) + dd, dz === null ? foot : U.z(rs[i] - 1) + dz));
  const inw = (j, i) => inward(ts[i]), outw = (j, i) => outward(ts[i]);
  const top = h - 0.5;
  if (stripe) { S.use(m); S.B.sheet([row(0, -5), row(0, top - band)], inw); S.use(stripe); S.B.sheet([row(0, top - band), row(0, top)], inw); }
  else { S.use(m); S.B.sheet([row(0, -5), row(0, top)], inw); }
  S.use(cap);
  S.B.sheet([row(0, top - 0.2), row(-lip, top)], (j, i) => add(inward(ts[i]), DOWN));
  S.B.sheet([row(-lip, top), row(-lip, h)], inw); S.B.sheet([row(-lip, h), row(th, h)], UP);
  if (rear) { S.use(rear); S.B.sheet([row(th, null), row(th, h)], outw); }
  for (const [i, dir] of [[0, -1], [N, 1]]) {
    const d = U.d(rs[i]), z = U.z(rs[i] - 1);
    S.use(cap); S.T.sideBox(ts[i] + ext(i), dir, d - lip, d + th, z - 5, z + h);
  }
  return { dAt, zAt, rAt };
}

// A fascia along the bowl whose middle on each straight run shows the
// live strip, with ribbons either side. For the front of an end level.
export function liveFascia(S, t0, t1, d, z0, z1, { face = "strip", m = S.P.dark, lip = 0.25, deep = 0.12, pick, gain = 0.95, post = 0.6 } = {}) {
  const h = z1 - z0 - 2 * lip, w = h * (face === "strip" ? 8 : 16);
  S.band(t0, t1, d, z0, z1, lip, deep, (a, b, dd, p, q) => {
    for (const s of pieces(a, b)) {
      if (!s.curved && s.len >= w + 0.2) {
        const c = (s.a + s.b) / 2, x0 = c - w / 2, x1 = c + w / 2;
        S.arc(S.live, x0, x1, dd, p, q, [0, 0, 1, 1], [5, 1, face === "strip" ? 1 : 2, 1]);
        for (const [u, v, e0, e1] of [[s.a, x0, x0 - post, x0], [x1, s.b, x1, x1 + post]]) {
          if (v - u < 0.01) continue;
          S.use(m);
          if (v - u < 6) { S.T.wall(u, v, dd, p, q); continue; }
          S.T.wall(e0, e1, dd, p, q);
          S.ribbon(u === x1 ? e1 : u, u === x1 ? v : e0, dd, p, q, { game: false, pick, gain });
        }
      } else S.ribbon(s.a, s.b, dd, p, q, { game: false, pick, gain });
    }
  }, m);
}

// The live strip hung tight under a board, where the plaza's edge can't
// hide it. Returns its extents.
export function apron(S, R, { w = 24, gap = 0.15, y = R.y - 0.3, body = S.P.steel, side, half } = {}) {
  const F = R.F, h = w / 8, z0 = R.z0 - gap - 0.3 - h;
  const cells = [];
  if (side && half) {
    const sw = half - w / 2 - 0.4;
    cells.push([sw, side(F, -1)], [w, S.board(F, "strip")], [sw, side(F, 1)]);
  } else cells.push([w, S.board(F, "strip")]);
  return S.housing(F, 0, y, R.back - 0.5, z0, h, cells, { lip: 0.3, gap: 0.4, deep: 0.15, body });
}

// A wall of bays along the bowl: each bay an inset pane or panel between
// piers, under a continuous head.
export function colonnade(S, t0, t1, d, z0, z1, { bay = 10, pier = 1.0, deep = 1.0, sill = 0, head = 0.8, m = S.P.conc, fill, kind = 2 } = {}) {
  const bs = bays(t0, t1, d, bay);
  S.use(m);
  if (head > 0) S.T.strip(t0, t1, d, z1 - head, d, z1, { v0: z1 - head, v1: z1 });
  if (sill > 0) S.T.strip(t0, t1, d, z0, d, z0 + sill, { v0: z0, v1: z0 + sill });
  bs.forEach((b, i) => {
    const e = pier / 2 / grow((b.a + b.b) / 2, d), a = b.a + e, c = b.b - e, p = z0 + sill, q = z1 - head;
    S.use(m);
    S.T.wall(b.a, a, d, p, q); S.T.wall(c, b.b, d, p, q);
    S.T.sideBox(a, 1, d, d + deep, p, q, { ao: [1, 0.6, 0.6, 1] }); S.T.sideBox(c, -1, d, d + deep, p, q, { ao: [1, 0.6, 0.6, 1] });
    S.T.under(a, c, d, d + deep, q, { ao: [1, 0.6] });
    if (sill > 0) S.T.deck(a, c, d, d + deep, p);
    if (fill) fill(a, c, d + deep, p, q, i, b); else S.arcGlass(a, c, d + deep, p, q, kind);
    S.use(m);
  });
  return bs;
}

// A sign on the bowl wall, kept to its shape inside [a, b] x [z0, z1];
// the rest of that patch takes material `m`.
export function arcSign(S, a, b, d, z0, z1, name, i = 0, { m = S.P.dark, mode = M.video, gain, pad = 0.3 } = {}) {
  const W = runAt(a, b, d), H = z1 - z0, k = aspect(name);
  const h = Math.min(H - 2 * pad, (W - 2 * pad) / k), w = h * k;
  const f = w / W, c = (a + b) / 2, x0 = c - ((b - a) * f) / 2, x1 = c + ((b - a) * f) / 2, y0 = z0 + (H - h) / 2, y1 = y0 + h;
  S.use(m);
  S.T.wall(a, b, d, z0, y0); S.T.wall(a, b, d, y1, z1); S.T.wall(a, x0, d, y0, y1); S.T.wall(x1, b, d, y0, y1);
  S.arc(S.signs, x0, x1, d, y0, y1, signUV(name, i), S.ex(mode, gain, S.rnd()));
}

// A tensile sail between four corners, dipped in the middle, seen from both sides.
export function sail(S, [a, b, c, d], { m, sag = 1.2, n = 6, cast = true } = {}) {
  const G = [];
  for (let j = 0; j <= n; j++) {
    const r = [], v = j / n;
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const p = [0, 1, 2].map((k) => mix(mix(a[k], b[k], u), mix(d[k], c[k], u), v));
      // Edges curve in toward the middle.
      const mid = [0, 1, 2].map((k) => (a[k] + b[k] + c[k] + d[k]) / 4);
      const pull = 0.12 * (Math.sin(u * Math.PI) * Math.abs(v * 2 - 1) + Math.sin(v * Math.PI) * Math.abs(u * 2 - 1));
      const q = [0, 1, 2].map((k) => mix(p[k], mid[k], pull));
      q[2] -= sag * Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
      r.push(q);
    }
    G.push(r);
  }
  S.use(m, cast ? undefined : { cast: false });
  S.B.sheet(G, DOWN);
  S.B.sheet(G.map((r) => r.map((p) => [p[0], p[1], p[2] + 0.08])), UP);
  return G;
}

// Closes the end of an upper deck with a built pier that follows the
// bowl: a raking mass from d0 to d1, `w` yards wide beyond t, its top
// climbing from z0 to z1. Its front holds stacked glass or a sign.
export function pier(S, t, dir, { d0, d1, foot, z0, z1, w = 7, m = S.P.white, side = S.P.clad, cap = S.P.trim, inset = 1.2, front = "glass", i = 0, fin = S.P.trim, fins = true, kind = 0 } = {}) {
  const T = S.T, g = grow(t + dir * 0.5, (d0 + d1) / 2);
  const ta = t - (dir * inset) / g, tb = t + (dir * w) / g, [a, b] = dir < 0 ? [tb, ta] : [ta, tb];
  const top = (d) => mix(z0, z1, (d - d0) / (d1 - d0));
  for (const [e, s] of [[a, -1], [b, 1]]) { S.use(side); T.side(e, s, [[d0, foot], [d1, foot], [d1, z1], [d0, z0]], 6); }
  // A sloping cap that overhangs all round.
  const o = 0.45 / g, A = a - o, Bq = b + o, f = d0 - 1.0, r = d1 + 0.5, th = 0.9;
  S.use(cap);
  T.sweep(A, Bq, f, top(f) + th, r, top(r) + th, UP);
  T.sweep(A, Bq, f, top(f), f, top(f) + th, inward);
  T.sweep(A, Bq, r, top(r), r, top(r) + th, outward);
  T.sweep(a, b, f, top(f), d0 + 0.6, top(d0 + 0.6), DOWN);
  for (const [e, s] of [[A, -1], [Bq, 1]]) {
    T.side(e, s, [[f, top(f)], [r, top(r)], [r, top(r) + th], [f, top(f) + th]]);
    T.sweep(Math.min(e, e - s * o), Math.max(e, e - s * o), f, top(f), r, top(r), DOWN);
  }
  S.use(side); T.rear(a, b, d1, foot, z1 + th);
  // Front, flat between the two flanks.
  const pa = at(a, d0), pb = at(b, d0), hw = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) / 2;
  const F = T.frame([(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, 0], normalAt((a + b) / 2));
  let y0 = z0;
  if (front !== "glass") {
    const sw = hw * 2 - 1.8, sh = Math.min(sw / aspect(front), (z0 - foot) * 0.6), ww = sh * aspect(front), y1 = z0 - 1.0;
    y0 = y1 - sh - 0.8;
    F.opening(-hw, hw, y0, z0, -ww / 2, ww / 2, y1 - sh, y1, 0, 0.3, S.sign(F, front, i, front === "wing" ? M.video : M.print, front === "wing" ? 0.9 : 0.35));
  }
  const n = Math.max(1, Math.round((y0 - foot) / 4.2)), fh = (y0 - foot) / n;
  for (let k = 0; k < n; k++) {
    const za = foot + k * fh;
    S.use(m);
    F.opening(-hw, hw, za, za + fh, -hw + 1.0, hw - 1.0, za + 0.9, za + fh - 0.5, 0, 0.6, S.pane(F, kind));
  }
  // Blades up both edges of the front.
  S.use(fin);
  for (const s of [-1, 1]) F.box(s * (hw - 0.75), s * (hw - 0.15), -0.9, 0, foot, z0 - 0.6, { bot: false });
  if (fins) for (let d = d0 + 1.6; d < d1 - 0.5; d += 2.0) {
    const e = 0.7 / grow(tb, d), [p, q] = dir < 0 ? [tb - e, tb] : [tb, tb + e];
    T.block(p, q, d, d + 0.4, foot, top(d) - 0.4, { back: true, top: false });
  }
  return { F, a, b, top, at: (d, dz = 0) => at((a + b) / 2, d, top(d) + th + dz) };
}

// A line array of speakers hung in a gentle curve.
export function array(S, F, x, y, z, { n = 10, w = 2.4, hang = 1.5 } = {}) {
  S.use(S.P.steel);
  F.box(x - w / 2 - 0.1, x + w / 2 + 0.1, y - 0.1, y + 1.4, z, z + 0.3, { rear: true });
  for (const s of [-0.3, 0.3]) F.bar([x + s * w, y + 0.6, z + 0.3], [x + s * w, y + 0.6, z + 0.3 + hang], 0.06, 3);
  S.use([[0.06, 0.06, 0.065], K.grille]);
  for (let k = 0; k < n; k++) {
    const zz = z - k * 0.9, yy = y + 0.012 * k * k;
    F.box(x - w / 2, x + w / 2, yy, yy + 1.3, zz - 0.82, zz - 0.04, { rear: true });
  }
}

// A slim raking wall that finishes the end of a deck: it hugs the rake
// from the deck's nose [d0, z0] to its back [d1, z1] and drops to `foot`,
// with a tall blade standing at the nose.
export function prow(S, t, dir, { d0, z0, d1, z1, foot, w = 2.4, m = S.P.white, side = S.P.clad, edge = S.P.trim, nose = 5, fins = 0, fin = S.P.white } = {}) {
  const T = S.T, g = grow(t + dir * 0.5, (d0 + d1) / 2), ta = t - (dir * 1.0) / g, tb = t + (dir * w) / g;
  const [a, b] = dir < 0 ? [tb, ta] : [ta, tb];
  const top = (d) => mix(z0, z1, (d - d0) / (d1 - d0));
  for (const [e, s] of [[a, -1], [b, 1]]) {
    S.use(side); T.side(e, s, [[d0, foot], [d1, foot], [d1, z1 - 1.2], [d0, z0 - 1.2]], 6);
    S.use(edge); T.side(e, s, [[d0, z0 - 1.2], [d1, z1 - 1.2], [d1, z1], [d0, z0]]);
  }
  S.use(m); T.sweep(a, b, d0, z0, d1, z1, UP); T.wall(a, b, d0, foot, z0); T.rear(a, b, d1, foot, z1);
  // The blade at the nose, leaning out over the stands.
  if (nose > 0) {
    const tm = (a + b) / 2;
    rib(S, tm, [[d0 + 0.4, foot], [d0 + 0.1, mix(foot, z0, 0.6)], [d0 - 0.6, z0], [d0 - 1.8, z0 + nose]], { w: (u) => mix(w + 1.3, w * 0.8, smooth(0.75, 1, u)), h: (u) => mix(2.8, 1.0, u), m, mats: { right: edge, low: edge, high: edge }, n: 5 });
  }
  S.use(fin);
  for (let k = 1; k <= fins; k++) {
    const d = mix(d0 + 2, d1, k / (fins + 1)), e = 0.6 / grow(tb, d), [p, q] = dir < 0 ? [tb - e, tb] : [tb, tb + e];
    T.block(p, q, d, d + 0.4, foot, top(d) - 1.6, { back: true });
  }
  return { a, b, top, at: (d, dz = 0) => at((a + b) / 2, d, top(d) + dz) };
}
