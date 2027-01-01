// What the simulation tells about a body's effort and the events of a snap.
// Everything here only reads. Fields a snap lacks (older bodies, Playbook)
// come back as null or as a plain estimate, and every event is judged at
// the moment being drawn, so the same calls serve live play and replays.

import { accelAt, timeToCover, closeTime, kinOf, breakAt } from "../../js/sim/players.js";

// The simulation's own movement helpers, for code that predicts a path.
export { accelAt, timeToCover, closeTime, kinOf, breakAt };

const NONE = Object.freeze([]);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lim = (v) => (v < -20 ? -20 : v > 20 ? 20 : v);
const hyp = (x, y) => Math.sqrt(x * x + y * y);

// Whether this snap runs on the measured movement model.
export const measured = (s) => !!s && s.physics === 2;
// Whether `s` is a moment of a replay, where live-only fields are stale.
export const replayed = (s, ctx) => !!(s && s.tape) || !!(ctx && ctx.replay);

// ---- Clock.
// { snap, dropStart, dropEnd, release, kind, style, steps, shift } or null.
export const clockOf = (s) => (s && s.clock && typeof s.clock === "object" ? s.clock : null);
// How much later than the old timing this snap runs, in seconds.
export const shiftOf = (s) => { const c = clockOf(s); return c && c.shift > 0 ? c.shift : 0; };
// When the quarterback starts back and when he reaches the top.
export const dropStartOf = (s) => { const c = clockOf(s); return c && Number.isFinite(c.dropStart) ? c.dropStart : 0.1; };
export const dropEndOf = (s) => { const c = clockOf(s); return c && Number.isFinite(c.dropEnd) ? c.dropEnd : (s && s.drop && s.drop.setTime) || 1; };

// ---- Effort.
export const createKin = () => ({ effort: 0, accel: 0, brake: 0, lat: 0, vx: 0, vy: 0, seen: false });

// Fills `o` from a velocity and a world acceleration. `effort` 0..1 is the
// share of his drive in use, `accel` along his path, `brake` 0..1 the share
// of his braking, `lat` sideways (positive turning left).
export function kinFrom(o, p, vx, vy, ax, ay) {
  const A = (p && p.attrs) || {}, top = A.speed > 0 ? A.speed : 9, a0 = A.accel > 0 ? A.accel : 8, dec = A.decel > 0 ? A.decel : 5.5;
  const v = hyp(vx, vy);
  if (v <= 0.3) { o.accel = hyp(ax, ay); o.lat = 0; }
  else { const ux = vx / v, uy = vy / v; o.accel = ax * ux + ay * uy; o.lat = ux * ay - uy * ax; }
  const room = Math.max(1.5, a0 * (1 - v / (top * 1.0264))), hold = clamp01(v / top);
  o.effort = o.accel < -1 ? hold * 0.5 : clamp01(Math.max(o.accel / room, hold));
  o.brake = clamp01(-o.accel / dec);
  return o;
}

// Follows one player's effort from frame to frame. Live play takes the
// simulation's own figures; a replay works them out from his velocity.
// Call once a frame per player with `reset` on a cut.
export function trackKin(o, p, s, vx, vy, dt, reset = false, ctx = null) {
  const K = p && p.kin;
  if (K && !replayed(s, ctx) && Number.isFinite(K.accel)) {
    o.effort = K.effort || 0; o.accel = K.accel; o.brake = K.brake || 0; o.lat = K.lat || 0;
  } else if (reset || !o.seen) {
    kinFrom(o, p, vx, vy, 0, 0);
  } else if (dt > 1e-4) {
    const was = o.accel, lat = o.lat, eff = o.effort, brk = o.brake;
    kinFrom(o, p, vx, vy, lim((vx - o.vx) / dt), lim((vy - o.vy) / dt));
    const k = 1 - Math.exp(-dt / 0.08);
    o.accel = was + (o.accel - was) * k; o.lat = lat + (o.lat - lat) * k;
    o.effort = eff + (o.effort - eff) * k; o.brake = brk + (o.brake - brk) * k;
  }
  o.vx = vx; o.vy = vy; o.seen = true;
  return o;
}

// ---- Planned breaks.
// The break that matters at `t`: the one just made until he is through it,
// else the next. Abandoned breaks are passed over. Null without any.
export function breakNear(p, t) {
  const L = p && p.breaks;
  if (!L || !L.length) return null;
  for (let i = 0; i < L.length; i++) {
    const b = L[i];
    if (b.off != null && t >= b.off) continue;
    if (t <= (Number.isFinite(b.doneT) ? b.doneT : b.t)) return b;
  }
  return null;
}

// ---- Throw.
// When a queued throw will leave his hand, or null when unknown.
export function queuedRelease(s) {
  const q = s && s.throwQueue;
  if (!q) return null;
  if (Number.isFinite(q.releaseT)) return q.releaseT;
  return s.tape && s.throwInfo && Number.isFinite(s.throwInfo.t) ? s.throwInfo.t : null;
}

// ---- Timestamped records.
const within = (r, t) => t >= r.t0 && (r.t1 == null || t <= r.t1);
// The latest record of `list` under way at `t`, of player `id` if given.
export function recordAt(list, t, id = null, key = "id") {
  if (!list) return null;
  for (let i = list.length - 1; i >= 0; i--) {
    const r = list[i];
    if (r && within(r, t) && (id === null || r[key] === id)) return r;
  }
  return null;
}
export const hitchAt = (s, t = s.t) => recordAt(s.hitches, t);
export const moveAt = (s, id, t = s.t) => recordAt(s.moves, t, id);
export const missAt = (s, id, t = s.t) => recordAt(s.misses, t, id);
export const breakdownAt = (s, id, t = s.t) => recordAt(s.breakdowns, t, id);
// The block `id` is in at `t`, as blocker or as the man blocked.
export function blockAt(s, id, t = s.t) {
  const L = s.blocks || NONE;
  for (let i = L.length - 1; i >= 0; i--) { const r = L[i]; if ((r.by === id || r.on === id) && within(r, t)) return r; }
  return null;
}

// ---- Tackle.
// The tackle once contact has been made, else null.
export function tackleAt(s, t = s.t) {
  const T = s && s.tackle;
  return T && typeof T === "object" && Number.isFinite(T.t0) && s.phase !== "presnap" && t >= T.t0 ? T : null;
}
// "drive", "fall" or "down" at `t`, or "" before contact.
export function tackleStage(s, t = s.t) {
  const T = tackleAt(s, t);
  if (!T) return "";
  if (s.phase === "dead" || t >= T.t1) return "down";
  return Number.isFinite(T.fallT) && t >= T.fallT ? "fall" : "drive";
}

// ---- Exchange.
export const meshOf = (s) => (s && s.mesh && typeof s.mesh === "object" && Number.isFinite(s.mesh.t) ? s.mesh : null);

// ---- Coverage.
// The gait a defender means to use at `t`, or "".
export function coverGait(d, t) {
  const G = d && d.cover && d.cover.gaits;
  if (!G) return "";
  for (let i = G.length - 1; i >= 0; i--) if (G[i].t <= t) return G[i].gait;
  return "";
}
