// Plays the ball's way through a snap: handoffs, pitches and laterals in the
// order they were drawn (ball-steps.js), the reads that decide them
// (option-reads.js), and what the defense believes meanwhile. The man with the
// ball gives it up at the spot if the other man is there for it, and keeps it if
// he isn't. Everything a play without steps does stays in runner.js, which hands
// the plays that have them over to beginWay and stepWay.
import { FIELD_WIDTH, END_LINE_OPP, GOAL_OPP } from "../../../qb/js/sim/field.js";
import { clamp } from "../../../qb/js/sim/geom.js";
import { hypot } from "../../../qb/js/sim/math.js";
import { createRng } from "../../../qb/js/sim/rng.js";
import { steer, brake, integrate, recordTrail, speedOf } from "../../../qb/js/sim/players.js";
import { COVERAGES } from "../../../qb/js/sim/defense.js";
import { contactStep } from "../../../qb/js/sim/coverage.js";
import { launch } from "../../../qb/js/sim/ball.js";
import { pressureRead } from "../../../qb/js/sim/rush.js";
import { ARCHETYPES } from "./schema.js";
import { checkLivePassLegality } from "./nfl-rules.js";
import { compileCustomRoute } from "./custom-routes.js";
import { evaluateWindow, DEFAULT_PASSER_PROFILE } from "./passer-ai.js";
import { startCarry, tryTackles, pursue, isHeld } from "./ball-carrier.js";
import { planRunBlocks, stepRunBlocker, stepRunDefender, stepPairs, makeRoom, escort } from "./run-blocking.js";
import { setUpDefense, stepPassDefender, stepReceiver, stepPassBlocker } from "./pass-play.js";
import { stepsOf, rpoOf, holdersOf, isBack, isOurs, meetingOf, ACROSS_FAR, ACROSS_SOME, PITCH_FAR } from "./ball-steps.js";
import { planReads, stepOptionMan, takesTheGive, isTurning } from "./option-reads.js";
import { leadFor, coveredAt, startPitch, stepPitch, startLoose, stepLoose } from "./loose-ball.js";

const HAND_REACH = 1.3; // yards apart at which one man can hand it to another
const SNAP_TIME = 0.24; // seconds before the man who takes the snap can do anything with it
const RIDE = 0.2; // seconds he rides the back with the ball while he reads
const LATE = 0.8; // seconds past the time the other man was due before he gives up on him
const HOLD_LINE = [1.05, 1.4]; // seconds the line waits when there may be a pass, before one of them has gone too far for a slow throw
const THROW_BY = 1.12; // seconds by which that pass has to be gone
const LAST_LOOK = 0.08; // and how long before that he settles for a man who is only a little open
const CLEAN = 0.85; // how often a blitzer from off the ball beats a line that is selling a run
const BRUSH = 0.15; // seconds the lineman he runs past slows him
const GATHER = 0.8; // seconds after it comes back before the passer can throw: he has to look up and set his feet
const SNATCHED = 0.85; // yards an RPO throw strays: it goes straight off the fake, with no time to set his feet
const FOOLED = 0.7; // how often a defender goes with a fake
const ALLEY_DEEP = 3; // yards past the line at which a man waits for a second one coming around
const FORCE = 3; // and yards outside of him that the widest one stays
const STAYS_HOME = 0.7; // how often the end a reverse comes back at has not chased the first man
const SEES_IT_COME = [0.85, 0.5]; // and how often the two men nearest to it off the ball see the second one coming
const TOP_DEEP = 9; // how deep the last man stays until it is past the line
const READ_FROM = 3.4; // yards from the read man at which a runner has to decide
const TRAIL = 0.4; // yards behind the quarterback that the man he may pitch to stays
const AHEAD = 0.3; // seconds a pitch to him takes, about
const REACH_BACK = 0.7; // yards behind where he will be that he can still take it
const TRAIL_WIDE = [4, 7]; // and yards outside of him
const WELL_OUT = 5; // yards outside him from which a man is there in time on the page's own paths
const ACROSS = 4; // yards to the other side of him from which he has to come across
const INSIDE = -0.5; // yards outside of him at which he is still on his way across
const WAITS = 0.6; // how much the quarterback slows down for him then
const TURNS = [0.8, 3.5]; // yards he starts away from the pitch and still turns back for it; from farther out he pitches it from there

const dist2 = (a, b) => hypot(a.x - b.x, a.y - b.y);

// ---- the snap ------------------------------------------------------------------

function trackOf(state, p) {
  const a = p.assignSpec;
  const dots = (a?.role === "route" ? a.route?.pts : a?.role === "runner" ? a.run?.pts : null) || [];
  const pts = dots.map((pt) => ({ x: clamp(state.ballX + pt.dx, 1.6, FIELD_WIDTH - 1.6), y: clamp(state.los + pt.dy, 1, END_LINE_OPP - 1) }));
  return { pts: [{ x: p.x, y: p.y }, ...pts], i: 1 };
}

const spotOn = (track, at) => {
  const last = track.pts.length - 1;
  const a = clamp(at, 0, last);
  const i = Math.min(Math.floor(a), Math.max(0, last - 1));
  const from = track.pts[i];
  const to = track.pts[i + 1] || from;
  return { x: from.x + (to.x - from.x) * (a - i), y: from.y + (to.y - from.y) * (a - i) };
};

// Yards he still has to run to a place on his path; 0 once he is past it.
function leftTo(p, i, track, at) {
  const idx = Math.ceil(at);
  const spot = spotOn(track, at);
  if (idx === 0 || i > idx) return idx === 0 && i <= 1 ? dist2(p, spot) : 0;
  if (i === idx) return dist2(p, spot);
  let d = dist2(p, track.pts[i]);
  for (let k = i; k < idx - 1; k++) d += dist2(track.pts[k], track.pts[k + 1]);
  return d + dist2(track.pts[idx - 1], spot);
}

// Where on his path a quarterback who starts away from the pitch turns back for it, or 0.
function turnOf({ actor: { track }, at }, side) {
  const away = (i) => (track.pts[0].x - track.pts[i].x) * side;
  let turn = 0;
  for (let i = 1; i < at && i < track.pts.length; i++) if (away(i) > away(turn)) turn = i;
  return away(turn) > TURNS[0] && away(turn) < TURNS[1] ? turn : 0;
}

