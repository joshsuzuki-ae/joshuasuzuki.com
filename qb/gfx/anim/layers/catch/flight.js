// The pass in the air as it is drawn, shared by everyone going for it.
// While it flies this reads only the shape of the throw and the players
// on screen. How it ended is read once it has.
import { ballHeightAt, THROW_TYPES } from "../../../../js/sim/ball.js";
import * as arc from "../../../../js/sim/ball.js";
import * as rpo from "../../../../js/sim/rpo-run.js";
import { DT } from "../../../../js/sim/engine.js";
import { GRAVITY, FIELD_WIDTH, END_LINE_OPP } from "../../../../js/sim/field.js";
import * as sim from "../../../../js/sim/players.js";
import { CONTACT, meetBall } from "../../../../js/sim/contact.js";
import * as cover from "../../../../js/sim/cover-move.js";
import * as screen from "../../../../js/sim/screen-play.js";
import { measured, blockAt } from "../../sim-read.js";
import { isFlip, releaseLag, catchBent, deadBall } from "../../../../js/gameday/motion.js";
import { keepsTime, flownAt, paceAt } from "../../../../js/gameday/solid-loose.js";
import { clamp, smooth } from "../../locomotion/math.js";
import { BENDS, rivalShare, paceX, paceY, looseOf, looseAt } from "./drawn.js";
import { arcLift } from "../../../football/lift.js";

const shared = new WeakMap();

function flightOf(F) {
  let f = shared.get(F);
  if (!f) {
    f = {
      of: null, key: NaN, on: false, air: false, was: false, ended: false, b: null, id: "", flip: false,
      T: 0, lag: 0, now: 0, left: 0, meetT: 0, step: DT, bx: 0, by: 0, fx: 0, fy: 0, tx: 0, ty: 0, ux: 0, uy: 1, len: 1,
      along: 0, across: 0, short: null, wide: 0, span: 1.6, foeE: 99,
      at: [0, 0, 0], meet: [0, 0, 0], vel: [0, 0, 0], last: [0, 0, 0], lastT: 0, seen: false,
      since: 0, endT: 0, taker: "", loose: false, touched: false, why: "", fall: [0, 0, 0], rest: [0, 0, 0], run: null, rival: 0, whole: false, scale: 1, lift: null,
      rec: null, foe: null, foeD: 99, recAt: { x: 0, y: 0, vx: 0, vy: 0, face: 0 }, recT: -1, settle: 0, shown: 0, skew: 0, other: "", stamp: null,
      z: 1.45, own: false, dice: 0, dice2: 0, grav: GRAVITY, told: "", toldZ: NaN, toe: false,
      wrap: { ball: null, result: { why: "" }, t: 0 },
    };
    shared.set(F, f);
  }
  return f;
}

// The flight as last stepped for F, or null.
export const flightSeen = (F) => shared.get(F) || null;

// Where the ball is drawn `t` seconds after the release.
export function flightAt(f, t, o = [0, 0, 0]) {
  const span = Math.max(1e-6, f.T - f.lag), k = f.timed ? flownAt(t, f.T, f.lag) / f.T : clamp((t - f.lag) / span, 0, 1);
  o[0] = f.fx + (f.tx - f.fx) * k + f.bx * k;
  o[1] = f.fy + (f.ty - f.fy) * k + f.by * k;
  o[2] = Math.max(0.12, f.lift ? ballHeightAt(f.b, k * f.T) + f.lift.at(k * f.T) : ballHeightAt(f.b, k * f.T));
  return o;
}
export function flightVel(f, t, o = [0, 0, 0]) {
  const span = f.timed ? f.T / paceAt(t, f.T, f.lag) : Math.max(1e-6, f.T - f.lag), k = f.timed ? flownAt(t, f.T, f.lag) / f.T : clamp((t - f.lag) / span, 0, 1);
  o[0] = (f.tx - f.fx + f.bx) / span; o[1] = (f.ty - f.fy + f.by) / span;
  o[2] = (((f.lift ? f.b.vz0 + f.lift.vel(k * f.T) : f.b.vz0) - (f.grav || GRAVITY) * k * f.T) * f.T) / span;
  return o;
}

export const itemOf = (F, id) => {
  const L = F.items;
  for (let i = 0; i < L.length; i++) if (L[i].p.id === id) return L[i];
  return null;
};

function begin(f, F, s, b) {
  f.of = s.offense; f.key = b.releaseT; f.on = true; f.b = b;
  f.id = s.throwInfo.targetId || b.targetId || "";
  f.flip = isFlip(s);
  f.T = b.T; f.fx = b.from.x; f.fy = b.from.y; f.tx = b.target.x; f.ty = b.target.y;
  f.len = Math.max(0.1, Math.hypot(f.tx - f.fx, f.ty - f.fy));
  f.ux = (f.tx - f.fx) / f.len; f.uy = (f.ty - f.fy) / f.len;
  // How far the throw strayed from where it was meant to go.
  const aim = b.aim || b.target, ex = f.tx - aim.x, ey = f.ty - aim.y;
  f.along = ex * f.ux + ey * f.uy; f.across = -ex * f.uy + ey * f.ux;
  f.lag = !f.flip && s.qb && itemOf(F, s.qb.id) ? releaseLag(b) : 0;
  f.timed = f.lag > 0 && BENDS && keepsTime(s);
  f.bx = f.by = 0; f.seen = false; f.air = false; f.ended = false;
  f.since = 0; f.taker = ""; f.loose = f.touched = false; f.why = "";
  f.foe = null; f.other = ""; f.foeD = f.foeE = 99; f.endT = f.T; f.recT = -1;
  // The simulation settles the catch on its first step at or past T.
  f.settle = clamp(Math.ceil((f.key + f.T) / DT - 1e-4) * DT - f.key, f.T, f.T + DT);
  f.skew = 0; f.run = null; f.rival = 0; f.whole = false;
  // Whether this throw has a height of its own.
  f.z = ballHeightAt(b, b.T);
  const kind = THROW_TYPES[b.type];
  f.own = measured(s) || (!!kind && Number.isFinite(b.catchZ) && Math.abs(b.catchZ - kind.catchZ) > 0.02);
  // The pull the arc falls under, should a throw carry one of its own.
  const pull = (2 * (ballHeightAt(b, 0) + b.vz0 * b.T - f.z)) / (b.T * b.T);
  f.grav = Math.abs(pull - GRAVITY) > 0.05 && pull > 1 ? pull : GRAVITY;
  // Two numbers fixed by the throw alone, the same live and on a tape.
  f.dice = hash(f.key * 7.13 + f.tx * 3.71 + f.ty * 1.37);
  f.dice2 = hash(f.ty * 5.31 + f.tx * 1.93 + f.key * 2.17);
  f.told = ""; f.toldZ = NaN; f.toe = false;
  f.short = shortOf(s, b, f.id); f.wide = wideOf(s, f.ty);
  f.span = 1.6 + f.wide;
}

