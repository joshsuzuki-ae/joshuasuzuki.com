// Turns retargeted takes into clean, stylable locomotion cycles.
import { add, sub, mulv, dot, cross, len, norm, mix } from "./bvh.mjs";
import { clamp, smooth, wrap, lerp, qmul, qinvmul, qlog, qexp, qnorm, qfromto } from "../math.js";
import { NB, B, PARENT, makeFK, forward, solveLeg, rotateGlobal } from "../rig.js";
import { clone, getQ, at3, gq, slerp, qmul2, qinv, rot, yawQ, axQ, blur, mirrorFrame, toeBend, setPad, frameYX, frameXY, cleanContacts, flat, UP } from "./retarget.mjs";

const fkA = makeFK();
const KEYS = [B.foot_l, B.foot_r, B.calf_l, B.calf_r, B.hand_l, B.hand_r, B.lowerarm_l, B.lowerarm_r, B.head];
export const feat = (rig, f) => { const k = forward(rig, f, fkA); return KEYS.flatMap((i) => at3(k, i)); };
const fdist = (a, b) => a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0);

export function lerpFrame(a, b, t) {
  const o = clone(a);
  for (let i = 0; i < NB; i++) o.q.set(slerp(getQ(a, i), getQ(b, i), t), i * 4);
  for (let k = 0; k < 3; k++) { o.p[k] = lerp(a.p[k], b.p[k], t); o.root[k] = lerp(a.root[k], b.root[k], t); }
  o.c[0] = lerp(a.c[0], b.c[0], t); o.c[1] = lerp(a.c[1], b.c[1], t);
  return o;
}
// Resample a closed loop to n frames.
export function resampleLoop(F, n) {
  return Array.from({ length: n }, (_, i) => { const x = (i / n) * F.length, k = Math.floor(x); return lerpFrame(F[k % F.length], F[(k + 1) % F.length], x - k); });
}
export function setRootYaw(f, yaw) {
  // Re-express the pose in a root frame with another yaw.
  const R = yawQ(f.root[2] - yaw);
  f.q.set(qmul2(R, getQ(f, 1)), 4);
  f.p.set(rot(R, Array.from(f.p)));
  f.root[2] = yaw;
}

// Finds the most repeatable period inside [from, to].
export function findLoop(rig, F, { min = 26, max = 80, from = 0, to = F.length - 1 } = {}) {
  const X = F.map((f) => feat(rig, f));
  let best = null;
  max = Math.min(max, to - from - 2);
  for (let P = min; P <= max; P++) for (let s = from + 1; s + P + 1 <= to; s++) {
    const e = fdist(X[s], X[s + P]) + fdist(X[s - 1], X[s + P - 1]) + fdist(X[s + 1], X[s + P + 1]);
    if (!best || e < best.e) best = { e, s, P };
  }
  return best;
}

// heading: direction of travel relative to facing (rig yaw, +left).
export function makeLoop(ctx, F, { s, P }, heading = 0) {
  const a = F[s].root, b = F[s + P].root;
  const dir = Math.atan2(b[0] - a[0], b[1] - a[1]), speed = (Math.hypot(b[0] - a[0], b[1] - a[1]) * 60) / P;
  const G = F.slice(s, s + P + 1).map((f, i) => {
    const o = clone(f);
    // Straighten: remove the deviation of the root from a straight, even path.
    const t = i / P, lx = lerp(a[0], b[0], t) - o.root[0], lz = lerp(a[1], b[1], t) - o.root[1];
    const R = yawQ(-o.root[2]);
    const d = rot(R, [lx, 0, lz]);
    o.p[0] -= d[0]; o.p[2] -= d[2];
    setRootYaw(o, dir - heading);
    return o;
  });
  const out = closeLoop(G);
  center(out);
  return { frames: out, dur: P / 60, speed, heading };
}
// G has n+1 frames; spreads the mismatch between last and first.
export function closeLoop(G) {
  const P = G.length - 1, out = G.slice(0, P).map(clone);
  for (let i = 1; i < NB; i++) {
    const e = [0, 0, 0], d = [0, 0, 0, 1], r = [0, 0, 0, 1];
    qinvmul(d, 0, G[P].q, i * 4, G[0].q, i * 4); qlog(e, 0, d, 0);
    for (let k = 0; k < P; k++) { const t = k / P - 0.5; qexp(r, 0, e[0] * t, e[1] * t, e[2] * t); qmul(out[k].q, i * 4, out[k].q, i * 4, r, 0); }
  }
  for (let c = 0; c < 3; c++) { const e = G[0].p[c] - G[P].p[c]; for (let k = 0; k < P; k++) out[k].p[c] += e * (k / P - 0.5); }
  return out;
}
function center(F) { for (const c of [0, 2]) { const m = F.reduce((s, f) => s + f.p[c], 0) / F.length; for (const f of F) f.p[c] -= m; } }

