import { GRAVITY, FIELD_WIDTH } from "../sim/field.js";
import { DT } from "../sim/engine.js";
import { DIM, hashId, basePose } from "./rig.js";

// How the players move. Each frame every player gets a target pose from what
// the simulation says he is doing (his stance, his stride, a throw, a catch,
// a block, a tackle), and the pose he is actually drawn in eases toward it,
// so a stance flows into a start and a stride into a cut instead of snapping.
//
// Strides are driven by distance covered, so a paused or slowed replay
// freezes or slows mid-stride and nobody skates.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => t * t * (3 - 2 * t);
const NUM = ["pelvisF", "pelvisZ", "pitch", "roll", "twist", "headPitch", "headYaw", "fall"];
const A = DIM.ankleZ;

function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// A point in the world as [forward, right] in a player's body space, for a
// body facing `face`.
function toBody(p, x, y, face = p.facing) {
  const dx = x - p.x;
  const dy = y - p.y;
  const c = Math.cos(face);
  const s = Math.sin(face);
  return [dx * c + dy * s, dx * s - dy * c];
}

// The teach tape hands the picture the finished play with every player put
// back where he was at one recorded step. What the play was doing at that
// step comes from the tape (snap-flow's flow.tape, or anything shaped like
// it: { step, fraction, phase }): its phase, and the simulation's clock at
// that step. This is the state as the poses and the camera should read it
// then. The tape also puts back who was on the ground and the man each
// screen blocker had. What it can't put back (which rusher a pass blocker
// had, when that rusher shed him) is read off who is standing next to whom;
// the functions below ask `state.tape` for that.
export function momentOf(state, tape) {
  const ti = state.throwInfo;
  const phase = tape.phase;
  const t = (tape.step + 1) * DT;
  const m = Object.create(state);
  m.tape = true;
  m.t = t;
  m.phase = phase;
  m.ball = Object.create(state.ball);
  m.ball.state = phase === "live" ? "held" : phase === "air" ? "air" : phase === "yac" ? "carried" : state.result && state.result.kind === "incomplete" ? "dead" : "carried";
  m.carrier = phase === "yac" || phase === "dead" ? state.carrier : null;
  // Called for and not yet thrown.
  m.throwQueue = phase === "live" && ti && ti.targetId && t >= (ti.commandT ?? ti.t) && t < ti.t ? { id: ti.targetId, t0: ti.commandT ?? ti.t } : null;
  // He took off at some point the tape doesn't mark: he is a runner from
  // when he is running, or past the line. A ball he pulled from the mesh
  // came out when the mesh ended.
  const qb = state.qb;
  m.qbRunner = !!state.qbRunner && (phase !== "live" || qb.y > state.los || Math.hypot(qb.vx || 0, qb.vy || 0) > 4.5);
  m.qbPulled = phase === "live" && !!state.qbPulled && !!state.drop && t >= (state.drop.mesh || 0);
  return m;
}

// The nearest standing man on the other side within `reach` yards, or null.
// `only`: the positions that count. `ahead`: leave out anyone more than a
// step behind him (toward his own goal line).
function nearestFoe(p, state, reach, only = null, ahead = false) {
  let best = null;
  let bd = reach;
  for (const d of p.side === "O" ? state.defense : state.offense) {
    if (d.down > 0 || (only && !only[d.pos]) || (ahead && d.y < p.y - 0.4)) continue;
    const dd = Math.hypot(d.x - p.x, d.y - p.y);
    if (dd < bd) {
      bd = dd;
      best = d;
    }
  }
  return best;
}
const LINE = { OL: 1, TE: 1, FB: 1 };

// A handed-off run being played out after the whistle (sim/run-film.js):
// the back has the ball, the line is run blocking and the defense rallies.
const runPlaying = (state) => !!state.run && state.phase === "yac";

// On a screen the line lets its rushers go and runs out in front of the
// ball, and the receivers block for it. Such a blocker is a runner like
// anyone else until he has a man. (On the tape the line is holding again
// until the moment it let go.)
function leading(p, state) {
  const sb = p.screenBlock;
  if (!sb || !sb.released) return false;
  if (!state.tape || p.pos !== "OL") return true;
  const sc = state.screen;
  return !!sc && sc.releasedAt != null && state.t >= sc.releasedAt;
}

// The man a blocker has: his rusher in protection, the defender he has
// picked up out in front of a screen once he has reached him, or on a run
// the defender in front of him (one he has got past is somebody else's: he
// doesn't turn round for him).
function blockMan(p, state) {
  if (runPlaying(state)) return LINE[p.pos] && p.id !== state.carrier ? nearestFoe(p, state, 1.7, null, true) : null;
  if (leading(p, state)) {
    // (The tape puts back the man he had at each step.)
    const d = p.screenBlock.engaged && state.byId[p.screenBlock.engaged];
    return d && Math.hypot(d.x - p.x, d.y - p.y) < 2.2 ? d : null;
  }
  const d = (p.block && p.block.rusherId && state.byId[p.block.rusherId]) || null;
  // A lineman who let his rusher go for a screen keeps no record of him: on
  // the tape, before he let go, it is the man on him.
  return !d && state.tape && !p.block && p.pos === "OL" ? nearestFoe(p, state, 1.7) : d;
}

// Out in front of a screen a blocker works to the ball side of his man,
// often chest to chest, where the line from him to the man swings about. He
// squares up along the line from the ball to the man instead. While he is
// still on the wrong side of him (his man between him and the ball) he
// faces the man.
function squareTo(p, d, state) {
  const b = (state.carrier && state.byId[state.carrier]) || state.ball;
  const mx = d.x - p.x;
  const my = d.y - p.y;
  const ml = Math.hypot(mx, my);
  const ax = d.x - (b && Number.isFinite(b.x) ? b.x : NaN);
  const ay = d.y - (b && Number.isFinite(b.y) ? b.y : NaN);
  const al = Math.hypot(ax, ay);
  if (!(al > 1) || ml < 1e-3) return Math.atan2(my, mx);
  // 1 when he is between the ball and his man, -1 when his man is between.
  const side = (ax * mx + ay * my) / (al * ml);
  // How much the ball's line counts: all of it once he is on the ball side
  // or right on top of his man, none when his man is plainly in the way.
  const w = 1 - (1 - clamp(side * 2, 0, 1)) * clamp(ml / 0.5, 0, 1);
  return Math.atan2((ay / al) * w + (my / ml) * (1 - w), (ax / al) * w + (mx / ml) * (1 - w));
}

// The mesh: on an option, an RPO or the shovel option the quarterback holds
// the ball in the back's belly and rides it while he reads his man. On the
// shovel option he rides on even after the flip is called for; otherwise a
// press to throw, or pulling it, takes the ball out.
function riding(state) {
  const d = state.drop;
  if (!d || !d.mesh || !(d.rpo || d.option) || state.phase !== "live" || state.ball.state !== "held" || state.carrier || state.qbRunner) return false;
  // A called run is handed off whenever the back gets there.
  if (d.run) return true;
  return d.shovel ? state.t < d.shovel : !state.qbPulled && state.t < d.mesh && !state.throwQueue;
}
const meshBack = (state) => state.offense.find((p) => p.routeKey === "mesh") || null;
// The back coming for the ball on a called run: a runner, nobody's blocker.
const takingIt = (p, state) => !!state.drop && !!state.drop.run && p.routeKey === "mesh";
// The ball was given and the play ended at the mesh, with the back holding
// it. (A game that plays the run out has him carrying it from there.)
const gave = (state) => state.phase === "dead" && !!state.rpoGave && !state.carrier;

// The back meshing with him, while the ball is being ridden or has just
// been given, when the two are close enough to be drawn at it. On a called
// run the back comes downhill for the ball from yards behind him: the
// quarterback has it out for him over his last few steps.
function meshWith(state) {
  const b = riding(state) || gave(state) ? meshBack(state) : null;
  return b && Math.hypot(state.qb.x - b.x, state.qb.y - b.y) < (state.drop.run ? 3.2 : 2.2) ? b : null;
}

// Who is drawn holding the ball when nobody is carrying it: the quarterback,
// or the back he has just handed it to.
export function ballHolder(state) {
  if (state.carrier) return state.byId[state.carrier] || state.qb;
  return (gave(state) && meshBack(state)) || state.qb;
}

