// Offline: one-shot takes (starts, stops, cuts, turns) and longer runs.
import { B, makeFK, forward } from "../rig.js";
import { clamp, smooth, qnorm } from "../math.js";
import { clone, mirrorFrame, blur, pct, at3, gq, rot, yawQ, UP } from "./retarget.mjs";
import { lerpFrame, fitLegs, addLean, armAt } from "./cycle.mjs";

// `type` drives the graph ("start", "stop", "cut", "turn"); every take feeds
// motion matching. `use`: picked for the blend-space state machine.
// `fast`: also store a quickened copy, since the sim runs faster than the takes.
export const TAKES = [
  { src: "127_03", type: "start", use: true }, { src: "102_30", type: "start", use: true }, { src: "Male2_D6", type: "start" },
  { src: "Male1_C01", type: "start" }, { src: "Male1_C27", type: "start", use: true, low: true }, { src: "143_03", type: "start" },
  { src: "127_05", type: "stop", to: 1.5 }, { src: "143_02", type: "stop", use: true }, { src: "Male2_D3", type: "stop" },
  { src: "Male1_C02", type: "stop", use: true }, { src: "16_57", type: "stop", use: true },
  { src: "Male1_C11", type: "cut", use: true }, { src: "Male1_C12", type: "cut", use: true }, { src: "Male1_C13", type: "cut", use: true, after: 80 },
  { src: "Male1_C14", type: "cut" }, { src: "Male1_C15", type: "cut" }, { src: "Male1_C16", type: "cut" }, { src: "Male1_C17", type: "cut", use: true, after: 90 },
  { src: "Male2_C12", type: "cut" }, { src: "16_51", type: "cut" }, { src: "127_15", type: "cut" }, { src: "127_10", type: "cut" }, { src: "127_12", type: "cut" },
  { src: "Male1_C09", type: "turn", use: true }, { src: "Male2_C9", type: "turn" },
  ...["Male1_C10", "Male2_C10", "127_18", "127_20", "128_05", "Male1_C05", "Male2_C5", "102_03", "102_13", "Male1_C18", "102_23", "102_24", "102_25", "102_26", "102_27", "102_28",
    "Male1_C07", "Male2_C8", "127_08", "16_46"].map((src) => ({ src, type: "free" })),
  { src: "Male2_B1", type: "free" }, { src: "143_42", type: "free" },
];

const fk = makeFK();
const sp = (f) => Math.hypot(f.v[0], f.v[1]);

function rebase(F) {
  const r0 = F[0].root.slice(), R = yawQ(-r0[2]);
  for (const f of F) { const d = rot(R, [f.root[0] - r0[0], 0, f.root[1] - r0[1]]); f.root = [d[0], d[2], f.root[2] - r0[2]]; }
  return F;
}
export function velocities(c) {
  const F = c.frames, n = F.length;
  F.forEach((f, i) => {
    const ia = Math.max(0, i - 2), ib = Math.min(n - 1, i + 2), a = F[ia].root, b = F[ib].root, k = c.fps / (ib - ia);
    const d = rot(yawQ(-f.root[2]), [(b[0] - a[0]) * k, 0, (b[1] - a[1]) * k]);
    f.v = [d[0], d[2]];
  });
  c.peak = pct(F.map(sp), 0.95);
  c.dur = (n - 1) / c.fps;
  return c;
}

export function smoothTake(F, sigma = 1.2) {
  const n = F.length, src = new Float32Array(n * 112), R = Math.ceil(sigma * 2.5);
  F.forEach((f, i) => src.set(f.q, i * 112));
  for (let b = 4; b < 108; b += 4) for (let i = 0; i < n; i++) {
    const o = i * 112 + b, acc = [0, 0, 0, 0];
    for (let k = -R; k <= R; k++) {
      const j = clamp(i + k, 0, n - 1) * 112 + b;
      let w = Math.exp((-k * k) / (2 * sigma * sigma));
      if (src[j] * src[o] + src[j + 1] * src[o + 1] + src[j + 2] * src[o + 2] + src[j + 3] * src[o + 3] < 0) w = -w;
      for (let m = 0; m < 4; m++) acc[m] += src[j + m] * w;
    }
    qnorm(acc, 0); F[i].q.set(acc, b);
  }
  for (let m = 0; m < 3; m++) { const v = blur(F.map((f) => f.p[m]), sigma); F.forEach((f, i) => (f.p[m] = v[i])); }
}

