import { command, leadPoint, earliestRelease, routeReady, autoThrowType, readSnapshot } from "../../qb/js/sim/engine.js";
import { throwSpeed } from "../../qb/js/sim/ball.js";
import { CONCEPTS } from "../../qb/js/sim/offense.js";
// (The engine's own hypot: a JavaScript engine rounds Math.hypot, a power and the like its own way, and a
// last digit is enough to send a throw elsewhere. Nothing here that decides a play may use the engine's.)
import { hypot } from "../../qb/js/sim/math.js";
import { keyMove } from "../../qb/js/sim/concept-keys.js";
import { clamp } from "../../qb/js/sim/geom.js";
import { FIELD_WIDTH } from "../../qb/js/sim/field.js";

// The simulated quarterback. He works the progression in order: as each
// route comes on time he judges the window he sees, with some error, and
// throws it or moves on. A free rusher makes him throw hot if he saw it
// coming; under pressure he checks down, throws it away or takes the sack.
// He is a solid starter, not a star. Windows are on the engine's scale
// (readSnapshot `open`: the contest at the catch point, 0.7 when the first defender who can get there
// arrives with the ball and 0.16 more for each tenth of a second he is late).
export const QB_PROFILE = {
  processing: 0.72, // how true his picture of a window is, and how fast he sees a free rusher
  poise: 0.72, // getting rid of the ball instead of taking the sack
  aggression: 0.5, // how tight a window he will throw into
  deepBall: 1.0, // how well he places a ball that travels 20 yards and more (0 to 1)
  arm: 56, // the farthest he will try to throw it, in yards from where he stands
  // The concepts he reads by their key defender (see readKey). A key read is on only where it beats his own
  // picture of the windows. The engine keeps two things about the key defender: the move he has made (he
  // can get to one of the read's routes and has left the other) and the route he is leaning to (the one he
  // would be less late to). Each call reads the one that sends the ball to the better throw.
  // The move he has made: Stick (0.7 yards a call and 7 points of success better than on the lean), Dagger-
  // Stick (the same either way) and Burner Post (0.8 yards and 5 points better than his picture on first
  // and 10, where the lean was 0.9 yards worse).
  madeKeys: ["stick", "daggerStick", "burnerPost"],
  // The lean: Slant-Flat. The flat defender has made no move by the time the slant is ready, so there is
  // nothing else to read; the lean describes him badly that early and points to the better throw anyway.
  // Yankee is off: on the lean it is 4.6 yards a call worse than his picture, on the move made it is level.
  keys: ["slantFlat"],
  // And the ones he reads by their lean only on third and fourth and 3 to 5, where converting is the
  // measure: Smash converts 10, 4 and 2 points more there read off the corner, and is worth 1.3 yards a
  // call less everywhere. (The corner's bail is a made move only once the deep men's plan gives him the
  // corner route, after the hitch has closed.)
  moneyKeys: ["smash"],
};

