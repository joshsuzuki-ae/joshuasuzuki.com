// The bodies in a tackle at any moment of it. A pure function of the plan,
// the clock and where the simulation has the men, so a replay or a scrub
// lands on the same picture.
import { Pose, SIDES, upOf, fwdOf, leftOf } from "../rig.js";
import { GIRTH, SHAPES, overlapNow } from "../body.js";
import { moveTrunk } from "../poser.js";
import { add, sub, mul, madd, mix, norm, cross, dot, len, clamp, sat, lerp, ramp, wrap, slerp } from "../math.js";
import { leaned, bent, axes, flatDir, trunk, spine, square, leg, arm, noteLimbs, clearTwist, armTrack, holdBall, done, TUCK, CRADLE } from "./figure.js";
import { laySteps, stepAt } from "./steps.js";

const D = Math.PI / 180, Z = [0, 0, 1], TAU = 2 * Math.PI;
const ease = (x) => { x = sat(x); return x * x * (3 - 2 * x); };
// A toppling body: gathers speed, then a short cushion at the ground.
const topple = (x) => { x = sat(x); return lerp(x * x * (1.5 - 0.5 * x), ease(x), 0.45); };
const bump = (x) => (x <= 0 || x >= 1 ? 0 : Math.sin(Math.PI * x) ** 2);
const girth = (b) => GIRTH[b] || GIRTH.receiver;
const atZ = (p, z) => [p[0], p[1], z];

// Shared timing at `t`.
function clock(P, t, cx, cy) {
  const age = Math.max(0, t - P.t0);
  const s = P.drive > 1e-3 ? sat(age / P.drive) : 1; // through the struggle
  const f = sat((t - P.fallT) / P.drop); // through the fall
  const g = Math.max(0, t - P.t1); // since down
  const dx = cx - P.at[0] / P.scale, dy = cy - P.at[1] / P.scale;
  const gone = clamp(dx * Math.cos(P.travel) + dy * Math.sin(P.travel), -0.5, P.far + 1);
  // How many more men have hold of him.
  let pile = 0;
  for (let i = 2; i < P.men.length; i++) pile += ease((t - P.men[i].from) / 0.3);
  return { t, age, s, f, g, e: topple(f), gone, cx, cy, pile: Math.min(1.5, pile) };
}

// Rhythm of the body over its steps: carried by the ground covered,
// churning on the spot besides.
const gait = (P, C, phase, rate = 1) => phase + (C.gone / P.cycle) * rate + Math.min(C.age, P.drive + P.drop) * P.S.churn * rate;

// Where the simulation is expected to have the carrier at `t`.
function pathAt(P, t) {
  const u = sat((t - P.t0) / P.total), e = 1 - (1 - u) * (1 - u);
  return [lerp(P.at[0], P.spot[0], e) / P.scale, lerp(P.at[1], P.spot[1], e) / P.scale];
}

const STEP = { x: 0, y: 0, z: 0, yaw: 0, down: 0, up: 0, gone: -1 };
// A foot on its laid-out steps, carried along by however far the carrier
// is off the expected path.
function stepped(P, C, m, i) {
  const st = stepAt(C.steps, i, Math.max(0, C.t - m.from), STEP), E = pathAt(P, C.t);
  st.x += C.cx - E[0]; st.y += C.cy - E[1];
  return st;
}
// Heel up at the end of a stance and through the start of a swing.
const heel = (st) => (st.down >= 0 ? ramp(st.down, 0.55, 1) : 1 - ramp(st.up, 0, 0.7));
// A foot on its steps. Once off the ground for good it comes along with
// the hip `o`.
function footOf(st, o, k) {
  const z = 0.105 * k + st.z;
  if (st.gone < 0) return [st.x, st.y, z];
  const w = ease(st.gone / 0.25), r = st.rel;
  return [lerp(st.x, o[0] + r[0] * (1 - 0.4 * w), w), lerp(st.y, o[1] + r[1] * (1 - 0.4 * w), w), z + 0.1 * k * w];
}
// From a foot on the ground to one carried off it: lifted first.
function liftOff(foot, to, w, rise) {
  const h = ease((w - 0.05) / 0.95);
  return [lerp(foot[0], to[0], h), lerp(foot[1], to[1], h), lerp(foot[2], to[2], ease(w)) + rise * ease(w / 0.25) * (1 - ease((w - 0.65) / 0.35))];
}

