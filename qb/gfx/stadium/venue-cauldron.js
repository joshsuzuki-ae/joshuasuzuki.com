// Cauldron: a steep, loud, open-air bowl. Three tiers wrap the field in
// one saddle-shaped sweep under a ring girder of floodlights, and the
// boards stand in sculpted cradles of team color.
import { PERIMETER, at, EAST, NORTH, WEST, SOUTH, bays } from "./bowl.js";
import { K, mix, smooth, UP, DOWN, along, back } from "./kit.js";
import { tier, grey, dye, bankAt } from "./parts.js";
import { sideSpan, endSpan, lowerBowl, walk, deckOver, plaza, speakerTower, boardWing, plinth, bezel, crest, blade, scenery, sweptRim, hood, girder, curve, sweepAlong, legs, MEMBRANE } from "./common.js";

export const sceneryKind = "hills";
export const palette = () => ({
  seat: dye((a) => a.map((v) => Math.min(0.3, v * 0.55 + 0.015))),
  seat2: dye((a) => a.map((v) => Math.min(0.2, v * 0.3 + 0.03))),
  conc: [grey(0.3, 0.05), K.concrete],
  portal: [grey(0.32, 0.04), K.concrete],
});
const CHAR = [[0.07, 0.072, 0.08], K.panel];
const BONE = [[0.58, 0.57, 0.54], K.panel];
const STEEL = [[0.5, 0.5, 0.5], K.steel];

