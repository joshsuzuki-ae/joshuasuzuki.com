// Builds the quarterback's body over his planted feet and mixes it with
// the pose beneath.
import { NB, P, Q, setQ, place, fkOf, setLeg, setArm, blend, copy, rebase, toWorld, toLocal } from "../../skeleton.js";
import { add, sub, mad, mix, len, norm, perp, get3, get4, put3, put4, ID, qi, qm, qv, qa, qs, between, UP, LEFT, FWD } from "../../vec.js";
import { clamp, lerp, wrap, damp } from "../../locomotion/math.js";
import { yawOf } from "../../twist.js";
import { readArms, mixArms } from "../passer/hands.js";

const leanQ = (l, share) => between(UP, norm([l[0] * share, 1, l[2] * share]));
const DOWN = [0, -1, 0];

// Where his feet stand in a pose, for taking over from it.
export function feetOf(m, fk, f = m.frame) {
  return m.sk.sides.map((S) => {
    const d = qv(Q(fk, S.foot), FWD), y = Math.atan2(d[0], d[2]), w = toWorld(f, add(P(fk, S.foot), qv(qa(UP, y), S.toeOff)));
    return [w[0], w[1], f.face + y, Math.max(0, P(fk, S.foot)[1] - S.ankle)];
  });
}

// B: { hip, chest, head (world headings), nod, h (share of standing),
//      lx, ly (lean, world), ox, oy (hips off his spot, world) }.
export function buildBody(G, m, B, dt, first) {
  const { sk, frame: f } = m, o = G.pose, g = G.fk, S2 = G.feet;
  for (let i = 0; i < NB * 4; i++) o.q[i] = i % 4 === 3 ? 1 : 0;
  const hipY = wrap(B.hip - f.face), tw = clamp(wrap(B.chest - B.hip), -1.2, 1.2);
  const c = Math.cos(f.face), s = Math.sin(f.face);
  const l = [-B.lx * s + B.ly * c, 0, B.lx * c + B.ly * s];

  const feet = S2.f.map((ft, i) => {
    // The foot turns and tips about its ball.
    const S = sk.sides[i], toe = toLocal(f, [ft.x, ft.y, 0]), yq = qa(UP, wrap(ft.yaw - f.face)), fq = qm(yq, qa(LEFT, ft.heel));
    toe[1] = S.ankle + S.toeOff[1] + ft.lift;
    return { a: sub(toe, qv(fq, S.toeOff)), fq, tq: qm(yq, qa(LEFT, ft.heel * 0.6 * clamp(ft.lift / 0.05, 0, 1))) };
  });

  const pel = toLocal(f, [f.x + B.ox, f.y + B.oy, 0]);
  const pq = qm(leanQ(l, 0.45), qa(UP, hipY));
  const H0 = sk.rig.world[4], reach = sk.sides[0].leg.reach;
  let h = B.h * H0, need = h;
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], ft = S2.f[i], hp = add(pel, qv(pq, get3(sk.rest, S.leg.a * 3))), a = feet[i].a;
    const d = Math.hypot(a[0] - hp[0], a[2] - hp[2]), R = reach * 0.975, top = a[1] + Math.sqrt(Math.max(0.2, R * R - d * d)) - hp[1];
    const w = ft.up ? clamp(1 - Math.sin(Math.PI * ft.u) * 1.6, 0, 1) : 1;
    need = Math.min(need, lerp(h, top, w));
  }
  const drop = clamp(h - need, 0, 0.1);
  G.sink = first ? drop : G.sink + (drop - G.sink) * damp(drop > G.sink ? 0.03 : 0.07, dt);
  h -= G.sink;
  put3(o.p, 0, [pel[0], h, pel[2]]); put4(o.q, 4, pq);
  o.c[0] = S2.f[0].up ? 0 : 1; o.c[1] = S2.f[1].up ? 0 : 1;
  fkOf(sk, o, g);
  const put = (b, q) => { place(sk, o, g, b); setQ(sk, o, g, b, q); };
  put(2, qm(leanQ(l, 0.8), qa(UP, hipY + tw * 0.3)));
  put(3, qm(leanQ(l, 1.1), qa(UP, hipY + tw * 0.65)));
  const cq = qm(leanQ(l, 1.15), qa(UP, hipY + tw));
  put(4, cq);
  const hd = clamp(wrap(B.head - B.hip - tw), -1.35, 1.35);
  const hq = qm(qa(UP, hipY + tw + hd), qa(LEFT, B.nod));
  put(5, qs(cq, hq, 0.5)); put(6, hq);
  for (const b of [7, 8, 17, 18, 12, 22]) place(sk, o, g, b);

  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], ft = S2.f[i], A = feet[i], hp = P(g, S.leg.a);
    let a = A.a;
    const d = sub(a, hp), n = len(d), max = reach * 0.985;
    if (n > max) {
      const r0 = Math.hypot(d[0], d[2]) || 1;
      const q = Math.sqrt(Math.max(0, max * max - d[1] * d[1])) / r0;
      a = [hp[0] + d[0] * q, a[1], hp[2] + d[2] * q];
      if (!ft.up) { const w0 = toWorld(f, A.a), w1 = toWorld(f, a); ft.x += w1[0] - w0[0]; ft.y += w1[1] - w0[1]; }
    }
    let k = B.hip + clamp(wrap(ft.yaw - B.hip), -1, 1) * 0.6 + S.sg * 0.15;
    if (!first) k = G.knees[i] + clamp(wrap(k - G.knees[i]), -10 * dt, 10 * dt);
    G.knees[i] = k;
    const dir = norm(sub(a, hp), DOWN), p = [Math.sin(k - f.face), 0.15, Math.cos(k - f.face)];
    setLeg(sk, o, g, i, a, norm(perp(p, dir), p), A.fq, A.tq, 0.03);
  }
  // Arms hang ready; the hands are laid on later.
  const A = sk.sides[0].arm, L = A.lu + A.ll, mid = mix(P(g, 8), P(g, 18), 0.5);
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i];
    setArm(sk, o, g, i, add(mid, qv(cq, [S.sg * 0.2 * L, -0.6 * L, 0.5 * L])), qv(cq, [S.sg * 0.6, -0.8, -0.1]));
  }
  put3(o.s, 0, sk.socket);
  fkOf(sk, o, g);
}

