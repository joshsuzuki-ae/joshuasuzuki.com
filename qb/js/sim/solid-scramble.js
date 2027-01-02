// A quarterback on the move among solid bodies. Run into a teammate or a
// blocked pair, he loses speed by mass and momentum and glances off along
// the contact; held against a body he slides off its shoulder, and a block
// he ran up into comes loose. A defender who misses him goes by or off him,
// and he feels it. Left to pick his own way, he takes a lane that is open
// between the bodies.
//
// The pairs he is in are settled here (scrambleStep). scrambleRule leaves
// the general solver only a backstop just inside each gap, for when it
// moves a body he has shoved back at him in the same step. Records go to
// state.bumps, state.swerves and state.carryLanes.
//
// state.qbBody, from his first step on his own feet:
//   since   when that was
//   spans   [{ t0, t1 }] the stretches his contacts were settled over
//   on      whether they are this step
//   touch   { id: { t0, t, side, bump, ... } } bodies he is against
//   beat    [{ id, t0, side, hx, hy, hit, bump }] defenders who missed him
//   aside   { id: { t0, side, off, rec } } teammates stepping out of his way
//   feel    { until, loss, cap, vx, vy } what a missed tackle costs him
//   glide   { x, y, ux, uy, until, hold, on } the way contact turned his feet
//   jam     seconds he has been held up against bodies
//   lane    the way through bodies he picked for himself (openLane)
//   jar     { id: until } when each rusher whose block he ran into comes off it
//   over    { id: { t0, until, top } } pursuers on a keep going over the line
//   back    { fixed, blind, by: { id: { side, hit } } } while he takes his drop up again

import { clamp, lerp, angleDiff } from "./geom.js";
import { atan2, sin, cos } from "./math.js";
import { FIELD_WIDTH, END_LINE_OWN } from "./field.js";
import { bulkOf, gapOf } from "./solid-read.js";

export const SCRAMBLE_RULES = {
  on: true,
  // Contact.
  backstop: 0.05, // yards inside the gap the general solver still holds
  chase: 0.62, // most yards a free defender is kept off him, inside every tackle's reach
  mesh: 0.5, // yards kept off the back just out of the exchange
  meshHold: 0.5, // seconds after it that the general solver keeps the two
  meshFor: 0.3, // seconds that then eases out to the full gap over
  brace: 1.3, // times the mass of a blocked pair, set on its feet
  planted: 1.15, // and of a lineman alone
  giveMost: 2.6, // most yd/s a body is shoved at
  giveFor: 0.5, // seconds of contact over which it digs in
  dug: 0.75, // share he takes against a body that has
  part: 1.5, // most yd/s two overlapping bodies part at
  soft: 0.2, // yards before touching over which a hard hit is taken up
  softDec: 50, // yd/s per second it is taken up at
  glance: 0.4, // share of his share he takes in a glancing brush
  turn: 0.85, // share of the speed lost into a body that goes on along it
  turnSquare: 0.7, // share of that kept in a square hit
  rub: 0.06, // share of the speed along a body lost for each share lost into it
  slide: 3.0, // yd/s he works off a shoulder at, held against it
  slideOwn: true, // whether, just broken out of the drop, that is his own pace and not added to the body's
  slideAcc: 18, // yd/s per second he builds that at
  glide: true, // whether coming back round off a body is free of a cut's cost
  ownCut: true, // whether a cut the player has called stays his own through contact
  round: 6, // rad/s his feet come back round at
  hold: 0.06, // seconds his feet keep the way contact gave them
  roundFor: 0.45, // seconds they have for that
  skin: 0.08, // yards outside touching within which he still counts as against it
  keep: 0.4, // seconds the side he took is kept after parting
  jamAfter: 0.25, // seconds held up before bodies start to give way
  jamOver: 0.4, // seconds that takes to be full
  squeeze: 0.86, // share of the gap left when he is squeezed through a tight hole
  hard: 9, // yd/s of closing speed that makes a full-force bump
  openFor: 0.25, // seconds over which the full gap opens when he breaks out from under center
  openFrom: 0.55, // yards kept off a teammate at the start of that
  // Running up into one of his own blocks knocks it loose. Glancing off
  // that blocker would otherwise carry him round the rusher behind it.
  jar: true,
  jarFrom: 2, // least yd/s into the block that does it
  jarSquare: 0.6, // and least cosine of how square on
  jarUp: 0.3, // least share of his way upfield, and least share into the block
  jarShed: 0.05, // seconds after a square hit that the rusher comes off
  jarLate: 0.2, // and after the least hit that counts
  // Let go, he holds his ground against teammates who come into him.
  stand: true,
  standShare: 0.05, // share he takes off a free teammate then
  standPair: 0.4, // and off one in a block
  standRound: 1.6, // yd/s that teammate goes round him at
  pressFor: 0.2, // seconds pressed up against a body near the line that commit him
  pressNear: 1.5, // yards from the line within which that counts
  // Taking his drop up again after a brief breakout.
  back: true,
  backLook: 0.5, // seconds ahead a free teammate steers round him
  backRoom: 0.35, // yards before touching over which a body gives way to him
  backDec: 20, // yd/s per second that body takes the closing speed up at
  backMost: 4, // most yd/s it gives at
  backAcc: 40, // yd/s per second it builds that at
  backShare: 0.15, // share of the way round he takes off a free teammate
  backPair: 0.5, // and off a blocked pair
  backLean: 2, // most yd/s he leans off his way back for it
  // Teammates who see him coming.
  aside: true,
  look: 0.7, // seconds ahead they see him
  asideV: 1.3, // yd/s a free teammate steps aside at
  asideMost: 0.5, // yards at most
  pairV: 0.9, // yd/s a blocked pair gives
  pairMost: 0.35,
  carried: true, // whether pass blocks are left to the pocket's own code
  // Missed tackles.
  missNear: 2.4, // yards within which a defender going down missed him
  missFor: 0.4, // seconds after the miss that it still counts as fresh
  byGain: 1, // most yd/s going by adds to the pace he came with
  byFloor: 3.5, // or to this, whichever is more
  byRoom: 0.1, // yards over the gap a beaten man goes by at
  byGap: 0.92, // share of the gap he is kept off at least
  byAcc: 40, // yd/s per second he is turned aside at
  byMost: 5, // most yd/s across
  byOn: 1.5, // least yd/s he carries on past the quarterback at
  byShare: 0.25, // share of the way round that the quarterback takes
  feel: 0.22, // share of speed a head-on broken tackle costs
  feelArm: 0.1, // and an arm tackle from the side
  feelFor: 0.12, // seconds it is taken over
  feelBack: 5, // yd/s per second he gathers it back at
  knock: 1.5, // yd/s across it knocks him
  // Lanes.
  lanes: true,
  every: 0.05, // seconds between looks
  laneStep: 0.1, // seconds a look ahead steps by
  laneFor: 1.0, // seconds looked ahead
  laneAcc: 25, // yd/s per second his course is expected to bend
  laneRoom: 0.1, // yards over the gap that make a way between bodies open
  laneGive: 0.15, // yards he counts on a teammate giving
  laneFree: 0.2, // and on one in no block, who steps aside
  laneHit: 3, // what each yard short of `laneRoom` costs
  laneStay: 0.35, // what staying in the present lane is worth
  laneBack: 0.8, // what crossing over to a lane on the other side costs
  laneBackFor: 1, // seconds over which that fades once he has straightened
  laneEase: true, // whether he bends onto a new lane without paying for a cut
  keepWide: 0.6, // most radians off a given way
  keepBend: 1.0, // what each of them costs
  keepHit: 1.6, // times `laneHit` on a given way
  keepFoe: 2, // yards from a defender that count on a given way
  keepFoeW: 0.3, // and how much
  laneTurn: 5, // rad/s the way he picks comes round at
  laneLat: 28, // most yd/s per second across his feet bend onto it with
  keepHold: 0.2, // seconds a bend round a body is held before it may change
  // Pursuers.
  pack: true,
  packRoom: 1.5, // yards two pursuers keep between them away from the ball
  packNear: 2.5, // yards from him inside which they close in together
  packTail: 1.2, // and the least two trailing him keep there
  packV: 2.4, // most yd/s they part at
  packAcc: 26, // yd/s per second
  packLead: 0.25, // share of that the one nearer him takes
  over: true, // whether pursuers on a keep go over the top of the line
  overRoom: 1.3, // yards over the deepest man of it they run at
  overLook: 4, // yards along their way they look for it
  overUp: 0.6, // most yards deeper than them that a block off the line counts as part of it
  overAcc: 16, // yd/s per second they turn onto that way with
  overFrom: 4, // yards from him beyond which they do
  overPace: 0.9, // share of their chase pace meanwhile
  fitRoom: 1.5, // yards over the line a man still flowing with the fake stays
};

const K = SCRAMBLE_RULES;
const len = (x, y) => Math.sqrt(x * x + y * y);
const r3 = (v) => Math.round(v * 1000) / 1000;

export const solidQb = (state) => K.on && state.solid === 1;
export const solidLanes = (state) => K.on && K.lanes && state.solid === 1;

// Whether the quarterback is moving on his own feet with the ball.
function afoot(state) {
  if (state.phase !== "live" || state.struggle || !state.ball || state.ball.state !== "held" || state.qbDown) return false;
  const f = state.free;
  // An assisted step up out of the drop is the game's own footwork, left
  // to the general solver as it is for a quarterback nobody steered.
  if (f) return f.broke !== null && !f.ride && !(f.body && f.body.climb);
  if (state.drop && state.drop.run) return false;
  if (state.optionKeep) {
    const W = state.rpoRun && state.rpoRun.back && state.rpoRun.back.pass;
    return !(W && !W.gone);
  }
  return !!state.qbSet && !state.blind && !!(state.steered || state.tucked || state.scramble || state.qbRunner || state.escapeDir);
}

