// The baked motion library: clips sampled on a uniform grid.
import { NB, makeRig } from "./rig.js";
import { qnlerp } from "./math.js";

// Stored per frame: 26 rotations (root and socket_ball stay at identity),
// pelvis position, contacts, root.
export const ROOT = 0, SOCKET = 27;
const KEPT = [];
for (let i = 1; i < 27; i++) KEPT.push(i);
export const STRIDE = 3 + 2 + 5; // p, c, root x, z, yaw, vx, vz (local)

export async function loadLibrary(url = new URL("./assets/locomotion.bin", import.meta.url).href) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return parseLibrary(await res.arrayBuffer());
}

// Library file: "LOCO", u32 header length, JSON header, float32 extras, int16 rotations.
export function parseLibrary(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0) !== 0x4c4f434f) throw new Error("not a locomotion library");
  const hl = dv.getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl)));
  let at = 8 + hl;
  at += (4 - (at % 4)) % 4;
  const N = head.frames;
  const X = new Float32Array(buf, at, N * STRIDE);
  at += N * STRIDE * 4;
  const K = KEPT.length * 4, Qs = new Int16Array(buf, at, N * K);
  const Q = new Float32Array(N * NB * 4);
  for (let f = 0; f < N; f++) {
    const o = f * NB * 4;
    Q[o + 3] = 1; Q[o + 27 * 4 + 3] = 1;
    for (let k = 0; k < K; k++) Q[o + 4 + k] = Qs[f * K + k] / 32767;
    // Renormalize.
    for (let b = 4; b < 108; b += 4) {
      const i = o + b, l = 1 / Math.hypot(Q[i], Q[i + 1], Q[i + 2], Q[i + 3]);
      Q[i] *= l; Q[i + 1] *= l; Q[i + 2] *= l; Q[i + 3] *= l;
    }
  }
  const lib = { Q, X, N, rig: makeRig(head.rest), clips: head.clips, byName: {}, sources: head.sources, KEPT };
  for (const [i, c] of head.clips.entries()) { c.index = i; c.dt = c.loop ? c.dur / c.n : c.dur / (c.n - 1); lib.byName[c.name] = c; }
  return lib;
}

export function packLibrary(head, frames) {
  const N = frames.length;
  head.frames = N;
  let json = new TextEncoder().encode(JSON.stringify(head));
  const hl = json.length, pad = (4 - (hl % 4)) % 4, K = KEPT.length * 4;
  const buf = new ArrayBuffer(8 + hl + pad + N * STRIDE * 4 + N * K * 2);
  const dv = new DataView(buf);
  dv.setUint32(0, 0x4c4f434f); dv.setUint32(4, hl, true);
  new Uint8Array(buf, 8, hl).set(json);
  const X = new Float32Array(buf, 8 + hl + pad, N * STRIDE), Qs = new Int16Array(buf, 8 + hl + pad + N * STRIDE * 4, N * K);
  frames.forEach((f, i) => {
    X.set(f.p, i * STRIDE); X.set(f.c, i * STRIDE + 3); X.set(f.root, i * STRIDE + 5); X.set(f.v || [0, 0], i * STRIDE + 8);
    for (let k = 0; k < KEPT.length; k++) for (let m = 0; m < 4; m++) Qs[i * K + k * 4 + m] = Math.round(f.q[KEPT[k] * 4 + m] * 32767);
  });
  return buf;
}

// Sample clip c at time t (seconds). With w < 1 blends into `out`.
export function sample(lib, c, t, out, w = 1, mask = null) {
  let x = t / c.dt, a, b;
  if (c.loop) { x = ((x % c.n) + c.n) % c.n; a = Math.floor(x); if (a >= c.n) a = x = 0; b = a + 1 === c.n ? 0 : a + 1; }
  else { if (x < 0) x = 0; if (x > c.n - 1) x = c.n - 1; a = Math.min(Math.floor(x), c.n - 2); b = a + 1; }
  const f = x - a;
  a += c.at; b += c.at;
  const Q = lib.Q, X = lib.X, qa = a * 112, qb = b * 112, q = out.q;
  if (w >= 1) {
    for (let i = 4; i < 108; i += 4) if (!mask || mask[i >> 2]) qnlerp(q, i, Q, qa + i, Q, qb + i, f);
  } else {
    for (let i = 4; i < 108; i += 4) {
      if (mask && (!mask[i >> 2] || mask[i >> 2] <= 0)) continue;
      let d = Q[qa + i] * Q[qb + i] + Q[qa + i + 1] * Q[qb + i + 1] + Q[qa + i + 2] * Q[qb + i + 2] + Q[qa + i + 3] * Q[qb + i + 3];
      let s = d < 0 ? -f : f, u = 1 - f;
      let x0 = Q[qa + i] * u + Q[qb + i] * s, x1 = Q[qa + i + 1] * u + Q[qb + i + 1] * s, x2 = Q[qa + i + 2] * u + Q[qb + i + 2] * s, x3 = Q[qa + i + 3] * u + Q[qb + i + 3] * s;
      d = q[i] * x0 + q[i + 1] * x1 + q[i + 2] * x2 + q[i + 3] * x3;
      const ww = mask ? w * mask[i >> 2] : w;
      s = (d < 0 ? -ww : ww) / Math.sqrt(x0 * x0 + x1 * x1 + x2 * x2 + x3 * x3); u = 1 - ww;
      x0 = q[i] * u + x0 * s; x1 = q[i + 1] * u + x1 * s; x2 = q[i + 2] * u + x2 * s; x3 = q[i + 3] * u + x3 * s;
      const l = 1 / Math.sqrt(x0 * x0 + x1 * x1 + x2 * x2 + x3 * x3);
      q[i] = x0 * l; q[i + 1] = x1 * l; q[i + 2] = x2 * l; q[i + 3] = x3 * l;
    }
  }
  if (mask) return out;
  const xa = a * STRIDE, xb = b * STRIDE;
  for (let k = 0; k < 3; k++) out.p[k] += (X[xa + k] + (X[xb + k] - X[xa + k]) * f - out.p[k]) * w;
  for (let k = 0; k < 2; k++) out.c[k] += (X[xa + 3 + k] + (X[xb + 3 + k] - X[xa + 3 + k]) * f - out.c[k]) * w;
  return out;
}

// One extra channel (3,4 contact; 5..7 root; 8,9 local velocity).
export function channel(lib, c, t, k) {
  let x = t / c.dt, a, b;
  if (c.loop) { x = ((x % c.n) + c.n) % c.n; a = Math.min(Math.floor(x), c.n - 1); b = (a + 1) % c.n; }
  else { x = x < 0 ? 0 : x > c.n - 1 ? c.n - 1 : x; a = Math.min(Math.floor(x), c.n - 2); b = a + 1; }
  const f = x - a, X = lib.X, va = X[(c.at + a) * STRIDE + k];
  return va + (X[(c.at + b) * STRIDE + k] - va) * f;
}
export const clipSpeed = (lib, c, t) => Math.hypot(channel(lib, c, t, 8), channel(lib, c, t, 9));
