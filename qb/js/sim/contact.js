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
// s.breakdowns, s.tackle and the "stalk" rows of s.blocks.

import { clamp, lerp, angleDiff } from "./geom.js";
import { hypot, atan2, sin, cos, exp, log } from "./math.js";
import { FIELD_WIDTH, GOAL_OPP, END_LINE_OPP, END_LINE_OWN } from "./field.js";
import { moveDir, steer, brake, speedOf } from "./players.js";
import { createRng } from "./rng.js";

export const CONTACT = {
  // Meeting the ball.
  read: 0.08, // seconds before he adjusts to it
  stride: 2.5, // yd/s from which he catches in stride
  strideCos: 0.6, // and how nearly ahead of him the ball has to be
  meetGain: 1.5,
  jump: 0.35, // most yards his body moves onto the ball at the catch
  // Through the catch: the share of his speed left half a second on.
  keep: { stride: 0.98, gather: 1, adjust: 0.9, contested: 0.9 },
  keepDeep: 0.93, // over the shoulder
  keepEdge: 0.86, // along the sideline
  keepSpread: 0.16,
  secure: 0.5, // seconds he holds his line after the catch
  secureBend: 0.3, // radians a second he bends meanwhile
  secureSpread: 0.45,
  ease: 1.1, // seconds over which he comes round upfield
  start: 4.2, // yd/s^2 of his first steps from a standstill
  startTo: 2.8, // up to this speed
  build: 1.6, // yd/s^2 he builds speed at after that
  buildOpen: 3, // and with grass in front of him
  // Carrying.
  carry: 0.48, // share of top speed in traffic
  carryOpen: 0.8, // with nobody in front
  carrySpread: 0.06,
  room: [4, 16], // yards of room ahead from traffic to open
  carryTurn: 0.75,
  look: 0.2, // seconds between looks for a lane
  laneMax: 1.1, // radians off straight upfield he will run
  laneCost: 0.35, // what a radian off upfield costs him, in seconds of margin
  stick: 0.15, // margin a new lane has to win by
  cutMin: 0.6, // radians of change that make a cut
  cutKeep: 0.93,
  cutFor: 0.55,
  cutGap: 1, // seconds between cuts
  oneCut: 0.55, // share of carries on which he makes a cut at the first tackler
  cutTurn: 1.3, // share of his sideways acceleration used planting a cut
  gather: 3.7, // yd/s he meets a tackler at
  gatherSpread: 1.5,
  gatherFor: 1.1, // seconds before contact that he gathers
  // Pursuit.
  chase: 0.62, // share of top speed in ordinary pursuit
  chaseFar: 0.66,
  far: 16,
  chaseHard: 0.76, // for the men with the best chance of making the tackle
  hard: 2, // how many those are
  chaseSpread: 0.07,
  chaseAway: 0.9, // after a carrier who has broken away
  away: [1.4, 3.2], // seconds of the carry over which that builds
  foresee: 0.45, // how much pursuers expect him to turn upfield
  lead: 0.95, // share of the full intercept lead they take
  plant: 1.15, // share of his braking a pursuer plants with
  breakFor: 0.9, // seconds before contact that a tackler comes under control
  breakShow: 0.35, // and from when that shows as a breakdown
  breakMin: 0.3,
  give: 1.2, // most yd/s a set tackler gives ground at
  close: 2.3, // yd/s of closing speed he aims for at contact
  closeFar: 1.1, // and more for each yard beyond arm's length
  reach: 1.2, // yards from which a tackle is made
  dive: 1.8, // and from which he dives at the legs
  // Escapes.
  escape: 0.14, // chance a carry's first tackle is missed
  escapeAgain: 0.5, // share of that left after each escape
  escapeAt: 0.55, // seconds before contact that it is settled
  escapeCost: 0.85, // share of speed kept through it
  missDown: { juke: 1.1, cut: 0.95, spin: 1.0, stiff: 1.2 },
  // The struggle, by kind: seconds [lo, hi] and yards [lo, hi].
  kinds: {
    wrap: { dur: [0.6, 1.2], gain: [0.6, 3.2], fall: 0.4 },
    gang: { dur: [0.7, 1.25], gain: [0.4, 2.8], fall: 0.38 },
    drag: { dur: [1.2, 1.6], gain: [2.8, 5], fall: 0.45 },
    dive: { dur: [0.5, 0.72], gain: [1, 2.6], fall: 0.4 },
    hit: { dur: [0.5, 0.68], gain: [-1, 0.2], fall: 0.38 },
    sack: { dur: [0.45, 0.75], gain: [0.3, 0.9], fall: 0.35 },
  },
  gainScale: 1.2,
  momentum: 0.4, // how far the ground gained follows his speed at contact
  hit: 0.25, // share of head-on tackles that drive him back
  drag: 0.5, // share from behind that are dragged out
  lowCut: 0.1, // share from the front-side taken low
  help: 1.6, // yards from which a second man joins
  helpFrom: 5.5, // yards within which a second man comes to join
  helpShare: 0.8,
  join: 12, // yd/s^2 a tackler takes up the carrier's motion at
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
function go(p, ux, uy, v, cruise, dt, turn = 1, dec = 0.8, planned = true, push = 0) {
  OPTS.speed = v;
  OPTS.cruise = Math.max(v, cruise);
  OPTS.turn = turn;
  OPTS.brake = dec;
  OPTS.planned = planned;
  OPTS.drive = push || (p.attrs.usage ? p.attrs.usage.drive : 1);
  moveDir(p, ux, uy, 1, dt, OPTS);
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
  if (p.kin) {
    p.kin.want = len(wx, wy);
    p.kin.asked = true;
  }
}

// The same, held to what his legs give when he is speeding up.
function feet(p, wx, wy, acc, dt) {
  const a = p.attrs;
  const sp = len(p.vx, p.vy);
  const ws = len(wx, wy);
  if (ws > sp && (sp < 1 || (wx * p.vx + wy * p.vy) / (ws * sp) > 0.7)) acc = Math.min(acc, Math.max(1.5, a.accel * (1 - sp / (a.speed * 1.03))));
  shift(p, wx, wy, acc, dt);
}

// ------------------------------------------------------------ the catch

// One step of the receiver the ball is thrown to. False while he hasn't
// read it yet.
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
  if (d < 0.08) {
    if (v < CONTACT.stride) brake(r, dt);
    return true;
  }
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
  if (v >= CONTACT.stride && d < 1.2 && c < CONTACT.strideCos) {
    // The ball is on him or just behind: he gathers a little and takes it.
    go(r, r.vx / v, r.vy / v, v * 0.8, v, dt, 1, 0.6);
    return true;
  }
  r.faceTarget = v < 3 ? { x: state.qb.x, y: state.qb.y } : null;
  steer(r, bx, by, dt, { speed: Math.min(top, Math.max(1.5, need * 1.25)), vEnd: Math.min(2, need), free: true });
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
  const k = d > CONTACT.jump ? CONTACT.jump / d : 1;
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
    t0: state.t, v, dir,
    keep: clamp(keep + tri(g) * CONTACT.keepSpread, 0.65, 1.15),
    bend: Math.max(0.04, CONTACT.secureBend + tri(g) * CONTACT.secureSpread),
    meet: CONTACT.gather + tri(g) * CONTACT.gatherSpread,
    legs: tri(g) * CONTACT.carrySpread,
    cutter: g.chance(CONTACT.oneCut),
    lane: 0, lookT: 0, cutT: -9, move: -1, room: -1, threat: null, ttc: 9, press: 0,
    escapes: 0, rolls: 0, pace: v, out: 0, dodge: null, rankT: 0,
  };
  for (const d of chasersOf(state, c)) {
    d.chase = { pace: tri(g) * CONTACT.chaseSpread * 1.4, close: 1 + tri(g) * 0.45, roll: 0, until: 0, kind: "", fx: 0, fy: 0, fvx: 0, fvy: 0, ft: 0, block: -1, rank: 9, eta: 9 };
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
  state.moves.push({ id: c.id, kind, side, t0: state.t, t1: state.t + dur });
}