function bodyOf(state) {
  return state.qbBody || (state.qbBody = { since: state.t, spans: [], on: false, touch: {}, beat: [], aside: {}, feel: null, glide: null, jam: 0, lane: null, over: {}, ux: 0, uy: 0, blind: false });
}

const tieOf = (p) => (p.solid ? p.solid.tie : null);

// The other man in the block `p` is in, or null.
function partnerOf(state, p) {
  const tie = tieOf(p);
  if (p.side === "D") {
    const rs = p.rush;
    if (rs && rs.phase === "engaged" && rs.blockerId) return state.byId[rs.blockerId] || null;
    if (p.heldBy && p.blockedUntil > state.t) return state.byId[p.heldBy] || null;
    if (tie != null) for (const o of state.offense) if (tieOf(o) === tie) return o;
    return null;
  }
  const k = p.block;
  if (k && k.rusherId) {
    const r = state.byId[k.rusherId];
    if (r && r.rush && r.rush.phase === "engaged" && r.rush.blockerId === p.id) return r;
  }
  if (tie != null) return state.byId[tie] || null;
  if (p.screenBlock && p.screenBlock.engaged) {
    const d = state.byId[p.screenBlock.engaged];
    if (d && d.blockedUntil > state.t) return d;
  }
  return null;
}

const held = (state, d) => (!!d.rush && d.rush.phase === "engaged" && !!d.rush.blockerId) || d.blockedUntil > state.t || tieOf(d) != null;

// 0..1: how far the back he has just come off the mesh with still has the
// exchange's own room. At 1 the pair is left to the general solver.
function meshing(state, p) {
  const m = state.mesh;
  if (!m || p.id !== m.rb) return 0;
  const W = state.rpoRun && state.rpoRun.back && state.rpoRun.back.pass;
  let from = Math.max(m.t1 ?? m.t ?? 0, state.optionKeep && state.scramble ? state.scramble.t0 : 0) + K.meshHold;
  if (W) from = Math.max(from, W.until);
  return clamp(1 - (state.t - from) / K.meshFor, 0, 1);
}

const jamOf = (B) => clamp((B.jam - K.jamAfter) / K.jamOver, 0, 1);

// The yards he keeps off `p` now.
function roomFor(state, B, p) {
  const gap = gapOf(state.qb, p);
  if (p.side === "D") {
    if (p.down > 0) return gap * K.byGap;
    if (!held(state, p)) return Math.min(gap, K.chase);
    return gap * lerp(1, K.squeeze, jamOf(B));
  }
  let g = gap * lerp(1, K.squeeze, jamOf(B));
  if (B.open && state.t < B.open && p.pos === "OL") g = lerp(g, Math.min(g, K.openFrom), clamp((B.open - state.t) / K.openFor, 0, 1));
  const mesh = meshing(state, p);
  return mesh > 0 ? lerp(g, Math.min(g, K.mesh), mesh) : g;
}

// The way he is trying to go, into B.ux, B.uy (0, 0 when let go).
function intent(state, B) {
  const f = state.free;
  let x = 0;
  let y = 0;
  if (f && f.body) {
    if (f.top > 0) {
      x = f.body.ux;
      y = f.body.uy;
    }
  } else {
    const mv = state.moveInput;
    const L = B.lane;
    if (state.optionKeep && L && state.t - L.at < 0.05) {
      x = L.ux;
      y = L.uy;
    } else if (mv) {
      x = mv.x;
      y = mv.y;
    } else if (state.optionKeep) y = 1;
  }
  const l = len(x, y);
  B.ux = l > 1e-6 ? x / l : 0;
  B.uy = l > 1e-6 ? y / l : 0;
}

// ------------------------------------------------------------ records

function bump(state, qb, p, kind, nx, ny, close, force, side) {
  const r = bulkOf(qb).r;
  state.bumps.push({ a: qb.id, b: p.id, t0: state.t, t1: null, kind, x: r3(qb.x + nx * r), y: r3(qb.y + ny * r), nx: r3(nx), ny: r3(ny), close: r3(close), force: r3(clamp(force, 0, 1)), da: { vx: 0, vy: 0 }, db: { vx: 0, vy: 0 }, side });
  return state.bumps.length - 1;
}
function closeBump(state, i) {
  const b = i >= 0 ? state.bumps[i] : null;
  if (b && b.t1 == null) b.t1 = state.t;
}

function rest(state, B) {
  if (!B.on) return;
  B.on = false;
  const s = B.spans[B.spans.length - 1];
  if (s && s.t1 === null) s.t1 = state.t;
  if (B.blind && state.qb.solid) state.qb.solid.blind = false;
  B.blind = false;
  for (const id in B.touch) closeBump(state, B.touch[id].bump);
  for (const m of B.beat) closeBump(state, m.bump);
  for (const id in B.aside) endAside(state, B.aside[id]);
  B.touch = {};
  B.beat = [];
  B.aside = {};
  B.feel = null;
  B.glide = null;
  B.jam = 0;
}

// ------------------------------------------------------------ his feet

// Whether the player is in the middle of a cut he called himself. Contact
// then neither takes that cut over nor spares him its cost.
function cutting(state, B) {
  const k = state.free && state.free.body;
  if (!K.ownCut || !k || k.assist) return false;
  const G = B.glide;
  if (G && B.ux * G.ux + B.uy * G.uy < 0.85) {
    B.glide = null;
    return true;
  }
  return !G && !!k.cut && k.cutKeep < 0.93;
}

// Contact has turned him onto (x, y).
function turned(state, B, x, y, on) {
  if (!K.glide || (!B.ux && !B.uy) || !state.free) return;
  if (!on && cutting(state, B)) return;
  const G = B.glide || (B.glide = { x, y, ux: B.ux, uy: B.uy, until: 0, hold: 0, on });
  if (!on) G.hold = state.t + K.hold;
  if (G.on && !on) return;
  G.x = x;
  G.y = y;
  G.ux = B.ux;
  G.uy = B.uy;
  G.on = on;
  G.until = state.t + K.roundFor;
}

// One step of his feet while contact has him off the way (ux, uy) he is
// steered, or just after. `gain`: yd/s he can add this step. False leaves
// the step to his usual stride.
export function glideStep(state, ux, uy, want, gain, dt) {
  const B = state.qbBody;
  const G = B.glide;
  const qb = state.qb;
  const sp = len(qb.vx, qb.vy);
  if (!G) {
    // Bending onto the lane he picked is no hard cut either.
    const L = B.lane;
    if (!K.laneEase || !L || state.t - L.at > 0.05 || !state.free.body.assist || want < 1e-6 || sp < 0.9) return false;
    const c = (qb.vx * ux + qb.vy * uy) / sp;
    if (c < 0.6 || state.free.body.cut) return false;
    comeRound(qb, sp, ux, uy, c, want, gain, Math.min(K.round * 0.7, K.laneLat / sp) * dt, dt);
    return true;
  }
  // Steered another way, his feet answer as ever.
  const own = !!state.free && !!state.free.body && state.free.body.assist;
  if (state.t > G.until || ux * G.ux + uy * G.uy < (own ? 0.3 : 0.85) || want < 1e-6 || sp < 0.9) {
    B.glide = null;
    return false;
  }
  const hx = qb.vx / sp;
  const hy = qb.vy / sp;
  // Still being turned, his feet go with it.
  const carried = !G.on && state.t <= G.hold;
  const tx = G.on ? G.x : carried ? hx : ux;
  const ty = G.on ? G.y : carried ? hy : uy;
  const c = clamp(hx * tx + hy * ty, -1, 1);
  if ((!G.on && !carried && c > 0.9995) || c < -0.2) {
    B.glide = null;
    return false;
  }
  const top = G.on ? Math.max(sp, Math.min(want, K.slide)) : want;
  comeRound(qb, sp, tx, ty, c, top, gain, (own ? Math.min(K.round, (K.laneLat * 1.2) / sp) : K.round) * dt, dt);
  return true;
}

function comeRound(qb, sp, tx, ty, c, top, gain, a, dt) {
  const hx = qb.vx / sp;
  const hy = qb.vy / sp;
  const ca = cos(a);
  if (c < ca) {
    const sa = sin(a) * (hx * ty - hy * tx >= 0 ? 1 : -1);
    tx = hx * ca - hy * sa;
    ty = hx * sa + hy * ca;
  }
  const v = top > sp ? Math.min(top, sp + gain) : Math.max(top, sp - 9 * dt);
  qb.vx = tx * v;
  qb.vy = ty * v;
}

// ------------------------------------------------------------ the step

const NEAR = []; // scratch, filled and emptied within one step

