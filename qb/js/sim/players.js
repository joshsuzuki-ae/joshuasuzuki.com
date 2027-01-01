import { angleDiff, clamp, rotateToward } from "./geom.js";
import { hypot, atan2, sin, cos, log, exp } from "./math.js";

// Base physical profiles by position. Speeds in yd/s (10 yd/s is about 20.5 mph),
// accelerations in yd/s^2.
//   speed  top speed of an all-out sprint
//   accel  acceleration from rest (A0); it falls off linearly with speed,
//          a(v) = accel * (1 - v / (speed * S0_OVER_TOP))
//   decel  hardest braking along his path
//   lat    hardest sideways acceleration in a turn: heading rate <= lat / v
//   pedal  fastest backpedal, as a share of top speed
// These are ceilings measured on real players. In a play most men use less
// (`usage` on attrs, set by takeBody).
const PROFILES = {
  QB: { speed: 9.3, accel: 8.26, decel: 5.34, lat: 6.93, pedal: 0.42, agility: 0.6, hands: 0.8, reach: 2.9 },
  RB: { speed: 9.97, accel: 8.85, decel: 5.65, lat: 7.42, pedal: 0.44, agility: 0.85, hands: 0.82, reach: 2.8 },
  FB: { speed: 9.3, accel: 8.26, decel: 5.34, lat: 6.93, pedal: 0.42, agility: 0.5, hands: 0.75, reach: 2.8 },
  WR: { speed: 10.05, accel: 8.92, decel: 5.68, lat: 7.48, pedal: 0.46, agility: 0.85, hands: 0.82, reach: 3.0 },
  TE: { speed: 9.54, accel: 8.47, decel: 5.45, lat: 7.11, pedal: 0.43, agility: 0.62, hands: 0.8, reach: 3.1 },
  OL: { speed: 8.48, accel: 7.53, decel: 4.95, lat: 6.31, pedal: 0.4, agility: 0.3, hands: 0.3, reach: 2.9 },
  DL: { speed: 8.81, accel: 7.82, decel: 5.11, lat: 6.56, pedal: 0.42, agility: 0.45, hands: 0.3, reach: 3.0 },
  EDGE: { speed: 9.55, accel: 8.48, decel: 5.45, lat: 7.11, pedal: 0.43, agility: 0.6, hands: 0.4, reach: 3.05 },
  LB: { speed: 9.73, accel: 8.64, decel: 5.54, lat: 7.24, pedal: 0.428, agility: 0.62, hands: 0.55, reach: 2.95 },
  CB: { speed: 10.04, accel: 8.91, decel: 5.68, lat: 7.47, pedal: 0.47, agility: 0.85, hands: 0.6, reach: 2.85 },
  S: { speed: 9.97, accel: 8.85, decel: 5.65, lat: 7.42, pedal: 0.516, agility: 0.75, hands: 0.6, reach: 2.9 },
};

// The legs players use before the snap (motion, shifts, realignment), whose
// timing the pre-snap flow is built on.
const PRESNAP = {
  QB: [7.6, 8.6, 13], RB: [9.1, 9, 16], FB: [7.9, 7.5, 12], WR: [9.6, 9, 16], TE: [8.5, 7.8, 13], OL: [6.2, 6, 10],
  DL: [7.3, 7.4, 11], EDGE: [8.3, 8.4, 13], LB: [8.4, 8.4, 14], CB: [9.5, 9, 16], S: [9.1, 8.6, 15],
};

// The asymptote of the sprint curve lies a little above the speed reached.
export const S0_OVER_TOP = 1.0264;