function pickLane(state, c, k, chasers, v, since) {
  const t = state.t;
  k.lookT = t + CONTACT.look;
  const sp = Math.max(4, v);
  const score = (lane) => laneRoom(c, k, chasers, lane, sp, t) - CONTACT.laneCost * Math.abs(lane);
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
  const change = best - k.lane;
  if (Math.abs(change) >= CONTACT.cutMin * 0.8 && v > 3 && since > CONTACT.secure) {
    if (t - k.cutT < CONTACT.cutGap) return;
    // With a tackler on him he takes what is there.
    if (k.ttc < 0.45 && k.dodge === null) return;
    let to = best;
    if (Math.abs(change) < CONTACT.cutMin) to = clamp(k.lane + Math.sign(change) * CONTACT.cutMin, -1.25, 1.25);
    // Turning toward +x going up the field is a turn to the right.
    addMove(state, c, "cut", -Math.sign(to - k.lane) * k.dir, CONTACT.cutFor);
    best = to;
  }
  k.lane = best;
}

// One cut at the tackler in front of him, to the side with more room.
function oneCut(state, c, k, d, chasers, v) {
  const dx = d.x - c.x;
  const dy = d.y - c.y;
  if ((dx * c.vx + dy * c.vy) / ((len(dx, dy) || 1) * v) < 0.5) return;
  const now = clamp(laneOf(c.vx, c.vy, k.dir), -1.2, 1.2);
  let best = null;
  let top = -9;
  for (const s of [-1, 1]) {
    const to = now + s * 0.75;
    const ex = c.x + laneX(to) * 5;
    if (Math.abs(to) > 1.3 || ex < 3 || ex > FIELD_WIDTH - 3) continue;
    const sc = laneRoom(c, k, chasers, to, v, state.t) - 0.2 * Math.abs(to);
    if (sc > top) {
      top = sc;
      best = to;
    }
  }
  k.cutter = false;
  if (best === null) return;
  addMove(state, c, "cut", -Math.sign(best - now) * k.dir, CONTACT.cutFor);
  k.lane = best;
  k.lookT = state.t + 0.7;
}

