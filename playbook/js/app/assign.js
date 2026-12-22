// Who does what on a play: the read order and who carries the ball.
import { ROUTE_STAMPS } from "../sim/custom-routes.js";
import { defaultReads } from "../sim/schema.js";
import { dotsOf, hasSteps, holdersOf, passOf, startOf, tidySteps } from "../sim/ball-steps.js";
import { MAX_DX, MIN_DX } from "./grid.js";

export const CARRIERS = ["RB", "FB"];

export function passNode(spec) {
  const { nodes } = spec.ballGraph;
  let node = nodes.find((n) => n.kind === "pass");
  if (!node) {
    const qb = spec.players.find((p) => p.pos === "QB") || spec.players[0];
    node = { id: "n_pass", actorId: qb.id, kind: "pass", reads: [], hotId: null, checkdownId: null };
    nodes.push(node);
  }
  return node;
}

// The passer also makes two throws out of order: a hot throw under pressure,
// which goes to the first read, and a checkdown, which goes to the last.
export function setReads(spec, reads) {
  const node = passNode(spec);
  node.reads = reads;
  node.hotId = reads[0] || null;
  node.checkdownId = reads[reads.length - 1] || null;
}

// The pass is meant for this man, so he is looked for before anyone else.
export function readFirst(spec, id) {
  const others = passNode(spec).reads.filter((r) => r !== id);
  if (others.length > 3) others.splice(-2, 1);
  setReads(spec, [id, ...others]);
}

export const isOut = (spec, id) => spec.assignments[id]?.role === "route" && spec.assignments[id].route.pts.length > 0;

// A play that was never a pass has no read order yet. Once it has one, it is up to
// whoever draws the play, down to nobody at all.
function startReads(spec) {
  if (!passOf(spec)) setReads(spec, defaultReads(spec.players, spec.assignments).filter((id) => isOut(spec, id)));
}

// A man who has just been given a route is looked for after the others. One who
// was `out` before without a read was left out on purpose.
export function joinReads(spec, id, out) {
  const reads = passOf(spec)?.reads || [];
  if (!out && !reads.includes(id) && reads.length < 4 && holdersOf(spec).last !== id) setReads(spec, [...reads, id]);
}

// Takes anyone who no longer runs a route out of the read order.
export function tidyReads(spec) {
  const node = spec.ballGraph.nodes.find((n) => n.kind === "pass");
  if (!node?.reads) return;
  const reads = node.reads.filter((id) => isOut(spec, id));
  const gone = [node.hotId, node.checkdownId].some((id) => id && !isOut(spec, id));
  if (gone || reads.length !== node.reads.length) setReads(spec, reads);
}

export const runnerOf = (spec) => spec.players.find((p) => spec.assignments[p.id]?.role === "runner") || null;

// Who should carry the ball when nobody has said: the back, or the fullback.
export const likelyRunner = (spec) => runnerOf(spec) || spec.players.find((p) => p.pos === "RB") || spec.players.find((p) => p.pos === "FB") || null;

export const canCarry = (p) => p.pos !== "OL" || !!p.reportedEligible;

const clampDx = (v) => Math.max(MIN_DX, Math.min(MAX_DX, v));

export function defaultRunPath(p) {
  const side = p.align.dx < 0 ? 1 : p.align.dx > 0 ? -1 : 1;
  return [{ dx: clampDx(side * 1.5), dy: 0.6 }, { dx: clampDx(side * 2.5), dy: 8 }];
}

// Makes the play a run for one man. Whoever had the ball before blocks. In a play
// with steps the ball goes where they say, so this only gives him a path.
export function giveBall(spec, p, drawn = null) {
  const pts = drawn || defaultRunPath(p);
  const run = drawn ? { pts } : { auto: true, pts };
  if (hasSteps(spec)) {
    spec.assignments[p.id] = { role: "runner", run };
    return pts;
  }
  spec.playType = "run";
  for (const [id, a] of Object.entries(spec.assignments)) {
    if (a.role === "runner" && id !== p.id) spec.assignments[id] = { role: "block", block: { kind: "runDrive", dir: 1 } };
  }
  spec.assignments[p.id] = { role: "runner", run };
  return pts;
}

// A run needs a man with the ball, and a pass has none but those who get it first.
export function matchPlayType(spec) {
  tidySteps(spec);
  const steps = hasSteps(spec);
  const { early, last } = holdersOf(spec);
  if (spec.playType === "pass") {
    startReads(spec);
    for (const [id, a] of Object.entries(spec.assignments)) {
      if (a.role === "runner" && !(steps && early.has(id))) spec.assignments[id] = { role: "block", block: { kind: "passPro", dir: 0 } };
    }
    return null;
  }
  if (steps) return spec.players.find((p) => p.id === last);
  const runner = runnerOf(spec);
  if (runner) return runner;
  const next = likelyRunner(spec);
  if (next) giveBall(spec, next);
  return next;
}

// Who the quarterback throws to when he pulls the ball on a run, or null to run
// with it. A man who was blocking gets a slant.
export function setRpo(spec, toId, orRun = false) {
  if (!toId) {
    delete passOf(spec)?.rpo;
    return;
  }
  if (spec.assignments[toId]?.role !== "route" || !dotsOf(spec, toId).length) {
    const { dx } = startOf(spec, spec.players.find((p) => p.id === toId));
    const pts = ROUTE_STAMPS.slant.build(dx, dx >= 0 ? 1 : -1).map((pt) => ({ ...pt, dx: clampDx(pt.dx) }));
    spec.assignments[toId] = { role: "route", route: { auto: true, releaseDelay: 0, pts } };
  }
  startReads(spec);
  passOf(spec).rpo = { toId, orRun };
}
