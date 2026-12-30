// Players standing about before the snap, in the huddle or set at the
// line, are posed 10 to 20 times a second and drawn gliding from one pose
// to the next. pace.js decides who; this keeps the poses and does the
// gliding.
//
// What is drawn goes into m.pose and m.fk after the core has finished with
// them, and the core's own pose is put back before it looks again. Handed
// back, the difference between the two fades out over a moment.
import { NB, newPose, copy, makeFK, fkOf, blend, rebase } from "./skeleton.js";
import { qmul, qmulinv, qnlerp, qrot } from "./locomotion/math.js";
import { createShape, resetShape, DROP, SHIFT, FORE, LIFT, LEAN, ROUND, TWIST, TILT, HYAW, HPITCH, HROLL, SHRUG, HUNCH, GAZE, HEEL } from "./layers/react/poser.js";

export const SLOW = 0.1; // seconds between poses of a quiet player
export const BRISK = 0.05; // ... and of one gesturing
export const LONGEST = 0.12; // longest step an idle player takes
export const SLOWEST = 0.075; // longest frames, on average, at which anyone idles
export const STRETCH = 0.16; // longest step when frames come about 20 a second
const QUIET = 0.3; // rig units a second his fastest joint may move at SLOW
const LIVELY = 0.9; // ... and at BRISK
const SETTLE = 0.3; // seconds he stands quiet before he is slowed
const EASE = 0.12; // seconds a hand-back takes

const OFF = 0, ON = 1, BACK = 2, CATCH = 3;
const CATCHUP = 0.1; // seconds a thinned runner takes to catch up
const WATCH = [1, 4, 6, 9, 10, 11, 13, 14, 19, 20, 21, 23, 24];
const NW = WATCH.length + 1;
const ID = [0, 0, 0, 1], tq = new Float64Array(4), tv = new Float64Array(3);

// How many players are due a pose on each of the coming frames.
const RING = 32;
export const createTurns = () => ({ due: new Uint8Array(RING), n: 0 });
export function nextTurn(T, n) { T.n = n; T.due[n % RING] = 0; }

export function createIdle(sk) {
  return {
    state: OFF, quiet: 0, speed: 0, age: 0, span: 0, t: 0, keyed: false, shown: false, known: false, back: 0, ease: EASE, most: LONGEST, lag: false,
    px: 0, py: 0, ix: 0, iy: 0, face: 0, look: 0, chest: 0,
    from: newPose(sk), to: newPose(sk), out: newPose(sk), own: newPose(sk), fk: makeFK(),
    at: { x: 0, y: 0, face: 0, k: 1 }, seen: new Float64Array(NW * 3),
  };
}

const keep = (o, f) => { o.x = f.x; o.y = f.y; o.face = f.face; o.k = f.k; };
export const idling = (G) => G !== null && G.state === ON;
export const easing = (G) => G !== null && (G.state === ON || G.state === BACK);
export const catching = (G) => G !== null && G.state === CATCH;

// How fast his fastest joint moved over the ground since the last look.
export function measure(G, m, dt) {
  const f = m.frame, g = m.fk.gp, W = G.seen, c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k;
  qrot(tv, 0, m.fk.gq, 24, 0, 0.08, 0.2);
  let most = 0;
  for (let i = 0; i < NW; i++) {
    let x, y, z;
    if (i < WATCH.length) { const o = WATCH[i] * 3; x = g[o]; y = g[o + 1]; z = g[o + 2]; }
    else { x = g[18] + tv[0]; y = g[19] + tv[1]; z = g[20] + tv[2]; }
    const wx = f.x + z * c - x * s, wy = f.y + z * s + x * c, wz = y * f.k, j = i * 3;
    const dx = wx - W[j], dy = wy - W[j + 1], dz = wz - W[j + 2], d = dx * dx + dy * dy + dz * dz;
    if (d > most) most = d;
    W[j] = wx; W[j + 1] = wy; W[j + 2] = wz;
  }
  const v = G.known && dt > 0 ? Math.sqrt(most) / f.k / dt : 0;
  // Quick to notice a gesture, slower to trust the calm after it.
  G.speed = !G.known ? 0 : v > G.speed ? v : G.speed + (v - G.speed) * Math.min(1, dt / 0.15);
  G.known = true;
  return v;
}

