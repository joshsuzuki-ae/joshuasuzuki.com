// What players do with their bodies once the ball is dead, in the huddle
// and while they wait. Each move fills a shape for time `t` (seconds since
// it began). `v` holds the man's own variation. Hand 0 leads.
import { lerp, ease, ramp, drift, TAU } from "./kin.js";
import { DROP, SHIFT, FORE, LIFT, LEAN, ROUND, TWIST, TILT, HYAW, HPITCH, HROLL, SHRUG, HUNCH, WIDE, STAG, TOE, KNEES, GAZE, HEEL, ARM, CHEST, HEAD, HIP, KNEE, AIM, hand, toward, palm, free, weightOf, level } from "./poser.js";

const sin = Math.sin, cos = Math.cos, abs = Math.abs;
const FIST = 1.25, OPEN = -0.05, LOOSE = 0.35;
// 0..1..0 once a beat, sharp at the top.
const beat = (t, hz, ph = 0) => 0.5 - 0.5 * cos((t * hz + ph) * TAU);
const snap = (t, hz, ph = 0) => { const u = (t * hz + ph) % 1; return u < 0.25 ? ease(u / 0.25) : 1 - ease((u - 0.25) / 0.75); };
// Settles from 1 toward `rest`.
const tire = (t, over = 2, rest = 0.4) => rest + (1 - rest) * Math.exp(-t / over);

// ---- Hands at rest.
function hang(S, i, v, t, out = 0) {
  const s = sin(t * 1.3 + v.ph + i * 2);
  return hand(S, i, ARM, 0.13 + out + v.girth, -0.9 + 0.01 * s, 0.1 + 0.03 * s, 0.4, -0.2, -1, LOOSE);
}
function onHip(S, i, v) {
  return palm(hand(S, i, HIP, 1.02 + v.girth, 0.3, 0.12, 1, 0.1, -0.45, 0.2), -0.35, -0.75, 0.55, -1, 0.1, -0.2);
}
function onKnee(S, i, y = 0.82) {
  return palm(hand(S, i, KNEE, 0.03, y, 0.24, 0.8, 0.1, -0.5, 0.35), -0.35, -0.8, 0.45, -0.1, -0.5, -0.85);
}
function guard(S, i, v, k = 0) {
  return hand(S, i, ARM, 0.22 + v.girth, -0.55 + 0.12 * k, 0.32 + 0.08 * k, 0.6, -0.3, -0.8, FIST);
}
function collar(S, i, v) {
  return palm(hand(S, i, CHEST, 0.62, -0.2, 0.1, 0.7, -0.8, -0.2, 0.7), -0.3, 0.9, -0.2, -0.2, 0, -1);
}
function fold(S) {
  palm(hand(S, 0, CHEST, -0.75, -0.36, 0.14, 0.5, -0.8, 0.4, 0.4), -1, 0.15, -0.1, 0, 0.1, -1);
  palm(hand(S, 1, CHEST, -0.7, -0.46, 0.24, 0.5, -0.8, 0.4, 0.4), -1, 0.2, -0.2, 0, 0.2, -1);
}
function rest(S, i, v, t, k = v.b) {
  if (k < 0.4) return hang(S, i, v, t);
  if (k < 0.75) return onHip(S, i, v);
  return guard(S, i, v, 0.3);
}

// ---- The body at ease.
function easy(S, t, v, k = 1) {
  const c = S.c, br = sin(t * (2.2 + v.a) + v.ph), sw = drift(t * 0.45, v.ph);
  c[DROP] = 0.03 + 0.02 * v.b + 0.004 * br;
  c[SHIFT] = (0.025 + 0.03 * v.a) * k * (0.6 + 0.6 * sw);
  c[LEAN] = 0.04 + 0.05 * v.c;
  c[ROUND] = 0.03 * v.b;
  c[TILT] = -0.03 * k - 0.02 * sw;
  c[TWIST] = 0.08 * drift(t * 0.3, v.ph + 3);
  c[SHRUG] = 0.025 * br * k;
  c[WIDE] = 0.17 + 0.07 * v.c + v.girth * 0.4;
  c[STAG] = (v.a - 0.5) * 0.3;
  c[TOE] = 0.18 + 0.2 * v.b;
  c[HYAW] = 0.25 * drift(t * 0.5, v.ph + 7) * k;
  c[HPITCH] = 0.04 + 0.05 * drift(t * 0.4, v.ph + 1);
  c[HROLL] = 0.04 * sw;
  return c;
}
function proud(S, t, v) {
  const c = S.c;
  c[DROP] = 0.03; c[LEAN] = -0.1; c[ROUND] = -0.05; c[HPITCH] = -0.18; c[WIDE] = 0.24 + 0.05 * v.a + v.girth * 0.3; c[STAG] = (v.b - 0.5) * 0.2;
  c[SHRUG] = 0.06; c[HUNCH] = -0.06; c[GAZE] = 0.6;
  return c;
}
function low(S, t, v, k = 1) {
  const c = S.c;
  c[DROP] = 0.05; c[LEAN] = 0.14 * k; c[ROUND] = 0.16 * k; c[HPITCH] = 0.5 * k + 0.04 * sin(t * 1.1 + v.ph); c[SHRUG] = -0.04; c[HUNCH] = 0.12 * k;
  c[WIDE] = 0.18 + 0.05 * v.a + v.girth * 0.3; c[STAG] = (v.c - 0.5) * 0.2; c[GAZE] = 0.15;
  return c;
}
function hop(c, t, hz, h, n = 3) {
  const u = t * hz;
  if (u > n) { c[DROP] += 0.02; return 0; }
  const s = sin(u * TAU), k = 1 - (u / n) * 0.5;
  c[LIFT] = Math.max(0, s) * h * k;
  c[DROP] += Math.max(0, -s) * 0.09 * k;
  return s * k;
}

export const MOVES = {};
// look: the silhouette, so neighbours differ. run: how well it carries on
// the move (0 = standing only). dur: seconds before the next.
function def(name, look, run, dur, fn, more) { MOVES[name] = { name, look, run, dur, fn, ...more }; }

