// setup.screenRules (off by default): screens are caught behind the line of
// scrimmage, and one caught beyond it while receivers block downfield risks
// offensive pass interference.
//
// The screen man runs his route behind the line and holds there through the
// whole time a throw to him can still be on time (`turnAt`, fixed by the play
// and never by the answer key). Held longer than that, he works upfield.
// A throw pressed by `turnAt` is always put behind the line and never risks
// a flag.
//
// The foul follows NFL Rule 8-5: pass interference applies only to a forward
// pass that crosses the line of scrimmage, and contact by an offensive player
// more than one yard beyond the line, from the snap until the pass arrives,
// is a foul. Near either edge officials judge it: the chance of a flag rises
// over the first yards past the line and the first yards past the legal one.
import { createRng } from "./rng.js";
import { clamp, lerp } from "./geom.js";
import { FIELD_WIDTH, END_LINE_OPP } from "./field.js";
import { steer, brake, speedOf } from "./players.js";
import { hypot } from "./math.js";
import { LATE } from "./read-ladder.js";

export const SCREEN = {
  // Where the screen man works while the throw is on time (yards from the line).
  hold: -1.6,
  // The deepest a protected throw may come down.
  ceiling: -0.3,
  // Seconds past his first moment the key may time a screen thrown off a delay.
  keyRoom: 0.15,
  // Seconds past the drop's set the key may time a bubble.
  bubbleRoom: 0.42,
  // His pace while he slides along behind the line, and how far he slides.
  slidePace: 0.55,
  slide: 5,
  // After `turnAt`: where he works up to, and how hard.
  upTo: 6,
  upOut: 2,
  upPace: 0.85,
  // The rule.
  legalContact: 1, // contact this far beyond the line or less is legal
  clearContact: 3, // from here the contact is plainly a foul
  clearPass: 2, // a pass caught this far beyond the line plainly crossed it
  floor: 0.25, // the chance just past either edge
  near: 20, // yards from the catch within which a block counts
  recent: 1.5, // seconds before the release that contact still counts
  touch: 1.5, // yards between a blocker and his man that count as contact
  penalty: 10,
  // The most a throw that risks the foul can grade.
  greyCap: -0.5,
  clearCap: -1,
};

export const FOUL = "offensive pass interference";
export const screenRulesOn = (state) => !!(state && state.setup && state.setup.screenRules);
export const isScreenRoute = (key) => key === "bubble" || key === "screen";

const EDGE = 3;
const inside = (x) => clamp(x, EDGE, FIELD_WIDTH - EDGE);
const round1 = (v) => Math.round(v * 10) / 10;

// ---------------------------------------------------------------- the route

// Sets up the screen man's movement. `state.screen` is already made.
export function startScreenRules(state, r) {
  const sc = state.screen;
  const pts = r.route.pts;
  const end = pts[pts.length - 1];
  const w = state.knobs.rhythmWidth;
  const rules = {
    id: r.id,
    side: sc.side,
    bubble: r.route.key === "bubble",
    readyAt: 0,
    lastKey: 0,
    turnAt: 0,
    turned: false,
    holdX: end.x,
    upX: 0,
    upY: 0,
    safe: false, // the throw in the air was pressed on time
    contacts: {}, // blocker id -> the deepest contact he made lately
    call: null,
    flag: false,
  };
  sc.rules = rules;
  r.route.legal = true;
  // When he can first be thrown to, run ahead through the same steps.
  const drop = state.drop;
  const first = Math.max(drop.setTime - 0.2, state.formDef && state.formDef.qb === "center" ? 0.6 : 0.42);
  if (r.route.key === "screen") rules.readyAt = readyTime(state, r);
  const lastBeat = drop.setTime + drop.hitches * drop.beat;
  rules.lastKey = rules.bubble ? Math.max(lastBeat, drop.setTime + SCREEN.bubbleRoom) : Math.max(first, rules.readyAt, Math.min(drop.setTime, rules.readyAt + 0.3)) + SCREEN.keyRoom;
  rules.turnAt = rules.lastKey + w + LATE + 0.02;
  return rules;
}

function ghost(r) {
  return { x: r.x, y: r.y, vx: r.vx, vy: r.vy, facing: r.facing, faceTarget: null, attrs: r.attrs, fatigue: r.fatigue, held: 1, down: 0, side: r.side, idx: r.route.idx, status: r.status };
}

function readyTime(state, r) {
  const g = ghost(r);
  const dt = 1 / 60;
  for (let t = dt; t < 4; t += dt) {
    move(state, r, g, t, dt, false);
    g.x += g.vx * dt;
    g.y += g.vy * dt;
    if (g.idx >= 1 || g.status === "settled") return t;
  }
  return 4;
}

