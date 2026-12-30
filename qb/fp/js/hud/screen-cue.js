// A quiet cue while a throw to the screen man would risk a flag, and the
// flag itself while the play runs out under it.
import { h } from "../../../js/ui/dom.js";
import { screenCue } from "../../../js/sim/engine.js";
import { icon } from "./kit.js";
import { findSpot } from "./live-spot.js";
import { createCueHold, practiceHint } from "./screen-cue-model.js";

export function createScreenCue(placer, { stage, app, calm, choice }) {
  const { layout, scale, placed, edge, fixed, size, put, topOf } = placer;
  const hold = createCueHold();
  let el = null;
  let label = null;
  let words = null;
  let shown = "";
  let ydSeen = "";

  const up = () => !!el && !el.hidden;

  function build() {
    label = h("b");
    words = h("span");
    el = h("div", { class: "hud-screen-cue hud-scaled", role: "status", hidden: true, dataset: { hudExtra: "screen" } }, icon("flag"), label, words);
    stage.append(el);
  }

  // The yardage readout slides in as the flag falls, so it is measured at
  // rest, and the cue moves when the readout grows.
  const ydEl = () => stage.querySelector("[data-yardage]");
  function ydSize(y) {
    return y && !y.hidden ? `${y.offsetWidth}x${y.offsetHeight}` : "";
  }
  function atRest(o) {
    const y = ydEl();
    if (!y || y.offsetParent !== stage) return o;
    const z = scale();
    const left = y.offsetLeft * z;
    const top = y.offsetTop * z;
    return { ...o, left, top, right: left + y.offsetWidth * z, bottom: top + y.offsetHeight * z };
  }

  function place() {
    if (!up()) return;
    layout.measure();
    const z = scale();
    const m = edge();
    const gap = 8 * z;
    ydSeen = ydSize(ydEl());
    const obs = fixed((n) => n === "screen").map((o) => (o.name === "yardage" ? atRest(o) : o));
    for (const n of ["radio", "banner"]) if (placed.has(n)) obs.push(placed.get(n));
    const { w, h: hh } = size(el, layout.w - 2 * m);
    const top = topOf(obs) + gap;
    const spot = findSpot({ w, h: hh, cx: layout.w / 2, y: top, dir: 1, bounds: { left: m, top, right: layout.w - m, bottom: layout.h - m }, obstacles: obs, gap });
    put("screen", el, spot.left, spot.top, w, hh);
  }

  function hide() {
    if (!up()) return;
    el.hidden = true;
    shown = "";
    placed.delete("screen");
    layout.rects.delete("screen");
  }

  // True when the cue changed and wants placing.
  function sync() {
    const s = app && app.state;
    const hint = s && !app.huddle ? practiceHint(s, app.game) : null;
    if (!s || (!hint && (!s.screen || !s.screen.rules)) || app.replay || app.sitSnap || app.sideline || (choice && !choice.hidden)) {
      hide();
      return false;
    }
    const c = hint || hold(s, screenCue);
    if (!c) {
      hide();
      return false;
    }
    const key = `${c.id}|${c.text}`;
    if (key === shown) return ydSize(ydEl()) !== ydSeen;
    if (!el) build();
    const fresh = el.hidden || el.dataset.cue !== c.id;
    shown = key;
    el.dataset.cue = c.id;
    label.textContent = c.label;
    words.textContent = c.text;
    el.hidden = false;
    if (fresh && !calm() && el.animate) el.animate(c.id === "flag" ? [{ opacity: 0, scale: 0.9 }, { opacity: 1, scale: 1 }] : [{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
    return true;
  }

  return { sync, place, up };
}
