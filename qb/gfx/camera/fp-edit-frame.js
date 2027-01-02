// How the operator of First Person's broadcast replay holds a thrown ball:
// the ball stays in the picture from the throw to the catch, the man it
// goes to is taken in as soon as both fit, and the lens only ever closes,
// slowly, on the way into the catch.
import { BODY, clamp, lerp, smooth, tanHalf, blur, orient } from "./geom.js";

const TAU = Math.PI * 2;
const unw = (a) => a - TAU * Math.round(a / TAU);

// The ball as it is drawn: it leaves the hand a tenth of a second after
// the tape lets it go and makes that up by the catch.
export function drawnAt(A, t) {
  const T = Math.max(0.1, A.keyT - A.airT), lag = Math.min(0.1, T * 0.25), el = t - A.airT;
  if (el >= T) return t;
  return A.airT + (Math.max(0, el - lag) / (T - lag)) * T;
}
// The ball in flight at t, held at its first and last moments outside it.
export const aloft = (tape, A, t) => tape.B(clamp(t, A.airT, Math.max(A.airT, A.keyT - 1 / 60)));

// Running maximum over a window of r samples each side.
function widen(a, r) {
  const n = a.length, out = new Float64Array(n), R = Math.round(r);
  for (let i = 0; i < n; i++) { let m = a[i]; for (let j = Math.max(0, i - R); j <= Math.min(n - 1, i + R); j++) if (a[j] > m) m = a[j]; out[i] = m; }
  return out;
}
// Smoothing that holds the ends where they are.
function ease(a, sigma) {
  const n = a.length, out = new Float64Array(n);
  if (sigma < 0.3 || n < 2) { out.set(a); return out; }
  const R = Math.ceil(sigma * 2.5), w = new Float64Array(2 * R + 1);
  let sum = 0;
  for (let i = -R; i <= R; i++) sum += (w[i + R] = Math.exp((-i * i) / (2 * sigma * sigma)));
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = -R; j <= R; j++) { const k = i + j; s += w[j + R] * a[k < 0 ? 0 : k >= n ? n - 1 : k]; }
    out[i] = s / sum;
  }
  return out;
}

// A lens that changes no faster than `rate` (log per second) either way
// and is never tighter than `L` asks.
export function steadyLens(L, du, rate, range = Infinity) {
  const n = L.length, out = Float64Array.from(L), d = rate * du;
  for (let i = 1; i < n; i++) if (out[i] < out[i - 1] - d) out[i] = out[i - 1] - d;
  for (let i = n - 2; i >= 0; i--) if (out[i] < out[i + 1] - d) out[i] = out[i + 1] - d;
  if (range < Infinity) {
    let most = -Infinity;
    for (let i = 0; i < n; i++) if (out[i] > most) most = out[i];
    for (let i = 0; i < n; i++) if (out[i] < most - range) out[i] = most - range;
  }
  return out;
}

// Angles of a set of points seen from e: yaw about `ref`, pitch down.
function box(e, pts, ref, out) {
  let l = Infinity, r = -Infinity, t = Infinity, b = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], dx = p[0] - e[0], dy = p[1] - e[1];
    const y = unw(Math.atan2(dy, dx) - ref), q = Math.atan2(e[2] - p[2], Math.hypot(dx, dy));
    if (y < l) l = y; if (y > r) r = y;
    if (q < t) t = q; if (q > b) b = q;
  }
  out.l = l; out.r = r; out.t = t; out.b = b;
  return out;
}
const half = (span, k) => Math.tan(Math.min(1.3, Math.max(0, span) / 2)) / k;
const cosAt = (p) => Math.max(0.45, Math.cos(p));
const within = (c, a0, a1, h) => { const lo = a1 - h, hi = a0 + h; return lo > hi ? (a0 + a1) / 2 : clamp(c, lo, hi); };

// How large a man looks, as a share of the picture's height, in the
// tightest frame from e that holds him and the ball.
export function roomFor(e, p, b, aspect) {
  const ref = Math.atan2(p[1] - e[1], p[0] - e[0]);
  const q = box(e, [[p[0], p[1], 0.1], [p[0], p[1], 2], b], ref, {});
  const tv = Math.max(half((q.r - q.l) * cosAt((q.t + q.b) / 2), aspect), half(q.b - q.t, 1)) / 0.85;
  const d = Math.hypot(p[0] - e[0], p[1] - e[1]);
  return (cosAt(Math.atan2(e[2] - 1, d)) / (Math.hypot(d, e[2] - 1) * Math.max(1e-3, tv)));
}

