// Walking and turning on the spot, one planted foot at a time. Every move
// is settled when it begins and is a pure function of the clock after
// that, so a replay shows the same steps however it is scrubbed. No
// drawing here.
import { hash, ease, clamp, wrap, mix } from "./noise.js";

const { sin, cos, abs, max, min, floor, ceil, round, atan2, hypot, PI } = Math;

// ∫ of ease over 0..x
const eased = (x) => x * x * x * (1 - x / 2);

// How far along a walk the hips are, in steps, `u` steps into a walk of
// `n` steps: still at both ends, half a step behind the leading foot between.
function along(u, n) {
  if (u <= 0) return 0;
  if (u >= n + 1) return n;
  if (u < 1) return eased(u);
  if (u > n) return n - eased(n + 1 - u);
  return u - 0.5;
}

// What a walker is doing at one moment. Feet are in world space:
// x, y, lift, yaw, pitch each.
export const createGait = () => ({ x: 0, y: 0, yaw: 0, s: 0, feet: new Float64Array(10), go: 0, run: 0, swing: 0, bob: 0, sway: 0, turn: 0, busy: false, down: [true, true] });

// A walker on a straight lane from (x, y) along (dx, dy) for `len` yards.
//   face   the way the walker looks when standing
//   wide   half the gap between the feet, in world yards
//   leg    leg length in world yards
export function createWalker({ x, y, dx = 0, dy = 1, len = 0, face = 0, wide = 0.13, leg = 1, seed = 0, role = "drift", s = 0, pace = 1, stagger = 0.04 }) {
  const l = hypot(dx, dy) || 1;
  return {
    x, y, dx: dx / l, dy: dy / l, len, face, wide, leg, seed, role, pace, stagger,
    moves: [], home: { s, yaw: face }, next: 0, n: 0, keep: 0, dir: 1,
  };
}

const endOf = (w) => { const m = w.moves[w.moves.length - 1]; return m ? { s: m.s1, yaw: m.y1, t: m.t1 } : { s: w.home.s, yaw: w.home.yaw, t: -1e9 }; };
export const restOf = endOf;

// The turn from a to b, going round by `via` when that is given.
function sweep(a, b, via) {
  let d = wrap(b - a);
  if (via !== undefined && abs(d) > 1.6) {
    const v = wrap(via - a);
    // Never turn the back on the field.
    if (abs(v) > 0.2 && (v > 0) !== (d > 0) && abs(v) < abs(d) + 0.6) d += d > 0 ? -2 * PI : 2 * PI;
  }
  return d;
}

function addTurn(w, t, s, a, b, quick = 1) {
  const d = sweep(a, b, w.face);
  if (abs(d) < 0.12) return t;
  const halves = max(1, ceil(abs(d) / 1.3)), steps = halves * 2;
  const each = (0.2 + 0.1 * min(1, abs(d) / halves)) / quick;
  const m = { kind: 0, t0: t, t1: t + steps * each, s0: s, s1: s, y0: a, y1: a + d, d, steps, halves, lead: d > 0 ? 0 : 1 };
  w.moves.push(m);
  return m.t1;
}

function addWalk(w, t, s0, s1, yaw, { run = 0, side = false } = {}) {
  const D = abs(s1 - s0), way = s1 > s0 ? 1 : -1;
  const stride = side ? min(w.leg * 0.3, w.wide * 1.5) : w.leg * mix(0.72, 1.15, run);
  const n = max(1, round(D / stride));
  const L = D / n;
  const rate = (side ? 3.0 : mix(2.0, 3.1, run)) * w.pace * (side ? 1 : clamp(0.75 + 0.25 * (L / stride), 0.8, 1.1));
  // Which foot leads: the one on the side travelled to.
  const left = -sin(yaw) * w.dx * way + cos(yaw) * w.dy * way;
  const lead = abs(left) > 0.3 ? (left > 0 ? 0 : 1) : hash(w.seed * 7 + w.n) < 0.5 ? 0 : 1;
  const m = { kind: 1, t0: t, t1: t + (n + 1) / rate, s0, s1, y0: yaw, y1: yaw, way, n, L, run, side, lead, rate };
  w.moves.push(m);
  return m.t1;
}

