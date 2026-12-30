// Larger assemblies the venues share: the lower bowl, board surrounds,
// clubhouses, terraces, light rigs and the scenery beyond the walls.
import { CENTER_X, MID_Y, mix3 } from "../render/shared.js";
import { PERIMETER, ARC, SX, at, corner, EAST, NORTH, WEST, SOUTH, bays, grow } from "./bowl.js";
import { K, add, mix, clamp, UP, DOWN, lerp, inward, outward } from "./kit.js";
import { tier, bankAt, SCREEN, M } from "./parts.js";
import { grey, hold, dye, scale } from "./dye.js";
import { SIGN, aspect } from "./signs.js";

export const PI = Math.PI;
// Stretches of the bowl. `reach` is degrees round each corner.
export const sideSpan = (c, reach) => [c - 50 - (ARC * reach) / 90, c + 50 + (ARC * reach) / 90];
export const endSpan = (c, reach) => [c - SX / 2 - (ARC * reach) / 90, c + SX / 2 + (ARC * reach) / 90];
export const WOOD = [[0.3, 0.17, 0.08], K.wood];
export const BRICK = [[0.26, 0.1, 0.06], K.brick];
export const STONE = [[0.46, 0.41, 0.33], K.stone];
export const MEMBRANE = (extra = 0.4, c = [0.6, 0.6, 0.58]) => [c, K.cloth, { extra }];

const k3 = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
// The team's colors as the building wears them. Mix new ones with
// dye(), scale() and blend() so that they follow the team.
export function palette(o = {}) {
  const h = (c) => hold(c, 0.03, 0.3), q = (c) => hold(c, 0.04, 0.42);
  return {
    trim: [dye((a) => mix3(h(a), grey(0.08), 0.1)), K.panel],
    trimD: [dye((a) => mix3(h(a), grey(0.03), 0.65)), K.paint],
    trim2: [dye((a, b) => q(b)), K.panel],
    accent: [dye((a, b, c) => c), K.glow, { glow: 1.2, extra: 1 }],
    seat: dye((a) => k3(mix3(a, grey(0.12), 0.55), 0.5)),
    seat2: dye((a) => k3(mix3(a, grey(0.1), 0.8), 0.6)),
    clubSeat: dye((a, b) => k3(mix3(q(b), grey(0.1), 0.5), 0.6)),
    flag: dye((a) => k3(hold(a, 0.04, 0.4), 1.1)),
    flag2: dye((a, b) => q(b)),
    ...o,
  };
}

// The lower bowl with its tunnels and field wall. Returns the tier, the
// depth `cD` where the next level's front stands, and the height `z` of
// the concourse behind the last row.
export function lowerBowl(S, { rows = 29, z0 = 2.9, rise = 0.47, tunnels = [3, 7, 1, 5], deg = 45, tunnel = {}, wall = {}, walk: w = 3.4, seat = {} } = {}) {
  const L = tier({ rows, z0, rise });
  tunnels.forEach((leg, i) => S.tunnel(L, corner(leg, deg), { label: i % 2 ? SIGN.visitors : SIGN.home, ...(i % 2 ? { ring: [grey(0.08), K.panel] } : {}), ...tunnel }));
  S.seating(L, 0, PERIMETER, { club: (s) => (s.leg === 0 || s.leg === 4) && s.k > 1 && s.k < s.n - 2, portals: 2, w: 12.5, ...seat });
  S.fieldWall(L, 0, PERIMETER, wall);
  const cD = L.dEnd + w, z = walk(S, L, 0, PERIMETER, cD);
  return { L, cD, z };
}

// A concourse behind a tier, out to depth d.
export function walk(S, Tr, t0, t1, d, m = S.P.floor) { S.use(m); S.T.strip(t0, t1, Tr.dEnd, Tr.zEnd + Tr.rise, d, Tr.zEnd + Tr.rise, { v0: 0, v1: d - Tr.dEnd }); return Tr.zEnd + Tr.rise; }

// An upper deck whose front clears a building of top `base` at depth `meet`.
export const deckOver = (base, meet, { d0 = 27, rows = 26, rise = 0.6, run = 0.92, clear = 0.6 } = {}) => tier({ d0, rows, rise, run, z0: base + clear + 2.6 - (meet - d0) * (rise / run) });

