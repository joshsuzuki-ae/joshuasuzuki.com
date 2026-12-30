// What lies beyond the stadium: ground, skylines, ridges and trees. Drawn
// apart in S.far and casting no shadow. The open venue has its own views
// in backdrop-open.js, whose builders these views share.
import { CENTER_X, MID_Y } from "../render/shared.js";
import { PERIMETER, at, outside } from "./bowl.js";
import { K, add, sub, mix, smooth, UP, DOWN } from "./kit.js";
import { F } from "./backdrop-shade.js";
import { k3, polar, stream, fbm, land, farTree, LEAVES, AUTUMN, PINE, range, massif, alpine, wooded, lodge, prism, ngon, block3, gable, nightLight, glowAt, TOWERS, BRICKS, tower, riverboat, barge, sailboat } from "./backdrop-open.js";

const PI = Math.PI, DEG = PI / 180;
const MATTE = { rough: 0.95 };
const pick = (L, rnd) => L[(rnd() * L.length) | 0];
// Bearings here are degrees right of north; the older calls take radians.
const degOf = (a) => (PI / 2 - a) / DEG;

// The pieces of scenery every site offers.
export function backdropParts({ B, far, rnd }) {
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
    const n = 32, p = (t, d) => at(t, d, -0.5);
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * PERIMETER, a1 = ((i + 1) / n) * PERIMETER;
      far.use(c, K.hill); far.face(p(a0, 20), p(a1, 20), p(a1, 120), p(a0, 120), UP);
      if (water && water(at((a0 + a1) / 2, 200))) far.use([0.02, 0.06, 0.1], K.water);
      far.face(p(a0, 120), p(a1, 120), p(a1, 700), p(a0, 700), UP);
    }
  }
  // A cluster of towers around bearing `a` (radians) at distance r.
  function skyline(a, r, { n = 26, spread = 0.5, h = 90 } = {}) {
    for (let i = 0; i < n; i++) {
      const q = (rnd() - 0.5) * 2;
      tower(far, polar(degOf(a + q * spread), r + rnd() * 160, -1), 20 + rnd() * 16, h * (0.3 + 0.7 * rnd()) * (1 - 0.6 * Math.abs(q)), [6, 5, 1, 0, 2, 4][i % 6], pick(TOWERS, rnd), -0.7);
    }
  }
  // Ridges around the horizon between bearings a0 and a1.
  function hills(a0, a1, r, h, { c = [0.16, 0.15, 0.1], peaks = 0, n = 48 } = {}) {
    const half = Math.min(170, Math.abs(a1 - a0) / DEG / 2);
    range(far, { a0: -half, a1: half, turn: degOf((a0 + a1) / 2), r: r + 40, depth: 160, h, seed: 1 + ((rnd() * 50) | 0), ni: n, nj: 6, rough: peaks ? 1 : 0.5, col: wooded(k3(c, 0.8), c) });
  }
  function treeline(a0, a1, r, n = 40, o = {}) {
    for (let i = 0; i < n; i++) {
      const p = polar(degOf(mix(a0, a1, (i + rnd()) / n)), r + rnd() * 60, -1), h = 14 + rnd() * 12;
      if (o.kind === "palm") palm(far, p, h); else farTree(far, p, h, o.c || LEAVES[i % 5], o.kind === "pine");
    }
  }

  return { blob, tree, ground, skyline, hills, treeline };
}

// A palm for the distance: a leaning trunk and drooping fronds.
function palm(G, p, h, c = [0.06, 0.13, 0.035]) {
  const lean = [Math.sin(p[0]) * h * 0.08, Math.cos(p[1]) * h * 0.08, 0], top = add(add(p, lean), UP, h);
  G.use([0.2, 0.16, 0.12], F.plain, MATTE);
  G.bar(p, top, h * 0.028, 4, h * 0.018);
  G.use(c, K.leaf);
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * 6.283 + p[0], d = [Math.cos(a), Math.sin(a), 0], s = [-d[1], d[0], 0], L = h * (0.3 + 0.06 * (k % 3));
    const m = add(add(top, d, L * 0.55), UP, L * 0.18), e = add(add(top, d, L), UP, -L * 0.45);
    const l = add(m, s, L * 0.17), r = add(m, s, -L * 0.17);
    G.face(top, l, e, r, UP); G.face(top, l, e, r, DOWN);
  }
}

