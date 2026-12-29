// The ball going into and out of hands: the snap's path, the catch that
// carries its speed into the grip, and the turn between two attitudes.
import { clamp, smooth, dot, length, sub, mix, along, unit, turn, square, carry, swing, angleAbout, angleBetween, endToward, cross, flipped, blendPose } from "./flight.js";
import { restHeight } from "./loose.js";

const TAU = Math.PI * 2;

// How far a gap has closed `u` (0..1) of the way through a settle that
// began moving at `v` (gap units per whole settle). A cubic that leaves
// with that speed and arrives at rest.
export const glide = (gap, v, u) => {
  const w = 1 - u;
  return gap * w * w * (1 + 2 * u) + v * u * w * w;
};

// A transition from where the ball was drawn to wherever it now belongs.
// Unlike a plain ease it keeps the speed the ball arrived with, so a
// caught ball drives on into the hands before it settles.
export function createSettle() {
  let g = null;
  return {
    get active() { return !!g; },
    cancel() { g = null; },
    // from, to: { at, pose, size } at `time`. vel: the ball's velocity
    // relative to `to`. rate: rad/s about from.pose.nose.
    // give: the furthest (yards) momentum may carry it past `to`.
    // place: false leaves position alone.
    start(time, from, to, { over = 0.16, vel = null, rate = 0, give = 0.12, place = true, turnOver = over, sizeOver = over } = {}) {
      const gap = place ? sub(from.at, to.at) : [0, 0, 0];
      let push = [0, 0, 0];
      if (place && vel) {
        // The push term peaks at 4/27 of v*over.
        const most = (give * 27) / 4 / over;
        const L = length(gap);
        // Speed straight at the target may be higher: it only closes the gap.
        const dir = L > 1e-4 ? [-gap[0] / L, -gap[1] / L, -gap[2] / L] : [0, 0, 0];
        const toward = dot(vel, dir), off = along(vel, dir, -toward);
        const lo = length(off), ko = lo > most ? most / lo : 1;
        const tw = clamp(toward, -most, Math.max(most, (3 * L) / over));
        push = [(dir[0] * tw + off[0] * ko) * over, (dir[1] * tw + off[1] * ko) * over, (dir[2] * tw + off[2] * ko) * over];
      }
      const p0 = endToward(from.pose, to.pose.nose);
      if (p0 !== from.pose) rate = -rate;
      rate = clamp(rate, -40, 40);
      const d = angleAbout(carry(p0.lace, p0.nose, to.pose.nose), to.pose.lace, to.pose.nose);
      let roll = d;
      if (Math.abs(rate) > 4) {
        const way = Math.sign(rate), ahead = (((d * way) % TAU) + TAU) % TAU;
        const limit = Math.min(0.8 * TAU, Math.max(1.2, Math.abs(rate) * turnOver * 0.6));
        roll = way * (ahead <= limit ? ahead : ahead - TAU);
      }
      const m = roll * rate > 0 ? clamp((rate * turnOver) / roll, 0, 3) * roll : 0;
      // The nose leaves its old line at once when the ball came in fast.
      g = { time, over, turnOver, sizeOver, gap, push, size: from.size - to.size, pose: p0, roll, m, quick: !!vel };
    },
    apply(time, to) {
      if (!g) return to;
      const t = Math.max(0, time - g.time), u = clamp(t / g.over), w = clamp(t / g.turnOver), z = clamp(t / g.sizeOver);
      if (u >= 1 && w >= 1 && (z >= 1 || Math.abs(g.size) < 1e-4)) { g = null; return to; }
      const at = [0, 1, 2].map((i) => to.at[i] + glide(g.gap[i], g.push[i], u));
      const k = g.quick ? 0.5 * smooth(w) + 0.5 * (1 - (1 - w) * (1 - w)) : smooth(w);
      const T = to.pose, nose = swing(g.pose.nose, T.nose, k);
      const now = angleAbout(carry(g.pose.lace, g.pose.nose, T.nose), T.lace, T.nose);
      const whole = now + TAU * Math.round((g.roll - now) / TAU);
      const rolled = smooth(w) * whole + g.m * w * (1 - w) * (1 - w);
      return { ...to, at, size: to.size + g.size * (1 - smooth(z)), pose: { nose, lace: square(nose, turn(carry(T.lace, T.nose, nose), nose, rolled - whole)) } };
    },
  };
}

