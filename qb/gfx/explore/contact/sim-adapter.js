// Reads contact from simulation state. Nothing here writes to it.
// In every pair `a` is the blocker or the ball carrier and `b` is the
// defender or tackler.

export const buildOf = (p) => (p.pos === "QB" ? "quarterback" : p.pos === "OL" || p.pos === "DL" || p.pos === "EDGE" ? "lineman" : "receiver");

// Pairs locked in a block right now.
export function findBlocks(s) {
  const out = [], used = new Set();
  if (s.phase !== "live" && s.phase !== "air" && s.phase !== "yac") return out;
  const add = (a, b) => {
    if (!a || !b || used.has(a.id) || used.has(b.id)) return;
    used.add(a.id); used.add(b.id);
    out.push({ a, b });
  };
  for (const b of s.defense) {
    const r = b.rush;
    if (r && r.phase === "engaged" && r.blockerId) {
      const a = s.byId[r.blockerId];
      if (a && a.block && a.block.engaged) add(a, b);
    }
  }
  for (const a of s.offense) if (a.screenBlock && a.screenBlock.engaged) add(a, s.byId[a.screenBlock.engaged]);
  return out;
}

// Whether a block that just ended was won by the rusher.
export function blockOutcome(s, a, b) {
  const r = b.rush;
  return s.phase === "live" && r && r.phase === "free" && r.blockerId === a.id && (a.down > 0 || r.engagedT >= r.winT) ? "shed" : "release";
}

// The tackle or sack that ended the play, if one did.
export function findTackle(s) {
  const r = s.result;
  if (s.phase !== "dead" || !r || r.oob || r.td) return null;
  if (!["sack", "complete", "scramble", "run"].includes(r.kind)) return null;
  const a = r.kind === "sack" || r.kind === "scramble" ? s.qb : s.byId[s.carrier];
  if (!a || a.y >= 100) return null;
  let b = r.by ? s.byId[r.by] : null;
  if (!b && r.kind !== "scramble") {
    let best = 1.6;
    for (const d of a.side === "O" ? s.defense : s.offense) {
      const g = Math.hypot(d.x - a.x, d.y - a.y);
      if (g < best) { best = g; b = d; }
    }
  }
  return b ? { a, b, kind: r.kind === "sack" ? "sack" : "tackle" } : null;
}
