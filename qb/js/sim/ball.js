import { FIELD_WIDTH, GRAVITY, END_LINE_OPP } from "./field.js";
import { angleDiff, clamp, pointSegment } from "./geom.js";
import { hypot, atan2, sin, cos, log, exp } from "./math.js";
import { createRng } from "./rng.js";
import { driftShare } from "./play-clock.js";
import { flightOn, launchBody, flightBody } from "./ball-body.js";

// `time`: flight time as a share of the measured fit (fitTime), every 5 yards
// from 5 to 60. `vh` is a nominal speed only; ask throwSpeed. `catchZ` is
// where a throw of that kind usually arrives; each throw varies around it.
export const THROW_TYPES = {
  bullet: { name: "Bullet", vh: 22, catchZ: 1.5, sd: 0, time: [0.97, 0.97, 0.97, 0.97, 0.97, 0.965, 0.965, 0.97, 0.97, 0.97, 0.965, 0.96] },
  touch: { name: "Touch", vh: 20.5, catchZ: 1.65, sd: 0.12, time: [1.04, 1.015, 1.01, 1.01, 1.0, 0.995, 1.0, 1.015, 1.025, 1.015, 1.01, 1.0] },
  lob: { name: "Lob", vh: 18.5, catchZ: 1.8, sd: 0.3, time: [1.2, 1.17, 1.15, 1.14, 1.13, 1.13, 1.13, 1.13, 1.12, 1.11, 1.1, 1.09] },
};

// Throws in play on the measured model (state.physics === 2).
export const FLIGHT = {
  // Each throw's pace about the usual, in shares of the fit for one standard
  // deviation: a shorter quick side and a longer slow one, as tracked.
  quick: 0.095,
  slow: 0.14,
  most: 2.3, // standard deviations either way at most
  // The spread narrows from `wide` yards to `narrow`, down to `deep` of it.
  wide: 12,
  narrow: 48,
  deep: 0.55,
  // What a bullet in play adds to its table: in First Person nearly every
  // throw is one, so it carries the whole spread of real throws.
  shift: 0.005,
  // Share of that spread a touch throw and a lob take, quick side and slow.
  touch: [0.9, 0.85],
  lob: [0.75, 0.5],
  // Least gap between the kinds for the same throw.
  gap: 0.02,
  lobGap: 0.05,
  // Pace by route, from tracking: timing throws come out harder, throws to
  // a man running across or to the flat are laid in.
  route: {
    hitch: -0.035, stick: -0.03, snag: -0.03, curl: -0.025, comeback: -0.025, angle: -0.03, whip: -0.025,
    slant: -0.02, glance: -0.02, quickOut: -0.02, out: -0.02, speedOut: -0.02, stickOut: -0.02,
    dig: -0.01, daggerDig: -0.01, basic: -0.01, post: -0.005, corner: 0.005, sail: 0.005,
    go: 0.02, fade: 0.02, seam: 0.02, bendSeam: 0.02, sluggo: 0.02, outUp: 0.02,
    shallow: 0.025, meshHigh: 0.025, meshLow: 0.025, deepCross: 0.025,
    flat: 0.04, arrow: 0.035, swing: 0.04, checkdown: 0.035, wheel: 0.06,
  },
  zSpread: 0.28,
  // Arm left throwing on the move outside free scrambling, and when hit.
  moveArm: 0.96,
  hitArm: 0.9,
  // Arm lost throwing on the run under free scrambling: all of the first
  // `runArm` of it and `runArmPast` of the rest. Defenders close on a slower
  // deep ball sooner than they used to.
  runArm: 0.05,
  runArmPast: 0.4,
};

