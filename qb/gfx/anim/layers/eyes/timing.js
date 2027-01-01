// When things happen for the hands, read off what the simulation tells
// (anim/sim-read.js) and, where a snap tells less, off its drop. The
// lengths of the motions themselves are those measured on tape. Everything here only
// reads, and judges each record at the moment being drawn, so a replay
// and a cut into its middle land where live play does.
import { snapDuration, SNAP_TIME } from "../../../../js/gameday/ball.js";
import { releaseLag, RELEASE } from "../../../../js/gameday/motion.js";
import { earliestRelease } from "../../../../js/sim/engine.js";
import { clamp, lerp, smooth } from "../../locomotion/math.js";
import { measured, clockOf, meshOf, queuedRelease } from "../../sim-read.js";

const num = (v, d) => (Number.isFinite(v) ? v : d);
const NONE = Object.freeze({});

// Whether this snap carries the measured timing.
export const timed = (s) => !!s && (measured(s) || !!clockOf(s));

// ---- The drop.
// How each way of dropping shows in the hands. `open`: how far the
// shoulders turn to the throwing side. `bob`, `rock`: how much of each
// step reaches the ball. `low`: how far under the carry it rides.
const STYLES = {
  shuffle: { open: 0.8, bob: 1.15, rock: 0.9, low: 0.015 },
  crossover: { open: 1.4, bob: 1, rock: 1.4, low: 0.02 },
  backpedal: { open: 0.25, bob: 1.3, rock: 0.6, low: 0.01 },
  roll: { open: 0.5, bob: 1, rock: 1, low: 0 },
  mesh: { open: 0, bob: 1, rock: 1, low: 0 },
};

export const createDrop = () => ({ on: false, timed: false, start: 0, end: 0, steps: 0, rate: 3.6, style: "", open: 1, bob: 1, rock: 1, low: 0.02, roll: 0, boot: false, after: 0 });

// Steps a second on a drop of `steps` steps over `span` seconds.
export function dropRate(steps, span) {
  if (!(steps >= 1) || !(span > 0.2)) return 3.6;
  return clamp(steps / span, 3, 4.4);
}

export function readDrop(D, s) {
  D.on = !!s; D.timed = timed(s);
  if (!D.on) return D;
  const c = clockOf(s) || NONE, d = s.drop || NONE, snap = snapDuration(s), under = snap <= SNAP_TIME.center;
  D.start = clamp(num(c.dropStart, under ? 0.2 : timed(s) ? snap : 0.1), 0, 4);
  D.end = num(c.dropEnd, num(d.setTime, 0));
  D.boot = !!d.boot;
  D.steps = num(c.steps, 0);
  D.rate = dropRate(D.steps, D.end - D.start);
  const mesh = meshOf(s);
  let style = STYLES[c.style] ? c.style : d.boot ? "roll" : under || D.steps > 3 || (!D.steps && D.end - D.start > 1.25) ? "crossover" : "shuffle";
  if (d.run || d.rpo || d.option || d.shovel) style = "mesh";
  D.style = style;
  const k = STYLES[style];
  D.open = k.open; D.bob = k.bob; D.rock = k.rock; D.low = k.low;
  // After a fake the drop proper begins.
  D.after = mesh && (mesh.kind === "fake" || (!mesh.kind && d.fake > 0)) ? mesh.t : num(d.fake, 0);
  // Which way a rollout goes, +1 toward +x on the field.
  D.roll = 0;
  if (style === "roll" || d.boot) {
    const P = s.dropPath, last = Array.isArray(P) && P.length ? P[P.length - 1] : s.dropTarget, from = s.qbStart;
    const dx = last && from ? num(last.x - from.x, 0) : 0;
    D.roll = Math.abs(dx) > 1 ? Math.sign(dx) : Math.sign(num(s.bootSide, 0));
  }
  if (style === "mesh" || !(D.end > D.start + 0.1)) D.end = 0;
  else if (D.after > D.end - 0.3) D.after = Math.max(0, D.end - 0.3);
  return D;
}

