// The defender an option leaves unblocked, and the man with the ball reading him.
// The defender makes up his mind who he is taking before he shows it; the reader
// only sees how he moves, so he gets it right most of the time and not always.
import { FIELD_WIDTH } from "../../../qb/js/sim/field.js";
import { clamp } from "../../../qb/js/sim/geom.js";
import { hypot } from "../../../qb/js/sim/math.js";
import { steer, brake } from "../../../qb/js/sim/players.js";
import { COVERAGES } from "../../../qb/js/sim/defense.js";
import { findRead } from "./ball-steps.js";
import { stepPassDefender } from "./pass-play.js";

const TAKES_GIVE = 0.5; // how often the read man takes the man who would get the ball
const PLAYS_BOTH = 0.12; // and how often he waits between the two instead
const SEES = 0.7; // how far off the reader judges his movement, yards a second
const SEES_FRONT = 1.15; // and that of an end, in the crowd at the line
const SEES_TACKLE = 0.75; // a tackle is right in front of him
const SEES_DEEP = 0.8; // and a man off the ball has only one way to come
const WIDENS = 0.75; // yards a second a man on the line drifts outside when he stays home
const TURNS_AT = 1.4; // yards a second off that, to where the back is going, that say he took him
const TACKLE_AT = 0.85;
const COMES_AT = 0.5; // yards a second up to the line that say a man off the ball is playing the run
const THROWS_AT = 0.1; // with a throw behind him, any step up will do

const ALONG = { keep: -0.3, give: 3, both: 1.2 }; // yards outside the quarterback he stays, by who he will take
const SHUFFLES = 1.2; // yards an end goes after a quarterback who starts away from him
const COMES_FROM = 7; // yards at which a man who stayed home goes for one of the two

export function planReads(state, steps) {
  const lean = (state.runCred - 0.5) * 0.7;
  const manned = COVERAGES[state.coverageKey].family === "C1" || COVERAGES[state.coverageKey].family === "C0";
  for (const step of steps) {
    if (!step.read) continue;
    const d = findRead(state.defense, step.read);
    step.man = d;
    if (!d || d.option) continue;
    const front = d.pos === "DL" || d.pos === "EDGE";
    // An end hunts the back and a linebacker fits the run more the more they expect
    // it. With nobody behind him in zone, the pitch is somebody else's to take.
    // A corner or safety has the outside, so he leaves it less often.
    const outside = d.pos === "CB" || d.pos === "S" ? 0.2 : 0;
    let p = step.mode === "pitch" ? TAKES_GIVE + outside - 0.05 + (manned ? -0.12 : 0.08) : TAKES_GIVE + lean + (front ? (manned ? 0.08 : -0.04) : manned ? 0.06 : -0.02);
    p = clamp(p, 0.15, 0.85);
    const roll = state.dice.next();
    const takes = state.dice.chance(PLAYS_BOTH) ? "both" : roll < p ? "give" : "keep";
    d.option = { step, takes, front, from: 0.1 + state.dice.range(0, 0.12), done: false };
    d.leave = true;
  }
}

// Where the pitch will be caught. Until the runner is outside the man with the ball
// that is the spot he is running to: chasing him there would look like chasing both.
function pitchGoesTo({ actor, to, spot, meet }, lead) {
  const side = meet.x >= spot.x ? 1 : -1;
  return (to.x - actor.x) * side < 1 ? meet : { x: to.x + to.vx * lead, y: to.y + to.vy * lead };
}

// Whether the man with the ball is still on his way away from where he will pitch it.
export const isTurning = ({ actor, turns, side }) => turns > 0 && (actor.track.i <= turns || actor.vx * side <= 0);

