// The shape of the pocket on the measured clock: where each blocker sets,
// how deep the line gives ground as the play goes on, how long blocks hold,
// and how a rusher works his move and comes off a block. rush.js keeps who
// blocks whom.
//
// Figures from NFL tracking and tape: the interior is about 3.5, 4.6 and
// 5.7 yards deep at 1.5, 2 and 2.5 s, the tackles 4.3, 6.1 and 6.8. Tackles
// set nearly straight back, half a yard out by 1 s, and bend in after, so
// the pocket narrows late (7.5, 6.8, 5.9 yards wide). A winner spends about
// half a second on the blocker's hip and leaves with his speed. On a short
// drop the interior anchors longer and the tackles still ride up the arc.
//
// State a picture may read: d.rush.shedAt, d.rush.winSide, d.rush.move,
// d.rush.hip (0..1, how far onto the hip he is), d.rush.threat (0..1, how
// near he is to winning) and s.blocks.

import { clamp } from "./geom.js";
import { hypot, sin, cos, atan2 } from "./math.js";
import { createRng } from "./rng.js";
import { steer, brake, accelAt } from "./players.js";
import { LINE_SPLIT } from "./field.js";
import { FIGHT_RULES, wayOn } from "./solid-fight.js";
import { lineWear } from "./line-engine.js";
import { afterThrowOpen } from "./line-late.js";

export const POCKET = {
  // How long a block holds.
  hold: 1.0, // scale on the drawn time
  holdAdd: 1.12, // seconds added, for the later clock
  tie: 0.9, // share of a drop's lateness (against `tieAt`) added too
  tieAt: 2.0,
  beatTie: 0.5, // and of how much longer than `beatsAt` its rhythm runs
  beatsAt: 1.0,
  edgeSooner: 0.1, // seconds sooner an edge rusher wins, for his longer way in
  wear: 1.3, // extra rate blocks wear per unit of collapse
  owed: 0.6, // share of a late pickup taken off the hold
  owedFrom: 0.9,
  firstWin: 1.0, // seconds after the top of the drop before which no block is lost
  beatWin: 0.15, // and after the last beat of a straight drop
  lastWin: 2.8, // seconds after the last beat by which even a won rep gives way
  soonest: 0.5, // seconds of hold past the last beat that the first win is drawn in toward
  keep: 0.5, // share of the hold beyond that which the first winner keeps
  keepRest: 0.8, // and the others
  hot: 0.22, // share of snaps on which that pressure shows inside the rhythm
  // The pocket's shape: [t, yards] of the blockers, for a drop `deep` deep.
  deep: 7.7,
  fit: 0.5, // how much the pocket's depth follows the drop's
  fitOut: 0.3, // and the tackles', who ride their man up the arc on any drop
  inside: [[0, 0.75], [0.4, 1.15], [0.8, 1.75], [1.0, 2.15], [1.5, 3.5], [2.0, 4.5], [2.5, 5.75], [3.0, 6.3], [4.0, 6.7], [6.0, 7.0]],
  outside: [[0, 0.75], [0.4, 1.45], [0.8, 2.3], [1.0, 2.8], [1.5, 4.2], [2.0, 5.9], [2.5, 7.05], [3.0, 7.3], [4.0, 7.6], [6.0, 7.9]],
  wide: [[0, 0], [0.5, 0.3], [1.0, 0.55], [1.5, 0.55], [2.0, 0.2], [2.5, -0.25], [3.0, -0.4], [6.0, -0.45]], // yards a tackle is out from his stance
  squeeze: [[0, 1], [1.5, 1], [2.5, 0.88], [4, 0.85]], // share of his stance width a guard keeps
  spare: 1.3, // yards shallower an inside man with nobody to block sets
  spread: 0.4, // yards of give that differ from rep to rep
  inSpread: 0.6, // share of that, and of a move's push, inside
  fakeLag: 0.55, // share of a play fake the line spends selling run
  room: 2.05, // yards an interior blocker stays in front of the launch point
  roomEarly: 0.75, // and more while he anchors, given up from 2 s on
  roomOut: 0.2, // and a tackle
  clear: 2.75, // yards a held rusher stays off the quarterback
  hitchGive: 0.2, // share of a hitch up that comes off that
  level: 0.1, // yards in front of the quarterback a tackle stops giving
  arc: 3.3, // yards outside the quarterback a held edge rusher stays
  // A quarterback rolling out at a held edge rusher.
  rollAt: 1.2, // yd/s across the pocket from which the tackle sees him go
  lane: 2.2, // yards upfield of his path the tackle rides his man
  wash: 5.5, // yd/s the pair is ridden at
  brush: 1.4, // yards from which a held rusher he runs into comes off the block
  grab: 0.2, // seconds an edge rusher ridden up the arc needs to get a hand on him
  // An engaged pair once he has taken off.
  swing: 1.8, // rad/s the pair turns round to stay between him and its rusher
  swingHip: 3, // and as that rusher wins
  shove: 2.6, // fastest the pair gives way to him
  left: 0.8, // yd/s a pair he has run past works after him
  ride: 1.2, // yd/s a blocker closes on or backs off a rusher something else drives
  apart: 0.7, // yards inside which a pair stops closing
  // A quarterback climbing into his own line.
  climbFrom: 1.5, // yards up from the launch point before it costs
  climbCost: 1.5, // extra rate an inside block wears per yard beyond that
  climbClear: 2.0, // yards a held inside rusher then stays off him
  climbLost: 0.6, // yards beyond that at which a rusher beside him comes off
  // Feet.
  gap: 0.88, // yards between an engaged pair
  meet: 1.15, // yards at which hands meet
  gain: 4, // how hard a man closes on his spot (1/s)
  ease: 9, // yd/s per second a pair changes pace
  setEase: 7, // and a blocker in his set
  setIn: 2.6, // fastest set inside
  setOut: 3.3, // and outside
  give: 3.2, // fastest an engaged pair travels inside
  giveOut: 4.4, // and outside
  comeIn: 4.2, // yd/s an interior rusher comes off the ball
  comeOut: 6.5, // and an edge rusher
  comeDeep: 7.5, // and a blitzer from depth
  backUp: 2.6, // yards in front of the launch point a back meets his man
  // The win.
  build: 0.6, // seconds before the win that he works onto the hip
  press: 0.7, // yards the pair is carried on as he gains the hip
  fight: 0.3, // yards a settled pair sways on a boot
  // The fight once the pocket has settled.
  workFrom: 2.3, // seconds from the snap at which it starts
  workTurn: 2.1, // seconds one move and its counter take
  workRest: 0.55, // share of it worked by a man who isn't the first to win
  workRide: 0.8, // yards on up the arc an edge rusher is ridden
  workArc: 0.35, // yards up and down it he then works
  workBend: 0.4, // and in and out
  workSide: 0.35, // yards an inside pair slides across
  workGive: 0.3, // and gives and takes back
  workTurnIn: 0.5, // radians an inside rusher works from shoulder to shoulder
  workTurnOut: 0.4, // and an edge rusher
  workBehind: 0.7, // yards past the quarterback an edge rusher is ridden
  // Pressure building before the win.
  threat: 1.3, // seconds before the win that he starts to gain ground
  threatHot: 1.9, // and on a snap where it shows early
  threatLean: 0.45, // radians toward his winning shoulder that takes him
  threatGo: 0.45, // yards the pair is carried in
  threatClear: 0.35, // yards nearer the quarterback he may come
  crossSwing: 4.5, // rad/s an edge rusher crosses his blocker's face at
  carry: 0.45, // seconds he carries on round the hip after it
  burst: 0.8, // speed added as he leaves the block
  finish: 4.8, // yd/s a winner closes at
  finishLate: 0.8, // more per unit of collapse
  square: 14, // yd/s per second a winner turns onto a quarterback in the pocket
  chase: 0.86, // share of top speed against a quarterback on the move
  // A rusher nobody blocks.
  free: 0.92, // share of top speed, as other drivers of a free rusher read it
  freeGo: 0.95, // and in this pocket
  freeDue: 0.95, // seconds after the top of the drop before which he doesn't arrive
  freeWait: 1.0, // most of that he spends reading before he comes
  freeRun: 6.2, // yd/s he means to come at once he does
  recover: 6.0, // yd/s an end who bit on a boot's fake comes back at
  // Double teams.
  doubleFrom: 0.35, // seconds before a spare blocker joins a neighbour
  doubleOut: 1.4, // and a spare tackle, who takes his set first
  helpGo: 5, // yd/s a spare blocker goes to chip a free rusher at
  doubleReach: 4,
  doubleHold: 0.5, // seconds more a doubled rusher needs
  doubleGive: 0.35, // yards less ground a doubled pair gives
  chip: 0.55, // share of speed a chipped free rusher keeps for a moment
  // The pressure read.
  close: 6.5, // yd/s a rusher nobody blocked is reckoned to close at
  closeWon: 3.5, // and one who beat his block
  warn: 0.8, // share of the time left on a block that counts
  held: 0.7, // seconds more a held rusher needs where another driver reads it
  feel: 1.0, // share of the time left on a block that is felt in the pocket
  feelHot: 0.6, // and of the first winner's on a snap where it shows early
  feelClose: 6.5, // yd/s the way in is reckoned at for that
  mudFrom: 0.42, // seconds after the last beat before which it doesn't muddy
  mudHot: -0.3, // and on a snap where it shows early
  hurryFrom: 0.5, // and before which it doesn't hurry
  feelVary: 0.1, // seconds either way those differ from snap to snap
  trail: 5.6, // yd/s a beaten blocker trails a scramble at
  // Room between bodies in the pocket.
  body: 0.8, // yards two men in the pocket keep between them
  bodyLine: 0.7, // and two pairs of the line
  bodyTwo: 0.65, // and a man doubling from the pair he joined
  part: 6, // how hard they part (1/s)
  partTop: 2.6, // fastest they part
  partEase: 11, // yd/s per second a man parting may change pace at
  laneRoom: 1.05, // yards a back looks for round the spot he meets his man at
  laneMost: 1.8, // farthest across from the straight way in he looks
  laneGo: 2.5, // yd/s that spot shifts at
  stepOff: 2.2, // yd/s a beaten blocker gives way off his man's path
  behind: 0.9, // yards behind that man he chases
  heels: 0.65, // yards a lineman stays off a quarterback dropping behind him
  byQb: 0.85, // yards a rusher gives the quarterback once the ball is out
  byKeep: 0.97, // share of his pace he keeps each step as he goes by
  byEase: 12, // yd/s per second he turns off him at
  byEarly: 0.3, // seconds before the release that he starts to
};

// How each move is run.
//   lean   share of the way round to the outside shoulder he works at
//   deep   yards more the pair gives
//   out    yards wider the pair travels
//   pace   scale on how fast he comes
//   build  scale on the time spent getting onto the hip
//   hip    radians round the blocker at the win
//   burst  scale on the speed he leaves with
//   show   share he shows the other way first
export const MOVES = {
  speed: { lean: 0.55, deep: 0.45, out: 0.3, pace: 1.08, build: 1.3, hip: 1.45, burst: 1.15, show: 0 },
  power: { lean: 0, deep: 0.5, out: -0.1, pace: 1.05, build: 0.7, hip: 1.0, burst: 0.9, show: 0 },
  inside: { lean: 0.5, deep: -0.15, out: 0.1, pace: 1.0, build: 1.15, hip: 1.3, burst: 1.05, show: 0.6 },
  swim: { lean: 0.25, deep: 0, out: 0, pace: 0.97, build: 0.85, hip: 1.3, burst: 1.1, show: 0.25 },
};
const EDGE_MOVES = ["speed", "speed", "speed", "power", "power", "inside", "swim"];
const IN_MOVES = ["power", "power", "swim", "swim", "inside", "inside", "speed"];

function at(rows, t) {
  const n = rows.length;
  let a = rows[0];
  if (t <= a[0]) return a[1];
  const z = rows[n - 1];
  if (t > z[0]) return z[1];
  // The first row at or after t.
  let lo = 1;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t <= rows[mid][0]) hi = mid;
    else lo = mid + 1;
  }
  const b = rows[lo];
  if (!(t <= b[0])) return z[1];
  a = rows[lo - 1];
  return a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]);
}
const smooth = (u) => {
  const k = clamp(u, 0, 1);
  return k * k * (3 - 2 * k);
};
const dist = (a, b) => hypot(a.x - b.x, a.y - b.y);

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

// Travel with a moving spot.
function follow(p, tx, ty, fvx, fvy, top, rate, dt, gain = POCKET.gain) {
  let wx = fvx + (tx - p.x) * gain;
  let wy = fvy + (ty - p.y) * gain;
  const w = hypot(wx, wy);
  if (w > top) {
    wx *= top / w;
    wy *= top / w;
  }
  ease(p, wx, wy, rate, dt);
}

function face(p, x, y) {
  if (p.faceTarget) {
    p.faceTarget.x = x;
    p.faceTarget.y = y;
  } else p.faceTarget = { x, y };
}

