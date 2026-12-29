// Life for the people on the sideline. Each person's pose is worked out
// here and solved into the bones the vertex shader reads.
import { B, NB, PX, PY, PZ, PITCH, TWIST, ROLL, HYAW, HPITCH, HAND, ELBOW, FEET, FPITCH, newPose, solve, solved, worldInto, frameInto, chain, foreOf, handAt } from "./rig.js";

const { sin, cos, floor, max, min, abs, atan2 } = Math;
export const hash = (n) => { const s = sin(n * 127.1 + 311.7) * 43758.5453; return s - floor(s); };
export const ease = (t) => { t = min(1, max(0, t)); return t * t * (3 - 2 * t); };
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const wrap = (a) => atan2(sin(a), cos(a));
// Holds a value for a while, then eases to another. -1..1.
export function drift(t, seed, every, glide = 0.9) {
  const u = t / every + seed * 17, i = floor(u), k = (u - i) * every;
  const a = hash(i + seed * 91), b = hash(i + 1 + seed * 91);
  return (a + (b - a) * ease(k / glide)) * 2 - 1;
}
// A burst of activity now and then: 0 at rest, 1 under way.
export function burst(t, seed, every, share, ramp = 0.5) {
  const u = t / every + seed * 13, i = floor(u), k = (u - i) * every, len = every * share * (0.7 + 0.5 * hash(i * 3.1 + seed * 57));
  return ease(k / ramp) * ease((len - k) / (ramp * 1.2));
}

// Styles baked into people.bin.
const IDLE = 0, GESTURE = 1, CLAP = 2, FOLLOW = 3, POINT = 4;

export function arm(P, s, x, y, z, w, ex = -0.3, ey = 0.5, ez = -0.8) {
  if (w <= 0) return;
  const h = HAND[s], e = ELBOW[s];
  P[h] += (x - P[h]) * w; P[h + 1] += (y - P[h + 1]) * w; P[h + 2] += (z - P[h + 2]) * w;
  P[e] += (ex - P[e]) * w; P[e + 1] += (ey - P[e + 1]) * w; P[e + 2] += (ez - P[e + 2]) * w;
}

// What kind of figure this is, worked out once.
export function traitsOf(f) {
  if (f.traits) return f.traits;
  const [sway, turn, twist = 0, style = IDLE] = f.move, P = f.pose, body = f.body, n = f.name;
  const hold = f.hold;
  const free = [0, 1].map((s) => !(hold && (hold.both || hold.side === s)));
  const hangs = [0, 1].map((s) => P[HAND[s] + 2] < -body.arm * 0.85);
  const t = {
    sway, turn, twist, style, free, hangs,
    stand: P[PZ] > body.hip * 0.85 && n !== "p_bike",
    sit: n.includes("sit"), kneel: n.includes("kneel"), bike: n === "p_bike", knees: n === "p_knees",
    grip: n === "k_r" ? 1 : n === "k_l" ? 0 : -1,
    fixed: n === "f_oper",
    sheet: n.startsWith("c_sheet"), clip: n.endsWith("clip"), drink: n === "p_drink", chin: n === "c_chin",
    camera: style === FOLLOW,
  };
  if (t.grip >= 0) t.free[t.grip] = false;
  if (t.fixed || t.bike) t.free[0] = t.free[1] = false;
  return (f.traits = t);
}

