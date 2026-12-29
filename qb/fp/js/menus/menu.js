// The primetime front end: a full-screen broadcast package for the start menu,
// the pause panel, the playbook picker and the smaller screens behind them.
// It takes finished words and callbacks from main.js. Styles: ../../menus.css.
import { h } from "../../../js/ui/dom.js";
import { teamVars, wearTeam } from "./look.js";

const ICONS = {
  play: "M7 4.5v15l13-7.5z",
  next: "M9 5l7 7-7 7",
  back: "M15 5l-7 7 7 7",
  on: "M4 9.5h4L13 5v14l-5-4.5H4zM16.5 9a4.5 4.5 0 010 6M19 6.5a8 8 0 010 11",
  off: "M4 9.5h4L13 5v14l-5-4.5H4zM17 9.5l5 5M22 9.5l-5 5",
  out: "M8 16L17 7M9.5 7H17v7.5",
  check: "M5 12.5l4.5 4.5L19 7.5",
};

function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", `pt-ico pt-ico-${name}`);
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

const el = (tag, cls, ...kids) => h(tag, { class: cls }, ...kids);
const txt = (tag, cls, text) => h(tag, { class: cls, text });
const btn = (nav, cls, onclick, ...kids) => h("button", { type: "button", class: cls, "data-nav": nav, onclick }, ...kids);
const key = (k) => txt("kbd", "pt-key", k);
const hints = (...pairs) => h("div", { class: "pt-hints", "aria-hidden": "true" }, pairs.map(([k, what]) => el("span", "", key(k), what)));
const stagger = (node, i) => (node.style.setProperty("--i", i), node);
const short = (name) => name.replace(/-style$/i, "");
// "McVay" keeps its small c in capitals.
const named = (tag, cls, name) => el(tag, cls, short(name).split(/(?<=\bM)(c)/).map((part) => (part === "c" ? txt("span", "pt-smallcap", part) : part)));

function brand(word) {
  return h("div", { class: "pt-brand", role: "img", "aria-label": `${word} First Person` }, el("span", "pt-brand-mark", txt("b", "", word.slice(0, -1)), txt("em", "", word.slice(-1))), el("span", "pt-brand-sub", txt("b", "", "First Person")));
}

// One angled entry of a stack.
function entry(nav, label, go, { meta, i = 0, cls = "", swatch } = {}) {
  const words = meta ? el("span", "pt-entry-words", txt("span", "pt-entry-label", label), el("span", "pt-entry-meta", swatch ? h("i", { class: "pt-swatch", vars: swatch }) : null, meta)) : txt("span", "pt-entry-label", label);
  const b = btn(nav, `pt-entry ${cls}`, go, words, icon("next"));
  return stagger(b, i);
}

function soundButton(m) {
  const b = btn("sound", "pt-chip", () => {
    m.setSound(!m.sound());
    sync();
  });
  const sync = () => {
    const on = m.sound();
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-label", "Sound");
    b.replaceChildren(icon(on ? "on" : "off"), txt("span", "", on ? "Sound on" : "Sound off"));
  };
  sync();
  return b;
}

const homeLink = () => h("a", { class: "pt-chip", href: "../", "data-nav": "home" }, txt("span", "", "Main game"), icon("out"));

// ------------------------------------------------------------ navigation

const DIRS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };

function nearest(from, all, [dx, dy]) {
  const a = from.getBoundingClientRect();
  let best = null;
  let score = Infinity;
  for (const n of all) {
    if (n === from) continue;
    const b = n.getBoundingClientRect();
    const along = dx ? (dx > 0 ? b.left - a.right : a.left - b.right) : dy > 0 ? b.top - a.bottom : a.top - b.bottom;
    const mid = dx ? (b.left + b.width / 2 - a.left - a.width / 2) * dx : (b.top + b.height / 2 - a.top - a.height / 2) * dy;
    if (mid < 8 || along < -Math.min(a.width, a.height) * 0.6) continue;
    const across = dx ? Math.max(0, b.top - a.bottom, a.top - b.bottom) : Math.max(0, b.left - a.right, a.left - b.right);
    const off = dx ? Math.abs(b.top + b.height / 2 - a.top - a.height / 2) : Math.abs(b.left + b.width / 2 - a.left - a.width / 2);
    const s = Math.max(0, along) + across * 3 + off * 0.15;
    if (s < score) [best, score] = [n, s];
  }
  return best;
}

// ------------------------------------------------------------ the shell