// ---- The carrier.
function carrierTrunk(P, C) {
  const S = P.S, m = P.men[0], k = m.k, kind = P.kind;
  const ph = gait(P, C, P.phase), sw = Math.sin(ph * TAU);
  const on = ramp(C.age, -0.04, 0.12);
  const room = P.drive > 1e-3 ? 1 : 0;

  // Turning.
  const inDrive = S.turn * sat(P.drive / 0.35) * room;
  let yaw = P.head + P.turn * (inDrive * ease(C.s) + (1 - inDrive) * ease(C.f * 1.1));
  // Fighting to get free.
  const fight = on * (1 - ramp(C.f, 0, 0.6));
  const twistAmp = kind === "sack" ? 0.1 + 0.5 * P.long : kind === "gang" ? 0.3 : kind === "wrap" ? 0.2 + 0.08 * C.pile : 0.08 + 0.06 * C.pile;
  const wiggle = Math.sin(C.age * (kind === "sack" ? 12 : 9) + P.u[3] * 6) * twistAmp * fight;
  if (kind === "sack") yaw += wiggle * 0.6;
  const settle = ease(C.g / P.settle);
  yaw += P.roll * settle * (Math.abs(P.relF) > 2.6 ? 0.6 : 1);

  // Lean while up: into his run, knocked along the push, and giving way.
  const jolt = S.jolt * (0.6 + 0.8 * P.hard) * (C.age < 0.1 ? ease((C.age + 0.04) / 0.14) : Math.exp(-(C.age - 0.1) * 4));
  const run = lerp(S.cLean[0], S.cLean[1], ease(C.s)) * D * (kind === "drag" ? 1 : 0.5 + 0.5 * sat(P.speed / 3));
  const give = (kind === "hit" ? 0.4 : kind === "drag" ? 0.08 : kind === "gang" ? 0.08 : 0.16) * ease(C.s) * sat(P.drive / 0.2);
  const sway = (S.sway + 0.04 * C.pile) * Math.sin(C.age * 7 + P.u[4] * 6) * fight;
  const fx = Math.cos(P.F), fy = Math.sin(P.F), pk = jolt + 0.05 * on;
  let lx = Math.cos(yaw) * run + Math.cos(P.push) * pk + fx * give - fy * sway;
  let ly = Math.sin(yaw) * run + Math.sin(P.push) * pk + fy * give + fx * sway;
  const lie = 1.5 - 0.08 * (1 - settle);
  lx = lerp(lx, fx * lie, C.e); ly = lerp(ly, fy * lie, C.e);
  const tilt = Math.hypot(lx, ly), toward = tilt > 1e-5 ? Math.atan2(ly, lx) : P.F;

  // Height.
  let up = S.hip - 0.03 * on + 0.015 * Math.cos(ph * 2 * TAU) * fight;
  if (kind === "drag") up -= 0.16 * C.s * C.s;
  else if (kind === "dive") up -= 0.12 * C.s * C.s;
  else if (kind === "gang") up -= 0.03 * ease(C.s);
  else if (kind === "hit") up += 0.03 * bump(C.age / 0.3) - 0.06 * ease(C.s);
  else up -= 0.06 * ease(C.s);
  const low = lerp(0.19, 0.23, 1 - Math.abs(Math.cos(P.relF))) + (m.build === "lineman" ? 0.05 : 0);
  // Going forward the knees give first; going back the hips sit down.
  const sink = lerp(sat(C.f) ** 1.5, 1 - (1 - C.f) ** 1.6, 0.2 + 0.45 * P.prone);
  const bounce = 0.02 * bump(C.g / 0.24) * (kind === "hit" ? 1.6 : 1);
  const z = (lerp(up, low, lerp(sink, C.e, 0.45)) + bounce) * k;

  // Over the ground.
  const shift = P.rest * ease(C.f), rock = 0.03 * sw * fight;
  const x = C.cx + fx * shift - Math.sin(yaw) * rock, y = C.cy + fy * shift + Math.cos(yaw) * rock;

  // The chest carries more of the lean than the hips while he is up.
  const hip = leaned(yaw, toward, tilt * lerp(0.6, 1, C.e));
  let curl = lerp(0.1, 0.06, C.e) + (kind === "gang" ? 0.12 : 0.06 * C.pile * (1 - C.e)) + (kind === "sack" ? 0.12 + 0.1 * P.long * (1 - C.e) : 0);
  if (kind === "hit") curl += 0.3 * bump(C.age / P.total);
  if (P.over) curl += 0.2 * bump(C.age / P.total);
  curl += 0.14 * bump(C.f) * (1 - P.prone);
  const chest = bent(leaned(yaw, toward, tilt * lerp(1.15, 1, C.e)), curl, 0, wiggle * 0.7 + 0.08 * sw * (1 - C.e));
  // Chin in on the way down, then the head rests turned aside.
  const nod = lerp(0.05 - 0.3 * run, lerp(0.35, -0.2, P.prone), C.e) * (1 - 0.6 * settle);
  const head = bent(chest, nod, 0, -P.lie * 0.5 * C.e * (0.4 + P.prone));
  return { pos: [x, y, z], hip, chest, head, yaw, ph, sw, fight, settle };
}

// Where a foot lies: `reach` down the body, `out` to its side, `fore`
// ahead of the hips, then let down toward the turf by `drop`.
function lyingFoot(o, hip, sg, k, reach, out, fore, drop, floor = 0.1) {
  const p = add(o, mul(axes(hip, sg * out, -reach, fore), k));
  return [p[0], p[1], lerp(Math.max(p[2], floor * k), floor * k, drop)];
}

// Where the carrier's feet would stand.
function carrierStance(P, B, f) {
  const lt = flatDir(f.yaw + Math.PI / 2, 0.17 * B.k);
  return { at: SIDES.map((L) => [f.pos[0] + lt[0] * L.sg, f.pos[1] + lt[1] * L.sg]), hip: SIDES.map((L) => B.p[L.leg.a].slice()), yaw: f.yaw };
}
// When the carrier's feet leave the ground.
const carrierOff = (P) => (P.kind === "hit" ? Math.min(P.drive, 0.12) : P.drive + 0.08 * P.drop);