// The tackle. The men going down at the whistle are the ball carrier and
// the man who got him, and a diving tackle is made from a step or more off
// (about one in twenty from over 1.2 yd). He is drawn diving that last step
// as they go down. fallers: the ids going down; deadFor: seconds since the
// whistle. Returns null, or whom to move and by how much: { id, dx, dy }.
const lunge = { id: "", dx: 0, dy: 0 };
export function tackleEase(state, fallers, deadFor) {
  const r = state.result;
  if (!fallers || fallers.size < 2 || state.phase !== "dead" || !r) return null;
  const c = r.kind === "sack" ? state.qb : state.carrier ? state.byId[state.carrier] : null;
  if (!c || !fallers.has(c.id)) return null;
  for (const id of fallers) {
    const d = state.byId[id];
    if (!d || d === c || d.side === c.side) continue;
    const dx = c.x - d.x;
    const dy = c.y - d.y;
    const gap = Math.hypot(dx, dy);
    if (gap < 0.9 || gap > 3) return null;
    // (In a fifth of a second, or longer from further off: he closes at no
    // more than a sprinter's nine yards a second.)
    const step = (gap - 0.8) * smooth(clamp(deadFor / Math.max(0.22, (gap - 0.8) / 6), 0, 1));
    lunge.id = id;
    lunge.dx = (dx / gap) * step;
    lunge.dy = (dy / gap) * step;
    return lunge;
  }
  return null;
}

// The tackle as it is drawn, worked out once at the whistle. The man hit
// goes down the way he is hit: his own way on, bent by the man who hit him,
// onto his front if that is ahead of him and onto his back if it is behind.
// The tackler comes through his hips and wraps them, his head to one side.
// Returns null, or { carrier, tackler, from, way, back, side }: their ids;
// the way the tackler comes and the way the man hit goes down (the sim's
// angles); whether he lands on his back; and which side of the carrier's
// hips the tackler's head goes (1: the tackler's right).
const plans = new WeakMap();
export function tacklePlan(state, fallers) {
  const r = state.result;
  if (!fallers || fallers.size < 2 || state.phase !== "dead" || !r || r.oob) return null;
  if (plans.has(r)) return plans.get(r);
  let plan = null;
  const c = r.kind === "sack" ? state.qb : state.carrier ? state.byId[state.carrier] : null;
  let d = null;
  if (c && fallers.has(c.id)) for (const id of fallers) if (state.byId[id] && state.byId[id].side !== c.side) d = state.byId[id];
  if (d) {
    const gx = c.x - d.x;
    const gy = c.y - d.y;
    const sd = Math.hypot(d.vx || 0, d.vy || 0);
    // He comes at the man; on top of him already, the way he was running.
    const from = Math.hypot(gx, gy) > 0.3 ? Math.atan2(gy, gx) : sd > 1 ? Math.atan2(d.vy, d.vx) : d.facing;
    // He goes the way he is hit, carried on by as much of his own way as
    // isn't straight back into the man who hit him: a runner caught from
    // behind goes down forward, one hit from the side goes forward and
    // across, and one met head on is stopped and put on his back. (Never
    // back through his tackler: they would pass through each other.)
    const hit = 0.6 * Math.max(3, sd);
    const into = Math.min(0, (c.vx || 0) * Math.cos(from) + (c.vy || 0) * Math.sin(from));
    const way = Math.atan2(Math.sin(from) * (hit - into) + (c.vy || 0), Math.cos(from) * (hit - into) + (c.vx || 0));
    const back = Math.abs(angleDiff(way, c.facing)) > BEHIND;
    // He ends along the man's legs, on the side of them he came from, his
    // head beside the man's hip; from straight behind or straight on,
    // either side.
    const lean = Math.sin(angleDiff(way, from));
    const side = Math.abs(lean) > 0.1 ? (lean > 0 ? -1 : 1) : hashId(d.id) % 2 ? 1 : -1;
    plan = { carrier: c.id, tackler: d.id, from, way, back, side };
  }
  plans.set(r, plan);
  return plan;
}
// A man hit goes onto his back when the way he goes down is more than this
// far round from the way he faces (radians).
const BEHIND = 1.75;

// The simulation leaves the back standing a step and a half from the
// quarterback through the mesh. Drawn, he steps in to the ball for the ride
// and back out after it. One of these for each picture; call update once a
// frame. Returns null, or whom to move and by how much: { id, dx, dy }.
export function createMeshEase() {
  let k = 0;
  let last = null;
  const out = { id: "", dx: 0, dy: 0 };
  return {
    update(state, now = 0) {
      const dt = last === null ? 0 : clamp(now - last, 0, 0.1);
      last = now;
      const b = meshBack(state);
      if (!b || state.phase === "presnap") {
        k = 0;
        return null;
      }
      // (On a called run he comes to the ball himself.)
      k += ((meshWith(state) && !state.drop.run ? 1 : 0) - k) * (1 - Math.exp(-dt * 10));
      if (k < 0.01) return null;
      const dx = state.qb.x - b.x;
      const dy = state.qb.y - b.y;
      const l = Math.hypot(dx, dy) || 1;
      // No closer than two men standing side by side.
      const step = Math.min(0.45, Math.max(0, l - 0.95)) * k;
      out.id = b.id;
      out.dx = (dx / l) * step;
      out.dy = (dy / l) * step;
      return out;
    },
  };
}

// A flip: the shovel, pushed underhand to a man crossing in front of him,
// not thrown.
export function isFlip(state) {
  const ti = state.throwInfo;
  const r = ti && state.byId[ti.targetId];
  return !!(r && r.routeKey === "shovel");
}

// The release. The simulation lets the ball go on the instant it is thrown,
// before any arm could come through. Drawn, the ball stays in his hand for
// the first tenth of a second of its flight while the arm does, and from
// there flies its arc a little faster, to be where the simulation has it
// by the catch. (A quarter of the flight at most: a ball in the air for a
// third of a second leaves sooner.)
export const RELEASE = 0.1;
export const releaseLag = (ball) => Math.min(RELEASE, 0.25 * (ball.T || 0));
// `el` seconds after the simulation's release, how far along its flight the
// ball is drawn (seconds of the simulation's arc); 0 while it is in his hand.
export function drawnFlight(ball, el) {
  const lag = releaseLag(ball);
  if (!ball.T || el <= lag) return 0;
  return Math.min(ball.T, ((el - lag) / (ball.T - lag)) * ball.T);
}

// Run out of bounds. The simulation blows the whistle with the ball carrier
// still inside the sideline, by as much as three yards, and the man who ran
// him out inside him (result.oob, result.by). Drawn, both run on. The
// carrier is turned out over the line and pulls up a step beyond it; the
// defender goes with him and pulls up short of it. Each keeps about the
// speed he had and loses it as he goes, so neither is slid sideways: what
// he covers across the field he gives up down it.
// deadFor: seconds since the whistle. Returns null, or whom to move, by how
// much, and how fast he is going (yards a second) as he is drawn:
// [{ id, dx, dy, vx, vy }, ...].
const OVER = 0.9; // how far over the line the carrier ends (yards)
const SHORT = 0.5; // and how far inside it the defender does
// The most either goes across the field, in yards a second: nine tenths of
// the speed the carrier had, between a jog and a man running flat out for
// the sideline.
const ACROSS = [5, 7.5];
const shoved = [{ id: "", dx: 0, dy: 0, vx: 0, vy: 0 }, { id: "", dx: 0, dy: 0, vx: 0, vy: 0 }];
export function shoveEase(state, deadFor) {
  const r = state.result;
  const c = state.carrier ? state.byId[state.carrier] : null;
  if (state.phase !== "dead" || !r || !r.oob || !c) return null;
  const edge = c.x < FIELD_WIDTH / 2 ? -1 : 1;
  const line = edge < 0 ? 0 : FIELD_WIDTH;
  // Across: eased out and in, taking as long as it takes at that speed.
  const far = Math.max(0, (line + edge * OVER - c.x) * edge);
  const most = clamp(0.9 * Math.hypot(c.vx || 0, c.vy || 0), ACROSS[0], ACROSS[1]);
  const T = clamp((far * 1.5) / most, 0.5, 1);
  const u = clamp(deadFor / T, 0, 1);
  const k = smooth(u);
  const rate = (6 * u * (1 - u)) / T;
  // Down the field: from the speed he had to none, most of it lost early.
  const on = (T * (1 - Math.pow(1 - u, 2.2))) / 2.2;
  const left = u < 1 ? Math.pow(1 - u, 1.2) : 0;
  const put = (o, who, across) => {
    o.id = who ? who.id : "";
    o.dx = who ? edge * across * k : 0;
    o.vx = who ? edge * across * rate : 0;
    o.dy = who ? (who.vy || 0) * on : 0;
    o.vy = who ? (who.vy || 0) * left : 0;
  };
  put(shoved[0], c, far);
  const d = r.by ? state.byId[r.by] : null;
  put(shoved[1], d, d ? Math.min(Math.max(0, (line - edge * SHORT - d.x) * edge), (most * T) / 1.5 - 0.3) : 0);
  return shoved;
}

