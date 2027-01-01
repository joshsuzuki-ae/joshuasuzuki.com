import { FIELD_WIDTH, GRAVITY, END_LINE_OPP } from "./field.js";
import { angleDiff, clamp, pointSegment } from "./geom.js";
import { hypot, atan2, sin, cos, log, exp } from "./math.js";
import { createRng } from "./rng.js";
import { driftShare } from "./play-clock.js";

// `time`: flight time as a share of the measured fit (fitTime), every 5 yards
// from 5 to 60. `vh` is a nominal speed only; ask throwSpeed. `catchZ` is
// where a throw of that kind usually arrives; each throw varies around it.
export const THROW_TYPES = {
  bullet: { name: "Bullet", vh: 22, catchZ: 1.5, sd: 0, time: [0.97, 0.965, 0.97, 0.97, 0.97, 0.965, 0.96, 0.965, 0.97, 0.965, 0.96, 0.955] },
  touch: { name: "Touch", vh: 20.5, catchZ: 1.65, sd: 0.12, time: [1.04, 1.015, 1.01, 1.01, 1.0, 0.995, 1.0, 1.015, 1.03, 1.02, 1.01, 1.0] },
  lob: { name: "Lob", vh: 18.5, catchZ: 1.8, sd: 0.3, time: [1.14, 1.11, 1.1, 1.1, 1.09, 1.09, 1.09, 1.1, 1.1, 1.09, 1.08, 1.08] },
};

const RELEASE_Z = 2.2;
// A shovel flip, underhand from about belt height.
const FLIP_Z = 1.0;
// The farthest he throws it in the air, in yards, at full arm.
export const MAX_AIR = 62;

// The arm a throw under free scrambling is thrown with, and the farthest he
// leads a man with it. `run` is freeThrow's answer (free-scramble-throw.js).
export function runArm(knobs, run, hit = false) {
  return Math.min(run.arm || 1, hit ? 0.88 : 1) * knobs.arm;
}

export function runReach(knobs, run) {
  return MAX_AIR * knobs.arm * (run.reach || 1);
}

// Typical flight time of a real throw over `dist` yards (fitted to about
// 5,000 tracked completions): quick and flat up close, bending up past 22.
const FIT = { a: 0.22627, s1: 0.03041, s2: 0.05808, x0: 22.27233, w: 2.79864 };
const fitAt = (d) => {
  const z = (d - FIT.x0) / FIT.w;
  return FIT.a + FIT.s1 * d + (FIT.s2 - FIT.s1) * FIT.w * (z > 30 ? z : log(1 + exp(z)));
};
const FIT_6 = fitAt(6);
export function fitTime(dist) {
  return dist < 6 ? (Math.max(0, dist) * FIT_6) / 6 : fitAt(dist);
}

// Flight time of a throw of `typeKey` over `dist` yards.
export function flightTime(typeKey, dist, armScale = 1) {
  const type = THROW_TYPES[typeKey] || THROW_TYPES.bullet;
  const u = clamp((dist - 5) / 5, 0, 11);
  const i = Math.min(10, Math.floor(u));
  const k = type.time[i] + (type.time[i + 1] - type.time[i]) * (u - i);
  return Math.max(0.18, (fitTime(dist) * k) / armScale);
}

// Average horizontal speed for a throw of `dist` yards.
export function throwSpeed(typeKey, dist, armScale = 1) {
  const d = Math.max(0.5, dist);
  return d / flightTime(typeKey, d, armScale);
}

