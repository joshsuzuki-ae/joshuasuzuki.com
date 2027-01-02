// Lays a collision's reaction over a finished pose. Feet on the turf stay
// where they are; a foot moves off its spot only while it is in the air.
import { clamp, lerp, wrap, smooth, spring, qexp, qaxis, qnlerp } from "../../locomotion/math.js";
import { forwardBone, forwardLegs, rotateGlobal, solveLeg } from "../../locomotion/rig.js";
import { fkOf, P, Q, toWorldTo, toLocalTo, handQ, setArm } from "../../skeleton.js";
import { ARM, hipYaw, chestYaw, poleOf, stash, layArm } from "../catch/body.js";

const R = new Float64Array(4);
const feet = new Float64Array(6), clear = new Float64Array(2), fq = [new Float64Array(4), new Float64Array(4)];
const kept = new Float32Array(24), legs = new Float32Array(12);
const W3 = [0, 0, 0];
// What each reaching arm remembers from frame to frame.
export const createReach = () => ({ dt: 0, drive: 0, bend: { b: [null, null], dt: 0 }, a: [0, 1].map(() => ({ w: 0, rel: 0, out: 0, y: 0, on: false, off: false, push: false, who: null, s: { x: 0, v: 0 }, r: { x: 0, v: 0 } })) });
export function resetReach(M) { M.drive = 0; for (const a of M.a) { a.w = a.s.x = a.s.v = 0; a.on = a.off = false; a.who = null; } M.bend.b[0] = M.bend.b[1] = null; }

function turn(rig, pose, fk, b) {
  rotateGlobal(pose, fk, b, R);
  if (b === 1) for (let k = 0; k < 4; k++) fk.gq[4 + k] = pose.q[4 + k];
  else forwardBone(rig, pose.q, fk, b);
}
const yawBy = (rig, pose, fk, b, a) => { if (Math.abs(a) > 1e-5) { qaxis(R, 0, 0, 1, 0, a); turn(rig, pose, fk, b); } };
const tip = (rig, pose, fk, b, x, z) => { if (Math.abs(x) + Math.abs(z) > 1e-6) { qexp(R, 0, z, 0, -x); turn(rig, pose, fk, b); } };
const about = (rig, pose, fk, b, x, y, z, a) => { if (Math.abs(a) > 1e-5) { qaxis(R, 0, x, y, z, a); turn(rig, pose, fk, b); } };

const SHARE = [0, 0.3, 0.3, 0.25, 0.15];
const GAIN = 1 / (0.3 + 0.3 * 0.85 + 0.25 * 0.73 + 0.15 * 0.62);

// ---- Feet.
const createFoot = () => ({ x: 0, y: 0, lift: 0, u: -1, fx: 0, fy: 0, tx: 0, ty: 0, dur: 0.2, wait: 0, air: 0 });
export const createFeet = () => ({ f: [createFoot(), createFoot()], busy: false, low: 0 });
export function resetFeet(S) {
  for (const o of S.f) { o.x = o.y = o.lift = o.wait = 0; o.u = -1; }
  S.busy = false; S.low = 0;
}

// How far the foot of the pose beneath is off the turf, 0..1.
function airOf(rig, g, i) {
  const L = rig.legs[i], up = Math.min(g[L.ft * 3 + 1] - L.ankleH, g[L.ba * 3 + 1] - L.ballH);
  return smooth(0.035, 0.09, up / L.reach);
}

