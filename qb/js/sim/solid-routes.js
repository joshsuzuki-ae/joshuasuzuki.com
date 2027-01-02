// Pair rules for route runners. See solid-rules.js.
//
// A receiver getting off the line, or out of a stop, keeps driving. The
// solver would have a man that slow step aside or hold his pace, which
// leaves him milling at the line, so until he is up to speed he only
// brushes past linemen and rushers. Once running he steers round them.
// The man the ball is thrown to holds his line to it through the pocket.
// Of two teammates, the one who gave way in the plan (route-order.js)
// gives way here too.
//
// A solver that has short detours of its own for men releasing through
// the line (its pairs carry `keep`) does this job itself, and these rules
// stand aside for it.

export const ROUTES_RULE = {
  on: true,
  start: 2.6, // yd/s under which a runner doesn't swerve round the line
  look: 0.6, // seconds ahead a runner sees a crossing
  line: 0.65, // share of a touch he takes against a lineman or a blocked rusher
  free: 0.85, // and against a rusher coming free
  squeeze: 0.92, // share of two bodies' gap he slips past the line at
  target: 0.1, // share the target takes against a lineman or the quarterback
  mate: 0.8, // share the teammate giving way takes
  sit: 0.15, // share a sitting teammate takes against a running one
};

const ownDetours = (out) => out.keep !== undefined;
const running = (p) => p.side === "O" && !!p.route && !!p.route.run && !p.route.run.left && !p.screenBlock && (p.status === "route" || p.status === "check" || p.status === "settled");
const inLine = (p) => p.pos === "OL" || p.status === "blocking" || (!!p.rush && p.rush.phase !== "dropped");
const active = (state, how) => ROUTES_RULE.on && how === "play" && (state.phase === "live" || state.phase === "air") && !state.tackle && !state.runFit && !state.screen && !state.qbRunner && !state.scramble;
const slow = (p) => p.vx * p.vx + p.vy * p.vy < ROUTES_RULE.start * ROUTES_RULE.start;

// Once a step, before any pair is looked at: a man who has left his route
// sees as far ahead as anyone.
export function routesStep(state, dt, how) {
  if (!ROUTES_RULE.on) return;
  const on = active(state, how);
  const rs = state.receivers;
  for (let i = 0; i < rs.length; i++) {
    const r = rs[i];
    if (r.solid && r.solid.look === ROUTES_RULE.look && !(on && running(r))) r.solid.look = -1;
  }
}

const set = (out, a, r, give, avoid) => {
  out.give = a === r ? give : 1 - give;
  out.avoid = avoid;
  return true;
};

// Adjusts `out` for the pair a, b. True when this settles the pair.
export function routesRule(state, a, b, how, out) {
  if ((a.side !== "O" && b.side !== "O") || ownDetours(out)) return false;
  const ra = running(a);
  const rb = running(b);
  if ((!ra && !rb) || !active(state, how)) return false;
  const K = ROUTES_RULE;
  const A = a.solid;
  const B = b.solid;
  if (!A || !B || a.down > 0 || b.down > 0) return false;
  // The mesh, the drop and the fake keep their own rules.
  if (A.role === 5 || B.role === 5) return false;
  if (ra) A.look = K.look;
  if (rb) B.look = K.look;
  if (ra && rb) {
    if (A.role === 4 || B.role === 4) return false;
    const sa = a.status === "settled";
    const sb = b.status === "settled";
    if (sa !== sb) return set(out, a, sa ? a : b, K.sit, !slow(sa ? b : a));
    if (sa) return false;
    const ya = a.route.run.yields === b.id;
    const yb = b.route.run.yields === a.id;
    const y = ya ? a : yb ? b : null;
    const avoid = !slow(y || a) && !slow(y ? (y === a ? b : a) : b);
    if (y) return set(out, a, y, K.mate, avoid);
    if (avoid) return false;
    out.avoid = false;
    return true;
  }
  const r = ra ? a : b;
  const o = ra ? b : a;
  const R = r.solid;
  const O = o.solid;
  if (R.was !== null && R.was === O.was) return false;
  if (o === state.qb) return R.role === 4 ? set(out, a, r, K.target, false) : false;
  if (!inLine(o) || O.seek === r.id || R.seek === o.id) return false;
  if (o.side === "D" && o.heldBy === r.id && o.blockedUntil > state.t) return false;
  if (R.role === 4) return set(out, a, r, K.target, false);
  // A swerve under way carries on.
  const avoid = r.status === "settled" || R.of === o.id || !slow(r);
  if (o.rush && o.rush.phase === "free" && O.tie === null) return state.phase === "live" ? set(out, a, r, K.free, avoid) : false;
  out.gap *= K.squeeze;
  return set(out, a, r, K.line, avoid);
}