// A building front along the bowl made of bays, each drawn by fn(F, w, i, b).
export function frontage(S, t0, t1, d, w, fn) {
  bays(t0, t1, d, w).forEach((b, i) => {
    const m = (b.a + b.b) / 2, pa = at(b.a, d), pb = at(b.b, d);
    fn(S.T.frameAt(m, d), Math.hypot(pa[0] - pb[0], pa[1] - pb[1]), i, b);
  });
}

// A rigid clubhouse: floors of bays with inset glass between piers.
export function house(S, F, x0, x1, y0, y1, z0, { floors = 2, fh = 4.5, bay = 8, pier = 1.2, sill = 0.8, head = 0.9, deep = 0.6, body = S.P.concL, kind = 0, fill, cap = S.P.concL, rear = false } = {}) {
  const n = Math.max(1, Math.round((x1 - x0) / bay)), w = (x1 - x0) / n, top = z0 + floors * fh;
  for (let f = 0; f < floors; f++) for (let i = 0; i < n; i++) {
    const a = x0 + i * w, z = z0 + f * fh;
    S.use(body);
    const fl = fill ? fill(i, f, n) : S.pane(F, kind);
    if (!fl) { F.front(a, a + w, y0, z, z + fh); continue; }
    F.opening(a, a + w, z, z + fh, a + pier / 2, a + w - pier / 2, z + sill, z + fh - head, y0, deep, fl);
  }
  S.use(body); F.box(x0, x1, y0, y1, z0, top, { front: false, bot: false, rear, top: !cap, cell: 6 });
  if (cap) { S.use(cap); F.box(x0 - 0.4, x1 + 0.4, y0 - 0.6, y1, top, top + 0.7, { rear }); }
  return top + (cap ? 0.7 : 0);
}

// A plaza floor over a stretch of the bowl, with a rail and standing fans.
export function plaza(S, a, b, d0, d1, z, { m = S.P.floor, rail = 0, fans = true } = {}) {
  S.use(m); S.T.deck(a, b, d0, d1, z, 10);
  if (rail >= 0) S.arcRail(a + 0.2, b - 0.2, d0 + 0.3, z, 1.1, rail);
  if (fans) S.standArc(a + 0.5, b - 0.5, d0 + 1, d0 + 3.5, z, { gap: 1.0, rows: 2, upper: true });
}

// Columns under a board.
export function legs(S, F, xs, y, z0, z1, r = 0.8, m = S.P.steel) { S.use(m); for (const x of xs) F.bar([x, y, z0], [x, y, z1], r, 8); }

// A lattice girder across a frame.
export function girder(S, F, x0, x1, y, z0, z1, { m = S.P.white, r = 0.25, n = Math.max(2, Math.round((x1 - x0) / (z1 - z0))) } = {}) {
  S.use(m);
  const hi = [], lo = [];
  for (let k = 0; k <= n; k++) { const x = mix(x0, x1, k / n); hi.push(F.P(x, y, z1)); lo.push(F.P(x, y, z0)); }
  S.B.truss(hi, lo, r, r * 0.5, 5);
}

// A row of floodlight banks on short posts over a board or rim.
export function lampRow(S, F, x0, x1, y, z, { n = 4, w = 7, h = 2.4, power = 0.6 } = {}) {
  for (let k = 0; k < n; k++) {
    const x = mix(x0, x1, (k + 0.5) / n);
    S.use(S.P.steel); F.box(x - 0.2, x + 0.2, y + 0.3, y + 0.7, z, z + 0.6, { top: false, bot: false });
    S.lampBank(F, x, y, z + 0.8, w, h, { power });
  }
}

