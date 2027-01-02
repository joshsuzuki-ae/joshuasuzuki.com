// A quarterback on the move among solid bodies. Run into a teammate or a
// blocked pair, he loses speed by mass and momentum and glances off along
// the contact; held against a body he slides off its shoulder. A defender
// who misses him goes by or off him, and he feels it. Left to pick his own
// way, he takes a lane that is open between the bodies.
//
// The pairs he is in are settled here (scrambleStep), so scrambleRule
// leaves them out of the general solver. Records go to state.bumps,
// state.swerves and state.carryLanes.
//
// state.qbBody, from his first step on his own feet:
//   since   when that was
//   on      whether his contacts are settled here this step
//   touch   { id: { t0, t, side, bump, held } } bodies he is against
//   beat    [{ id, t0, side, hx, hy, hit, bump }] defenders who missed him
//   aside   { id: { t0, side, off, rec } } teammates stepping out of his way
//   feel    { until, loss, vx, vy } what a missed tackle is costing him
//   jam     seconds he has been held up against bodies
//   lane    the way he picked for himself (openLane)

import { clamp, lerp, angleDiff } from "./geom.js";
import { hypot, atan2, sin, cos } from "./math.js";
import { FIELD_WIDTH, END_LINE_OWN } from "./field.js";
import { bulkOf, gapOf } from "./solid-read.js";

export const SCRAMBLE_RULES = {
  on: true,
  // Contact.
  pad: 0.02, // yards kept over gapOf, for the pads
  brace: 1.3, // times the mass of a blocked pair, set on its feet
  planted: 1.15, // and of a lineman alone
  giveMost: 2.6, // most yd/s a body is shoved at
  part: 1.5, // most yd/s two overlapping bodies part at
  glance: 0.4, // share of his share he takes in a glancing brush
  turn: 0.6, // share of the speed lost into a body that goes on along it
  rub: 0.12, // share of the speed along a body lost for each share lost into it
  slide: 2.6, // yd/s he works off a shoulder at, held against it
  slideAcc: 14, // yd/s per second he builds that at
  skin: 0.08, // yards outside touching within which he still counts as against it
  keep: 0.35, // seconds the side he took is kept after parting
  jamAfter: 0.25, // seconds held up before bodies start to give way
  jamOver: 0.4, // seconds that takes to be full
  squeeze: 0.86, // share of the gap left when he is squeezed through a tight hole
  hard: 7, // yd/s of closing speed that makes a full-force bump
  // Teammates who see him coming.
  aside: true,
  look: 0.7, // seconds ahead they see him
  asideV: 1.3, // yd/s a free teammate steps aside at
  asideMost: 0.5, // yards at most
  pairV: 0.9, // yd/s a blocked pair gives
  pairMost: 0.35,
  // Missed tackles.
  missNear: 2.4, // yards within which a defender going down missed him
  byRoom: 0.12, // yards over the gap a beaten man goes by at
  byAcc: 30, // yd/s per second he is turned aside at
  byMost: 4.5, // most yd/s across
  byOn: 1.5, // least yd/s he carries on past the quarterback at
  feel: 0.3, // share of speed a head-on broken tackle costs
  feelArm: 0.1, // and an arm tackle from the side
  feelFor: 0.18, // seconds it is taken over
  knock: 1.6, // yd/s across it knocks him
  // Lanes.
  lanes: true,
  every: 0.05, // seconds between looks
  laneStep: 0.1, // seconds a look ahead steps by
  laneFor: 1.1, // seconds looked ahead
  laneAcc: 12, // yd/s per second his course is expected to bend
  laneRoom: 0.12, // yards over the gap that make a way between bodies open
  laneGive: 0.12, // yards he counts on a teammate giving
  laneFoe: 3, // yards from a defender that make a lane safe
  laneHit: 4, // what each yard short of `laneRoom` costs
  laneBend: 0.04, // what each yard across costs
  laneStay: 0.45, // what staying on the present lane is worth
  keepWide: 0.7, // most radians off a given way
  keepBend: 1.5, // what each of them costs
  keepFoe: 2, // yards from a defender that count on a given way
  keepFoeW: 0.3, // and how much
};

