import { bootEnd, holdHole } from "./play-action.js";
import { clamp } from "./geom.js";
import { steer, speedOf } from "./players.js";
import { hypot, atan2, sin, cos, exp } from "./math.js";
import { freePressure } from "./free-scramble-defense.js";
import { letGoStep, squareUp } from "./screen-play.js";
import { quickRush, quickBlock, fixHold, fixRush } from "./line-engine.js";
import { isWide, inNarrow, narrow } from "./front.js";
import { FIGHT_RULES, wayOn, plainHip, offHip } from "./solid-fight.js";
import { afterThrowMan } from "./line-late.js";
import { startPocket, pairStep, shedOff, shaped, pocketRush, pocketBlock, pocketTtc } from "./pocket.js";

// Scratch for one match: the cheapest way to each point of it, how that
// way got there, and what each rusher costs left free.
let DP = new Float64Array(256);
let HOW = new Uint8Array(256);
let FREE_COST = new Float64Array(32);
let ENTRY = new Float64Array(32);

// Match blockers to rushers. Each lineman owns the gap toward the slide; the
// back (when in protection) picks up the man side. Rushers no blocker can reach
// are free: they are the QB's to beat with a hot throw.
//
// `count` (the protectionCalls option) is the set of defenders the five
// linemen are responsible for: the down linemen and the Mike the QB pointed
// out. A lineman blocks only a man in the count; a back or tight end in the
// protection takes whoever is left on his side.
export function assignProtection(blockers, rushers, slide, ballX, count = null) {
  // (The rules below are written for the narrower front: front.js.)
  if (isWide(blockers, ballX)) return assignProtection(inNarrow(blockers, ballX), inNarrow(rushers, ballX), slide, ballX, count);
  if (count) return countProtection(blockers, rushers, slide, ballX, count);
  const B = new Array(blockers.length);
  for (let i = 0; i < blockers.length; i++) {
    const b = blockers[i];
    let lane = b.x;
    // Half-slide: the center and the slide-side linemen step to their slide
    // gap; the man-side guard and tackle block whoever is over them.
    const sliding = b.pos === "OL" && (b.x - ballX) * slide >= -0.2;
    if (b.pos === "OL") lane = sliding ? b.x + slide * 0.65 : b.x;
    else if (b.pos === "RB" || b.pos === "FB") lane = ballX - slide * 2.8;
    const priority = b.pos === "OL" ? 0 : 1.8; // backs and TEs pick up only what's left
    // A lineman can only reach so far from his gap; a back can scan wider.
    const reach = b.pos === "OL" ? (b.label === "LT" || b.label === "RT" ? 3.4 : 2.6) : 3.8;
    B[i] = { b, lane, priority, sliding, reach };
  }
  // Order-preserving match across the field (nobody crosses another blocker's
  // face). Leaving a rusher free is expensive, more so on the slide side, so
  // surplus rushers end up free on the man side, away from the slide.
  B.sort((a, b) => a.lane - b.lane);
  // Protection is about gaps at the pocket: a rusher aligned wide still
  // enters at the edge of the box.
  const R = rushers.slice().sort((a, b) => clamp(a.x, ballX - 5.5, ballX + 5.5) - clamp(b.x, ballX - 5.5, ballX + 5.5));
  const n = B.length;
  const m = R.length;
  const w = m + 1;
  const size = (n + 1) * w;
  if (size > DP.length) {
    DP = new Float64Array(size * 2);
    HOW = new Uint8Array(size * 2);
  }
  if (m > ENTRY.length) {
    FREE_COST = new Float64Array(m * 2);
    ENTRY = new Float64Array(m * 2);
  }
  const dp = DP;
  const how = HOW;
  const front = B[0]?.b.y ?? 0;
  for (let j = 0; j < m; j++) {
    const r = R[j];
    FREE_COST[j] = 10 + (slide * (r.x - ballX) > 0 ? 2 : 0) + (r.y - front > 3 ? -0.5 : 0);
    ENTRY[j] = clamp(r.x, ballX - 5.5, ballX + 5.5);
  }
  dp.fill(Infinity, 0, size);
  how.fill(0, 0, size);
  dp[0] = 0;
  for (let i = 0; i <= n; i++) {
    const L = i < n ? B[i] : null;
    for (let j = 0; j <= m; j++) {
      const at = i * w + j;
      const c = dp[at];
      if (c === Infinity) continue;
      if (i < n && c < dp[at + w]) {
        dp[at + w] = c;
        how[at + w] = 1; // blocker unused
      }
      if (j === m) continue;
      const fc = c + FREE_COST[j];
      if (fc < dp[at + 1]) {
        dp[at + 1] = fc;
        how[at + 1] = 2; // rusher free
      }
      if (i < n) {
        const off = ENTRY[j] - L.lane;
        const dx = Math.abs(off);
        if (dx > L.reach) continue;
        // Sliding linemen own the gap toward the slide; working back against it
        // is a stretch they rarely make.
        const against = L.sliding && off * slide < -1.0 ? 1.4 : 0;
        const mc = c + (dx + L.priority + against + (R[j].y - L.b.y > 3 ? 0.6 : 0));
        if (mc < dp[at + w + 1]) {
          dp[at + w + 1] = mc;
          how[at + w + 1] = 3;
        }
      }
    }
  }
  const usedB = [];
  const out = new Map();
  for (let i = n, j = m; i > 0 || j > 0; ) {
    const k = how[i * w + j];
    if (k === 1) i--;
    else if (k === 2) j--;
    else {
      out.set(R[j - 1].id, B[i - 1].b.id);
      usedB.push(B[i - 1].b.id);
      i--;
      j--;
    }
  }
  const free = [];
  for (let j = 0; j < m; j++) if (!out.has(rushers[j].id)) free.push(rushers[j].id);
  const spare = [];
  for (let i = 0; i < n; i++) if (!usedB.includes(blockers[i].id)) spare.push(blockers[i].id);
  return { byRusher: out, free, spare };
}

