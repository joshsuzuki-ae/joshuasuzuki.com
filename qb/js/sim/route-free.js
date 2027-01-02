// Receivers off their route in the scramble drill. Each man gets a spot of
// his own in the quarterback's vision, near where scrambleTarget would
// send him and clear of his teammates'. The spots move with the
// quarterback and keep their order, so few paths cross.

import { clamp } from "./geom.js";
import { hypot } from "./math.js";
import { FIELD_WIDTH, END_LINE_OPP } from "./field.js";
import { scrambleTarget } from "./routes.js";

export const FREE = {
  on: true,
  space: 4.5, // yards between two spots in the drill
  edge: 3, // yards inside the sideline
  back: 2.5, // yards inside the end line
  lead: 1.2, // seconds of the quarterback's run the spots are planned ahead
  carry: 0.8, // seconds of a receiver's own run he is expected to carry on
  lane: 2.5, // yards of depth two men need between them to run the same way
};

// Ways off the spot scrambleTarget gives: [yards back from the side the
// quarterback is going, yards deeper].
const WAYS = [[0, 0], [0, 4.5], [0, -4], [5, 0], [3.5, 3.5], [3.5, -3.5], [7, 3], [7, -3], [10, 0], [1.5, 8.5], [6.5, 7], [11, 4], [11, -3.5], [15, 0], [15, 4.5]];

const inDrill = (r) => r.status !== "blocking" && !!r.route && !r.route.block && !r.screenBlock;
const top = () => END_LINE_OPP - FREE.back;
const low = (state) => Math.min(state.los + 4, top());
const inside = (x) => clamp(x, FREE.edge, FIELD_WIDTH - FREE.edge);
const anchor = (state, dir, t = 0) => inside(state.qb.x + state.qb.vx * t + dir * 8);

function assign(state) {
  const dir = state.scramble.dir || 1;
  const D = { t0: state.scramble.t0, dir, men: {} };
  const ax = anchor(state, dir, FREE.lead);
  // The man furthest toward that side picks first, so the rest fall in
  // behind him.
  const list = state.receivers.filter(inDrill).sort((a, b) => (b.x - a.x) * dir);
  const taken = [];
  for (const r of list) {
    // The depth scrambleTarget ends him at.
    const home = clamp(state.los + clamp(r.y - state.los, 8, 14), low(state), top());
    let best = null;
    let least = Infinity;
    for (const [back, up] of WAYS) {
      const x = ax - dir * back;
      const y = home + up;
      if ((back || up) && (x < FREE.edge || x > FIELD_WIDTH - FREE.edge || y > top() || y < low(state))) continue;
      let c = hypot(back, up) * 0.5 + hypot(x - r.x - r.vx * FREE.carry, y - r.y - r.vy * FREE.carry) * 0.8;
      // Coming back against the quarterback's run, only to turn again.
      const against = (r.x - x) * dir;
      if (against > 0) c += against * 0.5;
      for (const o of taken) {
        const g = hypot(o.x - x, o.y - y);
        if (g < FREE.space) c += (FREE.space - g) * 8;
        // Following in a teammate's lane, or running through him.
        const dy = Math.abs(o.y - y);
        if (dy < FREE.lane && (o.x - r.x) * dir > 0) c += (FREE.lane - dy) * 1.6 + (back < o.back ? 4 : 0);
      }
      if (c < least) {
        least = c;
        best = { back, y, x };
      }
    }
    taken.push(best);
    D.men[r.id] = { back: best.back, y: best.y };
  }
  return D;
}

// Where `r` works to in the scramble drill. `live`: he is taking the step,
// so the spots may be handed out now. A prediction before that reads the
// spots that would be.
export function drillSpot(state, r, live = false) {
  if (!FREE.on || !state.solid) return scrambleTarget(r, state.qb, state.los, state.scramble.dir);
  let D = state.drillSpots;
  if (!D || D.t0 !== state.scramble.t0) {
    D = assign(state);
    if (live) state.drillSpots = D;
  }
  const S = D.men[r.id];
  if (!S) return scrambleTarget(r, state.qb, state.los, state.scramble.dir);
  return { x: inside(anchor(state, D.dir) - D.dir * S.back), y: S.y };
}