// Frames a shot that carries the ball.
//   F     samples { t, e:[x,y,z], man:[[x,y,z]..], aim:[x,y,z], ball:[[x,y,z]..]|null, nom }
//         `nom` is the half-height (tangent) the shot would like; `ball`
//         is null once the ball is down. `under` is a soft point below it.
//   view  { w, h, mw, mh }: usable half extents per unit of half-height,
//         for framing and (mw, mh) as the hard limit.
//   o     { du, key, must, stretch, push, range, rate, sigma, lean, room, widest, ... }
// Returns { Y, P, W, D, from } with W the log half-height and `from` the
// tape second from which the man is held.
export function operate(F, view, o) {
  const n = F.length, du = o.du;
  const ref = new Float64Array(n), M = new Array(n), Bl = new Array(n), U = new Array(n), AP = new Float64Array(n), CS = new Float64Array(n);
  let ki = n - 1;
  for (let i = 0; i < n; i++) if (F[i].t >= o.key - 1e-6) { ki = i; break; }
  const needM = new Float64Array(n), needB = new Float64Array(n), like = new Float64Array(n);
  // The ball keeps further inside the edges than the man does.
  const edge = o.edge ?? 0.86;
  const need = (l, r, t, b, c) => Math.max(half((r - l) * c, view.w), half(b - t, view.h));
  for (let i = 0; i < n; i++) {
    const f = F[i], e = f.e, a = f.aim;
    const y0 = Math.atan2(a[1] - e[1], a[0] - e[0]);
    ref[i] = i ? ref[i - 1] + unw(y0 - ref[i - 1]) : y0;
    AP[i] = Math.atan2(e[2] - a[2], Math.hypot(a[0] - e[0], a[1] - e[1]));
    const m = (M[i] = box(e, f.man, ref[i], {}));
    const b = (Bl[i] = f.ball ? box(e, f.ball, ref[i], {}) : null);
    U[i] = f.under ? box(e, [f.under], ref[i], {}) : null;
    like[i] = Math.log(Math.max(1e-3, f.nom));
    needM[i] = Math.log(Math.max(1e-3, need(m.l, m.r, m.t, m.b, cosAt(AP[i]))));
    if (b) {
      const l = Math.min(m.l, b.l), r = Math.max(m.r, b.r), t = Math.min(m.t, b.t), bt = Math.max(m.b, b.b);
      CS[i] = cosAt((t + bt) / 2);
      // Less room is asked of it as it comes into the hands.
      const k = lerp(1 / edge, 1, smooth(1 - (o.key - f.t) / 0.5));
      needB[i] = Math.log(Math.max(1e-3, need(l, r, t, bt, CS[i]) * (1 + (k - 1) * 0.6)));
    } else { CS[i] = cosAt(AP[i]); needB[i] = needM[i]; }
  }

  // The lens at the catch, then how early both can be held from there.
  const floor = Math.log(tanHalf(4)), top = Math.log(o.widest || tanHalf(70));
  let mi = ki;
  for (let i = 0; i <= ki; i++) if (F[i].t >= o.must - 1e-6) { mi = i; break; }
  // The lens may close slowly on the way in, by `push` at most.
  const push = o.push || 0, rate = o.rate, tKey = F[ki].t;
  const lead = (i) => Math.min(push, rate * Math.max(0, tKey - F[i].t));
  let atKey = Math.max(like[ki], needM[ki]);
  for (let i = mi; i <= ki; i++) atKey = Math.max(atKey, needB[i] - (o.close ? lead(i) : 0));
  // Opening a little wider takes the man in sooner. Take the width that
  // buys the most time with him for the least size.
  const reach = (w) => { let i = mi; while (i > 0 && Bl[i - 1] && needB[i - 1] <= w + lead(i - 1) + 1e-6) i--; return i; };
  let best = atKey, worth = -Infinity;
  const first = Bl.findIndex(Boolean);
  if (first >= 0 && first < mi) {
    const span = Math.max(1, ki - first);
    for (let s = 0; s <= 8; s++) {
      const w = atKey + (o.stretch * s) / 8, i = Math.max(first, reach(w));
      const v = ((mi - i) / span) * (o.gain ?? 1) - (w - atKey) * 1.6 + (i === first ? (o.whole ?? 0.25) : 0);
      if (v > worth + 1e-9) { worth = v; best = w; }
    }
  }
  let from = Math.min(mi, reach(best));
  if (first < 0) from = 0;
  else if (from <= first) from = 0;
  else if (o.keep) {
    // A man who would hover at the edge is better held throughout.
    let most = -Infinity;
    for (let i = first; i < from; i++) most = Math.max(most, needB[i] - lead(i));
    if (most - best <= o.keep) { best = Math.max(best, most); from = 0; }
  }

  let L = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let v;
    if (i <= ki) {
      v = Math.max(best, like[i]);
      if (i >= from) v = Math.max(v, needB[i]);
      else {
        v = Math.max(v, Math.min(needB[i], best + lead(i)));
        if (U[i] && Bl[i]) v = Math.max(v, Math.min(best + lead(i) + (o.lift || 0), Math.log(Math.max(1e-3, half(U[i].b - Bl[i].t, view.h)))));
      }
    } else v = Math.max(like[i], needM[i], best - rate * (i - ki) * du);
    L[i] = clamp(v, floor, top);
  }
  // Never open on the way in.
  for (let i = ki - 1; i >= 0; i--) if (L[i] < L[i + 1]) L[i] = L[i + 1];
  L = steadyLens(L, du, rate, o.range);
  const zs = (o.zoom || 0.35) / du;
  // Round the corners of the zoom without letting it close too soon.
  L = ease(widen(L, zs), zs);
  for (let i = 0; i < n; i++) if (L[i] > top) L[i] = top;
  for (let i = ki - 1; i >= 0; i--) if (L[i] < L[i + 1]) L[i] = L[i + 1];
  // Whatever else the wider lens takes in.
  while (from > 0 && (!Bl[from - 1] || needB[from - 1] <= L[from - 1] + 0.01)) from--;
  if (from <= first) from = 0;

  const Y = new Float64Array(n), P = new Float64Array(n);
  const lean = o.lean ?? 0.6, room = o.room ?? 0.4, take = o.take ?? 0.45;
  const tFrom = F[Math.min(n - 1, from)].t;
  // Along one axis: both held, or the ball followed with room toward the man.
  const axis = (m0, m1, b0, b1, h, want, k) => {
    const u0 = Math.min(m0, b0), u1 = Math.max(m1, b1), mid = (u0 + u1) / 2, slack = Math.max(0, h - (u1 - u0) / 2);
    const both = mid + clamp((want - mid) * lean, -slack, slack);
    if (k >= 1) return both;
    const bc = (b0 + b1) / 2, mc = (m0 + m1) / 2;
    const follow = bc + clamp((mc - bc) * 0.5, -h * room, h * room);
    return lerp(follow, both, k);
  };
  for (let i = 0; i < n; i++) {
    const m = M[i], b = Bl[i], tv = Math.exp(L[i]);
    const hy = Math.atan(tv * view.h), hx = Math.atan(tv * view.w) / CS[i];
    const wy = within(0, m.l, m.r, hx), wp = within(AP[i], m.t, m.b, hy);
    if (!b) { Y[i] = ref[i] + wy; P[i] = wp; continue; }
    const k = from === 0 ? 1 : smooth((F[i].t - (tFrom - take)) / take);
    const g = lerp(edge, 1, smooth(1 - (o.key - F[i].t) / 0.5));
    const gx = lerp(hx, hx * g, 0.6), gy = lerp(hy, hy * g, 0.6);
    const y = axis(m.l, m.r, b.l, b.r, gx, wy, k);
    let p = axis(m.t, m.b, b.t, b.b, gy, wp, k);
    if (U[i] && k < 1) {
      // Keep turf under a high ball.
      const low = within(Math.max(p, (b.t + U[i].b) / 2), b.t, b.b, hy * 0.7);
      p = lerp(low, p, k);
    }
    Y[i] = ref[i] + y; P[i] = p;
  }
  const sg = o.sigma / du;
  const SY = blur(Y, sg), SP = blur(P, sg);
  if (o.centre) {
    // Smoothing a long swing in leaves the man off to one side as the ball
    // arrives. Ease him back toward the middle over that stretch.
    const m = M[ki], hx = Math.atan(Math.exp(L[ki]) * view.w) / CS[ki];
    const shift = clamp(within(0, m.l, m.r, hx) - (SY[ki] - ref[ki]), -hx, hx) * o.centre;
    for (let i = 0; i < n; i++) {
      const dt = F[i].t - tKey;
      SY[i] += shift * (dt < 0 ? smooth(1 + dt / (o.over || 0.9)) : 1 - smooth(dt / 1.0));
    }
  }

  if (o.hold) {
    // From the catch on the man is kept near the middle, however late the
    // swing over from the passer began.
    const DY = new Float64Array(n), DP = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const m = M[i], tv = Math.exp(L[i]), hy = Math.atan(tv * view.h), hx = Math.atan(tv * view.w) / CS[i];
      const k = smooth(0.5 + (F[i].t - tKey) / o.hold);
      DY[i] = (within(0, m.l, m.r, hx) - (SY[i] - ref[i])) * k;
      DP[i] = (within(AP[i], m.t, m.b, hy) - SP[i]) * k;
    }
    const EY = ease(DY, 0.12 / du), EP = ease(DP, 0.12 / du);
    for (let i = 0; i < n; i++) { SY[i] += EY[i]; SP[i] += EP[i]; }
  }

  // Bring back in whatever smoothing let slip.
  for (let pass = 0; pass < 2; pass++) {
    const up = [0, 1, 2, 3].map(() => new Float64Array(n));
    let any = false;
    for (let i = 0; i < n; i++) {
      const m = M[i], b = Bl[i], tv = Math.exp(L[i]);
      const hy = Math.atan(tv * view.mh), hx = Math.atan(tv * view.mw) / cosAt(SP[i]);
      let l = Infinity, r = -Infinity, t = Infinity, bt = -Infinity;
      if (i >= from || !b) { l = m.l; r = m.r; t = m.t; bt = m.b; }
      if (b) {
        const pad = 0.06;
        l = Math.min(l, b.l - hx * pad); r = Math.max(r, b.r + hx * pad); t = Math.min(t, b.t - hy * pad); bt = Math.max(bt, b.b + hy * pad);
      }
      const c = SY[i] - ref[i], dy = within(c, l, r, hx) - c, dp = within(SP[i], t, bt, hy) - SP[i];
      if (dy > 1e-5) { up[0][i] = dy; any = true; } else if (dy < -1e-5) { up[1][i] = -dy; any = true; }
      if (dp > 1e-5) { up[2][i] = dp; any = true; } else if (dp < -1e-5) { up[3][i] = -dp; any = true; }
    }
    if (!any) break;
    const s2 = Math.max(1, sg * (pass ? 0.5 : 0.8)), E = up.map((v) => ease(widen(v, s2 * 1.6), s2));
    for (let i = 0; i < n; i++) { SY[i] += E[0][i] - E[1][i]; SP[i] += E[2][i] - E[3][i]; }
  }

  // Angles are only near the truth on a wide or steep view: open the lens
  // just enough that what is held truly lies inside.
  const fix = new Float64Array(n), q = {};
  let over = false;
  for (let i = 0; i < n; i++) {
    const f = F[i], e = f.e, tv = Math.exp(L[i]);
    orient(SY[i], SP[i], q);
    let most = 1;
    const see = (pts) => {
      for (let j = 0; j < pts.length; j++) {
        const p = pts[j], x = p[0] - e[0], y = p[1] - e[1], z = p[2] - e[2];
        const d = x * q.fx + y * q.fy + z * q.fz;
        if (d < 0.5) continue;
        const r = Math.abs(x * q.rx + y * q.ry) / d / (view.mw * tv), u = Math.abs(x * q.ux + y * q.uy + z * q.uz) / d / (view.mh * tv);
        if (r > most) most = r; if (u > most) most = u;
      }
    };
    if (i >= from || !f.ball) see(f.man);
    if (f.ball) see(f.ball);
    if (most > 1.001) { fix[i] = Math.log(Math.min(most, 1.6)); over = true; }
  }
  if (over) {
    const E = ease(widen(fix, zs * 1.5), zs);
    for (let i = 0; i < n; i++) L[i] = Math.min(top, L[i] + Math.max(E[i], fix[i]));
    for (let i = ki - 1; i >= 0; i--) if (L[i] < L[i + 1]) L[i] = L[i + 1];
  }

  const D = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const f = F[i], a = i < from && f.ball ? f.ball[0] : f.aim;
    D[i] = Math.hypot(a[0] - f.e[0], a[1] - f.e[1], a[2] - f.e[2]);
  }
  return { Y: SY, P: SP, W: L, D, from: F[Math.min(n - 1, from)].t };
}

