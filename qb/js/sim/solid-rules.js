// Who gives way to whom, and which pairs may come closer than two free
// bodies. solid.js asks these for each pair near each other.

import { coverStep, coverRule } from "./solid-cover.js";
import { backfieldStep, backfieldRule } from "./solid-backfield.js";
import { screensStep, screensRule } from "./solid-screens.js";
import { scrambleStep, scrambleRule } from "./solid-scramble.js";
import { carryStep, carryRule } from "./solid-carry.js";
import { fightStep, fightRule } from "./solid-fight.js";
import { catchStep, catchRule } from "./solid-catch.js";
import { routesStep, routesRule } from "./solid-routes.js";

export const RULES = {
  on: true,
  hold: 0.45, // yards two men in one block or tackle keep at least
  mesh: 0.5, // and the quarterback and back through the exchange
  meshAfter: 0.5, // seconds past the window the exchange still counts
  chase: 0.6, // most yards a chaser is kept off the man with the ball (well inside any tackle's reach)
  chaseGive: 0.15, // share of that the man with the ball takes
  shed: 0.7, // seconds after a block ends that the pair may still brush by close
  shedGap: 0.85, // share of the free gap they keep then
  shedGive: 0.8, // share the beaten blocker takes
  down: 0.8, // share of the free gap kept off a man on the ground
  downGive: 0.85, // share the man on his feet takes
  missGive: 0.2, // and the carrier who just beat him
  snap: 0.5, // seconds the quarterback under center may stand close behind him
  // Who keeps his line where no area rule says.
  ways: true,
  coverGive: 0.2, // share a receiver takes against a coverage defender
  targetGive: 0.1, // and the man the ball is thrown to
  contest: 4, // yards from where the ball comes down inside which nobody steers off the target
  carrierGive: 0.3, // share a carrier takes against a teammate
  qbGive: 0.15, // share the quarterback takes in the pocket
  tied: 2.5, // how much heavier a man in a block counts
  rushGive: 0.15, // share a rusher who has come free takes
  held: 4, // and a man holding the carrier
};

// Fills `out` for the pair a, b and returns it.
//   gap    yards their middles keep apart; 0 leaves the pair alone
//   give   share of any correction `a` takes (0..1); -1 splits it by mass
//   avoid  whether they steer round each other ahead of time
//   kind   bump kind to record, or null to let solid.js choose; "" records none
export const createPair = () => ({ gap: 0, give: -1, avoid: true, kind: null });

export function pairRule(state, a, b, how, out) {
  if (scrambleRule(state, a, b, how, out)) return out;
  if (catchRule(state, a, b, how, out)) return out;
  if (carryRule(state, a, b, how, out)) return out;
  if (screensRule(state, a, b, how, out)) return out;
  if (backfieldRule(state, a, b, how, out)) return out;
  if (fightRule(state, a, b, how, out)) return out;
  if (coverRule(state, a, b, how, out)) return out;
  if (routesRule(state, a, b, how, out)) return out;
  if (RULES.on) defaultRule(state, a, b, how, out);
  return out;
}

// The man with the ball in his hands, or null.
export function ballMan(state) {
  if (state.tackle) return state.byId[state.tackle.carrier] || null;
  if (state.phase === "yac") return state.carrier != null ? state.byId[state.carrier] || null : null;
  if (state.phase === "live" && state.ball && state.ball.state === "held") return state.qb || null;
  return null;
}

// Whether `p` is running with the ball.
export function isCarrier(state, p) {
  if (state.phase === "yac") return p.id === state.carrier;
  return !!state.qbRunner && p === state.qb && state.phase === "live";
}

// Roles noted on p.solid each step.
export const ROLE = { free: 0, ball: 1, held: 2, joins: 3, target: 4, rail: 5 };

