// What the simulation says about hands and bodies in a passing lane, read
// at the moment being drawn. Shared by the deflect layer, the drawn ball
// and reach.js.
import { isSolid, reachAt, touchAt, fightAt, bulkOf } from "../../solid-read.js";
import { blockAt } from "../../sim-read.js";
import { ballHeightAt } from "../../../../js/sim/ball.js";
import { FLIGHT_BODY, topOf } from "../../../../js/sim/ball-body.js";
import { LOOSE, lagOf, shownAt, waitOf } from "../../../../js/gameday/solid-loose.js";
import { arcLift } from "../../../football/lift.js";

export const DEFLECT = {
  on: true,
  lead: 0.36, // seconds before the ball arrives that the hands go up
  least: 0.14, // the quickest they go up when told late
  recover: 0.6, // seconds to come back down
  show: 0.85, // the same after a reach in the lane, which is held out longer
  stretch: 0.96, // share of his arm's length a lane reach puts out
  clearOf: 0.24, // room a hand keeps off his outline as the game sees him
  hop: 0.5, // highest jump, rig units
  step: 0.4, // most he shifts toward a ball he meets, rig units
  bend: 1.1, // most the drawn ball leaves the touch point to meet him
  shrink: 0.6, // share of the way to held size QB1's enlarged ball comes at a hand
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

// Whether the catch has taken him over since reach `r` began.
export function handedOn(s, r, t = s.t) {
  const L = s.reaches;
  if (!L || !r) return false;
  for (let i = L.length - 1; i >= 0; i--) {
    const q = L[i];
    if (q === r) return false;
    if (q.id === r.id && !inLane(q) && q.t0 <= t + 1e-6 && q.t >= r.t0) return true;
  }
  return false;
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
    o.t = rec.t + (e > 0 ? shownAt(e, 1, LOOSE.lag) - e : 0); o.e = 0; o.hit = false;
    o.pt[0] = rec.x; o.pt[1] = rec.y; o.pt[2] = rec.z * (scale || 1);
    o.vel[0] = (dx / n) * 22; o.vel[1] = (dy / n) * 22; o.vel[2] = 2;
    return o;
  }
  let x = rec.x, y = rec.y, z = rec.z;
  if (isTouch) { o.e = rec.t - b.releaseT; o.t = rec.t + waitOf(s, rec); o.hit = true; }
  else {
    meeting(b, rec, o, s.t);
    x = o.x; y = o.y; z = o.z;
    o.t = b.releaseT + shownAt(o.e, b.T, lagOf(s, b));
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
  // (Where hands that will meet it are kept on its line, a near miss is
  // plainly off it.)
  const kept = FLIGHT_BODY.settle !== undefined;
  const hr = ((r.hand === "both" ? FLIGHT_BODY.hands : FLIGHT_BODY.hand) + FLIGHT_BODY.ball * 0.5) * (kept ? 0.6 : 1);
  // A reach begun in the wind-up is placed on the first step of flight.
  const placed = r.t0 >= b.releaseT || now > b.releaseT + 0.01;
  // (A tape has the answer already.)
  o.hit = typeof r.hit === "boolean" ? r.hit : placed && d2 < hr * hr && Math.abs(a) < 0.06;
  o.off = Math.sqrt(d2);
  if (o.hit) {
    // (Once met, or where the hand is kept on the line, the record sits
    // on the meeting itself.)
    const m = r.hit === true || kept ? e : clamp(e + a - Math.sqrt((hr * hr - d2) / v2), 0, b.T);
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

// The touch in the lane a tape holds ahead of `t`, or null.
export function touchAhead(s, t) {
  const k = s.ballTouch, b = s.ball;
  return k && k.lane && b.state === "air" && k.t > t && k.t >= b.releaseT && Number.isFinite(k.t + k.x + k.y + k.z) ? k : null;
}

const M1 = {}, STEP = 1 / 60;
// Whether he gets his hands in front of a ball coming at his body, as
// the simulation settled at release. A man with his back turned may look
// round for it near the catch. (A tape knows the touch itself.)
function guards(b, p, rush, e, len) {
  const F = FLIGHT_BODY, men = b.lane && b.lane.men;
  if (!men || (rush && p.rush.phase === "engaged")) return false;
  for (let i = 0; i < men.length; i++) {
    const m = men[i];
    if (m.id !== p.id) continue;
    if (m.guards && m.looks) return e >= F.lookFrom - 0.02 && len * (1 - e / b.T) <= F.lookNear + 0.5;
    return !!m.guards;
  }
  return false;
}
// Whether reach `r` is, or may yet turn out to be, one in which a man
// with his back turned looks round for the ball. (`look` can come onto a
// reach already begun as late as the touch.)
export function looksRound(s, r) {
  if (!r || r.kind !== "lane") return false;
  if (r.look) return true;
  const b = s.ball, men = b && b.lane && b.lane.men, F = FLIGHT_BODY;
  if (!men || !thrown(s) || r.hand === "both") return false;
  const e = r.t - b.releaseT, len = Math.hypot(b.target.x - b.from.x, b.target.y - b.from.y);
  if (e < F.lookFrom || len * (1 - e / b.T) > F.lookNear + 0.5) return false;
  for (let i = 0; i < men.length; i++) if (men[i].id === r.id) return !!men[i].looks;
  return false;
}

// Whether the ball is about to strike the body of `p`, who stands at
// (x, y) moving at (vx, vy) `now` seconds into the flight. Fills o with
// { e, part } and returns true when it will within `ahead` seconds.
export function strikes(s, p, x, y, vx, vy, now, ahead, o) {
  const b = s.ball, F = FLIGHT_BODY;
  if (b.throwaway || p === s.qb || p.id === b.targetId || p.down > 0) return false;
  const dx = b.target.x - b.from.x, dy = b.target.y - b.from.y, len = Math.hypot(dx, dy) || 1, vh = len / b.T, ux = dx / len, uy = dy / len;
  // (The simulation judges the flight before it moves him on.)
  const rx = x - vx * STEP - b.from.x, ry = y - vy * STEP - b.from.y, al = rx * ux + ry * uy, va = vx * ux + vy * uy;
  const t = (al - va * now) / Math.max(4, vh - va);
  if (t < now - 0.02 || t > now + ahead) return false;
  const L = s.reaches;
  if (L) for (let i = L.length - 1; i >= 0; i--) {
    const r = L[i];
    if (r.id !== p.id || r.t0 > s.t + 1e-6 || r.t < b.releaseT) continue;
    // The catch has him, or his hands get there first.
    if (!inLane(r)) return false;
    if (r.look && r.hit !== false) return false;
    if (r.hit !== false && r.t <= b.releaseT + t && meeting(b, r, M1, s.t).hit) return false;
  }
  const mate = p.side === "O";
  if (mate && b.lane && b.lane.flip) return false;
  if (b.meet && b.meet.def === p.id && !s.tape) return false;
  const end = mate ? b.T - F.last : b.lane && b.lane.bodyEnd > 0 ? b.lane.bodyEnd : b.T - F.last;
  if (t - 0.03 > end || t < F.first) return false;
  const left = t - now, off = (ry + vy * left) * ux - (rx + vx * left) * uy;
  const give = mate ? F.give * 0.5 : 0, top = topOf(p) - (mate ? F.duck : 0), crown = F.crown || 0;
  const r = bulkOf(p).r * F.torso + F.ball - give, hr = F.helmet + F.ball + crown * 0.5 - give * 0.5, hz = top - F.helmet + crown * 0.5;
  const w = Math.abs(off);
  // Where the simulation has a defender carry his helmet ahead of him.
  // `off` and `across` are both + to the left of the throw, so the helmet
  // is `off + across` off the ball's line, as the simulation sweeps it.
  const rush = !!p.rush && p.rush.phase !== "dropped";
  const fore = mate || !(F.fore > 0) ? 0 : rush ? Math.min(0.4, (F.foreRush || 0) + (F.foreRun || 0) * Math.hypot(vx, vy)) : F.fore;
  const across = fore > 0 ? (Math.sin(p.facing || 0) * ux - Math.cos(p.facing || 0) * uy) * fore : 0;
  if (w > Math.max(r, hr) + Math.abs(across)) return false;
  const z = heightAt(b, t), rel = Math.max(4, vh - va);
  const vz = (b.vz0 || 0) - GRAVITY * t, v2 = rel * rel + vz * vz;
  let e = Infinity, part = "";
  const sweep = (w, r, neck, wh, hz) => {
    if (w < r) {
      const in0 = t - Math.sqrt(r * r - w * w) / rel, z0 = heightAt(b, in0);
      if (in0 < e && z0 <= neck && z0 >= F.low) { part = "body"; e = in0; }
    }
    // Nearest the falling line comes to the middle of his helmet.
    const dz = z - hz, mid = -(dz * vz) / v2;
    const d2 = wh * wh + dz * dz - mid * mid * v2;
    if (d2 < hr * hr) {
      const h0 = t + mid - Math.sqrt((hr * hr - d2) / v2);
      if (h0 < e) { part = "helmet"; e = h0; }
    }
  };
  if (w <= Math.max(r, hr)) sweep(w, r, top - F.neck, w, hz);
  if (across) {
    const drop = rush ? 0 : F.foreDrop || 0;
    sweep(Math.abs(off + across * (F.foreChest ?? 0.6)), bulkOf(p).r * F.torso * (F.foreWide ?? 0.8) + F.ball, top - drop - F.neck, Math.abs(off + across), hz - drop);
  }
  if (!part) return false;
  if (e > end) return false;
  if (!mate && e >= F.guardFrom - 0.02 && guards(b, p, rush, e, len)) return false;
  o.e = Math.max(F.first, e); o.part = part;
  return true;
}
