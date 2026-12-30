// Lays out the ball and both hands in view space and fits the body to them.
import { B, NB, P, Q, setQ, place, setArm, handQ, socketQ, fkOf, newPose, makeFK } from "../../skeleton.js";
import { add, sub, mul, mad, mix, dot, cross, len, frame, norm, perp, put3, put4, get3, ID, qi, qm, qv, qa, qs, between, within, UP, LEFT, FWD } from "../../vec.js";
import { lerp, smooth } from "../../locomotion/math.js";
import { setSocket } from "../../grip.js";

export const GIRTH = 0.305; // a football's radius over its length

const v3 = (x = 0, y = 0, z = 0) => [x, y, z];
const set = (o, a) => { o[0] = a[0]; o[1] = a[1]; o[2] = a[2]; return o; };
const into = (o, a, b, t) => { o[0] = a[0] + (b[0] - a[0]) * t; o[1] = a[1] + (b[1] - a[1]) * t; o[2] = a[2] + (b[2] - a[2]) * t; return o; };
function dirInto(o, a, b, t) {
  let x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t, z = a[2] + (b[2] - a[2]) * t, l = Math.hypot(x, y, z);
  if (l < 1e-4) return set(o, t < 0.5 ? a : b);
  o[0] = x / l; o[1] = y / l; o[2] = z / l;
  return o;
}

// One hand: `on` the ball (out: from its middle to the palm; along: where
// the fingers point; slide: along the nose in ball lengths; gap: held off
// it in arm lengths; back: wrist behind that spot in palm lengths), or
// free with the wrist `at`, fingers `fwd`, `palm`. `bend` is how far the
// wrist may turn off the forearm.
// `fit` (0..1) lays the hand exactly instead, as hold.js does: `out` and
// `along` as given, the wrist off the ball's middle by `seat` (along the
// hand's cross axis, its fingers and `out`, in rig units). `ease` (0..1)
// swings the elbow round to where the wrist bends least. `fingers` is
// what the drawn fingers are asked for (players/hands.js).
const newHand = () => ({ on: 1, out: v3(1, 0, 0), along: v3(0, 0, 1), slide: 0, gap: 0, back: 1, fit: 0, seat: v3(), ease: 0, loose: 0, fingers: null, at: v3(), fwd: v3(0, 0, 1), palm: v3(0, -1, 0), pole: v3(0, -1, 0), curl: 0.1, pull: 1, bend: 1.25 });
// body: where the middle of the shoulders sits from its usual place (arm
// lengths), and how the chest turns (twist > 0 brings the right shoulder
// forward), leans forward and rolls. `low` (0..1) hangs the throwing
// forearm from the wrist along `hang` and moves the shoulders to suit.
// `out` (0..1) lets it leave by the side edge instead. None is carried by
// mixLayout or copyLayout.
export const newLayout = () => ({ c: v3(), nose: v3(0, 0, 1), lace: v3(0, 1, 0), hands: [newHand(), newHand()], body: v3(), twist: 0, lean: 0, roll: 0, floor: v3(0, 1, 0), pad: 0.2, low: 0, hang: v3(0.4, 1, 0.3), out: 0 });

