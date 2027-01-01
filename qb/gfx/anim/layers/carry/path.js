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
// `soft` reads the gentler bends of the measured body, `run` those of a
// run on it; `from` is the earliest index a plant may fall on.
export function findCuts(h, v, n, dt, t0, a = 0, b = n - 1, soft = false, from = a, run = true) {
  const S = Math.max(1, Math.round(0.07 / dt)), gap = Math.round(0.1 / dt), span = Math.round((soft ? 0.75 : 0.6) / dt), out = [];
  const on = soft ? 0.45 : 0.7, keep = soft ? 0.4 : 0.6, sharp = soft ? 0.65 : 0.9, least = soft ? (run ? 0.3 : 0.45) : LEAST;
  const rate = (i) => { const i0 = Math.max(a, i - S), i1 = Math.min(b, i + S); return i1 > i0 ? wrap(h[i1] - h[i0]) / ((i1 - i0) * dt) : 0; };
  let i = a;
  while (i <= b) {
    const r0 = rate(i);
    if (Math.abs(r0) < on) { i++; continue; }
    const sg = Math.sign(r0);
    let e = i, k = i, peak = Math.abs(r0);
    for (let j = i + 1; j <= b && j - e <= gap; j++) {
      const r = rate(j) * sg;
      if (r < -0.5) break;
      if (r >= keep) { e = j; if (r > peak) { peak = r; k = j; } }
    }
    const next = e + 1;
    // A long even sweep is no cut.
    if (peak > sharp) {
      let p = k;
      while (p > i && rate(p - 1) * sg > Math.max(keep, peak * 0.4)) p--;
      // A bend already under way out of the exchange or the catch is
      // planted once he has the ball secured.
      let p0 = p;
      if (soft && p < from && e > from) { p = from; p0 = run ? Math.max(p0, from - Math.round(0.2 / dt)) : from; }
      // Through a long bend he plants nearer its middle.
      if (soft && e - p > span) p = p0 = Math.min(e - span, p + Math.round((e - p - span) * 0.5));
      const q = Math.min(e, p + span);
      let all = wrap(h[q] - h[p0]);
      // Turning back on himself is locomotion's.
      const whole = Math.abs(wrap(h[e] - h[soft ? p0 : i])) + ((e - (soft ? p : i)) * dt > (soft ? (run ? 2.5 : 2) : 1.5) ? 1 : 0);
      let low = v[p];
      for (let j = p; j <= q; j++) low = Math.min(low, v[j]);
      const at = Math.max(p, Math.min(k, p + Math.round(0.04 / dt)));
      const prev = out[out.length - 1], t = t0 + at * dt;
      if (Math.abs(all) >= least && Math.abs(all) <= MOST && whole < 2.6 && all * sg > 0 && v[p] >= 3 && low >= 2.2 && v[q] >= 3 && (!prev || t - prev.t > (soft ? 1.2 : 0.7))) {
        all = sg * Math.min(Math.abs(all), 1.6);
        out.push({ t, turn: all, h0: h[p0], h1: h[p0] + all, v: v[at] });
      }
    }
    i = next;
  }
  return out;
}

// The one cut of a run on the measured body: where he stops pressing and
// drives through the hole, bending as he goes. `y` is depth past the line.
export function holeCut(h, v, y, dt, t0, a, b) {
  const back = Math.round(0.2 / dt), on = Math.round(0.25 / dt), span = Math.round(0.5 / dt);
  for (let i = a + Math.round(0.45 / dt); i + on <= b; i++) {
    if (y[i] > 1.5) break;
    if (y[i] < -4 || v[i] < 3 || v[i] - v[i - back] > 0.3 || v[i + on] - v[i] < 0.5) continue;
    const q = Math.min(b, i + span), turn = wrap(h[q] - h[i - 3]);
    if (Math.abs(turn) < 0.2 || Math.abs(turn) > MOST) return null;
    const at = i + Math.round(0.08 / dt);
    return { t: t0 + at * dt, turn, h0: h[i - 3], h1: h[i - 3] + turn, v: v[at], hole: true };
  }
  return null;
}

// Whether `p` carries a called screen. Such a carry is steered apart: he
// comes round upfield over half a second, and a move is recorded on the
// tick the tackler misses, with no push across of its own.
export function onScreen(s, p) {
  if (!p || !s || s.physics !== 2) return false;
  const c = p.carry;
  if (c && typeof c === "object") return c.screen === true;
  const sc = s.screen;
  return !!sc && !!sc.kind && sc.targetId === p.id;
}

