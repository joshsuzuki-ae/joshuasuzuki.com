// Retargets BVH joint tracks onto the characters rig.
// A clip here is an array of frames { q, p, c, root:[x,z,yaw] } in rig space
// around a smoothed ground root. yaw: rotation about +Y, 0 faces +Z.
import { add, sub, mulv, dot, cross, len, norm, mix } from "./bvh.mjs";
import { qmul, qinvmul, qmulinv, qrot, qbasis, qnlerp, qfromto, qaxis, qlog, qexp, qnorm, wrap, clamp, smooth } from "../math.js";
import { NB, B, PARENT, makePose, makeFK, forward, solveLeg, mirrorOf, rotateGlobal } from "../rig.js";
import { sampleGlb } from "./common.mjs";

export const UP = [0, 1, 0];
const Q = () => [0, 0, 0, 1];
export const qmul2 = (a, b) => { const o = Q(); qmul(o, 0, a, 0, b, 0); return o; };
export const qinv = (a) => [-a[0], -a[1], -a[2], a[3]];
export const rot = (q, v) => { const o = [0, 0, 0]; qrot(o, 0, q, 0, ...v); return o; };
export const slerp = (a, b, t) => { const o = Q(); qnlerp(o, 0, a, 0, b, 0, t); return o; };
export const yawQ = (a) => { const o = Q(); qaxis(o, 0, 0, 1, 0, a); return o; };
export const axQ = (ax, a) => { const o = Q(); qaxis(o, 0, ...ax, a); return o; };
export const getQ = (p, i) => Array.from(p.q.subarray(i * 4, i * 4 + 4));
export const at3 = (fp, i) => [fp.gp[i * 3], fp.gp[i * 3 + 1], fp.gp[i * 3 + 2]];
export const gq = (fk, i) => Array.from(fk.gq.subarray(i * 4, i * 4 + 4));
export const flat = (v) => norm([v[0], 0, v[2]]);
export const clone = (f) => ({ q: Float32Array.from(f.q), p: Float32Array.from(f.p), c: Float32Array.from(f.c), root: f.root ? [...f.root] : [0, 0, 0] });

// Frame with X along `x` and Y as near `y` as possible.
export function frameXY(x, y) { const X = norm(x), Z = norm(cross(X, y)), Y = cross(Z, X), o = Q(); qbasis(o, 0, ...X, ...Y, ...Z); return o; }
// Frame with Y along `y` and X as near `x` as possible.
export function frameYX(y, x) { const Y = norm(y), Z = norm(cross(x, Y)), X = cross(Y, Z), o = Q(); qbasis(o, 0, ...X, ...Y, ...Z); return o; }

// Gaussian smoothing of a scalar series with linear extrapolation at the ends.
export function blur(a, sigma, extrapolate = false, loop = false) {
  const n = a.length, R = Math.ceil(sigma * 3), w = [];
  for (let k = -R; k <= R; k++) w.push(Math.exp((-k * k) / (2 * sigma * sigma)));
  const W = w.reduce((s, v) => s + v, 0);
  const m = Math.min(n - 1, 10);
  const s0 = extrapolate ? (a[m] - a[0]) / m : 0, s1 = extrapolate ? (a[n - 1] - a[n - 1 - m]) / m : 0;
  const get = (i) => (loop ? a[((i % n) + n) % n] : i < 0 ? a[0] + s0 * i : i >= n ? a[n - 1] + s1 * (i - n + 1) : a[i]);
  return a.map((_, i) => { let s = 0; for (let k = -R; k <= R; k++) s += w[k + R] * get(i + k); return s / W; });
}
export function pct(a, p) { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; }