// A half cycle completed with its own mirror image, for takes too short
// to hold a clean full cycle.
export function makeHalfLoop(ctx, F, heading = 0, { min = 14, max = 30, from = 0, to = F.length - 1 } = {}) {
  let best = null;
  const prep = (s, P) => {
    const a = F[s].root, b = F[s + P].root, dir = Math.atan2(b[0] - a[0], b[1] - a[1]);
    return F.slice(s, s + P + 1).map((f, i) => {
      const o = clone(f), t = i / P;
      const d = rot(yawQ(-o.root[2]), [lerp(a[0], b[0], t) - o.root[0], 0, lerp(a[1], b[1], t) - o.root[1]]);
      o.p[0] -= d[0]; o.p[2] -= d[2];
      setRootYaw(o, dir - heading);
      return o;
    });
  };
  for (let P = min; P <= max; P++) for (let s = from; s + P <= to; s++) {
    const G = prep(s, P), e = fdist(feat(ctx.rig, mirrorFrame(G[0])), feat(ctx.rig, G[P]));
    if (!best || e < best.e) best = { e, s, P };
  }
  const G = prep(best.s, best.P), { s, P } = best;
  const full = [...G.slice(0, P), ...G.slice(0, P).map(mirrorFrame)];
  // Spread the seam error over each half.
  const seamFix = (H, next) => {
    for (let b = 1; b < NB; b++) {
      const e = [0, 0, 0], d = [0, 0, 0, 1], r = [0, 0, 0, 1];
      qinvmul(d, 0, next.q, b * 4, H.nq, b * 4); qlog(e, 0, d, 0);
      H.forEach((f, k) => { const t = k / P - 0.5; qexp(r, 0, e[0] * t, e[1] * t, e[2] * t); qmul(f.q, b * 4, f.q, b * 4, r, 0); });
    }
    for (let m = 0; m < 3; m++) { const e = H.np[m] - next.p[m]; H.forEach((f, k) => (f.p[m] += e * (k / P - 0.5))); }
  };
  const H1 = full.slice(0, P).map(clone), first = mirrorFrame(G[0]);
  H1.nq = first.q; H1.np = first.p;
  seamFix(H1, G[P]);
  // That shifted H1[0] back and its end forward; the mirror matches.
  const out = [...H1, ...H1.map(mirrorFrame)];
  const a = F[s].root, b = F[s + P].root;
  center(out);
  return { frames: out, dur: (2 * P) / 60, speed: (Math.hypot(b[0] - a[0], b[1] - a[1]) * 60) / P, heading, err: best.e, at: best };
}

export function symmetrize(c, w = 0.5) {
  const P = c.frames.length;
  if (P % 2) c.frames = resampleLoop(c.frames, P + 1);
  return mirrorAvg(c, w);
}
function mirrorAvg(c, w) {
  const P = c.frames.length, M = c.frames.map(mirrorFrame);
  c.frames = c.frames.map((f, i) => { const o = lerpFrame(f, M[(i + P / 2) % P], w); return o; });
  return c;
}

