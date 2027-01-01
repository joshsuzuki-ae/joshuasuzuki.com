// Screens on the measured body and clock (players.js, play-clock.js): how
// long each blocker's block holds, how the screen man slips out and turns
// upfield with the ball, and how his blockers close on their men and stay
// on them. engine.js keeps who blocks whom; screen-rules.js keeps where the
// screen man goes under setup.screenRules.
//
// Figures from NFL tracking: a lineman blocking in space on a screen can
// hold about 1.4 s and a receiver or tight end about 2.1 s (1.7 and 2.5 s
// when a block counts until the two are 2.5 yards apart), with a wide
// spread either way. Released linemen peak near 4.9 yd/s and are about 2
// yards ahead of the catch; a receiver closes on his man at about 3.5; the
// screen man catches at about 3 yd/s, keeps that speed and has his hips
// upfield 0.4 s later.
//
// State a picture may read: s.blocks entries of kind "screen" (a released
// lineman) and "stalk" (a receiver or tight end blocking for the screen).

import { clamp, lerp } from "./geom.js";
import { hypot, sin, cos } from "./math.js";
import { FIELD_WIDTH, END_LINE_OPP } from "./field.js";
import { moveDir, steer, brake, speedOf, accelAt } from "./players.js";
import { createRng } from "./rng.js";

// Seconds a won screen block holds, by the blocker's position. The timer
// runs only on won blocks, so it takes the looser figures.
export const SCREEN_HOLD = { OL: 1.7, TE: 2.5, RB: 2.0, FB: 2.0, WR: 2.5 };

export const SCREEN_PLAY = {
  on: true, // called screens play on the measured body and clock
  win: { OL: 0.8, TE: 0.72, RB: 0.7, FB: 0.72, WR: 0.62 },
  // A receiver stalking a corner who has him in man has the harder job.
  manWin: 0.45,
  manHold: 2.2,
  spread: 0.4, // share either way of the hold
  early: 0.5, // share a block made before the throw holds

  // On the measured body: scale on the chance a block is won, by screen.
  odds: { rb: 1.1, te: 0.95, bubble: 1.2, other: 1 },
  again: 0.35, // and on a block by a man who has already had one
  renew: 0.6, // share of its full length a block still held at the throw runs from there
  shed: 1.5, // seconds after a block runs out before he can take that man again
  beaten: 0.4, // scale on the chance of a block on a man who has shed one

  // The drop on a quick screen, by the drop it is called with.
  drops: {
    gun1: { setDepth: 6.0, setTime: 1.05, hitches: 0, steps: 1 },
    uc3: { setDepth: 5.4, setTime: 1.35, hitches: 0, steps: 3 },
  },
  // Seconds from the snap to the line's release, by who catches it, and the
  // most it goes before he can be thrown to.
  release: { rb: 1.2, te: 1.0 },
  lead: { rb: 0.45, te: 0.35 },
  // Share of his drive a rusher let through has while the ball is held (1
  // leaves him as he is): on the short drop he takes a moment to get going.
  letGo: { rb: 1, te: 0.6 },
  // Seconds the screen man sells the block before he goes.
  delay: { rb: 0.55, te: 0.7 },
  ready: { rb: 3.0, te: 2.0 }, // yards short of his first spot that he is out and can be thrown to
  start: 0.15, // seconds from the snap to a bubble man's first step
  // A called bubble that finishes past the line (without setup.screenRules)
  // starts with the other receivers and finishes nearer the line.
  upfield: { wait: 0.2, finish: 0.5 },
  bubbleRead: 0.55, // seconds later the defense reads a bubble

  // The screen man, in yd/s.
  pace: { rb: 5.0, te: 4.4, bubble: 4.8, other: 5.0 },
  show: { rb: 3.2, te: 3.1, bubble: 3.5, other: 3.3 }, // once he is out and showing for the ball
  vary: 0.2, // share either way of that pace from snap to snap
  through: 3.4, // speed he keeps through the waypoints on the way
  slide: 2.6, // working outward behind the line
  ease: 0.8, // seconds before turnAt that he starts up toward the line
  easeTo: -0.4,
  up: 6.0, // working upfield once held too long
  bubbleUp: 6.6,
  upRate: 9,
  upLead: 1.3,
  feet: 7.5, // yd/s per second his feet change pace in close work
  meet: 10, // and adjusting to the ball

  // Blockers, in yd/s.
  set: { rb: 1.5, te: 2.2 }, // yards shallower the releasing linemen sell their set
  convoy: 5.4, // a released lineman
  convoyChase: 5.2,
  wall: 2.6, // yards ahead of the catch the convoy sets its wall
  stalk: 6.4, // a receiver closing from far off
  approach: 3.8, // and into contact
  approachAt: 3, // yards off his man from which he gathers
  chase: 6.2, // a receiver after the catch
  fit: 0.25, // share of the way from his man to the ball that he aims
  reach: { OL: 1.6, other: 1.3 }, // yards from which he gets hands on him
  gap: 1.0, // yards between an engaged pair
  hold: 2.4, // yd/s an engaged defender fights toward the ball
  give: 0.6, // yd/s a receiver drives his man back before the catch
  pair: 9, // yd/s per second an engaged pair changes pace
  rally: 6.5, // defenders coming down for a bubble
  rallyAt: 1.0, // and how far from the line they come
  // Seconds after the release that defenders near a screen break on it
  // while the ball is in the air, and from how far.
  trigger: { rb: 0.4, te: 0.32, bubble: 0.28, other: 0.32 },
  triggerFrom: 14,
  triggerAt: 1.5, // yards upfield of the catch that they come to
  drive: 2.2, // yd/s a receiver drives his man downfield once the screen is late

  // The carry.
  carry: { rb: 0.74, te: 0.6, bubble: 0.74, other: 0.68 }, // share of top speed
  carryOpen: 0.08, // more with nobody near
  carryTurn: 0.8,
  turnFor: 0.5, // seconds out of the catch that his feet bring him round
  turnRate: 3.4, // radians a second meanwhile
  turnPush: 1.0, // yd/s per second he gains meanwhile
  turnLeast: 3.0, // yd/s he gets going at meanwhile, at least
  gather: 0.65, // share of his pace left as he meets a tackler
  gatherAt: 5,

  // The pursuit of a screen: defenders trigger downhill on it.
  pursue: { rb: 0.72, te: 0.82, bubble: 0.7, other: 0.75 }, // share of top speed
  pursueFar: 0.06, // more from far off
  breakAt: { rb: 5, te: 4.6, bubble: 4.2, other: 4.6 }, // yards from the carrier that a tackler breaks down
  breakPace: { rb: 2.3, te: 2.5, bubble: 2.7, other: 2.5 }, // yd/s he comes in with
  hot: 0.1, // share either way of the pursuit's pace from snap to snap

  // Without setup.screenRules: seconds past his first moment (on a bubble,
  // past the set) the key may time a screen, as screen-rules.js has them.
  keyRoom: { rb: 0.25, te: 0.25, bubble: 0.42 },
  // And what a screen held past that meets: the defense reads it.
  held: {
    from: 0.1, // seconds past that moment the defense starts to read it
    over: 0.45, // seconds until it has read all of it
    reach: 16, // yards from the screen man within which defenders come down
    pace: 7.5,
    at: 0.5, // yards upfield of him that they come to
    pursue: 0.2, // more of their top speed in pursuit
    breakAt: 2.5,
    breakPace: 4,
    odds: 0.5, // scale on the chance a block is won
  },

  // Bubble and stalk routes on other plays.
  back: 8, // yards off the ball on the far side from which a stalk blocker stays there
  backReach: 7, // yards within which he takes the man over him
  backPace: 4.2, // and works back inside after the catch
  stalkPace: 5.0,
  stalkStart: 0.2,
};

