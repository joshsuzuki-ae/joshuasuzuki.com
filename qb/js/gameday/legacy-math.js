// Helpers that let motion.js, captured.js and rig.js do their sums without
// making garbage. Each gives the same numbers, to the last bit, as the code
// it stands in for.

// Math.hypot for two and three numbers. V8's builtin makes garbage on every
// call and costs several times what the same sums cost here. These repeat
// V8's arithmetic step for step. Where the engine's Math.hypot works another
// way, they hand every call to it.
const native = Math.hypot;

function two(x, y) {
  const a = Math.abs(x), b = Math.abs(y), max = a > b ? a : b;
  if (!(max > 0 && max < Infinity) || a !== a) return a === 0 && b === 0 ? 0 : native(x, y);
  const n0 = a / max, n1 = b / max;
  return Math.sqrt(n0 * n0 + n1 * n1) * max;
}

// V8 adds the squares with Kahan's compensation.
function three(x, y, z) {
  const a = Math.abs(x), b = Math.abs(y), c = Math.abs(z);
  let max = a > b ? a : b;
  if (c > max) max = c;
  if (!(max > 0 && max < Infinity) || a !== a || c !== c) return a === 0 && b === 0 && c === 0 ? 0 : native(x, y, z);
  const n0 = a / max, n1 = b / max, n2 = c / max;
  const s0 = n0 * n0, m1 = n1 * n1, s1 = s0 + m1;
  return Math.sqrt(s1 + (n2 * n2 - ((s1 - s0) - m1))) * max;
}

function agrees() {
  let s = 20261230;
  const next = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return ((s / 4294967296) - 0.5) * ((s & 7) + 1); };
  for (let i = 0; i < 256; i++) {
    const a = next(), b = next(), c = next();
    if (two(a, b) !== native(a, b) || three(a, b, c) !== native(a, b, c)) return false;
  }
  return true;
}

let same = false;
try { same = agrees(); } catch { same = false; }
export const hypot2 = same ? two : (x, y) => Math.hypot(x, y);
export const hypot3 = same ? three : (x, y, z) => Math.hypot(x, y, z);

// Three numbers as a unit vector, new or written into `o`.
export function unit3(x, y, z) {
  const l = Math.sqrt(x * x + y * y + z * z) || 1;
  return [x / l, y / l, z / l];
}
export function unitInto(o, x, y, z) {
  const l = Math.sqrt(x * x + y * y + z * z) || 1;
  o[0] = x / l; o[1] = y / l; o[2] = z / l;
  return o;
}
// (x, y, z) with what lies along unit `n` taken out, as a unit vector.
export function square3(x, y, z, n) {
  const d = x * n[0] + y * n[1] + z * n[2];
  return unit3(x - n[0] * d, y - n[1] * d, z - n[2] * d);
}
export function set3(o, x, y, z) {
  o[0] = x; o[1] = y; o[2] = z;
  return o;
}
export const v3 = () => [0.5, 0.5, 0.5];

// Whether the boxes round segments p1-q1 and p2-q2 (moved by ox, oy) are
// further apart than `gap` along some axis. A little is added to `gap`
// for rounding.
export function apartSegs(p1, q1, p2, q2, ox, oy, gap) {
  gap += 1e-6;
  let a = p1[0], b = q1[0], c = p2[0] + ox, d = q2[0] + ox;
  if (a > b) { const t = a; a = b; b = t; }
  if (c > d) { const t = c; c = d; d = t; }
  if (c - b > gap || a - d > gap) return true;
  a = p1[1]; b = q1[1]; c = p2[1] + oy; d = q2[1] + oy;
  if (a > b) { const t = a; a = b; b = t; }
  if (c > d) { const t = c; c = d; d = t; }
  if (c - b > gap || a - d > gap) return true;
  a = p1[2]; b = q1[2]; c = p2[2]; d = q2[2];
  if (a > b) { const t = a; a = b; b = t; }
  if (c > d) { const t = c; c = d; d = t; }
  return c - b > gap || a - d > gap;
}
