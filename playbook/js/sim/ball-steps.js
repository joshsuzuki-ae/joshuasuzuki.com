// The ball's way through a play: who hands or pitches it to whom, where on his
// path he does it, and which defender decides whether he does.
//
// A step is a node of spec.ballGraph.nodes:
//   { id, kind: "transfer", mode: "handoff" | "pitch", actorId, toId, at, toAt, read }
// `at` counts the dots of the actor's path: 0 is where he starts, 2 is his second
// dot, 1.5 is halfway between his first and second. `toAt` is where on his own path
// the other man gets it, or missing for the best place. `read` is a key of READS: the
// actor gives the ball up unless that defender takes the man he would give it to,
// and otherwise keeps it and goes on to his own next step.
// Steps listed before the pass node happen before the throw, the ones after it
// once the pass is caught. A play without steps is a plain run or pass, and its
// older transfer nodes, which have no `at`, are not steps.
//
// On a run, the pass node's `rpo` { toId, orRun } is what the passer does when he
// pulls the ball: throws to that man, or with `orRun` runs when he is covered. A man
// who may get it on a run is not out on a route, so it can't go to him.
import { clamp } from "../../../qb/js/sim/geom.js";
import { hypot } from "../../../qb/js/sim/math.js";

export const MAX_STEPS = 6;
const TRAIL_FAR = 6;
export const PITCH_FAR = 9; // yards: past this a pitch is a long way to throw it

// Left and right as the offense, and the screen, see them.
export const READS = {
  endL: "Left end",
  endR: "Right end",
  lbL: "Left linebacker",
  lbM: "Middle linebacker",
  lbR: "Right linebacker",
  slot: "Slot defender",
  cornerL: "Left corner",
  cornerR: "Right corner",
  safetyL: "Left safety",
  safetyR: "Right safety",
  tackleL: "Left tackle",
  tackleR: "Right tackle",
};
const OTHER_SIDE = { L: "R", R: "L" };
export const mirrorRead = (key) => (/[LR]$/.test(key) ? key.slice(0, -1) + OTHER_SIDE[key.slice(-1)] : key);

const GROUPS = { end: ["EDGE"], lb: ["LB"], corner: ["CB"], safety: ["S"], tackle: ["DL"] };

// The defender a read means on this snap, from where the defense has lined up.
export function findRead(defense, key) {
  if (key === "slot") return ["NB", "SAM", "DIME", "SS"].map((role) => defense.find((d) => d.role === role)).find(Boolean) || null;
  const side = key.slice(-1);
  const men = defense.filter((d) => GROUPS[key.slice(0, -1)]?.includes(d.pos) && d.role !== "NB" && d.role !== "DIME").sort((a, b) => a.x - b.x);
  if (!men.length) return null;
  return side === "L" ? men[0] : side === "R" ? men[men.length - 1] : men[Math.floor((men.length - 1) / 2)];
}

const nodesOf = (spec) => spec.ballGraph?.nodes || [];
export const isStep = (n) => n.kind === "transfer" && typeof n.at === "number";
export const passOf = (spec) => nodesOf(spec).find((n) => n.kind === "pass") || null;
export const hasSteps = (spec) => nodesOf(spec).some(isStep);
export function rpoOf(spec) {
  const rpo = spec.playType === "run" && hasSteps(spec) ? passOf(spec)?.rpo : null;
  return rpo && !stepsOf(spec).before.some((s) => s.toId === rpo.toId) ? rpo : null;
}

export function stepsOf(spec) {
  const nodes = nodesOf(spec);
  const pass = nodes.findIndex((n) => n.kind === "pass");
  const before = nodes.filter((n, i) => isStep(n) && (pass < 0 || i < pass));
  const after = pass < 0 ? [] : nodes.filter((n, i) => isStep(n) && i > pass);
  return { before, after };
}

export const manOf = (spec, id) => spec.players.find((p) => p.id === id) || null;

// ---- paths -------------------------------------------------------------------

export function startOf(spec, p) {
  const motion = (spec.presnap || []).find((s) => s.kind === "motion" && s.playerId === p.id && s.path?.length);
  const { dx, dy } = motion ? motion.path[motion.path.length - 1] : p.align;
  return { dx, dy };
}

export function dotsOf(spec, id) {
  const a = spec.assignments[id];
  return (a?.role === "route" ? a.route?.pts : a?.role === "runner" ? a.run?.pts : null) || [];
}

// A path the page drew says so with `auto`, and the page may draw it again. One
// without it is somebody's own work and stays as it is.
const pathHolder = (spec, id) => spec.assignments[id]?.route || spec.assignments[id]?.run || null;
export const isOurs = (spec, id) => !dotsOf(spec, id).length || !!pathHolder(spec, id)?.auto;

export function keepAsDrawn(spec, id) {
  delete pathHolder(spec, id)?.auto;
}

// His start and his dots, as one line.
export function lineOf(spec, id) {
  const p = manOf(spec, id);
  return p ? [startOf(spec, p), ...dotsOf(spec, id)] : [];
}

export function pointOn(line, at) {
  const a = clamp(at, 0, line.length - 1);
  const i = Math.min(Math.floor(a), Math.max(0, line.length - 2));
  const from = line[i];
  const to = line[i + 1] || from;
  const f = a - i;
  return { dx: from.dx + (to.dx - from.dx) * f, dy: from.dy + (to.dy - from.dy) * f };
}

const DOT_SNAP = 0.7; // yards from a dot that count as on it

