// The ball and the four hands around it through an exchange. Worked out
// once both bodies are posed, so that the two meet on one spot.
import { P, Q, fkOf, handQ, socketQ, toWorld, toLocal, dirWorld, newPose, makeFK, copy } from "../../skeleton.js";
import { add, sub, mul, mad, mix, dot, len, norm, perp, cross, qi, qm, qv, qa, qs, UP, FWD } from "../../vec.js";
import { clamp, lerp, smooth, wrap, damp } from "../../locomotion/math.js";
import { yawOf } from "../../twist.js";
import { setSocket } from "../../grip.js";
import { midOf, chestYaw, sizeOf, layClav, fitOf, handOn, layArm, layHead, poleOf } from "../catch/body.js";
import { bendTrunk, tuck } from "../carry/pose.js";
import { crouch } from "./body.js";
import { reachAt, pullAt } from "./plan.js";
import { calmHands } from "../passer/hands.js";
import { meetOf } from "./space.js";

const DOWN = [0, -1, 0];
const mem = () => ({ b: [null, null], dt: 0, face: 0, way: {}, last: [null, null] });
// Elbows are remembered in the rig's frame, which may turn under them.
function keepMem(M, f, dt) {
  const d = wrap(M.face - f.face);
  if (d) { const r = qa(UP, d); for (let i = 0; i < 2; i++) { if (M.b[i]) M.b[i] = qv(r, M.b[i]); if (M.last[i]) M.last[i] = qm(r, M.last[i]); } }
  M.face = f.face; M.dt = dt;
}
const W = { x: 0, y: 0 };
export const createHands = () => ({ q: mem(), b: mem(), on: false, bon: false, rel: null, spot: null, head: { yaw: 0, pitch: 0 }, yaw: 0, gone: null, aim: null, flipN: 0, face: 0, faceW: 0, square: 0, ready: 0, ron: false, free: 1, stood: false, spare: null, left: 0 });
export function resetHands(H) { H.q = mem(); H.b = mem(); H.on = H.bon = false; H.rel = null; H.spot = null; H.gone = null; H.aim = null; H.ready = 0; H.ron = false; H.left = 0; }

// Keeps a ball at `c` (from between the shoulders, in the chest's frame)
// out of his trunk. Unlike a hard edge at his side, the push fades out
// round it, so a ball passing by never jumps.
function clearOf(sk, c, size, give) {
  const z = sizeOf(sk), r = size * 0.3, [x, y, f] = c;
  const a = z.wide + r, front = z.front + r * (1.1 - 0.5 * give), back = sk.chest.back + r + 0.05;
  const inY = smooth(-sk.torso * 1.5, -sk.torso * 1.2, y) * (1 - smooth(0.05, 0.2, y));
  const ax = Math.abs(x) / a;
  if (inY <= 0 || ax >= 1.5) return c;
  const e = Math.sqrt(Math.max(0, 1 - ax * ax)), lim = front * (0.55 + 0.45 * e);
  const k = inY * (1 - smooth(0.75, 1.5, ax)) * smooth(-back - 0.5, -back - 0.1, f);
  return f < lim ? [x, y, f + (lim - f) * k] : c;
}

// Where carry will have the ball and the hand on it.
function tuckOf(H, b, size) {
  if (!H.spare || H.spare.sk !== b.sk) H.spare = { sk: b.sk, pose: newPose(b.sk), fk: makeFK() };
  const { sk, pose, fk } = H.spare, S = sk.sides[1];
  copy(pose, b.pose); fkOf(sk, pose, fk);
  const c = tuck(sk, pose, fk, size, 1, 0, 0).c;
  return { c, r: Q(fk, 27), hand: { wrist: P(fk, S.hand), q: Q(fk, S.hand), pole: poleOf(sk, fk, 1) } };
}