// The corners of a standing man.
export const bodyOf = (p, pad = 0) => (pad ? [[p.x, p.y, 0.05], [p.x, p.y, BODY], [p.x + pad, p.y, 1], [p.x - pad, p.y, 1], [p.x, p.y + pad, 1], [p.x, p.y - pad, 1]] : [[p.x, p.y, 0.05], [p.x, p.y, BODY]]);

// The passer, whole, for a shot that holds him through his throw. After
// `C.passer` he is let go toward the ball.
function passerAt(C, tape, A, t, to) {
  const q = tape.P(A.qb, t), k = t > C.passer ? smooth((t - C.passer) / 0.3) : 0;
  if (k >= 1) return [];
  const r = tape.P(C.subject, t), dx = q.x - r.x, dy = q.y - r.y, d = Math.hypot(dx, dy) || 1, m = 1.2 + d * 0.08;
  const pts = [[q.x, q.y, 0], [q.x, q.y, BODY + 0.5], [q.x + (dx / d) * m, q.y + (dy / d) * m, 1]];
  return k > 0 ? pts.map((p) => [lerp(p[0], to[0], k), lerp(p[1], to[1], k), lerp(p[2], to[2], k)]) : pts;
}

// The points of the ball a carrying shot holds at t, or null.
export function ballAt(C, tape, A, t) {
  if (t >= C.key) return null;
  if (t < A.airT) {
    if (!C.before) return null;
    const q = tape.P(A.qb, t), at = [q.x, q.y, 1.6];
    return C.passer ? [at, ...passerAt(C, tape, A, t, at)] : [at];
  }
  const b = aloft(tape, A, t), d = aloft(tape, A, drawnAt(A, t));
  const pts = [[b.x, b.y, b.z], [d.x, d.y, d.z]];
  return C.passer ? pts.concat(passerAt(C, tape, A, t, pts[0])) : pts;
}

