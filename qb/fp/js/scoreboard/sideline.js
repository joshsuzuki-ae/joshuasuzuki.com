// Stacks the banner and the card of the sideline view under the stadium's
// far screen and above the buttons. Placed once for each view and window
// size, so a drifting camera leaves them still. Steps both aside while a
// replay plays over the view.
import { CENTER_X } from "../../../js/sim/field.js";
import { stripUnder } from "./sideline-strip.js";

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

// The lit strip under the far screen, or null where there is none.
export function farStrip(picture, screen = farScreen(picture)) {
  return picture && picture.isNew && screen ? stripUnder(picture.world.world, screen) : null;
}

const gapOf = (view) => Math.round(Math.max(10, Math.min(28, view * 0.03)));
// Room kept under a strip, and the share of its drop below the screen
// that the camera's slow push in may add (camera/sideline.js).
const stripGap = (view) => Math.round(Math.max(8, Math.min(16, view * 0.015)));
const PUSH = 0.06;

// Where the stack starts, in pixels from the top of the picture.
//   foot    bottom of the screen, or null
//   top     bottom of the top bar
//   bottom  top of the buttons
//   height  of banner and card together
//   under   bottom of the strip below the screen, cleared when there is room
export function stackTop({ foot, top, bottom, height, view, under = null }) {
  const gap = gapOf(view);
  const least = top + 10;
  const most = Math.max(least, bottom - 12 - height);
  let want = Math.max(view * 0.43, foot === null ? 0 : foot + gap);
  if (under !== null && under + stripGap(view) <= most) want = Math.max(want, Math.ceil(under + stripGap(view)));
  return Math.round(Math.max(least, Math.min(most, want)));
}

// The card's layouts, roomiest first (scoreboard-sideline.css).
export const FITS = Object.freeze(["", "snug", "tight"]);

// Which layout to use and where. `measure(fit)` gives the card's height in
// that layout. The card tightens one step to clear the strip, and as far
// as it must to clear the screen.
export function fitStack({ foot, under = null, top, bottom, lead, view, measure, fits = FITS }) {
  const room = (from) => bottom - 12 - from - lead;
  const belowScreen = room(Math.max(top + 10, foot === null ? 0 : foot + gapOf(view)));
  const belowStrip = under === null ? -Infinity : room(Math.ceil(under + stripGap(view)));
  const heights = [];
  const at = (i) => (heights[i] ??= measure(fits[i]));
  let pick = -1;
  for (let i = 0; i < Math.min(2, fits.length) && pick < 0; i++) if (under !== null && at(i) <= belowStrip) pick = i;
  for (let i = 0; i < fits.length && pick < 0; i++) if (at(i) <= belowScreen) pick = i;
  if (pick < 0) pick = fits.length - 1;
  const height = at(pick);
  measure(fits[pick], true);
  return { fit: fits[pick], height, top: stackTop({ foot, top, bottom, height: lead + height, view, under }) };
}

export function createSidelinePlacer({ stage, banner, card }) {
  let key = "", of = null, size = "";
  // The view last shown, the banner it came with, and whether a replay is over it.
  let seen = null, kept = null, away = false, back = false;

  function forget() {
    seen = null; kept = null; away = false; back = false;
    if (card && card.hasAttribute("data-sl-fit")) card.removeAttribute("data-sl-fit");
  }
  function clear() {
    forget();
    if (!of) return;
    of = null; key = "";
    stage.classList.remove("sb-placed");
  }
  function meet(view) {
    if (view === seen) return;
    forget();
    seen = view;
  }
  function remember() {
    if (!kept && banner && !banner.hidden) kept = banner.firstElementChild;
  }
  // The replay is over: the card and the banner the view came with return.
  function restore() {
    away = false;
    card.hidden = false;
    if (kept && banner.hidden && banner.firstElementChild === kept) banner.hidden = false;
  }

  // `clearOf`: { top, bottom } as main.js measures them. `z`: the HUD's scale.
  function place(view, picture, clearOf, z = 1) {
    if (view && card && picture && (view === seen || !card.hidden)) {
      meet(view);
      // Only the sideline's own frames are placed, so a replay has ended.
      if (away) { restore(); back = true; }
      remember();
    }
    if (!view || !card || card.hidden || !picture) return clear();
    const screen = farScreen(picture);
    const { w, h } = picture.size;
    const big = banner.hidden ? null : banner.firstElementChild;
    const now = `${w}|${h}|${z}|${!!big}|${screen ? screen.at.join() : ""}`;
    // Until the buttons are back from the replay, the stack keeps its place.
    if (back && of === view && now === size) return;
    const k = `${now}|${Math.round(clearOf.top)}|${Math.round(clearOf.bottom)}`;
    if (of === view && k === key) return;
    of = view; key = k; size = now;
    stage.classList.add("sb-placed");
    const tone = big && ["good", "bad"].find((t) => big.classList.contains(t));
    if (tone) card.setAttribute("data-tone", tone); else card.removeAttribute("data-tone");
    const gap = h <= 520 ? 6 : 8;
    const bh = big ? big.offsetHeight : 0;
    const foot = screenFoot(picture, screen);
    let under = screenFoot(picture, farStrip(picture, screen));
    if (under !== null && foot !== null) under = under > foot ? under + (under - foot) * PUSH : null;
    const wear = (fit) => { if (fit) card.setAttribute("data-sl-fit", fit); else if (card.hasAttribute("data-sl-fit")) card.removeAttribute("data-sl-fit"); };
    const { top } = fitStack({
      foot, under, top: clearOf.top, bottom: h - clearOf.bottom, lead: bh + (bh ? gap : 0), view: h,
      measure: (fit, last) => { wear(fit); return last ? 0 : card.getBoundingClientRect().height; },
    });
    stage.style.setProperty("--sb-top", `${top}px`);
    stage.style.setProperty("--sb-card", `${((top + bh + (bh ? gap : 0)) / z).toFixed(1)}px`);
  }

  // Called on each refresh while a sideline view is up, also under a replay.
  function shown(app) {
    const view = app && app.sideline;
    if (!view || !card || !banner) return;
    meet(view);
    back = false;
    if (app.replay || app.loopReplay) {
      if (away) return;
      // A replay begun before the view was first refreshed: the banner it hid is the one meant to stay.
      if (!kept && banner.hidden && banner.classList.contains("stay")) kept = banner.firstElementChild;
      away = true;
      card.hidden = true;
      return;
    }
    if (away) restore();
    remember();
  }
  return { place, clear, shown };
}