function carrierLimbs(P, C, B, f) {
  const S = P.S, k = B.k, kind = P.kind;
  const hip = B.q[1], chest = B.q[4];
  const moving = sat(P.speed / 3.5);
  const lt = flatDir(f.yaw + Math.PI / 2), fv = flatDir(P.F);
  const hl = leftOf(hip), back = 1 - P.prone;
  for (const L of SIDES) {
    const st = stepped(P, C, P.men[0], L.i);
    const o = B.p[L.leg.a];
    let foot = footOf(st, o, k), gone = 0;
    // A hard hit takes his feet off the ground.
    if (kind === "hit") {
      const off = ease((C.age - carrierOff(P) + 0.05) / 0.2);
      const air = [f.pos[0] + lt[0] * 0.17 * L.sg * k - fv[0] * 0.25, f.pos[1] + lt[1] * 0.17 * L.sg * k - fv[1] * 0.25, 0.105 * k + 0.2 * (L.i ? 1 : 0.7)];
      foot = liftOff(foot, air, off, 0.06);
      gone = ease(off);
    }
    const top = sat(0.5 + hl[2] * L.sg * 1.5); // 1 for the upper leg
    const v = P.u[L.i ? 6 : 8], odd = L.i === (P.u[9] < 0.5 ? 0 : 1) ? 1 : 0;
    // Lying: one knee drawn up, the other leg longer.
    const bendK = clamp(lerp(lerp(0.2, 0.7, odd), lerp(0.15, 0.75, top), Math.abs(hl[2])) * (0.75 + 0.4 * v), 0, 1);
    let kick = 0;
    if (kind === "hit" || kind === "dive") kick = (kind === "hit" ? 0.5 : 0.25) * bump((C.t - P.t1 + P.drop * 0.6) / (P.drop * 0.6 + P.settle + 0.1)) * (odd ? 1 : 0.55);
    const lying = lyingFoot(o, hip, L.sg, k, lerp(0.96, 0.66, bendK), 0.08 + 0.12 * v + 0.1 * back, 0.05 + 0.25 * bendK, lerp(0.9, 0.6, top * Math.abs(hl[2])));
    lying[2] += kick * (0.5 + 0.5 * back) * k;
    lying[0] -= fv[0] * kick * 0.3 * back; lying[1] -= fv[1] * kick * 0.3 * back;
    // One knee touches first going forward or sideways.
    const first = L.sg === (P.relF >= 0 ? 1 : -1) ? sat((P.prone - 0.25) / 0.3) : 0;
    const w = sat((C.f + 0.1 * first * ease(C.f * 4) - 0.05) / 0.8);
    let to = lying;
    if (first > 0) {
      const under = [o[0] - fv[0] * 0.65 * k, o[1] - fv[1] * 0.65 * k, 0.14 * k];
      to = mix(lying, under, bump((C.f - 0.15) / 0.8) * first * 0.7);
    }
    const at = w > 0 ? liftOff(foot, to, w, (0.14 + 0.14 * back) * k) : foot;
    leg(B, L, at, C.tw[L.i], st.yaw + 0.15 * L.sg, 0.4 * heel(st) * moving, Math.max(ease(w), kind === "hit" ? gone * 0.6 : 0), 0.5);
  }

  // Ball arm.
  const G = kind === "sack" ? CRADLE : TUCK;
  const tight = ramp(C.age, 0, 0.2);
  const off = kind === "sack" ? [0.02 * tight, -0.06 * tight, -0.03 * tight] : [0.05 * tight + 0.06 * P.prone * C.e, 0.04 * tight + 0.06 * P.prone * C.e, -0.03 * P.prone * C.e];
  holdBall(B, G, off, C.tw[3]);
  const ball = add(B.p[20], mul(axes(B.q[20], ...G.socket.p), k));

  // Free arm.
  const L = SIDES[0], sh = B.p[L.arm.a], T = P.men[1];
  const pump = add(sh, mul(axes(chest, 0.1, -0.34, 0.2 + 0.2 * f.sw * moving), k));
  // Toward the tackler, inside what the left arm reaches.
  const rel = clamp(wrap(T.bearing - P.head), -0.5, 1.6);
  const shove = add(sh, mul(axes(chest, 0.4 * Math.sin(rel) + 0.05, -0.15, 0.4 * Math.cos(rel) + 0.08), k));
  const front = sat(Math.cos(wrap(T.bearing - P.head)) + 0.6) * sat(Math.sin(wrap(T.bearing - P.head)) + 1);
  let hand = mix(pump, shove, (kind === "drag" ? 0.3 : 0.7) * front * ramp(C.age, -0.03, 0.15));
  const cover = add(ball, mul(axes(chest, 0.08, 0.03, 0.05), k));
  const cov = kind === "sack" ? 1 : Math.min(1, S.cover + (P.low ? 0.3 : 0.6) * C.pile) * ramp(C.age, 0, 0.2) * (1 - ramp(C.f, 0.1, 0.5));
  hand = mix(hand, cover, cov);
  // Reaching for the ground, or flung out going over backward.
  const out = kind === "drag" ? ease((C.t - P.fallT + 0.15) / (0.15 + 0.5 * P.drop)) : ease((C.f - 0.05) / 0.55);
  const b0 = add(sh, mul(axes(chest, 0.25, 0.1, 0.4), k));
  const brace = [b0[0] + fv[0] * 0.15 * k, b0[1] + fv[1] * 0.15 * k, Math.max(0.08 * k, Math.min(b0[2], sh[2] - 0.5 * k))];
  const flung = add(sh, mul(axes(chest, 0.5, 0.1, 0.25), k));
  const reachW = out * (kind === "sack" ? 0 : 1);
  let h2 = mix(hand, mix(flung, brace, ramp(P.prone, 0.2, 0.6)), reachW);
  // At rest on the turf beside him.
  const restAt = add(sh, mul(axes(chest, lerp(0.45, 0.38, P.prone), lerp(-0.2, 0.3, P.prone) + 0.2 * (P.u[2] - 0.5), lerp(0.15, 0.3, P.prone)), k));
  const rest = atZ(restAt, 0.08 * k + 0.5 * Math.max(0, Math.min(restAt[2], sh[2]) - 0.08 * k) * (1 - Math.abs(Math.cos(P.relF))));
  h2 = kind === "sack" ? mix(cover, rest, (P.u[5] < 0.5 ? 0.7 : 0) * f.settle) : mix(h2, rest, 0.5 * ease((C.f - 0.65) / 0.35) + 0.5 * f.settle);
  arm(B, L, { at: h2, n: mix(axes(chest, -1, 0, 0), [0, 0, -1], reachW * 0.7), track: C.arms, curl: lerp(0.45, 0.25, reachW) });
}

