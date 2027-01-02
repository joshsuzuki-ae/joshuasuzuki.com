// What the snap says about staging one rep for the quarterback's eyes.
// Read only.
import { replayed, tackleAt } from "../../../sim-read.js";
import { sat } from "../../math.js";

const stateOf = (spec) => (spec.sim && spec.sim.state ? spec.sim.state() : null);

export function createStage(spec) {
  const sim = spec.sim, a = sim && sim.a, b = sim && sim.b, scale = (sim && sim.scale) || 1;
  const rush = () => (b && b.rush) || null;
  const s0 = a && b ? stateOf(spec) : null;
  const S = s0 && s0.screen && typeof s0.screen === "object" && !s0.screen.option ? s0.screen : null;
    return {
    // How crowded each side of the pair is by the blocker's teammates,
    // looking along (fx, fy): [left, right] in `o`. A free lineman about
    // to help counts for more. Defenders are left out, as above.
    crowd(fx, fy, o) {
      o[0] = o[1] = 0;
      const s = stateOf(spec);
      if (!s || !a || !b || !Array.isArray(s.offense)) return o;
      const live = !replayed(s), r = rush();
      for (const p of s.offense) {
        if (!p || p === a || p === s.qb || !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.down > 0) continue;
        const dx = (p.x - a.x) / scale, dy = (p.y - a.y) / scale, al = dx * fx + dy * fy, ac = -dx * fy + dy * fx, d = Math.abs(ac);
        if (d > 4 || al < -2.5 || al > 3) continue;
        const k = live && p.block, free = !!k && !k.engaged && !k.rusherId && (p.pos === "OL" || !!k.help);
        let w = sat((3.6 - d) / 2.6) * (p.pos === "OL" || k ? 1 : 0.4);
        if (free) w = w * 1.6 + (r && r.dbl === p.id ? 1.5 : 0.3);
        o[ac > 0 ? 0 : 1] += w;
      }
      return o;
    },
    // How far the blocker stands off the middle of the quarterback's view,
    // in radians, + to the left.
    bearing() {
      const s = stateOf(spec), q = s && s.qb;
      if (!q || !a || !Number.isFinite(q.x)) return 0;
      return Math.atan2(-(a.x - q.x), Math.max(0.5, a.y - q.y));
    },
    // Whether this is protection on a called screen, where holds are short.
    brief: !!S,
    // Whether the blocker means to let his rusher through, so that coming
    // free is no win.
    yields: !!S && (!Array.isArray(S.ol) || S.ol.includes(a.id)),
    // Whether the ball is in the air or caught and nobody is going down.
    thrown() { const s = stateOf(spec); return !!s && (s.phase === "air" || s.phase === "yac") && !tackleAt(s); },
  };
}