// One step of the screen man `g` (the man himself, or a copy run ahead).
function move(state, r, g, t, dt, mayTurn) {
  const R = state.screen.rules;
  const route = r.route;
  const los = state.los;
  const holdY = los + SCREEN.hold;
  if (mayTurn && t > R.turnAt) {
    const ux = R.turned ? R.upX : inside(g.x + R.side * SCREEN.upOut);
    const uy = R.turned ? R.upY : Math.min(los + SCREEN.upTo, END_LINE_OPP - 2);
    g.status = "route";
    g.faceTarget = null;
    steer(g, ux, uy, dt, { arrive: true, speedFrac: SCREEN.upPace, brakeScale: 0.75 });
    return;
  }
  if (t < route.delay + (r.releaseDelay || 0)) {
    brake(g, dt);
    return;
  }
  const pts = route.pts;
  if (g.idx < pts.length) {
    const wp = pts[g.idx];
    const last = g.idx === pts.length - 1;
    steer(g, wp.x, wp.y, dt, { arrive: last, speedFrac: last && R.bubble ? 0.8 : 1, brakeScale: 0.75 });
    const d = hypot(wp.x - g.x, wp.y - g.y);
    const past = (g.x - wp.x) * R.side > 0 && Math.abs(g.y - wp.y) < 1.5;
    if (d < (last ? 0.5 : 0.8) || past) {
      g.idx += 1;
      if (last) g.status = "settled";
    }
    return;
  }
  // At his spot he keeps working outward, behind the line, until the room runs out.
  g.status = "settled";
  const out = inside(R.holdX + R.side * SCREEN.slide);
  steer(g, out, holdY, dt, { arrive: true, speedFrac: SCREEN.slidePace, brakeScale: 0.75 });
}

const rulesFor = (state, r) => (state.screen && state.screen.rules && state.screen.rules.id === r.id ? state.screen.rules : null);

// Whether he may work upfield now: not while a throw pressed on time is coming.
function mayTurn(state, R) {
  if (state.phase === "air") return !R.safe;
  const q = state.throwQueue;
  return !(q && q.id === R.id && q.t0 <= R.turnAt);
}

// The screen man's step. True when this module moved him.
export function screenManStep(state, r, dt) {
  const R = rulesFor(state, r);
  if (!R) return false;
  const turn = mayTurn(state, R);
  // Once upfield, a scramble drill takes him as it takes any receiver.
  if (R.turned && state.scramble && state.t - state.scramble.t0 > 0.3) return false;
  if (turn && !R.turned && state.t > R.turnAt) {
    R.turned = true;
    R.upX = inside(r.x + R.side * SCREEN.upOut);
    R.upY = Math.min(state.los + SCREEN.upTo, END_LINE_OPP - 2);
    r.route.idx = r.route.pts.length;
    if (state.scramble && state.t - state.scramble.t0 > 0.3) return false;
  }
  const g = r;
  g.idx = r.route.idx;
  r.faceTarget = null;
  move(state, r, g, state.t, dt, turn);
  r.route.idx = g.idx;
  // Working for the ball at his spot, he shows the quarterback his numbers.
  if (speedOf(r) < 3 && state.t >= r.route.delay + (r.releaseDelay || 0) && (r.status === "settled" || R.turned)) r.faceTarget = { x: state.qb.x, y: state.qb.y };
  return true;
}

// Where the screen man will be `T` seconds on, or null when the usual
// prediction holds.
export function screenManAhead(state, r, T, thrown) {
  const R = rulesFor(state, r);
  if (!R) return null;
  if (R.turned && state.scramble && state.t - state.scramble.t0 > 0.3) return null;
  const turn = thrown ? !R.safe : true;
  if (thrown && R.safe && R.turned) return { x: r.x, y: Math.min(r.y, state.los + SCREEN.hold) };
  const g = ghost(r);
  const dt = 1 / 60;
  for (let t = 0; t < T - 1e-9; t += dt) {
    const h = Math.min(dt, T - t);
    move(state, r, g, state.t + t + h, h, turn);
    g.x += g.vx * h;
    g.y += g.vy * h;
  }
  return { x: clamp(g.x, 0.5, FIELD_WIDTH - 0.5), y: g.y };
}

// ---------------------------------------------------------------- the throw

// Whether a throw to `id` pressed at `t` is protected.
export function onTimeScreen(state, id, t) {
  const R = state.screen && state.screen.rules;
  return !!R && R.id === id && t <= R.turnAt;
}

