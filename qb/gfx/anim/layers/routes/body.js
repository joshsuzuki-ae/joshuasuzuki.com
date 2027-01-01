// One receiver's body through a route break. layers/routes.js tells which
// break and how far off its plant is. Locomotion then calls in here before
// the gait is chosen (stepBreak), while it is chosen (gaitBreak) and, in
// shape.js, before the feet are locked.
import { clamp, smooth, wrap, damp, lerp } from "../../locomotion/math.js";
import { createBreakPlan } from "../../route.js";

const TAU = 2 * Math.PI;
const DEG = Math.PI / 180;
export const SPEED = 0, SQUARE = 1, STOP = 2;

const createFoot = () => ({
  down: false, x: 0, y: 0, h: 0, yaw: 0, pitch: 0, // the ball of the foot, in the world
  sx: 0, sy: 0, sh: 0, syaw: 0, spitch: 0, vx: 0, vy: 0, vh: 0, // where the swing began
  c0: 0, c1: 0, at: 0, stay: 0.6, lx: 0, ly: 0, lyaw: 0, lift: 0.2, kick: 0, role: 0, joined: false, aimed: false, age: 0,
  q: new Float64Array(4), q0: new Float64Array(4), kx: 0, ky: 0, kz: 0,
});

export function createBreak() {
  const B = {
    plan: createBreakPlan(), live: false, fresh: true, quit: false, done: false, replan: false,
    // Told by the layer.
    tau: 0, share: 1, arms: 1, eyesFree: 1, hidden: false, gather: 1, face: 0, chestIn: 0, lookIn: 0, thrown: false, seed: 0, fake: 0, aim: 0, aimed: false,
    // Worked out here.
    kind: 0, round: 0, sign: 1, size: 0, deep: 0, hard: 1, span: 0.5, steps: 3, end: 1, w: 0, hw: 0, aw: 0, ew: 0, rt: 0, age: 0, lagging: false, carry: false,
    head: 0, headV: 0, steering: false, hips: 0, chest: 0, eyes: 0, total: 0, path: 0, v: 0, dir: 0, acc: 0,
    drop: 0, lx: 0, ly: 0, leanW: 0, wide: 0, show: 0, low: 0, pump: 0, sit: 0, drive: 0, brakeK: 0, side: 0, twist: 0, look: 0, beat: 0,
    // Footwork.
    hold: false, seen: false, feet: [createFoot(), createFoot()], c: 0, rate: 4.4, cPlant: 0, planted: false, stand: false,
    fw: 0, letting: false, letT: 0, gone: 0, held: false, hip: 0, hipV: 0, ox: 0, oy: 0, rest: 0, gaitOn: false, took: false,
  };
  B.dbg = () => (B.live ? `| ${"sqt"[B.kind]}${B.round ? "r" : ""} t${B.tau.toFixed(2)} w${B.w.toFixed(2)} hw${B.hw.toFixed(2)} c${B.c.toFixed(2)}/${B.cPlant} r${B.rate.toFixed(1)} ${B.hold ? (B.letting ? "let" : "hold") : "-"}${B.stand ? "S" : ""} ${B.feet.map((f) => (f.down ? "D" : "u") + f.role).join("")}${B.hidden ? " hid" : ""}${B.quit ? " quit" : ""}` : "");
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
  // Seconds of visible preparation, from how long he slows.
  const least = B.kind === STOP ? 0.68 : B.kind === SQUARE ? (B.round ? 0.34 : 0.5) : 0.3;
  B.span = B.kind === SPEED ? 0.3 : clamp(P.brake, least, B.kind === STOP ? 1.1 : 0.85);
  B.steps = B.kind === STOP ? 4 : B.kind === SQUARE ? (B.round ? 2 : 3) : 1;
  B.hard = 0.75 + 0.25 * smooth(4, 8, P.vIn);
  B.end = B.kind === STOP ? 1.5 : B.kind === SQUARE ? clamp(P.after + 0.45, 0.9, 1.3) : 0.8;
  B.quit = B.done = false; B.age = 0; B.took = false;
  B.rt = B.tau; B.lagging = false;
  B.hips = B.chest = B.eyes = 0; B.path = 0;
  if (carry) {
    B.replan = B.hold; B.carry = true;
    if (B.stand) { B.stand = false; B.c = Math.ceil(B.c); for (let i = 0; i < 2; i++) { const F = B.feet[i]; F.at = B.c - (sideOf(B.c) === i ? 0 : 1); F.stay = 0.8; F.aimed = false; if (!F.down) { F.c0 = B.c; F.c1 = B.c + 0.6; F.at = F.at + 2; F.sx = F.x; F.sy = F.y; F.sh = F.h; F.syaw = F.yaw; F.spitch = F.pitch; } } }
    if (B.letting) { B.letting = false; B.letT = 0; }
    if (B.hold && B.kind === SPEED) { B.letting = true; B.letT = 0; B.replan = false; }
  } else {
    B.carry = false;
    B.fresh = true; B.w = B.hw = B.aw = B.ew = 0; B.hold = false; B.fw = 0; B.letting = false; B.seen = false; B.gone = 0;
    B.sit = B.drive = B.acc = 0; B.steering = false; B.replan = false; B.stand = false;
  }
  B.live = true;
}

