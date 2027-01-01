// Lays a run blocker's carriage over a locomotion pose: hips down, pads
// forward, eyes up, feet churning, and each hand sent where it is needed.
// Feet stay where locomotion planted them unless asked to churn. Works on
// flat arrays in rig space (+X left, +Y up, +Z forward).
import { clamp, lerp, smooth, qmul, qinvmul, qrot, qnlerp, qaxis, qexp, qfromto, qbasis } from "../../locomotion/math.js";
import { PARENT, forwardBone, forwardBones, solveLeg, rotateGlobal } from "../../locomotion/rig.js";
import { bodyOf } from "../stance/body.js";

// One hand's target. `k` 0..1 carries the arm there. (x, y, z) is the
// palm from the shoulder in arm lengths, in the frame the chest faces
// (+x outward, +y up, +z ahead). `on` 0..1 takes it over to the rig-space
// point (wx, wy, wz). `grip` 0..1 turns the palm from inward to outward.
const hand = () => ({ k: 0, py: 0, pz: 0, x: 0, y: 0, z: 0.6, on: 0, wx: 0, wy: 0, wz: 0, out: 0.45, back: 0.35, grip: 1, most: 0.8, curl: 0.25 });

// What `shape` lays over a pose. `w` scales all of it.
//   add, bank        lean forward and to the left, radians
//   sink, back       hips down and back, in body units
//   gx, gz           hips moved in rig space
//   aim, look        chest and head turned left
//   chop, chopPh     feet churning in place, and where in the beat (0..2)
//   spread           feet set wider
//   step, at, turn, sway  feet carried to planted steps: weight, rig-space
//                    ankles, each foot's turn, and the weight shift
//   low              hip height to settle at while stepping, or 0
export const createShape = () => ({
  w: 0, sink: 0, back: 0, gx: 0, gz: 0, bank: 0, rock: 0, twist: 0, aim: 0, look: 0, nod: 0,
  pump: 0, wide: 0, beat: 0, add: 0, chop: 0, chopPh: 0, spread: 0, shrug: 0, step: 0, at: new Float64Array(6), turn: [0, 0], sway: 0, low: 0, hands: [hand(), hand()],
});

const R = new Float64Array(4), R2 = new Float64Array(4), G = new Float64Array(4), H = new Float64Array(4);
const v = new Float64Array(3), u3 = new Float64Array(3), w3 = new Float64Array(3);
const legs = new Float64Array(12), feet = new Float64Array(6), fq = [new Float64Array(4), new Float64Array(4)], hq = new Float64Array(4), tq = new Float64Array(4);
const ID = Float64Array.of(0, 0, 0, 1), bend = new Float64Array(4);

// The level way the chest faces, as a turn about +Y (+left).
export function chestYaw(fk) {
  qrot(v, 0, fk.gq, 16, 1, 0, 0);
  return -Math.atan2(v[2], v[0]);
}

// How far the line from hips to shoulders leans along `yaw`.
export function leanOf(sk, fk, yaw) {
  const g = fk.gp, dx = (g[24] + g[54]) / 2 - g[3], dy = (g[25] + g[55]) / 2 - g[4], dz = (g[26] + g[56]) / 2 - g[5];
  return Math.atan2(dx * Math.sin(yaw) + dz * Math.cos(yaw), dy) - bodyOf(sk).rest;
}

// How far the left foot is ahead of the right along `yaw`.
export function strideOf(fk, yaw) {
  const g = fk.gp;
  return (g[42] - g[72]) * Math.sin(yaw) + (g[44] - g[74]) * Math.cos(yaw);
}

function turn(rig, pose, fk, i, x, y, z) {
  qexp(R, 0, x, y, z);
  if (i === 1) {
    // The hips sit at pose.p, which forwardBone() would overwrite.
    qmul(pose.q, 4, R, 0, pose.q, 4);
    for (let j = 4; j < 8; j++) fk.gq[j] = pose.q[j];
    return;
  }
  forwardBone(rig, pose.q, fk, i);
  rotateGlobal(pose, fk, i, R);
  forwardBone(rig, pose.q, fk, i);
}

