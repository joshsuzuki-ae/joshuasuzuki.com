// Cauldron: a steep, loud, open-air bowl. A club ring runs unbroken
// round the field, the upper decks rise and fall in one saddle under a
// crown of curved ribs, and each board is built into the end stands
// under a swept brow of floodlights.
import { PERIMETER, at, normalAt, EAST, NORTH, WEST, SOUTH, bays, grow } from "./bowl.js";
import { K, mix, smooth, clamp, UP, DOWN } from "./kit.js";
import { tier, grey, dye, bankAt, M } from "./parts.js";
import { sideSpan, endSpan, lowerBowl, walk, deckOver, scenery, MEMBRANE, boardWing, boxTruss } from "./common.js";
import { spline, ribbonBand, rib, girderAlong, flowRim, liveFascia, prow, colonnade, arcSign, array } from "./forms.js";

export const sceneryKind = "hills";
export const palette = () => ({
  seat: dye((a) => a.map((v) => Math.min(0.3, v * 0.55 + 0.015))),
  seat2: dye((a) => a.map((v) => Math.min(0.2, v * 0.3 + 0.03))),
  conc: [grey(0.3, 0.05), K.concrete],
  portal: [grey(0.32, 0.04), K.concrete],
});
const CHAR = [[0.075, 0.078, 0.086], K.panel];
const BONE = [[0.6, 0.59, 0.56], K.panel];
const STEEL = [[0.52, 0.52, 0.52], K.steel];
const LOUVRE = [[0.16, 0.16, 0.17], K.slat];