// Whether this snap's line plays the shaped pocket. A screen inside another
// play (`s.screen.option`) keeps the line in, so it does too.
export const shaped = (state) => !!state.pocket && !state.runBlocking && !(state.screen && !state.screen.option);

const seedOf = (state) => state.setup.seed ?? 1;
const lastBeatOf = (d) => d.setTime + (d.hitches || 0) * (d.beat || 0.45);

// How well his blocker holds, as blockSkill in rush.js, which has already
// scaled the drawn time. Holds are fitted here without it and it scales the
// whole of the result, so that neither the added time nor the earliest win
// waters it down.
function keepSkill(state, rs) {
  const b = rs.blockerId ? state.byId[rs.blockerId] : null;
  const k = b && b.pos !== "OL" && b.blockSkill ? b.blockSkill : 1;
  if (k !== 1 && !rs.whole && Number.isFinite(rs.winT)) rs.skill = k;
  return rs.skill || 1;
}

export function startPocket(state) {
  state.blocks = [];
  const d = state.drop;
  const g = createRng(`${seedOf(state)}:pocket`);
  // Runs, options and called screens keep the plainer pocket. (`s.screen`
  // is set after this.)
  if (d.run || d.rpo || d.option || d.shovel || (state.playDef && state.playDef.family === "screen")) {
    for (const r of state.rushers) {
      if (!r.rush) continue;
      const k = keepSkill(state, r.rush);
      r.rush.winT = ((r.rush.winT / k) * PLAIN.hold + PLAIN.holdAdd) * k;
      dressRush(state, r, g);
    }
    return;
  }
  const late = (d.setTime - POCKET.tieAt) * POCKET.tie;
  state.pocket = {
    x: state.ballX + (state.bootSide || 0) * 7,
    depth: d.setDepth,
    scale: clamp(1 + ((d.setDepth - POCKET.deep) / POCKET.deep) * POCKET.fit, 0.62, 1.15),
    scaleOut: clamp(1 + ((d.setDepth - POCKET.deep) / POCKET.deep) * POCKET.fitOut, 0.7, 1.1),
    lag: d.fake ? d.fake * POCKET.fakeLag : 0,
    boot: d.boot ? state.bootSide || 0 : 0,
    shift: 0, // yards the pocket has slid with a quarterback who moved
    up: 0, // yards he has climbed on purpose past what the pocket has room for
    give: g.range(-0.25, 0.25),
    timed: false, // whether holds have been fitted to the planned beats
    partT: 0,
    last: lastBeatOf(d), // the last beat a throw is on time for
    lead: null, // the rusher due to win first
    second: null, // and the edge rusher due soonest after him
    hot: false,
    vary: 0,
    flow: 1,
  };
  for (const r of state.rushers) {
    const rs = r.rush;
    if (!rs) continue;
    const k = keepSkill(state, rs);
    rs.winT = ((rs.winT / k) * POCKET.hold + POCKET.holdAdd + late - (rs.edge ? POCKET.edgeSooner : 0)) * k;
    // Even a rep the blocker won gives way long after the last beat.
    const won = !Number.isFinite(rs.winT) && !!rs.blockerId;
    if (won) rs.winT = Math.max(3, lastBeatOf(d) + POCKET.lastWin + g.range(0, 0.6));
    if (won) rs.whole = true;
    dressRush(state, r, g);
  }
  for (const b of state.blockers) if (b.block) dressBlock(state, b, g);
  const h = createRng(`${seedOf(state)}:pocket:hot:${state.concept}:${state.coverageKey}`);
  state.pocket.hot = h.next() < POCKET.hot;
  state.pocket.flow = h.next() < 0.5 ? -1 : 1;
  state.pocket.vary = h.range(-1, 1) * POCKET.feelVary;
}

// Beats are planned after the rush is set up. A long progression is given
// some of the extra time it takes.
function timeHolds(state) {
  const d = state.drop;
  const P = state.pocket;
  P.timed = true;
  if (state.lastBeat === undefined) return;
  const more = d.straight ? (state.lastBeat - d.setTime - POCKET.beatsAt) * POCKET.beatTie : 0;
  P.last = Math.max(state.lastBeat, (state.beats && state.beats.length ? state.beats[0] : d.setTime) + (d.beat || 0.45));
  let first = Infinity;
  for (const r of state.rushers) {
    const rs = r.rush;
    if (!rs || !rs.blockerId || !Number.isFinite(rs.winT)) continue;
    const k = rs.skill || 1;
    rs.winT = rs.whole ? rs.winT + state.lastBeat - lastBeatOf(d) : Math.max(0.8, rs.winT / k + more) * k;
    const due = dueOf(state, rs);
    if (due < first) {
      first = due;
      P.lead = r.id;
    }
  }
  let next = Infinity;
  for (const r of state.rushers) {
    const rs = r.rush;
    if (!rs || !rs.blockerId || r.id === P.lead || !Number.isFinite(rs.winT)) continue;
    const b = state.byId[rs.blockerId];
    const due = dueOf(state, rs) + (b && b.block && b.block.role === "out" ? 0 : 5);
    if (due < next) {
      next = due;
      P.second = r.id;
    }
  }
}
const dueOf = (state, rs) => {
  const b = state.byId[rs.blockerId];
  return rs.winT / (rs.skill || 1) + (rs.whole ? 9 : 0) + (b && b.pos !== "OL" ? 0.4 : 0);
};

export function dressRush(state, r, g = createRng(`${seedOf(state)}:pocket:${r.id}`)) {
  const rs = r.rush;
  if (!state.pocket) {
    rs.move = g.pick(rs.edge ? PLAIN_EDGE : PLAIN_IN);
    rs.winSide = rs.move === "inside" ? -rs.side : rs.move === "speed" ? rs.side : g.chance(0.5) ? 1 : -1;
    rs.shedAt = null;
    rs.give = g.range(-0.5, 0.5);
    rs.held = -1;
    return;
  }
  const b = rs.blockerId ? state.byId[rs.blockerId] : null;
  const out = !!rs.edge || !!(b && (b.label === "LT" || b.label === "RT"));
  rs.move = g.pick(out ? EDGE_MOVES : IN_MOVES);
  rs.winSide = rs.move === "inside" ? -rs.side : rs.move === "speed" ? rs.side : out ? rs.side : g.chance(0.5) ? 1 : -1;
  rs.shedAt = null;
  rs.give = g.range(-1, 1) * POCKET.spread;
  rs.held = -1;
  rs.hip = 0;
  rs.onT = null;
  rs.ox = 0;
  rs.oy = 1;
  rs.drove = -1;
  rs.od = POCKET.gap;
  rs.dbl = null;
  rs.doubled = false;
  keepSkill(state, rs);
  rs.wait = 0;
  rs.due = null;
  rs.chipped = 0;
  rs.ridden = 0;
  rs.eyes = false;
  rs.lastX = r.vx;
  rs.lastY = r.vy;
  rs.sway = g.range(0, 6.28);
  rs.threat = 0;
  rs.by = 0; // the side he goes by the quarterback on after the throw
  rs.byX = rs.byY = 0;
  if (b && b.block && state.pocket && state.t > 0) dressBlock(state, b, g);
}

function roleOf(state, b, r) {
  if (b.pos === "OL") return b.label === "LT" || b.label === "RT" ? "out" : "in";
  if (b.pos === "TE" && (!r || r.pos === "EDGE" || r.pos === "DL")) return Math.abs(b.home.x - state.ballX) > 2 * LINE_SPLIT ? "out" : "in";
  return "back";
}

function dressBlock(state, b, g) {
  const k = b.block;
  const r = k.rusherId ? state.byId[k.rusherId] : null;
  k.role = roleOf(state, b, r);
  k.side = Math.abs(b.home.x - state.ballX) < 0.3 ? 0 : b.home.x < state.ballX ? -1 : 1;
  k.vary = g.range(-1, 1);
  k.dbl = null;
  k.dblI = -1;
  k.dblSide = 0;
  k.dblT = 0;
  k.stepT = -1;
  k.slide = 0;
  k.laneX = 0; // where a back has shifted his spot to find room
  k.laneY = 0;
  k.laneToX = 0;
  k.laneToY = 0;
  k.laneT = -1;
  k.lastX = b.vx; // his pace a step ago
  k.lastY = b.vy;
  k.offOf = null;
  k.offSide = 1;
  k.by = 0;
  k.byX = k.byY = 0;
}

// ------------------------------------------------------------ the shape

const A = { x: 0.5, y: 0.5 };
const B = { x: 0.5, y: 0.5 };

// Where blocker b means to be at time t. With `out2`, also where he means
// to be at `t2`, which shares most of the working out.
function spotOf(state, b, r, t, out, t2 = 0.5, out2 = null) {
  const P = state.pocket;
  const k = b.block;
  const c = Math.max(0, t - P.lag * smooth(t / 0.6));
  const los = state.los;
  if (k.role === "back") {
    // Up to meet him, on the line from his man to the launch point.
    const ly = los - P.depth;
    if (!r) {
      out.x = P.x + P.shift + (k.side || 1) * 1.2;
      out.y = Math.min(los - 1.5, Math.max(b.home.y, ly + POCKET.backUp));
      if (out2) {
        out2.x = out.x;
        out2.y = out.y;
      }
      return out;
    }
    const side = r.rush.side;
    const up = Math.min(P.depth - 1, POCKET.backUp + Math.max(0, 2.4 - c) * 1.1);
    const dx = r.x - P.x;
    const dy = Math.max(0.5, r.y - ly);
    const l = hypot(dx, dy);
    const reach = Math.min(up * 1.3, Math.max(1.6, l - 0.6));
    out.x = P.x + P.shift + (Math.abs(dx) < 0.4 ? side * 0.5 : (dx / l) * reach);
    out.y = ly + Math.max(1.2, (dy / l) * reach);
    if (out2) spotOf(state, b, r, t2, out2);
    return out;
  }
  const rs = r && r.rush;
  const home = b.home.x - state.ballX;
  const outside = k.role === "out";
  const start = los - b.home.y;
  const mid = b.label === "C";
  const wide = outside ? (Math.max(0, Math.abs(home) - 2 * LINE_SPLIT) > 0.3 ? 0.5 : 1) : 0;
  let push = 0;
  let shove = 0;
  let onT = null;
  if (rs) {
    const mv = MOVES[rs.move];
    push = rs.give + mv.deep * (outside || rs.move !== "speed" ? 1 : 0.4) - (rs.dbl ? POCKET.doubleGive : 0);
    if (!outside) push = 0.1 + (push - 0.1) * POCKET.inSpread;
    shove = (k.side || rs.side) * mv.out;
    onT = rs.onT;
  }
  const give = P.give;
  const fit = (outside ? P.scaleOut : P.scale) - 1;
  const collapse = state.pocketCollapse || 0;
  const early = outside ? 0 : POCKET.roomEarly * clamp((P.depth - 4) / 2.5, 0, 1);
  const least = Math.min(start, 0.75) * 0.8;
  const rows = outside ? POCKET.outside : POCKET.inside;
  for (let i = 0; i < (out2 ? 2 : 1); i++) {
    const now = i ? t2 : t;
    const o = i ? out2 : out;
    const cc = i ? Math.max(0, now - P.lag * smooth(now / 0.6)) : c;
    const grow = smooth((cc - 0.6) / 1.4);
    let depth = at(rows, cc);
    let x;
    if (outside) {
      x = home + k.side * (at(POCKET.wide, cc) * wide + k.vary * 0.2 * grow);
    } else {
      x = home * at(POCKET.squeeze, cc);
      depth -= mid ? 0.1 : 0.15;
    }
    depth += (start - 0.75) * (1 - smooth(cc / 0.8)) * (mid ? 0.5 : 1);
    if (rs) {
      const on = onT === null || onT === undefined ? 0 : smooth((now - onT) / 0.8);
      depth += push * on;
      x += shove * on * (outside ? 1 : 0.6);
    } else depth += k.vary * 0.2 - (outside ? 0.3 : POCKET.spare * (1 - 0.5 * smooth((cc - 1.5) / 1))) * smooth(cc / 1.0);
    depth += give * grow * (outside ? 1 : POCKET.inSpread);
    // The pocket fits the drop it protects.
    depth = depth * (1 + fit * grow) + collapse * 0.5;
    const most = P.depth - (outside ? POCKET.roomOut : POCKET.room + early * (1 - smooth((cc - 1.95) / 0.75))) + collapse * 0.4;
    if (depth > most - 0.6) depth = most - 0.6 + 0.6 * (1 - 1 / (1 + (depth - most + 0.6) / 0.6));
    if (P.boot) {
      // Selling run away from the boot.
      depth = Math.min(depth, start + 1.2 + 1.6 * smooth(now / 3));
      x -= P.boot * 2.2 * smooth(now / 2.5);
    }
    o.x = state.ballX + x + k.slide + P.shift;
    o.y = los - Math.max(depth, least);
  }
  return out;
}

