// The tile hub: First Person's home screen, pause panel, playbook picker and
// confirmations. main.js hands over finished facts and callbacks (`api`).
import { h } from "../../../js/ui/dom.js";
import { PLAYBOOKS, PLAYBOOK_ORDER, mechanicBlurb } from "../../../js/sim/playbooks.js";
import { ALL, GROUPS, byId, teamLook } from "../situation-words.js";
import { icon, el, sp, key, tile, btn, pips, meter, level, teamVars, paint, arrowKeys, hoverFocus, focusOn, focusables } from "./kit.js";
import { fallbackStadium, routeArt, fieldStrip, heroField } from "./art.js";

const FEATURED = ["2025-wc-bears-down-11-packers", "2018-wk2-vikings-td-plus-two", "2022-wk2-jets-down-13-browns", "2014-nfccg-seahawks-down-12-packers", "2012-div-ravens-mile-high-miracle", "2023-mnf-titans-down-14-dolphins"];
const TEND = [["underCenter", "Under center"], ["playAction", "Play action"], ["motion", "Motion"], ["rpo", "RPO"]];
const TYPE = { pa: "Play action", quick: "Quick", dropback: "Dropback", screen: "Screen", run: "Run", rpo: "RPO", trick: "Trick" };
const MECH = { runCredibility: "Run credibility", betterAnswer: "Better answers", personnelForcing: "Forced matchups", condensedSplits: "Condensed splits", timingPurity: "Pure timing", rpo: "Run-pass options", windowDressing: "Window dressing", shiftSystem: "Shift system", longFake: "Long fakes", trickPlay: "Trick plays" };

// The last frame of the live stadium, kept for the hero tile.
let frame = null;
let live = false;
let current = null;
let lastFocus = null;

// Behind the home screen the camera stands back and up from the quarterback.
export function hubCamera(cam, s, aspect) {
  if (!current || !current.isConnected || current.dataset.screen === "pause") return false;
  const x = s.qb.x - 1.6;
  const y = s.los - 8.6;
  const z = 2.5;
  const tx = s.qb.x + 0.3;
  const ty = s.los + 2;
  const tz = 0.55;
  Object.assign(cam, { x, y, z, yaw: Math.atan2(ty - y, tx - x), pitch: Math.atan2(tz - z, Math.hypot(tx - x, ty - y)), roll: 0, fov: aspect < 1 ? 74 : 50 });
  return true;
}

export function hubDrawn(canvas) {
  live = true;
  if (!frame) frame = document.createElement("canvas");
  const w = Math.min(1280, canvas.width);
  const hh = Math.round((canvas.height * w) / canvas.width);
  if (!w || !hh) return;
  frame.width = w;
  frame.height = hh;
  frame.getContext("2d").drawImage(canvas, 0, 0, w, hh);
  frame.className = "hb-live";
  if (current && current.isConnected) reveal(current);
}

function reveal(root) {
  root.classList.add("is-live");
  const slot = root.querySelector(".hb-window");
  if (slot && frame && frame.parentNode !== slot) slot.append(frame);
}

const look = (t, code) => ({ ...teamLook(t), code: code || t.abbr });
const sides = (th) => (th.road ? [look(th.away, th.awayKey), look(th.home, th.homeKey)] : [look(th.home, th.homeKey), look(th.away, th.awayKey)]);
// The year and stage only, without league marks.
const eventOf = (s) => {
  const y = (/\d{4}/.exec(s.event) || [s.sit.date.slice(0, 4)])[0];
  const wk = /Week (\d+)/.exec(s.event);
  return wk ? `${y} · Week ${wk[1]}` : `${y} · ${/Super Bowl/.test(s.event) ? "Championship" : "Playoffs"}`;
};
const bookLook = (b) => ({ color: b.colors.primary, trim: b.colors.secondary });
const blurb = (m) => {
  const t = mechanicBlurb(m).replace(/^[\w -]{1,20}: /, "");
  return t[0].toUpperCase() + t.slice(1);
};
const shortName = (b) => b.displayName.replace(/-style$/, "");

function shell(screen, us, them) {
  const root = h("div", { class: `tv hb hb-${screen}`, dataset: { screen }, vars: { ...teamVars("us", us), ...(them ? teamVars("them", them) : {}) } });
  root.append(el("hb-back", screen === "pause" ? null : fallbackStadium(), el("hb-shade"), el("hb-beams"), el("hb-grain")));
  hoverFocus(root);
  current = root;
  return root;
}

