// Instant replay director. Given the finished simulation state and its
// tape (app.frames in snap-flow.js), it reads what happened, picks shots
// for the moments that matter and bakes each one's camera path.
//
//   const rp = createReplay(state, frames, { aspect });
//   const at = rp.sample(seconds);   // { t, tape: {step, fraction, t, phase}, speed, shot, pose }
//
// Everything is baked up front, so sampling is deterministic and scrubbable.
import { FIELD_W, MID_X, BODY, clamp, lerp, smooth, wrap, tanHalf, fovOf, basis, occlusion, blocked, floorAt, postBlocks, blur, orient, DEG } from "./geom.js";
import { sizeOf, pointIn } from "./metrics.js";

const HZ = 60, BAKE = 30, SLOTS = 7;
export const TAPE_PHASES = ["live", "air", "yac", "dead"];

// ---------------------------------------------------------------- the play

export function readTape(s, frames) {
  const all = [...s.offense, ...s.defense], n = all.length, o = n * SLOTS;
  const idx = new Map(all.map((p, i) => [p.id, i]));
  const last = frames.length - 1;
  // Tape time t matches interpolate.js: frame i is at (i + 1) / 60.
  const at = (t) => clamp(t * HZ - 1, 0, last);
  const phase = (t) => TAPE_PHASES[frames[Math.floor(at(t))][o + 4]] || "live";
  const P = (id, t) => {
    const f = at(t), i = Math.floor(f), k = f - i, A = frames[i], B = frames[Math.min(last, i + 1)], c = idx.get(id) * SLOTS;
    const far = Math.hypot(B[c] - A[c], B[c + 1] - A[c + 1]) > 1.5 ? 0 : k;
    return { id, x: A[c] + (B[c] - A[c]) * far, y: A[c + 1] + (B[c + 1] - A[c + 1]) * far, f: A[c + 2], vx: A[c + 3], vy: A[c + 4], down: A[c + 5] };
  };
  const B = (t) => {
    const f = at(t), i = Math.floor(f), k = f - i, A = frames[i], C = frames[Math.min(last, i + 1)];
    const ph = TAPE_PHASES[A[o + 4]];
    if (ph === "live") { const q = P(s.qb.id, t); return { x: q.x, y: q.y, z: 1.5, air: false }; }
    if (ph === "yac" && idx.has(s.carrier)) { const q = P(s.carrier, t); return { x: q.x, y: q.y, z: 1.3, air: false }; }
    const live = A[o + 3] === C[o + 3] ? k : 0;
    return { x: A[o] + (C[o] - A[o]) * live, y: A[o + 1] + (C[o + 1] - A[o + 1]) * live, z: A[o + 2] + (C[o + 2] - A[o + 2]) * live, air: A[o + 3] === 1 };
  };
  const everyone = (t) => all.map((p) => P(p.id, t));
  return { s, all, idx, n, last, len: (last + 1) / HZ, t0: 1 / HZ, at, phase, P, B, everyone, frames };
}

