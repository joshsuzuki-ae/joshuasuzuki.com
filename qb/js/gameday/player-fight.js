import { DIM } from "./rig.js";

// The fight in the trenches. Two men with their hands on each other trade
// shoves: one drives in sharply and the other is knocked back, and both
// settle again more slowly. The pair's weight goes from side to side. Each
// man chops his feet in bursts between braced holds and brings his hands
// off one at a time to strike again. Whoever gains ground drives more
// often, lower and harder; whoever loses it is knocked back further. A
// lineman left without a man in pass protection keeps himself ready the
// same way, more quietly.
//
// The shoves and the hands come from the play's clock, so a slowed play
// slows them, a held one holds them, both men of a pair share them, and a
// frame sought in a replay has them. The feet carry over from frame to
// frame. Every snap deals each man his own tempo. Lengths are yards of a
// man of life size, angles radians, times seconds.

export const FIGHT = {
  // Comes in after the first hit has been taken (his hands and trunk a
  // little after his feet), and goes out faster.
  after: 0.12,
  later: 0.24,
  into: 0.4,
  out: 0.3,
  // Chop steps: seconds in the air, seconds down between steps, lift, and
  // seconds braced between bursts.
  takes: 0.155,
  rests: 0.03,
  holds: [0.3, 0.48],
  idleTakes: 0.2,
  idleRests: 0.14,
  lifts: 0.13,
  wide: 0.165,
  swap: 0.1,
  // How near another man's legs a foot may land.
  clear: 0.32,
  // Ground speed (yards a second) over which the stride takes over.
  strides: [2.2, 3.2],
  // Seconds a shove and its recovery take for the quickest and the slowest
  // pair, and seconds the shove itself takes.
  beats: [0.8, 1.4],
  hits: 0.16,
  // Seconds a shift of weight to the other side takes, and how much of
  // that shift the feet go with.
  moves: 0.28,
  follows: 0.7,
  // The furthest the trunk and the head tip sideways.
  tips: [0.09, 0.05],
  // Hands: seconds a cycle for each hand, and how much of it a reset takes.
  cycle: 1.25,
  resets: 0.46,
  rushCycle: 1.7,
  rushResets: 0.3,
};

// How far each side works. A blocker's hands stay inside and low and a
// rusher's outside and high, so that their arms keep out of each other's
// way. Hands: drawn back; down and out from the usual grip, and the range
// they wander over; the elbow's swing. Trunk: lean at rest, forward
// driving and back when driven; travel with it; roll; shift of the hips sideways;
// crouch at rest, with each step and driving; twist.
const BLOCKER = { back: 0.4, down: [0.01, 0.16], out: [-0.06, 0.1], elbow: [-0.1, 0.25], lean: [0.03, 0.13, 0.08], go: [0.05, 0.02], roll: 0.1, side: 0.14, crouch: [0.02, 0.03, 0.04], twist: 0.14 };
const RUSHER = { back: 0.09, down: [-0.02, 0.08], out: [0.02, 0.07], elbow: [-0.05, 0.25], lean: [0, 0.1, 0.05], go: [0.05, 0.0], roll: 0.09, side: 0.14, crouch: [0.01, 0.025, 0.03], twist: 0.06 };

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
// The nth number (0..1) dealt to a seed.
const deal = (seed, n) => frac(Math.sin(seed * 91.7 + n * 12.9898) * 43758.5453);
// An even but unrepeating swing in -1..1.
const sway = (t, f, s) => 0.65 * Math.sin(TAU * (t * f + s)) + 0.35 * Math.sin(TAU * (t * f * 1.618 + s * 3.7));

// What tells one snap's fights from another's.
export function snapKey(state) {
  const S = state.setup;
  return `${S ? S.seed : ""}|${state.los}|${state.concept}|${state.formation}`;
}

export function createFight(id, side, snap = "") {
  const seed = seedOf(`${id}|${snap}`);
  return {
    id, snap, seed, tempo: deal(seed, -7), def: side === "D", t: 0, on: 0, w: 0, up: 0, idle: 0, waits: 0, over: null, plant: 0.13,
    man: null, pair: 0, from: null, room: 0.5, heads: 0.5, square: 1, gain: 0,
    chop: 0, weight: 0, drove: 0.5, left: 0, burst: 0, chops: 0, brief: false, stands: 0, rush: false, at: null,
    hands: [[0, 0, 0, 0], [0, 0, 0, 0]],
    trunk: { fwd: 0, side: 0, down: 0, pitch: 0, roll: 0, twist: 0, nod: 0, tip: 0, shift: 0, going: 0 }, axis: [0, 0],
  };
}