export function beginWay(state) {
  const { spec } = state;
  const { before, after } = stepsOf(spec);
  const { early } = holdersOf(spec);
  const rpo = rpoOf(spec);
  const dice = createRng(state.dice.int(1, 2147483646));
  const w = {
    dice,
    steps: before.length ? before : after,
    after,
    cursor: 0,
    holder: null,
    since: 0,
    late: false,
    pass: !state.isRunPlay,
    rpo: null,
    decoys: [],
    flight: null,
    loose: null,
    forward: 0,
    log: [],
    by: 0,
  };
  state.way = w;
  state.receivers = [];
  state.blockers = [];
  state.idle = [];
  for (const p of state.offense) {
    p.home = { x: p.x, y: p.y };
    p.track = trackOf(state, p);
    const routed = p.assignSpec?.role === "route" && p.track.pts.length > 1;
    if (early.has(p.id)) {
      if (p !== state.qb) stayIn(p);
    } else if (routed && (w.pass || rpo?.toId === p.id)) runRoute(state, p);
    else {
      stayIn(p);
      state.blockers.push(p);
    }
  }
  const make = (s) => {
    const meet = meetingOf(spec, s);
    const actor = state.byId[s.actorId];
    const to = state.byId[s.toId];
    const at = (pt) => ({ x: clamp(state.ballX + pt.dx, 1, FIELD_WIDTH - 1), y: state.los + pt.dy });
    return { ...s, at: Math.min(s.at, actor.track.pts.length - 1), actor, to, spot: spotOn(actor.track, s.at), meet: at(meet), meetAt: meet.at, forward: meet.forward, resolved: false, from: null };
  };
  w.steps = w.steps.map(make);
  w.after = before.length ? w.after.map(make) : w.steps;
  // The pitch man goes by where the quarterback is. The page's own paths already get a
  // back there, and a man who starts well outside when nobody else gets it first.
  for (const s of w.steps) {
    const side = s.meet.x >= s.spot.x ? 1 : -1;
    const across = (state.qb.x - s.to.x) * side;
    s.ours = isOurs(spec, s.actorId) && isOurs(spec, s.toId);
    s.trails = s.mode === "pitch" && !s.forward && s.actor === state.qb && !!w.steps[0].read && (s.spot.x - state.qb.x) * side > 0 && !(s.ours && (isBack(spec, s.toId) || (w.steps.length === 1 && across < -WELL_OUT)));
    s.crosses = s.trails && across > ACROSS;
    s.seen = s.trails && s.ours && across > ACROSS_SOME; // they can all see him come from the other side
    s.turns = s.trails && s.ours ? turnOf(s, side) : 0;
    s.side = side;
    // He pitched to somebody else first, and goes on along the line for this one.
    const prev = w.steps[w.steps.indexOf(s) - 1];
    s.waits = s.seen && prev?.mode === "pitch" && prev.at >= 2 && s.at > prev.at + 0.5 && s.spot.y < state.los - 1;
    s.alone = s.crosses && s.ours && across > ACROSS_FAR + 0.05; // he doesn't wait for a man who can't make it
  }
  for (const d of state.defense) d.lined = { x: d.x, y: d.y };

  // A pass that starts with a fake: the front plays run until the ball comes back.
  if (w.pass && before.length) {
    const back = SNAP_TIME + w.steps.reduce((sum, s) => sum + 0.25 + leftTo(s.actor, 1, s.actor.track, s.at) / (s.actor.attrs.speed * 0.8), 0.15);
    state.drop = { ...state.drop, boot: false, fake: back, setTime: back + 0.4 };
    setUpDefense(state);
    sellRun(state, back);
  } else if (w.pass || rpo) setUpDefense(state);
  if (rpo) w.rpo = { to: state.byId[rpo.toId], orRun: !!rpo.orRun, from: null, look: 0, wind: null, bias: dice.gauss(0, 0.5), hold: dice.range(...HOLD_LINE) };
  if (!w.pass) {
    state.runner = blockedFor(w.steps);
    const { pts } = state.runner.track;
    state.runner.runPath = pts.length > 1 ? pts.slice(1) : [{ x: state.runner.x, y: state.los + 8 }];
    planReads(state, w.steps);
    planRunBlocks(state);
    if (rpo) mindThrow(state);
  }
  const first = w.steps[0];
  // A play drawn to lateral after the catch is thrown to the man who laterals it
  // unless he is well covered.
  if (after.length) state.passerAi.bias[after[0].actorId] = dice.gauss(2.2, 0.7);
  if (before.length) {
    const eyes = first.mode === "pitch" && first.read ? first.actor : first.to;
    for (const d of state.defense) d.sees = eyes.id;
    w.holder = state.qb;
    startCarry(state, state.qb, "run");
    activate(state);
  }
}

// The line blocks for the man the play is meant for: the first who may get it on
// a read, the last to get it otherwise.
function blockedFor(steps) {
  for (const s of steps) if (s.read) return s.mode === "handoff" ? s.to : s.actor;
  return steps[steps.length - 1].to;
}

function stayIn(p) {
  p.status = "blocking";
  p.route = { key: "block", name: "block", block: true, pts: [] };
  p.routeKey = "block";
  p.block = { rusherId: null, help: true, only: null };
}

function runRoute(state, p) {
  p.route = compileCustomRoute(p, p.assignSpec.route, state.ballX, state.los);
  p.routeKey = p.route.key;
  p.status = "route";
  p.held = 1;
  p.releaseDelay = 0;
  p.contact = null;
  state.receivers.push(p);
}

// Rushers play run first and safeties can come up for it. How many do depends on
// how much they expect one. A blitz comes whatever it sees, and the back who would
// pick it up is off faking: most blitzers from off the ball get through clean.
function sellRun(state, back) {
  const { dice, runCred, los } = state;
  const isDeep = (d) => !d.rush && d.ai.assign.t === "zone" && state.zones[d.ai.assign.zone]?.kind === "deep";
  // With only two back there, each has half the field and is told to stay on top.
  const stay = state.defense.filter(isDeep).length <= 2 ? 0.1 : 1;
  const { pressure } = COVERAGES[state.coverageKey];
  for (const d of state.rushers) {
    if (d.pos !== "DL" && d.pos !== "EDGE" && dice.chance(CLEAN)) d.rush.winT = BRUSH;
    else if (!pressure) d.rush.winT += back * dice.range(0, 0.25);
  }
  for (const d of state.defense) {
    if (isDeep(d) && dice.chance(stay * clamp(0.03 + 0.22 * runCred + (d.pos === "S" ? 0.03 : -0.1), 0.03, 0.6))) d.ai.runFit = { until: back + dice.range(0.05, 0.45), y: los + 7, k: dice.range(0.3, 1) };
  }
}

// ---- who they think has it --------------------------------------------------------

const EYES = { DL: 0.12, EDGE: 0.14, LB: 0.2, CB: 0.3, S: 0.26 };

function see(state, id, { fake = false, wide = 0 } = {}) {
  const { dice, t } = state;
  const fooledChance = state.shortYardage ? 0.3 : FOOLED;
  for (const d of state.defense) {
    const far = clamp((dist2(d, state.byId[id]) - 5) / 60, 0, 0.2);
    const slow = fake && dice.chance(fooledChance)
      ? dice.range(state.shortYardage ? 0.15 : 0.2, state.shortYardage ? 0.35 : 0.65)
      : 0;
    const slowBy = d.alley?.step.to.id === id ? 0 : wide;
    const eyes = state.shortYardage ? (EYES[d.pos] ?? 0.25) * 0.65 : (EYES[d.pos] ?? 0.25);
    d.next = { id, at: Math.max(d.stuck || 0, t + eyes + far + slow + slowBy + dice.range(0, state.shortYardage ? 0.08 : 0.15)) };
  }
}

function believed(state, d) {
  if (d.next && state.t >= d.next.at) {
    d.sees = d.next.id;
    d.next = null;
  }
  const { holder } = state.way;
  let c = state.byId[d.sees] || holder || state.qb;
  // Up close he can see who hasn't got it, and who has.
  if (holder && c !== holder && !(state.t < d.stuck) && (dist2(d, c) < 1.4 || dist2(d, holder) < 2.2)) {
    d.sees = holder.id;
    d.next = null;
    c = holder;
  }
  return c;
}

