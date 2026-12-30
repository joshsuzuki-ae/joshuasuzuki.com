// What every stage of the new renderer's ball motion shares.
//
// Each stage module gets `c`, this frame as anim/ball.js read it:
//   f, d, view        the caller's frame, what core.update(f) returned, viewOf()
//   s, b, r, ctx      the play, its ball, its result, the driver's context
//   info, holder, who, hi, qb, eyesId, inEyes
//   now, dt, lead, el, deadFor, tape, staged, tail, spot, sn, hiddenQb
//   fresh, broken     a cut; a cut that drops everything carried over
//   last              what was drawn last frame, or null
//   scale, ballK, full, eyesBall
//   item(id), man(id), gripOf(id, h), velOf(id), away(p), readable(size, p, eyes)
//   o                 extras for the look: flying, snapping, rate, vel, far,
//                     eyes, grip, trail, hands (palms to shade with, optional)
//   dirt              0..1, carried from frame to frame
// A stage that draws returns { stage, out: { at, pose, size }, entry, taking }.
// `entry` goes to createSettle().start() when the stage changes, or on
// any frame when entry.again is set. c.under: the snap is under center.
// c.outcome: in a First Person replay, the finished play's result.
// A held frame's `h.cancel` drops any settle and turn under way.
//
// Files in this folder import only each other. What the game knows comes
// in through `game`, which anim/ball.js fills in.
import { length, sub, mix, pose, ballistic } from "./flight.js";
import { seedOf, roughness, throwStyle } from "./spiral.js";
import { arcLift, liftArc } from "./lift.js";

// The same as js/sim/field.js.
export const GRAVITY = 10.73;
export const FIELD_WIDTH = 160 / 3;
export const END_LINE_OWN = -10, END_LINE_OPP = 110;
// ballHeightAt, isFlip, releaseLag, deadBall, snapDuration, catchBent,
// catchEased, drawnFlight, takerOf, ballHolder, downedWith, wonBy,
// whoFalls, centerSpot, snapBall (from js/sim/ball.js and js/gameday/).
export const game = {};
export const bindGame = (fns) => Object.assign(game, fns);
export const LENGTH = 0.31;
export const UP = [0, 0, 1];
export const SET = pose([0, 0.94, -0.34], UP);
export const FLAT = pose([0, 1, 0], UP);
// Just inside the stadium wall, which stands 13–14 yd off the field.
export const BOUNDS = [-12, FIELD_WIDTH + 12, END_LINE_OWN - 13, END_LINE_OPP + 13, 23];
export const TINTS = { bullet: 0xffffff, touch: 0xfff6e4, lob: 0xffeed2 };
export const gapOf = (a, b) => length(sub(a, b));
export const midOf = (h) => mix(h.hands[0], h.hands[1], 0.5);
export const hasArc = (b) => !!(b && b.T > 0 && b.from && b.target);
// scale: how large the players are drawn (lift.js).
export const arcOf = (b, scale = 1) => liftArc(ballistic({ from: [b.from.x, b.from.y, game.ballHeightAt(b, 0)], to: [b.target.x, b.target.y, game.ballHeightAt(b, b.T)], T: b.T, vz0: b.vz0, g: GRAVITY }), arcLift(b, scale, game.ballHeightAt));
export const seedFor = (b) => seedOf(b.releaseT || 0, b.from ? b.from.x : 0, b.from ? b.from.y : 0, b.target ? b.target.x : 0, b.target ? b.target.y : 0, b.T || 0);

export function styleFor(s, b, lag) {
  const miss = b.aim && b.target ? Math.hypot(b.aim.x - b.target.x, b.aim.y - b.target.y) : 0;
  const w = s.weather && s.weather.wind;
  return throwStyle(b.type, { rough: roughness(b.error && b.error.parts, miss), seed: seedFor(b), wind: w ? [w.x || 0, w.y || 0] : null, flip: !!(s.byId && game.isFlip(s)), pre: Math.min(0.05, lag * 0.6) });
}

// A plain hold for a body with no socket.
export function plainPose(f, eyes, carried) {
  const c = Math.cos(f), s = Math.sin(f);
  if (eyes) return pose([c * 0.68 - s * 0.56, s * 0.68 + c * 0.56, 0.42], [-c * 0.3 + s * 0.5, -s * 0.3 - c * 0.5, 1]);
  return pose([c, s, carried ? 0.62 : 0.95], [s * 0.8 - c * 0.6, -c * 0.8 - s * 0.6, 0.6]);
}