function norm(a, o, fx, fy, fz) {
  const l = Math.sqrt(a[o] * a[o] + a[o + 1] * a[o + 1] + a[o + 2] * a[o + 2]);
  if (l < 1e-6) { a[o] = fx; a[o + 1] = fy; a[o + 2] = fz; return 0; }
  a[o] /= l; a[o + 1] /= l; a[o + 2] /= l;
  return l;
}
function perp(a, nx, ny, nz) {
  const d = a[0] * nx + a[1] * ny + a[2] * nz;
  a[0] -= nx * d; a[1] -= ny * d; a[2] -= nz * d;
}
// Aims bone `i`'s rig-space turn in G so that its child lies along (x, y, z).
function aimAt(rig, child, x, y, z) {
  const r = rig.rest, o = child * 3;
  qrot(w3, 0, G, 0, r[o], r[o + 1], r[o + 2]); norm(w3, 0, 0, -1, 0);
  qfromto(R2, 0, w3[0], w3[1], w3[2], x, y, z);
  qmul(G, 0, R2, 0, G, 0);
}

function lay(rig, pose, fk, i, child, x, y, z, hx, hy, hz, inv, o, k) {
  const gq = fk.gq;
  if (k < 1) { qmul(G, 0, H, 0, gq, i * 4); aimAt(rig, child, x, y, z); }
  frameQ(tq, x, y, z, hx, hy, hz);
  qmul(tq, 0, tq, 0, inv, o);
  if (k < 1) qnlerp(G, 0, G, 0, tq, 0, k); else G.set(tq);
  qinvmul(pose.q, i * 4, gq, PARENT[i] * 4, G, 0);
  forwardBone(rig, pose.q, fk, i);
}

