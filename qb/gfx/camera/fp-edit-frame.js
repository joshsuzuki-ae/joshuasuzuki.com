// How the operator of First Person's broadcast replay holds a thrown ball:
// the ball stays in the picture from the throw to the catch, the man it
// goes to is taken in as soon as both fit, and the lens moves little and
// never opens on the way into the catch.
import { BODY, clamp, lerp, smooth, tanHalf, blur } from "./geom.js";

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
export function widen(a, r) {
  const n = a.length, out = new Float64Array(n), R = Math.round(r);
  for (let i = 0; i < n; i++) { let m = a[i]; for (let j = Math.max(0, i - R); j <= Math.min(n - 1, i + R); j++) if (a[j] > m) m = a[j]; out[i] = m; }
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

// Angles of a set of points seen from e, about yaw `ref`.
function box(e, pts, ref, out) {
  let l = Infinity, r = -Infinity, b = Infinity, t = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], dx = p[0] - e[0], dy = p[1] - e[1], dz = e[2] - p[2];
    const y = unw(Math.atan2(dy, dx) - ref), q = Math.atan2(dz, Math.hypot(dx, dy));
    if (y < l) l = y; if (y > r) r = y;
    if (q < b) b = q; if (q > t) t = q;
  }
  out.l = l; out.r = r; out.t = b; out.b = t;
  return out;
}
const half = (span, k) => Math.tan(Math.min(1.3, Math.max(0, span) / 2)) / k;

// Where along one axis to aim. `m0..m1` is the man, `b0..b1` the ball, `h`
// the half extent the picture holds, `want` where the man alone is aimed.
function axis(m0, m1, b0, b1, h, want, lean, room) {
  const u0 = Math.min(m0, b0), u1 = Math.max(m1, b1), mid = (u0 + u1) / 2;
  const slack = h - (u1 - u0) / 2;
  if (slack >= 0) return mid + clamp((want - mid) * lean, -slack, slack);
  // Too far apart for both: the ball keeps to its side with room ahead.
  const s = h * room, lo = Math.min(b1 - s, (b0 + b1) / 2), hi = Math.max(b0 + s, (b0 + b1) / 2);
  const held = clamp(mid, lo, hi);
  // Ease between the two so the aim has no corner where both come to fit.
  const edge = clamp(mid, Math.min(b1 - h, (b0 + b1) / 2), Math.max(b0 + h, (b0 + b1) / 2));
  return lerp(edge, held, smooth(-slack / (h * 0.5)));
}
const within = (c, a0, a1, h) => { const lo = a1 - h, hi = a0 + h; return lo > hi ? (a0 + a1) / 2 : clamp(c, lo, hi); };