// A stack of speaker cabinets in a tower.
export function speakerTower(S, F, x0, x1, y, z0, z1, { body = S.P.white, deep = 4 } = {}) {
  if (x0 > x1) [x0, x1] = [x1, x0];
  const n = Math.max(1, Math.round((z1 - z0) / 3)), h = (z1 - z0) / n;
  S.use(body); F.box(x0, x1, y, y + deep, z0, z1, { front: false, rear: true });
  for (let k = 0; k < n; k++) {
    S.use(body);
    F.opening(x0, x1, z0 + k * h, z0 + (k + 1) * h, x0 + 0.5, x1 - 0.5, z0 + k * h + 0.25, z0 + (k + 1) * h - 0.25, y, 0.3, S.solid(F, [[0.05, 0.05, 0.055], K.grille]));
  }
}

// A wing of the main board, hinged at its side and turned toward the field.
// Returns its frame (x runs away from the board times `s`) and extents.
export function boardWing(S, R, s, { turn = 0.3, h = 16, name = "wing", i = 0, dz = 0, body = S.P.trim, lip = 0.8, thick = 4, back = 0.6, gap = 0.3, mode = M.video } = {}) {
  const G = R.F.turn(s * (R.x1 + gap), R.y + back, -s * turn), w = h * aspect(name);
  const cx = s * (w / 2 + lip), zc = SCREEN.z + dz;
  const box = S.housing(G, cx, 0, thick, zc - h / 2, h, [[w, S.sign(G, name, i + (s > 0 ? 1 : 0), mode)]], { lip, deep: 0.3, body });
  // Closes the wedge between the two housings.
  S.use(S.P.dark); G.box(-s * 2.5, s * 0.5, 1.2, thick - 0.5, box.z0 + 0.3, box.z1 - 0.3);
  return { G, ...box, out: s * (w + 2 * lip), w };
}

// A building under the main board from z up to the board, with the live
// strip in its middle and glass or louvres either side.
export function plinth(S, R, z, { half = 28, y = -2.5, deep = 14, body = S.P.concD, cap = S.P.concL, kind = 2, strip = 28, gap = 0.8, side, post = S.P.steel } = {}) {
  const F = R.F, top = R.z0 - gap, h = top - z - 0.8;
  legs(S, F, [-15, -5, 5, 15], 2, h < 2 ? z : top, R.z0 + 0.2, 0.7, post);
  if (h < 2) return;
  const sh = Math.min(strip / 8, h - 0.8), sw = sh * 8, zs = z + (h - sh) / 2;
  S.use(body);
  F.box(-half, half, y, y + deep, z, top - 0.8, { front: false, bot: false, top: false, cell: 6 });
  const m = sw / 2 + 1;
  S.use(S.P.dark);
  F.opening(-m, m, z, top - 0.8, -sw / 2, sw / 2, zs, zs + sh, y, 0.3, S.board(F, "strip"));
  for (const s of [-1, 1]) {
    const [a, b] = s < 0 ? [-half, -m] : [m, half], n = Math.max(1, Math.round((b - a) / 7)), w = (b - a) / n;
    for (let k = 0; k <= n; k++) {
      const x = a + k * w;
      if (k < n) {
        S.use(body);
        const fl = side ? side(F, k, s) : S.pane(F, kind);
        F.opening(x, x + w, z, top - 0.8, x + 0.5, x + w - 0.5, z + 0.2, top - 1.4, y, 0.7, fl);
      }
      S.use(post); F.box(x - 0.3, x + 0.3, y - 0.6, y, z, top - 0.8, { bot: false, top: false });
    }
  }
  S.use(cap); F.box(-half - 0.6, half + 0.6, y - 1, y + deep, top - 0.8, top, { bevel: 0.2 });
}

// A stepped frame round the main housing, so that it reads as built up
// in layers. Nothing of it crosses the screen.
export function bezel(S, R, { m = S.P.trim, line = S.P.trim2, out = 0.8, back = 0.8 } = {}) {
  const F = R.F, y = R.y + back;
  S.use(m); F.box(R.x0 - out, R.x1 + out, y, R.back + 0.6, R.z0 - out, R.z1 + out, { rear: true, front: false });
  F.opening(R.x0 - out, R.x1 + out, R.z0 - out, R.z1 + out, R.x0, R.x1, R.z0, R.z1, y, 0, () => {});
  if (line) {
    S.use(line);
    F.box(R.x0, R.x1, R.y - 0.5, R.y, R.z1 - 0.3, R.z1, { rear: false });
    F.box(R.x0, R.x1, R.y - 0.5, R.y, R.z0, R.z0 + 0.3, { rear: false });
  }
  return { x0: R.x0 - out, x1: R.x1 + out, z0: R.z0 - out, z1: R.z1 + out };
}

