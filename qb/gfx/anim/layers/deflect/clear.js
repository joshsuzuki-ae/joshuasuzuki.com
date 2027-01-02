// Keeps the drawn ball out of bodies it does not strike. A loose ball
// that would go through someone leaves a little to one side of where it
// was sent, or a little higher. A ball in flight that the simulation let
// past a man but that is drawn through him goes round or over him.
import { createShape, shapeOf, gapTo } from "./shape.js";

const LOOK = 0.8; // seconds of a loose run looked over
const STEP = 0.025;
const TURNS = [0.2, -0.2, 0.4, -0.4, 0.65, -0.65, 0.9, -0.9, 1.25, -1.25, 1.7, -1.7, 2.3, -2.3];
const LIFTS = [0.35, 0.7];

const smooth = (t) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
const posed = (m) => !!m && !!m.fk && !!m.sk && !!m.frame;

// How far a man slowing after the whistle has gone in `u` seconds, in
// seconds of his pace `v` (as incompletion-tail.js eases him).
function coast(u, v) {
  if (v < 0.5) return u;
  const a = Math.min(u, 0.22), b = Math.min(u - a, Math.max(0, (v - 0.66) / 7.2));
  return (v * a - 1.5 * a * a + (v - 0.66) * b - 3.6 * b * b) / v;
}

function bodies(c, x, y, far, skip) {
  const L = [], men = c.d.men || [];
  for (let i = 0; i < men.length; i++) {
    const m = men[i];
    if (!posed(m) || m.id === c.eyesId || (skip && skip(m))) continue;
    if (Math.abs(m.frame.x - x) > far || Math.abs(m.frame.y - y) > far) continue;
    const I = m.intent, v = I && Number.isFinite(I.vx + I.vy) ? [I.vx, I.vy] : c.velOf(m.id);
    L.push({ id: m.id, S: shapeOf(m, createShape()), x: m.frame.x, y: m.frame.y, vx: v[0], vy: v[1], v: Math.hypot(v[0], v[1]) });
  }
  return L;
}

// ------------------------------------------------------------ loose
// `at(u, o)` fills o with where the run has the ball `u` seconds in;
// `from` is where it starts. Returns null when the way is clear, or
// { c, s, lift, lands } to lay over the run with swerve().
export function swerveFor(c, at, from, lands, r, u0 = 0) {
  const sc = c.scale || 1, end = Math.min(LOOK, Math.max(0.3, lands));
  const L = bodies(c, from[0], from[1], 9 * sc);
  if (!L.length) return null;
  const n = Math.ceil(end / STEP), P = new Float64Array(n * 3), o = [0, 0, 0];
  for (let i = 0; i < n; i++) { at((i + 1) * STEP, o); P[i * 3] = o[0] - from[0]; P[i * 3 + 1] = o[1] - from[1]; P[i * 3 + 2] = o[2]; }
  const q = [0, 0, 0];
  // A ball that starts inside someone may leave him.
  for (const B of L) { q[0] = from[0] - B.vx * u0; q[1] = from[1] - B.vy * u0; q[2] = from[2]; B.g0 = Math.min(r, gapTo(B.S, q)); }
  const deep = (W, most, r) => {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const u = (i + 1) * STEP;
      const x = from[0] + P[i * 3] * W.c - P[i * 3 + 1] * W.s, y = from[1] + P[i * 3] * W.s + P[i * 3 + 1] * W.c;
      q[2] = P[i * 3 + 2] + liftAt(W, u);
      for (let j = 0; j < L.length; j++) {
        const B = L[j], g = coast(u, B.v) - coast(u0, B.v);
        q[0] = x - B.vx * g; q[1] = y - B.vy * g;
        if (Math.abs(q[0] - B.x) > 1.3 * sc || Math.abs(q[1] - B.y) > 1.3 * sc) continue;
        const need = B.g0 + (r - B.g0) * smooth(u / 0.12), gap = gapTo(B.S, q);
        if (gap < need) sum += need - gap;
      }
      if (sum > most) return sum;
    }
    return sum;
  };
  const make = (a, lift) => ({ c: Math.cos(a), s: Math.sin(a), a, lift: lift * sc, lands });
  let best = null;
  if (deep(make(0, 0), Infinity, r) < 0.02 * sc) return null;
  // Another way is given a little more room, since men do not coast
  // quite as foreseen.
  const room = r + 0.08 * sc;
  let least = deep(make(0, 0), Infinity, room);
  const tries = [];
  for (const a of TURNS) tries.push([Math.abs(a), a, 0]);
  for (const l of LIFTS) { tries.push([l * 1.1, 0, l]); for (const a of [0.4, -0.4, 0.9, -0.9]) tries.push([l * 1.1 + Math.abs(a), a, l]); }
  tries.sort((x, y) => x[0] - y[0]);
  for (const [, a, l] of tries) {
    const W = make(a, l), d = deep(W, least, room);
    if (d < least) { least = d; best = W; }
    if (d < 0.01 * sc) break;
  }
  return best;
}

const liftAt = (W, u) => (W.lift && u > 0 && u < W.lands ? W.lift * Math.sin((Math.PI * u) / W.lands) * (1.6 - 0.6 * (u / W.lands)) : 0);