const K = SCRAMBLE_RULES;

export const solidQb = (state) => K.on && state.solid === 1;
export const solidLanes = (state) => K.on && K.lanes && state.solid === 1;

// Whether the quarterback is moving on his own feet with the ball.
function afoot(state) {
  if (state.phase !== "live" || state.struggle || !state.ball || state.ball.state !== "held" || state.qbDown) return false;
  const f = state.free;
  if (f) return f.broke !== null && !f.ride;
  if (state.drop && state.drop.run) return false;
  if (state.optionKeep) {
    const W = state.rpoRun && state.rpoRun.back && state.rpoRun.back.pass;
    return !(W && !W.gone);
  }
  return !!state.qbSet && !state.blind && !!(state.steered || state.tucked || state.scramble || state.qbRunner || state.escapeDir);
}

function bodyOf(state) {
  return state.qbBody || (state.qbBody = { since: state.t, on: false, touch: {}, beat: [], aside: {}, feel: null, jam: 0, lane: null, ux: 0, uy: 0 });
}

const gapTo = (qb, p) => gapOf(qb, p) + K.pad;

// The other man in the block `p` is in, or null.
function partnerOf(state, p) {
  if (p.side === "D") {
    const rs = p.rush;
    if (rs && rs.phase === "engaged" && rs.blockerId) return state.byId[rs.blockerId] || null;
    if (p.heldBy && p.blockedUntil > state.t) return state.byId[p.heldBy] || null;
    return null;
  }
  const k = p.block;
  if (k && k.rusherId) {
    const r = state.byId[k.rusherId];
    if (r && r.rush && r.rush.phase === "engaged" && r.rush.blockerId === p.id) return r;
  }
  if (p.screenBlock && p.screenBlock.engaged) {
    const d = state.byId[p.screenBlock.engaged];
    if (d && d.blockedUntil > state.t) return d;
  }
  return null;
}

const held = (state, d) => (!!d.rush && d.rush.phase === "engaged" && !!d.rush.blockerId) || d.blockedUntil > state.t;

// The back he has just come off the mesh with keeps the mesh's own room.
function meshing(state, p) {
  const m = state.mesh;
  if (!m || p.id !== m.rb) return false;
  const W = state.rpoRun && state.rpoRun.back && state.rpoRun.back.pass;
  if (W && state.t < W.until) return true;
  return state.t < Math.max(m.t1 ?? m.at ?? 0, state.optionKeep && state.scramble ? state.scramble.t0 : 0) + 0.3;
}

// The way he is trying to go, into B.ux, B.uy (0, 0 when let go).
function intent(state, B) {
  const qb = state.qb;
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
    const own = state.optionKeep && (!mv || !mv.manual || (B.lane && state.t - B.lane.at < 0.05));
    if (own) {
      x = B.lane && state.t - B.lane.at < 0.05 ? B.lane.ux : mv ? mv.x : 0;
      y = B.lane && state.t - B.lane.at < 0.05 ? B.lane.uy : mv ? mv.y : 1;
    } else if (mv) {
      x = mv.x;
      y = mv.y;
    }
  }
  const l = hypot(x, y);
  B.ux = l > 1e-6 ? x / l : 0;
  B.uy = l > 1e-6 ? y / l : 0;
}

// ------------------------------------------------------------ records

function bump(state, qb, p, kind, nx, ny, close, force) {
  const r = bulkOf(qb).r;
  state.bumps.push({ a: qb.id, b: p.id, t0: state.t, t1: null, kind, x: qb.x + nx * r, y: qb.y + ny * r, nx, ny, close, force: clamp(force, 0, 1), da: { vx: 0, vy: 0 }, db: { vx: 0, vy: 0 } });
  return state.bumps.length - 1;
}
function closeBump(state, i) {
  const b = i >= 0 ? state.bumps[i] : null;
  if (b && b.t1 == null) b.t1 = state.t;
}