// Idle life laid over the figure's own pose. `look` is where the ball is,
// in radians off the way the body faces; `heed` how much it matters.
export function idle(it, P, t, look, heed) {
  const f = it.f, T = it.traits, s = it.seed, body = f.body, A = body.arm / 0.6;
  P.set(f.pose);
  const breath = sin(t * 1.7 + s * 30);
  const sway = T.grip >= 0 ? 0.5 : T.sway;
  const turn = max(T.turn, T.camera || T.fixed ? 0 : 0.5);

  // Weight shifts slowly from foot to foot.
  if (T.stand && sway > 0) {
    const w = drift(t, s, 4.5, 1.6) * sway;
    P[PY] += w * 0.045;
    P[PX] += drift(t, s + 0.21, 6.3, 1.8) * 0.015 * sway;
    P[PZ] -= abs(w) * 0.012;
    P[ROLL] -= w * 0.035;
  }
  P[PITCH] += breath * 0.008 + (T.fixed || T.bike ? 0 : drift(t, s + 0.71, 6.1, 1.5) * 0.03 * min(1, max(T.twist * 1.2, sway)));

  if (T.camera) {
    // The whole upper body swings the lens after the play.
    const lim = f.hold && f.hold.foot ? 0.3 : 0.55;
    const aim = clamp(look, -lim, lim) + drift(t, s + 0.4, 3.1, 1.2) * 0.1 * (1 - heed);
    P[TWIST] += aim;
    P[HYAW] += aim * 0.4;
    return;
  }
  if (T.fixed) {
    P[PY] += drift(t, s, 5, 2) * 0.025;
    for (let i = 0; i < 2; i++) handAt(body, P, i, f.ends[i * 3], f.ends[i * 3 + 1], f.ends[i * 3 + 2]);
    return;
  }

  // Head and chest follow the ball, with glances aside.
  const glance = drift(t, s + 0.13, 2.7, 0.55) * 0.4 * (1 - 0.75 * heed);
  const g = clamp(look, -1.3, 1.3);
  let tw = clamp(g * 0.35, -0.2 - 0.25 * heed, 0.2 + 0.25 * heed) * max(T.twist, heed * 0.6) + drift(t, s + 0.37, 5.3, 1.4) * 0.09 * T.twist;
  if (T.grip >= 0 || T.bike) tw = 0;
  if (T.sit) tw *= 0.7;
  P[TWIST] += tw;
  let nod = drift(t, s + 0.52, 3.9, 0.7) * 0.08 * turn;

  // Arms hanging at the sides move a little.
  for (let i = 0; i < 2; i++) if (T.hangs[i] && (T.free[i] || (f.hold && f.hold.swing))) {
    P[HAND[i]] += drift(t, s + 0.6 + i * 0.17, 3.7, 1.2) * 0.03;
    P[HAND[i] + 1] += breath * 0.006;
  }

  let away = 0; // how far attention is off the field
  switch (T.style) {
    case GESTURE: {
      const b = burst(t, s, 5, 0.6);
      arm(P, 1, 0.1 * A, 0.08 * A, -0.54 * A, 1 - b, -0.9, 0.4, -0.1);
      P[HAND[1] + 2] += b * 0.07 * sin(t * 7 + s * 20);
      P[HAND[1] + 1] += b * 0.06 * sin(t * 3.1 + s * 9);
      P[HAND[1]] += b * 0.04 * sin(t * 4.3);
      nod += b * 0.06 * sin(t * 8);
      break;
    }
    case CLAP: {
      const b = burst(t, s, 6, 0.45), open = (0.5 - 0.5 * cos(t * 17 + s * 40)) * b;
      for (let i = 0; i < 2; i++) { P[HAND[i] + 1] += open * 0.13 - 0.02; P[HAND[i] + 2] -= (1 - b) * 0.16; P[HAND[i]] -= (1 - b) * 0.06; }
      break;
    }
    case POINT: {
      const b = burst(t, s, 7, 0.4);
      arm(P, 1, 0.1 * A, 0.08 * A, -0.54 * A, 1 - b, -0.9, 0.4, -0.1);
      P[TWIST] += 0.2 * (1 - b);
      P[HAND[1] + 2] += b * 0.03 * sin(t * 9);
      break;
    }
    default: break;
  }
  if (T.sheet) {
    // The play sheet comes down between calls.
    const down = 1 - burst(t, s, 8, 0.55, 0.7) * (1 - heed);
    for (let i = 0; i < 2; i++) if (!T.free[i]) { P[HAND[i] + 2] -= down * 0.24; P[HAND[i]] += down * 0.05; P[HAND[i] + 1] += down * 0.08; }
    away = 0.7 * (1 - down);
    nod += down * 0.2 * (1 - heed) * (0.5 + 0.5 * drift(t, s + 0.9, 5, 1));
  } else if (T.clip) {
    away = (1 - burst(t, s, 7, 0.5, 0.6)) * (1 - heed);
    P[HPITCH] -= (1 - away) * 0.28;
    for (let i = 0; i < 2; i++) P[HAND[i] + 2] -= (1 - away) * 0.06;
  } else if (T.drink) {
    away = 1 - burst(t, s, 9, 0.3, 0.7);
    P[HPITCH] += away * 0.2;
    arm(P, f.hold.side, 0.3 * A, -0.02, -0.4 * A, away, -0.5, 0.5, -0.7);
    away = 1 - away;
  } else if (T.chin) {
    away = 0.5 * (1 - heed);
  } else if (T.bike) {
    const a = t * 6 + s * 10;
    for (let i = 0; i < 2; i++) {
      const q = a + i * Math.PI;
      P[FEET[i]] = -0.03 + cos(q) * 0.17; P[FEET[i] + 2] = 0.48 + sin(q) * 0.17;
      P[FPITCH[i]] = 0.15 + 0.15 * sin(q + 1);
    }
    P[ROLL] += sin(a) * 0.02;
    for (let i = 0; i < 2; i++) handAt(body, P, i, f.ends[i * 3], f.ends[i * 3 + 1], f.ends[i * 3 + 2]);
  } else if (T.grip >= 0) {
    // The hand on the stick stays put, its palm against the pole.
    const o = T.grip * 3;
    handAt(body, P, T.grip, f.ends[o], f.ends[o + 1] + body.sides[T.grip].sg * 0.07, f.ends[o + 2]);
  }
  const att = (0.7 + 0.3 * max(T.turn, heed)) * (1 - away * 0.8);
  P[HYAW] += clamp((g - tw * 0.6) * att + glance * turn, -1.1, 1.1);
  P[HPITCH] += nod;
}

