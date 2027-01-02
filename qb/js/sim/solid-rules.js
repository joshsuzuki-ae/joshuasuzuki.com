// Who gives way to whom, and which pairs may come closer than two free
// bodies. solid.js asks these for each pair near each other.

import { coverStep, coverRule } from "./solid-cover.js";
import { backfieldStep, backfieldRule } from "./solid-backfield.js";
import { screensStep, screensRule, SCREENS_RULES } from "./solid-screens.js";
import { scrambleStep, scrambleRule } from "./solid-scramble.js";
import { carryStep, carryRule } from "./solid-carry.js";
import { fightStep, fightRule } from "./solid-fight.js";
import { catchStep, catchRule } from "./solid-catch.js";
import { SPACE, atCatch, JOB } from "./cover-space.js";
import { shaped } from "./pocket.js";
import { GIVE } from "./route-run.js";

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
  downGive: 0.85, // and the share the man on his feet takes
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
  // The pocket.
  trench: 0.85, // share of the free gap two men of the line keep (pocket.js spaces them)
  trenchSoft: 0, // how hard they meet
  // A man releasing through the backfield and the line.
  release: 0.85, // share of the free gap he keeps off linemen and rushers
  releaseGive: 0.6, // share he takes off a pair in a block
  releaseLook: 0.5, // seconds ahead he steers
  releaseRoom: 0.02, // yards of daylight he aims for
  releaseLong: 0.6, // seconds a detour lasts at most
  releaseSoft: 0.3,
  releaseDeep: 3, // yards past the line where that ends
  // Route runners further out.
  routeLook: 0.7,
  routeRoom: 0.1,
  routeLong: 0.9,
  routeSoft: 0.6,
  // After the catch or the handoff.
  packGap: 0.9, // share of the free gap two chasers keep
  packLook: 0.45,
  packRoom: 0,
  packLong: 0.6,
  packSoft: 0.3,
  packNear: 4, // yards from the carrier inside which chasers don't steer round each other
  packGive: 0.25, // share the chaser nearer the ball takes
  roundGive: 0.6, // share a chaser takes going round a pair in a block
  hunterGive: 0.1, // share the man due to make the tackle in a run's film takes
  defer: true, // leave steering to parts that already do their own
};

// Fills `out` for the pair a, b and returns it.
//   gap    yards their middles keep apart; 0 leaves the pair alone
//   give   share of any correction `a` takes (0..1); -1 splits it by mass
//   avoid  whether they steer round each other ahead of time
//   kind   bump kind to record, or null to let solid.js choose; "" records none
// The rest are optional; -1 leaves each to solid.js.
//   soft   0..1 share of bounce, friction, speed loss and knock (0 with kind "", else 1)
//   slip   whether a man held up slides round the other (false with kind "", else true)
//   free   whether a man pinned against the other may work free (true unless they hold each other)
//   look   seconds ahead they see each other coming
//   room   yards of daylight they aim for beyond `gap`
//   long   seconds a detour lasts at most
//   keep   0..1 share of his pace a man keeps while bending round
export const createPair = () => ({ gap: 0, give: -1, avoid: true, kind: null, soft: -1, slip: -1, free: -1, look: -1, room: -1, long: -1, keep: -1 });

export function clearPair(out, gap) {
  out.gap = gap;
  out.give = -1;
  out.avoid = true;
  out.kind = null;
  out.soft = out.slip = out.free = out.look = out.room = out.long = out.keep = -1;
  return out;
}

export function pairRule(state, a, b, how, out) {
  if (scrambleRule(state, a, b, how, out)) return out;
  if (catchRule(state, a, b, how, out) || carryRule(state, a, b, how, out) || screensRule(state, a, b, how, out) ||
    backfieldRule(state, a, b, how, out) || fightRule(state, a, b, how, out) || coverRule(state, a, b, how, out)) {
    if (RULES.on && RULES.defer && out.avoid) defer(state, a, b, how, out);
    return out;
  }
  if (RULES.on) {
    defaultRule(state, a, b, how, out);
    if (RULES.defer && out.avoid) defer(state, a, b, how, out);
  }
  return out;
}

// ------------------------------------------------------------ others' steering

const running = (r) => r.status === "route" || r.status === "settled";

