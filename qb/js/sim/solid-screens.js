// Pair rules for called and option screens. See solid-rules.js.
//
// A screen blocker and the man he holds (b.screenBlock.engaged, while
// d.blockedUntil lasts) keep a block's distance. A blocker closing on the
// man he is after, and the pairs a late option throw plans, come together
// without steering round each other or losing speed on contact, so blocks
// and the contact the screen rules judge still happen. Everyone else is
// left to the solver's steering.

import { clamp } from "./geom.js";
import { hypot } from "./math.js";

export const SCREENS_RULES = {
  on: true,
  hold: 0.5, // yards a screen blocker and his man keep at least
  close: 0.6, // and while he closes on him
  closeFrom: 5, // yards from which closing counts
  shed: 0.85, // share of the free gap a beaten blocker and his man keep
  shedGive: 0.8, // and the blocker's share of getting by
  shedFor: 0.7,
  manGive: 0.1, // share of a correction the screen man takes from a free blocker before the catch
  carryGive: 0.25, // and after it
  heldGive: 0.3, // share the carrier takes from a held defender
  heldGap: 0.6, // inside the 0.7 yd from which a held man can still grab him
  round: true, // whether blockers and pursuers steer round each other where no block is coming
  roundGive: 0.7, // the blocker's share of that
  idle: 2.5, // yd/s a lineman left in protection follows the play at
  idleRate: 4,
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
const holds = (state, b, d) => !!b.screenBlock && b.screenBlock.engaged === d.id && d.blockedUntil > state.t;
const tied = (state, p) => (p.side === "O" ? !!p.screenBlock && !!p.screenBlock.engaged : p.blockedUntil > state.t) || (!!p.solid && p.solid.tie != null);

// The planned late pairs of an option throw, if any.
function latePairs(state) {
  const sc = state.screen;
  if (!sc.men) return null;
  const plan = state.phase === "air" ? sc.late : state.phase === "live" && state.throwQueue ? state.throwQueue.late : null;
  return plan ? plan.blocks : null;
}

// Whether `b` is going for `d`.
function goingFor(state, b, d) {
  const sb = b.screenBlock;
  if (!sb || sb.engaged || !sb.released || d.blockedUntil > state.t) return false;
  if (d.pos === "DL" || d.pos === "EDGE") return false;
  if (state.screen.kind) return sb.after === d.id && !(sb.missedAt > state.t - 0.6);
  // On an option the engine keeps no note of whom he is after.
  return true;
}

// Once a step, before any pair is looked at.
export function screensStep(state, dt, how) {
  const sc = state.screen;
  if (!R.on || !sc || how !== "play" || !sc.kind || !sc.space || state.phase !== "yac" || state.tackle) return;
  const c = state.byId[state.carrier];
  if (!c || c.side !== "O") return;
  const O = state.offense;
  for (let i = 0; i < O.length; i++) {
    const b = O[i];
    if (b.pos !== "OL" || b.screenBlock || b.down > 0 || (b.solid && b.solid.tie != null)) continue;
    const r = b.block && b.block.rusherId ? state.byId[b.block.rusherId] : null;
    if (r && r.rush && r.rush.phase === "engaged" && state.t < state.ball.releaseT + 0.7) continue;
    // Left in protection, he pulls up and follows in his own lane.
    const ex = clamp((c.x - b.x) * 0.15, -1.2, 1.2) - b.vx;
    const ey = R.idle - b.vy;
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
  if (!R.on || !sc || how === "fit" || how === "carry") return false;
  const free = out.gap;
  const post = state.phase === "yac";
  if (a.side === b.side) {
    if (a.side !== "O" || how !== "play" || state.tackle) return false;
    const id = post ? state.carrier : sc.targetId;
    if (a.id !== id && b.id !== id) return false;
    const man = a.id === id ? a : b;
    const o = man === a ? b : a;
    if (o === state.qb || !o.screenBlock || !o.screenBlock.released || o.down > 0) return false;
    if (post && !(man.carry && man.carry.screen)) return false;
    // A free blocker gets out of the screen man's way. Round a held pair
    // the carrier goes himself.
    if (o.screenBlock.engaged) return post ? set(out, free, share(a, man, 0.5), true, out.kind) : false;
    return set(out, free, share(a, man, post ? R.carryGive : R.manGive), true, out.kind);
  }
  const o = a.side === "O" ? a : b;
  const d = o === a ? b : a;
  if (holds(state, o, d) || (d.heldBy === o.id && d.blockedUntil > state.t)) return set(out, Math.min(free, R.hold), -1, false, "");
  const late = sc.men ? latePairs(state) : null;
  if (late) for (const c of late) if (c.by === o.id && c.on === d.id) return set(out, Math.min(free, R.close), -1, false, "");
  if (how !== "play" || state.tackle || d.down > 0 || o.down > 0 || o === state.qb) return false;
  const held = d.blockedUntil > state.t;
  if (post && o.id === state.carrier) {
    // A held defender may still get an arm on a carrier who runs into him.
    if (held && o.carry && o.carry.screen) return set(out, Math.min(free, R.heldGap), share(a, o, R.heldGive), true, "");
    return false;
  }
  const g = hypot(o.x - d.x, o.y - d.y);
  const sb = o.screenBlock;
  if (!sb) {
    // A block made in passing by someone escorting the ball.
    if (held && post && !d.heldBy && g < 1.5) return set(out, Math.min(free, R.hold), -1, false, "");
    return false;
  }
  if (!sb.released) return false;
  if (g < R.closeFrom && goingFor(state, o, d)) return set(out, Math.min(free, R.close), -1, false, "");
  if (!held && ((sb.missed === d.id && sb.missedAt > state.t - R.shedFor) || (sb.last === d.id && sb.offAt > state.t - R.shedFor))) return set(out, free * R.shed, share(a, o, R.shedGive), true, "");
  if (!sc.kind) return false;
  // A receiver working downfield on a late screen runs into defenders.
  if (!post && sc.rules && sc.rules.turned) return o.pos !== "OL" && !d.rush ? set(out, free, -1, false, "") : false;
  if (!R.round || !sc.space) return false;
  if (o.solid && d.solid && o.solid.was != null && o.solid.was === d.solid.was) return false;
  // Before the throw a rusher coming through keeps his line.
  if (state.phase === "live" && d.rush && d.rush.phase === "free") return set(out, free, share(a, o, 0.85), true, out.kind);
  // Anyone else he isn't going for, he goes round.
  if (tied(state, o) && tied(state, d)) return false;
  return set(out, free, share(a, o, R.roundGive), true, out.kind);
}
