// What the simulation says about hands and bodies in a passing lane, read
// at the moment being drawn. Shared by the deflect layer, the drawn ball
// and reach.js.
import { isSolid, reachAt, touchAt, fightAt } from "../../solid-read.js";
import { blockAt } from "../../sim-read.js";
import { ballHeightAt } from "../../../../js/sim/ball.js";
import { FLIGHT_BODY } from "../../../../js/sim/ball-body.js";
import { LOOSE, lagOf, shownAt, passedAt, waitOf, mayWait } from "../../../../js/gameday/solid-loose.js";
import { arcLift } from "../../../football/lift.js";

export const DEFLECT = {
  on: true,
  lead: 0.36, // seconds before the ball arrives that the hands go up
  least: 0.14, // the quickest they go up when told late
  recover: 0.6, // seconds to come back down
  hop: 0.5, // highest jump, rig units
  step: 0.4, // most he shifts toward a ball he meets, rig units
  bend: 1.1, // most the drawn ball leaves the touch point to meet him
  shrink: 0.6, // share of the way to held size the ball comes at a hand
  clear: true, // keep the drawn ball out of bodies it does not touch
};

const AFTER = 1.2;
const GRAVITY = 10.73;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const heightAt = (b, e) => (b.releaseZ ?? 2.2) + (b.vz0 || 0) * e - 0.5 * GRAVITY * e * e;
export const inLane = (r) => !!r && (r.kind === "bat" || r.kind === "lane");
export const thrown = (s) => { const b = s && s.ball; return !!b && b.state !== "held" && b.T > 0 && !!b.from && !!b.target && Number.isFinite(b.releaseT); };

export const deflects = (s) => DEFLECT.on && FLIGHT_BODY.on && isSolid(s);

// The touch in the lane once it has happened. Once the flight is over it
// has, whatever a tape's clock says.
export function laneTouch(s, t = s.t) {
  if (!deflects(s) || !s.ballTouch || !thrown(s)) return null;
  const b = s.ball, over = b.state === "dead" || b.state === "carried";
  const k = touchAt(s, over ? Infinity : t);
  if (!k || !k.lane || k.t < b.releaseT - 1e-6 || !Number.isFinite(k.t + k.x + k.y + k.z)) return null;
  return k;
}

const sound = (r) => inLane(r) && Number.isFinite(r.t + r.x + r.y + r.z);
// Whether reach r belongs to the throw in the air, or being wound up.
const ours = (s, r) => (thrown(s) ? r.t >= s.ball.releaseT - 1e-6 : r.kind === "bat" && s.ball && s.ball.state === "held");

// The lane reach `id` has under way at `t`, or had within AFTER seconds.
export function reachOf(s, id, t = s.t) {
  if (!deflects(s) || !s.reaches || !s.reaches.length) return null;
  let r = reachAt(s, id, t + 1e-6, AFTER);
  // A contest reach of his may have been appended since.
  if (r && !inLane(r)) {
    r = null;
    const L = s.reaches;
    for (let i = L.length - 1; i >= 0; i--) if (L[i].id === id && inLane(L[i]) && L[i].t0 <= t + 1e-6 && t <= (L[i].t1 ?? Infinity) + AFTER) { r = L[i]; break; }
  }
  return sound(r) && ours(s, r) ? r : null;
}

export function anyLane(s) {
  const L = s.reaches;
  if (L) for (let i = L.length - 1; i >= 0; i--) if (inLane(L[i])) return true;
  return false;
}

// Whether the deflect layer has this defender.
export function ownsLane(s, id, t = s.t) {
  if (!deflects(s)) return false;
  const k = laneTouch(s, t);
  if (k && k.by === id) return true;
  const r = reachOf(s, id, t);
  if (!r) return false;
  // Handed on to the catch.
  const last = reachAt(s, id, t + 1e-6, AFTER);
  if (last && !inLane(last)) return false;
  return t < r.t + 0.6 || s.ball.state !== "air";
}

// Whether he is tied up in a block at `t`.
export function heldAt(s, r, id, t) {
  if (r && typeof r.held === "boolean") return r.held;
  return !!(fightAt(s, id, t) || blockAt(s, id, t));
}

// Height a touch is drawn at when figures are drawn `scale` times life
// size: where the lifted arc has it.
export function drawnZ(b, z, t, scale) {
  if (!(scale > 0) || scale === 1) return z;
  const lift = b && b.T > 0 && Number.isFinite(b.releaseT) ? arcLift(b, scale, ballHeightAt) : null;
  return lift ? z + lift.at(Math.min(b.T, Math.max(0, t - b.releaseT))) : z * scale;
}

