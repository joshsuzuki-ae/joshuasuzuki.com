// Room on a called screen when bodies are solid (state.solid): the back
// clears the quarterback on the way out, each blocker has a lane and a man
// of his own, blocks are sealed off the carrier's path, and the carrier
// picks open grass off his blocks. screen-play.js does the stepping.

import { clamp, lerp } from "./geom.js";
import { sin, cos, atan2 } from "./math.js";
import { FIELD_WIDTH } from "./field.js";
import { gapOf } from "./solid-read.js";

export const SCREEN_SPACE = {
  on: true,

  // The back's way out. `first` and `end`: the least yards outside the ball
  // his two spots are; `sooner`: seconds earlier he leaves; `pace` and
  // `show`: more yd/s on the way and once out; `outBy`: yards short of his
  // first spot that he can be thrown to.
  wide: { first: 4.6, end: 8.5, sooner: 0.2, pace: 0.5, show: 0.6, outBy: 3.6 },
  // Yards beside the quarterback's line he passes at, and in front of him
  // when he starts on the far side.
  clear: { by: 1.6, rise: 1.5, front: 0.9, past: 3.2 },
  byQb: 1.8, // yards beside the quarterback's line a back coming up to block passes at
  lift: 1.6, // yards past the line a tight end gets before he works inside
  bump: 2.2, // yards within which a blocker takes the free man in his way

  // Who takes whom.
  keep: 3.0, // yards nearer another man has to be before a blocker changes
  keepPre: 3.5, // and before the catch
  lane: 0.4, // cost of each yard a lineman's man is off his lane
  hopeless: 1, // and of each yard further from his man than the ball is
  stalkTo: 7, // yards past the line beyond which a receiver waits for a man backing off
  range: 12, // yards a blocker goes for a man
  inside: 0.5, // cost of each yard a receiver works inside before the throw
  insideMost: 6, // and the most he does
  across: 2.5, // cost of a path across the carrier's
  behind: 3, // cost of a man already behind the ball
  lead: 0.5, // seconds ahead of the ball that threats are judged
  rest: 0.6, // seconds after a missed block before he goes for that man again
  replan: 0.15,
  dwell: 0.5, // seconds he stays on a man he has just taken
  trade: 1.5, // yards two blockers save between them before they trade men

  // Lanes, in yards outside the expected catch: the convoy from the tackle
  // in, and spare escorts.
  lanes: [2.6, -1.8, -4.6],
  deep: [0.6, 0, -0.8], // yards further upfield each sets
  spare: [3.2, -3.4, 5.6, -5.8, 0.0],
  blend: 0.3, // share of the way toward his man a releasing lineman leans
  wall: 3.0, // yards ahead of the catch the wall sets
  convoy: 0.4, // more yd/s for a releasing lineman
  ahead: 3.5, // yards ahead of the carrier a spare escort runs
  far: 9, // yards from the carrier beyond which a spare blocker trails at a jog
  jog: 3.6,

  // Closing on a man: yards off his middle, on the ball's side.
  shoulder: 0.7,

  // A held pair works off the carrier's path.
  seal: 2.2, // yd/s sideways
  sealGive: 1.5, // and upfield when he is right on them
  sealIn: 2.6, // yards from that path within which it does
  sealKeep: 0.6, // share of the fight toward the ball left
  boxed: 0.4, // seconds the carrier stands held up before held men near him come off
  boxedIn: 2.2, // yards within which they do
  left: 6, // yards behind the carrier from which a blocker stops chasing men

  // A free blocker going round bodies in his way.
  round: 1.35, // yards off a body's middle he passes at
  roundSee: 3.6, // yards ahead he sees one
  roundOn: true,
  roundLine: false, // whether linemen do too
  own: true, // and so leave the solver's swerves off
  crowd: 2.5, // cost of a man standing right by another block
  through: 2, // and of one whose way runs through another block
  gather: 0.35, // seconds a blocker who missed or lost his man lets him go
  gatherPace: 1.5,
  split: 1.6, // yards either side of the quarterback two backs in file pass at

  // The carrier's choice of way.
  look: 1.1, // seconds ahead
  every: 0.1, // seconds between looks
  fan: 0.85, // radians either side of straight upfield
  steps: 6,
  body: 1.15, // yards he wants from a teammate or a held man
  bodyCost: 6,
  foe: 2.6, // and from a free defender
  foeCost: { rb: 4, te: 4, bubble: 2, other: 4 },
  turnCost: 2.2, // per radian off upfield
  stayCost: 1.2, // per radian off the way he has
  // Committing to a lane. Within `bend` radians of it he adjusts freely.
  // Leaving it costs `cutCost` more, and one cut turns him `cutMost` at most.
  bend: 0.16,
  cutCost: 0.7,
  cutMost: 1.0,
  holdFor: 0.6, // seconds he holds a cut before he leaves it for another
  stayFor: 1.4, // and before he cuts back across the field
  backCost: 2, // more for cutting back across within twice that
  againCost: 1.2, // and for any other cut within that
  cutTo: 3.5, // what a new lane may cost at most, unless his own runs into a body
  onHim: 2.6, // yards within which a free tackler ahead leaves no time to cut
  wishCost: 0.6, // per radian off the engine's own heading
  out: { rb: 0.25, te: 0.1, bubble: 0.05, other: 0.1 }, // radians outside he leans out of the catch
  outFor: 1.6,
  edge: 2.5,
  swing: 2.6, // radians a second his chosen way moves
  drive: 3.2, // yd/s he keeps at least once he is going
  makeRoom: 1.5, // yards off his lane a free blocker in front of him steps
  dodge: { rb: 0.5, te: 0.5, bubble: 0.85, other: 0.5 }, // share of his gathering left while he has open grass to go to

  // Pursuit: chasers running the same way take lanes of their own.
  apart: 2.2, // yards from another chaser within which he moves off
  apartBy: 2.0, // and how far across that bends his aim
  pairApart: 1.7, // yards a held pair keeps from other bodies
  pairPush: 1.8,
  apartFrom: 1.6, // yards from the carrier inside which he just goes for him
  closeApart: 1.5, // yards a chaser under control keeps off another
  closePush: 2.2,
  slip: 3.0, // yd/s a chaser held up behind a body works round it at
  slipAfter: 0.25, // seconds held up before he does
  slipFor: 0.6,

  settle: 8, // yd/s per second a lineman changes pace at in a hold

  // Balance against the game without solid bodies: scale on the chance a
  // block is won, and more of their top speed for the pursuit.
  odds: { rb: 1.25, te: 1.3, bubble: 1, other: 1 },
  pursue: { rb: -0.03, te: -0.02, bubble: 0.11, other: 0 },
  sooner: { rb: 0.1, te: 0.12 }, // seconds earlier the line releases
  // Whether rushers the line lets through go by inside it. On a back's
  // screen that brings them to the quarterback too soon.
  letIn: { rb: false, te: true },
};