// A crown over the main board: trusses carrying a cap and floodlights.
export function crown(S, R, z, { half = 20, m = S.P.white, cap = S.P.trim, h = 3, lamps = 4, over = 3 } = {}) {
  const F = R.F;
  for (const y of [1, 5]) girder(S, F, -half, half, y, z + 0.3, z + h, { m });
  S.use(cap); F.box(-half - over, half + over, -0.6, 6.5, z + h, z + h + 0.8, { rear: true, bevel: 0.2 });
  if (lamps) lampRow(S, F, -half, half, 2.5, z + h + 0.8, { n: lamps, w: Math.min(7.5, (2 * half) / lamps - 2), h: 2.6 });
  return z + h + 0.8;
}

// A raking blade from [x0, z0] to [x1, z1] in elevation, tapering.
export function blade(S, F, x0, z0, x1, z1, y0, y1, { t0 = 1.3, t1 = 0.5, m = S.P.white } = {}) {
  S.use(m); F.slab([[x0, z0 - t0], [x1, z1 - t1], [x1, z1], [x0, z0]], y0, y1, { rear: true });
}

// A tower of glass floors with flags on its roof.
export function glassTower(S, F, half, z0, { floors = 3, fh = 4.5, deep = 12, body = S.P.steel, band = S.P.white, flags = 5, kind = 0 } = {}) {
  const top = house(S, F, -half, half, 0, deep, z0, { floors, fh, bay: half * 2, pier: 1.4, sill: 0.5, head: 0.6, deep: 0.5, body, cap: band, kind });
  S.use(band);
  for (let f = 1; f < floors; f++) F.box(-half - 0.3, half + 0.3, -0.7, 0.5, z0 + f * fh - 0.5, z0 + f * fh + 0.4);
  for (let k = 0; k < flags; k++) S.flag(F.P(mix(-half + 1.5, half - 1.5, flags > 1 ? k / (flags - 1) : 0.5), 2, top), { pole: 7 });
  return top;
}

// The wall behind an upper deck, up to the roof: a band of clerestory
// glass or louvres between columns.
export function backWall(S, U, a, b, top, { d = U.dEnd + 1, m = S.P.concD, glass = true, kind = 3, bay = 12, col = S.P.steel, low = 3 } = {}) {
  const z0 = U.zEnd + U.rise, z1 = z0 + low, z2 = top - 1.5;
  S.use(m); S.T.wall(a, b, U.dEnd, z0, z1);
  S.T.deck(a, b, U.dEnd, d, z1);
  if (z2 > z1 + 1) {
    for (const s of bays(a, b, d, bay)) {
      const e = 0.5 / grow(s.a + 0.01, d);
      if (glass) S.arcGlass(s.a + e, s.b - e, d, z1, z2, kind);
      else { S.use([grey(0.12), K.slat]); S.T.wall(s.a + e, s.b - e, d, z1, z2); }
      S.use(col); S.T.block(s.a, s.a + e, d - 0.8, d, z1, z2, { top: false }); S.T.block(s.b - e, s.b, d - 0.8, d, z1, z2, { top: false });
    }
  }
  S.use(m); S.T.wall(a, b, d, Math.max(z1, z2), top);
  S.use(S.P.clad); S.T.rear(a, b, d + 1, 0, top);
}

// A row of banners on short masts along a rim.
export function bannerRow(S, a, b, d, z, n, { h = 6, up = 1.5 } = {}) {
  for (let k = 0; k < n; k++) {
    const F = S.T.frameAt(mix(a, b, (k + 0.5) / n), d);
    S.use(S.P.steel); F.bar([-h / 4 - 0.2, 0, z], [-h / 4 - 0.2, 0, z + up + h + 0.3], 0.1, 4);
    S.banner(F, 0, 0, z + up + h, h, k);
  }
}