export function dropBreak(B) {
  B.live = B.hold = B.letting = B.seen = B.replan = B.steering = B.quit = false;
  B.w = B.hw = B.aw = B.ew = B.fw = B.gone = 0; B.fresh = true;
}

// Share of the turn made `t` seconds from the plant. A smoothstep passes
// 10% and 90% a fifth of the way in from either end.
function chestAt(B, t) {
  if (B.kind === STOP) return smooth(-0.74, 0.34, t);
  if (B.kind === SQUARE) return B.round ? smooth(-0.7, 0.5, t) : smooth(-0.55, 0.27, t);
  return B.round ? smooth(-0.55, 0.4, t) : smooth(-0.22, 0.3, t);
}
function hipsAt(B, t) {
  if (B.kind === STOP) return smooth(-0.62, 0.42, t);
  if (B.kind === SQUARE) return B.round ? smooth(-0.6, 0.58, t) : smooth(-0.42, 0.36, t);
  return B.round ? smooth(-0.45, 0.5, t) : smooth(-0.15, 0.36, t);
}
function eyesAt(B, t) {
  if (B.kind === STOP) return smooth(-0.6, 0.05, t);
  if (B.kind === SQUARE) return B.round ? smooth(-0.7, 0.3, t) : smooth(-0.55, 0.08, t);
  return B.round ? smooth(-0.4, 0.35, t) : smooth(-0.25, 0.25, t);
}
const toward = (v, g, up, down) => (g > v ? Math.min(g, v + up) : Math.max(g, v - down));
const round1 = (from, to, sign, size) => { let g = wrap(to - from) * sign; if (g < -1.2 && size > 1.8) g += TAU; return g; };

