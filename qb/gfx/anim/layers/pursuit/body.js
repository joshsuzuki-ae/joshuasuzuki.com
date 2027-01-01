// Lays a pursuer's posture over locomotion's pose: the drive and bank of
// the chase, the low, wide, short-stepped breakdown in front of the
// carrier, the reach from the side or behind, and the lean into the hit.
// Rig space: +Y up, +Z forward, +X left.
import { clamp, lerp, smooth, wrap, damp, qrot, qexp, qnlerp, qfromto } from "../../locomotion/math.js";
import { forward, forwardBones, forwardBone, rotateGlobal, solveLeg } from "../../locomotion/rig.js";
import { q4, v3, qframe, qmul as qm, qaxis as qa, setG, limb, solved, vnorm, vset, vmix, vperp, qmix, getG } from "../react/kin.js";

const R = new Float64Array(4), V = new Float64Array(3), W = new Float64Array(3), X = new Float64Array(3);
const feet = new Float64Array(6), fq = [new Float64Array(4), new Float64Array(4)], knees = new Float64Array(6);
const keep = new Float32Array(24), bend = new Float64Array(4), L0 = new Float64Array(2), L1 = new Float64Array(2);
const AX = v3(), TG = v3(), CR = v3(), OUT = v3();
const HQ = q4(), H0 = q4(), E0 = v3(), N0 = v3(), PQ = q4(), ID = q4(), D = v3(), N = v3(), POLE = v3(), T = v3();
const ARM = [[8, 9, 10, 11, 16], [18, 19, 20, 21, 26]];
const SPINE = [0.4, 0.35, 0.25];

const sizes = new WeakMap();
export function sizeOf(sk) {
  let z = sizes.get(sk);
  if (z) return z;
  const S = sk.sides[0], w = sk.rig.world;
  // What a turn spread over the three spine joints gives the line from
  // hips to shoulders.
  const y0 = w[37], y1 = w[25], span = Math.max(0.2, y1 - y0);
  let gain = 0;
  for (let b = 2; b <= 4; b++) gain += (SPINE[b - 2] * (y1 - w[b * 3 + 1])) / span;
  z = { arm: S.arm.lu + S.arm.ll, leg: S.leg.reach, tall: w[4], girth: Math.max(0, sk.chest.half - 0.9 * sk.shoulder[0]), front: sk.chest.front, torso: span, gain: clamp(gain, 0.4, 1) };
  sizes.set(sk, z);
  return z;
}

// Per-player memory the shaping needs. x, y: how far each foot stands out,
// in world yards over scale.
export const createFeet = () => ({ x: new Float64Array(2), y: new Float64Array(2), any: false, sw: new Float64Array(2), fresh: true, off: 0, hipOff: 0, aim: 0,
  hx: 0, hz: 0, had: 0, step: -1, who: 0, sx: 0, sy: 0, lead: 0, rest: 0, back: 0, go: 0, aw: new Float64Array(2), el: new Float64Array(6), way: new Float64Array(2) });
export function resetFeet(F) {
  F.x.fill(0); F.y.fill(0); F.sw.fill(0); F.any = false; F.fresh = true; F.off = F.hipOff = F.aim = F.hx = F.hz = F.had = 0;
  F.step = -1; F.who = 0; F.lead = 0; F.rest = 0; F.back = 0; F.go = 0;
  F.aw.fill(0); F.el.fill(0); F.way.fill(0);
}

// Turns unit `a` toward unit `b` about unit axis `n`, both square to it,
// by `k` of the way. `way` keeps the side it set out on. Fills `o`.
function round(o, a, b, n, k, way, most = 9) {
  const cx = a[1] * b[2] - a[2] * b[1], cy = a[2] * b[0] - a[0] * b[2], cz = a[0] * b[1] - a[1] * b[0];
  let ang = Math.atan2(cx * n[0] + cy * n[1] + cz * n[2], a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
  if (way && ang * way < 0 && Math.abs(ang) > 2.2) ang += way * 2 * Math.PI;
  const t = clamp(ang * k, -most, most), c = Math.cos(t), s = Math.sin(t);
  CR[0] = n[1] * a[2] - n[2] * a[1]; CR[1] = n[2] * a[0] - n[0] * a[2]; CR[2] = n[0] * a[1] - n[1] * a[0];
  vset(o, a[0] * c + CR[0] * s, a[1] * c + CR[1] * s, a[2] * c + CR[2] * s);
  return ang;
}
const lenOf = (v) => Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);