// The way from blocker to rusher when they are square.
function square(state, b, off, out) {
  const P = state.pocket;
  const qb = state.qb;
  const qx = off ? qb.x : P.x + P.shift;
  const qy = off ? qb.y : state.los - P.depth;
  let ux = b.x - qx;
  let uy = Math.max(1.5, b.y - qy);
  const l = hypot(ux, uy) || 1;
  ux /= l;
  uy /= l;
  // Tackles keep their man on the outside half; inside men stay squarer.
  const w = b.block.role === "out" ? 0.85 : b.block.role === "back" ? 1 : 0.6;
  ux *= w;
  uy = uy * w + (1 - w);
  const m = hypot(ux, uy) || 1;
  out.x = ux / m;
  out.y = uy / m;
  return out;
}

// Whether the quarterback has taken himself off his spot.
function moved(state) {
  if (state.scramble || state.qbRunner || state.tucked || state.escapeDir) return true;
  if (state.pocket.boot) return true;
  return !!state.qbSet && Math.abs(state.qb.x - state.pocket.x) > 2.5;
}

// The side he is rolling out to on purpose, or 0.
function rolling(state) {
  const qb = state.qb;
  if (!state.qbSet || state.qbRunner || state.tucked || (state.pocket.boot && !state.scramble)) return 0;
  if (Math.abs(qb.vx) < POCKET.rollAt || Math.abs(qb.vy) > Math.abs(qb.vx)) return 0;
  const mv = state.moveInput;
  return state.scramble || state.escapeDir || (mv && mv.x && !mv.boot) ? Math.sign(qb.vx) : 0;
}

// A quarterback who runs into a held rusher takes him off the block.
function brushOff(state, r) {
  const rs = r.rush;
  const b = state.byId[rs.blockerId];
  rs.winT = Math.min(rs.winT, rs.engagedT);
  rs.phase = "free";
  if (b) {
    if (b.block) b.block.engaged = false;
    b.down = 0.25;
  }
  if (rs.held >= 0) {
    state.blocks[rs.held].t1 = state.t;
    rs.held = -1;
  }
  shedOff(state, r);
}

// Whether a rusher in reach of the quarterback is still held off him. A held
// man comes off his block before he can finish.
export function heldOff(state, r) {
  const rs = r.rush;
  if (!rs || !shaped(state)) return false;
  if (rs.phase === "engaged" && rs.blockerId) {
    brushOff(state, r);
    return true;
  }
  return rs.phase === "free" && rs.ridden > 0 && rs.shedAt !== null && rs.shedAt - rs.ridden < 0.5 && state.t - rs.shedAt < POCKET.grab;
}

// Turn the pair's offset toward (wx, wy) by at most `most` radians.
function swingTo(rs, wx, wy, most) {
  const ang = atan2(rs.ox * wy - rs.oy * wx, rs.ox * wx + rs.oy * wy);
  const a = clamp(ang, -most, most);
  const c = cos(a);
  const n = sin(a);
  const ox = rs.ox * c - rs.oy * n;
  const oy = rs.ox * n + rs.oy * c;
  const l = hypot(ox, oy) || 1;
  rs.ox = ox / l;
  rs.oy = oy / l;
}

// Two bodies meeting hard: the pace they close at is shared out, so neither
// runs through the other.
function absorb(r, b, ux, uy, rate, dt) {
  const closing = (b.vx - r.vx) * ux + (b.vy - r.vy) * uy;
  if (closing <= 0) return;
  const cut = Math.min(closing, rate * dt);
  r.vx += ux * cut * 0.7;
  r.vy += uy * cut * 0.7;
  b.vx -= ux * cut * 0.3;
  b.vy -= uy * cut * 0.3;
}

// Turn (ux, uy) toward world side `side` by `ang` radians.
function turn(ux, uy, side, ang, out) {
  let px = uy;
  let py = -ux;
  if (px * side < 0 || (px === 0 && py > 0)) {
    px = -px;
    py = -py;
  }
  const s = sin(ang);
  const c = cos(ang);
  out.x = ux * c + px * s;
  out.y = uy * c + py * s;
  return out;
}

const rateOf = (state, rs) => 1 + (state.pocketCollapse || 0) * POCKET.wear + (state.qbDrift || 0) * 0.6 * (rs.edge ? 1 : 0.2) + (state.pocket ? state.pocket.up * POCKET.climbCost * (rs.edge ? 0.4 : 1) : 0);
const leftOf = (state, rs) => Math.max(0, rs.winT - rs.engagedT) / rateOf(state, rs);

// The same, counting the collapse still to come (engine.js: it starts 0.35 s
// after the last beat and grows by 0.9 a second).
function dueIn(state, rs, rate) {
  const left = Math.max(0, rs.winT - rs.engagedT);
  if (state.lastBeat === undefined || !Number.isFinite(left)) return left / rate;
  const grow = 0.9 * POCKET.wear;
  const c = state.pocketCollapse || 0;
  if (c >= 1.2) return left / rate;
  const wait = Math.max(0, state.lastBeat + 0.35 - state.t);
  if (left <= wait * rate) return left / rate;
  const rest = left - wait * rate;
  return wait + (Math.sqrt(rate * rate + 2 * grow * rest) - rate) / grow;
}

// Seconds until `left` of a block has worn away, counting the collapse
// still to come and `more` wear a second from time `from` on.
function wornIn(state, left, rate, wear, more = 0, from = 0) {
  if (left <= 0) return 0;
  let t = state.t;
  const c = state.pocketCollapse || 0;
  const grow = state.lastBeat === undefined ? Infinity : state.lastBeat + 0.35;
  const full = grow + 1.2 / 0.9;
  if (t < grow && left <= (grow - t) * rate && !(more && from < grow)) return left / rate;
  let now = rate + (more && t >= from ? more : 0);
  for (let i = 0; i < 4; i++) {
    let next = Infinity;
    if (more && from > t) next = from;
    if (grow > t && grow < next) next = grow;
    if (full > t && full < next) next = full;
    const span = next - t;
    const g = t >= grow && t < full && c < 1.2 ? 0.9 * wear : 0;
    const worn = now * span + 0.5 * g * span * span;
    if (left <= worn || next === Infinity) return t - state.t + (g > 0 ? (Math.sqrt(now * now + 2 * g * left) - now) / g : left / now);
    left -= worn;
    now += g * span;
    if (more && next === from) now += more;
    t = next;
  }
  return t - state.t + left / now;
}

// When a held rusher will be off his block, as near as can be told now.
function foretold(state, r) {
  const rs = r.rush;
  const left = Math.max(0, rs.winT - rs.engagedT);
  const D = state.free && state.free.def;
  const m = D && D.men && D.awake !== null ? D.men[r.id] : null;
  if (m && m.win0 !== null && m.shedAt !== null) return Math.max(state.t, Math.min(m.shedAt, state.t + left / (1 + (state.pocketCollapse || 0) * 0.8)));
  if (state.pocket) return state.t + wornIn(state, left, rateOf(state, rs), POCKET.wear);
  const w = lineWear(state, r);
  const drift = w && w.line ? 0 : (state.qbDrift || 0) * 0.6 * (rs.edge ? 1 : 0.2);
  return state.t + wornIn(state, left, 1 + (state.pocketCollapse || 0) * 0.8 + drift, 0.8, w ? w.more : 0, w ? w.from : 0);
}

// Seconds into the moves a settled pair works.
const workIn = (state, rs, t) => t - Math.max(POCKET.workFrom + state.pocket.lag + (rs.sway / 6.28) * 0.2, rs.onT + 0.5);
const workPhase = (rs, u) => (u / (POCKET.workTurn * (0.9 + (rs.sway / 6.28) * 0.2))) * 6.2832;

// How hard this pair is working them at time t, 0..1.
function working(state, b, r, t) {
  const rs = r.rush;
  const P = state.pocket;
  if (P.boot || rs.onT === null || rs.onT === undefined || !b.block) return 0;
  const u = workIn(state, rs, t);
  if (u <= 0) return 0;
  const role = b.block.role;
  const share = P.lead === r.id || P.second === r.id ? 1 : POCKET.workRest;
  return smooth(u / 0.5) * share * (rs.dbl ? 0.75 : 1) * (role === "back" ? 0.5 : 1);
}

// Where those moves have carried the pair off its spot.
const W0 = { x: 0.5, y: 0.5 };
const W1 = { x: 0.5, y: 0.5 };
// The sine of the line's shared flow, which every inside pair reads at the
// same two moments. Kept by its argument, so it is always the same answer.
const FLOW = new Float64Array([NaN, 0, NaN, 0]);
function flowAt(flow, i) {
  if (FLOW[i] === flow) return FLOW[i + 1];
  FLOW[i] = flow;
  return (FLOW[i + 1] = sin(flow));
}

// `w` is working() at t, `sway` the sine of the pair's phase there (NaN
// when not yet known).
function workAt(state, b, r, t, w, sway, i, out) {
  const rs = r.rush;
  const k = b.block;
  const P = state.pocket;
  out.x = out.y = 0;
  if (w <= 0) return out;
  const u = workIn(state, rs, t);
  const ph = workPhase(rs, u);
  if (sway !== sway) sway = sin(ph);
  if (k.role === "out") {
    // Ridden on up the arc and round behind, then working back and in.
    const side = k.side || rs.side;
    const on = smooth(u / 1.3) * (P.lead === r.id || P.second === r.id ? 1 : 0.7);
    out.y = -(on * POCKET.workRide + sway * POCKET.workArc * w);
    out.x = side * (-on * POCKET.workBend * 0.5 + (cos(ph) - 1) * 0.5 * POCKET.workBend * w + sway * POCKET.workBend * 0.5 * w);
  } else {
    // The inside of the line slides together, so neighbours keep their room.
    const flow = ((t - POCKET.workFrom - P.lag) / (POCKET.workTurn * 1.1)) * 6.2832;
    out.x = P.flow * flowAt(flow, i) * POCKET.workSide * w;
    // Ground given, then taken back as the blocker anchors.
    out.y = -sway * POCKET.workGive * w;
  }
  return out;
}

// The offset this move wants now. Returns working() now, and when that is
// above 0 leaves the sine of its phase in SWAY.
const SWAY = new Float64Array(1);
function wantOffset(state, b, r, away, out) {
  const rs = r.rush;
  const mv = MOVES[rs.move];
  square(state, b, away, out);
  let ux = out.x;
  let uy = out.y;
  const outside = b.block.role === "out";
  const work = rs.move === "swim" || rs.move === "power" ? rs.winSide : rs.side;
  const lean = mv.lean * (outside ? 0.7 : 1) + 0.14 * sin(state.t * 3.1 + rs.sway);
  let side = work;
  const build = POCKET.build * mv.build;
  const left = rs.phase === "engaged" && state.phase === "live" ? (wayOn(state) && Number.isFinite(rs.winT) ? (rs.shedAt != null && rs.held >= 0 ? Math.max(0, rs.shedAt - state.t) : wornIn(state, Math.max(0, rs.winT - rs.engagedT), rateOf(state, rs), POCKET.wear)) : leftOf(state, rs)) : 9;
  const hip = smooth(1 - left / build);
  rs.hip = hip;
  const P = state.pocket;
  const calm = !P.boot && !away;
  let threat = 0;
  if (calm && left < 9 && rs.phase === "engaged") {
    const span = (P.hot && P.lead === r.id ? POCKET.threatHot : POCKET.threat) * (0.8 + 0.2 * mv.build);
    threat = smooth(1 - dueIn(state, rs, rateOf(state, rs)) / span);
  }
  rs.threat = threat;
  // Lean toward winSide.
  let s = lean * (side === rs.winSide ? 1 : -1);
  const w = calm ? working(state, b, r, state.t) : 0;
  if (w > 0) {
    const sway = (SWAY[0] = sin(workPhase(rs, workIn(state, rs, state.t))));
    const to = (outside ? rs.side : rs.sway < 3.14 ? 1 : -1) === rs.winSide ? 1 : -1;
    s += to * sway * (outside ? POCKET.workTurnOut : POCKET.workTurnIn) * w * (1 - 0.5 * threat);
  }
  if (threat > 0) s += (Math.max(s, POCKET.threatLean * (outside && rs.winSide !== rs.side ? 0.3 : 1)) - s) * threat;
  if (mv.show) {
    const pre = smooth(1 - (left - build * 0.6) / 0.5);
    s = s + (-mv.show - s) * pre;
  }
  if (outside && rs.winSide !== rs.side && hip > 0) {
    // Across the face: the inside hip is the one toward the ball.
    const cross = smooth(hip * 1.6);
    ux *= 1 - cross;
    uy += (1 - uy) * cross;
    const l = hypot(ux, uy) || 1;
    ux /= l;
    uy /= l;
  }
  // Inside, a win off the outer shoulder stays nearer the blocker's chest.
  let far = !outside && rs.winSide === rs.side ? Math.min(mv.hip, 0.95) : mv.hip;
  // With bodies that can't pass through each other he comes further round.
  if (hip > 0 && !outside && wayOn(state)) far = Math.max(far, FIGHT_RULES.round);
  s = s + (far - s) * (outside && rs.winSide !== rs.side ? smooth(hip * 1.2) : hip);
  side = s < 0 ? -rs.winSide : rs.winSide;
  turn(ux, uy, side, Math.abs(s), out);
  return w;
}

// ------------------------------------------------------------ records

