// Run blocking and run fits. At the snap every blocker gets one man, front
// first; the ones nobody has are the defense's extra hats. A block is a pair
// that moves together until the defender sheds it, and an unblocked defender
// reads the run and fills. The gain comes out of where they all end up.
import { FIELD_WIDTH } from "../../../qb/js/sim/field.js";
import { clamp } from "../../../qb/js/sim/geom.js";
import { hypot, exp } from "../../../qb/js/sim/math.js";
import { steer, brake } from "../../../qb/js/sim/players.js";
import { pursue } from "./ball-carrier.js";

const ENGAGE = 1.1; // yards apart when a block locks up
const PULLERS_MAX = 3; // more in-line pullers than this and the line is reaching, not pulling
const PULL_FROM = 1.6; // yards from the hole a man on the line has to be to pull to it, not just lead into it
const PULL_DEPTH = 1.3; // how far behind the line he runs, to clear the men who stay
const PULL_SPEED = 6.2; // yards a second, so that he can still turn
const LEAD_BOOST = 0.35; // a blocker on the move hits harder
const DOWN_BOOST = 0.8; // and one blocking down has the angle on his man
const TURN_UP = 0.3; // seconds short of the hole he turns up into it
const PULL_SEES = 3; // yards from his man he stops running flat and goes at him
const PULL_HIT = 1.4; // and hits him from: both are on the move, so it is a longer reach
const PULL_BEHIND = 13; // yards behind the hole a linebacker can be and still be his to meet there
const PULL_LINEMAN = 4; // and a lineman
const KICK_IN = 0.5; // how far inside the hole
const KICK_OUT = 3.6; // and outside it the end he kicks out can be lined up

// How a rep goes on average: `push` is yards a second the blocker drives his
// man (negative: gets driven back), `hold` is seconds before the man sheds.
const REPS = {
  OL_DL: { push: 0.15, hold: 1.9 },
  OL_EDGE: { push: 0.5, hold: 1.9 },
  OL_LB: { push: 1.0, hold: 1.6 },
  OL_DB: { push: 1.4, hold: 1.7 },
  TE_DL: { push: -0.1, hold: 1.5 },
  TE_EDGE: { push: 0.2, hold: 1.6 },
  TE_LB: { push: 0.5, hold: 1.5 },
  TE_DB: { push: 0.9, hold: 1.6 },
  RB_DL: { push: -0.6, hold: 0.8 },
  RB_EDGE: { push: -0.2, hold: 1.0 },
  RB_LB: { push: 0.4, hold: 1.2 },
  RB_DB: { push: 0.6, hold: 1.3 },
  WR_DL: { push: -1.0, hold: 0.6 },
  WR_EDGE: { push: -0.6, hold: 0.8 },
  WR_LB: { push: -0.2, hold: 1.0 },
  WR_DB: { push: 0.3, hold: 1.4 },
};
const blockerKey = (b) => (b.pos === "OL" ? "OL" : b.pos === "TE" ? "TE" : b.pos === "WR" ? "WR" : "RB");
const defenderKey = (d) => (d.pos === "DL" || d.pos === "EDGE" || d.pos === "LB" ? d.pos : "DB");

// The rep is settled when the two meet: skill, how hard the defense expects
// run, and how this one happens to go. Now and then the defender just beats him.
export function engage(state, b, d, { runHeavy = 0.5, boost = 0 } = {}) {
  const base = REPS[`${blockerKey(b)}_${defenderKey(d)}`];
  const skill = b.blockSkill || 1;
  const lean = runHeavy - 0.5;
  const dice = state.dice;
  let push = base.push + (skill - 1) * 1.6 - lean * 1.1 + boost + dice.gauss(0, 1.2);
  let hold = base.hold * skill * (1 - lean * 0.5) * exp(dice.gauss(0, 0.5)) + boost * 0.35;
  if (d.fit && d.fit.blitz) {
    // He is already coming downhill when they meet.
    push -= 0.7;
    hold *= 0.75;
  }
  if (dice.chance(clamp((b.pos === "WR" ? 0.1 : 0.17) + lean * 0.14, 0.02, 0.25))) {
    hold = dice.range(0.15, 0.45);
    push = -1.4;
  }
  const pair = { b: b.id, d: d.id, t: 0, push, hold };
  b.engagedTo = d.id;
  d.engagedBy = b.id;
  b.pair = pair;
  d.pair = pair;
  return pair;
}