function turn(rig, pose, fk, b, x, y, z) {
  qexp(R, 0, x, y, z);
  rotateGlobal(pose, fk, b, R);
  if (b === 1) { for (let k = 0; k < 4; k++) fk.gq[4 + k] = pose.q[4 + k]; } else forwardBone(rig, pose.q, fk, b);
}
const follow = (was, goal, dt, jump) => (jump ? goal : was + clamp((goal - was) * damp(0.04, dt), -6 * dt, 6 * dt));
export const yawOf = (g, a, b) => -Math.atan2(g[a * 3 + 2] - g[b * 3 + 2], g[a * 3] - g[b * 3]);

// The lean of the line from mid-hips to mid-shoulders, as radians toward
// +X and +Z.
export function leanOf(g, o) {
  const x = (g[24] + g[54] - g[36] - g[66]) / 2, y = (g[25] + g[55] - g[37] - g[67]) / 2, z = (g[26] + g[56] - g[38] - g[68]) / 2;
  const h = Math.sqrt(x * x + z * z), k = h > 1e-6 ? Math.atan2(h, y) / h : 0;
  o[0] = x * k; o[1] = z * k;
  return o;
}
function trunk(rig, q, fk) {
  forwardBones(rig, q, fk, 2, 5);
  forwardBones(rig, q, fk, 7, 9); forwardBones(rig, q, fk, 17, 19);
  forwardBone(rig, q, fk, 12); forwardBone(rig, q, fk, 22);
}

