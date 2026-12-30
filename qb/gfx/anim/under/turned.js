// The under-center fake while the quarterback turns his head for it
// (anim/turn/track.js). The hands come round with the head and hold the
// ball out wherever the back is in the picture: straight ahead when he
// looks at him, off to the side he passes on. Once a spin has carried
// the head past him, or the fake is cut short, it is drawn back in.
import { clamp, lerp, smooth, wrap } from "../locomotion/math.js";
import { mix } from "../vec.js";
import { createTrack, cutTrack, broken, createOffer, offerAt, aimOffer, sizeOffer, keepOffer, trailOf, passedBack } from "../turn/track.js";
import { createRound, roundAngle, roundPath } from "../../football/snap-turn.js";
import { inView, fromView } from "../../football/snap-eyes.js";
import { BELLY, GATHER, OFFER, key } from "./keys.js";
import { mixHold } from "./rig.js";

// Held out straight ahead, the ball standing between the hands.
const AHEAD = key({
  at: [0.04, -0.7, 1.2], grip: OFFER[-1].grip,
  nose: [0.05, -0.97, 0.22], over: [-0.9, 0.02, 0.42],
  hang: [[0.5, -0.82, -0.3], [-0.45, -0.84, -0.3]], twist: 0, lean: 0.22,
});

// The fake's timing with the head turned. It reaches out a little sooner,
// while he looks back at the back, and stays out until they meet.
export function planOf(F, hit) {
  const back = F.back, go = Math.max(hit + 0.14, Math.min(F.go, back - 0.62));
  const reach = clamp((back - go) * 0.55, 0.22, 0.32);
  return { go, reach, back, home: back + 0.25, up: back + 0.55 };
}

export function createTurnedFake(F, hit, pull) {
  const track = createTrack(), O = createOffer(), R = createRound();
  let T = null, P = null, come = 0, keep = 1, trail = 0, clock = 0, past = -1, left = 1;
  return {
    get on() { return !!T; },
    // Once a frame, before the hands follow the view. `S` is the
    // stand-in's state; its `face` is carried round with the head.
    step(S, f, d, s, at, yaw, dt, free) {
      T = F ? track.step(f, s, dt) : null;
      if (!T) return;
      if (!P) { P = planOf(F, hit); come = S.el <= P.go ? 1 : 0; }
      come = Math.min(1, come + dt / 0.35);
      if (S.seen) S.face += T.d;
      const why = broken(s, f.windup, free);
      if (why) cutTrack(T, why);
      // Spinning on past the back, the ball comes straight back in.
      if (past < 0 && passedBack(O, T, s, d.list, at[0], at[1], yaw) && S.el > P.go + P.reach * 0.7 && S.el < P.back) past = S.el;
      if (past >= 0) left = 1 - smooth(past, past + 0.26, S.el);
      // Once the real hands are taking over, their blend carries it home.
      keep = keepOffer(O, T, dt, S.hurried && S.back >= 0 ? 0.6 : 0.22);
      if (!O.set || (!T.cut && left > 0 && S.el < P.home)) { aimOffer(O, T, s, d.list, at[0], at[1], yaw, dt); sizeOffer(O, P, s, S.el, dt); }
      trail = trailOf(O, T, dt, 0.03);
      clock = T.cut ? T.cutAt : S.el;
    },
    // How far the hands lean toward the center, unturned.
    lean(s, at, face) { return wrap(Math.atan2(s.los - at[1], s.ballX - at[0]) - (face - (T ? T.yaw : 0))); },
    // Whether the fake is over and the real hands may take the ball.
    ready(el) { return el >= P.home - 0.06 || Math.min(keep, left) <= 0.2; },
    // The hold at `el`. `kit` is what hands.js builds holds with.
    hold(V, el, meet, first, kit) {
      const { f, size, spot, hold, blend, spline, v0 } = kit;
      const a = O.aim, side = Math.abs(a), O2 = OFFER[a < 0 ? -1 : 1], stick = a < 0 ? V.tall * side : 0;
      const wide = lerp(1, 0.8, V.tall) * lerp(1, 0.75, stick);
      const much = O.size < 0 ? 1 : O.size, B = BELLY.at;
      const out = mix(B, [O2.at[0] * 0.9 * side * wide + (1 - side) * AHEAD.at[0], lerp(AHEAD.at[1], -0.76, side) + 0.12 * stick, lerp(AHEAD.at[2], 1.06, side)], much);
      const fed = [out[0] * 0.96, out[1] + 0.05 * much, out[2] + 0.06 * much];
      const top = P.go + P.reach, seatAt = Math.min(P.go, pull);
      const K = [[hit, meet], [seatAt, BELLY.at]];
      if (P.go - seatAt > 0.08) K.push([P.go, [BELLY.at[0] + (out[0] - BELLY.at[0]) * 0.12, BELLY.at[1], BELLY.at[2]]]);
      else K[1][0] = P.go;
      K.push([top, out], [P.back, fed], [P.home, BELLY.at], [P.up, GATHER.at]);
      // Cut short, it comes straight back from where it was.
      const t = T.cut ? Math.max(Math.min(el, clock), Math.min(el, seatAt)) : el;
      let c = spline(K, t, v0), offer = offerAt(P, t) * much, up = smooth(P.home - 0.08, P.up, t);
      const k = Math.min(keep, left);
      if (k < 1) {
        c = mix(GATHER.at, c, k); offer *= k; up = lerp(1, up, k);
      }
      c = spot(V, [c[0] - trail / 0.65, c[1], c[2]]);
      let h = blend(first, hold(V, BELLY, c), smooth(hit, seatAt + 0.06, el));
      if (offer > 0) {
        const mid = hold(V, AHEAD, c);
        h = blend(h, side < 0.01 ? mid : mixHold(f, mid, hold(V, O2, c), 1, side, null, size), offer);
      }
      return { h: blend(h, hold(V, GATHER, c), up), c };
    },
    // A turn first told partway through the fake eases in.
    joined(f, was, now, size) { return come >= 1 ? now : mixHold(f, was, now, smooth(0, 1, come), smooth(0, 1, come), null, size); },
    get whole() { return come >= 1; },
    // The way from under the center into the hands, round the eye when
    // the head has already turned away.
    path(V, clear, to) {
      const E = V.at, d = roundAngle(R, E, clear, to, T.yaw || T.way), A = inView(V, clear), B = inView(V, to);
      return (u, e) => {
        const z = 1 / lerp(1 / Math.max(A[2], 0.1), 1 / Math.max(B[2], 0.1), e);
        const plain = Math.abs(d) > 0.95 ? to : fromView(V, E, V.half, lerp(A[0], B[0], e), lerp(A[1], B[1], e) + 0.04 * Math.sin(Math.PI * u), z);
        return roundPath(E, d, clear, to, e, plain);
      };
    },
  };
}