const cycleOf = (F) => (F.def ? FIGHT.rushCycle : FIGHT.cycle) * (0.85 + 0.3 * deal(F.seed, -3));
const resetU = (F, h) => frac(F.t / cycleOf(F) + F.seed * 5 + h * 0.5) / (F.def ? FIGHT.rushResets : FIGHT.resets);
// How far hand `h` is pulled off the man (0..1): drawn back over the first
// part of a reset and driven in over a shorter one.
function resetAt(F, h) {
  const u = resetU(F, h);
  if (u >= 1) return 0;
  return u < 0.6 ? smooth(0, 0.6, u) : 1 - smooth(0.6, 1, u);
}

// How much of a shift of weight is left by the next.
const SETTLES = 0.75;
// The exchange of a pair at `clock`. push: +1 the defender drives, -1 the
// blocker. side: where the pair's weight is, in -1..1, to the defender's
// right; going: where this shove is taking it. lead: how much ground the defender is gaining (-1..1).
function exchange(seed, clock, lead, out) {
  const len = FIGHT.beats[0] + (FIGHT.beats[1] - FIGHT.beats[0]) * deal(seed, -1);
  const x = clock / len + seed * 7, n = Math.floor(x);
  // (Each shove sets off at its own moment of its beat.)
  const lag = (b) => 0.25 * deal(seed, b * 3 + 1);
  let b = n;
  if ((x - n) < lag(n)) b = n - 1;
  const t0 = b + lag(b), span = (b + 1 + lag(b + 1) - t0) * len, s = (x - t0) * len;
  const hit = smooth(0, FIGHT.hits, s);
  const force = hit * (1 - smooth(FIGHT.hits + 0.05, Math.max(FIGHT.hits + 0.3, span * 0.95), s));
  const odds = 0.5 + 0.32 * lead;
  const who = 2 * smooth(-0.06, 0.06, odds - deal(seed, b * 3)) - 1;
  out.push = who * force * (0.8 + 0.3 * deal(seed, b * 3 + 2));
  // (The same shove carries the pair's weight to the side, most often
  // across to the other one.)
  const flip = (q) => deal(seed, q * 7 + 0.25) < 0.25;
  const full = (q) => {
    let d = ((q + Math.floor(seed * 10)) & 1 ? 1 : -1);
    for (let j = (q & ~3); j <= q; j++) if (flip(j)) d = -d;
    return d * (0.7 + 0.3 * deal(seed, q * 5 + 0.5));
  };
  // (It sets off quickly and settles back a little after.)
  const to1 = full(b), from1 = SETTLES * full(b - 1), over = FIGHT.moves * (0.85 + 0.4 * deal(seed, b * 5 + 1.5));
  const moved = s < over ? from1 + (to1 - from1) * smooth(0, over, s) : to1 * (1 - (1 - SETTLES) * smooth(over, span, s));
  const easy = 0.4 * sway(clock, 0.7 + 0.6 * deal(seed, -5), seed);
  out.side = 0.9 * moved + easy;
  out.going = 0.9 * (s < over ? to1 : moved) + easy;
  return out;
}
const EX = { push: 0, side: 0, going: 0 };