// o: { drive, urge, gather, reach, hit, close, lunge, look, still, chop
// wrap, tall, room (0..1), closing (rig yards a second), bank, push (-1..1), side (+1 left arm leads), to (rig yaw of the
// carrier), gap (rig yards), rush, lean (radians at the hit), low (hips at
// the hit), beat, e: what a contact edit adds over this pose }.
export function shape(m, o, F, dt, snap, pose = m.run, fk = m.runFk) {
  const sk = m.sk, rig = sk.rig, g = fk.gp, gq = fk.gq, q = pose.q, z = sizeOf(sk), e = o.e;
  const { drive, urge, gather, reach, hit, close, rush, lunge } = o, near = Math.max(gather, reach, hit);
  const hip = yawOf(g, 12, 22), chest = yawOf(g, 8, 18);
  const jump = snap || F.fresh;
  F.fresh = false;

  // Eased and rate-limited, so a carrier passing behind never whips him round.
  const rawOff = wrap(o.to - chest), rawHip = wrap(o.to - hip);
  const behind = 1 - smooth(1.7, 2.8, Math.abs(rawOff));
  const off = (F.off = follow(F.off, clamp(rawOff, -1.6, 1.6) * behind, dt, jump));
  const hipOff = (F.hipOff = follow(F.hipOff, clamp(rawHip, -1.4, 1.4) * behind, dt, jump));

  // Head to one side of the carrier as he hits: the shoulder on the
  // carrier's side goes in.
  const slip = o.side * hit * (1 - smooth(0.3, 0.9, Math.abs(hipOff))) * (1 - 0.6 * lunge);
  const twist = clamp(clamp(hipOff * 0.9, -0.8, 0.8) - wrap(chest - hip), -0.85, 0.85) * Math.max(gather, 0.6 * reach, hit) + clamp(hipOff * 0.2, -0.2, 0.2) * drive * (1 - near);
  const myTwist = clamp(twist - e.twist * Math.min(1, near * 1.5) - 0.22 * slip, -1, 1);

  // ---- lean
  const hx = Math.sin(hip), hz = Math.cos(hip);
  leanOf(g, L0);
  // Eased, so that a jolt in the gait is not answered with another.
  const k = jump ? 1 : damp(lerp(0.06, 0.04, o.calm), dt);
  F.hx += (L0[0] - F.hx) * k; F.hz += (L0[1] - F.hz) * k;
  const had = F.hx * hx + F.hz * hz;
  // The chase: taller when he is only trailing, harder when he can make
  // the play.
  let want = had + drive * (lerp(-0.16, 0.24, urge) + 0.1 * o.push);
  if (want > had) want = Math.min(want, Math.max(had, 0.68));
  else want = Math.max(want, Math.min(had, 0.12));
  // Turned to face him and still waiting, he stays tall for the drop.
  const tall = o.tall * (1 - near);
  want = lerp(want, Math.min(want, 0.3), tall);
  want = lerp(want, clamp(had, 0.5, 0.58), gather);
  want = lerp(want, clamp(Math.max(had, 0.42 + 0.15 * close + 0.15 * lunge), 0, 0.85), reach);
  want = lerp(want, Math.max(o.lean, Math.min(had, o.lean + 0.1)), hit);
  // Lean toward the carrier once near him, along the run before that.
  const aim = hip + clamp(hipOff, -1.2, 1.2) * near * lerp(0.85, 0.6, o.calm);
  const ax = Math.sin(aim), az = Math.cos(aim);
  // Keep the gait's own sideways lean on the way; near the hit the whole
  // lean points at the carrier.
  const sideX = F.hx - hx * had, sideZ = F.hz - hz * had, own = 1 - 0.8 * near;
  // Taking an angle, he banks into the curve.
  const bank = 0.17 * o.bank * drive;
  let tx = ax * want + sideX * own + hz * bank, tz = az * want + sideZ * own - hx * bank;
  const comp = Math.min(1, near * 1.5);
  tx -= e.x * comp; tz -= e.z * comp;
  let dx = tx - F.hx, dz = tz - F.hz;
  const dl = Math.sqrt(dx * dx + dz * dz), most = 0.95;
  if (dl > most) { dx *= most / dl; dz *= most / dl; }

  // ---- hips
  const now = (F.had = jump ? pose.p[1] : F.had + (pose.p[1] - F.had) * damp(0.05, dt));
  let low = now - z.leg * drive * (0.08 * urge * urge + 0.02 * Math.abs(o.bank));
  low = lerp(low, Math.min(low - 0.05 * z.leg, z.tall * 0.8), gather);
  low = lerp(low, Math.min(low - 0.05 * z.leg, z.tall * (0.8 - 0.05 * lunge)), reach);
  low = lerp(low, Math.min(low, z.tall * o.low), hit);
  low = Math.max(low, Math.min(now, z.tall * 0.64));
  const sink = clamp(now - low - e.sink * comp, 0, 0.26 * z.leg) - clamp(z.tall * 0.9 - now, 0, 0.08 * z.leg) * tall;
  // Leaning in close, the hips stay back so the pads arrive first and the
  // helmet stays out of the carrier's chest.
  const over = z.torso * Math.sin(want) + z.front * (1.8 + 0.5 * o.calm) - o.gap;
  // The last step drives the hips forward into him, off the trailing leg.
  // Only as far as there is room, counting the ground still to close.
  const go = (F.go = follow(F.go, hit * (1 - o.calm) * (1 - 0.6 * lunge) * (1 - 0.5 * reach), dt, jump));
  const thrust = go * lerp(0.08, 0.2, o.still) * z.leg * o.room;
  const spare = Math.min(0, over + 0.8 * z.front + 0.12 * o.closing);
  const back = (F.back = follow(F.back, clamp(over > 0 ? over : Math.max(spare, -thrust), -thrust, (0.25 + 0.07 * o.calm) * z.leg) * near, dt, jump));
  const shift = (0.05 * o.bank * drive + 0.06 * slip * (1 - 0.5 * o.calm)) * z.leg;

  for (let i = 0; i < 2; i++) {
    const L = rig.legs[i];
    for (let c = 0; c < 3; c++) { feet[i * 3 + c] = g[L.ft * 3 + c]; knees[i * 3 + c] = g[L.ca * 3 + c]; }
    for (let c = 0; c < 4; c++) fq[i][c] = gq[L.ft * 4 + c];
  }

  // ---- feet
  const f = m.frame, c = Math.cos(f.face), s = Math.sin(f.face);
  const sx0 = feet[0] - feet[3], sz0 = feet[2] - feet[5];
  const apart = sx0 * hz - sz0 * hx, ahead = sx0 * hx + sz0 * hz;
  // Feet can only move out while off the turf, so they start early.
  const spread = smooth(0.05, 0.6, gather);
  const base = z.leg * Math.max(0.62 * spread * (1 - 0.3 * hit), 0.4 * hit * (1 - lunge), 0.3 * reach) * (1 - 0.7 * o.calm);
  const wide = clamp((base - apart) / 2, 0, 0.24 * z.leg) * smooth(0, 0.3 * z.leg, base);
  if (base < 0.01) F.lead = 0; else if (!F.lead) F.lead = ahead >= 0 ? 1 : -1;
  // A man standing sets one foot ahead of the other to drive off.
  const stag = clamp((z.leg * Math.max(0.8 * hit, 0.35 * gather) - ahead * F.lead) / 2, 0, 0.34 * z.leg) * o.still * F.lead * (1 - o.calm);
  const first = F.lead > 0 ? 0 : 1;
  if (F.step >= 0) {
    F.step += dt / (go > 0.3 ? 0.15 : 0.2);
    if (F.step >= 1) { F.step = -1; F.who ^= 1; F.rest = 0.03; }
  } else F.rest -= dt;
  F.any = false;
  for (let i = 0; i < 2; i++) {
    const L = rig.legs[i], sg = i ? -1 : 1, up = g[L.ba * 3 + 1] - L.ballH;
    // Driving in from a stand, the lead foot takes the whole step.
    const st = stag * (i === first ? 1 + 0.6 * go : 1 - 0.6 * go);
    const ox = (hz * wide + hx * st) * sg, oz = (-hx * wide + hz * st) * sg;
    const wx = oz * c - ox * s, wy = oz * s + ox * c;
    const air = snap ? 1 : (1 - clamp(pose.c[i] * 2, 0, 1)) * smooth(0.015, 0.08, up);
    const gx = wx - F.x[i], gy = wy - F.y[i], far = Math.sqrt(gx * gx + gy * gy);
    // Planted and well off where it should be, or chopping in place: it
    // steps there.
    // Driving in, the lead foot goes first and the other stays planted.
    const drives = go > 0.25;
    if (F.step < 0 && !snap && dt > 0 && air < 0.2 && (F.rest <= 0 || drives) && o.still > 0.3 && o.calm < 0.05 && (!drives || i === first) && (far > 0.07 * z.leg || (o.chop > 0.4 && i === F.who))) {
      F.step = 0; F.who = i; F.sx = F.x[i]; F.sy = F.y[i];
    }
    if (F.step >= 0 && F.who === i && !snap) {
      const u = smooth(0, 1, F.step);
      F.x[i] = lerp(F.sx, wx, u); F.y[i] = lerp(F.sy, wy, u);
      feet[i * 3 + 1] += Math.sin(Math.PI * F.step) * 0.08 * z.leg;
      F.any = true;
    } else if (air > 0) {
      let kk = snap ? 1 : damp(0.025, dt) * air;
      if (!snap && far * kk > 2.5 * dt) kk = (2.5 * dt) / far;
      F.x[i] += gx * kk; F.y[i] += gy * kk;
    } else if ((base < 0.01 && near < 0.01) || o.calm > 0.5) {
      const kk = damp(0.5, dt);
      F.x[i] -= F.x[i] * kk; F.y[i] -= F.y[i] * kk;
    }
    const ex = F.x[i], ey = F.y[i];
    if (ex * ex + ey * ey > 1e-6 || base > 0.01) {
      F.any = true;
      feet[i * 3] += -ex * s + ey * c; feet[i * 3 + 2] += ex * c + ey * s;
    } else F.x[i] = F.y[i] = 0;
    // Short steps stay near the turf.
    const lift = g[L.ft * 3 + 1] - L.ankleH;
    feet[i * 3 + 1] -= Math.max(sink * 0.8 * smooth(0.25, 0.55, lift), Math.max(0, lift - 0.07) * 0.4 * o.chop);
  }

  // ---- trunk
  pose.p[0] += -ax * back + hz * shift; pose.p[1] -= sink; pose.p[2] += -az * back - hx * shift;
  g[3] = pose.p[0]; g[4] = pose.p[1]; g[5] = pose.p[2];
  // The axis that tips the top toward (dx, dz) is (dz, 0, -dx).
  const P0 = 0.35 + 0.2 * Math.max(hit, reach * lunge);
  turn(rig, pose, fk, 1, dz * P0, 0, -dx * P0);
  const gx0 = (dz * (1 - P0)) / z.gain, gz0 = (-dx * (1 - P0)) / z.gain;
  for (let b = 2; b <= 4; b++) {
    forwardBone(rig, q, fk, b);
    const w = SPINE[b - 2];
    turn(rig, pose, fk, b, gx0 * w, myTwist / 3, gz0 * w);
  }
  let bx = dz * P0 + gx0, bz = -dx * P0 + gz0;
  if (dl > 0.03) {
    // One more pass takes up what the estimate missed.
    trunk(rig, q, fk); leanOf(g, L1);
    const fix = smooth(0.03, 0.15, dl);
    const rx = clamp(L0[0] + dx - L1[0], -0.3, 0.3) * fix, rz = clamp(L0[1] + dz - L1[1], -0.3, 0.3) * fix;
    const cx = rz / z.gain, cz = -rx / z.gain;
    for (let b = 2; b <= 4; b++) { forwardBone(rig, q, fk, b); const w = SPINE[b - 2]; turn(rig, pose, fk, b, cx * w, 0, cz * w); }
    bx += cx; bz += cz;
  }
  // Eyes stay up and on the carrier; the chin tucks a little for the hit.
  const look = clamp(off - twist, -1.0, 1.0) * o.look * (1 - 0.6 * rush) * (1 - 0.5 * hit);
  const up = -(0.75 - 0.2 * hit);
  forwardBone(rig, q, fk, 5); turn(rig, pose, fk, 5, bx * up * 0.4, look * 0.4, bz * up * 0.4);
  forwardBone(rig, q, fk, 6); turn(rig, pose, fk, 6, bx * up * 0.6, look * 0.6, bz * up * 0.6);
  forwardBones(rig, q, fk, 7, 28);

  // Legs back onto their feet, knees pushed out in the breakdown.
  const out = Math.max(0.7 * gather * (1 - 0.6 * hit), 0.3 * hit);
  for (let i = 0; i < 2; i++) {
    const L = rig.legs[i], sg = i ? -1 : 1, j = i * 3;
    if (out > 0.01) {
      bend[0] = knees[j] + hz * sg * 0.4 + hx * 0.4; bend[1] = knees[j + 1]; bend[2] = knees[j + 2] - hx * sg * 0.4 + hz * 0.4;
      bend[3] = 0.5 * out;
      solveLeg(rig, pose, fk, L, feet[j], feet[j + 1], feet[j + 2], 0, fq[i], bend);
    } else solveLeg(rig, pose, fk, L, feet[j], feet[j + 1], feet[j + 2], 0, fq[i]);
  }

  // ---- arms
  const turned = yawOf(g, 8, 18);
  const aimAt = (F.aim = follow(F.aim, clamp(wrap(o.to - turned - e.twist * near) * o.side, -0.25, 1.35), dt, jump || reach < 0.01));
  const face = turned + e.twist * near;
  const fx = Math.sin(face), fz = Math.cos(face), sx = fz, sz = -fx;
  const A = z.arm;
  const both = Math.max(gather, hit * (1 - 0.6 * reach * (1 - smooth(0.6, 1, close))));
  // The second arm joins only once the carrier is in reach.
  const joins = smooth(0.7, 0.95, close);
  const pump = drive * (1 - near) * (1 - smooth(0, 0.4, rush)) * o.arms;
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], sg = S.sg, a = S.arm.a, b = S.arm.b, h = S.hand;
    const leads = sg === o.side;
    const one = leads ? Math.max(reach, hit) : Math.max(reach * 0.85 * joins, both);
    // An arm takes a fifth of a second to come out of its swing.
    const goal = clamp(Math.max(both, one), 0, 1), was = F.aw[i];
    const w = (F.aw[i] = jump ? goal : was + clamp(goal - was, -7 * dt, 5.5 * dt));

    // The swing grows with the effort.
    if (pump > 0.01) {
      qrot(V, 0, gq, 16, 0, 1, 0); qrot(W, 0, gq, 16, 0, 0, 1);
      const ux = g[b * 3] - g[a * 3], uy = g[b * 3 + 1] - g[a * 3 + 1], uz = g[b * 3 + 2] - g[a * 3 + 2];
      const sw = Math.atan2(ux * W[0] + uy * W[1] + uz * W[2], -(ux * V[0] + uy * V[1] + uz * V[2]));
      const el = (F.sw[i] = snap ? sw : F.sw[i] + clamp((sw - F.sw[i]) * damp(0.03, dt), -12 * dt, 12 * dt));
      const gain = lerp(-0.5, 0.6, urge);
      const more = clamp(el < 0 ? el * gain : el * gain * 0.7, -0.45, 0.4) * pump, wideA = (0.03 + 0.07 * urge) * pump * sg;
      qrot(X, 0, gq, 16, 1, 0, 0);
      turn(rig, pose, fk, a, -X[0] * more + W[0] * wideA, -X[1] * more + W[1] * wideA, -X[2] * more + W[2] * wideA);
      forwardBones(rig, q, fk, b, h + 2);
    }
    if (w < 0.005) { F.way[i] = 0; F.el[i * 3] = F.el[i * 3 + 1] = F.el[i * 3 + 2] = 0; continue; }
    if (w > goal + 0.01) F.any = true;

    const shx = g[a * 3], shy = g[a * 3 + 1], shz = g[a * 3 + 2];
    const r1 = leads ? reach : reach * joins, share = (gather + 0.02) / (gather + r1 + 0.02);
    // Breakdown: elbows bent and tucked, hands low in front of the ribs.
    // Only for the wrap do they shoot forward and open round him.
    const jit = 0.03 * Math.sin(o.beat + i * 2.1);
    const shut = o.wrap;
    const gOut = lerp(0.06, 0.22, shut) * A + z.girth, gDown = (lerp(0.56, 0.36, shut) + jit * (1 - shut)) * A, gFwd = lerp(0.24, 0.68, shut) * A;
    let gx = sx * sg * gOut + fx * gFwd, gy = -gDown, gz = sz * sg * gOut + fz * gFwd;
    const mixR = 1 - share;
    if (mixR > 0.001) {
      // Reach: laid out at the carrier's waist, never across the chest.
      const rel = leads ? aimAt * sg : Math.min(aimAt, 0.5) * o.side + sg * 0.25;
      const ry = face + rel, len = 0.97 * A, drop = 0.32;
      const rx = Math.sin(ry) * len * 0.95, rz = Math.cos(ry) * len * 0.95;
      gx += (rx - gx) * mixR; gy += (-drop * len - gy) * mixR; gz += (rz - gz) * mixR;
    }
    const B = ARM[i];
    for (let j = 0; j < 5; j++) for (let k = 0; k < 4; k++) keep[j * 4 + k] = q[B[j] * 4 + k];
    // Elbows down and a little out.
    const po = 0.3 + 0.12 * share * shut, pb = 0.45 + 0.2 * share * (1 - shut);
    vnorm(vset(POLE, sx * sg * po - fx * pb, -0.9, sz * sg * po - fz * pb));
    // The hand travels there round the outside. Turning the joints over
    // would flip when the arm swings through half a turn.
    vset(OUT, sx * sg, 0, sz * sg);
    if (w < 0.999) {
      const ox = g[h * 3] - shx, oy = g[h * 3 + 1] - shy, oz = g[h * 3 + 2] - shz;
      getG(H0, fk, h);
      const bow = 0.07 * A * 4 * w * (1 - w), bx = sx * sg * bow + fx * 0.5 * bow, bz = sz * sg * bow + fz * 0.5 * bow;
      const r0 = Math.sqrt(ox * ox + oy * oy + oz * oz), r1 = Math.sqrt(gx * gx + gy * gy + gz * gz);
      gx = ox + (gx - ox) * w + bx; gy = oy + (gy - oy) * w - 0.5 * bow; gz = oz + (gz - oz) * w + bz;
      // Never in past the shoulder.
      const r = Math.sqrt(gx * gx + gy * gy + gz * gz), least = Math.min(r0, r1) * 0.85;
      if (r < least && r > 1e-4) { gx *= least / r; gy *= least / r; gz *= least / r; }
    }
    vnorm(vset(AX, gx, gy, gz));
    vperp(vset(N0, OUT[0], -0.3, OUT[2]), AX);
    vperp(vset(TG, POLE[0], POLE[1], POLE[2]), AX);
    // Reaching down the way the elbow points, it turns out.
    const slack = 1 - smooth(0.15, 0.5, lenOf(TG));
    vnorm(vset(TG, TG[0] + N0[0] * slack, TG[1] + N0[1] * slack, TG[2] + N0[2] * slack), 0, -1, 0);
    if (w < 0.999) {
      // The elbow swings round the arm, by the outside when it has far to go.
      vperp(vset(E0, g[b * 3] - shx, g[b * 3 + 1] - shy, g[b * 3 + 2] - shz), AX);
      const soft = 0.1 * A;
      vnorm(vset(E0, E0[0] + (N0[0] - fx * 0.5) * soft, E0[1] + (N0[1] - 0.7) * soft, E0[2] + (N0[2] - fz * 0.5) * soft), TG[0], TG[1], TG[2]);
      vnorm(vperp(E0, AX), TG[0], TG[1], TG[2]);
      const ang = round(POLE, E0, TG, AX, 0, 0);
      if (!F.way[i] && Math.abs(ang) > 1.8) {
        round(POLE, E0, TG, AX, 0.5, 0);
        F.way[i] = (POLE[0] * OUT[0] + POLE[2] * OUT[2] >= 0 ? 1 : -1) * Math.sign(ang);
      } else if (Math.abs(ang) < 1) F.way[i] = 0;
      round(POLE, E0, TG, AX, smooth(0, 0.8, w), F.way[i]);
    } else { F.way[i] = 0; vset(POLE, TG[0], TG[1], TG[2]); }
    const j3 = i * 3;
    vperp(vset(E0, F.el[j3], F.el[j3 + 1], F.el[j3 + 2]), AX);
    if (!jump && lenOf(E0) > 0.3) round(POLE, vnorm(E0), vset(TG, POLE[0], POLE[1], POLE[2]), AX, 1, 0, 16 * dt);
    F.el[j3] = POLE[0]; F.el[j3 + 1] = POLE[1]; F.el[j3 + 2] = POLE[2];
    limb(sk, pose, fk, S.arm, shx + gx, shy + gy, shz + gz, POLE, 0.03 * w, 0.3 * A * (0.6 + 0.4 * w));
    // Fingers on along the forearm and a little up; palms to the carrier.
    const fa = solved.dir;
    vnorm(vset(D, fa[0], fa[1] + 0.3 * share, fa[2]));
    const inn = 0.75 - 0.2 * share;
    vnorm(vset(N, -sx * sg * inn + fx * (0.3 + 0.6 * share), -0.5 * (1 - share) - 0.1, -sz * sg * inn + fz * (0.3 + 0.6 * share)), 0, -1, 0);
    qm(HQ, qframe(HQ, D[0], D[1], D[2], N[0], N[1], N[2]), S.invHand);
    if (w < 0.999) qmix(HQ, H0, HQ, smooth(0, 0.8, w));
    setG(sk, pose, fk, h, HQ);
    qa(PQ, S.curl[0], S.curl[1], S.curl[2], 0.25 + 0.3 * close);
    qnlerp(q, S.fingers * 4, keep, 12, PQ, 0, w);
    // The pad follows the upper arm part of the way.
    const U = S.arm.U;
    qrot(T, 0, q, a * 4, U[0], U[1], U[2]);
    qfromto(R, 0, U[0], U[1], U[2], T[0], T[1], T[2]);
    qnlerp(q, S.pad * 4, ID, 0, R, 0, 0.45);
    // What the solve alone changes comes in gently.
    if (w < 0.4) {
      const k = smooth(0, 0.4, w);
      for (let j = 0; j < 5; j++) qnlerp(q, B[j] * 4, keep, j * 4, q, B[j] * 4, k);
    }
  }
  forward(rig, pose, fk);
}