// How this snap's throw to one man differs from the usual: a little harder
// or softer (`arm`, a scale on the arm) and higher or lower at the catch
// (`dz`). The lead and the throw read the same one.
const ARM_SPREAD = 0.09; // about 7% either way in flight time
const Z_SPREAD = 0.2;
export function throwFeel(state, id) {
  if (!id || state.physics !== 2) return NO_FEEL;
  if (!state.feel) state.feel = {};
  let f = state.feel[id];
  if (!f) {
    const g = createRng(`${state.setup ? state.setup.seed : 1}:feel:${id}`);
    const u = () => g.next() + g.next() - 1; // -1..1, peaked in the middle
    f = state.feel[id] = { arm: 1 + u() * ARM_SPREAD * 1.4, dz: u() * Z_SPREAD * 1.4 };
  }
  return f;
}
const NO_FEEL = { arm: 1, dz: 0 };

// Solve the arc for a throw from `from` to `to` at a throw type, returning
// flight time, initial vertical speed and apex height.
export function solveArc(from, to, typeKey, armScale = 1, releaseZ = RELEASE_Z, catchZ = null) {
  const type = THROW_TYPES[typeKey] || THROW_TYPES.bullet;
  const dist = hypot(to.x - from.x, to.y - from.y);
  const T = flightTime(typeKey, dist, armScale);
  const vh = dist / T;
  const z = catchZ ?? type.catchZ;
  const vz0 = (z - releaseZ + 0.5 * GRAVITY * T * T) / T;
  const apex = vz0 > 0 ? releaseZ + (vz0 * vz0) / (2 * GRAVITY) : releaseZ;
  return { dist, vh, T, vz0, apex, catchZ: z, releaseZ };
}

export function ballHeightAt(ball, s) {
  return (ball.releaseZ ?? RELEASE_Z) + ball.vz0 * s - 0.5 * GRAVITY * s * s;
}

// Accuracy: the standard deviation (yards) of where the ball ends up relative
// to the aim point, from the QB's platform, pressure, eyes and distance.
export function throwError(ctx) {
  const parts = [];
  const add = (label, v) => {
    if (v > 0.01) parts.push({ label, v });
    return v;
  };
  let sd = 0.42 * ctx.accuracyScale * clamp(ctx.dist / 6, 0.72, 1);
  sd += add("distance", Math.max(0, ctx.dist - 10) * 0.013);
  sd += add("type", THROW_TYPES[ctx.type].sd);
  // A rusher on him costs more the farther he has to put it: a deep ball
  // thrown with the rush closing misses like one, while short dump-offs under
  // pressure do not scatter like intermediate throws.
  const reach = ctx.dist < 10 ? clamp(ctx.dist / 10, 0.35, 1) : 1 + (ctx.dist - 10) / 20;
  if (ctx.pressure === "muddy") sd += add("pressure", 0.32 * reach);
  if (ctx.pressure === "hurried") sd += add("pressure", 0.75 * reach);
  if (ctx.hit) sd += add("hit as he threw", 1.5);
  // Screens and dump-offs come off the drop; a deep throw needs his feet.
  if (ctx.platform === "dropping") sd += add("feet not set", 0.4 * clamp(ctx.dist / 12, 0.35, 1));
  // Under free scrambling the whole cost of his feet is in ctx.run.
  if (ctx.platform === "resetting" && !ctx.run) sd += add("resetting feet", 0.22);
  if (ctx.run) sd += add(ctx.run.label || "throwing on the run", ctx.run.sd || 0);
  else if (ctx.moving > 1.2) {
    const across = Math.abs(angleDiff(ctx.moveAngle, ctx.throwAngle)) > Math.PI / 2 ? 1 : 0.35;
    sd += add(across === 1 ? "throwing across his body" : "throwing on the run", ctx.moving * 0.07 * across + 0.15);
  }
  const eyeOff = Math.abs(angleDiff(ctx.eyeAngle, ctx.throwAngle));
  if (eyeOff > 0.45) sd += add("eyes not on the target", clamp((eyeOff - 0.45) * 0.9, 0, 1.2) * ctx.eyeLock);
  return { sd, parts };
}

