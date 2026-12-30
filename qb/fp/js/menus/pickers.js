// The playbook picker: a list on one side, what is picked in it on the other.
import { h, icon, button, setLabel, wear, wearVars, over, chip, frame, scroller } from "./kit.js";
import { along, focusOn, reveal } from "./nav.js";
import { cue } from "./bridge.js";
import { books, playArt, meters } from "./parts.js";

// `pick(id)` takes the book. `saved(id)` is a word for a book with progress kept.
export function playbookScreen({ current, pick, back, kicker, note = "", saved = () => "" }) {
  const all = books();
  let at = all.find((b) => b.id === current) || all[0];
  let play = 0;

  const rows = all.map((b) =>
    button(
      { cls: "qm-book", nav: `book-${b.id}`, sound: null, vars: wearVars(b.look), "data-book": b.id, onfocus: () => show(b), go: () => show(b, { sound: true }), ondblclick: () => take() },
      h("span", { class: "qm-book-swatch", "aria-hidden": "true" }),
      h("span", { class: "qm-book-words" }, h("b", { text: b.short }), h("small", { text: saved(b.id) || b.style })),
      b.id === current ? h("span", { class: "qm-book-on", title: "Installed" }, icon("check"), h("span", { class: "qm-sr", text: "Installed" })) : null
    )
  );
  const list = h("div", { class: "qm-book-list", role: "group", "aria-label": "Playbooks", "data-nav-list": "y" }, rows);

  const head = h("div", { class: "qm-detail-head" });
  const art = h("div", { class: "qm-art" });
  const artName = h("b");
  const artKind = h("small");
  const artAt = h("span", { class: "qm-art-at" });
  const turn = (d) => {
    play = along(play, d, at.plays.length, true);
    cue("tab");
    drawPlay();
  };
  const plays = h("div", { class: "qm-plays", role: "group", "aria-label": "Plays in this book" });
  const about = h("div", { class: "qm-about" });
  const use = button({ label: "", kind: "primary", nav: "use", sound: null, hint: "Enter", go: () => take() });
  const inner = h(
    "div",
    { class: "qm-detail-in" },
    head,
    h(
      "div",
      { class: "qm-book-body" },
      h(
        "div",
        { class: "qm-art-card" },
        h(
          "div",
          { class: "qm-art-head" },
          h("div", { "aria-live": "polite" }, artName, artKind),
          h("div", { class: "qm-art-turn" }, button({ cls: "qm-round", glyph: "back", sound: null, "aria-label": "Previous play", go: () => turn(-1) }), artAt, button({ cls: "qm-round", glyph: "next", sound: null, "aria-label": "Next play", go: () => turn(1) }))
        ),
        art,
        plays
      ),
      about
    )
  );
  const box = scroller("qm-detail-scroll", inner);
  const detail = h("section", { class: "qm-detail", "aria-label": "Playbook details" }, box, h("div", { class: "qm-detail-act" }, note ? h("p", { text: note }) : null, use));

  function drawPlay() {
    const p = at.plays[play];
    artName.textContent = p.name;
    artKind.textContent = [p.kind, p.formation].filter(Boolean).join(" · ");
    artAt.textContent = `${play + 1}/${at.plays.length}`;
    art.replaceChildren(playArt(at.id, p.i));
    [...plays.children].forEach((b, i) => b.setAttribute("aria-pressed", String(i === play)));
  }

  function show(b, { sound = false } = {}) {
    if (b === at && head.firstChild) return;
    if (sound) cue("select");
    at = b;
    play = 0;
    for (const r of rows) r.setAttribute("aria-current", String(r.dataset.book === b.id));
    wear(detail, b.look);
    head.replaceChildren(
      h("div", { class: "qm-kicker" }, over(b.style), b.id === current ? chip("Installed", "good") : null, saved(b.id) ? chip(saved(b.id)) : null),
      h("h2", { class: "qm-title", text: b.name }),
      h("p", { class: "qm-prose", text: b.say })
    );
    plays.replaceChildren(...b.plays.map((p, i) => button({ cls: "qm-play", sound: "tab", go: () => ((play = i), drawPlay()) }, h("span", { text: p.name }))));
    about.replaceChildren(
      h("section", {}, h("h3", { text: "Tendencies" }), meters(b.tendencies)),
      h("section", {}, h("h3", { text: "What sets it apart" }), h("ul", { class: "qm-traits" }, b.traits.map((t) => h("li", { text: t })))),
      h("section", {}, h("h3", { text: "Personnel" }), h("p", { class: "qm-chips" }, b.personnel.map((p) => chip(p))))
    );
    drawPlay();
    const mine = b.id === current;
    setLabel(use, mine ? "Keep this playbook" : `Use ${b.short}`);
    box.scrollTop = 0;
    requestAnimationFrame(box.sync);
  }
  function take() {
    cue(at.id === current ? "back" : "select");
    pick(at.id);
  }

  show(at);
  const row = () => rows[all.indexOf(at)];
  const { el } = frame({ id: "playbook", title: "Playbook", kicker, back, keys: [[["↑", "↓"], "Move"], ["Enter", "Use playbook"], [["Q", "E"], "Next play"], ["Esc", "Back"]] }, list, detail);
  return {
    id: "playbook",
    el,
    first: row,
    shown: () => reveal(row()),
    go: take,
    tab: turn,
    keys(ev, code, focus) {
      if (!focus || !list.contains(focus)) return false;
      if (code === "Enter" || code === "Space") {
        ev.preventDefault();
        if (!ev.repeat) take();
        return true;
      }
      // Laid out across on a narrow screen, the same list goes sideways.
      const across = list.scrollWidth > list.clientWidth + 1 || getComputedStyle(list).flexDirection === "row";
      const d = { ArrowUp: -1, ArrowDown: 1, ...(across ? { ArrowLeft: -1, ArrowRight: 1 } : {}) }[code];
      if (!d) return false;
      ev.preventDefault();
      const to = rows[along(all.indexOf(at), d, all.length)];
      if (to !== focus) {
        focusOn(to);
        cue("move");
      }
      return true;
    },
  };
}
