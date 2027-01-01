// Instant replay director. Given the finished simulation state and its
// tape (app.frames in snap-flow.js), it reads what happened, picks shots
// for the moments that matter and bakes each one's camera path.
//
//   const rp = createReplay(state, frames, { aspect });
//   const at = rp.sample(seconds);   // { t, tape: {step, fraction, t, phase}, speed, label, pose }
// Put frames[at.tape.step] on the players as snap-flow's applyFrame does
// and draw with { ...at.view, focus: at.pose.focus, cut: at.pose.cut },
// where at.view is { state, replay, tape }. Past the whistle it draws the
// hit playing out, on a copy of the state whose result is new, so the
// picture starts the aftermath afresh.
//
// Everything is baked up front, so sampling is deterministic and scrubbable.
import { createAfter, whoFalls } from "../../js/gameday/motion.js";
import { asPlayed } from "../../js/gameday/screen-picture.js";
import { FIELD_W, MID_X, BODY, clamp, lerp, smooth, wrap, tanHalf, fovOf, basis, occlusion, blocked, floorAt, postBlocks, blur, orient, DEG } from "./geom.js";
import { sizeOf, pointIn } from "./metrics.js";
import { measured, shiftOf, tackleOf, longHang } from "./measured.js";

const HZ = 60, BAKE = 20, SLOTS = 7;
export const TAPE_PHASES = ["live", "air", "yac", "dead"];

// ---------------------------------------------------------------- the play

// Where the picture carries everyone in the second after the whistle.
const AFTER_HZ = 30, AFTER_N = 33;
function drift(s, all, f, scale) {
  if (!s.result || s.phase !== "dead" || asPlayed(s.result).oob) return null;
  // A host may have rewound the players already. Borrow them for the pass.
  const K = ["x", "y", "facing", "vx", "vy", "down"], kept = all.map((p) => K.map((k) => p[k]));
  all.forEach((p, i) => K.forEach((k, j) => (p[k] = f[i * SLOTS + j])));
  try { return runAfter(s, all, scale); } finally { all.forEach((p, i) => K.forEach((k, j) => (p[k] = kept[i][j]))); }
}
function runAfter(s, all, scale) {
  const after = createAfter(), fallers = whoFalls(s), down = (id) => fallers.has(id);
  const D = new Float32Array((AFTER_N + 1) * all.length * 2);
  for (let i = 0; i <= AFTER_N; i++) {
    after.update(s, { deadFor: i / AFTER_HZ, dt: 1 / AFTER_HZ, replay: false, fallers, down, scale, shoved: [] });
    all.forEach((p, j) => { const a = after.get(p.id), c = (i * all.length + j) * 2; if (a) { D[c] = a.dx; D[c + 1] = a.dy; } });
  }
  return { D, fallers };
}

// Seconds past the whistle a shot keeps on a recorded fall.
const fallHold = (fall) => clamp(fall.still + 0.3, 1.3, 1.6);

// `aftermath`: carry players on past the last frame as the picture draws them.
// `fall`: where the men brought down are really drawn. See createReplay().
// `scale`: how much larger than life the players are drawn.
export function readTape(s, frames, { aftermath = false, fall = null, scale = 1 } = {}) {
  const all = [...s.offense, ...s.defense], n = all.length, o = n * SLOTS;
  const idx = new Map(all.map((p, i) => [p.id, i]));
  const last = frames.length - 1;
  // Tape time t matches interpolate.js: frame i is at (i + 1) / 60.
  const at = (t) => clamp(t * HZ - 1, 0, last);
  const phase = (t) => TAPE_PHASES[frames[Math.floor(at(t))][o + 4]] || "live";
  const past = aftermath ? drift(s, all, frames[last], scale) : null;
  const fell = past && fall ? fall.ids.filter((id) => idx.has(id)) : [];
  const P = (id, t) => {
    const late = t - (last + 1) / HZ;
    if (past && late > 0) {
      const r = fell.length ? fall.at(id, late) : null;
      if (r) return { id, x: r.x, y: r.y, f: frames[last][idx.get(id) * SLOTS + 2], vx: 0, vy: 0, down: r.down ? 1 : 0, body: r.pts };
      const j = idx.get(id), c = j * SLOTS, f = frames[last], g = Math.min(AFTER_N - 1e-6, late * AFTER_HZ), i = Math.floor(g), k = g - i;
      const a = (i * n + j) * 2, b = a + n * 2, D = past.D;
      return { id, x: f[c] + lerp(D[a], D[b], k), y: f[c + 1] + lerp(D[a + 1], D[b + 1], k), f: f[c + 2], vx: 0, vy: 0, down: past.fallers.has(id) && late > 0.4 ? 1 : f[c + 5] };
    }
    const f = at(t), i = Math.floor(f), k = f - i, A = frames[i], B = frames[Math.min(last, i + 1)], c = idx.get(id) * SLOTS;
    const far = Math.hypot(B[c] - A[c], B[c + 1] - A[c + 1]) > 1.5 ? 0 : k;
    return { id, x: A[c] + (B[c] - A[c]) * far, y: A[c + 1] + (B[c + 1] - A[c + 1]) * far, f: A[c + 2], vx: A[c + 3], vy: A[c + 4], down: A[c + 5] };
  };
  const B = (t) => {
    if (past && t > (last + 1) / HZ && idx.has(s.carrier)) { const q = P(s.carrier, t); return { x: q.x, y: q.y, z: 1.3 * scale, air: false }; }
    const f = at(t), i = Math.floor(f), k = f - i, A = frames[i], C = frames[Math.min(last, i + 1)];
    const ph = TAPE_PHASES[A[o + 4]];
    if (ph === "live") { const q = P(s.qb.id, t); return { x: q.x, y: q.y, z: 1.5 * scale, air: false }; }
    if (ph === "yac" && idx.has(s.carrier)) { const q = P(s.carrier, t); return { x: q.x, y: q.y, z: 1.3 * scale, air: false }; }
    if (idx.has(s.carrier) && A[o + 3] !== 1) { const q = P(s.carrier, t); return { x: q.x, y: q.y, z: 1.3 * scale, air: false }; }
    if (A[o + 3] !== 1 && A[o] === 0 && A[o + 1] === 0) { const q = P(s.qb.id, t); return { x: q.x, y: q.y, z: scale, air: false }; }
    const live = A[o + 3] === C[o + 3] ? k : 0;
    return { x: A[o] + (C[o] - A[o]) * live, y: A[o + 1] + (C[o + 1] - A[o + 1]) * live, z: A[o + 2] + (C[o + 2] - A[o + 2]) * live, air: A[o + 3] === 1 };
  };
  const everyone = (t) => all.map((p) => P(p.id, t));
  return { s, all, idx, n, last, scale, len: (last + 1) / HZ, t0: 1 / HZ, at, phase, P, B, everyone, frames, fell, hold: fell.length ? fallHold(fall) : 0 };
}