// Writes a solved pose into the bone table.
const H = new Float64Array(12), ENDS = new Float64Array(12);
export function writeBones(it, P, D, o, keep = null) {
  const f = it.f, F = it.frame, c = cos(it.yaw), s = sin(it.yaw);
  frameInto(F, it.x, it.y, it.z || 0, c, s, it.k);
  D.set(F, o + B.plant * 12);
  if (!f.body) { D.set(F, o + B.held * 12); return; }
  solve(f.body, P, ENDS);
  worldInto(f.body, D, o, it.x, it.y, it.z || 0, c, s, it.k);
  const h = f.hold;
  if (h) {
    const b = h.swing ? foreOf(h.side) : B.chest;
    chain(H, 0, D, o + b * 12, h.back, 0);
    if (!h.swing) {
      // Follow the hand when it leaves its place before the chest.
      const w = h.wrist, e = h.side * 3;
      const x = F[0] * ENDS[e] + F[1] * ENDS[e + 1] + F[3], y = F[4] * ENDS[e] + F[5] * ENDS[e + 1] + F[7], z = F[10] * ENDS[e + 2] + F[11];
      H[3] += x - (H[0] * w[0] + H[1] * w[1] + H[2] * w[2] + H[3]);
      H[7] += y - (H[4] * w[0] + H[5] * w[1] + H[6] * w[2] + H[7]);
      H[11] += z - (H[8] * w[0] + H[9] * w[1] + H[10] * w[2] + H[11]);
    }
    D.set(H, o + B.held * 12);
  } else D.set(F, o + B.held * 12);
  if (keep) { for (let i = 0; i < 51; i++) keep[i] = solved.W[i]; keep.set(ENDS, 51); }
}

export function createMotion(men, table, onPose = null) {
  const D = table.data;
  const ball = [26.67, 40];
  for (const it of men) {
    it.frame = new Float64Array(12);
    it.bone = table.at(it.id);
    it.who = it.bone + NB * 12;
    D[it.who + 1] = 1; D[it.who + 2] = it.z || 0; D[it.who + 3] = it.z ? 0 : 1;
    it.posedAt = -1e9;
    if (!it.f.body) { writeBones(it, null, D, it.bone); continue; }
    it.traits = traitsOf(it.f);
    it.pose = newPose();
    it.gaze = 0;
  }
  const aim = (it) => (it.watch || it.traits.camera ? clamp(wrap(atan2(ball[1] - it.y, ball[0] - it.x) - it.yaw), -0.6, 0.6) : 0);
  const api = {
    ball,
    aim,
    seat(it) { if (it.traits) it.gaze = aim(it); },
    pose(it, t) {
      if (!it.traits) return;
      idle(it, it.pose, t, it.gaze, 0);
      writeBones(it, it.pose, D, it.bone, it.joints || null);
      it.posedAt = t;
      if (onPose && it.joints) onPose(it);
    },
    fade(it) { D[it.who + 1] = it.fade; },
    done() { table.tex.needsUpdate = true; },
  };
  return api;
}