// A fuller broadleaf tree: a trunk under three crowns.
function oak(G, p, h, c, i) {
  G.use([0.12, 0.09, 0.07], F.plain, MATTE);
  G.bar(p, add(p, UP, h * 0.5), h * 0.04, 4, h * 0.03);
  for (let k = 0; k < 3; k++) {
    const a = i * 2.4 + k * 2.1, o = k ? h * 0.2 : 0;
    farTree(G, add(p, [Math.cos(a) * o, Math.sin(a) * o, h * (k ? 0.3 : 0.42)]), h * (k ? 0.48 : 0.6), k3(c, k ? 0.85 + 0.1 * k : 1.1), false, 6);
  }
}

// A slender observation tower with a pod and a needle.
function needle(G, p, h) {
  const c = [0.42, 0.4, 0.37], part = (w, z0, z1, o) => prism(G, p, ngon(h * w, 12), h * z0, h * z1, o);
  G.use(c, F.plain, MATTE);
  part(0.06, 0, 0.72, { k: 0.35, top: false, ao: 0.7 });
  part(0.025, 0.7, 0.75, { k: 3, top: false });
  G.use([0.1, 0.12, 0.15], F.lamp, glowAt(0.45, 0.5));
  part(0.075, 0.75, 0.78, { top: false });
  G.use([0.55, 0.3, 0.1], F.plain, MATTE);
  part(0.085, 0.78, 0.8);
  G.use(c, F.plain, MATTE);
  part(0.06, 0.8, 0.84, { k: 0.3 });
  G.bar(add(p, UP, h * 0.83), add(p, UP, h), h * 0.008, 4, 0.3);
  nightLight(G, add(p, UP, h), 3, 3, [0.3, 0.05, 0.04], 1, 1);
}

const WZ = -1.2, GZ = -0.4, EDGE = 880;

// One view: `turn` is its bearing, `rim` the rise over run at which
// scenery clears the stands from the field, `gaps` the bearings off
// `turn` where the stands open widest, `half` how wide the view runs.
function view(S, v, o) {
  const G = S.far, rnd = stream(v), { turn = 0, rim = 0.4, gaps = [-25, 25], half = 70, water = !!v.water } = o;
  const seed = 1 + ((rnd() * 40) | 0);
  const cs = Math.cos(turn * DEG), sn = Math.sin(turn * DEG);
  // A frame facing the view: x across, y ahead.
  const W = (x, y, z = 0) => [CENTER_X + x * cs + y * sn, MID_Y - x * sn + y * cs, z];
  const local = (p) => { const x = p[0] - CENTER_X, y = p[1] - MID_Y; return [x * cs - y * sn, x * sn + y * cs]; };
  const P = (a, r, z = -1) => polar(turn + a, r, z);
  const yaw = -turn * DEG - 0.75;
  const nearB = (x) => 165 - 0.0009 * x * x;
  const farB = (x) => (o.bay || 300) + 25 * Math.sin(x / 130 + seed) + 0.0004 * x * x;
  const dry = (p, m = 12) => { if (!water) return true; const y = local(p), x = y[0]; return y[1] < nearB(x) - m || y[1] > farB(x) + m; };
  const clear = (p) => outside(p[0], p[1]) > 95;
  return { G, rnd, v, turn, rim, gaps, half, water, seed, W, P, yaw, nearB, farB, dry, clear, local, ...o };
}

