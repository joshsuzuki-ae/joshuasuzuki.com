// The catch, the run after it, pursuit and the tackle, on the measured body
// (players.js). engine.js runs the play; this module moves the men, settles
// whether a tackle is made and plays out the struggle from contact to the
// whistle.
//
// Figures from NFL tracking and tape: a receiver keeps about 0.95 of his
// speed through the catch and bends about 9 degrees in the next half second,
// and one who caught it settled builds from 2 to 3.5 yd/s over a second.
// Carriers peak near 6 yd/s and pursuers run near 6.5. Tackler and carrier
// close at about 4 yd/s, the carrier at 4.7. He goes down 0.9 s (0.56 to
// 1.47) after contact and gains about 2 yards in that time. About one carry
// in eight escapes a tackle, and two men share 40 to 50% of tackles.
//
// State a picture may read: s.catchInfo.style and .z, s.moves, s.misses,
// s.breakdowns and s.tackle.

import { TRAFFIC, trafficOn, noEscape, seeTraffic, trafficCost, laneTaken, bendRound, fanAim, moveBlocked, beginPass, passDue, passStep, endPass, slideBy } from "./carry-lanes.js";
import { clamp, lerp, angleDiff } from "./geom.js";
import { hypot, atan2, sin, cos, exp, log } from "./math.js";
import { FIELD_WIDTH, GOAL_OPP, END_LINE_OPP, END_LINE_OWN } from "./field.js";
import { moveDir, steer, brake, speedOf } from "./players.js";
import { createRng } from "./rng.js";
import { studiedUntil } from "./unseen.js";
import { roomOnto } from "./solid-catch.js";
import { trailOff } from "./after-catch.js";

export const CONTACT = {
  // Meeting the ball.
  read: 0.08, // seconds before he adjusts to it
  stride: 2.5, // yd/s from which he catches in stride
  strideCos: 0.6, // and how nearly ahead of him the ball has to be
  meetGain: 1.5,
  drift: 2, // yd/s a settled receiver keeps as the ball arrives
  jump: 0.35, // most yards his body moves onto the ball at the catch
  jumpAll: 0.4, // and most it moves in that tick with his run added
  // Through the catch: the share of his speed left half a second on.
  keep: { stride: 1.02, gather: 1, adjust: 0.92, contested: 0.92 },
  keepDeep: 0.96, // over the shoulder
  keepEdge: 0.9, // along the sideline
  keepSpread: 0.14,
  secure: 0.5, // seconds he holds his line after the catch
  secureBend: 0.3, // radians a second he bends meanwhile
  secureSpread: 0.45,
  ease: 1.1, // seconds over which he comes round upfield
  across: 1.0, // radians off his lane beyond which he comes round sooner
  acrossBend: 1.9, // radians a second he bends at then
  start: 4.6, // yd/s^2 of his first steps from a standstill
  startTo: 3.6, // up to this speed
  build: 2.4, // yd/s^2 he builds speed at after that
  buildOpen: 3.2, // and with grass in front of him
  bleed: 0.4, // yd/s^2 he eases off at in traffic
  // Carrying.
  carry: 0.56, // share of top speed in traffic
  carryOpen: 0.7, // with nobody in front
  carrySpread: 0.06,
  room: [4, 16], // yards of room ahead from traffic to open
  carryTurn: 0.75,
  look: 0.2, // seconds between looks for a lane
  laneMax: 0.85, // radians off straight upfield he will run
  laneCost: 0.55, // what a radian off upfield costs him, in seconds of margin
  laneWide: 0.95, // widest lane a cut or an escape leaves him on
  laneHold: 0.5, // radians off upfield he holds for long
  laneBack: 0.7, // radians a second a wider lane comes back to that
  stick: 0.15, // margin a new lane has to win by
  cutMin: 0.6, // radians of change that make a cut
  cutAngle: 0.8, // radians of the cut he makes at a tackler
  cutKeep: 0.93,
  cutFor: 0.55,
  cutGap: 1.1, // seconds between cuts
  oneCut: 0.8, // share of carries on which he makes a cut at the first tackler
  cutTurn: 2.2, // share of his sideways acceleration used planting a cut
  gather: 4.0, // yd/s he meets a tackler at
  gatherSpread: 1.0,
  gatherFor: 0.75, // seconds before contact that he gathers
  // Pursuit.
  chase: 0.62, // share of top speed in ordinary pursuit
  chaseFar: 0.66,
  far: 16,
  chaseHard: 0.82, // for the men with the best chance of making the tackle
  hard: 3, // how many those are
  chaseSpread: 0.07,
  chaseAway: 0.9, // after a carrier who has broken away
  away: [0.6, 2.2], // seconds of the carry over which that builds
  foresee: 0.5, // how much pursuers expect him to turn upfield
  lead: 0.95, // share of the full intercept lead they take
  plant: 1.3, // share of his braking a pursuer plants with
  controlFor: 1.0, // seconds before contact that a tackler comes under control
  breakShow: 0.25, // and from when that shows as a breakdown
  breakFor: 0.3, // seconds a breakdown lasts at first
  give: 0.5, // most yd/s a set tackler gives ground at
  close: 2.3, // yd/s of closing speed he aims for at contact
  closeSide: 0.9, // more from the side
  closeFar: 1.0, // and more for each yard beyond arm's length
  reach: 1.2, // yards from which a tackle is made
  dive: 1.8, // and from which he dives at the legs
  slip: 4, // yd/s pulling apart beyond which a man behind gets no hold
  lean: 0.6, // most yards short of the goal line from which he falls in anyway
  // Escapes.
  escape: 0.12, // chance a carry's first tackle is missed
  escapeAgain: 0.5, // share of that left after each escape
  escapeAt: 0.55, // seconds before contact that it is settled
  escapeCost: 0.85, // share of speed kept through it
  missDown: 1, // seconds a beaten tackler stays down
  missDownBy: { juke: 1.1, cut: 0.95, spin: 1.0, stiff: 1.2 }, // times that, by move
  stiff: 0.36, // share of escapes to his right that are stiff arms
  stiffBig: 0.46, // for backs, tight ends and linebackers
  // The struggle, by kind: seconds [lo, hi], yards [lo, hi], and the share
  // of his speed at contact he averages over it [lo, hi].
  kinds: {
    wrap: { dur: [0.55, 1.15], gain: [0.8, 3.8], keep: [0.45, 0.75], fall: 0.4 },
    gang: { dur: [0.65, 1.15], gain: [0.5, 3.2], keep: [0.38, 0.7], fall: 0.38 },
    drag: { dur: [1.2, 1.55], gain: [3, 5.5], keep: [0.6, 0.78], fall: 0.45 },
    dive: { dur: [0.48, 0.68], gain: [1, 2.8], keep: [0.5, 0.75], fall: 0.38 },
    hit: { dur: [0.5, 0.68], gain: [-1, 0.3], keep: [0.2, 0.3], fall: 0.38 },
    sack: { dur: [0.45, 0.75], gain: [0.3, 0.9], keep: [0.2, 0.3], fall: 0.35 },
  },
  gainScale: 1.25,
  // After a carry this module steered: share of that gain, and the shares
  // of hits and drags. They hold yards after the catch level.
  ownGain: 0.8,
  ownHit: 0.28,
  ownDrag: 0.5,
  pathMost: [4.6, 5.9], // yards a struggle's path is eased in from, and never passes
  dragMost: [4, 5.9], // the same for a drag, pressed evenly
  dragFrom: 7.8, // from up to this many yards
  frontMost: [2.2, 2.9], // the same for ground gained into a tackler in front
  frontPath: [2.6, 3.6], // and for the whole path into him
  momentum: 0.5, // how far the ground gained follows his speed at contact
  churn: 3, // yd/s a slow carrier still churns forward at
  hit: 0.22, // share of head-on tackles that drive him back
  drag: 0.6, // share from behind that are dragged out
  lowCut: 0.12, // share from the front-side taken low
  help: 1.6, // yards from which a second man joins
  helpFrom: 5.5, // yards within which a second man comes to join
  helpShare: 0.85,
  helpBy: 0.6, // seconds in which a second man must be able to reach him for a gang tackle
  helpAcc: 12, // yd/s^2 he comes in at then
  helpSpread: 1.15, // least radians round the carrier between two men holding him
  join: 12, // yd/s^2 a tackler takes up the carrier's motion at
  check: 22, // most yd/s^2 the first instant of contact takes off him
  apart: 0.55, // least yards between a tackler and the man he holds
  body: 45, // yd/s^2 at which their bodies stop one running into the other
  core: 0.45, // yards inside which no closing speed takes a tackler
  crash: 120, // yd/s^2 beyond which a hit is taken up at once
  crashAt: 5, // least yd/s of closing speed for that
  swing: 0.15, // cosine of the furthest a tackler swings off the side he came from
  swingHit: 0.6, // the same after a hard hit
  grip: 40, // yd/s^2 at which he goes with the carrier after a hard hit
  pullUp: 8, // most yd/s^2 a blocker pulls up at once the tackle is made
  space: 0.75, // yards two men after the catch keep between them
  drift: 2, // yd/s under which a held carrier keeps facing the way he was
};

const dice = (state, what) => createRng(`${state.setup.seed ?? 1}:${state.setup.throwSeed ?? 0}:${what}`);
const tri = (g) => g.next() + g.next() - 1; // -1..1, peaked in the middle
const len = (x, y) => Math.sqrt(x * x + y * y);
const chasersOf = (state, c) => (c.side === "O" ? state.defense : state.offense);

export function startContact(state) {
  state.moves = [];
  state.misses = [];
  state.breakdowns = [];
  state.tackle = null;
}

const OPTS = { speed: 0, cruise: 0, drive: 1, brake: 1, turn: 1, free: true, planned: true };
function go(p, ux, uy, v, cruise, dt, turn = 1, dec = 0.8) {
  OPTS.speed = v;
  OPTS.cruise = Math.max(v, cruise);
  OPTS.turn = turn;
  OPTS.brake = dec;
  moveDir(p, ux, uy, 1, dt, OPTS);
}

function asked(p, want) {
  if (p.kin) {
    p.kin.want = want;
    p.kin.asked = true;
  }
}

// Move p's velocity toward (wx, wy) by at most `acc` yd/s^2.
function shift(p, wx, wy, acc, dt) {
  let ex = wx - p.vx;
  let ey = wy - p.vy;
  const e = len(ex, ey);
  const lim = acc * dt;
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  p.vx += ex;
  p.vy += ey;
  asked(p, len(wx, wy));
}

const pushAt = (a, v) => Math.max(0.5, a.accel * (1 - v / (a.speed * 1.03)));

// The same, held to what his legs give when he is speeding up.
function feet(p, wx, wy, acc, dt) {
  const sp = len(p.vx, p.vy);
  const ws = len(wx, wy);
  if (ws > sp && (sp < 1 || (wx * p.vx + wy * p.vy) / (ws * sp) > 0.7)) acc = Math.min(acc, Math.max(1.5, pushAt(p.attrs, sp)));
  shift(p, wx, wy, acc, dt);
}

