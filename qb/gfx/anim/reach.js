// A defender going up for a pass that comes down near him. He turns to
// where the ball comes from and gets both hands to where he will meet it.
// If he takes it, he holds it there briefly and secures it in both hands
// on the way down into the carry.
import { ballHeightAt } from "../../js/sim/ball.js";
import { isFlip, playLead } from "../../js/gameday/motion.js";
import { clamp, wrap, smooth, damp, qnlerp } from "./locomotion/math.js";
import { P, Q, fkOf, setQ, toLocal } from "./skeleton.js";
import { createGrip, stepGrip, hold } from "./grip.js";
import { yawOf } from "./twist.js";
import { add, sub, mad, mix, len, norm, qv, qi, qm, qa, qs, UP, LEFT } from "./vec.js";

const OPEN = 0.65, RISE = 0.4, SET = 0.05; // seconds before the ball arrives
const NEAR = 1.5; // yards he expects to be from where it comes down
const MOST_TWIST = 0.8, MOST_TURN = 1.0; // radians
const KEEP = 0.1, DOWN = 0.33; // seconds after he takes it
const ELBOWS = [norm([0.65, -0.75, 0.1]), norm([-0.65, -0.75, 0.1])];
const STAYS = new Set(["celebrate", "clap", "pump"]);
const ARMS = [8, 9, 10, 11, 16, 18, 19, 20, 21, 26];
const HIGH = 0.1; // height added to a ball met above the shoulders

// up, open, chest: progress (0..1) of the hands, of his turn to the ball
// and of his chest's. took: seconds since he took it, or -1. rel: where
// he meets it, from between his shoulders in his chest's level frame.
// turned: radians his whole body stands turned from the game's facing.
const IDLE = { up: 0, open: 0, chest: 0, w: 0, on: false, took: -1, kept: false, turn: 0, twist: 0, turned: 0, side: 0, seen: null, spot: null, rel: null };
export function createReach() {
  const grip = createGrip();
  stepGrip(grip, "hands", 1, 1, 0, true);
  return { grip, size: 0.3, keep: new Float32Array(ARMS.length * 4), half: new Float32Array(ARMS.length * 4), as: { x: 0, y: 0, face: 0, k: 1 }, ...IDLE };
}

function flight(b, s) {
  s = clamp(s, 0, b.T);
  const k = s / b.T;
  return [b.from.x + (b.target.x - b.from.x) * k, b.from.y + (b.target.y - b.from.y) * k, ballHeightAt(b, s)];
}
const toward = (v, goal, rise, fall) => clamp(goal, v - fall, v + rise);
const midOf = (fk) => mix(P(fk, 8), P(fk, 18), 0.5);
const levelOf = (fk) => qa(UP, yawOf(Q(fk, 4)));
// The hands tip back as they go up.
const holdOf = (level, rel) => qm(level, qa(LEFT, -0.5 * smooth(-0.15, 0.45, rel[1])));

