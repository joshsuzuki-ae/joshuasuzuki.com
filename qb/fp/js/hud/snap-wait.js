// While an armed snap waits on pre-snap motion, the Snap armed button
// fills as the snap comes near. Who it waits for is in its second line
// (waitWords, set in presnap.js).
import { createWait, readWait } from "./snap-wait-model.js";

export function createSnapWait({ app, actions }) {
  const W = createWait();
  let el = null, shown = -1;

  function clear() {
    if (el) { el.style.removeProperty("--sw"); el.removeAttribute("data-fill"); }
    el = null; shown = -1;
  }

  return {
    tick() {
      const s = app.state;
      readWait(W, s && !app.huddle ? s : null);
      if (!W.of) { if (el) clear(); return; }
      if (!el || !el.isConnected || !el.classList.contains("wait")) {
        clear();
        el = actions.querySelector('.ps-btn.go.wait[data-act="go"]');
        if (!el) return;
        el.setAttribute("data-fill", "");
      }
      const q = Math.round(W.k * 100);
      if (q === shown) return;
      shown = q;
      el.style.setProperty("--sw", `${q}%`);
    },
  };
}