// The protectionCalls option. The linemen sort out the men in their count
// among themselves; then each back or tight end who stayed in takes the most
// dangerous man left on his side, inside first. A back's side is away from
// the slide (and the gap next to the center); a second back takes what's left.
function countProtection(blockers, rushers, slide, ballX, count) {
  const line = blockers.filter((b) => b.pos === "OL");
  const extras = blockers.filter((b) => b.pos !== "OL");
  const mine = rushers.filter((r) => count.has(r.id));
  const first = assignProtection(line, mine, slide, ballX);
  const byRusher = first.byRusher;
  const left = rushers.filter((r) => !byRusher.has(r.id));
  const entry = (r) => clamp(r.x, ballX - 5.5, ballX + 5.5);
  const inside = (a, b) => Math.abs(entry(a) - ballX) - Math.abs(entry(b) - ballX);
  const spare = [...first.spare];
  let backs = 0;
  for (const b of [...extras].sort((x, y) => (x.pos === "TE") - (y.pos === "TE"))) {
    const back = b.pos === "RB" || b.pos === "FB";
    const can = left.filter((r) => (back ? backs > 0 || (entry(r) - ballX) * slide <= 1 : Math.abs(entry(r) - b.x) <= 3.8)).sort(inside);
    if (back) backs += 1;
    if (!can.length) {
      spare.push(b.id);
      continue;
    }
    byRusher.set(can[0].id, b.id);
    left.splice(left.indexOf(can[0]), 1);
  }
  return { byRusher, free: left.map((r) => r.id), spare };
}

const WIN_MEAN = { EDGE_OL: 2.45, DL_OL: 2.8, LB_OL: 2.1, DB_OL: 2.2, EDGE_TE: 1.9, DL_TE: 2.1, LB_RB: 1.5, DB_RB: 1.6, EDGE_RB: 1.2, DL_RB: 1.3 };

function matchupKey(r, b) {
  const rk = r.pos === "EDGE" ? "EDGE" : r.pos === "DL" ? "DL" : r.pos === "LB" ? "LB" : "DB";
  const bk = b.pos === "OL" ? "OL" : b.pos === "TE" ? "TE" : "RB";
  return `${rk}_${bk}`;
}