// ================================================================ joy
def("armsUp", "high", 1, 2.2, (S, t, v) => {
  const c = proud(S, t, v), hz = 1.7 + 0.6 * v.a, e = tire(t), wide = 0.22 + 0.3 * v.b;
  const p = beat(t, hz);
  c[DROP] += 0.04 * p * e; c[TILT] = 0.05 * sin(t * 2.4 + v.ph); c[TWIST] = 0.15 * sin(t * 1.8 + v.ph);
  for (let i = 0; i < 2; i++) {
    const q = beat(t, hz, i * 0.12 * v.c) * e;
    const a = hand(S, i, ARM, wide + 0.12 * q, 0.98 - 0.28 * q - (i ? 0.1 * v.c : 0), 0.12 + 0.1 * v.c, 1, -0.3, -0.3, v.d < 0.5 ? FIST : OPEN);
    if (v.d >= 0.5) palm(a, 0.2, 1, 0.05, 0, 0, 1, 0.8);
  }
});
def("signal", "high", 0.8, 1.8, (S, t, v) => {
  // The official's touchdown signal.
  const c = proud(S, t, v), b = 0.03 * sin(t * 5 + v.ph);
  c[LEAN] = -0.06; c[HPITCH] = -0.08; c[WIDE] = 0.2;
  for (let i = 0; i < 2; i++) palm(hand(S, i, ARM, 0.08 + b, 1.0, 0.1, 1, 0, -0.2, OPEN), 0, 1, 0.05, -0.6, 0, 0.8, 0.8);
});
def("hop", "high", 0, 1.8, (S, t, v) => {
  const c = proud(S, t, v), s = hop(c, t, 2.1 + 0.4 * v.a, 0.16 + 0.06 * v.b, 3);
  c[LEAN] = -0.05 - 0.08 * s; c[KNEES] = 0.3;
  for (let i = 0; i < 2; i++) hand(S, i, ARM, 0.45 - 0.15 * s, 0.75 + 0.25 * s, 0.2, 1, -0.4, -0.2, FIST);
});
def("oneUp", "one", 1, 2.0, (S, t, v) => {
  const c = proud(S, t, v), p = beat(t, 1.5 + 0.5 * v.a) * tire(t);
  c[TILT] = -0.1; c[TWIST] = 0.15; c[DROP] += 0.03 * p; c[HYAW] = 0.15;
  hand(S, 0, ARM, 0.18 + 0.2 * v.b, 1.0 - 0.18 * p, 0.12 + 0.1 * v.c, 1, -0.2, -0.4, FIST);
  rest(S, 1, v, t, 0.5 + v.d * 0.5);
  S.ball = 1;
});
def("sky", "one", 1, 2.0, (S, t, v) => {
  const c = proud(S, t, v), s = sin(t * 2 + v.ph);
  c[LEAN] = -0.16; c[HPITCH] = -0.5; c[GAZE] = 0.1; c[TILT] = -0.06; c[HYAW] = 0.2;
  palm(hand(S, 0, ARM, 0.25 + 0.03 * s, 0.95, 0.3, 1, -0.3, -0.3, 0.5), 0.2, 1, 0.3, -1, 0, 0);
  if (v.b < 0.5) palm(hand(S, 1, ARM, 0.2, 0.95, 0.35, 1, -0.3, -0.3, 0.5), 0.2, 1, 0.3, -1, 0, 0);
  else palm(hand(S, 1, CHEST, 0.1, -0.25, 0.08, 0.8, -0.6, 0, 0.1), -0.8, 0.5, 0, 0, 0, -1);
});
def("pump", "fist", 1, 1.6, (S, t, v) => {
  const c = S.c, hz = 1.8 + 0.6 * v.a, p = snap(t, hz, 0.1), e = tire(t, 1.6, 0.5);
  c[DROP] = 0.06 + 0.08 * p * e; c[LEAN] = 0.05 + 0.25 * p * e; c[TWIST] = 0.35 * p - 0.1; c[TILT] = 0.1 * p;
  c[HPITCH] = 0.1 + 0.15 * p; c[WIDE] = 0.26; c[STAG] = -0.15; c[KNEES] = 0.3; c[GAZE] = 0.5; c[SHRUG] = 0.08;
  hand(S, 0, ARM, lerp(0.3, 0.25, p), lerp(0.75, -0.15, p * e), lerp(0.35, 0.5, p), 0.5, -0.8, -0.6, FIST);
  guard(S, 1, v, p);
});
def("flex", "flex", 0.6, 1.8, (S, t, v) => {
  const c = S.c, p = beat(t, 2.6) * tire(t, 1.2, 0.3);
  c[DROP] = 0.14 + 0.03 * p; c[LEAN] = 0.3 + 0.08 * p; c[ROUND] = -0.08; c[HPITCH] = -0.3; c[WIDE] = 0.32; c[KNEES] = 0.4; c[TOE] = 0.35;
  c[SHRUG] = 0.1; c[GAZE] = 0.5; c[TWIST] = 0.12 * sin(t * 3 + v.ph);
  for (let i = 0; i < 2; i++) palm(hand(S, i, ARM, 0.42 + 0.06 * v.a, 0.38 + 0.06 * p, 0.3, 1, -0.5, 0.1, FIST), -0.2, 1, 0.2, -1, -0.2, 0.1, 0.9);
});
def("roar", "flex", 0.3, 1.6, (S, t, v) => {
  // Bent forward, fists driven down.
  const c = S.c, p = beat(t, 3) * tire(t, 1, 0.3);
  c[DROP] = 0.13; c[LEAN] = 0.42; c[ROUND] = 0.05; c[HPITCH] = -0.35; c[WIDE] = 0.3; c[KNEES] = 0.4; c[SHRUG] = 0.12; c[GAZE] = 0.5;
  for (let i = 0; i < 2; i++) hand(S, i, ARM, 0.5 + v.girth, -0.5 - 0.12 * p, 0.4, 0.8, 0.3, -0.7, FIST);
});
def("wings", "wide", 1, 1.8, (S, t, v) => {
  const c = proud(S, t, v), s = sin(t * (2.5 + v.a) + v.ph);
  c[TILT] = 0.14 * s; c[HROLL] = 0.1 * s; c[LEAN] = 0.12; c[HPITCH] = -0.1; c[TWIST] = 0.2 * sin(t * 1.3 + v.ph);
  for (let i = 0; i < 2; i++) level(palm(hand(S, i, ARM, 1.0, 0.05 + 0.1 * v.b, 0.1, 0, -0.6, -0.8, OPEN), 1, 0, 0.1, 0, -1, 0.2), 0.1);
});
def("open", "wide", 0.8, 1.8, (S, t, v) => {
  // Arms spread to the crowd.
  const c = proud(S, t, v), p = beat(t, 1.6) * tire(t);
  c[LEAN] = -0.18; c[HPITCH] = -0.3; c[TWIST] = 0.3 * sin(t * 1.5 + v.ph);
  for (let i = 0; i < 2; i++) palm(hand(S, i, ARM, 0.85, 0.45 + 0.15 * p, 0.25, 0.3, -1, -0.4, OPEN), 0.8, 0.6, 0.2, 0, 0.2, 1, 0.8);
});
def("chestBeat", "fist", 0.6, 1.6, (S, t, v) => {
  const c = proud(S, t, v), hz = 2.6 + 0.5 * v.a;
  const p0 = snap(t, hz), p1 = v.b < 0.6 ? snap(t, hz, 0.5) : 0;
  c[LEAN] = -0.12 - 0.05 * p0; c[HPITCH] = -0.25; c[TWIST] = 0.1 * (p1 - p0); c[DROP] = 0.06;
  palm(hand(S, 0, CHEST, 0.25 + 0.5 * (1 - p0), -0.2, 0.08 + 0.4 * (1 - p0), 1, -0.5, -0.2, FIST), -0.8, 0.4, -0.3, 0, -0.2, -1);
  if (v.b < 0.6) palm(hand(S, 1, CHEST, 0.25 + 0.5 * (1 - p1), -0.25, 0.08 + 0.4 * (1 - p1), 1, -0.5, -0.2, FIST), -0.8, 0.4, -0.3, 0, -0.2, -1);
  else guard(S, 1, v, 0.2);
});
def("clapHigh", "high", 0.8, 1.8, (S, t, v) => {
  const c = proud(S, t, v), o = abs(sin(t * Math.PI * (2.6 + 0.6 * v.a)));
  c[HPITCH] = -0.15; c[DROP] += 0.02 * (1 - o);
  for (let i = 0; i < 2; i++) palm(hand(S, i, HEAD, 0.25 + 1.3 * o, 2.3 - 0.3 * o, 0.9, 1, -0.4, 0.1, OPEN), -0.1, 1, 0.2, -1, 0, 0);
});
def("clap", "clap", 0.7, 2.0, (S, t, v) => {
  const c = easy(S, t, v, 0.5), o = abs(sin(t * Math.PI * (2.4 + 0.8 * v.a) + v.ph)) ** 0.8;
  c[LEAN] = 0.06; c[HPITCH] = 0.02 + 0.06 * beat(t, 1.3); c[HUNCH] = 0.08;
  for (let i = 0; i < 2; i++) palm(hand(S, i, CHEST, 0.12 + 0.65 * o, -0.35 + 0.15 * v.b + (i ? 0.05 : 0), 0.5, 0.8, -0.7, -0.2, OPEN), -0.25, 0.6, 0.75, -1, i ? 0.3 : -0.3, -0.2);
});
def("point", "point", 1, 1.6, (S, t, v) => {
  const c = easy(S, t, v, 0.4), p = snap(t, 2.2) * tire(t, 1, 0.3);
  c[LEAN] = 0.02; c[TWIST] = -0.25; c[HPITCH] = -0.05;
  hand(S, 0, AIM, 1.0 - 0.15 * p, 0.25 + 0.15 * v.a, 0.1, 0.6, -0.8, -0.2, 0.6);
  rest(S, 1, v, t);
});
def("wave", "one", 1, 1.8, (S, t, v) => {
  // Winds the crowd up.
  const c = proud(S, t, v), a = t * TAU * (1.6 + 0.4 * v.a);
  c[TILT] = -0.08 + 0.04 * sin(a); c[TWIST] = 0.12 * cos(a);
  palm(hand(S, 0, ARM, 0.35 + 0.3 * cos(a), 0.88 + 0.1 * sin(a), 0.2 + 0.2 * sin(a), 1, -0.3, -0.3, OPEN), 0.2, 1, 0, 0, 0, 1, 0.7);
  rest(S, 1, v, t);
});
def("raise", "high", 0.8, 1.8, (S, t, v) => {
  // Both fists shaken at head height.
  const c = proud(S, t, v), hz = 2.4 + 0.6 * v.a;
  c[DROP] = 0.08; c[LEAN] = 0.05; c[HPITCH] = -0.12; c[WIDE] = 0.28;
  for (let i = 0; i < 2; i++) { const p = beat(t, hz, i * 0.5 * (v.b < 0.5 ? 1 : 0)); hand(S, i, ARM, 0.4, 0.35 + 0.5 * p, 0.35, 0.8, -0.7, -0.2, FIST); }
  S.ball = 1;
});
def("nod", "calm", 1, 1.6, (S, t, v) => {
  const c = easy(S, t, v);
  c[HPITCH] = 0.05 + 0.22 * beat(t, 1.8) * tire(t, 1, 0.1); c[LEAN] = 0;
  if (v.b < 0.5) { onHip(S, 0, v); onHip(S, 1, v); } else { hand(S, 0, ARM, 0.25, -0.1 + 0.2 * snap(t, 1.6) * tire(t, 1, 0.2), 0.5, 0.4, -0.8, -0.5, FIST); hang(S, 1, v, t); }
});

