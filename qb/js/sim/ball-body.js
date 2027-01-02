// The ball in flight meets bodies and raised hands. Recorded in
// state.reaches and state.ballTouch.
//
// Each step the stretch of flight just covered is swept against every man
// near it: his torso, his helmet and, when he has put them up, his hands.
// What the touch does follows from where on him the ball met.

import { GRAVITY, FIELD_WIDTH, END_LINE_OPP } from "./field.js";
import { clamp } from "./geom.js";
import { hypot, sin, cos } from "./math.js";
import { createRng } from "./rng.js";
import { bulkOf } from "./solid-read.js";
import { flightTime, feelArm, feelZ } from "./ball.js";
import { loftFlip } from "./screen-space.js";

export const FLIGHT_BODY = {
  on: true,
  // The stretch of flight judged here: from `first` seconds after release
  // to `lastYd` yards before the catch point (never more than `last`
  // seconds). A body in the way counts on to `bodyYd` before it. Teammates
  // count only to `last` seconds before arrival.
  first: 0.08,
  last: 0.12,
  lastYd: 1.4,
  bodyYd: 1.1,
  late: 0.7, // share of a hand's chance left at the very end of that stretch
  // The catch settles its contest this long before arrival (catch-body.js
  // CATCH_BODY.lead) and moves one defender (`b.meet.def`). His play on the
  // ball from then on is the catch's.
  meet: 0.55,
  meetNear: 1.6, // reading ahead: a man expected this near the catch may be that one
  meetShare: 0.3, // and how often he is

  // Shapes, in yards.
  ball: 0.08, // the ball's own half width
  torso: 0.75, // share of his bulk radius that is trunk
  low: 0.45, // below this the ball goes between legs
  helmet: 0.18,
  crown: 0.08, // yards over the helmet that still graze it
  neck: 0.28, // trunk ends this far under the top of the helmet
  crouch: 0.3, // how much lower a lineman plays in the rush
  lean: 0.04, // and a man running hard
  fore: 0.3, // how far ahead of his middle a defender carries his helmet
  foreRush: 0.15, // and a rusher
  foreRun: 0.04, // and more for each yd/s the rusher is running
  foreChest: 0.6, // share of that his chest is ahead
  foreDrop: 0.08, // how much lower than `tall` that helmet is carried
  foreWide: 0.8, // share of the trunk's width out there
  shoulder: 0.42, // under the top of the helmet
  arm: 0.92, // share of his `arm` a hand really gets to
  high: 0.55, // share of sideways reach left at full height
  hand: 0.17, // half width one hand covers
  hands: 0.25, // and two together
  front: 0.38, // how far ahead of his middle he meets a ball coming at him

  // Seeing it and getting there.
  react: 0.45, // share of his usual delay before his hands start, eyes on the passer
  blind: 0.3, // seconds more with his back turned
  rise: 0.14, // seconds for the hands to come all the way up
  lead: 0.38, // seconds before the ball that a reach is written
  settle: 0.14, // seconds before the ball that his hands are committed
  handBy: 0.24, // and that he has chosen which hand
  // A defender who sees a ball coming at his helmet or chest gets his hands
  // in front of it.
  guard: 0, // sight over which he does (side-on counts)
  guardFrom: 0.1, // seconds into the flight from which he can
  guardRush: true, // and a free rusher the passer couldn't clear
  guardRushFrom: 0.12, // seconds into the flight before which it comes off his helmet or pads
  // A chaser with his back turned, near the catch, may look round for it.
  lookNear: 3, // yards short of the catch inside which he does
  lookShare: 0.35, // share of such men who do
  lookFrom: 0.4, // seconds into the flight from which he can
  lookLead: 0.25, // seconds before the ball that he does
  lookMore: 0.4, // yards further out that a reach of his is marked as one
  again: 0.05, // seconds between looks at where the ball will pass him, until then
  after: 0.3, // and how long the hands stay up after it
  tryWide: 0.35, // yards past his reach at which he still puts a hand out
  step: 0.25, // most yards he steps toward it
  stepAcc: 6, // yd/s/s he can turn across his path with
  stepFrom: 0.35, // yards off the line inside which he doesn't step
  // A man chasing the catch from underneath with his back to the passer
  // bends his run to the receiver's hip, off the ball's line.
  bend: 0.5, // yards off the line he aims to pass at
  bendAcc: 9,
  bendMost: 2,
  bendFrom: 0.45, // sight under which he does
  bendLook: 0.8, // seconds ahead
  bendNear: 4.5, // yards short of the catch inside which he does
  bendPace: 3, // yd/s along the throw from which he is chasing

  // Whether a hand gets there.
  sure: 0.97, // square on, set, with time
  core: 0.45, // yards off his middle inside which he needn't stretch
  stretch: 0.8, // share lost at full stretch
  snug: 0.6, // share of every other cost spared on a ball right at a man who sees it
  overhead: 0.15, // share lost at full height
  turned: 0.25, // share left with his back to the passer
  hot: [18, 28], // ball speeds (yd/s) over which it gets harder
  hotCost: 0.08,
  moving: 0.12, // share lost at a full run
  chase: 0.2, // share lost running away from the passer, the ball coming over his shoulder
  chaseFrom: 3, // yd/s along the throw from which that starts
  chaseFull: 7,

  // Holding on to one square in the hands.
  both: 0.5, // yards off his middle inside which he uses both hands
  pick: 0.55,
  pickHigh: 2.5, // above this it is fingertips
  tipMost: 7, // yd/s at most that a tipped ball leaves with

  // Rushers.
  bat: 0.32, // chance a free rusher under the throw gets his hands up
  batHeld: 0.02, // and one in a block
  batScreen: 0.25, // share of that on a screen, where he is chasing the passer
  batRun: 0.12, // and on a run fake, where he is playing the run
  batWide: 0.75,
  batFrom: 0.12, // seconds into the flight before which he can't get a hand up
  batHeldFrom: 0.14, // and before which one in a block can't meet it
  batFar: 0.45, // seconds into the flight past which he no longer tries
  batLeft: 3, // nor this many yards or fewer short of the catch
  batSure: 0.75,
  batTop: 0.2, // yards under full reach a rusher's hands get
  batHeldTop: 0.2, // and more off that in a block

  // Teammates.
  clear: 0.12, // yards of daylight the passer wants past a teammate
  lift: 0.45, // most he raises the catch height
  liftTo: 2.15,
  slot: 0.12, // most he raises the release
  hang: 0.1, // most share of flight time he adds
  round: 0.6, // most yards he moves the aim sideways
  duck: 0.25, // how far a teammate ducks under a ball
  give: 0.3, // and how far he leans out of its way

  // Over the helmet of a rusher or of a defender with his back turned.
  skim: 0.45, // most yards of lift where it passes him that he tries for
  skimClear: 0.06, // yards of daylight he wants over it
  skimWide: 0.15, // yards beside a rusher inside which he still minds him
  skimMore: 0.15, // and beside a coverage defender for each second of flight
  skimLift: 0.25, // most he raises the catch height for it, after adding arc
  skimTo: 2.0,
  skimRound: 0.4, // most yards he moves the aim sideways for it
  skimRisk: 0.5, // share of such a body hit left when reading ahead
  // On a called screen the rush is let through and turns after the ball,
  // which comes down low over it. There the passer clears a helmet by more,
  // and a free rusher takes a ball that would still graze his.
  screenChase: 5.5, // yd/s/s a rusher turns after the catch with
  screenPace: 7, // yd/s he chases it at
  screenClear: 0.24, // yards of daylight wanted over his helmet
  screenWide: 0.1, // yards beside it inside which he is minded
  screenMore: 0.8, // and more for each second of flight
  screenLate: 0.03, // share of that flight later that it may pass him
  screenLast: 0.6, // yards short of the catch that he still lifts over one
  screenLift: 0.45, // most the catch height is raised for it
  screenLag: 0.1, // seconds the ball is drawn staying in the hand (motion.js RELEASE)
  screenFore: 1.2, // share of `foreAcross` his helmet is drawn ahead
  screenGraze: 0.07, // yards more over his helmet that a free rusher takes
  screenGrazeWide: 0.22, // within this many yards of its middle
  screenGrazeLead: 0.12, // when he has this many seconds to see it coming

  // Reading a lane ahead of time.
  carry: 0.25, // seconds past his reaction that he runs on as he was
  close: 5, // yd/s he is then expected to break on the catch with
  keep: 0.5, // and the share of his old run he keeps meanwhile
  blur: 0.3, // yards of doubt in where the ball goes
  wind: 0.15, // seconds from the press to the release
  scatter: 0.8, // more doubt at the catch point before it has left the hand
  scatterPer: 0.02, // and for each yard thrown
  doubt: 1.0, // and more for each second he has to move
};

const F = FLIGHT_BODY;
const RELEASE_Z = 2.2;
const TICK = 1 / 60; // the flight is judged before the men move on this step
const FLIP_Z = 1.0;
const STEP_WIDE = 2.2; // yards off the line inside which he steps toward it
const CATCH_Z = { bullet: 1.5, touch: 1.65, lob: 1.8 };

export const flightOn = (state) => !!state && state.solid === 1 && F.on;

const rushing = (d) => !!d.rush && d.rush.phase !== "dropped";
const heldUp = (state, d) => (!!d.rush && d.rush.phase === "engaged") || d.blockedUntil > state.t;
const down = (p) => p.down > 0;
const speed2 = (p) => (p.vx || 0) * (p.vx || 0) + (p.vy || 0) * (p.vy || 0);

// Top of his helmet as he is playing now.
export function topOf(p) {
  const B = bulkOf(p);
  if (rushing(p) || (p.side === "O" && (p.pos === "OL" || p.status === "blocking"))) return B.tall - F.crouch;
  const v2 = speed2(p);
  return B.tall - F.lean * Math.min(1, v2 / 49);
}

// Sideways reach from his middle at height z, or -1 out of reach.
export function spanAt(p, z, top) {
  const B = bulkOf(p);
  if (z > top || z < F.low) return -1;
  const sh = B.tall - F.shoulder;
  const arm = B.arm * F.arm;
  if (z <= sh) return z < 0.9 ? arm * (0.6 + 0.4 * ((z - F.low) / (0.9 - F.low))) : arm;
  const h = (z - sh) / Math.max(0.1, top - sh);
  return arm * Math.sqrt(1 - (1 - F.high * F.high) * h * h);
}

const reachOf = (p) => (p.attrs && p.attrs.reach) || bulkOf(p).reach;

