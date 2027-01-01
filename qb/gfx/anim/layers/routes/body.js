// One receiver's body through a route break. layers/routes.js tells which
// break and how far off its plant is. Locomotion then calls in here before
// the gait is chosen (stepBreak), while it is chosen (gaitBreak) and, in
// shape.js, before the feet are locked.
import { hypot2 } from "../../../../js/gameday/hypot.js";
import { clamp, smooth, wrap, damp, lerp } from "../../locomotion/math.js";
import { createBreakPlan } from "../../route.js";

const TAU = 2 * Math.PI;
const DEG = Math.PI / 180;
export const SPEED = 0, SQUARE = 1, STOP = 2;

const createFoot = () => ({
  down: false, x: 0, y: 0, h: 0, yaw: 0, pitch: 0, // the ball of the foot, in the world
  sx: 0, sy: 0, syaw: 0, spitch: 0, // where the swing began
  ex: 0, ey: 0, eh: 0, ep: 0, u0: 0, join: false, // what is left to take up of a swing joined midway
  bx: 0, bz: 0, bh: 0, scale: 1, ox: 0, oz: 0, free: 0, // offsets from the stride underneath
  c0: 0, c1: 0, at: 0, stay: 0.6, lx: 0, ly: 0, lyaw: 0, lift: 0.2, kick: 0, reach: 0, land: 0.1, role: 0, aimed: false, age: 0, borrow: 0, gx: 0, gy: 0,
  q: new Float64Array(4), kx: 0, ky: 0, kz: 0, kw: 0, meet: 0, mx: 0, my: 0, mz: 0, mvx: 0, mvy: 0, mvz: 0, heel: 0, hx: 0, hz: 0, cx: 0, cy: 0, cz: 0, cvx: 0, cvy: 0, cvz: 0,
});

export function createBreak() {
  const B = {
    plan: createBreakPlan(), live: false, fresh: true, quit: false, done: false, replan: false,
    // Told by the layer.
    tau: 0, share: 1, arms: 1, eyesFree: 1, hidden: false, gather: 1, face: 0, chestIn: 0, lookIn: 0, thrown: false, seed: 0, fake: 0, sold: 0, aim: 0, aimed: false, detour: false, calm: false,
    // Worked out here.
    kind: 0, round: 0, sign: 1, size: 0, deep: 0, hard: 1, span: 0.5, steps: 3, end: 1, arc: 0, bendT: 0.6, curved: false, w: 0, hw: 0, aw: 0, ew: 0, rt: 0, age: 0, lagging: false, carry: false, blend: 0,
    head: 0, headV: 0, steering: false, hips: 0, chest: 0, eyes: 0, total: 0, path: 0, swerve: 0, skew: 0, v: 0, dir: 0, acc: 0,
    drop: 0, lx: 0, ly: 0, leanW: 0, wide: 0, show: 0, low: 0, pump: 0, sit: 0, drive: 0, brakeK: 0, twist: 0, look: 0, ox: 0, oy: 0, bank: 0, go: 0, split: 0, mx: 0, my: 0, surge: 0,
    // Footwork.
    hold: false, seen: false, feet: [createFoot(), createFoot()], c: 0, rate: 4, nat: 3.5, duty: 0.3, cPlant: 0, planted: false, stand: false,
    armOff: new Float64Array(12),
    slip: 0, fw: 0, letting: false, letT: 0, gone: 0, took: false, under: 0, timed: 0, match: false, sag: 0,
  };
  return B;
}

// Takes up the break now in B.plan. `fresh`: nothing carries over.
export function beginBreak(B, fresh) {
  const P = B.plan, carry = B.live && !fresh && B.w > 0.05;
  B.kind = P.kind === "stop" ? STOP : P.kind === "square" ? SQUARE : SPEED;
  B.round = P.style === "round" ? 1 : 0;
  B.sign = P.turn < 0 ? -1 : 1; B.size = Math.abs(P.turn);
  B.deep = smooth(6, 13, P.stem);
  B.total = B.size;
  // A path that bends round a long curve.
  B.curved = B.kind < STOP && P.curve > 0;
  B.arc = B.curved ? P.arc : 0;
  B.bendT = B.curved ? clamp(B.size / P.curve, 0.4, 1.8) : 0.5;
  B.steps = B.kind === STOP ? 4 : B.kind === SQUARE ? (B.round ? 2 : 3) : 1;
  // Seconds of visible preparation, from how long he slows.
  // The older legs brake late and hard, so he gathers for less time on them.
  if (B.kind === STOP) B.span = P.soft ? clamp(P.brake, 0.7, 1.05) : clamp(P.brake + 0.15, 0.5, 0.8);
  else if (B.kind === SQUARE) B.span = B.round ? clamp(P.brake * 0.6, 0.35, 0.55) : P.soft ? clamp(P.brake, 0.55, 0.85) : clamp(P.brake + 0.15, 0.45, 0.7);
  else B.span = 0.3;
  B.hard = 0.75 + 0.25 * smooth(3.5, 7, P.vIn);
  B.end = B.kind === STOP ? 1.6 : B.kind === SQUARE ? clamp(B.bendT - B.arc + 0.45, 1.0, 1.5) : clamp(B.bendT - B.arc + 0.3, 0.8, 1.4);
  B.quit = B.done = false; B.age = 0; B.took = false; B.slip = 0;
  B.rt = B.tau; B.lagging = false;
  B.hips = B.chest = B.eyes = 0; B.path = 0; B.swerve = B.skew = 0;
  if (carry) {
    B.replan = B.hold; B.carry = true; B.blend = 1;
    if (B.stand) leaveStand(B, 0);
    if (B.letting) { B.letting = false; B.letT = 0; }
    if (B.hold && B.kind === SPEED) { B.letting = true; B.letT = 0; B.replan = false; }
  } else {
    B.carry = false; B.blend = 0;
    B.fresh = true; B.w = B.hw = B.aw = B.ew = 0; B.hold = false; B.fw = 0; B.letting = false; B.seen = false; B.gone = 0;
    B.armOff.fill(0); B.sold = 0; B.sag = B.sit = B.drive = B.acc = B.split = B.surge = 0; B.steering = false; B.replan = false; B.stand = false;
  }
  B.live = true;
}