// Notes how the pose he was last shown in differs from the one just built.
export function takeOver(G, m, over) {
  const A = rebase(copy(G.tmp, m.prev), m.before, m.frame), o = G.pose;
  const T = { t: 0, over, q: [], p: sub(get3(A.p, 0), get3(o.p, 0)) };
  for (let b = 1; b < 27; b++) T.q[b] = qm(get4(A.q, b * 4), qi(get4(o.q, b * 4)));
  G.took = T;
}
// Carries that difference off over G.pose.
export function carryOff(G, m, dt) {
  const T = G.took;
  if (!T) return;
  T.t += dt;
  const u = clamp(T.t / T.over, 0, 1), w = 1 - u * u * (3 - 2 * u);
  if (w <= 0) { G.took = null; return; }
  const o = G.pose;
  for (let b = 1; b < 27; b++) put4(o.q, b * 4, qm(qs(ID, T.q[b], w), get4(o.q, b * 4)));
  put3(o.p, 0, mad(get3(o.p, 0), T.p, w));
  fkOf(m.sk, o, G.fk);
}

// Lays `G.pose` over m.base by `w`.
// `keeps`: the way round chosen as the mix begins is held to.
export function mixBody(G, m, w, keeps = false) {
  const { sk, base, fk } = m;
  if (w >= 1) { G.mixed = NaN; copy(base, G.pose); fkOf(sk, base, fk); return; }
  const g = G.fk, A = copy(G.tmp, base);
  const under = readArms(sk, base, fk);
  const below = sk.sides.map((S) => [P(fk, S.foot), Q(fk, S.foot), Q(fk, S.toe), P(fk, S.leg.b), P(fk, S.leg.a)]);
  blend(base, A, G.pose, w);
  const a = get4(A.q, 4), b = get4(G.pose.q, 4), ya = yawOf(a);
  let d = wrap(yawOf(b) - ya);
  if (keeps) {
    if (Number.isFinite(G.mixed)) d = clamp(G.mixed + wrap(d - G.mixed), -4.2, 4.2);
    G.mixed = d;
  }
  put4(base.q, 4, qm(qa(UP, ya + d * w), qs(qm(qa(UP, -ya), a), qm(qa(UP, -ya - d), b), w)));
  fkOf(sk, base, fk);
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], B = below[i], to = P(g, S.foot), t = mix(B[0], to, w);
    t[1] += Math.min(0.1, Math.hypot(B[0][0] - to[0], B[0][2] - to[2]) * 0.4) * Math.sin(Math.PI * w);
    const pa = perp(sub(B[3], B[4]), norm(sub(B[0], B[4]))), H = P(g, S.leg.a), pb = perp(sub(P(g, S.leg.b), H), norm(sub(to, H)));
    const n = norm(sub(t, P(fk, S.leg.a)), DOWN), hint = qv(Q(fk, 1), [S.sg * 0.2, 0, 1]);
    setLeg(sk, base, fk, i, t, mad(mix(norm(pa, hint), norm(pb, hint), w), norm(perp(hint, n), hint), 0.4), qs(B[1], Q(g, S.foot), w), qs(B[2], Q(g, S.toe), w), 0.006);
  }
  mixArms(sk, base, fk, under, readArms(sk, G.pose, g), w);
}

