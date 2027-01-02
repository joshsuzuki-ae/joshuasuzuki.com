// Fingers that move one by one. A free hand eases between open, relaxed
// and closed; a hand on the ball settles against it wherever the ball
// sits and wraps each finger round it.
//
// Everything here is worked out in the hand's own frame, in centimeters:
// origin at the wrist, x toward the thumb, y along the hand, z out of the
// palm. The right hand is the left one mirrored.
import { add, sub, mul, mad, dot, cross, len, norm, get3, get4, ID, qi, qm, qv, qa, qs, between } from "../anim/vec.js";
import { v3, v4, set3, set4, copy3, addTo, subTo, mulTo, madTo, normTo, qmTo, qvTo, qaTo, qsTo, betweenTo } from "../anim/scratch.js";

const CM = 91.44, RAD = Math.PI / 180;
export const FINGER_TEXELS = 60; // two texels for each of 30 bones

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];

// Poses in degrees. Thumb: swing out, lift off the palm, twist, bend at
// the knuckle, bend at the tip, and how far its root crosses the palm.
// Fingers: spread toward the thumb, bend at the knuckle, bend further out.
const POSES = {
  rest: { t: [26, 30, -5, 0, 14, 0], f: [[5, 14, 20], [-2, 18, 26], [-8, 22, 31], [-14, 26, 35]] },
  open: { t: [52, 20, -10, 0, -4, 0], f: [[17, 0, 6], [2, -2, 5], [-13, 0, 6], [-28, 2, 8]] },
  fist: { t: [-39, 34, -92, 0, 24, 1], f: [[-3, 72, 92], [-3, 72, 94], [-3, 74, 94], [-2, 76, 94]] },
  hold: { t: [36, 22, -12, 2, 14, 0], f: [[12, 18, 22], [1, 18, 23], [-13, 20, 23], [-27, 23, 23]] },
  // Waiting for a snap: spread, the thumb out and the fingers softly curled.
  wait: { t: [54, 20, -10, 0, 2, 0], f: [[16, 12, 26], [2, 12, 28], [-13, 14, 30], [-27, 16, 30]] },
  // Just after a throw: fingers nearly together and softly curled.
  loose: { t: [30, 24, -8, 0, 10, 0], f: [[7, 8, 14], [0, 10, 17], [-7, 13, 21], [-14, 17, 25]] },
};
const TIP = 0.58; // bend at the last joint for each degree at the middle one
const flat = (p, k = 1) => Float64Array.from([...p.t, ...p.f.flatMap(([s, a, b]) => [s, a * k, b * k])]);
const REST = flat(POSES.rest), OPEN = flat(POSES.open), HOLD = flat(POSES.hold), WAIT = flat(POSES.wait), LOOSE = flat(POSES.loose);
const NP = REST.length;

// ------------------------------------------------------------ the ball
// Distance from a ball one unit long, tabulated over (along, across).
const NA = 64, NR = 52, SA = 1.0 / (NA - 1), SR = 0.8 / (NR - 1);
let table = null;
function ballTable() {
  if (table) return table;
  const n = 80, pa = new Float64Array(n + 1), pr = new Float64Array(n + 1);
  for (let i = 0; i <= n; i++) {
    const t = Math.sin((i / n) * Math.PI * 0.5);
    pa[i] = t * 0.5; pr[i] = 0.305 * Math.pow(Math.max(0, 1 - Math.pow(t, 1.95)), 0.72);
  }
  table = new Float32Array(NA * NR);
  const gap2 = (a, r, k) => (a - pa[k]) * (a - pa[k]) + (r - pr[k]) * (r - pr[k]);
  for (let i = 0; i < NA; i++) for (let j = 0, k0 = 0; j < NR; j++) {
    const a = i * SA, r = j * SR;
    let best = 1e9;
    while (k0 > 0 && gap2(a, r, k0 - 1) < gap2(a, r, k0)) k0--;
    while (k0 < n && gap2(a, r, k0 + 1) < gap2(a, r, k0)) k0++;
    for (let k = Math.max(0, k0 - 5); k < Math.min(n, k0 + 5); k++) {
      const ux = pa[k + 1] - pa[k], uy = pr[k + 1] - pr[k], vx = a - pa[k], vy = r - pr[k];
      const s = clamp((vx * ux + vy * uy) / (ux * ux + uy * uy), 0, 1), dx = vx - ux * s, dy = vy - uy * s, d = dx * dx + dy * dy;
      if (d < best) best = d;
    }
    const inside = a < 0.5 && r < 0.305 * Math.pow(Math.max(0, 1 - Math.pow(a * 2, 1.95)), 0.72);
    table[i * NR + j] = (inside ? -1 : 1) * Math.sqrt(best);
  }
  return table;
}

// The ball being fitted, in the hand's frame.
const ball = { x: 0, y: 0, z: 0, ax: 0, ay: 1, az: 0, L: 28 };
export function ballGap(x, y, z) {
  const dx = x - ball.x, dy = y - ball.y, dz = z - ball.z, L = ball.L;
  const s = dx * ball.ax + dy * ball.ay + dz * ball.az;
  let a = Math.abs(s) / L, r = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - s * s)) / L, more = 0;
  if (a > 0.999) { more += a - 0.999; a = 0.999; }
  if (r > 0.799) { more += r - 0.799; r = 0.799; }
  const fa = a / SA, fr = r / SR, i = fa | 0, j = fr | 0, u = fa - i, v = fr - j, o = i * NR + j, T = table;
  const p = T[o] + (T[o + 1] - T[o]) * v, q = T[o + NR] + (T[o + NR + 1] - T[o + NR]) * v;
  return (p + (q - p) * u + more) * L;
}
export function placeBall(c, n, L) {
  ballTable();
  ball.x = c[0]; ball.y = c[1]; ball.z = c[2]; ball.ax = n[0]; ball.ay = n[1]; ball.az = n[2]; ball.L = L;
}

