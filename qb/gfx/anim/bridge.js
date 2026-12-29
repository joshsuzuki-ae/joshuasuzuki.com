// Retargeting bridge: poses the shared skeleton from the point figure that
// motion.js and captured.js produce (J, in world yards).
import { B, P, Q, at, place, setQ, setArm, setLeg, handQ, solve2, makeFK, PARENT } from "./skeleton.js";
import { add, sub, mul, mad, mix, dot, cross, len, dist, norm, perp, get3, put3, put4, ID, qi, qm, qv, qa, qs, between, frame, within, UP, LEFT, FWD } from "./vec.js";
import { clamp, smooth } from "./locomotion/math.js";

// Where the first-person eye and shoulders of the body motion.js was tuned
// on sit, in its own units: forward, up.
const OLD = { thigh: 0.454, shin: 0.486, hip: [0.008, 0.024], sh: [-0.023, 0.536], head: [0.02, 0.69], mid: [0.043, 0.812], chest: [0.053, 0.383], r: 0.149 };

// Old-body reference points of a figure, in world space.
export function oldBody(J) {
  const T = J.spine, k = J.k, f = norm(cross(T, J.right), J.headFwd);
  let low = Infinity;
  for (const L of J.legs) low = Math.min(low, L.hip[2] - J.pelvis[2] + (norm(sub(L.knee, L.hip))[2] * OLD.thigh + norm(sub(L.ankle, L.knee))[2] * OLD.shin) * k);
  const z = Math.min(J.legs[0].ankle[2], J.legs[1].ankle[2]) - low;
  const o = [J.pelvis[0], J.pelvis[1], z];
  const pt = ([a, b]) => mad(mad(o, f, a * k), T, b * k);
  const fu = J.headFwd, hu = J.headUp, r = OLD.r * k;
  const hc = mad(mad(pt(OLD.head), fu, 0.023 * k), hu, 0.122 * k);
  return { o, f, r, hc, sh: pt(OLD.sh), chest: pt(OLD.chest), head: [hc[0], hc[1], hc[2] + r * 1.25], eye: [hc[0] + fu[0] * r * 0.55, hc[1] + fu[1] * r * 0.55, hc[2] + fu[2] * r * 0.55 + r * 0.1] };
}

// What a figure's hands are for: `pin` keeps hands where the source has
// them in the world, `meet` keeps their relation to the chest, `press`
// turns palms onto another player.
export const createBridgeMemo = () => ({ pin: 0, world: 0, meet: 0, press: 0, open: 0, reach: 0, fresh: true });

const fk2 = makeFK();