// Smooths a loop gently to remove capture noise.
export function smoothLoop(c, sigma = 1.0, bones = null) {
  const F = c.frames, P = F.length;
  const src = F.map(clone);
  for (let b = 1; b < NB; b++) {
    if (bones && !bones.includes(b)) continue;
    for (let i = 0; i < P; i++) {
      const ref = getQ(src[i], b), acc = [0, 0, 0, 0], R = Math.ceil(sigma * 2.5);
      for (let k = -R; k <= R; k++) {
        const q = getQ(src[(((i + k) % P) + P) % P], b);
        let w = Math.exp((-k * k) / (2 * sigma * sigma));
        if (q[0] * ref[0] + q[1] * ref[1] + q[2] * ref[2] + q[3] * ref[3] < 0) w = -w;
        for (let m = 0; m < 4; m++) acc[m] += q[m] * w;
      }
      qnorm(acc, 0); F[i].q.set(acc, b * 4);
    }
  }
  if (!bones) for (let m = 0; m < 3; m++) { const v = blur(F.map((f) => f.p[m]), sigma, false, true); F.forEach((f, i) => (f.p[m] = v[i])); }
  return c;
}

const vel = (c) => [Math.sin(c.heading) * c.speed, Math.cos(c.heading) * c.speed];

// Recomputes one contact window per foot from foot height and ground speed.
export function labelContacts(ctx, c, force = null) {
  const F = c.frames, P = F.length, dt = c.dur / P, [vx, vz] = vel(c);
  const K = F.map((f) => { forward(ctx.rig, f, fkA); return ctx.rig.legs.map((l) => [at3(fkA, l.ba), at3(fkA, l.ft)]); });
  const win = [];
  for (let s = 0; s < 2; s++) {
    const cost = F.map((_, i) => {
      const A = K[(i + P - 1) % P][s], Bn = K[(i + 1) % P][s];
      const gs = (j) => Math.hypot((Bn[j][0] - A[j][0]) / (2 * dt) + vx, (Bn[j][2] - A[j][2]) / (2 * dt) + vz);
      const h = Math.min(K[i][s][0][1] - 0.03, K[i][s][1][1] - 0.105);
      return Math.max(0, h) * 20 + Math.min(gs(0), gs(1)) / (1 + c.speed * 0.3);
    });
    const sm = blur(cost, 1.5, false, true);
    let lo = sm.indexOf(Math.min(...sm));
    let d = 0;
    const thr = sm[lo] + (c.thr || 1.6);
    let a = 0, b = 0;
    while (a + b < P * 0.7 && sm[(lo - a - 1 + P) % P] < thr) a++;
    while (a + b < P * 0.7 && sm[(lo + b + 1) % P] < thr) b++;
    win.push({ mid: lo + (b - a) / 2, len: a + b + 1 });
  }
  let L = force ? Math.round(force * P) : (win[0].len + win[1].len) / 2;
  L = clamp(L, P * 0.13, P * 0.68);
  if (Math.abs(c.heading) < 0.1 || Math.abs(Math.abs(c.heading) - Math.PI) < 0.1) {
    let diff = win[1].mid - win[0].mid; diff = ((diff % P) + P) % P;
    const m0 = win[0].mid + (diff - P / 2) / 2;
    win[0].mid = m0; win[1].mid = m0 + P / 2;
  }
  c.duty = L / P;
  c.wins = win.map((w) => [w.mid - L / 2, L]);
  applyWins(c);
  return c;
}
function applyWins(c) {
  const P = c.frames.length;
  c.frames.forEach((f, i) => { for (let s = 0; s < 2; s++) f.c[s] = (((i - c.wins[s][0] + 0.5) % P) + P) % P < c.wins[s][1] ? 1 : 0; });
}
// Phase 0 = left foot strike.
export function align(c) {
  const P = c.frames.length, sh = ((Math.round(c.wins[0][0]) % P) + P) % P;
  c.frames = [...c.frames.slice(sh), ...c.frames.slice(0, sh)];
  c.wins = c.wins.map(([a, l]) => [(((a - sh) % P) + P) % P, l]);
  if (c.wins[0][0] > P / 2) c.wins[0][0] -= P;
  applyWins(c);
  return c;
}