// Quick routes with no break to wait for.
const FROM_THE_SNAP = new Set(["slant", "flat", "arrow", "glance", "shallow", "meshHigh", "meshLow"]);
const THINK = 0.1; // seconds between looks at the picture
const OPEN_ENOUGH = 1; // how open a read has to look for him to throw it on time
const LAYER = 9; // yards downfield where, on the boot, he puts touch on the ball
const DEEP = 20; // yards downfield where a throw counts as a deep ball
const INTERMEDIATE = 13; // yards downfield past which a window has to look more open the deeper it is
const DEEP_BAR = 0.04; // how much more open a deep ball has to look
const LOOK_TIME = 0.3; // seconds a read gets before he comes off it
const LATE_FLOOR = 0.75; // the window he'll take once the progression is done
const LATE_DEEP = 0.25; // how much more open a late deep ball has to look
const GIVE_UP = 1.8; // seconds past his last hitch before he throws it away
const UNDER = 0; // how much more open a throw of 4 yards or less looks to him (none by 8 yards)
const SHOT_SHARE = 0.6; // on a call with men kept in to protect, the share of the deep-ball premium a window still has to clear
const PEEK_BAR = 0.5; // how much more open a route he only peeks at has to look
const ON_TIME = 0.2; // seconds past his last hitch from which, on a call with men kept in or everyone out, he gets rid of it once a loose rusher is closing
const HOLD = 4.3; // seconds after the snap he won't hold it past, whatever the drop (a long fake leaves less time after it)
const CLOCK = 2.3; // seconds from a loose, closing rusher at which, on such a call, he stops waiting
const SET_CLOCK = 1.65; // and, set but still in his hitches, the seconds from that rusher at which he doesn't wait for his last one
const ONE_ON_ONE = 0.4; // how open the best man has to look for him to take a one-on-one with a rusher loose
const FEEL = 1.70; // seconds from a loose, closing rusher inside which he may not get the ball out
const HOME = 0.8; // seconds from that rusher at which a starter never does
const HELD_MARGIN = 0.3; // seconds past that rusher's arrival before he can try again, if the rusher was slowed
const ERR = 1.3; // how far off his picture of a window can be, at no processing at all
const PLACEMENT_SHORT = 0.62; // yards his ball is off the spot on a throw of 8 yards or less, on top of the engine's own error
const PLACEMENT = 1.2; // the same at 16 yards and beyond
const FAR = 18; // yards in the air where his placement starts to go
const BOOT_RUN = 0.45; // seconds: an unblocked rusher this close on the boot and he runs for it
const BOOT_HURRIED = 0.3; // seconds: this close and he has to get rid of it
const CHECK_OUT = 1; // yards past the line the checking back has to be for the checkdown, with a clean pocket
const LANE_NEAR = 0.5; // yards inside the receiver from which a man in coverage is in a slant's lane
const LANE_FAR = 6; // and how far inside
const LANE_DEEP = 3; // yards past the catch point up to which he counts
const LANE_WAIT = 0.7; // seconds, at most, he waits on a slant for the receiver to clear the man in its lane
const KEY_LOOK = 0.3; // seconds he gives a key defender to make his move once the read has started
const HOT_BAR = 0.4; // the hot throw against a free rusher goes unless his man is covered
const RPO_BAR = 0.5; // the RPO's throw behind the conflict defender
const HURRIED_BAR = 0.5; // with the rush on him he takes less
const FORCE_BAR = 0.2; // and, some snaps, almost anything
const ON_CLOCK_BAR = 0.55; // on thin calls with a loose rusher closing (not hurried), he still needs a real window
const TRICK_BAR = 0.7; // a trick play is called to take the shot
const SCREEN_BAR = 0; // a screen is thrown unless the window looks this bad (a defender sitting on it)
const SIDELINE = 1.6; // yards from the sideline where he won't put the ball
const STOP_CLOCK_SIDELINE = 1.20; // yards from the sideline when the clock needs stopping (outlets hold the paint at 1.3 yd)
const CONTEST_REACH = 0.3; // matches engine.js readSnapshot reach for second-defender bracket timing
const BRACKET_FIRST = 0.25; // first defender must also contest within the bracket window
const BRACKET_WINDOW = 0.25; // seconds past catch arrival within which an opposite-side second defender brackets a downfield throw
const BRACKET_COST = 0.22; // window discount when two defenders bracket a downfield catch point from opposite sides
const PA_IN_BREAKERS = new Set(["dig"]);
const PA_NOBITE_BAR = 0.14; // extra window required on a PA in-breaker when underneath defenders didn't bite
const PA_NOBITE_LOOK = 0.15; // seconds before coming off a PA in-breaker when linebackers stayed at depth
const CHECK_LEAD_RANGE = 3.0; // yards from a checkdown's lead point inside which a waiting defender shortens his lead
const CHECK_LEAD_PULL = 0.68; // max share of a checkdown's lead pulled back toward the back away from a waiting defender
const CHECK_WAIT_RANGE = 2.5; // yards from a checkdown's catch point inside which a waiting defender discounts the window
const CHECK_WAIT_COST = 0.85; // window discount when a coverage defender sits waiting at a checkdown's catch point

// `dice` is his own stream (snap.js seeds it from the snap's seed), never the snap's: the engine's dice stay
// the engine's (scripts/qb-state-dice.test.js).
export function createQb(dice, profile = QB_PROFILE) {
  return { dice, profile, nextThink: 0, bias: new Map(), seen: new Map(), since: new Map(), beat: new Map(), spent: new Set(), reads: [], readsFrom: null, hot: null, rpo: null, key: null, force: null, nerve: null, heldUntil: null, threw: null, log: [] };
}

function note(ai, state, kind, extra = {}) {
  ai.log.push({ t: state.t, kind, ...extra });
}

function reachTime(d, P, react) {
  const dx = P.x - d.x;
  const dy = P.y - d.y;
  const dist = hypot(dx, dy) || 1e-6;
  const v0 = (d.vx * dx + d.vy * dy) / dist;
  let D = Math.max(0, dist - CONTEST_REACH - v0 * react);
  let t = 0;
  let v = v0;
  if (v < 0) {
    t += -v / d.attrs.decel;
    D += (v * v) / (2 * d.attrs.decel);
    v = 0;
  }
  const vmax = d.attrs.speed;
  const a = d.attrs.accel;
  const dAcc = (vmax * vmax - v * v) / (2 * a);
  if (D <= dAcc) return t + (Math.sqrt(v * v + 2 * a * D) - v) / a;
  return t + (vmax - v) / a + (D - dAcc) / vmax;
}

// Arrival margin of a bracketing second coverage defender on the opposite side of catch point P.
// A starter with 1.2+ yd placement spread has no safe miss side into a true high-low or inside-out double-team.
function bracketLate(state, P, T) {
  let first = Infinity;
  let d1 = null;
  const list = [];
  for (const d of state.defense) {
    if (d.rush && d.rush.phase !== "dropped") continue;
    const react = d.ai.ballReact + (d.faceTarget ? 0 : 0.18);
    const late = react + reachTime(d, P, react) - T;
    list.push({ d, late });
    if (late < first) {
      first = late;
      d1 = d;
    }
  }
  if (!d1 || first > BRACKET_FIRST) return Infinity;
  const dx1 = d1.x - P.x;
  const dy1 = d1.y - P.y;
  let opp = Infinity;
  for (const it of list) {
    if (it.d === d1 || it.late >= opp) continue;
    if ((it.d.x - P.x) * dx1 + (it.d.y - P.y) * dy1 < 0) opp = it.late;
  }
  return opp;
}

function paNoBite(state, r) {
  if (!state.drop || !state.drop.fake || !r || !r.route || !PA_IN_BREAKERS.has(r.route.key)) return false;
  let maxBite = 0;
  for (const d of state.defense) {
    if (d.ai && d.ai.paBite > maxBite) maxBite = d.ai.paBite;
  }
  return maxBite <= 0.35;
}