// The same for where the ball comes down (throwError).
export const AIM = {
  base: 0.42,
  perYard: 0.013, // for each yard past 10
  type: { bullet: 0, touch: 0.06, lob: 0.15 },
  muddy: 0.28,
  hurried: 0.5,
  hit: 1.5,
  // Scale on what a run under free scrambling adds, for a throw of 10 yards
  // or less and for one of 25 or more.
  run: [1.3, 0.55],
  // Thrown off the drop: `feet` yards just before his feet are set, growing
  // to `feetMost` over the `feetOver` seconds before that. None of it on a
  // throw of `feetShort` yards or less, all from `feetLong`.
  feet: 0.25,
  feetMost: 0.75,
  feetOver: 0.3,
  feetShort: 6,
  feetLong: 16,
  // Thrown to a spot past a break he hasn't come to. The lead knows where
  // he will be; a passer is guessing. Up to `guess` yards, all of it
  // `guessOver` seconds before the route may be thrown (route-run.js
  // run.readyT). Inside that, up to `guessIn` of it for a break still more
  // than `guessFree` seconds off, in full from a turn of `guessTurn[1]`
  // radians. With his feet unset too, `both` of the smaller cost counts.
  guess: 0.6,
  guessOver: 0.4,
  guessIn: 0.6,
  guessFree: { speed: 0.2, square: 0.15, stop: 0.5 },
  guessTurn: [0.55, 0.9],
  both: 0.5,
};

const RELEASE_Z = 2.2;
// A shovel flip, underhand from about belt height.
const FLIP_Z = 1.0;
// The farthest he throws it in the air, in yards, at full arm.
export const MAX_AIR = 62;

// The arm a throw under free scrambling is thrown with, and the farthest he
// leads a man with it. `run` is freeThrow's answer (free-scramble-throw.js).
export function runArm(knobs, run, hit = false, physics = 1) {
  if (physics === 2) {
    const lost = 1 - (run.arm || 1);
    const arm = 1 - Math.min(lost, FLIGHT.runArm) - Math.max(0, lost - FLIGHT.runArm) * FLIGHT.runArmPast;
    return Math.min(arm, hit ? FLIGHT.hitArm : 1) * knobs.arm;
  }
  return Math.min(run.arm || 1, hit ? 0.88 : 1) * knobs.arm;
}