// Settle, a moment before contact, whether this tackle is made.
function settle(state, c, k, d, chasers) {
  const q = d.chase;
  const g = dice(state, `escape:${k.rolls++}`);
  let p = CONTACT.escape * (0.5 + 0.65 * (c.attrs.agility ?? 0.75));
  for (let i = 0; i < k.escapes; i++) p *= CONTACT.escapeAgain;
  // Harder to escape with a second man there or against the sideline.
  for (const o of chasers) if (o !== d && free(o, state.t) && len(o.x - c.x, o.y - c.y) < 3.5) p *= 0.65;
  if (Math.min(c.x, FIELD_WIDTH - c.x) < 3) p *= 0.5;
  q.until = state.t + 1.5;
  q.roll = k.dodge === null && g.chance(p) ? 2 : 1;
  if (q.roll === 1) return;
  const v = speedOf(c);
  const head = v > 1 ? atan2(c.vy, c.vx) : (k.dir * Math.PI) / 2;
  const rel = angleDiff(head, atan2(d.y - c.y, d.x - c.x));
  const abs = Math.abs(rel);
  const big = c.pos === "TE" || c.pos === "FB" || c.pos === "RB" || c.pos === "LB";
  const u = g.next();
  let kind;
  if (abs > 2.1) kind = u < 0.4 ? "cut" : u < 0.75 ? "spin" : "stiff";
  else if (abs > 1.2) kind = u < (big ? 0.45 : 0.3) ? "stiff" : u < 0.6 ? "cut" : u < 0.8 ? "spin" : "juke";
  else if (v < 2.5) kind = u < 0.45 ? "juke" : u < 0.75 ? "spin" : "stiff";
  else kind = u < 0.55 ? "juke" : u < (big ? 0.8 : 0.68) ? "stiff" : u < 0.92 ? "cut" : "spin";
  q.kind = kind;
  k.dodge = d.id;
  // Away from him, unless that runs out of the field.
  let side = rel > 0 ? -1 : 1;
  if (abs < 0.15) side = g.chance(0.5) ? 1 : -1;
  const swing = kind === "juke" ? 0.9 : kind === "cut" ? 0.7 : kind === "spin" ? 0.55 : 0.25;
  const dl = -side * k.dir * swing;
  const base = clamp(laneOf(cos(head), sin(head), k.dir), -1.1, 1.1);
  let lane = base + dl;
  const ex = c.x + laneX(lane) * 4;
  if (ex < 2 || ex > FIELD_WIDTH - 2 || Math.abs(lane) > 1.4) {
    side = -side;
    lane = base - dl;
  }
  k.lane = clamp(lane, -1.3, 1.3);
  k.lookT = state.t + 0.75;
  addMove(state, c, kind, side, kind === "juke" || kind === "spin" ? 0.6 : 0.5);
  // The tackler commits to where the carrier was going.
  q.fx = c.x;
  q.fy = c.y;
  q.fvx = c.vx;
  q.fvy = c.vy;
  q.ft = state.t;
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
    const closing = -(dx * (d.vx - c.vx) + dy * (d.vy - c.vy)) / g;
    const front = (dx * hx + dy * hy) / g;
    // A man in front will come for him even if he is standing now.
    const rate = Math.max(closing, front > 0.4 ? Math.max(v, 3) * front + 1 : 0);
    if (rate <= 0.3) continue;
    const when = Math.max(0, g - CONTACT.reach) / Math.max(rate, 1.5);
    if (when < ttc) {
      ttc = when;
      threat = d;
    }
    if (front > 0.1 && when < CONTACT.gatherFor && d.chase.roll !== 2) {
      const w = clamp((1 - when / CONTACT.gatherFor) * 1.35, 0, 1) * clamp((front - 0.1) / 0.5, 0, 1);
      if (w > press) press = w;
    }
  }
  k.room = k.room < 0 ? room : k.room + (room - k.room) * Math.min(1, dt * 5);
  k.threat = threat ? threat.id : null;
  k.ttc = ttc;
  k.press += clamp(press - k.press, -2 * dt, 4 * dt);

  if (k.dodge !== null) {
    const o = state.byId[k.dodge];
    if (!o || !o.chase || o.chase.roll !== 2 || t - o.chase.ft > 1) {
      if (o && o.chase && o.chase.roll === 2) o.chase.roll = 0;
      k.dodge = null;
    }
  }
  if (threat && ttc < CONTACT.escapeAt && !out) {
    const q = threat.chase;
    if (!q.roll || t > q.until) settle(state, c, k, threat, chasers);
  }

  if (out) {
    go(c, out, 0.35 * dir, Math.max(4.5, v), 6, dt, 1, 0.8, true, 1);
    return;
  }
  if (k.cutter && threat && k.dodge === null && ttc < 1.3 && ttc > 0.6 && v > 3.5 && since > CONTACT.secure && t - k.cutT > CONTACT.cutGap) oneCut(state, c, k, threat, chasers, v);
  if (t >= k.lookT && since > 0.1) pickLane(state, c, k, chasers, v, since);

  const open = clamp((k.room - CONTACT.room[0]) / (CONTACT.room[1] - CONTACT.room[0]), 0, 1);
  const cruise = a.speed * Math.min(0.95, (lerp(CONTACT.carry, CONTACT.carryOpen, open) + k.legs) * boost);
  const move = k.move >= 0 && t < state.moves[k.move].t1 ? state.moves[k.move] : null;
  const dodging = k.dodge !== null;

  // Pace: through the catch he eases to what that catch keeps, then builds.
  const build = lerp(CONTACT.build, CONTACT.buildOpen, open * clamp((since - 0.3) / 0.8, 0, 1));
  let want;
  if (since < CONTACT.secure && k.v >= 3.5) {
    want = lerp(k.v, k.v * k.keep, since / CONTACT.secure);
    k.pace = want;
  } else if (k.pace < cruise) {
    k.pace = Math.min(cruise, k.pace + (k.pace < CONTACT.startTo ? CONTACT.start : build) * dt);
    want = k.pace;
  } else {
    k.pace = Math.max(cruise, k.pace - 1.1 * dt);
    want = k.pace;
  }
  if (move) {
    const u = (t - move.t0) / (move.t1 - move.t0);
    const keep = move.kind === "cut" ? CONTACT.cutKeep : move.kind === "spin" ? CONTACT.escapeCost - 0.1 : move.kind === "stiff" ? 0.93 : CONTACT.escapeCost;
    want = Math.min(want, Math.max(3, k.pace * lerp(keep, 1, clamp((u - 0.5) * 2, 0, 1))));
  }
  let dec = 0.6;
  if (k.press > 0.01 && !dodging && want > k.meet) {
    // He gathers to meet the tackler (less so with the ball just caught).
    const w = k.press * clamp(0.35 + since, 0, 1) * (move ? 0.4 : 1);
    want = lerp(want, k.meet, w);
    dec = 0.9;
  }
  if (dodging) want = Math.max(want, Math.min(4.5, v + 1));
  if (v < k.pace - 1 && since > CONTACT.secure && !move) k.pace = v + 1;

  // Heading.
  let tx = laneX(k.lane);
  let ty = laneY(k.lane, dir);
  const edge = Math.min(c.x, FIELD_WIDTH - c.x);
  const outward = c.x < FIELD_WIDTH / 2 ? -1 : 1;
  if (edge < 3.5 && tx * outward > 0) tx *= clamp((edge - 1.5) / 2, 0, 1);
  let turn = CONTACT.carryTurn;
  if (move && move.kind !== "stiff") turn = CONTACT.cutTurn;
  if (k.v >= CONTACT.stride && since < CONTACT.ease && v > 1.6 && !(move && dodging)) {
    // Holding his line through the catch, then curving round.
    const cur = atan2(c.vy, c.vx);
    let diff = angleDiff(cur, atan2(ty, tx));
    const w = clamp((since - CONTACT.secure * 0.6) / (CONTACT.ease - CONTACT.secure * 0.6), 0, 1);
    // Caught coming back toward his own goal, he plants once it is secure.
    if (Math.abs(diff) > 2 && since > CONTACT.secure * 0.7) turn = 1;
    else {
      let bend = lerp(k.bend, 1.5, w * w);
      // Running at the sideline, he turns up sooner.
      if (hx * outward > 0.3) bend = Math.max(bend, clamp((5 - edge) / 3, 0, 1) * 1.5);
      diff = clamp(diff, -bend * dt * 3, bend * dt * 3);
      tx = cos(cur + diff);
      ty = sin(cur + diff);
      turn = Math.min(1, (bend * Math.max(v, 2)) / a.lat);
    }
  }
  go(c, tx, ty, want, Math.max(cruise, 7.5), dt, turn, dec, true, 1);
}