// Once a step, before any pair is looked at.
export function scrambleStep(state, dt, how) {
  if (!solidQb(state) || !(dt > 0)) return;
  if (state.qbBody && state.qbBody.back && !regaining(state, how)) leaveBack(state, state.qbBody);
  if (how !== "play" || !afoot(state)) {
    if (state.qbBody) {
      rest(state, state.qbBody);
      if (regaining(state, how)) makeWay(state, state.qbBody, dt);
      if (K.pack && how === "struggle" && state.struggle && state.tackle && state.tackle.carrier === state.qb.id) spread(state, dt);
    }
    return;
  }
  const B = bodyOf(state);
  const qb = state.qb;
  const S = qb.solid;
  if (!B.on) {
    B.on = true;
    B.spans.push({ t0: state.t, t1: null });
    // Just off the snap under center he stands close behind his line.
    B.open = state.t < 0.6 && state.clock && state.clock.kind === "center" ? state.t + K.openFor : 0;
    if (S) {
      // His feet are the player's, or his own lane's, from here.
      if (!S.blind) B.blind = S.blind = true;
      if (S.on && !S.rail) {
        S.on = S.still = false;
        S.of = null;
        S.side = 0;
        S.sx = S.sy = S.rest = 0;
      }
      S.shake = 0;
    }
  }
  intent(state, B);
  NEAR.length = 0;
  gather(state.offense, qb);
  gather(state.defense, qb);
  if (B.glide) B.glide.on = false;

  if (K.pack && (state.qbRunner || state.scramble || state.tucked)) spread(state, dt);
  beaten(state, B, dt);
  feelIt(state, B, dt);
  if (K.aside) stepAside(state, B, dt);

  // Nearest first.
  if (NEAR.length > 1) NEAR.sort((a, b) => len(a.x - qb.x, a.y - qb.y) - len(b.x - qb.x, b.y - qb.y));
  let against = 0;
  for (let i = 0; i < NEAR.length; i++) if (meet(state, B, NEAR[i], dt, false)) against++;
  // Wedged between two: settle both once more.
  if (against > 1) for (let i = 0; i < NEAR.length; i++) meet(state, B, NEAR[i], dt, true);

  for (const id in B.touch) {
    const c = B.touch[id];
    if (c.t < state.t) {
      if (c.bump >= 0 && state.t - c.t > 0.08) {
        closeBump(state, c.bump);
        c.bump = -1;
      }
      if (state.t - c.t > K.keep) delete B.touch[id];
    }
  }
  const going = B.ux || B.uy;
  const on = qb.vx * B.ux + qb.vy * B.uy;
  if (against && going && on < 1.8) B.jam += dt;
  else if (!against) B.jam = Math.max(0, B.jam - dt * 1.5);
  if (against) {
    const k = state.free && state.free.body;
    if (k && !cutting(state, B)) {
      // Turned off a body is no cut of his own.
      k.cut = 0;
      k.shed = null;
    }
    if (K.glide && !B.glide) turned(state, B, B.ux, B.uy, false);
    else if (B.glide) {
      B.glide.until = state.t + K.roundFor;
      B.glide.hold = state.t + K.hold;
    }
  }
  // Never shoved back through the end line or, with a throw waiting, over the line.
  if (qb.y + qb.vy * dt < END_LINE_OWN + 0.5 && qb.vy < 0) qb.vy = Math.max(qb.vy, (END_LINE_OWN + 0.5 - qb.y) / dt);
  if (state.throwQueue && !state.qbRunner && qb.vy > 0 && qb.y + qb.vy * dt > state.los + 0.2) qb.vy = Math.max(0, state.los + 0.2 - qb.y) / dt;
  NEAR.length = 0;
}

function gather(list, qb) {
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (p === qb || p.id === qb.id) continue;
    const dx = p.x - qb.x;
    const dy = p.y - qb.y;
    if (dx < 6 && dx > -6 && dy < 6 && dy > -6) NEAR.push(p);
  }
}

// Adjusts `out` for the pair a, b. True when this settles the pair.
export function scrambleRule(state, a, b, how, out) {
  const B = state.qbBody;
  if (B && B.back && how === "play" && K.on) return backRule(state, a, b, out);
  if (!B || !B.on || how !== "play" || !K.on) return false;
  const qb = state.qb;
  if (a !== qb && b !== qb) return false;
  const o = a === qb ? b : a;
  if (o.side !== "D" && meshing(state, o) === 1) return false;
  out.kind = "";
  // Whatever the solver does to the other man afterwards, he stays out of
  // the quarterback.
  out.gap = roomFor(state, B, o) - K.backstop;
  out.give = a === qb ? 0 : 1;
  out.avoid = false;
  return true;
}

// How open the ground is beside `p`, on the side (sx, sy).
function roomBeside(state, p, sx, sy, skip) {
  const x = p.x + sx * 1.0;
  const y = p.y + sy * 1.0;
  let room = Math.min(3, x, FIELD_WIDTH - x, y - END_LINE_OWN);
  for (let i = 0; i < NEAR.length; i++) {
    const o = NEAR[i];
    if (o === p || o === skip) continue;
    const g = len(o.x - x, o.y - y) - (o.side === "D" && !held(state, o) && !(o.down > 0) ? 0.6 : 0);
    if (g < room) room = g;
  }
  return room;
}

// Which way round `p` he goes: +1 to the left of the normal (nx, ny).
function sideRound(state, B, p, mate, nx, ny) {
  const qb = state.qb;
  const tx = -ny;
  const ty = nx;
  const lean = (B.ux * tx + B.uy * ty) * 1.5 + ((qb.vx - p.vx) * tx + (qb.vy - p.vy) * ty) * 0.25;
  let score = lean;
  if (Math.abs(lean) < 0.9) {
    score += 0.35 * (roomBeside(state, p, tx, ty, mate) - roomBeside(state, p, -tx, -ty, mate));
    // Round a pair by the near man's outside, not between the two.
    if (mate) score -= clamp(((mate.x - p.x) * tx + (mate.y - p.y) * ty) * 0.8, -0.6, 0.6);
    // The side a teammate is stepping away from.
    const a = B.aside[p.id];
    if (a) score -= 0.5 * (a.sx * tx + a.sy * ty);
  }
  // Keep going round the same way as off the body just left.
  for (const id in B.touch) {
    const c = B.touch[id];
    if (id !== p.id && state.t - c.t < 0.2) score += 0.4 * (c.wx * tx + c.wy * ty);
  }
  if (Math.abs(score) < 0.02) return qb.x < FIELD_WIDTH / 2 ? (tx > 0 ? 1 : -1) : tx < 0 ? 1 : -1;
  return score > 0 ? 1 : -1;
}

// 0..1: how free `p` (with his partner) is to give ground along (ux, uy).
// Shoved into a third body he would only be pushed back.
function freeTo(p, mate, ux, uy) {
  if (p.solid && p.solid.fixed) return 0;
  let w = 1;
  const tie = tieOf(p);
  const pr = bulkOf(p).r;
  for (let i = 0; i < NEAR.length; i++) {
    const o = NEAR[i];
    if (o === p || o === mate || (tie != null && tieOf(o) === tie)) continue;
    const gap = pr + bulkOf(o).r;
    for (let j = mate ? 1 : 0; j >= 0; j--) {
      const q = j ? mate : p;
      const rx = o.x - q.x;
      const ry = o.y - q.y;
      const ahead = rx * ux + ry * uy;
      if (ahead <= 0 || ahead > gap + 0.3) continue;
      if (Math.abs(rx * uy - ry * ux) > gap * 0.85) continue;
      const f = clamp((len(rx, ry) - gap) / 0.25, 0, 1);
      if (f < w) w = f;
    }
  }
  return w;
}

function push(p, dx, dy) {
  p.vx += dx;
  p.vy += dy;
  // A man still shaken by another hit carries this one too.
  const s = p.solid;
  if (s && s.shake > 0 && !s.rail) {
    s.lx += dx;
    s.ly += dy;
    const v = len(p.vx, p.vy);
    if (v > s.cap) s.cap = v;
  }
}

function shove(p, mate, dx, dy) {
  push(p, dx, dy);
  if (!mate) return;
  push(mate, dx, dy);
  // The second man of a double goes with them.
  const tie = tieOf(p);
  if (tie == null) return;
  for (let i = 0; i < NEAR.length; i++) {
    const o = NEAR[i];
    if (o !== p && o !== mate && tieOf(o) === tie) push(o, dx, dy);
  }
}

