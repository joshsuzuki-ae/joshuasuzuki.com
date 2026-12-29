// What opens before the snap, drawn as a football broadcast's graphics over the
// open stadium: the graphic along the bottom (lowerThird), the situations as
// score rows (situationList), loading, and a sheet for settings and controls.
// Every piece takes finished words and callbacks and knows nothing of the game
// behind it. All of its styles are in ../broadcast.css.
import { h } from "./ui/dom.js";
import { GROUPS, ALL, byId } from "./situation-words.js";

const button = (props, ...children) => h("button", { type: "button", ...props }, ...children);

// Puts one of these in a team's colors (teamLook in situation-words.js).
export function wear(el, t) {
  for (const [k, v] of [["--us", t.color], ["--us-ink", t.ink], ["--us-trim", t.trim], ["--us-trim-ink", t.trimInk]]) el.style.setProperty(k, v);
  return el;
}

// A page of these fills the overlay it is put in.
export const page = (...children) => h("div", { class: "tv" }, ...children);

// The graphic along the bottom: a small tab, the main thing to press
// (leadButton), one more beside it, and a strip of small ones.
export function lowerThird({ tag, lead, side, strip }) {
  return h(
    "div",
    { class: "tv-third" },
    h("p", { class: "tv-tag" }, tag),
    h("div", { class: "tv-main" }, lead, button({ class: "tv-side", onclick: side.go }, h("span", { class: "tv-title", text: side.title }), h("span", { class: "tv-say", text: side.say }))),
    h("div", { class: "tv-strip" }, strip)
  );
}

export function leadButton({ over, title, say, act, go }) {
  return button(
    { class: "tv-lead", onclick: go },
    h("span", { class: "tv-over", text: over }),
    h("span", { class: title.length > 12 ? "tv-title long" : "tv-title", text: title }),
    h("span", { class: "tv-say", text: say }),
    h("span", { class: "tv-act", text: act })
  );
}

// The same graphic while something is made ready. (../index.html has it as text, for before this file is here.)
export function loading({ tag, text }) {
  return h("div", { class: "tv-third tv-loading", role: "status" }, h("p", { class: "tv-tag" }, tag), h("p", { class: "tv-wait", text }));
}

// Where he last was in the list, for as long as the page is open.
let lastId = ALL[0].id;

// The situations as score rows, and the picked one's details with Play.
// `preview` is told the picked situation once he stays on it.
export function situationList({ play, back, preview }) {
  let at = byId(lastId);
  let look = 0;
  // (Where the details go under the list it covers the stadium, so what is behind stays as it is.)
  const covered = matchMedia("(max-width: 640px) and (orientation: portrait), (max-width: 999px) and (min-height: 521px)");
  const tabs = h("div", { class: "tv-tabs", role: "group", "aria-label": "Kinds of situation" }, GROUPS.map((g) => button({ onclick: () => show(inGroup(g.id)[0]) }, g.name)));
  const rows = h("div", { class: "tv-rows" });
  const detail = h("section", { class: "tv-detail", "aria-live": "polite" });
  const inGroup = (id) => ALL.filter((s) => s.group === id);

  const team = (t) => h("span", { class: "tv-team", vars: { "--c": t.color, "--ink": t.ink, "--trim": t.trim } }, h("span", { text: t.code }), h("b", { text: t.score }));
  const row = (s) =>
    button(
      { class: "tv-row", dataset: { id: s.id }, onclick: () => show(s), ondblclick: () => play(s.sit) },
      team(s.us),
      team(s.them),
      h("span", { class: "tv-clock" }, h("b", { text: s.clock }), h("span", { text: s.quarter })),
      h("span", { class: "tv-need", text: s.need })
    );
  const fact = (label, value) => h("div", {}, h("dt", { text: label }), h("dd", { text: value }));

  function show(s, { focus = false } = {}) {
    if (!rows.firstChild || s.group !== at.group) {
      GROUPS.forEach((g, i) => tabs.children[i].setAttribute("aria-pressed", String(g.id === s.group)));
      rows.replaceChildren(...inGroup(s.group).map(row));
      rows.scrollTop = 0;
    }
    at = s;
    lastId = s.id;
    for (const el of rows.children) {
      const picked = el.dataset.id === s.id;
      el.setAttribute("aria-current", String(picked));
      if (!picked) continue;
      el.scrollIntoView({ block: "nearest" });
      if (focus) el.focus({ preventScroll: true });
    }
    wear(detail, s.us).replaceChildren(
      h("p", { class: "tv-tag", text: s.event }),
      h(
        "div",
        { class: "tv-card" },
        h("h2", { class: s.name.length > 17 ? "tv-title long" : "tv-title", text: s.name }),
        h("p", { class: "tv-say", text: s.brief }),
        h("dl", { class: "tv-facts" }, fact("You need", s.need), fact("Timeouts", s.timeouts), fact("Ball on", s.spot), fact("Difficulty", s.level)),
        button({ class: "tv-act", onclick: () => play(s.sit) }, "Play")
      )
    );
    clearTimeout(look);
    if (!covered.matches) look = setTimeout(() => el.isConnected && preview(s.sit), 300);
  }

  const el = page(
    h(
      "div",
      { class: "tv-board" },
      h("header", {}, button({ class: "tv-back", onclick: back }, "Back"), h("h1", { text: "Situations" })),
      tabs,
      h("div", { class: "tv-head", "aria-hidden": "true" }, ["You", "Them", "Time left", "You need"].map((text) => h("span", { text }))),
      rows
    ),
    detail
  );
  el.classList.add("tv-list");
  el.tabIndex = -1;

  // Up and down go through all of them, left and right from one kind to the next.
  const step = (d) => ALL[ALL.indexOf(at) + d];
  const turn = (d) => {
    const g = GROUPS[GROUPS.findIndex((x) => x.id === at.group) + d];
    return g && inGroup(g.id)[0];
  };
  return {
    el,
    // (With the focus on the page itself, Tab starts at its top.)
    shown() {
      show(at);
      el.focus({ preventScroll: true });
    },
    go: () => play(at.sit),
    keys(ev, code) {
      const move = { ArrowUp: () => step(-1), ArrowDown: () => step(1), ArrowLeft: () => turn(-1), ArrowRight: () => turn(1) }[code];
      if (move) {
        ev.preventDefault();
        const to = move();
        if (to) show(to, { focus: true });
        return true;
      }
      // On the row that is already picked, Enter and Space play it.
      if ((code !== "Enter" && code !== "Space") || ev.repeat || !ev.target.closest(`.tv-row[data-id="${at.id}"]`)) return false;
      ev.preventDefault();
      play(at.sit);
      return true;
    },
  };
}