// Before the gait is chosen.
export function stepBreak(B, a, E, dt) {
  if (!B.live) return;
  const P = B.plan, st = a.sel.st;
  const first = B.fresh || !a.started;
  const snap = !a.started;
  if (snap) { B.hold = false; B.fw = 0; B.letting = false; B.seen = false; B.gone = 0; B.steering = false; B.took = false; }
  B.age += dt;
  const t = (B.tau += a.started ? dt : 0), v = (B.v = a.speed), vw = v * a.scale;
  if (vw > 0.8) B.dir = Math.atan2(a.vy, a.vx); else if (first) B.dir = t > 0 ? P.out : P.in;
  const gone = vw > 0.8 ? round1(P.in, B.dir, B.sign, B.size) : t > 0 ? B.size : 0;
  B.path = first ? gone : B.path + (gone - B.path) * damp(0.04, dt);
  B.acc = first ? 0 : B.acc + (a.surge - B.acc) * damp(0.05, dt);

  // A break kept hidden turns only once it shows, then catches up.
  if (B.hidden) { B.rt = Math.min(t, -0.8); B.lagging = t > -0.8; }
  else if (B.lagging && !first) { B.rt = Math.min(t, B.rt + dt * 2.2); if (B.rt >= t) B.lagging = false; }
  else { B.rt = t; B.lagging = false; }
  const rt = B.rt;

  // ---- How much of him the break has.
  const lead = B.kind === SPEED ? 0.6 : Math.max(B.span, 0.6) + 0.3;
  let want = B.quit ? 0 : smooth(-lead, -lead + 0.3, t) * (1 - smooth(B.end - 0.45, B.end, t));
  want *= B.share * B.gather;
  if (t > B.end) B.done = true;
  B.w = snap ? want : toward(B.w, want, dt / 0.2, dt / (B.quit ? 0.25 : 0.3));
  const w = B.w;
  if (w <= 0 && (B.done || B.quit) && !B.hold && B.gone <= 0 && !B.steering) { B.live = false; return; }
  const open = B.hidden ? 0 : 1;

  // ---- Rotation. Once through, it settles on where the game faces him.
  let total = B.size;
  if (t > -0.1) {
    const g = round1(P.in, B.face, B.sign, B.size);
    const k = B.kind === STOP ? smooth(0.1, 0.6, t) : smooth(0.2, 0.6, t);
    if (Math.abs(g - B.size) < 1.7) total = lerp(B.size, g, k);
  }
  B.total = first ? total : B.total + clamp(total - B.total, -5 * dt, 5 * dt);
  let pc = chestAt(B, rt), ph = hipsAt(B, rt);
  const size = Math.max(0.5, B.size);
  if (B.kind < STOP && !B.hidden) {
    // Never far behind the path, and the hips never far ahead of it.
    const pp = clamp(B.path / size, 0, 1);
    ph = Math.max(ph, pp); pc = Math.max(pc, pp);
    ph = Math.min(ph, pp + (B.kind === SPEED ? 0.35 : B.round ? 0.45 : 0.5) / size);
  }
  if (B.kind === STOP && !B.hidden) {
    // The hips open as he slows.
    if (t < 0.1) ph = Math.min(ph, lerp(2.6, 0.55, smooth(1.5, 8, v)) / size);
    if (t > 0 && vw > 1.5) ph = Math.max(ph, clamp(B.path / size, 0, 1) * smooth(1.5, 3, vw));
  }
  pc = clamp(pc, ph - 0.3 / size, ph + (B.kind === STOP ? 0.95 : 0.7) / size);
  const k = first || B.carry ? 1 : damp(0.04, dt);
  if (B.carry) { B.total = total; B.carry = false; }
  B.hips += (ph * B.total * open - B.hips) * k;
  B.chest += (pc * B.total * open - B.chest) * k;
  B.eyes += (Math.max(eyesAt(B, rt), pc) * B.total * open - B.eyes) * k;

  // Heading.
  let hw = B.hidden ? 0 : w;
  if (B.kind === SPEED) hw *= 0.7;
  if (B.kind < STOP) hw *= 1 - smooth(0.45, B.end - 0.1, t);
  B.hw = snap ? hw : toward(B.hw, hw, dt / 0.15, dt / 0.3);
  steerHead(B, a, dt, snap);

  // What the chest and head add to the heading.
  const twist = B.sign * (B.chest - B.hips) * B.hw;
  let look = clamp(B.sign * (B.eyes - B.chest), -1.0, 1.0) * B.hw;
  if (B.aimed && t > -0.3) {
    // Eyes find the passer once the head has come round.
    let to = wrap(B.aim - (a.heading + twist));
    if (to * B.sign < -2.2) to += B.sign * TAU;
    look = lerp(look, clamp(to, -1.1, 1.1), smooth(B.kind === STOP ? -0.3 : 0, B.kind === STOP ? 0.05 : 0.4, rt) * (B.kind === STOP ? 1 : 0.6)) ;
  }
  B.twist = first ? twist : B.twist + (twist - B.twist) * damp(0.03, dt);
  B.look = first ? look : B.look + clamp(look - B.look, -9 * dt, 9 * dt);

  // ---- Envelopes.
  const sp = B.span;
  B.brakeK = smooth(-sp - 0.1, -0.05, t);
  const drive = t > -0.1 ? smooth(-0.5, 2.5, B.acc) * smooth(0.3, 1.5, v) : 0;
  B.drive = snap ? (t > 0.15 ? smooth(1, 3, v) : 0) : first ? drive : B.drive + (drive - B.drive) * damp(0.1, dt);
  const sit = B.kind === STOP && t > 0.15 ? 1 - smooth(0.5, 1.8, v) : 0;
  B.sit = first ? sit : B.sit + (sit - B.sit) * damp(0.12, dt);

  let drop, along, side, fwd, wide, low = 0, show = 0, pump = 0;
  const vary = 0.9 + 0.2 * B.seed;
  if (B.kind === STOP) {
    const most = lerp(0.16, 0.22, B.deep) * vary * (B.round ? 0.7 : 1);
    drop = most * smooth(-sp, -0.15, t) * (1 - 0.35 * smooth(0.25, 0.8, t));
    along = 11 * DEG * (1 - smooth(-0.5, -0.2, t)) - 5 * DEG * smooth(-0.45, -0.2, t) * (1 - smooth(0, 0.2, t));
    side = 17 * DEG * smooth(-0.4, -0.12, t) * (1 - smooth(0.05, 0.35, t));
    const push = Math.max(B.drive, 0.5 * B.deep * smooth(0.8, 2.5, v)) * (1 - B.sit);
    fwd = (16 + 13 * push) * DEG * smooth(-0.05, 0.35, t);
    wide = smooth(-0.5, -0.15, t) * (1 - smooth(0.1, 0.4, t));
    low = smooth(-0.6, -0.25, t) * (1 - smooth(0.2, 0.55, t));
    show = smooth(0.0, 0.3, t) * (1 - 0.7 * B.drive * smooth(2, 4, v));
    pump = B.drive * smooth(0.2, 0.5, t);
  } else if (B.kind === SQUARE) {
    const r = B.round ? 0.5 : 1;
    drop = 0.13 * r * vary * B.hard * smooth(-sp, -0.02, t) * (1 - smooth(0.15, 0.7, t));
    along = 11 * DEG * (1 - smooth(-0.25, 0.1, t));
    side = (B.round ? 15 : 20) * DEG * smooth(-0.3, 0.02, t) * (1 - smooth(0.2, 0.5, t));
    fwd = (B.round ? 20 : 29) * DEG * smooth(0.15, 0.45, t) * (1 - 0.35 * smooth(0.6, B.end, t));
    wide = (B.round ? 0.4 : 1) * smooth(-0.2, 0.08, t) * (1 - smooth(0.28, 0.6, t));
    low = (B.round ? 0.25 : 0.6) * smooth(-sp, -0.15, t) * (1 - smooth(0.25, 0.55, t));
    pump = smooth(0.3, 0.6, t);
  } else {
    const sharp = B.round ? 0 : 1;
    drop = (sharp ? 0.04 : 0.015) * smooth(-0.25, 0, t) * (1 - smooth(0.1, 0.45, t));
    along = 14 * DEG * (1 - smooth(-0.15, 0.25, t));
    side = (sharp ? 16 : 11) * DEG * smooth(-0.25, 0.1, t) * (1 - smooth(0.25, 0.6, t));
    fwd = (sharp ? 24 : 15) * DEG * smooth(0.0, 0.4, t);
    wide = sharp * 0.9 * smooth(-0.1, 0.12, t) * (1 - smooth(0.3, 0.55, t));
    pump = 0.5 * sharp * smooth(0.2, 0.5, t);
  }
  side *= open; wide *= open; show *= open;
  if (B.hidden) { fwd = 0; along = Math.max(along, 4 * DEG); }
  const ke = first ? 1 : damp(0.05, dt);
  B.drop += (drop - B.drop) * ke; B.wide += (wide - B.wide) * ke; B.low += (low - B.low) * ke;
  B.show += (show - B.show) * ke; B.pump += (pump - B.pump) * ke; B.side = side;

  // Lean as a vector over the ground.
  const ci = Math.cos(P.in), si = Math.sin(P.in), ch = a.heading + B.twist;
  let lx = ci * along - si * B.sign * side + Math.cos(ch) * fwd, ly = si * along + ci * B.sign * side + Math.sin(ch) * fwd;
  const cap = (B.kind === SQUARE ? lerp(23, 31, smooth(0.15, 0.4, t)) : 31) * DEG, m = Math.hypot(lx, ly);
  if (m > cap) { lx *= cap / m; ly *= cap / m; }
  B.lx += (lx - B.lx) * ke; B.ly += (ly - B.ly) * ke;
  // A slant taken while still driving off the line keeps some of that drive.
  B.leanW = B.kind === SPEED ? (B.round ? 0.6 : 0.55) : 1;
  const aw = w * B.arms;
  B.aw = snap ? aw : toward(B.aw, aw, dt / 0.2, dt / 0.15);
  const ew = w * B.eyesFree * open;
  B.ew = snap ? ew : toward(B.ew, ew, dt / 0.2, dt / 0.15);

  // ---- Footwork.
  const steps = B.kind === STOP || (B.kind === SQUARE && !(B.round && P.vCut > 0.85 * P.vIn));
  if (!B.hold && !B.took && steps && !B.quit && w > 0.05 && B.gather > 0.5 && t > -sp - 0.25 && t < (B.kind === STOP ? 0.8 : 0.1)) {
    const mode = st.mode;
    if (snap || mode === "loco" || mode === "cut" || mode === "stop" || (mode === "start" && (st.age > 0.35 || t > -0.45)) ) takeFeet(B, a, snap);
  }
  if (B.hold) clockFeet(B, a, dt);
  else if (B.gone > 0) B.gone = Math.max(0, B.gone - dt / 0.25);

  // Effort gives way to the break.
  if (E.live) {
    const r = 1 - w, soft = B.kind === SPEED ? 1 - 0.7 * w : r;
    E.sink *= soft; E.splay *= r; E.tx *= soft; E.tz *= soft; E.pitch *= soft; E.roll *= r; E.yaw *= r; E.head *= r;
    E.wideL *= 1 - 0.6 * w; E.wideR *= 1 - 0.6 * w; E.pump = E.pump * r + 0.2 * B.pump * B.aw; E.turn *= 1 - 0.7 * w; E.rock *= r;
    E.drive *= B.kind === SPEED ? 1 - 0.4 * w : r;
    E.cadence = 1 + (E.cadence - 1) * r;
    if (B.kind > SPEED) E.held *= r;
    if (B.fake) { E.yaw += 0.28 * B.fake * E.armL * B.share; E.head += 0.5 * B.fake * E.armL * B.share; E.roll += 0.05 * B.fake; E.tx += 0.06 * B.fake; }
    if (B.kind === SPEED && t < -0.05 && !B.hidden && st.mode === "loco" && st.freq > 0) {
      // Land the outside foot near the plant, within what a stride allows.
      const land = B.sign > 0 ? 0.5 : 0;
      let d = (land - st.phase) % 1; if (d < 0) d += 1;
      const nat = st.freq * -t;
      d += Math.max(0, Math.round(nat - d));
      E.cadence *= lerp(1, clamp(d / Math.max(0.05, nat), 0.88, 1.18), w * smooth(0.1, 0.3, -t));
    }
  }
  if (!E.live) { a.ctl.sink *= 1 - w; a.ctl.splay *= 1 - w; }
  B.fresh = false;
}

