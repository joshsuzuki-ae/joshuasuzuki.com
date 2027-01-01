// When things happen for the hands, read off what the simulation tells
// (anim/sim-read.js) and, where a snap tells less, off its drop. The
// lengths of the motions themselves are those measured on tape. Everything here only
// reads, and judges each record at the moment being drawn, so a replay
// and a cut into its middle land where live play does.
import { snapDuration, SNAP_TIME } from "../../../../js/gameday/ball.js";
import { releaseLag, RELEASE } from "../../../../js/gameday/motion.js";
import { earliestRelease } from "../../../../js/sim/engine.js";
import { WINDUP } from "../../../../js/sim/play-clock.js";
import { clamp, lerp, smooth } from "../../locomotion/math.js";
import { measured, clockOf, meshOf, queuedRelease } from "../../sim-read.js";

const num = (v, d) => (Number.isFinite(v) ? v : d);
const NONE = Object.freeze({});

// Whether this snap carries the measured timing.
export const timed = (s) => !!s && (measured(s) || !!clockOf(s));
// The play fake as the simulation lays it (s.playAction), or null.
export const actionOf = (s) => { const A = s && s.playAction; return A && typeof A === "object" && Number.isFinite(A.t) ? A : null; };

// ---- The drop.
// How each way of dropping shows in the hands. `open`: how far the
// shoulders turn to the throwing side. `bob`, `rock`: how much of each
// step reaches the ball. `low`: how far under the carry it rides; below
// 0 it rides higher, so the camera trailing a long drop leaves it in view.
const STYLES = {
  shuffle: { open: 0.8, bob: 1.15, rock: 0.9, low: -0.04 },
  crossover: { open: 1.5, bob: 1, rock: 1.5, low: -0.05 },
  backpedal: { open: 0.5, bob: 1.3, rock: 0.7, low: -0.04 },
  // Straight back from under center he still turns his shoulders some.
  opened: { open: 0.8, bob: 1.25, rock: 0.8, low: -0.05 },
  roll: { open: 0.5, bob: 1, rock: 1, low: -0.04 },
  mesh: { open: 0, bob: 1, rock: 1, low: 0 },
};

export const createDrop = () => ({ on: false, timed: false, start: 0, end: 0, steps: 0, rate: 3.6, style: "", open: 1, bob: 1, rock: 1, low: 0.02, roll: 0, boot: false, after: 0, plant: 0 });

// Steps a second on a drop of `steps` steps over `span` seconds. The
// steps themselves fill the quicker middle of that span.
export function dropRate(steps, span) {
  if (!(steps >= 1) || !(span > 0.2)) return 3.6;
  return clamp((steps + 0.5) / (span * 0.85), 3.1, 4.2);
}

export function readDrop(D, s) {
  D.on = !!s; D.timed = timed(s);
  if (!D.on) return D;
  const c = clockOf(s) || NONE, d = s.drop || NONE, snap = snapDuration(s), under = snap <= SNAP_TIME.center;
  D.start = clamp(num(c.dropStart, under ? 0.2 : D.timed ? snap : 0.1), 0, 4);
  D.end = num(c.dropEnd, num(d.setTime, 0));
  const A = actionOf(s);
  D.boot = !!d.boot || (!!A && A.kind === "boot");
  D.steps = num(c.steps, 0);
  const mesh = meshOf(s);
  // After a fake the drop proper begins.
  D.after = mesh && (mesh.kind === "fake" || (!mesh.kind && d.fake > 0)) ? mesh.t : A ? A.t : num(d.fake, 0);
  D.rate = dropRate(D.steps, D.end - D.start);
  let style = STYLES[c.style] ? c.style : D.boot ? "roll" : under || D.steps > 3 || (!D.steps && D.end - D.start > 1.25) ? "crossover" : "shuffle";
  if (style === "backpedal" && under) style = "opened";
  if (d.run || d.rpo || d.option || d.shovel) style = "mesh";
  D.style = style;
  const k = STYLES[style];
  D.open = k.open; D.bob = k.bob; D.rock = k.rock; D.low = D.timed ? k.low : 0.02;
  // Which way a rollout goes, +1 toward +x on the field.
  D.roll = 0;
  if (A && A.kind === "boot" && num(A.side, 0)) D.roll = -Math.sign(A.side);
  else if (style === "roll" || D.boot) {
    const P = s.dropPath, last = Array.isArray(P) && P.length ? P[P.length - 1] : s.dropTarget, from = s.qbStart;
    const dx = last && from ? num(last.x - from.x, 0) : 0;
    D.roll = Math.abs(dx) > 1 ? Math.sign(dx) : Math.sign(num(s.bootSide, 0));
  }
  if (style === "mesh" || !(D.end > D.start + 0.1)) D.end = 0;
  else if (D.after > D.end - 0.3) D.after = Math.max(0, D.end - 0.3);
  // When his back foot goes down, a little before his body has settled.
  D.plant = D.end > 0 && Number.isFinite(c.setAt) ? clamp(c.setAt + 0.12, Math.max(D.start + 0.3, D.end - 0.25), D.end) : D.end;
  return D;
}

