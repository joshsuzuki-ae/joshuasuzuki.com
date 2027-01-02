// What the snap says about staging one rep for the quarterback's eyes.
// Read only.
import { replayed, tackleAt } from "../../../sim-read.js";
import { scrambling } from "../../../../../js/gameday/free-animation.js";
import { sat } from "../../math.js";
import { drawnDx, drawnDy } from "../../drive/sway.js";
import { hypot2 } from "../../../../../js/gameday/hypot.js";

const shows = new WeakMap();
const stateOf = (spec) => (spec.sim && spec.sim.state ? spec.sim.state() : null);

export function createStage(spec) {
  const sim = spec.sim, a = sim && sim.a, b = sim && sim.b, scale = (sim && sim.scale) || 1;
  const rush = () => (b && b.rush) || null;
  const s0 = a && b ? stateOf(spec) : null;
  const S = s0 && s0.screen && typeof s0.screen === "object" && !s0.screen.option ? s0.screen : null;
  const mine = { x: 0, y: 0, t: 0 };
  return {
    // How crowded the picture is on each side of the pair by the blocker's
    // teammates, looking along (fx, fy): [left, right] in `o`. A free
    // lineman about to help counts for more, and so does a rusher another
    // rep already shows in that gap. Defenders are not read.
    crowd(fx, fy, o) {
      o[0] = o[1] = 0;
      const s = stateOf(spec);
      if (!s || !a || !b || !Array.isArray(s.offense)) return o;
      const live = !replayed(s), r = rush(), shown = shows.get(s);
      for (const p of s.offense) {
        if (!p || p === a || p === s.qb || !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.down > 0) continue;
        const dx = drawnDx(s, a, p) / scale, dy = drawnDy(s, a, p) / scale, al = dx * fx + dy * fy, ac = -dx * fy + dy * fx, d = Math.abs(ac);
        if (d > 4.5 || al < -3 || al > 3) continue;
        const k = live && p.block, liner = p.pos === "OL" || !!k;
        const free = !!k && !k.engaged && !k.rusherId && (p.pos === "OL" || !!k.help);
        let w = sat((3.2 - d) / 2.4) * (liner ? 0.6 : 0.3);
        if (free) w = w * 1.5 + (r && r.dbl === p.id ? 2 : 0.2);
        const other = shown && shown.get(p.id);
        // His rusher shows toward this pair.
        if (other && s.t - other.t < 0.5 && other.x * -ac * -fy + other.y * -ac * fx > 0) w += 1.2 * sat((4.5 - d) / 2);
        o[ac > 0 ? 0 : 1] += w;
      }
      return o;
    },
    // The side, +1 left looking along (fx, fy), from which a spare
    // lineman close by is likely to come and help, or 0.
    spare(fx, fy) {
      const s = stateOf(spec);
      if (!s || !a || !b || !s.pocket || !Array.isArray(s.offense) || replayed(s)) return 0;
      let best = 2.2, side = 0;
      for (const p of s.offense) {
        const k = p && p !== a && p.block;
        if (!k || p.pos !== "OL" || !k.help || k.rusherId || k.role === "out" || (k.dbl && k.dbl !== b.id)) continue;
        const dx = drawnDx(s, a, p) / scale, dy = drawnDy(s, a, p) / scale, d = k.dbl === b.id ? 0 : hypot2(dx, dy);
        if (d < best) { best = d; side = -dx * fy + dy * fx > 0 ? 1 : -1; }
      }
      return side;
    },
    // Tells other reps which way across the picture this rusher is shown.
    tell(x, y) {
      const s = stateOf(spec);
      if (!s || !a) return;
      let shown = shows.get(s);
      if (!shown) shows.set(s, (shown = new Map()));
      mine.x = x; mine.y = y; mine.t = s.t;
      shown.set(a.id, mine);
    },
    // How far the blocker stands off the middle of the quarterback's view,
    // in radians, + to the left.
    bearing() {
      const s = stateOf(spec), q = s && s.qb;
      if (!q || !a || !Number.isFinite(q.x)) return 0;
      return Math.atan2(-drawnDx(s, q, a), Math.max(0.5, drawnDy(s, q, a)));
    },
    // Whether this is protection on a called screen, where holds are short.
    brief: !!S,
    // Whether the blocker means to let his rusher through, so that coming
    // free is no win.
    yields: !!S && Array.isArray(S.ol) && S.ol.includes(a.id),
    // Whether the quarterback has broken out of his drop.
    loose() { const s = stateOf(spec); return !!s && !!s.free && scrambling(s); },
    // Whether the ball is in the air or caught and nobody is going down.
    thrown() { const s = stateOf(spec); return !!s && (s.phase === "air" || s.phase === "yac") && !tackleAt(s); },
  };
}