export function initRush(state, rng) {
  const { rushers, blockers } = state;
  const prot = assignProtection(blockers, rushers, state.slide, state.ballX, state.counted || null);
  state.protection = prot;
  const wide = isWide(blockers, state.ballX);
  const fx = (p) => (wide ? narrow(p.x, state.ballX) : p.x);
  const tacklesX = blockers.filter((b) => b.label === "LT" || b.label === "RT").map(fx);
  const lo = Math.min(...tacklesX);
  const hi = Math.max(...tacklesX);
  // On play-action the rush is as slow as the fake was good.
  const fakeTime = state.fake ? state.fake.rushTime : 1;
  for (const r of rushers) {
    const bid = prot.byRusher.get(r.id) || null;
    const b = bid ? state.byId[bid] : null;
    const mean = b ? WIN_MEAN[matchupKey(r, b)] ?? 3 : 0;
    // Some reps the blocker simply wins the whole way.
    const holds = b && rng.chance(b.pos === "OL" ? 0.15 : 0.04);
    const winT = holds ? Infinity : Math.max(0.9, mean * state.knobs.rushTime * fakeTime * exp(rng.gauss(0, 0.22)));
    r.rush = { blockerId: bid, engaged: false, engagedT: 0, winT, phase: b ? "approach" : "free", edge: fx(r) < lo - 0.5 || fx(r) > hi + 0.5, side: r.x < state.ballX ? -1 : 1, freeAt: b ? null : 0 };
    if (b) b.block = { rusherId: r.id, engaged: false };
  }
  // T-E twist: the tackle crashes out, the end loops inside behind him. The
  // line passes it off most of the time; when it doesn't, the looper is free.
  if (state.stunt) {
    const side = state.stunt.side;
    const end = rushers.find((r) => r.pos === "EDGE" && Math.sign(r.x - state.ballX) === side);
    const tackle = rushers.find((r) => r.pos === "DL" && Math.sign(r.x - state.ballX) === side);
    if (end && tackle) {
      tackle.rush.crash = { x: end.x - side * 0.4, until: 0.55 };
      end.rush.loop = { x: state.ballX + side * 0.8, delay: 0.5 };
      const passed = rng.chance(state.knobs.stuntPickup ?? 0.65);
      state.stunt.passed = passed;
      const eb = end.rush.blockerId;
      const tb = tackle.rush.blockerId;
      if (passed) {
        end.rush.blockerId = tb;
        tackle.rush.blockerId = eb;
        if (tb) state.byId[tb].block.rusherId = end.id;
        if (eb) state.byId[eb].block.rusherId = tackle.id;
      } else {
        end.rush.blockerId = null;
        end.rush.phase = "free";
        if (eb) state.byId[eb].block.rusherId = tackle.id;
        if (tb) state.byId[tb].block = { rusherId: null, help: true };
        tackle.rush.blockerId = eb;
      }
    }
  }
  // Naked boot: the end on the boot side is left alone. He either stays home
  // and contains, or chases the fake and has to recover.
  if (state.drop.boot && state.bootSide) {
    const end = rushers.find((r) => r.pos === "EDGE" && Math.sign(r.x - state.ballX) === state.bootSide);
    if (end) {
      const bid = end.rush.blockerId;
      if (bid) state.byId[bid].block = { rusherId: null, help: true };
      end.rush.blockerId = null;
      end.rush.phase = "free";
      end.rush.contain = rng.chance(state.fake ? state.fake.contain : 0.4);
      end.rush.chaseFake = !end.rush.contain;
      state.containId = end.rush.contain ? end.id : null;
    }
  }
  for (const id of prot.spare) {
    const b = state.byId[id];
    // With the QB's count, a spare lineman helps only on a man in the count.
    b.block = { rusherId: null, help: true, only: b.pos === "OL" ? state.counted || null : null };
  }
  // A back or tight end who blocks well holds his man longer (setup.lineup).
  for (const r of rushers) r.rush.winT *= blockSkill(state, r.rush.blockerId);
  if (state.physics === 2) startPocket(state);
}

// How long a back or tight end holds a rusher, against the engine's own: 1
// unless the lineup says how well he blocks. Linemen are the engine's.
export function blockSkill(state, blockerId) {
  const b = blockerId ? state.byId[blockerId] : null;
  return b && b.pos !== "OL" && b.blockSkill ? b.blockSkill : 1;
}