function hints(items) {
  return el("hb-hints", items.map(([k, label]) => sp("hb-hint", [].concat(k).map((x) => key(x === "arrows" || x === "enter" ? icon(x) : x)), sp("", label))));
}

function soundButton(api, cls = "hb-iconbtn") {
  const b = btn({ class: cls, "data-nav": "sound" });
  const sync = () => {
    const on = api.sound();
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-label", on ? "Sound on" : "Sound off");
    b.replaceChildren(icon(on ? "sound" : "mute"), sp("hb-sound-l", on ? "Sound on" : "Sound off"));
  };
  b.addEventListener("click", () => {
    api.setSound(!api.sound());
    sync();
  });
  b.sync = sync;
  sync();
  return b;
}

// ---------------------------------------------------------------- dialogs
function dialogs(root, body) {
  let open = null;
  const close = () => {
    if (!open) return false;
    const { layer, from } = open;
    open = null;
    layer.remove();
    body.inert = false;
    root.classList.remove("has-dialog");
    focusOn(from && from.isConnected ? from : focusables(body)[0], false);
    return true;
  };
  const show = (content, cls = "") => {
    const from = document.activeElement;
    const box = h("section", { class: `hb-dialog ${cls}`, role: "dialog", "aria-modal": "true" }, content);
    const layer = el("hb-layer", box);
    layer.addEventListener("click", (ev) => ev.target === layer && close());
    body.inert = true;
    root.classList.add("has-dialog");
    root.append(layer);
    open = { layer, from, box };
    focusOn(box.querySelector("[data-first]") || focusables(box)[0], false);
  };
  const confirm = ({ title, text, yes, go, tone = "warn" }) =>
    show(
      [
        el("hb-dialog-mark", icon(tone === "warn" ? "warn" : "restart")),
        h("h2", { class: "hb-display", text: title }),
        h("p", { text }),
        el("hb-dialog-row", btn({ class: "hb-btn", "data-first": "", onclick: close }, "Cancel"), btn({ class: "hb-btn danger", "data-confirm": "", onclick: go }, yes)),
      ],
      "confirm"
    );
  const done = () => el("hb-dialog-row", btn({ class: "hb-btn", "data-first": "", onclick: close }, "Done"));
  const settings = (list, changed) =>
    show(
      [
        h("h2", { class: "hb-display", text: "Settings" }),
        el(
          "hb-sets",
          list.map((o) => {
            const seg = h("div", { class: "hb-seg", role: "group", "aria-label": o.label });
            const mark = (v) => [...seg.children].forEach((c) => c.setAttribute("aria-pressed", String(c.dataset.v === v)));
            seg.append(...o.options.map(([v, t]) => btn({ "data-v": v, onclick: () => (o.set(v), mark(v), changed && changed()) }, t)));
            mark(o.value);
            return el("hb-set", sp("", o.label), seg);
          })
        ),
        done(),
      ],
      "settings"
    );
  const controls = (groups) =>
    show(
      [
        h("h2", { class: "hb-display", text: "Controls" }),
        el("hb-ctls", groups.map(([title, rows]) => el("hb-ctl", title ? sp("hb-eyebrow", title) : null, h("ul", {}, rows.map(([k, does]) => (Array.isArray(k) ? h("li", {}, sp("", does), sp("hb-keys", k.map(key))) : h("li", {}, sp("", k), h("b", { text: does })))))))),
        done(),
      ],
      "controls"
    );
  const credits = (lines) =>
    show([h("h2", { class: "hb-display", text: "Credits" }), h("ul", { class: "hb-credits" }, [...lines, "Type: Sora and Saira Condensed, SIL Open Font License 1.1."].map((t) => h("li", { text: t }))), done()], "credits");
  return { show, close, confirm, settings, controls, credits, scope: () => (open ? open.box : root), isOpen: () => !!open };
}