export function turnCenter(c) {
  let bi = 0, bv = -1; const F = c.frames, h = Math.round(c.fps * 0.25);
  for (let i = h; i < F.length - h; i++) { const d = Math.abs(F[i + h].root[2] - F[i - h].root[2]); if (d > bv) { bv = d; bi = i; } }
  return bi;
}

// Cut a raw 60 fps take down to its useful span.
export function prepare(raw, { type, from, to, after = 55 }) {
  let c = velocities({ frames: raw.map(clone), fps: 60 });
  const F = c.frames, n = F.length;
  let a = Math.round((from || 0) * 60), b = to ? Math.min(n, Math.round(to * 60)) : n;
  if (from === undefined && to === undefined) {
    const first = Math.max(0, F.findIndex((f) => sp(f) > 0.6)), last = n - 1 - Math.max(0, [...F].reverse().findIndex((f) => sp(f) > 0.6));
    if (type === "cut" || type === "turn") { const m = turnCenter(c); a = Math.max(0, m - 55); b = Math.min(n, m + after); }
    else { a = Math.max(0, first - (type === "start" ? 6 : 20)); b = Math.min(n, last + 20); }
    if (type === "stop") {
      let s = n - 1; while (s > a && sp(F[s]) < 0.5) s--;
      let e = s; while (e > a && sp(F[e]) < c.peak * 0.85) e--;
      a = Math.max(a, e - 15); b = Math.min(n, s + 24);
    }
    if (type === "start") { let e = first; while (e < n - 1 && sp(F[e]) < c.peak * 0.9) e++; b = Math.min(n, e + 20); }
  }
  c = velocities({ frames: rebase(F.slice(a, b)), fps: 60 });
  smoothTake(c.frames);
  return c;
}

const leanOf = (ctx, f) => { forward(ctx.rig, f, fk); const v = rot(gq(fk, 4), UP); return Math.atan2(v[2], v[1]); };

// Gives a take the same athletic carriage and arm pump as the cycles.
export function dressTake(ctx, c, { arms = 0.7, lean = 1 } = {}) {
  const F = c.frames, n = F.length, I = (i) => clamp(i, 0, n - 1);
  const sig = F.map((f) => { forward(ctx.rig, f, fk); return fk.gp[B.calf_l * 3 + 2] - fk.gp[B.calf_r * 3 + 2]; });
  const env = blur(sig.map((_, i) => { let m = 0; for (let k = -20; k <= 20; k++) m = Math.max(m, Math.abs(sig[I(i + k)])); return m; }), 8);
  const leans = F.map((f) => leanOf(ctx, f)), slow = blur(leans, 14);
  const spd = blur(F.map(sp), 6), fwd = blur(F.map((f) => (sp(f) > 0.5 ? f.v[1] / sp(f) : 0)), 8);
  const ext = (i) => clamp(sig[I(i)] / Math.max(0.25, env[I(i)]), -1, 1);
  const lag = blur(F.map((_, i) => ext(i - 2)), 2), lead = blur(F.map((_, i) => ext(i)), 2);
  F.forEach((f, i) => {
    const want = ((9 + 1.3 * Math.min(9, spd[i]) + 14 * Math.max(0, -fwd[i])) * Math.PI) / 180;
    const d = clamp((want - slow[i]) * 0.6 * lean, -0.2, 0.3);
    addLean(ctx, f, d);
    const w = arms * smooth(0.8, 2.5, spd[i]) * smooth(0.4, 0.85, fwd[i]);
    if (w < 0.01) return;
    const amp = clamp(18 + 5 * spd[i], 20, 56);
    for (let s = 0; s < 2; s++) { const g = s ? 1 : -1; armAt(ctx, f, s, g * lead[i], g * lag[i], { amp, bias: -14, elbow: 90, mix: w }, leans[i] + d); }
  });
  return c;
}