// ------------------------------------------------------------ pursuit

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

function endHold(state, q) {
  if (q.block < 0) return;
  const b = state.blocks[q.block];
  if (b && b.t1 === null) b.t1 = state.t;
  q.block = -1;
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
  endHold(state, q);
  if (q.roll === 1 && t > q.until) q.roll = 0;

  // Beaten by a move: he goes where the carrier was headed.
  if (q.roll === 2) {
    const s = t - q.ft + 0.2;
    const fx = q.fx + q.fvx * s - d.x;
    const fy = q.fy + q.fvy * s - d.y;
    const fl = len(fx, fy) || 1;
    const sp = clamp(fl * 2.5, 3, 6.5);
    shift(d, (fx / fl) * sp, (fy / fl) * sp, a.decel, dt);
    d.faceTarget = { x: c.x, y: c.y };
    return;
  }

  const ahead = -dy * dir; // yards he is in front of the carrier
  const away = clamp((since - CONTACT.away[0]) / (CONTACT.away[1] - CONTACT.away[0]), 0, 1);
  const far = clamp((g - 5) / (CONTACT.far - 5), 0, 1);
  const first = q.rank < CONTACT.hard;
  let share = first ? CONTACT.chaseHard : lerp(CONTACT.chase, CONTACT.chaseFar, far);
  if (first || q.rank < CONTACT.hard + 1) share = lerp(share, CONTACT.chaseAway, away);
  let cruise = a.speed * Math.min(0.97, share + q.pace);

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
    if (q.rank < CONTACT.hard + 1) cruise = Math.max(cruise, a.speed * lerp(CONTACT.chaseHard + 0.06, CONTACT.chaseAway, away));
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

  if (g < 2.6 || (when < CONTACT.breakFor && g < 9 && into > -1.5)) {
    if (front > 0.2 && d.gathering == null && when < CONTACT.breakShow && when > 0.1 && state.breakdowns.length < 40) {
      d.gathering = state.breakdowns.length;
      state.breakdowns.push({ id: d.id, t0: t, t1: t + CONTACT.breakMin });
    }
    if (d.gathering != null) {
      const b = state.breakdowns[d.gathering];
      if (b.t1 < t) b.t1 = t;
      if (front < 0) endBreak(state, d);
    }
    // Under control: go with the carrier and take away the gap at a
    // closing speed he can make the tackle at.
    const rate = (CONTACT.close + CONTACT.closeFar * gap) * q.close;
    // Aim a touch ahead of him so he is met from the front.
    const s = clamp(gap / Math.max(rate, 2), 0, 0.4) * 0.6;
    let ax = dx + c.vx * s;
    let ay = dy + c.vy * s + dir * 0.3 * clamp(gap, 0, 1);
    const al = len(ax, ay) || 1;
    ax /= al;
    ay /= al;
    let wx = c.vx + ax * rate;
    let wy = c.vy + ay * rate;
    // He gives only a little ground.
    const back = -(wx * ux + wy * uy);
    if (back > CONTACT.give) {
      wx += ux * (back - CONTACT.give);
      wy += uy * (back - CONTACT.give);
    }
    const cap = Math.max(cruise, Math.min(a.speed * 0.95, v + 2.2));
    const ws = len(wx, wy);
    if (ws > cap) {
      wx *= cap / ws;
      wy *= cap / ws;
    }
    d.faceTarget = front > 0 && ws < 4.5 ? { x: c.x, y: c.y } : null;
    feet(d, wx, wy, a.decel * CONTACT.plant, dt);
    return;
  }
  if (d.gathering != null && g > 4) endBreak(state, d);
  d.faceTarget = null;
  let want = cruise;
  if (front > 0.3) {
    // In his way further off: arrive under control.
    const room = gap * clamp(1 - into / Math.max(closing, into + 2, 3), 0.35, 1);
    const arrive = Math.max(1.5, CONTACT.close - into * 0.5);
    want = Math.min(want, Math.sqrt(arrive * arrive + 2 * a.decel * 0.85 * room));
  }
  if (into < -2 && q.rank < CONTACT.hard + 1) want = Math.max(want, Math.min(a.speed * 0.93, -into + 1.6));
  let gx = mx - d.x;
  let gy = my - d.y;
  const gl = len(gx, gy) || 1;
  gx /= gl;
  gy /= gl;
  // Caught going the other way, he plants and comes back.
  if (dv > 1.6 && (d.vx * gx + d.vy * gy) / dv < 0.2) {
    shift(d, gx * want, gy * want, a.decel * CONTACT.plant, dt);
    return;
  }
  go(d, gx, gy, want, a.speed, dt, 1, 1, true, 1);
}

