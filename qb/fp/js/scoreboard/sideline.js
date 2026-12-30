// Stacks the banner and the card of the sideline view under the stadium's
// far screen and above the buttons. Placed once for each view and window
// size, so a drifting camera leaves them still.
import { CENTER_X } from "../../../js/sim/field.js";

// The far screen of the standard stadium (gameday/stadium.js).
export const STANDARD_SCREEN = Object.freeze({ at: [CENTER_X, 173.8, 43.2 + 7.1], w: 46, h: 14.2 });

export function farScreen(picture) {
  if (!picture) return null;
  if (picture.isNew) return (picture.world && picture.world.world && picture.world.world.board) || null;
  return STANDARD_SCREEN;
}

// The lowest point of the screen in the picture, or null out of view.
export function screenFoot(picture, screen) {
  if (!screen) return null;
  const [x, y, z] = screen.at;
  let foot = null;
  for (const dx of [-0.5, 0, 0.5]) {
    const p = picture.screen(x + dx * screen.w, y, z - screen.h / 2);
    if (p && (foot === null || p.y > foot)) foot = p.y;
  }
  return foot;
}

// Where the stack starts, in pixels from the top of the picture.
//   foot    bottom of the screen, or null
//   top     bottom of the top bar
//   bottom  top of the buttons
//   height  of banner and card together
export function stackTop({ foot, top, bottom, height, view }) {
  const gap = Math.round(Math.max(10, Math.min(28, view * 0.03)));
  const least = top + 10;
  const most = Math.max(least, bottom - 12 - height);
  const want = Math.max(view * 0.43, foot === null ? 0 : foot + gap);
  return Math.round(Math.max(least, Math.min(most, want)));
}

export function createSidelinePlacer({ stage, banner, card }) {
  let key = "", of = null;
  function clear() {
    if (!of) return;
    of = null; key = "";
    stage.classList.remove("sb-placed");
  }
  // `clearOf`: { top, bottom } as main.js measures them. `z`: the HUD's scale.
  function place(view, picture, clearOf, z = 1) {
    if (!view || !card || card.hidden || !picture) return clear();
    const screen = farScreen(picture);
    const { w, h } = picture.size;
    const big = banner.hidden ? null : banner.firstElementChild;
    const k = `${w}|${h}|${z}|${Math.round(clearOf.top)}|${Math.round(clearOf.bottom)}|${!!big}|${screen ? screen.at.join() : ""}`;
    if (of === view && k === key) return;
    of = view; key = k;
    stage.classList.add("sb-placed");
    const tone = big && ["good", "bad"].find((t) => big.classList.contains(t));
    if (tone) card.setAttribute("data-tone", tone); else card.removeAttribute("data-tone");
    const gap = h <= 520 ? 6 : 8;
    const bh = big ? big.offsetHeight : 0;
    const ch = card.getBoundingClientRect().height;
    const top = stackTop({ foot: screenFoot(picture, screen), top: clearOf.top, bottom: h - clearOf.bottom, height: bh + (bh ? gap : 0) + ch, view: h });
    stage.style.setProperty("--sb-top", `${top}px`);
    stage.style.setProperty("--sb-card", `${((top + bh + (bh ? gap : 0)) / z).toFixed(1)}px`);
  }
  // Called on each refresh while a sideline view is up, also under a replay.
  function shown(app) {}
  return { place, clear, shown };
}
