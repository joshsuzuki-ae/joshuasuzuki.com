// The man with the ball and the men after him: lane vision, pursuit angles and
// tackles. Runs, scrambles and yards after the catch all use it, so a gain is
// always how far the carrier got before somebody brought him down.
import { FIELD_WIDTH, GOAL_OPP } from "../../../qb/js/sim/field.js";
import { clamp } from "../../../qb/js/sim/geom.js";
import { hypot, sin, cos } from "../../../qb/js/sim/math.js";
import { steer, moveDir, speedOf } from "../../../qb/js/sim/players.js";

const THINK = 0.1; // seconds between looks for a lane
const CARRY = 0.91; // the ball costs him a step of speed
const LOOKS = [0.18, 0.38, 0.62, 0.92, 1.3]; // seconds ahead he pictures each lane
const HEADINGS = [-78, -58, -40, -25, -12, 0, 12, 25, 40, 58, 78].map((deg) => {
  const a = (deg * Math.PI) / 180;
  return { ux: sin(a), uy: cos(a) };
});

const REACH = 0.95; // yards: a free defender can wrap him up from here
const ARM_REACH = 0.8; // and one held by a blocker can get an arm on him
const OWN_MAN = 0.1; // how near one of his own blockers can be before that lane looks tighter
const LEG_DIVE = 1.7; // a chaser who can't close leaves his feet from here
const DIVE_GAIN = 1.2; // yards a second he has to be gaining to stay up and run him down
const TIRES_AFTER = 2.5; // seconds of running before the man with the ball starts to slow
const TIRES = 0.025; // and the share of his speed each second after that costs him

export function startCarry(state, carrier, kind) {
  state.carrier = carrier.id;
  state.carry = { id: carrier.id, kind, from: state.t, nextThink: state.t, ux: 0, uy: 1, wrap: null, missed: 0 };
  carrier.faceTarget = null;
  for (const d of state.defense) d.faceTarget = null;
}

export const isHeld = (state, d) => !!d.engagedBy || (!!d.rush && d.rush.phase === "engaged" && !(state.ball.releaseT != null && state.t > state.ball.releaseT + 0.7));

// How far he pictures getting in each direction before somebody reaches him.
// `guide` leans him toward the play's drawn path: { x, y, w }.
export function findLane(state, c, guide = null, prev = null) {
  const v = Math.max(speedOf(c), c.attrs.speed * 0.72);
  const sp = speedOf(c);
  let best = null;
  let gx = 0;
  let gy = 1;
  if (guide) {
    const l = hypot(guide.x - c.x, guide.y - c.y) || 1;
    gx = (guide.x - c.x) / l;
    gy = (guide.y - c.y) / l;
  }
  const near = [];
  for (const d of state.defense) {
    if (Math.abs(d.y - c.y) > 22 || (d.y < c.y - 5 && Math.abs(d.x - c.x) > 5)) continue;
    const held = isHeld(state, d);
    near.push({ x: d.x + d.vx * 0.12, y: d.y + d.vy * 0.12, held, late: 0.14 + Math.max(0, d.down), sp: d.attrs.speed * 0.8 });
  }
  // His own blockers are in the way too, if not as badly.
  if (state.isRunPlay) for (const b of state.blockers) if (Math.abs(b.y - c.y) < 6 && Math.abs(b.x - c.x) < 6) near.push({ x: b.x + b.vx * 0.12, y: b.y + b.vy * 0.12, held: true, own: true });
  for (const h of HEADINGS) {
    let alive = 1;
    let gain = 0;
    let py = c.y;
    for (const T of LOOKS) {
      const nx = c.x + h.ux * v * T;
      const ny = c.y + h.uy * v * T;
      if (nx < 0.7 || nx > FIELD_WIDTH - 0.7) break;
      let gap = 9;
      for (const d of near) {
        const reach = d.own ? OWN_MAN : d.held ? 0.75 : 0.85 + Math.max(0, T - d.late) * d.sp;
        const dx = d.x - nx;
        const dy = d.y - ny;
        const g = Math.sqrt(dx * dx + dy * dy) - reach;
        if (g < gap) gap = g;
      }
      alive *= clamp(0.55 + gap / 1.7, 0.03, 1);
      gain += (ny - py) * alive;
      py = ny;
    }
    let score = gain;
    if (sp > 1) score -= 0.055 * sp * (1 - (h.ux * c.vx + h.uy * c.vy) / sp);
    if (guide) score -= guide.w * (1 - (h.ux * gx + h.uy * gy));
    if (prev && h.ux === prev.ux) score += 0.12;
    if (!best || score > best.score) best = { ux: h.ux, uy: h.uy, gain, score };
  }
  return best;
}

export function stepCarrier(state, c, dt, { guide = null, pace = 1 } = {}) {
  const k = state.carry;
  if (k.wrap) return stepWrap(state, c, dt);
  if (state.t >= k.nextThink) {
    k.nextThink = state.t + THINK;
    const lane = findLane(state, c, guide, k);
    k.ux = lane.ux;
    k.uy = lane.uy;
    k.gain = lane.gain;
  }
  let ux = k.ux;
  if (c.x < 1.6 && ux < 0) ux = 0.1;
  if (c.x > FIELD_WIDTH - 1.6 && ux > 0) ux = -0.1;
  moveDir(c, ux, k.uy, CARRY * pace * (1 - TIRES * clamp(state.t - k.from - TIRES_AFTER, 0, 5)), dt);
  return null;
}