// Moves arm i's wrist toward (tx, ty, tz) by k, the elbow toward pole
// (px, py, pz), carrying over the arm as it was so that k = 0 changes nothing.
function carryArm(sk, pose, fk, i, tx, ty, tz, px, py, pz, k, inv, most) {
  const rig = sk.rig, S = sk.sides[i], L = S.arm, g = fk.gp, gq = fk.gq;
  const a = L.a * 3, b = L.b * 3, c = L.c * 3;
  const sx = g[a], sy = g[a + 1], sz = g[a + 2];
  let ox = g[c] - sx, oy = g[c + 1] - sy, oz = g[c + 2] - sz;
  const od = Math.sqrt(ox * ox + oy * oy + oz * oz) || 1e-6;
  ox /= od; oy /= od; oz /= od;
  // The way the elbow bends now, steadied by the upper arm's hinge.
  qrot(u3, 0, gq, L.a * 4, L.H[0], L.H[1], L.H[2]);
  v[0] = g[b] - sx; v[1] = g[b + 1] - sy; v[2] = g[b + 2] - sz; perp(v, ox, oy, oz);
  v[0] += (oy * u3[2] - oz * u3[1]) * 0.08; v[1] += (oz * u3[0] - ox * u3[2]) * 0.08; v[2] += (ox * u3[1] - oy * u3[0]) * 0.08;
  perp(v, ox, oy, oz); norm(v, 0, 0, 0, -1);
  const bx = v[0], by = v[1], bz = v[2];
  // Travel round the shoulder rather than through it.
  let nx = tx - sx, ny = ty - sy, nz = tz - sz;
  let nd = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1e-6;
  nx /= nd; ny /= nd; nz /= nd;
  v[0] = ox + (nx - ox) * k; v[1] = oy + (ny - oy) * k; v[2] = oz + (nz - oz) * k;
  norm(v, 0, nx, ny, nz);
  nx = v[0]; ny = v[1]; nz = v[2];
  // The elbow stays bent: a straight arm held out blends badly into contact.
  const l1 = L.lu, l2 = L.ll, max = (l1 + l2) * most;
  nd = od + (Math.min(nd, max) - od) * k;
  nd = clamp(nd, Math.min(od, 0.3 * (l1 + l2)), Math.max(od, max));
  v[0] = bx + (px - bx) * k; v[1] = by + (py - by) * k; v[2] = bz + (pz - bz) * k;
  perp(v, nx, ny, nz);
  if (norm(v, 0, 0, -1, 0) < 1e-4) { perp(v, nx, ny, nz); norm(v, 0, S.sg, 0, 0); }
  const along = (l1 * l1 - l2 * l2 + nd * nd) / (2 * nd), out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const mx = nx * along + v[0] * out, my = ny * along + v[1] * out, mz = nz * along + v[2] * out;
  const ex = nx * nd - mx, ey = ny * nd - my, ez = nz * nd - mz;
  // Swing the whole arm over, then roll it onto the new bend.
  qfromto(H, 0, ox, oy, oz, nx, ny, nz);
  qrot(u3, 0, H, 0, bx, by, bz); perp(u3, nx, ny, nz); norm(u3, 0, v[0], v[1], v[2]);
  const cr = (u3[1] * v[2] - u3[2] * v[1]) * nx + (u3[2] * v[0] - u3[0] * v[2]) * ny + (u3[0] * v[1] - u3[1] * v[0]) * nz;
  qaxis(R2, 0, nx, ny, nz, Math.atan2(cr, u3[0] * v[0] + u3[1] * v[1] + u3[2] * v[2]));
  qmul(H, 0, R2, 0, H, 0);
  // Fully carried, the bones take the twist other poses give them, so
  // that mixing with those never turns the long way round.
  const hx = v[1] * nz - v[2] * ny, hy = v[2] * nx - v[0] * nz, hz = v[0] * ny - v[1] * nx;
  const el = Math.sqrt(ex * ex + ey * ey + ez * ez) || 1;
  lay(rig, pose, fk, L.a, L.b, mx / l1, my / l1, mz / l1, hx, hy, hz, inv, 0, k);
  lay(rig, pose, fk, L.b, L.c, ex / el, ey / el, ez / el, hx, hy, hz, inv, 4, k);
  forwardBone(rig, pose.q, fk, L.c);
}

// Rotation with +Y along y and +X near x.
function frameQ(o, yx, yy, yz, xx, xy, xz) {
  v[0] = yx; v[1] = yy; v[2] = yz; norm(v, 0, 0, 1, 0);
  yx = v[0]; yy = v[1]; yz = v[2];
  v[0] = xx; v[1] = xy; v[2] = xz; perp(v, yx, yy, yz); norm(v, 0, 1, 0, 0);
  xx = v[0]; xy = v[1]; xz = v[2];
  qbasis(o, 0, xx, xy, xz, yx, yy, yz, xy * yz - xz * yy, xz * yx - xx * yz, xx * yy - xy * yx);
}

const SHARE = [0.45, 0.25, 0.18, 0.14];