// ---- With the ball in hand 0.
def("showBall", "one", 1, 2.4, (S, t, v) => {
  const c = proud(S, t, v), p = beat(t, 1.6) * tire(t, 1.8, 0.3);
  c[TILT] = -0.1; c[TWIST] = 0.2; c[DROP] += 0.03 * p; c[HYAW] = 0.2;
  hand(S, 0, ARM, 0.25, 0.98 - 0.15 * p, 0.2, 1, -0.3, -0.3, 0.3);
  if (v.b < 0.5) hand(S, 1, ARM, 0.5, 0.8 - 0.15 * p, 0.2, 1, -0.4, -0.2, FIST); else guard(S, 1, v, p);
  S.ball = 1;
});
def("offerBall", "point", 1, 2.0, (S, t, v) => {
  const c = proud(S, t, v), p = snap(t, 1.8) * tire(t, 1.2, 0.3);
  c[TWIST] = -0.3; c[LEAN] = -0.12; c[HPITCH] = -0.1;
  hand(S, 0, AIM, 1.0 - 0.12 * p, 0.35, 0.15, 0.6, -0.8, -0.2, 0.3);
  palm(hand(S, 1, ARM, 0.8, 0.1, 0.1, 0.3, -1, -0.4, OPEN), 0.9, 0.4, 0.2, 0, -0.2, 1, 0.7);
  S.ball = 1;
});
def("ballWings", "wide", 1, 2.0, (S, t, v) => {
  const c = proud(S, t, v), s = sin(t * 3 + v.ph);
  c[TILT] = 0.15 * s; c[LEAN] = 0.1; c[HPITCH] = -0.12;
  for (let i = 0; i < 2; i++) level(hand(S, i, ARM, 1.0, 0.15, 0.12, 0, -0.6, -0.8, i ? OPEN : 0.3), 0.1);
  S.ball = 1;
});
def("ballHop", "high", 0, 1.8, (S, t, v) => {
  const c = proud(S, t, v), s = hop(c, t, 2.2, 0.17, 3);
  c[KNEES] = 0.3;
  for (let i = 0; i < 2; i++) hand(S, i, ARM, 0.4, 0.8 + 0.2 * s, 0.2, 1, -0.4, -0.2, i ? FIST : 0.3);
  S.ball = 1;
});
def("cradle", "calm", 1, 3, (S, t, v) => {
  const c = easy(S, t, v);
  // Held clear of the thigh, since the ball sits inside the palm.
  hand(S, 0, ARM, 0.32 + v.girth, -0.78, 0.32, 0.4, -0.2, -1, 0.3);
  rest(S, 1, v, t, v.b * 0.7);
  S.ball = 1;
});