// How much of his ceiling a man uses in a play, by position.
//   drive  share of his acceleration
//   brake  share of his braking in an ordinary stop
//   turn   share of his sideways acceleration in an ordinary turn
//   pedal  working backpedal, as a share of top speed
//   side   working shuffle, as a share of top speed
//   pace   share of top speed he runs at when nothing presses him
export const USAGE = {
  QB: { drive: 0.9, brake: 0.85, turn: 0.85, pedal: 0.4, side: 0.5, pace: 0.9 },
  RB: { drive: 0.93, brake: 0.72, turn: 0.75, pedal: 0.34, side: 0.45, pace: 0.85 },
  FB: { drive: 0.93, brake: 0.75, turn: 0.78, pedal: 0.34, side: 0.45, pace: 0.85 },
  WR: { drive: 0.96, brake: 0.78, turn: 0.85, pedal: 0.34, side: 0.45, pace: 0.9 },
  TE: { drive: 0.95, brake: 0.8, turn: 0.82, pedal: 0.34, side: 0.45, pace: 0.9 },
  OL: { drive: 0.85, brake: 0.85, turn: 0.8, pedal: 0.34, side: 0.4, pace: 0.7 },
  DL: { drive: 0.9, brake: 0.85, turn: 0.8, pedal: 0.36, side: 0.45, pace: 0.85 },
  EDGE: { drive: 0.9, brake: 0.85, turn: 0.78, pedal: 0.35, side: 0.45, pace: 0.88 },
  LB: { drive: 0.88, brake: 0.85, turn: 0.8, pedal: 0.33, side: 0.45, pace: 0.85 },
  CB: { drive: 0.88, brake: 0.85, turn: 0.85, pedal: 0.35, side: 0.48, pace: 0.9 },
  S: { drive: 0.88, brake: 0.85, turn: 0.82, pedal: 0.37, side: 0.48, pace: 0.88 },
};
const FULL = { drive: 1, brake: 1, turn: 1, pedal: 0, side: 0.6, pace: 1 };