export function release(state, d) {
  const b = d.engagedBy && state.byId[d.engagedBy];
  if (b) {
    b.engagedTo = null;
    b.pair = null;
    b.beatenBy = d.id;
    b.recoverAt = state.t + 0.35;
  }
  d.engagedBy = null;
  d.pair = null;
  d.shedT = state.t;
}

const COVER_RUN_READ = 0.55; // seconds before a man in coverage leaves it for the run

// How much sooner (or later) a man sees run because of where his coverage job
// has him looking: a squat corner and a quarters safety are run players, a
// linebacker with the deep middle or a slot receiver is not.
function runEyes(z) {
  if (!z) return 0;
  if (z.flat) return -0.15;
  if (z.quarter === "inside" || z.palms) return -0.08;
  if (z.seamFlat) return 0.07;
  if (z.kind === "deep") return 0.05;
  return z.robber ? -0.05 : 0;
}

const WRONG_GAP = 0.2; // how often a linebacker fits the wrong gap

function fitFor(state, d) {
  const a = d.ai.assign;
  const depth = d.y - state.los;
  const wide = Math.abs(d.x - state.ballX);
  const key = 0.4 - 0.28 * state.runCred; // a defense sitting on the run sees it sooner
  const lineman = d.pos === "DL" || d.pos === "EDGE";
  const blitz = (a.t === "rush" || a.t === "blitz") && !lineman;
  const dice = state.dice;
  let level = "deep";
  if (lineman || blitz || (depth <= 2.8 && wide <= 7)) level = "front";
  else if (depth <= 8.6 && wide <= 7.4) level = "second";
  else if (wide > 7.4 && depth <= 8.6) level = "wide";
  let react = 0.28 + key * 0.7 + dice.range(0, 0.22);
  if (blitz) react = key + dice.range(0.1, 0.35);
  else if (level === "front") react = lineman ? 0.05 : key * 0.7;
  else if (d.pos === "LB") react = key + dice.range(0, 0.18) + (a.t === "man" && !a.hug ? 0.12 : 0);
  else if (level === "second") react = key + 0.12 + dice.range(0, 0.18);
  else if (level === "wide") react = COVER_RUN_READ + (a.t === "man" ? 0.25 : 0) + dice.range(0, 0.25);
  if (level !== "front" && a.t === "zone") react = Math.max(0.1, react + runEyes(state.zones[a.zone]));
  let miss = dice.gauss(0, d.pos === "LB" ? 0.8 : 0.6);
  if (d.pos === "LB" && dice.chance(WRONG_GAP)) miss = dice.chance(0.5) ? 2.4 : -2.4;
  // How far past the line he meets the run: closer when he is playing it.
  const fill = Math.max(0.6, 3.6 - 2.2 * state.runCred + dice.gauss(0, 0.9));
  return { level, react, blitz, miss, fill };
}

const CHASE = 0.8; // what each yard he has to make up on a man already past him costs the match

