import { GRAVITY, FIELD_WIDTH, END_LINE_OWN, END_LINE_OPP } from "../sim/field.js";
import { DT } from "../sim/engine.js";
import { DIM, hashId, basePose, buildOf } from "./rig.js";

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

// A rusher beats his man. The simulation frees him and stops his blocker
// where he stands for `floor` seconds. The blocker is square between him
// and the quarterback, so his way there is through the blocker: drawn as
// the simulation has them, their trunks were 0.39 yd into each other for
// half a second, on 96% of the times it happened, with the blocker folded
// at the waist on the falling take. The simulation is not changed for it
// (its rush sets the answer keys). In the picture alone:
// - The rusher goes by one shoulder. From the moment he wins he is drawn
//   up to `far` yards to one side of where the simulation has him (out
//   over `into` seconds), until he is `past` the man he beat, and by
//   `lasts` seconds however that goes (back over `out`). It is across his
//   way to the quarterback and never along it, and for the rest of the
//   play the easing apart moves him no way that is toward the
//   quarterback: so he is not drawn nearer the quarterback than he is,
//   and within `clear` yards of the quarterback not to one side at all.
//   From `clear + fade` yards of the quarterback in, the step is less and
//   the room between him and any other man is more and more the other
//   man's to give, and inside `clear` all of it: he comes onto the
//   simulation's spot on a curve over those yards, not in his last step
//   (and sideways no faster than anyone is eased), and gets to the
//   quarterback where it has him (a sack lands where and when it says).
//   Going by
//   (the step and `tail` seconds after) he is no more than `most` yards
//   from where he is.
//   An edge rusher goes round the outside; an inside man by the shoulder
//   away from the nearest other blocker within `room` yards. He turns his
//   near shoulder through the gap (`rips`).
// - The blocker stays on his feet in his set, turning with the man going
//   by him and reaching for him (and stays turned to him, however far past
//   him he goes), at no more than `pivots` radians a second, stepping
//   round as he does: his head and shoulders go onto him first and his
//   hips come round under them, the foot on the side he turns to stepping
//   first. He gives way `gives` yards to the other side (and
//   what the rusher can't take, hard by the quarterback). The
//   two pass as near as `brush` yards, middle to middle, both stepping
//   at up to `rate` yards a second (the blocker gathering and slowing as
//   a man stepping does: createApart); and between those two it is the
//   blocker who gives the room, for the rest of the play.
// - A protector with nobody locked on him (a lineman, or a back with
//   `help`) squares up to a rusher who has beaten his man and is within
//   `turns` yards (where he is drawn), as the simulation already slides
//   him that way; and, the play live, to a rusher nobody had whom the
//   simulation has him help on. His head goes to the man first, from
//   `sees` yards.
// A play on which nobody is beaten, and no protector with nobody on him is
// within `sees` yards of a rusher nobody had, draws as it did (but for the
// feet of a man in his set, which step: captured.js). The teach tape draws a
// shed as it was drawn live (shedOf's record); a replay that isn't told
// which moment it is showing draws as it did.
const BY = { floor: 0.25, lasts: 0.8, tail: 0.4, into: 0.12, out: 0.2, past: 0.25, over: 0.45, far: 0.45, most: 0.5, clear: 1.2, fade: 2.8, brush: 0.95, rate: 3.2, turns: 2.5, room: 2.5, rips: -0.8, gives: 0.55, pivots: 5, stands: 2, sees: 4 };
// (How fast a blocker's hips turn to a man who has got by him, radians a
// second: for the picture's feet.)
export const PIVOTS = BY.pivots;
// (The rusher, to when he won, which shoulder, and whom he beat. Kept for
// as long as the play's players are: the teach tape, which puts the same
// men back where they were, draws him going by as he was drawn live.)
const sheds = new WeakMap();
function shedOf(state, r, replay, readonly = false) {
  const rs = r.rush;
  // (A replay that isn't told which moment it is showing draws as it did.)
  if ((replay && !state.tape) || !rs || rs.phase !== "free" || !rs.blockerId) return null;
  let rec = sheds.get(r);
  const b = state.byId[rs.blockerId];
  // (How long his blocker has left on his knees says when it was. The
  // teach tape puts that back at each step, so a shed nobody saw live is
  // found there as it is live.)
  const stopped = b && b.down > 0 && b.down <= BY.floor && b.block && b.block.rusherId === r.id && !b.block.engaged;
  // (A frame drawn after that quarter second: the simulation's count of how
  // long he was locked up against how long he needed says he won, as a
  // rusher let go once the ball is thrown did not. Not on the tape, where
  // that count is the play's last and says nothing of when.)
  const late = !rec && !stopped && !state.tape && rs.engagedT >= rs.winT;
  if (stopped || late) {
    const t0 = state.t - (BY.floor - (stopped ? b.down : 0));
    if (!rec || Math.abs(rec.t0 - t0) > 0.05) {
      const q = state.qb;
      const d = Math.hypot(q.x - r.x, q.y - r.y) || 1;
      // (The side to the left of his way to the quarterback is 1.)
      const outside = (-(q.y - r.y) / d) * (Math.sign(r.x - state.ballX) || 1) > 0 ? 1 : -1;
      // (An inside man goes by the shoulder away from the nearest other
      // blocker within `room` yards; with none, his and his blocker's names
      // give it.)
      let [near, across] = [BY.room, 0];
      for (const o of state.offense) {
        const far = Math.hypot(o.x - r.x, o.y - r.y);
        if (o !== b && o.block && far < near) [near, across] = [far, (-(o.x - r.x) * (q.y - r.y) + (o.y - r.y) * (q.x - r.x)) / d];
      }
      const inside = across ? -Math.sign(across) : hashId(r.id + b.id) % 2 ? 1 : -1;
      rec = { t0, side: rs.edge ? outside : inside, b: b.id };
      if (!readonly) sheds.set(r, rec);
    }
  }
  return rec && state.t - rec.t0 > -1e-6 ? rec : null;
}
// (While he is going by him: the step and a little after.)
const goingBy = (state, rec, lead = 0) => state.t + lead - rec.t0 < BY.lasts + BY.tail;
// How much of the step to one side there is: all of it once he has taken
// it (`into` seconds), until he is past the man he beat (`past` yards on
// toward the quarterback, gone over the next `over`), and none from
// `lasts` seconds after he won however that goes. (all: as if he had
// taken it, from the moment after he won; a tape stopped on that moment
// has him not yet started.)
function sideStep(state, r, rec, all = false, lead = 0) {
  const b = state.byId[rec.b];
  const q = state.qb;
  const rx = aheadX(r, lead);
  const ry = aheadY(r, lead);
  const bx = b ? aheadX(b, lead) : 0;
  const by = b ? aheadY(b, lead) : 0;
  const qx = aheadX(q, lead);
  const qy = aheadY(q, lead);
  const d = Math.hypot(qx - rx, qy - ry) || 1;
  const on = b ? ((rx - bx) * (qx - rx) + (ry - by) * (qy - ry)) / d : 9;
  const since = state.t + lead - rec.t0;
  return (all ? +(since > 0) : smooth(clamp(since / BY.into, 0, 1))) * (1 - smooth(clamp((on - BY.past) / BY.over, 0, 1))) * (1 - smooth(clamp((since - (BY.lasts - BY.out)) / BY.out, 0, 1)));
}
// A rusher who has beaten his man, for the rest of the play: { beat: that
// man's id, to: the way to the quarterback from him, by: while he is going
// by him, how far to one side of where the simulation has him he is drawn
// ([dx, dy]), yields: how much of the room between him and another man he
// gives (all of it `clear + fade` yards from the quarterback and beyond,
// none inside `clear`, eased between so that he comes onto his spot on a
// curve) }. Or nothing.
function freed(state, r, replay, readonly = false, lead = 0) {
  if (state.phase !== "live" && state.phase !== "air") return null;
  const rec = shedOf(state, r, replay, readonly);
  const q = state.qb;
  const rx = aheadX(r, lead);
  const ry = aheadY(r, lead);
  const qx = aheadX(q, lead);
  const qy = aheadY(q, lead);
  const d = rec ? Math.hypot(qx - rx, qy - ry) : 0;
  if (d < 1e-3) return null;
  const to = [(qx - rx) / d, (qy - ry) / d];
  const yields = smooth(clamp((d - BY.clear) / BY.fade, 0, 1));
  if (!goingBy(state, rec, lead)) return { beat: rec.b, to, by: null, yields };
  const far = BY.far * sideStep(state, r, rec, false, lead) * yields * rec.side;
  return { beat: rec.b, to, by: [-to[1] * far, to[0] * far], yields };
}
// The rusher who has just beaten this blocker and is going by him, or null.
function beatenBy(p, state, replay, readonly = false, lead = 0) {
  const r = (p.block && p.block.rusherId && state.byId[p.block.rusherId]) || null;
  const rec = r ? shedOf(state, r, replay, readonly) : null;
  return rec && rec.b === p.id && goingBy(state, rec, lead) ? r : null;
}
// And how far to the other side that blocker is drawn: [dx, dy]. (all: the
// whole of it, as it will be once his man has stepped.)
function givesWay(state, r, all = false, replay = false, readonly = false, lead = 0) {
  const rec = shedOf(state, r, replay, readonly);
  const q = state.qb;
  const rx = aheadX(r, lead);
  const ry = aheadY(r, lead);
  const qx = aheadX(q, lead);
  const qy = aheadY(q, lead);
  const d = rec ? Math.hypot(qx - rx, qy - ry) : 0;
  if (d < 1e-3) return null;
  // (Hard by the quarterback the rusher takes less of a step, or none: the
  // blocker gives what he doesn't.)
  const far = -(BY.gives + BY.far * (1 - smooth(clamp((d - BY.clear) / BY.fade, 0, 1)))) * rec.side * sideStep(state, r, rec, all, lead);
  return [(-(qy - ry) / d) * far, ((qx - rx) / d) * far];
}
// Read-only lookup of whether `p` is currently a freed rusher or the blocker
// he beat in the shared picture's own state: both live pass rush and the air
// phase while the picture still holds the pair's clearance, and null once the
// picture lets the pair go. Never mutates `sheds`. Only pairs where the rusher
// won his block (`shedOf()`) are owned.
export function freedState(state, p, replay = false) {
  if (!state || !p || (state.phase !== "live" && state.phase !== "air")) return null;
  if (state.phase === "air") {
    if (p.rush) {
      if (p.down > 0) return null;
      const rec = shedOf(state, p, replay, true);
      if (!rec || !(state.byId && state.byId[rec.b])) return null;
      return {
        role: "rusher",
        phase: "air",
        airFree: true,
        rusherId: p.id,
        blockerId: rec.b,
        beat: rec.b,
        goingBy: false,
        by: null,
        to: null,
        yields: 1,
      };
    }
    if (p.side === "O") {
      let r = (p.block && p.block.rusherId && state.byId && state.byId[p.block.rusherId]) || null;
      let rec = r && !(r.down > 0) ? shedOf(state, r, replay, true) : null;
      if (!rec || rec.b !== p.id) {
        r = (state.defense || []).find((d) => {
          if (!d.rush || d.down > 0) return false;
          const s = shedOf(state, d, replay, true);
          return !!(s && s.b === p.id);
        }) || null;
        rec = r ? shedOf(state, r, replay, true) : null;
      }
      if (!r || !rec) return null;
      return {
        role: "blocker",
        phase: "air",
        airFree: true,
        rusherId: r.id,
        blockerId: p.id,
        beatenBy: null,
        goingBy: false,
        gives: null,
        givesAll: null,
        yields: 1,
      };
    }
    return null;
  }
  if (p.rush) {
    if (p.down > 0) return null;
    const f = freed(state, p, replay, true);
    if (!f || !(state.byId && state.byId[f.beat])) return null;
    return {
      role: "rusher",
      phase: "live",
      airFree: false,
      rusherId: p.id,
      blockerId: f.beat,
      beat: f.beat,
      goingBy: !!f.by,
      by: f.by ? [f.by[0], f.by[1]] : null,
      to: [f.to[0], f.to[1]],
      yields: f.yields,
    };
  }
  if (p.side === "O") {
    let r = (p.block && p.block.rusherId && state.byId && state.byId[p.block.rusherId]) || null;
    let f = r && !(r.down > 0) ? freed(state, r, replay, true) : null;
    if (!f || f.beat !== p.id) {
      r = (state.defense || []).find((d) => d.rush && !(d.down > 0) && d.rush.phase === "free" && d.rush.blockerId === p.id) || null;
      f = r ? freed(state, r, replay, true) : null;
    }
    if (!f || f.beat !== p.id) return null;
    const beat = p.block && protecting(p, state) ? beatenBy(p, state, replay, true) : null;
    const gives = beat ? givesWay(state, beat, false, replay, true) : null;
    const givesAll = beat ? givesWay(state, beat, true, replay, true) : null;
    return {
      role: "blocker",
      phase: "live",
      airFree: false,
      rusherId: r.id,
      blockerId: p.id,
      beatenBy: beat ? beat.id : null,
      goingBy: !!beat,
      gives: gives ? [gives[0], gives[1]] : null,
      givesAll: givesAll ? [givesAll[0], givesAll[1]] : null,
      yields: f.yields,
    };
  }
  return null;
}
// The man a blocker in pass protection squares up to and reaches for: the
// man he has, as blockMan has him; or, with nobody locked on him, a rusher
// within `turns` yards (or `within`: where his head goes, BY.sees), where
// he is drawn ({ x, y, free }), who has beaten
// his man or, the play live, is free with nobody ever on him and is one
// the simulation has this lineman help on; or, with none that near, the
// man who beat him, however far past him he has gone.
function squaresTo(p, state, replay, within = BY.turns) {
  const own = blockMan(p, state);
  if ((replay && !state.tape) || runPlaying(state) || leading(p, state) || !p.block || (own && own.rush && own.rush.phase !== "free")) return own;
  let best = null;
  let near = within;
  for (const r of state.rushers || []) {
    // (One let go once the ball is thrown is as he was.)
    const won = r.down > 0 ? null : freed(state, r, replay);
    if (!won && !(!own && !(r.down > 0) && state.phase === "live" && helpsOn(p, r))) continue;
    const by = won && won.by;
    const [x, y] = [r.x + (by ? by[0] : 0), r.y + (by ? by[1] : 0)];
    const d = Math.hypot(x - p.x, y - p.y);
    if (d < near || (!best && won && won.beat === p.id)) [best, near] = [{ id: r.id, x, y, free: true }, Math.min(d, near)];
  }
  return best || own;
}
// A rusher nobody ever had (or a twist freed) that the simulation slides
// this lineman, with nobody on him, to help on: any, or with the
// quarterback's count, a man in it.
function helpsOn(p, r) {
  const rs = r.rush;
  return !!(rs && rs.phase === "free" && !rs.blockerId && p.block.help && (!p.block.only || p.block.only.has(r.id)));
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

// Where a dead play's fumble or takeaway happened: an explicit spot if the
// simulation named one, else the man who lost the ball, else where the ball
// lies (or the line of scrimmage).
function spotOf(state) {
  const r = state.result;
  if (r && r.spot) {
    const sx = Array.isArray(r.spot) ? r.spot[0] : r.spot.x;
    const sy = Array.isArray(r.spot) ? r.spot[1] : r.spot.y;
    if (Number.isFinite(sx) && Number.isFinite(sy)) return [sx, sy];
  }
  const c = downedWith(state);
  if (c && Number.isFinite(c.x) && Number.isFinite(c.y)) return [c.x, c.y];
  if (state.ball && Number.isFinite(state.ball.x) && Number.isFinite(state.ball.y)) return [state.ball.x, state.ball.y];
  if (Number.isFinite(state.ballX) && Number.isFinite(state.los)) return [state.ballX, state.los];
  return null;
}

// The defender who came away with the ball on a takeaway: the named
// recoverer or interceptor when on the defense, else the defender nearest
// the fumble spot.
export function takerOf(state) {
  const r = state.result;
  if (!r || wonBy(state) !== "D") return null;
  const byId = state.byId || {};
  const named = (r.recoveredBy && byId[r.recoveredBy]) || (r.recoverer && byId[r.recoverer]) || (r.by && byId[r.by]) || null;
  if (named && named.side === "D") return named;
  const spot = spotOf(state);
  if (!spot || !state.defense || !state.defense.length) return null;
  let best = null;
  let bd = Infinity;
  for (const d of state.defense) {
    const dd = Math.hypot(d.x - spot[0], d.y - spot[1]);
    if (dd < bd) [best, bd] = [d, dd];
  }
  return best;
}

// Who is drawn holding the ball when nobody is carrying it: the quarterback,
// or the back he has just handed it to; after a defensive takeaway, the
// defender who came away with it.
export function ballHolder(state) {
  if (state.phase === "dead" && wonBy(state) === "D") {
    const t = takerOf(state);
    if (t) return t;
  }
  if (state.carrier) return state.byId[state.carrier] || state.qb;
  return (gave(state) && meshBack(state)) || state.qb;
}

// The man with the ball when the whistle went. The simulation names a
// carrier once the ball has been caught or handed off: a quarterback
// sacked, or tackled running with it himself (a scramble, a keeper), is
// nobody's carrier and still the man who goes down.
export function downedWith(state) {
  const r = state.result;
  if (!r) return null;
  if (r.kind === "sack" || r.kind === "scramble") return state.qb;
  return state.carrier ? state.byId[state.carrier] || null : null;
}

// The side a play ends well for, with something to react to: the offense
// ("O") after a touchdown, the defense ("D") after taking the ball away.
// Nothing for any other play.
export function wonBy(state) {
  const r = state.result;
  if (!r) return null;
  const c = downedWith(state);
  if (r.td && c && c.side === "O") return "O";
  if (r.kind === "fumble") {
    const byId = state.byId || {};
    const rec = (r.recoveredBy && byId[r.recoveredBy]) || (r.recoverer && byId[r.recoverer]) || null;
    if (r.turnover === false || (rec && rec.side === "O")) return null;
    return "D";
  }
  return r.kind === "int" || r.turnover ? "D" : null;
}

// A quarterback who slides: he ends his own run, in bounds and short of
// the goal line, with nobody bringing him down.
export function slides(state) {
  const r = state.result;
  return !!r && r.kind === "scramble" && !r.by && !r.oob && !r.td;
}

// Who goes to the ground at the whistle: the man with the ball (not one
// run out of bounds, or over the goal line) and the man who brought him
// down, or the nearest man to him within a step and a half when nobody is
// named. A quarterback who slides goes down by himself.
export function whoFalls(state) {
  const r = state.result;
  const out = new Set();
  if (!r || r.oob || (r.kind !== "sack" && r.kind !== "complete" && r.kind !== "scramble" && r.kind !== "run")) return out;
  const c = downedWith(state);
  if (!c || c.y >= 100) return out;
  out.add(c.id);
  if (slides(state)) return out;
  if (r.by && state.byId[r.by]) {
    out.add(r.by);
    return out;
  }
  let best = null;
  let bd = 1.6;
  for (const d of c.side === "O" ? state.defense : state.offense) {
    const dd = Math.hypot(d.x - c.x, d.y - c.y);
    if (dd < bd) {
      bd = dd;
      best = d;
    }
  }
  if (best) out.add(best.id);
  return out;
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
  const c = downedWith(state);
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
// Returns null, or { carrier, tackler, from, way, back, side, carry }: their
// ids; the way the tackler comes and the way the man hit goes down (the sim's
// angles); whether he lands on his back; which side of the carrier's hips the
// tackler's head goes (1: the tackler's right); and how both men carry their
// momentum into the turf (see tackleCarry).
const plans = new WeakMap();
const CARRY_T = { back: 0.56, front: 0.45 };
export function tacklePlan(state, fallers) {
  const r = state.result;
  if (!fallers || fallers.size < 2 || state.phase !== "dead" || !r || r.oob) return null;
  if (plans.has(r)) return plans.get(r);
  let plan = null;
  const c = downedWith(state);
  let d = null;
  if (c && fallers.has(c.id)) for (const id of fallers) if (state.byId[id] && state.byId[id].side !== c.side) d = state.byId[id];
  if (d) {
    const gx = c.x - d.x;
    const gy = c.y - d.y;
    const dvx = d.vx || 0;
    const dvy = d.vy || 0;
    const cvx = c.vx || 0;
    const cvy = c.vy || 0;
    const sd = Math.hypot(dvx, dvy);
    const sc = Math.hypot(cvx, cvy);
    // He comes at the man; on top of him already, the way he was running.
    const from = Math.hypot(gx, gy) > 0.3 ? Math.atan2(gy, gx) : sd > 1 ? Math.atan2(dvy, dvx) : d.facing;
    // He goes the way he is hit, carried on by as much of his own way as
    // isn't straight back into the man who hit him: a runner caught from
    // behind goes down forward, one hit from the side goes forward and
    // across, and one met head on is stopped and put on his back. (Never
    // back through his tackler: they would pass through each other.)
    const fx = Math.cos(from);
    const fy = Math.sin(from);
    const hit = 0.6 * Math.max(3, sd);
    // An oblique hit on a stationary carrier bends the shared travel partway
    // toward the tackler's incoming momentum while keeping the carrier ahead.
    const dSide = -dvx * fy + dvy * fx;
    const stand = 1 - clamp(sc / 3, 0, 1);
    const bend = clamp(0.45 * dSide * stand, -0.75 * hit, 0.75 * hit);
    const into = Math.min(0, cvx * fx + cvy * fy);
    const way = Math.atan2(fy * (hit - into) + fx * bend + cvy, fx * (hit - into) - fy * bend + cvx);
    const back = Math.abs(angleDiff(way, c.facing)) > BEHIND;
    // He ends along the man's legs, on the side of them he came from, his
    // head beside the man's hip; from straight behind or straight on,
    // either side.
    const lean = Math.sin(angleDiff(way, from));
    const side = Math.abs(lean) > 0.1 ? (lean > 0 ? -1 : 1) : hashId(d.id) % 2 ? 1 : -1;
    // One-mass momentum carry after the whistle: tackler and carrier share
    // one direction (`way`) and one velocity curve from the first frame of
    // contact so the tackler never overtakes, separates from, or rebounds
    // off the man he hit. On a back fall (`fallBack`), the clip has no
    // horizontal travel so the shared carry provides the full inelastic
    // post-impact drive; on a front fall (`!back`), both `goDown` poses
    // already carry forward together so only a light shared impulse is added.
    const wx = Math.cos(way);
    const wy = Math.sin(way);
    const sdAlong = Math.max(0, dvx * wx + dvy * wy);
    const scAlong = Math.max(0, cvx * wx + cvy * wy);
    const v0 = back
      ? clamp(0.56 * Math.max(sdAlong, 0.55 * sd) + 0.44 * scAlong, 2.2, 4.0)
      : clamp(0.22 * Math.max(0, sdAlong - scAlong), 0, 1.2);
    const T = back ? CARRY_T.back : CARRY_T.front;
    const carry = { wx, wy, v0, T };
    plan = { carrier: c.id, tackler: d.id, from, way, back, side, carry };
  }
  plans.set(r, plan);
  return plan;
}

// Smooth shared one-mass displacement and velocity for tackler and carrier
// under `plan` at `deadFor` seconds after the whistle (C¹ smoothstep
// deceleration from shared post-impact speed `v0` to rest over `T`).
export function tackleCarry(plan, id, deadFor, scale = 1) {
  const zero = { dx: 0, dy: 0, vx: 0, vy: 0 };
  if (!plan || !plan.carry || deadFor <= 0) return zero;
  if (id !== plan.tackler && id !== plan.carrier) return zero;
  const { wx, wy, v0, T } = plan.carry;
  if (v0 <= 1e-6 || T <= 1e-6) return zero;
  const s = clamp(deadFor / T, 0, 1);
  const dist = v0 * T * s * (1 - s * s + 0.5 * s * s * s) * scale;
  const vel = v0 * (1 - 3 * s * s + 2 * s * s * s) * scale;
  return { dx: wx * dist, dy: wy * dist, vx: wx * vel, vy: wy * vel };
}
// A man hit goes onto his back when the way he goes down is more than this
// far round from the way he faces (radians).
const BEHIND = 1.75;

// Going down at the whistle, and getting up again. FALL: seconds from his
// feet to the turf, onto his front; FALL_BACK: for a tackler whose man goes
// onto his back, who takes longer. SETTLE: [onto his front, onto his back]
// seconds from the whistle until he lies still. LIES: how long he lies
// there, the tackler and the man he hit (the tackler is up first; a
// quarterback who slid, LIES_SLID). GET_UP:
// how long getting up takes on screen, from his front and from his back
// (the takes are of a man in no hurry: they are played faster).
export const FALL = 0.66;
export const FALL_BACK = 0.85;
const SETTLE = [0.96, 1.0];
const LIES = [0.5, 1.0];
// (A quarterback who slid is not hurt and has nobody on him: he lies there
// this long.)
const LIES_SLID = 0.3;
export const GET_UP = { front: 2.1, back: 2.7 };
// When a man who went down at the whistle starts to get up, and when he
// is on his feet, in seconds after it. `pose` is his pose going down (its
// role, back and wrap). stays: he doesn't get up by the clock (the player
// the camera sits in, who gets up when he is alone).
export function upTimes(pose, id, stays = false) {
  const tackler = pose.role === "tackler";
  const down = pose.back ? SETTLE[1] : SETTLE[0] + (tackler && pose.wrap && pose.wrap.back ? FALL_BACK - FALL : 0);
  const rise = stays ? Infinity : down + (pose.role === "slid" ? LIES_SLID : LIES[tackler ? 0 : 1]) + (hashId(id) % 5) * 0.07;
  return { rise, up: rise + (pose.back ? GET_UP.back : GET_UP.front) };
}

// The simulation leaves the back standing a step and a half from the
// quarterback through the mesh. Drawn, he steps in to the ball for the ride
// and back out after it. One of these for each picture; call update once a
// frame. Returns null, or whom to move and by how much: { id, dx, dy }.
export function createMeshEase() {
  let k = 0;
  let last = null;
  let skipped = null;
  const out = { id: "", dx: 0, dy: 0 };
  return {
    update(state, now = 0, cut = false, replay = false) {
      const dt = last === null ? 0 : clamp(now - last, 0, 0.1);
      last = now;
      const b = meshBack(state);
      const replaying = replay || !!state.tape;
      const r = state.phase === "dead" ? state.result || state : null;
      if (!replaying) {
        if (cut) skipped = r;
        else if (!r || r !== skipped) skipped = null;
      }
      if (!b || state.phase === "presnap" || cut || (!replaying && skipped)) {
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

// How near two players' middles can be (yards): half of each man's width,
// and linemen are wider.
const LINEMAN = { OL: 1, DL: 1, EDGE: 1 };
const girth = (p) => (LINEMAN[p.pos] ? 0.45 : 0.31);
const bodiesApart = (a, b) => girth(a) + girth(b);

// After the whistle. The simulation stops everyone dead where he is. Drawn,
// a man runs on a few steps as he slows, stands a moment, and heads back
// toward the next snap: the offense to where its huddle will be, behind
// where the ball is dead, the defense to the far side of it. The men who
// went down get up first (captured.js) and follow. When the next snap is
// set each man walks in from where he was, however far he had got, so
// nobody is somewhere one frame and in the huddle the next. All the way,
// a man goes round whoever is in front of him, on his feet or on the
// ground, and nobody is walked through.
//
// One of these for each picture. Each frame it gives, for every player,
// how far from where the simulation has him he is drawn and how fast he is
// going there: { dx, dy, vx, vy }, or nothing for a man it leaves alone.
// settles: after a score, coming to where he is going he slows in
// proportion to how far is left (`settles[1]` a second), but never below
// a walking step (`settles[0]` yards a second), and stops on the step
// that gets him there, within `gets` yards of it; among men he slows to
// no less than `settles[2]` of that step. (He used to slow all the way
// down to nothing, and below a yard and a half a second a man's legs are
// standing: the last yard was a slide, feet together.) ahead:
// his place is ahead of him when it is within the angle whose cosine is
// the first of these of the way he is going; under the second (yards a
// second) he turns the third times as fast as a man running. pulls: see
// the walk.
const EASE = { slows: 7, waits: [0.5, 1.3], walk: 1.9, jog: 3.6, far: 14, quickens: 3, comesIn: [1.7, 7.5], hurries: 6, late: [1, 10], turnsIn: 0.3, straight: [0.8, 2], patience: [4, 6], parts: 1.2, carries: 18, settles: [1.5, 3, 0.85], ahead: [0.5, 2.2, 4], pulls: 14, gets: 0.15 };
const HASH = 3.1;
// The offense's gathering: a ring this far behind the ball, this wide and
// this deep (yards, to its middle and from it).
const RING = { back: 9, wide: 2.8, deep: 2.0 };
// How long after the whistle a man goes on with what he was doing (seconds).
const LETS_GO = 0.35;
// A man walking off with his head down has it down at a walk and up at a
// jog: between these speeds (yards a second) it comes up.
const HANGS = [2.2, 3.2];
// After a touchdown or a takeaway nobody walks back to a huddle. The man
// who scored (or took the ball away) slows and reacts; his teammates
// within `joins` yards run to him at `jog` (getting up to it at `hurries`
// yards a second a second; a man already running his way keeps running)
// and stand round him, a yard and a half apart or more (`ring`: the
// least the ring's radius is, the room a man has on it, the most of the
// way round him they stand, in radians, and how far the arc they stand
// on is turned toward up or down the field, so that they are across it;
// how near him a man held up short of his place is too near; the most
// the ring's radius is; how far outside it a man goes round to a place
// that isn't in front of him; within how far of the ring he goes round
// the others on the side away from the scorer; and how far round from
// him his place may be and still be in front of him, roundHim:
// the side they don't come from is left open, and a man of the other
// side caught among them goes out by it; `flank`: nobody's place is
// within the first of these yards, across the field, of the cameras'
// line to him; after a touchdown the line to the quarterback is kept
// clear too, when he is more than the second from him; and a place
// counts as in the field more than the third inside its lines);
// the rest of his side
// turn to him and react where they are. The other side turns away: the
// man nearest him, when he has pulled up, stands a moment with a hand to
// his head, and so does the quarterback when the ball is taken away
// (`sulks`: for how long each, seconds), and all of them walk off toward
// their own sideline, heads down, starting between `leaves` seconds after
// they have pulled up (the men within `round` yards of him as soon as they
// have) and stopping `inside` yards short of it, between the `among` yard
// lines; round the men round the scorer, when they are in the way (past),
// and out from among them by the side they leave open (wayOut).
// The man beaten for it doesn't stand among the men come to the scorer
// with his hand to his head. He turns away at once and walks toward his
// own bench (at `away` yards a second), and stops with it there when he
// is clear of them: `clear[0]` yards further across the field from the
// scorer than they stand, or `clear[1]` further any way (clearOf), if he
// is by `clear[2]` seconds after the whistle, and not in the way of a
// man still coming to the scorer (inTheirWay, `clear[3]` yards), nor
// beside one of them who is standing (byOne, `clear[4]` and `clear[5]`).
// When the camera sits in the scorer's own helmet (a quarterback who ran
// it in), nobody of the other side comes by his face or stands in it:
// each keeps `berth[0]` yards from him over the ground (clearOfHim). A man
// inside that at the whistle, or pulled up inside it, doesn't stand there:
// he steps straight out, by the side he is already on, and walks off. A
// man whose way off would cross it goes round it by the side he is on
// (`berth[1]` yards wider, so that he doesn't graze it), and a man still
// running on at the whistle turns aside for it and pulls up as hard as
// for a man in front of him (looking as far ahead as he needs to stop,
// and `berth[3]` yards). `berth[2]`: how far outside the field's lines a
// man may step to be out of it. The man beaten for it, turned away from
// inside it, stops with his hand to his head clear of the men come to the
// scorer as he does; with none coming, `berth[4]` yards beyond it. (He scores a step over the goal line with
// the men who were closing on him in the end zone in front of him: on
// 636 of his touchdown runs from the 4, the 3 and the 2 one of them went
// by inside a yard of his eyes on 55%, 1.6 s after the whistle.)
// The cameras and the quarterback all look down the field, so across it
// is beside them in the picture; a yard behind their backs was in among
// them. back: a scorer carried out of the field by more than the first
// of these comes back in, to the second inside its line (yards:
// pulledUp). settles: how long a man who is reacting stands first. lasts: how
// long the arms-up take runs before he goes on to clapping, or stands.
// held: a man coming back in to his place who is stopped within the
// first of these yards of it, or a man coming to the scorer who is
// stopped behind the others within `beside` yards of the man himself,
// for the second of these seconds, reacts from where he is (with eight
// of them round a man by the sideline, two whose places were on the far
// side of him stood behind the rest for five seconds doing nothing);
// more than the third of these yards beyond the ring he takes longer
// to give his place up, at the fourth of the pace.
//
// A reaction is one thing after another: [[what, for how many seconds of
// it], ...], the last going on (clapping) or ending with him standing (the
// arms-up take). The men who react where they are take the REACTIONS in
// turn across the field, and the men who run to him the ARRIVES in turn
// round the ring, so that men side by side do different things: three
// linemen flinging their arms out together read as a pose, not as three
// men. wait: how long he stands first.
//
// Two of them are takes of a man seen from in front: his arms flung out
// wide, and clapping. He claps in front of his chest, and from behind him
// (the quarterback's helmet, after a touchdown thrown over the line) his
// own back hides it: a line of men standing with their elbows moving. So
// three more are made here (CHEERS) and worn on the recorded man
// clapping: both arms up and held, his hands clapped over his head, a
// fist pumped. Each is seen from behind as from the cameras, and every
// man who reacts where he stands begins with one of them or with his arms
// flung out. The whole arms-up take is the scorer's. In the middle of it
// the recorded man swings a hand across his chest and flings his arms out
// again in a fifth of a second: from behind the hand is hidden, and it is
// a man standing and then a snap. The men in front of the quarterback
// (his own side, after a touchdown) fling theirs once and go on to what
// is seen (`behind`).
//
// And whatever the timing comes to, no two men side by side show the
// same thing at once (LOOKS: arms out wide; both hands over his head,
// held or clapping; one fist). Side by side is as the picture has them.
// The cameras and the quarterback all look down the field from behind
// the offense, so two men one behind the other are one shape in all
// three: in line is within `line` yards of each other across the line of
// sight from where the quarterback is (and within `deep` yards of each
// other: further off than that the far man is a small figure over the
// near one's shoulder).
// No two within `beside` yards of each other, or in line, have their
// arms out wide, and no two within `near` throw them out inside `flings`
// seconds of each other. wide: the seconds of the arms-up take in which
// they are out (it flings them out twice); `apart`: and this long either
// side. No two within `next` yards (the man next to him: arms flung out
// take the room of two men, these don't), or in line, show the same of
// the other two. A man about to does another that the men by him aren't
// showing (`spare`, for so many seconds each, and no more than `spares`
// of them in all), or claps (for `meanwhile` seconds at least) until he
// can; so does a man beside the one who scored, until that man has
// begun. And no two of them next to each other (within `starts[1]`
// yards) or in line begin inside `starts[0]` seconds of each other: the
// second goes on with what he was doing that long. They take turns: a
// man who has shown something for `turn[0]` seconds gives way to a man
// by him who is clapping while he waits, and the men waiting (`turn[1]`
// seconds at least) go first, the longest waiting first, as soon as
// they can.
// Each man's arms-up take also runs a little faster or slower than the
// next man's (`paces`). The clapping is a loop `claps[0]` seconds long,
// in which each man has his own of `claps[1]` places, `claps[2]` of them
// on from the last man's: no two are ever at the same place in it.
const SCORE = { joins: 22, jog: 6.8, hurries: 7, ring: [1.8, 1.8, 5.2, 0.6, 1.1, 2.6, 0.9, 3, 0.4], flank: [1, 3, 0.3], settles: [0.1, 0.45], sulks: [1.7, 2.8], leaves: [0.8, 2.6], round: 8, inside: 2, among: [12, 88], lasts: 3.2, held: [2.2, 0.35, 0.8, 0.3], paces: [0.94, 1.06], claps: [2.05, 11, 4], beside: 4, near: 9, flings: 0.75, wide: [[0, 0.7], [2.1, 3.2]], apart: 0.12, meanwhile: 0.8, line: 1.2, deep: 12, starts: [0.4, 2.6], turn: [1.2, 0.3], back: [0.3, 0.75], clear: [2, 5, 3.5, 2, 1.4, 4.2, 1.5], berth: [1.5, 0.35, 1, 0.5, 2.5], away: 2.5, pumps: 1.9, next: 3, spare: [["pump", 1.25], ["over", 1.35], ["up", 1.2], ["celebrate", 1]], spares: 2 };
const ARMS_UP = ["celebrate", SCORE.lasts];
// (Thrown out once, and dropped.)
const ARMS_ONCE = ["celebrate", 1];
const LOOKS = { celebrate: "wide", up: "high", over: "high", pump: "fist" };
const REACTIONS = [
  { wait: 0.1, acts: [ARMS_UP, ["clap"]], behind: [ARMS_ONCE, ["over", 1.7], ["clap", 0.9], ["pump", 1.6], ["clap"]] },
  { wait: 0.3, acts: [["pump", 1.9], ["clap", 0.8], ARMS_ONCE, ["clap"]] },
  { wait: 0.9, acts: [["up", 2.1], ["clap", 0.9], ARMS_ONCE, ["clap"]] },
  { wait: 0.2, acts: [["over", 1.8], ["clap", 1.1], ARMS_UP], behind: [["over", 1.8], ["clap", 1.1], ARMS_ONCE, ["pump", 1.5], ["clap"]] },
  { wait: 0.6, acts: [["pump", 1.25], ["clap", 1.4], ["up", 1.7], ["clap"]] },
];
// (And of the men who come to him, as they get there.)
const ARRIVES = [{ acts: [ARMS_UP, ["clap"]], behind: [ARMS_ONCE, ["clap", 0.7], ["up", 1.8], ["clap"]] }, { acts: [["over", 1.8], ["clap"]] }, { acts: [["pump", 1.9], ["clap"]] }];
// The reactions made here. Heights and reaches are of his size, as a
// pose's are; [forward, out to his side, up].
//   up: both arms up, his hands between `out` to each side and `high`
//     up (lower by `bends` with his elbows bent), the second as much as
//     `tilts` lower than the first (his arms are straight at `high`:
//     the first has no further up to go); each pushed up from `dips`
//     lower `pulses` times a second, the second `off` radians behind
//     the first; both swaying `sways` to one side and the other
//     `swings` times a second. His second arm comes up from `low` after
//     the first.
//   over: his hands meet `high` over his head (`touch` apart, `offs` to
//     one side) `claps` times a second and come apart to `wide` each
//     side, `drops` lower; one hand `more` of the way than the other,
//     and his shoulders `turns` radians with it.
//   pump: one fist (which, by the man) from out beside his helmet, his
//     elbow out (`cocked`: by his ear it was behind his own shoulder
//     from behind him for half of each pump), to the top of his reach
//     (`high`, `punch` further forward with his elbow bent) `pumps`
//     times a second, his shoulders winding from the first of `winds`
//     to the second (radians) and leaning `leans` away from it; the
//     other hand is at one of `rests` (by his belt, a fist at his
//     chest, on his hip) and comes up `lifts` with each.
// eases: how long a hand takes to its place when one begins (after that
// it keeps up with the clapping).
const CHEERS = {
  up: { out: [0.16, 0.44], high: 2.17, bends: 0.26, fwd: 0.03, tilts: 0.16, dips: 0.16, pulses: 1.7, off: 0.9, sways: 0.06, swings: 0.5, low: [0.2, 0.22, 1.2] },
  over: { high: 2.13, bends: 0.2, fwd: 0.06, touch: 0.03, offs: 0.1, wide: [0.22, 0.42], drops: 0.1, claps: 2.3, more: 0.3, turns: 0.05 },
  pump: { high: [0.06, 0.26, 2.15], bends: 0.12, punch: 0.22, cocked: [0.1, 0.5, 1.7], pumps: 1.7, winds: [-0.12, 0.1], leans: 0.06, rests: [[0.16, 0.3, 1.12], [0.24, 0.2, 1.38], [0.02, 0.3, 1.14]], lifts: 0.08 },
  eases: 0.5,
};
// Each man does them his own way. (No. 64 at 1.8 s and No. 66 at 2.6 s
// were in one position: both arms perfectly straight, parallel and
// upright, still for most of a second, on a trunk that did not move.
// Seen in turn on men standing side by side it was one move dealt three
// times.) There are eleven of them, OWN, one for each man of a side in
// the order they stand across the field, so no two men have the same.
// Drawn, any two differ by 0.09 of a man's size in how far apart his
// hands are, or by 0.06 in how high they get, or in how much higher one
// gets than the other (the players test holds them to it). A man whose
// hands are close keeps them high: lower, they are behind his own helmet
// from behind him.
//   apart: how far apart his hands are, 0 (close) to 1 (wide);
//   bent: how bent his elbows, 0 (arms straight) to 1;
//   leads: which arm leads, and by how much: 1, his right hand goes up
//     first and his left stays `tilts` lower; -1, his left;
//   lags: how long his second arm follows the first (seconds);
//   back, side: how far he leans back, and to his right, with his arms
//     up (radians: his trunk goes with them);
//   pace: how fast he pulses, claps and pumps, of the usual;
//   deep: how far he pulses, of the usual;
//   rest: where the hand that isn't pumping is (CHEERS.pump.rests).
const UPRIGHT = basePose().pitch;
const OWN = [
  { apart: 0.5, bent: 0, leads: -0.2, lags: 0.05, back: 0.18, side: 0, pace: 1, deep: 1, rest: 0 },
  { apart: 0.75, bent: 0.85, leads: 0.3, lags: 0.16, back: 0.13, side: 0.05, pace: 1.16, deep: 0.7, rest: 1 },
  { apart: 0, bent: 0, leads: -1, lags: 0.1, back: 0.22, side: -0.04, pace: 0.87, deep: 0.8, rest: 2 },
  { apart: 0.75, bent: 0.45, leads: -1, lags: 0.22, back: 0.15, side: -0.06, pace: 1.08, deep: 0.9, rest: 0 },
  { apart: 0, bent: 0.1, leads: 1, lags: 0.02, back: 0.2, side: 0.04, pace: 0.94, deep: 0.7, rest: 1 },
  { apart: 1, bent: 0, leads: -0.5, lags: 0.19, back: 0.16, side: 0.02, pace: 1.24, deep: 0.8, rest: 2 },
  { apart: 0.5, bent: 0.8, leads: -0.8, lags: 0.12, back: 0.14, side: -0.03, pace: 0.9, deep: 0.8, rest: 0 },
  { apart: 0.25, bent: 0, leads: 0.6, lags: 0.08, back: 0.19, side: 0.06, pace: 1.12, deep: 0.85, rest: 1 },
  { apart: 0.75, bent: 0, leads: 1, lags: 0.2, back: 0.21, side: 0, pace: 1.02, deep: 0.85, rest: 2 },
  { apart: 0.25, bent: 0.4, leads: -0.6, lags: 0.04, back: 0.12, side: -0.05, pace: 0.82, deep: 0.95, rest: 0 },
  { apart: 0.5, bent: 0.4, leads: 0.8, lags: 0.14, back: 0.17, side: 0.03, pace: 1.2, deep: 0.75, rest: 1 },
];
// His hands and his trunk `t` seconds into one of them, into pose `o`.
// hand: which fist he pumps, and which hand goes further when he claps
// over his head (0 his left, 1 his right). w: his way with it (OWN).
// ball: he has the ball in his other hand, which stays by his belt.
function cheer(o, act, t, hand, w, ball = false) {
  const c = CHEERS[act];
  const side = hand ? 1 : -1;
  const turn = Math.PI * 2 * w.pace;
  // (Standing straight: a man standing after the whistle is drawn a
  // little forward of it, and his trunk leans back from here.)
  const upright = UPRIGHT;
  if (act === "up") {
    const out = c.out[0] + (c.out[1] - c.out[0]) * w.apart;
    const top = c.high - c.bends * w.bent;
    const sway = c.sways * Math.sin(t * turn * c.swings + w.apart * 5);
    const first = w.leads >= 0 ? 1 : 0;
    o.hands = [0, 1].map((i) => {
      const lead = i === first;
      const ti = t - (lead ? 0 : w.lags);
      if (ti < 0) return [c.low[0], (i ? 1 : -1) * c.low[1], c.low[2]];
      const push = 0.5 + 0.5 * Math.cos(ti * turn * c.pulses + (lead ? 0 : c.off));
      return [c.fwd + 0.1 * w.bent, (i ? 1 : -1) * out + sway, top - (lead ? 0 : c.tilts * Math.abs(w.leads)) - c.dips * w.deep * push];
    });
    const push = 0.5 + 0.5 * Math.cos(t * turn * c.pulses);
    o.pitch = upright - w.back - 0.03 * (1 - push);
    o.roll = w.side + sway * 0.6;
  } else if (act === "over") {
    // (Together at each whole clap, quickly, and apart between.)
    const beat = t * Math.PI * c.claps * w.pace;
    const open = Math.abs(Math.sin(beat)) ** 0.8;
    const wide = c.wide[0] + (c.wide[1] - c.wide[0]) * w.apart;
    const mid = c.offs * (w.apart - 0.5) * side;
    const top = c.high - c.bends * w.bent;
    o.hands = [0, 1].map((i) => {
      const share = i === hand ? 1 + c.more : 1 - c.more;
      return [c.fwd + 0.08 * w.bent, mid + (i ? 1 : -1) * (c.touch + wide * open * share), top - c.drops * open * share];
    });
    o.pitch = upright - w.back * 0.8;
    o.roll = w.side;
    o.twist = side * c.turns * Math.sin(beat);
  } else {
    const up = smooth(0.5 - 0.5 * Math.cos(t * turn * c.pumps));
    const top = [c.high[0] + c.punch * w.bent, c.high[1] + 0.05 * w.apart, c.high[2] - c.bends * w.bent];
    const fist = c.cocked.map((v, i) => v + (top[i] - v) * up);
    const rest = c.rests[ball ? 0 : w.rest];
    o.hands[hand] = [fist[0], fist[1] * side, fist[2]];
    o.hands[1 - hand] = [rest[0], -rest[1] * side, rest[2] + (ball ? 0 : c.lifts * up)];
    o.pitch = upright - w.back * 0.5 - 0.03 * up;
    o.roll = w.side * 0.5 - side * c.leans * up;
    o.twist = side * (c.winds[0] + (c.winds[1] - c.winds[0]) * up);
  }
  o.headPitch = -0.1;
  o.limbRate = 7 + 27 * smooth(clamp(t / CHEERS.eases, 0, 1));
}
// With nobody to say when a man who went down is up (the drawn players):
// this long after the whistle.
const DOWN_FOR = 5;
// Walking back, he goes round whoever is in his way: a man on his feet from
// `man` yards further off than two bodies can be, a man on the ground from
// `body` yards further off than he can stand by his head, his hips or his
// feet (`over`). He veers across his path (`veers`) more than he backs off
// (`backs`), to the side the other man is not on (a man within `ahead` of
// dead ahead, as the sine of the angle, he passes on the one hand; and
// always on one hand or the other: the veer used to ease from one to the
// other through none at all, and a man who came up to another a hand's
// breadth off dead ahead turned into him and stood there), slows
// by as much as `slows` in a crowd, and turns toward where he is going at
// `turns[0]` a second of what is left, no faster than `turns[1]` (radians
// a second). Still running on, he looks `sees` seconds ahead and pulls up
// `brakes` times as hard for what is there. Within `near` yards of where
// he is going he stops minding who is next to it. And he doesn't walk into
// a man he is up against (within `touch` yards of as near as they can be):
// as much of his way as is into him, that much of his speed he loses. A man
// on his feet nearer than `off` yards to the line of a man on the ground
// steps off him. stands: a man walking who has lost that much of his speed
// to a man in his way (`stands[0]`) for between `stands[1]` and `stands[2]`
// seconds goes round by the other hand.
const ROUND_HIM = { man: 0.5, body: 0.55, over: 0.6, off: 0.35, veers: 1.5, backs: 0.6, ahead: 0.15, slows: 0.5, turns: [5, 3.2], sees: 0.3, brakes: 2, near: 1.2, touch: 0.04, stands: [0.7, 0.4, 0.9] };
// How far a man on his feet is stepped off the head, the hips and the feet
// of a man on the ground.
const OFF_HIM = ROUND_HIM.over + 2 * ROUND_HIM.touch;
export function createAfter() {
  const recs = new Map();
  let play = null;
  // The player the camera sits in, if there is one: he is not walked
  // anywhere (the picture never moves him), and everyone goes round him.
  let still = null;
  // (After a score or a takeaway: the play has men reacting.)
  let cheers = false;
  const out = { dx: 0, dy: 0, vx: 0, vy: 0, keeps: false, easy: false, act: null, since: 0, low: false, toward: null };
  // Everyone on his feet this frame, and the men on the ground: x, y, how
  // far off he is gone round, who he is ("" for a man on the ground), and
  // half his width.
  const inWay = [];
  const EACH = 7;
  // The men on the ground, each as three places in the way (his head, his
  // hips, his feet) that share his middle: a man walking at him goes round
  // one end of him, not left of his head and right of his hips at once.
  function bodiesInWay(bodies) {
    if (!bodies) return;
    for (let i = 0; i + 5 < bodies.length; i += 6) {
      const cx = (bodies[i] + bodies[i + 2] + bodies[i + 4]) / 3;
      const cy = (bodies[i + 1] + bodies[i + 3] + bodies[i + 5]) / 3;
      for (let j = i; j < i + 6; j += 2) inWay.push(bodies[j], bodies[j + 1], ROUND_HIM.body, "", 0, cx, cy);
    }
  }
  // How near `p` and the man at `i` there can be.
  const touchOf = (p, i, scale) => (inWay[i + 3] === "" ? ROUND_HIM.over : (girth(p) + inWay[i + 4]) * scale);
  // The way he heads for (ux, uy), bent round whoever is in front of him:
  // [x, y, how crowded he is (0 to 1)]. lead: how much further off than a
  // man walking he begins to go round (yards). hand: -1 for a man who is
  // going round the men on their feet by the other hand (one kept
  // standing: see where he walks back). shy: a place he goes round them
  // on the far side from, [x, y] (a man coming to the scorer passes the
  // men standing round him by the outside: by the inside he went
  // between them and the scorer, a yard from his face).
  const bent = [0, 0, 0];
  function round(p, x, y, ux, uy, scale, k = 1, lead = 0, hand = 1, shy = null) {
    let ax = ux;
    let ay = uy;
    let most = 0;
    for (let i = 0; i < inWay.length; i += EACH) {
      if (inWay[i + 3] === p.id) continue;
      const dx = inWay[i] - x;
      const dy = inWay[i + 1] - y;
      const d = Math.hypot(dx, dy);
      const touch = touchOf(p, i, scale);
      const reach = touch + inWay[i + 2] + lead;
      // (A man behind him is not in his way.)
      if (d >= reach || d < 1e-3 || dx * ux + dy * uy < -0.25 * d) continue;
      const w = Math.min(1, (reach - d) / (reach - 0.5 * touch)) * k;
      // To the side the other man is not on; of a man dead ahead, the same
      // hand for everyone, so two men walking at each other part. (Of a
      // man on the ground, the side his middle is not on.)
      const [sx, sy] = inWay[i + 3] === "" ? [inWay[i + 5] - x, inWay[i + 6] - y] : [dx, dy];
      const other = shy && inWay[i + 3] !== "" ? (ux * (shy[1] - y) - uy * (shy[0] - x) > 0 ? 1 : -1) : (ux * sy - uy * sx) / (Math.hypot(sx, sy) || 1) < ROUND_HIM.ahead ? -1 : 1;
      const side = other * (inWay[i + 3] === "" ? 1 : hand);
      ax += (uy * side * ROUND_HIM.veers - (dx / d) * ROUND_HIM.backs) * w;
      ay += (-ux * side * ROUND_HIM.veers - (dy / d) * ROUND_HIM.backs) * w;
      most = Math.max(most, w);
    }
    const n = Math.hypot(ax, ay);
    [bent[0], bent[1], bent[2]] = n > 1e-3 ? [ax / n, ay / n, most] : [ux, uy, most];
    return bent;
  }
  // How much of the way he is going (hx, hy) is into a man he is up
  // against (0 to 1). ground: into a man on the ground only, from as far
  // off as he is stepped off one (stepOff) and a touch more.
  function into(p, r, hx, hy, scale, ground = false) {
    const x = p.x + r.x;
    const y = p.y + r.y;
    let most = 0;
    for (let i = 0; i < inWay.length; i += EACH) {
      if (inWay[i + 3] === p.id || (ground && inWay[i + 3] !== "")) continue;
      const dx = inWay[i] - x;
      const dy = inWay[i + 1] - y;
      const d = Math.hypot(dx, dy);
      if (d >= (ground ? OFF_HIM : touchOf(p, i, scale)) + ROUND_HIM.touch || d < 1e-3) continue;
      most = Math.max(most, (hx * dx + hy * dy) / d);
    }
    return most;
  }
  // He turns toward `way` from the way he is going, as fast as a man does
  // (`quick` times as fast).
  function turned(r, sp, way, dt, quick = 1) {
    const to = Math.atan2(way[1], way[0]);
    if (sp <= 0.3) return to;
    const was = Math.atan2(r.vy, r.vx);
    const left = angleDiff(to, was);
    return was + clamp(left * Math.min(1, ROUND_HIM.turns[0] * quick * dt), -ROUND_HIM.turns[1] * quick * dt, ROUND_HIM.turns[1] * quick * dt);
  }
  // And nobody is walked through, or stood up into: two men on their feet
  // closer than two bodies can be part (as separate parts them in play),
  // each no more than `most` yards this frame.
  // (Not a man on the ground. And a man knocked down in the play, on his
  // knees until he is up and walking, is not moved: the man on his feet
  // gives all the room. He was left out altogether, so a man running on
  // after the whistle ran through him.)
  const felled = (p, r) => p.down > 0 && r.mode !== "down" && r.mode !== "walk" && r.mode !== "there";
  const lies = (p, r) => r.mode === "down" || felled(p, r);
  function part(state, scale, most, bodies) {
    const all = [...state.offense, ...state.defense];
    // (The player the camera sits in stands where he is, and the other
    // man gives all the room.)
    const of = (p) => recs.get(p.id) || (still && p.id === still.id ? still : null);
    for (const p of all) {
      const r = of(p);
      if (r) r.px = r.py = 0;
    }
    for (let i = 0; i < all.length; i++) {
      const a = of(all[i]);
      if (!a || a.mode === "down") continue;
      const aStays = a.fixed || felled(all[i], a);
      for (let j = i + 1; j < all.length; j++) {
        const b = of(all[j]);
        if (!b || b.mode === "down") continue;
        const bStays = b.fixed || felled(all[j], b);
        if (aStays && bStays) continue;
        const min = bodiesApart(all[i], all[j]) * scale;
        const dx = all[j].x + b.x - all[i].x - a.x;
        const dy = all[j].y + b.y - all[i].y - a.y;
        const d = Math.hypot(dx, dy);
        if (d >= min) continue;
        const ux = d > 1e-3 ? dx / d : 1;
        const uy = d > 1e-3 ? dy / d : 0;
        const back = aStays ? 0 : (min - d) * (bStays ? 1 : 0.5);
        const on = bStays ? 0 : (min - d) * (aStays ? 1 : 0.5);
        a.px -= ux * back;
        a.py -= uy * back;
        b.px += ux * on;
        b.py += uy * on;
      }
    }
    if (bodies)
      for (const p of all) {
        const r = of(p);
        if (r && !r.fixed && !lies(p, r)) stepOff(p, r, bodies, scale);
      }
    for (const p of all) {
      const r = of(p);
      if (!r || r.fixed || !(r.px || r.py)) continue;
      const far = Math.hypot(r.px, r.py);
      const k = far > most ? most / far : 1;
      r.x += r.px * k;
      r.y += r.py * k;
    }
  }
  // Nor does anyone stand on a man on the ground: a man on his feet
  // nearer than `off` to the line of him (head to hips to feet) steps off
  // it. (A quarterback who slides comes to rest among the men who were
  // running at him.) Added to how far `r` is to be parted this frame.
  function stepOff(p, r, bodies, scale) {
    const x = p.x + r.x;
    const y = p.y + r.y;
    for (let i = 0; i + 5 < bodies.length; i += 6)
      for (let j = i; j < i + 4; j += 2) {
        const sx = bodies[j + 2] - bodies[j];
        const sy = bodies[j + 3] - bodies[j + 1];
        const len = sx * sx + sy * sy;
        const t = len > 1e-6 ? clamp(((x - bodies[j]) * sx + (y - bodies[j + 1]) * sy) / len, 0, 1) : 0;
        const dx = x - bodies[j] - sx * t;
        const dy = y - bodies[j + 1] - sy * t;
        const d = Math.hypot(dx, dy);
        const min = ROUND_HIM.off * scale;
        if (d >= min) continue;
        // (Standing on the very line of him: off it to one side.)
        const l = Math.sqrt(len) || 1;
        const [ux, uy] = d > 1e-3 ? [dx / d, dy / d] : [-sy / l, sx / l];
        r.px += ux * (min - d);
        r.py += uy * (min - d);
      }
    // (And out of reach of his head, his hips and his feet: a man left
    // nearer one of them than he may walk can't go round it, since
    // every way round is into it. A quarterback who slides ends up
    // under the men who were chasing him.)
    for (let j = 0; j + 1 < bodies.length; j += 2) {
      const dx = x - bodies[j];
      const dy = y - bodies[j + 1];
      const d = Math.hypot(dx, dy);
      if (d >= OFF_HIM || d < 1e-3) continue;
      r.px += (dx / d) * (OFF_HIM - d);
      r.py += (dy / d) * (OFF_HIM - d);
    }
  }
  // Nor is anybody walked through coming in to the next snap. A man still
  // on his way and a man on his feet, closer than two bodies can be (or
  // than their places are, when those are closer), part: a man in his
  // place stays in it, and the man on his way gives all the room. No more
  // than `most` yards this frame, and less for a man who has been kept
  // waiting (EASE.patience), so that everyone still gets there. (He walks
  // his last steps straight in, and his place is a yard and a third from
  // the next man's: bound for a place just past another man's, he went
  // through his shoulder.) Nor does he stand on a man on the ground.
  function partIn(all, scale, most, down, bodies) {
    for (const p of all) {
      const r = recs.get(p.id);
      if (r) r.px = r.py = 0;
    }
    for (let i = 0; i < all.length; i++) {
      if (down && down(all[i].id)) continue;
      const a = recs.get(all[i].id);
      for (let j = i + 1; j < all.length; j++) {
        const b = recs.get(all[j].id);
        if ((!a && !b) || (down && down(all[j].id))) continue;
        const min = Math.min(bodiesApart(all[i], all[j]) * scale, Math.hypot(all[j].x - all[i].x, all[j].y - all[i].y));
        const dx = all[j].x + (b ? b.x : 0) - all[i].x - (a ? a.x : 0);
        const dy = all[j].y + (b ? b.y : 0) - all[i].y - (a ? a.y : 0);
        const d = Math.hypot(dx, dy);
        if (d >= min) continue;
        const ux = d > 1e-3 ? dx / d : 1;
        const uy = d > 1e-3 ? dy / d : 0;
        if (a) {
          a.px -= ux * (min - d) * (b ? 0.5 : 1);
          a.py -= uy * (min - d) * (b ? 0.5 : 1);
        }
        if (b) {
          b.px += ux * (min - d) * (a ? 0.5 : 1);
          b.py += uy * (min - d) * (a ? 0.5 : 1);
        }
      }
    }
    if (bodies)
      for (const p of all) {
        const r = recs.get(p.id);
        if (r && !(down && down(p.id))) stepOff(p, r, bodies, scale);
      }
    for (const p of all) {
      const r = recs.get(p.id);
      if (!r || !(r.px || r.py)) continue;
      const far = Math.hypot(r.px, r.py);
      const room = most * clamp((EASE.patience[1] - (r.t || 0)) / (EASE.patience[1] - EASE.patience[0]), 0, 1);
      const k = far > room ? room / far : 1;
      r.x += r.px * k;
      r.y += r.py * k;
    }
  }
  // Where each man heads for after this play: a place in his side's
  // gathering (id to [x, y]). The offense's is a ring behind where the ball
  // is dead, the defense's a loose line beyond it. Each side's men take
  // their places in the order they stand in, the offense's round the ring
  // and the defense's across the field, so no two have to cross.
  function gather(state) {
    const r = state.result;
    const c = downedWith(state);
    const spot = c && ["complete", "run", "scramble", "sack"].includes(r.kind);
    const ny = clamp(spot ? c.y : state.los, 2, 98);
    const bx = clamp(spot ? c.x : state.ballX, FIELD_WIDTH / 2 - HASH, FIELD_WIDTH / 2 + HASH);
    const to = new Map();
    // (Round from straight behind the ring: the man furthest to one side
    // goes to the back of it on that side, the man in the middle to the
    // front.)
    const cy = ny - RING.back;
    const round = (p) => {
      const a = Math.atan2(p.y - cy, p.x - bx) + Math.PI / 2;
      return a < 0 ? a + Math.PI * 2 : a;
    };
    const o = [...state.offense].sort((a, b) => round(a) - round(b) || (a.id < b.id ? -1 : 1));
    o.forEach((p, i) => {
      const a = ((i + 0.5) / o.length) * Math.PI * 2 - Math.PI / 2;
      to.set(p.id, [bx + Math.cos(a) * RING.wide, cy + Math.sin(a) * RING.deep]);
    });
    const d = [...state.defense].sort((a, b) => a.x - b.x || (a.id < b.id ? -1 : 1));
    d.forEach((p, i) => {
      const h = hashId(p.id);
      to.set(p.id, [bx + (i - (d.length - 1) / 2) * 2.4 + ((h % 3) - 1) * 0.5, ny + 5 + (h % 4) * 0.9]);
    });
    return to;
  }
  // He begins a reaction (its takes in turn), and takes up the next of
  // them. (His place in the clapping is kept from the whistle, so that it
  // is his own whenever he comes to clap.)
  const beat = (r, deadFor) => deadFor + (r.phase || 0);
  function begin(r, acts, deadFor) {
    [r.mode, r.acts, r.step] = ["react", acts, 0];
    take(r, deadFor);
  }
  function take(r, deadFor) {
    r.act = r.acts[r.step][0];
    (r.did = r.did || []).push(r.act);
    r.beat = beat(r, deadFor);
    r.from = r.act === "clap" ? r.beat : 0;
    [r.since, r.acted, r.began] = [r.from, 0, deadFor];
    if (LOOKS[r.act]) [r.waiting, r.kept] = [false, false];
  }
  // When a man `since` seconds into the arms-up take, of which he does
  // `lasts` seconds at `tempo`, has his arms out wide: seconds from now.
  const wide = (since, lasts, tempo) => SCORE.wide.filter((w) => w[0] < lasts).map((w) => [(w[0] - since) / tempo, (Math.min(w[1], lasts) - since) / tempo]);
  // Whether two places are in line as the picture has them: within
  // `line` yards of each other across the line of sight from where the
  // quarterback is, both in front of him.
  function inLine(state, ax, ay, bx, by) {
    const v = state.qb;
    if (!v || Math.hypot(ax - bx, ay - by) > SCORE.deep) return false;
    const [ux, uy, wx, wy] = [ax - v.x, ay - v.y, bx - v.x, by - v.y];
    const [da, db] = [Math.hypot(ux, uy), Math.hypot(wx, wy)];
    if (da < 1 || db < 1 || ux * wx + uy * wy <= 0) return false;
    return (Math.abs(ux * wy - uy * wx) / (da * db)) * Math.min(da, db) < SCORE.line;
  }
  // Whether, taking up `act` now, he would be showing what a man by him
  // is (LOOKS): his arms out while that man's are, or thrown out with a
  // man's near him; or both hands over his head, or a fist, while the man
  // next to him or in line with him has. (Or the man who scored, beside
  // him, has yet to do anything.)
  function together(state, p, r, act) {
    const look = LOOKS[act[0]];
    if (!look) return false;
    const mine = look === "wide" ? wide(0, act[1], r.tempo || 1) : null;
    const [x, y] = [p.x + r.x, p.y + r.y];
    for (const q of p.side === "O" ? state.offense : state.defense) {
      const o = q === p ? null : recs.get(q.id);
      if (!o) continue;
      const [qx, qy] = [q.x + o.x, q.y + o.y];
      const far = Math.hypot(qx - x, qy - y);
      // (The man who scored has yet to begin: beside him, or by where he
      // is coming back in to.)
      if (q.id === r.hero && o.mode !== "react" && (o.mode === "walk" ? Math.hypot(o.to[0] - x, o.to[1] - y) : far) < SCORE.beside) return true;
      if (o.mode !== "react" || LOOKS[o.act] !== look) continue;
      const lined = inLine(state, x, y, qx, qy);
      if (!mine) {
        if (far < SCORE.next || lined) return true;
        continue;
      }
      if (far > SCORE.near && !lined) continue;
      const beside = far < SCORE.beside || lined;
      for (const his of wide(o.since, o.acts[o.step][1], o.tempo || 1)) for (const w of mine) if (beside ? w[0] < his[1] + SCORE.apart && his[0] < w[1] + SCORE.apart : Math.abs(w[0] - his[0]) < SCORE.flings) return true;
    }
    return false;
  }
  // Whether he is showing what the man with the ball, by him, has begun
  // to show since: he gives way to him, and goes on to his next thing.
  function gives(state, p, r) {
    if (!LOOKS[r.act] || !r.hero || r.ball) return false;
    const o = recs.get(r.hero);
    if (!o || !o.ball || o.mode !== "react" || LOOKS[o.act] !== LOOKS[r.act] || o.began <= r.began) return false;
    const [x, y, hx, hy] = [p.x + r.x, p.y + r.y, state.byId[r.hero].x + o.x, state.byId[r.hero].y + o.y];
    return Math.hypot(hx - x, hy - y) < (LOOKS[r.act] === "wide" ? SCORE.beside : SCORE.next) || inLine(state, x, y, hx, hy);
  }
  // Whether he has had his turn: he has been showing something for
  // `turn[0]` seconds, and a man by him is clapping while he waits to
  // show the same (with four men in line and three things to show, one
  // of them clapped for three seconds).
  function turnUp(state, p, r) {
    if (!LOOKS[r.act] || r.acted < SCORE.turn[0]) return false;
    // (Not with his arms out, or about to go out again: they were
    // dropped a tenth of a second after he had flung them.)
    if (r.act === "celebrate" && !(r.since > SCORE.wide[0][1] + 0.1 && r.since < SCORE.wide[1][0] - 0.4)) return false;
    const [x, y] = [p.x + r.x, p.y + r.y];
    for (const q of p.side === "O" ? state.offense : state.defense) {
      const o = q === p ? null : recs.get(q.id);
      if (!o || o.mode !== "react" || !o.waiting || o.act !== "clap") continue;
      // (It is what he is showing that the man is waiting for.)
      const wants = o.acts[o.step + 1];
      if (!wants || LOOKS[wants[0]] !== LOOKS[r.act]) continue;
      const [qx, qy] = [q.x + o.x, q.y + o.y];
      if (Math.hypot(qx - x, qy - y) < SCORE.next || inLine(state, x, y, qx, qy)) return true;
    }
    return false;
  }
  // Whether a man by him (within `starts[1]` yards of him, or in line
  // with him) began something that shows less than `starts[0]` seconds
  // ago: two men who get to the scorer together used to put their hands
  // over their heads a tenth of a second apart.
  function justBegun(state, p, r, deadFor) {
    const [x, y] = [p.x + r.x, p.y + r.y];
    for (const q of p.side === "O" ? state.offense : state.defense) {
      const o = q === p ? null : recs.get(q.id);
      if (!o || o.mode !== "react") continue;
      // (The man with the ball doesn't wait for anyone: a man by him
      // doesn't begin just before he goes on to his next thing.)
      const soon = o.ball && o.acts[o.step + 1] && o.acts[o.step][1] - (o.since - o.from) < SCORE.starts[0];
      if (!soon && (!LOOKS[o.act] || deadFor - o.began >= SCORE.starts[0])) continue;
      const [qx, qy] = [q.x + o.x, q.y + o.y];
      if (Math.hypot(qx - x, qy - y) < SCORE.starts[1] || inLine(state, x, y, qx, qy)) return true;
    }
    return false;
  }
  // What he does where he would have shown, with `act`, what a man by him
  // is showing: another of the reactions made here, the first in his own
  // order of them that the men by him aren't showing (one he hasn't done
  // yet, if there is one, and not the one he is at now), or he claps.
  // (Not the man with the ball, who has no hands to clap with: he does
  // what he does, and the men by him give way to him. See gives.)
  function spare(state, p, r, act) {
    const n = SCORE.spare.length;
    for (const again of [false, true])
      for (let i = 0; i < n && (r.spared || 0) < SCORE.spares; i++) {
        const alt = SCORE.spare[(i + hashId(p.id)) % n];
        if (LOOKS[alt[0]] === LOOKS[act[0]] || alt[0] === r.act || (!again && (r.did || []).includes(alt[0])) || together(state, p, r, alt)) continue;
        return alt;
      }
    return null;
  }
  function instead(state, p, r, act) {
    const alt = spare(state, p, r, act);
    if (alt) {
      r.spared = (r.spared || 0) + 1;
      return alt;
    }
    // (waiting: for his turn at something that shows. See turnUp.)
    r.waiting = true;
    return ["clap", SCORE.meanwhile];
  }
  // He goes on to his next thing when this one is done (a moment later,
  // if the next shows and a man by him has just begun); at once, to give
  // way to the man with the ball, or to a man by him who is waiting, when
  // he has had his turn; and, waiting himself, as soon as he can.
  function goOn(state, p, r, deadFor) {
    const lasts = r.act ? r.acts[r.step][1] : 0;
    const done = !!lasts && r.since - r.from >= lasts;
    const next = r.acts[r.step + 1];
    const held = !!next && !!LOOKS[next[0]] && justBegun(state, p, r, deadFor);
    const gave = gives(state, p, r) || turnUp(state, p, r);
    const free = r.waiting && r.act === "clap" && (r.kept || r.acted >= SCORE.turn[1]) && !!next && !held && (!together(state, p, r, next) || !!spare(state, p, r, next));
    // (His arms thrown out, he doesn't go on with that take while he
    // waits: it has him fling them again, when the men by him have been
    // told he is done. He claps.)
    const flung = done && held && r.act === "celebrate";
    if (!((done && !held) || gave || free || flung)) return;
    let alt = flung ? ["clap", SCORE.meanwhile] : next && together(state, p, r, next) ? instead(state, p, r, next) : null;
    if (flung) r.waiting = true;
    // (Giving way, he claps a moment before the next thing that shows:
    // not on the same frame as the man he gave way to.)
    if (gave && next && LOOKS[(alt || next)[0]]) alt = ["clap", SCORE.meanwhile];
    if (alt && alt[0] !== r.act) r.acts = [...r.acts.slice(0, r.step + 1), alt, ...r.acts.slice(r.step + 1)];
    if (!alt || alt[0] !== r.act) {
      r.step++;
      if (r.step < r.acts.length) take(r, deadFor);
      else r.act = null;
    }
  }
  // Where the man they come to is, or will be: where he is expected to
  // pull up, while he is still running on; where he is coming back in
  // to; or where he stands. (In his first half second he is eased off a
  // man he was standing on, half a yard: places told once, at the
  // whistle, were round where he had been, and a man come to him stood
  // a yard and a quarter from him.)
  function middle(state, id) {
    const h = recs.get(id);
    const hp = state.byId[id];
    if (!h) return hp && still && still.id === id ? [hp.x, hp.y] : null;
    return h.ring || (h.mode === "walk" && h.back && h.to) || [hp.x + h.x, hp.y + h.y];
  }
  // Whether (x, y) is another man's place by the scorer, or where one of
  // them stands: within three quarters of the room a man has there.
  function taken(state, p, r, x, y) {
    for (const q of p.side === "O" ? state.offense : state.defense) {
      const o = q === p ? null : recs.get(q.id);
      if (!o || o.hero !== r.hero || !o.spot) continue;
      const [qx, qy] = o.mode === "walk" ? o.to : [q.x + o.x, q.y + o.y];
      if (Math.hypot(qx - x, qy - y) < SCORE.ring[1] * 0.75) return true;
    }
    return false;
  }
  // Where a man coming to his place by the scorer heads for. His place,
  // when it is in front of him as he comes (within `ring[8]` radians
  // round the scorer from where he is); otherwise round, outside the men
  // standing there (a lane `ring[6]` yards beyond the ring), until it
  // is, and then in. (The room the ring keeps is kept on the way in as
  // well. With all of his side coming from behind a quarterback who has
  // run it in, the men with places on his far side cut across by him:
  // a tackle's chest a yard from his eyes.)
  function roundHim(x, y, to, mid, ring) {
    const lane = ring + SCORE.ring[6];
    const [here, there] = [Math.atan2(y - mid[1], x - mid[0]), Math.atan2(to[1] - mid[1], to[0] - mid[0])];
    const turn = angleDiff(there, here);
    if (Math.abs(turn) < SCORE.ring[8]) return to;
    const [ex, ey] = [mid[0] - x, mid[1] - y];
    const d = Math.hypot(ex, ey);
    if (d <= lane + 0.3) {
      // (In the lane, or inside it: along it toward his place.)
      const a = here + clamp(turn, -0.6, 0.6);
      return [mid[0] + Math.cos(a) * lane, mid[1] + Math.sin(a) * lane];
    }
    // (Further off: to the lane, on the side his place is.)
    const [dx, dy] = [to[0] - x, to[1] - y];
    const a = Math.atan2(ey, ex) + (ex * dy - ey * dx >= 0 ? 1 : -1) * Math.asin(lane / d);
    const reach = Math.max(0.5, Math.sqrt(d * d - lane * lane));
    return [x + Math.cos(a) * reach, y + Math.sin(a) * reach];
  }
  // Whether (x, y) is more than `back[0]` yards outside the field's lines;
  // and (x, y), or the nearest place `back[1]` yards inside them if it is.
  const outside = (x, y) => x < -SCORE.back[0] || x > FIELD_WIDTH + SCORE.back[0] || y < END_LINE_OWN - SCORE.back[0] || y > END_LINE_OPP + SCORE.back[0];
  const inField = ([x, y]) => {
    const inside = SCORE.back[1];
    return outside(x, y) ? [clamp(x, inside, FIELD_WIDTH - inside), clamp(y, END_LINE_OWN + inside, END_LINE_OPP - inside)] : [x, y];
  };
  // The man they come to has pulled up. Where they stand round him was
  // worked out from how fast he was going (r.ring), and a man in front
  // of him can have stopped him yards short of it: it is moved to where
  // he is. And a man who catches it at a run two yards from the end line
  // cannot stop on it. Carried out of the back of the end zone (or over a
  // sideline) by more than a step, he comes back in (inField), and it is
  // there they come to him and there he reacts: not out by the goalpost.
  function pulledUp(p, r) {
    const here = [p.x + r.x, p.y + r.y];
    const spot = inField(here);
    const [dx, dy] = [spot[0] - r.ring[0], spot[1] - r.ring[1]];
    const moved = new Set();
    for (const o of recs.values()) {
      if (o.hero === p.id && o.arrives && o.to) o.to = [o.to[0] + dx, o.to[1] + dy];
      if (o.crowd && o.crowd[3] === p.id && !moved.has(o.crowd)) {
        moved.add(o.crowd);
        [o.crowd[0], o.crowd[1]] = [o.crowd[0] + dx, o.crowd[1] + dy];
      }
    }
    if (outside(here[0], here[1])) [r.next, r.to, r.jog, r.arrives, r.back] = ["walk", spot, true, r.acts, true];
    r.ring = null;
  }
  // The men of the other side know where the scorer's teammates are
  // coming to stand (r.crowd: about what place, how far out, round whom,
  // and which way from it they leave open).
  // Whether a man is clear of them (SCORE.clear): far enough to the side
  // of them across the field, or far enough off any way.
  function clearOf(p, r) {
    if (!r.crowd) return true;
    const [cx, cy, ring] = r.crowd;
    const [dx, dy] = [p.x + r.x - cx, p.y + r.y - cy];
    return Math.abs(dx) >= ring + SCORE.clear[0] || Math.hypot(dx, dy) >= ring + SCORE.clear[1];
  }
  // A man of the other side stood among them (inside where they stand,
  // or half a yard from it): the place outside them on the side they
  // leave open, to go out by. Or nothing if he is not among them. (With
  // eight of them round the two, the man beaten for it stood in the
  // middle for as long as it was shown.)
  // Whether he is in the way of a man still coming to the scorer: within
  // `clear[3]` yards of the straight line from where that man is to his
  // place by him. (A man held up there reacts where he is: beside the
  // man beaten for it, who had stopped with his hand to his head on the
  // way of a linebacker coming from twenty yards off.)
  function inTheirWay(state, p, r) {
    const [x, y] = [p.x + r.x, p.y + r.y];
    for (const q of p.side === "O" ? state.defense : state.offense) {
      const o = recs.get(q.id);
      if (!o || !o.hero || !o.arrives || !o.to || o.mode === "react") continue;
      const [ax, ay] = [q.x + o.x, q.y + o.y];
      const [dx, dy] = [o.to[0] - ax, o.to[1] - ay];
      const len = Math.hypot(dx, dy);
      const t = len > 0.01 ? clamp(((x - ax) * dx + (y - ay) * dy) / (len * len), 0, 1) : 0;
      // (Not a man beside him who is setting off the other way, with
      // him behind: the quarterback who threw it away had the rushers at
      // his elbow, all of them off to the man who took it, and walked off
      // himself.)
      if (t > 0 && Math.hypot(ax + dx * t - x, ay + dy * t - y) < SCORE.clear[3]) return true;
      // (Or of the way he is going now, for the next `clear[6]` seconds:
      // round the men round the scorer, he doesn't come by the straight
      // line.)
      const sp = Math.hypot(o.vx, o.vy);
      const t2 = sp > 1 ? clamp(((x - ax) * o.vx + (y - ay) * o.vy) / (sp * sp), 0, SCORE.clear[6]) : 0;
      if (t2 > 0 && Math.hypot(ax + o.vx * t2 - x, ay + o.vy * t2 - y) < SCORE.clear[3]) return true;
    }
    return false;
  }
  // Whether a man of the other side stands, or is coming to stand, where
  // the cameras have him beside this one: within `clear[4]` yards of him
  // across the field and `clear[5]` yards of him. (Clear of the ring, a
  // man stopped with his hand to his head two and a half yards straight
  // down the field from a tackle who had been held up short of it.)
  // any: or is there on his way by. (A man doesn't stop beside one who
  // is going by: that one was held up there the next frame, and he had
  // his hand to his head for that frame and went on.)
  function byOne(state, p, r, any = false) {
    const [x, y] = [p.x + r.x, p.y + r.y];
    for (const q of p.side === "O" ? state.defense : state.offense) {
      const o = recs.get(q.id);
      if (!o || o.mode === "down" || (o.mode === "coast" && !any)) continue;
      // (Where he is, if he is standing there, and where he is going to
      // stand.)
      const by = (qx, qy) => Math.abs(qx - x) < SCORE.clear[4] && Math.hypot(qx - x, qy - y) < SCORE.clear[5];
      if ((any || o.mode !== "walk" || Math.hypot(o.vx, o.vy) < 0.5) && by(q.x + o.x, q.y + o.y)) return true;
      if (o.mode === "walk" && o.arrives && o.to && by(o.to[0], o.to[1])) return true;
    }
    return false;
  }
  // Clear of them all: of the ring, of the way of a man coming, and of
  // any one of them.
  const clearOfThem = (state, p, r) => clearOf(p, r) && !inTheirWay(state, p, r) && !byOne(state, p, r, true);
  function wayOut(p, r) {
    if (!r.crowd) return null;
    const [cx, cy, ring, , open] = r.crowd;
    if (Math.hypot(p.x + r.x - cx, p.y + r.y - cy) >= ring + 0.5) return null;
    const most = ring + SCORE.ring[1];
    return [clamp(cx + Math.cos(open) * most, 0.5, FIELD_WIDTH - 0.5), clamp(cy + Math.sin(open) * most, END_LINE_OWN + 0.5, END_LINE_OPP - 0.5)];
  }
  // Where a man of the other side walking off makes for: where he is
  // going, or, when the men standing round the scorer are between him and
  // it, round them a man's room clear, by the shorter way that keeps him
  // in the field. (He walked into them and stood there; or, come to them
  // on the side they leave open, in among them, and back out, and in
  // again.) Among them already, he is wayOut's.
  function past(p, r) {
    const [cx, cy, ring] = r.crowd;
    const keep = ring + SCORE.ring[1];
    const [x, y] = [p.x + r.x, p.y + r.y];
    const [dx, dy] = [r.to[0] - x, r.to[1] - y];
    const far = Math.hypot(dx, dy);
    const [ex, ey] = [cx - x, cy - y];
    const d = Math.hypot(ex, ey);
    if (d < ring + 0.5 || far < 0.01) return r.to;
    const along = (ex * dx + ey * dy) / far;
    // (How far to the left of his way their middle is.)
    const left = (dx * ey - dy * ex) / far;
    if (along <= 0 || along >= far || Math.abs(left) >= keep) return r.to;
    const half = d > keep ? Math.asin(keep / d) : Math.PI / 2 + 0.3;
    const reach = Math.max(1.5, Math.sqrt(Math.max(0, d * d - keep * keep)));
    const by = (side) => {
      const a = Math.atan2(ey, ex) - side * half;
      return [x + Math.cos(a) * reach, y + Math.sin(a) * reach];
    };
    const inside = ([ax, ay]) => ax > 0.5 && ax < FIELD_WIDTH - 0.5 && ay > END_LINE_OWN + 0.5 && ay < END_LINE_OPP - 0.5;
    const side = left >= 0 ? 1 : -1;
    const first = by(side);
    return inside(first) || !inside(by(-side)) ? first : by(-side);
  }
  // How far inside the berth of a scorer the camera sits in he is (yards;
  // none, or not one of the men who keep it: 0 or less).
  const inBerth = (p, r, more = 0) => (r.berth ? SCORE.berth[0] + more - Math.hypot(p.x + r.x - r.berth[0], p.y + r.y - r.berth[1]) : -1);
  // Where a man of the other side heads for on his way to `to`, to keep
  // that berth (SCORE.berth): straight out of it when he is inside, by the
  // side he is on; round it, by the side he is on, when it is between him
  // and where he is going; or `to`.
  function clearOfHim(p, r, to) {
    if (!r.berth) return to;
    const [cx, cy] = r.berth;
    const [x, y] = [p.x + r.x, p.y + r.y];
    const [ex, ey] = [cx - x, cy - y];
    const d = Math.hypot(ex, ey);
    const [dx, dy] = [to[0] - x, to[1] - y];
    const far = Math.hypot(dx, dy);
    if (d < SCORE.berth[0]) {
      // (On top of him, the way he was going.)
      const [ux, uy] = d > 0.05 ? [-ex / d, -ey / d] : far > 0.01 ? [dx / far, dy / far] : [1, 0];
      const out = SCORE.berth[2];
      const lines = (ax, ay) => ax > -out && ax < FIELD_WIDTH + out && ay > END_LINE_OWN - out && ay < END_LINE_OPP + out;
      if (lines(cx + ux * (SCORE.berth[0] + SCORE.berth[1]), cy + uy * (SCORE.berth[0] + SCORE.berth[1]))) return [x + ux, y + uy];
      // (Between him and a line of the field: along it, the way he is
      // going, and out as he can.)
      const turn = -uy * dx + ux * dy >= 0 ? 1 : -1;
      return [x - uy * turn + ux * 0.2, y + ux * turn + uy * 0.2];
    }
    const wide = SCORE.berth[0] + SCORE.berth[1];
    if (far < 0.01) return to;
    const along = (ex * dx + ey * dy) / far;
    const left = (dx * ey - dy * ex) / far;
    if (along <= 0 || along >= far || Math.abs(left) >= wide) return to;
    const a = Math.atan2(ey, ex) - (left >= 0 ? 1 : -1) * Math.asin(Math.min(1, wide / d));
    const reach = Math.max(0.75, Math.sqrt(Math.max(0, d * d - wide * wide)));
    // (Nearer than he goes round it: out to that as he goes. Along it at
    // the berth's own edge he was a hand's breadth inside it, off and on.)
    const out = (Math.max(0, wide - d) * 3) / d;
    return [x + Math.cos(a) * reach - ex * out, y + Math.sin(a) * reach - ey * out];
  }
  // He begins `acts`: with something else first, when the first of them
  // is what a man beside him is doing.
  function react(state, p, r, acts, deadFor) {
    const first = !r.ball && together(state, p, r, acts[0]) ? instead(state, p, r, acts[0]) : acts[0];
    begin(r, first === acts[0] ? acts : [first, ...acts], deadFor);
  }
  // (Whether he may begin `acts` now: not before the picture lets go of
  // the play, and not on the heels of a man by him.)
  const mayBegin = (state, p, r, acts, deadFor) => deadFor > LETS_GO && !(LOOKS[acts[0][0]] && justBegun(state, p, r, deadFor));
  // After a touchdown or a takeaway (SCORE): what each man does instead of
  // heading for the huddle, or nothing for an ordinary play. id to
  // { next, acts, wait, to, jog, runs, low, sulks, arrives, phase, tempo,
  // hero, ring, crowd, soon }. (acts: his reaction where he is; arrives: his reaction when he
  // gets to the man he runs to.)
  // home: the side ("O" or "D") whose bench is on the x = 0 sideline.
  function cast(state, home, eyes, scale, fallers) {
    const r = state.result;
    const won = wonBy(state);
    if (!won) return null;
    const scorer = won === "O" ? downedWith(state) : null;
    const taker = won === "D" ? takerOf(state) : null;
    const hero = scorer || taker;
    const roles = new Map();
    const winners = won === "O" ? state.offense : state.defense;
    const losers = won === "O" ? state.defense : state.offense;
    const frac = (p, n) => (hashId(p.id) % n) / (n - 1);
    // (The offense is seen from behind, by the quarterback and by the
    // cameras: its men do what is seen from there.)
    const seen = (way) => (won === "O" && way.behind) || way.acts;
    // (Which of OWN is his: his place across the field.)
    const across = [...winners].sort((a, b) => a.x - b.x || a.y - b.y || (a.id < b.id ? -1 : 1));
    const own = (p) => across.indexOf(p);
    const settles = (p) => SCORE.settles[0] + frac(p, 7) * (SCORE.settles[1] - SCORE.settles[0]);
    const paced = (p) => SCORE.paces[0] + frac(p, 6) * (SCORE.paces[1] - SCORE.paces[0]);
    // (The next man's place in the clapping.)
    let nth = 0;
    const phase = () => (((nth++ * SCORE.claps[2]) % SCORE.claps[1]) / SCORE.claps[1]) * SCORE.claps[0];
    // Where a man will have pulled up, from how fast he is going.
    const stops = (p) => {
      const sp = Math.hypot(p.vx || 0, p.vy || 0);
      return [p.x + ((p.vx || 0) * sp) / (2 * EASE.slows), p.y + ((p.vy || 0) * sp) / (2 * EASE.slows)];
    };
    // Where the man they come to will be: where he will have pulled up,
    // or just inside the line if that is out of the field (inField, and
    // see pulledUp: it is put right when he has). The player the camera
    // sits in is left where the simulation has him, and a man going down
    // at the whistle (e.g. a strip-sack recoverer) stops where he fell.
    const fumble = !!(r.fumble || r.kind === "fumble" || (won === "D" && r.kind !== "int"));
    const rawAt = hero
      ? hero.id === eyes || (fallers && fallers.has(hero.id))
        ? [hero.x, hero.y]
        : stops(hero)
      : fumble
        ? spotOf(state)
        : null;
    const at = rawAt ? inField(rawAt) : null;
    // His teammates near by come to him: each to a place on an arc round
    // him, on the side they come from (so nobody is sent out of the back
    // of the end zone), in the order they stand round him, so no two cross.
    const near = hero && at ? winners.filter((p) => p !== hero && Math.hypot(p.x - at[0], p.y - at[1]) < SCORE.joins) : [];
    // (The room a man has on it is for a man drawn life size: drawn
    // bigger he has that much more. And the ring is no further out than
    // `ring[5]`, so that all of them are by him: nine or ten men come to
    // a quarterback who has run it in have less room each.)
    const big = Math.max(1, scale);
    const radius = Math.min(SCORE.ring[5], Math.max(SCORE.ring[0], (near.length * SCORE.ring[1]) / SCORE.ring[2])) * big;
    const down = -Math.PI / 2;
    let open = down + Math.PI;
    if (at && near.length) {
      const bearing = (p) => Math.atan2(p.y - at[1], p.x - at[0]);
      const room = Math.min(SCORE.ring[1] * big, (radius * SCORE.ring[2]) / Math.max(1, near.length));
      const step = room / radius;
      // They flank him. The cameras look down the field from behind the
      // offense, and nobody's place is between them and him: a man come
      // from the cameras' side had his place on the line from them to him,
      // and stood in front of him for as long as he was shown. That line is
      // straight down the field (the broadcast camera), and after a
      // touchdown there is another, to where the quarterback stands (the
      // camera in his helmet). `gap` is how far round him, either way from
      // `cam`, is left open: `flank[0]` yards across the field clear of the
      // first line, as far on toward the second as the men's room leaves,
      // and never so much that they have less room for it. `side` is how
      // far round from `cam` a man comes from, one way or the other.
      const q = state.qb;
      const apart = won === "O" && q && q !== hero && Math.hypot(q.x - at[0], q.y - at[1]) > SCORE.flank[1] ? angleDiff(Math.atan2(q.y - at[1], q.x - at[0]), down) : 0;
      // (Inside the field's lines, or no nearer a line than he is himself:
      // men stand level with a scorer who has stopped on the end line.)
      const inside = (a) => {
        const [x, y] = [at[0] + Math.cos(a) * radius, at[1] + Math.sin(a) * radius];
        const within = (v, here, low, high) => v > Math.min(low + SCORE.flank[2], here - 1e-6) && v < Math.max(high - SCORE.flank[2], here + 1e-6);
        return within(x, at[0], 0, FIELD_WIDTH) && within(y, at[1], END_LINE_OWN, END_LINE_OPP);
      };
      // (`ends`: how far round him each side of `cam` can go inside the
      // field's lines, as far as a man's room short of the gap again;
      // `holds`: how many men that is.)
      let [cam, gap, ends, holds] = [down, 0, [-1, -1], [0, 0]];
      const fits = (wide, a) => {
        [cam, gap] = [a, wide];
        ends = [-1, 1].map((way) => {
          let far = -1;
          for (let b = gap; b <= 2 * Math.PI - gap - step + 1e-9 && inside(cam + way * b); b += 0.05) far = b;
          return far;
        });
        holds = ends.map((far) => (far < 0 ? 0 : Math.floor((far - gap) / step + 1e-6) + 1));
        return holds[0] + holds[1] >= near.length;
      };
      // (Hard by a sideline or the back of the end zone there may not be
      // room inside the lines for all of them with that gap: then only as
      // much of one as the room between two men, down the field; and
      // failing that they stand as they did, on an arc on the side they
      // come from. With less room each, a man of the other side standing
      // by him at the sideline could not get out between them.)
      const clear = Math.max(step / 2, Math.min(Math.asin(Math.min(1, (SCORE.flank[0] * big) / radius)), Math.PI - (near.length * step) / 2));
      const more = Math.min(Math.abs(apart), Math.max(0, 2 * Math.PI - near.length * step - 2 * clear));
      const flanked = fits(clear + more / 2, down + (Math.sign(apart) * more) / 2) || fits(step / 2, down);
      const side = new Map(near.map((p) => [p.id, angleDiff(bearing(p), cam)]));
      const order = (a, b) => side.get(a.id) - side.get(b.id) || (a.id < b.id ? -1 : 1);
      near.sort(order);
      // One side of `cam` and the other: each man on the side he comes
      // from. With two of them or more there is a man on each, and no more
      // on one than it holds: a man at one end of the fuller side goes
      // round to the other.
      const sides = [near.filter((p) => side.get(p.id) < 0).reverse(), near.filter((p) => side.get(p.id) >= 0)];
      for (const n of [0, 1]) {
        const [here, there] = [sides[n], sides[1 - n]];
        while (here.length < holds[n] && (there.length > holds[1 - n] || (here.length === 0 && there.length > 1))) {
          // (Round the front of him, or round the back when the man
          // furthest round is nearer the back than the nearest is the front.)
          if (Math.abs(side.get(there[0].id)) <= Math.PI - Math.abs(side.get(there[there.length - 1].id))) here.unshift(there.shift());
          else here.push(there.pop());
        }
      }
      // Where each side's men stand: in the order they are round him from
      // the gap (so no two cross), each with his room, about where they
      // come from. That is turned, by as much as `ring[3]` radians, toward
      // the cameras, or away from them when they come from up the field: so
      // that they are across it. (The cameras look down the field, and two
      // men come from the sideline had places one behind the other: a
      // column of three with the scorer, in every picture.) Never inside
      // the gap, nor past where their side ends, and the last man of one
      // side a man's room from the last of the other.
      const places = new Map();
      const firsts = sides.map((men, n) => {
        if (!men.length) return 0;
        const mean = Math.atan2(men.reduce((a, p) => a + Math.sin(Math.abs(side.get(p.id))), 0), men.reduce((a, p) => a + Math.cos(Math.abs(side.get(p.id))), 0));
        const mid = mean + clamp((Math.cos(mean) < -0.2 ? Math.PI : 0) - mean, -SCORE.ring[3], SCORE.ring[3]);
        const span = (men.length - 1) * step;
        return clamp(mid - span / 2, gap, Math.max(gap, ends[n] - span));
      });
      let over = sides[0].length && sides[1].length ? firsts[0] + firsts[1] + (near.length - 2) * step - (2 * Math.PI - step) : 0;
      for (const share of [2, 1]) {
        const each = over / share;
        for (const n of [0, 1]) {
          const less = clamp(Math.min(each, over), 0, firsts[n] - gap);
          firsts[n] -= less;
          over -= less;
        }
      }
      sides.forEach((men, n) => men.forEach((p, i) => places.set(p.id, cam + (n ? 1 : -1) * (firsts[n] + i * step))));
      // (`open`: the widest way out between them, for a man of the other
      // side caught among them.)
      let wide = -1;
      open = cam + Math.PI;
      if (flanked) {
        near.sort((a, b) => angleDiff(places.get(a.id), cam) - angleDiff(places.get(b.id), cam) || order(a, b));
        near.forEach((p, i) => {
          const [a, b] = [angleDiff(places.get(p.id), cam), i + 1 < near.length ? angleDiff(places.get(near[i + 1].id), cam) : angleDiff(places.get(near[0].id), cam) + 2 * Math.PI];
          if (b - a > wide) [wide, open] = [b - a, cam + (a + b) / 2];
        });
      } else {
        const came = Math.atan2(near.reduce((a, p) => a + Math.sin(bearing(p)), 0), near.reduce((a, p) => a + Math.cos(bearing(p)), 0));
        const along = Math.sin(came) > 0.2 || at[1] < END_LINE_OWN + 5 ? Math.PI / 2 : down;
        const from = came + clamp(angleDiff(along, came), -SCORE.ring[3], SCORE.ring[3]);
        near.sort((a, b) => angleDiff(bearing(a), came) - angleDiff(bearing(b), came) || (a.id < b.id ? -1 : 1));
        near.forEach((p, i) => places.set(p.id, from + (i - (near.length - 1) / 2) * step));
        open = from + Math.PI;
      }
      near.forEach((p, i) => {
        const a = places.get(p.id);
        // (Running, and not backing up: he runs on to him without stopping.)
        const sp2 = Math.hypot(p.vx || 0, p.vy || 0);
        const runs = sp2 > 2 && (p.vx * Math.cos(p.facing) + p.vy * Math.sin(p.facing)) / sp2 > 0.5;
        roles.set(p.id, { next: "walk", to: [at[0] + Math.cos(a) * radius, at[1] + Math.sin(a) * radius], spot: [Math.cos(a) * radius, Math.sin(a) * radius], jog: true, runs, arrives: seen(ARRIVES[i % ARRIVES.length]), own: own(p), phase: phase(), tempo: paced(p), hero: hero.id, wait: settles(p) });
      });
    }
    // (The man with the ball has no hands to clap with. In the clapping
    // take it sat in his right hand at his chin for as long as he was
    // shown. He flings his arms, pumps the fist that is free with the ball
    // at his hip, and then stands with it under his arm.)
    if (hero) roles.set(hero.id, { next: "react", acts: [ARMS_UP, ["pump", SCORE.pumps]], own: own(hero), ball: true, phase: phase(), wait: SCORE.settles[0], ring: at });
    // The rest of his side, where they are: across the field in the order
    // they stand, each man the next of the REACTIONS.
    winners
      .filter((p) => !roles.has(p.id))
      .sort((a, b) => a.x - b.x || a.y - b.y)
      .forEach((p, i) => {
        const way = REACTIONS[i % REACTIONS.length];
        roles.set(p.id, { next: "react", acts: seen(way), own: own(p), phase: phase(), tempo: paced(p), hero: hero ? hero.id : null, wait: way.wait + frac(p, 5) * 0.1 });
      });
    // The other side: toward its own sideline, straight across.
    const edge = (p) => (p.side === home ? SCORE.inside : FIELD_WIDTH - SCORE.inside);
    let beaten = null;
    if (hero) for (const p of losers) if (!beaten || Math.hypot(p.x - hero.x, p.y - hero.y) < Math.hypot(beaten.x - hero.x, beaten.y - hero.y)) beaten = p;
    if (beaten && Math.hypot(beaten.x - hero.x, beaten.y - hero.y) > 7) beaten = null;
    // (Where the scorer's teammates are coming to stand, for the men of
    // the other side: see clearOf, past and wayOut.)
    const crowd = hero && at && near.length ? [at[0], at[1], radius, hero.id, open] : null;
    // (And the berth they keep of him when the camera sits in his helmet:
    // clearOfHim. He is left where the simulation has him, so it is there.)
    const berth = hero && hero.id === eyes ? [hero.x, hero.y] : null;
    for (const p of losers) {
      const to = [edge(p), clamp(p.y, SCORE.among[0], SCORE.among[1])];
      const sulks = p === beaten ? SCORE.sulks[0] : won === "D" && p === state.qb ? SCORE.sulks[1] : 0;
      // (The men round him are the first to turn away.)
      const leaves = hero && at && Math.hypot(p.x - at[0], p.y - at[1]) < SCORE.round ? SCORE.settles : SCORE.leaves;
      roles.set(p.id, sulks ? { next: "react", acts: [["dejected"]], sulks: sulks + frac(p, 5) * 0.6, to, low: true, wait: SCORE.settles[0], crowd, berth } : { next: "walk", to, low: true, wait: leaves[0] + frac(p, 9) * (leaves[1] - leaves[0]), soon: SCORE.settles[0] + frac(p, 9) * (SCORE.settles[1] - SCORE.settles[0]), crowd, berth });
    }
    return roles;
  }
  return {
    // opts: { deadFor, dt, replay, fallers, down(id): he is on the ground
    // or getting up, bodies: where the men on the ground lie (x, y, x, y,
    // ...: each one's head, hips and feet), apart: how far the picture
    // had each man eased off the next (separate) on the play's last frame
    // (id to [dx, dy]), scale: the players' size, shoved: shoveEase's men,
    // huddle: the next snap is still in its huddle, eyes: the id of the
    // player the camera sits in, who is left where the simulation has
    // him, home: the side ("O", the default, or "D") whose bench is on the
    // x = 0 sideline }.
    update(state, opts) {
      const { down } = opts;
      let dt = opts.dt;
      const scale = opts.scale || 1;
      // (A replay shows the play again: everyone is where the tape has him,
      // and where he had got to is kept for after it.)
      if (opts.replay) return;
      if (state.phase === "dead" && state.result) {
        const fresh = play !== state.result;
        if (fresh) {
          play = state.result;
          recs.clear();
          still = opts.eyes === undefined || opts.eyes === null ? null : { id: opts.eyes, x: 0, y: 0, mode: "there", fixed: true };
          const to = gather(state);
          const roles = cast(state, opts.home || "O", opts.eyes, scale, opts.fallers);
          const plan = tacklePlan(state, opts.fallers);
          cheers = !!roles;
          for (const p of [...state.offense, ...state.defense]) {
            if (still && p.id === still.id) continue;
            const fell = !!(opts.fallers && opts.fallers.has(p.id));
            const h = hashId(p.id);
            // (He starts where he was drawn: eased off the men he was
            // standing on. A blocker stepping aside or freed rusher goes on
            // slowing as he was, from the tick of the whistle: gl.)
            const [ax, ay] = (opts.apart && opts.apart.get(p.id)) || [0, 0];
            const gl = (opts.apart && opts.apart.gliding && opts.apart.gliding(p.id)) || null;
            const initV = fell && plan && plan.carry && (p.id === plan.tackler || p.id === plan.carrier) ? [plan.carry.wx * plan.carry.v0 * scale, plan.carry.wy * plan.carry.v0 * scale] : fell ? [0, 0] : [p.vx || 0, p.vy || 0];
            const r = { x: ax + (gl ? gl[0] * opts.dt : 0), y: ay + (gl ? gl[1] * opts.dt : 0), ax, ay, gl: gl ? [gl[0], gl[1]] : null, vx: initV[0], vy: initV[1], carried: [0, 0], mode: fell ? "down" : "coast", wait: EASE.waits[0] + ((h % 9) / 8) * (EASE.waits[1] - EASE.waits[0]), to: to.get(p.id), pace: 0.9 + ((h % 5) / 4) * 0.2, next: "walk", since: 0, sx: p.x, sy: p.y };
            // (After a touchdown or a takeaway he has something else to do.)
            if (roles && roles.has(p.id)) Object.assign(r, roles.get(p.id));
            if (r.runs && !fell) [r.mode, r.s] = ["walk", Math.min(Math.hypot(r.vx, r.vy), SCORE.jog * r.pace)];
            recs.set(p.id, r);
          }
        }
        // (On the tick of the whistle the simulation has still moved him:
        // he runs on from the next.)
        if (fresh) dt = 0;
        if (still) still.mode = down && down(still.id) ? "down" : "there";
        inWay.length = 0;
        for (const p of [...state.offense, ...state.defense]) {
          const r = recs.get(p.id);
          if (r ? r.mode !== "down" : still && p.id === still.id && !(down && down(p.id))) inWay.push(p.x + (r ? r.x : 0), p.y + (r ? r.y : 0), ROUND_HIM.man, p.id, girth(p), 0, 0);
        }
        bodiesInWay(opts.bodies);
        // (After a score the men waiting for a turn at something that
        // shows go first, the longest waiting first. They were served in
        // the order of the roster, and a guard between two men who were
        // before him in it clapped in front of his chest for two seconds.)
        if (cheers) {
          const waiting = [];
          for (const p of [...state.offense, ...state.defense]) {
            const r = recs.get(p.id);
            if (r && r.mode === "react" && r.waiting && r.act === "clap" && !r.ball) waiting.push([p, r]);
          }
          waiting.sort((a, b) => b[1].acted - a[1].acted);
          for (const [p, r] of waiting) goOn(state, p, r, opts.deadFor);
        }
        for (const p of [...state.offense, ...state.defense]) {
          const r = recs.get(p.id);
          if (!r) continue;
          // (A man run out of bounds is run out first, and walks back
          // from where that leaves him.)
          const sh = opts.shoved && opts.shoved.find((e) => e.id === p.id);
          if (sh && opts.deadFor < 1.2) {
            [r.x, r.y, r.vx, r.vy, r.mode] = [sh.dx + r.ax, sh.dy + r.ay, sh.vx, sh.vy, "wait"];
            continue;
          }
          // (Told a frame late that he went down: he is down, whether he
          // was running on or had been stopped at once by the man on him.)
          if (r.mode !== "down" && !r.seen && opts.fallers && opts.fallers.has(p.id) && opts.deadFor < 0.2) [r.x, r.y, r.vx, r.vy, r.carried, r.mode] = [r.ax, r.ay, 0, 0, [0, 0], "down"];
          if (r.gl) {
            const was = Math.hypot(r.gl[0], r.gl[1]);
            const k = was < 1e-6 ? 0 : Math.max(0, was - STEPS_ASIDE[1] * dt) / was;
            [r.gl[0], r.gl[1]] = [r.gl[0] * k, r.gl[1] * k];
            [r.x, r.y] = [r.x + r.gl[0] * dt, r.y + r.gl[1] * dt];
            if (!k) r.gl = null;
          }
          const sp = Math.hypot(r.vx, r.vy);
          if (r.mode === "down") {
            const plan = tacklePlan(state, opts.fallers);
            if (plan && (p.id === plan.tackler || p.id === plan.carrier) && !r.carriedDone) {
              const c = tackleCarry(plan, p.id, opts.deadFor || 0, scale);
              r.x += c.dx - r.carried[0];
              r.y += c.dy - r.carried[1];
              [r.carried[0], r.carried[1]] = [c.dx, c.dy];
              [r.vx, r.vy] = [c.vx, c.vy];
            } else [r.vx, r.vy] = [0, 0];
            // (Down until he has been seen down and is up again; with
            // nobody to say, for as long as getting up takes.)
            if (down && down(p.id)) r.seen = true;
            else if (r.seen || opts.deadFor > DOWN_FOR) [r.mode, r.wait, r.carriedDone] = ["wait", 0.3, true];
          } else if (r.mode === "coast") {
            // Slowing: he runs on the way he was going, round a man in
            // front of him, and pulls up sooner for one.
            let now = 0;
            if (sp > 0.2) {
              let [ux, uy] = [r.vx / sp, r.vy / sp];
              // (The berth of a scorer the camera sits in: he turns aside
              // for it, and pulls up as hard as for a man in front of him.)
              let shies = 0;
              if (r.berth) {
                const sees = (sp * sp) / (2 * EASE.slows) + SCORE.berth[3];
                const to = clearOfHim(p, r, [p.x + r.x + ux * sees, p.y + r.y + uy * sees]);
                const [tx, ty] = [to[0] - p.x - r.x, to[1] - p.y - r.y];
                const n = Math.hypot(tx, ty);
                if (n > 1e-3 && (tx * ux + ty * uy) / n < 0.999) [ux, uy, shies] = [tx / n, ty / n, 1];
              }
              const far = sp * ROUND_HIM.sees;
              let way = round(p, p.x + r.x + ux * far, p.y + r.y + uy * far, ux, uy, scale);
              const [bx, by, crowd] = way;
              way = round(p, p.x + r.x, p.y + r.y, ux, uy, scale);
              if (crowd > way[2]) [way[0], way[1], way[2]] = [bx, by, crowd];
              now = Math.max(0, sp - EASE.slows * (1 + ROUND_HIM.brakes * Math.max(way[2], shies)) * dt);
              const to = turned(r, sp, way, dt);
              const [hx, hy] = [Math.cos(to), Math.sin(to)];
              now *= 1 - into(p, r, hx, hy, scale);
              // (Pulled up, he is stopped: not moved a last step with no
              // speed to show for it.)
              if (now >= 0.2) {
                [r.vx, r.vy] = [hx * now, hy * now];
                r.x += r.vx * dt;
                r.y += r.vy * dt;
              }
            }
            if (now < 0.2) [r.vx, r.vy, r.mode] = [0, 0, "wait"];
          } else if (r.mode === "wait") {
            [r.vx, r.vy] = [0, 0];
            if (r.ring) pulledUp(p, r);
            // (How long he stands first is counted from when the picture
            // lets go of the play, LETS_GO. Nobody reacts before that: a
            // man already standing at the whistle began at once, a third
            // of a second before he was drawn doing it, and by then his
            // arms had been out and were coming down; and three linemen
            // standing at the whistle all began on the frame it let go.)
            if (r.next !== "react" || opts.deadFor > LETS_GO) r.wait -= dt;
            // (Inside the berth of a scorer the camera sits in he doesn't
            // stand at all: he steps out of it, and walks off. The man
            // beaten for it turns away as he does among the men come to
            // the scorer, and stops with his hand to his head when he is
            // clear.)
            if (inBerth(p, r) > 0) {
              if (r.next === "react" && r.sulks) [r.mode, r.since, r.arrives, r.away] = ["walk", 0, r.acts, true];
              else [r.mode, r.since] = ["walk", 0];
            }
            // (The men round him are the first to turn away. That was
            // told at the whistle from where the scorer was going to pull
            // up; stopped short of it, he had a man of the other side
            // standing by him for two seconds while his teammates came
            // round the two of them.)
            if (r.soon !== undefined && r.crowd && Math.hypot(p.x + r.x - r.crowd[0], p.y + r.y - r.crowd[1]) < SCORE.round) [r.wait, r.soon] = [Math.min(r.wait, r.soon), undefined];
            // (A man about to stand with a hand to his head waits to see
            // where the scorer pulls up.)
            const scorer = r.crowd && r.next === "react" ? recs.get(r.crowd[3]) : null;
            if (r.mode === "walk") {
              // (Stepping out of the berth.)
            } else if (r.wait <= 0 && !(scorer && scorer.ring)) {
              // (The man beaten for it turns away first, and stops with
              // his hand to his head when he is clear of them.)
              if (r.next === "react" && r.sulks && r.crowd && !clearOfThem(state, p, r)) [r.mode, r.since, r.arrives, r.away] = ["walk", 0, r.acts, true];
              else if (r.next !== "react") [r.mode, r.since] = ["walk", 0];
              else if (mayBegin(state, p, r, r.acts, opts.deadFor)) react(state, p, r, r.acts, opts.deadFor);
              else if (opts.deadFor > LETS_GO) {
                // (Kept from beginning by the men by him beginning, he
                // claps while he waits, and has the next turn: a guard
                // stood a second and a half while four men by him began
                // one after the other, 0.4 s apart.)
                begin(r, [["clap", SCORE.meanwhile], ...r.acts], opts.deadFor);
                // (kept: from his first beginning; he takes the first
                // turn there is, with no moment's clapping to finish.)
                [r.waiting, r.kept] = [true, true];
              }
            }
          } else if (r.mode === "react") {
            // Reacting where he stands: one take, then the next (or none;
            // something else first, or clapping on, while the next is
            // what a man beside him is doing), and a man who only stops a
            // moment walks on.
            r.beat = beat(r, opts.deadFor);
            r.since = r.act === "clap" ? r.beat : r.since + dt * (r.tempo || 1);
            r.acted += dt;
            const lasts = r.act ? r.acts[r.step][1] : 0;
            const done = !!lasts && r.since - r.from >= lasts;
            const next = r.acts[r.step + 1];
            if (r.sulks && (r.acted >= r.sulks || (r.crowd && (inTheirWay(state, p, r) || byOne(state, p, r))))) {
              // (Stopped on his way off: he goes on; at once, if one of
              // them is coming his way, or to stand by him.)
              [r.mode, r.act, r.arrives, r.away] = ["walk", null, null, false];
            } else if (r.ball) {
              // (The man with the ball goes on to his next thing whoever
              // is showing it: the men by him give way to him.)
              if (done) {
                r.step++;
                if (next) take(r, opts.deadFor);
                else r.act = null;
              }
            } else goOn(state, p, r, opts.deadFor);
          } else if (r.mode === "walk") {
            // (A man coming to the scorer comes to where the scorer is.)
            const mid = r.spot && r.arrives ? middle(state, r.hero) : null;
            if (mid) r.to = [mid[0] + r.spot[0], mid[1] + r.spot[1]];
            const aim = clearOfHim(p, r, r.crowd && (!r.arrives || r.away) ? past(p, r) : mid ? roundHim(p.x + r.x, p.y + r.y, r.to, mid, Math.hypot(r.spot[0], r.spot[1])) : r.to);
            const tx = aim[0] - (p.x + r.x);
            const ty = aim[1] - (p.y + r.y);
            const far = Math.hypot(tx, ty);
            // (A man come to join another reacts when he gets there, or
            // from where he is when a man standing in his place has held
            // him up a step or two short of it.)
            if (r.away && r.arrives && opts.deadFor > SCORE.clear[2]) {
              // (Not clear of them by now, he doesn't stop: a hand to his
              // head four seconds after the play is over is an afterthought.)
              [r.arrives, r.sulks, r.away] = [null, 0, false];
            } else if (r.away && r.arrives && clearOfThem(state, p, r) && inBerth(p, r, r.crowd ? SCORE.berth[1] : SCORE.berth[4]) <= 0 && mayBegin(state, p, r, r.arrives, opts.deadFor)) {
              // (Turned away and clear of them: he stops with his hand to
              // his head.)
              [r.vx, r.vy, r.s, r.held, r.away] = [0, 0, 0, 0, false];
              react(state, p, r, r.arrives, opts.deadFor);
            } else if (r.away && r.arrives && (r.held || 0) > SCORE.held[1]) {
              // (Turning away from them, and held up: he goes on without
              // stopping, out by the side they leave open if he is among
              // them.)
              const gap = wayOut(p, r);
              [r.to, r.then, r.arrives, r.sulks, r.held, r.out, r.away] = [gap || r.to, gap ? r.to : null, null, 0, 0, true, false];
            } else if (far < 0.25 && !r.arrives && r.then) {
              // (Out from among them: on to where he was going.)
              [r.to, r.then] = [r.then, null];
            } else if ((cheers ? far < EASE.gets && sp <= EASE.settles[0] * 1.5 : far < 0.25) || (r.held || 0) > SCORE.held[1]) {
              // (After a score, at a walking step when he gets there:
              // faster, he goes by and comes back to it.)
              [r.vx, r.vy, r.s] = [0, 0, 0];
              // (A man come to the scorer waits for him to pull up: his
              // place is round where the scorer is expected to, and
              // stopped short of it the scorer had him five yards off,
              // reacting before he had.)
              const yet = r.spot && r.arrives && recs.get(r.hero) && recs.get(r.hero).ring;
              // (Held up against the scorer himself, less than a body
              // and a half from him, his place is back from him: straight
              // back, or the nearest way round from there that isn't
              // another man's place. A man a yard from him at the
              // whistle, with his place on the far side, stood where he
              // was.)
              const from = mid && !yet ? Math.hypot(p.x + r.x - mid[0], p.y + r.y - mid[1]) : 9;
              if (yet) r.held = 0;
              else if (from < SCORE.ring[4] && !r.backed) {
                const reach = Math.hypot(r.spot[0], r.spot[1]);
                const here = Math.atan2(p.y + r.y - mid[1], p.x + r.x - mid[0]);
                const free = [0, 0.5, -0.5, 1, -1, 1.5, -1.5].find((turn) => !taken(state, p, r, mid[0] + Math.cos(here + turn) * reach, mid[1] + Math.sin(here + turn) * reach)) || 0;
                [r.spot, r.backed, r.held] = [[Math.cos(here + free) * reach, Math.sin(here + free) * reach], true, 0];
              } else if (!r.arrives) [r.mode, r.held] = ["there", 0];
              else if (mayBegin(state, p, r, r.arrives, opts.deadFor)) {
                r.held = 0;
                react(state, p, r, r.arrives, opts.deadFor);
              }
            } else {
              // He walks, or jogs from a long way off, and slows into it,
              // round anyone between him and where he is going.
              // (By the scorer, a man coming to him goes round the others
              // on the side away from him.)
              const shy = mid && Math.hypot(p.x + r.x - mid[0], p.y + r.y - mid[1]) < Math.hypot(r.spot[0], r.spot[1]) + SCORE.ring[7] ? mid : null;
              const way = round(p, p.x + r.x, p.y + r.y, tx / far, ty / far, scale, Math.min(1, far / ROUND_HIM.near), 0, r.hand || 1, shy);
              const pace = r.jog ? SCORE.jog : r.away ? SCORE.away : far > EASE.far ? EASE.jog : EASE.walk;
              // (His place behind him or beside him, he takes it at a
              // walking step until he has turned to it, and at a walk he
              // turns on a step: a man running on at the whistle with his
              // place a step behind him ran a circle four yards across to
              // get to it. And he slows as a man does, `pulls` yards a
              // second a second: not from a run to a walk in a frame.)
              // (All of this after a score, `cheers`, where a man is moved
              // to a place to be looked at there. Heading back to the
              // huddle he slows all the way in, as he did.)
              const ahead = sp < 0.3 || (r.vx * tx + r.vy * ty) / (sp * far) > EASE.ahead[0];
              const slowed = cheers ? (ahead ? Math.max(EASE.settles[0], far * EASE.settles[1]) : EASE.settles[0]) : Math.max(0.4, far * 2);
              // (Among men he slows, after a score to no less than
              // `settles[2]` of a walking step: at half of one he was a
              // second sidling out from beside the scorer.)
              const want = Math.max(Math.min(pace * r.pace, slowed) * (1 - ROUND_HIM.slows * way[2]), cheers ? EASE.settles[0] * EASE.settles[2] : 0);
              const to = turned(r, sp, way, dt, cheers && sp < EASE.ahead[1] ? EASE.ahead[2] : 1);
              let [hx, hy] = [Math.cos(to), Math.sin(to)];
              // (At the edge of the berth of a scorer the camera sits in,
              // nothing turns him into it: not a man he is going round,
              // nor how fast he can turn. As much of his way as is toward
              // the scorer he doesn't go.)
              if (inBerth(p, r, SCORE.berth[1] / 2) > 0) {
                const [ex, ey] = [r.berth[0] - p.x - r.x, r.berth[1] - p.y - r.y];
                const d = Math.hypot(ex, ey) || 1;
                const toward = (hx * ex + hy * ey) / d;
                if (toward > 0) {
                  [hx, hy] = [hx - (ex / d) * toward, hy - (ey / d) * toward];
                  const n = Math.hypot(hx, hy);
                  [hx, hy] = n > 0.05 ? [hx / n, hy / n] : [-ex / d, -ey / d];
                }
              }
              // (His pace is his own: held up by a man, he has it again
              // as soon as he is past.)
              r.s = Math.max(Math.min(want, (r.s || 0) + (r.jog ? SCORE.hurries : EASE.quickens) * dt), cheers ? (r.s || 0) - EASE.pulls * dt : 0);
              const hit = into(p, r, hx, hy, scale);
              const now = r.s * (1 - hit);
              const him = r.hero ? recs.get(r.hero) : null;
              const by = him ? Math.hypot(state.byId[r.hero].x + him.x - p.x - r.x, state.byId[r.hero].y + him.y - p.y - r.y) : Infinity;
              // (A scorer on his way back into the field doesn't react
              // out of it, whoever is in his way: he goes round.)
              const out = r.back && outside(p.x + r.x, p.y + r.y);
              // (Held up, a man come to the scorer reacts from where he is
              // only when he is by him, `beside` yards: a step or two short
              // of a place on a wide ring was five yards from the man. And
              // further out than `held[2]` yards beyond the ring he is
              // slower to give it up, `held[3]` of the pace: he tries the
              // other hand first.)
              const short = r.spot && by > Math.hypot(r.spot[0], r.spot[1]) + SCORE.held[2] ? SCORE.held[3] : 1;
              r.held = r.arrives && !out && (r.away || (him ? by < SCORE.beside : far < SCORE.held[0])) && now < 0.5 ? (r.held || 0) + dt * short : 0;
              // Kept standing by a man in his way, he tries the other hand
              // (and has his own again a second after he is clear). Two men
              // who each have the other on the side they would pass by, with
              // a man on the ground on the other, each turned into the
              // other and stood there: after a sack from the quarterback's
              // eyes, where he does not get up, for as long as it was shown.
              // (Each man's patience is his own, so they don't change hands
              // together.)
              r.stood = hit > ROUND_HIM.stands[0] ? (r.stood || 0) + dt : 0;
              r.clear = hit > 0 ? 0 : (r.clear || 0) + dt;
              if (r.stood > ROUND_HIM.stands[1] + ((hashId(p.id) % 5) / 4) * (ROUND_HIM.stands[2] - ROUND_HIM.stands[1])) {
                [r.hand, r.stood] = [-(r.hand || 1), 0];
                // (Kept standing among the men come to the scorer, a man
                // of the other side goes out by the side they leave open.)
                const gap = r.out || r.arrives ? null : wayOut(p, r);
                if (gap) [r.to, r.then, r.out] = [gap, r.to, true];
              } else if (r.clear > 1) r.hand = 1;
              r.vx = hx * now;
              r.vy = hy * now;
              r.x += r.vx * dt;
              r.y += r.vy * dt;
            }
          }
        }
        part(state, scale, EASE.parts * dt, opts.bodies);
      } else if (state.phase === "presnap" && play === "in") {
        // The next snap is set: he comes in from where he was.
        const all = [...state.offense, ...state.defense];
        inWay.length = 0;
        for (const p of all) {
          const r = recs.get(p.id);
          if (!(r && down && down(p.id))) inWay.push(p.x + (r ? r.x : 0), p.y + (r ? r.y : 0), ROUND_HIM.man, p.id, girth(p), 0, 0);
        }
        bodiesInWay(opts.bodies);
        for (const p of all) {
          const r = recs.get(p.id);
          if (!r) continue;
          const far = Math.hypot(r.x, r.y);
          if (far < 0.05) {
            recs.delete(p.id);
            continue;
          }
          if (down && down(p.id)) {
            [r.vx, r.vy] = [0, 0];
            continue;
          }
          // He walks in from near by and runs in from far off, picking up
          // speed from what he had that way. Once they are at the line he
          // is late: he is on his spot inside a second, however far that
          // is. (From further than he can run in that second, which takes
          // a play ended far downfield and the next one snapped at once,
          // he is put as far off as he can run it from.)
          const most = EASE.late[0] * EASE.late[1];
          if (!opts.huddle && far > most) [r.x, r.y] = [(r.x / far) * most, (r.y / far) * most];
          const left = Math.min(far, opts.huddle ? far : most);
          const want = opts.huddle ? clamp(left * 1.2, EASE.comesIn[0], EASE.comesIn[1]) : clamp(left / EASE.late[0], EASE.comesIn[0], EASE.late[1]);
          r.s = opts.huddle ? Math.min(want, r.s + EASE.hurries * dt) : Math.max(want, r.s);
          const now = Math.hypot(r.x, r.y);
          let [ux, uy] = [-r.x / now, -r.y / now];
          let held = 0;
          if (opts.huddle) {
            // On his way he goes round whoever is in it. The last few
            // steps he walks straight in, turning as sharply as it takes
            // to end on his spot, and so does a man who has been kept
            // waiting: everyone gets there.
            r.t = (r.t || 0) + dt;
            const waits = clamp((EASE.patience[1] - r.t) / (EASE.patience[1] - EASE.patience[0]), 0, 1);
            const k = clamp((left - EASE.straight[0]) / (EASE.straight[1] - EASE.straight[0]), 0, 1) * waits;
            // (Running in, he sees a man in his way from further off, by
            // as much faster than a walk as he is going: a man up late off
            // the ground runs in from fifteen yards at seven and a half
            // yards a second, and going round from a walker's yard off he
            // ran on to a man standing in his way, stopped dead and
            // squeezed by.)
            const way = k > 0 ? round(p, p.x + r.x, p.y + r.y, ux, uy, scale, k, Math.max(0, Math.hypot(r.vx, r.vy) - EASE.walk) * ROUND_HIM.sees) : [ux, uy];
            const to = turned(r, Math.hypot(r.vx, r.vy), way, dt, Math.max(1, (EASE.straight[0] / left) ** 2));
            [ux, uy] = [Math.cos(to), Math.sin(to)];
            if (k > 0) held = into(p, r, ux, uy, scale) * k;
            // (Nor on to a man on the ground, however near his place is:
            // he waits by him until he is up. A man whose place was where
            // the tackle had been walked on to the two men lying there and
            // stood on them while they got up.)
            held = Math.max(held, into(p, r, ux, uy, scale, true) * waits);
          }
          const v = Math.min(r.s * (1 - held), left / Math.max(dt, 1e-3));
          r.vx = ux * v;
          r.vy = uy * v;
          r.x += r.vx * dt;
          r.y += r.vy * dt;
        }
        if (opts.huddle) partIn(all, scale, EASE.parts * dt, down, opts.bodies);
      } else if (recs.size || play) {
        recs.clear();
        play = null;
        still = null;
      }
    },
    // The next snap's players, who were drawn at `spots` when it was set
    // (id to [x, y, the way he faced, and how fast he was going: x, y]):
    // each starts from there, with as much of his speed as was this way.
    // Not when the next snap is a long way up or down the field (they
    // would have `carries` yards to come, taken together): that is another
    // moment of the game, and nobody runs to it. Returns whether they are
    // carried. (eyes: the player the camera sits in, who is in his place
    // at once: a cut is a cut for the camera.)
    carry(state, spots, eyes) {
      recs.clear();
      play = null;
      still = null;
      const all = [...state.offense, ...state.defense].filter((p) => p.id !== eyes);
      let far = 0;
      let n = 0;
      for (const p of all) {
        const at = spots.get(p.id);
        if (!at) continue;
        far += Math.hypot(at[0] - p.x, at[1] - p.y);
        n++;
      }
      if (!n || far / n > EASE.carries) return false;
      play = "in";
      for (const p of all) {
        const at = spots.get(p.id);
        if (!at) continue;
        const x = at[0] - p.x;
        const y = at[1] - p.y;
        const off = Math.hypot(x, y);
        if (off > 0.05) recs.set(p.id, { x, y, vx: 0, vy: 0, s: Math.max(EASE.turnsIn, -((at[3] || 0) * x + (at[4] || 0) * y) / off) });
      }
      return true;
    },
    // A man who has got up stands where getting up left him: `dx, dy`
    // further from where the simulation has him.
    place(id, dx, dy) {
      const r = recs.get(id);
      if (r) [r.x, r.y] = [r.x + dx, r.y + dy];
    },
    // (keeps: still running on, he stays turned as he was, backing up or
    // sideways if that is how he was going; easy: walking, he turns to the
    // way he goes as a man walking does, not as one cutting.)
    get(id) {
      const r = recs.get(id);
      if (!r) return null;
      [out.dx, out.dy, out.vx, out.vy] = [r.x, r.y, r.vx, r.vy];
      out.keeps = r.mode === "coast";
      out.easy = r.mode !== "coast" && Math.hypot(r.vx, r.vy) < EASE.jog;
      // (goes: after a score he is walking to a place, and turns to the
      // way he goes from his first step, with feet that step from the
      // first of it. He used to turn once he was going a yard and a half
      // a second, and set off backward or sideways with his feet
      // together.)
      out.goes = cheers && r.mode === "walk";
      // (act: how he is reacting, if he is, since: for how long, beat:
      // his place in the clapping, and own: which of OWN is his; low:
      // walking off with his head down; toward: [dx, dy] to the man he has
      // come to, whom he faces.)
      out.act = r.mode === "react" ? r.act : null;
      out.since = r.since || 0;
      out.beat = r.beat || 0;
      out.own = r.own || 0;
      out.low = !!r.low && r.mode === "walk";
      const hero = r.hero && r.mode === "react" ? recs.get(r.hero) : null;
      out.toward = hero ? [hero.sx + hero.x - r.sx - r.x, hero.sy + hero.y - r.sy - r.y] : null;
      return out;
    },
  };
}

// Before the snap. The simulation moves a defender at the line in steps,
// one each half second of the play clock (engine.js, the tell's lattice: a
// disguised man leaking to his real spot, or a realignment to a shift), and
// has him stand still between them. Drawn, he takes each step with his
// feet. He is kept where he was drawn, his body and each foot, and brought
// to his new spot over `takes` seconds, so that he is there just before
// the next step (a man with a way to go shuffles all the way, he doesn't
// dart and wait); at the snap he finishes the one he is on.
// - A step of `both` yards or more: the foot on the side he is going steps
//   out and the other follows (the first `lead` of a stride the one, the
//   last `lead` the other), in strides of no more than `stride` yards.
// - A shorter one (a man creeping to his spot, a sixth of a yard every
//   half second): one foot only, the one that is behind, so that his feet
//   go turn about, each once a second. Both tapping at every tick read as
//   a man with happy feet. A foot left behind when the steps stop is
//   brought up `settles` seconds later.
// A foot comes between `lifts[0]` and `lifts[1]` yards off the ground. A
// move of over `most` yards is not a step (a new snap, a cut), and one of
// under `least` is nothing.
// The simulation steps every man on the same tick. Drawn, each sets off up
// to `late` seconds after it, by his id, and always that long after: three
// men who start and stop on the same frame every half second are a drill.
// (`takes` and `late` together are under the half second between ticks.)
// A foot that is in the air when a step is cut short is down in `down`
// seconds.
const STEP = { takes: 0.42, most: 1.5, least: 0.02, both: 0.3, stride: 0.6, lead: 0.55, alone: [0.1, 0.9], lifts: [0.05, 0.11], settles: 0.8, late: 0.07, down: 0.08 };
// And the defense at the line sways across the field, as it always has:
// `far` yards either way on a sine of `pace` radians a second, each man by
// his id. It used to be in the simulation, where it put a man on a
// different spot with the moment the ball was snapped. It is the picture's
// now: it is made of his id and the picture's clock, never of a snap's
// dice, and nothing reads it back, so it can't touch play. It comes in
// over `comes` seconds as the offense sets at the line and goes over `goes`
// after the snap. A man on the move (one following a man in motion, from
// `still[0]` to `still[1]` yards a second) doesn't sway. It is his body
// that sways: his feet stay where they are.
const SWAY = { far: 0.12, pace: 1.7, comes: 0.5, goes: 0.3, still: [0.5, 1.5] };
// One of these for each picture. Each frame it gives, for a defender, how
// he is drawn against where the simulation has him, or nothing:
// { dx, dy: how far from there his body is (yards); feet: [left, right],
// each [x, y, up], how far from where his stance has it each foot is, over
// the ground and off it; swayed: [x, y], how much of dx, dy is the sway;
// lift: how far a hand on the ground comes off it (those three as a pose
// has them: of his size, at the size he is drawn); stepping: he is on a
// step }.
export function createBefore() {
  const recs = new Map();
  let play = null;
  let team = null;
  // When the offense set at the line (the picture's clock).
  let set = null;
  // A step begun: his body and his feet from where they are drawn (`back`:
  // how far the simulation has just moved him), `swings`: which feet go.
  const begin = (r, d, now, back, swings) => {
    r.bx -= back[0];
    r.by -= back[1];
    for (const f of r.at) {
      f.x0 = f.x - back[0];
      f.y0 = f.y - back[1];
      f.was = f.up;
    }
    [r.bx0, r.by0] = [r.bx, r.by];
    const far = Math.max(Math.hypot(r.bx, r.by), ...r.at.map((f, i) => (swings[i] ? Math.hypot(f.x0, f.y0) / 2 : 0)));
    // (A step that comes while he is on one, when two ticks are closer
    // than a step takes: he goes straight on with it, and a foot in the
    // air comes down from where it is.)
    [r.begun, r.t, r.takes, r.strides] = [now, now + (r.stepping ? 0 : r.late), STEP.takes, swings[0] && swings[1] ? Math.max(1, Math.ceil(far / STEP.stride - 1e-9)) : 1];
    r.swings = swings;
    // (The foot on the side he is going leads: his right if that is to
    // his right.)
    r.foot = -r.bx * Math.sin(d.facing) + r.by * Math.cos(d.facing) >= 0 ? 1 : 0;
  };
  return {
    // opts: { now: the picture's clock (seconds), cut: a cut to a new shot,
    // scale: the players' size, defense: the defending team's uniform or code }.
    update(state, opts) {
      const { now } = opts;
      const def = (opts.defense && typeof opts.defense === "object" ? opts.defense.team : opts.defense) || null;
      const presnap = state.phase === "presnap";
      if (state !== play || opts.cut || def !== team) {
        play = state;
        team = def;
        recs.clear();
        set = presnap && state.atLine ? -Infinity : null;
      }
      if (presnap) {
        if (!state.atLine) set = null;
        else if (set === null) set = now;
      }
      // How much of the sway there is before the snap, and how much of what
      // a man had when the ball was snapped there is after it.
      const comes = presnap && set !== null ? smooth(clamp((now - set) / SWAY.comes, 0, 1)) : 0;
      const stays = presnap ? 1 : 1 - smooth(clamp(state.t / SWAY.goes, 0, 1));
      for (const d of state.defense) {
        let r = recs.get(d.id);
        // (x, y: where the simulation had him; bx, by: how far from there
        // his body is, for his step; at: the same for each foot, against
        // where his stance has it.)
        if (!r) recs.set(d.id, (r = { x: d.x, y: d.y, bx: 0, by: 0, bx0: 0, by0: 0, at: [{ x: 0, y: 0, x0: 0, y0: 0, up: 0, was: 0 }, { x: 0, y: 0, x0: 0, y0: 0, up: 0, was: 0 }], t: now, begun: now, takes: 0, strides: 1, swings: [false, false], foot: 1, dx: 0, dy: 0, feet: [[0, 0, 0], [0, 0, 0]], swayed: [0, 0], sways: 0, lift: 0, stepping: false, tall: buildOf(d, def).h, late: ((hashId(d.id) % 8) / 7) * STEP.late }));
        // (A pose's yards are of his size.)
        const size = (opts.scale || 1) * r.tall;
        const far = Math.hypot(d.x - r.x, d.y - r.y);
        const still = Math.hypot(d.vx || 0, d.vy || 0) < 0.01;
        if (presnap && far > STEP.least && far <= STEP.most && still) {
          // A step: he stands still in the simulation, and is somewhere
          // else than he was.
          const back = [d.x - r.x, d.y - r.y];
          if (far >= STEP.both) begin(r, d, now, back, [true, true]);
          else {
            // (The foot that is behind, the way he is going; neither, the
            // one on that side.)
            const behind = (r.at[1].x - r.at[0].x) * back[0] + (r.at[1].y - r.at[0].y) * back[1];
            const lead = -back[0] * Math.sin(d.facing) + back[1] * Math.cos(d.facing) <= 0 ? 1 : 0;
            const i = Math.abs(behind) > 1e-6 ? (behind < 0 ? 1 : 0) : lead;
            begin(r, d, now, back, [i === 0, i === 1]);
          }
        } else if (far > STEP.most) {
          [r.bx, r.by, r.takes] = [0, 0, 0];
          for (const f of r.at) [f.x, f.y] = [0, 0];
        } else if (presnap && still && !r.stepping && now - r.t > STEP.settles + STEP.takes) {
          // (A foot left behind: he brings it up.)
          const i = Math.hypot(r.at[0].x, r.at[0].y) > Math.hypot(r.at[1].x, r.at[1].y) ? 0 : 1;
          if (Math.hypot(r.at[i].x, r.at[i].y) > 0.03) begin(r, d, now, [0, 0], [i === 0, i === 1]);
        }
        [r.x, r.y] = [d.x, d.y];
        const u = r.takes ? clamp((now - r.t) / r.takes, 0, 1) : 1;
        r.stepping = u < 1;
        // (After the snap his feet are his play's: a foot left behind is
        // forgotten once the step is done.)
        if (!presnap && !r.stepping) for (const f of r.at) [f.x0, f.y0] = [0, 0];
        [r.bx, r.by] = [r.bx0 * (1 - smooth(u)), r.by0 * (1 - smooth(u))];
        // Each foot: how far through its swing, and through all its swings.
        const one = r.swings[0] !== r.swings[1];
        const stride = Math.min(r.strides - 1, Math.floor(u * r.strides));
        const v = u * r.strides - stride;
        for (let i = 0; i < 2; i++) {
          const f = r.at[i];
          const a = !r.swings[i] ? 0 : one ? clamp((v - STEP.alone[0]) / (STEP.alone[1] - STEP.alone[0]), 0, 1) : i === r.foot ? clamp(v / STEP.lead, 0, 1) : clamp((v - 1 + STEP.lead) / STEP.lead, 0, 1);
          const k = r.swings[i] ? 1 - (stride + smooth(a)) / r.strides : 1;
          [f.x, f.y] = u < 1 || !r.swings[i] ? [f.x0 * k, f.y0 * k] : [0, 0];
          const up = clamp(STEP.lifts[0] + (Math.hypot(f.x0, f.y0) / r.strides) * 0.1, STEP.lifts[0], STEP.lifts[1]);
          f.up = Math.max(r.stepping && r.swings[i] ? up * Math.sin(Math.PI * a) : 0, f.was * (1 - clamp((now - r.begun) / STEP.down, 0, 1)));
          r.feet[i][2] = f.up / size;
        }
        if (presnap) r.sways = comes * (1 - smooth(clamp((Math.hypot(d.vx || 0, d.vy || 0) - SWAY.still[0]) / (SWAY.still[1] - SWAY.still[0]), 0, 1)));
        const sway = Math.sin(now * SWAY.pace + d.id.length) * SWAY.far * r.sways * stays;
        [r.dx, r.dy] = [r.bx + sway, r.by];
        r.swayed[0] = sway / size;
        // (Each foot against his body, which sways over it.)
        for (let i = 0; i < 2; i++) {
          r.feet[i][0] = (r.at[i].x - r.dx) / size;
          r.feet[i][1] = (r.at[i].y - r.dy) / size;
        }
        r.lift = r.stepping && !one ? (STEP.lifts[1] * Math.sin(Math.PI * u)) / size : 0;
      }
    },
    get(id) {
      const r = recs.get(id);
      return r && (r.stepping || r.dx || r.dy || r.feet[0][0] || r.feet[0][1] || r.feet[1][0] || r.feet[1][1]) ? r : null;
    },
  };
}
// His stance with his feet where createBefore has them (`led`), and a hand
// that is on the ground left where it is under his sway and off it as he
// steps. face: the way he is drawn facing.
const SET = { three: 1, lb: 1, db: 1 };
function planted(o, led, face) {
  const [c, s] = [Math.cos(face), Math.sin(face)];
  for (let i = 0; i < 2; i++) {
    const [x, y, up] = led.feet[i];
    o.feet[i][0] += x * c + y * s;
    o.feet[i][1] += x * s - y * c;
    o.feet[i][2] += up;
  }
  for (const h of o.hands) {
    if (h[2] > 0.2) continue;
    h[0] -= led.swayed[0] * c + led.swayed[1] * s;
    h[1] -= led.swayed[0] * s - led.swayed[1] * c;
    h[2] += led.lift;
  }
  // (A foot that is stepping keeps up with where it is asked to be, and is
  // his own: steps, for captured.js.)
  if (led.stepping) o.limbRate = 60;
  o.steps = led.stepping;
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
function wantFace(p, state, was, replay) {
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
  const man = squaresTo(p, state, replay);
  if (onTheWay(p, man)) return (p.vy || 0) > -0.3 * Math.hypot(p.vx, p.vy) ? Math.atan2(p.vy, p.vx) : was;
  if (man) {
    const d = Math.hypot(man.x - p.x, man.y - p.y);
    // (A free rusher by him he turns to wherever he is; the man he has,
    // not once that man is behind him.)
    if (man.free || (d < 7 && man.y > p.y - 1.5)) return Math.atan2(man.y - p.y, man.x - p.x);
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

function manJitter(seed, slot) {
  let x = (seed + Math.imul(slot + 1, 0x9e3779b1)) | 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x ^= x >>> 16;
  return ((x >>> 0) / 0xffffffff) * 2 - 1;
}

function pair(side, a, b) {
  return side > 0 ? [b, a] : [a, b];
}

function twistHands(o) {
  if (!o.twist) return;
  const c = Math.cos(o.twist);
  const s = Math.sin(o.twist);
  for (const h of o.hands) {
    const f = h[0] - o.pelvisF;
    h[0] = o.pelvisF + f * c + h[1] * s;
    h[1] = -f * s + h[1] * c;
  }
}

// Out of a lineman's stance at the snap: the center moves on the snap itself
// and the other linemen start one to three frames apart, by id.
// Over the next `over` seconds their rise eases in from slow to full rate
// instead of snapping upright on frame two, and `tail` carries the crouch
// and limb blend cleanly into full stride.
const SNAP_RISE = { over: 0.22, tail: 0.14, lift: 0.14, liftOver: 0.2, step: 1 / 60 };
function snapDelay(p, seed) {
  if (p.pos === "OL" || p.pos === "TE") return p.label === "C" ? 0 : (1 + ((seed >>> 3) % 3)) * SNAP_RISE.step;
  if (p.pos === "DL" || p.pos === "EDGE") return (1 + ((seed >>> 2) % 3)) * SNAP_RISE.step;
  return 0;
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
  // Small man-to-man differences seeded from his id.
  const j0 = manJitter(seed, 0);
  const j1 = manJitter(seed, 1);
  const j2 = manJitter(seed, 2);
  const j3 = manJitter(seed, 3);
  // Which side of his own body is toward the ball (-1 left, +1 right).
  const inSide = p.side === "O" ? (p.x < state.ballX ? 1 : -1) : p.x < state.ballX ? -1 : 1;
  const out = -inSide;
  const qbUnder = !!(state.qb && state.qb.y > state.los - 2.2);

  if (isQb && qbUnder) {
    // Under center: hinged behind the center, hands pressed forward, eyes up.
    o.kind = "qbUnder";
    o.pelvisF = -0.14;
    o.pelvisZ = 0.84 + j0 * 0.01;
    o.pitch = 0.64 + j1 * 0.03;
    o.headPitch = -0.54;
    o.feet = [[0.04, -0.2, A], [-0.06, 0.2, A]];
    o.hands = [[0.38, -0.04, 0.74], [0.38, 0.04, 0.72]];
    o.grip = "both";
    return;
  }
  if (isQb) {
    // Shotgun: nearly upright, light stagger, hands relaxed and ready at waist height.
    o.kind = "qbGun";
    o.pelvisF = -0.01;
    o.pelvisZ = 0.97 + j0 * 0.01;
    o.pitch = 0.11 + j1 * 0.025;
    o.headPitch = -0.06;
    o.feet = [[0.06, -0.17, A], [-0.06, 0.17, A]];
    o.hands = [[0.24, -0.13, 0.97], [0.24, 0.13, 0.97]];
    o.grip = "both";
    return;
  }
  if (p.pos === "OL") {
    if (p.label === "C") {
      // Center: wide straddle over the ball, flat back, snapping hand on ball, off hand on thigh.
      o.kind = "three";
      o.pelvisF = -0.22;
      o.pelvisZ = 0.63 + j0 * 0.008;
      o.pitch = 1.44 + j1 * 0.025;
      o.headPitch = -1.06;
      o.feet = [[-0.24 + j2 * 0.02, -0.29, A], [-0.31 + j3 * 0.02, 0.29, A]];
      o.hands = [[0.18, -0.21, 0.42], [0.34, 0.09, 0.13]];
      return;
    }
    if (p.label === "LT" || p.label === "RT") {
      // Tackle: high staggered two-point stance, outside foot back, hands on thighs.
      o.kind = "two";
      o.pelvisF = -0.14;
      o.pelvisZ = 0.81 + j0 * 0.015;
      o.pitch = 0.82 + j1 * 0.04;
      o.headPitch = -0.64;
      o.feet = pair(inSide, [0.08 + j2 * 0.02, inSide * (0.23 + j3 * 0.015), A], [-0.28 + j3 * 0.025, out * (0.24 + j2 * 0.015), A]);
      o.hands = pair(inSide, [0.19, inSide * 0.22, 0.62 + j1 * 0.015], [0.11, out * 0.24, 0.61 + j0 * 0.015]);
      return;
    }
    // Guard: low wide three-point stance, flat back, outside hand planted on turf.
    o.kind = "three";
    o.pelvisF = -0.25;
    o.pelvisZ = 0.635 + j0 * 0.008;
    o.pitch = 1.42 + j1 * 0.025;
    o.headPitch = -1.05;
    o.feet = pair(inSide, [-0.18 + j2 * 0.02, inSide * (0.26 + j3 * 0.015), A], [-0.36 + j3 * 0.02, out * (0.27 + j2 * 0.015), A]);
    o.hands = pair(out, [0.31 + j2 * 0.015, out * 0.22, 0.11], [0.18, inSide * 0.21, 0.42 + j1 * 0.015]);
    return;
  }
  if ((p.pos === "RB" || p.pos === "FB") && Math.abs(p.x - state.ballX) <= 3.5) {
    if (p.pos === "FB" && qbUnder && Math.abs(p.x - state.ballX) < 0.6) {
      // I-form fullback: three-point power stance, flat back, right hand down.
      o.kind = "three";
      o.pelvisF = -0.22;
      o.pelvisZ = 0.635 + j0 * 0.008;
      o.pitch = 1.41 + j1 * 0.025;
      o.headPitch = -1.04;
      o.feet = [[-0.18 + j2 * 0.02, -0.21, A], [-0.36 + j3 * 0.02, 0.21, A]];
      o.hands = [[0.2, -0.19, 0.42], [0.33, 0.17, 0.11]];
      return;
    }
    o.kind = "rb";
    if (p.pos === "FB") {
      // Gun-split or offset fullback: low coiled two-point.
      o.pelvisF = -0.1;
      o.pelvisZ = 0.83 + j0 * 0.015;
      o.pitch = 0.62 + j1 * 0.04;
      o.headPitch = -0.48;
      o.feet = [[-0.04 + j2 * 0.02, -0.25, A], [0.04 + j3 * 0.02, 0.25, A]];
      o.hands = [[0.18, -0.22, 0.67], [0.18, 0.22, 0.67]];
    } else if (p.y <= state.los - 6) {
      // Deep singleback / tailback: taller relaxed two-point.
      o.pelvisF = -0.06;
      o.pelvisZ = 0.9 + j0 * 0.015;
      o.pitch = 0.36 + j1 * 0.04;
      o.headPitch = -0.26;
      o.feet = [[0.05 + j2 * 0.02, -0.21, A], [-0.05 + j3 * 0.02, 0.21, A]];
      o.hands = [[0.16, -0.23, 0.82], [0.16, 0.23, 0.82]];
    } else {
      // Shotgun offset back: wide balanced two-point.
      o.pelvisF = -0.08;
      o.pelvisZ = 0.86 + j0 * 0.015;
      o.pitch = 0.5 + j1 * 0.04;
      o.headPitch = -0.38;
      o.feet = [[0.04 + j2 * 0.02, -0.25, A], [-0.04 + j3 * 0.02, 0.25, A]];
      o.hands = [[0.17, -0.23, 0.74], [0.17, 0.23, 0.74]];
    }
    return;
  }
  if (p.pos === "TE") {
    const dx = Math.abs(p.x - state.ballX);
    if (dx < 4.5 && p.y > state.los - 1) {
      if (qbUnder) {
        // Inline TE under center: three-point stance, flat back, outside hand down.
        o.kind = "three";
        o.pelvisF = -0.23;
        o.pelvisZ = 0.635 + j0 * 0.008;
        o.pitch = 1.41 + j1 * 0.025;
        o.headPitch = -1.04;
        o.feet = pair(inSide, [-0.16 + j2 * 0.02, inSide * 0.23, A], [-0.36 + j3 * 0.02, out * 0.24, A]);
        o.hands = pair(out, [0.32, out * 0.2, 0.11], [0.19, inSide * 0.2, 0.42]);
        return;
      }
      // Inline TE in shotgun: coiled two-point crouch next to the tackle.
      o.kind = "two";
      o.pelvisF = -0.12;
      o.pelvisZ = 0.82 + j0 * 0.015;
      o.pitch = 0.8 + j1 * 0.04;
      o.headPitch = -0.62;
      o.feet = pair(inSide, [0.1 + j2 * 0.02, inSide * 0.22, A], [-0.26 + j3 * 0.02, out * 0.23, A]);
      o.hands = pair(inSide, [0.19, inSide * 0.22, 0.65], [0.11, out * 0.23, 0.65]);
      return;
    }
    if (dx < 6) {
      // Detached / wing TE: coiled two-point crouch off the ball.
      o.kind = "two";
      o.pelvisF = -0.1;
      o.pelvisZ = 0.84 + j0 * 0.015;
      o.pitch = 0.72 + j1 * 0.04;
      o.headPitch = -0.56;
      o.feet = pair(inSide, [0.12 + j2 * 0.02, inSide * 0.21, A], [-0.22 + j3 * 0.02, out * 0.22, A]);
      o.hands = pair(inSide, [0.19, inSide * 0.22, 0.69], [0.11, out * 0.23, 0.69]);
      return;
    }
    // Split / slot / bunch TE: upright staggered receiver stance.
    o.kind = "wr";
    o.pelvisF = -0.02;
    o.pelvisZ = 0.91 + j0 * 0.015;
    o.pitch = 0.4 + j1 * 0.04;
    o.headPitch = -0.3;
    o.headYaw = inSide * (0.28 + j2 * 0.06);
    o.feet = pair(inSide, [0.22 + j2 * 0.02, inSide * 0.14, A], [-0.22 + j3 * 0.02, out * 0.15, A]);
    o.hands = pair(inSide, [0.24, inSide * 0.22, 0.88], [0.06, out * 0.25, 0.9]);
    return;
  }
  if (p.side === "O") {
    // Wide receiver: sprinter's stagger, inside foot forward, eyes inside on the ball.
    o.kind = "wr";
    const onBall = p.y > state.los - 1;
    if (onBall) {
      o.pelvisF = 0.04;
      o.pelvisZ = 0.87 + j0 * 0.018;
      o.pitch = 0.56 + j1 * 0.05;
      o.headPitch = -0.44;
      o.headYaw = inSide * (0.48 + j2 * 0.07);
      o.feet = pair(inSide, [0.3 + j2 * 0.025, inSide * 0.11, A], [-0.32 + j3 * 0.025, out * 0.12, A]);
      o.hands = pair(inSide, [0.31, inSide * 0.2, 0.84 + j1 * 0.02], [0.06, out * 0.25, 0.88 + j0 * 0.02]);
    } else {
      o.pelvisF = 0.01;
      o.pelvisZ = 0.92 + j0 * 0.018;
      o.pitch = 0.36 + j1 * 0.05;
      o.headPitch = -0.26;
      o.headYaw = inSide * (0.3 + j2 * 0.06);
      o.feet = pair(inSide, [0.23 + j2 * 0.02, inSide * 0.12, A], [-0.22 + j3 * 0.02, out * 0.13, A]);
      o.hands = pair(inSide, [0.24, inSide * 0.21, 0.89 + j1 * 0.02], [0.06, out * 0.25, 0.92 + j0 * 0.02]);
    }
    return;
  }
  if (p.pos === "DL") {
    const nose = p.role === "RDT" || Math.abs(p.x - state.ballX) < 1.6;
    o.kind = "three";
    o.pelvisF = -0.24;
    o.pelvisZ = 0.625 + j0 * 0.008;
    if (nose) {
      // Nose tackle: four-point bear stance, flat coiled back, both hands planted on turf.
      o.pitch = 1.45 + j1 * 0.025;
      o.headPitch = -1.08;
      o.feet = [[-0.31 + j2 * 0.02, -0.26, A], [-0.34 + j3 * 0.02, 0.26, A]];
      o.hands = [[0.33 + j2 * 0.015, -0.22, 0.1], [0.33 + j3 * 0.015, 0.22, 0.1]];
    } else {
      // 3-tech defensive tackle: heavy low three-point, outside hand down.
      o.pitch = 1.43 + j1 * 0.025;
      o.headPitch = -1.06;
      o.feet = pair(inSide, [-0.22 + j2 * 0.02, inSide * 0.24, A], [-0.4 + j3 * 0.02, out * 0.26, A]);
      o.hands = pair(out, [0.33 + j2 * 0.015, out * 0.21, 0.1], [0.22, inSide * 0.22, 0.44 + j1 * 0.015]);
    }
    return;
  }
  if (p.pos === "EDGE") {
    const onLine = Math.abs(p.y - state.los) < 1.6;
    let handDown = false;
    if (onLine) {
      const teL = state.offense.some((q) => q.pos === "TE" && q.x < state.ballX && Math.abs(q.x - state.ballX) < 4.5 && q.y > state.los - 1);
      const teR = state.offense.some((q) => q.pos === "TE" && q.x > state.ballX && Math.abs(q.x - state.ballX) < 4.5 && q.y > state.los - 1);
      const myTe = p.x < state.ballX ? teL : teR;
      handDown = teL && teR ? true : teL || teR ? !myTe : p.role === "RE";
    }
    if (handDown) {
      // Wide three-point edge: hips loaded high, inside hand planted on turf.
      o.kind = "three";
      o.pelvisF = -0.21;
      o.pelvisZ = 0.635 + j0 * 0.008;
      o.pitch = 1.45 + j1 * 0.025;
      o.headPitch = -1.1;
      o.headYaw = inSide * (0.16 + j2 * 0.05);
      o.feet = pair(inSide, [-0.14 + j2 * 0.02, inSide * 0.22, A], [-0.44 + j3 * 0.02, out * 0.24, A]);
      o.hands = pair(inSide, [0.34 + j2 * 0.015, inSide * 0.2, 0.1], [0.21, out * 0.22, 0.45 + j1 * 0.015]);
    } else {
      // Stand-up two-point edge stalk: coiled crouch, inside foot forward, wide loose arms.
      o.kind = "lb";
      o.pelvisF = -0.06;
      o.pelvisZ = 0.85 + j0 * 0.018;
      o.pitch = 0.66 + j1 * 0.04;
      o.headPitch = -0.52;
      o.twist = -inSide * (0.18 + j2 * 0.05);
      o.headYaw = inSide * (0.14 + j3 * 0.05);
      o.feet = pair(inSide, [0.24 + j2 * 0.02, inSide * 0.19, A], [-0.28 + j3 * 0.02, out * 0.21, A]);
      o.hands = pair(inSide, [0.27, inSide * 0.28, 0.72 + j1 * 0.02], [0.12, out * 0.31, 0.76 + j0 * 0.02]);
      twistHands(o);
    }
    return;
  }
  if (p.pos === "LB") {
    o.kind = "lb";
    if (Math.abs(p.y - state.los) < 2.5) {
      // Mugged A-gap linebacker: standing tall and square over the gap.
      o.pelvisF = -0.03;
      o.pelvisZ = 0.95 + j0 * 0.015;
      o.pitch = 0.24 + j1 * 0.04;
      o.headPitch = -0.18;
      o.feet = [[-0.02 + j2 * 0.02, -0.23, A], [0.02 + j3 * 0.02, 0.23, A]];
      o.hands = [[0.18, -0.29, 0.94 + j1 * 0.015], [0.18, 0.29, 0.94 + j0 * 0.015]];
    } else {
      // Off-ball linebacker: upright, wide feet, loose arms hanging off the thighs.
      o.pelvisF = -0.04;
      o.pelvisZ = 0.93 + j0 * 0.015;
      o.pitch = 0.3 + j1 * 0.04;
      o.headPitch = -0.22;
      o.feet = [[-0.03 + j2 * 0.025, -(0.27 + j3 * 0.015), A], [0.03 + j3 * 0.025, 0.27 + j2 * 0.015, A]];
      o.hands = [[0.16, -0.32, 0.89 + j1 * 0.018], [0.16, 0.32, 0.89 + j0 * 0.018]];
    }
    return;
  }
  // Defensive backs: press or off corners, deep upright or box safeties.
  o.kind = "db";
  const depth = p.y - state.los;
  if (p.pos === "S" && p.role !== "DIME") {
    if (depth >= 10) {
      // Deep shell safety: nearly straight upright, arms hanging freely at sides.
      o.pelvisF = 0;
      o.pelvisZ = 0.98 + j0 * 0.01;
      o.pitch = 0.12 + j1 * 0.03;
      o.headPitch = -0.08;
      if (Math.abs(p.x - state.ballX) > 4) o.twist = -inSide * (0.12 + j2 * 0.04);
      o.feet = [[0.04 + j2 * 0.02, -0.17, A], [-0.04 + j3 * 0.02, 0.17, A]];
      o.hands = [[0.12, -0.28, 0.95 + j1 * 0.015], [0.12, 0.28, 0.95 + j0 * 0.015]];
      twistHands(o);
    } else {
      // Box or walked-down safety: athletic upright flex, slightly wider base.
      o.pelvisF = -0.04;
      o.pelvisZ = 0.94 + j0 * 0.015;
      o.pitch = 0.28 + j1 * 0.04;
      o.headPitch = -0.2;
      if (Math.abs(p.x - state.ballX) > 4) {
        o.twist = -inSide * (0.18 + j2 * 0.05);
        o.headYaw = inSide * (0.1 + j3 * 0.04);
      }
      o.feet = [[0.08 + j2 * 0.02, -0.21, A], [-0.08 + j3 * 0.02, 0.21, A]];
      o.hands = [[0.16, -0.29, 0.89 + j1 * 0.015], [0.16, 0.29, 0.89 + j0 * 0.015]];
      twistHands(o);
    }
    return;
  }
  if (depth < 2.8) {
    // Press or trail corner: narrow-moderate coiled stance, hands low and ready.
    o.pelvisF = -0.05;
    o.pelvisZ = 0.91 + j0 * 0.015;
    o.pitch = 0.34 + j1 * 0.04;
    o.headPitch = -0.26;
    o.feet = pair(inSide, [0.12 + j2 * 0.02, inSide * 0.16, A], [-0.14 + j3 * 0.02, out * 0.17, A]);
    o.hands = [[0.2, -0.23, 0.87 + j1 * 0.015], [0.2, 0.23, 0.87 + j0 * 0.015]];
  } else {
    // Off corner or slot defender: nearly upright, open-hipped inward toward the ball.
    o.pelvisF = -0.02;
    o.pelvisZ = 0.95 + j0 * 0.015;
    o.pitch = 0.22 + j1 * 0.04;
    o.headPitch = -0.16;
    o.twist = -inSide * (0.62 + j2 * 0.07);
    o.headYaw = inSide * (0.34 + j3 * 0.06);
    o.feet = pair(out, [0.2 + j2 * 0.02, out * 0.16, A], [-0.22 + j3 * 0.02, inSide * 0.17, A]);
    o.hands = [[0.14, -0.27, 0.92 + j1 * 0.015], [0.14, 0.27, 0.92 + j0 * 0.015]];
    twistHands(o);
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
  o.rise = 1;

  // On the ground: cut blocks, broken tackles, and the end of the play.
  // (A man who went down at the whistle gets up again: see upTimes.)
  const going = ctx.fallers && ctx.fallers.has(p.id) && !r.up;
  // (A replay that doesn't say what it is showing leaves the players as
  // the play ended; who ended it on the ground is up and playing there. The
  // teach tape puts back who was down at each step.)
  // (After the whistle a man knocked down in the play gets up: the
  // simulation has stopped, and would leave him on his knees.)
  // (Not a blocker whose man has just beaten him and is going by: the
  // simulation stops him a moment, and he is on his feet. BY.)
  const beatBy = p.side === "O" ? beatenBy(p, state, ctx.replay, false, ctx.lead || 0) : null;
  const floored = p.down > 0 && !beatBy && (!ctx.replay || !!state.tape) && !(phase === "dead" && !ctx.replay && (ctx.deadFor || 0) > LETS_GO + (hashId(p.id) % 4) * 0.1);
  if (floored || going) {
    const k = floored ? 1 : smooth(clamp((ctx.deadFor - 0.02) * 2.9, 0, 1));
    const sacked = going && isQb && state.result && state.result.kind === "sack";
    // (A quarterback who slides goes down feet first, by himself.)
    const slid = going && isQb && slides(state);
    const hitter = going && p.side !== (state.carrier ? state.byId[state.carrier].side : "O") && !sacked;
    const plan = going && !floored ? tacklePlan(state, ctx.fallers) : null;
    o.kind = "down";
    // Why he is on the ground, for the recorded falls (captured.js).
    o.role = floored ? "floored" : sacked ? "sacked" : slid ? "slid" : hitter ? "tackler" : "tackled";
    // The man hit lands on his back when he is hit from in front (a sacked
    // quarterback with nobody on him, always; one who slides, as he means
    // to); the tackler has the tackle's plan, to wrap him by.
    o.back = !floored && (plan && plan.carrier === p.id ? plan.back : sacked || slid);
    o.wrap = plan && plan.tackler === p.id ? plan : null;
    o.fall = (o.back ? -1 : 1) * 1.47 * k;
    o.pelvisZ = 0.97;
    o.pitch = o.back ? -0.1 : 0.2 + 0.25 * k;
    o.feet = [[-0.08, -0.15, A], [-0.14, 0.15, A]];
    // The tackler wraps him up; the man going down gets his hands out.
    o.hands = hitter ? [[0.5, -0.1, 1.02], [0.5, 0.1, 1.02]] : o.back ? [[0.2, -0.34, 1.3], [0.2, 0.34, 1.3]] : [[0.42, -0.2, 1.38 - 0.5 * k], [0.36, 0.14, 1.2]];
    o.rate = 30;
    o.limbRate = 24;
    if (!going || floored) return o;
    // Getting up: back the way he went down, over the time it takes.
    // (The player the camera sits in doesn't get up by the clock: from his
    // own helmet that carries the picture up through the men standing over
    // him. He gets up once they have gone, slowly: captured.js, SLOW_RISE.
    // With the takes not to be had he stays down.)
    const t = upTimes(o, p.id, ctx.eyes === p.id);
    const g = smooth(clamp((ctx.deadFor - t.rise) / (t.up - t.rise), 0, 1));
    o.fall *= 1 - g;
    o.pitch += (0.12 - o.pitch) * g;
    if (ctx.deadFor < t.up) return o;
    // On his feet again: he stands, and goes where the picture takes him.
    r.up = true;
    return target(p, ctx, r, now);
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
  const riseLag = phase === "live" && r.stanced ? snapDelay(p, seed) : -1;
  if (riseLag >= 0 && state.t <= riseLag + 1e-6) {
    stance(o, p, state, false, isQb, seed);
    o.rate = 7;
    o.limbRate = 8;
    o.rise = 0;
    return o;
  }

  // At the whistle a man comes to a stand in under half a second (the
  // simulation leaves him the speed he had); one the picture runs on keeps
  // the speed he is drawn at.
  const speed = phase === "dead" && !ctx.replay && !r.on ? r.sp * Math.max(0, 1 - (ctx.deadFor || 0) * 2.2) : r.sp;
  const n = stride(o, r, speed);
  o.rate = 12;
  o.limbRate = 12 + 22 * smooth(clamp((n - 0.06) / 0.25, 0, 1));
  if (presnap) return o;
  // After the whistle the play is over. A man the picture has slowing down
  // and walking back lets go of what he was doing (his block, his rush, his
  // coverage) and is a man running out his steps, standing, or walking.
  // The man with the ball keeps it under his arm.
  const over = phase === "dead" && !ctx.replay && r.on && (ctx.deadFor || 0) > LETS_GO;
  const took = over && wonBy(state) === "D" ? takerOf(state) : null;
  // After a touchdown or a takeaway he may be reacting: arms up, clapping,
  // a hand to his head (the recorded takes, in captured.js). So may the
  // man with the ball, who has it in his hand.
  if (over && r.act) {
    o.kind = r.act;
    o.since = r.since;
    o.rate = 8;
    // (Posed, for when the takes can't be had: both arms up, his hands
    // together in front of him, a hand to his head.)
    o.limbRate = 7;
    if (CHEERS[r.act]) {
      // (Made here either way; beat: where the recorded man they are worn
      // on is in his clapping.)
      o.beat = r.beat;
      // (The man with the ball pumps the fist that is free: it is in his
      // right hand.)
      const hasBall = took ? took === p : state.carrier === p.id;
      cheer(o, r.act, r.since, hasBall ? 0 : seed & 1, OWN[r.mine % OWN.length], hasBall);
    } else if (r.act === "celebrate") {
      o.hands = [[0.1, -0.36, 2.0], [0.1, 0.36, 2.0]];
      o.headPitch = -0.1;
    } else if (r.act === "clap") o.hands = [[0.3, -0.05, 1.3], [0.3, 0.05, 1.3]];
    else {
      o.hands = [[0.12, -0.12, 1.72], [0.06, 0.3, 0.98]];
      o.headPitch = 0.4;
    }
    return o;
  }
  const hasBall = took ? took === p : state.carrier === p.id || (isQb && !state.carrier && ball.state === "held");
  if (over && !hasBall) {
    o.kind = n > 0.05 ? "run" : "stand";
    o.rate = 8;
    // (Walking off after the other side has scored: his head is down. It
    // comes up as he quickens: it hangs at a walk, and a man jogging off
    // has it up. captured.js, BOWS.)
    if (r.low) {
      const hangs = 1 - smooth(clamp((speed - HANGS[0]) / (HANGS[1] - HANGS[0]), 0, 1));
      o.low = true;
      o.headPitch = 0.45 * hangs;
      o.pitch += 0.08 * hangs;
    }
    return o;
  }

  // What keeps a set man alive (feet in the pocket, the drive of a block)
  // runs on the play's clock on the tape: half speed, and still when the
  // tape holds on a caption.
  const beat = state.tape ? state.t + (ctx.lead || 0) : now;
  const ti = state.throwInfo;
  const since = ti && isQb ? state.t - ti.t : 99;
  const holding = !took && isQb && !state.carrier && ball.state === "held";
  const carrying = took ? took === p : state.carrier === p.id || holding;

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
  } else if (holding && !state.qbRunner && !over) {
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
      // (A camera carried above his eyes takes the ball up with it, `ctx.eyesUp`
      // yards: left where it was, it and his hands went out of the bottom
      // of the picture, and he looked to be holding nothing.)
      const bz = ez + clamp(ctx.eyesUp || 0, 0, HELMET.up) - HELMET.down - low;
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
      // A defender at the catch point gets a hand up: his right, the one
      // he carries the ball in if he takes it. reach: how far up it is, 0
      // to 1. captured.js puts that arm of the pose on whatever he is
      // made of: running, his stride's arms were over it, and it never
      // showed.
      const k = smooth(clamp(1 - tta / 0.3, 0, 1));
      const bz = clamp(ball.z || 1.5, 0.8, 2.6);
      o.hands[1] = [o.hands[1][0] + (Math.max(0.1, bf) * 0.55 - o.hands[1][0]) * k, o.hands[1][1] + (br * 0.5 + 0.1 - o.hands[1][1]) * k, o.hands[1][2] + (bz - o.hands[1][2]) * k];
      o.headPitch = -0.2 * k;
      o.reach = k;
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
    const leads = !running && leading(p, state);
    const blocks = running ? drives : leads ? phase !== "dead" && !!blockMan(p, state) : selling(p, state) || (!takingIt(p, state) && (p.status === "blocking" || p.pos === "OL") && protecting(p, state) && !onTheWay(p, blockMan(p, state)));
    if (blocks) {
      // Pass set: wide base, hips down, hands inside on the man he has. A
      // run block comes forward instead of sitting back.
      o.kind = "block";
      // (sets: sitting back in his set, not driving a man on a run.
      // captured.js keeps him at its height whatever legs he is on.
      // strides: not in protection, out in front of a screen or the run
      // after a catch, or run-blocking before the ball is handed on (a
      // called run, an option, a run-pass option); captured.js lets his
      // stride have his legs once he is going faster than a man steps.)
      o.sets = !drives;
      o.strides = leads || (!running && !!state.runBlocking && !selling(p, state));
      o.pelvisF = drives ? 0.02 : -0.1;
      o.pelvisZ = Math.min(o.pelvisZ, 0.85);
      o.pitch = drives ? 0.46 : 0.34;
      o.headPitch = -0.2;
      o.twist = 0;
      if (n < 0.1) o.feet = [[0.12, -0.24, A], [-0.16, 0.24, A]];
      const man = drives ? blockMan(p, state) : squaresTo(p, state, ctx.replay);
      // (beaten: the man going by him, and gives: how far to the other
      // side he is drawn, for the picture's easing apart; givesAll, how
      // far once his man has stepped, for where he steps aside to.)
      if (beatBy) [o.beaten, o.gives, o.givesAll] = [beatBy.id, givesWay(state, beatBy, false, ctx.replay, false, ctx.lead || 0), givesWay(state, beatBy, true, ctx.replay, false, ctx.lead || 0)];
      // (pivots: turning to a man who has got by. He turns no faster
      // than a lineman steps round, and his feet step: captured.js.)
      o.pivots = !!(man && man.free);
      // (His shoulders may be turned to the man ahead of his hips: he
      // reaches from them.)
      const [mf, mr] = man ? toBody(p, man.x, man.y, face + overShoulder(r.look, r.chest ?? null)[0]) : [9, 0];
      const md = Math.hypot(mf, mr);
      const locked = !!(man && !man.free && (drives || leads || (p.block && p.block.engaged) || state.tape));
      const strikeFar = !man || man.free ? 1.25 : locked || p.vy > 0.5 ? 1.55 : 1.25;
      const frontMin = locked ? 0.15 : 0.22;
      if (man && !o.beaten && md < strikeFar && mf > frontMin) {
        const drive = 0.03 * Math.sin(beat * 7 + (seed % 5));
        const punch = 0.34 + 0.1 * smooth(clamp((1.55 - md) / 0.5, 0, 1));
        o.pitch = (drives ? 0.5 : 0.42) + drive;
        reachFor(o, mf, mr, 1.26, punch + drive, 0.13);
        o.engaged = true;
        o.handTarget = { id: man.id, role: drives ? "runBlock" : "block" };
      } else o.hands = [[0.34, -0.18, 1.16], [0.34, 0.18, 1.16]];
      if (r.jolt && r.jolt.role === "block" && !o.beaten) {
        const u = joltCurve(r.jolt.t, JOLT.rise, JOLT.blockFall) * r.jolt.amp;
        if (u > 1e-4) {
          o.pitch -= JOLT.blockPitch * u;
          o.pelvisF -= JOLT.blockPelvisF * u;
          o.pelvisZ -= JOLT.blockPelvisZ * u;
          o.headPitch -= JOLT.blockHead * u;
        }
      }
    } else if (fights) {
      // Taking on a run block: low, hands on the blocker, eyes for the ball.
      const [mf, mr] = toBody(p, fights.x, fights.y, face);
      const md = Math.hypot(mf, mr);
      const c = state.byId[state.carrier];
      o.kind = "rush";
      o.pelvisZ = Math.min(o.pelvisZ, 0.88);
      o.pitch = Math.max(o.pitch, 0.42);
      o.headPitch = -0.25;
      if (md < 1.4 && mf > 0.15) {
        const punch = 0.36 + 0.14 * smooth(clamp((1.35 - md) / 0.3, 0, 1));
        reachFor(o, mf, mr, 1.24, punch, 0.13);
        o.engaged = true;
        o.handTarget = { id: fights.id, role: "fight" };
      } else o.hands = [[0.34, -0.18, 1.16], [0.34, 0.18, 1.16]];
      if (c) o.headYaw = clamp(-angleDiff(Math.atan2(c.y - p.y, c.x - p.x), face), -1, 1);
    } else if (playOn && p.rush) {
      // The rush: low and forward, hands on the blocker, then sprinting free
      // until within tackle-strike distance of the quarterback.
      o.kind = "rush";
      // (freed: he has beaten his man, for the picture's easing apart; and
      // going by him he turns his near shoulder through the gap. BY.)
      o.freed = freed(state, p, ctx.replay, false, ctx.lead || 0);
      if (phase === "air") {
        const airShed = shedOf(state, p, ctx.replay);
        if (airShed) {
          o.airFree = true;
          o.airBeat = airShed.b;
        }
      }
      if (o.freed && o.freed.by) o.twist = (BY.rips * (o.freed.by[1] * o.freed.to[0] - o.freed.by[0] * o.freed.to[1])) / BY.far;
      // In air, when a won rusher is close to the blocker he beat (and not
      // closer to a crowding third player), let him rise out of his low
      // pass-rush crouch so his helmet does not jut forward into his blocker.
      let airRise = false;
      if (o.airFree && o.airBeat) {
        const beatB = state.byId && state.byId[o.airBeat];
        const rawRB = beatB ? Math.hypot(p.x - beatB.x, p.y - beatB.y) : 9;
        if (rawRB < 1.05) {
          let minRaw3 = 9;
          for (const q of state.offense) {
            if (q === beatB || q.down > 0) continue;
            const d3 = Math.hypot(p.x - q.x, p.y - q.y);
            if (d3 < minRaw3) minRaw3 = d3;
          }
          for (const q of state.defense) {
            if (q === p || q.down > 0) continue;
            const d3 = Math.hypot(p.x - q.x, p.y - q.y);
            if (d3 < minRaw3) minRaw3 = d3;
          }
          airRise = minRaw3 >= 0.55 && rawRB < minRaw3;
        }
      }
      if (!airRise) {
        o.pelvisZ = Math.min(o.pelvisZ, 0.88);
        o.pitch = Math.max(o.pitch, 0.5);
        o.headPitch = -0.3;
      }
      const free = p.rush.phase === "free" || !!o.freed;
      // (The tape doesn't keep who had him: it is the blocker on him.)
      const man = free ? null : p.rush.blockerId ? state.byId[p.rush.blockerId] : state.tape ? nearestFoe(p, state, 1.5, LINE_OR_BACK) : null;
      const [mf, mr] = man ? toBody(p, man.x, man.y, face) : [9, 0];
      const md = Math.hypot(mf, mr);
      const [qf, qr] = toBody(p, state.qb.x, state.qb.y, face);
      const qd = Math.hypot(qf, qr);
      const locked = p.rush.phase === "engaged" || !!state.tape;
      if (man && md < (locked ? 1.65 : 1.25) && mf > (locked ? 0.15 : 0.22)) {
        const punch = 0.34 + 0.16 * smooth(clamp((1.45 - md) / 0.4, 0, 1));
        reachFor(o, mf, mr, 1.24, punch, 0.13);
        o.engaged = true;
        o.handTarget = { id: man.id, role: "rush" };
      } else if (qd < 1.8 && qf > 0.25) {
        const qReach = 0.36 + 0.22 * smooth(clamp((1.8 - qd) / 0.75, 0, 1));
        reachFor(o, qf, qr, 1.42, qReach, 0.19);
        o.handTarget = { id: state.qb.id, role: "sackReach" };
      } else if (n <= 0.08) o.hands = [[0.34, -0.18, 1.16], [0.34, 0.18, 1.16]];
      else {
        // Carry the upright run arm-swing forward and down with the low rush
        // lean (pitch >= 0.5, pelvisZ <= 0.88) so drawn fallback rushers pump
        // tucked beside their ribs instead of colliding with their shoulders.
        const df = Math.max(0, Math.sin(o.pitch) - 0.22) * 0.56;
        const dz = Math.min(0, (o.pelvisZ - 0.94) - (1 - Math.cos(o.pitch)) * 0.45);
        o.hands = o.hands.map(([hx, hy, hz]) => [hx + df, hy, hz + dz]);
      }
      if (r.jolt && r.jolt.role === "rush" && !free) {
        const u = joltCurve(r.jolt.t, JOLT.rise, JOLT.rushFall) * r.jolt.amp;
        if (u > 1e-4) {
          o.pitch += JOLT.rushPitch * u;
          o.pelvisF += JOLT.rushPelvisF * u;
          o.pelvisZ -= JOLT.rushPelvisZ * u;
          o.headPitch += JOLT.rushHead * u;
        }
      }
    }
  }
  if (riseLag >= 0) {
    const u = state.t - riseLag;
    const total = SNAP_RISE.over + SNAP_RISE.tail;
    if (u > 0 && u < SNAP_RISE.over) {
      const g = smooth(clamp(u / SNAP_RISE.over, 0, 1));
      o.rate *= g;
      o.limbRate = 12 * g;
    } else if (u >= SNAP_RISE.over && u < total) {
      const h = smooth(clamp((u - SNAP_RISE.over) / SNAP_RISE.tail, 0, 1));
      o.limbRate = 12 + (o.limbRate - 12) * h;
    }
    const liftEnd = SNAP_RISE.lift + SNAP_RISE.liftOver;
    if (u > 0 && u < liftEnd) o.rise = u <= SNAP_RISE.lift ? 0 : smooth(clamp((u - SNAP_RISE.lift) / SNAP_RISE.liftOver, 0, 1));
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
  let skipped = null;
  const out = { id: "", dx: 0, dy: 0 };
  return {
    // opts: now (the picture's clock, seconds), lead (seconds past the last
    // simulation step), replay (the teach tape is playing: it runs at half
    // speed and the simulation's clock stands still, so the ease is timed
    // from the frame the ball is first shown caught), deadFor (seconds since
    // the whistle, for a catch that ends the play on the same step), cut
    // (a jump into the dead play: latch this catch off so it never eases back
    // onto the throw spot on the frames after the skip).
    // Returns null, or whom to move and by how much: { id, dx, dy }.
    update(state, { now = 0, lead = 0, replay = false, deadFor = 0, cut = false } = {}) {
      const cf = state.catchFrom;
      const hop = hopOf(state);
      const air = state.ball.state === "air";
      const replaying = replay || !!state.tape;
      if (!replaying) {
        if (cut) skipped = cf || null;
        else if (!cf || cf !== skipped) skipped = null;
        if (skipped) {
          wasAir = air;
          shownAt = null;
          return null;
        }
      } else if (cut) {
        wasAir = air;
        shownAt = null;
        return null;
      }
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
export function separate(list, scale = 1) {
  // (On the ground: not a blocker the simulation has stopped a moment
  // while the man who beat him goes by, who is on his feet. BY.)
  const lies = (it) => it.p.down > 0 && !(it.pose && it.pose.beaten);
  const freedOf = (it) => (it.pose && it.pose.freed) || null;
  const yields = (it, to) => (freedOf(it) && to.p.pos !== "QB" && !freedOf(to) ? freedOf(it).yields : 1);
  for (const it of list) it.parted = null;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (lies(a)) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (lies(b)) continue;
        // (Between a rusher and the man he has beaten it is the blocker who
        // gives the room; and going by him he brushes by nearer than two
        // men stand.)
        const by = freedOf(a) && freedOf(a).beat === b.p.id ? a : freedOf(b) && freedOf(b).beat === a.p.id ? b : null;
        const min = (by && freedOf(by).by ? BY.brush : bodiesApart(a.p, b.p)) * scale;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2);
        // Two players on exactly the same spot part across the field.
        const ux = d > 1e-3 ? dx / d : 1;
        const uy = d > 1e-3 ? dy / d : 0;
        const gap = min - d;
        // (And a rusher who has beaten his man gives less of the room the
        // nearer he gets to the quarterback, and none inside `clear` yards
        // of him: the other man gives it, so that he gets there where the
        // simulation has him. Two such men give each other half, as anyone
        // does: neither goes before the other, and two of them are not
        // drawn in one body. The quarterback himself he gives room as
        // anyone does.)
        const [wa, wb] = [yields(a, b), yields(b, a)];
        const both = wa + wb;
        const given = Math.min(1, both) * gap;
        const back = a.fixed || by === a ? 0 : b.fixed || by === b ? gap : both === 2 ? gap * 0.5 : both > 1e-6 ? (given * wa) / both : 0;
        const on = a.fixed || b.fixed || by || both === 2 ? gap - back : both > 1e-6 ? (given * wb) / both : 0;
        a.x -= ux * back;
        a.y -= uy * back;
        b.x += ux * on;
        b.y += uy * on;
        // (What two such men give each other is kept on each:
        // `createApart` lets that much draw him nearer the quarterback.)
        if (freedOf(a) && freedOf(b)) {
          a.parted = [(a.parted ? a.parted[0] : 0) - ux * back, (a.parted ? a.parted[1] : 0) - uy * back];
          b.parted = [(b.parted ? b.parted[0] : 0) + ux * on, (b.parted ? b.parted[1] : 0) + uy * on];
        }
      }
    }
  }
}

// That easing apart, over time. Who is in whose way changes in one tick (a
// rusher arrives, a man knocked down is on his feet again), and a man
// eased that far in one tick is thrown a third of a yard: from a camera in
// his eyes the picture lurches. So how far each man is eased changes no
// faster than `EASES_APART` yards a second. One of these for each picture.
// The blocker a man has beaten (BY) steps aside into the room he gives him
// and back out of it: how fast he is eased gathers by no more than
// `STEPS_ASIDE[0]` yards a second each second and falls off by no more than
// `STEPS_ASIDE[1]`, falling off in time to stop where he is going, and on
// through the whistle (eased at a rate, he was at it in one frame and
// stopped in one: a slide, then a halt). Stepping aside he goes at up to
// `STEPS_ASIDE[2]` times that rate (`BY.rate`): gathering and slowing at
// no faster, he was in his man's way longer as he went by. While he is
// beaten he goes back the way his man goes by (against the way he gives
// him) no faster than `STEPS_ASIDE[3]` yards a second: he does not step
// back into him. Once he is back where he is put he is eased as anyone is.
const EASES_APART = 2;
const STEPS_ASIDE = [90, 45, 1.3, 1];
// Where a blocker stepping aside will be eased to `t` seconds on, going at
// glide.v ([x, y] yards a second) for glide.to ([x, y] yards off where he is
// now) at no more than glide.top yards a second, and back the way his man
// goes by (glide.back) as slowly, as `createApart` eases him.
export function glideAhead(glide, t, dt = 1 / 60) {
  const g = [glide.v[0], glide.v[1]];
  const at = [0, 0];
  for (let s = 0; s < t - 1e-9; s += dt) stepAside(at, g, glide.to[0] - at[0], glide.to[1] - at[1], glide.top, Math.min(dt, t - s), glide.back);
  return at;
}
// (He goes for where he is going and falls off in time to stop on it. It
// may move back at him faster than he can stop: he goes a little past it
// and comes back, as a man does, rather than halting. back: [x, y, most],
// no faster than most yards a second the way x, y points.)
function stepAside(o, g, dx, dy, top, dt, back = null) {
  const far = Math.hypot(dx, dy);
  const slows = STEPS_ASIDE[1] * dt;
  const s = Math.sqrt(2 * STEPS_ASIDE[1] * far + (slows / 2) ** 2) - slows / 2;
  let [tx, ty] = far > 1e-9 ? [(dx / far) * s, (dy / far) * s] : [0, 0];
  const sp = Math.hypot(tx, ty);
  if (sp > top) [tx, ty] = [(tx / sp) * top, (ty / sp) * top];
  const by = back ? tx * back[0] + ty * back[1] - back[2] : 0;
  if (by > 0) [tx, ty] = [tx - by * back[0], ty - by * back[1]];
  // (What of the change slows him goes no faster than he can stop, turning
  // back or not; the rest no faster than he gathers. When braking on a
  // sub-60Hz slow-motion step, evaluate the clamped brake/turn vector at the
  // 60 Hz reference step and scale by dt * 60 so braking stays step-size
  // invariant without altering dt >= 1/60.)
  let [ex, ey] = [tx - g[0], ty - g[1]];
  const v = Math.hypot(g[0], g[1]);
  const along = v > 1e-9 ? (ex * g[0] + ey * g[1]) / v : 0;
  const dtRef = 1 / 60;
  if (dt < dtRef - 1e-9) {
    const slowsRef = STEPS_ASIDE[1] * dtRef;
    const a = STEPS_ASIDE[0] * dt;
    if (along < -slowsRef) [ex, ey] = [ex - ((along + slowsRef) * g[0]) / v, ey - ((along + slowsRef) * g[1]) / v];
    const dv = Math.hypot(ex, ey);
    const k = dv > a ? a / dv : 1;
    let [gx, gy] = [ex * k, ey * k];
    const gAlong = v > 1e-9 ? (gx * g[0] + gy * g[1]) / v : 0;
    if (gAlong < -slows) [gx, gy] = [gx - ((gAlong + slows) * g[0]) / v, gy - ((gAlong + slows) * g[1]) / v];
    [g[0], g[1]] = [g[0] + gx, g[1] + gy];
  } else {
    if (along < -slows) [ex, ey] = [ex - ((along + slows) * g[0]) / v, ey - ((along + slows) * g[1]) / v];
    const [dv, a] = [Math.hypot(ex, ey), STEPS_ASIDE[0] * dt];
    const k = dv > a ? a / dv : 1;
    [g[0], g[1]] = [g[0] + ex * k, g[1] + ey * k];
  }
  o[0] += g[0] * dt;
  o[1] += g[1] * dt;
}
// Contact jolt: when a rusher meets a blocker, both bodies take the stop over
// about a tenth of a second instead of stopping or hopping in one frame. The
// rusher's trunk carries on 0.05-0.08 yd into the hit and returns; the
// blocker's rocks back and recovers over a quarter second. No sustained lean.
const JOLT = {
  rise: 0.08,
  rushFall: 0.16,
  blockFall: 0.24,
  rushPitch: 0.11,
  rushPelvisF: 0.025,
  rushPelvisZ: 0.02,
  rushHead: 0.04,
  blockPitch: 0.16,
  blockPelvisF: 0.03,
  blockPelvisZ: 0.025,
  blockHead: 0.05,
  omega: 12,
  zeta: 1.2,
  rushAcc: 72,
  blockAcc: 68,
  minPair: 1.0,
};
const TRENCH_ALPHA = 45;
function joltCurve(t, rise, fall) {
  if (t <= 0 || t >= rise + fall) return 0;
  return t < rise ? smooth(t / rise) : 1 - smooth((t - rise) / fall);
}

// Advance a play-clock tracker from the current moment's play time (`t + lead`)
// so freed-pair movement tracks the play's own speed (1.0x live, 0.2x slow-mo,
// 0.5x teach tape, 0 on held captions or pauses) without callers passing an
// extra time scale. Handles `presnap -> live` resetting `state.t` to 0 without
// `cut`, shallow-copied replay view states that preserve `state.offense`, and
// sets `prev.rewound` whenever the play's clock steps backward or switches
// stream without an explicit `cut`.
export function stepPlayClock(prev, { t, lead = 0, phase = null, offense = null, tape = false, cut = false, first = false, dt = 0 }) {
  const clock = Number.isFinite(t) ? t + lead : null;
  if (clock === null) {
    prev.at = null;
    prev.t = null;
    prev.offense = null;
    prev.tape = false;
    prev.phase = null;
    prev.rewound = false;
    return Math.max(0, dt);
  }
  const isTape = !!tape;
  if (first || cut || prev.at === null) {
    prev.at = clock;
    prev.t = t;
    prev.offense = offense;
    prev.tape = isTape;
    prev.phase = phase;
    prev.rewound = false;
    return 0;
  }
  const sameStream = offense === prev.offense && isTape === prev.tape;
  if (sameStream && prev.phase === "presnap" && phase !== "presnap") {
    prev.at = clock;
    prev.t = t;
    prev.phase = phase;
    prev.rewound = false;
    if (!isTape && clock > 1e-9 && dt > 0 && clock <= dt + 1e-9 && (Math.abs(clock - dt) < 1e-9 || (lead <= 1e-9 && clock >= Math.max(1 / 60 - 1e-9, dt * 0.6)))) return Math.min(0.1, dt);
    return Math.min(0.1, Math.max(0, clock));
  }
  const tBack = prev.t != null ? t < prev.t - 1e-6 : clock < prev.at - 1e-6;
  const clockBack = clock < prev.at - 1e-6 && (isTape || lead > 1e-9 || tBack);
  const phaseBack = prev.phase !== null && prev.phase !== "presnap" && phase === "presnap";
  if (!sameStream || phaseBack || clockBack) {
    prev.at = clock;
    prev.t = t;
    prev.offense = offense;
    prev.tape = isTape;
    prev.phase = phase;
    prev.rewound = true;
    return 0;
  }
  if (clock < prev.at - 1e-6) {
    prev.phase = phase;
    prev.rewound = false;
    return 0;
  }
  const raw = Math.min(0.1, Math.max(0, clock - prev.at));
  const step = Math.abs(raw - dt) < 1e-9 ? dt : raw;
  prev.at = clock;
  prev.t = t;
  prev.phase = phase;
  prev.rewound = false;
  return step;
}

export function createApart() {
  const off = new Map();
  const drawn = new Map();
  const glides = new Map();
  const moved = new Map();
  const jolts = new Map();
  const prevRaw = new Map();
  const shiftedByPair = new Set();
  const pairShift = new Map();
  const redir = new Map();
  const wasRedir = new Set();
  const seen = new Set();
  const byId = new Map();
  let jumpResets = 0;
  return {
    // list: [{ p, x, y, fixed }]; x and y are moved. dt: seconds since the
    // last frame; cut: the picture jumps on this frame, so nothing is
    // eased; apart: false while nobody is eased apart (before the snap),
    // and whoever was comes back to where he is put; pairDt: play-clock
    // step for freed-rusher / beaten-blocker movement and unwinds (defaults
    // to dt for full-speed callers).
    update(list, scale, dt, cut, apart = true, pairDt = dt) {
      const pDt = Math.max(0, pairDt);
      for (const it of list) {
        it.ox = it.x;
        it.oy = it.y;
      }
      // Track active freed-rusher / beaten-blocker pairs only when one exists,
      // so plays without a freed rusher follow the exact baseline path.
      let freePairs = null;
      let pairOfBlocker = null;
      if (apart) {
        for (const it of list) {
          if (it.p.rush && it.p.rush.phase === "free" && it.pose && (it.pose.freed || it.pose.airFree)) {
            if (!freePairs) {
              freePairs = [];
              byId.clear();
              for (const x of list) byId.set(x.p.id, x);
            }
            const bId = it.pose.freed ? it.pose.freed.beat : it.pose.airBeat || it.p.rush.blockerId;
            const bIt = bId ? byId.get(bId) : null;
            if (bIt) {
              freePairs.push([it, bIt]);
              if (!pairOfBlocker) pairOfBlocker = new Map();
              pairOfBlocker.set(bIt.p.id, it);
            }
          }
        }
      }
      if (apart) {
        // (A rusher going by the man he has beaten is drawn to one side of
        // where he is put, before anyone is eased off anyone. BY.)
        for (const it of list) {
          const to = it.pose && ((it.pose.freed && it.pose.freed.by) || it.pose.gives);
          if (to) [it.x, it.y] = [it.x + to[0] * scale, it.y + to[1] * scale];
        }
        separate(list, scale);
      }
      const prevOff = freePairs ? new Map() : null;
      const partnerOf = freePairs ? new Map() : null;
      const blockerPre = freePairs && !cut && pDt > 0 ? new Map() : null;
      if (prevOff) {
        for (const it of list) {
          const curO = off.get(it.p.id);
          if (curO) prevOff.set(it.p.id, [curO[0], curO[1]]);
        }
        for (const [rIt, bIt] of freePairs) {
          partnerOf.set(rIt.p.id, bIt.p.id);
          partnerOf.set(bIt.p.id, rIt.p.id);
          if (blockerPre && !blockerPre.has(bIt.p.id)) {
            const cg = glides.get(bIt.p.id);
            const cm = moved.get(bIt.p.id);
            blockerPre.set(bIt.p.id, {
              g0: cg ? [cg[0], cg[1]] : null,
              m0: cm ? [cm[0], cm[1]] : null,
              aim: null,
              going: false,
              steps: false,
              top: EASES_APART,
              back: null,
            });
          }
        }
      }
      if (cut) moved.clear();
      if (cut || !freePairs) {
        shiftedByPair.clear();
        pairShift.clear();
        redir.clear();
        wasRedir.clear();
      }
      seen.clear();
      for (const it of list) {
        seen.add(it.p.id);
        let o = off.get(it.p.id);
        const wx = it.x - it.ox;
        const wy = it.y - it.oy;
        // (The two of them move as fast as a man steps to one side.)
        const liveFreed = (it.pose && it.pose.freed) || null;
        const steps = (liveFreed && liveFreed.by) || null;
        const going = !!(steps || (it.pose && it.pose.beaten));
        const eDt = pDt;
        if (!cut && o && eDt <= 0) {
          if (it.glide) it.glide = null;
          it.x = it.ox + o[0];
          it.y = it.oy + o[1];
          continue;
        }
        // (Closing on the quarterback he goes sideways no faster than
        // anyone is eased: he arrives along his path.)
        const near = steps ? clamp(liveFreed.yields * 2 - 1, 0, 1) : 1;
        // (Stepping aside, he goes to where he will be put once his man has
        // stepped, not to how far that has come: all.)
        const all = !steps && going && it.pose.gives && it.pose.givesAll ? [(it.pose.givesAll[0] - it.pose.gives[0]) * scale, (it.pose.givesAll[1] - it.pose.gives[1]) * scale] : [0, 0];
        // (No further than all he gives: he slows into it.)
        const reach = (BY.gives + BY.far) * scale;
        const fits = going && Math.hypot(wx + all[0], wy + all[1]) > reach ? reach / Math.hypot(wx + all[0], wy + all[1]) : 1;
        const [ax, ay] = [(wx + all[0]) * fits, (wy + all[1]) * fits];
        // (The blocker steps aside as fast, while the simulation has him
        // stopped or nearly: running after his man, he is eased as anyone
        // is, and coming back to where he is, slower: STEPS_ASIDE.)
        const aside = !steps && going && o && Math.hypot(ax, ay) > Math.hypot(o[0], o[1]) && Math.hypot(it.p.vx || 0, it.p.vy || 0) < BY.stands;
        const away = !steps && going && it.pose.givesAll ? Math.hypot(it.pose.givesAll[0], it.pose.givesAll[1]) : 0;
        // Only cap return speed when -givesAll actually points into the rusher
        // who beat him; if the rusher has crossed onto the gives side, let the
        // blocker clear away from him instead of throttling into his path.
        const freeR = pairOfBlocker ? pairOfBlocker.get(it.p.id) || null : null;
        let back = away > 1e-9 ? [-it.pose.givesAll[0] / away, -it.pose.givesAll[1] / away, STEPS_ASIDE[3]] : null;
        let urgentLive = false;
        if (freeR && o && !cut) {
          const ro = prevOff.get(freeR.p.id);
          const rx = freeR.ox + (ro ? ro[0] : 0);
          const ry = freeR.oy + (ro ? ro[1] : 0);
          const bx = it.ox + o[0];
          const by = it.oy + o[1];
          if (back && (rx - bx) * back[0] + (ry - by) * back[1] <= 0) {
            back = null;
            shiftedByPair.add(it.p.id);
          }
          if (!back && freeR.pose && freeR.pose.freed && !freeR.pose.airFree) {
            const pairMin = bodiesApart(freeR.p, it.p) * scale;
            const curD = Math.hypot(bx - rx, by - ry);
            const tx0 = it.ox + (going ? ax : wx);
            const ty0 = it.oy + (going ? ay : wy);
            const tgtD = Math.hypot(tx0 - rx, ty0 - ry);
            if (curD < Math.min(pairMin * 0.95, 0.58 * scale) || (tgtD > curD + 0.05 && curD < Math.min(pairMin, 0.64 * scale))) {
              // Do not accelerate into a third player's body.
              let crowds3 = false;
              const guard3 = 0.85 * scale;
              for (const other of list) {
                if (other === it || other === freeR) continue;
                if (other.pose && other.pose.kind === "down") continue;
                const oo = seen.has(other.p.id) ? null : off.get(other.p.id);
                const ox = seen.has(other.p.id) ? other.x : other.ox + (oo ? oo[0] : 0);
                const oy = seen.has(other.p.id) ? other.y : other.oy + (oo ? oo[1] : 0);
                const dNow = Math.hypot(bx - ox, by - oy);
                const dTgt = Math.hypot(tx0 - ox, ty0 - oy);
                if (dTgt < Math.min(dNow, guard3) - 1e-4) {
                  crowds3 = true;
                  break;
                }
              }
              if (!crowds3) {
                urgentLive = true;
                shiftedByPair.add(it.p.id);
              }
            }
          }
        }
        const most = (steps ? EASES_APART + (BY.rate - EASES_APART) * near : aside || urgentLive ? BY.rate : EASES_APART) * eDt;
        const was = o && !cut ? [o[0], o[1]] : null;
        // (A man first drawn on this frame starts where he should be.)
        const top = steps ? EASES_APART + (BY.rate - EASES_APART) * near : aside ? BY.rate * STEPS_ASIDE[2] : urgentLive ? BY.rate : EASES_APART;
        if (blockerPre && blockerPre.has(it.p.id)) {
          const bp = blockerPre.get(it.p.id);
          bp.aim = [going ? ax : wx, going ? ay : wy];
          bp.going = going;
          bp.steps = !!steps;
          bp.top = top;
          bp.back = back;
        }
        let g = glides.get(it.p.id) || null;
        let aim = null;
        if (!o || cut) {
          if (!o) off.set(it.p.id, (o = [0, 0]));
          [o[0], o[1]] = [wx, wy];
          glides.delete(it.p.id);
          g = null;
        } else if (going || g) {
          if (!g) glides.set(it.p.id, (g = [...(moved.get(it.p.id) || [0, 0])]));
          let [tx, ty] = [ax, ay];
          if (liveFreed) {
            const [ux, uy] = liveFreed.to;
            const toward = tx * ux + ty * uy;
            const room = Math.max(it.parted ? it.parted[0] * ux + it.parted[1] * uy : 0, 0);
            if (toward > room) [tx, ty] = [tx - (toward - room) * ux, ty - (toward - room) * uy];
          }
          if (steps) {
            const far = Math.hypot(tx, ty);
            const cap = BY.most * scale;
            if (far > cap) [tx, ty] = [(tx * cap) / far, (ty * cap) / far];
          }
          aim = [tx, ty];
          stepAside(o, g, aim[0] - o[0], aim[1] - o[1], top, eDt, back);
          if ((aside || steps) && was && eDt > 0) {
            const sdx = o[0] - was[0];
            const sdy = o[1] - was[1];
            const sl = Math.hypot(sdx, sdy);
            const cap = (aside ? top : BY.rate) * eDt;
            if (sl > cap) {
              const k = cap / sl;
              o[0] = was[0] + sdx * k;
              o[1] = was[1] + sdy * k;
              g[0] = (o[0] - was[0]) / eDt;
              g[1] = (o[1] - was[1]) / eDt;
            }
          }
          if (liveFreed && aim[0] === 0 && aim[1] === 0 && was && was[0] * o[0] + was[1] * o[1] < 0 && Math.hypot(g[0], g[1]) <= STEPS_ASIDE[1] * eDt + 1e-6) [o[0], o[1]] = [0, 0];
        } else {
          const far = Math.hypot(wx - o[0], wy - o[1]);
          const k = far > most ? most / far : 1;
          o[0] += (wx - o[0]) * k;
          o[1] += (wy - o[1]) * k;
          const psAir = pairShift.get(it.p.id);
          if (psAir) {
            if (k >= 1 - 1e-6) pairShift.delete(it.p.id);
            else {
              psAir[0] *= 1 - k;
              psAir[1] *= 1 - k;
            }
          }
        }
        // (And a rusher who has beaten his man is not drawn nearer the
        // quarterback than he is: he is eased no way that is toward the
        // quarterback. What he was already eased by that way, by other
        // men or with the quarterback gone by him, goes at a man's speed
        // and not in one frame. Only what another such man gives him, as
        // they part, may draw him nearer: the two of them are not drawn in
        // one body.)
        if (liveFreed) {
          const [ux, uy] = liveFreed.to;
          const toward = o[0] * ux + o[1] * uy;
          const room = Math.max(was ? was[0] * ux + was[1] * uy - most / 2 : 0, it.parted ? it.parted[0] * ux + it.parted[1] * uy : 0, 0);
          if (toward > room) {
            o[0] -= (toward - room) * ux;
            o[1] -= (toward - room) * uy;
            if (was && eDt > 0) {
              const lim = BY.rate * eDt;
              const sdx = o[0] - was[0];
              const sdy = o[1] - was[1];
              if (sdx * sdx + sdy * sdy > lim * lim) {
                // Keep the normal projection onto `room` exact while trimming
                // the perpendicular component so the frame stays within BY.rate * dt.
                const dn = sdx * ux + sdy * uy;
                const tx = sdx - dn * ux;
                const ty = sdy - dn * uy;
                const tl = Math.hypot(tx, ty);
                const maxT = Math.sqrt(Math.max(0, lim * lim - dn * dn));
                if (tl > maxT && tl > 1e-9) {
                  const s = maxT / tl;
                  o[0] = was[0] + dn * ux + tx * s;
                  o[1] = was[1] + dn * uy + ty * s;
                }
              }
            }
          }
        }
        // (Nor more than `most` yards from where he is: likewise.)
        if (steps) {
          const far = Math.hypot(o[0], o[1]);
          const cap = Math.max(BY.most * scale, was ? Math.hypot(was[0], was[1]) - most / 2 : 0);
          if (far > cap) [o[0], o[1]] = [(o[0] * cap) / far, (o[1] * cap) / far];
        }
        // Prevent Step-1 unwind of an air pair-clearance offset from pulling a
        // turning rusher backward into a new hitch or reversal.
        if (it.pose && it.pose.airFree && shiftedByPair.has(it.p.id) && was && eDt > 0) {
          const pr = prevRaw.get(it.p.id);
          if (pr) {
            const rvx = it.ox - pr[0];
            const rvy = it.oy - pr[1];
            const rs = Math.hypot(rvx, rvy);
            if (rs > Math.min(0.025, 1.5 * eDt)) {
              const rux = rvx / rs;
              const ruy = rvy / rs;
              const stepDot = (o[0] - was[0]) * rux + (o[1] - was[1]) * ruy;
              const minProj = rs * 0.45;
              if (stepDot < 0 && rs + stepDot < minProj) {
                const s = clamp((rs - minProj) / -stepDot, 0, 1);
                o[0] = was[0] + (o[0] - was[0]) * s;
                o[1] = was[1] + (o[1] - was[1]) * s;
              }
            }
          }
        }
        if (shiftedByPair.has(it.p.id) && Math.hypot(o[0] - wx, o[1] - wy) < 0.02) {
          shiftedByPair.delete(it.p.id);
          pairShift.delete(it.p.id);
        }
        if (was && eDt > 0) moved.set(it.p.id, [(o[0] - was[0]) / eDt, (o[1] - was[1]) / eDt]);
        if (it.glide) it.glide = null;
        if (g) {
          if (was && eDt > 0) [g[0], g[1]] = moved.get(it.p.id);
          // (For the picture's feet: where he is going yet, and how.)
          if (going && !steps) it.glide = { v: [g[0], g[1]], to: [aim[0] - o[0], aim[1] - o[1]], top, back };
          else if (!going && Math.hypot(g[0], g[1]) < 1e-3 && Math.hypot(aim[0] - o[0], aim[1] - o[1]) < 1e-4) glides.delete(it.p.id);
        }
        it.x = it.ox + o[0];
        it.y = it.oy + o[1];
      }
      // Keep easing lag from pulling a freed rusher and the blocker he beat
      // inside clearance or closer than the simulation's own spots. In live
      // play the blocker yields so the rusher's sack path stays exact; in air
      // both share the nudge while preserving their previous passing side.
      // Every floor nudge stays inside the per-frame rate bar so an external
      // push never triggers an unbounded one-frame snap.
      if (freePairs && !cut && pDt > 0) {
        const capStep = (o, o0, dx, dy, cap) => {
          if (!o || !o0 || !(dx || dy)) return [dx, dy];
          const cx = o[0] - o0[0];
          const cy = o[1] - o0[1];
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx * nx + ny * ny <= cap * cap + 1e-12) return [dx, dy];
          const stepL = Math.hypot(dx, dy);
          if (stepL < 1e-12) return [0, 0];
          const ex = dx / stepL;
          const ey = dy / stepL;
          // Preserve the full separation component along e up to `cap`,
          // trimming only the perpendicular drift so |o_new - o0| <= cap.
          const vn = clamp(nx * ex + ny * ey, -cap, cap);
          const cn = cx * ex + cy * ey;
          const tx = cx - cn * ex;
          const ty = cy - cn * ey;
          const tl = Math.hypot(tx, ty);
          const maxT = Math.sqrt(Math.max(0, cap * cap - vn * vn));
          const s = tl > maxT && tl > 1e-9 ? maxT / tl : 1;
          return [vn * ex + tx * s - cx, vn * ey + ty * s - cy];
        };
        const rCap = BY.rate * pDt;
        const bCapLive = BY.rate * STEPS_ASIDE[2] * pDt;
        const minRawVs = Math.min(1e-3, 0.06 * pDt);
        const rawDir = (it) => {
          const pr = prevRaw.get(it.p.id);
          if (!pr) return null;
          const vx = it.ox - pr[0];
          const vy = it.oy - pr[1];
          const vs = Math.hypot(vx, vy);
          return vs > minRawVs ? [vx / vs, vy / vs] : null;
        };
        const nonBack = (dirX, dirY, v, prefX, prefY) => {
          if (!v) return [dirX, dirY];
          const dot = dirX * v[0] + dirY * v[1];
          if (dot >= 0) return [dirX, dirY];
          let px = dirX - dot * v[0];
          let py = dirY - dot * v[1];
          let pl = Math.hypot(px, py);
          if (pl < 0.25) {
            px = -v[1];
            py = v[0];
            if (px * prefX + py * prefY < 0) {
              px = -px;
              py = -py;
            }
            pl = 1;
          }
          return [px / pl, py / pl];
        };
        const applyDelta = (it, dx, dy) => {
          const o = off.get(it.p.id);
          const dLen = Math.hypot(dx, dy);
          if (!(dLen > 1e-9) || !o) return;
          o[0] += dx;
          o[1] += dy;
          it.x = it.ox + o[0];
          it.y = it.oy + o[1];
          const w0 = prevOff.get(it.p.id);
          if (w0) moved.set(it.p.id, [(o[0] - w0[0]) / pDt, (o[1] - w0[1]) / pDt]);
          const g = glides.get(it.p.id);
          if (g) {
            const gx = dx / dLen;
            const gy = dy / dLen;
            const vOpp = -(g[0] * gx + g[1] * gy);
            if (vOpp > 0) {
              g[0] += gx * vOpp;
              g[1] += gy * vOpp;
            }
          }
        };
        // Horizontal trunk/helmet reach of a player toward (dirX, dirY),
        // matching captured.js's HELD torso wear (`pelvisF + DIM.torso * sin(pitch)`
        // plus `back`-clip pelvis bias) and free-clip reaches.
        const reachAlong = (it, dirX, dirY) => {
          const pose = it.pose;
          if (!pose || !Number.isFinite(pose.face)) return 0.22;
          const fx = Math.cos(pose.face);
          const fy = Math.sin(pose.face);
          const rx = -fy;
          const ry = fx;
          const vx = it.p.vx || 0;
          const vy = it.p.vy || 0;
          const sp = Math.hypot(vx, vy);
          const dF = sp > 0.25 ? (vx * fx + vy * fy) / sp : 0;
          const dR = sp > 0.25 ? (vx * rx + vy * ry) / sp : 0;
          const k = pose.kind;
          const heldTorso = k === "block" || k === "rush";
          let fwd;
          if (heldTorso) {
            const backBias = k === "block" && dF < -0.35 ? 0.09 * clamp(sp / 0.8, 0, 1) : 0;
            const isAirRush = k === "rush" && !!pose.airFree;
            const runBias = isAirRush ? 0.09 * clamp((sp - 0.5) / 2.0, 0, 1) : 0;
            const torsoL = isAirRush
              ? DIM.torso + DIM.neck + ((pose.pitch || 0) > 0.35 ? 0.11 : 0)
              : DIM.torso + (k === "rush" ? 0.04 : 0);
            fwd = Math.max(isAirRush ? 0.22 : 0.05, (pose.pelvisF || 0) + torsoL * Math.sin(Math.max(0, pose.pitch || 0)) + backBias + runBias);
          } else if (dF < -0.35 && it.p.side === "O") {
            fwd = 0.47;
          } else if (k === "backpedal") {
            fwd = 0.36;
          } else {
            fwd = Math.max(0.20, (pose.pelvisF || 0) + DIM.torso * Math.sin(Math.max(0, pose.pitch || 0)));
          }
          const lat = heldTorso
            ? (pose.airFree ? (pDt > 0.04 ? 0.18 : 0.05) : 0)
            : pDt > 0.04
              ? k === "shuffle"
                ? 0.29
                : 0.10 + 0.19 * clamp((Math.abs(dR) - 0.2) / 0.45, 0, 1)
              : k === "shuffle" || Math.abs(dR) > 0.65
                ? 0.29
                : 0.10;
          return fwd * Math.max(0, fx * dirX + fy * dirY) + lat * Math.abs(rx * dirX + ry * dirY);
        };
        const freePairFloor = (rIt, bIt, ux = 0, uy = 0) => {
          const bR = buildOf(rIt.p);
          const bB = buildOf(bIt.p);
          const kR = scale * bR.h;
          const kB = scale * bB.h;
          const radii = 0.165 * (bR.d * kR + bB.d * kB);
          const reach = reachAlong(rIt, ux, uy) * kR + reachAlong(bIt, -ux, -uy) * kB;
          const isAir = !!(rIt.pose && rIt.pose.airFree);
          const margin = (isAir ? 0.088 : 0.068) - (pDt > 0.04 ? 0.02 : 0);
          const leanNeed = radii - margin + reach;
          const basePair = bodiesApart(rIt.p, bIt.p);
          let pairCap;
          if (scale >= 1.4) {
            let min3B = Infinity;
            for (const other of list) {
              if (other === bIt || other === rIt || (other.pose && other.pose.kind === "down")) continue;
              const d3 = Math.hypot(bIt.x - other.x, bIt.y - other.y);
              if (d3 < min3B) min3B = d3;
            }
            if (isAir) {
              const tOpen = clamp((min3B - 1.90) / 0.12, 0, 1);
              pairCap = Math.min(basePair * scale, 1.32 + (basePair * scale - 1.32) * tOpen);
            } else {
              const tOpen = clamp((min3B - 1.45) / 0.26, 0, 1);
              pairCap = Math.min(basePair * scale, 1.12 + (basePair * scale - 1.12) * tOpen);
            }
          } else {
            pairCap = Math.max(basePair, 0.94) * scale;
          }
          const baseF = Math.max(0.54, (scale >= 1.4 ? 0.54 : 0.58) * scale);
          return Math.min(pairCap, Math.max(baseF, leanNeed));
        };
        const thirdClear = (who, other) => {
          const dx = other.x - who.x;
          const dy = other.y - who.y;
          const d = Math.hypot(dx, dy) || 1;
          const ux = dx / d;
          const uy = dy / d;
          const bA = buildOf(who.p);
          const bB = buildOf(other.p);
          const kA = scale * bA.h;
          const kB = scale * bB.h;
          const radii = 0.165 * (bA.d * kA + bB.d * kB);
          const lean3 = radii - 0.10 + reachAlong(who, ux, uy) * kA + reachAlong(other, -ux, -uy) * kB;
          const cap3 = scale >= 1.4 ? Math.max(bodiesApart(who.p, other.p), 1.05) * scale : bodiesApart(who.p, other.p) * scale;
          return Math.min(cap3, Math.max(0.54 * scale, lean3));
        };
        const pairByMember = new Map();
        for (const pair of freePairs) {
          pairByMember.set(pair[0].p.id, pair);
          pairByMember.set(pair[1].p.id, pair);
        }
        const giveGuard = (a, b) => (bodiesApart(a.p, b.p) >= 0.85 ? 0.78 : 0.70) * scale;
        const guardFor = (it, other, minClear) => {
          if (minClear > 0) return minClear;
          if (other.p.id === partnerOf.get(it.p.id)) {
            const pair = pairByMember.get(it.p.id);
            if (pair) {
              const pdx = pair[1].x - pair[0].x;
              const pdy = pair[1].y - pair[0].y;
              const pd = Math.hypot(pdx, pdy) || 1;
              return freePairFloor(pair[0], pair[1], pdx / pd, pdy / pd);
            }
          }
          return thirdClear(it, other);
        };
        // Scale (dx, dy) back along its own ray so trimming around third players
        // never invents a backward component against an air player's stride.
        const rayTrimFromOthers = (it, dx, dy, skipId, minClear, onlyFixed = false, predict = false) => {
          const stepL = Math.hypot(dx, dy);
          if (!(stepL > 1e-9)) return [0, 0];
          const ux = dx / stepL;
          const uy = dy / stepL;
          let maxT = stepL;
          const trimAgainst = (ox, oy, guard) => {
            const rx0 = it.x - ox;
            const ry0 = it.y - oy;
            const d0 = Math.hypot(rx0, ry0);
            if (d0 > guard + maxT + 0.05) return;
            const floorR = Math.min(d0, guard);
            const dNext = Math.hypot(rx0 + ux * maxT, ry0 + uy * maxT);
            if (dNext >= floorR - 1e-4) return;
            const bDot = rx0 * ux + ry0 * uy;
            if (bDot < 0) {
              const c = rx0 * rx0 + ry0 * ry0 - floorR * floorR;
              const disc = bDot * bDot - c;
              const safeT = c <= 0 ? 0 : disc > 0 ? Math.max(0, -bDot - Math.sqrt(disc)) : 0;
              if (safeT < maxT) maxT = safeT;
            } else {
              maxT = 0;
            }
          };
          for (const other of list) {
            if (other === it || other.p.id === skipId) continue;
            if (other.pose && other.pose.kind === "down") continue;
            if (onlyFixed && !(other.fixed || other.p.pos === "QB" || (other.pose && ((other.pose.freed && !other.pose.airFree) || other.pose.engaged)))) continue;
            const guard = guardFor(it, other, minClear);
            trimAgainst(other.x, other.y, guard);
            if (maxT <= 1e-6) return [0, 0];
            if (predict) {
              const rvx = (other.p.vx || 0) - (it.p.vx || 0);
              const rvy = (other.p.vy || 0) - (it.p.vy || 0);
              const rsp = Math.hypot(rvx, rvy);
              if (rsp > 0.6) {
                const rx0 = it.x - other.x;
                const ry0 = it.y - other.y;
                const d0 = Math.hypot(rx0, ry0);
                if (d0 < 1.35 * scale && rx0 * rvx + ry0 * rvy > 0) {
                  const taus = predict === 2 ? [0.025, 0.08, 0.16] : [0.08, 0.16];
                  for (const tau of taus) {
                    trimAgainst(other.x + rvx * tau, other.y + rvy * tau, guard);
                    if (maxT <= 1e-6) return [0, 0];
                  }
                }
              }
            }
          }
          return [ux * maxT, uy * maxT];
        };
        const clampNonBack = (who, o, o0, dx, dy) => {
          if (!o || !o0 || !(dx || dy)) return [dx, dy];
          const pr = prevRaw.get(who.p.id);
          if (!pr) return [dx, dy];
          const rvx = who.ox - pr[0];
          const rvy = who.oy - pr[1];
          const rs = Math.hypot(rvx, rvy);
          if (!(rs > minRawVs)) return [dx, dy];
          const vx = rvx / rs;
          const vy = rvy / rs;
          const curAlong = (o[0] - o0[0]) * vx + (o[1] - o0[1]) * vy;
          const limit = Math.min(curAlong, -rs * 0.6);
          const nextAlong = curAlong + dx * vx + dy * vy;
          if (nextAlong >= limit - 1e-9) return [dx, dy];
          const lift = limit - nextAlong;
          return [dx + vx * lift, dy + vy * lift];
        };
        const enforcePair = (rIt, bIt) => {
          const min3Guard = 0;
          if (bIt.fixed) return;
          const isLive = !(rIt.pose && rIt.pose.airFree);
          const bCap = isLive ? bCapLive : rCap;
          const dx = bIt.x - rIt.x;
          const dy = bIt.y - rIt.y;
          const d = Math.hypot(dx, dy);
          const ro0 = prevOff.get(rIt.p.id);
          const bo0 = prevOff.get(bIt.p.id);
          let ux = 0;
          let uy = 0;
          let usedPrev = false;
          if (d > 1e-3) {
            ux = dx / d;
            uy = dy / d;
          }
          if (ro0 && bo0) {
            const pdx = bIt.ox + bo0[0] - (rIt.ox + ro0[0]);
            const pdy = bIt.oy + bo0[1] - (rIt.oy + ro0[1]);
            const pd = Math.hypot(pdx, pdy);
            if (pd > 1e-3 && (d <= 1e-3 || ux * (pdx / pd) + uy * (pdy / pd) < 0)) {
              const pux = pdx / pd;
              const puy = pdy / pd;
              const pFloor = freePairFloor(rIt, bIt, pux, puy);
              const maxReach = isLive ? bCap : bCap + rCap;
              if (d <= 1e-3 || pFloor - (dx * pux + dy * puy) <= maxReach + 1e-4) {
                ux = pux;
                uy = puy;
                usedPrev = true;
              }
            }
          }
          if (ux === 0 && uy === 0) {
            ux = 1;
            uy = 0;
          }
          const floor = freePairFloor(rIt, bIt, ux, uy);
          if (d >= floor) return;
          let rShare = isLive || rIt.fixed ? 0 : 0.35;
          if (!isLive && !rIt.fixed) {
            let bMin3 = Infinity;
            let rMin3 = Infinity;
            for (const other of list) {
              if (other === bIt || other === rIt || (other.pose && other.pose.kind === "down")) continue;
              const db3 = Math.hypot(bIt.x - other.x, bIt.y - other.y);
              const dr3 = Math.hypot(rIt.x - other.x, rIt.y - other.y);
              if (db3 < bMin3) bMin3 = db3;
              if (dr3 < rMin3) rMin3 = dr3;
            }
            if (bMin3 < 0.35 * scale && rMin3 > bMin3 + 0.25 * scale) rShare = 1;
            else if (rMin3 < 0.35 * scale && bMin3 > rMin3 + 0.25 * scale) rShare = 0;
          }
          const bShare = 1 - rShare;
          const bo = off.get(bIt.p.id);
          const ro = off.get(rIt.p.id);
          let bDx = 0;
          let bDy = 0;
          let rDx = 0;
          let rDy = 0;
          if (isLive) {
            const need = usedPrev ? floor - (dx * ux + dy * uy) : floor - d;
            if (!(need > 0)) return;
              const trimLive = (sx, sy, pred = true) => {
                let [tx, ty] = rayTrimFromOthers(bIt, sx, sy, rIt.p.id, min3Guard, false, pred);
                [tx, ty] = capStep(bo, bo0, tx, ty, bCap);
                return rayTrimFromOthers(bIt, tx, ty, rIt.p.id, min3Guard, false, pred);
              };
              const ga = bIt.pose && bIt.pose.givesAll;
              const gLen = ga ? Math.hypot(ga[0], ga[1]) : 0;
              const gUx = gLen > 0.05 ? ga[0] / gLen : 0;
              const gUy = gLen > 0.05 ? ga[1] / gLen : 0;
              const [candX, candY] = trimLive(ux * need, uy * need);
              let best = [candX, candY];
              let bestD = Math.hypot(dx + candX, dy + candY);
              let bestDev = Math.hypot(candX, candY);
              if (bestD < floor - 1e-4 && bo && bo0) {
                const s1x = bo[0] - bo0[0];
                const s1y = bo[1] - bo0[1];
                const keepGives = gLen > 0.05 && s1x * gUx + s1y * gUy > 1e-4;
                const useLook = scale <= 1.05 && bestD < Math.min(floor, 0.58) - 1e-4;
                const predLive = useLook ? 2 : true;
                const rvxP = (rIt.p.vx || 0) - (bIt.p.vx || 0);
                const rvyP = (rIt.p.vy || 0) - (bIt.p.vy || 0);
                const pairScore = (cx2, cy2, nd0) => {
                  if (!useLook || nd0 >= floor - 1e-4) return nd0;
                  const nd1 = Math.hypot(dx + cx2 - rvxP * 0.05, dy + cy2 - rvyP * 0.05);
                  return Math.min(nd0, nd1);
                };
                let bestScore = pairScore(candX, candY, bestD);
                const searchAround = (enforceGives) => {
                  const tryStep = (sx2, sy2) => {
                    const [cx2, cy2] = trimLive(sx2, sy2, predLive);
                    if (enforceGives && (s1x + cx2) * gUx + (s1y + cy2) * gUy < -1e-4) return;
                    const dev = Math.hypot(cx2, cy2);
                    const maxDev = scale >= 1.4 ? Math.max(need * 3, 0.12) : Math.max(need * 3, Math.min(0.22, 2 * bCap + 0.01));
                    if (dev > maxDev) return;
                    const nd = Math.hypot(dx + cx2, dy + cy2);
                    const sc = pairScore(cx2, cy2, nd);
                    const clearsNow = bestD >= floor - 1e-4;
                    const clearsCand = nd >= floor - 1e-4;
                    const better = clearsCand && clearsNow
                      ? dev < bestDev - 1e-4
                      : clearsCand && !clearsNow
                        ? true
                        : !clearsNow && sc > bestScore + 1e-4;
                    if (better) {
                      bestD = nd;
                      bestScore = sc;
                      bestDev = dev;
                      best = [cx2, cy2];
                    }
                  };
                  const tryTot = (totX, totY) => tryStep(totX - s1x, totY - s1y);
                  const baseAng = Math.atan2(uy, ux);
                  for (let k = -10; k <= 10; k++) {
                    if (k === 0) continue;
                    const ang = baseAng + (k * Math.PI) / 16;
                    tryStep(Math.cos(ang) * floor - dx, Math.sin(ang) * floor - dy);
                  }
                  const c0x = bIt.ox + bo0[0] - rIt.x;
                  const c0y = bIt.oy + bo0[1] - rIt.y;
                  const c0d = Math.hypot(c0x, c0y);
                  if (c0d > 1e-4 && c0d < floor + bCap && c0d > Math.abs(floor - bCap)) {
                    const a = (bCap * bCap - floor * floor + c0d * c0d) / (2 * c0d);
                    const h = Math.sqrt(Math.max(0, bCap * bCap - a * a));
                    const ex = -c0x / c0d;
                    const ey = -c0y / c0d;
                    tryTot(ex * a - ey * h, ey * a + ex * h);
                    tryTot(ex * a + ey * h, ey * a - ex * h);
                  }
                  if (bestD < floor - 1e-4) {
                    for (let k = 0; k < 24; k++) {
                      const ang = (k * Math.PI * 2) / 24;
                      tryTot(Math.cos(ang) * bCap, Math.sin(ang) * bCap);
                    }
                  }
                };
                searchAround(keepGives);
                if (keepGives && scale < 1.4 && bestD < floor - 1e-4) searchAround(false);
              }
              [bDx, bDy] = best;
            } else {
              const baseAirFloor = Math.min(bodiesApart(rIt.p, bIt.p) * scale, 0.62 * scale);
              const isLeanOnly = d >= baseAirFloor - 1e-4;
              const bv = rawDir(bIt);
              const rv = rawDir(rIt);
              const rSp = Math.hypot(rIt.p.vx || 0, rIt.p.vy || 0);
              const bSp = Math.hypot(bIt.p.vx || 0, bIt.p.vy || 0);
              let bxDir = ux;
              let byDir = uy;
              if (rv && rSp > 1.5 && bSp < rSp * 0.6 && ux * rv[0] + uy * rv[1] > 0.35) {
                const dot = ux * rv[0] + uy * rv[1];
                let px = ux - dot * rv[0];
                let py = uy - dot * rv[1];
                let pl = Math.hypot(px, py);
                if (pl < 0.25) {
                  px = -rv[1];
                  py = rv[0];
                  pl = 1;
                }
                bxDir = px / pl;
                byDir = py / pl;
              }
              const [ebx, eby] = bShare > 0 ? nonBack(bxDir, byDir, bv, bxDir, byDir) : [0, 0];
              const rPrefX = bShare > 0 ? -ebx : -ux;
              const rPrefY = bShare > 0 ? -eby : -uy;
              const [erx, ery] = rShare > 0 ? nonBack(-ux, -uy, rv, rPrefX, rPrefY) : [0, 0];
              const solve = (rs, bs) => {
                const sx = ebx * bs - erx * rs;
                const sy = eby * bs - ery * rs;
                const a = sx * sx + sy * sy;
                if (a < 0.16) return null;
                const B = 2 * (dx * sx + dy * sy);
                if (B < -0.05 * Math.sqrt(a) * Math.max(d, 0.1)) return null;
                const C = d * d - floor * floor;
                const t = (-B + Math.sqrt(Math.max(0, B * B - 4 * a * C))) / (2 * a);
                if (!(t > 0)) return null;
                const rSlide = ro && ro0 ? Math.hypot(ro[0] + erx * rs * t - ro0[0], ro[1] + ery * rs * t - ro0[1]) : rs * t;
                const bSlide = bo && bo0 ? Math.hypot(bo[0] + ebx * bs * t - bo0[0], bo[1] + eby * bs * t - bo0[1]) : bs * t;
                return { t, bs, rs, rSlide, bSlide, maxStep: Math.max(bs * t, rs * t) };
              };
              const maxCompact = (floor - d) * 1.6 + 0.08;
              let best = solve(rShare, bShare);
              if (!best || best.rSlide > rCap || best.bSlide > bCap || best.maxStep > maxCompact) {
                const bOnly = bShare > 0 ? solve(0, 1) : null;
                if (bOnly && bOnly.maxStep <= floor && bOnly.bSlide <= bCap && (!best || best.rSlide > rCap || best.maxStep > maxCompact)) {
                  best = bOnly;
                }
              }
              if (best && best.maxStep <= floor) {
                [bDx, bDy] = capStep(bo, bo0, ebx * best.bs * best.t, eby * best.bs * best.t, bCap);
                [rDx, rDy] = capStep(ro, ro0, erx * best.rs * best.t, ery * best.rs * best.t, rCap);
              } else if (!isLeanOnly) {
                const need = usedPrev ? floor - (dx * ux + dy * uy) : floor - d;
                if (!(need > 0)) return;
                [bDx, bDy] = capStep(bo, bo0, ebx * need * bShare, eby * need * bShare, bCap);
                [rDx, rDy] = capStep(ro, ro0, erx * need * rShare, ery * need * rShare, rCap);
              }
              const trimGuard = min3Guard;
              const rPred = scale >= 1.4;
              [bDx, bDy] = rayTrimFromOthers(bIt, bDx, bDy, rIt.p.id, trimGuard, false, true);
              [rDx, rDy] = rayTrimFromOthers(rIt, rDx, rDy, bIt.p.id, trimGuard, false, rPred);
              if (bo && bo0) {
                [bDx, bDy] = clampNonBack(bIt, bo, bo0, bDx, bDy);
                [bDx, bDy] = rayTrimFromOthers(bIt, bDx, bDy, rIt.p.id, trimGuard, false, true);
                [bDx, bDy] = capStep(bo, bo0, bDx, bDy, bCap);
                [bDx, bDy] = rayTrimFromOthers(bIt, bDx, bDy, rIt.p.id, trimGuard, false, true);
              }
              if (ro && ro0) {
                [rDx, rDy] = clampNonBack(rIt, ro, ro0, rDx, rDy);
                [rDx, rDy] = rayTrimFromOthers(rIt, rDx, rDy, bIt.p.id, trimGuard, false, rPred);
                [rDx, rDy] = capStep(ro, ro0, rDx, rDy, rCap);
                [rDx, rDy] = rayTrimFromOthers(rIt, rDx, rDy, bIt.p.id, trimGuard, false, rPred);
              }
              const searchAir = (who, o, o0, skipId, cap, vDir, sign, curX, curY, target, noSlow) => {
                const refDx = sign > 0 ? dx - rDx : dx + bDx;
                const refDy = sign > 0 ? dy - rDy : dy + bDy;
                let bestX = curX;
                let bestY = curY;
                const initD = Math.hypot(refDx + sign * curX, refDy + sign * curY);
                let bestD = initD;
                if (bestD >= target - 1e-4) return [bestX, bestY];
                let bestDev = Math.hypot(curX, curY);
                const maxOff = Math.max(Math.hypot(o[0], o[1]), target * 1.15);
                const s1x = o[0] - o0[0];
                const s1y = o[1] - o0[1];
                const tryStep = (sx2, sy2) => {
                  let [cx2, cy2] = rayTrimFromOthers(who, sx2, sy2, skipId, trimGuard, false, true);
                  [cx2, cy2] = clampNonBack(who, o, o0, cx2, cy2);
                  [cx2, cy2] = rayTrimFromOthers(who, cx2, cy2, skipId, trimGuard, false, true);
                  [cx2, cy2] = capStep(o, o0, cx2, cy2, cap);
                  [cx2, cy2] = rayTrimFromOthers(who, cx2, cy2, skipId, trimGuard, false, true);
                  if (noSlow && vDir && cx2 * vDir[0] + cy2 * vDir[1] < -1e-4) return;
                  if (Math.hypot(o[0] + cx2, o[1] + cy2) > maxOff + 1e-4) return;
                  const nd = Math.hypot(refDx + sign * cx2, refDy + sign * cy2);
                  const dev = Math.hypot(cx2, cy2);
                  const clearsNow = bestD >= target - 1e-4;
                  const clearsCand = nd >= target - 1e-4;
                  if (!clearsCand && nd - initD < 0.5 * Math.hypot(cx2 - curX, cy2 - curY)) return;
                  const better = clearsCand && clearsNow
                    ? dev < bestDev - 1e-4
                    : clearsCand && !clearsNow
                      ? true
                      : !clearsNow && nd > bestD + 1e-4;
                  if (better) {
                    bestD = nd;
                    bestDev = dev;
                    bestX = cx2;
                    bestY = cy2;
                  }
                };
                const tryTot = (totX, totY) => tryStep(totX - s1x, totY - s1y);
                const baseAng = Math.atan2(sign * uy, sign * ux);
                for (let k = -10; k <= 10; k++) {
                  if (k === 0) continue;
                  const ang = baseAng + (k * Math.PI) / 16;
                  tryStep(sign * (Math.cos(ang) * target - refDx), sign * (Math.sin(ang) * target - refDy));
                }
                const c0x = sign * (refDx - sign * s1x);
                const c0y = sign * (refDy - sign * s1y);
                const c0d = Math.hypot(c0x, c0y);
                if (c0d > 1e-4 && c0d < target + cap && c0d > Math.abs(target - cap)) {
                  const a = (cap * cap - target * target + c0d * c0d) / (2 * c0d);
                  const h = Math.sqrt(Math.max(0, cap * cap - a * a));
                  const ex = -c0x / c0d;
                  const ey = -c0y / c0d;
                  tryTot(ex * a - ey * h, ey * a + ex * h);
                  tryTot(ex * a + ey * h, ey * a - ex * h);
                }
                if (bestD < target - 1e-4) {
                  for (let k = 0; k < 24; k++) {
                    const ang = (k * Math.PI * 2) / 24;
                    tryTot(Math.cos(ang) * cap, Math.sin(ang) * cap);
                  }
                }
                return [bestX, bestY];
              };
              const airNear = Math.min(floor, baseAirFloor, (pDt > 1 / 60 + 1e-4 ? 0.48 : 0.44) * scale);
              const airSearchTargetB = Math.min(floor, baseAirFloor);
              if (!isLeanOnly && bo && bo0 && bShare > 0) {
                const adB = Math.hypot(dx + bDx - rDx, dy + bDy - rDy);
                if (adB < airNear - 1e-4) {
                  [bDx, bDy] = searchAir(bIt, bo, bo0, rIt.p.id, bCap, bv, 1, bDx, bDy, airSearchTargetB, false);
                }
              }
              if (!rIt.fixed && ro && ro0) {
                const adx = dx + bDx - rDx;
                const ady = dy + bDy - rDy;
                const ad = Math.hypot(adx, ady);
                const wantFloor = isLeanOnly ? floor : Math.max(baseAirFloor, Math.min(floor, 0.66 * scale));
                if (ad < wantFloor - 1e-4) {
                  let [ex2, ey2] = rShare > 0 ? [erx, ery] : nonBack(-ux, -uy, rv, -ux, -uy);
                  const b2 = -(adx * ex2 + ady * ey2);
                  let t2 = 0;
                  if (b2 < -0.05 * Math.max(ad, 0.1)) {
                    const disc = Math.max(0, b2 * b2 - (ad * ad - wantFloor * wantFloor));
                    t2 = -b2 + Math.sqrt(disc);
                  } else {
                    const dl = Math.max(ad, 1e-6);
                    [ex2, ey2] = nonBack(-adx / dl, -ady / dl, rv, -adx / dl, -ady / dl);
                    const p2 = Math.abs(ex2 * (-adx / dl) + ey2 * (-ady / dl));
                    t2 = p2 > 0.35 ? (wantFloor - ad) / p2 : wantFloor - ad;
                  }
                  const rMid = [ro[0] + rDx, ro[1] + rDy];
                  let [exDx, exDy] = capStep(rMid, ro0, ex2 * t2, ey2 * t2, rCap);
                  const rTmp = { x: rIt.x + rDx, y: rIt.y + rDy, ox: rIt.ox, oy: rIt.oy, p: rIt.p, pose: rIt.pose };
                  [exDx, exDy] = rayTrimFromOthers(rTmp, exDx, exDy, bIt.p.id, trimGuard, false, rPred);
                  [exDx, exDy] = clampNonBack(rTmp, rMid, ro0, exDx, exDy);
                  [exDx, exDy] = rayTrimFromOthers(rTmp, exDx, exDy, bIt.p.id, trimGuard, false, rPred);
                  [exDx, exDy] = capStep(rMid, ro0, exDx, exDy, rCap);
                  [exDx, exDy] = rayTrimFromOthers(rTmp, exDx, exDy, bIt.p.id, trimGuard, false, rPred);
                  rDx += exDx;
                  rDy += exDy;
                  if (!isLeanOnly) {
                    const airSearchTargetR = Math.min(wantFloor, baseAirFloor);
                    const adR = Math.hypot(dx + bDx - rDx, dy + bDy - rDy);
                    if (adR < Math.min(wantFloor, airNear) - 1e-4) {
                      [rDx, rDy] = searchAir(rIt, ro, ro0, bIt.p.id, rCap, rv, -1, rDx, rDy, airSearchTargetR, true);
                    }
                  }
                }
              }
            }
            if (Math.hypot(bDx, bDy) > 1e-4) {
              shiftedByPair.add(bIt.p.id);
              const ps = pairShift.get(bIt.p.id) || [0, 0];
              ps[0] += bDx;
              ps[1] += bDy;
              pairShift.set(bIt.p.id, ps);
            }
            if (Math.hypot(rDx, rDy) > 1e-4) shiftedByPair.add(rIt.p.id);
            applyDelta(bIt, bDx, bDy);
            applyDelta(rIt, rDx, rDy);
        };
        const enforceFreePairs = () => {
          for (const [rIt, bIt] of freePairs) enforcePair(rIt, bIt);
        };
        // If pair clearance displaced a beaten blocker into an oncoming third
        // player's lane, allow only that displaced blocker to unwind its own
        // pairShift back toward its baseline path (strictly shrinking |ps|,
        // never past baseline, never into its own rusher or another third
        // player); bystanders and rushers never move here.
        const enforceShiftedBlockers = () => {
          if (!pairShift.size) return;
          for (const [rIt, bIt] of freePairs) {
            if (bIt.fixed) continue;
            const isLive = !(rIt.pose && rIt.pose.airFree);
            const ps = pairShift.get(bIt.p.id);
            const psLen = ps ? Math.hypot(ps[0], ps[1]) : 0;
            if (psLen <= (isLive ? 1e-4 : 0.08)) continue;
            const bo = off.get(bIt.p.id);
            const bo0 = prevOff.get(bIt.p.id);
            if (!bo || !bo0) continue;
            const bCap = isLive ? bCapLive : rCap;
            const px = -ps[0] / psLen;
            const py = -ps[1] / psLen;
            let bestMove = null;
            let bestDef = 0;
            for (const other of list) {
              if (other === bIt || other === rIt || (other.pose && other.pose.kind === "down")) continue;
              const rx = bIt.x - other.x;
              const ry = bIt.y - other.y;
              const d = Math.hypot(rx, ry);
              const guard = thirdClear(bIt, other);
              if (d >= guard) continue;
              const ax = d > 1e-3 ? rx / d : px;
              const ay = d > 1e-3 ? ry / d : py;
              const dotP = ax * px + ay * py;
              if (dotP < -0.10) continue;
              let ux = ax;
              let uy = ay;
              if (dotP < 0.25) {
                const k = 0.35 - dotP;
                const cx = ax + px * k;
                const cy = ay + py * k;
                const cl = Math.hypot(cx, cy);
                if (!(cl > 1e-4)) continue;
                ux = cx / cl;
                uy = cy / cl;
              }
              const maxUndo = -(ux * ps[0] + uy * ps[1]);
              if (maxUndo <= 1e-4) continue;
              const away = ux * ax + uy * ay;
              if (away <= 0.15) continue;
              if (guard - d > bestDef) {
                bestDef = guard - d;
                bestMove = [ux, uy, Math.min(maxUndo, (guard - d) / away)];
              }
            }
            if (!bestMove) continue;
            const [ux, uy, stepLen] = bestMove;
            const trimPairFloor = (dx, dy) => {
              const sL = Math.hypot(dx, dy);
              if (!(sL > 1e-9)) return [0, 0];
              const rx0 = bIt.x - rIt.x;
              const ry0 = bIt.y - rIt.y;
              const d0 = Math.hypot(rx0, ry0);
              const floorR = Math.min(d0, Math.max(0.51, 0.505 * scale));
              if (Math.hypot(rx0 + dx, ry0 + dy) >= floorR - 1e-4) return [dx, dy];
              const ux0 = dx / sL;
              const uy0 = dy / sL;
              const bDot = rx0 * ux0 + ry0 * uy0;
              if (bDot >= 0) return [0, 0];
              const c = rx0 * rx0 + ry0 * ry0 - floorR * floorR;
              const disc = bDot * bDot - c;
              const safeT = c <= 0 ? 0 : disc > 0 ? Math.max(0, -bDot - Math.sqrt(disc)) : 0;
              return [ux0 * safeT, uy0 * safeT];
            };
            const skipPair = scale <= 1.05 ? rIt.p.id : null;
            let [tx, ty] = rayTrimFromOthers(bIt, ux * stepLen, uy * stepLen, skipPair, 0, false, false);
            if (skipPair) [tx, ty] = trimPairFloor(tx, ty);
            [tx, ty] = capStep(bo, bo0, tx, ty, bCap);
            [tx, ty] = rayTrimFromOthers(bIt, tx, ty, skipPair, 0, false, false);
            if (skipPair) [tx, ty] = trimPairFloor(tx, ty);
            if (Math.hypot(tx, ty) > 1e-4) {
              applyDelta(bIt, tx, ty);
              ps[0] += tx;
              ps[1] += ty;
              if (Math.hypot(ps[0], ps[1]) <= 1e-4) pairShift.delete(bIt.p.id);
            }
          }
        };
        // An offset that is easing back never moves a man toward the other
        // man of his pair inside the pair's clearance. Only engages after
        // enforceFreePairs leaves a pair inside clearance and a Step-1
        // easing-back offset pulled it inward; trims against third players so
        // a third man in the way takes precedence.
        const snapMember = (it) => {
          const id = it.p.id;
          const o = off.get(id);
          const g = glides.get(id);
          const m = moved.get(id);
          const ps = pairShift.get(id);
          return {
            o: o ? [o[0], o[1]] : null,
            x: it.x,
            y: it.y,
            g: g ? [g[0], g[1]] : null,
            m: m ? [m[0], m[1]] : null,
            ps: ps ? [ps[0], ps[1]] : null,
            sh: shiftedByPair.has(id),
          };
        };
        const restoreMember = (it, snap) => {
          const id = it.p.id;
          const o = off.get(id);
          if (o && snap.o) { o[0] = snap.o[0]; o[1] = snap.o[1]; }
          it.x = snap.x;
          it.y = snap.y;
          if (snap.g) {
            const g = glides.get(id);
            if (g) { g[0] = snap.g[0]; g[1] = snap.g[1]; }
            else glides.set(id, [snap.g[0], snap.g[1]]);
          } else glides.delete(id);
          if (snap.m) moved.set(id, [snap.m[0], snap.m[1]]);
          else moved.delete(id);
          if (snap.ps) pairShift.set(id, [snap.ps[0], snap.ps[1]]);
          else pairShift.delete(id);
          if (snap.sh) shiftedByPair.add(id);
          else shiftedByPair.delete(id);
        };
        const step1Snaps = new Map();
        const guardPairReturn = () => {
          for (const [rIt, bIt] of freePairs) {
            const ro0 = prevOff.get(rIt.p.id);
            const bo0 = prevOff.get(bIt.p.id);
            const s1R = step1Snaps.get(rIt.p.id);
            const s1B = step1Snaps.get(bIt.p.id);
            if (!ro0 || !bo0 || !s1R || !s1B || !s1R.o || !s1B.o) continue;
            const postD = Math.hypot(bIt.x - rIt.x, bIt.y - rIt.y);
            const hdx = bIt.ox + bo0[0] - (rIt.ox + ro0[0]);
            const hdy = bIt.oy + bo0[1] - (rIt.oy + ro0[1]);
            const hd = Math.hypot(hdx, hdy);
            const s1dx = s1B.x - s1R.x;
            const s1dy = s1B.y - s1R.y;
            const s1d = Math.hypot(s1dx, s1dy);
            let ux = 0;
            let uy = 0;
            if (hd > 1e-3) {
              ux = hdx / hd;
              uy = hdy / hd;
            } else if (s1d > 1e-3) {
              ux = s1dx / s1d;
              uy = s1dy / s1d;
            } else {
              continue;
            }
            const clear = Math.min(freePairFloor(rIt, bIt, ux, uy), 0.56);
            if (postD >= clear - 1e-4) continue;
            if (s1d >= hd - 1e-4) continue;
            const bIn = (s1B.o[0] - bo0[0]) * bo0[0] + (s1B.o[1] - bo0[1]) * bo0[1] < -1e-9
              ? -((s1B.o[0] - bo0[0]) * ux + (s1B.o[1] - bo0[1]) * uy) : 0;
            const rIn = (s1R.o[0] - ro0[0]) * ro0[0] + (s1R.o[1] - ro0[1]) * ro0[1] < -1e-9
              ? -((s1R.o[0] - ro0[0]) * -ux + (s1R.o[1] - ro0[1]) * -uy) : 0;
            if (bIn <= 1e-9 && rIn <= 1e-9) continue;
            const afterR = snapMember(rIt);
            const afterB = snapMember(bIt);
            restoreMember(rIt, s1R);
            restoreMember(bIt, s1B);
            const ro = off.get(rIt.p.id);
            const bo = off.get(bIt.p.id);
            const isLive = !(rIt.pose && rIt.pose.airFree);
            let movedAny = false;
            const blockReturn = (who, partner, o, o0, ax, ay, isLiveR, cap) => {
              if (who.fixed) return;
              const dox = o[0] - o0[0];
              const doy = o[1] - o0[1];
              if (dox * o0[0] + doy * o0[1] >= -1e-9) return;
              const inward = -(dox * ax + doy * ay);
              if (inward <= 1e-9) return;
              const curD = Math.hypot(bIt.x - rIt.x, bIt.y - rIt.y);
              if (curD >= clear - 1e-4) return;
              let push = Math.min(inward, clear - curD);
              if (push <= 1e-9) return;
              if (isLiveR && who.pose && who.pose.freed) {
                const [qx, qy] = who.pose.freed.to;
                const dQ = ax * qx + ay * qy;
                if (dQ > 1e-6) {
                  const maxQ = Math.max(0, o0[0] * qx + o0[1] * qy);
                  const curQ = o[0] * qx + o[1] * qy;
                  push = Math.min(push, Math.max(0, (maxQ - curQ) / dQ));
                  if (push <= 1e-9) return;
                }
              }
              const predG = who === bIt ? 2 : false;
              let [tx, ty] = rayTrimFromOthers(who, ax * push, ay * push, partner.p.id, 0, false, predG);
              if (!isLive && who === rIt) [tx, ty] = clampNonBack(who, o, o0, tx, ty);
              [tx, ty] = capStep(o, o0, tx, ty, cap);
              [tx, ty] = rayTrimFromOthers(who, tx, ty, partner.p.id, 0, false, predG);
              if (Math.hypot(tx, ty) > 1e-6) {
                applyDelta(who, tx, ty);
                movedAny = true;
                if (who === bIt) {
                  shiftedByPair.add(who.p.id);
                  const ps = pairShift.get(who.p.id);
                  if (ps) { ps[0] += tx; ps[1] += ty; } else pairShift.set(who.p.id, [tx, ty]);
                }
              }
            };
            blockReturn(bIt, rIt, bo, bo0, ux, uy, false, isLive ? bCapLive : rCap);
            blockReturn(rIt, bIt, ro, ro0, -ux, -uy, isLive, rCap);
            if (!movedAny) {
              restoreMember(rIt, afterR);
              restoreMember(bIt, afterB);
              continue;
            }
            enforcePair(rIt, bIt);
            const retryD = Math.hypot(bIt.x - rIt.x, bIt.y - rIt.y);
            if (retryD <= postD + 1e-4) {
              restoreMember(rIt, afterR);
              restoreMember(bIt, afterB);
            }
          }
        };
        // Redirect a beaten blocker's give-way target (`aim`) away from any
        // third player in his give-way lane (and unwind air-free rushers off
        // third players) before partner floor enforcement.
        const segPtDist = (ax, ay, bx, by, px, py) => {
          const dx = bx - ax;
          const dy = by - ay;
          const l2 = dx * dx + dy * dy;
          const t = l2 > 1e-12 ? clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1) : 0;
          return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
        };
        const redirectGiveWay = () => {
          const movable = [];
          const blockerSet = new Set();
          for (const [rIt, bIt] of freePairs) {
            const isLive = !(rIt.pose && rIt.pose.airFree);
            if (!bIt.fixed && !blockerSet.has(bIt.p.id)) {
              blockerSet.add(bIt.p.id);
              movable.push({ it: bIt, partner: rIt, cap: isLive ? bCapLive : rCap, isLive });
            }
          }
          if (!movable.length) return;
          const reach = (BY.gives + BY.far) * scale;
          const vRawOf = (it) => {
            const pr = prevRaw.get(it.p.id);
            if (pr && pDt > 1e-6) return [(it.ox - pr[0]) / pDt, (it.oy - pr[1]) / pDt];
            return [it.p.vx || 0, it.p.vy || 0];
          };
          const vSimOf = (it) => [it.p.vx || 0, it.p.vy || 0];
          for (let pass = 0; pass < 2; pass++) {
            for (const m of movable) {
              const who = m.it;
              const wo = off.get(who.p.id);
              const wo0 = prevOff.get(who.p.id);
              if (!wo || !wo0) continue;
              const bp = blockerPre ? blockerPre.get(who.p.id) : null;
              const isLiveGive = !!(bp && bp.going && !bp.steps);
              if (!isLiveGive) redir.delete(who.p.id);
              const prevRedir = isLiveGive ? redir.get(who.p.id) || null : null;
              const curOffLen = Math.hypot(wo[0], wo[1]);
              const prevOffLen = Math.hypot(wo0[0], wo0[1]);
              const aim0 = bp && bp.aim ? bp.aim : [wo[0], wo[1]];
              const aim0Len = Math.hypot(aim0[0], aim0[1]);
              const gaPose = isLiveGive && who.pose && who.pose.givesAll ? who.pose.givesAll : null;
              const g0 = gaPose ? [gaPose[0] * scale, gaPose[1] * scale] : aim0;
              const g0Len = Math.hypot(g0[0], g0[1]);
              if (curOffLen <= 0.03 && prevOffLen <= 0.03 && aim0Len <= 0.03 && g0Len <= 0.03) {
                redir.delete(who.p.id);
                continue;
              }
              const prevBackHemi = !!(prevRedir && (prevRedir[0] * g0[0] + prevRedir[1] * g0[1] < 0 || Math.hypot(prevRedir[0] - aim0[0], prevRedir[1] - aim0[1]) > 0.65 * scale));
              const wpx = who.ox + wo0[0];
              const wpy = who.oy + wo0[1];
              const t0x = who.ox + aim0[0];
              const t0y = who.oy + aim0[1];
              const [wvx, wvy] = vRawOf(who);
              const [wsvx, wsvy] = vSimOf(who);
              const topAside = isLiveGive ? BY.rate * STEPS_ASIDE[2] : Math.min(m.cap / Math.max(pDt, 1e-6), BY.rate);
              const checks = [];
              let hasLiveBlock = false;
              let hasAirPush = false;
              let hasAirRawHit = false;
              let hasPostLiveFut = false;
              const SYNC_TRIG = [0.06, 0.12, 0.18, 0.24, 0.30, 0.36];
              const SYNC_LONG = [0.06, 0.12, 0.18, 0.24, 0.30, 0.36, 0.44, 0.52, 0.62];
              for (const other of list) {
                if (other === who || other === m.partner) continue;
                if (other.pose && other.pose.kind === "down") continue;
                const gGive = giveGuard(who, other);
                const gThird = thirdClear(who, other);
                const dBase = Math.hypot(who.x - other.x, who.y - other.y);
                const g0x = who.ox + g0[0], g0y = who.oy + g0[1];
                const dSegAim = isLiveGive
                  ? segPtDist(wpx, wpy, t0x, t0y, other.x, other.y)
                  : dBase;
                const dSeg = isLiveGive && g0Len > aim0Len + 0.05
                  ? Math.min(dSegAim, segPtDist(wpx, wpy, g0x, g0y, other.x, other.y))
                  : dSegAim;
                if (Math.min(dBase, dSeg) > gGive + reach + 1.8) continue;
                const oo0 = prevOff.get(other.p.id);
                const opx = other.ox + (oo0 ? oo0[0] : 0);
                const opy = other.oy + (oo0 ? oo0[1] : 0);
                const dPrev = Math.hypot(wpx - opx, wpy - opy);
                const dRaw = Math.hypot(who.ox - other.ox, who.oy - other.oy);
                const [ovx, ovy] = vRawOf(other);
                const [osvx, osvy] = vSimOf(other);
                const odvx = pDt > 1e-6 ? (other.x - opx) / pDt : ovx;
                const odvy = pDt > 1e-6 ? (other.y - opy) / pDt : ovy;
                const rvx1 = ovx - wvx, rvy1 = ovy - wvy;
                const rvx2 = osvx - wsvx, rvy2 = osvy - wsvy;
                const rvx3 = odvx - wvx, rvy3 = odvy - wvy;
                const spd1 = Math.hypot(rvx1, rvy1), spd2 = Math.hypot(rvx2, rvy2), spd3 = Math.hypot(rvx3, rvy3);
                const fast1 = spd1 > 0.8, fast2 = spd2 > 0.8, fast3 = spd3 > 0.8;
                const sameSide = other.p.side === who.p.side;
                const h1 = spd1 > 2.2 ? 0.36 : 0.24;
                const h2 = spd2 > 2.2 ? 0.36 : 0.24;
                const h3 = spd3 > 2.2 ? 0.36 : 0.24;
                const f1x = fast1 ? other.x + rvx1 * h1 : other.x;
                const f1y = fast1 ? other.y + rvy1 * h1 : other.y;
                const f2x = fast2 ? other.x + rvx2 * h2 : other.x;
                const f2y = fast2 ? other.y + rvy2 * h2 : other.y;
                const f3x = fast3 ? other.x + rvx3 * h3 : other.x;
                const f3y = fast3 ? other.y + rvy3 * h3 : other.y;
                const rayDist = (px, py) => {
                  let bestD = Math.hypot(px - other.x, py - other.y);
                  if (fast1) bestD = Math.min(bestD, segPtDist(other.x, other.y, f1x, f1y, px, py));
                  if (fast2) bestD = Math.min(bestD, segPtDist(other.x, other.y, f2x, f2y, px, py));
                  if (fast3) bestD = Math.min(bestD, segPtDist(other.x, other.y, f3x, f3y, px, py));
                  return bestD;
                };
                const maxSpd = Math.max(spd1, spd2, spd3);
                const rvxUse = spd2 >= spd3 ? rvx2 : rvx3;
                const rvyUse = spd2 >= spd3 ? rvy2 : rvy3;
                const spdUse = Math.hypot(rvxUse, rvyUse);
                const timeSyncMin = (sx, sy, tx, ty, taus = SYNC_TRIG) => {
                  const gdx = tx - sx, gdy = ty - sy;
                  const gdl = Math.hypot(gdx, gdy);
                  let bestD = Math.hypot(sx - other.x, sy - other.y);
                  for (const tau of taus) {
                    const step = gdl > 1e-6 ? Math.min(gdl, topAside * tau) : 0;
                    const wx = gdl > 1e-6 ? sx + (gdx / gdl) * step : sx;
                    const wy = gdl > 1e-6 ? sy + (gdy / gdl) * step : sy;
                    const ox1 = other.x + rvxUse * tau;
                    const oy1 = other.y + rvyUse * tau;
                    const d1 = Math.hypot(wx - ox1, wy - oy1);
                    if (d1 < bestD) bestD = d1;
                    if (fast1) {
                      const d2 = Math.hypot(wx - (other.x + rvx1 * tau), wy - (other.y + rvy1 * tau));
                      if (d2 < bestD) bestD = d2;
                    }
                  }
                  return bestD;
                };
                const dFutBase = rayDist(who.x, who.y);
                const dFutPrev = rayDist(wpx, wpy);
                const dSyncBase = timeSyncMin(wpx, wpy, isLiveGive ? t0x : who.x, isLiveGive ? t0y : who.y, SYNC_TRIG);
                const dSyncRaw = timeSyncMin(who.ox, who.oy, who.ox, who.oy, SYNC_TRIG);
                const o18x = other.x + (fast3 ? rvx3 : fast2 ? rvx2 : rvx1) * 0.18;
                const o18y = other.y + (fast3 ? rvy3 : fast2 ? rvy2 : rvy1) * 0.18;
                const dSeg18Aim = isLiveGive
                  ? segPtDist(wpx, wpy, t0x, t0y, o18x, o18y)
                  : dBase;
                const dSeg18 = isLiveGive && g0Len > aim0Len + 0.05
                  ? Math.min(dSeg18Aim, segPtDist(wpx, wpy, g0x, g0y, o18x, o18y))
                  : dSeg18Aim;
                const pushGate = prevRedir ? gGive : isLiveGive ? Math.min(gGive, 0.65 * scale) : (wasRedir.has(who.p.id) ? gGive : Math.min(gGive, 0.65 * scale));
                const pushedNow =
                  dBase < pushGate - 1e-4 &&
                  ((dRaw >= dBase + 0.12 - 1e-4 && dRaw >= 0.25) ||
                    (!isLiveGive && dBase < Math.min(gGive, 0.56 * scale) - 1e-4 && prevOffLen > 0.15 * scale && dPrev >= 0.45 * scale && dBase < dPrev - 0.005 && dRaw >= dBase - 0.05));
                const liveSegHit =
                  isLiveGive &&
                  Math.max(aim0Len, g0Len) > 0.15 * scale &&
                  dRaw >= dBase - 0.02 &&
                  dRaw >= 0.30 &&
                  ((dBase < gGive - 1e-4 &&
                    dSeg < Math.min(gGive, 0.68 * scale) - 1e-4 &&
                    dSeg18 < Math.min(gGive, 0.68 * scale) - 1e-4 &&
                    dRaw >= dSeg + 0.12 - 1e-4 &&
                    (dRaw >= dBase + 0.08 - 1e-4 || (dSeg < 0.56 * scale && dRaw >= dSeg + 0.18 - 1e-4))) ||
                    (dBase < gGive + 0.45 * scale &&
                      dSeg < 0.56 * scale - 1e-4 &&
                      dSeg18 < 0.56 * scale - 1e-4 &&
                      dRaw >= dSeg + 0.25 - 1e-4));
                const futToward =
                  (who.x - other.x) * rvx2 + (who.y - other.y) * rvy2 > 0 ||
                  (t0x - other.x) * rvx2 + (t0y - other.y) * rvy2 > 0 ||
                  (who.x - other.x) * rvx3 + (who.y - other.y) * rvy3 > 0 ||
                  (t0x - other.x) * rvx3 + (t0y - other.y) * rvy3 > 0;
                const liveFutHit =
                  isLiveGive &&
                  sameSide &&
                  maxSpd > 2.2 &&
                  dBase < gGive + 0.55 * scale &&
                  futToward &&
                  ((dSyncBase < Math.min(gGive, 0.62 * scale) - 1e-4 &&
                    dRaw >= 0.42 * scale &&
                    dSyncRaw >= dSyncBase + 0.12 - 1e-4) ||
                    (prevOffLen > 0.35 * scale &&
                      bodiesApart(who.p, other.p) < 0.85 &&
                      dPrev >= 0.58 * scale &&
                      dSyncBase < 0.52 * scale - 1e-4 &&
                      dPrev >= dSyncBase + 0.15 * scale));
                const fadingGive = isLiveGive && g0Len < prevOffLen * 0.65 && g0Len < 0.45 * scale;
                const dRawSeg = prevRedir ? segPtDist(wpx, wpy, who.ox, who.oy, other.x, other.y) : Infinity;
                const redirHold =
                  !!prevRedir &&
                  isLiveGive &&
                  (dSeg < gGive - 1e-4 ||
                    dSeg18 < gGive - 1e-4 ||
                    (prevBackHemi && dRawSeg < gGive - 1e-4) ||
                    (sameSide && maxSpd > 2.2 && dSyncBase < Math.min(gGive, 0.66 * scale) - 1e-4 && futToward));
                const postLiveFutHit =
                  (!isLiveGive || fadingGive) &&
                  m.isLive &&
                  sameSide &&
                  prevOffLen > 0.35 * scale &&
                  maxSpd > 2.2 &&
                  dBase < gGive + 0.55 * scale &&
                  dRaw >= 0.55 * scale &&
                  ((dSyncBase < 0.66 * scale - 1e-4 && dSyncRaw >= dSyncBase + 0.12 - 1e-4) ||
                    (dBase < gGive - 1e-4 && dBase < dPrev - 0.005)) &&
                  ((who.x - other.x) * rvx2 + (who.y - other.y) * rvy2 > 0 ||
                    (who.x - other.x) * rvx3 + (who.y - other.y) * rvy3 > 0);
                // Air/post-live raw overlap: only when !isLiveGive so live give-way is never perturbed.
                const airRawHit =
                  !isLiveGive &&
                  sameSide &&
                  prevOffLen > 0.35 * scale &&
                  dRaw < 0.38 * scale &&
                  ((bodiesApart(who.p, other.p) < 0.85 &&
                    dBase < 0.62 * scale - 1e-4 &&
                    dPrev >= 0.25 * scale &&
                    (dPrev >= 0.45 * scale || dBase < 0.54 * scale) &&
                    (dBase < dPrev - 0.002 || dBase < 0.54 * scale)) ||
                    (dBase < 0.52 * scale - 1e-4 && dRaw >= dBase + 0.12 - 1e-4 && dRaw >= 0.25));
                const airHoldHit =
                  !isLiveGive &&
                  sameSide &&
                  bodiesApart(who.p, other.p) < 0.85 &&
                  prevOffLen > 0.35 * scale &&
                  prevOffLen <= reach + 0.05 &&
                  dRaw < 0.46 * scale &&
                  dBase < 0.56 * scale - 1e-4 &&
                  dPrev >= 0.50 * scale &&
                  dBase < dPrev - 0.002;
                const isCrowded = pushedNow || liveSegHit || liveFutHit || redirHold || postLiveFutHit || airRawHit || airHoldHit;
                if (isLiveGive && (pushedNow || liveSegHit || liveFutHit || redirHold)) hasLiveBlock = true;
                if (!isLiveGive && (pushedNow || postLiveFutHit)) hasAirPush = true;
                if (postLiveFutHit) hasPostLiveFut = true;
                if (airRawHit || airHoldHit) hasAirRawHit = true;
                const shareOther = pass === 0 && blockerSet.has(other.p.id) && (pushedNow || liveSegHit);
                const refD = Math.min(dPrev, dBase);
                const reqNow = pushedNow || liveSegHit || liveFutHit || redirHold || postLiveFutHit
                  ? shareOther
                    ? Math.min(gGive, Math.max(dBase, dSeg) + (gGive - Math.min(dBase, dSeg)) * 0.85)
                    : gGive
                  : (airRawHit || airHoldHit)
                    ? Math.min(gGive, 0.70 * scale)
                    : isLiveGive
                      ? Math.min(gGive, Math.max(gThird, 0.62 * scale, dBase, dPrev))
                      : Math.min(gGive, Math.max(gThird, dBase, dPrev));
                const reqFut = (pushedNow || liveSegHit || liveFutHit || redirHold || postLiveFutHit || airRawHit || airHoldHit) && (fast1 || fast2 || fast3)
                  ? ((airRawHit || airHoldHit) ? Math.min(gGive, 0.68 * scale) : gGive)
                  : (fast1 || fast2 || fast3)
                    ? Math.min(gGive, dFutPrev)
                    : 0;
                const useTimeSync = liveFutHit || postLiveFutHit || (isLiveGive && sameSide && maxSpd > 2.2);
                const longTrack = isLiveGive && sameSide && maxSpd > 2.2 && futToward && (liveFutHit || redirHold);
                const baseThirdFloor = Math.max(0.54 * scale, gThird);
                const hardFloor = isCrowded
                  ? Math.min(dBase, dPrev, baseThirdFloor)
                  : (Math.min(dBase, dPrev) < baseThirdFloor
                    ? Math.min(gGive, Math.max(dBase, dPrev))
                    : baseThirdFloor);
                checks.push({ other, gGive, gThird, dBase, dPrev, dRaw, refD, opx, opy, dFutBase, dFutPrev, dSyncBase, rayDist, timeSyncMin, useTimeSync, longTrack, rvxUse, rvyUse, spdUse, isCrowded, pushedNow, airRawHit: airRawHit || airHoldHit, reqNow, reqFut, hardFloor });
              }
              const rIt = m.partner;
              const pdx0 = who.x - rIt.x;
              const pdy0 = who.y - rIt.y;
              const dPBase = Math.hypot(pdx0, pdy0);
              const pFloor = freePairFloor(rIt, who, dPBase > 1e-4 ? -pdx0 / dPBase : 0, dPBase > 1e-4 ? -pdy0 / dPBase : 0);
              const pHardFloor = Math.min(dPBase, Math.max(pFloor + (scale >= 1.4 && !isLiveGive ? 0.12 : 0.04), 0.58 * scale));
              const [rvxP1, rvyP1] = vRawOf(rIt);
              const [rvxP2, rvyP2] = vSimOf(rIt);
              const prvx2 = rvxP2 - wsvx, prvy2 = rvyP2 - wsvy;
              const pH = !isLiveGive ? 0.42 : 0.28;
              const rFx1 = rIt.x + (rvxP1 - wvx) * pH, rFy1 = rIt.y + (rvyP1 - wvy) * pH;
              const rFx2 = rIt.x + prvx2 * pH, rFy2 = rIt.y + prvy2 * pH;
              const rTo = isLiveGive && rIt.pose && rIt.pose.freed && rIt.pose.freed.to ? rIt.pose.freed.to : null;
              const rToLen = rTo ? Math.min(0.85 * scale, Math.max(0.35 * scale, Math.hypot(rvxP2, rvyP2) * 0.35)) : 0;
              const pRayDist = (px, py) => Math.min(
                segPtDist(rIt.x, rIt.y, rFx1, rFy1, px, py),
                segPtDist(rIt.x, rIt.y, rFx2, rFy2, px, py),
              );
              const pLaneDist = (px, py) => rTo ? segPtDist(rIt.x, rIt.y, rIt.x + rTo[0] * rToLen, rIt.y + rTo[1] * rToLen, px, py) : Infinity;
              const dPFutBase = pRayDist(who.x, who.y);
              const pRetDist0 = Math.min(
                segPtDist(wpx, wpy, t0x, t0y, rIt.x, rIt.y),
                segPtDist(wpx, wpy, t0x, t0y, rIt.x + prvx2 * 0.30, rIt.y + prvy2 * 0.30),
              );
              const pRetBlocked = !!(prevRedir && isLiveGive && pRetDist0 < pFloor + 0.10 * scale);
              if (pRetBlocked) hasLiveBlock = true;
              if (!hasLiveBlock && !hasAirPush && !hasAirRawHit && !hasPostLiveFut) {
                redir.delete(who.p.id);
                continue;
              }
              const pFutFloor = Math.min(pFloor, dPFutBase);
              // Beaten blocker: simulate 1-frame step from (wo0, gInit) toward candidate target aim.
              const gInitRaw = bp && bp.g0 ? bp.g0 : bp && bp.m0 ? bp.m0 : [0, 0];
              // Project out any stale inward glide velocity pointing straight
              // into a crowded neighbor so stepAside can brake without snapping.
              const gInit = [gInitRaw[0], gInitRaw[1]];
              for (const c of checks) {
                if (!c.isCrowded) continue;
                const nx = c.other.x - wpx, ny = c.other.y - wpy;
                const nl = Math.hypot(nx, ny);
                if (nl > 1e-4) {
                  const into = (gInit[0] * nx + gInit[1] * ny) / nl;
                  if (into > 0) {
                    gInit[0] -= (nx / nl) * into;
                    gInit[1] -= (ny / nl) * into;
                  }
                }
              }
              const baseTop = bp ? bp.top : EASES_APART;
              const directCapStep = (!isLiveGive && (hasAirRawHit || hasPostLiveFut || (hasAirPush && prevOffLen > 0.30 * scale))) || (isLiveGive && hasPostLiveFut);
              const simStep = (tx, ty) => {
                const oSim = [wo0[0], wo0[1]];
                const gSim = [gInit[0], gInit[1]];
                const tL = Math.hypot(tx, ty);
                const useDirect = directCapStep && (hasAirRawHit || hasPostLiveFut || tL <= prevOffLen + 1e-4);
                if (useDirect) {
                  const sdx = tx - wo0[0], sdy = ty - wo0[1];
                  const sl = Math.hypot(sdx, sdy);
                  const maxStep = m.cap;
                  const step = Math.min(sl, maxStep);
                  if (sl > 1e-9) {
                    oSim[0] = wo0[0] + (sdx / sl) * step;
                    oSim[1] = wo0[1] + (sdy / sl) * step;
                  }
                  gSim[0] = (oSim[0] - wo0[0]) / pDt;
                  gSim[1] = (oSim[1] - wo0[1]) / pDt;
                  return { oSim, gSim };
                }
                const useTop = !isLiveGive && tL >= prevOffLen - 1e-4 ? Math.max(baseTop, EASES_APART) : topAside;
                stepAside(oSim, gSim, tx - oSim[0], ty - oSim[1], useTop, pDt, null);
                const sdx = oSim[0] - wo0[0], sdy = oSim[1] - wo0[1];
                const sl = Math.hypot(sdx, sdy);
                if (sl > m.cap) {
                  const k = m.cap / sl;
                  oSim[0] = wo0[0] + sdx * k;
                  oSim[1] = wo0[1] + sdy * k;
                  gSim[0] = (oSim[0] - wo0[0]) / pDt;
                  gSim[1] = (oSim[1] - wo0[1]) / pDt;
                }
                return { oSim, gSim };
              };
              const baseCap = Math.min(reach, Math.max(aim0Len, g0Len, 0.01));
              const gUx = g0Len > 1e-4 ? g0[0] / g0Len : 1;
              const gUy = g0Len > 1e-4 ? g0[1] / g0Len : 0;
              const scoreTarget = (tx, ty, isBase = false, maxOffCap = reach, laneMeta = null) => {
                const tOffL = Math.hypot(tx, ty);
                if (!isBase && tOffL > maxOffCap + 1e-4) return null;
                const { oSim, gSim } = isBase ? { oSim: [wo[0], wo[1]], gSim: glides.get(who.p.id) ? [...glides.get(who.p.id)] : [...gInitRaw] } : simStep(tx, ty);
                const sx = who.ox + oSim[0], sy = who.oy + oSim[1];
                const Tx = who.ox + tx, Ty = who.oy + ty;
                if (!isBase && Math.hypot(sx - rIt.x, sy - rIt.y) < pHardFloor - 1e-4) return null;
                if (!isBase && pRayDist(sx, sy) < pFutFloor - 1e-4) return null;
                const pSegNow = segPtDist(wpx, wpy, Tx, Ty, rIt.x, rIt.y);
                const pSeg30 = segPtDist(wpx, wpy, Tx, Ty, rIt.x + prvx2 * 0.30, rIt.y + prvy2 * 0.30);
                if (!isBase && prevRedir && Math.min(pSegNow, pSeg30) < pHardFloor - 1e-4) return null;
                if (!isBase && laneMeta && Math.abs(laneMeta.angOff) > Math.PI / 2 + 1e-4) {
                  if (pSegNow < pHardFloor - 1e-4) return null;
                  if (pSeg30 < pHardFloor - 1e-4) return null;
                  if (segPtDist(rIt.x, rIt.y, rIt.x + prvx2 * 0.55, rIt.y + prvy2 * 0.55, Tx, Ty) < pFloor + 0.12 * scale - 1e-4) return null;
                  if (Math.hypot(Tx - rIt.x, Ty - rIt.y) < Math.max(pFloor + 0.08 * scale, Math.min(dPBase, pFloor + 0.18 * scale)) - 1e-4) return null;
                }
                const pLanePen = rTo ? Math.max(0, pFloor - pLaneDist(Tx, Ty)) : 0;
                const pRetPen = pRetBlocked ? Math.max(0, pFloor + 0.08 * scale - Math.min(pSegNow, pSeg30)) : 0;
                const pDefT = Math.max(0, Math.min(dPBase, pFloor + 0.04) - Math.hypot(Tx - rIt.x, Ty - rIt.y), pFutFloor - pRayDist(Tx, Ty), pLanePen, pRetPen);
                let maxStepDef = 0, maxTgtDef = 0, sumTgtDef = 0, futDef = 0;
                for (const c of checks) {
                  const dS = Math.hypot(sx - c.other.x, sy - c.other.y);
                  if (!isBase && dS < c.hardFloor - 1e-4) return null;
                  if (!isBase && c.dPrev >= 0.35 * scale && dS < c.gGive - 1e-4) {
                    if ((sx - c.other.x) * (wpx - c.opx) + (sy - c.other.y) * (wpy - c.opy) < 0) return null;
                  }
                  const sDef = Math.max(0, c.reqNow - dS);
                  if (sDef > maxStepDef) maxStepDef = sDef;
                  const dT = Math.hypot(Tx - c.other.x, Ty - c.other.y);
                  const dTSeg = segPtDist(wpx, wpy, Tx, Ty, c.other.x, c.other.y);
                  if (!isBase && !c.isCrowded && Math.min(dT, dTSeg) < Math.min(c.gGive, Math.max(c.dBase, c.dPrev)) - 0.01) return null;
                  if (!isBase && !c.airRawHit && c.dPrev >= 0.45 * scale && dTSeg < Math.min(c.dPrev, 0.54 * scale) - 1e-4 && dTSeg < dT - 0.02) return null;
                  const unwindClean = !isLiveGive && tOffL < prevOffLen - 0.02 && dT > dS + 0.02 && dTSeg >= Math.min(dS, c.dPrev) - 0.01 && c.dRaw >= c.gGive - 0.05;
                  const tDef = Math.max(0, c.reqNow - (unwindClean ? dT : Math.min(dT, dTSeg)));
                  if (tDef > maxTgtDef) maxTgtDef = tDef;
                  sumTgtDef += tDef;
                  if (c.reqFut > 0) {
                    if (c.useTimeSync) {
                      let fSync = c.timeSyncMin(sx, sy, Tx, Ty, c.longTrack ? SYNC_LONG : SYNC_TRIG);
                      if (c.longTrack && c.spdUse > 1.0) {
                        const trackLen = Math.max(c.spdUse * 1.1, 4.0 * scale);
                        const ux = c.rvxUse / c.spdUse, uy = c.rvyUse / c.spdUse;
                        const alongOther = (Tx - c.other.x) * ux + (Ty - c.other.y) * uy;
                        if (alongOther > 0) {
                          const dTrack = segPtDist(c.other.x, c.other.y, c.other.x + ux * trackLen, c.other.y + uy * trackLen, Tx, Ty);
                          if (dTrack < fSync) fSync = dTrack;
                        }
                      }
                      if (!isBase && !c.isCrowded && fSync < Math.min(c.dSyncBase, c.gGive) - 1e-4) return null;
                      const fD = Math.max(0, c.reqFut - fSync);
                      if (fD > futDef) futDef = fD;
                    } else {
                      const fS = c.rayDist(sx, sy);
                      const fT = c.rayDist(Tx, Ty);
                      if (!isBase && !c.isCrowded && Math.min(fS, fT) < Math.min(c.dFutPrev, c.gGive) - 1e-4) return null;
                      const fRef = c.dBase >= c.gGive + 0.25 * scale ? fT : Math.min(fS, fT);
                      const fD = Math.max(0, c.reqFut - fRef);
                      if (fD > futDef) futDef = fD;
                    }
                  }
                }
                const combinedTgt = Math.max(maxTgtDef, pDefT, futDef);
                const worstDef = Math.max(maxStepDef, combinedTgt);
                const stepDrift = Math.hypot(oSim[0] - wo[0], oSim[1] - wo[1]);
                const driftAim = Math.hypot(tx - aim0[0], ty - aim0[1]);
                const driftPrev = prevRedir ? Math.hypot(tx - prevRedir[0], ty - prevRedir[1]) : driftAim;
                return { tx, ty, oSim, gSim, worstDef, maxStepDef, combinedTgt, sumTgtDef, futDef, stepDrift, driftAim, driftPrev, laneMeta };
              };
              const baseScore = scoreTarget(aim0[0], aim0[1], true, Infinity, { angOff: 0, scaleFac: 1 });
              if (baseScore && baseScore.worstDef <= 1e-4) {
                redir.delete(who.p.id);
                continue;
              }
              let best = baseScore;
              const better = (a, b) => {
                if (!b) return true;
                if (a.combinedTgt < b.combinedTgt - 1e-4) return true;
                if (a.combinedTgt > b.combinedTgt + 1e-4) return false;
                if (a.maxStepDef < b.maxStepDef - 1e-4) return true;
                if (a.maxStepDef > b.maxStepDef + 1e-4) return false;
                if (a.futDef < b.futDef - 1e-4) return true;
                if (a.futDef > b.futDef + 1e-4) return false;
                if (a.sumTgtDef < b.sumTgtDef - 1e-4) return true;
                if (a.sumTgtDef > b.sumTgtDef + 1e-4) return false;
                const wAim = prevBackHemi ? 0.10 : 0.45;
                const wPrev = 1 - wAim;
                const ca = (prevRedir ? wAim * a.driftAim + wPrev * a.driftPrev : a.driftAim) + 0.35 * a.stepDrift;
                const cb = (prevRedir ? wAim * b.driftAim + wPrev * b.driftPrev : b.driftAim) + 0.35 * b.stepDrift;
                return ca < cb - 1e-4;
              };
              const tryAim = (tx, ty, cap, laneMeta = null) => {
                const s = scoreTarget(tx, ty, false, cap, laneMeta);
                if (s && better(s, best)) best = s;
              };
              if (isLiveGive && !hasPostLiveFut) {
                if (prevRedir) {
                  tryAim(prevRedir[0], prevRedir[1], reach);
                  const prL = Math.hypot(prevRedir[0], prevRedir[1]);
                  if (prL > 1e-4) {
                    const pUx = prevRedir[0] / prL, pUy = prevRedir[1] / prL;
                    const prAngs = prevBackHemi
                      ? [0, Math.PI / 12, -Math.PI / 12, Math.PI / 6, -Math.PI / 6, Math.PI / 4, -Math.PI / 4, Math.PI / 3, -Math.PI / 3, Math.PI / 2, -Math.PI / 2]
                      : [Math.PI / 12, -Math.PI / 12, Math.PI / 6, -Math.PI / 6];
                    for (const ang of prAngs) {
                      const ca = Math.cos(ang), sa = Math.sin(ang);
                      for (const rad of [Math.min(reach, prL * 0.75), Math.min(reach, prL), reach]) {
                        tryAim((pUx * ca - pUy * sa) * rad, (pUx * sa + pUy * ca) * rad, reach);
                      }
                    }
                  }
                }
                const tryAngRad = (ang, rad) => {
                  const ca = Math.cos(ang), sa = Math.sin(ang);
                  tryAim((gUx * ca - gUy * sa) * rad, (gUx * sa + gUy * ca) * rad, reach, { angOff: ang, scaleFac: rad / Math.max(reach, 1e-4) });
                };
                for (const sf of [0.90, 0.78, 0.65, 0.50, 0.35, 0.20, 0]) {
                  tryAim(aim0[0] * sf, aim0[1] * sf, baseCap, { angOff: 0, scaleFac: (aim0Len * sf) / Math.max(reach, 1e-4) });
                  if (g0 !== aim0) tryAim(g0[0] * sf, g0[1] * sf, baseCap, { angOff: 0, scaleFac: (g0Len * sf) / Math.max(reach, 1e-4) });
                }
                const nearAngs = [Math.PI / 12, -Math.PI / 12, Math.PI / 6, -Math.PI / 6, Math.PI / 4, -Math.PI / 4, Math.PI / 3, -Math.PI / 3];
                for (const ang of nearAngs) {
                  for (const rad of [0.45 * baseCap, 0.70 * baseCap, baseCap]) tryAngRad(ang, rad);
                }
                if (!best || best.combinedTgt > 1e-4) {
                  for (const ang of nearAngs) {
                    for (const rad of [0.78 * reach, reach]) tryAngRad(ang, rad);
                  }
                  const wideAngs = [(5 * Math.PI) / 12, -(5 * Math.PI) / 12, Math.PI / 2, -Math.PI / 2];
                  for (const ang of wideAngs) {
                    for (const rad of [0.45 * baseCap, 0.70 * baseCap, baseCap, 0.78 * reach, reach]) tryAngRad(ang, rad);
                  }
                }
                // Only if all +-90 deg directions remain severely blocked, probe
                // the back hemisphere (never crossing rIt or its future lane) for a clean escape.
                if ((!best || best.combinedTgt > 0.22 * scale) && (!baseScore || baseScore.combinedTgt > 0.22 * scale)) {
                  const backAngs = [(7 * Math.PI) / 12, -(7 * Math.PI) / 12, (2 * Math.PI) / 3, -(2 * Math.PI) / 3, (5 * Math.PI) / 6, -(5 * Math.PI) / 6, Math.PI];
                  const prevBest = best;
                  let backBest = null;
                  for (const ang of backAngs) {
                    const ca = Math.cos(ang), sa = Math.sin(ang);
                    for (const rad of [0.45 * baseCap, 0.70 * baseCap, baseCap, reach]) {
                      const s = scoreTarget((gUx * ca - gUy * sa) * rad, (gUx * sa + gUy * ca) * rad, false, reach, { angOff: ang, scaleFac: rad / Math.max(reach, 1e-4) });
                      if (s && s.combinedTgt < 0.12 * scale && (!backBest || better(s, backBest))) backBest = s;
                    }
                  }
                  if (backBest && (!prevBest || backBest.combinedTgt < prevBest.combinedTgt - 0.10 * scale)) best = backBest;
                }
              } else {
                // Non-give-way (air or fading/post-gives live): unwind within prevOffLen; allow up to reach when picture-pushed overlap already trapped near raw.
                const airShrinkCap = prevOffLen;
                for (const s of [0, 0.25, 0.5, 0.75, 0.88]) tryAim(wo0[0] * s, wo0[1] * s, airShrinkCap);
                tryAim(wo0[0], wo0[1], airShrinkCap);
                if ((hasAirPush || hasPostLiveFut) && prevOffLen > 0.12 && (!best || best.combinedTgt > 1e-4)) {
                  for (const rFrac of [0.35, 0.65, 0.92]) {
                    const rad = prevOffLen * rFrac;
                    for (let k = 0; k < 16; k++) {
                      const ang = (k * Math.PI) / 8;
                      tryAim(Math.cos(ang) * rad, Math.sin(ang) * rad, airShrinkCap);
                    }
                  }
                }
                if (hasAirRawHit && prevOffLen > 0.25 * scale && (!best || best.combinedTgt > 1e-4)) {
                  const hardAirCap = Math.max(prevOffLen, 1.30 * scale);
                  for (const rFrac of [0.65, 0.85, 1.0]) {
                    const rad = hardAirCap * rFrac;
                    for (let k = 0; k < 24; k++) {
                      const ang = (k * Math.PI) / 12;
                      tryAim(Math.cos(ang) * rad, Math.sin(ang) * rad, hardAirCap);
                    }
                  }
                }
              }
              const improved =
                best &&
                best !== baseScore &&
                (!baseScore ||
                  best.combinedTgt < baseScore.combinedTgt - 1e-4 ||
                  best.maxStepDef < baseScore.maxStepDef - 1e-4 ||
                  best.futDef < baseScore.futDef - 1e-4);
              if (improved) {
                wasRedir.add(who.p.id);
                if (isLiveGive && !hasPostLiveFut) {
                  redir.set(who.p.id, [best.tx, best.ty]);
                }
                if (Math.hypot(best.oSim[0] - wo[0], best.oSim[1] - wo[1]) > 1e-4) {
                  const dx = best.oSim[0] - wo[0];
                  const dy = best.oSim[1] - wo[1];
                  wo[0] = best.oSim[0];
                  wo[1] = best.oSim[1];
                  who.x = who.ox + wo[0];
                  who.y = who.oy + wo[1];
                  moved.set(who.p.id, [(wo[0] - wo0[0]) / pDt, (wo[1] - wo0[1]) / pDt]);
                  let gCur = glides.get(who.p.id);
                  if (!gCur) glides.set(who.p.id, (gCur = [0, 0]));
                  gCur[0] = best.gSim[0];
                  gCur[1] = best.gSim[1];
                  if (who.glide) who.glide = { v: [gCur[0], gCur[1]], to: [best.tx - wo[0], best.ty - wo[1]], top: topAside, back: null };
                  shiftedByPair.add(who.p.id);
                  const ps = pairShift.get(who.p.id) || [0, 0];
                  ps[0] += dx;
                  ps[1] += dy;
                  pairShift.set(who.p.id, ps);
                }
              } else if (isLiveGive && !hasPostLiveFut && !pRetBlocked) {
                redir.delete(who.p.id);
              }
            }
          }
        };
        // When redirecting a beaten blocker widened pair clearance in air,
        // prevent its air-free rusher from unwinding straight into a third
        // player that it was already clear of on the previous frame.
        const holdAirRusherUnwind = () => {
          for (const [rIt, bIt] of freePairs) {
            if (!(rIt.pose && rIt.pose.airFree) || rIt.fixed) continue;
            if (!wasRedir.has(bIt.p.id)) continue;
            const ro = off.get(rIt.p.id);
            const ro0 = prevOff.get(rIt.p.id);
            if (!ro || !ro0) continue;
            const l0 = Math.hypot(ro0[0], ro0[1]);
            const l1 = Math.hypot(ro[0], ro[1]);
            if (l0 <= 0.05 || l1 >= l0 - 1e-4) continue;
            const dPNow = Math.hypot(rIt.x - bIt.x, rIt.y - bIt.y);
            const pFloor = freePairFloor(rIt, bIt, dPNow > 1e-4 ? (bIt.x - rIt.x) / dPNow : 0, dPNow > 1e-4 ? (bIt.y - rIt.y) / dPNow : 0);
            const pMin = Math.min(dPNow, pFloor);
            const watched = [];
            let anyCrowded = false;
            for (const other of list) {
              if (other === rIt || other === bIt) continue;
              if (other.pose && other.pose.kind === "down") continue;
              const guard = Math.max(thirdClear(rIt, other), 0.74 * scale);
              const dNow = Math.hypot(rIt.x - other.x, rIt.y - other.y);
              if (dNow > guard + l0 + 0.5) continue;
              const dHold = Math.hypot(rIt.ox + ro0[0] - other.x, rIt.oy + ro0[1] - other.y);
              const need = dHold > dNow + 1e-4 && dNow < Math.min(guard, dHold) - 1e-4;
              if (need) anyCrowded = true;
              watched.push({ other, guard, dNow, dHold, need });
            }
            if (!anyCrowded) continue;
            let bestT = 0;
            let bestDef = Infinity;
            const evalT = (t) => {
              const cx = ro[0] + (ro0[0] - ro[0]) * t;
              const cy = ro[1] + (ro0[1] - ro[1]) * t;
              if (Math.hypot(cx - ro0[0], cy - ro0[1]) > rCap + 1e-5) return null;
              const [nbx, nby] = clampNonBack(rIt, ro0, ro0, cx - ro0[0], cy - ro0[1]);
              if (Math.hypot(nbx - (cx - ro0[0]), nby - (cy - ro0[1])) > 1e-4) return null;
              const px = rIt.ox + cx, py = rIt.oy + cy;
              if (Math.hypot(px - bIt.x, py - bIt.y) < pMin - 1e-4) return null;
              let maxDef = 0;
              for (const w of watched) {
                const d = Math.hypot(px - w.other.x, py - w.other.y);
                if (!w.need && d < Math.min(w.dNow, w.guard) - 1e-4) return null;
                if (w.need) {
                  const def = Math.max(0, Math.min(w.guard, w.dHold) - d);
                  if (def > maxDef) maxDef = def;
                }
              }
              return maxDef;
            };
            const baseDef = evalT(0);
            if (baseDef === null || baseDef <= 1e-4) continue;
            bestDef = baseDef;
            for (const t of [0.2, 0.4, 0.6, 0.8, 1.0]) {
              const d = evalT(t);
              if (d !== null && d < bestDef - 1e-4) {
                bestDef = d;
                bestT = t;
              }
            }
            if (bestT > 1e-4) {
              ro[0] = ro[0] + (ro0[0] - ro[0]) * bestT;
              ro[1] = ro[1] + (ro0[1] - ro[1]) * bestT;
              rIt.x = rIt.ox + ro[0];
              rIt.y = rIt.oy + ro[1];
              const gvx = (ro[0] - ro0[0]) / pDt, gvy = (ro[1] - ro0[1]) / pDt;
              moved.set(rIt.p.id, [gvx, gvy]);
              const gCur = glides.get(rIt.p.id);
              if (gCur) { gCur[0] = gvx; gCur[1] = gvy; }
              if (rIt.glide && gCur) rIt.glide.v = [gvx, gvy];
            }
          }
        };
        // Post-enforce shrink-only pass: if enforceFreePairs left a beaten
        // blocker still picture-pushed into a third player (raw distance clearly
        // wider than drawn), unwind its own offset toward raw without violating
        // its partner floor or any other third player.
        const relaxThirdOverlap = () => {
          const members = [];
          const seen = new Set();
          for (const [rIt, bIt] of freePairs) {
            const isLive = !(rIt.pose && rIt.pose.airFree);
            if (!bIt.fixed && !seen.has(bIt.p.id)) {
              seen.add(bIt.p.id);
              members.push({ it: bIt, partner: rIt, cap: isLive ? bCapLive : rCap });
            }
          }
          if (!members.length) return;
          for (let pass = 0; pass < 2; pass++) {
            for (const m of members) {
              const who = m.it;
              const wo = off.get(who.p.id);
              const wo0 = prevOff.get(who.p.id);
              if (!wo || !wo0) continue;
              const curL = Math.hypot(wo[0], wo[1]);
              if (curL <= 0.04) continue;
              const crowded = [];
              const neighbors = [];
              const pushGate = wasRedir.has(who.p.id) ? 1.0 : 0.65;
              for (const other of list) {
                if (other === who || other === m.partner) continue;
                if (other.pose && other.pose.kind === "down") continue;
                const gGive = giveGuard(who, other);
                const dNow = Math.hypot(who.x - other.x, who.y - other.y);
                if (dNow > gGive + m.cap * 2 + 0.5) continue;
                const dRaw = Math.hypot(who.ox - other.ox, who.oy - other.oy);
                const isPush = dNow < Math.min(gGive, pushGate * scale) - 1e-4 && dRaw >= dNow + 0.12 - 1e-4 && dRaw >= 0.25;
                const entry = { other, gGive, dNow, isPush };
                neighbors.push(entry);
                if (isPush) crowded.push(entry);
              }
              if (!crowded.length) continue;
              const rIt = m.partner;
              const dPNow = Math.hypot(who.x - rIt.x, who.y - rIt.y);
              const pFloor = freePairFloor(rIt, who, dPNow > 1e-4 ? (rIt.x - who.x) / dPNow : 0, dPNow > 1e-4 ? (rIt.y - who.y) / dPNow : 0);
              const pMin = Math.min(dPNow, pFloor);
              const prW = prevRaw.get(who.p.id);
              const prR = prevRaw.get(rIt.p.id);
              const wvxR = prW && pDt > 1e-6 ? (who.ox - prW[0]) / pDt : who.p.vx || 0;
              const wvyR = prW && pDt > 1e-6 ? (who.oy - prW[1]) / pDt : who.p.vy || 0;
              const rvxR = prR && pDt > 1e-6 ? (rIt.ox - prR[0]) / pDt : rIt.p.vx || 0;
              const rvyR = prR && pDt > 1e-6 ? (rIt.oy - prR[1]) / pDt : rIt.p.vy || 0;
              const rFx = rIt.x + (rvxR - wvxR) * 0.14;
              const rFy = rIt.y + (rvyR - wvyR) * 0.14;
              const pFutMin = Math.min(pFloor, Math.hypot(who.x - rFx, who.y - rFy));
              const evalCand = (cx, cy) => {
                const nL = Math.hypot(cx, cy);
                if (nL > curL + 1e-4) return null;
                if (Math.hypot(cx - wo0[0], cy - wo0[1]) > m.cap + 1e-5) return null;
                const px = who.ox + cx;
                const py = who.oy + cy;
                if (Math.hypot(px - rIt.x, py - rIt.y) < pMin - 1e-4) return null;
                if (Math.hypot(px - rFx, py - rFy) < pFutMin - 1e-4) return null;
                let maxDef = 0;
                for (const n of neighbors) {
                  const dN = Math.hypot(px - n.other.x, py - n.other.y);
                  if (!n.isPush && dN < Math.min(n.dNow, n.gGive) - 1e-4) return null;
                  if (n.isPush) {
                    const def = Math.max(0, n.gGive - dN);
                    if (def > maxDef) maxDef = def;
                  }
                }
                return { cx, cy, maxDef, nL, mv: Math.hypot(cx - wo[0], cy - wo[1]) };
              };
              const baseS = evalCand(wo[0], wo[1]);
              if (!baseS || baseS.maxDef <= 1e-4) continue;
              let best = baseS;
              const tryC = (cx, cy) => {
                const s = evalCand(cx, cy);
                if (s && (s.maxDef < best.maxDef - 1e-4 || (Math.abs(s.maxDef - best.maxDef) <= 1e-4 && s.mv < best.mv - 1e-4))) best = s;
              };
              // Shrink toward raw (radial first, then angled strictly within curL).
              const ux = -wo[0] / curL, uy = -wo[1] / curL;
              for (const f of [0.2, 0.4, 0.6, 0.8, 1.0]) {
                const step = Math.min(curL, m.cap * f);
                tryC(wo[0] + ux * step, wo[1] + uy * step);
              }
              if (best.maxDef > 1e-4) {
                for (const ang of [Math.PI / 6, -Math.PI / 6, Math.PI / 3, -Math.PI / 3, Math.PI / 2, -Math.PI / 2]) {
                  const ca = Math.cos(ang), sa = Math.sin(ang);
                  const ax = ux * ca - uy * sa, ay = ux * sa + uy * ca;
                  for (const f of [0.35, 0.7, 1.0]) {
                    const step = Math.min(curL, m.cap * f);
                    tryC(wo[0] + ax * step, wo[1] + ay * step);
                  }
                }
              }
              if (best !== baseS && Math.hypot(best.cx - wo[0], best.cy - wo[1]) > 1e-4) {
                wo[0] = best.cx; wo[1] = best.cy;
                who.x = who.ox + wo[0]; who.y = who.oy + wo[1];
                const gvx = (wo[0] - wo0[0]) / pDt, gvy = (wo[1] - wo0[1]) / pDt;
                moved.set(who.p.id, [gvx, gvy]);
                const gCur = glides.get(who.p.id);
                if (gCur) { gCur[0] = gvx; gCur[1] = gvy; }
                if (who.glide && gCur) who.glide.v = [gvx, gvy];
              }
            }
          }
        };
        redirectGiveWay();
        for (const [rIt, bIt] of freePairs) {
          step1Snaps.set(rIt.p.id, snapMember(rIt));
          step1Snaps.set(bIt.p.id, snapMember(bIt));
        }
        enforceFreePairs();
        guardPairReturn();
        enforceShiftedBlockers();
        relaxThirdOverlap();
      }
      // Absorb the simulation's one-frame contact stop/hop on rusher and
      // blocker spots over ~0.10 s with an overdamped 2nd-order filter (no
      // backward rebound), substepped to <= 1/60 s so stalled frames match
      // 60 Hz, while holding OL-DL trunk clearance.
      if (cut || !apart) {
        jolts.clear();
      } else if (pDt <= 0) {
        for (const it of list) {
          const c = jolts.get(it.p.id);
          if (c && c.active) {
            it.x = c.pos[0];
            it.y = c.pos[1];
          }
        }
      } else {
        const subSlow = pDt < 1 / 60 - 1e-9;
        const activeList = [];
        for (const it of list) {
          const id = it.p.id;
          const role = it.p.rush ? "rush" : it.p.block ? "block" : null;
          if (!role || it.fixed) {
            jolts.delete(id);
            continue;
          }
          const eng = role === "rush" ? it.p.rush.phase === "engaged" : !!it.p.block.engaged;
          const going = !!(it.pose && ((it.pose.freed && it.pose.freed.by) || it.pose.beaten));
          const tx = it.x;
          const ty = it.y;
          let c = jolts.get(id);
          if (!c) {
            const vx0 = it.p.vx || 0;
            const vy0 = it.p.vy || 0;
            c = { pos: [tx, ty], vel: [vx0, vy0], tx, ty, ox: it.ox, oy: it.oy, tx0: tx, ty0: ty, vTx: vx0, vTy: vy0, wasEng: eng, active: false, t: 0, role };
            jolts.set(id, c);
            continue;
          }
          if (Math.hypot(tx - c.tx, ty - c.ty) > Math.max(0.6, 12 * pDt)) {
            [c.pos[0], c.pos[1]] = [tx, ty];
            [c.vel[0], c.vel[1]] = [it.p.vx || 0, it.p.vy || 0];
            [c.tx, c.ty, c.ox, c.oy, c.active, c.t, c.wasEng] = [tx, ty, it.ox, it.oy, false, 0, eng];
            jumpResets++;
            continue;
          }
          // In slowed play (pDt < 1/60), engine.step lands a full 1/60 s jump on
          // one sub-frame; dividing (tx - c.tx) by pDt inflates vTx by 1/(60*pDt).
          // Build the slowed target velocity from sim velocity plus offset delta.
          const vTx = subSlow ? (it.p.vx || 0) + ((tx - it.ox) - (c.tx - c.ox)) / pDt : (tx - c.tx) / pDt;
          const vTy = subSlow ? (it.p.vy || 0) + ((ty - it.oy) - (c.ty - c.oy)) / pDt : (ty - c.ty) / pDt;
          c.tx0 = c.tx;
          c.ty0 = c.ty;
          c.vTx = vTx;
          c.vTy = vTy;
          if (eng && !c.wasEng && !going) {
            c.active = true;
            c.t = 0;
            c.role = role;
          }
          if (c.active) {
            activeList.push([it, c, eng, going]);
          } else {
            c.pos[0] = tx;
            c.pos[1] = ty;
            c.vel[0] = it.p.vx || 0;
            c.vel[1] = it.p.vy || 0;
          }
          c.tx = tx;
          c.ty = ty;
          c.ox = it.ox;
          c.oy = it.oy;
          c.wasEng = eng;
        }
        if (activeList.length) {
          byId.clear();
          const lineList = [];
          for (const it of list) {
            byId.set(it.p.id, it);
            if ((it.p.rush || it.p.block) && !it.fixed && it.p.down <= 0) lineList.push(it);
          }
          const subN = Math.max(1, Math.ceil(pDt * 60 - 1e-9));
          const h = pDt / subN;
          for (let s = 0; s < subN; s++) {
            const t0 = s * h;
            const t1 = (s + 1) * h;
            for (const [, c, eng, going] of activeList) {
              const exT = subSlow ? c.tx : c.tx0 + c.vTx * t1;
              const eyT = subSlow ? c.ty : c.ty0 + c.vTy * t1;
              if (!c.active) {
                c.pos[0] = exT;
                c.pos[1] = eyT;
                c.vel[0] = c.vTx;
                c.vel[1] = c.vTy;
                continue;
              }
              c.t += h;
              const finishing = going || !eng || c.t > 0.3;
              if (subSlow && finishing) {
                const k = Math.exp(-12 * h);
                const nrx = (c.pos[0] - c.tx0) * k;
                const nry = (c.pos[1] - c.ty0) * k;
                c.pos[0] = exT + nrx;
                c.pos[1] = eyT + nry;
                c.vel[0] = c.vTx - 12 * nrx;
                c.vel[1] = c.vTy - 12 * nry;
                if (Math.hypot(nrx, nry) < 0.003) {
                  c.pos[0] = exT;
                  c.pos[1] = eyT;
                  c.vel[0] = c.vTx;
                  c.vel[1] = c.vTy;
                  c.active = false;
                }
                continue;
              }
              const w = finishing ? 18 : JOLT.omega;
              const z = JOLT.zeta;
              const accCap = finishing ? 115 : c.role === "rush" ? JOLT.rushAcc : JOLT.blockAcc;
              const sx = c.tx0 + c.vTx * t0;
              const sy = c.ty0 + c.vTy * t0;
              const ex = c.pos[0] - sx;
              const ey = c.pos[1] - sy;
              let ax = -2 * z * w * (c.vel[0] - c.vTx) - w * w * ex;
              let ay = -2 * z * w * (c.vel[1] - c.vTy) - w * w * ey;
              const am = Math.hypot(ax, ay);
              if (am > accCap) {
                ax *= accCap / am;
                ay *= accCap / am;
              }
              c.vel[0] += ax * h;
              c.vel[1] += ay * h;
              c.pos[0] += c.vel[0] * h;
              c.pos[1] += c.vel[1] * h;
              const dErr = Math.hypot(exT - c.pos[0], eyT - c.pos[1]);
              const vErr = Math.hypot(c.vTx - c.vel[0], c.vTy - c.vel[1]);
              if ((dErr < 0.003 && (vErr < 0.1 || finishing)) || (finishing && dErr < 0.008 && vErr < 0.25)) {
                c.pos[0] = exT;
                c.pos[1] = eyT;
                c.vel[0] = c.vTx;
                c.vel[1] = c.vTy;
                if (c.t > 0.22 || finishing) c.active = false;
              }
            }
            // Keep engaged rusher-blocker pairs from compressing past target
            // clearance: any excess carry transfers smoothly onto the blocker.
            for (const [it, c, eng] of activeList) {
              if (!c.active || c.role !== "rush" || !eng || !it.p.rush.blockerId) continue;
              const bIt = byId.get(it.p.rush.blockerId);
              const bC = bIt ? jolts.get(bIt.p.id) : null;
              if (!bIt || !bC) continue;
              const bTx = subSlow ? bC.tx : bC.tx0 + bC.vTx * t1;
              const bTy = subSlow ? bC.ty : bC.ty0 + bC.vTy * t1;
              const rTx = subSlow ? c.tx : c.tx0 + c.vTx * t1;
              const rTy = subSlow ? c.ty : c.ty0 + c.vTy * t1;
              const dTarget = Math.hypot(bTx - rTx, bTy - rTy);
              const dMin = Math.min(dTarget, JOLT.minPair * scale);
              const bPx = bC.active ? bC.pos[0] : bTx;
              const bPy = bC.active ? bC.pos[1] : bTy;
              const dx = bPx - c.pos[0];
              const dy = bPy - c.pos[1];
              const d = Math.hypot(dx, dy);
              if (d > 1e-6 && d < dMin) {
                const push = Math.min(dMin - d, 0.025 * (h * 60));
                const ux = dx / d;
                const uy = dy / d;
                const bShare = bC.active ? 0.48 : 0;
                const rShare = 1 - bShare;
                c.pos[0] -= ux * push * rShare;
                c.pos[1] -= uy * push * rShare;
                if (bShare > 0) {
                  bC.pos[0] += ux * push * bShare;
                  bC.pos[1] += uy * push * bShare;
                }
                const bVx = bC.active ? bC.vel[0] : bC.vTx;
                const bVy = bC.active ? bC.vel[1] : bC.vTy;
                const relV = (c.vel[0] - bVx) * ux + (c.vel[1] - bVy) * uy;
                if (relV > 0) {
                  c.vel[0] -= ux * relV * rShare;
                  c.vel[1] -= uy * relV * rShare;
                  if (bShare > 0) {
                    bC.vel[0] += ux * relV * bShare;
                    bC.vel[1] += uy * relV * bShare;
                  }
                }
              }
            }
            // Pull active linemen back toward their target spot if contact
            // carry brings them inside torso clearance of a non-pair opponent
            // (never pushing past target or imparting the opponent's velocity).
            const nonPairStep = 0.015 * (h * 60);
            for (let i = 0; i < lineList.length; i++) {
              const a = lineList[i];
              const aC = jolts.get(a.p.id);
              if (!aC) continue;
              for (let j = i + 1; j < lineList.length; j++) {
                const b = lineList[j];
                if (a.p.side === b.p.side) continue;
                if ((a.p.rush && a.p.rush.phase === "engaged" && a.p.rush.blockerId === b.p.id) || (b.p.rush && b.p.rush.phase === "engaged" && b.p.rush.blockerId === a.p.id)) continue;
                const bC = jolts.get(b.p.id);
                if (!bC || (!aC.active && !bC.active)) continue;
                const aTx = subSlow ? aC.tx : aC.tx0 + aC.vTx * t1;
                const aTy = subSlow ? aC.ty : aC.ty0 + aC.vTy * t1;
                const bTx = subSlow ? bC.tx : bC.tx0 + bC.vTx * t1;
                const bTy = subSlow ? bC.ty : bC.ty0 + bC.vTy * t1;
                const dTarget = Math.hypot(bTx - aTx, bTy - aTy);
                const dMin = Math.min(dTarget, 0.98 * scale);
                const aPx = aC.active ? aC.pos[0] : aTx;
                const aPy = aC.active ? aC.pos[1] : aTy;
                const bPx = bC.active ? bC.pos[0] : bTx;
                const bPy = bC.active ? bC.pos[1] : bTy;
                const dx = bPx - aPx;
                const dy = bPy - aPy;
                const d = Math.hypot(dx, dy);
                if (d > 1e-6 && d < dMin && dTarget > d + 1e-4) {
                  const k = clamp((dMin - d) / (dTarget - d), 0, 0.5);
                  const ux = dx / d;
                  const uy = dy / d;
                  if (aC.active) {
                    const lx = aTx - aC.pos[0], ly = aTy - aC.pos[1];
                    const ll = Math.hypot(lx, ly);
                    const ak = ll * k > nonPairStep && ll > 1e-6 ? nonPairStep / ll : k;
                    aC.pos[0] += lx * ak;
                    aC.pos[1] += ly * ak;
                    const vIn = (aC.vel[0] - aC.vTx) * ux + (aC.vel[1] - aC.vTy) * uy;
                    if (vIn > 0) {
                      aC.vel[0] -= ux * vIn * ak;
                      aC.vel[1] -= uy * vIn * ak;
                    }
                  }
                  if (bC.active) {
                    const lx = bTx - bC.pos[0], ly = bTy - bC.pos[1];
                    const ll = Math.hypot(lx, ly);
                    const bk = ll * k > nonPairStep && ll > 1e-6 ? nonPairStep / ll : k;
                    bC.pos[0] += lx * bk;
                    bC.pos[1] += ly * bk;
                    const vIn = -(bC.vel[0] - bC.vTx) * ux - (bC.vel[1] - bC.vTy) * uy;
                    if (vIn > 0) {
                      bC.vel[0] += ux * vIn * bk;
                      bC.vel[1] += uy * vIn * bk;
                    }
                  }
                }
              }
            }
          }
          for (const [it, c] of activeList) {
            it.x = c.pos[0];
            it.y = c.pos[1];
            if (c.active && it.p.side === "O") it.joltV = [c.vel[0], c.vel[1]];
          }
        }
      }
      for (const it of list) {
        const d = drawn.get(it.p.id);
        const dx = it.x - it.ox;
        const dy = it.y - it.oy;
        if (d) {
          d[0] = dx;
          d[1] = dy;
        } else drawn.set(it.p.id, [dx, dy]);
        const pr = prevRaw.get(it.p.id);
        if (pr) {
          pr[0] = it.ox;
          pr[1] = it.oy;
        } else prevRaw.set(it.p.id, [it.ox, it.oy]);
      }
      for (const id of off.keys()) if (!seen.has(id)) off.delete(id);
      for (const id of drawn.keys()) if (!seen.has(id)) drawn.delete(id);
      for (const id of glides.keys()) if (!seen.has(id)) glides.delete(id);
      for (const id of moved.keys()) if (!seen.has(id)) moved.delete(id);
      for (const id of jolts.keys()) if (!seen.has(id)) jolts.delete(id);
      for (const id of prevRaw.keys()) if (!seen.has(id)) prevRaw.delete(id);
      for (const id of shiftedByPair) if (!seen.has(id)) shiftedByPair.delete(id);
      for (const id of pairShift.keys()) if (!seen.has(id)) pairShift.delete(id);
    },
    // How far he was drawn eased off where he is put on the last frame
    // ([dx, dy]), if he was drawn.
    get: (id) => drawn.get(id) || off.get(id),
    // How fast that was going ([x, y] yards a second), for a blocker
    // stepping aside: createAfter has him slow from it.
    gliding: (id) => (glides.has(id) && moved.get(id)) || null,
    reset() {
      off.clear();
      drawn.clear();
      glides.clear();
      moved.clear();
      jolts.clear();
      prevRaw.clear();
      shiftedByPair.clear();
      pairShift.clear();
    },
    joltResets: () => jumpResets,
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
// `rise` times after the snap (seconds). A game that carries its camera
// above his eyes says by how much (the pose's ctx.eyesUp, yards), and the
// ball is carried that much higher, up to `up`. (His throwing arm is at
// its full length on this carry for part of a drop as it is; a fifth of a
// yard up it is all through, the hand a hundredth of a yard short of its
// grip. Past `up` it comes off the ball.)
const HELMET = { out: 0.46, down: 0.29, low: 0.12, rise: [0.12, 0.32], up: 0.25 };

// The fastest a posed hand, a throwing arm and a foot move (yards a second).
const LIMB = { hand: 20, arm: 36, foot: 22 };
// A defender's hand that was up for the ball, coming down: eased at this
// rate (a second), and no faster than this (yards a second).
const LOWERS = [12, 9];
// `at` moved `k` of the way to `to`, and no further than `most`.
function toward(at, to, k, most) {
  const d = [(to[0] - at[0]) * k, (to[1] - at[1]) * k, (to[2] - at[2]) * k];
  const far = Math.hypot(d[0], d[1], d[2]);
  const f = far > most ? most / far : 1;
  for (let j = 0; j < 3; j++) at[j] += d[j] * f;
}

// The fastest a man is drawn turning on his feet (radians a second).
const TURN = 14;
// And a man walking back after the whistle.
const TURN_EASY = 5;
// Going to the ground: this fast at the whistle, falling to [1] over [2]
// seconds; [3] for a tackler with his arms round his man.
const TURN_DOWN = [4.5, 1.2, 0.55, 3.5];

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
// [2]. `look` is radians to his left. `chest`: his shoulders' share, if it
// is not that (a man beaten turning to run: see pose). Returns [shoulders,
// head].
const ROUND = [0.5, 0.7, 1.05];
export function overShoulder(look, chest = null) {
  const twist = chest === null ? clamp(look * ROUND[0], -ROUND[1], ROUND[1]) : chest;
  return [twist, clamp(look - twist, -ROUND[2], ROUND[2])];
}
// How far round he looks was eased from where it was round his hips, a
// tenth of a second behind. But his hips turn at up to 14 radians a second
// and the simulation swings where he is looking at 7.5 (it turns him to the
// quarterback, or to the way he runs, at that rate: it has already taken
// the time a head takes), so behind either one his head was drawn as much
// as 40 degrees off what he was watching for as long as the turn lasted: a
// deep man looking back at the quarterback through a 30 to 60 degree turn
// was drawn looking at neither him nor the way he ran until it was over.
// Where he looks moves his head with it, no faster than a head turns
// (LOOK_GOES radians a second: further than that in a tick is something
// new to look at, and his head eases to it).
const LOOK_GOES = 12;

export function createMotion() {
  const recs = new WeakMap();
  return {
    // The pose to draw this frame. ctx: { state, huddle, fallers, deadFor,
    // replay, snap }. `snap` skips the easing (a cut to a new shot).
    // `on`: a man the picture runs on after the simulation has stopped him
    // (shoveEase's { dx, dy, vx, vy }, or createAfter's). He strides over
    // the ground he is drawn covering, at the speed he is drawn going,
    // facing the way he goes (unless it says he keeps as he was).
    // `led`: a defender before the snap as createBefore has him, on a step
    // or swaying: set in his stance, his feet take it.
    pose(p, ctx, now, on = null, led = null) {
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
        // (A man carried over into the next snap starts facing the way he
        // was drawn facing, and turns from there: ctx.from, id to
        // [x, y, facing].)
        const was = ctx.from && ctx.from.get(p.id);
        const f = sane(was ? was[2] : p.facing, Math.PI / 2);
        r = { t: now, x: px, y: py, facing: f, face: f, faceV: 0, ph: hashId(p.id) % 7, sp, sF: 1, sR: 0, turn: 0, cur: null, on: false, way: null, look: 0, watch: null, own: [0, 0], lying: 0, under: false, up: false, stanced: false, wasEng: false, jolt: null, handV: [[0, 0, 0], [0, 0, 0]] };
        recs.set(p, r);
      }
      const dt = clamp(now - r.t, 0, 0.1);
      // The step the simulation puts a receiver on the ball is not ground
      // he ran: it doesn't count as a stride, or as a cut to a new shot.
      const moved = Math.max(0, Math.hypot(px - r.x, py - r.y) - catchHop(ctx.state, p, r));
      const jump = moved > 1.5;
      const e = (rate) => 1 - Math.exp(-dt * rate);
      r.on = !!on;
      // (How he is reacting after a score, and for how long: createAfter.)
      [r.act, r.since, r.beat, r.mine, r.low] = on && on.act ? [on.act, on.since || 0, on.beat || 0, on.own || 0, false] : [null, 0, 0, 0, !!(on && on.low)];
      // (walks: walked to a place after a score. captured.js.)
      r.walks = !!(on && on.goes);
      const baseFace = ctx.snap ? sane(p.facing, Math.PI / 2) : r.face;
      let want = on ? (on.toward ? Math.atan2(on.toward[1], on.toward[0]) : sp > (on.goes ? 0.3 : 1.5) && !on.keeps ? Math.atan2(vy, vx) : baseFace) : sane(wantFace(p, ctx.state, baseFace, ctx.replay), baseFace);
      // A defender on the move: his hips square to the way he goes.
      let looks = null;
      if (ctx.snap) r.way = null;
      if (p.side === "D" && !on && ctx.state.phase !== "presnap" && !(p.down > 0)) {
        if (ctx.state.phase === "dead") {
          // At the whistle he stays as he was.
          if (r.way !== null) [looks, want] = [want, r.face];
        } else if (sp > 1.2) {
          looks = want;
          want += angleDiff(hipsFor(r, want, Math.atan2(vy, vx), sp), want) * smooth(clamp((sp - 1.2) / 0.8, 0, 1));
        } else r.way = null;
      } else r.way = null;
      // A lineman in his set has his head on a free man he turns to, and
      // on one a little farther off before he turns to him (BY.sees):
      // from where he is drawn, given way or not.
      // (Given way as createApart eases him there: r.gave.)
      if (p.side === "O" && !on && r.cur && r.cur.sets && (ctx.state.phase === "live" || ctx.state.phase === "air")) {
        const w = squaresTo(p, ctx.state, ctx.replay, BY.sees);
        const by = w && w.free ? beatenBy(p, ctx.state, ctx.replay, false, ctx.lead || 0) : null;
        const g = (by && givesWay(ctx.state, by, true, ctx.replay, false, ctx.lead || 0)) || [0, 0];
        if (jump || ctx.snap) r.gave = by ? { at: [g[0], g[1]], v: [0, 0] } : null;
        else if (by || r.gave) {
          if (!r.gave) r.gave = { at: [0, 0], v: [0, 0] };
          const gaveDt = ctx.playDt !== undefined ? Math.max(0, ctx.playDt) : dt;
          if (gaveDt > 0) stepAside(r.gave.at, r.gave.v, g[0] - r.gave.at[0], g[1] - r.gave.at[1], BY.rate * STEPS_ASIDE[2], gaveDt);
        }
        const at = r.gave ? r.gave.at : g;
        if (w && w.free) looks = Math.atan2(w.y - py - at[1], w.x - px - at[0]);
      } else r.gave = null;
      // (A man who has just caught it facing the ball takes a moment to
      // turn upfield; he doesn't spin on the spot.)
      const st = ctx.state;
      const turning = st.phase === "yac" && st.carrier === p.id && st.t - (st.yacStart ?? -9) < 0.35;
      // (However fast the simulation turns him, a body takes a quarter of
      // a second to turn right round.)
      // At the whistle the man hit turns the way he is going down, and the
      // man who hit him the way he came.
      if (ctx.state.phase !== "dead" || ctx.replay || !ctx.fallers || !ctx.fallers.has(p.id)) r.up = false;
      const plan = ctx.fallers && ctx.fallers.has(p.id) && !(p.down > 0) && !r.up ? tacklePlan(ctx.state, ctx.fallers) : null;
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
      if (st.phase !== "presnap" && (jump || ctx.snap || st.phase !== "live")) r.stanced = false;
      const riseU = !jump && !ctx.snap && st.phase === "live" && r.stanced ? st.t - snapDelay(p, hashId(p.id)) : 1;
      const riseG = p.side === "D" || riseU >= SNAP_RISE.over ? 1 : riseU <= 1e-6 ? 0 : smooth(clamp(riseU / SNAP_RISE.over, 0, 1));
      const isTrench = p.pos === "OL" || p.pos === "DL" || p.pos === "EDGE" || !!p.rush || !!p.block || (r.cur && (r.cur.sets || r.cur.pivots));
      const trenchTurn = !plan && !on && (st.phase === "live" || st.phase === "air" || (st.phase === "yac" && !st.run)) && (isTrench || (p.side === "O" && p.status === "blocking"));
      const pairTurn = trenchTurn && !!(r.gave || (p.side === "D" && p.rush && p.rush.phase === "free" && freed(st, p, ctx.replay, true, ctx.lead || 0)) || (p.side === "O" && beatenBy(p, st, ctx.replay, true, ctx.lead || 0)));
      const turnDt = pairTurn && ctx.playDt !== undefined ? Math.max(0, ctx.playDt) : dt;
      const faced = r.face;
      if (jump || ctx.snap) {
        r.face = want;
        r.faceV = 0;
      } else if (trenchTurn) {
        if (turnDt > 0) {
          const cap = (p.side === "D" && st.phase === "live" ? 8 : BY.pivots) * riseG;
          const alpha = (p.side === "D" && st.phase === "live" ? 60 : TRENCH_ALPHA) * riseG;
          if (alpha <= 1e-9 || cap <= 1e-9) {
            r.faceV = 0;
          } else {
            const gain = want === p.facing && !turning && !on ? 30 : 9;
            const subN = Math.max(1, Math.ceil(turnDt * 60 - 1e-9));
            const h = turnDt / subN;
            let rem = swing;
            for (let s = 0; s < subN; s++) {
              const aRem = Math.abs(rem);
              const wantV = Math.sign(rem) * Math.min(cap, aRem * gain, Math.sqrt(2 * alpha * aRem));
              r.faceV += clamp(wantV - r.faceV, -alpha * h, alpha * h);
              const step = r.faceV * h;
              if ((aRem < 1e-4 && Math.abs(r.faceV) < alpha * h) || (rem * step > 0 && Math.abs(step) >= aRem)) {
                r.face += rem;
                r.faceV = 0;
                break;
              }
              r.face += step;
              rem -= step;
            }
          }
        }
      } else {
        const most = (wrapping ? Math.max(TURN_DOWN[3], TURN_DOWN[0] * (1 - (ctx.deadFor || 0) / TURN_DOWN[2])) : plan ? Math.max(TURN_DOWN[1], TURN_DOWN[0] * (1 - (ctx.deadFor || 0) / TURN_DOWN[2])) : on && on.easy ? TURN_EASY : r.cur && r.cur.pivots ? BY.pivots : TURN) * dt * riseG;
        r.face += clamp(swing * e((want === p.facing && !turning && !on ? 30 : 9) * riseG), -most, most);
        r.faceV = dt > 0 ? angleDiff(r.face, faced) / dt : 0;
      }
      // Track trench contact onset for the trunk impact jolt (carry-in on the
      // rusher, rock-back and quarter-second recovery on the blocker).
      const roleJolt = p.rush ? "rush" : p.block ? "block" : null;
      const engJolt = roleJolt === "rush" ? p.rush.phase === "engaged" : roleJolt === "block" ? !!p.block.engaged : false;
      if (jump || ctx.snap || st.phase === "presnap" || !roleJolt) {
        r.jolt = null;
        r.wasEng = false;
      } else {
        if (engJolt && !r.wasEng) {
          let amp = 0.85;
          if (roleJolt === "rush") amp = clamp(r.sp / 5.5, 0.35, 1.15);
          else {
            const rm = p.block.rusherId ? st.byId[p.block.rusherId] : null;
            const vIn = rm ? Math.hypot((rm.vx || 0) - (p.vx || 0), (rm.vy || 0) - (p.vy || 0)) : 5;
            amp = clamp(vIn / 5.5, 0.45, 1.15);
          }
          r.jolt = { role: roleJolt, t: 0, amp };
        } else if (r.jolt) {
          r.jolt.t += engJolt ? dt : dt * 2;
          const span = r.jolt.role === "rush" ? JOLT.rise + JOLT.rushFall : JOLT.rise + JOLT.blockFall;
          if (r.jolt.t >= span) r.jolt = null;
        }
        r.wasEng = engJolt;
      }
      // How far round from his hips he is looking (to his left).
      // (Going straight away from it he could look over either shoulder:
      // he keeps to the one he has.)
      let round = looks === null ? 0 : angleDiff(looks, r.face);
      const other = Math.abs(round) > 2.2 && round * r.look < 0;
      if (other) round = -round;
      // His head is on what he is watching: it stays there while his hips
      // turn under it, and goes with it as it moves (LOOK_GOES). What is
      // eased is the rest: a look he takes up or lets go, and a change of
      // shoulder.
      let held = r.look;
      if (looks !== null) {
        const goes = r.watch === null ? 0 : clamp(angleDiff(looks, r.watch), -LOOK_GOES * dt, LOOK_GOES * dt);
        held = clamp(r.look + (other ? -1 : 1) * (goes - angleDiff(r.face, faced)), -Math.PI, Math.PI);
      }
      r.watch = looks;
      r.look = jump || ctx.snap ? round : held + (round - held) * e(10);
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
      if (ctx.state.phase === "presnap") r.stanced = (p.pos === "OL" || p.pos === "DL" || p.pos === "EDGE" || p.pos === "TE") && (T.kind === "three" || T.kind === "two");
      T.walks = r.walks;
      T.face = r.face;
      if (led && ctx.state.phase === "presnap" && SET[T.kind]) planted(T, led, r.face);
      // Looking round: shoulders and head turned from his hips. (On the
      // ground he doesn't: it goes out of him as he goes down, as fast as
      // the rest of him does, and comes back as he gets up.)
      r.lying = jump || ctx.snap || !r.cur ? (T.kind === "down" ? 1 : 0) : r.lying + ((T.kind === "down" ? 1 : 0) - r.lying) * e(T.rate);
      T.look = r.look * (1 - r.lying);
      // A man who has been beaten turns to run after his man with his head
      // on him: his hips turn as fast as a man turns (BY.pivots) and his
      // shoulders went round on them as far again with the look, faster
      // than a man turns. His shoulders' lead on his hips goes to the
      // look's share of it as it is eased (10 a second), and his shoulders
      // turn no faster than his hips may; his head takes the rest. Once he
      // is no longer beaten it goes back as it was, as fast, and is let go.
      if (T.beaten || r.chest != null) {
        const wants = overShoulder(T.look)[0];
        const was = r.chest ?? r.twisted ?? wants;
        const hips = angleDiff(r.face, faced);
        const cDt = ctx.state.phase !== "dead" && ctx.playDt !== undefined ? Math.max(0, ctx.playDt) : dt;
        const most = Math.max(BY.pivots * cDt, Math.abs(hips));
        const goes = cDt > 0 || Math.abs(hips) > 0 ? clamp(hips + (wants - was) * (1 - Math.exp(-cDt * 10)), -most, most) - hips : 0;
        r.chest = jump || ctx.snap ? null : clamp(was + goes, -ROUND[1], ROUND[1]);
        if (!T.beaten && r.chest !== null && Math.abs(r.chest - wants) < 1e-3) r.chest = null;
      }
      T.chest = r.chest ?? null;
      const [twist, yaw] = overShoulder(T.look, T.chest);
      r.twisted = twist;
      if (twist) {
        // His arms go round with his shoulders.
        const c = Math.cos(twist);
        const s = Math.sin(twist);
        for (const h of T.hands) {
          const f = h[0] - T.pelvisF;
          h[0] = T.pelvisF + f * c + h[1] * s;
          h[1] = -f * s + h[1] * c;
        }
      }
      // (The look is on top of the pose's own twist and head, r.own, which
      // are eased with the rest of it. The look is not eased again: it is
      // where his head is already. A pose's head is turned from his hips,
      // not from his shoulders.)
      const looking = (o) => {
        o.twist = r.own[0] + twist;
        o.headYaw = clamp(r.own[1] - twist - yaw, -1.75, 1.75);
        return o;
      };
      const c = r.cur;
      if (!c || ctx.snap || jump) {
        r.own = [T.twist, T.headYaw];
        r.handV[0][0] = r.handV[0][1] = r.handV[0][2] = 0;
        r.handV[1][0] = r.handV[1][1] = r.handV[1][2] = 0;
        r.cur = T;
        return looking(T);
      }
      const a = e(T.rate);
      const b = e(T.limbRate);
      r.own[0] += (T.twist - r.own[0]) * a;
      r.own[1] += (T.headYaw - r.own[1]) * a;
      for (const k of NUM) if (k !== "twist" && k !== "headYaw") c[k] += (T[k] - c[k]) * a;
      looking(c);
      // (However quickly a pose asks for them, a hand or a foot goes no
      // faster than a man's does: a defender's hand to a ball arriving was
      // up in one frame.)
      const arm = (T.kind === "throw" || T.kind === "load" ? LIMB.arm : LIMB.hand) * dt;
      // (A hand that was up for the ball comes down as an arm does, in
      // about a quarter of a second, not as fast as it went up: on a man
      // running it was down in four frames, a punch downward. Not the
      // hand of a man who has taken it: that goes to the ball.)
      const lowers = (c.reach || 0) > (T.reach || 0) + 1e-6 && ctx.state.carrier !== p.id;
      const slow = lowers ? Math.min(b, e(LOWERS[0])) : b;
      const dampHands = (T.kind === "block" || T.kind === "rush") && dt > 0 && !lowers;
      for (let i = 0; i < 2; i++) {
        toward(c.feet[i], T.feet[i], b, LIMB.foot * dt);
        if (dampHands) {
          const w = 13;
          const ew = Math.exp(-w * dt);
          const cur = c.hands[i];
          const to = T.hands[i];
          const vel = r.handV[i];
          for (let j = 0; j < 3; j++) {
            const d = cur[j] - to[j];
            const t = vel[j] + w * d;
            const next = to[j] + (d + t * dt) * ew;
            cur[j] += clamp(next - cur[j], -arm, arm);
            vel[j] = (vel[j] - w * t * dt) * ew;
          }
        } else {
          if (lowers && i === 1) toward(c.hands[i], T.hands[i], slow, Math.min(arm, LOWERS[1] * dt));
          else toward(c.hands[i], T.hands[i], b, arm);
          r.handV[i][0] = r.handV[i][1] = r.handV[i][2] = 0;
        }
      }
      c.kind = T.kind;
      c.since = T.since;
      c.beat = T.beat;
      c.low = T.low;
      c.walks = T.walks;
      c.sets = T.sets;
      c.strides = T.strides;
      c.rise = T.rise;
      // (reach: his hand up for the ball, eased as his limbs are.)
      c.reach = (c.reach || 0) + ((T.reach || 0) - (c.reach || 0)) * slow;
      if (c.reach < 0.005) c.reach = 0;
      c.grip = T.grip;
      c.role = T.role;
      c.engaged = T.engaged;
      c.handTarget = T.handTarget || null;
      c.freed = T.freed || null;
      if (T.airFree) {
        c.airFree = true;
        c.airBeat = T.airBeat;
      } else if (c.airFree) {
        delete c.airFree;
        delete c.airBeat;
      }
      c.beaten = T.beaten || null;
      c.gives = T.gives || null;
      c.givesAll = T.givesAll || null;
      c.pivots = !!T.pivots;
      c.face = T.face;
      c.look = T.look;
      c.chest = T.chest;
      c.back = T.back;
      c.wrap = T.wrap;
      c.steps = T.steps;
      return c;
    },
  };
}
