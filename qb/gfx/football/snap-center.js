// The snap under center: seen through the quarterback's eyes while his
// body is hidden, and the hand-to-hand exchange when it is drawn.
// `c` and what a stage returns are described in stage.js.
import { clamp, smooth, dot, length, sub, mix, along, unit, turn, square, carry, swing, angleAbout, pose as poseOf, flipped, endToward, blendPose } from "./flight.js";
import { createAim, glide } from "./handling.js";
import { HIDDEN_SNAP, STAGED_SNAP, layOut, snapAt, inView, fromView } from "./snap-eyes.js";
import { UP, SET, gapOf, midOf } from "./stage.js";
import { heldLength, broadcastBall } from "./ball-size.js";

// Seconds after the hidden snap has gone in which a body coming back
// with its hands in view still brings the ball up into them.
const JUST_AFTER = 0.3;

// Back through the legs first, then up into the hands.
export function centerPoint(from, to, k) {
  const u = clamp(k), e = u * (0.9 + 0.1 * u);
  const p = mix(from, to, e);
  p[2] = from[2] + (to[2] - from[2]) * e * (0.75 + 0.25 * e);
  return p;
}
// The same into hands framed in the picture, easing in as it lands.
function framedPoint(from, to, k) {
  const u = clamp(k), e = 1 - (1 - u) * (1 - u);
  const p = mix(from, to, 0.5 * e + 0.5 * u);
  p[2] = from[2] + (to[2] - from[2]) * (0.2 * u + 0.8 * e);
  return p;
}
function velOn(path, k, T) {
  const e = 0.02, a = clamp(k - e, 0, 1 - 2 * e);
  return sub(path(a + 2 * e), path(a)).map((x) => x / (2 * e * T));
}
const framed = (c) => { const m = c.inEyes ? c.man(c.who) : null; return !!m && m.layer === "eyes"; };
const cap = (v, most) => { const l = length(v); return l > most ? v.map((x) => (x * most) / l) : v; };
// Whether any of a ball of `size` at p could show in the picture.
function shows(view, p, size) {
  const [x, y, z] = inView(view, p);
  if (z < 0.05) return false;
  const r = (0.5 * size) / (z * view.half);
  return Math.abs(y) < 1 + r && Math.abs(x) < 2.4 + r;
}

// Carries a ball from where it was drawn into the hands, closing the gap
// between them so that moving hands are followed.
function beginCarry(from, vel, to, over) {
  const gap = sub(from.at, to.at);
  const L = length(gap), dir = L > 1e-4 ? gap.map((x) => -x / L) : [0, 0, 0];
  const toward = dot(vel, dir), off = cap(along(vel, dir, -toward), (0.08 * 27) / 4 / over);
  const push = along(off, dir, clamp(toward, -1, Math.max(1, (3 * L) / over))).map((x) => x * over);
  const p0 = endToward(from.pose, to.pose.nose);
  return { t: 0, over, gap, push, p0, was: to.pose.nose, roll: angleAbout(carry(p0.lace, p0.nose, to.pose.nose), to.pose.lace, to.pose.nose), size: from.size - to.size };
}
function stepCarry(g, to, dt) {
  g.t += dt;
  const u = clamp(g.t / g.over);
  if (u >= 1) return null;
  const at = [0, 1, 2].map((i) => to.at[i] + glide(g.gap[i], g.push[i], u));
  const k = smooth(u), T = endToward(to.pose, g.was);
  const nose = swing(g.p0.nose, T.nose, k);
  const now = angleAbout(carry(g.p0.lace, g.p0.nose, T.nose), T.lace, T.nose);
  const whole = now + 2 * Math.PI * Math.round((g.roll - now) / (2 * Math.PI));
  const pose = { nose, lace: square(nose, turn(carry(T.lace, T.nose, nose), nose, -whole * (1 - k))) };
  g.was = T.nose;
  return { at, pose, size: to.size + g.size * (1 - k), k };
}

