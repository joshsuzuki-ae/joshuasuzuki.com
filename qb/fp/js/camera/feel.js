// How first person's cameras carry themselves once the page asks for it
// (ctx.polish in view.js). No DOM or WebGL here, and the simulation is only
// read.
//
// While he can still aim, everything here is an offset on the drawn camera
// and never turns it sideways: the weight of his steps, a lean into a slide
// across the pocket, the settle as he plants. Once the ball is gone the
// camera is free, and watches the play the way an operator would: one
// planned turn onto the catch, one lens chosen for how far away it is, a
// tilt that keeps a high throw in the picture, and a rise over the men
// standing in the way.
import { arcAt, createFollow, followSet, followTo, spring } from "../../../js/gameday/interpolate.js";

const DOWNFIELD = Math.PI / 2;
const DEG = Math.PI / 180;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (k) => {
  const c = clamp(k, 0, 1);
  return c * c * (3 - 2 * c);
};
const ease = (dt, k) => 1 - Math.exp(-dt * k);
function wrap(a) {
  let d = a % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
const tanOf = (fov) => Math.tan((fov * DEG) / 2);
const fovOf = (t) => (2 * Math.atan(t)) / DEG;

// ------------------------------------------------------------ motion

// A minimum-jerk move of an offset back to nothing over T seconds, from
// offset e, speed v and acceleration a.
export function settleFrom(e, v, a, T) {
  const T2 = T * T;
  const T3 = T2 * T;
  const c3 = (-20 * e - 12 * v * T - 3 * a * T2) / (2 * T3);
  const c4 = (30 * e + 16 * v * T + 3 * a * T2) / (2 * T3 * T);
  const c5 = (-12 * e - 6 * v * T - a * T2) / (2 * T3 * T2);
  return { e, v, a, c3, c4, c5, T, t: 0 };
}
const S3 = { e: 0, v: 0, a: 0 };
function settleAt(m) {
  if (!m || m.t >= m.T) {
    S3.e = S3.v = S3.a = 0;
    return S3;
  }
  const t = m.t;
  S3.e = m.e + t * (m.v + t * (m.a / 2 + t * (m.c3 + t * (m.c4 + t * m.c5))));
  S3.v = m.v + t * (m.a + t * (3 * m.c3 + t * (4 * m.c4 + t * 5 * m.c5)));
  S3.a = m.a + t * (6 * m.c3 + t * (12 * m.c4 + t * 20 * m.c5));
  return S3;
}

// One channel of a free camera. `g` is the goal, filtered and carried on at
// the goal's own speed so a steady runner is not left behind; a planned
// move takes up whatever gap there was when the goal changed hands.
export function createTrack(x = 0) {
  return { x, v: 0, a: 0, g: x, gv: 0, raw: x, move: null, fresh: false };
}
export function trackSet(k, x, v = 0) {
  k.x = k.g = k.raw = x;
  k.v = v;
  k.a = k.gv = 0;
  k.move = null;
  k.fresh = false;
  return x;
}
// Start a planned move from where the channel is onto `goal`, which is
// where the goal will be at the end of the frame about to be advanced.
export function trackPlan(k, goal, gv, T, most = Infinity) {
  k.g = k.raw = goal;
  k.gv = gv;
  k.fresh = true;
  k.move = settleFrom(k.x - goal, clamp(k.v - gv, -most, most), clamp(k.a, -most * 8, most * 8), Math.max(0.05, T));
}
// Advance. `gv` is the goal's speed, `w` how quickly the filtered goal
// closes on it. `top` caps the filtered goal's speed.
export function trackTo(k, goal, gv, w, dt, top = Infinity) {
  if (!(dt > 0)) return k.x;
  const n = Math.max(1, Math.ceil(dt * 120 - 1e-6));
  const h = dt / n;
  if (k.fresh) {
    // Back up one frame along the goal's path.
    k.fresh = false;
    k.g = k.raw = goal - k.gv * dt;
    k.move = settleFrom(k.x - k.g, k.move.v, k.move.a, k.move.T);
  }
  const g0 = k.raw;
  for (let i = 1; i <= n; i++) {
    const to = g0 + ((goal - g0) * i) / n;
    // Critically damped about the moving goal.
    const d = k.g + gv * h - to;
    const c = k.gv - gv + w * d;
    const ex = Math.exp(-w * h);
    let ng = to + (d + c * h) * ex;
    k.gv = gv + (k.gv - gv - w * c * h) * ex;
    if (top < Infinity && Math.abs(k.gv) > top) {
      k.gv = clamp(k.gv, -top, top);
      ng = k.g + k.gv * h;
    }
    k.g = ng;
  }
  k.raw = goal;
  if (k.move) {
    k.move.t += dt;
    if (k.move.t >= k.move.T) k.move = null;
  }
  const m = settleAt(k.move);
  const x = k.g + m.e;
  const v = k.gv + m.v;
  k.a = (v - k.v) / dt;
  k.v = v;
  k.x = x;
  return x;
}

// Brings a channel to rest over T seconds. Moving, it carries on the way it
// was going, about as far as pulling up takes and a little toward `goal`
// when that lies further on, and never turns back. `still` is how far is
// too little to count as moving. Returns where it stops.
export function trackStop(k, goal, T, still = 0.01) {
  const speed = Math.abs(k.v);
  const dir = k.v < 0 ? -1 : 1;
  const run = speed * T;
  const ahead = (goal - k.x) * dir;
  const on = k.x + dir * clamp(ahead, 0.45 * run, 0.7 * run + still);
  const to = lerp(goal, on, smooth(run / (4 * still)));
  k.a = dir * clamp(k.a * dir, (-3 * speed) / T, 0);
  trackPlan(k, to, 0, T);
  return to;
}

// ------------------------------------------------------------ the lens

// The lens for watching a man `far` yards off: he fills about `fill` of the
// picture's height, between `tight` and `wide` degrees.
export const WATCH = Object.freeze({ fill: 0.118, tight: 37, wide: 60, close: 66, body: 2.05, seat: 0.1, chest: 1.15 });
export function watchLens(far) {
  const half = WATCH.body / (2 * WATCH.fill);
  // (Eased toward the limits, so a runner going away doesn't stop the zoom dead.)
  const want = Math.log(half / Math.max(2, far));
  const lo = Math.log(tanOf(WATCH.tight));
  const hi = Math.log(tanOf(WATCH.wide));
  const mid = (lo + hi) / 2;
  const span = (hi - lo) / 2;
  const fov = fovOf(Math.exp(mid + span * Math.tanh((want - mid) / span)));
  // Right beside him the whole man needs the pocket's lens.
  return lerp(fov, WATCH.close, 1 - smooth((far - 3) / 6));
}

// ------------------------------------------------------------ seeing over men

// How far the view may rise over his eyes to see the catch past the men in
// between. `most` yards in all, the deep ball's rise included, for a catch
// `full` yards off; `short` at `near` yards; nothing inside `none`.
export const OVER = Object.freeze({ most: 1.2, short: 0.7, none: 8, near: 14, full: 24, top: 2.1, see: 1.3, core: 0.4, edge: 1.0, gap: 2.6, from: 1.3 });

// The eye height that sees a point `see` high at (x, y) over everyone
// between, looking `ahead` seconds on.
export function clearHeight(s, ex, ey, ez, x, y, skip, ahead = 0) {
  const dx = x - ex;
  const dy = y - ey;
  const far = Math.hypot(dx, dy);
  if (far < 5) return ez;
  let need = ez;
  for (let side = 0; side < 2; side++) {
    const list = side ? s.defense : s.offense;
    if (!list) continue;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p === s.qb || p.id === skip || p.down > 0) continue;
      const px = p.x + (p.vx || 0) * ahead - ex;
      const py = p.y + (p.vy || 0) * ahead - ey;
      const along = (px * dx + py * dy) / far;
      if (along < OVER.from || along > far - OVER.gap) continue;
      const off = Math.abs(px * dy - py * dx) / far;
      if (off > OVER.edge) continue;
      const t = along / far;
      const z = (OVER.top - OVER.see * t) / (1 - t);
      if (z <= ez) continue;
      const k = (1 - smooth((off - OVER.core) / (OVER.edge - OVER.core))) * smooth((far - OVER.gap - along) / 2);
      need = Math.max(need, ez + (Math.min(z, ez + 3) - ez) * k);
    }
  }
  return need;
}
// The first part of a rise comes at once, so the view is clear of his own
// follow-through: `least` yards after any throw that carries `from` to
// `full` yards, and the move sets off with `push` (in units of the distance
// over the time squared) instead of gathering speed slowly.
export const CLEAR = Object.freeze({ least: 0.3, from: 4, full: 10, push: 20 });