// One body against the quarterback. True while they touch.
function meet(state, B, p, dt, again) {
  const qb = state.qb;
  let nx = p.x - qb.x;
  let ny = p.y - qb.y;
  const d = len(nx, ny);
  if (d > 1.3) return false;
  const foe = p.side === "D";
  const down = foe && p.down > 0;
  if (down) for (let j = 0; j < B.beat.length; j++) if (B.beat[j].id === p.id) return false;
  const loose = foe && !down && !held(state, p);
  const mesh = foe ? 0 : meshing(state, p);
  if (mesh === 1) return false;
  const wall = !loose && !down && mesh === 0;
  const gap = roomFor(state, B, p);
  const room = d - gap;
  if (d < 1e-4) {
    nx = B.ux || 0;
    ny = B.ux || B.uy ? B.uy : 1;
  } else {
    nx /= d;
    ny /= d;
  }
  const rvx = qb.vx - p.vx;
  const rvy = qb.vy - p.vy;
  const close = rvx * nx + rvy * ny;
  const jam = jamOf(B);
  // The most closing speed that leaves them just touching. Coming in hard
  // on a teammate or a pair, the hit is taken up over the last stride.
  let allow = room >= 0 ? room / dt : Math.max(room / dt, -K.part - 2 * jam);
  const r2 = rvx * rvx + rvy * rvy;
  if (wall && room > 0 && close > 0) {
    const miss2 = d * d * (1 - (close * close) / r2);
    if (miss2 < gap * gap) allow = Math.min(allow, Math.max(room - K.soft, 0) / dt + Math.sqrt(2 * K.softDec * Math.min(room, K.soft)));
  }
  const touching = room < K.skin;
  if (close <= allow && !touching) return false;

  let c = B.touch[p.id];
  if (!c && again) return false;
  const mate = partnerOf(state, p);
  let mass = bulkOf(p).mass * (p.pos === "OL" || p.pos === "DL" ? K.planted : 1);
  if (mate) mass = (bulkOf(p).mass + bulkOf(mate).mass) * K.brace;
  const mq = bulkOf(qb).mass;
  let share = mass / (mq + mass); // the quarterback's
  // Whoever runs into the other takes more of it.
  const mine = Math.max(0, qb.vx * nx + qb.vy * ny);
  const his = Math.max(0, -(p.vx * nx + p.vy * ny));
  const lead = mine + his > 0.2 ? his / (mine + his) : 0.5;
  share = clamp(share * lerp(1.25, 0.35, lead), 0.1, 0.9);
  // Shoulder to shoulder, a teammate turns and lets him by.
  const rs = Math.sqrt(r2) || 1;
  const square = clamp(close / rs, 0, 1);
  if (!c) {
    const side = sideRound(state, B, p, mate, nx, ny);
    c = B.touch[p.id] = { t0: state.t, t: state.t, side, wx: -ny * side, wy: nx * side, bump: -1, fresh: true, hit: close, sq: square, ax: 0, ay: 0, bx: 0, by: 0 };
  } else if (c.fresh && close > c.hit) {
    c.hit = close;
    c.sq = square;
  }
  c.t = state.t;
  if (K.jar && mate && wall && !again && !c.jar) jarBlock(state, B, foe ? p : mate, c, nx, ny);
  if (!foe || mate) share *= lerp(K.glance, 1, clamp((square - 0.3) / 0.5, 0, 1));
  // A body gives ground at the hit and then digs in.
  if (wall) share = lerp(share, Math.max(share, K.dug), clamp((state.t - c.t0) / K.giveFor, 0, 1));
  // Let go, he holds his ground: a teammate coming into him goes round.
  const stands = K.stand && wall && !B.ux && !B.uy && !!state.free && (!foe || !!mate) && !(p.solid && (p.solid.fixed || p.solid.rail || p.solid.role === 5));
  if (stands) share = Math.min(share, mate || foe || tieOf(p) != null ? K.standPair : K.standShare);
  if (down) share = 0.15;
  else if (loose) share = Math.min(share, 0.3);
  if (mesh > 0) share *= 1 - 0.8 * mesh;
  share *= 1 - 0.7 * jam;

  // He steers the other way round: follow him.
  const steer = (B.ux * -ny + B.uy * nx) * c.side;
  if (!again && steer < -0.55 && state.t - c.t0 > 0.1) {
    c.side = -c.side;
    c.t0 = state.t;
  }
  // Standing, he lets a teammate by on the side that man is headed.
  if (stands && !again) {
    const by = -(rvx * -ny + rvy * nx);
    if (Math.abs(by) > 0.4 && !c.went) {
      c.side = by > 0 ? -1 : 1;
      c.went = true;
    }
  }
  const tx = -ny * c.side;
  const ty = nx * c.side;
  c.wx = tx;
  c.wy = ty;

  const q0x = qb.vx;
  const q0y = qb.vy;
  let ox = 0;
  let oy = 0;
  if (close > allow) {
    const ex = close - allow;
    let theirs = ex * (1 - share);
    const most = down || loose ? 6 : stands ? 4 : K.giveMost + 2 * jam;
    const given = Math.max(0, p.vx * nx + p.vy * ny);
    theirs = Math.min(theirs, Math.max(0, most - given) + (room < -0.1 ? 1 : 0));
    if (theirs > 0 && stands) {
      // He can always pull up; only going back needs room behind him.
      const pull = Math.min(theirs, his);
      theirs = pull + (theirs - pull) * freeTo(p, mate, nx, ny);
    } else if (theirs > 0) theirs *= freeTo(p, mate, nx, ny);
    const ours = ex - theirs;
    qb.vx -= nx * ours;
    qb.vy -= ny * ours;
    ox = nx * theirs;
    oy = ny * theirs;
    if (stands && !again) {
      const by = -(rvx * tx + rvy * ty);
      if (by > -K.standRound) {
        const dv = -Math.min(K.standRound + by, 14 * dt) * freeTo(p, mate, -tx, -ty);
        ox += tx * dv;
        oy += ty * dv;
      }
    } else if (!again && !down) {
      // Glancing off: some of what was lost goes on along the body, less
      // the squarer the hit, and rubbing costs a little of the rest.
      const along = (qb.vx - p.vx) * tx + (qb.vy - p.vy) * ty;
      const sq = Math.max(square, c.sq);
      const add = K.turn * ours * lerp(1, K.turnSquare, sq * sq) - K.rub * ours * clamp(along / 4, 0, 1);
      const to = Math.max(along, Math.min(along + add, Math.max(rs, K.slide)));
      const dv = add < 0 ? add : to - along;
      qb.vx += tx * dv;
      qb.vy += ty * dv;
    }
  }
  // Held against him, he works off the shoulder.
  const into = B.ux * nx + B.uy * ny;
  if (!again && into > 0.15 && !down && mesh < 0.5) {
    const top = (state.free && state.free.top) || 7;
    // Just broken out of the drop, he doesn't add the pace of a
    // body moving that way to his own.
    const young = K.slideOwn && state.free && state.free.abandoned && state.t - state.free.abandoned.t < 0.6;
    const along = (qb.vx - p.vx) * tx + (qb.vy - p.vy) * ty + (young ? Math.max(0, p.vx * tx + p.vy * ty) : 0);
    const want = Math.min(top, K.slide + 1.5 * jam) * clamp(0.5 + into, 0, 1);
    if (along < want) {
      const dv = Math.min(want - along, K.slideAcc * dt);
      qb.vx += tx * dv;
      qb.vy += ty * dv;
    }
    // Held up, the body in his way gives ground across.
    if (jam > 0) {
      const g = -1.6 * jam * freeTo(p, mate, -tx, -ty);
      const now = p.vx * tx + p.vy * ty;
      if (now > g) {
        const dv = Math.max(g - now, -12 * dt);
        ox += tx * dv;
        oy += ty * dv;
      }
    }
    // His feet drive along the body, leaning a little into it.
    const gx = tx + nx * 0.08;
    const gy = ty + ny * 0.08;
    const gl = len(gx, gy);
    if (!B.glide || !B.glide.on) turned(state, B, gx / gl, gy / gl, true);
  }
  if (ox || oy) shove(p, mate, ox, oy);

  if (wall) {
    c.ax += qb.vx - q0x;
    c.ay += qb.vy - q0y;
    c.bx += ox;
    c.by += oy;
    if (c.bump < 0 && c.fresh && touching) {
      c.fresh = false;
      if (c.hit > 0.6) {
        const force = clamp(c.hit / K.hard, 0, 1) * clamp(mass / 140, 0.7, 1.3);
        // A teammate walking into him where he stands only brushes by.
        const kind = c.hit < 1.5 || c.sq < 0.5 || (stands && mine < 1.5) ? "brush" : "pile";
        c.bump = bump(state, qb, p, kind, nx, ny, c.hit, Math.max(kind === "pile" ? 0.3 : 0.1, force), c.side);
      }
    }
    if (c.bump >= 0 && state.t - state.bumps[c.bump].t0 < 0.12) {
      const r = state.bumps[c.bump];
      r.da.vx = r3(c.ax);
      r.da.vy = r3(c.ay);
      r.db.vx = r3(c.bx);
      r.db.vy = r3(c.by);
    }
  }
  return touching || close > allow;
}

// He has run into the block holding `r`.
function jarBlock(state, B, r, c, nx, ny) {
  const rs = r.rush;
  const f = state.free;
  if (!rs || rs.phase !== "engaged" || !rs.blockerId || !f || state.qbRunner || state.runBlocking) return;
  if (c.hit < K.jarFrom || c.sq < K.jarSquare) return;
  if (B.uy < K.jarUp || B.ux * nx + B.uy * ny < K.jarUp) return;
  const k = f.body;
  const D = f.def;
  // An escape from real pressure (`holdOn`, free-scramble-defense.js) and
  // a rollout his blockers are clearing keep their way out.
  if (!k || k.out || !D || D.wash > 0 || D.holdOn) return;
  c.jar = true;
  const hard = clamp((c.sq - K.jarSquare) / Math.max(0.05, 1 - K.jarSquare), 0, 1);
  const due = state.t + lerp(K.jarLate, K.jarShed, hard);
  if (!B.jar) B.jar = {};
  if (!(B.jar[r.id] <= due)) B.jar[r.id] = due;
}

// Seconds left before rusher `r` comes off a block the quarterback ran
// into, or -1 when he didn't.
export function jarred(state, r) {
  const J = state.qbBody.jar;
  if (!J || J[r.id] === undefined || !solidQb(state)) return -1;
  const left = J[r.id] - state.t;
  // A block that outlasted it, or one taken up since, is left alone.
  if (left < -0.5) {
    delete J[r.id];
    return -1;
  }
  return Math.max(0, left);
}

// Whether he has pressed on up against a body near the line long enough
// to have committed. Solid bodies keep him further off the line itself.
export function pressedUp(state) {
  const B = state.qbBody;
  if (!B || !B.on || !solidQb(state) || B.uy < 0.5 || state.los - state.qb.y > K.pressNear) return false;
  for (const id in B.touch) {
    const c = B.touch[id];
    const p = state.byId[id];
    if (p && p.y > state.qb.y && state.t - c.t < 0.05 && state.t - c.t0 >= K.pressFor) return true;
  }
  return false;
}

// ------------------------------------------------------------ stepping aside

function endAside(state, a) {
  const r = a.rec >= 0 ? state.swerves[a.rec] : null;
  if (r) {
    r.t1 = state.t;
    r.off = r3(a.off);
  }
  a.rec = -1;
}

// Whether `p` sees the quarterback coming: facing his way, or near enough
// to hear and feel him.
function sees(qb, p) {
  const rx = p.x - qb.x;
  const ry = p.y - qb.y;
  return -(cos(p.facing) * rx + sin(p.facing) * ry) / (len(rx, ry) || 1) >= (p.pos === "OL" ? -0.2 : -0.6);
}

// Whether this is a pass block, whose blocker already rides his man off
// the quarterback's path (pocket.js, holdPair in free-scramble-defense.js).
// A second push, often the other way, would only fight that one.
const carried = (mate) => K.carried && !!mate && !!mate.rush && mate.rush.phase === "engaged";