// The arm any other throw leaves with.
export function setArm(knobs, platform, hit, physics = 1) {
  if (physics === 2) return (hit ? FLIGHT.hitArm : platform === "moving" ? FLIGHT.moveArm : 1) * knobs.arm;
  return (platform === "moving" || hit ? 0.88 : 1) * knobs.arm;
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

function share(typeKey, dist) {
  const type = THROW_TYPES[typeKey] || THROW_TYPES.bullet;
  const u = clamp((dist - 5) / 5, 0, 11);
  const i = Math.min(10, Math.floor(u));
  return type.time[i] + (type.time[i + 1] - type.time[i]) * (u - i);
}

// Flight time of a throw of `typeKey` over `dist` yards.
export function flightTime(typeKey, dist, armScale = 1) {
  return Math.max(0.18, (fitTime(dist) * share(typeKey, dist)) / armScale);
}

// Average horizontal speed for a throw of `dist` yards.
export function throwSpeed(typeKey, dist, armScale = 1) {
  const d = Math.max(0.5, dist);
  return d / flightTime(typeKey, d, armScale);
}

// How this snap's throw to one man differs from the usual: harder or softer
// (`pace`, in standard deviations, and `lean`, his route's) and higher or
// lower at the catch (`dz`). The lead and the throw read the same one
// through feelArm; `arm` is what that gives a bullet of 20 yards.
export function throwFeel(state, id) {
  if (!id || state.physics !== 2) return NO_FEEL;
  if (!state.feel) state.feel = {};
  let f = state.feel[id];
  const r = state.byId ? state.byId[id] : null;
  const lean = (r && FLIGHT.route[(r.route && r.route.key) || r.routeKey]) || 0;
  if (!f) {
    const g = createRng(`${state.setup ? state.setup.seed : 1}:feel:${id}`);
    f = state.feel[id] = { arm: 1, pace: clamp(g.gauss(0, 1), -FLIGHT.most, FLIGHT.most), lean, dz: (g.next() + g.next() - 1) * FLIGHT.zSpread };
    f.arm = feelArm(f, "bullet", 20);
  } else if (f.lean !== lean) {
    // (His route changed after the first look.)
    f.lean = lean;
    f.arm = feelArm(f, "bullet", 20);
  }
  return f;
}
const NO_FEEL = { arm: 1, dz: 0 };

// The scale on the arm that gives this throw its own pace. One draw serves
// all three kinds, so a bullet still beats a touch throw and that a lob.
export function feelArm(f, typeKey, dist) {
  if (f.pace === undefined) return f.arm;
  const F = FLIGHT;
  const w = 1 - (1 - F.deep) * clamp((dist - F.wide) / (F.narrow - F.wide), 0, 1);
  const side = f.pace < 0 ? 0 : 1;
  const dev = f.pace * (side ? F.slow : F.quick) * w;
  const kb = share("bullet", dist);
  const b = kb + F.shift + f.lean * w + dev;
  if (typeKey !== "touch" && typeKey !== "lob") return kb / b;
  const kt = share("touch", dist);
  const t = Math.max(b + F.gap, kt + f.lean * w * 0.5 + dev * F.touch[side]);
  if (typeKey === "touch") return kt / t;
  const kl = share("lob", dist);
  return kl / Math.max(t + F.lobGap, kl + dev * F.lob[side]);
}

// The height this throw arrives at.
export function feelZ(f, typeKey) {
  return clamp((THROW_TYPES[typeKey] || THROW_TYPES.bullet).catchZ + f.dz, 1.3, 2.0);
}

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
  const A = ctx.physics === 2 ? AIM : null;
  let sd = (A ? A.base : 0.42) * ctx.accuracyScale * clamp(ctx.dist / 6, 0.72, 1);
  sd += add("distance", Math.max(0, ctx.dist - 10) * (A ? A.perYard : 0.013));
  sd += add("type", A ? A.type[ctx.type] || 0 : THROW_TYPES[ctx.type].sd);
  // A rusher on him costs more the farther he has to put it: a deep ball
  // thrown with the rush closing misses like one, while short dump-offs under
  // pressure do not scatter like intermediate throws.
  const reach = ctx.dist < 10 ? clamp(ctx.dist / 10, 0.35, 1) : 1 + (ctx.dist - 10) / 20;
  if (ctx.pressure === "muddy") sd += add("pressure", (A ? A.muddy : 0.32) * reach);
  if (ctx.pressure === "hurried") sd += add("pressure", (A ? A.hurried : 0.75) * reach);
  if (ctx.hit) sd += add("hit as he threw", A ? A.hit : 1.5);
  // Screens and dump-offs come off the drop; a deep throw needs his feet.
  let feet = A && ctx.unset != null ? ctx.unset : 0;
  let guess = A && ctx.guess > 0 ? A.guess * ctx.guess : 0;
  if (guess > 0 && feet > 0) {
    if (feet > guess) guess *= A.both;
    else feet *= A.both;
  }
  if (A && ctx.unset != null) sd += add("feet not set", feet);
  else if (ctx.platform === "dropping") sd += add("feet not set", 0.4 * clamp(ctx.dist / 12, 0.35, 1));
  sd += add("ahead of his break", guess);
  // Under free scrambling the whole cost of his feet is in ctx.run.
  if (ctx.platform === "resetting" && !ctx.run) sd += add("resetting feet", 0.22);
  if (ctx.run) sd += add(ctx.run.label || "throwing on the run", (ctx.run.sd || 0) * (A ? A.run[0] + (A.run[1] - A.run[0]) * clamp((ctx.dist - 10) / 15, 0, 1) : 1));
  else if (ctx.moving > 1.2) {
    const across = Math.abs(angleDiff(ctx.moveAngle, ctx.throwAngle)) > Math.PI / 2 ? 1 : 0.35;
    sd += add(across === 1 ? "throwing across his body" : "throwing on the run", ctx.moving * 0.07 * across + 0.15);
  }
  const eyeOff = Math.abs(angleDiff(ctx.eyeAngle, ctx.throwAngle));
  if (eyeOff > 0.45) sd += add("eyes not on the target", clamp((eyeOff - 0.45) * 0.9, 0, 1.2) * ctx.eyeLock);
  return { sd, parts };
}