// Minimum height of a swinging foot `t` seconds from its nearest contact.
export const clearance = (t, speed) => (0.048 + 0.004 * Math.min(speed, 8)) * smooth(0, 0.09, t);

// Pins each stance foot to a straight line moving at exactly ground speed,
// blending the correction into the swing.
export function pinFeet(ctx, c, { width = null, shift = 0 } = {}) {
  const { rig } = ctx, F = c.frames, P = F.length, dt = c.dur / P, [vx, vz] = vel(c);
  const K = F.map((f) => forward(rig, f, makeFK()));
  const targets = F.map(() => []);
  rig.legs.forEach((l, s) => {
    const [a, L] = c.wins[s];
    const idx = (i) => ((Math.round(i) % P) + P) % P;
    const off = K.map((k) => rot(gq(k, l.ft), Array.from(rig.rest.subarray(l.ba * 3, l.ba * 3 + 3))));
    const ball = K.map((k) => at3(k, l.ba));
    // Anchor averaged over the stance in the stance foot's own frame.
    let ax = 0, az = 0, n = 0;
    const at = (i) => { let u = (((i - a) % P) + P) % P; if (u > (L + P) / 2) u -= P; return u; };
    for (let j = 0; j <= L; j++) { const i = idx(a + j), u = at(i); ax += ball[i][0] + vx * u * dt; az += ball[i][2] + vz * u * dt; n++; }
    ax /= n; az /= n;
    const sx = width !== null ? (s ? -width : width) - ax : 0;
    const fx = Math.sin(c.heading), fz = Math.cos(c.heading);
    ax += sx + fx * shift; az += fz * shift;
    const floorAt = (i) => Math.max(l.ballH, l.ankleH + off[i][1] - 0.005);
    const corr = (i) => {
      const u = at(i), h = floorAt(i);
      return [ax - vx * u * dt - ball[i][0], h - ball[i][1], az - vz * u * dt - ball[i][2]];
    };
    const i0 = idx(Math.ceil(a - 1e-6)), i1 = idx(Math.floor(a + L));
    const c0 = corr(i0), c1 = corr(i1);
    for (let i = 0; i < P; i++) {
      const u = (((i - a) % P) + P) % P;
      let d;
      if (u <= L) d = corr(i);
      else { const t = (u - L) / (P - L); d = mix(c1, c0, t * t * (3 - 2 * t)); }
      let b = add(ball[i], d);
      if (u > L) {
        // Clear the turf promptly after toe-off and come down crisply.
        const edge = Math.min(u - L, P - u) * dt, clear = floorAt(i) + clearance(edge, c.speed);
        if (b[1] < clear) b[1] = clear;
      }
      targets[i][s] = [b[0] - off[i][0], b[1] - off[i][1], b[2] - off[i][2]];
    }
  });
  // Ease the swing path so knee and ankle do not snap.
  rig.legs.forEach((l, s) => {
    const [a, L] = c.wins[s], off = K.map((k) => rot(gq(k, l.ft), Array.from(rig.rest.subarray(l.ba * 3, l.ba * 3 + 3))));
    const sm = [0, 1, 2].map((m) => blur(targets.map((t) => t[s][m]), 0.022 / dt, false, true));
    for (let i = 0; i < P; i++) {
      const u = (((i - a) % P) + P) % P;
      if (u <= L) continue;
      const wgt = smooth(0, 0.05, Math.min(u - L, P - u) * dt);
      targets[i][s] = targets[i][s].map((v, m) => v + (sm[m][i] - v) * wgt);
      targets[i][s][1] = Math.max(targets[i][s][1], l.ankleH - 0.005, l.ballH - off[i][1]);
    }
  });
  fitLegs(ctx, F, K, targets, true);
  return c;
}