// ---- Looking ahead in a move of layers/react/moves.js.
const S0 = createShape(), S1 = createShape();
// Rig units each channel moves some part of the body.
const LEVER = new Float64Array(S0.c.length);
for (const [k, l] of [[DROP, 1], [SHIFT, 1], [FORE, 1], [LIFT, 1], [LEAN, 0.6], [ROUND, 0.4], [TWIST, 0.3], [TILT, 0.6], [HYAW, 0.2], [HPITCH, 0.2], [HROLL, 0.2], [SHRUG, 0.3], [HUNCH, 0.3], [GAZE, 0.15], [HEEL, 0.15]]) LEVER[k] = l;
// Fields of a hand in poser.js.
const H_ON = 0, H_AT = 1, H_X = 2, H_BW = 21;
const HAND = [0.65, 0.35, 0.15, 0.35, 0.5, 0.65]; // rig units per unit of each anchor
function shapeAt(S, A, t) { resetShape(S); S.flip = A.flip; A.move.fn(S, t * A.rate, A.v); return S; }
function moved(a, b) {
  let most = 0;
  for (let k = 0; k < LEVER.length; k++) { const d = Math.abs(a.c[k] - b.c[k]) * LEVER[k]; if (d > most) most = d; }
  for (let i = 0; i < 2; i++) {
    const p = a.a[i], q = b.a[i];
    if (p[H_AT] !== q[H_AT]) return 1;
    const dx = p[H_X] - q[H_X], dy = p[H_X + 1] - q[H_X + 1], dz = p[H_X + 2] - q[H_X + 2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) * (HAND[p[H_AT]] || 0.6) + Math.abs(p[H_BW] - q[H_BW]) + Math.abs(p[H_ON] - q[H_ON]) * 0.5;
    if (d > most) most = d;
  }
  return most;
}
// About how fast the move of actor `A` will carry him in the next `over`
// seconds.
export function foresee(A, over) {
  if (!A.move || !A.move.fn) return 0;
  const B = A.B, h = over / 3;
  // Blending into another move, or shifting his feet.
  if (B.carry > 0.02 || B.feet[0].u >= 0 || B.feet[1].u >= 0) return Infinity;
  let v = 0, a = shapeAt(S0, A, A.t), b = S1;
  for (let i = 1; i <= 3; i++) {
    const w = moved(a, shapeAt(b, A, A.t + i * h)) / h;
    if (w > v) v = w;
    const s = a; a = b; b = s;
  }
  return v;
}

// Seconds between poses for how he moves; `near` scales what is allowed.
export function gapFor(G, near, ahead) {
  const v = Math.max(G.speed, ahead);
  if (v > LIVELY * near) return 0;
  return v > QUIET * near ? BRISK : SLOW;
}

// Longest span at a frame time of `avg`: slow frames may span two.
const longest = (avg) => (avg > 0.04 ? Math.min(STRETCH, Math.max(LONGEST, 2.5 * avg)) : LONGEST);

// Frames between poses at a frame time of `avg`.
export function framesFor(gap, avg) {
  if (!(gap > 0)) return 1;
  let per = Math.round(gap / avg);
  const most = longest(avg) - 0.005;
  while (per > 1 && per * avg > most) per--;
  return Math.max(1, per);
}

// Books the least crowded frame between `lo` and `hi` from now, the one
// nearest `per` among equals. Returns the seconds until then.
function book(T, per, lo, hi, avg) {
  const most = Math.max(1, Math.min(RING - 2, Math.floor((longest(avg) - 0.005) / avg)));
  hi = Math.min(hi, most); lo = Math.max(1, Math.min(lo, hi)); per = Math.max(lo, Math.min(per, hi));
  let best = per, cost = Infinity;
  for (let k = lo; k <= hi; k++) {
    const c = T.due[(T.n + k) % RING] + 0.4 * Math.abs(k - per);
    if (c < cost) { cost = c; best = k; }
  }
  T.due[(T.n + best) % RING]++;
  return best * avg;
}

// Whether a frame of `dt` may pass without posing him.
export const waits = (G, dt) => G.age + dt < G.span - 0.5 * dt && G.age + 1.5 * dt <= G.most;

// After a full-rate pose of a player who may idle: whether he starts now.
export function settles(G, dt, gap, avg) {
  G.quiet = gap > 0 && framesFor(gap, avg) > 1 ? G.quiet + dt : 0;
  return G.quiet >= SETTLE && G.state === OFF;
}

export function enter(G, m, gap, T, avg) {
  G.state = ON; G.age = G.t = 0; G.keyed = false;
  const per = framesFor(gap, avg);
  G.span = book(T, per, 1, per, avg); G.most = longest(avg);
  copy(G.from, m.pose); copy(G.to, m.pose); copy(G.out, m.pose);
  keep(G.at, m.frame);
}

