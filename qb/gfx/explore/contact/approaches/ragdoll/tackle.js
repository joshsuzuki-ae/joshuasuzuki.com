// Tackle and sack. The two bodies carry their momentum into a collision,
// the tackler's arms lock around the carrier and both fall under gravity.
import { tipped, leftOf, upOf, fwdOf, bodyFrame, SIDES, B } from "../../rig.js";
import { lookFrame } from "../../poser.js";
import { add, sub, mul, madd, dot, cross, len, norm, mix, dir, flat, clamp, lerp, ramp, wrap, lerpA, sat, qm, qi, qa, qrot, slerp } from "../../math.js";
import { PEL, HL, CH, SL, SR, HEAD, EL, WL, KL, AL, NP, TRUNK, UPPER, LOWER } from "./solver.js";
import { get, put } from "./man.js";
import { createPair, advance, DT } from "./pair.js";
import { createGait } from "./gait.js";

const UP = [0, 0, 1];

export function tackleContact(spec, mode) {
  const S = createPair(spec), { W, men, T, R } = S, [A, B] = men, [ia, ib] = [spec.a, spec.b];
  const sack = spec.kind === "sack", guide = mode === "active" ? 1 : 0, tone = mode === "limp" ? 0 : 1;
  const va = [ia.vx || 0, ia.vy || 0, 0], vb = [ib.vx || 0, ib.vy || 0, 0];
  const pa = A.at(PEL), pb = B.at(PEL);
  const gap = len(flat(sub(pa, pb)));
  const d = norm(flat(sub(pa, pb)), dir(ib.yaw)), side = cross(UP, d);
  const mt = A.mass + B.mass;
  const vC = mul(add(mul(va, A.mass), mul(vb, B.mass)), 1 / mt);
  const close = Math.max(0, dot(sub(vb, va), d));
  // Where the pair goes down: along the hit, bent by shared momentum.
  let D = norm(flat(add(mul(d, 4 + 0.5 * close), mul(vC, sack ? 0.8 : 0.55))), d);
  const angD = Math.atan2(dot(cross(d, D), UP), dot(d, D));
  if (Math.abs(angD) > 1.0) D = qrot(qa(UP, Math.sign(angD) * 1.0), d);
  D = norm(flat(D), d);
  const Ls = cross(UP, D);
  const mom = len(vC);
  // Travel of the pair's midpoint after contact.
  const travel = clamp(0.55 + 0.13 * Math.max(0, dot(vC, D)) + 0.05 * close, 0.6, 1.45);
  const tau = 0.28;
  const mid0 = flat(mix(pa, pb, 0.5));

  const yawA0 = ia.yaw, yawB0 = ib.yaw, yawHit = Math.atan2(d[1], d[0]), yawD = Math.atan2(D[1], D[0]);
  // Which way the carrier faces relative to the fall.
  let rel = wrap(yawA0 - yawD);
  const flank = Math.abs(angD) > 0.15 ? -Math.sign(angD) : Math.abs(rel) > 0.2 && Math.abs(rel) < 2.9 ? -Math.sign(rel) : R() < 0.5 ? 1 : -1;
  // Roll the carrier off a pure side landing toward front or back.
  const ar = Math.abs(rel), sgA = rel < 0 ? -1 : 1;
  const relEnd = sgA * (ar < 1.45 ? Math.min(ar, 0.55) : Math.max(ar, 2.6));
  const backward = ar >= 1.45;
  const tClose = clamp((gap - 0.45) / Math.max(3, close), 0.03, 0.14);
  const tFall0 = tClose * 0.6 + 0.04, tFall = clamp(0.78 - 0.025 * close, 0.55, 0.76);

  // Initial velocities: trim the excess that would carry the pair far off the spot.
  const vOut = mul(D, travel / tau);
  const keep = 0.6;
  men.forEach((M, k) => {
    const v = k ? vb : va, v0 = mix(mul(D, 0), mix(v, vOut, 0.25), keep);
    for (let i = 0; i < NP; i++) put(W.v, M.o + i, v0);
  });
  void side;

  // Ball arm, kept as it was in chest space.
  const cA = S.enter[0], ica = qi(cA.q[4]);
  const loc = (p) => qrot(ica, sub(p, cA.p[4]));
  const hold = [0, 1].map((i) => ({ w: loc(cA.p[SIDES[i].hand]), e: loc(cA.p[SIDES[i].arm.b]), q: qm(ica, cA.q[SIDES[i].hand]) }));
  const twoHands = len(sub(cA.p[SIDES[0].hand], cA.p[SIDES[1].hand])) < 0.45;
  void B;

  const grips = [0, 1].map((i) => { const g = { a: B.o + WL + i, b: A.o + PEL, c: A.o + CH, t: 0.8, off: [0, 0, 0], om: 0, max: 700, react: 1 }; W.grips.push(g); return g; });
  const tether = { a: B.o + CH, b: A.o + PEL, c: A.o + CH, t: 0.8, off: [0, 0, 0], om: 0, max: 60, react: 1, hold: true };
  W.grips.push(tether);

  const st = men.map((M, k) => ({ M, gait: createGait(M, S.enter[k]), ph: R() * 6, lift: [R() * 0.3, R() * 0.3] }));
  const sep0 = gap, depth = (sack ? 0.5 : 0.44);
  W.margin = 0.005;
  for (const M of men) for (let i = 0; i < NP; i++) { W.damp[M.o + i] = 2; W.fric[M.o + i] = i >= AL ? 1.0 : 0.9; }
  let settle = 0;

  // Reference for a trunk falling along D. `yaw` is facing; f = 0..1.
  function falling(M, base, yaw, f, lean0, h0, rollAmt) {
    // Frame upright facing yaw, then tipped over toward D by angle.
    const tip = f * 1.52;
    const axis = Ls;
    const q0 = tipped(yaw, lean0);
    const rot = qa(axis, tip);
    let chest = qm(rot, q0), hip = qm(qa(axis, tip * 0.95), tipped(yaw, lean0 * 0.6));
    // pivot around a point behind the feet.
    const h1 = (M.radius("chest") + 0.06) ;
    const hgt = lerp(h0, h1, f * (1.25 - 0.25 * f) > 1 ? 1 : Math.pow(f, 0.85));
    void rollAmt;
    const fwdShift = Math.sin(tip) * 0.42 * M.s;
    return { pos: [base[0] + D[0] * fwdShift, base[1] + D[1] * fwdShift, hgt], hip, chest };
  }

  const done = { v: false };
  return {
    poses: S.poses, blendIn: 0, world: W,
    step() {
      const t = S.t;
      const u = sat((t - tFall0) / tFall);
      const f = (u * u * (3 - 2 * u) * 0.5 + u * u * 0.5); // accelerates like a fall
      const ff = Math.min(1, f);
      const go = travel * (1 - Math.exp(-t / tau)) * 0.6 + travel * 0.4 * ramp(t, 0, 0.9) ;
      const C = madd(mid0, D, go);
      W.sepX = d[0]; W.sepY = d[1];
      W.maxPush = lerp(0.004, 0.02, ramp(t, 0, 0.25));
      const hit = ramp(t, 0, tClose + 0.08);
      const down = ramp(t, tFall0 + tFall * 0.8, tFall0 + tFall + 0.3);
      if (t < tClose + 0.1) {
        // Impact impulse: the tackler's pads into the carrier's upper body.
        const k = (1 - ramp(t, tClose, tClose + 0.1)) * (guide ? 0.6 : 1);
        for (const i of UPPER) { A.push(i, mul(D, (30 + 3 * close) * k)); }
        for (const i of [...UPPER, ...LOWER]) B.push(i, mul(norm([d[0], d[1], -0.1]), 18 * k * (B.mass < 120 ? 1 : 0.8)));
      }

      // ---- carrier reference
      const sep = lerp(Math.min(sep0, 0.9), depth, hit);
      const apart = norm(mix(d, D, 0.6));
      let baseA = madd(madd(C, apart, sep / 2 + 0.05 * ff), Ls, -flank * 0.16 * ff);
      let baseB = madd(madd(C, apart, -sep / 2), Ls, flank * 0.3 * ff);
      const yawA = yawD + lerp(rel, relEnd, ramp(u, 0.1, 1));
      const leanA = backward ? lerp(sack ? 0.15 : 0.4, -0.1, ramp(t, 0.0, 0.35)) + 0.25 * Math.sin(Math.PI * u) : lerp(0.4, 0.15, ff);
      const hA = lerp(pa[2], (sack ? 0.98 : 0.92) * A.s, hit);
      const rA = falling(A, baseA, yawA, ff, leanA, hA);
      // Lead with the hips when falling back (sit down).
      if (backward) rA.pos[2] -= 0.1 * Math.sin(Math.PI * u);
      A.trunk(T, rA.pos, rA.hip, rA.chest);

      // ---- tackler reference
      const yawB = lerpA(yawB0, lerpA(yawHit, yawD - flank * 0.25, ff), ramp(t, -0.05, 0.2));
      const leanB = lerp(0.45, sack ? 0.6 : 0.8, hit) * (1 - 0.8 * ff);
      const fB = Math.min(1, ff * 1.05);
      const rB = falling(B, baseB, yawB, fB, leanB, lerp(pb[2], 0.86 * B.s, hit));
      rB.pos[2] += 0.12 * ff;
      if (backward) { rB.chest = qm(qa(Ls, 0.5 * Math.sin(Math.PI * u) * 0.6), rB.chest); }
      const bHip = slerp(rB.hip, bodyFrame(norm(madd(upOf(rB.hip), D, 0.1 * ff)), leftOf(rB.hip)), 0.5);
      const bChest = qm(qa(upOf(rB.chest), flank * 0.35 * ff), rB.chest);
      B.trunk(T, madd(rB.pos, D, -0.12 * ff), qm(qa(upOf(bHip), flank * 0.3 * ff), bHip), bChest);

      for (let k = 0; k < 2; k++) {
        const M = men[k], s = st[k], r = k ? rB : rA;
        const hipL = leftOf(r.hip), hipU = upOf(r.hip), hipF = fwdOf(r.hip);
        // Legs: drive on the ground early, then trail.
        const released = k ? ramp(t, tClose + 0.1, tClose + 0.4) : ramp(t, tClose + 0.02, tClose + 0.3);
        const vel = mul(D, (travel * 0.6 / tau) * Math.exp(-t / tau));
        s.gait.update(DT, (i) => { const sg = i ? -1 : 1, hp = get(T, M.o + HL + i); return [hp[0] + hipL[0] * sg * 0.1 - (k ? D[0] * 0.25 : 0), hp[1] + hipL[1] * sg * 0.1 - (k ? D[1] * 0.25 : 0)]; }, vel, { yaw: [k ? yawB : yawA, k ? yawB : yawA], pitch: [0.4, 0.4], reach: 0.2, dur: 0.14, lift: 0.12 });
        for (let i = 0; i < 2; i++) {
          const sg = i ? -1 : 1, hp = get(T, M.o + HL + i), F = s.gait.feet[i];
          const bend = k ? (sg === flank ? 0.3 : 0.12) : backward ? (i ? 0.32 : 0.15) : (i ? 0.12 : 0.25);
          const L = M.th + M.sh;
          const free = madd(madd(madd(hp, hipU, -L * (0.93 - bend * 0.6)), hipF, L * bend * 0.7), hipL, sg * (0.12 + s.lift[i] * 0.2) * L);
          if (free[2] < 0.12) free[2] = 0.12;
          const at = mix(F.at, free, released);
          M.leg(T, i, at, norm(madd(hipF, hipL, sg * 0.35)), 0.01);
          M.muscle(KL + i, tone * lerp(16, 7, down)); M.muscle(AL + i, tone * lerp(16, 6, down));
          const gnd = guide * (1 - released);
          M.drive(AL + i, 18 * gnd, 18 * gnd, 300, gnd > 0.1 ? gnd : 0);
          if (!guide && released < 0.5) W.fric[M.o + AL + i] = 2;
          M.feet[i].flat = 1 - released; M.feet[i].yaw = F.yaw; M.feet[i].pitch = 0.4;
        }
        // Trunk guidance fades as the body meets the turf.
        const g = guide * lerp(1, 0.35, down);
        for (const i of TRUNK) M.drive(i, (i < 4 ? 13 : 11) * g, lerp(16, 6, ff) * g, 90, guide * (1 - ramp(u, 0.3, 0.9)));
        for (const i of UPPER) M.muscle(i, tone * 18 + (mode === "limp" ? 0 : 0));
        M.muscle(HEAD, (tone || 0.3) * 16);
        for (let i = 0; i < NP; i++) W.damp[M.o + i] = lerp(i >= EL ? 1.5 : 3, 10, down);
      }
      if (!guide && t > 0.05) {
        // Without guidance the only brake is leg drag and ground friction.
      }
      // Heads.
      A.relHead = slerp(A.relHead, qa([1, 0, 0], backward ? 0.45 * (1 - down * 0.6) : -0.3), 0.1);
      B.relHead = slerp(B.relHead, qa([1, 0, 0], -0.35 + 0.3 * down), 0.1);
      // ---- carrier arms
      {
        const ch = A.chest, cl = leftOf(ch), cu = upOf(ch), cf = fwdOf(ch), tch = get(T, A.o + CH);
        const tq = rA.chest;
        for (let i = 0; i < 2; i++) {
          const sg = i ? -1 : 1, keepBall = i === 1 || (twoHands && t < 0.35);
          let at, pole;
          if (keepBall) { at = add(tch, qrot(tq, hold[i].w)); pole = sub(add(tch, qrot(tq, hold[i].e)), mix(get(T, A.o + SL + i), at, 0.5)); }
          else {
            const sh = get(T, A.o + SL + i);
            const tl = leftOf(tq), tu = upOf(tq), tf = fwdOf(tq);
            const grab = madd(B.at(SL + 1 - i), fwdOf(B.chest), 0.1);
            const reachW = backward ? ramp(t, 0, 0.2) * (1 - ramp(u, 0.5, 1)) * 0.8 : 0;
            const brace = backward ? madd(madd(madd(sh, tu, -0.3), tl, 0.4 * sg), tf, -0.05) : madd(madd(madd(sh, tf, 0.4), tl, 0.25 * sg), tu, lerp(0, 0.3, ff));
            at = mix(brace, grab, reachW); if (at[2] < 0.1) at[2] = 0.1;
            pole = madd(mul(tu, -1), tl, 0.6);
          }
          void cl; void cu; void cf;
          A.arm(T, i, at, norm(pole));
          M2(A, i, tone * (keepBall ? 30 : lerp(14, 6, down)));
          if (keepBall) { A.drive(WL + i, 0); A.hands[i].q = qm(ch, hold[i].q); A.hands[i].mix = 1; A.hands[i].fixed = true; A.pose.curl[i] = lerp(0.35, 0.5, 1 - S.n); }
          else { A.hands[i].mix *= 0.85; A.pose.curl[i] = 0.3; }
        }
      }
      // ---- tackler wrap
      {
        const anchor = mix(A.at(PEL), A.at(CH), 0.8);
        const upA = norm(sub(A.at(CH), A.at(PEL)));
        const toB = norm(flatOrPerp(sub(B.at(CH), anchor), upA, mul(d, -1)));
        const lat = norm(cross(upA, mul(toB, -1))); // tackler's left around the carrier
        const rad = (A.g.half * 1.0) * A.s;
        const w = ramp(t, 0, tClose + 0.12);
        const bq = bChest, bl = leftOf(bq), bu = upOf(bq), bf = fwdOf(bq);
        for (let i = 0; i < 2; i++) {
          const sg = i ? -1 : 1;
          // Sweep around the side then close behind.
          const th = lerp(0.2, 1.9, ramp(t, 0.05, tClose + 0.3));
          const R0 = rad + 0.1 + 0.05 * (1 - ramp(t, 0.15, 0.35));
          let off = add(mul(lat, sg * Math.cos(th - 1.2) * R0), mul(toB, -Math.sin(th - 1.2) * R0));
          off = madd(off, upA, (sack ? 0.08 : 0.0) + (i ? 0.04 : -0.03));
          let at = add(anchor, off);
          if (at[2] < 0.1) at = [at[0], at[1], 0.1];
          grips[i].off = sub(at, anchor); grips[i].om = 35 * w * lerp(1, 0.6, down);
          const tgt = add(at, mul(sub(get(T, A.o + CH), A.at(CH)), 0.5));
          const sh = get(T, B.o + SL + i);
          B.arm(T, i, mix(madd(madd(sh, bf, 0.45), bl, 0.2 * sg), tgt, w), norm(madd(madd(mul(bl, sg), bu, -0.4), bf, -0.3)));
          M2(B, i, (tone || 0.5) * 14);
          B.muscle(EL + i, (tone || 0.5) * 16);
          B.hands[i].f = norm(sub(madd(anchor, toB, -0.3), B.at(WL + i))); B.hands[i].n = norm(sub(anchor, B.at(WL + i))); B.hands[i].mix = 0.7 * w;
          B.pose.curl[i] = 0.6; B.pose.grip[i] = at;
        }
        tether.off = mul(toB, depth + 0.02);
        tether.om = (guide ? 5 : 9) * ramp(t, tClose, tClose + 0.15) * (1 - 0.5 * down);
      }
      // Brake: legs digging in absorb momentum while both are upright.
      if (!guide) {
        const br = t < 0.6 ? lerp(5, 2, ff) : 0;
        if (mode !== "limp") for (const M of men) for (const i of TRUNK) { const v = M.vel(i); M.push(i, [-v[0] * br, -v[1] * br, 0]); }
      }
      settle = t;
      void settle; void done; void lookFrame;
      advance(S);
    },
  };
}
function M2(M, i, om) { M.muscle(EL + i, om); M.muscle(WL + i, om); }
function flatOrPerp(v, n, fb) { return sub(v, mul(n, dot(v, n))).some((x) => Math.abs(x) > 0.02) ? sub(v, mul(n, dot(v, n))) : fb; }