// Ground all round, parted by a bay where the view has water.
function floor(V, c, kind) {
  const { G, W, water, nearB, farB } = V;
  G.use(c, kind);
  const n = 40;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * PERIMETER, a1 = ((i + 1) / n) * PERIMETER;
    if (water) G.face(at(a0, 20, GZ - 0.4), at(a1, 20, GZ - 0.4), at(a1, 80, GZ - 0.4), at(a0, 80, GZ - 0.4), UP);
    else for (const [d0, d1] of [[20, 120], [120, 400], [400, 800]]) G.face(at(a0, d0, GZ), at(a1, d0, GZ), at(a1, d1, GZ), at(a0, d1, GZ), UP);
  }
  if (!water) return;
  const lim = (x, y, z) => { const r = Math.hypot(x, y), k = r > EDGE ? EDGE / r : 1; return W(x * k, y * k, z); };
  const xs = Array.from({ length: 49 }, (_, i) => mix(-880, 880, i / 48));
  const strip = (f0, f1, z0, z1, col, k, hint = UP) => {
    G.use(col, k);
    for (let i = 0; i < 48; i++) { const a = xs[i], b = xs[i + 1]; G.face(lim(a, f0(a), z0), lim(b, f0(b), z0), lim(b, f1(b), z1), lim(a, f1(a), z1), hint); }
  };
  // Near shore in bands, leaving the bowl itself open.
  const rows = [() => -900, () => -500, () => -250, () => -120, () => 0, (x) => Math.min(110, nearB(x) - 30), nearB];
  for (let j = 0; j + 1 < rows.length; j++) {
    G.use(c, kind);
    for (let i = 0; i < 48; i++) {
      const a = xs[i], b = xs[i + 1], m = W((a + b) / 2, (rows[j](a) + rows[j + 1](a)) / 2);
      if (outside(m[0], m[1]) < 30 && Math.abs(a) < 80) continue;
      G.face(lim(a, rows[j](a), GZ), lim(b, rows[j](b), GZ), lim(b, rows[j + 1](b), GZ), lim(a, rows[j + 1](a), GZ), UP);
    }
  }
  strip(nearB, (x) => farB(x) + 2, WZ, WZ, [0.012, 0.06, 0.11], K.water);
  const back = sub(W(0, -1), W(0, 0));
  strip(nearB, nearB, WZ - 1, GZ, [0.3, 0.28, 0.25], F.plain, k3(back, -1));
  strip(farB, farB, WZ - 1, 4, [0.36, 0.33, 0.28], F.plain, back);
  strip(farB, (x) => farB(x) + 14, 4, 4, [0.34, 0.31, 0.26], F.plain);
  strip((x) => farB(x) + 14, (x) => farB(x) + 150, 4, 6, c, kind);
  strip((x) => farB(x) + 150, (x) => Math.max(farB(x) + 160, 900), 6, 6, c, kind);
  // Boats on the bay and lamps along the quay.
  for (let i = 0; i < 9; i++) {
    const x = (V.rnd() - 0.5) * 600, y = mix(nearB(x) + 25, farB(x) - 25, V.rnd());
    sailboat(G, W(x, y, WZ), 1.3, V.rnd() * 3);
  }
  if (V.v.scenery === "city") { barge(G, W(-150, mix(nearB(-150), farB(-150), 0.5), WZ), V.yaw + 0.75); riverboat(G, W(160, mix(nearB(160), farB(160), 0.4), WZ), V.yaw + 0.9); }
  for (let x = -480; x <= 480; x += 24) nightLight(G, W(x, farB(x) - 1.5, 3), 2.6, 1.6, [0.36, 0.33, 0.28]);
}

// Low blocks around the stadium, seen from above.
function town(V, n, { r0 = 170, r1 = 420, h = 16, cols = BRICKS, skip = 0, homes = false } = {}) {
  const { G, rnd } = V;
  for (let i = 0; i < n; i++) {
    const a = rnd() * 360 - 180, r = mix(r0, r1, rnd()), p = V.P(a, r, 0), w = (homes ? 9 : 14) + rnd() * (homes ? 8 : 18), H = h * (0.5 + rnd());
    if (!V.clear(p) || !V.dry(p, 20) || Math.abs(a) < skip) continue;
    if (homes) { lodge(G, p, w, H, -0.4 + (rnd() - 0.5) * 0.4, i); continue; }
    if (V.water && V.local(p)[1] > V.farB(V.local(p)[0])) p[2] = 4;
    const yaw = -0.4 + (i % 5 === 0 ? 0.3 : 0), col = k3(pick(cols, rnd), 0.6 + rnd() * 0.35), dd = w * (0.6 + rnd() * 0.5);
    block3(G, p, w, dd, -3, H, yaw, col, F.wall, { fin: { extra: [1, 0, 0.5, 0.25][i % 4] }, ao: 0.7 });
    if (i % 3 === 0) gable(G, p, w + 1, dd + 1, H, w * 0.22, yaw, [0.16, 0.1, 0.08]);
  }
}

