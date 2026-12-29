// The quarterback's throw and follow-through, played from a full-body clip.
// The clip starts only once he loads up or lets go. Until the release its
// stroke is fitted into the moment the drawn ball stays in his hand, so the
// clip's release mark lands on that instant. The follow-through then plays
// on past the half second the game gives it.
import { releaseLag, playLead, isFlip } from "../../js/gameday/motion.js";
import { makeRig } from "./locomotion/rig.js";
import { STRIDE } from "./locomotion/library.js";
import { clamp, wrap, damp, qnlerp } from "./locomotion/math.js";
import { NB, newPose, copy, blend, makeFK, fkOf, P, Q, setLeg, rebase, toWorld, toLocal } from "./skeleton.js";
import { sub, mad, mix, norm, perp, put4, get4, ID, qm, qv, qa, qs, FWD, LEFT, UP } from "./vec.js";
import { fitLibrary } from "./fit.js";
import BAKED from "./throw-clip.js";

const LOAD_RATE = 1.8; // clip speed of the wind-up
const IN = 0.14, STEPS = [0.15, 0.2]; // seconds to take over from the pose he was in
const OUT = 0.4, QUICK_OUT = 0.22; // seconds to leave the clip
const AFTER = new Set(["stand", "wait"]);
const WIND = 0.8; // radians the wind-up may turn him off the game's facing
const ease = (t) => t * t * (3 - 2 * t);
const yawOf = (q) => { const l = qv(q, LEFT); return -Math.atan2(l[2], l[0]); };

// clip: the baked module, or another made by tools/bake-throw.mjs.
export function fitThrow(sk, clip = BAKED) {
  const raw = atob(clip.frames), dv = new DataView(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) dv.setUint8(i, raw.charCodeAt(i));
  const n = clip.n, Qs = new Float32Array(n * NB * 4), X = new Float32Array(n * STRIDE);
  let at = 0;
  const next = (k) => dv.getInt16((at += 2) - 2, true) / k;
  for (let f = 0; f < n; f++) {
    const o = f * NB * 4;
    Qs[o + 3] = Qs[o + 111] = 1;
    for (let k = 4; k < 108; k++) Qs[o + k] = next(32767);
    for (let b = 4; b < 108; b += 4) { const i = o + b, l = 1 / Math.hypot(Qs[i], Qs[i + 1], Qs[i + 2], Qs[i + 3]); for (let c = 0; c < 4; c++) Qs[i + c] *= l; }
    for (let k = 0; k < 3; k++) X[f * STRIDE + k] = next(8192);
  }
  const c = { name: "pass", type: "layer", loop: false, dur: clip.dur, dt: clip.dur / (n - 1), at: 0, n, index: 0 };
  const lib = fitLibrary({ Q: Qs, X, N: n, rig: makeRig(clip.rest), clips: [c], byName: { pass: c }, sources: [clip.src] }, sk, false);
  const out = { Q: lib.Q, X: lib.X, n, dt: c.dt, dur: clip.dur, mark: clip.mark, cock: clip.cock, from: clip.from, end: clip.end, hold: clip.hold ? qm(lib.turn || ID, clip.hold) : null };
  // Where the hips are on average, so the clip sits over his spot.
  const mid = newPose(sk);
  sampleThrow(out, clip.mark, mid);
  out.shift = [-mid.p[0] * 0.6, -mid.p[2] * 0.6];
  return out;
}

export function sampleThrow(c, t, out) {
  const x = clamp(t / c.dt, 0, c.n - 1), a = Math.min(Math.floor(x), c.n - 2), f = x - a;
  for (let i = 4; i < 108; i += 4) qnlerp(out.q, i, c.Q, a * 112 + i, c.Q, a * 112 + 112 + i, f);
  for (let k = 0; k < 3; k++) { const v = c.X[a * STRIDE + k]; out.p[k] = v + (c.X[(a + 1) * STRIDE + k] - v) * f; }
  out.c[0] = out.c[1] = 0;
  return out;
}

export const createThrow = (sk, clip) => ({
  clip, on: false, gone: false, spent: 0, kept: 0, fade: 1, t: 0, age: 0, w: 0, enter: 0, enterT: IN, leave: 0, aim: 0, aimTo: 0, start: 0, from: 0, lag: 0.1, pace: 1,
  pose: newPose(sk), fk: makeFK(), was: newPose(sk), wasF: { x: 0, y: 0, face: 0, k: 1 }, tmp: newPose(sk), feet: [null, null], round: null,
});