// How well he sees a throw coming from (fx, fy): 1 square on, 0 back turned.
export function sightOf(d, fx, fy) {
  const dx = fx - d.x;
  const dy = fy - d.y;
  const l = Math.sqrt(dx * dx + dy * dy) || 1;
  const c = (cos(d.facing || 0) * dx + sin(d.facing || 0) * dy) / l;
  let see = clamp((c + 0.45) / 0.9, 0, 1);
  const e = d.faceTarget;
  if (e && see < 0.8 && (e.x - fx) * (e.x - fx) + (e.y - fy) * (e.y - fy) < 16) see = 0.8;
  return see;
}

// Seconds after release before his hands start.
const reactOf = (d, see) => ((d.ai && d.ai.ballReact) || 0.27) * F.react + (1 - see) * F.blind;

// Yards he can step across in `avail` seconds.
const stepIn = (avail) => (avail <= 0 ? 0 : Math.min(F.step, 0.5 * F.stepAcc * avail * avail));

const hotOf = (vh) => clamp((vh - F.hot[0]) / (F.hot[1] - F.hot[0]), 0, 1);

// Chance a coverage defender gets a hand on a ball passing `off` yards from
// his middle at height z, `avail` seconds after his hands start.
// `away` is how fast he runs along the throw.
function handChance(d, off, z, avail, see, vh, left = 1, away = 0) {
  if (avail <= 0) return 0;
  const top = reachOf(d);
  const span = spanAt(d, z, top);
  if (span <= 0 || off > span) return 0;
  const core = Math.min(F.core, span * 0.7);
  const k = off <= core ? 0 : (off - core) / (span - core);
  const B = bulkOf(d);
  const sh = B.tall - F.shoulder;
  const h = clamp((z - sh) / (top - sh), 0, 1);
  const up = Math.min(1, avail / F.rise);
  const run = Math.min(1, speed2(d) / 64);
  const late = left >= F.last ? 1 : 1 - (1 - F.late) * clamp((F.last - left) / 0.06, 0, 1);
  const chase = 1 - F.chase * clamp((away - F.chaseFrom) / (F.chaseFull - F.chaseFrom), 0, 1);
  let cost = 1 - late * chase * (F.turned + (1 - F.turned) * see) * (1 - F.hotCost * hotOf(vh)) * (1 - F.moving * run);
  if (see >= F.bendFrom) cost *= 1 - F.snug * clamp((F.core - off) / (F.core * 0.5), 0, 1);
  return clamp(F.sure * (1 - cost) * up * (1 - F.stretch * k * Math.sqrt(k)) * (1 - F.overhead * h * h * h), 0, 1);
}

// Chance he holds a ball met `off` yards from his middle, `miss` of the way
// out to his fingertips.
function holdChance(state, d, off, z, avail, see, vh, miss) {
  if (off > F.both || z > F.pickHigh || z < 0.8 || see < 0.4) return 0;
  const square = (1 - (off / F.both) * (off / F.both)) * (1 - miss * miss);
  const set = clamp(avail / (F.rise * 2), 0, 1);
  const hands = d.attrs && d.attrs.hands !== undefined ? d.attrs.hands : 0.55;
  const hawk = (state.knobs && state.knobs.ballHawk) || 1;
  return clamp(F.pick * (0.5 + hands) * hawk * square * set * see * (1 - 0.4 * hotOf(vh)), 0, 0.85);
}

const isScreen = (state, id) => !!state.screen && (!id || !state.screen.targetId || state.screen.targetId === id || !!(state.screen.men && state.screen.men[id]));
// Share of the usual try a rusher makes on this throw.
function batShare(state, id) {
  if (isScreen(state, id)) return F.batScreen;
  const D = state.drop;
  return D && (D.rpo || D.option || D.run || D.shovel) ? F.batRun : 1;
}
// A screen called as one, with no run faked.
const calledScreen = (state) => {
  const D = state.drop;
  return !!state.screen && !state.screen.option && !(D && (D.rpo || D.option || D.run || D.shovel));
};
const isFlip = (state, id) => !!(state.drop && state.drop.shovel && id && state.byId && state.byId[id] && state.byId[id].routeKey === "shovel");

// Chance a rusher puts his hands up for a ball passing `off` wide at `t`.
// `left` is yards from there to the catch.
function batTry(state, d, off, z, t, share, left) {
  if (t > F.batFar || t < F.batFrom || off > F.batWide || left < F.batLeft) return 0;
  const held = heldUp(state, d);
  if (z > batTop(d, held) || (held && t < F.batHeldFrom)) return 0;
  return (held ? F.batHeld : F.bat) * share;
}
const batTop = (d, held) => reachOf(d) - F.batTop - (held ? F.batHeldTop : 0);
function batChance(d, held, off, z, vh) {
  const span = Math.min(F.batWide, spanAt(d, z, batTop(d, held)));
  if (span <= 0 || off > span) return 0;
  const k = off / span;
  return F.batSure * (1 - 0.5 * k * k) * (1 - F.hotCost * hotOf(vh));
}

// ------------------------------------------------------------ reading

// Height of a throw `t` seconds in.
const zAt = (z0, vz0, t) => z0 + vz0 * t - 0.5 * GRAVITY * t * t;
const vzFor = (z0, z1, T) => (z1 - z0 + 0.5 * GRAVITY * T * T) / T;

// Seconds before arrival that hands stop playing it in flight.
const tailOf = (vh) => Math.min(F.last, F.lastYd / Math.max(1, vh));

// The share of a spread `w` wide about `off` that falls inside `r`.
function within(off, r, w) {
  if (r <= 0) return 0;
  const lo = Math.max(off - w, -r);
  const hi = Math.min(off + w, r);
  return hi > lo ? (hi - lo) / (2 * w) : 0;
}

// The defender most likely to be the one contesting the catch.
function contester(D, x, y, T) {
  let best = null;
  let least = F.meetNear;
  for (let i = 0; i < D.length; i++) {
    const d = D[i];
    if (rushing(d) || down(d)) continue;
    const ex = d.x + (d.vx || 0) * T - x;
    const ey = d.y + (d.vy || 0) * T - y;
    const e = Math.sqrt(ex * ex + ey * ey);
    if (e < least) { least = e; best = d; }
  }
  return best;
}

// How likely a throw from `from` to `to` is touched on the way. `to` may
// carry `id` (the receiver), `T` and `z`. `t` is seconds after release.
// Reads only.
export function laneRisk(state, from, to, type = "bullet") {
  const out = { risk: 0, pick: 0, by: null, t: 0, x: 0, y: 0, z: 0 };
  if (!state || !state.defense || !F.on) return out;
  let dx = to.x - from.x;
  let dy = to.y - from.y;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len < 1) return out;
  const id = to.id || null;
  const flip = isFlip(state, id);
  let T = to.T;
  let z1 = to.z;
  if (!(T > 0) || !(z1 > 0)) {
    const f = id && state.feel ? state.feel[id] : null;
    if (!(T > 0)) T = flightTime(type, len, ((state.knobs && state.knobs.arm) || 1) * (f ? feelArm(f, type, len) : 1));
    if (!(z1 > 0)) z1 = f ? feelZ(f, type) : CATCH_Z[type] || CATCH_Z.bullet;
  }
  const end = T - tailOf(len / T);
  if (end <= F.first) return out;
  const z0 = flip ? FLIP_Z : RELEASE_Z;
  const vz0 = vzFor(z0, z1, T);
  const vh = len / T;
  dx /= len;
  dy /= len;
  const screen = batShare(state, id);
  let clear = 1;
  let safe = 1;
  let worst = 0;
  const D = state.defense;
  const theirs = contester(D, to.x, to.y, T);
  // Read before the release: he moves on through the wind-up, and where the
  // ball really goes is still in doubt.
  const held0 = !!state.ball && state.ball.state === "held";
  const q = state.throwQueue;
  const wind = !held0 ? 0 : q && q.releaseT !== undefined ? clamp(q.releaseT - state.t, 0, 0.5) : F.wind;
  const spread = held0 ? F.scatter + F.scatterPer * len : 0;
  for (let i = 0; i < D.length; i++) {
    const d = D[i];
    if (down(d)) continue;
    const rx = d.x + (d.vx || 0) * wind - from.x;
    const ry = d.y + (d.vy || 0) * wind - from.y;
    let al = rx * dx + ry * dy;
    let off = ry * dx - rx * dy;
    if (al < -1 || al > len + 3) continue;
    const rush = rushing(d);
    if (rush) {
      if (al > F.batFar * vh + 1 || off > 2 || off < -2) continue;
    } else if (off > 9 || off < -9) continue;
    const vx = d.vx || 0;
    const vy = d.vy || 0;
    let t = clamp(al / vh, 0, T);
    let px = rx;
    let py = ry;
    let see = 1;
    let react = 0;
    let away = 0;
    if (rush) {
      px += vx * t * 0.5;
      py += vy * t * 0.5;
    } else {
      see = sightOf(d, from.x, from.y);
      react = reactOf(d, see);
      const own = ((d.ai && d.ai.ballReact) || 0.27) + (d.faceTarget ? 0 : 0.18);
      const c = Math.min(t, own + F.carry);
      px += vx * c;
      py += vy * c;
      const more = t - c;
      if (more > 0) {
        // Breaking on the catch point.
        const gx = dx * len - px;
        const gy = dy * len - py;
        const g = Math.sqrt(gx * gx + gy * gy) || 1;
        const go = Math.min(g, more * F.close) / g;
        px += gx * go + vx * more * F.keep;
        py += gy * go + vy * more * F.keep;
        away = ((gx * go) / more + vx * F.keep) * dx + ((gy * go) / more + vy * F.keep) * dy;
      } else away = vx * dx + vy * dy;
    }
    al = px * dx + py * dy;
    // (Once more for how far along the throw he has come meanwhile.)
    if (!rush && t < T && al / vh > t + 0.02) {
      const more = Math.min(al / vh, T) - t;
      const gx = dx * len - px;
      const gy = dy * len - py;
      const g = Math.sqrt(gx * gx + gy * gy) || 1;
      const go = Math.min(g, more * F.close) / g;
      px += gx * go;
      py += gy * go;
      al = px * dx + py * dy;
    }
    off = Math.abs(py * dx - px * dy);
    t = al / vh;
    // (Soft at the edge, where a little doubt puts him on either side.)
    const edge = rush ? 0.02 : 0.03 + 0.04 * t;
    if (t < F.first || t > end + edge) continue;
    const inside = clamp(0.5 + (end - t) / (2 * edge), 0, 1);
    const z = zAt(z0, vz0, t);
    const B = bulkOf(d);
    const w = F.blur * (0.5 + al / len) + spread * (al / len);
    const top = topOf(d);
    const ww = rush ? w : w + F.doubt * t * Math.min(1, 0.3 + speed2(d) / 16);
    // (A chaser with his back turned bends off the line.)
    if (!rush && see < F.bendFrom && F.bend > 0 && away >= F.bendPace && len - al < F.bendNear && !state.screen) {
      const w2 = clamp(t - 0.3, 0, F.bendLook);
      off = Math.max(off, Math.min(F.bend, off + 0.25 * F.bendAcc * w2 * w2));
    }
    let body = z < top + F.ball + F.crown && z > F.low ? within(off, (z > top - F.neck ? F.helmet : B.r * F.torso) + F.ball, ww) : 0;
    // (The passer lifts it over him where a little lift does.)
    if (body > 0 && !flip && F.skim > 0 && (rush || see <= F.guard) && top + F.ball + F.crown - z <= F.skimLift) body *= F.skimRisk;
    let hand = 0;
    let pick = 0;
    if (rush) {
      if (!flip) {
        const held = heldUp(state, d);
        const span = Math.min(F.batWide, spanAt(d, z, batTop(d, held)));
        if (span > 0 && off < span + w) {
          const mid = Math.min(off, span * 0.8);
          hand = within(off, span, w) * batTry(state, d, mid, z, t, screen, len - al) * batChance(d, held, mid, z, vh);
        }
      }
    } else {
      const avail = t - react;
      const span = spanAt(d, z, reachOf(d));
      if (avail > 0 && span > 0) {
        const near = see < F.bendFrom ? off : Math.max(Math.min(off, F.stepFrom), off - stepIn(avail));
        if (near < span + ww) {
          const mid = Math.min(near, span * 0.85);
          hand = within(near, span, ww) * handChance(d, mid, z, avail, see, vh, T - t, away);
          pick = hand * within(near, F.both, ww) * holdChance(state, d, Math.min(near, F.both * 0.7), z, avail, see, vh, 0.4);
        }
      }
    }
    const own = inside * (d === theirs && t > T - F.meet ? 1 - F.meetShare : 1);
    pick *= own;
    const p = (hand + (1 - hand) * body) * own;
    if (p <= 0.001) continue;
    clear *= 1 - p;
    safe *= 1 - pick;
    if (p > worst) {
      worst = p;
      out.by = d.id;
      out.t = t;
      out.x = from.x + dx * al;
      out.y = from.y + dy * al;
      out.z = z;
    }
  }
  out.risk = 1 - clear;
  out.pick = 1 - safe;
  return out;
}