const K = SCREEN_PLAY;
const STEP = 1 / 60;

// ---------------------------------------------------------------- the clock

// Whether called screens play on the measured clock.
export const screensOnClock = () => !!K.on;

// The drop a called screen takes in place of `d`, the measured one.
export function screenDrop(key, d, play) {
  if (!play || play.family !== "screen" || !d || d.was === undefined) return d;
  const own = K.drops[key];
  return own ? { ...d, ...own } : d;
}

// Whether this snap's screen movement is the measured one. (Run-pass
// options, zone reads and screens inside other plays under
// setup.screenRules keep their own.)
export const screenBody = (state) => {
  if (state.physics !== 2 || !K.on || (state.screen && state.screen.option)) return false;
  const d = state.drop;
  return !d || !!d.run || !(d.rpo || d.option || d.shovel);
};

const kindOf = (r) => {
  const key = r.route ? r.route.key : r.routeKey;
  if (key === "bubble") return "bubble";
  if (key !== "screen") return "other";
  return r.pos === "RB" || r.pos === "FB" ? "rb" : "te";
};

// Sets up a called screen's timing at the snap.
export function startScreenPlay(state, target) {
  const sc = state.screen;
  if (!screenBody(state)) return;
  const kind = kindOf(target);
  const line = kind === "rb" ? "rb" : "te";
  sc.kind = kind;
  sc.releaseAt = K.release[line];
  if (sc.bubbleReadAt != null) sc.bubbleReadAt += K.bubbleRead;
  const g = createRng(`${state.setup.seed ?? 1}:screen`);
  for (const id of [...sc.ol, ...sc.stalk]) {
    const sb = state.byId[id].screenBlock;
    sb.rec = -1;
    sb.vary = g.range(0.9, 1.1);
    sb.gap = K.gap + g.range(-0.12, 0.15);
    const at = state.byId[id];
    if (at.pos !== "OL" && (at.x - state.ballX) * sc.side < -K.back) sb.back = { x: at.x, y: at.y };
    // A lineman about to release sells the set without giving all of a dropback's ground.
    const b = state.byId[id];
    const o = b.pos === "OL" && b.block && b.block.rusherId ? state.byId[b.block.rusherId] : null;
    if (o && o.rush && o.rush.blockerId === id) o.rush.give = (o.rush.give || 0) - K.set[line];
  }
  const route = target.route;
  route.vary = g.range(1 - K.vary, 1 + K.vary);
  // A bubble that finishes past the line is flattened, so that on the later
  // clock it is still caught near the line. (Same waypoints.)
  if (kind === "bubble" && route.pts[route.pts.length - 1].y > state.los) {
    const U = K.upfield;
    route.wait = U.wait;
    route.pts = route.pts.map((p, i) => ({ ...p, y: i === route.pts.length - 1 ? Math.min(p.y, state.los + U.finish) : Math.min(p.y, state.los - 0.8) }));
  }
  let ready = 0;
  if (route.key === "screen") {
    route.delay = K.delay[line];
    // A back coming from depth is out, and can be thrown to, on the way to
    // his first spot. (The route keeps its waypoints.)
    const wp = route.pts[0];
    const cut = K.ready[line];
    if (route.pts.length > 1 && hypot(wp.x - target.x, wp.y - target.y) > cut) route.outBy = cut;
    ready = readyAt(target);
    sc.releaseAt = Math.max(sc.releaseAt, ready - K.lead[line]);
  }
  sc.hot = g.range(-1, 1);
  const drop = state.drop;
  const su = state.setup || {};
  // The latest press the key may choose (oracle.js reads it as it reads
  // rules.lastKey). Under setup.screenRules the foul is what a held screen costs.
  if (!su.screenRules && !su.freeScramble && drop && K.keyRoom[kind] != null) {
    const lastBeat = drop.setTime + (drop.hitches || 0) * (drop.beat || 0);
    const lastKey = route.key === "screen" ? Math.max(drop.setTime - 0.2, ready, Math.min(drop.setTime, ready + 0.3)) + K.keyRoom[kind] : Math.max(lastBeat, drop.setTime + K.keyRoom[kind]);
    sc.cap = { id: target.id, lastKey };
  }
}

