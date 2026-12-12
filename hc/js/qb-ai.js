import { command, leadPoint, earliestRelease, routeReady, autoThrowType, readSnapshot } from "../../qb/js/sim/engine.js";
import { throwSpeed } from "../../qb/js/sim/ball.js";
import { CONCEPTS } from "../../qb/js/sim/offense.js";
import { clamp } from "../../qb/js/sim/geom.js";
import { FIELD_WIDTH } from "../../qb/js/sim/field.js";

// The simulated quarterback. He works the progression in order: as each
// route comes on time he judges the window he sees, with some error, and
// throws it or moves on. A free rusher makes him throw hot if he saw it
// coming; under pressure he checks down, throws it away or takes the sack.
// He is a solid starter, not a star. Windows are on the engine's scale
// (readSnapshot `open`: 1 is about three yards clear with the lane free).
export const QB_PROFILE = {
  processing: 0.72, // how true his picture of a window is, and how fast he sees a free rusher
  poise: 0.72, // getting rid of the ball instead of taking the sack
  aggression: 0.5, // how tight a window he will throw into
  deepBall: 0.9, // how well he places a ball that travels 20 yards and more (0 to 1)
  arm: 56, // the farthest he will try to throw it, in yards from where he stands
};

// Quick routes with no break to wait for.
const FROM_THE_SNAP = new Set(["slant", "flat", "arrow", "glance", "shallow", "meshHigh", "meshLow"]);
const THINK = 0.1; // seconds between looks at the picture
const OPEN_ENOUGH = 0.85; // how open a read has to look for him to throw it on time
const LAYER = 9; // yards downfield where, on the boot, he puts touch on the ball
const DEEP = 20; // yards downfield where a throw counts as a deep ball
const INTERMEDIATE = 13; // yards downfield past which a window has to look more open the deeper it is
const DEEP_BAR = 0.1; // how much more open a deep ball has to look
const LOOK_TIME = 0.4; // seconds a read gets before he comes off it
const LATE_FLOOR = 0.55; // the window he'll take once the progression is done
const LATE_DEEP = 0.5; // how much more open a late deep ball has to look
const GIVE_UP = 1.8; // seconds past his last hitch before he throws it away
const UNDER = 0.4; // how much more open a man looks on a throw of 4 yards or less when only his separation is tight (none by 8 yards)
const SHOT_SHARE = 0.6; // on a call with men kept in to protect, the share of the deep-ball premium a window still has to clear
const ON_TIME = 0.2; // seconds past his last hitch from which, on a call with men kept in or everyone out, he gets rid of it once a loose rusher is closing
const HOLD = 4.3; // seconds after the snap he won't hold it past, whatever the drop (a long fake leaves less time after it)
const CLOCK = 1.7; // seconds from a loose, closing rusher at which, on such a call, he stops waiting
const ONE_ON_ONE = 0.4; // how open the best man has to look for him to take a one-on-one with a rusher loose
const FEEL = 1.3; // seconds from a loose, closing rusher inside which he may not get the ball out
const HOME = 0.7; // seconds from that rusher at which a starter never does
const HELD_MARGIN = 0.3; // seconds past that rusher's arrival before he can try again, if the rusher was slowed
const BLIND = 0.8; // how often he misses the defender sitting in the lane
const ERR = 0.8; // how far off his picture of a window can be, at no processing at all
const PLACEMENT_SHORT = 0.6; // yards his ball is off the spot on a throw of 8 yards or less, on top of the engine's own error
const PLACEMENT = 0.8; // the same at 16 yards and beyond
const FAR = 18; // yards in the air where his placement starts to go
const BOOT_RUN = 0.45; // seconds: an unblocked rusher this close on the boot and he runs for it
const BOOT_HURRIED = 0.3; // seconds: this close and he has to get rid of it
const CHECK_OUT = 1; // yards past the line the checking back has to be for the checkdown, with a clean pocket
const TOP_DEEP = 12; // yards downfield from which the engine's picture judges the man over the top of a led ball itself
const HANG = 0.6; // seconds in the air past which he has to judge who can close on the ball
const CLOSE_REACT = 0.35; // seconds he gives a defender to see the throw and turn
const CLOSE_SPEED = 0.7; // the share of his top speed a defender averages getting there
const CLOSE_YARDS = 2.4; // yards short of the ball that look fully open
const HOT_BAR = 0.4; // the hot throw against a free rusher goes unless his man is covered
const RPO_BAR = 0.5; // the RPO's throw behind the conflict defender
const HURRIED_BAR = 0.5; // with the rush on him he takes less
const FORCE_BAR = 0.2; // and, some snaps, almost anything
const TRICK_BAR = 0.7; // a trick play is called to take the shot
const SCREEN_BAR = 0; // a screen is thrown unless the window looks this bad (a defender sitting on it)
const SIDELINE = 1.6; // yards from the sideline where he won't put the ball