const dirLocal = (f, v) => { const c = Math.cos(f.face), s = Math.sin(f.face); return [-v[0] * s + v[1] * c, v[2], v[0] * c + v[1] * s]; };
const qWorld = (f, q) => ({ n: dirWorld(f, qv(q, FWD)), u: dirWorld(f, qv(q, UP)) });
const qLocal = (f, w) => socketQ(dirLocal(f, w.n), dirLocal(f, w.u));
const frameOf = (fk, share) => qs(qa(UP, yawOf(Q(fk, 4))), Q(fk, 4), share);
// A hand laid out as { wrist, q, pole }.
const hand = (sk, i, wrist, fwd, palm, pole) => ({ wrist, q: handQ(sk.sides[i], norm(fwd), norm(perp(palm, norm(fwd)), DOWN)), pole });
const onBall = (sk, i, c, out, along, size, pole, spread = 0) => { const h = handOn(sk, i, c, out, along, size, spread); return { wrist: h.wrist, q: h.q, pole }; };
const dot4 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
// Turns from a to b the way this blend set off, even past half a turn.
function turnTo(M, key, a, b, w) {
  let r = qm(qi(a), b);
  const was = M.way[key];
  if (dot4(r, was || [0, 0, 0, 1]) < 0) r = [-r[0], -r[1], -r[2], -r[3]];
  M.way[key] = r;
  const ang = Math.acos(clamp(r[3], -1, 1)), sn = Math.sin(ang);
  if (sn < 1e-4) return qs(a, b, w);
  const g = Math.sin(ang * w) / sn;
  return qm(a, [r[0] * g, r[1] * g, r[2] * g, Math.cos(ang * w)]);
}
const between2 = (a, b, w, M = null, key = "") => {
  if (w <= 0 || w >= 1) { if (M && M.way[key]) delete M.way[key]; return w <= 0 ? a : b; }
  return { wrist: mix(a.wrist, b.wrist, w), q: M ? turnTo(M, key, a.q, b.q, w) : qs(a.q, b.q, w), pole: norm(mix(norm(a.pole), norm(b.pole), w), b.pole) };
};
// No wrist turns faster than a wrist can.
function steady(M, i, q) {
  const was = M.last[i];
  if (was) {
    const ang = 2 * Math.acos(Math.min(1, Math.abs(dot4(was, q)))), most = 16 * M.dt;
    if (ang > most) q = qs(was, q, most / ang);
  }
  M.last[i] = q;
  return q;
}
const within2 = (from, to, most) => { const d = sub(to, from), n = len(d); return n > most ? mad(from, d, most / n) : to; };
// Keeps a nose pointing the same way round as `like`.
const same = (n, like) => (dot(n, like) < 0 ? mul(n, -1) : n);

// Where the ball sits in the back's pocket, in his rig space.
function pocketOf(b, fq, mid, sg, size, out = 0) {
  const z = sizeOf(b.sk), A = z.arm;
  return add(mid, qv(fq, [sg * (0.3 + out) * A, -0.42 * A, z.front + 0.3 * fitOf(size) + 0.08]));
}

// When the back starts tucking the ball away, and when it is there.
const tuckFrom = (K) => Math.max(K.D, K.c1 - 0.03);
const tuckEnd = (X, K) => tuckFrom(K) + 0.18;

// How much of a ready crouch the back holds before he is going.
export function readyShare(X, K, t) {
  if (K.none && t > K.c1 + 0.4) return 0;
  const end = K.known ? Math.min(K.c0, K.c1) : K.c0;
  return smooth(0, 0.18, t) * (1 - smooth(end - 0.1, end + 0.3, t));
}

// How far the back's arms are in the exchange.
export function backShare(X, K, t) {
  if (K.none) return 0;
  const early = X.kind === "run" || X.kind === "fake";
  const inn = smooth(Math.max(0.05, K.c0 - (early ? 0.38 : 0.3)), K.c0 - (early ? 0.1 : 0.04), t);
  if (K.known === "give") {
    const a = K.feed > 0 ? Math.max(inn, smooth(K.D, K.D + 0.12, t)) : inn;
    const e = tuckEnd(X, K);
    return a * (1 - smooth(e - 0.02, e + 0.3, t));
  }
  if (K.known === "keep") {
    const hold = X.kind === "fake" ? 0.22 : 0.25;
    return inn * (1 - smooth(K.c1 + hold, K.c1 + hold + 0.3, t));
  }
  return inn;
}

// Eases his hands as calmHands does. A ball still `left` in the left hand
// goes with that hand, though it hangs from the right.
export function calmHold(C, m, on, dt, left) {
  const { sk, pose, fk } = m, L = sk.sides[0].hand;
  if (!(left > 0) || !(m.grip.on > 0)) { calmHands(C, m, on, dt); return; }
  const was = P(fk, L), c = P(fk, 27), r = Q(fk, 27);
  calmHands(C, m, on, dt);
  setSocket(sk, pose, fk, mix(P(fk, 27), add(c, sub(P(fk, L), was)), left), r, 1);
  fkOf(sk, pose, fk);
}