export function bridge(sk, out, J, F, memo, ctx = {}) {
  const c = Math.cos(F.face), s = Math.sin(F.face);
  const D = (v) => [-v[0] * s + v[1] * c, v[2], v[0] * c + v[1] * s];
  const W = (v) => { const dx = (v[0] - F.x) / F.k, dy = (v[1] - F.y) / F.k; return [-dx * s + dy * c, v[2] / F.k, dx * c + dy * s]; };
  // Source figure scaled onto this skeleton about its own ground spot.
  const top = sk.fit / J.k;
  const G = ctx.about || [F.x, F.y], gx = (G[0] - F.x) / F.k, gy = (G[1] - F.y) / F.k;
  const M = (v) => { const dx = gx + (v[0] - G[0]) * top, dy = gy + (v[1] - G[1]) * top; return [-dx * s + dy * c, v[2] * top, dx * c + dy * s]; };
  const fk = fk2, q = out.q;
  for (let i = 0; i < q.length; i += 4) { q[i] = q[i + 1] = q[i + 2] = 0; q[i + 3] = 1; }
  put3(out.s, 0, sk.socket);
  put4(fk.gq, 0, ID); put3(fk.gp, 0, [0, 0, 0]);

  const T = norm(D(J.spine)), left = norm(mul(D(J.right), -1)), hipL = norm(mul(D(J.hipRight), -1));
  const headUp = norm(D(J.headUp)), headF = norm(D(J.headFwd), FWD);
  const headQ = frame(headUp, cross(headUp, headF));
  const bodyQ = frame(T, left), hipQ = frame(T, hipL);
  // Standing, the hips take part of the lean and the back takes the rest.
  const upright = smooth(0.1, 0.6, T[1]) * (1 - (+ctx.down || 0));
  const share = 1 - 0.5 * upright * (1 - smooth(0.85, 1.4, Math.acos(clamp(T[1], -1, 1))) * 0.6);
  const flatF = norm([T[0], 0, T[2]], FWD), levelQ = frame(norm(add(UP, mul(flatF, 0.05))), hipL);
  const pelQ = qs(levelQ, hipQ, share);
  // Lean the chest a little further so the shoulders land on the line.
  // Only the lean is carried further, not the turn of chest over hips.
  const axis = ctx.leanOnly ? frame(norm(add(UP, mul(flatF, 0.05))), left) : levelQ;
  const extra = qs(ID, qm(bodyQ, qi(qs(axis, ctx.leanOnly ? bodyQ : hipQ, share))), 0.28);
  const chestQ = qm(extra, bodyQ);

  // ---- Legs: where the feet go and how high the hips ride.
  const legs = sk.sides.map((S, i) => {
    const g = J.legs[i], u = norm(D(sub(g.knee, g.hip)), [0, -1, 0]), v = norm(D(sub(g.ankle, g.knee)), [0, -1, 0]);
    const off = qv(pelQ, get3(sk.rest, S.leg.a * 3));
    return { S, g, u, v, off, t: add(off, add(mul(u, S.leg.lu), mul(v, S.leg.ll))) };
  });
  const rz = (i) => J.legs[i].ankle[2] / J.k;
  const floor = Math.min(rz(0), rz(1));
  let pel = M(J.pelvis);
  const A0 = sk.sides[0].ankle;
  // Lowest foot at the height the source has it, above the rest height.
  const stand = pel[1] + Math.min(legs[0].t[1], legs[1].t[1]);
  const want = A0 + Math.max(-0.03, floor - 0.085) * sk.fit;
  // Lying down, the hips stay where they are.
  const ground = smooth(0.25, 0.55, Math.max(J.pelvis[2] / J.k - floor, 0) + (0.15 * smooth(0.4, 0.6, T[1])));
  pel = [pel[0], pel[1] + (want - stand) * ground, pel[2]];
  setQ(sk, out, fk, 1, pelQ);
  setQ(sk, out, fk, 2, qs(pelQ, chestQ, 0.35));
  setQ(sk, out, fk, 3, qs(pelQ, chestQ, 0.7));
  setQ(sk, out, fk, 4, chestQ);
  setQ(sk, out, fk, 5, qs(chestQ, headQ, 0.45));
  setQ(sk, out, fk, 6, headQ);
  const o0 = [0, 0, 0];
  put3(fk.gp, 3, o0);
  for (let i = 2; i < 9; i++) place(sk, out, fk, i);
  place(sk, out, fk, 12); place(sk, out, fk, 17); place(sk, out, fk, 18); place(sk, out, fk, 22);

  const eyes = ctx.eyes || null;
  if (eyes) {
    // Hang the body under the eye, shoulders where the old body's were.
    const mid = mix(P(fk, 8), P(fk, 18), 0.5);
    pel = sub(add(W(eyes.sh), [eyes.dx || 0, eyes.dy || 0, eyes.dz || 0]), mid);
  }
  // Feet. In first person they follow the body; otherwise they keep the
  // ground the source's feet cover.
  const spread = sk.hip[0] - 0.105 * sk.fit;
  const tg = legs.map((L, i) => {
    let t = add(pel, L.t);
    if (!eyes) {
      const m = M(L.g.ankle), pinW = 1 - smooth(0.03, 0.25, rz(i) - 0.085);
      t = mix(t, mad([m[0], A0 + Math.max(-0.03, rz(i) - 0.085) * sk.fit, m[2]], qv(pelQ, LEFT), L.S.sg * spread * 0.5), pinW * ground);
    }
    t[1] = Math.max(t[1], A0 * 0.75);
    return t;
  });
  // Sink if a planted foot is out of reach.
  let drop = 0;
  legs.forEach((L, i) => {
    const d = sub(add(pel, P(fk, L.S.leg.a)), tg[i]), mx = L.S.leg.reach * 0.995, h2 = d[0] * d[0] + d[2] * d[2];
    const lim = Math.sqrt(Math.max(0, mx * mx - h2));
    if (!eyes && d[1] > lim) drop = Math.max(drop, Math.min(0.12, d[1] - lim) * ground);
  });
  pel = [pel[0], Math.max(0.12, pel[1] - drop), pel[2]];
  for (const i of [1, 2, 3, 4, 5, 6, 7, 8, 12, 17, 18, 22]) put3(fk.gp, i * 3, add(P(fk, i), pel));
  put3(out.p, 0, pel);

  legs.forEach((L, i) => {
    const S = L.S, hip = P(fk, S.leg.a), n = norm(sub(tg[i], hip), [0, -1, 0]);
    const f = norm(D(sub(L.g.toe, L.g.ankle)), FWD);
    // Bend toward the source's knee, steadied by the hips and toes.
    const hint = add(qv(pelQ, [S.sg * 0.15, 0, 1]), mul(f, 0.4));
    const bendV = perp(mul(L.u, S.leg.lu), n);
    const pole = mad(bendV, norm(perp(hint, n), FWD), 0.08);
    const hinge = norm(cross(norm(perp(pole, n), FWD), n));
    let fq = qm(frame(f, hinge), S.invFoot);
    // On the ground a nearly flat foot sits flat, and toes stay above turf.
    let tq = fq;
    const near = 1 - smooth(0.01, 0.06, tg[i][1] - A0);
    if (near > 0) {
      const fw = qv(fq, FWD); const side = norm(cross(UP, fw), qv(fq, LEFT));
      const pitch = Math.atan2(-fw[1], Math.hypot(fw[0], fw[2]));
      const lvl = frame(UP, side), kept = pitch > 0 ? pitch * smooth(0.08, 0.3, pitch) : pitch * 0.5;
      const flat = qm(qa(side, kept), lvl);
      fq = qs(fq, flat, near * ground); tq = qs(tq, kept > 0 ? lvl : flat, near * ground);
    }
    const toeY = tg[i][1] + qv(fq, S.toeOff)[1];
    if (toeY < S.ball * 0.9) tg[i] = [tg[i][0], tg[i][1] + (S.ball * 0.9 - toeY) * Math.max(ground, 0.5), tg[i][2]];
    setLeg(sk, out, fk, i, tg[i], pole, fq, tq, 0.015);
    out.c[i] = near;
  });

  // ---- Arms
  const chestMid = mix(P(fk, 8), P(fk, 18), 0.5), srcMid = mix(M(J.arms[0].sh), M(J.arms[1].sh), 0.5);
  const target = [null, null], pole = [null, null];
  sk.sides.forEach((S, i) => {
    const g = J.arms[i], A = S.arm, sh = P(fk, A.a), u = norm(D(sub(g.elbow, g.sh)), [0, -1, 0]);
    const reachK = A.reach / 0.63, rel = sub(g.hand, g.sh);
    let t = mad(sh, D(rel), reachK / J.k);
    if (memo.meet > 0) t = mix(t, add(chestMid, sub(M(g.hand), srcMid)), memo.meet);
    if (memo.pin > 0) {
      // Same spot over the ground, at this body's height or the world's.
      const w = W(g.hand); t = mix(t, [w[0], w[1] + (chestMid[1] - W(J.chest)[1] + (0.03 * J.k) / F.k) * (1 - memo.world), w[2]], memo.pin);
    }
    if (eyes) t = W(g.hand);
    // A hand on the turf stays on it.
    const low = 1 - smooth(0.08, 0.3, g.hand[2] / J.k);
    if (low > 0 && !eyes) t = [t[0], t[1] + (g.hand[2] * top - t[1]) * low, t[2]];
    t[1] = Math.max(t[1], 0.05);
    const el = mad(sh, u, A.lu), n = norm(sub(t, sh), [0, -1, 0]);
    const hint = qv(chestQ, [S.sg * 0.45, -0.5, -0.75]);
    pole[i] = mad(perp(sub(el, sh), n), norm(perp(hint, n), [0, 0, -1]), 0.05);
    target[i] = t;
    // The collarbone follows a raised or reaching arm.
    const lc = qv(qi(chestQ), n), lift = smooth(0.1, 0.9, lc[1]) * 0.3, fwd = smooth(0.3, 1, lc[2]) * (eyes ? 0.28 : 0.12);
    if (lift > 0 || fwd > 0) {
      put4(q, S.clav * 4, qm(qa(FWD, S.sg * lift), qa(UP, -S.sg * fwd)));
      place(sk, out, fk, S.clav); place(sk, out, fk, A.a);
    }
  });
  sk.sides.forEach((S, i) => {
    const A = S.arm, sh = P(fk, A.a), sol = solve2(sh, target[i], A.lu, A.ll + S.palmLen, pole[i]);
    const fa = norm(sub(sol.end, sol.mid));
    let hq = handQ(S, fa, mul(sol.hinge, -S.sg));
    const t = target[i], low = 1 - smooth(0.12, 0.3, t[1]);
    const open = Math.max(memo.open, i === 1 ? memo.reach : 0);
    let face = null, fw = 0, tilt = 0;
    if (memo.press > 0.01) { face = qv(chestQ, [-S.sg * 0.35, 0.05, 1]); fw = memo.press; tilt = 0.5; }
    else if (open > 0.01) { face = qv(chestQ, [-S.sg * 0.65, 0.1 + 0.4 * (1 - smooth(-0.2, 0, t[1] - chestMid[1])), 0.75]); fw = open * 0.8; }
    if (low > 0.01 && !eyes) { face = mix(face || [0, -1, 0], [0.2 * -S.sg, -1, 0.3], low); tilt *= 1 - low; tilt = low * 0.9 + tilt; fw = Math.max(fw, low); }
    if (fw > 0) {
      const pn = norm(face);
      // Fingers turn out of the surface the palm presses on.
      const flat = norm(perp(mix(qv(chestQ, UP), add(fa, qv(bodyQ, FWD)), low), pn), fa);
      const d = within(fa, norm(mix(fa, flat, tilt)), 0.9);
      hq = qs(hq, handQ(S, d, pn), clamp(fw, 0, 1));
    }
    setArm(sk, out, fk, i, t, pole[i], { palm: true, hand: hq, curl: 0.3 - 0.45 * fw + 0.1 * memo.press });
  });
  place(sk, out, fk, B.socket_ball);
  return { fk, chestMid, poles: pole, targets: target, chestQ };
}