// Setup derived from the reference clips: hand pose and a fitted pad driver.
export function makeCtx(rig, clips) {
  const ref = sampleGlb(clips.run, rig, 0);
  // pad = M * [log(upperarm), 1], fitted on the left side over all clips.
  const A = Array.from({ length: 4 }, () => [0, 0, 0, 0]), Bm = Array.from({ length: 3 }, () => [0, 0, 0, 0]);
  for (const c of Object.values(clips)) for (let t = 0; t < c.duration; t += 0.1) {
    const p = sampleGlb(c, rig, t), u = [0, 0, 0], d = [0, 0, 0];
    qlog(u, 0, p.q, B.upperarm_l * 4); qlog(d, 0, p.q, B.pad_l * 4);
    const x = [...u, 1];
    for (let i = 0; i < 4; i++) { for (let j = 0; j < 4; j++) A[i][j] += x[i] * x[j]; for (let j = 0; j < 3; j++) Bm[j][i] += d[j] * x[i]; }
  }
  for (let i = 0; i < 4; i++) A[i][i] += 1;
  const M = A.map((r, i) => [...r, Bm[0][i], Bm[1][i], Bm[2][i]]);
  for (let i = 0; i < 4; i++) {
    const d = M[i][i];
    for (let j = 0; j < 7; j++) M[i][j] /= d;
    for (let k = 0; k < 4; k++) if (k !== i) { const f = M[k][i]; for (let j = 0; j < 7; j++) M[k][j] -= f * M[i][j]; }
  }
  const ctx = { rig, clips, ref, pad: (a) => { const x = [...a, 1]; return [4, 5, 6].map((j) => x.reduce((s, v, i) => s + v * M[i][j], 0)); } };
  const r = (i) => Array.from(rig.rest.subarray(i * 3, i * 3 + 3));
  ctx.limbs = rig.arms.map((a, s) => {
    const l = rig.legs[s];
    const u = norm(r(a.lo)), f = norm(r(a.ha)), t = norm(r(l.ca)), sh = norm(r(l.ft)), ft = norm(r(l.ba));
    const hinge = norm(cross(u, f));
    return { u, f, hinge, armU: qinv(frameYX(u, hinge)), armF: qinv(frameYX(f, hinge)), legU: qinv(frameYX(t, [1, 0, 0])), legF: qinv(frameYX(sh, [1, 0, 0])), foot: qinv(frameYX(ft, UP)), ft };
  });
  ctx.torsoRest = Math.atan2(rig.world[B.upperarm_l * 3 + 2] - rig.world[B.thigh_l * 3 + 2], rig.world[B.upperarm_l * 3 + 1] - rig.world[B.thigh_l * 3 + 1]);
  return ctx;
}
export function dress(ctx, p) {
  ctx.rig.arms.forEach((a, s) => {
    p.q.set(getQ(ctx.ref, a.ha), a.ha * 4); p.q.set(getQ(ctx.ref, a.fi), a.fi * 4);
    setPad(ctx, p, s);
  });
}
export function setPad(ctx, p, s) {
  const a = ctx.rig.arms[s], u = [0, 0, 0];
  qlog(u, 0, p.q, a.up * 4);
  if (s) { u[1] = -u[1]; u[2] = -u[2]; }
  const d = ctx.pad(u);
  if (s) { d[1] = -d[1]; d[2] = -d[2]; }
  qexp(p.q, a.pad * 4, ...d);
}

export const torsoLean = (r) => {
  const c = mix(r.lh, r.rh, 0.5), s = mix(r.ls, r.rs, 0.5), L = norm(sub(r.lh, r.rh)), f = norm(cross(L, UP)), u = sub(s, c);
  return Math.atan2(dot(u, f), u[1]);
};

// Contact detection on the source track.
function contacts(F, speeds) {
  const n = F.length;
  return ["l", "r"].map((s) => {
    const T = pct(F.map((r) => r[s + "t"][1]), 0.05), A = pct(F.map((r) => r[s + "a"][1]), 0.05);
    let c = F.map((r, i) => {
      const a = F[Math.max(0, i - 1)], b = F[Math.min(n - 1, i + 1)], k = 60 / (Math.min(n - 1, i + 1) - Math.max(0, i - 1));
      const vt = len(sub(b[s + "t"], a[s + "t"])) * k, va = len(sub(b[s + "a"], a[s + "a"])) * k;
      const lim = 0.6 + 0.18 * speeds[i];
      return (r[s + "t"][1] < T + 0.06 && vt < lim) || (r[s + "a"][1] < A + 0.06 && va < lim) ? 1 : 0;
    });
    return cleanContacts(c);
  });
}
export function cleanContacts(c, loop = false) {
  const n = c.length, o = [...c], g = (i) => (loop ? o[((i % n) + n) % n] : o[clamp(i, 0, n - 1)]);
  for (let pass = 0; pass < 2; pass++) for (const v of [0, 1]) for (let i = loop ? 0 : 1; i < n; i++) {
    if (g(i) === v && g(i - 1) !== v) { let k = 1; while (k < 4 && g(i + k) === v) k++; if (k < 3 && (loop || i + k < n)) for (let m = 0; m < k; m++) o[(i + m) % n] = 1 - v; }
  }
  return o;
}