// Moves each foot's offset (world, body yards) toward what is asked.
// `may`: he may take a step of his own.
export function stepFeet(S, m, A, w, dt, may) {
  const rig = m.sk.rig, g = m.fk.gp, sp = m.intent.speed;
  const size = A.step * w;
  S.busy = false;
  for (let i = 0; i < 2; i++) {
    const o = S.f[i], other = S.f[1 - i];
    const k = i === A.foot ? size : size * 0.35;
    const gx = A.cx * k, gy = A.cy * k;
    o.air = airOf(rig, g, i);
    if (o.u >= 0) {
      o.u = Math.min(1, o.u + dt / o.dur);
      const e = smooth(0.1, 0.9, o.u);
      o.x = lerp(o.fx, o.tx, e); o.y = lerp(o.fy, o.ty, e);
      o.lift = Math.sin(o.u * Math.PI) * 0.09;
      if (o.u >= 1) { o.u = -1; o.lift = 0; o.wait = 0; }
    } else {
      const dx = gx - o.x, dy = gy - o.y, d = Math.hypot(dx, dy);
      if (o.air > 0 && d > 1e-5) {
        const go = Math.min(d, 1.1 * dt * o.air);
        o.x += (dx / d) * go; o.y += (dy / d) * go;
        o.wait = 0;
      } else if (d > 1e-5) {
        o.wait += dt;
        const out = Math.hypot(gx, gy) > Math.hypot(o.x, o.y);
        // A runner waits for his next swing; a man standing steps now.
        const patience = sp > 2.5 ? 0.45 : out ? 0.02 : 0.12;
        if (other.u < 0 && o.wait > patience && (may || !out)) {
          if (out && d < 0.05) o.wait = 0;
          else {
            o.u = 0; o.fx = o.x; o.fy = o.y;
            o.tx = out ? gx : 0; o.ty = out ? gy : 0;
            o.dur = clamp(0.18 + d * 0.5, 0.2, 0.3);
          }
        }
      }
    }
    if (o.u >= 0 || Math.abs(o.x) + Math.abs(o.y) > 1e-5) S.busy = true;
  }
}