// Lengthens steps along the direction of travel, quickens the take and pins
// every contact to the ground.
export function quicken(ctx, c, { stretch = 1, rate = 1 } = {}) {
  const F = c.frames, n = F.length, rig = ctx.rig;
  const w = blur(F.map((f) => smooth(0.5, 3.5, sp(f))), 8);
  const out = [], K = [], T = [];
  F.forEach((g, i) => {
    const f = clone(g), s = 1 + (stretch - 1) * w[i];
    if (i) { const p = F[i - 1].root, o = out[i - 1].root; f.root = [o[0] + (g.root[0] - p[0]) * s, o[1] + (g.root[1] - p[1]) * s, g.root[2]]; }
    const k = forward(rig, f, makeFK()), l = sp(g) || 1, dx = g.v[0] / l, dz = g.v[1] / l;
    T.push(rig.legs.map((L) => { const a = at3(k, L.ft), al = (a[0] * dx + a[2] * dz) * (s - 1) * 0.8; return [a[0] + al * dx, a[1], a[2] + al * dz]; }));
    K.push(k); out.push(f);
  });
  const world = (i, a) => { const r = out[i].root, d = rot(yawQ(r[2]), a); return [d[0] + r[0], d[1], d[2] + r[1]]; };
  const local = (i, a) => { const r = out[i].root; return rot(yawQ(-r[2]), [a[0] - r[0], a[1], a[2] - r[1]]); };
  rig.legs.forEach((L, s) => {
    const off = K.map((k) => rot(gq(k, L.ft), Array.from(rig.rest.subarray(L.ba * 3, L.ba * 3 + 3))));
    const ball = T.map((t, i) => world(i, [t[s][0] + off[i][0], t[s][1] + off[i][1], t[s][2] + off[i][2]]));
    const corr = Array(n).fill(null), floor = (i) => Math.max(L.ballH, L.ankleH + off[i][1] - 0.005) - ball[i][1];
    const keys = [];
    for (let i = 0; i < n; i++) if (out[i].c[s] > 0.5) {
      let j = i; while (j + 1 < n && out[j + 1].c[s] > 0.5) j++;
      let ax = 0, az = 0; for (let m = i; m <= j; m++) { ax += ball[m][0]; az += ball[m][2]; } ax /= j - i + 1; az /= j - i + 1;
      for (let m = i; m <= j; m++) {
        let ex = ax - ball[m][0], ez = az - ball[m][2]; const e = Math.hypot(ex, ez);
        if (e > 0.2) { ex *= 0.2 / e; ez *= 0.2 / e; }
        corr[m] = [ex, clamp(floor(m), -0.12, 0.12), ez];
      }
      keys.push([i, j]); i = j;
    }
    for (let i = 0; i < n; i++) {
      let d = corr[i];
      if (!d) {
        const pv = keys.findLast((k) => k[1] < i), nx = keys.find((k) => k[0] > i);
        const A = pv ? corr[pv[1]] : [0, 0, 0], C = nx ? corr[nx[0]] : [0, 0, 0];
        if (pv && nx && nx[0] - pv[1] <= 40) { const t = smooth(pv[1], nx[0], i); d = A.map((v, m) => v + (C[m] - v) * t); }
        else { const wa = pv ? 1 - smooth(0, 14, i - pv[1]) : 0, wc = nx ? 1 - smooth(0, 14, nx[0] - i) : 0; d = A.map((v, m) => v * wa + C[m] * wc); }
        d = [d[0], Math.max(d[1], floor(i)), d[2]];
      }
      const l = local(i, [ball[i][0] + d[0], ball[i][1] + d[1], ball[i][2] + d[2]]);
      T[i][s] = [l[0] - off[i][0], l[1] - off[i][1], l[2] - off[i][2]];
    }
  });
  fitLegs(ctx, out, K, T, false);
  return velocities({ ...c, frames: out, fps: c.fps * rate });
}

export const mirrorTake = (c) => velocities({ ...c, frames: c.frames.map(mirrorFrame) });

// Where in a loop this frame matches best, in cycles.
function poseKey(ctx, f) {
  forward(ctx.rig, f, fk);
  const g = fk.gp, o = [];
  for (const L of ctx.rig.legs) for (const b of [L.ca, L.ft]) o.push(g[b * 3] - g[3], g[b * 3 + 1] - g[4], g[b * 3 + 2] - g[5]);
  return o;
}
export function bestPhase(ctx, frame, loop) {
  const a = poseKey(ctx, frame); let bi = 0, bv = 1e9;
  loop.keys ||= loop.frames.map((f) => poseKey(ctx, f));
  loop.keys.forEach((b, i) => { let s = 0; for (let k = 0; k < a.length; k++) s += (a[k] - b[k]) ** 2; if (s < bv) { bv = s; bi = i; } });
  return bi / loop.frames.length;
}

export function resample(c, fps) {
  const n = Math.max(2, Math.round(c.dur * fps) + 1), src = c.frames.length - 1, out = [];
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * src, a = Math.min(src - 1, Math.floor(x)), u = x - a, f = lerpFrame(c.frames[a], c.frames[a + 1], u);
    f.v = c.frames[a].v.map((v, k) => v + (c.frames[a + 1].v[k] - v) * u); out.push(f);
  }
  return { ...c, frames: out, fps: (n - 1) / c.dur };
}
