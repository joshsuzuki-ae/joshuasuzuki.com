// How a thrown ball carries itself in the new renderer: a clean spiral off
// a good platform, a wobble that grows with everything that spoiled the
// throw, and a lazy end-over-end turn on a shovel. Pure maths, z up.
import { clamp, smooth, dot, cross, unit, turn, square, pose, spinSign, restLace } from "./flight.js";

const TAU = Math.PI * 2;
const UP = [0, 0, 1];

// Repeatable numbers in [0, 1) from a few numbers of the play.
export function seedOf(...xs) {
  let h = 2166136261;
  for (const x of xs) {
    h = Math.imul(h ^ Math.round((Number.isFinite(x) ? x : 0) * 997), 16777619);
    h ^= h >>> 13;
    h = Math.imul(h, 0x5bd1e995);
    h ^= h >>> 15;
  }
  return h >>> 0;
}
export function diceOf(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// How much each cause of a miss shows in the spiral. Distance and the kind
// of throw scatter a ball without spoiling its spin.
const SPOILS = {
  pressure: 0.75,
  "hit as he threw": 0.8,
  "feet not set": 1.1,
  "resetting feet": 1.0,
  "throwing on the run": 0.9,
  "throwing across his body": 1.3,
  "throwing on the retreat": 1.3,
  "eyes not on the target": 0.6,
  "wet ball": 1.2,
};

// 0 for a clean throw, 1 for a duck. parts: [{ label, v }] in yards of
// scatter. miss: how far from its aim the ball actually went.
export function roughness(parts, miss = 0) {
  let sum = 0;
  for (const p of parts || []) sum += (SPOILS[p.label] || 0) * Math.max(0, p.v || 0);
  if (sum <= 0) return 0;
  // A throw that sailed shows it a little more than one that got away with it.
  sum *= 0.8 + 0.4 * clamp(miss / 2.5);
  return clamp(1 - Math.exp(-sum / 0.85));
}

// spin: turns a second, kept where 60 frames a second still shows the
// laces sweeping forward. cone, settle: radians the nose circles out of
// the hand and what remains. precess: circles a second. drift, lag: the
// gyroscope's yaw and its nose riding high on the way down.
const KINDS = {
  bullet: { spin: 5.4, cone: 0.055, settle: 0.014, precess: 3.4, drift: 0.035, lag: 0.015, trail: 0.09, strength: 1 },
  touch: { spin: 4.8, cone: 0.075, settle: 0.02, precess: 3.0, drift: 0.055, lag: 0.035, trail: 0.085, strength: 0.85 },
  lob: { spin: 4.2, cone: 0.1, settle: 0.03, precess: 2.6, drift: 0.075, lag: 0.06, trail: 0.08, strength: 0.7 },
};
export const THROW_KINDS = Object.keys(KINDS);

// The character of one throw.
// rough 0..1; seed: any integer; wind: [x, y] push in yd/s; flip: a shovel.
// pre: seconds before release over which the fingers start it turning.
export function throwStyle(kind, { rough = 0, seed = 1, wind = null, flip = false, pre = 0.05 } = {}) {
  const r = diceOf(seed), K = KINDS[kind] || KINDS.bullet, w = clamp(rough);
  const vary = 0.92 + 0.16 * r();
  const st = {
    kind, rough: w, flip, pre,
    spin: K.spin * vary * (1 - 0.5 * w * w - 0.12 * w),
    cone: K.cone * (0.8 + 0.5 * r()) + 0.5 * Math.pow(w, 1.25),
    settle: K.settle + 0.34 * Math.pow(w, 1.4),
    decay: 3.2 - 2.2 * w,
    precess: K.precess * (0.9 + 0.2 * r()) * (1 - 0.25 * w),
    drift: K.drift, lag: K.lag + 0.12 * w,
    // A bad throw leaves crooked and its circle is lopsided.
    skew: (r() - 0.5) * 0.3 * w,
    oval: 1 - 0.45 * w * r(),
    tilt: r() * TAU,
    start: r() * TAU,
    trail: K.trail, strength: K.strength * (1 - 0.6 * w),
    wind: wind ? [wind[0] || 0, wind[1] || 0] : [0, 0],
    tumble: 0,
  };
  st.settle = Math.min(st.settle, st.cone);
  if (flip) Object.assign(st, { spin: 1.2, cone: 0, settle: 0, drift: 0, lag: 0, skew: 0, trail: 0, strength: 0, tumble: 1.6 + 0.6 * r(), pre: 0 });
  return st;
}

// Radians turned `t` seconds after release. The turn gathers pace over
// the `pre` seconds before release and is at full rate as it leaves.
export function turned(st, t) {
  const W = st.spin * TAU, p = st.pre;
  if (p <= 0) return t <= 0 ? 0 : W * t;
  if (t >= 0) return W * (t + p / 2);
  const u = clamp((t + p) / p);
  return W * p * u * u * 0.5;
}
export function turnRate(st, t) {
  const W = st.spin * TAU;
  if (t >= 0) return W;
  return st.pre > 0 ? W * clamp((t + st.pre) / st.pre) : 0;
}

// Half-angle of the circle the nose draws at `t`.
export function wobbleAt(st, t) {
  if (t <= 0) return 0;
  return smooth(t / 0.14) * (st.settle + (st.cone - st.settle) * Math.exp(-t * st.decay));
}

// Where the nose points `t` seconds into a flight of `T` seconds.
export function noseAt(st, vel, t, T) {
  const v = unit(vel);
  let right = cross(v, UP);
  right = dot(right, right) > 1e-8 ? unit(right) : square(v, [1, 0, 0]);
  const above = cross(right, v);
  const k = clamp(t / Math.max(T, 1e-6));
  const reach = 0.4 + 0.6 * smooth(T / 2.2);
  // Crosswind weathervanes the nose into the wind.
  const side = st.wind[0] * right[0] + st.wind[1] * right[1];
  const vane = clamp(-side * 0.012, -0.1, 0.1) * smooth(t / 0.6);
  const yaw = st.drift * reach * smooth(k * 1.25) + vane + st.skew * smooth(t / 0.15);
  const lift = st.lag * reach * smooth((k - 0.2) / 0.5);
  const c = wobbleAt(st, t), ph = st.start + t * TAU * st.precess;
  // The circle, squashed along one axis on a poor throw.
  const ca = Math.cos(ph), sa = Math.sin(ph) * st.oval, ct = Math.cos(st.tilt), sn = Math.sin(st.tilt);
  const a = yaw + Math.tan(c) * (ca * ct - sa * sn), b = lift + Math.tan(c) * (ca * sn + sa * ct);
  let n = unit([v[0] + right[0] * a + above[0] * b, v[1] + right[1] * a + above[1] * b, v[2] + right[2] * a + above[2] * b]);
  // A shovel goes over backwards, nose up.
  if (st.tumble && t > 0) n = turn(n, right, st.tumble * TAU * t * smooth(t / 0.08));
  return n;
}

// The unspun pose, and the whole pose with `phase` radians of roll added.
export function steadyPose(st, vel, t, T) {
  const n = noseAt(st, vel, t, T);
  if (st.tumble) {
    // Keep the laces square to the tumble so they never flip over the top.
    const v = unit(vel);
    let right = cross(v, UP);
    right = dot(right, right) > 1e-8 ? unit(right) : square(v, [1, 0, 0]);
    return pose(n, cross(right, n));
  }
  return { nose: n, lace: restLace(n) };
}
export const rollAt = (st, t) => spinSign() * turned(st, t);
export const rateAt = (st, t) => spinSign() * turnRate(st, t);
export function flightPose(st, vel, t, T, phase = 0) {
  const p = steadyPose(st, vel, t, T);
  return { nose: p.nose, lace: turn(p.lace, p.nose, phase + rollAt(st, t)) };
}

// Radians of spin blur for `rate` rad/s shown every `dt` seconds.
export function blurFor(rate, dt) {
  const step = Math.abs(rate) * clamp(dt, 0, 1 / 24);
  return clamp(step * 0.45 + Math.max(0, step - 0.6) * 0.5, 0, 0.9);
}