// ------------------------------------------------------------ the throw

// Dice for this throw, one stream of their own.
function diceFor(state, id, t) {
  const set = state.setup || {};
  const which = set.throwSeed !== undefined ? set.throwSeed : `${id}:${Math.round(t * 60)}`;
  return createRng(`${set.seed ?? 1}:lane:${which}`);
}

// Where along a throw from (fx, fy) heading (ux, uy) at vh the ball passes
// `p`, who keeps running as he is. Fills `o`.
const PASS = { t: 0, al: 0, off: 0, x: 0, y: 0 };
function passBy(p, fx, fy, ux, uy, vh, T, since, o = PASS) {
  const vx = p.vx || 0;
  const vy = p.vy || 0;
  const rx = p.x - fx;
  const ry = p.y - fy;
  const al = rx * ux + ry * uy;
  const va = vx * ux + vy * uy;
  // al + va * (t - since) = vh * t
  const t = (al - va * since) / Math.max(4, vh - va);
  const dt = clamp(t, 0, T) - since;
  o.x = p.x + vx * dt;
  o.y = p.y + vy * dt;
  o.t = t;
  o.al = t * vh;
  o.off = (o.y - fy) * ux - (o.x - fx) * uy; // + to the left of the throw
  return o;
}

// Teammates a throw could meet.
function mates(state, b) {
  const L = [];
  const fx = b.from.x;
  const fy = b.from.y;
  const len = hypot(b.target.x - fx, b.target.y - fy) || 1;
  const nx = -(b.target.y - fy) / len;
  const ny = (b.target.x - fx) / len;
  const most = b.T * (1 + F.hang);
  const room = F.round + 1.5;
  const O = state.offense || [];
  for (let i = 0; i < O.length; i++) {
    const p = O[i];
    // Only those any of the tries in shapeThrow could come near.
    const a0 = (p.x - fx) * nx + (p.y - fy) * ny;
    const a1 = a0 + ((p.vx || 0) * nx + (p.vy || 0) * ny) * most;
    if (Math.min(a0, a1) >= room || Math.max(a0, a1) <= -room) continue;
    if (p === state.qb || p.id === b.targetId || down(p)) continue;
    L.push(p);
  }
  return L;
}

// How deep a throw cuts into teammates, in yards (0 clear).
function cutInto(L, fx, fy, tx, ty, T, z0, z1, pad) {
  const len = hypot(tx - fx, ty - fy) || 1;
  const ux = (tx - fx) / len;
  const uy = (ty - fy) / len;
  const vz0 = vzFor(z0, z1, T);
  let worst = 0;
  for (let i = 0; i < L.length; i++) {
    const p = L[i];
    const o = passBy(p, fx, fy, ux, uy, len / T, T, 0);
    if (o.t < F.first - 0.02 || o.t > T - F.last + 0.02) continue;
    const B = bulkOf(p);
    const wide = B.r * F.torso + F.ball + pad - Math.abs(o.off);
    if (wide <= 0) continue;
    const z = zAt(z0, vz0, o.t);
    if (B.tall + F.ball + pad - z <= 0) continue;
    const over = topOf(p) + F.ball + pad - z;
    if (over <= 0) continue;
    worst = Math.max(worst, Math.min(over, wide));
  }
  return worst;
}

// The passer throws over or round his own men where he can.
function shapeThrow(state, b, opts) {
  const L = mates(state, b);
  if (!L.length) return null;
  const { x: fx, y: fy } = b.from;
  const tx = b.target.x;
  const ty = b.target.y;
  const z0 = b.releaseZ;
  const z1 = b.catchZ;
  const pad = F.clear;
  const cut0 = cutInto(L, fx, fy, tx, ty, b.T, z0, z1, pad);
  if (cut0 <= 0) return null;
  const fixed = !!state.screen || opts.maxY != null || opts.minY != null || !!opts.flip;
  const up = Math.max(0, Math.min(F.lift, F.liftTo - z1));
  const len = hypot(tx - fx, ty - fy) || 1;
  const nx = -(ty - fy) / len;
  const ny = (tx - fx) / len;
  let best = { cut: cut0, cost: cut0 * 10, dz: 0, ds: 0, k: 1, sh: 0 };
  const weigh = (dz, ds, k, sh) => {
    const x = tx + nx * sh;
    const y = ty + ny * sh;
    if (sh && (x < 0.6 || x > FIELD_WIDTH - 0.6 || y > END_LINE_OPP - 0.4)) return;
    const cut = cutInto(L, fx, fy, x, y, b.T * k, z0 + ds, z1 + dz, pad);
    const cost = cut * 10 + dz * 0.6 + ds * 0.5 + (k - 1) * 4 + Math.abs(sh);
    if (cost < best.cost) best = { cut, cost, dz, ds, k, sh };
  };
  const hangs = fixed ? [1] : [1, 1 + F.hang / 2, 1 + F.hang];
  for (const k of hangs) for (const u of [0, 0.5, 1]) for (const s of [0, 1]) if (k > 1 || u || s) weigh(up * u, F.slot * s, k, 0);
  if (!fixed && best.cut > 0) {
    for (const u of [0.4, 0.7, 1]) for (const side of [1, -1]) {
      weigh(0, 0, 1, side * u * F.round);
      weigh(up, F.slot, 1, side * u * F.round);
    }
  }
  if (!best.dz && !best.ds && best.k === 1 && !best.sh) return null;
  b.target.x = tx + nx * best.sh;
  b.target.y = ty + ny * best.sh;
  // (He meant it there, so it is no miss.)
  b.aim.x += nx * best.sh;
  b.aim.y += ny * best.sh;
  b.T *= best.k;
  b.releaseZ = b.z = z0 + best.ds;
  b.catchZ = b.target.z = z1 + best.dz;
  b.vz0 = vzFor(b.releaseZ, b.catchZ, b.T);
  b.apex = b.vz0 > 0 ? b.releaseZ + (b.vz0 * b.vz0) / (2 * GRAVITY) : b.releaseZ;
  return { lift: best.dz + best.ds + (best.k - 1) * 3, round: best.sh };
}

// Where a defender is expected `t` seconds into a throw: on as he was, then
// breaking on the catch. Fills AHEAD with x, y from the release.
const AHEAD = { x: 0, y: 0 };
function expected(d, rush, rx, ry, gx0, gy0, t) {
  const vx = d.vx || 0;
  const vy = d.vy || 0;
  if (rush) { AHEAD.x = rx + vx * t * 0.6; AHEAD.y = ry + vy * t * 0.6; return AHEAD; }
  const c = Math.min(t, ((d.ai && d.ai.ballReact) || 0.27) + (d.faceTarget ? 0 : 0.18) + F.carry);
  AHEAD.x = rx + vx * c;
  AHEAD.y = ry + vy * c;
  const more = t - c;
  if (more > 0) {
    const gx = gx0 - AHEAD.x;
    const gy = gy0 - AHEAD.y;
    const g = Math.sqrt(gx * gx + gy * gy) || 1;
    const go = Math.min(g, more * F.close) / g;
    AHEAD.x += gx * go + vx * more * F.keep;
    AHEAD.y += gy * go + vy * more * F.keep;
  }
  return AHEAD;
}

// How far left of a throw a rusher's helmet is seen when the ball passes
// `off` from his middle at `t`, he running across it at `vw`.
function seenHead(d, ux, uy, T, t, off, vw) {
  const lag = Math.min(F.screenLag, 0.25 * T) * clamp(1 - t / T, 0, 1);
  return off + vw * lag + foreAcross(d, ux, uy) * F.screenFore;
}