// Yards of scatter for a throw of `dist` yards let go off the drop, or null
// where the flat cost stands (screens, RPOs, free scrambling).
export function unsetFeet(state, dist, platform) {
  const d = state.drop;
  if (platform !== "dropping" || !d || !state.clock || state.free || state.screen || d.rpo || d.run || d.shovel || d.mesh) return null;
  const k = clamp(((state.clock.setAt ?? d.setTime) - state.t) / AIM.feetOver, 0, 1);
  return (AIM.feet + (AIM.feetMost - AIM.feet) * k) * clamp((dist - AIM.feetShort) / (AIM.feetLong - AIM.feetShort), 0, 1);
}

// How far ahead of `r`'s break a throw now is, 0 to 1. `T` is about how
// long the ball will be in the air. Quick routes and checkdowns may be
// thrown from the snap.
export function aheadOfBreak(state, r, T) {
  const route = r && r.route;
  const run = route && route.run;
  if (!run || run.left || r.status !== "route" || state.scramble) return 0;
  if (!route.readyAt && (route.depth === "short" || route.check)) return 0;
  let k = Number.isFinite(run.readyT) ? clamp((run.readyT - state.t) / AIM.guessOver, 0, 1) : 0;
  for (const b of r.breaks || []) {
    const dt = b.t - state.t;
    if (b.off != null || b.made || dt > T) continue;
    const turn = clamp((Math.abs(b.turn) - AIM.guessTurn[0]) / (AIM.guessTurn[1] - AIM.guessTurn[0]), 0, 1);
    k = Math.max(k, AIM.guessIn * turn * clamp((dt - (AIM.guessFree[b.kind] ?? 0.2)) / AIM.guessOver, 0, 1));
  }
  return k;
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
  const guess = state.physics === 2 && opts.targetId && state.byId ? aheadOfBreak(state, state.byId[opts.targetId], 0.2 + dist * 0.034) : 0;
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
    physics: state.physics,
    unset: state.physics === 2 && !opts.run && !opts.flip ? unsetFeet(state, dist, opts.platform) : null,
    guess,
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
  const armScale = (opts.pace ? 1 / opts.pace : 1) * (opts.run && opts.run.arm ? runArm(state.knobs, opts.run, opts.hit, state.physics) : setArm(state.knobs, opts.platform, opts.hit, state.physics)) * feelArm(feel, typeKey, dist);
  // A flip (the shovel) leaves from the hip, not over the shoulder.
  const releaseZ = opts.flip ? FLIP_Z : RELEASE_Z;
  const catchZ = feelZ(feel, typeKey);
  if (state.physics === 2) target.z = catchZ;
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
    ...(guess > 0 ? { guess } : null),
    windDrift: drift,
    touched: [],
    releaseDef,
  };
  if (state.solid) launchBody(state, state.ball, opts);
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