// ---------------------------------------------------------------- top bar
function topbar(api, active, nav) {
  const tabs = [
    ["home", "Home", nav.home],
    ["situations", "Situations", nav.situations],
    ["playbook", "Playbook", nav.playbook],
    ["settings", "Settings", nav.settings],
  ];
  const sound = soundButton(api);
  const bar = h(
    "header",
    { class: "hb-top" },
    el("hb-brand", h("b", { text: "QB1" }), sp("", "First", h("br"), "Person")),
    h(
      "nav",
      { class: "hb-tabs", "aria-label": "Sections" },
      key("Q"),
      tabs.map(([id, label, go]) => btn({ class: "hb-tab", "data-tab": id, "aria-current": id === active ? "page" : null, onclick: go }, label)),
      key("E")
    ),
    el("hb-top-r", sp("hb-date", api.dateText), sound, h("a", { class: "hb-iconbtn hb-mainlink", href: "../", "data-f": "", "aria-label": "Main game" }, sp("", "Main game"), icon("out")))
  );
  const cycle = (d) => {
    const i = tabs.findIndex((t) => t[0] === active);
    tabs[(i + d + tabs.length) % tabs.length][2]();
  };
  return { bar, sound, cycle };
}

// ---------------------------------------------------------------- home
function heroTile(d) {
  const side = (t, who) => sp(`hb-side ${who}`, sp("hb-side-tag", who === "us" ? "You" : "Defense"), h("b", { class: "hb-code", text: t.code }), sp("hb-city", t.city));
  const status =
    d.grade != null
      ? sp("hb-status graded", h("b", { class: "hb-num hb-grade", text: d.grade.toFixed(1) }), sp("hb-status-t", sp("hb-eyebrow", d.band), pips(5, d.marks)))
      : sp("hb-status", sp("hb-status-t", sp("hb-eyebrow", d.status), pips(5, d.marks, d.at)));
  return tile(
    { id: "daily", cls: "hb-hero", go: d.go, start: true, i: 0, label: `Daily Five number ${d.number}. ${d.us.city} against ${d.them.city}. ${d.status}. ${d.act}` },
    sp("hb-window", heroField()),
    sp("hb-wash us"),
    sp("hb-wash them"),
    sp("hb-slash"),
    sp("hb-hero-in",
      sp("hb-hero-top",
        sp("hb-hero-title", sp("hb-chip hot", sp("hb-dot"), "Daily Five"), sp("hb-no", sp("", "No."), h("b", { class: "hb-num", text: String(d.number) }))),
        sp("hb-chip glass", icon(d.weatherIcon), d.weather)
      ),
      sp("hb-versus", side(d.us, "us"), sp("hb-vs", "VS"), side(d.them, "them")),
      sp("hb-hero-foot", status, sp("hb-cta", icon("play"), sp("", d.act)))
    )
  );
}

function scoreRow(t, to, who) {
  return sp(`hb-score ${who}`, sp("hb-score-code", t.code), sp("hb-score-city", t.city), sp("hb-tos", [0, 1, 2].map((i) => h("i", { class: i < to ? "on" : "" }))), h("b", { class: "hb-num", text: String(t.score) }));
}

function situationTile(s, go) {
  const st = s.sit.start;
  return tile(
    { id: "situations", cls: "hb-sit", go, i: 1, vars: { ...teamVars("a", s.us), ...teamVars("b", s.them) }, label: `Situations. ${ALL.length} real finishes. Featured: ${s.name}` },
    sp("hb-sit-art", h("b", { class: "hb-ghost", text: s.clock })),
    sp("hb-sit-in",
      sp("hb-head", sp("hb-title", "Situations"), sp("hb-count", h("b", { class: "hb-num", text: String(ALL.length) }), sp("", "real finishes"))),
      sp("hb-feature",
        sp("hb-eyebrow", icon("clock"), `Featured · ${eventOf(s)}`),
        sp("hb-clockrow", h("b", { class: "hb-num hb-clock", text: s.clock }), sp("hb-clock-t", h("b", { text: `${s.quarter} qtr` }), sp("", s.need))),
        sp("hb-fcopy", sp("hb-fname", s.name), sp("hb-brief", s.brief)),
        sp("hb-board", scoreRow(s.us, st.timeouts, "us"), scoreRow(s.them, st.oppTimeouts, "them")),
        sp("hb-strip", fieldStrip(st.los), sp("hb-strip-t", sp("", s.spot), sp("hb-diff", level(s.sit.difficulty), s.level)))
      ),
      sp("hb-groups", GROUPS.map((g) => sp("", h("b", { class: "hb-num", text: String(ALL.filter((x) => x.group === g.id).length) }), g.name))),
      sp("hb-more", "Browse all", icon("next"))
    )
  );
}