// How far the defense has read a screen held too long, 0 to 1.
function heldFor(state) {
  const sc = state.screen;
  if (!sc.cap) return 0;
  const ti = state.throwInfo;
  const t = ti ? ti.commandT ?? ti.t : state.throwQueue ? state.throwQueue.t0 : state.t;
  return clamp((t - sc.cap.lastKey - K.held.from) / K.held.over, 0, 1);
}

// A defender coming down for a screen held too long. False when he isn't.
export function sniffOut(state, d, dt) {
  const sc = state.screen;
  if (!sc.cap || state.phase !== "live" || state.ball.state !== "held" || state.qbRunner || state.scramble || heldFor(state) <= 0) return false;
  if (d.rush || d.blockedUntil > state.t) return false;
  const r = state.byId[sc.targetId];
  const tx = r.x + r.vx * 0.35;
  const ty = Math.max(r.y + r.vy * 0.35 + K.held.at, state.los + K.held.at);
  const g = hypot(tx - d.x, ty - d.y);
  if (g > K.held.reach) return false;
  leavesCover(state, d);
  d.faceTarget = g < 4 ? { x: r.x, y: r.y } : null;
  comeFor(d, tx, ty, Math.min(K.held.pace, d.attrs.speed, 1.5 + g), dt);
  return true;
}

// A rusher the releasing line lets through.
export function letThrough(state, r) {
  if (K.letGo[state.screen.kind === "rb" ? "rb" : "te"] < 1) r.rush.letGo = state.t;
}

// One step of that rusher while the ball is held. False for any other.
export function letGoStep(state, r, aim, dt) {
  const sc = state.screen;
  if (!sc || !sc.kind || state.qbRunner || state.scramble) return false;
  const k = K.letGo[sc.kind === "rb" ? "rb" : "te"];
  go(r, aim.x - r.x, aim.y - r.y, r.attrs.speed * 0.92, dt, 0.8, 1, k);
  return true;
}

// Whether the screen man is out: past his first spot, or near enough to it.
export function screenOut(route, idx, x, y) {
  if (idx >= 1) return true;
  if (!route.outBy) return false;
  const wp = route.pts[0];
  return hypot(wp.x - x, wp.y - y) < route.outBy;
}
export const slippedOut = (r) => screenOut(r.route, r.route.idx, r.x, r.y);

// Seconds from the snap until the screen man is out.
function readyAt(r) {
  const g = ghostOf(r);
  let t = 0;
  while (t < 4 && !screenOut(r.route, g.idx, g.x, g.y)) {
    t += STEP;
    routeStep(r, g, t, STEP);
    g.x += g.vx * STEP;
    g.y += g.vy * STEP;
  }
  return t;
}

// When `r` starts on his route.
export const screenStart = (r) => (r.route.delay || 0) + (r.releaseDelay || 0) + (r.route.wait || 0) + (r.route.key === "bubble" ? K.start : r.route.key === "stalk" ? K.stalkStart : 0);

// ---------------------------------------------------------------- feet

