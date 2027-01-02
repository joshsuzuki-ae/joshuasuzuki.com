// The receiver in a contested pass (contest.js). He keeps his own catch,
// but meets the ball at the shared point, gets his hands up sooner,
// takes the hit when the bodies meet and fights to keep what he caught.
import { clamp, lerp, wrap, smooth, damp } from "../../locomotion/math.js";
import { qi, qv, qa, UP } from "../../vec.js";
import { OVER } from "./styles.js";
import { CONTEST, duelOn, joinDuel, partOf, closePart, joltAt, struck } from "./contest.js";
import { itemOf } from "./flight.js";

const dirLocal = (f, x, y) => { const c = Math.cos(f.face), s = Math.sin(f.face); return [-x * s + y * c, 0, x * c + y * s]; };

// Joins him to the duel on this flight, if it is his. Returns his part.
export function joinRec(C, m, F, f) {
  let J = partOf(C);
  if (J || C.def || C.lane) return J;
  const D = duelOn(f);
  if (!D) return null;
  const mine = f.air ? D.rec.id === m.id : D.touch && (D.off === m.id || f.taker === m.id || (!D.off && D.rec.id === m.id));
  if (!mine) return null;
  J = joinDuel(C, D, m);
  J.r = D.n ? D.foes[0].r : null;
  J.span = clamp(J.r ? J.r.t - J.r.t0 : 0.3, 0.12, 1);
  J.eased = 0;
  return J;
}

// Whether he should take it the contested way.
export function recStyle(C, J) {
  if (!J || C.screen) return false;
  const D = J.D;
  return (D.play === "contest" || D.play === "catch" || D.play === "breakup") && D.gap < 1.3;
}

// Once his catch is chosen.
export function recPicked(C, J) {
  if (!J) return;
  const D = J.D, A = D.foes[0];
  J.lead = C.lead;
  if (D.play !== "pick" && D.shared >= 0.5) {
    C.past = 0;
    if (D.n) {
      C.other = A.id;
      C.foeSide = Math.sign(wrap(Math.atan2(D.ny, D.nx) - C.line)) || 1;
    }
  }
  if (!C.locked || C.hands < 0.1) C.lead = Math.max(C.lead, CONTEST.early);
}

// Steps his part while the ball is in the air, before he moves.
export function recGoing(C, J, m, f, dt, cut) {
  const D = J.D;
  J.play = D.play || J.play;
  const live = D.on && D.n > 0 && D.rec.id === m.id && (f.air || !f.seen);
  const want = live ? (D.shared >= 0.5 ? 1 : 0) : 0;
  J.shared = want;
  if (cut) J.w = want;
  else J.w = clamp(want, J.w - dt / 0.2, J.w + dt / clamp(D.left * 0.5, 0.04, 0.14));
  J.age += dt;
  if (live) {
    J.other = D.foes[0].id; J.nx = D.nx; J.ny = D.ny; J.gap = D.gap;
    for (let i = 0; i < 3; i++) J.at[i] = D.at[i];
    if (f.air) {
      const e = cut ? 1 : (J.eased = Math.min(1, J.eased + dt / 0.15));
      C.pred.x = lerp(C.pred.x, D.rec.x, e); C.pred.y = lerp(C.pred.y, D.rec.y, e);
    }
    if (J.w > 0) C.past *= 1 - J.w;
  }
  C.duelAt = live ? D.aim : null;
  J.fresh = false;
}

// Radians more he opens his chest, so the shared point stays before it.
export function recTurn(C, J, want, dt, snap) {
  let adj = 0;
  if (J.w > 0) {
    const dx = J.at[0] - C.pred.x - J.D.sx, dy = J.at[1] - C.pred.y - J.D.sy, d = Math.hypot(dx, dy);
    if (d > 0.1) {
      const slack = C.S === OVER || C.style === "back" ? 0.8 : 0.5;
      const to = wrap(Math.atan2(dy, dx) - C.line - want);
      adj = clamp(to - clamp(to, -slack, slack), -0.9, 0.9) * J.w;
    }
  }
  J.turn = snap ? adj : J.turn + clamp((adj - J.turn) * damp(0.06, dt), -5 * dt, 5 * dt);
  return J.turn;
}

// Where he meets it and stands for it. `g` holds his own step.
export function recMeet(C, J, g) {
  const w = J.w, D = J.D;
  if (w <= 0) return g;
  for (let i = 0; i < 3; i++) C.meet[i] = lerp(C.meet[i], J.at[i], w);
  g[0] = lerp(g[0], D.sx, w); g[1] = lerp(g[1], D.sy, w);
  return g;
}

// How far up his hands are, `left` seconds out.
export function recHands(C, J, L, left, hands) {
  if (J.play === "pick" && J.gap > 2.2) return hands;
  return Math.max(hands, clamp((L - left) / Math.min(CONTEST.rise + 0.02, L * 0.6), 0, 1));
}
// And how far out toward the ball: most of the way early.
export function recReach(C, J, u, reach) {
  const x = clamp(u / 0.92, 0, 1);
  return Math.max(reach, 0.65 * smooth(0, 0.6, x) + 0.35 * x);
}