export const overLimit = (far) => lerp(OVER.short, OVER.most, smooth((far - OVER.near) / (OVER.full - OVER.near))) * smooth((far - OVER.none) / (OVER.near - OVER.none));

// ------------------------------------------------------------ state

export function createFeel() {
  return {
    on: false,
    kept: false,
    of: null,
    mode: "",
    // weight, on the drawn camera
    gait: 0,
    stride: 0,
    vx: 0,
    vy: 0,
    svx: 0,
    svy: 0,
    px: 0,
    py: 0,
    dip: { x: 0, v: 0 },
    knock: 0,
    lean: createFollow(),
    nod: createFollow(),
    z: 0,
    pitch: 0,
    roll: 0,
    fov: 0,
    jolt: 0,
    joltT: 9,
    shaken: 0,
    arrive: 1,
    phase: "",
    // free camera
    free: false,
    what: "",
    yaw: createTrack(),
    tip: createTrack(),
    lens: createTrack(),
    high: createTrack(),
    fx: createTrack(),
    fy: createTrack(),
    ox: 0,
    oy: 0,
    gap: 0,
    close: null,
    hx: 0,
    hy: 0,
    cvx: 0,
    cvy: 0,
    since: 0,
    over: 0,
    least: 0,
    overT: 0,
    arc: null,
    ex: 0,
    ey: 0,
    ez: 1.8,
    held: null,
    stopped: false,
    blind: false,
    seen: 1.8,
    at: 0,
    rest: null,
    hand: null,
    fall: null,
  };
}

function rest(f, view) {
  f.stride = f.vx = f.vy = f.svx = f.svy = 0;
  f.px = view.x;
  f.py = view.y;
  f.dip.x = f.dip.v = f.knock = 0;
  followSet(f.lean, 0);
  followSet(f.nod, 0);
  f.z = f.pitch = f.roll = f.fov = 0;
  f.free = false;
  f.what = "";
  f.over = 0;
  f.arc = null;
  f.held = null;
  f.since = 0;
  f.rest = null;
  f.fall = null;
  f.close = null;
  f.least = 0;
}

// ------------------------------------------------------------ weight

// `step` yards a footfall, `bob` yards up and down at a full stride, `lean`
// radians into a hard slide, `nod` radians as he sets off or pulls up.
export const WEIGHT = Object.freeze({ step: 1.55, bob: 0.017, sway: 0.0045, lean: 0.009, nod: 0.006, dip: 0.03, full: 6 });