export function launch(state, aim, typeKey, opts, rng) {
  const qb = state.qb;
  const from = { x: qb.x, y: qb.y };
  const dist = hypot(aim.x - from.x, aim.y - from.y);
  const throwAngle = atan2(aim.y - from.y, aim.x - from.x);
  // Backpedaling in the drop isn't throwing on the run; drifting sideways or
  // up the pocket is.
  const mvx = qb.vx * driftShare(state);
  const mvy = Math.max(0, qb.vy) * driftShare(state);
  const err = throwError({
    dist,
    type: typeKey,
    pressure: opts.pressure,
    hit: opts.hit,
    platform: opts.platform,
    moving: hypot(mvx, mvy),
    moveAngle: atan2(mvy, mvx),
    throwAngle,
    eyeAngle: opts.eyeAngle,
    eyeLock: state.knobs.eyeLock,
    accuracyScale: state.knobs.accuracy,
    run: opts.run || null,
  });
  if (state.weather && state.weather.kind === "rain") {
    err.sd += 0.12;
    err.parts.push({ label: "wet ball", v: 0.12 });
  }
  const along = opts.noError ? 0 : rng.gauss(0, err.sd * 0.9);
  const lateral = opts.noError ? 0 : rng.gauss(0, err.sd);
  const ux = cos(throwAngle);
  const uy = sin(throwAngle);
  const target = { x: aim.x + ux * along - uy * lateral, y: aim.y + uy * along + ux * lateral };
  // (setup.screenRules holds the depth a screen comes down at.)
  const hold = () => {
    if (opts.maxY != null && target.y > opts.maxY) target.y = opts.maxY;
    if (opts.minY != null && target.y < opts.minY) target.y = opts.minY;
  };
  hold();
  const feel = throwFeel(state, opts.targetId);
  const armScale = (opts.run && opts.run.arm ? runArm(state.knobs, opts.run, opts.hit) : (opts.platform === "moving" || opts.hit ? 0.88 : 1) * state.knobs.arm) * feel.arm;
  // A flip (the shovel) leaves from the hip, not over the shoulder.
  const releaseZ = opts.flip ? FLIP_Z : RELEASE_Z;
  const catchZ = clamp((THROW_TYPES[typeKey] || THROW_TYPES.bullet).catchZ + feel.dz, 1.3, 2.0);
  let arc = solveArc(from, target, typeKey, armScale, releaseZ, catchZ);
  // Wind pushes the ball in proportion to its hang time squared; the higher
  // the arc, the more it rides. Throwaways sail too, but nobody's catching them.
  const w = state.weather ? state.weather.wind : null;
  let drift = 0;
  if (w && (w.x || w.y)) {
    const k = 0.032 * (typeKey === "lob" ? 1.25 : typeKey === "touch" ? 1 : 0.8);
    const dx = w.x * arc.T * arc.T * k;
    const dy = w.y * arc.T * arc.T * k;
    target.x += dx;
    target.y += dy;
    hold();
    drift = hypot(dx, dy);
    arc = solveArc(from, target, typeKey, armScale, releaseZ, catchZ);
  }
  const targetRec = opts.targetId && state.byId ? state.byId[opts.targetId] : null;
  const releaseDef = {};
  for (const d of state.defense || []) {
    if (d.rush && d.rush.phase !== "dropped") continue;
    const qbAngle = atan2(from.y - d.y, from.x - d.x);
    const eyesOnQb = Math.abs(angleDiff(d.facing, qbAngle)) < 1.25;
    const distAim = hypot(d.x - aim.x, d.y - aim.y);
    const distLine = pointSegment(d, from, aim).d;
    const distRec = targetRec ? hypot(d.x - targetRec.x, d.y - targetRec.y) : Infinity;
    const assign = d.ai && d.ai.assign;
    const z = assign && assign.t === "zone" && state.zones ? state.zones[assign.zone] : null;
    const isDeepZone = !!(z && z.kind === "deep");
    const assignedOff = assign && assign.t === "man" && assign.targetId && state.byId ? state.byId[assign.targetId] : null;
    const isPrimaryMan = !!(assign && assign.t === "man" && (!assignedOff || assignedOff.status !== "blocking"));
    const isUnderHelper =
      !isDeepZone &&
      !isPrimaryMan &&
      !!(d.ai && (d.ai.helpExtra || d.ai.helpId || d.ai.deepRobId || (assignedOff && assignedOff.status === "blocking")));
    releaseDef[d.id] = { eyesOnQb, distAim, distLine, distRec, isUnderHelper };
  }
  state.ball = {
    state: "air",
    type: typeKey,
    from,
    aim: { ...aim },
    target,
    T: arc.T,
    vz0: arc.vz0,
    apex: arc.apex,
    catchZ: arc.catchZ,
    releaseT: state.t,
    x: from.x,
    y: from.y,
    z: releaseZ,
    releaseZ,
    targetId: opts.targetId || null,
    throwaway: !!opts.throwaway,
    error: err,
    windDrift: drift,
    touched: [],
    releaseDef,
  };
  return state.ball;
}