// What happened and when.
export function analyze(tape) {
  const { s, frames, n, P } = tape, o = n * SLOTS;
  const r = s.result || {}, ti = s.throwInfo;
  const first = (ph) => { const k = TAPE_PHASES.indexOf(ph); const i = frames.findIndex((f) => f[o + 4] === k); return i < 0 ? null : (i + 1) / HZ; };
  const end = tape.len;
  const A = { kind: ti && ti.throwaway ? "away" : r.kind || "other", qb: s.qb.id, start: tape.t0, end, yards: r.yards || 0, td: !!r.td };
  const nearest = (list, x, y, t, not) => { let b = null, bd = 1e9; for (const p of list) { if (p.id === not) continue; const q = P(p.id, t), d = Math.hypot(q.x - x, q.y - y); if (d < bd) { bd = d; b = p.id; } } return { id: b, d: bd }; };
  const has = (id) => (id && tape.idx.has(id) ? id : null);
  A.airT = first("air"); A.runT = first("yac");
  if (ti && A.airT !== null) {
    A.relT = ti.t;
    A.from = P(A.qb, A.relT);
    A.keyT = A.runT ?? end;
    A.T = Math.max(0.1, A.keyT - A.relT);
    const b = tape.B(Math.max(A.airT, A.keyT - 1 / HZ));
    A.to = (s.ball && s.ball.target) || b;
    A.air = A.to.y - s.los;
    A.dist = Math.hypot(A.to.x - A.from.x, A.to.y - A.from.y);
    A.heading = Math.atan2(A.to.y - A.from.y, A.to.x - A.from.x);
    A.apex = (s.ball && s.ball.apex) || 3;
    A.target = has(ti.targetId);
    A.subject = A.kind === "away" ? A.qb : has(s.carrier) || A.target || has(r.by) || A.qb;
    if (A.kind === "int") { A.subject = has(s.carrier) || has(r.by); A.other = A.target; }
    else if (A.target) { const q = P(A.subject, A.keyT), m = nearest(s.defense, q.x, q.y, A.keyT); A.other = m.d < 5 ? m.id : null; A.sep = m.d; }
    if (A.kind === "away") { A.keyT = A.relT + 0.2; }
  } else {
    A.from = P(A.qb, 0);
    A.relT = null;
    if (A.runT !== null && has(s.carrier)) { A.kind = A.kind === "other" ? "run" : A.kind; A.subject = s.carrier; A.keyT = A.runT; }
    else { A.subject = A.qb; A.keyT = end; A.other = has(r.by) && r.by !== A.qb ? r.by : null; }
    A.to = P(A.subject, A.keyT);
    const opp = A.other ? P(A.other, Math.max(0, end - 0.6)) : null;
    A.heading = opp ? Math.atan2(A.to.y - opp.y, A.to.x - opp.x) : Math.PI / 2;
    if (A.kind === "sack" && !A.other) A.other = nearest(s.defense, A.to.x, A.to.y, end).id;
  }
  A.runFor = A.runT !== null ? end - A.runT : 0;
  A.stop = P(A.subject, end);
  if (A.runT !== null) A.tackler = has(r.by) || nearest(s.defense, A.stop.x, A.stop.y, end).id;
  if (A.kind === "run") { A.other = A.tackler; A.heading = Math.atan2(A.stop.y - A.to.y, A.stop.x - A.to.x); }
  A.story = A.kind === "complete" ? (A.td ? "touchdown" : A.air >= 18 ? "deep" : A.runFor > 1.8 ? "yac" : "short") : A.kind === "incomplete" && A.sep < 2 ? "breakup" : A.kind;
  return A;
}

// ------------------------------------------------------------------- time

// Playback speed through a shot: `slow` around `key`, `fast` elsewhere.
function timing(t0, t1, key, fast, slow, width = 0.45, hold = 0) {
  const speed = (t) => (key === null || slow >= fast ? fast : lerp(slow, fast, smooth((Math.abs(t - key) - width * 0.5) / (width * 1.4))));
  const ts = [], vs = [];
  let t = t0;
  const step = 1 / 120;
  while (t < t1) { ts.push(t); const v = speed(t); vs.push(v); t += v * step; }
  for (let i = 0; i <= hold * 120; i++) { ts.push(t1); vs.push(hold ? 0 : speed(t1)); }
  return { dur: (ts.length - 1) / 120, at: (u) => { const x = clamp(u * 120, 0, ts.length - 1), i = Math.min(ts.length - 2, Math.floor(x)); if (i < 0) return [t0, 1]; return [lerp(ts[i], ts[i + 1], x - i), vs[i]]; } };
}

// ------------------------------------------------------------------ shots

const ang = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const dirv = (a) => [Math.cos(a), Math.sin(a)];

// Keep an eye off the ground, out of the stands and off the sideline crowd.
function settle(x, y, z) {
  if (z < 4) {
    // Low cameras stay inboard of the benches and the photographers.
    x = clamp(x, -3, FIELD_W + 3); y = clamp(y, -13, 112);
  } else { x = clamp(x, -10, FIELD_W + 10); y = clamp(y, -20, 120); }
  z = Math.max(z, floorAt(x, y));
  // Never inside a goal post.
  for (const py of [-10, 110]) if (Math.abs(y - py) < 3.5 && Math.abs(x - MID_X) < 4.5 && z < 16.5) x = MID_X + (x < MID_X ? -4.5 : 4.5);
  return [x, y, z];
}

// Each kind returns how the eye moves and how large the subject is.
// `ctx`: { tape, A, subject ids, t0, t1, key, side, v (variant) }.
// eye(k, c) with k 0..1 through the shot and c the smoothed subject.
const orbitEye = (a0, a1, d0, d1, h0, h1) => (k, c) => { const e = smooth(k) * 0.5 + k * 0.5, a = lerp(a0, a1, e), d = lerp(d0, d1, e); return [c.x + Math.cos(a) * d, c.y + Math.sin(a) * d, lerp(h0, h1, e)]; };
const tripod = (x, y, z) => () => [x, y, z];