// ------------------------------------------------------------ the rig
const made = new WeakMap();
// What a pack's `grips` entry says of one pair of hands, ready for use.
export function handRig(G) {
  if (made.has(G)) return made.get(G);
  ballTable();
  const J = [0, 1, 2, 3, 4].map((i) => [0, 1, 2, 3].map((k) => get3(G.joints, (i * 4 + k) * 3)));
  const F = Array.from({ length: 15 }, (_, b) => get4(G.frames, b * 4));
  const T = [0, 1, 2].map((k) => get4(G.thumb, k * 4));
  const rows = [0, 1, 2].map((r) => get3(G.frame, r * 3));
  const det = dot(cross(rows[0], rows[1]), rows[2]) < 0 ? -1 : 1;
  const sides = [1, -1].map((sg) => {
    const R = rows.map((r) => [r[0] * sg, r[1], r[2]]);
    const out = (v) => [R[0][0] * v[0] + R[1][0] * v[1] + R[2][0] * v[2], R[0][1] * v[0] + R[1][1] * v[1] + R[2][1] * v[2], R[0][2] * v[0] + R[1][2] * v[1] + R[2][2] * v[2]];
    return { R, out, hand: det * sg, at: [G.at[0] * sg, G.at[1], G.at[2]] };
  });
  // Each finger keeps the slight roll its knuckle was bound with.
  const roll = J.map((j, i) => {
    if (!i) return ID;
    const y = qv(F[i * 3], Y), x = qv(F[i * 3], X), s = Math.atan2(y[0], y[1]);
    const flatX = [Math.cos(s), -Math.sin(s), 0];
    const ang = Math.atan2(dot(cross(flatX, x), y), dot(flatX, x));
    return qa([Math.sin(s), Math.cos(s), 0], ang);
  });
  const rig = {
    J, F, sides, roll, inv: F.map(qi),
    L: J.map((j) => [0, 1, 2].map((k) => len(sub(j[k + 1], j[k])))),
    seg: J.map((j) => [0, 1, 2].map((k) => sub(j[k + 1], j[k]))),
    // Each bound frame is a turn of the source frame, so a source turn
    // becomes a turn from the bound pose through this.
    T, tInv: T.map((q, k) => qm(q, qi(F[k]))),
    tY: T.map((q) => qv(q, Y)),
    size: J[2][0][1] / 12, knuckle: J[2][0][1],
    surf: {},
  };
  for (const [kind, S] of Object.entries(G.surf)) {
    const P = Float64Array.from(S.palm), n = P.length / 3, zs = [];
    for (let i = 0; i < n; i++) zs.push(P[i * 3 + 2]);
    zs.sort((a, b) => a - b);
    const face = zs[n >> 1] ?? 2.3;
    // The mound of the thumb gives way more than the palm does.
    const give = new Float64Array(n);
    for (let i = 0; i < n; i++) give[i] = 0.45 * rig.size + 0.8 * Math.max(0, P[i * 3 + 2] - face - 0.1);
    rig.surf[kind] = { rad: Float64Array.from(S.rad), palm: P, give, face, fist: flat(POSES.fist, kind === "glove" ? (rig.size > 1.1 ? 0.86 : 0.93) : 1) };
  }
  made.set(G, rig);
  return rig;
}

// Rig-space offset from the wrist, in the hand's own axes, to hand cm.
export function toHand(rig, i, v, k = CM) { const R = rig.sides[i].R; return [dot(R[0], v) * k, dot(R[1], v) * k, dot(R[2], v) * k]; }
export function fromHand(rig, i, v, k = 1 / CM) { return mul(rig.sides[i].out(v), k); }

const aim = (a, e) => { a *= RAD; e *= RAD; return [Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), Math.sin(e)]; };
function aimTo(o, a, e) { a *= RAD; e *= RAD; const c = Math.cos(e); return set3(o, Math.sin(a) * c, Math.cos(a) * c, Math.sin(e)); }
// side.out(v) and fromHand() into `o`.
function outTo(o, side, v) {
  const R = side.R, a = R[0], b = R[1], c = R[2], x = v[0], y = v[1], z = v[2];
  o[0] = a[0] * x + b[0] * y + c[0] * z; o[1] = a[1] * x + b[1] * y + c[1] * z; o[2] = a[2] * x + b[2] * y + c[2] * z;
  return o;
}
const fromHandTo = (o, side, v) => mulTo(o, outTo(o, side, v), 1 / CM);

// Working arrays. The turns below hold only until the next call.
const TURNS = [v4(), v4(), v4()], tD = v3(), tS = v3(), tV = v3(), tA = v4(), tB = v4(), tC = v4(), ACROSS = aim(34, 56);

// Turns of the thumb's three bones from the bound pose.
function thumbTurns(rig, p, o = 0) {
  const tw = p[o + 2] * RAD, d = aimTo(tD, p[o], p[o + 1]), tY = rig.tY, R0 = TURNS[0], R1 = TURNS[1], R2 = TURNS[2];
  qmTo(R1, qaTo(tA, d, tw), betweenTo(tB, tY[1], d));
  const side = qvTo(tS, qmTo(tA, R1, rig.T[1]), X);
  qmTo(R2, qaTo(tA, side, p[o + 4] * RAD), qmTo(tB, R1, betweenTo(tB, tY[2], tY[1])));
  qmTo(tC, qaTo(tA, d, tw * 0.5), betweenTo(tB, tY[1], normTo(tV, madTo(tV, mulTo(tV, tY[1], 0.2), d, 0.8))));
  qmTo(R0, qaTo(tA, side, -p[o + 3] * RAD), tC);
  if (p[o + 5] > 0) qsTo(R0, R0, qmTo(tA, qaTo(tA, ACROSS, tw * 0.4), betweenTo(tB, tY[0], ACROSS)), Math.min(1, p[o + 5]));
  qmTo(R0, R0, rig.tInv[0]); qmTo(R1, R1, rig.tInv[1]); qmTo(R2, R2, rig.tInv[2]);
  return TURNS;
}

