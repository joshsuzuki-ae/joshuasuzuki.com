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
// Called screens take it, and so does a screen inside another play: an RPO's
// bubble, the shovel option, and a bubble or screen, or a shovel or swing
// with receivers blocking for it, on a tagged or custom play (`screenOption`).
//
// The foul follows NFL Rule 8-5: pass interference applies only to a forward
// pass that crosses the line of scrimmage, and contact by an offensive player
// more than one yard beyond the line, from the time of the snap until the
// pass arrives, is a foul. Near either edge officials judge it: the chance of
// a flag rises over the first yards the pass goes past the line and the
// first yards the contact goes past the legal one.
import { createRng } from "./rng.js";
import { clamp, lerp } from "./geom.js";
import { FIELD_WIDTH, END_LINE_OPP } from "./field.js";
import { oldSteer as steer, oldBrake as brake, speedOf, integrate, oldLegs } from "./players.js";
import { hypot } from "./math.js";
import { LATE } from "./read-ladder.js";
import { noThrowaway } from "./clock-grade.js";
import { ROUTES } from "./routes.js";
import { SCREEN_PLAY, screenStart, screenPace, feetTo, bendTo, throughAt, runsScreenRoute, screenRouteStep, meetScreen, screenOut } from "./screen-play.js";
import { firstRelease } from "./play-clock.js";
import { clearAim } from "./screen-space.js";

export const SCREEN = {
  // The deepest a protected throw may come down (yards from the line).
  ceiling: -0.3,
  // Seconds past his first moment the key may time a screen thrown off a delay.
  keyRoom: 0.25,
  // Seconds past the drop's set the key may time a bubble.
  bubbleRoom: 0.42,
  // The bubble's pace into his spot.
  bubblePace: 0.8,
  // His pace while he slides along behind the line, and how far he slides.
  slidePace: 0.5,
  slide: 5,
  // Over the last `ease` seconds before `turnAt` he eases up toward the line.
  ease: 0.4,
  easeTo: -0.6,
  // After `turnAt`: where he works up to, and how hard. A bubble man bends
  // back inside, away from the corner who came down for him.
  upTo: 5,
  upOut: 2.5,
  upPace: 0.65,
  bubbleUpOut: -2,
  bubbleUpPace: 0.8,
  // The most a late throw leads him upfield, so the ball comes down near
  // where the quarterback saw him.
  upLead: 1.3,
  // The most a late throw's scatter moves it up or down the field.
  band: 0.5,
  // The speed he turns upfield with out of a catch behind the line.
  carry: { bubble: 5.5, rb: 0, te: 4.5, shovel: 4.5, swing: 4.5 },
  // On an option: how near his spot a receiver on that side turns to block
  // once it's thrown, how near a defender that receiver takes while the ball
  // is in the air, how long past the mesh a spare screen man waits, and how
  // soon defenders come down for a thrown bubble.
  joinReach: 14,
  joinTake: 6,
  spareRoom: 0.25,
  optionRally: 0.25,
  // A late throw on an option: who blocks whom before it arrives is settled
  // when it is pressed (`lateBlocks`). `near`: yards from the catch; `deep`:
  // the deepest the contact may be; `reach`: yards between the two. The
  // play's own blockers and spare screen men range farther. `margin`:
  // seconds before the ball arrives that they should meet.
  late: { near: 10, deep: 11, reach: 4.5, margin: 0.1 },
  lateOwn: { near: 14, deep: 12, reach: 5, margin: 0.1 },
  lateStalk: { near: 16, deep: 12, reach: 5, margin: 0.04 },
  lateMin: 1.4, // the shallowest contact planned
  lateMax: 3, // the most blocks planned
  lateSlack: 1.5, // yards a planned pair may drift past those limits and stay
  lateDwell: 0.35, // seconds a new pair is given twice that
  lateEffort: 1.25, // their effort closing, over their usual
  latePush: 1.6, // and when they are behind
  lateGive: 0.45, // the defender's share of the closing when the blocker is in his way
  lateGiveBack: 0.25, // and when he isn't
  lateCarry: 0.5, // share of their common pace kept
  lateGrace: 0.6, // yards short of contact still taken as the ball arrives
  // The rule.
  legalContact: 1, // contact this far beyond the line or less is legal
  clearContact: 2.5, // from here the contact is plainly a foul
  clearPass: 2, // a pass caught this far beyond the line plainly crossed it
  floor: 0.25, // the chance just past either edge
  near: 18, // yards from the catch within which a block counts
  recent: 1.5, // seconds before the release that contact still counts
  touch: 1.3, // yards between a blocker and a defender that count as contact
  coming: 4, // yards between them at which the live cue expects contact
  penalty: 10,
  // The most a throw that risks the foul can grade.
  greyCap: -0.5,
  clearCap: -1,
};

export const FOUL = "offensive pass interference";
export const screenRulesOn = (state) => !!(state && state.setup && state.setup.screenRules);
export const isScreenRoute = (key) => key === "bubble" || key === "screen";
// Short throws behind the line that play as screens when receivers block for them.
const isOptionRoute = (key, blocked) => isScreenRoute(key) || (blocked && (key === "shovel" || key === "swing"));