// On a checkdown, a zone defender parked in front of the back reads open in catchContest when
// he drifts slowly upfield, yet leading the back forward throws straight into his chest. Pull the
// lead back toward the back away from a waiting defender and discount the window when one sits
// at the catch point.
function checkdownAdjustment(state, r, P0) {
  if (!r || !r.route || !r.route.check) return { dx: 0, dy: 0, cost: 0 };
  const lx = P0.x - r.x;
  const ly = P0.y - r.y;
  const leadLen = hypot(lx, ly);
  let minAhead = Infinity;
  const waiters = [];
  for (const d of state.defense) {
    if (d.rush && d.rush.phase !== "dropped") continue;
    const dP0 = hypot(d.x - P0.x, d.y - P0.y);
    const away = dP0 > 1e-4 ? ((d.x - P0.x) * d.vx + (d.y - P0.y) * d.vy) / dP0 : 0;
    if (away > 3.0) continue;
    waiters.push({ d, dP0 });
    const dR = hypot(d.x - r.x, d.y - r.y);
    if (dP0 < dR && dP0 < minAhead) minAhead = dP0;
  }
  let dx = 0;
  let dy = 0;
  if (leadLen > 0.3 && minAhead < CHECK_LEAD_RANGE) {
    const pull = CHECK_LEAD_PULL * clamp((CHECK_LEAD_RANGE - minAhead) / (CHECK_LEAD_RANGE - 0.8), 0, 1);
    dx = -lx * pull;
    dy = -ly * pull;
  }
  const px = P0.x + dx;
  const py = P0.y + dy;
  let minWait = Infinity;
  for (const w of waiters) {
    const dP = hypot(w.d.x - px, w.d.y - py);
    const dWait = Math.min(dP, w.dP0);
    if (dWait < minWait) minWait = dWait;
  }
  const cost = minWait < CHECK_WAIT_RANGE ? CHECK_WAIT_COST * clamp((CHECK_WAIT_RANGE - minWait) / (CHECK_WAIT_RANGE - 0.6), 0, 1) : 0;
  return { dx, dy, cost };
}

// How open a throw to `r` looks. The picture is the engine's own (readSnapshot `open`: the contest at the
// catch point, 0.7 when the first defender who can get there arrives with the ball), the same one the
// answer keys and the grade read; where the ball would be caught is the engine's lead (leadPoint).
export function windowFor(state, r, type, snapshot = readSnapshot(state)) {
  const qb = state.qb;
  const P0 = leadPoint(state, r, type);
  const adj = checkdownAdjustment(state, r, P0);
  const P = adj.dx || adj.dy ? { x: P0.x + adj.dx, y: P0.y + adj.dy } : P0;
  const dist = hypot(P.x - qb.x, P.y - qb.y);
  const T = Math.max(0.18, dist / throwSpeed(type, dist, state.knobs.arm));
  const seen = snapshot.find((x) => x.id === r.id);
  let open = seen ? seen.open : 0;
  if (adj.cost > 0 && open > 0) open = Math.max(0, open - adj.cost);
  const depth = P.y - state.los;
  // Bracket / second-defender discount on downfield throws when two defenders bracket the catch point.
  if (open > 0 && depth > 12) {
    const late2 = bracketLate(state, P, T);
    if (late2 < BRACKET_WINDOW) {
      const depthW = clamp((depth - 12) / 6, 0, 1);
      open = Math.max(0, open - BRACKET_COST * depthW * clamp((BRACKET_WINDOW - late2) / BRACKET_WINDOW, 0, 1));
    }
  }
  // No room left: the catch point is on the sideline (clock-stop outlets hold the paint at 1.3 yd).
  const sideline = state.stopClock ? STOP_CLOCK_SIDELINE : SIDELINE;
  const noRoom = P.x < sideline || P.x > FIELD_WIDTH - sideline;
  if (noRoom) open = 0;
  const lead = adj.dx || adj.dy ? { x: adj.dx, y: adj.dy } : null;
  return { P, T, dist, depth, sep: seen ? seen.sep : 0, open, noRoom, lead };
}

// Whether the route is far enough along to throw: the engine's rule, the one
// the answer keys use (routeReady). On the boot he waits for the flat to turn
// upfield on its last leg, with him rolled out to it.
function onTime(state, r) {
  const route = r.route;
  if (route && r.status !== "settled" && state.drop.boot && FROM_THE_SNAP.has(route.key)) {
    const n = route.pts.length;
    const corner = n >= 2 ? route.pts[n - 2] : null;
    const past = corner ? hypot(r.x - corner.x, r.y - corner.y) : 9;
    return route.idx >= n - 1 && past >= 1 && hypot(r.x - state.qb.x, r.y - state.qb.y) >= 4;
  }
  if (!routeReady(r)) return false;
  // The back who checks and releases is a throw once he is out past the line. With time, he doesn't dump
  // it to a man still in the backfield.
  if (route && route.check && r.status !== "settled" && state.pressure.level === "clean" && r.y < state.los + CHECK_OUT) return false;
  // The engine lets a short route go from the snap. He lets one with a break
  // in it get to the break first: a slant thrown off the line goes nowhere.
  return !route || r.status === "settled" || !!route.check || route.pts.length < 2 || route.idx >= 1;
}