// On a called screen: how much higher the release and the catch must be
// for the ball to clear every rusher under it. Fills RAISE.
const RAISE = { ds: 0, dz: 0 };
function raiseOver(state, b, ux, uy, len, end) {
  RAISE.ds = RAISE.dz = 0;
  const D = state.defense || [];
  const T = b.T;
  const vh = len / T;
  const most = Math.max(0, Math.min(F.screenLift, F.skimTo - b.catchZ));
  const r = b.targetId && state.byId ? state.byId[b.targetId] : null;
  const gx = b.target.x + (r ? (r.vx || 0) * 0.4 : 0);
  const gy = b.target.y + (r ? (r.vy || 0) * 0.4 : 0);
  for (let i = 0; i < D.length; i++) {
    const d = D[i];
    if (!rushing(d) || down(d)) continue;
    const rx = d.x - b.from.x;
    const ry = d.y - b.from.y;
    const al = rx * ux + ry * uy;
    const off0 = ry * ux - rx * uy;
    if (al < 0.5 || al > len + 2 || off0 > 4 || off0 < -4) continue;
    const vx = d.vx || 0;
    const vy = d.vy || 0;
    let ax = 0;
    let ay = 0;
    if (!heldUp(state, d)) {
      const cx = gx - d.x;
      const cy = gy - d.y;
      const c = Math.sqrt(cx * cx + cy * cy) || 1;
      const ex = (cx / c) * F.screenPace - vx;
      const ey = (cy / c) * F.screenPace - vy;
      const e = Math.sqrt(ex * ex + ey * ey) || 1;
      ax = (ex / e) * F.screenChase;
      ay = (ey / e) * F.screenChase;
    }
    const va = vx * ux + vy * uy;
    const aa = ax * ux + ay * uy;
    let t = al / Math.max(4, vh - va);
    for (let n = 0; n < 3; n++) t = clamp((al + va * t + 0.5 * aa * t * t) / vh, 0, T);
    if (t < F.first || t > Math.max(end, T - F.screenLast / Math.max(1, vh))) continue;
    const at = Math.min(T, t * (1 + F.screenLate));
    const z = Math.min(zAt(b.releaseZ, b.vz0, t), zAt(b.releaseZ, b.vz0, at));
    const want = topOf(d) + F.ball + F.crown + F.screenClear - z;
    if (want <= 0.02) continue;
    const vw = vy * ux - vx * uy;
    const aw = ay * ux - ax * uy;
    const off = off0 + vw * t + 0.5 * aw * t * t;
    // Over his middle, his helmet, or anywhere between.
    const head = seenHead(d, ux, uy, T, t, off, vw + aw * t);
    const near = off * head <= 0 ? 0 : Math.min(Math.abs(off), Math.abs(head));
    if (near > F.helmet + F.ball + F.screenWide + F.screenMore * t) continue;
    const u = at / T;
    const ds = Math.min(F.slot, want / Math.max(0.05, 1 - u));
    const dz = Math.max(0, Math.min(most, (want - ds * (1 - u)) / u));
    // One it can't get clear of at all is left to him.
    if (ds * (1 - u) + dz * u < want - F.screenClear) continue;
    RAISE.ds = Math.max(RAISE.ds, ds);
    RAISE.dz = Math.max(RAISE.dz, dz);
  }
  return RAISE;
}

// The passer lifts a ball over the helmet of a rusher, or of a defender
// with his back turned, where a little lift clears it, or bends it a
// little round him. One thrown well into him stays as it is.
function liftOver(state, b, opts, shaped) {
  if (opts.flip || !(F.skim > 0)) return shaped;
  const fx = b.from.x;
  const fy = b.from.y;
  const gx = b.target.x - fx;
  const gy = b.target.y - fy;
  const len = Math.sqrt(gx * gx + gy * gy) || 1;
  const ux = gx / len;
  const uy = gy / len;
  const T = b.T;
  const vh = len / T;
  const end = T - Math.min(F.last, F.bodyYd / Math.max(1, vh));
  if (end <= F.first) return shaped;
  const D = state.defense || [];
  const screen = calledScreen(state);
  let need = 0;
  let u = 0;
  let aside = 0;
  for (let i = 0; i < D.length; i++) {
    const d = D[i];
    const rx = d.x - fx;
    const ry = d.y - fy;
    let al = rx * ux + ry * uy;
    let off = ry * ux - rx * uy;
    if (al < 0.5 || al > len + 1) continue;
    const rush = rushing(d);
    if (rush && screen) continue;
    const lim = rush ? 2.5 : 1 + 5 * T;
    if (off > lim || off < -lim || down(d)) continue;
    if (!rush && sightOf(d, fx, fy) > F.guard) continue;
    let t = al / vh;
    for (let n = 0; n < 3; n++) {
      expected(d, rush, rx, ry, gx, gy, clamp(t, 0, T));
      al = AHEAD.x * ux + AHEAD.y * uy;
      t = al / vh;
    }
    if (t < F.first || t > end) continue;
    off = AHEAD.y * ux - AHEAD.x * uy;
    const w = Math.abs(off);
    const wide = F.helmet + F.ball + (rush ? F.skimWide : F.skimMore * t);
    if (w > wide) continue;
    const want = topOf(d) + F.ball + F.crown + F.skimClear - zAt(b.releaseZ, b.vz0, t);
    if (want <= F.skimClear * 0.5 || want > F.skim) continue;
    if (want > need) {
      need = want;
      u = t / T;
      aside = (off > 0 ? -1 : 1) * ((wide - w) / u);
    }
  }
  if (screen) {
    let { ds, dz } = raiseOver(state, b, ux, uy, len, end);
    if (need > 0) {
      const s1 = Math.min(F.slot, need / Math.max(0.05, 1 - u));
      const z1 = Math.max(0, Math.min(F.skimLift, F.skimTo - b.catchZ, (need - s1 * (1 - u)) / u));
      if (s1 * (1 - u) + z1 * u >= need - F.skimClear - 0.02) { ds = Math.max(ds, s1); dz = Math.max(dz, z1); }
    }
    if (ds <= 0 && dz <= 0) return shaped;
    b.releaseZ = b.z = b.releaseZ + ds;
    b.catchZ = b.target.z = b.catchZ + dz;
    b.vz0 = vzFor(b.releaseZ, b.catchZ, T);
    b.apex = b.vz0 > 0 ? b.releaseZ + (b.vz0 * b.vz0) / (2 * GRAVITY) : b.releaseZ;
    return { lift: (shaped ? shaped.lift : 0) + dz + ds, round: shaped ? shaped.round : 0 };
  }
  if (need <= 0) return shaped;
  const fixed = !!state.screen || opts.maxY != null || opts.minY != null;
  // A little more arc first, then the release, then a little at the catch.
  const sag = 0.5 * GRAVITY * T * T * u * (1 - u);
  const k = fixed ? 1 : Math.min(1 + F.hang, Math.sqrt(1 + need / Math.max(0.02, sag)));
  let got = sag * (k * k - 1);
  const ds = Math.max(0, Math.min(F.slot, (need - got) / Math.max(0.05, 1 - u)));
  got += ds * (1 - u);
  const dz = Math.max(0, Math.min(F.skimLift, F.skimTo - b.catchZ, (need - got) / u));
  got += dz * u;
  const lift = shaped ? shaped.lift : 0;
  const round = shaped ? shaped.round : 0;
  if (got < need - F.skimClear - 0.02) {
    if (fixed || Math.abs(aside) > F.skimRound) return shaped;
    const x = b.target.x - uy * aside;
    const y = b.target.y + ux * aside;
    if (x < 0.6 || x > FIELD_WIDTH - 0.6 || y > END_LINE_OPP - 0.4) return shaped;
    const M = mates(state, b);
    if (M.length && cutInto(M, fx, fy, x, y, T, b.releaseZ, b.catchZ, F.clear) > 0) return shaped;
    b.target.x = x;
    b.target.y = y;
    b.aim.x -= uy * aside;
    b.aim.y += ux * aside;
    return { lift, round: round + aside };
  }
  b.T = T * k;
  b.releaseZ = b.z = b.releaseZ + ds;
  b.catchZ = b.target.z = b.catchZ + dz;
  b.vz0 = vzFor(b.releaseZ, b.catchZ, b.T);
  b.apex = b.vz0 > 0 ? b.releaseZ + (b.vz0 * b.vz0) / (2 * GRAVITY) : b.releaseZ;
  return { lift: lift + dz + ds + (k - 1) * 3, round };
}

// Called as a throw leaves the hand.
export function launchBody(state, b, opts = {}) {
  if (!flightOn(state)) return;
  if (b.throwaway) {
    for (const r of state.reaches || []) if (r.hit === null) r.hit = false;
    return;
  }
  if (opts.flip) loftFlip(state, b);
  const shaped = liftOver(state, b, opts, shapeThrow(state, b, opts));
  const len = hypot(b.target.x - b.from.x, b.target.y - b.from.y) || 1;
  const I = state.throwInfo;
  const g = diceFor(state, b.targetId, I && I.commandT !== undefined && I.t === b.releaseT ? I.commandT : b.releaseT);
  const men = [];
  const share = batShare(state, b.targetId);
  const tries = Math.max(F.bat, F.batHeld) * share;
  const D = state.defense || [];
  for (let i = 0; i < D.length; i++) {
    const d = D[i];
    const rush = rushing(d);
    const see = rush ? 1 : sightOf(d, b.from.x, b.from.y);
    const go = g.next();
    // (A rusher who won't try has no play with his hands.)
    const done = rush && (!!opts.flip || go >= tries);
    const held = heldUp(state, d);
    const u = g.next();
    const v = g.next();
    const w = g.next();
    const keep = g.next();
    // (`keep` is spare for a man who can't pick it.)
    const looks = !rush && see <= F.guard && keep < F.lookShare;
    const guards = rush ? F.guardRush && !opts.flip : see > F.guard || looks;
    men.push({ id: d.id, see, react: reactOf(d, see), rush, held, go, u, v, w, keep, rec: -1, done, sx: 0, sy: 0, at: -1, side: 0, next: 0, gone: false, guards, looks, guard: false, soft: false });
  }
  const vh = len / b.T;
  const end = b.T - tailOf(vh);
  const bodyEnd = Math.max(end, b.T - Math.min(F.last, F.bodyYd / Math.max(1, vh)));
  b.lane = { ux: (b.target.x - b.from.x) / len, uy: (b.target.y - b.from.y) / len, vh, len, end, bodyEnd, at: 0, flip: !!opts.flip, share, men, watch: [], own: [], look: 0 };
  if (calledScreen(state)) b.lane.screen = true;
  if (shaped && state.throwInfo) {
    const ln = state.throwInfo.lane || (state.throwInfo.lane = { by: null, risk: 0, over: false });
    ln.lift = shaped.lift;
    ln.round = shaped.round;
  }
  // Reaches begun in the wind-up carry on.
  const R = state.reaches || (state.reaches = []);
  for (let i = 0; i < R.length; i++) {
    if (R[i].hit !== null || R[i].kind !== "bat") continue;
    const m = men.find((q) => q.id === R[i].id);
    if (m && m.rush) { m.rec = i; m.done = false; }
    else R[i].hit = false;
  }
}