// Notes on each man's p.solid whom he is tied to and what part he plays.
export function noteTies(state, how) {
  const t = state.t;
  const O = state.offense;
  const D = state.defense;
  const byId = state.byId;
  for (let i = 0; i < O.length; i++) clear(O[i].solid);
  for (let i = 0; i < D.length; i++) clear(D[i].solid);
  const B = state.blocks;
  if (B) {
    for (let i = B.length - 1; i >= 0; i--) {
      const r = B[i];
      const open = r.t1 == null || r.t1 > t;
      if (!open && t - r.t1 > RULES.shed) continue;
      const x = byId[r.by];
      const y = byId[r.on];
      if (!x || !y || !x.solid || !y.solid) continue;
      if (open) {
        x.solid.tie = y.solid.tie = r.on;
      } else if (x.solid.was === null) {
        x.solid.was = r.on;
        if (y.solid.was === null) y.solid.was = r.on;
      }
    }
  }
  // Blocks kept without a record.
  for (let i = 0; i < O.length; i++) {
    const sb = O[i].screenBlock;
    if (!sb || !sb.engaged || O[i].solid.tie !== null) continue;
    const y = byId[sb.engaged];
    if (y && y.solid && y.blockedUntil > t) O[i].solid.tie = y.solid.tie = y.id;
  }
  const fit = state.runFit;
  if (fit && fit.men) {
    for (let i = 0; i < fit.men.length; i++) {
      const m = fit.men[i];
      const x = byId[m.id];
      if (x && x.solid && m.rec < 0 && m.on != null) x.solid.seek = m.on;
    }
  } else if (state.phase === "live") {
    for (let i = 0; i < D.length; i++) {
      const rs = D[i].rush;
      if (rs && rs.phase === "approach" && rs.blockerId != null) D[i].solid.seek = rs.blockerId;
    }
  }
  const T = state.tackle;
  if (T) {
    const c = byId[T.carrier];
    if (c && c.solid) c.solid.role = ROLE.ball;
    const S = state.struggle;
    if (S && S.joiners) for (const id of S.joiners) mark(byId[id], ROLE.joins);
    mark(byId[T.by], ROLE.held);
    if (T.helpers) for (const h of T.helpers) mark(byId[h.id], ROLE.held);
    if (S && S.holds) for (const h of S.holds) mark(byId[h.id], ROLE.held);
    return;
  }
  const c = ballMan(state);
  if (c && c.solid) c.solid.role = ROLE.ball;
  if (state.phase === "air" && state.ball && state.ball.targetId != null && !state.ball.throwaway) mark(byId[state.ball.targetId], ROLE.target);
  // Men moved straight along a planned path.
  const m = state.mesh;
  if (how === "fit" || (state.phase === "live" && m && m.given === null && m.at != null && t <= m.at + 0.05)) {
    mark(byId[m && m.rb], ROLE.rail);
    if (how === "fit") mark(state.qb, ROLE.rail);
  } else if (how === "play" && state.phase === "live" && state.dropPlan && !state.qbSet && !state.qbRunner && state.qb.solid) state.qb.solid.role = ROLE.rail;
  const F = state.playAction;
  if (F && F.path !== undefined && F.off === null && t < F.out && (state.phase === "live" || state.phase === "air")) mark(byId[F.rb], ROLE.rail);
}
function clear(s) {
  if (!s) return;
  s.tie = null;
  s.was = null;
  s.seek = null;
  s.role = 0;
}
function mark(p, role) {
  if (p && p.solid) p.solid.role = role;
}

const set = (out, gap, give, avoid, kind) => {
  out.gap = gap;
  out.give = give;
  out.avoid = avoid;
  out.kind = kind;
  return true;
};
// `g` is the share `x` takes, whichever of a and b he is.
const share = (a, x, g) => (a === x ? g : 1 - g);
const loose = (p) => !!p.rush && p.rush.phase === "free" && p.solid.tie === null;
const isBlocker = (p) => p.pos === "OL" || p.status === "blocking" || !!p.screenBlock;