// Joints of finger i (1..4) into out[0..11].
function fingerJoints(rig, i, s, a, b, out) {
  s *= RAD;
  const dx = Math.sin(s), dy = Math.cos(s), j = rig.J[i][0], L = rig.L[i];
  let x = j[0], y = j[1], z = j[2], f = a * RAD;
  out[0] = x; out[1] = y; out[2] = z;
  for (let k = 0; k < 3; k++) {
    if (k) f += (k === 1 ? b : b * TIP) * RAD;
    const c = Math.cos(f) * L[k];
    x += dx * c; y += dy * c; z += Math.sin(f) * L[k];
    out[k * 3 + 3] = x; out[k * 3 + 4] = y; out[k * 3 + 5] = z;
  }
  return out;
}
function fingerTurns(rig, i, s, a, b) {
  // A frame with y along the spread direction and z out of the palm.
  const F = qmTo(tC, rig.roll[i], qaTo(tA, Z, -s * RAD));
  for (let k = 0; k < 3; k++) { qmTo(F, F, qaTo(tA, X, (k === 0 ? a : k === 1 ? b : b * TIP) * RAD)); qmTo(TURNS[k], F, rig.inv[i * 3 + k]); }
  return TURNS;
}
function thumbJoints(rig, p, o, out) {
  const R = thumbTurns(rig, p, o), j = copy3(tV, rig.J[0][0]);
  out[0] = j[0]; out[1] = j[1]; out[2] = j[2];
  for (let k = 0; k < 3; k++) { addTo(j, j, qvTo(tD, R[k], rig.seg[0][k])); out[k * 3 + 3] = j[0]; out[k * 3 + 4] = j[1]; out[k * 3 + 5] = j[2]; }
  return R;
}

// ------------------------------------------------------------ fitting
const Jt = new Float64Array(12), Tp = new Float64Array(6);
// Where along each chain the fit looks: bone and share of it.
const PK = [0, 0, 1, 1, 2, 2], PT = [0.6, 1, 0.5, 1, 0.4, 0.72];
let others = null, nOthers = 0; // spheres of the other hand: x, y, z, r
let sunk = 0; // how deep the chain last costed lies in the ball
// What the search is fitting. small: 1 for the small ball seen from
// inside the head, 0 for a full-size one. both: whether the other hand
// holds it too. pull1, arc: weights that follow from `small`.
const job = { rig: null, S: null, i: 0, o: 0, was: null, stay: 0, a0: 0, b0: 0, s0: 0, small: 0, both: 0, fan: 0, wide: 1, pull1: 0, arc: 0, ta: 0, te: 0, tb: 0, tw: 0, root: 0, web: 1, side: 0, tie: 1, lean: 0, deep: 0, stuck: 0, gave: false, fit: null, pull: 1 };

function chainCost(rad, i, from, pull, give) {
  let pen = 0, worst = 0, tip = 1e9, mid = 1e9, base = 0, hit = 0;
  for (let n = from; n < 6; n++) {
    const k = PK[n], t = PT[n], o = k * 3;
    const x = Jt[o] + (Jt[o + 3] - Jt[o]) * t, y = Jt[o + 1] + (Jt[o + 4] - Jt[o + 1]) * t, z = Jt[o + 2] + (Jt[o + 5] - Jt[o + 2]) * t;
    const r = rad[i * 3 + k] * (n === 5 ? 0.9 : 1), d = ballGap(x, y, z) - r;
    const e = d + (k === 0 ? give : give * 0.4);
    if (e < 0) { pen += e * e; if (-e > worst) worst = -e; }
    if (k === 2) { if (d < tip) tip = d; } else if (k === 1) { if (d < mid) mid = d; } else if (n === 1 && d > 0) base = d;
    for (let m = 0; m < nOthers; m += 4) {
      const ox = x - others[m], oy = y - others[m + 1], oz = z - others[m + 2], rr = r + others[m + 3];
      const q = ox * ox + oy * oy + oz * oz;
      if (q < rr * rr) { const h = rr - Math.sqrt(q); hit += h * h; }
    }
  }
  sunk = worst;
  // Past a few centimeters the pull fades, so a finger out of reach stays easy.
  // The whole length is drawn in, so a finger lies on the ball and does not arch over it.
  const g = Math.max(tip, 0), m = Math.max(mid, 0);
  return 30 * pen + 30 * worst * worst + 3 * hit + pull * (1.6 * Math.min(g * g, 16) + 0.8 * Math.min(m * m, 16) + job.pull1 * Math.min(base * base, 9) + 0.3 * Math.min(g, 12));
}

// Pattern search over three angles held in `cur`.
const cur = new Float64Array(3);
let best = 0;
function descend(cost, lim, from, to) {
  for (let st = from; st >= to; st /= 2) {
    for (let n = 0; n < 4; n++) {
      let any = false;
      for (let j = 0; j < 3; j++) {
        const v = cur[j], d = st * lim[6 + j];
        for (let sg = 1; sg >= -1; sg -= 2) {
          cur[j] = clamp(v + sg * d, lim[j * 2], lim[j * 2 + 1]);
          const c = cost();
          if (c < best) { best = c; any = true; break; }
          cur[j] = v;
        }
      }
      // Trade one bend for the other.
      const a = cur[0], b = cur[1];
      for (let sg = 1; sg >= -1; sg -= 2) {
        cur[0] = clamp(a + sg * st, lim[0], lim[1]); cur[1] = clamp(b - sg * st, lim[2], lim[3]);
        const c = cost();
        if (c < best) { best = c; any = true; break; }
        cur[0] = a; cur[1] = b;
      }
      if (!any) break;
    }
  }
}
function offer(cost, a, b, c) {
  const A = cur[0], B = cur[1], C = cur[2];
  cur[0] = a; cur[1] = b; cur[2] = c;
  const v = cost();
  if (v < best) best = v; else { cur[0] = A; cur[1] = B; cur[2] = C; }
}
const sq = (v) => v * v;
const lerp = (a, b, t) => a + (b - a) * t;

