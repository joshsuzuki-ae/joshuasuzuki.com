// What first person's live cameras do differently once the player has run
// the quarterback himself under setup.freeScramble (state.free). Nothing
// here acts on a snap nobody steered. No DOM or WebGL here.
import { END_LINE_OWN } from "../../../js/sim/field.js";
import { freeOn } from "../../../js/sim/free-scramble.js";
import { clamp, smooth, tanOf, trackSet } from "./track.js";

// ------------------------------------------------------------ out of the drop

// Steered out of an under-center drop before it has carried him back to
// where the view waits, the view stays there for the frame his body comes
// back into the picture. The page then closes that gap itself (app.eyeOff
// in main.js). Whatever gap is left after that is closed here at the same
// pace. `wait` is the longest the view holds for the world to answer. If
// his body was in the picture already, there is nothing to wait for.
export const BREAK = Object.freeze({ pace: 10, wait: 0.1, least: 0.01, most: 3 });
const breaks = new WeakMap();

// The engine ends the drop a step before it first moves him.
function brokeOut(s) {
  if (s.free) return true;
  const mv = s.moveInput;
  return freeOn(s) && !!mv && !!mv.manual && !!(mv.x || mv.y) && !!s.drop && s.t < s.drop.setTime;
}

// Called each frame the view is held back behind his drop. `y` is where it
// is held, `was` where his eyes would have had it.
export function heldBack(view, s, y, was) {
  if (!freeOn(s) || !s.offense) return;
  const b = breaks.get(view);
  // Whether the page hides his body (hideQb in main.js).
  const hid = b && b.of === s.offense && b.hid ? y < s.qb.y - 0.05 : s.t < 0.1 && y < s.qb.y - 0.25;
  breaks.set(view, { of: s.offense, y, was, hid, held: was - y > BREAK.least, at: null, eye: null, gap: 0, t: s.t });
}

// Called each frame it is not. Moves `out` back by what is left of the gap.
export function letGo(view, s, ctx, out) {
  const b = breaks.get(view);
  if (!b) return out;
  const drop = () => {
    breaks.delete(view);
    return out;
  };
  if (!b.held || b.of !== s.offense || view.snapped || ctx.taped || s.phase !== "live" || s.qbRunner || s.t < b.t) return drop();
  const eye = ctx.eye;
  if (b.at === null) {
    if (!brokeOut(s) || !(out.y - b.y > BREAK.least) || out.y - b.y > BREAK.most) return drop();
    b.at = s.t;
    if (eye && !b.hid) b.gap = clamp(b.was - b.y, 0, BREAK.most);
    else {
      b.t = s.t;
      b.eye = eye ? [eye[0], eye[1], eye[2]] : null;
      b.gap = -1;
      out.y = b.y;
      return out;
    }
  }
  if (b.gap < 0) {
    // The world has yet to say where his eyes are.
    if (eye && b.eye && eye[0] === b.eye[0] && eye[1] === b.eye[1] && eye[2] === b.eye[2] && s.t - b.at < BREAK.wait) {
      b.t = s.t;
      out.y = Math.min(out.y, b.y);
      return out;
    }
    b.gap = clamp(out.y - b.y, 0, BREAK.most);
    b.t = s.t;
  }
  b.gap *= Math.exp(-Math.max(0, s.t - b.t) * BREAK.pace);
  b.t = s.t;
  if (b.gap < 1e-3) return drop();
  out.y -= b.gap;
  return out;
}

// ------------------------------------------------------------ the throw

// On a snap he steered the world carries along a camera that stood within
// 3 yd of his eyes a frame ago (seatedWithin() in gameday/interpolate.js).
// At a scramble he covers more than 0.2 yd in a slow frame, so where the
// view was last seated is kept.
const seats = new WeakMap();

// Called each frame he holds the ball: `out` is where the view goes.
export function seat(view, s, ctx, out) {
  if (ctx.eye && !ctx.taped && Math.hypot(out.x - ctx.eye[0], out.y - ctx.eye[1]) <= 3) seats.set(view, { of: s.offense, x: out.x, y: out.y });
  else seats.delete(view);
}

// Whether the view stood on his eyes when last placed, so that any gap to
// them now is only the ground they have covered since.
export function wasSeated(view, s, ctx) {
  const at = seats.get(view);
  seats.delete(view);
  return !!at && !!s.free && !!ctx.eye && at.of === s.offense && Math.hypot(view.x - at.x, view.y - at.y) < 1e-6;
}

// ------------------------------------------------------------ the film camera