// Marks the coming throw. Returns the deepest the ball may come down, or null.
export function screenThrow(state, id, safe) {
  const R = state.screen && state.screen.rules;
  if (!R) return null;
  R.safe = !!safe && id === R.id;
  return R.safe ? state.los + SCREEN.ceiling : null;
}

// ---------------------------------------------------------------- contact

// Records contact by blocking receivers before the pass arrives.
export function screenContact(state) {
  const sc = state.screen;
  const R = sc.rules;
  for (const id of sc.stalk) {
    const b = state.byId[id];
    const sb = b && b.screenBlock;
    if (!sb) continue;
    let d = sb.engaged ? state.byId[sb.engaged] : null;
    if (d && !(d.blockedUntil > state.t)) d = null;
    if (!d) {
      // Hands on a man count whether or not the block held.
      let best = SCREEN.touch;
      for (const o of state.defense) {
        if (o.down > 0 || (o.rush && o.rush.phase !== "dropped")) continue;
        const gap = hypot(o.x - b.x, o.y - b.y);
        if (gap < best) {
          best = gap;
          d = o;
        }
      }
    } else if (hypot(d.x - b.x, d.y - b.y) > SCREEN.touch + 0.5) d = null;
    if (!d) continue;
    const x = (b.x + d.x) / 2;
    const y = (b.y + d.y) / 2;
    const depth = y - state.los;
    const was = R.contacts[id];
    if (was && state.t - was.t <= SCREEN.recent && was.depth > depth) {
      was.last = state.t;
      continue;
    }
    R.contacts[id] = { by: id, on: d.id, x, y, depth, t: state.t, last: state.t };
  }
}

// ---------------------------------------------------------------- the call

const ramp = (v, from, to) => (v <= from ? 0 : v >= to ? 1 : lerp(SCREEN.floor, 1, (v - from) / (to - from)));

// The chance officials flag a screen caught `pass` yards beyond the line
// with a receiver's contact `contact` yards beyond it.
export function foulRisk(pass, contact) {
  if (!(pass > 0) || !(contact > SCREEN.legalContact)) return 0;
  return ramp(pass, 0, SCREEN.clearPass) * ramp(contact, SCREEN.legalContact, SCREEN.clearContact);
}
export const foulZone = (risk) => (risk <= 0 ? "legal" : risk >= 1 ? "clear" : "grey");

// The block that matters most for a pass arriving at `at`.
function worstBlock(state, at, pass, since) {
  const R = state.screen.rules;
  let worst = null;
  let risk = 0;
  for (const id of state.screen.stalk) {
    const c = R.contacts[id];
    if (!c || c.last < since || hypot(c.x - at.x, c.y - at.y) > SCREEN.near) continue;
    const k = foulRisk(pass, c.depth);
    if (!worst || k > risk || (k === risk && c.depth > worst.depth)) {
      worst = c;
      risk = k;
    }
  }
  return { block: worst, risk };
}

// What throwing to the screen man now would risk, for a live cue:
// { risk, zone } or null when this snap has no such rule.
export function screenRiskNow(state, at) {
  const R = state.screen && state.screen.rules;
  if (!R) return null;
  if (state.t <= R.turnAt) return { risk: 0, zone: "legal" };
  const spot = at || state.byId[R.id];
  const { risk } = worstBlock(state, spot, spot.y - state.los, state.t - SCREEN.recent);
  return { risk, zone: foulZone(risk) };
}

// Yards the foul costs from `los`: ten, or half the distance inside its own 20.
export function foulYards(los) {
  const at = Math.round(los);
  return at < SCREEN.penalty * 2 ? Math.max(0, Math.floor(at / 2)) : SCREEN.penalty;
}

// Judges the pass as it arrives. `caught`: whether it was completed.
// Keeps the judgment on state.throwInfo.screen and returns it.
export function judgeScreen(state, caught, catcherId) {
  const R = state.screen && state.screen.rules;
  const ti = state.throwInfo;
  if (!R || !ti || ti.throwaway) return null;
  if (ti.screen) return ti.screen;
  const b = state.ball;
  const pass = b.target.y - state.los;
  const { block, risk } = R.safe ? { block: null, risk: 0 } : worstBlock(state, b.target, pass, ti.t - SCREEN.recent);
  const zone = foulZone(risk);
  const which = state.setup.throwSeed !== undefined ? state.setup.throwSeed : Math.round(ti.t * 60);
  const roll = createRng(`${state.setup.seed ?? 1}:flag:${which}`).next();
  R.flag = !!caught && risk > 0 && roll < risk;
  ti.screen = {
    safe: R.safe,
    pass: round1(pass),
    contact: block ? round1(block.depth) : null,
    by: block ? block.by : null,
    on: block ? block.on : null,
    risk: Math.round(risk * 100) / 100,
    zone,
    caught: !!caught,
    catcher: caught ? catcherId : null,
    flag: R.flag,
    outcome: R.flag ? "flag" : "none", // "flag" | "accepted" | "declined" | "none"
    yards: foulYards(state.los),
  };
  R.call = ti.screen;
  return ti.screen;
}