// Steps the reach before he is animated. Turns him and his chest, and once
// he has the ball keeps both hands on it. `size`: drawn ball length in
// rig units.
export function stepReach(R, m, f, size, dt, cut) {
  const s = f.play, b = s.ball, I = m.intent, p = m.it.p;
  const idle = !R.seen && !R.up && !R.open && !R.chest && R.took < 0 && !R.side;
  if (!cut && idle && (b.state !== "air" || !s.throwInfo)) return;
  const thrown = !!s.throwInfo && b.T > 0 && !!b.from && !!b.target && Number.isFinite(b.vz0) && !isFlip(s);
  if (cut || (!thrown && !idle)) Object.assign(R, IDLE);
  if (!thrown) return;
  const air = b.state === "air";
  R.size = size;
  let up = 0, open = 0, chest = 0;
  if (air) {
    const now = s.t - b.releaseT + playLead(f.ctx), left = Math.max(0, b.T - now);
    R.took = -1; R.kept = false;
    R.seen = flight(b, now);
    // Braking for the spot, he covers less ground than his speed says.
    const x = I.x + I.vx * left * 0.6, y = I.y + I.vy * left * 0.6;
    const dx = b.target.x - x, dy = b.target.y - y, far = Math.hypot(dx, dy);
    // Too late to start this close to the end of the flight.
    R.on = !I.why && left < OPEN && (R.on ? far < NEAR + 0.6 : far < NEAR && (left > 0.18)) && !b.throwaway && !s.throwInfo.throwaway && !(p.rush && p.rush.phase !== "dropped");
    if (R.on) {
      R.spot = flight(b, b.T - 0.012); // a frame short, where it is last drawn in flight
      up = clamp((RISE - left) / (RISE - SET), 0, 1);
      open = chest = clamp((OPEN - left) / (OPEN - 0.15), 0, 1);
      const src = Math.atan2(b.from.y - y, b.from.x - x);
      let off = wrap(src + wrap(Math.atan2(dy, dx) - src) * 0.65 * smooth(0.25, 0.7, far) - I.face);
      // Over the same shoulder all the way.
      R.side ||= Math.sign(Math.abs(I.chest) > 0.1 ? I.chest : off) || 1;
      if (off * R.side < -2.2) off += R.side * 2 * Math.PI;
      // At a full run his legs stay nearer his line.
      const most = MOST_TURN * (1 - 0.6 * smooth(6, 9, I.speed)), turn = clamp(off * 0.5, -most, most);
      const twist = clamp(off - turn, -MOST_TWIST, MOST_TWIST);
      const k = R.open > 0 && !cut ? damp(0.06, dt) : 1;
      R.turn += (turn - R.turn) * k; R.twist += (twist - R.twist) * k;
    }
  } else {
    if (idle) return;
    if (R.seen && I.ball.held && !I.down) {
      R.kept = R.open > 0;
      // Picked off on the way, before his hands got there: the ball goes
      // into the carry as it would without a reach.
      if (R.on && R.rel && R.up > 0.6 && len(sub(R.seen, R.spot)) < 1.2) R.took = 0;
    } else if (R.took >= 0) R.took = I.ball.held && !I.down && R.took < 1 ? R.took + dt : -1;
    R.seen = null; R.on = false;
    // If the play ends there he stays turned the way he took it.
    R.kept = R.kept && s.phase === "dead" && I.ball.held && !I.down && I.speed < 2.5 && (I.legs || STAYS.has(I.kind));
    if (R.took >= 0) {
      // The arms underneath come down as the left hand lets go.
      if (R.took < 0.14) { up = 1; chest = R.chest; }
      if (R.took < 0.2) open = R.open;
    }
    if (R.kept) open = R.open;
  }
  if (cut) { R.up = up; R.open = open; R.chest = chest; }
  else {
    R.up = toward(R.up, up, dt / 0.22, dt / (R.took >= 0 ? 0.24 : I.why ? 0.22 : 0.32));
    R.open = toward(R.open, open, dt / 0.3, dt / 0.6);
    R.chest = toward(R.chest, chest, dt / 0.3, dt / (I.why ? 0.25 : 0.4));
  }
  R.w = smooth(0, 1, R.up);
  if (!R.up && !R.on && !(R.took >= 0 && R.took < DOWN)) R.rel = null;
  if (!R.open && !R.chest && !R.on) R.turn = R.twist = R.side = 0;
  // These hands stand in for the game's one raised arm.
  if (I.over === "right" && (R.on || R.up)) I.over = "";
  R.turned = R.turn * smooth(0, 1, R.open);
  if (R.turned) I.face = wrap(I.face + R.turned);
  const c = smooth(0, 1, R.chest);
  if (c > 0) { I.chest += (R.twist - I.chest) * c; I.look -= I.look * 0.5 * c; }
  if (R.took >= 0 && R.took < DOWN && I.ball.on) {
    if (R.took < 0.2) I.ball.style = "hands";
    I.ball.both = 1 - smooth(0.18, 0.3, R.took);
  }
}

