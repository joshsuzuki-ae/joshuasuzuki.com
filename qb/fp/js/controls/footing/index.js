// Moving in the pocket and running (see ../host.js for the hooks). Here:
// the quiet cue that the line is near, for a quarterback steering himself.
import { createCue, LINE_AHEAD } from "./line.js";

// What the words keep clear of along the bottom.
const GUIDE = ".fp-guide";
const UNDER = `[data-actions] button, [data-bottom] button, .fp-pad-legend, [data-choice] > *, .fp-stick-base, ${GUIDE}`;
const GAP = 10;
const EDGE = 14;

// How far above the bottom edge the words sit so that nothing in `rects`
// lies under them. All in the stage's pixels.
export function liftOver(rects, w, h, half = 60, tall = 24) {
  let lift = EDGE;
  const low = rects.filter((r) => r.width > 0 && r.height > 0 && r.right > w / 2 - half && r.left < w / 2 + half && r.top > h / 2).sort((a, b) => b.top - a.top);
  for (const r of low) if (h - r.bottom < lift + tall) lift = Math.max(lift, h - r.top + GAP);
  return Math.round(lift);
}

export function create(host) {
  const { app, view, stage } = host;
  const doc = stage && stage.ownerDocument;
  if (!doc || !app || !view) return null;
  const cue = createCue();
  let el = null;
  let words = null;
  let drawn = 0;
  let age = 0;
  let guideAt = "";

  function build() {
    el = doc.createElement("div");
    el.className = "fp-line-cue";
    el.setAttribute("aria-hidden", "true");
    el.hidden = true;
    const bar = doc.createElement("i");
    words = doc.createElement("span");
    words.textContent = LINE_AHEAD;
    el.append(bar, words);
    stage.append(el);
  }

  // Where the tutorial's card is: it comes and moves while the cue is up.
  function guideNow() {
    const g = stage.querySelector(GUIDE);
    if (!g || g.hidden) return "";
    const r = g.getBoundingClientRect();
    return `${r.left} ${r.top} ${r.right} ${r.bottom}`;
  }

  function place(now) {
    age = 0;
    guideAt = now;
    const o = stage.getBoundingClientRect();
    const rects = [];
    for (const e of stage.querySelectorAll(UNDER)) {
      const r = e.getBoundingClientRect();
      rects.push({ left: r.left - o.left, right: r.right - o.left, top: r.top - o.top, bottom: r.bottom - o.top, width: r.width, height: r.height });
    }
    // (Measured, as the words grow on a tall screen.)
    const half = words.offsetWidth ? words.offsetWidth / 2 + 4 : 60;
    const tall = words.offsetHeight ? words.offsetHeight + 2 : 24;
    words.style.bottom = `${liftOver(rects, o.width, o.height, half, tall)}px`;
  }

  return {
    tick(dt) {
      const s = app.state;
      const on = !!s && !!s.free && view.mode === "helmet" && !app.replay && !app.sitSnap && !app.runFilm && !app.postPlay && !(host.held && host.held());
      if (!on && !drawn) return;
      const k = on ? cue.step(s, dt) : (cue.clear(), 0);
      const shown = Math.round(k * 50) / 50;
      if (shown) {
        const now = guideNow();
        if (!drawn || now !== guideAt || ++age > 10) {
          if (!el) build();
          el.hidden = false;
          place(now);
        }
      }
      if (shown === drawn) return;
      if (!shown) el.hidden = true;
      drawn = shown;
      el.style.opacity = String(shown);
    },
  };
}