function rest(state, B) {
  if (!B.on) return;
  B.on = false;
  for (const id in B.touch) closeBump(state, B.touch[id].bump);
  for (const m of B.beat) closeBump(state, m.bump);
  for (const id in B.aside) endAside(state, B.aside[id]);
  B.touch = {};
  B.beat = [];
  B.aside = {};
  B.feel = null;
  B.jam = 0;
}

// ------------------------------------------------------------ the step

const NEAR = []; // scratch, filled and emptied within one step

// Once a step, before any pair is looked at.
export function scrambleStep(state, dt, how) {
  if (!solidQb(state)) return;
  if (how !== "play" || !afoot(state)) {
    if (state.qbBody) rest(state, state.qbBody);
    return;
  }
  const B = bodyOf(state);
  const qb = state.qb;
  B.on = true;
  intent(state, B);
  NEAR.length = 0;
  gather(state.offense, qb);
  gather(state.defense, qb);

  beaten(state, B, dt);
  feelIt(state, B, dt);
  if (K.aside) stepAside(state, B, dt);

  // Nearest first.
  if (NEAR.length > 1) NEAR.sort((a, b) => hypot(a.x - qb.x, a.y - qb.y) - hypot(b.x - qb.x, b.y - qb.y));
  let against = 0;
  for (let i = 0; i < NEAR.length; i++) if (meet(state, B, NEAR[i], dt, false)) against++;
  // Wedged between two: settle both once more.
  if (against > 1) for (let i = 0; i < NEAR.length; i++) meet(state, B, NEAR[i], dt, true);

  for (const id in B.touch) {
    const c = B.touch[id];
    if (c.t < state.t) {
      if (c.bump >= 0 && state.t - c.t > 0.05) {
        closeBump(state, c.bump);
        c.bump = -1;
      }
      if (state.t - c.t > K.keep) delete B.touch[id];
    }
  }
  const going = B.ux || B.uy;
  const on = qb.vx * B.ux + qb.vy * B.uy;
  if (against && going && on < 1.5) B.jam += dt;
  else if (!against) B.jam = Math.max(0, B.jam - dt * 1.5);
  if (against) {
    const k = state.free && state.free.body;
    if (k) {
      // Turned off a body is no cut of his own.
      k.cut = 0;
      k.shed = null;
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
  if (!B || !B.on || how !== "play" || !K.on) return false;
  const id = state.qb.id;
  if (a.id !== id && b.id !== id) return false;
  const o = a.id === id ? b : a;
  if (meshing(state, o)) return false;
  out.gap = 0;
  out.avoid = false;
  out.kind = "";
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
    const g = hypot(o.x - x, o.y - y) - (o.side === "D" && !held(state, o) && !(o.down > 0) ? 0.6 : 0);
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
  }
  // Keep going round the same way as off the body just left.
  for (const id in B.touch) {
    const c = B.touch[id];
    if (id !== p.id && state.t - c.t < 0.2) score += 0.4 * (c.wx * tx + c.wy * ty);
  }
  if (Math.abs(score) < 0.02) return qb.x < FIELD_WIDTH / 2 ? (tx > 0 ? 1 : -1) : tx < 0 ? 1 : -1;
  return score > 0 ? 1 : -1;
}

function shove(p, mate, dx, dy) {
  p.vx += dx;
  p.vy += dy;
  if (mate) {
    mate.vx += dx;
    mate.vy += dy;
  }
}

// One body against the quarterback. True while they touch.
function meet(state, B, p, dt, again) {
  const qb = state.qb;
  let nx = p.x - qb.x;
  let ny = p.y - qb.y;
  const d = hypot(nx, ny);
  const jam = clamp((B.jam - K.jamAfter) / K.jamOver, 0, 1);
  const gap = gapTo(qb, p) * lerp(1, K.squeeze, jam);
  if (d > gap + 0.4) return false;
  if (meshing(state, p)) return false;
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
  const room = d - gap;
  // The most closing speed that leaves them just touching.
  const allow = room >= 0 ? room / dt : Math.max(room / dt, -K.part - 2 * jam);
  const touching = room < K.skin;
  if (close <= allow && !touching) return false;

  const foe = p.side === "D";
  const down = foe && p.down > 0;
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
  const rs = hypot(rvx, rvy) || 1;
  const square = clamp(close / rs, 0, 1);
  if (!foe || mate) share *= lerp(K.glance, 1, clamp((square - 0.3) / 0.5, 0, 1));
  if (down) share = 0.15;
  else if (foe && !held(state, p)) share = Math.min(share, 0.5);
  share *= 1 - 0.7 * jam;

  let c = B.touch[p.id];
  if (!c) {
    if (again) return false;
    const side = sideRound(state, B, p, mate, nx, ny);
    c = B.touch[p.id] = { t0: state.t, t: state.t, side, wx: -ny * side, wy: nx * side, bump: -1, fresh: true };
  }
  c.t = state.t;
  // He steers the other way round: follow him.
  const steer = (B.ux * -ny + B.uy * nx) * c.side;
  if (!again && steer < -0.55 && state.t - c.t0 > 0.1) {
    c.side = -c.side;
    c.t0 = state.t;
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
    const most = (down ? 6 : K.giveMost + 2 * jam) ;
    const given = Math.max(0, p.vx * nx + p.vy * ny);
    theirs = Math.min(theirs, Math.max(0, most - given) + (room < -0.1 ? 1 : 0));
    const ours = ex - theirs;
    qb.vx -= nx * ours;
    qb.vy -= ny * ours;
    ox = nx * theirs;
    oy = ny * theirs;
    if (!again && !down) {
      // Glancing off: some of what was lost goes on along the body, less
      // the squarer the hit, and rubbing costs a little of the rest.
      const along = (qb.vx - p.vx) * tx + (qb.vy - p.vy) * ty;
      const add = K.turn * ours * (1 - 0.6 * square * square) - K.rub * ours * clamp(along / 4, 0, 1);
      const to = Math.max(along, Math.min(along + add, Math.max(rs, K.slide)));
      const dv = add < 0 ? add : to - along;
      qb.vx += tx * dv;
      qb.vy += ty * dv;
    }
  }
  // Held against him, he works off the shoulder.
  const push = B.ux * nx + B.uy * ny;
  if (!again && touching && push > 0.15 && !down) {
    const along = (qb.vx - p.vx) * tx + (qb.vy - p.vy) * ty;
    const top = (state.free && state.free.top) || 7;
    const want = Math.min(top, K.slide + 1.5 * jam) * clamp(0.5 + push, 0, 1);
    if (along < want) {
      const dv = Math.min(want - along, K.slideAcc * dt);
      qb.vx += tx * dv;
      qb.vy += ty * dv;
    }
    // Held up, the body in his way gives ground across.
    if (jam > 0) {
      const g = -1.6 * jam;
      const now = (p.vx * tx + p.vy * ty);
      if (now > g) {
        const dv = Math.max(g - now, -12 * dt);
        ox += tx * dv;
        oy += ty * dv;
      }
    }
  }
  if (ox || oy) shove(p, mate, ox, oy);

  if (!again && touching && !down) {
    if (c.bump < 0 && c.fresh) {
      c.fresh = false;
      const sp = hypot(rvx, rvy) || 1;
      const force = clamp(close / K.hard, 0, 1) * clamp(mass / 140, 0.7, 1.3);
      const kind = close < 1.2 || close / sp < 0.5 ? "brush" : !foe || mate ? "pile" : force > 0.6 ? "hit" : "bump";
      if (close > 0.4) c.bump = bump(state, qb, p, kind, nx, ny, close, Math.max(0.08, force));
    }
  }
  if (c.bump >= 0 && state.t - state.bumps[c.bump].t0 < 0.1) {
    const r = state.bumps[c.bump];
    r.da.vx += qb.vx - q0x;
    r.da.vy += qb.vy - q0y;
    r.db.vx += ox;
    r.db.vy += oy;
  }
  return touching || close > allow;
}

// ------------------------------------------------------------ stepping aside

function endAside(state, a) {
  const r = a.rec >= 0 ? state.swerves[a.rec] : null;
  if (r) {
    r.t1 = state.t;
    r.off = a.off;
  }
  a.rec = -1;
}

function stepAside(state, B, dt) {
  const qb = state.qb;
  const sp = hypot(qb.vx, qb.vy);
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
    if (p.side === "D" || p.down > 0 || meshing(state, p)) continue;
    if (state.screen && state.screen.targetId === p.id) continue;
    const rx = p.x - qb.x;
    const ry = p.y - qb.y;
    const ahead = rx * hx + ry * hy;
    if (ahead < 0.2) continue;
    const closing = sp - (p.vx * hx + p.vy * hy);
    if (closing < 1.5 || ahead / closing > K.look) continue;
    const across = ry * hx - rx * hy; // + to his left
    const need = gapTo(qb, p) + 0.1;
    if (Math.abs(across) > need) continue;
    let a = B.aside[p.id];
    const mate = partnerOf(state, p);
    if (!a) {
      // He has to see him: facing his way, or near enough to hear and feel him.
      const sees = -(cos(p.facing) * rx + sin(p.facing) * ry) / (hypot(rx, ry) || 1);
      const big = p.pos === "OL";
      if (sees < (big ? -0.2 : -0.6) && !(mate && Math.abs(hx) > 0.6)) continue;
      const side = Math.abs(across) > 0.12 ? Math.sign(across) : roomBeside(state, p, -hy, hx, mate) >= roomBeside(state, p, hy, -hx, mate) ? 1 : -1;
      a = B.aside[p.id] = { t0: state.t, t: state.t, side, off: 0, rec: -1 };
    }
    a.t = state.t;
    const most = mate ? K.pairMost : K.asideMost;
    if (a.off >= most) continue;
    const sx = -hy * a.side;
    const sy = hx * a.side;
    const want = (mate ? K.pairV : K.asideV) * clamp((state.t - a.t0) / 0.15, 0.2, 1);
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
      state.swerves.push({ id: p.id, of: qb.id, t0: a.t0, t1: state.t + 0.3, side: left, off: a.off });
    }
  }
}