// Samples for operate(). `man(i, t)` gives { man, aim }.
export function samples(C, tape, A, T, eye, man, nom, balls = null) {
  const F = [];
  for (let i = 0; i < T.length; i++) {
    const t = T[i], ball = balls ? balls[i] : ballAt(C, tape, A, t);
    let { man: m, aim } = man(i, t);
    // What else is held once the ball is down, as a tipped ball is.
    if (C.after && t >= C.key) ({ man: m, aim } = C.after(t, m, aim));
    if (C.passer && t < C.passer + 0.3) {
      // And as much room beyond the man as beyond the passer.
      const q = tape.P(A.qb, t), r = tape.P(C.subject, t), dx = r.x - q.x, dy = r.y - q.y, d = Math.hypot(dx, dy) || 1;
      const w = (1.6 + d * 0.12) * (1 - smooth((t - C.passer) / 0.3));
      m = [...m, [r.x + (dx / d) * w, r.y + (dy / d) * w, 1]];
    }
    const f = { t, e: eye(i), man: m, aim, ball, nom: nom(i) };
    if (ball && C.under) f.under = [ball[0][0], ball[0][1], Math.max(0.3, ball[0][2] - C.under)];
    F.push(f);
  }
  return F;
}

// beat.operate for a carrying beat.
export function operator(C) {
  let kept = null;
  const run = ({ T, subs, E, du, N, S, aspect, port, sg, tape, A, beat }) => {
    if (!kept || kept.T !== T) kept = { T, balls: T.map((t) => ballAt(C, tape, A, t)), men: subs.map((s) => ({ man: s.pts, aim: s.c })) };
    const eye = (i) => [E[0][i], E[1][i], E[2][i]];
    const Z = tape.scale || 1;
    const halfH = S.half * (beat.scale || 1) * port * (beat.type === "wide" ? 1 + (Z - 1) * 0.5 : Z);
    const nom = (i) => { const c = subs[i].c; return (halfH * (S.push ? lerp(1.08, S.push, i / N) : 1)) / Math.max(3, Math.hypot(c[0] - E[0][i], c[1] - E[1][i], c[2] - E[2][i])); };
    const F = samples(C, tape, A, T, eye, (i) => kept.men[i], nom, kept.balls);
    const view = { w: 0.86 * aspect, h: 0.84, mw: 0.92 * aspect, mh: 0.9 };
    const o = { ...C.how, du, key: C.key, must: beat.seenFrom ?? C.must, sigma: sg * (C.how.sigma ?? 1) };
    if (beat.bias !== undefined && beat.bias !== null) o.lean = clamp(1 - beat.bias * 1.4, 0, 1);
    const r = operate(F, view, o);
    r.nom = Float64Array.from(F, (f) => f.nom);
    r.du = du; r.N = N; r.o = o; r.carry = C;
    return r;
  };
  // A beat since given to another man or moved past the catch is left alone.
  run.fits = (beat) => beat.carry === C && beat.subject === C.subject && beat.t0 < C.key;
  return run;
}
