// Meets locomotion on the way out of the get-off. While the get-off still
// hides it, locomotion's start is turned to the side the stance leads
// with; then each foot is carried over as an offset on locomotion's own
// stride, so the stride underneath is whole from the first moment.
import { clamp } from "../../locomotion/math.js";
import { sample, channel, phaseAt, clipSpeed } from "../../locomotion/library.js";
import { makePose, makeFK, forwardLegs } from "../../locomotion/rig.js";
import { createPost } from "../../locomotion/post.js";

const probe = { pose: makePose(), fk: makeFK() };
const known = new WeakMap();

// Which foot a start lifts first and how its feet stand as it begins.
// `lead`: how far the left foot is ahead of the right.
function startOf(lib, c) {
  let k = known.get(c);
  if (k) return k;
  const g = forwardLegs(lib.rig, sample(lib, c, 0, probe.pose), probe.fk).gp;
  k = { lead: g[44] - g[74], first: -1, at: 0.1 };
  for (let t = 0; t < Math.min(c.dur, 0.8); t += 0.02) {
    const l = channel(lib, c, t, 3), r = channel(lib, c, t, 4);
    if ((l < 0.5) !== (r < 0.5)) { k.first = l < 0.5 ? 0 : 1; k.at = t; break; }
  }
  known.set(c, k);
  return k;
}
const mirrorOf = (lib, c) => {
  const o = lib.byName[c.name.endsWith("~") ? c.name.slice(0, -1) : c.name + "~"];
  return o && o.type === "start" && Math.abs(o.dur - c.dur) < 0.05 ? o : null;
};

// Locomotion takes no say in which foot a start leads with, so the clip
// it has just chosen is swapped for its mirror image here. This is the
// one place that reaches inside it; should its workings change shape,
// the start is left as chosen. keepStep() below reaches in the same way.
function chosen(a) {
  const st = a.sel && a.sel.st;
  return st && st.mode === "start" && st.c && st.c.name === a.clip && Number.isFinite(st.t) && Number.isFinite(st.end) && Number.isFinite(st.age)
    && a.inertia && a.body && Array.isArray(a.body.feet) && a.body.rig ? st : null;
}

// Locomotion is hidden: drop whatever it was easing out of and let its
// feet plant afresh. How the body leans and sinks carries on.
function settleUnder(a) {
  a.inertia.fresh = true; a.inertia.live = 0;
  a.body.feet = createPost(a.body.rig).feet;
}

// Called in the `run` hook while the get-off hides locomotion. Returns
// null until locomotion sets off, true when it goes straight into a
// cycle, or the description of the start it plays, turned to the side
// that fits `lead` (left foot ahead of the right, rig units) and `first`
// (the foot to lift first, or -1) where that can be done.
export function matchStart(m, lead, first, ride = false) {
  const a = m.anim, lib = m.lib;
  if (!a || !lib || !a.state || a.state === "idle") return null;
  const c = a.state === "start" && lib.byName[a.clip];
  if (!c) return true;
  const st = chosen(a);
  if (!st || st.age >= 0.1) return startOf(lib, c);
  const o = mirrorOf(lib, c);
  let pick = c;
  if (o) {
    const cost = (k) => Math.abs(k.lead - lead) + (first >= 0 && k.first >= 0 && k.first !== first ? 0.3 : 0);
    if (cost(startOf(lib, o)) < cost(startOf(lib, c)) - 0.02) pick = o;
  }
  if (pick !== c) { st.c = pick; st.end = Math.min(st.end, pick.dur - 0.02); st.t = Math.min(st.t, st.end); }
  // Riding it at once, skip what is left of its wind-up.
  if (ride) st.t = Math.max(st.t, Math.min(startOf(lib, pick).at - 0.03, 0.3));
  settleUnder(a);
  return startOf(lib, pick);
}

// ---- Keeping step.
const ph01 = (x) => x - Math.floor(x);
const phOff = (a, b) => ph01(a - b + 0.5) - 0.5; // how far a is ahead of b

function under(a) {
  const st = a && a.started && a.sel && a.sel.st;
  return st && Number.isFinite(st.phase) && Number.isFinite(st.freq) && Number.isFinite(st.t) && Number.isFinite(st.end) && Number.isFinite(st.rate)
    && a.inertia && a.body && Array.isArray(a.body.feet) && a.body.rig ? st : null;
}

// Skipping ahead in a start costs more than going back: the lean of the
// drive is spent early in the clip.
const costOf = (d) => (d > 0 ? d * 1.6 : -d);

// The time in clip c nearest `near` at which its gait is at phase `ph`,
// or -1 when it never is between `lo` and `hi`.
function timeAt(lib, c, ph, near, lo, hi) {
  let best = -1, be = 1e9;
  const h = 0.02;
  let prev = phOff(phaseAt(lib, c, lo), ph);
  for (let t = lo + h; t <= hi + 1e-6; t += h) {
    const e = phOff(phaseAt(lib, c, t), ph);
    if (prev <= 0 && e >= 0 && e - prev < 0.5) {
      const at = t - h + (h * -prev) / Math.max(1e-6, e - prev), d = costOf(at - near);
      if (d < be) { be = d; best = at; }
    }
    prev = e;
  }
  return best;
}

