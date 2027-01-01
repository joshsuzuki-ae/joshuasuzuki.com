// Reading a ball carrier's cuts off his path: ahead of time from a tape's
// recording, or as they happen in live play. Only his own path is read.
import { clamp, wrap } from "../../locomotion/math.js";

const SLOTS = 7, STEP = 1 / 60; // a recorded step: seven numbers a man, the phase last
export const LEAST = 0.38; // radians a turn must make to count as a cut
export const MOST = 1.95; // past this it is a turn back, left to locomotion

const taped = new WeakMap();

function fits(rec, s) {
  const st = rec && rec.state, f = rec && rec.frames;
  return !!st && !!f && f.length > 8 && !!st.offense && !!st.defense && st.offense === s.offense &&
    !!f[0] && f[0].length === (st.offense.length + st.defense.length) * SLOTS + 5;
}

// Finds the cuts in a sampled path. `h` headings and `v` speeds every `dt`
// seconds from index a to b. Each cut: { t (plant), turn, h0, h1, v }.
// A bend is a stretch turning one way; its plant comes as it gets going.
export function findCuts(h, v, n, dt, t0, a = 0, b = n - 1) {
  const S = Math.max(1, Math.round(0.07 / dt)), gap = Math.round(0.1 / dt), span = Math.round(0.6 / dt), out = [];
  const rate = (i) => { const i0 = Math.max(a, i - S), i1 = Math.min(b, i + S); return i1 > i0 ? wrap(h[i1] - h[i0]) / ((i1 - i0) * dt) : 0; };
  let i = a;
  while (i <= b) {
    const r0 = rate(i);
    if (Math.abs(r0) < 0.7) { i++; continue; }
    const sg = Math.sign(r0);
    let e = i, k = i, peak = Math.abs(r0);
    for (let j = i + 1; j <= b && j - e <= gap; j++) {
      const r = rate(j) * sg;
      if (r < -0.5) break;
      if (r >= 0.6) { e = j; if (r > peak) { peak = r; k = j; } }
    }
    const next = e + 1;
    // A long even sweep is no cut.
    if (peak > 0.9) {
      let p = k;
      while (p > i && rate(p - 1) * sg > Math.max(0.6, peak * 0.4)) p--;
      const q = Math.min(e, p + span);
      let all = wrap(h[q] - h[p]);
      // Turning back on himself is locomotion's.
      const whole = Math.abs(wrap(h[e] - h[i])) + ((e - i) * dt > 1.5 ? 1 : 0);
      let low = v[p];
      for (let j = p; j <= q; j++) low = Math.min(low, v[j]);
      const at = Math.min(k, p + Math.round(0.04 / dt));
      const prev = out[out.length - 1], t = t0 + at * dt;
      if (Math.abs(all) >= LEAST && Math.abs(all) <= MOST && whole < 2.6 && all * sg > 0 && v[p] >= 3 && low >= 2.2 && v[q] >= 3 && (!prev || t - prev.t > 0.7)) {
        all = sg * Math.min(Math.abs(all), 1.6);
        out.push({ t, turn: all, h0: h[p], h1: h[p] + all, v: v[at] });
      }
    }
    i = next;
  }
  return out;
}