// ---- A tackler.
// Where round the carrier he holds on at this moment.
function bearingOf(P, C, m) {
  // Carried part way round as the carrier turns, and drawn to his side.
  let b = m.bearing + (m.lead ? P.turn * 0.35 * P.S.turn * ease(C.s) : 0);
  if (m.lead && P.kind === "drag") b += m.swing * 0.6 * ease(C.s);
  return b;
}

function restOf(P, m) {
  const k = m.k, fx = Math.cos(P.F), fy = Math.sin(P.F);
  const ox = P.spot[0] / P.scale + fx * P.rest, oy = P.spot[1] / P.scale + fy * P.rest;
  return [ox + fx * m.along - fy * m.across, oy + fy * m.along + fx * m.across, (0.2 + (m.build === "lineman" ? 0.05 : 0) + 0.05 * m.over) * k];
}

// How far down this tackler is.
function downOf(P, C, m) {
  if (m.lead) {
    if (P.kind === "drag") { const a = P.drive > 0.05 ? 0.6 : 0; return { f: sat(C.age / P.total), e: a * ease((C.s - 0.1) / 0.9) + (1 - a) * topple(C.f), g: C.g }; }
    // A diver is on the ground well before the man he tripped.
    if (P.kind === "dive") { const T = clamp(P.total * 0.5, 0.35, 0.5), f = sat(C.age / T); return { f, e: topple(f), g: Math.max(0, C.age - T) }; }
    const lag = P.kind === "hit" ? 0 : 0.03, f = sat((C.t - P.fallT - lag) / P.drop);
    return { f, e: topple(f), g: Math.max(0, C.g - lag) };
  }
  const start = Math.max(P.fallT + 0.03 * m.i, m.from + 0.12), dur = clamp(P.drop, 0.45, 0.6);
  const end = Math.max(start + 0.48, Math.min(P.t1 + 0.12, start + dur));
  const f = sat((C.t - start) / (end - start));
  return { f, e: topple(f), g: Math.max(0, C.t - end) };
}
// When a tackler's feet leave the ground, in seconds after he joined.
function tacklerOff(P, m) {
  if (m.lead) {
    if (P.kind === "dive") return 0;
    if (P.kind === "drag") return P.drive > 0.05 ? 0.22 * P.drive : 0.1 * P.drop;
    return P.drive + 0.08 * P.drop;
  }
  const start = Math.max(P.fallT + 0.03 * m.i, m.from + 0.12), dur = clamp(P.drop, 0.45, 0.6);
  const end = Math.max(start + 0.48, Math.min(P.t1 + 0.12, start + dur));
  return (m.stays ? end + 0.1 : start + 0.08 * (end - start)) - m.from;
}