// Order-preserving match of the men on the line to the men in the box, so no
// blocker crosses another's face and the defender left free is the one
// furthest from the play.
function matchLine(line, box, hit, kick) {
  const n = line.length;
  const m = box.length;
  const cost = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(Infinity));
  const how = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  cost[0][0] = 0;
  const freeCost = (d) => {
    if (d === kick) return 0;
    const off = Math.abs(d.x - hit.x);
    if (d.fit.level !== "front") return Math.max(1.6, 6.2 - 0.5 * off);
    // The end away from the play is the lineman to leave: he has the furthest to come.
    return (d.x - hit.x) * hit.side > -1 ? 10 : Math.max(2.8, 9 - 0.9 * off);
  };
  const pairCost = (L, d) => {
    if (d === kick) return Infinity;
    const dx = Math.abs(d.x - L.lane);
    if (d.fit.level === "front") {
      // A man already between him and the hole has the block; one who has to
      // catch him from behind mostly doesn't.
      const behind = (d.x - L.b.x) * Math.sign(hit.x - d.x);
      return dx > (L.edge ? 3.6 : 2.7) ? Infinity : dx + CHASE * Math.max(0, behind - 0.3);
    }
    return dx > 5 ? Infinity : dx + 0.9 + 0.2 * Math.max(0, d.y - L.b.y - 3);
  };
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      const c = cost[i][j];
      if (c === Infinity) continue;
      if (i < n && c < cost[i + 1][j]) {
        cost[i + 1][j] = c;
        how[i + 1][j] = 1;
      }
      if (j < m && c + freeCost(box[j]) < cost[i][j + 1]) {
        cost[i][j + 1] = c + freeCost(box[j]);
        how[i][j + 1] = 2;
      }
      if (i < n && j < m) {
        const k = c + pairCost(line[i], box[j]);
        if (k < cost[i + 1][j + 1]) {
          cost[i + 1][j + 1] = k;
          how[i + 1][j + 1] = 3;
        }
      }
    }
  }
  const out = [];
  for (let i = n, j = m; i > 0 || j > 0; ) {
    const k = how[i][j];
    if (k === 1) i--;
    else if (k === 2) j--;
    else {
      out.push([line[i - 1].b, box[j - 1]]);
      i--;
      j--;
    }
  }
  return out;
}

// A lineman with somebody on his nose takes him, and the man who had to come
// from further away for him gets the one behind instead.
function tradeUp(state, line) {
  const far = (b, d) => hypot(d.x - b.x, d.y - b.y);
  for (const own of line) {
    const d = own.job && state.byId[own.job.id];
    if (!d || d.fit.level !== "front" || far(own, d) < ENGAGE + 0.05) continue;
    let near = null;
    for (const b of line) {
      const has = b.job && state.byId[b.job.id];
      if (b === own || (has && has.fit.level === "front") || far(b, d) > (near ? far(near, d) : ENGAGE)) continue;
      near = b;
    }
    if (near) [own.job, near.job] = [near.job, own.job];
  }
}

// With a man pulling to the hole the rest block down: the one with the angle,
// on the hole side of a lineman, takes him from the one he would beat across.
function blockDown(state, line) {
  const { side } = state.hit;
  for (const own of line) {
    const d = own.job && state.byId[own.job.id];
    if (!d || d.fit.level !== "front" || (d.x - own.x) * side < 0.2) continue;
    const angle = line.find((b) => (b.x - d.x) * side > 0.2 && (b.x - d.x) * side < 1.6 && !(b.job && state.byId[b.job.id].fit.level === "front"));
    if (angle) [own.job, angle.job] = [angle.job, own.job];
  }
}