// The screen men on a play that isn't a called screen (an RPO's bubble, the
// shovel option, a tagged or custom screen): `men` in the progression's
// order, and `spare` those it leaves out, who block for the others. `all`: [{ id, key }]; `order`: ids
// in the progression's order. Reads the same before the snap and after it.
export function optionMen(all, order) {
  const blocked = all.some((m) => m.key === "stalk");
  const ids = all.filter((m) => isOptionRoute(m.key, blocked)).map((m) => m.id);
  return { men: order.filter((id) => ids.includes(id)), spare: ids.filter((id) => !order.includes(id)) };
}

// The same for a snap's state, before the snap or after: { id, men, spare,
// blocks } or null. `play` is the called play's definition.
export function screenOption(state, play) {
  if (!screenRulesOn(state) || !play || play.family === "screen" || play.family === "run" || !state.reads || !state.offense) return null;
  if (state.drop && (state.drop.run || state.drop.option)) return null;
  const all = state.offense.filter((p) => p.pos !== "OL" && p.pos !== "QB" && ROUTES[p.routeKey]).map((p) => ({ id: p.id, key: p.routeKey }));
  const { men, spare } = optionMen(all, state.reads.map((r) => r.id));
  return men.length ? { id: men[0], men, spare, blocks: all.filter((m) => m.key === "stalk").map((m) => m.id) } : null;
}

// Whether the first read of a called screen takes the rule. (Stock screens
// run a bubble or a screen; a custom one may run a swing or a shovel.)
export const calledScreenMan = (key) => isOptionRoute(key, true);

const EDGE = 3;
const STEP = 1 / 60;
const inside = (x) => clamp(x, EDGE, FIELD_WIDTH - EDGE);
const round1 = (v) => Math.round(v * 10) / 10;
const rulesOf = (state) => (state.screen && state.screen.rules) || null;
// The rules for man `id`. An option with several screen men keeps one set
// for each in `state.screen.men`.
export const screenRulesFor = (state, id) => {
  const R = rulesOf(state);
  if (!R || R.id === id) return R;
  return (state.screen.men && state.screen.men[id]) || null;
};
const rulesFor = (state, r) => screenRulesFor(state, r.id);

// Whether `p` is a spare screen man on an option, whose job is to block.
// Reads the same before the snap and after it.
export function spareScreenMan(state, p, play) {
  if (!screenRulesOn(state) || !p) return false;
  if (state.screen) return !!(state.screen.men && state.screen.men[p.id] && state.screen.men[p.id].spare);
  if (state.phase !== "presnap" || !isOptionRoute(p.routeKey, true)) return false;
  const o = screenOption(state, play);
  return !!o && o.spare.includes(p.id);
}

const drilling = (state) => !!state.scramble && state.t - state.scramble.t0 > 0.3;

// ---------------------------------------------------------------- the route

// Sets up the screen man's movement. `state.screen` is already made and his
// route is the legal one (routes.js).
// (`spare`: a screen man outside the progression, whose job is to block.)
export function startScreenRules(state, r, side = state.screen.side, spare = false) {
  const sc = state.screen;
  const pts = r.route.pts;
  const end = pts[pts.length - 1];
  const bubble = r.route.key === "bubble";
  const key = r.route.key;
  const R = {
    id: r.id,
    side,
    bubble,
    kind: bubble ? "bubble" : key === "shovel" || key === "swing" ? key : r.pos === "RB" || r.pos === "FB" ? "rb" : "te",
    readyAt: 0,
    lastKey: 0,
    turnAt: Infinity,
    turned: false,
    holdX: end.x,
    holdY: end.y,
    upX: 0,
    upY: 0,
    safe: false, // the throw in the air was pressed on time
    contacts: {}, // blocker id -> the deepest contact he made lately, then the one judged
    trail: {}, // blocker id -> his contacts lately, a record for each tenth of a second
    call: null,
    flag: false,
  };
  if (sc.men) sc.men[r.id] = R;
  if (!sc.men || !sc.rules) sc.rules = R;
  if (spare) R.spare = true;
  r.route.legal = true;
  if (sc.kind) R.body = true;
  // When he can first be thrown to, run ahead through the same steps.
  const drop = state.drop;
  const qb = state.formDef && state.formDef.qb;
  const first = Math.max(drop.setTime - 0.2, R.body ? firstRelease(qb) : qb === "center" ? 0.6 : 0.42);
  if (key === "screen") R.readyAt = readyTime(state, r);
  const lastBeat = drop.setTime + (drop.hitches || 0) * (drop.beat || 0);
  R.lastKey = key !== "screen" ? Math.max(lastBeat, drop.setTime + SCREEN.bubbleRoom) : Math.max(first, R.readyAt, Math.min(drop.setTime, R.readyAt + 0.3)) + SCREEN.keyRoom;
  // (The shovel's flip comes at a fixed moment after the ride.)
  if (drop.shovel) R.lastKey = Math.max(R.lastKey, drop.shovel);
  // Through the end of the time the latest such moment keeps its worth.
  R.turnAt = R.lastKey + state.knobs.rhythmWidth + LATE + 0.02;
  // (A spare man on an RPO goes upfield to block soon after the mesh.)
  if (spare && drop.rpo) R.turnAt = Math.min(R.turnAt, drop.mesh + SCREEN.spareRoom);
  return R;
}

// A copy of the man to run ahead.
const ghost = (r, body) => ({ x: r.x, y: r.y, vx: r.vx, vy: r.vy, facing: r.facing, faceTarget: null, attrs: body ? r.attrs : oldLegs(r), fatigue: r.fatigue, held: 1, down: r.down || 0, side: r.side, route: { idx: r.route.idx }, status: r.status, up: null });