// Off-picture underneath helpers closing from more than 7.5 yd away with their
// backs to the quarterback can break the pass up if they get there, but do not
// intercept a ball they could not see leave his hand. Deep-zone defenders,
// primary man defenders, and any defender in the throwing picture keep their
// full pick chance whichever way their hips face at release.
const HELPER_PICTURE_DIST = 7.5;
const HELPER_LINE_DIST = 4.5;

function catchVisibility(b, d) {
  const rel = b.releaseDef && b.releaseDef[d.id];
  if (!rel || !rel.isUnderHelper || rel.eyesOnQb) return 1;
  if (rel.distAim <= HELPER_PICTURE_DIST || rel.distRec <= HELPER_PICTURE_DIST || rel.distLine <= HELPER_LINE_DIST) return 1;
  return 0;
}

export function ballStep(state, dt) {
  const b = state.ball;
  const s = Math.min(state.t - b.releaseT, b.T);
  const k = s / b.T;
  b.x = b.from.x + (b.target.x - b.from.x) * k;
  b.y = b.from.y + (b.target.y - b.from.y) * k;
  b.z = ballHeightAt(b, s);
  return s >= b.T - 1e-6 ? "arrived" : "flying";
}

// Could a defender get a hand on the ball as it passes him in flight?
export function inFlightContest(state, rng) {
  const b = state.ball;
  const s = state.t - b.releaseT;
  if (s < 0.1 || b.throwaway) return null;
  const remain = b.T - s;
  if (remain < 0.12) return null; // the catch point handles the end of the flight
  for (const d of state.defense) {
    if (b.touched.includes(d.id)) continue;
    const dh = hypot(d.x - b.x, d.y - b.y);
    const reach = d.attrs.reach + (d.rush ? 0.35 : 0.25);
    if (dh > 0.95 || b.z > reach || b.z < 0.4) continue;
    b.touched.push(d.id);
    const ballAngle = atan2(b.from.y - d.y, b.from.x - d.x);
    const facing = Math.abs(angleDiff(d.facing, ballAngle)) < 1.3;
    if (d.rush) {
      // Hands up at the line: only a rusher right in the QB's face, early in the flight.
      const nearQb = hypot(d.x - b.from.x, d.y - b.from.y) < 2.6;
      if (s < 0.3 && nearQb && rng.chance(0.12)) return { kind: "batted", by: d.id };
      continue;
    }
    if (!facing) {
      if (rng.chance(0.18)) return { kind: "tipped", by: d.id };
      continue;
    }
    const speedFactor = b.type === "bullet" ? 0.75 : 1;
    const vis = catchVisibility(b, d);
    const baseInt = (0.32 + d.attrs.hands * 0.35) * speedFactor * state.knobs.ballHawk * (1 - dh);
    const pInt = baseInt * vis;
    const r = rng.next();
    if (r < pInt) return { kind: "int", by: d.id };
    if (r < pInt + 0.38 + (baseInt - pInt)) return { kind: "tipped", by: d.id };
  }
  return null;
}

