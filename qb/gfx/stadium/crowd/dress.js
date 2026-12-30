// Who sits where and what they wear. Works on any list of seats
// { x, y, z, yaw, sky, section, upper, row } with optional `stand` and
// `club`; neighbors are found by position.
import { CENTER_X, MID_Y, lin, mix3 } from "../../render/shared.js";
import { packColor } from "./atlas.js";
import { arrange } from "./pick.js";

const SKINS = ["#e2b294", "#d4a182", "#c5906e", "#b78363", "#a6765a", "#98694f", "#865a43", "#774e3a"];
const NEUTRAL = ["#34363b", "#4a4d54", "#7c7a77", "#8a867f", "#2c2d31", "#3a3c42", "#5a5d63", "#6c6e72", "#33405a", "#56647a", "#80766a", "#4b5446", "#6a4a3c", "#2f3136"];
const PANTS = ["#3a465c", "#4a5870", "#303135", "#7a7262", "#4d4e52", "#343b4a", "#5b6880"];
const HAIR = ["#1c1613", "#1c1613", "#2b1f17", "#3a2a1f", "#4a3526", "#6b5036", "#8c7250", "#77736e"];

// How each home crowd dresses: share in team colors, share of those in
// the second color, how cold its season runs, how readily it stands, and
// the color its loudest section wears (0 first, 1 second, 2 white).
const CROWDS = {
  ARI: [0.4, 0.12, 0.1, 0.9, 0], ATL: [0.4, 0.35, 0.2, 0.9, 0], BAL: [0.52, 0.1, 0.6, 1.1, 0], BUF: [0.58, 0.25, 0.9, 1.2, 0],
  CAR: [0.4, 0.3, 0.3, 0.9, 0], CHI: [0.46, 0.3, 0.85, 1.0, 0], CIN: [0.48, 0.35, 0.7, 1.0, 0], CLE: [0.5, 0.35, 0.85, 1.1, 1],
  DAL: [0.42, 0.2, 0.2, 0.9, 2], DEN: [0.56, 0.2, 0.6, 1.1, 0], DET: [0.54, 0.15, 0.5, 1.15, 0], GB: [0.62, 0.25, 0.95, 1.0, 0],
  HOU: [0.42, 0.3, 0.15, 0.95, 1], IND: [0.44, 0.15, 0.45, 0.95, 0], JAX: [0.36, 0.15, 0.1, 0.9, 0], KC: [0.6, 0.1, 0.6, 1.2, 0],
  LV: [0.52, 0.25, 0.2, 1.0, 0], LAC: [0.34, 0.15, 0.1, 0.85, 0], LAR: [0.36, 0.25, 0.1, 0.85, 0], MIA: [0.4, 0.15, 0.0, 0.9, 2],
  MIN: [0.52, 0.12, 0.6, 1.1, 0], NE: [0.48, 0.2, 0.85, 1.0, 0], NO: [0.52, 0.4, 0.2, 1.15, 0], NYG: [0.44, 0.2, 0.7, 1.0, 0],
  NYJ: [0.42, 0.2, 0.7, 1.0, 0], PHI: [0.62, 0.1, 0.7, 1.25, 0], PIT: [0.6, 0.4, 0.85, 1.1, 1], SF: [0.54, 0.15, 0.35, 1.05, 0],
  SEA: [0.62, 0.2, 0.65, 1.25, 0], TB: [0.4, 0.2, 0.05, 0.9, 0], TEN: [0.38, 0.4, 0.35, 0.9, 1], WAS: [0.42, 0.25, 0.6, 0.95, 0],
};