// Wrapped up, he still has his momentum: he falls forward, further if he was
// hit from the side or behind, less with each man on him.
function stepWrap(state, c, dt) {
  const w = state.carry.wrap;
  let on = 0;
  for (const d of state.defense) if (!(d.down > 0) && !d.engagedBy && hypot(d.x - c.x, d.y - c.y) < 1.15) on += 1;
  const slow = (w.grip + 6 * Math.max(0, on - 1)) / (c.power || 1);
  const sp = speedOf(c);
  const left = Math.max(0, sp - slow * dt);
  c.vx *= sp > 0 ? left / sp : 0;
  c.vy *= sp > 0 ? left / sp : 0;
  const t = state.byId[w.by];
  if (t) {
    t.vx = c.vx;
    t.vy = c.vy;
  }
  w.t += dt;
  return left < 0.7 || w.t > 0.8 ? w : null;
}

// One try per contact. A squared-up tackler nearly always gets him; one
// reaching from a block or diving at his legs mostly doesn't.
function tackle(state, c, d, kind) {
  if (d.tackleCd && state.t < d.tackleCd) return false;
  d.tackleCd = state.t + 0.65;
  const sp = speedOf(c);
  const base = kind === "arm" ? 0.3 : kind === "dive" ? 0.45 : 0.86;
  let make = base - 0.09 * c.attrs.agility * (c.power || 1);
  if (kind === "square") {
    // A man at a dead run in the open field is harder to square up; one slowed or bottled up is not.
    make -= 0.1 * clamp((sp - 5) / 4, 0, 1) + (speedOf(d) < 2 ? 0.05 : 0);
    if (d.pos === "CB") make -= 0.05;
    else if (d.pos === "S") make += 0.04;
  }
  if (sp < 3) make += 0.12;
  if (state.dice.chance(clamp(make, 0.12, 0.97))) {
    const ds = speedOf(d);
    const along = sp > 0.5 && ds > 0.5 ? (c.vx * d.vx + c.vy * d.vy) / (sp * ds) : 0;
    const keep = kind === "square" ? 0.66 + 0.2 * along : 0.8;
    c.vx *= keep;
    c.vy *= keep;
    state.carry.wrap = { by: d.id, t: 0, kind, grip: state.dice.range(3.5, 12) + (d.pos === "DL" || d.pos === "EDGE" ? 4 : 0) };
    return true;
  }
  state.carry.missed += 1;
  if (kind !== "arm") d.down = 0.6;
  const lost = kind === "arm" ? 0.84 : 0.62;
  c.vx *= lost;
  c.vy *= lost;
  return false;
}

export function tryTackles(state, c) {
  if (state.carry.wrap) return;
  for (const d of state.defense) {
    if (d.down > 0) continue;
    const dist = hypot(d.x - c.x, d.y - c.y);
    if (dist > LEG_DIVE) continue;
    if (isHeld(state, d)) {
      if (dist < ARM_REACH && tackle(state, c, d, "arm")) return;
      continue;
    }
    if (dist < REACH) {
      if (tackle(state, c, d, "square")) return;
      continue;
    }
    const gaining = -((c.x - d.x) * (c.vx - d.vx) + (c.y - d.y) * (c.vy - d.vy)) / dist;
    if (gaining < DIVE_GAIN && speedOf(d) > 5 && tackle(state, c, d, "dive")) return;
  }
}

// Yards a man covers in `t` seconds going at `v` that way now, flat out from there.
export function covers(v, top, accel, t) {
  const ta = Math.max(0, (top - v) / accel);
  return t <= ta ? v * t + 0.5 * accel * t * t : v * ta + 0.5 * accel * ta * ta + top * (t - ta);
}

const CUT_STEP = 0.2;
const CUT_MOST = 4.6;

// Where defender `d` first gets to a man who is at (x, y) `from` seconds from
// now and runs at (vx, vy) after that: his angle, counting the time it takes
// him to turn and get up to speed.
export function cutOff(d, x, y, vx, vy, from = 0, top = d.attrs.speed) {
  let px = x;
  let py = y;
  for (let t = Math.max(from, 0.1); t < CUT_MOST; t += CUT_STEP) {
    px = clamp(x + vx * (t - from), 0.4, FIELD_WIDTH - 0.4);
    py = y + vy * (t - from);
    const dx = px - d.x;
    const dy = py - d.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < 0.8 || covers((d.vx * dx + d.vy * dy) / dist, top, d.attrs.accel, t) >= dist - 0.6) break;
  }
  return { x: px, y: py };
}

// Run to where he will be, not where he is.
export function pursue(state, d, c, dt, frac = 1) {
  const at = cutOff(d, c.x, c.y, c.vx, c.vy, 0, d.attrs.speed * frac);
  d.faceTarget = null;
  steer(d, at.x, at.y, dt, { speedFrac: frac, arrive: false });
}

export function outOrScored(c) {
  if (c.y >= GOAL_OPP) return "td";
  if (c.x <= 0.3 || c.x >= FIELD_WIDTH - 0.3) return "oob";
  return null;
}