// Contests and catches on the measured model (state.physics === 2).
export const CATCH = {
  // Batted at the line: a rusher within `batNear` of where it was thrown
  // from, in its first `batFor` seconds. Engaged rushers now stand that near
  // in an ordinary pocket, and with a blocker on them seldom get a hand up.
  batNear: 2.4,
  batFor: 0.25,
  batWide: 0.75, // yards to either side of the ball's line
  bat: 0.09,
  batHeld: 0.15, // share of that for a rusher still on a block
  // In the lane.
  laneWide: 0.95,
  laneUp: 0.25,
  laneInt: 1.2,
  laneTip: 0.38,
  laneBlind: 0.18,
  bulletInt: 0.85, // a bullet is only a little quicker than the rest now
  // A receiver could run under most throws that miss him, so part of how
  // far off the aim the ball comes down is charged: `offShare` of what is
  // past `offFree` yards counts as yards he is off the ball.
  offFree: 0.55,
  offShare: 0.65,
  offDeep: 0.4, // the same share on a long throw, which he has time to run under
  guessOff: 0.4, // more of it when he had a break to make first (aheadOfBreak), and less let go free
  // Whether that miss beats him is settled as it leaves (meetSpot). When it
  // does he comes up `short` to `shortMost` yards off the ball, at least
  // `shortWide` of that to one side of its line, so it goes by him.
  short: 0.95,
  shortMost: 1.3,
  shortWide: 0.75,
  // A defender on the ball first: nearer it than the receiver by `firstBy`,
  // with `firstOff` of the charged miss counted against the receiver.
  first: 1.0,
  firstBy: 0.3,
  firstOff: 0.6,
  deepFirstOff: 0.45, // the same on a deep ball
  firstInt: 1,
  // The contest.
  contest: 1.6, // yards within which he contests it
  // Deep, a defender running with the receiver keeps about a yard off the
  // ball (cover-move.js COVER.strideOff), so the contest reaches farther:
  // `wide` yards are taken off his distance, coming in from `wideFrom` yards
  // downfield over the next `wideOver`, and it then spans `deepContest`.
  wide: 0.42,
  wideFrom: 14,
  wideOver: 9,
  deepContest: 1.5,
  // A second defender at a deep catch takes `help` yards more off, all of
  // it from `helpFull` yards in and none from `helpAt` out.
  help: 0.4,
  helpAt: 2.5,
  helpFull: 1.2,
  floor: 0.5, // share of the catch left with him on the ball
  deepFloor: 0.42, // and on a deep ball
  // A short throw into a tight window costs more than the contest alone
  // takes: `tight` of the catch with a defender `tightFull` to `tightTo`
  // yards off, coming in from `tightFrom` and gone by `tightOut`. All of it
  // to `tightAir` yards downfield, none `tightFade` yards past that.
  tight: 0.1,
  tightFrom: 0.8,
  tightFull: 1.5,
  tightTo: 1.9,
  tightOut: 2.8,
  tightAir: 9,
  tightFade: 4,
  pbu: 0.35,
  deepPbu: 0.02,
  pick: 0.24, // chance he takes it when he is on the ball with the receiver
  pickAt: 1.0, // yards within which he can
  deepPick: 0.36, // the same two on a deep ball, where picks keep to the tightest contests
  deepPickAt: 0.6,
  pickFront: 1.5, // times that with him between the ball and the passer
  underInt: 1.4,
  deepIntCut: 0.4,
  // A long throw is harder to finish even in the clear.
  longFrom: 25,
  longCost: 0.003, // for each yard past that
  longMost: 0.07,
  // A hard, short throw off his frame.
  hotT: 0.6,
  hot: 0.94,
};

// How much of the deep contest applies to a ball caught `air` yards downfield.
export const wideShare = (air) => clamp((air - CATCH.wideFrom) / CATCH.wideOver, 0, 1);
// Yards a second defender `second` yards off takes off the first one's distance.
export const helpOf = (second, air) => CATCH.help * wideShare(air) * clamp((CATCH.helpAt - second) / (CATCH.helpAt - CATCH.helpFull), 0, 1);

// Share of the catch a defender `de` yards off takes from a short throw
// caught `air` yards downfield, on top of the contest.
export function tightCost(de, air) {
  const C = CATCH;
  if (!(de > C.tightFrom && de < C.tightOut)) return 0;
  const near = clamp(Math.min((de - C.tightFrom) / (C.tightFull - C.tightFrom), (C.tightOut - de) / (C.tightOut - C.tightTo)), 0, 1);
  return C.tight * near * clamp(1 - (air - C.tightAir) / C.tightFade, 0, 1);
}