// The spot on a line nearest to a point, as a place along it and a distance.
export function nearestOn(line, dx, dy) {
  let best = { at: 0, d: hypot(dx - line[0].dx, dy - line[0].dy) };
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[i + 1];
    const vx = b.dx - a.dx;
    const vy = b.dy - a.dy;
    const l2 = vx * vx + vy * vy;
    const f = l2 > 1e-6 ? clamp(((dx - a.dx) * vx + (dy - a.dy) * vy) / l2, 0, 1) : 0;
    const d = hypot(dx - a.dx - vx * f, dy - a.dy - vy * f);
    if (d >= best.d) continue;
    const l = Math.sqrt(l2);
    const at = f * l < DOT_SNAP ? i : (1 - f) * l < DOT_SNAP ? i + 1 : i + f;
    best = { at: Math.round(at * 100) / 100, d };
  }
  return best;
}

export const spotOf = (spec, step) => pointOn(lineOf(spec, step.actorId), step.at);

const HAND_IDEAL = 0.4; // yards apart that are right for a handoff
const PITCH_IDEAL = 4.5; // and for a pitch
const SAMPLE = 0.1;

// Where the man getting the ball should be when it leaves: the place picked for him,
// or the one on his own line that is near enough and behind it. Without a line he
// waits where he stands.
export function meetingOf(spec, step, depth = 7) {
  const spot = spotOf(spec, step);
  const line = lineOf(spec, step.toId);
  if (!line.length) return null;
  if (line.length === 1 && manOf(spec, step.toId).pos === "QB") line[0].dy = Math.min(line[0].dy, -depth);
  const forward = (p) => step.mode === "pitch" && p.dy > spot.dy + 0.25;
  if (typeof step.toAt === "number") {
    const p = pointOn(line, step.toAt);
    return { at: Math.min(step.toAt, line.length - 1), dx: p.dx, dy: p.dy, d: hypot(p.dx - spot.dx, p.dy - spot.dy), forward: forward(p) };
  }
  const ideal = step.mode === "handoff" ? HAND_IDEAL : PITCH_IDEAL;
  let best = null;
  for (let at = 0; at <= line.length - 1 + 1e-9; at += SAMPLE) {
    const p = pointOn(line, at);
    const d = hypot(p.dx - spot.dx, p.dy - spot.dy);
    const cost = Math.abs(d - ideal) + (step.mode === "handoff" ? 0 : 2.5 * Math.max(0, p.dy - spot.dy + 0.3));
    if (!best || cost < best.cost - 1e-9) best = { at, dx: p.dx, dy: p.dy, d, cost };
  }
  return { ...best, forward: forward(best) };
}

// ---- who can have it -----------------------------------------------------------

// Everyone who may have the ball before the throw, the last man it is meant for,
// and everyone who may catch it.
export function holdersOf(spec) {
  const { before, after } = stepsOf(spec);
  const early = new Set([spec.ballGraph.snapTo]);
  let last = spec.ballGraph.snapTo;
  if (!before.length && spec.playType === "run") {
    // A plain run: he hands it to the man with the run path.
    last = spec.players.find((p) => spec.assignments[p.id]?.role === "runner")?.id || last;
    early.add(last);
  }
  for (const s of before) {
    early.add(s.toId);
    last = s.toId;
  }
  const rpo = rpoOf(spec);
  const late = new Set(rpo ? [rpo.toId] : spec.playType === "pass" ? spec.players.filter((p) => p.id !== last && spec.assignments[p.id]?.role === "route" && dotsOf(spec, p.id).length).map((p) => p.id) : []);
  const catchers = new Set(late);
  for (const s of after) late.add(s.toId);
  return { early, last, late, catchers };
}

// Takes out steps nobody can reach any more, after a man lost his route or an
// earlier step went. Returns the ones it dropped.
export function tidySteps(spec) {
  const graph = spec.ballGraph;
  if (!hasSteps(spec)) {
    const pass = passOf(spec);
    if (pass?.rpo) delete pass.rpo;
    return [];
  }
  const dropped = new Set();
  const check = (steps, holders) => {
    // Once a man gives it up for certain it has to come back before he can again.
    const has = new Set(holders);
    for (const s of steps) {
      if (!has.has(s.actorId) || s.toId === s.actorId) {
        dropped.add(s);
        continue;
      }
      if (!s.read) has.delete(s.actorId);
      has.add(s.toId);
    }
  };
  const { before, after } = stepsOf(spec);
  check(before, [graph.snapTo]);
  graph.nodes = graph.nodes.filter((n) => !dropped.has(n));

  const pass = passOf(spec);
  if (pass?.rpo) {
    const reads = stepsOf(spec).before.some((s) => s.read && s.actorId === graph.snapTo);
    if (!reads || !rpoOf(spec) || !dotsOf(spec, pass.rpo.toId).length || spec.assignments[pass.rpo.toId].role !== "route") delete pass.rpo;
  }
  if (pass) pass.actorId = rpoOf(spec) ? graph.snapTo : holdersOf(spec).last;
  check(after, holdersOf(spec).catchers);
  graph.nodes = graph.nodes.filter((n) => !dropped.has(n));
  return [...dropped];
}

// ---- changing them ---------------------------------------------------------------

const round1 = (v) => Math.round(v * 10) / 10;
const sideOf = (v) => (v < 0 ? -1 : 1);

