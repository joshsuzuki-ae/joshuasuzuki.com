// Pair rules for called and option screens. See solid-rules.js.
//
// Held pairs are left to the solver's defaults. Settled here: the screen
// man keeps his line on the way out and in the lane he picks with the ball,
// a blocker and the man he is going for meet without steering off or losing
// speed, blockers go round defenders they aren't taking, released linemen
// ease past bodies without a jolt, and men in the crowd round a screen keep
// a body's width apart.

import { clamp } from "./geom.js";
import { hypot } from "./math.js";
import { SCREEN_SPACE, easeLine, easeKind, easesBy, easing } from "./screen-space.js";

export const SCREENS_RULES = {
  on: true,
  hold: 0.45, // yards two men in a block the solver doesn't know of keep at least
  close: 0.6, // and while a blocker closes on his man
  shed: 0.85, // share of the free gap kept just after a missed or shed block
  shedGive: 0.8, // and the blocker's share of getting by
  shedFor: 0.7,
  least: 0.6, // yards two free bodies keep at least on a called screen
  pairGive: 0.8, // share a free man takes off someone in a block
  chaseGive: 0.6, // and a chaser
  packGive: 0.25, // share the chaser nearer the ball takes off another
  packNear: 4, // yards from the carrier inside which chasers don't steer round each other
  manGive: 0, // share of a correction the screen man takes before the catch
  heldGive: 0.4, // share the carrier takes from a held defender
  mateGive: 0.3, // from a free teammate
  tiedGive: 0.5, // and from one in a block
  lineMost: 1.4, // most yd/s a touch changes a released lineman's pace by
  lineGive: 0.5, // and his share of a soft one
  lineHeld: 0.8, // off a held pair
  lineRush: 0.4, // and off a rusher let through
  roundGive: 0.7, // the blocker's share going round a defender he isn't taking
  slow: 3, // yd/s under which chasers leave the steering to others
  idle: 2.5, // yd/s a lineman left in protection follows the play at
  idleRate: 4,
  idleRoom: 2.5, // yards ahead of him that have to be clear first
};

const R = SCREENS_RULES;

const set = (out, gap, give, avoid, kind) => {
  out.gap = gap;
  out.give = give;
  out.avoid = avoid;
  out.kind = kind;
  return true;
};
const share = (a, x, g) => (a === x ? g : 1 - g);

// Never nearer than `least`, shoulders turned or not.
function floor(out, gap) {
  out.gap = Math.max(gap, R.least);
  out.squeeze = Math.min(1, Math.max(R.shed, R.least / out.gap));
  return out.gap;
}
function style(out, look, room, long, soft, keep) {
  out.look = look;
  out.room = room;
  out.long = long;
  out.soft = soft;
  out.keep = keep;
  out.slip = true;
  return true;
}
const tied = (state, p) => p.solid.tie != null || p.blockedUntil > state.t;
const d2 = (a, b) => (a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y);

// Once a step, before any pair is looked at.
export function screensStep(state, dt, how) {
  const sc = state.screen;
  if (!R.on || !sc || how !== "play" || !sc.space) return;
  if (state.tackle) {
    const c = state.byId[state.carrier];
    if (c && c.solid && c.carry && c.carry.screen) c.solid.blind = false;
    return;
  }
  const S = SCREEN_SPACE;
  if (S.on && S.roundOn && S.own) {
    // These find their own way round bodies (screen-space.js).
    const c = state.phase === "yac" ? state.byId[state.carrier] : null;
    const own = state.phase === "yac" ? !!(c && c.carry && c.carry.screen) : !state.qbRunner && !state.scramble && !(sc.rules && sc.rules.turned);
    const O = state.offense;
    for (let i = 0; i < O.length; i++) {
      const b = O[i];
      const sb = b.screenBlock;
      if (!b.solid || !sb || !sb.released || (b.pos === "OL" && !S.roundLine)) continue;
      if (own) sb.own = b.solid.blind = true;
      else if (sb.own) sb.own = b.solid.blind = false;
    }
  }
  if (state.phase === "live" && S.on && S.letIn[sc.kind] && sc.releasedAt != null && state.t < sc.releasedAt + 0.8) {
    // The line releases outside; the rushers it lets through go by inside.
    const qb = state.qb;
    for (const r of state.rushers) {
      const rs = r.rush;
      if (!rs || rs.phase !== "free" || rs.readsScreen || rs.round == null) continue;
      const o = state.byId[rs.round];
      if (!o || o.pos !== "OL" || !o.screenBlock || !o.screenBlock.released) continue;
      // solid-fight.js counts +1 to the left of his lane to the quarterback.
      const left = -(qb.y - r.y);
      rs.roundSide = left * sc.side > 0 ? -1 : 1;
    }
  }
  if (dt > 0) easeLine(state, dt);
  if (state.phase !== "yac") return;
  const c = state.byId[state.carrier];
  if (!c || !c.carry || !c.carry.screen) return;
  // The carrier keeps the lane he picked. A chaser just getting going, or
  // working round a body, isn't held to the pace he had when a swerve began.
  if (c.solid) c.solid.blind = !c.carry.out;
  const D = state.defense;
  for (let i = 0; i < D.length; i++) {
    const d = D[i];
    if (d.solid) d.solid.blind = d.slipUntil > state.t || d.vx * d.vx + d.vy * d.vy < R.slow * R.slow;
  }
  const O = state.offense;
  for (let i = 0; i < O.length; i++) {
    const b = O[i];
    if (b.pos !== "OL" || b.screenBlock || b.down > 0 || (b.solid && b.solid.tie != null)) continue;
    const r = b.block && b.block.rusherId ? state.byId[b.block.rusherId] : null;
    if (r && r.rush && r.rush.phase === "engaged" && state.t < state.ball.releaseT + 0.7) continue;
    // Left in protection, he pulls up and follows in his own lane once
    // the man in front of him has gone.
    if (b.solid) b.solid.blind = true;
    let pace = R.idle;
    for (let j = 0; j < D.length; j++) {
      const d = D[j];
      const dy = d.y - b.y;
      if (dy > -0.5 && dy < R.idleRoom && Math.abs(d.x - b.x) < 1.3) pace = 0;
    }
    const ex = (pace ? clamp((c.x - b.x) * 0.15, -1.2, 1.2) : 0) - b.vx;
    const ey = pace - b.vy;
    const e = hypot(ex, ey);
    const lim = R.idleRate * dt;
    const k = e > lim ? lim / e : 1;
    b.vx += ex * k;
    b.vy += ey * k;
  }
}

