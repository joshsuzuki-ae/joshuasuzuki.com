// Who sits where, what they wear and how they behave. The clustered
// colours and the cloth curve build on qb/gfx/render/crowd.js.
import { dice, lin, mix3 } from "../../../render/shared.js";

const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const hash = (v) => { const s = String(v); let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return ((h >>> 0) % 10007) / 10007; };

// Smooth repeatable noise in [0, 1].
function h3(x, y, z) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x, y, z, size, seed) {
  x /= size; y /= size; z /= size * 0.6;
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
  const e = (t) => t * t * (3 - 2 * t), u = e(x - X), v = e(y - Y), w = e(z - Z);
  const h = (a, b, c) => h3(X + a + seed * 101, Y + b, Z + c), l = (a, b, t) => a + (b - a) * t;
  return l(l(l(h(0, 0, 0), h(1, 0, 0), u), l(h(0, 1, 0), h(1, 1, 0), u), v), l(l(h(0, 0, 1), h(1, 0, 1), u), l(h(0, 1, 1), h(1, 1, 1), u), v), w);
}

/** Cloth in daylight: a little less saturated, and never glaring white. */
export function cloth(c) {
  const g = lum(c), peak = Math.max(...c), sat = peak > 0 ? (peak - Math.min(...c)) / peak : 0;
  const m = mix3(c, [g, g, g], 0.1 + 0.25 * sat), l = lum(m);
  const want = 0.025 + (l < 0.13 ? l : 0.13 + (l - 0.13) * 0.28) * 0.8;
  const out = mul(m, want / Math.max(l, 1e-3)), top = Math.max(...out);
  return top > 0.5 ? mul(out, 0.5 / top) : out;
}
const NEUTRAL = ["#34363b", "#4d5057", "#8e8c88", "#a09c95", "#2c2d31", "#3a3c42", "#5f6268", "#77797d", "#33405a", "#5d6c82", "#9a8b74", "#4b5446", "#6a4a3c"].map((c) => cloth(lin(c)));
const DRESSY = ["#a8a49c", "#8690a0", "#aaa290", "#3b4454", "#6e6f72", "#2c2e33", "#8a8072"].map((c) => cloth(lin(c)));
const TRIMS = [mul(cloth(lin("#d8d4cc")), 0.8), cloth(lin("#26272b"))];
const mean = (a) => [0, 1, 2].map((k) => a.reduce((s, c) => s + c[k], 0) / a.length);
const NEUTRAL_AVG = mean(NEUTRAL), DRESSY_AVG = mean(DRESSY);

export function palette(t) {
  const theme = t || {};
  const side = (s, d) => [lin((s && s.primary) || d[0]), lin((s && (s.secondary || s.accent)) || d[1])];
  const raw = { home: side(theme.home, ["#8a1c24", "#c8a040"]), away: side(theme.away, ["#1f3f7a", "#b0b0b0"]) };
  const tame = (c) => mul(c, Math.min(1, 0.14 / lum(c)));
  return { ...raw, dyed: { home: [cloth(raw.home[0]), mix3(cloth(raw.home[1]), [0.08, 0.08, 0.08], 0.3)], away: raw.away.map((c) => tame(cloth(c))) } };
}

/** Top, trim and the local average that distant fans settle toward. */
export function colorsOf(p, pal) {
  const [a, b] = p.away ? pal.dyed.away : pal.dyed.home;
  const top = mul(p.wear === 0 ? a : p.wear === 1 ? b : p.neutral, p.k);
  const t = p.trimPick;
  const trim = t < 0.28 ? TRIMS[0] : t < 0.55 ? TRIMS[1] : t < 0.8 ? (p.wear === 0 ? b : a) : mul(top, 0.7);
  return [top, trim, mix3(mix3(p.club ? DRESSY_AVG : NEUTRAL_AVG, b, 0.1), mul(a, 0.95), p.share)];
}

/** Groups seats into runs along a row, whatever order they came in. */
export function runs(seats) {
  const key = (x, y) => (Math.floor(x / 1.2) + 4096) * 8192 + Math.floor(y / 1.2) + 4096;
  const grid = new Map();
  seats.forEach((s, i) => { const k = key(s.x, s.y); let l = grid.get(k); if (!l) grid.set(k, (l = [])); l.push(i); });
  const near = (x, y, fn) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const l = grid.get(key(x + i * 1.2, y + j * 1.2)); if (l) for (const n of l) fn(n); } };
  const next = new Int32Array(seats.length).fill(-1), prev = new Int32Array(seats.length).fill(-1);
  const front = new Int32Array(seats.length).fill(-1);
  seats.forEach((s, i) => {
    const cx = Math.cos(s.yaw), cy = Math.sin(s.yaw);
    let best = 1.0, bf = 1.5;
    near(s.x, s.y, (j) => {
      if (j === i) return;
      const o = seats[j], dx = o.x - s.x, dy = o.y - s.y, f = dx * cx + dy * cy, l = -dx * cy + dy * cx, dz = o.z - s.z;
      if (Math.abs(dz) < 0.15 && Math.abs(f) < 0.3 && l > 0.2 && l < best && Math.cos(o.yaw - s.yaw) > 0.9) { best = l; next[i] = j; }
      if (f > 0.5 && f < bf && Math.abs(l) < 0.45 && Math.abs(dz) < 1.0) { bf = f; front[i] = j; }
    });
    if (next[i] >= 0) {
      if (prev[next[i]] < 0) prev[next[i]] = i; else next[i] = -1;
    }
  });
  const list = [], seen = new Uint8Array(seats.length);
  const walk = (i) => {
    const run = [];
    for (let j = i; j >= 0 && !seen[j]; j = next[j]) { seen[j] = 1; run.push(j); }
    list.push(run);
  };
  for (let i = 0; i < seats.length; i++) if (prev[i] < 0) walk(i);
  for (let i = 0; i < seats.length; i++) if (!seen[i]) walk(i); // closed rings
  return { list, front, next, prev };
}

