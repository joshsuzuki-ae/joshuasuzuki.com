// The players model Playbook's sandbox was tuned on, kept as it was when the
// shared engine moved to its measured movement model (qb/js/sim/players.js).
import { angleDiff, clamp, rotateToward } from "../../../qb/js/sim/geom.js";
import { hypot, atan2 } from "../../../qb/js/sim/math.js";

// Base physical profiles by position. Speeds in yd/s (10 yd/s is about 20.5 mph),
// accelerations in yd/s^2. "decel" is the braking/redirect capacity that decides
// how much speed a player keeps through a cut.
const PROFILES = {
  QB: { speed: 7.6, accel: 8.6, decel: 13, agility: 0.6, hands: 0.8, reach: 2.9 },
  RB: { speed: 9.1, accel: 9, decel: 16, agility: 0.85, hands: 0.82, reach: 2.8 },
  FB: { speed: 7.9, accel: 7.5, decel: 12, agility: 0.5, hands: 0.75, reach: 2.8 },
  WR: { speed: 9.6, accel: 9, decel: 16, agility: 0.85, hands: 0.82, reach: 3.0 },
  TE: { speed: 8.5, accel: 7.8, decel: 13, agility: 0.62, hands: 0.8, reach: 3.1 },
  OL: { speed: 6.2, accel: 6, decel: 10, agility: 0.3, hands: 0.3, reach: 2.9 },
  DL: { speed: 7.3, accel: 7.4, decel: 11, agility: 0.45, hands: 0.3, reach: 3.0 },
  EDGE: { speed: 8.3, accel: 8.4, decel: 13, agility: 0.6, hands: 0.4, reach: 3.05 },
  LB: { speed: 8.4, accel: 8.4, decel: 14, agility: 0.62, hands: 0.55, reach: 2.95 },
  CB: { speed: 9.5, accel: 9, decel: 16, agility: 0.85, hands: 0.6, reach: 2.85 },
  S: { speed: 9.1, accel: 8.6, decel: 15, agility: 0.75, hands: 0.6, reach: 2.9 },
};

export function createPlayer(spec) {
  const base = PROFILES[spec.pos] || PROFILES.WR;
  const p = {
    id: spec.id,
    side: spec.side,
    pos: spec.pos,
    role: spec.role || spec.pos,
    label: spec.label || spec.pos,
    num: spec.num ?? 0,
    x: spec.x,
    y: spec.y,
    vx: 0,
    vy: 0,
    facing: spec.side === "O" ? Math.PI / 2 : -Math.PI / 2,
    faceTarget: null,
    attrs: { ...base, ...(spec.attrs || {}) },
    // Per-snap state the AI layers write to.
    route: null,
    assignment: null,
    block: null,
    rush: null,
    status: "set",
    down: 0, // seconds left on the ground after a cut block / tackle
    trail: [],
  };
  return p;
}

export const speedOf = (p) => hypot(p.vx, p.vy);

// Speed cap from body orientation: backpedaling and shuffling are slower than
// running, so a defender facing the QB has to flip his hips to carry speed.
function orientationCap(p, dirAngle) {
  if (!p.faceTarget) return 1;
  const d = Math.abs(angleDiff(p.facing, dirAngle));
  if (d < 1.05) return 1;
  if (d < 1.9) return 0.86;
  return 0.7;
}

// Steer toward (tx, ty) at up to `speedFrac` of top speed. `arrive` slows the
// player into the spot instead of running through it.
// Tired legs: full speed down to 65% energy, then up to 8% slower.
export function tiredLegs(energy) {
  return energy >= 65 ? 1 : clamp(1 - ((65 - energy) / 45) * 0.08, 0.9, 1);
}

export function steer(p, tx, ty, dt, opts = {}) {
  if (p.down > 0) {
    p.down = Math.max(0, p.down - dt);
    brake(p, dt);
    return;
  }
  const dx = tx - p.x;
  const dy = ty - p.y;
  const d = hypot(dx, dy);
  const top = p.attrs.speed * (opts.speedFrac ?? 1) * (p.fatigue ?? 1) * (p.held ?? 1);
  let want = top;
  if (opts.arrive !== false) {
    // Brake distance at this player's decel: v^2 / (2a). brakeScale < 1 plans
    // the stop on a softer decel, so he brakes earlier and stops on the spot.
    const decel = p.attrs.decel * (opts.brakeScale ?? 1);
    const v = speedOf(p);
    const brakeDist = (v * v) / (2 * decel) + 0.15;
    if (d < brakeDist + 0.3) want = Math.min(top, Math.sqrt(2 * decel * Math.max(0, d - 0.05)));
  }
  if (d < 0.05) want = 0;
  const dirAngle = atan2(dy, dx);
  want *= orientationCap(p, dirAngle);
  const ux = d > 1e-6 ? dx / d : 0;
  const uy = d > 1e-6 ? dy / d : 0;
  applyVelocity(p, ux * want, uy * want, dt);
}

export function moveDir(p, ux, uy, speedFrac, dt) {
  const want = p.attrs.speed * speedFrac * (p.fatigue ?? 1) * (p.held ?? 1);
  const l = hypot(ux, uy);
  if (l < 1e-6) return brake(p, dt);
  const cap = orientationCap(p, atan2(uy, ux));
  applyVelocity(p, (ux / l) * want * cap, (uy / l) * want * cap, dt);
}

export function brake(p, dt) {
  applyVelocity(p, 0, 0, dt);
}

function applyVelocity(p, wx, wy, dt) {
  const sp = speedOf(p);
  const wantSp = hypot(wx, wy);
  let limit;
  if (sp < 0.5) limit = p.attrs.accel;
  else {
    const cos = (p.vx * wx + p.vy * wy) / (sp * Math.max(wantSp, 1e-6));
    // Speeding up in roughly the same direction uses acceleration; braking or
    // redirecting uses the (larger) decel budget, scaled by agility.
    limit = wantSp > sp && cos > 0.85 ? p.attrs.accel : p.attrs.decel * (0.75 + 0.35 * p.attrs.agility);
  }
  let dvx = wx - p.vx;
  let dvy = wy - p.vy;
  const dv = hypot(dvx, dvy);
  const maxDv = limit * dt;
  if (dv > maxDv) {
    dvx *= maxDv / dv;
    dvy *= maxDv / dv;
  }
  p.vx += dvx;
  p.vy += dvy;
}

export function integrate(p, dt) {
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  const sp = speedOf(p);
  const turnRate = p.side === "D" ? 7.5 : 11;
  let target;
  if (p.faceTarget) target = atan2(p.faceTarget.y - p.y, p.faceTarget.x - p.x);
  else if (sp > 0.6) target = atan2(p.vy, p.vx);
  if (target !== undefined) p.facing = rotateToward(p.facing, target, turnRate * dt);
  p.x = clamp(p.x, -2, 55.3);
}

// Short position history so man defenders can react to where a receiver was a
// beat ago (their reaction time), which is what creates separation at a break.
export function recordTrail(p, t) {
  p.trail.push({ t, x: p.x, y: p.y, vx: p.vx, vy: p.vy });
  if (p.trail.length > 90) p.trail.shift();
}

export function delayedState(p, t, delay) {
  const trail = p.trail;
  for (let i = trail.length - 1; i >= 0; i--) {
    if (trail[i].t <= t - delay) {
      const s = trail[i];
      const lag = t - s.t;
      return { x: s.x + s.vx * lag, y: s.y + s.vy * lag, vx: s.vx, vy: s.vy };
    }
  }
  return { x: p.x, y: p.y, vx: p.vx, vy: p.vy };
}
