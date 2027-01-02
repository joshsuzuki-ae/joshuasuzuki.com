// Where a man of the simulation is drawn. The push and give of a fight
// are kept off `p.x, p.y` and laid on when he is drawn, so whatever in
// the line animation reads his spot directly and means the drawn one
// reads it here. Spots the director hands over already carry it.
// Read only, in world yards.
import { fightSway, createFightSway } from "../../solid-read.js";

const STILL = createFightSway(), O = createFightSway(), AT = createFightSway();

// The sway on `p` now, gated as fightSways() gates it. Good until the
// next call.
function swayOn(s, p) {
  if (!s || !s.fights || !s.fights.length || s.physics !== 2 || s.phase === "presnap" || p.id == null) return STILL;
  return fightSway(s, p.id, s.t || 0, O);
}

// `p` where he is drawn: `p` himself when he has no sway, else a spot
// good until the next call.
export function drawnAt(s, p) {
  const o = swayOn(s, p);
  if (!o.x && !o.y && !o.vx && !o.vy) return p;
  AT.x = p.x + o.x; AT.y = p.y + o.y; AT.vx = (p.vx || 0) + o.vx; AT.vy = (p.vy || 0) + o.vy;
  return AT;
}

// From `a` to `b` as drawn.
export function drawnDx(s, a, b) { const x = a.x + swayOn(s, a).x; return b.x + swayOn(s, b).x - x; }
export function drawnDy(s, a, b) { const y = a.y + swayOn(s, a).y; return b.y + swayOn(s, b).y - y; }