// ---- giving it up -----------------------------------------------------------------

const stepNow = (w) => {
  for (let i = w.cursor; i < w.steps.length; i++) if (w.steps[i].actor === w.holder) return w.steps[i];
  return null;
};

// His next step is up: he counts from here how long he waits for the other man.
function activate(state) {
  const w = state.way;
  const step = stepNow(w);
  w.since = state.t;
  if (!step) return;
  w.cursor = w.steps.indexOf(step);
  step.from = state.t;
  if (step === w.steps[0]) {
    if (step.seen) coverPitch(state, step);
    return;
  }
  if (w.steps[0].read && step.actor === w.steps[0].actor) coverPitch(state, step);
  else if (!w.pass && !w.late) stayHome(state, step);
}

// Where the path of the man it goes to gets to the line.
function crossingOf(state, { to, meetAt }) {
  const { pts } = to.track;
  const i = pts.findIndex((p, k) => k >= meetAt && p.y > state.los);
  if (i < 1) return pts[pts.length - 1].x;
  const k = clamp((state.los - pts[i - 1].y) / Math.max(0.1, pts[i].y - pts[i - 1].y), 0, 1);
  return pts[i - 1].x + (pts[i].x - pts[i - 1].x) * k;
}

// Another man is on his way to get it from a runner who already has it, as on a
// reverse. The end he comes out around is taught to stay where he is until the ball
// has gone by, and whoever sees a man run against the play goes to meet him.
function stayHome(state, step) {
  const { dice } = state.way;
  const x = crossingOf(state, step);
  const side = Math.sign(x - step.spot.x) || 1;
  const free = state.defense.filter((d) => !d.alley && d.fit);
  const end = free.filter((d) => d.fit.level === "front" && (d.x - state.ballX) * side > 0).sort((a, b) => (b.x - a.x) * side)[0];
  if (end && dice.chance(STAYS_HOME)) end.stays = { step, x: end.x };
  const off = free.filter((d) => !d.pair && d.fit.level !== "front").sort((a, b) => Math.abs(a.x - x) + a.y * 0.3 - Math.abs(b.x - x) - b.y * 0.3);
  // Whoever covers him goes with him, however close to the line he lined up.
  const his = free.find((d) => d !== end && !d.pair && d.ai.assign.t === "man" && d.ai.assign.targetId === step.to.id);
  const men = [his, ...off.filter((d) => d !== his)].filter(Boolean);
  // One keeps outside of him and the other fills in behind.
  men.splice(0, 2).forEach((d, i) => {
    if (dice.chance(SEES_IT_COME[i])) d.alley = { step, x: clamp(x + (i ? -FORCE : FORCE * 0.5) * side, 1, FIELD_WIDTH - 1), from: state.t + dice.range(0.1, 0.5) + i * 0.4 };
  });
  const last = men.sort((a, b) => b.y - a.y)[0];
  if (last) last.top = true;
}

// The first man is covered and there is another still to come: the nearest men off
// the ball leave the back and get out there. When nobody is being read for him, or
// he comes back inside for it, there is one more of them, and they don't wait. There is
// also one more when the quarterback keeps going along the line for him.
function coverPitch(state, step) {
  const more = !step.man || step.mode !== "pitch";
  const near = step.seen && !step.crosses; // he doesn't come far, so fewer of them see it in time
  const x = crossingOf(state, step);
  const side = Math.sign(x - step.to.x) || 1;
  const free = state.defense.filter((d) => d !== step.man && !d.pair && !d.alley && d.fit && d.fit.level !== "front");
  // The deepest man comes across with it and doesn't come up.
  const last = free.sort((a, b) => b.y - a.y).shift();
  if (last) last.top = true;
  // The one who went out with the man before him is there already.
  const before = step.waits ? state.way.steps[state.way.steps.indexOf(step) - 1].man : null;
  if (before && !before.pair && before.option?.takes === "give") free.unshift(before);
  // One of them keeps outside him, so he can't run around them all.
  for (const place of [x + side * FORCE, x, x - side * FORCE].slice(0, more || step.waits ? 3 : near ? 1 : 2)) {
    const from = (d) => (d === before ? -1 : hypot(d.x - place, d.y - state.los - ALLEY_DEEP));
    const d = free.sort((a, b) => from(a) - from(b)).shift();
    if (d) d.alley = { step, x: clamp(place, 1, FIELD_WIDTH - 1), from: state.t + state.dice.range(0.1, more || step.waits ? 0.2 : 0.5) };
  }
}

const resolve = (state, step, gave) => {
  step.resolved = true;
  state.way.cursor = state.way.steps.indexOf(step) + 1;
  for (const d of state.defense) {
    if (!d.option || d.option.step !== step) continue;
    d.option.done = true;
    // He went for the man without the ball, and has to stop and turn around.
    d.stuck = d.option.takes === (gave ? "keep" : "give") ? state.t + (step.mode === "pitch" ? 0.5 : 0.35) + state.dice.range(0, 0.2) : 0;
    d.leave = false;
    if (d.fit) d.fit.react = Math.min(d.fit.react, state.t);
  }
};

const note = (state, kind, step, more = {}) => {
  const e = { t: Math.round(state.t * 100) / 100, kind, from: step.actor.label, to: step.to.label, fromId: step.actor.id, toId: step.to.id, ...more };
  if (step.man) e.read = { role: step.man.role, took: step.man.option?.takes || null, drops: step.mode === "handoff" && !!step.man.option && !step.man.option.front };
  state.way.log.push(e);
  state.events.push({ t: state.t, kind, from: step.actor.id, to: step.to.id });
};

// The ball is his. Where he goes with it is up to the next step, if he has one.
function take(state, p, kind = "run") {
  const w = state.way;
  w.holder = p;
  w.flight = null;
  w.loose = null;
  state.catchEase = { x: state.ball.x, y: state.ball.y, t: state.t };
  state.ball.from = null;
  state.ball.target = null;
  startCarry(state, p, kind);
  p.fatigue = 1;
  p.held = 1;
  if (w.pass && !w.late && !w.steps.slice(w.cursor).some((s) => s.actor === p)) return setToThrow(state, p);
  state.ball.state = w.pass && !w.late ? "held" : "carried";
  activate(state);
}

// What a man who gave it up does next: out on his route, or somebody to block.
function letGo(state, p) {
  const w = state.way;
  p.fatigue = 1;
  if (w.steps.slice(w.cursor).some((s) => s.to === p)) return;
  if (w.pass && !w.late && p.assignSpec?.role === "route" && p.track.i < p.track.pts.length) {
    runRoute(state, p);
    p.route.delay = 0;
    p.route.idx = p.track.i - 1;
  } else if (p.pos === "QB") state.idle.push(p);
  else if (!state.blockers.includes(p)) {
    stayIn(p);
    p.job = null;
    p.lead = false;
    state.blockers.push(p);
  }
}