// How near a defender is to a point, counting how far his speed toward it
// carries him in `t` seconds (the time a ball takes to be secured, or to
// pass him). A man going away from it is only as near as he stands. Used for
// the ball in flight and at the catch.
// Close in, he is already at the ball: the credit fades in from CREDIT_FROM
// yards to its full measure at CREDIT_FULL, so a ball contested today plays
// as it did at its center and nothing falls off a radius.
export const CATCH_REACH_T = 0.16;
// A short ball comes in on a line and is his as it arrives; a long one comes
// down on a slower, higher arc that a closing man can arrive with. The time
// he is given grows from nothing at ARRIVE_FROM yards downfield to all of it
// at ARRIVE_FULL.
const ARRIVE_FROM = 6;
const ARRIVE_FULL = 20;
export const arrivalShare = (downfield) => clamp((downfield - ARRIVE_FROM) / (ARRIVE_FULL - ARRIVE_FROM), 0, 1);
const CREDIT_FROM = 1.2;
const CREDIT_FULL = 1.8;
export function closingDistance(d, P, t, rec = null) {
  const dx = P.x - d.x;
  const dy = P.y - d.y;
  const dist = hypot(dx, dy);
  const toward = dist > 1e-6 ? ((d.vx || 0) * dx + (d.vy || 0) * dy) / dist : 0;
  // A man trailing the receiver, coming from behind along his path, closes on
  // the ball only as the receiver runs on to it: no credit. One across his
  // path (under it, over it) or in front of him gets it all.
  let across = 1;
  const rs = rec ? hypot(rec.vx || 0, rec.vy || 0) : 0;
  if (rs > 1 && dist > 1e-6) across = 1 - Math.max(0, ((rec.vx || 0) * dx + (rec.vy || 0) * dy) / (rs * dist));
  const w = clamp((dist - CREDIT_FROM) / (CREDIT_FULL - CREDIT_FROM), 0, 1);
  return Math.max(0, dist - w * across * Math.max(0, toward) * t);
}

// Air yards past which a contested ball is broken up more than picked, and
// over how many more the change comes in full.
const DEEP_CONTEST_FROM = 12;
const DEEP_CONTEST_OVER = 10;
const DEEP_INT_CUT = 0.4;
const UNDER_INT = 1.6;
const DEEP_PBU_ADD = 0.15;

