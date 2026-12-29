// Lays the game's football in the hands as the pose holds it. ball.js still
// decides where the ball is in every stage of play, how large it is and how
// it flies. While hands hold it, this seats it on the rig's socket and eases
// the changes with the football's own handover.
import { createHandover } from "../football/handover.js";
import { pose as poseOf, endToward, flipped, blendPose, angleAbout, angleBetween, turn, carry, braked, smooth, clamp, dot } from "../football/flight.js";

const GAP = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// The turner, without three.js.
// step({ key, game, held, dt, cut, eyes }) -> { at, pose, size } or null to
// leave the game's ball alone.
//   key: "hold:<who>", "wind" or any other name of the stage. held: { at, pose, size } of the socket, or
//   null. For "wind" it is the thrower's hand and `wind` runs 0..1.
export function createSeating() {
  const glide = createHandover();
  let last = null, now = 0, flip = false, roll = 0, from = null;
  return {
    step({ key, game, held, dt, cut = false, eyes = false, caught = false, wind = 0 }) {
      now += dt;
      if (!game) { last = null; glide.cancel(); return null; }
      const fresh = cut || !last;
      if (fresh) glide.cancel();
      const changed = !fresh && key !== last.key;
      let out = game, mine = false;
      if (held && key.startsWith("hold:")) {
        mine = true;
        if (fresh || changed) {
          const came = changed ? last.pose : held.pose;
          flip = changed && dot(came.nose, held.pose.nose) < 0;
          roll = 0;
          if (!eyes && caught && changed) {
            const to = flip ? flipped(held.pose) : held.pose;
            const rate = dot(came.nose, to.nose) < 0 ? -last.rate : last.rate;
            roll = angleAbout(to.lace, carry(came.lace, came.nose, to.nose), to.nose) + braked(clamp(rate, -40, 40), 1);
          }
        } else if (last.ref) {
          const cur = flip ? flipped(held.pose) : held.pose;
          if (angleBetween(cur.nose, last.ref) > 2) flip = !flip;
        }
        const to = flip ? flipped(held.pose) : held.pose, pose = roll ? { nose: to.nose, lace: turn(to.lace, to.nose, roll) } : to;
        out = { at: held.at, pose, size: game.size, ref: to.nose };
        if (changed) {
          const g = GAP(last.at, out.at);
          glide.start(now, last, out, { over: clamp(0.12 + g / 6, 0.16, 0.28), rate: last.rate, place: g < 3 });
        }
        const ref = out.ref;
        out = { ...glide.apply(now, out), ref };
      } else if (held && key === "wind") {
        mine = true;
        if (changed || fresh) from = changed ? last.pose : held.pose;
        out = { at: held.at, size: game.size, pose: blendPose(endToward(from, game.pose.nose), game.pose, smooth(wind)) };
      } else {
        if (changed && last.mine) glide.start(now, last, game, { over: 0.14, place: false });
        if (glide.active) { out = glide.apply(now, game); mine = true; }
      }
      const g0 = last && last.game;
      let rate = last ? last.rate : 0;
      if (fresh || changed) rate = 0;
      else if (dt > 1e-5) rate = changed ? 0 : angleAbout(carry(g0.lace, g0.nose, game.pose.nose), game.pose.lace, game.pose.nose) / dt;
      last = { key, game: game.pose, at: out.at, pose: out.pose, size: out.size, rate, mine: !!held, ref: out.ref || null };
      return mine ? { at: out.at, pose: poseOf(out.pose.nose, out.pose.lace), size: out.size } : null;
    },
  };
}