// Somebody near the line has to mind the throw while it can still come.
function mindThrow(state) {
  const { to } = state.way.rpo;
  const man = state.defense.find((d) => !d.option && d.ai.assign.t === "man" && d.ai.assign.targetId === to.id);
  if (man) man.minds = true;
}

// The run is on: the men in coverage find out a beat later than the front does.
function giveUpThrow(state, step) {
  if (!state.way.rpo || step.actor !== state.qb) return;
  state.way.rpo = null;
  for (const d of state.defense) d.coverTil = state.t + 0.3 + state.dice.range(0, 0.25);
}

function hand(state, step) {
  resolve(state, step, true);
  giveUpThrow(state, step);
  note(state, "handoff", step);
  letGo(state, step.actor);
  take(state, step.to);
  see(state, step.to.id);
}

function keep(state, step, why, by = null) {
  const w = state.way;
  resolve(state, step, false);
  note(state, "keep", step, { why, by: by?.role });
  if (!w.late && !w.steps.slice(w.cursor).some((s) => s.to === step.to)) w.decoys.push({ p: step.to, until: state.t + 1.3 });
  if (w.pass && !w.late) {
    const more = w.steps.slice(w.cursor).some((s) => s.actor === step.actor);
    if (!more && step.actor === state.qb) return setToThrow(state, step.actor);
    // Nobody to give it back to: it is a run now.
    if (!more) goLate(state);
  }
  if (w.rpo && step.actor === state.qb && !stepNow(w)) w.rpo.from = state.t;
  // Nobody to pitch to on the outside: he turns up inside right there.
  const { track } = step.actor;
  if (step.mode === "pitch" && !w.late) while (track.i < track.pts.length - 1 && track.pts[track.i].y < state.los) track.i += 1;
  see(state, step.actor.id, { fake: step.mode === "handoff" && why === "read" });
  activate(state);
}

function pitch(state, step, lead, hurried) {
  const w = state.way;
  resolve(state, step, true);
  giveUpThrow(state, step);
  note(state, w.late ? "lateral" : "pitch", step);
  w.flight = startPitch(state, step, lead, { hurried });
  w.holder = null;
  state.carrier = null;
  state.carry = null;
  letGo(state, step.actor);
  // Running at one man, they have to stop and start again for the other.
  see(state, step.to.id, { wide: step.read ? 0.15 : 0 });
  // The blocks away from it are on the wrong side now: those men come off them.
  for (const d of state.defense) {
    const far = dist2(d, step.to) - 6;
    if (d.pair && far > 0) d.pair.hold = Math.min(d.pair.hold, d.pair.t + w.dice.range(0.2, 0.7));
  }
}

function goLate(state) {
  const w = state.way;
  w.late = true;
  if (state.ball.releaseT == null) state.ball.releaseT = state.t;
  for (const p of state.receivers) p.fatigue = 1;
}

// ---- moving the men in it -----------------------------------------------------------

function follow(p, dt, pace) {
  const { track } = p;
  const last = track.pts.length - 1;
  while (track.i < last && dist2(p, track.pts[track.i]) < 1) track.i += 1;
  const wp = track.pts[Math.min(track.i, last)];
  if (track.i >= last && dist2(p, wp) < 1) track.i = last + 1;
  if (track.i > last) steer(p, p.x, p.y + 8, dt, { speedFrac: pace, arrive: false });
  else steer(p, wp.x, wp.y, dt, { speedFrac: pace, arrive: false });
}

// The man a quarterback may still pitch to stays outside and a little behind him,
// also where his path would take him in front.
function keepsBehind({ actor, to, spot, meet, meetAt, ours }, left, eta, dt) {
  const { track } = to;
  const next = left < 0.8 || track.i > meetAt ? meet : track.pts[track.i];
  const side = meet.x >= spot.x ? 1 : -1;
  const out = (to.x - actor.x) * side;
  let top = actor.y - TRAIL - Math.max(0, actor.vy) * AHEAD;
  if (ours || out >= 1) top = Math.min(top, next.y);
  if (next.y <= top && to.y <= top && out + to.vx * side * AHEAD <= TRAIL_WIDE[1]) return false;
  const x = clamp(side * clamp(side * next.x, side * actor.x + TRAIL_WIDE[0], side * actor.x + TRAIL_WIDE[1]), 1, FIELD_WIDTH - 1);
  const pace = out < TRAIL_WIDE[0] ? 0.94 : clamp(dist2(to, { x, y: top }) / (to.attrs.speed * Math.max(0.3, eta)), 0.4, 0.94);
  steer(to, x, top, dt, { speedFrac: pace });
  return true;
}

// The man it is going to times his run to be there when the ball is.
function comeForIt(state, step, eta, dt) {
  const { to, meet } = step;
  const left = leftTo(to, to.track.i, to.track, step.meetAt);
  to.faceTarget = null;
  if (to.track.pts.length === 1 || step.meetAt < 0.05) {
    // He waits where he is, or drops to his depth.
    steer(to, meet.x, meet.y, dt, { speedFrac: 0.75 });
    to.faceTarget = { x: step.actor.x, y: step.actor.y };
  } else if (step.mode === "handoff" && dist2(to, step.actor) < 3.2 && left > 0.2) {
    // Close by, he comes to the ball.
    steer(to, (step.actor.x + meet.x) / 2, (step.actor.y + meet.y) / 2, dt, { speedFrac: 0.85, arrive: false });
  } else if (step.trails && keepsBehind(step, left, eta, dt)) {
    // Out in front it would go forward to him.
  } else if (step.mode === "pitch" && step.read && left < 0.8 && Math.abs(to.x - step.actor.x) > Math.abs(meet.x - step.spot.x) + 0.5) {
    // Out there early, he waits for the man with the ball to come to him.
    steer(to, meet.x, meet.y, dt, { speedFrac: 0.6 });
  } else {
    const need = left / (to.attrs.speed * Math.max(0.12, eta));
    follow(to, dt, clamp(need, left < 0.4 ? 0.25 : 0.4, 0.94));
  }
  integrate(to, dt);
}

function etaOf(state, step) {
  const { actor } = step;
  const left = leftTo(actor, actor.track.i, actor.track, step.at);
  return Math.max(0, SNAP_TIME - state.t) + left / (actor.attrs.speed * 0.82);
}

// Everyone still to get the ball is already on his way to where he gets it.
function moveComing(state, dt) {
  const w = state.way;
  const seen = new Set([w.holder, w.flight?.step.to]);
  let eta = 0;
  for (let i = w.cursor; i < w.steps.length; i++) {
    const s = w.steps[i];
    if (i === w.cursor || (s.actor === w.holder && !w.steps[w.cursor].read)) eta = etaOf(state, s);
    else if (s.actor === w.holder) eta += RIDE + 0.25 + leftTo(s.actor, s.actor.track.i, s.actor.track, s.at) / (s.actor.attrs.speed * 0.82);
    else eta += 0.35 + leftTo(s.actor, s.actor.track.i, s.actor.track, s.at) / (s.actor.attrs.speed * 0.82);
    if (seen.has(s.to)) continue;
    seen.add(s.to);
    if (state.receivers.includes(s.to) && !w.late) continue;
    comeForIt(state, s, eta, dt);
  }
  for (const d of w.decoys) {
    if (seen.has(d.p) || d.done) continue;
    follow(d.p, dt, 0.8);
    integrate(d.p, dt);
    if (state.t > d.until) {
      d.done = true;
      letGo(state, d.p);
    }
  }
  for (const p of state.idle) {
    if (seen.has(p)) continue;
    brake(p, dt);
    integrate(p, dt);
  }
}

