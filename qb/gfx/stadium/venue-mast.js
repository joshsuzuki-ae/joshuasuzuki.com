// Mast: a modern open park. A tall tower of suites under a cable-stayed
// roof on the east side, a sweeping open bowl on the west, and boards
// hung from leaning masts.
import { PERIMETER, at, from, EAST, NORTH, WEST, SOUTH, bays, grow } from "./bowl.js";
import { K, mix, smooth } from "./kit.js";
import { tier, scale } from "./parts.js";
import { sideSpan, endSpan, endT, WOOD, MEMBRANE, lowerBowl, walk, deckOver, plaza, speakerTower, boardWing, plinth, bezel, crest, blade, crown, hangBanks, flagRow, scenery, stays, bannerRow, parapet, terrace, sweptRim } from "./common.js";

export const sceneryKind = "hills";
const WHITE = [[0.62, 0.62, 0.6], K.panel];
const SILVER = [[0.4, 0.42, 0.45], K.panel, { extra: 1 }];
const HEDGE = [[0.07, 0.13, 0.04], K.hedge];

export function build(S, v) {
  const { B, T, P, use } = S;
  const finned = [scale(P.trim[0], 0.9), K.fins];
  const { cD, z } = lowerBowl(S, { tunnel: { style: "chamfer", body: [[0.46, 0.45, 0.42], K.concrete] }, wall: { cap: WHITE, railStyle: 2 } });
  // Club suites all the way round, a second floor along the sides.
  const z0 = S.suites(0, PERIMETER, cD, z, { floors: 1, fh: 4.2, lip: 1.8, slab: WHITE, ceil: WOOD, people: true });
  const reach = 62;
  const club = (a, b) => {
    const top = S.suites(a, b, cD, z0, { floors: 2, fh: 3.8, lip: 1.8, slab: WHITE, ceil: WOOD, people: true, accent: P.trim });
    for (const [t, dir] of [[a, -1], [b, 1]]) { use(SILVER); T.sideBox(t, dir, cD, cD + 4, z0, top); }
    return top;
  };

  // ---- East: club deck, suite tower, cable-stayed roof ----
  const [e0, e1] = sideSpan(EAST, reach);
  let roof;
  {
    const z1 = club(e0, e1), meet = cD + 3;
    use(P.floor); T.deck(e0, e1, cD, meet, z1);
    const C = deckOver(z1, meet, { d0: 27, rows: 10, rise: 0.58, clear: 1.0 });
    S.upperDeck(C, e0, e1, { meet, base: z1, lipM: P.trim, cheek: WHITE, soffit: WOOD, backH: 0, portals: 3, portalRow: 2, flankM: SILVER, club: (s) => !s.curved });
    const td = C.dEnd + 2.5, zc = walk(S, C, e0, e1, td);
    const [t0, t1] = sideSpan(EAST, 14);
    const z2 = S.suites(t0, t1, td, zc, { floors: 3, fh: 4.2, lip: 1.3, slab: WHITE, accent: P.trim, ceil: WOOD, people: true, bay: 10 });
    // Piers every few bays break up the tower.
    bays(t0, t1, td, 25).forEach((b, i) => {
      if (!i) return;
      const w = 0.8 / grow(b.a + 0.01, td);
      use(WHITE); T.block(b.a - w * 1.4, b.a + w * 1.4, td - 1.8, td, zc, z2 + 1.2, { cell: 6, back: true });
      use(P.trim); T.block(b.a - w * 0.5, b.a + w * 0.5, td - 2.4, td - 1.8, zc + 1, z2 + 0.6, { cell: 6 });
    });
    use(SILVER); T.rear(t0, t1, td + 10, 0, z2); T.deck(t0, t1, td, td + 10, z2);
    for (const [t, dir] of [[t0, -1], [t1, 1]]) { use(finned); T.sideBox(t, dir, td - 1.3, td + 10, z1, z2, 6); }
    // Shoulders either side of the tower.
    for (const [a, b] of [[e0, t0], [t1, e1]]) {
      const U = tier({ d0: td, z0: zc + 0.6, rows: 16, rise: 0.6 });
      S.seating(U, a, b, { upper: true, w: 16, portals: 0 });
      parapet(S, a, b, U.dEnd, U.zEnd, U.zEnd + 3.5, finned, WHITE);
      const out = a === e0 ? a : b;
      S.cheekWall(U, out, a === e0 ? -1 : 1, { foot: z1, m: WHITE });
      flagRow(S, a + 1.5, b - 1.5, U.dEnd + 0.3, U.zEnd + 3.5, 4);
    }
    // Roof.
    const backD = td + 12, hl = (t1 - t0) / 2 + 6;
    const shape = (t) => 1 - Math.pow(Math.min(1, Math.abs(from(t, EAST)) / hl), 3);
    const edge = (t) => mix(td - 4, 21, Math.sqrt(shape(t)));
    const zf = (t, u) => z2 + 5 + 1.5 * u + 6 * u * shape(t) + 1.2 * Math.sin(u * Math.PI);
    roof = S.canopy(EAST - hl, EAST + hl, {
      backD, edge, zf, bay: 15, K: 7, sub: 3, belly: 1.0, rim: WHITE, accent: P.trim, truss: [[0.55, 0.56, 0.58], K.steel], depth: 2.2,
      skin: (u, bi, k) => (k < 2 ? WOOD : k === 6 ? MEMBRANE(1, [0.7, 0.78, 0.86]) : MEMBRANE(k % 2 ? 0.3 : 0.5)),
      foot: (t) => (Math.abs(from(t, EAST)) < hl - 6 ? at(t, td + 6, z2) : at(t, td + 8, zc)), hangIf: (t) => shape(t) > 0.8, lightIf: (t) => shape(t) > 0.6, hangAt: 0.7,
    });
    S.arcRail(t0, t1, td + 9, z2, 5, 5, 1);
    // Masts behind with stays fanning to the roof edge.
    for (const o of [-30, 0, 30]) {
      const t = EAST + o, to = [];
      for (let k = -2; k <= 2; k++) to.push(roof.Pt(t + k * 6, 0.85, 0.5));
      stays(S, at(t, backD + 4, z2 - 12), at(t, backD - 4, 82), to, { m: WHITE, r: 1.4 });
    }
  }

  // ---- West: a sweeping open bowl ----
  const [w0, w1] = sideSpan(WEST, reach);
  let west;
  {
    const z2 = club(w0, w1), meet = cD + 3.5;
    use(P.floor); T.deck(w0, w1, cD, meet, z2);
    const U = deckOver(z2, meet, { d0: 26.5, rows: 28, rise: 0.62, clear: 1.0 });
    west = U;
    const hl = (w1 - w0) / 2;
    const D = S.upperDeck(U, w0, w1, { meet, base: z2, lipM: P.trim, cheek: WHITE, soffit: WOOD, flankM: SILVER, backH: 0, w: 12, portals: 3, rowsAt: (t) => mix(28, 16, smooth(0.45, 1, Math.abs(t - WEST) / hl)), tint: (s) => (s.k % 2 ? P.seat2 : null) });
    const rim = sweptRim(S, U, D.secs, { h: 3.6, m: finned, cap: WHITE, stripe: P.trim2 });
    for (const s of D.secs) if (s.rows < 28) { const t = (s.a + s.b) / 2; S.flag(at(t, rim.dAt(t) + 0.3, rim.zAt(t)), { pole: 7 }); }
    // A light pergola of curved fins over the middle, open to the sky.
    const full = D.secs.filter((s) => s.rows === 28), p0 = full[0].a, p1 = full[full.length - 1].b, dE = U.dEnd, zE = U.zEnd + 3.6;
    const bs = bays(p0, p1, dE, 9);
    use(WHITE);
    for (const t of [...bs.map((b) => b.a), p1]) B.tube([at(t, dE + 1, zE - 6), at(t, dE + 1, zE + 5), at(t, dE - 2, zE + 9), at(t, dE - 12, zE + 11)], (u) => 0.7 - 0.4 * u, 6);
    use(P.alu);
    for (const [dd, dz] of [[-4, 9.4], [-8, 10.2], [-11.5, 10.9]]) B.bar(at(p0, dE + dd, zE + dz), at(p1, dE + dd, zE + dz), 0.2, 5);
    S.arcRail(p0, p1, dE + 0.3, zE, 5, 5, 1);
    bs.forEach((b, i) => { if (i % 2) S.banner(T.frameAt((b.a + b.b) / 2, dE - 8), 0, 0, zE + 10, 6, i >> 1); });
  }

  // ---- Ends ----
  for (const [end, c] of [[1, NORTH], [-1, SOUTH]]) {
    const [a, b] = endSpan(c, 90 - reach), z1 = z0;
    plaza(S, a, b, cD, 64, z1, { rail: 2, fans: false });
    S.standArc(a + 0.5, b - 0.5, cD + 0.6, cD + 2, z1, { gap: 1.0, rows: 1, upper: true });
    const R = S.mainScreen(end, { lip: 0.9, body: P.steel, thick: 5 });
    const F = R.F, E = bezel(S, R, { m: WHITE, line: P.trim2 });
    const RB = { ...R, ...E };
    plinth(S, RB, z1, { half: 27, y: -1.5, deep: 12, body: WOOD, cap: WHITE, strip: 26, gap: 0.6, side: (G, k) => (k % 2 ? S.solid(G, [WOOD[0], K.slat, { extra: 1 }]) : S.pane(G, 2)) });
    const cr = crest(S, RB, { w: 36, i: end > 0 ? 0 : 1, up: 0.3 });
    // Wings turned in, with speaker towers and raking blades.
    for (const s of [-1, 1]) {
      const W = boardWing(S, RB, s, { turn: 0.36, h: 17, i: end > 0 ? 0 : 2, body: [P.trim[0], K.metal], dz: 0 });
      use(P.trimD); W.G.box(W.x0, W.x1, 0.6, 4.5, E.z0, W.z0, { top: false });
      W.G.box(W.x0, W.x1, 0.6, 4.5, W.z1, E.z1 - 1, { bot: false });
      speakerTower(S, W.G, W.out, W.out + s * 4.2, 0.5, E.z0, E.z1 - 4, { body: WHITE });
      blade(S, W.G, 0, E.z1 + 3.4, W.out + s * 6, E.z1 - 2.5, -0.4, 5, { m: WHITE, t0: 1.8 });
      use(P.trim); W.G.slab([[W.out + s * 4.4, z1], [W.out + s * 6.4, z1], [W.out + s * 7.5, E.z1 - 1], [W.out + s * 4.6, E.z1 - 3]], 1.5, 5.5, { rear: true });
      use(P.accent); W.G.box(W.x0, W.x1, -0.3, 0.2, W.z0 - 0.5, W.z0);
      use(P.steel); W.G.bar([W.out * 0.8, 3, z1], [W.out * 0.8, 3, E.z0], 0.7, 8);
      // Leaning mast and stays.
      const tip = F.P(s * 31, 9, E.z1 + 22);
      stays(S, F.P(s * 23, 8, z1), tip, [2, 8, 14, 20].map((x) => F.P(s * x, 3, E.z1)).concat([W.G.P(W.out, 3, E.z1 - 2), W.G.P(W.out * 0.5, 3, E.z1)]), { m: WHITE, r: 1.6 });
      use(P.trim); B.bar(F.P(s * 30.2, 8.9, E.z1 + 17), F.P(s * 30.6, 8.95, E.z1 + 19.5), 0.95, 10, 0.85);
    }
    crown(S, R, cr.z1, { half: 17, m: WHITE, cap: P.trim, h: 2.6 });
    // Towers closing the decks, and terraces of seats behind the wings.
    for (const [g0, g1] of [[a + 0.2, endT(c, -26, 48)], [endT(c, 26, 48), b - 0.2]]) {
      const { G, rim } = terrace(S, g0, g1, z1, { d0: 48, lift: 10, rows: 18, front: finned, cheek: WHITE, back: finned, cap: WHITE });
      bannerRow(S, g0, g1, G.dEnd + 0.3, rim, 4, { h: 7 });
    }
    // Low planted backdrop behind the board.
    const q0 = endT(c, -30, 58), q1 = endT(c, 30, 58);
    use(HEDGE); T.wall(q0, q1, 58, z1, z1 + 8, 8);
    use(WHITE); T.block(q0, q1, 57.6, 59, z1 + 8, z1 + 8.6, { bot: true });
    const kind = v.scenery === "palms" ? "palm" : "round";
    for (let k = -5; k <= 5; k++) if (Math.abs(k) > 2) S.tree(at(c + k * 4.2, 62, z1), 18, { kind });
  }

  const east = (b) => b.p[0] > 26;
  hangBanks(S, (i) => (i % 2 ? 20.5 : west.dEnd + 1), (b) => (east(b) ? roof.zAt(b.t, 21) - 3.6 : west.zEnd + 12), {
    up: (b) => (east(b) ? roof.zAt(b.t, 21) - 0.5 : null), down: (b) => (east(b) ? null : west.zEnd), post: WHITE, h: 3.6,
  });
  scenery(S, v.scenery, Math.PI / 2 + 0.25, { water: v.water });
  return { top: 50, depth: 65 };
}
