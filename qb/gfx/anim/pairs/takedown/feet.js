// Feet through a handover from one pose to another. A foot on the ground
// stays where it is while the body moves over it, and each foot in turn
// steps across to where the new pose has it, so that none slides over the
// turf or sinks into it.
import { SIDES, BONES, setLimb } from "../rig.js";
import { sub, mul, madd, norm, cross, dot, len, clamp, sat, lerp, smooth, reject, qm, qi, qa, qrot, qbetween, slerp, clampLen } from "../math.js";

const ANKLE = 0.105, TOE = 0.03;

// The way a knee bends, read off its hinge so a straight leg has one too.
function bendOf(P, L) {
  const n = norm(sub(P.p[L.c], P.p[L.a]), [0, 0, -1]);
  return norm(madd(reject(sub(P.p[L.b], P.p[L.a]), n), cross(n, qrot(P.q[L.a], L.H)), 0.03 * P.k));
}
const bendFor = (P, L, n) => {
  const n0 = norm(sub(P.p[L.c], P.p[L.a]), [0, 0, -1]), b0 = bendOf(P, L);
  return norm(reject(qrot(qbetween(n0, n), b0), n), b0);
};
const turnOf = (a, b, n) => Math.atan2(dot(cross(a, b), n), dot(a, b));
const arc = (u) => (u <= 0 || u >= 1 ? 0 : Math.sin(Math.PI * u));