// Downtown. The tallest towers stand in the gaps of the stands.
function downtown(V, { n = 40, r0 = 330, r1 = 560, lift = 1, cols = TOWERS, heroes = 2, wide = 1.15, spire = false, tall = 1.5 } = {}) {
  const { G, rnd, rim, gaps } = V, styles = [0, 3, 4, 2, 1, 5];
  const spot = (a, r) => {
    let p = V.P(a, r, -1);
    while (!V.dry(p, 30) && r < 640) p = V.P(a, (r += 15), -1);
    return [p, r];
  };
  let k = (rnd() * 8) | 0;
  gaps.forEach((g, gi) => {
    for (let j = 0; j < heroes; j++) {
      const a = g + (j - (heroes - 1) / 2) * 9 + (rnd() - 0.5) * 4, [p, r] = spot(a, r0 + 40 + j * 70 + rnd() * 40);
      const H = Math.min(r, 520) * rim * lift * (j === gi % heroes ? tall : tall * 0.87);
      tower(G, p, (30 + rnd() * 10) * wide, H, styles[(gi * 2 + j + V.seed) % 6], cols[(k += 3) % cols.length], V.yaw + (j % 2) * 0.2, true);
    }
  });
  if (V.over) for (const [a, t, st] of [[-7, 1.45, 0], [8, 1.35, 3]]) { const [p, r] = spot(a, 500); tower(G, p, 40 * wide, r * rim * lift * t, st, cols[(k += 3) % cols.length], V.yaw, true); }
  if (spire) { const [p, r] = spot(gaps[0] + (gaps[0] < 0 ? -9 : 9), 460); needle(G, p, r * rim * lift * 1.3); }
  for (let i = 0; i < n; i++) {
    const g = gaps[i % gaps.length], a = i % 4 === 3 ? (rnd() - 0.5) * 2 * V.half : g + (rnd() + rnd() - 1) * 26;
    const [p, r] = spot(a, mix(r0, r1, rnd()));
    const core = Math.max(...gaps.map((q) => Math.exp(-(((a - q) / 16) ** 2))));
    const H = Math.min(r, 520) * rim * lift * (0.45 + 0.35 * rnd() + core * (0.25 + 0.35 * rnd()));
    tower(G, p, (22 + rnd() * 16) * wide, H, [6, 5, 1, 6, 0, 2, 4, 5][i % 8], k3(pick(cols, rnd), 0.85 + rnd() * 0.35), V.yaw + (rnd() < 0.5 ? 0 : 0.25), i % 5 === 0);
  }
}

// The most that low country may rise, in yards, whatever the rim hides.
const HILLS_TOP = 110, WOODS_TOP = 22, SKYLINE_TOP = 180;