// ================================================================ first down
def("firstDown", "point", 0.8, 1.7, (S, t, v) => {
  const c = S.c, p = snap(t, 2.4, 0.15) * tire(t, 1.2, 0.35);
  c[DROP] = 0.08 + 0.03 * p; c[LEAN] = 0.12 + 0.08 * p; c[TWIST] = -0.2 - 0.1 * p; c[WIDE] = 0.25; c[STAG] = 0.25; c[KNEES] = 0.3;
  c[HPITCH] = -0.05; c[GAZE] = 0.8;
  hand(S, 0, AIM, 1.05 - 0.16 * (1 - p), 0.12 + 0.05 * p, 0, 0.25, -1, -0.3, 0.15);
  guard(S, 1, v, 0.4 * p);
});
def("firstDown2", "point", 0.5, 1.6, (S, t, v) => {
  // Both arms driven downfield.
  const c = S.c, p = snap(t, 2.2, 0.15) * tire(t, 1.2, 0.35);
  c[DROP] = 0.1; c[LEAN] = 0.2; c[WIDE] = 0.26; c[STAG] = 0.2; c[KNEES] = 0.3; c[HPITCH] = -0.1; c[GAZE] = 0.8;
  for (let i = 0; i < 2; i++) hand(S, i, AIM, 1.0 - 0.18 * (1 - p), 0.1 + (i ? -0.12 : 0.05), 0.12, 0.25, -1, -0.2, 0.2);
});

// ================================================================ defense
def("noWay", "wide", 0.8, 1.6, (S, t, v) => {
  // The incomplete signal: forearms swept across and out.
  const c = S.c, u = (t * (1.5 + 0.3 * v.a)) % 1, o = ease(u < 0.5 ? u * 2 : 2 - u * 2);
  c[DROP] = 0.07; c[LEAN] = 0.08; c[WIDE] = 0.27; c[HPITCH] = 0; c[GAZE] = 0.6;
  for (let i = 0; i < 2; i++) {
    const a = hand(S, i, CHEST, -0.5, -0.4 + i * 0.12, 0.45 + i * 0.08, 0.8, -0.5, -0.4, OPEN);
    toward(a, o, ARM, 0.85, -0.3, 0.4);
    palm(a, -0.6 + 1.4 * o, 0, 0.8, 0, -1, 0);
  }
});
def("wag", "one", 1, 1.6, (S, t, v) => {
  const c = proud(S, t, v), s = sin(t * TAU * 2.6);
  c[HYAW] = 0.3 * sin(t * TAU * 1.8); c[GAZE] = 0.4; c[HPITCH] = -0.1;
  hand(S, 0, ARM, 0.25 + 0.22 * s, 0.75, 0.45, 0.8, -0.7, 0, 0.7);
  rest(S, 1, v, t, 0.5);
});
def("swat", "fist", 0.7, 1.3, (S, t, v) => {
  const c = S.c, p = snap(t, 1.6, 0.05);
  c[DROP] = 0.08; c[LEAN] = 0.1 + 0.2 * p; c[TWIST] = 0.3 - 0.7 * p; c[WIDE] = 0.26; c[STAG] = -0.2; c[GAZE] = 0.6;
  palm(hand(S, 0, ARM, lerp(0.6, -0.5, p), lerp(0.7, -0.5, p), lerp(0.3, 0.7, p), 1, -0.3, -0.3, OPEN), lerp(0.2, -0.6, p), lerp(0.8, -0.4, p), lerp(0.55, 0.7, p), -0.5, lerp(-0.4, -0.6, p), lerp(0.8, -0.6, p), 0.6);
  guard(S, 1, v, p);
});
def("ourBall", "point", 0.8, 1.7, (S, t, v) => {
  const c = S.c, p = snap(t, 2.2, 0.15);
  c[DROP] = 0.1; c[LEAN] = 0.15; c[TWIST] = -0.3; c[WIDE] = 0.27; c[STAG] = 0.25; c[GAZE] = 0.7;
  hand(S, 0, AIM, 1.05 - 0.2 * (1 - p), 0.2, 0.05, 0.25, -1, -0.3, 0.2);
  hand(S, 1, ARM, 0.35, 0.85 - 0.2 * p, 0.2, 1, -0.4, -0.2, FIST);
});