// `dice` is his own stream (snap.js seeds it from the snap's seed), never the snap's: the engine's dice stay
// the engine's (scripts/qb-state-dice.test.js).
export function createQb(dice, profile = QB_PROFILE) {
  return { dice, profile, nextThink: 0, bias: new Map(), seen: new Map(), since: new Map(), spent: new Set(), reads: [], readsFrom: null, hot: null, rpo: null, force: null, nerve: null, heldUntil: null, threw: null, log: [] };
}

function note(ai, state, kind, extra = {}) {
  ai.log.push({ t: state.t, kind, ...extra });
}

// How open a throw to `r` looks. The picture is the engine's own
// (readSnapshot: his separation now and half a second on, and the lane), the
// same one the answer keys and the grade read; where the ball would be caught
// is the engine's lead (leadPoint).
export function windowFor(state, r, type, snapshot = readSnapshot(state)) {
  const qb = state.qb;
  const P = leadPoint(state, r, type);
  const dist = Math.hypot(P.x - qb.x, P.y - qb.y);
  const T = Math.max(0.18, dist / throwSpeed(type, dist, state.knobs.arm));
  const seen = snapshot.find((x) => x.id === r.id);
  let open = seen ? seen.open : 0;
  // The same window without the man sitting under the throw (what he sees
  // when he misses that defender).
  let noLane = seen ? clamp(seen.sep / 3.2, 0, 1.4) : 0;
  // (Missing the man in the lane doesn't hide a man over the top: where the engine's picture is under both
  // its separation and its lane, it is the cap for a defender who gets to a ball led downfield.)
  if (seen && seen.open < clamp(Math.min(seen.sep / 3.2, seen.lane / 2.4 + 0.25), 0, 1.4) - 1e-6) noLane = Math.min(noLane, seen.open);
  // No room left: the catch point is on the sideline.
  if (P.x < SIDELINE || P.x > FIELD_WIDTH - SIDELINE) open = noLane = 0;
  // A ball that hangs in the air gives the defense time: he judges who can
  // get to the catch point before it does, at a run, and how short of it
  // they would be. (His judgment of a closing defender, not a model of one.)
  if (T > HANG && P.y - state.los < TOP_DEEP) {
    for (const d of state.defense) {
      if (d.rush && d.rush.phase !== "dropped") continue;
      const dx = P.x - d.x;
      const dy = P.y - d.y;
      const far = Math.hypot(dx, dy);
      // A defender already running at the spot gets there at that pace, and hasn't the throw to read.
      const toward = far > 0.01 ? (d.vx * dx + d.vy * dy) / far : 0;
      const pace = Math.max(d.attrs.speed * CLOSE_SPEED, toward);
      const short = (far / pace + (toward > d.attrs.speed * 0.5 ? 0.06 : CLOSE_REACT) - T) * d.attrs.speed;
      const cap = clamp(short / CLOSE_YARDS, 0, 1.4);
      open = Math.min(open, cap);
      noLane = Math.min(noLane, cap);
    }
  }
  return { P, T, dist, depth: P.y - state.los, sep: seen ? seen.sep : 0, lane: seen ? seen.lane : 0, open, noLane };
}