// ------------------------------------------------------------ missed tackles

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
    const g = hypot(rx, ry);
    if (g > K.missNear) continue;
    const sp = hypot(qb.vx, qb.vy);
    const hx = sp > 1 ? qb.vx / sp : B.ux || B.uy ? B.ux : cos(qb.facing);
    const hy = sp > 1 ? qb.vy / sp : B.ux || B.uy ? B.uy : sin(qb.facing);
    // Where he would cross, a moment on.
    const cx = rx + (d.vx - qb.vx) * 0.1;
    const cy = ry + (d.vy - qb.vy) * 0.1;
    let across = (cy * hx - cx * hy) * 0.5 + (ry * hx - rx * hy) * 0.5;
    const list = state.moves;
    const mv = list && list.length ? list[list.length - 1] : null;
    const moved = mv && mv.id === qb.id && Math.abs(mv.t0 - state.t) < 0.05;
    if (Math.abs(across) < 0.05) across = moved ? -mv.side : 1;
    const side = across > 0 ? 1 : -1;
    // His move goes away from the man.
    if (moved) mv.side = -side;
    const head = g > 1e-4 ? (rx * hx + ry * hy) / g : 1;
    const m = { id: d.id, t0: state.t, side, hx, hy, hit: false, bump: -1, head, arm: g > 1.4 };
    B.beat.push(m);
  }
  for (let j = B.beat.length - 1; j >= 0; j--) {
    const m = B.beat[j];
    const d = state.byId[m.id];
    if (!d || !(d.down > 0) || state.t - m.t0 > 1.5) {
      closeBump(state, m.bump);
      B.beat.splice(j, 1);
      continue;
    }
    goBy(state, B, m, d, dt);
  }
}

