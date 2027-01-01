// Who blocks whom on a run. Nothing here writes to simulation state.
import { hypot2 } from "../../../../js/gameday/hypot.js";
import { shiftOf } from "../../sim-read.js";
import { LINERS, FRONT, blocksOf, isRunKind, under, recorded, calledRun, tackling, firstOn } from "./read.js";

// Whether blockers may be paired here: on a handed-off run, before the
// handoff of a called one, and wherever the simulation records run blocks.
export function runPlay(s) {
  if (!s || !s.byId) return false;
  if (s.phase === "yac") return (!!s.run && !!s.byId[s.carrier]) || recorded(s);
  if (s.phase !== "live" && s.phase !== "air") return false;
  return (s.phase === "live" && calledRun(s)) || recorded(s);
}

const gap = (p, q) => hypot2(p.x - q.x, p.y - q.y);
const slip = (p, q) => hypot2((p.vx || 0) - (q.vx || 0), (p.vy || 0) - (q.vy || 0));

// Who blocks whom. `held` lists the pairs already made, which are kept a
// little longer. `skip` rules a man out.
export function findRunBlocks(s, locked, held, skip = () => false) {
  if (!runPlay(s)) return [];
  const c = s.phase === "yac" ? s.byId[s.carrier] || null : null, used = new Set(), out = [], t = s.t || 0;
  for (const { a, b } of locked) { used.add(a.id); used.add(b.id); }
  // A defender bearing down on the ball is no blocker's man.
  const bearing = (d, r) => {
    if (tackling(s, d.id, t)) return true;
    if (!c) return false;
    const g = gap(d, c);
    return g < r || (g < r + 1 && ((c.x - d.x) * ((d.vx || 0) - (c.vx || 0)) + (c.y - d.y) * ((d.vy || 0) - (c.vy || 0))) / g > 3);
  };
  const ok = (a, b) => a !== c && a !== s.qb && !used.has(a.id) && !used.has(b.id) && !(a.down > 0) && !(b.down > 0);
  const take = (a, b) => { used.add(a.id); used.add(b.id); out.push({ a, b, run: true }); };

  if (recorded(s)) {
    const L = blocksOf(s);
    // A pair already made keeps its man for as long as its record lasts.
    for (const { a, b } of held) {
      if (!ok(a, b) || gap(a, b) > 2.4 || bearing(b, 1.3)) continue;
      for (let i = L.length - 1; i >= 0; i--) { const r = L[i]; if (r && r.by === a.id && r.on === b.id && isRunKind(r.kind) && under(r, t)) { take(a, b); break; } }
    }
    for (const r of L) {
      if (!r || !isRunKind(r.kind) || !under(r, t) || used.has(r.by) || used.has(r.on)) continue;
      // Screen blocks are the screen's own to make.
      if (r.kind === "screen" && s.screen) continue;
      const a = s.byId[r.by], b = s.byId[r.on];
      if (!a || !b || a.screenBlock || !ok(a, b) || skip(a.id) || skip(b.id)) continue;
      // A record may begin on the way in.
      if (gap(a, b) > 1.9 || bearing(b, 1.6)) continue;
      const F = firstOn(s, r.on, t), f = F && F !== r ? s.byId[F.by] : null;
      if (f && ok(f, b) && !skip(f.id) && gap(f, b) <= 1.9) continue;
      take(a, b);
    }
    return out;
  }

  if (!c) {
    // Before the handoff the rush makes the pairs. Only a tight end or
    // fullback it has left out takes the man he runs into.
    if (t < 0.35 + shiftOf(s) * 0.5) return out;
    for (const { a, b } of held) if (ok(a, b) && gap(a, b) < 1.9 && b.y > a.y - 0.8) take(a, b);
    for (const a of s.offense) {
      if (!LINERS[a.pos] || a.pos === "OL" || (a.block && a.block.rusherId) || a.screenBlock || a.routeKey === "mesh" || used.has(a.id) || skip(a.id)) continue;
      for (const b of s.defense) {
        if (used.has(b.id) || b.id === s.conflictId || (b.rush && b.rush.blockerId) || b.y < a.y - 0.2 || gap(a, b) > 1.3 || skip(b.id)) continue;
        if (ok(a, b)) { take(a, b); break; }
      }
    }
    return out;
  }

  for (const { a, b, age } of held) {
    if (!ok(a, b) || bearing(b, 1.5)) continue;
    // A defender who overruns his man at the handoff is still his.
    const young = age < 0.7, g = gap(a, b);
    if (g < (young ? 2.3 : 1.9) && b.y > a.y - (young && FRONT[b.pos] ? 1.5 : 1.0)) take(a, b);
  }
  const cands = [];
  for (const a of s.offense) {
    const wide = a.pos === "WR";
    if ((!LINERS[a.pos] && !wide) || a === c || a.screenBlock || used.has(a.id) || skip(a.id)) continue;
    for (const b of s.defense) {
      if (used.has(b.id) || b.y < a.y - 0.3) continue;
      const g = gap(a, b);
      if (g > (wide ? 1.25 : 1.55) || skip(b.id)) continue;
      // Not while one runs past the other.
      if (slip(a, b) > (wide ? 3.5 : 5.5)) continue;
      if (ok(a, b) && !bearing(b, wide ? 4 : 2)) {
        // His own man first.
        const own = a.block && a.block.rusherId === b.id ? 0.4 : 0;
        cands.push({ a, b, g: g - own });
      }
    }
  }
  cands.sort((p, q) => p.g - q.g);
  for (const { a, b } of cands) if (ok(a, b)) take(a, b);
  return out;
}
