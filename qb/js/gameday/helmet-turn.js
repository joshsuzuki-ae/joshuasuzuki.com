// The hands and ball seen from the quarterback's helmet while his head
// turns through a play-action fake (fp/js/camera/head-turn.js). The ball
// is offered toward where the back goes by, on the side the turn names,
// and comes back in after. helmet-hold.js lays this over its carry, and
// ball.js draws a snap or a throw bent round with the head. Nothing here
// runs on a snap until a turn has been told. Only the back and the
// quarterback are read.
import { clamp, smooth, turn, pose as poseOf, sub, mix } from "../../gfx/football/flight.js";
import { fakeSide } from "./laid-lane.js";

const TAU = Math.PI * 2;
const wrap = (a) => a - TAU * Math.round(a / TAU);
const span = (v, a, b) => smooth((v - a) / (b - a));
const lerp = (a, b, k) => a + (b - a) * k;
const num = (v) => (Number.isFinite(v) ? v : 0);
const UP = [0, 0, 1];

export const OFFER = {
  out: 0.32, // seconds to reach the ball out
  back: 0.36, // to bring it back
  quit: 0.3, // to bring it back when the turn is cut short
  take: 0.3, // to take over from the plain fake
  across: 3, // fastest the offer crosses the picture, half reaches a second
  drag: 0.03, // most the hands trail a fast turn, in half widths
  room: 1.5, // yards beside him the back is taken to pass
  seen: 1.75, // radians off the view inside which the offer follows him
  // [left, middle, right] across the picture, then up and depth.
  wide: { x: [-0.22, 0.08, 0.4], y: -0.74, d: 0.62 },
  tall: { x: [0.2, 0.32, 0.46], y: -0.6, d: 0.6 },
};

// The heading the body under his helmet faces: the camera's without the
// turn drawn on it.
export function unturned(yaw, told) {
  return told && Number.isFinite(told.yaw) ? wrap(yaw - told.yaw) : yaw;
}

const backOf = (s) => (s.byRole && s.byRole.rb) || (s.offense || []).find((p) => p.pos === "RB") || null;
export const headingOf = (v) => Math.atan2(v.r[0], -v.r[1]);

// When the offer begins, and the soonest and latest it ends.
export function offerTimes(fake, kind, T, under) {
  if (under) {
    const quick = kind === "quick";
    const from = clamp(fake - 0.45, T + 0.16, T + 0.45);
    const soon = Math.max(fake + (quick ? 0.12 : 0.18), from + 0.42);
    return { from, soon, late: soon + (quick ? 0.08 : 0.22) };
  }
  const from = T + 0.06;
  const soon = Math.max(fake - 0.05, from + 0.4);
  return { from, soon, late: soon };
}

// The side, in x, the back goes by on.
export function offerSide(s, told) {
  if (told && told.side) return -Math.sign(told.side);
  const laid = fakeSide(s);
  if (laid) return laid;
  const rb = backOf(s);
  const home = rb ? (rb.home || rb).x - (s.qbStart || s.qb).x : 0;
  return Math.sign(Math.abs(home) > 0.5 ? home : s.bootSide ? -s.bootSide : s.dir || 1) || 1;
}

// One snap's worth. `plain` is how much of the plain fake shows now.
export function createOffer(s, told, T, under, plain, t = 0) {
  const fake = num(told.fake) || (s.drop && s.drop.fake) || 0.75;
  const when = offerTimes(fake, told.kind, T, under);
  // Told late, there is still time for a short one.
  if (t > when.from && t < fake + 0.3) {
    when.soon = Math.max(when.soon, t + 0.3);
    when.late = Math.max(when.late, when.soon);
  }
  return {
    ...when, under, sx: offerSide(s, told),
    own: plain > 0 ? 0 : 1, u: 0, k: 0, dip: 0, was: false, done: false, cut: "",
    yaw: 0, head: Math.PI / 2, speed: 0, live: true, most: 0,
    x: 0, xv: 0, hand: 0, drag: 0, near: 0, ride: 0, shot: null, met: 0,
  };
}