// ================================================================ frustration
def("headHands", "head", 1, 2.2, (S, t, v) => {
  const c = low(S, t, v, 0.6), back = 1 - ramp(0.5, 1.4, t);
  c[LEAN] = lerp(0.15, -0.12, back * (v.a < 0.6 ? 1 : 0.3)); c[HPITCH] = lerp(0.35, -0.4, back); c[HYAW] = 0.25 * sin(t * 5) * tire(t, 1, 0.1);
  c[GAZE] = 0.1; c[SHRUG] = 0.1;
  for (let i = 0; i < 2; i++) palm(hand(S, i, HEAD, 0.95, 0.75, 0.1 - 0.3 * v.b, 1, -0.1, 0.5, 0.2), -0.6, 0.75, -0.2, -0.8, -0.6, 0);
});
def("headHand", "head", 1, 2.0, (S, t, v) => {
  const c = low(S, t, v, 0.8);
  c[HYAW] = 0.2 * sin(t * 4.5) * tire(t, 1, 0.1); c[HROLL] = 0.1;
  palm(hand(S, 0, HEAD, 0.5, 1.05, 0.55, 0.8, -0.5, 0.5, 0.2), -0.6, 0.3, -0.7, -0.3, -0.9, -0.3);
  onHip(S, 1, v);
});
def("shrug", "wide", 0.9, 1.6, (S, t, v) => {
  // "What was that?"
  const c = S.c, p = snap(t, 1.4, 0.1) * tire(t, 1, 0.4);
  c[DROP] = 0.04; c[LEAN] = -0.04; c[SHRUG] = 0.16; c[HROLL] = 0.12; c[HPITCH] = -0.08; c[WIDE] = 0.22; c[GAZE] = 1;
  for (let i = 0; i < 2; i++) palm(hand(S, i, ARM, 0.6 + 0.15 * p, -0.35 + 0.25 * p + 0.1 * v.a, 0.5, 0.4, -1, -0.4, OPEN), 0.6, 0.15, 0.8, 0, 1, 0.1);
});
def("plead", "wide", 0.8, 1.6, (S, t, v) => {
  // Arms thrown up at the officials.
  const c = S.c, p = beat(t, 1.8) * tire(t, 1.2, 0.4);
  c[DROP] = 0.05; c[LEAN] = 0.1; c[HPITCH] = -0.1; c[WIDE] = 0.24; c[SHRUG] = 0.1; c[GAZE] = 1;
  for (let i = 0; i < 2; i++) palm(hand(S, i, ARM, 0.7, 0.25 + 0.3 * p - i * 0.15 * v.b, 0.5, 0.4, -1, -0.2, OPEN), 0.55, 0.6, 0.55, -0.8, 0.6, 0.1, 0.8);
});
def("chop", "fist", 0.9, 1.3, (S, t, v) => {
  const c = low(S, t, v, 0.7), p = snap(t, 1.5, 0.02);
  c[LEAN] = 0.15 + 0.25 * p; c[TWIST] = 0.25 - 0.5 * p; c[DROP] = 0.06 + 0.06 * p; c[HPITCH] = 0.3;
  hand(S, 0, ARM, lerp(0.45, -0.35, p), lerp(0.55, -0.7, p), lerp(0.4, 0.55, p), 0.9, -0.2, -0.4, FIST);
  hang(S, 1, v, t, 0.08);
});
def("slap", "fist", 0.5, 1.2, (S, t, v) => {
  // One hard clap of disgust, then the hands drop.
  const c = low(S, t, v, 0.6), hit = ramp(0.1, 0.3, t), off = ramp(0.45, 0.9, t);
  c[LEAN] = 0.15 + 0.15 * hit; c[HPITCH] = 0.25 + 0.2 * off; c[HYAW] = 0.25 * sin(t * 7) * off;
  for (let i = 0; i < 2; i++) {
    const a = hand(S, i, CHEST, lerp(1.5, 0.12, hit), -0.3 + i * 0.1, 0.5, 0.8, -0.6, -0.3, OPEN);
    toward(a, off, ARM, 0.25, -0.85, 0.15);
    palm(a, -0.3, 0.4, 0.85, -1, 0, -0.2, 1 - off);
  }
});
def("thighs", "fist", 0.5, 1.3, (S, t, v) => {
  const c = low(S, t, v, 0.8), u = (t * 1.5) % 1, o = u < 0.6 ? ease(u / 0.6) : 1 - ease((u - 0.6) / 0.15);
  c[HPITCH] = lerp(0.4, -0.3, o * (v.a < 0.5 ? 1 : 0));
  for (let i = 0; i < 2; i++) palm(hand(S, i, ARM, 0.2 + 0.5 * o + v.girth, -0.88 + 0.45 * o, 0.1 + 0.15 * o, 0.8, 0, -0.6, 0.1), 0.3 * o, -1, 0.2, -1, 0, 0);
});
def("slump", "calm", 1, 2.6, (S, t, v) => {
  const c = low(S, t, v);
  c[HYAW] = 0.3 * sin(t * 6 + v.ph) * (1 - ramp(0.6, 1.6, t)) * (v.a < 0.7 ? 1 : 0.3);
  c[SHRUG] = -0.03 + 0.04 * sin(t * 2.5 + v.ph);
  for (let i = 0; i < 2; i++) level(hang(S, i, v, t, -0.02), 0.85);
});
def("skyward", "calm", 1, 1.8, (S, t, v) => {
  // Head back at the sky, hands on hips.
  const c = low(S, t, v, 0.3);
  c[LEAN] = -0.12; c[ROUND] = -0.04; c[HPITCH] = -0.6; c[HUNCH] = 0; c[HYAW] = 0.15 * sin(t * 3 + v.ph); c[GAZE] = 0;
  onHip(S, 0, v); onHip(S, 1, v);
});
def("bend", "low", 0, 2.4, (S, t, v) => {
  const c = low(S, t, v), br = sin(t * 3.5 + v.ph);
  c[DROP] = 0.16 + 0.01 * br; c[LEAN] = 0.85 + 0.1 * v.a; c[ROUND] = 0.15; c[FORE] = -0.08; c[WIDE] = 0.27; c[KNEES] = 0.35; c[STAG] = 0;
  c[HPITCH] = 0.35; c[HYAW] = 0.25 * sin(t * 5) * (1 - ramp(0.5, 1.5, t)); c[SHRUG] = 0.05 * br; c[GAZE] = 0;
  onKnee(S, 0, 0.85); onKnee(S, 1, 0.85);
});
def("sulk", "calm", 1, 2.6, (S, t, v) => {
  const c = low(S, t, v, 0.8);
  c[SHIFT] = 0.04; c[TILT] = -0.04; c[HYAW] = 0.2 * drift(t, v.ph);
  onHip(S, 0, v); if (v.b < 0.6) onHip(S, 1, v); else hang(S, 1, v, t);
});

