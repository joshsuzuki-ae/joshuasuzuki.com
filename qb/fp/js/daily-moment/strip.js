// The strip under the score bug that names a Daily snap's moment before the
// snap: "TWO-MINUTE DRILL · Down 4 · 1:32 Q4". It hangs from the top bar, so
// it grows with the bug, and the radio and tags keep clear of it.
import { momentWords, MOMENT_SEP } from "../../../js/ui/daily-moment.js";
import { radioShape } from "../hud/radio-spot.js";

// Fixed pieces that may reach up into the strip's place. The strip gives way.
const YIELDS_TO = "[data-play], .fp-drawer, .fp-menu, [data-panel]";
const GAP = 4;

// What the strip says now, or null while it is away. It stays at the line on
// a wide screen; on a phone that corner is needed for the read.
export function stripWords(app, w = 1280, h = 720) {
  const s = app && app.state, g = app && app.game;
  if (!s || !g || g.mode !== "daily" || s.phase !== "presnap") return null;
  if (app.replay || app.loopReplay || app.sideline || app.sitSnap) return null;
  if (!app.huddle && radioShape(w, h) !== "wide") return null;
  return momentWords(app.scenario);
}

// Changes that call for another look at the strip between refreshes.
export const stripWatched = (app) => (app.scenario && app.scenario.moment ? [!!app.huddle, !!app.replay] : []);

export const crowded = (a, others, gap = GAP) => others.some((b) => a.left < b.right + gap && a.right > b.left - gap && a.top < b.bottom + gap && a.bottom > b.top - gap);

export function createMomentStrip({ app, stage, bar, bug }) {
  let el = null, said = "", want = false, box = null;

  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    n.setAttribute("class", cls);
    if (text !== undefined) n.textContent = text;
    return n;
  };
  // The stage's size is read only where it decides, since reading it lays the page out.
  const words = () => {
    const w = stripWords(app);
    if (!w || app.huddle) return w;
    return radioShape(stage.clientWidth || 1280, stage.clientHeight || 720) === "wide" ? w : null;
  };

  // The HUD's layout watches the bar's class, not what hangs inside it.
  const nudge = () => bar.classList.toggle("dm-moved");
  function setShown(on) {
    if (el.hidden === !on) return;
    el.hidden = !on;
    nudge();
  }

  function settle() {
    if (!want || !box || !bug.firstChild) return setShown(false);
    const others = [];
    for (const o of stage.querySelectorAll(YIELDS_TO)) {
      if (o.hidden || (o.checkVisibility && !o.checkVisibility({ visibilityProperty: true }))) continue;
      const r = o.getBoundingClientRect();
      if (r.width >= 1 && r.height >= 1) others.push(r);
    }
    setShown(!crowded(box, others));
  }

  function build() {
    el = make("div", "dm-strip");
    el.setAttribute("data-hud-extra", "moment");
    el.hidden = true;
    bar.append(el);
    const card = stage.querySelector("[data-play]");
    if (typeof MutationObserver === "function") {
      const mo = new MutationObserver(() => { if (want) settle(); });
      // Leaving a game empties the bug without another refresh.
      new MutationObserver(() => { if (!bug.firstChild) { want = false; setShown(false); } }).observe(bug, { childList: true });
      mo.observe(stage, { childList: true });
      if (card) mo.observe(card, { attributes: true, attributeFilter: ["hidden", "class", "style"] });
    }
    if (typeof ResizeObserver === "function") {
      if (card) new ResizeObserver(() => { if (want) settle(); }).observe(card);
      new ResizeObserver(() => { if (want) fit(); }).observe(bar);
    }
  }

  function fill(w) {
    const sep = () => make("span", "dm-sep", MOMENT_SEP);
    const kids = [make("b", "dm-title", w.title)];
    const facts = [];
    if (w.standing) facts.push(sep(), make("span", "dm-standing", w.standing));
    if (w.time) {
      const t = make("span", "dm-time");
      if (w.hurry) t.setAttribute("data-late", "");
      if (w.clock) t.append(make("span", "dm-clock", w.clock));
      if (w.clock && w.quarter) t.append(" ");
      if (w.quarter) t.append(make("span", "dm-q", w.quarter));
      facts.push(sep(), t);
    }
    if (facts.length) {
      const f = make("span", "dm-facts");
      f.append(...facts);
      kids.push(f);
    }
    while (el.firstChild) el.removeChild(el.firstChild);
    el.append(...kids);
  }

  // One line where it fits, tighter type next, then the facts on a second row.
  function fit() {
    // Measured again when the bar is back on screen.
    if (!bar.clientWidth) { box = null; return setShown(false); }
    const was = el.hidden;
    el.hidden = false;
    const room = bar.clientWidth;
    const right = bar.querySelector(".fp-top-right");
    for (const k of ["", "tight", "rows"]) {
      if (k) el.setAttribute("data-fit", k);
      else el.removeAttribute("data-fit");
      if (k === "rows" || el.offsetWidth <= room) break;
    }
    // On a touch screen the menu button stands taller than the bug.
    let top = bug.offsetTop + bug.offsetHeight;
    if (right && el.offsetWidth + GAP > right.offsetLeft) top = Math.max(top, right.offsetTop + right.offsetHeight);
    el.style.setProperty("--dm-top", `${top}px`);
    const r = el.getBoundingClientRect();
    const moved = !box || r.right !== box.right || r.bottom !== box.bottom || r.top !== box.top;
    box = r;
    el.hidden = was;
    settle();
    if (moved && !el.hidden && !was) nudge();
  }

  function show(force = false) {
    if (!bar || !bug || !stage) return;
    const w = words();
    if (!w) {
      want = false;
      if (el) setShown(false);
      return;
    }
    if (!el) build();
    const fresh = !want || w.text !== said;
    want = true;
    if (w.text !== said) {
      said = w.text;
      fill(w);
    }
    if (fresh || force || !box) fit();
    else settle();
    // The bug takes its own fit right after this.
    if (fresh && !force) queueMicrotask(() => { if (want) fit(); });
  }

  return { show: () => show(), fit: () => show(true) };
}