// Where the man thrown to comes up short of a throw that beats him, or
// null. The simulation settles it on the first step of the flight and
// keeps it on the ball. (Read off the ball: meetSpot would settle it.)
function shortOf(s, b, id) {
  const S = b && b.short;
  if (!S || !S.beaten || !measured(s) || !Number.isFinite(S.x + S.y)) return null;
  return id && b.targetId && b.targetId !== id ? null : S;
}
// Yards further off that a defender still contests a deep ball, where
// he keeps wider of the spot.
function wideOf(s, y) {
  const K = arc.CATCH;
  if (typeof arc.wideShare !== "function" || !K || !measured(s) || !Number.isFinite(s.los)) return 0;
  const w = arc.wideShare(y - s.los) * (K.wide + (K.deepContest - K.contest));
  return w > 0 ? w : 0;
}
// How far off the ball the receiver counts as being to a defender who
// would be there first. On a throw that beats him that is how far he is
// from the spot he made for, or a share of the miss.
export function ownOff(f, x, y) {
  const S = f.short;
  if (!S) return Math.hypot(x - f.tx, y - f.ty);
  const K = arc.CATCH || {}, share = (K.firstOff ?? 0.6) + ((K.deepFirstOff ?? 0.45) - (K.firstOff ?? 0.6)) * clamp(f.wide / 0.32, 0, 1);
  return Math.max(Math.hypot(x - S.x, y - S.y), (S.miss || 0) * share);
}
// How near the nearest defender counts as being, as the simulation
// judges a contest, with what a closing man and a second one add.
function contestOff(f, s, best, bd, second) {
  if (!best || typeof arc.closingDistance !== "function") return bd;
  const air = f.ty - s.los, c = foretold.get(best.p), q = c && c.key === f.key && breaks(s, best.p) ? c.at : best.p;
  const e = arc.closingDistance(q, { x: f.tx, y: f.ty }, arc.CATCH_REACH_T * arc.arrivalShare(air), f.rec ? f.recAt : null);
  return e - (typeof arc.helpOf === "function" ? arc.helpOf(second, air) : 0);
}

const hash = (v) => { const x = Math.sin(v * 12.9898) * 43758.5453; return x - Math.floor(x); };

// What the simulation says of the catch it settled. Read only once the
// ball has come down: a tape carries it from the start.
function told(f, s) {
  const ci = s.catchInfo;
  if (!ci || typeof ci !== "object") return;
  if (typeof ci.style === "string") f.told = ci.style;
  if (Number.isFinite(ci.z) && ci.z > 0.2 && ci.z < 3.5) f.toldZ = ci.z;
  f.toe = !!ci.toeTap;
}

// Seconds a tape's clock runs ahead of the simulation's, read off where
// the tape has the ball.
function skewOf(f, s, b) {
  if (!s.tape || !Number.isFinite(b.x + b.y)) return 0;
  const dx = b.x - f.fx, dy = b.y - f.fy, k = (dx * f.ux + dy * f.uy) / f.len;
  if (k <= 0.02 || k >= 0.98 || Math.abs(-dx * f.uy + dy * f.ux) > 0.05) return f.skew;
  const off = Math.round((s.t - f.key - k * f.T) / DT) * DT;
  return Math.abs(off) < 0.1 ? off : 0;
}

// The last moment the ball will be drawn in flight.
function lastShown(f, now, dt) {
  const step = dt > 0.002 ? dt : f.step;
  const n = Math.max(0, Math.ceil((f.settle - now) / step - 0.01) - 1);
  f.shown = now + (n + 1) * step;
  return Math.min(f.T, now + n * step);
}

// A ball taken from the end of its arc partway through a frame has come
// on with whoever took it by the time the frame is drawn.
function carryOn(f, it, ago) {
  if (!it || ago <= 0) return;
  f.meet[0] += paceX(it) * ago; f.meet[1] += paceY(it) * ago;
}

