// The two pickers: a list on one side, what is picked in it on the other.
import { h, icon, button, setLabel, wear, wearVars, over, chip, timeouts, level, fieldStrip, tabs, frame, scroller, diagram } from "./kit.js";
import { bookCards, bookDiagram, situationCards, situationGroups } from "./model.js";
import { along, focusOn, reveal } from "./nav.js";
import { cue } from "./bridge.js";

const fact = (label, ...value) => h("div", {}, h("dt", { text: label }), h("dd", {}, ...value));

// A scoreboard for two sides, with something between them.
export function scoreboard(us, them, { ours = null, theirs = null, mid = null, cls = "" } = {}) {
  const side = (t, n, who) =>
    h(
      "div",
      { class: "qm-board-side", "data-side": who, vars: wearVars(t) },
      h("span", { class: "qm-board-team" }, h("span", { class: "qm-board-code", text: t.code }), h("span", { class: "qm-board-city" }, h("span", { text: t.city }), who === "us" ? h("span", { class: "qm-board-you" }, h("i", { text: " (" }), "You", h("i", { text: ")" })) : null), n === null ? null : timeouts(n, t.city)),
      h("b", { class: "qm-board-pts", text: String(t.points) })
    );
  return h("div", { class: `qm-board ${cls}`.trim(), role: "group", "aria-label": `You, ${us.city} ${us.points}. ${them.city} ${them.points}.` }, side(us, ours, "us"), mid ? h("div", { class: "qm-board-mid" }, mid) : null, side(them, theirs, "them"));
}

// ------------------------------------------------------------ playbooks

let cards = null;
const books = () => (cards ||= bookCards());
const drawn = new Map();
export function playArt(id, i = 0) {
  const k = `${id}:${i}`;
  if (!drawn.has(k)) {
    let men = [];
    try {
      men = bookDiagram(id, i);
    } catch (e) {
      console.warn(e);
    }
    drawn.set(k, men);
  }
  return diagram(drawn.get(k));
}

export const meters = (list) => h("dl", { class: "qm-meters" }, list.map((t) => h("div", { vars: { "--v": `${Math.round(Math.min(1, t.value / 0.75) * 100)}%` } }, h("dt", { text: t.label }), h("dd", { text: t.text }), h("dd", { class: "qm-meter", "aria-hidden": "true" }, h("i")))));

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

// ------------------------------------------------------------ situations

let sits = null;
export const situations = () => (sits ||= situationCards());
// Where he last was in the list, for as long as the page is open.
let lastId = null;