const HN = ["on", "slide", "gap", "back", "fit", "ease", "loose", "curl", "pull", "bend"], HD = ["out", "along", "fwd", "palm", "pole"];
const GRIP = new Set(["slide", "gap", "back", "fit"]);
// The ball's own frame: +Y along the nose, +X toward the laces.
const ballQ = (l) => frame(norm(l.nose), l.lace);
const tmp = [0, 0, 0];
// Mixes a direction laid on the ball in the ball's own frame, so a grip
// both sides share stays put on the laces however far the ball turns.
function onBall(o, a, b, t, ia, ib, q) {
  dirInto(tmp, qv(ia, a), qv(ib, b), t);
  return set(o, qv(q, tmp));
}
export function mixLayout(o, a, b, t) {
  if (t <= 0) return a === o ? o : copyLayout(o, a);
  if (t >= 1) return b === o ? o : copyLayout(o, b);
  const rigid = a.hands[1].fit > 0 || b.hands[1].fit > 0;
  let ia = null, ib = null, q = null;
  into(o.c, a.c, b.c, t);
  if (rigid) {
    const qa0 = ballQ(a), qb0 = ballQ(b);
    q = qs(qa0, qb0, t); ia = qi(qa0); ib = qi(qb0);
    set(o.nose, qv(q, UP)); set(o.lace, qv(q, LEFT));
  } else { dirInto(o.nose, a.nose, b.nose, t); dirInto(o.lace, a.lace, b.lace, t); }
  into(o.body, a.body, b.body, t);
  o.twist = lerp(a.twist, b.twist, t); o.lean = lerp(a.lean, b.lean, t); o.roll = lerp(a.roll, b.roll, t);
  for (let i = 0; i < 2; i++) {
    const H = o.hands[i], A = a.hands[i], C = b.hands[i];
    // A side that is wholly on or off the ball takes the other's other half.
    const wa = A.on <= 0 && C.on > 0 ? 1 : C.on <= 0 && A.on > 0 ? 0 : t;
    const wf = A.on >= 1 && C.on < 1 ? 1 : C.on >= 1 && A.on < 1 ? 0 : t;
    for (const k of HN) H[k] = lerp(A[k], C[k], GRIP.has(k) ? wa : t);
    if (rigid) { onBall(H.out, A.out, C.out, wa, ia, ib, q); onBall(H.along, A.along, C.along, wa, ia, ib, q); }
    else { dirInto(H.out, A.out, C.out, wa); dirInto(H.along, A.along, C.along, wa); }
    into(H.seat, A.seat, C.seat, A.fit <= 0 ? 1 : C.fit <= 0 ? 0 : wa);
    H.fingers = wa < 0.5 ? A.fingers : C.fingers;
    into(H.at, A.at, C.at, wf); dirInto(H.fwd, A.fwd, C.fwd, wf); dirInto(H.palm, A.palm, C.palm, wf);
    dirInto(H.pole, A.pole, C.pole, t);
  }
  return o;
}
export function copyLayout(o, a) {
  set(o.c, a.c); set(o.nose, a.nose); set(o.lace, a.lace); set(o.body, a.body);
  o.twist = a.twist; o.lean = a.lean; o.roll = a.roll;
  for (let i = 0; i < 2; i++) {
    const H = o.hands[i], A = a.hands[i];
    for (const k of HN) H[k] = A[k];
    for (const k of HD) set(H[k], A[k]);
    set(H.at, A.at); set(H.seat, A.seat); H.fingers = A.fingers;
  }
  return o;
}

// Half the football's extent along unit direction `u`.
export function extent(nose, u, size) {
  const c = dot(nose, u), a = 0.5 * size * c;
  return Math.sqrt(a * a + (GIRTH * size) ** 2 * Math.max(0, 1 - c * c));
}
// The football's radius `x` ball lengths from its middle.
export const girthAt = (x) => GIRTH * Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, Math.abs(x) * 2), 1.95)), 0.72);

// Measures of one skeleton that the layout is built from.
const fits = new WeakMap();
export function fitOf(sk) {
  let f = fits.get(sk);
  if (f) return f;
  const S = sk.sides[1], L = S.arm.lu + S.arm.ll, w = (i) => get3(sk.rig.world, i * 3);
  const mid = mix(w(B.upperarm_l), w(B.upperarm_r), 0.5), neck = w(B.neck_01), head = w(B.head);
  const eye = add(head, sk.head.eye);
  // The shoulders hang lower than under a real eye, so the collar stays
  // out of the picture, and a little behind it.
  const drop = Math.max(eye[1] - mid[1], neck[1] - mid[1] + 0.2 * L) + 0.13 * L;
  f = {
    L, mid, half: Math.abs(w(B.upperarm_l)[0] - mid[0]), palm: S.palmLen,
    home: [0, -drop, -(Math.max(0.1 * L, eye[2] - mid[2]) * 0.75)],
    clav: [get3(sk.rest, B.upperarm_l * 3), get3(sk.rest, B.upperarm_r * 3)],
    // Where the shoulders really sit under the eye, and how far ahead of
    // them the front of the chest is.
    real: [0, mid[1] - eye[1], mid[2] - eye[2]],
    chest: sk.chest && sk.chestAt ? sk.chestAt[2] + sk.chest.front - mid[2] : 0.28 * L,
    upper: S.arm.lu, fore: S.arm.ll,
  };
  fits.set(sk, f);
  return f;
}

