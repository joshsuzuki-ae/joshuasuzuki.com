import { Pose, SIDES, clipPose, leftOf, upOf, fwdOf } from "../../rig.js";
import { SHAPES, capsules, overlap } from "../../body.js";
import { ANKLE, setTrunk, readFig } from "../../poser.js";
import { add, sub, mul, madd, cross, len, dist, mix, norm, clamp, lerp, sat, smooth, wrap, lerpA, dir, qm, qi, qa, qrot, slerp, reject, clampLen } from "../../math.js";
import { v3, set3, normTo, mixTo, maddTo, qrotTo } from "../../scratch.js";

export const DT = 1 / 60;
export const G = 10.73; // yd/s^2
export const UP = [0, 0, 1];

// Second-order follower with a damping ratio (1 = critical).
export function osc(x = 0) { return { x, v: 0 }; }
export function drive(o, goal, w, z = 1, dt = DT) {
  const n = 2, h = dt / n;
  for (let i = 0; i < n; i++) { o.v += ((goal - o.x) * w * w - 2 * z * w * o.v) * h; o.x += o.v * h; }
  return o.x;
}
export const oscV = (p = [0, 0, 0], v = [0, 0, 0]) => ({ x: p.slice(), v: v.slice() });
export function driveV(o, goal, w, z = 1, dt = DT) {
  const h = dt / 2;
  for (let k = 0; k < 2; k++) for (let i = 0; i < 3; i++) { o.v[i] += ((goal[i] - o.x[i]) * w * w - 2 * z * w * o.v[i]) * h; o.x[i] += o.v[i] * h; }
  return o.x.slice();
}

export const isCore = (c) => c.group === "core" || c.group === "head";

// Core capsules only (indices 0..4).
export function coreCaps(P) { return capsules(P).slice(0, 5); }

// Unit frame directions.
export const axes = (q) => ({ L: leftOf(q), U: upOf(q), F: fwdOf(q) });
export const comb = (A, l, u, f) => [A.L[0] * l + A.U[0] * u + A.F[0] * f, A.L[1] * l + A.U[1] * u + A.F[1] * f, A.L[2] * l + A.U[2] * u + A.F[2] * f];

// A point on the surface of a man's trunk: `h` is height in rest units
// (1.1 hips .. 1.7 pads), `ang` the angle around from his front toward his left.
export function onTrunk(P, h, ang, lift = 0) {
  const o = onTrunkNow(P, h, ang, lift);
  return { p: [o.p[0], o.p[1], o.p[2]], n: [o.n[0], o.n[1], o.n[2]] };
}
const ON = { p: v3(), n: v3() }, HS = [1.13, 1.4, 1.5, 1.68], ap = v3(), an = v3(), cp = v3(), cn = v3();
function onCap(P, c, h, hh, cx, cz, p, n) {
  const half = c.b[0], zc = c.a[2];
  // Elliptic-ish cross section.
  const rx = half + c.r, rz = c.r;
  const dx = rx * cx, dz = rz * cz;
  P.atTo(p, c.bone, set3(p, dx, c.a[1] + (h - hh), zc + dz));
  qrotTo(n, P.q[c.bone], normTo(n, set3(n, cx / rx, 0, cz / rz)));
}
// The same in an object the next call writes over.
export function onTrunkNow(P, h, ang, lift = 0) {
  const S = SHAPES[P.build], hs = HS;
  hs[1] = S[1].a[1] + 1.311;
  let i = 0; while (i < 2 && h > hs[i + 1]) i++;
  const t = sat((h - hs[i]) / (hs[i + 1] - hs[i])), cx = Math.sin(ang), cz = Math.cos(ang);
  onCap(P, S[i], h, hs[i], cx, cz, ap, an); onCap(P, S[i + 1], h, hs[i + 1], cx, cz, cp, cn);
  normTo(ON.n, mixTo(ON.n, an, cn, t));
  maddTo(ON.p, mixTo(ON.p, ap, cp, t), ON.n, lift);
  return ON;
}
// Angle around P's trunk of a world direction.
export function trunkAngle(P, d, bone = 4) { const l = qrot(qi(P.q[bone]), d); return Math.atan2(l[0], l[2]); }

// Moves two standing trunks apart along the ground; A takes `shareA` of it.
export function separate(fa, fb, PA, PB, shareA, margin) {
  for (let it = 0; it < 4; it++) {
    const ca = coreCaps(PA), cb = coreCaps(PB);
    let best = 0, push = null;
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
      const o = overlap(ca[i], cb[j]);
      const d = o.depth + margin;
      if (d > best) { best = d; push = o.n; }
    }
    if (!push) return;
    let n = push;
    const fl = len([n[0], n[1], 0]); n = fl > 0.2 ? [n[0] / fl, n[1] / fl, 0] : n; best = Math.min(best / Math.max(0.5, fl), 0.3);
    const d = mul(n, best);
    fa.pos = madd(fa.pos, d, shareA); fb.pos = madd(fb.pos, d, -(1 - shareA));
    setTrunk(PA, fa); setTrunk(PB, fb);
  }
}

