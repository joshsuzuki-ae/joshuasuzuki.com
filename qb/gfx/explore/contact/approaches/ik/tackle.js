// Tackle and sack. At contact the two men's momentum is combined and the
// path of both trunks is simulated once: the tackler closes and latches
// on, the pair topples and slides to rest. Limbs are then solved each
// step against that path.
import { SIDES, tipped, bodyFrame, handFrame, finish, leftOf, upOf, fwdOf } from "../../rig.js";
import { GIRTH, SHAPES, capsules, pushOut, overlap } from "../../body.js";
import { setTrunk, setLeg, setArm, lookFrame } from "../../poser.js";
import { add, sub, mul, madd, dot, cross, len, mix, norm, clamp, lerp, sat, smooth, smoother, ramp, wrap, lerpA, dir, yawOf, rng, qm, qa, qrot, qbetween, slerp, reject, clampLen } from "../../math.js";
import { DT, G, UP, osc, drive, oscV, driveV, axes, comb, onTrunk, trunkAngle, holdOf, held, isCore, coreCaps, clearLimb, limbR, footAt } from "./common.js";

const neg = (a) => mul(a, -1);
const flatn = (a, fb = [1, 0, 0]) => norm([a[0], a[1], 0], fb);
const left = (a) => [-a[1], a[0], 0];
function facing(u, f) { u = norm(u); const F = norm(reject(f, u), norm(cross(u, [0.3, 0.5, 0.8]))); return bodyFrame(u, cross(u, F)); }
const tilted = (w, th) => [w[0] * Math.sin(th), w[1] * Math.sin(th), Math.cos(th)];

// Lowest hips height for a trunk in frame q.
function clearance(P, q) {
  const S = SHAPES[P.build], H = [1.135, 1.311, 1.383, 1.383, 1.904], Z = [0, -0.027, -0.036, -0.036, 0.047];
  const L = leftOf(q)[2], U = upOf(q)[2], F = fwdOf(q)[2];
  let need = 0;
  for (let i = 0; i < 5; i++) { const c = S[i]; need = Math.max(need, c.r + Math.abs(L * c.b[0]) - U * (H[i] + c.a[1] - 1.135) - F * (c.a[2] + Z[i])); }
  return need * P.k;
}

function planTackle(spec, poses) {
  const [c, d] = [spec.a, spec.b], [PC, PD] = poses, sack = spec.kind === "sack";
  const R = rng(spec.seed ^ 0x7ac1);
  const vc = [c.vx, c.vy, 0], vd = [d.vx, d.vy, 0], sd = len(vd);
  const p0c = [c.x, c.y, 0], p0d = [d.x, d.y, 0];
  const g0 = sub(p0c, p0d), gap = len(g0);
  const n = gap > 0.25 ? mul(g0, 1 / gap) : sd > 1 ? norm(vd) : dir(d.yaw);
  // Momentum: the tackler throws extra drive through the man.
  const hitV = clamp(Math.max(dot(vd, n), sd * 0.75), 3, 9);
  const mc = PC.mass, md = PD.mass * 1.2;
  let V = mul(madd(mul(vc, mc), madd(mul(vd, 0.5), n, 0.5 * hitV + 1.5), md), 1 / (mc + md));
  const into = dot(V, n), minInto = 1.5 + 0.3 * hitV;
  if (into < minInto) V = madd(V, n, minInto - into);
  let wy = yawOf(V);
  const bend = wrap(wy - yawOf(n));
  if (Math.abs(bend) > 1.0) wy = yawOf(n) + Math.sign(bend);
  const W = dir(wy), X = left(W);
  // Ground covered after the whistle stays near the spot.
  const travel = clamp(0.6 + 0.24 * len(V), 0.9, 2.1) * (sack ? 0.9 : 1);
  const power = clamp((hitV - 0.5 * dot(vc, n)) / 8, 0.45, 1.3);

  const yawC0 = spec.enter ? spec.enter[0].yaw : c.yaw, yawD0 = spec.enter ? spec.enter[1].yaw : d.yaw;
  const fC0 = dir(yawC0);
  const back = -dot(fC0, W); // 1: toppling backward
  const rel = wrap(yawOf(neg(n)) - yawC0);
  const onBack = back > 0.05 || (Math.abs(rel) < 1.2 && back > -0.3);
  const chase = !onBack && back < -0.6 && Math.abs(rel) > 1.9;

  // The tackler's head goes to `side` (left of W is +1), his hips to the other.
  const lat = -dot(n, X), miss = dot(vd, left(n)) / Math.max(sd, 1);
  const ballSide = onBack ? 1 : -1; // the ball rides in the right arm
  let side;
  if (chase) side = Math.abs(lat) > 0.1 ? -Math.sign(lat) : ballSide;
  else if (Math.abs(lat) > 0.3) side = -Math.sign(lat);
  else if (Math.abs(miss) > 0.3) side = Math.sign(miss);
  else side = -ballSide;
  const S1 = mul(X, side);

  const roll = onBack ? 0.25 + 0.3 * R() : 0.35 + 0.3 * R();
  const fEnd = onBack ? norm(madd(UP, S1, -roll)) : norm(madd(neg(UP), S1, roll));
  const skew = chase ? 0.35 + 0.15 * R() : 0.8 + 0.3 * R();
  const dirEnd = dir(wy + side * skew);

  const fNat = qrot(qa(X, 1.5), fC0), uEnd = tilted(W, 1.5);
  const a0 = norm(reject(fNat, uEnd)), b0 = norm(reject(fEnd, uEnd));
  const twist = Math.atan2(dot(cross(a0, b0), uEnd), dot(a0, b0));
  const tHit = 0.08 + clamp((gap - 0.8) / 7, 0, 0.22);
  const hW = (chase ? 1.24 : sack ? 1.3 : 1.28) + (R() - 0.5) * 0.05;
  return { sack, vc, vd, p0c, p0d, n, W, X, S1, side, travel, power, yawC0, yawD0, fC0, onBack, chase, dirEnd, twist, tHit, hW, ph: R() * 6.28 };
}