const G = SCREEN_SPACE;
const len = (x, y) => Math.sqrt(x * x + y * y);
export const spaced = (state) => !!state.solid && G.on && !!state.screen && !!state.screen.space;

const inside = (x, pad = 1.5) => clamp(x, pad, FIELD_WIDTH - pad);

// At the snap, once the screen's kind is known.
export function planSpace(state, target) {
  const sc = state.screen;
  if (!state.solid || !G.on) return;
  const route = target.route;
  sc.space = { x: 0, y: 0, at: -1, stage: -1, n: 0 };
  if (sc.kind === "rb" && route.pts.length === 2) {
    const W = G.wide;
    const side = sc.side;
    const out = (p, least) => (Math.abs(p.x - state.ballX) < least || (p.x - state.ballX) * side < 0 ? inside(state.ballX + side * least, 4) : p.x);
    route.pts = [{ ...route.pts[0], x: out(route.pts[0], W.first) }, { ...route.pts[1], x: out(route.pts[1], W.end) }];
    route.quick = W.pace;
    route.quickOut = W.show;
    const qb = state.qb;
    const off = (target.x - qb.x) * side;
    const C = G.clear;
    if (off < C.by && route.pts[0].y > target.y) {
      // From behind him he steps out first; from the far side he crosses in front.
      const behind = target.y < qb.y - 0.8;
      route.clear = behind
        ? { x: qb.x + side * C.by, y: target.y + C.rise, side, front: false }
        : { x: qb.x + side * C.past, y: Math.min(route.pts[0].y - 0.3, qb.y + C.front), side, front: true };
    }
  }
  // Each blocker's place across the field, outermost first.
  const men = [...sc.ol, ...sc.stalk].map((id) => state.byId[id]);
  const order = men.slice().sort((a, b) => (b.x - a.x) * sc.side);
  order.forEach((b, i) => {
    b.screenBlock.rank = i;
    b.screenBlock.x0 = b.x;
  });
  // Two backs in file behind the quarterback pass him on opposite sides.
  for (const b of men) {
    if (b.pos === "OL" || Math.abs(b.x - state.ballX) > 1.5 || b.y > state.los - 2.5) continue;
    for (const o of state.offense) {
      if (o === b || o === target || o.screenBlock || !o.block || (o.pos !== "RB" && o.pos !== "FB") || Math.abs(o.x - b.x) > 1.5 || o.y > state.los - 2.5) continue;
      const r = o.block.rusherId ? state.byId[o.block.rusherId] : null;
      const way = r && Math.abs(r.x - state.ballX) > 0.5 ? Math.sign(r.x - state.ballX) : -sc.side;
      o.passWay = way;
      b.screenBlock.passWay = -way;
    }
  }
  const end = route.pts[route.pts.length - 1];
  const mid = route.pts[0];
  sc.space.x = sc.kind === "rb" ? lerp(mid.x, end.x, 0.3) : lerp(mid.x, end.x, 0.6);
  sc.space.y = Math.max(mid.y, end.y);
}

// Bends the aim of a back clearing the quarterback.
export function clearAim(route, i, x, y, out) {
  const c = route.clear;
  if (!c || i !== 0) return out;
  const left = (c.x - x) * c.side;
  const up = c.y - y;
  if (c.front ? left <= 0 : up <= 0) return out;
  // Through the clearing spot and a little on, easing back to his own aim.
  const wp = route.pts[0];
  const l = len(wp.x - c.x, wp.y - c.y) || 1;
  const ax = c.x + ((wp.x - c.x) / l) * 0.8;
  const ay = c.y + ((wp.y - c.y) / l) * 0.8;
  const w = c.front ? clamp(left / 2, 0, 1) : clamp(Math.min(up, Math.max(left, 0) + 0.6) / 0.9, 0, 1);
  out.x = lerp(out.x, ax, w);
  out.y = lerp(out.y, ay, w);
  return out;
}

// ---------------------------------------------------------------- who takes whom

const segGap = (ax, ay, bx, by, px, py) => {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy || 1e-6;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1);
  return len(ax + dx * t - px, ay + dy * t - py);
};
const turnOf = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
const crosses = (a, b, c, d) => turnOf(a.x, a.y, b.x, b.y, c.x, c.y) * turnOf(a.x, a.y, b.x, b.y, d.x, d.y) < 0 && turnOf(c.x, c.y, d.x, d.y, a.x, a.y) * turnOf(c.x, c.y, d.x, d.y, b.x, b.y) < 0;

// Where the ball will be when blocks matter.
const SOON = { x: 0, y: 0 };
function ballSoon(state, carrier) {
  const sc = state.screen;
  if (carrier) {
    SOON.x = carrier.x + carrier.vx * G.lead;
    SOON.y = carrier.y + Math.max(2, carrier.vy) * G.lead;
  } else if (state.phase === "air" && state.ball.target) {
    SOON.x = state.ball.target.x;
    SOON.y = state.ball.target.y + 1.5;
  } else {
    SOON.x = sc.space.x;
    SOON.y = sc.space.y + 1.5;
  }
  return SOON;
}

const HELD = []; // scratch for one look