// An incompletion. The simulation ends the play with the ball where it was
// missed, still up in the air. Drawn, it carries on: down to the turf, a
// bounce or two, and still. Off a hand it has lost most of its pace; one
// nobody touched (overthrown, off target, thrown away) keeps going.
// since: seconds since the whistle. Returns { x, y, z, dir, tumble, loose }:
// where it is, the way it is travelling, how far it has turned end over end
// (radians), and whether it has come off its flight yet.
const REST = 0.12;
const OFF_A_HAND = { dropped: 1, "broken up": 1, contested: 1, tipped: 1, "batted at the line": 1 };
const fallen = { x: 0, y: 0, z: 0, dir: Math.PI / 2, tumble: 0, loose: false };
export function deadBall(state, since = 0) {
  const b = state.ball;
  const o = fallen;
  o.x = b.x;
  o.y = b.y;
  o.z = Math.max(REST, b.z || 0);
  o.tumble = 0;
  o.loose = false;
  if (!b.T || !b.from || !b.target) return o;
  const touched = !!(state.result && OFF_A_HAND[state.result.why]);
  const keep = touched ? 0.1 : 0.7;
  let vx = ((b.target.x - b.from.x) / b.T) * keep;
  let vy = ((b.target.y - b.from.y) / b.T) * keep;
  let vz = touched ? 0.9 : b.vz0 - GRAVITY * Math.min(state.t - b.releaseT, b.T);
  o.dir = Math.atan2(vy, vx);
  o.loose = touched;
  if (!(since > 0)) return o;
  // Each fall to the turf, then what is left after the bounce.
  let t = since;
  let turning = touched ? since : 0;
  for (let n = 0; n < 3; n++) {
    const fall = (vz + Math.sqrt(vz * vz + 2 * GRAVITY * (o.z - REST))) / GRAVITY;
    if (t < fall) {
      o.x += vx * t;
      o.y += vy * t;
      o.z += vz * t - 0.5 * GRAVITY * t * t;
      o.tumble = turning * 9;
      return o;
    }
    o.x += vx * fall;
    o.y += vy * fall;
    o.z = REST;
    t -= fall;
    if (!touched && n === 0) turning = t;
    o.loose = true;
    vz = (GRAVITY * fall - vz) * 0.36;
    vx *= 0.45;
    vy *= 0.45;
    if (vz < 0.7) break;
  }
  // It skids to a stop and settles flat.
  const k = 1 - Math.exp(-t * 5);
  o.x += (vx / 5) * k;
  o.y += (vy / 5) * k;
  const turned = (turning - t) * 9;
  o.tumble = turned + (Math.ceil(turned / Math.PI) * Math.PI - turned) * k;
  return o;
}

const LINE_OR_BACK = { OL: 1, TE: 1, FB: 1, RB: 1 };

// On a run, the blocker a defender is tied up with: one within a step of
// him, unless the ball carrier is close enough that he is in on the tackle.
function fighting(p, state) {
  const c = state.byId[state.carrier];
  if (c && Math.hypot(c.x - p.x, c.y - p.y) < 2.2) return null;
  const b = nearestFoe(p, state, 1.25, LINE);
  return b && b.id !== state.carrier ? b : null;
}

// Selling the block: the man a screen goes to sets up as a pass blocker at
// the snap and holds it until his route lets him go.
function selling(p, state) {
  return state.phase === "live" && p.routeKey === "screen" && !!p.route && state.t < (p.route.delay || 0) + (p.releaseDelay || 0);
}

// A blocker (a back, most often) on the run to where he will block, with
// nobody near him yet: he is drawn running, not sliding along in his set.
function onTheWay(p, man) {
  const sp = Math.hypot(p.vx || 0, p.vy || 0);
  return p.pos !== "OL" && sp > 4.5 && !(man && Math.hypot(man.x - p.x, man.y - p.y) < 2.5);
}

// In pass protection: all through the drop, and after the throw only for as
// long as his rusher is still locked up with him. Once the ball is out and
// the rusher has shed him, the block is over and he jogs after the ball.
function protecting(p, state) {
  if (state.phase === "live") return true;
  if (state.phase !== "air") return false;
  if (state.tape) {
    // The tape doesn't keep when his rusher shed him: he is blocking while
    // the man he was given is still on him and he hasn't set off after the
    // ball (a pair still locked up is pulling to a stop).
    const man = (p.block && p.block.rusherId && state.byId[p.block.rusherId]) || null;
    if (!man || Math.hypot(man.x - p.x, man.y - p.y) > 1.4) return false;
    const to = state.ball.target || state.ball;
    const l = Math.hypot(to.x - p.x, to.y - p.y) || 1;
    return ((p.vx || 0) * (to.x - p.x) + (p.vy || 0) * (to.y - p.y)) / l < 0.45;
  }
  const d = blockMan(p, state);
  return !!(d && d.rush && d.rush.phase === "engaged" && d.rush.blockerId === p.id);
}

// The way a player is drawn facing. The simulation turns a player toward
// the way he moves, which is right for everyone but a pass blocker: he gives
// ground with his chest to the rusher. He faces his man when he has one
// close, and downfield when he doesn't. When the ball is out and his block
// is over he faces the way he jogs. Once the ball is caught he turns to
// watch it go, and at the whistle he stays as he was (`was`), instead of
// spinning round to the way he was last pushed. A blocker out in front of a
// screen faces the way he runs once he is running (for a moment after he
// lets his rusher go he is still drifting back, and doesn't turn his back
// on the play for it), then the man he picks up.
function wantFace(p, state, was) {
  const phase = state.phase;
  if (phase === "presnap" || p.side !== "O") return p.facing;
  if (p === state.qb && state.drop && state.drop.run && riding(state)) {
    // A called run: he turns to the back coming for the ball. (He has no
    // read to look at, and the simulation gives him no facing here.)
    const b = meshBack(state);
    if (b) return Math.atan2(b.y - p.y, b.x - p.x);
  }
  // The man the ball is thrown to, working to it over a step or two (sitting
  // in a zone window, at the top of a curl): he keeps his chest to where it
  // is coming from. The simulation turns him the way he steps, which is as
  // often away from the ball as toward it. At a run he faces the way he
  // runs and looks back for it. At the whistle he stays as he was.
  const ti = state.throwInfo;
  if (ti && ti.targetId === p.id && !ti.throwaway && (phase === "air" || phase === "dead") && state.ball.T && state.ball.from) {
    const w = clamp((5.5 - Math.hypot(p.vx || 0, p.vy || 0)) / 2, 0, 1);
    if (w > 0) {
      const to = phase === "air" ? Math.atan2(state.ball.from.y - p.y, state.ball.from.x - p.x) : was;
      return p.facing + angleDiff(to, p.facing) * w;
    }
  }
  if (runPlaying(state)) {
    // A run: the line faces the men it is driving, or the way it is going;
    // everyone else is a runner.
    if (!LINE[p.pos] || p.id === state.carrier) return p.facing;
    const d = blockMan(p, state);
    if (d) return Math.atan2(d.y - p.y, d.x - p.x);
    return Math.hypot(p.vx || 0, p.vy || 0) > 1 ? Math.atan2(p.vy, p.vx) : was;
  }
  if (leading(p, state)) {
    if (phase === "dead") return was;
    const d = blockMan(p, state);
    if (d) return squareTo(p, d, state);
    const sp = Math.hypot(p.vx || 0, p.vy || 0);
    const sc = state.screen;
    const drifting = sc && sc.releasedAt != null && state.t - sc.releasedAt < 0.6 && (p.vy || 0) < -0.3 * sp;
    return sp > 1.5 && !drifting ? p.facing : was;
  }
  if (selling(p, state)) return Math.PI / 2;
  if ((p.status !== "blocking" && p.pos !== "OL") || takingIt(p, state)) return p.facing;
  if (phase === "dead") return was;
  if (phase === "yac") {
    const c = state.carrier ? state.byId[state.carrier] : null;
    return c && c.y > p.y ? Math.atan2(c.y - p.y, c.x - p.x) : Math.PI / 2;
  }
  if (!protecting(p, state)) {
    // He faces the way he jogs, once he is going that way: as the ball
    // leaves he may still be giving ground, and doesn't turn round for it.
    const sp = Math.hypot(p.vx || 0, p.vy || 0);
    return sp > 1 && (p.vy || 0) > -0.3 * sp ? Math.atan2(p.vy, p.vx) : was;
  }
  const man = blockMan(p, state);
  if (onTheWay(p, man)) return (p.vy || 0) > -0.3 * Math.hypot(p.vx, p.vy) ? Math.atan2(p.vy, p.vx) : was;
  if (man) {
    const d = Math.hypot(man.x - p.x, man.y - p.y);
    if (d < 7 && man.y > p.y - 1.5) return Math.atan2(man.y - p.y, man.x - p.x);
  }
  return Math.PI / 2;
}

// Both hands reaching toward a point (body space), no farther than `reach`
// from the chest.
function reachFor(o, f, r, z, reach, spread = 0.09) {
  const cz = o.pelvisZ + Math.cos(o.pitch) * DIM.torso;
  const cf = o.pelvisF + Math.sin(o.pitch) * DIM.torso;
  let df = f - cf;
  let dr = r;
  let dz = z - cz;
  const d = Math.hypot(df, dr, dz) || 1;
  const k = Math.min(1, reach / d);
  df *= k;
  dr *= k;
  dz *= k;
  o.hands = [[cf + df, dr - spread, cz + dz], [cf + df, dr + spread, cz + dz]];
}