// 0..1 how far the drop has his shoulders at `t`.
export function droppingAt(D, t) {
  if (!(D.end > 0)) return 0;
  const from = Math.min(Math.max(D.start, D.after), D.end - 0.3), span = Math.max(0.3, D.end - from);
  return smooth(from - 0.12, from + Math.min(0.5, span * 0.45), t) * (1 - smooth(D.end - Math.min(0.35, span * 0.4), D.end + 0.08, t));
}

// How much more of each step reaches the hands at `sp` yards a second.
// Short drops and pocket moves are slow and still step.
export const dropGain = (sp) => 1 + 0.7 * smooth(0.3, 1, sp) * (1 - smooth(2.5, 5, sp));

// ---- Pocket moves.
export const createHitch = () => ({ x: 0, y: 0, d: 0, roll: 0, square: 0, on: 0 });
const TAIL = 0.35; // seconds the ball takes to settle after a move
const bump = (u) => (u <= 0 || u >= 1 ? 0 : Math.sin(Math.PI * u) ** 2);

// What the pocket moves under way at `t` do to the carry. `face` is the
// way the hands face. Only moves already begun count.
export function hitchAt(H, list, t, face) {
  H.x = H.y = H.d = H.roll = H.square = H.on = 0;
  if (!Array.isArray(list) || !list.length) return H;
  const c = Math.cos(face), n = Math.sin(face);
  for (let i = list.length - 1; i >= 0; i--) {
    const r = list[i];
    if (!r || !Number.isFinite(r.t0) || t < r.t0) continue;
    const one = r.kind !== "climb" && r.kind !== "slide";
    const span = clamp(num(r.t1, r.t0 + (one ? 0.45 : 0.75)) - r.t0, 0.25, 1.6), e = t - r.t0;
    if (e > span + TAIL) continue;
    const dx = num(r.dx, 0), dy = num(r.dy, 0), far = Math.hypot(dx, dy);
    const right = far > 0.02 ? (dx * n - dy * c) / far : 0, ahead = far > 0.02 ? (dx * c + dy * n) / far : r.kind === "slide" ? 0 : 1;
    // A reset in place still shows.
    const k = lerp(0.6, 1.15, smooth(0, one ? 0.6 : 1.6, far));
    const u = clamp(e / span, 0, 1), whole = bump(u), late = e - span * 0.75;
    const settle = late > 0 ? Math.exp(-8 * late) * Math.sin(2 * Math.PI * 2.8 * late) * (1 - smooth(span, span + TAIL, e)) : 0;
    if (one) {
      // Push off the back foot, gather under the hips, reset the front.
      const push = bump(u / 0.6), reset = bump((u - 0.45) / 0.55);
      H.y += k * (0.05 * push - 0.02 * reset - 0.012 * settle);
      H.d += k * 0.045 * whole * ahead;
      H.x += k * 0.06 * whole * right;
      H.roll += k * 0.06 * (push - reset) * (Math.abs(right) > 0.3 ? right : 0.7);
    } else {
      const steps = clamp(Math.round(span / 0.3), 2, 4), env = smooth(0, 0.25, u) * (1 - smooth(0.75, 1, u));
      const ph = u * steps, beat = Math.sin(2 * Math.PI * ph), sway = Math.sin(Math.PI * ph);
      const side = r.kind === "slide" && Math.abs(right) < 0.3 ? 1 : right;
      H.y += k * (0.03 * env + 0.025 * beat * env - 0.012 * settle);
      H.d += k * 0.04 * env * ahead;
      H.x += k * (0.09 * env * side + 0.025 * sway * env);
      H.roll += k * (0.07 * env * side + 0.04 * sway * env);
      H.square = Math.max(H.square, env);
    }
    H.on = Math.max(H.on, smooth(0, 0.1, e) * (1 - smooth(span - 0.1, span + 0.1, e)));
  }
  H.x = clamp(H.x, -0.12, 0.12); H.y = clamp(H.y, -0.05, 0.08); H.d = clamp(H.d, -0.05, 0.06); H.roll = clamp(H.roll, -0.12, 0.12);
  return H;
}

// ---- The throw.
export const ACCEL = 0.07; // seconds from full cock to release
export const LOAD = 0.1; // seconds both hands carry it toward the shoulder first
export const PART = 0.25; // how far cocked the hands part
export const QUICKEST = 0.17; // least seconds the whole takeback may be squeezed into
const LEAD = 0.17; // usual seconds from the command to the release