function tacklerPose(P, C, m, B, K, others, bare = false) {
  const k = B.k, kind = P.kind, lead = m.lead;
  const age = Math.max(0, C.t - m.from);
  const W = downOf(P, C, m), e = m.stays ? W.e * 0.4 : W.e;
  const settle = ease(W.g / P.settle);
  const ph = gait(P, C, m.phase, 1.15), sw = Math.sin(ph * TAU);
  const b = bearingOf(P, C, m), out = flatDir(b), face = b + Math.PI;
  const gc = girth(K.build), gt = girth(m.build);
  const drag = lead && kind === "drag", dive = lead && kind === "dive";

  // Holding on.
  let gripH = m.grip;
  if (drag) gripH = lerp(0.12, -0.28, ease((C.s - 0.2) / 0.8));
  if (dive) gripH = lerp(0.05, -0.3, ease(W.f));
  if (lead && kind === "wrap") gripH -= 0.06 * ease(C.s);
  const hold = spine(K, Math.max(gripH, -0.15));
  const sIn = lead ? ease(C.s) : ease(age / 0.4);
  const tilt = lerp(m.lean[0], m.lean[1], sIn) + 0.03 * sw;
  const leftT = flatDir(face + Math.PI / 2), hs = m.hs;
  const kup = upOf(K.q[3]), facing = dot(fwdOf(K.q[3]), out);
  const depth = (facing > 0 ? lerp(gc.half, gc.front, facing) : lerp(gc.half, gc.back, -facing)) * K.k;

  // Standing frame, tipped at the carrier.
  const yawS = face + hs * 0.1;
  const chestS = bent(leaned(yawS, face, tilt), 0.08, 0, -hs * 0.15);
  const hipS = leaned(yawS, face, tilt * 0.75);
  // His shoulders meet the carrier, offset so one shoulder leads.
  const gapC = depth + gt.chestFront * k * 0.6;
  const aside = (lead && kind === "hit" ? 0.2 : 0.16) * k + (lead ? 0 : 0.06);
  const meet = madd(madd(hold, out, gapC), leftT, hs * aside);
  meet[2] += 0.1 * k;
  const axisS = upOf(slerp(hipS, chestS, 0.6));
  let posS = madd(meet, axisS, -0.52 * k);
  const floorS = (dive ? 0.7 : drag ? 0.72 : 0.76) * k;
  if (posS[2] < floorS) {
    // Too low to stand: step the hips back instead.
    const dz = meet[2] - floorS, hz = Math.sqrt(Math.max(0.06, 0.27 * k * k - dz * dz));
    const hz0 = Math.hypot(posS[0] - meet[0], posS[1] - meet[1]), more = Math.max(0, hz - hz0);
    posS = [posS[0] + out[0] * more, posS[1] + out[1] * more, floorS];
  }
  posS[2] = Math.min(posS[2], 1.0 * k) + 0.012 * sw;

  // Lying. Before the carrier has arrived the place travels with him.
  const rest = restOf(P, m), axis = m.axis, sideC = m.sideC;
  let posR = [rest[0] + C.cx - P.spot[0] / P.scale, rest[1] + C.cy - P.spot[1] / P.scale, rest[2]];
  if (m.stays) posR = [posR[0] - Math.cos(axis) * 0.25, posR[1] - Math.sin(axis) * 0.25, 0.62 * k];
  const rollIn = (m.stays ? 0.1 : 0.4 + 0.35 * m.over) * (1 - 0.3 * settle);
  const tiltR = m.stays ? 0.6 : 1.42 - 0.1 * m.over + 0.06 * settle;

  // Between the two. He goes over with the carrier, swinging round him.
  const wpos = drag ? ease(C.s) * 0.5 + 0.5 * ease(C.f) : ease(W.f);
  const c0 = K.p[1];
  const a0 = Math.atan2(posS[1] - c0[1], posS[0] - c0[0]), r0 = Math.hypot(posS[0] - c0[0], posS[1] - c0[1]);
  const a1 = Math.atan2(posR[1] - c0[1], posR[0] - c0[0]), r1 = Math.hypot(posR[0] - c0[0], posR[1] - c0[1]);
  const arc = m.arc + wrap(a1 - a0 - m.arc);
  const aa = a0 + arc * wpos, rr = lerp(r0, r1, wpos) + 0.1 * bump(wpos) * sat(Math.abs(m.arc) - 0.6);
  const pos = [c0[0] + Math.cos(aa) * rr, c0[1] + Math.sin(aa) * rr, lerp(posS[2], posR[2], e)];
  if (dive) pos[2] += 0.08 * bump(W.f * 1.4);

  const wr = drag ? e : ease(W.f * 1.05), wrot = m.stays ? wr * 0.8 : wr;
  // Turned and tipped by angle, so a long turn keeps to one way round.
  const toward = face + (m.turnBy + wrap(axis - face - m.turnBy)) * wrot;
  const yaw = toward + lerp(hs * 0.1, sideC * rollIn, wrot);
  const chest = bent(leaned(yaw, toward, lerp(tilt, tiltR, wrot)), lerp(0.08, 0.1, wrot), 0, lerp(-hs * 0.15, sideC * 0.15, wrot));
  const hip = leaned(yaw, toward, lerp(tilt * 0.75, tiltR + 0.06, wrot));
  // Head up and to the side of the man.
  const head = bent(leaned(yaw, toward, lerp(tilt * 0.5, tiltR, wrot)), lerp(0, -0.2 + 0.15 * settle, wrot), hs * 0.15 * (1 - wrot), lerp(hs * 0.5, sideC * 0.65, wrot));
  const f = { pos, hip, chest, head, yaw };
  trunk(B, f);
  if (others) {
    const p0 = f.pos;
    separate(B, f, K, out, e);
    for (const O of others) separate(B, f, O, out, e);
    return sub(f.pos, p0);
  }
  if (C.off) { f.pos = add(f.pos, C.off); trunk(B, f); }
  if (bare === true) return B;
  if (bare) {
    // Where his feet would stand: driving legs reach back behind the hips,
    // one ahead of the other.
    const hl = leftOf(B.q[1]);
    return {
      hip: SIDES.map((L) => B.p[L.leg.a].slice()), yaw,
      at: SIDES.map((L) => {
        const o = B.p[L.leg.a], trail = (0.08 + 0.25 * tilt) * k + (L.sg === hs ? -0.12 : 0.1);
        const a = [o[0] + out[0] * trail + leftT[0] * 0.08 * L.sg * k, o[1] + out[1] * trail + leftT[1] * 0.08 * L.sg * k];
        if (!m.stays) return a;
        const g = L.i ? 0.5 : -0.3;
        return [lerp(a[0], o[0] - Math.cos(axis) * g + hl[0] * 0.12 * L.sg, ease(W.f)), lerp(a[1], o[1] - Math.sin(axis) * g + hl[1] * 0.12 * L.sg, ease(W.f))];
      }),
    };
  }

  // Legs.
  const off = dive ? 0.5 + 0.5 * sat(age / 0.2) : drag ? sat((C.s - 0.15) / 0.75) * 0.85 + 0.15 * sat(C.f) : sat((W.f - 0.05) / 0.7);
  const free = m.stays ? ease(W.f) * 0.25 : ease(off);
  for (const L of SIDES) {
    const st = stepped(P, C, m, L.i);
    const o = B.p[L.leg.a];
    const foot = footOf(st, o, k);
    if (m.stays) { leg(B, L, foot, C.tw[L.i], st.yaw, 0.3 + 0.15 * heel(st), free, 0.6); continue; }
    const inner = L.sg === sideC;
    const bendK = inner ? 0.55 : 0.15 + 0.2 * ((m.phase * 7) % 1);
    const lying = lyingFoot(o, B.q[1], L.sg, k, lerp(0.97, 0.7, bendK), inner ? 0.14 : 0.16, 0.05 + 0.25 * bendK, inner ? 0.4 : 0.85);
    const air = dive ? (1 - ease((W.f - 0.4) / 0.6)) * 0.35 : drag ? (1 - ease((C.f - 0.2) / 0.8)) * 0.14 : 0.08 * bump(W.f);
    lying[2] += air * (L.i ? 1 : 0.6) * k;
    const at = dive ? mix(foot, lying, ease(off)) : off > 0 ? liftOff(foot, lying, off, 0.14 * k) : foot;
    leg(B, L, at, C.tw[L.i], st.yaw, 0.3 + 0.2 * heel(st), free, 0.6);
  }

  // Arms round the carrier.
  const ch = B.q[4], cf = fwdOf(ch);
  const grab = ease((age + 0.03) / (lead ? (kind === "hit" ? 0.18 : 0.14) : 0.18));
  const loosen = ease(((dive ? C.g : W.g) - 0.05) / 0.45);
  const mid0 = spine(K, Math.max(gripH, -0.1));
  // The side of the carrier he is on, steadied by where he came from and,
  // once down, by the sky.
  const rel = sub(B.p[4], mid0);
  const mid = square(add(add(rel, mul(out, 0.35 * (1 - 0.6 * e))), [0, 0, 0.45 * e]), kup, mul(cf, -1));
  const across = norm(cross(mid, kup)); // to his left as he faces the carrier
  const give = dive ? ease((C.f - 0.2) / 0.8) : ease((W.f - 0.35) / 0.65);
  for (const L of SIDES) {
    const sh = B.p[L.arm.a];
    const hh = gripH + (L.sg === hs ? 0.05 : -0.05) - 0.08;
    let c = spine(K, hh);
    const thigh = sat((-hh - 0.02) * 5);
    if (thigh > 0) {
      const T = SIDES[m.thigh];
      c = mix(c, mix(K.p[T.leg.a], K.p[T.leg.b], sat(-hh * 2.2)), thigh);
    }
    const sd = mul(across, m.wrapSign * L.sg);
    const rad = lerp(gc.half + 0.04, 0.15, thigh) * K.k;
    // From reaching in at his sides to locked behind him.
    const round = lerp(0.6, 2.3, grab) - 0.8 * loosen - 0.7 * give;
    const dirH = add(mul(mid, Math.cos(round)), mul(sd, Math.sin(round)));
    let at = madd(c, dirH, rad);
    // Out of reach, the hand stays on the near side.
    const near = madd(c, norm(add(mid, mul(sd, 0.6))), rad);
    const far = sat((len(sub(c, sh)) - 0.62 * k) / 0.4);
    if (far > 0) at = mix(at, near, far);
    const inner = L.sg === sideC;
    const slack = add(sh, mul(axes(ch, L.sg * 0.3, inner ? 0.05 : -0.2, 0.32), k));
    const slackAt = atZ(slack, Math.max(0.09 * k, Math.min(slack[2], 0.3 * k)));
    at = mix(at, slackAt, inner ? 0.25 * give + 0.2 * loosen : 0.45 * give + 0.45 * loosen);
    if (m.stays) at = mix(at, add(sh, mul(axes(ch, L.sg * 0.1, -0.45, 0.25), k)), ease(W.g / 0.4));
    const tang = add(mul(mid, -Math.sin(round)), mul(sd, Math.cos(round)));
    arm(B, L, { at, f: tang, n: mul(dirH, -1), track: C.arms, curl: lerp(0.3, 0.65, grab) });
  }
  B.socket = null;
  return done(B);
}

