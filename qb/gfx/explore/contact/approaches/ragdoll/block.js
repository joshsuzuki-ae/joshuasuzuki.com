// Engaged block. Each man's legs hold him over his simulation spot while
// the trunks collide and shove; hands are tied to the other man's chest.
import { tipped, leftOf, upOf, fwdOf, SIDES } from "../../rig.js";
import { lookFrame } from "../../poser.js";
import { add, sub, mul, madd, dot, norm, mix, dir, clamp, lerp, ramp, wrap, lerpA, smooth, spring, smoother } from "../../math.js";
import { PEL, SL, SR, HEAD, EL, WL, KL, AL, NP, TRUNK, UPPER } from "./solver.js";
import { get, put } from "./man.js";
import { createPair, advance, DT } from "./pair.js";
import { createGait } from "./gait.js";

export function blockContact(spec, mode) {
  const S = createPair(spec), { W, men, T, R } = S, [A, B] = men;
  const free = mode === "limp" || mode === "muscles";
  W.margin = 0.0;
  const gap0 = Math.hypot(spec.b.x - spec.a.x, spec.b.y - spec.a.y);
  let axis = gap0 > 1e-3 ? Math.atan2(spec.b.y - spec.a.y, spec.b.x - spec.a.x) : spec.a.yaw;
  const depth = (A.g.chestFront * A.s + B.g.chestFront * B.s);
  const side = R() < 0.5 ? 1 : -1; // which way the heads offset
  // Separation of the pelvises that puts the fronts in contact.
  const want = depth + 0.6 * (A.s + B.s) * 0.5;
  S.T0.set(W.x);

  const st = men.map((M, k) => {
    const o = men[1 - k];
    const grips = [0, 1].map((i) => { const g = { a: M.o + WL + i, b: o.o + SL, c: o.o + SR, t: 0.5, off: [0, 0, 0], om: 0, max: 900, react: 0.6 }; W.grips.push(g); return g; });
    for (let i = 0; i < NP; i++) W.damp[M.o + i] = i < HEAD ? 4 : 3;
    return {
      M, o, grips, gait: createGait(M, S.enter[k]), yaw: M.yaw, stag: (R() < 0.5 ? 1 : -1), spot: [0, 1].map(() => ({ u: 0, v: 0, tu: 0, tv: 0, off: 0, next: 0.6 + R() * 1.2, t0: -9 })),
      lean: { x: 0.6, v: 0 }, twist: { x: 0, v: 0 }, ph: R() * 6.3,
    };
  });
  // Struggle: bursts of effort from either man.
  let next = 0.25, eff = { k: 1, t0: -9, pow: 0, lat: 0, up: 0, dur: 0.4 };
  const push = { x: 0, v: 0 }, win = { x: 0, v: 0 };
  let left = -1, shedSide = 1, out = null;

  const api = {
    poses: S.poses, blendIn: 0, holdOut: 0.12, blendOut: 0.28, world: W,
    step(ia, ib, outcome) {
      const t = S.t, inp = [ia, ib];
      if (outcome && !out) { out = outcome; left = 0; }
      if (left >= 0) left += DT;
      const live = left < 0;
      const dx = ib.x - ia.x, dy = ib.y - ia.y, gap = Math.hypot(dx, dy);
      if (live && gap > 0.2) axis += clamp(wrap(Math.atan2(dy, dx) - axis) * 0.2, -0.08, 0.08);
      const f = dir(axis), l = dir(axis + Math.PI / 2);
      const mx = (ia.x + ib.x) / 2, my = (ia.y + ib.y) / 2;
      const along = ((ia.vx + ib.vx) * f[0] + (ia.vy + ib.vy) * f[1]) / 2;
      spring(win, clamp(along / 1.5, -1, 1), 5, DT);
      W.sepX = -f[0]; W.sepY = -f[1];
      W.maxPush = lerp(0.004, 0.015, ramp(t, 0, 0.4));

      if (live && t > next) {
        eff = { k: R() < 0.5 - win.x * 0.3 ? 0 : 1, t0: t, pow: 0.6 + R() * 0.6, lat: (R() - 0.5) * 2, up: (R() - 0.3), dur: 0.35 + R() * 0.35 };
        next = t + eff.dur + 0.1 + R() * 0.4;
      }
      const eu = (t - eff.t0) / eff.dur, e = eu > 0 && eu < 1 ? Math.sin(Math.PI * Math.pow(eu, 0.6)) * eff.pow : 0;
      const esign = eff.k ? -1 : 1;
      spring(push, e * esign * 0.06, 12, DT);
      const on = ramp(t, 0, 0.3), off = live ? 0 : ramp(left, 0, 0.3);

      for (let k = 0; k < 2; k++) {
        const s = st[k], M = s.M, m = inp[k], fwd = k ? mul(f, -1) : f, lft = k ? mul(l, -1) : l, base = axis + (k ? Math.PI : 0);
        const adv = k ? -win.x : win.x; // + moving forward
        const mine = eff.k === k ? e : -e * 0.7;
        const vel = [m.vx, m.vy, 0];
        // Pelvis spot.
        let px = mx - fwd[0] * want / 2 + f[0] * push.x + l[0] * side * 0.05 * eff.lat * e, py = my - fwd[1] * want / 2 + f[1] * push.x + l[1] * side * 0.05 * eff.lat * e;
        const latOff = 0.03;
        px += lft[0] * latOff * side; py += lft[1] * latOff * side;
        let yawGoal = base;
        if (!live) {
          const g = ramp(left, 0, 0.35);
          px = lerp(px, m.x, g); py = lerp(py, m.y, g);
          if (out === "shed") { shedSide = dot([ib.x - ia.x, ib.y - ia.y, 0], l) + (ib.vx * l[0] + ib.vy * l[1]) * 0.2 >= 0 ? 1 : -1; if (s.shedS === undefined) s.shedS = shedSide; px += l[0] * s.shedS * (k ? 0.2 : -0.2) * g; py += l[1] * s.shedS * (k ? 0.2 : -0.2) * g; yawGoal = k ? lerpA(base, m.yaw, g) : base + s.shedS * 0.6 * g; }
          else yawGoal = lerpA(base, m.yaw, g * 0.5);
        }
        s.yaw += clamp(wrap(yawGoal - s.yaw) * 0.25, -0.14, 0.14);
        const bulk = M.build === "lineman" ? 1 : 0;
        let lean = 0.42 + 0.14 * adv + 0.1 * mine + 0.03 * Math.sin(t * 5 + s.ph) + (bulk ? 0 : 0.1);
        let h = (0.83 - 0.04 * Math.max(0, adv) + 0.03 * (eff.k === k ? e * eff.up : 0) + 0.012 * Math.sin(t * 9 + s.ph)) * M.s;
        let twist = -side * 0.12 + (eff.k === k ? 0.3 : -0.25) * e * eff.lat + 0.05 * Math.sin(t * 3.1 + s.ph);
        if (!live) {
          if (out === "shed") { lean = lerp(lean, k ? 0.7 : 0.75, off); twist = lerp(twist, k ? -s.shedS * 0.3 : s.shedS * 0.4, off); }
          else { lean = lerp(lean, 0.4, off); twist *= 1 - off; h = lerp(h, 0.92 * M.s, off); }
        }
        spring(s.lean, lean, 14, DT); spring(s.twist, twist, 12, DT);
        const L = s.lean.x, tw = s.twist.x;
        const hip = tipped(s.yaw, L * 0.5, 0, tw * 0.3), chest = tipped(s.yaw, L, -tw * 0.3, tw);
        const pos = [px, py, h];
        M.trunk(T, pos, hip, chest);
        M.yaw = s.yaw;
        M.relHead = [0, 0, 0, 1];
        const look = norm(add(dir(s.yaw + side * 0.25 * (1 - off)), [0, 0, -0.25]));
        M.headLook = lookFrame(M.chest, look, 0.9); M.headMix = on;
        put(T, M.o + HEAD, madd(get(T, M.o + HEAD), leftOf(chest), side * 0.06 * M.s * (1 - off)));

        // Motors.
        const sup = free ? 0 : 1;
        for (const i of TRUNK) M.drive(i, lerp(10, i < 4 ? 22 : 15, on) * sup, 24 * sup, 160, sup);
        if (mode !== "limp") { for (const i of UPPER) M.muscle(i, 25); M.muscle(HEAD, 25); }
        // Effort: the shoving man drives his shoulders in, and gets shoved back.
        const shove = add(mul(fwd, mine * 14), add(mul(lft, e * eff.lat * 8), [0, 0, mine * eff.up * 8]));
        M.push(SL, shove); M.push(SR, shove);
        if (t < 0.15 && live) { const hit = mul(fwd, 10 * (1 - t / 0.15)); M.push(SL, hit); M.push(SR, hit); }

        // Feet.
        const bf = dir(s.yaw), bl = dir(s.yaw + Math.PI / 2);
        const cur = M.at(PEL), spd = Math.hypot(m.vx, m.vy);
        const cx = lerp(cur[0], px, 0.6), cy = lerp(cur[1], py, 0.6);
        const back = (0.04 + 0.2 * Math.max(0, adv)) * (1 - off), wide = (bulk ? 0.27 : 0.24) * M.s;
        s.gait.update(DT, (i) => {
          const sg = i ? -1 : 1, u = -back + 0.1 + sg * s.stag * 0.11 * (1 - 0.5 * off);
          return [cx + bf[0] * u + bl[0] * wide * sg, cy + bf[1] * u + bl[1] * wide * sg];
        }, vel, { yaw: [s.yaw + 0.18, s.yaw - 0.18], pitch: [0, 1].map((i) => ((i ? -1 : 1) * s.stag < 0 ? 0.45 : 0.2) + 0.25 * Math.max(0, adv)), reach: 0.12, lift: 0.1 + Math.min(0.06, spd * 0.02), urgent: 0.5 });
        for (let i = 0; i < 2; i++) {
          const F = s.gait.feet[i], sg = i ? -1 : 1, j = M.o + AL + i;
          M.leg(T, i, F.at, norm(madd(bf, bl, 0.4 * sg)), 0.004);
          M.feet[i].yaw = F.yaw; M.feet[i].pitch = F.pitch + (F.planted ? 0 : 0.25 * Math.sin(Math.PI * F.phase)); M.feet[i].flat = 1;
          if (free) { W.fric[j] = 1.2; M.feet[i].flat = 0; if (mode === "muscles") { M.muscle(KL + i, 30); M.muscle(AL + i, 30); W.fric[M.o + AL + i] = 1; } continue; }
          W.gr[j] = 0.1 * M.s;
          const pin = F.planted && t > 0.25;
          // Ease the ankle onto its spot before pinning it.
          W.w[j] = pin && Math.hypot(W.x[j * 3] - F.at[0], W.x[j * 3 + 1] - F.at[1], W.x[j * 3 + 2] - F.at[2]) < 0.06 ? 0 : W.w0[j];
          if (W.w[j] === 0) put(T, j, F.at);
          M.drive(AL + i, 45, 45);
          M.drive(KL + i, 12, 12);
          if (mode !== "limp") M.muscle(KL + i, 20);
          M.pose.planted[i] = pin;
        }
      }
      // Hands on the other man.
      for (let k = 0; k < 2; k++) {
        const s = st[k], M = s.M, O = s.o, ch = O.chest, oC = O.at(4);
        const oc = O.caps[2], pads = O.caps[3], bel = O.caps[1];
        void bel;
        const of = fwdOf(ch), ou = upOf(ch), ol = leftOf(ch);
        for (let i = 0; i < 2; i++) {
          const sg = i ? -1 : 1, sp = s.spot[i];
          if (live && t > sp.next) { sp.t0 = t; sp.tu = (R() - 0.5) * 0.1; sp.tv = (R() - 0.5) * 0.12; sp.next = t + 0.7 + R() * 1.1; }
          const ru = (t - sp.t0) / 0.22, lift = ru > 0 && ru < 1 ? Math.sin(Math.PI * ru) : 0;
          sp.u += (sp.tu - sp.u) * (lift > 0 ? 0.2 : 0); sp.v += (sp.tv - sp.v) * (lift > 0 ? 0.2 : 0);
          // My left hand meets his right side.
          const inside = k === 0;
          const C = inside ? (sp.v < -0.04 ? pads : oc) : pads;
          void C;
          const wideO = (inside ? 0.12 : 0.27) * O.s + sp.u * (inside ? -0.4 : 0.4) * sg;
          const upO = (inside ? 0.2 : 0.3) * O.s + sp.v * 0.5;
          const base0 = madd(madd(oC, ou, upO), ol, -sg * wideO);
          // Surface point along the approach direction.
          const nrm = norm(add(madd(of, ol, -sg * (inside ? 0.15 : 0.55)), madd([0, 0, 0], ou, inside ? 0.25 : 0.55)));
          let surf = surface(O, base0, nrm);
          const fing = norm(madd(ou, ol, sg * (inside ? 0.3 : 0.2)));
          const palm = madd(surf, nrm, 0.025 + 0.06 * lift);
          const wrist = madd(madd(palm, norm(sub(fing, mul(nrm, dot(fing, nrm)))), -0.075 * M.s), nrm, 0.0 + M.radius("farm_l") * 0.75);
          const mid = mix(O.at(SL), O.at(SR), 0.5), g = s.grips[i];
          const rel = live ? 1 : 1 - ramp(left, out === "shed" && !k ? 0.08 : 0, out === "shed" && !k ? 0.3 : 0.15);
          const w = ramp(t, 0.0, 0.18) * rel;
          g.off = sub(wrist, mid); g.om = 60 * w;
          surf = null;
          // Target arm for the elbow and for after release.
          const chest = M.chest, tch = get(T, M.o + 4), shd = get(T, M.o + SL + i);
          const ml = leftOf(chest), mu = upOf(chest), mf = fwdOf(chest);
          let rest = madd(madd(madd(shd, mu, -0.38 * M.s), mf, 0.25 * M.s), ml, sg * 0.05);
          if (out === "shed" && k) rest = madd(madd(madd(shd, mu, -0.42 * M.s), mf, (i ? -0.15 : 0.25) * M.s), ml, sg * 0.08);
          void tch;
          const pole = norm(add(add(mul(mu, -1), mul(ml, sg * (inside ? 0.35 : 0.9))), mul(mf, -0.3)));
          const goalW = mix(rest, madd(wrist, sub(get(T, O.o + 4), oC), 0.5), smoother(w));
          M.arm(T, i, goalW, pole);
          if (mode !== "limp" || true) { M.muscle(EL + i, 22); M.muscle(WL + i, lerp(25, 0, w)); }
          M.hands[i].f = fing; M.hands[i].n = mul(nrm, -1); M.hands[i].mix = w;
          M.pose.curl[i] = lerp(0.5, inside ? 0.35 : 0.5, w); M.pose.grip[i] = w > 0.5 ? palm : null;
        }
      }
      advance(S);
    },
  };
  return api;
}

// First point along `n` from `p` that is outside the man's trunk.
export function surface(O, p, n) {
  const ch = O.caps.slice(0, 5);
  let r = 0;
  for (let it = 0; it < 12; it++) {
    const q = madd(p, n, r); let d = 0;
    for (const C of ch) {
      const a = O.pose.at(C.src.bone, C.src.a), b = O.pose.at(C.src.bone, C.src.b), ab = sub(b, a), L = dot(ab, ab) || 1;
      const c = madd(a, ab, clamp(dot(sub(q, a), ab) / L, 0, 1)), v = sub(q, c), l = Math.hypot(v[0], v[1], v[2]);
      d = Math.max(d, C.r - l);
    }
    if (d <= 0.002) return q;
    r += d;
  }
  return madd(p, n, r);
}
