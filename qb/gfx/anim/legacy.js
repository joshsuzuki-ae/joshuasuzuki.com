// Whose source figure (captured.js) may wait until it is read. The core
// reads a figure only while it bridges from it, and for most players most
// of the time locomotion draws all of them.
import { FREE } from "./intent.js";

// `men()` gives the core's players by id, as last posed.
export function createLater(men) {
  return {
    may(it, ctx) {
      const m = men().get(it.p.id);
      if (!m || !m.anim || m.fresh || m.eyes || m.legs !== 1 || m.top !== 1 || m.arm !== 0) return false;
      const q = it.pose, kind = q.kind || "stand", I = m.intent, was = m.it.pose.kind || "stand";
      if (q.reach > 0.03 || q.fall > 0.05 || q.fall < -0.05 || (q.freed && q.freed.by)) return false;
      if (I.rising > 0 || I.floored) return false;
      // The same as on the last frame, which locomotion drew whole, or
      // another of the huddle's.
      if (kind === was || (ctx.huddle && m.react && m.react.mode === "huddle")) return !(q.rise < 0.5) || !FREE.has(kind) || m.it.pose.rise < 0.5;
      // Or what locomotion takes of its own accord.
      return FREE.has(kind) && kind !== "rush" && !(q.rise < 0.5) && (!it.v || ctx.state.phase === "dead");
    },
  };
}