// Fills `plan` (blocker id -> defender) for the free blockers. `threats`:
// [{ d, toBall }]; `taken`: ids already held.
export function planBlocks(state, free, threats, taken, plan, carrier) {
  const sc = state.screen;
  const S = sc.space;
  const thrown = state.ball.state !== "held";
  const stage = carrier ? 2 : thrown ? 1 : 0;
  // Between looks everyone keeps the man he has.
  if (state.t < S.at && S.stage === stage && S.n === free.length) {
    for (const b of free) {
      const d = b.screenBlock.after && state.byId[b.screenBlock.after];
      if (d && !taken.has(d.id) && !(d.blockedUntil > state.t)) {
        taken.add(d.id);
        plan.set(b.id, d);
      }
    }
    return;
  }
  S.at = state.t + G.replan;
  S.stage = stage;
  S.n = free.length;
  const at = ballSoon(state, carrier);
  const side = sc.side;
  // Held pairs, as obstacles.
  HELD.length = 0;
  for (const id of taken) {
    const o = state.byId[id];
    if (o) HELD.push(o);
  }
  const costOf = (b, d) => {
    const sb = b.screenBlock;
    const ol = b.pos === "OL";
    const kept = sb.after === d.id;
    // A blitzer another back is picking up is that back's.
    if (!carrier && d.rush && d.rush.phase === "approach" && d.rush.blockerId) {
      const m = state.byId[d.rush.blockerId];
      if (m && m.pos !== "OL" && !m.screenBlock && m.block) return Infinity;
    }
    if (sb.missedAt > state.t - G.rest && sb.missed === d.id) return Infinity;
    if (sb.last === d.id && sb.offAt > state.t - 1.5) return Infinity;
    const g = len(d.x + (at.x - d.x) * 0.25 - b.x, d.y + (at.y - d.y) * 0.25 - b.y);
    if (g > G.range + (kept ? 2 : 0)) return Infinity;
    if (carrier && b.y < carrier.y - G.left && g > G.bump) return Infinity;
    let cost = g - (kept ? (carrier ? G.keep : G.keepPre) : 0);
    for (let i = 0; i < HELD.length; i++) {
      const o = HELD[i];
      const q = len(o.x - d.x, o.y - d.y);
      if (q < 2) cost += G.crowd * (1 - q / 2);
      else if (g > 2.5 && segGap(b.x, b.y, d.x, d.y, o.x, o.y) < 1.2) cost += G.through;
    }
    if (!carrier) {
      if (!ol) {
        // A receiver takes the man over him and keeps his width.
        if (!thrown && g > 9 + (kept ? 2 : 0)) return Infinity;
        const inward = (sb.x0 - d.x) * side;
        if (!sb.back && (sb.x0 - state.ballX) * side > 8 && inward > G.insideMost + (kept ? 2 : 0)) return Infinity;
        cost += G.inside * (thrown ? 0.6 : 1) * Math.max(0, inward - 1.5);
      } else {
        // Each lineman looks first in his own lane.
        const n = Math.min(Math.max(0, sc.ol.indexOf(b.id)), G.lanes.length - 1);
        cost += G.lane * Math.abs(d.x - (at.x + side * G.lanes[n]));
      }
    } else {
      const danger = len(d.x - at.x, d.y - at.y);
      // A man he can't get to before the ball does.
      if (g > danger + 3) cost += (g - danger - 3) * G.hopeless;
      if (segGap(b.x, b.y, d.x, d.y, carrier.x + carrier.vx * 0.4, carrier.y + carrier.vy * 0.4) < 1.3) cost += G.across;
      if (cost > G.range + (kept ? 3 : 0)) return Infinity;
    }
    return cost;
  };
  const got = [];
  const take = (b, d) => {
    plan.set(b.id, d);
    taken.add(d.id);
    got.push({ b, d });
  };
  const open = threats.filter((t) => !taken.has(t.d.id) && !(t.d.down > 0)).map((t) => t.d);
  const gap = (b, d) => len(d.x - b.x, d.y - b.y);
  // A man right in front of a blocker after the catch is his.
  if (carrier) {
    for (const b of free) {
      const sb = b.screenBlock;
      const had = sb.after ? state.byId[sb.after] : null;
      if (had && gap(b, had) < G.bump + 1.5 && open.includes(had) && !taken.has(had.id) && costOf(b, had) < Infinity) {
        take(b, had);
        continue;
      }
      let best = null;
      let bd = G.bump;
      for (const d of open) {
        if (taken.has(d.id) || d.y < carrier.y - 1.5) continue;
        const g = gap(b, d);
        if (g < bd && costOf(b, d) < Infinity) {
          bd = g;
          best = d;
        }
      }
      if (best) take(b, best);
    }
  }
  // Whoever took a man a moment ago stays on him.
  for (const b of free) {
    const sb = b.screenBlock;
    if (plan.has(b.id) || !sb.after || taken.has(sb.after) || !(sb.since > state.t - G.dwell)) continue;
    const d = state.byId[sb.after];
    if (open.includes(d) && costOf(b, d) < Infinity) take(b, d);
  }
  if (!thrown) {
    // Before the throw receivers pair off with the men over them, nearest first.
    const pairs = [];
    for (const b of free) {
      if (b.pos === "OL" || plan.has(b.id)) continue;
      for (const d of open) {
        if (taken.has(d.id)) continue;
        const cost = costOf(b, d);
        if (cost < Infinity) pairs.push({ b, d, cost: cost + 0.15 * len(d.x - at.x, d.y - at.y) });
      }
    }
    pairs.sort((p, q) => p.cost - q.cost);
    for (const p of pairs) if (!plan.has(p.b.id) && !taken.has(p.d.id)) take(p.b, p.d);
  }
  // Then the most dangerous men first, each to the blocker best placed.
  const order = open.filter((d) => !taken.has(d.id)).map((d) => {
    let w = len(d.x - at.x, d.y - at.y);
    if (carrier && d.y < carrier.y - 1.5) w += G.behind;
    if (free.some((b) => b.screenBlock.after === d.id)) w -= 2.5;
    return { d, w };
  }).sort((p, q) => p.w - q.w);
  for (const { d } of order) {
    let best = null;
    let bc = Infinity;
    for (const b of free) {
      if (plan.has(b.id)) continue;
      const cost = costOf(b, d);
      if (cost < bc) {
        bc = cost;
        best = b;
      }
    }
    if (best) take(best, d);
  }
  // Two whose paths cross trade men, when that plainly shortens both ways.
  for (let i = 0; i < got.length; i++) {
    for (let j = i + 1; j < got.length; j++) {
      const p = got[i];
      const q = got[j];
      if (!crosses(p.b, p.d, q.b, q.d)) continue;
      if (gap(p.b, q.d) + gap(q.b, p.d) > gap(p.b, p.d) + gap(q.b, q.d) - G.trade) continue;
      if (costOf(p.b, q.d) === Infinity || costOf(q.b, p.d) === Infinity) continue;
      const d = p.d;
      p.d = q.d;
      q.d = d;
      plan.set(p.b.id, p.d);
      plan.set(q.b.id, q.d);
    }
  }
  for (const { b, d } of got) {
    if (b.screenBlock.after !== d.id) b.screenBlock.since = state.t;
  }
}