function readyTime(state, r) {
  const body = rulesFor(state, r).body;
  const g = ghost(r, body);
  let t = 0;
  while (t < 4 && !(body ? screenOut(r.route, g.route.idx, g.x, g.y) : g.route.idx >= 1)) {
    t += STEP;
    move(state, r, g, t, STEP, false);
    integrate(g, STEP);
  }
  return t;
}

const upSpot = (state, R, x) => ({ x: inside(x + R.side * (R.bubble ? SCREEN.bubbleUpOut : SCREEN.upOut)), y: Math.min(state.los + SCREEN.upTo, END_LINE_OPP - 2) });

// The same step on the measured body (screen-play.js).
const AIM = { x: 0, y: 0 };
function moveBody(state, R, r, g, t, dt, mayTurn) {
  const K = SCREEN_PLAY;
  const route = r.route;
  g.faceTarget = null;
  const look = () => (g.faceTarget = { x: state.qb.x, y: state.qb.y });
  if (mayTurn && t > R.turnAt) {
    if (!g.up) g.up = R.turned ? { x: R.upX, y: R.upY } : upSpot(state, R, g.x);
    g.status = "route";
    feetTo(g, g.up.x, g.up.y, R.bubble || R.kind === "shovel" ? K.bubbleUp : K.up, 0, dt, K.upRate);
    if (speedOf(g) < 3) look();
    return;
  }
  if (t < screenStart(r)) {
    feetTo(g, g.x, g.y, 0, 0, dt);
    return;
  }
  const pts = route.pts;
  const i = g.route.idx;
  const eased = clamp(1 - (R.turnAt - t) / K.ease, 0, 1);
  const holdY = lerp(R.holdY, Math.max(R.holdY, state.los + K.easeTo), eased);
  if (i < pts.length) {
    const wp = pts[i];
    const last = i === pts.length - 1;
    const past = (g.x - wp.x) * R.side > 0 && Math.abs(g.y - wp.y) < 1.5;
    if (last) {
      // Through his spot and on along the line.
      feetTo(g, inside(R.holdX + R.side * SCREEN.slide * 0.5), holdY, screenPace(r, i, g), K.slide, dt);
      if (hypot(wp.x - g.x, wp.y - g.y) < 0.8 || past) {
        g.route.idx = i + 1;
        g.status = "settled";
      }
    } else {
      bendTo(pts, i, g.x, g.y, AIM);
      if (route.clear) clearAim(route, i, g.x, g.y, AIM);
      feetTo(g, AIM.x, AIM.y, screenPace(r, i, g), K.through, dt);
      if (throughAt(pts, i, g.x, g.y) || past) g.route.idx = i + 1;
    }
    if (!R.bubble && screenOut(route, i, g.x, g.y) && speedOf(g) < 4.5) look();
    return;
  }
  g.status = "settled";
  feetTo(g, inside(R.holdX + R.side * SCREEN.slide), holdY, K.slide + eased * 1.5, eased * 1.5, dt);
  if (speedOf(g) < 4.5) look();
}

// A screen man's or stalk blocker's step on the measured body. False when
// the earlier legs have him (the scramble drill, an option's late block).
export function screenLegs(state, r, dt) {
  if (!r.route) return false;
  const R = r.route.legal ? rulesFor(state, r) : null;
  if (R ? !R.body : !runsScreenRoute(state, r)) return false;
  if (r.contact) {
    r.contact = null;
    r.held = 1;
  }
  if (r.screenBlock && state.t >= 0.3) return true;
  if (r.status === "blocking") return false;
  const b = state.ball;
  const step = () => (R ? screenManStep(state, r, dt) : (screenRouteStep(state, r, dt), true));
  if (state.phase === "air" && b.targetId === r.id && !b.throwaway) {
    const to = b.short && b.short.beaten ? b.short : b.target; // (ball.js meetSpot)
    return meetScreen(state, r, clamp(to.x, 0.4, FIELD_WIDTH - 0.4), Math.min(to.y, END_LINE_OPP - 0.4), dt) || step();
  }
  if (!R && drilling(state)) return false;
  return step();
}

// One step of the screen man `g`: the man himself, or a copy run ahead.
function move(state, r, g, t, dt, mayTurn) {
  const R = rulesFor(state, r);
  if (R.body) return moveBody(state, R, r, g, t, dt, mayTurn);
  const route = r.route;
  g.faceTarget = null;
  if (mayTurn && t > R.turnAt) {
    if (!g.up) g.up = R.turned ? { x: R.upX, y: R.upY } : upSpot(state, R, g.x);
    g.status = "route";
    steer(g, g.up.x, g.up.y, dt, { arrive: true, speedFrac: R.bubble || R.kind === "shovel" ? SCREEN.bubbleUpPace : SCREEN.upPace, brakeScale: 0.75 });
    if (speedOf(g) < 3) g.faceTarget = { x: state.qb.x, y: state.qb.y };
    return;
  }
  if (t < route.delay + (r.releaseDelay || 0)) {
    brake(g, dt);
    return;
  }
  const pts = route.pts;
  const i = g.route.idx;
  if (i < pts.length) {
    const wp = pts[i];
    const last = i === pts.length - 1;
    steer(g, wp.x, wp.y, dt, { arrive: last, speedFrac: last && R.bubble ? SCREEN.bubblePace : 1, brakeScale: 0.75 });
    const past = (g.x - wp.x) * R.side > 0 && Math.abs(g.y - wp.y) < 1.5;
    if (hypot(wp.x - g.x, wp.y - g.y) < (last ? 0.5 : 0.8) || past) {
      g.route.idx = i + 1;
      if (last) g.status = "settled";
    }
    return;
  }
  // At his spot he keeps working outward behind the line.
  g.status = "settled";
  const eased = clamp(1 - (R.turnAt - t) / SCREEN.ease, 0, 1);
  steer(g, inside(R.holdX + R.side * SCREEN.slide), lerp(R.holdY, Math.max(R.holdY, state.los + SCREEN.easeTo), eased), dt, { arrive: true, speedFrac: SCREEN.slidePace, brakeScale: 0.75 });
  // Working for the ball, he shows the quarterback his numbers.
  if (speedOf(g) < 3) g.faceTarget = { x: state.qb.x, y: state.qb.y };
}