// Frames a shot that carries the ball.
//   F     samples { t, e:[x,y,z], man:[[x,y,z]..], aim:[x,y,z], ball:[[x,y,z]..]|null, nom }
//         `nom` is the half-height (tangent) the shot would like; `ball`
//         is null once the ball is down. `under` is a soft point below it.
//   view  { w, h, mw, mh }: usable half extents per unit of half-height,
//         for framing and (mw, mh) as the hard limit.
//   o     { du, key, must, stretch, range, rate, sigma, lean, room, widest, push }
// Returns { Y, P, W, D, from } with W the log half-height and `from` the
// tape second from which the man is held.
export function operate(F, view, o) {
  const n = F.length, du = o.du;
  const ref = new Float64Array(n), M = [], Bl = [], U = [], A = [];
  let ki = n - 1;
  for (let i = 0; i < n; i++) if (F[i].t >= o.key - 1e-6) { ki = i; break; }
  for (let i = 0; i < n; i++) {
    const f = F[i], e = f.e, a = f.aim;
    const y0 = Math.atan2(a[1] - e[1], a[0] - e[0]);
    ref[i] = i ? ref[i - 1] + unw(y0 - ref[i - 1]) : y0;
    A.push([0, Math.atan2(e[2] - a[2], Math.hypot(a[0] - e[0], a[1] - e[1]))]);
    M.push(box(e, f.man, ref[i], {}));
    Bl.push(f.ball ? box(e, f.ball, ref[i], {}) : null);
    U.push(f.under ? box(e, [f.under], ref[i], {}) : null);
  }
  const cosAt = (p) => Math.max(0.5, Math.cos(p));
  const need = (l, r, t, b, w, h) => Math.max(half((r - l) * cosAt((t + b) / 2), w), half(b - t, h));
  const needM = new Float64Array(n), needB = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const m = M[i], b = Bl[i];
    needM[i] = Math.log(Math.max(1e-3, need(m.l, m.r, m.t, m.b, view.w, view.h)));
    needB[i] = b ? Math.log(Math.max(1e-3, need(Math.min(m.l, b.l), Math.max(m.r, b.r), Math.min(m.t, b.t), Math.max(m.b, b.b), view.w, view.h))) : needM[i];
  }

  // The lens. It may open `stretch` beyond its liking to take the man in
  // sooner, and as far as it must from `must` on.
  const floor = Math.log(tanHalf(4)), top = Math.log(o.widest || tanHalf(70));
  const like = Float64Array.from(F, (f) => Math.log(Math.max(1e-3, f.nom)));
  const ceil = Math.max(like[ki], needM[ki]) + o.stretch;
  let L = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const f = F[i];
    let v = like[i];
    if (f.t >= o.must || !Bl[i]) v = Math.max(v, needB[i]);
    else {
      v = Math.max(v, Math.min(needB[i], ceil));
      if (U[i]) v = Math.max(v, Math.min(ceil, Math.log(Math.max(1e-3, half(U[i].b - Bl[i].t, view.h)))));
    }
    L[i] = clamp(v, floor, top);
  }
  // Never open on the way in.
  for (let i = ki - 1; i >= 0; i--) if (L[i] < L[i + 1]) L[i] = L[i + 1];
  L = steadyLens(L, du, o.rate, o.range);
  if (o.push) for (let i = 0; i < n; i++) L[i] += o.push * (1 - smooth(i / Math.max(1, n - 1)));
  const zs = (o.zoom || 0.4) / du;
  L = blur(widen(L, zs * 1.2), zs);

  // From when the man is held: back from `must` while both fit.
  let from = n;
  for (let i = n - 1; i >= 0; i--) {
    if (Bl[i] && F[i].t < o.must && needB[i] > L[i] + 0.02) break;
    from = i;
  }
  // A shot that would take him in at once holds him throughout.
  if (from > 0 && from * du < 0.15) {
    let worst = 0;
    for (let i = 0; i < from; i++) worst = Math.max(worst, needB[i] - L[i]);
    if (worst < 0.12) { for (let i = 0; i < n; i++) L[i] = Math.max(L[i], Math.min(top, needB[i])); L = steadyLens(L, du, o.rate); from = 0; }
  }

  const Y = new Float64Array(n), P = new Float64Array(n), HX = new Float64Array(n), HY = new Float64Array(n);
  const lean = o.lean ?? 0.6, room = o.room ?? 0.62;
  for (let i = 0; i < n; i++) {
    const m = M[i], b = Bl[i], tv = Math.exp(L[i]);
    const hy = Math.atan(tv * view.h), hx = Math.atan(tv * view.w) / cosAt(b ? (Math.min(m.t, b.t) + Math.max(m.b, b.b)) / 2 : A[i][1]);
    HX[i] = hx; HY[i] = hy;
    const wy = within(A[i][0], m.l, m.r, hx), wp = within(A[i][1], m.t, m.b, hy);
    if (!b) { Y[i] = ref[i] + wy; P[i] = wp; continue; }
    let y = axis(m.l, m.r, b.l, b.r, hx, wy, lean, room), p = axis(m.t, m.b, b.t, b.b, hy, wp, lean, room);
    if (U[i] && i < from) {
      // Keep turf under a high ball.
      const k = 1 - smooth((F[i].t - (F[Math.min(n - 1, from)].t - 0.6)) / 0.6);
      const low = within(Math.max(p, (b.t + U[i].b) / 2), b.t, b.b, hy * 0.85);
      p = lerp(p, low, k);
    }
    Y[i] = ref[i] + y; P[i] = p;
  }
  const sg = o.sigma / du;
  let SY = blur(Y, sg), SP = blur(P, sg);

  // Bring back in whatever smoothing let slip.
  const limits = (i, grow = 1) => {
    const m = M[i], b = Bl[i], tv = Math.exp(L[i]);
    const hy = Math.atan(tv * view.mh) * grow, hx = (Math.atan(tv * view.mw) / cosAt(SP[i])) * grow;
    let l = Infinity, r = -Infinity, t = Infinity, bt = -Infinity;
    if (i >= from || !b) { l = m.l; r = m.r; t = m.t; bt = m.b; }
    if (b) { l = Math.min(l, b.l); r = Math.max(r, b.r); t = Math.min(t, b.t); bt = Math.max(bt, b.b); }
    return { l: l + ref[i], r: r + ref[i], t, b: bt, hx, hy };
  };
  for (let pass = 0; pass < 2; pass++) {
    const up = [0, 1, 2, 3].map(() => new Float64Array(n));
    let any = false;
    for (let i = 0; i < n; i++) {
      const q = limits(i);
      const dy = within(SY[i], q.l, q.r, q.hx) - SY[i], dp = within(SP[i], q.t, q.b, q.hy) - SP[i];
      if (dy > 1e-5) { up[0][i] = dy; any = true; } else if (dy < -1e-5) { up[1][i] = -dy; any = true; }
      if (dp > 1e-5) { up[2][i] = dp; any = true; } else if (dp < -1e-5) { up[3][i] = -dp; any = true; }
    }
    if (!any) break;
    const s2 = Math.max(1, sg * (pass ? 0.5 : 0.8)), E = up.map((v) => blur(widen(v, s2 * 1.6), s2));
    for (let i = 0; i < n; i++) { SY[i] += E[0][i] - E[1][i]; SP[i] += E[2][i] - E[3][i]; }
  }
  const D = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const f = F[i], a = i < from && f.ball ? f.ball[0] : f.aim;
    D[i] = Math.hypot(a[0] - f.e[0], a[1] - f.e[1], a[2] - f.e[2]);
    if (L[i] > top) L[i] = top;
  }
  return { Y: SY, P: SP, W: L, D, from: from >= n ? F[n - 1].t : F[from].t, held: from / n };
}

