// The simulation's own hypot, atan2, sin, cos, log and exp.
//
// The language leaves these to each JavaScript engine ("implementation-
// approximated"), and the engines round them differently: on the simulation's
// own arguments V8, JavaScriptCore and SpiderMonkey disagree in the last
// digit on a third of hypot calls, and V8 itself changed atan2, sin, cos, log
// and exp between Node 26 and Node 27. A last digit is enough to draw another
// Daily snap, so a Daily keyed in Node was not the Daily a browser drew
// (measured: another snap somewhere on 17 of 225 Dailies in WebKit, 22 in
// Firefox). Everything here is written with + - * / and the square root
// alone, which IEEE 754 and the language fix to the last bit, so every
// engine gets the same numbers.
//
// Nothing in qb/js/sim may use the engine's versions of these, or its power
// function or operator, or any other approximated function:
// scripts/qb-sim-math.test.js (in verify) fails on one, and holds these six
// to recorded bits. scripts/qb-sim/engines-check.mjs draws the Daily in
// Chromium, WebKit and Firefox and compares it with Node's.
//
// The methods are the ones V8 used when this was written (through Node 26),
// so the Daily did not move when the simulation changed over:
//   hypot     V8's own for two arguments: scale by the larger, sum the
//             squares with Kahan's correction, square root, scale back
//   the rest  fdlibm 5.3 (e_rem_pio2.c, k_rem_pio2.c, k_sin.c, k_cos.c,
//             s_atan.c, e_atan2.c, e_log.c, e_exp.c), Copyright (C) 1993 by
//             Sun Microsystems, Inc.: "Permission to use, copy, modify, and
//             distribute this software is freely granted, provided that this
//             notice is preserved."
// Changing a method here, even to a more accurate one, redraws the Daily.
//
// Every constant is written in the fewest digits that read back as the same
// double: the language promises only a literal's first 20 significant digits.

const f64 = new Float64Array(1);
const u32 = new Uint32Array(f64.buffer);
// Which half of a double's bits comes first in memory (the machine's byte order).
f64[0] = 1;
const HI = u32[1] === 0x3ff00000 ? 1 : 0;
const LO = 1 - HI;
const hiWord = (x) => ((f64[0] = x), u32[HI] | 0);
const loWord = (x) => ((f64[0] = x), u32[LO]);
const withHiWord = (x, h) => ((f64[0] = x), (u32[HI] = h), f64[0]);
const fromWords = (h, l) => ((u32[HI] = h), (u32[LO] = l), f64[0]);
// These three are exact in every engine.
const sqrt = Math.sqrt;
const floor = Math.floor;
const abs = Math.abs;

// V8 scales both by the larger, sums the two squares with Kahan's correction
// (nothing to correct with only two) and scales the root back. The larger
// one scaled is exactly 1, so that is the root of 1 + (smaller / larger)^2,
// times the larger: the same operations on the same doubles, one division.
// Kept this small so every engine inlines it: it is called 30 million times
// a Daily.
export function hypot(x, y) {
  x = abs(x);
  y = abs(y);
  const max = x > y ? x : y;
  const r = (x > y ? y : x) / max;
  const h = sqrt(1 + r * r) * max;
  if (h === h) return h;
  // Not a number: both zero (0), an infinity (which wins over a NaN), or a NaN.
  return x === Infinity || y === Infinity ? Infinity : x !== x || y !== y ? NaN : 0;
}

// ---------------------------------------------------------------- sin, cos

const S1 = -0.16666666666666632;
const S2 = 0.00833333333332249;
const S3 = -0.0001984126982985795;
const S4 = 0.0000027557313707070068;
const S5 = -2.5050760253406863e-8;
const S6 = 1.58969099521155e-10;
// sin(x + y) for |x| up to pi/4, y the tail of x (iy 0: y is 0).
function kernelSin(x, y, iy) {
  const ix = hiWord(x) & 0x7fffffff;
  if (ix < 0x3e400000 && (x | 0) === 0) return x;
  const z = x * x;
  const v = z * x;
  const r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)));
  if (iy === 0) return x + v * (S1 + z * r);
  return x - (z * (0.5 * y - v * r) - y - v * S1);
}