function stepAside(state, B, dt) {
  const qb = state.qb;
  const sp = len(qb.vx, qb.vy);
  for (const id in B.aside) {
    const a = B.aside[id];
    if (state.t - a.t > 0.05) {
      if (a.rec >= 0) endAside(state, a);
      if (state.t - a.t > 1.2) delete B.aside[id];
    }
  }
  if (sp < 2.5) return;
  const hx = qb.vx / sp;
  const hy = qb.vy / sp;
  for (let i = 0; i < NEAR.length; i++) {
    const p = NEAR[i];
    if (p.side === "D" || p.down > 0) continue;
    const rx = p.x - qb.x;
    const ry = p.y - qb.y;
    const ahead = rx * hx + ry * hy;
    if (ahead < 0.2) continue;
    const across = ry * hx - rx * hy; // + to his left
    if (Math.abs(across) > gapOf(qb, p) + 0.1) continue;
    const closing = sp - (p.vx * hx + p.vy * hy);
    if (closing < 1.5 || ahead / closing > K.look) continue;
    if (meshing(state, p) > 0 || (state.screen && state.screen.targetId === p.id)) continue;
    let a = B.aside[p.id];
    const mate = partnerOf(state, p);
    if (carried(mate)) continue;
    if (!a) {
      if (!sees(qb, p) && !(mate && Math.abs(hx) > 0.6)) continue;
      const side = Math.abs(across) > 0.12 ? Math.sign(across) : roomBeside(state, p, -hy, hx, mate) >= roomBeside(state, p, hy, -hx, mate) ? 1 : -1;
      a = B.aside[p.id] = { t0: state.t, t: state.t, side, sx: -hy * side, sy: hx * side, off: 0, rec: -1, noted: false };
    }
    a.t = state.t;
    if (a.off >= (mate ? K.pairMost : K.asideMost)) continue;
    const sx = a.sx;
    const sy = a.sy;
    const want = (mate ? K.pairV : K.asideV) * clamp((state.t - a.t0) / 0.15, 0.2, 1) * freeTo(p, mate, sx, sy);
    const now = p.vx * sx + p.vy * sy;
    if (now < want) {
      const dv = Math.min(want - now, 10 * dt);
      shove(p, mate, sx * dv, sy * dv);
    }
    a.off += Math.max(0, Math.min(want, now + 10 * dt)) * dt;
    if (a.rec < 0 && a.off > 0.15 && !a.noted) {
      a.noted = true;
      // side: to the stepping man's own left or right.
      const left = cos(p.facing) * sy - sin(p.facing) * sx >= 0 ? 1 : -1;
      a.rec = state.swerves.length;
      state.swerves.push({ id: p.id, of: qb.id, t0: a.t0, t1: state.t + 0.3, side: left, off: r3(a.off) });
    } else if (a.rec >= 0) state.swerves[a.rec].t1 = state.t + 0.2;
  }
}

// ------------------------------------------------------------ missed tackles

// Whether `d`, down, has just missed a tackle on the quarterback. A man
// down for any other reason, or long since, is only a body to get by.
function missedHim(state, d) {
  const L = state.misses;
  if (L) {
    for (let i = L.length - 1; i >= 0; i--) {
      const m = L[i];
      if (state.t - m.t0 > K.missFor) break;
      if (m.id === d.id && m.carrier === state.qb.id) return true;
    }
  }
  // Misses kept off the record (tackleAttempt and checkSack in engine.js).
  if (d.down > 0.6) return false;
  return (d.tackleCd > state.t + 0.7 - K.missFor) || (!!d.missed && d.down > 0.5 - K.missFor && d.down <= 0.5);
}

function beaten(state, B, dt) {
  const qb = state.qb;
  for (let i = 0; i < NEAR.length; i++) {
    const d = NEAR[i];
    if (d.side !== "D" || !(d.down > 0)) continue;
    let known = false;
    for (let j = 0; j < B.beat.length; j++) if (B.beat[j].id === d.id) known = true;
    if (known) continue;
    const rx = d.x - qb.x;
    const ry = d.y - qb.y;
    const g = len(rx, ry);
    if (g > K.missNear || !missedHim(state, d)) continue;
    const sp = len(qb.vx, qb.vy);
    const hx = sp > 1 ? qb.vx / sp : B.ux || B.uy ? B.ux : cos(qb.facing);
    const hy = sp > 1 ? qb.vy / sp : B.ux || B.uy ? B.uy : sin(qb.facing);
    // Where he would cross, a moment on.
    const cx = rx + (d.vx - qb.vx) * 0.1;
    const cy = ry + (d.vy - qb.vy) * 0.1;
    const across = (cy * hx - cx * hy) * 0.5 + (ry * hx - rx * hy) * 0.5;
    const list = state.moves;
    const mv = list && list.length ? list[list.length - 1] : null;
    const moved = !!mv && mv.id === qb.id && Math.abs(mv.t0 - state.t) < 0.05 && !!mv.side;
    // His move goes away from the man. Nearly square on, the move decides.
    let side = across >= 0 ? 1 : -1;
    if (moved && Math.abs(across) < 0.25) side = -mv.side;
    else if (moved && mv.side !== -side) {
      mv.side = -side;
      if (mv.kind === "stiff" && mv.side === 1) {
        mv.kind = "cut";
        const M = state.misses && state.misses[state.misses.length - 1];
        if (M && M.id === d.id) M.kind = "cut";
      }
    }
    const head = g > 1e-4 ? (rx * hx + ry * hy) / g : 1;
    B.beat.push({ id: d.id, t0: state.t, side, hx, hy, hit: false, bump: -1, head, arm: g > 1.4 });
    if (B.touch[d.id]) {
      closeBump(state, B.touch[d.id].bump);
      delete B.touch[d.id];
    }
  }
  for (let j = B.beat.length - 1; j >= 0; j--) {
    const m = B.beat[j];
    const d = state.byId[m.id];
    if (!d || !(d.down > 0)) {
      closeBump(state, m.bump);
      B.beat.splice(j, 1);
      continue;
    }
    goBy(state, B, m, d, dt);
  }
}

function goBy(state, B, m, d, dt) {
  const qb = state.qb;
  const sp = len(qb.vx, qb.vy);
  // Follow his course loosely.
  if (sp > 2 && (qb.vx * m.hx + qb.vy * m.hy) / sp > 0.3) {
    const w = Math.min(1, dt * 6);
    const hx = lerp(m.hx, qb.vx / sp, w);
    const hy = lerp(m.hy, qb.vy / sp, w);
    const l = len(hx, hy) || 1;
    m.hx = hx / l;
    m.hy = hy / l;
  }
  const hx = m.hx;
  const hy = m.hy;
  const lx = -hy * m.side;
  const ly = hx * m.side;
  const rx = d.x - qb.x;
  const ry = d.y - qb.y;
  const g = len(rx, ry) || 1e-4;
  const along = rx * hx + ry * hy;
  const across = rx * lx + ry * ly;
  const full = gapOf(qb, d);
  const gap = full * K.byGap;
  const want = full + K.byRoom;
  const v0x = d.vx;
  const v0y = d.vy;
  const q0x = qb.vx;
  const q0y = qb.vy;

  if (!m.hit && (g < full + 0.3 || state.t - m.t0 > 0.1 || along < 0.2)) {
    m.hit = true;
    const close = Math.max(0, ((qb.vx - d.vx) * rx + (qb.vy - d.vy) * ry) / g);
    const w = clamp((m.head + 0.2) / 1.1, 0, 1) * (m.arm ? 0.4 : 1);
    const heavy = clamp(bulkOf(d).mass / bulkOf(qb).mass, 0.85, 1.3);
    const loss = clamp(lerp(K.feelArm, K.feel, w) * heavy * (m.arm ? 0.5 : 1), 0, 0.6);
    const knock = K.knock * lerp(0.6, 1, w) * heavy * (m.arm ? 0.4 : 1);
    const cap = Math.max(Math.min(sp, 2), sp * (1 - loss));
    B.feel = { until: state.t + K.feelFor, loss: sp - cap, cap, vx: -lx * knock, vy: -ly * knock };
    if (!m.arm) {
      m.bump = bump(state, qb, d, w > 0.6 ? "hit" : w > 0.25 ? "bump" : "brush", rx / g, ry / g, close, clamp(0.25 + loss * 2, 0, 1), -m.side);
      const r = state.bumps[m.bump];
      r.da.vx = r3(-hx * (sp - cap) - lx * knock);
      r.da.vy = r3(-hy * (sp - cap) - ly * knock);
    }
  }

  const mine = sp > 2 ? K.byShare : 0;
  let va = (d.vx - qb.vx) * hx + (d.vy - qb.vy) * hy; // along, relative
  const vc = (d.vx - qb.vx) * lx + (d.vy - qb.vy) * ly;
  if (along > -gap - 0.3 && along < 3) {
    // Off to his side before they are level.
    const left = want - across;
    if (left > 0) {
      const when = clamp((along - gap * 0.6) / Math.max(1, -va), 0.08, 0.4);
      const need = Math.min(K.byMost, left / when);
      if (vc < need) apart(qb, d, lx, ly, Math.min(need - vc, K.byAcc * dt), mine);
    }
    // And on by him, carrying what pace he came with.
    if (along > -gap && va > -K.byOn && sp > 1) {
      const own = d.vx * hx + d.vy * hy;
      const step = Math.max(-K.byOn - va, -K.byAcc * dt, Math.min(0, -3 - own));
      push(d, hx * step, hy * step);
      va += step;
    }
  }
  // Never through him. What is left to part them goes across his course
  // where it can, so that it doesn't stop him.
  const nx = rx / g;
  const ny = ry / g;
  const room = g - gap;
  const allow = room >= 0 ? room / dt : Math.max(room / dt, -2.5);
  const close = (qb.vx - d.vx) * nx + (qb.vy - d.vy) * ny;
  if (close > allow) {
    let ex = close - allow;
    const k = nx * lx + ny * ly;
    if (k > 0.3) {
      const dv = Math.min(ex / k, 6);
      apart(qb, d, lx, ly, dv, Math.min(mine, (K.byAcc * 0.5 * dt) / dv));
      ex -= dv * k;
    }
    if (ex > 1e-6) {
      const theirs = Math.min(ex, 8);
      push(d, nx * theirs, ny * theirs);
      qb.vx -= nx * (ex - theirs);
      qb.vy -= ny * (ex - theirs);
    }
  }
  // Going by turns his pace aside more than it adds to it.
  if (m.top === undefined) m.top = Math.max(K.byFloor, len(v0x, v0y) + K.byGain);
  const now = len(d.vx, d.vy);
  const top = Math.max(m.top, len(v0x, v0y));
  if (now > top) {
    const k = top / now - 1;
    push(d, d.vx * k, d.vy * k);
    // Except for what still keeps him out of the quarterback.
    const left = (qb.vx - d.vx) * nx + (qb.vy - d.vy) * ny - allow;
    if (left > 0) push(d, nx * Math.min(left, 8), ny * Math.min(left, 8));
  }
  if (Math.abs(qb.vx - q0x) + Math.abs(qb.vy - q0y) > 0.05) turned(state, B, B.ux, B.uy, false);
  if (m.bump >= 0) {
    const r = state.bumps[m.bump];
    if (state.t - r.t0 < 0.15) {
      r.db.vx = r3(r.db.vx + d.vx - v0x);
      r.db.vy = r3(r.db.vy + d.vy - v0y);
    }
    if (state.t - r.t0 > 0.25 || g > full + 0.6) {
      closeBump(state, m.bump);
      m.bump = -1;
    }
  }
}