// How far off the receiver a throw plays, in yards: where he is, or what
// share of the miss his adjustment doesn't make good.
function missOf(b, dr) {
  if (!b.aim) return dr;
  const off = hypot(b.target.x - b.aim.x, b.target.y - b.aim.y);
  const g = b.guess || 0;
  const k = CATCH.offShare + (CATCH.offDeep - CATCH.offShare) * clamp((b.T - 0.8) / 1.2, 0, 1) + CATCH.guessOff * g;
  return Math.max(dr, 0.3 + Math.max(0, off - CATCH.offFree * (1 - g)) * k);
}

// Share of the catch left with the ball `miss` yards off him.
const keptOff = (miss) => (miss < 0.65 ? 1 : clamp(1 - (miss - 0.65) * 0.55, 0.2, 1));

// Where the receiver a throw is for goes to meet it. On a throw charged
// with a miss, whether he makes it good is settled once, with dice of its
// own, at the odds the miss costs: if he does he runs under it, and if not
// he comes up short of it toward where it was aimed. Kept on the ball as
// `short` ({ miss, beaten, x, y, gap }).
export function meetSpot(state, r) {
  const b = state.ball;
  if (state.physics !== 2 || !b.aim) return b.target;
  if (b.short === undefined) b.short = settleMiss(state, b, r);
  return b.short && b.short.beaten ? b.short : b.target;
}

function settleMiss(state, b, r) {
  const C = CATCH;
  const tx = b.target.x;
  const ty = b.target.y;
  const miss = missOf(b, 0);
  if (miss < 0.65 || tx < 0.15 || tx > FIELD_WIDTH - 0.15 || ty > END_LINE_OPP) return null;
  const S = { miss, beaten: false, x: tx, y: ty, gap: 0 };
  const set = state.setup || {};
  const which = set.throwSeed !== undefined ? set.throwSeed : `${b.targetId}:${Math.round(b.releaseT * 60)}`;
  const g = createRng(`${set.seed ?? 1}:miss:${which}`);
  if (g.next() < keptOff(miss)) return S;
  const len = hypot(tx - b.from.x, ty - b.from.y) || 1;
  const ux = (tx - b.from.x) / len;
  const uy = (ty - b.from.y) / len;
  const ex = b.aim.x - tx;
  const ey = b.aim.y - ty;
  const off = hypot(ex, ey) || 1;
  let along = (ex * ux + ey * uy) / off;
  let wide = (ey * ux - ex * uy) / off;
  if (Math.abs(wide) < C.shortWide) {
    // Mostly long or short: to the side it missed on, or the side he comes from.
    const from = (r.y - ty) * ux - (r.x - tx) * uy;
    const side = Math.abs(wide) > 0.2 ? wide : Math.abs(from) > 0.5 ? from : g.next() - 0.5;
    wide = side < 0 ? -C.shortWide : C.shortWide;
    along = (along < 0 ? -1 : 1) * Math.sqrt(1 - C.shortWide * C.shortWide);
  }
  const gap = clamp(miss, C.short, C.shortMost);
  const at = (w) => ({ x: clamp(tx + (ux * along - uy * w) * gap, 0.4, FIELD_WIDTH - 0.4), y: Math.min(ty + (uy * along + ux * w) * gap, END_LINE_OPP - 0.4) });
  let P = at(wide);
  if (hypot(P.x - tx, P.y - ty) < gap * 0.8) P = at(-wide);
  S.beaten = true;
  S.x = P.x;
  S.y = P.y;
  S.gap = hypot(P.x - tx, P.y - ty);
  return S;
}

