// The view from the quarterback's helmet as he is brought down, on a sack
// or on a scramble, and as he runs out of bounds. run.js hands these
// frames over.
//
// The fall starts with the hit. He tips away from the man who hit him:
// back off one in front, forward off one behind, over onto a shoulder off
// one beside him, and harder the harder he was hit. He lands about as the
// whistle blows and settles for a moment, low and near level, where the
// men around him are still in the picture.
import { CENTER_X, FIELD_WIDTH } from "../../../js/sim/field.js";
import { tackleForce } from "../../../js/app/play-moment.js";
import { landsIn, downBy, rebound, tellFall } from "../../../js/gameday/down-view.js";
import { sacking, tackling, hitOf } from "./measured.js";
import { clamp, lerp, smooth, ease, wrap } from "./track.js";

// `low` yards: eye height on the turf. `turn`, `knock`, `lean` radians.
// `push` yards the eye is carried off the hit. `front`: radians off the
// view within which the tackler is kept in the picture; `aside` how far
// off its middle he is held.
export const FALL = Object.freeze({ low: 0.6, turn: 0.5, knock: 0.14, lean: 0.32, push: 0.15, front: 1.15, aside: 0.28, bounce: 0.05, calm: 0.35 });

// Per kind of tackle: how much of the lean, the knock and the turn it gets,
// how far the eye travels, and how high it comes to rest.
const KINDS = {
  sack: { lean: 1, knock: 1, turn: 1, push: 1, low: 0.58 },
  hit: { lean: 0.9, knock: 1.5, turn: 0.8, push: 1.3, low: 0.56 },
  wrap: { lean: 1.15, knock: 0.9, turn: 1.3, push: 0.9, low: 0.6 },
  gang: { lean: 0.75, knock: 1, turn: 0.8, push: 0.6, low: 0.68 },
  drag: { lean: 0.9, knock: 0.6, turn: 1.1, push: 1.2, low: 0.62 },
  dive: { lean: 0.8, knock: 1.1, turn: 0.9, push: 1.4, low: 0.55 },
};