// One step of a carrier's run toward heading (ux, uy) at `want`: `lat` is
// his sideways acceleration, `acc` and `dec` what he gains and sheds.
function run(p, ux, uy, want, lat, acc, dec, dt) {
  const l = len(ux, uy) || 1;
  ux /= l;
  uy /= l;
  const sp = len(p.vx, p.vy);
  acc = Math.min(acc, pushAt(p.attrs, sp));
  if (sp < 1.6) {
    const c0 = sp > 0.3 ? (p.vx * ux + p.vy * uy) / sp : 1;
    shift(p, ux * want, uy * want, c0 < 0.6 ? Math.max(dec, 5) : acc, dt);
    return;
  }
  const hx = p.vx / sp;
  const hy = p.vy / sp;
  const c = hx * ux + hy * uy;
  const cross = hx * uy - hy * ux;
  asked(p, want);
  if (c < -0.6) {
    // Turning back on himself: he sheds speed as he comes round.
    want = Math.min(want, 3);
    dec = Math.max(dec, p.attrs.decel);
  }
  let nx = ux;
  let ny = uy;
  const w = (lat / Math.max(sp, 2.5)) * dt;
  const sw = sin(w);
  if (c < 0 || Math.abs(cross) > sw) {
    const cw = cos(w);
    const sg = cross < 0 ? -sw : sw;
    nx = hx * cw - hy * sg;
    ny = hy * cw + hx * sg;
  }
  const v = want > sp ? Math.min(want, sp + acc * dt) : Math.max(want, sp - dec * dt);
  p.vx = nx * v;
  p.vy = ny * v;
}

// ------------------------------------------------------------ the catch

// One step of the receiver the ball is thrown to. False while he hasn't
// read it yet. (Also run on a dry copy of the play to lead a throw.)
export function meetBall(state, r, bx, by, dt) {
  const b = state.ball;
  const since = state.t - b.releaseT;
  if (since < CONTACT.read) return false;
  const remain = Math.max(dt, b.T - since);
  const dx = bx - r.x;
  const dy = by - r.y;
  const d = hypot(dx, dy);
  const v = speedOf(r);
  const need = d / remain;
  const top = r.attrs.speed;
  if (v < CONTACT.stride + 0.5 && d < 0.9 && remain < 0.6) {
    // Settled under it: he stays on his toes and drifts through the spot.
    r.faceTarget = { x: state.qb.x, y: state.qb.y };
    const hx = v > 0.4 ? r.vx / v : 0;
    const hy = v > 0.4 ? r.vy / v : 1;
    const keep = clamp(v, CONTACT.drift, CONTACT.stride);
    const lead = Math.max(remain, 0.25);
    shift(r, (dx / lead) * 0.5 + hx * keep, (dy / lead) * 0.5 + hy * keep, 5, dt);
    return true;
  }
  if (d < 0.08) return true;
  const ux = dx / d;
  const uy = dy / d;
  const c = v > 0.5 ? (r.vx * ux + r.vy * uy) / v : 1;
  if (v >= CONTACT.stride && c > CONTACT.strideCos) {
    r.faceTarget = null;
    // Close in, the line to the ball swings wide for a small miss: hold his own.
    const w = clamp(d / 1.5, 0, 1);
    const hx = lerp(r.vx / v, ux, w);
    const hy = lerp(r.vy / v, uy, w);
    const want = clamp(v + (need - v) * CONTACT.meetGain, v * 0.85, top);
    go(r, hx, hy, d < 0.6 ? v : want, Math.max(v, need), dt, 0.8, 0.6);
    return true;
  }
  if (v >= CONTACT.stride && d < 1.2) {
    // The ball is on him or just behind: he gathers a little and takes it.
    go(r, r.vx / v, r.vy / v, v * 0.8, v, dt, 1, 0.6);
    return true;
  }
  r.faceTarget = v < 3 ? { x: state.qb.x, y: state.qb.y } : null;
  steer(r, bx, by, dt, { speed: Math.min(top, Math.max(CONTACT.drift, need * 1.25)), vEnd: clamp(need, CONTACT.drift, 2.4), free: true });
  return true;
}

// He has caught it: name the catch and bring him onto the ball. His speed
// carries through and eases off over the next half second (carryStep).
export function takeCatch(state, r, res) {
  const b = state.ball;
  const v = speedOf(r);
  const dx = b.target.x - r.x;
  const dy = b.target.y - r.y;
  const d = hypot(dx, dy);
  const lead = v > 0.5 ? (dx * r.vx + dy * r.vy) / v : 0;
  let style = v >= CONTACT.stride ? "stride" : "gather";
  if (d > 0.9 || lead < -0.5) style = "adjust";
  if (res.dd < 1.3) style = "contested";
  res.style = style;
  res.z = b.catchZ;
  // With the step he runs in this tick, the whole move stays a short one.
  const most = Math.min(CONTACT.jump, Math.max(0.15, CONTACT.jumpAll - Math.max(0, (dx * r.vx + dy * r.vy) / (d || 1)) / 60));
  let k = d > most ? most / d : 1;
  if (state.solid) k *= roomOnto(state, r, dx * k, dy * k);
  r.x += dx * k;
  r.y += dy * k;
  r.faceTarget = null;
  let keep = CONTACT.keep[style];
  if (style === "stride") {
    const fx = b.target.x - b.from.x;
    const fy = b.target.y - b.from.y;
    if (v > 4 && r.y - state.los > 15 && (fx * r.vx + fy * r.vy) / (v * (hypot(fx, fy) || 1)) > 0.8) keep = CONTACT.keepDeep;
    else if (Math.min(r.x, FIELD_WIDTH - r.x) < 3) keep = CONTACT.keepEdge;
  }
  r.carry = null;
  startCarry(state, r, keep);
}

// ------------------------------------------------------------ the carry

// The carrier's plan. `lane` is radians off straight upfield, + toward +x.
export function startCarry(state, c, keep = 0.92) {
  const v = speedOf(c);
  if (c.carry && c.carry.t0 === state.t) {
    // (Turned upfield by a screen's own carry.)
    c.carry.v = c.carry.pace = v;
    return c.carry;
  }
  const g = dice(state, "carry");
  const dir = c.side === "O" ? 1 : -1;
  c.faceTarget = null;
  c.held = 1;
  c.carry = {
    t0: state.t, v, dir, own: false, pivot: v > 1.2 && c.vy * dir < -0.6 * v,
    keep: clamp(keep + tri(g) * CONTACT.keepSpread, 0.7, 1.15),
    bend: Math.max(0.04, CONTACT.secureBend + tri(g) * CONTACT.secureSpread),
    meet: CONTACT.gather + tri(g) * CONTACT.gatherSpread,
    legs: tri(g) * CONTACT.carrySpread,
    cutter: g.chance(CONTACT.oneCut),
    lane: 0, lookT: 0, cutT: -9, move: -1, mv: 0, mh: 0, room: -1, threat: null, ttc: 9, press: 0,
    escapes: 0, rolls: 0, news: false, pace: v, out: 0, dodge: null, rankT: 0, tight: false,
  };
  for (const d of chasersOf(state, c)) {
    d.chase = { pace: tri(g) * CONTACT.chaseSpread * 1.4, close: 1 + tri(g) * 0.45, roll: 0, until: 0, kind: "", fx: 0, fy: 0, fvx: 0, fvy: 0, ft: 0, rank: 9, eta: 9, near: false };
    d.gathering = null;
    d.held = 1;
  }
  return c.carry;
}

// He means to step out of bounds on side `out` (-1 or 1).
export function stepOut(c, out) {
  c.carry.out = out;
}

const laneX = (lane) => sin(lane);
const laneY = (lane, dir) => cos(lane) * dir;
const free = (d, t) => !(d.down > 0) && !(d.blockedUntil > t);
const laneOf = (x, y, dir) => atan2(x, y * dir);

// Seconds of margin the carrier has along a lane before anyone reaches it.
function laneRoom(c, k, chasers, lane, v, t) {
  const ux = laneX(lane);
  const uy = laneY(lane, k.dir);
  let worst = 1.5;
  for (let s = 2.5; s <= 10; s += 2.5) {
    const px = c.x + ux * s;
    const py = c.y + uy * s;
    if (px < 1.5 || px > FIELD_WIDTH - 1.5) {
      worst = Math.min(worst, s / 10 - 0.6);
      break;
    }
    const tc = s / v;
    for (let i = 0; i < chasers.length; i++) {
      const d = chasers[i];
      if (d.down > 0) continue;
      const dx = px - d.x;
      const dy = py - d.y;
      const g = len(dx, dy);
      if (g > 16) continue;
      const along = g > 0.1 ? (d.vx * dx + d.vy * dy) / g : 0;
      let td = Math.max(0, g - 1) / 5.5 + Math.max(0, 3 - along) * 0.1 - Math.max(0, along - 3) * 0.04;
      if (d.blockedUntil > t) td += d.blockedUntil - t;
      if (td - tc < worst) worst = td - tc;
    }
  }
  return worst;
}

function addMove(state, c, kind, side, dur) {
  const k = c.carry;
  if (k.move >= 0 && state.moves[k.move].t1 > state.t) state.moves[k.move].t1 = state.t;
  k.move = state.moves.length;
  k.cutT = state.t;
  k.mv = speedOf(c);
  k.mh = k.mv > 1 ? atan2(c.vy, c.vx) : atan2(laneY(k.lane, k.dir), laneX(k.lane));
  state.moves.push({ id: c.id, kind, side, t0: state.t, t1: state.t + dur });
}

function pickLane(state, c, k, chasers, v, since) {
  const t = state.t;
  k.lookT = t + CONTACT.look;
  const sp = Math.max(4, v);
  const busy = seeTraffic(state, c);
  const score = (lane) => laneRoom(c, k, chasers, lane, sp, t) - CONTACT.laneCost * Math.abs(lane) * (0.6 + 0.8 * Math.abs(lane)) - (busy ? trafficCost(c, k, chasers, lane, sp) : 0);
  const now = score(k.lane);
  let best = k.lane;
  let top = now;
  for (let i = -4; i <= 4; i++) {
    const lane = (i / 4) * CONTACT.laneMax;
    const s = score(lane) - 0.1 * Math.abs(lane - k.lane);
    if (s > top) {
      top = s;
      best = lane;
    }
  }
  if (top - now < CONTACT.stick) return;
  // With a tackler on him he takes what is there.
  if (k.ttc < 0.5 && since > CONTACT.secure) return;
  const head = v > 2 ? laneOf(c.vx, c.vy, k.dir) : k.lane;
  const change = best - head;
  if (Math.abs(change) >= CONTACT.cutMin * 0.8 && Math.abs(head) < 1.6 && v > 3 && since > CONTACT.secure) {
    if (t - k.cutT < CONTACT.cutGap) return;
    let to = best;
    if (Math.abs(change) < CONTACT.cutMin + 0.1) to = clamp(head + Math.sign(change) * (CONTACT.cutMin + 0.1), -CONTACT.laneWide, CONTACT.laneWide);
    // Turning toward +x going up the field is a turn to the right.
    addMove(state, c, "cut", -Math.sign(to - head) * k.dir, CONTACT.cutFor);
    k.lookT = t + 0.7;
    best = to;
  }
  if (busy && trafficCost(c, k, chasers, k.lane, sp) > 0.3) laneTaken(state, c, k, k.lane, best);
  k.lane = best;
}

// One cut at the tackler in front of him, to the side with more room.
function oneCut(state, c, k, d, chasers, v) {
  const dx = d.x - c.x;
  const dy = d.y - c.y;
  if ((dx * c.vx + dy * c.vy) / ((len(dx, dy) || 1) * v) < 0.5) return;
  const now = laneOf(c.vx, c.vy, k.dir);
  if (Math.abs(now) > 1.1) return;
  let best = null;
  let top = -9;
  const busy = seeTraffic(state, c);
  for (const s of [-1, 1]) {
    const to = now + s * CONTACT.cutAngle;
    const ex = c.x + laneX(to) * 5;
    if (Math.abs(to) > CONTACT.laneWide + 0.1 || ex < 3 || ex > FIELD_WIDTH - 3) continue;
    const sc = laneRoom(c, k, chasers, to, v, state.t) - 0.4 * Math.abs(to) - (busy ? trafficCost(c, k, chasers, to, v) : 0);
    if (sc > top) {
      top = sc;
      best = to;
    }
  }
  k.cutter = false;
  if (best === null) return;
  addMove(state, c, "cut", -Math.sign(best - now) * k.dir, CONTACT.cutFor);
  k.lane = best;
  k.lookT = state.t + 0.8;
}

