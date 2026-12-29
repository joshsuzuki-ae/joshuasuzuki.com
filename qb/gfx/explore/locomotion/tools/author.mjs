// The authored clips: running cycles, acceleration out of the stance and
// planted cuts. Every clip carries its own footfalls.
import { clamp, smooth, lerp } from "../math.js";
import { NB, makeFK, forward } from "../rig.js";
import { sampleGlb } from "./common.mjs";
import { rot, gq, at3, clone, slerp, getQ } from "./retarget.mjs";
import { sub, cross, norm } from "./bvh.mjs";
import { meanLean } from "./cycle.mjs";
import { buildMotion, render, table, D } from "./gait.mjs";
import { velocities } from "./oneshot.mjs";
import { RUN, DRIVE, CUTS, STARTS } from "./params.mjs";

const span = (l, kn) => Math.sqrt(l.l1 ** 2 + l.l2 ** 2 + 2 * l.l1 * l.l2 * Math.cos(kn * D));

// A footfall whose mid-stance comes when the root is at (x, z), travelling
// along `dir` over `travel` yards while the foot is down.
function plant(x, z, dir, s, g, travel, { along = 0, side = 0, face = dir, ...o }) {
  const fx = Math.sin(dir), fz = Math.cos(dir), a = (g.front - 0.5) * travel + along, sg = s ? -1 : 1, w = (g.width + side) * sg;
  return { s, x: x + fx * a + fz * w, z: z + fz * a - fx * w, yaw: face + g.toeOut * D * sg, td: g.tdPitch, min: g.minPitch, to: g.toPitch, ...o };
}

function cycle(ctx, g, probe = false) {
  const step = 1 / g.cad, steps = [];
  for (let k = -6; k < 10; k++) steps.push(plant(0, g.v * (k * step + g.tc / 2), 0, ((k % 2) + 2) % 2, g, g.v * g.tc, { t0: k * step, t1: k * step + g.tc }));
  return { M: buildMotion(ctx, { steps, from: 0, to: 2 * step, fit: false, probe, body: (t) => ({ x: 0, z: g.v * t, yaw: 0, hip: g.hip, trunk: g.trunk * D, tilt: g.tilt * D, g }) }), st: steps[6], step };
}
// Solves for the foot placement and hip height that give the wanted knee
// flexion at touchdown and toe-off.
function fitStance(ctx, g0) {
  const g = { ...g0, hip: 1.05, front: 0.5 }, l = ctx.rig.legs[0], tr = g.v * g.tc, r0 = span(l, g.tdKnee), r1 = span(l, g.toKnee);
  const up = (r, o, dz) => Math.sqrt(Math.max(0.1, r * r - o[0] ** 2 - (o[2] + dz) ** 2)) - o[1];
  for (let i = 0; i < 4; i++) {
    const { M, st } = cycle(ctx, g, true), a = M.kneeAt(st, 0), b = M.kneeAt(st, 1);
    let dz = 0;
    let lo = -0.8, hi = 0.8;
    for (let k = 0; k < 30; k++) { dz = (lo + hi) / 2; if (up(r0, a, dz) > up(r1, b, dz)) lo = dz; else hi = dz; }
    dz = clamp(g.front + dz / tr, -0.2, 0.7) * tr - g.front * tr;
    g.front += dz / tr; g.hip += Math.min(up(r0, a, dz), up(r1, b, dz));
  }
  return g;
}
const fitted = new WeakMap();
const tables = (ctx) => { if (!fitted.has(ctx)) fitted.set(ctx, { run: RUN.map((g) => fitStance(ctx, g)), drive: DRIVE.map((g) => fitStance(ctx, g)) }); return fitted.get(ctx); };
// The gait at speed v, from steady running (0) to full acceleration (1).
function gaitAt(ctx, v, k) {
  const T = tables(ctx), a = table(T.run, v);
  if (k <= 0) return a;
  const b = table(T.drive, v);
  for (const key in a) a[key] = lerp(a[key], b[key], k);
  return a;
}
const edge = (d, dt) => clamp(0.5 + d / dt, 0, 1);

// One stride of 48 frames; phase 0 is the left touchdown.
export function makeRun(ctx, g0) {
  const g = fitStance(ctx, g0);
  const { M, step } = cycle(ctx, g), P = 2 * step, n = 48;
  const r = render(ctx, M, { from: 0, to: P, fps: n / P, loop: true });
  // Contact edges keep their place between frames.
  r.frames.forEach((f, i) => {
    for (let s = 0; s < 2; s++) { const u = (((i / n - s / 2 + 2) % 1) * P); f.c[s] = edge(u <= g.tc ? Math.min(u, g.tc - u) : -Math.min(u - g.tc, P - u), P / n); }
  });
  return { frames: r.frames, dur: P, speed: g.v, heading: 0, duty: g.tc / P };
}