// The live film camera stands still while he is in the pocket. When he runs
// toward the bottom or a side of its picture it goes with him, just far
// enough to keep his feet `low` under the middle and `side` across it (1 is
// the edge). `knee` yards either side of that ease the move in. `come` is
// the seconds it takes to catch up with a man already that far out. Over
// the last `stop` yards before his own end line stops him it slows to rest.
export const ROOM = Object.freeze({ low: 0.84, side: 0.9, knee: 2.5, sideKnee: 3, come: 0.4, stop: 3.6, ahead: 0.2 });

const over = (d, k) => (d >= k ? d : d <= -k ? 0 : ((d + k) * (d + k)) / (4 * k));

// Whether he still has the ball, or lost it himself.
const his = (s) => !!s.free && !!s.qb && Number.isFinite(s.qb.x) && Number.isFinite(s.qb.y) && (s.phase === "live" || (s.phase === "dead" && !s.throwInfo && !(s.carrier && s.carrier !== s.qb.id)));

// Moves the film camera `out` (looking downfield) to keep him in view.
// `floor` is the furthest back it may stand; past that it tips down.
export function keepInFilm(s, ctx, out, floor = -Infinity) {
  if (!his(s)) return out;
  // (Over the tape it glides after him, so it aims a little ahead.)
  const lead = s.phase !== "live" || !ctx.glide ? 0 : ctx.taped ? ROOM.ahead : clamp(ctx.lead || 0, 0, 0.05);
  const t = s.t + (ctx.taped ? 0 : lead);
  const w = ctx.taped ? 1 : smooth((t - s.free.since) / ROOM.come);
  if (!(w > 0)) return out;
  const x = s.qb.x + (s.qb.vx || 0) * lead;
  const y = Math.max(Math.min(s.qb.y, LAST), s.qb.y + (s.qb.vy || 0) * lead);
  if (ridesWith(s, ctx)) {
    // How fast that carries the camera, for the chase to take over.
    const h = 0.05;
    const was = place({ x: out.x, y: out.y, z: out.z, pitch: out.pitch, fov: out.fov }, ctx, x - (s.qb.vx || 0) * h, y - (s.qb.vy || 0) * h, w, floor);
    place(out, ctx, x, y, w, floor);
    if (s.offense) rides.set(s.offense, { t, x: out.x, y: out.y, vx: (out.x - was.x) / h, vy: (out.y - was.y) / h });
    return out;
  }
  return place(out, ctx, x, y, w, floor);
}

const LAST = END_LINE_OWN + 0.5; // where the engine stops him
const rides = new WeakMap();
// The chase (chase.js) sets off at the pace the camera was riding with him.
// `dt` is real seconds, which in slow motion is more than the play moved on.
export function rideOn(f, view, s, ctx, dt) {
  const r = s.free && s.offense ? rides.get(s.offense) : null;
  if (!r) return;
  rides.delete(s.offense);
  const gone = s.t + clamp(ctx.lead || 0, 0, 0.05) - r.t;
  if (gone < 0 || gone > 0.1 || Math.hypot(view.x - r.x, view.y - r.y) > 0.01) return;
  const k = gone > 0 && dt > 0 ? Math.min(1, gone / dt) : 1;
  trackSet(f.fx, view.x, clamp(r.vx, -10, 10) * k);
  trackSet(f.fy, view.y, clamp(r.vy, -10, 10) * k);
}

function place(out, ctx, x, y, w, floor) {
  const into = clamp(LAST + ROOM.stop - y, 0, ROOM.stop);
  const deep = y + (into * into * into) / (3 * ROOM.stop * ROOM.stop);
  const tv = tanOf(out.fov);
  const low = clamp(ROOM.low - 2 * clamp(ctx.under || 0, 0, 0.4), 0.1, ROOM.low);
  const below = Math.atan(low * tv);
  const reach = out.z / Math.tan(Math.min(1.5, -out.pitch + below));
  const back = w * over(out.y + reach - deep, ROOM.knee);
  if (back > 0) {
    const edge = out.y + reach - back;
    out.y = Math.max(Math.min(floor, out.y), out.y - back);
    const want = Math.atan2(out.z, Math.max(1, edge - out.y)) - below;
    if (want > -out.pitch + 1e-9) out.pitch = Math.max(-1.3, -want);
  }
  const aspect = ctx.aspect > 0 ? ctx.aspect : 16 / 9;
  const depth = Math.max(5, (y - out.y) * Math.cos(out.pitch) - out.z * Math.sin(out.pitch));
  const half = ROOM.side * tv * aspect * depth;
  const off = x - out.x;
  out.x += w * Math.sign(off) * over(Math.abs(off) - half, ROOM.sideKnee);
  return out;
}

// Whether the film camera goes with him at once while he aims: its place
// then hangs on his alone, so it neither trails him nor jumps on a pause.
export const ridesWith = (s, ctx) => !!s.free && s.phase === "live" && !s.qbRunner && !ctx.taped && !ctx.film;
