// Room in the backfield once bodies are solid: the tuning every backfield
// module reads, and how a man driven along a laid track takes a deflection.

import { hypot } from "./math.js";

export const ROOM = {
  on: true,
  // The faking back's way out through the line, planned at the snap.
  lane: {
    room: 0.85, // yards he would like from a lineman or rusher
    qb: 1.0, // and from the quarterback
    mate: 1.0, // and from a teammate running a route
    span: 1.8, // seconds past the fake looked at
    hit: 40, // what a yard inside that room costs
    move: 0.35, // what a yard off his drawn way costs
    end: 1.2, // and a yard his spot moves
    late: 0.6, // and a yard his way grows
    lat: 7, // sideways pull he bends out of a gap with
    tries: 7, // ways checked by running them
    shifts: [0.6, 1, 1.5, 2.1, 2.8],
  },
  // A track-driven man pushed off his track carries the offset and works
  // back to it.
  track: {
    least: 0.004, // yards off that count as a push
    back: 3, // share of the offset worked off each second
    most: 1.6, // yd/s at most while working back
    ease: 10, // yd/s per second that rate may change at
  },
};

export const roomy = (state) => state.solid === 1 && ROOM.on;

// Velocity that takes `p` from where his track had him at the last step
// (ax, ay) to where it has him now (bx, by). An offset left by a push is
// carried in `O` ({ x, y, vx, vy }) and worked off at `rate` times the
// usual pace. Returns the offset's size.
export function followTrack(p, O, ax, ay, bx, by, dt, rate = 1) {
  const K = ROOM.track;
  const ox = p.x - ax;
  const oy = p.y - ay;
  const off = hypot(ox, oy);
  const tvx = (bx - ax) / dt;
  const tvy = (by - ay) / dt;
  if (off < K.least && !O.vx && !O.vy) {
    O.x = O.y = 0;
    p.vx = (bx - p.x) / dt;
    p.vy = (by - p.y) / dt;
    return 0;
  }
  const want = Math.min(K.most * rate, off * K.back * rate);
  const wx = off > 1e-6 ? (-ox / off) * want : 0;
  const wy = off > 1e-6 ? (-oy / off) * want : 0;
  let ex = wx - O.vx;
  let ey = wy - O.vy;
  const e = hypot(ex, ey);
  const lim = K.ease * Math.max(1, rate) * dt;
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  O.vx += ex;
  O.vy += ey;
  // Never past the track.
  if (hypot(O.vx, O.vy) * dt >= off) {
    O.vx = -ox / dt;
    O.vy = -oy / dt;
  }
  O.x = ox + O.vx * dt;
  O.y = oy + O.vy * dt;
  p.vx = tvx + O.vx;
  p.vy = tvy + O.vy;
  if (off < K.least) O.vx = O.vy = 0;
  return off;
}

export const trackOff = () => ({ x: 0, y: 0, vx: 0, vy: 0 });