// The protectionCalls review: what the QB's Mike and slide left unblocked,
// what the center's own calls would have left, and the calls that pick up
// the most (changing as little as possible: the slide before the Mike).
export function reviewProtection({ blockers, rushers, down, ballX, mikeId, slide, center }) {
  const plan = (mike, sl) => assignProtection(blockers, rushers, sl, ballX, new Set([...down, mike]));
  const made = plan(mikeId, slide);
  let best = { mikeId, slide, free: made.free };
  const blitzers = rushers.filter((r) => !down.includes(r.id)).map((r) => r.id);
  let centerFree = center.mikeId === mikeId && center.slide === slide ? made.free.slice() : null;
  for (const m of [mikeId, ...blitzers.filter((id) => id !== mikeId)]) {
    for (const sl of [slide, -slide]) {
      // The call made is already planned, and nothing beats nobody free.
      if (m === mikeId && sl === slide) continue;
      if (best.free.length === 0) break;
      const p = plan(m, sl);
      if (!centerFree && m === center.mikeId && sl === center.slide) centerFree = p.free.slice();
      if (p.free.length < best.free.length) best = { mikeId: m, slide: sl, free: p.free };
    }
  }
  return {
    mikeId,
    slide,
    free: made.free,
    centerFree: centerFree || plan(center.mikeId, center.slide).free,
    changed: mikeId !== center.mikeId || slide !== center.slide,
    best,
    blitzers,
    rushers: rushers.length,
    blockers: blockers.length,
  };
}

const BACK_SET_WIDE = 1.3; // yards off the quarterback toward his man
const BACK_SET_DEPTH = 2.5; // yards in front of the quarterback

function setPoint(state, b) {
  const qb = state.qb;
  const los = state.los;
  // A tight end or back with a down lineman on the edge sets like a tackle:
  // out and deep to meet the end's arc, not in toward the ball where he runs
  // past. (A blitzer from off the ball isn't on that arc.)
  const r = b.block && b.block.rusherId ? state.byId[b.block.rusherId] : null;
  // A back, or a tight end on a blitzer from off the ball, sets in front of
  // the quarterback on his man's side, not out from his own spot: the man is
  // coming to the quarterback, and from depth.
  if (b.pos !== "OL" && r && (b.pos !== "TE" || !(r.pos === "EDGE" || r.pos === "DL"))) {
    const side = r.x < qb.x ? -1 : 1;
    return { x: qb.x + side * BACK_SET_WIDE, y: Math.min(qb.y + BACK_SET_DEPTH, los - 0.5), back: true };
  }
  const isTackle = b.label === "LT" || b.label === "RT" || (b.pos !== "OL" && !!(r && r.rush && r.rush.edge && (r.pos === "EDGE" || r.pos === "DL")));
  const out = b.x < state.ballX ? -1 : 1;
  if (state.physics === 2) {
    const deep = (isTackle ? 2.8 : 1.4) + Math.max(0, state.t - 0.8) * 1.5;
    return { x: b.home.x + out * (isTackle ? 1.2 : 0), y: Math.max(qb.y + 1.5, los - Math.min(deep, isTackle ? 6 : 4.5)) };
  }
  const depth = isTackle ? 2.6 : b.pos === "OL" ? 1.6 : 2.2;
  const wide = isTackle ? 0.9 : 0;
  return { x: b.home.x + out * wide, y: Math.max(qb.y + 1.2, los - depth) };
}

// Aim point for a rusher. Edge rushers run to a spot just behind the QB's
// current depth, so a QB who climbs makes them overshoot the arc.
function rushAim(state, r) {
  const qb = state.qb;
  const lead = clamp(hypot(qb.x - r.x, qb.y - r.y) / 9, 0, 0.35);
  let ax = qb.x + qb.vx * lead;
  let ay = qb.y + qb.vy * lead;
  if (r.rush.edge && r.y > qb.y + 0.5) {
    ax += r.rush.side * 0.6;
    ay = qb.y - 1.1 - (state.qbDrift > 0 ? 0 : 0.2);
  }
  return { x: ax, y: ay };
}