function weigh(f, view, s, ctx, dt, live) {
  const dx = view.x - f.px;
  const dy = view.y - f.py;
  f.px = view.x;
  f.py = view.y;
  const moved = Math.hypot(dx, dy);
  const calm = !!ctx.calm || !live || moved > 1.5;
  // His body's speed, from the simulation where it has one: the drawn eye
  // carries the sway of his head.
  const qb = s.qb || {};
  const sim = s.phase !== "presnap" && s.phase !== "dead";
  const vx = calm ? 0 : sim ? qb.vx || 0 : clamp(dx / dt, -9, 9);
  const vy = calm ? 0 : sim ? qb.vy || 0 : clamp(dy / dt, -9, 9);
  const k = ease(dt, 14);
  f.vx += (vx - f.vx) * k;
  f.vy += (vy - f.vy) * k;
  const slow = ease(dt, 3.2);
  f.svx += (f.vx - f.svx) * slow;
  f.svy += (f.vy - f.svy) * slow;
  const speed = Math.hypot(f.vx, f.vy);
  const want = calm ? 0 : clamp(speed / WEIGHT.full, 0, 1.15);
  f.stride += (want - f.stride) * ease(dt, want > f.stride ? 7 : 5);
  if (f.stride < 1e-4 && !want) f.stride = 0;
  // Longer steps the faster he goes.
  f.gait += ((Math.PI * speed) / (WEIGHT.step * (0.75 + 0.07 * speed))) * dt;

  const cy = Math.cos(view.yaw);
  const sy = Math.sin(view.yaw);
  const side = f.vx * sy - f.vy * cy; // to his right
  const push = (f.vx - f.svx) * cy + (f.vy - f.svy) * sy; // gathering speed ahead
  const brake = Math.hypot(f.vx - f.svx, f.vy - f.svy);
  followTo(f.lean, clamp(-side / 5, -1, 1) * WEIGHT.lean, 12, dt);
  followTo(f.nod, clamp(-push / 4, -1, 1) * WEIGHT.nod, 12, dt);
  // Knees give as he sets off and as he plants.
  f.knock *= Math.exp(-dt * 9);
  spring(f.dip, -WEIGHT.dip * smooth(brake / 4.5) - f.knock, 13, dt);

  const g = f.gait;
  // Each footfall: a soft low point and a rounder top.
  const fall = Math.cos(2 * g) * 0.85 + Math.cos(4 * g) * 0.15;
  const b = f.stride;
  f.z = fall * WEIGHT.bob * b + f.dip.x;
  f.roll = f.lean.out.x + Math.sin(g) * WEIGHT.sway * b;
  f.pitch = f.nod.out.x + Math.cos(2 * g + 0.9) * 0.0016 * b;
}

// ------------------------------------------------------------ after the release

const ARC = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };

// Where a throw sits in the picture, as shares of the half height: the ball
// no higher than `top`, the receiver's feet no lower than `feet` (the
// facemask's upper bar crosses at about 0.6 under the middle).
export const ARC_ROOM = Object.freeze({ top: 0.72, feet: 0.55, widen: 18, most: 0.26 });

// How a throw's arc sits in the picture from (ex, ey, ez). Returns the lens
// to watch it through and, along the flight, how far to tilt up for it.
function planArc(b, ex, ey, ez, wider, lens) {
  const far = Math.hypot(b.target.x - ex, b.target.y - ey);
  const low = Math.atan2(0.2 - ez, Math.max(2, far));
  const N = 24;
  const el = new Float64Array(N + 1);
  let top = -1;
  const known = b.T > 0 && b.from && Number.isFinite(b.vz0) && Number.isFinite(b.releaseT);
  for (let i = 0; i <= N; i++) {
    const t = (i / N) * (b.T || 1);
    if (known && arcAt(b, b.releaseT + t, ARC)) {
      const d = Math.hypot(ARC.x - ex, ARC.y - ey);
      // (Right out of his hand the ball is nobody's to follow.)
      el[i] = lerp(low, Math.atan2(ARC.z - ez, Math.max(1, d)), smooth((d - 3) / 6) * smooth((t - 0.1) / 0.3));
    } else el[i] = low;
    top = Math.max(top, el[i]);
  }
  // Widen part of the way toward holding the whole arc.
  const span = Math.min(1.6, Math.max(0, top - low));
  const fit = fovOf(Math.tan(span / 2) / ((ARC_ROOM.top + ARC_ROOM.feet) / 2) / wider);
  const fov = clamp(Math.max(lens, Math.min(fit, lens + ARC_ROOM.widen + 8 * smooth((span - 0.5) / 0.25))), WATCH.tight, 66);
  // A long, high throw is watched wide and closed in on as it comes down.
  const land = (b.T || 0) > 2.2 ? Math.max(lens, fov - 12) : fov;
  const tilt = new Float64Array(N + 1);
  for (let i = 0; i <= N; i++) {
    const t = tanOf(lerp(fov, land, smooth((i / N - 0.5) / 0.3))) * wider;
    const rest = restPitch(ez, far, Math.atan(t));
    const most = Math.max(0, low + Math.atan(ARC_ROOM.feet * t) - rest);
    tilt[i] = clamp(el[i] - Math.atan(ARC_ROOM.top * t) - rest, 0, Math.min(most, ARC_ROOM.most));
  }
  // One unhurried lift and fall: reach ahead of the ball and round it off.
  const wide = new Float64Array(N + 1);
  for (let i = 0; i <= N; i++) {
    let m = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(N, i + 6); j++) m = Math.max(m, tilt[j]);
    wide[i] = m;
  }
  const out = new Float64Array(N + 1);
  for (let i = 0; i <= N; i++) {
    let sum = 0;
    let wsum = 0;
    for (let j = -4; j <= 4; j++) {
      const w = Math.exp(-(j * j) / 8);
      sum += w * wide[clamp(i + j, 0, N)];
      wsum += w;
    }
    out[i] = (sum / wsum) * (1 - smooth((i / N - 0.75) / 0.25));
  }
  return { fov, land, tilt: out, N, T: b.T || 1, at: Number.isFinite(b.releaseT) ? b.releaseT : 0 };
}
function tiltAt(arc, t) {
  if (!arc) return 0;
  const u = clamp((t - arc.at) / arc.T, 0, 1) * arc.N;
  const i = Math.min(arc.N - 1, Math.floor(u));
  return lerp(arc.tilt[i], arc.tilt[i + 1], u - i);
}
// The pitch that seats a man `far` off a little under the middle.
const restPitch = (ez, far, half) => clamp(Math.atan2(WATCH.chest - ez, Math.max(2.5, far)) + Math.atan(WATCH.seat * smooth((far - 4) / 10) * Math.tan(half)), -0.4, 0.3);