// Lowers the pelvis where legs would overextend, then solves IK.
export function fitLegs(ctx, F, K, targets, loop) {
  const { rig } = ctx;
  let drop = F.map((f, i) => {
    let d = 0;
    rig.legs.forEach((l, s) => {
      const h = at3(K[i], l.th), t = targets[i][s], r = l.reach * 0.985;
      const hz = Math.hypot(t[0] - h[0], t[2] - h[2]);
      const maxY = Math.sqrt(Math.max(0.05, r * r - hz * hz));
      if (f.c[s] > 0.5) d = Math.max(d, h[1] - t[1] - maxY);
    });
    return Math.min(d, 0.2);
  });
  const n = drop.length;
  const wide = drop.map((_, i) => { let m = 0; for (let k = -4; k <= 4; k++) m = Math.max(m, drop[loop ? (i + k + n) % n : clamp(i + k, 0, n - 1)]); return m; });
  drop = blur(wide, 3, false, loop);
  F.forEach((f, i) => {
    const fq = rig.legs.map((l) => gq(K[i], l.ft));
    f.p[1] -= drop[i];
    forward(rig, f, fkA);
    rig.legs.forEach((l, s) => solveLeg(rig, f, fkA, l, ...targets[i][s], 0, fq[s]));
    toeBend(ctx, f);
  });
}

// ---- Styling
export function meanLean(ctx, F) {
  let s = 0;
  for (const f of F) { forward(ctx.rig, f, fkA); const v = rot(gq(fkA, 4), UP); s += Math.atan2(v[2], v[1]); }
  return s / F.length;
}
// Adds forward pitch to the torso, keeping the head level.
export function addLean(ctx, f, ang, roll = 0, twist = 0) {
  const { rig } = ctx;
  const k = forward(rig, f, fkA);
  const head = gq(k, 6);
  rotateGlobal(f, k, 2, qmul2(axQ([1, 0, 0], ang * 0.5), axQ([0, 0, 1], roll * 0.5)));
  rotateGlobal(f, k, 3, qmul2(axQ([1, 0, 0], ang * 0.35), axQ([0, 0, 1], roll * 0.5)));
  rotateGlobal(f, k, 4, qmul2(axQ([1, 0, 0], ang * 0.15), yawQ(twist)));
  forward(rig, f, k);
  const nh = qmul2(axQ([1, 0, 0], ang * 0.3), head);
  const neck = slerp(gq(k, 4), nh, 0.5);
  f.q.set(qmul2(qinv(gq(k, 4)), neck), 20);
  f.q.set(qmul2(qinv(neck), nh), 24);
}