// Sets off at `t` for `s` on the lane, ending turned to `yaw`.
export function walkTo(w, t, s, yaw, { run = 0 } = {}) {
  const e = endOf(w);
  t = max(t, e.t);
  s = clamp(s, 0, w.len);
  const D = abs(s - e.s);
  w.n++;
  if (D < 0.3) return turnTo(w, t, yaw);
  const way = s > e.s ? 1 : -1;
  w.dir = way;
  const ahead = atan2(w.dy * way, w.dx * way);
  if (D < 1.1 * w.leg && !run && abs(wrap(ahead - e.yaw)) > 1.1 && abs(wrap(ahead - e.yaw)) < 2.05) {
    // A step or two aside, still facing out.
    t = addWalk(w, t, e.s, s, e.yaw, { side: true });
  } else {
    const body = ahead + clamp(wrap(w.face - ahead), -1.6, 1.6) * 0.08;
    t = addTurn(w, t, e.s, e.yaw, body, 1.15 + run * 1.0);
    t = addWalk(w, t, e.s, s, endOf(w).yaw, { run });
  }
  return addTurn(w, t, s, endOf(w).yaw, yaw, 1 + run * 0.5);
}
export function turnTo(w, t, yaw, quick = 1) {
  const e = endOf(w);
  w.n++;
  return addTurn(w, max(t, e.t), e.s, e.yaw, yaw, quick);
}

// Forgets moves that ended before `t`, and drops those not begun by `cut`.
export function forget(w, t) {
  while (w.moves.length > 1 && w.moves[0].t1 < t) { const m = w.moves.shift(); w.home.s = m.s1; w.home.yaw = m.y1; }
}
export function dropAfter(w, t) {
  while (w.moves.length && w.moves[w.moves.length - 1].t0 > t) w.moves.pop();
}
// Brings a walk under way at `t` to a stop as soon as the feet allow, then
// turns to `yaw`. What was done before `t` stays as it was.
export function halt(w, t, yaw) {
  const M = w.moves;
  let i = M.length - 1;
  while (i >= 0 && M[i].t0 > t) i--;
  if (i < 0 || t >= M[M.length - 1].t1) return false;
  const m = M[i];
  if (m.kind === 0) {
    if (i === M.length - 1) return false;
    M.length = i + 1;
    addTurn(w, m.t1, m.s1, m.y1, yaw);
    return true;
  }
  const u = (t - m.t0) * m.rate, a0 = mix(0.12, -0.1, m.run);
  const n = max(1, ceil(u - min(a0, -0.2) + 0.05));
  if (n >= m.n) return false;
  M.length = i;
  const s1 = m.s0 + m.way * n * m.L;
  M.push({ ...m, n, s1, t1: m.t0 + (n + 1) / m.rate });
  addTurn(w, M[i].t1, s1, m.y1, yaw);
  return true;
}
// Puts a walker somewhere at once.
export function placeAt(w, s, yaw) { w.moves.length = 0; w.home.s = clamp(s, 0, w.len); w.home.yaw = yaw; }

function plant(w, G, i, s, yaw, lift = 0, pitch = 0) {
  const c = cos(yaw), n = sin(yaw), o = (i ? -1 : 1) * w.wide, a = (i ? -1 : 1) * w.stagger, F = G.feet, k = i * 5;
  F[k] = w.x + w.dx * s - n * o + c * a; F[k + 1] = w.y + w.dy * s + c * o + n * a; F[k + 2] = lift; F[k + 3] = yaw; F[k + 4] = pitch;
  G.down[i] = lift <= 0;
}
function stand(w, G, s, yaw) {
  G.s = s; G.yaw = yaw;
  plant(w, G, 0, s, yaw); plant(w, G, 1, s, yaw);
}