// 0..1 how far the drop has his shoulders at `t`.
export function droppingAt(D, t) {
  if (!(D.end > 0)) return 0;
  const from = Math.min(Math.max(D.start, D.after), D.end - 0.3), span = Math.max(0.3, D.end - from);
  const end = D.plant > 0 ? Math.min(D.end, D.plant) : D.end;
  return smooth(from - 0.12, from + Math.min(0.5, span * 0.45), t) * (1 - smooth(end - Math.min(0.35, span * 0.4), end + 0.08, t));
}

// How much more of each step reaches the hands at `sp` yards a second.
// Short drops and pocket moves are slow and still step.
export const dropGain = (sp) => 1 + 0.9 * smooth(0.4, 1.3, sp) * (1 - smooth(2.8, 5, sp));
// And how much more again the slowest drops need for each step to show.
export const slowGain = (sp) => 1 + 0.7 * smooth(0.5, 1.1, sp) * (1 - smooth(1.6, 2.6, sp));

// ---- Pocket moves.
export const createHitch = () => ({ x: 0, y: 0, d: 0, roll: 0, square: 0, on: 0 });
const TAIL = 0.3; // seconds the ball takes to settle after a move
const bump = (u) => (u <= 0 || u >= 1 ? 0 : Math.sin(Math.PI * u) ** 2);

