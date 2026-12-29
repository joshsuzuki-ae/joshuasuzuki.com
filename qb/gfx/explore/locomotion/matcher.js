// Motion matching over the same library. A few times a second each player
// looks for the frame whose legs and upcoming trajectory fit best, then
// enters that frame through inertialization.
import { clamp, wrap, damp, smooth } from "./math.js";
import { makePose, makeFK, forwardLegs } from "./rig.js";
import { sample, clipSpeed, channel, roleOf, sectorOf, STRIDE } from "./library.js";
import { cutTo, idleFor, predict } from "./animator.js";

const AHEAD = [0.2, 0.4, 0.65];
// 0..5 trajectory xz, 6..11 facing xz, 12..17 feet, 18..23 foot velocity, 24..26 hip velocity.
const D = 27, BLK = 16;
export const WEIGHTS = { traj: 2.2, face: 1.5, feet: 0.75, footV: 0.7, hipV: 1.8, stay: 1, cycleBias: -1, follow: 0.7, every: 0.15, half: 0.12 };

// Root of clip c `ahead` clip-seconds after frame i, in that frame's space.
function rootAt(L, c, i, ahead, o) {
  const X = L.X, b = (c.at + i) * STRIDE;
  if (c.loop) { o[0] = X[b + 8] * ahead; o[1] = X[b + 9] * ahead; o[2] = 0; return o; }
  let x = i + ahead / c.dt, ext = 0;
  if (x > c.n - 1) { ext = (x - c.n + 1) * c.dt; x = c.n - 1; }
  const k = Math.min(Math.floor(x), c.n - 2), f = x - k, p = (c.at + k) * STRIDE, q = p + STRIDE;
  const yaw = X[p + 7] + (X[q + 7] - X[p + 7]) * f, vx = X[p + 8], vz = X[p + 9];
  const dx = X[p + 5] + (X[q + 5] - X[p + 5]) * f + (vx * Math.cos(yaw) + vz * Math.sin(yaw)) * ext - X[b + 5];
  const dz = X[p + 6] + (X[q + 6] - X[p + 6]) * f + (vz * Math.cos(yaw) - vx * Math.sin(yaw)) * ext - X[b + 6];
  const cs = Math.cos(X[b + 7]), sn = Math.sin(X[b + 7]);
  o[0] = dx * cs - dz * sn; o[1] = dx * sn + dz * cs; o[2] = yaw - X[b + 7];
  return o;
}

function temposFor(L, c) {
  if (c.type === "cycle") {
    if (roleOf(c) !== "gait") return [];
    const k = sectorOf(c.dir), lad = L.sets.ladders[k];
    if (k === 1 || k === 2) return [1, 1.3];
    if (c === lad[0]) return [0.75, 1];
    if (k === 3) return c === lad[lad.length - 1] ? [1, 1.25] : [0.9, 1.1];
    return lad.length > 6 && lad[lad.indexOf(c) - 1].speed > c.speed * 0.85 && c !== lad[lad.length - 1] ? [1] : [0.9, 1.1];
  }
  if (c.name === "ready") return [1];
  if (c.loop || c.type === "layer" || c.role === "off") return [];
  if (c.full) return [1];
  // Most takes top out near 5 yd/s, so the search also sees quicker passes.
  if (Math.abs(channel(L, c, c.dur * 0.5, 9)) < c.peak * 0.4 && c.type === "free") return [1];
  return c.peak < 6.5 ? [1, 1.35] : [1, 1.25];
}

