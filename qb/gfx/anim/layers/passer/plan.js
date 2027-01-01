// What is known of a throw before it is thrown, and the footwork laid out
// for it. On a tape everything here follows from the finished play, so a
// cut into the middle of the windup finds the same throw.
import { releaseLag, isFlip } from "../../../../js/gameday/motion.js";
import { snapDuration } from "../../../../js/gameday/ball.js";
import { clamp, lerp, smooth, wrap } from "../../locomotion/math.js";
import { pickThrow } from "../../qb-throw.js";
import { fakePlan } from "../../avoid.js";
import { freeThrown, freePath, freeStyle } from "../../free-animation.js";
import { freeThrowShape, freeSure } from "../../../../js/gameday/free-animation.js";
import { shapeOf, before, after, pace, unpace, BEGIN } from "./stroke.js";
import { styleOf, keyOf } from "../throw/style.js";
import { EARLY, SETTLE, brakeOf, carryOn, carryShape } from "../throw/feet.js";
import { ridesOut } from "../throw/live.js";
import { meshOf, dropEndOf, hitchAt, clockOf as snapClock } from "../../sim-read.js";

export { layFeet, layDrift, hurry, footAt } from "../throw/feet.js";

const hyp = Math.hypot;

// ---- Where he has been. Kept per snap, also while he is seen from inside.
const HZ = 60, tracks = [];
const trackOf = (s) => { for (const r of tracks) if (r.of === s.offense) return r; return null; };

export function noteTrack(s, ctx) {
  const q = s.qb;
  if (!q || !s.offense || ctx.huddle || !(s.phase === "live" || s.phase === "air" || s.phase === "yac")) return;
  if (s.throwInfo && s.t > s.throwInfo.t + 1.5) return;
  let r = trackOf(s);
  if (!r) { tracks.unshift((r = { of: s.offense, at: [], plan: null })); if (tracks.length > 4) tracks.pop(); }
  const i = Math.round(s.t * HZ);
  if (i < 0 || i > 60 * 30) return;
  if (!s.tape && !ctx.replay) {
    if (r.last > i + 6) r.at.length = 0;
    r.last = i; r.plan = null;
  }
  if (!r.at[i]) r.at[i] = [q.x, q.y, q.vx || 0, q.vy || 0];
}

function seen(r, t) {
  if (!r) return null;
  const i = Math.round(t * HZ);
  if (r.at[i]) return r.at[i];
  let a = 1, b = 1;
  while (a < 6 && !r.at[i - a]) a++;
  while (b < 6 && !r.at[i + b]) b++;
  const A = a < 6 && r.at[i - a], B = b < 6 && r.at[i + b];
  if (A && B) return A.map((v, j) => lerp(v, B[j], a / (a + b)));
  return (a < 4 && A) || (b < 4 && B) || null;
}

// His path about the throw: recorded where it was seen, guessed elsewhere.
function pathOf(s, ti, r, at) {
  const d = s.drop || {}, dec = brakeOf(s.qb);
  const rec = seen(r, ti.t);
  if (s.free && freeThrown(s, ti)) {
    const guess = freePath(s, ti, at, rec);
    return { known: !!rec, at: (t) => seen(r, t) || guess(t) };
  }
  let vx = 0, vy = 0;
  const laid = !rec && Array.isArray(s.dropPath) && s.dropPath.length > 1 ? laidPath(s.dropPath, ti.t, at) : null;
  if (laid) return { known: false, at: (t) => seen(r, t) || laid(t) };
  if (rec) { vx = rec[2]; vy = rec[3]; }
  else if (ti.platform === "moving") {
    const sp = d.boot ? 3.4 : 5;
    if (d.boot) { vx = (s.bootSide || 1) * sp; vy = 0.12 * sp; }
    else if (s.scramble) vx = (s.scramble.dir || 1) * sp;
    else vy = -sp * 0.6;
  } else if (ti.platform === "dropping" && s.qbStart && s.dropTarget && d.setTime) {
    const k = 1.1 / dropEndOf(s);
    vx = (s.dropTarget.x - s.qbStart.x) * k; vy = (s.dropTarget.y - s.qbStart.y) * k;
  }
  const sp = hyp(vx, vy);
  const guess = (t) => {
    const e = t - ti.t;
    if (e >= 0) { const b = Math.min(e, sp / dec), g = b - (dec * b * b) / (2 * (sp || 1)); return [at.x + vx * g, at.y + vy * g, vx * (1 - (dec * b) / (sp || 1)), vy * (1 - (dec * b) / (sp || 1))]; }
    if (ti.platform === "set" && s.qbStart && s.dropTarget && d.setTime && !d.boot) {
      // Coming to rest at the top of the drop.
      const top = dropEndOf(s), left = Math.max(0, top + 0.2 - t), dx = s.dropTarget.x - s.qbStart.x, dy = s.dropTarget.y - s.qbStart.y, n = hyp(dx, dy) || 1;
      const v = Math.min(n / top * 1.2, left * 9), back = Math.min(n, left < 0.6 ? 4.5 * left * left : 1.62 + (left - 0.6) * v);
      return [at.x - (dx / n) * back, at.y - (dy / n) * back, (dx / n) * v, (dy / n) * v];
    }
    return [at.x + vx * e, at.y + vy * e, vx, vy];
  };
  return { known: !!rec, at: (t) => seen(r, t) || guess(t) };
}

