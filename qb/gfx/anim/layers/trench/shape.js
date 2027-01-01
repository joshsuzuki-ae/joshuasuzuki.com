// Lays a lineman's carriage over a locomotion pose: hips down, pads
// forward, eyes up, shoulders working with the stride, and hands brought
// up to strike. Feet stay where locomotion planted them. Works on flat
// arrays in rig space (+X left, +Y up, +Z forward).
import { clamp, smooth, qmul, qinvmul, qrot, qnlerp, qaxis, qexp, qfromto, qbasis } from "../../locomotion/math.js";
import { PARENT, forwardBone, forwardBones, solveLeg, rotateGlobal } from "../../locomotion/rig.js";
import { bodyOf } from "../stance/body.js";

// What `shape` lays over a pose. `w` scales all of it.
// tilt: the whole body leans over its feet (+left). wrap: the hands open
// round a man. arm: per arm (left, right) a weight and where that hand
// goes from its shoulder, outward, up and ahead in arm lengths. spread:
// per foot (left, right) how far it is set off in rig x and z.
export const createShape = () => ({
  w: 0, sink: 0, back: 0, gx: 0, gz: 0, bank: 0, rock: 0, twist: 0, aim: 0, look: 0,
  pump: 0, wide: 0, guard: 0, punch: 0, high: 0, tuck: 0, beat: 0, add: 0,
  tilt: 0, wrap: 0, arm: new Float64Array(8), spread: new Float64Array(4),
});