// The corners of a standing man.
export const bodyOf = (p, pad = 0) => (pad ? [[p.x, p.y, 0.05], [p.x, p.y, BODY], [p.x + pad, p.y, 1], [p.x - pad, p.y, 1], [p.x, p.y + pad, 1], [p.x, p.y - pad, 1]] : [[p.x, p.y, 0.05], [p.x, p.y, BODY]]);

// The points of the ball a carrying shot holds at t, or null.
export function ballAt(C, tape, A, t) {
  if (t >= C.key) return null;
  if (t < A.airT) {
    if (!C.before) return null;
    const q = tape.P(A.qb, t);
    return [[q.x, q.y, 1.6]];
  }
  const b = aloft(tape, A, t), d = aloft(tape, A, drawnAt(A, t));
  return [[b.x, b.y, b.z], [d.x, d.y, d.z]];
}

// Samples for operate(). `man(i, t)` gives { man, aim }.
export function samples(C, tape, A, T, eye, man, nom) {
  const F = [];
  for (let i = 0; i < T.length; i++) {
    const t = T[i], { man: m, aim } = man(i, t), ball = ballAt(C, tape, A, t);
    const f = { t, e: eye(i), man: m, aim, ball, nom: nom(i) };
    if (ball && C.under) f.under = [ball[0][0], ball[0][1], Math.max(0.3, ball[0][2] - C.under)];
    F.push(f);
  }
  return F;
}

// beat.operate for a carrying beat.
export function operator(C) {
  return ({ T, subs, E, du, N, S, aspect, port, sg, tape, A, beat }) => {
    const eye = (i) => [E[0][i], E[1][i], E[2][i]];
    const halfH = S.half * (beat.scale || 1) * port;
    const nom = (i) => { const c = subs[i].c; return halfH / Math.max(3, Math.hypot(c[0] - E[0][i], c[1] - E[1][i], c[2] - E[2][i])); };
    const F = samples(C, tape, A, T, eye, (i) => ({ man: subs[i].pts, aim: subs[i].c }), nom);
    const view = { w: 0.84 * aspect, h: 0.84, mw: 0.92 * aspect, mh: 0.92 };
    const o = { ...C.how, du, key: C.key, must: beat.seenFrom ?? C.must, sigma: sg * (C.how.sigma ?? 1), lean: beat.bias !== undefined ? clamp(1 - beat.bias * 2 + 0.6, 0, 1) : C.how.lean };
    const r = operate(F, view, o);
    r.nom = Float64Array.from(F, (f) => f.nom);
    r.du = du; r.N = N; r.o = o;
    return r;
  };
}