// The drop the simulation planned, brought to where he threw from.
function laidPath(L, t0, at) {
  const on = (t) => {
    let i = 0;
    while (i < L.length - 2 && L[i + 1].t < t) i++;
    const a = L[i], b = L[i + 1], h = Math.max(b.t - a.t, 1e-3), x = clamp((t - a.t) / h, 0, 1), go = t > a.t && t < b.t ? 1 / h : 0;
    return [lerp(a.x, b.x, x), lerp(a.y, b.y, x), (b.x - a.x) * go, (b.y - a.y) * go];
  };
  const o = on(t0);
  if (![o[0], o[1]].every(Number.isFinite)) return null;
  const dx = at.x - o[0], dy = at.y - o[1];
  return (t) => { if (t >= t0) return [at.x, at.y, 0, 0]; const q = on(t); return [q[0] + dx, q[1] + dy, q[2], q[3]]; };
}

// The plan for the throw a tape holds, or null.
export function planOf(s, seed, k) {
  const ti = s.throwInfo;
  if (!s.tape || !ti || !Number.isFinite(ti.t) || isFlip(s)) return null;
  let r = trackOf(s);
  if (!r && s.offense) { tracks.unshift((r = { of: s.offense, at: [], plan: null })); if (tracks.length > 4) tracks.pop(); }
  if (r && r.plan && r.plan.ti === ti && r.plan.k === k) {
    // A guessed path of a scramble is guessed again as the throw nears.
    const O = r.plan;
    if (!O.guessed || O.used) return O;
    const near = Math.abs(ti.t - s.t);
    if (near > 0.8 || (near > Math.abs(ti.t - O.guessedAt) - 0.05 && !(near <= 0.8 && Math.abs(ti.t - O.guessedAt) > 0.8))) return O;
  }
  const P = makePlan(s, ti, r, seed, k);
  if (r) r.plan = P;
  return P;
}