// For a tape that runs on past the whistle: when play stopped, when the
// thrown ball came down, and who carried it.
function whistleOf(tape) {
  const { s, frames, n, last } = tape, o = n * SLOTS, r = asPlayed(s.result) || {};
  const at = (i) => (i + 1) / HZ, has = (id) => (id && tape.idx.has(id) && id !== s.qb.id ? id : null);
  let dead = last;
  if (frames[last][o + 4] === 3) while (dead > 0 && frames[dead - 1][o + 4] === 3) dead--;
  const air = frames.findIndex((f) => f[o + 4] === 1);
  let land = null;
  if (air >= 0) { let i = air; while (i < last && frames[i][o + 4] === 1) i++; land = at(i); }
  const carrier = has(s.carrier) || (r.kind === "complete" ? has(r.catcher) : r.kind === "int" ? has(r.by) : r.kind === "run" ? has(s.byRole && s.byRole.rb && s.byRole.rb.id) : null);
  let run = null, runner = null;
  if (air < 0 && r.kind === "scramble") {
    const t = [s.tucked, s.crossedAt, s.scramble && s.scramble.t0].filter((v) => Number.isFinite(v) && v > 0);
    let i = t.length ? Math.min(...t) * HZ - 1 : frames.findIndex((f) => f[tape.idx.get(s.qb.id) * SLOTS + 1] > s.los);
    if (i < 0) i = dead * 0.4;
    run = at(clamp(Math.round(i), 0, dead)); runner = s.qb.id;
  } else if (air < 0 && carrier && Number.isFinite(s.handoffT)) run = clamp(s.handoffT, tape.t0, at(dead));
  return { end: at(dead), land, carrier: carrier || runner, run };
}

// What happened and when. With `whistle`, a tape that runs on past the
// whistle is read up to it: A.end stays the tape's end and A.whistle is
// when play stopped.
export function analyze(tape, { whistle = false } = {}) {
  const { s, frames, n, P } = tape, o = n * SLOTS;
  const r = asPlayed(s.result) || {}, ti = s.throwInfo;
  const first = (ph) => { const k = TAPE_PHASES.indexOf(ph); const i = frames.findIndex((f) => f[o + 4] === k); return i < 0 ? null : (i + 1) / HZ; };
  const W = whistle ? whistleOf(tape) : null;
  const end = W ? W.end : tape.len, carrier = W ? W.carrier : s.carrier;
  const A = { kind: ti && ti.throwaway ? "away" : r.kind || "other", qb: s.qb.id, start: tape.t0, end, yards: r.yards || 0, td: !!r.td && !r.penalty };
  const nearest = (list, x, y, t, not) => { let b = null, bd = 1e9; for (const p of list) { if (p.id === not) continue; const q = P(p.id, t), d = Math.hypot(q.x - x, q.y - y); if (d < bd) { bd = d; b = p.id; } } return { id: b, d: bd }; };
  const has = (id) => (id && tape.idx.has(id) ? id : null);
  A.airT = first("air"); A.runT = first("yac");
  if (W && A.runT === null) A.runT = W.run;
  if (ti && A.airT !== null) {
    A.relT = W ? clamp(ti.t, A.airT - 2 / HZ, A.airT) : ti.t;
    A.from = P(A.qb, A.relT);
    A.keyT = A.runT ?? (W ? W.land : end);
    A.T = Math.max(0.1, A.keyT - A.relT);
    const b = tape.B(Math.max(A.airT, A.keyT - 1 / HZ));
    A.to = (s.ball && s.ball.target) || b;
    A.air = A.to.y - s.los;
    A.dist = Math.hypot(A.to.x - A.from.x, A.to.y - A.from.y);
    A.heading = Math.atan2(A.to.y - A.from.y, A.to.x - A.from.x);
    A.apex = (s.ball && s.ball.apex) || 3;
    A.target = has(ti.targetId);
    A.subject = A.kind === "away" ? A.qb : has(carrier) || A.target || has(r.by) || A.qb;
    if (W && A.kind !== "away" && A.subject === A.qb) A.subject = nearest(s.offense, A.to.x, A.to.y, A.keyT, A.qb).id || A.qb;
    if (A.kind === "int") { A.subject = has(carrier) || has(r.by) || nearest(s.defense, A.to.x, A.to.y, A.keyT).id; A.other = A.target; }
    else if (A.target) { const q = P(A.subject, A.keyT), m = nearest(s.defense, q.x, q.y, A.keyT); A.other = m.d < 5 ? m.id : null; A.sep = m.d; }
    if (W && A.kind === "incomplete" && has(r.by) && r.by !== A.subject) { A.other = r.by; const q = P(A.subject, A.keyT), m = P(r.by, A.keyT); A.sep = Math.hypot(q.x - m.x, q.y - m.y); }
    if (A.kind === "away") { A.keyT = A.relT + 0.2; }
  } else {
    A.from = P(A.qb, 0);
    A.relT = null;
    if (A.runT !== null && has(carrier)) { A.kind = A.kind === "other" ? "run" : A.kind; A.subject = carrier; A.keyT = A.runT; }
    else { A.subject = A.qb; A.keyT = end; A.other = has(r.by) && r.by !== A.qb ? r.by : null; }
    A.to = P(A.subject, A.keyT);
    const opp = A.other ? P(A.other, Math.max(0, end - 0.6)) : null;
    A.heading = opp ? Math.atan2(A.to.y - opp.y, A.to.x - opp.x) : Math.PI / 2;
    if (A.kind === "sack" && !A.other) A.other = nearest(s.defense, A.to.x, A.to.y, end).id;
  }
  A.runFor = A.runT !== null ? end - A.runT : 0;
  A.stop = P(A.subject, end);
  if (A.runT !== null) A.tackler = has(r.by) || nearest(s.defense, A.stop.x, A.stop.y, end).id;
  if (measured(s)) {
    // Contact, where the whistle used to blow, and the struggle after it.
    const tk = tackleOf(s);
    A.shift = shiftOf(s);
    A.longT = longHang(s, 0.9, 17);
    if (tk && tk.t0 < end && end - tk.t1 < 0.2) {
      A.hitT = clamp(tk.t0, A.runT ?? A.start, end);
      if (A.runT !== null) { A.runFor = A.hitT - A.runT; A.tackler = has(tk.by) || A.tackler; }
      else if (A.relT === null) {
        A.keyT = A.hitT; A.to = P(A.subject, A.keyT); A.other = has(tk.by) || A.other;
        if (A.other) { const opp = P(A.other, Math.max(0, A.hitT - 0.6)); A.heading = Math.atan2(A.to.y - opp.y, A.to.x - opp.x); }
      }
    }
  }
  if (A.kind === "run" || (W && A.relT === null && A.runT !== null)) { A.other = A.tackler; A.heading = Math.atan2(A.stop.y - A.to.y, A.stop.x - A.to.x); }
  if (W) { A.whistle = end; A.landT = W.land; A.end = tape.len; }
  A.story = A.kind === "complete" ? (A.td ? "touchdown" : A.air >= 18 ? "deep" : A.runFor > 1.8 ? "yac" : "short") : A.kind === "incomplete" && A.sep < 2 ? "breakup" : A.kind;
  return A;
}

// ------------------------------------------------------------------- time

// Playback speed through a shot: `slow` around `key`, `fast` elsewhere.
const pace = (t, key, fast, slow, width) => (key === null || slow >= fast ? fast : lerp(slow, fast, smooth((Math.abs(t - key) - width * 0.5) / (width * 1.4))));
// `through`: seconds past `key` the slow pace lasts, for a struggle.
function timing(t0, t1, key, fast, slow, width = 0.45, hold = 0, through = 0) {
  const speed = through > 0 ? (t) => pace(t > key ? Math.max(key, t - through) : t, key, fast, slow, width) : (t) => pace(t, key, fast, slow, width);
  const ts = [], vs = [];
  let t = t0;
  const step = 1 / 120;
  while (t < t1) { ts.push(t); const v = speed(t); vs.push(v); t += v * step; }
  if (hold) {
    // Run on past the whistle while the hit plays out, back up toward speed.
    t = t1;
    for (let u = 0; t < t1 + hold; u += step) { const v = lerp(speed(t1), Math.max(speed(t1), 0.8), smooth(u / 0.8)); ts.push(t); vs.push(v); t += v * step; }
  }
  ts.push(t1 + hold); vs.push(vs[vs.length - 1] ?? 1);
  return { dur: (ts.length - 1) / 120, at: (u) => { const x = clamp(u * 120, 0, ts.length - 1), i = Math.min(ts.length - 2, Math.floor(x)); if (i < 0) return [t0, 1]; return [lerp(ts[i], ts[i + 1], x - i), vs[i]]; } };
}

