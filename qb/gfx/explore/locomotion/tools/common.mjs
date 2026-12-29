// Helpers for the offline bake.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { makeRig, makePose, makeFK, forward, NB, B, BONES } from "../rig.js";
import { qnlerp } from "../math.js";

export const here = (p) => fileURLToPath(new URL(p, import.meta.url));

// Minimal glb reader for Node (skeleton and clips only).
export function readGlb(file) {
  const b = fs.readFileSync(file);
  const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  const dv = new DataView(buf), jl = dv.getUint32(12, true);
  const j = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jl)));
  const bin = 28 + jl;
  const T = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
  const S = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  const get = (i) => {
    const a = j.accessors[i], v = j.bufferViews[a.bufferView], A = T[a.componentType], w = S[a.type], at = bin + (v.byteOffset || 0) + (a.byteOffset || 0);
    const norm = a.normalized ? { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[a.componentType] : 0, stride = v.byteStride || w * A.BYTES_PER_ELEMENT;
    if (!norm && stride === w * A.BYTES_PER_ELEMENT) return new A(buf.slice(at, at + a.count * stride));
    const out = new Float32Array(a.count * w);
    for (let k = 0; k < a.count; k++) new A(buf.slice(at + k * stride, at + k * stride + w * A.BYTES_PER_ELEMENT)).forEach((x, m) => (out[k * w + m] = norm ? x / norm : x));
    return out;
  };
  const bones = j.skins ? j.skins[0].joints.map((n) => ({ name: j.nodes[n].name, at: j.nodes[n].translation || [0, 0, 0] })) : [];
  const clips = {};
  for (const [i, a] of (j.animations || []).entries()) {
    const name = a.name || `clip${i}`, c = (clips[name] = { name, ...(a.extras || {}), rot: [], mov: [] });
    for (const ch of a.channels) {
      const s = a.samplers[ch.sampler], bi = B[j.nodes[ch.target.node]?.name];
      if (bi === undefined || ch.target.path === "scale") continue;
      let t = get(s.input), v = get(s.output);
      if (s.interpolation === "CUBICSPLINE") { const w = ch.target.path === "rotation" ? 4 : 3, src = v; v = Float32Array.from({ length: t.length * w }, (_, k) => src[(Math.floor(k / w) * 3 + 1) * w + (k % w)]); }
      (ch.target.path === "rotation" ? c.rot : c.mov)[bi] = { t, v };
      c.end = Math.max(c.end || 0, t[t.length - 1]);
    }
    c.duration ||= c.end;
  }
  return { bones, clips };
}
export function loadRig() {
  const { bones } = readGlb(here("../assets/receiver.glb"));
  bones.forEach((b, i) => { if (b.name !== BONES[i]) throw new Error("rig changed at " + b.name); });
  return makeRig(bones.flatMap((b) => b.at));
}
export const loadClips = () => readGlb(here("../assets/animations.glb")).clips;

export function sampleGlb(c, rig, time, out = makePose()) {
  time = Math.min(Math.max(time, 0), c.duration);
  const key = (t) => { let k = 0; while (k < t.length - 2 && t[k + 1] <= time) k++; const k1 = Math.min(k + 1, t.length - 1); return [k, k1, k1 > k ? Math.min(1, Math.max(0, (time - t[k]) / (t[k1] - t[k]))) : 0]; };
  for (let i = 0; i < NB; i++) {
    const r = c.rot[i];
    if (!r) { out.q.set([0, 0, 0, 1], i * 4); continue; }
    const [k, k1, f] = key(r.t);
    qnlerp(out.q, i * 4, r.v, k * 4, r.v, k1 * 4, f);
  }
  const m = c.mov[1];
  if (m) { const [k, k1, f] = key(m.t); for (let a = 0; a < 3; a++) out.p[a] = m.v[k * 3 + a] * (1 - f) + m.v[k1 * 3 + a] * f; }
  else out.p.set(rig.rest.subarray(3, 6));
  return out;
}
export const inContact = (iv, u) => (iv[0] <= iv[1] ? u >= iv[0] && u <= iv[1] : u >= iv[0] || u <= iv[1]);
export { makePose, makeFK, forward, NB, B };