// ---------------------------------------------------------------- where blockers go

const SPOT = { x: 0, y: 0, top: 0, vEnd: 0, wall: false, follow: false };

const aimAt = (x, y) => {
  SPOT.x = x;
  SPOT.y = y;
  return SPOT;
};

// A back coming up from behind the quarterback to block steps out round him.
function byQb(state, b) {
  const qb = state.qb;
  const from = b.screenBlock.x0 - state.ballX;
  if (b.pos === "OL" || Math.abs(from) > 1.5 || b.y > state.los - 2 || SPOT.y < b.y || qb.y < b.y - 1) return SPOT;
  const side = b.screenBlock.passWay || (Math.abs(from) > 0.5 ? Math.sign(from) : state.screen.side);
  const left = G.byQb - (b.x - qb.x) * side;
  if (left <= 0) return SPOT;
  const w = clamp(left / G.byQb, 0, 1);
  const ax = b.x + side * 3;
  const ay = b.y + 3 * (1.2 - w);
  const l = len(SPOT.x - b.x, SPOT.y - b.y) || 1;
  const k = clamp(w * 1.6, 0, 1);
  SPOT.x = b.x + lerp(((SPOT.x - b.x) / l) * 4, ax - b.x, k);
  SPOT.y = b.y + lerp(((SPOT.y - b.y) / l) * 4, ay - b.y, k);
  return SPOT;
}

// Where a free blocker closing on `d` aims. Fills { x, y, top, vEnd, wall }.
export function closeAim(state, b, d, carrier, top) {
  const sc = state.screen;
  const sb = b.screenBlock;
  const ol = b.pos === "OL";
  const side = sc.side;
  const g = len(d.x - b.x, d.y - b.y) || 1;
  SPOT.top = top;
  SPOT.vEnd = Math.min(top, 3);
  SPOT.wall = false;
  if (ol && !carrier) {
    const at = ballSoon(state, null);
    const n = Math.min(Math.max(0, sc.ol.indexOf(b.id)), G.lanes.length - 1);
    const ey = at.y - 1.5 + G.wall + G.deep[n];
    if (g > 3.5 && b.y < ey) {
      const lx = at.x + side * G.lanes[n];
      // Out of his set each takes his own lane ahead of the catch.
      const wx = inside(lerp(lx, d.x, G.blend));
      SPOT.top = top + G.convoy;
      SPOT.vEnd = SPOT.top;
      SPOT.wall = true;
      return aimAt(wx, Math.max(ey, Math.min(d.y, ey + 2)));
    }
  }
  const lead = clamp(g / 8, 0, 0.6);
  const dx = d.x + d.vx * lead;
  const dy = d.y + d.vy * lead;
  const at = ballSoon(state, carrier);
  const fl = len(at.x - dx, at.y - dy) || 1;
  // On the ball's side of him, a body's width off, further out while far.
  const off = G.shoulder + clamp((g - 2) / 6, 0, 1) * 0.8;
  let tx = dx + ((at.x - dx) / fl) * off;
  const ty = dy + ((at.y - dy) / fl) * off;
  if (!ol && !carrier && d.vy > 1 && ty > state.los + G.stalkTo) {
    // His man is backing off: he works up under control and lets him come.
    SPOT.top = Math.min(top, G.jog);
    tx = lerp(b.x, tx, 0.6);
  }
  if (!ol && !carrier && b.y < state.los + G.lift && Math.abs(sb.x0 - state.ballX) < 7 && (tx - b.x) * Math.sign(sb.x0 - state.ballX) < 0) {
    // Beside the tackle he gets upfield before he works inside.
    tx = lerp(b.x, tx, clamp((b.y - state.los) / G.lift, 0, 1) * 0.5);
  }
  aimAt(tx, ty);
  return carrier ? makeRoom(carrier, b, g) : byQb(state, b);
}