// Whether he may work upfield now: not while a throw pressed on time is coming.
function mayTurn(state, R) {
  if (state.phase === "air") return !R.safe;
  const q = state.throwQueue;
  return !(q && q.id === R.id && q.t0 <= R.turnAt);
}

// The screen man's step. False when the usual scramble drill has him.
export function screenManStep(state, r, dt) {
  const R = rulesFor(state, r);
  if (!R) return false;
  const turn = mayTurn(state, R);
  if (turn && !R.turned && state.t > R.turnAt) {
    const up = upSpot(state, R, r.x);
    Object.assign(R, { turned: true, upX: up.x, upY: up.y });
    r.route.idx = r.route.pts.length;
    r.status = "route";
  }
  // Once upfield, a scramble drill takes him as it takes any receiver.
  if (R.turned && drilling(state)) return false;
  const g = ghost(r, R.body);
  if (R.body) g.kin = r.kin;
  move(state, r, g, state.t, dt, turn);
  r.vx = g.vx;
  r.vy = g.vy;
  r.down = g.down;
  r.faceTarget = g.faceTarget;
  r.status = g.status;
  r.route.idx = g.route.idx;
  return true;
}

// Where the screen man will be `T` seconds on, or null when the usual
// prediction holds. `thrown`: for a throw pressed now.
export function screenManAhead(state, r, T, thrown) {
  const R = rulesFor(state, r);
  if (!R) return null;
  const held = thrown && (state.t <= R.turnAt || R.safe);
  if (R.turned && held) return { x: r.x, y: Math.min(r.y, R.holdY) };
  if (R.turned && drilling(state)) return null;
  const g = ghost(r, R.body);
  for (let t = 0; t < T - 1e-9; t += STEP) {
    const h = Math.min(STEP, T - t);
    move(state, r, g, state.t + t + h, h, !held);
    integrate(g, h);
  }
  const at = { x: clamp(g.x, 0.5, FIELD_WIDTH - 0.5), y: g.y };
  if (R.body && thrown && !held) return { x: at.x, y: Math.min(at.y, r.y + SCREEN_PLAY.upLead) };
  return thrown && !held ? screenLead(r, at) : at;
}

// A late throw's aim at `at`, led no more than `upLead` upfield of him.
export const screenLead = (r, at) => ({ x: at.x, y: Math.min(at.y, r.y + SCREEN.upLead) });

// Caught behind the line, he takes the ball already turning upfield.
export function screenCarry(state, r) {
  const R = rulesFor(state, r);
  if (!R || r.y > state.los || r.route.idx < 1 || (r.carry && r.carry.screen)) return false;
  const carry = SCREEN.carry[R.kind];
  if (!carry) return false;
  const v = Math.max(speedOf(r), carry);
  r.vx = R.side * v * 0.5;
  r.vy = v * 0.85;
  return true;
}

// ---------------------------------------------------------------- the throw

// Whether a throw to `id` pressed at `t` is protected.
export function onTimeScreen(state, id, t) {
  const R = screenRulesFor(state, id);
  return !!R && t <= R.turnAt;
}

// Marks the throw being made. Returns the deepest the ball may come down, or null.
export function screenThrow(state, id, safe) {
  const R = rulesOf(state);
  if (!R) return null;
  R.safe = !!safe && id === R.id;
  return R.safe ? state.los + SCREEN.ceiling : null;
}

// The depths a later throw to him may come down at: near where it was aimed
// and on the same side of the line, so his timing decides the call and the
// scatter of the ball alone never draws a flag. Null for any other throw.
export function screenBand(state, id, aim) {
  if (!screenRulesFor(state, id)) return null;
  const lo = aim.y - SCREEN.band;
  const hi = aim.y + SCREEN.band;
  return aim.y > state.los ? { minY: Math.max(lo, state.los + 0.1), maxY: Math.max(hi, state.los + 0.1) } : { minY: lo, maxY: Math.min(hi, state.los - 0.1) };
}

// ---------------------------------------------------------------- contact