// Whether `id` is a quarterback the player steers on the measured body.
// His recorded moves are of two sorts: his own cuts, and moves recorded on
// the tick a tackler misses him, which leave his path as it was.
export function steered(s, id) {
  return !!s && s.physics === 2 && !!s.free && !!s.qb && s.qb.id === id && !(s.qb.carry && typeof s.qb.carry === "object");
}
// The miss a steered quarterback's move `r` was recorded for, or null.
export function steeredMiss(s, r) {
  const L = s.misses;
  if (!L) return null;
  for (let i = 0; i < L.length; i++) {
    const q = L[i];
    if (q && q.carrier === r.id && Math.abs(q.t0 - r.t0) < 0.02 && (!q.kind || q.kind === r.kind)) return q;
  }
  return null;
}
// Whether `r` is his own turn back on himself: he brakes to a near stop
// and drives out the other way.
export const turnsBack = (s, r) => !!r && r.kind === "juke" && Number.isFinite(r.t0) && steered(s, r.id) && !steeredMiss(s, r);
// When the next turn back of `id` after `t` begins, or Infinity.
export function nextBack(s, id, t) {
  const L = s.moves;
  let at = Infinity;
  if (L) for (let i = 0; i < L.length; i++) { const r = L[i]; if (r && r.id === id && r.t0 > t && r.t0 < at && turnsBack(s, r)) at = r.t0; }
  return at;
}
// The turn back of `id` under way at `t`, or null.
export function backAt(s, id, t) {
  const L = s.moves;
  let best = null;
  if (L) for (let i = 0; i < L.length; i++) {
    const r = L[i];
    if (r && r.id === id && t > r.t0 - 0.1 && t < r.t0 + 1.2 && (!best || r.t0 > best.t0) && turnsBack(s, r)) best = r;
  }
  return best;
}
// When the last turn back of `id` at or before `t` began, or -Infinity.
export function lastBack(s, id, t) {
  const L = s.moves;
  let at = -Infinity;
  if (L) for (let i = 0; i < L.length; i++) { const r = L[i]; if (r && r.id === id && r.t0 <= t && r.t0 > at && turnsBack(s, r)) at = r.t0; }
  return at;
}
// The miss a steered quarterback's own cut `r` runs straight into, when
// that miss has no room for a move of its own. Null if none.
export function cutInto(s, r) {
  const L = s.moves;
  if (!L || r.kind !== "cut" || steeredMiss(s, r)) return null;
  let next = null;
  for (let i = 0; i < L.length; i++) { const o = L[i]; if (o && o.id === r.id && o.t0 > r.t0 && (!next || o.t0 < next.t0)) next = o; }
  if (!next || next.t0 - r.t0 > 0.5 || (next.kind !== "juke" && next.kind !== "cut")) return null;
  return steeredMiss(s, next);
}
// Whether `r` is a miss's move that his own cut just before it answers.
export function answered(s, r) {
  const L = s.moves, q = steeredMiss(s, r);
  if (!q) return false;
  for (let i = 0; i < L.length; i++) { const o = L[i]; if (o && o.id === r.id && o.t0 < r.t0 && r.t0 - o.t0 <= 0.5 && cutInto(s, o) === q) return true; }
  return false;
}
// When in a turn back begun at `t0` he plants and drives out again.
export function backPlant(P, t0) {
  let at = t0, low = Infinity;
  for (let u = 0; u <= 0.6; u += STEP) {
    const v = P.v[clamp(Math.round((t0 + u) / STEP) - 1, 0, P.n - 1)];
    if (v < low) { low = v; at = t0 + u; } else if (v > low + 0.5) break;
  }
  return clamp(at, t0 + 0.15, t0 + 0.5);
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
      let from = Number.isFinite(st.crossedAt) ? st.crossedAt : st.scramble && Number.isFinite(st.scramble.t0) ? st.scramble.t0 : st.tucked > 0 ? st.tucked : NaN;
      // Steered, he runs with it from the moment he tucks it.
      if (steered(st, id) && st.tucked > 0 && !(from < st.tucked)) from = st.tucked;
      if (Number.isFinite(from)) a = Math.max(0, Math.round(from / STEP) - 1);
    }
    let cuts = [], end = a >= 0 && st.physics === 2 ? (Math.max(a, b) + 1) * STEP : Infinity;
    if (a >= 0 && b - a > 20) {
      const soft = st.physics === 2, M = st.mesh;
      const run = !!st.run || (!!M && M.kind !== "fake" && M.given !== false && !st.throwInfo);
      end = (b + 1) * STEP;
      const who = idx < st.offense.length ? st.offense[idx] : null, screen = onScreen(st, who);
      cuts = findCuts(h, v, n, STEP, STEP, a, b, soft, a + Math.round((run ? 0.55 : screen ? 0.8 : 0.6) / STEP), run);
      if (soft) {
        // One cut a run, at the hole where there is one.
        const c = run && Number.isFinite(st.los) ? holeCut(h, v, y.map((q) => q - st.los), STEP, STEP, a, b) : null;
        if (c && !cuts.some((o) => Math.abs(o.t - c.t) < 0.5)) cuts.push(c);
        if (run && cuts.length > 1) cuts = [cuts.reduce((o, q) => (Math.abs(q.turn) + (q.hole ? 0.3 : 0) > Math.abs(o.turn) + (o.hole ? 0.3 : 0) ? q : o))];
        cuts = cuts.filter((o) => end - o.t > 0.35);
      }
    }
    // `stop`: when the tape's clock stops, on the measured body.
    path = { x, y, h, v, n, cuts, end, rec, stop: st.physics === 2 ? n * STEP : Infinity };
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

