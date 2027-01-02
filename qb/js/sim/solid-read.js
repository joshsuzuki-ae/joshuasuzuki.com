// Solid bodies: how big each man is, and readers for what bodies did to
// each other in a snap. Everything here only reads, and judges each record
// at the moment asked for, so live play and replays read the same.

// mass in kg; r body radius, tall top of the helmet, arm sideways reach
// from his middle, all in yards.
export const BULK = {
  QB: { mass: 101, r: 0.32, tall: 2.06, reach: 2.9, arm: 0.85 },
  RB: { mass: 97, r: 0.32, tall: 1.98, reach: 2.8, arm: 0.82 },
  FB: { mass: 110, r: 0.34, tall: 2.02, reach: 2.8, arm: 0.84 },
  WR: { mass: 91, r: 0.31, tall: 2.04, reach: 3.0, arm: 0.88 },
  TE: { mass: 114, r: 0.35, tall: 2.12, reach: 3.1, arm: 0.92 },
  OL: { mass: 142, r: 0.4, tall: 2.12, reach: 2.9, arm: 0.9 },
  DL: { mass: 138, r: 0.4, tall: 2.1, reach: 3.0, arm: 0.92 },
  EDGE: { mass: 118, r: 0.37, tall: 2.1, reach: 3.05, arm: 0.92 },
  LB: { mass: 108, r: 0.34, tall: 2.06, reach: 2.95, arm: 0.88 },
  CB: { mass: 88, r: 0.31, tall: 2.0, reach: 2.85, arm: 0.86 },
  S: { mass: 93, r: 0.31, tall: 2.02, reach: 2.9, arm: 0.86 },
};

export const bulkOf = (p) => BULK[p && p.pos] || BULK.WR;
// How near two free bodies' middles come before they touch.
export const gapOf = (a, b) => bulkOf(a).r + bulkOf(b).r;
export const isSolid = (s) => !!s && s.solid === 1;

const on = (r, t, after) => t >= r.t0 && (r.t1 == null || t <= r.t1 + after);

// The latest collision `id` is in at `t`, or came out of within `after`.
export function bumpAt(s, id, t = s.t, after = 0.4) {
  const L = s.bumps;
  if (!L) return null;
  for (let i = L.length - 1; i >= 0; i--) {
    const r = L[i];
    if ((r.a === id || r.b === id) && on(r, t, after)) return r;
  }
  return null;
}

function latest(L, id, t, after) {
  if (!L) return null;
  for (let i = L.length - 1; i >= 0; i--) if (L[i].id === id && on(L[i], t, after)) return L[i];
  return null;
}
export const swerveAt = (s, id, t = s.t, after = 0) => latest(s.swerves, id, t, after);
export const reachAt = (s, id, t = s.t, after = 0) => latest(s.reaches, id, t, after);

// The touch that decided the throw, once it has happened.
export function touchAt(s, t = s.t) {
  const k = s.ballTouch;
  return k && t >= k.t - 1e-6 ? k : null;
}

// The fight `id` is in at `t`.
export function fightAt(s, id, t = s.t, after = 0) {
  const L = s.fights;
  if (!L) return null;
  for (let i = L.length - 1; i >= 0; i--) {
    const f = L[i];
    if ((f.by === id || f.on === id || f.help === id) && on(f, t, after)) return f;
  }
  return null;
}

export const FIGHT_STRIDE = 4; // push, lev, side, gap
export const createFightNow = () => ({ push: 0, lev: 0, side: 0, gap: 0, beat: null, u: 0 });

// How a fight stands at `t`.
export function fightNow(f, t, out = createFightNow()) {
  const K = f.track;
  const n = K ? Math.floor(K.length / FIGHT_STRIDE) : 0;
  if (n > 0) {
    const x = Math.max(0, Math.min(n - 1, (t - f.t0) / f.dt));
    const i = Math.min(n - 1, Math.floor(x));
    const j = Math.min(n - 1, i + 1);
    const w = x - i;
    const a = i * FIGHT_STRIDE;
    const b = j * FIGHT_STRIDE;
    out.push = K[a] + (K[b] - K[a]) * w;
    out.lev = K[a + 1] + (K[b + 1] - K[a + 1]) * w;
    out.side = K[a + 2] + (K[b + 2] - K[a + 2]) * w;
    out.gap = K[a + 3] + (K[b + 3] - K[a + 3]) * w;
  } else {
    out.push = out.lev = out.side = out.gap = 0;
  }
  out.beat = null;
  out.u = 0;
  const B = f.beats;
  if (B) for (let i = B.length - 1; i >= 0; i--) {
    const e = B[i];
    if (t < e.t) continue;
    if (t <= e.t + e.dur) {
      out.beat = e;
      out.u = e.dur > 0 ? (t - e.t) / e.dur : 1;
    }
    break;
  }
  return out;
}