// Once a frame.
export function stepFlight(F, dt, cut) {
  const f = flightOf(F);
  if (f.stamp === F.ctx && !cut) return f;
  f.stamp = F.ctx;
  const s = F.play, b = s.ball, ti = s.throwInfo;
  const thrown = !!ti && !!b && b.T > 0 && !!b.from && !!b.target && Number.isFinite(b.vz0) && Number.isFinite(b.releaseT)
    && !b.throwaway && !ti.throwaway && s.phase !== "presnap" && s.phase !== "live" && b.state !== "held";
  if (!thrown) { f.on = f.air = f.was = f.ended = false; f.of = null; f.rec = f.foe = null; return f; }
  const fresh = cut || !f.on || f.of !== s.offense || f.key !== b.releaseT;
  if (fresh) begin(f, F, s, b);
  f.b = b; f.scale = F.scale || 1;
  if (!f.short && b.short) f.short = shortOf(s, b, f.id);
  if (fresh || f.scale !== (f.lift ? f.lift.scale : 1)) f.lift = BENDS ? arcLift(b, f.scale, ballHeightAt) : null;
  if (dt > 0.002) f.step = dt;
  const lead = F.ctx.lead || 0;
  f.rec = f.id ? itemOf(F, f.id) : null;
  f.was = f.air;
  if (b.state === "air") {
    if (f.ended) begin(f, F, s, b);
    f.air = true;
    f.skew = skewOf(f, s, b);
    f.now = clamp(s.t - b.releaseT + lead, 0, f.T);
    f.left = f.T - f.now;
    const bent = !f.flip && !F.eye ? catchBent(s) : null;
    f.bx = bent ? bent.dx : 0; f.by = bent ? bent.dy : 0;
    flightAt(f, f.now, f.at);
    f.meetT = lastShown(f, s.t - b.releaseT - f.skew + lead, dt);
    if (BENDS) f.meetT = f.T;
    flightAt(f, f.meetT, f.meet);
    flightVel(f, f.meetT, f.vel);
    if (BENDS) carryOn(f, f.rec, clamp(f.shown - f.T, 0, f.step));
    f.last[0] = f.at[0]; f.last[1] = f.at[1]; f.last[2] = f.at[2]; f.lastT = f.now; f.seen = true;
    if (f.left < 1.4) scout(f, F);
    return f;
  }
  f.air = false;
  const after = s.phase === "dead" && !F.ctx.replay ? F.ctx.deadFor || 0 : 0;
  if (!f.ended) {
    f.ended = true;
    settle(f, F, s, b, lead, after);
  } else f.since += dt || (F.tape ? clamp(F.shift || 0, 0, 0.25) : 0);
  if (f.loose) fallen(f, F, s, lead);
  return f;
}

// Nearest defender in view to where the ball comes down.
function scout(f, F) {
  const L = F.items, left = f.left, x = f.meet[0], y = f.meet[1];
  let best = null, bd = 99, second = 99;
  // (A defender running with him is foreseen off where he will be.)
  if (f.rec && f.recT !== F.play.t) {
    arrival(f, F.play, f.rec.p, f.recAt); f.recT = F.play.t;
    if (left < 0.6) remember(F.play, f);
  }
  for (let i = 0; i < L.length; i++) {
    const it = L[i], p = it.p;
    if (p.side !== "D" || (p.rush && p.rush.phase !== "dropped")) continue;
    const d = left < 1 ? closesIn(f, F.play, it) : closes(it, x, y, left);
    if (d < bd) { second = bd; bd = d; best = it; } else if (d < second) second = d;
  }
  f.foe = best; f.foeD = bd;
  f.foeE = f.short ? contestOff(f, F.play, best, bd, second) : bd;
  if (BENDS) f.rival = rivalOf(f, F);
  // A teammate nearer the spot than the man it was meant for.
  f.other = "";
  const rd = f.rec ? Math.hypot(f.recAt.x - f.tx, f.recAt.y - f.ty) : 99;
  if (rd > 1 && left < 0.8) {
    let od = rd - 0.3;
    for (let i = 0; i < L.length; i++) {
      const it = L[i], p = it.p;
      if (p.side !== "O" || it === f.rec || p === F.play.qb || !p.route || p.status === "blocking" || p.route.stalk || p.screenBlock) continue;
      if (Math.abs(it.x - f.tx) > 8 || Math.abs(it.y - f.ty) > 8) continue;
      const d = Math.hypot(it.x + (p.vx || 0) * left * 0.75 - f.tx, it.y + (p.vy || 0) * left * 0.75 - f.ty);
      if (d < od && d < 1.6) { od = d; f.other = p.id; }
    }
  }
}

// Share of the bend into the receiver's hands a defender will take.
function rivalOf(f, F) {
  const L = F.items, left = f.left, k = f.scale, x = f.tx + f.bx, y = f.ty + f.by;
  const off = (it, w) => Math.hypot(it.x + paceX(it) * left * w - x, it.y + paceY(it) * left * w - y) / k;
  let his = 1.4;
  for (let i = 0; i < L.length; i++) {
    const it = L[i], p = it.p;
    if (p.side !== "D" || (p.rush && p.rush.phase !== "dropped")) continue;
    his = Math.min(his, off(it, 0.6));
  }
  return his < 1.4 ? rivalShare(f.rec ? off(f.rec, 1) : 3, his) : 0;
}

// How near a defender will come to where the ball comes down.
const probe = { x: 0, y: 0, vx: 0, vy: 0, face: 0 }, foretold = new WeakMap();
// Whether this defender's run at the ball can be foreseen outright.
export const breaks = (s, p) => !!p.legs && !!p.attrs && p.attrs.body === 2 && !!p.ai && p.ai.ballReact > 0 && measured(s);
export function closesIn(f, s, it) {
  const p = it.p, d = Math.hypot(f.tx - p.x, f.ty - p.y);
  if (breaks(s, p)) {
    // On the measured bodies every defender breaks on the ball once he
    // has read it, whichever way he was going. (A tape keeps only where
    // he looked last, so that says nothing here.)
    if (d > 3 + f.left * 10) return d - f.left * 10;
    let c = foretold.get(p);
    if (!c) foretold.set(p, (c = { t: NaN, key: NaN, x: 0, y: 0, d: 0, at: { x: 0, y: 0, vx: 0, vy: 0 } }));
    if (c.t !== s.t || c.key !== f.key || c.x !== p.x || c.y !== p.y) {
      arrival(f, s, p, probe, true);
      c.t = s.t; c.key = f.key; c.x = p.x; c.y = p.y; c.d = Math.hypot(f.tx - probe.x, f.ty - probe.y);
      c.at.x = probe.x; c.at.y = probe.y; c.at.vx = probe.vx; c.at.vy = probe.vy;
    }
    return c.d;
  }
  if (d > 1.5 + f.left * 11) return d - f.left * 11;
  if (p.faceTarget || ((p.vx || 0) * (f.tx - p.x) + (p.vy || 0) * (f.ty - p.y)) < 0.5 * d) return closes(it, f.tx, f.ty, f.left);
  arrival(f, s, p, probe, true);
  return Math.hypot(f.tx - probe.x, f.ty - probe.y);
}