// Keeps s.blocks and each rusher's shedAt current.
export function trackBlocks(state) {
  const P = state.pocket;
  if (P && !P.timed) timeHolds(state);
  if (P && state.phase === "live" && !P.boot) {
    // The pocket slides a little with a quarterback who moves in it.
    const want = state.qbSet ? clamp(state.qb.x - P.x, -3, 3) * 0.6 : 0;
    P.shift += clamp(want - P.shift, -0.03, 0.03);
    const mv = state.moveInput;
    if (state.climbs || state.steered || (mv && mv.y > 0 && !mv.boot)) P.up = moved(state) ? 0 : clamp(state.qb.y - (state.los - P.depth) - POCKET.climbFrom, 0, 3);
  }
  if (state.solid && state.phase !== "live" && !state.lateHolds) afterThrowOpen(state);
  const R = state.rushers;
  const t = state.t;
  const beat = Math.round(t * 60);
  const live = state.phase === "live";
  const air = state.phase === "air";
  const tell = live && wayOn(state);
  const awake = tell && !!state.free && !!state.free.def && state.free.def.awake !== null;
  for (let i = 0; i < R.length; i++) {
    const r = R[i];
    const rs = r.rush;
    if (!rs) continue;
    if (rs.shedAt === undefined) dressRush(state, r);
    const on = rs.phase === "engaged" && (live || air);
    const held = rs.held >= 0 ? state.blocks[rs.held] : null;
    if (on && (!held || held.by !== rs.blockerId)) {
      if (held) held.t1 = t;
      rs.held = state.blocks.length;
      state.blocks.push({ by: rs.blockerId, on: r.id, t0: t, t1: null, kind: state.runBlocking || (state.rpoRun && state.rpoRun.line) ? "run" : "pass" });
      if (rs.onT === null && shaped(state)) locked(state, r);
    } else if (!on && held) {
      held.t1 = t;
      rs.held = -1;
    }
    if (on && live && Number.isFinite(rs.winT)) {
      if (tell) {
        // Told again every few steps, and at once when the hold changes.
        if (awake || rs.shedAt === null || !(Math.abs(rs.winT - rs.told) < 0.1) || !held || held.by !== rs.blockerId || (beat + i) % FIGHT_RULES.tell === 0) {
          rs.shedAt = foretold(state, r);
          rs.told = rs.winT;
        } else if (rs.shedAt < t) rs.shedAt = t;
      } else rs.shedAt = t + (P ? leftOf(state, rs) : Math.max(0, rs.winT - rs.engagedT) / (1 + (state.pocketCollapse || 0) * 0.8));
    } else if (!on) {
      if (P && rs.phase === "free" && held && live && rs.engagedT >= rs.winT - 1e-6) rs.shedAt = t;
      else if (rs.shedAt !== null && rs.shedAt > t) rs.shedAt = null;
    }
    if (P && (on || rs.eyes)) faceRush(state, r, on);
    if (rs.dbl) {
      const h = state.byId[rs.dbl];
      if (!h || !h.block || h.block.dbl !== r.id) rs.dbl = null;
    }
  }
  if (P) {
    const L = state.blockers;
    for (let i = 0; i < L.length; i++) {
      const b = L[i];
      const k = b.block;
      if (!k || k.stepT === undefined) continue;
      // Handed to another driver: he runs where he goes.
      if (t - k.stepT > 0.05 && b.faceTarget) b.faceTarget = null;
      if (!k.dbl) continue;
      const r = state.byId[k.dbl];
      const live = state.phase === "live" || (state.phase === "air" && k.dblI >= 0 && r && r.rush && r.rush.phase === "engaged");
      if (!live || !r || !r.rush || r.rush.phase === "free" || !r.rush.blockerId || state.t - k.dblT > 0.1) leaveDouble(state, b);
    }
    // A spare who was handed a late rusher.
    const K = state.blocks;
    for (let i = 0; i < K.length; i++) {
      const e = K[i];
      if (e.t1 !== null || e.kind !== "double") continue;
      const k = state.byId[e.by].block;
      if (!k || k.dbl !== e.on) e.t1 = state.t;
    }
    if (shaped(state) && (state.phase === "live" || state.phase === "air")) {
      const dt = state.t - P.partT;
      partBodies(state);
      if (dt > 0 && dt <= 0.1) offQb(state, dt);
    }
  }
}

// A lineman setting back waits for a quarterback still under him, and a
// rusher whose ball has gone pulls up and goes round him.
function offQb(state, dt) {
  const qb = state.qb;
  if (state.phase === "live") {
    const q = state.throwQueue;
    if (q && q.releaseT !== undefined && !q.late && !state.free && !moved(state)) {
      const left = q.releaseT - state.t;
      if (left <= POCKET.byEarly) {
        for (const r of state.rushers) {
          const rs = r.rush;
          if (rs && rs.phase === "free" && rs.by !== undefined && !(r.down > 0)) leanBy(r, qb, rs, left, dt);
        }
      }
    } else if (!q) for (const r of state.rushers) if (r.rush && r.rush.by) r.rush.by = 0;
    if (state.qbSet || state.t > 2) return;
    for (const b of state.blockers) {
      const k = b.block;
      if (!k || k.role === "back" || k.stepT === undefined || state.t - k.stepT > 0.05 || b.vy >= 0) continue;
      const ahead = b.y - qb.y;
      const across = Math.abs(b.x - qb.x);
      if (ahead < 0 || ahead > 1.6 || across > 0.9) continue;
      const most = Math.max(0, -qb.vy) * 0.9 + Math.max(0, ahead - POCKET.heels) * 4 + Math.max(0, across - 0.5) * 6;
      if (-b.vy <= most) continue;
      const cut = Math.min(-b.vy - most, 20 * dt);
      b.vy += cut;
      const r = k.rusherId ? state.byId[k.rusherId] : null;
      if (r && r.rush && r.rush.phase === "engaged" && state.t - r.rush.drove < 0.03) r.vy += cut;
    }
    return;
  }
  for (const r of state.rushers) {
    const rs = r.rush;
    if (!rs || rs.phase === "engaged" || rs.by === undefined || r.down > 0) continue;
    goBy(r, qb, rs, dt);
  }
  for (const b of state.blockers) {
    const k = b.block;
    if (!k || k.by === undefined || state.t - k.stepT > 0.05) continue;
    const r = k.rusherId ? state.byId[k.rusherId] : null;
    if (r && r.rush && r.rush.phase === "engaged") continue;
    goBy(b, qb, k, dt);
  }
}

// A rusher who can't get there before the ball is out starts to lean off
// the quarterback's shoulder, closing as he was.
function leanBy(r, qb, rs, left, dt) {
  const dx = qb.x - r.x;
  const dy = qb.y - r.y;
  if (dx * dx + dy * dy > 16.001) return;
  const d = hypot(dx, dy);
  if (d > 4 || d < 1) return;
  const ux = dx / d;
  const uy = dy / d;
  const vx = r.vx - qb.vx;
  const vy = r.vy - qb.vy;
  const closing = vx * ux + vy * uy;
  if (closing < 2 || d - closing * Math.max(left, 0.05) < 1.05) return;
  const v = hypot(vx, vy);
  const c = (vx * dy - vy * dx) / v;
  if (Math.abs(c) > POCKET.byQb) return;
  if (!rs.by) rs.by = Math.abs(c) > 0.08 ? (c > 0 ? 1 : -1) : rs.winSide || 1;
  const add = POCKET.byEase * dt;
  r.vx -= uy * rs.by * add;
  r.vy += ux * rs.by * add;
  rs.byX = r.vx;
  rs.byY = r.vy;
}

// Bend a man's path round the quarterback once the ball is out.
function goBy(p, qb, o, dt) {
  const dx = qb.x - p.x;
  const dy = qb.y - p.y;
  if (dx * dx + dy * dy > 36.001) {
    o.by = 0;
    return;
  }
  const d = hypot(dx, dy);
  const R = POCKET.byQb;
  if (d > 6 || d < 1e-3) {
    o.by = 0;
    return;
  }
  // While he goes by, his own driver only leans on the path.
  if (o.by) {
    p.vx = o.byX + (p.vx - o.byX) * 0.3;
    p.vy = o.byY + (p.vy - o.byY) * 0.3;
  }
  const vx = p.vx - qb.vx;
  const vy = p.vy - qb.vy;
  const v = hypot(vx, vy);
  const ux = dx / d;
  const uy = dy / d;
  const closing = vx * ux + vy * uy;
  const c = v > 0.3 ? (vx * dy - vy * dx) / v : 0;
  const miss = Math.abs(c);
  const soon = v > 0.3 ? (vx * dx + vy * dy) / (v * v) : 0;
  const near = d < R;
  if (!near && (closing <= 0.3 || miss > R + (o.by ? 0.4 : 0.15) || soon > 1)) {
    o.by = 0;
    return;
  }
  // By on the side he is already passing.
  if (!o.by) o.by = miss > 0.08 ? (c > 0 ? 1 : -1) : o.winSide || 1;
  const px = -uy * o.by;
  const py = ux * o.by;
  // Along the tangent to the room round him, easing off as he goes.
  const q = clamp(R / d, 0, 1);
  const along = Math.sqrt(1 - q * q) - (near ? (R - d) * 2 : 0);
  const pace = Math.max(Math.min(v, 2), v * POCKET.byKeep);
  const wx = qb.vx + (ux * along + px * q) * pace;
  const wy = qb.vy + (uy * along + py * q) * pace;
  ease(p, wx, wy, POCKET.byEase, dt);
  o.byX = p.vx;
  o.byY = p.vy;
}

// ------------------------------------------------------------ room

// Scratch for one step.
const bodies = [];
const units = []; // the man who carries this body: a pair moves as one
const mates = []; // and the man carried with him
let mobs = new Float64Array(32); // how readily he gives way
let standX = new Float64Array(32); // where he stands
let standY = new Float64Array(32);
const parted = [];
const partedWas = [];
const partedMate = [];
let count = 0;
let parts = 0;

function body(p, unit, mob, mate = null) {
  if (count === mobs.length) {
    const grow = (a) => {
      const g = new Float64Array(count * 2);
      g.set(a);
      return g;
    };
    mobs = grow(mobs);
    standX = grow(standX);
    standY = grow(standY);
  }
  bodies[count] = p;
  mates[count] = mate;
  units[count] = unit;
  standX[count] = p.x;
  standY[count] = p.y;
  mobs[count++] = mob;
}

// 2 for a pair of their own, 1 for a man doubling that pair.
function together(a, b) {
  const ra = a.rush;
  const rb = b.rush;
  if (ra && rb) return 0;
  if (ra || rb) {
    const rs = ra || rb;
    const o = ra ? b : a;
    if (rs.blockerId === o.id && rs.phase !== "free") return 2;
    return rs.dbl === o.id ? 1 : 0;
  }
  const ka = a.block;
  const kb = b.block;
  return (!!ka.dbl && ka.dbl === kb.rusherId) || (!!kb.dbl && kb.dbl === ka.rusherId) ? 1 : 0;
}