// A parapet wall along the bowl with a coping.
export function parapet(S, a, b, d, z0, z1, m = S.P.conc, cap = S.P.concL, th = 0.6) {
  S.use(m); S.T.wall(a, b, d, z0, z1 - 0.3, { v0: z0 });
  S.use(cap); S.T.block(a, b, d - 0.15, d + th, z1 - 0.3, z1, { bot: true, back: true });
  S.use(S.P.clad); S.T.rear(a, b, d + th, 0, z1 - 0.3);
}

// A three-chord truss along a path of points, `w` wide and `h` deep.
export function boxTruss(S, path, w, h, { m = S.P.white, r = 0.5, side = [1, 0, 0], cast = true } = {}) {
  const n = path.length, H = (i) => (typeof h === "function" ? h(i / (n - 1)) : h);
  const L = path.map((p) => add(p, side, -w / 2)), R = path.map((p) => add(p, side, w / 2)), D = path.map((p, i) => add(p, DOWN, H(i)));
  S.use(m, cast ? undefined : { cast });
  S.B.tube(L, r, 6); S.B.tube(R, r, 6); S.B.tube(D, r, 6);
  for (let i = 0; i + 1 < n; i++) {
    const p = i + (i % 2), q = i + 1 - (i % 2);
    S.B.bar(L[p], D[q], r * 0.4, 4); S.B.bar(R[p], D[q], r * 0.4, 4);
    S.B.bar(L[p], R[q], r * 0.35, 4);
  }
  return { L, R, D };
}

// A crest band over the main board.
export function crest(S, R, { w = 40, i = 0, up = 0.3, body = S.P.steel } = {}) {
  return S.housing(R.F, 0, R.y, R.y + 3, R.z1 + up, w / 16, [[w, S.sign(R.F, "crest", i, M.video, 0.95)]], { lip: 0.3, deep: 0.15, body });
}

// Banks hung under a roof edge or on posts at depth d.
// `up(b)` and `down(b)` give the height its hangers or posts run to, or null.
export function hangBanks(S, d, zOf, o = {}) {
  for (let i = 0; i < 4; i++) {
    const b = bankAt(i, typeof d === "function" ? d(i) : d), z = clamp(zOf ? zOf(b) : b.p[2], 50, 70);
    const F = S.mainBank(i, [b.p[0], b.p[1], z], o);
    const up = o.up ? o.up(b) : null, down = typeof o.down === "function" ? o.down(b) : o.down;
    if (up != null) { S.use(S.P.steel); for (const s of [-4, 4]) F.bar([s, 0.5, z + 2], [s, 0.5, up], 0.12, 4); }
    if (down != null) { S.use(o.post || S.P.steel); for (const s of [-4, 4]) F.bar([s, 1, down], [s, 1, z - 2], 0.35, 6); }
  }
}
// The same four banks on towers of their own.
export function towerBanks(S, d = 40, z = 66, o = {}) {
  for (let i = 0; i < 4; i++) { const b = bankAt(i, d); S.lightTower([b.p[0], b.p[1], z], { i, ...o }); }
}

// A row of flags along the bowl.
export function flagRow(S, a, b, d, z, n, o) { for (let k = 0; k < n; k++) S.flag(at(mix(a, b, n > 1 ? k / (n - 1) : 0.5), d, z), o); }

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

// A leaning mast with stays fanning to points.
export function stays(S, foot, tip, to, { m = S.P.white, r = 1 } = {}) {
  S.use(m); S.B.bar(foot, tip, r, 10, r * 0.35);
  S.use(S.P.alu);
  for (const p of to) S.B.bar(add(tip, [0, 0, -2]), p, 0.13, 4);
}

export { EAST, NORTH, WEST, SOUTH, UP, lerp, scale };

// The t on the north or south end (`c`) where depth d lies `x` yards to
// the side of the middle, toward larger t when x > 0.
export function endT(c, x, d) {
  const a = Math.abs(x), s = x < 0 ? -1 : 1;
  if (a <= SX / 2) return c + x;
  return c + s * (SX / 2 + 24 * Math.asin(clamp((a - SX / 2) / (24 + d), 0, 1)));
}