function goBy(state, B, m, d, dt) {
  const qb = state.qb;
  const sp = hypot(qb.vx, qb.vy);
  // Follow his course loosely.
  if (sp > 2 && (qb.vx * m.hx + qb.vy * m.hy) / sp > 0.3) {
    const w = Math.min(1, dt * 6);
    const hx = lerp(m.hx, qb.vx / sp, w);
    const hy = lerp(m.hy, qb.vy / sp, w);
    const l = hypot(hx, hy) || 1;
    m.hx = hx / l;
    m.hy = hy / l;
  }
  const hx = m.hx;
  const hy = m.hy;
  const lx = -hy * m.side;
  const ly = hx * m.side;
  const rx = d.x - qb.x;
  const ry = d.y - qb.y;
  const g = hypot(rx, ry) || 1e-4;
  const along = rx * hx + ry * hy;
  const across = rx * lx + ry * ly;
  const gap = gapTo(qb, d);
  const want = gap + K.byRoom;
  const v0x = d.vx;
  const v0y = d.vy;

  if (!m.hit && (g < gap + 0.25 || state.t - m.t0 > 0.12 || along < 0.2)) {
    m.hit = true;
    const close = Math.max(0, ((qb.vx - d.vx) * rx + (qb.vy - d.vy) * ry) / g);
    const w = clamp((m.head + 0.2) / 1.1, 0, 1) * (m.arm ? 0.4 : 1) * clamp(1.5 - g, 0.5, 1);
    const heavy = clamp(bulkOf(d).mass / bulkOf(qb).mass, 0.85, 1.3);
    const loss = clamp(lerp(K.feelArm, K.feel, w) * heavy * (m.arm ? 0.5 : 1), 0, 0.6);
    const knock = K.knock * lerp(0.6, 1, w) * heavy * (m.arm ? 0.4 : 1);
    B.feel = { until: state.t + K.feelFor, loss: loss * sp, vx: -lx * knock, vy: -ly * knock };
    if (!m.arm) {
      m.bump = bump(state, qb, d, w > 0.6 ? "hit" : w > 0.25 ? "bump" : "brush", rx / g, ry / g, close, clamp(0.25 + loss * 2, 0, 1));
      const r = state.bumps[m.bump];
      r.da.vx = -hx * loss * sp - lx * knock;
      r.da.vy = -hy * loss * sp - ly * knock;
    }
  }

  let va = (d.vx - qb.vx) * hx + (d.vy - qb.vy) * hy; // along, relative
  let vc = (d.vx - qb.vx) * lx + (d.vy - qb.vy) * ly;
  if (along > -gap - 0.3 && along < 3) {
    // Off to his side before they are level.
    const left = want - across;
    if (left > 0) {
      const when = clamp((along - gap * 0.5) / Math.max(1, -va), 0.08, 0.4);
      const need = Math.min(K.byMost, left / when);
      if (vc < need) {
        const dv = Math.min(need - vc, K.byAcc * dt);
        d.vx += lx * dv;
        d.vy += ly * dv;
        vc += dv;
      }
    }
    // And on by him, carrying what pace he came with.
    if (along > -gap && va > -K.byOn && sp > 1) {
      const own = d.vx * hx + d.vy * hy;
      const dv = Math.min(-K.byOn - va, 0) ;
      const step = Math.max(dv, -K.byAcc * dt, Math.min(0, -3 - own));
      d.vx += hx * step;
      d.vy += hy * step;
      va += step;
    }
  }
  if (m.bump >= 0) {
    const r = state.bumps[m.bump];
    if (state.t - r.t0 < 0.15) {
      r.db.vx += d.vx - v0x;
      r.db.vy += d.vy - v0y;
    }
    if (state.t - r.t0 > 0.25 || g > gap + 0.6) {
      closeBump(state, m.bump);
      m.bump = -1;
    }
  }
}

