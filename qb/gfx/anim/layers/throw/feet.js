// Footwork of a throw about a fixed spot. The front foot lifts before the
// hands part and lands a fifth of a second before release, or is already
// down. Afterwards the back foot drags, steps up or swings through.
import { clamp, lerp, smooth, wrap } from "../../locomotion/math.js";
import { PLANT } from "../passer/stroke.js";

const hyp = Math.hypot;
const off = (a, l, f) => { const c = Math.cos(a), s = Math.sin(a); return [f * c - l * s, f * s + l * c]; };
const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

export const PRESET = -0.4; // a preset front foot is down by now
export const EARLY = -0.68; // and sets out for it about now
// Where along the stride his spot lies, as a share from the back foot.
export const MID = 0.52;

// Spots are [left, ahead, yaw] in the throw's frame.
export function spots(S) {
  // More by what the back foot gives up before the release.
  const span = S.span * (S.preset ? 0.96 : 1) + (S.how === "hit" ? 0 : 0.08), back = -MID * span, front = back + span;
  const wide = S.how === "hit" ? 0.16 : 0.1 + 0.03 * (1 - clamp(S.coil, 0, 1)) + (S.sidearm ? 0.06 : 0);
  const end = (w) => back + w * span;
  let over, rest = null;
  if (S.foot === "through") over = [-0.2, front + lerp(0.14, 0.22, S.deep || 0), 0.1];
  else if (S.foot === "step") over = [-0.17, front - 0.1, -0.15];
  else if (S.foot === "drag") { over = [-wide - 0.04, back + 0.34, -0.55]; rest = [0.16, Math.min(front, end(0.72) + 0.22), 0.2]; }
  else over = [-wide - 0.03, back + 0.05, -0.8];
  const base = Math.min(S.base || 0.62, span - 0.2);
  return {
    span, back: [-wide, back, -1.3], front: [wide, front, -0.35], over, rest,
    // Where the back foot settles after a drag.
    last: [-0.16, (rest ? rest[1] : front) - 0.12, -0.2],
    from0: [0.13, back + base, -0.45], from1: [-0.13, back, -1.1],
  };
}