// How long the turn onto a throw takes.
export function turnTime(off, flight, half) {
  const a = Math.abs(off);
  let T = 0.38 + 0.45 * Math.sqrt(a);
  // Outside the picture it has to be there well before the ball is.
  const out = smooth((a - half * 0.55) / (half * 0.8));
  const due = Math.max(0.26, flight * lerp(0.95, 0.62, out));
  T = Math.min(T, Math.max(due, lerp(0.58, 0.3, out)));
  return Math.max(T, (1.875 * a) / lerp(5, 11, out));
}

const who = (s) => (s.carrier && s.byId && s.byId[s.carrier] && s.carrier !== s.qb.id ? s.byId[s.carrier] : null);

// What the free helmet camera is for. Null leaves it to view.js.
function subject(s, ctx) {
  if (s.phase === "presnap" || s.phase === "live") return null;
  if (s.result && s.phase === "dead" && (s.result.kind === "sack" || s.result.kind === "scramble" || s.result.kind === "delay")) return null;
  if (s.qbRunner) return null;
  // Put on the ground himself, he goes down with his head.
  if (s.phase === "dead" && ctx.eye && ctx.head && ctx.eye[2] < 1.2) return null;
  const b = s.ball;
  if (s.phase === "air" && b && b.target && ctx.ball) return "air";
  if (s.incompleteTail && (s.incompleteTail.active || s.phase === "dead") && ctx.ball) return "tail";
  if (who(s)) return "carry";
  if (b && b.target && s.throwInfo) return "spot";
  return null;
}

// The eye height to rise to, over his own.
function wantOver(s, f, x, y, skip, ahead, far) {
  const ez = f.ez;
  let need = clearHeight(s, f.ex, f.ey, ez, x, y, skip, 0);
  if (ahead > 0.05) need = Math.max(need, clearHeight(s, f.ex, f.ey, ez, x, y, skip, Math.min(ahead, 0.8)));
  return clamp(need - ez, 0, overLimit(far));
}