const R = new Float64Array(4), R2 = new Float64Array(4), G = new Float64Array(4), H = new Float64Array(4);
const v = new Float64Array(3), u3 = new Float64Array(3), w3 = new Float64Array(3);
const legs = new Float64Array(12), feet = new Float64Array(6), fq = [new Float64Array(4), new Float64Array(4)], hq = new Float64Array(4), tq = new Float64Array(4);
const ID = Float64Array.of(0, 0, 0, 1);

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
function carryArm(sk, pose, fk, i, tx, ty, tz, px, py, pz, k, inv, most = 0.8) {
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

const SHARE = [0.42, 0.26, 0.2, 0.14];

export function shape(sk, pose, fk, C) {
  const rig = sk.rig, B = bodyOf(sk), g = fk.gp, gq = fk.gq, q = pose.q, w = C.w;
  if (w <= 1e-3) return;
  for (let j = 0; j < 3; j++) { feet[j] = g[42 + j]; feet[j + 3] = g[72 + j]; }
  for (let j = 0; j < 4; j++) { fq[0][j] = gq[56 + j]; fq[1][j] = gq[96 + j]; }

  const yaw = chestYaw(fk), c = Math.cos(yaw), s = Math.sin(yaw);
  // Left (lx, lz) and forward (fx, fz) of the chest on the level.
  const lx = c, lz = -s, fx = s, fz = c;
  const pitch = C.add * w, bank = C.bank * w, sink = C.sink * B.u * w, back = C.back * B.u * w;
  const tilt = C.tilt * w, over = tilt * 0.62 * B.u;

  // Hips drop and sit back a little, so the body stays over its spot,
  // and give way a little to a body pressed close.
  pose.p[0] += C.gx * w - fx * back + lx * over; pose.p[1] -= sink; pose.p[2] += C.gz * w - fz * back + lz * over;
  g[3] = pose.p[0]; g[4] = pose.p[1]; g[5] = pose.p[2];
  // About +X tips forward; about -Z tips left.
  // Most of a tilt turns the whole body from the hips, in one line.
  const ax = lx * pitch - fx * (bank + tilt * 0.3), az = lz * pitch - fz * (bank + tilt * 0.3);
  turn(rig, pose, fk, 1, ax * SHARE[0] - fx * tilt * 0.7, 0, az * SHARE[0] - fz * tilt * 0.7);
  const beat = C.beat, tw = (C.aim - C.twist * beat) * w, rk = C.rock * beat * w;
  const rx = -fx * rk, rz = -fz * rk;
  for (let i = 1; i < 4; i++) turn(rig, pose, fk, i + 1, ax * SHARE[i] + rx / 3, tw / 3, az * SHARE[i] + rz / 3);
  // The head holds its eyes up and on his man.
  const hp = -0.8, hb = -0.6, tb = bank + tilt * 0.6, lift = pitch * hp - 0.3 * Math.abs(tilt), hx = (lx * lift - fx * tb * hb) - rx * 0.7, hz = (lz * lift - fz * tb * hb) - rz * 0.7;
  const hy = (C.look + C.twist * beat * 0.8) * w;
  turn(rig, pose, fk, 5, hx * 0.4, hy * 0.4, hz * 0.4);
  turn(rig, pose, fk, 6, hx * 0.6, hy * 0.6, hz * 0.6);

  // Legs back onto the planted feet.
  for (let i = 0; i < 2; i++) {
    const L = rig.legs[i];
    forwardBones(rig, q, fk, L.th, L.ba + 1);
    const k = smooth(0, 0.15, w);
    if (k < 1) for (let j = 0; j < 12; j++) legs[j] = q[L.th * 4 + j];
    const ox = C.spread[i * 2] * w, oz = C.spread[i * 2 + 1] * w;
    // Over a wider base the knees track out over the feet.
    const knee = (ox * lx + oz * lz) * 2.2;
    solveLeg(rig, pose, fk, L, feet[i * 3] + ox, feet[i * 3 + 1], feet[i * 3 + 2] + oz, knee, fq[i]);
    if (k < 1) {
      // A straight leg gives a little under the solver alone.
      for (let j = 0; j < 12; j += 4) qnlerp(q, L.th * 4 + j, legs, j, q, L.th * 4 + j, k);
      forwardBones(rig, q, fk, L.th, L.ba + 1);
    }
  }

  // Arms.
  const y2 = yaw + tw, c2 = Math.cos(y2), s2 = Math.sin(y2);
  const A = B.reach, clear = 0.02 + 0.06 * B.girth;
  const both = clamp(C.guard * w, 0, 1), punch = clamp(C.punch, 0, 1), hug = clamp(C.wrap, 0, 1);
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], L = S.arm, sg = S.sg, a = L.a * 3, h = L.c * 3;
    const one = clamp(C.arm[i * 4] * w, 0, 1), guard = one > both ? one : both, solo = one > 1e-3 ? one / (one + both) : 0;
    // Collarbones come forward with the hands.
    const reach = (0.03 + 0.06 * guard + 0.05 * punch * guard) * w;
    qaxis(R, 0, 0, 1, 0, -sg * reach); qmul(q, S.clav * 4, R, 0, q, S.clav * 4);
    forwardBones(rig, q, fk, S.clav, L.c + 1);
    // Arms hang back toward plumb under a leaning chest, drive harder
    // through the stride and ride wider of a broad trunk.
    const p = i ? beat : -beat;
    const swing = -pitch * 0.35 - C.pump * p * w, out = C.wide * w * sg;
    turn(rig, pose, fk, L.a, c2 * swing + s2 * out, 0, -s2 * swing + c2 * out);
    forwardBones(rig, q, fk, L.b, L.c + 1);
    if (guard > 1e-3) {
      // Hands in front of the chest, elbows in; out to strike when close.
      const bob = p * 0.07 * (1 - punch);
      let ox = (-0.06 + clear + 0.03 * punch - 0.03 * C.tuck + 0.16 * hug) * sg * A;
      let oy = (C.high + 0.06 * punch + bob * 0.6) * A;
      let oz = (0.62 + 0.12 * punch + bob - 0.1 * C.tuck * (1 - 0.7 * hug) + 0.12 * hug) * A;
      // Fingers up, thumbs in, palms out.
      let dx = -0.2 * sg, dy = 0.8 + 0.15 * punch, dz = 0.6 - 0.2 * punch, nx = -(0.6 - 0.3 * punch) * sg, ny = -0.35 + 0.15 * punch, nz = 0.7 + 0.25 * punch;
      let ex = 0.45 * sg, ey = -1, ez = -0.35;
      if (hug > 1e-3) {
        // Opened to wrap: palms in, elbows out.
        dy -= 0.5 * hug; dz += 0.4 * hug; nx -= 0.6 * hug * sg; nz -= 0.5 * hug; ex += 0.35 * hug * sg; ey += 0.3 * hug;
      }
      let most = 0.8 + 0.08 * hug;
      if (solo > 0) {
        const o = i * 4, ux = C.arm[o + 1], uy = C.arm[o + 2], uz = C.arm[o + 3];
        ox += (ux * sg * A - ox) * solo; oy += (uy * A - oy) * solo; oz += (uz * A - oz) * solo;
        dy -= 0.4 * solo; dz += 0.3 * solo; ex += 0.3 * solo * sg;
        // A hand dropped low carries on down the line of the arm.
        const low = solo * smooth(0.35, 0.7, -uy);
        if (low > 0) {
          dx += (ux * sg - dx) * low; dy += (uy - dy) * low; dz += (uz + 0.15 - dz) * low;
          nx += (-sg - nx) * low; ny -= ny * low; nz += (0.2 - nz) * low;
          ex += (0.3 * sg - ex) * low; ey += (-0.2 - ey) * low; ez += (-1 - ez) * low;
          most += (0.92 - most) * low;
        }
      }
      // Wrist sits a palm's length under and behind the palm.
      const wx = ox - dx * S.palmLen, wy = oy - dy * S.palmLen, wz = oz - dz * S.palmLen;
      const el = Math.sqrt(ex * ex + ey * ey + ez * ez);
      carryArm(sk, pose, fk, i, g[a] + wx * c2 + wz * s2, g[a + 1] + wy, g[a + 2] + wz * c2 - wx * s2,
        (ex * c2 + ez * s2) / el, ey / el, (ez * c2 - ex * s2) / el, guard, B.sides[i].arm, most);
      frameQ(tq, dx * c2 + dz * s2, dy, dz * c2 - dx * s2, nx * c2 + nz * s2, ny, nz * c2 - nx * s2);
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
      qaxis(R, 0, S.curl[0], S.curl[1], S.curl[2], 0.25);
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

// How far the line from hips to shoulders leans to the left of `yaw`.
export function tiltOf(fk, yaw) {
  const g = fk.gp, dx = (g[24] + g[54]) / 2 - g[3], dy = (g[25] + g[55]) / 2 - g[4], dz = (g[26] + g[56]) / 2 - g[5];
  return Math.atan2(dx * Math.cos(yaw) - dz * Math.sin(yaw), dy);
}
