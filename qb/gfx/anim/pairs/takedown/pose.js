// The bodies in a tackle at any moment of it. A pure function of the plan,
// the clock and where the simulation has the men, so a replay or a scrub
// lands on the same picture.
import { Pose, SIDES, upOf, fwdOf, leftOf } from "../rig.js";
import { GIRTH, SHAPES, overlapNow } from "../body.js";
import { moveTrunk } from "../poser.js";
import { add, sub, mul, madd, mix, norm, cross, dot, len, clamp, sat, lerp, ramp, wrap, slerp, reject } from "../math.js";
import { leaned, bent, axes, flatDir, trunk, spine, square, leg, arm, noteLimbs, clearTwist, holdBall, done, stride, TUCK, CRADLE } from "./figure.js";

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
  return { t, age, s, f, g, e: topple(f), gone, cx, cy };
}

// Gait phase: carried by the ground covered, churning on the spot besides.
const gait = (P, C, phase, rate = 1) => phase + (C.gone / P.S.stride) * rate + Math.min(C.age, P.drive + P.drop) * P.S.churn * rate;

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
  const twistAmp = kind === "sack" ? 0.12 + 0.5 * P.long : kind === "gang" ? 0.3 : kind === "wrap" ? 0.22 : 0.08;
  const wiggle = Math.sin(C.age * (kind === "sack" ? 10 : 8.5) + P.u[3] * 6) * twistAmp * fight;
  if (kind === "sack") yaw += wiggle * 0.6;
  const settle = ease(C.g / P.settle);
  yaw += P.roll * settle * (Math.abs(P.relF) > 2.6 ? 0.6 : 1);

  // Lean while up: into his run, knocked along the push, and giving way.
  const jolt = S.jolt * (0.6 + 0.8 * P.hard) * (C.age < 0.1 ? ease((C.age + 0.04) / 0.14) : Math.exp(-(C.age - 0.1) * 4));
  const run = lerp(S.cLean[0], S.cLean[1], ease(C.s)) * D * (kind === "drag" ? 1 : 0.5 + 0.5 * sat(P.speed / 3));
  const give = (kind === "hit" ? 0.35 : kind === "drag" ? 0.08 : 0.14) * ease(C.s) * sat(P.drive / 0.2);
  const sway = S.sway * Math.sin(C.age * 7 + P.u[4] * 6) * fight;
  const fx = Math.cos(P.F), fy = Math.sin(P.F), pk = jolt + 0.05 * on;
  let lx = Math.cos(yaw) * run + Math.cos(P.push) * pk + fx * give - fy * sway;
  let ly = Math.sin(yaw) * run + Math.sin(P.push) * pk + fy * give + fx * sway;
  const lie = 1.5 - 0.08 * (1 - settle);
  lx = lerp(lx, fx * lie, C.e); ly = lerp(ly, fy * lie, C.e);
  const tilt = Math.hypot(lx, ly), toward = tilt > 1e-5 ? Math.atan2(ly, lx) : P.F;

  // Height.
  let up = S.hip - 0.03 * on + 0.015 * Math.cos(ph * 2 * TAU) * fight;
  if (kind === "drag") up -= 0.16 * C.s * C.s;
  else if (kind === "gang") up -= 0.04 * ease(C.s);
  else if (kind === "hit") up += 0.03 * bump(C.age / 0.3);
  else up -= 0.05 * ease(C.s);
  const low = lerp(0.19, 0.23, 1 - Math.abs(Math.cos(P.relF))) + (m.build === "lineman" ? 0.05 : 0);
  // Going forward the knees give first; going back the hips sit down.
  const sink = lerp(sat(C.f) ** 1.4, 1 - (1 - C.f) ** 1.6, 0.3 + 0.45 * P.prone);
  const bounce = 0.02 * bump(C.g / 0.24) * (kind === "hit" ? 1.6 : 1);
  const z = (lerp(up, low, lerp(sink, C.e, 0.45)) + bounce) * k;

  // Over the ground.
  const shift = P.rest * ease(C.f), rock = 0.03 * sw * fight;
  const x = C.cx + fx * shift - Math.sin(yaw) * rock, y = C.cy + fy * shift + Math.cos(yaw) * rock;

  // The chest carries more of the lean than the hips while he is up.
  const hip = leaned(yaw, toward, tilt * lerp(0.6, 1, C.e));
  let curl = lerp(0.1, 0.06, C.e) + (kind === "gang" ? 0.1 : 0) + (kind === "sack" ? 0.12 : 0);
  if (kind === "hit") curl += 0.3 * bump(C.age / P.total);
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

