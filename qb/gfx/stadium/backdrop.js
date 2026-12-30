// What lies beyond the stadium: ground, skylines, ridges and trees. Drawn
// apart in S.far and casting no shadow. The open venue has its own views
// in backdrop-open.js.
import { CENTER_X, MID_Y, mix3 } from "../render/shared.js";
import { PERIMETER, at } from "./bowl.js";
import { K, add, sub, mix, UP, DOWN } from "./kit.js";
import { scale } from "./dye.js";

const PI = Math.PI, TAU = PI * 2;
const range = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n, i));

// The pieces of scenery every site offers.
export function backdropParts({ B, far, TF, rnd }) {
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

  return { blob, tree, ground, skyline, hills, treeline };
}

// What lies beyond the stadium, by the venue's scenery. `toward` is the
// bearing (radians, PI/2 north) of the main view.
export function scenery(S, kind, toward = PI / 2, { water = false } = {}) {
  const dir = [Math.cos(toward), Math.sin(toward)];
  S.ground(kind === "city" ? [0.09, 0.09, 0.085] : [0.07, 0.09, 0.05], water ? { water: (p) => ((p[0] - CENTER_X) * dir[0] + (p[1] - MID_Y) * dir[1]) > 150 } : {});
  const a0 = toward - 1.3, a1 = toward + 1.3;
  if (kind === "city") {
    S.skyline(toward, 420, { n: 34, spread: 0.55, h: 150 });
    S.skyline(toward, 260, { n: 22, spread: 1.1, h: 45 });
    S.skyline(toward + PI, 380, { n: 16, spread: 0.8, h: 70 });
  } else if (kind === "peaks") {
    S.hills(a0 - 0.6, a1 + 0.6, 620, 170, { c: [0.2, 0.2, 0.22], peaks: 7, n: 90, snow: true });
    S.hills(a0 - 1, a1 + 1, 430, 60, { c: [0.12, 0.13, 0.09], n: 60 });
    S.treeline(a0, a1, 230, 40, { kind: "pine", c: [0.04, 0.08, 0.04] });
  } else if (kind === "hills") {
    S.hills(a0 - 1.2, a1 + 1.2, 560, 95, { c: [0.2, 0.17, 0.1], n: 70 });
    S.hills(a0 - 0.8, a1 + 0.8, 400, 50, { c: [0.1, 0.13, 0.06], n: 60 });
    if (!water) S.treeline(a0, a1, 220, 36);
  } else if (kind === "palms") {
    S.skyline(toward + 0.5, 450, { n: 14, spread: 0.4, h: 90, c: [0.5, 0.48, 0.44] });
    S.treeline(a0 - 0.5, a1 + 0.5, 190, 50, { kind: "palm" });
  } else {
    S.hills(a0 - 1.5, a1 + 1.5, 520, 60, { c: [0.07, 0.1, 0.05], n: 60 });
    S.treeline(a0 - 1, a1 + 1, 200, 70, { kind: "pine", c: [0.04, 0.08, 0.04] });
    S.treeline(a0 - 1, a1 + 1, 180, 40);
  }
}

// Distant towers with stepped and rounded crowns, tall enough to show
// over the rim beside the halo.
function towers(S, a, r, n, spread, h) {
  const G = S.far, rnd = S.rnd;
  for (let i = 0; i < n; i++) {
    const q = ((i + rnd()) / n) * 2 - 1, ang = a + q * spread, rr = r + rnd() * 120;
    const x = CENTER_X + Math.cos(ang) * rr, y = MID_Y + Math.sin(ang) * rr;
    const H = h * (0.7 + 0.3 * rnd()) * (1 - 0.25 * q * q), w = 9 + rnd() * 8, k = rnd();
    const v0 = 0.2 + rnd() * 0.2, col = mix3([v0, v0, v0 * 1.05], rnd() < 0.4 ? [0.42, 0.33, 0.24] : [0.18, 0.26, 0.36], 0.55);
    const F = S.TF.frame([x, y, 0], ang + (rnd() - 0.5) * 0.9);
    G.use(col, K.tower);
    if (k < 0.3) {
      const ring = (z, s) => range(10, (u) => [x + Math.cos(u * TAU) * w * s, y + Math.sin(u * TAU) * w * s, z]);
      G.sheet([ring(-1, 1), ring(H, 1), ring(H + w * 0.5, 0.8), ring(H + w * 0.8, 0.3)], (j, ii, p) => [p[0] - x, p[1] - y, j > 1 ? 5 : 0]);
    } else {
      F.box(-w, w, -w * 0.8, w * 0.8, -1, H, { bot: false });
      if (k < 0.7) { F.box(-w * 0.7, w * 0.7, -w * 0.55, w * 0.55, H, H * 1.1, { bot: false }); F.box(-w * 0.4, w * 0.4, -w * 0.3, w * 0.3, H * 1.1, H * 1.17, { bot: false }); }
      else { G.use([0.5, 0.5, 0.5], K.steel); G.bar([x, y, H], [x, y, H * 1.15], 1.2, 4, 0.3); }
    }
  }
}


// Each venue's own view. `v` is as venueOf() gives it.
const VIEWS = {
  cauldron: (S, v) => scenery(S, v.scenery, PI / 2 - 0.3, { water: v.water }),
  mast: (S, v) => scenery(S, v.scenery, PI / 2 + 0.25, { water: v.water }),
  halo(S, v) {
    scenery(S, v.scenery, PI / 2 + 0.2, { water: v.water });
    towers(S, PI / 2 - 0.5, 420, 12, 0.2, 222);
    towers(S, PI / 2 + 0.52, 460, 9, 0.16, 218);
    S.hills(PI / 2 - 1.3, PI / 2 + 1.3, 640, 210, { c: [0.22, 0.17, 0.12], n: 70 });
  },
  heritage(S, v) {
    scenery(S, v.scenery, PI / 2 + 0.2, { water: v.water });
    if (v.scenery === "trees") { S.treeline(PI * 0.9, PI * 2.1, 190, 50); S.treeline(-0.3, 0.5, 200, 16, { kind: "pine", c: [0.04, 0.08, 0.04] }); }
    else if (v.scenery === "city") S.skyline(PI, 420, { n: 14, spread: 0.5, h: 110 });
  },
  // Beyond the open south end, tall enough to clear the rim.
  span(S, v) {
    const to = -PI / 2;
    scenery(S, v.scenery, to + 0.25, { water: v.water });
    if (v.scenery === "city") S.skyline(to - 0.15, 330, { n: 22, spread: 0.6, h: 230 });
    else if (v.scenery === "peaks") S.hills(to - 1.1, to + 1.1, 560, 260, { c: [0.24, 0.2, 0.19], peaks: 6, n: 80, snow: true });
    else if (v.scenery === "trees" || v.scenery === "hills") { S.hills(to - 1.2, to + 1.2, 520, 150, { c: [0.1, 0.13, 0.07], n: 60 }); S.skyline(to + 0.3, 420, { n: 14, spread: 0.3, h: 190 }); }
  },
};
export function backdrop(S, v) { (VIEWS[v.kind] || VIEWS.mast)(S, v); }