// Blockers and rushers who have come too close step apart. A back gives way
// to the line, a beaten man to the one who beat him, and two pairs of the
// line share it.
function partBodies(state) {
  const P = state.pocket;
  const dt = state.t - P.partT;
  P.partT = state.t;
  if (!(dt > 0) || dt > 0.1) return;
  const live = state.phase === "live";
  count = 0;
  const L = state.blockers;
  for (let i = 0; i < L.length; i++) {
    const b = L[i];
    const k = b.block;
    if (!k || k.stepT === undefined || state.t - k.stepT > 0.05) continue;
    const r = k.rusherId ? state.byId[k.rusherId] : null;
    const on = r && r.rush && r.rush.phase === "engaged" && r.rush.blockerId === b.id;
    const back = k.role === "back";
    if (on) {
      const driven = live && state.t - r.rush.drove < 0.03;
      if (live && !driven) {
        body(b, b, 0);
        body(r, r, 0);
        continue;
      }
      const mob = back ? 4 : 1;
      const unit = driven ? b : r;
      const mate = driven ? r : b;
      body(b, unit, mob, mate);
      body(r, unit, mob, mate);
    } else body(b, b, back ? 6 : r && r.rush && r.rush.phase === "approach" ? 1.5 : 4);
  }
  const R = state.rushers;
  for (let i = 0; i < R.length; i++) {
    const r = R[i];
    const rs = r.rush;
    if (!rs) continue;
    if (rs.phase === "engaged") {
      const b = rs.blockerId ? state.byId[rs.blockerId] : null;
      if (b && b.block && b.block.stepT !== undefined && state.t - b.block.stepT <= 0.05 && b.block.rusherId === r.id) continue;
      body(r, r, live ? 0 : 1);
      continue;
    }
    if (!live) body(r, r, 2);
    else body(r, r, rs.phase === "approach" ? 0.05 : 0);
  }
  const n = count;
  const lim = POCKET.partEase * dt;
  const near = POCKET.body;
  const X = standX;
  const Y = standY;
  parts = 0;
  for (let i = 0; i < n; i++) {
    const ax = X[i];
    const ay = Y[i];
    const ma0 = mobs[i];
    for (let j = i + 1; j < n; j++) {
      const dx = X[j] - ax;
      if (dx > near || dx < -near) continue;
      const dy = Y[j] - ay;
      if (dy > near || dy < -near) continue;
      let ma = ma0;
      let mb = mobs[j];
      if (ma + mb <= 0) continue;
      const ua = units[i];
      const ub = units[j];
      if (ua === ub) continue;
      const a = bodies[i];
      const b = bodies[j];
      // While the ball is in, only a back gives way to a loose rusher.
      if (live && ((ma < 0.1 && !(b.block && b.block.role === "back")) || (mb < 0.1 && !(a.block && a.block.role === "back")))) continue;
      const d = hypot(dx, dy);
      if (d >= near) continue;
      const tie = together(a, b);
      if (tie === 2) continue;
      const room = tie ? POCKET.bodyTwo : ma <= 1 && mb <= 1 && live ? POCKET.bodyLine : POCKET.body;
      if (d >= room) continue;
      if (tie) {
        // The man doubling finds his own room.
        if (a.block && a.block.dbl) mb = 0;
        else ma = 0;
      }
      let nx = d < 0.05 ? 1 : dx / d;
      let ny = d < 0.05 ? 0 : dy / d;
      // One running through the other: the one giving way steps aside.
      const rvx = b.vx - a.vx;
      const rvy = b.vy - a.vy;
      const rv = hypot(rvx, rvy);
      if (rv > 1.5 && (!live || ma === 0 || mb === 0 || ma > mb * 4 || mb > ma * 4)) {
        const ux = rvx / rv;
        const uy = rvy / rv;
        let px = -uy;
        let py = ux;
        const side = px * nx + py * ny;
        if (side < 0) {
          px = -px;
          py = -py;
        }
        const w = 0.7 * (1 - Math.abs(side));
        nx += px * w;
        ny += py * w;
        const l = hypot(nx, ny) || 1;
        nx /= l;
        ny /= l;
      }
      const want = Math.min(POCKET.partTop, (room - d) * POCKET.part);
      const have = rvx * nx + rvy * ny;
      if (have >= want) continue;
      const add = Math.min(want - have, lim * 2);
      const sa = (add * ma) / (ma + mb);
      const sb = add - sa;
      if (sa) shift(ua, mates[i], -nx * sa, -ny * sa);
      if (sb) shift(ub, mates[j], nx * sb, ny * sb);
    }
  }
  // No harder than legs can, counting what he was already doing.
  for (let i = 0; i < parts; i++) {
    const u = parted[i];
    const o = u.rush || u.block;
    const ex = u.vx - o.lastX;
    const ey = u.vy - o.lastY;
    const e = hypot(ex, ey);
    const most = Math.max(lim, partedWas[i]);
    if (e <= most) continue;
    const cx = (ex * most) / e - ex;
    const cy = (ey * most) / e - ey;
    u.vx += cx;
    u.vy += cy;
    const m = partedMate[i];
    if (m) {
      m.vx += cx;
      m.vy += cy;
    }
  }
  for (let i = 0; i < parts; i++) parted[i] = partedMate[i] = null;
  parts = 0;
  for (let i = 0; i < n; i++) {
    const p = bodies[i];
    const o = p.rush || p.block;
    o.lastX = p.vx;
    o.lastY = p.vy;
    bodies[i] = units[i] = mates[i] = null;
  }
}

function shift(u, m, vx, vy) {
  const o = u.rush || u.block;
  if (o.lastX !== undefined) {
    let i = 0;
    while (i < parts && parted[i] !== u) i++;
    if (i === parts) {
      partedWas[i] = hypot(u.vx - o.lastX, u.vy - o.lastY);
      parted[i] = u;
      partedMate[i] = m;
      parts++;
    }
  }
  u.vx += vx;
  u.vy += vy;
  if (m) {
    m.vx += vx;
    m.vy += vy;
  }
}

// Scratch for one search: where each other blocker and his man will be.
let CROWD = new Float64Array(64);
let crowdN = 0;
function gatherCrowd(state, b, r) {
  const L = state.blockers;
  if (CROWD.length < L.length * 5) CROWD = new Float64Array(L.length * 10);
  crowdN = 0;
  let later = false;
  for (let i = 0; i < L.length; i++) {
    const o = L[i];
    if (o === b) later = true;
    if (o === b || !o.block) continue;
    // Of two backs the later listed gives way.
    if (later && o.block.role === "back") continue;
    const px = o.x + o.vx * 0.3;
    const py = o.y + o.vy * 0.3;
    CROWD[crowdN] = px;
    CROWD[crowdN + 1] = py;
    CROWD[crowdN + 4] = 0;
    const q = o.block.rusherId ? state.byId[o.block.rusherId] : null;
    if (q && q !== r && q.rush && q.rush.phase !== "free") {
      let qx = q.x + q.vx * 0.3;
      let qy = q.y + q.vy * 0.3;
      if (q.rush.phase === "approach" && hypot(qx - px, qy - py) > 1.2) {
        qx = px;
        qy = py + POCKET.gap;
      }
      CROWD[crowdN + 2] = qx;
      CROWD[crowdN + 3] = qy;
      CROWD[crowdN + 4] = 1;
    }
    crowdN += 5;
  }
}

function press(dx, dy, room, far2) {
  if (dx * dx + dy * dy > far2) return 0;
  const g = hypot(dx, dy);
  return g < room ? (room - g) * (room - g) : 0;
}

// How crowded a back's spot is, with his man in front of him.
function crowd(r, x, y, ox, oy) {
  let c = 0;
  const room = POCKET.laneRoom;
  const far2 = room * room * 1.0001 + 1e-9;
  for (let i = 0; i < crowdN; i += 5) {
    const px = CROWD[i];
    const py = CROWD[i + 1];
    c += press(px - x, py - y, room, far2);
    if (CROWD[i + 4] === 0) continue;
    const qx = CROWD[i + 2];
    const qy = CROWD[i + 3];
    c += press(qx - x, qy - y, room, far2);
    if (r) {
      c += press(qx - x - ox, qy - y - oy, room, far2);
      c += press(px - x - ox, py - y - oy, room, far2);
    }
  }
  return c;
}

// A back takes the nearest spot with room, in a gap or a step behind the
// line, and his spot eases over to it.
function findLane(state, b, r, x, y, dt) {
  const k = b.block;
  const P = state.pocket;
  const qx = P.x + P.shift;
  const qy = state.los - P.depth;
  if (state.t - k.laneT > 0.15) {
    k.laneT = state.t;
    const l = hypot(x - qx, y - qy) || 1;
    const ox = ((x - qx) / l) * POCKET.gap;
    const oy = ((y - qy) / l) * POCKET.gap;
    const qb = state.qb;
    gatherCrowd(state, b, r);
    let best = 1e9;
    let bx = 0;
    let by = 0;
    for (let j = 0; j <= 3; j++) {
      const dy = -0.4 * j;
      for (let i = -4; i <= 4; i++) {
        const dx = (i / 4) * POCKET.laneMost;
        const cx = x + dx;
        const cy = y + dy;
        let cost = 0.35 * (dx * dx + dy * dy) + 0.5 * hypot(dx - k.laneToX, dy - k.laneToY);
        if (cost >= best) continue;
        const near = hypot(cx - qb.x, cy - qb.y);
        if (near < 1.5) cost += (1.5 - near) * 3;
        if (cy < qy + 0.8) cost += (qy + 0.8 - cy) * 3;
        if (cost >= best) continue;
        cost += 6 * crowd(r, cx, cy, ox, oy);
        if (cost < best) {
          best = cost;
          bx = dx;
          by = dy;
        }
      }
    }
    k.laneToX = bx;
    k.laneToY = by;
  }
  const ex = k.laneToX - k.laneX;
  const ey = k.laneToY - k.laneY;
  const e = hypot(ex, ey);
  const most = POCKET.laneGo * dt;
  const f = e > most ? most / e : 1;
  k.laneX += ex * f;
  k.laneY += ey * f;
}

// A held rusher keeps his chest to the quarterback, turned a little to his
// blocker, however the pair travels. Off the block he faces where he goes.
function faceRush(state, r, on) {
  const rs = r.rush;
  const qb = state.qb;
  const b = on && rs.blockerId ? state.byId[rs.blockerId] : null;
  if (b) {
    const l = dist(qb, r) || 1;
    const g = dist(b, r) || 1;
    const w = 0.35 * (1 - rs.hip);
    const ux = ((qb.x - r.x) / l) * (1 - w) + ((b.x - r.x) / g) * w;
    const uy = ((qb.y - r.y) / l) * (1 - w) + ((b.y - r.y) / g) * w;
    face(r, r.x + ux * 3, r.y + uy * 3);
    rs.eyes = true;
  } else if (rs.eyes) {
    rs.eyes = false;
    r.faceTarget = null;
  }
}

function leaveDouble(state, b) {
  const k = b.block;
  if (k.dblI >= 0 && state.blocks[k.dblI].t1 === null) state.blocks[k.dblI].t1 = state.t;
  const r = k.dbl && state.byId[k.dbl];
  if (r && r.rush && r.rush.dbl === b.id) r.rush.dbl = null;
  k.dbl = null;
  k.dblI = -1;
}

// Hands have met.
function locked(state, r) {
  const rs = r.rush;
  const b = state.byId[rs.blockerId];
  if (!b || !b.block) return;
  if (b.block.role === undefined) dressBlock(state, b, createRng(`${seedOf(state)}:pocket:${b.id}`));
  rs.onT = state.t;
  const d = dist(r, b) || 1;
  rs.ox = (r.x - b.x) / d;
  rs.oy = (r.y - b.y) / d;
  rs.od = d;
  // Where they met, against where he meant to be.
  b.block.slide = 0;
  spotOf(state, b, r, state.t, A);
  b.block.slide = b.block.role === "back" ? 0 : clamp(b.x - A.x, -1.5, 1.5) * (b.block.role === "out" ? 0.3 : 0.6);
  if (Number.isFinite(rs.winT) && !moved(state)) {
    const k = rs.skill || 1;
    let hold = Math.max(0.8, rs.winT / k - Math.max(0, state.t - POCKET.owedFrom) * POCKET.owed);
    hold = Math.max(hold, state.drop.setTime + POCKET.firstWin - state.t);
    if (state.drop.straight && state.lastBeat !== undefined) hold = Math.max(hold, state.lastBeat + POCKET.beatWin - state.t);
    // A long hold is drawn in, the first to go most, so that pressure comes
    // soon after the rhythm has run out.
    const P = state.pocket;
    if (!P.boot && state.lastBeat !== undefined && !rs.whole) {
      const soon = Math.max(P.last + POCKET.soonest, state.drop.setTime + POCKET.firstWin) - state.t;
      if (hold > soon) hold = soon + (hold - soon) * (P.lead === r.id ? (P.hot ? POCKET.keep * 0.5 : POCKET.keep) : POCKET.keepRest);
    }
    rs.winT = hold * k;
  }
  // Power and swim go off the shoulder with room.
  if ((rs.move === "power" || rs.move === "swim") && b.block.role !== "out") {
    let near = 2.5;
    let across = 0;
    for (const o of state.blockers) {
      if (o === b) continue;
      const g = dist(o, r);
      if (g < near) {
        near = g;
        across = o.x - r.x;
      }
    }
    if (across) rs.winSide = across > 0 ? -1 : 1;
    // Off a guard the way to the quarterback is mostly through the inside gap.
    if (b.block.side && rs.sway < 4.2) rs.winSide = -b.block.side;
  }
}

function engage(state, r, b) {
  r.rush.phase = "engaged";
  r.rush.engagedT = 0;
  b.block.engaged = true;
  locked(state, r);
}

// ------------------------------------------------------------ rushers

// One step of a rusher in the shaped pocket. False leaves him to rush.js.
export function pocketRush(state, r, dt) {
  const rs = r.rush;
  if (rs.shedAt === undefined) dressRush(state, r);
  const b = rs.blockerId ? state.byId[rs.blockerId] : null;
  if (rs.phase === "free" || !b || !b.block) {
    freeStep(state, r, b, dt);
    return true;
  }
  if (b.block.role === undefined) dressBlock(state, b, createRng(`${seedOf(state)}:pocket:${b.id}`));
  if (rs.phase === "approach") {
    if (rs.crash || rs.loop) return false;
    comeStep(state, r, b, dt);
    return true;
  }
  if (rs.phase !== "engaged") return false;
  if (rs.onT === null) locked(state, r);
  rs.engagedT += dt * rateOf(state, rs);
  const qb = state.qb;
  // (A hitch or climb of his own is no such run.)
  const into = (moved(state) || (!!state.qbSet && !state.hitch && hypot(qb.vx, qb.vy) > 1.5)) && dist(r, qb) < POCKET.brush;
  // Up among the linemen, the man beside him has only to turn.
  if (state.pocket.up > POCKET.climbLost && r.y - qb.y < 1.5 && dist(r, qb) < 3.6) rs.winT = Math.min(rs.winT, rs.engagedT + 0.25 * rateOf(state, rs));
  if (rs.engagedT >= rs.winT || into) {
    if (into) rs.winT = Math.min(rs.winT, rs.engagedT);
    rs.phase = "free";
    b.block.engaged = false;
    b.down = 0.25;
    shedOff(state, r);
    return true;
  }
  pairStep(state, r, b, dt);
  return true;
}

