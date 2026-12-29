// The film-room front end: the start menu, the playbook binder, and the
// pause menu as a wristband card. main.js hands over finished facts and
// callbacks; everything drawn here is styled in ../../menus.css.
import { h } from "../../../js/ui/dom.js";
import { ALL as SITUATIONS, GROUPS } from "../situation-words.js";
import { pad, matchup, downText, spot, scoreText, callName, formName, weatherText, diagramOf, diagramFor, bookInfo, allBooks } from "./data.js";
import { s, underline, loopMark, tick, cross, arrowIcon, soundIcon, diagram, fieldStrip, telestrate, teleMid, fallbackField } from "./ink.js";
import { filmCamera, projector } from "./film.js";

const btn = (props, ...kids) => h("button", { type: "button", ...props }, ...kids);
const lab = (text, cls = "") => h("span", { class: `fr-lab ${cls}`, text });
const key = (k) => h("kbd", { class: "fr-key", text: k });
const swatch = (t) => h("i", { class: "fr-swatch", vars: { "--c": t.color || t.primary, "--t": t.trim || t.secondary } });

function dateText(k) {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).replace(/,/g, "");
}

// ------------------------------------------------------------ navigation

// One list of entries with a single marked one. Arrows move it, the mouse
// moves it, and real focus follows.
function navigator(root, { onMark = () => {}, across = false } = {}) {
  let at = null;
  const items = () => [...root.querySelectorAll("[data-nav]")].filter((el) => !el.disabled && !el.closest("[inert]") && el.getClientRects().length);
  const mark = (el, focus = true) => {
    if (!el) return;
    if (focus && document.activeElement !== el) el.focus({ preventScroll: true });
    if (at === el) return;
    if (at) at.classList.remove("on");
    at = el;
    el.classList.add("on");
    onMark(el.dataset.nav, el);
  };
  root.addEventListener("focusin", (ev) => {
    const el = ev.target.closest && ev.target.closest("[data-nav]");
    if (el) mark(el, false);
  });
  root.addEventListener("pointermove", (ev) => {
    if (ev.pointerType !== "mouse" || (!ev.movementX && !ev.movementY)) return;
    const el = ev.target.closest && ev.target.closest("[data-nav]");
    if (el && el !== at && !el.closest("[inert]")) mark(el);
  });
  return {
    get at() {
      return at;
    },
    mark,
    to(id) {
      const list = items();
      at = null;
      for (const el of root.querySelectorAll("[data-nav].on")) el.classList.remove("on");
      mark(list.find((el) => el.dataset.nav === id) || list[0]);
    },
    keys(ev, code) {
      const step = { ArrowDown: 1, ArrowUp: -1, KeyS: 1, KeyW: -1, ArrowRight: 1, ArrowLeft: -1 }[code];
      if (step) {
        ev.preventDefault();
        const list = items();
        const i = list.indexOf(at);
        const next = list[(i + step + list.length) % list.length];
        mark(next);
        if (next) next.scrollIntoView({ block: "nearest", inline: "nearest" });
        return true;
      }
      if (code === "Home" || code === "End") {
        ev.preventDefault();
        const list = items();
        mark(code === "Home" ? list[0] : list[list.length - 1]);
        return true;
      }
      if ((code === "Enter" || code === "Space") && at && at.isConnected) {
        ev.preventDefault();
        if (!ev.repeat) at.click();
        return true;
      }
      return false;
    },
  };
}

function entry({ id, n, title, meta, go, lead = false, sub = null, act = null }) {
  return btn(
    { class: `fr-entry${lead ? " lead" : ""}`, "data-nav": id, "data-start": lead, onclick: go, vars: { "--n": n } },
    h("span", { class: "fr-fill", "aria-hidden": "true" }),
    h("span", { class: "fr-num", text: pad(n) }),
    h("span", { class: "fr-name" }, h("span", { class: "fr-title" }, title, underline(n)), sub ? h("span", { class: "fr-sub", text: sub }) : null),
    act ? h("span", { class: "fr-act" }, act, arrowIcon()) : h("span", { class: "fr-meta" }, meta || "", arrowIcon())
  );
}

function soundToggle(api) {
  const el = btn({ class: "fr-util", "data-nav": "sound", "aria-pressed": String(api.sound()) });
  const sync = () => {
    const on = api.sound();
    el.setAttribute("aria-pressed", String(on));
    el.replaceChildren(soundIcon(on), h("span", { text: "Sound" }), h("b", { text: on ? "On" : "Off" }));
  };
  el.addEventListener("click", () => {
    api.setSound(!api.sound());
    sync();
  });
  sync();
  return el;
}

const hints = (...pairs) => h("div", { class: "fr-hints", "aria-hidden": "true" }, pairs.map(([ks, what]) => h("span", {}, ks.map(key), what)));