// Seconds since the simulation's release, or -1 before it.
function sinceThrow(s, ctx) {
  const ti = s.throwInfo;
  if (!ti || s.phase === "live" || s.phase === "presnap" || s.t < ti.t) return -1;
  return s.t - ti.t + playLead(ctx) + (s.phase === "dead" && !ctx.replay ? ctx.deadFor || 0 : 0);
}
const bearing = (f, to) => Math.atan2(to.y - f.y, to.x - f.x);
const targetOf = (s) => s.ball.target || s.throwInfo.aim || s.byId[s.throwInfo.targetId];

// Advances his throw. F as readIntent() takes it. Call before m.base is
// overwritten for this frame: a throw starts from the pose he had.
export function stepThrow(T, m, F, dt, cut) {
  const c = T.clip, I = m.intent, s = F.play, f = m.frame, lag = releaseLag(s.ball);
  if (cut) { T.on = T.gone = false; T.w = T.spent = 0; }
  const r = I.kind === "load" && s.throwQueue ? s.byId[s.throwQueue.id] : null;
  const since = I.eyes || isFlip(s) ? -1 : sinceThrow(s, F.ctx);
  const still = AFTER.has(I.kind) && !I.down && I.speed < 1.5;

  if (I.kind === "load" && !I.eyes && !T.gone && !(r && r.routeKey === "shovel")) {
    T.aimTo = f.face + (r ? clamp(wrap(bearing(f, r) - f.face), -WIND, WIND) : 0);
    if (!T.on) begin(T, m, cut, Math.max(c.from, c.cock - 0.3), IN);
    // Slows onto the cocked pose and waits there.
    T.t = Math.min(c.cock, T.t + dt * Math.min(LOAD_RATE, 0.3 + (c.cock - T.t) * 9));
    T.leave = 0;
  } else if (since >= 0 && !T.spent && (T.gone || (I.kind === "throw" && since < 0.3) || (cut && still && c.mark + since - lag < c.end - OUT))) {
    if (!T.gone) {
      const to = targetOf(s);
      T.aimTo = to ? bearing(f, to) : I.face;
      // No wind-up seen: he comes in already cocked.
      const fresh = !T.on || cut;
      T.lag = Math.max(lag, 0.01); T.from = fresh ? 0 : clamp(since - dt, 0, T.lag);
      const span = T.lag - T.from;
      if (!T.on) begin(T, m, cut, c.mark - Math.min(c.mark - c.cock, span), clamp(lag - since + 0.02, 0.08, 0.12));
      else T.enterT = Math.min(T.enterT, 0.12);
      // A stroke begun early skips ahead only while little of it shows.
      T.start = fresh || T.enter < 0.3 ? Math.max(T.t, c.mark - span * 1.35) : Math.max(T.t, c.mark - span * 2.2);
      T.pace = fresh ? 1 : 0.5;
      T.gone = true; T.leave = 0;
    }
    // The stroke gathers pace so that it reaches the release at the
    // clip's own speed.
    const L = T.lag;
    if (since >= L) T.t = Math.min(c.end, c.mark + since - L);
    else {
      const span = L - T.from, u = clamp((since - T.from) / span, 0, 1), run = c.mark - T.start, r = clamp(span / Math.max(run, 1e-4), 0.6, 1.6);
      const a = T.pace, f = a * u + (3 - 2 * a - r) * u * u + (a + r - 2) * u * u * u;
      T.t = T.start + run * f;
    }
    if (I.kind !== "throw" && !still) T.leave = T.spent = 1;
  } else if (T.on) { T.leave = 1; if (T.gone) T.spent = 1; }
  if (since < 0) T.spent = 0;
  if (!T.on) return (T.w = 0);

  T.age += dt;
  T.enter = Math.min(1, T.enter + dt / T.enterT);
  const left = c.end - T.t;
  if (T.leave) T.fade = Math.max(0, T.fade - dt / (I.kind === "throw" || I.kind === "pocket" || still ? OUT : QUICK_OUT));
  else T.fade = Math.min(1, T.fade + dt / 0.15);
  T.aim += wrap(T.aimTo - T.aim) * damp(0.025, dt);
  T.w = ease(T.enter) * Math.min(ease(T.fade), T.gone ? ease(clamp(left / OUT, 0, 1)) : 1);
  if (T.w <= 0 && (T.leave || (T.gone && T.enter >= 1))) { T.on = T.gone = false; T.w = 0; }
  return T.w;
}

