// Feet through the handover into and out of a run block. Where two poses
// are blended, a foot that both have on the turf would skate from one
// spot to the other. Here each foot waits its turn and steps across.
import { BONES, SIDES } from "../rig.js";
import { sub, mul, madd, mix, cross, len, norm, reject, lerp, sat, smooth, smoother, ramp, wrap, qm, qi, qrot, qbetween, slerp } from "../math.js";
import { hypot2 } from "../../../../js/gameday/hypot.js";

const DOWN = [0, 0, -1], FWD = [1, 0, 0], TOE = 0.03, DT = 1 / 60;
// The share of a handover each foot steps in. The way in is the shorter,
// so there the two steps overlap more.
const IN = 0.75, OUT = 0.62;

// The time share at which smoother() gives `w`.
function unblend(w) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; if (smoother(m) < w) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
const turnOf = (u, second, span) => sat((u - (second ? 1 - span : 0)) / span);
const across = (s) => smooth((s - 0.08) / 0.84);
const flatDist = (a, b) => hypot2(a[0] - b[0], a[1] - b[1]);
const above = (z, k) => (z - TOE * k) / k;
// How high a foot is lifted, `s` of the way across `d` yards.
function lift(d, z, s, k) {
  const a = Math.sin(Math.PI * s);
  return (0.07 + 0.12 * sat(d / k / 0.6)) * k * ramp(d / k, 0.04, 0.2) * (1 - 0.7 * ramp(above(z, k), 0.03, 0.15)) * a * (0.5 + 0.5 * a);
}

// The way a knee bends, carried over to another line of reach `n`.
function bendFor(P, L, n) {
  const o = P.p[L.a], n0 = norm(sub(P.p[L.c], o), DOWN);
  const b = norm(madd(reject(sub(P.p[L.b], o), n0), cross(n0, qrot(P.q[L.a], L.H)), 0.05 * P.k), FWD);
  return norm(reject(qrot(qbetween(n0, n), b), n), b);
}

// Swings a leg so that its ankle reaches `to`, leaving it as it is where
// it is there already. `give` softens the last of its reach.
function reach(P, S, to, q, qb, give) {
  const L = S.leg, o = P.p[L.a], U = sub(P.p[L.b], o), V = sub(P.p[L.c], P.p[L.b]), A = len(U), C = len(V);
  const d = sub(to, o), raw = len(d), was = len(sub(P.p[L.c], o));
  if (raw < 1e-4 || A < 1e-4 || C < 1e-4) return;
  const n = mul(d, 1 / raw), max = A + C - 1e-4, high = Math.max(was, max - (0.01 + 0.05 * give) * P.k), top = Math.max(high + 1e-5, max);
  let r = Math.max(raw, Math.min(was, (A + C) * 0.55));
  if (r > high) r = high + (top - high) * (1 - Math.exp(-(r - high) / (top - high)));
  const x = (A * A - C * C + r * r) / (2 * r), h = Math.sqrt(Math.max(0, A * A - x * x));
  const U2 = madd(mul(n, x), bendFor(P, L, n), h), V2 = sub(mul(n, r), U2);
  P.q[L.a] = qm(qbetween(mul(U, 1 / A), norm(U2, DOWN)), P.q[L.a]);
  P.q[L.b] = qm(qbetween(mul(V, 1 / C), norm(V2, DOWN)), P.q[L.b]);
  P.q[L.c] = q; P.q[S.ball] = qb;
  P.place(L.b); P.place(L.c); P.place(S.ball);
}
const toeOf = (S, q, k) => mul(qrot(q, BONES[S.ball].at), k);
// `to`, held softly within reach of `plain`.
function within(plain, to, on, k) {
  const off = sub(to, plain), l = len(off), most = 0.6 * k;
  return madd(plain, off, l > 1e-6 ? (on * most * Math.tanh(l / most)) / l : 0);
}
const upright = (a, b) => ramp(Math.min(a.p[1][2] / a.k, b.p[1][2] / b.k), 0.6, 0.75);
const turnBetween = (a, b) => { const r = qm(b, qi(a)); return Math.abs(wrap(2 * Math.atan2(r[2], r[3]))); };