// Adjusts `out` for the pair a, b. True when this settles the pair.
export function screensRule(state, a, b, how, out) {
  const free = out.gap;
  const done = settle(state, a, b, how, out);
  if ((a.pos !== "OL" && b.pos !== "OL") || how !== "play" || !R.on) return done;
  const la = easesBy(a);
  const lb = easesBy(b);
  if ((!la && !lb) || !a.solid || !b.solid || !easing(state)) return done;
  const l = la ? a : b;
  const o = la ? b : a;
  const kind = easeKind(state, l, o);
  if (!kind) return done;
  // They ease past each other themselves (screen-space.js). A touch that
  // still comes moves the lineman only so far.
  const dx = o.x - l.x;
  const dy = o.y - l.y;
  const close = -((o.vx - l.vx) * dx + (o.vy - l.vy) * dy) / (hypot(dx, dy) || 1);
  const mine = tied(state, l) || !!l.screenBlock.engaged;
  let give = kind === 1 ? 1 - (state.phase === "yac" ? R.mateGive : R.manGive) : kind === 2 ? R.lineRush : kind === 5 ? R.lineHeld : R.lineGive;
  if (mine) give = kind === 5 ? 0.5 : 0.2;
  if (close > 0.5) {
    const most = R.lineMost / close;
    // The screen man keeps his line until the catch.
    if (kind === 1) give = state.phase === "yac" ? Math.max(0.4, Math.min(give, most)) : give;
    else if (la && lb) give = clamp(give, 1 - Math.max(0.5, most), Math.max(0.5, most));
    else give = Math.max(0.1, Math.min(give, most));
  }
  out.slip = true;
  out.soft = 0;
  const gap = done ? out.gap : floor(out, free * R.shed);
  return set(out, gap, share(a, l, give), false, "");
}