const FLIM = new Float64Array([-20, 75, 4, 75, 0, 0, 1, 1, 0.4]);
const spreadOf = (i, fan) => -6 + (HOLD[3 + i * 3] + 6) * job.wide + fan;
function fingerCost() {
  const a = cur[0], b = cur[1], s = cur[2], { rig, S, i, o, was } = job;
  fingerJoints(rig, i, s, a, b, Jt);
  let c = chainCost(S.rad, i, 0, job.pull, 0.4 * rig.size);
  c += job.tie * (0.5 * sq((a - job.a0) / 20) + 0.7 * sq((b - job.b0) / 20)) + 1.5 * sq((s - job.s0) / 10);
  // One even arc, loosely enough for the whole finger to lie on the ball.
  c += job.arc * sq((b - 0.95 * a - 7) / 20);
  if (was) c += job.stay * (0.5 * sq((a - was[o + 1]) / 10) + 0.5 * sq((b - was[o + 2]) / 10) + 0.6 * sq((s - was[o]) / 6));
  return c;
}

// A fit carried on from frame to frame can leave a finger on the wrong
// side of the ball, where small steps only lead further in. Such a finger
// is searched for afresh once it lies deeper than `job.deep`. One that is
// still inside afterwards (a bit in `job.stuck`) is left alone until the
// ball has moved on in the hand.
function rescue(i, keep, cost, lim, search) {
  const bit = 1 << i, deep = job.deep;
  if (!keep) {
    search(); descend(cost, lim, 8, 1);
    cost(); if (sunk > deep) job.stuck |= bit;
    return;
  }
  descend(cost, lim, 4, 1);
  if (job.stuck & bit) return;
  cost();
  if (sunk <= deep) return;
  const A = cur[0], B = cur[1], C = cur[2], was = best, stay = job.stay;
  job.stay = 0.4; best = cost();
  search(); descend(cost, lim, 8, 1);
  job.stay = stay; best = cost();
  // Only a clearly better hold is worth the move.
  if (best > was - 10) { cur[0] = A; cur[1] = B; cur[2] = C; best = was; }
  cost();
  if (sunk > deep) { job.stuck |= bit; job.gave = true; }
}
const searchFinger = () => { for (let a = -10; a <= 70; a += 16) for (let b = 6; b <= 70; b += 16) offer(fingerCost, a, b, job.s0); };
const searchThumb = () => { for (let a = -8; a <= TLIM[3]; a += 14) for (let e = TLIM[0]; e <= 70; e += 14) offer(thumbCost, e, a, job.tb); };

function fitFinger(i, keep, out, near) {
  const o = 3 + i * 3, was = job.was, small = job.small;
  job.i = i; job.o = o;
  job.s0 = spreadOf(i, job.fan); job.a0 = HOLD[o + 1] + lerp(3, 8, small); job.b0 = HOLD[o + 2] + (i - 1) * 1.5 + lerp(7, 4, small);
  // Neighbors bend alike.
  job.tie = near ? 1.6 : 1;
  let room = 3.5;
  if (job.fit) {
    // An authored grip says where each finger goes.
    const F = job.fit.f[i - 1];
    job.s0 = F[0]; job.a0 = F[1]; job.b0 = F[2]; job.tie = F[3] ?? 1; job.pull = F[4] ?? 1; room = 3;
  } else if (near) { job.a0 += (near[0] - job.a0) * 0.7; job.b0 += (near[1] - job.b0) * 0.7; }
  FLIM[4] = job.s0 - room; FLIM[5] = job.s0 + room;
  best = 1e18;
  if (was) offer(fingerCost, was[o + 1], was[o + 2], clamp(was[o], FLIM[4], FLIM[5]));
  rescue(i, keep, fingerCost, FLIM, searchFinger);
  out[o] = cur[2]; out[o + 1] = cur[0]; out[o + 2] = cur[1];
}

// Turns all four fingers together toward the ball and clear of the other
// hand, so that neighbors keep an even spacing.
function fanCost(f) {
  const { rig, S, was } = job, k = rig.size;
  let c = 0.8 * sq(f / 10);
  for (let i = 1; i <= 4; i++) {
    const o = 3 + i * 3;
    fingerJoints(rig, i, spreadOf(i, f), was ? was[o + 1] : 25 + 8 * job.small, was ? was[o + 2] : 26, Jt);
    const g = Math.max(0, ballGap(Jt[6], Jt[7], Jt[8]) - S.rad[i * 3 + 1] - 1.5 * k);
    c += 0.5 * Math.min(g * g, 9);
    for (let j = 6; j < 12 && nOthers; j += 3) for (let m = 0; m < nOthers; m += 4) {
      const rr = 2.2 * k + others[m + 3], q = sq(Jt[j] - others[m]) + sq(Jt[j + 1] - others[m + 1]) + sq(Jt[j + 2] - others[m + 2]);
      if (q < rr * rr) c += 0.15 * sq(rr - Math.sqrt(q));
    }
  }
  return c;
}
function fanFor(prev, keep) {
  let pick = keep ? prev : 0, low = fanCost(pick);
  if (keep) {
    for (let sg = -1; sg <= 1; sg += 2) {
      const f = clamp(prev + sg * 1.5, -5, 7.5), c = fanCost(f) + 0.1;
      if (c < low) { low = c; pick = f; }
    }
    return pick;
  }
  for (let f = -5; f <= 7.5; f += 2.5) {
    const c = fanCost(f) + (job.was ? 0.5 * sq((f - prev) / 6) : 0);
    if (c < low) { low = c; pick = f; }
  }
  return pick;
}