export function* build(S, v) {
  const { B, T, P, use } = S;
  const fins = [P.trim[0], K.fins], slats = [P.trimD[0], K.slat];
  const { cD, z } = lowerBowl(S, { rows: 24, rise: 0.46, walk: 3.0, tunnel: { style: "arch", body: [grey(0.36, 0.05), K.concrete] }, wall: { cap: [grey(0.4, 0.04), K.concrete], railStyle: 1 } });
  yield;

  // ---- The ring: suites, a live fascia and a club tier all the way round.
  const zA = S.suites(0, PERIMETER, cD, z, { floors: 1, fh: 4.0, lip: 1.6, slab: BONE, people: true });
  const C = tier({ d0: cD - 1.0, z0: zA + 3.2, rows: 6, rise: 0.6 });
  const fd = cD - 1.6;
  liveFascia(S, 0, PERIMETER, fd, zA, C.z0 - 0.2, { face: "strip", lip: 0.3, m: CHAR, pick: (i) => [0, 1, 3, 4, 5, 7, 8, 9][i % 8] });
  use(P.trim); T.strip(0, PERIMETER, fd, C.z0 - 0.2, fd, C.z0 + 0.3);
  use(P.steel); T.strip(0, PERIMETER, fd, C.z0 + 0.3, C.d0, C.z0 + 0.3);
  use(P.riser); T.strip(0, PERIMETER, C.d0, C.z0 + 0.3, C.d0, C.z0);
  S.arcRail(0, PERIMETER, fd + 0.25, C.z0 + 0.3, 0.85, 2);
  yield;
  S.seating(C, 0, PERIMETER, { upper: true, w: 14, portals: 0, club: (s) => !s.curved && (s.leg === 0 || s.leg === 4) && s.k > 0 && s.k < s.n - 1 });
  const sd = C.dEnd + 2.2, zc = walk(S, C, 0, PERIMETER, sd);

  yield;
  // ---- Upper decks ----
  const reach = 62, rims = {};
  let U, top;
  for (const c of [EAST, WEST]) {
    const [a, b] = sideSpan(c, reach), hl = (b - a) / 2;
    const zC = S.suites(a, b, sd, zc, { floors: 2, fh: 4.2, lip: 1.5, slab: BONE, accent: P.trim, people: true });
    const m2 = sd + 3;
    use(P.floor); T.deck(a, b, sd, m2, zC);
    U = deckOver(zC, m2, { d0: sd - 3, rows: 28, rise: 0.66, clear: 1.8 });
    U.cheek = [grey(0.16), K.concrete]; U.cheekUp = 0.9;
    const rowsAt = (t) => mix(28, 14, smooth(0.4, 1.0, Math.abs(t - c) / hl));
    const D = S.upperDeck(U, a, b, { meet: m2, base: zC, lipM: P.trim, cheek: BONE, soffit: P.soffit, flankM: fins, backH: 0, w: 11, portals: 3, portalRow: 8, front: "slim", fascia: CHAR, ribbonO: { game: true, gain: 0.85, pick: (i) => [2, 6, 0, 7, 4, 3][i % 6] }, rowsAt, tint: (s) => (s.k % 2 ? P.seat2 : null) });
    const R = rims[c] = flowRim(S, U, D.secs, { h: 4.2, m: slats, cap: BONE, stripe: P.trim, soft: 10, th: 1.2 });
    top = R.zAt(c);

    // Raking walls finish each end of the deck.
    for (const [t, dir] of [[a, -1], [b, 1]]) {
      const d1 = R.dAt(t) + 1.6;
      const E = prow(S, t, dir, { d0: C.dEnd + 0.3, z0: U.z0 + 2.6, d1, z1: R.zAt(t) + 0.6, foot: zc, w: 2.6, m: BONE, side: fins, edge: P.trim, nose: 3, fins: 5 });
      S.flag(E.at(d1 - 1), { pole: 9, len: 4, tall: 2.6 });
    }

    yield;
    // ---- Crown: curved ribs carrying a deep girder of floodlights ----
    const [l0, l1] = sideSpan(c, 52), lh = (l1 - l0) / 2;
    const env = (t) => { const q = clamp(Math.abs(t - c) / lh); return Math.pow(1 - q * q * q, 0.7); };
    const gD = (t) => R.dAt(t) - 3 - 18 * env(t), gZ = (t) => R.zAt(t) + 3 + 11 * env(t);
    rims[c].gD = gD; rims[c].gZ = gZ;
    girderAlong(S, l0, l1, (t) => [gD(t), gZ(t)], { w: (u) => 1.2 + 1.6 * Math.sin(u * Math.PI), h: (u) => 1.0 + 2.4 * Math.pow(Math.sin(u * Math.PI), 0.7), m: BONE, mats: { under: CHAR, face: P.trim }, bevel: 0.5, n: 70 });
    // A second, slimmer chord under the girder, joined by webs.
    const [k0, k1] = sideSpan(c, 30);
    const low = (t) => [gD(t) + 1.5, gZ(t) - 1.5 - 4.5 * smooth(0, 30, Math.min(t - k0, k1 - t))];
    girderAlong(S, k0, k1, low, { w: 0.9, h: 0.9, m: STEEL, n: 50 });
    const bs = bays(l0, l1, 50, 12);
    const ts = [...bs.map((s) => s.a), l1];
    use(STEEL);
    const ws = Array.from({ length: 41 }, (_, k) => mix(k0, k1, k / 40));
    for (let k = 0; k + 1 < ws.length; k++) {
      const [p, q] = k % 2 ? [ws[k + 1], ws[k]] : [ws[k], ws[k + 1]], [ld, lz] = low(p);
      B.bar(at(p, ld, lz), at(q, gD(q) + 0.5, gZ(q) - 1), 0.2, 4);
    }
    // Membrane between the ribs.
    const backOf = (t) => [R.dAt(t) + 2.5, R.zAt(t) + 2 + 5 * env(t)];
    const skin = (t, u, dz = 0) => { const [d1, z1] = backOf(t); return at(t, mix(gD(t) + 0.8, d1, u), mix(gZ(t) + 0.6, z1, u) + 2.2 * env(t) * Math.sin(u * Math.PI) + dz); };
    bs.forEach((s, i) => {
      const G = [];
      for (let j = 0; j <= 6; j++) G.push([0, 0.25, 0.5, 0.75, 1].map((f) => skin(mix(s.a, s.b, f), j / 6, 1.1 * Math.sin(f * Math.PI) * Math.sin((j / 6) * Math.PI))));
      use(MEMBRANE(i % 2 ? 0.35 : 0.6, [0.62, 0.61, 0.58])); B.sheet(G, DOWN);
      use(BONE); B.sheet(G.map((r) => r.map((p) => [p[0], p[1], p[2] + 0.4])), UP);
      const tm = (s.a + s.b) / 2;
      if (env(tm) > 0.55) {
        const F = T.frameAt(tm, gD(tm) - 2.4);
        S.lampBank(F, 0, 0, gZ(tm) - 0.9, Math.min(8, s.w * 0.6), 2.0, { power: i % 2 ? 0.5 : 0.3 });
        if (i % 2 === 0 && env(tm) > 0.8) { const p = skin(tm, 0.45); S.banner(T.frameAt(tm, mix(gD(tm), backOf(tm)[0], 0.45)), 0, 0, p[2] - 2, 7, i >> 1, 2); }
      }
    });
    ts.forEach((t, i) => {
      const tt = clamp(t, l0 + 0.3, l1 - 0.3), d0 = R.dAt(tt), z0 = R.zAt(tt), e = env(tt), [d1, z1] = backOf(tt);
      // Each rib climbs out of the rim, arches over the skin and hooks down to the girder.
      const pts = [[d0 + 3.5, z0 - 14], [d0 + 4.5, z0 - 2], [d1 + 0.5, z1 + 1.5 + 2 * e], [mix(gD(tt), d1, 0.55), mix(gZ(tt), z1, 0.55) + 2.5 + 3.5 * e], [gD(tt) - 0.5, gZ(tt) + 1.5], [gD(tt) - 2.2, gZ(tt) - 0.5]];
      rib(S, tt, pts, { w: 1.1, h: (u) => mix(2.6, 0.7, u), m: BONE, mats: { low: i % 2 ? P.trim : BONE, high: i % 2 ? P.trim : BONE } });
      use(STEEL); B.bar(at(tt, d0 + 1.5, z0 - 1), skin(tt, 0.5, -0.3), 0.3, 5);
    });
    yield;
    for (const s of D.secs) { const t = (s.a + s.b) / 2; if (Math.abs(t - c) > lh + 0.5) S.flag(at(t, R.dAt(t) + 0.4, R.zAt(t)), { pole: 8, len: 3.6, tall: 2.4 }); }
  }

  // Main banks ride on the girder.
  for (let i = 0; i < 4; i++) {
    const b = bankAt(i, 40), R = rims[b.p[0] > 26 ? EAST : WEST];
    const d = R.gD(b.t) - 1.5, zz = Math.min(70, R.gZ(b.t) + 6), p = at(b.t, d, zz);
    const F = S.mainBank(i, p, { w: 15, h: 5.5, yaw: normalAt(b.t) });
    use(BONE);
    for (const s of [-1, 1]) B.tube(spline([F.P(s * 3, 2.5, R.gZ(b.t) - 0.5), F.P(s * 4.5, 2.0, zz - 4), F.P(s * 6, 1.4, zz + 1)], 5), (u) => 0.7 - 0.35 * u, 8);
    use(P.trim); F.box(-8.2, 8.2, -0.3, 1.2, zz - 3.7, zz - 3.1, { rear: true });
  }

  // ---- Ends ----
  for (const [end, c] of [[1, NORTH], [-1, SOUTH]]) {
    const [a0, b0] = endSpan(c, 90 - reach), e = 4.2 / grow(a0 + 1, 42), a = a0 + e, b = b0 - e;
    use(P.floor); T.deck(a0, b0, sd, 48, zc, 10);
    // Seats climb behind the board and meet the piers.
    const G = tier({ d0: 46, z0: zc + 5, rows: 24, rise: 0.66 });
    G.cheek = [grey(0.16), K.concrete]; G.cheekUp = 0.9;
    const secs = S.seating(G, a, b, { upper: true, w: 12, portals: 0, rowsAt: (t) => mix(14, 24, smooth(12, 26, Math.abs(t - c))) });
    colonnade(S, a, b, G.d0, zc, G.z0 - G.rise, { bay: 11, m: CHAR, pier: 1.2, head: 0.8, fill: (p, q, d, y0, y1, i) => { if (i % 3 === 1) arcSign(S, p, q, d, y0, y1, "ad", i, { m: CHAR }); else S.arcGlass(p, q, d, y0, y1, 2); } });
    for (const [t, dir] of [[a, -1], [b, 1]]) S.cheekWall(G, t, dir, { r1: (dir < 0 ? secs[0] : secs[secs.length - 1]).rows, foot: zc, m: CHAR });
    const R2 = flowRim(S, G, secs, { h: 4, m: slats, cap: BONE, stripe: P.trim });
    for (let k = 0; k < 13; k++) { const t = mix(a + 2, b - 2, k / 12); if (Math.abs(t - c) > 14) S.flag(at(t, R2.dAt(t) + 0.4, R2.zAt(t)), { pole: 8 }); }
    board(S, end, zc, { fins, slats });
    yield;
  }
  scenery(S, v.scenery, Math.PI / 2 - 0.3, { water: v.water });
  return { top: Math.round(top), depth: 68 };
}