// ------------------------------------------------------------------ shots

const ang = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const dirv = (a) => [Math.cos(a), Math.sin(a)];

// Keep an eye off the ground, out of the stands and off the sideline crowd.
function settle(x, y, z, clear) {
  if (z < 4) {
    // Low cameras stay inboard of the benches and the photographers.
    x = clamp(x, -1.5, FIELD_W + 1); y = clamp(y, -12, 112);
  } else { x = clamp(x, -10, FIELD_W + 10); y = clamp(y, -20, 120); }
  z = Math.max(z, floorAt(x, y, clear));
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
  broadcast: { label: "High sideline", sigma: 0.35, fixed: true, make: (c) => ({ eye: tripod(MID_X + c.side * 48, clamp(c.mid.y, 30, 70), 20), half: c.beat === "wide" ? 7.5 : 6 }) },
  hard: { label: "Sideline iso", sigma: 0.28, fixed: true, make: (c) => ({ eye: tripod(MID_X + c.side * 48, clamp(c.key.y + (c.v - 1) * 22, 15, 85), 17), half: 2.4, push: 0.92 }) },
  cart: { label: "Sideline cart", sigma: 0.3, handheld: 0.5, make: (c) => ({ eye: (k, p) => [MID_X + c.side * (MID_X + 1), p.y + 4 + c.v * 8, 2.4], half: 3.0, follow: 0.9 }) },
  skycam: { label: "Skycam", sigma: 0.4, make: (c) => { const a = -Math.PI / 2 + c.side * (0.25 + 0.3 * c.v); return { eye: orbitEye(a, a - c.side * 0.25, 24, 20, 11, 9), half: c.beat === "wide" ? 8 : 5, follow: 0.8 }; } },
  reverse: { label: "Far end zone", sigma: 0.4, make: (c) => ({ eye: tripod(c.mid.x + c.side * (8 + 8 * c.v), clamp(c.mid.y + 40, 60, 118), 13 + c.v * 3), half: c.beat === "wide" ? 8 : 5.5 }) },
  endzone: { label: "Low end zone", sigma: 0.4, make: (c) => ({ eye: tripod(c.mid.x + c.side * (4 + 7 * c.v), Math.max(-13, c.mid.y - 34 - 6 * c.v), 7 + 2 * c.v), half: c.beat === "wide" ? 7 : 5 }) },
  shoulder: { label: "Over the shoulder", sigma: 0.3, handheld: 0.4, make: (c) => { const a = c.line + Math.PI + c.side * (0.28 + 0.22 * c.v); return { eye: orbitEye(a, a + c.side * 0.12, 8, 7, 3.4, 3.6), half: 2.4, look: 0.3, follow: 0.5 }; } },
  pocket: { label: "Pocket iso", sigma: 0.3, handheld: 0.7, make: (c) => { const a = c.line + c.turn * (1.0 + 0.45 * c.v), d = dirv(a); return { eye: tripod(c.key.x + d[0] * 15, c.key.y + d[1] * 15, 2.2 + c.v * 1.2), half: 2.4 }; } },
  iso: { label: "Low iso", sigma: 0.28, handheld: 0.8, make: (c) => { const a = c.line + c.turn * (1.15 + 0.4 * c.v), d = dirv(a), r = 15 + c.v * 3; return { eye: tripod(c.key.x + d[0] * r, c.key.y + d[1] * r, 1.5 + c.v * 1.3), half: 2.5, push: 0.92 }; } },
  headon: { label: "Head-on", sigma: 0.3, handheld: 0.5, make: (c) => { const a = c.run + c.turn * (0.3 + 0.3 * c.v), d = dirv(a); return { eye: (k, p) => [p.x + d[0] * 15, p.y + d[1] * 15, 2.6 + c.v], half: 2.6, follow: 0.7 }; } },
  // From a front corner of the field, ahead of the play.
  slash: { label: "Corner angle", sigma: 0.3, fixed: true, make: (c) => ({ eye: tripod(MID_X + c.side * 46, clamp(c.key.y + 26 + c.v * 8, 20, 118), 13), half: 2.7, push: 0.9 }) },
  orbit: { label: "Orbit", sigma: 0.35, make: (c) => { const a = c.line + c.turn * (0.9 + 0.5 * c.v); return { eye: orbitEye(a, a + c.turn * 0.6, 15, 13, 4.4, 3.8), half: 3.0, follow: 0.7 }; } },
  chase: { label: "Chase", sigma: 0.35, make: (c) => { const a = c.run + Math.PI + c.turn * (0.4 + 0.35 * c.v); return { eye: orbitEye(a, a, 13, 12, 7, 6.5), half: 3.4, follow: 0.45 }; } },
  all22: { label: "All-22", sigma: 0.6, fixed: true, make: (c) => ({ eye: (k, p) => [MID_X, p.y - 28, 42], half: 17, follow: 1 }) },
};

// The bounce of a handheld camera: slow sums of sines, in radians.
const wobble = (t, s) => (Math.sin(t * 1.7 + s) * 0.6 + Math.sin(t * 3.1 + s * 2.3) * 0.3 + Math.sin(t * 0.7 + s * 0.7) * 0.5);