// Moves a tackler's trunk off another's where the two overlap.
const CA = [], CB = [];
function core(P, out) {
  const S = SHAPES[P.build];
  for (let i = 0; i < 5; i++) {
    const c = S[i], o = out[i] || (out[i] = { a: null, b: null, r: 0 });
    o.a = P.at(c.bone, c.a); o.b = P.at(c.bone, c.b); o.r = c.r * P.k * 0.9;
  }
  return out;
}
function separate(B, f, K, out, e) {
  core(K, CB);
  for (let it = 0; it < 4; it++) {
    core(B, CA);
    let px = 0, py = 0, pz = 0, most = 0;
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
      const o = overlapNow(CA[i], CB[j]);
      if (o.depth <= 0) continue;
      const n = o.l > 1e-4 ? mul(sub(o.p, o.q), 1 / o.l) : out;
      // Apart along the ground while up; over the top once down.
      const d = norm([n[0] + out[0] * 0.4, n[1] + out[1] * 0.4, (Math.max(0, n[2]) * 0.6 + 0.15) * e], Z);
      px += d[0] * o.depth; py += d[1] * o.depth; pz += d[2] * o.depth;
      most = Math.max(most, o.depth);
    }
    if (most < 1e-3) break;
    f.pos = add(f.pos, mul(norm([px, py, pz]), Math.min(most, 0.12) * 0.7));
    moveTrunk(B, f);
  }
}