// A ring of broad, rounded hills all round the horizon. Its crest runs
// near `r` and never rises above `top` yards. `n` hills go round the ring.
function swell(V, { r, depth, top, n, low = 0.5, seed = 0, ni = 180, nj = 10, col, kind = K.hill, bump = 0, back = 1, foot }) {
  const ph = (V.seed + seed) * 1.7;
  // Whole waves round the ring, so that it closes on itself.
  const wave = (a, k, o) => Math.sin(a * DEG * k + ph * o);
  const pos = (a, s) => {
    const crest = 0.5 + 0.3 * wave(a, n, 1) + 0.14 * wave(a, n * 2 + 1, 2.3) + 0.06 * wave(a, n * 4 + 1, 3.1);
    const c = 0.68 + 0.08 * wave(a, n + 1, 1.3);
    const prof = s < c ? smooth(0, 1, s / c) : smooth(0, 1, 1 - (back * (s - c)) / (1 - c));
    // Soft shoulders down the face.
    const fold = 1 - 0.16 * Math.sin(PI * Math.min(1, s / c)) * (0.5 + 0.5 * wave(a, n * 3, 0.7));
    const rr = r + depth * (s - 0.68) + depth * 0.12 * wave(a, n - 1, 4.1);
    let z = top * mix(low, 1, crest) * prof * fold;
    if (bump) z += bump * prof * (0.5 + 0.5 * wave(a, 71, 5) * wave(a, 43, 6));
    const p = V.P(a, rr, 0);
    if (V.water) { const [x, y] = V.local(p); z *= Math.max(smooth(0, 60, y - V.farB(x) - 20), smooth(0, 60, V.nearB(x) - 20 - y)); }
    p[2] = Math.min(z, top) - 2 * (1 - prof) - 0.5;
    return p;
  };
  // The foot of the slope fades into the ground before it.
  const tone = foot ? (p) => { const c = col(p), t = smooth(0, top * 0.35, p[2]); return c.map((x, i) => mix(foot[i], x, t)); } : col;
  land(V.G, ni, nj, (u, s) => pos(u * 360 - 180, s), tone, { kind, o: MATTE, lift: 0.2 });
  return pos;
}

// Rolling country in three low layers, with stands of trees.
function country(V, { cols, foot, trees = 240 }) {
  const { G, rnd } = V;
  swell(V, { r: 660, depth: 400, top: HILLS_TOP, n: 7, low: 0.65, back: 0.4, ni: 160, nj: 8, col: wooded(cols[0], cols[1]) });
  const mid = swell(V, { r: 510, depth: 300, top: HILLS_TOP * 0.68, n: 9, low: 0.45, seed: 5, ni: 180, nj: 10, col: wooded(cols[2], cols[3]) });
  const fore = swell(V, { r: 380, depth: 220, top: HILLS_TOP * 0.36, n: 11, low: 0.15, seed: 9, ni: 180, nj: 8, foot, col: wooded(cols[4], cols[5]) });
  let at0, s0;
  for (let i = 0; i < trees; i++) {
    const onFore = (i >> 3) % 3;
    if (i % 8 === 0) { at0 = (rnd() + rnd() - 1) * 150; s0 = 0.25 + rnd() * 0.4; }
    const p = (onFore ? fore : mid)(at0 + (rnd() - 0.5) * 6, s0 + (rnd() - 0.5) * 0.14);
    if (!V.dry(p, 30)) continue;
    farTree(G, add(p, DOWN, 2), (onFore ? 9 : 11) + rnd() * 6, k3(LEAVES[i % 5], 0.8 + rnd() * 0.5), false, 5);
  }
  for (const g of V.gaps) for (let i = 0; i < 5; i++) {
    const a = g + (rnd() - 0.5) * 12, p = fore(a, 0.3 + rnd() * 0.2);
    if (V.dry(p, 30)) lodge(G, add(p, DOWN, 1), 8 + rnd() * 5, 5 + rnd() * 3, -(a + V.turn) * DEG + (rnd() - 0.5), i);
  }
}

