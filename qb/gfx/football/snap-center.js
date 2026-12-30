// The snap under center: seen through the quarterback's eyes while his
// body is hidden, and the hand-to-hand exchange when it is drawn.
// `c` and what a stage returns are described in stage.js.
import { clamp, smooth, sub, mix, along, unit, turn, swing, carry, pose as poseOf, blendPose, spinSign } from "./flight.js";
import { createAim } from "./handling.js";
import { LENGTH, UP, SET, gapOf, midOf } from "./stage.js";

// Seconds a snap takes to leave the picture when the quarterback is hidden.
const HIDDEN_SNAP = 0.24;

// Back through the legs first, then up into the hands.
export function centerPoint(from, to, k) {
  const u = clamp(k), e = u * (0.9 + 0.1 * u);
  const p = mix(from, to, e);
  p[2] = from[2] + (to[2] - from[2]) * e * (0.75 + 0.25 * e);
  return p;
}
function centerVel(from, to, k, T) {
  const e = 0.02, a = clamp(k - e, 0, 1 - 2 * e);
  return sub(centerPoint(from, to, a + 2 * e), centerPoint(from, to, a)).map((x) => x / (2 * e * T));
}

export function createCenterSnap() {
  const aim = createAim();
  let snap = null;

  // How the ball comes to rest in the hands after this exchange.
  const arrival = (c, out, hv) => ({
    take: { over: 0.18, wait: 0, keep: c.inEyes ? 0.6 : 1 },
    entry: { over: 0.12, vel: sub(c.last.vel || [0, 0, 0], hv), give: (c.inEyes ? 0.025 : 0.06) * c.scale, place: gapOf(c.last.at, out.at) < 3, hv },
  });

  return {
    reset() { snap = null; aim.reset(); },
    hidden() { snap = null; },
    arrival,

    // Before the snap, under center. q: { stage, out, entry }. Returns a
    // replacement or null.
    set() { return null; },

    // The quarterback's body is hidden. Returns a stage, or null once the
    // ball has left the picture.
    unseen(c) {
      const { s, b, el, staged, last, broken, spot, view, full, ballK, eyesBall, o } = c;
      const T = staged ? 0.16 : HIDDEN_SNAP;
      if (!(s.phase === "live" && b.state === "held" && !s.carrier && el < T)) return null;
      if (!snap) snap = { hidden: true, from: last && !broken ? last.at : [spot.x, spot.y, spot.z], pose: last && !broken ? last.pose : SET, size: full };
      const k = el / T;
      // Up out of the center's hands, into the lower middle of the
      // picture, then down and out under it.
      const D = 0.75, low = view.half * D;
      const end = along(along(along(view.at, view.f, D), view.u, -low * 1.45), view.r, 0.04);
      const top = along(along(view.at, view.f, Math.max(D + 0.35, Math.min(1.4, gapOf(snap.from, view.at) * 0.75))), view.u, -view.half * 0.75);
      const e = k * (0.8 + 0.2 * k), w = 1 - e;
      const at = [0, 1, 2].map((i) => w * w * snap.from[i] + 2 * w * e * top[i] + e * e * end[i]);
      const tan = unit([0, 1, 2].map((i) => w * (top[i] - snap.from[i]) + e * (end[i] - top[i])));
      // Tips up over its far end, laces riding on top.
      const nose = swing(snap.pose.nose, unit([view.f[0] * 0.5, view.f[1] * 0.5, 0.85]), smooth(k / 0.9));
      const p = { nose, lace: turn(carry(snap.pose.lace, snap.pose.nose, nose), nose, spinSign() * 1.2 * k) };
      const out = { at, pose: p, size: snap.size + (LENGTH * ballK * 0.6 * eyesBall * 1.3 - snap.size) * smooth(k) };
      o.snapping = true; o.vel = tan.map((x) => (x * gapOf(snap.from, end)) / T); o.rate = spinSign() * 1.2 / T;
      o.eyes = smooth(k);
      return { stage: "snap", out };
    },

    // The exchange into the drawn quarterback's hands, over c.sn.T seconds.
    seen(c) {
      const { qb, lead, who, hi, last, broken, spot, dt, full, inEyes, o } = c;
      const { k, T } = c.sn;
      const anchor = [qb.x + (qb.vx || 0) * lead, qb.y + (qb.vy || 0) * lead, 0];
      const g = c.gripOf(who, hi);
      const hands = hi.hands ? midOf(hi) : hi.ball;
      const target = mix(hands, hi.ball, smooth(g));
      if (!snap || snap.hidden) {
        const seen = last && !broken && (last.stage === "set" || last.stage === "spot");
        snap = { from: seen ? last.at : [spot.x, spot.y, spot.z], pose: seen ? last.pose : SET, size: seen ? last.size : full };
        aim.reset();
        aim.step(sub(target, anchor), 0, 0);
      }
      const to = along(anchor, aim.step(sub(target, anchor), k, dt, true), 1);
      const at = centerPoint(snap.from, to, k);
      const vel = centerVel(snap.from, to, k, T);
      const back = unit([-vel[0], -vel[1], -vel[2]], [0, 1, 0]);
      const pose = blendPose(snap.pose, poseOf([back[0], back[1], 0.5], UP), smooth(k));
      const held = hi.ballSize || full * 0.72;
      const size = snap.size * Math.pow(held / snap.size, 0.5 * k + 0.5 * smooth(k));
      o.snapping = true; o.vel = vel; o.grip = smooth((k - 0.85) / 0.15); o.eyes = inEyes ? smooth((k - 0.5) / 0.5) : 0;
      return { stage: "snap", out: { at, pose, size } };
    },

    // Every held frame after this exchange, before it is settled.
    // h: { stage, out, entry, taking, hv, changed }. May adjust them or c.o.
    after() {},
  };
}
