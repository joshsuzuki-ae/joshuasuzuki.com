// The first tackle laid out in a page costs many times what later ones
// do, while the engine compiles the code. So a few made-up tackles are
// laid out and thrown away in small pieces over the frames before it.
import { readTackle } from "./read.js";
import { makePlan } from "./plan.js";
import { coastPath } from "./past.js";
import { rehearse } from "./pose.js";

// kind, angle, seconds, yards covered, men joining.
const TRIALS = [["wrap", 0.7, 0.6, 1.4, 1], ["drag", 2.8, 0.8, 2.5, 0], ["hit", 0.2, 0.5, 1, 0], ["sack", -1.4, 0.5, 0.5, 1]];
const BUILDS = ["receiver", "lineman", "quarterback"], LANDS = ["forward", "side", "back"];

function* trials() {
  const byId = { o_0: { id: "o_0", side: "O" }, d_0: { id: "d_0", side: "D" }, d_1: { id: "d_1", side: "D" } };
  for (let i = 0; i < TRIALS.length; i++) {
    const [kind, angle, dur, far, more] = TRIALS[i], t0 = 3, bearing = Math.PI / 2 + angle;
    const T = { t0, t1: t0 + dur, fallT: t0 + dur - 0.35, carrier: "o_0", by: "d_0", helpers: more ? [{ id: "d_1", t: t0 + 0.15 }] : [], kind, angle, close: 5,
      at: { x: 25, y: 50 }, spot: { x: 25.4, y: 50 + (kind === "sack" ? -far : far) }, fall: LANDS[i % 3], hit: { cvx: 0.5, cvy: 5, dvx: -1, dvy: -3, facing: 1.5 } };
    const R = readTackle({ byId, setup: { seed: 11 + i }, tackle: T, phase: "yac" }, T);
    const P = makePlan(R, { bearing, angle, near: { d_1: bearing + 2 }, way: coastPath(R.at, R.spot, 0.5, 5, R.t1 - R.t0) }, (id) => BUILDS[(+id[2] + i) % 3]);
    yield;
    trial = i;
    yield* rehearse(P);
  }
}

let run = null, over = false, trial = 0;
// Does a little of it, more at a time as the pieces get cheaper.
export function warmUp() {
  if (over) return;
  try {
    if (!run) run = trials();
    const pieces = trial ? 2 : 1;
    for (let i = 0; i < pieces; i++) if (run.next().done) { warmed(); return; }
  } catch { warmed(); }
}
// A real tackle has been laid out: no more trials.
export function warmed() { over = true; run = null; }