function escapeOdds(state, c, k, d, chasers) {
  let p = CONTACT.escape * (0.5 + 0.65 * (c.attrs.agility ?? 0.75));
  for (let i = 0; i < k.escapes; i++) p *= CONTACT.escapeAgain;
  // Harder to escape with a second man there or against the sideline.
  for (const o of chasers) if (o !== d && free(o, state.t) && len(o.x - c.x, o.y - c.y) < 3.5) p *= 0.65;
  if (Math.min(c.x, FIELD_WIDTH - c.x) < 3) p *= 0.5;
  return p;
}

// Settle, a moment before contact, whether this tackle is made.
function settle(state, c, k, d, chasers, late) {
  const q = d.chase;
  const g = dice(state, `escape:${k.rolls++}`);
  q.until = state.t + 1.5;
  q.roll = k.dodge === null && g.chance(escapeOdds(state, c, k, d, chasers)) ? 2 : 1;
  if (q.roll === 2 && noEscape(state, c, d)) q.roll = 1;
  if (q.roll === 1) return;
  const v = speedOf(c);
  const head = v > 1 ? atan2(c.vy, c.vx) : (k.dir * Math.PI) / 2;
  const rel = angleDiff(head, atan2(d.y - c.y, d.x - c.x));
  const abs = Math.abs(rel);
  const big = c.pos === "TE" || c.pos === "FB" || c.pos === "RB" || c.pos === "LB";
  const u = g.next();
  // `side` always points away from him. Straight ahead, he takes the side
  // with more field.
  const base = clamp(laneOf(cos(head), sin(head), k.dir), -1, 1);
  const boxed = (sd) => {
    const ex = c.x - sd * k.dir * 3 + laneX(base) * 2;
    return ex < 1.5 || ex > FIELD_WIDTH - 1.5;
  };
  let side = rel > 0 ? -1 : 1;
  const solid = trafficOn(state, c);
  if (abs < 0.15) {
    side = g.chance(0.5) ? 1 : -1;
    if (boxed(side) || (solid && !boxed(-side) && moveBlocked(state, c, head, side))) side = -side;
  }
  const tight = boxed(side);
  // The ball is in his right arm: only a man on his left gets the stiff arm.
  const stiff = side < 0 && g.chance(big ? CONTACT.stiffBig : CONTACT.stiff);
  let kind;
  if (stiff) kind = "stiff";
  else if (tight) kind = u < 0.5 ? "spin" : "juke";
  else if (late) kind = abs < 1.2 && u < 0.5 ? "juke" : "spin";
  else if (abs > 2.1) kind = u < 0.55 ? "cut" : "spin";
  else if (abs > 1.2) kind = u < 0.4 ? "cut" : u < 0.7 ? "spin" : "juke";
  else if (v < 2.5) kind = u < 0.6 ? "juke" : "spin";
  else kind = u < 0.62 ? "juke" : u < 0.9 ? "cut" : "spin";
  q.kind = kind;
  k.dodge = d.id;
  const swing = tight ? 0.1 : kind === "cut" ? 0.5 : kind === "stiff" ? 0.2 : 0.3;
  k.tight = tight;
  const lane = base - side * k.dir * swing;
  addMove(state, c, kind, side, kind === "juke" || kind === "spin" ? 0.65 : 0.55);
  k.lane = clamp(lane, -CONTACT.laneWide, CONTACT.laneWide);
  k.lookT = state.t + 0.9;
  // The tackler commits to where the carrier was going, a step the wrong way.
  const bite = kind === "juke" || kind === "cut" ? 0.3 : 0;
  q.fx = c.x + sin(head) * side * bite;
  q.fy = c.y - cos(head) * side * bite;
  const fv = Math.max(v, 3);
  q.fvx = cos(head) * fv;
  q.fvy = sin(head) * fv;
  q.ft = state.t;
  if (solid) beginPass(state, c, d, head, side, kind);
}

// Rank the pursuers by how soon each could reach the carrier.
function rankChasers(state, c, k, chasers, v) {
  k.rankT = state.t + 0.25;
  const up = Math.max(v, 4) * k.dir;
  for (const d of chasers) {
    const q = d.chase;
    if (!q) continue;
    const dx = c.x - d.x;
    const dy = c.y - d.y;
    const g = len(dx, dy) || 1e-6;
    const toward = (d.vx * dx + d.vy * dy) / g;
    let eta = meetTime(dx, dy, c.vx * 0.7, lerp(c.vy, up, 0.5), d.attrs.speed * 0.8);
    if (eta < 0) eta = 4 + g / 4;
    eta += Math.max(0, 2 - toward) * 0.12;
    if (d.down > 0) eta += d.down + 1;
    if (d.blockedUntil > state.t) eta += d.blockedUntil - state.t;
    q.eta = eta;
  }
  for (const d of chasers) {
    if (!d.chase) continue;
    let n = 0;
    for (const o of chasers) if (o !== d && o.chase && o.chase.eta < d.chase.eta) n++;
    d.chase.rank = n;
  }
}