// The attitude of a ball just taken. It keeps the line it came in on
// while its spin dies, then turns into the hold. Which end leads and where
// the laces stop are settled only once the hold itself has settled, since
// a closing grip swings through odd angles first.
// start(time, pose, rate, { over, wait, keep }). keep: share of the roll
// it stopped with that stays.
// apply(time, to) -> { pose, flip, roll } ; `done` once it has arrived.
export function createTake() {
  let g = null;
  return {
    get active() { return !!g; },
    cancel() { g = null; },
    start(time, from, rate, { over = 0.18, wait = 0.05, keep = 1, brake = 0.035 } = {}) {
      g = { time, from, rate: clamp(rate, -40, 40), over, wait, keep, brake, flip: null, roll: 0, last: from.nose };
    },
    apply(time, to) {
      const t = Math.max(0, time - g.time), u = clamp((t - g.wait) / (g.over - g.wait));
      const whole = g.rate * g.brake, coast = whole * (1 - Math.exp(-t / g.brake));
      const came = { nose: g.from.nose, lace: turn(g.from.lace, g.from.nose, coast) };
      if (g.flip === null) {
        if (u <= 0) return { pose: came, flip: false, roll: 0, done: false };
        g.flip = dot(came.nose, to.nose) < 0;
        const T = g.flip ? flipped(to) : to;
        const stop = carry(turn(g.from.lace, g.from.nose, whole), g.from.nose, T.nose);
        g.roll = angleAbout(T.lace, stop, T.nose) * g.keep;
        g.turn = -angleAbout(T.lace, stop, T.nose) * (1 - g.keep);
      }
      let T = g.flip ? flipped(to) : to;
      if (dot(T.nose, g.last) < -0.5) { g.flip = !g.flip; g.roll = -g.roll; g.turn = -g.turn; T = flipped(T); }
      const goal = g.roll ? { nose: T.nose, lace: turn(T.lace, T.nose, g.roll) } : T;
      let out = goal;
      if (u < 1) {
        const k = smooth(u), nose = swing(came.nose, T.nose, k);
        const stop = carry(turn(g.from.lace, g.from.nose, whole), g.from.nose, T.nose);
        const d = angleAbout(stop, goal.lace, T.nose);
        // The same way round all the way through.
        g.turn = d + TAU * Math.round((g.turn - d) / TAU);
        out = { nose, lace: square(nose, turn(carry(goal.lace, T.nose, nose), nose, -g.turn * (1 - k) + (coast - whole))) };
      }
      out = { pose: out, flip: g.flip, roll: g.roll, done: u >= 1 };
      g.last = out.pose.nose;
      if (u >= 1) g = null;
      return out;
    },
  };
}

// ------------------------------------------------------------------ snap

// A point on the snap from `from` to `to`, `k` (0..1) of the way through
// `T` seconds. A long snap flies a true ballistic arc; a hand-to-hand
// exchange under center swings up and back.
export function snapPoint(from, to, k, T, under = false, g = 10.73) {
  const u = clamp(k);
  if (under) {
    // Back through the legs first, then up into the hands.
    const e = u * (0.9 + 0.1 * u);
    const p = mix(from, to, e);
    p[2] = from[2] + (to[2] - from[2]) * e * (0.75 + 0.25 * e);
    return p;
  }
  const p = mix(from, to, u);
  p[2] += 0.5 * g * T * T * u * (1 - u) * 1.25;
  return p;
}
export function snapVel(from, to, k, T, under = false) {
  const e = 0.02, a = clamp(k - e, 0, 1 - 2 * e);
  const d = sub(snapPoint(from, to, a + 2 * e, T, under), snapPoint(from, to, a, T, under));
  return d.map((x) => x / (2 * e * T));
}

// A long snap seen through the quarterback's own eyes. It comes straight
// back at the middle of his chest, high enough to stay in the picture,
// and only turns into the hands over the last stretch. `chest`: that spot.
export function eyesSnapPoint(from, chest, to, k, T, g = 10.73) {
  const u = clamp(k), end = mix(chest, to, smooth((u - 0.6) / 0.4));
  const p = mix(from, end, u);
  // Leaves the ground quickly and flattens out on the way in.
  p[2] = from[2] + (end[2] - from[2]) * (u * (1.5 - 0.5 * u)) + 0.5 * g * T * T * u * (1 - u) * 0.6;
  return p;
}
export function eyesSnapVel(from, chest, to, k, T, g = 10.73) {
  const e = 0.02, a = clamp(k - e, 0, 1 - 2 * e);
  const d = sub(eyesSnapPoint(from, chest, to, a + 2 * e, T, g), eyesSnapPoint(from, chest, to, a, T, g));
  return d.map((x) => x / (2 * e * T));
}

// Follows a moving target for a flight that must end on it: loosely at
// first, so a swinging hand does not bend the path, exactly at the end.
export function createAim() {
  let a = null;
  return {
    reset() { a = null; },
    // rel: target relative to a steady anchor. k: progress 0..1.
    // tight: follow it closely from the start, for a short exchange.
    step(rel, k, dt, tight = false) {
      if (!a) a = rel.slice();
      else {
        const f = 1 - Math.exp(-dt * ((tight ? 30 : 6) + 30 * k * k));
        a = mix(a, rel, f);
      }
      return mix(a, rel, tight ? smooth((k - 0.2) / 0.75) : smooth((k - 0.55) / 0.4));
    },
  };
}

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