// opts.neutral: the subject's standing torso lean (radians).
export function retarget(ctx, F, opts = {}) {
  const { rig } = ctx, n = F.length;
  const C = F.map((r) => mix(r.lh, r.rh, 0.5));
  // Heading: blend hips and shoulders.
  const raw = F.map((r) => { const L = add(norm(sub(r.lh, r.rh)), norm(sub(r.ls, r.rs))), f = cross(L, UP); return Math.atan2(f[0], f[2]); });
  for (let i = 1; i < n; i++) raw[i] = raw[i - 1] + wrap(raw[i] - raw[i - 1]);
  const rx = blur(C.map((c) => c[0]), 9, true), rz = blur(C.map((c) => c[2]), 9, true), ry = blur(raw, 10, true);
  const speeds = F.map((_, i) => { const a = Math.max(0, i - 3), b = Math.min(n - 1, i + 3); return (Math.hypot(rx[b] - rx[a], rz[b] - rz[a]) * 60) / (b - a); });
  const con = contacts(F, speeds);
  // Floor and flat-foot calibration.
  const footPitch = (r, s) => { const d = sub(r[s + "t"], r[s + "a"]); return Math.atan2(-d[1], Math.hypot(d[0], d[2])); };
  const cal = ["l", "r"].map((s, k) => {
    const ps = F.filter((_, i) => con[k][i]).map((r) => footPitch(r, s));
    return ps.length > 3 ? pct(ps, 0.2) : 0.35;
  });
  const flatPitch = (cal[0] + cal[1]) / 2;
  const neutral = opts.neutral ?? 0;

  const world = [];
  for (let i = 0; i < n; i++) {
    const r = F[i], G = Array.from({ length: NB }, Q), inv = yawQ(-ry[i]);
    const R = {};
    for (const k in r) R[k] = k.length === 2 || k === "neck" || k === "head" ? rot(inv, [r[k][0] - rx[i], r[k][1], r[k][2] - rz[i]]) : rot(inv, norm(r[k]));
    const c = mix(R.lh, R.rh, 0.5), s = mix(R.ls, R.rs, 0.5);
    const hipL = norm(sub(R.lh, R.rh)), shL = norm(sub(R.ls, R.rs));
    let torso = frameXY(shL, sub(s, c));
    torso = qmul2(torso, axQ([1, 0, 0], -neutral + (opts.leanAdd || 0)));
    // Measured torso pitch (+ forward).
    const up = rot(torso, UP), tf = flat(rot(torso, [0, 0, 1]));
    const pitch = Math.atan2(dot(up, tf), up[1]);
    const leanDir = [up[0], 0, up[2]];
    // Pelvis follows part of the lean.
    let pu = add(mulv(leanDir, 0.55), [0, 1, 0]);
    G[1] = frameXY(mix(flat(hipL), hipL, 0.6), pu);
    // Chest bends a little more so that neck lands near the measured line.
    const chest = qmul2(torso, axQ([1, 0, 0], clamp(pitch, -0.3, 1) * 0.18));
    // Damp extreme twist between hips and chest.
    G[2] = slerp(G[1], chest, 0.4); G[3] = slerp(G[1], chest, 0.75); G[4] = chest;
    // Head: stays near level and looks mostly with the chest.
    const hf = flat(rot(chest, [0, 0, 1]));
    const level = qmul2(yawQ(Math.atan2(hf[0], hf[2])), axQ([1, 0, 0], 0.08));
    G[6] = slerp(level, chest, 0.22);
    G[5] = slerp(chest, G[6], 0.45);
    const P = makePose();
    for (let k = 1; k <= 6; k++) qinvmul(P.q, k * 4, G[PARENT[k]] || Q(), 0, G[k], 0);
    P.p.set([c[0], c[1] + 0.007, c[2]]);
    ["l", "r"].forEach((sd, k) => {
      const L = ctx.limbs[k], a = rig.arms[k], l = rig.legs[k];
      const u = norm(sub(R[sd + "e"], R[sd + "s"])), f = norm(sub(R[sd + "w"], R[sd + "e"]));
      let h = cross(u, f);
      const bend = len(h);
      const dflt = norm(cross(u, rot(chest, [0, 0.2, 1])));
      h = norm(add(mulv(dflt, 0.15 * (1 - smooth(0.1, 0.5, bend)) + 0.02), h));
      G[a.cl] = G[4];
      G[a.up] = qmul2(frameYX(u, h), L.armU); G[a.lo] = qmul2(frameYX(f, h), L.armF);
      qinvmul(P.q, a.up * 4, G[4], 0, G[a.up], 0); qinvmul(P.q, a.lo * 4, G[a.up], 0, G[a.lo], 0);
      // Leg
      const t = norm(sub(R[sd + "k"], R[sd + "h"])), sh = norm(sub(R[sd + "a"], R[sd + "k"]));
      let kn = cross(t, sh);
      const toe = sub(R[sd + "t"], R[sd + "a"]), td = norm(toe);
      const kl = len(kn);
      const hint = norm(mix(hipL, norm(cross(td, UP)), 0.4));
      kn = norm(add(kn, mulv(hint, 0.25 + 0.3 * (1 - smooth(0.1, 0.4, kl)))));
      G[l.th] = qmul2(frameYX(t, kn), L.legU); G[l.ca] = qmul2(frameYX(sh, kn), L.legF);
      qinvmul(P.q, l.th * 4, G[1], 0, G[l.th], 0); qinvmul(P.q, l.ca * 4, G[l.th], 0, G[l.ca], 0);
      // Foot: calibrate pitch, keep roll square.
      const restP = Math.asin(-L.ft[1]);
      let fside = cross(td, UP);
      fside = len(fside) < 0.3 ? norm(add(fside, mulv(kn, 0.3))) : fside;
      fside = norm(add(fside, mulv(kn, 0.15)));
      const fperp = norm(sub(fside, mulv(td, dot(fside, td))));
      const td2 = rot(axQ(fperp, flatPitch - restP), td);
      const fu = norm(cross(td2, fperp));
      // Keep the foot within a plausible range of the shin.
      let F1 = qmul2(frameYX(td2, fu), L.foot);
      let loc = qmul2(qinv(G[l.ca]), F1);
      const e = [0, 0, 0]; qlog(e, 0, loc, 0);
      e[0] = clamp(e[0], -0.6, 0.9); e[1] = clamp(e[1], -0.5, 0.5); e[2] = clamp(e[2], -0.35, 0.35);
      qexp(P.q, l.ft * 4, ...e);
      P.c[k] = con[k][i];
    });
    dress(ctx, P);
    world.push({ ...P, root: [rx[i], rz[i], ry[i]] });
  }
  // Put the floor at zero.
  const fk = makeFK(), lows = [];
  world.forEach((f, i) => { forward(rig, f, fk); rig.legs.forEach((l, k) => { if (f.c[k]) lows.push(Math.min(fk.gp[l.ft * 3 + 1] - l.ankleH, fk.gp[l.ba * 3 + 1] - l.ballH)); }); });
  const fl = lows.length ? pct(lows, 0.3) : 0;
  for (const f of world) { f.p[1] -= fl; toeBend(ctx, f); }
  return world;
}

// Folds the toes flat when the ball of the foot is down and the heel is up.
export function toeBend(ctx, f, fk = makeFK()) {
  forward(ctx.rig, f, fk);
  for (const l of ctx.rig.legs) {
    const d = rot(gq(fk, l.ft), [0, 0, 1]);
    const pitch = Math.asin(clamp(-d[1], -1, 1));
    const near = 1 - smooth(0.04, 0.14, fk.gp[l.ba * 3 + 1]);
    qaxis(f.q, l.ba * 4, 1, 0, 0, -clamp(pitch, 0, 0.9) * near);
  }
}

export function mirrorFrame(f) {
  const o = clone(f);
  for (let i = 0; i < NB; i++) { const j = mirrorOf(i); o.q[j * 4] = f.q[i * 4]; o.q[j * 4 + 1] = -f.q[i * 4 + 1]; o.q[j * 4 + 2] = -f.q[i * 4 + 2]; o.q[j * 4 + 3] = f.q[i * 4 + 3]; }
  o.q.set(f.q.subarray(108, 112), 108);
  o.p[0] = -f.p[0]; o.c[0] = f.c[1]; o.c[1] = f.c[0]; o.root = [-f.root[0], f.root[1], -f.root[2]];
  return o;
}