// Settings and controls open over the page they were asked for on.
export function sheet(title, close, ...body) {
  return h(
    "section",
    { class: "tv-sheet", role: "dialog", "aria-modal": "true", "aria-label": title, tabindex: "-1" },
    h("header", {}, h("h2", { text: title }), button({ class: "tv-done", onclick: close }, "Done")),
    ...body
  );
}

// One of a few, all of them in view. (Radio buttons, so the arrow keys move inside it.)
export function choice({ label, value, options, set }) {
  const name = `tv-${label.toLowerCase().replace(/\W+/g, "-")}`;
  return h(
    "fieldset",
    { class: "tv-choice" },
    h("legend", { text: label }),
    h("div", {}, options.map(([v, text]) => h("label", {}, h("input", { type: "radio", name, value: v, checked: v === value, onchange: () => set(v) }), h("span", { text }))))
  );
}

// What each key or touch does: [[keys], what it does], or [what he does, what it does].
export function controlList(title, rows) {
  return h(
    "section",
    { class: "tv-controls" },
    title ? h("h3", { text: title }) : null,
    h("ul", {}, rows.map(([press, does]) => (Array.isArray(press) ? h("li", {}, h("span", { text: does }), h("span", {}, press.map((k) => h("kbd", { text: k })))) : h("li", {}, h("span", { text: press }), h("b", { text: does })))))
  );
}

// Arrow keys move the focus through a group of buttons.
function arrows(ev, code, items, across = 1) {
  const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -across, ArrowDown: across }[code];
  if (!d || ev.ctrlKey || ev.metaKey || ev.altKey) return false;
  const list = items();
  if (!list.length) return false;
  ev.preventDefault();
  const i = list.indexOf(document.activeElement);
  list[i < 0 ? 0 : (i + d + list.length) % list.length].focus();
  return true;
}

// The playbooks side by side: [{ id, name, style, say, look }], the picked
// one marked. `pick(id)` on each choice.
export function bookPicker({ books, picked, pick }) {
  const cards = books.map((b) =>
    wear(
      button({ class: "tv-book", role: "radio", "aria-checked": String(b.id === picked), dataset: { id: b.id }, onclick: () => choose(b.id) }, h("span", { class: "tv-book-style", text: b.style }), h("span", { class: "tv-book-name", text: b.name }), h("span", { class: "tv-book-say", text: b.say })),
      b.look
    )
  );
  function choose(id) {
    for (const c of cards) c.setAttribute("aria-checked", String(c.dataset.id === id));
    pick(id);
  }
  const el = h("div", { class: "tv-books", role: "radiogroup", "aria-label": "Playbook" }, cards);
  el.addEventListener("keydown", (ev) => {
    if (arrows(ev, ev.code, () => cards)) document.activeElement.click();
  });
  return { el, current: () => cards.find((c) => c.getAttribute("aria-checked") === "true") || cards[0] };
}

// The game held: where he stands, Resume first, then the other ways out.
// items: [[text, go]]; foot: small buttons under them.
export function pauseMenu({ tag, over, title, say, resume, items, foot }) {
  const go = button({ class: "tv-act tv-resume", onclick: resume }, "Resume");
  const list = h("div", { class: "tv-pause-list" }, items.map(([text, fn]) => button({ onclick: fn }, text)));
  const el = h(
    "section",
    { class: "tv-pause", role: "dialog", "aria-label": "Paused" },
    h("p", { class: "tv-tag" }, tag),
    h("div", { class: "tv-pause-head" }, h("p", { class: "tv-over", text: over }), h("h1", { class: "tv-title", text: title }), h("p", { class: "tv-say", text: say })),
    go,
    list,
    h("div", { class: "tv-pause-foot" }, foot)
  );
  return { el, first: go, keys: (ev, code) => (code === "ArrowUp" || code === "ArrowDown" ? arrows(ev, code, () => [...el.querySelectorAll("button")]) : false) };
}