// ---- Body.
// `w` scales the whole; `tied` 0..1 holds hands and feet where a block has them.
export function layBody(m, A, S, w, tied, free, target, mem) {
  const sk = m.sk, rig = sk.rig, pose = m.pose, fk = m.fk, g = fk.gp, gq = fk.gq, q = pose.q, f = m.frame;
  const c = Math.cos(f.face), s = Math.sin(f.face), tall = rig.world[4], leg = rig.legs[0].reach;
  const rx = (x, y) => -x * s + y * c, rz = (x, y) => x * c + y * s;
  const loose = 1 - tied;

  for (let i = 0; i < 2; i++) {
    const L = rig.legs[i], o = S.f[i];
    feet[i * 3] = g[L.ft * 3] + rx(o.x, o.y);
    feet[i * 3 + 1] = g[L.ft * 3 + 1] + o.lift * leg;
    feet[i * 3 + 2] = g[L.ft * 3 + 2] + rz(o.x, o.y);
    clear[i] = Math.max(0, Math.min(g[L.ft * 3 + 1] - L.ankleH, g[L.ba * 3 + 1] - L.ballH) - 0.04 * leg);
    for (let k = 0; k < 4; k++) fq[i][k] = gq[L.ft * 4 + k];
  }
  let pins = null;
  if (tied > 1e-3) pins = [0, 1].map((i) => ({ at: P(fk, sk.sides[i].hand), q: Q(fk, sk.sides[i].hand), pole: poleOf(sk, fk, i) }));

  // Lean, kept within what a trunk does.
  let lx = rx(A.lx, A.ly) * w, lz = rz(A.lx, A.ly) * w;
  const tx = g[15] - g[3], ty = g[16] - g[4], tz = g[17] - g[5], hl = Math.hypot(tx, tz), ang = Math.atan2(hl, ty), sc = hl > 1e-6 ? ang / hl : 0;
  const hx0 = tx * sc, hz0 = tz * sc;
  let l = Math.hypot(lx, lz);
  const most = lerp(0.75, 0.3 + 0.12 * mem.drive, tied);
  if (l > most) { lx *= most / l; lz *= most / l; }
  const tot = Math.hypot(hx0 + lx, hz0 + lz), lim = Math.max(1.05, ang);
  if (tot > lim) { const k = lim / tot; lx = (hx0 + lx) * k - hx0; lz = (hz0 + lz) * k - hz0; }

  // Pelvis.
  let px = rx(A.dx, A.dy) * w, pz = rz(A.dx, A.dy) * w;
  l = Math.hypot(px, pz);
  if (l > 0.14) { px *= 0.14 / l; pz *= 0.14 / l; }
  const held = 0.6 + 0.35 * mem.drive, sink = clamp(A.sink * w, 0, 0.2) * tall * lerp(1, held, tied);
  const hips = clamp(A.hips * w, -0.5, 0.5) * loose;
  pose.p[0] += px; pose.p[1] -= sink; pose.p[2] += pz;
  yawBy(rig, pose, fk, 1, hips);

  const tw = clamp(A.twist * w, -0.8, 0.8) * lerp(1, held, tied);
  const gx = lx * GAIN, gz = lz * GAIN;
  tip(rig, pose, fk, 1, gx * SHARE[1], gz * SHARE[1]);
  for (let b = 2; b <= 4; b++) {
    forwardBone(rig, q, fk, b);
    tip(rig, pose, fk, b, gx * SHARE[b], gz * SHARE[b]);
    yawBy(rig, pose, fk, b, tw / 3);
  }
  // Head.
  const nx = rx(A.hx, A.hy) * w - lx * 0.45, nz = rz(A.hx, A.hy) * w - lz * 0.45;
  const look = clamp(A.look * w - tw * 0.35, -0.8, 0.8);
  forwardBone(rig, q, fk, 5); tip(rig, pose, fk, 5, nx * 0.4, nz * 0.4); yawBy(rig, pose, fk, 5, look * 0.4);
  forwardBone(rig, q, fk, 6); tip(rig, pose, fk, 6, nx * 0.6, nz * 0.6); yawBy(rig, pose, fk, 6, look * 0.6);
  forwardLegs(rig, pose, fk);

  // Keep planted feet within reach.
  let lower = 0;
  for (let i = 0; i < 2; i++) {
    const L = rig.legs[i], j = i * 3;
    const ground = 1 - smooth(0.02, 0.15, (feet[j + 1] - L.ankleH) / leg);
    if (ground <= 0) continue;
    const d = Math.hypot(feet[j] - g[L.th * 3], feet[j + 2] - g[L.th * 3 + 2]), r = L.reach * 0.985;
    const over = g[L.th * 3 + 1] - feet[j + 1] - Math.sqrt(Math.max(0, r * r - d * d));
    if (over > 0) lower = Math.max(lower, over * ground);
  }
  lower = Math.min(lower, 0.12 * leg) * smooth(0, 0.08, Math.hypot(px, pz) + Math.abs(hips) * 0.2 + Math.hypot(S.f[0].x, S.f[0].y) + Math.hypot(S.f[1].x, S.f[1].y));
  lower = S.low = mem.dt >= 1 ? lower : S.low + (lower - S.low) * (1 - Math.exp(-mem.dt / 0.04));
  if (lower > 0) { pose.p[1] -= lower; forwardLegs(rig, pose, fk); }
  const moved = Math.hypot(px, pz) + sink + lower + Math.abs(hips) * 0.2 + Math.hypot(lx, lz) * 0.3 + Math.hypot(S.f[0].x, S.f[0].y, S.f[1].x, S.f[1].y);
  for (let i = 0; i < 2; i++) {
    const L = rig.legs[i];
    // A foot in the air goes part of the way with the hips, and keeps
    // most of its clearance so that it never drags.
    const up = feet[i * 3 + 1] - L.ankleH, go = 0.6 * smooth(0.05, 0.25, up / leg);
    const down = (sink + lower) * go, room = 0.4 * clear[i];
    feet[i * 3] += px * go; feet[i * 3 + 1] -= down > 0 ? (down * room) / (down + room) : 0; feet[i * 3 + 2] += pz * go;
    if (moved < 0.02) {
      for (let k = 0; k < 12; k++) legs[k] = q[L.th * 4 + k];
      solveLeg(rig, pose, fk, L, feet[i * 3], feet[i * 3 + 1], feet[i * 3 + 2], hips * 0.7, fq[i]);
      for (let k = 0; k < 3; k++) qnlerp(q, L.th * 4 + k * 4, legs, k * 4, q, L.th * 4 + k * 4, moved / 0.02);
    } else solveLeg(rig, pose, fk, L, feet[i * 3], feet[i * 3 + 1], feet[i * 3 + 2], hips * 0.7, fq[i]);
    if (S.f[i].u >= 0) pose.c[i] *= 1 - Math.sin(S.f[i].u * Math.PI);
  }
  fkOf(sk, pose, fk);

  // Shoulders.
  const cy = chestYaw(fk), fx = Math.sin(cy), fz = Math.cos(cy), sx = fz, sz = -fx;
  const dip = clamp(A.dip * w, -0.4, 0.4), shrug = clamp(A.shrug * w, 0, 0.3) * loose;
  for (let i = 0; i < 2; i++) {
    const sg = i ? -1 : 1, mine = free[i] * loose;
    // +dip drops the left shoulder and lifts the right a little.
    const d = dip * sg, up = (d > 0 ? -d : -d * 0.4) + shrug * mine;
    about(rig, pose, fk, ARM[i][0], fx, 0, fz, sg * up);
  }
  fkOf(sk, pose, fk);

  if (pins) for (let i = 0; i < 2; i++) {
    const H = pins[i];
    stash(pose, i, kept);
    setArm(sk, pose, fk, i, H.at, H.pole, { hand: H.q, soft: 0.004 });
    const L = ARM[i];
    for (let j = 1; j < 6; j++) {
      if (j === 4) { for (let k = 0; k < 4; k++) q[L[j] * 4 + k] = kept[j * 4 + k]; continue; }
      if (tied < 1) qnlerp(q, L[j] * 4, kept, j * 4, q, L[j] * 4, tied);
    }
  }

  // Arms.
  const bal = clamp(A.bal * w, 0, 1);
  for (let i = 0; i < 2; i++) {
    const mine = free[i] * loose, sg = i ? -1 : 1, up = ARM[i][1], lo = ARM[i][2];
    const reach = aim(m, i, target, clamp(A.reach[i] * w, 0, 1) * mine, A.brace, cy, mem, A.who);
    if (mine <= 1e-3 && reach <= 1e-3) continue;
    const b = bal * mine * (1 - reach), t = clamp(A.tuck[i] * w, 0, 1) * mine;
    if (b > 1e-3) {
      // Out to the side and a little forward, elbow opening.
      about(rig, pose, fk, up, fx, 0, fz, sg * 0.65 * b);
      about(rig, pose, fk, up, sx, 0, sz, -0.3 * b * (i ? 0.7 : 1.2));
      forwardBone(rig, q, fk, lo);
      about(rig, pose, fk, lo, sx, 0, sz, 0.3 * b);
    }
    if (t > 1e-3) {
      // Drawn in across the ribs.
      about(rig, pose, fk, up, fx, 0, fz, -sg * 0.2 * t);
      about(rig, pose, fk, up, sx, 0, sz, -0.3 * t);
      forwardBone(rig, q, fk, lo);
      about(rig, pose, fk, lo, sx, 0, sz, -0.5 * t);
    }
    if (b > 1e-3 || t > 1e-3) for (const k of ARM[i]) forwardBone(rig, q, fk, k);
    if (reach > 1e-3) { mem.bend.dt = mem.dt; reachFor(m, i, reach, cy, mem.a[i], mem.bend); }
  }
  fkOf(sk, pose, fk);
}

