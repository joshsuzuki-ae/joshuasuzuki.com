// The ball in the quarterback's hands: taking a long snap, how a held
// ball sits in the grip, and the wind-up and release.
// `c` and what a stage returns are described in stage.js.
import { clamp, smooth, dot, length, sub, mix, along, unit, turn, square, swing, carry, angleAbout, angleBetween, pose as poseOf, flipped, endToward, blendPose, drawnPath, spinSign } from "./flight.js";
import { rollAt, rateAt } from "./spiral.js";
import { createWindup, createAim, snapPoint, snapVel, eyesSnapPoint, eyesSnapVel, eyesSize } from "./handling.js";
import { GRAVITY, SET, gapOf, midOf, plainPose } from "./stage.js";
import { heldLength, eyesLength, broadcastBall } from "./ball-size.js";
import { snapSize, outward, leadOn } from "./ball-size-ease.js";
import { turningTake, createTurnAim, createRound, roundAngle, roundSnap, clearOfEye } from "./snap-turn.js";

export function createHands() {
  const take = turningTake(), aim = createAim(), turned = createTurnAim();
  let snap = null;
  const hold = { flip: false, roll: 0, ref: null, face: Math.PI / 2 };

  return {
    reset() { take.cancel(); aim.reset(); turned.reset(); snap = null; },
    cut() { take.cancel(); },
    hidden() { snap = null; },
    clear() { snap = null; },
    cancel() { take.cancel(); },

    // A long snap into the hands, over c.sn.T seconds.
    snap(c) {
      const { qb, lead, who, hi, last, broken, spot, dt, el, full, inEyes, view, o, away } = c;
      const { k, T } = c.sn;
      const anchor = [qb.x + (qb.vx || 0) * lead, qb.y + (qb.vy || 0) * lead, 0];
      const g = c.gripOf(who, hi);
      const hands = hi.hands ? midOf(hi) : hi.ball;
      const target = mix(hands, hi.ball, smooth(g));
      if (!snap) {
        const seen = last && !broken && (last.stage === "set" || last.stage === "spot");
        snap = { from: seen ? last.at : [spot.x, spot.y, spot.z], pose: seen ? last.pose : SET, size: seen ? last.size : full, flip: null };
        aim.reset(); turned.reset();
        // Aim near the middle of him until the hands have come together.
        const rel = sub(target, anchor);
        aim.step([rel[0] * 0.5, rel[1], rel[2]], 0, 0);
      }
      const to = along(anchor, turned.step(c, aim, sub(target, anchor), anchor, k, dt), 1);
      const own = inEyes;
      const chest = own ? along([anchor[0], anchor[1], Math.max(1.2, view.at[2] - 0.36)], unit([snap.from[0] - anchor[0], snap.from[1] - anchor[1], 0], [0, 1, 0]), 0.5) : null;
      let at = own ? eyesSnapPoint(snap.from, chest, to, k, T, GRAVITY) : snapPoint(snap.from, to, k, T, false, GRAVITY);
      const round = own && turned.on ? roundAngle((snap.round ||= createRound()), view.at, chest, to, c.f.headTurn ? c.f.headTurn.yaw : 0) : 0;
      const bent = (u) => roundSnap(view.at, round, to, u, (q, w) => eyesSnapPoint(snap.from, chest, q, w, T, GRAVITY), c.f.headTurn ? c.f.headTurn.yaw : 0);
      if (round) at = bent(k);
      const vel = snapVel(snap.from, chest || to, k, T, false);
      // The end that was behind leads it back.
      const back = unit([-vel[0], -vel[1], -vel[2]], [0, 1, 0]);
      const wob = 0.07 * Math.sin(Math.PI * k), ph = el * 22;
      const side = square(back, [1, 0, 0]), up = square(back, [0, 0, 1]);
      const n = unit(along(along(back, side, wob * Math.cos(ph)), up, wob * Math.sin(ph)));
      const lifted = blendPose(snap.pose, { nose: n, lace: carry(snap.pose.lace, snap.pose.nose, n) }, smooth(el / 0.1));
      const W = 5 * Math.PI * 2;
      let pose = { nose: lifted.nose, lace: turn(lifted.lace, lifted.nose, spinSign() * W * (el - 0.03 * (1 - Math.exp(-el / 0.03)))) };
      o.rate = spinSign() * W * (1 - Math.exp(-el / 0.03));
      // Coming into the hands the nose starts round to how it is held.
      if (hi.ballPose && g > 0 && !own) {
        if (snap.flip === null && g > 0.9) snap.flip = dot(pose.nose, hi.ballPose.nose) < 0;
        if (snap.flip !== null) {
          const want = snap.flip ? flipped(hi.ballPose) : hi.ballPose;
          const nose = blendPose(pose, want, smooth((k - 0.7) / 0.3) * 0.4).nose;
          pose = { nose, lace: carry(pose.lace, pose.nose, nose) };
        }
      }
      // From his own eyes it is already end-on as it lands.
      if (own && hi.ballPose && c.seenGrip && c.seenGrip.locked && k > 0.6) {
        const nose = swing(pose.nose, endToward(hi.ballPose, pose.nose).nose, smooth((k - 0.6) / 0.4) * 0.85);
        pose = { nose, lace: square(nose, carry(pose.lace, pose.nose, nose)) };
      }
      const held = hi.ballSize || heldLength(c.ballK, c.scale);
      // Coming at the eye it takes up its held size over the whole way.
      const size = own && !broadcastBall(c.ballK, c.scale) ? snapSize(snap.size, held, k) : own ? held + (eyesSize(held, snap.size, away(at), clamp(away(to), 0.35, 0.9), 0.95) - held) * (1 - smooth((k - 0.9) / 0.1)) : snap.size * Math.pow(held / snap.size, 0.5 * k + 0.5 * smooth(k));
      o.snapping = true; o.vel = round ? sub(bent(Math.min(1, k + 0.02)), bent(Math.max(0, k - 0.02))).map((x) => x / (0.04 * T)) : own ? eyesSnapVel(snap.from, chest, to, k, T, GRAVITY) : vel; o.grip = smooth((k - 0.85) / 0.15); o.eyes = inEyes ? smooth((k - 0.5) / 0.5) : 0;
      return { stage: "snap", out: { at, pose, size } };
    },

    // How a long snap comes to rest in the hands.
    arrival(c, out, hv) {
      return {
        take: { over: 0.18, wait: 0, keep: c.inEyes ? 0.6 : 1 },
        entry: { over: 0.12, vel: sub(c.last.vel || [0, 0, 0], hv), give: (c.inEyes ? 0.025 : 0.06) * c.scale, place: gapOf(c.last.at, out.at) < 3, hv },
      };
    },

    // The held ball. arrive(out, hv) -> { take, entry } on the frame it
    // comes into these hands: `take` for createTake().start() or null,
    // `entry` for createSettle().start().
    hold(c, stage, arrive) {
      const { b, holder, who, hi, fresh, last, inEyes, dt, now, o } = c;
      const carried = b.state === "carried";
      take.see(c);
      const changed = !fresh && last.stage !== stage;
      const face = Number.isFinite(holder.facing) ? holder.facing : Math.PI / 2;
      if (fresh || changed || inEyes) hold.face = face;
      else hold.face += Math.atan2(Math.sin(face - hold.face), Math.cos(face - hold.face)) * (1 - Math.exp(-16 * dt));
      const sock = hi.ballPose ? poseOf(hi.ballPose.nose, hi.ballPose.lace) : plainPose(hold.face, inEyes, carried);
      const hv = c.velOf(who);
      // A body with no socket holds it a touch lower in first person.
      const at = inEyes && !hi.ballPose ? [hi.ball[0], hi.ball[1], hi.ball[2] - 0.025] : hi.ball;
      const size = hi.ballSize || heldLength(c.ballK, c.scale);
      const own = inEyes && hi.ballPose && c.seenGrip && c.seenGrip.locked ? c.seenGrip : null;
      const held = own && own.show ? { nose: sock.nose, lace: turn(sock.lace, sock.nose, own.show) } : sock;
      const came = changed ? arrive({ at, pose: held, size }, hv) : null;
      if (fresh || changed) {
        take.cancel();
        hold.flip = changed && dot(last.pose.nose, sock.nose) < 0;
        hold.roll = 0;
        if (came && came.take) take.start(now - dt, last.pose, last.rate, own ? { ...came.take, keep: 0 } : came.take);
      } else if (own && !take.active) hold.flip = false;
      else if (hold.ref && !take.active) {
        const cur = hold.flip ? -dot(sock.nose, hold.ref) : dot(sock.nose, hold.ref);
        if (cur < -0.4) { hold.flip = !hold.flip; hold.roll = -hold.roll; }
      }
      let pose, taking = null;
      if (take.active) {
        taking = take.apply(now, held);
        hold.flip = taking.flip; hold.roll = taking.roll; pose = taking.pose;
        hold.ref = pose.nose;
      } else {
        if (hold.roll) {
          // Worked back round in the hands over the next second or so.
          hold.roll *= Math.exp(-dt * (inEyes ? 7 : carried ? 1.5 : 3.5));
          if (Math.abs(hold.roll) < 1e-3) hold.roll = 0;
        }
        const to = hold.flip ? flipped(sock) : held;
        hold.ref = to.nose;
        pose = hold.roll ? { nose: to.nose, lace: turn(to.lace, to.nose, hold.roll) } : to;
      }
      const out = { at, pose, size };
      o.grip = 1; o.eyes = inEyes ? 1 : 0; o.vel = hv;
      let entry = came ? came.entry : null;
      if (!changed && !fresh && inEyes !== last.inEyes && angleBetween(out.pose.nose, endToward(last.pose, out.pose.nose).nose) > 0.2) entry = { over: 0.14, place: false };
      return { stage, out, entry, taking, hv, changed };
    },

    // The first frame of a throw. shot: { id, arc, lag, st, seen, phase,
    // path, s0, grip, gripAt, wind, eyes, from, wound, ... }. A throw
    // joined partway (shot.seen false) needs shot.path set here.
    // { since, passer, flip }
    begin(c, shot, { since }) {
      const { last } = c;
      shot.old = broadcastBall(c.ballK, c.scale);
      shot.s0 = shot.seen ? last.size : shot.eyes ? eyesLength(1, c.eyesBall) * (c.seenGrip ? c.seenGrip.grow : 1) : heldLength(shot.old ? c.ballK : c.scale, c.scale);
      shot.locked = !!(shot.seen && shot.eyes && c.seenGrip && c.seenGrip.locked);
      shot.grip = since - c.dt;
      shot.gripAt = shot.seen ? last.at : null;
      shot.wind = shot.seen ? createWindup(last.pose) : null;
      shot.from = shot.seen ? last.pose : null;
      if (!shot.seen) shot.path = drawnPath(shot.arc, { lag: shot.lag });
    },

    // Through the wind-up, while the ball is still in the hand.
    wind(c, shot, { since, hand, passer, steady0, eyesThrow }) {
      const { lag, st } = shot, o = c.o, t = since - lag;
      shot.wound = true; shot.grip = since; shot.gripAt = hand;
      const u = clamp(since / Math.max(1e-3, lag));
      if (shot.locked && passer && passer.ballPose) {
        // From his own eyes the ball stays in the grip, the same end
        // leading, and comes fully onto the line as it leaves.
        const sock = poseOf(passer.ballPose.nose, passer.ballPose.lace), show = c.seenGrip && c.seenGrip.locked ? c.seenGrip.show : 0;
        const p = show ? { nose: sock.nose, lace: turn(sock.lace, sock.nose, show) } : sock;
        shot.phase = angleAbout(steady0.lace, carry(p.lace, p.nose, steady0.nose), steady0.nose) - rollAt(st, 0);
        shot.unfinished = true;
        o.rate = 0; o.grip = 1; o.eyes = eyesThrow ? 1 : 0;
        return { stage: "wind", out: { at: hand, pose: p, size: shot.s0 } };
      }
      // Follows the hand first, then comes round onto the line.
      // Too short a wind-up finishes turning just out of the hand.
      const share = clamp(lag / 0.09, 0.5, 1);
      const w = shot.wind.step(passer && passer.ballPose ? passer.ballPose : shot.from, steady0, share * (0.4 * u + 0.6 * smooth(u)), c.dt);
      shot.unfinished = share < 1;
      shot.phase = w.phase;
      o.rate = rateAt(st, t); o.grip = 1; o.eyes = eyesThrow ? 1 : 0;
      return { stage: "wind", out: { at: hand, pose: { nose: w.pose.nose, lace: turn(w.pose.lace, w.pose.nose, rollAt(st, t)) }, size: shot.s0 } };
    },

    // Leaving the hand ({ since, hand, passer, steady0, eyesThrow, span }):
    // sets shot.path (and shot.phase) and returns an
    // entry for the settle, or null.
    release(c, shot, { since, hand, steady0, eyesThrow, span }) {
      const { arc, lag } = shot;
      if (!shot.wound) {
        const p = endToward(shot.from, steady0.nose);
        shot.phase = angleAbout(steady0.lace, carry(p.lace, p.nose, steady0.nose), steady0.nose);
      }
      let from = shot.gripAt;
      if (hand && lag > 0 && since > shot.grip) from = mix(shot.gripAt, hand, clamp((lag - shot.grip) / (since - shot.grip)));
      const off = sub(from, arc.at(0));
      const keep = length(off) > (eyesThrow ? 5 : 2.5 * c.scale) ? [0, 0, 0] : off;
      shot.path = drawnPath(arc, { lag, offset: keep, over: span * (eyesThrow ? 0.6 : 0.8) });
      if (eyesThrow && !shot.old && shot.st.flip) shot.path = leadOn(shot.path, arc, keep, span * 0.6);
      if (eyesThrow) shot.path = clearOfEye(c, shot.path);
      if (eyesThrow && !shot.old && span < 0.3 && !shot.st.flip) shot.path = outward(c, shot.path);
      if (!shot.wound || shot.unfinished) return { over: Math.min(shot.wound ? 0.08 : 0.14, 0.6 * span), place: false };
      return null;
    },

    // Every frame a pass is in the air. F as in catch.js; `out` is the
    // drawn ball. Returns `out` or a replacement.
    fly(c, shot, F, out) { return out; },
  };
}