// Records contact by blocking receivers before the pass arrives.
export function screenContact(state) {
  const sc = state.screen;
  const R = sc.rules;
  if (state.t < 0.3) return;
  for (const id of sc.stalk) {
    const b = state.byId[id];
    const sb = b && b.screenBlock;
    if (!sb) continue;
    if (sc.late) {
      // A planned block counts once, where the two met.
      const o = sb.engaged && state.byId[sb.engaged];
      if (o && !R.trail[id]) {
        const x = (b.x + o.x) / 2;
        const y = (b.y + o.y) / 2;
        const c = { by: id, on: o.id, x, y, depth: y - state.los, t: state.t, last: state.t };
        R.trail[id] = [c];
        R.contacts[id] = c;
      }
      continue;
    }
    let d = sb.engaged ? state.byId[sb.engaged] : null;
    if (d && (!(d.blockedUntil > state.t) || hypot(d.x - b.x, d.y - b.y) > SCREEN.touch + 0.7)) d = null;
    if (!d) {
      // Hands on a man count whether or not the block held.
      let best = SCREEN.touch;
      for (const o of state.defense) {
        if (o.down > 0 || o.pos === "DL" || o.pos === "EDGE" || (o.rush && o.rush.phase !== "dropped")) continue;
        const gap = hypot(o.x - b.x, o.y - b.y);
        if (gap < best) {
          best = gap;
          d = o;
        }
      }
    }
    if (!d) continue;
    const x = (b.x + d.x) / 2;
    const y = (b.y + d.y) / 2;
    const depth = y - state.los;
    const since = (state.phase === "air" && state.throwInfo ? state.throwInfo.t : state.t) - SCREEN.recent;
    const trail = (R.trail[id] || []).filter((c) => c.t >= since);
    const end = trail[trail.length - 1];
    if (end && end.on === d.id && state.t - end.t < 0.1) {
      end.last = state.t;
      if (depth > end.depth) Object.assign(end, { x, y, depth });
    } else trail.push({ by: id, on: d.id, x, y, depth, t: state.t, last: state.t });
    R.trail[id] = trail;
    R.contacts[id] = trail.reduce((m, c) => (c.depth >= m.depth ? c : m));
  }
}

// ---------------------------------------------------------------- the call

const ramp = (v, from, to) => (v >= to ? 1 : lerp(SCREEN.floor, 1, (v - from) / (to - from)));

// The chance officials flag a screen caught `pass` yards beyond the line
// with a receiver's contact `contact` yards beyond it.
export function foulRisk(pass, contact) {
  if (!(pass > 0) || !(contact > SCREEN.legalContact)) return 0;
  return Math.min(ramp(pass, 0, SCREEN.clearPass), ramp(contact, SCREEN.legalContact, SCREEN.clearContact));
}
export const foulZone = (risk) => (risk <= 0 ? "legal" : risk >= 1 ? "clear" : "grey");

// The block that matters most for a pass arriving at `at`.
function worstBlock(state, at, since, coming = []) {
  const R = rulesOf(state);
  const pass = at.y - state.los;
  // Of two blocks alike, the deeper; on an option, the one nearer the catch.
  const nearer = !!state.screen.option;
  const before = (c, was) => (nearer ? hypot(c.x - at.x, c.y - at.y) < hypot(was.x - at.x, was.y - at.y) : c.depth > was.depth);
  let block = null;
  let risk = 0;
  const weigh = (c) => {
    if (c.t < since || hypot(c.x - at.x, c.y - at.y) > SCREEN.near) return;
    const k = foulRisk(pass, c.depth);
    if (!block || k > risk || (k === risk && before(c, block))) {
      block = c;
      risk = k;
    }
  };
  for (const id of state.screen.stalk) for (const c of R.trail[id] || []) weigh(c);
  for (const c of coming) weigh(c);
  return { block, risk };
}

// Contact likely before a throw pressed now arrives: blockers about to reach
// a defender.
function comingBlocks(state) {
  const out = [];
  for (const id of state.screen.stalk) {
    const b = state.byId[id];
    if (!b || !b.screenBlock) continue;
    for (const o of state.defense) {
      if (o.down > 0 || o.pos === "DL" || o.pos === "EDGE" || (o.rush && o.rush.phase !== "dropped")) continue;
      if (hypot(o.x - b.x, o.y - b.y) > SCREEN.coming) continue;
      const y = (b.y + o.y) / 2;
      out.push({ by: id, on: o.id, x: (b.x + o.x) / 2, y, depth: y - state.los, t: state.t, last: state.t });
    }
  }
  return out;
}

// What a throw arriving at `at` would risk now: { risk, zone }.
export function screenRiskNow(state, at) {
  const R = rulesOf(state);
  if (!R) return null;
  if (state.t <= R.turnAt) return { risk: 0, zone: "legal" };
  const { risk } = worstBlock(state, at || state.byId[R.id], state.t - SCREEN.recent, comingBlocks(state));
  return { risk, zone: foulZone(risk) };
}

// ---------------------------------------------------------------- late blocks on an option

// Nobody blocks for an option's screen man before the throw, so who will
// block whom while a late one is in the air is settled beforehand. The live
// cue reads that plan, the press fixes it, and the pairs carry it out from
// the press on. Everyone else runs his route until the catch.

const takeable = (state, o) => !(o.down > 0) && o.pos !== "DL" && o.pos !== "EDGE" && (!o.rush || o.rush.phase === "dropped") && !(o.ai && o.ai.rushConvert && !o.rush) && !(o.blockedUntil > state.t);
const ownBlocker = (state, b) => !!b.route.stalk || !!(state.screen.men[b.id] && state.screen.men[b.id].spare);
const body = (p) => ({ x: p.x, y: p.y, vx: p.vx, vy: p.vy, attrs: oldLegs(p) });

function drive(p, wx, wy, dt, effort) {
  let dvx = wx - p.vx;
  let dvy = wy - p.vy;
  const dv = hypot(dvx, dvy);
  if (dv < 1e-9) return;
  const sp = hypot(p.vx, p.vy);
  const want = hypot(wx, wy);
  const up = sp < 0.5 || (want > sp && (p.vx * wx + p.vy * wy) / (sp * want) > 0.85);
  const max = (up ? oldLegs(p).accel : oldLegs(p).decel) * effort * dt;
  if (dv > max) {
    dvx *= max / dv;
    dvy *= max / dv;
  }
  p.vx += dvx;
  p.vy += dvy;
}