export const SHOTS = {
  broadcast: { label: "High sideline", sigma: 0.35, make: (c) => ({ eye: tripod(MID_X + c.side * 46, clamp(c.mid.y, 30, 70), 24), half: c.beat === "wide" ? 9 : 6 }) },
  cart: { label: "Sideline cart", sigma: 0.3, handheld: 0.5, make: (c) => ({ eye: (k, p) => [MID_X + c.side * (MID_X + 2.5), p.y + (c.v - 1) * 8, 2.6], half: 3.4, follow: 0.9 }) },
  skycam: { label: "Skycam", sigma: 0.4, make: (c) => { const a = -Math.PI / 2 + c.side * (0.25 + 0.3 * c.v); return { eye: orbitEye(a, a - c.side * 0.25, 24, 20, 11, 9), half: c.beat === "wide" ? 8 : 5, follow: 0.8 }; } },
  reverse: { label: "Reverse end zone", sigma: 0.4, make: (c) => ({ eye: tripod(c.mid.x + c.side * (8 + 8 * c.v), clamp(c.mid.y + 40, 60, 118), 13 + c.v * 3), half: c.beat === "wide" ? 8 : 5.5 }) },
  endzone: { label: "Low end zone", sigma: 0.4, make: (c) => ({ eye: tripod(c.mid.x + c.side * (4 + 7 * c.v), Math.max(-13, c.mid.y - 34 - 6 * c.v), 7 + 2 * c.v), half: c.beat === "wide" ? 7 : 5 }) },
  shoulder: { label: "Over the shoulder", sigma: 0.3, handheld: 0.4, make: (c) => { const a = c.line + Math.PI + c.side * (0.28 + 0.22 * c.v); return { eye: orbitEye(a, a + c.side * 0.12, 7.5, 6.5, 3.6, 3.9), half: 2.3, look: 0.28, follow: 0.5 }; } },
  pocket: { label: "Pocket iso", sigma: 0.3, handheld: 0.7, make: (c) => { const a = c.line + c.turn * (1.0 + 0.45 * c.v), d = dirv(a); return { eye: tripod(c.key.x + d[0] * 15, c.key.y + d[1] * 15, 2.2 + c.v * 1.2), half: 2.4 }; } },
  iso: { label: "Low iso", sigma: 0.28, handheld: 0.8, make: (c) => { const a = c.line + c.turn * (1.15 + 0.4 * c.v), d = dirv(a), r = 13 + c.v * 3; return { eye: tripod(c.key.x + d[0] * r, c.key.y + d[1] * r, 1.5 + c.v * 1.3), half: 2.5, push: 0.9 }; } },
  headon: { label: "Head-on", sigma: 0.3, handheld: 0.5, make: (c) => { const a = c.run + c.turn * (0.3 + 0.3 * c.v), d = dirv(a); return { eye: (k, p) => [p.x + d[0] * 12, p.y + d[1] * 12, 2.4 + c.v], half: 2.7, follow: 0.7 }; } },
  slash: { label: "Slash angle", sigma: 0.3, handheld: 0.4, make: (c) => { const a = c.line + c.turn * (2.1 + 0.35 * c.v), d = dirv(a); return { eye: tripod(c.key.x + d[0] * 17, c.key.y + d[1] * 17, 4.5 + c.v * 1.5), half: 3.2, push: 0.88 }; } },
  orbit: { label: "Orbit", sigma: 0.35, make: (c) => { const a = c.line + c.turn * (0.8 + 0.6 * c.v); return { eye: orbitEye(a, a + c.turn * 0.9, 13, 11, 4.2, 3.2), half: 3.1, follow: 0.7 }; } },
  chase: { label: "Chase", sigma: 0.35, make: (c) => { const a = c.run + Math.PI + c.turn * (0.35 + 0.35 * c.v); return { eye: orbitEye(a, a, 13, 11, 5.5, 5), half: 3.8, follow: 0.45 }; } },
  all22: { label: "All-22", sigma: 0.6, make: (c) => ({ eye: (k, p) => [MID_X, p.y - 28, 42], half: 17, follow: 1 }) },
};

// The bounce of a handheld camera: slow sums of sines, in radians.
const wobble = (t, s) => (Math.sin(t * 1.7 + s) * 0.6 + Math.sin(t * 3.1 + s * 2.3) * 0.3 + Math.sin(t * 0.7 + s * 0.7) * 0.5);

