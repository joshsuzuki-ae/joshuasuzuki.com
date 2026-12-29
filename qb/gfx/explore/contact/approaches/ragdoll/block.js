// Engaged block. Each man's legs hold him over his simulation spot while
// the trunks collide and shove; hands are tied to the other man's chest.
import { tipped, leftOf, upOf, fwdOf } from "../../rig.js";
import { lookFrame } from "../../poser.js";
import { add, sub, mul, madd, dot, norm, reject, mix, dir, clamp, lerp, ramp, wrap, lerpA, spring, smoother } from "../../math.js";
import { PEL, CH, SL, SR, HEAD, EL, WL, KL, AL, NP, TRUNK, UPPER } from "./solver.js";
import { get, put } from "./man.js";
import { createPair, advance, DT } from "./pair.js";
import { createGait } from "./gait.js";

// Trunk capsule ends of a man's output pose
const shell = (O) => O.caps.slice(0, 5).map((C) => {
  const a = O.pose.at(C.src.bone, C.src.a), ab = sub(O.pose.at(C.src.bone, C.src.b), a);
  return { a, ab, L: dot(ab, ab) || 1, r: C.r };
});
// First point along `n` from `p` that is outside the shell.
function surface(sh, p, n) {
  let r = 0;
  for (let it = 0; it < 10; it++) {
    const x = p[0] + n[0] * r, y = p[1] + n[1] * r, z = p[2] + n[2] * r;
    let d = 0;
    for (let i = 0; i < sh.length; i++) {
      const { a, ab, L, r: R } = sh[i], qx = x - a[0], qy = y - a[1], qz = z - a[2];
      const u = clamp((qx * ab[0] + qy * ab[1] + qz * ab[2]) / L, 0, 1);
      const vx = qx - ab[0] * u, vy = qy - ab[1] * u, vz = qz - ab[2] * u;
      d = Math.max(d, R - Math.sqrt(vx * vx + vy * vy + vz * vz));
    }
    if (d <= 0.003) break;
    r += d;
  }
  return madd(p, n, r);
}

