// Drawn bodies on a snap with solid bodies in the simulation. The guard
// itself is in js/gameday/solid-drawn.js, shared with the older renderer.
// Here it learns where each trunk was last posed, so that it answers the
// overlap a lean or a shifted pose adds.
import { solidDrawn as on, createSeen } from "../../js/gameday/solid-drawn.js";
import { isSolid } from "./solid-read.js";

export const DRAWN = {
  on: true,
  ease: 0.08, // seconds over which the trunk's offset is smoothed
  most: 0.6, // furthest from his root a trunk is taken to be, at scale 1
};
export const solidDrawn = (s) => DRAWN.on && isSolid(s) && on(s);

// Room round the lens of a scrambling quarterback (free-clear.js): just
// outside what the eye guard enforces, a helmet's radius and its margin.
export const LENS_CLEAR = Object.freeze({ room: 0.42, soft: 0.12, ahead: 0.1, most: 0.35, out: 3, back: 1.5, accel: 30, rise: 0.2, turn: 5, aside: 0.4 });

const SHIFTS = new Set(["clear", "space", "second"]);

// Notes each posed trunk for the next frame's guard.
export function createTrunks() {
  const all = new Map();
  let tick = 0;
  return {
    seen(id) { const V = all.get(id); return V && V.tick === tick && DRAWN.on ? V : null; },
    note(men, d, dt) {
      tick++;
      if (!solidDrawn(d.play) || d.loose) return;
      const e = dt > 0 ? 1 - Math.exp(-dt / DRAWN.ease) : 0;
      for (let i = 0; i < men.length; i++) {
        const m = men[i], f = m.frame, g = m.fk.gp;
        let V = all.get(m.id);
        if (!V) all.set(m.id, (V = { ...createSeen(), tick: -9 }));
        const c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k, ox = f.x - m.it.x, oy = f.y - m.it.y;
        // Pelvis and the base of the neck.
        let ax = ox + g[5] * c - g[3] * s, ay = oy + g[5] * s + g[3] * c;
        let bx = ox + g[17] * c - g[15] * s, by = oy + g[17] * s + g[15] * c;
        const most = DRAWN.most * f.k, la = Math.sqrt(ax * ax + ay * ay), lb = Math.sqrt(bx * bx + by * by);
        if (la > most) { ax *= most / la; ay *= most / la; }
        if (lb > most) { bx *= most / lb; by *= most / lb; }
        const k = m.cut || V.tick !== tick - 1 ? 1 : e;
        V.ax += (ax - V.ax) * k; V.ay += (ay - V.ay) * k; V.bx += (bx - V.bx) * k; V.by += (by - V.by) * k;
        const kind = m.owned > 0 && !m.over && m.took ? m.took.kind : null, shift = kind !== null && SHIFTS.has(kind);
        V.spaced = shift;
        V.held = (m.owned > 0 && !m.over && !shift && m.mix > 0.3) || m.leaving > 0 || m.layer === "handoff";
        const C = m.catcher;
        V.catching = !!C && !!C.mode && !C.lane && (C.mode === "go" || C.mode === "miss" || !!(C.apart && (C.apart.on > 0 || C.apart.x || C.apart.y)));
        V.down = !!m.intent.down;
        V.on = !m.intent.eyes;
        V.tick = tick;
      }
    },
  };
}
