// The shape of a pro football, one unit long, for any renderer.
// Local frame: +Y runs tip to tip (the nose leads), the laces sit on +X.
// Around the axis, angle `a` turns right-handed about +Y from +X toward -Z.

// Width over length. A pro ball is about 11 in long and 6.75 in across.
export const RADIUS = 0.305;

// The outline: a full middle that draws down to a rounded point.
export function profile(y) {
  const t = Math.min(1, Math.abs(y) * 2);
  return RADIUS * Math.pow(Math.max(0, 1 - Math.pow(t, 1.95)), 0.72);
}
// d(radius)/dy
export function slope(y) {
  const e = 0.002;
  const a = Math.max(-0.4995, y - e);
  const b = Math.min(0.4995, y + e);
  return (profile(b) - profile(a)) / (b - a);
}

// Lacing, in ball lengths. `half` is half the laced length, `across` how far
// a stitch reaches to each side of the seam.
export const LACES = { count: 8, half: 0.19, across: 0.064, thick: 0.0125, lift: 0.012, spine: 0.012 };
export const laceAt = (i) => -LACES.half + ((i + 0.5) / LACES.count) * LACES.half * 2;

// How far the stitches of one cross lace reach, a little shorter at the ends.
export const laceReach = (i) => LACES.across * (1 - 0.12 * Math.pow(Math.abs(laceAt(i)) / LACES.half, 2));

// A point on (or `lift` above) the shell at height y and angle a.
export function onShell(y, a, lift, out, o = 0) {
  const r = profile(y);
  const k = slope(y);
  const n = 1 / Math.hypot(1, k);
  const rr = r + lift * n;
  out[o] = rr * Math.cos(a);
  out[o + 1] = y - lift * k * n;
  out[o + 2] = -rr * Math.sin(a);
  return out;
}

// Where the shell sits in the skin texture. The strip above it colours the
// raised laces.
export const SHELL_V = [0.02, 0.9];
export const LACE_UV = [0.5, 0.96];