const TLIM = new Float64Array([0, 70, -12, 64, -6, 36, 1, 1, 1.5]);
const setThumb = (p, e, a, b) => { p[0] = a; p[1] = e; p[2] = job.tw; p[3] = clamp(b * 0.35, -2, 14); p[4] = b; p[5] = job.root; };
function thumbCost() {
  const e = cur[0], a = cur[1], b = cur[2], { rig, S, was, small } = job;
  setThumb(Tp, e, a, b);
  thumbJoints(rig, Tp, 0, Jt);
  let c = chainCost(S.rad, 0, 2, job.fit ? job.pull : 1, 0.5 * rig.size);
  c += lerp(1, 1.8, job.lean) * sq((a - job.ta) / 20) + (job.fit ? job.lean : lerp(0.5, 1.2, small)) * sq((e - job.te) / 20) + 0.7 * sq((b - job.tb) / 20);
  // Leave a web of space between thumb and forefinger.
  c += 3 * job.web * sq((Math.max(0, 26 - a) * (1 - smooth(30, 60, e))) / 10);
  if (was) c += job.stay * (0.6 * sq((a - was[0]) / 10) + 0.6 * sq((e - was[1]) / 10) + 0.5 * sq((b - was[4]) / 10));
  return c;
}
// The twist that turns the thumb's pad toward the ball.
function twistFor(rig, e, a) {
  const d = aim(a, e), pad = qv(qm(between(rig.tY[1], d), rig.T[1]), Z);
  const at = mad(rig.J[0][1], d, rig.L[0][1]), to = [ball.x - at[0], ball.y - at[1], ball.z - at[2]];
  const w = mad(to, d, -dot(to, d));
  if (dot(w, w) < 1e-4) return HOLD[2];
  const ang = Math.atan2(dot(cross(pad, w), d), dot(pad, w)) / RAD;
  return lerp(HOLD[2], clamp(ang, -50, 20), job.fit ? 0.6 : lerp(0.5, job.side ? lerp(0.3, 0.6, job.both) : 0.6, job.small));
}
function fitThumb(keep, out) {
  const { rig, was, small } = job;
  // On a small ball the thumb comes round onto its face. Held in the
  // throwing hand alone, it keeps nearer its usual line.
  const right = job.side === 1, along = small * smooth(0.5, 0.8, Math.abs(ball.ay)) * (right ? lerp(0.3, 1, job.both) : 1);
  // Held by its end, the thumb stays in under the ball.
  const end = smooth(0.4, 0.6, Math.abs(ball.az));
  job.web = (1 - end) * (right ? lerp(1, 0.2, small) : 1); TLIM[0] = lerp(0, 22, along);
  TLIM[5] = right ? lerp(36, 24, along) : 32;
  job.ta = lerp(lerp(44, right ? lerp(30, 27, job.both) : 42, small), 32, end);
  job.te = lerp(lerp(24, 28, small), right ? 46 : 52, along);
  job.tb = lerp(HOLD[4], right ? 14 : 18, small);
  job.lean = right ? along : small;
  job.root = (right ? 0.4 : 0.5) * along;
  TLIM[3] = lerp(64, 56, end);
  if (job.fit && job.fit.t) {
    const T = job.fit.t;
    job.ta = T[0]; job.te = T[1]; job.tb = T[2]; job.root = T[3] || 0; job.lean = T[4] ?? 2; job.pull = T[5] ?? 1; job.web = 0;
    TLIM[0] = 0; TLIM[3] = 80; TLIM[5] = 40;
  }
  job.tw = keep ? twistFor(rig, was[1], was[0]) : twistFor(rig, job.te, job.ta);
  best = 1e18;
  if (was) offer(thumbCost, clamp(was[1], TLIM[0], TLIM[1]), Math.min(was[0], TLIM[3]), Math.min(was[4], TLIM[5]));
  if (keep) rescue(0, true, thumbCost, TLIM, searchThumb);
  else {
    searchThumb();
    descend(thumbCost, TLIM, 8, 4);
    job.tw = twistFor(rig, cur[0], cur[1]); best = thumbCost();
    descend(thumbCost, TLIM, 4, 1);
    thumbCost(); if (sunk > job.deep) job.stuck |= 1;
  }
  setThumb(out, cur[0], cur[1], cur[2]);
}

// Least gap between palm and ball, and where.
const near = { gap: 0, x: 0, y: 0 };
function palmGap(S) {
  const P = S.palm;
  near.gap = 1e9;
  for (let i = 0, n = 0; i < P.length; i += 3, n++) {
    const d = ballGap(P[i], P[i + 1], P[i + 2]) + S.give[n];
    if (d < near.gap) { near.gap = d; near.x = P[i]; near.y = P[i + 1]; }
  }
  return near.gap;
}

// ------------------------------------------------------------ one hand
// State of one hand. kind: "hand" or "glove".
export function createHand(rig, i, kind) {
  const S = rig.surf[kind] || rig.surf.hand || rig.surf.glove;
  return {
    rig, S, i, p: Float64Array.from(REST), fit: Float64Array.from(HOLD), want: Float64Array.from(HOLD),
    on: 0, off: [0, 0, 0], fitted: false, seen: new Float64Array(7), from: new Float64Array(7), quick: false, stuck: 0, stuckAt: new Float64Array(7), stale: true, both: 0, room: 0, fan: 0, J: new Float64Array(60),
  };
}