// Whether cover-space.js is stepping `d` round bodies now.
function spaced(state, d) {
  const R = d.legs && d.legs.room;
  if (!R || R.t !== state.t || d.rush || d.down > 0) return false;
  if (!SPACE.on || !SPACE.room.on || state.drop.run || state.screen || state.scramble || state.qbRunner || state.tucked) return false;
  if (state.phase !== "live" && state.phase !== "air") return false;
  return R.job !== JOB.cut && !(state.phase === "air" && (!state.ball.target || atCatch(state, d)));
}

// Whether solid-screens.js is bending `p` round bodies now.
function screenSteers(state, p, man) {
  if (p === man || p === state.qb || p.down > 0) return false;
  const post = state.phase === "yac";
  if (p.side === "O") {
    const sb = p.screenBlock;
    if (sb) return !!sb.released && !sb.engaged && !(p.pos !== "OL" && state.t < 0.3);
    return post;
  }
  if (!post || p.blockedUntil > state.t) return false;
  const d2 = (p.x - man.x) * (p.x - man.x) + (p.y - man.y) * (p.y - man.y);
  const from = SCREENS_RULES.chaseFrom || 3;
  return d2 >= from * from && d2 <= 256;
}

// No second swerve where another part already steers one of them.
function defer(state, a, b, how, out) {
  if (how !== "play") return;
  const sc = state.screen;
  if (sc) {
    if (!SCREENS_RULES.on || !SCREENS_RULES.steer || !sc.space || state.qbRunner || state.scramble) return;
    const post = state.phase === "yac";
    if (!post && sc.rules && sc.rules.turned) return;
    const man = state.byId[post ? state.carrier : sc.targetId];
    if (man && man.side === "O" && (screenSteers(state, a, man) || screenSteers(state, b, man))) out.avoid = false;
    return;
  }
  if (a.side === "D" && spaced(state, a) && (b.side === "D" ? !b.rush && !!b.legs : running(b))) out.avoid = false;
  else if (b.side === "D" && spaced(state, b) && (a.side === "D" ? !a.rush && !!a.legs : running(a))) out.avoid = false;
}

// ------------------------------------------------------------ who is who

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
// Returns true when anything about anyone changed.
export function noteTies(state, how) {
  const t = state.t;
  const O = state.offense;
  const D = state.defense;
  const byId = state.byId;
  const N = state.solidNow;
  const sig = N && N.sig;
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
  if (state.screen) {
    for (let i = 0; i < O.length; i++) {
      const sb = O[i].screenBlock;
      if (!sb || !sb.engaged || O[i].solid.tie !== null) continue;
      const y = byId[sb.engaged];
      if (y && y.solid && y.blockedUntil > t) O[i].solid.tie = y.solid.tie = y.id;
    }
  }
  const fit = state.runFit;
  if (fit && fit.men) {
    for (let i = 0; i < fit.men.length; i++) {
      const m = fit.men[i];
      if (m.rec < 0 && m.on != null) {
        const x = byId[m.id];
        if (x && x.solid) x.solid.seek = m.on;
      }
    }
  } else if (state.phase === "live") {
    for (let i = 0; i < D.length; i++) {
      const rs = D[i].rush;
      if (rs && rs.phase === "approach" && rs.blockerId != null) D[i].solid.seek = rs.blockerId;
    }
  }
  roles(state, how, t);
  if (!sig) return true;
  // Whoever changed has his pairs' rules asked again.
  let any = false;
  const n = O.length;
  for (let i = 0; i < n + D.length; i++) {
    const p = i < n ? O[i] : D[i - n];
    const s = p.solid;
    if (!s) continue;
    let k = s.role;
    if (s.tie !== null) k += 8 + 64 * (byId[s.tie] ? byId[s.tie].solid.i : 0);
    else if (s.was !== null) k += 16;
    if (s.seek !== null) k += 32;
    if (p.down > 0) k += 4096;
    if (p.blockedUntil > t) k += 8192;
    if (p.rush && p.rush.phase === "free") k += 16384;
    if (s.blind || s.fixed) k += 32768;
    if (sig[i] !== k) {
      sig[i] = k;
      N.moved[i] = N.n + 1;
      any = true;
    }
  }
  return any;
}