// ------------------------------------------------------------ hands up

const handFor = (d, x, y, both) => {
  if (both) return "both";
  // Left of the way he faces.
  return cos(d.facing || 0) * (y - d.y) - sin(d.facing || 0) * (x - d.x) >= 0 ? "left" : "right";
};

// While he winds up, a rusher under the coming throw starts his hands up.
export function windUpBody(state) {
  if (!flightOn(state)) return;
  const q = state.throwQueue;
  const R = state.reaches;
  if (!R) return;
  if (state.ball.state !== "held") return;
  if (!q || q.releaseT === undefined) {
    for (let i = 0; i < R.length; i++) {
      const r = R[i];
      if (r.hit === null && r.kind === "bat") { r.hit = false; r.t1 = Math.min(r.t1, state.t + 0.15); }
    }
    return;
  }
  const wait = q.releaseT - state.t;
  if (wait > 0.2 || q.laneSeen) return;
  q.laneSeen = true;
  const r = state.byId[q.id];
  if (!r || isFlip(state, q.id)) return;
  const qb = state.qb;
  const type = state.pressure && state.pressure.level === "hurried" ? "bullet" : q.throwType || "bullet";
  const tx = r.x + (r.vx || 0) * 0.6;
  const ty = r.y + (r.vy || 0) * 0.6;
  const len = hypot(tx - qb.x, ty - qb.y);
  if (len < 2) return;
  const T = flightTime(type, len, (state.knobs && state.knobs.arm) || 1);
  const vz0 = vzFor(RELEASE_Z, CATCH_Z[type] || 1.5, T);
  const ux = (tx - qb.x) / len;
  const uy = (ty - qb.y) / len;
  // (The same dice the throw will have, so nobody gets two tries. They are
  // read only once some rusher could try: until then the answer key's
  // replays of this throw share one wind-up.)
  let g = null;
  let drawn = 0;
  const screen = batShare(state, q.id);
  const D = state.defense;
  for (let i = 0; i < D.length; i++) {
    const d = D[i];
    // (One in a block seldom tries; he makes up his mind at the release.)
    if (!rushing(d) || down(d) || heldUp(state, d)) continue;
    const o = passBy(d, qb.x, qb.y, ux, uy, len / T, T, -wait);
    if (o.t < F.first || o.t > T - tailOf(len / T)) continue;
    const z = zAt(RELEASE_Z, vz0, o.t);
    const off = Math.abs(o.off);
    const chance = batTry(state, d, off, z, o.t, screen, len - o.al);
    if (!(chance > 0)) continue;
    if (!g) g = diceFor(state, q.id, q.t0 !== undefined ? q.t0 : q.releaseT);
    while (drawn < i * 5) { g.next(); drawn++; }
    drawn++;
    if (g.next() >= chance) continue;
    const x = qb.x + ux * o.al;
    const y = qb.y + uy * o.al;
    const t = q.releaseT + o.t;
    R.push({ id: d.id, t0: state.t, t, t1: t + F.after, kind: "bat", x, y, z, hand: handFor(d, x, y, off < 0.45), hit: null, held: false });
  }
}

// How far ahead of his middle he meets a ball passing `off` wide: less the
// wider it is, so the touch stays inside his reach.
function aheadOf(m, off, span, z) {
  // (A high ball is met more nearly overhead.)
  const want = m.rush ? F.front * 0.85 : F.front * (0.4 + 0.6 * m.see) * clamp(1 - (z - 2.2) / 0.7, 0.4, 1);
  const room = Math.max(span, 0.5);
  return Math.min(want, Math.sqrt(Math.max(0.01, room * room - off * off)));
}
const topFor = (d, m) => (m.rush ? batTop(d, m.held) : reachOf(d));
const spanFor = (d, m, z) => (m.rush ? Math.min(F.batWide, spanAt(d, z, batTop(d, m.held))) : spanAt(d, z, reachOf(d)));

// Where on the flight he means to meet it, in seconds after release.
function meetAt(b, m, d, o) {
  const L = b.lane;
  const z = zAt(b.releaseZ, b.vz0, clamp(o.t, 0, b.T));
  if (m.guard) return clamp(o.t - F.front / L.vh, soonest(m) + 0.005, L.bodyEnd);
  return clamp(o.t - aheadOf(m, Math.abs(o.off), spanFor(d, m, z), z) / L.vh, soonest(m) + 0.005, L.end);
}
// The soonest into the flight his hands can meet it.
const soonest = (m) => (!m.rush ? F.first : m.guard ? Math.max(F.first, F.guardRushFrom) : m.held ? Math.max(F.first, F.batHeldFrom) : F.first);
// Whether a reach of his is one he looks round for.
const looksAt = (L, m, t) => m.looks && t >= F.lookFrom && L.len - t * L.vh <= F.lookNear + F.lookMore;

const COMING = { t: 0, al: 0, off: 0, x: 0, y: 0 };

// Whether a ball passing him at `o` will strike his helmet or chest.
function strikes(b, m, d, o, pad = 0) {
  const L = b.lane;
  if (o.t < F.guardFrom || o.t - 0.2 / L.vh > L.bodyEnd || (m.rush && d.rush && d.rush.phase === "engaged")) return false;
  if (m.rush && !m.guard && o.t < F.guardRushFrom) return false;
  if (m.looks) {
    if (o.t < F.lookFrom || L.len - o.t * L.vh > F.lookNear || o.t - L.at > F.lookLead + F.again) return false;
    pad = Math.min(pad, 0.05);
  }
  const top = topOf(d);
  const z = zAt(b.releaseZ, b.vz0, clamp(o.t, 0, b.T));
  if (L.screen && m.rush && z > top - F.neck && z <= top + F.ball + F.crown + F.screenGraze && (m.guard || o.t - L.at >= F.screenGrazeLead)) {
    const head = seenHead(d, L.ux, L.uy, b.T, o.t, o.off, (d.vy || 0) * L.ux - (d.vx || 0) * L.uy);
    if (Math.abs(head) < F.screenGrazeWide + Math.min(pad, 0.08)) return true;
  }
  if (z > top + F.ball + F.crown + pad || z < F.low) return false;
  const hr = F.helmet + F.ball + F.crown * 0.5 + pad;
  const dz = z - (top - F.helmet + F.crown * 0.5);
  const r = bulkOf(d).r * F.torso + F.ball + pad;
  const w = Math.abs(o.off);
  if ((w < r && z <= top - F.neck) || w * w + dz * dz < hr * hr) return true;
  // (`off` and `across` are both + to the left of the throw, so the helmet
  // is `off + across` off the line, where `sweepFore` meets it.)
  const across = foreAcross(d, L.ux, L.uy);
  if (!across) return false;
  const drop = m.rush ? 0 : F.foreDrop;
  const w2 = o.off + across;
  const dz2 = dz + drop;
  return w2 * w2 + dz2 * dz2 < hr * hr || (Math.abs(o.off + across * F.foreChest) < (r - F.ball - pad) * F.foreWide + F.ball + pad && z <= top - drop - F.neck);
}

// He gets his hands in front of a ball about to strike him.
function guardUp(state, b, m, d, s, o) {
  const R = state.reaches;
  m.guard = true;
  m.soft = false;
  m.done = false;
  m.set = false;
  let rec = m.rec >= 0 ? R[m.rec] : null;
  if (!rec) {
    rec = { id: d.id, t0: state.t, t: 0, t1: 0, kind: m.rush ? "bat" : "lane", x: 0, y: 0, z: 0, hand: "right", hit: null, held: m.held };
    m.rec = R.push(rec) - 1;
  }
  rec.hit = null;
  if (m.rush) rec.held = m.held = false;
  if (m.looks) rec.look = true;
  follow(b, m, rec, d, o, s, meetAt(b, m, d, o));
}

function chanceOf(b, m, d, off, z, t, s) {
  const L = b.lane;
  if (m.rush) return batChance(d, m.held, off, z, L.vh);
  const avail = t - m.react;
  const near = m.see < F.bendFrom ? off : Math.max(Math.min(off, F.stepFrom), off - stepIn(Math.min(avail, t - s)));
  return handChance(d, near, z, avail, m.see, L.vh, b.T - t, (d.vx || 0) * L.ux + (d.vy || 0) * L.uy);
}

function raise(state, b, m, d, s, o) {
  const L = b.lane;
  const R = state.reaches;
  if (o.t < s) return void (m.done = true);
  if (o.t > L.end + F.front / L.vh || o.t < F.first) {
    if (m.rec >= 0) { R[m.rec].hit = false; m.rec = -1; }
    return;
  }
  // (He meets it at most `front` ahead of where it passes him.)
  if (o.t - s - F.front / L.vh > F.lead) return;
  const t = meetAt(b, m, d, o);
  if (t - s > F.lead) return;
  const z = zAt(b.releaseZ, b.vz0, t);
  const off = Math.abs(o.off);
  let rec = m.rec >= 0 ? R[m.rec] : null;
  if (m.rush) {
    if (L.flip) return void (m.done = true);
    if (rec && (o.t < F.batFrom || L.len - o.al < F.batLeft)) {
      rec.hit = false;
      rec.t1 = Math.min(rec.t1, state.t + 0.15);
      m.rec = -1;
      return void (m.done = true);
    }
    if (!rec && (m.go >= batTry(state, d, off, z, o.t, L.share, L.len - o.al) || (m.held && o.t - aheadOf(m, off, spanFor(d, m, z), z) / L.vh < F.batHeldFrom))) {
      if (t - s < 0.12) m.done = true;
      return;
    }
  } else {
    const avail = t - m.react;
    if (avail <= 0.03) return;
    const span = spanAt(d, z, reachOf(d));
    const blind = m.see < F.bendFrom;
    const near = blind ? off : Math.max(Math.min(off, F.stepFrom), off - stepIn(avail));
    if (span <= 0 || near > span + F.tryWide) return;
    // With his back turned he seldom puts a hand out, and not for a wide one.
    if (blind && (near > span * 0.8 || m.go > F.turned * 2.5)) return;
  }
  if (!rec) {
    rec = { id: d.id, t0: state.t, t: 0, t1: 0, kind: m.rush ? "bat" : "lane", x: 0, y: 0, z, hand: "right", hit: null, held: m.held };
    // (Said at once, whether or not it turns out to be coming at him.)
    if (looksAt(L, m, o.t)) rec.look = true;
    m.rec = R.push(rec) - 1;
  }
  m.at = t;
  follow(b, m, rec, d, o, s, t);
}

