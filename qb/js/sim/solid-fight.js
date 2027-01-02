// Pair rules for rushers and blockers (see solid-rules.js), and the way a
// rusher who is through takes round the bodies between him and the
// quarterback.
//
// A rusher coming free finds his own way round each body in his lane, on
// the side he won to, and keeps his pace doing it. The man he beat gives
// way off that lane, and so do others standing in it. solid.js only keeps
// the bodies from overlapping.

import { clamp } from "./geom.js";
import { sin, cos } from "./math.js";
import { gapOf } from "./solid-read.js";

export const FIGHT_RULES = {
  on: true,
  // Contact with a rusher coming through.
  hip: 0.82, // share of the free gap he keeps off the man he beat
  tight: 0.86, // and off anyone else in the trenches
  give: 0.05, // share of a correction he takes off the man he beat
  giveFree: 0.12, // off another man with nobody in his hands
  giveHeld: 0.3, // off a pair still locked up
  giveMate: 0.3, // off a teammate coming behind him
  giveCome: 0.5, // and a rusher still on his way to his blocker
  // Finding the way round.
  look: 0.55, // seconds ahead he sees a body in his lane
  reach: 3.2, // yards
  margin: 0.06, // yards beyond touching he aims for
  bend: 22, // yd/s per second he bends across at
  bendMost: 3.2, // most yd/s across
  mine: 0.55, // share of the way round he takes himself off a free man
  mineHeld: 0.8, // and off a locked pair
  make: 16, // yd/s per second the other man makes way at
  makeMost: 3, // most yd/s
  makeHeld: 1.6, // and a locked pair
  // A rusher nobody blocked, paced to arrive on time (rs.due in pocket.js).
  pacedBend: 0.5, // most yd/s across for each yd/s he is going on at
  pacedMine: 0.4, // share of the way round he takes himself off a locked pair
  pacedLate: 0.6, // seconds past that time he still keeps to it
  pacedHeld: 0.15, // share of a correction he takes off a locked pair
  // Winning back what the way round costs.
  pace: 1.06, // scale on a winner's closing speed
  burst: 1.25, // scale on the speed he leaves the block with
  drive: 1.12, // scale on how hard he gathers pace
  plain: 0.04, // more share of top speed in the plainer pocket
  twistTurn: 1.5, // scale on how hard a crashing tackle turns in to his blocker
  // Before the win.
  round: 1.25, // radians round the blocker an inside winner has come at least
  plainHip: 1.0, // radians the plainer pocket's blocker is turned off his line
  plainBuild: 0.6, // seconds over which that happens
  settle: 1.0, // seconds before the win inside which a helper no longer changes it
  tell: 6, // steps between fresh forecasts of the win
  every: 3, // steps between looks for a body in the lane
};

const K = FIGHT_RULES;
const len = (x, y) => Math.sqrt(x * x + y * y);
export const wayOn = (state) => K.on && state.solid === 1;

// Whether `p` is a rusher coming through at a quarterback with the ball.
function coming(state, p) {
  const rs = p.rush;
  return !!rs && rs.phase === "free" && !(p.down > 0) && !(p.blockedUntil > state.t) && !(p.solid && p.solid.tie !== null);
}
// Or on his way to the man who will block him.
const nearing = (state, p) => !!p.rush && p.rush.phase === "approach" && !!p.rush.blockerId && !(p.down > 0) && !(p.blockedUntil > state.t);
// Whether nobody blocked him and he is paced to his time at the quarterback.
const paced = (state, rs) => rs.due != null && state.t < rs.due + K.pacedLate && !(rs.blockerId && rs.onT != null && rs.shedAt != null);
const trench = (p) => p.pos === "OL" || !!p.rush || (p.side === "O" && !!p.block && p.status === "blocking");
const railed = (o) => (!!o.screenBlock && !!o.screenBlock.engaged) || (!!o.solid && (o.solid.role === 5 || o.solid.fixed || o.solid.rail));

function settle(out, a, r, gap, give) {
  out.gap = gap;
  out.give = a === r ? give : 1 - give;
  out.avoid = false;
  out.kind = "";
  return true;
}

