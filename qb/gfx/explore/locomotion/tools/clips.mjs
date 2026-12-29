// Turns prepared cycles and one-shots into library entries. Shared by
// bake.mjs and swap.mjs.
import { wrap, qmul, qrot } from "../math.js";
import { makeFK, forward } from "../rig.js";
import { sectorOf } from "../library.js";
import { sampleGlb } from "./common.mjs";
import { resampleLoop, closeLoop, findLoop, makeLoop, smoothLoop, labelContacts, align, pinFeet, setRootYaw } from "./cycle.mjs";
import { mirrorFrame, clone, blur, at3, contacts } from "./retarget.mjs";
import { mirrorTake, turnCenter, velocities, quicken, rebase, resample } from "./oneshot.mjs";

export const r3 = (v) => Math.round(v * 1000) / 1000;
export const speedOf = (f) => Math.hypot(f.v[0], f.v[1]);
const round = (m) => { for (const k in m) if (typeof m[k] === "number") m[k] = r3(m[k]); return m; };

// c: { frames, dur, speed, heading, duty, wins? }
export function cycleEntry(name, c, src, role = "gait", n = 40) {
  const P = c.frames.length, frames = n && n !== P ? resampleLoop(c.frames, n) : c.frames;
  for (const f of frames) { f.root = [0, 0, 0]; f.v = [Math.sin(c.heading) * c.speed, Math.cos(c.heading) * c.speed]; }
  const meta = round({ name, type: "cycle", role, loop: true, dur: c.dur, speed: c.speed, dir: c.heading, duty: c.duty, src });
  if (c.wins) meta.win = c.wins.flatMap(([a, l]) => [+((((a / P) % 1) + 1) % 1).toFixed(4), +(l / P).toFixed(4)]);
  return { meta, frames };
}
// The opposite side of a sideways cycle, still landing the left foot first.
export function mirrorCycle(c) {
  const P = c.frames.length, M = c.frames.map(mirrorFrame), sh = Math.round(c.wins[1][0] - c.wins[0][0]), h = ((sh % P) + P) % P;
  return { ...c, heading: -c.heading, frames: [...M.slice(h), ...M.slice(0, h)], wins: [c.wins[1], c.wins[0]].map(([a, l]) => [(((a - h) % P) + P) % P, l]) };
}

// Touchdowns [[time, count]] read off the contact labels, when they alternate
// cleanly. Even counts are the left foot.
export function findClock(c) {
  const F = c.frames, hits = [];
  for (let s = 0; s < 2; s++) for (let i = 1; i < F.length; i++) if (F[i].c[s] > 0.5 && F[i - 1].c[s] <= 0.5) hits.push([i / c.fps, s]);
  hits.sort((a, b) => a[0] - b[0]);
  let best = [];
  for (let i = 0, run = []; i < hits.length; i++) {
    const p = hits[i - 1];
    if (!p || p[1] === hits[i][1] || hits[i][0] - p[0] > 0.6 || hits[i][0] - p[0] < 0.12) run = [];
    run.push(hits[i]);
    if (run.length > best.length) best = run.slice();
  }
  return best.length >= 3 ? best.map(([t, s], i) => [r3(t), best[0][1] + i]) : null;
}

// c: { frames, fps, dur, peak, mid?, clock?, from?, full? }
// full: made for game speed, so it plays without the gait cycle mixed under it.
export function shotEntries(name, c, type, src, { use = false, mirror = true } = {}) {
  const n0 = c.frames.length;
  let mid = c.mid;
  if (mid === undefined && type !== "free") {
    const i = type === "cut" || type === "turn" ? turnCenter(c) : Math.max(0, c.frames.findIndex((f) => (type === "start" ? speedOf(f) > 1 : speedOf(f) < 1)));
    mid = i / c.fps;
  }
  const make = (nm, v, flip) => {
    const meta = { name: nm, type, loop: false, dur: v.dur, peak: v.peak, src };
    if (use) meta.use = true;
    if (type !== "free") Object.assign(meta, { mid, turn: c.swing ? (flip ? -c.swing : c.swing) : v.frames[n0 - 1].root[2] - v.frames[0].root[2], vin: c.vin ?? speedOf(c.frames[Math.round(n0 * 0.1)]), vout: speedOf(c.frames[Math.round(n0 * 0.85)]) });
    if (c.full) meta.full = true;
    if (c.from) meta.from = c.from;
    if (c.clock) meta.clock = c.clock.map(([t, k]) => [t, k + (flip ? 1 : 0)]);
    return { meta: round(meta), frames: v.frames };
  };
  return mirror ? [make(name, c, false), make(name + "~", mirrorTake(c), true)] : [make(name, c, false)];
}