function stance(o, p, state, huddle, isQb, seed) {
  if (huddle && p.side === "O") {
    if (isQb) {
      // Facing his huddle, leaning in to give them the call.
      o.kind = "huddleQb";
      o.pelvisZ = 0.95;
      o.pitch = 0.34;
      o.feet = [[0.02, -0.17, A], [-0.02, 0.17, A]];
      o.hands = [[0.3, -0.12, 0.98], [0.3, 0.12, 0.98]];
      o.grip = "both";
    } else {
      // Bent at the waist, hands on the knees.
      o.kind = "huddle";
      o.pelvisF = -0.14;
      o.pelvisZ = 0.9;
      o.pitch = 0.78;
      o.headPitch = -0.5;
      o.feet = [[0, -0.2, A], [0, 0.2, A]];
      o.hands = [[0.16, -0.2, 0.58], [0.16, 0.2, 0.58]];
    }
    return;
  }
  if (huddle) {
    // The defense waits on the call: standing tall, hands on hips.
    o.kind = "wait";
    o.pitch = 0.05;
    o.feet = [[0.02, -0.16, A], [-0.02, 0.16, A]];
    o.hands = [[0.05, -0.2, 1.06], [0.05, 0.2, 1.06]];
    return;
  }
  const uc = isQb && p.y > state.los - 2.2;
  const onLine = p.pos === "OL" || p.pos === "DL" || (p.pos === "EDGE" && Math.abs(p.y - state.los) < 1.6);
  if (onLine) {
    // Three-point stance: flat back, one hand down, eyes up.
    o.kind = "three";
    o.pelvisF = -0.3;
    o.pelvisZ = 0.72;
    o.pitch = 1.22;
    o.headPitch = -0.95;
    const s = seed % 2 ? 1 : -1;
    o.feet = [[-0.34 - (s < 0 ? 0.12 : 0), -0.24, A], [-0.34 - (s > 0 ? 0.12 : 0), 0.24, A]];
    const down = [0.36, s * 0.14, 0.05];
    const rest = [-0.02, -s * 0.27, 0.56];
    o.hands = s > 0 ? [rest, down] : [down, rest];
    if (p.label === "C") o.hands = [[0.4, -0.05, 0.1], [0.4, 0.05, 0.1]];
  } else if (isQb && uc) {
    o.kind = "qbUnder";
    o.pelvisF = -0.12;
    o.pelvisZ = 0.86;
    o.pitch = 0.52;
    o.headPitch = -0.4;
    o.feet = [[0, -0.2, A], [0, 0.2, A]];
    o.hands = [[0.42, -0.03, 0.74], [0.42, 0.04, 0.72]];
    o.grip = "both";
  } else if (isQb) {
    o.kind = "qbGun";
    o.pelvisZ = 0.93;
    o.pitch = 0.2;
    o.feet = [[0.04, -0.2, A], [-0.04, 0.2, A]];
    o.hands = [[0.34, -0.09, 1.08], [0.34, 0.09, 1.08]];
    o.grip = "both";
  } else if (p.pos === "RB" || p.pos === "FB") {
    o.kind = "rb";
    o.pelvisF = -0.1;
    o.pelvisZ = 0.86;
    o.pitch = 0.55;
    o.headPitch = -0.4;
    o.feet = [[0, -0.2, A], [0, 0.2, A]];
    o.hands = [[0.18, -0.19, 0.62], [0.18, 0.19, 0.62]];
  } else if (p.side === "O") {
    // Receiver's two-point stance: staggered feet, weight forward.
    o.kind = "wr";
    const s = p.x < state.ballX ? 1 : -1;
    o.pelvisF = -0.02;
    o.pelvisZ = 0.92;
    o.pitch = 0.42;
    o.headPitch = -0.3;
    o.feet = [[s > 0 ? -0.26 : 0.22, -0.12, A], [s > 0 ? 0.22 : -0.26, 0.12, A]];
    o.hands = [[0.2, -0.2, 0.86], [0.2, 0.2, 0.86]];
  } else if (p.pos === "LB" || p.pos === "EDGE") {
    o.kind = "lb";
    o.pelvisF = -0.08;
    o.pelvisZ = 0.88;
    o.pitch = 0.46;
    o.headPitch = -0.35;
    o.feet = [[0, -0.22, A], [0, 0.22, A]];
    o.hands = [[0.26, -0.2, 0.9], [0.26, 0.2, 0.9]];
  } else {
    // Defensive back: knees bent, arms loose in front.
    o.kind = "db";
    const s = seed % 2 ? 1 : -1;
    o.pelvisF = -0.05;
    o.pelvisZ = 0.9;
    o.pitch = 0.38;
    o.headPitch = -0.28;
    o.feet = [[s * 0.1, -0.17, A], [-s * 0.1, 0.17, A]];
    o.hands = [[0.2, -0.2, 0.9], [0.2, 0.2, 0.9]];
  }
}

// Legs and arms for a player on the move: a run going forward, short low
// steps going backward, a shuffle going sideways.
function stride(o, r, speed) {
  const sF = r.sF;
  const sR = r.sR;
  const amp = speed > 0.25 ? clamp(0.08 + speed * 0.042, 0, 0.5) : 0;
  const n = amp / 0.5;
  const back = sF < -0.35;
  const side = !back && Math.abs(sR) > 0.8;
  const low = back || side;
  const ph = r.ph;
  o.kind = amp > 0.03 ? (back ? "backpedal" : side ? "shuffle" : "run") : "stand";
  o.pelvisF = -0.03;
  o.pelvisZ = 0.99 - 0.13 * n - (low ? 0.07 : 0) + 0.022 * n * Math.cos(ph * 2);
  o.pitch = back ? 0.26 : side ? 0.24 : 0.09 + 0.3 * n * Math.max(0.3, sF);
  // Bank into the turn, shoulders working against the hips.
  o.roll = clamp(r.turn * speed * 0.011, -0.3, 0.3);
  o.twist = low ? 0 : 0.2 * n * Math.sin(ph);
  for (let i = 0; i < 2; i++) {
    const s = i ? 1 : -1;
    const phs = ph + (i ? Math.PI : 0);
    const swing = Math.sin(phs);
    const up = Math.max(0, Math.cos(phs));
    // The recovering foot lifts and the knee drives through; backward and
    // sideways the feet stay close to the turf.
    const lift = low ? up * 0.07 * Math.min(1, n * 3) : Math.pow(up, 0.8) * (0.06 + 0.42 * n) * Math.min(1, n * 3);
    const f = sF * swing * amp * (back ? 0.75 : 1.15) - (!low ? lift * 0.22 : 0);
    const w = side ? 0.2 : 0.12 - 0.03 * n;
    const rr = s * w + sR * swing * amp * (side ? 0.55 : 1.0);
    o.feet[i] = [f, side ? s * Math.max(0.07, Math.abs(rr)) : rr, A + lift];
    const u = -swing * Math.min(1, 0.25 + n);
    if (back) o.hands[i] = [0.16 + 0.07 * u, s * 0.24, 1.1 + 0.05 * u];
    else if (side) o.hands[i] = [0.24, s * 0.3, 1.02];
    // Elbows near ninety degrees, hands pumping cheek to hip.
    else o.hands[i] = [0.1 + 0.3 * u, s * (0.27 - 0.07 * Math.max(0, u)), 1.02 + 0.2 * Math.min(1, n * 1.6) + 0.24 * u * Math.min(1, n * 1.6)];
  }
  if (amp < 0.04) {
    // Standing between plays, or set and waiting.
    o.pelvisZ = 0.96;
    o.pitch = 0.16;
    o.feet = [[0.05, -0.17, A], [-0.05, 0.17, A]];
    o.hands = [[0.12, -0.24, 0.96], [0.12, 0.24, 0.96]];
  }
  return n;
}