// Integrates a path from speed(t) and heading(t).
function makePath(t0, t1, speed, dir) {
  const h = 1 / 240, X = [0], Z = [0];
  for (let t = t0; t < t1 + h; t += h) { const v = speed(t + h / 2), d = dir(t + h / 2); X.push(X.at(-1) + Math.sin(d) * v * h); Z.push(Z.at(-1) + Math.cos(d) * v * h); }
  const i0 = Math.round(-t0 / h), x0 = X[i0], z0 = Z[i0];
  return (t) => { const q = clamp((t - t0) / h, 0, X.length - 1.001), i = Math.floor(q); return { x: lerp(X[i], X[i + 1], q - i) - x0, z: lerp(Z[i], Z[i + 1], q - i) - z0 }; };
}

function finish(M, ctx, from, to, pre) {
  const r = render(ctx, M, { from, to, fps: 60, pre }), dt = 1 / r.fps;
  r.frames.forEach((f, i) => {
    const t = from + i * dt;
    for (let s = 0; s < 2; s++) { let d = -1; for (const st of M.steps) if (st.s === s) d = Math.max(d, Math.min(t - st.t0, st.t1 - t)); f.c[s] = edge(d, dt); }
  });
  const c = velocities(r);
  // Touchdowns as [time, count], even counts for the left foot, so the gait
  // cycles can join and leave in step.
  c.clock = M.steps.filter((s) => s.t0 > from - 0.8 && s.t0 < to + 0.8).map((s) => [+(s.t0 - from).toFixed(3), Math.round(M.clock(s.t0))]);
  return c;
}

// ---- Acceleration out of a stance. The rear foot leaves first and takes the
// first step; the front foot drives off last.
export function makeStart(ctx, name) {
  const S = STARTS[name], { rig } = ctx, from = -0.05;
  const pose = clone(sampleGlb(ctx.clips[S.from], rig, 0)), K = forward(rig, pose, makeFK());
  const ball = rig.legs.map((l) => at3(K, l.ba));
  const lead = ball[0][2] >= ball[1][2] - 0.02 ? 0 : 1, rear = 1 - lead;
  // A hard first push, then steady acceleration easing off near top speed.
  const push = (t) => (S.push ?? 0) * Math.sin(Math.PI * clamp(t / 0.9, 0, 1)) ** 2;
  const speed = (t) => { if (t <= 0) return 0; const v = S.acc * t + 1.6 * (1 - Math.exp(-t / 0.08)), k = S.top * 0.8, r = S.top - k; return v < k ? v : k + r * (1 - Math.exp(-(v - k) / r)); };
  const path = makePath(-1, 4, speed, () => 0);
  const gait = (t) => gaitAt(ctx, Math.max(3.5, speed(t)), 1 - smooth(S.rise[0], S.rise[1], speed(t)));
  const held = (s, t0, t1) => {
    const l = rig.legs[s], q0 = gq(K, l.ft), d = rot(q0, [0, 0, 1]), p = Math.asin(clamp(-d[1], -1, 1)) / D;
    const axis = norm(cross(sub(at3(K, l.ca), at3(K, l.th)), sub(at3(K, l.ft), at3(K, l.ca))));
    return { s, t0, t1, x: ball[s][0], z: ball[s][2], yaw: Math.atan2(d[0], d[2]), td: p, min: p, to: Math.max(p + 8, 55), low: -t0 / (t1 - t0), curve: 1.2, q0, axis };
  };
  const steps = [held(rear, -0.48, S.rear), held(lead, -0.24, S.lead)];
  let t = S.lead + S.fly, s = rear;
  for (let i = 0; t < S.dur + 0.8; i++) {
    const g = gait(t + 0.08), tc = Math.min(S.tc[i] ?? g.tc, g.tc * g.v / speed(t + 0.07)), a = path(t).z + push(t), b = path(t + tc).z + push(t + tc);
    steps.push(plant(0, (a + b) / 2, 0, s, { ...g, width: lerp(Math.min(0.16, Math.abs(ball[s][0])), g.width, smooth(0, 4, i)) }, b - a, { t0: t, t1: t + tc, keys: i < 2 ? { scale: 0.7 } : {} }));
    t += S.gap[i] ?? 1 / g.cad; s = 1 - s;
  }
  const trunk0 = meanLean(ctx, [pose]);
  const body = (t) => {
    const g = gait(t), k = smooth(0, 0.35, t);
    return { x: 0, z: path(t).z, yaw: 0, fwd: (pose.p[2] + (1 - Math.cos(trunk0)) * 0.08) * (1 - k) + push(t), g, gain: smooth(0, 0.3, t), hip: lerp(pose.p[1], g.hip, smooth(0, S.stand, t)), trunk: lerp(trunk0, g.trunk * D, k), tilt: g.tilt * D * k };
  };
  // Ease the upper body out of the exact stance pose.
  const pre = (f, t) => {
    const w = smooth(0, S.leave ?? 0.25, t);
    if (w >= 1) return;
    for (let b = 1; b < NB; b++) f.q.set(slerp(getQ(pose, b), getQ(f, b), w), b * 4);
  };
  const c = finish(buildMotion(ctx, { steps, from, to: S.dur, body }), ctx, from, S.dur, pre);
  return Object.assign(c, { mid: -from, from: S.from });
}