export function hash(x, y, z) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function seedOf(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const luma = (c) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
const scale3 = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const satOf = (c) => { const p = Math.max(...c); return p > 0 ? (p - Math.min(...c)) / p : 0; };

// Worn cloth: less saturated than a kit, lifted out of pure black and
// held well under white.
export function cloth(c, tame = 0.27) {
  const g = luma(c), sat = satOf(c);
  const m = mix3(c, [g, g, g], 0.1 + tame * sat), l = luma(m);
  const want = 0.025 + (l < 0.13 ? l : 0.13 + (l - 0.13) * 0.26) * 0.8;
  const out = scale3(m, want / Math.max(l, 1e-3)), top = Math.max(...out);
  return top > 0.46 ? scale3(out, 0.46 / top) : out;
}

// The dressing of one home crowd.
export function crowdOf(theme = {}) {
  const key = String(theme.homeKey || (theme.home && theme.home.abbr) || "");
  const h = seedOf(key), r = (k) => hash(h, k, 7);
  const [share, second, cold, energy, out] = CROWDS[key] || [0.4 + r(1) * 0.15, 0.15 + r(2) * 0.15, 0.3 + r(3) * 0.4, 0.95 + r(4) * 0.15, 0];
  return { key, seed: h, share: 0.34 + (share - 0.34) * 0.5, second, cold, energy, out, side: r(5) < 0.5 ? -1 : 1 };
}

const neutral = NEUTRAL.map((c) => cloth(lin(c))), skins = SKINS.map((c) => { const l = lin(c, 0.74), g = luma(l); return mix3(l, [g, g, g], 0.08); });
const pants = PANTS.map((c) => cloth(lin(c))), hair = HAIR.map((c) => lin(c));
const white = scale3(cloth(lin("#d8d4cc")), 0.75), black = cloth(lin("#26272b"));
const neutralAvg = [0, 1, 2].map((k) => neutral.reduce((s, c) => s + c[k], 0) / neutral.length), caps = [0, 1, 4, 5, 6, 8].map((i) => scale3(neutral[i], 0.85));

const cumulative = (t) => {
  let s = 0;
  const c = t.map(([, w]) => (s += w)), out = [];
  for (let k = 0, i = 0; k < 256; k++) { while (i < c.length - 1 && c[i] < ((k + 0.5) / 256) * s) i++; out.push(t[i][0]); }
  return Uint8Array.from(out);
};
// Each person of the cast has three figures: seated, standing, cheering.
export const POSES = 3;
const PLAIN = [{ hat: 0, fem: 0, warm: 0.5, fan: 0.5, club: 0, skin: [0, 7], grey: 0, broad: 0 }];

export const FLAG = { empty: 1, terrace: 2, away: 4, front: 8, loud: 16, club: 32 };

// Shares of all seats given to the visitors and to each loud home block.
export const BLOCKS = { visit: 0.025, loud: 0.012, loud2: 0.01 };
// A table of repeatable random numbers. Each crowd reads it from its own
// place, and each seat takes a run of them.
const DICE_N = 16384, DICE_M = DICE_N - 1, RUN = 16;
const DICE = (() => {
  const d = new Float32Array(DICE_N + RUN);
  let x = 0x2545f491;
  for (let i = 0; i < DICE_N; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; d[i] = (x >>> 8) / 16777216; }
  d.copyWithin(DICE_N, 0, RUN);
  return d;
})();

// Smooth noise from a small lattice.
const LATTICE = Float32Array.from({ length: 1024 }, (_, i) => hash(i & 31, i >> 5, 11));
function noise(x, y, z, size, seed) {
  const k = 1 / size;
  x = x * k + z * k * 0.7 + seed * 7.3 + 4096; y = y * k - z * k * 0.5 + seed * 3.1 + 4096;
  const X = x | 0, Y = y | 0;
  let u = x - X, v = y - Y;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
  const x0 = X & 31, x1 = (X + 1) & 31, y0 = (Y & 31) << 5, y1 = ((Y + 1) & 31) << 5;
  const a = LATTICE[y0 | x0], b = LATTICE[y0 | x1], c = LATTICE[y1 | x0], d = LATTICE[y1 | x1];
  const lo = a + (b - a) * u, hi = c + (d - c) * u;
  return lo + (hi - lo) * v;
}

// What depends on the seats alone, worked out once for each list.
const layouts = new WeakMap();
function layoutOf(seats) {
  let Y = layouts.get(seats);
  if (Y && Y.len === seats.length) return Y;
  // Far more seats than usual: thin them out evenly to hold the budget.
  const step = Math.max(1, seats.length / 100000);
  const list = step > 1 ? seats.filter((_, i) => Math.floor(i / step) !== Math.floor((i - 1) / step)) : seats;
  const N = list.length;
  const P = new Float32Array(N * 4), X = new Float32Array(N), Yy = new Float32Array(N), Z = new Float32Array(N), cx = new Float32Array(N), cy = new Float32Array(N);
  const groups = [], ids = new Map(), of = new Uint16Array(N), joins = new Uint8Array(N), bits = new Uint8Array(N), rows = new Uint8Array(N), sky = new Float32Array(N);
  let clubbed = 0, lastSec, lastUp = -1, g = null, gid = 0, lastYaw = NaN, c = 1, sn = 0, px = 0, py = 0, pz = 0, pg = -1;
  for (let i = 0; i < N; i++) {
    const s = list[i], u = s.upper ? 1 : 0, sec = s.section;
    if (!g || sec !== lastSec || u !== lastUp) {
      let m = ids.get(sec);
      if (!m) ids.set(sec, (m = [null, null]));
      if (!m[u]) groups.push((m[u] = { n: 0, lo: 1e9, hi: -1e9, x: 0.5, y: 0.5, z: 0.5, upper: !!u, clubs: 0, stands: 0, club: false, terrace: false, taken: false, id: groups.length, at: 0 }));
      g = m[u]; gid = g.id; lastSec = sec; lastUp = u;
    }
    of[i] = gid;
    const x = s.x, y = s.y, z = s.z, a = s.yaw || 0;
    if (a !== lastYaw) { lastYaw = a; c = Math.cos(a); sn = Math.sin(a); }
    X[i] = x; Yy[i] = y; Z[i] = z; cx[i] = c; cy[i] = sn;
    const o = i * 4;
    P[o] = x; P[o + 1] = y; P[o + 2] = z; P[o + 3] = a;
    g.n++; g.x += x; g.y += y; g.z += z;
    if (z < g.lo) g.lo = z;
    if (z > g.hi) g.hi = z;
    const club = s.club, stand = s.stand;
    let b = u << 3;
    if (club) { clubbed++; g.clubs++; b |= 4; }
    if (stand !== undefined) { if (stand) { g.stands++; b |= 1; } else b |= 2; }
    bits[i] = b;
    const row = s.row || 0;
    rows[i] = row > 255 ? 255 : row;
    const k = s.sky;
    sky[i] = k === undefined || k > 1 ? 1 : k < 0 ? 0 : k;
    const dx = x - px, dy = y - py;
    if (pg === gid && Math.abs(z - pz) <= 0.1 && dx * dx + dy * dy <= 2.5) joins[i] = 1;
    px = x; py = y; pz = z; pg = gid;
  }
  // A group on one flat floor, where the rest of the stadium is raked, is
  // standing room.
  let raked = 0, at = 0;
  const fillAt = new Int32Array(groups.length), flat = new Uint8Array(groups.length);
  for (const q of groups) {
    if (q.hi - q.lo > 0.2) raked += q.n;
    q.club = q.clubs > q.n / 2; q.x = (q.x - 0.5) / q.n; q.y = (q.y - 0.5) / q.n; q.z = (q.z - 0.5) / q.n;
    q.at = fillAt[q.id] = at; at += q.n;
  }
  for (const q of groups) { q.terrace = raked > N / 2 && q.n >= 4 && q.hi - q.lo < 0.05; flat[q.id] = q.terrace ? 1 : 0; }
  const members = new Int32Array(N);
  // Occupancy grid, to know who has someone in front.
  const head = new Int32Array(32768).fill(-1), next = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    const id = of[i];
    members[fillAt[id]++] = i;
    let b = bits[i];
    if ((b & 3) === 0) b |= flat[id];
    if ((b & 4) || (!clubbed && !(b & 8) && rows[i] >= 18 && Math.abs(X[i] - CENTER_X) > 40 && Math.abs(Yy[i] - MID_Y) < 35)) b |= 16;
    bits[i] = b;
    const k = cellKey(X[i], Yy[i], Z[i]);
    next[i] = head[k]; head[k] = i;
  }
  const { order, chunks } = arrange(P, N);
  const slot = new Int32Array(N);
  for (let i = 0; i < N; i++) slot[order[i]] = i;
  Y = { len: seats.length, N, P, X, Y: Yy, Z, cx, cy, groups, joins, members, bits, rows, sky, head, next, cover: new Int8Array(N).fill(-1), chunks, slot };
  layouts.set(seats, Y);
  return Y;
}
function cellKey(x, y, z) {
  return (Math.imul((x + 8192) | 0, 73856093) ^ Math.imul((y + 8192) | 0, 19349663) ^ Math.imul(((z + 600) / 6) | 0, 83492791)) & 32767;
}
function covered(L, j) {
  const known = L.cover[j];
  if (known >= 0) return known;
  const X = L.X, Y = L.Y, Z = L.Z, x = X[j] + L.cx[j] * 0.95, y = Y[j] + L.cy[j] * 0.95, z = Z[j];
  let hit = 0;
  const k0 = cellKey(x, y, z - 0.4), k1 = cellKey(x, y, z - 1.6);
  for (let n = 0; n < 2 && !hit; n++) {
    for (let i = L.head[n ? k1 : k0]; i >= 0; i = L.next[i]) {
      if (Z[i] < z - 0.1 && Z[i] > z - 1.6 && Math.abs(X[i] - x) < 1.2 && Math.abs(Y[i] - y) < 1.2) { hit = 1; break; }
    }
    if (k0 === k1) break;
  }
  L.cover[j] = hit;
  return hit;
}