function nextId(spec) {
  const ids = new Set(nodesOf(spec).map((n) => n.id));
  let n = 1;
  while (ids.has(`b${n}`)) n += 1;
  return `b${n}`;
}

// Which way he is going at a place on his path.
function headingAt(line, at) {
  const i = Math.min(Math.max(1, Math.ceil(at)), line.length - 1);
  const go = i > 0 ? line[i].dx - line[i - 1].dx : 0;
  return Math.abs(go) > 0.6 ? sideOf(go) : 0;
}

// How deep the quarterback is when he hands it to this man and reads somebody:
// from under center he drops to meet a back who stands well behind him, and also when
// he needs the time for what comes after.
function meshDepth(spec, id, waits) {
  const { dy } = startOf(spec, manOf(spec, spec.ballGraph.snapTo));
  return dy > -3 && (waits || startOf(spec, manOf(spec, id)).dy <= -6) ? -4 : dy;
}

// A back's way through the line: past the quarterback, then up on this side.
function divePts(side, dy) {
  return [{ dx: 0.4 * side, dy: Math.min(round1(dy + 1.8), -1.2) }, { dx: 1.9 * side, dy: 0.6 }, { dx: 3.2 * side, dy: 8.5 }];
}

// Behind the line and close to the man who takes the snap.
export function isBack(spec, id) {
  const p = startOf(spec, manOf(spec, id));
  return p.dy <= -3 && Math.abs(p.dx - startOf(spec, manOf(spec, spec.ballGraph.snapTo)).dx) <= 5;
}

// A path that takes a man to the ball, then upfield with it.
function pathTo(spec, step) {
  const spot = spotOf(spec, step);
  const from = startOf(spec, manOf(spec, step.toId));
  const x = (v) => round1(clamp(v, -25, 25));
  const y = round1;
  const side = Math.abs(from.dx - spot.dx) > 1 ? sideOf(from.dx - spot.dx) : sideOf(spot.dx || 1);
  const dir = headingAt(lineOf(spec, step.actorId), step.at) || side;
  if (stepsOf(spec).after.includes(step)) {
    // After a catch he trails the man who has it.
    return [{ dx: x(spot.dx + side * 3.5), dy: y(Math.max(1, spot.dy - 3)) }, { dx: x(spot.dx + side * 4), dy: y(spot.dy + 9) }];
  }
  if (step.mode === "handoff" && step.actorId === spec.ballGraph.snapTo && step.at < 0.5 && isBack(spec, step.toId)) return divePts(from.dx > spot.dx ? -1 : 1, spot.dy);
  if (step.mode === "handoff") return [{ dx: x(spot.dx), dy: y(spot.dy) }, { dx: x(spot.dx - side * 4), dy: y(Math.max(spot.dy, 0) + 9) }];
  if (side === dir && Math.abs(from.dx - spot.dx) > 2 && step.actorId !== spec.ballGraph.snapTo) {
    // The two run at each other: a reverse, back the way the ball came from.
    return [{ dx: x(spot.dx + dir * 2), dy: y(spot.dy - 2) }, { dx: x(spot.dx - dir * 9), dy: y(Math.min(-2, spot.dy - 1)) }, { dx: x(spot.dx - dir * 13), dy: 1 }, { dx: x(spot.dx - dir * 13), dy: 10 }];
  }
  const meet = { dx: x(spot.dx + dir * 4), dy: y(Math.min(spot.dy - 1.5, -2)) };
  return [meet, { dx: x(meet.dx + dir * 3), dy: 1 }, { dx: x(meet.dx + dir * 3), dy: y(Math.max(spot.dy, 0) + 10) }];
}

function runHim(spec, step, pts) {
  const a = spec.assignments[step.toId];
  const late = stepsOf(spec).after.includes(step);
  if (late || (a?.role === "route" && spec.playType === "pass")) spec.assignments[step.toId] = { role: "route", route: { releaseDelay: 0, ...a?.route, auto: true, pts: pts.map((pt) => ({ ...pt, pace: 1, action: "run" })) } };
  else spec.assignments[step.toId] = { role: "runner", run: { auto: true, pts } };
}

// Hand it over when the two pass each other behind the line, pitch it otherwise.
function modeFor(spec, step) {
  const spot = spotOf(spec, step);
  if (spot.dy >= 0) return "pitch";
  if (step.actorId === spec.ballGraph.snapTo && step.at < 0.5 && isOurs(spec, step.toId) && isBack(spec, step.toId)) return "handoff";
  return meetingOf(spec, { ...step, mode: "handoff" }).d <= 2.3 ? "handoff" : "pitch";
}

// The plain handoff of an ordinary run, written out as a step so it can be changed.
export function writeHandoff(spec) {
  const { snapTo } = spec.ballGraph;
  const runner = spec.players.find((p) => spec.assignments[p.id]?.role === "runner");
  if (spec.playType !== "run" || hasSteps(spec) || !runner || runner.id === snapTo) return;
  spec.ballGraph.nodes.unshift({ id: nextId(spec), kind: "transfer", mode: "handoff", actorId: snapTo, toId: runner.id, at: 0 });
}

// The defender most teams read there: the end the back runs away from, or the
// one the quarterback runs at with a pitch man outside him.
export function usualRead(spec, step, nextId) {
  const qbX = startOf(spec, manOf(spec, step.actorId)).dx;
  if (nextId && step.mode === "handoff" && isOurs(spec, step.toId) && isBack(spec, step.toId)) {
    // Where the other man is: he and the quarterback go around that end together.
    return startOf(spec, manOf(spec, nextId)).dx > qbX ? "endR" : "endL";
  }
  if (step.mode === "handoff") {
    const line = lineOf(spec, step.toId);
    const goes = line[line.length - 1].dx - spotOf(spec, step).dx;
    return goes >= 0 ? "endL" : "endR";
  }
  return meetingOf(spec, step).dx >= qbX ? "endR" : "endL";
}