// Where a blocker with nobody to take goes. Fills { x, y, top, vEnd, follow }.
export function spareAim(state, b, carrier, top) {
  const sc = state.screen;
  const sb = b.screenBlock;
  const side = sc.side;
  const ol = b.pos === "OL";
  SPOT.top = top;
  SPOT.vEnd = 0;
  SPOT.follow = false;
  const n = ol ? Math.min(Math.max(0, sc.ol.indexOf(b.id)), G.lanes.length - 1) : -1;
  if (!carrier) {
    const at = ballSoon(state, null);
    let x;
    let y;
    if (ol) {
      x = at.x + side * G.lanes[n];
      y = at.y - 1.5 + G.wall + G.deep[n];
      SPOT.top = top + G.convoy;
    } else {
      // A receiver with nobody over him works up his own lane.
      x = sb.passWay ? state.ballX + sb.passWay * (G.split + 1.5) : (sb.x0 - state.ballX) * side < 0 ? sb.x0 + side * 0.8 : lerp(sb.x0, at.x + side * G.spare[(sb.rank || 0) % 4], 0.35);
      y = Math.max(state.los + 3, b.y);
      SPOT.top = Math.min(top, G.jog + 1);
    }
    aimAt(inside(x), y);
    return byQb(state, b);
  }
  const g = len(carrier.x - b.x, carrier.y - b.y);
  // His lane is on the side of the carrier he is on already.
  const rel = b.x - carrier.x;
  if (!sb.laneWay || Math.abs(rel) > 3) sb.laneWay = Math.abs(rel) > 0.4 ? Math.sign(rel) : ol ? (n === 0 ? side : -side) : side;
  const k = ol ? (n === 2 ? 1 : 0) : (sb.rank || 0) % 2;
  const wide = 2.2 + k * 2.4;
  let x = carrier.x + carrier.vx * 0.5 + sb.laneWay * wide;
  let y = Math.max(carrier.y + G.ahead + k * 1.2, b.y);
  if (g > G.far || b.y < carrier.y - 2.5) {
    // Left behind or far off: he follows at a jog in his own lane.
    x = lerp(b.x, x, 0.25) + sb.laneWay * k;
    y = Math.max(b.y + 3, carrier.y + 1);
    SPOT.top = Math.min(top, b.y < carrier.y - 2.5 && g < G.far ? top : G.jog);
    SPOT.vEnd = SPOT.top;
  } else SPOT.follow = true;
  aimAt(inside(x), y);
  return makeRoom(carrier, b, 9);
}

// A free blocker just ahead in the carrier's lane steps out of it.
function makeRoom(c, b, g) {
  const k = c.carry;
  if (!k || k.pick == null || g < 2.5) return SPOT;
  const ux = sin(k.pick);
  const uy = cos(k.pick);
  const mx = b.x - c.x;
  const my = b.y - c.y;
  const along = mx * ux + my * uy;
  const off = mx * -uy + my * ux;
  if (along < 0 || along > 5 || Math.abs(off) > G.makeRoom) return SPOT;
  const sb = b.screenBlock;
  const to = (SPOT.x - c.x) * -uy + (SPOT.y - c.y) * ux;
  // (k.lookAt is the time of his next look.)
  if (!sb.roomWay || !(sb.roomAt > k.lookAt - 0.5)) sb.roomWay = Math.abs(off) > 0.4 ? Math.sign(off) : to >= 0 ? 1 : -1;
  sb.roomAt = k.lookAt;
  const w = sb.roomWay;
  // Going on out that side already.
  if (to * w > G.makeRoom + 1) return SPOT;
  const out = w * (G.makeRoom + 0.8) - off;
  SPOT.x = inside(b.x + ux * 2.5 - uy * out);
  SPOT.y = b.y + uy * 2.5 + ux * out;
  SPOT.follow = false;
  SPOT.vEnd = SPOT.top;
  return SPOT;
}

// The velocity a held pair works at once the ball is caught: off the
// carrier's path, to the side the pair is on.
export function sealAim(state, b, d, carrier, wx, wy, out, read) {
  const sb = b.screenBlock;
  // Off the lane he has chosen, so that the two agree on a side.
  const way = carrier.carry && carrier.carry.pick != null ? carrier.carry.pick : 0;
  const v = len(carrier.vx, carrier.vy);
  let ux = sin(way);
  let uy = cos(way);
  if (v > 1.5) {
    ux = lerp(ux, carrier.vx / v, 0.3);
    uy = lerp(uy, carrier.vy / v, 0.3);
    const l = len(ux, uy) || 1;
    ux /= l;
    uy /= l;
  }
  const mx = (b.x + d.x) / 2 - carrier.x;
  const my = (b.y + d.y) / 2 - carrier.y;
  const along = mx * ux + my * uy;
  const off = mx * -uy + my * ux;
  const keep = lerp(G.sealKeep, 1, read);
  out.x = wx * keep;
  out.y = wy * keep;
  if (read < 0.5) sealOff(sb, d, b, along, off, ux, uy, out);
  return pairRoom(state, b, d, carrier, out);
}

// A held pair works off the bodies crowding either of the two.
export function pairRoom(state, b, d, carrier, out) {
  const R = G.pairApart;
  let px = 0;
  let py = 0;
  for (let n = 0; n < 2; n++) {
    const L = n ? state.defense : state.offense;
    for (let i = 0; i < L.length; i++) {
      const o = L[i];
      const ox = o.x - d.x;
      const oy = o.y - d.y;
      if (ox > 3 || ox < -3 || oy > 3 || oy < -3 || o === d || o === b || o === carrier) continue;
      // Whichever of the two he is nearer.
      const bx = o.x - b.x;
      const by = o.y - b.y;
      const g1 = ox * ox + oy * oy;
      const g2 = bx * bx + by * by;
      const g = Math.sqrt(g1 < g2 ? g1 : g2) || 1;
      if (g >= R) continue;
      // A free man mostly goes round himself.
      const held = n ? !!o.heldBy : !!(o.screenBlock && o.screenBlock.engaged);
      const k = G.pairPush * (held ? 1 : 0.6) * Math.min(1, (R - g) / 0.8);
      const m = held ? state.byId[n ? o.heldBy : o.screenBlock.engaged] : null;
      if (m) {
        // Middle from middle, so that two crossed pairs still come apart.
        const gx = (o.x + m.x - d.x - b.x) / 2;
        const gy = (o.y + m.y - d.y - b.y) / 2;
        const q = len(gx, gy) || 1;
        px -= (gx / q) * k;
        py -= (gy / q) * k;
      } else {
        px -= ((g1 < g2 ? ox : bx) / g) * k;
        py -= ((g1 < g2 ? oy : by) / g) * k;
      }
    }
  }
  const p = len(px, py);
  if (p > G.pairPush) {
    px *= G.pairPush / p;
    py *= G.pairPush / p;
  }
  out.x += px;
  out.y += py;
  return out;
}

// ---------------------------------------------------------------- round bodies

const ROUND = { x: 0, y: 0, bent: false };