// What the pocket moves under way at `t` do to the carry. `face` is the
// way the hands face. Only moves already begun count.
export function hitchAt(H, list, t, face, beats = null) {
  H.x = H.y = H.d = H.roll = H.square = H.on = 0;
  if (!Array.isArray(list) || !list.length) return H;
  const c = Math.cos(face), n = Math.sin(face);
  for (let i = list.length - 1; i >= 0; i--) {
    const r = list[i];
    if (!r || !Number.isFinite(r.t0) || t < r.t0) continue;
    const dx = num(r.dx, 0), dy = num(r.dy, 0), far = Math.hypot(dx, dy), slide = r.kind === "slide";
    // One short step, or two or three on a longer climb or slide.
    const one = r.kind === "climb" ? far < 0.5 : r.kind !== "slide" || far < 0.7;
    const span = clamp(num(r.t1, r.t0 + (one ? 0.5 : 0.75)) - r.t0, 0.25, 1.6), e = t - r.t0;
    if (e > span + TAIL) continue;
    const right = far > 0.02 ? (dx * n - dy * c) / far : 0, ahead = far > 0.02 ? (dx * c + dy * n) / far : slide ? 0 : 1;
    // A reset in place still shows.
    const k = lerp(0.65, 1.1, smooth(0.05, one ? 0.45 : 1.1, far));
    const u = clamp(e / span, 0, 1), whole = bump(u), late = e - span * 0.75;
    const settle = late > 0 ? Math.exp(-8 * late) * Math.sin(2 * Math.PI * 2.8 * late) * (1 - smooth(span, span + TAIL, e)) : 0;
    if (one) {
      // Push off the back foot, gather under the hips, reset the front.
      const top = beatIn(beats, r.t0, span), push = bump(u / (2 * top)), reset = bump((u - top - 0.15) / (0.85 - top)), side = slide && Math.abs(right) < 0.3 ? 0.6 : right;
      H.y += k * ((slide || ahead < -0.3 ? 0.035 : 0.065) * push - 0.025 * reset - 0.012 * settle);
      H.d += k * 0.05 * whole * ahead;
      H.x += k * (slide ? 0.1 : 0.06) * whole * side;
      H.roll += k * (slide ? 0.08 * whole * side : 0.06 * (push - reset) * (Math.abs(right) > 0.3 ? right : 0.7));
      if (slide) H.square = Math.max(H.square, whole);
    } else {
      const steps = r.kind === "climb" ? clamp(Math.round(span / 0.24), 3, 4) : clamp(Math.round(span / 0.3), 2, 4), env = smooth(0, 0.25, u) * (1 - smooth(0.75, 1, u));
      const ph = u * steps, beat = Math.sin(2 * Math.PI * ph), sway = Math.sin(Math.PI * ph);
      const side = slide && Math.abs(right) < 0.3 ? 1 : right;
      H.y += k * ((slide ? 0.03 : 0.04) * env + (r.kind === "climb" ? 0.024 : 0.03) * beat * env - 0.012 * settle);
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

// How far through a hitch its push peaks: toward the rhythm beat it
// leads into, when one falls inside it.
function beatIn(beats, t0, span) {
  if (Array.isArray(beats)) for (let i = 1; i < beats.length; i++) {
    const u = (beats[i] - t0) / span;
    if (u > 0.15 && u < 0.9) return clamp(lerp(0.3, u, 0.5), 0.25, 0.42);
  }
  return 0.3;
}

// Where a snap tells its rhythm beats and no pocket moves at all, each
// beat after the top gets a small hitch of its own.
export function beatsAt(H, beats, t) {
  if (!Array.isArray(beats)) return H;
  for (let i = 1; i < beats.length; i++) {
    const b = beats[i];
    if (!Number.isFinite(b)) continue;
    const span = clamp(num(b - beats[i - 1], 0.45), 0.3, 0.6), u = (t - b + span * 0.6) / span;
    if (u <= 0 || u >= 1) continue;
    const push = bump(u / 0.6), reset = bump((u - 0.45) / 0.55);
    H.y += 0.04 * push - 0.015 * reset;
    H.d += 0.03 * bump(u);
    H.roll += 0.03 * (push - reset);
    H.on = Math.max(H.on, bump(u));
  }
  return H;
}

// ---- The throw.
// Seconds from full cock to release on screen, a little over the 0.07
// measured on tape. The takeback runs straight into the swing, so the
// ball never waits at full cock.
export const SWING = 0.1;
export const LOAD = 0.06; // seconds both hands carry it toward the shoulder first
export const PART = 0.18; // how far cocked the hands part
export const QUICKEST = 0.13; // least seconds the whole takeback may be squeezed into
export const HELD = 0.8; // how far a throw only held is taken back
// Seconds before the release that the takeback ends and the swing begins.
export const swingOf = (lag) => Math.min(SWING, lag);
const LEAD = WINDUP > 0 ? WINDUP : 0.15; // least seconds from the command to the release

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
  const d = s.drop || NONE;
  // Pressed before an RPO's mesh, it waits until the ride is over.
  const ride = d.ride > 0 && num(q.t0, s.t) < num(d.mesh, 0) && !s.scramble && !s.qbRunner ? d.ride : 0;
  if (Number.isFinite(at)) return Math.max(at, ride);
  const late = q.late && Number.isFinite(q.late.at) ? q.late.at : 0;
  return Math.max(num(q.t0, s.t) + (timed(s) ? LEAD : 0), earliest(s), num(d.shovel, 0), late, ride);
}

// Where the takeback should be `left` seconds before full cock, for a
// motion of `span` seconds. 0 before the load begins.
export function cockBefore(left, span) {
  const back = span - SWING;
  if (left <= 0) return 1;
  if (left < back) return lerp(1, PART, left / back);
  return PART * clamp(1 - (left - back) / LOAD, 0, 1);
}

const lagOf = (s) => (s.ball && s.ball.T > 0 ? releaseLag(s.ball) : RELEASE);
// Seconds of motion a known throw shows. The simulation's own windup is
// shorter than a real one, so the rest is taken up before it; a longer
// windup than usual lengthens the motion a little.
export function knownSpan(s, ti, span) {
  if (!Number.isFinite(ti.windT)) return span;
  const told = ti.t - ti.windT;
  return told > LEAD ? Math.min(span * 1.25, span + (told - LEAD) * 0.5) : span;
}

// The takeback of a known throw at `t`.
export function knownCock(s, ti, t, span) {
  const lag = lagOf(s);
  const top = ti.t + lag - swingOf(lag), first = snapDuration(s), use = knownSpan(s, ti, span);
  const room = top - first, need = use - SWING + LOAD;
  if (room <= 0) return 0;
  // Straight out of the catch the whole of it is squeezed in.
  const k = room < need ? need / Math.max(room, 0.08) : 1;
  let cock = cockBefore((top - t) * k, use);
  // Pressed long before it could go, the hands load then and wait.
  const early = Math.max(first, Math.min(heldUntil(s), ti.t), Math.min(num(ti.commandT, ti.t), num(ti.windT, ti.t)));
  if (early < top - need - 0.05) cock = Math.max(cock, PART * smooth(early, early + 0.15, t));
  return cock;
}

// Until when a throw called during an RPO's mesh stays in the ride.
export function heldUntil(s) {
  const d = s.drop || NONE, M = meshOf(s);
  return M && M.kind === "rpo" && d.ride > 0 ? M.t + 0.08 : 0;
}

// One step of a live takeback. `left`: seconds to full cock, or NaN while
// the throw is only being held. `top`: how far a hold takes it.
export function liveCock(cock, left, span, top, dt) {
  const back = span - SWING, most = dt / QUICKEST, need = back + LOAD;
  // A press answers at once and the takeback keeps going at an even pace.
  const pace = (1 - PART) / back;
  if (!Number.isFinite(left)) {
    if (cock >= top) return cock;
    // Held on, it slows toward where it waits and never stops dead.
    return Math.min(top, cock + Math.min(most, Math.min(pace, 0.12 + 6.5 * (top - cock)) * dt));
  }
  if (cock >= 1) return 1;
  if (left <= 0) return Math.min(1, cock + most);
  if (left > need) {
    // Called early, the hands load at once and wait there for the moment.
    return cock >= PART ? cock : Math.min(PART, cock + Math.min(most, Math.max(PART / 0.1, (PART - cock) / (left - need)) * dt));
  }
  if (left > back && cock < PART) {
    // The load fills what is left before the hands part.
    return Math.min(PART, cock + Math.min(most, Math.max((PART - cock) / (left - back), 0.5) * dt));
  }
  // Whatever is left is fitted into the time there is.
  return Math.min(1, cock + Math.min(most, ((1 - cock) / left) * dt));
}

// 0..1 how hurried a takeback is that has `left` seconds for the rest.
export function hurryOf(left, cock, span) {
  const need = (1 - cock) * (span - SWING) / (1 - PART);
  return smooth(0.95, 0.6, left / need);
}

// ---- The exchange.
export const REACH = 0.25, PULL = 0.24;
export const createMesh = () => ({ on: false, kind: "", rb: null, t: 0, go: 0, meet: 0, out: 0, home: 0, x: NaN, y: NaN, given: null, one: false, gives: false, rides: false, planned: false, qx: 0, qy: 0, crosses: null, head: NaN, reads: false, way: 0, cut: Infinity });

// Fits the reach, the ride and the pull to s.mesh. `given`: when the ball
// is known to be handed over, or -1. The window t0..t1 sets how long the
// hands share the ball, kept near the lengths seen on tape.
export function readMesh(X, s, given = -1) {
  const M = meshOf(s);
  X.on = !!M;
  if (!M) return X;
  const d = s.drop || NONE, snap = snapDuration(s), under = snap <= SNAP_TIME.center;
  X.kind = M.kind === "handoff" || M.kind === "rpo" || M.kind === "option" || M.kind === "fake" ? M.kind : d.run ? "handoff" : d.option ? "option" : d.rpo || d.mesh ? "rpo" : "fake";
  X.rb = M.rb && typeof M.rb === "object" ? M.rb.id : M.rb ?? null;
  X.x = num(M.x, NaN); X.y = num(M.y, NaN);
  X.given = M.given == null ? null : !!M.given;
  // Under center a handoff goes out in one hand. A fake keeps both, as
  // the stand-in hands that show it first do.
  X.one = X.kind !== "fake" && (M.hands === 1 || M.hands === 2 ? M.hands === 1 : under);
  X.rides = X.kind === "rpo" && d.ride > 0;
  // An RPO or an option that plans its mesh keeps that plan when the
  // ball is kept early, and `cut` is when it was pulled out of it.
  X.reads = (X.kind === "rpo" || X.kind === "option") && Number.isFinite(M.at) && Number.isFinite(M.qx + M.qy);
  const early = X.reads && given < 0 && !!M.early && M.at > M.t;
  X.cut = early ? M.t : Infinity;
  const t = given >= 0 ? given : early ? M.at : M.t;
  // The decision rewrote the window; `reach` still tells the planned one.
  const told0 = early && Number.isFinite(M.reach) && M.reach > 0 ? clamp(M.at - M.reach - 0.25, 0.08, 0.25) : NaN;
  const pre = Number.isFinite(told0) ? told0 : Math.max(0, M.t - num(M.t0, M.t)), post = Number.isFinite(told0) ? 0.26 - told0 : Math.max(0, num(M.t1, M.t) - M.t);
  // A late exchange moves `t` and leaves t0 behind, so the half after
  // counts most. A window set mostly before `t` counts whole.
  const half = post > 0.04 ? post : pre, told = half > 0.025;
  const whole = pre > half && post > 0.04 ? Math.max(half * 2, Math.min(pre + post, 0.3)) : half * 2;
  // A called run also tells where he stands for it and how the back comes.
  X.planned = Number.isFinite(X.x + X.y + M.qx + M.qy);
  X.qx = num(M.qx, 0); X.qy = num(M.qy, 0);
  X.crosses = typeof M.cross === "boolean" ? M.cross : M.track === "cross" ? true : M.track === "same" || M.track === "center" ? false : null;
  X.head = num(M.head, NaN);
  // A laid fake tells the same: where he stands, which way it goes and
  // whether the back crosses in front of him.
  const A = X.kind === "fake" ? actionOf(s) : null;
  X.way = A ? Math.sign(num(A.side, 0)) : 0;
  if (X.way) {
    if (A.qb && Number.isFinite(X.x + X.y + A.qb.x + A.qb.y)) { X.planned = true; X.qx = A.qb.x; X.qy = A.qb.y; }
    X.crosses = !!A.cross; X.head = X.way > 0 ? 0 : Math.PI;
    if (Number.isFinite(A.off)) X.cut = A.off;
  }
  let meet, out, reach = REACH;
  if (Number.isFinite(M.reach) && Number.isFinite(M.t0) && !early) reach = clamp(M.t0 - M.reach, 0.18, 0.32);
  if (X.kind !== "fake") {
    // The ball changes hands at `t`, so the ride leads up to it, whether
    // or not it will be given. One hand touches briefly, two ride longer.
    const ride = under ? clamp(told ? half : 0.16, 0.13, 0.2) : clamp(told ? whole : 0.26, 0.2, 0.35);
    out = t; meet = t - ride;
  } else {
    const ride = clamp(told ? (pre + post) * 0.8 : 0.2, 0.15, 0.25), mid = told ? t + clamp((post - pre) / 2, -0.1, 0.1) : t;
    meet = mid - ride / 2; out = mid + ride / 2;
  }
  // Not before the snap is in his hands. With little room all of it is
  // squeezed in, and the ball is still out when it changes hands.
  const first = snap + (under ? 0.2 : 0.04), room = out - first, need = out - meet + reach;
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
// How far through the whole reach and ride, at an even pace.
export const meshDrive = (X, t) => clamp((t - X.go) / Math.max(0.1, X.out - X.go), 0, 1);

// Seconds the empty hands stay in at the belly after a give.
export function foldFor(s, at) {
  const C = s.carryOut;
  if (C && typeof C === "object" && Number.isFinite(C.t1)) return clamp((C.t1 - at) * 0.5, 0.5, 0.75);
  return 0.6;
}

// Which way across the field (+1 toward +x) a fake is offered when the
// plan puts it straight in line with him: to the side the back lined up
// on, away from a boot, or the way the back's route goes.
export function fakeSide(s, rb) {
  const A = actionOf(s);
  if (A && num(A.side, 0)) return Math.sign(A.side);
  const usual = s.bootSide ? -Math.sign(s.bootSide) : 1;
  if (!rb) return usual;
  const from = s.qbStart || s.qb, home = rb.home || rb, route = rb.route || NONE;
  if (!from || !Number.isFinite(home.x)) return usual;
  const mid = s.bootSide || !s.dropTarget ? from.x : s.dropTarget.x;
  if (Math.abs(home.x - mid) > 0.5) return Math.sign(home.x - mid);
  if (s.bootSide) return usual;
  if (Array.isArray(route.pts)) for (const w of route.pts) if (w && !w.window && Math.abs(w.x - home.x) > 0.2) return Math.sign(w.x - home.x);
  return Math.sign(num(route.side, 0) || num(rb.alignSide, 0)) || usual;
}