// ---- Feet that step to keep up.
export function createFeet(P, { width = 0.24, stagger = 0.16, back = 0.1, turn = 0.2, dur = 0.2, lift = 0.09, lead = 1, thresh = 0.16 } = {}) {
  const feet = SIDES.map((S) => ({ S, at: null, yaw: 0, from: null, t: 1, dur, pitch: 0 }));
  const st = { feet, last: -1 };
  // goal placement under `base` (ground point below hips)
  const home = (f, base, yaw, extra = 0) => {
    const F = dir(yaw), L = dir(yaw + Math.PI / 2), k = P.k;
    const along = (-back + f.S.sg * lead * stagger + extra) * k;
    return add(add([base[0], base[1], 0], mul(L, f.S.sg * width * k)), mul(F, along));
  };
  st.place = (base, yaw) => feet.forEach((f) => { f.at = home(f, base, yaw); f.yaw = yaw + f.S.sg * turn; f.t = 1; });
  st.init = (enter, base, yaw) => {
    if (!enter) return st.place(base, yaw);
    feet.forEach((f) => {
      const p = enter.p[f.S.foot], h = home(f, base, yaw), d = clampLen([p[0] - h[0], p[1] - h[1], 0], 0.3);
      f.at = add(h, d); f.yaw = yaw + f.S.sg * turn; f.t = 1;
    });
  };
  st.update = (base, vel, yaw, { urgency = 1, cfg = {} } = {}) => {
    const sp = Math.hypot(vel[0], vel[1]);
    const d0 = clamp((cfg.dur ?? dur) / (1 + sp * 0.15), 0.17, 0.4);
    const th = (cfg.thresh ?? thresh) * urgency;
    if (cfg.stagger !== undefined) stagger = cfg.stagger; if (cfg.back !== undefined) back = cfg.back;
    const ahead = madd([base[0], base[1], 0], [vel[0], vel[1], 0], d0 * 1.3);
    const moving = feet.some((f) => f.t < lerp(1, 0.55, sat((sp - 0.8) / 1.2)));
    if (!moving) {
      let pick = -1, errMax = 0;
      feet.forEach((f, i) => {
        if (f.t < 1) return;
        const g = home(f, madd(base, [vel[0], vel[1], 0], d0 * 0.4), yaw);
        const e = Math.hypot(g[0] - f.at[0], g[1] - f.at[1]) + Math.abs(wrap(yaw - f.yaw)) * 0.15 + (i === st.last ? -0.06 : 0);
        if (e > errMax) { errMax = e; pick = i; }
      });
      const idle = feet[st.last === 0 ? 1 : 0], chop = !moving && cfg.chop && errMax <= th && idle.idle > cfg.chop;
      if (chop) { pick = idle.S.i; errMax = th; }
      if (pick >= 0 && errMax >= th && errMax > 0) { feet[pick].amp = chop ? 0.7 : 1; const f = feet[pick]; f.from = f.at; f.fy = f.yaw; f.t = 0; f.dur = d0; st.last = pick; }
    }
    return feet.map((f) => {
      f.idle = f.t < 1 ? 0 : (f.idle || 0) + DT;
      let g = f.at, z = 0, pitch = 0;
      if (f.t < 1) {
        f.t = Math.min(1, f.t + DT / f.dur);
        f.to = add(f.from, clampLen(sub(home(f, madd(ahead, [vel[0], vel[1], 0], -d0 * f.t), yaw), f.from), f.dur * 3.2));
        const e = smooth((f.t - 0.12) / 0.76), arc = Math.sin(Math.PI * f.t) ** 1.5;
        g = mix(f.from, f.to, e);
        z = arc * (cfg.lift ?? lift) * f.amp;
        pitch = 0.3 * arc;
        f.yaw = lerpA(f.fy, yaw + f.S.sg * turn, e);
        if (f.t >= 1) { f.at = f.to; z = 0; }
      }
      // Trailing feet drag when the body moves faster than steps allow.
      if (cfg.drag) { const off = [g[0] - base[0], g[1] - base[1], 0], lim = clampLen(off, cfg.drag * P.k); g = [base[0] + lim[0], base[1] + lim[1], 0]; if (f.t >= 1) f.at = g; }
      // Standing heel lift grows as the hips move ahead of the foot.
      const F = dir(f.yaw), behind = (base[0] - g[0]) * F[0] + (base[1] - g[1]) * F[1];
      const heel = clamp((behind - 0.25 * P.k) * 1.6, 0.08, 0.75) + (cfg.heel || 0);
      f.pitch += (Math.max(heel, pitch + heel * 0.5) - f.pitch) * 0.3;
      return footAt(P, g, f.yaw, f.pitch, z, f.t >= 1);
    });
  };
  return st;
}
// Ankle position for a foot whose ball rests at ground point + z.
export function footAt(P, g, yaw, pitch, z = 0, planted = true) {
  const k = P.k, F = dir(yaw);
  // Pivot about the ball of the foot (0.15 ahead, 0.075 below the ankle).
  const bx = 0.14 * k, bz = (ANKLE - 0.03) * k;
  const c = Math.cos(pitch), s = Math.sin(pitch);
  const fwd = bx + (-bx * c + bz * s), up = 0.03 * k + (bx * s + bz * c);
  return { at: [g[0] + F[0] * fwd, g[1] + F[1] * fwd, up + z], yaw, pitch, flat: true, planted };
}

