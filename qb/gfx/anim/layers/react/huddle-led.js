// A huddle break the game leads itself (frame.huddleBreak, from
// qb/fp/js/motion/huddle-break.js). Each man is drawn where the game has
// him and faces the way it says; what he stood off his huddle spot eases
// out over his first strides.
import { clamp, ramp, wrap } from "./kin.js";

export const ledBy = (F) => (F.frame && F.frame.huddleBreak) || null;

// Whether he stands off the end of the rows.
export const flanks = (B, c) => { const m = B.by.get(c.id); return !!m && !!m.flank; };

// Seconds a lineman takes to get down into his stance after such a walk.
export const settleOf = (A) => (A && A.mode === "huddle" && A.h && A.h.led && A.h.big ? 0.6 + 0.2 * A.h.led.w : 0);

export function leadHuddle(H, B, items, dt) {
  H.led = B; H.known = false;
  if (B.t >= 0 && !H.broke) { H.broke = true; H.since = 0; }
  else if (B.t < 0 && H.broke) H.broke = false;
  if (H.broke) H.since += dt;
  for (let i = 0; i < items.length; i++) {
    const it = items[i], p = it.p, c = H.by.get(p.id);
    if (!c) continue;
    if (c.side !== "O") { c.x = c.gx = it.x; c.y = c.gy = it.y; continue; }
    if (c.qb) { H.qx = p.x; H.qy = p.y; }
    const m = B.by.get(p.id);
    c.led = m || null;
    if (!H.broke || !m) { c.gx = c.x0 + c.ox; c.gy = c.y0 + c.oy; c.vx = c.vy = 0; c.moved = c.there = false; continue; }
    const keep = m.whole ? 1 - ramp(0, 0.8, m.u) : m.hopped ? 0 : (1 - 0.6 * ramp(0, 1, m.u / 0.3)) * (1 - ramp(0.3, 1, m.u));
    c.gx = p.x + c.ox * keep; c.gy = p.y + c.oy * keep;
    c.vx = p.vx || 0; c.vy = p.vy || 0;
    c.moved = m.moving || m.hopped || m.there;
    c.there = m.there;
    c.u2 = m.u;
    c.step = !!m.flank && m.whole;
    c.wait = m.t0 * 0.5;
    if (c.vx || c.vy) c.way = Math.atan2(c.vy, c.vx);
  }
  return true;
}

// The way he faces: the game's turn, begun from where he was drawn facing.
export function ledFace(B, c, ahead = 0) {
  const m = c.led, want = ahead ? m.lead : m.face;
  if (m.hopped) return want;
  const off = wrap(c.face - m.f0) * (1 - ramp(0, 1, clamp((B.t + ahead - m.t0) / m.tT, 0, 1)));
  return wrap(want + off);
}