// A block of seats on a podium beside the end board, between t0 and t1.
export function terrace(S, t0, t1, z, { d0 = 40, lift = 4, rows = 14, rise = 0.6, front = S.P.concD, cheek = S.P.concL, back = S.P.concD, cap = S.P.concL, glass = false, ribbon = false, ...o } = {}) {
  const G = tier({ d0, z0: z + lift, rows, rise });
  const secs = S.seating(G, t0, t1, { upper: true, w: 14, portals: 0, ...o });
  const top = G.z0 - G.rise;
  if (ribbon) S.band(t0, t1, d0, z, top, 0.5, 0.1, (a, b, d, p, q) => S.ribbon(a, b, d, p, q, { game: false }), front);
  else if (glass) S.band(t0, t1, d0, z, top, 0.6, 0.5, (a, b, d, p, q) => S.arcGlass(a, b, d, p, q, 2), front);
  else { S.use(front); S.T.wall(t0, t1, d0, z, top, 8); }
  parapet(S, t0, t1, G.dEnd, G.zEnd, G.zEnd + 3, back, cap);
  for (const [t, dir] of [[t0, -1], [t1, 1]]) S.cheekWall(G, t, dir, { foot: z, m: cheek });
  return { G, secs, rim: G.zEnd + 3 };
}

// A smooth rim that sweeps over the backs of a deck's sections, hiding
// the steps where `rowsAt` shortens them. Returns { zAt(t), dAt(t) }.
export function sweptRim(S, U, secs, { h = 3, m = S.P.concD, cap = S.P.concL, th = 0.8, foot = 0, stripe } = {}) {
  // Knots at the joints, each as deep as the deeper section beside it.
  const pts = secs.map((s, i) => ({ t: s.a, r: Math.max(s.rows, i ? secs[i - 1].rows : 0) }));
  pts.push({ t: secs[secs.length - 1].b, r: secs[secs.length - 1].rows });
  const rAt = (t) => {
    if (t <= pts[0].t) return pts[0].r;
    for (let i = 0; i + 1 < pts.length; i++) if (t <= pts[i + 1].t) return mix(pts[i].r, pts[i + 1].r, (t - pts[i].t) / (pts[i + 1].t - pts[i].t));
    return pts[pts.length - 1].r;
  };
  const ts = [];
  for (const s of secs) for (let k = 0; k < 4; k++) ts.push(mix(s.a, s.b, k / 4));
  ts.push(secs[secs.length - 1].b);
  const rs = ts.map(rAt);
  const dAt = (t) => U.d(rAt(t)), zAt = (t) => U.z(rAt(t) - 1) + h;
  // Floor over the gap behind shorter sections.
  S.use(S.P.floor);
  secs.forEach((s, i) => {
    const far = Math.max(pts[i].r, pts[i + 1].r);
    if (far > s.rows) S.T.deck(s.a, s.b, U.d(s.rows), U.d(far), U.z(s.rows));
  });
  const row = (dd, dz) => ts.map((t, i) => at(t, U.d(rs[i]) + dd, dz === null ? foot : U.z(rs[i] - 1) + dz));
  const inw = (j, i) => inward(ts[i]), outw = (j, i) => outward(ts[i]);
  const top = h - 0.4;
  if (stripe) { S.use(m); S.B.sheet([row(0, -4), row(0, top - 1.2)], inw); S.use(stripe); S.B.sheet([row(0, top - 1.2), row(0, top)], inw); }
  else { S.use(m); S.B.sheet([row(0, -4), row(0, top)], inw); }
  S.use(cap);
  S.B.sheet([row(-0.2, top), row(-0.2, h)], inw); S.B.sheet([row(-0.2, h), row(th, h)], UP); S.B.sheet([row(-0.2, top), row(0, top)], DOWN);
  S.use(S.P.clad); S.B.sheet([row(th, null), row(th, h)], outw);
  for (const [i, dir] of [[0, -1], [ts.length - 1, 1]]) { const d = U.d(rs[i]), z = U.z(rs[i] - 1); S.use(cap); S.T.sideBox(ts[i] - (dir * 0.25) / grow(ts[i] - dir * 0.1, d), dir, d - 0.2, d + th, z - 0.5, z + h); }
  return { dAt, zAt };
}