// What a throw keeps of it.
export const keepOffer = (O) => ({ ...O, shot: null });

// Where the ball is offered, from the eye, in the world: toward the back
// on the side he passes, until he is well past.
export function aimOf(O, s, at, lead = 0) {
  const rb = backOf(s);
  if (!rb) return { x: O.sx * OFFER.room, y: O.under ? -1 : 0.8, dy: 0, far: 9, closing: 0, none: true };
  const dx = rb.x + num(rb.vx) * lead - at[0], dy = rb.y + num(rb.vy) * lead - at[1];
  const l = dx * O.sx, far = Math.hypot(dx, dy), closing = num(rb.vy) - num(s.qb.vy);
  if (O.under) {
    const y = dy < -1 ? -1 + Math.max(-1.6, (dy + 1) * 0.45) : Math.min(dy, 2);
    return { x: O.sx * Math.max(l, OFFER.room), y, dy, far, closing, none: false };
  }
  return { x: O.sx * Math.max(l, 1.1), y: clamp(dy, -1.2, 2.4), dy, far, closing, none: false };
}

// How far across the picture (-1 left .. 1 right) an offer lies that is
// `rel` radians right of the heading.
export const acrossFor = (rel) => clamp(Math.tanh(rel / 0.55) / Math.tanh(1.6), -1, 1);

// Once a frame. told: frame.headTurn or undefined. v: the lens view.
// how: { winding, running, left, thrown }.
export function stepOffer(O, s, told, v, t, dt, lead, how) {
  O.live = !!told;
  O.yaw = told ? num(told.yaw) : 0;
  O.speed = told ? clamp(num(told.speed), -20, 20) : 0;
  if (told && told.cut) O.cut = told.cut;
  O.most = Math.max(O.most, Math.abs(O.yaw));
  const step = clamp(dt, 0, 0.1);
  // A windup or a tuck sets off from where the ball is.
  const held = !!(how.winding || how.running);
  if (!held) O.own = Math.min(1, O.own + step / OFFER.take);
  const head = (O.head = headingOf(v));
  if (how.thrown) return O;

  const A = aimOf(O, s, v.at, lead);
  const bearing = Math.atan2(A.y, A.x);
  const rel = wrap(head + clamp(O.speed * 0.05, -0.4, 0.4) - bearing);
  const off = Math.abs(rel);

  if (!O.done) {
    if (O.cut || how.left || held) O.done = true;
    else if (t >= O.late) O.done = true;
    else if (t >= O.soon) {
      // A moment longer for a back about to arrive.
      const eta = A.dy < 0 && A.closing > 1 ? (-A.dy - 0.6) / A.closing : 0;
      if (!(O.live && eta > 0 && t + eta < O.late + 0.15)) O.done = true;
    }
  }
  if (held) { O.xv = 0; return O; }

  const want = !O.done && t >= O.from;
  const rate = 1 / (want ? OFFER.out : O.cut || how.left ? OFFER.quit : OFFER.back);
  O.u = clamp(O.u + (want ? 1 : -1) * rate * step);
  O.k = smooth(O.u);
  if (O.u > 0.3) O.was = true;
  if (O.done && O.was && O.u < 0.6) O.dip = Math.min(1, O.dip + step / 0.45);

  if (!O.done) {
    if (O.u <= rate * step + 1e-9 || !O.hand) {
      // Behind him, the side he passes on as the body has it, unless the
      // head is coming round onto him the other way. (From the gun he has
      // just gone by, so the nearer way round.)
      const soon = wrap(head + clamp(O.speed * 0.2, -1.2, 1.2) - bearing);
      const goal = off < OFFER.seen ? acrossFor(rel) : Math.abs(soon) < OFFER.seen ? Math.sign(soon) : !O.under && off < 2.7 ? Math.sign(rel) : O.sx;
      O.hand = Math.sign(goal) || O.sx;
      O.x = goal;
      O.xv = 0;
    } else {
      let goal = O.hand;
      if (off < OFFER.seen || (Math.sign(rel) === O.hand && off < 2.4)) {
        goal = acrossFor(rel);
        if (Math.abs(goal) > 0.4) O.hand = Math.sign(goal);
      }
      const n = Math.max(1, Math.ceil(step * 120 - 1e-6)), h = step / n;
      for (let i = 0; i < n; i++) {
        const d = goal - O.x;
        const w = Math.sign(d) * Math.min(OFFER.across, Math.sqrt(24 * Math.abs(d)), Math.abs(d) * 9);
        O.xv += clamp(w - O.xv, -20 * h, 20 * h);
        O.x = clamp(O.x + O.xv * h, -1, 1);
      }
    }
  } else {
    O.xv *= Math.exp(-step * 20);
    O.x = clamp(O.x + O.xv * step, -1, 1);
  }
  const near = A.none ? 0.5 : 1 - span(A.far, 1.8, 5);
  O.near += (near - O.near) * (O.u > 0 ? 1 - Math.exp(-step * 6) : 1);
  if (O.u > 0 && !O.done) O.ride = Math.min(1, O.ride + step / Math.max(0.3, O.soon - O.from));
  // The hands trail a fast turn a little: turning left, they sit right.
  const drag = OFFER.drag * Math.tanh(O.speed / 8);
  O.drag += (drag - O.drag) * (1 - Math.exp(-step * 12));
  if (!drag && Math.abs(O.drag) < 1e-5) O.drag = 0;
  return O;
}