const freeNear = (state, c, room) => {
  for (const d of state.defense) if (!(d.down > 0) && !d.pair && !isHeld(state, d) && dist2(d, c) < room) return d;
  return null;
};

// Runs with it the way his path goes, picking his hole once the path turns up.
function runOn(state, c, dt, hands, spot = null, pace = 0.9) {
  const { track } = c;
  const { los } = state;
  while (track.i < track.pts.length - 1 && (dist2(c, track.pts[track.i]) < 1.2 || (c.y > track.pts[track.i].y + 0.2 && track.pts[track.i + 1].y > c.y))) track.i += 1;
  const wp = spot && leftTo(c, track.i, track, spot.at) > 0 && track.i >= Math.ceil(spot.at) ? spot : track.pts[Math.min(track.i, track.pts.length - 1)];
  const flat = wp.y - c.y < 0.2 * Math.abs(wp.x - c.x);
  if (!state.carry.wrap && flat && c.y < los - 0.5 && dist2(c, wp) > 0.8 && track.pts.length > 1) {
    // Across the backfield he just runs his path.
    follow(c, dt, pace);
    integrate(c, dt);
    ballAt(state, c.x, c.y);
    return;
  }
  const through = c.y > los + 0.8;
  const guide = track.pts.length === 1 || (through && c.y > wp.y) ? null : { x: wp.x, y: Math.max(wp.y, c.y + 0.5), w: through ? 0.5 : 2.4 };
  hands.runWithIt(state, c, dt, { guide, pace: c.y < los - 1 ? pace : 1 });
}

function ballAt(state, x, y) {
  const e = state.catchEase;
  const k = e ? clamp((state.t - e.t) / 0.12, 0, 1) : 1;
  state.ball.x = e ? e.x + (x - e.x) * k : x;
  state.ball.y = e ? e.y + (y - e.y) * k : y;
  state.ball.z = 1.3;
}

function pitchTo(state, step) {
  const lead = leadFor(step.actor, step.to);
  // One drawn forward goes once his man is ahead of him, as it was drawn.
  const placed = step.forward ? lead.y > step.actor.y + 0.3 : lead.y <= step.actor.y + (step.trails ? REACH_BACK : -0.05);
  const near = lead.dist <= PITCH_FAR + 1.5;
  return { lead, ok: placed && near, why: !near ? "far" : !placed && !step.forward ? "ahead" : "missed" };
}

// One tick with the ball in his hands and a step still to do.
function holdForStep(state, step, dt, hands) {
  const w = state.way;
  const { actor: c, to } = step;
  const { t } = state;
  if (state.carry?.wrap) {
    // Going down, he can still get rid of it.
    const p = pitchTo(state, step);
    if (step.mode === "pitch" && !step.read && state.carry.wrap.t < 0.3 && p.ok && p.lead.dist < 6.5 && !coveredAt(state, p.lead, p.lead.T)) return pitch(state, step, p.lead, true);
    return hands.runWithIt(state, c, dt);
  }
  const left = leftTo(c, c.track.i, c.track, step.at);
  const due = step.from + (step.due ??= Math.max(etaOf(state, step), leftTo(to, to.track.i, to.track, step.meetAt) / (to.attrs.speed * 0.85))) + LATE;

  if (step.mode === "handoff") {
    const apart = dist2(c, to);
    if (t >= SNAP_TIME && apart < HAND_REACH + (step.ride != null ? 1.2 : 0)) {
      if (!step.man) return hand(state, step);
      step.ride ??= t;
      if (t - step.ride >= RIDE) return takesTheGive(state, step) ? keep(state, step, "read") : hand(state, step);
      steer(c, c.x + clamp(to.x - c.x, -0.4, 0.4), c.y, dt, { speedFrac: 0.4 });
      integrate(c, dt);
      ballAt(state, (c.x + to.x) / 2, (c.y + to.y) / 2);
      return;
    }
    if (step.ride != null) return keep(state, step, "missed");
    if (left > 0.6 && step.at > 0) return runOn(state, c, dt, hands, { ...step.spot, at: step.at });
    steer(c, (step.spot.x * 3 + step.meet.x * 2) / 5, (step.spot.y * 3 + step.meet.y * 2) / 5, dt, { speedFrac: 0.6 });
    integrate(c, dt);
    ballAt(state, c.x, c.y);
    if (t < due) return;
    const p = pitchTo(state, step);
    return p.ok ? pitch(state, step, p.lead, false) : keep(state, step, "missed");
  }

  const p = pitchTo(state, step);
  const there = left < 0.6;
  const chased = freeNear(state, c, step.man ? 1.5 : 1.7);
  const toGo = leftTo(to, to.track.i, to.track, step.meetAt);
  const out = (to.x - c.x) * (step.meet.x >= step.spot.x ? 1 : -1);
  const wide = out >= 1;
  const set = to.track.pts.length === 1 ? dist2(to, step.meet) < 0.6 : dist2(to, step.meet) < 1.6 || toGo < 0.8;
  if (t >= SNAP_TIME && !isTurning(step)) {
    if (step.man) {
      if ((there && !(step.waits && !wide && t < due)) || chased || (!step.turns && dist2(step.man, c) < READ_FROM && (set || (wide && p.lead.dist > 3.2)))) {
        if (step.crosses && out < INSIDE) return keep(state, step, "inside");
        if (takesTheGive(state, step)) return keep(state, step, "read");
        if (!p.ok) return keep(state, step, wide || p.why === "far" ? p.why : "inside");
        const cover = coveredAt(state, p.lead, p.lead.T);
        return cover && w.dice.chance(0.75) ? keep(state, step, "covered", cover) : pitch(state, step, p.lead, !!chased);
      }
    } else if ((there || chased) && p.ok) {
      if (set || chased || t > due - LATE * 0.5) {
        // Now and then he lets it go to a covered man anyway.
        const cover = step.forward ? null : coveredAt(state, p.lead, p.lead.T);
        if (!cover || w.dice.chance(0.12)) return pitch(state, step, p.lead, !!chased);
        step.held ??= t;
        if (t - step.held > 0.3) return keep(state, step, "covered", cover);
      }
    }
    if (!step.man && there && t > due) return keep(state, step, p.why);
  }
  if (!there) {
    // He doesn't outrun the man he is going to pitch it to.
    const pace = w.late ? 1 : step.alone ? 0.9 : 0.9 * clamp((left / c.attrs.speed) / Math.max(0.1, toGo / (to.attrs.speed * 0.92)), 0.6, 1);
    const waits = (step.crosses || step.waits) && !step.alone && !wide;
    if ((waits || step.turns) && c.y < state.los - 1) {
      // Nor does he cut up while that man is still on his way across.
      follow(c, dt, waits ? pace * WAITS : pace);
      integrate(c, dt);
      return ballAt(state, c.x, c.y);
    }
    return runOn(state, c, dt, hands, { ...step.spot, at: step.at }, pace);
  }
  if (c.y > state.los + 1 && !w.late) return runOn(state, c, dt, hands);
  // On the spot, waiting for his man.
  c.faceTarget = { x: to.x, y: to.y };
  brake(c, dt);
  integrate(c, dt);
  ballAt(state, c.x, c.y);
}

