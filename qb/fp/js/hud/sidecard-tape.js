// The Situation card steps aside while a teach tape plays.
//
// main.js keeps the card up at a try choice even under a tape. It shows the
// panel and fills it again whenever a tape starts or ends, so hiding the
// panel as it is filled lasts exactly as long as the tape. `hidden` also
// keeps the camera from making room for a card nobody sees.

const away = new WeakSet();

// True when the card is held back for the tape.
export function stepAside(app, doc = globalThis.document) {
  const panel = doc && typeof doc.querySelector === "function" ? doc.querySelector("[data-panel]") : null;
  if (!panel) return false;
  // The breakdown panel is left to itself.
  if (!panel.classList.contains("rs-drive")) {
    away.delete(panel);
    return false;
  }
  if (app && app.replay) {
    panel.hidden = true;
    away.add(panel);
    return true;
  }
  if (away.delete(panel)) panel.hidden = false;
  return false;
}