// ---- Importing clips in the characters clip format.

// Moves travel keyed on the `root` bone onto the pelvis.
export function foldRoot(clip, rig) {
  const m = clip.mov[0], r = clip.rot[0];
  if (!(m && m.v.some((x) => Math.abs(x) > 1e-3)) && !(r && r.v.some((x, i) => Math.abs(x - +(i % 4 === 3)) > 1e-3))) return clip;
  const n = Math.max(1, Math.round(clip.duration * 60)), t = Float32Array.from({ length: n + 1 }, (_, i) => (i / n) * clip.duration);
  const P = new Float32Array((n + 1) * 3), Q = new Float32Array((n + 1) * 4), carrier = { ...clip, rot: [], mov: [null, m] };
  t.forEach((s, i) => {
    const f = sampleGlb(clip, rig, s), d = m ? sampleGlb(carrier, rig, s).p : [0, 0, 0];
    qmul(Q, i * 4, f.q, 0, f.q, 4); qrot(P, i * 3, f.q, 0, f.p[0], f.p[1], f.p[2]);
    for (let k = 0; k < 3; k++) P[i * 3 + k] += d[k];
  });
  const rot = [...clip.rot], mov = [...clip.mov];
  delete rot[0]; delete mov[0]; rot[1] = { t, v: Q }; mov[1] = { t, v: P };
  return { ...clip, rot, mov };
}

// Fraction-of-cycle contact windows [[start, length]] per foot from a
// `contact` extra, or null when it is missing or has several windows.
function extraWins(c) {
  const one = (iv) => (Array.isArray(iv) && iv.length === 2 && typeof iv[0] === "number" ? iv : Array.isArray(iv) && iv.length === 1 ? iv[0] : null);
  const w = c.contact && [one(c.contact.l), one(c.contact.r)];
  if (!w || !w[0] || !w[1]) return null;
  if (w.some(([a, b]) => a === 0 && b === 1)) return null;
  return w.map(([a, b]) => [a, (b - a + 1) % 1]);
}

const AXIS = [0, Math.PI / 2, -Math.PI / 2, Math.PI];

// The fastest steady 1.6 s of a long take, so that speeding up or coasting to
// a stop stays out of the loop search.
function steadySpan(F) {
  const n = F.length, span = 96, sp = (i) => { const a = F[i - 8].root, b = F[i + 8].root; return Math.hypot(b[0] - a[0], b[1] - a[1]) * 3.75; };
  if (n < span + 60) return [8, n - 9];
  let best = 12, top = -1;
  for (let s = 12; s + span <= n - 13; s += 4) {
    let lo = 1e9; for (let i = s + 8; i <= s + span - 8; i += 8) lo = Math.min(lo, sp(i));
    if (lo > top) { top = lo; best = s; }
  }
  return [best, best + span];
}
const travelDir = (F, i) => { const a = F[Math.max(0, i - 10)].root, b = F[Math.min(F.length - 1, i + 10)].root; return wrap(Math.atan2(b[0] - a[0], b[1] - a[1]) - F[i].root[2]); };