function feelIt(state, B, dt) {
  const F = B.feel;
  if (!F) return;
  if (state.t > F.until + 1e-6) {
    B.feel = null;
    return;
  }
  const qb = state.qb;
  const k = Math.min(1, dt / K.feelFor);
  const sp = hypot(qb.vx, qb.vy);
  if (sp > 0.5) {
    const v = Math.max(Math.min(sp, 1.5), sp - F.loss * k);
    qb.vx *= v / sp;
    qb.vy *= v / sp;
  }
  qb.vx += F.vx * k;
  qb.vy += F.vy * k;
  if (state.free && state.free.body) state.free.body.cut = 0;
}

// ------------------------------------------------------------ lanes

const OBS = []; // scratch bodies for one look
let nObs = 0;
function obstacle(state, qb, p) {
  const foe = p.side === "D";
  const dx = p.x - qb.x;
  const dy = p.y - qb.y;
  if (dy < -1.5 || dy > 16 || dx > 16 || dx < -16) return;
  if (!foe && meshing(state, p)) return;
  const o = OBS[nObs] || (OBS[nObs] = {});
  nObs++;
  o.x = p.x;
  o.y = p.y;
  o.vx = p.vx;
  o.vy = p.vy;
  o.gap = gapTo(qb, p);
  o.foe = foe && !(p.down > 0);
  // A free defender is kept away from; everyone else is a body to get by.
  o.body = !o.foe || held(state, p);
  // A teammate gives a little as he brushes by.
  o.give = foe ? 0 : K.laneGive;
}

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return hypot(px - ax - t * dx, py - ay - t * dy);
}