// One step of a man's fight.
// o: { engaged, man, idle, clock (the play's time), dt, sought (a frame
// jumped to mid-play), gap (yards of his size between their hips), heads
// (the same between their helmets), square (0..1, how squarely they face),
// ax, ay (the way to the other man),
// gain (yards a second he advances), size (the scale he is drawn at), stands (his feet step on the turf) }
export function stepFight(F, o) {
  const dt = o.sought ? 1 : o.dt;
  F.t = o.clock;
  if (o.engaged) {
    if (F.man !== o.man) {
      // (Turned to another man mid-fight, he goes over gradually.)
      if (F.up > 0) F.from = { ...F.trunk, u: 0 };
      F.man = o.man;
      F.pair = seedOf(`${F.def || !o.man ? F.id : o.man}|${F.snap}|pair`);
    }
    F.on = o.sought ? Math.max(F.on, 1) : F.on + dt;
  } else F.on = 0;
  const ease = (v, after) => v + clamp((o.engaged ? smooth(after, after + FIGHT.into, F.on) : 0) - v, -dt / FIGHT.out, dt / FIGHT.into);
  F.over = null;
  F.w = ease(F.w, FIGHT.after);
  // (A brief run block: all of him at once.)
  F.up = ease(F.up, F.brief ? 0 : FIGHT.later);
  // (On striding legs his hips keep to his stride.)
  F.stands += ((o.stands ? 1 : 0) - F.stands) * (o.sought ? 1 : 1 - Math.exp(-dt * 10));
  // (Ready only once he has waited a moment with no man.)
  F.waits = o.idle && !o.engaged ? F.waits + dt : 0;
  F.idle += clamp((F.waits > 0.3 ? 1 : 0) - F.idle, -dt / 0.3, dt / 0.5);
  if (!fighting(F)) {
    F.from = null;
    return F;
  }
  const e = o.sought ? 1 : 1 - Math.exp(-dt * 8);
  if (o.engaged) {
    F.room += (smooth(0.7, 1.1, o.gap) - F.room) * e;
    F.heads += (smooth(0.3, 0.55, o.heads) - F.heads) * e;
    F.square += (o.square - F.square) * e;
    const q = F.axis[0] || F.axis[1] ? e : 1;
    F.axis[0] += (o.ax - F.axis[0]) * q;
    F.axis[1] += (o.ay - F.axis[1]) * q;
  }
  F.gain += (clamp(o.gain / 1.2, -1, 1) - F.gain) * (o.sought ? 1 : 1 - Math.exp(-dt * 3));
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
    const grip = 0.5 + 0.5 * sway(t, 0.8 + 0.3 * F.tempo, s + h * 0.37);
    const lift = 0.5 + 0.5 * sway(t, 1.0 + 0.4 * F.tempo, s * 2 + h * 0.61);
    H[0] = w * pull * K.back;
    H[1] = w * (K.down[0] + K.down[1] * lift);
    H[2] = w * (K.out[0] + K.out[1] * grip);
    H[3] = w * (K.elbow[0] + K.elbow[1] * (u < 1 ? Math.sin(Math.PI * u) : 0));
  }

  // The trunk.
  const T = F.trunk;
  const sign = F.def ? 1 : -1;
  exchange(F.pair, t, F.gain * sign, EX);
  const push = EX.push * sign, sway2 = EX.side * sign;
  const wins = Math.max(0, F.gain), loses = Math.max(0, -F.gain);
  const drive = Math.max(0, push), give = Math.max(0, -push);
  // (Off the square there is less room to lean in.)
  const amp = w * (0.9 + 0.1 * F.square), lean = w * (0.7 + 0.3 * F.square);
  // (Seen from further off, the hips travel further.)
  const far = 1.1 + 0.3 * smooth(1, 1.14, o.size);
  const strike = resetAt(F, 1) - resetAt(F, 0);
  // Driving, his weight carries on in; driven, he is rocked back.
  const fwd = Math.min(1, drive * (0.8 + 0.4 * wins) + 0.2 * wins) * (0.5 + 0.5 * F.square);
  const back = give * (0.8 + 0.5 * loses);
  T.pitch = lean * ((K.lean[0] + fwd * K.lean[1]) * F.heads - back * K.lean[2]) + calm * 0.035 * sway(t, 0.6, s);
  T.fwd = F.stands * lean * (drive * K.go[0] * F.room - back * K.go[1]);
  T.roll = clamp(amp * (sway2 * K.roll + 0.02 * F.weight), -FIGHT.tips[0], FIGHT.tips[0]) + calm * 0.04 * F.weight;
  // (The pair shift together, so their arms keep their spacing.)
  const hip = F.stands * w * K.side * far;
  T.shift = hip * sway2;
  // (Where the shift is going, for his feet to be there with it.)
  T.going = hip * EX.going * sign;
  T.side = F.stands * calm * 0.03 * F.weight;
  // (His head carries a little further than his trunk.)
  T.tip = clamp(amp * sway2 * 0.05 * far, -FIGHT.tips[1], FIGHT.tips[1]);
  T.nod = amp * (drive * 0.03 - give * (0.14 + 0.1 * loses));
  T.down = F.stands * (amp * (K.crouch[0] + K.crouch[1] * F.chop + K.crouch[2] * Math.max(drive, 0.6 * wins)) + calm * (0.01 + 0.02 * F.chop));
  T.twist = amp * (strike * K.twist + 0.06 * EX.side) + calm * 0.12 * sway(t, 0.5, s * 4.1);
  if (F.from) {
    F.from.u += dt / 0.3;
    const q = smooth(0, 1, F.from.u);
    if (q >= 1) F.from = null;
    else for (const key in T) T[key] = F.from[key] + (T[key] - F.from[key]) * q;
  }
  return F;
}

export const fighting = (F) => F.w > 1e-4 || F.up > 1e-4 || F.idle > 1e-4;