// Drives the helmet camera once the ball is gone. `g` is view.js's goal.
// Of `kit`, `riseFull` is the deep ball's whole rise, `may` whether the view
// may rise at all and `wider` how much an upright screen widens the lens.
// Returns false to leave the frame to view.js.
function watch(f, view, s, ctx, g, dt, cut, kit) {
  const what = subject(s, ctx);
  if (!what) return false;
  const aspect = ctx.aspect > 0 ? ctx.aspect : 16 / 9;
  const wider = kit.wider;
  const lead = ctx.lead || 0;
  const now = s.t + lead;
  const b = s.ball || {};
  const eye = ctx.eye;
  // (Bent over in his follow-through, the view doesn't sink with him.)
  const rawZ = eye ? clamp(eye[2], 1.72, 2.05) : f.free && !cut ? f.ez : f.seen;
  const thrown = !!s.throwInfo && !s.throwInfo.throwaway && !b.throwaway;
  const begin = !f.free || cut;

  // Where the camera stands: over his eyes, which the world steadies once
  // the ball is gone. The world carries a camera aimed near them along with
  // them, so it is aimed from where they were last seen and any gap is kept
  // against them. A gap (under center the view can stand a step behind his
  // eyes) closes slowly.
  if (begin) {
    f.ox = cut ? 0 : view.x - g.x;
    f.oy = cut ? 0 : view.y - g.y;
    f.gap = Math.hypot(f.ox, f.oy);
    // (Within 0.2 yd the world has carried the camera on already.)
    if (f.gap > 3 || f.gap <= 0.2) f.ox = f.oy = f.gap = 0;
    f.close = f.gap > 0 ? settleFrom(1, 0, 0, 0.6 + 0.5 * f.gap) : null;
    f.ez = rawZ;
    f.over = 0;
    f.overT = 0;
    f.arc = null;
    f.since = 0;
    f.held = null;
    f.stopped = false;
    f.blind = cut && !eye;
  } else if (f.blind && eye) {
    // Cut in before the world had said where his eyes are: take them at once.
    f.blind = false;
    trackSet(f.high, f.high.x + rawZ - f.ez);
    f.ez = rawZ;
    f.since += dt;
  } else {
    // (Up with his eyes, and hardly down again while he watches.)
    f.ez += (rawZ - f.ez) * ease(dt, rawZ > f.ez ? 3 : 0.4);
    f.since += dt;
  }
  let left = 0;
  if (f.close) {
    f.close.t += dt;
    left = settleAt(f.close).e;
    if (f.close.t >= f.close.T) f.close = null;
  }
  f.ex = g.x + f.ox * left;
  f.ey = g.y + f.oy * left;

  // What to watch.
  let tx;
  let ty;
  let tvx = 0;
  let tvy = 0;
  let skip = null;
  let ahead = 0;
  const c = what === "carry" ? who(s) : null;
  const dead = s.phase === "dead" && what !== "tail";
  if (what === "air") {
    tx = b.target.x;
    ty = b.target.y;
    skip = b.targetId || (s.throwInfo && s.throwInfo.targetId);
    ahead = Math.max(0, (b.T || 1) - (now - (b.releaseT || 0)));
  } else if (what === "carry") {
    tx = c.x + (dead ? 0 : (c.vx || 0) * lead);
    ty = c.y + (dead ? 0 : (c.vy || 0) * lead);
    if (!dead) {
      tvx = c.vx || 0;
      tvy = c.vy || 0;
    }
    skip = c.id;
    ahead = 0.5;
  } else if (what === "tail") {
    const t = b.target || { x: ctx.ball[0], y: ctx.ball[1] };
    // Mostly where it came down: a bouncing ball doesn't drag the head about.
    tx = lerp(t.x, ctx.ball[0], 0.45);
    ty = lerp(t.y, ctx.ball[1], 0.45);
  } else {
    tx = b.target.x;
    ty = b.target.y;
  }
  if (begin || f.what !== what) {
    f.cvx = tvx;
    f.cvy = tvy;
  } else {
    const k = ease(dt, dead ? 5 : 7);
    f.cvx += (tvx - f.cvx) * k;
    f.cvy += (tvy - f.cvy) * k;
  }
  const near = Math.hypot(tx - f.ex, ty - f.ey);
  // A man right beside him is watched a few yards up the way he is going,
  // so the head doesn't whip round as he passes.
  const back = c && c.side === "D" ? -1 : 1;
  const push = Math.max(0, 5 - near);
  const ahead5 = (push * push) / 5;
  tx += f.cvx * 0.12 * (push / 5);
  ty += back * ahead5 + f.cvy * 0.12 * (push / 5);
  const dx = tx - f.ex;
  const dy = ty - f.ey;
  const far = Math.max(1.5, Math.hypot(dx, dy));

  // Height.
  const rise = kit.riseFull;
  // (As with the deep ball's rise, only after a throw.)
  if (kit.may && thrown && what !== "tail" && what !== "spot" && (!dead || begin)) {
    f.overT -= dt;
    if (begin || f.overT <= 0) {
      f.overT = 0.1;
      const reach = what === "carry" ? 0.5 : 0;
      f.over = Math.max(f.over, wantOver(s, f, tx + f.cvx * reach, ty + f.cvy * reach, skip, ahead, far));
    }
  }
  if (!kit.may) f.over = 0;
  const down = 1 - smooth(((ctx.deadFor || 0) - kit.hold) / kit.down);
  // (After the whistle the page asks for more when he is still hidden.)
  if (begin) f.least = kit.may && thrown && what === "air" ? CLEAR.least * smooth((near - CLEAR.from) / (CLEAR.full - CLEAR.from)) : 0;
  if (!kit.may) f.least = 0;
  const over = Math.max(rise, (ctx.calm ? 0.6 : 1) * Math.max(f.over, f.least)) * down;
  const z = f.ez + Math.max(over, Math.min(Math.max(over, OVER.most) + 0.3, over + (ctx.lift || 0)));

  // Lens.
  let fov = watchLens(near);
  if (what === "air") {
    if (!f.arc || begin) {
      const flight = b.T || 1;
      // A flick of a throw barely moves the lens before the catch.
      const part = lerp(0.55, 1, smooth((flight - 0.3) / 0.7));
      f.arc = planArc(b, f.ex, f.ey, z, wider, lerp(Math.min(view.fov, 66), fov, thrown ? part : part * 0.5));
      if (!Number.isFinite(b.releaseT)) f.arc.at = now;
    }
    fov = lerp(f.arc.fov, f.arc.land, smooth(((now - f.arc.at) / f.arc.T - 0.5) / 0.3));
    f.held = fov;
  } else if (what === "carry" && !dead) {
    // Out of a flick's wider lens it comes in; it opens only halfway at the catch.
    if (f.arc && fov > f.arc.land) fov = (fov + f.arc.land) / 2;
    f.held = fov;
  } else if (f.held === null) fov = f.held = fov;
  else if (!f.stopped && !begin) {
    // The play is over: the lens coasts to a stop.
    const going = fovOf(Math.exp(f.lens.x + f.lens.v * 0.25));
    fov = f.held = ctx.calm ? 60 + (going - 60) * 2 : going;
  } else fov = f.held;
  const stop = (dead || what === "tail" || what === "spot") && !f.stopped;
  f.stopped = dead || what === "tail" || what === "spot";
  if (ctx.calm) fov = lerp(fov, 60, 0.5);
  const lens = Math.log(tanOf(fov));
  const half = Math.atan(tanOf(fov) * wider);
  const across = Math.atan(tanOf(cut ? fov : view.fov) * wider * aspect);

  // Aim.
  const yaw = Math.atan2(dy, dx);
  const rate = clamp((dx * f.cvy - dy * f.cvx) / (far * far), -2.5, 2.5) * smooth((near - 1.5) / 4);
  let tip = restPitch(z, far, half);
  if (what === "air") tip += tiltAt(f.arc, now + 0.12) * (ctx.calm ? 0.6 : 1);
  if (what === "tail") tip -= half * 0.06;
  const tipRate = clamp(((z - WATCH.chest) / (far * far + (z - WATCH.chest) ** 2)) * ((dx * f.cvx + dy * f.cvy) / far), -0.5, 0.5);

  if (cut) {
    trackSet(f.yaw, yaw);
    trackSet(f.tip, tip);
    trackSet(f.lens, lens);
    trackSet(f.high, z);
    f.yaw.gv = rate;
  } else if (begin) {
    trackSet(f.yaw, view.yaw, clamp(kit.yawRate, -6, 6));
    trackSet(f.tip, view.pitch);
    trackSet(f.lens, Math.log(tanOf(view.fov)));
    trackSet(f.high, view.z);
    const goal = view.yaw + wrap(yaw - view.yaw);
    const flight = what === "air" ? Math.max(0.2, ahead) : 0.8;
    const T = Math.max(turnTime(goal - view.yaw, flight, across), lerp(0.9, 0, smooth((near - 3) / 5)));
    trackPlan(f.yaw, goal, rate, T, 6);
    trackPlan(f.tip, tip, tipRate, Math.max(T, 0.5), 1);
    // A long zoom takes its time: never much past 30 degrees a second.
    const span = (1.875 * Math.abs(fov - view.fov)) / (30 / Math.sqrt(wider));
    const zoom = Math.max(span, what === "air" ? clamp(flight * 1.1, 0.8, 1.8) : 1);
    trackPlan(f.lens, lens, 0, Math.min(2.4, zoom) + 0.25 * smooth(Math.abs(goal - view.yaw) / 1.2), 1);
    const climb = z - view.z;
    if (what === "air" && climb > 0.05) {
      const up = clamp(0.6 + 0.2 * climb, 0.6, 0.85);
      f.high.a = (CLEAR.push * climb) / (up * up);
      trackPlan(f.high, z, 0, up, 12);
    } else trackPlan(f.high, z, 0, Math.max(0.55 + 0.4 * Math.abs(climb), what === "air" ? clamp(flight * 0.8, 0.55, 1) : 0.8), 3);
  } else if (f.what !== what) {
    const goal = f.yaw.g + wrap(yaw - f.yaw.g);
    const left = f.yaw.move ? f.yaw.move.T - f.yaw.move.t : 0;
    const T = Math.max(left, Math.abs(goal - f.yaw.x) > 0.25 ? turnTime(goal - f.yaw.x, 0.8, across) : 0.8, lerp(0.8, 0, smooth((near - 3) / 5)));
    // (The planned move carries on from the speed and push the camera has.)
    trackPlan(f.yaw, goal, rate, T, 12);
    trackPlan(f.tip, tip, tipRate, 0.6, 3);
    trackPlan(f.lens, lens, 0, stop ? 0.8 : 1.2, 1);
    // A move still under way to the same place carries on.
    if (!(f.high.move && Math.abs(z - f.high.g) < 0.02)) trackPlan(f.high, z, 0, 0.9, 3);
  } else if (stop) trackPlan(f.lens, lens, 0, 0.8, 1);
  f.free = true;
  f.what = what;
  if (!cut) {
    const goal = f.yaw.raw + wrap(yaw - f.yaw.raw);
    trackTo(f.yaw, goal, rate, what === "carry" ? 7.5 : 10, dt, 4);
    trackTo(f.tip, tip, tipRate, 8, dt, 1.5);
    trackTo(f.lens, lens, 0, 3.2, dt, 0.5);
    trackTo(f.high, z, 0, 5.5, dt, 2.4);
  }
  const was = view.yaw;
  view.x = f.ex;
  view.y = f.ey;
  view.z = f.high.x;
  view.yaw = f.yaw.x;
  view.pitch = f.tip.x;
  view.fov = fovOf(Math.exp(f.lens.x));
  view.roll = cut ? 0 : view.roll * Math.exp(-dt * 8);
  view.yawRate = cut || !(dt > 0) ? 0 : (view.yaw - was) / dt;
  return true;
}

