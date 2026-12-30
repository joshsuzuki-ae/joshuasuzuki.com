// After the whistle: the result, its grade and breakdown, and the replay controls.
// The bar is built once a play and patched in place after that.
import { setText, setAttr, show, button, chip } from "./result-kit.js";
import { h, kbd, clear } from "../../../js/ui/dom.js";
import { cue, icon } from "./kit.js";
import { keyCode } from "../controls/keys.js";
import { outcomeOf, gradeOf, reasonOf, screenLower } from "./result-model.js";
import { flagMark, flagLines, lowerLines } from "./screen-card.js";
import { createDeck } from "./result-transport.js";
import { createTools, nextSubOf } from "./tools-result.js";
import { createPanel } from "./result-breakdown.js";
import { createTapeView } from "./result-tape-view.js";

export const part = "result";
export { cue };

function headline(o) {
  return [
    o.flag ? flagMark() : null,
    h("strong", { class: `rs-what${o.tone ? ` ${o.tone}` : ""}`, text: o.title }),
    o.yards ? h("span", { class: "rs-yds hud-num" }, o.yards, h("small", { text: o.yards === "+1" || o.yards === "-1" ? "yd" : "yds" })) : null,
    o.target ? h("span", { class: "rs-to" }, h("small", { text: "to" }), h("b", { class: "rs-man", text: o.target })) : null,
    ...o.tags.map((t) => chip(t.text, t.tone)),
  ].filter(Boolean);
}

