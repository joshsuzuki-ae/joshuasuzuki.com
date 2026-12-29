// The cinematic rail: a quiet vertical list of type over a graded shot of the
// stadium. One overlay holds every screen (start, pause, playbook, settings,
// controls, credits, confirmations) and moves between them in place. It takes
// finished words and callbacks from main.js. Styles are in ../../menus.css.
import { h, clear } from "../../../js/ui/dom.js";

let sceneLive = false;
let current = null;

// The 3D shot is on the canvas: let the drawn fallback give way to it.
export function sceneShown() {
  sceneLive = true;
  if (current) current.classList.add("live");
}

const svg = (d, cls = "rl-icon") => {
  const ns = "http://www.w3.org/2000/svg";
  const el = document.createElementNS(ns, "svg");
  el.setAttribute("viewBox", "0 0 24 24");
  el.setAttribute("class", cls);
  el.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(ns, "path");
  p.setAttribute("d", d);
  el.append(p);
  return el;
};
const ICON = {
  on: "M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4zM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11",
  off: "M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4zM16 9.5l5 5M21 9.5l-5 5",
  out: "M8 16L16 8M9.5 8H16v6.5",
  back: "M14.5 6l-6 6 6 6",
  go: "M5 12h14M13 6l6 6-6 6",
};

const eyebrow = (text) => h("p", { class: "rl-eyebrow", text });
const swatch = (color) => h("i", { class: "rl-swatch", vars: { "--sw": color }, "aria-hidden": "true" });

function matchup(us, them) {
  return h("p", { class: "rl-matchup" }, h("span", {}, swatch(us.color), us.city), h("em", { text: "vs" }), h("span", {}, swatch(them.color), them.city));
}

function pips(total, done, marks = []) {
  return h(
    "div",
    { class: "rl-pips", "aria-hidden": "true" },
    Array.from({ length: total }, (_, i) => h("i", { class: i < done ? `done ${marks[i] || ""}` : i === done ? "next" : "" }))
  );
}

const facts = (rows) => h("dl", { class: "rl-facts" }, rows.filter(Boolean).map(([k, v]) => h("div", {}, h("dt", { text: k }), h("dd", { text: v }))));
const say = (text) => h("p", { class: "rl-say", text });
const title = (text) => h("h2", { class: "rl-title", text });

const touchy = () => document.body.classList.contains("touch") || matchMedia("(hover: none)").matches;