// Keeps his hands on where the ball will pass him as he moves, until they
// are committed.
function follow(b, m, rec, d, o, s, t) {
  const L = b.lane;
  const z = zAt(b.releaseZ, b.vz0, t);
  const off = Math.abs(o.off);
  m.at = t;
  if (!m.set) {
    m.c = chanceOf(b, m, d, off, z, t, s);
    m.gets = m.u < m.c;
    if (m.guards && (!m.guard || m.soft)) m.guard = m.soft = !m.gets && strikes(b, m, d, o, m.looks ? 0 : 0.03);
    if (m.guard) m.gets = true;
    if (m.ca === undefined || t - s > F.handBy) {
      const both = !m.held && off < (m.rush ? 0.4 : F.both) && (m.rush || (m.see > 0.4 && z <= F.pickHigh + 0.15));
      rec.hand = handFor(d, b.from.x + L.ux * L.vh * t, b.from.y + L.uy * L.vh * t, both);
    }
    // Where his hand ends up against the ball's line: across and up.
    const hr = (rec.hand === "both" ? F.hands : F.hand) + F.ball * 0.5;
    // A surer play is met nearer the middle of the hand.
    const miss = m.guard ? hr * (0.6 + 0.35 * m.v) : m.gets ? hr * (0.15 + 0.8 * (m.u / Math.max(m.c, 1e-6))) : hr * (1.15 + 0.6 * m.v);
    const side = o.off > 0 ? 1 : -1; // the hand falls short on his side
    if (m.ca === undefined) {
      const a = (m.w - 0.5) * 2.4;
      m.ca = cos(a);
      m.sa = sin(a);
    }
    m.hr = hr;
    m.miss = miss;
    const ea = side * m.ca;
    const ez = -m.sa * (z > 2.2 ? 1 : -0.6);
    const n = hypot(ea, ez) || 1;
    m.ea = (ea * miss) / n;
    m.ez = (ez * miss) / n;
    if (t - s <= F.settle) m.set = true;
    m.next = s + F.again - 0.001;
  }
  rec.t = b.releaseT + t;
  rec.t1 = rec.t + F.after;
  // Puts the reach where his hand will be, inside what he can reach.
  const top = topFor(d, m);
  const hz = clamp(m.gets ? z : z + m.ez, F.low + 0.1, top);
  const span = Math.max(0.2, spanFor(d, m, hz));
  let ha = m.gets ? 0 : m.ea;
  const rel = ha - o.off;
  if (Math.abs(rel) > span) ha = o.off + Math.sign(rel) * span;
  const al = t * L.vh;
  rec.x = b.from.x + L.ux * al - L.uy * ha;
  rec.y = b.from.y + L.uy * al + L.ux * ha;
  rec.z = hz;
}

// A step across toward the ball. True when it changed his run.
function stepToward(state, b, m, d, s, dt, o) {
  if (m.rush || m.held || down(d) || (b.meet && b.meet.pace && b.meet.pace[d.id])) return false;
  if (m.see < F.bendFrom) return bendOff(state, b, m, d, s, dt, o);
  if (s < m.react) return false;
  const L = b.lane;
  if (o.t <= s || o.t > L.end || o.t - s > F.lead + 0.25) return false;
  const off = Math.abs(o.off);
  if (off <= F.stepFrom || off > STEP_WIDE) return false;
  if (zAt(b.releaseZ, b.vz0, o.t) > reachOf(d) + 0.1) return false;
  const left = Math.max(0.08, o.t - s);
  const have = hypot(m.sx, m.sy);
  m.went = (m.went || 0) + have * dt;
  const room = Math.max(0, F.step - m.went - have * left);
  if (room <= 0) return false;
  const want = Math.min(2.5, (Math.min(off - F.stepFrom, room) + have * left) / left);
  const add = Math.min(Math.max(0, want - have), F.stepAcc * dt, room / left);
  if (add <= 0) return false;
  const sg = o.off > 0 ? -1 : 1;
  const ax = -L.uy * sg * add;
  const ay = L.ux * sg * add;
  d.vx += ax;
  d.vy += ay;
  m.sx += ax;
  m.sy += ay;
  return true;
}

function bendOff(state, b, m, d, s, dt, o) {
  const L = b.lane;
  if (!(F.bend > 0) || state.screen || s < ((d.ai && d.ai.ballReact) || 0.27)) return false;
  if (o.t <= s || o.t > b.T || o.t - s > F.bendLook) return false;
  if (!m.side) {
    if (Math.abs(o.off) > F.bend + 0.2 || zAt(b.releaseZ, b.vz0, o.t) > reachOf(d)) return false;
    // Only a man running on toward a catch the receiver is going for.
    if ((d.vx || 0) * L.ux + (d.vy || 0) * L.uy < F.bendPace || L.len - o.al > F.bendNear) return false;
    const r = b.targetId && state.byId[b.targetId];
    if (!r) return false;
    const left = b.T - s;
    if (hypot(r.x + (r.vx || 0) * left - b.target.x, r.y + (r.vy || 0) * left - b.target.y) > 2.5) return false;
    m.side = o.off >= 0 ? 1 : -1;
  }
  const bent = m.sy * L.ux - m.sx * L.uy;
  const left = Math.max(0.12, o.t - s);
  const want = clamp(bent + (m.side * F.bend - o.off) / left, -F.bendMost, F.bendMost);
  const add = clamp(want - bent, -F.bendAcc * dt, F.bendAcc * dt);
  d.vx -= L.uy * add;
  d.vy += L.ux * add;
  m.sx -= L.uy * add;
  m.sy += L.ux * add;
  return true;
}

// ------------------------------------------------------------ the sweep

// First share along the segment (ax, ay)->(+dx, +dy), relative to a middle
// at the origin, inside radius r; -1 when it never is.
function enter(ax, ay, dx, dy, r) {
  const c = ax * ax + ay * ay - r * r;
  if (c <= 0) return 0;
  const a = dx * dx + dy * dy;
  if (a < 1e-12) return -1;
  const bq = ax * dx + ay * dy;
  const disc = bq * bq - a * c;
  if (disc < 0) return -1;
  const k = (-bq - Math.sqrt(disc)) / a;
  return k >= 0 && k <= 1 ? k : -1;
}

// The same against a ball of radius r about the origin.
function enter3(ax, ay, az, dx, dy, dz, r) {
  const c = ax * ax + ay * ay + az * az - r * r;
  if (c <= 0) return 0;
  const a = dx * dx + dy * dy + dz * dz;
  if (a < 1e-12) return -1;
  const bq = ax * dx + ay * dy + az * dz;
  const disc = bq * bq - a * c;
  if (disc < 0) return -1;
  const k = (-bq - Math.sqrt(disc)) / a;
  return k >= 0 && k <= 1 ? k : -1;
}

const HIT = { k: 2, part: "", p: null, m: null, nx: 0, ny: 0, nz: 0 };

// Sweeps the stretch against one body. `give` and `duck` are how far a
// teammate gets out of the way.
// (mx, my) is how far he moves meanwhile, ending where he is now.
function sweepBody(p, m, ax, ay, az, dx, dy, dz, give, duck, mx = 0, my = 0) {
  const rx = ax - p.x + mx;
  const ry = ay - p.y + my;
  if (rx * rx + ry * ry > 4) return;
  dx -= mx;
  dy -= my;
  const B = bulkOf(p);
  const top = topOf(p) - duck;
  const r = B.r * F.torso + F.ball - give;
  const neck = top - F.neck;
  let k = r > 0 ? enter(rx, ry, dx, dy, r) : -1;
  if (k >= 0) {
    let z = az + dz * k;
    if (z > neck && dz < 0) {
      k = (neck - az) / dz;
      const ex = rx + dx * k;
      const ey = ry + dy * k;
      if (k > 1 || ex * ex + ey * ey > r * r) k = -1;
      z = neck;
    } else if (z < F.low) k = -1;
    else if (z > neck) k = -1;
    if (k >= 0 && k < HIT.k) {
      const ex = rx + dx * k;
      const ey = ry + dy * k;
      const l = hypot(ex, ey) || 1;
      HIT.k = k; HIT.part = "body"; HIT.p = p; HIT.m = m;
      HIT.nx = ex / l; HIT.ny = ey / l; HIT.nz = z >= neck - 0.02 ? 0.6 : 0.15;
    }
  }
  const hz = top - F.helmet + F.crown * 0.5;
  const hr = F.helmet + F.ball + F.crown * 0.5 - give * 0.5;
  k = enter3(rx, ry, az - hz, dx, dy, dz, hr);
  if (k >= 0 && k < HIT.k) {
    const ex = rx + dx * k;
    const ey = ry + dy * k;
    const ez = az + dz * k - hz;
    const l = Math.sqrt(ex * ex + ey * ey + ez * ez) || 1;
    HIT.k = k; HIT.part = "helmet"; HIT.p = p; HIT.m = m;
    HIT.nx = ex / l; HIT.ny = ey / l; HIT.nz = ez / l;
  }
}

// How far to the left of a throw heading (ux, uy) he carries his helmet.
// (Only across the throw: along it his hands are out in front.)
export function foreAcross(p, ux, uy) {
  const fore = rushing(p) ? Math.min(0.4, F.foreRush + F.foreRun * Math.sqrt(speed2(p))) : F.fore;
  return fore > 0 ? (sin(p.facing || 0) * ux - cos(p.facing || 0) * uy) * fore : 0;
}