// One step of blocker `b` and defender `o` coming together, to meet in
// `left` seconds. `give`: the defender's share of the closing.
function closePair(b, o, give, left, dt, effort) {
  const gap = hypot(o.x - b.x, o.y - b.y) || 1e-6;
  const ux = (o.x - b.x) / gap;
  const uy = (o.y - b.y) / gap;
  const rate = Math.max(0, gap - (SCREEN.touch - 0.4)) / Math.max(left, 0.08);
  // What pace they share across the line between them carries on a while.
  const mx = (b.vx + o.vx) / 2;
  const my = (b.vy + o.vy) / 2;
  const along = mx * ux + my * uy;
  const cx = (mx - along * ux) * SCREEN.lateCarry;
  const cy = (my - along * uy) * SCREEN.lateCarry;
  const vb = Math.min(oldLegs(b).speed, Math.max(2, rate * (1 - give)));
  const vo = Math.min(oldLegs(o).speed, rate * give);
  drive(b, cx + ux * vb, cy + uy * vb, dt, effort);
  drive(o, cx - ux * vo, cy - uy * vo, dt, effort);
}

// Where and when the pair would meet within `T` seconds.
function meeting(b, o, give, T) {
  const p = body(b);
  const q = body(o);
  for (let t = 0; t <= T + 1e-9; t += STEP) {
    if (hypot(q.x - p.x, q.y - p.y) < SCREEN.touch) return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, t };
    closePair(p, q, give, T - t, STEP, SCREEN.lateEffort);
    p.x += p.vx * STEP;
    p.y += p.vy * STEP;
    q.x += q.vx * STEP;
    q.y += q.vy * STEP;
  }
  return null;
}

// The blocks a late throw to R's man, arriving at `at` in `T` seconds, will
// bring: [{ by, on, give, margin, x, y, depth, t, last, since }]. `was`: the blocks
// planned a moment ago, whose pairs are kept while they still can meet.
export function lateBlocks(state, R, at, T, was = []) {
  const pairs = [];
  for (const id of R.joins) {
    const b = state.byId[id];
    if (!b || b.status === "blocking" || b.down > 0 || b.screenBlock) continue;
    const own = ownBlocker(state, b);
    const lim = b.route.stalk ? SCREEN.lateStalk : own ? SCREEN.lateOwn : SCREEN.late;
    const time = T - lim.margin;
    for (const o of state.defense) {
      if (!takeable(state, o)) continue;
      const gap = hypot(o.x - b.x, o.y - b.y);
      if (gap > lim.reach + 2 * SCREEN.lateSlack) continue;
      const kept = was.find((c) => c.by === id && c.on === o.id);
      const slack = kept ? SCREEN.lateSlack * (state.t - kept.since < SCREEN.lateDwell ? 2 : 1) : 0;
      if (gap > lim.reach + slack) continue;
      const toBall = hypot(at.x - o.x, at.y - o.y) || 1;
      // A defender driving on the ball runs into a blocker in his way.
      const way = gap > 0.1 ? ((b.x - o.x) * (at.x - o.x) + (b.y - o.y) * (at.y - o.y)) / (gap * toBall) : 0;
      const give = kept ? kept.give : lerp(SCREEN.lateGiveBack, SCREEN.lateGive, clamp(way, 0, 1));
      const m = meeting(b, o, give, time + (kept ? lim.margin * 0.6 : 0));
      if (!m) continue;
      const depth = m.y - state.los;
      const far = hypot(m.x - at.x, m.y - at.y);
      if (depth < SCREEN.lateMin - (kept ? 0.25 : 0) || depth > lim.deep + slack / 2 || far > Math.min(lim.near + slack, SCREEN.near - 1)) continue;
      if (m.x < 0.5 || m.x > FIELD_WIDTH - 0.5 || m.y > END_LINE_OPP - 0.5) continue;
      pairs.push({ by: id, on: o.id, give, margin: lim.margin, x: m.x, y: m.y, depth, t: state.t, last: state.t, since: kept ? kept.since : state.t, cost: gap + far * 0.3 + m.t * 2 - (own ? 1 : 0) - (kept ? 4 : 0) });
    }
  }
  pairs.sort((p, q) => p.cost - q.cost);
  const out = [];
  for (const { cost, ...p } of pairs) if (out.length < SCREEN.lateMax && !out.some((c) => c.by === p.by || c.on === p.on)) out.push(p);
  return out;
}

// What a throw arriving at `at` risks under the planned `blocks`.
export function lateRisk(state, at, blocks) {
  const { risk } = worstBlock(state, at, -Infinity, blocks);
  return { risk, zone: foulZone(risk) };
}

// A late throw pressed with a plan comes down on the side of the line the
// plan had it.
export const lateAim = (state, y, planned) => (planned > state.los ? Math.max(y, state.los + 0.05) : Math.min(y, state.los - 0.05));

// The plan being carried out: fixed at the press, then in the air.
export function lateNow(state) {
  const sc = state.screen;
  if (!sc || !sc.men) return null;
  if (state.phase === "air") return sc.late || null;
  return (state.phase === "live" && state.throwQueue && state.throwQueue.late) || null;
}
export const inLate = (state, id) => {
  const plan = lateNow(state);
  return !!plan && plan.blocks.some((c) => c.by === id || c.on === id);
};