// Lays out the steps. `u0` is the reference time they begin at; `start`
// the feet as they stand ([x, y, yaw, lift, heel, vx, vy] each) or null
// for a nominal stance about `was`. `pace`: reference seconds a second.
export function layFeet(S, aim, A, k, toe, u0, start, was, pace = 1, brisk = false) {
  const Q = spots(S), W = (p, o = A) => { const v = off(aim, p[0] * k, p[1] * k); return [o[0] + v[0], o[1] + v[1], aim + p[2]]; };
  const from = start || [[...W(Q.from0, was || A), 0, 0.1], [...W(Q.from1, was || A), 0, 0.1]];
  const back = W(Q.back), front = W(Q.front), kind = S.foot || "step";
  const far = (a, b) => hyp(a[0] - b[0], a[1] - b[1]) / k;
  const steps = [[], []];
  const fb = far(from[1], back), ff = far(from[0], front);
  const up0 = from[0][3] > 0.02, up1 = from[1][3] > 0.02;
  const vel = (i) => (from[i][5] !== undefined && from[i][3] > 0.02 ? [from[i][5] / pace, from[i][6] / pace] : null);
  // Preset when there is time to have the front foot down early.
  const preset = !brisk && !!S.preset && (u0 < PRESET - 0.16 || (ff < 0.12 && !up0));
  // Late, the steps share what time is left.
  const due = S.plant ?? PLANT;
  const land = brisk ? u0 + 0.27 : preset ? Math.max(PRESET, u0 + 0.22) : Math.max(due + 0.04, Math.min(-0.04, u0 + 0.2)), room = land - u0;

  let l0 = preset ? u0 : land - clamp(0.22 + 0.12 * (ff - 0.4), 0.2, 0.3);
  const backStill = fb <= 0.08 && Math.abs(wrap(from[1][2] - back[2])) <= 0.35 && !up1;
  if (!backStill) {
    const dur = clamp(0.14 + fb * 0.2, 0.16, Math.max(0.16, Math.min(0.3, room * 0.75)));
    steps[1].push({ t0: u0, t1: u0 + dur, to: back, h: clamp(0.03 + fb * 0.12, 0.03, 0.1), v: vel(1) });
    if (!preset) l0 = Math.max(l0, Math.min(u0 + dur * 0.6, land - 0.2));
    else l0 = u0 + dur * 0.3;
  } else {
    back[0] = from[1][0]; back[1] = from[1][1]; back[2] = from[1][2];
    steps[1].push({ t0: u0 - 0.01, t1: u0, to: back, h: 0, heel: from[1][4] });
  }
  if (up0 || ff > 0.6) l0 = u0;
  else if (brisk) l0 = Math.min(l0, u0 + 0.05);
  l0 = Math.max(l0, u0);
  let down = Math.max(land, l0 + 0.16);
  if (preset && ff < 0.1 && !up0) {
    front[0] = from[0][0]; front[1] = from[0][1]; front[2] = from[0][2];
    steps[0].push({ t0: u0 - 0.01, t1: u0, to: front, h: 0, heel: from[0][4] });
    down = u0;
  } else steps[0].push({ t0: l0, t1: down, to: front, h: clamp(S.lift * (0.6 + ff), 0.06, 0.14), stride: true, v: vel(0) });

  // After the release.
  const over = W(Q.over), fo = far(back, over);
  let end;
  if (kind === "through") {
    const o0 = 0.0, o1 = 0.42;
    steps[1].push({ t0: o0, t1: o1, to: over, h: S.kick, over: true, kick: true });
    end = o1 + 0.05;
  } else if (kind === "step") {
    const o0 = 0.02, o1 = o0 + clamp(0.26 + fo * 0.14, 0.34, 0.42);
    steps[1].push({ t0: o0, t1: o1, to: over, h: S.kick, over: true });
    end = o1 + 0.05;
  } else if (kind === "drag") {
    steps[1].push({ t0: -0.03, t1: 0.34, to: over, h: 0.012, drag: true });
    const rest = W(Q.rest);
    steps[0].push({ t0: 0.5, t1: 0.74, to: rest, h: 0.06 });
    steps[1].push({ t0: 0.6, t1: 0.86, to: W(Q.last), h: 0.07, over: true });
    end = 0.88;
  } else {
    steps[1].push({ t0: 0.16, t1: 0.44, to: over, h: 0.03 });
    end = 0.48;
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
  if (steps[0][0].heel === undefined) bend(steps[0][0], from[0], back, 1);
  if (!backStill) {
    bend(steps[1][0], from[1], from[0], -1);
    // Both feet moving at once pass each other where they meet.
    const mid = (a, b) => [lerp(a[0], b[0], 0.5), lerp(a[1], b[1], 0.5)];
    if (steps[0][0].heel === undefined && steps[0][0].t0 < steps[1][0].t1 - 0.05) {
      if (!steps[0][0].by) bend(steps[0][0], from[0], mid(from[1], back), 1);
      if (!steps[1][0].by) bend(steps[1][0], from[1], mid(from[0], front), -1);
    }
  }
  // The line his weight travels along.
  const line = [W([0, Q.back[1]]), W([0, Q.front[1]])];
  return { S, aim, A, k, toe, from, steps, land: down, end, kind, preset, line, due: preset ? Math.max(down, -0.24) : down };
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
  const kind = G.kind;
  if (i === 1 && n === 0) {
    // The back foot drives: heel up, knee and toe turning in.
    const go = smooth(Math.min(G.due, -0.1) - 0.02, 0.04, u);
    if (kind === "stay") return [go * 0.3, lerp(0.08, 0.4, go)];
    return [go * (kind === "drag" ? 0.5 : 0.6), lerp(0.08, 1.0, go)];
  }
  if (i === 1 && n === 1 && kind === "drag") return [0.15 * smooth(0.3, 0.6, u), lerp(0.85, 0.6, smooth(0.3, 0.6, u))];
  if (i === 0 && n === 0) return [0.3 * smooth(0.0, 0.35, u), 0.02 + 0.05 * smooth(0.3, 0.6, u)];
  return [0, 0.05];
}

function stand(G, i, n, p, u, o) {
  let [turn, heel] = n < 0 ? [0, G.from[i][4]] : stance(G, i, n, u);
  if (n === 0 && G.steps[i][0].heel !== undefined) heel = lerp(G.steps[i][0].heel, heel, smooth(G.steps[i][0].t1, G.steps[i][0].t1 + 0.1, u));
  const a = off(p[2], 0, G.toe * G.k), b = off(p[2] + turn, 0, G.toe * G.k);
  o.x = p[0] + a[0] - b[0]; o.y = p[1] + a[1] - b[1];
  if (i === 1 && n === 0 && G.kind !== "stay") {
    // The toe slides after him as his weight goes forward.
    const d = off(G.aim, 0.1 * G.k, 0.12 * G.k), q = smooth(-0.14, 0.04, u);
    o.x += d[0] * q; o.y += d[1] * q;
  } o.yaw = p[2] + turn; o.heel = heel; o.lift = n < 0 ? G.from[i][3] : 0;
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
      // A dragged foot leaves at once and slows; a swung one carries on.
      const e = st.drag ? ease(Math.pow(x, 0.75)) : st.kick ? ease(Math.pow(x, 1.15)) : st.over ? ease(Math.pow(x, 0.8)) : ease(x), arc = Math.sin(Math.PI * x), soft = arc * arc;
      o.x = lerp(a.x, b.x, e); o.y = lerp(a.y, b.y, e);
      if (st.v) { const c = x * (1 - x) * (1 - x) * (st.D || st.t1 - st.t0); o.x += st.v[0] * c; o.y += st.v[1] * c; }
      if (st.by) { o.x += st.by[0] * soft; o.y += st.by[1] * soft; }
      if (st.over) { const v = off(G.aim, -(st.kick ? 0.12 : 0.08) * G.k * soft, 0); o.x += v[0]; o.y += v[1]; }
      o.yaw = a.yaw + wrap(b.yaw - a.yaw) * e;
      // The stride foot rises early and reaches; the back foot kicks up behind.
      let shape;
      if (st.kick) { const s = Math.sin(Math.PI * Math.pow(x, 0.75)); shape = 0.5 * s * s + 0.5 * s * (1 - 0.3 * (1 - s)); }
      else shape = st.stride || st.over ? Math.sin(Math.PI * Math.pow(x, 0.8)) ** 2 : soft;
      o.lift = a.lift * (1 - e) + st.h * shape;
      o.heel = st.drag ? lerp(a.heel, b.heel, x) : lerp(a.heel, b.heel, e) + (st.stride ? 0.25 * Math.sin(Math.PI * Math.min(1, x * 1.6)) ** 2 : st.kick ? 0.35 * soft : 0.2 * soft);
      o.tx = b.x; o.ty = b.y;
      return x;
    }
    n = j; p = st.to;
  }
  stand(G, i, n, p, u, o);
  return -1;
}
