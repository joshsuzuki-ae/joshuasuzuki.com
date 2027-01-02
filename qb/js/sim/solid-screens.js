// Pair rules for called and option screens. See solid-rules.js.
//
// Held pairs, pairs just out of a block, the carrier among teammates and
// free rushers are left to the solver's defaults. Settled here: the screen
// man keeps his line on the way out, a blocker and the man he is going for
// meet without steering off or losing speed, and blockers go round
// defenders they aren't taking.

import { clamp } from "./geom.js";
import { hypot } from "./math.js";

export const SCREENS_RULES = {
  on: true,
  hold: 0.45, // yards two men in a block the solver doesn't know of keep at least
  close: 0.6, // and while a blocker closes on his man
  shed: 0.85, // share of the free gap kept just after a missed block
  shedGive: 0.8, // and the blocker's share of getting by
  shedFor: 0.7,
  manGive: 0, // share of a correction the screen man takes before the catch
  heldGive: 0.5, // share the carrier takes from a held defender
  roundGive: 0.7, // the blocker's share of that
  slow: 3, // yd/s under which the carrier and chasers leave the steering to others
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

// Once a step, before any pair is looked at.
export function screensStep(state, dt, how) {
  const sc = state.screen;
  if (!R.on || !sc || how !== "play" || !sc.space || state.phase !== "yac" || state.tackle) return;
  const c = state.byId[state.carrier];
  if (!c || !c.carry || !c.carry.screen) return;
  // The carrier or a chaser just getting going, or working round a body,
  // isn't held to the pace he had when a swerve began.
  if (c.solid) c.solid.blind = c.vx * c.vx + c.vy * c.vy < R.slow * R.slow;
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
  if (a.side === b.side) return false;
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
    if (held && o.carry && o.carry.screen) return set(out, Math.min(free, R.close), share(a, o, R.heldGive), true, "");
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
  if (!held && !sb.engaged) {
    if (missed && (sb.missed === d.id || sb.after === d.id)) return set(out, free * R.shed, share(a, o, R.shedGive), true, "");
    if (sb.after === d.id && !missed) return set(out, Math.min(free, R.close), -1, false, "");
  }
  // A receiver working downfield on a late screen runs into defenders.
  if (!post && sc.rules && sc.rules.turned) return o.pos !== "OL" && !d.rush && !held ? set(out, free, -1, false, "") : false;
  if (!sc.space || !o.solid || !d.solid) return false;
  if (o.solid.was != null && o.solid.was === d.solid.was) return false;
  if (state.phase === "live" && d.rush && d.rush.phase === "free") return false;
  return set(out, free, share(a, o, R.roundGive), true, out.kind);
}