// One step of the planned pairs. `gapAt`: how far apart a pair holds.
export function lateStep(state, plan, dt, gapAt) {
  const air = state.phase === "air";
  const ball = state.ball;
  const left = (air ? ball.releaseT + ball.T : plan.due) - state.t;
  for (const c of plan.blocks) {
    const b = state.byId[c.by];
    const d = state.byId[c.on];
    const gap = hypot(d.x - b.x, d.y - b.y) || 1e-6;
    const sb = b.screenBlock;
    if (air && !sb.engaged && gap < SCREEN.touch + (left < dt * 1.5 ? SCREEN.lateGrace : 0)) {
      sb.engaged = d.id;
      d.blockedUntil = state.t + ball.T + 1;
    }
    if (sb && sb.engaged) {
      steer(b, d.x + ((b.x - d.x) / gap) * gapAt, d.y + ((b.y - d.y) / gap) * gapAt, dt, { arrive: true });
      continue;
    }
    if (gap < SCREEN.touch) {
      brake(b, dt);
      brake(d, dt);
      continue;
    }
    const time = left - c.margin;
    closePair(b, d, c.give, time, dt, time < 0.15 ? SCREEN.latePush : SCREEN.lateEffort);
    if (air && speedOf(b) < 5) b.faceTarget = { x: d.x, y: d.y };
    if (air) d.faceTarget = { x: b.x, y: b.y };
  }
}

// Yards the foul costs from `los`: ten, or half the distance inside its own 20.
export function foulYards(los) {
  const at = Math.round(los);
  return at < SCREEN.penalty * 2 ? Math.max(0, Math.floor(at / 2)) : SCREEN.penalty;
}