// One look at a receiver: the real window plus his error. (The picture is the contest at the catch point: a
// man sitting in the lane isn't in it, so a ball thrown through him is tipped or picked on its way.)
function look(ai, state, r, { glance = false } = {}) {
  // The throw is the engine's pick for the route, except the boot's throws
  // downfield, which he puts touch on over whoever is trailing the play.
  let type = autoThrowType(state, r);
  if (ai.snapT !== state.t) {
    ai.snap = readSnapshot(state);
    ai.snapT = state.t;
  }
  let w = windowFor(state, r, type, ai.snap);
  if (type === "bullet" && state.drop.boot && w.depth >= LAYER) {
    type = "touch";
    w = windowFor(state, r, type, ai.snap);
  }
  const p = ai.profile;
  if (!ai.bias.has(r.id)) ai.bias.set(r.id, { err: ai.dice.gauss(0, 0.08 + ERR * (1 - p.processing)) });
  const b = ai.bias.get(r.id);
  const pressure = state.pressure.level;
  const jitter = ai.dice.gauss(0, (pressure === "clean" ? 0.04 : 0.12) + (glance ? 0.12 : 0));
  // Underneath he takes less: a throw of 4 yards or less is there before a defender can break on it, so
  // it looks a little more open to him than the contest says (none of this by 8 yards).
  const under = w.open <= 0 ? 0 : UNDER * clamp((8 - w.depth) / 4, 0, 1);
  // Taper positive window bias on clean-pocket reads when a defender is visibly on top of the catch
  // point so he doesn't hallucinate an open first-read throw into blanketed coverage.
  const errScale = pressure === "clean" && b.err > 0 && w.open < 0.35 ? clamp(w.open / 0.35, 0.35, 1) : 1;
  const seen = w.open + under;
  const view = { id: r.id, type, open: w.dist > p.arm ? -1 : seen + b.err * errScale + jitter, real: w.open, depth: w.depth, dist: w.dist, t: state.t, noRoom: w.noRoom, lead: w.lead };
  ai.seen.set(r.id, view);
  return view;
}

// A quick in-breaker (a slant, a glance) is thrown off the man in its lane: an underneath defender inside
// the receiver, the way the route is going, whom he hasn't run past yet. Thrown before he clears that man
// it is caught in front of him for nothing, or broken up.
const LANE_ROUTES = new Set(["slant", "glance"]);
function inTheLane(state, r) {
  const P = leadPoint(state, r, autoThrowType(state, r));
  const dir = Math.sign(state.ballX - r.x) || 1;
  for (const d of state.defense) {
    if (d.rush && d.rush.phase !== "dropped") continue;
    const inside = (d.x - r.x) * dir;
    if (inside > LANE_NEAR && inside < LANE_FAR && d.y >= state.los && d.y <= P.y + LANE_DEEP) return true;
  }
  return false;
}

function isShovelFlip(state, id) {
  return !!(state.drop && state.drop.shovel && id && state.byId[id] && state.byId[id].routeKey === "shovel");
}

function playFamily(state) {
  return (state.playDef || CONCEPTS[state.concept]).family;
}

// The concepts he reads by their key defender are in his profile (`madeKeys`, `keys`, `moneyKeys`). The
// read is the engine's (qb/js/sim/concept-keys.js): the man with that job in the coverage, and which of the
// read's two routes he is on (the move he has made) or leaning to. When he looks, how often he reads it
// wrong and what he does after are his.

// The key read, once a snap, with a clean pocket: when his first read is ready to throw (a slant once it has
// cleared the man in its lane) he looks at the key defender first. The read has to have started (the route
// that starts it has broken), and he gives the key KEY_LOOK to go to one of the two routes. Then he throws
// the route the key has left: the one in front of him, or he comes off it to the other. (Dagger-Stick's
// read has one route: with the key on the stick he comes off it to the backside dagger.) One case doesn't
// wait for his first read: when the key's move points to the route whose break started the read, that
// throw is there now and closes fast (a hitch under a corner who bails is 93% when it breaks and 57% six
// tenths later), so he reads it at the break. Now and then he
// sees the wrong move (the same odds as the RPO's conflict defender). With no key on the snap (man
// coverage, a route changed at the line), or a key who stays between the two, he goes by the picture as on
// any other call. True while he is waiting on the key, or coming off his read because of it.
function readKey(ai, state, cur) {
  // Custom-designed routes use the coach's own progression rather than a named concept's key read.
  if (state.setup && state.setup.customPlay && !state.setup.customPlay.isNamedConcept) {
    ai.key = { id: null };
    return false;
  }
  const p = ai.profile;
  const made = (p.madeKeys || []).includes(state.concept);
  const leaned = (p.keys || []).includes(state.concept) || ((p.moneyKeys || []).includes(state.concept) && state.down >= 3 && state.togo >= 3 && state.togo <= 5);
  const seen = made || leaned ? keyMove(state) : null;
  // (The move he has made, where that is what he reads: none until the defender has made one.)
  const c = seen && made ? seen.commit || { move: null, on: null, to: null, toId: null } : null;
  const k = c ? { ...seen, move: c.move, on: c.on, to: c.to, toId: c.toId } : seen;
  if (!k) {
    ai.key = { id: null };
    return false;
  }
  if (!k.started) {
    // (The route never broke by his last hitch: no read.)
    if (state.t <= state.lastBeat + KEY_LOOK) return true;
    ai.key = { id: k.id };
    return false;
  }
  const thereNow = !!k.move && k.to === k.after;
  if (!thereNow && !onTime(state, cur)) return false;
  if (ai.keyFrom == null) ai.keyFrom = state.t;
  if (!k.move) {
    if (state.t - ai.keyFrom < KEY_LOOK) return true;
    ai.key = { id: k.id };
    note(ai, state, "key", { id: k.id, move: null });
    return false;
  }
  const right = ai.dice.chance(0.74 + 0.22 * ai.profile.processing);
  const on = state.byRole[k.on].id;
  ai.key = { id: k.id, job: k.job, move: k.move, right, toId: right ? k.toId : on, offId: right ? on : k.toId, t: state.t };
  note(ai, state, "key", { id: k.id, move: k.move, right, toId: ai.key.toId });
  ai.spent.add(ai.key.offId);
  if (ai.key.toId === cur.id) return false;
  ai.nextThink = state.t;
  return true;
}