// ================================================================ at ease
def("loose", "calm", 0, 4, (S, t, v) => {
  const c = easy(S, t, v);
  c[SHRUG] += 0.06 * Math.max(0, sin(t * 0.9 + v.ph)) ** 8;
  hang(S, 0, v, t); hang(S, 1, v, t, 0.03);
});
def("hips", "calm", 0.8, 4, (S, t, v) => {
  const c = easy(S, t, v);
  c[LEAN] = 0.02 + 0.06 * v.c; c[SHRUG] *= 1.8; c[WIDE] += 0.03;
  onHip(S, 0, v); onHip(S, 1, v);
});
def("oneHip", "calm", 0.6, 4, (S, t, v) => {
  const c = easy(S, t, v);
  c[SHIFT] += 0.03; c[TILT] -= 0.03;
  onHip(S, 0, v); hang(S, 1, v, t);
});
def("crossed", "calm", 0, 4, (S, t, v) => {
  const c = easy(S, t, v);
  c[LEAN] = -0.02; c[HUNCH] = 0.1; c[WIDE] += 0.03;
  fold(S);
});
def("clasp", "calm", 0.3, 4, (S, t, v) => {
  const c = easy(S, t, v);
  c[HUNCH] = 0.06;
  for (let i = 0; i < 2; i++) palm(hand(S, i, CHEST, 0.15, -0.85 + i * 0.06, 0.22 + i * 0.06, 0.8, -0.3, -0.5, 0.5), -0.8, -0.5, 0.2, -0.2, 0, -1);
});
def("collar", "calm", 0.6, 4, (S, t, v) => {
  const c = easy(S, t, v);
  c[LEAN] = 0; c[HUNCH] = 0.05;
  collar(S, 0, v); if (v.d < 0.65) collar(S, 1, v); else hang(S, 1, v, t);
});
def("knees", "low", 0, 3.5, (S, t, v) => {
  const c = easy(S, t, v, 0.3), br = sin(t * 3.2 + v.ph);
  c[DROP] = 0.14 + 0.04 * v.a + 0.008 * br; c[LEAN] = 0.7 + 0.15 * v.b; c[ROUND] = 0.12; c[FORE] = -0.08; c[WIDE] = 0.27 + v.girth * 0.3; c[KNEES] = 0.35; c[STAG] = 0;
  c[HPITCH] = -0.25; c[SHRUG] = 0.05 * br; c[GAZE] = 0.8;
  onKnee(S, 0, 0.8); onKnee(S, 1, 0.85);
});
def("mask", "calm", 0.6, 2.5, (S, t, v) => {
  // Fiddles with the chin strap.
  const c = easy(S, t, v), k = ramp(0, 0.4, t) * (1 - ramp(1.6, 2.1, t));
  c[HPITCH] = -0.1 * k; c[HROLL] = 0.08 * k;
  const a = toward(hand(S, 0, ARM, 0.13 + v.girth, -0.9, 0.1, 0.5, -1, 0.1, LOOSE), k, HEAD, 0.25, -0.95, 0.95);
  palm(a, -0.4, 0.9, -0.15, -0.3, 0, -1, k * k);
  rest(S, 1, v, t, v.b * 0.7);
});
def("stretch", "calm", 0, 3, (S, t, v) => {
  // Rolls the shoulders and the neck.
  const c = easy(S, t, v), a = t * 3.2, k = ramp(0, 0.5, t) * (1 - ramp(2, 2.8, t));
  c[SHRUG] = 0.12 * sin(a) * k; c[HUNCH] = 0.1 * cos(a) * k; c[HROLL] = 0.25 * sin(a * 0.6) * k; c[GAZE] = 1 - 0.6 * k; c[LEAN] = -0.05 * k;
  hang(S, 0, v, t, 0.08 * k); hang(S, 1, v, t, 0.08 * k);
});
def("helmetRest", "head", 0.8, 3, (S, t, v) => {
  // Hands laced on the helmet, catching breath.
  const c = easy(S, t, v, 0.5);
  c[LEAN] = -0.06; c[HPITCH] = -0.15; c[SHRUG] = 0.06 + 0.04 * sin(t * 3); c[GAZE] = 0.5;
  for (let i = 0; i < 2; i++) palm(hand(S, i, HEAD, 0.45, 1.15, -0.1, 1, 0.1, 0.3, 0.3), -1, 0.2, 0, 0, -1, 0);
});
def("bounce", "calm", 0, 3, (S, t, v) => {
  const c = easy(S, t, v, 0.5), b = beat(t, 1.8 + 0.4 * v.a);
  c[HEEL] = 0.3 * b; c[DROP] = 0.04 + 0.02 * (1 - b); c[SHIFT] = 0.03 * sin(t * 2.5);
  for (let i = 0; i < 2; i++) hand(S, i, ARM, 0.2 + v.girth, -0.85, 0.15 + 0.06 * sin(t * 9 + i * 2), 0.4, -0.2, -1, 0.2);
});

// ---- Watching live play.
function watching(S, t, v) {
  const c = easy(S, t, v, 0.5);
  c[DROP] = 0.06 + 0.05 * v.a; c[LEAN] = 0.12 + 0.12 * v.b; c[WIDE] = 0.24 + v.girth * 0.3; c[HYAW] = 0.05; c[HPITCH] = 0; c[KNEES] = 0.25; c[GAZE] = 1;
  return c;
}
def("watch", "calm", 0.6, 3, (S, t, v) => {
  watching(S, t, v);
  hang(S, 0, v, t, 0.06); hang(S, 1, v, t, 0.06);
});
def("watchHips", "hips", 0.8, 3, (S, t, v) => {
  const c = watching(S, t, v);
  c[LEAN] *= 0.5; c[DROP] *= 0.6;
  onHip(S, 0, v); onHip(S, 1, v);
});
def("watchOne", "oneHip", 0.8, 3, (S, t, v) => {
  const c = watching(S, t, v);
  c[SHIFT] += 0.03; c[TILT] -= 0.04;
  onHip(S, 0, v); if (v.c < 0.5) hang(S, 1, v, t, 0.05); else collar(S, 1, v);
});
def("watchLow", "low", 0, 3, (S, t, v) => {
  const c = watching(S, t, v);
  c[DROP] = 0.13; c[LEAN] = 0.5; c[FORE] = -0.05; c[HPITCH] = -0.2;
  onKnee(S, 0, 0.6); onKnee(S, 1, 0.6);
});
def("follow", "calm", 1, 3, (S, t, v) => {
  // Trots after the play with his eyes on it.
  const c = S.c;
  c[LEAN] = 0.06; c[GAZE] = 1;
  if (v.a < 0.4) { onHip(S, 0, v); onHip(S, 1, v); }
  else if (v.a < 0.65) { onHip(S, 0, v); free(S, 1); }
  else { free(S, 0); free(S, 1); }
});
def("urge", "one", 1, 2, (S, t, v) => {
  // Waves a teammate on.
  const c = easy(S, t, v, 0.3), p = beat(t, 2.2);
  c[DROP] = 0.07; c[LEAN] = 0.15; c[HYAW] = 0; c[HPITCH] = -0.05; c[HEEL] = 0.2 * p;
  palm(hand(S, 0, ARM, 0.3, 0.5 + 0.35 * p, 0.55 - 0.2 * p, 0.8, -0.6, -0.2, OPEN), -0.1, 1, lerp(0.75, 0.25, p), -0.4, lerp(-0.5, -0.2, p), 0.9, 0.7);
  guard(S, 1, v, 0.2);
});
def("alert", "calm", 0, 3, (S, t, v) => {
  // Settled in a window, ready for the ball.
  const c = S.c, b = sin(t * 5 + v.ph);
  c[DROP] = 0.1 + 0.05 * v.a + 0.012 * b; c[LEAN] = 0.22 + 0.1 * v.b; c[WIDE] = 0.26; c[STAG] = (v.c - 0.5) * 0.25; c[KNEES] = 0.3; c[SHIFT] = 0.03 * sin(t * 2.5 + v.ph);
  for (let i = 0; i < 2; i++) {
    if (v.d < 0.4 && i === 0) palm(hand(S, i, ARM, 0.3, 0.55 + 0.1 * b, 0.45, 0.8, -0.6, -0.2, OPEN), 0, 1, 0.2, 0, 0, 1);
    else if (v.d < 0.75) palm(hand(S, i, CHEST, 0.75, -0.2 + 0.03 * b, 0.4, 0.5, -0.9, -0.2, 0.05), -0.3, 0.9, 0.4, -0.7, -0.1, 0.7, 0.85);
    else hand(S, i, ARM, 0.25, -0.7, 0.3, 0.5, -0.3, -0.8, 0.2);
  }
});