// One step of the carrier. He picks his own way; (ux, uy) is kept for
// callers that name one.
export function carryStep(state, c, ux, uy, chasers, boost, dt) {
  const k = c.carry || startCarry(state, c);
  const a = c.attrs;
  const t = state.t;
  const v = speedOf(c);
  const since = t - k.t0;
  const dir = k.dir;
  const out = k.out;
  k.out = 0;
  k.own = true;
  const hx = v > 1 ? c.vx / v : laneX(k.lane);
  const hy = v > 1 ? c.vy / v : laneY(k.lane, dir);
  if (t >= k.rankT) rankChasers(state, c, k, chasers, v);

  // Who is in front, and who reaches him first.
  let room = 30;
  let threat = null;
  let ttc = 9;
  let press = 0;
  for (let i = 0; i < chasers.length; i++) {
    const d = chasers[i];
    if (!free(d, t) || !d.chase) continue;
    const dx = d.x - c.x;
    const dy = d.y - c.y;
    const g = len(dx, dy) || 1e-6;
    const ahead = dy * dir;
    if (ahead > 0.5) {
      const r = ahead + Math.max(0, Math.abs(dx) - 2) * 0.8;
      if (r < room) room = r;
    }
    if (g > 12) continue;
    const rvx = d.vx - c.vx;
    const rvy = d.vy - c.vy;
    const closing = -(dx * rvx + dy * rvy) / g;
    const along = dx * hx + dy * hy;
    const across = Math.abs(dx * hy - dy * hx);
    const front = along / g;
    // A man in front will come for him even if he is standing now.
    const rate = Math.max(closing, front > 0.4 ? Math.max(v, 3) * front + 1 : 0);
    if (rate <= 0.3) continue;
    const when = Math.max(0, g - CONTACT.reach) / Math.max(rate, 1.5);
    if (when < ttc) {
      ttc = when;
      threat = d;
    }
    if (along > 0 && ahead > -1 && when < CONTACT.gatherFor && d.chase.roll !== 2) {
      // He gathers for a man in his path or about to cross it.
      const rv2 = rvx * rvx + rvy * rvy;
      const tc = rv2 > 0.5 ? clamp(-(dx * rvx + dy * rvy) / rv2, 0, 1.2) : 0;
      const miss = Math.min(across - 0.25 * along, len(dx + rvx * tc, dy + rvy * tc));
      // (Less for a man level with him, whom he is turning upfield past.)
      const w = clamp((1 - when / CONTACT.gatherFor) * 1.6, 0, 1) * clamp((3 - miss) / 1.5, 0, 1) * clamp(front / 0.4, 0, 1) * clamp(0.4 + ahead / g, 0.4, 1);
      if (w > press) press = w;
    }
  }
  k.room = k.room < 0 ? room : k.room + (room - k.room) * Math.min(1, dt * 4);
  k.threat = threat ? threat.id : null;
  k.ttc = ttc;
  k.press += clamp(press - k.press, -2.5 * dt, 5 * dt);

  if (k.dodge !== null) {
    const o = state.byId[k.dodge];
    if (!o || !o.chase || o.chase.roll !== 2) k.dodge = null;
    else if (t - o.chase.ft > 0.3) {
      const dx = o.x - c.x;
      const dy = o.y - c.y;
      const g = len(dx, dy) || 1e-6;
      const closing = -(dx * (o.vx - c.vx) + dy * (o.vy - c.vy)) / g;
      if (g >= CONTACT.dive && (closing < 0.5 || t - o.chase.ft > 0.8)) {
        // Gone by him out of reach: a miss if he was near enough to try.
        if (g < 2.3) {
          missed(state, c, o);
          k.news = true;
        } else if (t - o.chase.ft > 0.9 || (closing < -2 && g > 3)) {
          o.chase.roll = 0;
          o.chase.kind = "";
          if (o.chase.passBy) o.chase.passBy = null;
          k.dodge = null;
        }
      } else if (t - o.chase.ft > 1.2) {
        missed(state, c, o);
        k.news = true;
      }
    }
  }
  const solid = trafficOn(state, c);
  if (solid && !out && k.dodge === null) {
    // Whoever else is about to arrive, so a move begins before he does.
    for (let i = 0; i < chasers.length; i++) {
      const d = chasers[i];
      if (d === threat || !d.chase || !free(d, t) || (d.chase.roll && t <= d.chase.until)) continue;
      const dx = d.x - c.x;
      const dy = d.y - c.y;
      if (dx > 4 || dx < -4 || dy > 4 || dy < -4) continue;
      const g = len(dx, dy) || 1e-6;
      const closing = -(dx * (d.vx - c.vx) + dy * (d.vy - c.vy)) / g;
      if (g < 4 && closing > 0.5 && (g - CONTACT.dive) / closing < TRAFFIC.settleAt * 0.7) {
        settle(state, c, k, d, chasers, false);
        if (k.dodge !== null) break;
      }
    }
  }
  if (threat && ttc < (solid ? TRAFFIC.settleAt : CONTACT.escapeAt) && !out && len(threat.x - c.x, threat.y - c.y) < (solid ? 5.5 : 4.5)) {
    const q = threat.chase;
    if (!q.roll || t > q.until) settle(state, c, k, threat, chasers, ttc < 0.1);
  }

  if (out) {
    run(c, out, 0.35 * dir, Math.max(4.5, v), a.lat * 1.3, 6, 4, dt);
    return;
  }
  if (k.cutter && threat && k.dodge === null && ttc < 1.7 && ttc > 0.7 && v > 3 && since > CONTACT.secure + 0.1 && t - k.cutT > CONTACT.cutGap) oneCut(state, c, k, threat, chasers, v);
  if (t >= k.lookT && since > 0.1) pickLane(state, c, k, chasers, v, since);
  // A wide lane is taken for a moment, then he bends back upfield.
  const wide = Math.abs(k.lane) - CONTACT.laneHold;
  if (wide > 0 && t - k.cutT > 0.35) k.lane -= Math.sign(k.lane) * Math.min(wide, CONTACT.laneBack * dt);

  const open = clamp((k.room - CONTACT.room[0]) / (CONTACT.room[1] - CONTACT.room[0]), 0, 1);
  const cruise = a.speed * Math.min(0.95, (lerp(CONTACT.carry, CONTACT.carryOpen, open) + k.legs) * boost);
  const move = k.move >= 0 && t < state.moves[k.move].t1 ? state.moves[k.move] : null;
  const dodging = k.dodge !== null;

  // Pace: through the catch he eases to what that catch keeps, then builds.
  const build = lerp(CONTACT.build, CONTACT.buildOpen, open * clamp((since - 0.2) / 0.6, 0, 1));
  let want;
  let acc = 6;
  if (move) k.pivot = false;
  if (k.pivot) {
    // Caught coming back toward his own goal: he plants and pivots upfield.
    if (since < 0.1) shift(c, c.vx * 0.8, c.vy * 0.8, 4, dt);
    else {
      const to = clamp(k.lane, -0.6, 0.6);
      shift(c, laneX(to) * CONTACT.startTo, laneY(to, dir) * CONTACT.startTo, v > 1.5 && c.vy * dir < 0 ? a.decel * 1.2 : CONTACT.start + 1.5, dt);
      if (c.vy * dir > 1.8 || since > 1.2) k.pivot = false;
    }
    k.pace = Math.max(speedOf(c), 2);
    return;
  }
  if (since < CONTACT.secure && k.v >= 3.2) {
    want = lerp(k.v, k.v * k.keep, since / CONTACT.secure);
    k.pace = want;
  } else if (k.pace < cruise) {
    acc = k.pace < CONTACT.startTo ? CONTACT.start : build;
    k.pace = Math.min(cruise, Math.max(k.pace, v) + acc * dt);
    want = k.pace;
    acc += 0.5;
  } else {
    // With grass ahead he holds the speed he has.
    k.pace = Math.max(cruise, k.pace - CONTACT.bleed * (1 - 0.7 * open) * dt);
    want = k.pace;
  }
  let dec = 3;
  let lat = a.lat * CONTACT.carryTurn;
  let tx = laneX(k.lane);
  let ty = laneY(k.lane, dir);
  if (move) {
    const s = t - move.t0;
    const u = s / (move.t1 - move.t0);
    const keep = move.kind === "cut" ? CONTACT.cutKeep : move.kind === "spin" ? CONTACT.escapeCost - 0.05 : move.kind === "stiff" ? 0.93 : CONTACT.escapeCost;
    // (A cut made while he is still building speed carries on building.)
    want = Math.max(move.kind === "cut" ? 3 : 4, (move.kind === "cut" ? Math.max(k.mv, k.pace - 0.3) : k.mv) * lerp(keep, 1, clamp((u - 0.6) * 2.5, 0, 1)));
    dec = 5;
    acc = 4;
    if (move.kind !== "cut") k.pace = Math.min(k.pace, Math.max(v, 4) + 0.3);
    lat = a.lat * CONTACT.cutTurn;
    if (move.kind === "juke" || move.kind === "spin") {
      // One hard push across, then back upfield.
      const swing = k.tight ? 0.2 : move.kind === "juke" ? 0.9 : 0.7;
      if (s < 0.3) {
        tx = cos(k.mh + move.side * swing);
        ty = sin(k.mh + move.side * swing);
        // Never back toward his own goal.
        if (ty * dir < 0.15) ty = 0.15 * dir;
      }
      lat = a.lat * CONTACT.cutTurn * 1.5;
    } else if (move.kind === "stiff") lat = a.lat;
  }
  if (k.press > 0.01 && !dodging && want > k.meet) {
    // He gathers to meet the tackler (less so with the ball just caught).
    const w = k.press * clamp(0.4 + since, 0, 1) * (move ? 0.35 : 1);
    want = lerp(want, k.meet, w);
    dec = a.decel * 0.95;
  }
  if (dodging) want = Math.max(want, 4);
  if (v < k.pace - 1 && since > CONTACT.secure && !move) k.pace = v + 1;

  // Heading. Running at the sideline, he turns up in time to stay in.
  const edge = Math.min(c.x, FIELD_WIDTH - c.x);
  const outward = c.x < FIELD_WIDTH / 2 ? -1 : 1;
  const vout = Math.max(0, c.vx * outward);
  const need = (vout * vout) / (2 * a.lat) + 1.2;
  if (edge < 4 && tx * outward > 0) tx *= clamp((edge - 1.8) / 2.2, 0, 1);
  if (edge < 1.8) tx = -outward * Math.max(tx * -outward, 0.12);
  if (k.v >= CONTACT.stride && since < CONTACT.ease && v > 1.6 && !move) {
    // Holding his line through the catch, then curving round.
    const cur = atan2(c.vy, c.vx);
    const diff = angleDiff(cur, atan2(ty, tx));
    const w = clamp((since - CONTACT.secure * 0.6) / (CONTACT.ease - CONTACT.secure * 0.6), 0, 1);
    // Well off his lane, he comes round harder once it is secure.
    if (Math.abs(diff) > 1.9 && since > CONTACT.secure * 0.7) lat = a.lat * 1.3;
    else {
      let bend = lerp(k.bend, 1.4, w * w);
      // Caught running across the field, he starts round sooner.
      if (Math.abs(diff) > CONTACT.across) bend = Math.max(bend, Math.min(12 / Math.max(v, 2.5), lerp(k.bend, CONTACT.acrossBend, clamp((since - 0.25) / 0.4, 0, 1))));
      if (vout > 1) bend = Math.max(bend, clamp((need + 2.5 - edge) / 2.5, 0, 1) * 2);
      const to = cur + clamp(diff, -0.5, 0.5);
      tx = cos(to);
      ty = sin(to);
      lat = bend * Math.max(v, 2.5);
    }
  } else if (vout > 1 && edge < need + 0.5) lat = Math.max(lat, a.lat * 1.3);
  else if (!move && v > 1.6 && (hx * tx + hy * ty) < cos(CONTACT.across)) lat = Math.max(lat, Math.min(12, a.lat * 1.1));
  if (solid) {
    const B = bendRound(state, c, k, tx, ty, v, dt, BEND);
    if (B.on) {
      tx = B.x;
      ty = B.y;
      lat = Math.max(lat, a.lat * CONTACT.carryTurn * TRAFFIC.turn);
    }
    if (B.pace < 1 && !dodging) {
      want = Math.min(want, Math.max(3, want * B.pace));
      dec = Math.max(dec, 6);
    }
  }
  run(c, tx, ty, want, lat, acc, dec, dt);
}
const BEND = { x: 0, y: 0, on: false, pace: 1 };
const AIM = { x: 0, y: 0 };

// Seconds for a pursuer at speed s to meet a carrier at (rx, ry) moving
// (vx, vy), or -1.
function meetTime(rx, ry, vx, vy, s) {
  const a = vx * vx + vy * vy - s * s;
  const b = 2 * (rx * vx + ry * vy);
  const c = rx * rx + ry * ry;
  if (Math.abs(a) < 1e-6) return b < 0 ? -c / b : -1;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return -1;
  const q = Math.sqrt(disc);
  const t1 = (-b - q) / (2 * a);
  const t2 = (-b + q) / (2 * a);
  const lo = Math.min(t1, t2);
  const hi = Math.max(t1, t2);
  return lo > 0 ? lo : hi > 0 ? hi : -1;
}

function endBreak(state, d) {
  if (d.gathering == null) return;
  const b = state.breakdowns[d.gathering];
  if (b && b.t1 > state.t) b.t1 = Math.max(state.t, b.t0 + 0.15);
  d.gathering = null;
}

// One step of a pursuer. He picks his own angle; (tx, ty) is kept for
// callers that name one.
export function chaseStep(state, d, c, tx, ty, dt) {
  const k = c.carry || startCarry(state, c);
  const q = d.chase;
  if (!q) return steer(d, c.x, c.y, dt, { arrive: false });
  const a = d.attrs;
  const t = state.t;
  const dir = k.dir;
  const dx = c.x - d.x;
  const dy = c.y - d.y;
  const g = len(dx, dy) || 1e-6;
  const ux = dx / g;
  const uy = dy / g;
  const v = speedOf(c);
  const since = t - k.t0;
  if (q.roll === 1 && t > q.until) q.roll = 0;

  // Beaten by a move: he lunges where the carrier was headed.
  if (q.roll === 2) {
    if (q.passBy && passStep(state, d, c, dt)) return;
    const s = t - q.ft + 0.15;
    let fx = q.fx + q.fvx * s - d.x;
    let fy = q.fy + q.fvy * s - d.y;
    if (q.kind === "stiff" || q.kind === "spin") {
      fx = dx + c.vx * 0.1;
      fy = dy + c.vy * 0.1;
    } else {
      // Still well off, he closes first and bites late.
      const w = clamp(0.6 + (g - 1.5) * 0.3, 0.6, 1);
      fx = lerp(fx, dx + c.vx * 0.15, w);
      fy = lerp(fy, dy + c.vy * 0.15, w);
    }
    const fl = len(fx, fy) || 1;
    const sp = clamp(fl * 3 + v * 0.5, 4, 7);
    let wx = (fx / fl) * sp;
    let wy = (fy / fl) * sp;
    if (g < 1.3) {
      // At arm's length he is held off and slides by.
      const into = (wx - c.vx) * ux + (wy - c.vy) * uy - (g - 0.8) * 6;
      if (into > 0) {
        wx -= ux * into;
        wy -= uy * into;
      }
    }
    shift(d, wx, wy, a.decel * (g < 1.3 ? 2 : 1.2), dt);
    d.faceTarget = { x: c.x, y: c.y };
    return;
  }

  const away = clamp((since - CONTACT.away[0]) / (CONTACT.away[1] - CONTACT.away[0]), 0, 1);
  const far = clamp((g - 5) / (CONTACT.far - 5), 0, 1);
  const first = q.rank < CONTACT.hard;
  const second = q.rank < CONTACT.hard + 1;
  let share = first ? CONTACT.chaseHard : lerp(CONTACT.chase, CONTACT.chaseFar, far);
  if (second) share = lerp(share, CONTACT.chaseAway, away);
  let cruise = a.speed * Math.min(0.97, share + q.pace);
  const solid = k.own && trafficOn(state, c);

  // Where the carrier is going: pursuers expect him to come upfield.
  const w = CONTACT.foresee * clamp((g - 2) / 8, 0, 1);
  const up = clamp(Math.max(v, k.pace), 3.5, 6.5);
  const pvx = lerp(c.vx, laneX(k.lane) * up * 0.6, w);
  const pvy = lerp(c.vy, Math.max(c.vy * dir, up * 0.8) * dir, w);
  const dv = speedOf(d);
  const eff = lerp(Math.max(3, d.vx * ux + d.vy * uy), cruise, 0.75);
  let ti = meetTime(dx, dy, pvx, pvy, eff);
  if (ti < 0 || ti > 5) {
    // He can't get there at this pace: the nearest open up.
    if (second) cruise = Math.max(cruise, a.speed * lerp(CONTACT.chaseHard + 0.06, CONTACT.chaseAway, away));
    ti = meetTime(dx, dy, pvx, pvy, Math.max(cruise, len(pvx, pvy) + 1));
    if (ti < 0) ti = clamp(g / 6, 0.5, 3);
  }
  ti = Math.min(ti, 4) * CONTACT.lead;
  const mx = clamp(c.x + pvx * ti, 0.5, FIELD_WIDTH - 0.5);
  const my = dir > 0 ? Math.min(c.y + pvy * ti, GOAL_OPP + 1) : Math.max(c.y + pvy * ti, -1);

  const into = -(c.vx * ux + c.vy * uy); // carrier's speed toward him
  const closing = into + d.vx * ux + d.vy * uy;
  const gap = Math.max(0, g - CONTACT.reach);
  const when = gap / Math.max(closing, into + 1.5, 2.5);
  const hx = v > 1 ? c.vx / v : 0;
  const hy = v > 1 ? c.vy / v : dir;
  const front = -(ux * hx + uy * hy); // 1: straight in the carrier's way

  q.near = g < 2.8 || (when < CONTACT.controlFor + (q.near ? 0.25 : 0) && g < 9 && into > -1.5);
  // Trailing a fast man, he runs him down.
  if (into < -3 && g > 2) q.near = false;
  if (q.near) {
    if (front > 0.2 && d.gathering == null && when < CONTACT.breakShow && when > 0.1 && state.breakdowns.length < 40) {
      d.gathering = state.breakdowns.length;
      state.breakdowns.push({ id: d.id, t0: t, t1: t + CONTACT.breakFor });
    }
    if (d.gathering != null) {
      const b = state.breakdowns[d.gathering];
      if (b.t1 < t) b.t1 = t;
      if (front < 0) endBreak(state, d);
    }
    // Under control: go with the carrier and take away the gap at a
    // closing speed he can make the tackle at. From the side he attacks it.
    const side = clamp(1 - front, 0, 1);
    const rate = (CONTACT.close + CONTACT.closeSide * side + CONTACT.closeFar * gap) * q.close;
    // Split along the line between them and across it.
    const nx = -uy;
    const ny = ux;
    let wn = rate - into;
    let wt = c.vx * nx + c.vy * ny;
    // He gives only a little ground.
    if (wn < -CONTACT.give) wn = -CONTACT.give;
    // A touch of lead upfield so he is met from the front.
    wt += ny * dir * 0.8 * clamp(gap / 2, 0, 1);
    const cap = Math.max(cruise, Math.min(a.speed * 0.95, v + 2.5));
    wn = Math.min(wn, cap);
    const left = Math.sqrt(Math.max(0, cap * cap - wn * wn));
    wt = clamp(wt, -left, left);
    const wx = ux * wn + nx * wt;
    const wy = uy * wn + ny * wt;
    d.faceTarget = front > 0 && len(wx, wy) < 4.5 ? { x: c.x, y: c.y } : null;
    feet(d, wx, wy, a.decel * CONTACT.plant, dt);
    return;
  }
  if (d.gathering != null && g > 4) endBreak(state, d);
  d.faceTarget = null;
  let want = cruise;
  if (front > 0.3) {
    // In his way further off: arrive under control.
    const room = gap * clamp(1 - into / Math.max(closing, into + 2, 3), 0.4, 1);
    const arrive = Math.max(2, CONTACT.close - into * 0.4);
    want = Math.min(want, Math.sqrt(arrive * arrive + 2 * a.decel * 0.9 * room));
  }
  if (into < -2 && (second || g < 8)) want = Math.max(want, Math.min(a.speed * 0.93, -into + 1.6));
  let gx = mx - d.x;
  let gy = my - d.y;
  if (solid) {
    fanAim(state, d, c, k, mx, my, g, AIM);
    gx = AIM.x - d.x;
    gy = AIM.y - d.y;
  }
  const gl = len(gx, gy) || 1;
  gx /= gl;
  gy /= gl;
  if (trailOff(state, d, c, gx, gy, want, dt)) return;
  // Caught going the other way, he plants and comes back.
  if (dv > 1.6 && (d.vx * gx + d.vy * gy) / dv < 0.2) {
    shift(d, gx * want, gy * want, a.decel * CONTACT.plant, dt);
    return;
  }
  go(d, gx, gy, want, a.speed, dt, 1, 1);
}