// From standing back onto the step clock, foot `s` going first.
export function leaveStand(B, s) {
  B.stand = false;
  let n = Math.ceil(B.c); if (sideOf(n) === s) n++;
  B.c = n;
  for (let i = 0; i < 2; i++) {
    const F = B.feet[i];
    F.aimed = false; F.role = 3; F.stay = i === s ? 0.05 : 1.15; F.at = i === s ? n - 1 : n;
    if (!F.down) { F.sx = F.x; F.sy = F.y; F.syaw = F.yaw; F.spitch = F.pitch; F.ex = F.ey = F.ep = 0; F.eh = F.h; F.u0 = 0; F.join = false; F.lift = 0.1; F.kick = 0; F.reach = 0; F.c0 = n; F.c1 = n + 0.7; F.at = n + 1; F.borrow = 0; }
  }
}

export function dropBreak(B) {
  B.live = B.hold = B.letting = B.seen = B.replan = B.steering = B.quit = B.stand = false;
  B.w = B.hw = B.aw = B.ew = B.fw = B.gone = 0; B.fresh = true;
}

// Share of the turn made `t` seconds from the plant. A smoothstep passes
// 10% and 90% a fifth of the way in from either end.
function turnAt(B, t, lead, stretch) {
  // Round a curve the body keeps ahead of the path.
  const len = B.bendT * stretch, t0 = -B.arc - lead;
  return smooth(t0, t0 + len * 1.25, t);
}
function chestAt(B, t) {
  if (B.kind === STOP) return smooth(-0.68, 0.28, t);
  if (B.curved) {
    if (B.kind === SQUARE) return B.round ? turnAt(B, t, 0.3, 1.0) : smooth(-0.52, 0.4, t);
    return B.round ? turnAt(B, t, 0.25, 1.0) : turnAt(B, t, 0.3, 0.8);
  }
  if (B.kind === SQUARE) return B.round ? smooth(-0.65, 0.5, t) : smooth(-0.5, 0.4, t);
  return B.round ? smooth(-0.55, 0.4, t) : smooth(-0.25, 0.3, t);
}
function hipsAt(B, t) {
  if (B.kind === STOP) return smooth(-0.5, 0.4, t);
  if (B.curved) {
    if (B.kind === SQUARE) return B.round ? turnAt(B, t, 0.2, 1.05) : smooth(-0.4, 0.48, t);
    return B.round ? turnAt(B, t, 0.18, 1.05) : turnAt(B, t, 0.22, 0.9);
  }
  if (B.kind === SQUARE) return B.round ? smooth(-0.55, 0.58, t) : smooth(-0.4, 0.48, t);
  return B.round ? smooth(-0.45, 0.5, t) : smooth(-0.18, 0.36, t);
}
function eyesAt(B, t) {
  if (B.kind === STOP) return smooth(-0.7, -0.02, t);
  return chestAt(B, t + (B.kind === SQUARE ? 0.14 : 0.1));
}
// How far the hips have carried on toward the passer, `t` seconds after a
// stop. Where his path comes round slowly they travel ahead of it, so that
// the first strides back cover ground.
export function surgeAt(B, t) {
  return B.surge * (0.6 * smooth(0.12, 0.75, t) - 0.25) * (1 - smooth(1.0, 1.5, t));
}
// How much of the drive back out of a stop is left `t` seconds after it.
// On the measured body the way back is short and over within a second.
export function driveLeft(B, t) {
  const P = B.plan;
  if (!P.soft || P.back > 2.5) return 1 - smooth(0.85, 1.25, t);
  return P.edge ? 1 - smooth(0.6, 0.9, t) : 1 - smooth(0.55, 0.85, t);
}
// The way he drives back out of a stop.
export function driveWay(B, dir, v) {
  const fin = B.plan.in + B.sign * B.total;
  return fin + wrap(dir - fin) * lerp(0.15, lerp(0.65, 1, smooth(2.5, 4.5, v)), smooth(0.8, 2.2, v));
}
// Heading the hips will have `h` seconds on.
export function hipsIn(B, a, h) {
  if (B.hidden || B.hw < 0.5 || B.quit) return a.heading + clamp(B.headV, -9, 9) * Math.min(h, 0.25) * 0.8;
  const more = Math.max(0, hipsAt(B, B.rt + h) - hipsAt(B, B.rt)) * B.total;
  return a.heading + B.sign * Math.min(more, 9 * h);
}
const toward = (v, g, up, down) => (g > v ? Math.min(g, v + up) : Math.max(g, v - down));
const round1 = (from, to, sign, size) => { let g = wrap(to - from) * sign; if (g < -1.2 && size > 1.8) g += TAU; return g; };