// Sets the feet of the stepper beneath where these are, so that it goes on
// from them. Its feet are kept by the ankle.
export function handFeet(G, m, C, dt) {
  const k = m.frame.k, S2 = G.feet;
  for (let i = 0; i < 2; i++) {
    const F = S2.f[i], ft = C.feet[i], S = m.sk.sides[i];
    const at = (x, y, yaw) => { const c = Math.cos(yaw), s = Math.sin(yaw), l = S.toeOff[0] * k, f = S.toeOff[2] * k; return [x - f * c + l * s, y - f * s - l * c]; };
    const [x, y] = at(F.x, F.y, F.yaw);
    ft.vx = dt > 0 && G.handed ? (x - ft.x) / dt : 0; ft.vy = dt > 0 && G.handed ? (y - ft.y) / dt : 0;
    ft.px = ft.x; ft.py = ft.y;
    ft.x = x; ft.y = y; ft.yaw = wrap(F.yaw); ft.lift = Math.min(F.lift, 0.2); ft.heel = Math.min(F.heel, 0.6); ft.down = F.down;
    if (F.up) {
      const [tx, ty] = at(F.tx, F.ty, F.tyaw), u = Math.min(F.u, 0.8), e = u * u * (3 - 2 * u);
      // Backs out a start that puts the foot here at this point of the step.
      const sx = (x - tx * e) / (1 - e), sy = (y - ty * e) / (1 - e);
      ft.sw = { x: sx, y: sy, yaw: ft.yaw, l: ft.lift * 0.6, heel: ft.heel, u, dur: clamp(F.dur, 0.18, 0.28), h: Math.min(F.high, 0.14), to: null, tx, ty, tyaw: wrap(F.tyaw), set: true, by: [0, 0] };
    } else ft.sw = null;
  }
  C.lastLift = S2.last; C.sinceLift = S2.since; C.rest = 0; C.n = Math.max(C.n || 0, 2);
  if (Math.hypot(C.vx || 0, C.vy || 0) / k > 1) C.gait = 1;
  G.handed = true;
}

// Sits a man down into his knees over the feet he stands on and bows him
// forward, no further than `low` (share of standing height) and `bow`
// (radians off upright) where the pose beneath already has him there.
export function crouch(m, w, low, bow) {
  if (w <= 1e-3) return;
  const { sk, pose, fk } = m, H0 = sk.rig.world[4];
  const feet = sk.sides.map((S) => ({ p: P(fk, S.foot), q: Q(fk, S.foot), t: Q(fk, S.toe), k: P(fk, S.leg.b), h: P(fk, S.leg.a) }));
  const pel = P(fk, 1), neck = P(fk, 5), up = sub(neck, pel);
  const yaw = yawOf(Q(fk, 1)), fwd = [Math.sin(yaw), 0, Math.cos(yaw)], left = [fwd[2], 0, -fwd[0]];
  const has = Math.atan2(up[0] * fwd[0] + up[2] * fwd[2], up[1]);
  const drop = clamp(pose.p[1] - low * H0, 0, 0.2 * H0) * w, pitch = clamp(bow - has, 0, 0.6) * w;
  if (drop < 1e-4 && pitch < 1e-3) return;
  const back = -drop * 0.35;
  pose.p[0] += fwd[0] * back; pose.p[1] -= drop; pose.p[2] += fwd[2] * back;
  const was = [1, 2, 3, 4, 5, 6].map((b) => Q(fk, b));
  const share = [0.3, 0.6, 0.85, 1, 0.75, 0.4];
  for (let i = 0; i < 6; i++) setQ(sk, pose, fk, i + 1, qm(qa(left, pitch * share[i]), was[i]));
  fkOf(sk, pose, fk);
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], F = feet[i], n = norm(sub(F.p, F.h), DOWN);
    const bent = perp(sub(F.k, F.h), n), sure = clamp(len(bent) / 0.12, 0, 1);
    const hint = norm(perp(mad(fwd, left, S.sg * 0.25), n), fwd);
    setLeg(sk, pose, fk, i, F.p, norm(mix(hint, norm(bent, hint), 0.8 * sure), hint), F.q, F.t, 0.004);
  }
  fkOf(sk, pose, fk);
}