// The frame the source figure is built in, so that it turns with him.
export function sourceFrame(m) {
  const R = m.reach;
  if (!R || !R.turned || m.intent.eyes) return m.frame;
  Object.assign(R.as, m.frame);
  R.as.face = wrap(m.frame.face - R.turned);
  return R.as;
}

// The nearest spot to `t` both hands reach clear of helmet and chest.
function fit(sk, t) {
  const A = sk.sides[0].arm, L = (A.lu + A.ll) * 0.97, h = sk.shoulder[0] * 0.6;
  const y = clamp(t[1] + HIGH * smooth(-0.05, 0.15, t[1]), -0.4, 0.52);
  const x = clamp(t[0], -0.42, 0.42);
  // In front of the facemask, or beside it when the ball is off to a side.
  const front = 0.36 - 0.14 * Math.max(smooth(0.36, 0.54, y), smooth(0.1, 0.4, Math.abs(x))) - 0.06 * (1 - smooth(-0.2, 0, y));
  let c = [x, y, Math.max(t[2], front)];
  for (let i = 0; i < 3; i++) for (const sg of [1, -1]) {
    const S = [h * sg, 0, 0], d = sub(c, S), n = len(d);
    if (n > L) c = mad(S, d, L / n);
  }
  return c;
}

const stash = (A, q) => ARMS.forEach((b, i) => A.set(q.subarray(b * 4, b * 4 + 4), i * 4));

// Lays the reach over the underlying pose.
export function applyReach(R, m, dt) {
  const { sk, base, fk } = m, w = R.w, mid = midOf(fk), level = levelOf(fk);
  if (R.on) {
    const goal = fit(sk, qv(qi(level), sub(toLocal(m.frame, R.spot), mid)));
    R.rel = R.rel && !m.cut ? mix(R.rel, goal, damp(0.04, dt)) : goal;
  }
  // Chin up to a high ball.
  const tip = 0.3 * smooth(0, 0.45, R.rel[1]) * w;
  if (tip > 1e-3) setQ(sk, base, fk, 6, qm(qa(qv(level, LEFT), -tip), Q(fk, 6)));
  const poles = [qv(level, ELBOWS[0]), qv(level, ELBOWS[1])];
  if (w < 1) {
    // Up by way of the chest: turning an arm straight from low behind
    // him to high in front can flip halfway.
    stash(R.keep, base.q);
    hold(sk, base, fk, R.grip, add(mid, qv(level, [R.rel[0] * 0.5, Math.min(R.rel[1], -0.22), 0.36])), R.size, level, poles);
    stash(R.half, base.q);
  }
  hold(sk, base, fk, R.grip, add(mid, qv(level, R.rel)), R.size, holdOf(level, R.rel), poles);
  if (w < 1) ARMS.forEach((b, i) => {
    const j = b * 4, o = i * 4;
    qnlerp(R.keep, o, R.keep, o, R.half, o, w);
    qnlerp(R.half, o, R.half, o, base.q, j, w);
    qnlerp(base.q, j, R.keep, o, R.half, o, w);
  });
  fkOf(sk, base, fk);
}

// After a pick: where the ball is between where he took it and `c`, its
// place in the carry, with the frame and elbows that go with it. Null
// once it is down.
export function bringDown(R, fk, c, q, elbows) {
  if (!R || !R.rel || R.took < 0 || R.took >= DOWN) return null;
  const k = 1 - smooth(KEEP, DOWN, R.took), level = levelOf(fk);
  // Out round the front of the facemask on the way.
  const bow = qv(level, [0, 0, 0.08 * Math.sin(Math.PI * k)]);
  return {
    c: add(mix(c, add(midOf(fk), qv(level, R.rel)), k), bow), q: qs(q, holdOf(level, R.rel), k),
    elbows: elbows.map((e, i) => mix(norm(e), qv(level, ELBOWS[i]), k)),
  };
}