// How near a defender will be to (x, y) in `left` seconds.
function closes(it, x, y, left) {
  const p = it.p, vx = p.vx || 0, vy = p.vy || 0, dx = x - it.x, dy = y - it.y, d = Math.hypot(dx, dy);
  if (d < 1e-4) return 0;
  const toward = (vx * dx + vy * dy) / d;
  const gain = toward > 0 ? Math.min(d, (toward + 2.5 * left) * left) : toward * left * 0.5;
  return Math.max(0, d - gain);
}

function settle(f, F, s, b, lead, after) {
  const tail = s.incompleteTail || null, res = s.result;
  const held = b.state === "carried" && F.holder && F.holder !== s.qb;
  f.taker = held ? F.holder.id : "";
  f.loose = b.state === "dead";
  let t;
  if (tail && f.loose) t = s.tape && Number.isFinite(tail.missTapeT) ? tail.missTapeT : tail.missT;
  else if (s.catchFrom && Number.isFinite(s.catchFrom.t)) t = s.catchFrom.t + f.skew;
  else if (Number.isFinite(s.yacStart)) t = s.yacStart + f.skew;
  else t = f.seen ? s.t : b.releaseT + f.T;
  f.endT = clamp(t - b.releaseT - f.skew, 0, f.T + DT);
  // (A replay may withhold the result; the catch it settled still says.)
  f.why = f.loose ? (tail ? tail.why : (res && res.why) || (s.catchInfo && s.catchInfo.why)) || "" : "";
  if (f.seen) {
    f.since = 0;
    f.meetT = f.lastT;
    f.meet[0] = f.last[0]; f.meet[1] = f.last[1]; f.meet[2] = f.last[2];
    if (BENDS && f.taker && f.T - f.lastT <= f.step + 0.02) {
      f.whole = true;
      flightAt(f, (f.meetT = f.T), f.meet);
      carryOn(f, itemOf(F, f.taker), clamp(f.step - (f.T - f.lastT), 0, f.step));
    }
  } else {
    f.since = Math.max(0, s.t + lead - t + after);
    f.meetT = Math.min(f.T, f.endT);
    flightAt(f, f.meetT, f.meet);
  }
  f.left = 0;
  flightVel(f, f.meetT, f.vel);
  told(f, s);
  if (f.taker && !f.seen && f.toldZ === f.toldZ) f.meet[2] = f.toldZ * (f.lift ? f.lift.scale : 1);
  if (f.loose) {
    f.wrap.ball = tail || b; f.wrap.t = tail ? tail.missT : s.t; f.wrap.result.why = f.why;
    f.wrap.solid = s.solid; f.wrap.ballTouch = s.ballTouch;
    f.touched = deadBall(f.wrap, 0).loose;
    // Where it will be a moment on, for those turning after it.
    f.run = f.seen ? looseOf(F) : null;
    if (f.run) { looseAt(f.run, 0.8, f.rest); f.rest[2] = Math.max(0.3, f.rest[2]); }
    else {
      const d = deadBall(f.wrap, 0.8);
      const ok = Number.isFinite(d.x + d.y);
      f.rest[0] = ok ? d.x : f.meet[0]; f.rest[1] = ok ? d.y : f.meet[1]; f.rest[2] = 0.3;
    }
  }
}

const from = [0, 0, 0];
function fallen(f, F, s, lead) {
  const tail = s.incompleteTail || null;
  let since;
  if (tail) {
    since = tail.active ? Math.max(0, tail.elapsed + lead) : F.ctx.replay ? Math.max(0, s.t + lead - tail.missTapeT) : tail.duration + (F.ctx.deadFor || 0);
    f.wrap.ball = tail; f.wrap.t = tail.missT; f.wrap.result.why = f.why;
  } else {
    since = F.ctx.replay ? 0 : F.ctx.deadFor || 0;
    f.wrap.ball = s.ball; f.wrap.t = s.t; f.wrap.result.why = f.why;
  }
  if (f.run) {
    looseAt(f.run, since, f.fall);
    const o = looseAt(f.run, 0, from), w = 1 - smooth(0, 0.5, since);
    for (let i = 0; i < 3; i++) f.fall[i] += (f.meet[i] - o[i]) * w;
    f.fall[2] = Math.max(0.12, f.fall[2]);
    return;
  }
  const d = deadBall(f.wrap, since);
  const keep = f.seen ? 1 - smooth(0, 0.4, since) : 0;
  if (!Number.isFinite(d.x + d.y + d.z)) { f.fall[0] = f.meet[0]; f.fall[1] = f.meet[1]; f.fall[2] = f.meet[2]; return; }
  f.fall[0] = d.x + f.bx * keep; f.fall[1] = d.y + f.by * keep; f.fall[2] = Math.max(0.12, d.z);
  if (f.lift) f.fall[2] += f.lift.at(Math.min(f.T, f.endT)) * (1 - smooth(0, 0.5, since));
}