function bake(tape, A, beat, kind, side, v, opt) {
  const def = SHOTS[kind], aspect = opt.aspect;
  const tm = timing(beat.t0, beat.t1, beat.key, beat.fast, beat.slow, beat.width, beat.hold);
  const N = Math.max(2, Math.ceil(tm.dur * BAKE)), du = tm.dur / N;
  const keyT = beat.key ?? (beat.t0 + beat.t1) / 2;
  const key = tape.P(beat.subject, keyT);
  const a0 = tape.P(beat.subject, beat.t0), a1 = tape.P(beat.subject, beat.t1);
  const mid = { x: (a0.x + a1.x + key.x) / 3, y: (a0.y + a1.y + key.y) / 3 };
  const pre = tape.P(beat.subject, keyT - 0.4), post = tape.P(beat.subject, keyT + 0.3);
  const line = beat.line ?? A.heading;
  const run = Math.hypot(post.x - pre.x, post.y - pre.y) > 1.5 ? ang(pre, post) : Math.hypot(a1.x - a0.x, a1.y - a0.y) > 2 ? ang(a0, a1) : line;
  // `turn` puts the eye on the chosen side of the field.
  const t1v = dirv(line + 1.2);
  const ctx = { A, beat: beat.type, side, v, key, mid, line, run, turn: Math.sign(t1v[0]) === side ? 1 : -1 };
  const S = def.make(ctx);

  const T = [], subs = [];
  for (let i = 0; i <= N; i++) {
    const [t] = tm.at(i * du); T.push(t);
    subs.push(beat.frame(t, tape.B(t)));
  }
  const sm = (arr, sg) => { const f = Float64Array.from(arr); return hold0(f, sg * BAKE); };
  const cx = sm(subs.map((q) => q.c[0]), S.follow || 0.6), cy = sm(subs.map((q) => q.c[1]), S.follow || 0.6);
  // Aim and lens.
  const W = new Float64Array(N + 1), Y = new Float64Array(N + 1), Pt = new Float64Array(N + 1), D = new Float64Array(N + 1);
  const E = [];
  const port = aspect < 1.2 ? 1.2 / aspect : 1;
  const margin = 0.82;
  for (let i = 0; i <= N; i++) {
    const k = i / N, q = subs[i];
    let e = S.eye(k, { x: cx[i], y: cy[i] });
    e = kind === "broadcast" || kind === "all22" ? e : settle(...e);
    E.push(e);
    let ax = q.c[0], ay = q.c[1], az = q.c[2];
    if (S.look) { const d = dirv(line); ax += d[0] * 3 * S.look * 2; ay += d[1] * 3 * S.look * 2; }
    // Centre on the angular extent of what must be seen.
    const yw = (p) => Math.atan2(p[1] - e[1], p[0] - e[0]), pt = (p) => Math.atan2(e[2] - p[2], Math.hypot(p[0] - e[0], p[1] - e[1]));
    const y0 = yw([ax, ay, az]), p0 = pt([ax, ay, az]);
    let ylo = 0, yhi = 0, plo = 0, phi = 0;
    for (const p of q.pts) { const dy = wrap(yw(p) - y0), dp = pt(p) - p0; ylo = Math.min(ylo, dy); yhi = Math.max(yhi, dy); plo = Math.min(plo, dp); phi = Math.max(phi, dp); }
    const dist = Math.hypot(ax - e[0], ay - e[1], az - e[2]);
    const yc = y0 + (ylo + yhi) / 2, pc = p0 + (plo + phi) / 2;
    Y[i] = i ? Y[i - 1] + wrap(yc - Y[i - 1]) : yc; Pt[i] = pc; D[i] = dist;
    const need = Math.max(Math.tan(Math.min(1.2, (yhi - ylo) / 2)) / aspect, Math.tan(Math.min(1.2, (phi - plo) / 2))) / margin;
    const size = ((S.half * (beat.scale || 1)) * (S.push ? lerp(1.08, S.push, k) : 1) * port) / Math.max(3, dist);
    W[i] = Math.log(Math.max(need, size, tanHalf(9)));
  }
  const sg = def.sigma;
  const Ex = [0, 1, 2].map((j) => sm(E.map((e) => e[j]), 0.3));
  const SY = sm(Y, sg), SP = sm(Pt, sg);
  let SW = hold0(dilate(W, Math.round(sg * BAKE * 1.5)), sg * 1.6 * BAKE);
  // One more pass so smoothing never loses the subjects.
  const fix = new Float64Array(N + 1);
  for (let i = 0; i <= N; i++) {
    const o = orient(SY[i], SP[i]);
    let need = 0;
    for (const p of subs[i].pts) {
      const dx = p[0] - Ex[0][i], dy = p[1] - Ex[1][i], dz = p[2] - Ex[2][i];
      const f = Math.max(1, dx * o.fx + dy * o.fy + dz * o.fz);
      need = Math.max(need, Math.abs(dx * o.rx + dy * o.ry) / f / aspect, Math.abs(dx * o.ux + dy * o.uy + dz * o.uz) / f);
    }
    fix[i] = Math.max(SW[i], Math.log(Math.max(1e-3, need / 0.9)));
  }
  SW = hold0(dilate(fix, Math.round(sg * BAKE * 1.4)), sg * 1.3 * BAKE);
  const DD = sm(D, 0.5);
  const seed = (v + 1) * 1.7 + side;
  const hh = opt.steady ? 0 : def.handheld || 0;
  const poseAt = (u, out = {}) => {
    const x = clamp(u / du, 0, N), i = Math.min(N - 1, Math.floor(x)), k = x - i;
    const g = (arr) => catmull(arr, i, k);
    const tv = Math.min(tanHalf(70), Math.exp(g(SW)));
    // Operator drift, scaled with the lens.
    const yaw = g(SY) + hh * 0.025 * tv * wobble(u, seed), pitch = g(SP) + hh * 0.018 * tv * wobble(u * 1.1, seed + 4);
    const o = orient(yaw, pitch), d = Math.max(2, g(DD));
    out.x = g(Ex[0]); out.y = g(Ex[1]); out.z = g(Ex[2]);
    out.lx = out.x + o.fx * d; out.ly = out.y + o.fy * d; out.lz = out.z + o.fz * d;
    out.fov = fovOf(tv); out.roll = 0;
    return out;
  };
  let keyU = tm.dur / 2;
  for (let i = 0; i <= N; i++) if (T[i] >= keyT - 1e-3) { keyU = i * du; break; }
  return { kind, label: def.label, beat: beat.type, side, v, t0: beat.t0, t1: beat.t1, dur: tm.dur, keyU, subject: beat.subject, poseAt, timeAt: tm.at, focusAt: (u) => { const i = clamp(Math.round(u / du), 0, N); return [cx[i], cy[i]]; } };
}
function hold0(a, sigma) {
  const n = a.length, P = Math.ceil(sigma * 3), pad = new Float64Array(n + 2 * P);
  for (let i = 0; i < pad.length; i++) pad[i] = a[clamp(i - P, 0, n - 1)];
  return blur(pad, sigma).slice(P, P + n);
}
function dilate(a, R) {
  const out = new Float64Array(a.length);
  for (let i = 0; i < a.length; i++) { let m = -Infinity; for (let j = Math.max(0, i - R); j <= Math.min(a.length - 1, i + R); j++) if (a[j] > m) m = a[j]; out[i] = m; }
  return out;
}
// Catmull-Rom through baked samples.
function catmull(a, i, k) {
  const n = a.length - 1, p1 = a[i], p2 = a[i + 1], p0 = i > 0 ? a[i - 1] : 2 * p1 - p2, p3 = i + 2 <= n ? a[i + 2] : 2 * p2 - p1;
  return 0.5 * (2 * p1 + (p2 - p0) * k + (2 * p0 - 5 * p1 + 4 * p2 - p3) * k * k + (3 * p1 - p0 - 3 * p2 + p3) * k * k * k);
}