export function buildDatabase(L, W = WEIGHTS) {
  const ranges = [];
  let n = 0;
  for (const c of L.clips) for (const tempo of temposFor(L, c)) {
    const every = c.dt < 0.02 ? 3 : 2;
    const r = { c, tempo, every, at: n, play: Math.min(tempo, 1.3), n: c.loop ? Math.ceil(c.n / every) : Math.max(1, Math.floor((c.n - 0.35 / c.dt) / every)) };
    ranges.push(r); n += r.n;
  }
  const span = {};
  for (const r of ranges) { const k = r.c.name.replace("~", ""); r.span = span[k] ||= [r.at, 0]; r.span[1] = r.at + r.n; }
  const F = new Float32Array(n * D), owner = new Int32Array(n), bias = new Float32Array(n);
  const pose = makePose(), A = makeFK(), B = makeFK(), o = [0, 0, 0], h = 1 / 30;
  ranges.forEach((r, ri) => {
    const { c, tempo } = r;
    for (let j = 0; j < r.n; j++) {
      const id = r.at + j, i = j * r.every, t = i * c.dt, k = id * D;
      owner[id] = ri; bias[id] = c.loop ? W.cycleBias : Math.abs(tempo - 1) * 2;
      AHEAD.forEach((T, m) => {
        rootAt(L, c, i, T * tempo, o);
        F[k + m * 2] = o[0]; F[k + m * 2 + 1] = o[1]; F[k + 6 + m * 2] = Math.sin(o[2]); F[k + 7 + m * 2] = Math.cos(o[2]);
      });
      forwardLegs(L.rig, sample(L, c, t, pose), A); forwardLegs(L.rig, sample(L, c, t + h, pose), B);
      const x = (c.at + i) * STRIDE;
      [42, 72].forEach((g, s) => {
        for (let m = 0; m < 3; m++) { F[k + 12 + s * 3 + m] = A.gp[g + m]; F[k + 18 + s * 3 + m] = ((B.gp[g + m] - A.gp[g + m]) / h) * r.play; }
      });
      F[k + 24] = L.X[x + 8] * tempo; F[k + 25] = ((B.gp[4] - A.gp[4]) / h) * r.play; F[k + 26] = L.X[x + 9] * tempo;
    }
  });
  // Whiten each feature group and apply its weight.
  const mean = new Float32Array(D), scale = new Float32Array(D);
  for (let i = 0; i < n * D; i++) mean[i % D] += F[i] / n;
  for (const [a0, a1, wt] of [[0, 6, W.traj], [6, 12, W.face], [12, 18, W.feet], [18, 24, W.footV], [24, 27, W.hipV]]) {
    let s = 0;
    for (let i = 0; i < n; i++) for (let d = a0; d < a1; d++) s += (F[i * D + d] - mean[d]) ** 2;
    scale.fill(wt / Math.sqrt(s / (n * (a1 - a0))), a0, a1);
  }
  for (let i = 0; i < n * D; i++) F[i] = (F[i] - mean[i % D]) * scale[i % D];
  // Bounding boxes over runs of frames prune the search.
  const nb = Math.ceil(n / BLK), lo = new Float32Array(nb * D).fill(1e9), hi = new Float32Array(nb * D).fill(-1e9), mb = new Float32Array(nb).fill(1e9);
  for (let i = 0; i < n; i++) {
    const b = (i / BLK) | 0;
    mb[b] = Math.min(mb[b], bias[i]);
    for (let d = 0; d < D; d++) { lo[b * D + d] = Math.min(lo[b * D + d], F[i * D + d]); hi[b * D + d] = Math.max(hi[b * D + d], F[i * D + d]); }
  }
  return { F, n, ranges, owner, bias, mean, scale, lo, hi, mb, nb, W, ready: ranges.find((r) => r.c.name === "ready").at };
}

function cost(db, q, i, cap) {
  let e = db.bias[i]; const F = db.F, k = i * D;
  for (let d = 0; d < D && e < cap; d++) { const x = F[k + d] - q[d]; e += x * x; }
  return e;
}
// Frames in [s0, s1) are off limits.
function search(db, q, cap, s0, s1) {
  const { lo, hi, mb } = db;
  let best = -1;
  for (let b = 0; b < db.nb; b++) {
    let e = mb[b]; const k = b * D;
    for (let d = 0; d < D && e < cap; d++) {
      const v = q[d], x = v < lo[k + d] ? lo[k + d] - v : v > hi[k + d] ? v - hi[k + d] : 0;
      e += x * x;
    }
    if (e >= cap) continue;
    for (let i = b * BLK, end = Math.min(db.n, i + BLK); i < end; i++) { if (i >= s0 && i < s1) continue; const c = cost(db, q, i, cap); if (c < cap) { cap = c; best = i; } }
  }
  return best;
}