// Whether the route is far enough along to throw: the engine's rule, the one
// the answer keys use (routeReady). On the boot he waits for the flat to turn
// upfield on its last leg, with him rolled out to it.
function onTime(state, r) {
  const route = r.route;
  if (route && r.status !== "settled" && state.drop.boot && FROM_THE_SNAP.has(route.key)) {
    const n = route.pts.length;
    const corner = n >= 2 ? route.pts[n - 2] : null;
    const past = corner ? Math.hypot(r.x - corner.x, r.y - corner.y) : 9;
    return route.idx >= n - 1 && past >= 1 && Math.hypot(r.x - state.qb.x, r.y - state.qb.y) >= 4;
  }
  if (!routeReady(r)) return false;
  // The back who checks and releases is a throw once he is out past the line. With time, he doesn't dump
  // it to a man still in the backfield.
  if (route && route.check && r.status !== "settled" && state.pressure.level === "clean" && r.y < state.los + CHECK_OUT) return false;
  // The engine lets a short route go from the snap. He lets one with a break
  // in it get to the break first: a slant thrown off the line goes nowhere.
  return !route || r.status === "settled" || !!route.check || route.pts.length < 2 || route.idx >= 1;
}

// One look at a receiver: the real window plus his error. Now and then he
// doesn't see the defender sitting in the lane, which is how picks happen.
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
  if (!ai.bias.has(r.id)) ai.bias.set(r.id, { err: ai.dice.gauss(0, 0.08 + ERR * (1 - p.processing)), blind: ai.dice.chance(BLIND * (1 - p.processing)) });
  const b = ai.bias.get(r.id);
  const pressure = state.pressure.level;
  const jitter = ai.dice.gauss(0, (pressure === "clean" ? 0.04 : 0.12) + (glance ? 0.12 : 0));
  // Underneath, a defender a step off his man is still a completion: on a
  // short throw it is the lane that has to be clear, so the man looks more
  // open than his separation says.
  const under = w.open <= 0 ? 0 : UNDER * clamp((8 - w.depth) / 4, 0, 1);
  // Blind to the lane: he sees the man on his receiver and not the one sitting under the throw.
  const seen = b.blind ? w.noLane + under : Math.min(w.open + under, Math.max(w.open, clamp(w.lane / 2.4 + 0.25, 0, 1.4)));
  const view = { id: r.id, type, open: w.dist > p.arm ? -1 : seen + b.err + jitter, real: w.open, depth: w.depth, dist: w.dist, t: state.t };
  ai.seen.set(r.id, view);
  return view;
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
function bar(ai, state, view, { last, alert }) {
  // A trick play is called to take the shot: he lets it go unless his man is blanketed.
  if (isTrick(state)) return TRICK_BAR;
  // A screen is thrown unless a defender has jumped it: the blockers out in
  // front are there for the men near the catch.
  if (CONCEPTS[state.concept].family === "screen") return SCREEN_BAR;
  let b = OPEN_ENOUGH + (0.5 - ai.profile.aggression) * 0.3;
  // The farther downfield, the more open it has to look.
  b += DEEP_BAR * (keptIn(state) ? SHOT_SHARE : 1) * clamp((view.depth - INTERMEDIATE) / (DEEP - INTERMEDIATE), 0, 1);
  if (alert) b += 0.08;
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
    best = Math.min(best, Math.hypot(r.x - state.qb.x, r.y - state.qb.y) / Math.max(4, r.attrs.speed * 0.9));
  }
  return best;
}