function carrierLimbs(P, C, B, f) {
  const S = P.S, k = B.k, kind = P.kind;
  const hip = B.q[1], chest = B.q[4];
  const moving = sat(P.speed / 3.5);
  let A = lerp(0.12, kind === "drag" ? 0.46 : kind === "gang" ? 0.2 : 0.32, moving);
  if (kind === "drag") A *= 1 - 0.35 * C.s;
  const lift = lerp(0.07, kind === "drag" ? 0.24 : 0.15, moving);
  const tv = flatDir(P.travel), lt = flatDir(f.yaw + Math.PI / 2), fv = flatDir(P.F);
  const hl = leftOf(hip), back = 1 - P.prone;
  for (const L of SIDES) {
    const st = stride(f.ph + L.i * 0.5, 0.55, A, lift);
    const o = B.p[L.leg.a];
    let foot = [f.pos[0] + lt[0] * 0.17 * L.sg * k + tv[0] * st[0], f.pos[1] + lt[1] * 0.17 * L.sg * k + tv[1] * st[0], 0.105 * k + st[1]];
    // A hard hit takes his feet off the ground.
    if (kind === "hit") {
      const off = bump(C.age / (P.drive + P.drop * 0.7));
      foot = [foot[0] - fv[0] * 0.2 * ease(C.s), foot[1] - fv[1] * 0.2 * ease(C.s), foot[2] + 0.12 * off * (L.i ? 1 : 0.6)];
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
    const w = ease((C.f + 0.1 * first * ease(C.f * 4) - 0.1) / 0.75);
    let at = mix(foot, lying, w);
    if (first > 0) {
      const under = [o[0] - fv[0] * 0.65 * k, o[1] - fv[1] * 0.65 * k, 0.14 * k];
      at = mix(at, under, bump((C.f - 0.15) / 0.8) * first * 0.7);
    }
    const pitch = st[2] >= 0 ? 0.45 * ramp(st[2], 0.6, 1) : 0.45 * (1 - ramp(-st[2] - 1, 0, 0.8));
    leg(B, L, at, C.tw[L.i], f.yaw + 0.15 * L.sg, pitch * moving, w, 0.5);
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
  const cov = kind === "sack" ? 1 : S.cover * ramp(C.age, 0, 0.2) * (1 - ramp(C.f, 0.1, 0.5));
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
  arm(B, L, { at: h2, n: mix(axes(chest, -1, 0, 0), [0, 0, -1], reachW * 0.7), twist: C.tw[2], curl: lerp(0.45, 0.25, reachW) });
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
  return [ox + fx * m.along - fy * m.across, oy + fy * m.along + fx * m.across, (0.21 + (m.build === "lineman" ? 0.05 : 0) + 0.08 * m.over) * k];
}

// How far down this tackler is.
function downOf(P, C, m) {
  if (m.lead) {
    if (P.kind === "drag") { const a = P.drive > 0.05 ? 0.6 : 0; return { f: sat(C.age / P.total), e: a * ease((C.s - 0.1) / 0.9) + (1 - a) * topple(C.f), g: C.g }; }
    if (P.kind === "dive") { const T = P.total * 0.85, f = sat(C.age / T); return { f, e: topple(f), g: Math.max(0, C.age - T) }; }
    const lag = P.kind === "hit" ? 0 : 0.03, f = sat((C.t - P.fallT - lag) / P.drop);
    return { f, e: topple(f), g: Math.max(0, C.g - lag) };
  }
  const start = Math.max(P.fallT + 0.03 * m.i, m.from + 0.12), dur = clamp(P.drop, 0.4, 0.6);
  const end = Math.max(start + 0.4, Math.min(P.t1 + 0.1, start + dur));
  const f = sat((C.t - start) / (end - start));
  return { f, e: topple(f), g: Math.max(0, C.t - end) };
}

function tacklerPose(P, C, m, B, K, sim, others) {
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
  const gapC = depth + gt.chestFront * k * 0.7;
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
  const yawR = axis + sideC * rollIn;
  const chestR = bent(leaned(yawR, axis, tiltR), 0.1, 0, sideC * 0.15);
  const hipR = leaned(yawR, axis, tiltR + 0.06);

  // Between the two. He goes over with the carrier, swinging round him.
  const wpos = drag ? ease(C.s) * 0.5 + 0.5 * ease(C.f) : ease(W.f);
  const c0 = K.p[1];
  const a0 = Math.atan2(posS[1] - c0[1], posS[0] - c0[0]), r0 = Math.hypot(posS[0] - c0[0], posS[1] - c0[1]);
  const a1 = Math.atan2(posR[1] - c0[1], posR[0] - c0[0]), r1 = Math.hypot(posR[0] - c0[0], posR[1] - c0[1]);
  const arc = m.arc + wrap(a1 - a0 - m.arc);
  const aa = a0 + arc * wpos, rr = lerp(r0, r1, wpos) + 0.1 * bump(wpos) * sat(Math.abs(m.arc) - 0.6);
  let pos = [c0[0] + Math.cos(aa) * rr, c0[1] + Math.sin(aa) * rr, lerp(posS[2], posR[2], e)];
  if (dive) pos[2] += 0.08 * bump(W.f * 1.4);

  // Closing the last of the gap from where the simulation had him.
  if (sim) {
    const close = 1 - ease(age / (lead ? 0.14 : 0.22));
    if (close > 0) {
      let ox = sim[0] - pos[0], oy = sim[1] - pos[1];
      const ol = Math.hypot(ox, oy), cap = lead ? 0.8 : 1.2;
      if (ol > cap) { ox *= cap / ol; oy *= cap / ol; }
      pos = [pos[0] + ox * close * 0.7, pos[1] + oy * close * 0.7, pos[2]];
    }
  }

  const wr = drag ? e : ease(W.f * 1.05), wrot = m.stays ? wr * 0.8 : wr;
  const chest = slerp(chestS, chestR, wrot), hip = slerp(hipS, hipR, wrot);
  // Head up and to the side of the man.
  const headS = bent(leaned(yawS, face, tilt * 0.5), 0, hs * 0.15, hs * 0.5);
  const headR = bent(chestR, -0.3 * (1 - 0.5 * settle), 0, sideC * 0.5);
  const f = { pos, hip, chest, head: slerp(headS, headR, wrot), yaw: yawS + m.turnBy * wrot };
  trunk(B, f);
  if (others) {
    const p0 = f.pos;
    separate(B, f, K, out, e);
    for (const O of others) separate(B, f, O, out, e);
    return sub(f.pos, p0);
  }
  if (C.off) { f.pos = add(f.pos, C.off); trunk(B, f); }

  // Legs.
  const moving = sat(P.speed / 3.5);
  const A = lerp(0.12, 0.28, moving), tv = flatDir(P.travel);
  const off = dive ? 0.5 + 0.5 * ease(age / 0.2) : drag ? ease((C.s - 0.2) / 0.6) * 0.85 + 0.15 * ease(C.f) : ease((W.f - 0.05) / 0.7);
  const free = m.stays ? off * 0.3 : sat(off);
  const hl = leftOf(B.q[1]);
  for (const L of SIDES) {
    const st = stride(ph + L.i * 0.5, 0.55, A, lerp(0.08, 0.15, moving));
    const o = B.p[L.leg.a];
    // Driving legs reach back behind the hips, one ahead of the other.
    const trail = (0.1 + 0.3 * tilt) * k + (L.sg === hs ? -0.14 : 0.12);
    let foot = [o[0] + out[0] * trail + leftT[0] * 0.08 * L.sg * k + tv[0] * st[0], o[1] + out[1] * trail + leftT[1] * 0.08 * L.sg * k + tv[1] * st[0], 0.105 * k + st[1]];
    if (m.stays) {
      const g = L.i ? 0.55 : -0.3;
      foot = mix(foot, [o[0] - Math.cos(axis) * g + hl[0] * 0.12 * L.sg, o[1] - Math.sin(axis) * g + hl[1] * 0.12 * L.sg, 0.12 * k], ease(W.f));
    }
    const inner = L.sg === sideC;
    const bendK = inner ? 0.55 : 0.15 + 0.2 * ((m.phase * 7) % 1);
    const lying = lyingFoot(o, B.q[1], L.sg, k, lerp(0.97, 0.7, bendK), inner ? 0.14 : 0.16, 0.05 + 0.25 * bendK, inner ? 0.4 : 0.85);
    const air = dive ? (1 - ease((W.f - 0.45) / 0.55)) * 0.35 : drag ? (1 - ease((C.f - 0.2) / 0.8)) * 0.14 : 0.08 * bump(W.f);
    lying[2] += air * (L.i ? 1 : 0.6) * k;
    const at = mix(foot, lying, free);
    leg(B, L, at, C.tw[L.i], face + m.turnBy * wrot, 0.4, free, 0.6);
  }

  // Arms round the carrier.
  const ch = B.q[4], cf = fwdOf(ch);
  const grab = ease((age + 0.03) / (lead ? (kind === "hit" ? 0.18 : 0.14) : 0.18));
  const loosen = ease((W.g - 0.05) / 0.45);
  const mid0 = spine(K, Math.max(gripH, -0.1));
  // The side of the carrier he is on, steadied by where he came from and,
  // once down, by the sky.
  const rel = sub(B.p[4], mid0);
  const mid = square(add(add(rel, mul(out, 0.35 * (1 - 0.6 * e))), [0, 0, 0.45 * e]), kup, mul(cf, -1));
  const across = norm(cross(mid, kup)); // to his left as he faces the carrier
  const give = ease((W.f - 0.35) / 0.65);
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
    arm(B, L, { at, f: tang, n: mul(dirH, -1), twist: C.tw[2 + L.i], curl: lerp(0.3, 0.65, grab) });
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
      const d = norm([n[0] + out[0] * 0.4, n[1] + out[1] * 0.4, Math.max(0, n[2]) * e + 0.3 * e], Z);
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
    m.turnBy = wrap(m.axis + m.sideC * 0.5 - held - Math.PI);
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

function layOut(P, bodies) {
  const n = Math.max(4, Math.ceil((P.end - P.t0) * RATE) + 1);
  const ax = P.at[0] / P.scale, ay = P.at[1] / P.scale, bx = P.spot[0] / P.scale, by = P.spot[1] / P.scale;
  const when = (i) => {
    const t = Math.min(P.end, P.t0 + i / RATE), u = sat((t - P.t0) / P.total), e = 1 - (1 - u) * (1 - u);
    return clock(P, t, lerp(ax, bx, e), lerp(ay, by, e));
  };
  const K = bodies[0];
  const fix = P.men.map(() => ({ off: new Float32Array(n * 3), tw: new Float32Array(n * 4) }));
  // Bodies apart.
  for (let i = 0; i < n; i++) {
    const C = when(i);
    trunk(K, carrierTrunk(P, C));
    const others = [];
    for (let j = 1; j < P.men.length; j++) {
      const m = P.men[j];
      if (C.t < m.from - 1 / RATE) continue;
      const o = tacklerPose(P, C, m, bodies[j], K, null, others);
      fix[j].off.set(o, i * 3);
      others.push(bodies[j]);
    }
  }
  for (let j = 1; j < P.men.length; j++) {
    const v = fix[j].off, i0 = clamp(Math.ceil((P.men[j].from - P.t0 - 1 / RATE) * RATE), 0, n - 1);
    for (let i = 0; i < i0; i++) v.copyWithin(i * 3, i0 * 3, i0 * 3 + 3);
    fix[j].off = blur(spread(v, n, 3, 2), n, 3, 2, 2);
  }
  // Knees and elbows clear of the turf.
  const zero = [0, 0, 0, 0], off = [0, 0, 0];
  const was = P.men.map(() => [0, 0, 0, 0]);
  for (let i = 0; i < n; i++) {
    const C = when(i);
    C.tw = zero;
    for (let j = 0; j < P.men.length; j++) {
      const m = P.men[j];
      if (C.t < m.from - 1e-4) continue;
      const list = [];
      noteLimbs(list);
      if (!j) { const f = carrierTrunk(P, C); trunk(K, f); carrierLimbs(P, C, K, f); }
      else { C.off = sample(fix[j].off, n, 3, C.age, off); tacklerPose(P, C, m, bodies[j], K, null, null); }
      noteLimbs(null);
      for (const N of list) {
        const w = was[j][N.slot];
        let a = clearTwist(N, w);
        if (a === 0) a = w * 0.5;
        a = clamp(a, -2.2, 2.2);
        was[j][N.slot] = a;
        fix[j].tw[i * 4 + N.slot] = a;
      }
    }
  }
  for (const F of fix) {
    const one = new Float32Array(n);
    for (let d = 0; d < 4; d++) {
      for (let i = 0; i < n; i++) one[i] = F.tw[i * 4 + d];
      const s = blur(spread(one, n, 1, 2), n, 1, 2, 2);
      for (let i = 0; i < n; i++) F.tw[i * 4 + d] = s[i];
    }
  }
  return { n, fix };
}

export function createPoser(P) {
  prepare(P);
  const bodies = P.men.map((m) => new Pose(m.build));
  const { n, fix } = layOut(P, bodies);
  const tw = [0, 0, 0, 0], off = [0, 0, 0];
  // cx, cy: the carrier's place in unscaled yards. sim(id): [x, y] or null.
  return function pose(t, cx, cy, sim) {
    const C = clock(P, Math.min(t, P.end), cx, cy);
    const K = bodies[0], f = carrierTrunk(P, C);
    trunk(K, f);
    C.tw = sample(fix[0].tw, n, 4, C.age, tw);
    carrierLimbs(P, C, K, f);
    done(K);
    for (let i = 1; i < P.men.length; i++) {
      const m = P.men[i];
      if (C.t < m.from - 1e-4) continue;
      C.tw = sample(fix[i].tw, n, 4, C.age, tw);
      C.off = sample(fix[i].off, n, 3, C.age, off);
      tacklerPose(P, C, m, bodies[i], K, sim && C.t - m.from < 0.25 ? sim(m.id) : null, null);
    }
    return bodies;
  };
}