function apart(qb, d, lx, ly, dv, mine) {
  const a = dv * mine;
  push(d, lx * (dv - a), ly * (dv - a));
  qb.vx -= lx * a;
  qb.vy -= ly * a;
}

function feelIt(state, B, dt) {
  const F = B.feel;
  if (!F) return;
  const qb = state.qb;
  const sp = len(qb.vx, qb.vy);
  if (state.t < F.until - 1e-6) {
    const k = Math.min(1, dt / K.feelFor);
    if (sp > F.cap) {
      const v = Math.max(F.cap, sp - F.loss * k);
      qb.vx *= v / sp;
      qb.vy *= v / sp;
    }
    qb.vx += F.vx * k;
    qb.vy += F.vy * k;
    if (state.free && state.free.body && !cutting(state, B)) state.free.body.cut = 0;
    turned(state, B, B.ux, B.uy, false);
    return;
  }
  F.cap += K.feelBack * dt;
  if (F.cap > 11 || state.t - F.until > 1) {
    B.feel = null;
    return;
  }
  if (sp > F.cap) {
    qb.vx *= F.cap / sp;
    qb.vy *= F.cap / sp;
  }
}

// ------------------------------------------------------------ lanes

const OBS = []; // scratch bodies for one look
let nObs = 0;
let nBody = 0;
function obstacle(state, qb, p) {
  const dx = p.x - qb.x;
  const dy = p.y - qb.y;
  const foe = p.side === "D";
  const down = foe && p.down > 0;
  const near = dy > -2 && dx * dx + dy * dy < 81;
  // A free defender is kept away from; everyone else is a body to get by.
  const tied = foe ? held(state, p) : tieOf(p) != null;
  const body = near && (!foe || (down && !passing(state, p)) || tied) && (foe || meshing(state, p) < 0.5);
  const threat = foe && !down && dy >= -1;
  if (!body && !threat) return;
  const o = OBS[nObs] || (OBS[nObs] = { x: 0, y: 0, vx: 0, vy: 0, foe: false, body: false, gap: 0 });
  nObs++;
  o.x = p.x;
  o.y = p.y;
  o.vx = p.vx;
  o.vy = p.vy;
  o.foe = threat;
  o.body = body;
  if (body) nBody++;
  // A teammate gives a little as he brushes by.
  o.gap = gapOf(qb, p) - (foe ? 0 : tied ? K.laneGive : K.laneFree);
}

const LOOK = { room: 0, clear: 0, x: 0, y: 0 };

// Room from defenders on the straight way (dx, dy) from him, and the least
// clearance over touching any body on the course his momentum takes there.
function lookAlong(qb, dx, dy, top) {
  const far = len(dx, dy) || 1;
  const ux = dx / far;
  const uy = dy / far;
  const tx = qb.x + dx;
  let room = Math.min(tx, FIELD_WIDTH - tx) + 1;
  for (let i = 0; i < nObs; i++) {
    const o = OBS[i];
    if (!o.foe) continue;
    const rx = o.x - qb.x;
    const ry = o.y - qb.y;
    const t = clamp(rx * ux + ry * uy, 0, far);
    const g = len(rx - ux * t, ry - uy * t);
    if (g < room) room = g;
  }
  LOOK.room = room;
  LOOK.x = qb.x + ux * Math.min(far, 5);
  LOOK.y = qb.y + uy * Math.min(far, 5);
  let clear = 9;
  if (nBody) {
    const wx = ux * top;
    const wy = uy * top;
    let x = qb.x;
    let y = qb.y;
    let vx = qb.vx;
    let vy = qb.vy;
    if (vx * vx + vy * vy < 4) {
      vx = ux * 2;
      vy = uy * 2;
    }
    const h = K.laneStep;
    const most = K.laneAcc * h;
    for (let k = 1; k * h <= K.laneFor + 1e-6; k++) {
      const ex = wx - vx;
      const ey = wy - vy;
      const e = len(ex, ey);
      const f = e > most ? most / e : 1;
      vx += ex * f;
      vy += ey * f;
      x += vx * h;
      y += vy * h;
      const t = Math.min(k * h, 0.5);
      // Further off counts for a little less: bodies will have moved.
      const slack = Math.max(0, k * h - 0.5) * 0.5;
      for (let i = 0; i < nObs; i++) {
        const o = OBS[i];
        if (!o.body) continue;
        const ox = o.x + o.vx * t - x;
        const oy = o.y + o.vy * t - y;
        if (ox > 1.5 || ox < -1.5 || oy > 1.5 || oy < -1.5) continue;
        const w = len(ox, oy) - o.gap + slack;
        if (w < clear) {
          clear = w;
          LOOK.x = x;
          LOOK.y = y;
        }
      }
      if ((x - qb.x) * ux + (y - qb.y) * uy > far) break;
    }
  }
  LOOK.clear = clear;
  return LOOK;
}

const crowd = (clear) => (clear >= K.laneRoom ? 0 : (K.laneRoom - Math.max(clear, -0.6)) * K.laneHit);

function laneOf(state, kind) {
  const B = bodyOf(state);
  let L = B.lane;
  if (!L) L = B.lane = { kind, dx: 0, dy: 1, off: 0, bent: -9, ux: 0, uy: 1, ang: 0, dt: 0, fresh: true, look: -9, at: -9, noted: null, notedAt: -9, shut: false, side: 0, sideAt: -9 };
  const gone = state.t - L.at > 0.3;
  if (gone || L.kind !== kind) {
    L.look = -9;
    L.side = 0;
    L.off = 0;
    L.kind = kind;
  }
  if (gone) L.fresh = true;
  L.dt = gone ? 0 : Math.min(state.t - L.at, 0.05);
  L.at = state.t;
  return L;
}

// Whether `p` has just missed him and is being taken by.
function passing(state, p) {
  const B = state.qbBody;
  if (!B) return false;
  for (let i = 0; i < B.beat.length; i++) if (B.beat[i].id === p.id) return true;
  return false;
}

// Eases the way handed out toward (ux, uy), into L.ux, L.uy. True once there.
function easeTo(state, L, ux, uy) {
  const to = atan2(uy, ux);
  if (L.fresh) {
    L.fresh = false;
    const qb = state.qb;
    const sp = len(qb.vx, qb.vy);
    const was = sp > 3 ? atan2(qb.vy, qb.vx) : to;
    L.ang = Math.abs(angleDiff(to, was)) < 0.9 ? was : to;
  }
  const d = angleDiff(L.ang, to);
  const most = K.laneTurn * L.dt;
  if (Math.abs(d) <= most) {
    L.ang = to;
    L.ux = ux;
    L.uy = uy;
    return true;
  }
  L.ang += d > 0 ? most : -most;
  L.ux = cos(L.ang);
  L.uy = sin(L.ang);
  return false;
}

function scan(state) {
  const qb = state.qb;
  nObs = nBody = 0;
  for (const p of state.offense) if (p.id !== qb.id) obstacle(state, qb, p);
  for (const d of state.defense) obstacle(state, qb, d);
}

// Takes up the way (dx, dy) and puts a change of it on the record.
function take(state, L, dx, dy, gx, gy, shut) {
  const l = len(dx, dy) || 1;
  L.dx = dx;
  L.dy = dy;
  L.ux = dx / l;
  L.uy = dy / l;
  L.look = state.t;
  const ang = atan2(dy, dx);
  const swing = L.noted === null ? 9 : Math.abs(angleDiff(ang, L.noted));
  if (state.carryLanes && state.t - L.notedAt > 0.4 && (swing > 0.3 || (shut && !L.shut))) {
    const off = Math.abs(angleDiff(ang, Math.PI / 2));
    const kind = off > 0.9 ? "bounce" : L.noted !== null && swing > 0.5 ? "cut" : off > 0.2 ? "bend" : "press";
    state.carryLanes.push({ id: state.qb.id, t0: state.t, x: r3(gx), y: r3(gy), kind, closed: shut });
    L.noted = ang;
    L.notedAt = state.t;
    L.shut = shut;
  }
}

