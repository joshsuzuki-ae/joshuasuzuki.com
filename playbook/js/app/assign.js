// Who does what on a play: the read order and who carries the ball.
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

const isOut = (spec, id) => spec.assignments[id]?.role === "route" && spec.assignments[id].route.pts.length > 0;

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

// Makes the play a run for one man. Whoever had the ball before blocks.
export function giveBall(spec, p, pts = defaultRunPath(p)) {
  spec.playType = "run";
  for (const [id, a] of Object.entries(spec.assignments)) {
    if (a.role === "runner" && id !== p.id) spec.assignments[id] = { role: "block", block: { kind: "runDrive", dir: 1 } };
  }
  spec.assignments[p.id] = { role: "runner", run: { pts } };
  return pts;
}

// A run needs a man with the ball and a pass has none.
export function matchPlayType(spec) {
  const runner = runnerOf(spec);
  if (spec.playType === "pass") {
    if (runner) spec.assignments[runner.id] = { role: "block", block: { kind: "passPro", dir: 0 } };
    return null;
  }
  if (runner) return runner;
  const next = likelyRunner(spec);
  if (next) giveBall(spec, next);
  return next;
}