// How firmly a hand holds a ball at c (hand cm) with axis n, length L.
// `hold` is how far the animation has closed on it.
export function reach(H, c, n, L, hold) {
  if (hold <= 0.01 || Math.hypot(c[0], c[1] - 10, c[2]) > L * 0.5 + 25) return 0;
  placeBall(c, n, L);
  const k = H.rig.size, gap = palmGap(H.S);
  if (H.own) return smooth(0.05, 0.7, hold) * (1 - smooth(5 * k, 10 * k, gap));
  // The part of the ball's axis beside the palm.
  const mid = [0, 0.75 * H.rig.knuckle, H.S.face];
  const t = clamp(dot(sub(mid, c), n), -0.3 * L, 0.3 * L), q = mad(c, n, t);
  const front = smooth(-1.5, 2.5 * k, q[2] - H.S.face * 0.5);
  const over = 1 - smooth(7 * k, 13 * k, Math.hypot(Math.max(0, Math.abs(q[0]) - 3 * k), Math.max(0, 3 * k - q[1], q[1] - 16 * k)));
  return smooth(0.05, 0.7, hold) * (1 - smooth(2.5 * k, 7 * k, gap)) * front * over;
}

// How small a ball L long is beside the hand: 1 for the one seen from
// inside the head, 0 for a full-size one.
const smallness = (rig, L) => 1 - smooth(18, 26, L / rig.size);

// Where the ball should sit for the palm to rest on it: moves `ball` and
// returns the shift.
function seatFor(H, out) {
  const { rig, S } = H, k = rig.size, c = [ball.x, ball.y, ball.z], n = [ball.ax, ball.ay, ball.az];
  if (H.own) {
    // An authored grip keeps the hand where it was put, only clear of the ball.
    H.room = 0;
    const air = (H.own.air ?? 0) * k;
    let d = 0;
    for (let it = 0; it < 8; it++) {
      const g = palmGap(S) - air;
      if (Math.abs(g) < 0.02) break;
      d = clamp(d - clamp(g * 1.1, -3, 3), -(H.own.sink ?? 1.5) * k, 5 * k);
      ball.z = c[2] + d;
    }
    out[0] = 0; out[1] = 0; out[2] = d;
    return out;
  }
  const small = smallness(rig, ball.L), one = 1 - H.both;
  const mid = [0, 0.8 * rig.knuckle, S.face];
  const t = clamp(dot(sub(mid, c), n), -0.25 * ball.L, 0.25 * ball.L), q = mad(c, n, t * 0.25);
  // A ball deep in the heel of the hand leaves the fingers nothing to hold.
  const lo = 0.8 * rig.knuckle, hi = 1.15 * rig.knuckle;
  let dy = clamp(q[1] < lo ? lo - q[1] : q[1] > hi ? (hi - q[1]) * 0.7 : 0, -2.5 * k, 4 * k);
  let dx = clamp(-Math.sign(q[0]) * Math.max(0, Math.abs(q[0]) - 2.5 * k) * 0.6, -2 * k, 2 * k);
  // A small ball moves toward the web of the left thumb, so that thumb
  // can close round it. Two hands on it stagger: the throwing hand draws
  // back and the other reaches on, so their fingers do not pile up.
  const along = smooth(0.3, 0.7, Math.abs(n[1]));
  dx += small * (1 - smooth(0.3, 0.55, Math.abs(n[2]))) * clamp(((H.i ? 0 : 1.2) * k - (q[0] + dx)) * 0.8, -k, 2.5 * k);
  // Less of that where the ball already had to come far out of the heel.
  H.room = along * (1 - smooth(0.5 * k, 2.5 * k, dy));
  dy = Math.min(4.2 * k, dy + along * k * lerp(-0.4, 0.3, small) + H.room * k * small * H.both * (H.i ? 1 : -1.3));
  ball.x += dx; ball.y += dy;
  // A small ball presses into the palm; a full-size one is carried more
  // on the fingers, with a little air under the palm.
  const air = lerp(lerp(0.3, 0.6, one), -0.3, small) * k;
  // Then straight off the palm, leaning toward the ball where it lies askew.
  const to = norm([ball.x - mid[0], ball.y - mid[1], Math.max(ball.z - mid[2], 3)]);
  const dir = norm([clamp(to[0], -0.5, 0.5) * 0.6, clamp(to[1], -0.5, 0.5) * 0.6, 1]);
  let d = 0;
  for (let it = 0; it < 8; it++) {
    const g = palmGap(S) - air * (air > 0 ? 1 - smooth(2.5 * k, 5 * k, d) : 1);
    if (Math.abs(g) < 0.02) break;
    d = clamp(d - clamp(g * 1.1, -3, 3), -3 * k, 7 * k);
    ball.x = c[0] + dx + dir[0] * d; ball.y = c[1] + dy + dir[1] * d; ball.z = c[2] + dir[2] * d;
  }
  out[0] = ball.x - c[0]; out[1] = ball.y - c[1]; out[2] = ball.z - c[2];
  return out;
}