const C1 = 0.0416666666666666;
const C2 = -0.001388888888887411;
const C3 = 0.00002480158728947673;
const C4 = -2.7557314351390663e-7;
const C5 = 2.087572321298175e-9;
const C6 = -1.1359647557788195e-11;
// cos(x + y) for |x| up to pi/4, y the tail of x.
function kernelCos(x, y) {
  const ix = hiWord(x) & 0x7fffffff;
  if (ix < 0x3e400000 && (x | 0) === 0) return 1;
  const z = x * x;
  const r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
  if (ix < 0x3fd33333) return 1 - (0.5 * z - (z * r - x * y));
  const qx = ix > 0x3fe90000 ? 0.28125 : fromWords(ix - 0x00200000, 0);
  const iz = 0.5 * z - qx;
  const a = 1 - qx;
  return a - (iz - (z * r - x * y));
}

const INVPIO2 = 0.6366197723675814;
const PIO2_1 = 1.5707963267341256;
const PIO2_1T = 6.077100506506192e-11;
const PIO2_2 = 6.077100506303966e-11;
const PIO2_2T = 2.0222662487959506e-21;
const PIO2_3 = 2.0222662487111665e-21;
const PIO2_3T = 8.4784276603689e-32;
// The high words of n * pi/2, n = 1 to 32.
const NPIO2_HW = [
  0x3ff921fb, 0x400921fb, 0x4012d97c, 0x401921fb, 0x401f6a7a, 0x4022d97c, 0x4025fdbb, 0x402921fb,
  0x402c463a, 0x402f6a7a, 0x4031475c, 0x4032d97c, 0x40346b9c, 0x4035fdbb, 0x40378fdb, 0x403921fb,
  0x403ab41b, 0x403c463a, 0x403dd85a, 0x403f6a7a, 0x40407e4c, 0x4041475c, 0x4042106c, 0x4042d97c,
  0x4043a28c, 0x40446b9c, 0x404534ac, 0x4045fdbb, 0x4046c6cb, 0x40478fdb, 0x404858eb, 0x404921fb,
];
// 2/pi in 24-bit pieces, for arguments past 2^19 * pi/2.
const TWO_OVER_PI = [
  0xa2f983, 0x6e4e44, 0x1529fc, 0x2757d1, 0xf534dd, 0xc0db62, 0x95993c, 0x439041, 0xfe5163, 0xabdebb, 0xc561b7,
  0x246e3a, 0x424dd2, 0xe00649, 0x2eea09, 0xd1921c, 0xfe1deb, 0x1cb129, 0xa73ee8, 0x8235f5, 0x2ebb44, 0x84e99c,
  0x7026b4, 0x5f7e41, 0x3991d6, 0x398353, 0x39f49c, 0x845f8b, 0xbdf928, 0x3b1ff8, 0x97ffde, 0x05980f, 0xef2f11,
  0x8b5a0a, 0x6d1f6d, 0x367ecf, 0x27cb09, 0xb74f46, 0x3f669e, 0x5fea2d, 0x7527ba, 0xc7ebe5, 0xf17b3d, 0x0739f7,
  0x8a5292, 0xea6bfb, 0x5fb11f, 0x8d5d08, 0x560330, 0x46fc7b, 0x6babf0, 0xcfbc20, 0x9af436, 0x1da9e3, 0x91615e,
  0xe61b08, 0x659985, 0x5f14a0, 0x68408d, 0xffd880, 0x4d7327, 0x310606, 0x1556ca, 0x73a8c9, 0x60e27b, 0xc08c6b,
];
// pi/2 in pieces of 33 bits or fewer.
const PIO2 = [
  1.570796251296997, 7.549789415861596e-8, 5.390302529957765e-15, 3.282003415807913e-22,
  1.270655753080676e-28, 1.2293330898111133e-36, 2.7337005381646456e-44, 2.1674168387780482e-51,
];
const TWO24 = 16777216;
const TWON24 = 5.960464477539063e-8;
// 2^n for a whole n from -1022 to 1023.
const pow2 = (n) => fromWords((1023 + n) << 20, 0);

