// The ball and the four hands around it through an exchange. Worked out
// once both bodies are posed, so that the two meet on one spot.
import { P, Q, fkOf, handQ, socketQ, toWorld, toLocal, dirWorld } from "../../skeleton.js";
import { add, sub, mul, mad, mix, dot, len, norm, perp, cross, qi, qm, qv, qa, qs, UP, FWD } from "../../vec.js";
import { clamp, lerp, smooth, wrap, damp } from "../../locomotion/math.js";
import { yawOf } from "../../twist.js";
import { setSocket } from "../../grip.js";
import { midOf, chestYaw, sizeOf, layClav, fitOf, handOn, layArm, layHead, clearBody } from "../catch/body.js";
import { bendTrunk } from "../carry/pose.js";
import { DOWNFIELD, reachAt, pullAt } from "./plan.js";

const DOWN = [0, -1, 0];
const mem = () => ({ b: [null, null], dt: 0 });
export const createHands = () => ({ q: mem(), b: mem(), on: false, bon: false, rel: null, head: { yaw: 0, pitch: 0 }, yaw: 0, gone: null, aim: null, dbg: "" });
export function resetHands(H) { H.q = mem(); H.b = mem(); H.on = H.bon = false; H.rel = null; H.gone = null; H.aim = null; }

const dirLocal = (f, v) => { const c = Math.cos(f.face), s = Math.sin(f.face); return [-v[0] * s + v[1] * c, v[2], v[0] * c + v[1] * s]; };
const qWorld = (f, q) => ({ n: dirWorld(f, qv(q, FWD)), u: dirWorld(f, qv(q, UP)) });
const qLocal = (f, w) => socketQ(dirLocal(f, w.n), dirLocal(f, w.u));
const frameOf = (fk, share) => qs(qa(UP, yawOf(Q(fk, 4))), Q(fk, 4), share);
// A hand laid out as { wrist, q, pole }.
const hand = (sk, i, wrist, fwd, palm, pole) => ({ wrist, q: handQ(sk.sides[i], norm(fwd), norm(perp(palm, norm(fwd)), DOWN)), pole });
const onBall = (sk, i, c, out, along, size, pole, spread = 0) => { const h = handOn(sk, i, c, out, along, size, spread); return { wrist: h.wrist, q: h.q, pole }; };
const between2 = (a, b, w) => (w <= 0 ? a : w >= 1 ? b : { wrist: mix(a.wrist, b.wrist, w), q: qs(a.q, b.q, w), pole: norm(mix(norm(a.pole), norm(b.pole), w), b.pole) });
const within2 = (from, to, most) => { const d = sub(to, from), n = len(d); return n > most ? mad(from, d, most / n) : to; };
// Keeps a nose pointing the same way round as `like`.
const same = (n, like) => (dot(n, like) < 0 ? mul(n, -1) : n);

// Which of the back's arms is nearer the quarterback: +1 left, -1 right.
export function nearSide(X) {
  if (X.style === "open") return X.side;
  if (X.style === "cross") return X.from;
  return X.from;
}

// Where the ball sits in the back's pocket, in his rig space.
function pocketOf(b, fq, mid, sg, size) {
  const z = sizeOf(b.sk), A = z.arm;
  return add(mid, qv(fq, [sg * 0.16 * A, -0.56 * A, z.front + 0.3 * fitOf(size) + 0.03]));
}

// How far the back's arms are in the exchange.
export function backShare(X, K, t) {
  const inn = smooth(Math.max(0.05, K.c0 - 0.32), K.c0 - 0.04, t);
  if (K.known === "give") {
    const a = K.feed > 0 ? Math.max(inn, smooth(K.D, K.D + 0.12, t)) : inn;
    return a * (1 - smooth(K.c1 + 0.06, K.c1 + 0.4, t));
  }
  if (K.known === "keep") {
    const hold = X.kind === "fake" ? 0.3 : 0.25;
    return inn * (1 - smooth(K.c1 + hold, K.c1 + hold + 0.3, t));
  }
  return inn;
}