// The main screen between two turned wings, set in a wall of raking
// fins under one long swept brow.
function board(S, end, zc, { fins, slats }) {
  const { P, use } = S;
  const k = end > 0 ? 0 : 2;
  const R = S.mainScreen(end, { lip: 0.8, body: CHAR, thick: 5 });
  const F = R.F, X = R.x1;
  // A team-colored frame stepped back round the housing.
  use(P.trim);
  F.box(-X - 0.9, X + 0.9, R.y + 0.7, R.back + 0.5, R.z0 - 0.9, R.z1 + 0.9, { front: false, rear: true });
  F.opening(-X - 0.9, X + 0.9, R.z0 - 0.9, R.z1 + 0.9, -X, X, R.z0, R.z1, R.y + 0.7, 0, () => {});
  use(P.accent); F.box(-X + 1, X - 1, R.y - 0.4, R.y, R.z1 - 0.5, R.z1 - 0.15);

  // Plinth of louvres under the screen.
  use(LOUVRE); F.box(-X - 2, X + 2, 1.2, 9.4, zc - 1, R.z0 - 0.9, { bot: false });

  // Crest.
  const cr = S.housing(F, 0, R.y + 0.3, 4, R.z1 + 1.4, 2.5, [[40, S.sign(F, "crest", end > 0 ? 0 : 1, M.video, 0.95)]], { lip: 0.3, deep: 0.15, body: CHAR });

  // The brow: one sweep over screen and wings, lifting at its tips.
  const zb = cr.z1 + 2.6, span = 44;
  const browZ = (x) => { const u = Math.abs(x) / span; return zb + 1.4 * (1 - u * u) - 5 * smooth(0.42, 1, u); };
  const browY = (x) => 1.5 - 7 * smooth(18, span, Math.abs(x));
  const path = Array.from({ length: 25 }, (_, j) => { const x = mix(-span, span, j / 24); return [x, browZ(x), browY(x)]; });
  const taper = (u) => 1 - smooth(0.72, 1, Math.abs(u * 2 - 1));
  ribbonBand(S, F, path, { w: (u) => 0.5 + 2.3 * taper(u), deep: (u) => 3 + 6 * taper(u), m: BONE, face: P.trim, edge: BONE, inner: CHAR, outer: BONE, n: 3, bevel: 0.45 });
  // A second, slimmer blade under it.
  ribbonBand(S, F, path.slice(3, 22).map(([x, z, y]) => [x, z - 2.3, y + 1.2]), { w: (u) => 0.3 + 0.5 * Math.sin(u * Math.PI), deep: 5, m: BONE, face: P.trim2, n: 3, bevel: 0.1 });
  // Floodlights riding the brow.
  for (const x of [-18, -9, 0, 9, 18]) {
    const z = browZ(x) + 1.3;
    use(P.steel); for (const o of [-2.5, 2.5]) F.box(x + o - 0.2, x + o + 0.2, 1.6, 2.0, z - 0.5, z + 0.8, { top: false, bot: false });
    S.lampBank(F, x, 1.0, z + 0.9, 7.2, 2.6, { power: 0.6 });
  }
  // Open steel between crest and brow.
  boxTruss(S, Array.from({ length: 15 }, (_, j) => { const x = mix(-21, 21, j / 14); return F.P(x, 3.2, browZ(x) - 1.0); }), 2.0, 1.3, { m: STEEL, r: 0.22, side: F.H(0, 1) });
  use(CHAR); F.box(-X, X, 4.6, 8, R.z1, cr.z1, { bot: false, rear: true });

  for (const s of [-1, 1]) {
    const W = boardWing(S, { ...R, x1: X + 0.9 }, s, { turn: 0.22, h: 17, i: k, body: CHAR, lip: 0.7, thick: 4, dz: 0.5 });
    const G = W.G, o = Math.abs(W.out);
    // Louvred panels fill above and below the wing.
    use(slats); G.box(s * 0.3, s * (o - 0.3), 0.8, 3.6, zc - 1, W.z0, { top: false, bot: false, rear: true });
    use(LOUVRE); G.box(s * 0.3, s * (o - 0.3), 1.0, 3.6, W.z1, browZ(X + o / 2) - 1.5, { bot: false, rear: true });
    use(P.trim); G.box(s * o, s * (o + 0.7), 0.5, 4.4, zc - 1, browZ(X + o) - 1, { rear: true });
    use(P.accent); G.box(s * 0.6, s * (o - 0.6), -0.35, 0, W.z0 + 0.15, W.z0 + 0.45);
    // Speakers hung outside the wing.
    array(S, G, s * (o + 2.6), 0.6, W.z1 - 1, { n: 11, w: 2.6, hang: 4 });
    // Raking fins fan out behind, stepping down toward the piers.
    for (let j = 0; j < 4; j++) {
      const x = o + 5 + j * 2.4, h = W.z1 + 1 - j * 3.2, y = 1.5 + j * 1.6;
      ribbonBand(S, G, [[s * (x - 1.5), zc - 1], [s * x, mix(zc, h, 0.6)], [s * (x + 2.2), h]], { y: y + 3, w: (u) => mix(1.5, 0.6, u), deep: (u) => mix(7, 3, u), m: j % 2 ? CHAR : BONE, face: j % 2 ? P.trim : BONE, n: 4, bevel: 0.15 });
    }
    use(fins); G.slab([[s * (o + 0.7), zc - 1.5], [s * (o + 13), zc - 1.5], [s * (o + 13), W.z0 + 4], [s * (o + 0.7), W.z1 - 2]], 8, 9.5, { rear: true });
  }
  // Back of the board.
  use(slats); F.box(-X, X, 5.5, 9, R.z0 - 0.9, R.z1, { front: false, bot: false, rear: true, cell: 8 });
}