// The flight is over for him.
export function recEnded(C, J, m, F, f) {
  closePart(J, C, m, F, f);
  const D = J.D;
  if (J.kind === "miss") { J.w = 0; return; }
  if (J.kind === "pick") {
    J.w = 0;
    const o = J.other && itemOf(F, J.other);
    if (!o) J.kind = "miss";
    return;
  }
  if (f.seen && !D.set) J.w = 0;
  for (let i = 0; i < 3; i++) { J.at[i] = D.at[i]; if (J.w > 0 || D.set) C.meet[i] = D.at[i]; }
  if (J.kind === "catch") {
    J.w = 1;
    C.other = J.other;
    C.foeSide = Math.sign(wrap(Math.atan2(J.ny, J.nx) - C.chest)) || C.foeSide || 1;
    // Held out while the other man has a hand on it, then ripped in.
    J.tug = J.other && J.gap < 1.9 && !f.toe ? 1 : 0;
    if (J.tug) { C.secure = Math.max(C.secure, 0.36); C.keep = Math.max(C.keep, 0.44); }
  }
}

// Seconds his hands stay out after losing it.
export const recMiss = (J, len) => (J.kind === "contest" ? 0.42 : J.kind === "breakup" ? 0.5 : len);

// The hit of the two bodies, added to his trunk.
export function recTrunk(C, J, m, hip, o) {
  const u = C.mode === "go" ? -C.left : C.t;
  if (!J.other) return o;
  const d = dirLocal(m.frame, J.nx, J.ny), l = qv(qi(qa(UP, hip + o.hips + o.twist)), d);
  if (C.mode === "go") {
    // A shoulder into the man beside him.
    const into = (1 - smooth(0.75, 1.2, J.gap)) * smooth(-0.3, 0, u) * 0.1 * J.w;
    o.pitch += into * l[2]; o.roll += into * l[0];
    return o;
  }
  const hit = struck(J) * joltAt(u);
  if (hit > 0) {
    // Knocked away from him.
    o.pitch -= 0.4 * hit * l[2]; o.roll -= 0.36 * hit * l[0];
    o.sx -= d[0] * 0.07 * hit; o.sz -= d[2] * 0.07 * hit;
    o.sy -= 0.05 * hit;
    o.twist -= Math.sign(l[0]) * 0.2 * hit;
  }
  if (J.tug && C.mode === "held" && C.style !== "contest") {
    const fold = Math.sin(Math.PI * clamp((u - 0.06) / 0.5, 0, 1));
    o.twist -= C.foeSide * 0.35 * fold; o.pitch += 0.1 * fold;
  }
  return o;
}

// His hands after the ball came loose, in the chest's frame.
export function recLost(C, J, m, inv, c0, r, A) {
  if (J.kind !== "contest") return r;
  const t = C.t, d = qv(inv, dirLocal(m.frame, J.nx, J.ny));
  const k = smooth(0, 0.12, t), down = smooth(0.08, 0.4, t);
  // Knocked off it, then down.
  return [
    lerp(c0[0] - d[0] * 0.25 * A * k, c0[0] * 0.4, down),
    lerp(c0[1] + 0.08 * A * k, Math.min(c0[1] - 0.5 * A, -0.65 * A), down),
    Math.max(0.4 * A, lerp(c0[2] - d[2] * 0.25 * A * k, 0.5 * A, down)),
  ];
}
export const recSpread = (C, J, spread) => (J.kind === "contest" ? Math.max(spread, 0.12 * smooth(0, 0.1, C.t)) : spread);

// Share of the way in a caught ball has come while he fights for it.
export function recTug(C, J, x, u) {
  if (!J.tug || C.cover) return u;
  const hold = (CONTEST.fight * 0.7) / C.secure;
  const y = clamp((x - hold) / (1 - hold), 0, 1);
  return 0.12 * smooth(0, hold, x) + 0.88 * (0.5 * y * (1.5 - 0.5 * y) + 0.5 * smooth(0, 1, y));
}
// Pulled a little toward the other man first.
export function recPull(C, J, m, inv, r, A) {
  if (!J.tug || C.cover || C.t > C.secure) return r;
  const k = Math.sin(Math.PI * clamp(C.t / (CONTEST.fight + 0.06), 0, 1)) * 0.1 * A;
  const d = qv(inv, dirLocal(m.frame, J.nx, J.ny));
  return [r[0] + d[0] * k, r[1] - 0.5 * k, r[2] + d[2] * k];
}
export const REC = { trunk: { twist: 0, hips: 0, pitch: 0, roll: 0, sx: 0, sy: 0, sz: 0 }, g: [0, 0] };
