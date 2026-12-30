// The compact body of a locomotion library (header field `pack: 1`).
// Rotations keep their full int16 precision. A clip whose rotations are
// exactly an earlier clip's mirrored stores only that clip's index, and a
// bone or channel that holds still through a clip stores one value. Other
// extra channels are 16-bit steps over the range they span in that clip.
//
// Body, little endian, clip after clip in header order:
//   u16  1 + index of the clip whose rotations this mirrors, or 0
//   for each extra channel:
//     u8 0, f32 value                      held still
//     u8 1, f32 low, f32 step, u16 × n     low + step × u16
//     u8 2                                 mirrored from that clip
//   unless mirrored, for each of bones 1..26:
//     u8 0, i16 × 4                        held still
//     u8 1, i16 × 4 × n
import { NB, mirrorOf } from "./rig.js";

const STRIDE = 10;
const MIRROR = Array.from({ length: NB }, (_, i) => mirrorOf(i));
const FROM = [0, 1, 2, 4, 3, 5, 6, 7, 8, 9], SIGN = [-1, 1, 1, 1, 1, -1, 1, -1, -1, 1];

export function unpackBody(buf, at, head) {
  const dv = new DataView(buf), N = head.frames, clips = head.clips;
  const X = new Float32Array(N * STRIDE), Q = new Float32Array(N * NB * 4);
  for (let f = 0; f < N; f++) { Q[f * 112 + 3] = 1; Q[f * 112 + 111] = 1; }
  const read = (o) => {
    const x = dv.getInt16(at, true), y = dv.getInt16(at + 2, true), z = dv.getInt16(at + 4, true), w = dv.getInt16(at + 6, true);
    at += 8;
    const l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
    Q[o] = x * l; Q[o + 1] = y * l; Q[o + 2] = z * l; Q[o + 3] = w * l;
  };
  for (let ci = 0; ci < clips.length; ci++) {
    const c = clips[ci], n = c.n, ref = dv.getUint16(at, true); at += 2;
    const src = ref ? clips[ref - 1] : null;
    if (ref && (ref > ci || src.n !== n)) throw new Error("bad mirror in locomotion library");
    for (let k = 0; k < STRIDE; k++) {
      const mode = dv.getUint8(at++), o = c.at * STRIDE + k;
      if (mode === 0) { const v = dv.getFloat32(at, true); at += 4; for (let i = 0; i < n; i++) X[o + i * STRIDE] = v; }
      else if (mode === 1) {
        const lo = dv.getFloat32(at, true), st = dv.getFloat32(at + 4, true); at += 8;
        for (let i = 0; i < n; i++, at += 2) X[o + i * STRIDE] = lo + st * dv.getUint16(at, true);
      } else {
        const s = src.at * STRIDE + FROM[k], g = SIGN[k];
        for (let i = 0; i < n; i++) X[o + i * STRIDE] = g * X[s + i * STRIDE];
      }
    }
    for (let b = 1; b < 27; b++) {
      const o = c.at * 112 + b * 4;
      if (src) {
        const s = src.at * 112 + MIRROR[b] * 4;
        for (let i = 0; i < n * 112; i += 112) { Q[o + i] = Q[s + i]; Q[o + i + 1] = -Q[s + i + 1]; Q[o + i + 2] = -Q[s + i + 2]; Q[o + i + 3] = Q[s + i + 3]; }
      } else if (dv.getUint8(at++) === 0) {
        read(o);
        for (let i = 112; i < n * 112; i += 112) { Q[o + i] = Q[o]; Q[o + i + 1] = Q[o + 1]; Q[o + i + 2] = Q[o + 2]; Q[o + i + 3] = Q[o + 3]; }
      } else for (let i = 0; i < n; i++) read(o + i * 112);
    }
  }
  return { X, Q };
}

// X: extras as parsed. Qs: int16 rotations, 104 a frame.
export function packBody(clips, X, Qs) {
  const N = X.length / STRIDE;
  const out = new ArrayBuffer(N * 300 + clips.length * 600 + 64), dv = new DataView(out);
  let at = 0;
  const u8 = (v) => dv.setUint8(at++, v), u16 = (v) => { dv.setUint16(at, v, true); at += 2; };
  const i16 = (v) => { dv.setInt16(at, v, true); at += 2; }, f32 = (v) => { dv.setFloat32(at, v, true); at += 4; };
  const q = (f, b) => f * 104 + (b - 1) * 4;
  const mirrors = (c, d) => {
    if (c.n !== d.n) return false;
    for (let i = 0; i < c.n; i++) for (let b = 1; b < 27; b++) {
      const o = q(c.at + i, b), s = q(d.at + i, MIRROR[b]);
      if (Qs[o] !== Qs[s] || Qs[o + 1] !== -Qs[s + 1] || Qs[o + 2] !== -Qs[s + 2] || Qs[o + 3] !== Qs[s + 3]) return false;
    }
    return true;
  };
  const own = [];
  clips.forEach((c) => {
    const j = own.find((k) => mirrors(c, clips[k]));
    const src = j === undefined ? null : clips[j];
    u16(src ? j + 1 : 0);
    for (let k = 0; k < STRIDE; k++) {
      let lo = Infinity, hi = -Infinity, same = !!src;
      for (let i = 0; i < c.n; i++) {
        const v = X[(c.at + i) * STRIDE + k];
        if (v < lo) lo = v; if (v > hi) hi = v;
        if (same && v !== SIGN[k] * X[(src.at + i) * STRIDE + FROM[k]]) same = false;
      }
      if (same) u8(2);
      else if (lo === hi) { u8(0); f32(lo); }
      else {
        const st = Math.fround((hi - lo) / 65535);
        u8(1); f32(lo); f32(st);
        for (let i = 0; i < c.n; i++) u16(Math.min(65535, Math.round((X[(c.at + i) * STRIDE + k] - lo) / st)));
      }
    }
    if (src) return;
    own.push(clips.indexOf(c));
    for (let b = 1; b < 27; b++) {
      const o = q(c.at, b);
      let still = true;
      for (let i = 1; i < c.n && still; i++) for (let m = 0; m < 4; m++) if (Qs[o + i * 104 + m] !== Qs[o + m]) { still = false; break; }
      u8(still ? 0 : 1);
      for (let i = 0; i < (still ? 1 : c.n); i++) for (let m = 0; m < 4; m++) i16(Qs[o + i * 104 + m]);
    }
  });
  return new Uint8Array(out, 0, at);
}