export function createPlayer(spec) {
  const key = PROFILES[spec.pos] ? spec.pos : "WR";
  const base = PROFILES[key];
  const attrs = { ...base, body: 2, usage: null };
  if (spec.presnap) {
    const [speed, accel, decel] = PRESNAP[key];
    attrs.speed = speed;
    attrs.accel = accel;
    attrs.decel = decel;
    attrs.body = 1;
  }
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
    attrs: spec.attrs ? { ...attrs, ...spec.attrs } : attrs,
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

// At the snap a man made with `presnap` takes his measured body. Whatever
// scaled his legs before (jitter, lineup, weather) scales the new ones too.
// `top` names his top speed outright.
// Shows a man's measured top speed from before the snap, keeping `legs` as
// the speed his earlier legs had.
export function showTop(p, legs) {
  const a = p.attrs;
  const base = PROFILES[p.pos] || PROFILES.WR;
  a.was = { ...a, speed: legs };
  a.speed = base.speed * (legs / 8);
}
// Back on his earlier legs for a play built on them.
export function keepLegs(p) {
  if (p.attrs.body === 1 && p.attrs.was) p.attrs = p.attrs.was;
}

export function takeBody(p, top = null) {
  const a = p.attrs;
  if (a.body === 2) return;
  const key = PROFILES[p.pos] ? p.pos : "WR";
  const base = PROFILES[key];
  const [speed, accel, decel] = PRESNAP[key];
  if (a.was) {
    top = a.speed;
    a.was = { ...a, was: undefined, speed: a.was.speed };
    delete a.was.was;
  } else a.was = { ...a };
  const k = a.speed / speed;
  a.speed = top ?? base.speed * k;
  a.accel = base.accel * (a.accel / accel) * (top ? 1 : k);
  a.lat = base.lat * (a.decel / decel);
  a.decel = base.decel * (a.decel / decel);
  a.body = 2;
  a.usage = USAGE[key];
  p.kin = { effort: 0, accel: 0, brake: 0, lat: 0, want: 0, gait: "still", vx: p.vx, vy: p.vy, ax: 0, ay: 0, asked: false };
}

export const speedOf = (p) => hypot(p.vx, p.vy);

// Acceleration available at speed v.
export function accelAt(attrs, v) {
  if (attrs.body !== 2) return v < attrs.speed ? attrs.accel : 0;
  return Math.max(0, attrs.accel * (1 - v / (attrs.speed * S0_OVER_TOP)));
}

// The sprint curve a man drives on when he means to run at `want`: its
// asymptote. Easing off lowers the asymptote more than the first steps.
export function curveS0(a, want) {
  const s0 = a.speed * S0_OVER_TOP;
  if (!a.usage) return s0;
  const k = clamp(want / a.speed, 0, 1);
  return s0 * Math.min(1, Math.max(k * 1.08, 0.6 + 0.4 * k));
}

// Seconds to cover `dist` yards in a straight line from speed v0, running
// up to `cap` (his top speed when left out).
export function timeToCover(attrs, v0, dist, cap = attrs.speed) {
  if (dist <= 0) return 0;
  const v = Math.max(0, v0);
  if (attrs.body !== 2) {
    const a = attrs.accel;
    if (v >= cap) return dist / cap;
    const dAcc = (cap * cap - v * v) / (2 * a);
    if (dist <= dAcc) return (Math.sqrt(v * v + 2 * a * dist) - v) / a;
    return (cap - v) / a + (dist - dAcc) / cap;
  }
  const top = Math.max(0.5, Math.min(cap, attrs.speed));
  if (v >= top) return dist / top;
  const drive = attrs.usage ? attrs.usage.drive : 1;
  const s0 = curveS0(attrs, top);
  const tau = (attrs.speed * S0_OVER_TOP) / (attrs.accel * drive);
  const gap = s0 - v;
  const tCap = tau * log(gap / (s0 - top));
  const dCap = s0 * tCap - (top - v) * tau;
  if (dist >= dCap) return tCap + (dist - dCap) / top;
  // x(t) = s0 t - gap tau (1 - e^(-t/tau)), solved by Newton's method.
  let t = Math.min(tCap, dist / Math.max(1, (v + top) / 2));
  for (let i = 0; i < 4; i++) {
    const e = exp(-t / tau);
    const x = s0 * t - gap * tau * (1 - e);
    const sp = Math.max(0.8, s0 - gap * e);
    t = clamp(t - (x - dist) / sp, 0, tCap);
  }
  return t;
}

// Effort, braking and lean from a man's velocity and his acceleration in
// world space. Fills and returns `out`.
export function kinOf(p, ax, ay, out = {}) {
  const a = p.attrs || PROFILES.WR;
  const sp = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
  let along;
  let lat = 0;
  if (sp > 0.3) {
    along = (ax * p.vx + ay * p.vy) / sp;
    lat = (p.vx * ay - p.vy * ax) / sp;
  } else along = Math.sqrt(ax * ax + ay * ay);
  const top = a.speed || 9;
  const avail = Math.max(1.5, (a.accel || 8) * (1 - sp / (top * S0_OVER_TOP)));
  out.accel = along;
  out.lat = lat;
  out.brake = along < 0 ? clamp(-along / (a.decel || 5.5), 0, 1) : 0;
  const hold = clamp(sp / top, 0, 1);
  out.effort = along < -1 ? hold * 0.5 : clamp(Math.max(hold, along / avail), 0, 1);
  return out;
}

// The planned break that matters at time t: the one he is in, else the next.
export function breakAt(p, t) {
  const list = p.breaks;
  if (!list) return null;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (b.off != null && t >= b.off) continue;
    if (t <= b.doneT) return b;
  }
  return null;
}

// Tired legs: full speed down to 65% energy, then up to 8% slower.
export function tiredLegs(energy) {
  return energy >= 65 ? 1 : clamp(1 - ((65 - energy) / 45) * 0.08, 0.9, 1);
}

// Speed cap from body orientation: backpedaling and shuffling are slower than
// running, so a defender facing the QB has to flip his hips to carry speed.
function orientationCap(p, dirAngle) {
  if (!p.faceTarget) return 1;
  const d = Math.abs(angleDiff(p.facing, dirAngle));
  if (d < 1.05) return 1;
  if (d < 1.9) return 0.86;
  return 0.7;
}

// The fastest a man goes along (ux, uy) with his hips where they are.
export function gaitCap(p, ux, uy) {
  const a = p.attrs;
  if (!p.faceTarget) return a.speed;
  const c = cos(p.facing) * ux + sin(p.facing) * uy;
  if (c > 0.5) return a.speed;
  const u = a.usage;
  if (c > -0.32) return a.speed * (u ? u.side : FULL.side);
  return a.speed * (u ? u.pedal : a.pedal);
}

