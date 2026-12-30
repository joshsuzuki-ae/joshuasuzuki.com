// Math.hypot for two and three numbers. V8's builtin makes garbage on
// every call and costs several times what the same sums cost here. These
// repeat V8's own arithmetic step for step, so the results are the same to
// the last bit. Where the engine's Math.hypot works another way, they hand
// every call to it.

const native = Math.hypot;

function two(x, y) {
  const a = Math.abs(x), b = Math.abs(y), max = a > b ? a : b;
  if (max > 0 && max < Infinity && a === a) {
    const n0 = a / max, n1 = b / max;
    return Math.sqrt(n0 * n0 + n1 * n1) * max;
  }
  return a === 0 && b === 0 ? 0 : native(x, y);
}

// V8 adds the squares with Kahan's compensation.
function three(x, y, z) {
  const a = Math.abs(x), b = Math.abs(y), c = Math.abs(z);
  let max = a > b ? a : b;
  if (c > max) max = c;
  if (max > 0 && max < Infinity && a === a && c === c) {
    const n0 = a / max, n1 = b / max, n2 = c / max;
    const s0 = n0 * n0, m1 = n1 * n1, s1 = s0 + m1;
    return Math.sqrt(s1 + (n2 * n2 - ((s1 - s0) - m1))) * max;
  }
  return a === 0 && b === 0 && c === 0 ? 0 : native(x, y, z);
}

function agrees() {
  let s = 20261230;
  const next = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return ((s / 4294967296) - 0.5) * ((s & 7) + 1); };
  for (let i = 0; i < 256; i++) {
    const a = next(), b = next(), c = next();
    if (two(a, b) !== native(a, b) || three(a, b, c) !== native(a, b, c)) return false;
  }
  return Object.is(native(0, -0), 0) && Object.is(native(0, -0, 0), 0);
}

let same = false;
try { same = agrees(); } catch { same = false; }
export const hypot2 = same ? two : (x, y) => Math.hypot(x, y);
export const hypot3 = same ? three : (x, y, z) => Math.hypot(x, y, z);

// hypot3() of the vector at v[i], left in out[o], for callers too large
// for V8 to inline hypot3() into.
export function hypotInto(v, i, out, o) {
  out[o] = hypot3(v[i], v[i + 1], v[i + 2]);
}
// hypot2() of h2[0] and h2[1], left in h2[2].
export const h2 = new Float64Array(3);
export const put2 = (x, y) => { h2[0] = x; h2[1] = y; };
export function hypotNow() { h2[2] = hypot2(h2[0], h2[1]); }