// His speed across the view he would have without the turn.
export function acrossStill(O, v, vx, vy) {
  const h = headingOf(v) - O.yaw;
  return vx * Math.sin(h) - vy * Math.cos(h);
}

const across = (X, x) => (x < 0 ? lerp(X[1], X[0], -x) : lerp(X[1], X[2], x));
const OFFERED = poseOf([0.05, 0.7, -0.7], [0.78, 0.8, 0.56]);

// The offered ball, in the grip of the plain fake `base`.
export function offerPose(O, base) {
  const x = O.x, ride = smooth(O.ride);
  const push = 0.03 * O.near + 0.015 * ride;
  const W = OFFER.wide, N = OFFER.tall;
  const a = -0.1 * x;
  return {
    at: [across(W.x, x), W.y + 0.03 * O.near, W.d + push],
    tall: [across(N.x, x), N.y, N.d + push * 0.5],
    nose: turn(OFFERED.nose, UP, a), lace: turn(OFFERED.lace, UP, a),
    R: { ...base.R, tilt: 3, elbow: [0.47, -0.1, -1] },
    L: { ...base.L, tilt: -20, elbow: [-0.8, -0.1, -1] },
  };
}

// The carry `p` with the offer over it, in place of the plain fake `old`.
export function offerOver(O, p, old, base, mixPose, shifted) {
  let q = O.k > 0 ? mixPose(p, offerPose(O, base), O.k) : p;
  // Back in to the belly before it comes up.
  if (O.dip > 0 && O.dip < 1) {
    const d = Math.sin(Math.PI * O.dip) ** 2;
    q = shifted(q, 0, -0.035 * d, -0.03 * d);
  }
  if (O.drag) q = shifted(q, O.drag, 0);
  return O.own < 1 ? mixPose(old, q, smooth(O.own)) : q;
}

// How far the shoulders go with an offered ball at `c`, from where the
// carry has it at `c0`.
export function shouldersWith(O, c, c0, w = 1) {
  const k = O.k * smooth(O.own) * w;
  if (k <= 0) return null;
  return [(c[0] - c0[0]) * 0.8 * k, Math.max(0, c[1] - c0[1]) * 1.5 * k, Math.max(0, c[2] - c0[2]) * 0.4 * k];
}

// How far the offered ball is from where a windup usually starts, 0..1.
export const farOff = (O) => O.k * smooth(O.own) * clamp((0.9 - O.x) / 1.4);

// The pace of a windup that starts from an offered ball, w along it.
export const windPace = (O, w) => (w < 0.5 ? 1 / (1 + 1.3 * farOff(O)) : 1);

// Thrown at once out of the offer, the swing sets off from nearer the
// carry and the ball goes straight across to where it is let go.
export const swingFrom = (p, carry, far) => ({ ...p, at: mix(p.at, carry.at, 0.85 * far), tall: mix(p.tall, carry.tall, 0.85 * far) });

