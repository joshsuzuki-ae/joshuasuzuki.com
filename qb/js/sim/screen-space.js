// Room on a called screen when bodies are solid (state.solid): the back
// clears the quarterback on the way out, each blocker has a lane and a man
// of his own, blocks are sealed off the carrier's path, and the carrier
// picks open grass off his blocks. screen-play.js does the stepping.

import { clamp, lerp } from "./geom.js";
import { sin, cos, atan2 } from "./math.js";
import { FIELD_WIDTH, GRAVITY } from "./field.js";
import { gapOf, bulkOf } from "./solid-read.js";

export const SCREEN_SPACE = {
  on: true,

  // The back's way out. `first` and `end`: the least yards outside the ball
  // his two spots are; `sooner`: seconds earlier he leaves; `pace` and
  // `show`: more yd/s on the way and once out; `outBy`: yards short of his
  // first spot that he can be thrown to.
  // `inside` stands for `ease.inside` on his screen.
  wide: { first: 4.6, end: 8.5, sooner: 0.2, pace: 0.5, show: 0.6, outBy: 3.6, inside: 1.2 },
  // The same for a back who starts behind the quarterback. `odds` and
  // `pursue`: added to those below on his screen.
  deepBack: { first: 3.5, end: 8.5, sooner: 0.2, pace: 0.5, show: 0.6, outBy: 3.6, inside: 0, odds: -0.35, pursue: 0.16 },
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
  // A released lineman and whoever he is about to meet ease past each
  // other before they touch.
  ease: {
    on: true,
    look: 0.9, // seconds ahead
    room: 0.2, // yards beyond touching they aim for
    bend: 3.2, // most yd/s apart across
    acc: 10, // yd/s per second he changes pace at for it
    most: 12, // and all told meanwhile
    accOther: 14, // a free man passing him
    accHeld: 5, // and a held pair
    brake: 8, // yd/s per second closing speed is planned to be shed at
    left: 1.2, // yd/s of it left at the touch
    rush: 0.5, // his share of the way across off a rusher let through
    rushOwn: 0.8, // and off one who finds his own way round
    foe: 0.4, // off another free defender
    held: 0.9, // and off a held pair
    inside: 0.3, // yards of lean that send a rusher by inside him
    early: 0.5, // seconds before the release he starts off the line of a rusher still coming
    earlyAcc: 9,
    earlyRush: 0.4, // share of that the rusher takes
  },
  // Less of their top speed down linemen have in pursuit. Without solid
  // bodies they ran on through the line and deeper into the backfield.
  front: { rb: 0.1, te: 0, bubble: 0, other: 0 },

  // Balance against the game without solid bodies: scale on the chance a
  // block is won, and more of their top speed for the pursuit.
  odds: { rb: 1.25, te: 1, bubble: 1, other: 1 },
  pursue: { rb: -0.02, te: 0.08, bubble: 0.11, other: 0 },
  sooner: { rb: 0.25, te: 0.12 }, // seconds earlier the line releases
  // A spare back picks up the first rusher let through and holds him up.
  // Without solid bodies he stood in that rusher and chipped him all the way.
  pickUp: {
    on: true,
    see: 6, // yards within which he takes one
    most: 1.2, // seconds he holds him
  },
  // More of their top speed for the pursuit of a screen held past its
  // moment, in full `heldOver` seconds after `heldFrom` past it.
  held: { rb: 0.1, te: 0.15 },
  heldFrom: 0.2,
  heldOver: 0.3,
  // The rush on a running back screen. The releasing linemen give their
  // men a lane, those men rush upfield past the quarterback's shoulder,
  // and only once the throw is late do they turn in on him.
  rush: {
    on: true,
    read: 0.6, // scale on the chance a rusher reads the screen
    open: 0.7, // seconds before the release a lineman steps off the lane of a rusher coming
    gap: 1.4, // yards off that lane he sets
    lean: 1.2, // stands for `ease.inside`
    own: 1, // and for `ease.rushOwn`
    // Yards off the quarterback's middle a rusher bends round at, from
    // snap to snap.
    tight: 1.1,
    off: 1.5,
    pace: 1, // share of top speed
    drive: 1.6, // scale on how hard he gathers pace
    turn: 1.3, // and on how hard he turns
    // Seconds after the quarterback sets that he means to be `near` yards
    // off, either way from snap to snap.
    arrive: 0.2,
    spread: 0.25,
    near: 1.8,
    least: 0.55, // share of top speed he holds to at least for that
    arc: 5, // yd/s he bends round him at
    // Seconds after the set that he gets home, either way from snap to snap.
    home: 0.78,
    vary: 0.15,
    close: 5, // yd/s he reckons on closing at
    feet: 14, // yd/s per second he turns in at
  },
  // A rusher whose way crosses the screen man's before the catch bends
  // round him early and sheds what closing speed he can't get round.
  byMan: {
    on: true,
    look: 1.1, // seconds ahead
    room: 0.3, // yards beyond touching he aims for
    bend: 4, // most yd/s across
    acc: 16, // yd/s per second he changes pace at for it
    brake: 10, // yd/s per second closing speed is planned to be shed at
    left: 1.5, // yd/s of it left at the touch
    lean: { rb: 0.3, te: -0.6 }, // yards of lean that send him by inside the screen man
    keep: 0.6, // share of the pace lost bending he gets back
    pace: 5.2, // yd/s the screen man is reckoned to go out at
    show: 3.6, // and once out
    feet: 6.5, // yd/s per second he is reckoned to change pace at
  },
  // A shovel held until its man is past the line: the passer lofts the
  // flip over a rusher in its way.
  loft: {
    on: true,
    most: 1.8, // most times its usual flight time
    wide: 0.6, // yards off a rusher's middle inside which he minds him
    over: -0.02, // yards over the top of his standing helmet it passes at
    left: 1.5, // yards short of the catch inside which he doesn't
  },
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
    const qb = state.qb;
    const deep = target.y < qb.y - 0.8;
    if (deep) sc.space.deep = true;
    const W = deep ? G.deepBack : G.wide;
    const side = sc.side;
    const out = (p, least) => (Math.abs(p.x - state.ballX) < least || (p.x - state.ballX) * side < 0 ? inside(state.ballX + side * least, 4) : p.x);
    route.pts = [{ ...route.pts[0], x: out(route.pts[0], W.first) }, { ...route.pts[1], x: out(route.pts[1], W.end) }];
    route.quick = W.pace;
    route.quickOut = W.show;
    const off = (target.x - qb.x) * side;
    const C = G.clear;
    if (off < C.by && route.pts[0].y > target.y) {
      // From behind him he steps out first; from the far side he crosses in front.
      route.clear = deep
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

// ---------------------------------------------------------------- easing past

const tiedUp = (state, p) => p.solid.tie != null || p.blockedUntil > state.t || !!(p.screenBlock && p.screenBlock.engaged) || !!(p.rush && p.rush.phase === "engaged" && p.rush.blockerId);
export const easesBy = (p) => p.pos === "OL" && !!p.screenBlock && !!p.screenBlock.released && !(p.down > 0);

// The other man of the pair `p` is held in.
function mateOf(state, p) {
  const id = p.heldBy || (p.screenBlock && p.screenBlock.engaged) || (p.rush && p.rush.phase === "engaged" && p.rush.blockerId) || (p.solid.tie !== p.id && p.solid.tie);
  const m = id ? state.byId[id] : null;
  return m && m !== p ? m : null;
}

// How lineman `b` and `o` pass: 0 left alone, 1 `o` goes through and `b`
// makes way (the screen man), 2 a rusher let through before the throw,
// 3 a free defender, 4 a free teammate, 5 someone held in a block.
export function easeKind(state, b, o) {
  if (o === state.qb || o.down > 0 || !o.solid || o.solid.fixed || o.solid.rail || o.solid.role === 5) return 0; // 5: on a planned path (ROLE.rail)
  const sc = state.screen;
  const sb = b.screenBlock;
  const mine = tiedUp(state, b);
  if (o.side === "D") {
    if (sb.engaged === o.id || (b.solid.tie != null && b.solid.tie === o.solid.tie)) return 0;
    if (tiedUp(state, o)) return 5;
    if (sb.after === o.id && !(sb.missedAt > state.t - G.rest)) return 0;
    return o.rush && o.rush.phase === "free" && state.phase === "live" ? 2 : 3;
  }
  if (o.id === sc.targetId || (state.phase === "yac" && o.id === state.carrier)) return mine ? 0 : 1;
  return tiedUp(state, o) ? 5 : 4;
}

// Whether linemen ease past others on this snap now.
export function easing(state) {
  const sc = state.screen;
  if (!G.ease.on || !spaced(state) || sc.releasedAt == null || state.tackle || state.qbRunner || state.scramble) return false;
  if (state.phase !== "yac") return true;
  const c = state.byId[state.carrier];
  return !!c && !!c.carry && !!c.carry.screen;
}

function nudge(state, p, x, y, held) {
  p.vx += x;
  p.vy += y;
  const m = held ? mateOf(state, p) : null;
  if (m) {
    m.vx += x;
    m.vy += y;
  }
}

const leanIn = (sc) => (sc.kind !== "rb" ? G.ease.inside : sc.space.rush ? G.rush.lean : sc.space.deep ? G.deepBack.inside : G.wide.inside);

// Just before the release: a lineman whose rusher won't reach him in time
// to be met opens off that rusher's line, so the two pass cleanly.
function openEarly(state, dt) {
  const E = G.ease;
  const sc = state.screen;
  const wait = sc.releaseAt - state.t;
  if (wait > E.early || state.phase !== "live" || state.qbRunner || state.scramble) return;
  for (let k = 0; k < sc.ol.length; k++) {
    const b = state.byId[sc.ol[k]];
    const r = b && b.block && b.block.rusherId ? state.byId[b.block.rusherId] : null;
    if (!r || !r.rush || r.rush.phase !== "approach" || r.rush.blockerId !== b.id || !b.solid || !r.solid || b.down > 0) continue;
    const sb = b.screenBlock;
    const v = len(r.vx, r.vy);
    if (v < 1.5) continue;
    // In the frame easePast uses: from `b` back up the rusher's lane.
    const ux = -r.vx / v;
    const uy = -r.vy / v;
    const lx = -uy;
    const ly = ux;
    const dx = r.x - b.x;
    const dy = r.y - b.y;
    const along = dx * ux + dy * uy;
    if (along < 0) continue;
    const close = (b.vx - r.vx) * ux + (b.vy - r.vy) * uy;
    if (close < 1) continue;
    const gap = b.solid.r + r.solid.r;
    const t = Math.max(0.15, (along - gap * 0.6) / close);
    // Met before the release (rush.js locks them up at 1.15 yd), the two
    // lock up as ever.
    if (sb.by !== r.id && (len(dx, dy) - 1.15) / close < wait + 0.05) continue;
    const off = dx * lx + dy * ly;
    const lat = (r.vx - b.vx) * lx + (r.vy - b.vy) * ly;
    const soon = off + lat * t;
    let way;
    if (sb.by === r.id && sb.byAt > state.t - 0.4) way = sb.byWay;
    else {
      const mid = soon - lx * sc.side * leanIn(sc);
      way = Math.abs(mid) > 0.05 ? Math.sign(mid) : 1;
    }
    sb.by = r.id;
    sb.byWay = way;
    sb.byAt = state.t;
    const add = Math.min(E.bend, Math.max(0, gap + E.room - soon * way) / t);
    if (add <= 0) continue;
    const mine = Math.min(add * (1 - E.earlyRush), E.earlyAcc * dt) * way;
    const his = Math.min(add * E.earlyRush, E.earlyAcc * dt) * way;
    b.vx -= lx * mine;
    b.vy -= ly * mine;
    r.vx += lx * his;
    r.vy += ly * his;
    const w = len(r.vx, r.vy);
    r.vx *= v / w;
    r.vy *= v / w;
  }
}

// Whether rusher `r` finds his own way past the screen man `m`.
export function passesMan(state, r, m) {
  const B = G.byMan;
  const sc = state.screen;
  if (!B.on || !G.on || !sc.space || (sc.kind !== "rb" && sc.kind !== "te")) return false;
  if (state.phase !== "live" && state.phase !== "air") return false;
  if (!r.rush || !r.solid || !m.solid || r.down > 0 || r.solid.fixed || r.solid.tie != null || r.rush.phase === "engaged" || r.blockedUntil > state.t) return false;
  return !state.tackle && !state.qbRunner && !state.scramble && !(sc.rules && sc.rules.turned);
}

const AHEAD = 12;
const AX = new Float64Array(AHEAD + 1);
const AY = new Float64Array(AHEAD + 1);
const TO = { x: 0, y: 0 };

// Roughly where the screen man's route has him over the next `look` seconds.
function manAhead(state, m, h) {
  const B = G.byMan;
  const route = m.route;
  let x = m.x, y = m.y, vx = m.vx, vy = m.vy;
  const own = state.phase === "live" && route && route.pts && route.pts.length && !route.run && m.status !== "settled";
  let i = own ? route.idx || 0 : 0;
  const go = own ? (route.delay || 0) + (m.releaseDelay || 0) + (route.wait || 0) : 0;
  AX[0] = x;
  AY[0] = y;
  for (let k = 1; k <= AHEAD; k++) {
    if (own && i < route.pts.length) {
      let wx = 0, wy = 0;
      if (state.t + k * h > go) {
        const pts = route.pts;
        let wp = pts[i];
        let g = len(wp.x - x, wp.y - y);
        if (g < 0.8 && i < pts.length - 1) {
          wp = pts[++i];
          g = len(wp.x - x, wp.y - y);
        }
        TO.x = wp.x;
        TO.y = wp.y;
        if (route.clear) clearAim(route, i, x, y, TO);
        const dx = TO.x - x, dy = TO.y - y;
        const l = len(dx, dy) || 1;
        const out = i >= 1 || (route.outBy && g < route.outBy);
        let v = out ? B.show : B.pace;
        if (i === pts.length - 1) v = Math.min(v, g * 3);
        wx = (dx / l) * v;
        wy = (dy / l) * v;
      }
      const ex = wx - vx, ey = wy - vy;
      const e = len(ex, ey);
      const lim = B.feet * h;
      const s = e > lim ? lim / e : 1;
      vx += ex * s;
      vy += ey * s;
    }
    x += vx * h;
    y += vy * h;
    AX[k] = x;
    AY[k] = y;
  }
}

// Once a step after everyone has chosen how to move: rushers about to meet
// the screen man bend round where his route takes him.
export function byMan(state, dt) {
  const B = G.byMan;
  const sc = state.screen;
  if (!B.on || !spaced(state) || (state.phase !== "live" && state.phase !== "air") || (sc.kind !== "rb" && sc.kind !== "te")) return;
  const m = state.byId[sc.targetId];
  if (!m || !m.solid) return;
  const h = B.look / AHEAD;
  let seen = false;
  const D = state.defense;
  for (let n = 0; n < D.length; n++) {
    const r = D[n];
    if (!r.rush) continue;
    const dx = m.x - r.x, dy = m.y - r.y;
    if (dx * dx + dy * dy > 100 || !passesMan(state, r, m)) continue;
    const wx = r.vx - m.vx, wy = r.vy - m.vy;
    if (dx * wx + dy * wy <= 0 && r.vy > -1) continue;
    if (!seen) {
      manAhead(state, m, h);
      seen = true;
    }
    const rs = r.rush;
    const gap = r.solid.r + m.solid.r;
    const kept = rs.byAt > state.t - 0.4;
    const clear = gap + B.room + (kept ? 0.3 : 0);
    // Nearest they come.
    let best = 1e9, at = 0;
    for (let k = 1; k <= AHEAD; k++) {
      const ex = AX[k] - (r.x + r.vx * k * h), ey = AY[k] - (r.y + r.vy * k * h);
      const e = ex * ex + ey * ey;
      if (e < best) {
        best = e;
        at = k;
      }
    }
    if (best > clear * clear) continue;
    const d = len(dx, dy) || 1e-3;
    const tc = at * h;
    // Relative way over that time.
    let rx = r.vx - (AX[at] - m.x) / tc, ry = r.vy - (AY[at] - m.y) / tc;
    let w = len(rx, ry);
    if (w < 0.5) {
      rx = dx;
      ry = dy;
      w = d;
    }
    const lx = -ry / w, ly = rx / w;
    const soon = (AX[at] - (r.x + r.vx * tc)) * lx + (AY[at] - (r.y + r.vy * tc)) * ly;
    // `way`: the side the screen man ends up on.
    let way;
    if (kept) way = rs.byX * lx + rs.byY * ly >= 0 ? 1 : -1;
    else {
      const mid = soon + lx * sc.side * B.lean[sc.kind];
      way = mid >= 0 ? 1 : -1;
    }
    const sx = lx * way, sy = ly * way;
    rs.byX = sx;
    rs.byY = sy;
    rs.byAt = state.t;
    const room = Math.max(0, d - gap);
    const t = Math.max(0.12, tc * (room / d) + 0.05);
    const lat = -(rx * sx + ry * sy);
    const add = Math.min(B.bend, Math.max(0, gap + B.room - soon * way) / t, Math.max(0, B.bend - lat));
    const nx = dx / d, ny = dy / d;
    const close = wx * nx + wy * ny;
    const meets = soon * way < gap + 0.05;
    const may = Math.sqrt(B.left * B.left + 2 * B.brake * Math.max(0, room - 0.05));
    const over = meets ? Math.max(0, close - may) : 0;
    let cx = -sx * add - nx * over, cy = -sy * add - ny * over;
    const c = len(cx, cy);
    if (c < 1e-4) continue;
    const lim = B.acc * dt;
    if (c > lim) {
      cx *= lim / c;
      cy *= lim / c;
    }
    const v = len(r.vx, r.vy);
    let px = r.vx + cx, py = r.vy + cy;
    const v1 = len(px, py);
    if (v > 2 && v1 > v) {
      px *= v / v1;
      py *= v / v1;
    } else if (over <= 0 && v1 < v && v1 > 0.5) {
      const s = lerp(v1, v, B.keep) / v1;
      px *= s;
      py *= s;
    }
    r.vx = px;
    r.vy = py;
  }
}

// Once a step after everyone has chosen how to move: each released lineman
// and the bodies he is about to meet open a way past each other, and shed
// closing speed, a little at a time.
export function easeLine(state, dt) {
  if (state.screen.releasedAt == null) {
    if (G.ease.on && spaced(state)) openEarly(state, dt);
    return;
  }
  if (!easing(state)) return;
  const E = G.ease;
  const L = state.screen.ol;
  for (let k = 0; k < L.length; k++) {
    const b = state.byId[L[k]];
    if (!b || !b.solid || !easesBy(b) || b.solid.fixed) continue;
    const sb = b.screenBlock;
    const was = sb.easeAt > state.t - 0.1;
    const x0 = was ? sb.easeX : b.vx;
    const y0 = was ? sb.easeY : b.vy;
    let left = E.acc * dt;
    let busy = false;
    for (let n = 0; n < 2; n++) {
      const M = n ? state.defense : state.offense;
      for (let i = 0; i < M.length; i++) {
        const o = M[i];
        const dx = o.x - b.x;
        if (dx > 6 || dx < -6) continue;
        const dy = o.y - b.y;
        if (dy > 6 || dy < -6 || o === b) continue;
        const wx = b.vx - o.vx;
        const wy = b.vy - o.vy;
        const toward = dx * wx + dy * wy;
        if (toward <= 0) continue;
        const w2 = wx * wx + wy * wy;
        const tc = toward / w2;
        if (tc > E.look) continue;
        const gap = b.solid.r + (o.solid ? o.solid.r : 0.35);
        const kept = sb.by != null && sb.byAt > state.t - 0.3;
        const clear = gap + E.room + (kept ? 0.25 : 0);
        const mx = dx - wx * tc;
        const my = dy - wy * tc;
        if (mx * mx + my * my > clear * clear) continue;
        // Two of them: the first sees to both.
        if (!n && easesBy(o) && L.indexOf(o.id) < k) continue;
        const kind = easeKind(state, b, o);
        if (!kind) continue;
        busy = true;
        left = easePast(state, b, o, kind, dx, dy, wx, wy, tc, gap, left, dt);
      }
    }
    if (busy || was) {
      // All told he changes pace no faster than `most`.
      const ex = b.vx - x0;
      const ey = b.vy - y0;
      const e = len(ex, ey);
      const lim = E.most * dt;
      if (was && e > lim) {
        b.vx = x0 + (ex * lim) / e;
        b.vy = y0 + (ey * lim) / e;
      }
      sb.easeX = b.vx;
      sb.easeY = b.vy;
      if (busy) sb.easeAt = state.t;
    }
  }
}

function easePast(state, b, o, kind, dx, dy, wx, wy, tc, gap, left, dt) {
  const E = G.ease;
  const sc = state.screen;
  const sb = b.screenBlock;
  const mineHeld = tiedUp(state, b);
  const hisHeld = kind === 5;
  const d = len(dx, dy) || 1e-3;
  const w = len(wx, wy) || 1e-3;
  const vb = len(b.vx, b.vy);
  const vo = len(o.vx, o.vy);
  // The lane they part across: the way the one going through runs, turned
  // to point the way `b` moves against `o`.
  let ux = wx / w;
  let uy = wy / w;
  const through = !hisHeld && vo > 1.5 && (kind === 2 || kind === 1 ? vo > vb * 0.6 || mineHeld : mineHeld || vo > vb * 1.3);
  if (through) {
    ux = -o.vx / vo;
    uy = -o.vy / vo;
  } else if (!mineHeld && vb > 1.5 && (hisHeld || vb > vo * 1.3)) {
    ux = b.vx / vb;
    uy = b.vy / vb;
  }
  const lx = -uy;
  const ly = ux;
  const off = dx * lx + dy * ly;
  const lat = -(wx * lx + wy * ly); // o's drift across, against b
  const room = Math.max(0, d - gap);
  const t = Math.max(0.15, tc * (room / d) + 0.1);
  const soon = off + lat * t;
  const m = hisHeld ? mateOf(state, o) : null;
  const key = m ? (o.side === "D" ? o.id : m.id) : o.id;
  // `way`: the side `o` ends up on, across the lane.
  let way;
  if (sb.by === key && sb.byAt > state.t - 0.4) way = sb.byWay;
  else {
    let mid = soon;
    if (m && m !== b) mid = (soon + off + (m.x - o.x) * lx + (m.y - o.y) * ly + lat * t) / 2;
    // A rusher let through goes by inside; the lineman releases outside him.
    if (kind === 2) mid -= lx * sc.side * leanIn(sc);
    else if (kind === 3 && o.rush && state.phase !== "yac") mid -= lx * sc.side * leanIn(sc);
    way = Math.abs(mid) > 0.05 ? Math.sign(mid) : b.id < o.id ? 1 : -1;
    const px = b.x - lx * way;
    if (px < 1 || px > FIELD_WIDTH - 1) way = -way;
    if (kind === 2 && o.rush.round === b.id && o.rush.roundSide) {
      // The side he has already taken round him (solid-fight.js).
      const qx = state.qb.x - o.x;
      const qy = state.qb.y - o.y;
      way = (-qy * lx + qx * ly) * o.rush.roundSide >= 0 ? 1 : -1;
    }
  }
  sb.by = key;
  sb.byWay = way;
  sb.byAt = state.t;
  const sx = lx * way;
  const sy = ly * way;
  const need = Math.max(0, gap + E.room - soon * way);
  const add = Math.min(E.bend, need / t, Math.max(0, E.bend - lat * way));
  // Closing speed that can still be shed before they touch.
  const nx = dx / d;
  const ny = dy / d;
  const close = wx * nx + wy * ny;
  const meets = soon * way < gap + 0.05;
  const may = Math.sqrt(E.left * E.left + 2 * E.brake * Math.max(0, room - 0.04));
  const over = meets ? Math.max(0, close - may) : 0;

  const own = kind === 2 && !o.rush.readsScreen;
  let s = kind === 1 ? 1 : kind === 2 ? (own ? (sc.space.rush && o.rush.letGo !== undefined ? G.rush.own : E.rushOwn) : E.rush) : kind === 3 ? E.foe : kind === 4 ? 0.5 : E.held;
  if (mineHeld) s = hisHeld ? 0.5 : 0.1;
  // Braking: whoever is running into the other sheds it.
  const into = Math.max(0, b.vx * nx + b.vy * ny);
  const from = Math.max(0, -(o.vx * nx + o.vy * ny));
  let q = into + from > 0.1 ? into / (into + from) : 0.5;
  // Overtaken by the screen man, he steps across rather than being driven on.
  if (kind === 1) q = through ? Math.min(1, into / (close || 1)) : 1;
  else if (kind === 2) q = mineHeld ? 0 : 1; // the rusher keeps coming
  else if (hisHeld) q = mineHeld ? 0.5 : 1;
  else if (mineHeld) q = 0;

  let bx = -sx * add * s - nx * over * q;
  let by = -sy * add * s - ny * over * q;
  let ox = sx * add * (1 - s) + nx * over * (1 - q);
  let oy = sy * add * (1 - s) + ny * over * (1 - q);
  let c = len(bx, by);
  const cap = mineHeld ? Math.min(left, E.accHeld * dt) : left;
  if (c > cap) {
    // What he can't take, a free man takes.
    const rest = 1 - cap / c;
    if (kind >= 3 && !hisHeld) {
      ox -= bx * rest;
      oy -= by * rest;
    }
    bx *= 1 - rest;
    by *= 1 - rest;
    c = cap;
  }
  if (c > 1e-4) {
    let px = b.vx + bx;
    let py = b.vy + by;
    const v1 = len(px, py);
    // Bending round gains him no pace.
    if (!mineHeld && vb > 2 && v1 > vb) {
      px *= vb / v1;
      py *= vb / v1;
    }
    nudge(state, b, px - b.vx, py - b.vy, mineHeld);
  }
  const h = len(ox, oy);
  if (h > 1e-4) {
    const lim = (hisHeld || easesBy(o) ? (hisHeld ? E.accHeld : E.acc) : E.accOther) * dt;
    const f = h > lim ? lim / h : 1;
    let px = o.vx + ox * f;
    let py = o.vy + oy * f;
    const v1 = len(px, py);
    if (!hisHeld && vo > 2 && v1 > vo) {
      px *= vo / v1;
      py *= vo / v1;
    }
    nudge(state, o, px - o.vx, py - o.vy, hisHeld);
  }
  return left - c;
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

// ------------------------------------------------------------ held screens

// How far past its moment this screen was thrown, 0 to 1.
export function heldPast(state) {
  const sc = state.screen;
  const at = sc.cap || sc.rules;
  const ti = state.throwInfo;
  if (!at || !ti) return 0;
  return clamp(((ti.commandT ?? ti.t) - at.lastKey - G.heldFrom) / G.heldOver, 0, 1);
}

// ------------------------------------------------------------ a late flip

// As a flip leaves the hand (ball-body.js): one to a shovel man who has
// worked upfield gets the least arc that clears the rushers under it.
// (ball-body.js lifts only throws, never flips, over rushers.)
export function loftFlip(state, b) {
  const L = G.loft;
  const R = state.screen && state.screen.rules;
  if (!G.on || !L.on || !R || R.safe || R.id !== b.targetId || b.target.y <= state.los) return;
  const gx = b.target.x - b.from.x;
  const gy = b.target.y - b.from.y;
  const d = len(gx, gy);
  if (d < 1) return;
  const ux = gx / d;
  const uy = gy / d;
  const T = b.T;
  let need = T;
  for (const o of state.defense) {
    if (!o.rush || o.rush.phase === "dropped" || o.down > 0) continue;
    const rx = o.x - b.from.x;
    const ry = o.y - b.from.y;
    const t = clamp((rx * ux + ry * uy) / d, 0, 1) * T;
    const px = rx + o.vx * t;
    const py = ry + o.vy * t;
    const al = px * ux + py * uy;
    if (al < 1 || al > d - L.left || Math.abs(py * ux - px * uy) > L.wide) continue;
    const u = al / d;
    // Height there is the straight line plus half g T^2 u (1 - u).
    const lift = bulkOf(o).tall + L.over - lerp(b.releaseZ, b.catchZ, u);
    if (lift > 0) need = Math.max(need, Math.sqrt((2 * lift) / (GRAVITY * u * (1 - u))));
  }
  if (need <= T) return;
  b.T = Math.min(need, T * L.most);
  b.vz0 = (b.catchZ - b.releaseZ + 0.5 * GRAVITY * b.T * b.T) / b.T;
  b.apex = b.vz0 > 0 ? b.releaseZ + (b.vz0 * b.vz0) / (2 * GRAVITY) : b.releaseZ;
}