// ------------------------------------------------------------ brought down on the run

// Tackled on a scramble, he has under half a second before the replay. The
// view takes the hit at once and is nearly settled by the cut: one move of
// `time` seconds that turns `turn`, tips down `tip` and leans `lean` radians
// away from the man who hit him. Slides and runs out of bounds stay with
// view.js.
export const FALL = Object.freeze({ time: 0.55, turn: 0.14, tip: 0.17, lean: 0.12, lowest: 0.45 });

function fall(f, view, s, ctx, g, dt, cut, kit) {
  const r = s.result;
  if (s.phase !== "dead" || !r || r.kind !== "scramble" || r.td || r.oob || !r.by) return false;
  const begin = !f.free || f.what !== "fall" || cut;
  const ez = ctx.eye ? Math.max(FALL.lowest, ctx.eye[2]) : begin ? g.z : f.high.raw;
  if (begin) {
    const calm = ctx.calm ? 0.4 : 1;
    const by = s.byId ? s.byId[r.by] : null;
    const yaw = cut ? g.yaw : view.yaw;
    const tip = cut ? g.pitch : view.pitch;
    // 1 for a tackler on his right, -1 on his left. Hit square on, he goes
    // toward the middle of the field.
    const off = by ? wrap(Math.atan2(by.y - g.y, by.x - g.x) - yaw) : 0;
    const side = Math.abs(off) < 0.15 ? (g.x > 80 / 3 ? 1 : -1) : off < 0 ? 1 : -1;
    // (A positive roll leans him to his left.)
    f.fall = { roll: cut ? 0 : view.roll, toYaw: yaw + side * FALL.turn * calm, toTip: Math.max(-0.6, tip - FALL.tip * calm), toRoll: side * FALL.lean * calm };
    f.since = cut ? FALL.time : 0;
    trackSet(f.yaw, cut ? f.fall.toYaw : yaw, cut ? 0 : clamp(kit.yawRate, -2, 2));
    trackSet(f.tip, cut ? f.fall.toTip : tip);
    trackSet(f.high, cut ? ez : view.z);
    trackSet(f.lens, cut ? g.fov : view.fov);
    if (!cut) {
      const T2 = FALL.time * FALL.time;
      f.yaw.a = ((f.fall.toYaw - yaw) * 12) / T2;
      f.tip.a = ((f.fall.toTip - tip) * 12) / T2;
      trackPlan(f.yaw, f.fall.toYaw, 0, FALL.time, 2);
      trackPlan(f.tip, f.fall.toTip, 0, FALL.time, 1);
      trackPlan(f.high, ez, 0, 0.3, 4);
      trackPlan(f.lens, g.fov, 0, FALL.time, 10);
    }
  }
  const F = f.fall;
  if (!cut) {
    f.since += dt;
    trackTo(f.yaw, F.toYaw, 0, 9, dt, 1);
    trackTo(f.tip, F.toTip, 0, 9, dt, 1);
    trackTo(f.high, ez, 0, 22, dt, 5);
    trackTo(f.lens, g.fov, 0, 6, dt, 10);
  }
  f.free = true;
  f.what = "fall";
  const was = view.yaw;
  view.x = g.x;
  view.y = g.y;
  view.z = f.high.x;
  view.yaw = f.yaw.x;
  view.pitch = f.tip.x;
  view.fov = f.lens.x;
  view.roll = lerp(F.roll, F.toRoll, smooth(f.since / (FALL.time * 0.8)));
  view.yawRate = cut || !(dt > 0) ? 0 : (view.yaw - was) / dt;
  return true;
}

// ------------------------------------------------------------ the film camera in play

// Once the ball is gone the film camera goes with it: `along` of the way
// downfield past `from` yards beyond the line, `across` of the way toward
// its side (at most `most` yards), and in by `push` of its lens. An upright
// screen, where the men are specks, comes in further and follows closer.
// At the whistle it pulls up over `stop` seconds.
export const CHASE = Object.freeze({ along: 0.72, across: 0.4, push: 0.18, from: 8, most: 11, w: 4.6, stop: 0.9 });