// A replayed blend `P`, `w` of the way from the pose underneath `a` to
// the recorded one `b`. `into` and `left` are the parts of `w` owed to
// easing in and to easing out. Read off this moment alone, so that
// scrubbing shows the same. Changes `P` in place.
function shown(P, a, b, w, into, left) {
  if (w <= 0 || w >= 0.999) return P;
  const k = P.k, ui = into < 1 ? unblend(into) : 1, uo = left < 1 ? unblend(1 - left) : 0;
  // Far apart, or off his feet, the plain blend is safer.
  const on = (1 - ramp(flatDist(a.p[1], b.p[1]) / k, 0.6, 1.2)) * upright(a, b);
  if (on <= 0) return P;
  // However far the whole body was moved aside.
  const moved = sub(P.p[1], mix(a.p[1], b.p[1], w));
  // Where he turns far round, a straight path would cut under him.
  const straight = 1 - ramp(turnBetween(a.q[1], b.q[1]), 1, 2);
  for (const S of SIDES) {
    const L = S.leg, pa = a.p[S.ball], pb = b.p[S.ball], d = flatDist(pa, pb);
    // A foot in mid stride has no spot to keep.
    const keep = straight * (1 - ramp(above(Math.max(pa[2], pb[2]), k), 0.15, 0.35));
    const si = turnOf(ui, S.i === 1, lerp(1, IN, keep)), so = turnOf(uo, S.i === 1, lerp(1, OUT, keep));
    const f = across(si) * (1 - across(so)), toe = mix(pa, pb, f), hold = on * keep;
    const q = slerp(P.q[L.c], slerp(a.q[L.c], b.q[L.c], f), hold), qb = slerp(P.q[S.ball], slerp(a.q[S.ball], b.q[S.ball], f), hold);
    const at = within(P.p[L.c], sub([toe[0] + moved[0], toe[1] + moved[1], toe[2]], toeOf(S, q, k)), hold, k);
    // Blended rotations sink feet into the turf.
    at[2] += Math.max(0, lerp(pa[2], pb[2], w) - P.p[S.ball][2]) * (1 - keep) * on + Math.max(lift(d, toe[2], si, k), lift(d, toe[2], so, k)) * on;
    reach(P, S, at, q, qb, on * Math.max(Math.sin(Math.PI * ui), Math.sin(Math.PI * uo)));
  }
  return P;
}

// Wraps a live handover (inertia.js) of `dur` seconds so that planted
// feet stay put until they step.
function live(I, dur) {
  let X = null;
  const span = dur < 0.4 ? IN : OUT;
  return {
    get on() { return I.on; },
    get left() { return I.left; },
    stop() { X = null; I.stop(); },
    start(from, to, o = {}) {
      I.start(from, to, o);
      const k = from.k, speed = (V) => (V ? flatDist(V[0].p[1], V[1].p[1]) / DT / k : 0);
      const on = (1 - ramp(Math.max(speed(o.toV), speed(o.fromV)), 1.2, 3)) * upright(from, to);
      X = null;
      if (on <= 0) return;
      const feet = SIDES.map((S) => ({ at: from.p[S.ball].slice(), q: from.q[S.leg.c].slice(), qb: from.q[S.ball].slice(), d: flatDist(from.p[S.ball], to.p[S.ball]) }));
      // The foot already off the turf goes first, else the one with further to go.
      const eager = feet.map((F) => F.d + 3 * F.at[2]);
      X = { on, t: o.ahead ? DT : 0, first: eager[1] > eager[0] ? 1 : 0, feet };
    },
    apply(out, to, h = DT) {
      I.apply(out, to, h);
      if (!X) return out;
      const u = X.t / dur;
      X.t += h;
      if (!I.on || u >= 1) { X = null; return out; }
      const k = out.k;
      for (const S of SIDES) {
        const L = S.leg, F = X.feet[S.i], s = turnOf(u, S.i !== X.first, span), g = across(s);
        if (s >= 1) continue;
        const toe = mix(F.at, to.p[S.ball], g), on = X.on * (1 - ramp(s, 0.75, 1));
        const q = slerp(out.q[L.c], slerp(F.q, to.q[L.c], g), on), qb = slerp(out.q[S.ball], slerp(F.qb, to.q[S.ball], g), on);
        const at = within(out.p[L.c], sub(toe, toeOf(S, q, k)), on, k);
        at[2] += lift(F.d, toe[2], s, k) * X.on;
        reach(out, S, at, q, qb, X.on * Math.sin(Math.PI * u));
      }
      return out;
    },
  };
}

export const STEPS = { live, shown };