// Where man `id` stands on the same tape at `t`, into o. Ask only for a
// man who is in view.
export function otherAt(P, id, t, o) {
  const st = P.rec.state, F = P.rec.frames;
  let i = st.defense.findIndex((p) => p.id === id);
  if (i >= 0) i += st.offense.length; else i = st.offense.findIndex((p) => p.id === id);
  if (i < 0) return null;
  const f = F[clamp(Math.round(t / STEP) - 1, 0, P.n - 1)];
  o.x = f[i * SLOTS]; o.y = f[i * SLOTS + 1];
  return o;
}

// ---- Live.
const N = 16, EVERY = 0.05;
export const createWatch = () => ({ h: new Float64Array(N), v: new Float64Array(N), at: 0, acc: 0, seen: false, turn: 0, h0: 0, rate: 0, rest: 0 });
export function resetWatch(W) { W.seen = false; W.acc = 0; W.turn = 0; W.rate = 0; W.rest = 0; }
const ago = (W, A, k) => A[(W.at - k + N) % N];

// Follows his heading. Returns the signed turn of a cut getting under way,
// or 0. `W.h0` is the heading it left.
// `run` and `hole` say he is on a run and near the hole; `up` is upfield.
export function watchPath(W, vx, vy, dt, soft = false, run = false, hole = false, up = Math.PI / 2) {
  const v = Math.hypot(vx, vy), h = v > 0.8 ? Math.atan2(vy, vx) : W.seen ? ago(W, W.h, 0) : 0;
  if (!W.seen) { W.h.fill(h); W.v.fill(v); W.seen = true; W.acc = 0; return 0; }
  W.acc += dt; W.rest = Math.max(0, W.rest - dt);
  while (W.acc >= EVERY - 1e-6) { W.acc -= EVERY; W.at = (W.at + 1) % N; W.h[W.at] = h; W.v[W.at] = v; }
  const span = 3 * EVERY + W.acc, quick = wrap(h - ago(W, W.h, 3)), was = ago(W, W.v, 5);
  W.rate = quick / span;
  if (v < 2.8 || was < 3) return 0;
  const sg = quick < 0 ? -1 : 1, done = wrap(h - ago(W, W.h, 6)) * sg, prior = wrap(ago(W, W.h, 4) - ago(W, W.h, 10)) * sg;
  const load = Math.abs(W.rate) * v, rate = Math.abs(W.rate);
  if (W.rest > 0 || done > 1.3) return 0;
  if (soft) {
    // Driving out of the press, a smaller bend is the cut.
    const burst = hole && v - ago(W, W.v, 3) > 0.25 && ago(W, W.v, 4) - ago(W, W.v, 8) < 0.35;
    if (burst ? rate < 0.8 || done < 0.13 : run ? rate < 0.85 || done < 0.3 || prior > 0.6 || wrap(up - h) * sg < -0.1 : rate < 0.95 || load < 4.2 || done < 0.29 || prior > 0.3) return 0;
  } else if (rate < 1.15 || load < 7 || done < 0.2 || prior > 0.4) return 0;
  W.rest = soft ? (run ? 3 : 1.5) : 0.8;
  W.h0 = ago(W, W.h, 4);
  W.turn = sg * clamp(rate * 0.5, soft ? 0.3 : 0.55, 1.1);
  return W.turn;
}