// Resolve the catch point. Returns { kind: complete|incomplete|int|pbu, ... }.
export function resolveCatch(state, rng) {
  const b = state.ball;
  const P = { x: b.target.x, y: b.target.y };
  if (b.throwaway) return { kind: "incomplete", why: "thrown away" };
  const oob = P.x < 0.15 || P.x > FIELD_WIDTH - 0.15 || P.y > END_LINE_OPP;
  let rec = null;
  let dr = Infinity;
  for (const r of state.receivers) {
    if (r.status === "blocking" || r.route?.stalk || r.screenBlock) continue;
    const d = hypot(r.x - P.x, r.y - P.y);
    if (d < dr) {
      dr = d;
      rec = r;
    }
  }
  let def = null;
  let dd = Infinity;
  for (const d of state.defense) {
    if (d.rush && d.rush.phase !== "dropped") continue;
    const dist = hypot(d.x - P.x, d.y - P.y);
    if (dist < dd) {
      dd = dist;
      def = d;
    }
  }
  const hawk = state.knobs.ballHawk;
  const sep = dd - dr;
  const info = { rec, dr, def, dd, sep, P };
  if (oob) {
    const nearLine = P.x > -0.6 && P.x < FIELD_WIDTH + 0.6 && P.y <= END_LINE_OPP;
    if (rec && dr < 1.2 && nearLine && rng.chance(0.55)) return { kind: "complete", ...info, toeTap: true };
    return { kind: "incomplete", why: "out of bounds", ...info };
  }
  // A ball that comes down deep is far more often broken up than caught by
  // the man who got there: he's running with the receiver, not set under it.
  const deep = clamp((P.y - state.los - DEEP_CONTEST_FROM) / DEEP_CONTEST_OVER, 0, 1);
  // Underneath, a defender on the ball is set under it and takes it about
  // more often (UNDER_INT); deep, he's running with the man.
  const intShare = (1 - DEEP_INT_CUT * deep) * (1 + (UNDER_INT - 1) * (1 - deep));
  // The defender gets there first.
  if (def && dd < 1.25 && (dd + 0.3 < dr || dr > 1.7)) {
    const ballAngle = atan2(b.from.y - def.y, b.from.x - def.x);
    const facing = Math.abs(angleDiff(def.facing, ballAngle)) < 1.4;
    const vis = catchVisibility(b, def);
    const baseInt = clamp((0.22 + def.attrs.hands * 0.4) * (facing ? 1 : 0.55) * hawk * (1.3 - dd), 0, 0.85) * intShare;
    const pInt = baseInt * vis;
    const r = rng.next();
    if (r < pInt) return { kind: "int", ...info };
    if (r < pInt + 0.55 + DEEP_PBU_ADD * deep + (baseInt - pInt)) return { kind: "pbu", ...info };
  }
  // He went out of bounds before the ball got there.
  if (rec && dr <= 1.75 && (rec.x < 0 || rec.x > FIELD_WIDTH || rec.y > END_LINE_OPP)) return { kind: "incomplete", why: "out of bounds", ...info };
  if (!rec || dr > 1.75) {
    return { kind: "incomplete", why: dr > 1.75 && b.target.y > (rec ? rec.y : 0) ? "overthrown" : "uncatchable", ...info };
  }
  // A ball on his body, uncontested, is caught about 94 times in 100 by a
  // receiver or a back (hands 0.82): the NFL drops about 4% of catchable balls,
  // and a few more of the ones thrown hard from close.
  let p = rec.attrs.hands + 0.12;
  p *= dr < 0.65 ? 1 : clamp(1 - (dr - 0.65) * 0.55, 0.3, 1);
  // The man who can get a hand in as it arrives: the nearest by how close he
  // is and how fast he is closing (closingDistance). A pick still needs him
  // truly at the ball, nearer it than the receiver.
  let near = null;
  let de = Infinity;
  for (const d of state.defense) {
    if (d.rush && d.rush.phase !== "dropped") continue;
    const e = closingDistance(d, P, CATCH_REACH_T * arrivalShare(P.y - state.los), rec);
    if (e < de) {
      de = e;
      near = d;
    }
  }
  if (near && de < 1.6) {
    const at = hypot(near.x - P.x, near.y - P.y);
    p *= 0.45 + 0.55 * clamp(de / 1.6, 0, 1);
    const vis = catchVisibility(b, near);
    const baseInt = at < dr && at < 1.6 ? 0.2 * hawk * (1.6 - at) * intShare : 0;
    if (baseInt > 0 && rng.chance(baseInt)) {
      if (vis >= 1) return { kind: "int", ...info };
      return { kind: "pbu", ...info };
    }
    if (rng.chance(0.35 * (1.6 - de))) return { kind: "pbu", ...info };
  }
  if (b.type === "bullet" && b.T < 0.45 && dr > 0.5) p *= 0.93;
  p = clamp(p, 0.05, 0.97);
  if (rng.chance(p)) return { kind: "complete", ...info };
  // Uncontested, it's a drop only if the ball was on him; a ball that came
  // down a yard off him is the throw's.
  return { kind: "incomplete", why: near && de < 1.6 ? "contested" : dr < 0.65 ? "dropped" : "off target", ...info };
}