export function planRunBlocks(state) {
  const { los, ballX, runner } = state;
  const cross = crossingPoint(runner.runPath, los + 1, runner);
  state.hit = { x: cross.x, side: cross.x >= ballX ? 1 : -1 };
  for (const d of state.defense) {
    d.fit = fitFor(state, d);
    d.engagedBy = null;
    d.pair = null;
  }
  const taken = new Set();
  const give = (b, d) => {
    b.job = d ? { id: d.id } : null;
    if (d) taken.add(d.id);
  };
  const kindOf = (b) => b.assignSpec?.block?.kind || "runDrive";
  const dirOf = (b) => b.assignSpec?.block?.dir || 0;

  const stalkers = [];
  const pullers = [];
  const leads = [];
  const line = [];
  for (const b of state.blockers) {
    b.engagedTo = null;
    b.pair = null;
    b.job = null;
    const kind = kindOf(b);
    const inline = b.y > los - 2 && Math.abs(b.x - ballX) < 7;
    if (kind === "stalk" || (b.pos === "WR" && !inline)) stalkers.push(b);
    else if (!inline) leads.push(b);
    else if (kind === "pullLead") pullers.push(b);
    else line.push(b);
  }
  const reaching = pullers.length > PULLERS_MAX;
  if (reaching) line.push(...pullers.splice(0));

  // Men who pull get there nearest first. The end just outside the hole is
  // left for the first of them to kick out.
  const { side } = state.hit;
  const away = (b) => (cross.x - b.x) * side;
  pullers.sort((a, b) => away(a) - away(b));
  let kick = null;
  if (pullers.some((b) => away(b) > PULL_FROM)) {
    for (const d of state.defense) {
      const out = (d.x - cross.x) * side;
      if (!d.leave && d.fit.level === "front" && !d.fit.blitz && out > -KICK_IN && out < KICK_OUT && (!kick || out > (kick.x - cross.x) * side)) kick = d;
    }
  }

  state.gap = !!kick;
  // The man an option reads is left alone (d.leave).
  const box = state.defense.filter((d) => !d.leave && (d.fit.level === "front" || d.fit.level === "second"));
  box.sort((a, b) => a.x - b.x);
  const lanes = line.map((b) => ({ b, lane: b.x + dirOf(b) * (reaching ? 1.2 : 0.6), edge: b.pos !== "OL" || b.label === "LT" || b.label === "RT" }));
  lanes.sort((a, b) => a.lane - b.lane);
  for (const [b, d] of matchLine(lanes, box, state.hit, kick)) give(b, d);
  tradeUp(state, line);
  if (kick) blockDown(state, line);

  // Pullers and lead blockers take who is left, nearest the hole first.
  const loose = state.defense.filter((d) => !d.leave && !taken.has(d.id) && d.fit.level !== "deep");
  loose.sort((a, b) => Math.abs(a.x - cross.x) + 0.3 * (a.y - los) - (Math.abs(b.x - cross.x) + 0.3 * (b.y - los)));
  if (kick) loose.unshift(...loose.splice(loose.indexOf(kick), 1));
  for (const b of [...leads, ...pullers]) {
    b.lead = true;
    b.pulling = b.y > los - 2 && away(b) > PULL_FROM;
    const his = (d) => (b.pulling ? d.fit.level !== "wide" && (d.x - cross.x) * side > -(d.fit.level === "front" ? PULL_LINEMAN : PULL_BEHIND) : Math.abs(d.x - cross.x) < 9);
    const i = loose.findIndex(his);
    give(b, i < 0 ? null : loose.splice(i, 1)[0]);
  }
  // Receivers take the nearest man off the line, closest pair first: the corner
  // over them, or a linebacker nobody else has.
  const pairs = [];
  for (const b of stalkers) {
    for (const d of state.defense) {
      if (d.leave || d.fit.level === "front") continue;
      const k = hypot(d.x - b.x, d.y - b.y) + (d.pos === "LB" ? 1.5 : 0) + (d.fit.level === "deep" ? 2 : 0);
      if (k < 13) pairs.push({ b, d, k });
    }
  }
  pairs.sort((p, q) => p.k - q.k);
  for (const { b, d } of pairs) if (!b.job && !taken.has(d.id)) give(b, d);

  // A lineman with nobody over him gets a shoulder on the man next door on his way.
  for (const b of line) {
    const mine = b.job && state.byId[b.job.id];
    if (mine && mine.fit.level === "front") continue;
    let near = null;
    let nd = 2.1;
    for (const d of state.defense) {
      if (d.fit.level !== "front") continue;
      const dd = hypot(d.x - b.x, d.y - b.y);
      if (dd < nd) {
        nd = dd;
        near = d;
      }
    }
    b.comboId = near ? near.id : null;
  }
}

