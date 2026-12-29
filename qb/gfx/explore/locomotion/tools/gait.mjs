// Hand-authored locomotion from gait parameters. One synthesizer poses the
// body over any path and footfall schedule, so cycles, starts and cuts share
// the same mechanics.
//
// World here is rig axes: +Y up, yaw 0 faces +Z, +yaw turns left (+X).
// Angles in the tables are degrees; thigh angle is measured from vertical in
// the world, positive with the knee forward; knee flexion is 0 when straight.
import { add, sub, mulv, cross, len, norm, mix } from "./bvh.mjs";
import { clamp, smooth, lerp, qfromto, wrap } from "../math.js";
import { PARENT, makeFK, makePose, forward, forwardBone } from "../rig.js";
import { qmul2, qinv, rot, slerp, yawQ, axQ, frameYX, blur, dress, toeBend } from "./retarget.mjs";
import { poseArm } from "./cycle.mjs";

export const D = Math.PI / 180;
// Forward pitch about +X leans the body forward; roll about -Z leans it left.
const euler = (yaw, pitch, roll = 0) => qmul2(yawQ(yaw), qmul2(axQ([1, 0, 0], pitch), axQ([0, 0, 1], -roll)));

// Interpolates a table of rows keyed by `v`.
export function table(rows, v) {
  let i = 0;
  while (i < rows.length - 2 && v > rows[i + 1].v) i++;
  const a = rows[i], b = rows[i + 1], t = clamp((v - a.v) / (b.v - a.v), 0, 1), o = {};
  for (const k in a) o[k] = lerp(a[k], b[k], t);
  return o;
}