// Bends a free blocker's aim (tx, ty) round the first teammate or held man
// in his way, or off one he stands beside. `skip`: the man he is going for.
// Returns { x, y, bent }.
export function roundAim(state, b, tx, ty, skip) {
  ROUND.x = tx;
  ROUND.y = ty;
  ROUND.bent = false;
  if (!G.roundOn || (b.pos === "OL" && !G.roundLine) || !(b.screenBlock || b.block)) return ROUND;
  const t = state.t;
  const mem = b.screenBlock || b.block;
  let ux = tx - b.x;
  let uy = ty - b.y;
  const far = len(ux, uy);
  const going = far > 0.6;
  if (going) {
    ux /= far;
    uy /= far;
  } else {
    ux = 0;
    uy = 1;
  }
  const see = Math.min(G.roundSee, far);
  const lost = mem.missedAt > t - 1 ? mem.missed : mem.offAt > t - 1 ? mem.last : null;
  let by = null;
  let soon = 1e9;
  let along = 0;
  let off = 0;
  let off2 = 0;
  let byKey = null;
  let need = 0;
  let ox = 0;
  let oy = 0;
  for (let n = 0; n < 2; n++) {
    const L = n ? state.defense : state.offense;
    for (let i = 0; i < L.length; i++) {
      const o = L[i];
      let dx = o.x - b.x;
      let dy = o.y - b.y;
      if (dx > 4 || dx < -4 || dy > 4 || dy < -4 || o === b || o === skip) continue;
      if (n && !o.heldBy && o.id !== lost) continue;
      const want = G.round + (o.pos === "OL" ? 0.1 : 0);
      const g = len(dx, dy) || 1;
      if (g < want) {
        const k = (want - g) / g;
        ox -= dx * k;
        oy -= dy * k;
      }
      if (!going) continue;
      dx += o.vx * 0.3;
      dy += o.vy * 0.3;
      const a = dx * ux + dy * uy;
      if (a < 0.1 || a > see + 0.4 || a >= soon) continue;
      const c = dx * -uy + dy * ux;
      // A held pair is gone round as one.
      const mate = n ? (o.heldBy ? state.byId[o.heldBy] : null) : o.screenBlock && o.screenBlock.engaged ? state.byId[o.screenBlock.engaged] : null;
      const key = mate && !n ? mate.id : o.id;
      const kept = mem.past === key && mem.pastAt > t - 0.4;
      if (Math.abs(c) > want + (kept ? 0.3 : 0)) continue;
      by = o;
      byKey = key;
      soon = along = a;
      off = c;
      off2 = mate ? c + (mate.x - o.x) * -uy + (mate.y - o.y) * ux : c;
      need = want;
    }
  }
  if (by) {
    let way;
    const mid = (off + off2) / 2;
    if (mem.past === byKey && mem.pastAt > t - 0.4) way = mem.pastWay;
    else {
      way = Math.abs(mid) > 0.12 ? -Math.sign(mid) : b.id < by.id ? 1 : -1;
      const px = by.x + -uy * way * need;
      if (px < 1 || px > FIELD_WIDTH - 1) way = -way;
    }
    mem.past = byKey;
    mem.pastWay = way;
    mem.pastAt = t;
    const across = (way > 0 ? Math.max(off, off2) : Math.min(off, off2)) + way * need;
    const on = Math.max(along, 1.2) + 0.4;
    ROUND.x = b.x + ux * on - uy * across;
    ROUND.y = b.y + uy * on + ux * across;
    ROUND.bent = true;
    return ROUND;
  }
  if (ox !== 0 || oy !== 0) {
    const r = going ? Math.min(far, 3) : 0;
    ROUND.x = b.x + ux * r + ox * 3;
    ROUND.y = b.y + uy * r + oy * 3;
    ROUND.bent = true;
  }
  return ROUND;
}

function sealOff(sb, d, b, along, off, ux, uy, out) {
  if (along < -1.2 || along > 9 || Math.abs(off) > G.sealIn + 1.5) return out;
  // Once chosen the side holds unless the pair is plainly on the other.
  if (!sb.sealWay || (sb.sealWay * off < -0.8 && along > 1.5)) sb.sealWay = Math.abs(off) > 0.4 ? Math.sign(off) : (d.x - b.x) * -uy + (d.y - b.y) * ux >= 0 ? 1 : -1;
  const w = clamp((G.sealIn + 1.5 - Math.abs(off)) / 1.5, 0, 1) * clamp((9 - along) / 3, 0, 1);
  // Close in front of him the pair gives ground upfield as it clears.
  const give = clamp((3.5 - along) / 2.5, 0, 1) * clamp(1.5 - Math.abs(off), 0, 1) * G.sealGive;
  out.x = lerp(out.x, -uy * sb.sealWay * G.seal + ux * give, w);
  out.y = lerp(out.y, ux * sb.sealWay * G.seal + uy * give, w);
  // Never back into him.
  const back = out.x * ux + out.y * uy;
  if (back < 0 && along > -0.3) {
    out.x -= ux * back;
    out.y -= uy * back;
  }
  return out;
}

// ---------------------------------------------------------------- pursuit

const CHASE = { x: 0, y: 0, slip: false, px: 0, py: 0 };