// The call keeps a back, a tight end or a receiver in to block (max protect, or a play-action protection):
// fewer men are out, and the ones who are out are what he is there to throw.
function keptIn(state) {
  return state.offense.some((p) => p.routeKey === "block" && p.pos !== "OL");
}

// They brought five or more.
function blitzed(state) {
  return state.rushers.filter((r) => r.rush && r.rush.phase !== "dropped").length >= 5;
}

// A call that leaves him no time to wait: men kept in, so nobody is coming open late; or all five out
// (scat), so nobody picks up a sixth rusher.
function thinCall(state) {
  return state.setup.protection === "scat" || keptIn(state);
}

// The bar a window has to clear for him to throw it.
function bar(ai, state, view, { last, alert, r }) {
  // A trick play is called to take the shot: he lets it go unless his man is blanketed.
  if (isTrick(state)) return TRICK_BAR;
  // A screen is thrown unless a defender has jumped it: the blockers out in
  // front are there for the men near the catch.
  if (playFamily(state) === "screen") return SCREEN_BAR;
  let b = OPEN_ENOUGH + (0.5 - ai.profile.aggression) * 0.3;
  // The farther downfield, the more open it has to look.
  b += DEEP_BAR * (keptIn(state) ? SHOT_SHARE : 1) * clamp((view.depth - INTERMEDIATE) / (DEEP - INTERMEDIATE), 0, 1);
  if (alert) b += 0.08;
  // On play-action in-breakers, underneath defenders who didn't bite stay sitting in the window.
  if (paNoBite(state, r)) b += PA_NOBITE_BAR;
  // The checkdown is where the ball goes when nothing else was there.
  if (last && view.depth < 8) b -= 0.22;
  const pressure = state.pressure.level;
  if (pressure === "muddy") b -= 0.1;
  if (pressure === "hurried") b -= 0.28;
  // Third and fourth down: don't take the short one early with time to wait.
  if (state.down >= 3 && !last && pressure === "clean" && view.depth < state.togo - 1.5) b += 0.3;
  return b;
}

// Seconds until the nearest rusher nobody is blocking gets to the
// quarterback, at the rusher's own speed. On the boot that is the read he
// plays by: he is rolling away from everyone else.
function freeRusher(state) {
  let best = 9;
  for (const r of state.rushers) {
    if (!r.rush || r.rush.blockerId || r.rush.phase === "engaged" || r.rush.phase === "dropped") continue;
    best = Math.min(best, hypot(r.x - state.qb.x, r.y - state.qb.y) / Math.max(4, r.attrs.speed * 0.9));
  }
  return best;
}

// The back's screen (the slow one, behind a releasing line), as opposed to a
// bubble or a tight end screen, which go out at once.
function backScreen(state) {
  const man = state.reads.length ? state.byId[state.reads[0].id] : null;
  return playFamily(state) === "screen" && !!man && !!man.route && man.route.key === "screen";
}

function isTrick(state) {
  return !!state.hc && state.hc.play.type === "trick";
}

// Seconds until the nearest rusher who is loose (never blocked, or off his block) gets to him at the speed
// he is closing right now. A loose rusher a spare blocker is chipping isn't closing, so he doesn't count
// until he is: that is the time max protect buys.
function rushClock(state) {
  const qb = state.qb;
  let best = 9;
  for (const r of state.rushers) {
    if (!r.rush || r.rush.phase !== "free") continue;
    const dx = qb.x - r.x;
    const dy = qb.y - r.y;
    const d = hypot(dx, dy) || 1e-6;
    const closing = ((r.vx - qb.vx) * dx + (r.vy - qb.vy) * dy) / d;
    if (closing > 1) best = Math.min(best, d / closing);
  }
  return best;
}

// With a rusher bearing down he doesn't always get it out. When he goes to throw (or to throw it away)
// with a loose rusher closing inside FEEL seconds, some snaps he holds it for as long as that rusher needs
// to get there. If the rusher does, it is a sack; if a blocker slows him, the ball comes out late. The
// chance rises in a straight line from nothing at FEEL to certain at HOME for a starter (less with more
// poise). One roll a snap, the same rule on every dropback, so sacks follow the pressure a call's
// protection lets through. (A screen and a boot leave a rusher free on purpose: they are thrown over him or
// run from him.)
function heldUp(ai, state) {
  if (ai.heldUntil != null || playFamily(state) === "screen" || state.drop.boot) return false;
  const clock = rushClock(state);
  if (clock >= FEEL) return false;
  if (ai.nerve == null) ai.nerve = ai.dice.next();
  if (ai.nerve >= clamp((FEEL - clock) / (FEEL - HOME), 0, 1) * (1.72 - ai.profile.poise)) return false;
  ai.heldUntil = state.t + clock + HELD_MARGIN;
  note(ai, state, "heldUp", { clock });
  return true;
}

