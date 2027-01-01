// Who stands how before the snap. The choice of stance follows the same
// rules the game has always used (position, alignment, depth, whether the
// quarterback is under center), so nothing a quarterback reads off a stance
// changes and nothing new gives a call away. Within a stance each player
// has his own build of it.
import { clamp, smooth } from "../../locomotion/math.js";
import { makeFK, newPose } from "../../skeleton.js";
import { PX, PY, PZ, YAW, TWIST, LEAN, ARCH, SIDE, ROLL, LOOK, NOD, TILT, SHRUG, REACH, SINK, F0, FN, FX, FZ, FYAW, HEEL, TOE, KNEE, DOWN, A0, AN, HX, EX, DX, NX, GRIP, CURL, PIN, newSpec, pose, arm, liftArms } from "./body.js";

// Number in [-1, 1] fixed by a seed and a slot.
export function jit(seed, slot) {
  let x = Math.imul((seed | 0) ^ Math.imul(slot + 1, 0x9e3779b1), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  x ^= x >>> 16;
  return ((x >>> 0) / 4294967296) * 2 - 1;
}
const DEG = 180 / Math.PI;
const pick = (seed, slot, n) => Math.min(n - 1, Math.floor((jit(seed, slot) * 0.5 + 0.5) * n));

// What stays the same for one play.
export function playSeed(s) {
  return (Math.round((s.los || 0) * 10) * 131 + Math.round((s.ballX || 0) * 10) * 17 + (s.down || 0) * 7919 + Math.round((s.togo || 0) * 4) * 104729) | 0;
}

// The stance for player p standing at (x, y). `at` answers where the
// quarterback and the offense's tight ends lined up: { qbUnder, teL, teR }.
// Returns { role, kind, inside } with inside +1 when the ball is to his left.
export function classify(p, s, x, y, at) {
  const dx = Math.abs(x - s.ballX), depth = y - s.los, O = p.side === "O";
  const inside = O ? (x < s.ballX ? -1 : 1) : x < s.ballX ? 1 : -1;
  const is = (role, kind) => ({ role, kind, inside, offense: O });
  if (p.pos === "OL") {
    if (p.label === "C") return is("center", "three");
    if (p.label === "LT" || p.label === "RT") return is("tackle", "two");
    return is("guard", "three");
  }
  if ((p.pos === "RB" || p.pos === "FB") && dx <= 3.5) {
    if (p.pos === "FB" && at.qbUnder && dx < 0.6) return is("fullback3", "three");
    if (p.pos === "FB") return is("fullback", "rb");
    return is(y <= s.los - 6 ? "tailback" : "back", "rb");
  }
  if (p.pos === "TE") {
    if (dx < 4.5 && y > s.los - 1) return at.qbUnder ? is("tight3", "three") : is("tight2", "two");
    if (dx < 6) return is("wing", "two");
    return is("split", "wr");
  }
  if (O) return is(y > s.los - 1 ? "wide" : "flanker", "wr");
  if (p.pos === "DL") return is(p.role === "RDT" || dx < 1.6 ? "nose" : "dtackle", "three");
  if (p.pos === "EDGE") {
    let down = false;
    if (Math.abs(depth) < 1.6) {
      const mine = x < s.ballX ? at.teL : at.teR;
      down = at.teL && at.teR ? true : at.teL || at.teR ? !mine : p.role === "RE";
    }
    return down ? is("edge3", "three") : is("edge2", "lb");
  }
  if (p.pos === "LB") return is(Math.abs(depth) < 2.5 ? "mug" : "backer", "lb");
  if (p.pos === "S" && p.role !== "DIME") return is(depth >= 10 ? "deep" : "box", "db");
  return is(depth < 2.8 ? "press" : "off", "db");
}
export const inlineTight = (p, s, x, y) => p.pos === "TE" && Math.abs(x - s.ballX) < 4.5 && y > s.los - 1;

// ---- Laying out one stance.
const scratch = new WeakMap();
function kit(B) {
  let k = scratch.get(B);
  if (!k) scratch.set(B, (k = { pose: newPose(B.sk), fk: makeFK(), abs: newSpec() }));
  return k;
}

// Builds the plan for a stance. env: { far: yards across to the ball,
// ball: [x, y, z] of the ball in rig space and its length `len`, for the center }.
// Returns { plan, pins: [x,y,z, x,y,z], lead, life }.
export function build(B, C, seed, env = {}) {
  const K = kit(B), s = K.abs, g = K.fk.gp, sk = B.sk, u = B.u, G = B.girth;
  s.fill(0);
  const j = (n) => jit(seed, n), one = (n, of) => pick(seed, n + 40, of);
  const IN = C.inside, OUT = -IN, idx = (sg) => (sg > 0 ? 0 : 1);
  const wide = (B.shW / 0.25) * (1 + 0.12 * G); // breadth of the base
  const A = B.reach; // shoulder to palm
  const thick = (0.1 + 0.04 * G) * u; // half a thigh
  let life = { sway: 1, breath: 1, scan: 0.3, every: 2.6, hands: 1, bob: 0 };

  const trunk = (y, z, lean, o = {}) => {
    s[PX] = (o.x || 0) * u; s[PY] = y * u; s[PZ] = z * u; s[LEAN] = lean;
    s[ARCH] = o.arch ?? 0.03; s[YAW] = o.yaw || 0; s[TWIST] = o.twist || 0; s[SIDE] = o.side || 0; s[ROLL] = o.roll || 0;
    s[LOOK] = o.look || 0; s[NOD] = o.nod ?? 0.08; s[TILT] = o.tilt ?? j(30) * 0.05; s[SHRUG] = o.shrug ?? 0.02; s[REACH] = o.reach ?? 0.04;
    s[SINK] = 0.08 * u;
  };
  // Foot on side sg: `out` from the middle, `z` ahead, toes turned `turn` outward.
  const foot = (sg, out, z, o = {}) => {
    const f = F0 + idx(sg) * FN, yaw = o.about ?? s[YAW], c = Math.cos(yaw), n = Math.sin(yaw);
    const x = sg * out * wide, zz = z * u;
    s[f + FX] = s[PX] * (o.about !== undefined ? 1 : 0) + x * c + zz * n; s[f + FZ] = s[PZ] * (o.about !== undefined ? 1 : 0) + zz * c - x * n;
    s[f + FYAW] = yaw + sg * (o.turn ?? 0.15); s[f + HEEL] = o.heel || 0; s[f + TOE] = 0; s[f + KNEE] = o.knee ?? 0.12; s[f + DOWN] = 1;
  };
  const lay = () => pose(B, K.pose, K.fk, s);
  const J = (b) => [g[b * 3], g[b * 3 + 1], g[b * 3 + 2]];
  const sh = (sg) => J(sk.sides[idx(sg)].arm.a), knee = (sg) => J(sk.sides[idx(sg)].leg.b), hip = (sg) => J(sk.sides[idx(sg)].leg.a);
  // A direction given in the chest's frame, x outward for side sg.
  const dir = (sg, x, y, z) => { const a = s[YAW] + s[TWIST], c = Math.cos(a), n = Math.sin(a), X = x * sg; return [X * c + z * n, y, z * c - X * n]; };
  const hand = (sg, at, elbow, o = {}) => {
    const a = A0 + idx(sg) * AN, d = o.d || dir(sg, 0, -1, 0.3), n = o.n || dir(sg, -1, 0, 0);
    for (let c = 0; c < 3; c++) { s[a + HX + c] = at[c]; s[a + EX + c] = elbow[c]; s[a + DX + c] = d[c]; s[a + NX + c] = n[c]; }
    s[a + GRIP] = o.d ? o.grip ?? 1 : 0; s[a + CURL] = o.curl ?? 0.5; s[a + PIN] = o.pin || 0;
  };
  // Hand placed from its shoulder, in shares of the arm's reach.
  const from = (sg, x, y, z) => { const S = sh(sg), d = dir(sg, x * A, y * A, z * A); return [S[0] + d[0], S[1] + d[1], S[2] + d[2]]; };
  const clear = 0.04 + 0.1 * G; // outward room beside a broad chest

  // -- Stock hands.
  const plant = (sg, out = 0, fwd = 0.1, o = {}) => {
    const S = sh(sg), d = dir(sg, out * u, 0, fwd * u);
    hand(sg, [S[0] + d[0], 0.12 * u, S[2] + d[2]], dir(sg, 0.4, 0.1, -1), { d: dir(sg, 0.05, -1, 0.15), n: dir(sg, -0.3, 0, -1), grip: 0.8, curl: o.curl ?? 0.3, pin: 1 });
  };
  // Palm on the thigh, `k` of the way from hip to knee.
  const onThigh = (sg, k = 0.72, out = 0.02) => {
    const H = hip(sg), N = knee(sg), t = [N[0] - H[0], N[1] - H[1], N[2] - H[2]], l = Math.hypot(...t) || 1;
    const T = t.map((v) => v / l), o = dir(sg, 1, 0, 0);
    // The top of the thigh: square to it, toward up and forward.
    let up = [T[1] * o[2] - T[2] * o[1], T[2] * o[0] - T[0] * o[2], T[0] * o[1] - T[1] * o[0]];
    const f = dir(sg, 0, 1, 0.6);
    if (up[0] * f[0] + up[1] * f[1] + up[2] * f[2] < 0) up = up.map((v) => -v);
    const ul = Math.hypot(...up) || 1; up = up.map((v) => v / ul);
    const at = [0, 1, 2].map((c) => H[c] + t[c] * k + up[c] * thick + o[c] * out * u);
    hand(sg, at, dir(sg, 0.8, 0.1, -0.6), { d: [T[0] - o[0] * 0.35, T[1], T[2] - o[2] * 0.35], n: up.map((v) => -v), grip: 0.85, curl: 0.45 });
  };
  // Forearm laid across the thigh, hand hanging inside the knee.
  const across = (sg, k = 0.85) => {
    const H = hip(sg), N = knee(sg), S = sh(sg), o = dir(sg, -0.1 * u, 0, 0.12 * u);
    const at = [H[0] + (N[0] - H[0]) * k + o[0], Math.min(H[1] + (N[1] - H[1]) * k + thick * 0.8, S[1] - 0.3 * A), H[2] + (N[2] - H[2]) * k + o[2]];
    hand(sg, at, dir(sg, 1, -0.1, -0.5), { d: dir(sg, -0.5, -0.6, 0.6), n: dir(sg, -0.3, -0.5, -0.8), grip: 0.6, curl: 0.6 });
  };
  const hang = (sg, out = 0.1, fwd = 0.22, len = 0.9, curl = 0.55) => hand(sg, from(sg, out + clear, -len, fwd), dir(sg, 0.5, 0, -1), { curl });
  // Sprinter's arms: one driven forward, the other drawn back.
  const drive1 = (sg, k = 1) => hand(sg, from(sg, -0.02 + clear, -0.62 + 0.06 * k, 0.22 + 0.36 * k), dir(sg, 0.4, -1, -0.6), { curl: 0.7 });
  const draw1 = (sg, k = 1) => hand(sg, from(sg, 0.12 + clear, -0.84 + 0.08 * k, -0.1 - 0.3 * k), dir(sg, 0.35, 0.3, -1), { curl: 0.7 });
  // Hands held ready: high up the palms turn out to meet a man, lower down
  // the fingers follow the forearm and the palms face each other.
  const guard = (sg, x = -0.08, y = -0.45, z = 0.5, o = {}) => {
    const hi = smooth(-0.75, -0.4, y), fy = -0.45 + 1.25 * hi;
    hand(sg, from(sg, x + clear * 0.5, y, z), dir(sg, 0.4, -1, -0.4), { d: dir(sg, -0.15, fy, 0.9 - 0.3 * hi), n: dir(sg, -0.95 + 0.45 * hi, -0.25 - 0.15 * hi, 0.05 + 0.85 * hi), grip: 0.7 + 0.15 * hi, curl: o.curl ?? 0.3 });
  };
  const onHip = (sg) => {
    const H = hip(sg), d = dir(sg, thick * 1.25 + 0.03 * u, 0.1 * u, 0.02 * u);
    hand(sg, [H[0] + d[0], H[1] + d[1], H[2] + d[2]], dir(sg, 1, 0.1, -0.6), { d: dir(sg, -0.4, -0.9, 0.25), n: dir(sg, -0.9, 0.3, -0.3), grip: 0.85, curl: 0.3 });
  };
  // Lowers or raises the trunk until the shoulders ride `h` off the turf.
  const shouldersAt = (h, fwd = null) => {
    for (let n = 0; n < 3; n++) {
      lay();
      const my = (g[25] + g[55]) / 2, mz = (g[26] + g[56]) / 2;
      s[LEAN] = clamp(s[LEAN] + Math.asin(clamp((my - h) / B.torso, -0.5, 0.5)) * 1.1, 0.6, 1.85);
      if (fwd !== null) s[PZ] += fwd - mz;
    }
    lay();
  };
  // LOOK is against the chest; this takes a turn against the way he faces.
  const gaze = (a) => a - s[YAW] - s[TWIST];

  // -- Fitting a stance to measured angles, in degrees.
  const mid = (a, b, c) => (g[a * 3 + c] + g[b * 3 + c]) / 2;
  const L0 = sk.sides[0], L1 = sk.sides[1];
  const leanNow = () => Math.atan2(Math.hypot(mid(L0.arm.a, L1.arm.a, 0) - mid(L0.leg.a, L1.leg.a, 0), mid(L0.arm.a, L1.arm.a, 2) - mid(L0.leg.a, L1.leg.a, 2)), mid(L0.arm.a, L1.arm.a, 1) - mid(L0.leg.a, L1.leg.a, 1)) * DEG;
  const bendNow = (S) => {
    const a = S.leg.a * 3, b = S.leg.b * 3, c = S.foot * 3;
    const ux = g[a] - g[b], uy = g[a + 1] - g[b + 1], uz = g[a + 2] - g[b + 2], wx = g[c] - g[b], wy = g[c + 1] - g[b + 1], wz = g[c + 2] - g[b + 2];
    return 180 - Math.acos(clamp((ux * wx + uy * wy + uz * wz) / (Math.hypot(ux, uy, uz) * Math.hypot(wx, wy, wz) || 1), -1, 1)) * DEG;
  };
  // Tilts the trunk until the line from the hip joints to the shoulders
  // stands `deg` off upright.
  const leanTo = (deg) => {
    s[LEAN] = Math.max(0, deg / DEG - 0.08);
    for (let n = 0; n < 3; n++) { lay(); s[LEAN] = clamp(s[LEAN] + (deg - leanNow()) / DEG, 0, 1.6); }
  };
  // Raises or lowers the hips until the knees bend `deg` on average, or
  // the one knee on side `only`, never so high that one leg runs out of reach.
  const bendTo = (deg, only = 0) => {
    s[SINK] = 0; s[PY] = 1.3 * u;
    const top = s[PY] - lay();
    let lo = 0.7 * u, hi = top;
    for (let n = 0; n < 9; n++) {
      s[PY] = (lo + hi) / 2; lay();
      if ((only ? bendNow(sk.sides[idx(only)]) : (bendNow(L0) + bendNow(L1)) / 2) > deg) lo = s[PY]; else hi = s[PY];
    }
    s[PY] = (lo + hi) / 2; lay();
  };
  // One number in [-1, 1] that uses its whole range.
  const spread = (a, b) => clamp(j(a) * 0.95 + j(b) * 0.4, -1, 1);
  // Loose arms hanging under the shoulders, a little ahead of them.
  const loose = (sg, fwd = 0.12, out = 0.06, len = 0.95, curl = 0.5) => hand(sg, from(sg, out + clear, -len, fwd), dir(sg, 0.45, 0, -1), { curl });

  // An arm held ready with the elbow bent: `fwd` ahead of the shoulder and
  // `down` below it, in shares of the reach.
  const ready = (sg, fwd, down, out = 0.04, curl = 0.6) => hand(sg, from(sg, out + clear, -down, fwd), dir(sg, 0.3, fwd < 0 ? 0.2 : -0.6, -1), { curl });
  // A hand hanging just before the knee on its side, the arm let down
  // most of its length.
  const byKnee = (sg, fwd = 0.16, out = 0.02, len = 0.92, curl = 0.4) => {
    const N = knee(sg), S = sh(sg), d = dir(sg, out * u, 0, fwd * u);
    // Partway from plumb under the shoulder to the knee.
    const x = N[0] + d[0] + (S[0] - N[0] - d[0]) * 0.25, z = N[2] + d[2] + (S[2] - N[2] - d[2]) * 0.3;
    const far = Math.hypot(x - S[0], z - S[2]), L = len * A;
    hand(sg, [x, S[1] - Math.sqrt(Math.max(0.36 * A * A, L * L - far * far)), z], dir(sg, 0.3, 0.1, -1), { curl });
  };
  // One of `of` ways, dealt round the men of a side so that neighbours differ.
  const dealt = (of) => (env.nth >= 0 ? (env.nth + pick(env.deal | 0, 77, of)) % of : one(1, of));

  let lead = 0, twoHands = false; // the foot in front, +1 left
  const any = j(1) > 0 ? 1 : -1;
  const r = C.role;

  // A three-point crouch with hand `D` down and the other foot in front.
  const crouch = (D, o) => {
    const F = -D; lead = F;
    const st = o.stagger * (1 + j(2) * 0.4), w = o.w * (1 + j(3) * 0.14), z = o.z ?? -0.3;
    trunk(o.hip + j(4) * 0.03, z, 1.45, { arch: (o.arch ?? -0.02) + j(5) * 0.04, twist: D * (0.06 + j(6) * 0.04), yaw: D * (o.yaw ?? 0.03) + j(21) * 0.06, side: D * 0.02, look: (o.look || 0) + j(7) * 0.08, nod: (o.nod ?? 0.42) + j(8) * 0.08, reach: 0.12, shrug: 0.06 });
    const z0 = z + (o.feet ?? -0.02) + j(22) * 0.03;
    foot(F, w, z0 + st / 2, { turn: 0.18 + j(9) * 0.1, heel: 0.15 + j(10) * 0.1, knee: 0.22 + 0.08 * G });
    foot(D, w * 1.03, z0 - st / 2, { turn: 0.25 + j(11) * 0.1, heel: (o.heel ?? 0.5) + j(12) * 0.12, knee: 0.18 + 0.08 * G });
    shouldersAt(A * (o.low ?? 0.95) + 0.12 * u + j(13) * 0.012 * u);
    plant(D, (o.out ?? -0.03) + j(14) * 0.04, (o.fwd ?? 0.1) + j(15) * 0.03);
    const style = o.style ?? one(1, 3), v = j(16) * 0.08;
    // The free arm: drawn back beside the ribs, hanging loose, or held out
    // ready in front of the knee.
    // The elbow stays in over the thigh and the wrist gives a little, so
    // the palm faces across the body and the thumb leads.
    if (style === 0) hand(F, from(F, 0.1 + clear, -0.62 + v * 0.6, -0.04 + v * 0.6), dir(F, 0.1, 0.1, -1), { d: dir(F, -0.25, -0.95, 0.2), n: dir(F, -1, 0.1, -0.25), grip: 0.6, curl: 0.65 });
    else if (style === 1) hand(F, from(F, 0.06 + clear, -0.7 + v, 0.02 + v), dir(F, 0.15, 0.1, -1), { d: dir(F, -0.25, -0.95, 0.25), n: dir(F, -1, 0.1, -0.25), grip: 0.6, curl: 0.6 });
    else hand(F, from(F, 0.02 + clear, -0.6 + v, 0.24 + v), dir(F, 0.3, 0, -1), { d: dir(F, -0.2, -0.75, 0.65), n: dir(F, -0.85, -0.3, -0.4), grip: 0.7, curl: 0.45 });
    life = { sway: 0.4, breath: 1.3, scan: 0.18, every: 2.8, hands: 0.5, bob: 0 };
  };
  // A coiled two-point crouch with foot F in front.
  const coil = (F, o) => {
    lead = F;
    const st = o.stagger * (1 + j(2) * 0.25), w = o.w * (1 + j(3) * 0.1), z = o.z ?? -0.14;
    trunk(o.hip + j(4) * 0.025, z, o.lean + j(5) * 0.06, { arch: (o.arch ?? 0.03) + j(6) * 0.04, yaw: -F * (o.yaw ?? 0.1) * (1 + j(7) * 0.4), twist: F * (o.twist ?? 0.06), look: F * (o.yaw ?? 0.1) * 0.6 + (o.look || 0) + j(8) * 0.06, nod: (o.nod ?? 0.2) + j(9) * 0.06, reach: 0.08 });
    foot(F, w, z + 0.08 + st / 2, { turn: 0.15 + j(10) * 0.08, heel: 0.06, knee: 0.18 + 0.08 * G });
    foot(-F, w * 1.04, z + 0.08 - st / 2, { turn: 0.35 + j(11) * 0.12, heel: (o.heel ?? 0.3) + j(12) * 0.1, knee: 0.14 + 0.08 * G });
    if (o.deg) { leanTo(o.deg + j(5) * 6); bendTo(o.bend + j(4) * 5); } else lay();
  };

  switch (r) {
    case "center": {
      // Wide and square over the ball, right hand on its crown.
      const b = env.ball || [0, 0.14, 0.33, 0.3], L = b[3], R = L * 0.305;
      const w = 0.34 * (1 + j(3) * 0.06), st = 0.06 + j(2) * 0.04;
      trunk(0.72 + j(4) * 0.02, -0.2, 1.35, { arch: j(5) * 0.04, nod: 0.38 + j(8) * 0.06, reach: 0.14, shrug: 0.08, look: j(7) * 0.05 });
      // The hand takes the ball on top, a little toward its nose.
      const along = 0.16 * L, nose = [0.94, -0.34], upv = [0.34, 0.94], lift = R * 0.98 + 0.035 * u;
      const rx = b[0] - 0.035 * u, ry = b[1] + nose[1] * along + upv[1] * lift, rz = b[2] + nose[0] * along + upv[0] * lift;
      const top = Math.min(ry + A * 0.82, (0.8 + j(13) * 0.015) * u);
      s[PX] = b[0] * 0.8;
      shouldersAt(top, b[2] - 0.1 * u);
      const z0 = s[PZ] / u + 0.04;
      foot(1, w, z0 + st / 2, { turn: 0.28, heel: 0.15, knee: 0.32 }); foot(-1, w, z0 - st / 2, { turn: 0.28, heel: 0.25, knee: 0.32 });
      s[F0 + FX] += s[PX]; s[F0 + FN + FX] += s[PX];
      shouldersAt(top, b[2] - 0.1 * u);
      hand(-1, [rx, ry, rz], dir(-1, 0.6, 0.3, -1), { d: [0.2, -0.6, 0.78], n: [0.25, -0.8, -0.55], grip: 1, curl: 0.75, pin: 1 });
      // The game spots the ball midway between his hands, so the other
      // hand waits opposite, just off the turf beside the ball.
      const both = (twoHands = one(1, 3) === 0);
      if (both) {
        // Two hands on the ball.
        const a = A0 + AN, k = R * 0.95 + 0.03 * u;
        s[a] = b[0] - k * 0.85; s[a + 1] = b[1] + k * 0.55; s[a + 2] = b[2] + 0.02 * L;
        s[a + DX] = 0.2; s[a + DX + 1] = -0.75; s[a + DX + 2] = 0.6; s[a + NX] = 0.8; s[a + NX + 1] = -0.55; s[a + NX + 2] = -0.2;
        hand(1, [2 * b[0] - s[a], s[a + 1], 2 * b[2] - s[a + 2]], dir(1, 0.5, 0.3, -1), { d: [-0.2, -0.75, 0.6], n: [-0.8, -0.55, -0.2], grip: 1, curl: 0.75, pin: 1 });
      } else {
        // The off hand is as far left of the ball as the right is right of
        // it. Spread them a little more so it clears the ball.
        const a = A0 + AN;
        s[a] = b[0] - R * 0.55; s[a + 1] = b[1] + nose[1] * along + upv[1] * lift * 0.92; s[a + 2] = b[2] + 0.07 * u;
        s[a + NX] = 0.55;
        hand(1, [2 * b[0] - s[a], Math.max(0.36 * u, s[a + 1] + 0.16 * u), 2 * b[2] - s[a + 2]], dir(1, 0.9, 0.3, -0.8), { d: dir(1, -0.3, -0.7, 0.65), n: dir(1, -0.8, -0.5, -0.2), grip: 0.7, curl: 0.5, pin: 1 });
      }
      life = { sway: 0.25, breath: 1.1, scan: 0.3, every: 2.4, hands: 0, bob: 0 };
      lead = 1;
      break;
    }
    case "guard": crouch(OUT, { hip: 0.73, stagger: 0.2, w: 0.28, low: 0.95, arch: 0 }); break;
    case "tight3": crouch(OUT, { hip: 0.76, stagger: 0.28, w: 0.23, low: 0.94, arch: -0.03, heel: 0.6, feet: -0.05 }); life.scan = 0.14; break;
    case "fullback3": crouch(-1, { hip: 0.74, stagger: 0.16, w: 0.26, low: 0.94, arch: 0.02, heel: 0.55, style: one(1, 2) + 1 }); life.scan = 0.12; break;
    case "dtackle": crouch(OUT, { hip: 0.77, stagger: 0.26, w: 0.27, low: 0.92, arch: -0.04, heel: 0.65, feet: -0.08, fwd: 0.12, style: one(1, 3), nod: 0.44 }); life.sway = 0.6; life.scan = 0.28; break;
    case "edge3": crouch(IN, { hip: 0.82, stagger: 0.4, w: 0.2, low: 0.92, arch: -0.05, heel: 0.75, feet: -0.1, fwd: 0.14, yaw: 0.1, look: IN * 0.14, style: one(1, 2), nod: 0.46 }); life.sway = 0.6; life.scan = 0.18; break;
    case "nose": {
      // Four points: both hands in the turf, hips loaded over the heels.
      lead = any;
      const w = 0.28 * (1 + j(3) * 0.15), st = 0.05 + Math.abs(j(2)) * 0.14;
      trunk(0.78 + j(4) * 0.04, -0.32, 1.5, { yaw: j(21) * 0.08, arch: -0.03 + j(5) * 0.04, nod: 0.44 + j(8) * 0.08, reach: 0.14, shrug: 0.08, look: j(7) * 0.08 });
      foot(any, w, -0.38 + st / 2, { turn: 0.22, heel: 0.55, knee: 0.28 }); foot(-any, w, -0.38 - st / 2, { turn: 0.22, heel: 0.65, knee: 0.28 });
      shouldersAt(A * 0.92 + 0.12 * u + j(13) * 0.012 * u);
      const o = j(14) * 0.07, f = 0.1 + j(15) * 0.04;
      plant(1, o, f); plant(-1, o, f + j(16) * 0.02);
      life = { sway: 0.5, breath: 1.3, scan: 0.22, every: 2.8, hands: 0, bob: 0 };
      break;
    }
    case "tackle": {
      coil(IN, { hip: 0.88, deg: 53, bend: 68, stagger: 0.38, w: 0.25, lean: 0.74, yaw: 0.14, twist: 0.1, heel: 0.25 });
      const st = one(1, 3);
      if (st === 0) { onThigh(IN, 0.85, 0.03); onThigh(OUT, 0.8, 0.06); }
      else if (st === 1) { across(IN, 0.9); hang(OUT, 0.08, 0.22, 0.86); }
      else { onThigh(IN, 0.85); hang(OUT, 0.06, 0.3, 0.8, 0.45); }
      life = { sway: 0.45, breath: 1.2, scan: 0.2, every: 2.8, hands: 0.5, bob: 0 };
      break;
    }
    case "tight2": {
      coil(IN, { hip: 0.88, deg: 48, bend: 64, stagger: 0.48, w: 0.21, lean: 0.76, yaw: 0.1, twist: 0.08, heel: 0.4, look: IN * 0.12 });
      const st = one(1, 3);
      if (st === 0) { hang(IN, 0.08, 0.15, 0.9); hang(OUT, 0.08, 0.28, 0.86); }
      else if (st === 1) { onThigh(IN, 0.85, 0.03); hang(OUT, 0.08, 0.12, 0.88); }
      else { loose(OUT, 0.32, 0.06, 0.84, 0.65); loose(IN, 0, 0.08, 0.9, 0.65); }
      life = { sway: 0.45, breath: 1.1, scan: 0.18, every: 2.8, hands: 0.6, bob: 0 };
      break;
    }
    case "wing": {
      coil(IN, { hip: 0.91, deg: 40, bend: 56, stagger: 0.6, w: 0.17, lean: 0.66, yaw: 0.08, twist: 0.1, heel: 0.45, look: IN * 0.22 });
      const st = one(1, 2);
      if (st === 0) { loose(OUT, 0.3, 0.06, 0.86, 0.65); loose(IN, -0.1, 0.08, 0.9, 0.65); }
      else { onThigh(IN, 0.8, 0.03); hang(OUT, 0.1, 0.2, 0.88); }
      life = { sway: 0.45, breath: 1.1, scan: 0.18, every: 2.8, hands: 0.6, bob: 0 };
      break;
    }
    case "wide": case "flanker": case "split": {
      // A long stagger with the weight over a bent front knee and the back
      // leg reaching behind, up on its toes. Eyes in on the ball.
      const on = r === "wide", tight = r === "split";
      const st = (on ? 0.99 : tight ? 0.86 : 0.96) + j(2) * 0.07, w = (tight ? 0.15 : 0.12) + j(3) * 0.025;
      lead = IN;
      // Deeper lean goes with a more bent front knee.
      const low = spread(5, 4), deg = (on ? 29 : tight ? 33 : 28) + low * (low < 0 ? 9 : 11), z = 0.08;
      const share = 0.24 + (st - 0.96) * 0.3 + j(17) * 0.02;
      trunk(1.0, z, 0.4, { arch: 0.03 + j(6) * 0.04, yaw: -IN * 0.12, twist: IN * 0.12, nod: 0.1 + j(9) * 0.06, reach: 0.04 });
      s[LOOK] = gaze(IN * ((on ? 0.5 : 0.32) + j(8) * 0.07));
      foot(IN, w, z + st * share, { turn: 0.06, heel: 0.1 + j(10) * 0.05, knee: 0.04 });
      foot(OUT, w + 0.02, z - st * (1 - share), { turn: 0.18 + j(11) * 0.1, heel: 0.95 + j(12) * 0.1, knee: 0.06 });
      leanTo(deg); bendTo((tight ? 56 : 50) + low * 7, IN);
      // Some hang both arms loose, some hold one forward.
      const style = dealt(6), a = j(13) * 0.05;
      if (style === 0) { loose(IN, 0.1 + a, 0.1, 0.94); loose(OUT, 0.2 + a, 0.06, 0.93); }
      else if (style === 1) { ready(OUT, 0.46 + a, 0.62, -0.04, 0.7); ready(IN, -0.26, 0.82, 0.1, 0.7); }
      else if (style === 2) { loose(IN, 0.18, 0.12, 0.9); loose(OUT, 0.12 + a, 0.1, 0.92); }
      else if (style === 3) { ready(OUT, 0.44 + a, 0.68, 0, 0.6); loose(IN, 0.02, 0.1, 0.93); }
      else if (style === 4) { onThigh(IN, 0.62, 0.08); loose(OUT, 0.2 + a, 0.06, 0.92); }
      else { ready(OUT, 0.5 + a, 0.56, -0.08, 0.7); ready(IN, -0.16, 0.84, 0.1, 0.65); }
      life = { sway: 0.35, breath: 1.1, scan: 0.18, every: 2.8, hands: 0.7, bob: 0 };
      break;
    }
    case "back": case "tailback": case "fullback": {
      const fb = r === "fullback", deep = r === "tailback";
      lead = any;
      const w = (fb ? 0.27 : deep ? 0.23 : 0.26) * (1 + j(3) * 0.12), st = (deep ? 0.14 : 0.08) + j(2) * 0.06;
      const style = one(1, 4), rests = style === 0 || style === 2;
      // Hands on the knees want the chest further over them.
      const lean = (fb ? 0.66 : deep ? 0.42 : 0.56) + (rests ? 0.14 : 0) + j(5) * 0.06;
      trunk((fb ? 0.88 : deep ? 0.99 : 0.93) + j(4) * 0.025, -0.12, lean, { arch: 0.03 + j(6) * 0.04, yaw: -any * 0.05, look: j(8) * 0.12 + ((env.far ?? 0) > 0.6 ? IN * 0.12 : 0), nod: 0.14 + lean * 0.1 + j(9) * 0.05, x: j(20) * 0.015 });
      foot(any, w, -0.02 + st / 2, { turn: 0.2 + j(10) * 0.1, heel: 0.12, knee: 0.22 }); foot(-any, w, -0.02 - st / 2, { turn: 0.2 + j(11) * 0.1, heel: 0.18, knee: 0.22 });
      leanTo((fb ? 46 : deep ? 30 : 38) + (rests ? 7 : 0) + j(5) * 5); bendTo((fb ? 68 : deep ? 50 : 58) + j(4) * 5);
      if (style === 0) { const k = deep ? 0.7 : 0.8; onThigh(1, k, 0.02); onThigh(-1, k, 0.02); }
      else if (style === 1) { hang(1, 0.08, 0.3, 0.9); hang(-1, 0.08, 0.3, 0.9); }
      else if (style === 2) { onThigh(any, deep ? 0.7 : 0.8, 0.03); hang(-any, 0.1, 0.25, 0.88); }
      else if (deep) { onHip(any); hang(-any, 0.1, 0.2, 0.9); }
      else { guard(1, 0.02, -0.78, 0.36, { curl: 0.6 }); guard(-1, 0.02, -0.78, 0.36, { curl: 0.6 }); }
      life = { sway: 0.5, breath: 1.1, scan: 0.28, every: 2.6, hands: 0.7, bob: 0 };
      break;
    }
    case "edge2": {
      // Standing up on the edge, turned in at the quarterback.
      const st = 0.56 * (1 + j(2) * 0.15), w = 0.2 * (1 + j(3) * 0.1), turn = IN * (0.2 + j(7) * 0.05);
      lead = IN;
      trunk(0.93 + j(4) * 0.025, -0.04, 0.62 + j(5) * 0.07, { arch: 0.02, yaw: turn * 0.7, twist: turn * 0.5, nod: 0.2, reach: 0.08 });
      s[LOOK] = gaze(IN * (0.16 + j(8) * 0.05));
      foot(IN, w, 0.04 + st * 0.4, { about: turn * 0.7, turn: 0.1, heel: 0.15, knee: 0.15 });
      foot(OUT, w, 0.04 - st * 0.6, { about: turn * 0.7, turn: 0.3, heel: 0.5, knee: 0.15 });
      leanTo(40 + j(5) * 6); bendTo(60 + j(4) * 5);
      const style = one(1, 3);
      if (style === 0) { hang(IN, 0.12, 0.28, 0.88); hang(OUT, 0.14, 0.12, 0.88); }
      else if (style === 1) { drive1(OUT, 0.8); draw1(IN, 0.8); }
      else { guard(IN, 0.06, -0.58, 0.5); guard(OUT, 0.1, -0.7, 0.36); }
      life = { sway: 1, breath: 1.2, scan: 0.25, every: 2.2, hands: 1, bob: 0.5 };
      break;
    }
    case "mug": {
      // Walked up in the gap: tall and square, looming over the line.
      lead = any;
      const w = 0.24 * (1 + j(3) * 0.1);
      trunk(1.03 + j(4) * 0.015, -0.04, 0.26 + j(5) * 0.05, { arch: 0.06, look: j(8) * 0.1, nod: 0.2 + j(9) * 0.05, shrug: 0.06, reach: 0.06 });
      foot(any, w, 0.04, { turn: 0.2, heel: 0.12, knee: 0.2 }); foot(-any, w, -0.04, { turn: 0.2, heel: 0.15, knee: 0.2 });
      bendTo(46 + j(4) * 4);
      const style = one(1, 3);
      if (style === 0) { guard(1, 0.02, -0.55, 0.42); guard(-1, 0.02, -0.55, 0.42); }
      else if (style === 1) { hang(1, 0.18, 0.25, 0.85, 0.8); hang(-1, 0.18, 0.25, 0.85, 0.8); }
      else { guard(any, 0, -0.5, 0.45); hang(-any, 0.16, 0.2, 0.86, 0.8); }
      life = { sway: 1.1, breath: 1.2, scan: 0.35, every: 1.9, hands: 1.2, bob: 0.8 };
      break;
    }
    case "backer": {
      lead = any;
      const w = 0.28 * (1 + j(3) * 0.1), st = 0.08 + j(2) * 0.07, style = one(1, 4), rests = style === 0 || style === 3;
      trunk(0.97 + j(4) * 0.025 - (rests ? 0.03 : 0), -0.1, 0.4 + (rests ? 0.2 : 0) + j(5) * 0.06, { arch: 0.04 + j(6) * 0.04, look: j(8) * 0.1, nod: 0.1 + j(9) * 0.05, reach: 0.08 });
      foot(any, w, st / 2, { turn: 0.25 + j(10) * 0.1, heel: 0.12, knee: 0.3 }); foot(-any, w, -st / 2, { turn: 0.25 + j(11) * 0.1, heel: 0.15, knee: 0.26 });
      leanTo((rests ? 40 : 31) + j(5) * 6); bendTo((rests ? 58 : 54) + j(4) * 5);
      if (style === 0) { onThigh(1, 0.7, 0.03); onThigh(-1, 0.7, 0.03); }
      else if (style === 1) { hang(1, 0.06, 0.32, 0.88); hang(-1, 0.06, 0.32, 0.88); }
      else if (style === 2) { guard(1, 0.06, -0.78, 0.36, { curl: 0.5 }); guard(-1, 0.06, -0.78, 0.36, { curl: 0.5 }); }
      else { onThigh(any, 0.7, 0.03); hang(-any, 0.08, 0.3, 0.88); }
      life = { sway: 1, breath: 1.1, scan: 0.45, every: 2, hands: 1, bob: 0.6 };
      break;
    }
    case "press": {
      // Up on the receiver: feet near square, folded well forward at the
      // hips with the eyes up on him and the hands hanging by the knees.
      lead = IN;
      const st = 0.11 + j(2) * 0.08, w = 0.24 * (1 + j(3) * 0.12), low = spread(5, 4);
      trunk(1.0, -0.14, 0.8, { arch: -0.02 + j(6) * 0.03, yaw: -IN * 0.05, twist: IN * 0.05, look: j(8) * 0.06, nod: -0.12 + j(9) * 0.04, reach: 0.04, shrug: 0 });
      foot(IN, w, 0.02 + st / 2, { turn: 0.14 + j(10) * 0.06, heel: 0.14, knee: 0.2 }); foot(OUT, w, 0.02 - st / 2, { turn: 0.2 + j(11) * 0.06, heel: 0.2, knee: 0.2 });
      leanTo(51 + low * 8); bendTo(54 + low * 6);
      const style = dealt(4), h = j(13) * 0.03;
      if (style === 0) { byKnee(1, 0.17 + h); byKnee(-1, 0.17 + h); }
      else if (style === 1) { byKnee(IN, 0.26 + h, 0, 0.88, 0.3); byKnee(OUT, 0.15, 0.03, 0.93); }
      else if (style === 2) { onThigh(1, 1.0, 0.02); onThigh(-1, 1.0, 0.02); }
      else { byKnee(1, 0.2 + h, -0.03, 0.9, 0.3); byKnee(-1, 0.18 + h, -0.03, 0.91, 0.3); }
      life = { sway: 0.8, breath: 1, scan: 0.15, every: 2.6, hands: 1.2, bob: 0.6 };
      break;
    }
    case "off": {
      // Off the ball with the hips a little open to the quarterback,
      // outside foot up, hands between mid-thigh and the belt.
      lead = OUT;
      const turn = IN * (0.42 + j(7) * 0.1), st = 0.36 + j(2) * 0.1, w = 0.15 * (1 + j(3) * 0.14), low = spread(5, 4);
      trunk(1.0, -0.06, 0.45, { arch: 0.06 + j(6) * 0.03, yaw: turn * 0.85, twist: turn * 0.15, nod: 0.1 + j(9) * 0.04, reach: 0.05 });
      s[LOOK] = gaze(IN * (0.3 + j(8) * 0.06));
      foot(OUT, w, 0.08 + st * 0.5, { about: turn * 0.85, turn: 0.06, heel: 0.12, knee: 0.1 });
      foot(IN, w, 0.08 - st * 0.5, { about: turn * 0.85, turn: 0.3, heel: 0.25, knee: 0.1 });
      leanTo(32 + low * 11); bendTo(42 + low * 10);
      // Elbows soft, hands in before the thighs.
      const style = dealt(5), h = j(13) * 0.04;
      if (style === 0) { ready(1, 0.26 + h, 0.83, 0.02, 0.5); ready(-1, 0.22 + h, 0.84, 0.02, 0.5); }
      else if (style === 1) { ready(IN, 0.36 + h, 0.73, 0, 0.6); ready(OUT, -0.16, 0.85, 0.08, 0.6); }
      else if (style === 2) { ready(OUT, 0.1, 0.87, 0.08, 0.5); ready(IN, 0.32 + h, 0.77, 0, 0.5); }
      else if (style === 3) { guard(1, 0.02, -0.72 + h, 0.36, { curl: 0.5 }); guard(-1, 0.02, -0.74 + h, 0.34, { curl: 0.5 }); }
      else { onThigh(OUT, 0.62, 0.06); ready(IN, 0.28 + h, 0.79, 0.02, 0.5); }
      life = { sway: 1, breath: 1, scan: 0.3, every: 2.2, hands: 1, bob: 0.5 };
      break;
    }
    case "deep": case "box": {
      // Safeties stand square, tipped forward over soft knees, arms hanging.
      const deep = r === "deep", open = (env.far ?? 0) > 4, turn = open ? IN * ((deep ? 0.13 : 0.19) + j(7) * 0.04) : 0;
      lead = any;
      const w = (deep ? 0.22 : 0.25) * (1 + j(3) * 0.12), st = (deep ? 0.07 : 0.12) + j(2) * 0.05, low = spread(5, 4);
      trunk(1.0, -0.09, 0.45, { arch: 0.05 + j(6) * 0.03, yaw: turn * 0.7, twist: turn * 0.3, nod: 0.08 + j(9) * 0.04, x: j(20) * 0.02, roll: j(20) * -0.03 });
      s[LOOK] = gaze((open && !deep ? IN * 0.1 : 0) + j(8) * 0.06);
      foot(any, w, 0.1 + st / 2, { about: turn * 0.7, turn: 0.2, heel: 0.06, knee: 0.2 }); foot(-any, w, 0.1 - st / 2, { about: turn * 0.7, turn: 0.24, heel: 0.1, knee: 0.2 });
      leanTo((deep ? 30 : 33) + low * 8); bendTo((deep ? 37 : 44) + low * 7);
      const style = one(1, 5), h = j(13) * 0.05;
      if (style === 0) { loose(1, 0.12 + h, 0.08); loose(-1, 0.12 + h, 0.08); }
      else if (style === 1) { if (deep) { onThigh(1, 0.62, 0.05); onThigh(-1, 0.62, 0.05); } else { guard(any, 0.04, -0.78, 0.36, { curl: 0.5 }); loose(-any, 0.2, 0.08, 0.94); } }
      else if (style === 2) { onThigh(any, 0.65, 0.06); loose(-any, 0.16 + h, 0.08); }
      else if (style === 3) { guard(1, 0.08, -0.88 + h * 0.5, 0.22, { curl: 0.5 }); guard(-1, 0.08, -0.88 + h * 0.5, 0.22, { curl: 0.5 }); }
      else { loose(1, 0.18 + h, 0.04, 0.95); loose(-1, 0.08, 0.1, 0.95); }
      life = { sway: 1.1, breath: 1, scan: deep ? 0.5 : 0.4, every: 2.1, hands: 1, bob: deep ? 0.3 : 0.5 };
      break;
    }
    default: {
      trunk(1.0, -0.05, 0.35); foot(1, 0.24, 0); foot(-1, 0.24, 0); lay(); hang(1); hang(-1);
    }
  }

  // Settle the hips onto the feet for good.
  lay();
  s[PY] = g[4]; s[SINK] = 0;
  lay();
  const pins = new Float64Array(6);
  for (let i = 0; i < 2; i++) {
    const a = A0 + i * AN;
    // Keep every target within reach, so what is planned is what is drawn.
    const S = sk.sides[i], h = J(S.arm.a);
    if (r !== "center" && !s[a + PIN]) {
      const d = [s[a] - h[0], s[a + 1] - h[1], s[a + 2] - h[2]], l = Math.hypot(...d), most = A * (s[a + GRIP] > 0 ? 0.93 : 0.95);
      if (l > most) for (let c = 0; c < 3; c++) s[a + c] = h[c] + (d[c] * most) / l;
    }
    for (let c = 0; c < 3; c++) pins[i * 3 + c] = s[a + c];
  }
  if (r === "center") {
    // Correct for whatever the arms fall short by, so the drawn midpoint
    // sits on the ball.
    const b = env.ball || [0, 0.14, 0.33, 0.3];
    for (let n = 0; n < 4; n++) {
      let mx = 0, mz = 0;
      for (let i = 0; i < 2; i++) {
        arm(B, K.pose, K.fk, s, i);
        const S = sk.sides[i], q = K.fk.gq, o = S.hand * 4, w = J(S.hand);
        const [x, y, z] = S.fwd, qx = q[o], qy = q[o + 1], qz = q[o + 2], qw = q[o + 3];
        const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
        mx += (w[0] + (x + qw * tx + qy * tz - qz * ty) * S.palmLen) / 2;
        mz += (w[2] + (z + qw * tz + qx * ty - qy * tx) * S.palmLen) / 2;
      }
      s[A0] += (b[0] - mx) * 2; s[A0 + 2] += (b[2] - mz) * 2;
    }
    pins[0] = s[A0]; pins[2] = s[A0 + 2];
  }
  const plan = newSpec();
  plan.set(s);
  liftArms(B, K.fk, s, plan);
  life.phase = jit(seed, 60) * 20; life.pace = 1 + jit(seed, 61) * 0.18; life.seed = seed;
  life.offense = !!C.offense;
  return { plan, pins, lead, life, role: r, kind: C.kind, inside: IN, low: C.kind === "three", seed, both: twoHands };
}

// Where the head has turned to in look `n` of his scanning.
const glance = (seed, n) => {
  const j = jit(seed, 100 + (n & 1023));
  return n & 1 ? Math.sign(j || 1) * (0.45 + 0.55 * Math.abs(j)) : j * 0.35;
};

// Lays the small motions of a man waiting on the snap over his plan.
// Everything is slow and small; on offense the trunk hardly moves at all,
// so nothing reads as a false start.
export function liven(B, S, s, t) {
  const L = S.life, u = B.u, c = t * L.pace + L.phase;
  // Breath: in a little quicker than out.
  const w = c * 2.3, br = (Math.sin(w) + 0.25 * Math.sin(2 * w - 0.8)) * L.breath;
  // Weight drifting from foot to foot.
  const sw = (Math.sin(c * 1.05) * 0.7 + Math.sin(c * 1.71 + 1.3) * 0.3) * L.sway;
  const bob = L.bob ? (Math.sin(c * 5.2) * 0.5 + 0.5) * L.bob * (0.5 + 0.5 * Math.sin(c * 0.61 + 2)) : 0;
  const yaw = s[YAW], dx = sw * 0.045 * u, dz = Math.sin(c * 0.57 + 0.7) * 0.008 * L.sway * u;
  s[PX] += dx * Math.cos(yaw) + dz * Math.sin(yaw); s[PZ] += dz * Math.cos(yaw) - dx * Math.sin(yaw);
  s[PY] -= (0.005 * (br + 1) + 0.012 * bob) * u;
  s[ROLL] += sw * 0.025; s[SIDE] -= sw * 0.02;
  s[ARCH] += br * 0.02; s[SHRUG] += br * 0.03; s[LEAN] -= br * 0.008;
  s[TWIST] += Math.sin(c * 0.71 + 2.1) * 0.025 * L.sway;
  // Head: settles on one thing, then moves on to the next.
  const every = L.every * 0.75, q = c / every, n = Math.floor(q), f = (q - n) * every;
  const k = smooth(0, L.offense ? 0.7 : 0.45, f), a = glance(L.seed, n - 1), b = glance(L.seed, n);
  s[LOOK] += (a + (b - a) * k) * L.scan * (L.offense ? 1 : 1.25);
  s[NOD] += (Math.sin(c * 1.1) * 0.025 + (jit(L.seed, 300 + (n & 255)) * k + jit(L.seed, 300 + ((n - 1) & 255)) * (1 - k)) * 0.04) * (L.offense ? 0.6 : 1);
  s[TILT] += Math.sin(c * 0.9 + 1) * 0.02;
  if (L.hands > 0) for (let i = 0; i < 2; i++) {
    const o = A0 + i * AN;
    if (s[o + PIN] > 0) continue;
    // Hands resting on the legs stay there; loose ones drift.
    const loose = (1 - 0.8 * s[o + GRIP] * (s[o + DX + 1] < 0 ? 1 : 0.3)) * L.hands * u, ph = c * 1.3 + i * 2.2;
    s[o + HX] += Math.sin(ph) * 0.018 * loose; s[o + HX + 1] += (Math.sin(ph * 0.8 + 1) * 0.02 + br * 0.005) * loose; s[o + HX + 2] += Math.sin(ph * 1.1 + 2) * 0.02 * loose;
    s[o + CURL] += Math.sin(ph * 1.7) * 0.12 * L.hands;
  }
}