const LOOK = { room: 0, clear: 0, x: 0, y: 0 };

// Room from defenders along the way to (tx, ty), and the least clearance
// over touching any body on the course his momentum takes there.
function lookAlong(state, qb, tx, ty, top) {
  let room = Math.min(tx, FIELD_WIDTH - tx) + 1;
  for (let i = 0; i < nObs; i++) {
    const o = OBS[i];
    if (o.foe) room = Math.min(room, segDist(o.x, o.y, qb.x, qb.y, tx, ty));
  }
  const l = hypot(tx - qb.x, ty - qb.y) || 1;
  const wx = ((tx - qb.x) / l) * top;
  const wy = ((ty - qb.y) / l) * top;
  let x = qb.x;
  let y = qb.y;
  let vx = qb.vx;
  let vy = qb.vy;
  if (hypot(vx, vy) < 2) {
    vx = (wx / top) * 2;
    vy = (wy / top) * 2;
  }
  const h = K.laneStep;
  let clear = 9;
  LOOK.x = tx;
  LOOK.y = ty;
  for (let k = 1; k * h <= K.laneFor; k++) {
    const ex = wx - vx;
    const ey = wy - vy;
    const e = hypot(ex, ey);
    const f = e > K.laneAcc * h ? (K.laneAcc * h) / e : 1;
    vx += ex * f;
    vy += ey * f;
    x += vx * h;
    y += vy * h;
    const t = Math.min(k * h, 0.5);
    for (let i = 0; i < nObs; i++) {
      const o = OBS[i];
      if (!o.body) continue;
      const g = hypot(o.x + o.vx * t - x, o.y + o.vy * t - y) - o.gap + o.give;
      // Further off counts for a little less: bodies will have moved.
      const w = g + Math.max(0, k * h - 0.6) * 0.3;
      if (w < clear) {
        clear = w;
        if (w < 0.8) {
          LOOK.x = x;
          LOOK.y = y;
        }
      }
    }
    if ((x - tx) * wx + (y - ty) * wy > 0) break;
  }
  LOOK.room = room;
  LOOK.clear = clear;
  return LOOK;
}

const crowd = (clear) => (clear >= K.laneRoom ? 0 : (K.laneRoom - Math.max(clear, -0.5)) * K.laneHit);