// ------------------------------------------------------------ shot scoring

export function judge(tape, A, shot, beat, opt) {
  const M = 9, b = {};
  let vis = 0, occ = 0, wsum = 0, size = 0, crowd = 0, face = 0, post = 0, back = 0, worst = 0;
  const skip = new Set([beat.subject, beat.other].filter(Boolean));
  for (let m = 0; m < M; m++) {
    const u = m < 6 ? (shot.dur * (m + 0.5)) / 6 : clamp(shot.keyU + (m - 7) * 0.35, 0, shot.dur);
    const w = m < 6 ? 1 : 2;
    const [t] = shot.timeAt(u);
    const pose = shot.poseAt(u);
    basis(pose, opt.aspect, b);
    const all = tape.everyone(t), p = all[tape.idx.get(beat.subject)];
    vis += w * ((pointIn(b, p.x, p.y, 0.2) ? 0.5 : 0) + (pointIn(b, p.x, p.y, 1.9) ? 0.5 : 0));
    let o = occlusion(b.x, b.y, b.z, p.x, p.y, all, p.id, 1, skip);
    const ball = tape.B(t);
    if (ball.air && beat.ball && blocked(b.x, b.y, b.z, ball.x, ball.y, ball.z, all, null, 1, skip)) o = Math.max(o, 0.6);
    occ += w * o; worst = Math.max(worst, o * (w > 1 ? 1 : 0.6));
    size += w * sizeOf(b, p.x, p.y);
    // Anyone standing in front of the lens.
    for (const q of all) {
      if (q.id === p.id) continue;
      const d = Math.hypot(q.x - pose.x, q.y - pose.y);
      if (d < 3 && pose.z < 4) crowd += w;
      else {
        const s2 = Math.hypot(p.x - pose.x, p.y - pose.y);
        if (pose.z < 6 && d < s2 * 0.45 && pointIn(b, q.x, q.y, 1.2)) crowd += w * 0.5;
      }
    }
    if (postBlocks(pose.x, pose.y, pose.z, p.x, p.y, 1.2)) post += w;
    const toEye = Math.atan2(pose.y - p.y, pose.x - p.x);
    face += w * Math.cos(toEye - p.f);
    if (opt.sun !== null && Math.cos(toEye - opt.sun) < -0.6) back += w;
    wsum += w;
  }
  const mid = shot.poseAt(shot.dur / 2), tgt = tape.P(beat.subject, shot.timeAt(shot.dur / 2)[0]);
  const view = ang(mid, tgt);
  // Yaw travel, a proxy for how busy the shot is.
  const p0 = shot.poseAt(0), p1 = shot.poseAt(shot.dur);
  const pan = Math.abs(wrap(Math.atan2(p1.ly - p1.y, p1.lx - p1.x) - Math.atan2(p0.ly - p0.y, p0.lx - p0.x))) / shot.dur;
  return { vis: vis / wsum, occ: occ / wsum, worst, size: size / wsum, crowd: crowd / wsum, post: post / wsum, face: face / wsum, back: back / wsum, view, pan, ex: mid.x - tgt.x };
}