// Footwork. nextChop: [seconds in the air, lift] of his next chop, which
// spends one step of the burst under way. chopDue: whether, both feet
// down for `rest` seconds, he takes another.
export function nextChop(F) {
  const q = deal(F.seed, ++F.chops * 1.7);
  F.plant = 0.13;
  if (F.w <= 0.5) return [FIGHT.idleTakes * (0.9 + 0.25 * q), FIGHT.lifts * 0.55];
  if (F.left <= 0) {
    F.burst++;
    F.left = 2 + Math.floor(deal(F.seed, F.burst + 0.3) * 2);
  }
  F.left--;
  // (The last step of a burst plants further on, to brace there.)
  F.plant = F.left ? (F.def ? 0.18 : 0.12) : 0.22;
  const hard = 0.5 + 0.5 * F.gain;
  return [FIGHT.takes * (0.82 + 0.36 * F.tempo) * (0.92 + 0.16 * q) * (1.06 - 0.12 * hard), FIGHT.lifts * (0.85 + 0.35 * F.tempo) * (0.85 + 0.3 * q) * (0.9 + 0.25 * hard)];
}
export function chopDue(F, rest) {
  const q = deal(F.seed, F.burst + 11);
  if (F.w <= 0.5) return rest >= FIGHT.idleRests * (0.6 + 1.6 * deal(F.seed, F.chops));
  if (F.left > 0) return rest >= FIGHT.rests * (0.5 + q);
  // (Gaining ground, he braces for less time.)
  const hold = FIGHT.holds[0] + (FIGHT.holds[1] - FIGHT.holds[0]) * q;
  return F.burst === 0 ? rest >= 0.15 * q : rest >= hold * (1 - 0.35 * F.gain);
}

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
  // (The pair's shift runs square across the line between them.)
  const al = Math.hypot(F.axis[0], F.axis[1]);
  const qx = al > 0.3 ? F.axis[1] / al : rx, qy = al > 0.3 ? -F.axis[0] / al : ry;
  const ox = (fx * T.fwd + rx * T.side + qx * T.shift) * k, oy = (fy * T.fwd + ry * T.side + qy * T.shift) * k, oz = -T.down * k;
  const shift = (v) => {
    v[0] += ox;
    v[1] += oy;
    v[2] += oz;
  };
  const moved = Math.hypot(ox, oy, oz) / k;
  F.over = [ox, oy];
  F.went = [qx * T.going * k, qy * T.going * k];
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
  const tx = fx * T.nod + rx * T.tip, ty = fy * T.nod + ry * T.tip;
  const U = J.headUp, G = J.headFwd;
  const onU = tx * U[0] + ty * U[1], onG = tx * G[0] + ty * G[1];
  for (let n = 0; n < 3; n++) {
    G[n] -= U[n] * onG;
    U[n] += (n === 0 ? tx : n === 1 ? ty : 0) - U[n] * onU;
  }
  for (const v of [U, G]) {
    const l = Math.hypot(v[0], v[1], v[2]);
    for (let n = 0; n < 3; n++) v[n] /= l;
  }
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
export function chopSpot(F, i, n) {
  const side = i ? 1 : -1;
  const lead = Math.floor(n / 5 + F.seed * 3) % 2 === i ? 1 : -1;
  const j = deal(F.seed, n * 2.1) - 0.5, j2 = deal(F.seed, n * 3.3 + 0.7) - 0.5;
  const stag = FIGHT.swap * (0.5 + 0.5 * F.drove);
  return [side * (FIGHT.wide + j * 0.07), clamp(lead * stag - 0.14 - (F.def ? 0.05 : 0.04) * F.drove + j2 * 0.08, -0.3, -0.05)];
}

// Moves landing spot `to` of the foot under `hip` clear of the legs of the
// men near `me`. all: [{ id, x, y, legs: [[knee x, y, ankle x, y], ...] }].
// The middle of his shin and his ankle keep FIGHT.clear away from theirs.
export function clearOf(to, hip, all, id, k) {
  const want = FIGHT.clear * k;
  for (let pass = 0; pass < 2; pass++)
    for (const o of all) {
      if (o.id === id || Math.abs(o.x - to[0]) > 1.3 * k || Math.abs(o.y - to[1]) > 1.3 * k) continue;
      for (const L of o.legs) {
        let px = 0, py = 0, most = 0;
        for (let a = 0.6; a <= 1.01; a += 0.4)
          for (let b = 0; b <= 1; b++) {
            const mx = hip[0] + (to[0] - hip[0]) * a, my = hip[1] + (to[1] - hip[1]) * a;
            let dx = mx - L[b * 2], dy = my - L[b * 2 + 1];
            const d = Math.hypot(dx, dy);
            if (d >= want || want - d <= most) continue;
            // (Straight on, back toward his own hips.)
            if (d < 1e-3) [dx, dy] = [hip[0] - o.x, hip[1] - o.y];
            const l = Math.hypot(dx, dy) || 1;
            most = want - d;
            [px, py] = [dx / l, dy / l];
          }
        const by = Math.min(most, 0.15 * k) * 0.8;
        to[0] += px * by;
        to[1] += py * by;
      }
    }
  return to;
}