const shift = [0, 0, 0];
// How far the ball has moved in the hand since V was noted.
function drift(V, b) {
  const flip = V[3] * b.n[0] + V[4] * b.n[1] + V[5] * b.n[2] < 0 ? -1 : 1;
  return Math.hypot(ball.x - V[0], ball.y - V[1], ball.z - V[2]) + 8 * Math.hypot(b.n[0] * flip - V[3], b.n[1] * flip - V[4], b.n[2] * flip - V[5]) + Math.abs(b.L - V[6]);
}
// Takes up the authored fit `b` asks of hand H.
function ownOf(H, b) {
  const own = (b && b.fit) || null;
  if (b && own !== (H.own || null)) { H.own = own; H.stale = true; H.refit = true; }
  return own;
}
// Moves hand H on by dt. free: [open, fist, wait, loose]. b: { c, n, L, hold, eyes } or null.
// avoid: spheres of the other hand in this hand's frame.
export function stepHand(H, free, b, dt, snap, avoid = null, count = 0) {
  const { rig, S, p } = H;
  const own = ownOf(H, b);
  const loose = free[3] || 0, target = b && !loose ? reach(H, b.c, b.n, b.L, b.hold) : 0;
  const ease = (r) => (snap ? 1 : 1 - Math.exp(-dt * r));
  // `quick` lets go of a ball in a few frames.
  H.on += (target - H.on) * ease(target > H.on ? 20 : H.quick || loose ? 40 : 12);
  if (H.on < 0.002) H.on = 0;
  if (target > 0.02 || H.on === 0) H.quick = false;
  if (target > 0.02) {
    placeBall(b.c, b.n, b.L);
    seatFor(H, shift);
    if (avoid) for (let m = 0; m < count * 4; m += 4) { avoid[m] += shift[0]; avoid[m + 1] += shift[1]; avoid[m + 2] += shift[2]; }
    const V = H.seen, flip = V[3] * b.n[0] + V[4] * b.n[1] + V[5] * b.n[2] < 0 ? -1 : 1;
    const moved = drift(V, b), small = smallness(rig, b.L), eyes = b.eyes ?? small > 0.9;
    // Seen from inside the head, a grip taken while the ball was still
    // settling is searched for afresh once the ball has come to rest
    // somewhere else in the hand.
    const held = H.fitted && !snap;
    const anew = eyes && held && moved < 12 * Math.max(dt, 1 / 120) && drift(H.from, b) > 3;
    const keep = held && moved < 6 && !anew && !H.refit; H.refit = false;
    if (!keep || moved > 0.08 || H.stale) {
      others = avoid; nOthers = avoid ? count * 4 : 0;
      const W = H.want, nb = [0, 0], by = (i) => { nb[0] = W[4 + i * 3]; nb[1] = W[5 + i * 3]; return nb; };
      job.rig = rig; job.S = S; job.side = H.i; job.small = small; job.both = H.both;
      // Seen from outside, only a finger well inside is worth moving.
      job.deep = (eyes ? 0.6 : 1.2) * rig.size; job.gave = false; job.stuck = keep && H.stuck && drift(H.stuckAt, b) < 2 ? H.stuck : 0;
      // A hand already on the ball leans toward the grip it has.
      job.was = held && !(own && !keep) ? W.slice() : null; job.stay = keep ? 1 : 0.4;
      job.wide = lerp(lerp(1.22, 1.08, H.both), 1.1, small);
      job.pull1 = lerp(0.4, 0.6, small); job.arc = lerp(0.8, 0.6, small);
      job.fit = own;
      if (own) { H.fan = job.fan = 0; job.arc = 0.3; job.pull1 = 0.6; }
      else {
        H.fan = fanFor(H.fan, keep);
        job.fan = H.fan + (H.i ? 0 : 6 * small * H.both * H.room);
      }
      fitFinger(2, keep, W, null); fitFinger(3, keep, W, by(2));
      fitFinger(1, keep, W, by(2)); fitFinger(4, keep, W, by(3));
      fitThumb(keep, W);
      nOthers = 0; job.was = null; job.fit = null; job.pull = 1;
      V.set([ball.x, ball.y, ball.z, b.n[0] * flip, b.n[1] * flip, b.n[2] * flip, b.L]);
      if (!keep) H.from.set(V);
      H.stuck = job.stuck;
      if (job.stuck && (!keep || job.gave)) H.stuckAt.set(V);
      H.stale = keep && moved > 0.5;
    }
    // A held grip follows the ball closely; the limit below takes the edge off.
    // While the fingers have barely begun to close, their target can change outright.
    const k = !held ? 1 : eyes ? lerp(1, ease(40), smooth(0.2, 0.6, H.on)) : ease(40), ko = held ? ease(32) : 1;
    for (let j = 0; j < NP; j++) H.fit[j] += (H.want[j] - H.fit[j]) * k;
    for (let j = 0; j < 3; j++) H.off[j] += (shift[j] - H.off[j]) * ko;
    H.fitted = true;
  } else if (H.on === 0) { H.fitted = false; H.off[0] = H.off[1] = H.off[2] = 0; }

  const open = clamp(free[0], 0, 1), fist = clamp(free[1], 0, 1), wait = free[2] || 0, k = ease(H.on > 0.5 || loose ? 50 : 16);
  // No joint turns faster than a finger can.
  const most = snap ? 1e9 : (loose ? 1200 : 300) * Math.max(0, dt);
  let diff = 0;
  for (let j = 0; j < NP; j++) {
    // The thumb crosses over once the fingers have curled.
    const f = j < 6 ? fist * fist * (0.4 + 0.6 * fist) : fist;
    let v = REST[j] + (OPEN[j] - REST[j]) * open + (S.fist[j] - REST[j]) * f;
    if (wait > 0) v += (WAIT[j] - v) * wait;
    if (loose > 0) v += (LOOSE[j] - v) * loose;
    if (H.on > 0) v += (H.fit[j] - v) * H.on;
    const lim = j === 5 ? most / 50 : most, d = clamp((v - p[j]) * k, -lim, lim);
    p[j] += d; diff += Math.abs(d) * (j === 5 ? 50 : 1);
  }
  return diff;
}

// How far the hand itself moves off its wrist, in hand cm.
export const seatOf = (H) => mul(H.off, -H.on);

// Spheres over a posed hand, for the other hand to keep clear of.
const SK = [0, 1, 1, 2], ST = [0.7, 0.3, 0.9, 0.6];
export function spheresOf(H, out) {
  let n = 0;
  const J = H.J, rad = H.S.rad;
  for (let i = 0; i < 5; i++) for (let e = 0; e < 4; e++) {
    const k = SK[e], t = ST[e];
    if (!i && !k) continue;
    const o = i * 12 + k * 3;
    for (let c = 0; c < 3; c++) out[n * 4 + c] = J[o + c] + (J[o + 3 + c] - J[o + c]) * t;
    out[n * 4 + 3] = rad[i * 3 + k] * 0.7; n++;
  }
  return n;
}