export function situationsScreen({ play, back, preview = null, kicker, playing = null }) {
  const all = situations();
  const inGroup = (g) => all.filter((s) => s.group === g);
  let at = all.find((s) => s.id === (playing || lastId)) || all[0];
  let shownGroup = null;
  let look = 0;

  const rows = h("div", { class: "qm-sit-rows", role: "group", "aria-label": "Situations", "data-nav-list": "y", "data-nav-stop": "" });
  const listBox = scroller("qm-sit-scroll", rows);
  const bar = tabs(situationGroups, at.group, (g) => show(inGroup(g)[0], { focus: !bar.el.contains(document.activeElement) }), "Kinds of situation");

  const side = (t) => h("span", { class: "qm-sit-team", vars: wearVars(t) }, h("span", { text: t.code }), h("b", { text: String(t.points) }));
  const row = (s) =>
    button(
      {
        cls: "qm-sit",
        nav: `sit-${s.id}`,
        sound: null,
        "data-id": s.id,
        "aria-label": `${s.name}. ${s.us.city} ${s.us.points}, ${s.them.city} ${s.them.points}, ${s.clock} left. ${s.need}.`,
        onfocus: () => show(s),
        go: () => show(s, { sound: true }),
        ondblclick: () => start(),
      },
      h("span", { class: "qm-sit-words" }, h("b", { text: s.name }), h("small", { text: s.id === playing ? "In progress" : s.need })),
      h("span", { class: "qm-sit-score" }, side(s.us), side(s.them)),
      h("span", { class: "qm-sit-clock" }, h("b", { text: s.clock }), h("small", { text: s.quarter }))
    );

  const inner = h("div", { class: "qm-detail-in", "aria-live": "polite" });
  const box = scroller("qm-detail-scroll", inner);
  const go = button({ label: "Play", kind: "primary", nav: "play", glyph: "play", sound: null, hint: "Enter", go: () => start() });
  const detail = h("section", { class: "qm-detail", "aria-label": "Situation details" }, box, h("div", { class: "qm-detail-act" }, go));

  function start() {
    clearTimeout(look);
    cue("start");
    play(at.sit, at);
  }

  function show(s, { focus = false, sound = false } = {}) {
    const fresh = s !== at || !inner.firstChild;
    if (sound && fresh) cue("select");
    at = s;
    lastId = s.id;
    if (shownGroup !== s.group) {
      shownGroup = s.group;
      bar.set(s.group);
      rows.replaceChildren(...inGroup(s.group).map(row));
      listBox.scrollTop = 0;
    }
    for (const r of rows.children) r.setAttribute("aria-current", String(r.dataset.id === s.id));
    const r = current();
    if (focus) focusOn(r);
    else if (r.isConnected) reveal(r);
    if (!fresh) return;
    wear(detail, s.us);
    inner.replaceChildren(
      h("div", { class: "qm-detail-head" }, h("div", { class: "qm-kicker" }, over(s.event), s.id === playing ? chip("In progress") : null), h("h2", { class: s.name.length > 20 ? "qm-title qm-title-long" : "qm-title", text: s.name })),
      scoreboard(s.us, s.them, { ours: s.ours, theirs: s.theirs, mid: [h("b", { text: s.clock }), h("small", { text: s.period })] }),
      h("div", { class: "qm-need" }, h("span", { text: "You need" }), h("b", { text: s.need })),
      h("p", { class: "qm-prose", text: s.brief }),
      h("div", { class: "qm-spot" }, h("div", { class: "qm-spot-words" }, h("b", { text: s.down }), h("span", { text: `${s.ball} · ${s.toGo} ${s.toGo === 1 ? "yard" : "yards"} to go` })), fieldStrip(s.los, s.us, s.them)),
      h("dl", { class: "qm-facts" }, fact("Timeouts", s.timeouts), fact("Difficulty", level(s.difficulty, s.level)))
    );
    setLabel(go, s.id === playing ? "Restart" : "Play");
    box.scrollTop = 0;
    requestAnimationFrame(box.sync);
    clearTimeout(look);
    if (preview) look = setTimeout(() => el.isConnected && !el.hidden && preview(s.sit), 350);
  }
  const current = () => rows.querySelector('[aria-current="true"]');

  const { el } = frame({ id: "situations", title: "Situations", kicker, back, side: bar.el, keys: [[["↑", "↓"], "Move"], [["←", "→"], "Category"], ["Enter", "Play"], ["Esc", "Back"]] }, h("div", { class: "qm-sit-list" }, listBox), detail);
  show(at);

  return {
    id: "situations",
    el,
    first: current,
    shown: () => reveal(current()),
    gone: () => clearTimeout(look),
    left: () => clearTimeout(look),
    go: start,
    tab: (d) => bar.turn(d),
    keys(ev, code, focus) {
      if (focus && bar.el.contains(focus) && (code === "ArrowDown" || code === "Enter" || code === "Space")) {
        ev.preventDefault();
        if (code !== "ArrowDown") focus.click();
        focusOn(current());
        return true;
      }
      if (!focus || !rows.contains(focus)) return false;
      if (code === "Enter" || code === "Space") {
        ev.preventDefault();
        if (!ev.repeat) start();
        return true;
      }
      const d = { ArrowUp: -1, ArrowDown: 1 }[code];
      if (d) {
        ev.preventDefault();
        const to = all[all.indexOf(at) + d];
        if (to) {
          cue("move");
          show(to, { focus: true });
        }
        return true;
      }
      const t = { ArrowLeft: -1, ArrowRight: 1 }[code];
      if (t) {
        ev.preventDefault();
        const g = situationGroups[situationGroups.findIndex((x) => x.id === at.group) + t];
        if (g) {
          cue("tab");
          show(inGroup(g.id)[0], { focus: true });
        }
        return true;
      }
      return false;
    },
  };
}