export function shape(sk, pose, fk, C) {
  const rig = sk.rig, B = bodyOf(sk), g = fk.gp, gq = fk.gq, q = pose.q, w = C.w;
  if (w <= 1e-3) return;
  for (let j = 0; j < 3; j++) { feet[j] = g[42 + j]; feet[j + 3] = g[72 + j]; }
  for (let j = 0; j < 4; j++) { fq[0][j] = gq[56 + j]; fq[1][j] = gq[96 + j]; }

  const yaw = chestYaw(fk), c = Math.cos(yaw), s = Math.sin(yaw);
  // Left (lx, lz) and forward (fx, fz) of the chest on the level.
  const lx = c, lz = -s, fx = s, fz = c;
  const pitch = C.add * w, bank = C.bank * w, sink = C.sink * B.u * w, back = C.back * B.u * w;

  // Churning feet: one after the other, a short lift each.
  const step = clamp(C.step, 0, 1) * w, chop = C.chop * w * (1 - step);
  let sway = 0;
  if (step > 1e-3) {
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 3; j++) feet[i * 3 + j] += (C.at[i * 3 + j] - feet[i * 3 + j]) * step;
      const lift = clamp((C.at[i * 3 + 1] - rig.legs[i].ankleH) / (0.15 * B.u), 0, 1);
      qaxis(R, 0, 0, 1, 0, C.turn[i]); qaxis(R2, 0, 1, 0, 0, 0.2 + 0.3 * lift); qmul(G, 0, R, 0, R2, 0);
      qnlerp(fq[i], 0, fq[i], 0, G, 0, step);
    }
    sway = C.sway * step;
  }
  if (chop > 1e-3) {
    for (let i = 0; i < 2; i++) {
      let u = C.chopPh - i; u -= 2 * Math.floor(u / 2);
      if (u >= 1) continue;
      const a = Math.sin(Math.PI * u), lift = a * a * chop;
      feet[i * 3 + 1] += 0.11 * B.u * lift;
      feet[i * 3] += fx * 0.06 * B.u * lift; feet[i * 3 + 2] += fz * 0.06 * B.u * lift;
      sway += (i ? 1 : -1) * lift;
    }
  }
  const spread = C.spread * B.u * w;
  if (spread > 1e-4) {
    feet[0] += lx * spread; feet[2] += lz * spread; feet[3] -= lx * spread; feet[5] -= lz * spread;
  }

  let down = sink;
  if (step > 1e-3 && C.low > 0) down = lerp(sink, clamp(pose.p[1] - C.low, -0.15 * B.u, 0.2 * B.u), step);
  pose.p[0] += C.gx * w - fx * back + lx * sway * 0.015; pose.p[1] -= down + 0.008 * Math.abs(sway); pose.p[2] += C.gz * w - fz * back + lz * sway * 0.015;
  g[3] = pose.p[0]; g[4] = pose.p[1]; g[5] = pose.p[2];
  // About +X tips forward; about -Z tips left.
  const ax = lx * pitch - fx * bank, az = lz * pitch - fz * bank;
  turn(rig, pose, fk, 1, ax * SHARE[0], 0, az * SHARE[0]);
  const beat = C.beat, tw = (C.aim - C.twist * beat) * w, rk = (C.rock * beat + 0.04 * sway) * w;
  const rx = -fx * rk, rz = -fz * rk;
  for (let i = 1; i < 4; i++) turn(rig, pose, fk, i + 1, ax * SHARE[i] + rx / 3, tw / 3, az * SHARE[i] + rz / 3);
  // The head holds its eyes up and on his man.
  const hp = -0.8 * pitch + C.nod * w, hb = -0.6, hx = lx * hp - fx * bank * hb - rx * 0.7, hz = lz * hp - fz * bank * hb - rz * 0.7;
  const hy = (C.look + C.twist * beat * 0.8) * w;
  turn(rig, pose, fk, 5, hx * 0.4, hy * 0.4, hz * 0.4);
  turn(rig, pose, fk, 6, hx * 0.6, hy * 0.6, hz * 0.6);

  // Legs back onto the planted feet.
  const k = smooth(0, 0.15, w);
  for (let i = 0; i < 2; i++) {
    const L = rig.legs[i];
    forwardBones(rig, q, fk, L.th, L.ba + 1);
    if (k < 1) for (let j = 0; j < 12; j++) legs[j] = q[L.th * 4 + j];
    if (step > 1e-3) {
      const h = L.th * 3, sg = i ? -1 : 1;
      bend[0] = g[h] + fx + lx * 0.3 * sg; bend[1] = g[h + 1] - 0.3; bend[2] = g[h + 2] + fz + lz * 0.3 * sg; bend[3] = step;
    }
    solveLeg(rig, pose, fk, L, feet[i * 3], feet[i * 3 + 1], feet[i * 3 + 2], 0, fq[i], step > 1e-3 ? bend : null);
    if (k < 1) {
      for (let j = 0; j < 12; j += 4) qnlerp(q, L.th * 4 + j, legs, j, q, L.th * 4 + j, k);
      forwardBones(rig, q, fk, L.th, L.ba + 1);
    }
  }

  // Arms.
  const y2 = yaw + tw, c2 = Math.cos(y2), s2 = Math.sin(y2);
  const A = B.reach, clear = 0.02 + 0.06 * B.girth;
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], L = S.arm, sg = S.sg, a = L.a * 3, h = L.c * 3, H1 = C.hands[i];
    const guard = clamp(H1.k * w, 0, 1), on = clamp(H1.on, 0, 1);
    // Collarbones come forward with the hands.
    qaxis(R, 0, 0, 1, 0, -sg * (0.03 + 0.08 * guard + 0.04 * on * guard) * w); qmul(q, S.clav * 4, R, 0, q, S.clav * 4);
    if (C.shrug > 1e-3) { qaxis(R, 0, 0, 0, 1, sg * C.shrug * w); qmul(q, S.clav * 4, R, 0, q, S.clav * 4); }
    forwardBones(rig, q, fk, S.clav, L.c + 1);
    const p = i ? beat : -beat;
    const swing = -pitch * 0.35 - C.pump * p * w, out = C.wide * w * sg;
    turn(rig, pose, fk, L.a, c2 * swing + s2 * out, 0, -s2 * swing + c2 * out);
    forwardBones(rig, q, fk, L.b, L.c + 1);
    if (guard > 1e-3) {
      const ox = (H1.x + clear) * sg * A, oy = (H1.y + H1.py) * A, oz = (H1.z + H1.pz) * A, gr = H1.grip;
      // Fingers up, thumbs in, palms out; or fingers ahead, palms in.
      const dx = -0.2 * sg * gr, dy = lerp(0.1, 0.9, gr), dz = lerp(0.9, 0.45, gr);
      const nx = -lerp(1, 0.4, gr) * sg, ny = -0.25 * gr, nz = lerp(0.1, 0.9, gr);
      const dl0 = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const fxw = (dx * c2 + dz * s2) / dl0, fyw = dy / dl0, fzw = (dz * c2 - dx * s2) / dl0;
      let px = g[a] + ox * c2 + oz * s2, py = g[a + 1] + oy, pz = g[a + 2] + oz * c2 - ox * s2;
      if (on > 0) { px += (H1.wx - px) * on; py += (H1.wy - py) * on; pz += (H1.wz - pz) * on; }
      // Wrist sits a palm's length under and behind the palm.
      px -= fxw * S.palmLen; py -= fyw * S.palmLen; pz -= fzw * S.palmLen;
      const ex = H1.out * sg, ey = -1, ez = -H1.back, el = Math.sqrt(ex * ex + ey * ey + ez * ez);
      carryArm(sk, pose, fk, i, px, py, pz, (ex * c2 + ez * s2) / el, ey / el, (ez * c2 - ex * s2) / el, guard, B.sides[i].arm, H1.most);
      frameQ(tq, fxw, fyw, fzw, nx * c2 + nz * s2, ny, nz * c2 - nx * s2);
      qmul(tq, 0, tq, 0, B.sides[i].hand, 0);
      for (let j = 0; j < 4; j++) hq[j] = gq[L.c * 4 + j];
      qnlerp(hq, 0, hq, 0, tq, 0, 0.9 * guard);
      // The forearm takes part of the hand's roll.
      const b = L.b * 3;
      let dxa = g[h] - g[b], dya = g[h + 1] - g[b + 1], dza = g[h + 2] - g[b + 2];
      const dl = Math.sqrt(dxa * dxa + dya * dya + dza * dza) || 1; dxa /= dl; dya /= dl; dza /= dl;
      qrot(u3, 0, gq, L.b * 4, S.thumb[0], S.thumb[1], S.thumb[2]); perp(u3, dxa, dya, dza);
      qrot(w3, 0, hq, 0, S.fwd[0], S.fwd[1], S.fwd[2]);
      qfromto(R2, 0, w3[0], w3[1], w3[2], dxa, dya, dza); qmul(R2, 0, R2, 0, hq, 0);
      qrot(v, 0, R2, 0, S.thumb[0], S.thumb[1], S.thumb[2]); perp(v, dxa, dya, dza);
      const cr = (u3[1] * v[2] - u3[2] * v[1]) * dxa + (u3[2] * v[0] - u3[0] * v[2]) * dya + (u3[0] * v[1] - u3[1] * v[0]) * dza;
      const roll = clamp(Math.atan2(cr, u3[0] * v[0] + u3[1] * v[1] + u3[2] * v[2]), -1.6, 1.6) * 0.5 * smooth(0, 0.3, guard);
      qaxis(R, 0, dxa, dya, dza, roll); rotateGlobal(pose, fk, L.b, R); forwardBone(rig, q, fk, L.b);
      qinvmul(q, L.c * 4, gq, L.b * 4, hq, 0);
      forwardBone(rig, q, fk, L.c);
      qaxis(R, 0, S.curl[0], S.curl[1], S.curl[2], H1.curl);
      qnlerp(q, S.fingers * 4, q, S.fingers * 4, R, 0, guard);
    }
    forwardBone(rig, q, fk, S.fingers);
    qrot(v, 0, q, L.a * 4, L.U[0], L.U[1], L.U[2]);
    qfromto(R, 0, L.U[0], L.U[1], L.U[2], v[0], v[1], v[2]);
    qnlerp(R, 0, ID, 0, R, 0, 0.45);
    qnlerp(q, S.pad * 4, q, S.pad * 4, R, 0, smooth(0, 0.3, w));
    forwardBone(rig, q, fk, S.pad);
  }
  forwardBone(rig, q, fk, 27);
  if (pose.s) { qrot(g, 81, gq, 80, pose.s[0], pose.s[1], pose.s[2]); g[81] += g[60]; g[82] += g[61]; g[83] += g[62]; }
}