// A man on the ground after a miss.
export function downStep(state, d, dt) {
  d.down = Math.max(0, d.down - dt);
  const c = state.carrier && state.byId[state.carrier];
  if (c && c !== d) {
    if (d.chase && d.chase.passBy && slideBy(state, d, c, dt)) return;
    const dx = d.x - c.x;
    const dy = d.y - c.y;
    const g = len(dx, dy);
    if (g > 0.01 && g < 0.9) {
      // Pushed off the man who got away.
      shift(d, (dx / g) * 2.5, (dy / g) * 2.5, 14, dt);
      return;
    }
  }
  shift(d, 0, 0, 7, dt);
}

// Whether this pursuer gets his hands on the carrier now: 0 no, 1 made,
// 2 missed.
export function tryTackle(state, c, d) {
  const k = c.carry;
  const q = d.chase;
  if (!k || !q) return 0;
  if (k.news) {
    k.news = false;
    return 2;
  }
  // A stride from the goal line his momentum takes him in.
  const togo = k.dir > 0 ? GOAL_OPP - c.y : c.y;
  if (c.vy * k.dir > 1 && togo < Math.min(CONTACT.lean, 0.15 + c.vy * k.dir * 0.1)) return 0;
  const dx = c.x - d.x;
  const dy = c.y - d.y;
  const g = len(dx, dy) || 1e-6;
  const t = state.t;
  const closing = -((c.vx - d.vx) * dx + (c.vy - d.vy) * dy) / g;
  if (q.roll === 1 && t > q.until) q.roll = 0;
  if (d.blockedUntil > t) {
    if (g > 0.8 || d.tackleCd > t) return 0;
    d.tackleCd = t + 0.8;
    return dice(state, `arm:${k.rolls++}`).chance(0.5) ? 1 : 0;
  }
  if (q.roll === 2) {
    if (q.passBy && !q.passBy.done) {
      if (!passDue(state, c, d, g, closing)) return 0;
      missed(state, c, d);
      return 2;
    }
    // He has gone by, or run through the arms.
    const contact = q.kind === "stiff" || q.kind === "spin";
    if (g < (contact ? 1.25 : 1.4) || (closing < 0.5 && t - q.ft > 0.15) || t - q.ft > 0.7) {
      missed(state, c, d);
      return 2;
    }
    return 0;
  }
  if (g >= CONTACT.reach && !k.own) {
    // (A carry another module steers: an arm tackle from a man who can't close.)
    if (g >= CONTACT.dive || closing > -0.5 / g || speedOf(d) <= 5 || d.tackleCd > t) return 0;
    d.tackleCd = t + 0.7;
    if (dice(state, `dive:${k.rolls++}`).chance(clamp(0.46 - (g - 1.2) * 0.3, 0.3, 0.5))) return 1;
    missed(state, c, d);
    return 2;
  }
  if (g >= CONTACT.reach) {
    // Beaten or being run past, he leaves his feet.
    if (g >= CONTACT.dive || t - k.t0 < 0.4 || closing > 1.2 || speedOf(d) < 3.5) return 0;
    if (-(dx * c.vx + dy * c.vy) > 0.5 * g * speedOf(c)) return 0;
  }
  // Already past each other and pulling apart, he gets no hold.
  if (k.own && closing < -CONTACT.slip) return 0;
  if (!q.roll) {
    if (!k.own) {
      // (A carry another module steers.)
      q.until = t + 1.5;
      q.roll = 1;
      if (dice(state, `escape:${k.rolls++}`).chance(escapeOdds(state, c, k, d, chasersOf(state, c)))) {
        missed(state, c, d);
        return 2;
      }
      return 1;
    }
    settle(state, c, k, d, chasersOf(state, c), true);
    if (q.roll === 2) return 0;
  }
  return 1;
}

export function missed(state, c, d, begun) {
  const k = c.carry;
  const q = d.chase;
  let kind = (q && q.kind) || begun;
  if (!kind) {
    const v = len(c.vx, c.vy);
    const hx = v > 0.5 ? c.vx : cos(c.facing);
    const hy = v > 0.5 ? c.vy : sin(c.facing);
    const side = hx * (d.y - c.y) - hy * (d.x - c.x) > 0 ? -1 : 1;
    const g = dice(state, `miss:${state.misses.length}`);
    kind = side < 0 && g.chance(CONTACT.stiff) ? "stiff" : g.pick(["juke", "juke", "spin", "cut"]);
    state.moves.push({ id: c.id, kind, side, t0: state.t, t1: state.t + 0.5 });
  }
  const down = CONTACT.missDown * (CONTACT.missDownBy[kind] || 1);
  d.down = down;
  endBreak(state, d);
  d.faceTarget = null;
  if (q) {
    if (q.passBy) endPass(state, d);
    q.roll = 0;
    q.kind = "";
    q.near = false;
  }
  if (k) {
    k.escapes++;
    k.dodge = null;
    k.press = 0;
    k.rankT = 0;
    k.lookT = Math.max(k.lookT, state.t + 0.4);
  }
  state.misses.push({ id: d.id, carrier: c.id, t0: state.t, t1: state.t + down, kind });
}

// The sideline: a carrier running along it with a pursuer on his inside hip
// is forced out.
export function forcedOut(state, c) {
  const edge = c.x < 3 ? -1 : c.x > FIELD_WIDTH - 3 ? 1 : 0;
  if (!edge) return null;
  const k = c.carry;
  if (k && state.t - k.t0 < 0.25) return null;
  for (const d of state.defense) {
    if (!free(d, state.t) || (d.chase && d.chase.roll === 2)) continue;
    if (d.rush && d.rush.phase === "engaged" && state.ball.releaseT != null && state.t < state.ball.releaseT + 0.7) continue;
    if ((c.x - d.x) * edge < 0.4 || len(d.x - c.x, d.y - c.y) > 2.2) continue;
    // Only from beside or behind him.
    if (d.y - c.y > 1.2) continue;
    return d;
  }
  return null;
}

// ------------------------------------------------------------ the tackle

