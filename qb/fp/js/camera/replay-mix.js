// Copying and blending replay cameras.
import { lerp, smoother, wrap, tanHalf, fovOf } from "./replay-tape.js";

export const KEYS = ["x", "y", "z", "yaw", "pitch", "roll", "fov"];
export function copy(from, to) {
  for (const k of KEYS) to[k] = from[k];
  return to;
}
export function mix(a, b, k, out) {
  out.x = lerp(a.x, b.x, k);
  out.y = lerp(a.y, b.y, k);
  out.z = lerp(a.z, b.z, k);
  out.yaw = a.yaw + wrap(b.yaw - a.yaw) * k;
  out.pitch = lerp(a.pitch, b.pitch, k);
  out.roll = lerp(a.roll, b.roll, k);
  out.fov = fovOf(Math.exp(lerp(Math.log(tanHalf(a.fov)), Math.log(tanHalf(b.fov)), k)));
  for (const f of ["fx", "fy"]) if (b[f] !== undefined) out[f] = a[f] === undefined ? b[f] : lerp(a[f], b[f], k);
  return out;
}

// A path part of the way between two others.
export function between(a, b, k) {
  const A = {};
  const B = {};
  return { at: (t, out) => mix(a.at(t, A), b.at(t, B), k, out) };
}