// ------------------------------------------------------------ pieces

function paneHead(n, title, right) {
  return h("header", { class: "fr-pane-head" }, h("span", { class: "fr-pane-n", text: n }), lab(title, "strong"), h("i", { class: "fr-rule" }), right ? lab(right) : null);
}

function cell(title, right, ...body) {
  return h("section", { class: "fr-cell" }, h("div", { class: "fr-cell-head" }, lab(title), right ? lab(right, "dim") : null), ...body);
}

function versus(m) {
  const side = (t, cls) => h("span", { class: `fr-team ${cls}` }, swatch(t), h("span", { class: "fr-city", text: t.city }));
  return h("div", { class: "fr-versus" }, side(m.us, "us"), h("span", { class: "fr-vs", text: m.road ? "at" : "vs" }), side(m.them, "them"));
}

function facts(rows) {
  return h("dl", { class: "fr-facts" }, rows.map(([k, v]) => h("div", {}, h("dt", { text: k }), h("dd", { text: v }))));
}

function callSheet(snaps, { done = [], now = 0, reveal = false } = {}) {
  return h(
    "ol",
    { class: "fr-calls" },
    [0, 1, 2, 3, 4].map((i) => {
      const sc = snaps[i];
      const past = done[i];
      const state = past ? "past" : i === now ? "now" : "";
      const last = past ? past.grade : i === now && sc ? callName(sc) : reveal && sc ? callName(sc) : sc ? scoreText(sc) : "";
      return h(
        "li",
        { class: `${state}${sc || past ? "" : " wait"}`, vars: { "--i": i } },
        h("span", { class: "c-n" }, pad(i + 1), state === "now" ? loopMark(i + 2) : null),
        h("span", { class: "c-dd", text: sc ? downText(sc) : past ? past.call : "" }),
        h("span", { class: "c-spot", text: sc ? spot(sc.los) : "" }),
        h("span", { class: "c-clock", text: sc && sc.quarter ? `${sc.quarter} ${sc.clock}` : "" }),
        h("span", { class: "c-last", text: last })
      );
    })
  );
}

function meters(list) {
  return h(
    "div",
    { class: "fr-meters" },
    list.map(([k, v], i) => h("div", { class: "fr-meter", vars: { "--v": v, "--i": i } }, lab(k), h("span", { class: "bar" }, h("i")), h("b", { text: `${Math.round(v * 100)}%` })))
  );
}

// A board whose diagram is drawn to the size it is given.
function board(d, opts = {}) {
  const el = h("div", { class: "fr-board" });
  let cur = d;
  let size = "";
  const draw = () => {
    const w = Math.round(el.clientWidth);
    const hh = Math.round(el.clientHeight);
    if (!w || !hh) return;
    size = `${w}x${hh}`;
    // Drawn in a space about 420 wide, so strokes keep their weight.
    const k = Math.max(0.8, Math.min(1.35, w / 440));
    el.replaceChildren(diagram(cur, { ...opts, w: w / k, h: hh / k }));
  };
  new ResizeObserver(() => `${Math.round(el.clientWidth)}x${Math.round(el.clientHeight)}` !== size && draw()).observe(el);
  el.redraw = (next) => {
    cur = next;
    draw();
  };
  return el;
}

function diagramCell(d, title, right, opts) {
  return cell(title, right, board(d, opts));
}

function controlsList(groups) {
  return h(
    "div",
    { class: "fr-controls" },
    groups.map(([title, rows]) =>
      h(
        "section",
        {},
        title ? lab(title, "strong") : null,
        h("ul", {}, rows.map(([press, does]) => h("li", {}, h("span", { text: Array.isArray(press) ? does : press }), h("span", { class: "ks" }, Array.isArray(press) ? press.map(key) : h("b", { text: does })))))
      )
    )
  );
}

function settingsList(api, onChange) {
  return h(
    "div",
    { class: "fr-settings" },
    api.settings().map((row) => {
      const group = h("div", { class: "fr-seg" });
      for (const [v, text] of row.options) {
        const b = btn({ "data-nav": `set-${row.label}-${v}`, "aria-pressed": String(v === row.value), text });
        b.addEventListener("click", () => {
          row.set(v);
          for (const o of group.children) o.setAttribute("aria-pressed", String(o === b));
          if (onChange) onChange();
        });
        group.append(b);
      }
      return h("div", { class: "fr-setting" }, h("span", { class: "fr-setting-l", text: row.label }), group);
    })
  );
}

const settingValue = (row) => (row.options.find(([v]) => v === row.value) || [, row.value])[1];