function rate(j, beat, kind, prev, opt) {
  let s = (beat.prefer[kind] ?? 0.5) * 1.0;
  s -= (1 - j.vis) * 6;
  s -= j.occ * 3.2 + j.worst * 0.6;
  s -= Math.min(2, j.crowd) * 1.2 + j.post * 2;
  const want = beat.want || 0.33;
  s -= Math.abs(Math.log(Math.max(0.02, j.size) / want)) * 0.9;
  if (beat.face !== 0) s += clamp(j.face, -1, 1) * 0.18 * (beat.face ?? 1);
  s -= j.back * 0.2;
  if (j.pan > 0.8) s -= (j.pan - 0.8) * 1.5;
  if (prev) {
    if (prev.kind === kind) s -= 1.2;
    const dv = Math.abs(wrap(j.view - prev.j.view));
    if (dv < 30 * DEG && Math.abs(j.size - prev.j.size) < 0.12) s -= 0.8;   // jump cut
    // The line: keep play running the same way across the screen.
    const a = Math.cos(prev.j.view), c = Math.cos(j.view);
    if (Math.abs(a) > 0.35 && Math.abs(c) > 0.35 && a * c < 0) s -= 0.7;
  }
  if (opt.recent && opt.recent.includes(kind)) s -= 0.25;
  return s;
}

// -------------------------------------------------------------- the edit