function makePlan(s, ti, r, seed, k) {
  const b = s.ball || {}, d = s.drop || {}, at = ti.qb || b.from || s.qb;
  const to = ti.aim || b.aim || b.target;
  if (!to) return null;
  const lag = Math.max(releaseLag(b), 0.03), rel = ti.t + lag;
  const dist = Number.isFinite(ti.dist) && ti.dist > 0 ? ti.dist : hyp(to.x - at.x, to.y - at.y);
  let aim = Math.atan2(to.y - at.y, to.x - at.x);
  const path = pathOf(s, ti, r, at), v0 = path.at(ti.t), speed = hyp(v0[2], v0[3]);

  // When he is free to begin.
  const clock = snapClock(s), snap = snapDuration(s) || (clock && clock.snap) || 0;
  let free = snap < 0.2 ? 0.2 : snap + 0.02, take = 0;
  const fake = d.fake ? fakePlan(s) : null, mesh = meshOf(s);
  const ran = !!s.free && freeThrown(s, ti);
  // The fake the simulation ran counts too, also where none was foreseen.
  const faked = Math.max(fake ? fake.t : -1, s.playAction && Number.isFinite(s.playAction.t) ? s.playAction.t : -1);
  if (faked >= 0) free = Math.max(free, Math.min((mesh && mesh.kind === "fake" ? Math.max(faked, mesh.t) : faked) + 0.16, rel - 0.3));
  const met = mesh && mesh.kind !== "fake" && !d.run ? mesh.t : d.mesh;
  if (met) {
    // Out of the mesh early enough to show a windup.
    take = Math.max(Math.min(snap, 0.2), Math.min(met, rel - 0.5));
    // A throw that waited for the ride begins once the ride is over.
    if (ti.t > d.mesh && ridesOut(s, ti.commandT, ti.t)) take = d.mesh;
    free = take + 0.02;
  }
  let S = pickThrow(ti, dist, speed / k, seed);
  const K = styleOf(ti, dist, speed / k, S.name, keyOf(ti, seed), { along: (v0[2] * Math.cos(aim) + v0[3] * Math.sin(aim)) / k, wide: wrap(aim - Math.PI / 2), runs: !!(ran || d.boot || (s.scramble && (s.scramble.t0 || 0) <= ti.t)) });
  const full = -unpace(K, BEGIN);
  const W = clamp(rel - free, 0.14, full);
  const amp = lerp(0.4, 1, smooth(0.2, full - 0.03, W));
  // With little time the load is skipped.
  const u0 = lerp(-0.4, BEGIN, smooth(0.25, full - 0.05, W));
  // A very short toss is pushed out without a full turn.
  const toss = 1 - smooth(2.5, 6, dist);
  if (toss > 0) aim = Math.PI / 2 + wrap(aim - Math.PI / 2) * (1 - 0.5 * toss);
  // A throw far round to his left is coiled less, so he need not whip round.
  const wide = smooth(0.3, 1.3, wrap(aim - Math.PI / 2));
  S = shapeOf(S, amp * (1 - 0.3 * toss), K);
  S.coil *= 1 - 0.12 * wide;
  if (toss > 0) { S.turn *= 1 - 0.5 * toss; S.span *= 1 - 0.15 * toss; S.drive *= 1 - 0.6 * toss; if (toss > 0.5) { S.foot = "drag"; S.through = 0; } }
  if (ran) S = freeStyle(S, freeThrowShape(v0[2], v0[3], aim, ti.run, freeSure(ti)));
  // A preset front foot sets out before the load.
  let lead = W;
  if (S.preset) {
    const want = -unpace(S, EARLY);
    if (rel - free >= want && !met) lead = want;
    else if (S.how !== "hit") S.preset = false;
  }
  if (!S.preset && W >= full && !met && !ran && S.how === "set" && speed / k < 1.5) lead = clamp(rel - free, W, -unpace(S, SETTLE));
  const P = { ti, k, at: [at.x, at.y], lag, rel, W, full, u0, from: rel - lead, take, aim, S, path };
  if (ran && !path.known && !(ti.run && Number.isFinite(ti.run.vx) && freeSure(ti))) { P.guessed = true; P.guessedAt = s.t; }

  // Footwork is laid out when he is near where he will stop in time to stride.
  const rest = path.at(ti.t + 0.8);
  P.rest = [rest[0], rest[1]];
  const slide = hyp(rest[0] - at.x, rest[1] - at.y) / k;
  P.ground = -1;
  if (slide < 0.5 && speed / k < 3.8 && S.how !== "run") {
    for (let t = P.from; t <= rel - 0.24; t += 1 / 60) {
      const q = path.at(t);
      if (hyp(q[0] - rest[0], q[1] - rest[1]) / k < 0.45 && hyp(q[2], q[3]) / k < 3.6) { P.ground = t; break; }
    }
  }
  // Counted as set a moment before he has quite stopped at the top.
  if (P.ground < 0 && !ran && !d.boot && ti.platform === "set" && S.how === "set" && clock && Number.isFinite(clock.setAt) && ti.t < dropEndOf(s) && slide < 0.5) {
    for (let t = P.from; t <= rel - 0.24; t += 1 / 60) {
      const q = path.at(t);
      if (hyp(q[0] - rest[0], q[1] - rest[1]) / k < 0.6) { P.ground = t; break; }
    }
  }
  // Climbing into the throw, he strides on through it.
  if (P.ground < 0 && path.known && !ran && !d.boot && ti.platform === "set" && (S.how === "set" || S.how === "rushed") && speed / k < 3.2 && (hitchAt(s, ti.t) || ti.t > dropEndOf(s))) {
    const c = carryOn(P.at, P.rest, aim, k);
    for (let t = P.from; c && t <= rel - 0.24; t += 1 / 60) {
      const q = path.at(t);
      if (hyp(q[0] - c.A[0], q[1] - c.A[1]) / k < 0.55) { P.ground = t; P.spot = c.A; P.on = c.on; carryShape(S); break; }
    }
  }
  // Drifting to a stop, he gathers his feet just before he lets go.
  if (P.ground < 0 && S.how === "drift" && !ran && slide < 1.5) {
    for (let t = Math.max(P.from, rel - 0.26); t <= rel - 0.06; t += 1 / 60) {
      const q = path.at(t);
      if (hyp(q[0] - rest[0], q[1] - rest[1]) / k < 0.85) { P.ground = t; P.drift = true; break; }
    }
  }
  return P;
}

// Reference time at play time t.
export function clockOf(P, t) {
  const r = t - P.rel;
  if (r >= 0) return after(P.S, r);
  if (!P.full) return before(r, P.W, P.u0);
  if (P.W >= P.full) return pace(P.S, r);
  const q = -BEGIN / P.full;
  return before(r * q, P.W * q, P.u0);
}