// ---------------------------------------------------------------- sizing

// Share (0..1) of the way from held size to flying size, `t` seconds into
// a flight of `span` seconds. It comes back down before it is caught.
export function growShare(t, span, { up = 0.3, down = 0.18 } = {}) {
  const a = Math.min(up, span * 0.5), b = Math.min(down, span * 0.5);
  // A very short throw never has time to grow all the way.
  return smooth(t / a) * smooth((span - t) / b) * smooth(span / 0.5);
}

// Drawn length of a ball thrown from the viewer's own hand, `away` yards
// off. It grows as it recedes, slower than distance takes it away, so on
// screen it shrinks steadily and never swells.
export function eyesSize(held, full, away, near = 1.2, rate = 0.95) {
  if (full <= held) return held;
  const top = Math.log(full / held), x = rate * Math.log(Math.max(away, near) / near);
  const e = Math.min(0.3, top * 0.3), k = Math.min(0.35, top * 0.35);
  let y = x < 2 * e ? (x * x) / (4 * e) : x - e;
  if (y > top - k) {
    const t = (y - (top - k)) / (2 * k);
    y = t >= 1 ? top : top - k + 2 * k * (t - (t * t) / 2);
  }
  return held * Math.exp(y);
}

// Length that keeps a far ball readable: past the distance where `size`
// would be `px` pixels long it shrinks on screen at `keep` of the true
// rate, up to `most` times its size. perYard: pixels per yard at one yard.
export function floorSize(size, away, perYard, px, most = 1.6, keep = 0.35) {
  if (!(perYard > 0) || !(away > 0)) return size;
  const seen = (size * perYard) / away;
  if (seen >= px) return size;
  // Eases in, and levels off toward `most` without a corner.
  const x = Math.log(px / seen) * (1 - keep), top = Math.log(most);
  const y = (x * x) / (x + 0.15);
  return size * Math.exp(top * Math.tanh(y / top));
}

// How far to bend the end of a flight toward hands `gap` away from it.
// Small gaps close most of the way; a ball well out of reach flies on.
export function reachBend(gap, most = 0.6) {
  const L = length(gap);
  if (L < 1e-6) return [0, 0, 0];
  const k = ((most * Math.tanh(L / most)) / L) * (1 - smooth((L - most * 1.3) / most));
  return [gap[0] * k, gap[1] * k, gap[2] * k];
}
// How much of the bend goes to a defender contesting the catch, from how
// far (yards) he and the receiver will be from where the ball comes down.
// Whoever is nearer gets more of it; nobody gets all of it while both are
// there, so the flight gives nothing away.
export function contestShare(mine, his) {
  return smooth((mine - his + 0.5) / 1.0) * 0.85 * (1 - smooth((his - 0.8) / 0.6));
}
// Share of that bend `left` seconds before arrival, over `over` seconds.
export const bendShare = (left, over) => { const u = clamp(1 - left / over); return u * u * (1.5 - 0.5 * u); };

// The camera's frame from its forward vector.
export function viewFrame(fwd) {
  const f = unit(fwd);
  let r = cross(f, [0, 0, 1]);
  r = length(r) > 1e-6 ? unit(r) : [1, 0, 0];
  return { f, r, u: cross(r, f) };
}

// Through the wind-up the ball comes round from how it was held onto the
// line of the throw, the nearer end leading. The hand may swing right
// round on the way, so the ball takes only a share of that swing with it.
// step(live, line, w, dt) -> { pose, phase }. The pose returned is labelled
// with the end that will lead as its nose; phase is its roll about line.nose.
export function createWindup(from) {
  let q = null, was = null, lean = null;
  return {
    step(live, line, w, dt = 1) {
      if (!q) { q = endToward(from, line.nose); was = endToward(live, q.nose); lean = q; }
      was = endToward(live, was.nose);
      // Lean part of the way with the hand, never more than a little.
      const a = angleBetween(q.nose, was.nose), most = Math.min(0.5, 0.6 / Math.max(a, 1e-3));
      const nose = swing(q.nose, was.nose, most);
      lean = blendPose(lean, { nose, lace: carry(q.lace, q.nose, nose) }, 1 - Math.exp(-dt * 40));
      const phase = angleAbout(line.lace, carry(lean.lace, lean.nose, line.nose), line.nose);
      return { pose: blendPose(lean, { nose: line.nose, lace: turn(line.lace, line.nose, phase) }, w), phase };
    },
  };
}