const COME = { arrive: false, speed: 1.5, drive: 0.9, turn: 1.2 };
function comeStep(state, r, b, dt) {
  const rs = r.rush;
  const mv = MOVES[rs.move];
  const g = dist(r, b);
  const role = b.block.role;
  const deep = r.pos !== "DL" && r.pos !== "EDGE";
  const away = moved(state);
  wantOffset(state, b, r, away, A);
  // He comes to the shoulder he means to work.
  let tx = b.x + A.x * 0.5;
  let ty = b.y + A.y * 0.5;
  if (role === "out" && g > 2.5) {
    // Up the arc first.
    const k = clamp((g - 2.5) / 3, 0, 1);
    tx += rs.side * 0.6 * k * (rs.move === "power" ? 0.4 : 1);
    ty -= 0.5 * k;
  }
  let pace = (deep ? POCKET.comeDeep : role === "out" || role === "back" ? POCKET.comeOut : POCKET.comeIn) * mv.pace;
  if (role === "back" && !deep) pace = POCKET.comeOut;
  if (state.drop.fake && state.t < state.drop.fake) pace *= 0.8;
  if (away) pace = Math.max(pace, 6.5);
  // Gather into contact.
  const closing = Math.max(0, -b.vy);
  if (g < 2.4) pace = Math.min(pace, closing + 2.4 + (g - POCKET.meet) * 3);
  COME.speed = Math.max(1.5, pace);
  COME.drive = role === "in" && !deep ? 0.9 : 1;
  steer(r, tx, ty, dt, COME);
  const level = r.y <= b.y + 0.3;
  if (g < POCKET.meet || (g < 2.2 && level)) engage(state, r, b);
}

// One step of an engaged pair.
export function pairStep(state, r, b, dt) {
  const rs = r.rush;
  if (!shaped(state)) return plainPair(state, r, b, dt);
  const qb = state.qb;
  const k = b.block;
  const outside = k.role === "out";
  const away = moved(state);
  const loose = away && !state.pocket.boot;
  const hard = k.role === "back" || (r.pos !== "DL" && r.pos !== "EDGE");
  const work = wantOffset(state, b, r, away, A);
  // Ease round to it.
  const cross = outside && rs.winSide !== rs.side;
  const e = Math.min(1, dt * (rs.hip > 0 ? (cross ? 7 : 6) : 3.5 + 3 * work));
  let ox = rs.ox + (A.x - rs.ox) * e;
  let oy = rs.oy + (A.y - rs.oy) * e;
  const ol = hypot(ox, oy) || 1;
  ox /= ol;
  oy /= ol;
  const past = loose && (!!state.tucked || !!state.qbRunner);
  if (loose || (cross && rs.hip > 0 && !state.pocket.boot)) {
    // A quarterback running past doesn't spin the pair round, nor does a
    // counter across the face.
    const x0 = rs.ox;
    const y0 = rs.oy;
    const most = (!loose ? POCKET.crossSwing : rs.hip > 0 ? POCKET.swingHip : past ? POCKET.swing : POCKET.swing * 1.4) * dt;
    if (hypot(ox - x0, oy - y0) > most) {
      swingTo(rs, A.x, A.y, most);
      ox = rs.ox;
      oy = rs.oy;
      rs.ox = x0;
      rs.oy = y0;
    }
  }
  const dox = (ox - rs.ox) / dt;
  const doy = (oy - rs.oy) / dt;
  rs.ox = ox;
  rs.oy = oy;
  rs.od += (POCKET.gap - rs.od) * Math.min(1, dt * 5);
  const gap = rs.od;

  // Where the blocker is headed.
  let tx;
  let ty;
  let fvx = 0;
  let fvy = 0;
  if (loose) {
    // Stay between his man and the quarterback.
    const dx = qb.x - r.x;
    const dy = qb.y - r.y;
    const l = hypot(dx, dy) || 1;
    const push = l > POCKET.clear + 0.5 ? 1.8 : 0;
    if (past || (rs.ridden > 0 && l > 4)) {
      // He has tucked it and gone, or run by: the pair left behind only drifts after.
      const v = POCKET.left * clamp((l - POCKET.clear) / 1.5, 0, 1);
      tx = b.x;
      ty = b.y;
      fvx = (dx / l) * v;
      fvy = (dy / l) * v;
    } else {
      tx = b.x + (dx / l) * push * 0.5;
      ty = b.y + (dy / l) * push * 0.5;
      fvx = (dx / l) * push * 0.5;
      fvy = (dy / l) * push * 0.5;
    }
  } else {
    if (k.role !== "back") spotOf(state, b, r, state.t, A, state.t + 0.1, B);
    else spotOf(state, b, r, state.t, A);
    tx = A.x;
    ty = A.y;
    if (k.role !== "back") {
      fvx = (B.x - A.x) * 10;
      fvy = (B.y - A.y) * 10;
    } else if (!state.pocket.boot) {
      findLane(state, b, r, tx, ty, dt);
      tx += k.laneX;
      ty += k.laneY;
    }
    // Moves and counters once the pocket has settled.
    let ridden = 0;
    if (work > 0) {
      workAt(state, b, r, state.t, work, SWAY[0], 0, W0);
      workAt(state, b, r, state.t + 0.1, working(state, b, r, state.t + 0.1), NaN, 2, W1);
      // Crossing the face, the pair stays where the moves took it.
      const fade = cross ? 1 : 1 - 0.8 * rs.hip;
      tx += W0.x * fade;
      ty += W0.y * fade;
      fvx += (W1.x - W0.x) * 10 * fade;
      fvy += (W1.y - W0.y) * 10 * fade;
      ridden = POCKET.workBehind * work * fade;
    }
    // Gaining ground before the win.
    if (rs.threat > 0 && !away) {
      const l = dist(qb, b) || 1;
      const go = rs.threat * (1 - rs.hip) * Math.min(POCKET.threatGo, Math.max(0, l - 1.7));
      tx += ((qb.x - tx) / l) * go * (outside ? 0.6 : 1);
      ty += Math.min(0, (qb.y - ty) / l) * go;
    }
    // A tackle rides his man no deeper than the quarterback.
    if (outside && state.qbSet && !state.pocket.boot) {
      const floor = qb.y + POCKET.level - ridden;
      if (ty < floor) {
        ty = floor;
        fvy = Math.max(0, fvy);
      }
    }
    // A held edge stays up the arc, outside the launch point.
    if (outside && !state.pocket.boot) {
      const side = k.side || rs.side;
      const least = state.pocket.x + state.pocket.shift + side * (POCKET.arc - ox * side * gap);
      if ((tx - least) * side < 0) {
        tx = least;
        fvx = 0;
      }
    }
  }
  // The quarterback rolling out at this pair: ride the man up the arc, off
  // his path.
  const out = k.role !== "in" ? rolling(state) : 0;
  let washing = false;
  if (out) {
    const along = (r.x - qb.x) * out;
    const ahead = r.y - (qb.y + (qb.vy * Math.max(0, along)) / Math.abs(qb.vx));
    if (along > -0.5 && along < 6 && ahead > -1 && ahead < POCKET.lane + 0.5) {
      const need = Math.max(0, POCKET.lane - ahead) + 0.4;
      tx = b.x + out * 0.6;
      ty = b.y + need;
      fvx = qb.vx * 0.4;
      fvy = Math.min(POCKET.wash, need * 2.5);
      washing = true;
      rs.ridden = state.t;
    }
  }
  // Keep the pair off the quarterback.
  let rx = tx + ox * gap;
  let ry = ty + oy * gap;
  const cx = rx - qb.x;
  const cy = ry - qb.y;
  let clear = POCKET.clear - (state.pocketCollapse || 0) * 0.3;
  // A hitch up closes some of that gap; the line doesn't back off all of it.
  if (!away && state.qbSet && !state.steered && !state.climbs) clear -= clamp(qb.y - (state.los - state.pocket.depth), 0, 2) * POCKET.hitchGive;
  if (state.pocket.up > 0 && !outside) clear = Math.max(POCKET.climbClear, clear - state.pocket.up);
  else if (!away) clear -= POCKET.threatClear * rs.threat;
  const cd = clear > 0 && cx * cx + cy * cy > clear * clear * 1.0001 + 1e-9 ? clear : hypot(cx, cy) || 1;
  if (cd < clear) {
    const push = clear - cd;
    tx += (cx / cd) * push;
    ty += (cy / cd) * push;
    rx += (cx / cd) * push;
    ry += (cy / cd) * push;
    const inward = (fvx * cx + fvy * cy) / cd;
    if (inward < 0) {
      fvx -= (cx / cd) * inward;
      fvy -= (cy / cd) * inward;
    }
  }
  const top = washing ? POCKET.wash + 1 : past ? POCKET.shove : (outside ? POCKET.giveOut : k.role === "back" ? 4 : POCKET.give) + (rs.move === "speed" ? 0.4 : 0);
  // The fight goes on after the pocket has settled: ground given and taken.
  if ((!away || state.pocket.boot) && !washing) {
    if (state.pocket.boot) {
      const late = smooth((state.t - 2.2) / 0.8);
      const ph = state.t * 2.6 + rs.sway;
      tx += sin(ph) * POCKET.fight * late;
      ty += cos(ph * 0.8 + 1) * POCKET.fight * 0.8 * late;
    }
    // Working onto the hip carries the pair on toward the quarterback.
    if (cross) {
      // Sold upfield, the tackle gives a step out.
      tx += rs.side * rs.hip * 0.3;
      ty += rs.hip * 0.3;
    }
    else {
      const l = dist(qb, b) || 1;
      const go = rs.hip * Math.min(POCKET.press, Math.max(0, l - 1.8));
      tx += ((qb.x - b.x) / l) * go;
      ty += Math.min(0, (qb.y - b.y) / l) * go * (outside ? 0.5 : 1);
    }
  }
  // The blocker carries the pair; the rusher rides on him.
  follow(b, tx, ty, fvx, fvy, top, washing ? 12 : POCKET.ease + 2 * work, dt, 3 + work);
  const lead = rs.hip > 0 ? 1.2 : 1;
  const round = cross && rs.hip > 0;
  if (hard && state.t - rs.onT < 0.5) absorb(r, b, ox, oy, 30, dt);
  if (loose || washing || (state.free && !state.pocket.boot)) {
    // Held together: he goes where the blocker takes him.
    let wx = (b.x + ox * gap - r.x) * 6 + dox * gap;
    let wy = (b.y + oy * gap - r.y) * 6 + doy * gap;
    const w = hypot(wx, wy);
    const most = rs.hip > 0 ? 3 : 2.4;
    if (w > most) {
      wx *= most / w;
      wy *= most / w;
    }
    ease(r, b.vx + wx, b.vy + wy, 18, dt);
  } else follow(r, b.x + ox * gap, b.y + oy * gap, b.vx + dox * gap * lead, b.vy + doy * gap * lead, top + (round ? 2 : 1.2), round ? 16 : 12, dt, 7);
  if (hard || loose || washing) {
    const g = dist(r, b) || 1;
    if (g < POCKET.apart) absorb(r, b, (r.x - b.x) / g, (r.y - b.y) / g, 30, dt);
  }
  rs.drove = state.t;
}

// Something else drives his man, or the ball is out. He goes with him from
// the side he is on and works round toward the quarterback a step at a time.
function rideStep(state, b, r, dt) {
  const rs = r.rush;
  const qb = state.qb;
  const g = dist(r, b);
  if (g > 0.3) {
    rs.ox = (r.x - b.x) / g;
    rs.oy = (r.y - b.y) / g;
  }
  rs.od = clamp(g, POCKET.apart, 1.4);
  const l = dist(qb, r) || 1;
  // Close by, the way to the quarterback swings too fast to follow.
  const k = state.phase === "live" ? clamp((l - 1.5) / 2, 0, 1) : 0;
  const ang = k > 0 ? atan2(rs.ox * (r.y - qb.y) - rs.oy * (r.x - qb.x), rs.ox * (r.x - qb.x) + rs.oy * (r.y - qb.y)) : 0;
  const round = clamp(ang * 2, -POCKET.swing, POCKET.swing) * k * POCKET.gap;
  const pull = clamp((g - POCKET.gap) * 5, -POCKET.ride, POCKET.ride + Math.min(1.5, Math.max(0, g - 1.3) * 2));
  ease(b, r.vx + rs.ox * pull + rs.oy * round, r.vy + rs.oy * pull - rs.ox * round, 16, dt);
}

