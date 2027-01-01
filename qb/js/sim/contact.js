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
import { hypot, atan2, sin, cos } from "./math.js";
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
  keep: { stride: 0.95, gather: 1, adjust: 0.86, contested: 0.88 },
  keepDeep: 0.9, // over the shoulder
  keepEdge: 0.86, // along the sideline
  keepSpread: 0.12,
  secure: 0.5, // seconds he holds his line after the catch
  secureBend: 0.4, // radians a second he bends meanwhile
  secureSpread: 0.3,
  ease: 1.1, // seconds over which he comes round upfield
  build: 1.7, // yd/s^2 he builds speed at after the catch
  buildOpen: 3.2, // and with grass in front of him
  // Carrying.
  carry: 0.5, // share of top speed in traffic
  carryOpen: 0.8, // with nobody in front
  room: [3, 14], // yards of room ahead from traffic to open
  carryTurn: 0.7,
  look: 0.2, // seconds between looks for a lane
  laneMax: 1.05, // radians off straight upfield he will run
  laneCost: 0.9, // what a radian off upfield costs him, in seconds of margin
  stick: 0.25, // margin a new lane has to win by
  cutMin: 0.5, // radians of change that make a cut
  cutKeep: 0.92,
  cutFor: 0.55,
  cutGap: 0.9, // seconds between cuts
  gather: 3.6, // yd/s he meets a tackler at
  gatherSpread: 1.2,
  gatherFor: 0.75, // seconds before contact that he gathers
  // Pursuit.
  chase: 0.66,
  chaseFar: 0.74,
  far: 16,
  chaseSpread: 0.06,
  chaseAway: 0.9, // share of top speed after a carrier who has broken away
  away: [1.2, 3], // seconds of the carry over which that builds
  foresee: 0.6, // how much pursuers expect him to turn upfield
  lever: 0.25, // extra seconds of lead a pursuer in front takes
  breakFor: 0.7, // seconds before contact that a tackler breaks down
  breakMin: 0.3,
  match: 0.55, // share of the carrier's motion a set tackler goes with
  give: 0.8, // most yd/s he gives ground at
  close: 2.6, // yd/s he closes at when set
  closeFar: 1.3, // and more for each yard beyond arm's length
  reach: 1.15, // yards from which a tackle is made
  dive: 1.75, // and from which he dives at the legs
  // Escapes.
  escape: 0.13, // chance a carry's first tackle is missed
  escapeAgain: 0.5, // share of that left after each escape
  escapeAt: 0.5, // seconds before contact that it is settled
  escapeCost: 0.85, // share of speed kept through it
  missDown: { juke: 1.1, cut: 0.9, spin: 1.0, stiff: 1.2 },
  // The struggle, by kind: seconds [lo, hi] and yards [lo, hi].
  kinds: {
    wrap: { dur: [0.6, 1.25], gain: [0.4, 2.8], fall: 0.4 },
    gang: { dur: [0.7, 1.25], gain: [0.2, 2.4], fall: 0.38 },
    drag: { dur: [1.15, 1.6], gain: [2.4, 4.8], fall: 0.45 },
    dive: { dur: [0.5, 0.7], gain: [0.8, 2.4], fall: 0.4 },
    hit: { dur: [0.5, 0.68], gain: [-0.9, 0.5], fall: 0.38 },
    sack: { dur: [0.45, 0.75], gain: [0.3, 0.9], fall: 0.35 },
  },
  gainScale: 1,
  hit: 0.22, // share of head-on tackles that drive him back
  drag: 0.45, // share from behind that are dragged out
  lowCut: 0.12, // share from the front-side taken low
  help: 1.5, // yards from which a second man joins
  helpFrom: 5, // yards within which a second man comes to join
  helpShare: 0.8,
  join: 14, // yd/s^2 a tackler takes up the carrier's motion at
};

const dice = (state, what) => createRng(`${state.setup.seed ?? 1}:${state.setup.throwSeed ?? 0}:${what}`);
const tri = (g) => g.next() + g.next() - 1; // -1..1, peaked in the middle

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
  const e = Math.sqrt(ex * ex + ey * ey);
  const lim = acc * dt;
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  p.vx += ex;
  p.vy += ey;
  if (p.kin) {
    p.kin.want = Math.sqrt(wx * wx + wy * wy);
    p.kin.asked = true;
  }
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
  startCarry(state, r, keep);
}