const OPTS = { speed: 0, cruise: 0, drive: 1, brake: 1, turn: 1, free: true, planned: false };
function go(p, ux, uy, v, dt, turn = 1, dec = 1, drive = 1, planned = false) {
  if (v < 0.05) return brake(p, dt, dec);
  OPTS.speed = v;
  OPTS.cruise = Math.max(v, p.attrs.speed * 0.8);
  OPTS.turn = turn;
  OPTS.brake = dec;
  OPTS.drive = drive;
  OPTS.planned = planned;
  moveDir(p, ux, uy, 1, dt, OPTS);
}

// Close footwork: toward velocity (wx, wy), no faster than `rate`.
function ease(p, wx, wy, rate, dt) {
  let ex = wx - p.vx;
  let ey = wy - p.vy;
  const e = hypot(ex, ey);
  const lim = rate * dt;
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  p.vx += ex;
  p.vy += ey;
  if (p.kin) {
    p.kin.want = hypot(wx, wy);
    p.kin.asked = true;
  }
}

// One step of short-area running toward (tx, ty) at up to `top`, passing
// through at `vEnd`. His legs push as the measured body does; at these
// speeds he redirects with his feet rather than running an arc.
export function feetTo(p, tx, ty, top, vEnd, dt, rate = K.feet) {
  const a = p.attrs;
  const dx = tx - p.x;
  const dy = ty - p.y;
  const d = hypot(dx, dy);
  const sp = speedOf(p);
  if (d < 0.04) return ease(p, 0, 0, rate, dt);
  const ux = dx / d;
  const uy = dy / d;
  const dec = a.decel * 0.9;
  let want = Math.min(top * (p.fatigue ?? 1) * (p.held ?? 1), Math.sqrt(vEnd * vEnd + 2 * dec * Math.max(0, d - 0.03)));
  if (vEnd === 0) want = Math.min(want, d * 5);
  const along = p.vx * ux + p.vy * uy;
  let lim = rate;
  if (along > sp * 0.8) lim = want > along ? Math.max(1.5, accelAt(a, Math.max(0, along))) : Math.min(rate, a.decel * 1.1);
  ease(p, ux * want, uy * want, lim, dt);
}

// His pace on the way to waypoint `i` from `at`.
export function screenPace(r, i, at) {
  const kind = kindOf(r);
  const vary = r.route.vary || 1;
  const out = kind === "bubble" ? i >= 2 : screenOut(r.route, i, at.x, at.y);
  return out ? K.show[kind] * vary : K.pace[kind] * lerp(1, vary, 0.4);
}

// Where to aim on the way through waypoint `i`, so the path bends through it.
export function bendTo(pts, i, x, y, out) {
  const wp = pts[i];
  const n = pts[i + 1];
  out.x = wp.x;
  out.y = wp.y;
  if (!n) return out;
  const w = clamp(1 - hypot(wp.x - x, wp.y - y) / 1.8, 0, 1) * 0.55;
  out.x = lerp(wp.x, n.x, w);
  out.y = lerp(wp.y, n.y, w);
  return out;
}

// Whether he has come through waypoint `i`.
export function throughAt(pts, i, x, y) {
  const wp = pts[i];
  const n = pts[i + 1];
  const d = hypot(wp.x - x, wp.y - y);
  if (d < 0.8) return true;
  return !!n && d < 2.5 && (x - wp.x) * (n.x - wp.x) + (y - wp.y) * (n.y - wp.y) > 0;
}

// ---------------------------------------------------------------- the route

const OWN = new Set(["screen", "bubble", "stalk"]);

// Whether this module runs `r`'s route.
export function runsScreenRoute(state, r) {
  const route = r.route;
  return !!route && !route.run && !route.block && !route.legal && !route.sideline && OWN.has(route.key) && route.pts.length > 0 && !!route.pts[route.pts.length - 1].stop && screenBody(state);
}

const ghostOf = (r) => ({ x: r.x, y: r.y, vx: r.vx, vy: r.vy, attrs: r.attrs, fatigue: r.fatigue, held: 1, kin: null, idx: r.route.idx, done: r.status === "settled" });
const AIM = { x: 0, y: 0 };

function routeStep(r, g, t, dt) {
  const route = r.route;
  if (t < screenStart(r)) return ease(g, 0, 0, K.feet, dt);
  const pts = route.pts;
  const i = Math.min(g.idx, pts.length - 1);
  const last = i === pts.length - 1;
  const wp = pts[i];
  if (g.done) return ease(g, 0, 0, g.attrs.decel, dt);
  const top = route.key === "stalk" ? K.stalkPace : screenPace(r, i, g);
  bendTo(pts, i, g.x, g.y, AIM);
  feetTo(g, AIM.x, AIM.y, top, last ? 0 : K.through, dt);
  if (last) {
    if (hypot(wp.x - g.x, wp.y - g.y) < 0.45) g.done = true;
  } else if (throughAt(pts, i, g.x, g.y)) g.idx++;
}

