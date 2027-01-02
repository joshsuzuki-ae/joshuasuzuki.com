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
  // A back leaving the backfield on his route picks his own way past the
  // quarterback and the pocket (backfield-way.js).
  way: {
    on: true,
    live: true, // whether he looks again as he goes
    from: 2.5, // yards behind the line a man starts to count as a back
    wide: 7, // and either side of the ball
    out: 1.5, // yards past the line he is clear of the pocket
    side: 8, // or this far across
    first: 0.1, // seconds on his way before the first look
    every: 0.15, // seconds between looks
    look: 1.1, // seconds ahead he looks
    drift: 0.6, // seconds a body's present motion is carried on
    see: 0.04, // yards beyond touching at which he bends his way
    room: 0.16, // and beyond touching he aims for
    qb: 0.3, // beyond touching off the quarterback
    rest: 0.35, // seconds between changes of way
    most: 4, // changes of way at most
    shifts: [0.5, 0.8, 1.2, 1.7, 2.3],
    tries: 3,
    cost: 1.5, // what a yard off his way costs
    held: 0.2, // seconds held up before he finds another way
    early: 6, // tenths of a second before a hit no bend clears that he lays another way
    catch: 12, // yd/s per second he sheds what knocked him back
    gain: 0.8, // share of the present cost a new way must come in under
    late: 2.2, // seconds on his way after which a checkdown just gets out
  },
  // A track-driven man pushed off his track carries the offset and works
  // back to it.
  track: {
    on: true,
    least: 0.01, // yards off that count as a push
    back: 3, // share of the offset worked off each second
    most: 1.6, // yd/s at most while working back
    ease: 10, // yd/s per second that rate may change at
    due: 0.5, // seconds before an exchange by which he hurries back
    hurry: 4, // most times that pace he hurries at
    cap: 2.5, // yards off beyond which he is on another track
  },
  // Room kept round the quarterback.
  keep: {
    on: true,
    room: 1.25, // yards a teammate keeps off him once the ball is gone
    live: 1.05, // and an idle blocker while he holds it
    push: 2.2, // yd/s away per yard inside that
    most: 2.2, // yd/s at most
    acc: 9, // yd/s per second
    look: 0.6, // seconds ahead a teammate coming at him is seen
    bend: 2.4, // yd/s sideways at most going round him
    hitch: 0.25, // yards beyond touching inside which a pocket step stops short
  },
  // RPOs, zone reads and shovels.
  rpo: {
    on: true,
    gap: 1.0, // yards the back selling the run keeps off a body
    under: 0.85, // yards behind the quarterback he passes on an early keep
    room: 1.0, // yards off the back the crashing end pulls up
    give: 0.8, // share the shovel's end takes going round the man it is flipped to
  },
};

export const roomy = (state) => state.solid === 1 && ROOM.on;
// On the snap itself, once it is under way: never on a copy played out at the snap.
export const solidNow = (state) => !!state.backfield && ROOM.on;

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

// The offset `p` carries off his track, or null while nothing has moved
// him. `at` fills { x, y } with where the track had him a step ago.
const WAS = { x: 0, y: 0, hx: 0, hy: 1 };
export function carried(state, p, bx, by, dt, at, arg, t, due = Infinity) {
  const K = ROOM.track;
  if (!K.on || !solidNow(state) || !p.solid) return false;
  const all = state.backfield.off;
  let O = all[p.id];
  if (!O) {
    const S = p.solid;
    if (Math.abs(S.dvx) + Math.abs(S.dvy) < 0.05) return false;
  }
  at(arg, t - dt, WAS);
  const off = hypot(p.x - WAS.x, p.y - WAS.y);
  if (off > K.cap) {
    if (O) delete all[p.id];
    return false;
  }
  if (!O) {
    if (off < K.least) return false;
    O = all[p.id] = trackOff();
  }
  const left = due - t;
  const rate = left < K.due ? Math.min(K.hurry, 1 + (K.hurry - 1) * (1 - Math.max(0, left) / K.due)) : 1;
  if (!followTrack(p, O, WAS.x, WAS.y, bx, by, dt, rate)) delete all[p.id];
  if (p.kin) {
    p.kin.want = hypot(p.vx, p.vy);
    p.kin.asked = true;
  }
  return true;
}
