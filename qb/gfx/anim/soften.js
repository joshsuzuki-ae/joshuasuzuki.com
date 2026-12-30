// Takes the edge off a change between locomotion and the bridge. While one
// fades into the other, and a moment after, each hand and foot follows
// where the mix puts it but may change velocity only so fast. Reverse a
// fade half way, stop dead on entering contact, or have either source jump,
// and the limb bends round instead of snapping.
import { clamp } from "./locomotion/math.js";
import { fkOf, setQ, solveNow, toWorldTo, toLocalTo } from "./skeleton.js";
import { len, dist } from "./vec.js";
import { v3, v4, set3, copy3, subTo, mulTo, madTo, normTo, perpTo, pTo, qTo, qvTo, qmTo, betweenTo } from "./scratch.js";
import { hypot2 } from "../../js/gameday/hypot.js";

// Acceleration allowed, in rig units a second squared: about 7.6 and 10 cm
// of change in a 1/60 s step. Feet get more slack so they plant cleanly.
const ARM = 300, LEG = 400;
const LINGER = 0.1; // seconds it keeps acting after a fade
const RELEASE = 0.25; // then seconds over which the limit opens up
const SLACK = 0.35; // straying further than this raises the limit
const JUMP = 0.2; // a root moved this much further in a frame than he ran

// Whether his root was put somewhere else, as when the simulation moves a
// receiver onto the ball in a replay. Getting up shifts it on purpose.
const STILL = [0, 0], DOWN = [0, -1, 0];
function jumped(m, dt) {
  const I = m.intent, r = m.it.J.release || STILL, b = m.before, f = m.frame;
  const vx = I.vx * dt, vy = I.vy * dt, u = clamp(((f.x - b.x - r[0]) * vx + (f.y - b.y - r[1]) * vy) / (vx * vx + vy * vy || 1), 0, 1);
  return hypot2(f.x - b.x - r[0] - vx * u, f.y - b.y - r[1] - vy * u) > JUMP * f.k;
}

const ENDS = [10, 20, 14, 24];
export const createSoften = () => ({ live: 0, seen: 0, L: [0, 1, 2, 3].map(() => ({ p: [0, 0, 0], v: [0, 0, 0], t: [0, 0, 0], off: false })) });

const A = v3(), M = v3(), E = v3(), n = v3(), pole = v3(), d0 = v3(), d1 = v3(), end = v4(), s2 = v4(), q2 = v4(), q1 = v4(), q0 = v4();
// Moves a limb's end to `to`, swinging both bones and keeping their twist.
// The end bone keeps its facing with `keepEnd`, else turns with the lower.
// Returns where the end got to, good until the next solve.
export function moveEnd(sk, pose, fk, L, to, hint, keepEnd) {
  pTo(A, fk, L.a); pTo(M, fk, L.b); pTo(E, fk, L.c);
  normTo(n, subTo(n, E, A), DOWN); madTo(pole, perpTo(pole, subTo(pole, M, A), n), hint, 0.01);
  const sol = solveNow(A, to, L.lu, L.ll, pole, 0.004, Math.min(0.12, dist(A, E)));
  qTo(end, fk, L.c); betweenTo(s2, normTo(d0, subTo(d0, E, M)), normTo(d1, subTo(d1, sol.end, sol.mid)));
  qmTo(q2, s2, qTo(q2, fk, L.b));
  setQ(sk, pose, fk, L.a, qmTo(q1, betweenTo(q1, normTo(d0, subTo(d0, M, A)), normTo(d1, subTo(d1, sol.mid, A))), qTo(q0, fk, L.a)));
  setQ(sk, pose, fk, L.b, q2);
  setQ(sk, pose, fk, L.c, keepEnd ? end : qmTo(q1, s2, end));
  return sol.end;
}

const t = v3(), tv = v3(), direct = v3(), gap = v3(), dv = v3(), eased = v3(), ahead = v3(), to = v3(), hint = v3(), cq = v4();
// `fading`: whether a fade is under way this frame. `loose`: 0..1, how much
// the hands must stay put (reaching for the ball). Works on m.base and m.fk.
// `long`: a long step of a player standing idle, whose memory is kept.
// `most`: the longest step it works over.
export function soften(S, m, fading, loose, dt, long = false, most = 0.06) {
  const sk = m.sk, base = m.base, fk = m.fk, f = m.frame;
  if (m.cut || !(dt > 0) || (dt > most && !(long && !fading && !S.live)) || (S.seen && jumped(m, dt))) S.seen = S.live = 0;
  if (S.seen < 2 || (!fading && !S.live)) {
    S.live = fading ? LINGER : 0;
    const c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k, g = fk.gp;
    for (let i = 0; i < 4; i++) {
      const e = S.L[i], o = ENDS[i] * 3, x = f.x + g[o + 2] * c - g[o] * s, y = f.y + g[o + 2] * s + g[o] * c, z = g[o + 1] * f.k;
      const T = e.t, V = e.v;
      if (S.seen) { V[0] = (x - T[0]) / dt; V[1] = (y - T[1]) / dt; V[2] = (z - T[2]) / dt; }
      set3(T, x, y, z); set3(e.p, x, y, z); e.off = false;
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
    toWorldTo(t, f, pTo(t, fk, ENDS[i])); mulTo(tv, subTo(tv, t, e.t), 1 / dt);
    let acc = (arm ? ARM : LEG) * f.k * (1 + 6 * open * open) * (arm ? 1 + 2.5 * loose : 1);
    mulTo(direct, subTo(direct, t, e.p), 1 / dt);
    let v = direct, p = t;
    if (dist(direct, e.v) > acc * dt) {
      // Match the target's motion and close the gap no faster than it can
      // brake for.
      subTo(gap, subTo(gap, t, mulTo(gap, tv, dt)), e.p);
      const g = len(gap);
      acc *= 1 + 4 * Math.max(0, g / (SLACK * f.k) - 1);
      const close = g > 1e-6 ? Math.min(g / dt, Math.sqrt(1.2 * acc * g), g * 30) : 0;
      subTo(dv, madTo(dv, tv, gap, g > 1e-6 ? close / g : 0), e.v);
      const dl = len(dv);
      v = madTo(eased, e.v, dv, dl > acc * dt ? (acc * dt) / dl : 1);
      p = madTo(ahead, e.p, v, dt);
    }
    e.off = p !== t;
    if (e.off && open >= 1) { p = t; v = direct; e.off = false; }
    if (e.off) {
      toLocalTo(to, f, p);
      if (!arm) to[1] = Math.max(to[1], Math.min(fk.gp[ENDS[i] * 3 + 1], side.ankle * 0.75));
      else to[1] = Math.max(to[1], Math.min(fk.gp[ENDS[i] * 3 + 1], 0.06));
      qvTo(hint, qTo(cq, fk, arm ? 4 : 1), arm ? set3(hint, side.sg * 0.5, -0.6, -0.6) : set3(hint, side.sg * 0.1, 0, 1));
      const got = toWorldTo(ahead, f, moveEnd(sk, base, fk, L, to, hint, !arm));
      // Held back by the limb's reach, it loses what it could not travel.
      for (let c = 0; c < 3; c++) v[c] = (got[c] - e.p[c]) / dt;
      p = got; moved = true;
    }
    copy3(e.p, p); copy3(e.v, v); copy3(e.t, t);
  }
  if (!fading && open > 0 && !moved) S.live = 0;
  else if (S.live === 0) S.live = -1e-6; // stay counting below zero
  if (open >= 1) S.live = 0;
  if (moved) fkOf(sk, base, fk);
}