function laneContest(state, rng) {
  const b = state.ball;
  const s = state.t - b.releaseT;
  if (s < 0.1 || b.throwaway || b.T - s < 0.12 || b.z < 0.4) return null;
  for (const d of state.defense) {
    if (b.touched.includes(d.id)) continue;
    const dh = hypot(d.x - b.x, d.y - b.y);
    if (dh > CATCH.laneWide || b.z > d.attrs.reach + (d.rush ? 0.35 : CATCH.laneUp)) continue;
    b.touched.push(d.id);
    if (d.rush) {
      const near = hypot(d.x - b.from.x, d.y - b.from.y);
      if (s >= CATCH.batFor || near >= CATCH.batNear) continue;
      const wide = pointSegment(d, b.from, b.target).d;
      if (wide > CATCH.batWide) continue;
      const held = d.rush.phase === "engaged" ? CATCH.batHeld : 1;
      if (rng.chance(CATCH.bat * held * (1.25 - (0.6 * near) / CATCH.batNear))) return { kind: "batted", by: d.id };
      continue;
    }
    if (Math.abs(angleDiff(d.facing, atan2(b.from.y - d.y, b.from.x - d.x))) >= 1.3) {
      if (rng.chance(CATCH.laneBlind)) return { kind: "tipped", by: d.id };
      continue;
    }
    const baseInt = (0.32 + d.attrs.hands * 0.35) * (b.type === "bullet" ? CATCH.bulletInt : 1) * state.knobs.ballHawk * (1 - dh) * CATCH.laneInt;
    const pInt = baseInt * catchVisibility(b, d);
    const r = rng.next();
    if (r < pInt) return { kind: "int", by: d.id };
    if (r < baseInt + CATCH.laneTip) return { kind: "tipped", by: d.id };
  }
  return null;
}