// When the simulation will first let a defender at (x, y) moving at
// (vx, vy) play the ball on its way past, or 0. It looks at the ball as
// the step before left it, once he comes within 0.95 yd.
export function laneAt(f, x, y, vx, vy, reach, over = 0.5) {
  const t0 = Math.max(f.now, 0.1), t1 = Math.min(f.T - 0.12, f.now + over);
  if (t1 <= t0) return 0;
  const sp = f.len / f.T, rx = x - f.fx - f.ux * sp * (t0 - DT) - vx * (f.now - t0), ry = y - f.fy - f.uy * sp * (t0 - DT) - vy * (f.now - t0);
  const wx = vx - f.ux * sp, wy = vy - f.uy * sp, a = wx * wx + wy * wy, b = rx * wx + ry * wy, c = rx * rx + ry * ry - 0.95 * 0.95;
  let t = 0;
  if (c > 0) {
    const disc = b * b - a * c;
    if (disc < 0 || a < 1e-6) return 0;
    t = (-b - Math.sqrt(disc)) / a;
    if (t < 0) return 0;
  }
  for (t += t0; t <= t1; t += DT) {
    const e = t - f.now, k = (t - DT) / f.T;
    if (Math.hypot(f.fx + (f.tx - f.fx) * k - x - vx * e, f.fy + (f.ty - f.fy) * k - y - vy * e) > 0.96) return 0;
    // (`reach` is in true yards, so a lifted ball is read against the body.)
    const z = f.lift ? (ballHeightAt(f.b, t - DT) + f.lift.at(t - DT)) / f.lift.scale : ballHeightAt(f.b, t - DT);
    if (z >= 0.4 && z <= reach) return t;
  }
  return 0;
}

// Where the man thrown to will be when the ball gets there, run forward
// on a stand-in with the steering the simulation gives him.
const ghost = { x: 0, y: 0, vx: 0, vy: 0, facing: 0, side: "O", attrs: null, fatigue: 1, held: 1, down: 0, faceTarget: null };
const ARRIVE = { arrive: true, brakeScale: 0.75 }, THROUGH = { arrive: false }, CLOSE = { arrive: true };
export function arrival(f, s, p, out, def = false) {
  const el = s.t - f.key - f.skew, left = f.T - el;
  out.x = p.x; out.y = p.y; out.vx = p.vx || 0; out.vy = p.vy || 0; out.face = p.facing || 0;
  // Steps still to run before the one that settles the catch, which
  // reads where he stands before moving him.
  const n = Math.min(100, Math.round((f.settle - el) / DT) - 1);
  if (n <= 0) return out;
  const A = p.attrs;
  if (!A || !(A.speed > 0) || !(A.decel > 0) || !(A.accel > 0)) {
    out.x += out.vx * left * 0.8; out.y += out.vy * left * 0.8;
    return out;
  }
  if (measured(s)) return runOut(f, s, p, out, def, n, el);
  ghost.x = p.x; ghost.y = p.y; ghost.vx = out.vx; ghost.vy = out.vy; ghost.facing = out.face; ghost.side = p.side;
  ghost.attrs = A; ghost.fatigue = p.fatigue ?? 1; ghost.held = 1; ghost.down = p.down || 0;
  const bx = clamp(f.tx, 0.4, FIELD_WIDTH - 0.4), by = Math.min(f.ty, END_LINE_OPP - 0.4);
  for (let i = 0, e = el; i < n; ) {
    const k = n - i > 40 ? 2 : 1, h = k * DT;
    i += k; e += h;
    if (def) sim.steer(ghost, f.tx, f.ty, h, CLOSE);
    else if (e > 0.12) {
      const need = Math.hypot(bx - ghost.x, by - ghost.y) / Math.max(0.05, f.T - e);
      sim.steer(ghost, bx, by, h, need > A.speed * 1.05 ? THROUGH : ARRIVE);
    }
    sim.integrate(ghost, h);
  }
  out.x = ghost.x; out.y = ghost.y; out.vx = ghost.vx; out.vy = ghost.vy; out.face = ghost.facing;
  return out;
}