// Bends a chaser's aim (tx, ty) off another chaser running beside him, so
// that each has a lane. Returns { x, y, slip, px, py }; with `slip` he is
// working round a body that held him up, and (px, py) is the yd/s he adds
// to get off another when under control.
export function chaseAim(state, d, c, tx, ty, g, dt) {
  CHASE.x = tx;
  CHASE.y = ty;
  CHASE.slip = false;
  CHASE.px = CHASE.py = 0;
  const ux = (c.x - d.x) / g;
  const uy = (c.y - d.y) / g;
  // Held up behind someone: he takes a side and goes round.
  if (d.slipUntil > state.t) {
    CHASE.x = d.x + (ux * 0.6 - uy * d.slipWay) * 4;
    CHASE.y = d.y + (uy * 0.6 + ux * d.slipWay) * 4;
    CHASE.slip = true;
    return CHASE;
  }
  if (g > 3.5 && state.t - c.carry.t0 > 0.5 && d.vx * d.vx + d.vy * d.vy < 1.4) {
    d.heldUp = (d.heldUp || 0) + dt;
    if (d.heldUp > G.slipAfter) {
      d.heldUp = 0;
      let by = null;
      let bd = 1.8;
      for (let n = 0; n < 2; n++) {
        const L = n ? state.defense : state.offense;
        for (let i = 0; i < L.length; i++) {
          const o = L[i];
          if (o === d) continue;
          const ox = o.x - d.x;
          const oy = o.y - d.y;
          if (ox > 1.8 || ox < -1.8 || oy > 1.8 || oy < -1.8) continue;
          const q = len(ox, oy);
          if (q < bd && ox * ux + oy * uy > -0.3) {
            bd = q;
            by = o;
          }
        }
      }
      if (by) {
        const off = (by.x - d.x) * -uy + (by.y - d.y) * ux;
        const again = d.slipUntil > state.t - 1;
        d.slipWay = again ? -d.slipWay : Math.abs(off) > 0.1 ? -Math.sign(off) : 1;
        d.slipUntil = state.t + G.slipFor;
        CHASE.x = d.x + (ux * 0.6 - uy * d.slipWay) * 4;
        CHASE.y = d.y + (uy * 0.6 + ux * d.slipWay) * 4;
        CHASE.slip = true;
        return CHASE;
      }
    }
  } else if (d.heldUp) d.heldUp = 0;
  let push = 0;
  const D = state.defense;
  for (let i = 0; i < D.length; i++) {
    const o = D[i];
    if (o === d) continue;
    const ox = o.x - d.x;
    const oy = o.y - d.y;
    if (ox > G.apart || ox < -G.apart || oy > G.apart || oy < -G.apart) continue;
    const q = len(ox, oy);
    if (q >= G.apart) continue;
    const off = ox * -uy + oy * ux;
    const way = Math.abs(off) > 0.15 ? -Math.sign(off) : d.id < o.id ? 1 : -1;
    push += way * Math.min(1, (G.apart - q) / 1.2);
    if (q < G.closeApart) {
      // Under control the one further from the ball makes most of the room.
      const k = (G.closePush * Math.min(1, (G.closeApart - q) / 0.7) * (o.heldBy || ox * ux + oy * uy > 0.2 ? 1 : 0.4)) / (q || 1);
      CHASE.px -= ox * k + uy * way * k * 0.5;
      CHASE.py -= oy * k - ux * way * k * 0.5;
    }
  }
  if (push && g > G.apartFrom) {
    const k = clamp(push, -1, 1) * G.apartBy * clamp(0.5 + (g - G.apartFrom) / 4, 0, 1);
    // Aimed a few yards on, so that the bend is felt however far off he is.
    const ax = tx - d.x;
    const ay = ty - d.y;
    const al = len(ax, ay) || 1;
    const r = Math.min(al, 5);
    CHASE.x = d.x + (ax / al) * r - (ay / al) * k;
    CHASE.y = d.y + (ay / al) * r + (ax / al) * k;
  }
  return CHASE;
}

// ---------------------------------------------------------------- the carrier

// Scratch for one look, filled afresh each time.
const NEAR = [];
const WAY = { x: 0, y: 1, open: 0 };
const LOOK = { n: 0, shut: 0, wall: false };

function nearBy(p, foe, want) {
  const o = NEAR[LOOK.n] || (NEAR[LOOK.n] = { x: 0, y: 0, vx: 0, vy: 0, foe: false, want: 0 });
  LOOK.n++;
  o.x = p.x;
  o.y = p.y;
  o.vx = p.vx;
  o.vy = p.vy;
  o.foe = foe;
  o.want = want;
}

// What running along `ang` costs in bodies met. Gives up past `most`.
function laneCost(c, ang, v, foeCost, most) {
  const ux = sin(ang);
  const uy = cos(ang);
  let cost = 0;
  let shut = 0;
  let wall = false;
  for (let i = 0; i < LOOK.n; i++) {
    const o = NEAR[i];
    const want = o.want;
    // A body alongside only leans on him.
    const by = !o.foe && (o.x - c.x) * ux + (o.y - c.y) * uy < 0.8;
    let worst = 0;
    for (let s = 1; s <= 4; s++) {
      const t = (G.look * s) / 4;
      const cx = c.x + ux * v * t;
      const cy = c.y + uy * v * t;
      let px = o.x + o.vx * t;
      let py = o.y + o.vy * t;
      if (o.foe) {
        // A free man closes on where he is going.
        const gx = cx - o.x;
        const gy = cy - o.y;
        const gl = len(gx, gy) || 1;
        const run = Math.min(gl, 5.5 * t) / gl;
        px = lerp(px, o.x + gx * run, 0.6);
        py = lerp(py, o.y + gy * run, 0.6);
      }
      const ex = px - cx;
      const ey = py - cy;
      const g2 = ex * ex + ey * ey;
      if (g2 < want * want) {
        const k = (want - Math.sqrt(g2)) / want;
        const w = (o.foe ? k : Math.min(1, k * 2)) * (1.25 - s * 0.15);
        if (w > worst) worst = w;
      }
    }
    if (worst > 0) {
      cost += worst * (o.foe ? foeCost : by ? G.bodyCost * 0.4 : G.bodyCost);
      if (cost >= most) return cost;
      if (!o.foe && worst > shut) shut = worst;
      if (!o.foe && !by && worst > 0.6) wall = true;
    }
  }
  const ex = c.x + ux * v * G.look;
  if (ex < G.edge) cost += (G.edge - ex) * 2;
  if (ex > FIELD_WIDTH - G.edge) cost += (ex - FIELD_WIDTH + G.edge) * 2;
  LOOK.shut = shut;
  LOOK.wall = wall;
  return cost;
}

