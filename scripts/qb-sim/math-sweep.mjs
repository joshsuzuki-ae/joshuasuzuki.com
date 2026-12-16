// The simulation's six functions (qb/js/sim/math.js) off their pins: seeded
// arguments by the hundred thousand, and one digest of every result's bits.
// The pins hold the six on 4,291 arguments; every future Daily's arguments
// are somewhere else, and this holds them there. Three kinds of argument:
//   bits  every one of a double's 64 bits at random: the whole range, with
//         subnormals, infinities and NaNs, most of it huge or tiny
//   span  spread evenly over the span where the function does its work
//         (sines of angles up to two million radians, exponentials from
//         underflow to overflow)
//   sim   the ranges the simulation uses (yards, yards a second, angles,
//         dice), with zeros of both signs
// Everything here is whole-number arithmetic and exact double arithmetic, so
// the arguments and the digest are the same in every engine. No Node
// imports: scripts/qb-sim-math.test.js runs it in verify, and
// engines-page.mjs in each browser.
export const KINDS = ["bits", "span", "sim"];

const view = new DataView(new ArrayBuffer(8));
const fromBits = (hi, lo) => (view.setUint32(0, hi), view.setUint32(4, lo), view.getFloat64(0));

// A stream of 32-bit whole numbers from a seed.
function stream(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}

// What the simulation gives each function (measured on its own draws):
// `zeros` in 256 are zero; half the rest are spread evenly under `under` (a
// power of two), the other half evenly over the powers of two from 2^lo to
// 2^hi; `signed` ones take either sign.
const SIM = {
  hypot: { zeros: 32, under: 128, lo: -60, hi: 11, signed: true },
  atan2: { zeros: 32, under: 128, lo: -60, hi: 11, signed: true },
  sin: { zeros: 0, under: 8, lo: -30, hi: 3, signed: true },
  cos: { zeros: 0, under: 8, lo: -30, hi: 3, signed: true },
  log: { zeros: 0, under: 1, lo: -40, hi: 0, signed: false },
  exp: { zeros: 0, under: 4, lo: -30, hi: 2, signed: true },
};
// "span": evenly under this (a power of two), either sign (log: positive).
const SPAN = { hypot: 1048576, atan2: 1048576, sin: 2097152, cos: 2097152, log: 1048576, exp: 1024 };
const TWO_ARGUMENTS = { hypot: true, atan2: true };

function spanValue(next, name) {
  const r = next();
  const v = ((next() >>> 11) * 4294967296 + next()) * (SPAN[name] / 9007199254740992);
  return name !== "log" && (r & 1) === 1 ? -v : v;
}

function simValue(next, spec) {
  const r = next();
  const negative = spec.signed && (r & 1) === 1;
  let v;
  if (((r >>> 1) & 0xff) < spec.zeros) v = 0;
  else if ((r & 0x200) !== 0) v = ((next() >>> 11) * 4294967296 + next()) * (spec.under / 9007199254740992);
  else v = fromBits(((1023 + spec.lo + (next() % (spec.hi - spec.lo))) << 20) | (next() >>> 12), next());
  return negative ? -v : v;
}

// Calls `each(a, b)` with `n` seeded arguments for `name` (`b` is undefined
// for the four that take one).
export function sweep(name, kind, seed, n, each) {
  const next = stream(seed);
  const two = TWO_ARGUMENTS[name] === true;
  const spec = SIM[name];
  for (let i = 0; i < n; i++) {
    if (kind === "bits") {
      const a = fromBits(next(), next());
      each(a, two ? fromBits(next(), next()) : undefined);
    } else if (kind === "span") {
      const a = spanValue(next, name);
      each(a, two ? spanValue(next, name) : undefined);
    } else {
      const a = simValue(next, spec);
      each(a, two ? simValue(next, spec) : undefined);
    }
  }
}

// One digest (16 hex digits) of the bits of `fn`'s results on a sweep. Any
// NaN counts as the one NaN; -0 is not 0.
export function sweepDigest(fn, name, kind, seed, n) {
  let h1 = 2166136261;
  let h2 = 0x9e3779b9;
  const two = TWO_ARGUMENTS[name] === true;
  sweep(name, kind, seed, n, (a, b) => {
    const r = two ? fn(a, b) : fn(a);
    let hi = 0x7ff80000;
    let lo = 0;
    if (r === r) {
      view.setFloat64(0, r);
      hi = view.getUint32(0);
      lo = view.getUint32(4);
    }
    h1 = Math.imul(h1 ^ hi, 16777619);
    h1 = Math.imul(h1 ^ lo, 16777619);
    h2 = Math.imul((h2 ^ lo) + ((h2 << 5) | (h2 >>> 27)), 0x85ebca6b);
    h2 = Math.imul((h2 ^ hi) + ((h2 << 7) | (h2 >>> 25)), 0xc2b2ae35);
  });
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

// The sweep verify holds: this seed, this many arguments of each kind for
// each function (4.5 million results), and the digests recorded when every
// one of these results was Node 22's own Math's, bit for bit (the same
// comparison ran on 18 billion more, with no difference). Like the pins they
// are never recorded again: a digest that moves means the Daily is redrawn.
export const HELD = {
  seed: 20261213,
  n: 250000,
  digests: {
    hypot: { bits: "848023e44d8eeddb", span: "645624537346d7a1", sim: "8e8039947cc81c5a" },
    atan2: { bits: "36c797a6ee971a26", span: "7574f39028888a24", sim: "80a3626783bd8813" },
    sin: { bits: "140c7a618684cbb8", span: "d44ac8f57812a351", sim: "2d818ebbd6e3a4f6" },
    cos: { bits: "7b765ccbe39bf304", span: "c0cf7e6df947f184", sim: "f71bf9034bb4dc1b" },
    log: { bits: "c3e2e96612d7084b", span: "3fd541b9ff301c48", sim: "d34da4a443e4b4a0" },
    exp: { bits: "7b0d7a8ce91d4582", span: "4c6aebc1a5899f93", sim: "90968694dd62ac5b" },
  },
};

// The held sweep against `math` (an object with the six): the digests that
// are not the recorded ones, as "name kind".
export function checkHeldSweep(math) {
  const wrong = [];
  for (const name of Object.keys(HELD.digests)) {
    for (const kind of KINDS) {
      if (sweepDigest(math[name], name, kind, HELD.seed, HELD.n) !== HELD.digests[name][kind]) wrong.push(`${name} ${kind}`);
    }
  }
  return { digests: Object.keys(HELD.digests).length * KINDS.length, results: Object.keys(HELD.digests).length * KINDS.length * HELD.n, wrong };
}