// Opens the whole body `by` radians to the left over feet that stay
// where they are and pivot part of the way. The shoulders lead.
export function open(sk, pose, fk, by) {
  const rig = sk.rig, g = fk.gp, gq = fk.gq, q = pose.q, k = smooth(0, 0.08, Math.abs(by));
  if (k <= 0) return;
  for (let j = 0; j < 3; j++) { feet[j] = g[42 + j]; feet[j + 3] = g[72 + j]; }
  qaxis(R2, 0, 0, 1, 0, by * 0.45);
  qmul(fq[0], 0, R2, 0, gq, 56); qmul(fq[1], 0, R2, 0, gq, 96);
  turn(rig, pose, fk, 1, 0, by * 0.55, 0);
  for (let i = 2; i < 5; i++) turn(rig, pose, fk, i, 0, by * 0.15, 0);
  turn(rig, pose, fk, 5, 0, -by * 0.1, 0);
  turn(rig, pose, fk, 6, 0, -by * 0.15, 0);
  for (let i = 0; i < 2; i++) {
    const L = rig.legs[i];
    forwardBones(rig, q, fk, L.th, L.ba + 1);
    if (k < 1) for (let j = 0; j < 12; j++) legs[j] = q[L.th * 4 + j];
    solveLeg(rig, pose, fk, L, feet[i * 3], feet[i * 3 + 1], feet[i * 3 + 2], 0, fq[i]);
    if (k < 1) {
      for (let j = 0; j < 12; j += 4) qnlerp(q, L.th * 4 + j, legs, j, q, L.th * 4 + j, k);
      forwardBones(rig, q, fk, L.th, L.ba + 1);
    }
  }
  forwardBones(rig, q, fk, 7, 12); forwardBone(rig, q, fk, 16); forwardBones(rig, q, fk, 17, 22); forwardBones(rig, q, fk, 26, 28);
  if (pose.s) { qrot(g, 81, gq, 80, pose.s[0], pose.s[1], pose.s[2]); g[81] += g[60]; g[82] += g[61]; g[83] += g[62]; }
}