// Contact is made. `end` is what engine.js needs to finish the play.
export function startTackle(state, c, by, end, sack = false) {
  const g = dice(state, "tackle");
  const t = state.t;
  const v = speedOf(c);
  const dir = c.side === "O" ? 1 : -1;
  const head = v > 0.8 ? atan2(c.vy, c.vx) : (dir * Math.PI) / 2;
  const angle = angleDiff(head, atan2(by.y - c.y, by.x - c.x));
  const abs = Math.abs(angle);
  const from = abs < 1 ? "front" : abs > 2.2 ? "behind" : "side";
  const close = hypot(c.vx - by.vx, c.vy - by.vy);
  const gap = hypot(by.x - c.x, by.y - c.y);
  const chasers = chasersOf(state, c);
  const scripted = end === true;
  const runner = !!c.carry;
  const mine = runner && c.carry.own;

  // Who else gets there in time to share it.
  const joiners = [];
  const cands = [];
  for (const d of chasers) {
    if (d === by || d === c) continue;
    endBreak(state, d);
    if (!free(d, t)) continue;
    const o = len(d.x - c.x, d.y - c.y);
    if (o < CONTACT.helpFrom) cands.push({ id: d.id, o });
  }
  cands.sort((p, q) => p.o - q.o);
  const most = scripted ? 2 : g.chance(0.4) ? 2 : 1;
  const share = scripted ? 1 : CONTACT.helpShare * (sack ? 0.25 : runner ? 1 : 0.7);
  let sure = false;
  for (const o of cands) {
    if (joiners.length >= most) break;
    if (g.chance(share * clamp(1.3 - o.o / CONTACT.helpFrom, 0.2, 1))) {
      joiners.push(o.id);
      if (!sure && helpTime(c, state.byId[o.id], scripted ? 0.45 : 0.9) < (scripted ? CONTACT.helpBy * 0.7 : CONTACT.helpBy)) sure = true;
    }
  }
  endBreak(state, by);

  let kind = "wrap";
  const u1 = g.next();
  if (sack) kind = "sack";
  else if (gap > CONTACT.reach + 0.05 && !scripted) kind = "dive";
  else if (abs > 1.9 && v > 3 && u1 < (mine ? CONTACT.ownDrag : CONTACT.drag)) kind = "drag";
  else if (abs < 0.8 && u1 < (mine ? CONTACT.ownHit : CONTACT.hit) + (close > 6 ? 0.15 : 0)) kind = "hit";
  else if (abs >= 1.3 && abs <= 1.9 && v > 3.5 && u1 > 0.78) kind = "drag";
  else if (joiners.length && (joiners.length > 1 || cands[0].o < 2.5 || g.chance(0.5)) && sure) kind = "gang";
  else if (abs >= 0.8 && abs <= 1.9 && g.chance(CONTACT.lowCut)) kind = "dive";

  const K = CONTACT.kinds[kind];
  const u = clamp(0.5 + tri(g) * 0.75, 0, 1);
  const w = clamp(0.5 + (u - 0.5) * 0.5 + tri(g) * 0.6, 0, 1);
  let dur = lerp(K.dur[0], K.dur[1], u);
  let gain = lerp(K.gain[0], K.gain[1], w);

  // The way he is carried.
  const hx = cos(head);
  const hy = sin(head);
  const px = (c.x - by.x) / (gap || 1); // away from the tackler
  const py = (c.y - by.y) / (gap || 1);
  let mx;
  let my;
  let fall = "forward";
  if (sack) {
    mx = px * gain + c.vx * dur * 0.35;
    my = py * gain + c.vy * dur * 0.35;
    fall = "back";
  } else if (kind === "hit") {
    // Driven back off the hit, or stood up.
    mx = px * 0.4 * Math.abs(gain) + c.vx * 0.12;
    my = dir * gain;
    // A fast man still carries on a little.
    const on = Math.max(0, v - 4.5) * 0.3;
    mx += (c.vx / (v || 1)) * on;
    my += (c.vy / (v || 1)) * on;
    fall = "back";
  } else {
    // On along his run and downfield, pushed a little off the tackler's side.
    const push = from === "behind" ? 0.04 : kind === "drag" ? 0.06 : 0.12;
    const own = clamp(v / 3, 0.3, 1.6);
    let ax = hx * own + px * push;
    let ay = hy * own + dir * Math.max(0.2, 0.8 - 0.4 * own) + py * push * 0.5;
    if (ay * dir < 0.45) ay = 0.45 * dir;
    const l = len(ax, ay) || 1;
    ax /= l;
    ay /= l;
    // How far his own momentum takes him, and how long that lasts.
    const al = Math.max(0, c.vx * ax + c.vy * ay);
    const pace = Math.max(al, CONTACT.churn);
    const ratio = lerp(K.keep[0], K.keep[1], w);
    gain = lerp(gain, Math.min(pace, 6.5) * dur * ratio, CONTACT.momentum) * CONTACT.gainScale * (mine ? CONTACT.ownGain : 1);
    if (from === "behind") gain *= 1.2;
    if (al > 1.5) {
      dur = clamp(gain / (al * ratio), Math.max(K.dur[0], dur - 0.1), Math.min(K.dur[1], dur + 0.1));
      gain = clamp(gain, Math.min(al, 7) * dur * 0.3, Math.max(al * dur * 0.85, CONTACT.churn * dur * 0.7));
    } else if (!scripted) gain = Math.min(gain, CONTACT.churn * dur * 0.7);
    if (!scripted) {
      const was = gain;
      if (kind === "drag") {
        // Pressed evenly into the room left, so long drags still differ.
        const [lo, hi] = CONTACT.dragMost;
        if (gain > lo) gain = Math.min(hi, lo + ((gain - lo) * (hi - lo)) / (CONTACT.dragFrom - lo));
      } else gain = easeIn(gain, CONTACT.pathMost);
      if (from === "front") {
        gain = easeIn(gain, CONTACT.frontPath);
        if (ay * dir > 0.3) gain = easeIn(gain * ay * dir, CONTACT.frontMost) / (ay * dir);
      }
      // Held shorter, he goes down a little sooner.
      if (gain < was) dur = Math.max(K.dur[0], dur * (0.5 + (0.5 * gain) / was));
    }
    mx = ax * gain;
    my = ay * gain;
    if (from === "side") fall = abs > 1.9 || g.chance(0.2) ? "forward" : g.chance(0.85) ? "side" : "back";
    else if (from === "front") fall = kind === "dive" || g.chance(0.45) ? "forward" : g.chance(0.45) ? "side" : "back";
  }
  // Met going opposite ways (as at the catch), the two share their momentum.
  const cross = close > 4 && c.vx * by.vx + c.vy * by.vy < 0;
  if (cross && !sack && !scripted && kind !== "hit") {
    const w = clamp((close - 4) / 4, 0, 0.7);
    mx = lerp(mx, (c.vx + by.vx) * 0.5 * dur * 0.6, w);
    my = lerp(my, (c.vy + by.vy) * 0.5 * dur * 0.6 + dir * 0.4, w);
    let cut = 1;
    const l = len(mx, my);
    const top = from === "front" ? CONTACT.frontPath[1] : CONTACT.pathMost[1];
    if (l > top) cut = top / l;
    if (from === "front" && my * dir * cut > CONTACT.frontMost[1]) cut = CONTACT.frontMost[1] / (my * dir);
    mx *= cut;
    my *= cut;
  }
  // Stopped at the goal line, he goes down there and doesn't slide along it.
  const left = dir > 0 ? GOAL_OPP - 0.1 - c.y : c.y - 0.1;
  if (!sack && !scripted && my * dir > Math.max(0, left) && my * dir > 0) {
    const part = clamp(left / (my * dir), 0, 1);
    mx *= Math.max(part, 0.3);
    my *= part;
    dur = lerp(Math.min(dur, 0.5), dur, part);
  }
  const sx = clamp(c.x + mx, Math.min(c.x, 0.3), Math.max(c.x, FIELD_WIDTH - 0.3));
  let sy = c.y + my;
  if (sack) {
    sy = Math.min(sy, Math.max(c.y, state.los - 0.2));
    if (c.y > 0 && sy < 0.1) sy = Math.min(c.y, 0.1);
  } else if (dir > 0) {
    if (sy >= GOAL_OPP) sy = Math.max(c.y, GOAL_OPP - 0.1);
    // Never driven back into his own end zone.
    if (c.y > 0 && sy < 0.1) sy = Math.min(c.y, 0.1);
  } else {
    if (sy <= 0) sy = Math.min(c.y, 0.1);
    if (c.y < GOAL_OPP && sy > GOAL_OPP - 0.1) sy = Math.max(c.y, GOAL_OPP - 0.1);
  }
  sy = clamp(sy, Math.min(c.y, END_LINE_OWN + 0.5), Math.max(c.y, END_LINE_OPP - 0.5));

  if (runner && c.carry.move >= 0 && state.moves[c.carry.move].t1 > t) state.moves[c.carry.move].t1 = t;
  state.tackle = {
    t0: t, t1: t + dur, fallT: t + Math.max(0.1, dur - K.fall),
    carrier: c.id, by: by.id, helpers: [], kind, from, angle, close,
    at: { x: c.x, y: c.y }, spot: { x: sx, y: sy }, stage: "drive", fall,
    hit: { cvx: c.vx, cvy: c.vy, dvx: by.vx, dvy: by.vy, facing: c.facing },
  };
  const h0 = holdOn(c, by, head);
  h0.g0 = gap;
  if (gap < CONTACT.apart * 0.6 && !h0.hard) {
    // In the same spot: he holds from the side the carrier is pushed off.
    // (Met hard, he keeps to the side he came from.)
    const ml = len(sx - c.x, sy - c.y);
    if (ml > 0.1) {
      h0.ox = (-(sx - c.x) / ml) * 0.2;
      h0.oy = (-(sy - c.y) / ml) * 0.2;
    }
    sideOf(h0);
    h0.lost = true;
  }
  state.struggle = { end, holds: [h0], joiners, ready: false, face: c.facing, steady: sack || fall === "back" };
  c.faceTarget = state.struggle.steady ? { x: c.x + cos(c.facing) * 5, y: c.y + sin(c.facing) * 5 } : null;
  by.faceTarget = { x: c.x, y: c.y };
  untie(state, by);
  return state.tackle;
}

// Beyond lim[0], x is eased in so that it stays under lim[1].
function easeIn(x, lim) {
  const over = x - lim[0];
  if (over <= 0) return x;
  const w = lim[1] - lim[0];
  return lim[0] + (w * over) / (w + over);
}

// About how long a second man takes to get hold of the carrier, played out
// as struggleStep brings him in while the carrier slows over `span` seconds.
function helpTime(c, d, span) {
  let ox = d.x - c.x;
  let oy = d.y - c.y;
  let vx = d.vx;
  let vy = d.vy;
  const h = 0.05;
  let t = 0;
  for (; t < CONTACT.helpBy; t += h) {
    const o = len(ox, oy) || 1e-6;
    if (o < CONTACT.help) break;
    const k = Math.max(0, 1 - t / span);
    const cx = c.vx * k;
    const cy = c.vy * k;
    const sp = clamp(2.5 + o * 0.8, 3, 6.5);
    let ex = cx - (ox / o) * sp - vx;
    let ey = cy - (oy / o) * sp - vy;
    const e = len(ex, ey);
    const lim = CONTACT.helpAcc * h;
    if (e > lim) {
      ex *= lim / e;
      ey *= lim / e;
    }
    vx += ex;
    vy += ey;
    ox += (vx - cx) * h;
    oy += (vy - cy) * h;
  }
  return t;
}

// Where a tackler holds on. Met in the same spot, he holds from the side
// he came from, or from in front.
function holdOn(c, d, head) {
  let ox = d.x - c.x;
  let oy = d.y - c.y;
  if (len(ox, oy) < 0.15) {
    const sp = len(d.vx, d.vy);
    ox = sp > 1 ? -d.vx / sp : cos(head);
    oy = sp > 1 ? -d.vy / sp : sin(head);
    ox *= 0.2;
    oy *= 0.2;
  }
  const g = len(d.x - c.x, d.y - c.y);
  const h = { id: d.id, ox, oy, v: len(d.vx, d.vy), sx: 0, sy: 0, hard: false, swing: CONTACT.swing, lost: g < 0.15 };
  sideOf(h);
  // Met harder than their bodies can softly take: the hit is taken up at
  // once and he stays close to the side he came from.
  const rush = -((d.vx - c.vx) * h.sx + (d.vy - c.vy) * h.sy);
  if (g >= 0.15 && rush > CONTACT.crashAt && (rush * rush) / (2 * Math.max(0.05, g - CONTACT.core)) > CONTACT.crash) {
    h.hard = true;
    h.swing = CONTACT.swingHit;
  }
  return h;
}

// A second man takes hold round the carrier from the men already on him.
function spreadHold(state, S, c, d, h) {
  const a0 = atan2(h.oy, h.ox);
  const l = len(h.ox, h.oy);
  // The nearest place round him clear of where each of them is or is going.
  const clear = (a) => {
    let m = 9;
    for (const q of S.holds) {
      const o = state.byId[q.id];
      const now = atan2(o.y - c.y + (o.vy - c.vy) * 0.15, o.x - c.x + (o.vx - c.vx) * 0.15);
      m = Math.min(m, Math.abs(angleDiff(now, a)), Math.abs(angleDiff(atan2(q.oy, q.ox), a)));
    }
    return m;
  };
  let a = a0;
  let best = clear(a0);
  if (best < CONTACT.helpSpread) {
    // To the side he is moving round him, other things equal.
    const s = (d.x - c.x) * (d.vy - c.vy) - (d.y - c.y) * (d.vx - c.vx) < 0 ? -1 : 1;
    for (let i = 1; i <= 12 && best < CONTACT.helpSpread; i++) {
      for (const sg of [s, -s]) {
        const b = a0 + sg * i * 0.25;
        const m = clear(b);
        if (m > best && best < CONTACT.helpSpread) {
          best = m;
          a = b;
        }
      }
    }
  }
  if (a === a0) return;
  h.ox = cos(a) * l;
  h.oy = sin(a) * l;
  h.spread = true;
  // He is free to go round to it.
  h.hard = false;
  h.swing = CONTACT.swing;
  sideOf(h);
  h.lost = true;
}

