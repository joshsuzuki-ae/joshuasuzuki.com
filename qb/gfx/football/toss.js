// A handoff too long to be a hand-to-hand exchange: an RPO audibled to
// from under center, or G pressed before the back has come to the mesh.
// The simulation gives the ball at once. In First Person it is drawn
// tossed across, so it does not jump several yards in one frame.
import { clamp, smooth, dot, sub, mix, unit, turn, flipped, blendPose } from "./flight.js";
import { gapOf } from "./stage.js";

export const LONG = 3; // yards; shorter handoffs are eased as before
const ROOM = 0.6; // yards kept between the toss and the viewer's eye

// Whether the ball now coming to `c.who` is a handoff from the quarterback.
function handedOff(c) {
  const { f, s, qb, holder, last } = c;
  if (!f.steadyEye || c.staged || !qb || !holder || c.who === qb.id || holder.side !== qb.side) return false;
  if (!(s.run || s.rpoGave) || s.throwInfo) return false;
  return last.stage === `hold:${qb.id}` || last.stage === "snap" || last.stage === "set";
}

// Whether a ball coming straight from the snap is such a handoff.
export const tossed = (c, to) => handedOff(c) && gapOf(c.last.at, to.at) >= LONG;

// How far to bow the path out sideways so that it goes round the eye.
// `past`: the path goes by the viewer.
function bowRound(c, from, to) {
  const bow = { x: 0, y: 0, at: 0.5, past: false };
  if (c.eyesId === null) return bow;
  const E = c.view.at, way = sub(to, from), L = Math.hypot(way[0], way[1]) || 1;
  const ux = way[0] / L, uy = way[1] / L;
  const at = clamp(((E[0] - from[0]) * ux + (E[1] - from[1]) * uy) / L);
  if (at <= 0.02 || at >= 0.98) return bow;
  const p = mix(from, to, at), want = Math.min(ROOM * c.scale, gapOf(from, E));
  const up = p[2] - E[2];
  bow.past = Math.hypot(p[0] - E[0], p[1] - E[1]) < c.scale;
  if (Math.abs(up) >= want) return bow;
  const off = (p[0] - E[0]) * -uy + (p[1] - E[1]) * ux;
  const need = Math.sqrt(want * want - up * up) - Math.abs(off);
  if (need <= 0) return bow;
  const side = off < 0 ? -1 : 1;
  // Spread over enough of the way that it does not dart aside.
  return { x: -uy * side * need, y: ux * side * need, at: clamp(at, 0.15, 0.85), past: true };
}

export function createToss() {
  let toss = null;

  function begin(c, to) {
    const from = c.last, gap = gapOf(from.at, to.at);
    if (gap < LONG) return null;
    const T = clamp(0.2 + 0.04 * gap, 0.3, 0.45);
    const way = unit([to.at[0] - from.at[0], to.at[1] - from.at[1], 0]), bow = bowRound(c, from.at, to.at);
    return {
      stage: `hold:${c.who}`, t0: c.now - c.dt, T, from: from.at, size: from.size, eyes: !!from.inEyes,
      // Loftier than true gravity would make so short a flight, to read as
      // a toss. Going by the viewer it stays down at the hip.
      lift: bow.past ? 0.1 * c.scale : clamp(0.1 * gap, 0.3, 0.5) * c.scale,
      pose: dot(from.pose.nose, to.pose.nose) < 0 ? flipped(from.pose) : from.pose,
      axis: [way[1], -way[0], 0],
      bow,
    };
  }

  return {
    reset() { toss = null; },
    // Every held frame, as exchange.js held().
    held(c, h) {
      if (c.fresh) toss = null;
      else if (h.changed) toss = handedOff(c) ? begin(c, h.out) : null;
      if (!toss) return;
      const t = c.now - toss.t0, u = clamp(t / toss.T);
      if (u >= 1 || h.stage !== toss.stage) {
        toss = null;
        return;
      }
      h.entry = h.taking = null;
      h.cancel = true;
      const to = h.out, b = toss.bow;
      const at = mix(toss.from, to.at, u);
      at[2] += 4 * toss.lift * u * (1 - u);
      const w = smooth(u < b.at ? u / b.at : (1 - u) / (1 - b.at));
      at[0] += b.x * w; at[1] += b.y * w;
      // Half a turn end over end: it lands looking the same as in the grip.
      const p = blendPose(toss.pose, to.pose, smooth(u)), a = Math.PI * (0.5 * u + 0.5 * smooth(u));
      const pose = { nose: turn(p.nose, toss.axis, a), lace: turn(p.lace, toss.axis, a) };
      const k = toss.eyes ? 1 - (1 - u) * (1 - u) : smooth(u);
      h.out = { at, pose, size: toss.size + (to.size - toss.size) * k };
      c.o.grip = smooth((u - 0.85) / 0.15);
      c.o.eyes = toss.eyes ? 1 - smooth(t / 0.1) : 0;
      if (c.dt > 1e-5) c.o.vel = sub(at, c.last.at).map((v) => v / c.dt);
    },
  };
}