// The plainer pocket, as runs, options and screens were tuned to it.
const PLAIN = {
  hold: 1.0,
  holdAdd: 0.9,
  inside: [[0.5, 1.2], [1.5, 3.5], [2.0, 4.6], [2.5, 5.6], [3.5, 6.6]],
  outside: [[0.5, 1.8], [1.5, 4.6], [2.0, 6.4], [2.5, 7.2], [3.5, 7.8]],
  wide: [[0.5, 3.6], [1.5, 4.3], [2.0, 4.0], [2.5, 3.5], [3.5, 2.8]],
  give: 2.6,
  giveOut: 3.4,
  room: 2.6,
  ease: 10,
  narrow: 0.5,
  shed: 0.9,
  build: 0.5,
};
const PLAIN_EDGE = ["speed", "speed", "power", "inside", "swim"];
const PLAIN_IN = ["power", "power", "swim", "inside", "speed"];

function plainPair(state, r, b, dt) {
  const rs = r.rush;
  const qb = state.qb;
  const out = rs.edge || (b && (b.label === "LT" || b.label === "RT"));
  const dx = qb.x - r.x;
  const dy = qb.y - r.y;
  const d = hypot(dx, dy) || 1;
  const collapse = state.pocketCollapse || 0;
  const want = at(out ? PLAIN.outside : PLAIN.inside, state.t) + (rs.give || 0) + collapse;
  const depth = state.los - r.y;
  let back = clamp((want - depth) * 2.2, 0.2, out ? PLAIN.giveOut : PLAIN.give);
  if (rs.move === "power") back *= 1.2;
  let wx = (dx / d) * back * 0.6;
  let wy = -back;
  if (out) {
    const off = (r.x - state.ballX) * rs.side;
    wx = rs.side * clamp((at(PLAIN.wide, state.t) - off) * 2, -PLAIN.narrow * 2, 1.6);
    if (r.y < qb.y + 0.3) {
      wx = (dx / d) * 1.5;
      wy = (dy / d) * 1.5;
    }
  }
  const room = clamp((d - PLAIN.room) / 1.5, 0.15, 1);
  wx *= room;
  wy *= room;
  if (rs.shedAt !== null && rs.shedAt !== undefined && rs.shedAt - state.t < PLAIN.build) wx += rs.winSide * 1.2;
  if (state.runBlocking) {
    wx *= 0.15;
    wy *= 0.15;
  }
  let ex = wx - r.vx;
  let ey = wy - r.vy;
  const e = hypot(ex, ey);
  const lim = PLAIN.ease * dt;
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  r.vx += ex;
  r.vy += ey;
}

export function shedOff(state, r) {
  const qb = state.qb;
  const rs = r.rush;
  rs.shedAt = state.t;
  const d = dist(qb, r) || 1;
  const ux = (qb.x - r.x) / d;
  const uy = (qb.y - r.y) / d;
  if (!shaped(state)) {
    r.vx = r.vx * 0.8 + ux * PLAIN.shed + (rs.winSide || 0) * 0.6;
    r.vy = r.vy * 0.8 + uy * PLAIN.shed;
    return;
  }
  rs.hip = 1;
  rs.threat = 1;
  const mv = MOVES[rs.move] || MOVES.power;
  // With solid bodies the beaten man picks his way off the lane now, so
  // that the rusher goes by on the other side (solid-fight.js).
  const beaten = wayOn(state) && rs.blockerId ? state.byId[rs.blockerId] : null;
  if (beaten && beaten.block && beaten.block.offOf !== undefined) stepOff(state, beaten, r, A);
  // On round the hip: along the way to the quarterback, a little wide.
  let px = -uy;
  let py = ux;
  if (px * rs.winSide < 0) {
    px = -px;
    py = -py;
  }
  const wide = moved(state) ? 0.45 : 0.2;
  let hx = ux + px * wide;
  let hy = uy + py * wide;
  const hl = hypot(hx, hy) || 1;
  hx /= hl;
  hy /= hl;
  const v = POCKET.burst * mv.burst * (wayOn(state) && !moved(state) ? FIGHT_RULES.burst : 1);
  const keep = moved(state) ? 0.9 : 0.7;
  r.vx = r.vx * keep + hx * v;
  r.vy = r.vy * keep + hy * v;
}

function freeStep(state, r, b, dt) {
  const rs = r.rush;
  const qb = state.qb;
  const d = dist(qb, r) || 1;
  const away = moved(state);
  const won = !!b && rs.onT !== null && rs.onT !== undefined && rs.shedAt !== null;
  const lead = clamp(d / 9, 0, 0.35);
  let ax = qb.x + qb.vx * lead;
  let ay = qb.y + qb.vy * lead;
  const climbed = won && state.pocket.up > 0;
  // The end left alone on a boot has no arc to run: he goes at the man.
  const bootEnd = !won && (rs.contain || rs.chaseFake) && !state.scramble && !state.qbRunner;
  if (rs.edge && r.y > qb.y + 0.5 && !(won && rs.move === "inside") && !climbed && !bootEnd) {
    // The arc: a quarterback who climbs makes him overshoot.
    const k = away && !won ? 1 : clamp((r.y - qb.y - 0.5) / 3, 0, 1) * clamp((d - 1.2) / 3, 0, 1) * (won && !away && rs.move !== "speed" ? 0.3 : 1) + (state.moveUntil ? 0.6 : 0);
    ax += rs.side * 0.6 * k;
    ay = ay + (qb.y - 1.1 - (state.qbDrift > 0 ? 0 : 0.2) - ay) * k;
  }
  if (won) {
    const since = state.t - rs.shedAt;
    if (since < POCKET.carry && !climbed) {
      const ux = (qb.x - r.x) / d;
      const uy = (qb.y - r.y) / d;
      let px = -uy;
      let py = ux;
      if (px * rs.winSide < 0) {
        px = -px;
        py = -py;
      }
      const w = (away ? 0.5 : 0.25) * (1 - since / POCKET.carry);
      ax += px * w;
      ay += py * w;
    }
    const mv = MOVES[rs.move] || MOVES.power;
    let speed = away || state.pocket.up > POCKET.climbLost ? r.attrs.speed * POCKET.chase : (POCKET.finish + POCKET.finishLate * (state.pocketCollapse || 0)) * (0.5 + 0.5 * mv.burst);
    const firm = wayOn(state) && !away && !climbed;
    if (firm) speed *= FIGHT_RULES.pace;
    if (rs.chipped > state.t) speed *= POCKET.chip;
    // Gather as he closes, so he doesn't run by.
    const sp = hypot(r.vx, r.vy);
    const c = sp > 1 ? (r.vx * (qb.x - r.x) + r.vy * (qb.y - r.y)) / (sp * d) : 1;
    if (!away && !climbed && !state.moveUntil) {
      // He squares up and comes straight on, with no swing round behind.
      const l = hypot(ax - r.x, ay - r.y) || 1;
      ease(r, ((ax - r.x) / l) * speed, ((ay - r.y) / l) * speed, firm ? POCKET.square * FIGHT_RULES.drive : POCKET.square, dt);
      return;
    }
    if (c < 0.9 && !climbed) speed = Math.min(speed, 2.2 + 4 * Math.max(0, c));
    steer(r, ax, ay, dt, { arrive: false, speed, turn: climbed ? 2 : 1.5, drive: state.pocket.up > POCKET.climbLost ? 1.6 : 1.2 * mv.burst, planned: climbed || c > 0.8 });
    return;
  }
  // Nobody has him. He gets there in time to matter, and late enough for a
  // hot throw.
  let speed = r.attrs.speed * POCKET.freeGo;
  if (rs.due === null || rs.due === undefined) {
    rs.due = state.drop.setTime + POCKET.freeDue + (rs.give / (POCKET.spread || 1)) * 0.12;
    const need = (d - 0.8) / POCKET.freeRun + 0.35;
    rs.wait = state.t + clamp(rs.due - state.t - need, 0, POCKET.freeWait);
  }
  const free = !away && !rs.contain && !rs.chaseFake;
  let drive = 1;
  if (free) {
    const left = rs.due - state.t;
    if (state.t < rs.wait) {
      // Reading it before he comes.
      speed = 1.6;
      drive = 0.6;
    } else if (left > 0.05) speed = clamp(((d - 0.85) / left) * 1.08, 3.2, speed);
  }
  if (rs.chipped > state.t) speed = Math.min(speed, 7) * POCKET.chip;
  const sp = hypot(r.vx, r.vy);
  const c = sp > 1 ? (r.vx * (qb.x - r.x) + r.vy * (qb.y - r.y)) / (sp * d) : 1;
  if (!away && c < 0.85 && d < 5) speed = Math.min(speed, 2.5 + 4 * Math.max(0, c));
  if (bootEnd) {
    // Headed the wrong way: plant and come back, without swinging wide.
    if (rs.chaseFake) speed = Math.min(speed, POCKET.recover);
    if (c < 0.2 && d > 1.5) {
      brake(r, dt, 1);
      return;
    }
    if (c < 0.85) speed = Math.min(speed, 2.2 + 6 * Math.max(0, c - 0.2));
    steer(r, ax, ay, dt, { arrive: false, speed, turn: 1.4, drive });
    return;
  }
  if (free && state.t >= rs.wait && !state.moveUntil && !(r.down > 0) && wayOn(state) && state.t < rs.due + FIGHT_RULES.pacedLate) {
    // With solid bodies he turns back onto his line as firmly as a winner
    // does, so that bending round a pair neither holds him up nor carries
    // him by. He gathers pace no faster than his legs allow.
    const l = hypot(ax - r.x, ay - r.y) || 1;
    const v = speed * (r.fatigue ?? 1) * (r.held ?? 1);
    const most = sp + Math.max(0.3, accelAt(r.attrs, sp)) * dt;
    ease(r, ((ax - r.x) / l) * v, ((ay - r.y) / l) * v, POCKET.square, dt);
    const w = hypot(r.vx, r.vy);
    if (w > most) {
      r.vx *= most / w;
      r.vy *= most / w;
    }
    return;
  }
  steer(r, ax, ay, dt, { arrive: false, speed, turn: away ? 1.1 : 1.3, drive });
}

// ------------------------------------------------------------ blockers

// One step of a blocker in the shaped pocket.
export function pocketBlock(state, b, dt) {
  const k = b.block;
  if (k.role === undefined) dressBlock(state, b, createRng(`${seedOf(state)}:pocket:${b.id}`));
  k.stepT = state.t;
  const r = k.rusherId ? state.byId[k.rusherId] : null;
  const rs = r && r.rush;
  if (state.phase === "air" && !(rs && rs.phase === "engaged")) {
    // A double team lasts as long as the block it joined.
    const two = k.dbl && k.dblI >= 0 ? state.byId[k.dbl] : null;
    if (two && two.rush && two.rush.phase === "engaged" && two.rush.blockerId) {
      helpStep(state, b, dt);
      return;
    }
    b.faceTarget = null;
    const tgt = state.ball.target;
    if (tgt) steer(b, tgt.x, Math.max(b.y, Math.min(tgt.y, b.y + 6)), dt, { speedFrac: 0.45, arrive: true });
    return;
  }
  if (rs && rs.phase === "engaged") {
    face(b, r.x, r.y);
    if (state.phase === "live" && state.t - rs.drove < dt * 1.5) return; // moved with the pair
    rideStep(state, b, r, dt);
    return;
  }
  if (rs && rs.phase === "approach") {
    setStep(state, b, r, dt);
    return;
  }
  if (b.down > 0) {
    // Beaten: he gives a step as the man goes by.
    b.down = Math.max(0, b.down - dt);
    if (r) {
      face(b, r.x, r.y);
      if (dist(state.qb, b) > 1.8) {
        const off = stepOff(state, b, r, A) * POCKET.stepOff;
        ease(b, r.vx * 0.3 + A.x * off, r.vy * 0.3 + A.y * off, 10, dt);
      } else brake(b, dt, 0.8);
    } else brake(b, dt, 0.8);
    return;
  }
  const qb = state.qb;
  if (state.scramble || state.qbRunner) {
    // Trail the play.
    const to = r || qb;
    b.faceTarget = null;
    steer(b, b.home.x + (to.x - b.home.x) * 0.7, clamp(state.los - 2 + (to.y - state.los + 2) * 0.6, state.los - 10, state.los + 2), dt, { speed: POCKET.trail, drive: 1 });
    return;
  }
  if (rs) {
    // Turn and chase the man who beat him.
    const since = rs.shedAt !== null && rs.shedAt !== undefined ? state.t - rs.shedAt : 1;
    const g = dist(b, r);
    const q = dist(qb, b) || 1;
    if (since < 0.4) face(b, r.x, r.y);
    else b.faceTarget = null;
    const l = dist(qb, r) || 1;
    const ux = (r.x - qb.x) / l;
    const uy = (r.y - qb.y) / l;
    const off = stepOff(state, b, r, A) * POCKET.stepOff;
    if ((b.x - r.x) * ux + (b.y - r.y) * uy < 0.2 && g < 2.5) {
      // Still in his way: let him by.
      const go = since < 1.2 && q > 1.5 ? 0.3 : 0;
      ease(b, r.vx * go + A.x * off, r.vy * go + A.y * off, 10, dt);
      return;
    }
    const tx = r.x + ux * POCKET.behind + A.x * 0.3;
    const ty = r.y + uy * POCKET.behind + A.y * 0.3;
    if (g > 1.2 && q > 1.8) steer(b, tx, ty, dt, { speed: since < 1.2 ? 4.6 : 3.6, vEnd: 1, free: true, drive: 1 });
    else if (since < 1.2 && q > 1.8) ease(b, r.vx * 0.5, r.vy * 0.5, 8, dt);
    else brake(b, dt, 0.8);
    return;
  }
  helpStep(state, b, dt);
}