// Settles what depends on the finished layout, so that no choice flips
// part way through.
export function prepare(P) {
  P.cycle = Math.max(P.S.stride, (2 * P.speed) / Math.max(1.2, 2.8 - P.S.churn));
  const ox = P.spot[0] / P.scale + Math.cos(P.F) * P.rest, oy = P.spot[1] / P.scale + Math.sin(P.F) * P.rest;
  for (const m of P.men) {
    if (!m.i) continue;
    const r = restOf(P, m), face = m.bearing + Math.PI, lt = flatDir(face + Math.PI / 2);
    const d = (r[0] - ox) * lt[0] + (r[1] - oy) * lt[1];
    m.hs = Math.abs(d) > 0.08 ? Math.sign(d) : P.side;
    m.swing = m.lead ? wrap(P.travel + Math.PI - m.lie * 0.55 - m.bearing) : 0;
    const held = m.bearing + (m.lead ? P.turn * 0.35 * P.S.turn + (P.kind === "drag" ? 0.6 * m.swing : 0) : 0);
    m.arc = wrap(Math.atan2(r[1] - oy, r[0] - ox) - held);
    const toC = Math.atan2(oy + Math.sin(P.F) * 0.3 - r[1], ox + Math.cos(P.F) * 0.3 - r[0]);
    m.sideC = Math.sign(wrap(toC - m.axis)) || -m.lie;
    m.turnBy = wrap(m.axis - held - Math.PI);
    // The carrier's thigh nearer him.
    m.thigh = Math.sin(wrap(m.bearing - P.head)) >= 0 ? 0 : 1;
    m.wrapSign = 1;
  }
  return P;
}

// ---- Corrections laid out once over the expected path and smoothed, so
// that keeping bodies apart and limbs out of the turf never jumps.
const RATE = 15;
function blur(v, n, dim, passes, wide) {
  let a = Float32Array.from(v), b = new Float32Array(v.length);
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < n; i++) for (let d = 0; d < dim; d++) {
      let s = 0, w = 0;
      for (let j = -wide; j <= wide; j++) {
        const q = clamp(i + j, 0, n - 1), g = wide + 1 - Math.abs(j);
        s += a[q * dim + d] * g; w += g;
      }
      b[i * dim + d] = s / w;
    }
    [a, b] = [b, a];
  }
  return a;
}
// Spreads each peak over its neighbours before blurring.
function spread(v, n, dim, wide) {
  const o = new Float32Array(v.length);
  const size = (i) => { let s = 0; for (let d = 0; d < dim; d++) s += v[i * dim + d] ** 2; return s; };
  for (let i = 0; i < n; i++) {
    let best = i, bs = size(i);
    for (let j = Math.max(0, i - wide); j <= Math.min(n - 1, i + wide); j++) { const s = size(j); if (s > bs) { bs = s; best = j; } }
    for (let d = 0; d < dim; d++) o[i * dim + d] = v[best * dim + d];
  }
  return o;
}
function sample(v, n, dim, u, out) {
  const x = clamp(u * RATE, 0, n - 1), i = Math.min(n - 2, Math.floor(x)), w = x - i;
  for (let d = 0; d < dim; d++) out[d] = lerp(v[i * dim + d], v[(i + 1) * dim + d], w);
  return out;
}

// The same along a curve, for what moves fast.
function curve(v, n, dim, u, out) {
  const x = clamp(u * RATE, 0, n - 1), i = Math.min(n - 2, Math.floor(x)), w = x - i, w2 = w * w;
  const a = Math.max(0, i - 1) * dim, b = i * dim, c = b + dim, e = Math.min(n - 1, i + 2) * dim;
  for (let d = 0; d < dim; d++) {
    const p0 = v[a + d], p1 = v[b + d], p2 = v[c + d], p3 = v[e + d];
    out[d] = p1 + 0.5 * w * (p2 - p0 + w * (2 * p0 - 5 * p1 + 4 * p2 - p3) + w2 * (3 * (p1 - p2) + p3 - p0));
  }
  return out;
}

