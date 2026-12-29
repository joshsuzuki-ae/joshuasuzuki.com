// Unpacks a baked clip. Each track keeps only the keys needed to stay
// within a small error, quantized and stored as differences. A clip is
// expanded back into a full frame table once, the first time it is used.
import { B, SIDES } from "../../rig.js";
import { QI, slerp, qn, qrv, qbetween, qrot, qa, cross, norm } from "../../math.js";
import { makeClip, HEAD, STRIDE } from "./clip.js";

// Bones whose rotation is stored. Spine and neck sit on the way between
// hips and chest and chest and head; pads, fingers and the ball follow.
export const STORED = [1, B.spine_03, B.head, ...SIDES.flatMap((S) => [S.clav, S.arm.a, S.arm.b, S.hand, S.leg.a, S.leg.b, S.foot, S.ball])];
const CURL_AXIS = SIDES.map((S) => norm(cross(S.handDir, S.palm)));
export const Q_POS = 600, Q_ROT = 160, Q_FAR = 320, Q_CURL = 40, Q_ANG = 100;
const NAMES = Object.keys(B);
export const rotScale = (b) => (/spine|pelvis|thigh|calf|upperarm|lowerarm/.test(NAMES[b]) ? Q_FAR : Q_ROT);
export const at = (b) => HEAD + b * 4;
export const get = (D, o) => [D[o], D[o + 1], D[o + 2], D[o + 3]];

class In {
  constructor(a) { this.a = a; this.i = 0; }
  u() { let v = 0, m = 1, c; do { c = this.a[this.i++]; v += (c & 127) * m; m *= 128; } while (c & 128); return v; }
  s() { const v = this.u(); return v & 1 ? -(v + 1) / 2 : v / 2; }
}

function getTrack(I, n, d, scale, put) {
  const count = I.u(), a = [];
  for (let j = 0; j < d; j++) a.push(I.s());
  const emit = (i, j, v) => put(i, j, v / scale);
  for (let j = 0; j < d; j++) emit(0, j, a[j]);
  if (!count) { for (let i = 1; i < n; i++) for (let j = 0; j < d; j++) emit(i, j, a[j]); return; }
  let i0 = 0;
  for (let q = 1; q < count; q++) {
    const gap = I.u() + 1;
    for (let j = 0; j < d; j++) {
      const b = a[j] + I.s();
      for (let g = 1; g <= gap; g++) emit(i0 + g, j, a[j] + ((b - a[j]) * g) / gap);
      a[j] = b;
    }
    i0 += gap;
  }
}

export function rvLong(q) {
  const l = Math.hypot(q[0], q[1], q[2]) || 1, ang = 2 * Math.atan2(l, q[3]);
  return [(q[0] / l) * ang, (q[1] / l) * ang, (q[2] / l) * ang];
}

// `into` supplies the other man when only the first is stored.
export function unpack(name, s, fps, loop, into) {
  const bin = atob(s), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const I = new In(bytes), n = I.u(), c = into || makeClip(name, n, fps, loop);
  if (!into) getTrack(I, n, 2, Q_POS, (i, j, v) => (c.travel[i * 2 + j] = v));
  const R = new Float32Array(n * 3);
  for (const D of into ? [c.man[0]] : c.man) {
    for (let i = 0; i < n; i++) { D[i * STRIDE + HEAD + 3] = 1; D[i * STRIDE + at(B.socket_ball) + 3] = 1; }
    getTrack(I, n, 3, Q_POS, (i, j, v) => (D[i * STRIDE + j] = v));
    getTrack(I, n, 1, Q_ANG, (i, j, v) => (D[i * STRIDE + 3] = v));
    getTrack(I, n, 2, Q_CURL, (i, j, v) => (D[i * STRIDE + 4 + j] = v));
    for (let j = 6; j < 8; j++) { let v = I.u(), i = 0; while (i < n) { for (let r = I.u(); r > 0; r--) D[i++ * STRIDE + j] = v; v = 1 - v; } }
    for (const b of STORED) {
      getTrack(I, n, 3, rotScale(b), (i, j, v) => (R[i * 3 + j] = v));
      for (let i = 0; i < n; i++) {
        const o = i * STRIDE, q = qrv([R[i * 3], R[i * 3 + 1], R[i * 3 + 2]]);
        if (b === B.spine_03) { D.set(turn(q, 0.35), o + at(2)); D.set(turn(q, 0.35), o + at(3)); D.set(turn(q, 0.3), o + at(4)); }
        else if (b === B.head) { D.set(turn(q, 0.45), o + at(5)); D.set(turn(q, 0.55), o + at(6)); }
        else D.set(q, o + at(b));
      }
    }
    for (let i = 0; i < n; i++) for (const S of SIDES) {
      const o = i * STRIDE;
      D.set(slerp(QI, qbetween(S.arm.U, qrot(get(D, o + at(S.arm.a)), S.arm.U)), 0.3), o + at(S.pad));
      D.set(qa(CURL_AXIS[S.i], -0.25 + 0.9 * D[o + 4 + S.i]), o + at(S.fingers));
    }
  }
  return c;
}
const turn = (q, f) => (q[3] < 0 ? qrv(rvLong(q).map((x) => x * f)) : qn(slerp(QI, q, f)));