// The carrier's recorded path on this tape, or null.
export function tapedPath(tape, s, id) {
  const rec = tape && tape.recording;
  if (!rec || !fits(rec, s)) return null;
  let c = taped.get(rec);
  if (c && c.id === id && c.n === rec.frames.length && c.first === rec.frames[0]) return c.path;
  const st = rec.state, F = rec.frames, n = F.length;
  let idx = st.offense.findIndex((p) => p.id === id);
  if (idx < 0) { idx = st.defense.findIndex((p) => p.id === id); if (idx >= 0) idx += st.offense.length; }
  let path = null;
  if (idx >= 0) {
    const o = idx * SLOTS, x = new Float32Array(n), y = new Float32Array(n), h = new Float32Array(n), v = new Float32Array(n);
    let a = -1, b = n - 1, last = F[0][o + 2];
    for (let i = 0; i < n; i++) {
      const f = F[i], vx = f[o + 3], vy = f[o + 4], ph = f[f.length - 1];
      x[i] = f[o]; y[i] = f[o + 1]; v[i] = Math.hypot(vx, vy);
      h[i] = last = v[i] > 0.8 ? Math.atan2(vy, vx) : last;
      if (ph === 2 && a < 0) a = i;
    }
    // A run may be marked dead for a step while its result is settled.
    while (b > 0 && F[b][F[b].length - 1] === 3) b--;
    const T = st.tackle;
    if (T && Number.isFinite(T.t0)) b = Math.min(b, Math.floor(T.t0 / STEP) - 1);
    // A quarterback who runs with it before the phase turns.
    if (st.qb && st.qb.id === id) {
      const from = Number.isFinite(st.crossedAt) ? st.crossedAt : st.scramble && Number.isFinite(st.scramble.t0) ? st.scramble.t0 : st.tucked > 0 ? st.tucked : NaN;
      if (Number.isFinite(from)) a = Math.max(0, Math.round(from / STEP) - 1);
    }
    path = { x, y, h, v, n, cuts: a >= 0 && b - a > 20 ? findCuts(h, v, n, STEP, STEP, a, b) : [] };
  }
  taped.set(rec, { id, n, first: F[0], path });
  return path;
}

// Samples a recorded path at `t` into o { x, y, h, v }.
export function pathAt(P, t, o) {
  const u = clamp(t / STEP - 1, 0, P.n - 1), i = Math.min(P.n - 2, Math.floor(u)), f = u - i;
  o.x = P.x[i] + (P.x[i + 1] - P.x[i]) * f; o.y = P.y[i] + (P.y[i + 1] - P.y[i]) * f;
  o.h = P.h[i] + wrap(P.h[i + 1] - P.h[i]) * f; o.v = P.v[i] + (P.v[i + 1] - P.v[i]) * f;
  return o;
}

// ---- Live.
const N = 16, EVERY = 0.05;
export const createWatch = () => ({ h: new Float64Array(N), v: new Float64Array(N), at: 0, acc: 0, seen: false, turn: 0, h0: 0, rate: 0, rest: 0 });
export function resetWatch(W) { W.seen = false; W.acc = 0; W.turn = 0; W.rate = 0; W.rest = 0; }
const ago = (W, A, k) => A[(W.at - k + N) % N];

// Follows his heading. Returns the signed turn of a cut getting under way,
// or 0. `W.h0` is the heading it left.
export function watchPath(W, vx, vy, dt) {
  const v = Math.hypot(vx, vy), h = v > 0.8 ? Math.atan2(vy, vx) : W.seen ? ago(W, W.h, 0) : 0;
  if (!W.seen) { W.h.fill(h); W.v.fill(v); W.seen = true; W.acc = 0; return 0; }
  W.acc += dt; W.rest = Math.max(0, W.rest - dt);
  while (W.acc >= EVERY - 1e-6) { W.acc -= EVERY; W.at = (W.at + 1) % N; W.h[W.at] = h; W.v[W.at] = v; }
  const span = 3 * EVERY + W.acc, quick = wrap(h - ago(W, W.h, 3)), was = ago(W, W.v, 5);
  W.rate = quick / span;
  if (v < 2.8 || was < 3) return 0;
  const sg = quick < 0 ? -1 : 1, done = wrap(h - ago(W, W.h, 6)) * sg, prior = wrap(ago(W, W.h, 4) - ago(W, W.h, 10)) * sg;
  const load = Math.abs(W.rate) * v;
  if (Math.abs(W.rate) < 1.15 || load < 7 || done < 0.2 || done > 1.3 || prior > 0.4 || W.rest > 0) return 0;
  W.rest = 0.8;
  W.h0 = ago(W, W.h, 4);
  W.turn = sg * clamp(Math.abs(W.rate) * 0.5, 0.55, 1.1);
  return W.turn;
}