export function build(S, v) {
  const { B, T, P, use } = S;
  const fins = [P.trim[0], K.fins], slats = [P.trimD[0], K.slat];
  const { cD, z } = lowerBowl(S, { rows: 28, tunnel: { style: "arch", body: [grey(0.36, 0.05), K.concrete] }, wall: { cap: P.trim, railStyle: 0 } });
  const reach = 60;
  const zA = S.suites(0, PERIMETER, cD, z, { floors: 1, fh: 4.0, lip: 1.8, slab: BONE, people: true });

  const rims = {};
  for (const c of [EAST, WEST]) {
    const [a, b] = sideSpan(c, reach), hl = (b - a) / 2;
    const zB = S.suites(a, b, cD, zA, { floors: 2, fh: 3.8, lip: 1.8, slab: BONE, accent: P.trim, people: true });
    for (const [t, dir] of [[a, -1], [b, 1]]) { use(fins); T.sideBox(t, dir, cD, cD + 4, zA, zB); }
    // Club tier.
    const m1 = cD + 3;
    use(P.floor); T.deck(a, b, cD, m1, zB);
    const C = deckOver(zB, m1, { d0: 26.5, rows: 9, rise: 0.58, clear: 1.0 });
    S.upperDeck(C, a, b, { meet: m1, base: zB, lipM: P.trim, cheek: BONE, soffit: P.soffit, flankM: fins, backH: 0, portals: 0, w: 16, club: (s) => !s.curved && s.k > 0 && s.k < s.n - 1 });
    const sd = C.dEnd + 2.5, zc = walk(S, C, a, b, sd);
    const zC = S.suites(a, b, sd, zc, { floors: 1, fh: 4.2, lip: 1.5, slab: BONE, accent: P.trim2 });
    for (const [t, dir] of [[a, -1], [b, 1]]) { use(fins); T.sideBox(t, dir, C.dEnd + 0.6, sd + 3, zB, zC); }
    // Upper tier.
    const m2 = sd + 3;
    use(P.floor); T.deck(a, b, sd, m2, zC);
    const U = deckOver(zC, m2, { d0: sd - 3, rows: 22, rise: 0.64, clear: 1.6 });
    const D = S.upperDeck(U, a, b, { meet: m2, base: zC, lipM: P.trim, cheek: BONE, soffit: P.soffit, flankM: fins, backH: 0, w: 14, portals: 3, portalRow: 5, front: "slim", fascia: CHAR, ribbonO: { game: false, gain: 0.8, pick: (i) => [2, 1, 0, 6, 4, 9][i % 6] }, rowsAt: (t) => mix(22, 13, smooth(0.4, 1, Math.abs(t - c) / hl)), tint: (s) => (s.k % 2 ? P.seat2 : null) });
    const R = rims[c] = sweptRim(S, U, D.secs, { h: 4.5, m: slats, cap: BONE, stripe: P.trim });
    // A shallow crown roof on raking struts, carrying the floodlights.
    const [l0, l1] = sideSpan(c, 50), lh = (l1 - l0) / 2;
    const env = (t) => 1 - smooth(0.6, 1, Math.abs(t - c) / lh);
    const lift = (t) => 4 + 6 * env(t), deep = (t) => 3 + 13 * env(t);
    const g = (t) => [R.dAt(t) + 3 - deep(t), R.zAt(t) + lift(t) + 2 * env(t)];
    const ts = Array.from({ length: 61 }, (_, k) => mix(l0, l1, k / 60));
    const pt = (t, u, dz = 0) => { const [d, zz] = g(t); return at(t, d + deep(t) * u, zz - 2.5 * env(t) * u + 0.8 * Math.sin(u * Math.PI) * env(t) + dz); };
    const grid = (dz) => [0, 0.33, 0.66, 1].map((u) => ts.map((t) => pt(t, u, dz)));
    use(MEMBRANE(0.5, [0.62, 0.62, 0.6])); B.sheet(grid(0), DOWN);
    use(BONE); B.sheet(grid(0.6), UP);
    sweepAlong(S, l0, l1, g, [[1.5, -0.8, CHAR], [0, -0.8, P.trim], [-0.3, -0.2, BONE], [-0.3, 0.6, BONE], [0.4, 0.9]], 60);
    for (const [t, dir] of [[l0, -1], [l1, 1]]) { use(BONE); B.face(pt(t, 0), pt(t, 1), pt(t, 1, 0.6), pt(t, 0, 0.6), dir > 0 ? along(t) : back(t)); }
    const bs = bays(l0, l1, 55, 11);
    bs.forEach((s, i) => {
      const t = s.a + 0.01, d0 = R.dAt(t), z0 = R.zAt(t);
      use(STEEL);
      const hi = [1, 0.75, 0.5, 0.25, 0.05].map((u) => pt(t, u, -0.25)), lo = [1, 0.75, 0.5, 0.25, 0.05].map((u) => pt(t, u, -0.5 - 2.2 * u * env(t)));
      B.truss(hi, lo, 0.25, 0.12, 5);
      B.bar(at(t, d0 + 0.8, z0 - 4), lo[1], 0.45, 6, 0.3);
      B.bar(at(t, d0 + 6, z0 - 8), lo[0], 0.4, 6, 0.3);
      const tm = (s.a + s.b) / 2, [dm, zm] = g(tm);
      if (env(tm) > 0.6) {
        const F = T.frameAt(tm, dm + 1.2);
        if (i % 2) S.lampBank(F, 0, 0, zm - 3.4, 7, 2.2, { power: 0.5 });
        else S.banner(T.frameAt(tm, dm + 5), 0, 0, zm - 2.2, 6, i >> 1, 1.5);
      }
    });
    for (const s of D.secs) { const t = (s.a + s.b) / 2; if (Math.abs(t - c) > lh) S.flag(at(t, R.dAt(t) + 0.3, R.zAt(t)), { pole: 8, len: 3.6, tall: 2.4 }); }
  }

  // Main banks on swept pylons.
  for (let i = 0; i < 4; i++) {
    const b = bankAt(i, 46), rim = rims[b.p[0] > 26 ? EAST : WEST], zr = rim.zAt(b.t), dr = rim.dAt(b.t);
    const p = at(b.t, dr - 9, zr + 15);
    const F = S.mainBank(i, p, { w: 14, h: 5.5 });
    use(BONE);
    for (const s of [-1, 1]) B.tube(curve([F.P(s * 6, 14, zr - 14), F.P(s * 3.5, 11, zr + 2), F.P(s * 1.5, 6, p[2] - 7), F.P(s * 2, 2.5, p[2] - 4.5), F.P(s * 5, 1.6, p[2] - 3)]), (u) => 1.2 - 0.7 * u, 8);
    use(P.trim); F.box(-8, 8, 0.8, 2.6, p[2] - 3.7, p[2] - 3.0, { rear: true });
    F.box(-8.5, 8.5, -0.6, 2.6, p[2] + 3.0, p[2] + 3.6, { rear: true });
  }

  for (const [end, c] of [[1, NORTH], [-1, SOUTH]]) {
    const [a, b] = endSpan(c, 90 - reach);
    // Seats climb behind the board, filling the end.
    const G = tier({ d0: 47, z0: zA + 7, rows: 22, rise: 0.64 });
    plaza(S, a, b, cD, G.d0, zA, { rail: 0, fans: true });
    const secs = S.seating(G, a, b, { upper: true, w: 14, portals: 0, rowsAt: (t) => mix(14, 22, smooth(4, 24, Math.abs(t - c))) });
    S.band(a, b, G.d0, zA, G.z0 - G.rise, 0.8, 0.6, (p, q, d, y0, y1) => S.arcGlass(p, q, d, y0, y1, 2), CHAR);
    const R2 = sweptRim(S, G, secs, { h: 4, m: slats, cap: BONE, stripe: P.trim });
    for (let k = 0; k < 11; k++) { const t = mix(a + 2, b - 2, k / 10); S.flag(at(t, R2.dAt(t) + 0.3, R2.zAt(t)), { pole: 8 }); }

    const R = S.mainScreen(end, { lip: 1.0, body: CHAR, thick: 5 });
    const F = R.F, E = bezel(S, R, { m: P.trim, line: BONE, out: 1.0 });
    const RB = { ...R, ...E };
    plinth(S, RB, zA, { half: 27, y: -1.5, deep: 10, body: CHAR, cap: BONE, strip: 28, gap: 0.6, side: (Q, k) => (k % 2 ? S.solid(Q, slats) : S.pane(Q, 2)) });
    const cr = crest(S, RB, { w: 38, i: end > 0 ? 0 : 1, up: 0.3 });
    for (const s of [-1, 1]) {
      const W = boardWing(S, RB, s, { turn: 0.4, h: 17, i: end > 0 ? 0 : 2, body: CHAR, dz: 0.3 });
      const G2 = W.G;
      use(slats); G2.box(W.x0, W.x1, 0.6, 4.5, E.z0, W.z0, { top: false });
      use(P.accent); G2.box(W.x0, W.x1, -0.4, 0.6, W.z0 - 0.6, W.z0 - 0.1);
      speakerTower(S, G2, W.out, W.out + s * 3.6, 0.6, W.z0, W.z1, { body: BONE });
      // A cradle: one swept blade climbs from the plaza round the wing and
      // leans over it, a second, lower one outside.
      const X = W.out + s * 3.6;
      use(P.trim);
      G2.slab([[X, zA], [X + s * 2.6, zA], [X + s * 3.4, E.z1 - 6], [X, E.z1 - 6]], 0.2, 5.5, { rear: true });
      G2.slab([[X, E.z1 - 6], [X + s * 3.4, E.z1 - 6], [X + s * 1.2, E.z1 + 5], [X - s * 1.6, E.z1 + 2.5]], 0.2, 5.5, { rear: true });
      use(BONE); G2.slab([[X + s * 2.6, zA], [X + s * 4.4, zA], [X + s * 5, E.z0 + 8], [X + s * 3.1, E.z0 + 12]], 1.4, 6.5, { rear: true });
      use(P.accent); G2.slab([[X + s * 1.1, E.z0 + 1], [X + s * 1.6, E.z0 + 1], [X + s * 1.9, E.z1 - 7], [X + s * 1.4, E.z1 - 7]], -0.3, 0.4);
      blade(S, G2, -s * 1, E.z1 + 2.6, X, E.z1 + 1.2, 0.8, 5, { m: P.trim, t0: 1.6, t1: 1.2 });
      blade(S, G2, -s * 1, E.z1 + 4.0, W.out * 0.75, E.z1 + 2.4, 2.2, 5.6, { m: BONE, t0: 0.7, t1: 0.4 });
      use(CHAR); G2.box(W.x0, W.x1, 1.4, 4.4, W.z1, E.z1 + 0.6, { bot: false, top: false });
      legs(S, G2, [W.out * 0.7], 3, zA, E.z0, 0.8);
      // Splayed legs under the main housing.
      use(BONE); B.bar(F.P(s * 21, 3, E.z0), F.P(s * 27, 4, zA), 0.9, 8, 1.2);
    }
    girder(S, F, -19, 19, 2, cr.z1 + 0.2, cr.z1 + 2.6, { m: BONE });
    girder(S, F, -19, 19, 5, cr.z1 + 0.2, cr.z1 + 2.6, { m: BONE });
    const hz = hood(S, F, 24, -0.8, 7, cr.z1 + 2.6, { rise: 3, m: BONE, under: P.soffit, edge: P.trim, th: 1.0 });
    for (const x of [-13.5, -4.5, 4.5, 13.5]) {
      use(P.steel); F.box(x - 0.2, x + 0.2, 2.3, 2.7, hz(x) + 0.4, hz(x) + 1.6, { top: false, bot: false });
      S.lampBank(F, x, 2, hz(x) + 1.8, 7, 2.4, { power: 0.6 });
    }
  }
  scenery(S, v.scenery, Math.PI / 2 - 0.3, { water: v.water });
  return { top: 58, depth: 68 };
}