function chase(f, view, s, ctx, dt, cut, kit) {
  const b = s.ball || {};
  const c = who(s);
  const runner = s.qbRunner && s.phase === "live" ? s.qb : null;
  const dead = s.phase === "dead";
  const tail = s.incompleteTail && (s.incompleteTail.active || dead);
  const lead = ctx.lead || 0;
  let x;
  let y;
  let vx = 0;
  let vy = 0;
  if (s.phase === "air" && b.target) {
    // Toward where it comes down, a little behind the ball's own progress.
    const u = b.T > 0 && Number.isFinite(b.releaseT) ? clamp((s.t + lead - b.releaseT) / b.T, 0, 1) : 1;
    const from = b.from || s.qb;
    const k = 0.45 + 0.55 * u;
    x = lerp(from.x, b.target.x, k);
    y = lerp(from.y, b.target.y, k);
  } else if (c || runner) {
    const p = c || runner;
    x = p.x;
    y = p.y;
    if (!dead) {
      vx = p.vx || 0;
      vy = p.vy || 0;
      x += vx * lead;
      y += vy * lead;
    }
  } else if ((tail || (dead && s.throwInfo)) && b.target) {
    x = b.target.x;
    y = b.target.y;
  } else if (f.free) {
    x = f.hx;
    y = f.hy;
  } else return false;
  f.hx = x;
  f.hy = y;

  const base = kit.base;
  const begin = !f.free || cut;
  if (begin) {
    f.rest = null;
    f.since = cut ? 9 : 0;
    f.cvx = vx;
    f.cvy = vy;
  } else {
    f.since += dt;
    const k = ease(dt, 3);
    f.cvx += (vx - f.cvx) * k;
    f.cvy += (vy - f.cvy) * k;
  }

  const calm = ctx.calm ? 0.5 : 1;
  const tall = smooth((kit.wider - 1) / 1.6); // 0 on a wide window, 1 on an upright phone
  const share = lerp(CHASE.across, 0.75, tall) * calm;
  const most = lerp(CHASE.most, 16, tall);
  const knee = y - (s.los + CHASE.from);
  // (Soft at the knee, so crossing it is not felt.)
  const on = knee > 6 ? knee : knee < -6 ? 0 : ((knee + 6) * (knee + 6)) / 24;
  const room = Math.max(0, 108 - (s.los + CHASE.from));
  const along = Math.min(on, room) * CHASE.along * calm;
  const want = (x - base.x) * share;
  const side = most * Math.tanh(want / most);
  const inn = smooth(f.since / lerp(1.6, 2.2, tall)) * lerp(CHASE.push, 0.45, tall) * calm * (runner ? 0.6 : 1);
  const fov = fovOf(tanOf(base.fov) * (1 - inn));
  // Keep the man a little over the middle as the camera comes in.
  const gy = base.y + along;
  const seen = gy + base.z / Math.tan(-base.pitch);
  const aimAt = lerp(seen, y + 2, lerp(0.35, 0.8, tall) * smooth(f.since / 1.4));
  let tip = clamp(Math.atan2(-base.z, Math.max(14, aimAt - gy)), Math.min(base.pitch, -0.95), Math.max(base.pitch, -0.4));
  // A very high throw lifts the top of the picture after it.
  if (begin) f.over = 0;
  let lift = 0;
  if (s.phase === "air" && b.T > 0 && Number.isFinite(b.releaseT) && arcAt(b, s.t + lead + 0.35, ARC)) {
    lift = Math.max(0, Math.atan2(ARC.z - base.z, Math.max(10, ARC.y - gy)) - 0.85 * (fov * DEG) / 2 - tip);
  }
  f.over = cut ? lift : f.over + (lift - f.over) * ease(dt, 4);
  tip = Math.min(-0.2, tip + f.over);

  const sx = f.cvx * share * (1 - (side / most) ** 2);
  const sy = on < room ? f.cvy * CHASE.along * calm * clamp((knee + 6) / 12, 0, 1) : 0;
  if (cut) {
    // Cut in on a runner, it is already going with him.
    trackSet(f.fx, base.x + side, sx);
    trackSet(f.fy, gy, sy);
    f.fx.gv = sx;
    f.fy.gv = sy;
    trackSet(f.tip, tip);
    trackSet(f.lens, fov);
  } else {
    if (begin) {
      trackSet(f.fx, view.x);
      trackSet(f.fy, view.y);
      trackSet(f.tip, view.pitch);
      trackSet(f.lens, view.fov);
      trackPlan(f.fx, base.x + side, sx, 1.3, 20);
      trackPlan(f.fy, gy, sy, 1.3, 30);
      trackPlan(f.tip, tip, 0, 1.3, 1);
      trackPlan(f.lens, fov, 0, 0.6, 20);
    }
    if ((dead || tail) && !f.rest && !begin) {
      // The play is over: pull up where the move was going.
      const T = CHASE.stop;
      f.rest = { x: trackStop(f.fx, base.x + side, T, 0.5), y: trackStop(f.fy, gy, T, 0.5), tip: trackStop(f.tip, tip, T, 0.01), fov: trackStop(f.lens, f.lens.x, T * 0.6, 0.5) };
    }
    if (f.rest) {
      trackTo(f.fx, f.rest.x, 0, CHASE.w, dt);
      trackTo(f.fy, f.rest.y, 0, CHASE.w, dt);
      trackTo(f.tip, f.rest.tip, 0, CHASE.w, dt);
      trackTo(f.lens, f.rest.fov, 0, 5, dt);
    } else {
      trackTo(f.fx, base.x + side, sx, CHASE.w, dt, 16);
      trackTo(f.fy, gy, sy, CHASE.w, dt, 26);
      trackTo(f.tip, tip, 0, CHASE.w, dt, 0.4);
      trackTo(f.lens, fov, 0, 5, dt, 30);
    }
  }
  f.free = true;
  f.what = "chase";
  f.at = s.t;
  view.x = f.fx.x;
  view.y = f.fy.x;
  view.z = base.z;
  view.yaw = DOWNFIELD;
  view.pitch = f.tip.x;
  view.roll = 0;
  view.fov = f.lens.x;
  view.yawRate = 0;
  return true;
}