function begin(T, m, cut, t, over) {
  Object.assign(T, { on: true, gone: false, t, age: cut ? 9 : 0, enter: cut ? 1 : 0, enterT: over, leave: 0, fade: 1, aim: T.aimTo, kept: cut ? 0 : 1 });
  T.feet[0] = T.feet[1] = null; T.round = null;
  if (cut) return;
  copy(T.was, m.base);
  Object.assign(T.wasF, m.before);
  const g = fkOf(m.sk, T.was, T.fk);
  for (let i = 0; i < 2; i++) T.feet[i] = toWorld(m.before, P(g, m.sk.sides[i].foot));
}

// Lays the clip over m.base and m.fk.
export function applyThrow(T, m, dt) {
  if (!T.on) return;
  const { sk, base, fk, frame: f } = m, c = T.clip, o = T.pose, g = T.fk;
  sampleThrow(c, T.t, o);
  o.p[0] += c.shift[0]; o.p[2] += c.shift[1];
  o.s.set(sk.socket); put4(o.q, 108, ID);
  rebase(o, { x: f.x, y: f.y, face: T.aim, k: f.k }, f);
  fkOf(sk, o, g);
  if (T.kept > 0) {
    // The snapshot gives way unseen once the clip covers it, or gradually
    // if he abandons the throw.
    if (T.enter >= 1 && T.fade >= 1) T.kept = 0;
    else if (T.leave) T.kept = Math.max(0, T.kept - dt / 0.3);
    if (T.kept > 0) {
      rebase(T.was, { ...f, face: T.wasF.face }, f); T.wasF.face = f.face;
      blend(base, copy(T.tmp, base), T.was, ease(T.kept));
      fkOf(sk, base, fk);
    }
  }
  const mixing = T.w < 1, stepping = T.feet[0] && T.age < STEPS[1];
  if (!mixing && !stepping) { T.round = null; if (T.age > 0) T.feet[0] = T.feet[1] = null; copy(base, o); fk.gq.set(g.gq); fk.gp.set(g.gp); return; }
  const below = sk.sides.map((S) => [P(fk, S.foot), Q(fk, S.foot), Q(fk, S.toe), P(fk, S.leg.b)]);
  blend(base, copy(T.tmp, base), o, T.w);
  // Turn the hips round the vertical, the same way throughout a blend.
  const qa0 = get4(T.tmp.q, 4), qb0 = get4(o.q, 4), ya = yawOf(qa0);
  let d = wrap(yawOf(qb0) - ya);
  if (T.round !== null) d = T.round + wrap(d - T.round);
  T.round = d;
  put4(base.q, 4, qm(qa(UP, ya + d * T.w), qs(qm(qa(UP, -ya), qa0), qm(qa(UP, -ya - d), qb0), T.w)));
  fkOf(sk, base, fk);
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], to = P(g, S.foot), w = T.w;
    let t = mix(below[i][0], to, w), far = Math.hypot(below[i][0][0] - to[0], below[i][0][2] - to[2]);
    t[1] += Math.min(0.07, far * 0.25) * Math.sin(Math.PI * w);
    if (stepping) {
      // Each foot steps from where it stood into the stride.
      const u = clamp(T.age / STEPS[i], 0, 1), a = toLocal(f, T.feet[i]);
      far = Math.hypot(a[0] - to[0], a[2] - to[2]);
      const st = mix(a, to, ease(u));
      st[1] = a[1] + (to[1] - a[1]) * u + Math.min(0.08, Math.max(0, far - 0.05) * 0.3) * Math.sin(Math.PI * u);
      // Abandoned part way, it joins the plain blend.
      t = T.spent || T.leave ? mix(t, st, ease(T.fade)) : st;
    }
    const fq = qs(below[i][1], Q(g, S.foot), w), tq = qs(below[i][2], Q(g, S.toe), w);
    t[1] = Math.max(t[1], Math.min(S.ankle * 0.8, to[1]));
    const hip = P(fk, S.leg.a), n = norm(sub(t, hip), [0, -1, 0]);
    const pole = mad(perp(sub(mix(below[i][3], P(g, S.leg.b), w), hip), n), norm(perp(qv(Q(g, S.leg.a), FWD), n), FWD), 0.02);
    setLeg(sk, base, fk, i, t, pole, fq, tq, 0.005);
  }
}