// Defaults for pairs no area rule settles. True when one applied.
export function defaultRule(state, a, b, how, out) {
  const A = a.solid;
  const B = b.solid;
  if (!A || !B) return false;
  const t = state.t;
  const opp = a.side !== b.side;
  const free = out.gap;

  // In the tackle.
  if (state.tackle) {
    const ra = A.role;
    const rb = B.role;
    if (ra === ROLE.ball || rb === ROLE.ball) {
      const c = ra === ROLE.ball ? a : b;
      const o = c === a ? B.role : ra;
      if (o === ROLE.held || o === ROLE.joins) return set(out, Math.min(free, RULES.hold), share(a, c, 0), false, "");
      return set(out, free, share(a, c, 0), true, opp ? "" : out.kind);
    }
    const ha = ra === ROLE.held || ra === ROLE.joins;
    const hb = rb === ROLE.held || rb === ROLE.joins;
    if (ha && hb) return set(out, Math.min(free, RULES.hold), ra === rb ? -1 : ra === ROLE.held ? 0.2 : 0.8, false, "");
  }

  // In one block, or just out of one.
  if (A.tie !== null && A.tie === B.tie) return set(out, Math.min(free, RULES.hold), -1, false, "");
  if (opp) {
    const d = a.side === "D" ? a : b;
    const o = d === a ? b : a;
    if (d.heldBy === o.id && d.blockedUntil > t) return set(out, Math.min(free, RULES.hold), -1, false, "");
    if (A.was !== null && A.was === B.was) return set(out, free * RULES.shedGap, share(a, o, RULES.shedGive), true, "");
  }

  // The exchange.
  const m = state.mesh;
  if (!opp && m && (a === state.qb || b === state.qb)) {
    const r = a === state.qb ? b : a;
    if (r.id === m.rb && (t < m.t1 + RULES.meshAfter || (m.given === null && state.phase === "live"))) return set(out, Math.min(free, RULES.mesh), -1, false, "");
  }

  const c = ballMan(state);
  const has = c === a || c === b;
  const o = c === a ? b : a;

  // On the ground.
  const da = a.down > 0;
  const db = b.down > 0;
  if (da || db) {
    const gap = free * RULES.down;
    if (da && db) return set(out, gap, -1, false, "");
    const up = da ? b : a;
    const low = da ? a : b;
    if (up === c && opp) return set(out, Math.min(gap, RULES.chase), share(a, up, how === "carry" ? 0 : RULES.missGive), false, "");
    if (how === "carry" && up === c) return set(out, gap, share(a, up, 0), false, out.kind);
    // A beaten blocker only staggers.
    if (low.side === "O" && opp && low.block) return set(out, gap, share(a, up, 0.3), true, "");
    return set(out, gap, share(a, up, RULES.downGive), true, out.kind);
  }

  // Closing on the man with the ball.
  if (has && opp) {
    const tied = o.solid.tie !== null || o.blockedUntil > t;
    if (how === "carry") return set(out, Math.min(free, RULES.chase), share(a, c, 0), false, "");
    if (c === state.qb && !state.qbRunner) {
      // A rusher, or anyone once he has left his spot.
      if (o.rush || state.scramble || state.steered || (state.free && state.free.ride == null && state.qbSet && state.moveInput)) return set(out, Math.min(free, RULES.chase), share(a, c, tied ? 0.5 : RULES.chaseGive), false, "");
    } else return set(out, Math.min(free, RULES.chase), share(a, c, tied ? 0.6 : RULES.chaseGive), false, "");
  }

  // Going to make a block.
  if (opp && (A.seek === b.id || B.seek === a.id)) return set(out, free, -1, false, "");

  if (!RULES.ways) return false;

  // Under center at the snap.
  if (!opp && t < RULES.snap && (a === state.qb || b === state.qb) && state.clock && state.clock.kind === "center") return set(out, Math.min(free, RULES.hold), share(a, state.qb, 0), false, "");

  if (how === "carry" && has) return set(out, free, share(a, c, 0), true, out.kind);
  if (A.role === ROLE.rail || B.role === ROLE.rail) {
    if (A.role === B.role) return set(out, free, -1, false, out.kind);
    return set(out, free, A.role === ROLE.rail ? 0 : 1, true, out.kind);
  }
  if (has) {
    if (isCarrier(state, c)) return set(out, free, share(a, c, o.solid.tie !== null ? 0.5 : RULES.carrierGive), true, out.kind);
    if (!opp) return set(out, free, share(a, c, RULES.qbGive), true, out.kind);
  }
  // A rusher through on the quarterback keeps coming; others make room.
  if (state.phase === "live" && !state.runFit && !state.tackle) {
    const fa = loose(a);
    const fb = loose(b);
    if (fa !== fb && !has) {
      const r = fa ? a : b;
      const q = fa ? b : a;
      if (q.solid.tie !== null) return set(out, free * RULES.shedGap, share(a, r, RULES.rushGive), false, out.kind);
      return set(out, free, share(a, r, RULES.rushGive), true, out.kind);
    }
  }
  if (A.role === ROLE.target || B.role === ROLE.target) {
    const r = A.role === ROLE.target ? a : b;
    const q = r === a ? b : a;
    const at = state.ball.target;
    const near = at && (at.x - r.x) * (at.x - r.x) + (at.y - r.y) * (at.y - r.y) < RULES.contest * RULES.contest;
    return set(out, free, share(a, r, RULES.targetGive), !(near && opp), out.kind);
  }
  if (opp) {
    const d = a.side === "D" ? a : b;
    const r = d === a ? b : a;
    // Blockers and escorts go at defenders.
    if (state.runFit || isBlocker(r) || state.phase === "yac" || state.qbRunner) {
      if (state.tackle) return false;
      return set(out, free, -1, false, out.kind);
    }
    if (!d.rush && (state.phase === "live" || state.phase === "air")) {
      const cut = d.ai && d.ai.cut;
      if ((cut && cut.targetId === r.id && !cut.collided) || (r.contact && r.contact.by === d.id)) return set(out, free, share(a, r, 0.4), false, "jam");
      return set(out, free, share(a, r, RULES.coverGive), true, out.kind);
    }
  }
  return false;
}

// How firmly a man holds his ground, as a multiple of his mass.
export function firmness(state, p) {
  const s = p.solid;
  if (s.role === ROLE.held) return RULES.held;
  if (s.tie !== null) return RULES.tied;
  return 1;
}

// Once a step before pairs are looked at, to note who is tied to whom.
export function rulesStep(state, dt, how) {
  coverStep(state, dt, how);
  backfieldStep(state, dt, how);
  screensStep(state, dt, how);
  scrambleStep(state, dt, how);
  carryStep(state, dt, how);
  fightStep(state, dt, how);
  catchStep(state, dt, how);
  routesStep(state, dt, how);
}