// ---- pass or run --------------------------------------------------------------------

// What was wrong with the throw he had, for the film: a rusher on him, or whoever
// is on the man, under the ball, or where it would come down.
function whyNot(state, win, rusher) {
  const { to } = state.way.rpo;
  if (rusher) return { why: "rushed", by: rusher.role };
  if (win.oob) return { why: "sideline" };
  const d = win.sep < 1 && state.byId[win.by];
  if (!d) return { why: "late" };
  return { why: dist2(d, to) < 3 ? "covered" : d.y < to.y ? "lane" : "under", by: d.role };
}

// He pulled it to throw: the pass has to be gone before the line is downfield.
function holdForPass(state, dt, hands) {
  const w = state.way;
  const { rpo } = w;
  const { qb, t } = state;
  if (state.carry.wrap) return hands.runWithIt(state, qb, dt);
  brake(qb, dt);
  integrate(qb, dt);
  ballAt(state, qb.x, qb.y);
  qb.faceTarget = { x: rpo.to.x, y: rpo.to.y };
  const run = (why) => {
    w.log.push({ t: Math.round(t * 100) / 100, kind: "run", from: qb.label, fromId: qb.id, to: rpo.to.label, toId: rpo.to.id, ...why });
    w.rpo = null;
    qb.faceTarget = null;
  };
  if (rpo.wind) {
    if (t >= rpo.wind) throwIt(state, evaluateWindow(state, rpo.to));
    return;
  }
  if (t < rpo.look) return;
  rpo.look = t + 0.05;
  const win = evaluateWindow(state, rpo.to);
  const hot = freeNear(state, qb, 2);
  const left = clamp((THROW_BY - t) / 0.4, 0, 1);
  const open = win.oob ? -1 : win.sep + rpo.bias;
  if (t - rpo.from > 0.06 && (win.broke || win.depth > 4) && open > 0.9 + 0.9 * left) rpo.wind = t + 0.1;
  else if (rpo.orRun && (hot || t > THROW_BY || (t - rpo.from > 0.2 && open < 0.3))) run(whyNot(state, win, hot));
  else if (hot || t > THROW_BY - LAST_LOOK) {
    // By now he has looked long enough to see an open man for what he is.
    if (Math.max(open, win.oob ? -1 : win.sep) > 0.4) rpo.wind = t + (hot ? 0.04 : 0.1);
    else if (hot || t > THROW_BY) throwIt(state, win, whyNot(state, win, hot));
  }
}

function throwIt(state, win, away = null) {
  const w = state.way;
  const { qb } = state;
  const { to } = w.rpo;
  const aim = away ? { x: to.x + Math.sign(to.x - state.ballX) * 4, y: Math.max(state.los + 1, to.y + 2) } : { x: clamp(win.P.x + w.dice.gauss(0, SNATCHED), 0.6, FIELD_WIDTH - 0.6), y: win.P.y + w.dice.gauss(0, SNATCHED) };
  const type = away ? "touch" : win.type;
  qb.faceTarget = null;
  launch(state, aim, type, { targetId: away ? null : to.id, throwaway: !!away, pressure: "clean", platform: "set", eyeAngle: Math.PI / 2, noError: !!away }, state.rng);
  state.phase = "air";
  state.throwInfo = { t: state.t, targetId: away ? null : to.id, type, aim, open: win.sep, sep: Math.min(...state.defense.map((d) => dist2(d, to))), depth: win.depth, why: away ? "pressure" : "rpo", throwaway: !!away };
  if (!state.noFlags && !away) state.livePenaltyPending = checkLivePassLegality(state, { passer: qb, targetY: state.ball.target.y });
  w.log.push({ t: Math.round(state.t * 100) / 100, kind: away ? "throwaway" : "throw", from: qb.label, to: to.label, fromId: qb.id, toId: to.id, ...away });
  w.holder = null;
  w.forward += 1;
  w.rpo = null;
  state.carrier = null;
  state.carry = null;
}

// The ball is back with the man who throws it, and the drop starts over.
function setToThrow(state, p) {
  const w = state.way;
  const { t, drop } = state;
  if (state.qb !== p) {
    const arm = ARCHETYPES[state.spec.players.find((s) => s.id === p.id)?.archetype]?.arm ?? 0.7;
    if (!state.idle.includes(state.qb) && !state.receivers.includes(state.qb)) state.idle.push(state.qb);
    state.qb = p;
    state.knobs.arm *= arm;
    if (p.pos !== "QB") state.knobs.accuracy *= 1.25;
    state.passerAi.profile = { ...DEFAULT_PASSER_PROFILE, arm: DEFAULT_PASSER_PROFILE.arm * arm };
  }
  state.idle = state.idle.filter((o) => o !== p);
  state.blockers = state.blockers.filter((o) => o !== p);
  w.ready = true;
  // The trick was drawn to get his first read open, so he gives him a longer look.
  const first = state.receivers.find((r) => r.id === state.passNode?.reads?.[0]);
  if (first) state.passerAi.bias[first.id] ??= w.dice.gauss(1.5, 0.6);
  w.holder = null;
  state.carrier = null;
  state.carry = null;
  p.faceTarget = null;
  state.ball.state = "held";
  state.qbSet = false;
  state.qbStart = { x: p.x, y: p.y };
  state.dropTarget = { x: p.x, y: Math.max(1, Math.min(p.y - 0.3, state.los - 5)) };
  drop.fake = 0;
  drop.setTime = t + GATHER;
  state.lastBeat = drop.setTime + drop.hitches * drop.beat;
  state.beats = [drop.setTime, state.lastBeat];
}

// ---- a tick ----------------------------------------------------------------------------

function illegalForward(state, f) {
  const { actor } = f.step;
  const past = f.from.y > state.los + 0.5;
  return {
    code: "illegalForwardPass",
    rule: "Illegal Forward Pass",
    yards: 5,
    summary: past ? `${actor.label}'s lateral went forward, past the line of scrimmage.` : `${actor.label}'s pitch went forward, a second forward pass on the play.`,
    playerIds: [actor.id],
  };
}