// Marks about `want` seats around a spot: the nearest section of the
// lower bowl and its neighbors, or the part of one that is too large.
function block(Y, mark, tag, x, y, want) {
  const free = (g) => !g.taken && !g.terrace && g.stands <= g.n / 2 && g.n >= 20;
  let pool = Y.groups.filter((g) => free(g) && !g.upper && !g.club);
  if (pool.reduce((s, g) => s + g.n, 0) < want) pool = Y.groups.filter((g) => free(g) && !g.club);
  if (!pool.length) pool = Y.groups.filter((g) => free(g));
  if (!pool.length) pool = Y.groups.filter((g) => !g.taken);
  if (!pool.length) return;
  let first = null, bd = Infinity;
  for (const g of pool) {
    // A sliver of a section is passed over.
    const d = (g.x - x) ** 2 + (g.y - y) ** 2 + g.z * g.z * 0.5 + (g.n < want * 0.4 ? 400 : 0);
    if (d < bd) { bd = d; first = g; }
  }
  const far = (g) => (g.x - first.x) ** 2 + (g.y - first.y) ** 2 + (g.z - first.z) ** 2 * 2;
  pool.sort((a, b) => far(a) - far(b));
  let got = 0;
  for (const g of pool) {
    const room = want - got;
    if (got > 0 && (room < want * 0.25 || room < g.n * 0.35)) break;
    g.taken = true;
    if (g.n <= room + want * 0.25) {
      for (let i = g.at; i < g.at + g.n; i++) mark[Y.members[i]] = tag;
      got += g.n;
      continue;
    }
    // The seats nearest the block's middle.
    const m = Array.from(Y.members.subarray(g.at, g.at + g.n));
    const d = (i) => (Y.X[i] - first.x) ** 2 + (Y.Y[i] - first.y) ** 2 + (Y.Z[i] - first.z) ** 2 * 2;
    m.sort((a, b) => d(a) - d(b));
    const take = Math.min(m.length, Math.round(room));
    for (let i = 0; i < take; i++) mark[m[i]] = tag;
    break;
  }
}