function throwIt(ai, state, view, why) {
  if (heldUp(ai, state)) return false;
  // On the boot he plants his feet for a throw downfield, unless the end is
  // on him; the flat he throws on the move.
  if (state.drop.boot && !state.scramble && state.pressure.level !== "hurried" && state.platform !== "set") {
    if (!ai.plant) ai.plant = state.t;
    if (state.t - ai.plant < (view.depth > 8 ? 0.45 : 0.25)) {
      command(state, { type: "move", x: -state.bootSide, y: 0 });
      ai.nextThink = state.t + 0.05;
      return false;
    }
  }
  // He is a starter, not a surgeon: every throw is a little off the spot,
  // more the farther it goes (a screen or a shovel flip is a toss). The long
  // ball is the hardest one to place.
  const far = view.dist || 0;
  const past = Math.max(0, far - 36);
  const toss = playFamily(state) === "screen" || isShovelFlip(state, view.id);
  const sd = (toss ? 0 : PLACEMENT_SHORT + (PLACEMENT - PLACEMENT_SHORT) * clamp((far - 8) / 8, 0, 1)) + Math.max(0, far - FAR) * (0.14 - 0.13 * ai.profile.deepBall) + past * past * 0.0045;
  const err = sd > 0 ? { x: ai.dice.gauss(0, sd), y: ai.dice.gauss(0, sd * 1.2) } : null;
  const offset = view.lead ? { x: view.lead.x + (err ? err.x : 0), y: view.lead.y + (err ? err.y : 0) } : err;
  if (!command(state, { type: "throw", id: view.id, throwType: view.type, offset })) return false;
  ai.threw = { id: view.id, why, open: view.open, real: view.real, t: state.t, pressure: state.pressure.level, deep: sd > 0.8 };
  note(ai, state, "throw", { id: view.id, why });
  return true;
}

function throwAway(ai, state, why) {
  if (heldUp(ai, state)) return false;
  if (!command(state, { type: "throwAway" })) return false;
  ai.threw = { id: null, why, t: state.t, pressure: state.pressure.level };
  note(ai, state, "throwAway", { why });
  return true;
}

// His progression: the concept's reads, in the engine's order. A concept doesn't read the route it runs to
// clear room (the go on Burner Post), and from some sets a route it does read isn't on the field. When the
// call keeps men in and that leaves him fewer than three reads, he reads the routes the concept doesn't:
// a go as one peek off his last step, before the concept's reads (by the time he came to it second it
// would be past his arm), and the rest after them, ahead of a checking back.
const NOT_A_ROUTE = new Set(["block", "mesh", "stalk"]);
function progression(ai, state) {
  if (ai.readsFrom === state.reads && ai.reads.length >= state.reads.length) return ai.reads;
  ai.readsFrom = state.reads;
  ai.reads = state.reads;
  if (playFamily(state) === "screen" || state.drop.rpo || state.drop.boot || !keptIn(state) || state.reads.length >= 3) return ai.reads;
  const out = state.receivers.filter((r) => r.route && !r.route.block && r.status !== "blocking" && !r.screenBlock && !NOT_A_ROUTE.has(r.routeKey));
  const unread = out.filter((r) => !state.reads.some((rd) => rd.id === r.id));
  if (!unread.length) return ai.reads;
  const early = unread.filter((r) => r.routeKey === "go");
  const late = unread.filter((r) => !early.includes(r));
  const isCheck = (rd) => !!(state.byId[rd.id] && state.byId[rd.id].route && state.byId[rd.id].route.check);
  const main = state.reads.filter((rd) => !isCheck(rd));
  const tail = state.reads.filter(isCheck);
  ai.reads = [...early, ...main, ...late, ...tail].map((r, i) => ({ id: r.id, n: i + 1, role: r.role, peek: early.includes(r) }));
  return ai.reads;
}