// One step of a bubble, screen or stalk route without setup.screenRules.
export function screenRouteStep(state, r, dt) {
  const g = ghostOf(r);
  g.kin = r.kin;
  g.held = r.held ?? 1;
  routeStep(r, g, state.t, dt);
  r.vx = g.vx;
  r.vy = g.vy;
  r.route.idx = g.idx;
  r.faceTarget = null;
  if (g.done) {
    if (r.status !== "settled") r.settleX = r.x;
    r.status = "settled";
    if (!r.route.stalk) r.faceTarget = { x: state.qb.x, y: state.qb.y };
  } else if (r.route.key === "screen" && slippedOut(r) && speedOf(r) < 4.5) r.faceTarget = { x: state.qb.x, y: state.qb.y };
}

// Where that route has him `T` seconds on.
export function screenRouteAhead(state, r, T) {
  const g = ghostOf(r);
  for (let t = 0; t < T - 1e-9; t += STEP) {
    const h = Math.min(STEP, T - t);
    routeStep(r, g, state.t + t + h, h);
    g.x += g.vx * h;
    g.y += g.vy * h;
  }
  return { x: clamp(g.x, 0.5, FIELD_WIDTH - 0.5), y: Math.min(g.y, Math.max(r.y, END_LINE_OPP - 1)) };
}

// Meeting the ball: he gets there as it does and keeps moving through it.
export function meetScreen(state, r, bx, by, dt) {
  const b = state.ball;
  const since = state.t - b.releaseT;
  if (since < 0.06) return false;
  const remain = Math.max(dt, b.T - since);
  const dx = bx - r.x;
  const dy = by - r.y;
  const d = hypot(dx, dy);
  const v = speedOf(r);
  const top = r.attrs.speed * 0.85;
  let wx = dx / remain;
  let wy = dy / remain;
  const need = d / remain;
  if (need > top) {
    wx *= top / need;
    wy *= top / need;
  }
  if (v > 1.5 && remain < 0.15) {
    // The last stride: he holds his line and takes it with his hands.
    const w = remain / 0.15;
    wx = lerp(r.vx, wx, w * 0.6);
    wy = lerp(r.vy, wy, w * 0.6);
  } else if (v > 1.5 && (wx * r.vx + wy * r.vy) / (v * (need || 1)) < 0.3 && d < 1.5) {
    // The ball is on him or just behind: he gathers and takes it.
    wx = lerp(r.vx * 0.6, wx, 0.5);
    wy = lerp(r.vy * 0.6, wy, 0.5);
  }
  r.faceTarget = v < 5 ? { x: b.from ? b.from.x : state.qb.x, y: b.from ? b.from.y : state.qb.y } : null;
  ease(r, wx, wy, K.meet, dt);
  return true;
}

// ---------------------------------------------------------------- the carry

// He has caught a called screen: he turns upfield at once, with the speed
// he caught it at.
export function takeScreen(state, r) {
  const sc = state.screen;
  if (!sc || !sc.kind || r.id !== sc.targetId || !r.carry) return false;
  r.carry.screen = true;
  return true;
}

// One step of that carry, wanting to go along (ux, uy). False for any other.
export function screenCarryStep(state, c, ux, uy, chasers, dt) {
  const k = c.carry;
  if (!k || !k.screen) return false;
  const a = c.attrs;
  const v = speedOf(c);
  const since = state.t - k.t0;
  let front = Infinity;
  let near = Infinity;
  for (const d of chasers) {
    if (d.down > 0 || d.blockedUntil > state.t) continue;
    const dx = d.x - c.x;
    const dy = d.y - c.y;
    const g = hypot(dx, dy);
    if (g < near) near = g;
    if (g < front && g > 0.01 && dy / g > 0.3) front = g;
  }
  const cruise = a.speed * (K.carry[state.screen.kind] + K.carryOpen * clamp((near - 4) / 5, 0, 1));
  let want = cruise;
  if (front < K.gatherAt) want = cruise * lerp(K.gather, 1, clamp((front - 1) / (K.gatherAt - 1), 0, 1));
  const l = hypot(ux, uy) || 1;
  const hx = ux / l;
  const hy = uy / l;
  if (since < K.turnFor) {
    // Out of the catch his feet bring him round without stopping.
    const push = v < K.turnLeast ? 5 : K.turnPush;
    let sp = v < want ? Math.min(want, v + push * dt) : Math.max(want, v - a.decel * 0.6 * dt);
    let nx = hx;
    let ny = hy;
    if (v > 0.6) {
      nx = c.vx / v;
      ny = c.vy / v;
      const c0 = nx * hx + ny * hy;
      const cross = nx * hy - ny * hx;
      const w = K.turnRate * dt;
      if (c0 > 0 && Math.abs(cross) <= sin(w)) {
        nx = hx;
        ny = hy;
      } else {
        const sw = cross < 0 ? -sin(w) : sin(w);
        const cw = cos(w);
        const mx = nx * cw - ny * sw;
        ny = nx * sw + ny * cw;
        nx = mx;
      }
    } else if (v > 0.05) {
      ease(c, hx * sp, hy * sp, K.feet, dt);
      return true;
    }
    c.vx = nx * sp;
    c.vy = ny * sp;
    if (c.kin) {
      c.kin.want = want;
      c.kin.asked = true;
    }
    return true;
  }
  go(c, hx, hy, want, dt, K.carryTurn, 0.7, a.usage ? a.usage.drive : 1);
  return true;
}