// Once the quarterback has been steered, a shift of his drop can bend an
// assigned rusher's path around his blocker. Such a rusher goes through
// the blocker instead, and is picked up as he draws level with him.
const MEET_MISS = 0.9; // yards off his path from which the blocker would be missed
const MEET_REACH = 2.2; // yards from which the blocker gets a hand on him as he draws level
// A tackle who crashed out on a twist plants and turns in harder, to win
// back what bodies cost him on the way across.
const TWIST_GO = { arrive: false, speedFrac: 0.92, turn: 1 };
function meetBlocker(state, r, b, aim, dt) {
  // (Linemen releasing on a screen let their men through.)
  if (!b.block || (state.screen && state.screen.ol.includes(b.id))) return false;
  const dx = aim.x - r.x;
  const dy = aim.y - r.y;
  const l = hypot(dx, dy) || 1;
  const bx = b.x - r.x;
  const by = b.y - r.y;
  const g = hypot(bx, by);
  const along = (bx * dx + by * dy) / l;
  const off = Math.abs(bx * dy - by * dx) / l;
  const level = r.y <= b.y + 0.3;
  if (g < 1.15 || (g < MEET_REACH && (level || along < 0.5))) {
    r.rush.phase = "engaged";
    r.rush.engagedT = 0;
    b.block.engaged = true;
    return true;
  }
  if (off < MEET_MISS && along > 0 && along < l) return false;
  if (r.rush.crash && wayOn(state)) {
    TWIST_GO.turn = FIGHT_RULES.twistTurn;
    steer(r, b.x, b.y, dt, TWIST_GO);
    return true;
  }
  steer(r, b.x, b.y, dt, { arrive: false, speedFrac: 0.92 });
  return true;
}

const STUNT_REACH = 1.8; // yards: a blocker passed a twist engages the man coming to him from here

const FREE_GO = { arrive: false, speedFrac: 0.92, turn: 0.8, drive: 1 };
const WON_GO = { arrive: false, speedFrac: 0.92, turn: 0.8, drive: 1 };
const HIP = { x: 0, y: 0 };
const COME_GO = { arrive: false, speedFrac: 0.85 };

export function rushStep(state, r, dt) {
  const rs = r.rush;
  const qb = state.qb;
  // He read the screen: off the QB and after the back.
  const sc = state.screen;
  if (rs.readsScreen && sc && sc.releasedAt != null && state.t > sc.releasedAt + 0.3 && rs.phase !== "engaged") {
    const t = state.byId[sc.targetId];
    if (t) {
      r.faceTarget = null;
      steer(r, t.x + t.vx * 0.4, t.y + t.vy * 0.4, dt, { arrive: false });
      return;
    }
  }
  if (state.playAction && (rs.contain || rs.chaseFake)) {
    if (bootEnd(state, r, dt)) return;
  } else if (rs.contain) {
    const d = hypot(qb.x - r.x, qb.y - r.y);
    // (state.free.ride with qbSet: a drop taken up again after a brief breakout.)
    if (d > 4.5 && (!state.qbSet || (state.free && state.free.ride && state.t < state.drop.setTime)) && state.t < (state.physics === 2 ? 2.7 : 2.3)) {
      // Stay home: squeeze to the spot the boot is headed for; attack once
      // he pulls up to throw.
      r.faceTarget = { x: qb.x, y: qb.y };
      steer(r, state.dropTarget.x + state.bootSide * 1.5, state.los - 1.2, dt, { speedFrac: 0.7 });
      return;
    }
    r.faceTarget = null;
  }
  // Biting on the fake: he crashes down the line after the back, not into the
  // QB's mesh spot, and the boot gets out behind him.
  if (rs.chaseFake && !state.playAction && state.t < (state.physics === 2 ? 1.2 : 0.9)) {
    steer(r, state.ballX - state.bootSide * 2.5, state.los - 0.8, dt, { arrive: false });
    return;
  }
  if (rs.crash && state.t < rs.crash.until) {
    steer(r, rs.crash.x, state.los - 0.6, dt, { arrive: false });
    return;
  }
  if (rs.loop && state.t < rs.loop.delay) {
    // Loop: two steps upfield, then underneath and inside.
    steer(r, r.x, state.los + 0.2, dt, { speedFrac: 0.6 });
    return;
  }
  if (rs.loop && state.t < rs.loop.delay + 0.5) {
    steer(r, rs.loop.x, state.los - 1.2, dt, { arrive: false });
    if (rs.phase !== "free") return;
  }
  if (state.pocket && shaped(state) && pocketRush(state, r, dt)) return;
  const b = rs.blockerId ? state.byId[rs.blockerId] : null;
  const collapse = state.pocketCollapse;
  if (rs.phase === "free" || !b) {
    const aim = rushAim(state, r);
    if (rs.letGo !== undefined && letGoStep(state, r, aim, dt)) return;
    if (b && rs.shedAt != null && wayOn(state) && !state.qbRunner && !state.scramble) {
      WON_GO.speedFrac = FREE_GO.speedFrac + FIGHT_RULES.plain;
      WON_GO.drive = FIGHT_RULES.drive;
      steer(r, aim.x, aim.y, dt, WON_GO);
      return;
    }
    steer(r, aim.x, aim.y, dt, state.physics === 2 ? FREE_GO : { arrive: false });
    return;
  }
  if (rs.phase === "approach") {
    if (state.screen && state.screen.kind && quickRush(state, r, b, dt)) return;
    const aim = rushAim(state, r);
    if ((state.free || (state.physics === 2 && !rs.crash && !rs.loop)) && meetBlocker(state, r, b, aim, dt)) return;
    steer(r, aim.x, aim.y, dt, state.physics === 2 ? COME_GO : { arrive: false, speedFrac: 0.92 });
    // A twist: the man taking the crasher (and the looper, if the line passed
    // it) is waiting for him and gets a hand on him as he comes across. A
    // looper the line didn't pass is free: the twist won.
    // (On a screen the line is letting them through anyway.)
    const reach = state.stunt && !(state.screen && !state.screen.option) && (rs.crash || (rs.loop && state.stunt.passed)) ? STUNT_REACH : 1.15;
    if (hypot(b.x - r.x, b.y - r.y) < reach) {
      rs.phase = "engaged";
      rs.engagedT = 0;
      b.block.engaged = true;
    }
    return;
  }
  if (rs.phase === "engaged") {
    rs.engagedT += dt * (1 + collapse * 0.8 + state.qbDrift * 0.6 * (rs.edge ? 1 : 0.2));
    if (rs.engagedT >= rs.winT) {
      rs.phase = "free";
      b.block.engaged = false;
      b.down = 0.25;
      if (state.physics === 2) return shedOff(state, r);
      r.vx *= 0.4;
      r.vy *= 0.4;
      return;
    }
    // Locked up: the pair drifts toward the QB at a push rate; edge rushers
    // also bend the arc around the corner.
    if (state.screen && state.screen.kind) {
      if (quickRush(state, r, b, dt)) return;
      const vx = r.vx, vy = r.vy;
      pairStep(state, r, b, dt);
      return fixRush(state, r, b, dt, vx, vy);
    }
    if (state.physics === 2) return pairStep(state, r, b, dt);
    const toQ = atan2(qb.y - r.y, qb.x - r.x);
    const push = (rs.edge ? 0.8 : 1.0) * (1 + collapse) * (state.runBlocking ? 0.15 : 1);
    let ux = cos(toQ) * push;
    let uy = sin(toQ) * push;
    if (rs.edge && r.y > qb.y) ux += rs.side * 0.9;
    r.vx = ux;
    r.vy = uy;
    return;
  }
}

