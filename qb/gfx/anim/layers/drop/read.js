// What is known of a quarterback's drop before he takes it: when he sets
// off and arrives, how many steps and of what kind, and the path between.
// Everything is read from fields fixed at the snap, so live play and every
// replay of the same snap agree.
import { snapDuration } from "../../../../js/gameday/ball.js";
import { clockOf, dropStartOf, dropEndOf, measured, meshOf } from "../../sim-read.js";
import { clamp, lerp } from "../../locomotion/math.js";

export const HZ = 60;
const hyp = Math.hypot, num = Number.isFinite;
const STYLES = new Set(["shuffle", "crossover", "backpedal"]);

// ---- One number for this snap, the same live and on its tape.
export function snapSeed(s) {
  let h = 2166136261;
  const mix = (v) => { const str = String(v ?? ""); for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619) >>> 0; h = Math.imul(h ^ 124, 16777619) >>> 0; };
  const S = s.setup || {};
  mix(S.seed); mix(S.los ?? s.los); mix(S.ballX ?? s.ballX); mix(S.down); mix(S.togo);
  mix(S.formation ?? s.formation); mix(S.concept ?? s.concept); mix(s.dropKey);
  return h;
}
// A steady 0..1 for (seed, i).
export function chance(seed, i) {
  let h = Math.imul((seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0, 0x85ebca6b) >>> 0;
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0; h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export const vary = (seed, i, by) => (chance(seed, i) * 2 - 1) * by;

// ---- The path, sampled evenly from the snap.
function sampled(n) { return { n, x: new Float64Array(n), y: new Float64Array(n), a: new Float64Array(n), v: new Float64Array(n), ux: 0, uy: -1, D: 0, go: 0, stop: 0, peak: 0, known: false }; }

export function pathAt(P, t, o) {
  const f = clamp(t * HZ, 0, P.n - 1), i = Math.min(P.n - 2, Math.floor(f)), u = f - i;
  o.x = P.x[i] + (P.x[i + 1] - P.x[i]) * u; o.y = P.y[i] + (P.y[i + 1] - P.y[i]) * u;
  o.a = P.a[i] + (P.a[i + 1] - P.a[i]) * u; o.v = t * HZ >= P.n - 1 ? 0 : P.v[i] + (P.v[i + 1] - P.v[i]) * u;
  return o;
}
export function alongAt(P, t) { const f = clamp(t * HZ, 0, P.n - 1), i = Math.min(P.n - 2, Math.floor(f)); return P.a[i] + (P.a[i + 1] - P.a[i]) * (f - i); }
export function speedAt(P, t) { const f = clamp(t * HZ, 0, P.n - 1), i = Math.min(P.n - 2, Math.floor(f)); return P.v[i] + (P.v[i + 1] - P.v[i]) * (f - i); }
// When he has come `a` yards along it.
export function timeAt(P, a) {
  if (a <= 0) return P.go;
  if (a >= P.a[P.n - 1]) return P.stop;
  let lo = 0, hi = P.n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (P.a[mid] >= a) hi = mid; else lo = mid; }
  const d = P.a[hi] - P.a[lo];
  return (lo + (d > 1e-9 ? (a - P.a[lo]) / d : 0)) / HZ;
}

// Fills in distance, speed and the moments he sets off and stops.
// `from`: seconds before which the path does not count.
function finish(P, from = 0) {
  const n = P.n, i0 = clamp(Math.round(from * HZ), 0, n - 1);
  const dx = P.x[n - 1] - P.x[i0], dy = P.y[n - 1] - P.y[i0], D = hyp(dx, dy);
  P.D = D; P.x0 = P.x[i0]; P.y0 = P.y[i0];
  if (D > 1e-6) { P.ux = dx / D; P.uy = dy / D; }
  for (let i = 0; i < n; i++) P.a[i] = i <= i0 ? 0 : (P.x[i] - P.x0) * P.ux + (P.y[i] - P.y0) * P.uy;
  for (let i = 0; i < n; i++) { const p = Math.max(i0, i - 2), q = Math.min(n - 1, i + 2); P.v[i] = i < i0 || q <= p ? 0 : ((P.a[q] - P.a[p]) * HZ) / (q - p); }
  P.peak = 0; P.bend = 0;
  for (let i = i0; i < n; i++) { P.peak = Math.max(P.peak, P.v[i]); P.bend = Math.max(P.bend, Math.abs((P.y[i] - P.y0) * P.ux - (P.x[i] - P.x0) * P.uy)); }
  let g = i0; while (g < n - 1 && P.v[g] < 0.2) g++;
  let e = n - 1; while (e > g && D - P.a[e] < 0.02) e--;
  P.go = Math.max(from, g / HZ - 2 / HZ); P.stop = e / HZ;
  return P;
}

function given(L, end, E = null) {
  if (!Array.isArray(L) || L.length < 2) return null;
  for (const p of L) if (!p || !num(p.t) || !num(p.x) || !num(p.y)) return null;
  // Sampled short of the top: it ends on the spot he was sent to.
  const z = L[L.length - 1];
  if (E && z.t < end - 1e-3 && z.t > end - 0.25 && hyp(E.x - z.x, E.y - z.y) < 0.6) L = [...L, { t: end, x: E.x, y: E.y }];
  // Only as far as the drop goes; what follows is the pocket's.
  let last = L.length - 1;
  while (last > 1 && L[last - 1].t > end + 0.4) last--;
  // A move back upfield after the top is not part of it.
  for (let i = 2; i <= last; i++) if (L[i].t > end - 0.1 && L[i].y > L[i - 1].y + 0.01) { last = i - 1; break; }
  const T = Math.min(L[last].t, 8), n = Math.max(3, Math.ceil(T * HZ) + 3), P = sampled(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = i / HZ;
    while (j < last - 1 && L[j + 1].t <= t) j++;
    const p = L[j], q = L[j + 1], u = clamp((t - p.t) / Math.max(q.t - p.t, 1e-6), 0, 1);
    P.x[i] = lerp(p.x, q.x, u); P.y[i] = lerp(p.y, q.y, u);
  }
  P.known = true;
  return P;
}

// The older bodies' drop, as sim/engine.js steers it.
function steered(s, A, E, top) {
  const now = (s.qb && s.qb.attrs) || {}, at = now.was || now, d = s.drop, dt = 1 / HZ;
  const sp = at.speed > 0 ? at.speed : 8, acc = at.accel > 0 ? at.accel : 8.6, dec = at.decel > 0 ? at.decel : 13, turn = dec * (0.75 + 0.35 * (at.agility ?? 0.6));
  const n = Math.ceil((top + 0.8) * HZ), P = sampled(n);
  const rb = d.fake && s.byRole ? s.byRole.rb : null, fx = rb && rb.home ? lerp(A.x, rb.home.x, 0.6) : A.x;
  let x = A.x, y = A.y, vx = 0, vy = 0, on = true;
  P.x[0] = x; P.y[0] = y;
  for (let i = 1; i < n; i++) {
    const t = i * dt;
    let wx = 0, wy = 0;
    if (on) {
      const k = clamp(t / top, 0, 1), faking = d.fake && t < d.fake;
      const tx = faking ? fx : lerp(A.x, E.x, k), ty = faking ? A.y - 1 : lerp(A.y, E.y, Math.min(1, k * 1.15));
      const dx = tx - x, dy = ty - y, r = hyp(dx, dy), v = hyp(vx, vy);
      let w = sp;
      if (r < (v * v) / (2 * dec) + 0.45) w = Math.min(w, Math.sqrt(2 * dec * Math.max(0, r - 0.05)));
      w = r < 0.05 ? 0 : w * 0.7;
      if (r > 1e-6) { wx = (dx / r) * w; wy = (dy / r) * w; }
      if (t >= top - 1e-9) on = false;
    }
    const v = hyp(vx, vy), w = hyp(wx, wy), most = (v < 0.5 || (w > v && (vx * wx + vy * wy) / (v * Math.max(w, 1e-6)) > 0.85) ? acc : turn) * dt;
    let ex = wx - vx, ey = wy - vy; const l = hyp(ex, ey);
    if (l > most) { ex *= most / l; ey *= most / l; }
    vx += ex; vy += ey; x += vx * dt; y += vy * dt;
    P.x[i] = x; P.y[i] = y;
  }
  return P;
}

// A drop known only by its ends: speed builds over the first part and
// bleeds off over the last.
export function eased(A, E, t0, t1, up = 0.45, down = 0.45) {
  const T = Math.max(0.2, t1 - t0), n = Math.ceil((t0 + T + 0.3) * HZ), P = sampled(n);
  const area = 1 - (up + down) / 2;
  for (let i = 0; i < n; i++) {
    const u = clamp((i / HZ - t0) / T, 0, 1);
    let f;
    if (u < up) f = (u * u) / (2 * up);
    else if (u < 1 - down) f = up / 2 + (u - up);
    else { const r = 1 - u; f = area - (r * r) / (2 * down); }
    f /= area;
    P.x[i] = lerp(A.x, E.x, f); P.y[i] = lerp(A.y, E.y, f);
  }
  return P;
}

// Steps the drop is called by, or 0.
function calledSteps(s) {
  const c = clockOf(s);
  if (c && num(c.steps) && c.steps >= 1) return Math.min(11, Math.round(c.steps));
  const key = /^(?:gun|uc|pistol)(\d)$/.exec(s.dropKey || "") || /(\d+)[- ]?step/i.exec((s.drop && s.drop.name) || "");
  return key ? +key[1] : 0;
}

// Whether this snap is a called screen played on the measured clock.
const screenOf = (s) => !!s.screen && !!s.screen.kind && !s.screen.option && measured(s) && !!clockOf(s);

// Whether this snap has a straight drop to lay steps over.
export function plannable(s) {
  const d = s && s.drop, c = clockOf(s);
  if (!d || !s.qbStart || !s.dropTarget || !num(s.qbStart.x) || !num(s.dropTarget.y)) return false;
  if (d.boot || d.mesh || d.run || d.rpo || d.option || d.shovel) return false;
  if (c && (c.style === "roll" || c.style === "mesh")) return false;
  // Plays kept on the older legs keep the older steps. A called screen on
  // the measured clock (`s.screen.kind`) has a drop like any other.
  if (s.physics === 1) return false;
  if (!screenOf(s) && (s.dropKey === "screenDrift" || (s.screen && !s.screen.option) || (s.playDef && s.playDef.family === "screen"))) return false;
  const M = meshOf(s);
  if (M && M.kind !== "fake") return false;
  return num(dropEndOf(s)) && (d.setTime > 0 || (c && num(c.dropEnd)));
}

// When a play fake is over, or 0.
export function fakeOf(s) {
  const d = s && s.drop, M = meshOf(s);
  return Math.max((d && num(d.fake) && d.fake) || 0, M ? M.t : 0);
}

// ---- A fake the simulation lays out itself (s.playAction).
const spot = (p) => !!p && num(p.x) && num(p.y);
const LAID = new WeakMap();
// { kind, boot (±1 world x he rolls to, or 0), side (±1 world x toward the
// fake), from (the side the back comes from), cross, id (or null with no
// back), t, qb, at, under, snap, start, end, set, path } or null.
export function laidOf(s) {
  const A = s && s.playAction, d = s && s.drop;
  if (!A || typeof A !== "object" || !d || !measured(s) || !num(A.t) || A.t <= 0 || !spot(A.qb) || !spot(s.qbStart)) return null;
  if (d.mesh || d.run || d.rpo || d.option || d.shovel) return null;
  const had = LAID.get(A);
  if (had !== undefined) return had;
  const c = clockOf(s), snap = snapDuration(s), under = c && c.kind ? c.kind === "center" : snap < 0.2;
  const boot = A.kind === "boot" || d.boot ? Math.sign((num(s.bootSide) && s.bootSide) || -(A.side || 0)) : 0;
  const side = Math.sign((num(A.side) && A.side) || -boot) || 1;
  const met = A.rb != null && spot(A.at) && hyp(A.at.x - A.qb.x, A.at.y - A.qb.y) < 2.5;
  const cross = met && !!A.cross;
  // On a boot s.dropTarget lies wide of where he really sets.
  const leg = s.dropPlan && Array.isArray(s.dropPlan.legs) ? s.dropPlan.legs[1] : null;
  const end = leg && num(leg.t1) && leg.t1 > A.t ? leg.t1 : dropEndOf(s);
  let L = Array.isArray(s.dropPath) && s.dropPath.length > 1 && s.dropPath.every((p) => spot(p) && num(p.t)) ? s.dropPath : null;
  const set = leg && num(leg.x1) && num(leg.y1) ? { x: leg.x1, y: leg.y1 } : L ? spotAt(L, end, {}) : spot(s.dropTarget) ? s.dropTarget : null;
  const start = clamp(dropStartOf(s), 0, A.t - 0.2);
  if (!L && set) L = [{ t: start, x: s.qbStart.x, y: s.qbStart.y }, { t: A.t, x: A.qb.x, y: A.qb.y }, { t: end, x: set.x, y: set.y }];
  const out = ((A.kind === "boot" || d.boot) && !boot) || !set || !(end > A.t) ? null : {
    kind: boot ? "boot" : "drop", boot, side, from: cross ? -side : side, cross, id: met ? A.rb : null, t: A.t,
    qb: A.qb, at: met ? A.at : null, under, snap, start, end, set, path: L,
  };
  LAID.set(A, out);
  return out;
}
// Where a list of { t, x, y } has him at `t`.
export function spotAt(L, t, o) {
  let i = 0;
  while (i < L.length - 2 && L[i + 1].t <= t) i++;
  const p = L[i], q = L[i + 1], u = clamp((t - p.t) / Math.max(q.t - p.t, 1e-6), 0, 1);
  o.x = lerp(p.x, q.x, u); o.y = lerp(p.y, q.y, u);
  return o;
}

// ---- His path as it was seen live, for a snap that gives none. Only a
// replay reads it.
const tracks = [];
export function noteDrop(s, ctx) {
  const q = s && s.qb;
  if (!q || !s.offense || s.tape || (ctx && (ctx.replay || ctx.huddle)) || s.phase !== "live" || Array.isArray(s.dropPath)) return;
  if (!clockOf(s) && !measured(s)) return;
  const end = dropEndOf(s);
  if (s.t > end + 0.6) return;
  let r = tracks.find((x) => x.of === s.offense);
  if (!r) { tracks.unshift((r = { of: s.offense, at: [] })); if (tracks.length > 3) tracks.pop(); }
  const L = r.at;
  if (L.length && s.t < L[L.length - 1].t - 0.1) L.length = 0;
  if (!L.length || s.t > L[L.length - 1].t + 1e-4) L.push({ t: s.t, x: q.x, y: q.y });
}
function seenPath(s, end) {
  const r = tracks.find((x) => x.of === s.offense);
  if (!r || r.at.length < 10 || r.at[0].t > 0.1 || r.at[r.at.length - 1].t < end) return null;
  if ((s.steered && s.steered.since < end) || (s.throwInfo && s.throwInfo.t < end)) return null;
  return r.at;
}

// What stands for a drop after an RPO pull: no steps of its own, only
// the spot he pulled it on.
export function readPull(s, h) {
  const E = s.dropTarget && num(s.dropTarget.x) && num(s.dropTarget.y) ? s.dropTarget : s.qb;
  const P = finish(eased(E, E, 0, h.t0));
  P.known = true;
  const c = clockOf(s), snap = snapDuration(s);
  return { path: P, start: h.t0, end: h.t0, setAt: 0, screen: false, snap, under: c && c.kind ? c.kind === "center" : snap < 0.2, from: h.t0, fake: 0, steps: 0, style: "shuffle", seed: snapSeed(s), pull: h };
}

// { path, start, end, setAt, snap, under, steps, style, seed, from, fake }
// `setAt`: when his feet are set to throw, or 0 when the clock gives none.
// `from` > 0: the part of the drop after a fake.
export function readDrop(s, from = 0, tape = false) {
  if (!plannable(s)) return null;
  const d = s.drop, c = clockOf(s), snap = snapDuration(s);
  const under = c && c.kind ? c.kind === "center" : snap < 0.2;
  const end = dropEndOf(s), start = clamp(dropStartOf(s), 0, Math.max(0, end - 0.2));
  if (!(end > 0.2) || end > 8) return null;
  const fake = fakeOf(s), laid = from > 0 ? laidOf(s) : null;
  let P = given(s.dropPath, end, s.dropTarget);
  if (!P && (c || measured(s)) && (s.tape || tape)) P = given(seenPath(s, end), end);
  if (!P) {
    if (!c && !measured(s)) P = steered(s, s.qbStart, s.dropTarget, end);
    else {
      const A = laid ? laid.qb : from > 0 && fake ? { x: s.qbStart.x, y: s.qbStart.y - Math.min(1, (s.qbStart.y - s.dropTarget.y) * 0.2) } : s.qbStart;
      P = eased(A, s.dropTarget, from > 0 ? Math.max(start, fake || from) : start, end, laid && under ? 0.05 : 0.25, 0.32);
      P.guess = true;
    }
  }
  finish(P, from);
  if (P.D < 0.3 || P.uy > (from ? -0.5 : -0.8) || P.bend > 1.2) return null;
  if (c && num(c.dropStart) && !from) P.go = P.known ? clamp(start, P.go - 0.15, P.go + 0.15) : start;
  const steps = calledSteps(s);
  // Without one the planner chooses.
  const style = c && STYLES.has(c.style) ? c.style : "";
  const setAt = c && num(c.setAt) && c.setAt > start + 0.3 && c.setAt <= end + 0.05 && !from ? c.setAt : 0;
  const R = { path: P, start: from || P.go, end, setAt, screen: screenOf(s), snap, under, from, fake, steps: from ? 0 : steps, style, seed: snapSeed(s) };
  // Out of a laid fake: `called` is the count the clock gives the whole drop.
  // A drop lengthened for its routes (`s.drop.fit`) shows in its end.
  if (laid) { R.laid = true; R.called = steps; }
  return R;
}

// ---- Pocket moves.
// The short step back after pulling the ball on an RPO, as a move.
const PULLED = new WeakMap();
export function pullOf(s) {
  const Q = s && s.rpoRun, h = Q && Q.settle;
  if (!h || !measured(s) || !num(h.t0) || !num(h.t1) || !num(h.dy) || h.t1 <= h.t0 + 0.05 || h.t0 <= 0 || Math.abs(h.dy) > 2) return null;
  let r = PULLED.get(h);
  if (!r) PULLED.set(h, (r = { t0: h.t0, t1: h.t1, dx: num(h.dx) ? h.dx : 0, dy: h.dy, kind: "pull" }));
  return r;
}
// The records of s.hitches; null when the snap keeps none.
export const hitchesOf = (s) => (s && Array.isArray(s.hitches) ? s.hitches : null);
export const soundHitch = (h) => !!h && num(h.t0) && num(h.dx) && num(h.dy);
export const hitchEnd = (h) => (num(h.t1) && h.t1 > h.t0 + 0.05 ? Math.min(h.t1, h.t0 + 1.6) : h.t0 + 0.45);

// The latest pocket move begun by `t`: { t0, t1, dx, dy, kind }. Older
// bodies only log the command; its reach is estimated.
const OLD = new WeakMap();
export function moveBefore(s, t) {
  const L = hitchesOf(s);
  let rec = null;
  if (L) for (let i = L.length - 1; i >= 0; i--) if (soundHitch(L[i]) && L[i].t0 <= t) { rec = L[i]; break; }
  if (!rec && s && s.rpoRun) { const p = pullOf(s); if (p && p.t0 <= t) rec = p; }
  const E = s && s.events;
  if (!Array.isArray(E)) return rec;
  for (let i = E.length - 1; i >= 0; i--) {
    const e = E[i];
    if (!e || e.phase === "presnap") continue;
    if (rec && e.t <= rec.t0 + 0.05) return rec;
    if ((e.kind !== "hitch" && e.kind !== "climb") || e.t > t) continue;
    let h = OLD.get(e);
    if (!h) OLD.set(e, (h = e.kind === "hitch" ? { t0: e.t, t1: e.t + 0.45, dx: 0, dy: 0.6, kind: "hitch", est: true } : { t0: e.t, t1: e.t + 0.7, dx: 0, dy: 1.5, kind: "climb", est: true }));
    return h;
  }
  return rec;
}
// Ground the recorded moves have covered by `t`.
export function movedBy(s, t, o) {
  o.x = o.y = 0;
  const p = s && s.rpoRun ? pullOf(s) : null;
  if (p && p.t0 <= t) { const u = clamp((t - p.t0) / (hitchEnd(p) - p.t0), 0, 1), e = u * u * (3 - 2 * u); o.x = p.dx * e; o.y = p.dy * e; }
  const L = hitchesOf(s);
  if (!L) return o;
  for (let i = 0; i < L.length; i++) {
    const h = L[i];
    if (!soundHitch(h) || h.t0 > t) continue;
    const u = clamp((t - h.t0) / (hitchEnd(h) - h.t0), 0, 1), e = u * u * (3 - 2 * u);
    o.x += h.dx * e; o.y += h.dy * e;
  }
  return o;
}