// The remainder of a division by pi/2 comes back in these two (head and tail).
let y0 = 0;
let y1 = 0;

// For a huge argument, given as up to three 24-bit pieces `tx` scaled by
// 2^e0: its remainder by pi/2 into y0 and y1, and the quotient's last three bits.
const kf = new Float64Array(20);
const kfq = new Float64Array(20);
const kq = new Float64Array(20);
const kiq = new Int32Array(20);
function kernelRemPio2(tx, e0, nx) {
  const jk = 4;
  const jp = jk;
  const jx = nx - 1;
  let jv = ((e0 - 3) / 24) | 0;
  if (jv < 0) jv = 0;
  let q0 = e0 - 24 * (jv + 1);
  let j = jv - jx;
  const m = jx + jk;
  for (let i = 0; i <= m; i++, j++) kf[i] = j < 0 ? 0 : TWO_OVER_PI[j];
  for (let i = 0; i <= jk; i++) {
    let fw = 0;
    for (j = 0; j <= jx; j++) fw += tx[j] * kf[jx + i - j];
    kq[i] = fw;
  }
  let jz = jk;
  let z = 0;
  let n = 0;
  let ih = 0;
  for (;;) {
    // Distill q into 24-bit whole pieces.
    z = kq[jz];
    for (let i = 0, k = jz; k > 0; i++, k--) {
      const fw = (TWON24 * z) | 0;
      kiq[i] = (z - TWO24 * fw) | 0;
      z = kq[k - 1] + fw;
    }
    z *= pow2(q0);
    z -= 8 * floor(z * 0.125);
    n = z | 0;
    z -= n;
    ih = 0;
    if (q0 > 0) {
      const i = kiq[jz - 1] >> (24 - q0);
      n += i;
      kiq[jz - 1] -= i << (24 - q0);
      ih = kiq[jz - 1] >> (23 - q0);
    } else if (q0 === 0) ih = kiq[jz - 1] >> 23;
    else if (z >= 0.5) ih = 2;
    if (ih > 0) {
      n += 1;
      let carry = 0;
      for (let i = 0; i < jz; i++) {
        j = kiq[i];
        if (carry === 0) {
          if (j !== 0) {
            carry = 1;
            kiq[i] = 0x1000000 - j;
          }
        } else kiq[i] = 0xffffff - j;
      }
      if (q0 === 1) kiq[jz - 1] &= 0x7fffff;
      else if (q0 === 2) kiq[jz - 1] &= 0x3fffff;
      if (ih === 2) {
        z = 1 - z;
        if (carry !== 0) z -= pow2(q0);
      }
    }
    if (z !== 0) break;
    j = 0;
    for (let i = jz - 1; i >= jk; i--) j |= kiq[i];
    if (j !== 0) break;
    // Every piece past the first few is zero: more of 2/pi is needed.
    let k = 1;
    while (kiq[jk - k] === 0) k++;
    for (let i = jz + 1; i <= jz + k; i++) {
      kf[jx + i] = TWO_OVER_PI[jv + i];
      let fw = 0;
      for (j = 0; j <= jx; j++) fw += tx[j] * kf[jx + i - j];
      kq[i] = fw;
    }
    jz += k;
  }
  if (z === 0) {
    jz -= 1;
    q0 -= 24;
    while (kiq[jz] === 0) {
      jz--;
      q0 -= 24;
    }
  } else {
    z *= pow2(-q0);
    if (z >= TWO24) {
      const fw = (TWON24 * z) | 0;
      kiq[jz] = (z - TWO24 * fw) | 0;
      jz += 1;
      q0 += 24;
      kiq[jz] = fw;
    } else kiq[jz] = z | 0;
  }
  let fw = pow2(q0);
  for (let i = jz; i >= 0; i--) {
    kq[i] = fw * kiq[i];
    fw *= TWON24;
  }
  for (let i = jz; i >= 0; i--) {
    fw = 0;
    for (let k = 0; k <= jp && k <= jz - i; k++) fw += PIO2[k] * kq[i + k];
    kfq[jz - i] = fw;
  }
  fw = 0;
  for (let i = jz; i >= 0; i--) fw += kfq[i];
  y0 = ih === 0 ? fw : -fw;
  fw = kfq[0] - fw;
  for (let i = 1; i <= jz; i++) fw += kfq[i];
  y1 = ih === 0 ? fw : -fw;
  return n & 7;
}