// Before the gait is chosen.
export function stepBreak(B, a, E, dt) {
  if (!B.live) return;
  const P = B.plan, st = a.sel.st;
  const first = B.fresh || !a.started;
  const snap = !a.started;
  if (snap) { B.armOff.fill(0); B.hold = false; B.fw = 0; B.letting = false; B.seen = false; B.gone = 0; B.steering = false; B.took = false; B.stand = false; }
  B.age += dt;
  const lead = B.kind === SPEED ? 0.65 : Math.max(B.span, 0.65) + 0.45;
  // Taken up well ahead, he runs on untouched until the break begins.
  if (B.fresh && !B.quit && !B.hold && B.w <= 0 && B.tau + dt < -lead && B.fake === 0 && Math.abs(B.sold) <= 1e-3) {
    B.tau += a.started ? dt : 0; B.rt = B.tau; B.v = a.speed;
    return;
  }
  // Taken up straight from another break, the body eases across.
  const ease = snap ? 0 : B.blend;
  B.blend = Math.max(0, ease - dt / 0.5);
  const t = (B.tau += a.started ? dt : 0), v = (B.v = a.speed), vw = v * a.scale;
  if (vw > 0.8) B.dir = Math.atan2(a.vy, a.vx); else if (first) B.dir = t > 0 ? P.out : P.in;
  let gone = vw > 0.8 ? round1(P.in, B.dir, B.sign, B.size) : t > 0 ? B.size : 0;
  if (B.detour || B.swerve !== 0) {
    // The angle a way round somebody has him off his line is no part of the
    // turn. It is read until his path starts round the corner, then let go.
    const from = -B.arc - 0.05;
    if (t < from) {
      const off = B.detour && vw > 0.8 ? clamp(gone, -1, Math.min(1, B.size * 0.6)) : 0;
      B.swerve = first ? off : B.swerve + (off - B.swerve) * damp(0.05, dt);
      if (!B.detour && Math.abs(B.swerve) < 1e-3) B.swerve = 0;
    }
    B.skew = B.swerve * (1 - smooth(from, from + (B.kind === STOP ? 0.5 : B.bendT), t));
    if (vw > 0.8) gone -= B.skew;
  } else B.skew = 0;
  B.path = first ? gone : B.path + (gone - B.path) * damp(0.04, dt);
  B.acc = first ? 0 : B.acc + (a.surge - B.acc) * damp(0.05, dt);

  // A break kept hidden turns only once it shows, then catches up.
  if (B.hidden) { B.rt = Math.min(t, -0.75); B.lagging = t > -0.75; }
  else if (B.lagging && !first) { B.rt = Math.min(t, B.rt + dt * (B.kind === STOP ? 1.7 : 2)); if (B.rt >= t) B.lagging = false; }
  else { B.rt = t; B.lagging = false; }
  const rt = B.rt;

  // ---- How much of him the break has.
  if (B.kind === STOP && t > 0.7 && v > 1 && a.lvz < -0.6 * v && B.end > t + 0.4) B.end = t + 0.4; // backing away
  let want = B.quit ? 0 : smooth(-lead, -lead + 0.3, t) * (1 - smooth(B.end - 0.45, B.end, t));
  want *= B.share * B.gather;
  if (t > B.end) B.done = true;
  B.w = snap ? want : toward(B.w, want, dt / 0.2, dt / (ease > 0 && !B.quit ? 0.5 : 0.3));
  const w = B.w;
  if (w <= 0 && (B.done || B.quit) && !B.hold && B.gone <= 0 && !B.steering) { B.live = false; return; }
  const open = B.hidden ? 0 : 1;

  // ---- Rotation. Once through, it settles on where the game faces him.
  let total = B.size;
  if (t > -0.1) {
    const g = round1(P.in, B.face, B.sign, B.size);
    const k = B.kind === STOP ? smooth(0.6, 1.3, t) : B.curved ? smooth(B.bendT - B.arc - 0.1, B.bendT - B.arc + 0.4, t) : smooth(0.3, 0.8, t);
    if (Math.abs(g - B.size) < 1.7) total = lerp(B.size, g, k);
  }
  B.total = first || B.carry ? total : B.total + clamp(total - B.total, -4 * dt, 4 * dt);
  let pc = chestAt(B, rt), ph = hipsAt(B, rt);
  const size = Math.max(0.5, B.size);
  if (B.kind < STOP && !B.hidden) {
    // Never far behind the path, and the hips never far ahead of it.
    const pp = clamp(B.path / size, 0, 1);
    ph = Math.max(ph, pp); pc = Math.max(pc, pp);
    ph = Math.min(ph, pp + (B.kind === SPEED ? 0.4 : B.round ? 0.45 : 1.05) / size);
  }
  if (B.kind === STOP && !B.hidden) {
    // The hips open as he slows.
    if (t < 0.1) ph = Math.min(ph, lerp(3, 0.8, smooth(2.2, 7, vw)) / size);
    if (t > 0.1 && vw > 2) ph = Math.max(ph, clamp(B.path / size, 0, 1) * smooth(2, 3.5, vw));
  }
  pc = clamp(pc, ph - 0.3 / size, ph + (B.kind === STOP ? 1.1 : 0.6) / size);
  const k = first || B.carry ? 1 : damp(0.04, dt);
  B.carry = false;
  B.hips += (ph * B.total * open - B.hips) * k;
  B.chest += (pc * B.total * open - B.chest) * k;
  B.eyes += (Math.max(eyesAt(B, rt), pc) * B.total * open - B.eyes) * k;

  // Heading.
  let hw = B.hidden ? 0 : w;
  if (B.kind === SPEED) hw *= 0.8;
  if (B.kind < STOP) hw *= 1 - smooth(Math.max(0.5, B.end - 0.6), B.end - 0.1, t);
  B.hw = snap ? hw : toward(B.hw, hw, dt / 0.2, dt / (ease > 0 && !B.quit ? 0.5 : 0.3));
  steerHead(B, a, dt, snap);

  // What the chest and head add to the heading.
  const twist = B.sign * (B.chest - B.hips) * B.hw;
  let look = clamp(B.sign * (B.eyes - B.chest), -1.0, 1.0) * B.hw;
  if (B.aimed && t > -0.4) {
    // Eyes find the passer once the head has come round.
    let to = wrap(B.aim - (a.heading + twist));
    if (to * B.sign < -2.2) to += B.sign * TAU;
    const on = B.kind === STOP ? smooth(-0.45, -0.1, rt) : 0.6 * smooth(0, 0.4, rt);
    look = lerp(look, clamp(to, -1.1, 1.1), on * open);
  }
  B.twist = first ? twist : B.twist + (twist - B.twist) * damp(0.03 + 0.07 * ease, dt);
  B.look = first ? look : B.look + clamp(look - B.look, -8 * dt, 8 * dt);

  // ---- Envelopes.
  const sp = B.span;
  B.brakeK = smooth(-sp - 0.1, -0.05, t);
  const drive = t > -0.1 ? smooth(-0.5, 2, B.acc) * smooth(0.3, 1.5, v) : 0;
  B.drive = snap ? (t > 0.15 ? smooth(1, 3, v) : 0) : first ? drive : B.drive + (drive - B.drive) * damp(0.1, dt);
  const sit = B.kind === STOP && t > 0.15 ? 1 - smooth(0.6, 2.2, vw) : 0;
  B.sit = first ? sit : B.sit + (sit - B.sit) * damp(0.12, dt);

  let drop, along, side, fwd, wide, low = 0, show = 0, pump = 0, shift = 0, back = 0, bank = 0, go = 0, into = P.in;
  const vary = 0.92 + 0.16 * B.seed;
  if (B.kind === STOP) {
    const most = lerp(0.25, 0.29, B.deep) * vary * (B.round ? 0.8 : 1);
    // He drives back out of a stop that has a way back, and sits in a ready
    // base after one that has none.
    const comes = P.edge ? (P.back > 1 ? 0.65 : 0) : smooth(0.4, 1.0, P.back) * lerp(0.6, 1, B.deep);
    go = Math.max(comes * driveLeft(B, t), B.drive * smooth(1.2, 2.4, vw) * smooth(0.4, 0.7, t)) * smooth(P.edge ? 0.2 : 0.05, P.edge ? 0.42 : 0.26, t);
    const rest = B.sit * (1 - go);
    drop = lerp(most * (0.45 * smooth(-sp - 0.05, -0.45, t) + 0.55 * smooth(-0.45, 0.05, t)) * (1 - 0.3 * smooth(0.3, 0.9, t)), 0.22, rest);
    // The hips sit back and the chest stays up while the feet reach out.
    back = 0.15 * smooth(-sp, -0.35, t) * (1 - smooth(-0.12, 0.12, t));
    along = lerp(lerp(13, 8, smooth(-sp, -0.55, t)), -5, smooth(-0.5, -0.2, t)) * DEG * (1 - smooth(-0.1, 0.12, t));
    side = 10 * DEG * smooth(-0.4, -0.1, t) * (1 - smooth(0.05, 0.3, t));
    fwd = lerp(lerp(6, 28, smooth(-0.3, 0.08, t)) + 3 * rest, 36, go) * DEG * smooth(-0.7, -0.4, t);
    wide = smooth(-0.3, -0.02, t) * (1 - smooth(0.22, 0.4, t));
    low = smooth(-0.75, -0.4, t) * (1 - smooth(0.3, 0.6, t));
    show = smooth(0.3, 0.6, t) * (1 - go);
    pump = go;
    // Fixed once he is through the plant.
    if (t < 0.3 || first) {
      const way = P.in + B.sign * B.total, on = v * Math.cos(wrap(B.dir - way));
      const want = comes * (1 - 0.6 * smooth(1, 3, on)) * (P.edge ? 0.7 : 1);
      B.surge = first || t < 0 ? want : B.surge + (want - B.surge) * damp(0.1, dt);
    }
    bank = 0.8 * go;
  } else if (B.kind === SQUARE) {
    const r = B.round ? 0.55 : 1, out = B.curved ? clamp(B.bendT - B.arc, 0.5, 0.8) : 0.5;
    drop = 0.18 * r * vary * B.hard * smooth(-sp - 0.15, -0.3, t) * (1 - smooth(0.35, out + 0.4, t));
    back = 0.05 * r * smooth(-sp, -0.25, t) * (1 - smooth(-0.15, 0.1, t));
    along = 17 * DEG * (1 - smooth(-0.3, 0.0, t));
    // The whole body banks from the outside foot to the helmet.
    const lean = smooth(-0.3, 0.06, t) * (1 - smooth(0.45, out + 0.45, t));
    side = (B.round ? 17 : 24.5) * DEG * lean;
    fwd = (B.round ? 20 : 31) * DEG * lerp(0.2 * smooth(-0.3, 0.05, t), 1, smooth(0.25, 0.65, t)) * (1 - 0.4 * smooth(0.75, B.end, t));
    wide = (B.round ? 0.45 : 1) * smooth(-0.22, 0.04, t) * (1 - smooth(0.32, 0.62, t));
    low = (B.round ? 0.3 : 1) * smooth(-sp - 0.05, -0.3, t) * (1 - smooth(0.25, 0.55, t));
    pump = smooth(0.4, 0.75, t);
    shift = (B.round ? 0.07 : 0.15) * lean * (1 - 0.6 * smooth(0.1, 0.5, t));
    bank = lean * r;
    // Into the turn, between the inside of the corner and the new line.
    into = P.in + B.sign * (B.round && B.curved ? clamp(B.path, 0, B.size) * 0.6 : Math.min(0.2, B.size * 0.15));
  } else {
    const sharp = B.round ? 0 : 1, out = B.curved ? clamp(B.bendT - B.arc, 0.4, 1) : 0.5;
    drop = (sharp ? 0.07 : 0.02) * smooth(-0.25, 0, t) * (1 - smooth(0.2, 0.6, t));
    along = 15 * DEG * (1 - smooth(-0.15, 0.3, t));
    side = (sharp ? 24 : 15) * DEG * smooth(-0.2, 0.12, t) * (1 - smooth(0.35, out + 0.3, t));
    fwd = (sharp ? 24 : 15) * DEG * smooth(0.0, 0.4, t);
    // A slant throws the outside arm out; a post keeps both arms pumping.
    wide = sharp * (1 - smooth(6, 10, P.stem)) * smooth(-0.05, 0.15, t) * (1 - smooth(0.3, 0.55, t));
    pump = 0.5 * sharp * smooth(0.3, 0.6, t);
    bank = sharp * smooth(-0.2, 0.12, t) * (1 - smooth(0.35, out + 0.3, t));
    if (B.curved) into = P.in + B.sign * clamp(B.path, 0, B.size) * 0.6;
  }
  side *= open; wide *= open; show *= open; shift *= open; bank *= open; go *= open;
  if (B.hidden) { fwd = 0; along = Math.max(along, 8 * DEG); pump = 0; }
  const ke = first ? 1 : damp(0.05 + 0.08 * ease, dt);
  B.drop += (drop - B.drop) * ke; B.wide += (wide - B.wide) * ke; B.low += (low - B.low) * ke;
  B.show += (show - B.show) * ke; B.pump += (pump - B.pump) * ke; B.bank += (bank - B.bank) * ke; B.go += (go - B.go) * ke;

  // Lean and the hips' offset as vectors over the ground.
  const entry = P.in + B.sign * B.skew;
  into += B.sign * B.skew;
  const ci = Math.cos(into), si = Math.sin(into), ch = a.heading + B.twist, cc = Math.cos(ch), cs = Math.sin(ch);
  const pi = Math.cos(entry), pj = Math.sin(entry);
  let lx = pi * along - si * B.sign * side + cc * fwd, ly = pj * along + ci * B.sign * side + cs * fwd;
  const cap = (B.kind === SQUARE ? (B.round ? 27 : lerp(25.5, 32.5, smooth(0.25, 0.6, t))) : B.kind === STOP ? 38 : 30) * DEG, m = hypot2(lx, ly);
  if (m > cap) { lx *= cap / m; ly *= cap / m; }
  B.lx += (lx - B.lx) * ke; B.ly += (ly - B.ly) * ke;
  let ox = -pi * back, oy = -pj * back;
  let gx = 0, gy = 0;
  if (B.kind === STOP) {
    if (t > -0.1) { const way = driveWay(B, B.dir, v), d = surgeAt(B, t) * smooth(-0.1, 0.1, t) * open; gx = Math.cos(way) * d; gy = Math.sin(way) * d; }
  } else { ox -= si * B.sign * shift; oy += ci * B.sign * shift; }
  // In the split after a stop the hips sit between the feet.
  const F0 = B.feet[0], F1 = B.feet[1];
  // Driving on, they stay over the middle of each stride.
  const striding = B.go > 0.4 && t < 1.0 && F0.role >= 1 && F1.role >= 1 && F0.role < 4 && F1.role < 4 && (F0.down || F0.aimed) && (F1.down || F1.aimed);
  const both = B.kind === STOP && B.hold && B.seen && B.planted && !B.letting && !B.stand && (striding || (t < 0.6 && (F0.role === 1 || F1.role === 1) && (F0.role === 2 || F1.role === 2)));
  B.split = snap || first ? (both ? 1 : 0) : toward(B.split, both ? 1 : 0, dt / 0.2, dt / 0.4);
  if (both) {
    let mx = ((F0.down ? F0.x : F0.lx) * 0.5 + (F1.down ? F1.x : F1.lx) * 0.5 - a.x) / a.scale, my = ((F0.down ? F0.y : F0.ly) * 0.5 + (F1.down ? F1.y : F1.ly) * 0.5 - a.y) / a.scale;
    if (B.go > 0) {
      // Driving, they ride ahead of that middle, over the push.
      const way = driveWay(B, B.dir, v), on = 0.14 * B.go * smooth(0.2, 0.4, t);
      mx += Math.cos(way) * on; my += Math.sin(way) * on;
    }
    const most = lerp(0.2, 0.36, B.go), d = hypot2(mx, my), q = (d > most ? most / d : 1) * 0.85;
    const e = first || B.split < 0.05 ? 1 : damp(0.1, dt);
    B.mx += (mx * q - B.mx) * e; B.my += (my * q - B.my) * e;
  }
  ox += gx; oy += gy;
  if (B.split > 0) { const e = smooth(0, 1, B.split); ox = lerp(ox, B.mx, e); oy = lerp(oy, B.my, e); }
  ox *= w; oy *= w;
  if (B.kind === STOP && !first) {
    // The hips glide between the feet.
    const ko = damp(0.08, dt), mx = 2.2 * dt;
    B.ox += clamp((ox - B.ox) * ko, -mx, mx); B.oy += clamp((oy - B.oy) * ko, -mx, mx);
  } else { B.ox += (ox - B.ox) * ke; B.oy += (oy - B.oy) * ke; }
  // A slant taken while still driving off the line keeps some of that drive.
  const leanW = B.kind === SPEED ? (B.round ? 0.6 : 0.85) : 1;
  B.leanW = first ? leanW : B.leanW + (leanW - B.leanW) * damp(0.1, dt);
  const aw = w * B.arms;
  B.aw = snap ? aw : toward(B.aw, aw, dt / 0.2, dt / 0.15);
  const ew = w * B.eyesFree * open;
  B.ew = snap ? ew : toward(B.ew, ew, dt / 0.2, dt / 0.15);

  // ---- Footwork.
  if (!B.hold && !B.took && B.kind > SPEED && !B.quit && w > 0.05 && B.gather > 0.5 && t > -sp - (P.soft ? 0.4 : 0.25) && t < (B.kind === STOP ? 0.9 : 0.1)) {
    const mode = st.mode;
    if (snap || mode === "loco" || mode === "cut" || mode === "stop" || (mode === "start" && ((st.age > 0.35 && t > -Math.max(sp, 0.6) - (B.kind === STOP && P.soft ? 0.35 : 0.1)) || t > -0.45))) takeFeet(B, a, snap);
  }
  if (B.hold) clockFeet(B, a, dt);
  else if (B.gone > 0) B.gone = Math.max(0, B.gone - dt / 0.3);

  // Effort gives way to the break.
  if (E.live) {
    const r = 1 - w, soft = B.kind === SPEED ? 1 - 0.7 * w : r;
    E.sink *= soft; E.splay *= r; E.tx *= soft; E.tz *= soft; E.pitch *= soft; E.roll *= r; E.yaw *= r; E.head *= r;
    E.wideL *= r; E.wideR *= r; E.turn *= 1 - 0.6 * w; E.rock *= r;
    // The arms keep their swing, looser and wider while he gathers.
    const u = B.aw * E.armL, out = 0.12 * B.low * u, fling = 0.1 * B.wide * u;
    E.pump = E.pump * r + (0.2 * B.pump - 0.3 * B.low) * u;
    E.wideL += out + (B.sign < 0 ? fling : 0); E.wideR += out + (B.sign > 0 ? fling : 0);
    E.elbow = E.elbow * r - 0.3 * B.low * u;
    E.drive *= B.kind === SPEED ? 1 - 0.4 * w : r;
    E.cadence = 1 + (E.cadence - 1) * r;
    if (B.kind > SPEED) E.held *= r;
    B.sold = snap ? B.fake : first ? 0 : B.sold + ((B.quit ? 0 : B.fake) - B.sold) * damp(0.04, dt);
    if (Math.abs(B.sold) > 1e-3) { const f = B.sold * E.armL; E.yaw += 0.28 * f; E.head += 0.5 * f; E.roll += 0.05 * f; E.tx += 0.06 * f; }
    if (B.kind === SPEED && t < -0.05 && !B.hidden && st.mode === "loco" && st.freq > 0) {
      // Land the outside foot near the plant, within what a stride allows.
      const land = B.sign > 0 ? 0.5 : 0;
      let d = (land - st.phase) % 1; if (d < 0) d += 1;
      const nat = st.freq * -t;
      d += Math.max(0, Math.round(nat - d));
      E.cadence *= lerp(1, clamp(d / Math.max(0.05, nat), 0.88, 1.18), w * smooth(0.1, 0.3, -t));
    }
  } else { a.ctl.sink *= 1 - w; a.ctl.splay *= 1 - w; }
  B.fresh = false;
}