// A pursuer held up by a blocker.
export function heldStep(state, d, c, dt) {
  const q = d.chase;
  if (q && q.block < 0 && state.blocks && c.side === "O") {
    let by = null;
    let bd = 2.5;
    for (const p of state.offense) {
      if (p === c) continue;
      const g = len(p.x - d.x, p.y - d.y);
      if (g < bd) {
        bd = g;
        by = p;
      }
    }
    if (by) {
      q.block = state.blocks.length;
      state.blocks.push({ by: by.id, on: d.id, t0: state.t, t1: null, kind: by.screenBlock ? "screen" : "stalk" });
    }
  }
  endBreak(state, d);
  const dx = c.x - d.x;
  const dy = c.y - d.y;
  const g = len(dx, dy) || 1;
  shift(d, (dx / g) * 1.8, (dy / g) * 1.8, 8, dt);
}

// A man on the ground after a miss.
export function downStep(state, d, dt) {
  d.down = Math.max(0, d.down - dt);
  if (d.chase) endHold(state, d.chase);
  shift(d, 0, 0, 8, dt);
}

// Whether this pursuer gets his hands on the carrier now: 0 no, 1 made,
// 2 missed.
export function tryTackle(state, c, d) {
  const k = c.carry;
  const q = d.chase;
  if (!k || !q) return 0;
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
    // He has gone by, or run through the arms.
    const contact = q.kind === "stiff" || q.kind === "spin";
    if (g < (contact ? 1.3 : 1.0) || (closing < 0.5 && t - q.ft > 0.2) || t - q.ft > 0.65) {
      missed(state, c, d);
      return 2;
    }
    return 0;
  }
  const reach = CONTACT.reach;
  if (g >= reach) {
    // Beaten or being run past, he leaves his feet.
    if (g >= CONTACT.dive || t - k.t0 < 0.4 || closing > 1.2 || speedOf(d) < 3.5) return 0;
    if (-(dx * c.vx + dy * c.vy) > 0.5 * g * speedOf(c)) return 0;
  }
  if (!q.roll) {
    settle(state, c, k, d, chasersOf(state, c));
    if (q.roll === 2) {
      if (q.kind === "juke" || q.kind === "cut") {
        q.kind = "spin";
        state.moves[k.move].kind = "spin";
      }
      return 0;
    }
  }
  return 1;
}