// Woods on nearly flat ground: belts of canopy with trees along them.
function woods(V, { cols, foot, trees = 420 }) {
  const { G, rnd } = V, belt = { kind: F.wood, low: 0.75, bump: 5 };
  swell(V, { ...belt, r: 640, depth: 240, top: WOODS_TOP, n: 8, back: 0.4, ni: 240, nj: 5, col: wooded(cols[0], cols[1]) });
  const mid = swell(V, { ...belt, r: 450, depth: 160, top: WOODS_TOP * 0.85, n: 10, seed: 5, ni: 300, nj: 5, col: wooded(cols[2], cols[3]) });
  const fore = swell(V, { ...belt, r: 320, depth: 110, top: WOODS_TOP * 0.7, n: 12, low: 0.2, seed: 9, foot, ni: 300, nj: 5, col: wooded(cols[4], cols[5]) });
  for (let i = 0; i < trees; i++) {
    const onFore = i % 3, a = (rnd() + rnd() - 1) * 180;
    const p = (onFore ? fore : mid)(a, 0.3 + rnd() * 0.45);
    if (!V.dry(p, 30)) continue;
    const amber = fbm(p[0] / 30 + 9, p[1] / 30, 2) > 0.66, conifer = !amber && rnd() < 0.45;
    const c = amber ? AUTUMN[i % 3] : conifer ? PINE[i % 3] : k3(LEAVES[i % 5], 0.8 + rnd() * 0.5);
    farTree(G, add(p, DOWN, 4), (onFore ? 13 : 15) + rnd() * 6, c, conifer, 5);
  }
}

// A modest cluster of towers off to one side of low country.
function outskirts(V, { at = -18, r = 440, n = 18 } = {}) {
  const { G, rnd } = V, cols = [0, 7, 5, 4, 2, 7].map((k) => TOWERS[k]);
  for (let i = 0; i < n; i++) {
    const q = i < 2 ? (i ? 0.35 : -0.2) : ((i - 2) / (n - 3)) * 2 - 1 + (rnd() - 0.5) * 0.15;
    let d = r + rnd() * 140, p = V.P(at + q * 20, d, -1);
    while (!V.dry(p, 30) && d < 640) p = V.P(at + q * 20, (d += 15), -1);
    const top = SKYLINE_TOP * (i < 2 ? 1 - i * 0.12 : (0.6 + 0.4 * rnd()) * (1 - 0.4 * Math.abs(q)));
    // Crowns and spires add up to a quarter to a tower's body.
    tower(G, p, 24 + rnd() * 14, top / 1.25, [0, 2, 6, 5, 1, 2, 6, 5][i % 8], k3(cols[(i + V.seed) % cols.length], 0.9 + rnd() * 0.3), V.yaw + (i % 2) * 0.25, i < 4);
  }
}

// Mountains in three ranks, the great summits over the gaps.
function mountains(V, { lift = 1, r = 500, rock = [0.16, 0.14, 0.13], wood = [0.035, 0.06, 0.035], fore: fc = [0.24, 0.14, 0.09], snowAt = 0.62 } = {}) {
  const { G, rnd, turn, rim, half, seed, gaps } = V, span = Math.min(110, half + 30);
  const list = (n, lo, hi, w) => {
    const L = gaps.map((g, i) => [g, hi - i * 0.06, w]);
    for (let i = 0; i < n; i++) {
      const a = mix(-span + 15, span - 15, (i + 0.3 + rnd() * 0.4) / n);
      if (gaps.every((g) => Math.abs(g - a) > w * 0.9)) L.push([a, mix(lo, hi * 0.85, rnd()), w * (0.9 + rnd() * 0.4)]);
    }
    return L;
  };
  const core = Math.min(55, span * 0.6);
  massif(G, { a0: -span, a1: span, turn, core, r: r + 230, depth: 200, h: (r + 170) * rim * lift * 1.3, seed, ni: 120, nj: 10, facet: 0.4, saddle: 0.65, slope: 1.1, lift: 0.3,
    peaks: list(8, 0.75, 1, 20), col: alpine({ rock: [0.13, 0.15, 0.21], wood: [0.06, 0.08, 0.11], snowAt: snowAt - 0.08, treeAt: 0.3 }) });
  massif(G, { a0: -span, a1: span, turn, core, r, depth: 200, h: (r - 60) * rim * lift * 1.4, seed: seed + 4, ni: 170, nj: 18, saddle: 0.6, slope: 1.25, lift: 0.25,
    peaks: list(9, 0.7, 1.05, 18), col: alpine({ rock, wood, snowAt, treeAt: 0.4 }) });
  const fore = massif(G, { a0: -span, a1: span, turn, core, r: r - 160, depth: 130, h: (r - 200) * rim * lift * 1.0, seed: seed + 8, ni: 130, nj: 10, saddle: 0.6, slope: 1.1, lift: 0.25,
    peaks: list(9, 0.65, 0.95, 20), col: alpine({ rock: fc, wood, meadow: [0.13, 0.12, 0.05], treeAt: 0.65 }) });
  for (let i = 0; i < 220; i++) {
    const p = fore((rnd() - 0.5) * 2 * half, 0.08 + rnd() * 0.4);
    if (p[2] < 0 || !V.dry(p)) continue;
    farTree(G, add(p, DOWN, 2.5), 10 + rnd() * 8, k3(PINE[i % 3], 0.8 + rnd() * 0.5), true, 4);
  }
}