function simulate(pl, PC, PD, spec) {
  const { W, n, S1, side, onBack, chase, power, tHit, sack } = pl;
  const gc = GIRTH[PC.build], gd = GIRTH[PD.build];
  const N = 132, out = [], thMax = 1.5;
  const zC0 = spec.enter ? clamp(spec.enter[0].p[1][2], 0.8 * PC.k, 1.1 * PC.k) : PC.k;
  const zD0 = spec.enter ? clamp(spec.enter[1].p[1][2], 0.8 * PD.k, 1.1 * PD.k) : PD.k;
  const T = clamp(0.62 - 0.14 * power, 0.42, 0.6) + (chase ? 0.06 : 0);
  const tLand = tHit + T;
  let p = pl.p0c.slice();
  const v0 = clampLen(pl.vc, 8);
  const prof = (t) => (t < tLand ? lerp(1.15, 0.75, t / tLand) : 0.75 * Math.max(0, 1 - (t - tLand) / 0.4));
  let area = 0; for (let t = 0; t < tLand + 0.4; t += DT) area += prof(t) * DT;
  const vScale = pl.travel / area;
  let z = zC0, vz = 0, landed = false, bounce = 0, bw = 0, fired = false;
  const jolt = osc();
  const off = oscV(sub([pl.p0d[0], pl.p0d[1], zD0], [p[0], p[1], z]), sub(mul(clampLen(pl.vd, 7), 0.7), v0));
  const gcR = ((gc.front + gc.back) / 2) * PC.k, gdR = ((gd.front + gd.back) / 2) * PD.k;
  let dPre = pl.p0d.slice();
  const th0 = sack ? 0.05 : 0.15;

  for (let i = 0; i < N; i++) {
    const t = i * DT, u = sat((t - tHit + 0.04) / (T + 0.04));
    const hit = ramp(t, tHit - 0.08, tHit + 0.1);
    if (!fired && t >= tHit) { fired = true; jolt.v = 9 * power; }
    drive(jolt, hit * 0.1, 13, 0.5);
    // Accelerating topple with a push at the start.
    const fall = landed ? 1 : 0.35 * u + 0.65 * u * u;
    const v = mix(mul(v0, 0.9), mul(W, prof(t) * vScale), ramp(t, 0, tHit + 0.2));
    if (i > 0) p = madd(p, v, DT);
    if (landed) { bw += (-bounce * 240 - bw * 16) * DT; bounce += bw * DT; }
    const th = lerp(th0, thMax, fall) + bounce;
    const uC = norm(madd(tilted(W, th), pl.fC0, (sack ? 0.06 : 0.25) * (1 - hit)));
    const tw = pl.twist * smooth(sat(fall * 1.1 + 0.12 * hit));
    const fC = qrot(qa(uC, tw), qrot(qbetween(UP, uC), pl.fC0));
    const fold = onBack ? 0.28 : 0.1;
    const hipC = facing(norm(madd(uC, fC, -fold * 0.6 * hit * (1 - 0.7 * fall))), fC);
    let uCh = norm(madd(madd(uC, n, 0.55 * jolt.x * (1 - fall)), S1, -0.18 * (1 - fall)));
    uCh = norm(madd(uCh, fC, (fold + 0.1) * hit * (1 - ramp(fall, 0.75, 1)) + (onBack ? 0.1 - bounce * 1.5 : -0.04) * fall));
    if (!onBack) uCh = norm(madd(uCh, UP, 0.12 * ramp(fall, 0.3, 0.8)));
    const chestC = facing(uCh, fC);
    const fl = clearance(PC, hipC);
    if (!landed) {
      const zg = lerp(lerp(zC0, (sack ? 0.95 : 0.93) * PC.k, hit), fl, chase ? fall ** 1.1 : fall ** 1.5);
      z = Math.max(zg, fl);
      if (u >= 1) { landed = true; bw = -1.5 * power - 0.5; vz = 0.7 * power + 0.2; z = fl; }
    } else {
      vz -= G * 1.2 * DT; z += vz * DT;
      if (z < fl) { z = fl; vz = vz < -0.8 ? -0.2 * vz : 0; }
    }
    const swing = -0.25 * Math.sin(Math.PI * fall);
    const posC = [p[0] + W[0] * swing, p[1] + W[1] * swing, z];
    const since = Math.max(0, t - tLand);
    const chin = onBack ? 0.5 * hit * (1 - 0.4 * ramp(since, 0, 0.5)) : -0.15 - 0.45 * fall;
    const lookH = norm(madd(madd(fwdOf(chestC), upOf(chestC), -chin), n, -0.25 * (1 - fall)));
    const figC = { pos: posC, hip: hipC, chest: chestC, head: lookFrame(chestC, lookH, 0.95), yaw: pl.yawC0};
    setTrunk(PC, figC);

    // Tackler.
    const wc = PC.at(3, [0, pl.hW - 1.311, 0.05]);
    const fe = smoother(fall);
    const hD = flatn(mix(n, pl.dirEnd, lerp(0.15, 1, fe) * lerp(0.4, 1, hit)), W);
    const slump = ramp(fall, 0.6, 1) * 0.6 + 0.4 * ramp(since, 0, 0.4);
    const lean = lerp(chase ? 0.95 : sack ? 0.62 : 0.78, 1.42 - (chase ? 0.12 : 0.3) * slump, fe);
    const fD = norm(madd([hD[0] * Math.cos(lean), hD[1] * Math.cos(lean), -Math.sin(lean)], S1, -0.3 + 0.6 * slump));
    const qHold = facing(tilted(hD, lean), fD);
    const reach = (gcR + gdR) * 0.85, slide = (chase ? 0.28 : 0.2) * slump;
    let anchor = madd(madd(wc, norm(mix(n, W, 0.4)), -reach * (1 - 0.75 * fe)), S1, lerp(0.2, chase ? -0.1 : 0.12, fe));
    anchor = madd(madd(madd(anchor, W, PD.build === "lineman" ? 0.1 * fe : 0), UP, (gcR + gdR * 0.55) * fe + 0.03 - 0.12 * slump), S1, -slide);
    const goal = sub(anchor, qrot(qHold, [-side * 0.13 * PD.k, 0.5 * PD.k, 0.08 * PD.k]));
    const latch = smooth(t / (tHit + 0.14));
    dPre = madd(dPre, mul(clampLen(pl.vd, 7), 0.7), i ? DT : 0);
    const pre = [dPre[0], dPre[1], lerp(zD0, 0.85 * PD.k, ramp(t, 0, 0.15))];
    if (i > 0) driveV(off, sub(mix(pre, goal, latch), posC), lerp(18, 34, latch), 1);
    const qPre = tipped(lerpA(pl.yawD0, yawOf(n), ramp(t, -0.02, 0.14)), lerp(0.4, lean, ramp(t, 0, tHit + 0.05)));
    const qD = slerp(qPre, qHold, latch);
    const posD = add(posC, off.x);
    posD[2] = Math.max(posD[2], clearance(PD, qD) + 0.01);
    const chestD = facing(norm(madd(madd(upOf(qD), fwdOf(qD), 0.12), S1, 0.15 + 0.05 * latch)), fwdOf(qD));
    const lookD = norm(madd(madd(fwdOf(chestD), upOf(chestD), 0.75 + 0.2 * fe), S1, 0.45));
    const figD = { pos: posD, hip: qD, chest: chestD, head: lookFrame(chestD, lookD, 1.0), yaw: yawOf(hD)};
    setTrunk(PD, figD);

    const corr = [0, 0, 0], cA = coreCaps(PC), cB0 = coreCaps(PD);
    // Room for the tops of both men's thighs once they are going down.
    if (fe > 0.5) {
      const rt = 0.08 + 0.1 * (fe - 0.5);
      for (const S of SIDES) {
        const h0 = PC.p[S.leg.a], h1 = PD.p[S.leg.a];
        cA.push({ a: h0, b: madd(h0, chase ? neg(W) : flatn(madd(neg(W), S1, 0.5)), 0.25), r: rt });
        cB0.push({ a: h1, b: madd(h1, neg(hD), 0.25), r: rt * 1.1 });
      }
    }
    for (let it = 0; it < 6; it++) {
      let best = null;
      for (const y0 of cB0) {
        const y = { a: add(y0.a, corr), b: add(y0.b, corr), r: y0.r };
        for (const x of cA) { const o = overlap(y, x); if (o.depth > -0.015 && (!best || o.depth > best.depth)) best = o; }
      }
      if (!best) break;
      // Never into the turf, and back out the way he came in.
      const away = norm(add(neg(n), mul(S1, 0.5)));
      const bn = dot(best.n, away) < 0 && fe < 0.5 ? [0, 0, 0] : [best.n[0], best.n[1], Math.max(best.n[2], 0) * lerp(1, 0.4, slump)];
      const nn = norm(madd(bn, mix(madd(away, UP, 1.3 * fe), madd(neg(hD), UP, 0.4), slump), 0.5));
      const k = Math.min(0.12, (best.depth + 0.02) / Math.max(0.5, dot(nn, best.n)));
      for (let j = 0; j < 3; j++) corr[j] += nn[j] * k;
    }
    out.push({ t, fall, hit, since, figC, figD, corr, hD, wc });
  }
  // Spread then blur the separation so that it eases in.
  const R1 = 6;
  const dil = out.map((_, i) => { let m = [0, 0, 0]; for (let j = Math.max(0, i - R1); j <= Math.min(N - 1, i + R1); j++) if (len(out[j].corr) > len(m)) m = out[j].corr; return m; });
  out.forEach((o, i) => {
    let s = [0, 0, 0], w = 0;
    for (let j = -R1; j <= R1; j++) { const k = R1 + 1 - Math.abs(j); s = madd(s, dil[clamp(i + j, 0, N - 1)], k); w += k; }
    o.figD.pos = madd(o.figD.pos, s, 1 / w);
  });
  return out;
}