export function createRail(m) {
  const paused = !!m.game;
  const body = h("div", { class: "rl-body" });
  const hints = h("div", { class: "rl-hints", "aria-hidden": "true" });
  const tools = h("div", { class: "rl-tools" });
  const head = h("header", { class: "rl-head" });
  const foot = h("footer", { class: "rl-foot" }, hints, tools);
  const frame = h("div", { class: "rl-frame" }, head, body, foot);
  const el = h(
    "div",
    { class: `tv rl ${paused ? "rl-pause" : "rl-start"}${sceneLive ? " live" : ""}`, role: "dialog", "aria-modal": "true", "aria-label": paused ? "Paused" : "Main menu" },
    h("div", { class: "rl-fallback", "aria-hidden": "true" }),
    h("div", { class: "rl-depth", "aria-hidden": "true" }),
    h("div", { class: "rl-scrim", "aria-hidden": "true" }),
    frame
  );
  current = el;

  let screen = null; // { name, items, at, back, context }
  let pointer = "";
  el.addEventListener("pointerdown", (ev) => (pointer = ev.pointerType), true);
  el.addEventListener("keydown", () => (pointer = ""), true);

  // ------------------------------------------------------------ pieces
  function item(spec) {
    const label = h("span", { class: "rl-label", text: spec.label });
    const meta = spec.meta != null ? h("span", { class: "rl-meta", text: spec.meta }) : null;
    const inner = h("span", { class: "rl-inner" }, spec.lead || null, label, meta, spec.tail || null);
    const props = { class: `rl-item ${spec.kind || "major"}${spec.cls ? ` ${spec.cls}` : ""}`, "data-nav": spec.id, "data-start": spec.start ? "" : null };
    const node = spec.href ? h("a", { ...props, href: spec.href }, inner) : h("button", { ...props, type: "button" }, inner);
    const it = { ...spec, node, label, metaNode: meta };
    node.addEventListener("pointermove", (ev) => {
      if (ev.pointerType === "mouse" && (ev.movementX || ev.movementY)) hover(it);
    });
    let first = false;
    node.addEventListener("pointerdown", () => (first = screen.items[screen.at] !== it));
    node.addEventListener("focus", () => focus(it, false));
    node.addEventListener("click", (ev) => {
      focus(it);
      if (spec.href) return;
      // A thumb's first tap on a playbook shows it; the second takes it.
      if (spec.preview && first && (pointer === "touch" || pointer === "pen")) return;
      spec.go(it, ev);
    });
    return it;
  }

  // Opening a fold moves the entries under it, so the pointer has to rest a
  // moment before another one opens.
  let dwell = 0;
  let aimed = null;
  function hover(it) {
    if (!screen.folds || !it.fold || it.fold.classList.contains("open")) {
      clearTimeout(dwell);
      aimed = null;
      return focus(it);
    }
    if (aimed === it) return;
    aimed = it;
    clearTimeout(dwell);
    dwell = setTimeout(() => {
      aimed = null;
      if (it.node.isConnected && it.node.matches(":hover")) focus(it);
    }, 110);
  }

  function focus(it, move = true) {
    if (!screen) return;
    const i = screen.items.indexOf(it);
    if (i < 0) return;
    const changed = i !== screen.at;
    screen.at = i;
    screen.items.forEach((x, k) => x.node.classList.toggle("on", k === i));
    if (move && document.activeElement !== it.node) it.node.focus({ preventScroll: true });
    if (screen.folds) {
      if (it.fold) for (const x of screen.items) if (x.fold) x.fold.classList.toggle("open", x === it);
      for (const x of screen.items) if (x.fold) x.fold.classList.toggle("idle", x !== it);
      return;
    }
    if (changed || !screen.shown) {
      screen.shown = true;
      showContext(it);
    }
  }

  function showContext(it) {
    const box = screen.context;
    if (!box) return;
    const make = it.about || screen.about;
    const key = it.about ? it.id : "_";
    if (screen.ctxKey === key) return;
    screen.ctxKey = key;
    const inner = h("div", { class: "rl-ctx-in" }, make ? make(it) : null);
    if (screen.cta && it.about && it.cta) {
      inner.append(h("button", { class: "rl-cta", type: "button", tabindex: "-1", onclick: () => it.go(it) }, h("span", { text: it.cta }), svg(ICON.go)));
    }
    clear(box).append(inner);
  }

  function step(d) {
    const n = screen.items.length;
    if (!n) return;
    focus(screen.items[(screen.at + d + n) % n]);
  }

  function setHints(list) {
    clear(hints).append(...list.filter(Boolean).map(([keys, what]) => h("span", {}, keys.map((k) => h("kbd", { text: k })), what)));
  }

  function soundItem() {
    const it = item({
      id: "sound",
      kind: "tool",
      label: "Sound",
      meta: "",
      lead: h("span", { class: "rl-ico" }),
      go: () => {
        m.setSound(!m.sound());
        sync();
      },
    });
    const sync = () => {
      const on = m.sound();
      it.metaNode.textContent = on ? "On" : "Off";
      it.node.setAttribute("aria-pressed", String(on));
      it.node.querySelector(".rl-ico").replaceChildren(svg(on ? ICON.on : ICON.off));
    };
    sync();
    return it;
  }

  // Puts a screen up. `groups` are lists of items; `extra` sits beside them.
  function show({ name, crumb, heading, groups, extra = null, context = true, folds = false, cta = true, about = null, back = null, at = null, bar = [], keys = [], scroll = null }) {
    const leaving = !!screen;
    const items = [...groups.flat(), ...bar];
    if (folds)
      for (const x of items) {
        if (!x.about) continue;
        x.fold = h("div", { class: "rl-fold", onclick: () => x.go(x) }, h("div", { class: "rl-fold-clip" }, h("div", { class: "rl-ctx-in" }, x.about(x))));
      }
    const list = h("nav", { class: "rl-list", "aria-label": "Menu" }, groups.filter((g) => g.length).map((g) => h("div", { class: `rl-group ${g[0].kind || "major"}` }, g.map((x) => [x.node, x.fold]))));
    const ctx = context && !folds ? h("section", { class: "rl-ctx", "aria-live": "polite" }) : null;
    const page = h("div", { class: `rl-page rl-p-${name}${leaving ? " again" : ""}` }, heading ? h("div", { class: "rl-heading" }, heading) : null, h("div", { class: "rl-cols" }, scroll || list, ctx, extra));
    clearTimeout(dwell);
    aimed = null;
    screen = { name, items, at: -1, back, context: ctx, folds, cta, about, scroll };
    el.dataset.screen = name;
    clear(head).append(
      back && crumb
        ? h("button", { class: "rl-back", type: "button", tabindex: "-1", onclick: back }, svg(ICON.back), h("span", { text: crumb }))
        : h("p", { class: "rl-brand" }, h("b", { text: m.brand }), h("span", { text: "First Person" }))
    );
    if (!back && !paused && m.date) head.append(h("p", { class: "rl-date", text: m.date }));
    if (name === "confirm") clear(head);
    clear(tools).append(...bar.map((x) => x.node));
    clear(body).append(page);
    items.forEach((x, i) => x.node.style.setProperty("--i", i));
    setHints([[["↑", "↓"], scroll ? "Scroll" : "Move"], ...keys, scroll ? null : [["Enter"], "Select"], back ? [["Esc"], name === "pause" ? "Resume" : "Back"] : null]);
    if (items.length) {
      page.classList.add("still");
      focus(items.find((x) => x.id === at) || items[0]);
      void page.offsetHeight;
      page.classList.remove("still");
    }
    else {
      scroll.focus({ preventScroll: true });
    }
  }

  const home = (at) => () => (paused ? pauseScreen(at) : startScreen(at));
  const bookOf = (id) => m.books.find((b) => b.id === id) || m.books[0];

  // ------------------------------------------------------------ start
  function startScreen(at) {
    const d = m.daily();
    const book = bookOf(m.book());
    const daily = item({
      id: "daily",
      label: "Daily Five",
      meta: d.tag,
      cls: d.notable ? "notable" : "",
      start: true,
      cta: d.act,
      go: d.go,
      about: () => [
        h("p", { class: "rl-eyebrow" }, `Daily No. ${d.number}`, h("span", { text: d.status })),
        matchup(d.us, d.them),
        pips(d.total, d.done, d.marks),
        say(d.say),
        facts([d.grade != null ? ["Today's grade", `${d.grade.toFixed(1)} · ${d.band}`] : d.rating != null ? ["Rating", d.rating.toFixed(1)] : ["Kickoff", d.kickoff], ["Playbook", book.name]]),
      ],
    });
    const sits = item({
      id: "situations",
      label: "Situations",
      meta: `${m.situations.count} finishes`,
      cta: "Browse",
      go: m.openSituations,
      about: () => [
        eyebrow(`${m.situations.count} real finishes`),
        title("Finish a real game"),
        say("Take over in the closing minutes, with the score and the clock as they stood that day."),
        facts(m.situations.groups),
      ],
    });
    const pick = item({
      id: "playbook",
      label: "Playbook",
      meta: book.short,
      cta: "Change",
      go: () => bookScreen(),
      about: () => [eyebrow("Current playbook"), h("h2", { class: "rl-title" }, swatch(book.color), book.name), say(book.identity), facts([["Quarterback", book.qbStyle], ["Plays", String(book.count)]])],
    });
    const minor = [
      d.restart ? item({ id: "restart", kind: "minor", label: "Start over", go: () => confirmScreen({ from: "restart", over: `Daily No. ${d.number}`, ask: "Start today's five over?", why: `Your progress on snap ${d.done + 1} will be cleared.`, yes: "Start over", go: d.restart }) }) : null,
      item({ id: "settings", kind: "minor", label: "Settings", go: () => settingsScreen() }),
      item({ id: "controls", kind: "minor", label: "Controls", go: () => controlsScreen() }),
      item({ id: "credits", kind: "minor", label: "Credits", go: () => creditsScreen() }),
    ].filter(Boolean);
    const main = item({ id: "main", kind: "tool", label: "Main game", href: m.mainHref, tail: svg(ICON.out) });
    show({ name: "start", groups: [[daily, sits, pick], minor], bar: [soundItem(), main], folds: true, at });
  }

  // ------------------------------------------------------------ pause
  function status(g) {
    if (g.sit) {
      const side = (t, score) => h("div", { class: "rl-side" }, h("span", {}, swatch(t.color), t.city), h("b", { text: String(score) }));
      return h(
        "aside",
        { class: "rl-status" },
        eyebrow(g.over),
        title(g.title),
        h("div", { class: "rl-score" }, side(g.us, g.sit.us), side(g.them, g.sit.them)),
        facts([["Clock", g.sit.clock], g.line ? ["Down", g.line] : null, ["Objective", g.sit.need], ["Playbook", g.book]])
      );
    }
    return h(
      "aside",
      { class: "rl-status" },
      eyebrow(g.over),
      matchup(g.us, g.them),
      h(
        "div",
        { class: "rl-figures" },
        h("p", { class: "rl-figure" }, h("span", { text: "Snap" }), h("b", {}, String(g.snap), h("small", { text: ` / ${g.total}` }))),
        h("p", { class: "rl-figure" }, h("span", { text: "Rating" }), g.rating != null ? h("b", { text: g.rating.toFixed(1) }) : h("b", { class: "none", text: "–" }))
      ),
      pips(g.total, g.done, g.marks),
      facts([g.line ? ["Down", g.line] : null, g.call ? ["Call", g.call] : null, g.stats ? ["Passing", g.stats] : null, ["Playbook", g.book]])
    );
  }

  function pauseScreen(at) {
    const g = m.game;
    const major = [
      item({ id: "resume", label: "Resume", start: true, go: m.resume }),
      item({ id: "restart", label: "Restart", go: () => confirmScreen({ from: "restart", over: g.over, ask: g.sit ? "Restart this situation?" : "Restart today's five?", why: g.sit ? "The score and clock go back to where the situation began." : "Every snap you've played today will be cleared and you'll start again from snap 1.", yes: "Restart", go: m.restart }) }),
      item({ id: "situations", label: "Situations", go: m.openSituations }),
    ];
    const minor = [
      item({ id: "settings", kind: "minor", label: "Settings", go: () => settingsScreen() }),
      item({ id: "controls", kind: "minor", label: "Controls", go: () => controlsScreen() }),
      item({
        id: "quit",
        kind: "minor",
        label: "Quit to main menu",
        go: () => confirmScreen({ from: "quit", over: g.over, ask: "Quit to the main menu?", why: g.sit ? "This attempt ends here. You can pick the situation again any time." : g.saved ? `Your progress is saved. You can resume from snap ${g.done + 1}.` : "You haven't finished a snap yet, so today's five will start fresh.", yes: "Quit", go: m.quit }),
      }),
    ];
    show({ name: "pause", heading: [h("p", { class: "rl-brand" }, h("i", { class: "rl-paused", "aria-hidden": "true" }), h("span", { text: "Game paused" }))], groups: [major, minor], extra: status(g), context: false, back: m.resume, bar: [soundItem()], at });
  }

  // ------------------------------------------------------------ confirm
  function confirmScreen({ from, over, ask, why, yes, go }) {
    const back = home(from);
    show({
      name: "confirm",
      heading: [eyebrow(over), h("h1", { class: "rl-ask", text: ask }), say(why)],
      groups: [[item({ id: "confirm", label: yes, go }), item({ id: "cancel", label: "Cancel", go: back })]],
      context: false,
      back,
      at: "cancel",
    });
  }

  // ------------------------------------------------------------ playbook
  function bookScreen() {
    const now = m.book();
    const back = home("playbook");
    const meter = ([k, v]) => h("div", { class: "rl-meter" }, h("span", { text: k }), h("i", { vars: { "--v": `${Math.round(Math.min(1, v / 0.7) * 100)}%` } }), h("b", { text: `${Math.round(v * 100)}%` }));
    const items = m.books.map((b) =>
      item({
        id: `book-${b.id}`,
        label: b.short,
        meta: b.id === now ? "Current" : null,
        cls: b.id === now ? "current" : "",
        preview: true,
        cta: b.id === now ? "Keep this playbook" : "Use this playbook",
        go: () => {
          if (b.id !== now) m.setBook(b.id);
          back();
        },
        about: () => [
          h("p", { class: "rl-eyebrow rl-kicker" }, swatch(b.color), b.qbStyle),
          title(b.name),
          say(b.identity),
          h("div", { class: "rl-meters" }, b.tendencies.map(meter)),
          h("div", { class: "rl-plays" }, eyebrow("Signature plays"), h("ul", {}, b.plays.slice(0, 6).map((p) => h("li", { text: p })))),
          h("p", { class: "rl-note", text: b.note }),
        ],
      })
    );
    show({ name: "books", crumb: "Main menu", heading: [h("h1", { class: "rl-h1", text: "Choose your playbook" })], groups: [items], back, at: `book-${now}` });
  }

  // ------------------------------------------------------------ settings
  function settingsScreen() {
    const rows = m.settings().map((s, i) => {
      let v = s.value;
      const val = h("span", { class: "rl-val" });
      const dots = h("span", { class: "rl-dots", "aria-hidden": "true" }, s.options.map(() => h("i")));
      const sync = () => {
        const k = s.options.findIndex(([o]) => o === v);
        val.textContent = (s.options[k] || s.options[0])[1];
        [...dots.children].forEach((d, j) => d.classList.toggle("on", j === k));
      };
      const turn = (d) => {
        const k = Math.max(0, s.options.findIndex(([o]) => o === v));
        v = s.options[(k + d + s.options.length) % s.options.length][0];
        s.set(v);
        sync();
      };
      sync();
      return item({ id: `set-${i}`, kind: "row", label: s.label, turn, go: () => turn(1), tail: h("span", { class: "rl-pick" }, h("span", { class: "rl-valrow" }, h("i", { text: "‹" }), val, h("i", { text: "›" })), dots) });
    });
    show({ name: "settings", crumb: paused ? "Paused" : "Main menu", heading: [h("h1", { class: "rl-h1", text: "Settings" })], groups: [rows], context: false, back: home("settings"), keys: [[["←", "→"], "Change"]] });
  }

  function readScreen(name, crumb, content) {
    const scroll = h("div", { class: "rl-read", tabindex: "-1" }, content);
    show({ name, crumb: paused ? "Paused" : "Main menu", heading: [h("h1", { class: "rl-h1", text: crumb })], groups: [], context: false, back: home(name), scroll });
  }
  const controlsScreen = () =>
    readScreen(
      "controls",
      "Controls",
      m.controls().map(([group, rows]) =>
        h("section", {}, group ? eyebrow(group) : null, h("ul", {}, rows.map(([press, does]) => h("li", {}, h("span", { text: does }), h("span", { class: "rl-keys" }, Array.isArray(press) ? press.map((k) => h("kbd", { text: k })) : h("b", { text: press }))))))
      )
    );
  const creditsScreen = () => readScreen("credits", "Credits", h("ul", { class: "rl-credits" }, [...m.credits, "Typeface: Archivo by Omnibus-Type, SIL Open Font License 1.1."].map((c) => h("li", { text: c }))));

  // ------------------------------------------------------------ keys
  function keys(ev, code) {
    if (!screen) return false;
    const it = screen.items[screen.at];
    const take = (fn) => {
      ev.preventDefault();
      fn();
      return true;
    };
    if (code === "Escape" || code === "Backspace") {
      if (code === "Backspace" && (!screen.back || screen.name === "pause")) return false;
      return take(() => !ev.repeat && screen.back && screen.back());
    }
    clearTimeout(dwell);
    aimed = null;
    if (screen.scroll) {
      if (code === "ArrowDown" || code === "ArrowUp") return take(() => screen.scroll.scrollBy({ top: code === "ArrowDown" ? 120 : -120, behavior: "smooth" }));
      if (code === "Enter" || code === "ArrowLeft") return take(() => !ev.repeat && screen.back());
      return false;
    }
    if (code === "ArrowDown" || code === "KeyS") return take(() => step(1));
    if (code === "ArrowUp" || code === "KeyW") return take(() => step(-1));
    if (code === "ArrowRight" || code === "ArrowLeft") {
      const d = code === "ArrowRight" ? 1 : -1;
      if (it.turn) return take(() => it.turn(d));
      if (it.kind === "tool" || (it.kind === "minor" && getComputedStyle(it.node.parentElement).flexDirection === "row")) return take(() => step(d));
      if (d < 0 && screen.back && screen.name !== "pause") return take(() => screen.back());
      return take(() => {});
    }
    if (code === "Home") return take(() => focus(screen.items[0]));
    if (code === "End") return take(() => focus(screen.items[screen.items.length - 1]));
    if (code === "Enter" || code === "Space") return take(() => !ev.repeat && it.node.click());
    if (code === "Tab") return take(() => step(ev.shiftKey ? -1 : 1));
    return false;
  }

  return {
    el,
    keys,
    go: () => screen && screen.items[screen.at] && screen.items[screen.at].node.click(),
    esc: () => screen && screen.back && screen.back(),
    shown() {
      if (touchy()) el.classList.add("thumbs");
      home()();
    },
  };
}