// Wrist and hand axes for a hand closed on the ball.
export function gripOf(f, H, c, nose, size, out) {
  if (H.fit > 0) {
    const o = norm(H.out), d = norm(perp(H.along, o), nose), x = cross(d, o), s = H.seat;
    const w = mad(mad(mad(c, x, s[0]), d, s[1]), o, s[2] + H.gap * f.L);
    if (H.fit >= 1) { out.wrist = w; out.fwd = d; out.palm = mul(o, -1); return out; }
    cupped(f, H, c, nose, size, out);
    out.wrist = mix(out.wrist, w, H.fit);
    out.fwd = norm(mix(out.fwd, d, H.fit), d); out.palm = norm(mix(out.palm, mul(o, -1), H.fit), out.palm);
    return out;
  }
  return cupped(f, H, c, nose, size, out);
}
function cupped(f, H, c, nose, size, out) {
  // Mostly square to the ball's axis; a hand may cup an end a little.
  const o = norm(mad(H.out, nose, -dot(H.out, nose) * 0.8), norm(perp(LEFT, nose), UP));
  const d = norm(perp(H.along, o), nose);
  const r = Math.max(girthAt(H.slide) * size, extent(nose, o, size) * 0.85);
  // The palm's skin lies a little off the wrist's axis.
  const deep = r * 0.95 + 0.22 * f.palm + H.gap * f.L, back = H.back * f.palm;
  out.wrist = mad(mad(mad(c, nose, H.slide * size), o, deep), d, -back);
  out.fwd = d; out.palm = mul(o, -1);
  return out;
}

const G = { wrist: null, fwd: null, palm: null };
// Where a hand ends up, on the ball or off it.
export function handOf(f, lay, i, size, out) {
  const H = lay.hands[i];
  if (H.on <= 0) { out.wrist = H.at.slice(); out.fwd = H.fwd.slice(); out.palm = H.palm.slice(); return out; }
  gripOf(f, H, lay.c, lay.nose, size, G);
  if (H.on >= 1) { out.wrist = G.wrist; out.fwd = G.fwd; out.palm = G.palm; return out; }
  const t = smooth(0, 1, H.on);
  out.wrist = mix(H.at, G.wrist, t);
  out.fwd = norm(mix(H.fwd, G.fwd, t), G.fwd); out.palm = norm(mix(H.palm, G.palm, t), G.palm);
  return out;
}

export const createRig = (sk) => ({ sk, pose: newPose(sk), fk: makeFK(), h: [{}, {}], c: [0, 0, 0], q: ID, short: 0 });

// Swings an elbow's pole toward where the forearm runs on into the hand,
// the wrist cocked back a little as a hand holding something is.
function eased(S, T, fwd, palm, pole, k) {
  const ax = norm(sub(T, S)), want = norm(mad(fwd, palm, 0.35));
  const own = norm(perp(pole, ax), pole), best = perp(mul(want, -1), ax);
  const sure = smooth(0.1, 0.4, len(best));
  if (sure <= 0) return pole;
  return norm(mix(own, norm(best), k * sure), pole);
}

const UPPER = norm([0.05, -0.5, -0.4]);
// max(0, x) with the corner rounded over `r`.
const soft = (x, r) => (x >= r ? x : x <= -r ? 0 : ((x + r) * (x + r)) / (4 * r));
const LEGS = [12, 13, 14, 15, 22, 23, 24, 25];
const SPINE = [[1, 0.3], [2, 0.55], [3, 0.8], [4, 1]];

