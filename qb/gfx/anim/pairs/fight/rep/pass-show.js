// What the staging of a rep reads off the snap besides its own course:
// whether the hold is one of the short, loose ones of a screen or an
// option, and which side of the blocker the rusher shows on. Read only.
import { hash } from "../../math.js";
import { hypot2 } from "../../../../../js/gameday/hypot.js";
import { replayed } from "../../../sim-read.js";

const stateOf = (spec) => (spec.sim && spec.sim.state ? spec.sim.state() : null);

export function createStage(spec) {
  const sim = spec.sim, a = sim && sim.a, b = sim && sim.b, scale = (sim && sim.scale) || 1;
  const s0 = a && b ? stateOf(spec) : null;
  const r0 = b && b.rush;
  const shaped = !!r0 && (Number.isFinite(r0.hip) || "onT" in r0 || !!(s0 && s0.pocket));
  const d = s0 && s0.drop;
  const loose = !!s0 && !shaped && !!(s0.screen || a.screenBlock || s0.dropKey === "screenDrift" || (s0.playDef && s0.playDef.family === "screen") || (d && (d.rpo || d.shovel)) || s0.rpoRun);
  const snap = s0 ? `${s0.setup ? s0.setup.seed : ""}|${s0.los}|${s0.togo}` : "";
  // One way for the whole line of a snap, so that neighbours work in step.
  const flow = hash(`flow|${snap}`) & 1 ? 1 : -1;
  const S0 = s0 && s0.screen;
  // When this blocker leaves his man to lead a screen.
  const leaves = S0 && S0.kind && !S0.option && Array.isArray(S0.ol) && S0.ol.includes(a.id) && Number.isFinite(S0.releaseAt) ? S0.releaseAt : Infinity;

  return {
    loose,
    // Seconds this hold can be expected to last, or Infinity.
    span: s0 ? Math.max(0, leaves - (s0.t || 0)) : Infinity,
    // Whether the simulation has let go of a hold still being drawn.
    lingers() {
      const s = stateOf(spec), r = b && b.rush;
      return !!s && !!r && (s.phase === "air" || s.phase === "yac") && !replayed(s) && r.phase === "free";
    },
    // Whether the simulation has a second blocker coming to this rusher.
    doubled() {
      const s = stateOf(spec);
      if (!s || !b || !Array.isArray(s.offense) || replayed(s)) return false;
      for (const p of s.offense) if (p && p !== a && p.block && p.block.dbl === b.id) return true;
      return false;
    },
    // +1 to show the rusher left of the way (ux, uy), -1 to the right, 0
    // when there is nothing to go by. Only teammates are read, since a
    // defender may be hidden from the viewer. `lean` > 0 favours the left.
    room(ux, uy, lean = 0) {
      const s = stateOf(spec);
      if (!s || !a || !Array.isArray(s.offense)) return 0;
      // Room on each side up to the nearest teammate in protection.
      let left = 3.4, right = 3.4, n = 0, score = lean;
      for (const p of s.offense) {
        if (!p || p === a || p === s.qb || !(p.block || p.screenBlock) || !Number.isFinite(p.x)) continue;
        const dx = (p.x - a.x) / scale, dy = (p.y - a.y) / scale, dist = hypot2(dx, dy);
        if (dist > 3.4 || dist < 1e-3) continue;
        const across = -dx * uy + dy * ux;
        if (Math.abs(across) < 0.2) continue;
        n++;
        const K = p.block;
        if (K && b && (K.dbl === b.id || K.rusherId === b.id)) { score -= Math.sign(across) * 3; continue; }
        // Tackles drop back out of the way.
        const room = Math.abs(across) + (K && K.role === "out" ? 0.8 : 0);
        if (across > 0) left = Math.min(left, room); else right = Math.min(right, room);
      }
      if (!n) return 0;
      score += (left - right) * 0.6;
      // Neighbours lean the same way across the field, so that two
      // rushers seldom meet in one gap.
      score += flow * uy * 0.35;
      // A wide lane up the middle draws the nearest rusher into it; a
      // narrow one is left open.
      const mid = s.qb && Number.isFinite(s.qb.x) ? s.qb.x : Number.isFinite(s.ballX) ? s.ballX : a.x, off = (a.x - mid) / scale;
      if (Math.abs(off) > 0.6) {
        const away = Math.sign(-uy * off), inside = away > 0 ? right : left;
        score += away * (inside > 2.4 ? -0.5 : 0.25);
      }
      return Math.abs(score) < 0.05 ? 0 : Math.sign(score);
    },
  };
}
