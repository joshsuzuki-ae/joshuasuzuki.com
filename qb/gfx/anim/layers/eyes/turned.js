// The hands seen from the quarterback's eyes while his head turns through
// a play-action fake (anim/turn/track.js). They come round with the head,
// so a fast turn never leaves them behind, and everything that answers
// to his own movement is still worked out as if the head had not turned.
// The ball is held out toward the back and brought back to the chest.
import { clamp, lerp, smooth, damp } from "../../locomotion/math.js";
import { qv, qa, UP } from "../../vec.js";
import { createTrack, cutTrack, broken, createOffer, offerAt, aimOffer, sizeOffer, keepOffer, trailOf } from "../../turn/track.js";
import { REST_PITCH } from "./view.js";
import { MESH_REACH } from "./ball-size.js";

// When the ball goes out to the back and comes home. In the gun he is
// beside the quarterback at the snap and soon ahead, so it goes out as
// soon as it is caught.
export function planOf(fake, snap) {
  const go = snap + 0.05, reach = 0.24;
  const back = clamp(fake - 0.12, go + reach + 0.1, 0.95);
  return { go, reach, back, home: back + 0.3 };
}

const turnV = (v, q) => { const r = qv(q, v); v[0] = r[0]; v[1] = r[1]; v[2] = r[2]; };
// Moves a keyed hold out toward the back. `aim` -1 left .. 1 right.
export function offerSpot(aim, feed) {
  const a = Math.abs(aim);
  return [(aim < 0 ? 0.5 : 0.78) * aim, 0.04 + 0.05 * feed - 0.03 * a, (0.1 + 0.08 * feed - 0.06 * a) * MESH_REACH];
}
export function offerPose(o, aim, feed) {
  const q = qa(UP, -0.28 * aim);
  turnV(o.nose, q); turnV(o.lace, q);
  for (const H of o.hands) { turnV(H.out, q); turnV(H.along, q); turnV(H.seat, q); }
  o.twist = -0.3 * aim; o.lean = 0.2 + 0.05 * feed;
  o.body[2] += 0.06 * feed;
}

export function createTurnedEyes() {
  const track = createTrack();
  let T = null, O = createOffer(), P = null, owed = 0, tilt = 0, own = false, first = -1, firm = 0, base = 0, come = 1;
  const drop = (S) => { O = createOffer(); P = null; owed = 0; tilt = 0; own = false; first = -1; firm = 0; if (S) S.offer = 0; };

  return {
    // Once a frame, after trackView().
    frame(V, F, S, dt) {
      const was = T;
      T = F.tape || F.ctx.replay ? (track.reset(), null) : track.step(F.frame, F.play, dt);
      if (T !== was) drop(S);
      if (!T) return;
      owed += T.d;
      // His steps keep to the way his body goes.
      if (V.seen) V.yaw -= T.yaw;
    },
    // After the steps are counted.
    counted(V) { if (T && V.seen) V.yaw += T.yaw; },

    // Before followView(): the hands' view without the turn.
    before(V, dt, cut) {
      if (!T || !V.seen) { owed = 0; return; }
      const was = T.yaw - owed;
      owed = 0;
      if (cut) { tilt = 0; firm = 0; }
      V.yaw -= T.yaw; V.face -= was; V.trunk -= was;
      V.tilt -= tilt;
      base = T.yaw;
      // A nod that comes with the turn is followed further, so the ball
      // keeps its place in the picture.
      const want = 0.75 * T.w;
      firm = cut ? want : lerp(firm, want, damp(0.06, dt));
    },
    // After followView() and sense(): back into the turned view.
    after(V, S, F, dt, cut, firmNow, holding) {
      if (!T || !V.seen) return;
      const s = F.play;
      if (holding) { const why = broken(s, F.windup, S.broke >= 0); if (why) cutTrack(T, why); }
      if (first < 0) { first = S.t; own = !S.under || first < S.snap + 0.2; P = planOf(T.fake, S.snap); come = first > P.go && !cut ? 0 : 1; }
      V.yaw += base; V.face += base; V.trunk += base;
      const d = V.pitch - REST_PITCH, soft = 0.1 * Math.tanh(d / 0.12) * 0.9 + 0.22 * d, hard = clamp(d, -0.5, 0.5) * 0.85;
      const more = clamp(REST_PITCH + lerp(soft, hard, Math.max(firmNow, firm)), -0.45, 0.45) - clamp(REST_PITCH + lerp(soft, hard, firmNow), -0.45, 0.45);
      tilt = cut ? more : lerp(tilt, more, damp(0.05, dt));
      V.tilt += tilt;
      if (holding) {
        // A windup takes the ball straight back from where it is held out.
        const keep = keepOffer(O, T, dt, T.cut === "throw" ? 0.4 : 0.3);
        // First told partway through, it eases in.
        come = Math.min(1, come + dt / 0.25);
        if (own && (O.size < 0 || !T.cut)) sizeOffer(O, P, s, S.t, dt);
        const w = own ? offerAt(P, T.cut ? Math.min(S.t, T.cutAt) : S.t) * keep * smooth(0, 1, come) * O.size : 0;
        if (!O.set || (w > 0 && !T.cut) || S.t < P.go) aimOffer(O, T, s, F.items, V.at[0], V.at[1], V.face, dt);
        S.offer = w; S.offerAim = O.aim;
        if (!T.cut) S.offerFeed = smooth(P.go + P.reach * 0.6, P.back, S.t);
        S.sway[0] = clamp(S.sway[0] + trailOf(O, T, dt) * (1 - 0.7 * S.cock), -0.12, 0.12);
      }
    },
    // The way the hands would face unturned.
    face(V) { return T && V.seen ? V.face - T.yaw : V.face; },
    clear(S) { S.offer = 0; },
  };
}