function sideOf(h) {
  const l = len(h.ox, h.oy) || 1;
  h.sx = h.ox / l;
  h.sy = h.oy / l;
}

function struck(h, g, along) {
  h.hard = true;
  h.swing = Math.max(h.swing, Math.min(CONTACT.swingHit, g > 0.2 ? along / g : 1));
}

// However fast the two met, a tackler never goes through the man he holds
// and stays on the side of him he came from. It acts only where the softer
// hold in struggleStep would fail.
function keepSide(c, d, h, dt) {
  const ox = d.x - c.x;
  const oy = d.y - c.y;
  const g = len(ox, oy);
  let rx = d.vx - c.vx;
  let ry = d.vy - c.vy;
  let hit = false;
  const along = ox * h.sx + oy * h.sy;
  const across = h.sx * oy - h.sy * ox;
  const inside = g > 0.2 && along >= 0;
  const bx = inside ? ox / g : h.sx;
  const by = inside ? oy / g : h.sy;
  const room = ox * bx + oy * by;
  const out = rx * bx + ry * by;
  // (Already nearer than that, he comes no nearer.)
  const give = Math.max(0, room - CONTACT.core);
  const least = -Math.min(give / dt, Math.sqrt(2 * CONTACT.crash * give));
  if (!h.hard && out < least && -out > CONTACT.crashAt * 0.7 && room >= 0.15) struck(h, g, along);
  if (h.hard && out < least) {
    rx += bx * (least - out);
    ry += by * (least - out);
    hit = true;
  }
  // The edge of his side, on the hand he is swinging to.
  const k = h.swing;
  const w = Math.sqrt(1 - k * k);
  const turn = across + (h.sx * ry - h.sy * rx) * dt >= 0 ? 1 : -1;
  const mx = w * h.sx + turn * k * h.sy; // inward from that edge
  const my = w * h.sy - turn * k * h.sx;
  const off = ox * mx + oy * my;
  const into = rx * mx + ry * my;
  // Met on the same spot, he is held to his side once he is out on it.
  if (h.lost && g > 0.3 && off > (h.spread ? 0.3 : 0)) h.lost = false;
  if (!h.lost) {
    const left = Math.max(0, off);
    const lim = -Math.min(left / dt, Math.sqrt(2 * CONTACT.crash * left));
    if (into < lim) {
      rx += mx * (lim - into);
      ry += my * (lim - into);
      hit = true;
      if (!h.hard && lim - into > CONTACT.body * dt) struck(h, g, along);
    }
  }
  if (!hit) return;
  d.vx = c.vx + rx;
  d.vy = c.vy + ry;
}

// The block is over for a rusher who comes to the pile.
function letGo(state, d) {
  const rs = d.rush;
  if (!rs || rs.phase !== "engaged") return;
  rs.phase = "free";
  if (rs.engaged) rs.engaged = false;
  if (rs.shedAt != null && rs.shedAt > state.t) rs.shedAt = null;
  if (rs.held >= 0 && state.blocks && state.blocks[rs.held]) {
    if (state.blocks[rs.held].t1 === null) state.blocks[rs.held].t1 = state.t;
    rs.held = -1;
  }
  const b = rs.blockerId ? state.byId[rs.blockerId] : null;
  if (b && b.block) b.block.engaged = false;
}

// Every block a man in the tackle was part of, on either side of it, is over.
function untie(state, p) {
  letGo(state, p);
  if (state.blocks) for (const r of state.blocks) if (r.t1 === null && (r.on === p.id || r.by === p.id)) r.t1 = state.t;
  for (const d of state.defense) if (d.rush && d.rush.blockerId === p.id) letGo(state, d);
  for (const o of state.offense) {
    const k = o.block;
    if (k && k.engaged && (o === p || k.rusherId === p.id)) k.engaged = false;
    // (The second man of a double team, and screen blocks.)
    if (k && k.dbl && (o === p || k.dbl === p.id)) {
      const r = state.byId[k.dbl];
      if (r && r.rush && r.rush.dbl === o.id) r.rush.dbl = null;
      k.dbl = null;
      k.dblI = -1;
    }
    const sb = o.screenBlock;
    if (sb && sb.engaged && (o === p || sb.engaged === p.id)) {
      const d = state.byId[sb.engaged];
      if (d && d.heldBy === o.id) d.heldBy = null;
      sb.engaged = null;
    }
  }
}

const blocking = (p) => p.pos === "OL" || !!p.block || !!p.screenBlock || p.status === "blocking";

// A blocker pulls up once the tackle is made, to be nearly still by the
// time the carrier is down.
function pullUp(p, left, dt) {
  const own = p.attrs.decel || 5;
  shift(p, 0, 0, clamp(len(p.vx, p.vy) / Math.max(0.2, left), own, Math.max(own, CONTACT.pullUp)), dt);
}

const pw = (x, n) => (x <= 0 ? 0 : exp(n * log(x)));
const HOLD = 0.78; // most of his speed he averages while only slowing

// Seconds' worth of his first speed covered by u. Up to half of it he slows
// as (1 - u)^n; beyond that he keeps his feet and slows as 1 - u^n.
function coast(S, u) {
  if (S.held) return S.span * (u - pw(u, S.n + 1) / (S.n + 1));
  return (S.span * (1 - pw(1 - u, S.n + 1))) / (S.n + 1);
}

// Fit the path to the spot on the first step, since a caller may move it.
// His momentum carries him and dies away; what it can't cover is driven.
function fitPath(state, T, S, c, dt) {
  S.ready = true;
  S.x0 = c.x;
  S.y0 = c.y;
  S.s0 = state.t - dt;
  let span = Math.max(0.2, T.t1 - S.s0);
  const mx = T.spot.x - c.x;
  const my = T.spot.y - c.y;
  const L = len(mx, my);
  const ux = L > 0.05 ? mx / L : 0;
  const uy = L > 0.05 ? my / L : 0;
  const al = c.vx * ux + c.vy * uy;
  // A long way to the spot takes longer, and so does turning a fast man round.
  const off = len(c.vx - Math.max(0, al) * ux, c.vy - Math.max(0, al) * uy);
  const need = Math.min(Math.max(L / Math.max(4, al * HOLD), Math.min(0.95, off / 8)), S.end === true ? Math.max(span, 1.3) : 2.2);
  if (need > span) {
    const fall = T.t1 - T.fallT;
    span = need;
    T.t1 = S.s0 + span;
    T.fallT = T.t1 - fall;
  }
  S.span = span;
  let lx = c.vx - al * ux;
  let ly = c.vy - al * uy;
  const r = al > 0.2 && L > 0.05 ? L / (al * span) : 9;
  let a0 = Math.max(0, al);
  if (r <= 0.5) {
    S.held = false;
    S.n = clamp(Math.min(1 / r - 1, (CONTACT.check * span) / al), 1, 5);
    // Short of a goal line there is no ground to give back.
    const edge = Math.min(c.y > 0 ? c.y : 99, c.y < GOAL_OPP ? GOAL_OPP - c.y : 99);
    if (S.end !== true && edge < 3) S.n = Math.min(6, 1 / r - 1);
    // What that can't hold is carried on a moment and given back.
    a0 = Math.min(a0, (L * (S.n + 1)) / span);
    lx += (al - a0) * ux;
    ly += (al - a0) * uy;
  } else {
    S.held = true;
    const h = Math.min(r, HOLD);
    S.n = h / (1 - h);
  }
  S.ax = a0 * ux;
  S.ay = a0 * uy;
  // Across it, and backward, momentum is checked sooner.
  if (al < 0) {
    lx += al * ux;
    ly += al * uy;
  }
  const ll = len(lx, ly);
  S.m = clamp((ll * span) / (al < 0 ? 0.5 : 0.6) - 1, 1.5, al < 0 ? 3 : 6);
  // No harder a stop than a hit gives.
  S.m = Math.max(1, Math.min(S.m, (CONTACT.check * span) / (ll || 1)));
  // Keep the drift inside the field and short of either goal line.
  const drift = span / (S.m + 1);
  const py = c.y + (ly + (S.ay * ly > 0 ? S.ay : 0)) * drift;
  const px = c.x + lx * drift;
  if (S.end !== true) {
    const y0 = T.at.y;
    const over = (ly > 0 && y0 < GOAL_OPP && py > GOAL_OPP - 0.05) || (ly < 0 && y0 > 0 && py < 0.05);
    if (over) {
      // Held to the ground left before the line.
      const room = Math.max(0, (ly > 0 ? GOAL_OPP - 0.05 - c.y : c.y - 0.05) - (S.ay * ly > 0 ? Math.abs(my) : 0));
      S.m = Math.max(S.m, 6);
      const most = (room * (S.m + 1)) / span;
      ly = clamp(ly, -most, most);
    }
    if (px < Math.min(c.x, 0.1) || px > Math.max(c.x, FIELD_WIDTH - 0.1)) {
      const room = Math.max(0, lx > 0 ? FIELD_WIDTH - 0.1 - c.x : c.x - 0.1);
      const most = (room * (S.m + 1)) / span;
      lx = clamp(lx, -most, most);
    }
  }
  S.lx = lx;
  S.ly = ly;
  const fa = coast(S, 1);
  const fl = span / (S.m + 1);
  S.rx = mx - S.ax * fa - lx * fl;
  S.ry = my - S.ay * fa - ly * fl;
  S.eased = (6 * len(S.rx, S.ry)) / (span * span) + (S.m * len(lx, ly)) / span > CONTACT.check;
  // Driven back against his own run, he keeps facing the way he was.
  if (S.end === true) {
    if (T.fall === "back" || al < 0) T.fall = al < 0 ? "back" : T.from === "side" ? "side" : "forward";
    S.steady = false;
  }
  if (al < -0.5) S.steady = true;
}

// In a snap only the answer key plays (unseen.js), a struggle after a throw
// goes straight to its last step: when and where he goes down is settled
// once the path is fitted, and the key reads nothing else of it.
function settleNow(state, T, S, c, dt) {
  const until = studiedUntil(state);
  if (until === undefined || !state.throwInfo || state.phase === "live" || S.end === true || !(T.t1 < until)) return false;
  let t = state.t;
  while (t < T.t1 - 1e-9) t += dt;
  state.t = t;
  c.x = T.spot.x;
  c.y = T.spot.y;
  c.vx = 0;
  c.vy = 0;
  T.t1 = t;
  T.stage = "down";
  state.struggle = null;
  return true;
}

// Push two men apart who are nearer than `gap`. `wa` and `wb` are the shares
// each takes. Returns whether they were that near.
function part(a, b, gap, wa, wb, acc, dt, i) {
  let dx = b.x - a.x;
  let dy = b.y - a.y;
  if (dx > gap || dx < -gap || dy > gap || dy < -gap) return false;
  let g = len(dx, dy);
  if (g >= gap) return false;
  if (g < 0.02) {
    dx = cos(i * 2.4);
    dy = sin(i * 2.4);
  } else {
    dx /= g;
    dy /= g;
  }
  const want = Math.min(2.4, (gap - g) * 7);
  const now = (b.vx - a.vx) * dx + (b.vy - a.vy) * dy;
  if (now >= want) return true;
  const add = Math.min(want - now, acc * dt);
  a.vx -= dx * add * wa;
  a.vy -= dy * add * wa;
  b.vx += dx * add * wb;
  b.vy += dy * add * wb;
  return true;
}