function bake(tape, A, beat, kind, side, v, opt) {
  let def = SHOTS[kind];
  const aspect = opt.aspect;
  const tm = timing(beat.t0, beat.t1, beat.key, beat.fast, beat.slow, beat.width, beat.tail || (opt.aftermath ? beat.hold : 0), beat.through || 0);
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
  let S = def.make(ctx);
  if (beat.rig) {
    const own = beat.rig(kind, S, { ...ctx, tape, t0: beat.t0, t1: beat.t1, aspect }, def);
    if (own) { S = own.S || S; def = own.def || def; }
  }
  if (opt.stage && opt.stage.shot) {
    const fit = opt.stage.shot(kind, S, { ...ctx, tape, kind, t0: beat.t0, t1: beat.t1, of: beat, aspect }, def);
    if (fit) { S = fit.S || S; def = fit.def || def; }
  }

  let T = [], subs = [];
  // A beat with its own operator frames the same for every candidate.
  const kept = beat.operate && beat.kept;
  if (kept && kept.frame === beat.frame && kept.N === N && kept.t0 === beat.t0 && kept.t1 === beat.t1) ({ T, subs } = kept);
  else {
    for (let i = 0; i <= N; i++) {
      const [t] = tm.at(i * du); T.push(t);
      subs.push(beat.frame(t, tape.B(t)));
    }
    if (beat.operate) beat.kept = { frame: beat.frame, N, t0: beat.t0, t1: beat.t1, T, subs };
  }
  const sm = (arr, sg) => { const f = Float64Array.from(arr); return blur(f, sg * BAKE); };
  const cx = sm(subs.map((q) => q.c[0]), S.follow || 0.6), cy = sm(subs.map((q) => q.c[1]), S.follow || 0.6);
  // Aim and lens.
  const W = new Float64Array(N + 1), Y = new Float64Array(N + 1), Pt = new Float64Array(N + 1), D = new Float64Array(N + 1);
  const E = [];
  const port = aspect < 1.2 ? 1.2 / aspect : 1;
  const margin = 0.82;
  const ops = beat.operate && (!beat.operate.fits || beat.operate.fits(beat)) ? beat.operate : null;
  for (let i = 0; i <= N; i++) {
    const k = i / N, q = subs[i];
    let e = S.eye(k, { x: cx[i], y: cy[i] });
    e = def.fixed ? e : settle(...e, opt.clear);
    E.push(e);
    if (ops) continue;
    let ax = q.c[0], ay = q.c[1], az = q.c[2];
    if (S.look) { const d = dirv(line); ax += d[0] * S.look * 4; ay += d[1] * S.look * 4; }
    // Centre on the angular extent of what must be seen.
    const yw = (p) => Math.atan2(p[1] - e[1], p[0] - e[0]), pt = (p) => Math.atan2(e[2] - p[2], Math.hypot(p[0] - e[0], p[1] - e[1]));
    const y0 = yw([ax, ay, az]), p0 = pt([ax, ay, az]);
    let ylo = 0, yhi = 0, plo = 0, phi = 0;
    for (const p of q.pts) { const dy = wrap(yw(p) - y0), dp = pt(p) - p0; ylo = Math.min(ylo, dy); yhi = Math.max(yhi, dy); plo = Math.min(plo, dp); phi = Math.max(phi, dp); }
    const dist = Math.hypot(ax - e[0], ay - e[1], az - e[2]);
    const bias = beat.bias ?? (beat.type === "wide" ? 0.5 : 0.35), yc = y0 + (ylo + yhi) * bias, pc = p0 + (plo + phi) * bias;
    Y[i] = i ? Y[i - 1] + wrap(yc - Y[i - 1]) : yc; Pt[i] = pc; D[i] = dist;
    const need = Math.max(Math.tan(Math.min(1.2, (yhi - ylo) / 2)) / aspect, Math.tan(Math.min(1.2, (phi - plo) / 2))) / margin;
    const size = ((S.half * (beat.scale || 1) * (beat.type === "wide" ? 1 + (tape.scale - 1) * 0.5 : tape.scale)) * (S.push ? lerp(1.08, S.push, k) : 1) * port) / Math.max(3, dist);
    W[i] = Math.log(Math.max(need, size, tanHalf(4)));
  }
  const sg = def.sigma * (beat.ease || 1);
  const Ex = [0, 1, 2].map((j) => sm(E.map((e) => e[j]), 0.3));
  // Smoothing can cut a corner: lift the whole shot clear of it.
  if (opt.clear && !def.fixed) {
    let lift = 0;
    for (let i = 0; i <= N; i++) if (Ex[2][i] < 8) lift = Math.max(lift, opt.clear.floorAt(Ex[0][i], Ex[1][i]) - Ex[2][i]);
    if (lift > 0) for (let i = 0; i <= N; i++) {
      const k = subs[i].c, d = Math.max(1, Math.hypot(k[0] - Ex[0][i], k[1] - Ex[1][i]));
      Pt[i] += Math.atan2(Ex[2][i] + lift - k[2], d) - Math.atan2(Ex[2][i] - k[2], d);
      Ex[2][i] += lift;
    }
  }
  const own = ops ? ops({ T, subs, E: Ex, du, N, S, def, kind, aspect, port, sg, tape, A, beat }) : null;
  const SY = own ? own.Y : sm(Y, sg), SP = own ? own.P : sm(Pt, sg);
  const zs = sg * (beat.type === "wide" ? 1.2 : 0.9) * BAKE;
  let SW = own ? own.W : blur(dilate(W, Math.round(zs)), zs * 1.1);
  // One more pass so smoothing loses no subject.
  const fix = new Float64Array(N + 1);
  if (!own) for (let i = 0; i <= N; i++) {
    const o = orient(SY[i], SP[i]);
    let need = 0;
    for (const p of subs[i].pts) {
      const dx = p[0] - Ex[0][i], dy = p[1] - Ex[1][i], dz = p[2] - Ex[2][i];
      const f = Math.max(1, dx * o.fx + dy * o.fy + dz * o.fz);
      need = Math.max(need, Math.abs(dx * o.rx + dy * o.ry) / f / aspect, Math.abs(dx * o.ux + dy * o.uy + dz * o.uz) / f);
    }
    fix[i] = Math.max(SW[i], Math.log(Math.max(1e-3, need / 0.9)));
  }
  if (!own) SW = blur(dilate(fix, Math.round(zs * 0.8)), zs * 0.8);
  if (beat.lens) SW = beat.lens(SW, du, beat);
  const DD = sm(own ? own.D : D, 0.5);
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
  // The reverse of timeAt, to within a baked step.
  const clockAt = (t) => { let i = 0; while (i < N - 1 && T[i + 1] < t) i++; return clamp((i + clamp((t - T[i]) / Math.max(1e-6, T[i + 1] - T[i]), 0, 1)) * du, 0, tm.dur); };
  const made = { clockAt, kind, label: def.label, beat: beat.type, side, v, t0: beat.t0, t1: beat.t1, dur: tm.dur, keyU, subject: beat.subject, poseAt, timeAt: tm.at, focusAt: (u) => { const i = clamp(Math.round(u / du), 0, N); return [cx[i], cy[i]]; } };
  if (own) { made.held = own.from; made.own = own; }
  return made;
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
  const M = 9, b = {}, k = tape.scale || 1;
  let paint = 0, hidden = 0, lost = 0, vis = 0, occ = 0, wsum = 0, size = 0, crowd = 0, face = 0, post = 0, back = 0, worst = 0;
  const skip = new Set([beat.subject, beat.other].filter(Boolean));
  for (let m = 0; m < M; m++) {
    const u = m < 6 ? (shot.dur * (m + 0.5)) / 6 : clamp(shot.keyU + (m - 7) * 0.35, 0, shot.dur);
    const w = m < 6 ? 1 : 2;
    const [t] = shot.timeAt(u);
    const pose = shot.poseAt(u);
    basis(pose, opt.aspect, b);
    const all = tape.everyone(t), p = all[tape.idx.get(beat.subject)];
    vis += w * (t < (shot.held ?? beat.seenFrom) ? 1 : (pointIn(b, p.x, p.y, 0.2) ? 0.5 : 0) + (pointIn(b, p.x, p.y, 1.9 * k) ? 0.5 : 0));
    let o = t < shot.held ? 0 : occlusion(b.x, b.y, b.z, p.x, p.y, all, p.id, k, skip);
    // Prefer seeing both men of a pair side by side.
    if (beat.other && m >= 6) hidden += w * occlusion(b.x, b.y, b.z, p.x, p.y, [all[tape.idx.get(beat.other)]], p.id, k);
    // End-zone lettering across the foreground swallows the subject.
    paint += w * paintShare(b, p);
    const ball = tape.B(t);
    if (ball.air && beat.ball) {
      if (blocked(b.x, b.y, b.z, ball.x, ball.y, ball.z, all, null, k, skip, 1)) o = Math.max(o, 0.6);
      if ((beat.type === "wide" || beat.holdsBall || (m >= 6 && beat.type === "catch" && Math.hypot(ball.x - p.x, ball.y - p.y) < 5)) && !pointIn(b, ball.x, ball.y, ball.z)) lost += w;
    }
    occ += w * o; worst = Math.max(worst, o * (w > 1 ? 1 : 0.6));
    size += w * sizeOf(b, p.x, p.y, BODY * k);
    // Anyone standing in front of the lens.
    for (const q of all) {
      if (q.id === p.id) continue;
      const d = Math.hypot(q.x - pose.x, q.y - pose.y);
      if (d < 3 && pose.z < 4) crowd += w;
      else {
        const s2 = Math.hypot(p.x - pose.x, p.y - pose.y);
        if (pose.z < 6 && d < s2 * 0.45 && pointIn(b, q.x, q.y, 1.2 * k)) crowd += w * 0.5;
      }
    }
    if (postBlocks(pose.x, pose.y, pose.z, p.x, p.y, 1.2 * k)) post += w;
    else if (opt.clear) {
      // Sideline people and equipment in the way, or crowding the lens.
      const C = opt.clear;
      post += w * Math.max(C.blocks(pose.x, pose.y, pose.z, p.x, p.y, 1.4 * k), C.blocks(pose.x, pose.y, pose.z, p.x, p.y, 0.6 * k) * 0.7);
      if (pose.z < 6) {
        const far = Math.hypot(p.x - pose.x, p.y - pose.y) * 0.5;
        for (const q of C.things) if (Math.hypot(q.x - pose.x, q.y - pose.y) < far && pointIn(b, q.x, q.y, q.h * 0.7)) { crowd += w * 0.5; break; }
      }
    }
    const toEye = Math.atan2(pose.y - p.y, pose.x - p.x);
    face += w * Math.cos(toEye - p.f);
    if (opt.sun !== null && Math.cos(toEye - opt.sun) < -0.6) back += w;
    wsum += w;
  }
  const covered = beat.type === "catch" && beat.other ? coveredBy(tape, shot, beat) : 0;
  const held = beat.type === "catch" ? heldFor(tape, shot, beat) : 0;
  const mid = shot.poseAt(shot.dur / 2), tgt = tape.P(beat.subject, shot.timeAt(shot.dur / 2)[0]);
  const view = ang(mid, tgt);
  // Yaw travel, a proxy for how busy the shot is.
  const p0 = shot.poseAt(0), p1 = shot.poseAt(shot.dur);
  const pan = Math.abs(wrap(Math.atan2(p1.ly - p1.y, p1.lx - p1.x) - Math.atan2(p0.ly - p0.y, p0.lx - p0.x))) / shot.dur;
  return { paint: paint / wsum, hidden: hidden / 6, covered, held, lost: lost / wsum, vis: vis / wsum, occ: occ / wsum, worst, size: size / wsum, crowd: crowd / wsum, post: post / wsum, face: face / wsum, back: back / wsum, view, pan, ex: mid.x - tgt.x };
}