// Lays swerve W over `p`, where the run has the ball `u` seconds in.
export function swerve(W, from, p, u) {
  const x = p[0] - from[0], y = p[1] - from[1];
  p[0] = from[0] + x * W.c - y * W.s; p[1] = from[1] + x * W.s + y * W.c; p[2] += liftAt(W, u);
  return p;
}
export function swerveVel(W, v, u) {
  const x = v[0], y = v[1];
  v[0] = x * W.c - y * W.s; v[1] = x * W.s + y * W.c;
  if (W.lift) v[2] += (liftAt(W, u + 0.01) - liftAt(W, u)) * 100;
  return v;
}

// ------------------------------------------------------------ in flight
const AHEAD = 0.4; // seconds ahead a body in the way is seen
const ROUND = 0.24; // seconds either side of him the ball is off its line
const BEND = 22; // yards it may leave its line by, per second squared it has to do it in

export const createRound = () => ({ list: [] });

// The offset the detours lay on the path at `tt`.
export function roundAt(R, tt, p) {
  for (let i = 0; i < R.list.length; i++) {
    const W = R.list[i], x = tt - W.t, half = x < 0 ? W.pre : W.post;
    if (x <= -half || x >= half) continue;
    const k = 0.5 + 0.5 * Math.cos((Math.PI * x) / half);
    p[0] += W.off[0] * k; p[1] += W.off[1] * k; p[2] += W.off[2] * k;
  }
  return p;
}

// Looks down `path(tt)` from `tt` to `stop` for a body in the way and
// plans a way round it. `skip(m)` leaves a man out.
export function lookRound(R, c, path, tt, stop, r, skip) {
  const sc = c.scale || 1, men = c.d.men;
  if (!men || stop - tt < 0.03) return;
  const until = Math.min(stop, tt + AHEAD);
  const a = path(tt), b = path(until), dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
  if (len < 0.2) return;
  const ux = dx / len, uy = dy / len, pace = len / (until - tt);
  for (let i = 0; i < men.length; i++) {
    const m = men[i];
    if (!posed(m) || m.id === c.eyesId) continue;
    const rx = m.frame.x - a[0], ry = m.frame.y - a[1], al = rx * ux + ry * uy;
    if (al < -0.5 * sc || al > len + 2.5 * sc) continue;
    if (Math.abs(ry * ux - rx * uy) > 3 * sc) continue;
    const I = m.intent, v = I && Number.isFinite(I.vx + I.vy) ? [I.vx, I.vy] : c.velOf(m.id);
    const va = v[0] * ux + v[1] * uy, left = al / Math.max(4, pace - va);
    if (left < 0.01 || tt + left > until) continue;
    if (Math.abs((ry + v[1] * left) * ux - (rx + v[0] * left) * uy) > 1.1 * sc) continue;
    if (skip(m)) continue;
    let W = null;
    for (const w of R.list) if (w.id === m.id) W = w;
    if (W && W.t - tt < 0.04) continue;
    const S = shapeOf(m, TMP), t = tt + left;
    // Deepest it goes in on the way past.
    let low = Infinity, when = t;
    const span = Math.min(0.06, (0.7 * sc) / pace);
    for (let j = -4; j <= 4; j++) {
      const u = t + (span * j) / 4;
      if (u < tt || u > stop) continue;
      const p = path(u);
      Q[0] = p[0] - v[0] * (u - tt); Q[1] = p[1] - v[1] * (u - tt); Q[2] = p[2];
      const g = gapTo(S, Q);
      if (g < low) { low = g; when = u; }
    }
    if (!W && low > r * 0.25) continue;
    if (!W) {
      // Too near the end, or seen too late, to go round cleanly.
      if (stop - when < 0.08 || when - tt < 0.06) continue;
      W = { id: m.id, t: when, pre: Math.min(ROUND, when - tt), post: Math.min(ROUND, stop - when), off: [0, 0, 0], way: null };
      R.list.push(W);
    }
    const p = path(W.t), g0 = W.t - tt;
    const base = [p[0] - v[0] * g0, p[1] - v[1] * g0, p[2]];
    const need = (d) => {
      for (let k = 0; k <= 12; k++) {
        const s = (k * 0.06) * sc;
        let ok = true;
        for (let j = -2; j <= 2 && ok; j++) {
          const u = W.t + (span * j) / 2, q = path(Math.min(stop, Math.max(tt, u))), e = Math.min(stop, Math.max(tt, u)) - tt;
          Q[0] = q[0] - v[0] * e + d[0] * s; Q[1] = q[1] - v[1] * e + d[1] * s; Q[2] = q[2] + d[2] * s;
          if (gapTo(S, Q) < r) ok = false;
        }
        if (ok) return s;
      }
      return Infinity;
    };
    if (!W.way) {
      const side = (base[1] - S.hi[1]) * ux - (base[0] - S.hi[0]) * uy >= 0 ? 1 : -1;
      const across = [-uy * side, ux * side, 0], up = [0, 0, 1];
      const n1 = need(across), n2 = need(up);
      W.way = n2 <= n1 + 0.08 * sc ? up : across;
    }
    let s = need(W.way);
    if (s === Infinity) s = 0.5 * sc;
    const half = Math.min(W.pre, W.post);
    s = Math.min(s, BEND * half * half * sc);
    const want = [W.way[0] * s, W.way[1] * s, W.way[2] * s];
    const k = W.set ? 1 - Math.exp(-c.dt * 10) : 1;
    for (let j = 0; j < 3; j++) W.off[j] += (want[j] - W.off[j]) * k;
    W.set = true;
  }
}
const TMP = createShape(), Q = [0, 0, 0];