// A steady number in 0..1 for one tackle.
function vary(t, n) {
  const v = Math.sin(Math.round(t * 60) * 12.9898 + n * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

// The way from him to the man who hit him, as they met.
function bearingOf(s, T, by) {
  const H = T && T.hit;
  if (H && Number.isFinite(T.angle) && Number.isFinite(H.cvx) && Number.isFinite(H.cvy)) {
    const head = Math.hypot(H.cvx, H.cvy) > 0.8 ? Math.atan2(H.cvy, H.cvx) : Math.PI / 2;
    return head + T.angle;
  }
  if (by && Math.hypot(by.x - s.qb.x, by.y - s.qb.y) > 0.05) return Math.atan2(by.y - s.qb.y, by.x - s.qb.x);
  return null;
}

// How many men stand in view looking along `yaw` from (x, y).
function crowd(s, x, y, yaw, skip) {
  let n = 0;
  for (let i = 0; i < 2; i++) {
    const list = i ? s.defense : s.offense;
    if (!list) continue;
    for (const p of list) {
      if (p === s.qb || p.id === skip) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d > 22) continue;
      const off = Math.abs(wrap(Math.atan2(p.y - y, p.x - x) - yaw));
      // A body right in front fills the picture.
      if (d < 2.2) { if (off < 1) n -= 2 * (1 - off); }
      else if (off < 0.6) n += (1 - off / 0.8) * (d < 10 ? 1 : 0.5);
    }
  }
  return n;
}

// Lays out one fall. `T` is the struggle or null, `id` who made it.
export function planFall(s, T, id, sack, from, calm = false) {
  const by = s.byId && id ? s.byId[id] : null;
  const kind = sack ? "sack" : T && KINDS[T.kind] ? T.kind : "wrap";
  const K = KINDS[kind];
  const seed = T ? T.t0 : s.t || 0;
  const bear = bearingOf(s, T, by);
  const off = bear === null ? 0 : wrap(bear - from.yaw); // + on his left
  const A = Math.abs(off);
  const force = T ? tackleForce(T) : 0.5;
  const amp = (0.7 + 0.5 * force) * (calm ? FALL.calm : 1);
  const span = T ? T.t1 - T.t0 : 0;
  const lands = landsIn(span, sack);

  // Which side the tackler is on. Square on, either will do.
  const coin = vary(seed, 1) < 0.5 ? 1 : -1;
  const side = A > 0.12 && A < 3.02 ? Math.sign(off) : from.x > CENTER_X ? 1 : from.x < CENTER_X ? -1 : coin;
  const ahead = Math.cos(off); // 1 in front, -1 behind
  const across = Math.abs(Math.sin(off));

  // How he lands. A sack puts him on his back or side.
  const lands0 = T && T.fall;
  let back = sack ? smooth((ahead + 0.5) / 1) : lands0 === "back" ? 1 : lands0 === "side" ? 0.5 : lands0 === "forward" ? 0 : smooth((ahead + 0.2) / 0.8);
  if (!sack && kind === "hit") back = 1;

  // Lean away from him. (A positive roll leans to the left.)
  const lying = !sack && lands0 === "side" ? 0.25 : 0;
  const lean = -side * clamp(FALL.lean * K.lean * (0.6 + 0.5 * across + lying + 0.2 * vary(seed, 2)) * amp, 0, 0.42);

  // The knock: head snapped back off a hit in front, forward off one behind.
  // (Less forward: looking down early brings his own hands up into view.)
  const knock = (ahead >= -0.2 ? 1 : -0.5) * FALL.knock * K.knock * amp * (0.55 + 0.45 * Math.abs(ahead));
  // On the way over he tips with his body, then lifts his head.
  const over = lerp(-0.17, 0.13, back) * amp;
  const rest = lerp(-0.08, 0.03, back) + (vary(seed, 3) - 0.5) * 0.05;

  // Where he ends up looking.
  const most = FALL.turn * K.turn * (calm ? 0.5 : 1);
  let turn = 0, keep = false, held = 0;
  if (bear !== null && A < FALL.front + (sack ? 0.6 : 0.25)) {
    // In front or at his shoulder: he stays in the picture, off its middle.
    keep = true;
    const want = clamp(A, FALL.aside * 0.75, FALL.aside * 1.25);
    turn = clamp(side * (A - want), -most, most);
    held = side * want;
  } else {
    // From behind or beside: spun away from the hit, toward where the
    // other men are.
    const size = most * (0.45 + 0.4 * vary(seed, 4)) * (0.6 + 0.4 * force);
    let best = -Infinity;
    for (const k of [-1, -0.5, 0, 0.5, 1]) {
      const t = k * side * size;
      const score = crowd(s, from.x, from.y, from.yaw + t, id) - Math.abs(k + 1) * 0.4;
      if (score > best) { best = score; turn = t; }
    }
  }

  // Carried off the hit; on a scramble, on along his run as well.
  let way = bear === null ? from.yaw + Math.PI : bear + Math.PI;
  const H = T && T.hit;
  if (!sack && H && Math.hypot(H.cvx, H.cvy) > 2 && kind !== "hit") {
    const run = Math.atan2(H.cvy, H.cvx);
    way = run + wrap(way - run) * 0.4;
  }
  const push = Math.min(0.18, FALL.push * K.push * (0.6 + 0.6 * force)) * (calm ? 0.5 : 1);

  return {
    t0: T ? T.t0 : null, at: s.t, by: id || null, sack, kind, force, lands, span,
    stand: from.z, low: Math.min(from.z, K.low + (vary(seed, 5) - 0.5) * 0.06),
    yaw: from.yaw, toYaw: from.yaw + turn, pitch: from.pitch, roll: from.roll, fov: from.fov,
    toRoll: lean, knock, over, rest: calm ? lerp(from.pitch, rest, 0.5) : rest,
    // The head is knocked away from the hit before it comes round.
    jolt: -side * 0.07 * amp,
    dx: Math.cos(way) * push, dy: Math.sin(way) * push,
    keep, bear: from.yaw + turn + held, side,
    bounce: FALL.bounce * (0.6 + 0.8 * force) * (calm ? 0.3 : 1),
    wide: calm ? 0 : 4 + 4 * force,
    x: from.x, y: from.y, z: from.z, now: from.yaw, t: 0,
  };
}

// The pose `t` seconds after contact.
export function fallAt(F, t, out) {
  const d = downBy(t, F.lands, F.sack);
  const u = clamp(t / F.lands, 0, 1);
  const since = t - F.lands;
  const b = rebound(since);
  // Up fast and ringing out.
  const hit = smooth(t / 0.1) * Math.exp(-Math.max(0, t - 0.1) * 7) * 0.6;
  // Through the way over itself, which on a long struggle comes late.
  const w = clamp((t - Math.max(0, F.lands - (F.sack ? F.lands : 0.7))) / Math.min(F.lands, F.sack ? F.lands : 0.7), 0, 1);
  const tip = Math.sin(Math.PI * clamp(w * 0.95, 0, 1)) * (1 - 0.3 * w);
  const settle = smooth((u - 0.45) / 0.55 + Math.max(0, since) * 2);
  out.z = lerp(F.stand, F.low, d) + F.bounce * b;
  out.pitch = lerp(F.pitch, F.rest, smooth(u)) + F.knock * hit * 1.6 + F.over * tip * (1 - settle * 0.6) + F.bounce * 0.5 * b;
  const rollIn = 0.3 * smooth(t / 0.25) + 0.7 * smooth(w * 1.1);
  out.roll = lerp(F.roll, F.toRoll, rollIn) + F.toRoll * 0.12 * b;
  out.yaw = lerp(F.yaw, F.toYaw, smooth(u * 1.05)) + F.jolt * hit * 1.6;
  const go = 0.4 * smooth(t / 0.3) + 0.6 * smooth(u);
  out.dx = F.dx * go;
  out.dy = F.dy * go;
  out.fov = F.fov + F.wide * smooth(u * 1.5);
  return out;
}

const P = { z: 0, pitch: 0, yaw: 0, roll: 0, dx: 0, dy: 0, fov: 0 };

// Who is bringing him down now: fills W and returns true, or false.
const W = { T: null, id: null, sack: false };
function downing(s) {
  const hit = sacking(s) || tackling(s);
  if (hit) { W.T = hit; W.id = hit.by; W.sack = hit.kind === "sack"; return true; }
  const r = s.result;
  if (s.phase !== "dead" || !r || s.scrubbable) return false;
  if (r.kind === "sack") { if (r.oob || !r.by) return false; }
  else if (r.kind !== "scramble" || r.td || r.oob || !r.by) return false;
  const T = hitOf(s);
  W.T = T && s.qb && T.carrier === s.qb.id ? T : null;
  W.id = r.by; W.sack = r.kind === "sack";
  return true;
}

const FROM = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 0 };