export function missed(state, c, d) {
  const k = c.carry;
  const q = d.chase;
  let kind = q && q.kind;
  if (!kind) {
    kind = dice(state, `miss:${state.misses.length}`).pick(["juke", "spin", "stiff", "cut"]);
    state.moves.push({ id: c.id, kind, side: c.vx * (d.y - c.y) - c.vy * (d.x - c.x) > 0 ? -1 : 1, t0: state.t, t1: state.t + 0.5 });
  }
  const down = CONTACT.missDown[kind] || 1;
  d.down = down;
  endBreak(state, d);
  d.faceTarget = null;
  if (q) {
    q.roll = 0;
    q.kind = "";
  }
  if (k) {
    k.escapes++;
    k.dodge = null;
    k.press = 0;
    k.rankT = 0;
    k.lookT = Math.max(k.lookT, state.t + 0.3);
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
  const most = scripted ? 2 : g.chance(0.3) ? 2 : 1;
  const share = scripted ? 1 : CONTACT.helpShare * (sack ? 0.5 : runner ? 1 : 0.7);
  for (const o of cands) {
    if (joiners.length >= most) break;
    if (g.chance(share * clamp(1.3 - o.o / CONTACT.helpFrom, 0.2, 1))) joiners.push(o.id);
  }
  endBreak(state, by);

  let kind = "wrap";
  const u1 = g.next();
  if (sack) kind = "sack";
  else if (gap > CONTACT.reach + 0.05 && !scripted) kind = "dive";
  else if (joiners.length && (joiners.length > 1 || cands[0].o < 2.5 || u1 < 0.5)) kind = "gang";
  else if (abs > 1.9 && u1 < CONTACT.drag + (v > 5 ? 0.15 : -0.1)) kind = "drag";
  else if (abs < 0.8 && u1 < CONTACT.hit + (close > 6 ? 0.15 : 0)) kind = "hit";
  else if (abs >= 0.8 && abs <= 1.9 && u1 < CONTACT.lowCut) kind = "dive";
  else if (abs >= 1.4 && abs <= 1.9 && u1 > 0.85) kind = "drag";

  const K = CONTACT.kinds[kind];
  const u = clamp(0.5 + tri(g) * 0.75, 0, 1);
  const w = clamp(0.5 + (u - 0.5) * 0.5 + tri(g) * 0.55, 0, 1);
  const dur = lerp(K.dur[0], K.dur[1], u);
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
    mx = px * gain + c.vx * dur * 0.25;
    my = py * gain + c.vy * dur * 0.25;
    fall = "back";
  } else if (kind === "hit") {
    // Driven back off the hit, or stood up.
    mx = px * 0.4 * Math.abs(gain) + c.vx * 0.08;
    my = dir * gain;
    fall = "back";
  } else {
    // On along his run and downfield, pushed off the tackler's side.
    const push = from === "behind" ? 0.05 : kind === "drag" ? 0.1 : 0.2;
    const own = clamp(v / 3, 0.3, 1.5);
    let ax = hx * own + px * push;
    let ay = hy * own + dir * (0.9 - 0.35 * own) + py * push * 0.5;
    if (ay * dir < 0.3) ay = 0.3 * dir;
    const l = len(ax, ay) || 1;
    ax /= l;
    ay /= l;
    // How far his own momentum would take him.
    const coast = (Math.max(0, c.vx * ax + c.vy * ay) * dur) / 2.6;
    gain = lerp(gain, clamp(coast, K.gain[0] * 0.6, K.gain[1] * 1.15), CONTACT.momentum) * CONTACT.gainScale;
    mx = ax * gain;
    my = ay * gain;
    if (from === "side") fall = g.chance(0.7) ? "side" : "forward";
    else if (from === "front") fall = kind === "dive" ? "forward" : g.chance(0.45) ? "forward" : g.chance(0.6) ? "side" : "back";
  }
  const sx = clamp(c.x + mx, Math.min(c.x, 0.3), Math.max(c.x, FIELD_WIDTH - 0.3));
  let sy = c.y + my;
  if (sack) sy = Math.min(sy, Math.max(c.y, state.los - 0.2));
  else if (dir > 0) {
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
  };
  state.struggle = { end, holds: [{ id: by.id, ox: by.x - c.x, oy: by.y - c.y }], joiners, ready: false };
  c.faceTarget = null;
  by.faceTarget = { x: c.x, y: c.y };
  return state.tackle;
}

