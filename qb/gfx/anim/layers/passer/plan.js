// What is known of a throw before it is thrown, and the footwork laid out
// for it. On a tape everything here follows from the finished play, so a
// cut into the middle of the windup finds the same throw.
import { releaseLag, isFlip } from "../../../../js/gameday/motion.js";
import { snapDuration } from "../../../../js/gameday/ball.js";
import { waitsForRide } from "../../../../js/gameday/option-mesh.js";
import { clamp, lerp, smooth, wrap } from "../../locomotion/math.js";
import { pickThrow } from "../../qb-throw.js";
import { fakePlan } from "../../avoid.js";
import { freeThrown, freePath, freeStyle } from "../../free-animation.js";
import { freeThrowShape, freeSure } from "../../../../js/gameday/free-animation.js";
import { shapeOf, before, after, BEGIN, PLANT } from "./stroke.js";

const hyp = Math.hypot;
const off = (a, l, f) => { const c = Math.cos(a), s = Math.sin(a); return [f * c - l * s, f * s + l * c]; };
const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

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
  const d = s.drop || {}, dec = ((s.qb.attrs && s.qb.attrs.decel) || 13) * 0.96;
  const rec = seen(r, ti.t);
  if (s.free && freeThrown(s, ti)) {
    const guess = freePath(s, ti, at, rec);
    return { known: !!rec, at: (t) => seen(r, t) || guess(t) };
  }
  let vx = 0, vy = 0;
  if (rec) { vx = rec[2]; vy = rec[3]; }
  else if (ti.platform === "moving") {
    const sp = d.boot ? 3.4 : 5;
    if (d.boot) { vx = (s.bootSide || 1) * sp; vy = 0.12 * sp; }
    else if (s.scramble) vx = (s.scramble.dir || 1) * sp;
    else vy = -sp * 0.6;
  } else if (ti.platform === "dropping" && s.qbStart && s.dropTarget && d.setTime) {
    const k = 1.1 / d.setTime;
    vx = (s.dropTarget.x - s.qbStart.x) * k; vy = (s.dropTarget.y - s.qbStart.y) * k;
  }
  const sp = hyp(vx, vy);
  const guess = (t) => {
    const e = t - ti.t;
    if (e >= 0) { const b = Math.min(e, sp / dec), g = b - (dec * b * b) / (2 * (sp || 1)); return [at.x + vx * g, at.y + vy * g, vx * (1 - (dec * b) / (sp || 1)), vy * (1 - (dec * b) / (sp || 1))]; }
    if (ti.platform === "set" && s.qbStart && s.dropTarget && d.setTime && !d.boot) {
      // Coming to rest at the top of the drop.
      const left = Math.max(0, d.setTime + 0.2 - t), dx = s.dropTarget.x - s.qbStart.x, dy = s.dropTarget.y - s.qbStart.y, n = hyp(dx, dy) || 1;
      const v = Math.min(n / d.setTime * 1.2, left * 9), back = Math.min(n, left < 0.6 ? 4.5 * left * left : 1.62 + (left - 0.6) * v);
      return [at.x - (dx / n) * back, at.y - (dy / n) * back, (dx / n) * v, (dy / n) * v];
    }
    return [at.x + vx * e, at.y + vy * e, vx, vy];
  };
  return { known: !!rec, at: (t) => seen(r, t) || guess(t) };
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
  const dist = hyp(to.x - at.x, to.y - at.y);
  let aim = Math.atan2(to.y - at.y, to.x - at.x);
  const path = pathOf(s, ti, r, at), v0 = path.at(ti.t), speed = hyp(v0[2], v0[3]);

  // When he is free to begin.
  const snap = snapDuration(s);
  let free = snap < 0.2 ? 0.2 : snap + 0.02, take = 0;
  const fake = d.fake ? fakePlan(s) : null;
  const ran = !!s.free && freeThrown(s, ti);
  if (fake) free = Math.max(free, Math.min(fake.t + 0.16, rel - 0.3));
  if (d.mesh) {
    // Out of the mesh early enough to show a windup, or once a ride the throw waited for is over.
    take = ti.t > d.mesh && waitsForRide(s, ti.commandT, ti.t) ? d.mesh : Math.max(Math.min(snap, 0.2), Math.min(d.mesh, rel - 0.5));
    free = take + 0.02;
  }
  const W = clamp(rel - free, 0.14, -BEGIN);
  const amp = lerp(0.4, 1, smooth(0.2, 0.52, W));
  // With little time the gather is skipped.
  const u0 = lerp(-0.42, BEGIN, smooth(0.25, 0.5, W));
  let S = pickThrow(ti, dist, speed / k, seed);
  // A very short toss is pushed out without a full turn.
  const toss = 1 - smooth(2.5, 6, dist);
  if (toss > 0) aim = Math.PI / 2 + wrap(aim - Math.PI / 2) * (1 - 0.5 * toss);
  // A throw far round to his left is coiled less, so he need not whip round.
  const wide = smooth(0.3, 1.3, wrap(aim - Math.PI / 2));
  S = shapeOf(S, amp * (1 - 0.3 * toss));
  S.coil *= 1 - 0.15 * wide;
  if (toss > 0) { S.turn *= 1 - 0.5 * toss; S.span *= 1 - 0.15 * toss; S.drive *= 1 - 0.6 * toss; S.through *= 1 - toss; }
  if (ran) S = freeStyle(S, freeThrowShape(v0[2], v0[3], aim, ti.run, freeSure(ti)));
  const P = { ti, k, at: [at.x, at.y], lag, rel, W, u0, from: rel - W, take, aim, S, path };
  if (ran && !path.known && !(ti.run && Number.isFinite(ti.run.vx) && freeSure(ti))) { P.guessed = true; P.guessedAt = s.t; }

  // Footwork is laid out when he is near where he will stop in time to stride.
  const rest = path.at(ti.t + 0.8);
  P.rest = [rest[0], rest[1]];
  const slide = hyp(rest[0] - at.x, rest[1] - at.y) / k;
  P.ground = -1;
  if (slide < 0.5 && speed / k < 3.8) {
    for (let t = P.from; t <= rel - 0.24; t += 1 / 60) {
      const q = path.at(t);
      if (hyp(q[0] - rest[0], q[1] - rest[1]) / k < 0.45 && hyp(q[2], q[3]) / k < 3.6) { P.ground = t; break; }
    }
  }
  return P;
}