// The same on the measured bodies, run forward with the steering the
// simulation itself gives a man going for the ball. A receiver who has
// left his route (scramble drill) keeps his earlier legs.
const body = { x: 0, y: 0, vx: 0, vy: 0, facing: 0, side: "O", attrs: null, fatigue: 1, held: 1, down: 0, faceTarget: null, kin: null, legs: { t: -1, gait: "run", inside: 1, slack: 0 }, cover: { gaits: [] }, ai: null, rush: null };
// The receiver as a defender running with him sees him.
const mate = { x: 0, y: 0, vx: 0, vy: 0 };
const ahead = { t: 0, ball: { T: 1, releaseT: 0, targetId: null, from: { x: 0, y: 0 }, target: { x: 0, y: 0 }, throwaway: false }, qb: { x: 0, y: 0 }, los: 0, byId: { mate }, phase: "air", screen: null, throwInfo: null, throwQueue: null };
const DRIVE = { arrive: false };
// Whether `p` is the man a called screen on the measured bodies goes to.
// (Known by his route where the play does not name the kind.)
export function screenMan(s, p) {
  const sc = s && s.screen;
  if (!sc || !p || sc.targetId !== p.id || !measured(s)) return false;
  if (sc.kind) return true;
  const key = p.route ? p.route.key : p.routeKey;
  return !sc.option && !sc.rules && (key === "screen" || key === "bubble");
}
const ballSteer = cover.ballSteer;
const MEETS = typeof screen.meetScreen === "function", COMES = typeof screen.triggerOn === "function", READS = typeof cover.shortReact === "function";
// Whether the simulation brings him to the ball as a screen man.
function meetsScreen(s, p) {
  const r = p.route;
  if (!MEETS || !r || (r.run && !r.run.left) || (p.screenBlock && !s.tape) || p.status === "blocking") return false;
  if (r.legal) {
    const sc = s.screen, R = sc && sc.rules ? (sc.rules.id === p.id ? sc.rules : sc.men && sc.men[p.id]) : null;
    if (R) return !!R.body;
  }
  return typeof screen.runsScreenRoute === "function" && Array.isArray(r.pts) && screen.runsScreenRoute(s, p);
}
// Whether his speed carries on through the catch and eases off after it.
const EASES = Number.isFinite(CONTACT.secureBend);
const onRoute = (s, p) => {
  const run = p.route && p.route.run;
  if (!run) return false;
  if (!run.left) return true;
  // (A tape holds the finished play, where he may have left it later.)
  if (!s.tape) return false;
  if (s.scramble && s.scramble.t0 + 0.3 < s.t) return false;
  return (EASES || !p.route.sideline) && !!p.screenBlock && p.screenBlock.from > s.t;
};
// The stretch of his route he keeps running once this throw is up, as
// the simulation laid it out. It stays on the finished play.
function chaseOf(p, key) {
  const ch = p.route && p.route.run && p.route.run.chase;
  return ch && ch.path && ch.path.length >= 4 && Math.abs(ch.t0 - key) < 1e-3 && (ch.until > 0 || ch.done) && Number.isFinite(ch.from + ch.ex + ch.ey) ? ch : null;
}
// Whether the last leg of his route is run out at (x, y), `t` seconds in.
function runOutOf(L, x, y, v, t, cutT, startAt) {
  const gap = Math.hypot(L.bx - x, L.by - y), left = L.l - ((x - L.ax) * L.ux + (y - L.ay) * L.uy), since = t - cutT;
  if (L.back) return gap < 0.3 || (left < 0.1 && since > 0.3) || since > (L.wall ? 0.75 : 1);
  return gap < 0.45 || (left < 0.25 && gap < 3) || (v < 0.6 && gap < 1.5 && t > startAt + 0.6) || (!!L.wall && v < 1 && left < 1);
}
// Where that receiver is going, for a caller that has not foreseen it.
const mateAt = { x: 0, y: 0, vx: 0, vy: 0, face: 0 };
function runOut(f, s, p, out, def, n, el) {
  const g = body, A = p.attrs;
  // (Foreseen first: the stand-ins are shared.)
  const to = def && A.body === 2 && p.legs && f.rec && f.rec.p && Number.isFinite(s.los) ? (f.recAt && f.recT === s.t ? f.recAt : arrival(f, s, f.rec.p, mateAt)) : null;
  const slips = !def && A.body === 2 && meetsScreen(s, p);
  const own = A.body === 2 && (def ? !!p.legs : slips || onRoute(s, p));
  g.x = p.x; g.y = p.y; g.vx = out.vx; g.vy = out.vy; g.facing = out.face; g.side = p.side;
  g.attrs = own || A.body !== 2 ? A : A.was || A; g.fatigue = p.fatigue ?? 1; g.held = 1; g.down = s.tape ? 0 : p.down || 0; g.faceTarget = null;
  const B = ahead.ball;
  B.T = f.T; B.from.x = ahead.qb.x = f.fx; B.from.y = ahead.qb.y = f.fy; B.target.x = f.tx; B.target.y = f.ty; B.targetId = null;
  ahead.los = Number.isFinite(s.los) ? s.los : -1e3;
  // A throw that beats him is run at a spot off to one side of it.
  const S = def ? null : shortOf(s, s.ball || f.b, p.id);
  const bx = clamp(S ? S.x : f.tx, 0.4, FIELD_WIDTH - 0.4), by = Math.min(S ? S.y : f.ty, END_LINE_OPP - 0.4);
  const R = s.rpoRun && RPO && s.drop ? s.rpoRun : null;
  const scripted = !!R && def && !!p.ai && !p.rush && R.fam === "rpo" && !!RPO.swarm && !!RPO.squat && !!RPO.bite;
  let react = def && p.ai && p.ai.ballReact > 0 ? p.ai.ballReact + (p.faceTarget && !s.tape ? 0 : 0.18) : 0;
  let r = null, comes = false, held = false;
  if (def && own) {
    const id = f.id || (s.ball && s.ball.targetId) || "";
    if (READS && react > 0 && Number.isFinite(s.los)) {
      // (Settled as the ball leaves and kept on the finished play.)
      react = Number.isFinite(p.legs.read) ? p.legs.read : cover.shortReact(s, p, f.ty, id, react);
    }
    g.legs.inside = p.legs.inside || 1; g.legs.slack = p.legs.slack || 0;
    if (to) { r = f.rec.p; B.targetId = "mate"; }
    if (COMES && p.ai && s.screen && s.screen.kind && id === s.screen.targetId && Number.isFinite(s.los)) {
      comes = true; g.ai = p.ai; g.rush = p.rush || null;
      ahead.screen = s.screen; ahead.throwInfo = s.throwInfo || null;
      const k = blockAt(s, p.id, s.t);
      held = !!k && k.on === p.id && (k.kind === "screen" || k.kind === "stalk");
    }
  }
  // Still running his route through a break, or round somebody, on the
  // way to the ball. The path laid out for that already bends round.
  let ch = own && !def && !slips ? chaseOf(p, f.key) : null;
  if (ch && ch.done && !s.tape) ch = null;
  let cx = 0, cy = 0, last = 0, end = null, cutT = 0;
  const until = ch ? (ch.until > 0 ? ch.until : Infinity) : 0;
  if (ch) {
    last = ch.path.length / 2 - 1;
    const j = Math.min(last, Math.max(1, Math.round((f.key + el - ch.from) / DT)));
    cx = g.vx - (ch.path[2 * j] - ch.path[2 * j - 2]) / DT; cy = g.vy - (ch.path[2 * j + 1] - ch.path[2 * j - 1]) / DT;
    const run = p.route.run, legs = run.legs;
    const L = Array.isArray(legs) && legs.length ? legs[s.tape ? legs.length - 1 : run.k] : null;
    if (L && L.end && Number.isFinite(L.ax + L.ay + L.bx + L.by + L.l + L.ux + L.uy)) { end = L; cutT = run.cutT || 0; }
  }
  for (let i = 0, e = el; i < n; ) {
    if (ch && end && runOutOf(end, g.x, g.y, Math.hypot(g.vx - cx, g.vy - cy), f.key + e + DT, cutT, p.startAt || 0)) ch = null;
    if (ch && f.key + e + DT < until) {
      i++; e += DT;
      const j = Math.min(last, Math.max(1, Math.round((f.key + e - ch.from) / DT))), P = ch.path;
      const vx = (P[2 * j] - P[2 * j - 2]) / DT, vy = (P[2 * j + 1] - P[2 * j - 1]) / DT, h = Math.max(f.T - e, 0.2);
      let wx = (ch.ex + P[2 * j] - (g.x + vx * DT)) / h, wy = (ch.ey + P[2 * j + 1] - (g.y + vy * DT)) / h;
      const w = Math.hypot(wx, wy);
      const most = end && end.back ? 3.5 : 3;
      if (w > most) { wx *= most / w; wy *= most / w; }
      let mx = wx - cx, my = wy - cy;
      const mv = Math.hypot(mx, my), lim = (end && end.back ? 8 : 6) * DT;
      if (mv > lim) { mx *= lim / mv; my *= lim / mv; }
      cx += mx; cy += my;
      g.vx = vx + cx; g.vy = vy + cy; g.x += g.vx * DT; g.y += g.vy * DT;
      if (end && end.back) g.facing = Math.atan2(f.fy - g.y, f.fx - g.x);
      else if (Math.hypot(g.vx, g.vy) > 2.5) g.facing = Math.atan2(g.vy, g.vx);
      continue;
    }
    const k = n - i > 40 ? 2 : 1, h = k * DT;
    i += k; e += h; ahead.t = e;
    if (def) {
      if (r) {
        const u = Math.min(1, i / n), o = to;
        mate.x = r.x + (o.x - r.x) * u; mate.y = r.y + (o.y - r.y) * u;
        mate.vx = (r.vx || 0) + (o.vx - (r.vx || 0)) * u; mate.vy = (r.vy || 0) + (o.vy - (r.vy || 0)) * u;
      }
      if (held) { /* kept where a blocker has him */ }
      else if (scripted && rpoGoes(f, s, p, e, h)) { /* driven as an RPO sends him */ }
      else if (comes && comesFor(f, h)) { /* downhill to meet the screen */ }
      else if (e >= react) {
        if (!own) sim.steer(g, f.tx, f.ty, h, CLOSE);
        else if (r && f.ty < ahead.los + 2 && drives(f, e, h)) { /* through to where he will be */ }
        else ballSteer(ahead, g, f.tx, f.ty, h, CLOSE);
      }
    } else if (slips) screen.meetScreen(ahead, g, bx, by, h);
    else if (own) meetBall(ahead, g, bx, by, h);
    else if (e > 0.12) {
      const need = Math.hypot(bx - g.x, by - g.y) / Math.max(0.05, f.T - e);
      sim.steer(g, bx, by, h, need > g.attrs.speed * 1.05 ? THROUGH : ARRIVE);
    }
    sim.integrate(g, h);
  }
  out.x = g.x; out.y = g.y; out.vx = g.vx; out.vy = g.vy; out.face = g.facing;
  if (comes) { ahead.screen = ahead.throwInfo = g.ai = g.rush = null; }
  return out;
}
const RPO = rpo.RPO || null;
const GO = { speed: 0, arrive: true, vEnd: 0, brake: 1, drive: 1, turn: 1, free: false };
function goTo(x, y, v, end, h) { GO.speed = v; GO.vEnd = end; sim.steer(body, x, y, h, GO); }
// The steps an RPO scripts for a defender while the ball is up.
function rpoGoes(f, s, p, e, h) {
  const g = body, ai = p.ai, t = f.key + e, top = g.attrs.speed, read = p.id === s.conflictId;
  const biting = !!ai.rpoBite && t < s.drop.mesh + RPO.bite.hold && !(e > RPO.bite.late);
  if (read && biting) return true;
  const dist = Math.hypot(f.tx - g.x, f.ty - g.y), sc = s.screen;
  if (ai.rpoOn && !(read && ai.rpoBite) && !s.scramble && !s.free) {
    if (e < ai.ballReact) return true;
    if (dist <= 10) { goTo(f.tx, f.ty, clamp((dist / Math.max(0.1, f.T - e)) * 1.3, 4, top * RPO.squat.drive), 3.5, h); return true; }
  } else {
    const W = RPO.swarm;
    if (f.ty - s.los <= W.under && !(sc && sc.option) && !(p.blockedUntil > t) && !s.free && e >= (s.rpoBite ? W.bit : W.after) && dist <= W.reach) {
      goTo(f.tx, Math.max(s.los + 0.5, f.ty + W.up), top * W.pace, top * W.pace, h);
      return true;
    }
    if (!read && ai.rpoFlow && RPO.flow && e < RPO.flow.late && t < ai.rpoFlow.until) return true;
  }
  if (sc && sc.option && sc.rules && sc.rules.bubble && RPO.screen && sc.targetId === (f.id || (s.ball && s.ball.targetId)) && !biting && e >= RPO.screen.rally
    && f.ty <= s.los && Math.abs(g.x - f.tx) <= 12 && g.y - s.los <= 9) {
    goTo(f.tx + sc.side, s.los + 0.5, top * RPO.screen.rallyPace, top, h);
    return true;
  }
  return false;
}
// A defender coming down for a called screen, as the simulation sends him.
function comesFor(f, h) {
  const B = ahead.ball, t = ahead.t, id = B.targetId;
  ahead.t = t + f.key; B.releaseT = f.key; B.targetId = ahead.screen.targetId;
  const on = screen.triggerOn(ahead, body, h);
  ahead.t = t; B.releaseT = 0; B.targetId = id;
  return on;
}
// A throw at the line he can't beat there: he drives on past the spot.
function drives(f, e, h) {
  const remain = Math.max(0.05, f.T - e), d = Math.hypot(f.tx - body.x, f.ty - body.y), run = body.attrs.speed * remain;
  if (d <= run) return false;
  const lead = Math.min(0.8, (d - run) / body.attrs.speed);
  ballSteer(ahead, body, f.tx + mate.vx * lead, f.ty + mate.vy * lead, h, DRIVE);
  return true;
}

