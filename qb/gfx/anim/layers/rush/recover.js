// A beaten blocker running after the man who beat him, where his set
// (pairs/fight/set.js) does not have him: a back chasing faster than the
// game keeps him in a blocking pose. layers/trench.js reads this so that
// he runs with pumping arms and does not square up to block again.
import { clamp, smooth, wrap, spring } from "../../locomotion/math.js";
import { beatenBy } from "./read.js";

const MOST = 3;

export const createRecover = () => ({ by: null, at: { t: -1 }, w: { x: 0, v: 0 }, lead: { x: 0, v: 0 }, x: 0, y: 0, seen: false });

const go = (sp, goal, half, dt, fresh) => {
  if (fresh) { sp.x = goal; sp.v = 0; return goal; }
  return spring(sp, goal, half, dt);
};

// Finds who beat him and where that man is drawn. `items` holds only the
// men in sight.
export function trackRecover(V, m, s, items, t, cut) {
  if (cut) { V.by = null; V.at.t = -1; V.w.x = V.w.v = V.lead.x = V.lead.v = 0; }
  V.seen = false;
  const p = m.it.p;
  if (s.phase !== "live" || !p.block) { V.by = null; return; }
  const d = beatenBy(s, p, MOST, t, V.at);
  V.by = d ? d.id : null;
  if (!d || !items) return;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.p && it.p.id === V.by) { V.x = it.x; V.y = it.y; V.seen = true; return; }
  }
}

// How much he is chasing: 0..1, eased.
export function chaseOf(V, m, t, dt, fresh) {
  const I = m.intent;
  let g = 0;
  if (V.seen) {
    const dx = V.x - I.x, dy = V.y - I.y, d = Math.sqrt(dx * dx + dy * dy) || 1e-3, v = I.speed;
    const along = v > 0.3 ? (dx * I.vx + dy * I.vy) / (d * v) : 0;
    g = smooth(0, 0.5, along) * smooth(1, 2.2, v / m.frame.k) * (1 - smooth(MOST - 0.8, MOST, t - V.at.t));
  }
  return clamp(go(V.w, g, 0.1, dt, fresh), 0, 1);
}

// Turns his hips along the way he chases.
export function steerRecover(V, m, face, dt, fresh, w) {
  const I = m.intent;
  let lead = 0;
  if (V.seen && V.w.x > 0.01 && I.speed > 1) lead = clamp(wrap(Math.atan2(I.vy, I.vx) - face), -1.2, 1.2) * V.w.x * w;
  return go(V.lead, lead, 0.1, dt, fresh);
}
