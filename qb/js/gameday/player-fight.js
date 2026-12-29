import { DIM } from "./rig.js";

// The fight in the trenches. A man with his hands on another works: his
// feet chop, his hands come off one at a time and strike again, his weight
// goes from foot to foot and his trunk surges, twists and rocks. A lineman
// left without a man in pass protection keeps himself ready the same way,
// more quietly.
//
// Everything here is made from the play's clock and the players' ids, so a
// slowed play slows it, a held one holds it, and both men of a pair move
// together: as one surges in, the other gives. Lengths are yards of a man
// of life size, angles radians, times seconds.

export const FIGHT = {
  // Comes in after the first hit has been taken (his hands and trunk a
  // little after his feet), and goes out faster.
  after: 0.12,
  later: 0.2,
  into: 0.4,
  out: 0.3,
  // Chop steps: seconds in the air, seconds down between steps, lift.
  takes: 0.17,
  rests: 0.035,
  idleTakes: 0.2,
  idleRests: 0.14,
  lifts: 0.13,
  wide: 0.23,
  swap: 0.13,
  // Ground speed (yards a second) over which the stride takes over.
  strides: [2.2, 3.2],
  // Hands: seconds a cycle for each hand, and how much of it a reset takes.
  cycle: 1.25,
  resets: 0.46,
  rushCycle: 1.6,
  rushResets: 0.32,
};

// How far each side works. A blocker's hands stay inside and low and a
// rusher's outside and high, so that their arms keep out of each other's
// way. Hands: drawn back; down and out from the usual grip, and the range
// they wander over; the elbow's swing. Trunk: lean forward and back,
// travel with it, roll, side sway, crouch, twist.
const BLOCKER = { back: 0.3, down: [0.01, 0.16], out: [-0.06, 0.1], away: 0, elbow: [-0.1, 0.25], lean: [0.03, 0.12, 0.07], go: [0.03, 0.01], roll: 0.15, side: 0.04, crouch: [0.04, 0.035, 0.025], twist: 0.14 };
const RUSHER = { back: 0.13, down: [-0.05, 0.09], out: [0.02, 0.08], away: 0.03, elbow: [-0.05, 0.25], lean: [0, 0.12, 0.05], go: [0.03, 0.01], roll: 0.14, side: 0.035, crouch: [0.01, 0.03, 0.02], twist: 0.06 };

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const frac = (x) => x - Math.floor(x);

function seedOf(id) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}
// An even but unrepeating swing in -1..1.
const sway = (t, f, s) => 0.65 * Math.sin(TAU * (t * f + s)) + 0.35 * Math.sin(TAU * (t * f * 1.618 + s * 3.7));

export function createFight(id, side) {
  return { id, at: null, seed: seedOf(id), def: side === "D", t: 0, on: 0, w: 0, up: 0, idle: 0, man: null, pair: 0, room: 0.5, heads: 0.5, chop: 0, weight: 0, drove: 0.5, brief: false, stands: 0, rush: false, hands: [[0, 0, 0, 0], [0, 0, 0, 0]], trunk: { fwd: 0, side: 0, down: 0, pitch: 0, roll: 0, twist: 0 } };
}

// How far hand `h` is pulled off the man (0..1) at the fight's time: drawn
// back over the first part of a reset and driven in over a shorter one.
function resetAt(F, h) {
  const u = resetU(F, h);
  if (u >= 1) return 0;
  return u < 0.55 ? smooth(0, 0.55, u) : 1 - smooth(0.55, 1, u);
}
function resetU(F, h) {
  const cycle = (F.def ? FIGHT.rushCycle : FIGHT.cycle) * (0.9 + 0.2 * F.seed);
  return frac(F.t / cycle + F.seed * 5 + h * 0.5) / (F.def ? FIGHT.rushResets : FIGHT.resets);
}