// A gait cycle ready to blend: one stride, phase 0 at the left touchdown,
// travel along one of the four axes, stance feet pinned. Accepts an in-place
// loop or a longer take with root motion. `axis` forces the direction;
// `window` limits the loop search to [t0, t1] seconds.
export function importCycle(ctx, clip, { pin = true, heading = clip.heading, speed = clip.speed, axis, window } = {}) {
  let c;
  if (clip.loop === false || (!clip.loop && !clip.contact && clip.duration > 1.6)) {
    const F = rootFrames(ctx, clip, speed, heading || 0).frames;
    if (F.length < 45) throw new Error("take is too short to find a stride");
    const [from, to] = window ? window.map((t) => Math.max(0, Math.min(F.length - 1, Math.round(t * 60)))) : steadySpan(F);
    const W = findLoop(ctx.rig, F, { min: 22, max: 70, from, to });
    if (!W) throw new Error("no stride found in that window");
    c = smoothLoop(makeLoop(ctx, F, W, heading ?? travelDir(F, Math.round(W.s + W.P / 2))));
  } else {
    const strides = clip.strides || 1, dur = clip.duration / strides, n = Math.round(Math.min(64, Math.max(32, dur * 80)));
    const G = Array.from({ length: n + 1 }, (_, i) => ({ ...clone(sampleGlb(clip, ctx.rig, (i / n) * dur)), root: [0, 0, 0] }));
    const dx = G[n].p[0] - G[0].p[0], dz = G[n].p[2] - G[0].p[2], travel = Math.hypot(dx, dz);
    if (travel > 0.1) G.forEach((g, i) => { g.p[0] -= (dx * i) / n; g.p[2] -= (dz * i) / n; });
    speed ||= travel / dur;
    if (!speed) throw new Error("no ground speed: set the `speed` extra");
    c = { frames: closeLoop(G), dur, speed, heading: heading ?? (travel > 0.1 ? Math.atan2(dx, dz) : 0) };
    const w = extraWins(clip);
    // Contacts far shorter or longer than a gait allows are read again from the feet.
    if (w && w.every(([, l]) => l > 0.16 && l < 0.72)) { c.wins = w.map(([a, l]) => [a * n, l * n]); c.duty = (w[0][1] + w[1][1]) / 2; }
  }
  const to = axis ?? AXIS[sectorOf(wrap(c.heading))], off = Math.abs(wrap(to - c.heading)) > 1e-3 ? wrap(to - c.heading) : 0;
  c.off = off;
  for (const f of c.frames) { f.root = [0, 0, 0]; if (off) setRootYaw(f, -off); f.root[2] = 0; }
  if (off) c.heading = to;
  for (const m of [0, 2]) { const mean = c.frames.reduce((s, f) => s + f.p[m], 0) / c.frames.length; for (const f of c.frames) f.p[m] -= mean; }
  if (!c.wins) labelContacts(ctx, c);
  align(c);
  if (pin) pinFeet(ctx, c);
  return c;
}

// Samples an in-world clip at 60 fps and splits travel and facing out of the
// pelvis into each frame's root.
function rootFrames(ctx, clip, speed = clip.speed, heading = clip.heading || 0) {
  const rig = ctx.rig, n = Math.round(clip.duration * 60), fps = n / clip.duration, fk = makeFK();
  const F = [], track = [], yaw = [], shoes = [];
  for (let i = 0; i <= n; i++) {
    const f = clone(sampleGlb(clip, rig, i / fps)), g = forward(rig, f, fk);
    const l = at3(g, 12), r = at3(g, 22), ls = at3(g, 8), rs = at3(g, 18);
    track.push([(l[0] + r[0]) / 2, (l[2] + r[2]) / 2]);
    // Facing from the hip and shoulder lines (+X left).
    let y = Math.atan2(-(l[2] - r[2]) - (ls[2] - rs[2]), l[0] - r[0] + ls[0] - rs[0]);
    if (i) y = yaw[i - 1] + wrap(y - yaw[i - 1]);
    yaw.push(y); F.push(f);
    shoes.push({ lt: at3(g, 15), la: at3(g, 14), rt: at3(g, 25), ra: at3(g, 24) });
  }
  const moved = Math.max(...track.map(([x, z]) => Math.hypot(x - track[0][0], z - track[0][1])));
  if (moved < 0.5 && !clip.root_motion) {
    if (!speed) throw new Error("no root motion in the pelvis track and no `speed` extra");
    const vx = Math.sin(heading) * speed, vz = Math.cos(heading) * speed;
    F.forEach((f, i) => { f.root = [(vx * i) / fps, (vz * i) / fps, 0]; shoes[i].shift = [(vx * i) / fps, 0, (vz * i) / fps]; });
    for (const s of shoes) for (const k of ["lt", "la", "rt", "ra"]) s[k] = s[k].map((v, m) => v + s.shift[m]);
  } else {
    // Keep the facing of the first frames as the zero of the take, rounded to
    // the nearest quarter turn so that sway is not read as heading.
    const zero = Math.round(yaw[0] / (Math.PI / 2)) * (Math.PI / 2);
    const rx = blur(track.map((t) => t[0] - track[0][0]), 9, true), rz = blur(track.map((t) => t[1] - track[0][1]), 9, true), ry = blur(yaw.map((y) => y - yaw.slice(0, 10).reduce((a, b) => a + b) / 10), 10, true);
    F.forEach((f, i) => { f.root = [track[0][0] + rx[i], track[0][1] + rz[i], 0]; f.p[0] -= f.root[0]; f.p[2] -= f.root[1]; setRootYaw(f, zero + ry[i]); });
  }
  const sp = F.map((_, i) => { const a = F[Math.max(0, i - 3)].root, b = F[Math.min(n, i + 3)].root; return (Math.hypot(b[0] - a[0], b[1] - a[1]) * fps) / (Math.min(n, i + 3) - Math.max(0, i - 3)); });
  const con = contacts(shoes, sp);
  F.forEach((f, i) => { f.c[0] = con[0][i]; f.c[1] = con[1][i]; });
  return { frames: F, fps };
}
// {l: [[t0, t1], ...], r: [...]} in seconds.
const spans = (k) => (Array.isArray(k?.l) && Array.isArray(k?.r) ? [k.l, k.r] : null);