function steerHead(B, a, dt, snap) {
  const P = B.plan;
  if (B.hw <= 1e-3 && !B.steering) { B.head = a.face.x; B.headV = a.face.v; return; }
  const mine = P.in + B.sign * B.hips;
  let off = wrap(mine - B.face);
  if (off * B.sign > 2.6 && B.hips < B.size * 0.5) off -= B.sign * TAU;
  const goal = B.face + off * B.hw;
  if (snap) { B.head = goal; B.headV = 0; B.steering = true; }
  else if (dt > 0) {
    if (!B.steering) { B.steering = true; }
    let err = wrap(goal - B.head);
    if (err * B.sign < -2.4 && B.hw > 0.5) err += B.sign * TAU;
    const e = Math.abs(err), most = 10.5;
    const rate = Math.sign(err) * Math.min(most, e * 20, Math.sqrt(160 * e));
    B.headV += clamp(rate - B.headV, -130 * dt, 130 * dt);
    B.head += B.headV * dt;
    // Back with the game's own heading.
    if (B.hw <= 1e-3 && Math.abs(wrap(a.face.x - B.head)) < 0.03) { B.steering = false; B.head = a.face.x; B.headV = a.face.v; return; }
    if (B.hw <= 1e-3 && (e < 0.05 || (B.quit && B.w <= 0) || B.done)) { B.steering = false; return; }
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

function takeFeet(B, a, snap) {
  const st = a.sel.st;
  B.hold = true; B.took = true; B.letting = false; B.letT = 0; B.seen = false; B.stand = false; B.fw = 0; B.gone = 0;
  B.c = 20 + (st.mode === "loco" ? st.phase * 2 : 0.3);
  B.rate = clamp((st.freq || 2) * 2, 3.6, 5);
  choosePlant(B, snap);
}
function choosePlant(B, snap) {
  B.replan = false;
  const until = -B.tau;
  const par = B.sign > 0 ? 1 : 0; // the outside foot
  // Seconds a step: the braking steps spread over the time he brakes.
  const each = clamp((B.plan.brake > 0.1 ? B.plan.brake : B.span) / (B.steps - 1), 0.2, 0.24);
  const want = 1 / each;
  if (until <= 0.03) {
    B.planted = true;
    if (snap) { B.cPlant = 20 + par; B.c = B.cPlant + Math.min(6, -until * 4); B.rate = 4; }
    else B.cPlant = Math.round(B.c);
    return;
  }
  B.planted = false;
  if (snap) { B.cPlant = 20 + par; B.rate = want; B.c = B.cPlant - want * until; return; }
  let best = Math.ceil(B.c + 0.3), cost = 1e9;
  for (let n = Math.ceil(B.c + 0.3); n <= B.c + until * 7 + 2; n++) {
    const r = (n - B.c) / until;
    let e = Math.abs(Math.log(r / want)) * 4;
    if (r > 5.6 || r < 3.4) e += 3;
    if (!B.hidden && sideOf(n) !== par) e += B.kind === SQUARE ? 1.8 : 0.8;
    if (e < cost) { cost = e; best = n; }
  }
  B.cPlant = best;
}
function clockFeet(B, a, dt) {
  if (B.replan) choosePlant(B, false);
  const until = -B.tau;
  let rate;
  if (!B.planted) {
    let left = B.cPlant - B.c;
    if (until <= 0 && left > 0.7) { B.cPlant = Math.ceil(B.c); left = B.cPlant - B.c; }
    else if (left < 0.15 && until > 0.2) { B.cPlant += 1; left += 1; }
    rate = clamp(left / Math.max(0.03, until), 3.2, 5.8);
  } else {
    const v = B.v, after = B.c - B.cPlant;
    if (B.kind === STOP) rate = after < 1 ? 4.3 : lerp(3.3, 4.2, smooth(1, 5, v));
    else rate = after < 1 ? 3.9 : lerp(4.0, 4.4, smooth(4, 8, v));
    if (B.letting) rate = clamp((a.sel.st.freq || 2) * 2, 2.5, 5);
  }
  if (dt > 0) B.rate += (rate - B.rate) * damp(0.04, dt);
  if (!B.stand) B.c += B.rate * dt;
  if (!B.planted && B.c >= B.cPlant) B.planted = true;
  // Hand the feet back.
  const t = B.tau;
  const over = B.quit || (t > 0 && B.w < 0.4) || (B.gather < 0.2 && t < 0) || B.share < 0.3
    || (B.kind === SQUARE ? t > (B.round ? 0.35 : 0.5) : t > B.end - 0.35 || (t > 0.7 && B.v > 5));
  if (over && !B.letting && B.seen) { B.letting = true; B.letT = 0; }
  if (B.letting) B.letT += dt;
}

// ---- In the selector.
// Whether the break keeps him off the authored cuts and stops.
export const keepsGait = (B) => !!B && B.live && !B.quit && (B.hold || (B.w > 0.2 && !B.hidden) || (B.kind > SPEED && B.w > 0.2));
// Whether his feet are the break's own, so the cycle underneath only keeps time.
export const holdsFeet = (B) => !!B && B.live && B.hold;
// Keeps the cycle under a break whose feet are its own. True when it has
// chosen for this frame.
export function gaitBreak(B, st, v, dt, toLoco, toIdle, idle) {
  if (B.letting) {
    st.cool = Math.max(st.cool, 0.4);
    if (v < 0.8) { if (st.mode !== "idle") toIdle(idle, 0.15); return true; }
    if (st.mode !== "loco") toLoco(0.12, B.c / 2, 0, -1);
    return true;
  }
  if (st.mode !== "loco" || st.sector !== 0) toLoco(0.12, B.c / 2, 0, -1);
  return true;
}
