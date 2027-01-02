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
// upfield 0.4 s later. Tackler and carrier meet at about 4 yd/s between
// them.
//
// State a picture may read: s.blocks entries of kind "screen" (a released
// lineman) and "stalk" (a receiver or tight end blocking for the screen).

import { clamp, lerp, angleDiff } from "./geom.js";
import { hypot, sin, cos, atan2 } from "./math.js";
import { FIELD_WIDTH, END_LINE_OPP } from "./field.js";
import { moveDir, steer, brake, speedOf, accelAt } from "./players.js";
import { createRng } from "./rng.js";
import { SCREEN_SPACE, spaced, planSpace, clearAim, planBlocks, closeAim, spareAim, sealAim, carryWay, chaseAim, pairRoom, roundAim, heldPast } from "./screen-space.js";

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
  odds: { rb: 1.05, te: 0.85, bubble: 1.25, other: 1 },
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
  hold: 2.2, // yd/s an engaged defender fights toward the ball
  holdLeft: 0.4, // share of that left once the ball has gone by
  give: 0.6, // yd/s a receiver drives his man back before the catch
  pair: 8, // yd/s per second an engaged pair changes pace
  swing: 0.8, // radians a second an engaged blocker works round his man
  swingMost: 0.9, // and how far round from where he took him
  pull: 2.2, // yd/s he closes up on him at, at most
  absorb: 16, // yd/s per second the contact takes off his man
  stick: 2.5, // after the catch, yards nearer another man has to be before a blocker leaves the one he is after
  // In pass protection on a called screen: how fast an engaged blocker
  // works square on his man, and how quickly his pace changes.
  square: { pull: 2.6, top: 5, rate: 10 },
  byQb: 1.4, // yards off the quarterback's line that a back steps up past him
  // A lineman just out of his set and a rusher let through pass beside
  // each other: seconds after the release that they do, yards between them,
  // seconds ahead they look, yd/s apart at most, yd/s per second each gives
  // way at, and the lineman's share of it.
  room: { span: 0.8, wide: 0.8, ahead: 0.7, most: 3.5, rate: 9, share: 0.3 },
  rally: 6.5, // defenders coming down for a bubble
  rallyAt: 1.0, // and how far from the line they come
  // Seconds after the release that defenders near a screen break on it
  // while the ball is in the air, and from how far.
  trigger: { rb: 0.4, te: 0.32, bubble: 0.35, other: 0.32 },
  triggerFrom: 14,
  triggerAt: 1.5, // yards upfield of the catch that they come to
  drive: 2.2, // yd/s a receiver drives his man downfield once the screen is late

  // The carry.
  carry: { rb: 0.74, te: 0.57, bubble: 0.77, other: 0.68 }, // share of top speed
  carryOpen: 0.08, // more with nobody near
  carryTurn: 0.8,
  turnFor: 0.5, // seconds out of the catch that his feet bring him round
  turnRate: 3.4, // radians a second meanwhile
  turnPush: 1.0, // yd/s per second he gains meanwhile
  turnLeast: 3.0, // yd/s he gets going at meanwhile, at least
  turnLat: 10, // most yd/s per second sideways meanwhile
  gather: 3.9, // yd/s he meets a tackler at
  gatherSpread: 1.5, // either way from snap to snap
  gatherFor: 0.9, // seconds before contact that he gathers
  gatherDec: 1.0, // share of his braking he gathers with

  // The pursuit of a screen: defenders trigger downhill on it.
  pursue: { rb: 0.75, te: 0.82, bubble: 0.7, other: 0.75 }, // share of top speed
  pursueFar: 0.06, // more from far off
  breakAt: { rb: 0.9, te: 0.9, bubble: 0.9, other: 0.9 }, // seconds before contact that a tackler comes under control
  breakPace: { rb: 3.6, te: 3.4, bubble: 3.4, other: 3.4 }, // yd/s of closing speed he meets the carrier at
  breakSide: 0.8, // more from the side
  breakFar: 1.1, // and more for each yard beyond arm's length
  breakGive: 1.0, // most yd/s he gives ground at
  breakPlant: 1.4, // share of his braking he plants with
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
    breakAt: 0.5,
    breakPace: 5,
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
const G = SCREEN_SPACE;
export { SCREEN_SPACE };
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
  for (const [n, id] of [...sc.ol, ...sc.stalk].entries()) {
    const sb = state.byId[id].screenBlock;
    sb.n = n;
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
  planSpace(state, target);
  const roomy = spaced(state);
  const wider = roomy && route.quick != null;
  const W = wider && sc.space.deep ? G.deepBack : G.wide;
  let ready = 0;
  if (route.key === "screen") {
    route.delay = K.delay[line] - (wider ? W.sooner : 0);
    // A back coming from depth is out, and can be thrown to, on the way to
    // his first spot. (The route keeps its waypoints.)
    const wp = route.pts[0];
    const cut = wider ? W.outBy : K.ready[line];
    if (route.pts.length > 1 && hypot(wp.x - target.x, wp.y - target.y) > cut) route.outBy = cut;
    ready = readyAt(target);
    const sooner = roomy ? G.sooner[line] : 0;
    sc.releaseAt = Math.max(sc.releaseAt - sooner, ready - K.lead[line] - sooner);
  }
  sc.hot = g.range(-1, 1);
  const drop = state.drop;
  if (roomy && kind === "rb" && G.rush.on && drop && sc.ol.length) {
    const U = G.rush;
    const q = createRng(`${state.setup.seed ?? 1}:screen-rush`);
    sc.rushersRead *= U.read;
    sc.space.rush = {
      home: drop.setTime + U.home + q.range(-U.vary, U.vary),
      off: q.range(U.tight, U.off),
      due: drop.setTime + U.arrive + q.range(-U.spread, U.spread),
      set: false,
    };
  }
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

// The same, and under setup.screenRules how far past the line a late throw went.
function readOf(state) {
  const sc = state.screen;
  if (sc.cap || !sc.rules) return heldFor(state);
  const call = sc.rules.call;
  return call && !call.safe ? clamp(0.5 + call.pass / 2, 0, 1) : 0;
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
  if (K.letGo[state.screen.kind === "rb" ? "rb" : "te"] < 1 || rushOf(state)) r.rush.letGo = state.t;
}

// The rush on a running back screen with solid bodies (SCREEN_SPACE.rush).
const rushOf = (state) => (spaced(state) && state.screen.space.rush) || null;

// Once the line has released: rushers nobody blocked join in, and one man
// at least keeps coming at the quarterback.
function joinRush(state, U) {
  U.set = true;
  const qb = state.qb;
  let any = false;
  let best = null;
  let bd = Infinity;
  for (const r of state.rushers) {
    const rs = r.rush;
    if (!rs) continue;
    if (rs.phase === "free" && rs.letGo === undefined && !rs.blockerId) rs.letGo = state.t;
    if (rs.letGo === undefined) continue;
    if (!rs.readsScreen) any = true;
    const g = hypot(r.x - qb.x, r.y - qb.y);
    if (g < bd) {
      bd = g;
      best = rs;
    }
  }
  if (!any && best) best.readsScreen = false;
}

// Before the release a lineman steps off the lane of the rusher coming at
// him, most often inside it.
function offLane(state, b, r, dt, setOf) {
  const U = G.rush;
  const qb = state.qb;
  const sb = b.screenBlock;
  const side = state.screen.side;
  if (!sb.stepWay) sb.stepWay = ((b.x - r.x) * side - U.lean >= 0 ? 1 : -1) * side;
  const sp = setOf(state, b);
  const t = clamp((sp.y - r.y) / ((qb.y - r.y) || -1), 0, 1);
  b.squared = true;
  b.faceTarget = { x: r.x, y: Math.max(r.y, b.y + 1) };
  steer(b, r.x + (qb.x - r.x) * t + sb.stepWay * U.gap, Math.max(sp.y, Math.min(b.y, state.los - 1.5)), dt, SQUARE);
  return true;
}

// A rusher let through runs upfield past the quarterback's shoulder, bends
// round it, and once the throw is late turns in on him.
function rushPast(state, r, R, dt) {
  const U = G.rush;
  const rs = r.rush;
  const qb = state.qb;
  const dx = qb.x - r.x;
  const dy = qb.y - r.y;
  const d = hypot(dx, dy) || 1e-3;
  const hx = dx / d;
  const hy = dy / d;
  const top = r.attrs.speed * U.pace;
  const v = speedOf(r);
  // Across his way, on his own side of the quarterback.
  if (!rs.spin) {
    const way = Math.abs(dx) > 0.6 ? -Math.sign(dx) : -state.screen.side;
    rs.spin = -hy * way < 0 ? -1 : 1;
  }
  const px = -hy * rs.spin;
  const py = hx * rs.spin;
  const c = v > 0.5 ? r.vx * hx + r.vy * hy : 1;
  const into = Math.max(0, c / (v || 1));
  const left = R.home - state.t;
  if (!rs.turnsIn && Math.max(0, d - 0.8) / Math.max(U.close, c) + (v / U.feet) * (1 - into) >= left) rs.turnsIn = true;
  if (rs.turnsIn) {
    if (d < 5) {
      const w = clamp((d - 0.8) / Math.max(0.05, left), 2, Math.min(top, Math.max(U.close + 1.5, v)));
      ease(r, hx * w, hy * w, into > 0.85 && w > v ? Math.max(6, accelAt(r.attrs, v) * U.drive) : U.feet, dt);
    } else go(r, hx, hy, top, dt, U.turn, 1, U.drive, true);
    return true;
  }
  if (d < R.off + 1.2 || rs.pastQb) {
    // Carried on round his shoulder.
    rs.pastQb = true;
    const k = clamp((d - R.off) * 2, -1, 1);
    const ux = px + hx * k;
    const uy = py + hy * k;
    const m = hypot(ux, uy) || 1;
    const w = d < R.off + 0.4 ? Math.max(U.arc, Math.min(v, top, v - 0.5)) : Math.max(U.arc, Math.min(v, top));
    ease(r, (ux / m) * w, (uy / m) * w, U.feet, dt);
    return true;
  }
  // Along the tangent to that circle.
  const s = clamp(R.off / d, 0, 0.95);
  const f = Math.sqrt(1 - s * s);
  const want = clamp((d - U.near) / Math.max(0.2, R.due - state.t), top * U.least, top);
  go(r, hx * f + px * s, hy * f + py * s, want, dt, U.turn, 1, U.drive, true);
  return true;
}

// One step of that rusher while the ball is held. False for any other.
export function letGoStep(state, r, aim, dt) {
  const sc = state.screen;
  if (!sc || !sc.kind || state.qbRunner || state.scramble) return false;
  const R = rushOf(state);
  // (A quarterback the player steers is rushed as ever.)
  if (R) return !state.steered && rushPast(state, r, R, dt);
  const k = K.letGo[sc.kind === "rb" ? "rb" : "te"];
  go(r, aim.x - r.x, aim.y - r.y, r.attrs.speed * 0.92, dt, 0.8, 1, k);
  return true;
}

// With solid bodies: a spare back takes on the first rusher the line lets
// through, the inside one first, and blocks him for a while.
function pickUp(state, b) {
  const P = G.pickUp;
  const blk = b.block;
  if (!P.on || rushOf(state) || !blk.help || blk.rusherId || state.screen.releasedAt == null) return;
  const qb = state.qb;
  let m = null;
  let best = Infinity;
  for (const o of state.rushers) {
    const rs = o.rush;
    if (rs.letGo === undefined || rs.phase !== "free" || rs.readsScreen || rs.blockerId || o.down > 0 || (blk.only && !blk.only.has(o.id))) continue;
    const far = hypot(o.x - b.x, o.y - b.y);
    if (far > P.see || o.y < b.y) continue;
    const g = far + Math.abs(o.x - qb.x);
    if (g < best) {
      best = g;
      m = o;
    }
  }
  if (!m) return;
  const rs = m.rush;
  rs.blockerId = b.id;
  rs.phase = "approach";
  rs.winT = P.most;
  rs.round = null;
  blk.rusherId = m.id;
  blk.help = false;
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
  if (r.route.quick) return out ? (K.show[kind] + r.route.quickOut) * vary : (K.pace[kind] + r.route.quick) * lerp(1, vary, 0.4);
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
  if (route.clear) clearAim(route, i, g.x, g.y, AIM);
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

// Moves the copy `g` of screen man `r` through the next `n` steps of that
// (catch-body.js). He has steered for the first already. False when other
// legs have him.
const AHEAD = { t: 0, ball: null, qb: null };
export function meetScreenAhead(state, r, g, bx, by, n, dt) {
  const route = r.route;
  const sc = state.screen;
  const R = route && route.legal && sc.rules ? (sc.rules.id === r.id ? sc.rules : sc.men && sc.men[r.id]) : null;
  if (R ? !R.body : !runsScreenRoute(state, r)) return false;
  AHEAD.ball = state.ball;
  AHEAD.qb = state.qb;
  for (let i = 0; i < n; i++) {
    if (i) {
      AHEAD.t = state.t + i * dt;
      meetScreen(AHEAD, g, bx, by, dt);
    }
    g.x += g.vx * dt;
    g.y += g.vy * dt;
  }
  AHEAD.ball = AHEAD.qb = null;
  return true;
}

// ---------------------------------------------------------------- the carry

// He has caught a called screen: he turns upfield at once, with the speed
// he caught it at.
export function takeScreen(state, r) {
  const sc = state.screen;
  if (!sc || !sc.kind || r.id !== sc.targetId || !r.carry) return false;
  r.carry.screen = true;
  r.carry.meets = K.gather + createRng(`${state.setup.seed ?? 1}:screen-meet`).range(-1, 1) * K.gatherSpread;
  r.carry.gathered = 0;
  if (spaced(state) && G.held[sc.kind]) r.carry.held = G.held[sc.kind] * heldPast(state);
  return true;
}

// One step of that carry, wanting to go along (ux, uy). False for any other.
export function screenCarryStep(state, c, ux, uy, chasers, dt) {
  const k = c.carry;
  if (!k || !k.screen) return false;
  const a = c.attrs;
  const v = speedOf(c);
  const since = state.t - k.t0;
  let near = Infinity;
  let press = 0;
  const late = heldFor(state);
  const span = K.gatherFor * (1 - 0.5 * late);
  const fx = v > 1 ? c.vx / v : 0;
  const fy = v > 1 ? c.vy / v : 1;
  for (const d of chasers) {
    if (d.down > 0) continue;
    const dx = d.x - c.x;
    const dy = d.y - c.y;
    const g = hypot(dx, dy) || 1e-6;
    const held = d.blockedUntil > state.t ? d.blockedUntil - state.t : 0;
    if (!held && g < near) near = g;
    if (g > 10 || held > 0.6) continue;
    const front = (dx * fx + dy * fy) / g;
    if (front < 0) continue;
    const rvx = d.vx - c.vx;
    const rvy = d.vy - c.vy;
    const closing = -(dx * rvx + dy * rvy) / g;
    const when = Math.max(held, Math.max(0, g - 1.2) / Math.max(closing, front > 0.4 ? Math.max(v, 3) * front + 1 : 0, 1.5));
    if (when >= span) continue;
    // A man in his path, or about to cross it.
    const rv2 = rvx * rvx + rvy * rvy;
    const tc = rv2 > 0.5 ? clamp(-(dx * rvx + dy * rvy) / rv2, 0, 1.2) : 0;
    const miss = Math.min(Math.abs(dx * fy - dy * fx) - 0.25 * front * g, hypot(dx + rvx * tc, dy + rvy * tc));
    const w = clamp((1 - when / span) * 1.7, 0, 1) * clamp((3 - miss) / 1.5, 0, 1) * clamp(front / 0.4, 0, 1);
    if (w > press) press = w;
  }
  const own = !k.out && spaced(state);
  if (own) {
    const w = carryWay(state, c, ux, uy, chasers, dt, readOf(state));
    ux = w.x;
    uy = w.y;
    press *= lerp(1, G.dodge[state.screen.kind], w.open);
  }
  k.gathered += clamp(press - k.gathered, -2.5 * dt, 6 * dt);
  const cruise = a.speed * (K.carry[state.screen.kind] + K.carryOpen * clamp((near - 4) / 5, 0, 1));
  let want = cruise;
  let dec = 0.7;
  if (k.gathered > 0.01 && want > k.meets) {
    want = lerp(want, k.meets + late, k.gathered * clamp(0.5 + since, 0, 1));
    dec = K.gatherDec;
    if (own) want = Math.max(want, Math.min(cruise, G.drive));
  }
  const l = hypot(ux, uy) || 1;
  const hx = ux / l;
  const hy = uy / l;
  if (since < K.turnFor) {
    // Out of the catch his feet bring him round without stopping.
    const push = v < K.turnLeast ? 5 : K.turnPush;
    let sp = v < want ? Math.min(want, v + push * dt) : Math.max(want, v - a.decel * Math.max(0.6, dec * k.gathered) * dt);
    let nx = hx;
    let ny = hy;
    if (v > 0.6) {
      nx = c.vx / v;
      ny = c.vy / v;
      const c0 = nx * hx + ny * hy;
      const cross = nx * hy - ny * hx;
      const w = Math.min(K.turnRate, K.turnLat / Math.max(v, 2)) * dt;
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
  if (own && v < G.drive * 0.8) {
    // Knocked off his stride he gets going again with his feet.
    ease(c, hx * want, hy * want, K.feet, dt);
    return true;
  }
  go(c, hx, hy, want, dt, K.carryTurn, dec, a.usage ? a.usage.drive : 1);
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
  return p * K.odds[kind] * (spaced(state) ? G.odds[kind] + (state.screen.space.deep ? G.deepBack.odds : 0) : 1) * (b.screenBlock.last ? K.again : 1) * (d && d.shedBy ? K.beaten : 1) * lerp(1, K.held.odds, heldFor(state));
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
    sb.side0 = sb.side = atan2(b.y - d.y, b.x - d.x);
    sb.lean = null;
    if (sb.sealWay) sb.sealWay = 0;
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
  // Between the two, worked round from the side he took him on. A carrier
  // running by doesn't spin the pair round.
  let to = clamp(angleDiff(sb.side0, atan2(focus.y - d.y, focus.x - d.x)), -K.swingMost, K.swingMost);
  // With the carrier close he stays on the side he has.
  if (sb.sealWay && spaced(state) && state.phase === "yac" && hypot(focus.x - d.x, focus.y - d.y) < 3.5) to = angleDiff(sb.side0, sb.side);
  const now = angleDiff(sb.side0, sb.side);
  sb.side = sb.side0 + now + clamp(to - now, -K.swing * dt, K.swing * dt);
  let px = (d.x + cos(sb.side) * gap - b.x) * 4;
  let py = (d.y + sin(sb.side) * gap - b.y) * 4;
  const pl = hypot(px, py);
  const most = K.pull + Math.max(0, hypot(d.x - b.x, d.y - b.y) - 1.5) * 2;
  if (pl > most) {
    px *= most / pl;
    py *= most / pl;
  }
  let wx = d.vx + px;
  let wy = d.vy + py;
  const w = hypot(wx, wy);
  if (w > 5) {
    wx *= 5 / w;
    wy *= 5 / w;
  }
  // Bodies meeting: neither runs on through the other.
  const m = hypot(b.x - d.x, b.y - d.y) || 1;
  const ox = (b.x - d.x) / m;
  const oy = (b.y - d.y) / m;
  const shut = -((b.vx - d.vx) * ox + (b.vy - d.vy) * oy);
  const room = Math.max(-1, (m - gap * 0.9) * 5);
  if (shut > room) {
    const take = Math.min(shut - room, K.absorb * dt);
    d.vx -= ox * take;
    d.vy -= oy * take;
  }
  ease(b, wx, wy, b.pos === "OL" && spaced(state) ? G.settle : shut > room ? K.pair * 1.6 : K.pair * 1.25, dt);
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
    // He fights toward where the ball was going when the two met. Once it
    // has gone by he is left working on that line.
    const sb = b.screenBlock;
    const l = hypot(carrier.x - d.x, carrier.y - d.y) || 1;
    if (!sb.lean) {
      const ax = carrier.x + carrier.vx * 0.3 - d.x;
      const ay = carrier.y + Math.max(carrier.vy, 2) * 0.3 - d.y;
      const al = hypot(ax, ay) || 1;
      sb.lean = { x: ax / al, y: ay / al };
    }
    const along = ((carrier.x - d.x) * sb.lean.x + (carrier.y - d.y) * sb.lean.y) / l;
    const v = K.hold * lerp(K.holdLeft, 1, clamp((along - 0.3) / 0.6, 0, 1)) * clamp((l - 0.8) / 1.5, 0.3, 1);
    wx = sb.lean.x * v;
    wy = sb.lean.y * v;
    if (spaced(state)) {
      sealAim(state, b, d, carrier, wx, wy, SEAL, readOf(state));
      wx = SEAL.x;
      wy = SEAL.y;
    }
  } else {
    const l = hypot(d.x - b.x, d.y - b.y) || 1;
    wx = ((d.x - b.x) / l) * K.give;
    wy = Math.max(0, (d.y - b.y) / l) * K.give;
    if (isLate(state) && d.y < state.los + 5) wy = K.drive;
    else if (spaced(state)) {
      SEAL.x = wx;
      SEAL.y = wy;
      pairRoom(state, b, d, null, SEAL);
      wx = SEAL.x;
      wy = SEAL.y;
    }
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
  // Turned back on himself, he plants before he goes the other way.
  if (c < 0.1 && v > 1.1) return ease(b, 0, 0, Math.min(10, b.attrs.decel * 1.6), dt);
  if (d < 3 || (c < 0.3 && v < 5)) return feetTo(b, tx, ty, top, vEnd, dt, K.feet * 1.2);
  go(b, dx, dy, top, dt);
}

// Yards of head start `b` gives `d` after the catch when he is already after him.
export const stickTo = (b, d) => (b.screenBlock.after === d.id ? K.stick : 0);

const SQUARE = { free: true };

// Before the screen's step: a blocker whose man has got away turns to where
// he goes, and each lineman's pace going into the step is kept for `letBy`.
export function unsquare(state) {
  const sc = state.screen;
  if (sc.releasedAt != null && sc.space && sc.space.rush && !sc.space.rush.set) joinRush(state, sc.space.rush);
  if (sc.releasedAt == null || state.t <= sc.releasedAt + K.room.span) {
    for (const id of sc.ol) {
      const b = state.byId[id];
      b.screenBlock.wasX = b.vx;
      b.screenBlock.wasY = b.vy;
    }
  }
  for (const b of state.blockers) {
    if (!b.squared) continue;
    const r = b.block && b.block.rusherId ? state.byId[b.block.rusherId] : null;
    if (r && r.rush && (r.rush.phase === "engaged" || (r.rush.phase === "approach" && state.phase === "live"))) continue;
    b.squared = false;
    b.faceTarget = null;
  }
}

// How far across a back coming up from behind the quarterback aims, so
// that he goes past the quarterback's hip. `tx` when the way is clear.
function pastQb(state, b, tx, ty, keep) {
  const qb = state.qb;
  if (b.pos === "OL" || ty < qb.y - 1 || (!keep && b.y > qb.y + 0.6)) return tx;
  const from = b.home.x - state.ballX;
  if (Math.abs(from) > K.byQb || b.home.y > state.los - 4) return tx;
  const way = b.passWay || (Math.abs(from) > 0.4 ? Math.sign(from) : state.screen.side);
  const at = qb.x + way * (b.passWay ? G.split : K.byQb);
  if (way * (tx - at) >= 0) return tx;
  if (b.y > qb.y + 0.6) return at;
  // Through that spot as he draws level.
  const k = clamp((ty - b.y) / Math.max(1, qb.y - b.y + 0.5), 1, 2.5);
  return way * (b.x - at) < 0 ? b.x + (at - b.x) * k : at;
}

// One step of a blocker in pass protection on a called screen. He keeps
// his chest to his man on the way to his set (`setOf` gives the spot), and
// once locked on him works square between him and the quarterback a step
// at a time. False when he has no man, and on other plays.
export function squareUp(state, b, r, dt, setOf) {
  const sc = state.screen;
  if (!sc || !sc.kind) return false;
  const qb = state.qb;
  if (!r && state.phase === "live" && b.pos !== "OL" && !(b.down > 0) && !state.qbRunner && !state.scramble && spaced(state)) {
    pickUp(state, b);
    if (b.block.rusherId) r = state.byId[b.block.rusherId];
  }
  const ph = r ? r.rush.phase : null;
  if (ph === "approach" && b.pos === "OL" && b.screenBlock && sc.space && sc.space.rush && r.rush.blockerId === b.id && sc.releaseAt - state.t < G.rush.open && state.phase === "live" && !(b.down > 0) && !state.qbRunner && !state.scramble) return offLane(state, b, r, dt, setOf);
  if (b.pos !== "OL" && spaced(state) && !(b.down > 0) && ph !== "engaged" && !state.qbRunner && !state.scramble && standOff(state, b, r, dt, setOf)) return true;
  if (ph === "approach" && state.phase === "live" && !(b.down > 0)) {
    const sp = setOf(state, b);
    const t = clamp((sp.y - r.y) / ((qb.y - r.y) || -1), 0, 1);
    const mx = r.x + (qb.x - r.x) * t;
    b.squared = true;
    b.faceTarget = { x: r.x, y: Math.max(r.y, b.y + 1) };
    steer(b, pastQb(state, b, sp.back ? clamp(mx, qb.x - 4.5, qb.x + 4.5) : clamp(mx, sp.x - 2.5, sp.x + 2.5), sp.y, false), sp.y, dt, SQUARE);
    return true;
  }
  if (ph !== "engaged") {
    if (b.squared) {
      b.squared = false;
      b.faceTarget = null;
    }
    if (b.pos !== "OL" && state.phase === "live" && !(b.down > 0)) {
      const sp = setOf(state, b);
      const x = pastQb(state, b, sp.x, sp.y, true);
      if (x !== sp.x && !(b.block.help && state.rushers.some((m) => m.rush.phase !== "engaged" && hypot(m.x - b.x, m.y - b.y) < 4))) {
        steer(b, x, sp.y, dt, SQUARE);
        return true;
      }
    }
    return false;
  }
  b.squared = true;
  b.faceTarget = { x: r.x, y: r.y };
  const l = hypot(qb.x - r.x, qb.y - r.y) || 1;
  let px = (r.x + ((qb.x - r.x) / l) * 0.95 - b.x) * 5;
  let py = (r.y + ((qb.y - r.y) / l) * 0.95 - b.y) * 5;
  const pl = hypot(px, py);
  if (pl > K.square.pull) {
    px *= K.square.pull / pl;
    py *= K.square.pull / pl;
  }
  let wx = r.vx + px;
  let wy = r.vy + py;
  const w = hypot(wx, wy);
  if (w > K.square.top) {
    wx *= K.square.top / w;
    wy *= K.square.top / w;
  }
  ease(b, wx, wy, K.square.rate, dt);
  return true;
}

const SEAL = { x: 0, y: 0 };

// With solid bodies: a back left in protection whose man a screen blocker
// has taken, or who follows the throw, keeps off the other blockers.
function standOff(state, b, r, dt, setOf) {
  const qb = state.qb;
  if (state.phase === "air") {
    const tgt = state.ball.target;
    if (!tgt) return false;
    const to = roundAim(state, b, tgt.x, Math.max(b.y, Math.min(tgt.y, b.y + 6)), null);
    steer(b, to.x, to.y, dt, JOG);
    return true;
  }
  if (state.phase !== "live") return false;
  const sp = setOf(state, b);
  if (r && r.heldBy) {
    b.squared = false;
    b.faceTarget = null;
    const x = b.passWay ? qb.x + b.passWay * G.split : sp.x;
    const to = roundAim(state, b, x, Math.min(sp.y, qb.y + 2.5), null);
    steer(b, to.x, to.y, dt, SQUARE);
    return true;
  }
  if (!b.passWay) return false;
  if (r && r.rush.phase === "approach") {
    const t = clamp((sp.y - r.y) / ((qb.y - r.y) || -1), 0, 1);
    const mx = clamp(r.x + (qb.x - r.x) * t, qb.x - 4.5, qb.x + 4.5);
    b.squared = true;
    b.faceTarget = { x: r.x, y: Math.max(r.y, b.y + 1) };
    const to = roundAim(state, b, pastQb(state, b, mx, sp.y, true), sp.y, null);
    steer(b, to.x, to.y, dt, SQUARE);
    return true;
  }
  if (b.block.help && state.rushers.some((m) => m.rush.phase !== "engaged" && hypot(m.x - b.x, m.y - b.y) < 4)) return false;
  const to = roundAim(state, b, qb.x + b.passWay * G.split, sp.y, null);
  steer(b, to.x, to.y, dt, SQUARE);
  return true;
}
const JOG = { speedFrac: 0.45, arrive: true };

// With solid bodies: after the catch a back left in protection goes for a
// man nobody else has, or follows in a lane of his own. Returns that man,
// null when he has none, or undefined to leave him to engine.js.
export function trailFor(state, b, c, dt) {
  if (!c.carry || !c.carry.screen || !spaced(state) || b.pos === "OL") return undefined;
  b.escortT = state.t; // (after-catch.js leaves him to this)
  let near = null;
  let nd = 9;
  const sc = state.screen;
  for (const d of state.defense) {
    if ((d.rush && d.rush.phase === "engaged") || d.heldBy || d.down > 0 || d.y < b.y - 0.5 || hypot(d.x - c.x, d.y - c.y) >= 10) continue;
    const g = hypot(d.x - b.x, d.y - b.y) - (b.escortFor === d.id ? 2 : 0);
    if (g >= nd) continue;
    const has = (id) => {
      const sb = state.byId[id].screenBlock;
      return sb && !sb.engaged && sb.after === d.id;
    };
    if (sc.ol.some(has) || sc.stalk.some(has)) continue;
    nd = g;
    near = d;
  }
  b.escortFor = near ? near.id : null;
  if (near) {
    const to = roundAim(state, b, near.x + (c.x - near.x) * 0.25, near.y + (c.y - near.y) * 0.25, near);
    steer(b, to.x, to.y, dt, TRAIL);
    return near;
  }
  const rel = b.x - c.x;
  const way = Math.abs(rel) > 0.5 ? Math.sign(rel) : -sc.side;
  let x = lerp(b.x, c.x + way * 3.4, 0.5);
  // Up his own side of the quarterback first.
  const qb = state.qb;
  if (b.y < qb.y + 2 && Math.abs(b.x - qb.x) < 4) {
    const s = Math.sign(b.x - qb.x) || way;
    x = qb.x + s * Math.max(G.split + 0.6, (x - qb.x) * s);
  }
  const to = roundAim(state, b, clamp(x, 1.5, FIELD_WIDTH - 1.5), Math.max(b.y + 3, c.y), null);
  steer(b, to.x, to.y, dt, FOLLOW);
  return null;
}
const TRAIL = { arrive: false, speedFrac: 0.95 };
const FOLLOW = { arrive: false, speedFrac: 0.5 };

// Just beaten, he pulls up and lets the man go. True while he does.
function letGo(state, b, dt) {
  const sb = b.screenBlock;
  const id = sb.missedAt > state.t - G.gather ? sb.missed : sb.offAt > state.t - G.gather ? sb.last : null;
  if (!id || b.pos === "OL") return false;
  const d = state.byId[id];
  const g = hypot(d.x - b.x, d.y - b.y) || 1;
  if (g > 2.2) return false;
  const v = speedOf(b);
  const k = v > 0.1 ? Math.min(v, G.gatherPace) / v : 0;
  ease(b, b.vx * k + ((b.x - d.x) / g) * 0.8, b.vy * k + ((b.y - d.y) / g) * 0.8, K.feet, dt);
  b.faceTarget = null;
  return true;
}

// With solid bodies: who takes whom (screen-space.js). False leaves it to
// engine.js.
export function shareMen(state, free, threats, taken, plan, carrier) {
  // (Once he has turned upfield the blockers go on as the foul expects.)
  if (!spaced(state) || (!carrier && isLate(state))) return false;
  planBlocks(state, free, threats, taken, plan, carrier);
  return true;
}

// `b` went for `d` and didn't get him.
export function missedMan(state, b, d) {
  b.screenBlock.missed = d.id;
  state.screen.space.at = -1;
}

// A free blocker closes on `d`.
export function closeOn(state, b, d, focus, carrier, dt) {
  const ol = b.pos === "OL";
  const vary = b.screenBlock.vary || 1;
  b.screenBlock.after = d.id;
  const top = (ol ? (carrier ? K.convoyChase : K.convoy) : carrier ? K.chase : K.stalk) * vary;
  const g = hypot(d.x - b.x, d.y - b.y) || 1;
  if (spaced(state) && (carrier || !isLate(state))) {
    if (letGo(state, b, dt)) return;
    const to = closeAim(state, b, d, carrier, top);
    const way = roundAim(state, b, to.x, to.y, d);
    if (to.wall) {
      b.faceTarget = null;
      return runTo(b, way.x, way.y, to.top, to.vEnd, dt);
    }
    let want = to.top;
    if (!ol && g < K.approachAt && (!carrier || speedOf(d) < 4)) want = Math.min(want, lerp(K.approach, top, clamp((g - 1.5) / (K.approachAt - 1.5), 0, 1)));
    b.faceTarget = !ol && g < 2.5 && speedOf(b) < 4.5 ? { x: d.x, y: d.y } : null;
    return runTo(b, way.x, way.y, want, Math.min(want, 3), dt);
  }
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
  b.screenBlock.after = null;
  const sc = state.screen;
  const n = b.screenBlock.n || 0;
  const c = state.carrier ? state.byId[state.carrier] : null;
  if (spaced(state) && ((c && state.phase === "yac") || !isLate(state))) {
    const on = c && c.side === "O" && state.phase === "yac" ? c : null;
    if (letGo(state, b, dt)) return;
    const to = spareAim(state, b, on, top);
    const way = roundAim(state, b, to.x, to.y, null);
    if (!to.follow) return runTo(b, way.x, way.y, to.top, way.bent ? Math.max(to.vEnd, Math.min(to.top, 2)) : to.vEnd, dt);
    if (way.bent) return runTo(b, way.x, way.y, top, top * 0.7, dt);
    if (hypot(to.x - b.x, to.y - b.y) > 4) return runTo(b, to.x, to.y + Math.max(0, c.vy) * 0.4, top, top, dt);
    let wx = c.vx + (to.x - b.x) * 1.5;
    let wy = c.vy + (to.y - b.y) * 1.5;
    const w = hypot(wx, wy);
    if (w > top) {
      wx *= top / w;
      wy *= top / w;
    }
    const v = speedOf(b);
    const push = w > v ? Math.max(2, accelAt(b.attrs, v)) : K.feet;
    return ease(b, wx, wy, v > 1.5 && (wx * b.vx + wy * b.vy) / ((w * v) || 1) < 0.3 ? K.feet : push, dt);
  }
  if (c && c.side === "O" && state.phase === "yac") {
    // Each escort keeps a lane of his own ahead of the ball and runs with it.
    const lane = ((n % 3) - 1) * 1.6;
    const ex = clamp(lerp(c.x, tx, 0.7) + lane, 1, FIELD_WIDTH - 1);
    const ey = Math.max(ty, c.y + 1.2 + (n % 2) * 0.8, b.y);
    const g = hypot(ex - b.x, ey - b.y);
    if (g > 4) return runTo(b, ex + c.vx * 0.4, ey + Math.max(0, c.vy) * 0.4, top, top, dt);
    let wx = c.vx + (ex - b.x) * 1.5;
    let wy = c.vy + (ey - b.y) * 1.5;
    const w = hypot(wx, wy);
    if (w > top) {
      wx *= top / w;
      wy *= top / w;
    }
    const v = speedOf(b);
    const push = w > v ? Math.max(2, accelAt(b.attrs, v)) : K.feet;
    return ease(b, wx, wy, v > 1.5 && (wx * b.vx + wy * b.vy) / ((w * v) || 1) < 0.3 ? K.feet : push, dt);
  }
  const off = (n % 3) * 1.2 * -sc.side;
  if (!through && isLate(state)) return runTo(b, tx + off, Math.max(ty, state.los + 4), top, 0, dt);
  if (through) runTo(b, tx, ty, top, top, dt);
  else feetTo(b, tx + off, ty, top, 0, dt);
}

// A lineman just out of his set and a rusher let through each take a
// shoulder, so the two pass beside each other. After the linemen's steps.
export function letBy(state, free, dt) {
  const G = K.room;
  const sc = state.screen;
  if (sc.releasedAt == null || state.t > sc.releasedAt + G.span || state.qbRunner || state.scramble) return;
  if (spaced(state)) {
    // easeLine in screen-space.js takes the two past each other.
    for (const b of free) if (b.pos === "OL" && !b.screenBlock.engaged && speedOf(b) < 3) b.faceTarget = { x: b.x + sc.side * 1.5, y: b.y + 1.5 };
    return;
  }
  for (const b of free) {
    const sb = b.screenBlock;
    if (b.pos !== "OL" || sb.engaged || b.down > 0 || sb.wasX == null) continue;
    let gave = false;
    for (const r of state.defense) {
      if (!r.rush || r.rush.phase !== "free" || r.down > 0 || r.blockedUntil > state.t) continue;
      const ox = b.x - r.x;
      const oy = b.y - r.y;
      if (ox > 3.5 || ox < -3.5 || oy > 3.5 || oy < -3.5) continue;
      const v = speedOf(r);
      const to = (r.rush.readsScreen && state.t > sc.releasedAt + 0.3) || state.phase === "air" ? state.byId[sc.targetId] : state.qb;
      let ux = v > 2.5 ? r.vx : to.x - r.x;
      let uy = v > 2.5 ? r.vy : to.y - r.y;
      const l = hypot(ux, uy) || 1;
      ux /= l;
      uy /= l;
      const a0 = ox * ux + oy * uy;
      if (a0 < -0.3) continue;
      const tc = Math.max(0, a0) / Math.max(1.5, Math.max(v, 3) - (b.vx * ux + b.vy * uy));
      if (tc > G.ahead) continue;
      const nx = -uy;
      const ny = ux;
      const off = ox * nx + oy * ny;
      const across = (b.vx - r.vx) * nx + (b.vy - r.vy) * ny;
      let way;
      if (sb.by === r.id && sb.byAt > state.t - 0.4) way = sb.byWay;
      else {
        const soon = off + across * Math.min(tc, 0.4);
        if (Math.abs(off) > 2.5 || (Math.abs(soon) > G.wide && (Math.abs(off) > G.wide || soon * off > 0))) continue;
        way = Math.abs(off) < 0.2 ? (nx * sc.side >= 0 ? 1 : -1) : off > 0 ? 1 : -1;
      }
      sb.by = r.id;
      sb.byWay = way;
      sb.byAt = state.t;
      const need = clamp((G.wide - way * off) / Math.max(tc, 0.25), 0, G.most) - way * across;
      if (need <= 0) continue;
      const mine = Math.min(G.rate * dt, need * G.share);
      const his = Math.min(G.rate * dt, need - mine);
      b.vx += nx * way * mine;
      b.vy += ny * way * mine;
      r.vx -= nx * way * his;
      r.vy -= ny * way * his;
      gave = true;
    }
    if (gave) {
      let ex = b.vx - sb.wasX;
      let ey = b.vy - sb.wasY;
      const e = hypot(ex, ey);
      const lim = (G.rate + 2) * dt;
      if (e > lim) {
        ex *= lim / e;
        ey *= lim / e;
      }
      b.vx = sb.wasX + ex;
      b.vy = sb.wasY + ey;
    }
    // Out of his set he keeps his chest toward where the screen is going.
    if (speedOf(b) < 3) b.faceTarget = { x: b.x + sc.side * 1.5, y: b.y + 1.5 };
  }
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
  if (sc.space) sb.after = null;
  const roomy = spaced(state);
  if (roomy && letGo(state, b, dt)) return true;
  if (!carrier) {
    let o = null;
    let od = K.backReach;
    for (const m of state.defense) {
      if (m.rush || m.blockedUntil > state.t || m.down > 0) continue;
      const g = hypot(m.x - b.x, m.y - b.y);
      if (g < od && (m.x - state.ballX) * sc.side < 0) {
        if (roomy && ((sb.missed === m.id && sb.missedAt > state.t - G.rest) || sc.stalk.some((id) => id !== b.id && state.byId[id].screenBlock.after === m.id))) continue;
        od = g;
        o = m;
      }
    }
    if (roomy) {
      const to = roundAim(state, b, o ? o.x + sc.side * 0.5 : sb.back.x + sc.side, o ? o.y - 0.6 : Math.max(state.los + 3, sb.back.y), o);
      feetTo(b, to.x, to.y, K.stalkPace, to.bent ? 2 : 0, dt);
    } else if (o) {
      feetTo(b, o.x + sc.side * 0.5, o.y - 0.6, K.stalkPace, 0, dt);
    } else feetTo(b, sb.back.x + sc.side, Math.max(state.los + 3, sb.back.y), K.stalkPace, 0, dt);
    return true;
  }
  const tx = lerp(b.x, carrier.x, 0.5);
  const ty = Math.max(b.y, carrier.y + 3);
  if (roomy) {
    // Each in a lane of his own, the one further out deeper.
    const k = (sb.rank || 0) % 2;
    const pace = K.backPace * (sb.vary || 1) * (k ? 0.85 : 1);
    const to = roundAim(state, b, tx + sc.side * 3, ty + (k ? 3 : -0.5), null);
    runTo(b, to.x, to.y, pace, pace, dt);
    return true;
  }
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
  if (c < -0.2 && v > 1.1) return ease(d, 0, 0, d.attrs.decel * K.breakPlant, dt);
  if (v < 3.2 && (c < 0.5 || g < 4)) return feetTo(d, tx, ty, want, want, dt, d.attrs.lat || K.feet);
  go(d, dx, dy, want, dt, 1, 1, 1);
}

const pursuit = (state, d, g) => d.attrs.speed * Math.min(0.97, K.pursue[state.screen.kind] + (spaced(state) ? G.pursue[state.screen.kind] + (state.screen.space.deep ? G.deepBack.pursue : 0) : 0) + K.held.pursue * heldFor(state) + K.hot * (state.screen.hot || 0) + K.pursueFar * clamp((g - 6) / 10, 0, 1));

// A defender chasing the screen man after the catch. False for any other run.
export function screenChase(state, d, c, dt) {
  if (!c.carry || !c.carry.screen) return false;
  const dx = c.x - d.x;
  const dy = c.y - d.y;
  const g = hypot(dx, dy) || 1e-6;
  let want = pursuit(state, d, g);
  if (spaced(state) && (d.pos === "DL" || d.pos === "EDGE")) want -= d.attrs.speed * G.front[state.screen.kind];
  if (c.carry.held) want = Math.min(d.attrs.speed * 0.97, want + d.attrs.speed * c.carry.held);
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
  let px = 0;
  let py = 0;
  if (spaced(state)) {
    const aim = chaseAim(state, d, c, tx, ty, g, dt);
    tx = aim.x;
    ty = aim.y;
    px = aim.px;
    py = aim.py;
    if (aim.slip) {
      d.control = false;
      d.faceTarget = null;
      feetTo(d, tx, ty, G.slip, G.slip, dt, K.feet);
      return true;
    }
  }
  const late = heldFor(state);
  const kind = state.screen.kind;
  const a = d.attrs;
  const ux = dx / g;
  const uy = dy / g;
  const v = speedOf(c);
  const front = v > 1 ? -(ux * c.vx + uy * c.vy) / v : -uy;
  const gap = Math.max(0, g - 1.2);
  const closing = into + d.vx * ux + d.vy * uy;
  const when = gap / Math.max(closing, into + 1.5, 2.5);
  const at = lerp(K.breakAt[kind], K.held.breakAt, late);
  const vary = lerp(1 + K.hot * 2 * (state.screen.hot || 0) + (d.chase ? (d.chase.close - 1) * 0.8 : 0), 1, late);
  const meet = lerp(K.breakPace[kind], K.held.breakPace, late) * vary;
  const was = !!d.control;
  d.control = into > -1.5 && !(into < -1 && g > 3) && (g < 2.6 || (g < 10 && when < at + (was ? 0.25 : 0)));
  if (d.control) {
    if (front > 0.2 && d.gathering == null && when < 0.4 && state.breakdowns && state.breakdowns.length < 30) {
      d.gathering = state.breakdowns.length;
      state.breakdowns.push({ id: d.id, t0: state.t, t1: state.t + 0.3 });
    }
    if (d.gathering != null) state.breakdowns[d.gathering].t1 = Math.max(state.breakdowns[d.gathering].t1, state.t);
    // Under control he takes up the carrier's motion across him and closes
    // the gap at a pace he can make the tackle at.
    const rate = meet + K.breakSide * clamp(1 - front, 0, 1) + K.breakFar * vary * gap;
    const nx = -uy;
    const ny = ux;
    const cap = Math.max(want, Math.min(a.speed * 0.95, v + 2.5));
    const wn = clamp(rate - into, -K.breakGive, cap);
    const left = Math.sqrt(Math.max(0, cap * cap - wn * wn));
    const wt = clamp(c.vx * nx + c.vy * ny + ny * 0.8 * clamp(gap / 2, 0, 1), -left, left);
    const wx = ux * wn + nx * wt + px;
    const wy = uy * wn + ny * wt + py;
    const ws = hypot(wx, wy);
    const dv = speedOf(d);
    d.faceTarget = front > 0 && ws < 4.5 ? { x: c.x, y: c.y } : null;
    let acc = a.decel * K.breakPlant;
    if (ws > dv && (dv < 1 || (wx * d.vx + wy * d.vy) / (ws * dv) > 0.7)) acc = Math.min(acc, Math.max(1.5, accelAt(a, dv)));
    ease(d, wx, wy, acc, dt);
    return true;
  }
  if (d.gathering != null && g > 4) d.gathering = null;
  if (front > 0.3) {
    // In his way further off: he arrives under control.
    const room = gap * clamp(1 - into / Math.max(closing, into + 2, 3), 0.4, 1);
    const arrive = Math.max(2, meet - into * 0.4);
    want = Math.min(want, Math.sqrt(arrive * arrive + 2 * a.decel * 0.9 * room));
  }
  if (into < -2) want = Math.max(want, Math.min(a.speed * 0.95, -into + 1.5));
  d.faceTarget = null;
  comeFor(d, tx, ty, want, dt);
  return true;
}
