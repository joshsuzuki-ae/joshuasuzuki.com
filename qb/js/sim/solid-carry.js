// Pair rules for ball carriers and those around them. See solid-rules.js.
// Pursuers come straight at the carrier and get well inside tackle range.
// A tackler who misses goes by beside him. Teammates make most of the room
// for the carrier, and among pursuers the one with the best chance keeps
// his line.

import { TRAFFIC, trafficOn, heldUp } from "./carry-lanes.js";

export const CARRY_RULES = {
  on: true,
  chase: 0.5, // yards a pursuer is kept off the carrier (a tackle needs 1.2, an arm from a block 0.7)
  chaseGive: 0.1, // share of that the carrier takes
  held: 0.6, // yards off a defender held in a block
  heldGive: 0.5,
  miss: 0.75, // yards off a tackler who is missing him
  missGive: 0.15,
  mateGive: 0.3, // share the carrier takes against a free teammate
  pairGive: 0.6, // and against a teammate in a block
  leadGive: 0.25, // share the better-placed of two pursuers takes
  close: 3.5, // yards from the carrier inside which pursuers stop steering round bodies
  runGive: 0, // share a back on a called run takes brushing a body
  hunt: 0.8, // share of the free gap the man going for the tackle on a run keeps
  huntGive: 0.1, // share of that he takes against a free man
  huntHeld: 0.35, // and against a pair in a block
};

const R = CARRY_RULES;

const set = (out, gap, give, avoid, kind) => {
  out.gap = gap;
  out.give = give;
  out.avoid = avoid;
  out.kind = kind;
  return true;
};
const share = (a, x, g) => (a === x ? g : 1 - g);
const tied = (p) => !!p.solid && p.solid.tie != null;
const dist = (p, q) => Math.sqrt((p.x - q.x) * (p.x - q.x) + (p.y - q.y) * (p.y - q.y));

// Once a step, before any pair is looked at.
export function carryStep(state, dt, how) {
  if (!R.on) return;
  if (how === "struggle") {
    const c = state.tackle && state.byId[state.tackle.carrier];
    if (c && c.solid && c.carry && c.carry.blinded) {
      c.solid.blind = false;
      c.carry.blinded = false;
    }
    return;
  }
  if (how !== "play" || state.phase !== "yac") return;
  const c = state.byId[state.carrier];
  if (!trafficOn(state, c) || !c.carry.own || !c.solid || c.carry.blinded) return;
  // He finds his own way round bodies (carry-lanes.js).
  c.solid.blind = true;
  c.carry.blinded = true;
}

// Adjusts `out` for the pair a, b. True when this settles the pair.
export function carryRule(state, a, b, how, out) {
  if (!R.on) return false;
  if (how === "carry") return runRule(state, a, b, out);
  if (how !== "play" || state.phase !== "yac" || state.struggle) return false;
  const c = state.byId[state.carrier];
  if (!c || c === state.qb || !c.carry || c.carry.screen || !c.carry.own || !a.solid || !b.solid) return false;
  const t = state.t;
  const has = a === c || b === c;
  if (state.screen && (a.screenBlock || b.screenBlock || a.blockedUntil > t || b.blockedUntil > t)) return false;
  const free = out.gap;

  if (has) {
    const o = a === c ? b : a;
    if (o.side !== c.side) {
      const q = o.chase;
      if (q && (q.roll === 2 || (o.down > 0 && q.by))) return set(out, Math.max(free, R.miss), share(a, c, R.missGive), false, "");
      if (o.down > 0) return set(out, free * 0.8, share(a, c, 0.6), false, "");
      if (heldUp(state, o) || tied(o)) return set(out, Math.min(free, R.held), share(a, c, R.heldGive), false, "");
      return set(out, Math.min(free, R.chase), share(a, c, R.chaseGive), false, "");
    }
    if (o.down > 0) return set(out, free * 0.8, share(a, c, 0.7), false, "");
    // A free teammate steps aside; the carrier has bent round him already.
    if (tied(o)) return set(out, free, share(a, c, R.pairGive), false, null);
    return set(out, free, share(a, c, R.mateGive), true, null);
  }

  // Two pursuers.
  if (a.side === b.side && a.side !== c.side) {
    if (a.down > 0 || b.down > 0 || !a.chase || !b.chase) return false;
    if (tied(a) || tied(b) || a.blockedUntil > t || b.blockedUntil > t) return false;
    const lead = a.chase.rank <= b.chase.rank ? a : b;
    const near = dist(lead, c) < R.close;
    return set(out, free, share(a, lead, R.leadGive), !near, near ? "" : null);
  }

  // A pursuer and one of the carrier's teammates.
  if (a.side !== b.side) {
    const d = a.side === c.side ? b : a;
    const m = d === a ? b : a;
    if (d.down > 0 || m.down > 0 || tied(d) || tied(m)) return false;
    // An escort's block, which has no record.
    if (d.blockedUntil > t) return dist(d, m) < 1.5 ? set(out, Math.min(free, 0.5), -1, false, "") : false;
    if (d.solid && d.solid.was != null && m.solid && d.solid.was === m.solid.was) return false;
    // Escorts on a return go at their man.
    if (c.side !== "O") return set(out, free, share(a, d, 0.4), m.escort !== d.id && TRAFFIC.on && dist(d, c) > R.close, null);
    // Close to the ball a pursuer goes through.
    if (dist(d, c) < R.close) return set(out, free, share(a, d, 0.3), false, null);
  }
  return false;
}

// A called run: carry-lanes.js steers the back and records his contacts.
function runRule(state, a, b, out) {
  const W = state.runWay;
  if (!W || W.over) return false;
  if (a.id !== W.id && b.id !== W.id) {
    // The man going for the tackle, or to miss one, has the right of way.
    const h = a.id === W.tackler || (a.id === W.misser && b.id !== W.tackler) ? a : b.id === W.tackler || b.id === W.misser ? b : null;
    if (!h || !a.solid || !b.solid) return false;
    const o = h === a ? b : a;
    if (o === state.qb || tied(h) || h.down > 0 || o.solid.seek === h.id) return false;
    if (o.solid.was === h.id) return set(out, out.gap * R.hunt, share(a, h, R.huntGive), false, "");
    return set(out, out.gap * R.hunt, share(a, h, tied(o) || o.down > 0 ? R.huntHeld : R.huntGive), false, "");
  }
  const c = a.id === W.id ? a : b;
  const o = c === a ? b : a;
  const free = out.gap;
  if (o === state.qb || !o.solid) return false;
  if (o.id === W.tackler) return set(out, Math.min(free, R.chase), share(a, c, 0), false, "");
  if (o.id === W.misser || (W.move && o.id === W.move.id)) return set(out, free, share(a, c, 0), false, "");
  if (o.down > 0) return set(out, free * 0.8, share(a, c, 0), false, "");
  if (!W.on) return set(out, o.side === c.side ? free : Math.min(free, 0.6), share(a, c, 0), o.side === c.side, o.side === c.side ? null : "");
  if (o.side !== c.side && !tied(o)) return set(out, Math.min(free, 0.6), share(a, c, 0), false, "");
  // Going into the pile, or just knocked off it.
  const hit = o.id === W.into || (W.into && tied(o) && o.solid.tie === W.intoG) || (W.hits && state.t - W.hitT < 0.6);
  return set(out, free, share(a, c, hit ? 0 : R.runGive), false, "");
}
