// Collision capsules fitted to the three glTF builds. Used by the solvers
// and by the penetration measure.
import { SIDES } from "./rig.js";
import { add, sub, mul, mix, dot, len } from "./math.js";
import { v3, set3, addTo, subTo, mulTo, mixTo, segSegTo } from "./scratch.js";

const ST = [0.5, 0.5], t1 = v3(), t2 = v3(), t3 = v3();

const REST = { 1: [0, 1.135, 0], 3: [0, 1.311, -0.027], 4: [0, 1.383, -0.036], 6: [0, 1.904, 0.047] };
// Horizontal capsule across the trunk, given in rest space.
const across = (name, bone, y, half, zc, r, group = "core") => {
  const o = REST[bone], h = Math.max(0.01, half - r);
  return { name, group, bone, bone2: bone, a: [-h, y - o[1], zc - o[2]], b: [h, y - o[1], zc - o[2]], r };
};

function fit(t) {
  const caps = [
    across("hips", 1, 1.13, t.hips[0], t.hips[1], t.hips[2]),
    across("belly", 3, t.bellyY, t.belly[0], t.belly[1], t.belly[2]),
    across("chest", 4, 1.5, t.chest[0], t.chest[1], t.chest[2]),
    across("pads", 4, 1.68, t.pads[0], t.pads[1], t.pads[2]),
    { name: "head", group: "head", bone: 6, bone2: 6, a: [0, 0.04, 0.02], b: [0, 0.02, 0.08], r: 0.135 },
  ];
  for (const S of SIDES) {
    const side = S.s, fore = (A, C, u, v) => ({ bone: A, bone2: C, u, v, seg: true });
    caps.push(
      { name: `uarm_${side}`, group: "arm", side: S.i, ...fore(S.arm.a, S.arm.b, 0.3, 1), r: t.uarm },
      { name: `farm_${side}`, group: "arm", side: S.i, ...fore(S.arm.b, S.arm.c, 0, 0.95), r: t.farm },
      { name: `hand_${side}`, group: "hand", side: S.i, bone: S.hand, bone2: S.hand, a: mul(S.handDir, 0.04), b: mul(S.handDir, 0.14), r: 0.04 },
      { name: `thigh_${side}`, group: "leg", side: S.i, ...fore(S.leg.a, S.leg.b, 0.2, 1), r: t.thigh },
      { name: `shin_${side}`, group: "leg", side: S.i, ...fore(S.leg.b, S.leg.c, 0, 1), r: t.shin },
      { name: `foot_${side}`, group: "leg", side: S.i, bone: S.foot, bone2: S.foot, a: [0, -0.055, -0.03], b: [0, -0.06, 0.2], r: 0.05 },
    );
  }
  return caps;
}

const slim = { hips: [0.2, 0.015, 0.135], bellyY: 1.32, belly: [0.2, 0.035, 0.14], chest: [0.24, 0.03, 0.17], pads: [0.34, 0.015, 0.13], uarm: 0.072, farm: 0.048, thigh: 0.11, shin: 0.07 };
export const SHAPES = {
  receiver: fit(slim),
  quarterback: fit({ ...slim, belly: [0.21, 0.04, 0.145] }),
  lineman: fit({ hips: [0.23, 0.02, 0.165], bellyY: 1.3, belly: [0.26, 0.08, 0.225], chest: [0.27, 0.045, 0.24], pads: [0.37, 0.01, 0.17], uarm: 0.105, farm: 0.072, thigh: 0.14, shin: 0.095 }),
};
// Front and back depth and half width of the trunk, in rest units.
export const GIRTH = {
  receiver: { front: 0.19, back: 0.13, half: 0.21, chestFront: 0.2, padHalf: 0.36 },
  quarterback: { front: 0.2, back: 0.13, half: 0.22, chestFront: 0.2, padHalf: 0.36 },
  lineman: { front: 0.32, back: 0.18, half: 0.27, chestFront: 0.3, padHalf: 0.4 },
};

// World capsules of a pose.
export function capsules(pose, out = []) {
  const S = SHAPES[pose.build];
  for (let i = 0; i < S.length; i++) {
    const c = S[i], o = out[i] || (out[i] = { name: c.name, group: c.group, side: c.side });
    if (c.seg) { const A = pose.p[c.bone], C = pose.p[c.bone2]; o.a = mix(A, C, c.u); o.b = mix(A, C, c.v); }
    else { o.a = pose.at(c.bone, c.a); o.b = pose.at(c.bone2, c.b); }
    o.r = c.r * pose.k;
  }
  return out;
}

// Depth of overlap (positive = inside) and the normal pushing `c1` out of `c2`.
export function overlap(c1, c2) {
  segSegTo(ST, c1.a, c1.b, c2.a, c2.b);
  const s = ST[0], t = ST[1];
  const p = mix(c1.a, c1.b, s), q = mix(c2.a, c2.b, t), d = subTo(t1, p, q), l = len(d);
  return { depth: c1.r + c2.r - l, n: l > 1e-6 ? mul(d, 1 / l) : [0, 0, 1], p, q, s, t };
}
// The same without the normal, in an object the next call writes over.
const NOW = { depth: 0.5, l: 0.5, p: v3(), q: v3(), s: 0.5, t: 0.5 };
export function overlapNow(c1, c2) {
  segSegTo(ST, c1.a, c1.b, c2.a, c2.b);
  NOW.s = ST[0]; NOW.t = ST[1];
  const d = subTo(t1, mixTo(NOW.p, c1.a, c1.b, NOW.s), mixTo(NOW.q, c2.a, c2.b, NOW.t));
  NOW.l = len(d); NOW.depth = c1.r + c2.r - NOW.l;
  return NOW;
}

// Pushes a sphere at `p` with radius r out of every capsule passing `keep`.
export function pushOut(p, r, caps, keep, iters = 3) {
  let at = p;
  for (let it = 0; it < iters; it++) {
    let moved = false;
    for (const c of caps) {
      if (keep && !keep(c)) continue;
      const ab = subTo(t1, c.b, c.a), L = dot(ab, ab);
      const t = L > 1e-10 ? Math.min(1, Math.max(0, dot(subTo(t2, at, c.a), ab) / L)) : 0;
      const q = addTo(t2, c.a, mulTo(t2, ab, t)), d = subTo(t3, at, q), l = len(d), R = c.r + r;
      if (l < R) { at = add(q, mulTo(t3, l > 1e-6 ? mulTo(t3, d, 1 / l) : set3(t3, 0, 0, 1), R)); moved = true; }
    }
    if (!moved) break;
  }
  return at;
}

// Deepest overlap between two bodies' capsules.
export function deepest(A, Bc, keep) {
  let depth = -Infinity, a = null, b = null;
  for (const x of A) for (const y of Bc) {
    if (keep && !keep(x, y)) continue;
    const o = overlapNow(x, y);
    if (o.depth > depth) { depth = o.depth; a = x; b = y; }
  }
  return a ? { ...overlap(a, b), a, b } : { depth: -Infinity, n: [0, 0, 1], a: null, b: null };
}