// How much of a speed dying away as (1 - u)^n is left at u.
const left = (u, n) => (u >= 1 ? 0 : exp(n * log(1 - u)));

// Fit the path to the spot on the first step, since a caller may move it.
// His momentum dies away while the rest of the way to the spot is driven.
function fitPath(state, T, S, c, dt) {
  S.ready = true;
  S.x0 = c.x;
  S.y0 = c.y;
  S.s0 = state.t - dt;
  let span = Math.max(0.2, T.t1 - S.s0);
  const mx = T.spot.x - c.x;
  const my = T.spot.y - c.y;
  const L = len(mx, my);
  // A long way to the spot takes longer.
  const need = L / 4.2;
  if (need > span) {
    const fall = T.t1 - T.fallT;
    span = Math.min(need, 2.2);
    T.t1 = S.s0 + span;
    T.fallT = T.t1 - fall;
  }
  S.span = span;
  const ux = L > 0.05 ? mx / L : 0;
  const uy = L > 0.05 ? my / L : 1;
  const al = c.vx * ux + c.vy * uy;
  let lx = c.vx - al * ux;
  let ly = c.vy - al * uy;
  // Along the way: momentum alone covers al * span / (n + 1).
  const n = al > 0.1 && L > 0.05 ? clamp((al * span) / L - 1, 1, 8) : 8;
  // Across it, and backward, momentum is checked sooner.
  const ll = len(lx, ly);
  let m = clamp((ll * span) / 0.5 - 1, 2.5, 10);
  let back = 0;
  if (al < 0) {
    back = al;
    m = Math.max(m, clamp((-al * span) / 0.4 - 1, 2.5, 10));
  }
  lx += back * ux;
  ly += back * uy;
  S.n = n;
  S.m = m;
  S.ax = al > 0 ? al * ux : 0;
  S.ay = al > 0 ? al * uy : 0;
  // Keep the drift inside the field and short of either goal line.
  const drift = span / (m + 1);
  const dir = c.side === "O" ? 1 : -1;
  const py = c.y + ly * drift;
  const px = c.x + lx * drift;
  let cut = 1;
  if (S.end !== true) {
    if ((dir > 0 && ((c.y < GOAL_OPP && py > GOAL_OPP - 0.05) || (c.y > 0 && py < 0.05))) || (dir < 0 && ((c.y > 0 && py < 0.05) || (c.y < GOAL_OPP && py > GOAL_OPP - 0.05)))) cut = 0;
    if (px < Math.min(c.x, 0.1) || px > Math.max(c.x, FIELD_WIDTH - 0.1)) cut = 0;
  }
  if (!cut) {
    S.m = 14;
  }
  S.lx = lx;
  S.ly = ly;
  S.rx = mx - (S.ax * span) / (S.n + 1) - (lx * span) / (S.m + 1);
  S.ry = my - (S.ay * span) / (S.n + 1) - (ly * span) / (S.m + 1);
}

