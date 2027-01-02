// The man in motion goes round the teammates standing in his way.
//
// His motion is run ahead of time as called. Where that would take him
// through someone, a smooth offset carries him behind or in front of that
// man and back onto his way. The called motion still decides everything
// else: when he reaches each point, which way he faces, when he is set,
// where he ends up and what the defense follows. So the offset is back to nothing before he
// stops, and on jet motion before the ball may be snapped.

import { clamp } from "./geom.js";
import { hypot } from "./math.js";
import { steer, speedOf } from "./players.js";
import { gapOf } from "./solid-read.js";

export const CLEAR = {
  on: true,
  room: 0.12, // yards of daylight beyond touching that he aims for
  see: 0.02, // nearer than touching plus this, he goes round
  most: 1.6, // furthest he leaves his way
  ramp: 0.55, // seconds to get out and as long to come back
  hold: 0.08, // seconds held out either side of the nearest point
  front: 1.5, // what going in front of a man costs over going behind
  line: 0.55, // yards behind the line of scrimmage he stays
  jet: 3.2, // yards from the ball by which a jet man is back on his way
};

const H = 1 / 60;
const smooth = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

// The motion as called, a sample a step: [x, y, ...]. Mirrors updateMotion.
function forecast(p, m) {
  const g = { x: p.x, y: p.y, vx: p.vx, vy: p.vy, attrs: p.attrs, fatigue: p.fatigue, held: p.held, down: 0, faceTarget: null, facing: p.facing };
  const out = [g.x, g.y];
  const path = m.path;
  let idx = 0;
  for (let n = 0; n < 600; n++) {
    const wp = path[idx];
    const last = idx === path.length - 1;
    const stopHere = last || (m.type === "return" && idx === 0);
    const dist = hypot(wp.x - g.x, wp.y - g.y);
    let stopDist = dist;
    if (!stopHere) for (let i = idx; i < path.length - 1; i++) stopDist += hypot(path[i + 1].x - path[i].x, path[i + 1].y - path[i].y);
    const brakeScale = m.type === "shift" ? 0.42 : 0.72;
    const planDecel = g.attrs.decel * brakeScale;
    const vNow = speedOf(g);
    const brakeDist = (vNow * vNow) / (2 * planDecel) + 0.25;
    const maxFrac = m.type === "across" ? 0.85 : 1;
    let speedFrac = maxFrac;
    if (!stopHere && stopDist < brakeDist + 0.4) speedFrac = clamp(Math.sqrt(2 * planDecel * Math.max(0, stopDist - 0.05)) / Math.max(g.attrs.speed, 1e-6), 0, maxFrac);
    steer(g, wp.x, wp.y, H, { speedFrac, arrive: stopHere, brakeScale });
    if (!last) {
      let advance = dist < (m.type === "orbit" ? 1.35 : m.type === "shift" ? 0.35 : 0.8);
      if (!advance && dist < 2.4 && !(m.type === "return" && idx === 0)) {
        const prev = idx > 0 ? path[idx - 1] : m.from;
        const next = path[idx + 1];
        const inX = wp.x - prev.x;
        const inY = wp.y - prev.y;
        const inL = hypot(inX, inY);
        const outL = hypot(next.x - wp.x, next.y - wp.y);
        if (inL > 1e-4 && outL > 1e-4 && inX * (next.x - wp.x) + inY * (next.y - wp.y) > -0.2 * inL * outL && (g.x - wp.x) * inX + (g.y - wp.y) * inY >= 0) advance = true;
      }
      if (advance) idx += 1;
    }
    if (last && dist < 0.3 && speedOf(g) < 0.6) break;
    g.x += g.vx * H;
    g.y += g.vy * H;
    out.push(g.x, g.y);
  }
  return out;
}