// How much the paired man stands in front of the catcher through the
// approach and the catch: 0 when they are apart, 1 directly in line.
function coveredBy(tape, shot, beat) {
  const from = Math.max(beat.t0, beat.key - 1.0), to = Math.min(shot.timeAt(shot.dur)[0], beat.key + 0.25);
  let sum = 0, wsum = 0, peak = 0;
  const K = tape.scale || 1;
  const M = 12;
  for (let m = 0; m <= M; m++) {
    const t = lerp(from, to, m / M);
    const e = shot.poseAt(shot.clockAt(t)), p = tape.P(beat.subject, t), q = tape.P(beat.other, t);
    const w = 1 - 0.7 * smooth((beat.key - t - 0.35) / 0.6);
    wsum += w;
    const dx = p.x - e.x, dy = p.y - e.y, len = Math.hypot(dx, dy) || 1;
    const along = ((q.x - e.x) * dx + (q.y - e.y) * dy) / len;
    if (along <= 0 || along > len - 0.45) continue;
    // Sideways gap where the catcher stands, and whether the eye looks over him.
    const k = len / along, off = (Math.abs((q.x - e.x) * dy - (q.y - e.y) * dx) / len) * k;
    const over = e.z + (2.0 * K - e.z) * k;
    const c = (1 - smooth((off / K - 0.2) / 0.45)) * clamp((over / K - 0.6) / 1.2, 0, 1);
    sum += w * c;
    if (Math.abs(t - beat.key) < 0.4) peak = Math.max(peak, c);
  }
  return 0.75 * (sum / wsum) + 0.25 * peak;
}

// Share of the lower frame filled with end-zone paint in front of a
// subject who stands at its far edge.
function paintShare(b, p) {
  let hit = 0;
  for (const ny of [-0.85, -0.6, -0.35]) {
    const dz = b.fz + b.uz * ny * b.tv;
    if (dz >= -0.01) continue;
    const k = -b.z / dz, y = b.y + (b.fy + b.uy * ny * b.tv) * k;
    if (k * Math.hypot(b.fx, b.fy) > Math.hypot(p.x - b.x, p.y - b.y) - 2) continue;
    if ((y > 100.3 && y < 109.7) || (y < -0.3 && y > -9.7)) hit++;
  }
  return hit / 3;
}

// Seconds on screen that another player hides the catcher, from the start
// of the shot through the catch. Samples keep to a fixed grid of tape time
// that ends by the whistle, which no recorded fall moves.
function heldFor(tape, shot, beat) {
  const K = tape.scale || 1, step = 1 / 20, e = {};
  if (!beat.approach) {
    beat.approach = [];
    const end = Math.min(beat.t1, beat.key + 0.15);
    for (let i = -Math.floor((beat.key - beat.t0) / step + 1e-6); beat.key + i * step <= end + 1e-6; i++) {
      const t = beat.key + i * step, all = tape.everyone(t);
      beat.approach.push({ t, all, p: all[tape.idx.get(beat.subject)], w: step / pace(t, beat.key, beat.fast, beat.slow, beat.width) });
    }
  }
  let sum = 0;
  for (const { t, all, p, w } of beat.approach) {
    if (t < shot.held) continue;
    shot.poseAt(shot.clockAt(t), e);
    const dx = p.x - e.x, dy = p.y - e.y, len = Math.hypot(dx, dy) || 1;
    let c = 0;
    for (const q of all) {
      if (q === p) continue;
      const along = ((q.x - e.x) * dx + (q.y - e.y) * dy) / len, gap = len - along;
      if (along <= 1 || gap <= 0.1) continue;
      const k = len / along, off = ((Math.abs((q.x - e.x) * dy - (q.y - e.y) * dx) / len) * k) / K;
      if (off >= 0.65) continue;
      const over = (e.z + ((q.down > 0 ? 0.6 : 2) * K - e.z) * k) / K;
      const share = (1 - smooth((off - 0.2) / 0.45)) * clamp((over - 0.6) / 1.2, 0, 1);
      c = Math.max(c, smooth((share - 0.25) / 0.4) * smooth((gap - 0.1) / 0.3));
    }
    sum += c * w;
  }
  return sum;
}
// A passing overlap is free. Beyond a third of a second the cost climbs
// until it outweighs any leaning toward one kind of shot.
const heldCost = (j) => Math.max(0, j.held - 0.35) * 5;

const sideOf = (view) => (Math.abs(Math.cos(view)) > 0.35 ? Math.sign(Math.cos(view)) : 0);

function rate(j, beat, kind, prev, opt) {
  let s = (beat.prefer[kind] ?? 0.5) * 1.0;
  s -= (1 - j.vis) * 6 + j.lost * 3;
  s -= j.occ * 3.2 + j.worst * 0.6 + j.hidden * 0.5;
  // A catch seen past the other man's back costs as any other blocked
  // shot does, though never enough by itself to cross the line.
  s -= Math.min(0.9, Math.max(0, j.covered - 0.15) * 3.5);
  s -= heldCost(j);
  if (beat.type !== "wide") s -= j.paint * 0.6;
  s -= Math.min(2, j.crowd) * 1.2 + j.post * 4;
  const want = beat.want || 0.33;
  s -= Math.max(0, Math.log(want / Math.max(0.02, j.size)) - 0.2) * 1.2;
  if (beat.face !== 0) s += clamp(j.face, -1, 1) * 0.18 * (beat.face ?? 1);
  s -= j.back * 0.2;
  if (j.pan > 0.8) s -= (j.pan - 0.8) * 1.5;
  if (prev) {
    if (prev.kind === kind) s -= 1.2;
    const dv = Math.abs(wrap(j.view - prev.j.view));
    if (dv < 30 * DEG && Math.abs(j.size - prev.j.size) < 0.12) s -= 0.8;   // jump cut
    // The line: keep play running the same way across the screen.
    // A shot down the axis carries the side before it.
    const a = prev.sideOf, c = sideOf(j.view);
    if (a * c < 0) s -= 1.0;
  }
  if (opt.recent && opt.recent.includes(kind) && beat.type !== "wide") s -= 0.3;
  return s;
}