// Adjusts `out` for the pair a, b. True when this settles the pair.
export function fightRule(state, a, b, how, out) {
  if ((!a.rush && !b.rush) || !K.on || how !== "play" || state.phase !== "live") return false;
  if (!a.solid || !b.solid || state.runFit || state.qbRunner) return false;
  const ca = coming(state, a);
  const cb = coming(state, b);
  if (a === state.qb || b === state.qb) return false;
  if (!ca && !cb) {
    // Rushers on their way in slip past one another.
    if (a.side !== "D" || b.side !== "D" || !a.rush || !b.rush || a.down > 0 || b.down > 0) return false;
    const na = nearing(state, a);
    const nb = nearing(state, b);
    if (!na && !nb) return false;
    return settle(out, a, na ? a : b, out.gap * K.tight, na && nb ? 0.5 : K.giveCome);
  }
  if (ca && cb) {
    // The nearer man has the right of way.
    const qb = state.qb;
    const da = (a.x - qb.x) * (a.x - qb.x) + (a.y - qb.y) * (a.y - qb.y);
    const db = (b.x - qb.x) * (b.x - qb.x) + (b.y - qb.y) * (b.y - qb.y);
    return settle(out, a, da <= db ? a : b, out.gap * K.tight, K.giveMate);
  }
  const r = ca ? a : b;
  const o = ca ? b : a;
  if (!trench(o)) {
    // A teammate in coverage lets a blitzer through.
    if (o.side !== "D" || o.down > 0 || railed(o) || !paced(state, r.rush)) return false;
    settle(out, a, r, out.gap * K.tight, K.give);
    out.avoid = true;
    return true;
  }
  if (railed(o)) return false;
  if (o.side === "D" && o.down > 0) return false;
  const O = o.solid;
  if (r.rush.blockerId === o.id || O.was === r.id) return settle(out, a, r, out.gap * K.hip, K.give);
  return settle(out, a, r, out.gap * K.tight, O.tie !== null ? (paced(state, r.rush) ? K.pacedHeld : K.giveHeld) : K.giveFree);
}

// ------------------------------------------------------------ the way round

const NEAR = []; // scratch for one call
let near = 0;

// Whether he runs a path of his own, off the straight line at the
// quarterback or his blocker: the end left alone on a boot, who waits
// outside or chases the fake, and either man of a twist crossing over.
// solid.js keeps those clear of other bodies.
function ownPath(state, rs) {
  if (rs.contain || rs.chaseFake) return true;
  if (rs.crash) return rs.phase === "approach";
  return !!rs.loop && (rs.phase === "approach" || state.t < rs.loop.delay + 0.5);
}

// Once a step, before any pair is looked at.
export function fightStep(state, dt, how) {
  if (!K.on || how !== "play" || state.phase !== "live" || state.qbRunner || state.runFit || !(dt > 0)) return;
  const R = state.rushers;
  if (!R) return;
  const beat = Math.round(state.t * 60);
  for (let i = 0; i < R.length; i++) {
    const r = R[i];
    const rs = r.rush;
    if (!rs || rs.phase === "engaged") continue;
    const look = (beat + i) % K.every === 0;
    if (!look && !rs.round) continue;
    if (ownPath(state, rs)) {
      if (rs.round) rs.round = null;
      continue;
    }
    if (coming(state, r)) {
      if (!rs.readsScreen) wayRound(state, r, state.qb, dt, look);
    } else if (nearing(state, r)) {
      const b = state.byId[rs.blockerId];
      if (b) wayRound(state, r, b, dt, look);
    }
  }
}

// How crowded the ground is at (x, y), leaving out `o`.
function crowd(o, x, y) {
  let c = 0;
  for (let i = 0; i < near; i++) {
    const p = NEAR[i];
    if (p === o) continue;
    const dx = p.x + p.vx * 0.25 - x;
    const dy = p.y + p.vy * 0.25 - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < 1.6) c += 1.6 - d2;
  }
  return c;
}

function gather(list, r, qb) {
  const R = K.reach;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    const dx = p.x - r.x;
    if (dx > R || dx < -R) continue;
    const dy = p.y - r.y;
    if (dy > R || dy < -R || p === r || p === qb) continue;
    if (trench(p)) NEAR[near++] = p;
  }
}

