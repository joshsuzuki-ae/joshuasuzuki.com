// Carrying the ball smoothly from one holder, or one stage of play, into
// the next: the gap in place, size and attitude closes over a short time
// while any spin it had dies away.
import { angleAbout, braked, carry, clamp, endToward, mix, smooth, sub, swing, turn } from "./flight.js";

export function createHandover() {
  let g = null;
  return {
    get active() {
      return !!g;
    },
    // from, to: { at: [x,y,z], pose, size }. time: now; over: seconds.
    // rate: signed rad/s it was turning about from.pose.nose.
    // relabel: count whichever end of `from` is nearer as its nose. `rate`
    // is still measured about from.pose.nose.
    // place: false leaves position alone.
    start(time, from, to, { over = 0.16, rate = 0, relabel = true, place = true } = {}) {
      const start = relabel ? endToward(from.pose, to.pose.nose) : from.pose;
      if (start !== from.pose) rate = -rate;
      // The roll is settled once, so it cannot change its mind halfway.
      // A spinning ball goes on round the way it was turning unless that
      // is much too far for the time it has.
      const d = angleAbout(carry(start.lace, start.nose, to.pose.nose), to.pose.lace, to.pose.nose);
      const TAU = Math.PI * 2;
      rate = clamp(rate, -40, 40);
      let roll = d;
      if (Math.abs(rate) > 4) {
        const way = Math.sign(rate);
        const ahead = (((d * way) % TAU) + TAU) % TAU;
        const limit = Math.min(0.75 * TAU, Math.max(braked(Math.abs(rate), 1e3) * 1.6, Math.abs(rate) * over * 0.8));
        roll = way * (ahead <= limit ? ahead : ahead - TAU);
      }
      // How fast it sets off, held where the curve neither runs back nor
      // overshoots.
      const m = roll * rate > 0 ? clamp((rate * over) / roll, 0, 3) * roll : 0;
      g = { time, over, gap: place ? sub(from.at, to.at) : [0, 0, 0], size: from.size - to.size, pose: start, roll, m };
    },
    cancel() {
      g = null;
    },
    // `to` moved back toward where the ball came from.
    apply(time, to) {
      if (!g) return to;
      const t = Math.max(0, time - g.time);
      const k = smooth(t / g.over);
      const target = to.pose;
      if (k >= 1) {
        g = null;
        return to;
      }
      const back = [to.at[0] + g.gap[0], to.at[1] + g.gap[1], to.at[2] + g.gap[2]];
      const u = t / g.over;
      const nose = swing(g.pose.nose, target.nose, k);
      // Measured the same way as in start(), then laid on from the target.
      const now = angleAbout(carry(g.pose.lace, g.pose.nose, target.nose), target.lace, target.nose);
      const whole = now + Math.PI * 2 * Math.round((g.roll - now) / (Math.PI * 2));
      // A cubic that leaves near the spin it had and arrives still.
      const rolled = k * whole + g.m * u * (1 - u) * (1 - u);
      const turned = { nose, lace: turn(carry(target.lace, target.nose, nose), nose, rolled - whole) };
      return { ...to, at: mix(back, to.at, k), size: to.size + g.size * (1 - k), pose: turned };
    },
  };
}