// While the get-off hides locomotion, puts the stride underneath at gait
// phase `ph` (0 left touchdown, 0.5 right). A start clip is moved along,
// or swapped for its mirror image, to where its feet agree. Returns true
// once they do.
export function keepStep(m, ph, late = true, v = 0) {
  const a = m.anim, lib = m.lib, st = under(a);
  if (!st || !lib || ph < 0) return false;
  if (st.mode === "loco") {
    if (Math.abs(phOff(ph, st.phase)) > 0.04) { st.phase = ph01(ph); settleUnder(a); }
    return true;
  }
  if (st.mode !== "start" || !st.c) return false;
  const c = st.c;
  if (Math.abs(phOff(ph, phaseAt(lib, c, st.t))) < 0.05) return true;
  // Not back into the wind-up, and with some of the clip still to run.
  // Sought about where the clip runs at his speed.
  let near = st.t, fore = 0.3;
  if (v > 0 && c.full) {
    // Further on than that the clip is slowed to match him, and its
    // steps drag.
    let be = 1e9;
    for (let t = 0.1; t < c.dur; t += 0.05) { const d = Math.abs(clipSpeed(lib, c, t) - v); if (d < be) { be = d; near = t; } }
    near = clamp(near, st.t - 0.3, st.t + 0.2); fore = 0.2;
  }
  const lo = Math.max(c.mid || 0, startOf(lib, c).at + 0.08, near - 0.35), hi = Math.min(st.end - 0.15, near + fore);
  let pick = c, at = hi > lo ? timeAt(lib, c, ph, near, lo, hi) : -1;
  const o = mirrorOf(lib, c);
  if (o && hi > lo) {
    const b = timeAt(lib, o, ph, near, lo, Math.min(hi, o.dur - 0.17));
    if (b >= 0 && (at < 0 || costOf(b - near) < costOf(at - near) - 0.03)) { pick = o; at = b; }
  }
  if (at < 0) {
    // No such moment: let the cycles take over underneath.
    if (late && st.age > 0.1) st.end = st.t;
    return false;
  }
  st.c = pick; st.t = at; st.end = Math.min(st.end, pick.dur - 0.02);
  settleUnder(a);
  return true;
}

// Gait phase of the stride underneath, or -1.
export function phaseUnder(m) {
  const st = under(m.anim);
  if (!st) return -1;
  if (st.mode === "loco") return ph01(st.phase);
  return st.mode === "start" && st.c && m.lib ? ph01(phaseAt(m.lib, st.c, st.t)) : -1;
}
// Seconds between its footfalls, or 0.
export function beatUnder(m) {
  const st = under(m.anim);
  if (!st) return 0;
  if (st.mode === "loco") return st.freq > 0.3 ? 0.5 / st.freq : 0;
  if (st.mode !== "start" || !st.c || !m.lib) return 0;
  const d = phOff(phaseAt(m.lib, st.c, st.t + 0.1), phaseAt(m.lib, st.c, st.t)) * st.rate;
  return d > 0.05 ? clamp(0.05 / d, 0.18, 0.34) : 0;
}
// Whether locomotion underneath has turned to a cut or a stop.
export function breaksUnder(m) {
  const st = under(m.anim);
  if (!st) return false;
  // A break may also be shaped over the cycles.
  const b = m.anim.effort && m.anim.effort.brk;
  return st.mode === "cut" || st.mode === "stop" || st.mode === "turn" || !!(b && b.live && (b.hold || b.w > 0.2));
}

// ---- Carrying the feet over.
export const createCarry = () => ({ on: false, off: new Float64Array(6), at: new Float64Array(4), held: [false, false], r: new Float64Array(2), span: new Float64Array(2), out: new Float64Array(6), t: 0, step: false, floor: false, rate: new Float64Array(2) });

// Starts carrying: `mine` and `under` are FKs in rig frame f. `step`:
// the two strides already keep time with each other.
export function carryFrom(C, sk, mine, under, f, downL, downR, step = false) {
  C.step = step;
  const c = Math.cos(f.face) * f.k, n = Math.sin(f.face) * f.k;
  for (let i = 0; i < 2; i++) {
    const b = sk.sides[i].foot * 3, x = mine.gp[b], z = mine.gp[b + 2];
    for (let j = 0; j < 3; j++) C.off[i * 3 + j] = mine.gp[b + j] - under.gp[b + j];
    C.at[i * 2] = f.x + z * c - x * n; C.at[i * 2 + 1] = f.y + z * n + x * c;
    C.held[i] = (i ? downR : downL) > 0.5; C.r[i] = 1; C.span[i] = 1; C.rate[i] = 1;
  }
  C.on = true; C.t = 0;
}