// As motion starts. Leaves `m.clear` when he has to go round someone.
export function planClear(state, p, m) {
  if (!CLEAR.on || p.attrs.body === 2 || p.faceTarget) return;
  const K = CLEAR;
  // Nobody near the way as drawn: nothing to look at.
  const others = [];
  for (const o of state.offense) {
    if (o === p) continue;
    let a = m.from;
    for (const b of m.path) {
      if (segGap(o, a, b) < 2.2) {
        others.push(o);
        break;
      }
      a = b;
    }
  }
  if (!others.length) return;
  const T = forecast(p, m);
  const n = T.length / 2 - 1;
  if (n < 20) return;
  // The last sample he may be off his way at.
  let end = n - 6;
  if (m.type === "jet") {
    for (let i = 0; i <= n; i++) {
      if (Math.abs(T[i * 2] - state.ballX) < K.jet || (T[i * 2] - state.ballX) * m.dir > 0) {
        end = i;
        break;
      }
    }
  }
  if (end < 12) return;
  const men = others.map((o) => {
    const body = gapOf(p, o);
    const d0 = hypot(o.x - T[0], o.y - T[1]);
    return { x: o.x, y: o.y, see: Math.min(body + K.see, d0 - 0.08), want: Math.min(body + K.room, Math.max(d0, body)) };
  });
  const O = new Array((n + 1) * 2).fill(0);
  let any = false;
  const done = [];
  for (let round = 0; round < 5; round++) {
    // The worst place left.
    let worst = null;
    for (const o of men) {
      for (let i = 1; i < end; i++) {
        const d = hypot(T[i * 2] + O[i * 2] - o.x, T[i * 2 + 1] + O[i * 2 + 1] - o.y);
        const short = o.see - d;
        if (short > 0 && (!worst || short > worst.short) && !done.some((q) => q.o === o && Math.abs(q.i - i) < 40)) worst = { o, i, short };
      }
    }
    if (!worst) break;
    done.push(worst);
    const best = wayRound(state, T, O, end, men, worst.o, worst.i);
    if (!best) continue;
    any = true;
    for (let i = best.i0; i <= best.i1; i++) {
      const w = weight(best, i);
      O[i * 2] += best.x * w;
      O[i * 2 + 1] += best.y * w;
    }
  }
  if (!any) return;
  m.clear = { n: 0, x: p.x, y: p.y, vx: p.vx, vy: p.vy, off: O.slice(0, (end + 1) * 2).map((v) => Math.round(v * 1000) / 1000) };
  m.clear.off[end * 2] = m.clear.off[end * 2 + 1] = 0;
}

function segGap(o, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = dx * dx + dy * dy;
  const u = l > 1e-9 ? clamp(((o.x - a.x) * dx + (o.y - a.y) * dy) / l, 0, 1) : 0;
  return hypot(a.x + dx * u - o.x, a.y + dy * u - o.y);
}

const weight = (B, i) => (i < B.a ? smooth((i - B.i0) / (B.a - B.i0)) : i > B.b ? smooth((B.i1 - i) / (B.i1 - B.b)) : 1);

function wayRound(state, T, O, end, men, o, i) {
  const K = CLEAR;
  const j0 = Math.max(0, i - 6);
  const j1 = Math.min(T.length / 2 - 1, i + 6);
  let hx = T[j1 * 2] - T[j0 * 2];
  let hy = T[j1 * 2 + 1] - T[j0 * 2 + 1];
  const hl = hypot(hx, hy) || 1;
  hx /= hl;
  hy /= hl;
  const hold = Math.round(K.hold / H);
  const ramp = Math.round(K.ramp / H);
  const B = { i0: Math.max(0, i - hold - ramp), a: Math.max(4, i - hold), b: Math.min(end - 4, i + hold), i1: Math.min(end, i + hold + ramp) };
  if (B.b < B.a) B.b = B.a;
  if (B.i1 <= B.b) return null;
  const cost = (x, y) => {
    let c = 0;
    for (let k = B.i0; k <= B.i1; k += 2) {
      const w = weight(B, k);
      const px = T[k * 2] + O[k * 2] + x * w;
      const py = T[k * 2 + 1] + O[k * 2 + 1] + y * w;
      if (y > 0 && py > state.los - K.line) c += (py - (state.los - K.line)) * 4;
      for (const q of men) {
        const s = q.want - hypot(px - q.x, py - q.y);
        if (s > 0) c += s + s * s * 6;
      }
    }
    return c;
  };
  let best = null;
  let low = cost(0, 0);
  const dirs = [[0, -1, 0], [0, 1, K.front], [-hy, hx, 0.3], [hy, -hx, 0.3]];
  for (const [ux, uy, extra] of dirs) {
    for (let d = 0.2; d <= K.most + 1e-6; d += 0.15) {
      const hit = cost(ux * d, uy * d);
      const c = hit + d * 1.5 + extra + (uy > 0.3 && extra < K.front ? K.front * 0.5 : 0);
      if (c < low) {
        low = c;
        best = { ...B, x: ux * d, y: uy * d };
      }
      if (hit === 0) break;
    }
  }
  return best;
}

// Before the motion's step: back on the way as called.
export function liftClear(p, m) {
  const C = m.clear;
  p.x = C.x;
  p.y = C.y;
  p.vx = C.vx;
  p.vy = C.vy;
}

// After he has moved this step: out onto the way round.
export function layClear(p, m, dt) {
  const C = m.clear;
  C.x = p.x;
  C.y = p.y;
  C.vx = p.vx;
  C.vy = p.vy;
  const O = C.off;
  const i = C.n * 2;
  if (i + 3 >= O.length) {
    m.clear = null;
    return;
  }
  C.n++;
  p.x += O[i + 2];
  p.y += O[i + 3];
  p.vx += (O[i + 2] - O[i]) / dt;
  p.vy += (O[i + 3] - O[i + 1]) / dt;
}