// The way off the path a rusher is taking to the quarterback, and how much
// of that way is still to go (0..1).
function stepOff(state, b, r, out) {
  const qb = state.qb;
  const l = dist(qb, r) || 1;
  const px = -(qb.y - r.y) / l;
  const py = (qb.x - r.x) / l;
  const s = (b.x - r.x) * px + (b.y - r.y) * py;
  const k = b.block;
  if (k.offOf !== r.id) {
    k.offOf = r.id;
    k.offSide = Math.abs(s) < 0.1 ? (-px * (r.rush.winSide || 1) < 0 ? -1 : 1) : s < 0 ? -1 : 1;
    // Off the side the rusher is already taking (solid-fight.js).
    if (r.rush.round === b.id && Math.abs(s) < 0.3 && wayOn(state)) k.offSide = -r.rush.roundSide;
  }
  out.x = px * k.offSide;
  out.y = py * k.offSide;
  return clamp((POCKET.body + 0.1 - s * k.offSide) / 0.5, 0, 1);
}

function setStep(state, b, r, dt) {
  const k = b.block;
  const rs = r.rush;
  const qb = state.qb;
  face(b, r.x, r.y);
  if (k.role !== "back") spotOf(state, b, r, state.t, A, state.t + 0.1, B);
  else spotOf(state, b, r, state.t, A);
  let tx = A.x;
  let ty = A.y;
  let fvx = (B.x - A.x) * 10;
  let fvy = (B.y - A.y) * 10;
  if (k.role === "back") {
    fvx = fvy = 0;
    if (moved(state)) {
      const l = dist(qb, r) || 1;
      tx = qb.x + ((r.x - qb.x) / l) * 2.2;
      ty = qb.y + ((r.y - qb.y) / l) * 2.2;
    } else {
      findLane(state, b, r, tx, ty, dt);
      tx += k.laneX;
      ty += k.laneY;
    }
    if (!moved(state)) {
      // Round behind a lineman in the way.
      const across = tx - b.x;
      if (Math.abs(across) > 0.6) {
        for (const o of state.blockers) {
          if (o === b || !o.block || o.block.role === "back") continue;
          const ahead = (o.x - b.x) * Math.sign(across);
          if (ahead < -0.5 || ahead > Math.min(2.2, Math.abs(across) + 0.3)) continue;
          const under = o.y + Math.min(0, o.vy) * 0.4 - 1.2;
          if (ty > under && b.y < o.y + 0.8) ty = Math.max(under, state.los - state.pocket.depth + 1.2);
        }
      }
    }
    const g = hypot(tx - b.x, ty - b.y);
    if (g > 3 && !moved(state)) {
      steer(b, tx, ty, dt, { speed: 6, vEnd: 1, free: true });
      return;
    }
    follow(b, tx, ty, 0, 0, 5, 10, dt, 4);
    return;
  }
  // Mirror: work across to where his man will meet the set.
  const P = state.pocket;
  const qx = P.x + P.shift;
  const qy = state.los - P.depth;
  const u = clamp((ty - r.y) / (qy - r.y || -1), 0, 1);
  const mx = r.x + (qx - r.x) * u;
  const outside = k.role === "out";
  const twist = rs.crash || rs.loop;
  const lim = twist ? 2.5 : outside ? 0.5 : 1.1;
  const w = twist ? 1 : outside ? 0.35 : 0.7;
  let slide = clamp((mx - tx) * w, -lim, lim);
  if (outside && !twist) slide = k.side * Math.max(0, slide * k.side);
  tx += slide * smooth(state.t / 0.5);
  if (moved(state) && !P.boot) {
    const l = dist(qb, r) || 1;
    const reach = Math.min(l * 0.6, 3.5);
    tx = qb.x + ((r.x - qb.x) / l) * reach;
    ty = qb.y + ((r.y - qb.y) / l) * reach;
    fvx = fvy = 0;
  }
  follow(b, tx, ty, fvx, fvy, outside ? POCKET.setOut : twist ? 4 : POCKET.setIn, POCKET.setEase, dt, 4);
}

// Whether a back has the room beside this blocker.
function taken(state, o, side, room = 1.1) {
  for (const m of state.blockers) {
    if (!m.block || m.block.role !== "back" || !m.block.rusherId) continue;
    const r = state.byId[m.block.rusherId];
    if (!r || !r.rush || r.rush.phase === "free") continue;
    const x = o.x + side * 0.85;
    if (hypot(m.x - x, m.y - o.y) < room || (r.rush.phase === "engaged" && hypot(r.x - x, r.y - o.y - 0.3) < room)) return true;
  }
  return false;
}

function helpStep(state, b, dt) {
  const k = b.block;
  const qb = state.qb;
  // A free rusher coming by gets a chip.
  let near = null;
  let nd = 3.5;
  const R = state.rushers;
  const chips = k.help && state.phase === "live" ? R.length : 0;
  for (let i = 0; i < chips; i++) {
    const rr = R[i];
    if (rr.rush.phase !== "free" || rr.down > 0 || rr.rush.chaseFake) continue;
    if (!(rr.y > b.y - 1) || (k.only && !k.only.has(rr.id))) continue;
    const g = dist(rr, b);
    if (g < nd) {
      nd = g;
      near = rr;
    }
  }
  if (near) {
    if (k.dbl) leaveDouble(state, b);
    face(b, near.x, near.y);
    const l = dist(qb, near) || 1;
    if (near.rush.chipped && near.rush.onT !== null && near.rush.onT !== undefined) {
      // One who has won his way in goes by off the helper's shoulder.
      const off = stepOff(state, b, near, A) * POCKET.stepOff;
      const go = dist(qb, b) > 1.8 ? 0.4 : 0;
      ease(b, near.vx * go + A.x * off, near.vy * go + A.y * off, 10, dt);
      return;
    }
    if (near.rush.chipped && state.t > near.rush.chipped) {
      // Chipped and by him: he turns after him from behind.
      stepOff(state, b, near, A);
      const ux = (near.x - qb.x) / l;
      const uy = (near.y - qb.y) / l;
      steer(b, near.x + ux * 0.8 + A.x * 0.6, near.y + uy * 0.8 + A.y * 0.6, dt, { speed: POCKET.helpGo, free: true });
      return;
    }
    steer(b, near.x + ((qb.x - near.x) / l) * 0.9, near.y + ((qb.y - near.y) / l) * 0.9, dt, { speed: POCKET.helpGo, free: true, arrive: false });
    if (nd < 1.1 && !near.rush.chipped) {
      near.rush.chipped = state.t + 0.35;
    }
    return;
  }
  // Otherwise double the man beside him.
  let r = k.dbl ? state.byId[k.dbl] : null;
  if (r && (!r.rush || r.rush.phase === "free")) {
    leaveDouble(state, b);
    r = null;
  }
  if (!r && k.help && state.t > (k.role === "out" ? POCKET.doubleOut : POCKET.doubleFrom)) {
    let best = POCKET.doubleReach;
    for (let i = 0; i < R.length; i++) {
      const rr = R[i];
      const rs = rr.rush;
      if (!rs.blockerId || rs.phase === "free" || (rs.dbl && rs.dbl !== b.id) || rs.hip > 0) continue;
      if (k.only && !k.only.has(rr.id)) continue;
      // Too late to change how he means to win.
      if (wayOn(state) && rs.phase === "engaged" && rs.shedAt != null && rs.shedAt - state.t < FIGHT_RULES.settle) continue;
      const o = state.byId[rs.blockerId];
      if (!o || !o.block || o.block.role === "back") continue;
      // Inside first.
      const g = dist(o, b) + (o.block.role === "out" ? 0.8 : 0);
      if (g < best && !taken(state, o, b.x < o.x ? -1 : 1)) {
        best = g;
        r = rr;
      }
    }
    if (r) {
      const o = state.byId[r.rush.blockerId];
      k.dbl = r.id;
      k.dblSide = b.x < o.x ? -1 : 1;
      k.dblI = -1;
      r.rush.dbl = b.id;
      // He comes off the other shoulder.
      if (o.block.role !== "out" && r.rush.move !== "inside" && r.rush.move !== "speed") r.rush.winSide = -k.dblSide;
    }
  }
  if (r && state.phase === "live" && taken(state, state.byId[r.rush.blockerId], k.dblSide, 0.8)) {
    leaveDouble(state, b);
    r = null;
  }
  if (r) {
    const o = state.byId[r.rush.blockerId];
    k.dblT = state.t;
    face(b, r.x, r.y);
    // A tackle coming in to help stays on the outside hip.
    const edge = k.role === "out" && o.block.role === "in";
    let tx = o.x + k.dblSide * (edge ? 0.9 : 0.8);
    let ty = o.y + (edge ? -0.1 : 0.3);
    // Not on the shoulder his man already has.
    if (r.rush.phase === "engaged" && hypot(tx - r.x, ty - r.y) < 0.85) {
      const l = dist(o, r) || 1;
      let px = (r.y - o.y) / l;
      let py = -(r.x - o.x) / l;
      if (px * k.dblSide < 0) {
        px = -px;
        py = -py;
      }
      tx = r.x + px * 0.85 - ((r.x - o.x) / l) * 0.35;
      ty = r.y + py * 0.85 - ((r.y - o.y) / l) * 0.35;
    }
    follow(b, tx, ty, o.vx, o.vy, 3.6, 8, dt, 5);
    if (k.dblI < 0 && r.rush.phase === "engaged" && dist(b, r) < 1.5) {
      k.dblI = state.blocks.length;
      state.blocks.push({ by: b.id, on: r.id, t0: state.t, t1: null, kind: "double" });
      if (!r.rush.doubled && r.rush.hip === 0 && !(wayOn(state) && r.rush.shedAt != null && r.rush.shedAt - state.t < FIGHT_RULES.settle)) r.rush.winT += POCKET.doubleHold * (r.rush.skill || 1);
      r.rush.doubled = true;
    }
    return;
  }
  spotOf(state, b, null, state.t, A, state.t + 0.1, B);
  face(b, b.x, b.y + 5);
  if (k.role === "back" && !moved(state)) {
    findLane(state, b, null, A.x, A.y, dt);
    follow(b, A.x + k.laneX, A.y + k.laneY, 0, 0, POCKET.setIn, POCKET.setEase, dt, 4);
    return;
  }
  follow(b, A.x, A.y, (B.x - A.x) * 10, (B.y - A.y) * 10, k.role === "out" ? POCKET.setOut : POCKET.setIn, POCKET.setEase, dt, 4);
}

// ------------------------------------------------------------ pressure

// What a quarterback in the pocket feels of a man gaining on his blocker.
// It builds as the win nears, muddies the pocket about when the rhythm runs
// out (sooner on some snaps) and hurries him only after that.
function felt(state, r, left, off, away) {
  const P = state.pocket;
  if (P.boot || state.lastBeat === undefined || moved(state)) return Infinity;
  const f = left * (P.hot && P.lead === r.id ? POCKET.feelHot : POCKET.feel) + off / Math.max(1, POCKET.feelClose - away);
  const u = state.t - P.last;
  const mud = (P.hot ? POCKET.mudHot : POCKET.mudFrom) + P.vary;
  const hurry = Math.max(mud + 0.2, POCKET.hurryFrom + Math.max(0, P.vary));
  const gate = u < mud ? 1 + (mud - u) * 1.1 : 1 - ((u - mud) / (hurry - mud)) * 0.55;
  return Math.max(0, f, gate);
}

// Seconds until this rusher is reckoned to get home.
export function pocketTtc(state, r, d, away) {
  const rs = r.rush;
  const won = rs.onT !== null && rs.onT !== undefined;
  const off = Math.max(0, d - 0.85);
  if (rs.phase === "engaged") {
    const rate = rateOf(state, rs);
    const ttc = Math.min(3, Math.max(0, rs.winT - rs.engagedT) / rate) * POCKET.warn + off / Math.max(1, POCKET.closeWon - away);
    if (state.pocket.boot || state.lastBeat === undefined || moved(state)) return Math.min(ttc, Infinity);
    return Math.min(ttc, felt(state, r, Math.min(3, dueIn(state, rs, rate)), off, away));
  }
  if (rs.phase === "approach") return d / Math.max(1, 6.5 - away) + Math.min(3, rs.winT) * 0.7 + 0.35;
  if (won) return Math.min(off / Math.max(1, POCKET.closeWon - away), felt(state, r, 0, off, away));
  const ttc = d / Math.max(1, POCKET.close - away);
  // Paced to arrive after the top of the drop: read as coming, not yet on him.
  if (rs.due && !moved(state) && !rs.contain && !rs.chaseFake) return Math.max(ttc, Math.min(0.95, rs.due - state.t));
  return ttc;
}