function target(p, ctx, r, now) {
  const { state, huddle } = ctx;
  const face = r.face;
  const phase = state.phase;
  const presnap = phase === "presnap";
  const isQb = p === state.qb;
  const seed = hashId(p.id);
  const ball = state.ball;
  const o = basePose();
  o.rate = 10;
  o.limbRate = 14;

  // On the ground: cut blocks, broken tackles, and the end of the play.
  const going = ctx.fallers && ctx.fallers.has(p.id);
  // (A replay that doesn't say what it is showing leaves the players as
  // the play ended; who ended it on the ground is up and playing there. The
  // teach tape puts back who was down at each step.)
  const floored = p.down > 0 && (!ctx.replay || !!state.tape);
  if (floored || going) {
    const k = floored ? 1 : smooth(clamp((ctx.deadFor - 0.02) * 2.9, 0, 1));
    const sacked = going && isQb && state.result && state.result.kind === "sack";
    const hitter = going && p.side !== (state.carrier ? state.byId[state.carrier].side : "O") && !sacked;
    const plan = going && !floored ? tacklePlan(state, ctx.fallers) : null;
    o.kind = "down";
    // Why he is on the ground, for the recorded falls (captured.js).
    o.role = floored ? "floored" : sacked ? "sacked" : hitter ? "tackler" : "tackled";
    // The man hit lands on his back when he is hit from in front (a sacked
    // quarterback with nobody on him, always); the tackler has the tackle's
    // plan, to wrap him by.
    o.back = !floored && (plan && plan.carrier === p.id ? plan.back : sacked);
    o.wrap = plan && plan.tackler === p.id ? plan : null;
    o.fall = (o.back ? -1 : 1) * 1.47 * k;
    o.pelvisZ = 0.97;
    o.pitch = o.back ? -0.1 : 0.2 + 0.25 * k;
    o.feet = [[-0.08, -0.15, A], [-0.14, 0.15, A]];
    // The tackler wraps him up; the man going down gets his hands out.
    o.hands = hitter ? [[0.5, -0.1, 1.02], [0.5, 0.1, 1.02]] : o.back ? [[0.2, -0.34, 1.3], [0.2, 0.34, 1.3]] : [[0.42, -0.2, 1.38 - 0.5 * k], [0.36, 0.14, 1.2]];
    o.rate = 30;
    o.limbRate = 24;
    return o;
  }

  if (presnap && r.sp < 0.6) {
    stance(o, p, state, huddle, isQb, seed);
    // Alive at the line: breathing, and the quarterback's helmet follows his eyes.
    o.pelvisZ += 0.006 * Math.sin(now * 1.4 + (seed % 9));
    if (isQb && state.qbEyes && !huddle) o.headYaw = clamp(-angleDiff(state.qbEyes.angle, face), -1.1, 1.1);
    o.rate = 7;
    o.limbRate = 8;
    return o;
  }

  // At the whistle a man comes to a stand in under half a second (the
  // simulation leaves him the speed he had); one the picture runs on keeps
  // the speed he is drawn at.
  const speed = phase === "dead" && !ctx.replay && !r.on ? r.sp * Math.max(0, 1 - (ctx.deadFor || 0) * 2.2) : r.sp;
  const n = stride(o, r, speed);
  o.rate = 12;
  o.limbRate = n > 0.06 ? 34 : 12;
  if (presnap) return o;

  // What keeps a set man alive (feet in the pocket, the drive of a block)
  // runs on the play's clock on the tape: half speed, and still when the
  // tape holds on a caption.
  const beat = state.tape ? state.t + (ctx.lead || 0) : now;
  const ti = state.throwInfo;
  const since = ti && isQb ? state.t - ti.t : 99;
  const holding = isQb && !state.carrier && ball.state === "held";
  const carrying = state.carrier === p.id || holding;

  const back = meshWith(state);
  const ride = !!back;
  if (back && p === back) {
    // The mesh, his side of it: square to the line, a pocket of arms over
    // the ball, ready to take it or to carry out the fake.
    const [qf, qr] = toBody(p, state.qb.x, state.qb.y, face);
    const side = qr < 0 ? -1 : 1;
    o.kind = "mesh";
    o.twist = 0;
    if (speed < 2) {
      // Set beside him, as in the gun.
      o.pelvisZ = 0.9;
      o.pitch = 0.3;
      o.roll = 0;
      o.feet = [[0.14, -0.16, A], [-0.14, 0.16, A]];
    } else {
      // Coming downhill for it: he keeps running, over the ball.
      o.pitch = Math.max(o.pitch, 0.3);
    }
    // The arm nearer the quarterback over the ball, the other under it.
    const over = [clamp(qf * 0.2, -0.05, 0.1) + 0.2, side * 0.2, 1.24];
    const under = [0.22, side * 0.04, 1.02];
    o.hands = side < 0 ? [over, under] : [under, over];
    o.grip = "both";
    o.headPitch = -0.1;
    o.rate = 14;
    o.limbRate = 16;
    return o;
  }
  if (isQb && ride && back) {
    // The ride: the ball out in the back's belly at his belt, both hands on
    // it, weight toward him, eyes on the man he is reading.
    const [bf, br] = toBody(p, back.x, back.y, face);
    const key = state.conflictId ? state.byId[state.conflictId] : null;
    o.kind = "ride";
    o.pelvisZ = 0.93;
    o.pitch = 0.2;
    o.roll = 0;
    o.feet = [[0.12, -0.2, A], [-0.1, 0.2, A]];
    const to = state.qbPulled && state.throwQueue ? state.byId[state.throwQueue.id] : null;
    if (to) {
      // Pulled, and about to flip it: the ball at his own belt, turning to
      // the man coming across.
      const [tf, tr] = toBody(p, to.x, to.y, face);
      o.twist = clamp(Math.atan2(tr, Math.max(0.2, tf)) * 0.4, -0.5, 0.5);
      reachFor(o, Math.max(0.2, tf), tr, 1.04, 0.3, 0.05);
      // (From his own helmet it comes up to where he carries it in the
      // pocket, so he sees the ball before he pushes it.)
      if (ctx.eyes === p.id) reachFor(o, Math.max(0.2, tf), tr, 1.42, 0.5, 0.07);
    } else {
      o.twist = clamp(Math.atan2(br, Math.max(0.2, bf)) * 0.55, -0.7, 0.7);
      reachFor(o, bf, br, 1.06, 0.6, 0.05);
    }
    o.grip = "both";
    if (key) o.headYaw = clamp(-angleDiff(Math.atan2(key.y - p.y, key.x - p.x), face), -1.1, 1.1);
    o.rate = 14;
    o.limbRate = 18;
  } else if (isQb && since >= 0 && since < 0.5 && (ball.state === "air" || ball.state === "dead") && isFlip(state)) {
    // The flip: no wind-up. Both hands push the ball out from his belt to
    // the man crossing in front of him and follow it, palms up.
    const r = state.byId[ti.targetId];
    const [tf, tr] = toBody(p, ball.target ? ball.target.x : r.x, ball.target ? ball.target.y : r.y, face);
    const k = smooth(clamp(since / 0.1, 0, 1));
    const f = smooth(clamp((since - 0.1) / 0.3, 0, 1));
    o.kind = "flip";
    o.pelvisZ = 0.93;
    o.pitch = 0.2 + 0.12 * k - 0.1 * f;
    o.roll = 0;
    o.twist = clamp(Math.atan2(tr, Math.max(0.2, tf)) * 0.5, -0.6, 0.6);
    o.feet = [[0.2, -0.17, A], [-0.14, 0.18, A]];
    reachFor(o, tf, tr, 1.06 + 0.16 * k - 0.1 * f, 0.34 + 0.34 * k - 0.2 * f, 0.07);
    // Seen from his own helmet a push from the belt stays under the bottom
    // of the picture. For the man the camera sits in it comes up through
    // his chest and finishes out in front of him, so he sees both forearms
    // go after the ball.
    if (ctx.eyes === p.id) reachFor(o, tf, tr, 1.34 + 0.34 * k - 0.12 * f, 0.42 + 0.4 * k - 0.2 * f, 0.07);
    o.headYaw = clamp(Math.atan2(tr, Math.max(0.15, tf)), -1.1, 1.1) * (1 - f);
    o.rate = 40;
    o.limbRate = 50;
  } else if (isQb && since >= 0 && since < 0.5 && (ball.state === "air" || ball.state === "dead")) {
    // The throw: the arm comes through, the chest finishes at the target,
    // the hand finishes across the body and the back foot follows.
    const k = clamp(since / 0.09, 0, 1);
    const f = smooth(clamp((since - 0.09) / 0.36, 0, 1));
    o.kind = "throw";
    o.pelvisZ = 0.97;
    o.pitch = 0.08 + 0.14 * k + 0.2 * f;
    o.twist = -0.75 + 1.35 * k + 0.3 * f;
    o.roll = 0;
    o.feet = [[0.34, -0.13, A], [-0.3 + 0.36 * f, 0.15, A + 0.09 * Math.sin(Math.PI * f)]];
    const hand = since < 0.09 ? [-0.12 + k * 0.62, 0.26 - k * 0.04, 1.74 + k * 0.26] : [0.5 - f * 0.08, 0.22 - f * 0.52, 2.0 - f * 1.05];
    o.hands = [[0.18, -0.2, 1.15], hand];
    o.rate = 45;
    o.limbRate = 60;
  } else if (holding && state.throwQueue && !state.qbRunner) {
    // Loaded: ball back by the ear, front shoulder to the target.
    o.kind = "load";
    o.pelvisZ = 0.96;
    o.pitch = 0.08;
    o.twist = -0.75;
    o.roll = 0;
    o.feet = [[0.22, -0.14, A], [-0.2, 0.16, A]];
    o.hands = [[0.28, -0.1, 1.3], [-0.12, 0.26, 1.74]];
    o.rate = 24;
    o.limbRate = 26;
  } else if (holding && !state.qbRunner) {
    // Dropping, in the pocket or rolling out to throw: the ball in both
    // hands up by his throwing shoulder, shoulders turned to throw, feet
    // alive under him. (Up there it shows past his helmet from behind him,
    // where the broadcast camera is; at his chest his own back hid it.)
    o.kind = "pocket";
    o.pitch = Math.max(0.1, o.pitch * 0.6);
    // (He keeps his height through the drop: a stride sits a runner down
    // a tenth of a yard, and from his own helmet the picture sank with him.)
    o.pelvisZ = Math.max(o.pelvisZ, POCKET_HIPS - 0.02);
    o.twist = -0.4;
    o.hands = [[0.15, 0.13, 1.5], [0.03, 0.31, 1.55]];
    o.grip = "both";
    if (ctx.eyes === p.id) {
      // Seen from his own helmet the shoulder carry is beside his face, and
      // a ball at his chest is under the bottom of the picture. For the man
      // the camera sits in it is carried out in front, squarer to the line,
      // and set from his eyes, not from the ground: wherever his head goes
      // as he drops, sets and hitches, the top of the ball rides along the
      // bottom of what he sees, at the upper of the two lower bars of his
      // facemask. From under center it comes up from the snap: low for the
      // first fifth of a second, up over the next.
      const [ef, ez] = eyesOf(o);
      const low = r.under ? HELMET.low * (1 - smooth(clamp((state.t - HELMET.rise[0]) / (HELMET.rise[1] - HELMET.rise[0]), 0, 1))) : 0;
      const bz = ez - HELMET.down - low;
      o.twist = -0.16;
      o.hands = [[ef + HELMET.out + 0.01, -0.09, bz - 0.035], [ef + HELMET.out - 0.01, 0.09, bz - 0.005]];
    }
    if (n < 0.08) {
      o.feet = [[0.16, -0.15, A], [-0.14, 0.17, A]];
      o.pelvisZ = POCKET_HIPS + 0.012 * Math.sin(beat * 9);
    }
  } else if (carrying) {
    // Ball tucked high and tight; the other arm keeps pumping.
    o.kind = "carry";
    o.hands[1] = [0.16, 0.19, 1.16];
    if (!isQb && runPlaying(state) && state.t - (state.yacStart ?? -9) < 0.3) {
      // Just handed it: both arms closed over the ball for his first steps.
      o.hands = [[0.2, -0.06, 1.1], [0.2, 0.08, 1.04]];
      o.grip = "both";
      o.pitch = Math.max(o.pitch, 0.28);
    }
  } else if (ball.state === "air" && ti && !ti.throwaway && ball.T) {
    const tta = ball.T - (state.t - ball.releaseT);
    const [bf, br] = toBody(p, ball.x, ball.y, face);
    const bd = Math.hypot(bf, br);
    if (ti.targetId === p.id && tta < 0.5 && bd < 9) {
      // The catch: eyes to the ball, hands to it, off the ground for a high one.
      const k = smooth(clamp(1 - (tta - 0.04) / 0.42, 0, 1));
      const bz = clamp(ball.z || 1.5, 0.5, 2.9);
      const jump = clamp(bz - 2.05, 0, 0.4) * k;
      const run = o.hands;
      o.kind = "catch";
      o.pelvisZ += jump;
      o.feet[0][2] += jump;
      o.feet[1][2] += jump;
      o.pitch *= 1 - 0.5 * k;
      reachFor(o, Math.max(0.08, bf), br, bz + 0.02, 0.6);
      for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) o.hands[i][j] = run[i][j] + (o.hands[i][j] - run[i][j]) * k;
      o.headYaw = clamp(Math.atan2(br, Math.max(0.15, bf)), -1.2, 1.2) * k;
      o.headPitch = -0.25 * k;
      o.limbRate = 40;
    } else if (p.side === "D" && tta < 0.3 && bd < 1.9 && !p.rush) {
      // A defender at the catch point gets a hand up.
      const k = smooth(clamp(1 - tta / 0.3, 0, 1));
      const bz = clamp(ball.z || 1.5, 0.8, 2.6);
      o.hands[1] = [o.hands[1][0] + (Math.max(0.1, bf) * 0.55 - o.hands[1][0]) * k, o.hands[1][1] + (br * 0.5 + 0.1 - o.hands[1][1]) * k, o.hands[1][2] + (bz - o.hands[1][2]) * k];
      o.headPitch = -0.2 * k;
    }
  }

  const playOn = phase === "live" || phase === "air";
  if (o.kind === "run" || o.kind === "stand" || o.kind === "backpedal" || o.kind === "shuffle") {
    // In protection he is set to block until the ball is out and his rusher
    // has shed him; out in front of a screen, only once he has a man, and on
    // through the run after the catch.
    // On a run the line drives the men in front of it, and a defender with
    // a blocker on him fights him off (unless he is in on the tackle).
    const running = runPlaying(state);
    const drives = running && p.side === "O" && !!blockMan(p, state);
    const fights = running && p.side === "D" ? fighting(p, state) : null;
    const blocks = running ? drives : leading(p, state) ? phase !== "dead" && !!blockMan(p, state) : selling(p, state) || (!takingIt(p, state) && (p.status === "blocking" || p.pos === "OL") && protecting(p, state) && !onTheWay(p, blockMan(p, state)));
    if (blocks) {
      // Pass set: wide base, hips down, hands inside on the man he has. A
      // run block comes forward instead of sitting back.
      o.kind = "block";
      o.pelvisF = drives ? 0.02 : -0.1;
      o.pelvisZ = Math.min(o.pelvisZ, 0.85);
      o.pitch = drives ? 0.46 : 0.34;
      o.headPitch = -0.2;
      o.twist = 0;
      if (n < 0.1) o.feet = [[0.12, -0.24, A], [-0.16, 0.24, A]];
      const man = blockMan(p, state);
      const [mf, mr] = man ? toBody(p, man.x, man.y, face) : [9, 0];
      if (man && Math.hypot(mf, mr) < 1.9 && mf > -0.3) {
        const drive = 0.03 * Math.sin(beat * 7 + (seed % 5));
        o.pitch = (drives ? 0.5 : 0.42) + drive;
        reachFor(o, mf, mr, 1.26, 0.5 + drive, 0.13);
        o.engaged = true;
      } else o.hands = [[0.42, -0.14, 1.18], [0.42, 0.14, 1.18]];
    } else if (fights) {
      // Taking on a run block: low, hands on the blocker, eyes for the ball.
      const [mf, mr] = toBody(p, fights.x, fights.y, face);
      const c = state.byId[state.carrier];
      o.kind = "rush";
      o.pelvisZ = Math.min(o.pelvisZ, 0.88);
      o.pitch = Math.max(o.pitch, 0.42);
      o.headPitch = -0.25;
      if (mf > -0.3) {
        reachFor(o, mf, mr, 1.24, 0.5, 0.13);
        o.engaged = true;
      }
      if (c) o.headYaw = clamp(-angleDiff(Math.atan2(c.y - p.y, c.x - p.x), face), -1, 1);
    } else if (playOn && p.rush) {
      // The rush: low and forward, hands on the blocker, then reaching for
      // the quarterback.
      o.kind = "rush";
      o.pelvisZ = Math.min(o.pelvisZ, 0.88);
      o.pitch = Math.max(o.pitch, 0.5);
      o.headPitch = -0.3;
      // (The tape doesn't keep who had him: it is the blocker on him.)
      const man = p.rush.blockerId ? state.byId[p.rush.blockerId] : state.tape ? nearestFoe(p, state, 1.5, LINE_OR_BACK) : null;
      const [mf, mr] = man ? toBody(p, man.x, man.y, face) : [9, 0];
      const [qf, qr] = toBody(p, state.qb.x, state.qb.y, face);
      if (man && Math.hypot(mf, mr) < 1.9 && mf > -0.3) {
        reachFor(o, mf, mr, 1.24, 0.5, 0.13);
        o.engaged = true;
      } else if (Math.hypot(qf, qr) < 3 && qf > 0) reachFor(o, qf, qr, 1.5, 0.58, 0.2);
      else o.hands = [[0.46, -0.16, 1.2], [0.44, 0.18, 1.3]];
    }
  }
  return o;
}