// The way a quarterback left to himself runs: { x, y, sprint }.
// Without (bx, by) he picks among the lanes upfield. With them (`own`) he
// keeps near that way, a designed keep's or his own past the line, and
// strays only to get by bodies. `wide`: the side an escape carries him to.
export function openLane(state, bx = 0, by = 1, own = false, wide = 0) {
  const B = bodyOf(state);
  const qb = state.qb;
  let L = B.lane;
  const live = L && state.t - L.at < 0.3 && L.own === own;
  if (live && state.t - L.look < K.every - 1e-6) {
    L.at = state.t;
    return aim(qb, L);
  }
  const top = 7.5;
  nObs = 0;
  for (const p of state.offense) if (p.id !== qb.id) obstacle(state, qb, p);
  for (const d of state.defense) obstacle(state, qb, d);
  const base = atan2(by, bx);
  let best = -Infinity;
  let px = qb.x;
  let py = qb.y + 3;
  let shut = false;
  let gx = 0;
  let gy = 0;
  let pick = 0;
  const consider = (tx, ty, cost, id) => {
    const r = lookAlong(state, qb, tx, ty, top);
    const safe = own ? Math.min(r.room, K.keepFoe) * K.keepFoeW : Math.min(r.room, K.laneFoe);
    const s = safe - crowd(r.clear) - cost + (live ? K.laneStay * clamp(1 - hypot(tx - L.tx, ty - L.ty) / 1.5, 0, 1) : 0);
    if (s > best) {
      best = s;
      px = tx;
      py = ty;
      shut = r.clear < -0.1;
      gx = r.x;
      gy = r.y;
      pick = id;
    }
  };
  if (own) {
    const len = 5;
    for (let i = -6; i <= 6; i++) {
      const off = (i / 6) * K.keepWide;
      consider(qb.x + cos(base + off) * len, qb.y + sin(base + off) * len, Math.abs(off) * K.keepBend, i);
    }
  } else {
    const ahead = Math.max(3, state.los + 1.5 - qb.y);
    for (let i = -18; i <= 18; i++) {
      const dx = i * 0.5;
      consider(qb.x + dx, qb.y + ahead, Math.abs(dx) * K.laneBend, i);
    }
    if (wide) {
      consider(qb.x + wide * 9, qb.y + 3, 0.4 + 9 * K.laneBend, 20);
      consider(qb.x + wide * 9, qb.y + 0.5, 0.8 + 9 * K.laneBend, 21);
    }
  }
  nObs = 0;
  if (!L) L = B.lane = { ux: 0, uy: 1, tx: 0, ty: 0, look: 0, at: 0, own, noted: null, notedAt: -9, shut: false };
  L.tx = px;
  L.ty = py;
  L.look = L.at = state.t;
  L.own = own;
  L.pick = pick;
  const w = aim(qb, L);
  const ang = atan2(w.y, w.x);
  const turned = L.noted === null ? 9 : Math.abs(angleDiff(L.noted, ang));
  if (state.carryLanes && state.t - L.notedAt > 0.4 && (turned > 0.3 || (shut && !L.shut))) {
    const off = Math.abs(angleDiff(base, ang));
    const kind = off > 0.8 ? "bounce" : L.noted !== null && turned > 0.5 ? "cut" : off > 0.15 ? "bend" : "press";
    state.carryLanes.push({ id: qb.id, t0: state.t, x: gx, y: gy, kind, closed: shut });
    L.noted = ang;
    L.notedAt = state.t;
    L.shut = shut;
  }
  return w;
}

function aim(qb, L) {
  const dx = L.tx - qb.x;
  const dy = L.ty - qb.y;
  const l = hypot(dx, dy);
  if (l > 0.5) {
    L.ux = dx / l;
    L.uy = dy / l;
  }
  return { x: L.ux, y: L.uy, sprint: true };
}

// Past the line: the way (x, y) bent round any body standing in it, or
// null when nothing is.
export function bendLane(state, x, y) {
  const qb = state.qb;
  const l = hypot(x, y) || 1;
  const ux = x / l;
  const uy = y / l;
  let any = false;
  for (let i = 0; !any && i < 2; i++) {
    const list = i ? state.defense : state.offense;
    for (const p of list) {
      if (p.id === qb.id || (i && !(p.down > 0) && !held(state, p))) continue;
      const rx = p.x - qb.x;
      const ry = p.y - qb.y;
      const along = rx * ux + ry * uy;
      if (along > -0.2 && along < 4.5 && Math.abs(rx * uy - ry * ux) < 1.3) {
        any = true;
        break;
      }
    }
  }
  return any ? openLane(state, ux, uy, "bend") : null;
}