export function crossingPoint(path, y, from) {
  let px = from.x;
  let py = from.y;
  for (const p of path) {
    if (p.y >= y && p.y > py) {
      const k = clamp((y - py) / (p.y - py), 0, 1);
      return { x: px + (p.x - px) * k, y };
    }
    px = p.x;
    py = p.y;
  }
  return { x: px, y };
}

// A blocker whose man is gone looks for the next one who can get to the ball.
function nextMan(state, b, c) {
  let best = null;
  let bd = 6;
  for (const d of state.defense) {
    if (d.engagedBy || d.leave || d.down > 0 || d.id === b.beatenBy) continue;
    if (d.y < b.y - 1.2 && b.y > c.y) continue;
    const dd = hypot(d.x - b.x, d.y - b.y) + 0.35 * hypot(d.x - c.x, d.y - c.y);
    if (dd < bd) {
      bd = dd;
      best = d;
    }
  }
  return best;
}

// Pulling: a step back, flat behind the line to the hole, then up through it.
// Whoever has come through in his way is the man he blocks.
function pull(state, b, d, c, dt) {
  const { side } = state.hit;
  let meet = null;
  let md = PULL_SEES;
  for (const o of state.defense) {
    if (o.engagedBy || o.down > 0 || (o !== d && ((o.x - b.x) * side < 0.2 || o.y > state.los + 0.3))) continue;
    const dist = hypot(o.x - b.x, o.y - b.y);
    if (dist < PULL_HIT) {
      b.pulling = false;
      const pair = engage(state, b, o, { runHeavy: state.runCred, boost: LEAD_BOOST });
      if ((o.x - state.hit.x) * side > -KICK_OUT) pair.kick = side;
      return;
    }
    if (dist < md) {
      md = dist;
      meet = o;
    }
  }
  if (meet) {
    const lead = Math.min(0.4, md / 8);
    steer(b, meet.x + meet.vx * lead, meet.y + meet.vy * lead, dt, { arrive: false });
    return;
  }
  if ((state.hit.x - b.x) * side < TURN_UP * b.vx * side || ((c.x - b.x) * side > 0.5 && c.y > state.los - 2)) {
    b.pulling = false;
    b.lookAt = 0;
  }
  steer(b, b.x + side * 1.8, state.los - PULL_DEPTH, dt, { speedFrac: Math.min(1, PULL_SPEED / b.attrs.speed), arrive: false });
}

export function stepRunBlocker(state, b, c, dt) {
  if (b.pair) return; // stepPairs moves him
  if (b.recoverAt && state.t < b.recoverAt) {
    brake(b, dt);
    return;
  }
  let d = b.job && state.byId[b.job.id];
  if (b.pulling) {
    pull(state, b, d, c, dt);
    return;
  }
  const gone = !d || d.down > 0 || (d.engagedBy && d.engagedBy !== b.id) || (b.beatenBy === d.id) || hypot(d.x - c.x, d.y - c.y) + 0.5 < hypot(d.x - b.x, d.y - b.y);
  if (gone && state.t > (b.lookAt || 0)) {
    b.lookAt = state.t + 0.2;
    d = nextMan(state, b, c);
    b.job = d ? { id: d.id } : null;
  }
  if (b.comboId && state.t < 0.75 && !b.lead) {
    const m = state.byId[b.comboId];
    if (m && m.pair && !m.pair.combo && hypot(m.x - b.x, m.y - b.y) < 1.5) {
      m.pair.combo = true;
      m.pair.push += 0.9;
      m.pair.hold += 0.35;
    }
  }
  if (!d) {
    // Nobody left to hit: out in front of the ball.
    steer(b, b.x + clamp(c.x - b.x, -2, 2), Math.max(b.y, c.y) + 3, dt, { speedFrac: 0.75, arrive: false });
    return;
  }
  const dist = hypot(d.x - b.x, d.y - b.y);
  if (dist < ENGAGE && !d.engagedBy) {
    engage(state, b, d, { runHeavy: state.runCred, boost: b.lead ? LEAD_BOOST : state.gap && (b.x - d.x) * state.hit.side > 0 ? DOWN_BOOST : 0 });
    return;
  }
  const crack = b.pos === "WR" && d.fit.level !== "wide";
  if (crack && c.y < state.los) {
    // The man is on his way to the hole, so that is where to hit him.
    steer(b, (d.x + state.hit.x) / 2, (d.y + state.los + d.fit.fill) / 2, dt, { arrive: false });
    return;
  }
  const lead = clamp(dist / 9, 0, 0.35);
  const side = Math.sign(state.hit.x - d.x) || 1;
  // He aims for the shoulder between his man and the hole.
  steer(b, d.x + d.vx * lead + side * 0.35, d.y + d.vy * lead - 0.35, dt, { speedFrac: b.pos === "WR" && !crack ? 0.72 : 1, arrive: false });
}