// Steer toward (tx, ty) at up to `speedFrac` of top speed. `arrive` slows the
// player into the spot instead of running through it.
// With the measured body, opts may also carry:
//   speed   yd/s wanted (in place of speedFrac)
//   cruise  (moveDir) the speed the whole run is paced at
//   vEnd    speed to pass through the spot with
//   brake   share of his braking to plan and brake with
//   drive   share of his acceleration
//   turn    share of his sideways acceleration
//   free    ignore the cap his facing puts on him
//   planned the caller plans his speed through turns, so the body adds none
//   feet    (moveDir) speed under which a planted cut pivots any way
export function steer(p, tx, ty, dt, opts = {}) {
  if (p.down > 0) {
    p.down = Math.max(0, p.down - dt);
    brake(p, dt);
    return;
  }
  if (p.attrs.body === 2) return steerBody(p, tx, ty, dt, opts);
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

export function moveDir(p, ux, uy, speedFrac, dt, opts = null) {
  const l = hypot(ux, uy);
  if (l < 1e-6) return brake(p, dt);
  if (p.attrs.body === 2) {
    const a = p.attrs;
    const u = a.usage || FULL;
    const hx = ux / l;
    const hy = uy / l;
    const k = (p.fatigue ?? 1) * (p.held ?? 1);
    let want = ((opts && opts.speed) ?? a.speed * speedFrac) * k;
    if (p.faceTarget && !(opts && opts.free)) want = Math.min(want, gaitCap(p, hx, hy));
    const cruise = opts && opts.cruise !== undefined ? opts.cruise * k : want;
    drive(p, hx, hy, want, dt, (opts && opts.drive) ?? u.drive, a.decel * ((opts && opts.brake) ?? u.brake), a.lat * ((opts && opts.turn) ?? u.turn), Infinity, cruise, !!(opts && opts.planned), (opts && opts.feet) || PLANT);
    return;
  }
  const want = p.attrs.speed * speedFrac * (p.fatigue ?? 1) * (p.held ?? 1);
  const cap = orientationCap(p, atan2(uy, ux));
  applyVelocity(p, (ux / l) * want * cap, (uy / l) * want * cap, dt);
}

export function brake(p, dt, share) {
  if (p.attrs.body === 2) {
    const a = p.attrs;
    const u = a.usage || FULL;
    const sp = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
    const dec = a.decel * (share ?? u.brake) * dt;
    if (p.kin) {
      p.kin.want = 0;
      p.kin.asked = true;
    }
    if (sp <= dec) {
      p.vx = 0;
      p.vy = 0;
    } else {
      const k = (sp - dec) / sp;
      p.vx *= k;
      p.vy *= k;
    }
    return;
  }
  applyVelocity(p, 0, 0, dt);
}

function steerBody(p, tx, ty, dt, opts) {
  const a = p.attrs;
  const u = a.usage || FULL;
  const dx = tx - p.x;
  const dy = ty - p.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  const share = opts.brake ?? (opts.brakeScale !== undefined ? (a.usage ? u.brake * Math.min(1.15, 0.4 + opts.brakeScale * 0.75) : opts.brakeScale) : u.brake);
  if (d < 0.05) return brake(p, dt, share);
  const ux = dx / d;
  const uy = dy / d;
  let top = (opts.speed ?? a.speed * (opts.speedFrac ?? 1)) * (p.fatigue ?? 1) * (p.held ?? 1);
  if (p.faceTarget && !opts.free) top = Math.min(top, gaitCap(p, ux, uy));
  let want = top;
  let dec = a.decel * share;
  if (opts.vEnd !== undefined || opts.arrive !== false) {
    const vEnd = opts.vEnd ?? 0;
    const room = Math.max(0, d - 0.05);
    const allowed = Math.sqrt(vEnd * vEnd + 2 * dec * room);
    if (allowed < want) {
      want = allowed;
      // Caught too fast for the spot: he brakes as hard as it takes, up to his ceiling.
      const sp2 = p.vx * p.vx + p.vy * p.vy;
      if (sp2 > allowed * allowed) dec = clamp((sp2 - vEnd * vEnd) / (2 * Math.max(0.1, room)), dec, Math.max(dec, a.decel));
    }
  }
  drive(p, ux, uy, want, dt, opts.drive ?? u.drive, dec, a.lat * (opts.turn ?? u.turn), d, top, !!opts.planned);
}

const PLANT = 1.6; // yd/s under which a man steps any way he likes
const PIVOT = 9; // rad/s a planted cut swings round at
const REVERSE = -0.6; // cosine of the turn past which he stops and comes back

// One step of the measured body toward heading (ux, uy) at `want`.
// `d` is how far off the spot is; `cruise` the speed the run is paced at;
// `feet` the speed under which he steps any way (a planted cut raises it).
function drive(p, ux, uy, want, dt, push, dec, lat, d, cruise, planned, feet = PLANT) {
  const a = p.attrs;
  const vx = p.vx;
  const vy = p.vy;
  const sp = Math.sqrt(vx * vx + vy * vy);
  const s0 = curveS0(a, cruise);
  const gain = (a.accel * push) / (a.speed * S0_OVER_TOP); // 1 / tau
  if (p.kin) {
    p.kin.want = want;
    p.kin.asked = true;
  }
  if (feet > PLANT && sp < feet && sp > 0.4 && want > 0.4) {
    // Planted for a cut: he swings round on the spot and keeps moving.
    const hx = vx / sp;
    const hy = vy / sp;
    const c = hx * ux + hy * uy;
    const cross = hx * uy - hy * ux;
    const w = Math.min(PIVOT, 10 / sp) * dt;
    const sw = sin(w);
    let nx = ux;
    let ny = uy;
    if (c < 0 || Math.abs(cross) > sw) {
      const cw = cos(w);
      const sg = cross < 0 ? -sw : sw;
      nx = hx * cw - hy * sg;
      ny = hy * cw + hx * sg;
      const l = Math.sqrt(nx * nx + ny * ny);
      nx /= l;
      ny /= l;
    }
    const lim = 3.5 * dt;
    const v = want > sp ? Math.min(want, sp + lim) : Math.max(want, sp - lim);
    p.vx = nx * v;
    p.vy = ny * v;
    return;
  }
  if (sp < feet) {
    // On his feet at walking pace: any direction, limited by his legs.
    const wx = ux * want;
    const wy = uy * want;
    let ex = wx - vx;
    let ey = wy - vy;
    const e = Math.sqrt(ex * ex + ey * ey);
    const along = sp > 1e-6 ? (vx * ux + vy * uy) / sp : 1;
    const lim = (along < 0.3 || want < sp ? Math.max(dec, 3) : gain * (s0 - sp)) * dt;
    if (e > lim) {
      ex *= lim / e;
      ey *= lim / e;
    }
    p.vx = vx + ex;
    p.vy = vy + ey;
    return;
  }
  const hx = vx / sp;
  const hy = vy / sp;
  const c = clamp(hx * ux + hy * uy, -1, 1);
  const cross = hx * uy - hy * ux;
  let target = want;
  let v = sp;
  let nx = hx;
  let ny = hy;
  if (c < REVERSE) {
    // Coming back on himself: plant and stop.
    v = Math.max(0, sp - (a.usage ? Math.max(dec, a.decel) : dec) * dt);
    p.vx = hx * v;
    p.vy = hy * v;
    return;
  }
  if (c < 0.99999) {
    const s = Math.abs(cross);
    // In a play a sharp change of direction costs speed.
    if (a.usage && !planned && c < 0.75) target = Math.min(target, Math.max(2.8, a.speed * (0.5 + 0.6 * c)));
    // A spot inside his turning circle: slow until the circle fits.
    if (!planned && d < 30 && s > 0.05 && c < 0.97) {
      const r = d / (2 * s);
      target = Math.min(target, Math.max(2, Math.sqrt(lat * r * 1.15)));
    }
    const w = (lat / Math.max(sp, 2)) * dt;
    const sw = sin(w);
    if (c > 0 && s <= sw) {
      nx = ux;
      ny = uy;
    } else {
      const cw = cos(w);
      const sg = cross < 0 ? -sw : sw;
      nx = hx * cw - hy * sg;
      ny = hy * cw + hx * sg;
      const l = Math.sqrt(nx * nx + ny * ny);
      nx /= l;
      ny /= l;
    }
  }
  if (target > v) v = Math.min(target, v + Math.max(a.usage ? 0.3 : 0, gain * (s0 - v)) * dt);
  else v = Math.max(target, v - dec * dt);
  p.vx = nx * v;
  p.vy = ny * v;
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

const KIN_EASE = 0.25; // share of each step's change that shows in p.kin

export function integrate(p, dt) {
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  const sp = speedOf(p);
  const turnRate = p.side === "D" ? 7.5 : 11;
  let target;
  if (p.faceTarget) target = atan2(p.faceTarget.y - p.y, p.faceTarget.x - p.x);
  else if (sp > 0.6) target = atan2(p.vy, p.vx);
  if (p.legs && p.legs.face != null) {
    // Set for this step by coverFace (cover-move.js).
    p.facing = p.legs.face;
    p.legs.face = null;
  } else if (target !== undefined) p.facing = rotateToward(p.facing, target, turnRate * dt);
  p.x = clamp(p.x, -2, 55.3);
  const k = p.kin;
  if (k && dt > 0) {
    const ax = (p.vx - k.vx) / dt;
    const ay = (p.vy - k.vy) / dt;
    k.ax += (clamp(ax, -20, 20) - k.ax) * KIN_EASE;
    k.ay += (clamp(ay, -20, 20) - k.ay) * KIN_EASE;
    kinOf(p, k.ax, k.ay, k);
    k.vx = p.vx;
    k.vy = p.vy;
    if (!k.asked) k.want = sp;
    k.asked = false;
    if (sp < 0.4) k.gait = "still";
    else if (!p.faceTarget) k.gait = "run";
    else {
      const c = (cos(p.facing) * p.vx + sin(p.facing) * p.vy) / sp;
      k.gait = c > 0.5 ? "run" : c > -0.32 ? "shuffle" : "pedal";
    }
  }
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

// Code still tuned to the earlier legs (attrs.was, kept by takeBody) borrows
// them for one step: lendLegs before it, returnLegs after.
export function lendLegs(p) {
  const a = p.attrs;
  if (!a.was) return null;
  p.attrs = a.was;
  return a;
}
export function returnLegs(p, now) {
  if (now) p.attrs = now;
}
export const oldLegs = (p) => p.attrs.was || p.attrs;

// `fn(state, p, ...)` run on p's earlier legs.
export const onOldLegs = (fn) => (state, p, ...rest) => {
  const now = lendLegs(p);
  const out = fn(state, p, ...rest);
  returnLegs(p, now);
  return out;
};

// steer, moveDir and brake on a man's earlier legs, for code tuned to them.
export function oldSteer(p, tx, ty, dt, opts) {
  const now = lendLegs(p);
  steer(p, tx, ty, dt, opts);
  returnLegs(p, now);
}
export function oldMoveDir(p, ux, uy, speedFrac, dt) {
  const now = lendLegs(p);
  moveDir(p, ux, uy, speedFrac, dt);
  returnLegs(p, now);
}
export function oldBrake(p, dt) {
  const now = lendLegs(p);
  brake(p, dt);
  returnLegs(p, now);
}

// Seconds for a man moving at `v` toward a spot `D` yards off (below 0 when
// he is moving away) to cover it flat out.
export function closeTime(p, D, v, cap) {
  const a = p.attrs;
  let t = 0;
  if (v < 0) {
    t = -v / a.decel;
    D += (v * v) / (2 * a.decel);
    v = 0;
  }
  return t + timeToCover(a, v, D, cap ?? a.speed);
}