// The part of him leaning out ahead of his middle: chest and helmet.
function sweepFore(p, m, ax, ay, az, dx, dy, dz, mx, my, ox, oy) {
  const B = bulkOf(p);
  const top = topOf(p) - (m.rush ? 0 : F.foreDrop);
  const hz = top - F.helmet + F.crown * 0.5;
  const hr = F.helmet + F.ball + F.crown * 0.5;
  dx -= mx;
  dy -= my;
  let rx = ax - p.x + mx - ox;
  let ry = ay - p.y + my - oy;
  let k = enter3(rx, ry, az - hz, dx, dy, dz, hr);
  if (k >= 0 && k < HIT.k) {
    const ex = rx + dx * k;
    const ey = ry + dy * k;
    const ez = az + dz * k - hz;
    const l = Math.sqrt(ex * ex + ey * ey + ez * ez) || 1;
    HIT.k = k; HIT.part = "helmet"; HIT.p = p; HIT.m = m;
    HIT.nx = ex / l; HIT.ny = ey / l; HIT.nz = ez / l;
  }
  rx = ax - p.x + mx - ox * F.foreChest;
  ry = ay - p.y + my - oy * F.foreChest;
  const r = B.r * F.torso * F.foreWide + F.ball;
  k = enter(rx, ry, dx, dy, r);
  if (k >= 0 && k < HIT.k) {
    const z = az + dz * k;
    if (z < F.low || z > top - F.neck) return;
    const ex = rx + dx * k;
    const ey = ry + dy * k;
    const l = hypot(ex, ey) || 1;
    HIT.k = k; HIT.part = "body"; HIT.p = p; HIT.m = m;
    HIT.nx = ex / l; HIT.ny = ey / l; HIT.nz = 0.15;
  }
}

// The velocity a ball leaves with off a surface facing (nx, ny, nz).
function bounce(vx, vy, vz, nx, ny, nz, e, keep) {
  const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
  nx /= l; ny /= l; nz /= l;
  const vn = Math.min(0, vx * nx + vy * ny + vz * nz);
  return {
    vx: (vx - vn * nx) * keep - e * vn * nx,
    vy: (vy - vn * ny) * keep - e * vn * ny,
    vz: (vz - vn * nz) * keep - e * vn * nz,
  };
}

function tame(o, p, lo, hi, cap = 0) {
  const h = hypot(o.vx, o.vy);
  const most = 10;
  const k = h > most ? most / h : 1;
  const vx = o.vx * k + (p.vx || 0) * 0.3;
  const vy = o.vy * k + (p.vy || 0) * 0.3;
  const all = cap > 0 ? hypot(vx, vy) : 0;
  const c = all > cap ? cap / all : 1;
  return { vx: vx * c, vy: vy * c, vz: clamp(o.vz, lo, hi) };
}

// His hands against the stretch just flown. They meet the ball a little
// ahead of where he is now, and only inside his reach.
function sweepHands(state, b, m, d, s0, s1) {
  const L = b.lane;
  const rec = state.reaches[m.rec];
  const rx = d.x + (d.vx || 0) * TICK * 0.5 - b.from.x;
  const ry = d.y + (d.vy || 0) * TICK * 0.5 - b.from.y;
  const al = rx * L.ux + ry * L.uy;
  const off = Math.abs(ry * L.ux - rx * L.uy);
  if (m.guard) {
    if ((al - F.front) / L.vh > s1 && L.bodyEnd > s1) return;
    const t = Math.max(soonest(m), Math.min(L.bodyEnd, (al - F.front) / L.vh));
    if (t > s1) return;
    m.done = true;
    const at = Math.max(s0, t);
    const z = zAt(b.releaseZ, b.vz0, at);
    // (Gone well clear of him since, it passes.)
    if (off > Math.max(0.6, spanFor(d, m, z)) || al - at * L.vh > 0.9 || !strikes(b, m, d, passBy(d, b.from.x, b.from.y, L.ux, L.uy, L.vh, b.T, s0, COMING), 0.15)) { rec.hit = false; m.guard = false; return; }
    const k = (at - s0) / (s1 - s0);
    if (k < HIT.k) { HIT.k = k; HIT.part = rec.hand === "both" ? "hands" : "hand"; HIT.p = d; HIT.m = m; HIT.nx = 0; HIT.ny = 0; HIT.nz = 0; }
    return;
  }
  if ((al - F.front) / L.vh > s1 && L.end > s1) return;
  const z0 = zAt(b.releaseZ, b.vz0, clamp(al / L.vh, 0, b.T));
  const t = Math.max(soonest(m), Math.min(L.end, (al - aheadOf(m, off, spanFor(d, m, z0), z0)) / L.vh));
  if (t > s1) return;
  m.done = true;
  const at = Math.max(s0, t);
  const z = zAt(b.releaseZ, b.vz0, at);
  const reach = spanFor(d, m, z);
  const gap = al - at * L.vh;
  const far = hypot(gap, off);
  if (!m.gets || reach <= 0 || off > reach || far > Math.max(reach, 0.5) + 0.05) {
    // About to strike him after all: his hands get there.
    if (!(m.guards && off < 0.7 && strikes(b, m, d, passBy(d, b.from.x, b.from.y, L.ux, L.uy, L.vh, b.T, s0, COMING)))) {
      rec.hit = false;
      return;
    }
    m.guard = true;
    m.miss = m.hr * 0.8;
    if (m.looks) rec.look = true;
  }
  const k = (at - s0) / (s1 - s0);
  if (k < HIT.k) {
    HIT.k = k; HIT.part = rec.hand === "both" ? "hands" : "hand"; HIT.p = d; HIT.m = m;
    HIT.nx = 0; HIT.ny = 0; HIT.nz = 0;
  }
}

const LOOK = 0.1; // seconds between looks for who could come near the ball
const FAST = 13; // yd/s, faster than anyone runs

// Picks out the men who could have a play on the ball, or be hit by it,
// before the next look. Those the ball has left behind are dropped for good.
function lookRound(state, b, now) {
  const L = b.lane;
  const ux = L.ux;
  const uy = L.uy;
  const vh = L.vh;
  const men = L.men;
  const fx = b.from.x;
  const fy = b.from.y;
  const room = 1.6 + FAST * LOOK;
  const lo = vh * now - room;
  const hi = vh * (now + LOOK) + room;
  const soon = Math.max(F.lead + 0.25, F.bendLook) + LOOK + 0.15;
  const wide = Math.max(STEP_WIDE, 0.9 + F.tryWide + F.step, F.bend + 0.2, F.batWide) + 1.5;
  const D = state.defense;
  const watch = L.watch;
  watch.length = 0;
  for (let i = 0; i < men.length; i++) {
    const m = men[i];
    if (m.gone) continue;
    let d = D[i];
    if (!d || d.id !== m.id) d = state.byId[m.id];
    const rx = d.x - fx;
    const ry = d.y - fy;
    const al = rx * ux + ry * uy;
    const off = ry * ux - rx * uy;
    if (m.rec >= 0 && !m.done) { watch.push(i); continue; }
    if (al < lo && vh > FAST + 2) {
      // Left behind: he can't catch the ball up.
      m.done = true;
      m.gone = true;
      continue;
    }
    if (al > lo && al < hi && off < room && off > -room) { watch.push(i); continue; }
    if (m.done && !m.side && !(m.guards && m.rush)) continue;
    const vx = d.vx || 0;
    const vy = d.vy || 0;
    const va = vx * ux + vy * uy;
    const t = (al - va * now) / Math.max(4, vh - va);
    if (t < now - 0.1 && !m.side) { m.done = true; m.guards = false; continue; }
    if (t - now > soon) continue;
    const k = (t < 0 ? 0 : t > b.T ? b.T : t) - now;
    const then = off + (vy * ux - vx * uy) * k;
    if (m.done && !m.side) { if (then < 1.5 && then > -1.5 && !(d.rush && d.rush.phase === "engaged")) watch.push(i); continue; }
    if (m.side || (then < wide && then > -wide)) watch.push(i);
  }
  const own = L.own;
  own.length = 0;
  if (!L.flip && now < b.T - F.last) {
    const O = state.offense;
    for (let i = 0; i < O.length; i++) {
      const p = O[i];
      const rx = p.x - fx;
      const ry = p.y - fy;
      const al = rx * ux + ry * uy;
      if (al < lo || al > hi) continue;
      const off = ry * ux - rx * uy;
      if (off < room && off > -room && p !== state.qb && p.id !== b.targetId) own.push(i);
    }
  }
  L.look = now + LOOK;
}