function edits(tape, A, style) {
  const { P } = tape;
  const body = (pts, id, t, pad = 0.7) => { const p = P(id, t); pts.push([p.x, p.y, 0], [p.x, p.y, BODY], [p.x + pad, p.y, 1], [p.x - pad, p.y, 1], [p.x, p.y + pad, 1], [p.x, p.y - pad, 1]); return p; };
  const one = (id, other, reach = 4, ballIn = 0) => (t, ball) => {
    const pts = [], p = body(pts, id, t);
    const c = [p.x, p.y, 1.15];
    if (other) { const q = P(other, t), d = Math.hypot(q.x - p.x, q.y - p.y); if (d < reach * 1.6) { const k = 1 - smooth((d - reach) / (reach * 0.6)); pts.push([lerp(p.x, q.x, k), lerp(p.y, q.y, k), 1.9], [lerp(p.x, q.x, k), lerp(p.y, q.y, k), 0.1]); } }
    if (ballIn && ball.air) {
      const d = Math.hypot(ball.x - p.x, ball.y - p.y), k = 1 - smooth((d - ballIn) / (ballIn * 0.8));
      if (k > 0) pts.push([lerp(p.x, ball.x, k), lerp(p.y, ball.y, k), lerp(1.5, ball.z, k)]);
    }
    return { c, pts };
  };
  const whole = (t, ball) => {
    const pts = [];
    if (A.relT === null || t < A.relT) {
      const q = body(pts, A.relT === null ? A.subject : A.qb, t, 3);
      if (A.other && A.relT === null) body(pts, A.other, t);
      if (A.relT !== null) for (const d of [-6, 6]) pts.push([q.x + d, q.y + 8, 1]);
      return { c: [q.x, q.y + 3, 1], pts };
    }
    const sub = body(pts, A.subject, t, 2);
    pts.push([ball.x, ball.y, ball.z], [ball.x, ball.y, 0.5]);
    const left = smooth((t - A.relT) / Math.min(1.2, A.T));
    pts.push([lerp(A.from.x, ball.x, left), lerp(A.from.y, ball.y, left), 1]);
    return { c: [(sub.x + ball.x) / 2, (sub.y + ball.y) / 2, 1.2], pts };
  };
  const qbF = one(A.qb, null, 0, 7);
  const E = [];
  const S0 = A.start, end = A.end;
  const wide = { broadcast: 1, skycam: 0.8, reverse: 0.55, endzone: 0.5 };
  const add = (o) => { o.t0 = clamp(o.t0, S0, end); o.t1 = clamp(o.t1, S0, end); if (o.t1 - o.t0 > 0.25) E.push({ fast: 1, slow: 1, width: 0.5, hold: 0, ...o }); };

  if (style === "single" || A.kind === "away" || (A.relT === null && A.kind !== "sack" && A.runT === null)) {
    const from = Math.max(S0, (A.relT ?? A.keyT) - 1.5);
    if (A.kind === "away") add({ type: "wide", subject: A.qb, t0: from, t1: Math.min(end, A.relT + 1.0), key: A.relT, slow: 0.7, frame: qbF, prefer: { broadcast: 1, skycam: 0.8 }, want: 0.16 });
    else add({ type: "wide", subject: A.subject, other: A.other, t0: Math.max(S0, A.runT !== null && A.relT === null ? S0 : from), t1: Math.min(end, A.keyT + 4), key: A.keyT, slow: 0.6, hold: 0.4, ball: true, frame: whole, prefer: { broadcast: 1 }, want: 0.13 });
    return E;
  }
  if (A.kind === "sack") {
    const pair = (t, ball) => one(A.qb, A.other, 6)(t, ball);
    add({ type: "wide", subject: A.qb, other: A.other, t0: end - 2.2, t1: end - 0.5, key: null, frame: (t, b) => one(A.qb, A.other, 12)(t, b), prefer: { skycam: 1, endzone: 0.8, broadcast: 0.8 }, want: 0.2, scale: 0.85 });
    add({ type: "hit", subject: A.qb, other: A.other, t0: end - 1.1, t1: end, key: end - 0.25, fast: 0.8, slow: 0.3, width: 0.6, hold: 0.5, frame: pair, prefer: { iso: 1, pocket: 0.9, orbit: 0.85, slash: 0.8, cart: 0.5, headon: 0.5 }, want: 0.32 });
    return E;
  }
  if (A.relT === null) {
    add({ type: "wide", subject: A.subject, other: A.tackler, t0: S0, t1: Math.min(end, A.runT + 1.2), key: A.runT, slow: 0.8, frame: whole, prefer: wide, want: 0.14 });
    add({ type: "run", subject: A.subject, other: A.tackler, t0: Math.max(A.runT, end - 2.5), t1: end, key: end - 0.3, slow: 0.4, width: 0.6, hold: 0.4, frame: one(A.subject, A.tackler, 4), prefer: { headon: 1, cart: 0.9, chase: 0.8, iso: 0.7, orbit: 0.6, broadcast: 0.4 }, want: 0.3 });
    return E;
  }
  const big = A.story === "deep" || A.story === "touchdown" || A.kind === "int" || A.yards >= 20 || A.runFor > 2.5;
  const impact = { iso: 1, headon: 0.95, slash: 0.85, orbit: 0.75, cart: 0.7, reverse: 0.45 };
  if (A.story === "breakup" || A.kind === "int") { impact.orbit = 0.95; impact.slash = 0.95; }
  if (A.story === "short") { impact.slash = 1; impact.cart = 0.8; }
  const cut = A.relT + Math.min(0.45, A.T * 0.35);
  if (big && A.T > 0.9) {
    add({ type: "release", subject: A.qb, t0: A.relT - 1.0, t1: cut, key: A.relT, slow: 0.55, width: 0.4, ball: true, frame: qbF, prefer: { shoulder: 1, pocket: 0.9, cart: 0.6, endzone: 0.5 }, want: 0.38, face: 0.5 });
    add({ type: "catch", subject: A.subject, other: A.other, t0: Math.max(A.relT, A.keyT - Math.min(1.3, Math.max(0.6, A.T))), t1: Math.min(end, A.keyT + (A.runFor > 1.8 ? 0.8 : 1.8)), key: A.keyT, slow: 0.3, width: 0.5, hold: end - A.keyT < 0.3 ? 0.5 : 0, ball: true, frame: one(A.subject, A.other, 4, 10), prefer: impact, want: 0.36 });
  } else {
    add({ type: "wide", subject: A.subject, other: A.other, t0: A.relT - 1.0, t1: Math.min(end, A.keyT + (A.runFor > 1.8 ? 0.6 : 1.5)), key: A.keyT, slow: 0.75, ball: true, frame: whole, prefer: wide, want: 0.13, hold: A.runFor ? 0 : 0.3 });
    if (A.runFor <= 1.8) add({ type: "catch", subject: A.subject, other: A.other, t0: Math.max(A.relT + A.T * 0.3, A.keyT - 0.8), t1: Math.min(end, A.keyT + 0.9), key: A.keyT, fast: 0.7, slow: 0.33, width: 0.45, hold: end - A.keyT < 0.3 ? 0.45 : 0, ball: true, frame: one(A.subject, A.other, 4, 10), prefer: impact, want: 0.36 });
  }
  if (A.runFor > 1.8) {
    const from = Math.max(A.keyT + (big && A.T > 0.9 ? 0.7 : -0.2), end - 3.2);
    add({ type: "run", subject: A.subject, other: A.tackler, t0: from, t1: end, key: end - 0.3, slow: 0.45, width: 0.6, hold: 0.4, line: ang(A.to, A.stop), frame: one(A.subject, A.tackler, 4), prefer: { headon: 1, cart: 0.95, chase: 0.85, skycam: 0.6, slash: 0.6 }, want: 0.3 });
  }
  return E;
}