// Styling pass over a labeled loop.
export function style(ctx, c, o = {}) {
  const { rig } = ctx;
  if (o.sym !== 0 && (Math.abs(c.heading) < 0.1 || Math.abs(Math.abs(c.heading) - Math.PI) < 0.1)) { symmetrize(c, o.sym ?? 0.5); labelContacts(ctx, c, o.duty); }
  if (o.duty) labelContacts(ctx, c, o.duty);
  align(c);
  const F = c.frames, P = F.length;
  // Normalize bob.
  const mh = F.reduce((s, f) => s + f.p[1], 0) / P;
  for (const f of F) { f.p[1] = mh + (f.p[1] - mh) * (o.bob ?? 1) + (o.drop || 0); f.p[0] *= o.sway ?? 0.8; }
  if (o.lean !== undefined) { const d = (o.lean * Math.PI) / 180 - meanLean(ctx, F); for (const f of F) addLean(ctx, f, d); }
  // Leg reshaping in Cartesian space.
  const fx = Math.sin(c.heading), fz = Math.cos(c.heading);
  const stretch = o.stretch || 1;
  const K = F.map((f) => forward(rig, f, makeFK()));
  const mh2 = F.reduce((s, f) => s + f.p[1], 0) / P;
  F.forEach((f, i) => {
    rig.legs.forEach((l, s) => {
      const an = at3(K[i], l.ft), fq = gq(K[i], l.ft);
      let along = an[0] * fx + an[2] * fz, side = an[0] * fz - an[2] * fx;
      const [a, L] = c.wins[s], u = (((i - a) % P) + P) % P;
      const sw = u > L ? (u - L) / (P - L) : -1;
      let y = an[1], extra = 0, extraY = 0;
      if (sw >= 0) {
        const bell = Math.sin(Math.PI * sw);
        // Heel recovery early in the swing, reach late in the swing.
        const bump = (a0, a1) => Math.sin(Math.PI * clamp((sw - a0) / (a1 - a0), 0, 1)) ** 2;
        const rec = (o.kick || 0) * bump(0, 0.7), reach = (o.reach || 0) * bump(0.3, 1);
        extraY = rec + (o.lift || 0) * bell * bell + (o.drive || 0) * 1.1 * bump(0.15, 0.95);
        extra = reach - rec * 0.4;
      }
      along = along * stretch + extra;
      if (o.narrow) side *= o.narrow;
      forward(rig, f, fkA);
      solveLeg(rig, f, fkA, l, along * fx + side * fz, y + extraY, along * fz - side * fx, 0, fq);
    });
  });
  c.speed *= stretch;
  if (o.rate) { c.speed *= o.rate; c.dur /= o.rate; }
  if (o.arms) pumpArms(ctx, c, o.arms);
  else if (o.armGain) gainArms(ctx, c, o.armGain);
  pinFeet(ctx, c, { width: o.width ?? null, shift: o.shift || 0 });
  return c;
}

// Amplifies the recorded arm swing around its mean.
export function gainArms(ctx, c, g) {
  for (const a of ctx.rig.arms) for (const b of [a.up, a.lo]) {
    const ref = getQ(c.frames[0], b);
    let m = [0, 0, 0, 0];
    for (const f of c.frames) { const q = getQ(f, b), w = q.reduce((s, v, i) => s + v * ref[i], 0) < 0 ? -1 : 1; q.forEach((v, i) => (m[i] += v * w)); }
    qnorm(m, 0);
    for (const f of c.frames) { const e = [0, 0, 0], d = [0, 0, 0, 1]; qlog(e, 0, qmul2(qinv(m), getQ(f, b)), 0); qexp(d, 0, e[0] * g, e[1] * g, e[2] * g); f.q.set(qmul2(m, d), b * 4); }
  }
  for (const f of c.frames) { setPad(ctx, f, 0); setPad(ctx, f, 1); }
}

// Sets one arm from chest-space directions (left-side convention: +x outward).
export function poseArm(ctx, f, s, u, fo, w = 1) {
  const a = ctx.rig.arms[s], L = ctx.limbs[s], sg = s ? -1 : 1;
  const U = norm([u[0] * sg, u[1], u[2]]), Fo = norm([fo[0] * sg, fo[1], fo[2]]);
  const h = norm(cross(U, Fo));
  const gu = qmul2(frameYX(U, h), L.armU), gf = qmul2(qinv(gu), qmul2(frameYX(Fo, h), L.armF));
  f.q.set(w >= 1 ? gu : slerp(getQ(f, a.up), gu, w), a.up * 4);
  f.q.set(w >= 1 ? gf : slerp(getQ(f, a.lo), gf, w), a.lo * 4);
  setPad(ctx, f, s);
}