// `qb` is whom he is going at: the quarterback, or his blocker.
// With `look` he picks the body to go round; between looks he keeps to it.
function wayRound(state, r, qb, dt, look) {
  const rs = r.rush;
  const toBlock = qb !== state.qb;
  let ux = qb.x - r.x;
  let uy = qb.y - r.y;
  const far = len(ux, uy);
  if (far < 1) return;
  ux /= far;
  uy /= far;
  const go = r.vx * ux + r.vy * uy;
  if (go < -0.5) return;
  near = 0;
  if (look) {
    if (!toBlock) gather(state.offense, r, qb);
    gather(state.defense, r, qb);
  } else {
    const p = state.byId[rs.round];
    if (p && !(toBlock && p.side === "O")) NEAR[near++] = p;
  }
  if (!near) {
    if (rs.round) rs.round = null;
    return;
  }
  const lx = -uy;
  const ly = ux;
  const pace = Math.max(go, 3);
  // The first body in the lane.
  let o = null;
  let soon = 9;
  let across = 0;
  let need = 0;
  for (let i = 0; i < near; i++) {
    const p = NEAR[i];
    const dx = p.x - r.x;
    const dy = p.y - r.y;
    const along = dx * ux + dy * uy;
    if (along < -0.1 || along > far - 0.3) continue;
    // A teammate going the same way is no obstacle.
    const his = p.vx * ux + p.vy * uy;
    if (p.side === "D" && p.rush.phase !== "engaged" && his > pace - 1.5) continue;
    const room = (r.solid && p.solid ? r.solid.r + p.solid.r : gapOf(r, p)) * (rs.blockerId === p.id ? K.hip : K.tight) + K.margin;
    const t = Math.max(0, along - room * 0.6) / Math.max(1.5, pace - his);
    if (t > K.look || t >= soon) continue;
    const c = (dx + p.vx * t * 0.5) * lx + (dy + p.vy * t * 0.5) * ly;
    if (Math.abs(c) > room + (rs.round === p.id ? 0.15 : 0)) continue;
    o = p;
    soon = t;
    across = c;
    need = room;
  }
  if (!o) {
    if (rs.round) rs.round = null;
    return;
  }
  const own = rs.blockerId === o.id;
  const k = toBlock ? null : o.block;
  if (k && k.offOf === r.id) {
    // The blocker has picked his way off the lane (stepOff in pocket.js):
    // he goes by on the other side. +1 is to the left of his lane.
    rs.round = o.id;
    rs.roundSide = -k.offSide;
  } else if (rs.round !== o.id) {
    let side = across > 0 ? -1 : 1;
    if (Math.abs(across) < (own ? 0.3 : 0.2)) {
      const lean = (rs.winSide || rs.side || 1) * lx;
      const score = crowd(o, o.x - lx * 0.9, o.y - ly * 0.9) - crowd(o, o.x + lx * 0.9, o.y + ly * 0.9) + (own ? lean * 0.8 : 0) - across * 2;
      side = score >= 0 ? 1 : -1;
    }
    rs.round = o.id;
    rs.roundSide = side;
  }
  const sx = lx * rs.roundSide;
  const sy = ly * rs.roundSide;
  const want = need + across * rs.roundSide; // yards still to open across
  if (want <= 0) return;
  const O = o.solid;
  const held = !!O && O.tie !== null;
  const fixed = railed(o) || !!o.screenBlock;
  const rate = Math.min(5, want / Math.max(0.15, soon + 0.1));
  const short = rate - ((r.vx - o.vx) * sx + (r.vy - o.vy) * sy);
  if (short <= 0) return;
  const timed = !toBlock && paced(state, rs);
  const mine = fixed ? 1 : held ? (timed ? K.pacedMine : K.mineHeld) : K.mine;
  // His own bend, keeping his pace.
  const lat = r.vx * sx + r.vy * sy;
  const put = clamp((timed ? Math.min(K.bendMost, K.pacedBend * Math.max(go, 2)) : K.bendMost) - lat, 0, Math.min(short * mine, K.bend * dt));
  if (timed && put > 0) {
    // Held back to his time, he goes on at that pace while he bends.
    const top = Math.max(len(r.vx, r.vy), r.attrs.speed);
    r.vx += sx * put;
    r.vy += sy * put;
    const w = len(r.vx, r.vy);
    if (w > top) {
      r.vx *= top / w;
      r.vy *= top / w;
    }
  } else if (put > 0) {
    const v = Math.max(2, len(r.vx, r.vy));
    r.vx += sx * put;
    r.vy += sy * put;
    const w = len(r.vx, r.vy);
    if (w > v) {
      r.vx *= v / w;
      r.vy *= v / w;
    }
  }
  if (fixed) return;
  // The other man makes way.
  const his = -(o.vx * sx + o.vy * sy);
  const give = clamp((held ? K.makeHeld : K.makeMost) - his, 0, Math.min(short - put, K.make * dt));
  if (give <= 0) return;
  const gx = -sx * give;
  const gy = -sy * give;
  o.vx += gx;
  o.vy += gy;
  if (held) {
    // The pair gives way together.
    const d = state.byId[O.tie];
    if (d && d !== o) {
      d.vx += gx;
      d.vy += gy;
    }
    const b = d && d.rush && d.rush.blockerId ? state.byId[d.rush.blockerId] : null;
    if (b && b !== o) {
      b.vx += gx;
      b.vy += gy;
    }
  }
}

// ------------------------------------------------------------ before the win

// How far round his blocker a winner in the plainer pocket has come, 0..1.
export function plainHip(state, rs) {
  if (!wayOn(state) || state.phase !== "live" || rs.shedAt == null) return 0;
  const u = clamp(1 - (rs.shedAt - state.t) / K.plainBuild, 0, 1);
  return u * u * (3 - 2 * u);
}

// Turns the way (x, y) from rusher to blocker off the rusher's winning
// side. Fills `out`.
export function offHip(rs, x, y, hip, out) {
  const a = K.plainHip * hip;
  let px = -y;
  let py = x;
  if (px * (rs.winSide || 1) > 0) {
    px = -px;
    py = -py;
  }
  const c = cos(a);
  const s = sin(a);
  out.x = x * c + px * s;
  out.y = y * c + py * s;
  return out;
}