// Reference time at play time t.
export const clockOf = (P, t) => (t < P.rel ? before(t - P.rel, P.W, P.u0) : after(P.S, t - P.rel));

// ---- Footwork about a fixed spot.
// Spots are [left, ahead, yaw] in the throw's frame.
function spots(S) {
  const span = S.span, back = -0.44 * span + (S.drive < 0 ? 0.08 : 0), front = back + span;
  const wide = 0.09 + 0.04 * (1 - clamp(S.coil, 0, 1));
  const th = S.through, end = 0.25 * S.drive;
  return {
    back: [-wide, back, -1.3], front: [wide, front, -0.4],
    // Where the back foot comes through to.
    over: th > 0.2 ? [-0.2, lerp(back + 0.25, front + 0.04, th), lerp(-0.6, 0.05, th)] : [-wide - 0.04, back + 0.06, -0.7],
    // And the front foot settles beside it.
    rest: [0.17, th > 0.2 ? Math.max(end + 0.02, lerp(front, front - 0.12, th)) : front - 0.1, 0.25],
    from0: [0.16, 0.2, -0.4], from1: [-0.14, -0.26, -1.0],
  };
}

// Lays out the steps. `u0` is the reference time they begin at; `start`
// the feet as they stand ([x, y, yaw, lift, heel, vx, vy] each) or null
// for a nominal stance about `was`. `pace`: reference seconds a second.
export function layFeet(S, aim, A, k, toe, u0, start, was, pace = 1, brisk = false) {
  const Q = spots(S), W = (p, o = A) => { const v = off(aim, p[0] * k, p[1] * k); return [o[0] + v[0], o[1] + v[1], aim + p[2]]; };
  const from = start || [[...W(Q.from0, was || A), 0, 0.1], [...W(Q.from1, was || A), 0, 0.1]];
  const back = W(Q.back), front = W(Q.front), th = S.through;
  // Late, the steps share what time is left.
  const land = brisk ? u0 + 0.27 : Math.max(PLANT, Math.min(-0.04, u0 + 0.2)), room = land - u0;
  const far = (a, b) => hyp(a[0] - b[0], a[1] - b[1]) / k;
  const steps = [[], []];
  const fb = far(from[1], back), ff = far(from[0], front);
  let l0 = u0 + room * 0.3;
  const up0 = from[0][3] > 0.02, up1 = from[1][3] > 0.02;
  const vel = (i) => (from[i][5] !== undefined && from[i][3] > 0.02 ? [from[i][5] / pace, from[i][6] / pace] : null);
  if (fb > 0.05 || Math.abs(wrap(from[1][2] - back[2])) > 0.3 || up1) {
    const dur = clamp(0.14 + fb * 0.22, 0.16, Math.max(0.16, room * 0.65));
    steps[1].push({ t0: u0, t1: u0 + dur, to: back, h: clamp(0.03 + fb * 0.12, 0.03, 0.1), v: vel(1) });
    l0 = Math.max(l0, u0 + dur * (room < 0.3 ? 0.55 : 0.8));
  } else {
    back[0] = from[1][0]; back[1] = from[1][1]; back[2] = from[1][2]; l0 = u0 + room * 0.15;
    steps[1].push({ t0: u0 - 0.01, t1: u0, to: back, h: 0, heel: from[1][4] });
  }
  // A front foot far off its spot sets out sooner.
  l0 = Math.min(l0, land - 0.18 - 0.2 * ff);
  if (up0 || ff > 0.5) l0 = u0;
  else if (brisk) l0 = Math.min(l0, u0 + 0.05);
  l0 = Math.max(l0, u0);
  steps[0].push({ t0: l0, t1: Math.max(land, l0 + 0.16), to: front, h: clamp(S.lift * (0.5 + ff), 0.04, 0.14), stride: true, v: vel(0) });

  // After the release.
  const over = W(Q.over), fo = far(back, over);
  const o0 = S.through > 0.2 ? 0.07 : 0.16, o1 = o0 + clamp(0.22 + fo * 0.18, 0.26, 0.4);
  steps[1].push({ t0: o0, t1: o1, to: over, h: S.through > 0.2 ? 0.06 + S.kick : 0.04, over: true });
  if (th < 0.2) {
    const rest = W(Q.rest);
    steps[0].push({ t0: o1 + 0.04, t1: o1 + 0.3, to: rest, h: 0.05 });
  }
  // Steps that would pass through the other foot bow round it.
  const bend = (st, a, o, sg) => {
    const px = st.to[0] - a[0], py = st.to[1] - a[1], pl = hyp(px, py);
    if (pl < 0.1 * k) return;
    const qx = px / pl, qy = py / pl, along = ((o[0] - a[0]) * qx + (o[1] - a[1]) * qy) / pl, aside = ((o[0] - a[0]) * -qy + (o[1] - a[1]) * qx) / k;
    if (along < 0 || along > 1 || Math.abs(aside) > 0.2) return;
    const l = off(aim, sg, 0), way = Math.abs(aside) > 0.05 ? -Math.sign(aside) : -qy * l[0] + qx * l[1] >= 0 ? 1 : -1;
    const b = (0.2 - Math.abs(aside)) * k * way;
    st.by = [-qy * b, qx * b];
  };
  bend(steps[0][0], from[0], back, 1);
  if (steps[1][0].heel === undefined) {
    bend(steps[1][0], from[1], from[0], -1);
    // Both feet moving at once pass each other where they meet.
    const mid = (a, b) => [lerp(a[0], b[0], 0.5), lerp(a[1], b[1], 0.5)];
    if (steps[0][0].t0 < steps[1][0].t1 - 0.05) {
      if (!steps[0][0].by) bend(steps[0][0], from[0], mid(from[1], back), 1);
      if (!steps[1][0].by) bend(steps[1][0], from[1], mid(from[0], front), -1);
    }
  }
  return { S, aim, A, k, toe, from, steps, land, end: o1 + (th < 0.2 ? 0.32 : 0.05) };
}