function steerHead(B, a, dt, snap) {
  const P = B.plan;
  if (!B.steering) { B.head = a.face.x; B.headV = a.face.v; if (B.hw <= 1e-3) return; }
  // Off a way round, the hips start from the line he is on.
  const mine = P.in + B.sign * (B.hips + B.swerve * (1 - clamp(B.hips / Math.max(0.5, B.total), 0, 1)));
  let off = wrap(mine - B.face);
  if (off * B.sign > 2.6 && B.hips < B.size * 0.5) off -= B.sign * TAU;
  const goal = B.face + off * B.hw;
  if (snap) { B.head = goal; B.headV = 0; B.steering = true; }
  else if (dt > 0) {
    B.steering = true;
    let err = wrap(goal - B.head);
    if (err * B.sign < -2.4 && B.hw > 0.5) err += B.sign * TAU;
    const e = Math.abs(err), most = 10;
    const rate = Math.sign(err) * Math.min(most - 3 * B.blend, e * 20, Math.sqrt(140 * e));
    B.headV += clamp(rate - B.headV, -110 * dt, 110 * dt);
    B.head += B.headV * dt;
    // Back with the game's own heading.
    if (B.hw <= 1e-3 && (e < 0.05 || Math.abs(wrap(a.face.x - B.head)) < 0.03 || (B.quit && B.w <= 0 && e < 0.4) || (B.done && e < 0.4))) { B.steering = false; return; }
  }
  const h = B.head;
  a.face.x = h; a.face.v = B.headV; a.faceGoal = h; a.goalRate = B.headV;
  a.heading = h; a.cos = Math.cos(h); a.sin = Math.sin(h);
  const inv = 1 / a.scale;
  a.lvx = (-a.vx * a.sin + a.vy * a.cos) * inv; a.lvz = (a.vx * a.cos + a.vy * a.sin) * inv;
  a.accX = (-a.ax * a.sin + a.ay * a.cos) * smooth(0.5, 3, a.speed);
  a.accZ = (a.ax * a.cos + a.ay * a.sin) * smooth(0.1, 1.5, a.speed);
  const S = a.steer;
  if (S && S.live) { S.goal = h; S.adrift = 0; if (!S.own) { S.own = true; S.flip = 0; S.way = -1; S.given = true; } }
}