function settle(state, a, b, how, out) {
  const sc = state.screen;
  if (!R.on || !sc || how !== "play" || state.tackle) return false;
  const t = state.t;
  const post = state.phase === "yac";
  const free = out.gap;
  if (!post && sc.space && (a.id === sc.targetId || b.id === sc.targetId) && !(sc.rules && sc.rules.turned) && !state.qbRunner && !state.scramble) {
    // On his way out the screen man keeps the line the throw is timed to.
    const man = a.id === sc.targetId ? a : b;
    const o = man === a ? b : a;
    if (o === state.qb || o.down > 0 || (o.solid && o.solid.tie != null)) return false;
    return set(out, free, share(a, man, R.manGive), true, out.kind);
  }
  if (a.side === b.side) return sc.space && a.solid && b.solid ? mates(state, a, b, out, free) : false;
  const o = a.side === "O" ? a : b;
  const d = o === a ? b : a;
  const held = d.blockedUntil > t;
  const sb = o.screenBlock;
  if (sc.men && !post) {
    // The pairs a late option throw plans meet as planned.
    const plan = state.phase === "air" ? sc.late : state.throwQueue ? state.throwQueue.late : null;
    if (plan) for (const c of plan.blocks) if (c.by === o.id && c.on === d.id) return set(out, Math.min(free, R.hold), -1, false, "");
  }
  if (held && sb && sb.engaged === d.id) return false;
  if (d.down > 0 || o.down > 0 || o === state.qb) return false;
  if (post && o.id === state.carrier) {
    // Round a held defender he goes himself. One who runs into him may
    // still get an arm on him.
    if (held && o.carry && o.carry.screen) {
      out.slip = true;
      return set(out, Math.min(free, R.close), share(a, o, R.heldGive), false, "");
    }
    return false;
  }
  if (!sb) {
    // A block made in passing by someone escorting the ball.
    if (held && post && !d.heldBy && Math.abs(o.x - d.x) < 1.5 && Math.abs(o.y - d.y) < 1.5) return set(out, Math.min(free, R.hold), -1, false, "");
    return false;
  }
  if (!sb.released) return false;
  const missed = sb.missedAt > t - R.shedFor;
  if (!sc.kind) {
    // On an option the engine keeps no note of whom he is after.
    if (held || sb.engaged || d.pos === "DL" || d.pos === "EDGE") return false;
    return missed ? set(out, free * R.shed, share(a, o, R.shedGive), true, "") : set(out, Math.min(free, R.close), -1, false, "");
  }
  const mine = !!sc.space && !!o.solid && !!d.solid;
  if (!held && !sb.engaged) {
    if (missed && (sb.missed === d.id || sb.after === d.id)) return set(out, mine ? floor(out, free * R.shed) : free * R.shed, share(a, o, R.shedGive), true, "");
    if (sb.after === d.id && !missed) return set(out, Math.min(free, R.close), -1, false, "");
  }
  // Just out of a block with him: the blocker gives way.
  if (mine && o.solid.was != null && o.solid.was === d.solid.was) {
    out.slip = true;
    return set(out, floor(out, free * R.shed), share(a, o, R.shedGive), false, "");
  }
  // A receiver working downfield on a late screen runs into defenders.
  if (!post && sc.rules && sc.rules.turned) return o.pos !== "OL" && !d.rush && !held ? set(out, free, -1, false, "") : false;
  if (!mine) return false;
  if (state.phase === "live" && d.rush && d.rush.phase === "free") return false;
  return set(out, floor(out, free), share(a, o, R.roundGive), true, out.kind);
}

// Teammates in the crowd round a called screen.
function mates(state, a, b, out, free) {
  if (a === state.qb || b === state.qb || a.down > 0 || b.down > 0 || state.qbRunner || state.scramble) return false;
  const A = a.solid;
  const B = b.solid;
  if (A.tie != null && A.tie === B.tie) return false;
  const post = state.phase === "yac";
  const ta = tied(state, a);
  const tb = tied(state, b);
  const c = post ? state.byId[state.carrier] : null;
  if (post && (!c || !c.carry || !c.carry.screen)) return false;
  if (post && (a === c || b === c)) {
    if (c.carry.out) return false;
    const gap = floor(out, free);
    // A free teammate steps out of his lane; past a block he slides by.
    if (c === a ? tb : ta) {
      out.soft = 0.3;
      out.slip = true;
      return set(out, gap, share(a, c, R.tiedGive), false, out.kind);
    }
    set(out, gap, share(a, c, R.mateGive), true, out.kind);
    return style(out, 0.7, 0.1, 0.9, 0.4, 0.8);
  }
  if (!post) {
    // In the pocket only pairs with a screen blocker or the man he holds.
    if (!(a.screenBlock && a.screenBlock.released) && !(b.screenBlock && b.screenBlock.released) && !a.heldBy && !b.heldBy) return false;
    if ((a.rush && a.rush.phase === "free" && !ta) || (b.rush && b.rush.phase === "free" && !tb)) return false;
  }
  const gap = floor(out, free);
  if (ta && tb) {
    out.slip = true;
    return set(out, gap, -1, false, "");
  }
  const chasers = a.side === "D";
  if (ta || tb) {
    set(out, gap, share(a, ta ? b : a, chasers ? R.chaseGive : R.pairGive), true, out.kind);
    return style(out, 0.45, 0.05, 0.6, 0.3, 0.9);
  }
  if (chasers) {
    if (!c) {
      set(out, gap, -1, true, out.kind);
      return true;
    }
    const ga = d2(a, c);
    const gb = d2(b, c);
    const near = R.packNear * R.packNear;
    set(out, gap, share(a, ga <= gb ? a : b, R.packGive), ga > near && gb > near, out.kind);
    return style(out, 0.45, 0, 0.6, 0.3, 1);
  }
  set(out, gap, -1, true, out.kind);
  return style(out, 0.6, 0.08, 0.8, 0.5, 0.6);
}