function creditsList(api) {
  const lines = [...api.credits, "Type: Archivo by Omnibus-Type and IBM Plex Mono by IBM, SIL Open Font License 1.1."];
  return h(
    "ol",
    { class: "fr-credits" },
    lines.map((line, i) => {
      const cut = line.indexOf(": ");
      return h("li", { vars: { "--i": i } }, h("span", { class: "c-n", text: pad(i + 1) }), h("b", { text: cut > 0 ? line.slice(0, cut) : "Credit" }), h("span", { text: cut > 0 ? line.slice(cut + 2) : line }));
    })
  );
}

function scoreRow(sit, i) {
  const side = (t) => h("span", { class: "fr-score" }, swatch(t), h("span", { text: t.code }), h("b", { text: t.score }));
  return h(
    "li",
    { class: i === 0 ? "now" : "", vars: { "--i": i } },
    side(sit.us),
    side(sit.them),
    h("span", { class: "c-clock", text: `${sit.quarter} ${sit.clock}` }),
    h("span", { class: "c-last", text: sit.name })
  );
}

// One of each kind, turning with the day.
function featured(num) {
  const picks = [];
  for (let r = 0; r < 2; r++)
    for (const g of GROUPS) {
      const list = SITUATIONS.filter((x) => x.group === g.id);
      picks.push(list[(num * 3 + r * 4 + picks.length) % list.length]);
    }
  // Lead with a well-known two-minute finish.
  const first = SITUATIONS.find((x) => x.id === "2021-div-chiefs-13-seconds-fg") || picks[0];
  return [first, ...picks.filter((x) => x !== first)].slice(0, 5);
}

// ------------------------------------------------------------ the film

let live = null; // the start menu on screen, for the camera

export const filmUp = () => !!live && live.el.isConnected;

// Called by draw() for the preview frame. False leaves the game's own camera.
const mids = new WeakMap();
function midOf(state) {
  if (!mids.has(state)) mids.set(state, teleMid(diagramOf(state, null)));
  return mids.get(state);
}

export function aimFilm(cam, state, size) {
  if (!live || !live.el.isConnected) return false;
  const rect = live.rect();
  if (!rect.width) return false;
  Object.assign(cam, filmCamera(state.ballX, state.los, rect, size.w, size.h, midOf(state)));
  return true;
}

export function filmDrawn(state, scenario, cam, size) {
  if (live && live.el.isConnected) live.drawn(state, scenario, { ...cam }, { ...size });
}

function filmWindow() {
  const back = s("svg", { class: "fr-fallback", "aria-hidden": "true" });
  const tele = s("svg", { class: "fr-teles", "aria-hidden": "true" });
  const tl = h("div", { class: "fr-osd tl" });
  const tr = h("div", { class: "fr-osd tr" });
  const bl = h("div", { class: "fr-osd bl" });
  const br = h("div", { class: "fr-osd br" });
  const wait = h("div", { class: "fr-wait", role: "status" }, h("i"), lab("Loading film"));
  const el = h(
    "div",
    { class: "fr-film" },
    h("div", { class: "fr-matte" }, back, wait),
    h("div", { class: "fr-grade" }),
    tele,
    h("div", { class: "fr-corners", "aria-hidden": "true" }, h("i"), h("i"), h("i"), h("i")),
    tl,
    tr,
    bl,
    br
  );
  return { el, back, tele, tl, tr, bl, br };
}

const osd = (k, v, cls = "") => h("span", { class: `fr-chip ${cls}` }, k ? h("em", { text: k }) : null, v);

// ------------------------------------------------------------ start menu

let lastFocus = "daily";