// ---- options ---------------------------------------------------------------------

// Where the quarterback goes when he keeps it: around the end he reads.
const keepPts = (from, side) => [{ dx: round1(from.dx + side * 4), dy: Math.min(-2, round1(from.dy + 1.5)) }, { dx: round1(from.dx + side * 6), dy: 1 }, { dx: round1(from.dx + side * 7), dy: 9 }];

// A speed option: he runs at the man he reads with the runner outside and behind
// him, and lets it go before he turns upfield.
const OPTION_RUN = [[3, -4], [5, -2], [6, 3], [7, 12]];
const OPTION_WIDE = [[6, -5], [10, -4], [11, 2], [11, 12]];
const OPTION_LOOP = [[10, -5], [12, 1], [12, 10]]; // for a man who comes in from the outside
const OPTION_AT = 2;
// When the pitch man has to come across from the other side, the quarterback starts
// that way himself and turns back, so that they get to the pitch together. He lets it
// go early, just past where he lined up, or the defense has all day to get there.
export const ACROSS_SOME = 1; // yards to the other side of him
const ACROSS_AFTER = 5; // the same once he has faked a handoff, which takes time too
export const ACROSS_FAR = 12; // and from here nobody makes it
const OPTION_BACK = [[1.5, -4], [5, 1], [7, 10]];
const BACK_DEPTH = -4;
const startsAway = (across) => Math.min(-2, -1.2 - 0.15 * across); // yards: the farther the man has to come, the more time it has to take
const CATCHES = 6.5; // yards past the pitch at which that man gets it
// With a man already outside him to pitch to first, he can't start away: that one would
// stand out there alone while the defense goes the other way. He runs at the end as ever,
// and goes on along the line until the man from the other side has come around.
const OPTION_FLAT = [[3, -4], [5, -2], [6.5, -3], [8, 2], [9, 11]];
const FLAT_AT = 3;
const FLAT_CATCHES = 4;
// How the page used to draw his way for a man who comes across. Plays saved then still
// have it, and it is no more somebody's own work than the one above.
const OLD_BACK = [[-6, -3.5], [5, -4], [6, 3], [7, 12]];
const OLD_BACK_UNDER = [[-5, -3.5], ...OLD_BACK.slice(1)];
const OLD_BACK_AFTER = [[-4, -5], [4, -4.5], [6, 1], [7, 9]];
const OUTSIDE = 2; // yards the runner has to be outside him for the pitch
const optionPts = (dots, side) => dots.map(([dx, dy]) => ({ dx: dx * side, dy }));
const sideRead = (key) => ({ L: -1, R: 1 })[key?.slice(-1)] || 0;
const samePts = (a, b) => a.length === b.length && a.every((p, i) => Math.abs(p.dx - b[i].dx) < 0.05 && Math.abs(p.dy - b[i].dy) < 0.05);

// What the man who took the snap may do with it, up to the first time he gives
// it up for certain, or nothing when no defender decides it.
function optionOf(spec) {
  const mine = stepsOf(spec).before.filter((s) => s.actorId === spec.ballGraph.snapTo);
  const sure = mine.findIndex((s) => !s.read);
  const own = sure < 0 ? mine : mine.slice(0, sure + 1);
  return own.some((s) => s.read) ? own : [];
}

export const isOption = (spec, step) => step.mode === "pitch" && optionOf(spec).includes(step);
const comesNext = (spec, step) => optionOf(spec).indexOf(step) > 0;

// Which side of the ball a path ends up on, or 0 for up the middle.
function sideOfPath(spec, id) {
  const line = lineOf(spec, id);
  const goes = line[line.length - 1].dx - startOf(spec, manOf(spec, spec.ballGraph.snapTo)).dx;
  return Math.abs(goes) > 1 ? sideOf(goes) : 0;
}

// The side the quarterback takes it to: where his own path goes if somebody drew
// it, or around the men he reads. Only when neither says does it depend on where
// the others go, as he runs away from a back he may hand it to.
function optionSide(spec, own) {
  const [first] = own;
  const qb = spec.ballGraph.snapTo;
  const drawn = (id) => (isOurs(spec, id) ? 0 : sideOfPath(spec, id));
  const read = drawn(qb) || sideRead(own.find((s) => sideRead(s.read))?.read);
  if (read) return read;
  const pitched = own.find((s) => s.mode === "pitch");
  if (pitched) return drawn(pitched.toId) || sideOf(startOf(spec, manOf(spec, pitched.toId)).dx - startOf(spec, manOf(spec, qb)).dx);
  return isOurs(spec, first.toId) && isBack(spec, first.toId) ? 1 : -sideOfPath(spec, first.toId) || 1;
}

// Whether he runs to this side and has his man outside him for the pitch here.
function pitchesFrom(spec, step, at, side) {
  const spot = pointOn(lineOf(spec, step.actorId), at);
  const tried = { ...step, at };
  const meet = meetingOf(spec, tried);
  return at >= 0.5 && spot.dy <= -1 && (spot.dx - startOf(spec, manOf(spec, step.actorId)).dx) * side > 1 && (meet.dx - spot.dx) * side >= OUTSIDE && !gapIn(spec, tried);
}