def("scan", "calm", 0, 3, (S, t, v) => {
  // A defender with nobody near, reading the play.
  const c = S.c, b = sin(t * 4 + v.ph);
  c[DROP] = 0.11 + 0.05 * v.a + 0.01 * b; c[LEAN] = 0.25 + 0.1 * v.b; c[WIDE] = 0.27; c[STAG] = (v.c - 0.5) * 0.3; c[KNEES] = 0.3;
  c[SHIFT] = 0.035 * sin(t * 2.2 + v.ph); c[HPITCH] = -0.05;
  for (let i = 0; i < 2; i++) hand(S, i, ARM, 0.28 + 0.12 * v.d, -0.68 + 0.15 * v.c, 0.3 + 0.1 * v.d, 0.6, -0.3, -0.8, 0.3);
});
def("pointOut", "point", 1, 1.6, (S, t, v) => {
  // Shows a teammate where to go.
  const c = easy(S, t, v, 0.4), p = snap(t, 1.8) * tire(t, 0.8, 0.2);
  c[DROP] = 0.06; c[LEAN] = 0.12; c[TWIST] = -0.2; c[HYAW] = 0; c[HPITCH] = 0;
  hand(S, 0, AIM, 0.95 - 0.1 * p, 0.1 + 0.12 * v.a, 0.1, 0.6, -0.8, -0.2, 0.6);
  rest(S, 1, v, t, v.b * 0.7);
});
def("cheerOn", "clap", 0.7, 2, (S, t, v) => {
  // Claps a teammate upfield.
  const c = easy(S, t, v, 0.3), o = abs(sin(t * Math.PI * (2.6 + 0.6 * v.a) + v.ph)) ** 0.8;
  c[DROP] = 0.06; c[LEAN] = 0.1; c[HYAW] = 0; c[HPITCH] = -0.03; c[HUNCH] = 0.08; c[HEEL] = 0.15 * beat(t, 1.4);
  for (let i = 0; i < 2; i++) palm(hand(S, i, CHEST, 0.12 + 0.6 * o, -0.3 + 0.15 * v.b + (i ? 0.05 : 0), 0.5, 0.8, -0.7, -0.2, OPEN), -0.25, 0.6, 0.75, -1, i ? 0.3 : -0.3, -0.2);
});

// ---- Walking off.
def("walk", "calm", 1, 6, (S, t, v) => {
  const c = S.c;
  c[LEAN] = 0.05 + (v.a - 0.5) * 0.1; c[HYAW] = 0.3 * drift(t * 0.6, v.ph); c[HPITCH] = 0.05 * v.b; c[GAZE] = 0.5;
  free(S, 0); free(S, 1);
});
def("walkHips", "calm", 1, 5, (S, t, v) => {
  const c = S.c;
  c[LEAN] = 0.02; c[HYAW] = 0.2 * drift(t * 0.6, v.ph); c[GAZE] = 0.5;
  onHip(S, 0, v); if (v.b < 0.6) onHip(S, 1, v); else free(S, 1);
});
def("trudge", "calm", 1, 6, (S, t, v) => {
  const c = low(S, t, v, 0.9);
  c[HYAW] = 0.15 * drift(t * 0.6, v.ph);
  if (v.b < 0.35) { onHip(S, 0, v); onHip(S, 1, v); } else { free(S, 0); free(S, 1); }
});

