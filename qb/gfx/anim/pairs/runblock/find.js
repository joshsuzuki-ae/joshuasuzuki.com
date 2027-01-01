// Who blocks whom on a run. Nothing here writes to simulation state.
import { hypot2 } from "../../../../js/gameday/hypot.js";

const LINERS = { OL: 1, TE: 1, FB: 1 };
// Whether this is a handed-off run.
export const runPlay = (s) => !!s.run && s.phase === "yac" && !!s.byId[s.carrier];
// Who blocks whom on a run, where the simulation keeps no such record:
// each free lineman takes the nearest free defender ahead of him. `held`
// lists the pairs already made, which are kept a little longer. `skip`
// rules a man out.
export function findRunBlocks(s, locked, held, skip = () => false) {
  if (!runPlay(s)) return [];
  const c = s.byId[s.carrier], used = new Set(), out = [];
  for (const { a, b } of locked) { used.add(a.id); used.add(b.id); }
  const gap = (p, q) => hypot2(p.x - q.x, p.y - q.y);
  // A defender bearing down on the ball is no blocker's man.
  const bearing = (d, r) => { const g = gap(d, c); return g < r || (g < r + 1 && ((c.x - d.x) * ((d.vx || 0) - (c.vx || 0)) + (c.y - d.y) * ((d.vy || 0) - (c.vy || 0))) / g > 3); };
  const ok = (a, b) => a !== c && !used.has(a.id) && !used.has(b.id) && !(a.down > 0) && !(b.down > 0);
  const take = (a, b) => { used.add(a.id); used.add(b.id); out.push({ a, b, run: true }); };
  for (const { a, b, age } of held) if (ok(a, b) && gap(a, b) < (age < 0.4 ? 2.2 : 1.8) && b.y > a.y - 0.9 && !bearing(b, 1.5)) take(a, b);
  const cands = [];
  for (const a of s.offense) {
    if (!LINERS[a.pos] || a === c || used.has(a.id) || skip(a.id)) continue;
    for (const b of s.defense) {
      if (used.has(b.id) || b.y < a.y - 0.3) continue;
      const g = gap(a, b);
      if (g > 1.55 || skip(b.id)) continue;
      // Not while one runs past the other.
      if (hypot2((a.vx || 0) - (b.vx || 0), (a.vy || 0) - (b.vy || 0)) > 5.5) continue;
      if (ok(a, b) && !bearing(b, 2)) cands.push({ a, b, g });
    }
  }
  cands.sort((p, q) => p.g - q.g);
  for (const { a, b } of cands) if (ok(a, b)) take(a, b);
  return out;
}