// Men holding the same carrier keep off each other; the first holds his place.
function spreadHolds(state, c, S, dt) {
  const H = S.holds;
  for (let i = 1; i < H.length; i++) {
    for (let j = 0; j < i; j++) {
      const a = state.byId[H[j].id];
      const b = state.byId[H[i].id];
      const g = len(b.x - a.x, b.y - a.y);
      if (g >= 0.65) continue;
      // Round the carrier, away from the other.
      const ox = b.x - c.x;
      const oy = b.y - c.y;
      const r = len(ox, oy) || 1;
      const cross = (a.x - c.x) * oy - (a.y - c.y) * ox;
      const to = (a.x - c.x) * H[i].oy - (a.y - c.y) * H[i].ox;
      const s = (Math.abs(cross) > 0.1 ? cross : to) < 0 ? -1 : 1;
      const tx = (-oy / r) * s;
      const ty = (ox / r) * s;
      const want = Math.min(2.5, (0.65 - g) * 8);
      const now = (b.vx - a.vx) * tx + (b.vy - a.vy) * ty;
      if (now >= want) continue;
      const add = Math.min(want - now, 24 * dt);
      b.vx += tx * add;
      b.vy += ty * add;
      // Crowded, he may give way round the carrier.
      H[i].lost = true;
    }
  }
}

// After the catch no two men stand in one spot. The carrier keeps his line
// and men holding him keep their hold; everyone else gives way.
export function spaceOut(state, c, S, dt) {
  if (S) spreadHolds(state, c, S, dt);
  if (state.solid) return; // solid.js keeps everyone else apart
  const O = state.offense;
  const D = state.defense;
  const n = O.length;
  const all = n + D.length;
  const t = state.t;
  for (let i = 0; i < all; i++) {
    const a = i < n ? O[i] : D[i - n];
    for (let j = i + 1; j < all; j++) {
      const b = j < n ? O[j] : D[j - n];
      const dx = b.x - a.x;
      if (dx > CONTACT.space || dx < -CONTACT.space) continue;
      const dy = b.y - a.y;
      if (dy > CONTACT.space || dy < -CONTACT.space) continue;
      const fa = a === c || (S && holds(S, a));
      const fb = b === c || (S && holds(S, b));
      if (fa && fb) continue;
      // (Before the tackle a pursuer comes at the carrier, and a pair in a block stays in it.)
      if (!S && (fa || fb) && a.side !== b.side && !((fa ? b : a).blockedUntil > t)) continue;
      if (!S && (a.blockedUntil > t || b.blockedUntil > t) && a.side !== b.side) continue;
      if (S && S.joiners.length && ((fa && a === c && S.joiners.includes(b.id)) || (fb && b === c && S.joiners.includes(a.id)))) continue;
      part(a, b, CONTACT.space, fa ? 0 : fb ? 1 : 0.5, fb ? 0 : fa ? 1 : 0.5, 12, dt, i * 7 + j);
    }
  }
}

function holds(S, p) {
  for (const h of S.holds) if (h.id === p.id) return true;
  return false;
}

// One step of the struggle. Returns `end` once he is down.
export function struggleStep(state, dt) {
  const T = state.tackle;
  const S = state.struggle;
  const c = state.byId[T.carrier];
  const t = state.t;
  if (!S.ready) {
    fitPath(state, T, S, c, dt);
    if (settleNow(state, T, S, c, dt)) return S.end;
  }
  const span = S.span;
  const u = clamp((t - S.s0) / span, 0, 1);
  const fa = coast(S, u);
  const fl = (span * (1 - pw(1 - u, S.m + 1))) / (S.m + 1);
  // The driven part: speed 6 u (1 - u), or eased in where he is turned round.
  const fr = S.eased ? u * u * u * (10 + u * (6 * u - 15)) : u * u * (3 - 2 * u);
  const nx = S.x0 + S.ax * fa + S.lx * fl + S.rx * fr;
  let ny = S.y0 + S.ay * fa + S.ly * fl + S.ry * fr;
  if (S.end !== true) {
    if (T.at.y < GOAL_OPP) ny = Math.min(ny, Math.max(T.spot.y, GOAL_OPP - 0.02));
    if (T.at.y > 0) ny = Math.max(ny, Math.min(T.spot.y, 0.02));
  }
  c.vx = (nx - c.x) / dt;
  c.vy = (ny - c.y) / dt;
  const cv = len(c.vx, c.vy);
  // Once down to a drift, he keeps facing the way he was.
  if (!S.steady && cv < CONTACT.drift) {
    S.steady = true;
    S.face = c.facing;
  }
  if (S.steady) c.faceTarget = { x: nx + cos(S.face) * 5, y: ny + sin(S.face) * 5 };
  T.stage = t >= T.fallT ? "fall" : "drive";
  const chasers = chasersOf(state, c);
  for (const d of chasers) {
    if (d === c) continue;
    let h = null;
    for (const q of S.holds) if (q.id === d.id) h = q;
    const ox = d.x - c.x;
    const oy = d.y - c.y;
    const g = len(ox, oy) || 1e-6;
    const joins = !h && S.joiners.includes(d.id);
    const gang = joins && T.kind === "gang" && !T.helpers.length;
    const until = gang ? 0.95 : 0.85;
    if (joins && g < (gang && u > 0.6 ? CONTACT.help + 0.3 : CONTACT.help) && u < until) {
      h = holdOn(c, d, S.face);
      spreadHold(state, S, c, d, h);
      untie(state, d);
      S.holds.push(h);
      T.helpers.push({ id: d.id, t });
    }
    if (h) {
      // Wrapped on: he goes with the carrier and draws in to him.
      if (d.rush && d.rush.phase === "engaged") untie(state, d);
      const l = len(h.ox, h.oy) || 1;
      // Swung round him, he holds on where he is.
      if (h.spread && g > 0.25 && (ox * h.ox + oy * h.oy) / (g * l) > 0.9) h.spread = false;
      if (!h.spread && g > 0.25 && (ox * h.ox + oy * h.oy) / (g * l) < 0.8 && (!h.hard || (ox * h.sx + oy * h.sy) / g > h.swing)) {
        h.ox = (ox / g) * l;
        h.oy = (oy / g) * l;
      }
      const pull = clamp(l, CONTACT.apart + 0.07, T.kind === "drag" ? 0.85 : 0.7) / l;
      const tight = g < CONTACT.apart - 0.05;
      const rate = tight ? 10 : g > 1.1 || h.spread ? 5 : 3.5;
      let ex = (c.x + h.ox * pull - d.x) * rate;
      let ey = (c.y + h.oy * pull - d.y) * rate;
      const e = len(ex, ey);
      const loose = (g > 1.1 && u < 0.8) || (h.spread && u < 0.9);
      // In the first instant he is drawn in gently, unless he is slipping off.
      const first = h === S.holds[0] && S.end !== true && T.close < 5 && t - T.t0 < 0.25 && g < h.g0 + 0.2;
      const draw = first ? 2 : 3.5;
      const most = tight ? 3 : loose ? draw : 1.6 * (u > 0.7 ? (1 - u) / 0.3 : 1);
      if (e > most) {
        ex *= most / e;
        ey *= most / e;
      }
      let wx = c.vx + ex;
      let wy = c.vy + ey;
      const ws = len(wx, wy);
      const cap = Math.max(cv + (tight ? 3 : loose ? draw : 0.5), lerp(h.v, cv, clamp(u * 2, 0, 1)));
      if (ws > cap) {
        wx *= cap / ws;
        wy *= cap / ws;
      }
      // Coming in too fast to stop beside him, he checks harder.
      const rush = -((d.vx - c.vx) * ox + (d.vy - c.vy) * oy) / g;
      const stop = rush > 0 ? (rush * rush) / (2 * Math.max(0.05, g - CONTACT.apart)) : 0;
      const acc = CONTACT.join + u * 8;
      // Going past him the other way, the hold drags him round.
      const part = rush < -1 ? Math.min(14, -rush * 3) : 0;
      let take = acc + (tight ? 16 : loose ? 10 : 0) + part;
      if (first && !tight && rush <= 0) take = Math.min(take, 16);
      shift(d, wx, wy, Math.max(take, Math.min(45, stop * 1.5), h.hard ? CONTACT.grip : 0), dt);
      // Bodies meet: he goes no further into the carrier than their pads
      // give, and is eased back out when the two overlap.
      const near = g > 0.2;
      const bx = near ? ox / g : h.ox / l;
      const by = near ? oy / g : h.oy / l;
      const outward = (d.vx - c.vx) * bx + (d.vy - c.vy) * by;
      const least = g < CONTACT.apart ? Math.min(2.5, (CONTACT.apart - g) * 10) : -Math.sqrt(2 * CONTACT.body * (g - CONTACT.apart));
      if (outward < least) {
        const add = Math.min(least - outward, CONTACT.body * dt);
        d.vx += bx * add;
        d.vy += by * add;
      }
      keepSide(c, d, h, dt);
      d.faceTarget = { x: c.x, y: c.y };
    } else if (d.down > 0) downStep(state, d, dt);
    else if (joins && u < until) {
      untie(state, d);
      d.faceTarget = null;
      const sp = clamp(2.5 + g * 0.8, 3, 6.5);
      const go = gang ? 1 : 0.8;
      shift(d, c.vx * go - (ox / g) * sp, c.vy * go - (oy / g) * sp, gang ? CONTACT.helpAcc * (u > 0.5 ? 1.5 : 1) : 8, dt);
    } else if (g > 14 || d.blockedUntil > t || (d.rush && d.rush.phase === "engaged" && (T.kind === "sack" || g > 8))) {
      // Already running, he is off his block.
      if (len(d.vx, d.vy) > 2) letGo(state, d);
      if (d.blockedUntil > t || (d.rush && d.rush.phase === "engaged")) pullUp(d, T.t1 - t, dt);
      else brake(d, dt, 0.6);
    } else {
      // The rest pull up around the pile.
      letGo(state, d);
      d.faceTarget = g < 5 ? { x: c.x, y: c.y } : null;
      const dec = Math.min(d.attrs.decel || 5, 6);
      const sp = Math.min(4.5, Math.sqrt(2 * dec * 0.6 * Math.max(0, g - 2.8)));
      shift(d, (-ox / g) * sp, (-oy / g) * sp, dec * 1.2, dt);
    }
  }
  const mates = c.side === "O" ? state.offense : state.defense;
  for (const p of mates) {
    // (On an interception return the rushers are on his side.)
    if (p.rush && len(p.vx, p.vy) > 2) letGo(state, p);
    if (p === c) continue;
    if (p.down > 0) p.down = Math.max(0, p.down - dt);
    if (blocking(p)) pullUp(p, T.t1 - t, dt);
    else brake(p, dt, 0.6);
  }
  if (S.end !== true) spaceOut(state, c, S, dt);
  else spreadHolds(state, c, S, dt);
  if (t < T.t1 - 1e-9) return null;
  c.x = T.spot.x;
  c.y = T.spot.y;
  c.vx = 0;
  c.vy = 0;
  T.t1 = t;
  T.stage = "down";
  if (S.steady) c.faceTarget = null;
  state.struggle = null;
  return S.end;
}