// Brings a step under way down within `left`, without a break in its pace.
export function hurry(st, u, left) {
  if (u <= st.t0 || u >= st.t1 || st.t1 - u <= left) return;
  const D = st.t1 - st.t0, x = (u - st.t0) / D, rem = 1 - x;
  // The rest of the step runs on a clock that gathers pace.
  const T = Math.max(left, (rem * D) / 1.8);
  st.D = D; st.q = { x, T, a: T / D / rem }; st.t1 = u + T;
}

// How a planted foot stands at u: [turn on the ball of the foot, heel].
function stance(G, i, n, u) {
  const S = G.S, th = S.through;
  if (i === 1 && n === 0) {
    // The back foot drives: heel up, knee and toe turning in.
    const go = smooth(G.land - 0.06, 0.1, u);
    return [go * (th > 0.2 ? 0.75 : 0.45), lerp(0.08, th > 0.2 ? 0.75 : 0.5, go)];
  }
  if (i === 0 && n === 0) return [0.3 * smooth(0.0, 0.35, u), 0.02 + 0.06 * smooth(0.3, 0.6, u)];
  return [0, 0.05];
}

function stand(G, i, n, p, u, o) {
  let [turn, heel] = n < 0 ? [0, G.from[i][4]] : stance(G, i, n, u);
  if (n === 0 && G.steps[i][0].heel !== undefined) heel = lerp(G.steps[i][0].heel, heel, smooth(G.steps[i][0].t1, G.steps[i][0].t1 + 0.1, u));
  const a = off(p[2], 0, G.toe * G.k), b = off(p[2] + turn, 0, G.toe * G.k);
  o.x = p[0] + a[0] - b[0]; o.y = p[1] + a[1] - b[1]; o.yaw = p[2] + turn; o.heel = heel; o.lift = n < 0 ? G.from[i][3] : 0;
  return o;
}
const A_ = {}, B_ = {};