const pack = (c, m = 1) => packColor(c[0] * m, c[1] * m, c[2] * m);
const u8 = (v) => (v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0);
const FAN_K = 12, BODY_K = 16, AVG_K = 16;

// Returns one entry per drawn seat, neighbors kept together: `rows` holds
// sixteen numbers each as the shaders read them (place and facing; top,
// trousers, skin, head; trim, average, figures and flags, temper; seed,
// size, sky, turn), `pos` and `kind` serve pick.js.
export function dressCrowd(seats, theme = {}, { density = 0.93, wet = 0, snow = 0, night = 0, cast = PLAIN, width = 256 } = {}) {
  if (!cast || !cast.length) cast = PLAIN;
  const D = crowdOf(theme);
  let diceAt = (99 ^ D.seed) | 0 || 1;
  const rnd = () => { diceAt ^= diceAt << 13; diceAt ^= diceAt >>> 17; diceAt ^= diceAt << 5; return (diceAt >>> 8) / 16777216; };
  const pick = (a) => a[(rnd() * a.length) | 0];
  const homeT = theme.home || {}, awayT = theme.away || {};
  const home = cloth(lin(homeT.primary || "#7a2030")), home2 = mix3(cloth(lin(homeT.secondary || "#c8c8c8")), [0.08, 0.08, 0.08], 0.28);
  const tame = (c) => scale3(c, Math.min(1, 0.13 / Math.max(luma(c), 1e-3)));
  const away = tame(cloth(lin(awayT.primary || "#20307a"))), away2 = tame(cloth(lin(awayT.secondary || "#c8c8c8")));
  // Seats in the colors the stands are built in.
  const seat = scale3(mix3(home, [0.1, 0.1, 0.11], 0.6), 0.75);
  const clubSeat = scale3(mix3(home2, [0.1, 0.1, 0.1], 0.6), 0.7);
  const outCol = [home, home2, mix3(white, home, 0.12)][D.out];

  const Y = layoutOf(seats), N = Y.N;
  // Visitors sit together in one corner off their sideline; the loudest
  // home section, all in one color, fills a block behind an end zone.
  const mark = new Uint8Array(N);
  for (const g of Y.groups) g.taken = false;
  block(Y, mark, 1, CENTER_X + 45, MID_Y + 62, N * BLOCKS.visit);
  block(Y, mark, 2, CENTER_X + D.side * 22, MID_Y + 80, N * BLOCKS.loud);
  if (D.share > 0.4) block(Y, mark, 2, CENTER_X - D.side * 44, MID_Y - 30, N * BLOCKS.loud2);

  // How cold it feels, and what that has people wear.
  const cold = clamp(Math.max(D.cold * 0.7 + (night > 0.5 ? 0.15 : 0), snow > 0 ? 1 : wet > 0 ? 0.8 : 0));
  const castPick = new Uint8Array(1024);
  for (let t = 0; t < 4; t++) {
    const fan = t & 1, club = t & 2;
    castPick.set(cumulative(cast.map((c, i) => {
      let w = Math.exp(-(((c.warm - cold) / 0.5) ** 2)) + 0.2;
      w *= fan ? 0.4 + c.fan : 1.4 - c.fan * 0.9;
      w *= c.fem ? 0.85 : 1.1;
      if (c.hat === 2) w *= 0.1 + cold * cold * 1.3;
      else if (c.hat) w *= 1 + wet * 0.5;
      if (club) w *= c.club ? 2 : 0.8;
      return [i, w];
    })), t * 256);
  }

  // A wardrobe made up front: each person of the cast in a dozen outfits
  // of each side's colors and in every plain color.
  const NC = cast.length, NN = neutral.length, PER = (FAN_K + NN) * NC;
  const body = new Float32Array(NC * BODY_K * 3);
  for (let w = 0, o = 0; w < NC; w++) for (let k = 0; k < BODY_K; k++, o += 3) {
    const c = cast[w], tone = c.skin[0] + ((rnd() * (c.skin[1] - c.skin[0] + 1)) | 0);
    body[o] = pack(pick(pants)); body[o + 1] = pack(skins[tone]);
    body[o + 2] = pack(hair[c.grey && rnd() < 0.35 ? 7 : tone > 4 ? (rnd() * 3) | 0 : (rnd() * 7.2) | 0]);
  }
  const wear = new Float32Array(3 * PER * 3), avgs = new Float32Array(3 * AVG_K);
  const sides = [[home, home2], [away, away2], [outCol, D.out === 1 ? home : home2]];
  for (let s = 0; s < 3; s++) {
    const [main, second] = sides[s], loud = s === 2;
    let o = s * PER * 3;
    for (let w = 0; w < NC; w++) for (let k = 0; k < FAN_K + NN; k++, o += 3) {
      const fan = k < FAN_K, alt = fan && !loud && (k + 0.5) / FAN_K < D.second;
      const shirt = fan ? (alt ? second : main) : neutral[k - FAN_K];
      const tone = loud ? 0.6 + rnd() * 0.5 : 0.75 + rnd() * 0.42, tr = rnd();
      const trim = fan ? (alt ? main : tr < 0.35 ? second : tr < 0.65 ? white : black) : tr < 0.25 ? main : tr < 0.5 ? white : tr < 0.8 ? black : scale3(shirt, 0.7);
      wear[o] = pack(shirt, tone);
      // Broad panels of trim stay close to the top.
      wear[o + 1] = pack(mix3(shirt, trim, cast[w].broad ? 0.6 : 0.85), tone);
      if (cast[w].hat) {
        const hr = rnd();
        wear[o + 2] = pack(hr < (loud ? 0.6 : fan ? 0.4 : 0.25) ? main : hr < 0.5 && fan ? second : pick(caps)) + 1;
      }
    }
    for (let k = 0; k < AVG_K; k++) {
      const share = k / (AVG_K - 1);
      avgs[s * AVG_K + k] = pack(mix3(mix3(neutralAvg, second, D.second * share), main, share * (1 - D.second)));
    }
  }

  const T = new Float32Array(Math.max(1, Math.ceil(N / width)) * width * 16);
  const F = {
    n: N, count: 0, seat, clubSeat, crowd: D, rows: T, chunks: Y.chunks,
    pos: new Float32Array(N * 3), kind: new Uint8Array(N),
    idle: new Uint8Array(N), act: new Uint8Array(N), flag: new Uint8Array(N),
  };
  const K = {
    Y, F, T, mark, castPick, body, wear, avgs, PER, NN, seatCol: pack(seat), start: (D.seed >>> 3) & DICE_M,
    density, energy: D.energy, homeShare: D.share,
    wobble: 0.3 * Math.min(1, (1 - density) * 8), thin: 0.02 * Math.min(1, (1 - density) * 10), damp: snow > 0 || wet > 0 ? 0.85 : 1,
  };
  const dropped = fill(K);
  if (dropped) compact(F, width);
  return F;
}

