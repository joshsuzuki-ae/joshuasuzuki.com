// Tables for writing ASTC 4x4 blocks: how values are quantized and how
// runs of trits and quints pack into bits.

// The five trits an 8-bit code stands for.
export function tritsOf(T) {
  let C, t3, t4, t0, t1, t2;
  if (((T >> 2) & 7) === 7) { C = ((T >> 5) << 2) | (T & 3); t4 = t3 = 2; }
  else {
    C = T & 31;
    if (((T >> 5) & 3) === 3) { t4 = 2; t3 = T >> 7; } else { t4 = T >> 7; t3 = (T >> 5) & 3; }
  }
  if ((C & 3) === 3) { t2 = 2; t1 = C >> 4; t0 = ((C >> 2) & 2) | ((C >> 2) & ~(C >> 3) & 1); }
  else if (((C >> 2) & 3) === 3) { t2 = t1 = 2; t0 = C & 3; }
  else { t2 = C >> 4; t1 = (C >> 2) & 3; t0 = (C & 2) | (C & ~(C >> 1) & 1); }
  return [t0, t1, t2, t3, t4];
}
// The three quints a 7-bit code stands for.
export function quintsOf(Q) {
  if (((Q >> 1) & 3) === 3 && (Q >> 5) === 0) return [4, 4, ((Q & 1) << 2) | (((Q >> 3) & 2) & ~((Q & 1) << 1)) | ((Q >> 3) & 1 & ~Q)];
  let C, q2;
  if (((Q >> 1) & 3) === 3) { q2 = 4; C = (((Q >> 3) & 3) << 3) | ((~(Q >> 5) & 3) << 1) | (Q & 1); }
  else { q2 = Q >> 5; C = Q & 31; }
  return (C & 7) === 5 ? [C >> 3, 4, q2] : [C & 7, C >> 3, q2];
}

// Codes for every run of trits (base 3) and quints (base 5). Where
// several codes fit, the one with the fewest high bits is taken, so a
// run cut short still reads back.
export function runCodes() {
  const make = (n, size, base, of) => {
    const out = new Array(size).fill(-1);
    for (let c = 0; c < n; c++) {
      const k = of(c).reduceRight((a, v) => a * base + v, 0);
      if (out[k] < 0) out[k] = c;
    }
    return out;
  };
  return { trits: make(256, 243, 3, tritsOf), quints: make(128, 125, 5, quintsOf) };
}

// [levels, kind (0 bits, 1 trits, 2 quints), bits, C, B pattern]
// B is given as the bit of the low part (0 = lowest, -1 = zero) for each
// of its nine places, highest first.
const pat = (s) => [...s].map((ch) => (ch === "0" ? -1 : ch.charCodeAt(0) - 97));
const COLORS = {
  32: [0, 5], 64: [0, 6], 128: [0, 7], 256: [0, 8],
  48: [1, 4, 22, pat("dcb000dcb")], 96: [1, 5, 11, pat("edcb000ed")], 192: [1, 6, 5, pat("fedcb000f")],
  40: [2, 3, 26, pat("cb0000cbc")], 80: [2, 4, 13, pat("dcb0000dc")], 160: [2, 5, 6, pat("edcb0000e")],
};
const WEIGHTS = {
  4: [0, 2], 8: [0, 3], 16: [0, 4],
  3: [1, 0], 6: [1, 1, 50, pat("0000000")], 12: [1, 2, 23, pat("b000b0b")],
  5: [2, 0], 10: [2, 1, 28, pat("0000000")],
};
const rep = (v, bits, to) => { let o = 0, n = 0; while (n < to) { o = (o << bits) | v; n += bits; } return o >> (n - to); };
const spread = (m, p) => p.reduce((a, i) => (a << 1) | (i < 0 ? 0 : (m >> i) & 1), 0);

export function colorLevels(n) {
  const [kind, bits, C, B] = COLORS[n], out = [];
  for (let v = 0; v < n; v++) {
    if (!kind) { out.push(rep(v, bits, 8)); continue; }
    const m = v & ((1 << bits) - 1), D = v >> bits, A = m & 1 ? 0x1ff : 0;
    const T = (D * C + spread(m, B)) ^ A;
    out.push((A & 0x80) | (T >> 2));
  }
  return { kind, bits, values: out };
}
export function weightLevels(n) {
  const [kind, bits, C, B] = WEIGHTS[n], out = [];
  for (let v = 0; v < n; v++) {
    let T;
    if (!kind) T = rep(v, bits, 6);
    else if (!bits) T = (kind === 1 ? [0, 32, 63] : [0, 16, 32, 47, 63])[v];
    else {
      const m = v & ((1 << bits) - 1), D = v >> bits, A = m & 1 ? 0x7f : 0;
      T = (D * C + spread(m, B)) ^ A;
      T = (A & 0x20) | (T >> 2);
    }
    out.push(T > 32 ? T + 1 : T);
  }
  return { kind, bits, values: out };
}

// Bits `count` values of a kind take.
export const runBits = ({ kind, bits }, count) => count * bits + (kind === 1 ? Math.ceil((8 * count) / 5) : kind === 2 ? Math.ceil((7 * count) / 3) : 0);

// The 11-bit mode of a 4x4 grid of weights.
export function blockMode(levels, dual) {
  const order = [2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32], i = order.indexOf(levels);
  const H = i >= 6 ? 1 : 0, R = (i % 6) + 2;
  return ((dual ? 1 : 0) << 10) | (H << 9) | (2 << 5) | ((R & 1) << 4) | (R >> 1);
}

// The ways a block may be written: [weight levels, endpoint levels, dual].
export const MODES = {
  3: [[16, 192, 0], [12, 256, 0], [4, 160, 1], [5, 48, 1]],
  4: [[8, 192, 0], [12, 96, 0], [16, 48, 0], [4, 48, 1], [3, 128, 1]],
};

export function modeOf([w, c, dual], channels) {
  const W = weightLevels(w), C = colorLevels(c);
  const wbits = runBits(W, dual ? 32 : 16), cbits = runBits(C, channels * 2);
  return { w, c, dual: !!dual, W, C, wbits, cbits, mode: blockMode(w, dual), cem: channels === 4 ? 12 : 8, room: 128 - 17 - wbits - (dual ? 2 : 0) };
}