// Puts foot i where the plan has it at u. Returns how far through a step
// it is, or -1 when planted.
export function footAt(G, i, u, o) {
  const L = G.steps[i];
  let n = -1, p = G.from[i];
  for (let j = 0; j < L.length; j++) {
    const st = L[j];
    if (u < st.t0) break;
    if (u < st.t1) {
      const a = stand(G, i, n, p, st.t0, A_), b = stand(G, i, j, st.to, st.t1, B_);
      let x = (u - st.t0) / (st.t1 - st.t0);
      if (st.q) { const q = st.q, y = clamp(1 - (st.t1 - u) / q.T, 0, 1); x = q.x + (1 - q.x) * (q.a * y + (1 - q.a) * y * y); }
      const e = ease(x), arc = Math.sin(Math.PI * x), soft = arc * arc;
      o.x = lerp(a.x, b.x, e); o.y = lerp(a.y, b.y, e);
      if (st.v) { const c = x * (1 - x) * (1 - x) * (st.D || st.t1 - st.t0); o.x += st.v[0] * c; o.y += st.v[1] * c; }
      if (st.by) { o.x += st.by[0] * soft; o.y += st.by[1] * soft; }
      if (st.over) { const v = off(G.aim, -0.08 * G.k * soft, 0); o.x += v[0]; o.y += v[1]; }
      o.yaw = a.yaw + wrap(b.yaw - a.yaw) * e;
      // The stride foot rises early and reaches; the back foot kicks up behind.
      const shape = st.stride || st.over ? Math.sin(Math.PI * Math.pow(x, 0.8)) ** 2 : soft;
      o.lift = a.lift * (1 - e) + st.h * shape;
      o.heel = lerp(a.heel, b.heel, e) + (st.stride ? 0.25 * Math.sin(Math.PI * Math.min(1, x * 1.6)) ** 2 : 0.15 * soft);
      o.tx = b.x; o.ty = b.y;
      return x;
    }
    n = j; p = st.to;
  }
  stand(G, i, n, p, u, o);
  return -1;
}
