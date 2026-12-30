// Retargeting bridge: poses the shared skeleton from the point figure that
// motion.js and captured.js produce (J, in world yards).
import { B, place, setQ, setArm, setLeg, handQTo, solveNow, makeFK } from "./skeleton.js";
import { put3, put4, ID, UP, LEFT, FWD, sub as subNew, mad as madNew, cross as crossNew, norm as normNew } from "./vec.js";
// Working vectors last for one call of bridge().
import { rewind, v3, v4, qmTo, vec, add, sub, mul, mad, mix, cross, norm, perp, get3, P, qi, qm, qv, qa, qs, frame, within, copy3, mixTo, madTo, qsTo } from "./scratch.js";
import { clamp, smooth } from "./locomotion/math.js";
import { hypot2 } from "../../js/gameday/hypot.js";

// Where the first-person eye and shoulders of the body motion.js was tuned
// on sit, in its own units: forward, up.
const OLD = { thigh: 0.454, shin: 0.486, hip: [0.008, 0.024], sh: [-0.023, 0.536], head: [0.02, 0.69], mid: [0.043, 0.812], chest: [0.053, 0.383], r: 0.149 };

// Old-body reference points of a figure, in world space.
export function oldBody(J) {
  const sub = subNew, mad = madNew, cross = crossNew, norm = normNew;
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
const DOWN = [0, -1, 0], BACK = [0, 0, -1], ZERO = [0, 0, 0], NONE = {};
const TRUNK = [1, 2, 3, 4, 5, 6, 7, 8, 12, 17, 18, 22];
const legs = [0, 1].map(() => ({ S: null, g: null, u: null, t: null })), tg = [null, null];
// What bridge() returns holds, like its `fk`, until the next call.
const target = [v3(), v3()], pole = [v3(), v3()], chestMid = v3(), chestQ = v4(), hq = v4(), hq2 = v4();
const result = { fk: fk2, chestMid, poles: pole, targets: target, chestQ };
const armOpts = { palm: true, hand: hq, curl: 0.3 };

// The frame and scale of the call under way.
const K = { c: 0.5, s: 0.5, x: 0.5, y: 0.5, k: 0.5, top: 0.5, Gx: 0.5, Gy: 0.5, gx: 0.5, gy: 0.5 };
const D = (v) => vec(-v[0] * K.s + v[1] * K.c, v[2], v[0] * K.c + v[1] * K.s);
const W = (v) => { const dx = (v[0] - K.x) / K.k, dy = (v[1] - K.y) / K.k; return vec(-dx * K.s + dy * K.c, v[2] / K.k, dx * K.c + dy * K.s); };
// Source figure scaled onto this skeleton about its own ground spot.
const M = (v) => { const dx = K.gx + (v[0] - K.Gx) * K.top, dy = K.gy + (v[1] - K.Gy) * K.top; return vec(-dx * K.s + dy * K.c, v[2] * K.top, dx * K.c + dy * K.s); };
const rz = (J, i) => J.legs[i].ankle[2] / J.k;

export function bridge(sk, out, J, F, memo, ctx = NONE) {
  rewind();
  K.c = Math.cos(F.face); K.s = Math.sin(F.face); K.x = F.x; K.y = F.y; K.k = F.k;
  const top = K.top = sk.fit / J.k;
  const Gx = K.Gx = ctx.about ? ctx.about[0] : F.x, Gy = K.Gy = ctx.about ? ctx.about[1] : F.y;
  K.gx = (Gx - F.x) / F.k; K.gy = (Gy - F.y) / F.k;
  const fk = fk2, q = out.q;
  for (let i = 0; i < q.length; i += 4) { q[i] = q[i + 1] = q[i + 2] = 0; q[i + 3] = 1; }
  put3(out.s, 0, sk.socket);
  put4(fk.gq, 0, ID); put3(fk.gp, 0, ZERO);

  const T = norm(D(J.spine)), left = norm(mul(D(J.right), -1)), hipL = norm(mul(D(J.hipRight), -1));
  const headUp = norm(D(J.headUp)), headF = norm(D(J.headFwd), FWD);
  const headQ = frame(headUp, cross(headUp, headF));
  const bodyQ = frame(T, left), hipQ = frame(T, hipL);
  // Standing, the hips take part of the lean and the back takes the rest.
  const upright = smooth(0.1, 0.6, T[1]) * (1 - (+ctx.down || 0));
  const share = 1 - 0.5 * upright * (1 - smooth(0.85, 1.4, Math.acos(clamp(T[1], -1, 1))) * 0.6);
  const flatF = norm(vec(T[0], 0, T[2]), FWD), upF = norm(add(UP, mul(flatF, 0.05))), levelQ = frame(upF, hipL);
  const pelQ = qs(levelQ, hipQ, share);
  // Lean the chest a little further so the shoulders land on the line.
  // Only the lean is carried further, not the turn of chest over hips.
  const axis = ctx.leanOnly ? frame(upF, left) : levelQ;
  const extra = qs(ID, qm(bodyQ, qi(qs(axis, ctx.leanOnly ? bodyQ : hipQ, share))), 0.28);
  qmTo(chestQ, extra, bodyQ);

  // ---- Legs: where the feet go and how high the hips ride.
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], L = legs[i], g = J.legs[i], u = norm(D(sub(g.knee, g.hip)), DOWN), v = norm(D(sub(g.ankle, g.knee)), DOWN);
    const off = qv(pelQ, get3(sk.rest, S.leg.a * 3));
    L.S = S; L.g = g; L.u = u; L.t = add(off, add(mul(u, S.leg.lu), mul(v, S.leg.ll)));
  }
  const floor = Math.min(rz(J, 0), rz(J, 1));
  let pel = M(J.pelvis);
  const A0 = sk.sides[0].ankle;
  // Lowest foot at the height the source has it, above the rest height.
  const stand = pel[1] + Math.min(legs[0].t[1], legs[1].t[1]);
  const want = A0 + Math.max(-0.03, floor - 0.085) * sk.fit;
  // Lying down, the hips stay where they are.
  const ground = smooth(0.25, 0.55, Math.max(J.pelvis[2] / J.k - floor, 0) + (0.15 * smooth(0.4, 0.6, T[1])));
  pel[1] = pel[1] + (want - stand) * ground;
  setQ(sk, out, fk, 1, pelQ);
  setQ(sk, out, fk, 2, qs(pelQ, chestQ, 0.35));
  setQ(sk, out, fk, 3, qs(pelQ, chestQ, 0.7));
  setQ(sk, out, fk, 4, chestQ);
  setQ(sk, out, fk, 5, qs(chestQ, headQ, 0.45));
  setQ(sk, out, fk, 6, headQ);
  put3(fk.gp, 3, ZERO);
  for (let i = 2; i < 9; i++) place(sk, out, fk, i);
  place(sk, out, fk, 12); place(sk, out, fk, 17); place(sk, out, fk, 18); place(sk, out, fk, 22);

  const eyes = ctx.eyes || null;
  if (eyes) {
    // Hang the body under the eye, shoulders where the old body's were.
    const mid = mix(P(fk, 8), P(fk, 18), 0.5);
    pel = sub(add(W(eyes.sh), vec(eyes.dx || 0, eyes.dy || 0, eyes.dz || 0)), mid);
  }
  // Feet. In first person they follow the body; otherwise they keep the
  // ground the source's feet cover.
  const spread = sk.hip[0] - 0.105 * sk.fit;
  for (let i = 0; i < 2; i++) {
    const L = legs[i];
    let t = add(pel, L.t);
    if (!eyes) {
      const m = M(L.g.ankle), pinW = 1 - smooth(0.03, 0.25, rz(J, i) - 0.085);
      t = mix(t, mad(vec(m[0], A0 + Math.max(-0.03, rz(J, i) - 0.085) * sk.fit, m[2]), qv(pelQ, LEFT), L.S.sg * spread * 0.5), pinW * ground);
    }
    t[1] = Math.max(t[1], A0 * 0.75);
    tg[i] = t;
  }
  // Sink if a planted foot is out of reach.
  let drop = 0;
  for (let i = 0; i < 2; i++) {
    const L = legs[i], d = sub(add(pel, P(fk, L.S.leg.a)), tg[i]), mx = L.S.leg.reach * 0.995, h2 = d[0] * d[0] + d[2] * d[2];
    const lim = Math.sqrt(Math.max(0, mx * mx - h2));
    if (!eyes && d[1] > lim) drop = Math.max(drop, Math.min(0.12, d[1] - lim) * ground);
  }
  pel[1] = Math.max(0.12, pel[1] - drop);
  const gp = fk.gp;
  for (let k = 0; k < TRUNK.length; k++) { const o = TRUNK[k] * 3; gp[o] = gp[o] + pel[0]; gp[o + 1] = gp[o + 1] + pel[1]; gp[o + 2] = gp[o + 2] + pel[2]; }
  put3(out.p, 0, pel);

  for (let i = 0; i < 2; i++) {
    const L = legs[i], S = L.S, hip = P(fk, S.leg.a), n = norm(sub(tg[i], hip), DOWN);
    const f = norm(D(sub(L.g.toe, L.g.ankle)), FWD);
    // Bend toward the source's knee, steadied by the hips and toes.
    const hint = add(qv(pelQ, vec(S.sg * 0.15, 0, 1)), mul(f, 0.4));
    const bendV = perp(mul(L.u, S.leg.lu), n);
    const pole = mad(bendV, norm(perp(hint, n), FWD), 0.08);
    const hinge = norm(cross(norm(perp(pole, n), FWD), n));
    let fq = qm(frame(f, hinge), S.invFoot);
    // On the ground a nearly flat foot sits flat, and toes stay above turf.
    let tq = fq;
    const near = 1 - smooth(0.01, 0.06, tg[i][1] - A0);
    if (near > 0) {
      const fw = qv(fq, FWD); const side = norm(cross(UP, fw), qv(fq, LEFT));
      const pitch = Math.atan2(-fw[1], hypot2(fw[0], fw[2]));
      const lvl = frame(UP, side), kept = pitch > 0 ? pitch * smooth(0.08, 0.3, pitch) : pitch * 0.5;
      const flat = qm(qa(side, kept), lvl);
      fq = qs(fq, flat, near * ground); tq = qs(tq, kept > 0 ? lvl : flat, near * ground);
    }
    const toeY = tg[i][1] + qv(fq, S.toeOff)[1];
    if (toeY < S.ball * 0.9) tg[i][1] = tg[i][1] + (S.ball * 0.9 - toeY) * Math.max(ground, 0.5);
    setLeg(sk, out, fk, i, tg[i], pole, fq, tq, 0.015);
    out.c[i] = near;
  }

  // ---- Arms
  mixTo(chestMid, P(fk, 8), P(fk, 18), 0.5);
  const srcMid = mix(M(J.arms[0].sh), M(J.arms[1].sh), 0.5);
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], g = J.arms[i], A = S.arm, sh = P(fk, A.a), u = norm(D(sub(g.elbow, g.sh)), DOWN);
    const reachK = A.reach / 0.63, rel = sub(g.hand, g.sh);
    let t = mad(sh, D(rel), reachK / J.k);
    if (memo.meet > 0) t = mix(t, add(chestMid, sub(M(g.hand), srcMid)), memo.meet);
    if (memo.pin > 0) {
      // Same spot over the ground, at this body's height or the world's.
      const w = W(g.hand); t = mix(t, vec(w[0], w[1] + (chestMid[1] - W(J.chest)[1] + (0.03 * J.k) / F.k) * (1 - memo.world), w[2]), memo.pin);
    }
    if (eyes) t = W(g.hand);
    // A hand on the turf stays on it.
    const low = 1 - smooth(0.08, 0.3, g.hand[2] / J.k);
    if (low > 0 && !eyes) t[1] = t[1] + (g.hand[2] * top - t[1]) * low;
    t[1] = Math.max(t[1], 0.05);
    const el = mad(sh, u, A.lu), n = norm(sub(t, sh), DOWN);
    const hint = qv(chestQ, vec(S.sg * 0.45, -0.5, -0.75));
    madTo(pole[i], perp(sub(el, sh), n), norm(perp(hint, n), BACK), 0.05);
    copy3(target[i], t);
    // The collarbone follows a raised or reaching arm.
    const lc = qv(qi(chestQ), n), lift = smooth(0.1, 0.9, lc[1]) * 0.3, fwd = smooth(0.3, 1, lc[2]) * (eyes ? 0.28 : 0.12);
    if (lift > 0 || fwd > 0) {
      put4(q, S.clav * 4, qm(qa(FWD, S.sg * lift), qa(UP, -S.sg * fwd)));
      place(sk, out, fk, S.clav); place(sk, out, fk, A.a);
    }
  }
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], A = S.arm, sh = P(fk, A.a), sol = solveNow(sh, target[i], A.lu, A.ll + S.palmLen, pole[i]);
    const fa = norm(sub(sol.end, sol.mid));
    handQTo(hq, S, fa, mul(sol.hinge, S.sg));
    const t = target[i], low = 1 - smooth(0.12, 0.3, t[1]);
    const open = Math.max(memo.open, i === 1 ? memo.reach : 0);
    let face = null, fw = 0, tilt = 0;
    if (memo.press > 0.01) { face = qv(chestQ, vec(-S.sg * 0.35, 0.05, 1)); fw = memo.press; tilt = 0.5; }
    else if (open > 0.01) { face = qv(chestQ, vec(-S.sg * 0.65, 0.1 + 0.4 * (1 - smooth(-0.2, 0, t[1] - chestMid[1])), 0.75)); fw = open * 0.8; }
    if (low > 0.01 && !eyes) { face = mix(face || DOWN, vec(0.2 * -S.sg, -1, 0.3), low); tilt *= 1 - low; tilt = low * 0.9 + tilt; fw = Math.max(fw, low); }
    if (fw > 0) {
      const pn = norm(face);
      // Fingers turn out of the surface the palm presses on.
      const flat = norm(perp(mix(qv(chestQ, UP), add(fa, qv(bodyQ, FWD)), low), pn), fa);
      const d = within(fa, norm(mix(fa, flat, tilt)), 0.9);
      qsTo(hq, hq, handQTo(hq2, S, d, pn), clamp(fw, 0, 1));
    }
    armOpts.curl = 0.3 - 0.45 * fw + 0.1 * memo.press;
    setArm(sk, out, fk, i, t, pole[i], armOpts);
  }
  place(sk, out, fk, B.socket_ball);
  return result;
}