// The ball itself: in somebody's hands, on its way between two, or on the ground.
function moveBall(state, dt, hands) {
  const w = state.way;
  if (w.loose) return chase(state, dt, hands);
  if (w.flight) {
    const f = w.flight;
    const { to } = f.step;
    // He runs to be under it as it comes down, and keeps the speed he has.
    const left = Math.max(0.05, f.t0 + f.T - state.t);
    const away = dist2(to, f.target);
    to.faceTarget = null;
    const sp = speedOf(to);
    const on = sp > 1.5 && to.track.pts.length > 1 ? 0.35 : 0;
    steer(to, f.target.x + to.vx * on, f.target.y + to.vy * on, dt, { arrive: !on, speedFrac: clamp(Math.max(away / left, sp * 0.97) / to.attrs.speed, 0.2, 1) });
    integrate(to, dt);
    const got = stepPitch(state, f);
    if (!got) return;
    if (f.forward) {
      if ((w.forward > 0 || w.late || f.from.y > state.los + 0.5) && !state.noFlags) {
        const pen = illegalForward(state, f);
        state.penalty = pen;
        state.events.push({ t: state.t, kind: "penalty", rule: pen.rule, summary: pen.summary });
        return hands.finishPlay(state, { kind: "penalty", yards: -pen.yards, penalty: pen, penalties: [pen], note: `FLAG: ${pen.rule} (${pen.yards} yds) — ${pen.summary}` });
      }
      w.forward += 1;
      // The one forward pass of the play: only an eligible man may catch it.
      const touch = got === "caught" && !state.noFlags ? checkLivePassLegality(state, { passer: null, targetY: state.los, catcherId: to.id }) : null;
      if (touch) {
        state.penalty = touch;
        state.events.push({ t: state.t, kind: "penalty", rule: touch.rule, summary: touch.summary });
        return hands.finishPlay(state, { kind: "penalty", yards: -touch.yards, penalty: touch, penalties: [touch], note: `FLAG: ${touch.rule} (${touch.yards} yds) — ${touch.summary}` });
      }
      if (got !== "caught") {
        state.ball.state = "dead";
        return hands.finishPlay(state, { kind: "incomplete", yards: 0, by: null, why: "dropped", note: `Incomplete: ${f.step.actor.label} threw it forward to ${to.label}, who couldn't hold on.` });
      }
    }
    if (got === "caught") {
      take(state, to, w.late ? "catch" : "run");
      return;
    }
    w.log.push({ t: Math.round(state.t * 100) / 100, kind: "loose", from: f.step.actor.label, to: to.label, fromId: f.step.actor.id, toId: to.id, why: got });
    state.events.push({ t: state.t, kind: "loose", to: to.id });
    w.flight = null;
    w.loose = startLoose(state, { x: f.target.x - f.from.x, y: f.target.y - f.from.y }, to);
    w.dropped = to;
    return;
  }
  const c = w.holder;
  if (!c) return;
  const step = stepNow(w);
  if (step) return holdForStep(state, step, dt, hands);
  if (w.rpo && c === state.qb && w.rpo.from != null) return holdForPass(state, dt, hands);
  c.faceTarget = null;
  runOn(state, c, dt, hands);
}

function chase(state, dt, hands) {
  const w = state.way;
  const got = stepLoose(state, w.loose, dt);
  if (!got) return;
  const spot = got.by || state.ball;
  const yards = Math.round((Math.min(spot.y, GOAL_OPP) - state.los) * 10) / 10 || 0;
  const signed = `${yards >= 0 ? "+" : ""}${yards.toFixed(1)}`;
  const story = tell(state);
  const log = (e) => w.log.push({ t: Math.round(state.t * 100) / 100, kind: "recovered", ...e });
  // After a catch it is still a completion, as endOfWay scores it.
  const kept = w.caught ? "complete" : "run";
  if (got.out) {
    log({ to: "nobody", side: "O" });
    return hands.finishPlay(state, { kind: kept, yards, oob: true, note: `${story}, and it rolls out of bounds. The offense keeps it at ${signed} yds.` });
  }
  const { by } = got;
  log({ to: by.side === "O" ? by.label : by.role, toId: by.id, side: by.side });
  if (by.side === "D") return hands.finishPlay(state, { kind: "fumble", yards, turnover: true, by: by.id, note: `${story}. ${by.role} RECOVERS IT for the defense!` });
  if (!got.scoop) return hands.finishPlay(state, { kind: kept, yards, carrierId: by.id, note: `${story}. ${by.label} falls on it for ${signed} yds.` });
  // Picked up on the run: from here it is every man for himself.
  goLate(state);
  w.cursor = w.steps.length;
  if (state.receivers.includes(by)) by.status = "route";
  by.track = { pts: [{ x: by.x, y: by.y }], i: 1 };
  take(state, by, "catch");
  see(state, by.id);
}

function stepRunDefense(state, dt) {
  const w = state.way;
  for (const d of state.defense) {
    if (d.pair) continue;
    const c = believed(state, d);
    if (d.option && !d.option.done) stepOptionMan(state, d, dt);
    else if (d.stays && !d.stays.step.resolved) steer(d, d.stays.x, state.los - 0.3, dt, { speedFrac: 0.4 });
    else if (d.alley && !d.alley.step.resolved && state.t > d.alley.from) steer(d, d.alley.x, state.los + ALLEY_DEEP, dt, { speedFrac: 0.92 });
    else if (d.top && c.y < state.los + 2) steer(d, c.x + clamp(c.vx, -7, 7) * 0.8, Math.max(d.y, state.los + TOP_DEEP), dt, { speedFrac: 0.92 });
    else if (d.alley?.step.to === w.holder) pursue(state, d, w.holder, dt); // he never took his eyes off him
    else if ((w.rpo || state.t < d.coverTil) && (d.minds || (d.fit.level !== "front" && d.fit.level !== "second"))) stepPassDefender(state, d, dt);
    else stepRunDefender(state, d, c, dt);
    integrate(d, dt);
  }
}

function stepBackfieldRun(state, dt, hands) {
  const w = state.way;
  moveBall(state, dt, hands);
  if (state.phase === "dead" || w.loose) return;
  moveComing(state, dt);
  const focus = w.holder || w.flight?.step.to || state.qb;
  for (const r of state.receivers) {
    stepReceiver(state, r, dt);
    integrate(r, dt);
    recordTrail(r, state.t);
  }
  for (const b of state.blockers) {
    stepRunBlocker(state, b, w.steps.some((s) => !s.resolved && s.read) ? state.runner : focus, dt);
    if (!b.pair) integrate(b, dt);
  }
  stepPairs(state, focus, dt);
  // Until the quarterback has decided, the line shouldn't be downfield.
  if (w.rpo && state.t < w.rpo.hold) {
    for (const b of state.blockers) {
      if (b.eligible || b.y <= state.los + 0.9) continue;
      b.y = state.los + 0.9;
      b.vy = Math.min(0, b.vy);
    }
  }
  if (state.phase === "air") return;
  stepRunDefense(state, dt);
  makeRoom(state, focus, dt);
  if (w.holder && state.carry && !state.carry.wrap) tryTackles(state, w.holder);
}

// The pass off a run fake is in the air: the front turns, everyone else breaks on it.
function stepAir(state, dt, hands) {
  const w = state.way;
  for (const r of state.receivers) {
    stepReceiver(state, r, dt);
    integrate(r, dt);
    recordTrail(r, state.t);
  }
  moveComing(state, dt);
  brake(state.qb, dt);
  integrate(state.qb, dt);
  for (const b of state.blockers) {
    if (b.pair) continue;
    brake(b, dt);
    integrate(b, dt);
  }
  stepPairs(state, state.ball, dt);
  for (const d of state.defense) {
    if (d.pair) continue;
    stepPassDefender(state, d, dt);
    integrate(d, dt);
  }
  hands.stepFlight(state, dt);
  if (state.phase === "yac") catchIt(state, w);
}