// Follows where arm i would meet the other man. Returns how far it reaches.
function aim(m, i, o, w, brace, cy, mem, who) {
  const a = mem.a[i], dt = mem.dt, snap = dt >= 1;
  if (who != null && who !== a.who) { a.who = who; a.off = false; a.push = brace === 2; }
  let goal = 0;
  if (o && w > 1e-3 && !a.off) {
    const sk = m.sk, fk = m.fk, S = sk.sides[i], L = S.arm.lu + S.arm.ll, sh = P(fk, S.arm.a), og = o.fk.gp;
    W3[0] = (og[24] + og[54]) / 2; W3[1] = (og[25] + og[55]) / 2 - 0.08 * o.sk.torso; W3[2] = (og[26] + og[56]) / 2;
    // A back pushes off the middle of the other man's trunk.
    if (a.push) for (let j = 0; j < 3; j++) W3[j] = lerp(og[3 + j], W3[j], 0.55);
    toWorldTo(W3, o.frame, W3); toLocalTo(W3, m.frame, W3);
    const k = o.frame.k / m.frame.k;
    const dx = W3[0] - sh[0], dz = W3[2] - sh[2], d = Math.hypot(dx, dz);
    // Only where an arm goes without crossing the chest.
    const rel = wrap(Math.atan2(dx, dz) - cy) * S.sg, gap = d - 0.2 * k;
    const can = a.push ? smooth(-1.5, -0.9, rel) * (1 - smooth(1.9, 2.5, rel)) * (1 - smooth(L * 1.6, L * 2.4, gap))
      : smooth(-0.8, -0.3, rel) * (1 - smooth(1.2, 1.9, rel)) * (1 - smooth(L * 1.1, L * 1.8, gap));
    // Once he is out of reach the hand comes home for good.
    if (a.on && !snap && can < 0.35) a.off = true;
    else if (a.on || can > 0.5) goal = w * can;
    const r = a.push ? clamp(rel, -0.6, 1.6) : clamp(rel, -0.35, 1.3), out = clamp(gap - S.palmLen * 0.6, L * 0.6, L * (a.push ? 0.95 : 0.9));
    const y = clamp(W3[1] - sh[1], -0.4 * L, 0.1 * L) - (brace ? 0.05 : 0.08) * L;
    if (goal > 1e-3) {
      if (!a.on || snap) { a.rel = a.r.x = r; a.r.v = 0; a.out = out; a.y = y; a.on = true; }
      else {
        const e = 1 - Math.exp(-dt / 0.1);
        a.rel = spring(a.r, a.r.x + clamp(r - a.r.x, -0.35, 0.35), 0.06, dt); a.out += (out - a.out) * e; a.y += (y - a.y) * e;
      }
    }
  }
  if (snap) { a.s.x = goal; a.s.v = 0; a.w = goal; }
  else a.w = clamp(spring(a.s, goal, goal > a.s.x ? (a.push ? 0.03 : 0.045) : 0.07, dt), 0, 1);
  if (a.w <= 4e-3 && goal <= 1e-3) { a.w = a.s.x = a.s.v = 0; a.on = false; mem.bend.b[i] = null; }
  return a.w;
}

// A hand onto the near side of another man's trunk.
function reachFor(m, i, w, cy, a, bend) {
  const sk = m.sk, fk = m.fk, pose = m.pose, S = sk.sides[i], L = S.arm.lu + S.arm.ll, sh = P(fk, S.arm.a);
  const yaw = cy + a.rel * S.sg, dx = Math.sin(yaw), dz = Math.cos(yaw), side = 0.06 * L * S.sg;
  const wrist = [sh[0] + dx * a.out + dz * side, sh[1] + a.y, sh[2] + dz * a.out - dx * side];
  const q = handQ(S, [dx * 0.6, 0.8, dz * 0.6], [dx, -0.4, dz]);
  // The elbow goes out to the side of the reach and down.
  const pole = [dz * S.sg * 0.7, -1, -dx * S.sg * 0.7];
  layArm(sk, pose, fk, i, wrist, q, pole, 0.05, w, null, bend);
}

export const headingOf = (m) => m.frame.face + hipYaw(m.fk);