// ---------------------------------------------------------------- blocks

// Seconds a won block by `b` holds. `u` is a draw in 0..1.
export function screenHold(b, manDb, u, early) {
  return (manDb ? K.manHold : SCREEN_HOLD[b.pos] ?? 1.7) * lerp(1 - K.spread, 1 + K.spread, u) * (early ? K.early : 1);
}

// The chance `b` wins a block.
export function screenOdds(state, b, manDb, d = null) {
  const p = manDb ? K.manWin : K.win[b.pos] ?? 0.6;
  const kind = state.screen.kind;
  if (!kind) return p;
  return p * K.odds[kind] * (b.screenBlock.last ? K.again : 1) * (d && d.shedBy ? K.beaten : 1) * lerp(1, K.held.odds, heldFor(state));
}

// Records a block made, in s.blocks.
export function noteBlock(state, b, d) {
  const sb = b.screenBlock;
  if (!state.blocks || !sb) return;
  closeBlock(state, b);
  sb.rec = state.blocks.length;
  state.blocks.push({ by: b.id, on: d.id, t0: state.t, t1: null, kind: b.pos === "OL" ? "screen" : "stalk" });
  if (state.screen.kind) {
    d.heldBy = b.id;
    sb.until = d.blockedUntil;
    sb.full = state.ball.state === "held" ? (d.blockedUntil - state.t) / K.early : 0;
  }
}

export function closeBlock(state, b) {
  const sb = b.screenBlock;
  if (!sb || !(sb.rec >= 0) || !state.blocks) return;
  const rec = state.blocks[sb.rec];
  if (rec && rec.t1 === null) rec.t1 = state.t;
  sb.rec = -1;
}

// His block on `d` has run out.
export function offBlock(state, b, d) {
  const sb = b.screenBlock;
  closeBlock(state, b);
  if (!d || !state.screen.kind) return;
  sb.offAt = state.t;
  sb.full = 0;
  if (d.heldBy === b.id) {
    d.heldBy = null;
    d.shedBy = b.id;
    d.faceTarget = null;
  }
  b.faceTarget = null;
}

// Whether `b` may take `d` now.
export const mayTake = (state, b, d) => !(b.screenBlock.last === d.id && b.screenBlock.offAt > state.t - K.shed);

// An engaged blocker stays between his man and the ball.
export function holdBlock(state, b, d, focus, dt) {
  const sb = b.screenBlock;
  if (sb.full && state.ball.state !== "held") {
    if (K.renew > 0 && d.blockedUntil === sb.until) d.blockedUntil = sb.until = Math.max(d.blockedUntil, state.t + sb.full * K.renew * (1 - heldFor(state)));
    sb.full = 0;
  }
  const gap = sb.gap || K.gap;
  const l = hypot(focus.x - d.x, focus.y - d.y) || 1;
  // Between the two, eased round from where he stands.
  const m = hypot(b.x - d.x, b.y - d.y) || 1;
  let ux = lerp((b.x - d.x) / m, (focus.x - d.x) / l, 0.5);
  let uy = lerp((b.y - d.y) / m, (focus.y - d.y) / l, 0.5);
  const n = hypot(ux, uy) || 1;
  ux /= n;
  uy /= n;
  let wx = d.vx + (d.x + ux * gap - b.x) * 5;
  let wy = d.vy + (d.y + uy * gap - b.y) * 5;
  const w = hypot(wx, wy);
  if (w > 6) {
    wx *= 6 / w;
    wy *= 6 / w;
  }
  ease(b, wx, wy, K.pair * 1.4, dt);
  b.faceTarget = { x: d.x, y: d.y };
}

// An engaged defender. False when no screen blocker of this module has him.
export function heldStep(state, d, carrier, dt) {
  const sc = state.screen;
  if (!sc || !sc.kind || !d.heldBy) return false;
  const b = state.byId[d.heldBy];
  if (!b || !b.screenBlock || b.screenBlock.engaged !== d.id) return false;
  let wx;
  let wy;
  if (carrier) {
    const l = hypot(carrier.x - d.x, carrier.y - d.y) || 1;
    wx = ((carrier.x - d.x) / l) * K.hold;
    wy = ((carrier.y - d.y) / l) * K.hold;
  } else {
    const l = hypot(d.x - b.x, d.y - b.y) || 1;
    wx = ((d.x - b.x) / l) * K.give;
    wy = Math.max(0, (d.y - b.y) / l) * K.give;
    if (isLate(state) && d.y < state.los + 5) wy = K.drive;
  }
  ease(d, wx, wy, K.pair, dt);
  d.faceTarget = { x: b.x, y: b.y };
  return true;
}