export function createCenterSnap() {
  const aim = createAim();
  let snap = null, gone = null, hand = null;

  // How the ball comes to rest in the hands after this exchange.
  const arrival = (c, out, hv) => {
    if (snap && snap.hidden && !hand) takeOver(c, out);
    if (hand) return { take: null, entry: null };
    if (!snap || !snap.framed) return { take: { over: 0.18, wait: 0, keep: c.inEyes ? 0.6 : 1 }, entry: { over: 0.12, vel: sub(c.last.vel || [0, 0, 0], hv), give: (c.inEyes ? 0.025 : 0.06) * c.scale, place: gapOf(c.last.at, out.at) < 3, hv } };
    // The hands are moving too: only the speed against them carries on.
    const sv = snap.sv || hv;
    return { take: { over: 0.1, wait: 0, keep: 0 }, entry: { over: 0.1, vel: sub(c.last.vel || sv, sv), give: 0.02 * c.scale, place: gapOf(c.last.at, out.at) < 3, hv: sv } };
  };

  function takeOver(c, to) {
    const gap = gapOf(c.last.at, to.at);
    // Hands still under the picture are met before they rise into it.
    const over = framed(c) && !shows(c.view, to.at, to.size) ? 0.16 : clamp(0.1 + 0.08 * gap, 0.12, 0.2);
    hand = beginCarry(c.last, c.last.vel || [0, 0, 0], to, over);
    snap = null;
  }

  return {
    back: true,
    reset() { snap = gone = hand = null; aim.reset(); },
    hidden() { if (snap && snap.hidden) gone = snap; snap = hand = null; },
    arrival,

    // Before the snap, under center. q: { stage, out, entry }. Returns a
    // replacement or null.
    set() { return null; },

    // The quarterback's body is hidden. Returns a stage, or null once the
    // ball has left the picture.
    unseen(c) {
      const { s, b, el, staged, last, broken, spot, view, full, ballK, eyesBall, o } = c;
      const T = staged ? STAGED_SNAP : HIDDEN_SNAP;
      if (!(s.phase === "live" && b.state === "held" && !s.carrier && el < T)) return null;
      if (!snap || !snap.hidden) {
        const seen = last && !broken;
        snap = { hidden: true, from: seen ? last.at : [spot.x, spot.y, spot.z], pose: seen ? last.pose : SET, size: seen ? last.size : full, T };
        gone = hand = null;
      }
      // A staged kneel lowers its ball from the start; a spike holds it.
      const kneel = staged && b.z < 1.25;
      const L = layOut(snap, view, { staged, kneel, ballK, scale: c.scale, eyesBall });
      snap.pose = L.p0;
      const q = snapAt(L, el);
      snap.end = q.pose;
      o.snapping = true; o.vel = q.vel; o.eyes = smooth(q.k * 1.4);
      return { stage: "snap", out: { at: q.at, pose: q.pose, size: q.size } };
    },

    // The exchange into the drawn quarterback's hands, over c.sn.T seconds.
    seen(c) {
      const { qb, lead, who, hi, last, broken, spot, dt, full, inEyes, o } = c;
      const { k, T } = c.sn;
      const held = hi.ballSize || heldLength(c.ballK, c.scale);
      if (snap && snap.hidden && (!last || broken)) snap = null;
      if (hand && (c.d.cut || !last)) hand = null;
      if ((snap && snap.hidden) || hand) {
        // The body came back partway through the hidden snap.
        const to = { at: hi.ball, pose: hi.ballPose ? poseOf(hi.ballPose.nose, hi.ballPose.lace) : last.pose, size: held };
        if (!hand) takeOver(c, to);
        const q = stepCarry(hand, to, dt) || { ...to, k: 1 };
        o.snapping = true; o.vel = last && dt > 1e-5 ? sub(q.at, last.at).map((x) => x / dt) : last && last.vel; o.eyes = inEyes ? 1 : 0; o.grip = q.k;
        return { stage: "snap", out: { at: q.at, pose: q.pose, size: q.size } };
      }
      const anchor = [qb.x + (qb.vx || 0) * lead, qb.y + (qb.vy || 0) * lead, 0];
      const g = c.gripOf(who, hi);
      const hands = hi.hands ? midOf(hi) : hi.ball;
      const target = mix(hands, hi.ball, smooth(g));
      if (!snap) {
        const seen = last && !broken && (last.stage === "set" || last.stage === "spot");
        snap = { from: seen ? last.at : [spot.x, spot.y, spot.z], pose: seen ? last.pose : SET, size: seen ? last.size : full, framed: framed(c), sv: null, was: null };
        gone = null;
        aim.reset();
        aim.step(sub(target, anchor), 0, 0);
      }
      o.snapping = true; o.grip = smooth((k - 0.85) / 0.15); o.eyes = inEyes ? smooth((k - 0.5) / 0.5) : 0;
      if (snap.framed) {
        if (snap.was && dt > 1e-5) {
          const v = cap(sub(hi.ball, snap.was).map((x) => x / dt), 12 * c.scale);
          snap.sv = snap.sv ? mix(snap.sv, v, 1 - Math.exp(-dt * 40)) : v;
        }
        if (dt > 1e-5 || !snap.was) snap.was = hi.ball;
        const path = (u) => framedPoint(snap.from, target, u);
        const line = unit(sub(snap.from, target), [0, 1, 0]);
        // Comes round into the hold before it lands.
        const want = hi.ballPose ? poseOf(hi.ballPose.nose, hi.ballPose.lace) : poseOf([line[0], line[1], 0.5], UP);
        if (snap.flip === undefined) snap.flip = dot(snap.pose.nose, want.nose) < 0;
        const pose = blendPose(snap.pose, snap.flip ? flipped(want) : want, smooth((k - 0.2) / 0.75));
        const vel = velOn(path, k, T);
        o.vel = snap.sv && k > 0.5 ? along(vel, snap.sv, k) : vel;
        return { stage: "snap", out: { at: path(k), pose, size: snap.size * Math.pow(held / snap.size, broadcastBall(c.ballK, c.scale) ? smooth(k / 0.8) : 0.5 * k + 0.5 * smooth(k)) } };
      }
      const to = along(anchor, aim.step(sub(target, anchor), k, dt, true), 1);
      const at = centerPoint(snap.from, to, k);
      const vel = velOn((u) => centerPoint(snap.from, to, u), k, T);
      const back = unit([-vel[0], -vel[1], -vel[2]], [0, 1, 0]);
      const pose = blendPose(snap.pose, poseOf([back[0], back[1], 0.5], UP), smooth(k));
      const size = snap.size * Math.pow(held / snap.size, 0.5 * k + 0.5 * smooth(k));
      o.vel = vel;
      return { stage: "snap", out: { at, pose, size } };
    },

    // Every held frame after this exchange, before it is settled.
    // h: { stage, out, entry, taking, hv, changed }. May adjust them or c.o.
    after(c, h) {
      if (!c.last) {
        // Back after the ball had gone under the picture.
        const was = gone; gone = hand = null;
        if (!was || !was.end || !c.inEyes || c.el > was.T + JUST_AFTER || !shows(c.view, h.out.at, h.out.size)) return;
        const [x, , z] = inView(c.view, h.out.at), D = clamp(z, 0.35, 1);
        const from = { at: fromView(c.view, c.view.at, c.view.half, clamp(x, -1.5, 1.5), -1.05 - (0.5 * h.out.size) / (D * c.view.half), D), pose: was.end, size: h.out.size };
        hand = beginCarry(from, c.view.u.map((v) => v * 3), h.out, 0.12);
      } else if (c.d.cut) hand = null;
      if (!hand) return;
      const q = stepCarry(hand, h.out, c.dt);
      h.entry = null; h.taking = null; h.cancel = true;
      if (!q) { hand = null; return; }
      h.out = { at: q.at, pose: q.pose, size: q.size };
      c.o.grip = q.k;
      if (c.last && c.dt > 1e-5) c.o.vel = sub(q.at, c.last.at).map((x) => x / c.dt);
    },
  };
}