// The way the carrier takes, given the engine's heading (ux, uy). He picks
// a lane and stays in it: small bends inside it, a cut only to a plainly
// better one, and no cutting back across the field soon after. `read`: how
// far the defense has read a screen held too long. Returns { x, y, open }.
export function carryWay(state, c, ux, uy, chasers, dt, read) {
  const k = c.carry;
  const sc = state.screen;
  const since = state.t - k.t0;
  const wish = clamp(atan2(ux, Math.max(uy, 0.2)), -G.fan, G.fan);
  const lean = sc.side * (G.out[sc.kind] || 0) * clamp(1 - since / G.outFor, 0, 1);
  if (k.way == null) {
    k.way = k.pick = k.lane = k.noted = clamp(wish + lean, -G.fan, G.fan);
    k.lookAt = 0;
    k.open = 0;
    k.cutAt = k.leftAt = -9;
    k.cutWay = 0;
    k.notedAt = -9;
    k.boxed = 0;
  }
  // Held up in a crowd: the men held beside him come off their blocks.
  k.boxed = since > 0.6 && c.vx * c.vx + c.vy * c.vy < 2.5 ? k.boxed + dt : 0;
  if (k.boxed > G.boxed) {
    for (const d of chasers) if (d.heldBy && d.blockedUntil > state.t && len(d.x - c.x, d.y - c.y) < G.boxedIn) d.blockedUntil = state.t;
  }
  if (state.t >= k.lookAt) {
    k.lookAt = state.t + G.every;
    const v = Math.max(4.5, len(c.vx, c.vy));
    LOOK.n = 0;
    for (const p of state.offense) {
      if (p === c || p.y < c.y - 1.5 || Math.abs(p.x - c.x) > 9 || p.y - c.y > 10) continue;
      nearBy(p, false, G.body + gapOf(c, p) - 0.6);
    }
    let pressed = false;
    for (const d of chasers) {
      if (d.down > 0 || d.y < c.y - 2 || Math.abs(d.x - c.x) > 10 || d.y - c.y > 11) continue;
      const held = d.blockedUntil > state.t;
      if (!held && d.y > c.y && len(d.x - c.x, d.y - c.y) < G.onHim) pressed = true;
      nearBy(d, !held, held ? G.body + 0.3 : G.foe);
    }
    const base = clamp(wish * 0.6 + lean, -G.fan, G.fan);
    const foeCost = G.foeCost[sc.kind] * (1 - read);
    const ago = state.t - k.cutAt;
    const held = state.t - k.leftAt;
    const ownOf = (a) => G.turnCost * Math.abs(a - lean) + G.stayCost * Math.abs(a - k.pick) + G.wishCost * Math.abs(a - base);
    // Inside his lane.
    let best = k.pick;
    let bc = ownOf(best) + laneCost(c, best, v, foeCost, Infinity);
    let shut = LOOK.shut;
    const stuck = LOOK.wall;
    for (let i = -1; i <= 2; i++) {
      const a = clamp(i === 2 ? clamp(base, k.lane - G.bend, k.lane + G.bend) : k.lane + i * G.bend, -G.fan, G.fan);
      if (Math.abs(a - best) < 0.03) continue;
      const own = ownOf(a);
      if (own >= bc) continue;
      const cost = own + laneCost(c, a, v, foeCost, bc - own);
      if (cost < bc) {
        bc = cost;
        best = a;
        shut = LOOK.shut;
      }
    }
    // Out of it, to another.
    let cut = false;
    if (held >= (stuck ? G.holdFor * 0.6 : G.holdFor) && (!pressed || stuck)) {
      const tries = LOOK.n ? 2 * G.steps + 2 : 1;
      for (let i = 0; i < tries; i++) {
        const a = i === 0 ? base : ((i - 1 - G.steps) / G.steps) * G.fan;
        const turn = a - k.lane;
        const size = Math.abs(turn);
        if (size <= G.bend + 0.05 || size > G.cutMost + (stuck ? 0.3 : 0)) continue;
        let own = ownOf(a) + G.cutCost;
        if (ago < 2 * G.stayFor) {
          // Back toward straight upfield he may come; across it he waits.
          const back = turn * k.cutWay < 0;
          const across = back && (a - lean) * k.cutWay < -0.15;
          if (across && ago < G.stayFor) continue;
          if (across) own += G.backCost;
          else if (!back && held < G.stayFor && !stuck) own += G.againCost;
        }
        if (own >= bc) continue;
        const met = laneCost(c, a, v, foeCost, Math.min(bc - own, stuck ? Infinity : G.cutTo));
        if (own + met < bc && (stuck || met < G.cutTo)) {
          bc = own + met;
          best = a;
          shut = LOOK.shut;
          cut = true;
        }
      }
    }
    if (cut) {
      bc -= G.cutCost;
      const turn = best - k.lane;
      // Straightening up keeps the memory of the cut he made.
      if (!(turn * k.cutWay < 0 && (best - lean) * k.cutWay >= -0.15 && ago < 2 * G.stayFor)) {
        k.cutWay = Math.sign(turn);
        k.cutAt = state.t;
      }
      k.leftAt = state.t;
      k.lane = best;
    } else if (!LOOK.n || bc < 1) k.lane += clamp(best - k.lane, -0.05, 0.05);
    k.pick = best;
    k.open = clamp(1 - bc / 4, 0, 1);
    const moved = best - k.noted;
    const L = state.carryLanes;
    if (L && L.length < 12 && state.t - k.notedAt > 0.5 && (k.notedAt < 0 || Math.abs(moved) > 0.3)) {
      const kind = since < 0.3 ? "press" : Math.abs(moved) > 0.6 ? "cut" : best * sc.side > 0.5 ? "bounce" : "bend";
      L.push({ id: c.id, t0: state.t, x: c.x + sin(best) * 5, y: c.y + cos(best) * 5, kind, closed: shut > 0.6 });
      k.noted = best;
      k.notedAt = state.t;
    }
  }
  k.way += clamp(k.pick - k.way, -G.swing * dt, G.swing * dt);
  WAY.x = sin(k.way);
  WAY.y = cos(k.way);
  WAY.open = k.open * (1 - read);
  return WAY;
}