// Where a player is drawn between simulation steps: carried on along his
// velocity for the `lead` seconds since the last one. The simulation steps
// 60 times a second; a screen that draws at any other moment would show him
// standing still for a frame, or skipping one.
export const aheadX = (p, lead) => p.x + (p.vx || 0) * lead;
export const aheadY = (p, lead) => p.y + (p.vy || 0) * lead;

// The catch. The simulation makes it at the ball: in one step the receiver
// is put on it, up to a couple of yards from where his body was, and
// state.catchFrom says where that was. hopOf is how far he was moved.
const hopOf = (state) => (state.catchFrom && state.catchPoint ? Math.hypot(state.catchPoint.x - state.catchFrom.x, state.catchPoint.y - state.catchFrom.y) : 0);

// For one player's pose: the length of that hop on the frame it shows (he
// was by where his body stood on the last frame and is by the ball on this
// one), and nothing on any other frame. `was` is where he was last drawn
// from.
function catchHop(state, p, was) {
  const cf = state.catchFrom;
  const hop = hopOf(state);
  if (hop < 0.2 || cf.id !== p.id) return 0;
  const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 0.6;
  return near(was, cf) && near(p, state.catchPoint) ? hop : 0;
}

// Drawn, the receiver is eased onto the ball instead of jumping to it: for
// a tenth of a second after the catch (longer for a long reach, so the ease
// never moves him faster than 9 yd/s) he is drawn part of the way back
// toward where his body was. One of these for each picture; call update once a
// frame.
export function createCatchEase() {
  let wasAir = false;
  let shownAt = null;
  const out = { id: "", dx: 0, dy: 0 };
  return {
    // opts: now (the picture's clock, seconds), lead (seconds past the last
    // simulation step), replay (the teach tape is playing: it runs at half
    // speed and the simulation's clock stands still, so the ease is timed
    // from the frame the ball is first shown caught), deadFor (seconds since
    // the whistle, for a catch that ends the play on the same step).
    // Returns null, or whom to move and by how much: { id, dx, dy }.
    update(state, { now = 0, lead = 0, replay = false, deadFor = 0 } = {}) {
      const cf = state.catchFrom;
      const hop = hopOf(state);
      const air = state.ball.state === "air";
      let since = Infinity;
      let span = Math.max(0.1, hop / 6);
      if (hop >= 0.05) {
        if (replay) {
          if (air) shownAt = null;
          else if (wasAir) shownAt = now;
          if (shownAt !== null) {
            since = now - shownAt;
            span *= 2;
          }
        } else {
          shownAt = null;
          since = state.t - cf.t + lead + (state.phase === "dead" ? deadFor : 0);
        }
      }
      wasAir = air;
      if (!(since >= 0 && since < span)) return null;
      const k = smooth(since / span);
      out.id = cf.id;
      out.dx = (cf.x - state.catchPoint.x) * (1 - k);
      out.dy = (cf.y - state.catchPoint.y) * (1 - k);
      return out;
    },
  };
}