// Smooth curve over [0, T] through keys [[u, value]] that meets both ends
// with the given end slopes, faded in over `span` of it. Keys are not overshot.
function curve(T, y0, y1, m0, m1, keys, span = 0.3) {
  const xs = [0, ...keys.map((k) => k[0] * T), T], ys = [y0, ...keys.map((k) => k[1]), y1], n = xs.length, sl = [], m = [0];
  for (let i = 0; i < n - 1; i++) sl.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  for (let i = 1; i < n - 1; i++) m[i] = sl[i - 1] * sl[i] <= 0 ? 0 : (2 * sl[i - 1] * sl[i]) / (sl[i - 1] + sl[i]);
  const lim = (v, s) => (v * s > 0 ? Math.sign(v) * Math.min(Math.abs(v), 2.5 * Math.abs(s)) : 0);
  m[0] = lim(m0, sl[0]); m[n - 1] = lim(m1, sl[n - 2]);
  const N = 64, s = new Array(N + 1);
  for (let j = 0; j <= N; j++) {
    const x = (j / N) * T; let i = 0; while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    s[j] = (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (3 * t2 - 2 * t3) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  }
  // Round off the joins, keeping the ends exact.
  const b = blur(s, 4, true), W = T * span, c0 = m0 - m[0], c1 = m1 - m[n - 1];
  const fade = (x) => (x >= W ? 0 : x * (1 - x / W) ** 2);
  for (let j = 0; j <= N; j++) { const x = (j / N) * T; s[j] = lerp(s[j], b[j], smooth(0, 0.15, Math.min(j, N - j) / N)) + c0 * fade(x) - c1 * fade(T - x); }
  return (t) => { const q = clamp(t / T, 0, 1) * N, i = Math.min(N - 1, Math.floor(q)); return s[i] + (s[i + 1] - s[i]) * (q - i); };
}
// Tips a foot further forward about its own pitch axis.
const tipFoot = (q, deg, yaw) => qmul2(axQ(rot(yawQ(yaw), [1, 0, 0]), deg * D), q);
const ease = (t) => t * t * (3 - 2 * t);

// `spec.body(t)` returns, with the gait row `g`:
// { x, z, yaw, hip, side, fwd (pelvis shift in root space), tilt (forward lean
// of the whole body line, rad), roll (+left), trunk (trunk lean from vertical),
// twist (extra chest yaw), look (extra head yaw), gain, armOut, armSide }
export function buildMotion(ctx, spec) {
  const { rig } = ctx, L0 = rig.legs[0], steps = spec.steps.slice().sort((a, b) => a.t0 - b.t0);
  const off = rig.legs.map((l) => Array.from(rig.rest.subarray(l.ba * 3, l.ba * 3 + 3)));
  const clock = phaseClock(steps), arm = (t) => Math.cos(Math.PI * (clock(t) + 0.12));

  const cache = new Map(); let lower = () => 0;
  function bodyAt(t) {
    const key = Math.round(t * 1e5);
    if (cache.has(key)) return cache.get(key);
    const b = { side: 0, fwd: 0, tilt: 0, roll: 0, twist: 0, look: 0, gain: 1, ...spec.body(t) };
    const g = b.g, ph = Math.PI * clock(t), sw = arm(t);
    // Bob: a sinusoid at step rate, lowest at mid-stance.
    const mid = g.tc * g.cad;
    b.y = b.hip - (g.bob / 2) * Math.cos(2 * (ph - Math.PI * mid * 0.5)) * b.gain;
    b.side += g.sway * Math.cos(ph - Math.PI * mid * 0.5) * b.gain;
    // Pelvis turns with the forward leg, chest against it.
    const pyaw = -g.hipRot * D * sw * b.gain, cyaw = g.chestRot * D * sw * b.gain + b.twist;
    const roll = b.roll, obl = g.obliquity * D * Math.cos(ph - 0.6) * b.gain;
    const trunk = b.trunk + 0.6 * D * Math.cos(2 * ph - 1.5);
    const rest = ctx.torsoRest;
    b.p = [b.side + Math.sin(roll) * 0.45, b.y - lower(t), b.fwd + Math.sin(b.tilt) * 0.25 - (1 - Math.cos(b.trunk)) * 0.08];
    const pel = euler(pyaw, b.trunk * 0.5 + 4 * D, roll * 0.6 + obl);
    const ch = euler(cyaw, trunk - rest + 0.06, roll);
    const hd = euler(cyaw * 0.25 + b.look, trunk * 0.28 + 0.05, roll * 0.3);
    b.G = [null, pel, slerp(pel, ch, 0.4), slerp(pel, ch, 0.75), ch, slerp(ch, hd, 0.45), hd];
    b.hips = rig.legs.map((l) => add(b.p, rot(pel, Array.from(rig.rest.subarray(l.th * 3, l.th * 3 + 3)))));
    b.sw = sw; b.sw2 = arm(t - 0.035);
    cache.set(key, b);
    return b;
  }
  const kneeAt = (st, u) => { const t = lerp(st.t0, st.t1, u), bb = bodyAt(t), a = toLocal(bb, stance(st, t).ank), h = bb.hips[st.s]; return [h[0] - a[0], h[1] - a[1], a[2] - h[2]]; };
  const toLocal = (b, w) => rot(yawQ(-b.yaw), [w[0] - b.x, w[1], w[2] - b.z]);

  // Foot on the ground: the ball stays put and the heel rolls about it.
  function stance(st, t) {
    const u = clamp((t - st.t0) / (st.t1 - st.t0), 0, 1), lo = st.low ?? 0.35;
    const p = u < lo ? lerp(st.td, st.min, ease(u / lo)) : lerp(st.min, st.to, Math.pow((u - lo) / (1 - lo), st.curve ?? 1.6));
    const q = qmul2(yawQ(st.yaw), qmul2(axQ([1, 0, 0], p * D), axQ([0, 0, 1], -(st.bank || 0) * D)));
    const ball = [st.x, L0.ballH, st.z];
    const fq = st.q0 ? slerp(tipFoot(st.q0, p - st.td, st.yaw), q, smooth(lo, 1, u)) : q;
    return { ank: sub(ball, rot(fq, off[st.s])), q: fq, p };
  }

  // (thigh, knee, roll) of an ankle position in a leg frame, where roll swings
  // the sagittal plane about the frame's forward axis.
  function angles(h, F, a) {
    const r = rot(qinv(F), sub(a, h)), lat = Math.asin(clamp(r[0] / L0.reach, -0.6, 0.6));
    const down = -r[1] * Math.cos(lat) + r[0] * Math.sin(lat), d = clamp(Math.hypot(down, r[2]), 0.2, L0.reach * 0.9999);
    const al = Math.atan2(r[2], down), al2 = Math.acos(clamp((L0.l1 ** 2 + d * d - L0.l2 ** 2) / (2 * L0.l1 * d), -1, 1));
    const kn = Math.PI - Math.acos(clamp((L0.l1 ** 2 + L0.l2 ** 2 - d * d) / (2 * L0.l1 * L0.l2), -1, 1));
    return [al + al2, kn, lat, r[1] * Math.sin(lat) + r[0] * Math.cos(lat)];
  }
  function place(h, F, [th, kn, lat, side]) {
    const sh = th - kn, f = L0.l1 * Math.sin(th) + L0.l2 * Math.sin(sh), dn = L0.l1 * Math.cos(th) + L0.l2 * Math.cos(sh);
    const c = Math.cos(lat), s = Math.sin(lat);
    return add(h, rot(F, [dn * s + side * c, -dn * c + side * s, f]));
  }

  // Lower the hips wherever a planted foot would be out of reach.
  if (spec.fit !== false) {
    const g0 = spec.from - 0.6, g1 = spec.to + 0.6, h = 1 / 60, need = [];
    for (let t = g0; t <= g1; t += h) {
      const b = bodyAt(t); let dmax = 0;
      for (const st of steps) if (t >= st.t0 - h && t <= st.t1 + h) {
        const te = clamp(t, st.t0, st.t1), be = te === t ? b : bodyAt(te), a = toLocal(be, stance(st, te).ank), hp = be.hips[st.s], r = L0.reach * 0.975, hz = Math.hypot(a[0] - hp[0], a[2] - hp[2]);
        dmax = Math.max(dmax, hp[1] - a[1] - Math.sqrt(Math.max(0.15, r * r - hz * hz)));
      }
      need.push(Math.min(dmax, 0.2));
    }
    const wide = need.map((_, i) => Math.max(...need.slice(Math.max(0, i - 3), i + 4)));
    const sm = blur(wide, 3);
    lower = (t) => { const x = clamp((t - g0) / h, 0, sm.length - 1.001), i = Math.floor(x); return lerp(sm[i], sm[i + 1], x - i); };
    cache.clear();
  }
  if (spec.probe) return { kneeAt };
  const swings = [];
  for (let i = 0; i < steps.length; i++) {
    const A = steps[i], B = steps.slice(i + 1).find((n) => n.s === A.s);
    if (!B) continue;
    const t0 = A.t1, t1 = B.t0, T = t1 - t0, s = A.s;
    // Leg frame leans with the body through the swing.
    const F = (b) => euler(0, b.tilt, b.roll * 0.8);
    const meas = (st, t) => { const b = bodyAt(t); return angles(b.hips[s], F(b), toLocal(b, stance(st, t).ank)); };
    const e = 0.004, a0 = meas(A, t0), a1 = meas(B, t1), pa = meas(A, t0 - e), pb = meas(B, t1 + e);
    const E0 = bodyAt(t0).tilt, E1 = bodyAt(t1).tilt;
    const g = bodyAt((t0 + t1) / 2).g, K = B.keys || {}, sc = K.scale ?? 1;
    // Thigh: keeps extending briefly, then drives through to its peak.
    // Knee: folds for recovery and opens again for the landing.
    const soft = (u, v, f) => lerp(f(u), v * D, sc), u0 = g.recAt, u1 = g.driveAt, u2 = 0.87;
    const th0 = (u) => lerp(a0[0], a1[0], u), kn0 = (u) => lerp(a0[1], a1[1], u) + 0.5 * Math.sin(Math.PI * u);
    const peak = Math.max(soft(u1, g.kneeDrive, th0), a1[0] + 5 * D);
    const k0 = soft(u0, g.recKnee, kn0), k1 = clamp(soft(u1, g.driveKnee, kn0), Math.min(a1[1], k0), k0);
    // The path is solved as the direction and length of the hip-ankle line,
    // where matching the ground's speed at both ends stays well behaved.
    const polar = ([th, kn]) => { const f = L0.l1 * Math.sin(th) + L0.l2 * Math.sin(th - kn), dn = L0.l1 * Math.cos(th) + L0.l2 * Math.cos(th - kn); return [Math.atan2(f, dn), Math.hypot(f, dn)]; };
    const joint = (al, d) => { d = clamp(d, 0.25, L0.reach * 0.9999); const a2 = Math.acos(clamp((L0.l1 ** 2 + d * d - L0.l2 ** 2) / (2 * L0.l1 * d), -1, 1)); return [al + a2, Math.PI - Math.acos(clamp((L0.l1 ** 2 + L0.l2 ** 2 - d * d) / (2 * L0.l1 * L0.l2), -1, 1))]; };
    const P0 = polar(a0), P1 = polar(a1), PA = polar(pa), PB = polar(pb), Q0 = polar([clamp(soft(u0, g.recThigh, th0), a0[0], peak), k0]), Q1 = polar([peak, k1]);
    const Q2 = polar([lerp(peak, a1[0], 0.55), lerp(k1, a1[1], 0.62)]);
    const along = curve(T, P0[0], P1[0], clamp((P0[0] - PA[0]) / e, -9, 9) * 0.9, clamp((PB[0] - P1[0]) / e, -9, 9) * 0.85, [[u0, Q0[0]], [u1, Q1[0]], [u2, Q2[0]]], 0.45);
    const ext = curve(T, P0[1], P1[1], clamp((P0[1] - PA[1]) / e, -6, 6) * 0.6, clamp((PB[1] - P1[1]) / e, -6, 6) * 0.7, [[u0, Q0[1]], [u1, Q1[1]], [u2, Q2[1]]], 0.3);
    swings.push({ s, A, B, t0, t1, at(t, b) {
      const x = t - t0, u = x / T, Fr = F(b), [th, kn] = joint(along(x), ext(x));
      const latMid = (K.lat || 0) * D;
      const lat = lerp(a0[2], a1[2], ease(u)) + (latMid - (a0[2] + a1[2]) / 2) * Math.sin(Math.PI * u) ** 2;
      const a = place(b.hips[s], Fr, [th, kn, lat, lerp(a0[3], a1[3], ease(u))]);
      // Foot pitch follows the shin, joined to the pitch of both stances.
      const sa = stance(A, t0), sb = stance(B, t1);
      const r0 = sa.p * D + a0[0] - a0[1] + E0, r1 = sb.p * D + a1[0] - a1[1] + E1;
      // Plantarflexed after push-off, dorsiflexed for the next landing.
      const mid = (g.ankle + 15 * (1 - smooth(0.1, 0.5, u)) - 10 * smooth(0.5, 0.8, u)) * D;
      const rel = lerp(lerp(r0, mid, smooth(0, 0.3, u)), r1, smooth(0.7, 1, u));
      const yaw = lerp(A.yaw, B.yaw, ease(u)), k = Math.sin(Math.PI * u) ** 2;
      const bank = lerp(A.bank || 0, B.bank || 0, ease(u)) * D + b.roll * 0.5 * k;
      const freeQ = euler(yaw - b.yaw, b.tilt + rel - (th - kn), bank);
      let q = slerp(freeQ, qmul2(yawQ(-b.yaw), sa.q), 1 - smooth(0, 0.25, u)); q = slerp(q, qmul2(yawQ(-b.yaw), sb.q), smooth(0.75, 1, u));
      return { a, q, F: Fr };
    } });
  }

  function legAt(s, t, b) {
    // Knee hinge axis: across the foot and body on the ground, across the leg frame in the air.
    const axis = (st) => st.axis ? rot(yawQ(-b.yaw), st.axis) : rot(yawQ(wrap(st.yaw - b.yaw) / 2 + (st.kneeOut || 0) * D * (s ? -1 : 1)), [1, 0, 0]);
    const onGround = (st) => { const S = stance(st, t); return { a: toLocal(b, S.ank), q: qmul2(yawQ(-b.yaw), S.q), on: true, pole: axis(st) }; };
    const st = steps.find((n) => n.s === s && t >= n.t0 - 1e-9 && t <= n.t1 + 1e-9);
    if (st) return onGround(st);
    const w = swings.find((n) => n.s === s && t > n.t0 && t < n.t1);
    if (!w) { const n = steps.filter((m) => m.s === s); return onGround(t < n[0].t0 ? n[0] : n.at(-1)); }
    const r = w.at(t, b), u = (t - w.t0) / (w.t1 - w.t0);
    return { a: r.a, q: r.q, on: false, u, lift: (w.B.keys?.lift || 0) * Math.sin(Math.PI * u), pole: norm(mix(norm(mix(axis(w.A), axis(w.B), ease(u))), rot(r.F, [1, 0, 0]), Math.sin(Math.PI * u) ** 2)) };
  }
  return { bodyAt, legAt, clock, steps, off };
}

// Continuous clock in steps: a whole number at each touchdown,
// even for the left foot.
function phaseClock(steps) {
  const s0 = steps[0].s, T = steps.map((s) => s.t0);
  return (t) => {
    let i = 0; while (i < T.length - 2 && t > T[i + 1]) i++;
    return s0 + i + (t - T[i]) / (T[i + 1] - T[i]);
  };
}

// Poses frames on [from, to].
export function render(ctx, M, { from, to, fps = 120, loop = false, pre }) {
  const { rig } = ctx, n = Math.round((to - from) * fps), dt = (to - from) / n, N = loop ? n : n + 1;
  const off = M.off, ts = Array.from({ length: N }, (_, i) => from + i * dt);
  const raw = ts.map((t) => { const b = M.bodyAt(t); return { b, legs: [0, 1].map((s) => M.legAt(s, t, b)) }; });
  // Keep swinging feet off the turf with a soft floor.
  for (const { legs } of raw) legs.forEach((g, s) => {
    if (g.on) return;
    const o = rot(g.q, off[s]), edge = Math.min(g.u, 1 - g.u), k = smooth(0, 0.15, edge);
    const lo = rig.legs[s].ballH - o[1] + 0.035 * k + (g.lift || 0), r = 0.03 * k + 1e-4, d = g.a[1] - lo;
    if (d < r) g.a = [g.a[0], lo + r * Math.exp((d - r) / r), g.a[2]];
  });
  roundKnees(rig, raw, off, dt, loop);
  const fk = makeFK();
  const frames = raw.map(({ b, legs }, i) => {
    const f = { ...makePose(), root: [b.x, b.z, b.yaw] }, g = b.g;
    f.p.set([b.p[0], b.p[1], b.p[2]]);
    for (let k = 1; k <= 6; k++) f.q.set(k === 1 ? b.G[1] : qmul2(qinv(b.G[PARENT[k]]), b.G[k]), k * 4);
    // Arms: measured from vertical, so part of the trunk lean is removed.
    for (let s = 0; s < 2; s++) {
      const sg = s ? -1 : 1, sw = b.sw * sg, sw2 = b.sw2 * sg, ga = b.gain;
      const th = (g.armBias + g.armAmp * ga * (sw > 0 ? sw : sw * g.armBack)) * D + b.trunk * g.armFollow;
      const bend = (g.elbow + g.elbowSwing * sw2 * ga) * D, fo = th + bend, fw = (sw + 1) / 2;
      const out = g.armOut + 0.06 * (1 - fw) + (b.armOut || 0) * (s === (b.armSide ?? s) ? 1 : 0.4);
      const inw = g.armIn * (0.3 + 0.8 * fw);
      poseArm(ctx, f, s, [out, -Math.cos(th), Math.sin(th)], [-inw + (b.armOut || 0) * 0.5, -Math.cos(fo), Math.sin(fo)]);
    }
    dress(ctx, f);
    if (pre) pre(f, ts[i]);
    forward(rig, f, fk);
    rig.legs.forEach((l, s) => { poseLeg(ctx, f, fk, s, legs[s].a, legs[s].pole, legs[s].q); f.c[s] = legs[s].on ? 1 : 0; });
    toeBend(ctx, f, fk);
    return f;
  });
  return { frames, fps: 1 / dt, dur: to - from };
}

// Two-bone IK with the knee bending about `axis` (the leg's left).
function poseLeg(ctx, f, fk, s, target, axis, fq) {
  const { rig } = ctx, l = rig.legs[s], C = ctx.limbs[s];
  const h = Array.from(fk.gp.subarray(l.th * 3, l.th * 3 + 3));
  let d = sub(target, h); const dist = clamp(len(d), 0.2, l.reach * 0.998); d = norm(d);
  const p = norm(cross(d, axis));
  const al = (l.l1 ** 2 - l.l2 ** 2 + dist ** 2) / (2 * dist), o = Math.sqrt(Math.max(0, l.l1 ** 2 - al ** 2));
  const k = add(h, add(mulv(d, al), mulv(p, o))), e = add(h, mulv(d, dist));
  const hinge = norm(cross(p, d));
  const G1 = qmul2(frameYX(norm(sub(k, h)), hinge), C.legU), G2 = qmul2(frameYX(norm(sub(e, k)), hinge), C.legF);
  const pel = Array.from(fk.gq.subarray(4, 8));
  f.q.set(qmul2(qinv(pel), G1), l.th * 4); f.q.set(qmul2(qinv(G1), G2), l.ca * 4); f.q.set(qmul2(qinv(G2), fq), l.ft * 4);
  for (const i of [l.th, l.ca, l.ft, l.ba]) forwardBone(rig, f.q, fk, i);
}

const fromTo = (a, b) => { const q = [0, 0, 0, 1]; qfromto(q, 0, ...norm(a), ...norm(b)); return q; };
// Softens the reversal of the knee where a leg leaves or meets the turf. Near
// the ground the change is taken up by rolling the foot about its ball.
function roundKnees(rig, raw, off, dt, loop) {
  const sigma = 0.014 / dt;
  rig.legs.forEach((l, s) => {
    const A2 = l.l1 ** 2 + l.l2 ** 2, B2 = 2 * l.l1 * l.l2;
    const kn = raw.map(({ b, legs }) => Math.acos(clamp((len(sub(legs[s].a, b.hips[s])) ** 2 - A2) / B2, -1, 1)));
    const sm = blur(kn, sigma, true, loop);
    raw.forEach(({ b, legs }, i) => {
      const g = legs[s], h = b.hips[s], edge = g.on ? 0 : Math.min(g.u, 1 - g.u), k = 1 - smooth(0.02, 0.15, edge);
      const goal = add(h, mulv(norm(sub(g.a, h)), Math.sqrt(A2 + B2 * Math.cos(lerp(sm[i], kn[i], smooth(0.1, 0.3, edge))))));
      const o = rot(g.q, off[s]), ball = add(g.a, o), fl = len(o);
      let o1 = sub(ball, goal);
      o1[1] = Math.min(o1[1], (ball[1] - (l.ankleH - 0.005)) * len(o1) / fl);
      let R = fromTo(o, o1); const ang = 2 * Math.acos(clamp(R[3], -1, 1));
      R = slerp([0, 0, 0, 1], R, k * Math.min(1, 0.3 / (ang || 1)));
      g.q = qmul2(R, g.q); g.a = mix(goal, sub(ball, rot(g.q, off[s])), k);
    });
  });
}