// One step of the struggle. Returns `end` once he is down.
export function struggleStep(state, dt) {
  const T = state.tackle;
  const S = state.struggle;
  const c = state.byId[T.carrier];
  const t = state.t;
  if (!S.ready) fitPath(state, T, S, c, dt);
  const span = S.span;
  const u = clamp((t - S.s0) / span, 0, 1);
  const fa = (span * (1 - left(u, S.n + 1))) / (S.n + 1);
  const fl = (span * (1 - left(u, S.m + 1))) / (S.m + 1);
  // The driven part: speed 12 u (1 - u)^2, most of it early.
  const u2 = u * u;
  const fr = u2 * (6 - 8 * u + 3 * u2);
  const nx = S.x0 + S.ax * fa + S.lx * fl + S.rx * fr;
  const ny = S.y0 + S.ay * fa + S.ly * fl + S.ry * fr;
  c.vx = (nx - c.x) / dt;
  c.vy = (ny - c.y) / dt;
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
    if (joins && g < CONTACT.help && u < 0.85) {
      h = { id: d.id, ox, oy };
      S.holds.push(h);
      T.helpers.push({ id: d.id, t });
      if (T.kind === "wrap" && T.helpers.length >= 2) T.kind = "gang";
    }
    if (h) {
      const l = len(h.ox, h.oy) || 1;
      const pull = Math.min(l, T.kind === "drag" ? 0.85 : 0.65) / l;
      const ex = c.x + h.ox * pull - d.x;
      const ey = c.y + h.oy * pull - d.y;
      const fade = u > 0.75 ? (1 - u) * 4 : 1;
      shift(d, c.vx + ex * 4 * fade, c.vy + ey * 4 * fade, CONTACT.join + u * 8, dt);
      d.faceTarget = { x: c.x, y: c.y };
    } else if (d.down > 0) downStep(state, d, dt);
    else if (joins && u < 0.85) {
      d.faceTarget = null;
      const sp = clamp(4 + g, 4, 7.5);
      shift(d, c.vx * 0.7 - (ox / g) * sp, c.vy * 0.7 - (oy / g) * sp, 9, dt);
    } else if (g > 14 || d.blockedUntil > t) brake(d, dt, 0.6);
    else {
      // The rest pull up around the pile.
      d.faceTarget = g < 5 ? { x: c.x, y: c.y } : null;
      const sp = clamp((g - 2.6) * 0.9, 0, 5);
      shift(d, (-ox / g) * sp, (-oy / g) * sp, d.attrs.decel || 5, dt);
    }
  }
  const mates = c.side === "O" ? state.offense : state.defense;
  for (const p of mates) if (p !== c) brake(p, dt, 0.6);
  if (t < T.t1 - 1e-9) return null;
  c.x = T.spot.x;
  c.y = T.spot.y;
  c.vx = 0;
  c.vy = 0;
  T.t1 = t;
  T.stage = "down";
  state.struggle = null;
  return S.end;
}