const tx = new Float64Array(3);
// x = n * pi/2 + (y0 + y1), |y0 + y1| up to pi/4: returns n (its last bits).
function remPio2(x) {
  const hx = hiWord(x);
  const ix = hx & 0x7fffffff;
  if (ix <= 0x3fe921fb) {
    y0 = x;
    y1 = 0;
    return 0;
  }
  if (ix < 0x4002d97c) {
    // Under 3 pi/4: n is 1 or -1.
    if (hx > 0) {
      let z = x - PIO2_1;
      if (ix !== 0x3ff921fb) {
        y0 = z - PIO2_1T;
        y1 = z - y0 - PIO2_1T;
      } else {
        z -= PIO2_2;
        y0 = z - PIO2_2T;
        y1 = z - y0 - PIO2_2T;
      }
      return 1;
    }
    let z = x + PIO2_1;
    if (ix !== 0x3ff921fb) {
      y0 = z + PIO2_1T;
      y1 = z - y0 + PIO2_1T;
    } else {
      z += PIO2_2;
      y0 = z + PIO2_2T;
      y1 = z - y0 + PIO2_2T;
    }
    return -1;
  }
  if (ix <= 0x413921fb) {
    // Up to 2^19 * pi/2.
    let t = abs(x);
    const n = (t * INVPIO2 + 0.5) | 0;
    let r = t - n * PIO2_1;
    let w = n * PIO2_1T;
    if (n < 32 && ix !== NPIO2_HW[n - 1]) {
      y0 = r - w;
    } else {
      const j = ix >> 20;
      y0 = r - w;
      let i = j - ((hiWord(y0) >> 20) & 0x7ff);
      if (i > 16) {
        t = r;
        w = n * PIO2_2;
        r = t - w;
        w = n * PIO2_2T - (t - r - w);
        y0 = r - w;
        i = j - ((hiWord(y0) >> 20) & 0x7ff);
        if (i > 49) {
          t = r;
          w = n * PIO2_3;
          r = t - w;
          w = n * PIO2_3T - (t - r - w);
          y0 = r - w;
        }
      }
    }
    y1 = r - y0 - w;
    if (hx < 0) {
      y0 = -y0;
      y1 = -y1;
      return -n;
    }
    return n;
  }
  // Huge: |x| as three 24-bit pieces scaled by 2^e0.
  const e0 = (ix >> 20) - 1046;
  let z = fromWords(ix - (e0 << 20), loWord(x));
  for (let i = 0; i < 2; i++) {
    tx[i] = z | 0;
    z = (z - tx[i]) * TWO24;
  }
  tx[2] = z;
  let nx = 3;
  while (tx[nx - 1] === 0) nx--;
  const n = kernelRemPio2(tx, e0, nx);
  if (hx < 0) {
    y0 = -y0;
    y1 = -y1;
    return -n;
  }
  return n;
}

