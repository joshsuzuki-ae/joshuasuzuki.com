// Who sits where, what they wear and how they behave.
import { dice, lin, mix3 } from "../../../render/shared.js";

const NEUTRAL = ["#3a3c40", "#4c4e52", "#5d5f63", "#7b7a77", "#a09b92", "#aaa7a1", "#3a4252", "#56637a", "#6f6455", "#555a4b", "#6e4c45", "#33353a"].map((c) => lin(c));
const DRESSY = ["#a8a49c", "#8690a0", "#aaa290", "#3b4454", "#6e6f72", "#2c2e33", "#8a8072"].map((c) => lin(c));
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const hash = (v) => { const s = String(v); let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return ((h >>> 0) % 10007) / 10007; };

/** Cloth dyed in a team colour: less saturated than print, worn and unevenly dyed. */
function cloth(c, fade, k, warm) {
  let o = c.map((v) => v + 0.01);
  // Limit both brightness and the strongest channel to what dyed cloth reflects.
  let g = lum(o);
  if (g < 0.06) o = o.map((v) => v * (0.06 / g) ** 0.6);
  g = lum(o);
  if (g > 0.3) o = o.map((v) => v * (0.3 / g) ** 0.75);
  const hi = Math.max(...o);
  if (hi > 0.3) o = o.map((v) => v * (0.3 / hi) ** 0.8);
  g = lum(o);
  const grey = g * 0.8 + 0.008;
  o = mix3(o, [grey, grey, grey * 0.98], fade);
  return [o[0] * k * (1 + warm), o[1] * k * (1 + warm * 0.8), o[2] * k * (1 - warm)].map((v) => Math.min(0.8, Math.max(0.012, v)));
}

export function palette(t) {
  const theme = t || {};
  const side = (t, d) => [lin((t && t.primary) || d[0]), lin((t && (t.secondary || t.accent)) || d[1])];
  return { home: side(theme.home, ["#8a1c24", "#c8a040"]), away: side(theme.away, ["#1f3f7a", "#b0b0b0"]) };
}

export function colorsOf(p, pal) {
  const [a, b] = p.away ? pal.away : pal.home;
  const top = p.wear === 0 ? cloth(a, p.fade, p.k, p.warm) : p.wear === 1 ? cloth(b, p.fade + 0.15, p.k * 0.85, p.warm) : p.neutral.map((v) => v * p.k);
  // Second colour of a garment: beanie, inner shirt, jersey stripes.
  let trim;
  if (p.hat || !p.jersey) {
    const t = p.trimPick;
    trim = t < 0.4 ? (p.wear === 0 && p.hat ? top.map((v) => v * 0.75) : cloth(a, 0.25, p.k * 0.9, 0)) : t < 0.5 ? cloth(b, 0.3, 0.8, 0) : p.neutral.map((v) => v * (t < 0.75 ? 0.9 : 1.2));
  } else trim = p.trimPick < 0.45 ? cloth(b, 0.25, 0.8, 0) : p.trimPick < 0.8 ? [0.4 * p.k, 0.39 * p.k, 0.37 * p.k] : top.map((v) => v * 0.45);
  return [top, trim];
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
    fans.forEach((f, i) => f.idle.forEach((p) => { if (!!poses[p].sit === sit) out.push({ p, w: (club ? (f.club ? 4 : f.style === "jersey" ? 0.3 : 1) : f.club ? 0.6 : 1) / (f.idle.length > 1 ? 1.5 : 1) }); }));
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
      const s = seats[i], fill = s.upper ? density - 0.03 : density + 0.02;
      if (gap > 0) { gap--; continue; }
      if (rnd() > fill) { if (rnd() < 0.3 && density < 0.99) gap = 1; continue; }
      const mood = hash(`${s.section}|${s.upper ? 1 : 0}`);
      if (left-- <= 0) {
        left = Math.floor(rnd() * 4);
        const chance = s.club ? 0.12 : 0.18 + 0.4 * mood * mood + (s.row < 3 && !s.upper ? 0.15 : 0);
        up = rnd() < chance; keen = rnd();
      }
      const stand = !!s.stand || (rnd() < 0.85 ? up : !up && rnd() < 0.3);
      const pool = pools[(s.club ? 2 : 0) + (stand ? 0 : 1)];
      let p = choose(pool);
      for (let t = 0; t < 4 && taken.includes(poses[p].fan); t++) p = choose(pool);
      taken.push(poses[p].fan); if (taken.length > 3) taken.shift();
      const f = fans[poses[p].fan], jersey = f.style === "jersey";
      const share = s.club ? 0.35 : jersey ? 0.9 : 0.64 + 0.14 * (mood - 0.5);
      const w = rnd();
      const wear = w < share * (s.away ? 0.72 : 0.95) ? 0 : w < share ? 1 : 2;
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
        jersey, hat: f.hat === "beanie",
        fade: wear < 2 ? (jersey ? 0.12 : 0.18) + rnd() ** 1.3 * 0.32 : 0, k: wear < 2 ? 0.6 + rnd() * 0.5 : 0.8 + rnd() * 0.35, warm: (rnd() - 0.5) * 0.3,
        neutral: pick(s.club ? DRESSY : NEUTRAL), trimPick: rnd(),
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