// A corner tower that closes the end of an upper deck: glazed floors
// facing the field, a sign or mural on top, flags above.
export function cornerTower(S, t, d, z0, { half = 5, floors = 4, fh = 4.2, deep = 12, body = S.P.steel, band = S.P.white, kind = 0, top = "wing", i = 0, flags = 3, turn = 0 } = {}) {
  const F = S.T.frameAt(t, d, turn);
  let z = glassTower(S, F, half, z0, { floors, fh, deep, body, band, flags: top ? 0 : flags, kind });
  if (top) {
    const w = half * 2 - 1.6, h = Math.min(w / aspect(top), 12), ww = h * aspect(top);
    S.use(body); F.box(-half, half, 0.4, deep, z, z + h + 1.6, { front: false, bot: false, top: false, cell: 6 });
    F.opening(-half, half, z, z + h + 1.6, -ww / 2, ww / 2, z + 0.8, z + 0.8 + h, 0.4, 0.3, S.sign(F, top, i, top === "mural" ? M.print : M.video, top === "mural" ? 0.4 : 1));
    z += h + 1.6;
    S.use(band); F.box(-half - 0.4, half + 0.4, -0.4, deep, z, z + 0.7);
    z += 0.7;
    for (let k = 0; k < flags; k++) S.flag(F.P(mix(-half + 1.5, half - 1.5, flags > 1 ? k / (flags - 1) : 0.5), 2, z), { pole: 7 });
  }
  return { F, top: z };
}

// A curved shell or hood over the main board, in the board's frame.
export function hood(S, F, half, y0, y1, z, { rise = 4, droop = 0, m = S.P.white, under = S.P.soffit, th = 0.8, n = 16, edge = S.P.trim } = {}) {
  const zf = (u, v) => z + rise * (1 - u * u) - droop * v;
  const G = (dz) => [0, 0.5, 1].map((v) => Array.from({ length: n + 1 }, (_, k) => { const u = (k / n) * 2 - 1; return F.P(u * half, mix(y0, y1, v), zf(u, v) + dz); }));
  const lo = G(0), hi = G(th);
  S.use(under); S.B.sheet(lo, DOWN);
  S.use(m); S.B.sheet(hi, UP); S.B.sheet([lo[2], hi[2]], F.H(0, 1));
  S.use(edge); S.B.sheet([lo[0], hi[0]], F.H(0, -1));
  for (const [k, s] of [[0, -1], [n, 1]]) { S.use(m); S.B.sheet([lo.map((r) => r[k]), hi.map((r) => r[k])], F.H(s, 0)); }
  return (x, v = 0) => zf(x / half, v);
}

// A smooth path through control points.
export function curve(pts, n = 6) {
  const out = [], P = (i) => pts[clamp(i, 0, pts.length - 1)];
  for (let i = 0; i + 1 < pts.length; i++) for (let k = 0; k < n; k++) {
    const u = k / n, a = P(i - 1), b = P(i), c = P(i + 1), d = P(i + 2);
    out.push([0, 1, 2].map((j) => 0.5 * (2 * b[j] + (c[j] - a[j]) * u + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * u * u + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * u * u * u)));
  }
  out.push(pts[pts.length - 1]);
  return out;
}

// A band along the bowl whose depth and height vary: f(t) -> [d, z].
// `prof` lists [dd, dz, material] corners of its section, going up the front.
export function sweepAlong(S, t0, t1, f, prof, n = Math.max(2, Math.ceil((t1 - t0) / 3))) {
  const ts = Array.from({ length: n + 1 }, (_, k) => mix(t0, t1, k / n)), base = ts.map(f);
  for (let i = 0; i + 1 < prof.length; i++) {
    const [d0, z0, m] = prof[i], [d1, z1] = prof[i + 1];
    if (m) S.use(m);
    const nd = -(z1 - z0), nz = d1 - d0;
    const row = (dd, dz) => ts.map((t, k) => at(t, base[k][0] + dd, base[k][1] + dz));
    S.B.sheet([row(d0, z0), row(d1, z1)], (j, k) => { const o = outward(ts[k]); return [o[0] * nd, o[1] * nd, nz]; });
  }
  return ts;
}