// A blocker on the move: with his feet while he gets out of his set or
// works close, on the measured body once he is running.
function runTo(b, tx, ty, top, vEnd, dt) {
  const v = speedOf(b);
  const dx = tx - b.x;
  const dy = ty - b.y;
  const d = hypot(dx, dy) || 1;
  const c = v > 0.5 ? (b.vx * dx + b.vy * dy) / (v * d) : 1;
  if (d < 3 || (c < 0.3 && v < 5)) return feetTo(b, tx, ty, top, vEnd, dt, K.feet * 1.2);
  go(b, dx, dy, top, dt);
}

// A free blocker closes on `d`.
export function closeOn(state, b, d, focus, carrier, dt) {
  const ol = b.pos === "OL";
  const vary = b.screenBlock.vary || 1;
  const top = (ol ? (carrier ? K.convoyChase : K.convoy) : carrier ? K.chase : K.stalk) * vary;
  const g = hypot(d.x - b.x, d.y - b.y) || 1;
  if (ol && !carrier && g > 3.5 && b.y < focus.y + K.wall) {
    // Out of his set he gets depth ahead of the catch first.
    const sc = state.screen;
    const n = sc.ol.indexOf(b.id);
    const end = focus.route && focus.route.pts[focus.route.pts.length - 1];
    const ex = end ? end.x : focus.x;
    const ey = (end ? Math.max(end.y, focus.y) : focus.y) + K.wall + n * 0.4;
    const wx = lerp(ex + sc.side * (1.5 - n * 2.5), d.x, 0.35);
    b.faceTarget = null;
    return runTo(b, wx, Math.max(ey, Math.min(d.y, ey + 2)), top, top, dt);
  }
  // Lead him a little, on the ball's side of him.
  const lead = clamp(g / 8, 0, 0.5);
  const fit = K.fit * clamp(g / 6, 0.3, 1);
  const tx = d.x + d.vx * lead + (focus.x - d.x) * fit;
  const ty = d.y + d.vy * lead + (focus.y - d.y) * fit;
  let want = top;
  if (!ol && !carrier && isLate(state)) {
    // Late, he goes on blocking downfield.
    b.faceTarget = null;
    return runTo(b, tx, Math.max(ty, d.y), top, 3, dt);
  }
  if (!ol && g < K.approachAt && (!carrier || speedOf(d) < 4)) want = lerp(K.approach, top, clamp((g - 1.5) / (K.approachAt - 1.5), 0, 1));
  b.faceTarget = !ol && g < 2.5 && speedOf(b) < 4.5 ? { x: d.x, y: d.y } : null;
  runTo(b, tx, ty, want, Math.min(want, 3), dt);
}

// Whether the screen man has given up waiting behind the line.
const isLate = (state) => !!(state.screen.rules && state.screen.rules.turned);

// Whether `d` is a man to block before the catch: once the screen man has
// gone upfield, the blockers go upfield with him.
export const screenThreat = (state, d) => !isLate(state) || d.y > state.los + 2.5;

export const screenReach = (b) => (b.pos === "OL" ? K.reach.OL : K.reach.other);

// A free blocker with nobody to take.
export function escortTo(state, b, tx, ty, through, dt) {
  const top = (b.pos === "OL" ? K.convoy : K.stalk) * (b.screenBlock.vary || 1);
  b.faceTarget = null;
  if (!through && isLate(state)) return runTo(b, tx, Math.max(ty, state.los + 4), top, 0, dt);
  if (through) runTo(b, tx, ty, top, top, dt);
  else feetTo(b, tx, ty, top, 0, dt);
}

// A stalk blocker split wide on the far side: he takes the man over him
// rather than crossing the field, and comes back inside at a jog once the
// ball is caught. False when he has a man close enough to block for the ball.
export function backStep(state, b, d, carrier, dt) {
  const sb = b.screenBlock;
  if (!sb.back || (!carrier && isLate(state))) return false;
  if (d && hypot(d.x - b.x, d.y - b.y) < K.backReach) return false;
  if (carrier && hypot(carrier.x - b.x, carrier.y - b.y) < 12) return false;
  const sc = state.screen;
  b.faceTarget = null;
  if (!carrier) {
    let o = null;
    let od = K.backReach;
    for (const m of state.defense) {
      if (m.rush || m.blockedUntil > state.t || m.down > 0) continue;
      const g = hypot(m.x - b.x, m.y - b.y);
      if (g < od && (m.x - state.ballX) * sc.side < 0) {
        od = g;
        o = m;
      }
    }
    if (o) {
      feetTo(b, o.x + sc.side * 0.5, o.y - 0.6, K.stalkPace, 0, dt);
    } else feetTo(b, sb.back.x + sc.side, Math.max(state.los + 3, sb.back.y), K.stalkPace, 0, dt);
    return true;
  }
  const tx = lerp(b.x, carrier.x, 0.5);
  const ty = Math.max(b.y, carrier.y + 3);
  runTo(b, tx + sc.side * 3, ty, K.backPace * (sb.vary || 1), K.backPace, dt);
  return true;
}

// He leaves his coverage to come for the screen: d.cover says he runs.
function leavesCover(state, d) {
  const L = d.legs;
  if (!L || !d.cover) return;
  L.t = -1;
  L.sq = false;
  L.bail = false;
  if (L.gait === "run" || (L.since > 0 && state.t - L.since < 0.3)) return;
  L.gait = L.next = "run";
  L.since = state.t;
  if (d.cover.gaits.length < 40) d.cover.gaits.push({ t: state.t, gait: "run" });
}