export function blockContact(spec, mode) {
  const S = createPair(spec), { W, men, T, R } = S, [A, B] = men;
  const sup = mode === "active" ? 1 : 0, tone = mode === "limp" ? 0 : 1;
  W.margin = 0;
  const g0x = spec.b.x - spec.a.x, g0y = spec.b.y - spec.a.y;
  let axis = Math.hypot(g0x, g0y) > 1e-3 ? Math.atan2(g0y, g0x) : spec.a.yaw;
  const side = R() < 0.5 ? 1 : -1; // which way the heads pass
  // Pelvis spacing that leaves room for the arms between the chests.
  const want = A.g.chestFront * A.s + B.g.chestFront * B.s + 0.33 * (A.s + B.s);

  const st = men.map((M, k) => {
    const o = men[1 - k];
    const grips = [0, 1].map((i) => ({ a: M.o + WL + i, b: o.o + SL, c: o.o + SR, t: 0.5, off: [0, 0, 0], om: 0, max: 900, react: 0.6 }));
    W.grips.push(...grips);
    for (let i = 0; i < NP; i++) W.damp[M.o + i] = i < HEAD ? 4 : 3;
    return {
      M, o, grips, gait: createGait(M, S.enter[k]), yaw: M.yaw, stag: R() < 0.5 ? 1 : -1, turn: 0,
      spot: [0, 1].map(() => ({ u: 0, v: 0, tu: 0, tv: 0, next: 0.35 + R() * 0.5, t0: -9, ph: R() * 6.3, hz: 6 + R() * 4 })),
      lean: { x: 0.45, v: 0 }, twist: { x: 0, v: 0 }, ph: R() * 6.3, fore: M.radius("farm_l"),
    };
  });
  // Struggle: bursts of effort from either man.
  let next = 0.25, eff = { k: 1, t0: -9, pow: 0, lat: 0, up: 0, dur: 0.4 };
  const push = { x: 0, v: 0 }, win = { x: 0, v: 0 };
  let left = -1, shedSide = 1, out = null;

  return {
    poses: S.poses, blendIn: 0, holdOut: 0.1, blendOut: 0.26,
    step(ia, ib, outcome) {
      const t = S.t, inp = [ia, ib];
      if (outcome && !out) {
        out = outcome; left = 0;
        const l = dir(axis + Math.PI / 2);
        shedSide = dot([ib.x - ia.x + ib.vx * 0.2, ib.y - ia.y + ib.vy * 0.2, 0], l) >= 0 ? 1 : -1;
        // Turn the way the simulation is about to face, so the hand-over never flips.
        const to = wrap(ia.yaw - axis);
        st[0].turn = (Math.abs(to) > 0.4 ? Math.sign(to) : shedSide) * 0.55;
      }
      if (left >= 0) left += DT;
      const live = left < 0, shed = out === "shed";
      const dx = ib.x - ia.x, dy = ib.y - ia.y;
      if (live && Math.hypot(dx, dy) > 0.2) axis += clamp(wrap(Math.atan2(dy, dx) - axis) * 0.2, -0.08, 0.08);
      const f = dir(axis), l = dir(axis + Math.PI / 2);
      const mx = (ia.x + ib.x) / 2, my = (ia.y + ib.y) / 2;
      spring(win, clamp(((ia.vx + ib.vx) * f[0] + (ia.vy + ib.vy) * f[1]) / 3, -1, 1), 5, DT);
      W.sepX = -f[0]; W.sepY = -f[1];
      W.maxPush = lerp(0.004, 0.015, ramp(t, 0, 0.4));

      if (live && t > next) {
        eff = { k: R() < 0.5 + win.x * 0.3 ? 0 : 1, t0: t, pow: 0.6 + R() * 0.6, lat: (R() < 0.5 ? -1 : 1) * (0.5 + R() * 0.5), up: R() - 0.3, dur: 0.35 + R() * 0.35 };
        if (R() < 0.35) st[eff.k].stag *= -1; // swap the lead foot
        next = t + eff.dur + R() * 0.2;
      }
      const eu = (t - eff.t0) / eff.dur, e = eu > 0 && eu < 1 ? Math.sin(Math.PI * Math.pow(eu, 0.6)) * eff.pow : 0;
      spring(push, e * (eff.k ? -1 : 1) * 0.1, 12, DT);
      const on = ramp(t, 0, 0.3), off = live ? 0 : ramp(left, 0, 0.3), g = live ? 0 : ramp(left, 0, 0.38);

      for (let k = 0; k < 2; k++) {
        const s = st[k], M = s.M, m = inp[k], fwd = k ? mul(f, -1) : f, lft = k ? mul(l, -1) : l, base = axis + (k ? Math.PI : 0);
        const adv = k ? -win.x : win.x; // > 0 when gaining ground
        const mine = eff.k === k ? e : -e * 0.7;
        const lat = 0.07 * side;
        const sway = 0.08 * Math.sin(t * 5.2 + st[0].ph);
        let px = mx - (fwd[0] * want) / 2 + f[0] * push.x + lft[0] * lat + l[0] * sway, py = my - (fwd[1] * want) / 2 + f[1] * push.x + lft[1] * lat + l[1] * sway;
        let yawGoal = base;
        if (!live) {
          // Never chase the spot through the other man; the hand-over covers that.
          const room = Math.max(0, want * 0.9 - (dx * f[0] + dy * f[1])) * 0.5;
          px = lerp(px, m.x - fwd[0] * room, g); py = lerp(py, m.y - fwd[1] * room, g);
          if (shed) {
            const by = shedSide * (k ? 0.25 : -0.25) * g;
            px += l[0] * by; py += l[1] * by;
            yawGoal = k ? lerpA(base, m.yaw, g) : base + s.turn * g;
          } else yawGoal = lerpA(base, m.yaw, g * 0.5);
        }
        s.yaw += clamp(wrap(yawGoal - s.yaw) * 0.25, -0.14, 0.14);
        const bulk = M.build === "lineman";
        let lean = 0.4 + 0.14 * adv + 0.14 * mine + 0.06 * Math.sin(t * 6 + s.ph) + 0.04 * Math.sin(t * 9.7 + s.ph) + (bulk ? 0 : 0.08);
        let h = (0.84 - 0.04 * Math.max(0, adv) + 0.03 * (eff.k === k ? e * eff.up : 0) + 0.012 * Math.sin(t * 9 + s.ph)) * M.s;
        let twist = -side * 0.15 + (eff.k === k ? 0.38 : -0.32) * e * eff.lat + 0.12 * Math.sin(t * 4.3 + s.ph) + 0.06 * Math.sin(t * 7.1 + 2 * s.ph);
        if (shed) { lean = lerp(lean, k ? 0.55 : 0.6, off); twist *= 1 - off; }
        else if (!live) { lean = lerp(lean, 0.35, off); twist *= 1 - off; h = lerp(h, 0.92 * M.s, off); }
        spring(s.lean, lean, 14, DT); spring(s.twist, twist, 12, DT);
        const L = s.lean.x, tw = s.twist.x;
        const hip = tipped(s.yaw, L * 0.5, 0, tw * 0.3), chest = tipped(s.yaw, L, -tw * 0.3, tw);
        M.trunk(T, [px, py, h], hip, chest);
        M.yaw = s.yaw;
        M.relHead = [0, 0, 0, 1];
        M.headLook = lookFrame(M.chest, dir(s.yaw - side * 0.2 * (1 - off), -0.2), 0.9); M.headMix = on;
        put(T, M.o + HEAD, madd(madd(get(T, M.o + HEAD), leftOf(chest), side * 0.08 * M.s * (1 - off)), fwd, -0.06 * M.s * (1 - off)));

        // Motors: the legs' hold over the spot.
        for (const i of TRUNK) M.drive(i, lerp(10, i < 4 ? 22 : 15, on) * sup, 24 * sup, 160, sup);
        if (tone) { for (const i of UPPER) M.muscle(i, 25); M.muscle(HEAD, 25); }
        // The shoving man drives his shoulders in; the other is shoved back.
        const shove = add(madd(mul(fwd, mine * 20), lft, e * eff.lat * 14), [0, 0, mine * eff.up * 8]);
        M.push(SL, shove); M.push(SR, shove);
        if (t < 0.15 && live) { const hit = mul(fwd, 10 * (1 - t / 0.15)); M.push(SL, hit); M.push(SR, hit); }

        // Feet.
        const bf = dir(s.yaw), bl = dir(s.yaw + Math.PI / 2);
        const cur = M.at(PEL), spd = Math.hypot(m.vx, m.vy);
        const cx = lerp(cur[0], px, 0.6), cy = lerp(cur[1], py, 0.6);
        const back = (0.04 + 0.2 * Math.max(0, adv)) * (1 - off), wide = (bulk ? 0.25 : 0.22) * M.s;
        s.gait.update(DT, (i) => {
          const sg = i ? -1 : 1, u = 0.1 - back + sg * s.stag * 0.17 * (1 - 0.5 * off);
          return [cx + bf[0] * u + bl[0] * wide * sg, cy + bf[1] * u + bl[1] * wide * sg];
        }, [m.vx, m.vy], { yaw: [s.yaw + 0.18, s.yaw - 0.18], pitch: [0, 1].map((i) => ((i ? -1 : 1) * s.stag < 0 ? 0.45 : 0.2) + 0.25 * Math.max(0, adv)), reach: 0.12, lift: 0.1 + Math.min(0.06, spd * 0.02), urgent: 0.5 });
        for (let i = 0; i < 2; i++) {
          const F = s.gait.feet[i], sg = i ? -1 : 1, j = M.o + AL + i, foot = M.feet[i];
          M.leg(T, i, F.at, norm(madd(bf, bl, 0.35 * sg)), 0.004);
          foot.yaw = F.yaw; foot.pitch = F.pitch + (F.planted ? 0 : 0.25 * Math.sin(Math.PI * F.phase)); foot.flat = sup;
          if (!sup) { W.fric[j] = 1.2; M.muscle(KL + i, 30 * tone); M.muscle(AL + i, 30 * tone); continue; }
          W.gr[j] = 0.1 * M.s;
          const pin = F.planted && t > 0.25;
          // Ease the ankle onto its spot before pinning it.
          W.w[j] = pin && Math.hypot(W.x[j * 3] - F.at[0], W.x[j * 3 + 1] - F.at[1], W.x[j * 3 + 2] - F.at[2]) < 0.06 ? 0 : W.w0[j];
          if (W.w[j] === 0) put(T, j, F.at);
          M.drive(AL + i, 45, 45);
          M.drive(KL + i, 12, 12);
          M.muscle(KL + i, 20);
          M.pose.planted[i] = pin;
        }
      }

      // Hands on the other man: the blocker inside on the chest, the
      // defender outside on the shoulder pads.
      for (let k = 0; k < 2; k++) {
        const s = st[k], M = s.M, O = s.o, oC = O.at(CH), sh = shell(O), inside = k === 0;
        const of = fwdOf(O.chest), ou = upOf(O.chest), ol = leftOf(O.chest);
        const ml = leftOf(M.chest), mu = upOf(M.chest), mf = fwdOf(M.chest);
        const mid = mix(O.at(SL), O.at(SR), 0.5), lag = sub(get(T, O.o + CH), oC);
        const hold = shed && inside ? 0.06 : 0;
        const w = ramp(t, 0, 0.2) * (live ? 1 : 1 - ramp(left, hold, hold + 0.18)) * tone;
        for (let i = 0; i < 2; i++) {
          const sg = i ? -1 : 1, sp = s.spot[i];
          if (live && t > sp.next) { sp.t0 = t; sp.tu = (sp.u > 0 ? -1 : 1) * (0.02 + R() * 0.05); sp.tv = (sp.v > 0 ? -1 : 1) * (0.02 + R() * 0.06); sp.next = t + 0.35 + R() * 0.5; }
          const ru = (t - sp.t0) / 0.2, lift = ru > 0 && ru < 1 ? Math.sin(Math.PI * ru) : 0;
          if (lift > 0) { sp.u += (sp.tu - sp.u) * 0.25; sp.v += (sp.tv - sp.v) * 0.25; }
          // Jostling while gripped.
          const ju = 0.035 * Math.sin(t * sp.hz + sp.ph), jv = 0.04 * Math.sin(t * sp.hz * 0.77 + 2 * sp.ph);
          // The left hand meets the other man's right side.
          const from = madd(madd(oC, ou, (inside ? 0.18 : 0.27) * O.s + sp.v + jv), ol, -sg * ((inside ? 0.13 : 0.27) * O.s + sp.u * (inside ? 0.7 : 0.8) + ju));
          const nrm = norm(madd(madd(of, ol, -sg * (inside ? 0.15 : 0.7)), ou, inside ? 0.25 : 0.45));
          const fing = norm(reject(madd(madd(ou, ol, sg * (inside ? 0.3 : 0.2)), of, inside ? -0.2 : -0.6), nrm));
          const palm = madd(surface(sh, from, nrm), nrm, 0.01 + 0.035 * lift);
          const wrist = madd(madd(palm, fing, -0.08 * M.s), nrm, s.fore * 0.5);
          const grip = s.grips[i];
          grip.off = sub(wrist, mid); grip.om = 60 * w;
          // Elbow target, and where the arm goes once it lets go.
          const shd = get(T, M.o + SL + i);
          const rest = shed && k
            ? madd(madd(madd(shd, mu, -0.42 * M.s), mf, (i ? -0.1 : 0.25) * M.s), ml, sg * 0.1)
            : madd(madd(madd(shd, mu, -0.36 * M.s), mf, 0.28 * M.s), ml, sg * 0.06);
          const pole = norm(add(madd(mul(mu, -1), ml, sg * (inside ? 0.3 : 0.75)), mul(mf, -0.3)));
          M.arm(T, i, mix(rest, madd(wrist, lag, 0.5), smoother(w)), pole);
          M.muscle(EL + i, 22 * tone); M.muscle(WL + i, 25 * (1 - w) * tone);
          M.hands[i].f = fing; M.hands[i].n = mul(nrm, -1); M.hands[i].mix = w;
          M.pose.curl[i] = lerp(0.5, inside ? 0.35 : 0.5, w); M.pose.grip[i] = w > 0.5 ? palm : null;
        }
      }
      advance(S);
    },
  };
}