// One step of a man's fight.
// o: { engaged, man, idle, clock (the play's time), dt, gap (yards of his
// size between their hips), heads (the same between their helmets),
// stands (his feet step on the turf) }
export function stepFight(F, o) {
  const dt = o.dt;
  F.t += dt;
  if (o.engaged) {
    if (F.man !== o.man && F.w <= 0 && F.up <= 0) {
      F.man = o.man;
      F.pair = seedOf(F.def || !o.man ? F.id : o.man);
    }
    F.on += dt;
  } else F.on = 0;
  const ease = (v, after) => v + clamp((o.engaged ? smooth(after, after + FIGHT.into, F.on) : 0) - v, -dt / FIGHT.out, dt / FIGHT.into);
  F.w = ease(F.w, FIGHT.after);
  // (A brief run block: all of him at once.)
  F.up = ease(F.up, F.brief ? 0 : FIGHT.later);
  // (On striding legs his hips keep to his stride.)
  F.stands += ((o.stands ? 1 : 0) - F.stands) * (1 - Math.exp(-dt * 10));
  F.idle += clamp((o.idle && !o.engaged ? 1 : 0) - F.idle, -dt / 0.3, dt / 0.5);
  if (!fighting(F)) return F;
  if (o.engaged) {
    const e = 1 - Math.exp(-dt * 8);
    F.room += (smooth(0.7, 1.1, o.gap) - F.room) * e;
    F.heads += (smooth(0.3, 0.55, o.heads) - F.heads) * e;
  }
  const w = smooth(0, 1, F.up);
  const calm = smooth(0, 1, F.idle);
  const s = F.seed, t = F.t;
  const K = F.def ? RUSHER : BLOCKER;

  // Hands: [back, down, out, the elbow's swing out].
  for (let h = 0; h < 2; h++) {
    const H = F.hands[h];
    const pull = resetAt(F, h);
    const u = resetU(F, h);
    // (His grips wander over the man.)
    const grip = 0.5 + 0.5 * sway(t, 0.9, s + h * 0.37);
    const lift = 0.5 + 0.5 * sway(t, 1.2, s * 2 + h * 0.61);
    H[0] = w * pull * K.back;
    H[1] = w * (K.down[0] + K.down[1] * lift);
    H[2] = w * (K.out[0] + K.out[1] * grip + K.away * pull);
    H[3] = w * (K.elbow[0] + K.elbow[1] * (u < 1 ? Math.sin(Math.PI * u) : 0));
  }

  // The trunk.
  const T = F.trunk;
  const sign = F.def ? 1 : -1;
  const surge = sway(o.clock, 0.85 + 0.3 * F.pair, F.pair) * sign;
  const roll = sway(o.clock, 0.7 + 0.25 * F.pair, F.pair * 1.9);
  const strike = resetAt(F, 1) - resetAt(F, 0);
  const bob = F.chop;
  // (Forward only as far as there is room between them.)
  T.pitch = w * (K.lean[0] * F.heads + surge * (surge > 0 ? K.lean[1] * F.heads : K.lean[2])) + calm * 0.035 * sway(t, 0.6, s);
  T.fwd = F.stands * w * surge * (surge > 0 ? K.go[0] * F.room : K.go[1]);
  T.roll = (w * 0.03 + calm * 0.04) * F.weight + w * roll * K.roll * sign;
  T.side = F.stands * ((w * K.side + calm * 0.03) * F.weight + w * roll * 0.02 * sign);
  T.down = F.stands * w * (K.crouch[0] + K.crouch[1] * bob + K.crouch[2] * (0.5 + 0.5 * surge)) + F.stands * calm * (0.01 + 0.02 * bob);
  // (Both men turn the same way round, his right shoulder back as the
  // other's left comes on.)
  T.twist = w * (strike * K.twist + 0.07 * sway(o.clock, 0.65, F.pair * 4.1)) + calm * 0.12 * sway(t, 0.5, s * 4.1);
  return F;
}

export const fighting = (F) => F.w > 1e-4 || F.up > 1e-4 || F.idle > 1e-4;

// Re-bends a limb from `a` toward `to` the way it bent before, eased in
// with how far it was moved: a nearly straight limb then cannot flip.
function rebend(a, mid, end, to, bias, l1, l2, moved, jointed) {
  const share = smooth(0, 0.03, moved);
  if (share <= 0) return [mid, end];
  const [m, e] = jointed(a, to, [mid[0] + bias[0], mid[1] + bias[1], mid[2] + bias[2]], l1, l2);
  if (share >= 1) return [m, e];
  return [mid.map((v, n) => v + (m[n] - v) * share), end.map((v, n) => v + (e[n] - v) * share)];
}