export function goDown(f, view, s, ctx, g, dt, cut) {
  if (!s.qb || !downing(s)) return false;
  const begin = !f.free || f.what !== "fall" || cut || !f.fall;
  if (begin) {
    const src = cut ? g : view;
    FROM.x = src.x; FROM.y = src.y; FROM.yaw = src.yaw; FROM.pitch = src.pitch; FROM.fov = src.fov;
    FROM.roll = cut ? 0 : view.roll;
    FROM.z = cut ? Math.max(src.z, f.seen || 1.8) : view.z;
    const F = (f.fall = planFall(s, W.T, W.id, W.sack, FROM, !!ctx.calm));
    // Carried over the ground with his eye, from wherever the view was.
    // (Within 0.2 yd the world has carried the camera on already.)
    const qx = ctx.qbX ?? s.qb.x, qy = ctx.qbY ?? s.qb.y;
    F.ex = g.x - qx; F.ey = g.y - qy;
    F.ox = src.x - g.x; F.oy = src.y - g.y;
    const gap = Math.hypot(F.ox, F.oy);
    if (gap > 3 || (gap <= 0.2 && ctx.eye)) F.ox = F.oy = 0;
    // First seen after the whistle, he is already down.
    f.since = cut ? F.lands + 0.3 : W.T ? clamp(s.t - W.T.t0, 0, F.lands) : 0;
    if (cut && !W.T) f.since = 0;
    F.time = F.lands;
    tellFall(s, F);
  }
  const F = f.fall;
  if (!cut) {
    // The simulation may lengthen the struggle on its next step.
    if (W.T && s.phase === "live" && f.since < 0.1) F.lands = F.time = landsIn(W.T.t1 - W.T.t0, F.sack);
    f.since += dt * (s.phase === "live" && ctx.pace > 0 ? ctx.pace : 1);
  }
  fallAt(F, f.since, P);
  f.free = true;
  f.what = "fall";
  const was = view.yaw;
  const qx = ctx.qbX ?? s.qb.x, qy = ctx.qbY ?? s.qb.y;
  // Once his body is left out there is no eye: keep the last offset from him.
  if (!ctx.eye) F.lost = true;
  else if (!F.lost) { F.ex = g.x - qx; F.ey = g.y - qy; }
  view.x = qx + F.ex + F.ox + P.dx;
  view.y = qy + F.ey + F.oy + P.dy;
  view.z = P.z;
  view.yaw = P.yaw;
  view.pitch = P.pitch;
  view.roll = P.roll;
  view.fov = P.fov;
  view.yawRate = cut || !(dt > 0) ? 0 : (view.yaw - was) / dt;
  F.x = view.x; F.y = view.y; F.z = view.z; F.now = view.yaw; F.t = f.since;
  return true;
}

