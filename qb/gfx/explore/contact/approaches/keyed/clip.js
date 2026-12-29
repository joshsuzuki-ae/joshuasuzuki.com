// Baked paired clips and their playback. A clip is a table of frames:
// the pair's shared travel, then for each man his pelvis, facing, finger
// curl, foot plants and one rotation per bone (the pelvis relative to a
// body facing along the clip's x axis, every other bone to its parent).
// Playback only samples tables and runs forward kinematics.
import { B, BONES, NB, upright } from "../../rig.js";

export const HEAD = 8;
export const STRIDE = HEAD + NB * 4;

const PARENT = Int8Array.from(BONES, (b) => b.parent);
const OFF = Float64Array.from(BONES.flatMap((b) => b.at));
const SOCK = B.socket_ball;
// Rotation taking glTF bone axes to world for a body facing +x.
const UPRIGHT = upright(0);

// Bone swapped with its opposite when a clip is mirrored.
export const MIRROR = BONES.map((b, i) => (b.name.endsWith("_l") ? B[b.name.replace(/_l$/, "_r")] : b.name.endsWith("_r") ? B[b.name.replace(/_r$/, "_l")] : i));

export function makeClip(name, n, fps, loop, meta = {}) {
  return { name, n, fps, dur: (loop ? n : n - 1) / fps, loop, travel: new Float32Array(n * 2), man: [new Float32Array(n * STRIDE), new Float32Array(n * STRIDE)], socket: null, ...meta };
}

// Frame pair and fraction for time t.
const CUR = { i: 0, j: 0, f: 0 };
function locate(c, t) {
  let x = t * c.fps;
  if (c.loop) { x %= c.n; if (x < 0) x += c.n; CUR.i = Math.min(c.n - 1, Math.floor(x)); CUR.j = (CUR.i + 1) % c.n; CUR.f = x - CUR.i; }
  else { if (x < 0) x = 0; if (x >= c.n - 1) { CUR.i = CUR.j = c.n - 1; CUR.f = 0; } else { CUR.i = Math.floor(x); CUR.j = CUR.i + 1; CUR.f = x - CUR.i; } }
  return CUR;
}

export function sampleTravel(c, t, out) {
  const { i, j, f } = locate(c, t), T = c.travel;
  out[0] = T[i * 2] + (T[j * 2] - T[i * 2]) * f;
  out[1] = T[i * 2 + 1] + (T[j * 2 + 1] - T[i * 2 + 1]) * f;
  return out;
}

function mixFrame(out, o, A, a, Bf, b, f) {
  for (let k = 0; k < HEAD; k++) out[o + k] = A[a + k] + (Bf[b + k] - A[a + k]) * f;
  for (let k = HEAD; k < STRIDE; k += 4) {
    const x0 = A[a + k], y0 = A[a + k + 1], z0 = A[a + k + 2], w0 = A[a + k + 3];
    const x1 = Bf[b + k], y1 = Bf[b + k + 1], z1 = Bf[b + k + 2], w1 = Bf[b + k + 3];
    const g = x0 * x1 + y0 * y1 + z0 * z1 + w0 * w1 < 0 ? -f : f, h = 1 - f;
    const x = x0 * h + x1 * g, y = y0 * h + y1 * g, z = z0 * h + z1 * g, w = w0 * h + w1 * g;
    const s = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
    out[o + k] = x * s; out[o + k + 1] = y * s; out[o + k + 2] = z * s; out[o + k + 3] = w * s;
  }
  return out;
}

export const makeFrame = () => new Float32Array(STRIDE);
export const mixFrames = (out, A, Bf, f) => mixFrame(out, 0, A, 0, Bf, 0, f);
export function sample(out, c, m, t) {
  const { i, j, f } = locate(c, t), D = c.man[m];
  return mixFrame(out, 0, D, i * STRIDE, D, j * STRIDE, f);
}

// Mirrors a whole clip across its x axis.
export function mirrorClip(c) {
  const out = makeClip(c.name, c.n, c.fps, c.loop, { ...c, travel: new Float32Array(c.travel.length), man: [new Float32Array(c.man[0].length), new Float32Array(c.man[1].length)] });
  for (let i = 0; i < c.n; i++) { out.travel[i * 2] = c.travel[i * 2]; out.travel[i * 2 + 1] = -c.travel[i * 2 + 1]; }
  for (let m = 0; m < 2; m++) {
    const A = c.man[m], D = out.man[m];
    for (let i = 0; i < c.n; i++) {
      const o = i * STRIDE;
      D[o] = A[o]; D[o + 1] = -A[o + 1]; D[o + 2] = A[o + 2]; D[o + 3] = -A[o + 3];
      D[o + 4] = A[o + 5]; D[o + 5] = A[o + 4]; D[o + 6] = A[o + 7]; D[o + 7] = A[o + 6];
      D[o + HEAD + 3] = 1;
      for (let b = 1; b < NB; b++) {
        const s = o + HEAD + MIRROR[b] * 4, d = o + HEAD + b * 4;
        D[d] = A[s]; D[d + 1] = -A[s + 1]; D[d + 2] = -A[s + 2]; D[d + 3] = A[s + 3];
      }
    }
  }
  return out;
}