// Trees on the flat around the stadium.
function grove(V, n, { r0 = 150, r1 = 300, h = 13, kind = "oak", arc = 180 } = {}) {
  const { G, rnd } = V;
  for (let i = 0; i < n; i++) {
    const p = V.P((rnd() - 0.5) * 2 * arc, mix(r0, r1, rnd()), -1), H = h * (0.7 + rnd() * 0.6);
    if (!V.clear(p) || !V.dry(p)) continue;
    if (V.water) { const [x, y] = V.local(p); if (y > V.farB(x)) p[2] = 4; }
    if (kind === "palm") palm(G, p, H * 1.5, k3([0.06, 0.13, 0.035], 0.8 + rnd() * 0.5));
    else if (kind === "pine" || (kind === "mixed" && i % 3 === 0)) farTree(G, p, H * 1.3, PINE[i % 3], true, 6);
    else if (i % 4 === 0) oak(G, p, H * 1.2, LEAVES[i % 5], i);
    else farTree(G, p, H, i % 11 === 1 ? AUTUMN[i % 3] : LEAVES[i % 5], false, 6);
  }
}

// A low ridge behind the viewer, for the cameras that turn round.
function behind(V, c = [0.08, 0.1, 0.07], h = 80) {
  range(V.G, { a0: -100, a1: 100, turn: V.turn + 180, r: 760, depth: 200, h, seed: V.seed + 3, ni: 60, nj: 6, base: 0.7, lift: 0.3, col: wooded(c, k3(c, 1.4)) });
}

const GREEN = [[0.04, 0.1, 0.035], [0.08, 0.14, 0.035], [0.03, 0.08, 0.022], [0.09, 0.14, 0.03], [0.035, 0.085, 0.02], [0.1, 0.15, 0.035]];
const GOLDEN = [[0.09, 0.09, 0.03], [0.2, 0.13, 0.035], [0.05, 0.08, 0.022], [0.21, 0.13, 0.03], [0.04, 0.075, 0.02], [0.19, 0.125, 0.03]];
const PASTEL = [[0.5, 0.46, 0.4], [0.05, 0.17, 0.2], [0.5, 0.34, 0.26], [0.1, 0.2, 0.3], [0.52, 0.44, 0.3], [0.04, 0.12, 0.16], [0.42, 0.4, 0.42], [0.45, 0.28, 0.24]];
const CITY = [0.085, 0.085, 0.08], GRASS = [0.06, 0.09, 0.04];

