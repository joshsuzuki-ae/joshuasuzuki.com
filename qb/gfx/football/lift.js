// How far a thrown ball's arc is drawn above the simulated one when the
// players are drawn larger than life, as QB1 does on narrow screens.
// The ball (stage.js) and the hands that go for it
// (anim/layers/catch/flight.js) both read it here.
//
// Each end of the arc rises with the figures, so the ball leaves and
// arrives at the same place on the body as at true size. In between the
// lift runs from one end to the other and the arc stays one true
// parabola. Short throws keep their bulge. High ones give up to the
// whole lift back out of theirs, so their tops stay where the camera,
// which frames the simulated arc, expects them.
//
// It reads only the shape of the throw and the figure scale.

// Yards of bulge a throw keeps untouched, and the share of the rest it
// may give back.
const KEPT = 3, GIVE = 0.3;

// heightAt(ball, t): the simulated height `t` seconds into the flight.
// Returns { scale, at(t), vel(t) }, or null at true size, where callers
// keep their own numbers untouched.
//   at(t)   yards added `t` seconds into the flight
//   vel(t)  yards a second added to the upward speed then
// Past the end of the flight it carries straight on.
export function arcLift(ball, scale, heightAt) {
  if (!(scale > 0) || scale === 1 || !(ball.T > 0)) return null;
  const T = ball.T, z0 = heightAt(ball, 0), z1 = heightAt(ball, T);
  const more = scale - 1, from = more * z0, to = more * z1;
  const bulge = heightAt(ball, T / 2) - (z0 + z1) / 2;
  if (!Number.isFinite(from + to + bulge)) return null;
  const rate = (to - from) / T;
  const give = Math.max(0, Math.min((from + to) / 2, GIVE * (bulge - KEPT)));
  const c = (4 * give) / (T * T);
  const vel = (t) => rate - c * (T - 2 * Math.min(t, T));
  return {
    scale,
    at: (t) => (t <= T ? from + rate * t - c * t * (T - t) : to + vel(T) * (t - T)),
    vel,
  };
}

// `arc` (a ballistic() arc) raised by `lift`.
export function liftArc(arc, lift) {
  if (!lift) return arc;
  return {
    T: arc.T,
    lift,
    at(t) { const p = arc.at(t); p[2] += lift.at(t); return p; },
    vel(t) { const v = arc.vel(t); v[2] += lift.vel(t); return v; },
  };
}