export function populate(seats, meta, density = 0.93, seed = 99) {
  const rnd = dice(seed), pick = (a) => a[Math.floor(rnd() * a.length)];
  const R = runs(seats);
  const { fans, poses } = meta;
  const idle = (sit, club) => {
    const out = [];
    // Someone already standing does not sit down to cheer.
    fans.forEach((f, i) => f.idle.forEach((p) => { if (!!poses[p].sit === sit && (sit || !poses[f.act].sit)) out.push({ p, w: (club ? (f.club ? 4 : f.style === "jersey" ? 0.3 : 1) : f.club ? 0.6 : 1) / (f.idle.length > 1 ? 1.5 : 1) }); }));
    return out;
  };
  const pools = [idle(false, false), idle(true, false), idle(false, true), idle(true, true)];
  const choose = (pool) => { let t = 0; for (const o of pool) t += o.w; let r = rnd() * t; for (const o of pool) if ((r -= o.w) <= 0) return o.p; return pool[0].p; };
  const people = new Array(seats.length).fill(null);
  for (const run of R.list) {
    // People come in small groups and tend to stand or sit together.
    let left = 0, up = false, keen = 0.5, gap = 0;
    const taken = [];
    for (const i of run) {
      const s = seats[i], fill = Math.min(1, density + (noise(s.x, s.y, s.z, 6, 3) - 0.5) * 0.3 * Math.min(1, (1 - density) * 8));
      if (gap > 0) { gap--; continue; }
      if (rnd() > fill) { if (rnd() < 0.3 && density < 0.99) gap = 1; continue; }
      const mood = hash(`${s.section}|${s.upper ? 1 : 0}`);
      if (left-- <= 0) {
        left = Math.floor(rnd() * 4);
        const lead = noise(s.x, s.y, s.z, 8, 4);
        const chance = s.club ? 0.12 : ((!s.upper && s.row < 8 ? 0.34 : 0.16) + 0.06 * mood) * (0.4 + lead * 1.2);
        up = rnd() < chance; keen = rnd();
      }
      const stand = !!s.stand || (rnd() < 0.85 ? up : !up && rnd() < 0.3);
      const pool = pools[(s.club ? 2 : 0) + (stand ? 0 : 1)];
      let p = choose(pool);
      for (let t = 0; t < 4 && taken.includes(poses[p].fan); t++) p = choose(pool);
      taken.push(poses[p].fan); if (taken.length > 3) taken.shift();
      const f = fans[poses[p].fan], jersey = f.style === "jersey";
      const big = noise(s.x, s.y, s.z, 14, 1), small = noise(s.x, s.y, s.z, 3.5, 2);
      const share = Math.min(0.8, Math.max(0.2, (s.away ? 0.35 : s.club ? 0.3 : 0.48) + (big - 0.5) * 0.7 + (small - 0.5) * 0.35));
      const w = rnd(), mine = Math.min(0.95, share + (jersey ? 0.25 : -0.05));
      const wear = w < mine ? 0 : w < mine + 0.05 ? 1 : 2;
      const others = s.club ? DRESSY : NEUTRAL;
      // Friends in the same colours: a few seats share one neutral.
      const family = others[Math.floor(h3(Math.floor(s.x / 2.2), Math.floor(s.y / 2.2), Math.floor(s.z / 1.1)) * others.length)];
      const sc = 0.95 + rnd() * 0.1;
      const jitter = (rnd() - 0.5) * (stand ? 0.5 : 0.25);
      const lat = (rnd() - 0.5) * 0.08, dep = (rnd() - 0.5) * (s.stand ? 0.3 : 0.06);
      const act = poses[f.act];
      // How keen: keen fans rise or clap early, calm ones stay put.
      let zeal = Math.min(1, Math.max(0, (keen * 0.5 + rnd() * 0.5) * 1.1 + (act.act === 1 ? 0.12 : -0.05) + (s.club ? -0.2 : 0) + (s.stand ? 0.2 : 0) + (stand ? 0.1 : 0)));
      people[i] = {
        i, x: s.x + Math.cos(s.yaw) * dep - Math.sin(s.yaw) * lat, y: s.y + Math.sin(s.yaw) * dep + Math.cos(s.yaw) * lat, z: s.z,
        seatYaw: s.yaw, yaw: s.yaw + jitter, pose: p, act: f.act, scale: sc, seed: rnd(), mirror: rnd() < 0.5,
        terrace: !!s.stand, away: !!s.away, wear, zeal,
        share, club: !!s.club, k: 0.75 + rnd() * 0.4,
        neutral: rnd() < 0.5 ? family : pick(others), trimPick: rnd(),
        sun: s.sun, amb: s.amb, sky: s.sky ?? 1,
      };
    }
  }
  for (const p of people) {
    if (!p) continue;
    const fr = R.front[p.i], nx = R.next[p.i], pv = R.prev[p.i];
    p.crowdF = fr >= 0 && people[fr] ? 1 : 0;
    p.sides = (nx >= 0 && people[nx] ? 0.5 : 0) + (pv >= 0 && people[pv] ? 0.5 : 0);
  }
  return people;
}