// Yards a throw covers.
export function throwDist(s, ti) {
  if (!ti) return 20;
  if (ti.dist > 0) return ti.dist;
  const b = s.ball || NONE, a = ti.qb || b.from, z = ti.aim || b.target;
  return a && z && Number.isFinite(a.x + z.x + a.y + z.y) ? Math.hypot(z.x - a.x, z.y - a.y) : 20;
}
// 0 for a short throw, 0.5 middling, 1 deep.
export const depthOf = (dist) => (dist < 22 ? 0.5 * smooth(10, 22, dist) : 0.5 + 0.5 * smooth(22, 36, dist));
// 0..1 how much he is on the run at `v` yards a second.
export const runOf = (v) => smooth(2.8, 5.2, v);

// Seconds from the hands parting to the release.
export function motionOf(dist, run = 0, hit = false) {
  return Math.min(lerp(0.3 + 0.04 * depthOf(dist), 0.25, run), hit ? 0.26 : 1);
}

// How fast he was going as he threw, as the record tells.
export function thrownRun(s, ti) {
  if (!ti) return 0;
  const r = ti.run && typeof ti.run === "object" ? ti.run : null;
  if (r && Number.isFinite(r.speed)) return runOf(r.speed);
  if (r && Number.isFinite(r.vx) && Number.isFinite(r.vy)) return runOf(Math.hypot(r.vx, r.vy));
  if (ti.platform === "set" || ti.platform === "resetting") return 0;
  if (s.drop && s.drop.boot) return 0.8;
  return ti.platform === "moving" ? 0.5 : 0;
}

// The earliest he may let a throw go.
function earliest(s) {
  const c = clockOf(s) || NONE;
  if (Number.isFinite(c.release)) return c.release;
  if (s.formDef || s.formation) {
    try { const v = earliestRelease(s); if (Number.isFinite(v)) return v; } catch { /* a bare state */ }
  }
  return 0;
}

// When a queued throw will leave, or NaN.
export function queuedAt(s) {
  const q = s.throwQueue;
  if (!q) return NaN;
  const at = queuedRelease(s);
  if (Number.isFinite(at)) return at;
  const d = s.drop || NONE, late = q.late && Number.isFinite(q.late.at) ? q.late.at : 0;
  return Math.max(num(q.t0, s.t) + (timed(s) ? LEAD : 0), earliest(s), num(d.shovel, 0), late);
}

// Where the takeback should be `left` seconds before full cock, for a
// motion of `span` seconds. 0 before the load begins.
export function cockBefore(left, span) {
  const back = span - ACCEL;
  if (left <= 0) return 1;
  if (left < back) return lerp(1, PART, left / back);
  return PART * clamp(1 - (left - back) / LOAD, 0, 1);
}

const lagOf = (s) => (s.ball && s.ball.T > 0 ? releaseLag(s.ball) : RELEASE);
// Seconds of motion a known throw shows. The simulation's own start is
// followed within what a real motion spans.
export function knownSpan(s, ti, span) {
  return Number.isFinite(ti.windT) && ti.windT < ti.t ? clamp(ti.t + lagOf(s) - ti.windT, span * 0.8, span * 1.25) : span;
}

// The takeback of a known throw at `t`.
export function knownCock(s, ti, t, span) {
  const lag = lagOf(s);
  const top = ti.t + lag - Math.min(ACCEL, lag), first = snapDuration(s), use = knownSpan(s, ti, span);
  const room = top - first, need = use - ACCEL + LOAD;
  if (room <= 0) return 0;
  // Straight out of the catch the whole of it is squeezed in.
  const k = room < need ? need / Math.max(room, 0.08) : 1;
  let cock = cockBefore((top - t) * k, use);
  // Pressed long before it could go, the hands load then and wait.
  const early = num(ti.windT, num(ti.commandT, ti.t));
  if (early < top - need - 0.05) cock = Math.max(cock, PART * smooth(Math.max(early, first), Math.max(early, first) + 0.15, t));
  return cock;
}