function layOut(P, bodies, had) {
  // Long enough for the latest man who could still join, so that one more
  // joining changes nothing for the others.
  const n = Math.max(4, Math.ceil((P.total + 1.1 + P.settle + 0.3) * RATE) + 1);
  const ax = P.at[0] / P.scale, ay = P.at[1] / P.scale, bx = P.spot[0] / P.scale, by = P.spot[1] / P.scale;
  const when = (i) => {
    const t = P.t0 + i / RATE, u = sat((t - P.t0) / P.total), e = 1 - (1 - u) * (1 - u);
    const C = clock(P, t, lerp(ax, bx, e), lerp(ay, by, e));
    C.pile = 0;
    return C;
  };
  const K = bodies[0], clocks = Array.from({ length: n }, (_, i) => when(i));
  const fix = P.men.map((m, j) => (had && had[j]) || { off: new Float32Array(n * 3), tw: new Float32Array(n * 4), arms: new Float32Array(n * 12) });
  const first = had ? had.length : 0;
  const zero = [0, 0, 0, 0], off = [0, 0, 0];
  // Bodies apart, each from those before him.
  if (first < P.men.length) for (let j = Math.max(1, first); j < P.men.length; j++) {
    const m = P.men[j], v = fix[j].off, i0 = clamp(Math.ceil((m.from - P.t0 - 1 / RATE) * RATE), 0, n - 1);
    for (let i = i0; i < n; i++) {
      const C = clocks[i];
      trunk(K, carrierTrunk(P, C));
      const others = [];
      for (let q = 1; q < j; q++) {
        if (C.t < P.men[q].from - 1 / RATE) continue;
        C.off = sample(fix[q].off, n, 3, C.age, off);
        tacklerPose(P, C, P.men[q], bodies[q], K, null, true);
        others.push(bodies[q]);
      }
      v.set(tacklerPose(P, C, m, bodies[j], K, others), i * 3);
    }
    for (let i = 0; i < i0; i++) v.copyWithin(i * 3, i0 * 3, i0 * 3 + 3);
    // Lying, he is never held up in the air.
    for (let i = 0; i < n; i++) v[i * 3 + 2] = Math.min(v[i * 3 + 2], 0.16);
    fix[j].off = blur(spread(v, n, 3, 2), n, 3, 2, 2);
  }
  // Footsteps.
  for (let j = first; j < P.men.length; j++) {
    const m = P.men[j], F = fix[j], until = j ? tacklerOff(P, m) : carrierOff(P), dt = 1 / 30;
    const track = [], cnt = Math.max(3, Math.ceil((until + (m.stays ? 0.5 : 0.2)) / dt) + 1);
    for (let i = 0; i < cnt; i++) {
      const t = m.from + i * dt, E = pathAt(P, t), C = clock(P, t, E[0], E[1]);
      C.pile = 0;
      const f = carrierTrunk(P, C);
      trunk(K, f);
      if (!j) track.push(carrierStance(P, K, f));
      else { C.off = sample(F.off, n, 3, C.age, off); track.push(tacklerPose(P, C, m, bodies[j], K, null, "stance")); }
    }
    const moving = sat(P.speed / 3.5);
    F.steps = laySteps(track, dt, {
      until, rest: !!m.stays, k: m.k, reach: (j ? 0.97 : 0.98) * m.k, phase: j ? m.phase : P.phase,
      stride: (j ? 2.6 : P.kind === "drag" ? 3.2 : 2.8) * m.k, churn: Math.max(0.9, P.S.churn),
      lift: lerp(0.09, !j && P.kind === "drag" ? 0.24 : 0.16, moving),
    });
  }
  // Knees and elbows clear of the turf, and the arms' paths.
  for (let j = first; j < P.men.length; j++) {
    const m = P.men[j], F = fix[j], was = [0, 0, 0, 0], seen = [];
    let i0 = -1, i1 = n;
    for (let i = 0; i < n; i++) {
      const C = clocks[i];
      if (C.t < m.from - 1e-4) continue;
      // Past his own settling there is nothing more to lay out.
      if (C.t > Math.max(P.t1, m.from + 0.65) + P.settle + 0.3 + 0.2) { i1 = i; break; }
      if (i0 < 0) i0 = i;
      C.tw = zero; C.arms = null; C.steps = fix[0].steps;
      const list = [], f = carrierTrunk(P, C);
      trunk(K, f);
      if (j) { carrierLimbs(P, C, K, f); C.steps = F.steps; }
      noteLimbs(list);
      if (!j) carrierLimbs(P, C, K, f);
      else { C.off = sample(F.off, n, 3, C.age, off); tacklerPose(P, C, m, bodies[j], K, null); }
      noteLimbs(null);
      for (const N of list) {
        if (N.slot === 2 || (j && N.slot === 3)) { seen.push([i, N]); continue; }
        const w = was[N.slot];
        let a = clearTwist(N, w);
        if (a === 0) a = w * 0.5;
        a = clamp(a, -2.2, 2.2);
        was[N.slot] = a;
        F.tw[i * 4 + N.slot] = a;
      }
    }
    for (let i = i1; i < n; i++) F.tw.copyWithin(i * 4, (i1 - 1) * 4, i1 * 4);
    const one = new Float32Array(n);
    for (let d = 0; d < (j ? 2 : 4); d++) {
      for (let i = 0; i < n; i++) one[i] = F.tw[i * 4 + d];
      const s = blur(spread(one, n, 1, 2), n, 1, 2, 2);
      for (let i = 0; i < n; i++) F.tw[i * 4 + d] = s[i];
    }
    for (let a = 0; a < (j ? 2 : 1); a++) {
      const run = seen.filter(([, N]) => N.slot === 2 + a);
      armTrack(run.map(([, N]) => N)).forEach((T, q) => {
        const o = run[q][0] * 12 + a * 6;
        F.arms.set(T.d, o); F.arms.set(T.b, o + 3);
      });
    }
    for (let i = 0; i < i0; i++) F.arms.copyWithin(i * 12, i0 * 12, i0 * 12 + 12);
    for (let i = i1; i < n; i++) F.arms.copyWithin(i * 12, (i1 - 1) * 12, i1 * 12);
    F.arms = blur(F.arms, n, 12, 2, 1);
  }
  return { n, fix };
}

// `had`: the poser of the same plan with fewer men in it.
export function createPoser(P, had = null) {
  prepare(P);
  const bodies = P.men.map((m) => new Pose(m.build));
  const { n, fix } = layOut(P, bodies, had && had.fix);
  const tw = [0, 0, 0, 0], off = [0, 0, 0], arms = new Float32Array(12);
  // cx, cy: the carrier's place in unscaled yards.
  function pose(t, cx, cy) {
    const C = clock(P, Math.min(t, P.end), cx, cy);
    const K = bodies[0], f = carrierTrunk(P, C);
    trunk(K, f);
    C.tw = sample(fix[0].tw, n, 4, C.age, tw); C.steps = fix[0].steps;
    C.arms = curve(fix[0].arms, n, 12, C.age, arms);
    carrierLimbs(P, C, K, f);
    done(K);
    for (let i = 1; i < P.men.length; i++) {
      if (C.t < P.men[i].from - 1e-4) continue;
      C.tw = sample(fix[i].tw, n, 4, C.age, tw); C.steps = fix[i].steps;
      C.arms = curve(fix[i].arms, n, 12, C.age, arms);
      C.off = sample(fix[i].off, n, 3, C.age, off);
      tacklerPose(P, C, P.men[i], bodies[i], K, null);
    }
    return bodies;
  }
  pose.fix = fix;
  return pose;
}