export function startMenu(api) {
  const root = h("div", { class: "fr fr-start enter", role: "dialog", "aria-label": "Main menu" });
  const film = filmWindow();
  const rail = h("nav", { class: "fr-rail", "aria-label": "Menu" });
  const pane = h("div", { class: "fr-pane", "aria-live": "polite" });
  const stage = h("div", { class: "fr-stage" }, film.el, pane);
  root.append(rail, stage);

  let view = "home";
  let shown = null;
  let drawn = null;
  let mode = "routes";
  let snaps = api.daily.snaps();

  let lastRect = { left: 0, top: 0, width: 0, height: 0 };
  const rect = () => {
    const r = film.el.getBoundingClientRect();
    if (r.width && r.height) lastRect = r;
    return lastRect;
  };

  function paintFilm() {
    const r = rect();
    if (!r.width) return;
    const W = drawn ? drawn.size.w : window.innerWidth;
    const H = drawn ? drawn.size.h : window.innerHeight;
    const first = snaps[0] || bookInfo(api.book()).lead.sc;
    const los = drawn ? drawn.state.los : first.los;
    const d = drawn ? drawn.d : diagramFor(first);
    const cam = drawn ? drawn.cam : filmCamera(first.ballX, first.los, r, W, H, teleMid(d));
    const project = projector(cam, r, W, H);
    if (!drawn) fallbackField(film.back, project, r.width, r.height, los);
    const inside = (m) => {
      const p = project(m.x, m.y, 0);
      return p && p.x > 40 && p.x < r.width - 40 && p.y > 50;
    };
    const deep = drawn ? [...drawn.state.defense].filter(inside).sort((a, b) => b.y - a.y).slice(0, 5) : [];
    telestrate(film.tele, d, project, r.width, r.height, { mode, defense: deep, men: !drawn });
    const sc = drawn ? drawn.scenario : first;
    film.bl.replaceChildren(...(mode === "defense" ? [osd("Scout", "Coverage shell", "hot"), osd("", "Deep defenders")] : [osd("Call", d ? d.title : callName(sc), "hot"), osd("", sc ? formName(sc) : "")]));
    film.br.replaceChildren(osd("", sc ? downText(sc) : ""), osd("Ball", spot(los)));
  }

  function setOsd() {
    const m = matchup(api.theme());
    film.tl.replaceChildren(osd("", "All-22", "rec"), osd("Cam", "End zone"));
    film.tr.replaceChildren(osd("", `${m.us.code} ${m.road ? "@" : "v"} ${m.them.code}`), osd("", weatherText(api.weather)));
  }

  const cta = (text, go) => btn({ class: "fr-cta", tabindex: "-1", onclick: go }, h("span", { text }), arrowIcon());

  // ---- detail panes

  const panes = {
    daily() {
      const L = api.lead();
      const m = matchup(api.theme());
      const now = L.saved ? L.saved.index : 0;
      const sc = snaps[now] || snaps[0];
      const d = diagramFor(sc) || diagramFor(bookInfo(api.book()).lead.sc);
      return [
        paneHead("01", `Daily Five · No. ${api.daily.number}`, dateText(api.daily.date)),
        h(
          "div",
          { class: "fr-hero" },
          h("div", { class: "fr-hero-main" }, lab(L.note || (m.road ? "Road game · five snaps" : "Home game · five snaps"), "dim"), versus(m)),
          L.grade != null ? h("div", { class: "fr-grade-n" }, lab("Today"), h("b", {}, L.grade.toFixed(1), loopMark(4))) : null,
          cta(L.act, L.go)
        ),
        h(
          "div",
          { class: "fr-cells" },
          cell("Call sheet", "Down · Ball · Clock", callSheet(snaps, { done: L.saved ? L.saved.done : [], now })),
          diagramCell(d, now ? `Snap ${pad(now + 1)}` : "Opener", sc ? callName(sc) : d && d.title)
        ),
      ];
    },
    situations() {
      const list = featured(api.daily.number);
      const f = list[0];
      return [
        paneHead("02", "Situations", `${SITUATIONS.length} real finishes`),
        h("div", { class: "fr-hero" }, h("div", { class: "fr-hero-main" }, lab(f.event, "dim"), h("h2", { class: "fr-h2", text: f.name })), cta("Browse", api.situations)),
        h(
          "div",
          { class: "fr-cells" },
          cell("From the archive", GROUPS.map((g) => g.name).join(" · "), h("ol", { class: "fr-calls fr-sits" }, list.map(scoreRow))),
          cell(
            "The drive",
            f.level,
            h("div", { class: "fr-board col" }, fieldStrip(f.sit.start.los, { hold: f.group === "run-out" }), facts([["Need", f.need], ["Clock", f.clock], ["To go", `${100 - Math.round(f.sit.start.los)} yd`]]))
          )
        ),
      ];
    },
    playbook() {
      const b = bookInfo(api.book());
      return [
        paneHead("03", "Playbook", `${pad(allBooks().findIndex((x) => x.id === b.id) + 1)} / 05`),
        h("div", { class: "fr-hero" }, h("div", { class: "fr-hero-main" }, lab(`${b.style} · ${b.level}`, "dim"), h("h2", { class: "fr-h2" }, swatch(b.colors), b.name)), cta("Change", () => open("playbook"))),
        h("div", { class: "fr-cells" }, cell("Identity", `${b.calls.length} pass calls`, h("p", { class: "fr-copy", text: b.identity }), meters(b.tendencies)), diagramCell(diagramFor(b.lead.sc), "Signature", b.lead.name)),
      ];
    },
    settings() {
      return [
        paneHead("04", "Settings", "Saved on this device"),
        h("div", { class: "fr-hero" }, h("div", { class: "fr-hero-main" }, lab("Your setup", "dim"), h("h2", { class: "fr-h2", text: "Camera, sound, picture" })), cta("Adjust", () => open("settings"))),
        h("div", { class: "fr-cells one" }, cell("Current", "", facts(api.settings().map((r) => [r.label, settingValue(r)])))),
      ];
    },
    controls() {
      const g = api.controls();
      const brief = g.length > 1 ? [[g[0][0], g[0][1].slice(0, 5)], [g[1][0], g[1][1].slice(0, 5)]] : [[g[0][0], g[0][1].slice(0, 5)]];
      return [
        paneHead("05", "Controls", api.touch() ? "Touch" : "Keyboard & mouse"),
        h("div", { class: "fr-hero" }, h("div", { class: "fr-hero-main" }, lab("In the helmet", "dim"), h("h2", { class: "fr-h2", text: "Read it, then let it go" })), cta("All controls", () => open("controls"))),
        h("div", { class: "fr-cells one" }, cell("Essentials", "", controlsList(brief))),
      ];
    },
    credits() {
      return [
        paneHead("06", "Credits", "Open assets"),
        h("div", { class: "fr-hero" }, h("div", { class: "fr-hero-main" }, lab("QB1 First Person", "dim"), h("h2", { class: "fr-h2", text: "Built with open work" })), cta("Read", () => open("credits"))),
        h("div", { class: "fr-cells one" }, cell("Sources", "", creditsList(api))),
      ];
    },
  };

  function show(id, force = false) {
    if (view !== "home" || !panes[id] || (id === shown && !force)) return;
    shown = id;
    lastFocus = id;
    pane.dataset.for = id;
    pane.replaceChildren(h("div", { class: `fr-page${force ? " still" : ""}` }, panes[id]()));
    const next = id === "situations" ? "defense" : "routes";
    if (next !== mode) {
      mode = next;
      paintFilm();
    }
  }

  // ---- playbook binder

  let pick = null;
  let callAt = 0;
  let tapped = false;
  function bookPane() {
    const b = bookInfo(pick);
    const call = b.calls[callAt] || b.calls[0];
    const d = diagramFor(call.sc);
    const current = pick === api.book();
    const big = board(d, { ahead: 20 });
    const cap = h("div", { class: "fr-cell-head" });
    const setCap = (c, dd) => cap.replaceChildren(lab(c.name, "strong"), lab(dd ? dd.subtitle : c.form, "dim"));
    setCap(call, d);
    const list = h(
      "ol",
      { class: "fr-index" },
      b.calls.map((c, i) => {
        const row = btn(
          { class: i === callAt ? "sel" : "", tabindex: "-1" },
          h("span", { class: "c-n", text: String(100 + i * 10 + (allBooks().indexOf(b) + 1)) }),
          h("span", { class: "c-name", text: c.name }),
          h("span", { class: "c-type", text: c.type })
        );
        const choose = () => {
          if (callAt === i) return;
          callAt = i;
          for (const o of list.querySelectorAll("button")) o.classList.toggle("sel", o === row);
          const dd = diagramFor(c.sc);
          big.redraw(dd);
          setCap(c, dd);
        };
        row.addEventListener("click", choose);
        row.addEventListener("pointerenter", (ev) => ev.pointerType === "mouse" && choose());
        return h("li", { vars: { "--i": i } }, row);
      })
    );
    pane.dataset.for = "binder";
    pane.replaceChildren(
      h(
        "div",
        { class: "fr-page" },
        paneHead("03", current ? "Playbook · In use" : "Playbook · Preview", `${b.style} · ${b.level}`),
        h(
          "div",
          { class: "fr-hero" },
          h("div", { class: "fr-hero-main" }, h("h2", { class: "fr-h1" }, swatch(b.colors), b.name), h("p", { class: "fr-copy", text: b.identity })),
          cta(current ? "Keep this book" : "Install book", () => choose(pick))
        ),
        h(
          "div",
          { class: "fr-binder" },
          h("div", { class: "fr-main" }, h("section", { class: "fr-cell big" }, cap, big), cell("Tendencies", `Personnel ${b.personnel.map(([k, v]) => `${k} · ${Math.round(v * 100)}%`).join("  /  ")}`, meters(b.tendencies))),
          h(
            "div",
            { class: "fr-side" },
            cell("Calls", `${b.calls.length}`, list),
            cell("What sets it apart", "", h("ul", { class: "fr-traits" }, b.traits.map((t, i) => h("li", {}, h("span", { class: "c-n", text: String.fromCharCode(65 + i) }), t))))
          )
        )
      )
    );
  }

  function choose(id) {
    if (id !== api.book()) {
      api.setBook(id);
      snaps = api.daily.snaps();
      watchDaily();
      setOsd();
    }
    open("home", "playbook");
  }

  // ---- views

  const nav = navigator(root, {
    onMark(id) {
      if (view === "home") show(id);
      else if (view === "playbook" && id.startsWith("book-") && id.slice(5) !== pick) {
        pick = id.slice(5);
        const b = bookInfo(pick);
        callAt = Math.max(0, b.calls.indexOf(b.lead));
        bookPane();
      }
    },
  });

  const brand = () =>
    h(
      "header",
      { class: "fr-brand" },
      h("div", { class: "fr-mark" }, h("b", { text: "QB1" }), h("span", {}, "First", h("br"), "Person")),
      h("div", { class: "fr-brand-meta" }, lab("Game plan"), lab(`No. ${api.daily.number}`, "dim"))
    );

  const backBtn = (to) => btn({ class: "fr-back", "data-nav": "back", onclick: () => open("home", to) }, arrowIcon("left"), h("span", { text: "Back" }), key("Esc"));

  function open(next, focus) {
    view = next;
    root.dataset.view = next;
    if (next === "home") {
      const L = api.lead();
      const b = bookInfo(api.book());
      const m = matchup(api.theme());
      rail.replaceChildren(
        brand(),
        h(
          "div",
          { class: "fr-list" },
          entry({ id: "daily", n: 1, title: "Daily Five", lead: true, go: L.go, act: L.act, sub: L.short || `No. ${api.daily.number} · ${m.us.code} ${m.road ? "@" : "vs"} ${m.them.code}` }),
          entry({ id: "situations", n: 2, title: "Situations", meta: `${SITUATIONS.length} finishes`, go: api.situations }),
          entry({ id: "playbook", n: 3, title: "Playbook", meta: "5 books", go: () => open("playbook") }),
          entry({ id: "settings", n: 4, title: "Settings", go: () => open("settings") }),
          entry({ id: "controls", n: 5, title: "Controls", go: () => open("controls") }),
          entry({ id: "credits", n: 6, title: "Credits", go: () => open("credits") })
        ),
        h(
          "div",
          { class: "fr-install" },
          h("div", { class: "fr-cell-head" }, lab("Installed"), lab(b.style, "dim")),
          h("div", { class: "fr-install-row" }, swatch(b.colors), h("b", { text: b.name }), h("span", { class: "fr-pips", title: b.level }, [1, 2, 3].map((i) => h("i", { class: i <= b.difficulty ? "f" : "" }))))
        ),
        h("footer", { class: "fr-foot" }, soundToggle(api), h("a", { class: "fr-util", href: "../", "data-nav": "main" }, h("span", { text: "Main game" }), arrowIcon("out"))),
        hints([["↑", "↓"], "Move"], [["↵"], "Select"])
      );
      shown = null;
      show(focus || "daily");
      nav.to(focus || "daily");
      return;
    }
    if (next === "playbook") {
      pick = api.book();
      const b = bookInfo(pick);
      callAt = Math.max(0, b.calls.indexOf(b.lead));
      rail.replaceChildren(
        backBtn("playbook"),
        h("div", { class: "fr-rail-head" }, lab("03 / Install", "dim"), h("h1", { class: "fr-h2", text: "Playbook" })),
        h(
          "div",
          { class: "fr-list books" },
          allBooks().map((x, i) =>
            btn(
              { class: "fr-entry book", "data-nav": `book-${x.id}`, onpointerdown: (ev) => (tapped = ev.pointerType !== "mouse" && pick !== x.id), onclick: () => (tapped ? ((tapped = false), nav.to(`book-${x.id}`)) : choose(x.id)), vars: { "--n": i + 1 } },
              h("span", { class: "fr-fill", "aria-hidden": "true" }),
              h("span", { class: "fr-num", text: pad(i + 1) }),
              h("span", { class: "fr-name" }, h("span", { class: "fr-title" }, x.short, underline(i + 3)), h("span", { class: "fr-sub", text: x.style })),
              x.id === api.book() ? h("span", { class: "fr-meta cur" }, tick(i + 1), "In use") : h("span", { class: "fr-meta" }, swatch(x.colors))
            )
          )
        ),
        h("p", { class: "fr-note" }, lab("Note", "strong"), "Each playbook gets its own five snaps every day. Everyone on the same book plays the same five."),
        hints([["↑", "↓"], "Browse"], [["↵"], "Install"], [["Esc"], "Back"])
      );
      bookPane();
      nav.to(`book-${pick}`);
      return;
    }
    const titles = { settings: ["04", "Settings"], controls: ["05", "Controls"], credits: ["06", "Credits"] };
    const [n, title] = titles[next];
    const body = next === "settings" ? settingsList(api) : next === "controls" ? controlsList(api.controls()) : creditsList(api);
    rail.replaceChildren(backBtn(next), h("div", { class: "fr-rail-head" }, lab(`${n} / ${title}`, "dim"), h("h1", { class: "fr-h2", text: title })), h("div", { class: "fr-list" }), hints([["Esc"], "Back"]));
    pane.dataset.for = `sheet-${next}`;
    pane.replaceChildren(h("div", { class: "fr-page sheet" }, paneHead(n, title, ""), h("div", { class: "fr-scroll" }, body)));
    nav.to(next === "settings" ? (pane.querySelector('[aria-pressed="true"]') || {}).dataset?.nav : "back");
  }

  function watchDaily() {
    const book = api.book();
    api.daily.load((list) => {
      if (!root.isConnected || book !== api.book()) return;
      snaps = list;
      if (view === "home" && shown === "daily") show("daily", true);
      if (!drawn) paintFilm();
    });
  }

  const onResize = () => {
    if (!root.isConnected) return window.removeEventListener("resize", onResize);
    if (!drawn) paintFilm();
  };

  return {
    el: root,
    shown() {
      live = {
        el: root,
        rect,
        drawn(state, scenario, cam, size) {
          const same = drawn && drawn.state === state;
          drawn = { state, scenario, cam, size, d: same ? drawn.d : diagramOf(state, scenario) };
          root.classList.add("lit");
          paintFilm();
        },
      };
      setOsd();
      open("home", lastFocus);
      paintFilm();
      watchDaily();
      window.addEventListener("resize", onResize);
      setTimeout(() => root.classList.remove("enter"), 1800);
    },
    go: () => api.lead().go(),
    esc() {
      if (view !== "home") open("home", view);
    },
    keys(ev, code) {
      if (code === "Backspace" && view !== "home") {
        ev.preventDefault();
        open("home", view);
        return true;
      }
      if (view === "controls" && (code === "ArrowDown" || code === "ArrowUp")) {
        ev.preventDefault();
        pane.querySelector(".fr-scroll").scrollBy(0, code === "ArrowDown" ? 80 : -80);
        return true;
      }
      return nav.keys(ev, code);
    },
  };
}

