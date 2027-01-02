// Pair rule for two teammates on their routes. See solid-rules.js.
//
// The solver's own detours take route runners past the line and round
// defenders. Between two teammates this only says who makes room: the one
// who gave way in the plan (route-order.js), or the runner passing a man
// who is sitting.

export const ROUTES_RULE = {
  on: true,
  mate: 0.8, // share the teammate giving way takes
  sit: 0.15, // share a sitting teammate takes against a running one
};

const running = (p) => !!p.route && !!p.route.run && !p.route.run.left && !p.screenBlock && (p.status === "route" || p.status === "check" || p.status === "settled");
const set = (out, a, r, give) => {
  out.give = a === r ? give : 1 - give;
  return true;
};

// Adjusts `out` for the pair a, b. True when this settles the pair.
export function routesRule(state, a, b, how, out) {
  if (a.side !== "O" || b.side !== "O" || !ROUTES_RULE.on || how !== "play") return false;
  if (!running(a) || !running(b)) return false;
  if ((state.phase !== "live" && state.phase !== "air") || state.tackle || state.runFit || state.screen || state.qbRunner || state.scramble) return false;
  const A = a.solid;
  const B = b.solid;
  // The target, the mesh and the fake keep their own rules.
  if (!A || !B || A.role !== 0 || B.role !== 0 || a.down > 0 || b.down > 0) return false;
  const sa = a.status === "settled";
  const sb = b.status === "settled";
  if (sa !== sb) return set(out, a, sa ? a : b, ROUTES_RULE.sit);
  if (sa) return false;
  const y = a.route.run.yields === b.id ? a : b.route.run.yields === a.id ? b : null;
  return y ? set(out, a, y, ROUTES_RULE.mate) : false;
}