// Fills G with where the walker is at `t`.
export function gaitAt(w, t, G) {
  G.go = G.run = G.swing = G.bob = G.sway = G.turn = 0; G.busy = false;
  const M = w.moves;
  let i = M.length - 1;
  while (i >= 0 && M[i].t0 > t) i--;
  if (i < 0) stand(w, G, w.home.s, w.home.yaw);
  else if (t >= M[i].t1) stand(w, G, M[i].s1, M[i].y1);
  else { G.busy = true; if (M[i].kind === 0) turning(w, M[i], t, G); else walking(w, M[i], t, G); }
  G.x = w.x + w.dx * G.s; G.y = w.y + w.dy * G.s;
  return G;
}

function turning(w, m, t, G) {
  const u = ((t - m.t0) / (m.t1 - m.t0)) * m.steps;
  const j = min(m.steps - 1, floor(u)), f = u - j;
  const at = (k) => (k < 0 ? m.y0 : m.y0 + (m.d * (floor(k / 2) + 1)) / m.halves);
  const foot = j % 2 ? 1 - m.lead : m.lead;
  const g = ease(f);
  G.s = m.s0;
  // The hips go round evenly, a little behind the leading foot.
  G.yaw = m.y0 + m.d * ease(u / m.steps);
  G.turn = m.d * sin(PI * (u / m.steps)) * 0.25;
  plant(w, G, 1 - foot, m.s0, at(j - 1));
  const lift = sin(PI * g) * 0.06 * w.leg;
  plant(w, G, foot, m.s0, mix(at(j - 2), at(j), g), lift > 1e-4 ? lift : 0);
  G.sway = (foot ? 1 : -1) * sin(PI * f) * 0.5;
}

function walking(w, m, t, G) {
  const n = m.n, u = (t - m.t0) * m.rate, run = m.run;
  G.s = m.s0 + m.way * along(u, n) * m.L;
  G.yaw = m.y0;
  G.go = ease(u / 1.2) * ease((n + 1 - u) / 1.2) * (m.side ? 0.3 : 1);
  G.run = run * G.go;
  // Each step's swing. A runner's swings overlap, which lifts both feet.
  const a0 = mix(0.12, -0.1, run), a1 = mix(0.94, 1.2, run);
  const land = (k) => (k < 0 ? 0 : min(n, k + 1));
  let reachSum = 0;
  for (let i = 0; i < 2; i++) {
    // The latest step of this foot that has begun.
    const first = i === m.lead ? 0 : 1;
    let k = first + 2 * floor((u - a0 - first) / 2);
    if (k > n) k -= 2 * ceil((k - n) / 2);
    let p, lift = 0, pitch = 0;
    if (k < 0) p = 0;
    else {
      const b0 = max(0, k + a0), b1 = min(n + 1, k + a1);
      const f = clamp((u - b0) / (b1 - b0), 0, 1);
      const from = land(k - 2), to = land(k);
      const g = f * f * (3 - 2 * f) * 0.6 + f * 0.4;
      p = mix(from, to, g);
      if (f > 0 && f < 1) {
        const span = clamp(((to - from) * m.L) / (w.leg * 1.2), 0.35, 1.2);
        // The heel comes up early and the foot reaches out low.
        const arc = sin(PI * (f + 0.25 * f * (1 - f) * (1 + run)));
        lift = max(1e-3, arc * mix(0.1, 0.24, run) * span * w.leg);
        if (!m.side) pitch = (0.55 * (1 - ease(f / 0.55)) - 0.3 * ease((f - 0.5) / 0.35)) * ease(f / 0.15) * ease((1 - f) / 0.15) * span;
      }
    }
    const off = p - along(u, n);
    reachSum += (i ? -1 : 1) * off * m.L;
    plant(w, G, i, m.s0 + m.way * p * m.L, m.y0, lift, pitch);
  }
  // Arms answer the legs: positive while the left foot is ahead.
  G.swing = m.side ? 0 : clamp(reachSum / (w.leg * 0.7), -1.3, 1.3);
  const ph = u - floor(u), j = floor(u), foot = j % 2 ? 1 - m.lead : m.lead;
  // Walkers ride highest over the planted foot; runners lowest.
  G.bob = cos(2 * PI * (u - 0.5)) * (1 - 2 * run) * G.go;
  G.sway = (foot ? 1 : -1) * sin(PI * ph) * G.go * (1 - run * 0.6);
}