// `from`: the pose last shown; `was`: the one `h` seconds before it, or
// null. `to`: the pose aimed at. `dur`: seconds until the feet are its own.
// `go`: how far over the ground the body is expected to travel meanwhile.
export function createFeet(from, was, h, to, dur, go) {
  const k = from.k, far = Math.hypot(go[0], go[1]) / k, gl = far * k || 1;
  const moving = was && h > 1e-4;
  let t = 0;
  const feet = SIDES.map((S) => {
    const L = S.leg, p = from.p[L.c].slice();
    const v = moving ? clampLen(mul(sub(p, was.p[L.c]), 1 / h), 8 * k) : [0, 0, 0];
    const rel = sub(p, from.p[L.a]), n = norm(rel, [0, 0, -1]), bend = bendOf(from, L);
    const up = Math.min(p[2] - ANKLE * k, from.p[S.ball][2] - TOE * k) / k;
    return { S, L, most: (L.lu + L.ll) * k, p, v, up, r0: len(rel), q: from.q[L.c], tq: qm(qi(from.q[L.c]), from.q[S.ball]),
      at: p.slice(), n, twist: turnOf(bendFor(to, L, n), bend, n),
      away: Math.hypot(p[0] - to.p[L.c][0], p[1] - to.p[L.c][1]) / k, steps: [], cur: -1 };
  });
  // The foot already in the air, or the one with furthest to go, leads.
  const score = (F) => F.up * 4 + F.away * 0.3 + (Math.hypot(F.v[0], F.v[1]) / k) * 0.05;
  const lead = score(feet[0]) >= score(feet[1]) ? 0 : 1;
  // One step each, or two over a long way.
  const n = far > 1.6 && dur > 0.45 ? 4 : 2;
  const span = n === 2 ? dur * 0.72 : dur * 0.4, gapT = (dur - span) / (n - 1);
  for (let i = 0; i < n; i++) {
    const F = feet[(lead + i) % 2], a = i * gapT;
    F.steps.push({ a, b: a + span, last: i >= n - 2 });
  }

  function apply(out, T, dt) {
    t += dt;
    if (t >= dur) return out;
    const whole = sat(t / dur), own = 1 - smooth((whole - 0.7) / 0.3);
    for (const F of feet) {
      const { S, L } = F, o = out.p[L.a], goal = T.p[L.c];
      const aim = sub(goal, T.p[L.a]), tl = len(aim);
      const i = F.steps.findIndex((s) => t < s.b);
      let at = goal, q = T.q[L.c];
      if (i < 0 && own <= 0) continue;
      if (i >= 0) {
        const s = F.steps[i];
        if (t < s.a && F.cur !== i) {
          // A held foot the body has left behind sets off early, as does
          // one that was in the air.
          if (len(sub(F.at, o)) > Math.max(F.most * 0.96, F.r0) || (i === 0 && F.up > 0.08)) s.a = Math.max(0, t - dt);
        }
        if (t <= s.a) { at = F.at; q = F.q; }
        else {
          if (F.cur !== i) {
            F.cur = i; F.start = F.at.slice(); F.sq = F.q;
            F.carry = i === 0 && s.a <= 1e-6 ? F.v : [0, 0, 0];
            if (!s.last) {
              // Under the hip, a little ahead along the way.
              const left = (s.b - t) / dur, ahead = Math.min(0.25, (far / n) * 0.35) * k;
              const r = clampLen([aim[0], aim[1], 0], 0.35 * k);
              F.land = [o[0] + r[0] * 0.6 + go[0] * left + (go[0] / gl) * ahead, o[1] + r[1] * 0.6 + go[1] * left + (go[1] / gl) * ahead, Math.max(ANKLE * k, Math.min(goal[2], 0.16 * k))];
            }
            const land = s.last ? goal : F.land;
            F.lift = clamp(0.05 + 0.12 * (Math.hypot(land[0] - F.start[0], land[1] - F.start[1]) / k), 0.05, 0.16) * k;
          }
          const land = s.last ? goal : F.land;
          const u = sat((t - s.a) / (s.b - s.a)), e = smooth(u);
          // What speed it had dies away as it sets off.
          const c = (t - s.a) * (1 - u) ** 2;
          at = [lerp(F.start[0], land[0], e) + F.carry[0] * c, lerp(F.start[1], land[1], e) + F.carry[1] * c, lerp(F.start[2], land[2], e) + F.lift * arc(u) + Math.max(0, F.carry[2]) * c];
          q = slerp(F.sq, T.q[L.c], e);
          F.at = at; F.q = q;
        }
      }
      // Out of the turf.
      const toe = mul(qrot(q, BONES[S.ball].at), k);
      const need = Math.max(0.08 * k, TOE * k - toe[2]);
      const low = lerp(goal[2], lerp(Math.min(need, F.p[2]), need, smooth(t / 0.08)), own);
      const p = at[2] < low ? [at[0], at[1], low] : at;
      const r = sub(p, o), nn = norm(r, F.n);
      // Never locked straight nor folded tight.
      const A = L.lu * k, C = L.ll * k, max = A + C - 1e-4;
      const high = Math.min(max, Math.max(max - 0.06 * k * own, tl, lerp(tl, F.r0, 1 - smooth(whole))));
      let rr = len(r);
      if (rr > high) { const z = Math.max(1e-4, max - high); rr = high + z * (1 - Math.exp(-(rr - high) / z)); }
      const lo = Math.min(tl, F.r0, 0.5 * max), zl = 0.06 * k;
      if (rr < lo + zl) rr = lo + zl - zl * (1 - Math.exp(-(lo + zl - rr) / zl));
      rr = lerp(tl, Math.min(rr, max), own);
      // The knee comes round one way to where the new pose bends it.
      const to2 = bendFor(T, L, nn);
      const bend = qrot(qa(nn, F.twist * (1 - smooth(whole))), to2);
      F.n = nn;
      const x = (A * A - C * C + rr * rr) / (2 * rr), hh = Math.sqrt(Math.max(0, A * A - x * x));
      setLimb(out, L, madd(madd(o, nn, x), bend, hh), madd(o, nn, rr), cross(bend, nn));
      out.q[L.c] = q;
      out.q[S.ball] = qm(q, slerp(F.tq, qm(qi(T.q[L.c]), T.q[S.ball]), smooth(whole)));
      out.place(S.ball);
    }
    return out;
  }
  return { apply, dur, get on() { return t < dur; } };
}