function fill(K) {
  const { Y, F, T, mark, castPick, body, wear, avgs, PER, NN, seatCol, density, energy, homeShare, wobble, thin, damp } = K;
  const { N, P, X, Z, cx: cxs, cy: cys, joins, bits, rows, sky, slot } = Y, Ys = Y.Y;
  const { pos, kind, idle, act, flag } = F, R = DICE, W = FAN_K + NN;
  // Who was dressed in each patch of the stands, so the same person does
  // not turn up again a row behind.
  const worn = new Int16Array(4096).fill(-1);
  let at = K.start, at2 = (K.start * 7 + 4099) & DICE_M, left = 0, last = -1, last2 = -1, count = 0, dropped = 0;
  let share0 = 0.5, lead = 1, fillK = 0.5, here0 = 0.5, fan0 = 0.5, up0 = 0.5, eager0 = 0.5, delay0 = 0.5, act0 = 0.5, turn0 = 0.5, family = 0, stray = false, open = false;
  for (let j = 0; j < N; j++) {
    const b = bits[j], terrace = (b & 1) !== 0, upper = (b & 8) !== 0, club = (b & 16) !== 0;
    const x = X[j], y = Ys[j], z = Z[j], cx = cxs[j], cy = cys[j];
    at = (at + 7) & DICE_M; at2 = (at2 + 11) & DICE_M;

    // Friends come in twos to fives.
    if (left <= 0 || joins[j] === 0) {
      left = 1 + ((R[at] * R[at + 1] * 6) | 0) + (R[at + 2] < 0.6 ? 1 : 0);
      share0 = homeShare + (noise(x, y, z, 14, 1) - 0.5) * 0.6 + (noise(x, y, z, 4, 2) - 0.5) * 0.35;
      lead = energy * (0.4 + noise(x, y, z, 8, 4) * 1.2);
      fillK = density + (noise(x, y, z, 6, 3) - 0.5) * wobble - (upper ? thin : 0);
      here0 = R[at + 3]; fan0 = R[at + 4]; up0 = R[at + 5]; eager0 = R[at + 6] * 0.5; delay0 = R[at + 7] * 0.6;
      family = FAN_K + ((R[at + 8] * NN) | 0); stray = R[at + 9] < 0.008;
      act0 = R[at + 10];
      open = terrace || !covered(Y, j);
      const tx = CENTER_X - x, ty = MID_Y - y;
      turn0 = clamp(Math.atan2(cx * ty - cy * tx, cx * tx + cy * ty), -0.5, 0.5);
      at = (at + 11 + ((R[at + 11] * 7) | 0)) & DICE_M; at2 = (at2 + 5 + ((R[at + 12] * 13) | 0)) & DICE_M;
    }
    left--;

    const i = slot[j], o = i * 16, q = j * 4, seed = R[at];
    T[o] = pos[i * 3] = P[q]; T[o + 1] = pos[i * 3 + 1] = P[q + 1]; T[o + 2] = pos[i * 3 + 2] = P[q + 2]; T[o + 3] = P[q + 3];
    T[o + 12] = seed; T[o + 14] = sky[j];
    let fl = (open ? FLAG.front : 0) | (b & 4 ? FLAG.club : 0);
    const r1 = R[at + 1];
    if ((r1 < 0.6 ? here0 : (r1 - 0.6) * 2.5) >= fillK) {
      if (terrace) { flag[i] = 255; dropped++; continue; }
      fl |= FLAG.empty;
      flag[i] = fl;
      T[o + 4] = T[o + 5] = T[o + 6] = T[o + 7] = T[o + 8] = T[o + 9] = seatCol;
      T[o + 10] = fl * 4096; T[o + 11] = 255 + 255 * 65536; T[o + 13] = 1;
      continue;
    }
    count++;
    const m = mark[j], visit = m === 1, loud = m === 2, isAway = visit || (stray && !club && !loud);
    const side = isAway ? 1 : loud ? 2 : 0;
    fl |= (terrace ? FLAG.terrace : 0) | (isAway ? FLAG.away : 0) | (loud ? FLAG.loud : 0);
    flag[i] = fl; kind[i] = terrace ? 2 : 1;

    let share = (isAway ? (visit ? 0.55 : 0.8) : loud ? 0.68 : share0) * damp;
    if (club) share *= 0.85;
    const most = loud ? 0.8 : 0.68;
    share = share < 0.15 ? 0.15 : share > most ? most : share;
    const r2 = R[at + 2], fan = (r2 < 0.2 ? fan0 : (r2 - 0.2) * 1.25) < share;

    // No twins side by side or just behind.
    const choose = ((club ? 2 : 0) + (fan ? 1 : 0)) * 256;
    let pickAt = (R[at + 3] * 256) | 0, who = castPick[choose + pickAt];
    const mine = (Math.imul((x * 0.77 + 4096) | 0, 73856093) ^ Math.imul((y * 0.77 + 4096) | 0, 19349663) ^ Math.imul((z * 0.33 + 4096) | 0, 83492791)) & 4095;
    const fore = (Math.imul(((x + cx * 1.1) * 0.77 + 4096) | 0, 73856093) ^ Math.imul(((y + cy * 1.1) * 0.77 + 4096) | 0, 19349663) ^ Math.imul(((z - 0.5) * 0.33 + 4096) | 0, 83492791)) & 4095;
    for (let t = 0; t < 4 && (who === last || who === last2 || who === worn[mine] || who === worn[fore]); t++) {
      pickAt = (pickAt + 97) & 255; who = castPick[choose + pickAt];
    }
    last2 = last; last = who; worn[mine] = who;

    const r4 = R[at + 4];
    const outfit = fan ? (r4 * FAN_K) | 0 : r4 < 0.35 ? family : FAN_K + (((r4 - 0.35) / 0.65) * NN) | 0;
    const w = (side * PER + who * W + outfit) * 3, bd = (who * BODY_K + ((R[at + 5] * BODY_K) | 0)) * 3;
    T[o + 4] = wear[w]; T[o + 5] = body[bd]; T[o + 6] = body[bd + 1];
    T[o + 7] = wear[w + 2] > 0 ? wear[w + 2] - 1 : body[bd + 2];
    T[o + 8] = wear[w + 1]; T[o + 9] = avgs[side * AVG_K + ((share * (AVG_K - 1) + 0.5) | 0)];

    let standing = terrace;
    if (!terrace) {
      let up = loud ? 0.5 : (upper ? 0.18 : rows[j] < 12 ? 0.42 : 0.22) * lead;
      if (club) up *= 0.85;
      if (visit) up += 0.1;
      const r6 = R[at + 6];
      standing = (r6 < 0.45 ? up0 : (r6 - 0.45) / 0.55) < up;
    }
    // Some only get to their feet.
    const r7 = R[at2 + 0];
    const loudness = (r7 < 0.4 ? act0 : (r7 - 0.4) / 0.6) + (loud ? -0.3 : 0) + (club ? 0.25 : 0) + (fan ? -0.1 : 0.1);
    const first = who * POSES, a0 = first + (standing ? 1 : 0), a1 = first + (standing || loudness < 0.62 ? 2 : 1);
    idle[i] = a0; act[i] = a1;
    T[o + 10] = a0 + a1 * 64 + fl * 4096;

    // The keenest react first and to the least.
    let eager = (eager0 + R[at2 + 1] * 0.5) * 0.95;
    if (loud) eager *= 0.45;
    if (fan) eager *= 0.85;
    if (club) eager = 0.3 + eager * 0.7;
    if (standing) eager *= 0.8;
    eager = eager < 0.02 ? 0.02 : eager > 0.98 ? 0.98 : eager;
    const delay = delay0 + R[at2 + 2] * 0.25 + eager * 0.3;
    // About half take a loss to heart.
    let glum = seed * 7.31; glum -= glum | 0;
    T[o + 11] = u8(eager) + u8(delay) * 256 + (glum < 0.55 ? u8(0.05 + glum * 0.8) : 255) * 65536;
    T[o + 13] = 0.97 + R[at2 + 3] * 0.09;

    // People never sit dead center, and turn a little toward the middle.
    if (terrace) {
      const off = (R[at2 + 5] - 0.5) * 0.3, fwd = (R[at2 + 6] - 0.5) * 0.3;
      T[o] = pos[i * 3] = x + cx * fwd - cy * off; T[o + 1] = pos[i * 3 + 1] = y + cy * fwd + cx * off;
    }
    T[o + 15] = turn0 * (standing ? 0.5 : 0.2) + (R[at2 + 4] - 0.5) * (terrace ? 0.6 : 0.3);
  }
  F.count = count;
  return dropped;
}

// Closes the gaps that empty standing room leaves.
function compact(F, width) {
  const { rows: T, pos, kind, idle, act, flag } = F, chunks = [];
  let n = 0;
  for (const c of F.chunks) {
    const s = n;
    let run = c.s;
    for (let i = c.s; i <= c.e; i++) {
      if (i < c.e && flag[i] !== 255) continue;
      const len = i - run;
      if (len > 0) {
        if (run !== n) {
          T.copyWithin(n * 16, run * 16, i * 16); pos.copyWithin(n * 3, run * 3, i * 3);
          kind.copyWithin(n, run, i); idle.copyWithin(n, run, i); act.copyWithin(n, run, i); flag.copyWithin(n, run, i);
        }
        n += len;
      }
      run = i + 1;
    }
    if (n > s) chunks.push({ ...c, s, e: n });
  }
  F.n = n; F.chunks = chunks;
  F.kind = kind.subarray(0, n); F.idle = idle.subarray(0, n); F.act = act.subarray(0, n); F.flag = flag.subarray(0, n);
  F.pos = pos.subarray(0, n * 3);
  F.rows = T.subarray(0, Math.max(1, Math.ceil(n / width)) * width * 16);
}