// The simulation lets two players stand on the same spot (a blocker and his
// rusher are points to it). Drawn, they are bodies: anyone closer than two
// bodies can be is eased apart along the line between them, just in the
// picture. list: [{ p, x, y }]; x and y are moved. A man marked `fixed`
// (the player the camera sits in) stays where he is put, and the other man
// gives all the room.
const LINEMAN = { OL: 1, DL: 1, EDGE: 1 };
export function separate(list, scale = 1) {
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.p.down > 0) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.p.down > 0) continue;
        const big = (LINEMAN[a.p.pos] ? 1 : 0) + (LINEMAN[b.p.pos] ? 1 : 0);
        const min = (0.62 + 0.14 * big) * scale;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2);
        // Two players on exactly the same spot part across the field.
        const ux = d > 1e-3 ? dx / d : 1;
        const uy = d > 1e-3 ? dy / d : 0;
        const gap = min - d;
        const back = a.fixed ? 0 : b.fixed ? gap : gap * 0.5;
        a.x -= ux * back;
        a.y -= uy * back;
        b.x += ux * (gap - back);
        b.y += uy * (gap - back);
      }
    }
  }
}

// That easing apart, over time. Who is in whose way changes in one tick (a
// rusher arrives, a man knocked down is on his feet again), and a man
// eased that far in one tick is thrown a third of a yard: from a camera in
// his eyes the picture lurches. So how far each man is eased changes no
// faster than `EASES_APART` yards a second. One of these for each picture.
const EASES_APART = 2;
export function createApart() {
  const off = new Map();
  const seen = new Set();
  return {
    // list: [{ p, x, y, fixed }]; x and y are moved. dt: seconds since the
    // last frame; cut: the picture jumps on this frame, so nothing is
    // eased; apart: false while nobody is eased apart (before the snap),
    // and whoever was comes back to where he is put.
    update(list, scale, dt, cut, apart = true) {
      for (const it of list) {
        it.ox = it.x;
        it.oy = it.y;
      }
      if (apart) separate(list, scale);
      const most = EASES_APART * Math.max(0, dt);
      seen.clear();
      for (const it of list) {
        seen.add(it.p.id);
        let o = off.get(it.p.id);
        const wx = it.x - it.ox;
        const wy = it.y - it.oy;
        // (A man first drawn on this frame starts where he should be.)
        if (!o || cut) {
          if (!o) off.set(it.p.id, (o = [0, 0]));
          [o[0], o[1]] = [wx, wy];
        } else {
          const far = Math.hypot(wx - o[0], wy - o[1]);
          const k = far > most ? most / far : 1;
          o[0] += (wx - o[0]) * k;
          o[1] += (wy - o[1]) * k;
        }
        it.x = it.ox + o[0];
        it.y = it.oy + o[1];
      }
      for (const id of off.keys()) if (!seen.has(id)) off.delete(id);
    },
  };
}

// How high a quarterback's hips are when he stands in the pocket (yards).
export const POCKET_HIPS = 0.95;
// Where a pose's eyes are in his own space: [forward, up].
function eyesOf(o) {
  const up = DIM.torso + DIM.neck;
  const ha = o.pitch + o.headPitch;
  return [o.pelvisF + Math.sin(o.pitch) * up + Math.sin(ha) * DIM.head + 0.08, o.pelvisZ + Math.cos(o.pitch) * up + Math.cos(ha) * DIM.head + 0.015];
}
// The ball as the man the camera sits in carries it in the pocket: its
// middle `out` yards ahead of his eyes and `down` below them. From under
// center it starts `low` yards lower still, and comes up between the two
// `rise` times after the snap (seconds).
const HELMET = { out: 0.46, down: 0.29, low: 0.12, rise: [0.12, 0.32] };

// The fastest a posed hand, a throwing arm and a foot move (yards a second).
const LIMB = { hand: 20, arm: 36, foot: 22 };
// `at` moved `k` of the way to `to`, and no further than `most`.
function toward(at, to, k, most) {
  const d = [(to[0] - at[0]) * k, (to[1] - at[1]) * k, (to[2] - at[2]) * k];
  const far = Math.hypot(d[0], d[1], d[2]);
  const f = far > most ? most / far : 1;
  for (let j = 0; j < 3; j++) at[j] += d[j] * f;
}

// The fastest a man is drawn turning on his feet (radians a second).
const TURN = 14;
// Going to the ground: this fast at the whistle, falling to [1] over [2]
// seconds; [3] for a tackler with his arms round his man.
const TURN_DOWN = [9, 1.2, 0.3, 4];

// A defender in coverage looks where the simulation has him looking (the
// quarterback, his man) while he goes somewhere else, at up to nine yards a
// second. No man's legs do that with his hips to what he is looking at:
// drawn so, a corner bailing or a linebacker getting to his landmark slid
// over the turf, his planted foot at four yards a second. His hips are set
// square to the way he is going instead: forward, backward or sideways,
// whichever is nearest the way he is looking that legs can manage at his
// speed (nobody backpedals or shuffles at a sprint: past BACKWARD and
// SIDEWAYS yards a second he turns and runs). His shoulders and head turn
// back to where he is looking (overShoulder).
//
// BACKWARD is as fast as the recorded pedal keeps its height. It was walked
// at 0.75 yards a second; stepped longer to go faster, its man sinks: a
// tenth of a yard by 4, into a lunge by 4.6. Turning him sooner than that
// (at 3, and sideways at 2, where the takes stop holding their feet when he
// goes steadily) was tried and not kept: over 24 snaps a defender's planted
// foot slid 1.70 yards a second before and 1.73 after. The slide is in his
// changes of direction, not in his pedal.
const BACKWARD = 3.2;
const SIDEWAYS = 4.2;
// He keeps the way he is going until he is this much faster than it allows
// (yards a second), or another is this much nearer his look (radians).
const KEEPS = [0.3, 0.35];
const WAYS = [0, Math.PI, Math.PI / 2, -Math.PI / 2];
// Going sideways, his hips are no further than this round from what he is
// watching (radians).
const HALF_ROUND = 1.2;
function hipsFor(r, look, travel, sp) {
  let hips = look;
  let way = null;
  let least = Infinity;
  for (const a of WAYS) {
    const same = r.way === a;
    const most = a === 0 ? Infinity : (a === Math.PI ? BACKWARD : SIDEWAYS) + (same ? KEEPS[0] : 0);
    if (sp > most) continue;
    const round = Math.abs(angleDiff(look, travel - a));
    // (Sideways is for a man going across what he watches. Going away from
    // it faster than he can pedal, he turns and runs: he doesn't shuffle
    // with his shoulder to it.)
    if (Math.abs(a) === Math.PI / 2 && round > HALF_ROUND) continue;
    const cost = round - (same ? KEEPS[1] : 0);
    if (cost < least) {
      least = cost;
      way = a;
      hips = travel - a;
    }
  }
  r.way = way;
  return hips;
}
// How far a man can look round from his hips, and how that is shared: his
// shoulders turn [0] of it, up to [1] radians, and his head the rest, up to
// [2]. `look` is radians to his left. Returns [shoulders, head].
const ROUND = [0.5, 0.7, 1.05];
export function overShoulder(look) {
  const twist = clamp(look * ROUND[0], -ROUND[1], ROUND[1]);
  return [twist, clamp(look - twist, -ROUND[2], ROUND[2])];
}