// One step of flight. Returns null, or { kind: "int" | "tipped" | "batted" | "mate", by }.
export function flightBody(state, dt = 1 / 60) {
  const b = state.ball;
  const L = b.lane;
  if (!L || b.throwaway) return null;
  const now = state.t - b.releaseT;
  const end = L.end;
  const s0 = Math.max(L.at, F.first);
  const s1 = Math.min(now, L.bodyEnd);
  L.at = now;
  if (now <= 0) return null;
  if (now >= L.look) lookRound(state, b, now);
  const watch = L.watch;
  const own = L.own;
  if (!watch.length && !own.length) return null;

  const R = state.reaches;
  const theirs = b.meet && b.meet.def ? b.meet.def : null;
  const ux = L.ux;
  const uy = L.uy;
  const vh = L.vh;
  const men = L.men;
  const fx = b.from.x;
  const fy = b.from.y;
  const T = b.T;
  const sweeps = s1 > s0;
  const span = s1 - s0;
  const ax = fx + ux * vh * s0;
  const ay = fy + uy * vh * s0;
  // (He stands where he was `dt` ago.)
  const since = now - dt;
  const gone = s1 - since;
  // Nobody's body reaches this far from the start of the stretch.
  const near = 1.1 + vh * Math.max(0, span);
  const near2 = Math.min(4, near * near);
  // How soon and how wide a man has any play on the ball.
  const ahead = F.front / vh;
  const handSoon = F.lead + ahead;
  const handLast = end + ahead;
  const stepSoon = F.lead + 0.25;
  const handWide = 0.9 + F.tryWide + F.step;
  const bendWide = F.bend + 0.2;
  const o = PASS;
  const D = state.defense;
  const az = zAt(b.releaseZ, b.vz0, s0);
  const dz = zAt(b.releaseZ, b.vz0, s1) - az;
  const dx = ux * vh * span;
  const dy = uy * vh * span;
  HIT.k = 2; HIT.p = null; HIT.m = null;

  for (let j = 0; j < watch.length; j++) {
    const i = watch[j];
    const m = men[i];
    let d = D[i];
    if (!d || d.id !== m.id) d = state.byId[m.id];
    const mine = m.id !== theirs;
    let vx = d.vx || 0;
    let vy = d.vy || 0;
    if (m.done) {
      if (m.side && mine && s0 <= L.bodyEnd) {
        passBy(d, fx, fy, ux, uy, vh, T, since);
        if (o.t <= now) m.side = 0;
        else if (stepToward(state, b, m, d, now, dt, o)) { vx = d.vx; vy = d.vy; }
      }
    } else if ((s0 > end && !m.guard) || d.down > 0 || !mine) {
      m.done = true;
      if (m.rec >= 0) {
        const rec = R[m.rec];
        if (!mine) {
          // The catch has him now: his hands go on up for that.
          rec.t1 = Math.min(rec.t1, state.t);
          rec.t = Math.min(rec.t, state.t);
        }
        if (rec.hit === null) rec.hit = false;
      }
    } else {
      const rx = d.x - fx;
      const ry = d.y - fy;
      const va = vx * ux + vy * uy;
      const t = (rx * ux + ry * uy - va * since) / Math.max(4, vh - va);
      if (t < now && m.rec < 0 && !m.side) m.done = true; // the ball has passed him
      else {
        const k = (t < 0 ? 0 : t > T ? T : t) - since;
        const off = (ry + vy * k) * ux - (rx + vx * k) * uy;
        const w = off < 0 ? -off : off;
        const wait = t - now;
        let moves = false;
        if (!m.rush && !m.held && t > now) {
          if (m.see < F.bendFrom) moves = wait <= F.bendLook && t <= T && (m.side !== 0 || (w <= bendWide && va >= F.bendPace && L.len - t * vh <= F.bendNear && !state.screen));
          else moves = now >= m.react && wait <= stepSoon && t <= end && w > F.stepFrom && w <= STEP_WIDE;
        }
        const plays = m.at >= 0
          ? !m.set && (now >= m.next || m.at - now <= F.settle + F.again * 0.5)
          : m.rec >= 0 || (t >= F.first && t <= handLast && wait <= handSoon && (m.rush ? w <= F.batWide : t - m.react > 0.03 && w <= handWide));
        if (moves || plays) {
          o.t = t; o.al = t * vh; o.off = off;
          if (moves && stepToward(state, b, m, d, now, dt, o)) {
            vx = d.vx; vy = d.vy;
            passBy(d, fx, fy, ux, uy, vh, T, since);
          }
          if (m.at < 0) raise(state, b, m, d, now, o);
          else if (plays) follow(b, m, R[m.rec], d, o, now, meetAt(b, m, d, o));
          if (m.done && m.rec >= 0 && R[m.rec].hit === null) R[m.rec].hit = false;
        }
      }
    }
    // No play of his own on a ball coming at his helmet or chest: he
    // guards himself.
    if (m.guards && mine && (m.done || m.at < 0 || (m.set && !m.gets))) {
      const rx = d.x - fx;
      const ry = d.y - fy;
      const va = vx * ux + vy * uy;
      const t = (rx * ux + ry * uy - va * since) / Math.max(4, vh - va);
      if (t < now - 0.05) m.guards = false;
      else if (t - now <= handSoon && t >= F.guardFrom && !(d.down > 0)) {
        const k = t - since;
        const off = (ry + vy * k) * ux - (rx + vx * k) * uy;
        if (off < 0.75 && off > -0.75) {
          COMING.t = t; COMING.al = t * vh; COMING.off = off;
          if (strikes(b, m, d, COMING, m.set || m.looks ? 0 : 0.03)) guardUp(state, b, m, d, now, COMING);
        }
      }
    }
    if (!sweeps || !mine) continue;
    if (m.at >= 0 && !m.done) sweepHands(state, b, m, d, s0, s1);
    const bx = ax - vx * gone;
    const by = ay - vy * gone;
    const ex = bx - d.x;
    const ey = by - d.y;
    if (ex * ex + ey * ey < near2 && !(d.down > 0)) {
      const was = HIT.k;
      sweepBody(d, m, bx, by, az, dx, dy, dz, 0, 0, vx * span, vy * span);
      const across = foreAcross(d, ux, uy);
      if (across) sweepFore(d, m, bx, by, az, dx, dy, dz, vx * span, vy * span, -uy * across, ux * across);
      if (HIT.k < was && HIT.m === m && m.guards && s0 + span * HIT.k >= F.guardFrom - 0.02 && !(m.rush && ((d.rush && d.rush.phase === "engaged") || (!m.guard && s0 + span * HIT.k < F.guardRushFrom))) && (!m.looks || (s0 >= F.lookFrom && L.len - s0 * vh <= F.lookNear + F.lookMore))) {
        // Unforeseen: his hands still take it.
        guardUp(state, b, m, d, now, passBy(d, fx, fy, ux, uy, vh, T, since, COMING));
        m.done = true;
        HIT.part = R[m.rec].hand === "both" ? "hands" : "hand";
      }
    }
  }
  if (!sweeps) return null;

  const m1 = Math.min(s1, T - F.last);
  if (own.length && m1 > s0) {
    const O = state.offense;
    for (let j = 0; j < own.length; j++) {
      const p = O[own[j]];
      const ex = ax - p.x;
      const ey = ay - p.y;
      if (ex * ex + ey * ey >= near2 || p.down > 0) continue;
      const k = (m1 - s0) / span;
      if (k < 1) {
        const was = HIT.k;
        if (was < 2) HIT.k = was / k;
        const before = HIT.p;
        sweepBody(p, null, ax, ay, az, dx * k, dy * k, dz * k, F.give * 0.5, F.duck);
        HIT.k = HIT.p === before ? was : HIT.k * k;
      } else sweepBody(p, null, ax, ay, az, dx, dy, dz, F.give * 0.5, F.duck);
    }
  }
  if (!HIT.p) return null;
  return touched(state, b, s0 + span * HIT.k);
}

function touched(state, b, s) {
  const L = b.lane;
  const { p, m, part } = HIT;
  const { nx, ny, nz } = HIT;
  const R = state.reaches;
  const x = b.from.x + L.ux * L.vh * s;
  const y = b.from.y + L.uy * L.vh * s;
  const z = zAt(b.releaseZ, b.vz0, s);
  const vx = L.ux * L.vh;
  const vy = L.uy * L.vh;
  const vz = b.vz0 - GRAVITY * s;
  const t = b.releaseT + s;
  const pace = clamp(L.vh / 26, 0.3, 1);
  let kind;
  let out;
  let force;
  let res;
  if (part === "hand" || part === "hands") {
    const rec = R[m.rec];
    rec.hit = true;
    rec.t = t; rec.t1 = t + F.after; rec.x = x; rec.y = y; rec.z = z;
    const miss = clamp(m.miss / m.hr, 0, 1);
    const gone = s - (state.t - b.releaseT - TICK);
    const off = Math.abs((p.y + (p.vy || 0) * gone - b.from.y) * L.ux - (p.x + (p.vx || 0) * gone - b.from.x) * L.uy);
    // Across the line, away from where the hand was.
    const cx = -L.uy * -m.ea;
    const cy = L.ux * -m.ea;
    const cz = -m.ez;
    const cl = Math.sqrt(cx * cx + cy * cy + cz * cz) || 1;
    if (m.rush) {
      kind = "bat";
      res = "batted";
      // Swatted down and off to the side.
      out = tame({ vx: vx * 0.22 + (cx / cl) * 2.5, vy: vy * 0.22 + (cy / cl) * 2.5, vz: -1.5 - 1.5 * (1 - miss) }, p, -3, -1);
      force = clamp(0.55 + 0.4 * (1 - miss) * pace, 0, 1);
    } else if (part === "hands" && !m.guard && m.keep < holdChance(state, p, off, z, s - m.react, m.see, L.vh, miss) && sees(b, p)) {
      kind = "pick";
      res = "int";
      out = null;
      force = clamp(0.4 + 0.4 * pace, 0, 1);
    } else {
      kind = "tip";
      res = "tipped";
      // Fingertips turn it up and on; a squarer hit takes more off it.
      const keep = 0.14 + 0.14 * miss;
      out = tame({ vx: vx * keep + (cx / cl) * 1.6, vy: vy * keep + (cy / cl) * 1.6, vz: vz * 0.3 + 1.5 + 2 * miss + (cz / cl) * 0.8 }, p, -1, 4.5, F.tipMost);
      force = clamp(0.25 + 0.5 * (1 - miss) * pace, 0, 1);
    }
  } else {
    kind = "body";
    const square = clamp(-(nx * L.ux + ny * L.uy), 0, 1);
    if (part === "helmet") {
      // Off the crown it skips up and on; off the front it comes back.
      out = tame(bounce(vx, vy, vz, nx, ny, nz + 0.3, 0.3, 0.55), p, 0.5, 4.5);
      if (nz > 0.5) { out.vx = vx * 0.4 + nx * 2; out.vy = vy * 0.4 + ny * 2; out.vz = 3.5; }
    } else {
      // Pads and back deaden it: it drops off him, or glances round.
      out = tame(bounce(vx, vy, vz, nx, ny, 0, 0.15, 0.45), p, -2, 2.5);
      out.vz = 1.2 - 1.5 * square;
    }
    force = clamp(0.3 + 0.7 * square * pace, 0, 1);
    res = !m ? "mate" : m.rush ? "batted" : "tipped";
  }
  closeReaches(state);
  state.ballTouch = { t, by: p.id, kind, x, y, z, part, with: null, force, out, lane: true };
  if (!m) state.ballTouch.mate = true;
  b.x = x; b.y = y; b.z = z;
  if (b.touched) b.touched.push(p.id);
  return { kind: res, by: m ? p.id : null };
}

// The flight ended early: hands still going up come down empty.
function closeReaches(state) {
  for (const r of state.reaches) {
    if (r.hit !== null) continue;
    r.hit = false;
    if (r.kind === "contest") r.t1 = Math.min(r.t1, state.t + F.after);
  }
}

// (As ball.js catchVisibility: a helper who never saw it leave can't pick it.)
function sees(b, d) {
  const rel = b.releaseDef && b.releaseDef[d.id];
  if (!rel || !rel.isUnderHelper || rel.eyesOnQb) return true;
  return rel.distAim <= 7.5 || rel.distRec <= 7.5 || rel.distLine <= 4.5;
}

// A pick the right read on time takes away comes off his hands.
export function spillPick(state) {
  const k = state.ballTouch;
  const b = state.ball;
  if (!k || !k.lane || k.kind !== "pick" || !b.lane) return;
  const L = b.lane;
  const p = state.byId[k.by];
  const m = L.men.find((q) => q.id === k.by);
  const side = m && m.ea > 0 ? -1 : 1;
  k.kind = "tip";
  k.saved = true;
  k.out = tame({ vx: L.ux * L.vh * 0.2 - L.uy * side * 1.5, vy: L.uy * L.vh * 0.2 + L.ux * side * 1.5, vz: 3 }, p, 0, 4.5, F.tipMost);
}