// The opening is chosen first and may leave no clear view of the catch on
// its side of the line. When a hidden catcher is in contention, try other
// openings together with the catch each one allows. Replaces shots[0] if a
// pair is clearly better and returns the catch shot to use.
function reopen(shots, [first, beat], best, home, opt) {
  const open = shots[0], tried = beat.tried;
  const crossed = (side, sh) => side * sideOf(sh.j.view) < 0;
  const top = (ok, by = (sh) => sh.score) => tried.reduce((b, sh) => (ok(sh) && (!b || by(sh) > by(b)) ? sh : b), null);
  // The margin keeps near ties from deciding whether to look.
  // A beat with `reopen` always looks, and takes a pair that much better.
  if (!(beat.reopen > 0) && !tried.some((sh) => heldCost(sh.j) > 0 && sh.score + heldCost(sh.j) > best.score - 0.3)) return best;
  // This cost alone never sends a cut across the line.
  const was = top(() => true, (sh) => sh.score + heldCost(sh.j));
  if (crossed(open.sideOf, best) && !crossed(open.sideOf, was)) best = top((sh) => !crossed(open.sideOf, sh));
  let pick = null, most = open.score + best.score + (beat.reopen > 0 ? beat.reopen : 0.4);
  for (const a of first.tried) {
    if (a === open) continue;
    const prev = { kind: a.kind, j: a.j, sideOf: sideOf(a.j.view) };
    let b = null, score = -Infinity;
    for (const sh of tried) {
      const v = rate(sh.j, beat, sh.kind, prev, opt) - (sideOf(sh.j.view) * home > 0 ? 0.15 : 0) + (sh.lean || 0);
      if (v > score) { score = v; b = sh; }
    }
    if (a.score + score > most && !crossed(prev.sideOf, b) && heldCost(b.j) <= heldCost(best.j)) { most = a.score + score; pick = { a, b, score, sideOf: prev.sideOf }; }
  }
  if (!pick) return best;
  shots[0] = Object.assign(pick.a, { state: open.state, start: open.start, beatInfo: open.beatInfo, sideOf: pick.sideOf });
  pick.b.score = pick.score;
  return pick.b;
}

// -------------------------------------------------------------- the edit

