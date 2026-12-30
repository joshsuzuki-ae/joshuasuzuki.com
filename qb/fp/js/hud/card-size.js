// How large the play card is drawn and where it sits.
import { CARD_FRAME } from "../play-card.js";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Sizes the play card for the room it has. Returns `pick(limit)`: the box
// for a card at most `limit` wide.
export function cardSizer({ w, h, shape, L, ceil, full, floor, overDock, floorFor, card, touch }) {
  const head = (touch ? CARD_FRAME.headTouch : CARD_FRAME.head) + CARD_FRAME.border;
  const facts = !card || card.facts !== false;

  const box = (cw, dh, y, expanded, side) => {
    const extraW = CARD_FRAME.border + (side && facts ? CARD_FRAME.factsSide : 0);
    const extraH = head + (expanded && !side && facts ? CARD_FRAME.facts : 0);
    dh = Math.round(dh);
    return { left: L, bottom: Math.round(h - y), w: Math.round(cw), h: dh + extraH, dw: Math.round(cw) - extraW, dh, side, expanded };
  };

  const compact = (limit = full) => {
    const cw = Math.min(limit, shape === "short" ? 240 : shape === "narrow" ? 288 : clamp(Math.round(w * 0.21), 280, 300));
    const y = floorFor(cw);
    const dh = Math.min(Math.round((cw - 2) * (shape === "narrow" ? 0.52 : 0.56)), y - ceil - head);
    return box(cw, Math.max(100, dh), y, false, false);
  };

  const large = (limit = full) => {
    const side = shape === "short";
    const extraW = CARD_FRAME.border + (side && facts ? CARD_FRAME.factsSide : 0);
    const extraH = head + (!side && facts ? CARD_FRAME.facts : 0);
    const ratio = side ? 0.56 : shape === "narrow" ? 0.58 : 0.56;
    // On a short laptop window the large card leaves the middle of the field open.
    const most = Math.min(limit, side ? 440 : shape === "wide" ? clamp(Math.round(h * 0.58), 420, 490) : 580);
    const fit = (y) => {
      // A tall phone keeps a strip for the radio above the card.
      const room = y - ceil - extraH - (shape === "narrow" ? 120 : 0);
      const dh = Math.max(100, Math.min(room, (most - extraW) * ratio));
      const cw = Math.min(most, Math.max(300, Math.ceil(dh / ratio + extraW)));
      return box(cw, dh, y, true, side);
    };
    const low = fit(floor);
    return floorFor(low.w) === floor ? low : fit(overDock);
  };

  const pick = (limit) => {
    if (!card.expanded) return compact(limit);
    const big = large(limit);
    return limit < full && big.dw < 340 ? compact(limit) : big;
  };

  return pick;
}