// ---- The step clock. `c` counts steps: a foot lands on each whole number,
// the left on even ones.
export const sideOf = (n) => ((n % 2) + 2) % 2;

// Steps a second while braking, quickening toward the plant so that each
// step is shorter than the one before.
function brakeRate(B, left) {
  const near = 1 - clamp(left / Math.max(1, B.steps), 0, 1.3);
  const top = B.kind === STOP ? 4.2 : B.round ? 3.9 : 4.8;
  const firm = B.kind === SQUARE && !B.round;
  return lerp(clamp(B.nat, 3.3, B.plan.soft ? 4.2 : 4.6), Math.max(top, B.nat * 1.1), firm ? smooth(-0.3, 0.6, near) : near);
}
// Seconds that `n` steps before the plant take.
function timeFor(B, n) {
  let s = 0;
  for (let i = 0; i < 12 && n > 1e-6; i++) { const d = Math.min(n, 0.5); s += d / brakeRate(B, n - d / 2); n -= d; }
  return s + Math.max(0, n) / brakeRate(B, 9);
}

function takeFeet(B, a, snap) {
  const st = a.sel.st;
  B.hold = true; B.took = true; B.letting = false; B.letT = 0; B.seen = false; B.stand = false; B.fw = 0; B.gone = 0; B.sag = 0;
  B.match = !snap && (st.mode !== "loco" || st.sector !== 0);
  B.c = 20 + (st.mode === "loco" ? st.phase * 2 : 0.3);
  B.nat = clamp(st.mode === "loco" && st.freq > 0 ? st.freq * 2 : 3.6, 3, 4.6);
  B.rate = B.nat;
  choosePlant(B, snap);
}
function choosePlant(B, snap) {
  B.replan = false;
  const until = -B.tau;
  const par = B.sign > 0 ? 1 : 0; // the outside foot
  if (until <= 0.03) {
    B.planted = true;
    if (snap) { B.cPlant = 20 + par; B.c = B.cPlant + Math.min(6, -until * 3.8); B.rate = 3.8; }
    else B.cPlant = Math.round(B.c);
    return;
  }
  B.planted = false; B.slip = 0;
  if (snap) {
    B.cPlant = 20 + par;
    let n = 0; while (n < 10 && timeFor(B, n + 0.1) < until) n += 0.1;
    B.c = B.cPlant - n; B.rate = brakeRate(B, n);
    return;
  }
  let best = Math.ceil(B.c + 0.3), cost = 1e9;
  // A stop taken up late has fewer steps to make up the difference in.
  const stop = B.kind === STOP && B.plan.soft;
  for (let n = Math.ceil(B.c + 0.3); n <= B.c + until * 7 + 2; n++) {
    const q = timeFor(B, n - B.c) / until;
    let e = Math.abs(Math.log(q)) * (q < 1 ? 6 : 5);
    if (stop ? q > 1.45 || q < 0.72 : q > 1.3 || q < 0.8) e += 3;
    if (!B.hidden && sideOf(n) !== par) e += B.kind === SQUARE ? 2.2 : stop ? 3.2 : 1.8;
    if (e < cost) { cost = e; best = n; }
  }
  B.cPlant = best;
  // Rather than stretch or rush every step, the plant may fall a little
  // early or late.
  const off = timeFor(B, best - B.c) - until;
  B.slip = stop ? clamp(off * 0.6, -0.12, 0.04) : clamp(off * 0.5, -0.08, B.kind === STOP ? 0.04 : 0.1);
}
function clockFeet(B, a, dt) {
  if (B.replan) choosePlant(B, false);
  const until = -B.tau + B.slip, st = a.sel.st;
  let rate;
  if (!B.planted) {
    let left = B.cPlant - B.c;
    if (until <= 0 && left > 0.8) { B.cPlant = Math.ceil(B.c); left = B.cPlant - B.c; }
    else if (left < 0.15 && until > 0.22) { B.cPlant += 1; left += 1; }
    const base = brakeRate(B, left);
    const wide = B.kind === STOP && B.plan.soft;
    rate = clamp(base * clamp(timeFor(B, Math.max(0, left)) / Math.max(0.04, until), wide ? 0.8 : 0.85, wide ? 1.35 : 1.25), wide ? 2.9 : 3, B.plan.soft ? 5.2 : 5.4);
    if (until < 0.08) rate = clamp(left / Math.max(0.03, until), 3.2, 5.2);
  } else {
    const v = B.v, after = B.c - B.cPlant, nat = clamp((st.freq || 1.8) * 2, 2.8, 4.8);
    if (B.kind === STOP) rate = after < 1 ? 5.8 : lerp(lerp(3.2, 4.0, smooth(1, 4, v)), lerp(3.4, 4.0, smooth(0.8, 3, v)), B.go);
    else rate = after < 1 ? (B.round ? 3.7 : 4.2) : lerp(4.2, nat, smooth(1.5, 3, after));
    if (B.letting) rate = nat;
  }
  if (dt > 0) B.rate += (rate - B.rate) * damp(0.05, dt);
  if (!B.stand) B.c += B.rate * dt;
  if (!B.planted && B.c >= B.cPlant) B.planted = true;
  // Hand the feet back.
  const t = B.tau;
  const over = B.quit || (t > 0 && B.w < 0.45) || (B.gather < 0.2 && t < 0) || B.share < 0.3
    || (B.kind === SQUARE ? B.planted && B.c - B.cPlant > (B.round || !B.plan.soft ? 2.1 : 3.1) : t > B.end - 0.4 || (t > 0.7 && B.v > 5) || (t > 0.7 && B.v > 1 && a.lvz < -0.6 * B.v));
  if (over && !B.letting && B.seen) { B.letting = true; B.letT = 0; }
  if (B.letting) B.letT += dt;
}