// The latest way through traffic carrier `id` picked by `t`.
export function carryLaneAt(s, id, t = s.t) {
  const L = s.carryLanes;
  if (!L) return null;
  for (let i = L.length - 1; i >= 0; i--) if (L[i].id === id && L[i].t0 <= t) return L[i];
  return null;
}

// The second blocker in fight `f` at `t`, or null.
export function fightHelpAt(f, t) {
  if (!f || !f.help) return null;
  if (f.helpT0 !== undefined && t < f.helpT0) return null;
  return f.helpT1 != null && t > f.helpT1 ? null : f.help;
}

export const createFightSway = () => ({ x: 0, y: 0, vx: 0, vy: 0 });

// How far off his simulated spot the fight in his block shows `id` at `t`
// (yards), and how fast that is changing (yd/s). Drawn only: the engine
// judges him at p.x, p.y. Zero when there is none.
export function fightSway(s, id, t = s.t, out = createFightSway()) {
  out.x = out.y = out.vx = out.vy = 0;
  const L = s && s.fights;
  if (!L) return out;
  for (let i = L.length - 1; i >= 0; i--) {
    const f = L[i];
    const W = f.sway;
    if (!W || t < f.t0) continue;
    for (let j = 0; j < W.length; j++) {
      const w = W[j];
      if (w.id === id && t >= w.t0 && (w.t1 == null || t < w.t1)) addSway(w, t, out);
    }
  }
  return out;
}

// Adds stretch `w` of a fight's sway at `t` to `out`.
export function addSway(w, t, out) {
  const K = w.path;
  const n = K.length >> 2;
  if (n < 2) return out;
  const x = (t - w.t0) / w.dt;
  if (!(x >= 0)) return out;
  if (x >= n - 1) {
    const a = (n - 1) * 4;
    out.x += K[a];
    out.y += K[a + 1];
    return out;
  }
  const i = Math.floor(x);
  const u = x - i;
  const a = i * 4;
  const dt = w.dt;
  const v = 1 - u;
  const s1 = u * u * (3 - 2 * u);
  const s0 = 1 - s1;
  const m0 = u * v * v * dt;
  const m1 = -u * u * v * dt;
  const d1 = (6 * u * v) / dt;
  const e0 = v * (1 - 3 * u);
  const e1 = u * (3 * u - 2);
  out.x += s0 * K[a] + m0 * K[a + 2] + s1 * K[a + 4] + m1 * K[a + 6];
  out.y += s0 * K[a + 1] + m0 * K[a + 3] + s1 * K[a + 5] + m1 * K[a + 7];
  out.vx += d1 * (K[a + 4] - K[a]) + e0 * K[a + 2] + e1 * K[a + 6];
  out.vy += d1 * (K[a + 5] - K[a + 1]) + e0 * K[a + 3] + e1 * K[a + 7];
  return out;
}

// The same for everyone at once, for a view that draws them all each
// frame: fills `into`, a Map of id to { x, y, vx, vy }, with the men who
// have any at `t`, and returns it. A copy of a snap stripped of its
// records (no `physics`) has none.
export function fightSways(s, t, into = new Map()) {
  into.clear();
  const L = s && s.physics === 2 && s.phase !== "presnap" ? s.fights : null;
  if (!L) return into;
  for (let i = 0; i < L.length; i++) {
    const f = L[i];
    const W = f.sway;
    if (!W || t < f.t0) continue;
    for (let j = 0; j < W.length; j++) {
      const w = W[j];
      if (t < w.t0 || (w.t1 != null && t >= w.t1)) continue;
      let o = into.get(w.id);
      if (!o) into.set(w.id, (o = createFightSway()));
      addSway(w, t, o);
    }
  }
  return into;
}

// Whether a shovel's back drives on across by himself once the ball is pulled.
export const drivesAcross = (s) => isSolid(s) && !!s.rpoRun && !!s.rpoRun.back && s.rpoRun.back.drive > 0;
