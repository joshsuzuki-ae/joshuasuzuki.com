// Room on a called screen when bodies are solid (state.solid): the back
// clears the quarterback on the way out, each blocker has a lane and a man
// of his own, blocks are sealed off the carrier's path, and the carrier
// picks open grass off his blocks. screen-play.js does the stepping.

import { clamp, lerp } from "./geom.js";
import { hypot, sin, cos, atan2 } from "./math.js";
import { FIELD_WIDTH } from "./field.js";
import { gapOf } from "./solid-read.js";

export const SCREEN_SPACE = {
  on: true,
  by: false,
  way: true,

  // The back's way out. `first` and `end`: the least yards outside the ball
  // his two spots are; `sooner`: seconds earlier he leaves; `pace` and
  // `show`: more yd/s on the way and once out; `outBy`: yards short of his
  // first spot that he can be thrown to.
  wide: { first: 4.6, end: 8.5, sooner: 0.2, pace: 0.5, show: 0.6, outBy: 3.6 },
  // Yards beside the quarterback's line he passes at, and in front of him
  // when he starts on the far side.
  clear: { by: 1.6, rise: 1.5, front: 0.9, past: 3.2 },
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

  // Closing on a man: yards off his middle, on the ball's side; how far
  // round the carrier a blocker goes.
  shoulder: 0.7,
  round: 1.5,

  // A held pair works off the carrier's path.
  seal: 2.2, // yd/s sideways
  sealGive: 1.5, // and upfield when he is right on them
  sealIn: 2.6, // yards from that path within which it does
  sealKeep: 0.6, // share of the fight toward the ball left

  // The carrier's choice of way.
  look: 1.1, // seconds ahead
  every: 0.1, // seconds between looks
  fan: 0.95, // radians either side of straight upfield
  steps: 6,
  body: 1.15, // yards he wants from a teammate or a held man
  bodyCost: 6,
  foe: 2.6, // and from a free defender
  foeCost: 4,
  turnCost: 2.2, // per radian off upfield
  stayCost: 1.0, // per radian off the way he has
  wishCost: 0.8, // per radian off the engine's own heading
  out: { rb: 0.25, te: 0.1, bubble: 0.05, other: 0.1 }, // radians outside he leans out of the catch
  outFor: 1.6,
  edge: 2.5,
  swing: 3.2, // radians a second his chosen way moves
  near: 1.3, // yards from a body within which he bends off it at once
  nearPush: 1.6,
  dodge: 0.5, // share of his gathering left while he has open grass to go to

  // Winning back what giving way costs.
  odds: { rb: 1, te: 1, bubble: 1, other: 1 },
  carry: { rb: 0, te: 0, bubble: 0, other: 0 },
  pursue: { rb: 0, te: 0, bubble: 0, other: 0 },
  sooner: { rb: 0.1, te: 0.05 }, // seconds earlier the line releases
};

const G = SCREEN_SPACE;
export const spaced = (state) => !!state.solid && G.on && !!state.screen && !!state.screen.space;

const inside = (x, pad = 1.5) => clamp(x, pad, FIELD_WIDTH - pad);

// At the snap, once the screen's kind is known.
export function planSpace(state, target) {
  const sc = state.screen;
  if (!state.solid || !G.on) return;
  const route = target.route;
  sc.space = { x: 0, y: 0, at: -1 };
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
  const l = hypot(wp.x - c.x, wp.y - c.y) || 1;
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
  return hypot(ax + dx * t - px, ay + dy * t - py);
};
const turnOf = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
const crosses = (a, b, c, d) => turnOf(a.x, a.y, b.x, b.y, c.x, c.y) * turnOf(a.x, a.y, b.x, b.y, d.x, d.y) < 0 && turnOf(c.x, c.y, d.x, d.y, a.x, a.y) * turnOf(c.x, c.y, d.x, d.y, b.x, b.y) < 0;