function setPath(spec, id, pts) {
  const same = samePts(dotsOf(spec, id), pts) && spec.assignments[id].role === "runner";
  if (!same) spec.assignments[id] = { role: "runner", run: { auto: true, pts } };
  return !same;
}

// The last place on a path that is safely behind the line.
function lastBehind(line) {
  let at = line.length - 1;
  while (at > 0.5 && pointOn(line, at).dy > -1.2) at -= 0.25;
  return at;
}

// The man outside him for the pitch. A path he drew stays, and when only the
// mark is in the wrong place, only the mark moves.
function layPitch(spec, step, side, moved, { goesBack, goesFlat }) {
  const { actorId, toId } = step;
  const from = startOf(spec, manOf(spec, actorId));
  const own = optionOf(spec);
  const line = lineOf(spec, actorId);
  // The first pitch goes from a dot of its own, unless it follows a fake.
  const dot = own[0] === step || (goesBack && own.find((s) => s.mode === "pitch") === step);
  const usual = !dot ? lastBehind(line) : goesFlat ? OPTION_AT : Math.max(OPTION_AT, line.length - OPTION_BACK.length);
  const back = isBack(spec, toId);
  const comes = (goesBack || goesFlat) && !back && acrossTo(spec, step, side) > ACROSS_SOME;
  let redrawn = moved;
  if (isOurs(spec, toId)) {
    if (isOurs(spec, actorId)) redrawn = setPath(spec, toId, optionPts(back ? OPTION_WIDE : OPTION_LOOP, side).map((pt) => ({ ...pt, dx: round1(clamp(pt.dx + from.dx, -25, 25)) }))) || moved;
    // Around the path the quarterback has, from the last place he can pitch it.
    else redrawn = setPath(spec, toId, pathTo(spec, { ...step, at: lastBehind(line) })) || moved;
  }
  if (!redrawn && pitchesFrom(spec, step, step.at, side)) return;
  if (isOurs(spec, actorId) && isOurs(spec, toId)) {
    // One who starts on the far side is as near on his way across, so say where.
    step.at = comes && goesFlat ? FLAT_AT : usual;
    step.toAt = back ? 2 : 1;
    if (comes) {
      const [start, turn] = lineOf(spec, toId);
      step.toAt = clamp(Math.round(((spotOf(spec, step).dx + side * (goesFlat ? FLAT_CATCHES : CATCHES) - start.dx) / (turn.dx - start.dx)) * 100) / 100, 0.1, 1);
    }
    return;
  }
  for (let at = line.length - 1; at >= 0.5; at -= 0.25) {
    if (!pitchesFrom(spec, { ...step, toAt: undefined }, at, side)) continue;
    step.at = at;
    delete step.toAt;
    return;
  }
  if (step.at < 0.5) step.at = Math.min(usual, line.length - 1);
}

// How far to the other side of the quarterback the man of a pitch starts, in yards.
const acrossTo = (spec, step, side) => round1((startOf(spec, manOf(spec, step.actorId)).dx - startOf(spec, manOf(spec, step.toId)).dx) * side);

// What the quarterback does for a pitch man who comes across from the other side:
// `goesBack` is how far that man has to come when he starts away and turns back for
// him, and `goesFlat` is set when he can't, for the man outside who gets it first.
const STRAIGHT = { goesBack: 0, goesFlat: false };
function wayFor(spec, own, side) {
  const pitches = own.filter((s) => s.mode === "pitch");
  const some = own[0].mode === "handoff" ? ACROSS_AFTER : ACROSS_SOME;
  const wide = (s) => !isBack(spec, s.toId);
  const comes = pitches.filter((s) => wide(s) && isOurs(spec, s.toId) && acrossTo(spec, s, side) > some && acrossTo(spec, s, side) <= ACROSS_FAR);
  if (!comes.length) return STRAIGHT;
  if (own[0].mode === "pitch" && wide(own[0]) && acrossTo(spec, own[0], side) <= ACROSS_SOME) return { goesBack: 0, goesFlat: true };
  return { goesBack: Math.max(...comes.map((s) => acrossTo(spec, s, side))), goesFlat: false };
}

// The quarterback's own path in an option, past the men he may give it to.
function keeperPts(own, from, side, { goesBack, goesFlat }) {
  if (own[0].mode === "handoff" && !goesBack) return keepPts(from, side);
  const dots = goesBack ? [[startsAway(goesBack), BACK_DEPTH], ...OPTION_BACK] : goesFlat ? OPTION_FLAT : OPTION_RUN;
  return pathFrom(from, dots, side);
}
const pathFrom = (from, dots, side) => optionPts(dots, side).map((pt) => ({ ...pt, dx: round1(pt.dx + from.dx) }));

// The same as the page drew it before, when only the first of them who starts wide counted.
function oldKeeperPts(spec, own, from, side) {
  const dives = own[0].mode === "handoff";
  const wide = own.find((s) => s.mode === "pitch" && isOurs(spec, s.toId) && !isBack(spec, s.toId));
  const across = wide ? acrossTo(spec, wide, side) : 0;
  if (across <= (dives ? ACROSS_AFTER : ACROSS_SOME) || across > ACROSS_FAR) return null;
  return pathFrom(from, dives ? OLD_BACK_AFTER : from.dy > -3 ? OLD_BACK_UNDER : OLD_BACK, side);
}