// ================================================================ huddle
// Listening: the head stays on the caller but for a nod or a glance.
function listen(c, t, v) {
  const n = nodAt(t, v), g = glance(t, v);
  c[HPITCH] += 0.22 * n; c[HYAW] = g; c[HROLL] = (v.b - 0.5) * 0.14; c[GAZE] = 1 - 0.5 * abs(g);
  return c;
}
function crouch(S, t, v, deep = 0) {
  const c = S.c, br = sin(t * (1.8 + v.a) + v.ph);
  c[DROP] = 0.15 + 0.07 * v.a + deep; c[LEAN] = 0.58 + 0.22 * v.b + 0.015 * br; c[ROUND] = 0.12; c[FORE] = -0.1;
  c[WIDE] = 0.23 + 0.06 * v.c + v.girth * 0.3; c[STAG] = (v.d - 0.5) * 0.2; c[KNEES] = 0.3 + 0.2 * v.a; c[TOE] = 0.2 + 0.15 * v.c;
  c[SHIFT] = 0.025 * drift(t * 0.4, v.ph) + (v.d - 0.5) * 0.04; c[TWIST] = (v.c - 0.5) * 0.2;
  c[HPITCH] = -0.32; c[SHRUG] = 0.03 * br;
  return listen(c, t, v);
}
function upright(S, t, v, lean = 0.2) {
  const c = easy(S, t, v, 0.6);
  c[DROP] = 0.04 + 0.04 * v.a; c[LEAN] = lean + 0.12 * v.b; c[ROUND] = 0.08; c[WIDE] = 0.19 + 0.05 * v.c + v.girth * 0.3;
  c[HPITCH] = -0.04;
  return listen(c, t, v);
}
def("huddleLow", "low", 0, 99, (S, t, v) => {
  crouch(S, t, v);
  onKnee(S, 0, 0.8); onKnee(S, 1, 0.72 + 0.15 * v.a);
});
def("huddleLean", "low", 0, 99, (S, t, v) => {
  // Sat deeper, forearms across the thighs.
  const c = crouch(S, t, v, 0.07);
  c[LEAN] += 0.06; c[WIDE] += 0.03; c[KNEES] = 0.5; c[HPITCH] -= 0.05;
  for (let i = 0; i < 2; i++) palm(hand(S, i, KNEE, -0.28, 0.95, 0.32, 0.9, 0.3, -0.2, 0.5), -0.6, -0.7, 0.3, -0.3, -0.2, -0.9);
});
def("huddleOne", "low", 0, 99, (S, t, v) => {
  // One hand on a knee, the other hanging.
  const c = crouch(S, t, v);
  c[TILT] = 0.08; c[STAG] = 0.15;
  onKnee(S, 0, 0.75); level(hand(S, 1, ARM, 0.02, -0.88, 0.15 + 0.04 * sin(t * 1.5 + v.ph), 0.5, 0, -1, LOOSE), 1);
});
def("huddleClasp", "low", 0, 99, (S, t, v) => {
  // Elbows on the thighs, hands together between the knees.
  const c = crouch(S, t, v, 0.04);
  c[WIDE] += 0.04; c[KNEES] = 0.55; c[ROUND] = 0.2;
  for (let i = 0; i < 2; i++) palm(hand(S, i, KNEE, -0.55, 0.85, 0.42, 1, 0.2, -0.1, 0.5), -0.7, -0.6, 0.4, -0.8, 0, -0.5);
});
def("huddleMid", "mid", 0, 99, (S, t, v) => {
  // Half bent, hands high on the thighs.
  const c = upright(S, t, v, 0.38);
  c[DROP] += 0.05; c[FORE] = -0.06; c[HPITCH] -= 0.14; c[WIDE] += 0.03; c[KNEES] = 0.25;
  onKnee(S, 0, 0.55); onKnee(S, 1, 0.5 + 0.1 * v.d);
});
def("huddleTall", "calm", 0, 99, (S, t, v) => { upright(S, t, v, 0.14); onHip(S, 0, v); onHip(S, 1, v); });
def("huddleFold", "fold", 0, 99, (S, t, v) => { const c = upright(S, t, v, 0.1); c[HUNCH] = 0.1; fold(S); });
def("huddleCollar", "collar", 0, 99, (S, t, v) => {
  const c = upright(S, t, v, 0.12); c[HUNCH] = 0.05;
  collar(S, 0, v); if (v.d < 0.6) collar(S, 1, v); else onHip(S, 1, v);
});
def("huddleLoose", "loose", 0, 99, (S, t, v) => {
  const c = upright(S, t, v, 0.16); c[SHIFT] += 0.03; c[TILT] -= 0.04;
  if (v.d < 0.5) onHip(S, 0, v); else hang(S, 0, v, t);
  hang(S, 1, v, t);
});
def("huddleCall", "calm", 0, 99, (S, t, v) => {
  // The quarterback giving the call.
  const c = S.c, g = beat(t, 1.3), talk = ramp(-0.2, 0.4, sin(t * 0.8 + v.ph));
  c[DROP] = 0.08; c[LEAN] = 0.3; c[ROUND] = 0.08; c[WIDE] = 0.22; c[KNEES] = 0.25;
  c[HYAW] = 0.45 * sin(t * 0.9 + v.ph); c[HPITCH] = 0.05 + 0.08 * g * talk; c[GAZE] = 0.3;
  const a = toward(onKnee(S, 0, 0.6), talk, CHEST, 0.5 + 0.4 * sin(t * 1.7), -0.45 + 0.2 * g, 0.5);
  // On the knee at rest, turned up to talk.
  palm(a, lerp(-0.35, -0.5, talk), lerp(-0.8, 0.1, talk), lerp(0.45, 0.85, talk), lerp(-0.1, -0.8, talk), lerp(-0.5, 0.5, talk), lerp(-0.85, -0.4, talk), 1 - 0.15 * talk);
  onKnee(S, 1, 0.6);
});
def("breakClap", "clap", 1, 0.5, (S, t, v) => {
  // "Break!": one clap together, rising out of the crouch.
  const c = S.c, hit = ramp(0.03, 0.13, t), off = ramp(0.2, 0.42, t);
  c[DROP] = 0.07; c[LEAN] = 0.18; c[HPITCH] = 0.18 * hit * (1 - off); c[WIDE] = 0.22; c[GAZE] = 0.6;
  for (let i = 0; i < 2; i++) weightOf(palm(hand(S, i, CHEST, lerp(1.15, 0.12, hit) + 0.5 * off, -0.35 + 0.1 * v.a, 0.5, 0.8, -0.7, -0.2, OPEN), -0.25, 0.6, 0.75, -1, 0, -0.2), 1 - off);
});
def("jog", "calm", 1, 9, (S, t, v) => {
  const c = S.c;
  c[LEAN] = 0.05 + 0.06 * v.a; c[HYAW] = 0.12 * drift(t, v.ph); c[GAZE] = 0.8;
  free(S, 0); free(S, 1);
});
def("atSpot", "calm", 0, 9, (S, t, v) => {
  // Arrived at his spot, sizing up the defense.
  const c = easy(S, t, v, 0.5);
  c[DROP] = 0.05 + 0.06 * v.a; c[LEAN] = 0.1 + 0.15 * v.b; c[WIDE] = 0.23 + v.girth * 0.3; c[KNEES] = 0.25;
  c[HYAW] = 0.35 * sin(t * 2.4 + v.ph); c[HPITCH] = 0.02; c[GAZE] = 0.5;
  if (v.c < 0.3) { onHip(S, 0, v); onHip(S, 1, v); }
  else if (v.c < 0.55) { c[DROP] = 0.12; c[LEAN] = 0.45; c[FORE] = -0.05; c[HPITCH] = -0.18; onKnee(S, 0, 0.6); onKnee(S, 1, 0.6); }
  else if (v.c < 0.75) { collar(S, 0, v); hang(S, 1, v, t, 0.04); }
  else { hang(S, 0, v, t, 0.06); hang(S, 1, v, t, 0.06); }
});
def("readyUp", "calm", 0, 9, (S, t, v) => {
  // The huddle has broken: on his toes, watching them come.
  const c = S.c, b = beat(t, 1.6 + 0.5 * v.a, v.ph);
  c[DROP] = 0.08 + 0.06 * v.a + 0.015 * b; c[LEAN] = 0.18 + 0.14 * v.b; c[WIDE] = 0.26 + v.girth * 0.3; c[STAG] = (v.c - 0.5) * 0.25; c[KNEES] = 0.3;
  c[HPITCH] = -0.06; c[SHIFT] = 0.02 * sin(t * 3 + v.ph);
  if (v.d < 0.3) { onKnee(S, 0, 0.6); onKnee(S, 1, 0.6); c[LEAN] += 0.15; c[HPITCH] -= 0.08; }
  else if (v.d < 0.5) { onHip(S, 0, v); onHip(S, 1, v); }
  else for (let i = 0; i < 2; i++) hand(S, i, ARM, 0.25 + v.girth, -0.72, 0.28, 0.6, -0.3, -0.8, 0.4);
});

for (const n of ["watch", "watchHips", "watchOne", "follow", "cheerOn", "hips", "oneHip", "walkHips", "trudge", "sulk", "skyward", "collar", "mask", "clap", "nod", "thighs"]) MOVES[n].easy = true;

function nodAt(t, v) {
  const per = 3 + 3 * v.c, u = (t + v.ph * 3) % per;
  return u < 0.9 ? beat(u, 2.2) : 0;
}
function glance(t, v) {
  const per = 5 + 4 * v.b, u = (t + v.ph * 5) % per;
  return (v.a < 0.5 ? 0.6 : -0.6) * ramp(0, 0.35, u) * (1 - ramp(1.1, 1.5, u));
}