function solveLeg(P, S, o, at, pole, caps, r, ground, yaw, pitch) {
  at = [at[0], at[1], Math.max(at[2], lerp(r.shin * P.k + 0.05, 0.1, ground))];
  const pv = clearLimb(P, S.leg, P.p[S.leg.a], r.thigh, r.shin, at, pole, caps, o.leg || (o.leg = {}), { far: 0.9, span: 2.2 });
  setLeg(P, S, { at, pole: pv, q: P.q[1] });
  P.q[S.foot] = slerp(qm(P.q[S.leg.b], qa([1, 0, 0], 0.55)), tipped(yaw, pitch), ground);
  P.place(S.ball); P.q[S.ball] = P.q[S.foot];
}
function solveArm(P, S, o, h, caps, r) {
  const pv = clearLimb(P, S.arm, P.p[S.arm.a], r.uarm, r.farm, h.at, h.pole, caps, o.arm || (o.arm = {}), { far: 0.8, span: 1.7, rate: 0.1 });
  setArm(P, S, { ...h, at: [h.at[0], h.at[1], Math.max(h.at[2], 0.07)], pole: pv });
}
const follow = (o, key, goal, w, z = 1) => { if (!o[key]) o[key] = oscV(goal); return driveV(o[key], goal, w, z); };
const stride = (ph, l, lift) => [Math.cos(ph) * l, Math.max(0, Math.sin(ph)) * lift];