// Share of his speed a receiver keeps as he takes the ball at (x, y).
export function keptThrough(s, x, y, vx, vy, tx, ty) {
  const sp = Math.hypot(vx, vy), dx = tx - x, dy = ty - y, lead = (dx * vx + dy * vy) / (sp + 0.01);
  if (!measured(s)) return lead < -0.4 ? 0.35 : Math.abs(vx) > 1.5 * Math.abs(vy) ? 0.6 : 1;
  if (EASES) return 1;
  const K = CONTACT.keep;
  return Math.hypot(dx, dy) > 0.9 || lead < -0.5 ? K.adjust : sp >= CONTACT.stride ? K.stride : K.gather;
}

// How the man thrown to was foreseen to arrive, kept with the play so a
// cut back into the moments after the catch still knows.
const foreseen = new WeakMap();
function remember(s, f) {
  const of = f.of;
  if (!of || typeof of !== "object") return;
  let r = foreseen.get(of);
  if (!r) foreseen.set(of, (r = { id: "", key: 0, vx: 0, vy: 0 }));
  r.id = f.id; r.key = f.key; r.vx = f.recAt.vx; r.vy = f.recAt.vy;
}

// Where a receiver was and how he ran as the ball reached him, from what
// the simulation kept of that moment. False when it kept nothing.
export function ranInto(s, p, o) {
  const cf = s.catchFrom, k = p.carry;
  if (!cf || cf.id !== p.id || !Number.isFinite(cf.x + cf.y + cf.t)) return false;
  const ci = s.catchInfo, style = ci && ci.style;
  const mine = !!k && typeof k === "object" && Math.abs(k.t0 - cf.t) < 0.05 && Number.isFinite(k.v);
  o.x = cf.x; o.y = cf.y;
  if (mine && Number.isFinite(k.hx + k.hy)) {
    const kept = CONTACT.keep[style], v = kept > 0.3 ? k.v / kept : k.v;
    o.vx = k.hx * v; o.vy = k.hy * v;
    return true;
  }
  if (!measured(s) || typeof style !== "string") return false;
  // His own history, while it still reaches back that far.
  const tr = p.trail;
  if (Array.isArray(tr) && tr.length && tr[0] && tr[0].t <= cf.t + 1e-3) {
    for (let i = tr.length - 1; i >= 0; i--) {
      const e = tr[i];
      if (!e || e.t > cf.t + 1e-3) continue;
      if (cf.t - e.t < 0.05 && Number.isFinite(e.vx + e.vy)) { o.vx = e.vx; o.vy = e.vy; return true; }
      break;
    }
  }
  const r = s.offense && typeof s.offense === "object" ? foreseen.get(s.offense) : null;
  if (r && r.id === p.id && s.ball && r.key === s.ball.releaseT) { o.vx = r.vx; o.vy = r.vy; return true; }
  // Else from how he runs now: he holds his line while he secures it.
  const since = Math.max(0, s.t - cf.t), T = s.tackle, hit = T && T.hit && T.carrier === p.id && T.t0 <= s.t + 1e-3 && Number.isFinite(T.hit.cvx + T.hit.cvy) ? T.hit : null;
  let vx = hit ? hit.cvx : p.vx || 0, vy = hit ? hit.cvy : p.vy || 0, sp = Math.hypot(vx, vy);
  let v = mine ? k.v : sp;
  if (!mine) {
    if (style === "gather") v = Math.min(v, CONTACT.stride * 0.9);
    else if (style === "stride") v = Math.max(v, CONTACT.stride);
  }
  const ch = s.ball ? chaseOf(p, s.ball.releaseT) : null;
  if (ch && ch.until > cf.t) {
    const P = ch.path, j = Math.min(P.length / 2 - 1, Math.max(1, Math.round((cf.t - ch.from) / DT)));
    const dx = P[2 * j] - P[2 * j - 2], dy = P[2 * j + 1] - P[2 * j - 1];
    if (Math.hypot(dx, dy) > 1e-3) { vx = dx; vy = dy; sp = Math.hypot(dx, dy); }
  } else if (v > 1.2 && since > 0.15 && Array.isArray(p.breaks)) {
    // Coming back for it, he has turned upfield since.
    for (let i = p.breaks.length - 1; i >= 0; i--) {
      const b = p.breaks[i];
      if (!b || b.off != null || b.t > cf.t) continue;
      if (b.kind === "stop" && cf.t - b.t < 1.2 && Number.isFinite(b.out) && Math.sin(b.out) < -0.6) { vx = Math.cos(b.out); vy = Math.sin(b.out); sp = 1; }
      break;
    }
  }
  if (v > 1.2 && since > 0.05 && screenMan(s, p) && Number.isFinite(s.screen.side)) {
    // Out of a screen he bends upfield from the way he was going.
    const h = Math.atan2(vy, vx), back = Math.min(since, 0.5) * 3.4, out = s.screen.side > 0 ? 0 : Math.PI;
    const a = Math.atan2(Math.sin(out - h), Math.cos(out - h)), b = h + Math.sign(a) * Math.min(Math.abs(a) + 0.3, back);
    vx = Math.cos(b); vy = Math.sin(b); sp = 1;
  }
  if (sp < 1e-3) { vx = 0; vy = 1; sp = 1; }
  o.vx = (vx / sp) * v; o.vy = (vy / sp) * v;
  return true;
}