const tendRows = (b, all = false) => TEND.filter(([k]) => all || b.tendencies[k] != null).slice(0, all ? 4 : 3).map(([k, l]) => meter(l, b.tendencies[k] || 0, 0.8));

function bookTile(b, go) {
  return tile(
    { id: "playbook", cls: "hb-book", go, i: 2, vars: teamVars("a", bookLook(b)), label: `Playbook: ${b.displayName}. Change playbook` },
    sp("hb-book-in",
      sp("hb-book-l",
        sp("hb-eyebrow", icon("book"), "Playbook"),
        sp("hb-title", shortName(b), h("small", { text: "style" })),
        sp("hb-style", b.qbStyle, level(b.difficulty, 3)),
        sp("hb-ident", b.identity),
        sp("hb-book-foot", sp("hb-more", "Change playbook", icon("next")), sp("hb-book-n", h("b", { class: "hb-num", text: String(b.plays.length) }), " plays"))
      ),
      sp("hb-book-r", tendRows(b))
    )
  );
}

function utilTile(id, ico, label, sub, go, i) {
  return tile({ id, cls: `hb-util u-${id}`, go, i }, sp("hb-util-ico", icon(ico)), sp("hb-util-t", h("b", { text: label }), sub ? sp("", sub) : null));
}

export function homeMenu(api) {
  const d = api.daily();
  [d.us, d.them] = sides(d.theme);
  const root = shell("home", d.us, d.them);
  const body = el("hb-body");
  root.append(body);
  const dlg = dialogs(root, body);
  const leave = (id, fn) => () => {
    lastFocus = id;
    fn();
  };
  const toBooks = leave("playbook", () => api.open(bookMenu(api)));
  const toSits = leave("situations", api.situations);
  const settings = () => dlg.settings(api.settings(), () => top.sound.sync());
  const top = topbar(api, "home", { home: () => focusOn(root.querySelector("[data-start]")), situations: toSits, playbook: toBooks, settings });
  const credits = () => dlg.credits(api.credits);
  const feat = byId(FEATURED[d.number % FEATURED.length]) || ALL[0];
  const book = PLAYBOOKS[api.book()];
  const go = d.go;
  d.go = () => {
    lastFocus = null;
    go();
  };
  const grid = el(
    "hb-grid",
    heroTile(d),
    situationTile(feat, toSits),
    bookTile(book, toBooks),
    el(
      "hb-utils",
      d.canRestart
        ? utilTile("restart", "restart", "Start over", "New five", () => dlg.confirm({ title: "Start over?", text: "Your progress in today's five will be cleared.", yes: "Start over", go: api.restart, tone: "restart" }), 3)
        : utilTile("settings", "settings", "Settings", api.camText(), settings, 3),
      d.canRestart ? utilTile("settings", "settings", "Settings", api.camText(), settings, 4) : null,
      utilTile("controls", "controls", "Controls", api.touch ? "Touch" : "Keys & mouse", () => dlg.controls(api.controls()), 4),
      d.canRestart ? null : utilTile("credits", "credits", "Credits", "Assets & type", credits, 5)
    )
  );
  if (d.canRestart) top.bar.querySelector(".hb-top-r").prepend(btn({ class: "hb-iconbtn", "data-nav": "credits", "aria-label": "Credits", onclick: credits }, icon("credits")));
  body.append(top.bar, el("hb-main", grid), h("footer", { class: "hb-foot" }, sp("hb-foot-note", d.note), hints([["arrows", "Move"], ["enter", "Select"], [["Q", "E"], "Switch tab"]])));
  if (live) reveal(root);
  return {
    el: root,
    go: d.go,
    esc: () => dlg.close(),
    keys(ev, code) {
      if (arrowKeys(dlg.scope(), ev, code)) return true;
      if (!dlg.isOpen() && (code === "KeyQ" || code === "KeyE") && !ev.repeat) {
        top.cycle(code === "KeyE" ? 1 : -1);
        return true;
      }
      return false;
    },
    shown() {
      const back = lastFocus && root.querySelector(`[data-nav="${lastFocus}"]`);
      lastFocus = null;
      focusOn(back || root.querySelector("[data-start]"), false);
    },
  };
}