export function sin(x) {
  const ix = hiWord(x) & 0x7fffffff;
  if (ix <= 0x3fe921fb) return kernelSin(x, 0, 0);
  if (ix >= 0x7ff00000) return NaN;
  switch (remPio2(x) & 3) {
    case 0:
      return kernelSin(y0, y1, 1);
    case 1:
      return kernelCos(y0, y1);
    case 2:
      return -kernelSin(y0, y1, 1);
    default:
      return -kernelCos(y0, y1);
  }
}

export function cos(x) {
  const ix = hiWord(x) & 0x7fffffff;
  if (ix <= 0x3fe921fb) return kernelCos(x, 0);
  if (ix >= 0x7ff00000) return NaN;
  switch (remPio2(x) & 3) {
    case 0:
      return kernelCos(y0, y1);
    case 1:
      return -kernelSin(y0, y1, 1);
    case 2:
      return -kernelCos(y0, y1);
    default:
      return kernelSin(y0, y1, 1);
  }
}

// ------------------------------------------------------------------- atan2

const ATAN_HI = [0.4636476090008061, 0.7853981633974483, 0.982793723247329, 1.5707963267948966];
const ATAN_LO = [2.2698777452961687e-17, 3.061616997868383e-17, 1.3903311031230998e-17, 6.123233995736766e-17];
const AT0 = 0.3333333333333293;
const AT1 = -0.19999999999876483;
const AT2 = 0.14285714272503466;
const AT3 = -0.11111110405462356;
const AT4 = 0.09090887133436507;
const AT5 = -0.0769187620504483;
const AT6 = 0.06661073137387531;
const AT7 = -0.058335701337905735;
const AT8 = 0.049768779946159324;
const AT9 = -0.036531572744216916;
const AT10 = 0.016285820115365782;
function atan(x) {
  const hx = hiWord(x);
  const ix = hx & 0x7fffffff;
  if (ix >= 0x44100000) {
    if (ix > 0x7ff00000 || (ix === 0x7ff00000 && loWord(x) !== 0)) return NaN;
    return hx > 0 ? ATAN_HI[3] + ATAN_LO[3] : -ATAN_HI[3] - ATAN_LO[3];
  }
  let id;
  if (ix < 0x3fdc0000) {
    if (ix < 0x3e200000) return x;
    id = -1;
  } else {
    x = abs(x);
    if (ix < 0x3ff30000) {
      if (ix < 0x3fe60000) {
        id = 0;
        x = (2 * x - 1) / (2 + x);
      } else {
        id = 1;
        x = (x - 1) / (x + 1);
      }
    } else if (ix < 0x40038000) {
      id = 2;
      x = (x - 1.5) / (1 + 1.5 * x);
    } else {
      id = 3;
      x = -1 / x;
    }
  }
  let z = x * x;
  const w = z * z;
  const s1 = z * (AT0 + w * (AT2 + w * (AT4 + w * (AT6 + w * (AT8 + w * AT10)))));
  const s2 = w * (AT1 + w * (AT3 + w * (AT5 + w * (AT7 + w * AT9))));
  if (id < 0) return x - x * (s1 + s2);
  z = ATAN_HI[id] - (x * (s1 + s2) - ATAN_LO[id] - x);
  return hx < 0 ? -z : z;
}