// One step of a live takeback. `left`: seconds to full cock, or NaN while
// the throw is only being held. `top`: how far a hold takes it.
export function liveCock(cock, left, span, top, dt) {
  const back = span - ACCEL, most = dt / QUICKEST;
  // A press answers at once.
  const pace = cock < PART ? PART / 0.06 : (1 - PART) / (back * 0.8);
  if (!Number.isFinite(left)) return cock >= top ? cock : Math.min(top, cock + Math.min(most, pace * dt));
  if (cock >= 1) return 1;
  if (left <= 0) return Math.min(1, cock + most);
  if (left > back) {
    // Called early, the hands load at once and wait there for the moment.
    return cock >= PART ? cock : Math.min(PART, cock + Math.min(most, Math.max(pace, (PART - cock) / (left - back)) * dt));
  }
  // Whatever is left is fitted into the time there is.
  return Math.min(1, cock + Math.min(most, ((1 - cock) / left) * dt));
}

// ---- The exchange.
export const REACH = 0.25, PULL = 0.24;
export const createMesh = () => ({ on: false, kind: "", rb: null, t: 0, go: 0, meet: 0, out: 0, home: 0, x: NaN, y: NaN, given: null, one: false, gives: false });

// Fits the reach, the ride and the pull to s.mesh. `given`: when the ball
// is known to be handed over, or -1. The window t0..t1 may be the ride
// itself or take in the reach and the pull; either way the ride keeps
// near the lengths seen on tape.
export function readMesh(X, s, given = -1) {
  const M = meshOf(s);
  X.on = !!M;
  if (!M) return X;
  const d = s.drop || NONE, snap = snapDuration(s), under = snap <= SNAP_TIME.center;
  X.kind = M.kind === "handoff" || M.kind === "rpo" || M.kind === "option" || M.kind === "fake" ? M.kind : d.run ? "handoff" : d.option ? "option" : d.rpo || d.mesh ? "rpo" : "fake";
  X.rb = M.rb && typeof M.rb === "object" ? M.rb.id : M.rb ?? null;
  X.x = num(M.x, NaN); X.y = num(M.y, NaN);
  X.given = M.given == null ? null : !!M.given;
  X.one = under;
  const t = given >= 0 ? given : M.t, pre = t - num(M.t0, NaN), post = num(M.t1, NaN) - t;
  const usual = under ? 0.16 : X.kind === "fake" ? 0.2 : 0.26;
  const fits = (v) => v >= 0.08 && v <= 0.4;
  let meet, out, reach = REACH;
  if (X.kind !== "fake") {
    // The ball changes hands at `t`, so the ride leads up to it, whether
    // or not it will be given.
    out = t;
    meet = t - (fits(pre) ? pre : fits(post) ? post : usual);
  } else if (pre >= 0.03 && post >= 0.03 && fits(pre + post)) { meet = t - pre; out = t + post; }
  else if (fits(pre)) { meet = t - pre; out = t; }
  else if (fits(post)) { meet = t; out = t + post; }
  else { meet = t - usual / 2; out = t + usual / 2; }
  if (pre > 0.4 && pre < 1) reach = clamp(t - pre < meet ? meet - (t - pre) : REACH, 0.2, 0.35);
  // Not before the snap is in his hands. With little room all of it is
  // squeezed in, and the ball is still out when it changes hands.
  const first = snap + (under ? 0.2 : 0.02), room = out - first, need = out - meet + reach;
  if (room < need) {
    const k = Math.max(room, 0.12) / need;
    meet = out - (out - meet) * k; reach *= k;
  }
  X.t = t; X.go = meet - reach; X.meet = meet; X.out = out; X.home = out + PULL;
  X.gives = given >= 0 || X.kind === "handoff";
  return X;
}

// How far out the ball is at `t`, and how far through the ride.
export function meshRide(X, t, pull = X.out) {
  const up = smooth(X.go, X.meet, t);
  return X.gives ? up : up * (1 - smooth(pull, pull + PULL, t));
}
export const meshFeed = (X, t) => smooth(X.meet - 0.08, X.out, t);

// Seconds the empty hands stay in at the belly after a give.
export function foldFor(s, at) {
  const C = s.carryOut;
  if (C && typeof C === "object" && Number.isFinite(C.t1)) return clamp((C.t1 - at) * 0.4, 0.5, 0.75);
  return 0.6;
}
