// Who sits where and what they wear. Works on any list of seats
// { x, y, z, yaw, sky, section, upper, row } with optional `stand` and
// `club`; neighbors are found by position.
import { CENTER_X, MID_Y, lin, mix3 } from "../../render/shared.js";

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
// Smooth repeatable noise in [0, 1].
function noise(x, y, z, size, seed) {
  x /= size; y /= size; z /= size * 0.6;
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
  let u = x - X, v = y - Y, w = z - Z;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w);
  const o = X + seed * 101;
  const a = hash(o, Y, Z), b = hash(o + 1, Y, Z), c = hash(o, Y + 1, Z), d = hash(o + 1, Y + 1, Z);
  const e = hash(o, Y, Z + 1), f = hash(o + 1, Y, Z + 1), g = hash(o, Y + 1, Z + 1), h = hash(o + 1, Y + 1, Z + 1);
  const lo = a + (b - a) * u + (c + (d - c) * u - a - (b - a) * u) * v, hi = e + (f - e) * u + (g + (h - g) * u - e - (f - e) * u) * v;
  return lo + (hi - lo) * w;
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

// What depends on the seats alone, worked out once for each list.
const layouts = new WeakMap();
function layoutOf(seats) {
  let Y = layouts.get(seats);
  if (Y && Y.len === seats.length) return Y;
  // Far more seats than usual: thin them out evenly to hold the budget.
  const step = Math.max(1, seats.length / 100000);
  const list = step > 1 ? seats.filter((_, i) => Math.floor(i / step) !== Math.floor((i - 1) / step)) : seats;
  const N = list.length;
  const X = new Float32Array(N), Yy = new Float32Array(N), Z = new Float32Array(N), yaw = new Float32Array(N), cx = new Float32Array(N), cy = new Float32Array(N);
  const groups = [], ids = new Map(), of = new Uint16Array(N), joins = new Uint8Array(N), bits = new Uint8Array(N), rows = new Uint8Array(N), sky = new Float32Array(N);
  let clubbed = 0, lastSec, lastUp = -1, g = null;
  for (let i = 0; i < N; i++) {
    const s = list[i], u = s.upper ? 1 : 0;
    if (!g || s.section !== lastSec || u !== lastUp) {
      let m = ids.get(s.section);
      if (!m) ids.set(s.section, (m = [null, null]));
      if (!m[u]) groups.push((m[u] = { n: 0, lo: Infinity, hi: -Infinity, x: 0, y: 0, z: 0, upper: !!u, clubs: 0, stands: 0, club: false, terrace: false, id: groups.length, at: 0 }));
      g = m[u]; lastSec = s.section; lastUp = u;
    }
    of[i] = g.id;
    const x = s.x, y = s.y, z = s.z, a = s.yaw || 0;
    X[i] = x; Yy[i] = y; Z[i] = z; yaw[i] = a; cx[i] = Math.cos(a); cy[i] = Math.sin(a);
    g.n++; g.x += x; g.y += y; g.z += z;
    if (z < g.lo) g.lo = z;
    if (z > g.hi) g.hi = z;
    if (s.club) { clubbed++; g.clubs++; }
    if (s.stand) g.stands++;
    bits[i] = (s.stand !== undefined ? (s.stand ? 1 : 2) : 0) | (s.club ? 4 : 0) | (u ? 8 : 0);
    rows[i] = Math.min(255, s.row || 0); sky[i] = clamp(s.sky ?? 1);
    if (i > 0 && of[i - 1] === g.id && Math.abs(z - Z[i - 1]) <= 0.1 && (x - X[i - 1]) ** 2 + (y - Yy[i - 1]) ** 2 <= 2.5) joins[i] = 1;
  }
  // A group on one flat floor, where the rest of the stadium is raked, is
  // standing room.
  let raked = 0, at = 0;
  for (const q of groups) { if (q.hi - q.lo > 0.2) raked += q.n; q.club = q.clubs > q.n / 2; q.x /= q.n; q.y /= q.n; q.z /= q.n; q.at = at; at += q.n; }
  for (const q of groups) q.terrace = raked > N / 2 && q.n >= 4 && q.hi - q.lo < 0.05;
  const members = new Int32Array(N), fillAt = Int32Array.from(groups, (q) => q.at);
  for (let i = 0; i < N; i++) {
    members[fillAt[of[i]]++] = i;
    let b = bits[i];
    if (!(b & 3) && groups[of[i]].terrace) b |= 1;
    if (b & 4 || (!clubbed && !(b & 8) && rows[i] >= 18 && Math.abs(X[i] - CENTER_X) > 40 && Math.abs(Yy[i] - MID_Y) < 35)) b |= 16;
    bits[i] = b;
  }

  // Occupancy grid, to know who has someone in front.
  const cellKey = (x, y, z) => ((Math.imul(Math.floor(x), 73856093) ^ Math.imul(Math.floor(y), 19349663) ^ Math.imul(Math.floor(z / 6), 83492791)) >>> 0) & 65535;
  const head = new Int32Array(65536).fill(-1), next = new Int32Array(N);
  for (let i = 0; i < N; i++) { const k = cellKey(X[i], Yy[i], Z[i]); next[i] = head[k]; head[k] = i; }
  const cover = new Int8Array(N).fill(-1);
  const covered = (j) => {
    if (cover[j] >= 0) return cover[j] === 1;
    const x = X[j] + cx[j] * 0.95, y = Yy[j] + cy[j] * 0.95, z = Z[j];
    let hit = 0;
    for (let dz = 0; dz < 2 && !hit; dz++) {
      for (let i = head[cellKey(x, y, z - 0.4 - dz * 1.2)]; i >= 0; i = next[i]) {
        if (Z[i] < z - 0.1 && Z[i] > z - 1.6 && Math.abs(X[i] - x) < 1.2 && Math.abs(Yy[i] - y) < 1.2) { hit = 1; break; }
      }
      if (Math.floor((z - 0.4) / 6) === Math.floor((z - 1.6) / 6)) break;
    }
    cover[j] = hit;
    return hit === 1;
  };
  Y = { len: seats.length, N, X, Y: Yy, Z, yaw, cx, cy, groups, of, joins, members, bits, rows, sky, covered };
  layouts.set(seats, Y);
  return Y;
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

// Returns flat arrays, one entry per drawn seat.
export function dressCrowd(seats, theme = {}, { density = 0.93, wet = 0, snow = 0, night = 0, cast = PLAIN } = {}) {
  if (!cast || !cast.length) cast = PLAIN;
  const D = crowdOf(theme);
  let diceAt = (99 ^ D.seed) | 0 || 1;
  // A cheap repeatable generator; each seat draws about twenty numbers.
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

  const Y = layoutOf(seats), { N, X, Z, of, joins, bits, rows, covered } = Y, Ys = Y.Y, yaws = Y.yaw, cxs = Y.cx, cys = Y.cy, skies = Y.sky, groups = Y.groups;
  // Visitors sit together in one corner off their sideline; the loudest
  // home section, all in one color, fills a block behind an end zone.
  const mark = new Uint8Array(N);
  for (const g of groups) g.taken = false;
  block(Y, mark, 1, CENTER_X + 45, MID_Y + 62, N * BLOCKS.visit);
  block(Y, mark, 2, CENTER_X + D.side * 22, MID_Y + 80, N * BLOCKS.loud);
  if (D.share > 0.4) block(Y, mark, 2, CENTER_X - D.side * 44, MID_Y - 30, N * BLOCKS.loud2);

  // How cold it feels, and what that has people wear.
  const cold = clamp(Math.max(D.cold * 0.7 + (night > 0.5 ? 0.15 : 0), snow > 0 ? 1 : wet > 0 ? 0.8 : 0));
  const table = (fan, club) => cast.map((c, i) => {
    let w = Math.exp(-(((c.warm - cold) / 0.5) ** 2)) + 0.2;
    w *= fan ? 0.4 + c.fan : 1.4 - c.fan * 0.9;
    w *= c.fem ? 0.85 : 1.1;
    if (c.hat === 2) w *= 0.1 + cold * cold * 1.3;
    else if (c.hat) w *= 1 + wet * 0.5;
    if (club) w *= c.club ? 2 : 0.8;
    return [i, w];
  });
  const castPick = [table(0, 0), table(1, 0), table(0, 1), table(1, 1)].map(cumulative);
  const skin0 = Int8Array.from(cast, (c) => c.skin[0]), skins1 = Int8Array.from(cast, (c) => c.skin[1] - c.skin[0] + 1);
  const hatted = Uint8Array.from(cast, (c) => (c.hat ? 1 : 0)), greys = Uint8Array.from(cast, (c) => (c.grey ? 1 : 0)), broads = Uint8Array.from(cast, (c) => (c.broad ? 1 : 0));

  const F = {
    n: 0, count: 0, seat, clubSeat, crowd: D,
    pos: new Float32Array(N * 4), col: new Float32Array(N * 18),
    idle: new Uint8Array(N), act: new Uint8Array(N), flag: new Uint8Array(N), turn: new Float32Array(N),
    seed: new Float32Array(N), eager: new Float32Array(N), delay: new Float32Array(N), scale: new Float32Array(N), sky: new Float32Array(N),
    group: new Uint16Array(N),
  };
  const C3 = F.col;
  // top, trim, trousers, skin, hair or hat, local average
  const put = (i, k, c, m = 1) => { const o = i * 18 + k * 3; C3[o] = c[0] * m; C3[o + 1] = c[1] * m; C3[o + 2] = c[2] * m; };
  const blendPut = (i, k, a, b, t, m = 1) => { const o = i * 18 + k * 3; C3[o] = (a[0] + (b[0] - a[0]) * t) * m; C3[o + 1] = (a[1] + (b[1] - a[1]) * t) * m; C3[o + 2] = (a[2] + (b[2] - a[2]) * t) * m; };
  let last = -1, last2 = -1;
  // Who was dressed in each patch of the stands, so the same person does
  // not turn up again a row behind.
  const worn = new Int16Array(4096).fill(-1);
  const patch = (x, y, z) => (Math.imul((x * 0.77 + 4096) | 0, 73856093) ^ Math.imul((y * 0.77 + 4096) | 0, 19349663) ^ Math.imul((z * 0.33 + 4096) | 0, 83492791)) & 4095;

  const dark = [0.5, 0.5, 0.5], altShare = D.second, energy = D.energy, homeShare = D.share, loudSecond = D.out === 1 ? home : home2;
  const wobble = 0.3 * Math.min(1, (1 - density) * 8), thin = 0.02 * Math.min(1, (1 - density) * 10), damp = snow > 0 || wet > 0 ? 0.85 : 1;
  const P = F.pos;
  let left = 0;
  const G = { big: 0.5, small: 0.5, lead: 0.5, fill: 0.5, here: 0.5, fan: 0.5, up: 0.5, eager: 0.5, delay: 0.5, family: neutral[0], away: false, act: 0.5, covered: false, turn: 0.5 };
  for (let j = 0; j < N; j++) {
    const b = bits[j], terrace = (b & 1) !== 0, upper = (b & 8) !== 0, club = (b & 16) !== 0, clubFlag = b & 4 ? FLAG.club : 0;
    const x = X[j], y = Ys[j], z = Z[j], row = rows[j], cx = cxs[j], cy = cys[j];

    // Friends come in twos to fives.
    if (left <= 0 || !joins[j]) {
      left = 1 + Math.floor(rnd() * rnd() * 6) + (rnd() < 0.6 ? 1 : 0);
      G.big = noise(x, y, z, 14, 1); G.small = noise(x, y, z, 4, 2);
      G.lead = noise(x, y, z, 8, 4);
      G.fill = noise(x, y, z, 6, 3);
      G.here = rnd(); G.fan = rnd(); G.up = rnd(); G.eager = rnd(); G.delay = rnd();
      G.family = pick(neutral); G.away = rnd() < 0.008;
      G.act = rnd();
      G.covered = covered(j);
      const tx = CENTER_X - x, ty = MID_Y - y;
      G.turn = clamp(Math.atan2(cx * ty - cy * tx, cx * tx + cy * ty), -0.5, 0.5);
    }
    left--;

    const fill = Math.min(1, density + (G.fill - 0.5) * wobble - (upper ? thin : 0));
    const here = (rnd() < 0.6 ? G.here : rnd()) < fill;
    if (terrace && !here) continue;
    const i = F.n++;
    F.group[i] = of[j];
    F.sky[i] = skies[j];
    F.seed[i] = rnd();
    P[i * 4] = x; P[i * 4 + 1] = y; P[i * 4 + 2] = z; P[i * 4 + 3] = yaws[j];
    const open = terrace || !G.covered;
    if (!here) {
      F.flag[i] = FLAG.empty | (open ? FLAG.front : 0) | clubFlag; F.scale[i] = 1; F.eager[i] = 2;
      for (let k = 0; k < 6; k++) put(i, k, seat);
      continue;
    }
    F.count++;

    const visit = mark[j] === 1, isLoud = mark[j] === 2;
    const isAway = visit || (G.away && !club && !isLoud);
    F.flag[i] = (terrace ? FLAG.terrace : 0) | (isAway ? FLAG.away : 0) | (open ? FLAG.front : 0) | (isLoud ? FLAG.loud : 0) | clubFlag;
    const main = isAway ? away : isLoud ? outCol : home, second = isAway ? away2 : isLoud ? loudSecond : home2;
    let share = isAway ? (visit ? 0.55 : 0.8) : isLoud ? 0.68 : homeShare + (G.big - 0.5) * 0.6 + (G.small - 0.5) * 0.35;
    if (club) share *= 0.85;
    share *= damp;
    share = clamp(share, 0.15, isLoud ? 0.8 : 0.68);
    const r = rnd() < 0.2 ? G.fan : rnd();
    const fan = r < share;
    const alt = fan && !isLoud && rnd() < altShare;
    const base = fan ? (alt ? second : main) : rnd() < 0.35 ? G.family : pick(neutral);
    const choose = castPick[(club ? 2 : 0) + (fan ? 1 : 0)];
    let who = choose[(rnd() * 256) | 0];
    // No twins side by side or just behind.
    const here0 = patch(x, y, z), fore = patch(x + cx * 1.1, y + cy * 1.1, z - 0.5);
    for (let t = 0; t < 4 && (who === last || who === last2 || who === worn[here0] || who === worn[fore]); t++) who = choose[(rnd() * 256) | 0];
    last2 = last;
    last = who;
    worn[here0] = who;
    const tone = isLoud ? 0.6 + rnd() * 0.5 : 0.75 + rnd() * 0.42;
    const shirt = base;
    const tr = rnd();
    const trim = fan ? (alt ? main : tr < 0.35 ? second : tr < 0.65 ? white : black) : tr < 0.25 ? main : tr < 0.5 ? white : tr < 0.8 ? black : dark;
    if (trim === dark) { dark[0] = shirt[0] * 0.7; dark[1] = shirt[1] * 0.7; dark[2] = shirt[2] * 0.7; }

    let up = terrace ? 1 : (upper ? 0.18 : row < 12 ? 0.42 : 0.22) * energy * (0.4 + G.lead * 1.2);
    if (!terrace) { if (isLoud) up = 0.5; if (club) up *= 0.85; if (visit) up += 0.1; }
    const standing = terrace || (rnd() < 0.45 ? G.up : rnd()) < up;
    const first = who * POSES;
    // Some only get to their feet.
    const loudness = (rnd() < 0.4 ? G.act : rnd()) + (isLoud ? -0.3 : 0) + (club ? 0.25 : 0) + (fan ? -0.1 : 0.1);
    F.idle[i] = first + (standing ? 1 : 0);
    F.act[i] = first + (standing || loudness < 0.62 ? 2 : 1);

    // The keenest react first and to the least.
    let eager = (G.eager * 0.5 + rnd() * 0.5) * 0.95;
    if (isLoud) eager *= 0.45;
    if (fan) eager *= 0.85;
    if (club) eager = 0.3 + eager * 0.7;
    if (standing) eager *= 0.8;
    F.eager[i] = clamp(eager, 0.02, 0.98);
    F.delay[i] = clamp(G.delay * 0.6 + rnd() * 0.25 + F.eager[i] * 0.3);
    F.scale[i] = 0.97 + rnd() * 0.09;

    // People never sit dead center, and turn a little toward the middle.
    if (terrace) {
      const off = (rnd() - 0.5) * 0.3, fwd = (rnd() - 0.5) * 0.3;
      P[i * 4] += cx * fwd - cy * off; P[i * 4 + 1] += cy * fwd + cx * off;
    }
    F.turn[i] = G.turn * (standing ? 0.5 : 0.2) + (rnd() - 0.5) * (terrace ? 0.6 : 0.3);

    const tone8 = skin0[who] + ((rnd() * skins1[who]) | 0);
    const hr = rnd();
    const hat = hr < (isLoud ? 0.6 : fan ? 0.4 : 0.25) ? main : hr < 0.5 && fan ? second : pick(caps);
    put(i, 0, shirt, tone);
    // Broad panels of trim stay close to the top.
    blendPut(i, 1, shirt, trim, broads[who] ? 0.6 : 0.85, tone);
    put(i, 2, pick(pants)); put(i, 3, skins[tone8]);
    put(i, 4, hatted[who] ? hat : hair[greys[who] && rnd() < 0.35 ? 7 : tone8 > 4 ? (rnd() * 3) | 0 : (rnd() * 7.2) | 0]);
    const o = i * 18 + 15, a2 = altShare * share, a1 = share * (1 - altShare);
    for (let k = 0; k < 3; k++) { const v = neutralAvg[k] + (second[k] - neutralAvg[k]) * a2; C3[o + k] = v + (main[k] - v) * a1; }
  }
  return F;
}