function roles(state, how, t) {
  const byId = state.byId;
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
const rushing = (p) => !!p.rush && p.rush.phase !== "dropped";
const loose = (p) => !!p.rush && p.rush.phase === "free" && p.solid.tie === null;
const isBlocker = (p) => p.pos === "OL" || p.status === "blocking" || !!p.screenBlock;
// A man whose work is in the pocket.
const trench = (p) => p.pos === "OL" || rushing(p) || (p.side === "O" && p.status === "blocking" && !!p.block) || p.solid.tie !== null;
const d2 = (a, b) => (a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y);

function style(out, look, room, long, soft, keep) {
  out.look = look;
  out.room = room;
  out.long = long;
  out.soft = soft;
  out.keep = keep;
  out.slip = true;
  return true;
}

// Whether the two mean to be together: a block, a tackle, the exchange.
export function bound(state, a, b, how) {
  const A = a.solid;
  const B = b.solid;
  if (A.tie !== null && A.tie === B.tie) return true;
  if (A.role === ROLE.held || B.role === ROLE.held || A.role === ROLE.joins || B.role === ROLE.joins) return true;
  if (a.side !== b.side) {
    if (A.role === ROLE.ball || B.role === ROLE.ball) return true;
    if (A.seek === b.id || B.seek === a.id) return true;
    if (A.role === ROLE.target || B.role === ROLE.target) return true;
    const d = a.side === "D" ? a : b;
    const o = d === a ? b : a;
    if (d.blockedUntil > state.t && (d.heldBy === o.id || (o.screenBlock && o.screenBlock.engaged === d.id))) return true;
    if (o.screenBlock && o.screenBlock.after === d.id) return true;
    if (o.contact && o.contact.by === d.id) return true;
    // A blocker squaring up to his man, unless that man is already by.
    if (o.screenBlock && !o.screenBlock.engaged && state.screen && !state.screen.kind) return true;
    return false;
  }
  if (state.tackle && (A.role === ROLE.ball || B.role === ROLE.ball)) return true;
  const m = state.mesh;
  if (m && (a === state.qb || b === state.qb) && (a.id === m.rb || b.id === m.rb) && (state.t < m.t1 + RULES.meshAfter || m.given === null)) return true;
  return how === "carry" && (A.role === ROLE.ball || B.role === ROLE.ball);
}

// Where `p` means to go, as a point in `out`; false when he has nowhere
// in particular to be.
export function goalOf(state, p, how, out) {
  if (p.down > 0 || state.tackle || how === "fit") return false;
  const s = p.solid;
  if (s.tie !== null || p.blockedUntil > state.t || s.role === ROLE.rail) return false;
  const c = ballMan(state);
  if (state.phase === "yac" || state.qbRunner) {
    if (!c) return false;
    if (p === c) {
      if (how === "carry") return false;
      out.x = p.x;
      out.y = p.y + 8 * ((p.carry && p.carry.dir) || (p.side === "O" ? 1 : -1));
      return true;
    }
    if (p.side === c.side || p.pos === "OL" || p.pos === "QB") return false;
    if (d2(p, c) < 6) return false;
    out.x = c.x;
    out.y = c.y;
    return true;
  }
  if (p.side === "D") {
    if (!loose(p) || state.phase !== "live" || state.scramble || state.runFit) return false;
    out.x = state.qb.x;
    out.y = state.qb.y;
    return true;
  }
  const r = p.route;
  if (p.status !== "route" || !r || !r.pts || !r.pts.length || p.screenBlock || r.stalk || r.block || state.scramble) return false;
  if (state.t < (p.startAt || 0) + (r.delay || 0) + 0.3) return false;
  if (s.role === ROLE.target && state.ball.target) {
    out.x = state.ball.target.x;
    out.y = state.ball.target.y;
    return d2(p, out) > 4;
  }
  const run = r.run;
  const L = run && !run.left && run.legs ? run.legs[run.k] : null;
  const w = L ? null : r.pts[r.idx || 0];
  if (!L && !w) return false;
  out.x = L ? L.bx : w.x;
  out.y = L ? L.by : w.y;
  if (d2(p, out) < 2.5) {
    const e = r.pts[r.pts.length - 1];
    if (d2(p, e) < 9) return false;
    const N = L && run.legs[run.k + 1];
    if (N) {
      out.x = N.bx;
      out.y = N.by;
    } else {
      out.x = e.x;
      out.y = e.y;
    }
  }
  return true;
}

// Whether his own mover brings him back to his line.
export function homes(p) {
  const run = p.route && p.route.run;
  return !!run && !run.left && !!run.seen && GIVE.on && p.status === "route";
}

// A detour he chose himself is no shove: his route takes it in as his own.
export function ownStep(state, p, dvx, dvy) {
  const run = p.route && p.route.run;
  const m = run && !run.left ? run.seen : null;
  if (!m || m.t !== state.t) return;
  m.vx += dvx;
  m.vy += dvy;
}

// Defaults for pairs no area rule settles. True when one applied.
export function defaultRule(state, a, b, how, out) {
  const A = a.solid;
  const B = b.solid;
  if (!A || !B) return false;
  const t = state.t;
  const opp = a.side !== b.side;
  const free = out.gap;
  const R = RULES;

  // In the tackle.
  if (state.tackle) {
    const ra = A.role;
    const rb = B.role;
    if (ra === ROLE.ball || rb === ROLE.ball) {
      const c = ra === ROLE.ball ? a : b;
      const o = c === a ? B.role : ra;
      if (o === ROLE.held || o === ROLE.joins) return set(out, Math.min(free, R.hold), share(a, c, 0), false, "");
      return set(out, free, share(a, c, 0), !opp, opp ? "" : out.kind);
    }
    const ha = ra === ROLE.held || ra === ROLE.joins;
    const hb = rb === ROLE.held || rb === ROLE.joins;
    if (ha && hb) return set(out, Math.min(free, R.hold), ra === rb ? -1 : ra === ROLE.held ? 0.2 : 0.8, false, "");
    if (ha !== hb) {
      // Coming in to join, or standing by.
      out.free = true;
      out.slip = true;
      return set(out, Math.min(free, R.chase), share(a, ha ? a : b, ra === ROLE.held || rb === ROLE.held ? 0.2 : 0.3), false, "");
    }
  }

  // In one block, or just out of one.
  if (A.tie !== null && A.tie === B.tie) return set(out, Math.min(free, R.hold), -1, false, "");
  if (opp) {
    const d = a.side === "D" ? a : b;
    const o = d === a ? b : a;
    if (d.heldBy === o.id && d.blockedUntil > t) return set(out, Math.min(free, R.hold), -1, false, "");
    if (A.was !== null && A.was === B.was) {
      out.slip = true;
      return set(out, free * R.shedGap, share(a, o, R.shedGive), false, "");
    }
  }

  // The exchange.
  const m = state.mesh;
  if (!opp && m && (a === state.qb || b === state.qb)) {
    const r = a === state.qb ? b : a;
    if (r.id === m.rb && (t < m.t1 + R.meshAfter || (m.given === null && state.phase === "live"))) return set(out, Math.min(free, R.mesh), -1, false, "");
  }

  const c = ballMan(state);
  const has = c === a || c === b;
  const o = c === a ? b : a;

  // On the ground.
  const da = a.down > 0;
  const db = b.down > 0;
  if (da || db) {
    const gap = free * R.down;
    if (da && db) return set(out, gap, -1, false, "");
    const up = da ? b : a;
    const low = da ? a : b;
    if (up === c && opp) return set(out, Math.min(gap, R.chase), share(a, up, how === "carry" ? 0 : R.missGive), false, "");
    if (how === "carry" && up === c) return set(out, gap, share(a, up, 0), false, "");
    // A beaten blocker only staggers.
    if (low.side === "O" && opp && low.block) {
      out.slip = true;
      return set(out, gap, share(a, up, 0.2), false, "");
    }
    set(out, gap, share(a, up, R.downGive), true, out.kind);
    return style(out, 0.6, 0.05, 0.8, 0.4, 0.7);
  }

  // Closing on the man with the ball.
  if (has && opp) {
    const tied = o.solid.tie !== null || o.blockedUntil > t;
    if (how === "carry") return set(out, Math.min(free, R.chase), share(a, c, 0), false, "");
    if (c === state.qb && !state.qbRunner) {
      // A rusher, or anyone once he has left his spot.
      if (o.rush || state.scramble || state.steered || (state.free && state.free.ride == null && state.qbSet && state.moveInput)) return set(out, Math.min(free, R.chase), share(a, c, tied ? 0.5 : R.chaseGive), false, "");
    } else return set(out, Math.min(free, R.chase), share(a, c, tied ? 0.6 : R.chaseGive), false, "");
  }

  // Going to make a block.
  if (opp && (A.seek === b.id || B.seek === a.id)) return set(out, free, -1, false, "");

  if (!R.ways) return false;

  // Under center at the snap.
  if (!opp && t < R.snap && (a === state.qb || b === state.qb) && state.clock && state.clock.kind === "center") return set(out, Math.min(free, R.hold), share(a, state.qb, 0), false, "");

  if (how === "carry") return inFilm(state, a, b, c, has, o, out);

  if (A.role === ROLE.rail || B.role === ROLE.rail) {
    if (A.role === B.role) return set(out, free, -1, false, out.kind);
    const q = A.role === ROLE.rail ? b : a;
    // A rusher on his way in keeps it.
    if (rushing(q) && state.phase === "live") return set(out, free * R.trench, A.role === ROLE.rail ? 0 : 1, false, "");
    set(out, free, A.role === ROLE.rail ? 0 : 1, true, out.kind);
    return style(out, R.releaseLook, R.releaseRoom, R.releaseLong, R.releaseSoft, 0.8);
  }
  if (has) {
    if (isCarrier(state, c)) {
      set(out, free, share(a, c, o.solid.tie !== null ? 0.6 : R.carrierGive), true, out.kind);
      return style(out, 0.7, 0.1, 0.9, 0.8, 0.6);
    }
    if (!opp) {
      set(out, free, share(a, c, R.qbGive), !trench(o), out.kind);
      return style(out, R.releaseLook, 0.05, R.releaseLong, R.releaseSoft, 0.8);
    }
  }

  if (state.tackle) {
    set(out, free, -1, !opp, out.kind);
    return style(out, 0.6, 0.1, 0.8, 0.4, 0.5);
  }
  if (state.phase === "yac" || state.qbRunner) return inChase(state, a, b, c, opp, out);
  if (state.runFit) {
    set(out, free, -1, !opp, out.kind);
    return style(out, 0.5, 0.05, 0.7, 0.5, 0.6);
  }
  return inPass(state, a, b, opp, out);
}

// A run's film: carry-lanes.js steers the carrier and records his bumps.
function inFilm(state, a, b, c, has, o, out) {
  const R = RULES;
  const free = out.gap;
  const W = state.runWay;
  if (has) {
    if (W && W.on && !W.over && W.id === c.id) return set(out, free, share(a, c, 0), false, "");
    return set(out, free, share(a, c, 0), true, out.kind);
  }
  const fit = state.runFit;
  const hunter = fit && fit.tackler;
  const ha = hunter != null && a.id === hunter && a.solid.tie === null;
  const hb = hunter != null && b.id === hunter && b.solid.tie === null;
  if (ha || hb) {
    // The man due to make the tackle gets through.
    out.slip = true;
    return set(out, free * R.shedGap, share(a, ha ? a : b, R.hunterGive), false, "");
  }
  const opp = a.side !== b.side;
  set(out, free, -1, !opp, out.kind);
  return style(out, R.packLook, R.packRoom, R.packLong, 0.5, 0.8);
}

function inChase(state, a, b, c, opp, out) {
  const R = RULES;
  const free = out.gap;
  const ta = a.solid.tie !== null || a.blockedUntil > state.t;
  const tb = b.solid.tie !== null || b.blockedUntil > state.t;
  if (!c) return false;
  const chasers = a.side !== c.side && b.side !== c.side;
  if (ta && tb) {
    out.slip = true;
    return set(out, free * R.trench, -1, false, "");
  }
  if (ta || tb) {
    const f = ta ? b : a;
    const chaser = f.side !== c.side;
    set(out, free * R.packGap, share(a, f, chaser ? R.roundGive : 0.8), true, out.kind);
    return style(out, R.packLook, R.packRoom, R.packLong, R.packSoft, 0.9);
  }
  if (opp) {
    // Blockers and escorts go at defenders.
    set(out, free, -1, false, out.kind);
    return style(out, -1, -1, -1, 0.7, 0.5);
  }
  if (chasers) {
    const ga = d2(a, c);
    const gb = d2(b, c);
    const near = R.packNear * R.packNear;
    const first = ga <= gb ? a : b;
    set(out, free * R.packGap, share(a, first, R.packGive), ga > near && gb > near, out.kind);
    return style(out, R.packLook, R.packRoom, R.packLong, R.packSoft, 1);
  }
  set(out, free, -1, true, out.kind);
  return style(out, 0.6, 0.08, 0.8, 0.5, 0.6);
}

function inPass(state, a, b, opp, out) {
  const R = RULES;
  const free = out.gap;
  const live = state.phase === "live";
  const ta = trench(a);
  const tb = trench(b);

  // The pocket spaces its own men.
  if (ta && tb) {
    const fa = live && loose(a);
    const fb = live && loose(b);
    let give = -1;
    if (fa !== fb) give = share(a, fa ? a : b, R.rushGive);
    else if (live && (a.solid.seek !== null) !== (b.solid.seek !== null)) give = share(a, a.solid.seek !== null ? a : b, 0.25);
    set(out, free * R.trench, give, false, R.trenchSoft > 0 ? out.kind : "");
    out.soft = R.trenchSoft;
    out.slip = fa || fb || !shaped(state);
    return true;
  }

  // After the throw pocket.js takes rushers and blockers round the passer.
  if (!live && (a === state.qb || b === state.qb)) {
    const q = a === state.qb ? b : a;
    const k = q.rush || (q.block && q.block.by !== undefined ? q.block : null);
    const own = !!k && k.by !== undefined && state.phase === "air" && shaped(state) && q.solid.tie === null;
    set(out, free, share(a, state.qb, 0.1), !own, out.kind);
    return style(out, 0.6, 0.08, 0.8, 0.4, 0.5);
  }

  if (a.solid.role === ROLE.target || b.solid.role === ROLE.target) {
    const r = a.solid.role === ROLE.target ? a : b;
    const q = r === a ? b : a;
    const at = state.ball.target;
    const near = at && d2(at, r) < R.contest * R.contest;
    set(out, free, share(a, r, R.targetGive), !(near && opp), out.kind);
    return style(out, R.routeLook, R.routeRoom, R.routeLong, 0.3, 0.8);
  }

  // A rusher through on the quarterback keeps coming; others make room.
  if (live && (loose(a) || loose(b))) {
    const r = loose(a) ? a : b;
    set(out, free * R.shedGap, share(a, r, R.rushGive), true, out.kind);
    return style(out, R.releaseLook, R.releaseRoom, R.releaseLong, R.releaseSoft, 0.8);
  }

  // Releasing past the line.
  if (ta !== tb) {
    const r = ta ? b : a;
    const q = ta ? a : b;
    if (opp && live && rushing(q) && isBlocker(r)) return set(out, free, -1, false, out.kind);
    const give = q.solid.tie !== null ? R.releaseGive : q.solid.seek !== null ? 0.8 : 0.5;
    if (r.y - state.los < R.releaseDeep) {
      set(out, free * R.release, share(a, r, give), true, out.kind);
      return style(out, R.releaseLook, R.releaseRoom, R.releaseLong, R.releaseSoft, 1);
    }
    set(out, free, share(a, r, give), true, out.kind);
    return style(out, R.routeLook, R.routeRoom, R.routeLong, R.routeSoft, 0.7);
  }

  if (opp) {
    const d = a.side === "D" ? a : b;
    const r = d === a ? b : a;
    // Blockers and escorts go at defenders.
    if (isBlocker(r)) return set(out, free, -1, false, out.kind);
    if (!d.rush) {
      const cut = d.ai && d.ai.cut;
      if ((cut && cut.targetId === r.id && !cut.collided) || (r.contact && r.contact.by === d.id)) return set(out, free, share(a, r, 0.4), false, "jam");
      return set(out, free, share(a, r, R.coverGive), true, out.kind);
    }
    return false;
  }
  if (a.side === "O") {
    const deep = a.y - state.los < R.releaseDeep || b.y - state.los < R.releaseDeep;
    set(out, free, -1, true, out.kind);
    return deep ? style(out, R.releaseLook, R.releaseRoom, R.releaseLong, R.releaseSoft, 1) : style(out, R.routeLook, R.routeRoom, R.routeLong, R.routeSoft, 0.7);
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
}
