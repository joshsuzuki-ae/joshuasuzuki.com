// What the menus lay over the stadium behind them: the window in the start
// menu, where the formation is aimed, and the shade under every other screen.
import { h } from "./kit.js";
import { playArt } from "./parts.js";
import { backdropCam, SHOT } from "./backdrop.js";

// The open part of the start menu's hero. Until the stadium is drawn a
// diagram stands in for it.
export const backdropWindow = (book) => h("div", { class: "qm-window", "aria-hidden": "true" }, h("div", { class: "qm-standin" }, playArt(book.id, 0)), h("i", { class: "qm-window-shade" }), h("i", { class: "qm-corners" }));

// Aims the formation at the open part of the screen's window. Returns the
// share of the screen's width it is seen through, or 0 with nothing to aim at.
export function aimBackdrop(root, s) {
  if (!s.window || !root) return 0;
  const r = s.window.getBoundingClientRect();
  const all = root.getBoundingClientRect();
  if (!r.width || !all.width) return 0;
  const fx = parseFloat(getComputedStyle(s.window).getPropertyValue("--fx")) || 0.5;
  // Midway between what sits at the top of the window and what sits at its foot.
  const [above, below] = s.between;
  const y = r.top - all.top + s.el.scrollTop + (above.offsetTop + above.offsetHeight + below.offsetTop) / 2;
  root.style.setProperty("--aim-x", ((r.left - all.left + r.width * fx) / all.width - 0.5).toFixed(3));
  root.style.setProperty("--aim-y", ((y / all.height - 0.5) || 0.001).toFixed(3));
  return Math.max(0.45, Math.min(1, r.width / all.width));
}

// `redraw()` has the still frame drawn again, `rebuild()` lines the formation
// up again from backdropSpot(). `info()` is what the menus know.
export function createBackdrop({ redraw, rebuild, info }) {
  let part = 1;
  return {
    // True when the camera has to move.
    aim(root, s) {
      const seen = aimBackdrop(root, s);
      if (seen) part = seen;
      return !!seen;
    },
    // A screen came up, or the menus closed (null).
    shown(root, s) {},
    cam: (cam, s, aim, aspect) => backdropCam(cam, s, aim, aspect, SHOT, part),
  };
}