// Could a defender get a hand on the ball as it passes him in flight?
export function inFlightContest(state, rng) {
  if (state.solid && flightOn(state) && state.ball.lane) return flightBody(state);
  if (state.physics === 2) return laneContest(state, rng);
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
export function resolveCatch(state, rng, odds = null) {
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
  if (state.physics === 2) return measuredCatch(state, rng, info, odds);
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

// resolveCatch on the measured model. The miss is read partly off the aim
// (meetSpot), and a defender on the ball beside the receiver can still take it.
// `odds` ({ edge, room, roomFull, roomOut }, catch-body.js) scales what a
// defender takes and is given `near`, the man who contests it. `room` is
// yards taken off his distance for picks alone: bodies now keep him that far
// off a ball the receiver is on, where he used to stand in it. All of it
// comes off inside `roomFull` yards and none past `roomOut`.
function measuredCatch(state, rng, info, odds = null) {
  const edge = odds ? odds.edge : 1;
  const C = CATCH;
  const b = state.ball;
  const { rec, dr, def, dd, P } = info;
  const hawk = state.knobs.ballHawk;
  const miss = rec ? missOf(b, dr) : Infinity;
  const S = rec && b.short && rec.id === b.targetId ? b.short : null;
  const beaten = !!S && S.beaten;
  // About how far off it he would have been had he gone under it.
  const own = beaten ? hypot(rec.x - S.x, rec.y - S.y) : dr;
  if (beaten) info.sep = dd - own;
  const deep = clamp((P.y - state.los - DEEP_CONTEST_FROM) / DEEP_CONTEST_OVER, 0, 1);
  const intShare = (1 - C.deepIntCut * deep) * (1 + (C.underInt - 1) * (1 - deep));
  const faces = (d) => Math.abs(angleDiff(d.facing, atan2(b.from.y - d.y, b.from.x - d.x))) < 1.4;
  let near = null;
  let de = Infinity;
  let second = Infinity;
  const air = P.y - state.los;
  const reach = CATCH_REACH_T * arrivalShare(air);
  for (const d of state.defense) {
    if (d.rush && d.rush.phase !== "dropped") continue;
    const e = closingDistance(d, P, reach, rec);
    if (e < de) {
      second = de;
      de = e;
      near = d;
    } else if (e < second) second = e;
  }
  const w = wideShare(air);
  const mix = (a, z) => a + (z - a) * w;
  const off = C.wide * w + helpOf(second, air);
  const at = Math.max(0, dd - off);
  de = Math.max(0, de - off);
  const pat = odds && odds.room > 0 ? Math.max(0, at - odds.room * clamp((odds.roomOut - at) / (odds.roomOut - odds.roomFull), 0, 1)) : at;
  const firstAt = (e) => !!def && e < C.first && (e + C.firstBy < Math.max(own, miss * mix(C.firstOff, C.deepFirstOff)) || own > 1.7);
  const firstInt = (e) => clamp((0.22 + def.attrs.hands * 0.4) * (faces(def) ? 1 : 0.55) * hawk * (1.3 - e), 0, 0.85) * intShare * C.firstInt;
  if (firstAt(at)) {
    const baseInt = firstInt(at);
    const pInt = (pat < at ? firstInt(pat) : baseInt) * catchVisibility(b, def);
    const r = rng.next();
    if (r < pInt) return { kind: "int", ...info };
    if (r < baseInt + 0.55 + DEEP_PBU_ADD * deep) return { kind: "pbu", ...info };
  } else if (pat < at && firstAt(pat) && rng.chance(firstInt(pat) * catchVisibility(b, def))) return { kind: "int", ...info };
  if (rec && dr <= 1.75 && (rec.x < 0 || rec.x > FIELD_WIDTH || rec.y > END_LINE_OPP)) return { kind: "incomplete", why: "out of bounds", ...info };
  if (!rec || dr > 1.75) return { kind: "incomplete", why: b.target.y > (rec ? rec.y : 0) ? "overthrown" : "uncatchable", ...info };
  let p = rec.attrs.hands + 0.12;
  const len = hypot(P.x - b.from.x, P.y - b.from.y);
  p -= Math.min(C.longMost, Math.max(0, len - C.longFrom) * C.longCost);
  // (What the miss costs was settled as it left; only what is past that is left.)
  p *= S ? Math.min(1, keptOff(dr) / keptOff(S.miss)) : keptOff(miss);
  const span = mix(C.contest, C.deepContest);
  const pickAt = mix(C.pickAt, C.deepPickAt);
  const contested = !!near && de < span;
  if (odds && near) odds.near = near;
  if (contested) {
    const floor = C.floor + (C.deepFloor - C.floor) * deep;
    p *= floor + (1 - floor) * clamp(de / span, 0, 1);
    if (odds) p *= Math.max(0, 1 - (edge - 1) * (1 - floor) * (1 - clamp(de / span, 0, 1)));
    if (def && pat < pickAt) {
      // Between the ball and the passer, he sees it first.
      const front = len > 1e-6 && ((def.x - P.x) * (b.from.x - P.x) + (def.y - P.y) * (b.from.y - P.y)) / len > 0;
      const baseInt = mix(C.pick, C.deepPick) * hawk * (1 - pat / pickAt) * intShare * (front ? C.pickFront : 1) * (faces(def) ? 1 : 0.55);
      if (rng.chance(baseInt)) return { kind: catchVisibility(b, def) >= 1 ? "int" : "pbu", ...info };
    }
    if (rng.chance((C.pbu + C.deepPbu * deep) * C.contest * (1 - de / span) * edge)) return { kind: "pbu", ...info };
  }
  if (b.type === "bullet" && b.T < C.hotT && miss > 0.5) p *= C.hot;
  p = clamp(p, 0.05, 0.97);
  const tight = near ? tightCost(de, air) * edge : 0;
  if (tight > 0) {
    // One roll, so only the catches this takes change.
    const roll = rng.next();
    if (!beaten && roll < p) return roll < p * (1 - tight) ? { kind: "complete", ...info } : { kind: "incomplete", why: "contested", ...info };
  } else if (rng.chance(p) && !beaten) return { kind: "complete", ...info };
  return { kind: "incomplete", why: contested ? "contested" : (S ? dr : miss) < 0.65 ? "dropped" : "off target", ...info };
}