const TINY = 1.0e-300;
const PI_O_4 = 0.7853981633974483;
const PI_O_2 = 1.5707963267948966;
const PI = 3.141592653589793;
const PI_LO = 1.2246467991473532e-16;
const RATIO_MIN = 1.734723475976807e-18; // 2^-59
const RATIO_MAX = 576460752303423500; // 2^59
// The simulation calls this 9 million times a Daily, nearly always with two
// ordinary numbers. Those take the short way: `atan2Any` below with the
// cases that can't happen left out (a ratio in this range means neither is
// zero, infinite or NaN, and that the two are within 2^60 of each other),
// and `atan` above written into it with its branches taken on the value
// itself (each threshold on the high word is an exact double). Nothing is
// read back out of memory and nothing else is called.
export function atan2(y, x) {
  let t = abs(y / x);
  if (!(t > RATIO_MIN && t < RATIO_MAX) || x === 1) return atan2Any(y, x);
  let id;
  if (t < 0.4375) {
    id = -1;
    // (Under 2^-29 the arctangent is the ratio itself.)
    if (t < 1.862645149230957e-9) return x > 0 ? (y > 0 ? t : -t) : y > 0 ? PI - (t - PI_LO) : t - PI_LO - PI;
  } else if (t < 1.1875) {
    if (t < 0.6875) {
      id = 0;
      t = (2 * t - 1) / (2 + t);
    } else {
      id = 1;
      t = (t - 1) / (t + 1);
    }
  } else if (t < 2.4375) {
    id = 2;
    t = (t - 1.5) / (1 + 1.5 * t);
  } else {
    id = 3;
    t = -1 / t;
  }
  const z = t * t;
  const w = z * z;
  const s1 = z * (AT0 + w * (AT2 + w * (AT4 + w * (AT6 + w * (AT8 + w * AT10)))));
  const s2 = w * (AT1 + w * (AT3 + w * (AT5 + w * (AT7 + w * AT9))));
  const a = id < 0 ? t - t * (s1 + s2) : ATAN_HI[id] - (t * (s1 + s2) - ATAN_LO[id] - t);
  if (x > 0) return y > 0 ? a : -a;
  return y > 0 ? PI - (a - PI_LO) : a - PI_LO - PI;
}

function atan2Any(y, x) {
  f64[0] = x;
  const hx = u32[HI] | 0;
  const lx = u32[LO];
  f64[0] = y;
  const hy = u32[HI] | 0;
  const ly = u32[LO];
  const ix = hx & 0x7fffffff;
  const iy = hy & 0x7fffffff;
  if ((ix | ((lx | -lx) >>> 31)) > 0x7ff00000 || (iy | ((ly | -ly) >>> 31)) > 0x7ff00000) return NaN;
  if (((hx - 0x3ff00000) | lx) === 0) return atan(y);
  // 2 * (x is negative) + (y is negative).
  let m = ((hy >> 31) & 1) | ((hx >> 30) & 2);
  if ((iy | ly) === 0) return m < 2 ? y : m === 2 ? PI + TINY : -PI - TINY;
  if ((ix | lx) === 0) return hy < 0 ? -PI_O_2 - TINY : PI_O_2 + TINY;
  if (ix === 0x7ff00000) {
    if (iy === 0x7ff00000) return m === 0 ? PI_O_4 + TINY : m === 1 ? -PI_O_4 - TINY : m === 2 ? 3 * PI_O_4 + TINY : -3 * PI_O_4 - TINY;
    return m === 0 ? 0 : m === 1 ? -0 : m === 2 ? PI + TINY : -PI - TINY;
  }
  if (iy === 0x7ff00000) return hy < 0 ? -PI_O_2 - TINY : PI_O_2 + TINY;
  const k = (iy - ix) >> 20;
  let z;
  if (k > 60) {
    z = PI_O_2 + 0.5 * PI_LO;
    m &= 1;
  } else if (hx < 0 && k < -60) z = 0;
  else z = atan(abs(y / x));
  switch (m) {
    case 0:
      return z;
    case 1:
      return -z;
    case 2:
      return PI - (z - PI_LO);
    default:
      return z - PI_LO - PI;
  }
}

// --------------------------------------------------------------------- log