// He has been posed again while idling, `took` seconds after the last.
export function rekey(G, m, gap, took, T, avg) {
  rebase(copy(G.from, G.out), G.at, m.frame);
  copy(G.to, m.pose);
  keep(G.at, m.frame);
  // The glide lasts about as long as the motion it shows.
  const per = framesFor(gap, avg), lo = Math.max(2, per - 1, Math.ceil(Math.round(took / avg) * 0.75));
  G.age = G.t = 0; G.span = book(T, per, lo, Math.max(lo, per + 1), avg); G.most = longest(avg);
}

// Back to every frame: how far what was drawn lagged the core fades out.
// `share` of the step just taken is eased in as well, when that step
// covered several frames.
export function leave(G, m, share) {
  G.state = BACK; G.back = 0; G.quiet = 0;
  const D = G.from, P = G.to, O = G.out;
  if (share > 0) blend(P, P, rebase(copy(D, m.pose), m.frame, G.at), share);
  let most = 0;
  for (let i = 4; i < NB * 4; i += 4) {
    qmulinv(D.q, i, O.q, i, P.q, i);
    const a = 1 - Math.abs(D.q[i + 3]);
    if (a > most) most = a;
  }
  for (let i = 0; i < 3; i++) D.p[i] = O.p[i] - P.p[i];
  D.c[0] = O.c[0] - P.c[0]; D.c[1] = O.c[1] - P.c[1];
  // Larger differences take a little longer.
  G.ease = EASE + Math.min(0.1, Math.sqrt(most) * 0.8);
}

export function drop(G) { G.lag = false; G.state = OFF; G.quiet = 0; G.known = false; G.speed = 0; G.keyed = false; }

// Puts the pose to draw into m.pose and m.fk.
export function show(G, m, dt) {
  if (G.state === OFF) return;
  const P = m.pose, F = m.fk;
  if (G.state === ON) {
    G.t += dt;
    const u = G.span > 0 ? Math.min(1, G.t / G.span) : 1;
    if (u >= 0.999) copy(G.out, G.to); else blend(G.out, G.from, G.to, u);
    stash(G, m);
    copy(P, G.out);
  } else {
    G.back += dt;
    const u = G.back / G.ease;
    if (u >= 1) { G.state = OFF; return; }
    const w = 1 - u * (0.6 + 0.4 * u * (3 - 2 * u)), D = G.from;
    stash(G, m);
    for (let i = 4; i < 108; i += 4) { qnlerp(tq, 0, ID, 0, D.q, i, w); qmul(P.q, i, tq, 0, P.q, i); }
    P.p[0] += D.p[0] * w; P.p[1] += D.p[1] * w; P.p[2] += D.p[2] * w;
    P.c[0] += D.c[0] * w; P.c[1] += D.c[1] * w;
  }
  fkOf(m.sk, P, F);
}

function stash(G, m) {
  copy(G.own, m.pose);
  G.fk.gq.set(m.fk.gq); G.fk.gp.set(m.fk.gp);
  G.shown = true;
}

// Gives the core its own pose back.
export function restore(G, m) {
  if (!G.shown) return;
  G.shown = false;
  if (G.lag) copy(G.out, m.pose);
  copy(m.pose, G.own);
  m.fk.gq.set(G.fk.gq); m.fk.gp.set(G.fk.gp);
  m.offX = m.offZ = 0;
}

// A runner posed every other frame or so is drawn part way from the pose
// before (`m.prev`) to this one, `u` of the way, so his limbs move on
// every frame. His root goes on with him; a turn of it is shared out too.
export function midway(G, m, u) {
  stash(G, m);
  G.lag = true;
  blend(m.pose, m.prev, G.own, u);
  const f = m.frame;
  let d = m.before.face - f.face;
  if (d > 1e-4 || d < -1e-4) {
    d = Math.atan2(Math.sin(d), Math.cos(d));
    keep(G.at, f); G.at.face = f.face + d * (1 - u);
    rebase(m.pose, G.at, f);
  }
  fkOf(m.sk, m.pose, m.fk);
}

// Back at every frame, a thinned runner makes up what his limbs lagged
// over a few frames. `u` > 0: he was last drawn at `m.prev` and is due
// `u` of the way on; else he was last drawn midway.
export function catchUp(G, m, u) {
  const D = G.from, O = G.out, P = u > 0 ? m.pose : G.own;
  if (u > 0) blend(O, m.prev, P, u);
  for (let i = 4; i < 108; i += 4) qmulinv(D.q, i, O.q, i, P.q, i);
  for (let i = 0; i < 3; i++) D.p[i] = O.p[i] - P.p[i];
  D.c[0] = O.c[0] - P.c[0]; D.c[1] = O.c[1] - P.c[1];
  G.state = CATCH; G.back = 0; G.ease = CATCHUP; G.lag = false;
}