// How he plays it until the ball has gone one way or the other.
export function stepOptionMan(state, d, dt) {
  const { step, takes, front, from } = d.option;
  const { los } = state;
  const keeper = step.actor;
  const taker = step.to;
  if (state.t < from) {
    d.faceTarget = { x: keeper.x, y: keeper.y };
    brake(d, dt);
    return;
  }
  if (step.mode === "pitch") {
    const side = step.meet.x >= step.spot.x ? 1 : -1;
    if (step.turns && (isTurning(step) || (front && hypot(keeper.x - d.x, keeper.y - d.y) > COMES_FROM))) {
      // The quarterback starts away from him: his job is to stay home until he comes back.
      d.faceTarget = { x: keeper.x, y: keeper.y };
      // An end shuffles down the line after him at first, and back out as he turns.
      const down = front && keeper.track.i <= step.turns ? -side * SHUFFLES : 0;
      steer(d, d.lined.x + down, front ? los - 0.4 : d.lined.y, dt, { speedFrac: 0.35 });
      return;
    }
    if (step.waits && (taker.x - keeper.x) * side < 1) {
      // Until that man is around him he goes along with the quarterback.
      d.faceTarget = { x: keeper.x, y: keeper.y };
      steer(d, keeper.x + side * ALONG[takes], los + 1.5, dt, { speedFrac: 0.7 });
      return;
    }
    d.faceTarget = null;
    if (takes === "keep") steer(d, keeper.x + keeper.vx * 0.12, keeper.y + 0.2, dt, { arrive: false });
    else if (takes === "give") steer(d, clamp(pitchGoesTo(step, 0.35).x, 1, FIELD_WIDTH - 1), Math.max(los - 0.5, taker.y + 2.5), dt, { speedFrac: 0.88, arrive: false });
    else steer(d, keeper.x + side * 2.6, los + 0.3, dt, { speedFrac: 0.6 });
    return;
  }
  if (front) {
    if (takes === "give") {
      d.faceTarget = null;
      steer(d, taker.x + taker.vx * 0.3, Math.max(taker.y + 0.6, los - 2.4), dt, { speedFrac: 0.9, arrive: false });
    } else {
      d.faceTarget = { x: keeper.x, y: keeper.y };
      const wide = takes === "keep" ? 0.5 : -0.8;
      steer(d, d.lined.x + Math.sign(d.lined.x - state.ballX) * wide, los - 0.8, dt, { speedFrac: 0.4 });
    }
    return;
  }
  if (takes === "give") {
    d.faceTarget = null;
    steer(d, state.hit.x, los + 1, dt, { speedFrac: 0.85, arrive: false });
    return;
  }
  const r = state.way.rpo?.to;
  if (takes === "keep" && r) {
    // Dropping under the throw.
    d.faceTarget = { x: keeper.x, y: keeper.y };
    const end = r.route.pts[r.route.pts.length - 1];
    steer(d, clamp((r.x + end.x) / 2, d.lined.x - 7, d.lined.x + 7), los + 5.5, dt, { speedFrac: 0.85 });
  } else if (takes === "keep") stepPassDefender(state, d, dt);
  else {
    d.faceTarget = { x: keeper.x, y: keeper.y };
    steer(d, d.x + clamp(state.hit.x - d.x, -1, 1), d.y, dt, { speedFrac: 0.3 });
  }
}

// What the reader makes of him: does he take the man who would get the ball?
export function takesTheGive(state, step) {
  const d = step.man;
  if (!d || d.down > 0 || d.pair) return false;
  const toward = (x, y) => (d.vx * (x - d.x) + d.vy * (y - d.y)) / (hypot(x - d.x, y - d.y) || 1);
  if (step.mode === "pitch") {
    const { actor, to } = step;
    const off = state.way.dice.gauss(0, SEES);
    const there = pitchGoesTo(step, 0.4);
    const nearer = hypot(actor.x - d.x, actor.y - d.y) - hypot(to.x - d.x, to.y - d.y);
    return toward(there.x, there.y) - toward(actor.x, actor.y) + clamp(nearer * 0.6, -1.5, 4) + off > 0;
  }
  // Whoever stays home is still moving, so how fast he closes on the back says little
  // when the back runs at him. Which way he turns does.
  if (!d.option?.front) return -d.vy + state.way.dice.gauss(0, SEES_DEEP) > (state.way.rpo ? THROWS_AT : COMES_AT);
  const tackle = d.pos === "DL";
  const outside = Math.sign(d.lined.x - state.ballX) || 1;
  const after = Math.sign(step.to.x + step.to.vx * 0.3 - d.x) || 1;
  return (d.vx - WIDENS * outside) * after + state.way.dice.gauss(0, tackle ? SEES_TACKLE : SEES_FRONT) > (tackle ? TACKLE_AT : TURNS_AT);
}