// ---- where to go next
const onLane = (w, x, y) => clamp((x - w.x) * w.dx + (y - w.y) * w.dy, 0, w.len);
const lengthwise = (w) => abs(w.dy) > 0.5;
// The way to face the ball from `s`, never far round from the lane's front.
export function facing(w, s, F, lim = 1.25) {
  const x = w.x + w.dx * s, y = w.y + w.dy * s;
  return w.face + clamp(wrap(atan2(F[1] - y, F[0] - x) - w.face), -lim, lim);
}
// Where a walker belongs before a snap.
export function homeOf(w, F, los) {
  if (w.role === "coach") return onLane(w, w.x, los - 1);
  if (w.role === "camera") return clamp(onLane(w, F[0], los + 5), w.len * 0.15, w.len * 0.85);
  return restOf(w).s;
}

// Decides a free walker's next move at `t`. S is what watch.js knows.
export function think(w, t, S) {
  const e = endOf(w), F = S.focus;
  const busy = S.early.team >= 0 || (S.late.team >= 0 && S.late.since < 4.5);
  const cam = S.cam && S.cam.position;
  if (t < e.t) {
    if (cam && cam.z < 4 && w.len > 0) {
      // A low lens has come to stand in the way.
      const m = w.moves.find((q) => q.kind === 1 && q.t0 <= t && q.t1 > t);
      if (m && abs((cam.x - w.x) * w.dy - (cam.y - w.y) * w.dx) < 2.5) {
        const c = (cam.x - w.x) * w.dx + (cam.y - w.y) * w.dy, here = m.s0 + m.way * along((t - m.t0) * m.rate, m.n) * m.L;
        const gap = (c - here) * m.way;
        if (gap > 0 && gap < 4 && (m.s1 - c) * m.way > -2.5 && halt(w, t, facing(w, here, F))) { w.next = endOf(w).t + 2; return; }
      }
    }
    // Coaches pull up at the snap; others when something big happens.
    const stop = w.role === "coach" || w.role === "pace" ? S.live && S.t > 0.2 + w.seed * 0.5 && S.t < 1.5
      : w.role === "drift" && busy && (S.early.size >= 0.7 || S.late.size >= 0.7) && hash(w.seed * 11 + S.id) < 0.75;
    if (stop && w.halted !== S.id) {
      w.halted = S.id;
      const m = w.moves.find((q) => q.kind === 1 && q.t1 > t);
      if (m && halt(w, t, facing(w, m.s0 + m.way * max(0, t - m.t0) * m.rate * m.L, F))) w.next = endOf(w).t + 1;
    }
    return;
  }
  const r = (k) => hash(w.seed * 57.3 + w.n * 1.618 + k * 7.1 + floor(t / 3) * 0.37);
  const look = facing(w, e.s, F);
  const off = abs(wrap(look - e.yaw));
  const hot = S.live || (S.dead && busy);
  // Stay clear of a lens standing low nearby.
  const safe = (s) => {
    if (!cam || cam.z > 4) return s;
    const c = (cam.x - w.x) * w.dx + (cam.y - w.y) * w.dy, gap = abs((cam.x - w.x) * w.dy - (cam.y - w.y) * w.dx);
    if (gap > 3) return s;
    if (c <= min(e.s, s) - 3 || c >= max(e.s, s) + 3) return s;
    // Stop short of it, or walk away from it.
    if ((s - e.s) * (c - e.s) < 0) return s;
    const stop = c - (c > e.s ? 3 : -3);
    return (stop - e.s) * (s - e.s) > 0 ? stop : e.s;
  };
  const go = (s, o, rest) => {
    s = safe(clamp(s, 0, w.len));
    const end = abs(s - e.s) < 0.6 ? turnTo(w, t, look) : walkTo(w, t, s, facing(w, s, F), o);
    w.next = max(end, t) + rest;
  };
  const attend = (lim, rest = 0.6) => { if (off > lim && t >= w.keep) w.keep = turnTo(w, t, look, S.live ? 1.3 : 1) + rest; };
  const about = (d, lo = 0, hi = w.len) => {
    if (e.s + d < lo || e.s + d > hi) d = -d;
    return clamp(e.s + d, max(0, lo), min(w.len, hi));
  };

  switch (w.role) {
    case "pivot":
      attend(S.live ? 0.45 : 0.6, 0.6 + r(1));
      return;
    case "camera": {
      // Ahead of the ball along the sideline; level with it behind the end line.
      const along = lengthwise(w), moving = S.live || S.dead;
      let want = onLane(w, F[0], (moving ? F[1] : S.los) + 5);
      if (S.live) {
        // Set off only once the play shows where it is going, and go well ahead.
        const carried = S.phase === "yac" || (S.phase === "live" && F[1] - S.los > 2);
        if (!carried) { attend(0.5, 0.3); return; }
        if (along) want = onLane(w, F[0], F[1] + (S.speed < -1 ? -8 : 14));
        const gap = want - e.s;
        if (abs(gap) > 4 && t >= w.next) go(e.s + clamp(gap, along ? -14 : -6, along ? 14 : 6), { run: along ? 1 : 0.5 }, 0.3);
        else attend(0.4, 0.3);
        return;
      }
      want = clamp(want, w.len * 0.15, w.len * 0.85);
      const gap = abs(want - e.s);
      if (gap > 4 && t >= w.next) go(want, { run: gap > 12 ? 0.7 : 0 }, 2);
      else attend(0.4, 0.5);
      return;
    }
    case "coach": {
      const home = onLane(w, w.x, S.los - 1);
      if (S.live) {
        // Jog along after a long gain.
        const want = onLane(w, w.x, F[1] + clamp(S.speed, 0, 8) * 0.8);
        if (want - e.s > 10 && S.t > 1.5 && S.speed > 3 && S.early.team === w.team) go(e.s + min(want - e.s, 7), { run: 0.8 }, 1.5);
        else attend(0.5);
        return;
      }
      if (t < w.next || (S.dead && busy)) { attend(0.6); return; }
      const gap = abs(home - e.s);
      if (gap > 7) { go(home + (r(2) - 0.5) * 3, { run: gap > 14 ? 0.6 : 0 }, 1.5); return; }
      const d = (2 + r(3) * 3.5) * (r(4) < 0.75 ? -w.dir : w.dir);
      go(about(d, home - 6, home + 6), {}, 1.5 + r(5) * 3);
      return;
    }
    case "pace": {
      if (hot || t < w.next) { attend(0.6); return; }
      go(about((2.5 + r(3) * 4) * (r(4) < 0.8 ? -w.dir : w.dir)), {}, 2.5 + r(5) * 4);
      return;
    }
    default: {
      if (t < w.next || (busy && hash(w.seed * 11 + S.id) < 0.75)) { attend(0.8, 1.5); return; }
      go(about((4 + r(3) * 6) * (r(4) < 0.8 ? -w.dir : w.dir)), {}, 4 + r(5) * 6);
    }
  }
}