// Whether the defense takes the play over the penalty.
export function declines(state, result, cost) {
  if (result.td) return false;
  if (result.yards <= -cost) return true;
  return state.down >= 4 && result.yards < state.togo;
}

// The result once the flag is enforced or declined.
export function enforceScreen(state, result) {
  const R = state.screen && state.screen.rules;
  if (!R || !R.flag || result.kind !== "complete") return result;
  const call = R.call;
  if (declines(state, result, call.yards)) {
    call.outcome = "declined";
    return { ...result, declined: true };
  }
  call.outcome = "accepted";
  const was = { ...result, yards: round1(result.yards) };
  return {
    kind: "penalty",
    why: FOUL,
    yards: -call.yards,
    by: call.by,
    catcher: result.catcher,
    note: SCREEN_WORDS.note(call.yards),
    penalty: { foul: FOUL, yards: call.yards, by: call.by, on: call.on, pass: call.pass, contact: call.contact, zone: call.zone },
    calledBack: was,
  };
}

// ---------------------------------------------------------------- words

const yd = (n) => `${n} ${n === 1 ? "yard" : "yards"}`;
// Whole yards for the words: never 0 past the line, never 1 for illegal contact.
export const passWords = (pass) => Math.max(1, Math.round(pass));
export const contactWords = (contact) => Math.max(2, Math.round(contact));

// Every sentence this rule adds. One predicate each (screenFeedback).
export const SCREEN_WORDS = {
  note: (n) => `Offensive pass interference: ${yd(n)}, replay the down.`,
  // The grade's reason.
  whyClear: "Threw the screen past the line with receivers blocking downfield.",
  whyGrey: "Risked a flag: threw the screen past the line with receivers blocking.",
  // What happened.
  accepted: (n) => `Flag: offensive pass interference. The catch doesn't count and it costs ${yd(n)}.`,
  calledBack: (n) => `A ${n}-yard gain came back.`,
  calledBackTd: "The touchdown came back.",
  declined: "Flag: offensive pass interference, declined. The result of the play stands.",
  noFlag: "No flag on that one, but it was a close call.",
  notCaught: "No flag on the incompletion, but that throw risked one.",
  // The facts.
  caught: (who, n) => `${who} caught it ${yd(n)} past the line.`,
  thrown: (who, n) => `The throw to ${who} came down ${yd(n)} past the line.`,
  blocked: (who, n) => `${who} was blocking ${yd(n)} downfield before the ball arrived.`,
  // The coaching.
  coach: "Get the screen out while he's still behind the line.",
  coachAway: "Once he's past the line with blockers out, throw it away.",
  coachRun: "Once he's past the line with blockers out, throw it away or run.",
  rule: "Receivers can block more than a yard downfield only while the pass is caught behind the line.",
};

// The grade's reason and cap for a judged throw, or null.
export function screenCap(call) {
  if (!call || call.zone === "legal") return null;
  return call.zone === "clear" ? { cap: SCREEN.clearCap, why: SCREEN_WORDS.whyClear } : { cap: SCREEN.greyCap, why: SCREEN_WORDS.whyGrey };
}

// The notes for a judged throw. `r` is the snap's result.
export function screenFeedback(state, call, r) {
  if (!call || call.zone === "legal" || r.kind === "int") return [];
  const W = SCREEN_WORDS;
  const name = (id) => (state.byId[id] ? state.byId[id].label : "The receiver");
  const out = [];
  if (call.outcome === "accepted") {
    out.push(W.accepted(call.yards));
    const was = r.calledBack;
    if (was && was.td) out.push(W.calledBackTd);
    else if (was && Math.round(was.yards) >= 1) out.push(W.calledBack(Math.round(was.yards)));
  } else if (call.outcome === "declined") out.push(W.declined);
  else if (call.caught) out.push(W.noFlag);
  else out.push(W.notCaught);
  const who = name(call.catcher || state.throwInfo.targetId);
  out.push(call.caught ? W.caught(who, passWords(call.pass)) : W.thrown(who, passWords(call.pass)));
  out.push(W.blocked(name(call.by), contactWords(call.contact)));
  out.push(W.coach);
  out.push(state.setup.scramble ? W.coachRun : W.coachAway);
  out.push(W.rule);
  return out;
}