const due = (state, L) => state.t - L.look >= K.every - 1e-6;

// Behind the line, the lane a quarterback left to himself runs: the widest
// through the rush that is open between the bodies. { x, y, sprint }.
export function openLane(state) {
  const qb = state.qb;
  const L = laneOf(state, "up");
  const ahead = Math.max(3, state.los + 1.5 - qb.y);
  if (due(state, L)) {
    scan(state);
    const was = state.runLaneDx ?? 99;
    // Having gone one way, he crosses back only for a plainly better lane.
    const back = L.side ? K.laneBack * clamp(1 - (state.t - L.sideAt) / K.laneBackFor, 0, 1) : 0;
    let best = -Infinity;
    let pick = 0;
    let gx = 0;
    let gy = 0;
    let shut = false;
    for (let dx = -9; dx <= 9; dx += 0.5) {
      const r = lookAlong(qb, dx, ahead, 7.5);
      // A straighter lane wins a tie; so does the one he's already in.
      let v = Math.min(r.room, 3) - Math.abs(dx) * 0.04 + (Math.abs(dx - was) < 0.6 ? K.laneStay : 0) - crowd(r.clear);
      if (back > 0 && dx * L.side < 0) v -= back * Math.min(1, Math.abs(dx) / (ahead * 0.25));
      if (v > best) {
        best = v;
        pick = dx;
        gx = r.x;
        gy = r.y;
        shut = r.clear < -0.1;
      }
    }
    nObs = nBody = 0;
    if (Math.abs(pick) > ahead * 0.2) {
      L.side = pick > 0 ? 1 : -1;
      L.sideAt = state.t;
    }
    state.runLaneDx = pick;
    take(state, L, pick, ahead, gx, gy, shut);
  }
  const l = len(L.dx, ahead);
  if (easeTo(state, L, L.dx / l, ahead / l)) return { x: L.dx, y: ahead, sprint: true };
  return { x: L.ux * l, y: L.uy * l, sprint: true };
}

// The given way `way` ({ x, y }) of a designed keep, or of his own run past
// the line, bent round any body standing in it. `way` itself when none is.
export function bendLane(state, way) {
  const l = len(way.x, way.y);
  if (l < 1e-6) return way;
  const qb = state.qb;
  const L = laneOf(state, "keep");
  const ux = way.x / l;
  const uy = way.y / l;
  if (due(state, L) && !(L.off && state.t - L.bent < K.keepHold)) {
    L.look = state.t;
    let off = 0;
    if (inWay(state, qb, ux, uy)) {
      scan(state);
      const base = atan2(uy, ux);
      const was = L.off;
      let best = -Infinity;
      let gx = 0;
      let gy = 0;
      let shut = false;
      const n = 5;
      for (let i = 0; i <= 2 * n; i++) {
        const o = ((i & 1 ? 1 : -1) * ((i + 1) >> 1) * K.keepWide) / n;
        const r = lookAlong(qb, cos(base + o) * 5, sin(base + o) * 5, 7.5);
        const v = Math.min(r.room, K.keepFoe) * K.keepFoeW - crowd(r.clear) * K.keepHit - Math.abs(o) * K.keepBend + (was ? K.laneStay * clamp(1 - Math.abs(o - was) / 0.3, 0, 1) : 0);
        if (v > best + 1e-9) {
          best = v;
          off = o;
          gx = r.x;
          gy = r.y;
          shut = r.clear < -0.1;
        }
      }
      nObs = nBody = 0;
      if (off) take(state, L, cos(base + off), sin(base + off), gx, gy, shut);
    }
    if (off !== L.off) L.bent = state.t;
    L.off = off;
  }
  const c = cos(L.off);
  const s = sin(L.off);
  if (easeTo(state, L, ux * c - uy * s, ux * s + uy * c) && !L.off) return way;
  return { x: L.ux * l, y: L.uy * l, sprint: true };
}

function inWay(state, qb, ux, uy) {
  for (let i = 0; i < 2; i++) {
    const list = i ? state.defense : state.offense;
    for (let j = 0; j < list.length; j++) {
      const p = list[j];
      const rx = p.x - qb.x;
      const ry = p.y - qb.y;
      const along = rx * ux + ry * uy;
      if (along < -0.2 || along > 6 || Math.abs(rx * uy - ry * ux) > 1.4 || p.id === qb.id) continue;
      if (i && (!(p.down > 0) || passing(state, p)) && !held(state, p)) continue;
      return true;
    }
  }
  return false;
}

// ------------------------------------------------------------ pursuers

const big = (p) => p.pos === "OL" || p.pos === "DL" || p.pos === "EDGE";
const PACK = []; // scratch, filled and emptied within one step

// 0..1: how free a pursuer is to make room for another. -1: not in it.
function spare(state, d) {
  const s = d.solid;
  if (!s || s.fixed || s.rail || s.tie != null || d.blockedUntil > state.t) return -1;
  if (d.rush && d.rush.phase !== "free" && d.rush.phase !== "dropped") return -1;
  return s.role === 2 || s.role === 3 ? 0 : 1;
}