// ------------------------------------------------------------ the carry

// The carrier's plan. `lane` is radians off straight upfield, + toward +x.
export function startCarry(state, c, keep = 0.9) {
  const g = dice(state, "carry");
  const v = speedOf(c);
  const dir = c.side === "O" ? 1 : -1;
  c.faceTarget = null;
  c.held = 1;
  c.carry = {
    t0: state.t, v, dir,
    keep: clamp(keep + tri(g) * CONTACT.keepSpread, 0.65, 1.12),
    bend: Math.max(0.05, CONTACT.secureBend + tri(g) * CONTACT.secureSpread * 1.5),
    meet: CONTACT.gather + tri(g) * CONTACT.gatherSpread * 1.4,
    lane: 0, lookT: 0, cutT: -9, move: -1, room: 8, threat: null, ttc: 9,
    escapes: 0, rolls: 0, pace: v,
  };
  const chasers = c.side === "O" ? state.defense : state.offense;
  for (const d of chasers) {
    d.chase = { pace: tri(g) * CONTACT.chaseSpread * 1.5, close: 1 + tri(g) * 0.5, roll: 0, until: 0, kind: "", fx: 0, fy: 0, fvx: 0, fvy: 0, block: -1 };
    d.gathering = null;
    d.held = 1;
  }
  return c.carry;
}