// Poses R.pose from a layout. `O` is the camera in rig space and `yaw` the
// turn from rig space to view space; `trunk` turns the chest further.
// `src` is the pose underneath, whose legs and head are kept.
export function solve(R, lay, size, O, yaw, trunk, src, srcFk, held) {
  const { sk, pose, fk, h } = R, f = fitOf(sk), L = f.L;
  const Y = qa(UP, yaw), W = (v) => add(O, qv(Y, v)), D = (v) => qv(Y, v);
  for (let i = 0; i < 2; i++) handOf(f, lay, i, size, h[i]);

  // Chest and shoulders in view space.
  const turnQ = qa(UP, trunk + lay.twist);
  const chest = qm(turnQ, qm(qa(LEFT, lay.lean), qa(FWD, lay.roll)));
  let mid = mad(f.home, lay.body, L);
  const side = qv(chest, [f.half, 0, 0]);
  const sh = [add(mid, side), sub(mid, side)];
  // Collarbones reach after the hands.
  const reach = [0, 0];
  for (let i = 0; i < 2; i++) reach[i] = smooth(0.6, 1.0, len(sub(h[i].wrist, sh[i])) / L) * 0.42;
  const gain = (i) => mul(norm(sub(h[i].wrist, sh[i])), f.half * Math.sin(reach[i]) * 0.8);
  // The body gives way toward a hand it cannot reach.
  const most = L * 0.95;
  let give = [0, 0, 0];
  for (let pass = 0; pass < 3; pass++) for (const i of [0, 1]) {
    const wt = lay.hands[i].pull;
    if (wt <= 0) continue;
    const s = add(add(sh[i], give), gain(i)), d = sub(h[i].wrist, s), n = len(d);
    if (n > most) give = mad(give, d, ((n - most) / n) * wt);
  }
  const g = len(give), cap = 0.4 * L;
  if (g > cap) give = mul(give, cap / g);
  // Never so far that a shoulder or the collar comes into the picture.
  // `floor` is the inward normal of the picture's lower edge.
  const pad = lay.pad * L, fl = lay.floor;
  const over = Math.max(dot(add(sh[0], give), fl), dot(add(sh[1], give), fl), dot(mad(add(mid, give), UP, 0.15 * L), fl)) + pad;
  if (over > 0) give = mad(give, fl, -over);
  // Through a throw the forearm is laid out from the wrist, so it keeps
  // an even width. `hang` is [out, down, on] against the lower edge. From
  // a high wrist the forearm drops more steeply through that edge, so the
  // elbow stays near it, and the shoulders go wherever that puts them.
  const poles = [lay.hands[0].pole, lay.hands[1].pole];
  let shift = null;
  if (lay.low > 0) {
    const A = sk.sides[1].arm, w = h[1].wrist, on = [0, -fl[2], fl[1]];
    const own = lay.hang[1] / len(lay.hang), need = (dot(w, fl) - 0.04 * L) / A.ll;
    // Once the wrist itself is down at the edge the body may come home.
    const k = lay.low * smooth(-0.6, 0.5, need);
    // A soft maximum of the two that levels off short of straight down.
    const more = need * (1 - 0.6 * lay.out) - own, room = 0.97 - own;
    const c = own + room * Math.tanh((0.5 * (more + Math.sqrt(more * more + 0.01))) / room);
    const flat = norm([-lay.hang[0], on[1] * lay.hang[2], on[2] * lay.hang[2]], on);
    const hang = add(mul(fl, -c), mul(flat, Math.sqrt(1 - c * c)));
    const E = mad(w, hang, A.ll);
    // The upper arm runs back toward where the shoulder was, never up.
    let upper = norm(add(norm(sub(add(sh[1], give), E), UPPER), UPPER), UPPER);
    upper = norm(mad(upper, fl, -soft(dot(upper, fl) + 0.6, 0.3)), UPPER);
    const S = mad(E, upper, A.lu);
    poles[1] = norm(mix(poles[1], norm(perp(sub(E, S), norm(sub(w, S))), poles[1]), k), poles[1]);
    reach[1] *= 1 - k;
    const was = give;
    give = mix(give, sub(S, sh[1]), k);
    const up = Math.max(dot(add(sh[0], give), fl), dot(add(sh[1], give), fl), dot(mad(add(mid, give), UP, 0.15 * L), fl)) + pad;
    give = mad(give, fl, -soft(up, 0.1 * L) * k);
    shift = sub(give, was);
  }
  mid = add(mid, give);

  // What is still out of reach draws the ball in.
  let c = lay.c;
  R.short = 0;
  for (const i of [0, 1]) {
    const wt = lay.hands[i].on;
    if (wt <= 0.01) continue;
    const s = add(add(sh[i], give), gain(i)), d = sub(add(h[i].wrist, sub(c, lay.c)), s), n = len(d), over = n - L * 0.975;
    if (over > 0) { c = mad(c, d, (-over / n) * wt); R.short = Math.max(R.short, over); }
  }
  if (c !== lay.c) {
    const keep = lay.c; lay.c = c;
    for (let i = 0; i < 2; i++) handOf(f, lay, i, size, h[i]);
    lay.c = keep;
  }
  // The other arm, out of sight, goes along with the shoulders.
  if (shift) h[0].wrist = add(h[0].wrist, shift);

  // Trunk.
  const q = pose.q;
  for (let i = 0; i < NB; i++) { q[i * 4] = q[i * 4 + 1] = q[i * 4 + 2] = 0; q[i * 4 + 3] = 1; }
  for (const b of LEGS) for (let k = 0; k < 4; k++) q[b * 4 + k] = src.q[b * 4 + k];
  pose.c[0] = src.c[0]; pose.c[1] = src.c[1];
  const base = qa(UP, yaw + trunk), full = qm(Y, chest);
  pose.p[0] = pose.p[1] = pose.p[2] = 0;
  fk.gp[3] = fk.gp[4] = fk.gp[5] = 0;
  for (const [b, k] of SPINE) {
    if (b > 1) place(sk, pose, fk, b);
    setQ(sk, pose, fk, b, qs(base, full, k));
  }
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i];
    place(sk, pose, fk, S.clav); place(sk, pose, fk, S.arm.a);
  }
  const now = mix(P(fk, B.upperarm_l), P(fk, B.upperarm_r), 0.5);
  put3(pose.p, 0, sub(W(mid), now));
  fkOf(sk, pose, fk);

  // The head, never drawn, looks where the game's does.
  setQ(sk, pose, fk, B.neck_01, full);
  place(sk, pose, fk, B.head);
  setQ(sk, pose, fk, B.head, Q(srcFk, B.head));

  // Arms.
  let moved = null;
  for (const i of [1, 0]) {
    const S = sk.sides[i], H = lay.hands[i], T = W(h[i].wrist);
    const cl = qv(qi(full), sub(T, P(fk, S.arm.a))), ax = norm(f.clav[i]);
    const to = norm([cl[0], cl[1] * 0.6, cl[2]], ax);
    const swing = within(ax, to, reach[i]);
    if (swing !== ax) { put4(q, S.clav * 4, between(ax, swing)); place(sk, pose, fk, S.clav); place(sk, pose, fk, S.arm.a); }
    const fwd = D(h[i].fwd), palm = D(h[i].palm);
    const hq = handQ(S, fwd, palm);
    let pole = D(poles[i]);
    if (H.ease > 0) pole = eased(P(fk, S.arm.a), T, fwd, palm, pole, H.ease);
    const sol = setArm(sk, pose, fk, i, T, pole, { hand: hq, curl: H.curl, soft: 0.012, twist: 0.6 });
    const fa = norm(sub(sol.end, sol.mid)), bent = within(fa, fwd, H.bend);
    if (bent !== fwd) setQ(sk, pose, fk, S.hand, qm(between(fwd, bent), hq));
    if (i === 1 && H.on > 0.5) moved = sub(sol.end, T);
  }
  fkOf(sk, pose, fk);
  R.c = W(c);
  if (moved && len(moved) > 1e-4) R.c = add(R.c, moved);
  R.q = socketQ(D(lay.nose), mul(D(lay.lace), -1));
  if (held) setSocket(sk, pose, fk, R.c, R.q, 1);
  else { put3(pose.s, 0, sk.socket); put4(q, B.socket_ball * 4, ID); fkOf(sk, pose, fk); }
  return R;
}