// The back's screen (the slow one, behind a releasing line), as opposed to a
// bubble or a tight end screen, which go out at once.
function backScreen(state) {
  const man = state.reads.length ? state.byId[state.reads[0].id] : null;
  return CONCEPTS[state.concept].family === "screen" && !!man && !!man.route && man.route.key === "screen";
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
    const d = Math.hypot(dx, dy) || 1e-6;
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
  if (ai.heldUntil != null || CONCEPTS[state.concept].family === "screen" || state.drop.boot) return false;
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
  // more the farther it goes (a screen is a toss). The long ball is the
  // hardest one to place.
  const far = view.dist || 0;
  const sd = (CONCEPTS[state.concept].family === "screen" ? 0 : PLACEMENT_SHORT + (PLACEMENT - PLACEMENT_SHORT) * clamp((far - 8) / 8, 0, 1)) + Math.max(0, far - FAR) * (0.14 - 0.13 * ai.profile.deepBall) + Math.max(0, far - 36) ** 2 * 0.008;
  const offset = sd > 0 ? { x: ai.dice.gauss(0, sd), y: ai.dice.gauss(0, sd * 1.2) } : null;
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
  if (CONCEPTS[state.concept].family === "screen" || state.drop.rpo || state.drop.boot || !keptIn(state) || state.reads.length >= 3) return ai.reads;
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
  if (state.hotFree && state.hotId && !state.drop.boot && CONCEPTS[state.concept].family !== "screen") {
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
  // A rhythm throw can come out on his last step, before his feet are set.
  const first = reads.length ? byId[reads[0].id] : null;
  const lastStep = !ready && state.drop.fake && !state.drop.boot && state.t >= state.beats[0] - 0.3 && first && first.route && FROM_THE_SNAP.has(first.route.key) && !ai.spent.size;
  if (pressure !== "hurried" && lastStep) {
    if (first.status !== "blocking" && onTime(state, first)) {
      const view = look(ai, state, first);
      if (view.open >= bar(ai, state, view, { last: false, alert: state.tagId === first.id }) + 0.1) throwIt(ai, state, view, "first");
    }
    return;
  }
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
  const cur = idx >= 0 ? byId[reads[idx].id] : null;
  const last = idx === lastIdx && reads.length > 1;
  let waiting = false;
  if (cur && cur.status !== "blocking") {
    if (onTime(state, cur)) {
      if (!ai.since.has(cur.id)) ai.since.set(cur.id, state.t);
      const view = look(ai, state, cur, { glance: cur.id !== eyeId });
      const alert = state.tagId === cur.id;
      if (view.open >= bar(ai, state, view, { last, alert })) {
        // (His last read is a checkdown only when it is a man underneath.)
        const why = alert ? "alert" : last && view.depth < 8 ? "checkdown" : idx === 0 ? "first" : "progression";
        return void throwIt(ai, state, view, why);
      }
      // (A peek is one look: it is there off his last step or he moves on.)
      if (!last && (reads[idx].peek || state.t - ai.since.get(cur.id) >= LOOK_TIME)) ai.spent.add(cur.id);
    } else waiting = !last && !passedOver;
  }

  // Out of time or the rush is home: anyone at all, then the ball in the
  // stands or the sack.
  const screen = CONCEPTS[state.concept].family === "screen";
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
  // (While the pocket holds, on a fake the defense bought, he keeps looking.)
  const onTheClock = !screen && thinCall(state) && pressure !== "hurried" && state.t > state.lastBeat + ON_TIME && rushClock(state) < CLOCK;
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
    const rushed = pressure === "hurried" || onTheClock;
    const floor = screen ? SCREEN_BAR : rushed ? (ai.force ? FORCE_BAR : HURRIED_BAR) : LATE_FLOOR - 0.2 * held * (0.5 + p.aggression);
    if (!best || best.worth < floor) best = dump;
    if (best && best.worth >= floor) return void throwIt(ai, state, best, rushed ? "underPressure" : "late");
    // A screen that's covered goes in the dirt: he was never going to hold it.
    if (screen && (pressure === "hurried" || state.t > state.beats[0] + 1.2)) return void throwAway(ai, state, "screenCovered");
    // Men kept in against a pressure (five or more coming): the routes that are out are one on one with no
    // help behind them. He takes the best of them on time before he throws it away.
    if (rushed && !screen && keptIn(state) && blitzed(state) && single && single.open >= ONE_ON_ONE) return void throwIt(ai, state, single, "oneOnOne");
    // Nothing there. With the rush on him, or on the clock, he goes to throw it away (whether he gets it
    // out is the rush's say: heldUp); with time he gives it a little longer first.
    if (rushed || state.t > Math.min(state.lastBeat + (isTrick(state) ? 0.8 : GIVE_UP), Math.max(HOLD, state.lastBeat + 0.6))) return void throwAway(ai, state, pressure === "hurried" ? "pressure" : "nothingThere");
  }
}