// Moves J's trunk, head and arms by the fight. His feet stay where they
// were and his knees bend to suit (jointed: captured.js). (fx, fy): the way
// he faces.
export function rockBody(J, F, fx, fy, jointed) {
  const T = F.trunk, k = J.k;
  const rx = fy, ry = -fx;
  const ox = (fx * T.fwd + rx * T.side) * k, oy = (fy * T.fwd + ry * T.side) * k, oz = -T.down * k;
  const shift = (v) => {
    v[0] += ox;
    v[1] += oy;
    v[2] += oz;
  };
  const moved = Math.hypot(ox, oy, oz) / k;
  // (A little ahead, so that a straight leg bends forward.)
  const ahead = [ox * 0.5 + fx * 0.08 * k, oy * 0.5 + fy * 0.08 * k, oz * 0.5];
  for (const L of J.legs) {
    shift(L.hip);
    const was = L.ankle;
    [L.knee, L.ankle] = rebend(L.hip, L.knee, was, was, ahead, DIM.thigh * k, DIM.shin * k, moved, jointed);
    for (let n = 0; n < 3; n++) L.toe[n] += L.ankle[n] - was[n];
  }
  shift(J.pelvis);
  const P = J.pelvis;
  // Lean: tip the up axis toward forward and to his right.
  const ux = fx * T.pitch + rx * T.roll, uy = fy * T.pitch + ry * T.roll;
  const ang = Math.hypot(ux, uy);
  const ax = ang > 1e-9 ? -uy / ang : 1, ay = ang > 1e-9 ? ux / ang : 0;
  const c = Math.cos(ang), sn = Math.sin(ang);
  const bend = (v, about) => {
    const x = v[0] - (about ? P[0] : 0), y = v[1] - (about ? P[1] : 0), z = v[2] - (about ? P[2] : 0);
    // Rotation about the level axis (ax, ay, 0) that brings +z toward u.
    const d = ax * x + ay * y;
    const nx = x * c + ay * z * sn + ax * d * (1 - c);
    const ny = y * c - ax * z * sn + ay * d * (1 - c);
    const nz = z * c + (ax * y - ay * x) * sn;
    v[0] = nx + (about ? P[0] : 0);
    v[1] = ny + (about ? P[1] : 0);
    v[2] = nz + (about ? P[2] : 0);
  };
  // Twist about the spine, after the lean: positive brings his right
  // shoulder back.
  const upper = [J.chest, J.neck, J.head];
  for (const A of J.arms) upper.push(A.sh, A.elbow, A.hand);
  for (const v of upper) {
    shift(v);
    bend(v, true);
  }
  for (const v of [J.spine, J.right, J.headUp, J.headFwd]) bend(v, false);
  const [sx, sy, sz] = J.spine;
  const a = -T.twist;
  const turn = (v, about, amt) => {
    const cc = Math.cos(a * amt), ss = Math.sin(a * amt);
    const C = J.chest;
    const x = v[0] - (about ? C[0] : 0), y = v[1] - (about ? C[1] : 0), z = v[2] - (about ? C[2] : 0);
    const d = (sx * x + sy * y + sz * z) * (1 - cc);
    v[0] = x * cc + (sy * z - sz * y) * ss + sx * d + (about ? C[0] : 0);
    v[1] = y * cc + (sz * x - sx * z) * ss + sy * d + (about ? C[1] : 0);
    v[2] = z * cc + (sx * y - sy * x) * ss + sz * d + (about ? C[2] : 0);
  };
  for (const A of J.arms) for (const v of [A.sh, A.elbow, A.hand]) turn(v, true, 1);
  turn(J.right, false, 1);
  turn(J.headUp, false, 0.4);
  turn(J.headFwd, false, 0.4);
  const hl = DIM.head * k;
  for (let n = 0; n < 3; n++) J.head[n] = J.neck[n] + J.headUp[n] * hl;
  // A man without a man works his hands in front of his chest.
  const calm = smooth(0, 1, F.idle);
  if (calm > 1e-3)
    for (let h = 0; h < 2; h++) {
      const A = J.arms[h], side = h ? 1 : -1;
      const pump = sway(F.t, 0.9, F.seed + h * 0.5) * calm * k;
      const rise = sway(F.t, 0.7, F.seed * 3 + h * 0.5) * calm * k;
      const d = [fx * pump * 0.08 + rx * side * rise * 0.05, fy * pump * 0.08 + ry * side * rise * 0.05, rise * 0.08 - 0.03 * calm * k];
      const to = [A.hand[0] + d[0], A.hand[1] + d[1], A.hand[2] + d[2]];
      [A.elbow, A.hand] = rebend(A.sh, A.elbow, A.hand, to, [rx * side * 0.05 * k, ry * side * 0.05 * k, -0.08 * k], DIM.upperArm * k, DIM.foreArm * k, Math.hypot(...d) / k, jointed);
    }
}

// Where foot `i` of a fighting man comes down on his nth chop, from the
// middle of his hips: [to his right, forward]. His feet swap the lead now
// and then.
export function chopSpot(F, i, n, drive) {
  const side = i ? 1 : -1;
  const lead = Math.floor(n / 6 + F.seed * 3) % 2 === i ? 1 : -1;
  const j = frac(Math.sin((n + 1) * 12.9898 + F.seed * 78.233) * 43758.5453) - 0.5;
  const j2 = frac(Math.sin((n + 1) * 39.346 + F.seed * 11.135) * 24634.6345) - 0.5;
  const stag = FIGHT.swap * (0.4 + 0.6 * drive);
  return [side * (FIGHT.wide + (F.def ? -0.02 : 0.03) + j * 0.08), clamp(lead * stag - 0.12 - (F.def ? 0.08 : 0.03) * drive + j2 * 0.1, -0.34, 0)];
}
