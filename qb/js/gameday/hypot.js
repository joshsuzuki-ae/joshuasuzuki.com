// Math.hypot for two, three and four numbers. V8's builtin makes garbage on
// every call and costs several times what the same sums cost here. These
// repeat V8's own arithmetic step for step, so the results are the same to
// the last bit. Where the engine's Math.hypot works another way, they hand
// every call to it.

const native = Math.hypot;

function two(x, y) {
  const a = Math.abs(x), b = Math.abs(y), max = a > b ? a : b;
  if (!(max > 0 && max < Infinity) || a !== a) return native(x, y);
  const n0 = a / max, n1 = b / max;
  return Math.sqrt(n0 * n0 + n1 * n1) * max;
}

// V8 adds the squares with Kahan's compensation.
function three(x, y, z) {
  const a = Math.abs(x), b = Math.abs(y), c = Math.abs(z);
  let max = a > b ? a : b;
  if (c > max) max = c;
  if (!(max > 0 && max < Infinity) || a !== a || c !== c) return native(x, y, z);
  const n0 = a / max, n1 = b / max, n2 = c / max;
  const s0 = n0 * n0, m1 = n1 * n1, s1 = s0 + m1;
  return Math.sqrt(s1 + (n2 * n2 - ((s1 - s0) - m1))) * max;
}

function four(x, y, z, w) {
  const a = Math.abs(x), b = Math.abs(y), c = Math.abs(z), d = Math.abs(w);
  let max = a > b ? a : b;
  if (c > max) max = c;
  if (d > max) max = d;
  if (!(max > 0 && max < Infinity) || a !== a || c !== c || d !== d) return native(x, y, z, w);
  const n0 = a / max, n1 = b / max, n2 = c / max, n3 = d / max;
  const s0 = n0 * n0, m1 = n1 * n1, s1 = s0 + m1;
  const m2 = n2 * n2 - ((s1 - s0) - m1), s2 = s1 + m2;
  return Math.sqrt(s2 + (n3 * n3 - ((s2 - s1) - m2))) * max;
}

function agrees() {
  let s = 20261230;
  const next = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return ((s / 4294967296) - 0.5) * ((s & 7) + 1); };
  for (let i = 0; i < 256; i++) {
    const a = next(), b = next(), c = next(), d = next();
    if (two(a, b) !== native(a, b) || three(a, b, c) !== native(a, b, c) || four(a, b, c, d) !== native(a, b, c, d)) return false;
  }
  return true;
}

let same = false;
try { same = agrees(); } catch { same = false; }
export const hypot2 = same ? two : (x, y) => Math.hypot(x, y);
export const hypot3 = same ? three : (x, y, z) => Math.hypot(x, y, z);
export const hypot4 = same ? four : (x, y, z, w) => Math.hypot(x, y, z, w);