const laneX = (lane) => sin(lane);
const laneY = (lane, dir) => cos(lane) * dir;
const free = (d, t) => !(d.down > 0) && !(d.blockedUntil > t);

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
    for (const d of chasers) {
      if (d.down > 0) continue;
      const dx = px - d.x;
      const dy = py - d.y;
      const g = Math.sqrt(dx * dx + dy * dy);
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

// +1 when turning from heading `a` to `b` goes left.
const sideOf = (a, b) => (angleDiff(a, b) >= 0 ? 1 : -1);
const laneHead = (lane, dir) => atan2(laneY(lane, dir), laneX(lane));

function pickLane(state, c, k, chasers, v, since) {
  const t = state.t;
  k.lookT = t + CONTACT.look;
  const sp = Math.max(4, v);
  const score = (lane) => laneRoom(c, k, chasers, lane, sp, t) - CONTACT.laneCost * Math.abs(lane) * 0.5;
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
  const change = Math.abs(best - k.lane);
  if (change >= CONTACT.cutMin && v > 3 && since > CONTACT.secure) {
    if (t - k.cutT < CONTACT.cutGap) return;
    addMove(state, c, "cut", sideOf(laneHead(k.lane, k.dir), laneHead(best, k.dir)), CONTACT.cutFor);
  } else if (change > CONTACT.cutMin && since > CONTACT.secure && t - k.cutT < CONTACT.cutGap) return;
  k.lane = best;
}

// Settle, a moment before contact, whether this tackle is made.
function settle(state, c, k, d, chasers) {
  const q = d.chase;
  const g = dice(state, `escape:${k.rolls++}`);
  let p = CONTACT.escape * (0.5 + 0.65 * (c.attrs.agility ?? 0.75));
  for (let i = 0; i < k.escapes; i++) p *= CONTACT.escapeAgain;
  // Harder to escape with a second man there or against the sideline.
  for (const o of chasers) if (o !== d && free(o, state.t) && hypot(o.x - c.x, o.y - c.y) < 3.5) p *= 0.6;
  if (Math.min(c.x, FIELD_WIDTH - c.x) < 3) p *= 0.5;
  q.until = state.t + 1.5;
  q.roll = g.chance(p) ? 2 : 1;
  if (q.roll === 1) return;
  const v = speedOf(c);
  const head = v > 1 ? atan2(c.vy, c.vx) : (k.dir * Math.PI) / 2;
  const rel = angleDiff(head, atan2(d.y - c.y, d.x - c.x));
  const abs = Math.abs(rel);
  const big = c.pos === "TE" || c.pos === "FB" || c.pos === "RB" || c.pos === "LB";
  let kind;
  const u = g.next();
  if (abs > 1.9) kind = u < 0.6 ? "spin" : "stiff";
  else if (abs > 0.9) kind = u < (big ? 0.6 : 0.35) ? "stiff" : u < 0.8 ? "spin" : "cut";
  else if (v < 3) kind = u < 0.5 ? "spin" : "juke";
  else kind = u < 0.6 ? "juke" : u < (big ? 0.85 : 0.72) ? "stiff" : "cut";
  q.kind = kind;
  // Away from him, unless that runs out of the field.
  let side = rel > 0 ? -1 : 1;
  if (Math.abs(rel) < 0.15) side = g.chance(0.5) ? 1 : -1;
  const swing = kind === "juke" ? 0.85 : kind === "cut" ? 0.65 : kind === "spin" ? 0.5 : 0.2;
  // A left turn moves the lane toward -x going up the field.
  const dl = -side * k.dir * swing;
  const base = clamp(atan2(cos(head), sin(head) * k.dir), -1.2, 1.2);
  let lane = base + dl;
  const ex = c.x + laneX(lane) * 4;
  if (ex < 2 || ex > FIELD_WIDTH - 2) {
    side = -side;
    lane = base - dl;
  }
  k.lane = clamp(lane, -1.3, 1.3);
  k.lookT = state.t + 0.7;
  addMove(state, c, kind, side, kind === "juke" ? 0.6 : kind === "spin" ? 0.6 : 0.5);
  // The tackler commits to where the carrier was going.
  q.fx = c.x;
  q.fy = c.y;
  q.fvx = c.vx;
  q.fvy = c.vy;
  q.ft = state.t;
}

// One step of the carrier. `out` is -1 or 1 when he means to step out of
// bounds on that side.
export function carryStep(state, c, chasers, boost, dt, out = 0) {
  const k = c.carry || startCarry(state, c);
  const a = c.attrs;
  const t = state.t;
  const v = speedOf(c);
  const since = t - k.t0;
  const dir = k.dir;
  const hx = v > 1 ? c.vx / v : laneX(k.lane);
  const hy = v > 1 ? c.vy / v : laneY(k.lane, dir);

  // Who is in front, and who reaches him first.
  let room = 30;
  let threat = null;
  let ttc = 9;
  for (const d of chasers) {
    if (!free(d, t)) continue;
    const dx = d.x - c.x;
    const dy = d.y - c.y;
    const g = Math.sqrt(dx * dx + dy * dy) || 1e-6;
    const ahead = dy * dir;
    if (ahead > -1) {
      const r = Math.max(0, ahead) + Math.max(0, Math.abs(dx) - 2) * 0.8;
      if (r < room) room = r;
    }
    if (g > 10) continue;
    const rvx = d.vx - c.vx;
    const rvy = d.vy - c.vy;
    const closing = -(dx * rvx + dy * rvy) / g;
    const front = (dx * hx + dy * hy) / g;
    // A man in front will come for him even if he is standing now.
    const rate = Math.max(closing, front > 0.5 ? Math.max(v, 3) * front + 0.5 : 0);
    if (rate <= 0.3) continue;
    const when = Math.max(0, g - CONTACT.reach) / Math.max(rate, 1.5);
    if (when < ttc) {
      ttc = when;
      threat = d;
    }
  }
  k.room += (room - k.room) * Math.min(1, dt * (since < 0.05 ? 60 : 5));
  k.threat = threat ? threat.id : null;
  k.ttc = ttc;

  if (threat && ttc < CONTACT.escapeAt && !out) {
    const q = threat.chase;
    if (!q.roll || t > q.until) settle(state, c, k, threat, chasers);
  }

  if (out) {
    go(c, out, 0.35 * dir, Math.max(4.5, v), 6, dt, 1, 0.8, true, 1);
    return;
  }
  if (t >= k.lookT && since > 0.1) pickLane(state, c, k, chasers, v, since);

  const open = clamp((k.room - CONTACT.room[0]) / (CONTACT.room[1] - CONTACT.room[0]), 0, 1);
  const cruise = a.speed * Math.min(0.95, lerp(CONTACT.carry, CONTACT.carryOpen, open) * boost);
  const move = k.move >= 0 && t < state.moves[k.move].t1 ? state.moves[k.move] : null;
  const dodging = threat && threat.chase.roll === 2;

  // Pace: through the catch he eases to what that catch keeps, then builds.
  const held = k.v * k.keep;
  let want;
  if (since < CONTACT.secure) {
    want = lerp(k.v, held, since / CONTACT.secure);
    if (k.v < 3.5) want = Math.max(want, Math.min(cruise, k.v + since * CONTACT.build * 0.7));
    k.pace = want;
  } else {
    const build = lerp(CONTACT.build, CONTACT.buildOpen, open * clamp((since - 0.4) / 0.8, 0, 1));
    k.pace = k.pace < cruise ? Math.min(cruise, k.pace + build * dt) : Math.max(cruise, k.pace - 1.2 * dt);
    want = k.pace;
  }
  if (move) {
    const u = (t - move.t0) / (move.t1 - move.t0);
    const keep = move.kind === "cut" ? CONTACT.cutKeep : move.kind === "spin" ? CONTACT.escapeCost - 0.1 : move.kind === "stiff" ? 0.93 : CONTACT.escapeCost;
    want = Math.min(want, Math.max(2.5, k.pace * lerp(keep, 1, clamp((u - 0.5) * 2, 0, 1))));
  }
  let dec = 0.6;
  if (threat && !dodging && ttc < CONTACT.gatherFor) {
    // He gathers to meet the tackler.
    const dx = threat.x - c.x;
    const dy = threat.y - c.y;
    const front = (dx * hx + dy * hy) / (Math.sqrt(dx * dx + dy * dy) || 1);
    if (front > 0.2) {
      const w = clamp(1 - ttc / CONTACT.gatherFor, 0, 1) * clamp((front - 0.2) / 0.4, 0, 1);
      const met = Math.min(want, lerp(want, Math.min(want, k.meet), Math.min(1, w * 1.6)));
      // (Just caught, he has less time to gather.)
      want = since < 0.3 ? lerp(want, met, 0.5) : met;
      dec = 0.9;
    }
  }
  if (v < k.pace - 0.8 && since > CONTACT.secure && !move) k.pace = v + 0.8;

  // Heading.
  let tx = laneX(k.lane);
  let ty = laneY(k.lane, dir);
  // Keep off the sideline.
  const edge = Math.min(c.x, FIELD_WIDTH - c.x);
  if (edge < 3 && tx * (c.x < FIELD_WIDTH / 2 ? -1 : 1) > 0) tx *= clamp((edge - 1.2) / 1.8, 0, 1);
  let turn = CONTACT.carryTurn;
  if (move && move.kind !== "stiff") turn = 1;
  const moving = k.v >= CONTACT.stride;
  if (moving && since < CONTACT.ease && v > 1.6 && !(move && dodging)) {
    // Holding his line through the catch, then curving round.
    const cur = atan2(c.vy, c.vx);
    let diff = angleDiff(cur, atan2(ty, tx));
    const w = clamp((since - CONTACT.secure * 0.6) / (CONTACT.ease - CONTACT.secure * 0.6), 0, 1);
    // Caught coming back toward his own goal, he plants once it is secure.
    if (Math.abs(diff) > 2 && since > CONTACT.secure * 0.7) turn = 1;
    else {
      const most = lerp(k.bend, 1.6, w * w) * dt * 3;
      diff = clamp(diff, -most, most);
      tx = cos(cur + diff);
      ty = sin(cur + diff);
      turn = Math.min(1, (lerp(k.bend, 1.6, w * w) * Math.max(v, 2)) / a.lat);
    }
  }
  go(c, tx, ty, want, Math.max(cruise, 7), dt, turn, dec, true, 1);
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

// One step of a pursuer.
export function chaseStep(state, d, c, dt) {
  const k = c.carry || startCarry(state, c);
  const q = d.chase;
  const a = d.attrs;
  const t = state.t;
  const dir = k.dir;
  const dx = c.x - d.x;
  const dy = c.y - d.y;
  const g = Math.sqrt(dx * dx + dy * dy) || 1e-6;
  const ux = dx / g;
  const uy = dy / g;
  const v = speedOf(c);
  const since = t - k.t0;
  if (q.block >= 0) {
    state.blocks[q.block].t1 = t;
    q.block = -1;
  }
  if (q.roll && t > q.until) q.roll = 0;

  // Beaten by a move: he goes where the carrier was headed.
  if (q.roll === 2 && t - q.ft < 0.6) {
    const s = t - q.ft + 0.15;
    const fx = q.fx + q.fvx * s - d.x;
    const fy = q.fy + q.fvy * s - d.y;
    const fl = Math.sqrt(fx * fx + fy * fy) || 1;
    const sp = clamp(fl * 2.5, 2.5, 6);
    shift(d, (fx / fl) * sp, (fy / fl) * sp, a.decel * 1.1, dt);
    d.faceTarget = { x: c.x, y: c.y };
    return;
  }

  const ahead = -dy * dir; // yards he is in front of the carrier
  const away = clamp((since - CONTACT.away[0]) / (CONTACT.away[1] - CONTACT.away[0]), 0, 1);
  const far = clamp((g - 5) / (CONTACT.far - 5), 0, 1);
  let cruise = a.speed * Math.min(0.97, lerp(lerp(CONTACT.chase, CONTACT.chaseFar, far), CONTACT.chaseAway, away * (ahead < 6 ? 1 : 0.5)) + q.pace);

  // Where the carrier is going: pursuers expect him to come upfield.
  const w = CONTACT.foresee * clamp((g - 2) / 8, 0, 1);
  const up = Math.max(v, Math.min(k.pace + 1, 6), 4);
  const pvx = lerp(c.vx, laneX(k.lane) * up * 0.6, w);
  const pvy = lerp(c.vy, Math.max(c.vy * dir, up * 0.85) * dir, w);
  const dv = speedOf(d);
  const eff = clamp(lerp(Math.max(2, d.vx * ux + d.vy * uy), cruise, clamp(g / 12, 0.3, 0.8)), 3, cruise);
  let ti = meetTime(dx, dy, pvx, pvy, eff);
  let tx;
  let ty;
  if (ti < 0 || ti > 5) {
    // He can't get there on this line: take a deep angle and run.
    cruise = Math.max(cruise, a.speed * lerp(0.8, CONTACT.chaseAway, away));
    ti = meetTime(dx, dy, pvx, pvy, Math.max(cruise, hypot(pvx, pvy) + 0.8));
    if (ti < 0) ti = clamp(g / 6, 0.5, 3);
    ti = Math.min(ti, 5);
    tx = c.x + pvx * ti;
    ty = c.y + pvy * ti;
  } else {
    const lead = ahead > 1 ? ti + CONTACT.lever * clamp(g / 8, 0, 1) : ti;
    tx = c.x + pvx * lead;
    ty = c.y + pvy * lead;
  }
  tx = clamp(tx, 0.5, FIELD_WIDTH - 0.5);
  ty = dir > 0 ? Math.min(ty, GOAL_OPP + 1) : Math.max(ty, -1);

  // How soon they meet, and whether he is in the carrier's way.
  const into = -(c.vx * ux + c.vy * uy); // carrier's speed toward him
  const closing = into + d.vx * ux + d.vy * uy;
  const when = Math.max(0, g - CONTACT.reach) / Math.max(closing, into + 1, 2);
  // Sideways offset of the pursuer from the carrier's line.
  const hx = v > 1 ? c.vx / v : 0;
  const hy = v > 1 ? c.vy / v : dir;
  const along = -(dx * hx + dy * hy); // >0: pursuer in front
  const off = Math.abs(dx * hy - dy * hx);
  const set = along > 0.3 && off < 1.2 + Math.max(0, along) * 0.45;
  const near = g < 3.2 || (set && when < CONTACT.breakFor && g < 8);

  if (near) {
    if (set && d.gathering == null && when > 0.12 && state.breakdowns.length < 40) {
      d.gathering = state.breakdowns.length;
      state.breakdowns.push({ id: d.id, t0: t, t1: t + CONTACT.breakMin });
    }
    if (d.gathering != null) {
      const b = state.breakdowns[d.gathering];
      if (b.t1 < t) b.t1 = t;
    }
    // Close under control: go with the carrier and take away the gap.
    const gapLeft = Math.max(0, g - CONTACT.reach * 0.8);
    const rate = (CONTACT.close + CONTACT.closeFar * gapLeft) * q.close;
    let wx;
    let wy;
    if (set || along > 0) {
      // Along his line: give a little ground at most. Across it: mirror him.
      const mAlong = Math.min(CONTACT.give, v * CONTACT.match);
      const cvAlong = c.vx * hx + c.vy * hy;
      const lx = c.vx - hx * cvAlong;
      const ly = c.vy - hy * cvAlong;
      // Aim at where he will be.
      const s = clamp(gapLeft / Math.max(2, rate + v * 0.6), 0, 0.5);
      let ax = dx + c.vx * s;
      let ay = dy + c.vy * s;
      const al = Math.sqrt(ax * ax + ay * ay) || 1;
      ax /= al;
      ay /= al;
      // The part of the closing that runs against the carrier is shared with him.
      const against = Math.max(0, -(ax * hx + ay * hy));
      const own = Math.max(0.6, rate - v * against * 0.75);
      wx = lx + hx * mAlong + ax * own;
      wy = ly + hy * mAlong + ay * own;
      // Mirror his sideways drift across the field.
      const mirror = clamp((c.x + c.vx * 0.3 - d.x) * 2.2, -4.5, 4.5);
      if (set) wx = lerp(wx, mirror + c.vx * 0.5, 0.5);
      const cap = Math.max(cruise, 5);
      const ws = Math.sqrt(wx * wx + wy * wy);
      if (ws > cap) {
        wx *= cap / ws;
        wy *= cap / ws;
      }
      d.faceTarget = ws < 4.5 ? { x: c.x, y: c.y } : null;
      shift(d, wx, wy, a.decel, dt);
      return;
    }
    // From behind or level: run onto his hip.
    const s = clamp(g / 8, 0.1, 0.35);
    d.faceTarget = null;
    endBreak(state, d);
    const sp = Math.max(cruise, Math.min(a.speed * 0.95, v + 1.8));
    go(d, dx + c.vx * s, dy + c.vy * s, sp, a.speed, dt, 1, 1, true, 1);
    return;
  }
  if (d.gathering != null && g > 4) endBreak(state, d);
  d.faceTarget = null;
  let want = cruise;
  // In his way further off: arrive under control.
  if (set) {
    const roomLeft = Math.max(0, g - CONTACT.reach) * 0.6;
    want = Math.min(want, Math.sqrt(9 + 2 * a.decel * 0.8 * roomLeft));
  }
  if (into < -2) want = Math.max(want, Math.min(a.speed * 0.93, -into + 1.5));
  go(d, tx - d.x, ty - d.y, want, a.speed, dt, 0.9, 0.9, true, 1);
}

// A pursuer held up by a blocker.
export function heldStep(state, d, c, dt) {
  const q = d.chase;
  if (q && q.block < 0 && state.blocks && c.side === "O") {
    let by = null;
    let bd = 2.5;
    for (const p of state.offense) {
      if (p === c) continue;
      const g = hypot(p.x - d.x, p.y - d.y);
      if (g < bd) {
        bd = g;
        by = p;
      }
    }
    if (by) {
      q.block = state.blocks.length;
      state.blocks.push({ by: by.id, on: d.id, t0: state.t, t1: null, kind: "stalk" });
    }
  }
  endBreak(state, d);
  const dx = c.x - d.x;
  const dy = c.y - d.y;
  const g = hypot(dx, dy) || 1;
  shift(d, (dx / g) * 1.8, (dy / g) * 1.8, 9, dt);
}

// A man on the ground after a miss.
export function downStep(state, d, dt) {
  d.down = Math.max(0, d.down - dt);
  shift(d, 0, 0, 9, dt);
}

// Whether this pursuer gets his hands on the carrier now: 0 no, 1 made,
// 2 missed.
export function tryTackle(state, c, d) {
  const k = c.carry;
  const q = d.chase;
  if (!k || !q) return 0;
  const dx = c.x - d.x;
  const dy = c.y - d.y;
  const g = Math.sqrt(dx * dx + dy * dy) || 1e-6;
  if (g > 2.6) return 0;
  const t = state.t;
  const closing = -((c.vx - d.vx) * dx + (c.vy - d.vy) * dy) / g;
  if (q.roll && t > q.until) q.roll = 0;
  if (d.blockedUntil > t) {
    if (g > 0.8 || d.tackleCd > t) return 0;
    d.tackleCd = t + 0.8;
    return dice(state, `arm:${k.rolls++}`).chance(0.5) ? 1 : 0;
  }
  if (q.roll === 2) {
    // He has gone by, or run through the arms.
    const contact = q.kind === "stiff" || q.kind === "spin";
    if (g < (contact ? 1.3 : 1.0) || (closing < 0.5 && t - q.ft > 0.2) || t - q.ft > 0.6) {
      missed(state, c, d);
      return 2;
    }
    return 0;
  }
  const reach = CONTACT.reach;
  // Beaten or being run past, he leaves his feet.
  const behind = -(dx * c.vx + dy * c.vy) < 0.5 * g * speedOf(c);
  const diving = g >= reach && g < CONTACT.dive && behind && closing < 1.2 && speedOf(d) > 3.5 && t - k.t0 > 0.4;
  if (g >= reach && !diving) return 0;
  if (!q.roll) {
    settle(state, c, k, d, c.side === "O" ? state.defense : state.offense);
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
  const kind = (q && q.kind) || "juke";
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
  for (const d of state.defense) {
    if (!free(d, state.t) || (d.chase && d.chase.roll === 2)) continue;
    const inside = (c.x - d.x) * edge;
    if (inside < 0.4) continue;
    const g = hypot(d.x - c.x, d.y - c.y);
    if (g > 2.2) continue;
    // Only from beside or behind him, and once he is moving toward the line.
    if (d.y - c.y > 1.2) continue;
    if (k && state.t - k.t0 < 0.25) continue;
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
  const chasers = c.side === "O" ? state.defense : state.offense;
  const scripted = end === true;

  // Who else gets there in time to share it.
  const joiners = [];
  const cands = [];
  for (const d of chasers) {
    if (d === by || d === c) continue;
    endBreak(state, d);
    if (!free(d, t)) continue;
    const o = hypot(d.x - c.x, d.y - c.y);
    if (o < CONTACT.helpFrom) cands.push({ id: d.id, o });
  }
  cands.sort((p, q) => p.o - q.o);
  const most = scripted ? 2 : g.chance(0.3) ? 2 : 1;
  for (const o of cands) {
    if (joiners.length >= most) break;
    const p = (scripted ? 1 : CONTACT.helpShare) * clamp(1.25 - o.o / CONTACT.helpFrom, 0.15, 1) * (sack ? 0.5 : 1);
    if (g.chance(p)) joiners.push(o.id);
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
  const w = clamp(0.5 + (u - 0.5) * 0.5 + tri(g) * 0.5, 0, 1);
  const dur = lerp(K.dur[0], K.dur[1], u);
  let gain = lerp(K.gain[0], K.gain[1], w);
  if (!sack && kind !== "hit") gain *= CONTACT.gainScale * clamp(0.6 + v / 10, 0.7, 1.25);

  // The way he is carried.
  const hx = cos(head);
  const hy = sin(head);
  const px = (c.x - by.x) / (gap || 1); // away from the tackler
  const py = (c.y - by.y) / (gap || 1);
  let mx;
  let my;
  let fall = "forward";
  if (sack) {
    mx = px * gain;
    my = py * gain;
    fall = "back";
  } else if (kind === "hit") {
    // Driven back off the hit, or stood up.
    mx = px * 0.5 * Math.abs(gain) + hx * 0.2;
    my = dir * gain;
    fall = "back";
  } else {
    // On along his run and downfield, pushed off the tackler's side.
    const push = from === "behind" ? 0.1 : kind === "drag" ? 0.15 : 0.45;
    let ax = hx * 0.55 + px * push;
    let ay = hy * 0.55 + dir * 0.75 + py * push * 0.5;
    if (ay * dir < 0.35) ay = 0.35 * dir;
    const l = hypot(ax, ay) || 1;
    mx = (ax / l) * gain;
    my = (ay / l) * gain;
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

  if (c.carry && c.carry.move >= 0 && state.moves[c.carry.move].t1 > t) state.moves[c.carry.move].t1 = t;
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

// Fit the path to the spot on the first step, since a caller may move it.
function fitPath(state, T, S, c, dt) {
  S.ready = true;
  S.x0 = c.x;
  S.y0 = c.y;
  S.s0 = state.t - dt;
  let span = T.t1 - S.s0;
  const mx = T.spot.x - c.x;
  const my = T.spot.y - c.y;
  const L = hypot(mx, my);
  // A long way to the spot takes longer.
  const need = L / 4.2;
  if (need > span) {
    const fall = T.t1 - T.fallT;
    span = Math.min(need, 2.2);
    T.t1 = S.s0 + span;
    T.fallT = T.t1 - fall;
  }
  // Momentum carries in. Where it would swing him far past the spot, the
  // excess is taken out over the first moments (S.ex, S.ey).
  const vx = c.vx;
  const vy = c.vy;
  const ux = L > 0.05 ? mx / L : 0;
  const uy = L > 0.05 ? my / L : 1;
  let al = vx * ux + vy * uy;
  let lx = vx - al * ux;
  let ly = vy - al * uy;
  al = clamp(al, -4 / span, (3 * L + 2) / span);
  const ll = hypot(lx, ly);
  const cap = 5 / span;
  if (ll > cap) {
    lx *= cap / ll;
    ly *= cap / ll;
  }
  S.vx = al * ux + lx;
  S.vy = al * uy + ly;
  S.ex = vx - S.vx;
  S.ey = vy - S.vy;
  // Keep the swing inside the field and short of either goal line.
  const sw = 0.148 * span;
  const dir = c.side === "O" ? 1 : -1;
  const py = c.y + S.vy * sw;
  if (S.end !== true && ((dir > 0 && py > GOAL_OPP - 0.05 && c.y < GOAL_OPP) || (dir < 0 && py < 0.05 && c.y > 0) || (dir > 0 && py < 0.05 && c.y > 0))) {
    S.ey += S.vy;
    S.vy = 0;
  }
}

// One step of the struggle. Returns `end` once he is down.
export function struggleStep(state, dt) {
  const T = state.tackle;
  const S = state.struggle;
  const c = state.byId[T.carrier];
  const t = state.t;
  if (!S.ready) fitPath(state, T, S, c, dt);
  const span = T.t1 - S.s0;
  const el = t - S.s0;
  const u = clamp(el / span, 0, 1);
  // A curve that leaves contact at his own velocity and ends at rest on the spot.
  const u2 = u * u;
  const u3 = u2 * u;
  const b1 = (u3 - 2 * u2 + u) * span;
  const b2 = 3 * u2 - 2 * u3;
  // Excess momentum dies away within the first fifth of a second.
  const e = clamp(el / 0.25, 0, 1);
  const b3 = 0.25 * e * (1 - e) * (1 - e);
  const nx = S.x0 + S.vx * b1 + S.ex * b3 + (T.spot.x - S.x0) * b2;
  const ny = S.y0 + S.vy * b1 + S.ey * b3 + (T.spot.y - S.y0) * b2;
  c.vx = (nx - c.x) / dt;
  c.vy = (ny - c.y) / dt;
  T.stage = t >= T.fallT ? "fall" : "drive";
  const chasers = c.side === "O" ? state.defense : state.offense;
  for (const d of chasers) {
    if (d === c) continue;
    let h = null;
    for (const q of S.holds) if (q.id === d.id) h = q;
    const ox = d.x - c.x;
    const oy = d.y - c.y;
    const g = Math.sqrt(ox * ox + oy * oy) || 1e-6;
    const joins = !h && S.joiners.includes(d.id);
    if (joins && g < CONTACT.help && u < 0.85) {
      h = { id: d.id, ox, oy };
      S.holds.push(h);
      T.helpers.push({ id: d.id, t });
      if (T.kind === "wrap" && T.helpers.length >= 2) T.kind = "gang";
    }
    if (h) {
      const l = Math.sqrt(h.ox * h.ox + h.oy * h.oy) || 1;
      const pull = Math.min(l, T.kind === "drag" ? 0.85 : 0.65) / l;
      const ex = c.x + h.ox * pull - d.x;
      const ey = c.y + h.oy * pull - d.y;
      const fade = u > 0.8 ? (1 - u) * 5 : 1;
      shift(d, c.vx + ex * 5 * fade, c.vy + ey * 5 * fade, CONTACT.join + (1 - u) * 10, dt);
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
