// Variety of builds. See ../hooks.js for what a piece may do.
// Maps each player's build traits onto the shapes that
// scripts/qb-players-pack/pieces/builds.py lays over the bodies.
import { buildOf, BUILD_GROUPS } from "../../../js/gameday/looks.js";
import { clamp, smooth } from "../util.js";

const POWER = "builds_power";

// What sets a position apart on the slim body, beyond its traits:
// [power, bulk, belly, thigh].
const LEAN = {
  RB: [0.15, 0, -0.1, 0.1],
  FB: [0.05, 0.2, 0.1, 0.1],
  LB: [0.08, 0.1, -0.15, 0.1],
  LB_WILL: [0.1, 0, -0.05, 0.1],
  TE: [0.1, 0, -0.1, 0.05],
  TE_MOVE: [0.1, 0, -0.1, 0.05],
  EDGE: [0.15, 0.2, -0.15, 0.15],
  SS: [0.08, 0, -0.05, 0],
  FS: [0, 0, 0, 0.05],
};
// And on the lineman body, where power firms the trunk up.
const LINE = {
  OT: [0.1, 0, -0.05, 0],
  OG: [0, 0.05, 0.1, 0.05],
  C: [0.05, 0, 0.05, 0],
  NT: [-0.05, 0.1, 0.15, 0.1],
  DT3: [0.12, 0, -0.1, 0],
  FB_JUMBO: [0, 0, 0.05, 0.1],
};
const NONE = [0, 0, 0, 0];

// Eases into -1..1 so that few players sit on the limit.
const soft = (v) => Math.tanh(v);

// Shapes of a player with traits `b` on a body of kind `kind`.
export function shapeOf(kind, b, base) {
  const mass = (b.w + b.limb) / 2;
  if (kind === "lean") {
    const [dp, db, dg, dt] = LEAN[b.group] || NONE;
    // From a strong safety up to an edge rusher the muscular build takes
    // over. The position sets most of it; the man himself moves it a little.
    const G = BUILD_GROUPS[b.group] || b, usual = (G.w + G.limb + G.d) / 3, own = (b.w + b.limb + b.d) / 3 - usual;
    const power = clamp((clamp((usual - 0.95) / 0.2, 0, 1) * 0.85 + dp) * (1 + 3 * own), 0, 1);
    // What that build already carries is not added twice.
    const rest = mass - base.w - 0.19 * power;
    return {
      bulk: soft(rest / 0.08 + db),
      belly: clamp(soft((b.belly - base.belly) / 0.5 + dg * smooth(0, 0.1, b.belly)), 0, 1),
      thigh: soft((b.thigh - base.thigh - 0.22 * power) / 0.2 + dt),
      [POWER]: power,
    };
  }
  const [dp, db, dg, dt] = LINE[b.group] || NONE;
  const off = mass - base.w;
  return {
    bulk: soft(off / 0.1 + db),
    belly: clamp(soft((b.belly - base.belly) / 0.4 + dg), -0.7, 1),
    thigh: soft((b.thigh - base.thigh) / 0.14 + dt),
    [POWER]: clamp(0.6 - off * 3 - (b.belly - base.belly) * 0.4 + dp, 0.2, 1),
  };
}

export default {
  name: "builds",
  look(L, c) {
    const B = c.B || {}, kind = B.builds;
    if (!kind || !L.shape) return;
    if (kind === "fixed") { L.shape = { bulk: 0, belly: 0, thigh: 0 }; return; }
    if ((kind !== "lean" && kind !== "line") || !B.base || !(c.head.drivers || []).includes(POWER)) return;
    const b = buildOf(c.p, c.uni);
    L.shape = { ...L.shape, ...shapeOf(kind, b, B.base) };
  },
};