// Options:
//   aspect   width / height
//   style    "directed" (default), "fixed" (template, no scoring), "single"
//   force    one shot kind for every beat
//   sun      compass angle the light comes from (null to ignore)
//   recent   shot kinds shown lately, for variety
//   steady   no handheld drift
export function createReplay(s, frames, o = {}) {
  if (!frames || frames.length < 2) return null;
  const opt = { aspect: 16 / 9, style: "directed", sun: 212 * DEG, ...o };
  const tape = readTape(s, frames), A = analyze(tape);
  const beats = edits(tape, A, opt.style);
  const shots = [];
  // Home side: the sunlit left side unless the action hugs the right.
  const home = opt.sun !== null && Math.cos(opt.sun) > 0 ? 1 : -1;
  let prev = null, clock = 0;
  for (const beat of beats) {
    const kinds = Object.entries(beat.prefer).filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]).map(([k]) => k);
    let cands = [];
    if (opt.force) cands = [[opt.force, home, 1]];
    else if (opt.style !== "directed") cands = [[kinds[0], home, 1]];
    else for (const k of kinds) for (const side of k === "all22" ? [home] : [home, -home]) for (const v of ["broadcast", "all22"].includes(k) ? [1] : [0, 2]) cands.push([k, side, v]);
    let best = null;
    for (const [k, side, v] of cands) {
      const sh = bake(tape, A, beat, k, side, v, opt);
      sh.j = judge(tape, A, sh, beat, opt);
      sh.score = rate(sh.j, beat, k, prev, opt) + (side === home ? 0.08 : 0);
      if (!best || sh.score > best.score) best = sh;
    }
    best.start = clock; clock += best.dur; best.beatInfo = { t0: beat.t0, t1: beat.t1, key: beat.key, other: beat.other || null };
    shots.push(best); prev = best;
  }
  const pose = { x: 0, y: 0, z: 0, lx: 0, ly: 0, lz: 0, fov: 30, roll: 0, cut: false, shot: "", focus: [0, 0], subject: null };
  const out = { t: 0, speed: 1, index: 0, label: "", beat: "", pose, tape: { t: 0, step: 0, fraction: 0, phase: "live" }, done: false };
  let lastIndex = -1;
  return {
    story: A.story, play: A, shots, duration: clock,
    sample(time) {
      const u = clamp(time, 0, clock);
      let i = 0;
      while (i < shots.length - 1 && u >= shots[i].start + shots[i].dur) i++;
      const sh = shots[i], local = u - sh.start;
      const [t, v] = sh.timeAt(local);
      sh.poseAt(local, pose);
      pose.cut = i !== lastIndex; lastIndex = i;
      pose.shot = sh.kind; pose.subject = sh.subject; pose.focus = sh.focusAt(local);
      const f = tape.at(t), st = Math.floor(f);
      Object.assign(out.tape, { t: (st + 1) / HZ, step: st, fraction: f - st, phase: tape.phase(t) });
      Object.assign(out, { t, speed: v, index: i, label: sh.label, beat: sh.beat, done: time >= clock });
      return out;
    },
  };
}