// Keeps a falling or fallen body in the picture, head to feet.
function lying(pts, p, pad = 0.45) {
  for (const [x, y, z] of p.body) pts.push([x, y, 0], [x, y, z + 0.3], [x + pad, y, z], [x - pad, y, z], [x, y + pad, z], [x, y - pad, z]);
}
function edits(tape, A, style, edit = null) {
  const { P, fell } = tape, Z = tape.scale || 1, late = (t) => t - tape.len;
  const holds = (id) => fell.includes(id);
  const body = (pts, id, t, pad = 0.7) => { const p = P(id, t); if (p.body) { lying(pts, p, Math.max(0.45, pad - 0.25)); return p; } pts.push([p.x, p.y, 0], [p.x, p.y, BODY * Z], [p.x + pad * Z, p.y, Z], [p.x - pad * Z, p.y, Z], [p.x, p.y + pad * Z, Z], [p.x, p.y - pad * Z, Z]); return p; };
  const one = (id, other, reach = 4, ballIn = 0, from = null) => (t, ball) => {
    const pts = [], p = body(pts, id, t);
    const c = [p.x, p.y, 1.15 * Z];
    if (p.body) {
      // Follow the pair down, aiming between them.
      let x = 0, y = 0;
      for (const m of fell) { const q = m === id ? p : body(pts, m, t); x += q.x / fell.length; y += q.y / fell.length; }
      const k = smooth(late(t) / 0.8);
      c[0] = lerp(p.x, x, k); c[1] = lerp(p.y, y, k); c[2] = lerp(1.15, 0.6, k) * Z;
    }
    if (other && !(p.body && holds(other))) { const q = P(other, t), d = Math.hypot(q.x - p.x, q.y - p.y); if (d < reach * 1.6) { const k = 1 - smooth((d - reach) / (reach * 0.6)); pts.push([lerp(p.x, q.x, k), lerp(p.y, q.y, k), 1.9 * Z], [lerp(p.x, q.x, k), lerp(p.y, q.y, k), 0.1]); } }
    if (from) {
      // Leave room on the side the ball comes from.
      const k = 1 - smooth((t - A.keyT) / 0.8), a = ang(p, from), r = 3.2 * k;
      pts.push([p.x + Math.cos(a) * r, p.y + Math.sin(a) * r, (1.5 + 0.5 * k) * Z]);
    }
    if (ballIn && ball.air) {
      const d = Math.hypot(ball.x - p.x, ball.y - p.y, ball.z - 1.5 * Z), k = 1 - smooth((d - ballIn) / (ballIn * 0.8));
      if (k > 0) pts.push([lerp(p.x, ball.x, k), lerp(p.y, ball.y, k), lerp(1.5 * Z, ball.z, k)]);
    }
    return { c, pts };
  };
  const whole = (t, ball) => {
    const pts = [];
    if (fell.length && t > tape.len) for (const m of fell) if (m !== A.subject) body(pts, m, t);
    if (A.relT === null || t < A.relT) {
      const q = body(pts, A.relT === null ? A.subject : A.qb, t, 3);
      if (A.other && A.relT === null && !(t > tape.len && holds(A.other))) body(pts, A.other, t);
      if (A.relT !== null) {
        // Lean toward the side the ball will go, as an operator who knows the play.
        const r = P(A.subject, A.relT), k = 0.45 * smooth(1 - (A.relT - t) / 1.0), k2 = smooth(1 - (A.relT - t) / 1.2);
        pts.push([lerp(q.x, r.x, k2), lerp(q.y, r.y, k2), 0.3], [lerp(q.x, r.x, k2), lerp(q.y, r.y, k2), 2 * Z]);
        for (const d of [-6, 6]) pts.push([q.x + d, q.y + 8, 1]);
        return { c: [lerp(q.x, r.x, k * 0.6), lerp(q.y + 3, r.y, k * 0.6), Z], pts };
      }
      return { c: [q.x, q.y + 3, Z], pts };
    }
    const sub = body(pts, A.subject, t, 2);
    pts.push([ball.x, ball.y, ball.z], [ball.x, ball.y, 0.5]);
    const left = smooth((t - A.relT) / Math.min(1.4, A.T));
    pts.push([lerp(A.from.x, ball.x, left), lerp(A.from.y, ball.y, left), 1]);
    const k = lerp(0.27, 0.5, smooth((t - A.relT) / (A.T * 0.5)));
    return { c: [lerp(ball.x, sub.x, k), lerp(ball.y, sub.y, k), 1.2 * Z], pts };
  };
  const qbF = one(A.qb, null, 0, 2.5);
  const E = [];
  const S0 = A.start, end = A.end;
  // The moment of the hit, and how long the struggle after it lasts.
  const hit = A.hitT ?? end, fight = end - hit;
  const wide = { broadcast: 1, skycam: 0.95, reverse: 0.7, endzone: 0.65 };
  // A shot that would end inside the struggle, or just before it, runs on
  // through it.
  const through = (t1) => (fight > 0 && t1 > hit - 0.3 ? end : t1);
  const slowOn = fight > 0 ? { through: Math.min(0.5, fight) } : null;
  // `hold`: seconds of play shown past the whistle.
  const add = (o) => { o.t0 = clamp(o.t0, S0, end); o.t1 = clamp(o.t1, S0, end); if (o.hold && o.t1 < end - 1e-6) o.hold = 0; if (o.t1 - o.t0 > 0.25) E.push({ fast: 1, slow: 1, width: 0.5, hold: 0, ...o }); };
  if (edit) { edit(tape, A, { add, one, whole, body, qbF, wide, beats: E }); return E; }

  if (style === "single" || A.kind === "away" || (A.relT === null && A.kind !== "sack" && A.runT === null)) {
    const from = Math.max(S0, (A.relT ?? A.keyT) - 1.5);
    if (A.kind === "away") add({ type: "wide", subject: A.qb, t0: from, t1: Math.min(end, A.relT + 1.0), key: A.relT, slow: 0.7, frame: qbF, prefer: { broadcast: 1, skycam: 0.8 }, want: 0.16 });
    else add({ type: "wide", subject: A.subject, other: A.other, t0: A.runT !== null && A.relT === null ? S0 : from, t1: through(Math.min(end, A.keyT + 4)), key: A.keyT, slow: 0.6, hold: 0.4, ball: true, frame: whole, prefer: { broadcast: 1 }, want: 0.13 });
    return E;
  }
  if (A.kind === "sack") {
    const pair = (t, ball) => one(A.qb, A.other, 6)(t, ball);
    add({ type: "wide", subject: A.qb, other: A.other, t0: hit - 2.2, t1: hit - 0.5, key: null, frame: (t, b) => one(A.qb, A.other, 12)(t, b), prefer: { skycam: 1, endzone: 0.8, broadcast: 0.8 }, want: 0.2, scale: 0.85 });
    add({ type: "hit", subject: A.qb, other: A.other, t0: hit - 1.1, t1: end, key: hit, ...slowOn, fast: 0.8, slow: 0.35, width: 0.5, hold: 0.9, frame: pair, prefer: { iso: 1, pocket: 0.95, orbit: 0.75, hard: 0.85, slash: 0.8, cart: 0.7 }, want: 0.32 });
    return E;
  }
  if (A.relT === null) {
    add({ type: "wide", subject: A.subject, other: A.tackler, t0: S0, t1: Math.min(hit, A.runT + 1.2), key: A.runT, slow: 0.8, frame: whole, prefer: wide, want: 0.14 });
    add({ type: "run", subject: A.subject, other: A.tackler, t0: Math.max(A.runT, hit - 2.5), t1: end, key: hit - 0.1, ...slowOn, slow: 0.45, width: 0.5, hold: 0.7, frame: one(A.subject, A.tackler, 4), prefer: { headon: 1, cart: 0.9, chase: 0.95, slash: 0.9, hard: 0.8, endzone: 0.8 }, want: 0.3 });
    return E;
  }
  const big = A.story === "deep" || A.story === "touchdown" || A.kind === "int" || A.yards >= 20 || A.runFor > 2.5;
  const impact = { iso: 1, headon: 0.95, slash: 1, hard: 0.97, cart: 0.9, orbit: 0.75 };
  if (A.story === "deep" || A.story === "touchdown") impact.iso = 1.08;
  if (A.story === "breakup" || A.kind === "int") { impact.orbit = 1; impact.hard = 1.05; }
  if (A.story === "short") { impact.slash = 1.05; impact.hard = 1.05; impact.iso = 0.9; }
  const cut = A.relT + Math.min(0.3, A.T * 0.3), longT = A.longT ?? 0.9;
  if (big && A.T > longT) {
    add({ type: "release", subject: A.qb, t0: A.relT - 1.0, t1: cut, key: A.relT, slow: 0.55, width: 0.4, ball: true, frame: qbF, prefer: { shoulder: 1.06, pocket: 1.0, cart: 0.8, hard: 0.85, endzone: 0.5 }, want: 0.4, face: 0.3 });
    add({ type: "catch", subject: A.subject, other: A.other, t0: Math.max(A.relT, A.keyT - Math.min(1.3, Math.max(0.6, A.T))), t1: through(Math.min(end, A.keyT + (A.runFor > 1.8 ? 0.8 : 1.8))), key: A.keyT, slow: 0.3, width: 0.5, hold: hit - A.keyT < 1.5 ? 0.7 : 0, ball: true, frame: one(A.subject, A.other, 3.5, 3, A.from), prefer: impact, want: 0.42 });
  } else {
    add({ type: "wide", subject: A.subject, other: A.other, t0: A.relT - 1.0, t1: through(Math.min(end, A.keyT + (A.runFor > 1.8 ? 0.6 : 1.5))), key: A.keyT, slow: 0.75, ball: true, frame: whole, prefer: wide, want: 0.13, hold: A.runFor ? 0 : 0.3 });
    if (A.runFor <= 1.8) add({ type: "catch", subject: A.subject, other: A.other, t0: Math.max(A.relT + A.T * 0.3, A.keyT - 0.8), t1: through(Math.min(end, A.keyT + 0.9)), key: A.keyT, fast: 0.7, slow: 0.33, width: 0.45, hold: 0.6, ball: true, frame: one(A.subject, A.other, 3.5, 3, A.from), prefer: impact, want: 0.42 });
  }
  if (A.runFor > 1.8) {
    const from = Math.max(A.keyT + (big && A.T > longT ? 0.7 : -0.2), hit - 3.2);
    add({ type: "run", subject: A.subject, other: A.tackler, t0: from, t1: end, key: hit - 0.1, ...slowOn, slow: 0.5, width: 0.5, hold: 0.7, line: ang(A.to, A.stop), frame: one(A.subject, A.tackler, 4), prefer: { headon: 0.97, cart: 1.0, chase: 1.0, hard: 0.95, skycam: 0.7 }, want: 0.3 });
  }
  return E;
}
// Every edit of a play that ends in a recorded fall shows it to the end.
function withFall(tape, A, E, style) {
  const Z = tape.scale || 1;
  const lastBeat = E[E.length - 1];
  if (!tape.fell.length || !lastBeat || A.kind === "away") return E;
  for (const b of E) if (b.hold) b.hold = Math.max(b.hold, tape.hold);
  if (lastBeat.hold) return E;
  const hit = A.hitT ?? A.end;
  if (hit - lastBeat.t1 < 1.5 || style === "single") { lastBeat.t1 = A.end; lastBeat.hold = tape.hold; return E; }
  const [id, other = null] = tape.fell.includes(A.subject) ? [A.subject, ...tape.fell.filter((m) => m !== A.subject)] : tape.fell;
  E.push({ type: "hit", subject: id, other, t0: Math.max(A.start, hit - 1.0), t1: A.end, key: hit, ...(hit < A.end ? { through: Math.min(0.5, A.end - hit) } : null), fast: 0.8, slow: 0.45, width: 0.5, hold: tape.hold, prefer: { iso: 1, headon: 0.95, slash: 1, hard: 0.95, cart: 0.9 }, want: 0.32,
    frame: (t) => { const pts = [], p = tape.P(id, t); pts.push([p.x, p.y, 0], [p.x, p.y, BODY * Z]); for (const m of tape.fell) { const q = tape.P(m, t); if (q.body) lying(pts, q); }
      return { c: [p.x, p.y, (p.body ? lerp(1.15, 0.6, smooth((t - tape.len) / 0.8)) : 1.15) * Z], pts }; } });
  return E;
}

