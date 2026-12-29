// Takes the edge off a change between locomotion and the bridge. While one
// fades into the other, and a moment after, each hand and foot follows
// where the mix puts it but may change velocity only so fast. Reverse a
// fade half way, stop dead on entering contact, or have either source jump,
// and the limb bends round instead of snapping.
import { clamp } from "./locomotion/math.js";
import { P, Q, fkOf, setQ, solve2, toWorld, toLocal } from "./skeleton.js";
import { sub, mul, mad, len, dist, norm, perp, qv, qm, between } from "./vec.js";

// Acceleration allowed, in rig units a second squared: about 7.6 and 10 cm
// of change in a 1/60 s step. Feet get more slack so they plant cleanly.
const ARM = 300, LEG = 400;
const LINGER = 0.1; // seconds it keeps acting after a fade
const RELEASE = 0.25; // then seconds over which the limit opens up
const SLACK = 0.35; // straying further than this raises the limit
const JUMP = 0.2; // a root moved this much further in a frame than he ran

// Whether his root was put somewhere else, as when the simulation moves a
// receiver onto the ball in a replay. Getting up shifts it on purpose.
function jumped(m, dt) {
  const I = m.intent, r = m.it.J.release || [0, 0], b = m.before, f = m.frame;
  const vx = I.vx * dt, vy = I.vy * dt, u = clamp(((f.x - b.x - r[0]) * vx + (f.y - b.y - r[1]) * vy) / (vx * vx + vy * vy || 1), 0, 1);
  return Math.hypot(f.x - b.x - r[0] - vx * u, f.y - b.y - r[1] - vy * u) > JUMP * f.k;
}

const ENDS = [10, 20, 14, 24];
export const createSoften = () => ({ live: 0, seen: 0, L: [0, 1, 2, 3].map(() => ({ p: [0, 0, 0], v: [0, 0, 0], t: [0, 0, 0], off: false })) });

// Moves a limb's end to `to`, swinging both bones and keeping their twist.
// The end bone keeps its facing with `keepEnd`, else turns with the lower.
export function moveEnd(sk, pose, fk, L, to, hint, keepEnd) {
  const A = P(fk, L.a), M = P(fk, L.b), E = P(fk, L.c);
  const n = norm(sub(E, A), [0, -1, 0]), pole = mad(perp(sub(M, A), n), hint, 0.01);
  const sol = solve2(A, to, L.lu, L.ll, pole, 0.004, Math.min(0.12, dist(A, E)));
  const end = Q(fk, L.c), s2 = between(norm(sub(E, M)), norm(sub(sol.end, sol.mid)));
  const q2 = qm(s2, Q(fk, L.b));
  setQ(sk, pose, fk, L.a, qm(between(norm(sub(M, A)), norm(sub(sol.mid, A))), Q(fk, L.a)));
  setQ(sk, pose, fk, L.b, q2);
  setQ(sk, pose, fk, L.c, keepEnd ? end : qm(s2, end));
  return sol.end;
}

// `fading`: whether a fade is under way this frame. `loose`: 0..1, how much
// the hands must stay put (reaching for the ball). Works on m.base and m.fk.
export function soften(S, m, fading, loose, dt) {
  const { sk, base, fk, frame: f } = m;
  if (m.cut || !(dt > 0) || dt > 0.06 || (S.seen && jumped(m, dt))) S.seen = S.live = 0;
  if (S.seen < 2 || (!fading && !S.live)) {
    S.live = fading ? LINGER : 0;
    const c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k, g = fk.gp;
    for (let i = 0; i < 4; i++) {
      const e = S.L[i], o = ENDS[i] * 3, x = f.x + g[o + 2] * c - g[o] * s, y = f.y + g[o + 2] * s + g[o] * c, z = g[o + 1] * f.k;
      if (S.seen) { e.v[0] = (x - e.t[0]) / dt; e.v[1] = (y - e.t[1]) / dt; e.v[2] = (z - e.t[2]) / dt; }
      e.t = [x, y, z]; e.p = e.t; e.off = false;
    }
    S.seen++;
    return;
  }
  // `live` counts down through LINGER, then through RELEASE below zero.
  S.live = fading ? LINGER : S.live - dt;
  const open = clamp(-S.live / RELEASE, 0, 1);
  let moved = false;
  for (let i = 0; i < 4; i++) {
    const e = S.L[i], arm = i < 2, side = sk.sides[i & 1], L = arm ? side.arm : side.leg;
    const t = toWorld(f, P(fk, ENDS[i])), tv = mul(sub(t, e.t), 1 / dt);
    let acc = (arm ? ARM : LEG) * f.k * (1 + 6 * open * open) * (arm ? 1 + 2.5 * loose : 1);
    const direct = mul(sub(t, e.p), 1 / dt);
    let v = direct, p = t;
    if (dist(direct, e.v) > acc * dt) {
      // Match the target's motion and close the gap no faster than it can
      // brake for.
      const gap = sub(sub(t, mul(tv, dt)), e.p), g = len(gap);
      acc *= 1 + 4 * Math.max(0, g / (SLACK * f.k) - 1);
      const close = g > 1e-6 ? Math.min(g / dt, Math.sqrt(1.2 * acc * g), g * 30) : 0;
      const dv = sub(mad(tv, gap, g > 1e-6 ? close / g : 0), e.v), dl = len(dv);
      v = mad(e.v, dv, dl > acc * dt ? (acc * dt) / dl : 1);
      p = mad(e.p, v, dt);
    }
    e.off = p !== t;
    if (e.off && open >= 1) { p = t; v = direct; e.off = false; }
    if (e.off) {
      const to = toLocal(f, p);
      if (!arm) to[1] = Math.max(to[1], Math.min(fk.gp[ENDS[i] * 3 + 1], side.ankle * 0.75));
      else to[1] = Math.max(to[1], Math.min(fk.gp[ENDS[i] * 3 + 1], 0.06));
      const cq = Q(fk, arm ? 4 : 1), hint = qv(cq, arm ? [side.sg * 0.5, -0.6, -0.6] : [side.sg * 0.1, 0, 1]);
      const got = toWorld(f, moveEnd(sk, base, fk, L, to, hint, !arm));
      // Held back by the limb's reach, it loses what it could not travel.
      for (let c = 0; c < 3; c++) v[c] = (got[c] - e.p[c]) / dt;
      p = got; moved = true;
    }
    e.p = p; e.v = v; e.t = t;
  }
  if (!fading && open > 0 && !moved) S.live = 0;
  else if (S.live === 0) S.live = -1e-6; // stay counting below zero
  if (open >= 1) S.live = 0;
  if (moved) fkOf(sk, base, fk);
}