// Pelvis drop needed so both feet can reach.
export function reachDrop(P, f) {
  let drop = 0;
  for (const S of SIDES) {
    const hip = P.at(1, [0.129 * S.sg, -0.007, -0.012]), a = f.feet[S.i].at;
    const max = (S.leg.lu + S.leg.ll) * P.k * 0.965, hd = Math.hypot(a[0] - hip[0], a[1] - hip[1]);
    const top = a[2] + Math.sqrt(Math.max(0.01, max * max - Math.min(max * 0.95, hd) ** 2));
    drop = Math.max(drop, hip[2] - top);
  }
  return drop;
}

// The ball hold from a clip, in chest space.
const holds = new WeakMap();
export function holdOf(clips, name) {
  let m = holds.get(clips); if (!m) holds.set(clips, (m = {}));
  if (m[name]) return m[name];
  const P = clipPose(new Pose("receiver"), clips[name] || clips.ready, 0.1, [0, 0, 0], 0);
  const ic = qi(P.q[4]), f = readFig(P), loc = (v) => mul(qrot(ic, sub(v, P.p[4])), 1 / P.k);
  return (m[name] = {
    socket: f.socket,
    hands: SIDES.map((S, i) => ({ at: loc(P.p[S.hand]), q: qm(ic, P.q[S.hand]), pole: qrot(ic, f.hands[i].pole) })),
  });
}
export const held = (P, H, i, shift = [0, 0, 0]) => ({ at: P.at(4, add(H.hands[i].at, shift)), q: qm(P.q[4], H.hands[i].q), pole: qrot(P.q[4], H.hands[i].pole), wrist: true, curl: 0.3, limit: 1.6 });

export function mixHand(a, b, t) {
  if (t <= 0) return a; if (t >= 1) return b;
  return { ...b, at: mix(a.at, b.at, t), pole: norm(mix(a.pole, b.pole, t)), q: a.q && b.q ? slerp(a.q, b.q, t) : b.q, curl: lerp(a.curl ?? 0.35, b.curl ?? 0.35, t), wrist: b.wrist };
}

// Swings a limb's middle joint about its axis until the limb clears other
// capsules and the floor. `mem` carries the chosen swing between steps.
const SWINGS = [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1, 1.6, -1.6, 2.2, -2.2];
export function clearLimb(P, L, o, r1, r2, target, pole, caps, mem, { floor = true, rate = 0.12, far = 0.8, span = 2.2, bias = 0.02 } = {}) {
  r1 *= P.k; r2 *= P.k;
  const A = L.lu * P.k, C = L.ll * P.k, d = sub(target, o);
  const r = clamp(len(d), 0.1, A + C - 1e-3), n = norm(d, [0, 0, -1]);
  const x = (A * A - C * C + r * r) / (2 * r), h = Math.sqrt(Math.max(0, A * A - x * x));
  const c0 = madd(o, n, x), e = madd(o, n, r);
  let pv = reject(pole, n);
  // Near a singular pole, lean on the last one.
  if (mem.pv) { const old = norm(reject(mem.pv, n), UP); pv = norm(madd(pv, old, 0.12), UP); pv = norm(add(old, clampLen(sub(pv, old), 0.2)), UP); }
  else pv = norm(pv, UP);
  mem.pv = pv;
  const pw = cross(n, pv);
  const prev = mem.swing || 0;
  const near = caps.filter((c) => dist(mix(c.a, c.b, 0.5), c0) < 0.6 + c.r + h + dist(c.a, c.b) / 2);
  const cost = (s) => {
    const cs = Math.cos(s), sn = Math.sin(s) * h;
    const m = [c0[0] + (pv[0] * cs * h + pw[0] * sn), c0[1] + (pv[1] * cs * h + pw[1] * sn), c0[2] + (pv[2] * cs * h + pw[2] * sn)];
    let k = bias * s * s + 0.03 * (s - prev) ** 2;
    if (floor) { const u = r2 - m[2]; if (u > 0) k += u * 3; }
    if (near.length) {
      const c1 = { a: mix(o, m, 0.5), b: m, r: r1 }, c2 = { a: m, b: mix(m, e, far), r: r2 };
      for (const c of near) { const a = overlap(c1, c).depth, b = overlap(c2, c).depth; if (a > 0) k += a; if (b > 0) k += b; }
    }
    return k;
  };
  let best = prev, bc = cost(prev);
  for (const s of SWINGS) { if (Math.abs(s) > span) continue; const k = cost(s); if (k < bc - 0.002) { bc = k; best = s; } }
  mem.swing = prev + clamp((best - prev) * 0.25, -rate, rate);
  return qrot(qa(n, mem.swing), pv);
}
export const limbR = (P, S) => { const s = SHAPES[P.build], i = 5 + S.i * 6; return { uarm: s[i].r, farm: s[i + 1].r, thigh: s[i + 3].r, shin: s[i + 4].r }; };