// ---------------------------------------------------------------- playbooks
export function bookMenu(api) {
  const now = api.book();
  const root = shell("books", bookLook(PLAYBOOKS[now]));
  const body = el("hb-body");
  root.append(body);
  const back = () => api.menu();
  const dlg = dialogs(root, body);
  const top = topbar(api, "playbook", { home: back, situations: api.situations, playbook: () => {}, settings: () => dlg.settings(api.settings(), () => top.sound.sync()) });
  const detail = el("hb-detail");
  let at = now;
  const pick = (id) => {
    api.setBook(id);
    api.menu();
  };
  const show = (id) => {
    at = id;
    const b = PLAYBOOKS[id];
    paint(root, teamVars("us", bookLook(b)));
    paint(detail, teamVars("a", bookLook(b)));
    for (const c of cards.children) c.setAttribute("aria-current", String(c.dataset.book === id));
    detail.replaceChildren(
      el("hb-detail-art", el("hb-detail-card", routeArt(id)), el("hb-detail-name", sp("hb-eyebrow", b.qbStyle), h("h2", { class: "hb-display", text: b.displayName }), h("p", { text: b.identity }))),
      el(
        "hb-detail-cols",
        el("hb-col", sp("hb-eyebrow", "Tendencies"), tendRows(b, true), el("hb-facts", sp("", h("b", { class: "hb-num", text: String(b.plays.length) }), "plays"), sp("", level(b.difficulty, 3), ["", "Approachable", "Demanding", "Expert"][b.difficulty]))),
        el("hb-col", sp("hb-eyebrow", "Signature"), b.mechanics.map((m) => el("hb-mech", h("b", { text: MECH[m] || m }), sp("", blurb(m)))), sp("hb-eyebrow gap", "Formations"), el("hb-forms", Object.values(b.verbiage.formations).map((f) => sp("", f)))),
        el("hb-col plays", sp("hb-eyebrow", "Call sheet"), h("ul", { class: "hb-calls" }, b.plays.map((p) => h("li", {}, sp("", p.name), h("i", { class: `ty-${p.type}`, text: TYPE[p.type] || p.type })))))
      ),
      el("hb-detail-foot", btn({ class: "hb-btn primary", "data-pick": "", onclick: () => pick(id) }, icon("check"), id === now ? "Keep this playbook" : "Use this playbook"))
    );
  };
  const cards = el(
    "hb-cards",
    PLAYBOOK_ORDER.map((id, i) => {
      const b = PLAYBOOKS[id];
      const c = tile(
        { cls: "hb-card", i, vars: teamVars("a", bookLook(b)), label: b.displayName, go: (ev) => (api.touch && at !== id ? show(id) : pick(id)) },
        sp("hb-card-art", routeArt(id)),
        id === now ? sp("hb-chip hot", icon("check"), "Active") : null,
        sp("hb-card-t", h("b", { class: "hb-title", text: shortName(b) }), sp("", b.qbStyle))
      );
      c.dataset.book = id;
      c.addEventListener("focus", () => !api.touch && at !== id && show(id));
      return c;
    })
  );
  body.append(
    top.bar,
    el("hb-main hb-books-main", el("hb-pagehead", btn({ class: "hb-backbtn", onclick: back, "aria-label": "Back" }, icon("back")), h("h1", { class: "hb-display", text: "Playbook" }), sp("hb-sub", "Each book has its own Daily Five.")), cards, detail),
    h("footer", { class: "hb-foot" }, sp("hb-foot-note", ""), hints([["arrows", "Browse"], ["enter", "Choose"], ["Esc", "Back"]]))
  );
  show(now);
  if (live) reveal(root);
  return {
    el: root,
    go: () => pick(at),
    esc: () => dlg.close() || back(),
    keys(ev, code) {
      if (arrowKeys(dlg.scope(), ev, code)) return true;
      if (!dlg.isOpen() && (code === "KeyQ" || code === "KeyE") && !ev.repeat) {
        top.cycle(code === "KeyE" ? 1 : -1);
        return true;
      }
      return false;
    },
    shown: () => focusOn(cards.querySelector(`[data-book="${now}"]`), api.touch),
  };
}