// ---- In the selector.
// Whether the break keeps him off the authored cuts and stops.
// So does a way round somebody, which is run through.
export const keepsGait = (B) => !!B && (B.calm || (B.live && !B.quit && (B.hold || B.w > 0.2)));
// Whether his feet are the break's own, so the cycle underneath only keeps time.
export const holdsFeet = (B) => !!B && B.live && B.hold;
// Keeps the cycle under a break whose feet are its own. True when it has
// chosen for this frame.
export function gaitBreak(B, st, v, dt, toLoco, toIdle, idle) {
  if (B.letting) {
    st.cool = Math.max(st.cool, 0.4);
    if (v < 0.8) { if (st.mode !== "idle") toIdle(idle, 0.15); return true; }
    if (st.mode !== "loco") toLoco(0.12, B.c / 2, undefined, 0.3);
    return true;
  }
  if (B.stand) { if (st.mode !== "idle") toIdle(idle, 0.2); return true; }
  if (B.match) {
    // Out of a clip, the step clock starts where his legs are.
    B.match = false;
    toLoco(0.12, B.c / 2, 0, 0);
    B.c = 20 + st.phase * 2;
    if (st.freq > 0) B.nat = B.rate = clamp(st.freq * 2, 3, 4.6);
    choosePlant(B, false);
    return true;
  }
  if (st.mode !== "loco" || st.sector !== 0) toLoco(0.12, B.c / 2, 0, -1);
  return true;
}
