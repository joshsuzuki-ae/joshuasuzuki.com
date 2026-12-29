// Tackle and sack. Both bodies carry their momentum into the collision,
// the tackler's arms lock around the carrier and the pair falls. Soft
// motors on the trunks steer the fall; gravity and contact finish it.
import { tipped, leftOf, upOf, fwdOf, SIDES, B as BONE } from "../../rig.js";
import { add, sub, mul, madd, dot, cross, len, norm, reject, mix, dir, flat, clamp, lerp, ramp, wrap, sat, qm, qi, qa, qrot, slerp, yawOf } from "../../math.js";
import { PEL, HL, CH, SL, HEAD, EL, WL, KL, AL, NP, N, TRUNK, UPPER } from "./solver.js";
import { get, entryPose } from "./man.js";
import { createPair, advance } from "./pair.js";

const UP = [0, 0, 1];
function perp(v, n, fb) {
  for (const c of [v, fb, cross(n, Math.abs(n[2]) < 0.9 ? UP : [1, 0, 0])]) { const r = reject(c, n); if (len(r) > 0.03) return norm(r); }
  return [1, 0, 0];
}
const nod = (turn, pitch) => qm(qa([0, 1, 0], turn), qa([1, 0, 0], pitch));

export function tackleContact(spec, mode) {
  const S = createPair(spec), { W, men, T, R } = S, [A, B] = men, [ia, ib] = [spec.a, spec.b];
  const sack = spec.kind === "sack", guide = mode === "active" ? 1 : 0, tone = mode === "limp" ? 0 : 1;
  const pa = A.at(PEL), pb = B.at(PEL), va = [ia.vx || 0, ia.vy || 0, 0], vb = [ib.vx || 0, ib.vy || 0, 0];
  const gap = len(flat(sub(pa, pb))), d = norm(flat(sub(pa, pb)), dir(ib.yaw));
  const vC = mul(add(mul(va, A.mass), mul(vb, B.mass)), 1 / (A.mass + B.mass));
  const close = clamp(dot(sub(vb, va), d), 1, 10);

  // The pair goes down along the hit, bent by the momentum they share.
  const yawHit = yawOf(d), want = add(mul(d, 4 + 0.5 * close), mul(vC, 0.6));
  const swing = clamp(wrap(yawOf(want) - yawHit), -0.9, 0.9), yawD = yawHit + swing, D = dir(yawD), L = cross(UP, D);
  const rel = wrap(ia.yaw - yawD), ar = Math.abs(rel);
  // The tackler ends on the flank he came from.
  const flank = Math.abs(swing) > 0.12 ? -Math.sign(swing) : ar > 0.15 && ar < 3 ? -Math.sign(rel) : R() < 0.5 ? 1 : -1;
  // Land on the back or the front, never balanced on one shoulder.
  const back = ar > 1.5, relEnd = Math.sign(rel || 1) * (back ? Math.max(ar, Math.PI - 0.45) : Math.min(ar, 0.5));
  const fit = A.g.front * A.s + B.g.front * B.s + 0.06;

  const travel = clamp(0.32 + 0.075 * Math.max(0, dot(vC, D)) + 0.03 * close, 0.4, 0.95), tau = 0.3;
  const mid0 = flat(mix(pa, pb, 0.5));
  const tHit = clamp((gap - fit) / Math.max(3.5, close), 0.03, 0.13);
  const t0 = tHit + 0.03, dur = 0.82 - 0.027 * close, land = t0 + dur;
  const excess = [va, vb].map((v) => madd(v, D, -travel / tau));

  // The carrier's arms as they were, in chest space. The right keeps the ball.
  const near = (P) => len(sub(P.p[BONE.hand_r], P.p[4])) < 0.55 * A.s;
  const E = near(S.enter[0]) ? S.enter[0] : entryPose({ ...spec, a: { ...ia, vx: 3, vy: 0 } }, 0, true);
  const ic = qi(E.q[4]), loc = (i) => qrot(ic, sub(E.p[i], E.p[4]));
  const held = SIDES.map((s) => ({ w: loc(s.hand), e: loc(s.arm.b), q: qm(ic, E.q[s.hand]) }));
  const twoHanded = len(sub(held[0].w, held[1].w)) < 0.4;
  const tuck = mul(sub([-0.15 * A.s, 0.14 * A.s, (A.g.chestFront + 0.08) * A.s], loc(BONE.socket_ball)), 0.6);

  const grips = [0, 1].map((i) => ({ a: B.o + WL + i, b: PEL, c: CH, t: 0.85, off: [0, 0, 0], om: 0, max: 300, react: 0.4 }));
  const tether = { a: B.o + CH, b: PEL, c: CH, t: 0.6, off: [0, 0, 0], om: 0, max: 40, react: 1 };
  W.grips.push(...grips, tether);
  const feet0 = men.map((M) => [M.at(AL), M.at(AL + 1)]), jit = men.map(() => [R(), R(), R()]);
  S.turf = true;
  W.margin = 0.005; W.sepX = d[0]; W.sepY = d[1];
  let around = mul(d, -1);
  const q0c = B.chest, q0h = B.hip;
  for (const M of men) { W.fric.fill(0.3, M.o + KL, M.o + AL + 2); W.fric.fill(0.4, M.o + EL, M.o + WL + 2); }
  const roll = (q, a) => qm(q, qa([0, 1, 0], -flank * a));

  return {
    poses: S.poses, blendIn: 0,
    step() {
      const t = S.t, warm = ramp(t, 0, 0.12), u = sat((t - t0) / dur);
      const f = 0.3 * u * u * (3 - 2 * u) + 0.7 * Math.pow(u, 1.5); // gains speed like a toppling body
      const hit = ramp(t, 0, tHit + 0.1), down = ramp(t, land - 0.1, land + 0.35), slack = ramp(t, land - 0.05, land + 0.3);
      const bow = Math.sin(Math.PI * u), calm = guide ? ramp(t, land, land + 0.45) : 0;
      W.maxPush = lerp(0.006, 0.016, ramp(t, 0, 0.2));
      W.air = lerp(0.1, 3, ramp(t, land + 0.2, land + 0.8));
      const C = madd(mid0, D, travel * (1 - Math.exp(-t / tau)));
      const ex = excess.map((v) => mul(v, 0.05 * (1 - Math.exp(-t / 0.1))));
      const sep = lerp(gap, fit, hit), apart = norm(mix(d, D, 0.7 * ramp(t, 0, 0.4)));
      const leanIn = (sack ? 0.6 : 0.72) * hit;

      const blow = sat((t - tHit * 0.5) / 0.15);
      if (blow > 0 && blow < 1) {
        const k = Math.sin(Math.PI * blow) * (guide ? 0.7 : 1.4);
        for (const i of UPPER) A.push(i, mul(D, (25 + 3 * close) * k));
        for (const i of TRUNK) B.push(i, mul(d, 14 * k));
        if (!guide) for (const i of UPPER) B.push(i, mul(D, 20 * k));
      }

      // Carrier.
      const yawA = yawD + lerp(rel, relEnd, ramp(u, 0.05, 0.95));
      const leanA = !back ? lerp(0.42, 0.1, f) : (sack ? 0.25 + 0.3 * bow : lerp(0.5, 0.2, u)) * (1 - 0.8 * ramp(u, 0.55, 1));
      const tipA = 1.52 * f;
      const chestA = qm(qa(L, tipA), tipped(yawA, leanA)), hipA = qm(qa(L, tipA), tipped(yawA, leanA * (back ? 0.3 : 0.6)));
      const zA = lerp(lerp(pa[2], (sack ? 0.97 : 0.9) * A.s, hit), A.radius("hips") + 0.03, Math.pow(f, 0.9)) - (back ? 0.08 : 0.06) * bow;
      const baseA = add(madd(madd(C, apart, sep / 2 + 0.32 * A.s * Math.sin(tipA)), L, -flank * 0.2 * f), ex[0]);
      const goalA = A.trunk(T, [baseA[0], baseA[1], zA], hipA, chestA);

      // Tackler: his chest is placed against the carrier's chest.
      const slide = ramp(u, 0.2, 1);
      const tipB = clamp(leanIn + 0.12 * bow + tipA * (1 - leanIn / 1.52), 0, 1.55);
      const yawB = yawHit + swing * 0.8 - flank * (0.12 + 0.25 * slide);
      let chestB = qm(qa(cross(UP, dir(yawB)), tipB), tipped(yawB, 0)), hipB = qm(qa(cross(UP, dir(yawB)), tipB * lerp(0.7, 1, f)), tipped(yawB, 0));
      chestB = roll(chestB, 0.2 + 0.4 * slide); hipB = roll(hipB, 0.5 * slide);
      const turn = ramp(t, 0, 0.2);
      chestB = slerp(q0c, chestB, Math.max(turn, 0.15)); hipB = slerp(q0h, hipB, Math.max(turn, 0.15));
      const posB = madd(madd(mix(goalA, A.at(CH), 0.35 * guide), apart, -fit - 0.06), upOf(hipB), -B.spine);
      posB[0] += L[0] * flank * 0.12; posB[1] += L[1] * flank * 0.12;
      posB[2] = Math.max(posB[2] - 0.03, lerp(0.8 * B.s, 0.3, f));
      // Coming to rest alongside and partly over the carrier.
      const lieB = madd(madd(baseA, L, flank * (0.36 + (B.build === "lineman" ? 0.08 : 0))), D, -0.18);
      lieB[2] = B.radius("hips") + 0.1;
      const start = add(add(pb, sub(C, mid0)), ex[1]); start[2] = lerp(pb[2], posB[2], hit);
      B.trunk(T, mix(mix(start, posB, lerp(0.3, 1, hit)), lieB, slide), hipB, chestB);

      men.forEach((M, k) => {
        const hq = k ? hipB : hipA, hl = leftOf(hq), hu = upOf(hq), hf = fwdOf(hq), span = M.th + M.sh, p0 = k ? pb : pa;
        const off = k ? ramp(t, tHit + 0.08, tHit + 0.4) : ramp(t, tHit, tHit + 0.25);
        const steer = guide * lerp(0.35, 1, warm) * lerp(1, 0.4, down);
        for (let i = 0; i < 2; i++) {
          const sg = i ? -1 : 1, hp = get(T, M.o + HL + i), j = jit[k][i], lead = i === (jit[k][2] < 0.5 ? 0 : 1), outer = sg === flank;
          // Feet working, then legs trailing with one knee bent.
          const stand = k ? madd(madd(hp, D, lead ? -0.5 : -0.1), L, sg * 0.08) : madd(madd(hp, D, lead ? -0.2 : 0.05), hl, sg * 0.1);
          stand[2] = lead ? 0.16 : k ? 0.28 : 0.15;
          const kept = [feet0[k][i][0] + (hp[0] - p0[0]) * 0.5, feet0[k][i][1] + (hp[1] - p0[1]) * 0.5, 0.14];
          const foot = mix(feet0[k][i], mix(kept, stand, 0.65), ramp(t, 0, 0.2));
          const supine = back && !k, bent = k ? outer : lead;
          const bend = lerp(bent ? 0.3 : 0.15, bent ? (supine ? 0.3 : 0.12) : 0.04, slack) + 0.06 * j;
          const wide = 0.08 + 0.1 * j + (k && outer ? 0.12 : 0);
          const air = madd(madd(madd(hp, hu, -span * (0.97 - 0.6 * bend)), hf, span * bend * (supine ? 0.8 : 0.5 * (1 - slack))), hl, sg * wide * span);
          air[2] = lerp(Math.max(air[2], 0.14), 0.1, slack);
          const pole = supine ? madd(hf, hl, sg * 0.3) : madd(hf, hl, sg * lerp(0.3, bent ? 1.6 : 0.5, slack));
          M.leg(T, i, mix(foot, air, off), norm(pole), 0.01);
          W.mus[M.o + KL + i] = W.mus[M.o + AL + i] = tone * lerp(k ? 14 : 12, 3, slack) * lerp(0.4, 1, warm);
          if (calm > 0 && !supine) {
            // Legs trail out behind the hips.
            const rp = M.at(HL + i), ra = M.at(AL + i), along = norm(flat(sub(M.at(PEL), M.at(CH))));
            const wish = madd(madd(rp, along, span * (bent ? 0.75 : 0.95)), flat(leftOf(M.hip)), sg * 0.2);
            const pull = [(wish[0] - ra[0]) * 25 * calm, (wish[1] - ra[1]) * 25 * calm, 0];
            M.push(AL + i, pull); M.push(KL + i, mul(pull, 0.6));
          }
          const g = guide * (1 - off) * warm;
          M.drive(AL + i, (k ? 14 : 10) * g, 14 * g, 200, g);
          Object.assign(M.feet[i], { flat: (1 - off) * ramp(t, 0, 0.25), yaw: k ? yawB : yawA, pitch: 0.5 });
        }
        // Steering; vertical support gives way to gravity partway down.
        for (const i of TRUNK) M.drive(i, (i < 4 ? 13 : 12) * steer, lerp(15, 8, ramp(u, 0.5, 0.9)) * steer, 120, guide * (1 - ramp(u, 0.5, 0.95)));
        for (const i of UPPER) M.muscle(i, tone * lerp(18, 10, down));
        M.muscle(HEAD, tone ? 16 : 4);
        for (let i = 0; i < NP; i++) W.damp[M.o + i] = i >= EL ? lerp(1, 7, down) : lerp(2.5, 8, down);
        // Without steering, braking stands in for feet digging in.
        if (!guide && tone && t < 0.7) for (const i of TRUNK) { const v = M.vel(i); M.push(i, [-4 * v[0], -4 * v[1], 0]); }
      });
      A.relHead = slerp(A.relHead, back ? nod(0, lerp(0.45, 0.1, down)) : nod(-flank * 0.7 * down, -0.35 * (1 - down)), 0.12);
      B.relHead = slerp(B.relHead, nod(flank * 0.45 * hit, lerp(-0.4, -0.15, down)), 0.12);

      // Carrier's arms.
      const tl = leftOf(chestA), tu = upOf(chestA), tf = fwdOf(chestA), c0 = get(T, CH);
      for (let i = 0; i < 2; i++) {
        const H = held[i], hold = i === 1 || twoHanded, sh = get(T, SL + i);
        const holdAt = add(c0, qrot(chestA, madd(H.w, tuck, ramp(t, 0, 0.3))));
        const holdPole = norm(sub(add(c0, qrot(chestA, H.e)), mix(sh, holdAt, 0.5)));
        const free = i ? 0 : twoHanded ? ramp(u, 0.3, 0.75) : ramp(t, 0, 0.25);
        let at = holdAt, pole = holdPole;
        if (free > 0) {
          const reach = back ? madd(B.at(SL + 1), fwdOf(B.chest), 0.12) : madd(madd(sh, tf, 0.45), tl, 0.2);
          const rest = back ? madd(madd(madd(sh, tu, -0.3), tl, 0.38), tf, 0.05) : madd(madd(madd(sh, tf, 0.12), tl, 0.3), tu, 0.3);
          const open = mix(reach, rest, ramp(u, 0.4, 1));
          open[2] = Math.max(open[2], 0.1);
          at = mix(holdAt, open, free); pole = norm(mix(holdPole, norm(madd(mul(tu, -0.8), tl, 0.6)), free), holdPole);
        }
        A.arm(T, i, at, pole);
        const s = lerp(hold ? (tone || 0.8) * 32 : 0, tone * 14, free) * lerp(1, i ? 0.9 : 0.35, slack);
        A.muscle(EL + i, s); A.muscle(WL + i, s);
        Object.assign(A.hands[i], { q: qm(A.chest, H.q), mix: 1 - free, exact: hold });
        A.pose.curl[i] = i ? 0.45 : 0.35;
      }

      // Tackler's wrap around an elliptic section of the carrier's trunk.
      const pivot = mix(A.at(PEL), A.at(CH), 0.85), anchor = madd(pivot, fwdOf(A.hip), 0.04);
      const axis = norm(sub(A.at(CH), A.at(PEL)));
      around = perp(mix(around, perp(sub(mix(B.at(CH), B.at(PEL), 0.3), anchor), axis, around), 0.2), axis, around);
      const across = cross(around, axis), al = leftOf(A.chest), af = fwdOf(A.chest);
      const w = ramp(t, 0, tHit + 0.12), shut = ramp(t, tHit * 0.5, tHit + 0.28), th = lerp(-0.7, 0.7, shut);
      const bl = leftOf(chestB), bu = upOf(chestB), bf = fwdOf(chestB);
      for (let i = 0; i < 2; i++) {
        const sg = i ? -1 : 1, n = madd(mul(across, sg * Math.cos(th)), around, -Math.sin(th));
        const nz = dot(n, af), x = dot(n, al) / (A.g.half * A.s), z = nz / ((nz > 0 ? A.g.front : A.g.back + 0.03) * A.s);
        const at = madd(madd(anchor, n, 1 / Math.sqrt(x * x + z * z + 0.01) + 0.07 + 0.08 * (1 - shut)), axis, (sack ? 0.06 : 0) + i * 0.05);
        at[2] = Math.max(at[2], 0.1);
        // Out of reach, the hand slides to wherever it already holds.
        const toSh = sub(at, B.at(SL + i)), far = ramp(len(toSh), (B.ua + B.fa) * 0.95, (B.ua + B.fa) * 1.5);
        grips[i].off = sub(mix(at, B.at(WL + i), Math.max(far * shut, slack * 0.5)), pivot);
        grips[i].om = 32 * w * lerp(1, sg === flank ? 0.15 : 0.35, slack);
        const sh = get(T, B.o + SL + i);
        B.arm(T, i, mix(madd(madd(sh, bf, 0.4), bl, 0.25 * sg), at, w), norm(madd(madd(mul(bl, sg), bu, -0.5), bf, -0.3)));
        B.muscle(EL + i, (tone || 0.5) * 14 * warm); B.muscle(WL + i, (tone || 0.5) * 10 * warm);
        Object.assign(B.hands[i], { f: madd(mul(across, -sg * Math.sin(th)), around, -Math.cos(th)), n: mul(n, -1), mix: 0.8 * w });
        B.pose.curl[i] = lerp(0.35, 0.6, w); B.pose.grip[i] = w > 0.5 ? at : null;
      }
      tether.off = mul(around, fit);
      tether.om = 6 * ramp(t, tHit, tHit + 0.15) * (1 - slack);
      // On the ground the drive fades and the bodies settle under their weight.
      for (let q = 0; q < N; q++) { W.mus[q] *= 1 - 0.9 * calm; W.om[q] *= 1 - 0.7 * calm; W.omZ[q] *= 1 - 0.7 * calm; }
      S.limit = 1 - 0.7 * calm;
      advance(S);
    },
  };
}