// An athlete's arm pump, phased against the opposite leg.
// amp: swing half-angle in degrees; mix: blend with the recorded arms.
export function pumpArms(ctx, c, { amp = 45, bias = -8, elbow = 90, out = 0.2, inward = 0.25, mix: w = 1, lead = 0 }) {
  const { rig } = ctx, F = c.frames, P = F.length;
  const sig = [];
  // Phase of the legs: first harmonic of the left knee relative to the right.
  let re = 0, im = 0;
  F.forEach((f, i) => { forward(rig, f, fkA); const d = fkA.gp[B.calf_l * 3 + 2] - fkA.gp[B.calf_r * 3 + 2]; re += d * Math.cos((2 * Math.PI * i) / P); im += d * Math.sin((2 * Math.PI * i) / P); });
  const ph = Math.atan2(im, re), lean = meanLean(ctx, F);
  F.forEach((f, i) => {
    for (let s = 0; s < 2; s++) {
      const x = (2 * Math.PI * i) / P - ph + (s ? 0 : Math.PI) + lead;
      const sw = Math.cos(x), sw2 = Math.cos(x - 0.45);
      armAt(ctx, f, s, sw, sw2, { amp, bias, elbow, out, inward, mix: w }, lean);
    }
  });
}
export function armAt(ctx, f, s, sw, sw2, { amp = 45, bias = -8, elbow = 90, out = 0.2, inward = 0.25, mix: w = 1 }, lean) {
  const r = Math.PI / 180;
  // Angles measured from vertical in world, then expressed in chest space.
  const th = (bias + amp * sw) * r + lean;
  const bend = (elbow + 14 * sw2) * r;
  const fo = th + bend;
  const fwd = (sw + 1) / 2;
  poseArm(ctx, f, s, [out + 0.06 * (1 - fwd), -Math.cos(th), Math.sin(th)], [-inward * (0.4 + 0.9 * fwd) + 0.05, -Math.cos(fo), Math.sin(fo)], w);
}

// An authored defensive shuffle toward the left, built on the ready stance.
export function makeShuffle(ctx, base, { speed, dur, duty, hip, lift, width }) {
  const { rig } = ctx, P = 32, dt = dur / P;
  const c = { frames: [], dur, speed, heading: Math.PI / 2, duty, wins: [[0, duty * P], [P / 2, duty * P]] };
  for (let i = 0; i < P; i++) {
    const f = clone(base), ph = (2 * Math.PI * i) / P;
    const step = Math.cos(2 * ph - duty * 2 * Math.PI);
    f.p[0] = 0.03; f.p[1] = hip - 0.022 * step; f.p[2] = 0;
    forward(rig, f, fkA);
    rotateGlobal(f, fkA, 1, yawQ(0.18 + 0.06 * Math.sin(ph)));
    addLean(ctx, f, 0, -0.1 - 0.03 * Math.sin(ph), -0.12);
    forward(rig, f, fkA);
    rig.legs.forEach((l, s) => {
      const [a, L] = c.wins[s], u = (((i - a) % P) + P) % P, half = (speed * L * dt) / 2, cx = s ? -width : width;
      let x, y = 0.13, tilt = 0;
      if (u <= L) { x = cx + half - speed * u * dt; tilt = -0.25 * (x / 0.5); }
      else {
        const t = (u - L) / (P - L), m = -speed * (P - L) * dt * 0.6, t2 = t * t, t3 = t2 * t; // Hermite swing with carried velocity
        x = cx - half + 2 * half * (3 * t2 - 2 * t3) + m * (t3 - 2 * t2 + t) + m * (t3 - t2); y += lift * Math.sin(Math.PI * t) ** 1.2; tilt = -0.2 * (x / 0.5); }
      const fq = qmul2(yawQ((s ? -0.15 : 0.3) + 0.1), qmul2(axQ([0, 0, 1], tilt), axQ([1, 0, 0], 0.18)));
      solveLeg(rig, f, fkA, l, x, y, 0.02, s ? -0.25 : 0.35, fq);
    });
    const sw = Math.sin(ph);
    // Lead arm reaches out; trail arm counters.
    const k = clamp(speed / 2.6, 0.6, 1.1);
    poseArm(ctx, f, 0, [0.5 + 0.15 * sw * k, -0.8, 0.25 + 0.2 * sw * k], [0.15, -0.1 + 0.2 * sw, 1]);
    poseArm(ctx, f, 1, [0.4 - 0.12 * sw * k, -0.85, 0.3 - 0.25 * sw * k], [-0.15, 0.0 - 0.2 * sw, 1]);
    c.frames.push(f);
  }
  applyWins(c);
  pinFeet(ctx, c);
  return c;
}