const tq = [0, 0, 0, 1], tv = [0, 0, 0];
function qmul(o, ax, ay, az, aw, bx, by, bz, bw) {
  o[0] = aw * bx + ax * bw + ay * bz - az * by;
  o[1] = aw * by + ay * bw + az * bx - ax * bz;
  o[2] = aw * bz + az * bw + ax * by - ay * bx;
  o[3] = aw * bw - ax * bx - ay * by - az * bz;
}
function rot(o, q, vx, vy, vz) {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  o[0] = vx + w * tx + (y * tz - z * ty); o[1] = vy + w * ty + (z * tx - x * tz); o[2] = vz + w * tz + (x * ty - y * tx);
}
const owned = new WeakSet();
function own(arr) {
  // blendPose may leave shared arrays on a pose; sampling writes in place.
  for (let i = 0; i < NB; i++) { arr.p[i] = [0, 0, 0]; arr.q[i] = [0, 0, 0, 1]; }
  arr.root = [0, 0, 0]; arr.curl = [0, 0]; arr.planted = [false, false]; arr.grip = [null, null];
}

// Writes a sampled frame into a world Pose owned by the sampler, with the
// clip's origin at (x, y) turned by `yaw`.
export function writePose(P, F, x, y, yaw, socket) {
  if (!owned.has(P)) { own(P); owned.add(P); }
  const c = Math.cos(yaw), s = Math.sin(yaw), hz = Math.sin(yaw / 2), hw = Math.cos(yaw / 2), k = P.k;
  const px = x + c * F[0] - s * F[1], py = y + s * F[0] + c * F[1], fy = yaw + F[3];
  P.root[0] = px; P.root[1] = py; P.root[2] = 0; P.yaw = fy;
  P.p[0][0] = px; P.p[0][1] = py; P.p[0][2] = 0;
  qmul(P.q[0], 0, 0, Math.sin(fy / 2), Math.cos(fy / 2), UPRIGHT[0], UPRIGHT[1], UPRIGHT[2], UPRIGHT[3]);
  qmul(tq, 0, 0, hz, hw, UPRIGHT[0], UPRIGHT[1], UPRIGHT[2], UPRIGHT[3]);
  let o = HEAD + 4;
  qmul(P.q[1], tq[0], tq[1], tq[2], tq[3], F[o], F[o + 1], F[o + 2], F[o + 3]);
  P.p[1][0] = px; P.p[1][1] = py; P.p[1][2] = F[2];
  for (let b = 2; b < NB; b++) {
    const par = PARENT[b], pq = P.q[par], pp = P.p[par], q = P.q[b], p = P.p[b];
    o = HEAD + b * 4;
    qmul(q, pq[0], pq[1], pq[2], pq[3], F[o], F[o + 1], F[o + 2], F[o + 3]);
    if (b === SOCK && socket) {
      qmul(q, pq[0], pq[1], pq[2], pq[3], socket[3], socket[4], socket[5], socket[6]);
      rot(tv, pq, socket[0] * k, socket[1] * k, socket[2] * k);
    } else rot(tv, pq, OFF[b * 3] * k, OFF[b * 3 + 1] * k, OFF[b * 3 + 2] * k);
    p[0] = pp[0] + tv[0]; p[1] = pp[1] + tv[1]; p[2] = pp[2] + tv[2];
  }
  P.curl[0] = F[4]; P.curl[1] = F[5];
  P.planted[0] = F[6] > 0.5; P.planted[1] = F[7] > 0.5;
  return P;
}

// ---- Crossfade out of the pose a man arrived in. The entry pose is read
// into a frame once; each bone then keeps turning the same way round for
// the whole fade, so limbs near half a turn apart cannot flip.
const mulq = (a, b) => { const o = [0, 0, 0, 1]; qmul(o, a[0], a[1], a[2], a[3], b[0], b[1], b[2], b[3]); return o; };
const invq = (q) => [-q[0], -q[1], -q[2], q[3]];