// Every locked-up pair moves once: the drive, the line's flow toward the
// play, and the defender leaning back toward the ball.
export function stepPairs(state, c, dt) {
  for (const d of state.defense) {
    const p = d.pair;
    if (!p) continue;
    const b = state.byId[p.b];
    const near = hypot(d.x - c.x, d.y - c.y);
    // He feels the back beside him and fights off toward him; once the back is
    // by them both there is nothing left to block with.
    p.t += dt * (c.y > d.y + 1.5 ? 3 : near < 2 ? 1.5 : 1);
    if (p.t >= p.hold || b.down > 0) {
      release(state, d);
      d.vx *= 0.5;
      d.vy *= 0.5;
      continue;
    }
    const laneX = c.y > state.los - 1.5 ? c.x : state.hit ? state.hit.x : c.x;
    const toLane = clamp(laneX - d.x, -1, 1);
    const past = c.y > d.y + 0.5;
    const flow = (b.assignSpec?.block?.dir || 0) * (b.pos === "WR" ? 0 : past ? 0 : 0.7);
    // One who is kicked out goes away from the hole, not toward it.
    const wantX = p.kick && c.y < state.los + 2 ? p.kick * (0.5 + 0.4 * clamp(p.push, -1, 1)) : flow + toLane * (0.45 - 0.3 * clamp(p.push, -1, 1));
    const wantY = past ? 0.4 : p.push;
    const ease = Math.min(1, dt * 7);
    d.vx += (wantX - d.vx) * ease;
    d.vy += (wantY - d.vy) * ease;
    d.x = clamp(d.x + d.vx * dt, 0.4, FIELD_WIDTH - 0.4);
    d.y += d.vy * dt;
    d.faceTarget = null;
    // The blocker keeps himself between his man and the lane.
    const side = toLane >= 0 ? 1 : -1;
    const tx = d.x + side * 0.5;
    const ty = d.y - 0.72;
    const mx = clamp((tx - b.x) * 6, -4, 4);
    const my = clamp((ty - b.y) * 6, -4, 4);
    b.vx = mx;
    b.vy = my;
    b.x += mx * dt;
    b.y += my * dt;
  }
}

const BODY = 0.9; // yards two men take up side by side
const BACK = 0.75; // and how close the back squeezes by a man
const GIVES = 5; // yards a second they make room for each other at
const BACK_GIVES = 8; // and the back for a man he runs up behind
const BUMP = 1.5; // how fast that takes away the speed he is running into the man with

// Nobody stands inside anybody else: men who overlap are eased apart, and the
// back slides off his own blockers and the men they hold instead of running
// through them. A free defender on the back is a tackle, not a bump.
export function makeRoom(state, c, dt) {
  apart(state.inTheWay || (state.inTheWay = [...state.offense.filter((o) => o !== state.qb || o === c), ...state.defense]), c, dt);
}