// ------------------------------------------------------------ into the replay

// When the replay opens on the moment the live film camera was watching,
// the camera draws back from where it was over `time` seconds, longer for a
// long way back (up to `most`, inside the 1.1 s the replay holds there). A
// replay camera at another height, as on an upright phone, or further than
// `far` yards off is another shot and is cut to.
export const HAND = Object.freeze({ time: 0.9, most: 1, pace: 22, near: 0.25, level: 3, far: 18 });
const HANDED = ["x", "y", "z", "pitch", "fov"];
const smoother = (k) => {
  const c = clamp(k, 0, 1);
  return c * c * c * (c * (c * 6 - 15) + 10);
};
// Takes the handover's offset back off the view, leaving view.js its own.
export function handOff(f, view) {
  const h = f.hand;
  if (!h || !h.on) return;
  for (const c of HANDED) view[c] = h.own[c];
  h.on = false;
}
function handOn(f, view, dt) {
  const h = f.hand;
  if (!h) return;
  if (h.fresh) {
    // (Measured on the first frame, once view.js has placed its camera.)
    for (const c of HANDED) h.off[c] = h.from[c] - view[c];
    const far = Math.hypot(h.off.x, h.off.y, h.off.z);
    if (Math.abs(h.off.z) > HAND.level || far > HAND.far) {
      f.hand = null;
      return;
    }
    h.T = clamp((1.875 * far) / HAND.pace, HAND.time, HAND.most);
    h.fresh = false;
  }
  h.t += dt;
  if (h.t >= h.T) {
    f.hand = null;
    return;
  }
  const k = 1 - smoother(h.t / h.T);
  for (const c of HANDED) {
    h.own[c] = view[c];
    view[c] += h.off[c] * k;
  }
  h.on = true;
}

// ------------------------------------------------------------ each frame

// Before view.js moves the view. `kit` carries what view.js knows.
// Returns true when the free camera has been placed here.
export function feelBefore(f, view, s, ctx, g, dt, cut, kit) {
  const of = s.offense || s;
  const fresh = !f.on || f.of !== of || f.mode !== view.mode;
  if (fresh || !kit.keep) f.hand = null;
  else if (!f.kept && f.free && f.what === "chase" && !ctx.calm && Math.abs(s.t - f.at) < HAND.near) {
    const from = {};
    for (const c of HANDED) from[c] = view[c];
    f.hand = { from, off: {}, own: {}, t: 0, T: 1, fresh: true, on: false };
  } else if (f.hand && view.snapped) f.hand = null;
  if (fresh) {
    const switched = f.on && f.of === of && f.mode !== view.mode && !(kit.keep && !f.kept);
    rest(f, view);
    f.arrive = switched && !ctx.calm && !(view.mode === "sky" && kit.aim) ? 0 : 1;
    f.jolt = 0;
    f.joltT = 9;
    f.phase = s.phase;
  } else if (view.snapped) rest(f, view);
  f.on = true;
  f.of = of;
  f.mode = view.mode;
  f.kept = kit.keep;
  if (view.shake > f.shaken + 0.05 && !ctx.calm) {
    f.jolt = view.shake;
    f.joltT = 0;
  }
  const sky = view.mode === "sky";
  if (!sky && ctx.eye && ctx.eye[2] > 1.4) f.seen = clamp(ctx.eye[2], 1.72, 2.05);
  let done = false;
  if (!kit.aim && !kit.keep) {
    if (cut && f.free) done = true; // a held frame stays as it is
    else done = sky ? chase(f, view, s, ctx, dt, cut, kit) : watch(f, view, s, ctx, g, dt, cut, kit) || fall(f, view, s, ctx, g, dt, cut, kit);
  }
  if (!done && f.free) {
    f.free = false;
    f.what = "";
    f.held = null;
    f.arc = null;
  }
  return done;
}

// After the view has moved.
export function feelAfter(f, view, s, ctx, dt, cut, kit) {
  f.shaken = view.shake;
  const sky = view.mode === "sky";
  if (f.hand) handOn(f, view, cut ? 0 : dt);
  if (cut) {
    f.px = view.x;
    f.py = view.y;
  } else {
    f.joltT += dt;
    if (f.arrive < 1) f.arrive = Math.min(1, f.arrive + dt / ARRIVE.time);
    if (!sky) {
      const live = !kit.keep && (s.phase === "presnap" || s.phase === "live");
      if (s.phase === "live" && f.phase === "presnap" && !ctx.calm) f.knock = 0.03;
      weigh(f, view, s, ctx, dt, live);
    }
  }
  f.phase = s.phase;
  // Arriving from the other camera: the lens eases the last little way in.
  // Never while the film camera's picture is what he aims with.
  if (sky && kit.aim) f.arrive = 1;
  const left = f.arrive < 1 ? (1 - f.arrive) ** 3 : 0;
  f.fov = left * (sky ? ARRIVE.sky : ARRIVE.helmet);
}
export const ARRIVE = Object.freeze({ time: 0.32, helmet: 0.05, sky: -0.06 });

// Adds the feel to the drawn camera.
export function feelOn(f, view, out) {
  const sky = view.mode === "sky";
  if (!sky) {
    out.z += f.z;
    out.pitch += f.pitch;
    out.roll += f.roll;
  }
  if (f.fov) out.fov = fovOf(tanOf(out.fov) * (1 + f.fov));
  if (f.jolt > 0 && f.joltT < 0.7) {
    // One knock that rings out, sized to the lens.
    const t = f.joltT;
    const env = f.jolt * (1 - Math.exp(-t * 60)) * Math.exp(-t * 7) * (tanOf(out.fov) / tanOf(60)) * (sky ? 0.5 : 1);
    out.pitch += Math.sin(t * 34) * 0.014 * env;
    out.yaw += Math.sin(t * 27 + 1) * 0.008 * env;
    if (!sky) out.roll += Math.sin(t * 23) * 0.012 * env;
  }
  return out;
}