const ease = (x) => x * x * (3 - 2 * x);

// Two strides in step: each foot goes straight from the one to the other,
// mostly while it is in the air. `hips` is the share of `mine` the hips
// still have; a foot is kept within reach of them, easing off before the
// knee locks.
function blendOn(C, sk, mine, under, pose, left, dt, u, hips) {
  const A = mine.gp, U = under.gp;
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], b = S.foot * 3, h = S.leg.a * 3, o = i * 3;
    const low = Math.min(A[b + 1], U[b + 1]) - S.ankle, down = pose.c[i] > 0.5 || low < 0.06 * u;
    if (dt > 0) {
      C.rate[i] += ((down ? 0.35 : 1.7) - C.rate[i]) * Math.min(1, dt / 0.05);
      // Whatever is left is gone by the end, and none of it at once.
      const owed = left > 1e-3 ? C.r[i] * Math.min(1, (dt / Math.max(dt, C.span[i] * left)) * C.rate[i]) : C.r[i];
      C.r[i] = clamp(Math.min(C.r[i] - owed, left * 2.2), 0, 1);
    }
    const k = ease(C.r[i]);
    let x = U[b] + (A[b] - U[b]) * k, y = U[b + 1] + (A[b + 1] - U[b + 1]) * k, z = U[b + 2] + (A[b + 2] - U[b + 2]) * k;
    const hx = U[h] + (A[h] - U[h]) * hips, hy = U[h + 1] + (A[h + 1] - U[h + 1]) * hips, hz = U[h + 2] + (A[h + 2] - U[h + 2]) * hips;
    const L = S.leg.lu + S.leg.ll, r = Math.hypot(x - hx, y - hy, z - hz), soft = 0.07 * L, from = 0.995 * L - soft;
    if (r > from) {
      // Never nearer than either stride has it at the ends of the blend.
      const ra = Math.hypot(A[b] - A[h], A[b + 1] - A[h + 1], A[b + 2] - A[h + 2]), ru = Math.hypot(U[b] - U[h], U[b + 1] - U[h + 1], U[b + 2] - U[h + 2]);
      const eased = from + soft * (1 - Math.exp((from - r) / soft));
      const to = Math.min(r, Math.max(eased, ru + (ra - ru) * k)), q = to / r;
      x = hx + (x - hx) * q; y = hy + (y - hy) * q; z = hz + (z - hz) * q;
    }
    C.out[o] = x - U[b]; C.out[o + 1] = y - U[b + 1]; C.out[o + 2] = z - U[b + 2];
  }
  return C.out;
}

// Advances the carry. `left` is the share of the handover still to go
// (1 to 0). Fills C.out with each foot's offset from the pose underneath.
// In step, `mine` is the stride handed over from, `over` the seconds the
// handover takes and `hips` the share of `mine` the hips keep.
export function carryOn(C, sk, under, pose, f, left, dt, u, mine = null, over = 0.3, hips = 0) {
  if (C.step && mine) { C.span[0] = C.span[1] = over; C.t += dt; return blendOn(C, sk, mine, under, pose, left, dt, u, hips); }
  C.t += dt;
  const c = Math.cos(f.face) / f.k, n = Math.sin(f.face) / f.k;
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], b = S.foot * 3, o = i * 3, ux = under.gp[b], uy = under.gp[b + 1], uz = under.gp[b + 2];
    const down = pose.c[i] > 0.5 || uy < S.ankle + 0.04 * u;
    if (C.held[i]) {
      // A planted foot stays where it stood until the stride lifts it.
      const dx = C.at[i * 2] - f.x, dy = C.at[i * 2 + 1] - f.y;
      const ox = -dx * n + dy * c - ux, oz = dx * c + dy * n - uz;
      C.off[o] = ox; C.off[o + 2] = oz;
      if (!down || left < 0.65 || Math.hypot(ox, oz) > 0.4 * u) { C.held[i] = false; C.span[i] = Math.max(0.05, left); }
    }
    // Worked off mostly in the air, and all of it by the end.
    if (!C.held[i]) C.r[i] = clamp(Math.min(C.r[i] - dt * (down ? 1.5 : 5), left / C.span[i]), 0, 1);
    const r = C.r[i];
    const k = r * r * (3 - 2 * r), far = Math.hypot(C.off[o], C.off[o + 2]);
    C.out[o] = C.off[o] * k; C.out[o + 2] = C.off[o + 2] * k;
    C.out[o + 1] = C.off[o + 1] * k + Math.min(0.08 * u, far * 0.3) * Math.sin(Math.PI * k);
    // Never lower than either foot, should the one underneath come down.
    if (C.floor && C.out[o + 1] < 0) C.out[o + 1] = Math.max(C.out[o + 1], Math.min(0, S.ankle + 0.01 * u - uy));
  }
  return C.out;
}