// A defender coming down for a bubble.
export function rallyTo(state, d, r, dt) {
  leavesCover(state, d);
  const ty = Math.max(r.y + r.vy * 0.35 + (isLate(state) ? 3 : 0), state.los + K.rallyAt);
  steer(d, r.x + r.vx * 0.35, ty, dt, { speed: Math.min(K.rally, d.attrs.speed), vEnd: 1.5, drive: 1, turn: 1, free: true });
}

// A defender breaking on a screen in the air. False when he isn't.
export function triggerOn(state, d, dt) {
  const sc = state.screen;
  const b = state.ball;
  if (!sc || !sc.kind || state.phase !== "air" || b.targetId !== sc.targetId || b.throwaway || !b.target) return false;
  const late = heldFor(state);
  if (state.t < b.releaseT + K.trigger[sc.kind] * (1 - late) * (d.ai.ballReact ? clamp(d.ai.ballReact / 0.27, 0.7, 1.4) : 1)) return false;
  if (d.rush || b.target.y > state.los + 2) return false;
  const tx = b.target.x;
  const ty = Math.max(b.target.y + lerp(K.triggerAt, K.held.at, late), state.los + 0.5);
  const g = hypot(tx - d.x, ty - d.y);
  if (g > lerp(K.triggerFrom, K.held.reach, late)) return false;
  leavesCover(state, d);
  d.faceTarget = g < 4 ? { x: tx, y: b.target.y } : null;
  comeFor(d, tx, ty, Math.min(pursuit(state, d, g), 2 + g), dt);
  return true;
}

// ---------------------------------------------------------------- pursuit

// One step of a defender coming for the screen: he redirects with his feet
// at low speed and runs on the measured body above it.
function comeFor(d, tx, ty, want, dt) {
  const v = speedOf(d);
  const dx = tx - d.x;
  const dy = ty - d.y;
  const g = hypot(dx, dy) || 1;
  const c = v > 0.5 ? (d.vx * dx + d.vy * dy) / (v * g) : 1;
  if (v < 3.2 && (c < 0.5 || g < 4)) return feetTo(d, tx, ty, want, want, dt, d.attrs.lat || K.feet);
  go(d, dx, dy, want, dt, 1, 1, 1);
}

const pursuit = (state, d, g) => d.attrs.speed * Math.min(0.97, K.pursue[state.screen.kind] + K.held.pursue * heldFor(state) + K.hot * (state.screen.hot || 0) + K.pursueFar * clamp((g - 6) / 10, 0, 1));

// A defender chasing the screen man after the catch. False for any other run.
export function screenChase(state, d, c, dt) {
  if (!c.carry || !c.carry.screen) return false;
  const dx = c.x - d.x;
  const dy = c.y - d.y;
  const g = hypot(dx, dy) || 1e-6;
  let want = pursuit(state, d, g);
  const into = -(c.vx * dx + c.vy * dy) / g;
  // Where the two meet.
  const A = c.vx * c.vx + c.vy * c.vy - want * want;
  const B = 2 * (dx * c.vx + dy * c.vy);
  const disc = B * B - 4 * A * g * g;
  let t = 1.2;
  if (Math.abs(A) > 1e-6 && disc >= 0) {
    const q = Math.sqrt(disc);
    const t1 = (-B - q) / (2 * A);
    const t2 = (-B + q) / (2 * A);
    t = t1 > 0 && t2 > 0 ? Math.min(t1, t2) : Math.max(t1, t2);
    if (t <= 0) t = 1;
  }
  t = clamp(t, 0, 2);
  let tx = c.x + c.vx * t;
  let ty = c.y + c.vy * t;
  const late = heldFor(state);
  const at = lerp(K.breakAt[state.screen.kind], K.held.breakAt, late);
  if (g < at && into > -1) {
    if (d.gathering == null && state.breakdowns && state.breakdowns.length < 30) {
      d.gathering = state.breakdowns.length;
      state.breakdowns.push({ id: d.id, t0: state.t, t1: state.t + 0.3 });
    }
    if (d.gathering != null) state.breakdowns[d.gathering].t1 = Math.max(state.breakdowns[d.gathering].t1, state.t);
    const come = lerp(K.breakPace[state.screen.kind], K.held.breakPace, late) + K.hot * 10 * (state.screen.hot || 0) + Math.max(0, -into);
    want = lerp(come, want, clamp((g - 1.5) / (at - 1.5), 0, 1));
    tx = c.x + c.vx * 0.15;
    ty = c.y + c.vy * 0.15;
  } else {
    if (d.gathering != null && g > at + 1.5) d.gathering = null;
    if (into < -2) want = Math.max(want, Math.min(d.attrs.speed * 0.95, -into + 1.5));
  }
  d.faceTarget = null;
  comeFor(d, tx, ty, want, dt);
  return true;
}