// The pass is caught: whoever has it may have somebody to lateral it to.
function catchIt(state, w) {
  goLate(state);
  const c = state.byId[state.carrier];
  const e = [...w.log].reverse().find((o) => o.kind === "throw");
  if (e) {
    e.to = c.label;
    e.toId = c.id;
  } else w.log.push({ t: Math.round(state.t * 100) / 100, kind: "throw", from: state.qb.label, to: c.label, fromId: state.qb.id, toId: c.id });
  w.caught = true;
  w.steps = w.after;
  w.cursor = 0;
  w.holder = c;
  c.fatigue = 1;
  if (c.route) c.track.i = c.route.finished ? c.track.pts.length : c.route.idx + 1;
  for (const s of w.steps) if (s.to.route && !s.to.route.block) s.to.track.i = s.to.route.finished ? s.to.track.pts.length : s.to.route.idx + 1;
  for (const d of state.defense) {
    d.sees = c.id;
    d.next = null;
  }
  activate(state);
}

// With the ball loose in the open field: downfield after a catch, or once a
// broken play is anybody's.
function stepOpenField(state, dt, hands) {
  const w = state.way;
  moveBall(state, dt, hands);
  if (state.phase === "dead" || w.loose) return;
  const focus = w.holder || w.flight.step.to;
  const coming = new Set(w.steps.slice(w.cursor).map((s) => s.to));
  if (w.flight) coming.add(w.flight.step.to);
  if (w.holder) coming.add(w.holder);
  moveComing(state, dt);
  escort(state, focus, dt, coming);
  for (const o of state.offense) if (!coming.has(o) && !o.pair && !state.idle.includes(o)) integrate(o, dt);
  stepPairs(state, focus, dt);
  for (const d of state.defense) {
    if (d.pair) continue;
    if (d.rush && d.rush.phase === "engaged" && state.t < state.ball.releaseT + 0.7) brake(d, dt);
    else pursue(state, d, believed(state, d), dt);
    integrate(d, dt);
  }
  if (w.holder && state.carry && !state.carry.wrap) tryTackles(state, w.holder);
}

// A pass whose ball is still going around the backfield.
function stepBackfieldPass(state, dt, hands) {
  const w = state.way;
  moveBall(state, dt, hands);
  if (state.phase === "dead" || w.loose) return;
  if (w.late) return;
  moveComing(state, dt);
  for (const r of state.receivers) {
    stepReceiver(state, r, dt);
    integrate(r, dt);
    recordTrail(r, state.t);
    contactStep(state, r);
  }
  for (const b of state.blockers) {
    stepPassBlocker(state, b, dt);
    integrate(b, dt);
  }
  for (const d of state.defense) {
    if (d.pair) continue;
    if (d.rush && d.rush.phase === "free" && w.holder && dist2(d, w.holder) < 6) pursue(state, d, w.holder, dt);
    else stepPassDefender(state, d, dt);
    integrate(d, dt);
  }
  state.pressure = pressureRead(state);
  if (w.holder && state.carry && !state.carry.wrap) tryTackles(state, w.holder);
}

// The trailing man of a hook and ladder is not early: he times his route to come
// by just after the catch.
function paceTrailer(state) {
  const s = state.way.after[0];
  if (!s || !s.to.route || s.to.route.block) return;
  const { ball, phase, t } = state;
  if (phase === "air" && ball.targetId !== s.actorId) {
    s.to.fatigue = 1;
    return;
  }
  const eta = phase === "air" ? ball.releaseT + ball.T - t + 0.2 : Math.max(0.25, state.drop.setTime + 0.8 - t);
  const left = leftTo(s.to, s.to.route.finished ? s.to.track.pts.length : s.to.route.idx + 1, s.to.track, s.meetAt);
  s.to.fatigue = clamp(left / (s.to.attrs.speed * 0.9 * eta), 0.3, 1);
}

export function stepWay(state, dt, hands) {
  const w = state.way;
  if (state.phase === "yac" || w.late) return stepOpenField(state, dt, hands);
  if (!w.pass) return state.phase === "air" ? stepAir(state, dt, hands) : stepBackfieldRun(state, dt, hands);
  if (w.steps !== w.after && !w.ready) return stepBackfieldPass(state, dt, hands);
  if (w.after.length) paceTrailer(state);
  hands.stepLivePass(state, dt);
  if (state.phase === "dead") return;
  for (const p of state.idle) {
    brake(p, dt);
    integrate(p, dt);
  }
  if (state.phase === "yac") catchIt(state, w);
}

// ---- saying what happened ------------------------------------------------------------------

const SAYS = {
  handoff: (e) => `${e.from} hands to ${e.to}`,
  pitch: (e) => `${e.from} pitches to ${e.to}`,
  lateral: (e) => `${e.from} laterals to ${e.to}`,
  throw: (e) => `${e.from} throws to ${e.to}`,
  throwaway: (e) => `${e.from} throws it away`,
  keep: (e) => `${e.from} keeps it`,
  loose: (e) => (e.why === "tipped" ? "it is knocked loose" : `${e.to} can't hold on`),
  recovered: (e) => `${e.to} picks it up`,
};

function tell(state) {
  // Keeping it goes without saying when the same man then does something with it.
  const log = state.way.log.filter((e, i, all) => SAYS[e.kind] && !(e.kind === "keep" && all[i + 1]?.fromId === e.fromId && SAYS[all[i + 1].kind]));
  return log.map((e) => SAYS[e.kind](e)).join(", ") || `${state.qb.label} keeps it`;
}

// The result of a carry in a play with steps: who had it on the way, and how far.
export function endOfWay(state, c, how, by, yards) {
  const w = state.way;
  // An end-zone or toe-tap pass catch finishes inside stepFlight before stepWay gets
  // to call catchIt; record the throw and mark caught so it is not scored as a run.
  if (state.throwInfo && state.carry?.kind === "catch" && !w.caught) {
    const e = [...w.log].reverse().find((o) => o.kind === "throw");
    if (e) {
      e.to = c.label;
      e.toId = c.id;
    } else {
      w.log.push({ t: Math.round(state.t * 100) / 100, kind: "throw", from: state.qb.label, to: c.label, fromId: state.qb.id, toId: c.id });
    }
    w.caught = true;
  }
  const td = how === "td";
  const tackler = by ? state.byId[by] : null;
  const signed = `${yards >= 0 ? "+" : ""}${yards.toFixed(1)}`;
  const end = how === "oob" ? " out of bounds" : "";
  const tail = tackler ? ` (tackled by ${tackler.role})` : how === "slide" ? " and slides" : "";
  // A passer brought down before he gets to throw is sacked, also on his way to a pitch.
  const { pass, ready, late, caught } = w;
  const passer = pass && !caught && c === state.qb && (ready || !late);
  const runs = passer && ready;
  const story = `${tell(state)}${runs ? `, ${c.label} runs` : ""}`;
  const note = td ? `TOUCHDOWN! ${story} (${yards.toFixed(1)} yds).` : `${story}${end} for ${signed} yds${tail}.`;
  return { kind: caught ? "complete" : passer ? (yards < 0 ? "sack" : "scramble") : "run", yards, td, oob: how === "oob", by, carrierId: c.id, note };
}