// Draws the paths an option needs out of who gets it and who is read, whatever
// order they were picked in. Paths somebody drew are kept, and what does not
// work with them is for drawnWrong to say.
function layOption(spec, { straight = false, old = false } = {}) {
  const own = optionOf(spec);
  if (!own.length) return;
  const qb = spec.ballGraph.snapTo;
  const from = startOf(spec, manOf(spec, qb));
  const side = optionSide(spec, own);
  const [first] = own;
  const dives = first.mode === "handoff" && isOurs(spec, first.toId) && isBack(spec, first.toId);
  const way = straight || old ? STRAIGHT : wayFor(spec, own, side);
  const turned = old ? oldKeeperPts(spec, own, from, side) : null;
  const depth = dives && isOurs(spec, qb) ? meshDepth(spec, first.toId, way.goesBack || turned) : from.dy;
  const drops = depth < from.dy;
  if (dives) setPath(spec, first.toId, divePts(-side, depth));
  let moved = false;
  if (isOurs(spec, qb)) moved = setPath(spec, qb, [...(drops ? [{ dx: from.dx, dy: depth }] : []), ...(turned || keeperPts(own, { dx: from.dx, dy: depth }, side, way))]);
  if (moved && first.mode === "handoff") first.at = drops ? 1 : 0;
  for (const step of own) {
    if (step.mode === "pitch") layPitch(spec, step, side, moved, way);
    else if (step !== first && (moved || step.at <= first.at)) {
      // He has carried out the first fake by then, and is on his way.
      step.at = Math.min(first.at + 1, lastBehind(lineOf(spec, qb)));
      if (isOurs(spec, step.toId)) drawTo(spec, step);
    }
  }
}

function drawTo(spec, step) {
  delete step.toAt;
  runHim(spec, step, pathTo(spec, step));
}

// An option the page drew by itself is drawn again when the men in it line up
// somewhere else. Ask for this before they move, and call it after.
export function redrawerOf(spec) {
  if (!isLaid(spec, optionOf(spec))) return () => {};
  const way = wayOf(spec);
  const marks = movedMarks(spec);
  return () => {
    layOption(spec);
    if (wayOf(spec) !== way) return;
    for (const { step, ...mark } of marks) {
      const { toAt, ...rest } = step;
      if (!pitchesFrom(spec, { ...rest, ...mark }, mark.at, optionSide(spec, optionOf(spec)))) continue;
      delete step.toAt;
      Object.assign(step, mark);
    }
  };
}

// The pitch marks somebody moved from where the page puts them. They only mean something
// on the path the quarterback gets now, so one on an older drawing doesn't count.
function movedMarks(spec) {
  const fresh = JSON.parse(JSON.stringify(spec));
  for (const s of optionOf(fresh)) if (s.mode === "pitch") s.at = 0;
  layOption(fresh);
  const qb = spec.ballGraph.snapTo;
  if (!samePts(dotsOf(fresh, qb), dotsOf(spec, qb))) return [];
  const usual = optionOf(fresh);
  return optionOf(spec).flatMap((step, i) => {
    const { mode, at, toAt } = step;
    if (mode !== "pitch" || (at === usual[i].at && toAt === usual[i].toAt)) return [];
    return [{ step, at, ...(toAt === undefined ? {} : { toAt }) }];
  });
}

// What kind of path the quarterback has and where it starts. While that stays the same, a
// place along it stays the same too, also when he goes a little farther out for his man.
function wayOf(spec) {
  const own = optionOf(spec);
  if (!own.length) return "";
  const side = optionSide(spec, own);
  const { goesBack, goesFlat } = wayFor(spec, own, side);
  const line = lineOf(spec, spec.ballGraph.snapTo);
  return JSON.stringify([line[0], line.length, side, goesBack > 0, goesFlat]);
}

// Whether the paths and marks of an option are just as the page draws them, or drew them
// before.
function isLaid(spec, own) {
  if (!own.length || !own.every((s) => isOurs(spec, s.actorId) && isOurs(spec, s.toId))) return false;
  const drawn = (play) => JSON.stringify(optionOf(play).map((s) => [s, ...[s.actorId, s.toId].map((id) => dotsOf(play, id).map(({ dx, dy }) => [dx, dy]))]));
  return [false, true].some((old) => {
    const play = JSON.parse(JSON.stringify(spec));
    layOption(play, { old });
    return drawn(play) === drawn(spec);
  });
}

// Before he gets a path drawn by hand: the marks on one that starts the other way are
// no use on it, so they go where they are on a straight one.
export function clearWayFor(spec, id) {
  const own = optionOf(spec);
  if (own.length && own[0].actorId === id && isLaid(spec, own)) layOption(spec, { straight: true });
}

// Has the page draw the paths of a step, over any that were drawn by hand. A man who
// is only too far away is the only one drawn again. When the paths of an option don't
// work together, it draws over as few of them as it can.
export function sendTo(spec, step) {
  const redraw = drawnWrong(spec, step)?.kind === "option";
  if (!isOption(spec, step) && !redraw) return drawTo(spec, step);
  const { actorId, toId } = step;
  const works = () => (redraw ? !drawnWrong(spec, step) : !gapIn(spec, step) && pitchesFrom(spec, step, step.at, optionSide(spec, optionOf(spec))));
  const before = JSON.stringify([spec.assignments, stepsOf(spec).before.map(({ at, toAt }) => ({ at, toAt }))]);
  for (const ids of redraw ? [[toId], [actorId], [actorId, toId], optionOf(spec).flatMap((s) => [s.actorId, s.toId])] : [[toId]]) {
    const [assignments, spots] = JSON.parse(before);
    spec.assignments = assignments;
    stepsOf(spec).before.forEach((s, i) => {
      delete s.toAt;
      Object.assign(s, spots[i]);
    });
    for (const id of ids) if (pathHolder(spec, id)) pathHolder(spec, id).auto = true;
    step.at = 0;
    delete step.toAt;
    layOption(spec);
    if (works()) return;
  }
}