export const resetFocus = () => (lastFocus = "daily");

// ------------------------------------------------------------ pause menu

export function pauseMenu(api) {
  const g = api.game;
  const m = matchup(api.theme());
  const b = bookInfo(g.book);
  const root = h("div", { class: "fr fr-pause", role: "dialog", "aria-modal": "true", "aria-label": "Paused" });
  const card = h("div", { class: "fr-card" });
  const body = h("div", { class: "fr-card-body" });
  let layer = null;

  const stat = (k, v, cls = "") => h("div", { class: `fr-stat ${cls}` }, h("dt", { text: k }), h("dd", { text: v }));
  const stats = g.sit
    ? [stat(m.us.code, String(g.sit.us), "big"), stat(m.them.code, String(g.sit.them), "big"), stat("Clock", `Q${g.sit.quarter} ${g.sit.clock}`), stat("Playbook", b.short)]
    : [stat("Snap", `${g.snap}/${g.total}`, "big"), stat("Rating", g.rating == null ? "0.0" : g.rating.toFixed(1), "big"), stat("Playbook", b.short), stat("Matchup", `${m.us.code} ${m.road ? "@" : "v"} ${m.them.code}`)];

  const row = (id, n, title, go, meta = "", lead = false) =>
    btn(
      { class: `fr-row${lead ? " lead" : ""}`, "data-nav": id, "data-start": lead, onclick: go, vars: { "--n": n } },
      h("span", { class: "fr-fill", "aria-hidden": "true" }),
      h("span", { class: "fr-num", text: pad(n) }),
      h("span", { class: "fr-title" }, title, underline(n + 11)),
      h("span", { class: "fr-meta" }, meta, arrowIcon())
    );

  const nav = navigator(root);

  function context() {
    const d = diagramOf(g.state, g.scenario);
    const top = g.scenario && d
      ? h("section", { class: "fr-win" }, h("div", { class: "fr-cell-head" }, lab(d.title, "strong"), lab(`${downText(g.scenario)} · ${spot(g.scenario.los)}`)), board(d, { ahead: 16 }))
      : null;
    const below = g.sit
      ? h("section", { class: "fr-win" }, h("div", { class: "fr-cell-head" }, lab("Assignment", "strong"), lab(g.sit.event)), facts([["Need", g.sit.need], ["Timeouts", g.sit.timeouts]]))
      : h("section", { class: "fr-win" }, h("div", { class: "fr-cell-head" }, lab("Script", "strong"), lab(`${g.stats.comp}/${g.stats.att} · ${Math.round(g.stats.yds)} yd · ${g.stats.td} TD`)), callSheet(g.snaps, { done: g.done, now: g.done.length }));
    return h("div", { class: "fr-card-side" }, top, below);
  }

  function home(focus = "resume") {
    layer = null;
    card.dataset.view = "home";
    body.replaceChildren(
      h(
        "nav",
        { class: "fr-rows", "aria-label": "Pause menu" },
        row("resume", 1, "Resume", api.resume, "", true),
        row("restart", 2, "Restart", () => confirm("restart")),
        row("situations", 3, "Situations", api.situations, String(SITUATIONS.length)),
        row("settings", 4, "Settings", () => sheet("settings")),
        row("controls", 5, "Controls", () => sheet("controls")),
        row("quit", 6, "Quit to menu", () => confirm("quit"))
      ),
      context()
    );
    nav.to(focus);
  }

  function sheet(which) {
    layer = which;
    card.dataset.view = "sheet";
    body.replaceChildren(
      h(
        "div",
        { class: "fr-card-sheet" },
        h("div", { class: "fr-sheet-head" }, btn({ class: "fr-back", "data-nav": "back", onclick: () => home(which) }, arrowIcon("left"), h("span", { text: "Back" })), h("h2", { class: "fr-h3", text: which === "settings" ? "Settings" : "Controls" })),
        h("div", { class: "fr-scroll" }, which === "settings" ? settingsList(api, syncSound) : controlsList(api.controls()))
      )
    );
    nav.to("back");
  }

  function confirm(which) {
    layer = which;
    const quit = which === "quit";
    const what = g.sit ? "this situation" : "today's five";
    const kept = !g.sit && g.done.length > 0;
    const copy = quit
      ? kept
        ? `Your ${g.done.length === 1 ? "first snap is" : `${g.done.length} snaps are`} saved. Pick up on snap ${g.done.length + 1} from the main menu.`
        : `Leave ${what} and go back to the main menu. This snap won't count.`
      : g.sit
        ? "The clock and score go back to where the situation began."
        : `Start today's five again from snap 1.${kept ? " The snaps you've played will be cleared." : ""}`;
    const box = h(
      "div",
      { class: "fr-confirm", role: "alertdialog", "aria-modal": "true", "aria-label": quit ? "Quit to main menu?" : "Restart?" },
      h("div", { class: "fr-confirm-tag" }, cross(), lab(quit ? "Kill the drive" : "Replay the series")),
      h("h2", { class: "fr-h2", text: quit ? "Quit to main menu?" : g.sit ? "Restart situation?" : "Restart today's five?" }),
      h("p", { class: "fr-copy", text: copy }),
      h(
        "div",
        { class: "fr-confirm-acts" },
        btn({ class: "fr-btn", "data-nav": "cancel", onclick: () => cancel() }, "Keep playing"),
        btn({ class: "fr-btn danger", "data-nav": "confirm", onclick: quit ? api.quit : api.restart }, quit ? "Quit" : "Restart", arrowIcon())
      )
    );
    const veil = h("div", { class: "fr-veil", onclick: (ev) => ev.target === veil && cancel() }, box);
    card.inert = true;
    root.append(veil);
    nav.to("cancel");
  }

  function cancel() {
    const was = layer;
    const veil = root.querySelector(".fr-veil");
    if (veil) veil.remove();
    card.inert = false;
    if (was === "settings" || was === "controls") return home(was);
    layer = null;
    nav.to(was);
  }

  let snd = soundToggle(api);
  function syncSound() {
    const next = soundToggle(api);
    snd.replaceWith(next);
    snd = next;
  }

  card.append(
    h(
      "header",
      { class: "fr-card-head" },
      h("span", { class: "fr-flag", text: "Paused" }),
      h("h1", { class: "fr-h3", text: g.sit ? g.sit.name : `Daily Five · No. ${api.daily.number}` }),
      h("span", { class: "fr-card-match" }, swatch(m.us), m.us.city, h("em", { text: m.road ? "at" : "vs" }), swatch(m.them), m.them.city)
    ),
    h("dl", { class: "fr-stats" }, stats),
    body,
    h("footer", { class: "fr-card-foot" }, snd, hints([["↑", "↓"], "Move"], [["↵"], "Select"], [["Esc"], "Resume"]))
  );

  root.append(
    h("div", { class: "fr-freeze", "aria-hidden": "true" }),
    h("div", { class: "fr-corners wide", "aria-hidden": "true" }, h("i"), h("i"), h("i"), h("i")),
    h("div", { class: "fr-osd tl wide" }, osd("", "Freeze frame", "hold"), osd("Cam", g.cam)),
    h("div", { class: "fr-osd tr wide" }, osd("QB1", "First Person")),
    h("div", { class: "fr-band" }, card)
  );

  return {
    el: root,
    shown: () => home(),
    go: api.resume,
    esc: () => (layer ? cancel() : api.resume()),
    keys(ev, code) {
      if (layer === "controls" && (code === "ArrowDown" || code === "ArrowUp")) {
        ev.preventDefault();
        body.querySelector(".fr-scroll").scrollBy(0, code === "ArrowDown" ? 80 : -80);
        return true;
      }
      return nav.keys(ev, code);
    },
  };
}