// Keeps the part of a long take around the move itself.
function trim(c, type, window, mark) {
  const F = c.frames, n = F.length, at = (s) => Math.round(s * c.fps), v = F.map(speedOf);
  let a = 0, b = n;
  if (window) [a, b] = window.map((t) => Math.max(0, Math.min(n, at(t))));
  else if (type === "cut" || type === "turn") { const m = mark === undefined ? turnCenter(c) : at(mark); a = Math.max(0, m - at(0.7)); b = Math.min(n, m + at(1.0)); }
  else if (type === "start" && mark !== undefined) { a = Math.max(0, at(mark - 0.1)); b = Math.min(n, a + at(1.9)); }
  else if (type === "start") {
    let s = Math.max(0, v.findIndex((x) => x > 0.6)), m = s; while (m < n - 1 && v[m] < c.peak * 0.9) m++;
    a = Math.max(0, s - at(0.1)); b = Math.min(n, m + at(0.3), s + at(1.8));
  } else if (type === "stop" && c.dur > 2) {
    let s = v.findIndex((x) => x > c.peak * 0.85), m = s; while (m < n - 1 && v[m] > c.peak * 0.85) m++;
    s = m; while (s < n - 1 && v[s] > 0.5) s++;
    a = Math.max(0, m - at(0.3)); b = Math.min(n, s + at(0.5));
  }
  if (b - a < at(0.5)) throw new Error("take is too short");
  const out = velocities({ frames: rebase(F.slice(a, b)), fps: c.fps });
  if (type === "start" && mark !== undefined && mark >= a / c.fps && mark <= b / c.fps) out.mid = mark - a / c.fps;
  return out;
}

// A one-shot ready for the state machine.
export function importShot(ctx, clip, { pin = true, type, window } = {}) {
  const R = rootFrames(ctx, clip);
  let c = velocities({ frames: R.frames, fps: R.fps });
  // `contacts` replaces what was read off the feet. `planted` lists only the
  // steps an exporter locked, so it adds to them.
  const marks = spans(clip.contacts) || spans(clip.planted), exact = !!spans(clip.contacts);
  if (marks) c.frames.forEach((f, i) => { for (let s = 0; s < 2; s++) if (marks[s].some(([a, b]) => i / c.fps >= a && i / c.fps <= b)) f.c[s] = 1; else if (exact) f.c[s] = 0; });
  // `go` is when a start leaves. `cut_at` only helps find the cut in a long
  // take, since a planned time can miss the moment the body turns.
  const mark = type === "cut" || type === "turn" ? clip.cut_at : type === "start" ? clip.go : undefined;
  c = trim(c, type, window, typeof mark === "number" ? mark : undefined);
  if (c.peak < 1 && type !== "free") throw new Error("the pelvis hardly travels");
  if (pin) c = quicken(ctx, c);
  if (c.fps > 45) c = velocities(resample(c, 40));
  c.clock = findClock(c);
  return c;
}
