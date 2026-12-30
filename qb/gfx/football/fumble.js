// A strip sack: the ball is knocked out, drops and is gathered in off the
// turf by the man the simulation gives it to. `c` is described in stage.js.
import { clamp, smooth, dot, sub, mix, unit, turn, cross, flipped, blendPose } from "./flight.js";
import { seedOf } from "./spiral.js";
import { restHeight } from "./loose.js";
import { GRAVITY, UP } from "./stage.js";

// A ball stripped loose. It is knocked out of the hand, drops to the turf
// just beyond where the man who recovers it comes down, hops once and is
// gathered in. Laid out about his hand, so it never has far to come back.
// from: where it was knocked loose. dir: level direction it goes.
// at(t, hand, size, scale) -> { at, pose, share, landed }; `share` runs to
// 1 as it is gathered back in. Call it in order of time.
export const STRIP = 0.85;
export function createStrip(from, dir, pose0, hand0, g = 10.73) {
  const off = sub(from, hand0), drop = 0.4, hop = 0.26;
  let lead = [from[0], from[1]], was = 0;
  const across = unit(cross(dir, [0, 0, 1]), [1, 0, 0]);
  return {
    at(t, hand, size, scale = 1) {
      const out = 0.45 * scale * (1 - Math.exp(-t / 0.1));
      const spin = 13 * (t < drop ? t : drop + 0.15 * (1 - Math.exp(-(t - drop) * 5)));
      const nose = turn(pose0.nose, across, spin), lace = turn(pose0.lace, across, spin);
      const floor = restHeight(nose, size);
      const carryOn = 1 - smooth(t / drop);
      let z;
      if (t < drop) {
        const u = t / drop;
        z = from[2] + (floor - from[2]) * u * u + 0.5 * g * drop * drop * u * (1 - u) * 0.9;
      } else {
        const u = clamp((t - drop) / hop);
        z = floor + 0.5 * g * hop * hop * u * (1 - u);
      }
      const share = smooth((t - 0.45) / (STRIP - 0.45));
      // Smoothed, so a jerking hand does not jerk the loose ball.
      const goal = [hand[0] + off[0] * carryOn + dir[0] * out, hand[1] + off[1] * carryOn + dir[1] * out];
      const f = 1 - Math.exp(-Math.max(0, t - was) * 18);
      was = Math.max(was, t);
      lead = [lead[0] + (goal[0] - lead[0]) * f, lead[1] + (goal[1] - lead[1]) * f];
      const p = [lead[0], lead[1], z];
      return { at: mix(p, hand, share), pose: { nose, lace }, share, landed: t >= drop };
    },
  };
}

export function createFumble() {
  let loose = null;
  return {
    reset() { loose = null; },
    hidden() { loose = null; },

    // Asked first on every frame of play. Returns a stage to draw in place
    // of all others, "hide" to draw nothing, or null to carry on.
    // In a First Person replay `c.r` is null; `c.outcome` is then the
    // finished play's result and `c.f.tape` its tape. While the tape is
    // held at its end `c.dt` is 0; `c.d.wall` and `c.f.now` run on.
    before() { return null; },

    // Asked once each time First Person's looping replay comes to rest on
    // its last frame. outcome: the result. hold: seconds it would rest.
    // state: the finished snap. Returns more seconds (3 at most), or 0.
    hold() { return 0; },

    // Every held frame, after the hold is worked out.
    // h: { stage, out, entry, taking, hv, changed }. Change h in place and
    // return true to drop any settle and turn under way.
    held(c, h) {
      const { s, r, ctx, inEyes, fresh, deadFor, hi, holder, last, dt, scale, o } = c;
      const out = h.out;
      const stripped = s.phase === "dead" && r && r.fumble && !ctx.replay && !inEyes;
      if (stripped && !loose && !fresh && deadFor < 0.2) {
        const m = hi.chest || [holder.x, holder.y, 1];
        const dir = turn(unit([out.at[0] - m[0], out.at[1] - m[1], 0], [0, 1, 0]), UP, seedOf(s.t, last.at[0]) % 2 ? 0.5 : -0.5);
        loose = { run: createStrip(last.at, dir, last.pose, out.at, GRAVITY), t0: deadFor - dt };
      }
      if (!(loose && stripped && deadFor - loose.t0 < STRIP)) return false;
      const q = loose.run.at(deadFor - loose.t0, out.at, out.size, scale);
      let qp = q.pose;
      if (q.share > 0) {
        // Whichever end is nearer goes into the grip.
        if (loose.flip === undefined) loose.flip = dot(qp.nose, out.pose.nose) < 0;
        qp = blendPose(loose.flip ? flipped(qp) : qp, out.pose, q.share);
      }
      h.stage = "fumble";
      h.out = { at: q.at, pose: qp, size: out.size };
      o.grip = q.share; o.far = 0.6 * (1 - q.share);
      if (q.landed) c.dirt = 0.4;
      h.entry = h.taking = null;
      return true;
    },
  };
}