// ---------------------------------------------------------------- pause
export function pauseMenu(api) {
  const g = api.game();
  const [us, them] = sides(g.theme);
  const root = shell("pause", us, them);
  const body = el("hb-body");
  root.append(body);
  const dlg = dialogs(root, body);
  const book = PLAYBOOKS[g.book];
  const sound = soundButton(api);
  const stat = ([l, v]) => el("hb-stat", h("b", { class: "hb-num", text: String(v) }), sp("", l));
  const matchup = el("hb-match", sp("hb-tm us", us.code), sp("hb-match-vs", "vs"), sp("hb-tm them", them.code), sp("hb-match-t", `${us.city} vs ${them.city}`));

  let head;
  if (g.sit) {
    const s = g.sit;
    head = el(
      "hb-phead sit",
      el("hb-phead-l", sp("hb-eyebrow", eventOf(s)), h("h2", { class: "hb-display", text: s.name }), sp("hb-sub", s.need)),
      el("hb-pscore", sp("hb-tm us", us.code), h("b", { class: "hb-num", text: String(s.us) }), sp("hb-pclock", h("b", { class: "hb-num", text: s.clock }), sp("", s.quarter)), h("b", { class: "hb-num", text: String(s.them) }), sp("hb-tm them", them.code))
    );
  } else {
    head = el(
      "hb-phead",
      el("hb-phead-l", sp("hb-eyebrow", `Daily Five · No. ${g.number}`), el("hb-snapof", sp("hb-snapof-l", "Snap"), h("b", { class: "hb-num", text: String(g.snap) }), sp("hb-of", `/ ${g.total}`)), pips(g.total, g.marks, g.marks.length)),
      el("hb-phead-r", matchup, g.next ? el("hb-next", sp("hb-eyebrow", "On the field"), h("b", { text: g.next }), sp("", g.spot)) : null)
    );
  }

  const act = (id, ico, label, sub, go, i) => tile({ id, cls: `hb-act a-${id}`, go, i }, sp("hb-util-ico", icon(ico)), sp("hb-util-t", h("b", { text: label }), sp("", sub)));
  const panel = h(
    "section",
    { class: "hb-panel", "aria-label": "Paused" },
    el("hb-ptop", h("h1", { class: "hb-display" }, icon("pause"), "Paused"), sp("hb-pbook", icon("book"), book ? book.displayName : ""), sound),
    el("hb-pstatus", h("b", { class: "hb-ghost", "aria-hidden": "true", text: us.code }), head, el("hb-stats", g.stats.map(stat))),
    el(
      "hb-acts",
      tile({ id: "resume", cls: "hb-resume", go: api.resume, start: true, i: 0 }, sp("hb-resume-art", icon("play")), sp("hb-resume-ico", icon("play")), sp("hb-resume-t", h("b", { class: "hb-display", text: "Resume" }), sp("", g.resumeNote))),
      act("restart", "restart", "Restart", g.sit ? "From the first snap" : "Back to snap 1", () => dlg.confirm({ title: g.sit ? "Restart situation?" : "Restart today's five?", text: g.sit ? "The score and clock go back to where this finish began." : "Every snap you've played in this five will be cleared.", yes: "Restart", go: api.restart, tone: "restart" }), 1),
      act("situations", "clock", "Situations", `${ALL.length} finishes`, api.situations, 2),
      act("settings", "settings", "Settings", "Camera, quality", () => dlg.settings(api.settings(), () => sound.sync()), 3),
      act("controls", "controls", "Controls", api.touch ? "Touch" : "Keys & mouse", () => dlg.controls(api.controls()), 4),
      act("quit", "quit", "Quit", "To main menu", () => dlg.confirm({ title: "Quit to main menu?", text: g.quitNote, yes: "Quit", go: api.quit }), 5)
    )
  );
  body.append(panel, h("footer", { class: "hb-foot" }, sp("hb-foot-note", ""), hints([["arrows", "Move"], ["enter", "Select"], ["Esc", "Resume"]])));
  return {
    el: root,
    go: api.resume,
    esc: () => dlg.close() || api.resume(),
    keys: (ev, code) => arrowKeys(dlg.scope(), ev, code),
    shown: () => focusOn(root.querySelector("[data-start]"), false),
  };
}