// Pursuers on their way to him, and those pulling up round the tackle,
// keep a stride of room between them. The one with further to go gives
// most of it.
function spread(state, dt) {
  const qb = state.qb;
  const D = state.defense;
  const R = K.packRoom;
  PACK.length = 0;
  for (let i = 0; i < D.length; i++) if (!big(D[i]) && spare(state, D[i]) >= 0) PACK.push(D[i]);
  for (let i = 0; i < PACK.length; i++) {
    const a = PACK[i];
    for (let j = i + 1; j < PACK.length; j++) {
      const b = PACK[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      if (dx > R + 1 || dx < -R - 1 || dy > R + 1 || dy < -R - 1) continue;
      const g = len(dx, dy);
      if (g > R + 0.8) continue;
      const fa = spare(state, a);
      const fb = spare(state, b);
      if (!fa && !fb) continue;
      const ga = len(a.x - qb.x, a.y - qb.y) || 1e-3;
      const gb = len(b.x - qb.x, b.y - qb.y) || 1e-3;
      const lead = ga <= gb ? a : b;
      const gl = Math.min(ga, gb);
      const pile = !!state.tackle;
      // Trailing him they keep most of it; meeting him they close in.
      const behind = (lead.x - qb.x) * qb.vx + (lead.y - qb.y) * qb.vy < 0;
      const room = pile ? R : lerp(Math.min(R, behind ? K.packTail : 0.8), R, clamp((gl - K.packNear) / 2.5, 0, 1));
      // Where they will be a moment on.
      const rvx = b.vx - a.vx;
      const rvy = b.vy - a.vy;
      const fx = dx + rvx * 0.25;
      const fy = dy + rvy * 0.25;
      const soon = len(fx, fy);
      const near = Math.min(g, soon);
      if (near >= room) continue;
      // The way to him, and across it.
      const ux = (qb.x - lead.x) / gl;
      const uy = (qb.y - lead.y) / gl;
      let nx = g > 1e-3 ? dx / g : 1;
      let ny = g > 1e-3 ? dy / g : 0;
      if (pile && (!fa || !fb)) {
        // Off a man in the tackle, and out from the pile.
        const f = fa ? a : b;
        const k = fa ? -1 : 1;
        const gf = fa ? ga : gb;
        nx = nx * 0.6 + ((k * (f.x - qb.x)) / gf) * 0.8;
        ny = ny * 0.6 + ((k * (f.y - qb.y)) / gf) * 0.8;
        const l = len(nx, ny) || 1;
        nx /= l;
        ny /= l;
      }
      // Running the same way, they part across it more than along it.
      const moving = pile && (!fa || !fb) ? 0 : clamp((a.vx * ux + a.vy * uy + b.vx * ux + b.vy * uy) / 8, 0, 1);
      if (moving > 0) {
        const across = (dx + fx) * -uy + (dy + fy) * ux;
        const side = Math.abs(across) > 0.05 ? (across > 0 ? 1 : -1) : (i + j) & 1 ? 1 : -1;
        const w = moving * 0.7;
        nx = lerp(nx, -uy * side, w);
        ny = lerp(ny, ux * side, w);
        const l = len(nx, ny) || 1;
        nx /= l;
        ny /= l;
      }
      const want = Math.min(K.packV, (room - near) * 5);
      const now = rvx * nx + rvy * ny;
      if (now >= want) continue;
      const dv = Math.min(want - now, K.packAcc * dt);
      let sa = !fa ? 0 : !fb ? 1 : lead === a ? K.packLead : 1 - K.packLead;
      if (fa && fb && Math.abs(ga - gb) < 0.3) sa = 0.5;
      partPair(a, b, nx, ny, a.down > 0 || b.down > 0 ? dv * 0.6 : dv, sa);
    }
  }
  PACK.length = 0;
}
function partPair(a, b, nx, ny, dv, sa) {
  if (sa > 0) push(a, -nx * dv * sa, -ny * dv * sa);
  if (sa < 1) push(b, nx * dv * (1 - sa), ny * dv * (1 - sa));
}

// Whether `p` is part of the pile along the line on a keep.
function inPile(state, p) {
  if (p.pos === "OL" || p.pos === "DL" || p.pos === "EDGE") return p.y > state.los - 1.5 && p.y < state.los + 5;
  return tieOf(p) != null || p.blockedUntil > state.t || (p.side !== "D" && p.status === "blocking");
}

// The least depth at which a man still flowing with the fake on a keep
// stays off the backs of the line at x.
export function fitDepth(state, d, x, y) {
  if (!K.over || !solidQb(state)) return y;
  let top = y;
  for (let i = 0; i < 2; i++) {
    const list = i ? state.defense : state.offense;
    for (let j = 0; j < list.length; j++) {
      const p = list[j];
      if (p === d || p.y > d.y + 0.5 || !inPile(state, p)) continue;
      const px = p.x + p.vx * 0.4;
      if (Math.abs(px - x) > 1.6 && Math.abs(px - d.x) > 1.4) continue;
      top = Math.max(top, p.y + Math.max(0, p.vy) * 0.4 + K.fitRoom);
    }
  }
  return top;
}

// One step of a pursuer of a quarterback who kept it, bound for (tx, ty)
// at `v`. With the pile along the line in his way he goes over the top of
// it, as a backside linebacker scrapes. False leaves him to his chase.
export function overTop(state, d, tx, ty, v, dt) {
  if (!K.over || !solidQb(state) || !d.solid || d.down > 0) return false;
  const qb = state.qb;
  const g = len(qb.x - d.x, qb.y - d.y);
  const B = bodyOf(state);
  let o = B.over[d.id];
  if (g < K.overFrom || d.y > state.los + 7) {
    if (o) delete B.over[d.id];
    return false;
  }
  const dx = tx - d.x;
  const side = dx >= 0 ? 1 : -1;
  const far = Math.min(Math.abs(dx), K.overLook);
  // The deepest body between him and where he is going.
  let top = -Infinity;
  let at = 0;
  for (let i = 0; i < 2; i++) {
    const list = i ? state.defense : state.offense;
    for (let j = 0; j < list.length; j++) {
      const p = list[j];
      if (p === d || p === qb || !inPile(state, p)) continue;
      const px = p.x + p.vx * 0.3;
      const py = p.y + Math.max(0, p.vy) * 0.3;
      const along = (px - d.x) * side;
      if (along < -0.6 || along > far + 0.5) continue;
      // The height of his straight way there.
      const way = d.y + ((ty - d.y) * clamp(along, 0, far)) / (Math.abs(dx) || 1);
      if (py + K.overRoom < way || py > d.y + 2.5) continue;
      // A block further downfield is gone round, not climbed over.
      if (py > d.y + K.overUp && !big(p)) continue;
      if (py > top) {
        top = py;
        at = along;
      }
    }
  }
  if (top === -Infinity || Math.abs(dx) < 2) {
    if (!o || state.t > o.until) {
      if (o) delete B.over[d.id];
      return false;
    }
    top = o.top;
    at = 0.5;
  } else {
    if (!o) o = B.over[d.id] = { t0: state.t, until: 0, top };
    o.until = state.t + 0.15;
    o.top = top;
  }
  const rise = top + K.overRoom - d.y;
  // Climb first when the body is close, then run along over it.
  const run = clamp(at, 0.6, 2.5);
  let wx = side * run;
  let wy = rise > 0 ? rise * 1.3 : Math.max(rise, -0.3);
  const l = len(wx, wy) || 1;
  const sp = v * K.overPace;
  wx = (wx / l) * sp;
  wy = (wy / l) * sp;
  let ex = wx - d.vx;
  let ey = wy - d.vy;
  const e = len(ex, ey);
  const lim = K.overAcc * dt;
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  d.vx += ex;
  d.vy += ey;
  d.faceTarget = null;
  if (d.kin) {
    d.kin.want = sp;
    d.kin.asked = true;
  }
  return true;
}

// ------------------------------------------------------------ back to the drop

// Whether he is on the drop he took up again after a brief breakout. That
// path is planned (freeRide in free-scramble.js), so whatever the solver
// did to him would be undone in the next step.
function regaining(state, how) {
  const f = state.free;
  return K.back && how === "play" && !!f && !!f.ride && !!f.ride.again && state.phase === "live" && !state.struggle && !!state.qb.solid;
}

// The yards he keeps off `p` then, or 0 for a body left to the solver.
function backGap(state, p) {
  const gap = gapOf(state.qb, p);
  if (p.side === "D") return p.down > 0 || !held(state, p) ? 0 : Math.min(gap, K.chase);
  if (meshing(state, p) > 0 || (state.mesh && p.id === state.mesh.rb && state.mesh.given === null)) return 0;
  // Close behind the line coming off the snap under center.
  if (state.t < 0.5 && state.clock && state.clock.kind === "center") return Math.min(gap, 0.45);
  return gap;
}

// The share of the way round `p` that he takes himself.
function backShare(state, p) {
  const s = p.solid;
  if (s && (s.fixed || s.rail || s.role === 5)) return 1; // 5: ROLE.rail
  return tieOf(p) != null || partnerOf(state, p) ? K.backPair : K.backShare;
}

function backRule(state, a, b, out) {
  const qb = state.qb;
  if (a !== qb && b !== qb) return false;
  const o = a === qb ? b : a;
  const gap = backGap(state, o);
  if (!gap) return false;
  out.gap = Math.min(out.gap, gap) - K.backstop;
  out.give = a === qb ? 0 : 1;
  out.kind = "";
  out.slip = true;
  out.avoid = o.pos !== "OL" && tieOf(o) == null && !(o.down > 0);
  out.look = K.backLook;
  out.room = 0.05;
  out.long = 0.6;
  out.keep = 0.8;
  return true;
}

function leaveBack(state, B) {
  const S = state.qb.solid;
  if (S) {
    if (B.back.fixed) S.fixed = false;
    if (B.back.blind) S.blind = false;
  }
  B.back = null;
}

// Bodies in his way back to the drop give way ahead of him, a little at a
// time. What they can't give in time he leans off (leanOff).
function makeWay(state, B, dt) {
  const qb = state.qb;
  const S = qb.solid;
  if (!B.back) {
    B.back = { fixed: !S.fixed, blind: !S.blind, by: {} };
    S.fixed = S.blind = true;
    S.shake = S.out = S.pin = 0;
    if (S.on && !S.rail) {
      S.on = S.still = false;
      S.of = null;
      S.side = 0;
      S.sx = S.sy = S.rest = 0;
    }
  }
  for (let i = 0; i < 2; i++) {
    const list = i ? state.defense : state.offense;
    for (let j = 0; j < list.length; j++) {
      const p = list[j];
      let nx = p.x - qb.x;
      let ny = p.y - qb.y;
      if (nx > 3 || nx < -3 || ny > 3 || ny < -3 || p === qb) continue;
      const d = len(nx, ny);
      if (d < 1e-4) continue;
      nx /= d;
      ny /= d;
      const close = (qb.vx - p.vx) * nx + (qb.vy - p.vy) * ny;
      const gap = backGap(state, p);
      if (!gap) continue;
      const room = d - gap;
      // Coming together fast, it starts sooner.
      if (room > Math.max(K.backRoom, (close * close) / (2 * K.backDec))) continue;
      const allow = room > 0 ? Math.sqrt(2 * K.backDec * room) : Math.max(room * 8, -K.part);
      if (close <= allow) continue;
      const share = backShare(state, p);
      if (share >= 1) continue;
      const mate = partnerOf(state, p);
      const given = Math.max(0, p.vx * nx + p.vy * ny);
      const dv = Math.min((close - allow) * (1 - share * 0.5), K.backAcc * dt, Math.max(0, Math.max(K.backMost, qb.vx * nx + qb.vy * ny) - given));
      if (dv <= 0) continue;
      // Off to the side he is already going by on, more than straight back.
      const tx = -ny;
      const ty = nx;
      const by = (p.vx - qb.vx) * tx + (p.vy - qb.vy) * ty;
      const c = B.back.by[p.id] || (B.back.by[p.id] = { side: Math.abs(by) > 0.2 ? (by > 0 ? 1 : -1) : (p.x - state.ballX) * tx >= 0 ? 1 : -1, hit: false });
      const sw = Math.min(Math.max(0, 1.2 - by * c.side), 10 * dt) * c.side;
      shove(p, mate, nx * dv + tx * sw, ny * dv + ty * sw);
      if (close > 1.5 && room < K.skin && !c.hit) {
        c.hit = true;
        const r = state.bumps[bump(state, qb, p, "brush", nx, ny, close, clamp(close / K.hard, 0.1, 0.4), -c.side)];
        r.t1 = state.t + 0.15;
        r.db.vx = r3(nx * dv * 4);
        r.db.vy = r3(ny * dv * 4);
      }
    }
  }
}

// Bends the velocity `w` ({ x, y }) he means to catch his drop up with off
// any body in the way. The caller's own limit on how fast that velocity
// changes keeps the bend smooth. True when it bent.
export function leanOff(state, w) {
  if (!K.back || !solidQb(state)) return false;
  const qb = state.qb;
  let bent = false;
  for (let i = 0; i < 2; i++) {
    const list = i ? state.defense : state.offense;
    for (let j = 0; j < list.length; j++) {
      const p = list[j];
      let nx = p.x - qb.x;
      let ny = p.y - qb.y;
      if (nx > 1.6 || nx < -1.6 || ny > 1.6 || ny < -1.6 || p === qb) continue;
      const d = len(nx, ny);
      if (d < 1e-4 || d > 1.6) continue;
      const gap = backGap(state, p);
      if (!gap) continue;
      const room = d - gap;
      if (room > 0.6) continue;
      nx /= d;
      ny /= d;
      const close = (w.x - p.vx) * nx + (w.y - p.vy) * ny;
      const allow = room > 0 ? Math.sqrt(2 * 8 * room) : Math.max(room * 8, -1);
      if (close <= allow) continue;
      const share = backShare(state, p);
      const dv = Math.min((close - allow) * share, K.backLean);
      w.x -= nx * dv;
      w.y -= ny * dv;
      // And round him, the way he is already going by.
      const c = state.qbBody && state.qbBody.back && state.qbBody.back.by[p.id];
      const by = (w.x - p.vx) * -ny + (w.y - p.vy) * nx;
      const side = c ? -c.side : by >= 0 ? 1 : -1;
      w.x -= ny * side * dv * 0.6;
      w.y += nx * side * dv * 0.6;
      bent = true;
    }
  }
  return bent;
}
