// What a snap says about pass protection and the rush. Read only, and
// judged at the moment drawn wherever the snap keeps a record of it.

// The last block `id` was in that ended at or before `t`, or null.
export function lastBlock(s, id, t = s.t) {
  const L = s && s.blocks;
  if (!L || !L.length) return null;
  for (let i = L.length - 1; i >= 0; i--) {
    const r = L[i];
    if (r && (r.by === id || r.on === id) && Number.isFinite(r.t1) && r.t1 <= t + 1e-6 && r.t0 <= t) return r;
  }
  return null;
}

// When rusher `d` came free of a block, as of `t`; -1 when unknown or not yet.
export function wonAt(s, d, t = s.t) {
  const r = d && d.rush;
  if (!r) return -1;
  const at = r.shedAt;
  if (Number.isFinite(at) && at <= t + 1e-6) return at;
  if (s.phase !== "live" || r.phase === "engaged") return -1;
  const b = lastBlock(s, d.id, t);
  return b && b.on === d.id && (b.kind === "pass" || b.kind === "double" || !b.kind) ? b.t1 : -1;
}

// Whether rusher `d`, just out of a block on `a`, beat him.
export function beat(s, a, d, outcome) {
  if (outcome === "shed") return true;
  const r = d && d.rush;
  if (!r || s.phase !== "live" || d.down > 0 || r.phase === "engaged" || r.phase === "dropped") return false;
  const at = wonAt(s, d);
  if (at >= 0 && s.t - at < 2.5) return true;
  return r.phase === "free" && (r.blockerId === a.id || (a.block && a.block.rusherId === d.id)) && (a.down > 0 || r.engagedT >= r.winT);
}

// The way a rusher comes: "speed", "power", "inside" or "swim".
export function moveOf(d) {
  const r = d && d.rush, mv = r && r.move;
  if (mv === "speed" || mv === "power" || mv === "inside" || mv === "swim") return mv;
  return "";
}

// Whether he rushes from the edge.
export function isEdge(d, s) {
  const r = d.rush;
  if (r && r.edge !== undefined) return !!r.edge;
  if (d.pos === "EDGE") return true;
  if (d.pos === "DL") return false;
  return Math.abs(d.x - (s.ballX ?? 26.65)) > 3.5;
}

// Which of a blocker's sides is outside, +1 for his left as he faces downfield.
export function outOf(p, s) {
  if (p.label === "LT" || p.label === "LG") return 1;
  if (p.label === "RT" || p.label === "RG") return -1;
  const dx = p.x - (s.ballX ?? 26.65);
  return Math.abs(dx) < 0.4 ? 0 : dx < 0 ? 1 : -1;
}

// How a blocker sets: "tackle", "guard" or "back".
export function setOf(p, s) {
  if (p.pos === "TE") return "tackle";
  if (p.pos !== "OL") return "back";
  const l = p.label;
  if (l === "LT" || l === "RT") return "tackle";
  if (l === "LG" || l === "RG" || l === "C") return "guard";
  return Math.abs(p.x - (s.ballX ?? 26.65)) > 2.1 ? "tackle" : "guard";
}