// Options:
//   aspect   width / height
//   scale    how much larger than life the players are drawn (default 1)
//   style    "directed" (default), "fixed" (template, no scoring), "single"
//   force    one shot kind for every beat
//   sun      compass angle the light comes from (null to ignore)
//   recent   shot kinds shown in earlier replays, for variety
//   clear    people and equipment around the field (clearance.js)
//   steady   no handheld drift
//   aftermath  false ends shots at the whistle. Otherwise `after` counts
//            seconds past it and `view` draws them as live play, with
//            `now` advancing at `speed`. Draw those seconds with
//            `contactReplay`, `fallers` and `deadFor: after` as well.
//   fall     where contact animation draws the pair it brings down, which
//            may lie a couple of yards off the tape: { ids, still, at }.
//            at(id, seconds past the whistle) gives { x, y, down, pts }
//            with head, hips and feet in pts; `still` is when they rest.
//            The last shot then runs until they have.
//   whistle  read the moments off a tape that runs on past the whistle
//            (see analyze()).
//   edit     (tape, A, kit) => void, a host's own beats in place of the
//            director's. kit.add(beat) takes the beats edits() makes, and
//            `ease` to slow the operator down, `bias` for how far the aim
//            goes to the middle of what is framed, `holdsBall` to count a
//            ball out of frame, `seenFrom`, the tape second from which the
//            subject has to be in view, and `tail`, seconds run on past the tape's
//            end without `aftermath`; kit.one, kit.whole, kit.body and
//            kit.qbF frame them. kit.wide is the usual wide preference.
//            A beat may also bring `rig(kind, S, ctx, def)`, which places
//            a candidate before `stage` sees it and returns as stage.shot
//            does; `operate(o)`, which aims and zooms it and returns
//            { Y, P, W, D, from } (the shot keeps `from` as `held`, the
//            second this candidate holds its subject from); and
//            `lens(W, du, beat)`, which reshapes its zoom. A catch beat
//            with `reopen` has the opening chosen with it in mind.
//   cands    (beat, kinds, home) => [[kind, side, variant], ...] to try.
//   lean     (shot, beat, tape) => added to a candidate's score.
//   split    yield between placing a candidate and judging it.
//   stage    how cameras fit the venue (venue.js).
export function createReplay(s, frames, o = {}) {
  const job = replayJob(s, frames, o);
  for (;;) { const r = job.next(); if (r.done) return r.value; }
}
function planReplay(s, frames, o) {
  if (!frames || frames.length < 2) return null;
  const opt = { aspect: 16 / 9, style: "directed", sun: 212 * DEG, aftermath: true, scale: 1, ...o };
  if (s.result && asPlayed(s.result).oob) opt.aftermath = false;
  if (opt.stage && opt.stage.clear) opt.clear = opt.stage.clear;
  const tape = readTape(s, frames, opt), A = analyze(tape, opt);
  let beats = edits(tape, A, opt.style, opt.edit);
  if (!beats.length) beats = edits(tape, A, "single");
  if (!beats.length) return null;
  if (!opt.edit) withFall(tape, A, beats, opt.style);
  return { opt, tape, A, beats };
}
// The same build a shot at a time, so a game can spread it over several
// frames. The play itself is read at once; the generator returned then
// places the cameras and returns what createReplay() would.
export function replayJob(s, frames, o = {}) {
  return shoot(s, planReplay(s, frames, o));
}
function* shoot(s, planned) {
  if (!planned) return null;
  const { opt, tape, A, beats } = planned;
  yield;
  const shots = [];
  // Home side: the sunlit left side unless the action hugs the right.
  const lit = opt.sun !== null && Math.cos(opt.sun) > 0 ? 1 : -1;
  const home = opt.stage && opt.stage.home ? opt.stage.home(lit, tape, A) : lit;
  let prev = null, clock = 0;
  for (const beat of beats) {
    const kinds = Object.entries(beat.prefer).filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]).map(([k]) => k);
    let cands = [];
    if (opt.force) cands = [[opt.force, home, 1]];
    else if (opt.style !== "directed") cands = [[kinds[0], home, 1]];
    else if (opt.cands) cands = opt.cands(beat, kinds, home);
    else for (const k of kinds) for (const side of k === "all22" ? [home] : [home, -home]) for (const v of ["broadcast", "all22"].includes(k) ? [1] : [0, 2]) cands.push([k, side, v]);
    if (opt.stage && opt.stage.cands && !opt.force) { const fit = opt.stage.cands(cands, beat, kinds, home); if (fit && fit.length) cands = fit; }
    let best = null;
    for (const [k, side, v] of cands) {
      const sh = bake(tape, A, beat, k, side, v, opt);
      if (opt.split) yield;
      sh.j = judge(tape, A, sh, beat, opt);
      (beat.tried ||= []).push(sh);
      const off = sideOf(sh.j.view) * home > 0;
      sh.score = rate(sh.j, beat, k, prev, opt) - (off ? 0.15 : 0);
      if (opt.lean) { sh.lean = opt.lean(sh, beat, tape); sh.score += sh.lean; }
      if (opt.stage && opt.stage.lean) { const more = opt.stage.lean(sh, beat, tape); sh.lean = (sh.lean || 0) + more; sh.score += more; }
      if (opt.edit) sh.of = beat;
      if (!best || sh.score > best.score) best = sh;
      yield;
    }
    best.state = { ...s, result: s.result && { ...s.result } };
    if (shots.length === 1 && beat.type === "catch" && cands.length > 1) {
      const { state } = best;
      best = reopen(shots, beats, best, home, opt);
      best.state = state; prev = shots[0]; clock = prev.dur;
    }
    best.start = clock; clock += best.dur; best.beatInfo = { t0: beat.t0, t1: beat.t1, key: beat.key, other: beat.other || null };
    best.sideOf = sideOf(best.j.view) || (prev ? prev.sideOf : 0);
    // Only the crossing itself needs saying.
    if (prev && sideOf(best.j.view) * prev.sideOf < 0) { best.crossed = true; best.label = "Reverse angle"; }
    shots.push(best); prev = best;
  }
  const pose = { x: 0, y: 0, z: 0, lx: 0, ly: 0, lz: 0, fov: 30, roll: 0, cut: false, shot: "", focus: [0, 0], subject: null };
  const out = { t: 0, after: 0, speed: 1, index: 0, label: "", beat: "", pose, tape: { t: 0, step: 0, fraction: 0, phase: "live", holding: false }, done: false };
  out.view = { state: s, replay: true, tape: out.tape };
  let lastIndex = -1;
  return {
    story: A.story, play: A, shots, duration: clock, ...(opt.edit ? { tape } : null),
    // Worth cutting away for between downs: a score, a turnover, a sack or a big gain.
    notable: A.td || A.kind === "int" || A.kind === "sack" || A.yards >= 15,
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
      Object.assign(out.tape, { t: (f + 1) / HZ, step: st, fraction: f - st, phase: tape.phase(t), holding: false });
      Object.assign(out, { t, after: Math.max(0, t - tape.len), speed: v, index: i, label: sh.label, beat: sh.beat, done: time >= clock });
      const live = out.after > 0;
      out.view.state = live ? sh.state : s; out.view.replay = !live; out.view.tape = live ? null : out.tape;
      return out;
    },
  };
}
