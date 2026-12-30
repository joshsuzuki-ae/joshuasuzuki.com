// One man's share of this layer: what he is doing, how far in he is and
// which way he has turned.
import { clamp, ease, dice, wrap, TAU, q4, getG, yawOf } from "./kin.js";
import { createBody, resetBody, createShape, resetShape, poseBody, carryBall, ballHand } from "./poser.js";
import { BALL_MOVES } from "./cast.js";

const S = createShape();
const Q = q4();

export function actorOf(m) {
  if (m.react) return m.react;
  const ch = m.sk.chest;
  return (m.react = {
    B: createBody(), v: { a: 0, b: 0, c: 0, d: 0, ph: 0, girth: clamp(ch.half / m.sk.torso - 0.41, 0, 0.14) },
    mode: "", scene: null, part: null, seed: 1, n: 0,
    move: null, t: 0, dur: 0, rate: 1, flip: 1, turns: 0, resting: false, on: false,
    w: 0, stand: 0, still: true, stillFor: 0, goFor: 0, held: 0, free: 0, wait: 0,
    ball: false, ballW: 0, late: false, posed: false, snap: false,
    face: 0, goal: 0, turnV: 0, steer: false, back: 0, game: 0,
    look: 0, lookW: 0, down: 0, aim: 0, aimUp: 0, crowd: 0, arms: 1,
    // Huddle and live play.
    h: null, idle: 0, holds: false, hand: null, sp: 0, was: 0, pace: 0, rose: false, turned: false, walked: false,
  });
}

export function clearActor(A) {
  resetBody(A.B);
  A.mode = ""; A.scene = A.part = A.move = null; A.on = A.resting = A.posed = A.snap = A.steer = A.late = A.ball = false;
  A.w = A.stand = A.stillFor = A.goFor = A.held = A.free = A.wait = A.ballW = A.turnV = A.back = A.lookW = A.down = A.idle = A.t = 0;
  A.n = 0; A.turns = 0; A.holds = A.rose = A.turned = A.walked = false; A.sp = A.was = A.pace = 0; A.arms = 1; A.h = null; A.still = true;
  A.B.keepFeet = false; A.B.amp = 1; A.B.freeArm[0] = A.B.freeArm[1] = 1;
}

export const roll = (A, k) => dice(A.seed, k);

// Which way his hips face in the world.
export function hipsOf(m, fk = m.fk) { return m.frame.face + yawOf(getG(Q, fk, 1)); }

// Takes up a move. `flip` 1 leads with the left hand.
export function begin(A, mv, flip = 0, blend = 0.35, t = 0) {
  const k = 100 + A.n++ * 7, v = A.v;
  v.a = roll(A, k); v.b = roll(A, k + 1); v.c = roll(A, k + 2); v.d = roll(A, k + 3); v.ph = roll(A, k + 4) * TAU;
  A.rate = 0.9 + 0.22 * roll(A, k + 5);
  A.dur = mv.dur * (0.8 + 0.45 * roll(A, k + 6));
  if (A.move && A.B.live) { A.B.jump = true; A.B.blend = blend; A.B.held.jump = A.B.held.live; }
  A.move = mv; A.t = t;
  A.flip = A.ball ? (BALL_MOVES.has(mv.name) ? -1 : 1) : flip || (roll(A, k + 50) < 0.5 ? 1 : -1);
}

// Turns his heading toward `goal` as a body turns.
export function steerTo(A, goal, dt, rate = 5, acc = 30) {
  const e = wrap(goal - A.face), want = clamp(e * 6, -rate, rate);
  A.turnV += clamp(want - A.turnV, -acc * dt, acc * dt);
  A.face = wrap(A.face + A.turnV * dt);
  return A.face;
}

export const toward = (v, to, up, down, dt) => (to > v ? Math.min(to, v + dt / up) : Math.max(to, v - dt / down));

// Lays his move over a pose.
export function draw(A, m, pose, dt) {
  const B = A.B;
  if (!A.move || A.w <= 0.001) { if (B.live) { B.w = 0; poseBody(B, S, m.sk, pose, m.fk, m.frame, dt, false); } A.posed = false; return; }
  resetShape(S); S.flip = A.flip;
  A.move.fn(S, A.t * A.rate, A.v);
  B.w = ease(A.w); B.stand = A.stand; B.face = A.face;
  B.look = A.look; B.lookW = A.lookW; B.lookDown = A.down; B.aim = A.aim; B.aimUp = A.aimUp;
  B.freeArm[0] = A.arms; B.freeArm[1] = A.ball ? 0 : A.arms;
  poseBody(B, S, m.sk, pose, m.fk, m.frame, dt, A.snap);
  A.holds = A.ball && S.ball > 0;
  if (A.holds) (A.hand ||= new Float64Array(ballHand.a[0].length)).set(S.a[0]);
  A.posed = true;
}

// After the hold: the arm with the ball.
export function drawBall(A, m, dt, size, free) {
  const want = A.posed && A.holds && m.grip.on > 0.5 ? free : 0;
  A.ballW = A.snap ? want : toward(A.ballW, want, 0.3, 0.3, dt);
  if (A.ballW <= 0.001) { if (A.B.held.live) carryBall(A.B, m.sk, m.pose, m.fk, m.frame, dt, 0, size, false); return; }
  if (m.grip.on <= 0) { A.ballW = 0; carryBall(A.B, m.sk, m.pose, m.fk, m.frame, dt, 0, size, false); return; }
  if (!A.hand) { A.ballW = 0; return; }
  ballHand.a[0].set(A.hand);
  carryBall(A.B, m.sk, m.pose, m.fk, m.frame, dt, ease(A.ballW) * A.B.w, size, A.snap);
}