// ---- A cut to the left. The left foot takes the braking step before the
// plant, the right (outside) foot plants wide and the body leans across it.
export function makeCut(ctx, name) {
  const C = CUTS[name], A = C.angle * D, T = C.mid, end = T + C.after;
  const bell = (t, c, w) => Math.exp(-(((t - c) / w) ** 2));
  const speed = (t) => (t < T ? lerp(C.vin, C.vmin, smooth(T - C.brake, T, t)) : lerp(C.vmin, C.vout, smooth(T, T + C.recover, t)));
  const turn = (t) => A * smooth(T - C.pre, T + C.post, t);
  // The hips open early: `preturn` degrees by touchdown, most of the way by toe-off.
  const td0 = T - C.tc / 2, to0 = T + C.tc / 2, q0 = C.preturn / C.angle;
  const yaw = (t) => {
    const from0 = td0 - 0.2, done = to0 + 0.12 + 0.1 * (C.angle / 135), nodes = [[from0, 0], [td0, q0], [to0, 0.85], [done, 1]];
    if (t <= from0) return 0; if (t >= done) return A;
    let i = 0; while (t > nodes[i + 1][0]) i++;
    const sl = (j) => (j === 0 || j === 3 ? 0 : (nodes[j + 1][1] - nodes[j - 1][1]) / (nodes[j + 1][0] - nodes[j - 1][0]));
    const [x0, y0] = nodes[i], [x1, y1] = nodes[i + 1], h = x1 - x0, u = (t - x0) / h;
    return A * ((2 * u ** 3 - 3 * u * u + 1) * y0 + (u ** 3 - 2 * u * u + u) * h * sl(i) + (3 * u * u - 2 * u ** 3) * y1 + (u ** 3 - u * u) * h * sl(i + 1));
  };
  const path = makePath(-1.2, end + 1.2, speed, turn);
  const gait = (t) => gaitAt(ctx, Math.max(speed(t), 3.8), 0.5 * smooth(T, T + 0.25, t) * (1 - smooth(T + 0.5, T + 1.1, t)));

  const plan = [{ k: 0, s: 1, t0: T - C.tc / 2, tc: C.tc }];
  plan.unshift({ k: -1, s: 0, t0: plan[0].t0 - C.penGap, tc: C.penTc });
  while (plan[0].t0 > -0.8) { const n = plan[0], g = gait(n.t0); plan.unshift({ k: n.k - 1, s: 1 - n.s, t0: n.t0 - 1 / g.cad, tc: g.tc }); }
  while (plan.at(-1).t0 < end + 0.8) { const n = plan.at(-1), t0 = n.t0 + (n.k === 0 ? n.tc + C.fly : 1 / gait(n.t0).cad); plan.push({ k: n.k + 1, s: 1 - n.s, t0, tc: gait(t0).tc }); }

  const steps = plan.map(({ k, s, t0, tc }) => {
    if (k > 0 || k < -1) tc = Math.min(tc, gait(t0).tc * gait(t0).v / (speed(t0 + tc / 2) || 1));
    const tm = t0 + tc / 2, c = path(tm), a = path(t0), b = path(t0 + tc), tr = Math.hypot(b.x - a.x, b.z - a.z), d = Math.atan2(b.x - a.x, b.z - a.z);
    const o = { t0, t1: t0 + tc, face: lerp(d, yaw(tm), 0.5) };
    if (k === -1) Object.assign(o, { along: C.penAhead, side: 0.04, td: 0, min: 0, to: 45, keys: { scale: 0.9 } });
    if (k === 0) Object.assign(o, { side: C.wide, along: C.ahead, face: lerp(0, A, 0.35), td: 3, min: 2, to: 48, bank: 12, kneeOut: 10, keys: { scale: 0.85, lift: 0.05 } });
    if (k === 1) Object.assign(o, { along: C.drop * 0.6, keys: { scale: 0.95, lat: 6, lift: 0.08 + C.drop * 0.3 } });
    if (k === 2) Object.assign(o, { keys: { lift: C.drop * 0.3 } });
    return plant(c.x, c.z, d, s, gait(tm), tr, o);
  });
  // The hips sink through the braking step, sit lowest on the plant and come
  // up out of the push.
  const sit = (t) => bell(t, T, t < T ? 0.3 : 0.24);
  const body = (t) => {
    const c = path(t), g = gait(t), y = yaw(t), w = bell(t, T, 0.2), low = sit(t);
    return {
      x: c.x, z: c.z, yaw: y, g, tilt: g.tilt * D, hip: g.hip - C.drop * low,
      roll: C.roll * D * w, side: C.shift * 0.3 * w,
      trunk: (g.trunk + C.drop * 55 * low + 7 * bell(t, to0 + 0.12, 0.22)) * D,
      twist: -C.lag * D * bell(t, td0, 0.12), look: C.look * D * bell(t, T - 0.14, 0.22),
      gain: 1 - 0.35 * w, armOut: 0.3 * bell(t, T - 0.03, 0.18), armSide: 1,
    };
  };
  const c = finish(buildMotion(ctx, { steps, from: 0, to: end, body }), ctx, 0, end);
  return Object.assign(c, { mid: T });
}