// q, b: the two posed men. w: how much of the quarterback's arms is ours.
// wb: how free the back's arms are. aim: where a shovel goes (world) or null.
export function layHands(H, q, b, X, S, K, t, dt, cut, w, wb, aim) {
  const sk = q.sk, fk = q.fk, f = q.frame, z = sizeOf(sk), A = z.arm, u = A / 0.62;
  const size = q.size / f.k, fit = fitOf(size);
  const give = K.known === "give", keep = K.known === "keep";
  const reach = reachAt(K, t), pull = pullAt(K, t);
  const first = cut || !H.on, had = w < 1 && q.grip.on > 0 ? { c: P(fk, 27), q: Q(fk, 27) } : null;
  if (first) { H.q = mem(); H.rel = null; H.gone = null; }
  H.on = w > 1e-3; H.q.dt = dt;

  const mid = midOf(fk), fq = frameOf(fk, 0.5), V = (v) => qv(fq, v), G = (v) => add(mid, V([v[0] * u, v[1] * u, v[2] * u + z.front - 0.2]));
  const gi = S.hand, gs = gi ? -1 : 1, oi = 1 - gi;
  const sg = nearSide(X);

  // ---- The back's pocket.
  let bw = b ? backShare(X, K, t) * wb : 0, pocket = null, bfq = null, bmid = null, bsize = 0;
  if (b) {
    const bfk = b.fk;
    bsize = b.size / b.frame.k;
    const bfirst = cut || !H.bon;
    if (bw > 1e-3) {
      if (bfirst) { H.b = mem(); H.head.yaw = H.head.pitch = 0; }
      H.b.dt = dt;
      // Bows over the ball as he takes it and opens a little to it.
      const shut = give ? smooth(K.c0, K.c1 + 0.1, t) : keep ? smooth(K.c1 - 0.08, K.c1 + 0.12, t) : smooth(K.c0, K.c0 + 0.3, t) * 0.5;
      const toQ = toLocal(b.frame, toWorld(f, mid)), bm = midOf(bfk);
      const off = wrap(Math.atan2(toQ[0] - bm[0], toQ[2] - bm[2]) - chestYaw(bfk));
      const twist = clamp(off, -1.6, 1.6) * 0.22 * (1 - 0.6 * shut);
      bendTrunk(b.sk, b.pose, bfk, twist * bw, (0.08 + 0.14 * shut) * bw, 0);
      // Eyes on the ball coming in, then up.
      const look = (X.kind === "run" || X.kind === "fake" ? 1 : 0.5) * (1 - shut);
      const ly = clamp(off - twist, -0.9, 0.9) * 0.7 * look, lp = 0.1 + 0.4 * look;
      if (bfirst) { H.head.yaw = ly; H.head.pitch = lp; }
      else { H.head.yaw += clamp((ly - H.head.yaw) * damp(0.06, dt), -6 * dt, 6 * dt); H.head.pitch += (lp - H.head.pitch) * damp(0.06, dt); }
      layHead(b.sk, b.pose, bfk, H.head, bw * 0.8);
    }
    H.bon = bw > 1e-3;
    bfq = frameOf(bfk, 0.6); bmid = midOf(bfk);
    pocket = toLocal(f, toWorld(b.frame, pocketOf(b, bfq, bmid, sg, bsize)));
  }

  // ---- The quarterback's hold.
  const come = X.under ? smooth(0.04, 0.36, t) : smooth(X.snap - 0.04, X.snap + Math.min(0.2, Math.max(0.08, K.c0 - X.snap)), t);
  let home = G(mix(X.under ? [0, -0.5, 0.26] : [0, -0.38, 0.36], X.style === "open" ? [0, -0.27, 0.29] : [-0.03, -0.25, 0.3], come));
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
    else if (X.boot) back = mix(G([0.02, -0.33, 0.27]), G([-0.1, -0.06, 0.31]), smooth(K.e0 - 0.3, K.e1, t));
    else back = mix(G([0, -0.25, 0.29]), G([-0.1, -0.05, 0.31]), smooth(K.c1 + 0.08, Math.max(K.p1 + 0.2, K.e0 + 0.1), t));
  }

  // ---- The shared spot.
  const sh = P(fk, sk.sides[gi].arm.a), sh2 = P(fk, sk.sides[oi].arm.a);
  let meet;
  // Before the back is there the ball goes out toward where he will be.
  const to = DOWNFIELD + S.to, plan = toLocal(f, [f.x + Math.cos(to) * 0.6 * f.k, f.y + Math.sin(to) * 0.6 * f.k, (mid[1] - 0.3 * u) * f.k]);
  meet = pocket ? mix(plan, pocket, smooth(K.r0, K.c0, t)) : plan;
  const limit = (c) => {
    if (S.one) return within2(sh, c, A * 1.08);
    // Both hands on it: the far one may stretch a little short.
    return within2(sh2, within2(sh, c, A * 1.05), A * 1.2);
  };
  meet = limit(meet);
  meet = add(mid, V(clearBody(sk, qv(qi(fq), sub(meet, mid)), size, 0.5)));
  // A little smoothing against the back's stride.
  const inv = qi(qa(UP, yawOf(Q(fk, 4)))), up4 = qi(inv), relNow = qv(inv, sub(meet, mid));
  H.rel = first || !H.rel ? relNow : mix(H.rel, relNow, damp(0.02, dt));
  meet = add(mid, qv(up4, H.rel));

  let c = mix(home, meet, reach);
  // Out on a slight arc.
  c[1] += 0.03 * u * Math.sin(Math.PI * reach) * (1 - pull);
  if (keep) c = mix(c, back, pull);
  if (X.kind === "fake" && keep && t > K.p1) c = back;

  // Shovel: down and out underhand.
  let flip = 0, flipDir = null;
  if (keep && X.kind === "shovel" && K.flip && K.rel < Infinity) {
    const d = aim ? dirLocal(f, [aim[0] - f.x, aim[1] - f.y, 0]) : V(FWD);
    flipDir = norm([d[0], 0, d[2]], V(FWD));
    const load = smooth(K.rel - 0.22, K.rel - 0.1, t), out = smooth(K.rel - 0.1, K.rel + 0.02, t), fol = smooth(K.rel, K.rel + 0.2, t);
    const low = add(mid, add(mul(flipDir, 0.12 * A), [0, -0.85 * A, 0]));
    const hi = add(mid, add(mul(flipDir, lerp(0.85, 0.95, fol) * A), [0, lerp(-0.45, -0.1, fol) * A, 0]));
    c = mix(mix(c, low, load * pull), hi, out);
    flip = out;
  }

  // ---- The ball's lie.
  const dir = norm(sub(meet, mid), V(FWD)), flat = norm([dir[0], 0, dir[2]], V(FWD)), across = norm(cross(UP, flat), [1, 0, 0]);
  let n0 = norm(V(mix(X.under ? [0.05, 0.9, 0.4] : [0, 0.75, 0.66], [0.5 * -gs, 0.75, 0.45], come)));
  let n1 = S.one ? norm(add(mul(flat, 0.55), [0, 0.8, 0])) : norm(add(mul(across, -gs * 0.8), [0, 0.6, 0]));
  n1 = same(n1, n0);
  let nose = norm(mix(n0, n1, reach * (1 - pull)));
  if (keep) nose = norm(mix(nose, norm(V([0.15, 0.85, 0.5])), pull));
  if (flip > 0) nose = norm(mix(nose, norm(add(flipDir, [0, 0.4, 0])), flip));
  const lace = norm(mix(V([-0.8, 0.3, -0.4]), mul(flat, -1), reach * (1 - pull)), V(FWD));
  const bq = socketQ(nose, mul(lace, -1));

  // ---- The quarterback's hands.
  if (w > 1e-3) {
    // After a give the hands go with the ball a moment and come home empty.
    let hc = c, empty = 0, loose = 0;
    if (give && t > K.c1) {
      empty = smooth(K.c1, K.c1 + 0.28, t);
      const belly = G([0, -0.36, 0.27]);
      hc = mix(c, belly, empty);
      loose = smooth(K.c1 + 0.75, K.c1 + 1.15, t);
    }
    const ext = reach * (1 - pull) * (1 - empty);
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
          h = between2(h, o, open);
        }
      }
      if (ext > 0) {
        let e;
        const side = mul(across, s); // `across` points to the left of the reach
        if (S.one) {
          if (i === gi) e = onBall(sk, i, hc, norm(add(add(mul(flat, -0.75), mul(side, 0.45)), [0, -0.45, 0])), norm(add(flat, [0, 0.35, 0])), size, V([s * 0.6, -0.8, -0.1]));
          else if (X.kind === "fake") e = hand(sk, i, add(sh2, V([s * 0.42 * A, -0.62 * A, 0.12 * A])), V([s * 0.4, -0.8, 0.4]), V([-s, 0, 0.3]), V([s * 0.6, -0.3, -0.7]));
          else e = hand(sk, i, G([s * 0.1, -0.4, 0.27]), V([-s, 0.1, 0.2]), V([0, 0, -1]), V([s * 0.7, -0.7, -0.1]));
        } else {
          const o = norm(add(add(mul(side, 0.8), mul(flat, -0.5)), [0, i === gi ? -0.3 : 0.1, 0]));
          e = onBall(sk, i, hc, o, norm(add(flat, [0, 0.4, 0])), size, V([s * 0.6, -0.8, 0]));
        }
        h = between2(h, e, S.one && i !== gi ? smooth(0, 0.7, ext) : ext);
      }
      if (empty > 0) {
        // Folded over where the ball was.
        const e = hand(sk, i, G([s * 0.07, i ? -0.4 : -0.32, 0.29]), V([-s, 0.1, 0.25]), V([0, 0.2, -1]), V([s * 0.6, -0.8, -0.1]));
        h = between2(h, e, empty);
        if (loose > 0) {
          const v = Math.hypot(q.intent.vx, q.intent.vy) / f.k, run = smooth(1, 3, v);
          const pump = Math.sin(t * 13 + i * Math.PI) * run;
          const l = hand(sk, i, add(P(fk, sk.sides[i].arm.a), mul(V([s * 0.14, lerp(-0.85, -0.6, run), 0.15 + 0.3 * pump]), A)), V([-s * 0.1, -1, 0.4 + pump]), V([-s, 0, 0]), V([s * 0.4, -0.2, -1]));
          h = between2(h, l, loose);
        }
      }
      if (flip > 0) {
        const e = onBall(sk, i, hc, norm(add(mul(cross(UP, flipDir), s * 0.6), [0, -0.8, 0])), norm(add(flipDir, [0, 0.3, 0])), size, V([s * 0.5, -0.8, -0.2]));
        h = between2(h, e, flip);
      }
      hands[i] = h;
    }
    for (let i = 0; i < 2; i++) {
      const reachOut = S.one && i !== gi ? 0 : ext;
      if (reachOut > 0.01) layClav(sk, q.pose, fk, i, 0.22 * reachOut * w, 0);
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
        const palm = mad(P(fk, 20), qv(Q(fk, 20), sk.sides[1].fwd), sk.sides[1].palmLen);
        const held = within2(palm, at, Math.max(0.75 * fit, len(sub(was.c, palm))));
        at = mix(held, at, smooth(0.6, 1, w));
      }
      setSocket(sk, q.pose, fk, at, r, 1);
      c = at;
    }
    fkOf(sk, q.pose, fk);
  }

  // ---- The back's hands.
  if (b && bw > 1e-3) {
    const bsk = b.sk, bfk = b.fk, bz = sizeOf(bsk), L = bz.arm, bf = b.frame;
    const BV = (v) => qv(bfq, v), BG = (v) => add(bmid, BV([v[0] * L, v[1] * L, bz.front + v[2] * L]));
    const own = pocketOf(b, bfq, bmid, sg, bsize);
    let bc = toLocal(bf, toWorld(f, c));
    // How far his hands go to the ball itself.
    let on = smooth(K.c0 - 0.14, K.c0, t);
    if (K.feed > 0) on = Math.max(on, smooth(K.D, K.D + 0.1, t));
    let shut = 0;
    if (keep) { on *= 1 - smooth(K.c1 - 0.02, K.c1 + 0.1, t); shut = smooth(K.c1 - 0.05, K.c1 + 0.15, t); }
    if (give) {
      shut = smooth(K.c0, K.c1 + 0.08, t);
      // Once his, it comes in tight.
      const tight = smooth(K.c1 - 0.02, K.c1 + 0.2, t);
      bc = mix(bc, BG([sg * 0.02, -0.5, 0.2]), tight);
      on = Math.max(on, tight);
    }
    bc = within2(own, bc, 0.4 * L);
    const spot = mix(own, bc, on);
    const top = sg > 0 ? 0 : 1, low = 1 - top, gap = (1 - shut) * (1 - 0.5 * on);
    // Near arm on top: elbow high, forearm across the chest.
    const tc = add(spot, BV([-sg * 0.1 * L * gap, 0.2 * L * gap, 0]));
    const th = onBall(bsk, top, tc, BV([sg * 0.15, 1, 0.35]), BV([-sg, -0.1, 0.25]), bsize, BV([sg, lerp(0.15, -0.5, shut), 0.1]));
    // Far arm beneath.
    const lc = add(spot, BV([sg * 0.08 * L * gap, -0.2 * L * gap, 0.02 * L]));
    const lh = onBall(bsk, low, lc, BV([-sg * 0.2, -0.9, 0.45]), BV([sg, 0.1, 0.2]), bsize, BV([-sg * 0.6, -0.8, -0.1]));
    const had = b.grip.on > 0 ? { c: P(bfk, 27), q: Q(bfk, 27) } : null;
    const via = (i) => add(P(bfk, bsk.sides[i].arm.a), BV([bsk.sides[i].sg * 0.15 * L, -0.5 * L, 0.6 * L]));
    layArm(bsk, b.pose, bfk, top, th.wrist, th.q, th.pole, -0.05 + 0.3 * shut, bw, via(top), H.b);
    layArm(bsk, b.pose, bfk, low, lh.wrist, lh.q, lh.pole, -0.05 + 0.3 * shut, bw, via(low), H.b);
    if (had) {
      const r = qLocal(bf, qWorld(f, bq));
      setSocket(bsk, b.pose, bfk, mix(had.c, bc, bw), qs(had.q, r, bw), 1);
    }
    fkOf(bsk, b.pose, bfk);
    if (bw > 0.5) b.layer = "handoff";
  }
  if (w > 0.5) q.layer = "handoff";
}
