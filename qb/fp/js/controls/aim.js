// Which receiver a press is for. One answer serves the highlight, the click
// and the Space key, so the lit tag is always the man the ball goes to.
// (Where the engine is told his eyes are stays with the head's own heading.)
import { angleDiff, eligible, shouldCancelHoldThrow, HOLD_CHIP_PAD, HOLD_DRAG_PX } from "../view.js";

export const AIM = Object.freeze({
  reach: 68, // pixels from a tag that still mean its man
  keep: 14, // and this much further for the man already lit
  cone: 0.42, // radians off the middle of the view in which the nearest man is lit while the arrow keys steer
  stick: 0.05, // radians the lit man is favored by, so two close men don't flicker
  onChip: 26, // this close to a tag, the tag wins over a body behind it
  offChipSlack: 44, // pixels a press that began beside the tag may wander
  letGo: 40, // pixels the pointer moves before a man picked with Tab is given up
});

const inBody = (b, x, y, pad = 0) => !!b && y >= b.top - pad && y <= b.bottom + pad && Math.abs(x - b.x) <= b.halfW + pad;

// The man under or beside the pointer, or null. `was` is the id lit before.
export function pickTarget(marks, x, y, reach = AIM.reach, was = null) {
  let chip = null;
  let chipD = Infinity;
  let chipCost = Infinity;
  let body = null;
  let bodyCost = Infinity;
  for (const m of marks) {
    const mine = m.id === was;
    const d = Math.hypot(m.x - x, m.y - y);
    if (d < reach + (mine ? AIM.keep : 0)) {
      const cost = d - (mine ? 10 : 0);
      if (cost < chipCost) {
        chipCost = cost;
        chip = m;
        chipD = d;
      }
    }
    const b = m.body;
    if (inBody(b, x, y, mine ? 6 : 0)) {
      const cost = Math.abs(x - b.x) + Math.abs(y - (b.top + b.bottom) / 2) * 0.25 - (mine ? 10 : 0);
      if (cost < bodyCost) {
        bodyCost = cost;
        body = m;
      }
    }
  }
  // Squarely on one man's jersey, with another's tag off to the side: the jersey.
  if (chip && body && chip !== body && chipD > AIM.onChip && Math.abs(x - body.body.x) <= body.body.halfW * 0.7) return body;
  return chip || body;
}

// The man nearest the middle of the view, among those in the picture when
// any are given. `seen` is a Set of ids, or null for everyone.
export function centeredTarget(s, yaw, { was = null, seen = null, cone = AIM.cone } = {}) {
  let best = null;
  let bestCost = Infinity;
  for (const p of s.offense) {
    if (!eligible(s, p) || (seen && !seen.has(p.id))) continue;
    const d = Math.abs(angleDiff(yaw, Math.atan2(p.y - s.qb.y, p.x - s.qb.x)));
    const mine = p.id === was;
    if (d >= cone + (mine ? AIM.stick : 0)) continue;
    const cost = d - (mine ? AIM.stick : 0);
    if (cost < bestCost) {
      bestCost = cost;
      best = p;
    }
  }
  return best;
}

// Everyone he can throw to, left to right as the quarterback sees them.
export function cycleOrder(s) {
  return s.offense
    .filter((p) => eligible(s, p))
    .map((p) => ({ id: p.id, off: angleDiff(Math.PI / 2, Math.atan2(p.y - s.qb.y, p.x - s.qb.x)) }))
    .sort((a, b) => b.off - a.off)
    .map((m) => m.id);
}

// The next man across the field from the one lit: `way` 1 to the right, -1 to
// the left, around again at the end. `order` holds one round of presses to
// the order it began with, so two men crossing don't bring one back.
export function cycleTarget(s, was, way = 1, order = null) {
  let men = cycleOrder(s);
  if (order) men = [...order.filter((id) => men.includes(id)), ...men.filter((id) => !order.includes(id))];
  if (!men.length) return null;
  const i = men.indexOf(was);
  if (i < 0) {
    const first = s.reads && s.reads.map((r) => s.byId[r.id]).find((p) => eligible(s, p));
    return first || s.byId[men[0]];
  }
  return s.byId[men[(i + way + men.length) % men.length]];
}

// The heading, off downfield, that brings a man comfortably into view, or
// null when he already is.
export function yawToShow(s, p, lookYaw, half, limit) {
  const off = angleDiff(Math.PI / 2, Math.atan2(p.y - s.qb.y, p.x - s.qb.x));
  const room = half * 0.6;
  const gap = off - lookYaw;
  if (Math.abs(gap) <= room) return null;
  return Math.max(-limit, Math.min(limit, off - Math.sign(gap) * room * 0.6));
}

// Whether a press has been dragged off. One that began on the tag or on open
// grass, where a drag is more likely meant to turn the head, keeps the tag's
// own rule; one that began beside the tag or on the jersey gets the same
// room around where it began.
export function draggedOff({ downX, downY, x, y, rect = null, onChip = true, open = false }) {
  if (onChip || open) return shouldCancelHoldThrow({ downX, downY, x, y, rect });
  if (!Number.isFinite(downX) || !Number.isFinite(downY) || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  return shouldCancelHoldThrow({ downX, downY, x, y, rect, moveThreshold: Math.max(HOLD_DRAG_PX, AIM.offChipSlack), pad: HOLD_CHIP_PAD });
}

// The man whose jersey a thumb tapped, for a tap that missed every tag. Only
// from the helmet to the waist, and narrower than the mouse's box, so a tap
// on grass beside him or at his feet stays a miss.
export function tappedBody(marks, x, y, floor = Infinity) {
  if (y > floor) return null;
  let best = null;
  let cost = Infinity;
  for (const m of marks) {
    const b = m.body;
    if (!b) continue;
    const tall = b.bottom - b.top - 24;
    if (y < b.top + 8 || y > b.top + 12 + Math.max(24, tall * 0.6)) continue;
    const d = Math.abs(x - b.x);
    if (d <= Math.max(16, Math.min(b.halfW, tall * 0.24)) && d < cost) {
      cost = d;
      best = m;
    }
  }
  return best;
}

export function insideRect(rect, x, y, pad = 0) {
  return !!rect && rect.width > 0 && x >= rect.left - pad && x <= rect.right + pad && y >= rect.top - pad && y <= rect.bottom + pad;
}

// Presses that were meant for the moment before. A double click on Snap, the
// click that brings the window back, or a second tap of Space right behind
// the one that snapped the ball should not throw it. `keepKey` is the shorter
// guard on an option, where Space right after the snap keeps the ball.
export const GUARD = Object.freeze({ echo: 350, echoPx: 24, focus: 250, key: 220, keepKey: 90, nearDock: 16 });

export function createGuard() {
  return { press: null, key: -Infinity, focus: -Infinity };
}
// A press that moved the game on (snapped, skipped, closed something).
export function notePress(g, x, y, at) {
  g.press = { x, y, at };
}
export function strayPress(g, x, y, at) {
  if (at - g.focus >= 0 && at - g.focus < GUARD.focus) return true;
  const p = g.press;
  return !!p && at - p.at >= 0 && at - p.at < GUARD.echo && Math.hypot(x - p.x, y - p.y) <= GUARD.echoPx;
}
export const strayKey = (g, at, within = GUARD.key) => at - g.key >= 0 && at - g.key < within;