// What lies beyond the stadium, by the venue's scenery.
function dress(V) {
  const kind = V.v.scenery, lift = V.lift || 1;
  if (kind === "city") {
    floor(V, CITY, F.town);
    downtown(V, { lift, spire: V.spire, r0: V.over ? 420 : V.water ? 340 : 300, r1: V.over ? 600 : 560, tall: V.over ? 1.35 : 1.5 });
    town(V, 150, { r1: 520, h: 22 });
    grove(V, 60, { r1: 260 });
    behind(V, [0.09, 0.11, 0.09], 110);
    range(V.G, { a0: -110, a1: 110, turn: V.turn, r: 840, depth: 160, h: 800 * V.rim * 0.7, seed: V.seed, ni: 70, nj: 5, base: 0.7, lift: 0.3, col: wooded([0.08, 0.11, 0.1], [0.12, 0.13, 0.11]) });
  } else if (kind === "peaks") {
    floor(V, [0.12, 0.12, 0.07], K.hill);
    mountains(V, { lift, ...(V.peaks || {}) });
    grove(V, 70, { r1: 220, kind: "pine" });
    town(V, 40, { r1: 260, h: 7, skip: 50, homes: true });
    behind(V, [0.13, 0.13, 0.14], 140);
  } else if (kind === "hills") {
    const cols = V.green ? GREEN : GOLDEN, foot = cols[4].map((x, i) => mix(x, cols[5][i], 0.4));
    floor(V, foot, K.hill);
    country(V, { cols, foot });
    if (V.over) outskirts(V);
    grove(V, 110, { r1: 230 });
    town(V, 50, { r1: 260, h: 7, skip: 50, homes: true });
  } else if (kind === "palms") {
    floor(V, [0.11, 0.11, 0.08], F.town);
    downtown(V, { n: 30, lift: lift * 1.1, cols: PASTEL, r0: 340, r1: 520 });
    town(V, 90, { r1: 480, h: 14, cols: PASTEL });
    grove(V, 110, { r1: 300, h: 16, kind: "palm" });
    grove(V, 60, { r1: 300 });
    behind(V, [0.07, 0.12, 0.07], 70);
  } else {
    floor(V, GRASS, K.hill);
    woods(V, { cols: GREEN, foot: GRASS });
    if (V.over) outskirts(V);
    grove(V, 130, { r1: 240, kind: "mixed", h: 15 });
    town(V, 40, { r1: 260, h: 7, skip: 50, homes: true });
  }
}

// The older call: `toward` is the bearing (radians, PI/2 north) of the main view.
export function scenery(S, kind, toward = PI / 2, { water = false } = {}) {
  dress(view(S, { kind: "any", scenery: kind, water }, { turn: degOf(toward) }));
}

// Each venue's own view. `v` is as venueOf() gives it.
const VIEWS = {
  // Over both ends, between the canopies.
  cauldron: (S, v) => dress(view(S, v, { turn: 0, rim: 0.44, gaps: [-26, 26], half: 50, green: true })),
  // Widest over the low side under the sails and beside the far board.
  mast: (S, v) => dress(view(S, v, { turn: -15, rim: 0.4, gaps: [-14, 42, -50], half: 80 })),
  // Through the slots either side of the halo.
  halo(S, v) {
    const V = view(S, v, { turn: 0, rim: 0.4, gaps: [-29, 29], half: 50, lift: 1.05 });
    if (v.scenery !== "palms") return dress(V);
    floor(V, [0.11, 0.11, 0.09], F.town);
    downtown(V, { n: 20, r0: 400, r1: 520, cols: PASTEL, lift: 1.05, tall: 1.35, wide: 1.1 });
    range(V.G, { a0: -90, a1: 90, r: 800, depth: 200, h: 270, seed: V.seed, ni: 100, nj: 8, base: 0.7, rough: 0.7, peaks: [[-30, 1, 25], [32, 0.95, 25]], lift: 0.3, col: wooded([0.17, 0.14, 0.11], [0.24, 0.19, 0.13]) });
    town(V, 100, { r1: 400, h: 14, cols: PASTEL });
    grove(V, 100, { r1: 320, kind: "palm", h: 18 });
    behind(V, [0.16, 0.14, 0.1], 120);
  },
  // Over the colonnades beside the far board.
  heritage: (S, v) => dress(view(S, v, { turn: v.variant ? -10 : 10, rim: 0.44, gaps: v.variant ? [-20, 42] : [-42, 20], half: 80 })),
  // Beyond the open south end.
  span(S, v) {
    const V = view(S, v, { turn: 180, rim: 0.4, gaps: [-24, 24], half: 60, lift: 1.15, spire: !!v.water, over: true, peaks: { rock: [0.2, 0.11, 0.075], wood: [0.05, 0.065, 0.035], fore: [0.24, 0.11, 0.06], snowAt: 0.78 } });
    dress(V);
  },
};
export function backdrop(S, v) { (VIEWS[v.kind] || VIEWS.mast)(S, v); }