export function createMenu(m) {
  const fallback = h("div", { class: "pt-fallback", "aria-hidden": "true" }, el("i", "pt-fb-lights"), el("i", "pt-fb-field"));
  const stage = el("div", "pt-ui");
  const root = h("div", { class: `tv pt ${m.paused ? "pt-is-pause" : "pt-is-start"}`, tabindex: "-1" }, m.paused ? null : fallback, h("div", { class: "pt-grade", "aria-hidden": "true" }), stage);
  wearTeam(root, m.matchup().us);
  if (m.sceneReady()) root.classList.add("pt-live");
  else if (!m.paused) {
    const wait = setInterval(() => {
      if (!root.isConnected) return clearInterval(wait);
      if (m.sceneReady()) {
        clearInterval(wait);
        setTimeout(() => root.classList.add("pt-live"), 100);
      }
    }, 300);
  }

  let screen = null;
  let dialog = null;
  const scope = () => (dialog ? dialog.node : stage);
  const items = () => [...scope().querySelectorAll("[data-nav]")].filter((n) => n.offsetParent !== null || n.getClientRects().length);
  const focus = (n) => n && n.focus({ preventScroll: false });
  const focusId = (id) => focus(scope().querySelector(`[data-nav="${id}"]`) || scope().querySelector("[data-start]") || items()[0]);

  root.addEventListener("pointermove", (ev) => {
    if (ev.pointerType !== "mouse") return;
    const n = ev.target.closest("[data-nav]");
    if (n && n !== document.activeElement && scope().contains(n)) n.focus({ preventScroll: true });
  });
  // A click on empty ground keeps the focus where it was.
  root.addEventListener("mousedown", (ev) => !ev.target.closest("[data-nav], .pt-scroll") && ev.preventDefault());

  function show(make, focusOn) {
    closeDialog(true);
    screen = make();
    root.dataset.screen = screen.name;
    stage.replaceChildren(screen.node);
    focusId(focusOn || screen.focus);
  }
  const home = (focusOn) => show(m.paused ? pauseScreen : startScreen, focusOn);

  function confirm({ title, say, act, go, from }) {
    const under = stage.firstElementChild;
    const cancel = btn("cancel", "pt-btn", () => closeDialog(), txt("span", "", "Cancel"));
    const yes = btn("confirm", "pt-btn pt-btn-danger", go, txt("span", "", act));
    const node = h(
      "div",
      { class: "pt-confirm", role: "alertdialog", "aria-modal": "true", "aria-label": title, onclick: (ev) => ev.target === node && closeDialog() },
      el("div", "pt-confirm-band", h("i", { class: "pt-confirm-bg", "aria-hidden": "true" }), el("div", "pt-confirm-body", el("span", "pt-tab pt-tab-danger", txt("b", "", "Hold on")), txt("h2", "pt-display", title), txt("p", "pt-lede", say), el("div", "pt-actions", cancel, yes)))
    );
    under.inert = true;
    dialog = { node, from, under };
    stage.append(node);
    focus(cancel);
  }
  function closeDialog(quiet) {
    if (!dialog) return;
    const d = dialog;
    dialog = null;
    d.node.remove();
    d.under.inert = false;
    if (!quiet) focusId(d.from);
  }

  // ------------------------------------------------------------ start

  function side(t, which, role) {
    const words = t.city.split(" ");
    const longest = Math.max(...words.map((w) => w.length));
    return h(
      "div",
      { class: `pt-side pt-side-${which}`, vars: { ...teamVars(t), "--fit": Math.max(longest, 6.5), "--fit1": Math.max(t.city.length, 9) } },
      h("span", { class: "pt-ghost", "aria-hidden": "true", text: t.code }),
      el("div", "pt-side-body", el("span", "pt-side-role", txt("b", "", t.code), role), el("span", "pt-city", words.map((w) => txt("span", "", w))))
    );
  }

  function startScreen() {
    const d = m.daily();
    const g = m.matchup();
    const book = m.books.find((b) => b.id === m.book());
    const play = h(
      "button",
      { type: "button", class: d.act.length > 6 ? "pt-play pt-play-long" : "pt-play", "data-nav": "daily", "data-start": "", "aria-label": `${d.act}: Daily Five No. ${d.number}, ${g.us.city} against ${g.them.city}`, onclick: d.go },
      el("span", "pt-play-label", txt("b", "", d.act), txt("small", "", d.say)),
      el("span", "pt-play-go", icon("play"))
    );
    const facts = el(
      "dl",
      "pt-facts",
      d.facts.map(([k, v]) => el("div", "", txt("dt", "", k), txt("dd", "", v)))
    );
    const pips = d.marks ? h("div", { class: "pt-pips", "aria-hidden": "true" }, d.marks.map((k) => h("i", { "data-mark": k }))) : null;
    const hero = el(
      "section",
      "pt-hero",
      el("header", "pt-hero-head", el("span", "pt-hero-no", txt("small", "", "No."), txt("b", "", d.number)), el("span", "pt-hero-cap", txt("h1", "pt-display pt-hero-title", "Daily Five")), el("span", "pt-hero-date", txt("span", "", d.date))),
      el("div", "pt-match", side(g.us, "us", "You"), side(g.them, "them", "Opponent"), el("span", "pt-vs", txt("b", "", "VS"))),
      el("div", "pt-hero-foot", play, el("div", "pt-hero-info", pips, facts, d.restart ? btn("restart", "pt-chip pt-chip-line", () => confirm({ title: "Start over?", say: "Your snaps so far today are dropped and the five begin again.", act: "Start over", go: d.restart, from: "restart" }), txt("span", "", "Start over")) : null))
    );
    const nav = h(
      "nav",
      { class: "pt-stack", "aria-label": "Main menu" },
      entry("situations", "Situations", m.situations, { meta: `${m.situationCount} real finishes`, i: 0, cls: "pt-entry-big" }),
      entry("playbook", "Playbook", () => show(bookScreen), { meta: short(book.displayName), i: 1, cls: "pt-entry-big", swatch: teamVars({ color: book.colors.primary, trim: book.colors.secondary }) }),
      entry("settings", "Settings", () => show(settingsScreen), { i: 2 }),
      entry("controls", "Controls", () => show(controlsScreen), { i: 3 }),
      entry("credits", "Credits", () => show(creditsScreen), { i: 4 })
    );
    const node = el(
      "div",
      "pt-screen pt-start",
      h("div", { class: "pt-wing", "aria-hidden": "true" }, el("i", "pt-wing-a"), el("i", "pt-wing-b"), el("i", "pt-wing-d")),
      el(
        "div",
        "pt-frame",
        el("div", "pt-top", brand(m.brand), el("div", "pt-chips", soundButton(m), homeLink())),
        hero,
        nav,
        hints(["↑↓", "Move"], ["Enter", "Select"])
      )
    );
    return { name: "start", node, order: true };
  }

  // ------------------------------------------------------------ pause

  function pauseScreen() {
    const c = m.context();
    const g = m.matchup();
    const resume = btn("resume", "pt-entry pt-entry-big pt-entry-lead", m.resume, icon("play"), txt("span", "pt-entry-label", "Resume"));
    resume.setAttribute("data-start", "");
    const cell = (t, score, which) => h("div", { class: `pt-bug-team pt-bug-${which}`, vars: teamVars(t) }, txt("b", "", t.code), score != null ? txt("strong", "", score) : txt("span", "", t.city));
    const bug = el(
      "div",
      "pt-bug",
      el("div", "pt-bug-row", cell(g.us, c.us, "us"), txt("span", "pt-bug-mid", c.mid), cell(g.them, c.them, "them")),
      el("div", "pt-bug-sub", c.sub.map((s) => txt("span", "", s)))
    );
    const stats = el("dl", "pt-stats", c.stats.map(([k, v, unit]) => el("div", "", txt("dt", "", k), h("dd", { class: String(v).length > 6 ? "pt-stat-long" : "" }, v, unit ? txt("small", "", unit) : null))));
    const node = el(
      "div",
      "pt-screen pt-pause",
      el(
        "aside",
        "pt-panel",
        h("div", { class: "pt-panel-bg", "aria-hidden": "true" }),
        el(
          "div",
          "pt-panel-body",
          el("header", "pt-pause-head", el("span", "pt-tab", txt("b", "", c.over)), txt("h1", "pt-display", "Paused"), c.title ? txt("p", "pt-pause-title", c.title) : null),
          el("div", "pt-pause-ctx", stats, c.marks ? h("div", { class: "pt-pips", "aria-hidden": "true" }, c.marks.map((k) => h("i", { "data-mark": k }))) : null),
          h(
            "nav",
            { class: "pt-stack", "aria-label": "Pause menu" },
            stagger(resume, 0),
            entry("restart", "Restart", () => confirm({ ...c.restart, act: "Restart", go: m.restart, from: "restart" }), { i: 1 }),
            entry("situations", "Situations", m.situations, { i: 2 }),
            entry("settings", "Settings", () => show(settingsScreen), { i: 3 }),
            entry("controls", "Controls", () => show(controlsScreen), { i: 4 }),
            entry("quit", "Quit to menu", () => confirm({ ...c.quit, act: "Quit", go: m.quit, from: "quit" }), { i: 5, cls: "pt-entry-quit" })
          ),
          el("div", "pt-chips", soundButton(m))
        )
      ),
      bug,
      hints(["↑↓", "Move"], ["Enter", "Select"], ["Esc", "Resume"])
    );
    return { name: "pause", node, order: true, back: m.resume };
  }

  // ------------------------------------------------------------ sub screens

  function sub(name, title, over, body, extra = {}) {
    const back = () => home(name);
    const node = el(
      "div",
      `pt-screen pt-sub pt-sub-${name}`,
      el("header", "pt-sub-head", btn("back", "pt-back", back, icon("back"), txt("span", "", "Back")), el("div", "pt-sub-title", el("span", "pt-tab", txt("b", "", over)), txt("h1", "pt-display", title))),
      body,
      hints(["↑↓", "Move"], ...(extra.hints || [["Enter", "Select"]]), ["Esc", "Back"])
    );
    return { name, node, back, order: true, ...extra };
  }

  function bookScreen() {
    const detail = el("section", "pt-book");
    const meter = (label, v) => el("div", "pt-meter", txt("span", "", label), h("i", { vars: { "--v": `${Math.round(Math.min(1, v / 0.7) * 100)}%` } }), txt("b", "", `${Math.round(v * 100)}%`));
    const KIND = { pa: "Play action", quick: "Quick", rpo: "RPO", dropback: "Dropback", screen: "Screen", shot: "Shot", run: "Run", trick: "Trick" };
    let at = null;
    function pick(b) {
      if (at === b.id) return;
      at = b.id;
      for (const n of list.children) n.classList.toggle("on", n.dataset.book === b.id);
      const vars = teamVars({ color: b.colors.primary, trim: b.colors.secondary });
      for (const [k, v] of Object.entries(vars)) detail.style.setProperty(k, v);
      const t = b.tendencies || {};
      const mine = b.id === m.book();
      const take = btn("take", `pt-btn pt-btn-main${mine ? " is-on" : ""}`, () => choose(b.id), icon(mine ? "check" : "play"), txt("span", "", mine ? "Your playbook" : "Take this book"));
      detail.replaceChildren(
        el("div", "pt-book-hero", h("span", { class: "pt-ghost", "aria-hidden": "true", text: short(b.displayName).split(" ").pop() }), txt("span", "pt-book-style", b.qbStyle), named("h2", "pt-display", b.displayName)),
        el(
          "div",
          "pt-book-body",
          txt("p", "pt-lede", b.identity),
          el(
            "div",
            "pt-book-cols",
            el(
              "div",
              "pt-book-col",
              txt("h3", "pt-label", "Tendencies"),
              meter("Under center", t.underCenter || 0),
              meter("Play action", t.playAction || 0),
              meter("Motion", t.motion || 0),
              t.rpo ? meter("RPO", t.rpo) : null,
              el("div", "pt-meter pt-level", txt("span", "", "Difficulty"), el("span", "pt-steps", [1, 2, 3].map((n) => el("i", n <= b.difficulty ? "on" : ""))), txt("b", "", ["", "Easy", "Medium", "Hard"][b.difficulty] || ""))
            ),
            el("div", "pt-book-col", txt("h3", "pt-label", "Signature calls"), el("ul", "pt-calls", (b.plays || []).slice(0, 5).map((p) => el("li", "", txt("span", "", p.name), txt("small", "", KIND[p.type] || p.type)))))
          ),
          el("div", "pt-actions", take)
        )
      );
    }
    const choose = (id) => {
      if (id !== m.book()) m.setBook(id);
      wearTeam(root, m.matchup().us);
      home("playbook");
    };
    const list = h(
      "nav",
      { class: "pt-stack pt-books", "aria-label": "Playbooks" },
      m.books.map((b, i) => {
        const n = btn(`book-${b.id}`, "pt-entry pt-entry-book", (ev) => (ev.pointerType === "touch" || matchMedia("(max-width: 760px) and (orientation: portrait)").matches ? pick(b) : choose(b.id)), el("i", "pt-swatch"), el("span", "pt-book-name", named("span", "pt-entry-label", b.displayName), txt("small", "", b.qbStyle)), b.id === m.book() ? el("span", "pt-mine", icon("check")) : null);
        n.dataset.book = b.id;
        for (const [k, v] of Object.entries(teamVars({ color: b.colors.primary, trim: b.colors.secondary }))) n.style.setProperty(k, v);
        n.addEventListener("focus", () => pick(b));
        return stagger(n, i);
      })
    );
    pick(m.books.find((b) => b.id === m.book()));
    return sub("playbook", "Playbook", "Choose your offense", el("div", "pt-book-grid", list, detail), { focus: `book-${m.book()}`, list });
  }

  function settingsScreen() {
    const rows = m.settings().map((s, i) => {
      let v = s.value;
      const opts = s.options.map(([id, label]) => h("span", { "data-v": id, text: label }));
      const sync = () => opts.forEach((o) => o.classList.toggle("on", o.dataset.v === v));
      const set = (id) => {
        v = id;
        s.set(id);
        sync();
      };
      const turn = (d) => set(s.options[(s.options.findIndex(([id]) => id === v) + d + s.options.length) % s.options.length][0]);
      const row = btn(`set-${i}`, "pt-row", (ev) => (ev.target.dataset && ev.target.dataset.v ? set(ev.target.dataset.v) : turn(1)), txt("span", "pt-row-label", s.label), el("span", "pt-opts", opts));
      row.turn = turn;
      sync();
      return stagger(row, i);
    });
    return sub("settings", "Settings", "Game options", el("div", "pt-rows", rows), { focus: "set-0", hints: [["←→", "Change"]] });
  }

  function controlsScreen() {
    const body = h("div", { class: "pt-scroll pt-controls", tabindex: "0", "data-nav": "list" }, m.controls().map(([title, rows]) => el("section", "", title ? txt("h3", "pt-label", title) : null, el("ul", "", rows.map(([k, does]) => el("li", "", txt("span", "", does), Array.isArray(k) ? el("span", "pt-keys", k.map(key)) : txt("b", "", k)))))));
    return sub("controls", "Controls", "How to play", body, { focus: "list", scroll: body, hints: [] });
  }

  function creditsScreen() {
    const body = h("div", { class: "pt-scroll pt-credits", tabindex: "0", "data-nav": "list" }, el("ul", "", [...m.credits, "Type: Barlow Condensed and Barlow Semi Condensed by The Barlow Project Authors, SIL Open Font License."].map((c) => txt("li", "", c))));
    return sub("credits", "Credits", "Made with", body, { focus: "list", scroll: body, hints: [] });
  }

  // ------------------------------------------------------------ keys

  function keys(ev, code) {
    const dir = DIRS[code];
    const cur = document.activeElement;
    if (!dir) {
      if (code === "Enter" && cur && cur.matches && cur.matches("a[data-nav]")) return true;
      return false;
    }
    ev.preventDefault();
    const all = items();
    if (!all.includes(cur)) {
      focusId(screen.focus);
      return true;
    }
    if (!dialog && screen.scroll && cur === screen.scroll && dir[1]) {
      if (dir[1] < 0 && cur.scrollTop <= 0) focusId("back");
      else cur.scrollBy({ top: dir[1] * 120, behavior: "smooth" });
      return true;
    }
    if (dir[0] && cur.turn) {
      cur.turn(dir[0]);
      return true;
    }
    if (dialog) {
      focus(all[(all.indexOf(cur) + 1) % all.length]);
      return true;
    }
    if (dir[1]) {
      // Up and down walk the screen in its own order, so Down from Play reaches Situations in every layout.
      const seq = all.filter((n) => n.dataset.nav !== "take");
      const from = cur.dataset.nav === "take" ? screen.list.querySelector(".on") : cur;
      focus(seq[(seq.indexOf(from) + dir[1] + seq.length) % seq.length]);
      return true;
    }
    if (screen.list) {
      if (dir[0] > 0) focusId("take");
      else focus(screen.list.querySelector(".on"));
      return true;
    }
    const to = nearest(cur, all, dir);
    if (to) focus(to);
    return true;
  }

  show(m.paused ? pauseScreen : startScreen);
  return {
    el: root,
    keys,
    go: () => {
      const n = scope().querySelector("[data-start]");
      if (n) n.click();
    },
    esc: () => (dialog ? closeDialog() : screen.back && screen.back()),
    shown: () => focusId(screen.focus),
  };
}