export function setRead(spec, step, key) {
  if (key) step.read = key;
  else delete step.read;
  layOption(spec);
}

export function setMode(spec, step, mode) {
  step.mode = mode;
  if (optionOf(spec).includes(step)) {
    if (mode === "handoff" && isOurs(spec, step.actorId)) step.at = 0;
    delete step.toAt;
  } else if (isOurs(spec, step.toId)) {
    if (step.actorId === spec.ballGraph.snapTo && isOurs(spec, step.actorId) && dotsOf(spec, step.actorId).length) {
      step.at = 0;
      spec.assignments[step.actorId] = { role: "passer" };
    }
    sendTo(spec, step);
  }
  layOption(spec);
}

// Adds a step at a spot on a man's path. A second one from the man who took the
// snap makes the first a read; from anyone else it takes the first one's place. A
// man who would not be there for it before the throw gets a path that takes him. To
// a man he already gives it to, the spot moves and nothing is added.
export function addStep(spec, { actorId, toId, at, toAt }) {
  const { last } = holdersOf(spec);
  const graph = spec.ballGraph;
  writeHandoff(spec);
  const { early, late } = holdersOf(spec);
  const isLate = late.has(actorId) && !(early.has(actorId) && spotOf(spec, { actorId, at }).dy <= 0.5);
  if (actorId === toId || (!isLate && !early.has(actorId))) return null;
  const list = stepsOf(spec)[isLate ? "after" : "before"];
  const had = list.map((s) => s.toId).lastIndexOf(actorId);
  const same = list.find((s, i) => i > had && s.actorId === actorId && s.toId === toId);
  if (same) {
    // Pressing the man and not his path names no new spot.
    const moved = toAt > 0 || at !== (isLate ? lineOf(spec, actorId).length - 1 : 0);
    if (moved) {
      same.at = at;
      if (toAt > 0) same.toAt = toAt;
      else delete same.toAt;
      if (!same.read) bringHim(spec, same);
    }
    return { step: same, read: false, same: !moved };
  }

  // It goes in after the last time he had the ball.
  const step = { id: nextId(spec), kind: "transfer", mode: "pitch", actorId, toId, at };
  const prev = [...list].reverse().find((s) => s.actorId === actorId || s.toId === actorId);
  const gives = prev?.actorId === actorId && !prev.read;
  const read = gives && actorId === graph.snapTo && !isLate;
  const swap = gives && !read;
  if (list.length >= MAX_STEPS && !swap) return null;
  if (read) prev.read = usualRead(spec, prev, toId);
  const start = isLate ? graph.nodes.findIndex((n) => n.kind === "pass") + 1 : 0;
  graph.nodes.splice(prev ? graph.nodes.indexOf(prev) + (swap ? 0 : 1) : isLate ? start + list.length : start, swap ? 1 : 0, step);

  if (toAt > 0) step.toAt = toAt;
  bringHim(spec, step);
  settle(spec, last);
  return { step, read };
}

function bringHim(spec, step) {
  if (comesNext(spec, step)) {
    // He has started to run by then, so it goes to somebody outside him.
    step.mode = "pitch";
    return layOption(spec);
  }
  step.mode = modeFor(spec, step);
  if (step.toAt != null || manOf(spec, step.toId).pos === "QB") return;
  const isLate = stepsOf(spec).after.includes(step);
  // After a catch there is no time to wait for a man who is not close by. A back's
  // way out for a pass is no way to run with it.
  const near = isLate ? meetingOf(spec, step).d < TRAIL_FAR && !gapIn(spec, step) : !gapIn(spec, step) && !(isOurs(spec, step.toId) && spec.assignments[step.toId].role === "route");
  if (!dotsOf(spec, step.toId).length || (!near && isOurs(spec, step.toId))) {
    sendTo(spec, step);
    step.mode = modeFor(spec, step);
  }
  layOption(spec);
}

// After the ball goes another way before the throw: back in the quarterback's hands
// with receivers out, he throws it; anyone else runs. A man it no longer goes to
// has no run path.
function settle(spec, lastBefore, holders = []) {
  tidySteps(spec);
  if (!hasSteps(spec) && passOf(spec)) passOf(spec).actorId = spec.ballGraph.snapTo;
  const { last } = holdersOf(spec);
  if (last !== lastBefore) {
    const out = spec.players.some((p) => p.id !== last && spec.assignments[p.id]?.role === "route" && dotsOf(spec, p.id).length);
    spec.playType = manOf(spec, last).pos === "QB" && out && passOf(spec) ? "pass" : "run";
    tidySteps(spec);
  }
  const { early } = holdersOf(spec);
  for (const id of holders) if (!early.has(id) && spec.assignments[id]?.role === "runner") spec.assignments[id] = { role: "block", block: spec.playType === "run" ? { kind: "runDrive", dir: 1 } : { kind: "passPro", dir: 0 } };
}