const POCKET = 5; // yards either side of the ball a man leaving the backfield still has linemen to get around

// On a pass that goes for the men in the pocket and, apart from them, for the
// men in coverage, but not for receivers who cross.
export function makePocketRoom(state, dt) {
  const men = state.pocket || (state.pocket = []);
  men.length = 0;
  for (const b of state.blockers) {
    const r = b.block && b.block.rusherId ? state.byId[b.block.rusherId] : null;
    b.goTo = r && r.rush.phase === "approach" ? r.x : null;
    men.push(b);
  }
  for (const r of state.receivers) if (r.status === "check" || (r.y < state.los && Math.abs(r.x - state.ballX) < POCKET)) men.push(r);
  for (const d of state.rushers) men.push(d);
  apart(men, null, dt);
  men.length = 0;
  for (const d of state.defense) if (!d.rush) men.push(d);
  apart(men, null, dt);
}

const locked = (b, d) => (b.pair ? b.pair === d.pair : !!d.rush && d.rush.phase === "engaged" && d.rush.blockerId === b.id);

function apart(men, c, dt) {
  for (let i = 0; i < men.length; i++) {
    const a = men[i];
    if (a.down > 0) continue;
    for (let j = i + 1; j < men.length; j++) {
      const b = men[j];
      const dx = b.x - a.x;
      if (dx >= BODY || dx <= -BODY || b.down > 0) continue;
      const dy = b.y - a.y;
      const d2 = dx * dx + dy * dy;
      const back = a === c || b === c;
      const room = back ? BACK : BODY;
      if (d2 >= room * room || (a.side !== b.side && locked(a, b))) continue;
      if (back && a.side !== b.side && !(a === c ? b : a).pair) continue;
      const dist = Math.sqrt(d2);
      let nx = dist > 0.02 ? dx / dist : 1;
      let ny = dist > 0.02 ? dy / dist : 0;
      // Two blockers in each other's way go by toward their own men.
      const order = a.goTo == null && b.goTo == null ? 0 : (b.goTo ?? b.x) - (a.goTo ?? a.x);
      if (order * dx < 0) {
        nx = -Math.sign(dx);
        ny = 0;
      }
      const give = Math.min(room - dist, (back ? BACK_GIVES : GIVES) * dt);
      const mine = !back ? 0.5 : a === c ? 0.75 : 0.25;
      a.x -= nx * give * mine;
      a.y -= ny * give * mine;
      b.x += nx * give * (1 - mine);
      b.y += ny * give * (1 - mine);
      if (!back) continue;
      const into = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
      if (into <= 0) continue;
      const k = (a === c ? -1 : 1) * into * Math.min(1, BUMP * dt);
      c.vx += nx * k;
      c.vy += ny * k;
    }
  }
}