// Writes the hand's 15 bone transforms, as dual quaternions in rig space,
// into `out` from float `at`.
const wJ = v3(), wT = v3(), wX = v3(), wQ = v4();
export function writeHand(H, out, at) {
  const { rig, p, J } = H, side = rig.sides[H.i], base = at + H.i * 120;
  for (let i = 0; i < 5; i++) {
    const o = 6 + (i - 1) * 3;
    const R = i ? fingerTurns(rig, i, p[o], p[o + 1], p[o + 2]) : thumbTurns(rig, p, 0);
    const j = copy3(wJ, rig.J[i][0]);
    J[i * 12] = j[0]; J[i * 12 + 1] = j[1]; J[i * 12 + 2] = j[2];
    for (let k = 0; k < 3; k++) {
      const q = R[k], b = i * 3 + k, w = base + b * 8;
      const t = subTo(wT, j, qvTo(wT, q, rig.J[i][k]));
      // Into rig space: x' = Q x + T.
      const ax = outTo(wX, side, q), sg = (q[3] < 0 ? -1 : 1), h = side.hand * sg;
      const qx = ax[0] * h, qy = ax[1] * h, qz = ax[2] * h, qw = q[3] * sg;
      const A = side.at, tr = fromHandTo(wT, side, t), ra = qvTo(wX, set4(wQ, qx, qy, qz, qw), A);
      const tx = tr[0] + A[0] - ra[0], ty = tr[1] + A[1] - ra[1], tz = tr[2] + A[2] - ra[2];
      out[w] = qx; out[w + 1] = qy; out[w + 2] = qz; out[w + 3] = qw;
      out[w + 4] = 0.5 * (tx * qw + ty * qz - tz * qy);
      out[w + 5] = 0.5 * (ty * qw + tz * qx - tx * qz);
      out[w + 6] = 0.5 * (tz * qw + tx * qy - ty * qx);
      out[w + 7] = -0.5 * (tx * qx + ty * qy + tz * qz);
      addTo(j, j, qvTo(wT, q, rig.seg[i][k]));
      J[i * 12 + k * 3 + 3] = j[0]; J[i * 12 + k * 3 + 4] = j[1]; J[i * 12 + k * 3 + 5] = j[2];
    }
  }
}

// ------------------------------------------------------------ both hands
export function createPair(rig, kinds) {
  return { rig, hands: [0, 1].map((i) => createHand(rig, i, kinds[i])), seat: [[0, 0, 0], [0, 0, 0]], fresh: true };
}
const avoid = new Float64Array(4 * 24), mines = [null, null], invs = [ID, ID], ORDER = [1, 0], STILL = [0, 0, 0];

// Steps both hands of one man and writes their bones. at, turn: each
// wrist's place and rotation in rig space. free: [open, fist] per hand.
// b: { c, n, L, hold: [l, r], eyes } in rig space, or null. Returns whether
// anything was written.
export function stepPair(pair, at, turn, free, b, dt, snap, out, o) {
  const { rig, hands } = pair;
  snap ||= pair.fresh;
  let count = 0, wrote = false;
  for (let i = 0; i < 2; i++) {
    mines[i] = null; invs[i] = ID;
    if (b && b.hold[i] > 0.01) {
      const d = sub(b.c, at[i]);
      if (dot(d, d) < (b.L * 0.5 + 0.4) ** 2) {
        invs[i] = qi(turn[i]);
        mines[i] = { c: toHand(rig, i, qv(invs[i], d)), n: toHand(rig, i, qv(invs[i], b.n), 1), L: b.L * CM, hold: b.hold[i], eyes: b.eyes, fit: b.fit ? b.fit[i] : null };
        ownOf(hands[i], mines[i]);
      }
    }
  }
  let both = 0;
  if (mines[0] && mines[1]) both = Math.min(reach(hands[0], mines[0].c, mines[0].n, mines[0].L, mines[0].hold), reach(hands[1], mines[1].c, mines[1].n, mines[1].L, mines[1].hold));
  for (let n0 = 0; n0 < 2; n0++) {
    const i = ORDER[n0];
    const H = hands[i], mine = mines[i], inv = invs[i];
    H.both = snap || !H.fitted ? both : H.both + (both - H.both) * (1 - Math.exp(-dt * 12));
    let n = 0;
    if (i === 0 && count && mine) {
      const R = hands[1], s = seatOf(R);
      for (let m = 0; m < count * 4; m += 4) {
        const w = addTo(wT, at[1], qvTo(wT, turn[1], fromHandTo(wT, rig.sides[1], set3(wT, avoid[m] + s[0], avoid[m + 1] + s[1], avoid[m + 2] + s[2]))));
        const l = qvTo(wT, inv, subTo(wT, w, at[0])), M = rig.sides[0].R;
        avoid[m] = dot(M[0], l) * CM; avoid[m + 1] = dot(M[1], l) * CM; avoid[m + 2] = dot(M[2], l) * CM;
      }
      n = count;
    }
    const was = H.on, moved = stepHand(H, free[i], mine, dt, snap, n ? avoid : null, n);
    if (snap || moved > 0.02 || was !== H.on) { writeHand(H, out, o); wrote = true; }
    pair.seat[i] = H.on > 0 ? qv(turn[i], fromHandTo(wT, rig.sides[i], mulTo(wT, H.off, -H.on))) : STILL;
    if (i === 1 && H.on > 0.3 && b && b.hold[0] > 0.01) count = spheresOf(H, avoid);
  }
  pair.fresh = false;
  return wrote;
}