// Velocity of the throw `t` seconds in.
export function throwVel(b, t, o = [0, 0, 0]) {
  const e = Math.min(b.T, Math.max(0, t - b.releaseT));
  o[0] = (b.target.x - b.from.x) / b.T; o[1] = (b.target.y - b.from.y) / b.T; o[2] = (b.vz0 || 0) - 10.73 * e;
  return o;
}

// Where and when a reach or touch is drawn being met. Fills o:
// { t (play time shown), e (arc time), hit, pt, vel }.
export function aimOf(s, rec, isTouch, scale, o) {
  const b = s.ball;
  if (!thrown(s)) {
    // Wound up for: the ball is still to come from the passer.
    const q = s.qb, dx = q ? rec.x - q.x : 0, dy = q ? rec.y - q.y : 1, n = Math.hypot(dx, dy) || 1;
    const q0 = s.throwQueue, e = q0 && Number.isFinite(q0.releaseT) ? rec.t - q0.releaseT : 0.15;
    o.t = rec.t + shownAt(e, LOOSE.lag) - e; o.e = 0; o.hit = false;
    o.pt[0] = rec.x; o.pt[1] = rec.y; o.pt[2] = rec.z * (scale || 1);
    o.vel[0] = (dx / n) * 22; o.vel[1] = (dy / n) * 22; o.vel[2] = 2;
    return o;
  }
  let x = rec.x, y = rec.y, z = rec.z;
  if (isTouch) { o.e = rec.t - b.releaseT; o.t = rec.t + waitOf(s, rec); o.hit = true; }
  else {
    meeting(b, rec, o, s.t);
    const lag = lagOf(s, b);
    x = o.x; y = o.y; z = o.z;
    o.t = b.releaseT + (o.hit ? reachShown(rec, o.e, lag) : passedAt(o.e, b.T, lag));
  }
  const at = b.releaseT + o.e;
  o.pt[0] = x; o.pt[1] = y; o.pt[2] = drawnZ(b, z, at, scale);
  throwVel(b, at, o.vel);
  return o;
}

// Whether the ball will meet the hand reach `r` puts out, read off where
// the hand is going: the record itself says only afterwards. Fills o with
// { hit, e (arc time), x, y, z } of that meeting, or of the hand.
export function meeting(b, r, o = {}, now = Infinity) {
  const e = clamp(r.t - b.releaseT, 0, b.T);
  const vx = (b.target.x - b.from.x) / b.T, vy = (b.target.y - b.from.y) / b.T;
  const vz = (b.vz0 || 0) - GRAVITY * e;
  const x = b.from.x + vx * e, y = b.from.y + vy * e, z = heightAt(b, e);
  const dx = r.x - x, dy = r.y - y, dz = r.z - z;
  const v2 = vx * vx + vy * vy + vz * vz || 1;
  const a = (dx * vx + dy * vy + dz * vz) / v2; // seconds to the nearest pass
  const d2 = Math.max(0, dx * dx + dy * dy + dz * dz - a * a * v2);
  const hr = (r.hand === "both" ? FLIGHT_BODY.hands : FLIGHT_BODY.hand) + FLIGHT_BODY.ball * 0.5;
  // A reach begun in the wind-up is placed on the first step of flight.
  const placed = r.t0 >= b.releaseT || now > b.releaseT + 0.01;
  o.hit = placed && d2 < hr * hr && Math.abs(a) < 0.06;
  o.off = Math.sqrt(d2);
  if (o.hit) {
    // (Once met, the record sits on the meeting itself.)
    const m = d2 < 1e-8 && r.hit === true ? e : clamp(e + a - Math.sqrt((hr * hr - d2) / v2), 0, b.T);
    o.e = m; o.x = b.from.x + vx * m; o.y = b.from.y + vy * m; o.z = heightAt(b, m);
  } else { o.e = e; o.x = r.x; o.y = r.y; o.z = r.z; }
  return o;
}
const M0 = {};

// The first reach of this flight that will meet the ball, as known at
// play time `t`, or null.
export function hitReach(s, t) {
  const b = s.ball, L = s.reaches;
  if (!L || !thrown(s)) return null;
  let best = null;
  for (let i = 0; i < L.length; i++) {
    const r = L[i];
    if (!inLane(r) || r.t0 > t + 1e-6 || r.t <= b.releaseT || r.t > b.releaseT + b.T) continue;
    if (r.t1 != null && r.t1 <= r.t + 1e-6) continue;
    if (r.hit === false && r.t <= t + 1e-6) continue;
    if (!meeting(b, r, M0, t).hit) continue;
    if (!best || r.t < best.t) best = r;
  }
  return best;
}

// When a reach that meets the ball is shown doing so, in seconds after
// release.
export const reachShown = (r, e, lag) => (mayWait(r.kind, r.hand === "both" ? "hands" : "hand") ? shownAt(e, lag) : e);