const LN2_HI = 0.6931471803691238;
const LN2_LO = 1.9082149292705877e-10;
const TWO54 = 18014398509481984;
const LG1 = 0.6666666666666735;
const LG2 = 0.3999999999940942;
const LG3 = 0.2857142874366239;
const LG4 = 0.22222198432149784;
const LG5 = 0.1818357216161805;
const LG6 = 0.15313837699209373;
const LG7 = 0.14798198605116586;
export function log(x) {
  let hx = hiWord(x);
  const lx = loWord(x);
  let k = 0;
  if (hx < 0x00100000) {
    if (((hx & 0x7fffffff) | lx) === 0) return -Infinity;
    if (hx < 0) return NaN;
    // Subnormal: scaled up.
    k -= 54;
    x *= TWO54;
    hx = hiWord(x);
  }
  if (hx >= 0x7ff00000) return x + x;
  k += (hx >> 20) - 1023;
  hx &= 0x000fffff;
  let i = (hx + 0x95f64) & 0x100000;
  x = withHiWord(x, hx | (i ^ 0x3ff00000));
  k += i >> 20;
  const f = x - 1;
  if ((0x000fffff & (2 + hx)) < 3) {
    if (f === 0) return k === 0 ? 0 : k * LN2_HI + k * LN2_LO;
    const R = f * f * (0.5 - 0.33333333333333333 * f);
    return k === 0 ? f - R : k * LN2_HI - (R - k * LN2_LO - f);
  }
  const s = f / (2 + f);
  const z = s * s;
  i = hx - 0x6147a;
  const w = z * z;
  const j = 0x6b851 - hx;
  const t1 = w * (LG2 + w * (LG4 + w * LG6));
  const t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
  i |= j;
  const R = t2 + t1;
  if (i > 0) {
    const hfsq = 0.5 * f * f;
    return k === 0 ? f - (hfsq - s * (hfsq + R)) : k * LN2_HI - (hfsq - (s * (hfsq + R) + k * LN2_LO) - f);
  }
  return k === 0 ? f - s * (f - R) : k * LN2_HI - (s * (f - R) - k * LN2_LO - f);
}

// --------------------------------------------------------------------- exp

const O_THRESHOLD = 709.782712893384;
const U_THRESHOLD = -745.1332191019411;
const INVLN2 = 1.4426950408889634;
const TWOM1000 = 9.332636185032189e-302;
const TWO1023 = 8.98846567431158e307;
const P1 = 0.16666666666666602;
const P2 = -0.0027777777777015593;
const P3 = 0.00006613756321437934;
const P4 = -0.0000016533902205465252;
const P5 = 4.1381367970572385e-8;
export function exp(x) {
  let hx = hiWord(x);
  const xsb = (hx >>> 31) & 1;
  hx &= 0x7fffffff;
  if (hx >= 0x40862e42) {
    if (hx >= 0x7ff00000) {
      if (((hx & 0xfffff) | loWord(x)) !== 0) return NaN;
      return xsb === 0 ? x : 0;
    }
    if (x > O_THRESHOLD) return Infinity;
    if (x < U_THRESHOLD) return 0;
  }
  // (V8 answers exp(1) with e itself.)
  if (x === 1) return 2.718281828459045;
  let hi = 0;
  let lo = 0;
  let k = 0;
  if (hx > 0x3fd62e42) {
    if (hx < 0x3ff0a2b2) {
      hi = x - (xsb ? -LN2_HI : LN2_HI);
      lo = xsb ? -LN2_LO : LN2_LO;
      k = 1 - xsb - xsb;
    } else {
      k = (INVLN2 * x + (xsb ? -0.5 : 0.5)) | 0;
      hi = x - k * LN2_HI;
      lo = k * LN2_LO;
    }
    x = hi - lo;
  } else if (hx < 0x3e300000) return 1 + x;
  const t = x * x;
  const twopk = k >= -1021 ? pow2(k) : pow2(k + 1000);
  const c = x - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  if (k === 0) return 1 - ((x * c) / (c - 2) - x);
  const y = 1 - (lo - (x * c) / (2 - c) - hi);
  if (k >= -1021) return k === 1024 ? y * 2 * TWO1023 : y * twopk;
  return y * twopk * TWOM1000;
}