// How fast a blocker locked on a rusher can shuffle to stay square, and his
// top speed while locked up (yards a second).
const ENGAGED_SHUFFLE = 6;
// A lineman's jog toward the ball once it's thrown (a share of his top speed).
const AFTER_THROW_JOG = 0.45;
const ENGAGED_TOP = 7;

export function blockStep(state, b, dt) {
  const blk = b.block;
  if (!blk) return;
  if (state.lateHolds && afterThrowMan(state, b, dt)) return;
  if (state.playAction && holdHole(state, b, dt)) return;
  if (state.pocket && shaped(state)) return pocketBlock(state, b, dt);
  const r = blk.rusherId ? state.byId[blk.rusherId] : null;
  if (state.screen && state.screen.kind && (quickBlock(state, b, r, dt) || (r && r.rush.phase === "engaged" && fixHold(state, b, r, dt)))) return;
  if (state.screen && squareUp(state, b, r, dt, setPoint)) return;
  // The ball is out and his man has shed him (or he had none): he jogs
  // toward where it's going, as a lineman does after a pass.
  if (state.phase === "air" && !(r && r.rush.phase === "engaged")) {
    const tgt = state.ball.target;
    if (tgt) steer(b, tgt.x, Math.max(b.y, Math.min(tgt.y, b.y + 6)), dt, { speedFrac: AFTER_THROW_JOG, arrive: true });
    return;
  }
  if (r && r.rush.phase === "engaged") {
    // Stay square between the rusher and the QB: work to that spot, a step at
    // a time (it swings when the block locks up and as the QB moves).
    const qb = state.qb;
    const dx = qb.x - r.x;
    const dy = qb.y - r.y;
    const l = hypot(dx, dy) || 1;
    let tx = r.x + (dx / l) * 0.95 - b.x;
    let ty = r.y + (dy / l) * 0.95 - b.y;
    const hip = wayOn(state) ? plainHip(state, r.rush) : 0;
    if (hip > 0) {
      offHip(r.rush, dx / l, dy / l, hip, HIP);
      tx = r.x + HIP.x * 0.95 - b.x;
      ty = r.y + HIP.y * 0.95 - b.y;
    }
    const gap = hypot(tx, ty);
    const k = gap > ENGAGED_SHUFFLE * dt ? (ENGAGED_SHUFFLE * dt) / gap : 1;
    // He moves with his man, plus the shuffle (the step integrates it), no
    // faster than a lineman can.
    let vx = r.vx + (tx * k) / dt;
    let vy = r.vy + (ty * k) / dt;
    const v = hypot(vx, vy);
    if (v > ENGAGED_TOP) {
      vx *= ENGAGED_TOP / v;
      vy *= ENGAGED_TOP / v;
    }
    b.vx = vx;
    b.vy = vy;
    return;
  }
  if (r && r.rush.phase === "approach") {
    const sp = setPoint(state, b);
    const qb = state.qb;
    // Mirror: slide along the set line to stay between rusher and QB.
    const t = clamp((sp.y - r.y) / ((qb.y - r.y) || -1), 0, 1);
    const mx = r.x + (qb.x - r.x) * t;
    steer(b, sp.back ? clamp(mx, qb.x - 4.5, qb.x + 4.5) : clamp(mx, sp.x - 2.5, sp.x + 2.5), sp.y, dt);
    return;
  }
  // Beaten, or nobody to block: help toward the nearest engaged rusher or hold the set.
  const sp = setPoint(state, b);
  if (blk.help) {
    let near = null;
    let nd = 4;
    for (const rr of state.rushers) {
      if (rr.rush.phase === "engaged") continue;
      if (blk.only && !blk.only.has(rr.id)) continue;
      const d = hypot(rr.x - b.x, rr.y - b.y);
      if (d < nd) {
        nd = d;
        near = rr;
      }
    }
    if (near) {
      steer(b, near.x, near.y - 0.8, dt);
      if (nd < 1.1 && near.rush.phase === "free" && speedOf(near) > 2) {
        // A free hand can chip a rusher, buying a beat.
        near.vx *= 0.5;
        near.vy *= 0.5;
      }
      return;
    }
  }
  steer(b, sp.x, sp.y, dt);
}

