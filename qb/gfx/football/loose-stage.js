// An incomplete pass after the whistle, and a staged spike.
// `c` and what a stage returns are described in stage.js.
import { clamp, smooth, length, sub, mix, along, unit, angleAbout, angleBetween, carry, pose as poseOf, endToward, blendPose, spinSign } from "./flight.js";
import { seedOf, flightPose, rateAt } from "./spiral.js";
import { looseRun, restHeight, isKnock, melt } from "./loose.js";
import { GRAVITY, LENGTH, UP, FLAT, BOUNDS, TINTS, hasArc, arcOf, seedFor, styleFor, game } from "./stage.js";
import { eyesLength, broadcastBall } from "./ball-size.js";
import { eyesLoose } from "./ball-size-ease.js";

const deadBall = (s, since) => game.deadBall(s, since), releaseLag = (b) => game.releaseLag(b), isFlip = (s) => game.isFlip(s);

export function createLoose() {
  let fall = null, spike = null;
  return {
    reset() { fall = spike = null; },
    // shot: the throw this ball was last drawn in, or null.
    dead(c, shot) {
      const { f, d, s, b, r, ctx, tail, tape, staged, lead, deadFor, dt, fresh, last, scale, ballK, full, eyesId, readable, o } = c;
      let out = null, entry = null, stage = ""; const src = tail || b;
        if (hasArc(src)) {
          // Without a tail the whistle is when the live state stopped.
          const missT = tail ? tail.missT : tape && f.state && Number.isFinite(f.state.t) ? f.state.t : s.t;
          const since = tail
            ? tail.active ? Math.max(0, tail.elapsed + lead) : ctx.replay ? Math.max(0, (s.t ?? tail.missTapeT) + lead - tail.missTapeT) : tail.duration + deadFor
            : tape ? Math.max(0, s.t + lead - missT) : deadFor;
          const key = seedFor(src);
          if (!fall || fall.key !== key) {
            const ball = hasArc(b) ? b : src;
            const arc = arcOf(ball, scale), why = tail ? tail.why || "" : (r && r.why) || "";
            const hit = clamp(missT - src.releaseT, 0, src.T);
            const flip = !!(s.byId && isFlip(s)), lag = flip ? 0 : releaseLag(src);
            const mine = shot && shot.id === src.releaseT ? shot : null;
            const st = mine ? mine.st : styleFor(s, ball, lag);
            const phase = mine ? mine.phase : 0;
            const v = arc.vel(hit), start = [src.x, src.y, Math.max(0.12, src.z || 0)];
            if (arc.lift) start[2] += arc.lift.at(hit);
            const ref = deadBall({ ball: src, result: { why }, t: missT }, 6);
            const size = LENGTH * (eyesId !== null ? scale * 1.25 : ballK);
            const eased = !broadcastBall(ballK, scale);
            const p0 = flightPose(st, v, Math.max(0, hit - lag), src.T - lag, phase);
            const knock = isKnock(why);
            const run = looseRun({ at: start, vel: v, why, from: p0, rate: rateAt(st, 1), size, seed: key ^ 0x51ed, g: GRAVITY, toward: [ref.x, ref.y], slack: knock ? 2 : 2.5, bounds: BOUNDS, hang: 0.9 });
            fall = { key, run, st, arc, hit, lag, span: src.T - lag, phase, size, gap: null, knock, why, s0: size, eased };
            if (last && !fresh && last.stage === "fly") {
              // Carry on from where it was drawn. Untouched, it keeps its
              // pace and its spin through the whistle.
              const t0 = knock ? since - dt : since;
              const came = knock ? last.at : along(last.at, last.vel || v, dt);
              const gap = sub(came, run.at(Math.max(0, t0)).at);
              if (length(gap) < 3) {
                fall.gap = gap; fall.s0 = last.size; fall.t0 = t0;
                // Growing back after a drop is spread out so it does not pulse.
                fall.ease = eased ? 0.7 : knock && last.size < size ? 0.7 : 0.3;
                if (!knock) {
                  const q = flightPose(st, arc.vel(hit + since), Math.max(0, hit - lag) + since, src.T - lag, phase);
                  const p = endToward(last.pose, q.nose), spin = (p === last.pose ? 1 : -1) * last.rate * dt;
                  fall.phase = phase + angleAbout(q.lace, carry(p.lace, p.nose, q.nose), q.nose) + spin;
                  fall.smooth = angleBetween(p.nose, q.nose) < 0.25;
                }
              }
            }
          }
          const q = fall.run.at(since), age = since - (fall.t0 || 0);
          let at = q.at, pose = q.pose;
          const falling = !q.loose && !fall.knock;
          if (falling) {
            pose = flightPose(fall.st, fall.arc.vel(fall.hit + since), Math.max(0, fall.hit - fall.lag) + since, fall.span, fall.phase);
            o.rate = rateAt(fall.st, 1);
          }
          let size = readable(fall.eased && eyesId !== null ? eyesLoose(scale, c.away(at)) : fall.size, at, eyesId !== null);
          if (fall.gap) {
            at = along(at, melt(fall.gap, age, fall.knock ? 0.5 : 0.6), 1);
            size = fall.s0 + (size - fall.s0) * smooth(age / fall.ease);
          }
          at = [at[0], at[1], Math.max(at[2], restHeight(pose.nose, size))];
          stage = falling ? "fall" : "loose";
          out = { at, pose, size };
          o.vel = q.vel;
          o.far = 1 - 0.6 * smooth((since - fall.run.lands) / 1.0);
          if (q.landed) c.dirt = Math.max(c.dirt, 0.5 * smooth((since - fall.run.lands) / 0.6));
          if (!(falling && fall.smooth)) entry = { over: 0.1, place: false };
          if (stage === "fall") {
            const st = fall.st, speed = length(q.vel), back = Math.min(st.trail, 2.6 / Math.max(speed, 1));
            const strength = st.strength * (1 - smooth(since / Math.max(0.05, fall.run.lands)));
            if (back > 0.005 && strength > 0.02) {
              const inside = (0.2 * out.size) / Math.max(speed, 1), off = sub(at, q.at);
              const arc = fall.arc, hit = fall.hit, run = fall.run, lead0 = sub(run.at(0).at, arc.at(hit));
              const behind = (tt) => (tt >= 0 ? run.at(tt).at : along(arc.at(Math.max(0, hit + tt)), lead0, 1));
              o.trail = { at: (k) => along(behind(since - inside - back * (1 - k)), off, 1), strength, tint: TINTS[st.kind] || 0xffffff };
            }
          }
        } else if (spike || (staged && (s.t || 0) < 1.5 && b.z < 0.6)) {
          // A spike comes back up off the turf.
          if (!spike) spike = { t0: s.t - 0.16, from: [b.x, b.y - 0.4, 1.4], to: [b.x, b.y, 0.12], run: null, size: LENGTH * scale };
          if (!spike.run) {
            const dir = unit([spike.to[0] - spike.from[0], spike.to[1] - spike.from[1], 0]);
            spike.run = looseRun({ at: [spike.to[0], spike.to[1], 0.2], vel: [dir[0] * 2.2, dir[1] * 2.2, -9], why: "spike", from: poseOf([dir[0] * 0.5, dir[1] * 0.5, -0.85], UP), size: spike.size, seed: seedOf(b.x, b.y), g: GRAVITY });
            spike.t1 = s.t;
          }
          const since = Math.max(0, s.t - spike.t1) + (d.loose ? deadFor : 0);
          const q = spike.run.at(since);
          stage = "loose";
          out = { at: q.at, pose: q.pose, size: spike.size };
          o.vel = q.vel; o.far = 0.5;
          entry = { over: 0.06 };
        } else {
          const q = deadBall(s, deadFor);
          stage = "rest";
          out = { at: [q.x, q.y, Math.max(q.z, restHeight(FLAT.nose, full))], pose: FLAT, size: full };
          entry = { over: 0.2 };
        }
      return { stage, out, entry };
    },
    spike(c) {
      const { s, b, qb, lead, fresh, last, eyesId, view, scale, o } = c;
      let out, stage;
          // A spike: driven straight down out of the hand.
          stage = "spike";
          if (!spike || spike.run) {
            const seen = last && !fresh;
            const from = seen ? last.at : eyesId !== null ? along(along(along(view.at, view.f, 0.55), view.u, -0.3), view.r, 0.25) : [b.x, b.y, Math.max(1.2, b.z || 0)];
            const k0 = clamp((1.25 - (b.z ?? 1.25)) / 1.11);
            spike = { t0: (s.t || 0) - k0 * 0.16, from, pose: seen ? last.pose : poseOf([0, 0.3, -1], UP), s0: seen ? last.size : eyesLength(1, c.eyesBall), size: LENGTH * scale, to: [s.ballX + 0.3, qb.y + 0.92, 0.14], run: null };
          }
          const k = clamp(((s.t || 0) + lead - spike.t0) / 0.16);
          const at = mix(spike.from, spike.to, k);
          const v = sub(spike.to, spike.from).map((x) => x / 0.16);
          const down = poseOf(unit([v[0] * 0.6, v[1] * 0.6, v[2]]), UP);
          const p = blendPose(endToward(spike.pose, down.nose), down, smooth(k / 0.5), spinSign() * 5 * k);
          out = { at, pose: p, size: spike.s0 + (spike.size - spike.s0) * smooth(k) };
          o.vel = v; o.rate = spinSign() * 30; o.far = 0.5;
      return { stage, out };
    },
  };
}