// ------------------------------------------------------------- the ball

// What ball.js needs of it for this frame. eye: where the hands are
// seen from.
export function ballTurn(O, eye) {
  if (O.shot) O.shot.yaw = O.yaw;
  return {
    snap: (at, to, k) => snapRound(O, at, to, eye, k),
    path: (path, lag, rel) => throwRound(O, path, lag, eye, rel),
  };
}

// A shotgun snap that arrives while the head turns comes round into the
// hands from in front of them. `at` is where it would be, `to` the hands.
export function snapRound(O, at, to, eye, k) {
  const d = sub(at, eye), e = sub(to, eye);
  const far = Math.hypot(d[0], d[1]), near = Math.hypot(e[0], e[1]);
  const a0 = Math.atan2(d[1], d[0]), a1 = Math.atan2(e[1], e[0]);
  const w = span(O.most, 0.04, 0.4) * span(k, 0.1, 0.85);
  if (w <= 0) return null;
  // The same way round once begun.
  let by = wrap(a1 - a0);
  if (O.met && Math.abs(by) > 1.6 && by * O.met < 0) by += TAU * O.met;
  if (Math.abs(by) > 0.15) O.met = Math.sign(by);
  by *= w;
  const a = a0 + by, r = lerp(far, Math.max(near, far), w);
  return { at: [eye[0] + Math.cos(a) * r, eye[1] + Math.sin(a) * r, at[2]], pose: (p) => ({ nose: turn(p.nose, UP, by), lace: turn(p.lace, UP, by) }) };
}

// A throw let go while the head is still coming home leaves from the hand
// and crosses the view straight onto its true line as the head comes round.
export function throwRound(O, path, lag, eye, rel) {
  O.shot = null;
  const full = span(Math.abs(O.yaw), 0.05, 0.5);
  if (full <= 0) return path;
  const left = Math.max(1e-3, path.T - lag);
  const over = Math.min(0.4, left * 0.75), melt = Math.max(over, left * 0.6);
  const S = (O.shot = { yaw: O.yaw });
  const ex = eye[0], ey = eye[1], home = O.head - O.yaw;
  // The hand's place carried back to where it is without the turn.
  const c0 = Math.cos(-O.yaw), s0 = Math.sin(-O.yaw);
  const rx = rel[0] - ex, ry = rel[1] - ey, start = path.at(lag);
  const fx = (ex + rx * c0 - ry * s0 - start[0]) * full, fy = (ey + rx * s0 + ry * c0 - start[1]) * full;
  const from = wrap(Math.atan2(ry, rx) - O.head);
  const flown = (t) => clamp(t - lag, 0, left);
  const place = (t) => {
    const p = path.at(t), f = flown(t);
    const m = (1 - Math.min(1, f / melt)) ** 2;
    return [p[0] + fx * m - ex, p[1] + fy * m - ey, p[2]];
  };
  // Which way round the line lies, settled once.
  const mid = place(lag + over), aim = wrap(Math.atan2(mid[1], mid[0]) - home);
  const bend = (f, x, y) => {
    const u = clamp(f / over), e = u * u * u * (u * (u * 6 - 15) + 10);
    const line = aim + wrap(Math.atan2(y, x) - home - aim), to = line - S.yaw;
    // Toward where the line will be once the head is home, then onto it.
    const g = Math.min(1, u * 1.25), way = lerp(from, line, g * g * (3 - 2 * g));
    return (way - to) * (1 - e * e) * full;
  };
  return {
    ...path,
    at(t) {
      const f = flown(t);
      if (f >= melt) return path.at(t);
      const [x, y, z] = place(t), a = bend(f, x, y), c = Math.cos(a), s = Math.sin(a);
      return [ex + x * c - y * s, ey + x * s + y * c, z];
    },
    vel(t) {
      const v = path.vel(t), f = flown(t);
      if (f >= over) return v;
      const [x, y] = place(t);
      return turn(v, UP, bend(f, x, y));
    },
  };
}