// host: { app, flow, bar, panel, scroll, foot, tapeEl, lowerEl, dt, now(),
//   keysFree(), active(), speed(), dragging(on?), toggleBreakdown(), toggleSpeed(),
//   primary(), toggleCam(), cam(), stopTape(), eyes(s), footprint(s),
//   scrubbed(), redraw(), refresh(), quiet(), layout, scale(), drive(), setSpeed(v) }
export function createResultHud(host) {
  const { app, flow, bar, panel, scroll, foot, tapeEl, lowerEl, dt } = host;
  bar.classList.add("rs-slab");
  lowerEl.classList.add("rs-lower");

  // ---------------------------------------------------------------- the bar
  const line = h("div", { class: "rs-line" });
  const why = h("p", { class: "rs-reason" });
  const cov = h("span", { class: "rs-cov" });
  const gradeNum = h("b", { class: "hud-num" });
  const gradeWord = h("span");
  const grade = h("div", { class: "fp-all22-grade rs-grade", role: "status" }, h("small", { class: "rs-grade-name", text: "Decision grade" }), gradeNum, gradeWord);
  const more = button("rs-more", { dataset: { breakdownBtn: "" }, "aria-expanded": "false", "aria-keyshortcuts": "B", onclick: () => host.toggleBreakdown() }, icon("list"), h("span", { text: "Breakdown" }), kbd("B"));
  const nextLabel = h("span");
  const nextSub = h("small", { class: "hud-num" });
  const next = button("primary rs-next", { "aria-keyshortcuts": "Space", onclick: () => host.primary() }, h("span", { class: "rs-next-text" }, nextLabel, nextSub), kbd("Space"));
  const actions = h("div", { class: "rs-actions" }, more, next);
  const top = h("div", { class: "rs-top" }, h("div", { class: "rs-say" }, h("div", { class: "rs-headline" }, line, h("div", { class: "rs-covbox" }, cov)), why), grade, actions);

  const reel = createDeck(host, () => !bar.hidden && !!builtFor);
  const tools = createTools({ actions, top, next, host });
  const root = h("div", { class: "rs-root" }, reel.shot, top, reel.deck, tools.el);

  let builtFor = null;
  let said = {};

  function sync() {
    if (film.active()) return film.syncTape();
    reel.sync();
  }

  // ----------------------------------------------------------- fill the bar
  // v: { s, entry, grading, slow, open, next: { label, sub, quiet, runoff, done } | null, tools: [el] | null, over }
  function render(v) {
    const { s, entry } = v;
    reel.watchAngles();
    if (builtFor !== s || root.parentNode !== bar) {
      builtFor = s;
      said = {};
      tools.reset();
      reel.reset();
      clear(bar).append(root);
      bar.classList.remove("enter");
      bar.classList.add("enter");
    }
    const overKind = v.over ? v.over.kind : "";
    if (said.entry !== entry || said.grading !== v.grading || said.slow !== v.slow || said.over !== overKind) {
      said = { entry, grading: v.grading, slow: v.slow, over: overKind };
      const mode = app && app.game ? app.game.mode : "";
      const o = outcomeOf(s, entry, { over: v.over, mode });
      const g = entry ? gradeOf(entry.grade) : null;
      const r = g ? reasonOf(s, entry, { over: v.over, mode }) : null;
      const flag = r && r.screen ? r.screen : null;
      // A tag the reason goes on to explain is left to the reason.
      if (r) o.tags = o.tags.filter((t) => !(r.link && o.kind === "incomplete" && !t.tone) && !r.text.toLowerCase().includes(t.text.toLowerCase()));
      if (flag) o.tags = o.tags.filter((t) => t.tone !== "warn");
      why.classList.toggle("rs-flagged", !!flag);
      why.classList.toggle("rs-flag-on", !!(flag && flag.foul));
      clear(line).append(...headline(o));
      bar.dataset.tier = g ? g.tier : "none";
      bar.dataset.kind = o.kind;
      bar.classList.toggle("rs-wait", !!v.grading);
      setText(cov, (entry && entry.grade.coverage) || (v.grading ? "" : s.coverageName || ""));
      show(grade, !!(g || v.grading));
      grade.className = `fp-all22-grade rs-grade ${g ? `g-${g.tier}` : "grading"}`;
      if (g) {
        setText(gradeNum, g.text);
        setText(gradeWord, g.label);
        grade.setAttribute("aria-label", `Decision grade ${g.text}, ${g.label}`);
        clear(why).append(...(flag && flag.foul ? flagLines(flag) : r.link ? [r.text, " ", h("span", { class: "rs-link" }, h("i", { "aria-hidden": "true" }), r.link)] : r.tag ? [h("span", { class: "rs-qual", text: r.tag }), " ", r.text] : [r.text]));
        why.title = flag && flag.foul ? "" : r.full;
      } else {
        setText(gradeNum, "");
        setText(gradeWord, v.slow ? "Still grading…" : "Grading…");
        grade.setAttribute("aria-label", gradeWord.textContent);
        clear(why).append(v.grading ? (v.slow ? "The answer key for your calls is still being worked out." : "Checking this play against the answer key.") : "");
        why.title = "";
      }
      show(why, !!why.firstChild && why.textContent !== "");
    }

    show(more, !!(entry || v.grading));
    if (more.disabled !== !!v.grading) more.disabled = !!v.grading;
    setAttr(more, "aria-expanded", String(!!v.open));

    show(next, !!v.next);
    if (v.next) {
      setText(nextLabel, v.next.label);
      const sub = nextSubOf(v.next);
      setText(nextSub, sub || "");
      show(nextSub, !!sub);
      next.classList.toggle("primary", !v.next.quiet);
      if (next.disabled !== !!v.grading) next.disabled = !!v.grading;
    }

    reel.render(v);
    tools.render(v);
    // Upright, the deck and the actions share their rows when both are there.
    root.classList.toggle("joined", !reel.deck.hidden && !root.classList.contains("choosing") && [...actions.children].some((b) => !b.hidden));
  }

  function close() {
    if (!builtFor && !bar.firstChild) return;
    builtFor = null;
    reel.close();
    clear(bar);
  }

  const side = createPanel(host);
  const film = createTapeView(host);

  // ---------------------------------------------------------- the lower third
  function lower(entry, s) {
    const o = outcomeOf(s, entry);
    const g = gradeOf(entry.grade);
    const r = reasonOf(s, entry);
    lowerEl.dataset.tier = g.tier;
    const game = (app && app.game) || {};
    const ser = game.sitGame && game.sitGame.series;
    const flag = screenLower(s, entry, { mode: game.mode || "", over: (ser && ser.over) || null });
    lowerEl.classList.toggle("rs-l-flagged", !!flag);
    clear(lowerEl).append(
      h("span", { class: "rs-l-main" }, o.flag ? flagMark() : null, h("strong", { class: o.tone, text: o.title }), o.yards ? h("span", { class: "rs-yds hud-num", text: o.yards }) : null, o.target ? h("b", { class: "rs-man", text: o.target }) : null),
      h("span", { class: "rs-l-grade" }, h("b", { class: "hud-num", text: g.text }), h("span", {}, h("small", { text: "Decision grade" }), chip(r.tag || g.label)))
    );
    if (flag) lowerEl.append(lowerLines(flag));
  }

  // ------------------------------------------------------------------ keys
  // Keys the game leaves free after the whistle, and the ones whose meaning
  // these controls extend. Heard first, so the game's own handler never
  // acts on the same press.
  window.addEventListener(
    "keydown",
    (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || !host.keysFree()) return;
      const t = ev.target;
      if (t && (t.tagName === "SELECT" || t.tagName === "TEXTAREA" || (t.tagName === "INPUT" && t.type !== "range"))) return;
      const code = keyCode(ev);
      const take = (fn, repeat = false) => {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (repeat || !ev.repeat) fn();
      };
      if (film.key(ev, code, take)) return;
      if (!builtFor || bar.hidden || !host.active()) return;
      if (side.key(code, take)) return;
      reel.key(ev, code, take);
    },
    { capture: true }
  );

  return { render, close, sync, breakdown: side.breakdown, fill: side.fill, onTape: film.onTape, openTape: film.openTape, closeTape: film.closeTape, lower };
}