// Pressure read for the HUD and accuracy model: time until the nearest rusher
// gets home, and from which side.
export function pressureRead(state) {
  const qb = state.qb;
  const chased = state.free ? freePressure(state, null) : null;
  if (chased) return chased;
  let best = Infinity;
  let from = null;
  const R = state.rushers;
  const shape = !!state.pocket && shaped(state);
  for (let i = 0; i < R.length; i++) {
    const r = R[i];
    const d = hypot(r.x - qb.x, r.y - qb.y);
    // Closing speed: a QB rolling away from a trailing rusher buys time; one
    // standing in the pocket reads as before.
    const away = d > 1e-6 ? (qb.vx * (qb.x - r.x) + qb.vy * (qb.y - r.y)) / d : 0;
    if (shape) {
      const ttc = pocketTtc(state, r, d, Math.max(0, away));
      if (ttc < best) {
        best = ttc;
        from = r;
      }
      continue;
    }
    let ttc = d / Math.max(1, (state.physics === 2 ? 6.5 : Math.max(4, r.attrs.speed * 0.9)) - Math.max(0, away));
    if (r.rush.phase === "engaged") ttc += Math.min(3, Math.max(0, r.rush.winT - r.rush.engagedT)) * 0.7 + 0.35 + (state.physics === 2 ? 0.7 : 0);
    else if (r.rush.phase === "approach") ttc += Math.min(3, r.rush.winT) * 0.7 + 0.35;
    if (ttc < best) {
      best = ttc;
      from = r;
    }
  }
  let level = "clean";
  if (best < 0.45) level = "hurried";
  else if (best < 1.0) level = "muddy";
  const angle = from ? atan2(from.y - qb.y, from.x - qb.x) : 0;
  return { ttc: best, level, angle, rusherId: from ? from.id : null };
}