export function createMotion() {
  const recs = new WeakMap();
  return {
    // The pose to draw this frame. ctx: { state, huddle, fallers, deadFor,
    // replay, snap }. `snap` skips the easing (a cut to a new shot).
    // `on`: a man the picture runs on after the simulation has stopped him
    // (shoveEase's { dx, dy, vx, vy }). He strides over the ground he is
    // drawn covering, at the speed he is drawn going, facing the way he goes.
    pose(p, ctx, now, on = null) {
      let r = recs.get(p);
      const px = p.x + (on ? on.dx : 0);
      const py = p.y + (on ? on.dy : 0);
      const vx = on ? on.vx : p.vx || 0;
      const vy = on ? on.vy : p.vy || 0;
      const sp = Math.hypot(vx, vy);
      // (A facing the simulation hasn't got, which is not a number, never
      // reaches the picture: he stays as he was.)
      const sane = (a, or) => (Number.isFinite(a) ? a : or);
      if (!r) {
        const f = sane(p.facing, Math.PI / 2);
        r = { t: now, x: px, y: py, facing: f, face: f, ph: hashId(p.id) % 7, sp, sF: 1, sR: 0, turn: 0, cur: null, on: false, way: null, look: 0, under: false };
        recs.set(p, r);
      }
      const dt = clamp(now - r.t, 0, 0.1);
      // The step the simulation puts a receiver on the ball is not ground
      // he ran: it doesn't count as a stride, or as a cut to a new shot.
      const moved = Math.max(0, Math.hypot(px - r.x, py - r.y) - catchHop(ctx.state, p, r));
      const jump = moved > 1.5;
      const e = (rate) => 1 - Math.exp(-dt * rate);
      r.on = !!on;
      let want = on ? (sp > 1.5 ? Math.atan2(vy, vx) : r.face) : sane(wantFace(p, ctx.state, r.face), r.face);
      // A defender on the move: his hips square to the way he goes.
      let looks = null;
      if (p.side === "D" && !on && ctx.state.phase !== "presnap" && !(p.down > 0)) {
        if (ctx.state.phase === "dead") {
          // At the whistle he stays as he was.
          if (r.way !== null) [looks, want] = [want, r.face];
        } else if (sp > 1.2) {
          looks = want;
          want += angleDiff(hipsFor(r, want, Math.atan2(vy, vx), sp), want) * smooth(clamp((sp - 1.2) / 0.8, 0, 1));
        } else r.way = null;
      } else r.way = null;
      // (A man who has just caught it facing the ball takes a moment to
      // turn upfield; he doesn't spin on the spot.)
      const st = ctx.state;
      const turning = st.phase === "yac" && st.carrier === p.id && st.t - (st.yacStart ?? -9) < 0.35;
      // (However fast the simulation turns him, a body takes a quarter of
      // a second to turn right round.)
      // At the whistle the man hit turns the way he is going down, and the
      // man who hit him the way he came.
      const plan = ctx.fallers && ctx.fallers.has(p.id) && !(p.down > 0) ? tacklePlan(ctx.state, ctx.fallers) : null;
      let wrapping = false;
      if (plan && (plan.carrier === p.id || plan.tackler === p.id)) {
        wrapping = plan.tackler === p.id;
        // (The tackler comes the way he came, and is pulled round the way
        // his man goes down: he ends along the man's legs.)
        want = wrapping ? plan.from + angleDiff(plan.way, plan.from) * smooth(clamp(((ctx.deadFor || 0) - 0.1) / 0.4, 0, 1)) : plan.back ? plan.way + Math.PI : plan.way;
        looks = null;
      }
      let swing = angleDiff(want, r.face);
      if (looks !== null) {
        // He opens to what he is watching: if the short way round would
        // turn his back on it, he goes the long way.
        const behind = angleDiff(looks, r.face + Math.PI);
        if (behind * swing > 0 && Math.abs(behind) < Math.abs(swing)) swing -= Math.sign(swing) * Math.PI * 2;
      }
      // (A man going down turns while he is still up: once his head is a
      // yard from his feet it would be whipped round.)
      // (The tackler has hold of him by then, and swings round from his
      // shoulders: his head stays where it is.)
      const most = (wrapping ? Math.max(TURN_DOWN[3], TURN_DOWN[0] * (1 - (ctx.deadFor || 0) / TURN_DOWN[2])) : plan ? Math.max(TURN_DOWN[1], TURN_DOWN[0] * (1 - (ctx.deadFor || 0) / TURN_DOWN[2])) : TURN) * dt;
      r.face = jump || ctx.snap ? want : r.face + clamp(swing * e(want === p.facing && !turning && !on ? 30 : 9), -most, most);
      // How far round from his hips he is looking (to his left).
      // (Going straight away from it he could look over either shoulder:
      // he keeps to the one he has.)
      let round = looks === null ? 0 : angleDiff(looks, r.face);
      if (Math.abs(round) > 2.2 && round * r.look < 0) round = -round;
      r.look = jump || ctx.snap ? round : r.look + (round - r.look) * e(10);
      r.sp += (sp - r.sp) * (jump ? 1 : e(14));
      if (sp > 0.3) {
        const c = Math.cos(r.face);
        const s = Math.sin(r.face);
        const f = (vx * c + vy * s) / sp;
        const rt = (vx * s - vy * c) / sp;
        r.sF += (f - r.sF) * (jump ? 1 : e(12));
        r.sR += (rt - r.sR) * (jump ? 1 : e(12));
      }
      if (dt > 0) {
        const w = clamp(angleDiff(r.face, r.facing) / dt, -8, 8);
        r.turn += (-w - r.turn) * e(8);
      }
      // One full cycle (two steps) covers more ground the faster he goes.
      if (!jump) r.ph += (moved / ((r.sF < -0.35 ? 0.72 : 1) * (1.0 + 0.38 * r.sp))) * Math.PI * 2;
      r.t = now;
      r.x = px;
      r.y = py;
      r.facing = r.face;

      // (Whether he took the snap from under center: his hands come up
      // from there.)
      if (ctx.state.phase === "presnap") r.under = p === ctx.state.qb && p.y > ctx.state.los - 2.2;
      const T = target(p, ctx, r, now);
      T.face = r.face;
      // Looking round: shoulders and head turned from his hips. (On the
      // ground he doesn't.)
      T.look = T.kind === "down" ? 0 : r.look;
      if (Math.abs(T.look) > 0.01) {
        const [twist, yaw] = overShoulder(T.look);
        T.twist += twist;
        // (A pose's head is turned from his hips, not from his shoulders.)
        T.headYaw = clamp(T.headYaw - twist - yaw, -1.75, 1.75);
        // His arms go round with his shoulders.
        const c = Math.cos(twist);
        const s = Math.sin(twist);
        for (const h of T.hands) {
          const f = h[0] - T.pelvisF;
          h[0] = T.pelvisF + f * c + h[1] * s;
          h[1] = -f * s + h[1] * c;
        }
      }
      const c = r.cur;
      if (!c || ctx.snap || jump) {
        r.cur = T;
        return T;
      }
      const a = e(T.rate);
      const b = e(T.limbRate);
      for (const k of NUM) c[k] += (T[k] - c[k]) * a;
      // (However quickly a pose asks for them, a hand or a foot goes no
      // faster than a man's does: a defender's hand to a ball arriving was
      // up in one frame.)
      const arm = (T.kind === "throw" || T.kind === "load" ? LIMB.arm : LIMB.hand) * dt;
      for (let i = 0; i < 2; i++) {
        toward(c.feet[i], T.feet[i], b, LIMB.foot * dt);
        toward(c.hands[i], T.hands[i], b, arm);
      }
      c.kind = T.kind;
      c.grip = T.grip;
      c.role = T.role;
      c.engaged = T.engaged;
      c.face = T.face;
      c.look = T.look;
      c.back = T.back;
      c.wrap = T.wrap;
      return c;
    },
  };
}