// ------------------------------------------------------------ out of bounds

// He pulls up over `time` seconds, covering at most `most` yards and no
// further than `beyond` past the sideline. `bob` yards a step.
export const RUN_OUT = Object.freeze({ time: 0.9, most: 3.2, beyond: 3.5, bob: 0.03, step: 1.7, look: 0.3 });

// Share of the way covered at u (0..1), leaving at full speed and
// arriving at rest. The whole way is speed * time / 2.5.
const coast = (u) => 1 - (1 - clamp(u, 0, 1)) ** 2.5;

export function runOut(f, view, s, ctx, g, dt, cut) {
  const r = s.result;
  if (s.phase !== "dead" || !r || !r.oob || s.scrubbable || !s.qb || (r.kind !== "scramble" && r.kind !== "sack")) return false;
  const begin = !f.free || f.what !== "out" || cut || !f.own.out;
  if (begin) {
    if (cut) return false;
    const qb = s.qb;
    let vx = qb.vx || 0, vy = qb.vy || 0;
    if (Math.hypot(vx, vy) < 0.5) { vx = f.vx; vy = f.vy; }
    const v = Math.hypot(vx, vy);
    if (v < 1) return false;
    const edge = view.x < CENTER_X ? -1 : 1;
    const far = Math.min(RUN_OUT.most, (v * RUN_OUT.time) / 2.5) * (ctx.calm ? 0.5 : 1);
    let dx = (vx / v) * far;
    const dy = (vy / v) * far;
    // Squeezed out from inside the field, he is carried over the line.
    const line = edge < 0 ? 0 : FIELD_WIDTH;
    const past = (view.x + dx - line) * edge;
    if (past < 0.8) dx += edge * Math.min(1.5, 0.8 - past);
    else if (past > RUN_OUT.beyond) dx -= edge * Math.min(Math.abs(dx), past - RUN_OUT.beyond);
    f.own.out = { x: view.x, y: view.y, z: view.z, yaw: view.yaw, pitch: view.pitch, roll: view.roll, dx, dy, far: Math.hypot(dx, dy), v, look: ctx.calm ? 0 : edge * RUN_OUT.look };
    f.since = 0;
  }
  const O = f.own.out;
  f.since += dt;
  const u = clamp(f.since / RUN_OUT.time, 0, 1), k = coast(u), left = (1 - u) ** 1.5;
  f.free = true;
  f.what = "out";
  const was = view.yaw;
  view.x = O.x + O.dx * k;
  view.y = O.y + O.dy * k;
  const stride = ctx.calm ? 0 : Math.sin((O.far * k * Math.PI) / RUN_OUT.step);
  view.z = O.z - Math.abs(stride) * RUN_OUT.bob * left * Math.min(1, O.v / 6);
  // Pulling up, he glances back in toward the field.
  view.yaw = O.yaw + O.look * smooth((f.since - 0.15) / 0.8);
  view.pitch = O.pitch + (-0.08 - O.pitch) * ease(f.since, 4);
  view.roll = O.roll * (1 - smooth(u));
  view.yawRate = dt > 0 ? (view.yaw - was) / dt : 0;
  return true;
}