export function createMatcher(a) {
  const L = a.lib, db = (L.db ||= buildDatabase(L, { ...WEIGHTS, ...a.opt.weights })), W = db.W, ready = L.byName.ready;
  const q = new Float32Array(D), fut = new Float64Array(3), st = {}, fk = makeFK();
  const reset = () => Object.assign(st, { r: null, idle: null, t: 0, wait: 0, rate: 1, adj: 1, hold: 0 });
  const norm = (d, v) => (v - db.mean[d]) * db.scale[d];

  function find(ended) {
    // The same assumption the blend system gets: a receiver leaves his stance at full effort.
    a.burst = st.idle === L.byName.stance_receiver && a.lvz > Math.abs(a.lvx);
    for (let m = 0; m < 3; m++) {
      predict(a, AHEAD[m], fut);
      const ex = (fut[0] - a.x) / a.scale, ey = (fut[1] - a.y) / a.scale, f = wrap(fut[2] - a.heading);
      q[m * 2] = norm(m * 2, -ex * a.sin + ey * a.cos); q[m * 2 + 1] = norm(m * 2 + 1, ex * a.cos + ey * a.sin);
      q[6 + m * 2] = norm(6 + m * 2, Math.sin(f)); q[7 + m * 2] = norm(7 + m * 2, Math.cos(f));
    }
    a.burst = false;
    const r0 = st.r, cur = r0 ? r0.at + Math.min(r0.n - 1, Math.round(st.t / r0.c.dt / r0.every)) : -1;
    for (let d = 12; d < 27; d++) q[d] = db.F[(cur >= 0 ? cur : db.ready) * D + d];
    if (st.idle) {
      forwardLegs(L.rig, a.raw, fk);
      for (let m = 0; m < 6; m++) { q[12 + m] = norm(12 + m, fk.gp[m < 3 ? 42 + m : 69 + m]); q[18 + m] = norm(18 + m, 0); }
    }
    // Mixing in the asked-for velocity lets the search catch a hard start.
    const kv = cur < 0 ? 1 : W.follow;
    q[24] += (norm(24, a.lvx) - q[24]) * kv; q[26] += (norm(26, a.lvz) - q[26]) * kv;
    // Never hop around inside the stretch that is already playing.
    let s0 = 0, s1 = 0;
    if (r0 && !r0.c.loop) { s0 = r0.span[0]; s1 = r0.span[1]; }
    else if (r0) { s0 = r0.at; s1 = r0.at + r0.n; }
    const id = search(db, q, cur >= 0 && !ended ? cost(db, q, cur, 1e9) - W.stay : 1e9, s0, s1);
    st.wait = W.every + (r0 ? 0 : (a.opt.seed % 9) / 60);
    if (id < 0) return 0;
    const r = db.ranges[db.owner[id]], t = (id - r.at) * r.every * r.c.dt;
    st.r = r;
    if (r0 && r.c === r0.c) { st.adj *= r0.play / r.play; return 0; } // same cycle, other tempo
    st.t = t;
    const had = r0 || st.idle;
    st.idle = null;
    if (!had) return 0;
    a.switches++;
    return W.half;
  }

  function update(dt) {
    const v = a.speed, idle = L.byName[idleFor(a.flags)];
    // Stances and special idles sit outside the search.
    st.hold = st.idle && idle === ready ? st.hold + dt : 0;
    if (v < (st.idle === L.byName.stance_receiver ? 0.8 : 0.4) && (idle !== ready || (st.idle && st.hold < 0.25))) {
      if (idle !== ready && st.idle !== idle) {
        if (st.idle || st.r) { sample(L, idle, a.time - dt, a.before); cutTo(a, 0.18); }
        st.idle = idle; st.r = null;
      }
      sample(L, st.idle, a.time, a.raw);
      a.state = "idle"; a.clip = st.idle.name;
      return;
    }
    if (st.r) { st.t += dt * st.rate; if (st.r.c.loop) st.t %= st.r.c.dur; }
    st.wait -= dt;
    const first = !st.r, ended = !first && !st.r.c.loop && st.t > st.r.c.dur - 0.12;
    const half = first || ended || st.wait <= 0 ? find(ended) : 0;
    const c = st.r.c, cs = clipSpeed(L, c, st.t), goal = cs > 1 && v > 1 ? clamp(Math.sqrt(v / (cs * st.r.play)), 0.88, 1.12) : 1;
    st.adj = first || half ? goal : st.adj + (goal - st.adj) * damp(0.08, dt);
    st.rate = st.r.play * st.adj;
    sample(L, c, st.t, a.raw);
    if (half) { sample(L, c, st.t - dt * st.rate, a.before); cutTo(a, half); }
    const ctl = a.ctl;
    if (cs > 1 && v > 0.8) {
      ctl.dirX = channel(L, c, st.t, 8) / cs; ctl.dirZ = channel(L, c, st.t, 9) / cs;
      ctl.stride = 1 + clamp(v / (cs * st.rate) - 1, -0.35, 0.25) * smooth(0.8, 1.5, v);
      ctl.warp = clamp(wrap(Math.atan2(a.lvx, a.lvz) - Math.atan2(ctl.dirX, ctl.dirZ)), -0.6, 0.6);
      ctl.keepChest = 0.6;
    }
    if (!c.loop) { ctl.lean = 0.6; if (c.type === "cut") { ctl.sink *= 0.5; ctl.splay = 0; } }
    a.state = c.loop ? (!c.speed ? "idle" : Math.abs(c.dir) < 0.1 ? "run" : Math.abs(c.dir) > 3 ? "backpedal" : "shuffle") : c.type;
    a.clip = c.name;
  }
  reset();
  return { update, reset, st };
}