export function entryOf(E) {
  const F = makeFrame();
  for (let k = 0; k < 3; k++) F[k] = E.p[1][k];
  F[3] = E.yaw; F[4] = E.curl[0]; F[5] = E.curl[1]; F[HEAD + 3] = 1;
  const r = [0, 0, 0];
  rot(r, invq(E.q[B.hand_r]), (E.p[SOCK][0] - E.p[B.hand_r][0]) / E.k, (E.p[SOCK][1] - E.p[B.hand_r][1]) / E.k, (E.p[SOCK][2] - E.p[B.hand_r][2]) / E.k);
  F.set(mulq(invq(UPRIGHT), E.q[1]), HEAD + 4);
  for (let b = 2; b < NB; b++) F.set(mulq(invq(E.q[PARENT[b]]), E.q[b]), HEAD + b * 4);
  return { F, way: F.slice(), sock: [...r, ...F.subarray(HEAD + SOCK * 4, HEAD + SOCK * 4 + 4)], cur: new Float32Array(7) };
}

// Writes the fade from entry `e`, carried by (dx, dy), into world frame
// `F` placed at (x, y, yaw). `w` runs 0..1.
export function fadeIn(P, G, e, dx, dy, F, x, y, yaw, w, socket) {
  const co = Math.cos(yaw), si = Math.sin(yaw), A = e.F;
  const px = x + co * F[0] - si * F[1], py = y + si * F[0] + co * F[1];
  G[0] = A[0] + dx + (px - A[0] - dx) * w; G[1] = A[1] + dy + (py - A[1] - dy) * w; G[2] = A[2] + (F[2] - A[2]) * w;
  G[3] = w < 0.5 ? A[3] : yaw + F[3];
  G[4] = A[4] + (F[4] - A[4]) * w; G[5] = A[5] + (F[5] - A[5]) * w;
  G[6] = w > 0.8 ? F[6] : 0; G[7] = w > 0.8 ? F[7] : 0;
  G[HEAD] = G[HEAD + 1] = G[HEAD + 2] = 0; G[HEAD + 3] = 1;
  qmul(tq, 0, 0, Math.sin(yaw / 2), Math.cos(yaw / 2), UPRIGHT[0], UPRIGHT[1], UPRIGHT[2], UPRIGHT[3]);
  const o1 = HEAD + 4;
  qmul(tq, tq[0], tq[1], tq[2], tq[3], F[o1], F[o1 + 1], F[o1 + 2], F[o1 + 3]);
  qmul(tq, -UPRIGHT[0], -UPRIGHT[1], -UPRIGHT[2], UPRIGHT[3], tq[0], tq[1], tq[2], tq[3]);
  const W = e.way;
  for (let o = HEAD + 4; o < STRIDE; o += 4) {
    let x1, y1, z1, w1;
    if (o === o1) { x1 = tq[0]; y1 = tq[1]; z1 = tq[2]; w1 = tq[3]; }
    else if (socket && o === HEAD + SOCK * 4) { x1 = socket[3]; y1 = socket[4]; z1 = socket[5]; w1 = socket[6]; }
    else { x1 = F[o]; y1 = F[o + 1]; z1 = F[o + 2]; w1 = F[o + 3]; }
    if (W[o] * x1 + W[o + 1] * y1 + W[o + 2] * z1 + W[o + 3] * w1 < 0) { x1 = -x1; y1 = -y1; z1 = -z1; w1 = -w1; }
    W[o] = x1; W[o + 1] = y1; W[o + 2] = z1; W[o + 3] = w1;
    const d = A[o] * x1 + A[o + 1] * y1 + A[o + 2] * z1 + A[o + 3] * w1;
    let ka = 1 - w, kb = w;
    if (d < 0.9995 && d > -0.9995) { const th = Math.acos(d), sn = Math.sin(th); ka = Math.sin((1 - w) * th) / sn; kb = Math.sin(w * th) / sn; }
    const qx = A[o] * ka + x1 * kb, qy = A[o + 1] * ka + y1 * kb, qz = A[o + 2] * ka + z1 * kb, qw = A[o + 3] * ka + w1 * kb;
    const s = 1 / (Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw) || 1);
    G[o] = qx * s; G[o + 1] = qy * s; G[o + 2] = qz * s; G[o + 3] = qw * s;
  }
  for (let k = 0; k < 3; k++) { const to = socket ? socket[k] : OFF[SOCK * 3 + k]; e.cur[k] = e.sock[k] + (to - e.sock[k]) * w; }
  for (let k = 0; k < 4; k++) e.cur[3 + k] = G[HEAD + SOCK * 4 + k];
  return writePose(P, G, 0, 0, 0, e.cur);
}