// q, b: the two posed men. w: how much of the quarterback's arms is ours.
// wb: how free the back's arms are. aim: where a shovel goes (world) or null.
export function layHands(H, q, b, X, S, K, t, dt, cut, w, wb, aim) {
  const sk = q.sk, fk = q.fk, f = q.frame, z = sizeOf(sk), A = z.arm, u = A / 0.62;
  const size = q.size / f.k, fit = fitOf(size);
  const give = K.known === "give", keep = K.known === "keep";
  const reach = K.none ? 0 : reachAt(K, t), pull = pullAt(K, t);
  const first = cut || !H.on, had = w < 1 && q.grip.on > 0 ? { c: P(fk, 27), q: Q(fk, 27) } : null;
  if (first) { H.q = mem(); H.rel = null; H.gone = null; }
  H.on = w > 1e-3; keepMem(H.q, f, dt);

  const mid = midOf(fk), fq = frameOf(fk, 0.5), V = (v) => qv(fq, v), G = (v) => add(mid, V([v[0] * u, v[1] * u, v[2] * u + z.front - 0.2]));
  const gi = S.hand, gs = gi ? -1 : 1, oi = 1 - gi;
  const sg = X.near, side = X.kind === "fake" && X.style !== "open" ? 0.16 : !S.one && X.kind !== "run" && X.laid ? 0.14 : 0;

  // ---- The back's pocket.
  let bw = b ? backShare(X, K, t) * wb : 0, pocket = null, bfq = null, bmid = null, bsize = 0;
  if (b) {
    const bfk = b.fk;
    bsize = b.size / b.frame.k;
    // Waiting to go, or just going, he sits in his stance.
    // A get-off that still has him keeps its own crouch and arms.
    const own0 = H.stood ? 0 : 1, rs0 = readyShare(X, K, t) * wb;
    H.free = cut || rs0 <= 1e-3 ? own0 : H.free + clamp(own0 - H.free, -dt / 0.15, dt / 0.2);
    const rs = rs0 * smooth(0, 1, H.free);
    if (rs > 1e-3) {
      const v = Math.hypot(b.intent.vx, b.intent.vy) / b.frame.k, still = 1 - smooth(1.2, 3.2, v);
      H.ready = cut || !H.ron ? still : H.ready + (still - H.ready) * damp(0.08, dt);
      H.ron = true;
      const r = rs * H.ready;
      crouch(b, rs * lerp(0.5, 1, H.ready), lerp(0.9, 0.84, H.ready), lerp(X.style === "open" ? 0.45 : 0.28, 0.6, H.ready));
      if (r > 1e-3 && bw < 1) {
        const bz = sizeOf(b.sk), L = bz.arm, rq = frameOf(bfk, 0.5), rm = midOf(bfk);
        for (let i = 0; i < 2; i++) {
          const s = i ? -1 : 1, RV = (d) => qv(rq, d);
          const h = hand(b.sk, i, add(rm, RV([s * 0.36 * L, -0.62 * L, bz.front + 0.28 * L])), RV([-s * 0.2, -0.6, 0.8]), RV([-s, 0, 0]), RV([s * 0.6, -0.4, -0.7]));
          layArm(b.sk, b.pose, bfk, i, h.wrist, h.q, h.pole, 0.3, r * 0.9);
        }
        fkOf(b.sk, b.pose, bfk);
      }
    } else H.ron = false;
    const bfirst = cut || !H.bon;
    if (bw > 1e-3) {
      if (bfirst) { H.b = mem(); H.spot = null; H.head.yaw = H.head.pitch = 0; H.square = 0; }
      keepMem(H.b, b.frame, dt);
      // Bows over the ball as he takes it and opens a little to it.
      const shut = give ? smooth(K.c0, K.c1 + 0.1, t) : keep ? smooth(K.c1 - 0.08, K.c1 + 0.12, t) : smooth(K.c0, K.c0 + 0.3, t) * 0.5;
      const toQ = toLocal(b.frame, toWorld(f, mid)), bm = midOf(bfk);
      const off = wrap(Math.atan2(toQ[0] - bm[0], toQ[2] - bm[2]) - chestYaw(bfk));
      // Shoulders nearer the way he means to go than hips that follow his path.
      const sq = clamp(wrap(H.face - b.frame.face - chestYaw(bfk)), -0.6, 0.6) * H.faceW;
      H.square = bfirst ? sq : H.square + (sq - H.square) * damp(0.06, dt);
      // With the quarterback behind him after a fake he squares up again,
      // so his shoulders never flip from one side to the other.
      const toward = X.kind === "fake" && X.laid ? 1 - smooth(1.7, 2.8, Math.abs(off)) : 1;
      const twist = clamp(H.square + clamp(off - H.square, -1.4, 1.4) * 0.16 * (1 - 0.6 * shut) * toward, -0.6, 0.6);
      bendTrunk(b.sk, b.pose, bfk, twist * bw, (0.04 + 0.1 * shut) * bw, 0);
      // Eyes on the ball coming in, then up.
      const look = (X.kind === "run" || X.kind === "fake" ? 1 : 0.5) * (1 - shut);
      const ly = clamp(off - twist, -0.9, 0.9) * 0.7 * look, lp = 0.1 + 0.4 * look;
      if (bfirst) { H.head.yaw = ly; H.head.pitch = lp; }
      else { H.head.yaw += clamp((ly - H.head.yaw) * damp(0.06, dt), -6 * dt, 6 * dt); H.head.pitch += (lp - H.head.pitch) * damp(0.06, dt); }
      layHead(b.sk, b.pose, bfk, H.head, bw * 0.8);
    }
    H.bon = bw > 1e-3;
    bfq = frameOf(bfk, X.style === "open" ? 0.6 : 0.4); bmid = midOf(bfk);
    pocket = toLocal(f, toWorld(b.frame, pocketOf(b, bfq, bmid, sg, bsize, side)));
  }

  // ---- The quarterback's hold.
  const come = X.under ? smooth(0.04, 0.36, t) : smooth(X.snap - 0.08, X.snap + Math.min(0.12, Math.max(0.06, K.c0 - X.snap)), t);
  let home = G(mix(X.under ? [0, -0.5, 0.26] : [0, -0.36, 0.34], X.style === "open" ? [0, -0.28, 0.27] : [-0.03, -0.28, 0.27], come));
  if (!X.under && come < 1) {
    // On his midline until the snap arrives.
    const at = toLocal(f, [f.x, f.y + 0.4 * f.k, 0]);
    home = [lerp(home[0], at[0], 0.8 * (1 - come)), home[1], lerp(home[2], at[2], 0.5 * (1 - come))];
  }
  // Where it comes back to.
  let back = home;
  if (keep) {
    if (X.kind === "read") back = G([-0.12, -0.24, 0.28]);
    else if (X.kind === "shovel") back = G([-0.04, -0.36, 0.3]);
    else if (X.boot) back = mix(G([0.02, -0.33, 0.26]), G([-0.1, -0.06, 0.31]), smooth(K.e0 - 0.3, K.e1, t));
    else back = mix(G([0, -0.27, 0.26]), G([-0.1, -0.05, 0.31]), smooth(K.p1, Math.max(K.p1 + 0.2, K.e1), t));
  }

  // ---- The shared spot.
  const sh = P(fk, sk.sides[gi].arm.a), sh2 = P(fk, sk.sides[oi].arm.a);
  // Before the back is there the ball goes out to where his pocket will be.
  meetOf(X, W);
  const ahead = X.laid || X.fore ? 0.3 : 0.25, hx = X.laid || X.fore ? X.dx : X.style === "cross" ? X.side * 0.8 : 0, hy = X.laid || X.fore ? X.dy : X.style === "cross" ? 0.6 : 1;
  let px = W.x + hx * ahead - hy * sg * 0.12, py = W.y + hy * ahead + hx * sg * 0.12;
  // Crossing, it is offered on the side he comes from.
  if (X.style === "cross") { px -= hx * 0.3; py -= hy * 0.3; }
  let plan;
  if (S.one) {
    if (X.style === "open") {
      // Out to the side, into the lane he runs through, where it shows.
      const lat = Math.sign(W.x) || X.side;
      px = lat; py = -0.35;
    }
    const pl = Math.hypot(px, py) || 1, d = dirLocal(f, [px / pl, py / pl, 0]);
    // The arm nearly straight.
    plan = add(sh, [d[0] * A * 1.12, -0.2 * u, d[2] * A * 1.12]);
  } else {
    // In both hands, out in front of his chest toward where the back comes.
    const pl = Math.hypot(px, py) || 1, d = dirLocal(f, [px / pl, py / pl, 0]), yaw = yawOf(Q(fk, 4));
    const a = yaw + clamp(wrap(Math.atan2(d[0], d[2]) - yaw), -0.12, 0.12);
    let far = 0.7 * u;
    // Held out short of him, with daylight between, until he runs onto it.
    if (pocket) far = clamp(Math.hypot(pocket[0] - mid[0], pocket[2] - mid[2]) - 0.36 * u, 0.5 * u, far);
    plan = add(mid, [Math.sin(a) * far, -0.24 * u, Math.cos(a) * far]);
  }
  const limit = (c) => {
    if (S.one) return within2(sh, c, A * 1.24);
    // Both hands on it: the far one may stretch a little short.
    return within2(sh2, within2(sh, c, A * 1.25), A * 1.4);
  };
  let into = S.one ? smooth(K.c0 - 0.14, K.c0 + 0.02, t) : smooth(K.c0 - 0.12, K.c0 + 0.03, t);
  if (K.feed > 0) into = Math.max(into, smooth(K.D, K.D + K.feed, t));
  let meet = pocket ? mix(plan, pocket, into) : plan;
  if (S.one && X.style === "open") {
    // Swings round at arm's length rather than cutting across.
    const a0 = Math.atan2(plan[0] - mid[0], plan[2] - mid[2]), r0 = Math.hypot(plan[0] - mid[0], plan[2] - mid[2]);
    let a1 = a0 + clamp(wrap(Math.atan2(meet[0] - mid[0], meet[2] - mid[2]) - a0), -1.2, 1.2), r1 = Math.hypot(meet[0] - mid[0], meet[2] - mid[2]);
    if (X.kind === "fake") {
      // A fake stays out to the side and is not dragged round behind him.
      const yaw = yawOf(Q(fk, 4)), o = wrap(a1 - yaw) * gs;
      a1 = yaw + gs * clamp(o, 0.5, 1.75);
      r1 = Math.max(r1, 0.8 * u);
    }
    meet = [mid[0] + Math.sin(a1) * Math.max(r1, r0 * (1 - into)), meet[1], mid[2] + Math.cos(a1) * Math.max(r1, r0 * (1 - into))];
  }
  // At waist height, whatever the back's stride does.
  meet = [meet[0], clamp(meet[1], mid[1] - (S.one ? 0.3 : 0.36) * u, mid[1] - 0.15 * u), meet[2]];
  meet = limit(meet);
  meet = add(mid, V(clearOf(sk, qv(qi(fq), sub(meet, mid)), size, 0.5)));
  // A little smoothing against the back's stride. Once let go of, the
  // spot stays out where it was on him.
  const inv = qi(qa(UP, yawOf(Q(fk, 4)))), up4 = qi(inv);
  let relNow = qv(inv, sub(meet, mid));
  const past = K.known ? t - K.c1 - (give ? 0.03 : 0) : -1;
  if (past > 0) {
    if (first || !H.rel) H.rel = mix(relNow, qv(inv, sub(limit(plan), mid)), smooth(0, 0.2, past));
    else H.rel = mix(H.rel, relNow, damp(0.02, dt) * (1 - smooth(0, 0.05, past)));
  } else if (first || !H.rel) H.rel = relNow;
  else {
    // Never whipped round after a body that lurches.
    const to = mix(H.rel, relNow, damp(0.02, dt));
    H.rel = X.kind === "fake" && reach > 0 ? within2(H.rel, to, 9 * u * dt) : to;
  }
  let shown = H.rel;
  if (keep && !K.none && past > 0) {
    // Let go of, the arm is out straight before it comes in.
    const r = Math.hypot(shown[0], shown[2]), least = (S.one ? 0.9 : 0.6) * u;
    if (r < least && r > 0.05) { const g = lerp(1, least / r, smooth(0, 0.12, past)); shown = [shown[0] * g, shown[1], shown[2] * g]; }
  }
  meet = add(mid, qv(up4, shown));
  if (past > 0 && keep) meet = within2(sh, meet, A * (S.one ? 1.26 : 1.2));

  let c = mix(home, meet, reach);
  // Out round the front of him.
  if (reach > 0 && reach < 1) c = add(mid, V(clearOf(sk, qv(qi(fq), sub(c, mid)), size, 0.7)));
  // Out on a slight arc.
  c[1] += 0.03 * u * Math.sin(Math.PI * reach) * (1 - pull);
  if (keep) {
    c = K.none ? mix(home, back, smooth(K.c1, K.p1 + 0.1, t)) : mix(c, back, pull);
    // Swung in round the front of him, clear of the back going by.
    if (!K.none && pull > 0 && pull < 1 && X.kind === "fake" && S.one) c = mad(c, V(FWD), 0.14 * u * Math.sin(Math.PI * pull));
  }

  // Shovel: down and out underhand.
  let flip = 0, flipDir = null;
  if (keep && X.kind === "shovel" && K.flip && K.rel < Infinity) {
    const d = aim ? dirLocal(f, [aim[0] - f.x, aim[1] - f.y, 0]) : V(FWD);
    flipDir = norm([d[0], 0, d[2]], V(FWD));
    const R = K.flipAt, load = smooth(R - 0.22, R - 0.1, t) * (K.flipIn > -Infinity ? smooth(K.flipIn, K.flipIn + 0.08, t) : 1), out = smooth(R - 0.1, R + 0.02, t), fol = smooth(R, R + 0.2, t);
    const low = add(mid, add(mul(flipDir, 0.12 * A), [0, -0.85 * A, 0]));
    const hi = add(mid, add(mul(flipDir, lerp(0.85, 0.95, fol) * A), [0, lerp(-0.45, -0.1, fol) * A, 0]));
    c = mix(mix(c, low, load * pull), hi, out);
    flip = out;
  }

  // ---- The ball's lie.
  const dir = norm(sub(meet, mid), V(FWD)), flat = norm([dir[0], 0, dir[2]], V(FWD)), across = norm(cross(UP, flat), [1, 0, 0]);
  let n0 = norm(V(mix(X.under ? [0.05, 0.9, 0.4] : [0, 0.75, 0.66], [0.5 * -gs, 0.75, 0.45], come)));
  let n1 = S.one ? norm(add(mul(flat, 0.9), [0, 0.45, 0])) : norm(add(add(mul(across, -gs * 0.75), mul(flat, 0.3)), [0, 0.6, 0]));
  // Chosen once, so that it never flips over on the way.
  if (first || !H.flipN || reach <= 0) H.flipN = dot(n1, n0) < 0 ? -1 : 1;
  if (H.flipN < 0) n1 = mul(n1, -1);
  let nose = norm(mix(n0, n1, reach * (1 - pull)));
  if (keep) nose = norm(mix(nose, norm(V([0.15, 0.85, 0.5])), pull));
  if (flip > 0) nose = norm(mix(nose, same(norm(add(flipDir, [0, 0.4, 0])), nose), flip));
  const lace = norm(mix(V([-0.8, 0.3, -0.4]), mul(flat, -1), reach * (1 - pull)), V(FWD));
  const bq = socketQ(nose, mul(lace, -1));

  // ---- The quarterback's hands.
  H.left = 0;
  if (w > 1e-3) {
    // After a give the hands go with the ball a moment and come home empty.
    let hc = c, empty = 0, loose = 0;
    if (give && t > K.c1) {
      empty = smooth(K.c1, K.c1 + 0.26, t);
      const belly = G([0, -0.3, 0.27]);
      hc = mix(c, belly, empty);
      const off = Math.max(K.c1 + 1.0, K.D + X.carryFor * 0.85);
      loose = smooth(off, off + 0.4, t);
    }
    const ext = reach * (1 - pull);
    const hands = [null, null];
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1;
      const pole0 = V([s * 0.55, -0.8, -0.15]);
      // Held in both hands.
      let h = onBall(sk, i, hc, V(i ? [-0.85, -0.25, -0.45] : [0.85, -0.15, 0.4]), V([-s * 0.2, 0.7, 0.65]), size, pole0);
      if (come < 1) {
        const open = X.under ? 1 - smooth(0, 0.12, t) : 1 - smooth(0.2, 0.7, t / X.snap);
        if (open > 0) {
          const o = X.under ? hand(sk, i, add(P(fk, sk.sides[i].arm.a), V([s * -0.19 * u, -0.51 * u, 0.16 * u])), V([-s * 0.15, -0.85, 0.5]), V([0, -0.3, -1]), V([s * 0.8, -0.3, -0.5]))
            : hand(sk, i, add(P(fk, sk.sides[i].arm.a), V([s * -0.08 * u, -0.36 * u, 0.28 * u])), V([-s * 0.3, 0.2, 1]), V([-s, 0, 0.2]), V([s * 0.6, -0.7, -0.4]));
          h = between2(h, o, open, H.q, "o" + i);
        }
      }
      if (ext > 0) {
        let e;
        const side = mul(across, s); // `across` points to the left of the reach
        if (S.one) {
          // Palm beneath and behind, so the ball shows over the hand.
          if (i === gi) e = onBall(sk, i, mad(hc, flat, -0.2 * fit), norm(add(add(mul(flat, -0.6), mul(side, 0.3)), [0, -0.8, 0])), norm(add(flat, [0, 0.35, 0])), size, V([s * 0.5, -0.8, -0.3]));
          else if (X.kind === "fake") e = hand(sk, i, add(sh2, V([s * 0.45 * A, -0.68 * A, 0.1 * A])), V([s * 0.4, -0.8, 0.4]), V([-s, 0, 0.3]), V([s * 0.6, -0.3, -0.7]));
          else e = hand(sk, i, G([s * 0.17, -0.36, 0.25]), V([-s * 0.8, -0.3, 0.4]), V([-s * 0.3, 0, -1]), V([s * 0.8, -0.5, -0.4]));
        } else {
          // Held by its near half, so that the ball shows past the hands.
          const o = norm(add(add(mul(side, 0.85), mul(flat, -0.5)), [0, i === gi ? -0.45 : -0.1, 0]));
          e = onBall(sk, i, mad(hc, flat, -0.15 * fit), o, norm(add(flat, [0, 0.45, 0])), size, V([s * 0.6, -0.8, 0]));
        }
        h = between2(h, e, S.one && i !== gi ? smooth(0, 0.7, ext) : ext, H.q, "e" + i);
      }
      if (empty > 0) {
        // Folded over where the ball was.
        const e = hand(sk, i, G([s * 0.06, i ? -0.32 : -0.25, 0.27]), V([-s, 0.15, 0.2]), V([0, 0.2, -1]), V([s * 0.5, -0.85, -0.15]));
        h = between2(h, e, empty, H.q, "m" + i);
        if (loose > 0) {
          const v = Math.hypot(q.intent.vx, q.intent.vy) / f.k, run = smooth(1, 3, v);
          const pump = Math.sin(t * 13 + i * Math.PI) * run;
          const l = hand(sk, i, add(P(fk, sk.sides[i].arm.a), mul(V([s * 0.14, lerp(-0.85, -0.6, run), 0.15 + 0.3 * pump]), A)), V([-s * 0.1, -1, 0.4 + pump]), V([-s, 0, 0]), V([s * 0.4, -0.2, -1]));
          h = between2(h, l, loose, H.q, "l" + i);
        }
      }
      if (flip > 0) {
        const e = onBall(sk, i, hc, norm(add(mul(cross(UP, flipDir), s * 0.6), [0, -0.8, 0])), norm(add(flipDir, [0, 0.3, 0])), size, V([s * 0.5, -0.8, -0.2]));
        h = between2(h, e, flip, H.q, "f" + i);
      }
      h.q = steady(H.q, i, h.q);
      hands[i] = h;
    }
    // Out of a one-handed fake in the left hand, the right comes to the
    // ball and takes it there.
    const pass = had && X.kind === "fake" && X.laid && S.one && gi === 0 && keep && K.rel < Infinity && !K.flip;
    let passed = null;
    if (pass) {
      const S0 = sk.sides[0], S1 = sk.sides[1], r0 = P(fk, S1.hand), off = sub(had.c, r0);
      const palm = () => mad(P(fk, S1.hand), qv(Q(fk, S1.hand), S1.fwd), S1.palmLen), most = Math.max(0.75 * fit, len(sub(had.c, palm())));
      if (ext > 0.01) layClav(sk, q.pose, fk, 0, 0.1 * ext * w, 0);
      layArm(sk, q.pose, fk, 0, hands[0].wrist, hands[0].q, hands[0].pole, -0.04, w, null, H.q);
      const inLeft = add(c, sub(P(fk, S0.hand), hands[0].wrist)), stays = smooth(0.3, 0.9, w);
      const fetch = smooth(0.15, 0.6, w) * (1 - smooth(0.65, 1, w));
      const aim1 = mix(mix(r0, hands[1].wrist, w), sub(mix(had.c, inLeft, stays), off), fetch);
      // layArm mixes from where the wrist is by `w`.
      layArm(sk, q.pose, fk, 1, mix(r0, aim1, 1 / w), hands[1].q, hands[1].pole, -0.04, w, null, H.q);
      H.left = stays;
      passed = mix(within2(palm(), mix(add(P(fk, S1.hand), off), inLeft, w), most), inLeft, stays);
    } else for (let i = 0; i < 2; i++) {
      const reachOut = S.one && i !== gi ? 0 : ext * (1 - empty);
      if (reachOut > 0.01) layClav(sk, q.pose, fk, i, (S.one ? 0.1 : 0.35) * reachOut * w, 0);
      layArm(sk, q.pose, fk, i, hands[i].wrist, hands[i].q, hands[i].pole, -0.04 + 0.3 * loose, w, null, H.q);
    }
    if (q.grip.on > 0) {
      // The ball stays with the hand that has it.
      const S1 = sk.sides[gi], got = P(fk, S1.hand), off = sub(got, hands[gi].wrist);
      let at = add(c, off), r = bq;
      if (had) {
        const was = had;
        at = mix(was.c, at, w); r = qs(was.q, r, w);
        // Never adrift between the two.
        const S2 = sk.sides[1], palm = mad(P(fk, S2.hand), qv(Q(fk, S2.hand), S2.fwd), S2.palmLen);
        const held = within2(palm, at, Math.max(0.75 * fit, len(sub(was.c, palm))));
        at = passed || mix(held, at, smooth(0.6, 1, w));
      }
      setSocket(sk, q.pose, fk, at, r, 1);
      c = at;
    }
    fkOf(sk, q.pose, fk);
  }

  // ---- The back's hands.
  if (b && bw > 1e-3) {
    const bsk = b.sk, bfk = b.fk, bz = sizeOf(bsk), L = bz.arm, bf = b.frame;
    const BV = (v) => qv(bfq, v);
    const own = pocketOf(b, bfq, bmid, sg, bsize, side);
    let bc = toLocal(bf, toWorld(f, c));
    // How far his hands go to the ball itself.
    let on = smooth(K.c0 - 0.03, K.c0 + 0.05, t);
    if (K.feed > 0) on = Math.max(on, smooth(K.D, K.D + 0.1, t));
    let shut = 0, away = 0;
    if (keep) { on *= 1 - smooth(K.c1 - 0.04, K.c1 + 0.12, t); shut = smooth(K.c1 - 0.05, K.c1 + 0.2, t); }
    const had = b.grip.on > 0 ? { c: P(bfk, 27), q: Q(bfk, 27) } : null;
    let T = null;
    if (give) {
      shut = smooth(K.c0 + 0.04, K.c1 + 0.1, t);
      // Once his, it goes straight up under his arm.
      away = smooth(tuckFrom(K), tuckEnd(X, K), t);
      if (away > 0) T = tuckOf(H, b, bsize);
    }
    // Given out of reach, the ball comes across from where it was.
    const far = within2(own, bc, (keep ? 0.45 : 0.5) * L);
    const come2 = give && t >= K.D ? 1 - smooth(K.D, K.D + 0.12, t) : 0;
    let spot = mix(own, mix(far, bc, come2 * 0.6 * smooth(K.D, K.D + 0.05, t)), on);
    if (keep) {
      // Steadies the hands on a body that is stepped unevenly.
      const inv2 = qi(bfq), r2 = qv(inv2, sub(spot, bmid));
      H.spot = H.spot ? mix(H.spot, r2, damp(0.025, dt)) : r2;
      spot = add(bmid, BV(H.spot));
    }
    bc = mix(far, bc, come2);
    const top = sg > 0 ? 0 : 1, low = 1 - top, gap = (1 - shut) * (1 - 0.45 * on), high = give ? smooth(K.c0 + 0.1, K.c1 + 0.12, t) : shut;
    // Near arm on top: elbow high, forearm across the chest.
    const tc = add(spot, BV([-sg * 0.12 * L * gap, 0.4 * L * gap, 0.1 * L * gap]));
    let th = onBall(bsk, top, tc, BV([sg * 0.15, 1, 0.35]), BV([-sg, -0.15, 0.3]), bsize, BV([sg * 1.3, lerp(1, -0.3, high), lerp(0.05, 0.15, high)]));
    // Far arm beneath.
    const lc = add(spot, BV([sg * 0.08 * L * gap, -0.34 * L * gap, 0.02 * L]));
    let lh = onBall(bsk, low, lc, BV([-sg * 0.2, -0.9, 0.45]), BV([sg, 0.1, 0.2]), bsize, BV([-sg * 0.5, -0.85, -0.2]));
    let r = qLocal(bf, qWorld(f, bq)), lw = 1, rw = 1;
    if (T) {
      bc = mix(bc, T.c, away);
      r = qs(r, T.r, away);
      // The left hand lets go as the right takes it away.
      const free = 1 - smooth(tuckFrom(K) + 0.02, tuckEnd(X, K) + 0.1, t);
      if (top === 1) { th = between2(th, T.hand, away, H.b, "t"); lw = free; }
      else { lh = between2(lh, T.hand, away, H.b, "t"); rw = free; }
    }
    const via = (i) => add(P(bfk, bsk.sides[i].arm.a), BV([bsk.sides[i].sg * 0.15 * L, -0.5 * L, 0.6 * L]));
    layClav(bsk, b.pose, bfk, top, 0.08 * bw * (1 - high), 0.2 * bw * (1 - high));
    layArm(bsk, b.pose, bfk, top, th.wrist, th.q, th.pole, -0.05 + 0.3 * shut * (1 - away), bw * rw, via(top), H.b);
    layArm(bsk, b.pose, bfk, low, lh.wrist, lh.q, lh.pole, -0.05 + 0.3 * shut * (1 - away), bw * lw, via(low), H.b);
    if (had) setSocket(bsk, b.pose, bfk, mix(had.c, bc, bw), qs(had.q, r, bw), 1);
    fkOf(bsk, b.pose, bfk);
    if (bw > 0.5 && !(b.owned > 0.3 && !b.over) && b.intent.why !== "block") b.layer = "handoff";
  }
  if (w > 0.5) q.layer = "handoff";
}