export function tacklePair(spec, poses) {
  const [PC, PD] = poses;
  const pl = planTackle(spec, poses);
  const frames = simulate(pl, PC, PD, spec);
  const hold = holdOf(spec.clips, "run_carry"), hold0 = pl.sack ? holdOf(spec.clips, "qb_set") : hold;
  const { W, S1, side, onBack, chase, n } = pl;
  const AH = neg(S1); // the side the tackler's hips lie on
  const rc = limbR(PC, SIDES[0]), rd = limbR(PD, SIDES[0]);
  const mem = [0, 1].map(() => SIDES.map(() => ({})));
  const legC = [];
  let lastP = null, first0 = null, handed = 1;
  const closing = Math.max(0, dot(sub(pl.vd, pl.vc), n));
  const vIn = [clampLen(madd(pl.vc, n, closing * 0.2), 9), clampLen(madd(pl.vd, n, -closing * 0.3), 9)];
  let i = 0;

  const api = {
    poses, blendIn: 0.24, enterAt: [pl.p0c, pl.p0d],
    step() {
      if (i >= frames.length) return; // at rest
      const F = frames[i++];
      const { t, fall, hit, since, figC, figD, hD } = F;
      setTrunk(PC, figC); setTrunk(PD, figD);
      const cC = coreCaps(PC), cD = coreCaps(PD), A = axes(figC.hip), Dq = axes(figD.hip);
      const settle = ramp(since, 0, 0.6), fe = smoother(fall), posC = figC.pos, posD = figD.pos;
      const lw = since > 0 && since < 0.1 ? 18 : 23;

      // ---- Carrier legs
      const gw = 1 - ramp(fall, 0.12, 0.5);
      const yawG = lerpA(pl.yawC0, pl.yawC0 + pl.twist, smooth(sat(fall * 1.1 + 0.12 * hit)));
      for (const S of SIDES) {
        const o = mem[0][S.i], hj = PC.p[S.leg.a], k = PC.k;
        if (o.nd === undefined) o.nd = dot(mul(left(dir(pl.yawC0 + pl.twist)), S.sg), AH) > 0;
        const [sf, sz] = stride(pl.ph + t * 16 + S.i * Math.PI, pl.sack ? 0.14 : 0.28, pl.sack ? 0.07 : 0.14);
        const gnd = footAt(PC, madd(madd([hj[0], hj[1], 0], W, sf + (onBack ? 0.12 : -0.02)), left(dir(yawG)), S.sg * 0.07), yawG, 0.2, sz).at;
        const wig = Math.sin(t * 12 + S.i * 2.6 + pl.ph) * (1 - settle);
        const bendK = onBack ? (o.nd ? 0.25 : 0.5) * (1 - 0.3 * settle) : (o.nd ? 0.2 : 0.42) * (1 - 0.5 * settle);
        const air0 = add(hj, comb(A, S.sg * 0.18 * k, -(0.95 - 0.4 * bendK) * k, ((onBack ? 0.15 : -0.3) * bendK + 0.07 * wig) * k));
        const air = onBack ? madd(air0, n, 0.15 * (1 - fe)) : air0;
        const mine = flatn(mul(A.L, S.sg), S1);
        const restDir = flatn(madd(madd(neg(W), mine, o.nd ? 0.05 : 0.25), S1, chase ? 0.12 : 0.5), neg(W));
        const rest = madd([hj[0], hj[1], 0.1], restDir, (0.95 - 0.35 * bendK) * k);
        const goal = pushOut(mix(mix(air, rest, ramp(fall, 0.6, 1)), gnd, gw), rc.shin * k, cD, null, 2);
        const at = add(posC, follow(o, "f", sub(goal, posC), lw, 0.7));
        let pole = norm(comb(A, S.sg * 0.6, 0, 1));
        pole = onBack ? norm(madd(madd(pole, UP, (o.nd ? 0.1 : 0.6) * ramp(fall, 0.7, 1.0)), S1, 0.6 * fe)) : norm(mix(pole, [mine[0], mine[1], 0.25], fe));
        legC[S.i] = [at, pole];
      }

      // ---- Tackler legs
      const dw = 1 - ramp(fall, 0.25, 0.7);
      for (const S of SIDES) {
        const o = mem[1][S.i], hj = PD.p[S.leg.a], k = PD.k, innerLeg = S.sg === -side;
        const [sf, sz] = stride(pl.ph + 1 + t * 20 + S.i * Math.PI, 0.24, 0.1);
        const gnd = footAt(PD, madd(madd([hj[0], hj[1], 0], hD, sf - 0.3 - 0.15 * fall), left(hD), S.sg * 0.08), yawOf(hD), 0.5, sz).at;
        const tuck = innerLeg ? 0.08 : 0.25, outL = flatn(mul(Dq.L, S.sg), S1);
        const rest = madd(madd(hj, flatn(madd(neg(hD), AH, 0.2)), (0.93 - 0.6 * tuck) * k), outL, (0.06 + tuck * 0.3) * k);
        rest[2] = lerp(Math.max(0.14, hj[2] - 0.45 + (innerLeg ? 0 : 0.12)), 0.11, ramp(fall, 0.6, 1));
        const goal = pushOut(mix(rest, gnd, dw), rd.shin * k, cC, null, 2);
        const at = add(posD, follow(o, "f", sub(goal, posD), lw, 0.75));
        solveLeg(PD, S, o, at, norm(mix(comb(Dq, S.sg * 0.3, 0.2, 1), madd([0, 0, 0.35], outL, 1), fe)), cC, rd, dw, yawOf(hD), 0.5);
      }
      const legD = capsules(PD).filter((c) => c.group === "leg"), obst = [...cD, ...legD];
      for (const S of SIDES) {
        const [at, pole] = legC[S.i];
        solveLeg(PC, S, mem[0][S.i], pushOut(at, rc.shin * PC.k * 0.8, legD, null, 1), pole, obst, rc, gw, yawG, 0.2);
      }

      // ---- Carrier arms: ball tucked, free arm braces then breaks the fall
      const Tq = axes(figC.chest);
      const st0b = held(PC, hold0, 1, pl.sack ? [-0.06, 0.06, -0.02] : [0.1, 0.14, -0.03]), st1b = held(PC, hold, 1, [0.1, 0.14, -0.03]);
      const tuck = { ...st1b, at: mix(st0b.at, st1b.at, hit), q: slerp(st0b.q, st1b.q, hit) };
      tuck.pole = norm(comb(Tq, -0.4, -1, 0.35));
      const tg = pushOut([tuck.at[0], tuck.at[1], Math.max(0.13, tuck.at[2])], 0.06, cD, null, 2);
      tuck.at = add(PC.p[4], follow(mem[0][1], "h", sub(tg, PC.p[4]), 25));
      solveArm(PC, SIDES[1], mem[0][1], tuck, cD, rc);
      PC.curl[1] = 0.4;
      // ---- Tackler arms go round the trunk
      const grab = ramp(t, -0.04, pl.tHit + 0.05), wrapK = ramp(t, pl.tHit - 0.02, pl.tHit + 0.25), loose = ramp(since, 0.3, 1.0);
      const allC = capsules(PC), ballArm = allC.slice(11, 13), bodyC = [...allC.filter((c) => isCore(c) || c.name.startsWith("thigh")), ...ballArm];
      const Cq = axes(figD.chest), center = PC.at(3, [0, pl.hW - 1.311, 0.06]);
      const mid = mix(PD.p[SIDES[0].arm.a], PD.p[SIDES[1].arm.a], 0.5);
      const toMid = sub(mid, center);
      // Angle round the carrier's trunk that faces the tackler, unwrapped over time.
      const face0 = trunkAngle(PC, norm(madd(toMid, UP, 0.15 * fe)), 3);
      if (first0 !== null) first0 += clamp(wrap(face0 - first0), -0.08, 0.08); else first0 = face0;
      if (t === 0) handed = dot(cross(upOf(PC.q[3]), toMid), Cq.L) >= 0 ? 1 : -1;
      for (const S of SIDES) {
        const o = mem[1][S.i], innerArm = S.sg === -side, sh = PD.p[S.arm.a], turn = S.sg * handed;
        const h = clamp(pl.hW + (chase ? 0.12 * fe : 0) + (innerArm ? 0.05 : -0.04) + dot(sub(sh, mid), upOf(PC.q[3])) * 0.5, 1.2, 1.5);
        const want = lerp(0.9, 2.0, wrapK) - 0.5 * loose;
        // Back off where the reach would cut through the body or the turf.
        let phi = want;
        phi = o.phiT ?? want;
        if ((i + S.i) % 3 === 0 || o.phiT === undefined) {
          for (let j = 0; j < 7; j++) {
            phi = Math.max(0.2, want - j * 0.3);
            const sp = onTrunk(PC, h, first0 + turn * phi, 0.07).p, fore = { a: mix(sh, sp, 0.55), b: sp, r: rd.farm * 0.8 };
            let d = sp[2] < 0.08 ? 1 : 0;
            for (const c of bodyC) d = Math.max(d, overlap(fore, c).depth);
            if (d < 0.07) break;
          }
          o.phiT = phi;
        }
        if (!o.phi) o.phi = osc(phi);
        const ang = first0 + turn * drive(o.phi, phi, 14);
        const spot = onTrunk(PC, h, ang, 0.05 + rd.farm * 0.3);
        const tang = norm(cross(upOf(PC.q[3]), spot.n));
        const handGoal = pushOut(spot.p, 0.06, ballArm, null, 2);
        const ready = add(sh, comb(Cq, S.sg * 0.18, 0.05, 0.45 * PD.k));
        const goal = madd(mix(ready, handGoal, grab), spot.n, 0.1 * (1 - wrapK) * grab);
        goal[2] = Math.max(goal[2], 0.09);
        const at = add(F.wc, follow(o, "h", sub(goal, F.wc), 20, 1));
        const pole = norm(madd(madd(comb(Cq, S.sg, -0.3, 0.1), spot.n, 0.6), UP, 0.4 * fe));
        const nrm = norm(mix(comb(Cq, -S.sg, 0, 0.5), neg(spot.n), grab));
        solveArm(PD, S, o, { at, q: handFrame(S, norm(reject(mix(comb(Cq, 0, 0.6, 1), mul(tang, turn), wrapK), nrm), Cq.U), nrm), pole }, bodyC, rd);
        PD.curl[S.i] = lerp(0.15, 0.75, wrapK); PD.grip[S.i] = at;
      }
      finish(PD);

      const S = SIDES[0], o = mem[0][0], st0 = held(PC, hold0, 0), sh = PC.p[S.arm.a];
      const brace = pushOut(mix(sh, PD.at(4, [0, 0.28, 0.1]), 0.6), 0.06, cD, null, 2);
      const flare = add(sh, comb(Tq, 0.42, -0.25, 0.2 + 0.1 * Math.sin(t * 9)));
      const outward = flatn(mix(Tq.L, S1, 0.3), S1);
      const land = madd(madd([sh[0], sh[1], 0.1], outward, onBack ? 0.42 : 0.3), W, onBack ? lerp(-0.15, 0.0, settle) : 0.36);
      const goal = pushOut(mix(mix(st0.at, onBack ? brace : flare, hit), land, ramp(fall, 0.35, 0.9)), 0.07, cD, null, 2);
      const at = add(PC.p[4], follow(o, "h", sub(goal, PC.p[4]), 17, 0.65));
      at[2] = Math.max(at[2], 0.1);
      const armD = norm(sub(at, sh));
      const q1 = handFrame(S, armD, norm(reject(neg(UP), armD), Tq.F));
      solveArm(PC, S, o, { at, q: slerp(st0.q, q1, hit), pole: norm(mix(st0.pole, madd(comb(Tq, 1, -0.6, 0), UP, 0.4 * fe), hit)), wrist: true }, cD, rc);
      PC.curl[0] = lerp(0.35, 0.15, fall);
      PC.socket = hold.socket;
      finish(PC);
      // Entry poses keep their momentum briefly, then ride with the trunks.
      const pos2 = [posC, posD];
      if (i > 1 && t < 0.4) api.enterAt = pos2.map((q, k) => add(api.enterAt[k], mix(mul(vIn[k], DT), sub(q, lastP[k]), ramp(t, 0, 0.05))));
      lastP = pos2;
    },
  };
  return api;
}