export function stepRunDefender(state, d, c, dt) {
  if (d.pair) return;
  const f = d.fit;
  const t = state.t;
  const los = state.los;
  if (d.shedT != null && t < d.shedT + 0.15) {
    brake(d, dt);
    return;
  }
  if (t < f.react) {
    if (f.blitz) {
      // Coming through his gap for the passer; he hasn't seen the ball yet.
      d.faceTarget = null;
      steer(d, d.x + clamp(state.qb.x - d.x, -1, 1) * 0.5, los - 2, dt, { arrive: false });
      return;
    }
    // Reading it: he creeps the way the back is going, no further.
    d.faceTarget = { x: c.x, y: c.y };
    const creep = f.level === "second" ? 0.3 : 0.18;
    steer(d, d.x + clamp(c.x - d.x, -1, 1) * 0.6, d.y + (f.level === "deep" ? 0.4 : 0), dt, { speedFrac: creep });
    return;
  }
  const inBackfield = c.y < los - 0.6 && !(state.carry && state.carry.wrap);
  if (inBackfield) {
    // He fits where the back is going to hit the line, not the backfield.
    const tCross = clamp((los - c.y) / Math.max(3.5, c.vy), 0, 1.1);
    const crossX = clamp(c.x + c.vx * tCross, c.x - 6, c.x + 6);
    if (f.level === "front") {
      const edge = d.pos === "EDGE" || d.pos === "CB" || d.pos === "S";
      const side = d.x >= state.ballX ? 1 : -1;
      // An end nobody blocks squeezes down the line but keeps his outside arm free.
      const keep = edge ? side * 1.1 : 0;
      d.faceTarget = null;
      const away = edge && (d.x - state.ballX) * state.hit.side < 0;
      steer(d, crossX + keep + f.miss * 0.6, los - (edge ? 0.4 : 0.6), dt, { speedFrac: away ? 0.45 : edge ? 0.72 : 0.85, arrive: false });
      return;
    }
    if (f.level === "second") {
      // Going sideways he has bodies to get over and around.
      const traffic = 0.05 * clamp(Math.abs(crossX - d.x) - 2, 0, 5);
      steer(d, crossX + f.miss, los + f.fill, dt, { speedFrac: 0.9 - traffic, arrive: true });
      d.faceTarget = null;
      return;
    }
    if (f.level === "deep") {
      steer(d, crossX, Math.max(los + 6, d.y - 4), dt, { speedFrac: 0.92 });
      d.faceTarget = null;
      return;
    }
  }
  if (f.level === "deep" && c.y < d.y - 4) {
    // The last man closes under control and doesn't give up the middle.
    const lead = clamp((d.y - c.y) / 12, 0.2, 0.8);
    d.faceTarget = null;
    steer(d, c.x + c.vx * lead, Math.max(c.y + 3.2, c.y + c.vy * lead), dt, { speedFrac: 0.86, arrive: false });
    return;
  }
  pursue(state, d, c, dt);
}

const JOG = 0.55; // share of his top speed a man with nobody to block follows the ball at
const ALONGSIDE = 5; // yards from the ball carrier he keeps

// Nobody to block, or too far off to help: he jogs after the play.
function tagAlong(state, o, c, dt) {
  const gap = hypot(o.x - c.x, o.y - c.y);
  if (o === state.qb || gap < ALONGSIDE) return brake(o, dt);
  o.faceTarget = null;
  steer(o, c.x + ((o.x - c.x) / gap) * ALONGSIDE, c.y + ((o.y - c.y) / gap) * ALONGSIDE + 2, dt, { arrive: false, speedFrac: o.pos === "OL" ? JOG * 0.8 : JOG });
}

// Downfield after a catch or on a scramble: the nearest teammates in front of
// the carrier find somebody to block. Anyone in `busy` has something else to do.
export function escort(state, c, dt, busy = null) {
  for (const o of state.offense) {
    if (o.id === c.id || o.pair || busy?.has(o)) continue;
    if (o.recoverAt && state.t < o.recoverAt) {
      brake(o, dt);
      continue;
    }
    if (hypot(o.x - c.x, o.y - c.y) > 16 || o.y < c.y - 3) {
      tagAlong(state, o, c, dt);
      continue;
    }
    let near = null;
    let bd = 7;
    for (const d of state.defense) {
      if (d.engagedBy || d.down > 0 || d.id === o.beatenBy || d.y < c.y - 0.5) continue;
      const dd = hypot(d.x - o.x, d.y - o.y);
      if (dd < bd) {
        bd = dd;
        near = d;
      }
    }
    if (!near) {
      tagAlong(state, o, c, dt);
      continue;
    }
    if (bd < ENGAGE) {
      const pair = engage(state, o, near);
      pair.hold *= 0.6;
      continue;
    }
    steer(o, near.x + near.vx * 0.15, near.y - 0.3, dt, { speedFrac: 0.8, arrive: false });
  }
}