export function removeStep(spec, id) {
  const { early, last } = holdersOf(spec);
  spec.ballGraph.nodes = nodesOf(spec).filter((n) => n.id !== id);
  settle(spec, last, [...early]);
  layOption(spec);
}

export function changeTo(spec, step, toId) {
  const { early, last } = holdersOf(spec);
  step.toId = toId;
  delete step.toAt;
  bringHim(spec, step);
  settle(spec, last, [...early]);
}

// A dot came off a man's path: the spots past it move up with the dots.
export function dropDot(spec, id, idx) {
  for (const s of nodesOf(spec)) {
    if (!isStep(s)) continue;
    if (s.actorId === id && s.at > idx) s.at = Math.max(idx, s.at - 1);
    if (s.toId === id && s.toAt > idx) s.toAt = Math.max(idx, s.toAt - 1);
  }
}

// ---- saying it --------------------------------------------------------------------

const VERBS = { handoff: "hand to", pitch: "pitch to" };

// The whole way of the ball in one line, as in "Snap to QB, hand to RB, pitch to
// QB, throw to X, lateral to H".
export function describeBall(spec) {
  const name = (id) => manOf(spec, id)?.label || "?";
  const { before, after } = stepsOf(spec);
  const parts = [`Snap to ${name(spec.ballGraph.snapTo)}`];
  before.forEach((s, i) => parts.push(`${i > 0 && before[i - 1].read && before[i - 1].actorId === s.actorId ? "or " : ""}${VERBS[s.mode]} ${name(s.toId)}`));
  const lastRead = before.length > 0 && before[before.length - 1].read ? before[before.length - 1] : null;
  const rpo = rpoOf(spec);
  if (rpo) parts.push(`or throw to ${name(rpo.toId)}${rpo.orRun ? ", or keep" : ""}`);
  else if (spec.playType === "pass") parts.push(after.length ? `throw to ${name(after[0].actorId)}` : "throw");
  else if (lastRead) parts.push("or keep");
  else if (!before.length) {
    const runner = spec.players.find((p) => spec.assignments[p.id]?.role === "runner");
    if (runner) parts.push(runner.id === spec.ballGraph.snapTo ? "run" : `hand to ${runner.label}`);
  }
  for (const s of after) parts.push(`lateral to ${name(s.toId)}`);
  return parts.join(", ");
}

// Whether an earlier choice was already to give it to him, with the ball not back since.
function givenAlready(spec, step, own) {
  const { before } = stepsOf(spec);
  const first = own.indexOf(step) > 0 ? own.find((s) => s.toId === step.toId) : step;
  return first !== step && !before.slice(before.indexOf(first), before.indexOf(step)).some((s) => s.toId === step.actorId);
}

// What is wrong with how a step is drawn, which other paths may put right.
export function drawnWrong(spec, step) {
  const own = optionOf(spec);
  if (givenAlready(spec, step, own)) return { kind: "twice", illegal: false, text: `${manOf(spec, step.toId).label} already gets it above. Pick somebody else here.` };
  const { before } = stepsOf(spec);
  const prev = before.slice(0, Math.max(0, before.indexOf(step))).reverse().find((s) => s.actorId === step.actorId || s.toId === step.actorId);
  if (prev?.actorId === step.actorId && !prev.read) return { kind: "never", illegal: false, text: `${manOf(spec, step.actorId).label} always gives it to ${manOf(spec, prev.toId).label} first, so this never happens. Pick who he reads there.` };
  const gap = gapIn(spec, step);
  if (gap || !own.includes(step)) return gap;
  const to = manOf(spec, step.toId).label;
  const by = manOf(spec, step.actorId).label;
  const side = optionSide(spec, own);
  const read = sideRead(step.read);
  const words = { [-1]: "left", 1: "right" };
  if (read && read !== side && sideOfPath(spec, step.actorId) === side && (!rpoOf(spec) || rpoOf(spec).orRun)) {
    const text = `${by} goes ${words[side]}, away from the ${READS[step.read].toLowerCase()} he reads.`;
    return own.some((s) => sideRead(s.read) === side) ? { kind: "read", illegal: false, text, read: mirrorRead(step.read) } : { kind: "option", illegal: false, text };
  }
  if (!isOption(spec, step)) return null;
  if (sideOfPath(spec, step.toId) && sideOfPath(spec, step.toId) !== side) return { kind: "option", illegal: false, text: `${by} goes ${words[side]} and ${to}'s path goes ${words[-side]}, so he can't pitch it to him.` };
  if (!pitchesFrom(spec, step, step.at, side)) return { kind: "option", illegal: false, text: `${to} isn't outside ${by} here, so ${by} will mostly keep it.` };
  return null;
}

function gapIn(spec, step) {
  const meet = meetingOf(spec, step);
  if (!meet) return null;
  const to = manOf(spec, step.toId).label;
  const spot = spotOf(spec, step);
  const { after } = stepsOf(spec);
  if (meet.forward) {
    const second = after.includes(step) || spot.dy > 0.5 || (spec.playType === "pass" && !after.includes(step));
    return { kind: "forward", illegal: second, text: second ? `${to} is ahead of the ball, so this is an illegal forward pass.` : `${to} is ahead of the ball, so this counts as the one forward pass.` };
  }
  const reach = step.mode === "handoff" ? 2.5 : PITCH_FAR;
  if (meet.d > reach) return { kind: "far", illegal: false, text: `${to} only gets within ${Math.round(meet.d)} yards of this spot.` };
  return null;
}