// Where the ball will be when blocks matter.
function ballSoon(state, focus, carrier) {
  const sc = state.screen;
  if (carrier) return { x: carrier.x + carrier.vx * G.lead, y: carrier.y + Math.max(2, carrier.vy) * G.lead };
  if (state.phase === "air" && state.ball.target) return { x: state.ball.target.x, y: state.ball.target.y + 1.5 };
  return { x: sc.space.x, y: sc.space.y + 1.5 };
}

// Fills `plan` (blocker id -> defender) for the free blockers. `threats`:
// [{ d, toBall }]; `taken`: ids already held.
export function planBlocks(state, free, threats, taken, plan, focus, carrier) {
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
  const at = ballSoon(state, focus, carrier);
  const side = sc.side;
  const costOf = (b, d) => {
    const sb = b.screenBlock;
    const ol = b.pos === "OL";
    const kept = sb.after === d.id;
    if (sb.missedAt > state.t - G.rest && sb.missed === d.id) return Infinity;
    if (sb.last === d.id && sb.offAt > state.t - 1.5) return Infinity;
    const g = hypot(d.x + (at.x - d.x) * 0.25 - b.x, d.y + (at.y - d.y) * 0.25 - b.y);
    if (g > G.range + (kept ? 2 : 0)) return Infinity;
    let cost = g - (kept ? (carrier ? G.keep : G.keepPre) : 0);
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
    } else if (carrier) {
      const danger = hypot(d.x - at.x, d.y - at.y);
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
  const gap = (b, d) => hypot(d.x - b.x, d.y - b.y);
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
        if (cost < Infinity) pairs.push({ b, d, cost: cost + 0.15 * hypot(d.x - at.x, d.y - at.y) });
      }
    }
    pairs.sort((p, q) => p.cost - q.cost);
    for (const p of pairs) if (!plan.has(p.b.id) && !taken.has(p.d.id)) take(p.b, p.d);
  }
  // Then the most dangerous men first, each to the blocker best placed.
  const order = open.filter((d) => !taken.has(d.id)).map((d) => {
    let w = hypot(d.x - at.x, d.y - at.y);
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

const SPOT = { x: 0, y: 0, top: 0, vEnd: 0 };

// Bends a path from `b` to (tx, ty) round the man with the ball.
function roundMan(b, man, tx, ty, out) {
  out.x = tx;
  out.y = ty;
  const mx = man.x + man.vx * 0.35;
  const my = man.y + man.vy * 0.35;
  const dx = tx - b.x;
  const dy = ty - b.y;
  const l = hypot(dx, dy);
  if (l < 0.5) return out;
  const ux = dx / l;
  const uy = dy / l;
  const along = (mx - b.x) * ux + (my - b.y) * uy;
  if (along < -0.3 || along > l + 0.5 || along > 6) return out;
  const off = (mx - b.x) * -uy + (my - b.y) * ux;
  if (Math.abs(off) >= G.round) return out;
  const sb = b.screenBlock;
  // He passes on the side he is already on, and keeps to it.
  let way = sb.roundWay;
  if (!way) way = off > 0 ? -1 : 1;
  sb.roundWay = way;
  sb.roundAt = 0.5;
  const px = mx + -uy * way * G.round;
  const py = my + ux * way * G.round;
  const k = clamp(l / Math.max(along, 1), 1, 2.5);
  out.x = b.x + (px - b.x) * k;
  out.y = b.y + (py - b.y) * k;
  return out;
}

// Where a free blocker closing on `d` aims. Fills { x, y, top, vEnd, wall }.
export function closeAim(state, b, d, focus, carrier, top) {
  const sc = state.screen;
  const sb = b.screenBlock;
  const ol = b.pos === "OL";
  const side = sc.side;
  sb.roundAt = (sb.roundAt || 0) - 1 / 60;
  if (sb.roundAt <= 0) sb.roundWay = 0;
  const g = hypot(d.x - b.x, d.y - b.y) || 1;
  SPOT.top = top;
  SPOT.vEnd = Math.min(top, 3);
  SPOT.wall = false;
  if (ol && !carrier) {
    const at = ballSoon(state, focus, null);
    const n = Math.min(Math.max(0, sc.ol.indexOf(b.id)), G.lanes.length - 1);
    const ey = at.y - 1.5 + G.wall + G.deep[n];
    if (g > 3.5 && b.y < ey) {
      const lx = at.x + side * G.lanes[n];
      // Out of his set each takes his own lane ahead of the catch.
      const wx = inside(lerp(lx, d.x, G.blend));
      SPOT.top = top + G.convoy;
      SPOT.vEnd = SPOT.top;
      SPOT.wall = true;
      roundMan(b, focus, wx, Math.max(ey, Math.min(d.y, ey + 2)), SPOT);
      return SPOT;
    }
  }
  const lead = clamp(g / 8, 0, 0.6);
  const dx = d.x + d.vx * lead;
  const dy = d.y + d.vy * lead;
  const at = carrier ? { x: carrier.x + carrier.vx * 0.5, y: carrier.y + Math.max(carrier.vy, 2) * 0.5 } : ballSoon(state, focus, null);
  const fl = hypot(at.x - dx, at.y - dy) || 1;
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
  if (carrier || state.phase === "air" || (ol && sc.kind === "rb")) roundMan(b, focus, tx, ty, SPOT);
  else {
    SPOT.x = tx;
    SPOT.y = ty;
  }
  return SPOT;
}

// Where a blocker with nobody to take goes. Fills { x, y, top, vEnd, follow }.
export function spareAim(state, b, focus, carrier, top) {
  const sc = state.screen;
  const sb = b.screenBlock;
  const side = sc.side;
  const ol = b.pos === "OL";
  sb.roundAt = (sb.roundAt || 0) - 1 / 60;
  if (sb.roundAt <= 0) sb.roundWay = 0;
  SPOT.top = top;
  SPOT.vEnd = 0;
  SPOT.follow = false;
  const n = ol ? Math.min(Math.max(0, sc.ol.indexOf(b.id)), G.lanes.length - 1) : -1;
  if (!carrier) {
    const at = ballSoon(state, focus, null);
    let x;
    let y;
    if (ol) {
      x = at.x + side * G.lanes[n];
      y = at.y - 1.5 + G.wall + G.deep[n];
      SPOT.top = top + G.convoy;
    } else {
      // A receiver with nobody over him works up his own lane.
      x = lerp(sb.x0, at.x + side * G.spare[(sb.rank || 0) % 4], 0.35);
      y = Math.max(state.los + 3, b.y);
      SPOT.top = Math.min(top, G.jog + 1);
    }
    SPOT.x = inside(x);
    SPOT.y = y;
    if (ol && sc.kind === "rb") roundMan(b, focus, SPOT.x, y, SPOT);
    return SPOT;
  }
  const g = hypot(carrier.x - b.x, carrier.y - b.y);
  // His lane is on the side of the carrier he is on already.
  const rel = b.x - carrier.x;
  if (!sb.laneWay || Math.abs(rel) > 3) sb.laneWay = Math.abs(rel) > 0.4 ? Math.sign(rel) : ol ? (n === 0 ? side : -side) : side;
  const k = ol ? (n === 2 ? 1 : 0) : (sb.rank || 0) % 2;
  const wide = 2.2 + k * 2.4;
  let x = carrier.x + carrier.vx * 0.5 + sb.laneWay * wide;
  let y = Math.max(carrier.y + G.ahead + k * 1.2, b.y);
  if (g > G.far || b.y < carrier.y - 2.5) {
    // Left behind or far off: he follows at a jog in his own lane.
    x = lerp(b.x, x, 0.5);
    y = Math.max(b.y + 3, carrier.y + 1);
    SPOT.top = Math.min(top, b.y < carrier.y - 2.5 && g < G.far ? top : G.jog);
    SPOT.vEnd = SPOT.top;
  } else SPOT.follow = true;
  roundMan(b, carrier, inside(x), y, SPOT);
  return SPOT;
}

// The velocity a held pair works at once the ball is caught: off the
// carrier's path, to the side the pair is on.
export function sealAim(state, b, d, carrier, wx, wy, out) {
  const sb = b.screenBlock;
  const way = carrier.carry && carrier.carry.way != null ? carrier.carry.way : 0;
  const v = hypot(carrier.vx, carrier.vy);
  let ux = sin(way);
  let uy = cos(way);
  if (v > 1.5) {
    ux = lerp(ux, carrier.vx / v, 0.6);
    uy = lerp(uy, carrier.vy / v, 0.6);
    const l = hypot(ux, uy) || 1;
    ux /= l;
    uy /= l;
  }
  const mx = (b.x + d.x) / 2 - carrier.x;
  const my = (b.y + d.y) / 2 - carrier.y;
  const along = mx * ux + my * uy;
  const off = mx * -uy + my * ux;
  out.x = wx * G.sealKeep;
  out.y = wy * G.sealKeep;
  if (along < -1.2 || along > 9 || Math.abs(off) > G.sealIn + 1.5) return out;
  // Once chosen the side holds unless the pair is plainly on the other.
  if (!sb.sealWay || sb.sealWay * off < -1.2) sb.sealWay = Math.abs(off) > 0.4 ? Math.sign(off) : (d.x - b.x) * -uy + (d.y - b.y) * ux >= 0 ? 1 : -1;
  const w = clamp((G.sealIn + 1.5 - Math.abs(off)) / 1.5, 0, 1) * clamp((9 - along) / 3, 0, 1);
  // Close in front of him the pair gives ground upfield as it clears.
  const give = clamp((3.5 - along) / 2.5, 0, 1) * clamp(1.5 - Math.abs(off), 0, 1) * G.sealGive;
  out.x = lerp(out.x, -uy * sb.sealWay * G.seal + ux * give, w);
  out.y = lerp(out.y, ux * sb.sealWay * G.seal + uy * give, w);
  return out;
}

// ---------------------------------------------------------------- the carrier

const NEAR = [];
const WAY = { x: 0, y: 1, open: 0 };

function laneCost(state, c, ang, v) {
  const ux = sin(ang);
  const uy = cos(ang);
  let cost = 0;
  let shut = 0;
  for (let i = 0; i < NEAR.length; i++) {
    const o = NEAR[i];
    const p = o.p;
    let worst = 0;
    for (let s = 1; s <= 4; s++) {
      const t = (G.look * s) / 4;
      const cx = c.x + ux * v * t;
      const cy = c.y + uy * v * t;
      let px = p.x + p.vx * t;
      let py = p.y + p.vy * t;
      if (o.foe) {
        // A free man closes on where he is going.
        const gx = cx - p.x;
        const gy = cy - p.y;
        const gl = hypot(gx, gy) || 1;
        const run = Math.min(gl, 5.5 * t);
        px = lerp(px, p.x + (gx / gl) * run, 0.6);
        py = lerp(py, p.y + (gy / gl) * run, 0.6);
      }
      const g = hypot(px - cx, py - cy);
      const want = o.foe ? G.foe : G.body + o.r;
      if (g < want) {
        const k = o.foe ? ((want - g) / want) * (1.25 - s * 0.15) : Math.min(1, ((want - g) / want) * 2) * (1.25 - s * 0.15);
        if (k > worst) worst = k;
      }
    }
    if (worst > 0) {
      cost += worst * (o.foe ? G.foeCost : G.bodyCost);
      if (!o.foe && worst > shut) shut = worst;
    }
  }
  const ex = c.x + ux * v * G.look;
  if (ex < G.edge) cost += (G.edge - ex) * 2;
  if (ex > FIELD_WIDTH - G.edge) cost += (ex - FIELD_WIDTH + G.edge) * 2;
  LANE.shut = shut;
  return cost;
}
const LANE = { shut: 0 };

// The way the carrier takes, given the engine's heading (ux, uy). Returns
// { x, y, open }.
export function carryWay(state, c, ux, uy, chasers, dt) {
  const k = c.carry;
  const sc = state.screen;
  const since = state.t - k.t0;
  const wish = clamp(atan2(ux, Math.max(uy, 0.2)), -G.fan, G.fan);
  const lean = sc.side * (G.out[sc.kind] || 0) * clamp(1 - since / G.outFor, 0, 1);
  if (k.way == null) {
    k.way = k.pick = clamp(wish + lean, -G.fan, G.fan);
    k.lookAt = 0;
    k.open = 0;
    k.noted = k.pick;
    k.notedAt = state.t;
  }
  if (state.t >= k.lookAt) {
    k.lookAt = state.t + G.every;
    const v = Math.max(4.5, hypot(c.vx, c.vy));
    NEAR.length = 0;
    for (const p of state.offense) {
      if (p === c || p.y < c.y - 1.5) continue;
      if (Math.abs(p.x - c.x) > 9 || p.y - c.y > 10) continue;
      NEAR.push({ p, foe: false, r: gapOf(c, p) - 0.6 });
    }
    for (const d of chasers) {
      if (d.down > 0 || d.y < c.y - 2) continue;
      if (Math.abs(d.x - c.x) > 10 || d.y - c.y > 11) continue;
      const held = d.blockedUntil > state.t + 0.3;
      NEAR.push({ p: d, foe: !held, r: 0.3 });
    }
    const base = clamp(wish * 0.6 + lean, -G.fan, G.fan);
    let best = k.pick;
    let bc = Infinity;
    let shut = 0;
    const tryWay = (a) => {
      const cost = laneCost(state, c, a, v) + G.turnCost * Math.abs(a - lean) + G.stayCost * Math.abs(a - k.pick) + G.wishCost * Math.abs(a - base);
      if (cost < bc) {
        bc = cost;
        best = a;
        shut = LANE.shut;
      }
    };
    tryWay(k.pick);
    tryWay(base);
    if (NEAR.length) for (let i = -G.steps; i <= G.steps; i++) tryWay((i / G.steps) * G.fan);
    k.pick = best;
    k.open = clamp(1 - bc / 4, 0, 1);
    k.shut = shut > 0.6;
    NEAR.length = 0;
    const moved = best - k.noted;
    if (state.carryLanes && (!k.said || (state.t - k.notedAt > 0.5 && Math.abs(moved) > 0.3)) && state.carryLanes.length < 12) {
      k.said = true;
      const outward = best * sc.side;
      const kind = since < 0.3 ? "press" : Math.abs(moved) > 0.6 ? "cut" : outward > 0.5 ? "bounce" : "bend";
      state.carryLanes.push({ id: c.id, t0: state.t, x: c.x + sin(best) * 5, y: c.y + cos(best) * 5, kind, closed: k.shut });
      k.noted = best;
      k.notedAt = state.t;
    }
  }
  k.way += clamp(k.pick - k.way, -G.swing * dt, G.swing * dt);
  let hx = sin(k.way);
  let hy = cos(k.way);
  // A body right in front of him: he bends off its nearer side.
  let bend = 0;
  for (let i = 0; i < state.offense.length + chasers.length; i++) {
    const p = i < state.offense.length ? state.offense[i] : chasers[i - state.offense.length];
    if (p === c || (p.side !== c.side && !(p.blockedUntil > state.t))) continue;
    const dx = p.x + p.vx * 0.25 - c.x;
    const dy = p.y + p.vy * 0.25 - c.y;
    if (dx > 3 || dx < -3 || dy > 3 || dy < -1) continue;
    const along = dx * hx + dy * hy;
    if (along < -0.2 || along > 3) continue;
    const off = dx * -hy + dy * hx;
    if (Math.abs(off) > G.near) continue;
    const sgn = Math.abs(off) > 0.15 ? -Math.sign(off) : k.bendBy === p.id ? k.bendWay : hx * sc.side > 0 ? -sc.side : sc.side;
    k.bendBy = p.id;
    k.bendWay = sgn;
    bend += sgn * (1 - Math.abs(off) / G.near) * clamp((3 - along) / 1.5, 0, 1);
  }
  k.bend = (k.bend || 0) + clamp(clamp(bend, -1, 1) - (k.bend || 0), -5 * dt, 5 * dt);
  const push = k.bend * G.nearPush;
  const nx = hx - hy * push;
  hy = Math.max(0.25, hy + hx * push);
  hx = nx;
  const l = hypot(hx, hy);
  WAY.x = hx / l;
  WAY.y = hy / l;
  WAY.open = k.open;
  return WAY;
}