// Judges the pass where it arrives. `caught`: whether it was completed.
// Keeps the judgment on state.throwInfo.screen and returns it.
export function judgeScreen(state, caught, catcherId) {
  const R = rulesOf(state);
  const ti = state.throwInfo;
  if (!R || !ti || ti.throwaway || ti.targetId !== R.id) return null;
  if (ti.screen) return ti.screen;
  const at = state.ball.target;
  // (A pass stopped in the air is judged on the blocks it was bringing.)
  const late = state.screen.late;
  const coming = late && !caught && state.t - state.ball.releaseT < state.ball.T - 1e-6 ? late.blocks.filter((c) => !R.trail[c.by]) : [];
  const { block, risk } = R.safe ? { block: null, risk: 0 } : worstBlock(state, at, ti.t - SCREEN.recent, coming);
  // Dice of its own, tied to the throw as the throw's dice are.
  const which = state.setup.throwSeed !== undefined ? state.setup.throwSeed : `${ti.targetId || "away"}:${Math.round(ti.t * 60)}`;
  R.flag = !!caught && risk > 0 && createRng(`${state.setup.seed ?? 1}:flag:${which}`).next() < risk;
  const zone = foulZone(risk);
  if (block) R.contacts[block.by] = block;
  // (Rounded figures stay on the side of each edge the call was made on.)
  const shown = (v, edge, clear) => {
    const n = v > edge ? Math.max(round1(v), edge + 0.1) : round1(v);
    return v < clear ? Math.min(n, clear - 0.1) : n;
  };
  ti.screen = {
    safe: R.safe,
    pass: shown(at.y - state.los, 0, SCREEN.clearPass),
    contact: block ? shown(block.depth, SCREEN.legalContact, SCREEN.clearContact) : null,
    by: block ? block.by : null,
    on: block ? block.on : null,
    risk: zone === "grey" ? Math.min(0.99, Math.round(risk * 100) / 100) : risk,
    zone,
    caught: !!caught,
    catcher: caught ? catcherId : null,
    flag: R.flag,
    outcome: R.flag ? "flag" : "none", // "flag" while the play runs out, then "accepted" or "declined"
    yards: foulYards(state.los),
    // (Where a throwaway was no way out: 4th down, the last play, protecting a lead.)
    ...(risk > 0 && (state.down >= 4 || noThrowaway(state)) ? { noAway: true } : null),
    ...(R.kind === "shovel" ? { shovel: true } : null),
    // (Nobody was blocking for him when it was thrown.)
    ...(state.screen.option ? { option: true } : null),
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
  const R = rulesOf(state);
  if (!R || !R.flag || result.kind !== "complete") return result;
  const call = R.call;
  if (declines(state, result, call.yards)) {
    call.outcome = "declined";
    return { ...result, declined: true };
  }
  call.outcome = "accepted";
  return {
    kind: "penalty",
    why: FOUL,
    yards: -call.yards,
    by: call.by,
    catcher: result.catcher,
    note: SCREEN_WORDS.note(call.yards),
    penalty: { foul: FOUL, yards: call.yards, by: call.by, on: call.on, pass: call.pass, contact: call.contact, zone: call.zone },
    calledBack: { ...result, yards: round1(result.yards) },
  };
}

// ---------------------------------------------------------------- words

const yd = (n) => `${n} ${n === 1 ? "yard" : "yards"}`;
// (On its own 1 there is no yard left to take.)
const costs = (n) => (n > 0 ? `it costs ${yd(n)}` : "the play is wiped out");
// How far past the line, in words: never "0 yards" past it, and never
// "1 yard" for contact that had to be more than one.
export const passWords = (pass) => (pass < 1 ? "less than a yard" : yd(Math.round(pass)));
export const contactWords = (contact) => (contact < 1.5 ? "just over a yard" : yd(Math.round(contact)));

// Every sentence this rule adds. One predicate each (screenFeedback, screenCap).
export const SCREEN_WORDS = {
  // The result's own line when the flag is accepted. (True in a Daily, where
  // the snap is used, and in a drive, where the down is replayed.)
  note: (n) => `Offensive pass interference: ${n > 0 ? `${yd(n)}, ` : ""}catch called back.`,
  // The grade's reason: a clear foul, a close one.
  whyClear: "Threw the screen past the line with a receiver blocking downfield.",
  whyGrey: "Risked a flag: threw the screen past the line with a receiver blocking.",
  // The tape's caption for the release.
  release: "Threw the screen past the line.",
  // What the officials did: accepted with no gain, with a gain, on a
  // touchdown; declined; no flag on a catch; no catch.
  accepted: (n) => `Flag: offensive pass interference. The catch doesn't count and ${costs(n)}.`,
  calledBack: (n, gain) => `Flag: offensive pass interference. The ${gain}-yard gain doesn't count and ${costs(n)}.`,
  calledBackTd: (n) => `Flag: offensive pass interference. The touchdown doesn't count and ${costs(n)}.`,
  declined: "Flag: offensive pass interference, declined. The result of the play stands.",
  noFlag: "No flag on that one, but it was a close call.",
  notCaught: "No flag on the incompletion, but that throw risked one.",
  // The facts: caught, not caught.
  caught: (who, far, blocker, deep) => `${who} caught it ${far} past the line, and ${blocker} was already blocking ${deep} downfield.`,
  thrown: (who, far, blocker, deep) => `The throw to ${who} was headed ${far} past the line, and ${blocker} was already blocking ${deep} downfield.`,
  // The coaching, by whether he may run or a throwaway was no way out; then
  // the rule, on every one.
  // (Tied to his turn upfield: a throw just after it crosses the line even
  // while he is still behind it.)
  coachAway: "Throw the screen on time so he catches it behind the line. Once he turns upfield with blockers out, throw it away.",
  coachRun: "Throw the screen on time so he catches it behind the line. Once he turns upfield with blockers out, throw it away or run.",
  coachOnly: "Throw the screen on time so he catches it behind the line.",
  rule: "When a pass crosses the line, blocking more than a yard downfield before the catch is a foul.",
};

// The same sentences on an option, where nobody blocks before the throw.
export const OPTION_WORDS = {
  caught: (who, far, blocker, deep) => `${who} caught it ${far} past the line, and ${blocker} blocked ${deep} downfield before the catch.`,
  thrown: (who, far, blocker, deep) => `The throw to ${who} was headed ${far} past the line, and ${blocker} went to block ${deep} downfield.`,
  coachAway: "Throw the screen on time so he catches it behind the line. Once he turns upfield, throw it away.",
  coachRun: "Throw the screen on time so he catches it behind the line. Once he turns upfield, throw it away or run.",
};

// The same sentences where they name the throw, for the shovel option.
export const SHOVEL_WORDS = {
  whyClear: "Threw the shovel past the line with a receiver blocking downfield.",
  whyGrey: "Risked a flag: threw the shovel past the line with a receiver blocking.",
  release: "Threw the shovel past the line.",
  coachAway: "Flip the shovel on time so he catches it behind the line. Once he turns upfield, throw it away.",
  coachRun: "Flip the shovel on time so he catches it behind the line. Once he turns upfield, throw it away or run.",
  coachOnly: "Flip the shovel on time so he catches it behind the line.",
};
const OPTION_SAID = { ...SCREEN_WORDS, ...OPTION_WORDS };
const SHOVEL_SAID = { ...SCREEN_WORDS, ...SHOVEL_WORDS };
const SHOVEL_OPTION_SAID = { ...OPTION_SAID, ...SHOVEL_WORDS };
export const screenWordsFor = (call) => (call && call.option ? (call.shovel ? SHOVEL_OPTION_SAID : OPTION_SAID) : call && call.shovel ? SHOVEL_SAID : SCREEN_WORDS);

// The grade's reason and cap for a judged throw, or null.
export function screenCap(call) {
  if (!call || call.zone === "legal") return null;
  const W = screenWordsFor(call);
  return call.zone === "clear" ? { cap: SCREEN.clearCap, why: W.whyClear } : { cap: SCREEN.greyCap, why: W.whyGrey };
}

// The notes for a judged throw. `r` is the snap's result.
export function screenFeedback(state, call, r) {
  if (!call || call.zone === "legal" || r.kind === "int") return [];
  const W = screenWordsFor(call);
  const name = (id) => (state.byId[id] ? state.byId[id].label : "a receiver");
  const was = r.calledBack || {};
  const gain = Math.round(was.yards || 0);
  const said =
    call.outcome === "accepted" ? (was.td ? W.calledBackTd(call.yards) : gain >= 1 ? W.calledBack(call.yards, gain) : W.accepted(call.yards))
    : call.outcome === "declined" ? W.declined
    : call.caught ? W.noFlag
    : W.notCaught;
  const facts = (call.caught ? W.caught : W.thrown)(name(call.catcher || state.throwInfo.targetId), passWords(call.pass), name(call.by), contactWords(call.contact));
  return [said, facts, call.noAway || state.down >= 4 ? W.coachOnly : state.setup.scramble ? W.coachRun : W.coachAway, W.rule];
}