// Called once per engine tick while the play is live.
export function qbStep(ai, state) {
  if (state.phase !== "live" || state.ball.state !== "held" || state.throwQueue || state.qbDown) return;
  if (ai.heldUntil != null && state.t < ai.heldUntil) return;
  if (state.t < ai.nextThink) return;
  ai.nextThink = state.t + THINK;
  if (state.t < earliestRelease(state) || state.blind || state.noPass) return;
  const reads = progression(ai, state);
  const byId = state.byId;
  const p = ai.profile;
  // On the boot the end he left unblocked trails him by design. He feels
  // him only when an unblocked rusher is about to get there.
  const threat = state.drop.boot ? freeRusher(state) : 9;
  const booting = state.drop.boot && threat > BOOT_HURRIED && state.pressure.ttc > 0.15;
  const pressure = booting && state.pressure.level === "hurried" ? "muddy" : state.pressure.level;

  // RPO: read the conflict defender during the mesh, then throw or give.
  if (state.drop.rpo && !state.drop.run) {
    if (state.t >= state.drop.mesh) return;
    if (!ai.rpo) {
      const right = ai.dice.chance(0.74 + 0.22 * p.processing);
      ai.rpo = { throwIt: right ? !!state.rpoBite : !state.rpoBite, right };
      note(ai, state, "rpoRead", { bite: !!state.rpoBite, right });
    }
    if (!ai.rpo.throwIt || !reads.length) return;
    const view = look(ai, state, byId[reads[0].id]);
    if (view.open >= RPO_BAR) throwIt(ai, state, view, "rpo");
    return;
  }

  // A rusher nobody has: throw hot if he saw it, or once he feels it.
  // (Not on the boot, where the end is left free by design, or on a screen,
  // which is the answer to the rush already.)
  if (state.hotFree && state.hotId && !state.drop.boot && playFamily(state) !== "screen") {
    if (!ai.hot) {
      const saw = ai.dice.chance(clamp(0.45 + 0.5 * p.processing + (state.predictedFree && state.predictedFree.length ? 0.1 : 0), 0, 0.97));
      ai.hot = { saw, at: saw ? 0 : 9 };
      note(ai, state, "hot", { saw });
    }
    const feels = state.pressure.ttc < 0.75;
    if (ai.hot.saw || feels) {
      const view = look(ai, state, byId[state.hotId]);
      if (view.open >= HOT_BAR) return void throwIt(ai, state, view, ai.hot.saw ? "hot" : "hotLate");
    }
  }

  // The boot: out of the fake he rolls high and slow, and runs from the end
  // if the end didn't bite.
  // The boot: the engine rolls him out behind the fake, high and slow. He
  // only takes over to run for it when the end didn't bite.
  if (state.drop.boot && !state.scramble && !ai.plant && state.t > state.drop.fake + 0.1) {
    if (threat < BOOT_RUN) command(state, { type: "move", x: state.bootSide, y: 0, sprint: true });
    else if (state.moveInput && (state.moveInput.x || state.moveInput.y)) command(state, { type: "move", x: 0, y: 0 });
  }

  if (state.drop.boot && state.t < state.drop.fake + 0.5 && state.pressure.ttc > 0.25) return;

  // With time, he gets to the top of his drop first; a screen waits for the
  // rush to come upfield.
  // On a trick play he lets it go as soon as he has the ball back.
  const ready = state.qbSet || (isTrick(state) && state.t >= state.drop.fake + 0.3) || (!!state.drop.boot && state.t >= state.drop.fake + 0.5);
  if (pressure !== "hurried" && (!ready || (backScreen(state) && state.t < state.beats[0] + 0.15))) return;

  // Work the progression in order. He stays on a read until its route has
  // had its moment (he waits for the break, then gives it a beat), throws it
  // if it looks open, and only then comes off to the next. The last read
  // (usually the checkdown) is where he ends up.
  const eyeId = state.qbEyes && state.qbEyes.id;
  const lastIdx = reads.length - 1;
  let idx = reads.findIndex((rd) => byId[rd.id] && byId[rd.id].status !== "blocking" && !ai.spent.has(rd.id));
  if (idx < 0) idx = lastIdx;
  // Past his last hitch he doesn't stand waiting on a route that hasn't
  // broken yet: he works the reads that are ready, and comes back to it when
  // it is.
  const passedOver = idx >= 0 && idx < lastIdx && state.t > state.lastBeat + (state.drop.boot ? 0.6 : 0.2) && !onTime(state, byId[reads[idx].id]);
  if (passedOver) {
    const ready = reads.findIndex((rd, i) => i > idx && byId[rd.id] && byId[rd.id].status !== "blocking" && !ai.spent.has(rd.id) && onTime(state, byId[rd.id]));
    if (ready > idx) idx = ready;
  }
  let waiting = false;
  // The key has sent him to a route: that is where he looks next.
  if (ai.key && ai.key.toId && !ai.spent.has(ai.key.toId)) {
    const to = reads.findIndex((rd) => rd.id === ai.key.toId && byId[rd.id] && byId[rd.id].status !== "blocking");
    if (to >= 0) idx = to;
  }
  const cur = idx >= 0 ? byId[reads[idx].id] : null;
  const last = idx === lastIdx && reads.length > 1;
  // (He reads the concept's key before his first throw: nothing but a peek behind him.)
  const keyDue = pressure === "clean" && !ai.key && !!cur && !passedOver && !reads[idx].peek && [...ai.spent].every((id) => reads.some((rd) => rd.id === id && rd.peek));
  if (cur && cur.status !== "blocking") {
    // The slant as a read: when he comes to it with a defender in its lane he waits for the receiver to
    // clear him (a beat, LANE_WAIT at most), and throws at once when nobody is there.
    if (LANE_WAIT > 0 && pressure === "clean" && cur.route && LANE_ROUTES.has(cur.route.key) && onTime(state, cur)) {
      if (!ai.beat.has(cur.id)) {
        const crowded = inTheLane(state, cur);
        ai.beat.set(cur.id, crowded ? state.t + LANE_WAIT : 0);
        if (crowded) note(ai, state, "beat", { id: cur.id });
      } else if (state.t < ai.beat.get(cur.id) && !inTheLane(state, cur)) ai.beat.set(cur.id, 0);
    }
    if (pressure === "clean" && state.t < (ai.beat.get(cur.id) || 0)) waiting = true;
    else if (keyDue && readKey(ai, state, cur)) waiting = true;
    else if (onTime(state, cur)) {
      if (!ai.since.has(cur.id)) ai.since.set(cur.id, state.t);
      const view = look(ai, state, cur, { glance: cur.id !== eyeId });
      const alert = state.tagId === cur.id;
      // (A peek is one glance at a route the concept doesn't read: it has to be plainly open.)
      if (view.open >= bar(ai, state, view, { last, alert, r: cur }) + (reads[idx].peek ? PEEK_BAR : 0)) {
        // (His last read is a checkdown only when it is a man underneath.)
        const why = alert ? "alert" : last && view.depth < 8 ? "checkdown" : idx === 0 ? "first" : "progression";
        return void throwIt(ai, state, view, why);
      }
      // (A peek is one look: it is there off his last step or he moves on.)
      const lookWindow = paNoBite(state, cur) ? PA_NOBITE_LOOK : LOOK_TIME;
      if (!last && (reads[idx].peek || state.t - ai.since.get(cur.id) >= lookWindow)) ai.spent.add(cur.id);
      // A route that has run out of field isn't a read: he passes over it at once. (13 Leak Shot's leak to
      // the flat is at the sideline by the time he is set on the long fake.)
      // (Holding the next read to his next hitch was tried and isn't kept: on 13 Leak Shot it gave back the
      // gain on first and 10, 14.8 yards a call to 11.6, for four points of third and 8.)
      else if (!last && view.noRoom) {
        ai.spent.add(cur.id);
        note(ai, state, "noRoom", { id: cur.id });
        ai.nextThink = state.t;
      }
    } else waiting = !last && !passedOver;
  }

  // Out of time or the rush is home: anyone at all, then the ball in the
  // stands or the sack.
  const screen = playFamily(state) === "screen";
  const out = state.t > (screen ? state.beats[0] : state.lastBeat) + 0.5 && !waiting;
  // A screen invites the rush: with a rusher on him before the screen man is
  // out, he gives ground, and only at the last moment dumps it or eats it.
  if (screen && pressure === "hurried" && cur && cur.status !== "blocking" && !onTime(state, cur)) {
    if (state.pressure.ttc > 0.22) {
      command(state, { type: "move", x: 0, y: -1 });
      ai.nextThink = state.t + 0.05;
      return;
    }
    if (cur.status !== "check" && cur.route && state.t > cur.route.delay + 0.3) {
      const view = look(ai, state, cur);
      if (view.open >= SCREEN_BAR) return void throwIt(ai, state, view, "underPressure");
    }
  }
  // On a call that leaves him no time to wait (men kept in, or everyone out), once he is past his last
  // hitch he doesn't stand there with a loose rusher closing: he takes what is there or gets rid of it.
  // (While the pocket holds, on a fake the defense bought, he keeps looking.) A long drop gives the rush
  // more time than that: set, with a loose rusher about to be on him, he doesn't hitch up into the sack.
  const clock = !screen && thinCall(state) && pressure !== "hurried" ? rushClock(state) : 9;
  // (Not on the boot, where the end is left free by design and he plays him by BOOT_RUN and BOOT_HURRIED.)
  const onTheClock = (state.t > state.lastBeat + ON_TIME && clock < CLOCK) || (state.qbSet && !state.drop.boot && clock < SET_CLOCK);
  if (pressure === "hurried" || out || onTheClock) {
    if (ai.force == null) ai.force = ai.dice.chance(0.2 + 0.4 * p.aggression);
    let best = null;
    let dump = null;
    let single = null;
    for (const rd of reads) {
      const r = byId[rd.id];
      if (!r || r.status === "blocking" || !onTime(state, r)) continue;
      const view = look(ai, state, r, { glance: r.id !== eyeId });
      // A late heave downfield has to be wide open; underneath he'll take less.
      const worth = isTrick(state) ? view.open : view.open - LATE_DEEP * (keptIn(state) ? SHOT_SHARE : 1) * clamp((view.depth - 10) / (DEEP - 10), 0, 1);
      // With time, the checkdown waits its turn: it is always the most open man, and the last one he wants.
      if (pressure !== "hurried" && r.route && r.route.check) dump = { ...view, worth };
      else if (!best || worth > best.worth) best = { ...view, worth };
      // The most open man downfield, as he looks, whatever the depth.
      if (!(r.route && r.route.check) && (!single || view.open > single.open)) single = view;
    }
    // The longer he holds it, the tighter the window he'll try.
    const held = clamp((state.t - state.lastBeat - 0.5) / 1.2, 0, 1);
    const hurried = pressure === "hurried";
    const rushed = hurried || onTheClock;
    const floor = screen
      ? SCREEN_BAR
      : hurried
        ? (ai.force ? FORCE_BAR : HURRIED_BAR)
        : onTheClock
          ? ON_CLOCK_BAR
          : LATE_FLOOR - 0.2 * held * (0.5 + p.aggression);
    // When on the clock (not hurried) with an open checkdown and a tight downfield window, take the checkdown.
    if (dump && (!best || best.worth < floor || (onTheClock && !hurried && best.open < 0.6 && dump.open > best.open + 0.3))) best = dump;
    if (best && best.worth >= floor) return void throwIt(ai, state, best, rushed ? "underPressure" : "late");
    // A screen that's covered goes in the dirt: he was never going to hold it.
    if (screen && (hurried || state.t > state.beats[0] + 1.2)) return void throwAway(ai, state, "screenCovered");
    // Men kept in against a pressure (five or more coming): the routes that are out are one on one with no
    // help behind them. He takes the best of them on time before he throws it away.
    if (rushed && !screen && keptIn(state) && blitzed(state) && single && single.open >= ONE_ON_ONE) return void throwIt(ai, state, single, "oneOnOne");
    // Nothing there. With the rush on him, or on the clock, he goes to throw it away (whether he gets it
    // out is the rush's say: heldUp); with time he gives it a little longer first.
    if (rushed || state.t > Math.min(state.lastBeat + (isTrick(state) ? 0.8 : GIVE_UP), Math.max(HOLD, state.lastBeat + 0.6))) return void throwAway(ai, state, hurried ? "pressure" : "nothingThere");
  }
}
