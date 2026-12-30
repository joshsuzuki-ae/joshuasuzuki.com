// The controls screen: the essentials drawn large, the rest by phase of play
// with a way to jump between phases, and the tutorial beside them.
// Everything listed comes from controlsFor(); a row it doesn't recognize is
// listed plainly.
import { h, svg, icon, key, button, tabs, frame, scroller, scrollKeys, chip } from "./kit.js";
import { controlsFor } from "./settings.js";
import { cue } from "./bridge.js";
import { focusOn } from "./nav.js";
import { dailyState, screenRulesFor } from "./model.js";
import { withScreenHelp } from "../hud/screen-card-model.js";
import { LESSONS, loadProgress, guideGate, playedBefore } from "../controls/guide-steps.js";

// ------------------------------------------------------------ reading the bindings

const KINDS = [
  { kind: "lob", name: "Lob", what: "A high, soft arc", is: /\blob\b/i, plain: /^(throw a )?lob( it)?$/i },
  { kind: "throw", name: "Throw", what: "A fast, flat bullet", is: /\bbullet\b|^(throw|pass)$/i, plain: /^(throw|pass)( a bullet)?$|^bullet$/i },
  { kind: "snap", name: "Snap", is: /\bsnap\b/i, plain: /^snap( the ball)?$/i },
  { kind: "look", name: "Look", is: /\blook\b|turn (his|your) head/i, plain: /^look( around)?$/i },
  { kind: "move", name: "Move", is: /\bmove\b|^(move (and|or|&) )?scramble$/i, plain: /^move( (and|or|&) scramble)?$/i, named: (a) => (/\bscramble\b/i.test(a) ? "Scramble" : "Move") },
];

// Which picture a gesture gets, or "" for none.
export function gestureKind(gesture, device = "keys") {
  const g = String(gesture || "").toLowerCase();
  if (!g) return "";
  if (device === "touch") {
    if (/\bstick\b/.test(g)) return "stick";
    if (/\b(hold|long[- ]press|press and hold)\b/.test(g)) return "hold";
    if (/\b(drag|swipe|slide)\b/.test(g)) return "drag";
    if (/\b(tap|press|touch)\b/.test(g)) return "tap";
    return "";
  }
  if (/right[- ]?(click|button|mouse)/.test(g)) return "right";
  if (/\b(hold|press and hold)\b/.test(g)) return "hold";
  if (/\bdrag\b/.test(g)) return "drag";
  if (/\bclick\b/.test(g)) return "click";
  if (/\b(scroll|wheel)\b/.test(g)) return "wheel";
  if (/\b(mouse|move|aim|hover|point)\b/.test(g)) return "move";
  return "";
}

const hasInput = (r) => !!r.gesture || r.keys.length > 0;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// What an essential's card says under its name.
function cardOf(k, r, device) {
  const action = String(r.action || "").trim();
  const notes = [];
  let lead = r.gesture;
  let hint = r.hint || "";
  // Keys alone: the first thing the hint says reads better than the action again.
  const split = !lead && k.named && k.plain.test(action) ? hint.match(/^(.+?)\. (.+)$/) : null;
  if (split) [lead, hint] = [split[1], split[2]];
  else if (!lead) lead = action;
  else if (!k.plain.test(action)) notes.push(action);
  else if (k.what && !r.hint) notes.push(k.what);
  const alt = r.gesture ? r.keys : [];
  let altWords = "";
  // "Or Shift with a click" already names the other way in.
  if (alt.length === 1 && /^or\b/i.test(hint) && hint.toLowerCase().includes(alt[0].toLowerCase())) {
    altWords = hint;
    hint = "";
  }
  if (hint) notes.push(cap(hint));
  const named = device === "touch" && k.kind === "snap" ? (r.gesture.match(/^(?:tap|press)\s+(?:the\s+)?([A-Za-z]{2,8})(?:\s+or\s+[A-Za-z]{2,8})?(?:\s+button)?$/i) || [])[1] || "" : "";
  return { kind: k.kind, name: k.named ? k.named(action) : k.name, lead, notes, alt, altWords, keys: r.gesture ? [] : r.keys, gesture: r.gesture, glyph: gestureKind(r.gesture, device), named, row: r };
}

// Splits the groups into the essentials to draw and the rest to list.
// { hero: group id or null, cards, rest } where `rest` are the hero group's
// rows that stay in a plain list.
export function essentials(groups, device = "keys") {
  const none = { hero: null, cards: [], rest: [] };
  const g = groups[0];
  if (!g || !(g.id === "basics" || /^(the )?(basics|essentials)\b/i.test(g.title || ""))) return none;
  const cards = [];
  const rest = [];
  for (const r of g.rows) {
    const action = String(r.action || "");
    const k = hasInput(r) && !/\baway\b/i.test(action) ? KINDS.find((x) => x.is.test(action)) : null;
    if (k && !cards.some((c) => c.kind === k.kind)) cards.push(cardOf(k, r, device));
    else rest.push(r);
  }
  return cards.length >= 2 ? { hero: g.id, cards, rest } : none;
}

// When a tutorial asked for now begins. `start`: "now" before a snap,
// "next" during or after one, "daily" or "resume" from outside a game.
const WHEN = { now: "It starts right away.", next: "It starts on your next snap.", daily: "It opens today's Daily.", resume: "It picks up your saved Daily." };
const STOCK = /^(how to play|replay tutorial)$/i;

// What the tutorial's card says. `status` is the guide's own, where known.
// A label of the menus' own choosing is kept as given.
export function guideCard({ label = "", status = "", returning = false, learned = null, inGame = false, start = "", say = "" } = {}) {
  const again = /replay|restart|again|over/i.test(label);
  const carryOn = /resume|continue|carry on|keep going/i.test(label);
  let state = ["new", "active", "done", "skipped"].includes(status) ? status : again ? "again" : "new";
  if (state === "new" && again) state = "again";
  const total = LESSONS.length;
  const count = Array.isArray(learned) ? LESSONS.filter((l) => learned.includes(l)).length : 0;
  const when = WHEN[start] || (inGame ? "It starts on your next snap." : "You'll play it out on the field.");
  const card = { state, label, primary: true, chip: "Tutorial", tone: "", title: "Learn on the field", say: `Short lessons you play through. ${when}`, done: -1, total, tell: start === "next" };
  switch (state) {
    case "new":
      if (!returning) Object.assign(card, { chip: "New here?", tone: "hot", say: `Learn each move by doing it. ${when}` });
      break;
    case "active": {
      const sofar = count ? `${count} of ${total} lessons learned. ` : "";
      let then = inGame ? "Go back to keep playing, or start over." : "Start over from the first lesson.";
      if (carryOn) then = `Carry on where you left off. ${when}`;
      else if (start === "next") then = "Starting over begins on your next snap.";
      else if (start === "daily" || start === "resume") then = `Start over in ${start === "resume" ? "your saved" : "today's"} Daily.`;
      Object.assign(card, { chip: "In progress", tone: "hot", title: inGame ? "Tutorial running" : "Tutorial under way", say: sofar + then, primary: carryOn, done: count || -1, tell: true });
      if (STOCK.test(label)) card.label = "Restart tutorial";
      break;
    }
    case "done":
      Object.assign(card, { chip: "Completed", tone: "good", title: "You know the basics", say: `Go through the lessons again. ${when}`, primary: false, done: total });
      break;
    case "skipped":
      Object.assign(card, { chip: "Skipped", title: "Pick up the basics", say: `${carryOn ? "Carry on where you left off." : "Go through the lessons from the start."} ${when}`, primary: false, done: count || -1 });
      break;
    default:
      Object.assign(card, { title: "Brush up on the basics", say: `Go through the lessons again. ${when}`, primary: false });
  }
  if (typeof say === "string" && say) Object.assign(card, { say, tell: true });
  return card;
}

function startOf(info) {
  if (!info) return "";
  if (info.inGame) {
    const app = info.app;
    const s = app && app.state;
    if (!s) return "";
    const g = info.game;
    const aside = app.sitSnap || app.sideline || (g && g.mode === "situation" && (g.recap || g.specialResult));
    return s.phase === "presnap" && !aside ? "now" : "next";
  }
  try {
    return info.prefs && dailyState(info.prefs, info.dateKey, info.book).status === "resume" ? "resume" : "daily";
  } catch {
    return "daily";
  }
}

function guideNow(guide, info) {
  const own = globalThis.fpControls && globalThis.fpControls.guide;
  let status = guide.status || (own && typeof own.status === "string" ? own.status : "");
  let learned = Array.isArray(guide.learned) ? guide.learned : null;
  let returning = guide.returning === true;
  if (status) {
    try {
      const fresh = guideGate({ params: new URLSearchParams(location.search) }).fresh;
      const p = loadProgress(globalThis.localStorage);
      if (!fresh) {
        if (guide.returning === undefined) returning = p.returning === true || (p.status === "new" && playedBefore(info && info.prefs));
        // After a reload the guide may call saved progress new until the next snap.
        if (!guide.status && status === "new" && p.status === "active") status = "active";
      }
      if (!learned && p.status === status) learned = p.learned;
    } catch {
      /* storage shut off: go by the status alone */
    }
  }
  return guideCard({ label: String(guide.label || ""), status, returning, learned, inGame: !!(info && info.inGame), start: startOf(info), say: guide.say || guide.hint || "" });
}

// ------------------------------------------------------------ drawing

const MOUSE = "M12 3a6 6 0 016 6v6a6 6 0 01-12 0V9a6 6 0 016-6zM6 10.5h12M12 3v7.5";
const LEFT = "M12 3a6 6 0 00-6 6v1.5h6z";
const RIGHT = "M12 3a6 6 0 016 6v1.5h-6z";
const DOT = "M12 8.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7z";
const SMALL = {
  keys: {
    click: [MOUSE, LEFT],
    right: [MOUSE, RIGHT],
    hold: [MOUSE, LEFT + "M12 14.5v3"],
    move: ["M12 5a4.5 4.5 0 014.5 4.5v5a4.5 4.5 0 01-9 0v-5A4.5 4.5 0 0112 5zM12 5v4M4.5 9.5L2 12l2.5 2.5M19.5 9.5L22 12l-2.5 2.5", ""],
    drag: ["M9 5a4.5 4.5 0 014.5 4.5v5a4.5 4.5 0 01-9 0v-5A4.5 4.5 0 019 5zM4.5 10.5h9M17 12h5M19.5 9.5L22 12l-2.5 2.5", "M9 5a4.5 4.5 0 00-4.5 4.5v1H9z"],
    wheel: [MOUSE, "M12 5.5v3"],
  },
  touch: {
    tap: ["M6.3 17.7a8 8 0 1111.4 0", DOT],
    hold: ["M12 3.5a8.5 8.5 0 11-8.5 8.5", DOT],
    drag: ["M10 12h11M18 9l3 3-3 3", "M6 8.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7z"],
    stick: ["M12 3a9 9 0 100 18 9 9 0 000-18z", "M14 7.5a3 3 0 100 6 3 3 0 000-6z"],
  },
};

const drawn = new Map();
function glyph(device, kind) {
  const set = SMALL[device] && SMALL[device][kind];
  if (!set) return null;
  const id = device + kind;
  if (!drawn.has(id)) drawn.set(id, svg("svg", { class: "ctl-glyph", viewBox: "0 0 24 24", "aria-hidden": "true", "data-glyph": kind }, svg("path", { d: set[0] }), set[1] ? svg("path", { class: "ctl-lit", d: set[1] }) : null));
  return drawn.get(id).cloneNode(true);
}

const P = (cls, d) => svg("path", { class: cls, d });
const C = (cls, cx, cy, r) => svg("circle", { class: cls, cx, cy, r });
const art = (...kids) => svg("svg", { class: "ctl-art", viewBox: "0 0 160 96", "aria-hidden": "true" }, kids.flat(2));

const BALL = (x, y, turn) => svg("ellipse", { class: "ctl-ball", cx: x, cy: y, rx: 8, ry: 5, transform: `rotate(${turn} ${x} ${y})` });

// A mouse seen from above, its pressed button lit, and beside a throw the
// path the ball takes.
function mouseArt(kind, what) {
  const flies = (what === "throw" || what === "lob") && (kind === "click" || kind === "hold");
  const x = flies ? 50 : kind === "drag" ? 58 : kind === "hold" ? 64 : 80;
  const body = `M${x} 16a21 21 0 0121 21v22a21 21 0 01-42 0V37a21 21 0 0121-21z`;
  const kids = [P("ctl-body", body)];
  if (kind === "click" || kind === "hold" || kind === "drag") kids.push(P("ctl-lit", `M${x} 16a21 21 0 00-21 21v7h21z`));
  if (kind === "right") kids.push(P("ctl-lit", `M${x} 16a21 21 0 0121 21v7h-21z`));
  kids.push(P("ctl-line", `${body}M${x - 21} 44h42M${x} 16v28`));
  if (kind === "wheel") kids.push(P("ctl-hot", `M${x} 25v9`));
  if (kind === "move") kids.push(P("ctl-hot", "M44 48H18M27 39l-9 9 9 9M116 48h26M133 39l9 9-9 9"));
  if (kind === "click") kids.push(P("ctl-hot", `M${x - 28} 24l-8-6M${x - 31} 36h-10`));
  if (kind === "right") kids.push(P("ctl-hot", `M${x + 28} 24l8-6M${x + 31} 36h10`));
  if (kind === "drag") kids.push(P("ctl-dash", "M92 48h20"), P("ctl-hot", "M118 48h24M133 39l9 9-9 9"));
  if (kind === "hold") kids.push(P("ctl-track", `M${x - 18} 90h36`), P("ctl-hot", `M${x - 18} 90h24`));
  if (flies && what === "throw") kids.push(P("ctl-dash", "M86 62L132 44"), BALL(142, 40, -21));
  if (flies && what === "lob") kids.push(P("ctl-dash", "M86 74Q114 -6 142 66"), BALL(144, 72, 68));
  return art(kids);
}

const FINGER = (x, y) => [C("ctl-halo", x, y, 15), C("ctl-lit", x, y, 8)];
const TAG = (x, y) => [svg("rect", { class: "ctl-body ctl-edge", x: x - 17, y: y - 12, width: 34, height: 24, rx: 5 }), P("ctl-line", `M${x - 8} ${y}h16`)];
const GROUND = () => P("ctl-ground", "M8 84h144M24 66h112M38 52h84");

function touchArt(c) {
  const g = c.glyph;
  if (g === "stick") return art(C("ctl-body ctl-edge", 80, 48, 36), P("ctl-line", "M75 21l5-4 5 4M75 75l5 4 5-4M53 43l-4 5 4 5M107 43l4 5-4 5"), P("ctl-dash", "M80 48l12-12"), C("ctl-lit", 92, 36, 14));
  if (g === "drag") return art(GROUND(), P("ctl-dash", "M44 44h72"), P("ctl-hot", "M36 44H20M29 35l-9 9 9 9M124 44h16M131 35l9 9-9 9"), FINGER(80, 44));
  if (g === "hold") return art(GROUND(), c.kind === "lob" ? [P("ctl-dash", "M12 82Q36 22 62 22"), BALL(70, 23, 12)] : null, TAG(114, 46), C("ctl-track", 114, 46, 30), P("ctl-hot", "M114 16a30 30 0 11-30 30"), FINGER(126, 58));
  if (g === "tap" && c.kind === "throw") return art(GROUND(), P("ctl-dash", "M14 78L62 57"), BALL(72, 53, -23), TAG(108, 40), P("ctl-hot", "M132 24l8-7M136 40h11M132 56l8 7"), FINGER(116, 50));
  if (g === "tap") return art(C("ctl-track", 80, 48, 28), FINGER(80, 48));
  return null;
}

function bigKey(k) {
  const el = key(k, true);
  el.classList.add("ctl-cap");
  if (k.length > 2) el.dataset.wide = "";
  return el;
}

function artOf(c, device) {
  if (c.gesture) {
    if (device === "touch") return c.named ? h("span", { class: "ctl-press" }, h("b", { text: c.named }), h("i")) : touchArt(c);
    return c.glyph ? mouseArt(c.glyph, c.kind) : null;
  }
  if (c.kind === "move" && c.keys.length === 4 && c.keys.every((k) => k.length === 1)) return h("span", { class: "ctl-cluster" }, c.keys.map(bigKey));
  return h("span", { class: "ctl-caps" }, c.keys.map(bigKey));
}

function card(c, device) {
  const pic = artOf(c, device);
  const keysOnly = !c.gesture;
  return h(
    "li",
    { class: "ctl-card", "data-kind": c.kind },
    h("span", { class: "ctl-stage", "aria-hidden": keysOnly ? null : "true" }, pic || h("span", { class: "qm-gesture", text: c.gesture })),
    h(
      "span",
      { class: "ctl-words" },
      h("b", { class: "ctl-name", text: c.name }),
      h("span", { class: "ctl-lead", text: c.lead }),
      c.notes.map((n) => h("small", { text: n })),
      c.alt.length ? h("span", { class: "ctl-alt" }, c.altWords ? null : h("small", { text: "or" }), c.alt.map((k) => key(k, true)), c.altWords ? h("small", { text: c.altWords }) : null) : null
    )
  );
}

function row(r, device) {
  const g = r.gesture ? h("span", { class: "qm-gesture" }, glyph(device, gestureKind(r.gesture, device)), r.gesture) : null;
  return h("li", {}, h("span", { class: "qm-ctl-do" }, h("span", { text: r.action }), r.hint ? h("small", { text: r.hint }) : null), h("span", { class: "qm-ctl-keys" }, g, r.keys.map((k) => key(k, true))));
}

const ABOUT = { basics: "All you need for your first snap", pocket: "After the snap", line: "Before the snap", replay: "Replay and breakdown", situations: "Clock and special teams", screens: "Pass interference" };

const list = (rows, device) => h("ul", { class: "ctl-list" }, rows.map((r) => row(r, device)));

function build(groups, device) {
  const top = essentials(groups, device);
  const sections = groups.map((g) => {
    const about = ABOUT[g.id] || "";
    const head = g.title ? h("div", { class: "ctl-head" }, h("h2", { text: g.title }), about ? h("span", { text: about }) : null) : null;
    if (g.id === top.hero) {
      return h("section", { class: "qm-ctl-group ctl-hero", "data-group": g.id }, head, h("ul", { class: "ctl-cards", vars: { "--n": String(top.cards.length) } }, top.cards.map((c) => card(c, device))), top.rest.length ? list(top.rest, device) : null);
    }
    return h("section", { class: "qm-ctl-group", "data-group": g.id }, head, list(g.rows, device));
  });
  const jumps =
    groups.length > 1
      ? groups.map((g) => h("button", { type: "button", class: "ctl-go", "data-jump": g.id }, h("span", { text: g.title || "More" }), h("small", { "aria-hidden": "true", text: String(g.rows.length) })))
      : [];
  return { sections, jumps };
}

// Built once for each set of bindings and kept for the next opening.
const kept = new Map();
function viewOf(groups, device) {
  const sig = JSON.stringify(groups);
  const had = kept.get(device);
  if (had && had.sig === sig && !had.view.sections.some((s) => s.isConnected)) return had.view;
  const view = build(groups, device);
  if (!had || had.sig !== sig) kept.set(device, { sig, view });
  return view;
}

function guideView(guide, info) {
  const c = guideNow(guide, info);
  const meter = c.done >= 0 ? h("span", { class: "ctl-meter", role: "img", "aria-label": `${c.done} of ${c.total} lessons` }, LESSONS.map((_, i) => h("i", { class: i < c.done ? "on" : "" }))) : null;
  const btn = button({ label: c.label, kind: c.primary ? "primary" : "", glyph: c.primary ? "play" : "restart", nav: "guide", sound: "start", go: guide.go });
  const el = h("aside", { class: "ctl-guide", "data-state": c.state, "data-lead": c.primary ? "" : null, "data-tell": c.tell ? "" : null, "aria-label": "Tutorial" }, h("div", { class: "ctl-guide-words" }, h("div", { class: "ctl-guide-top" }, chip(c.chip, c.tone), meter), h("h2", { text: c.title }), h("p", { text: c.say })), btn);
  return { el, btn, lead: c.primary };
}

// ------------------------------------------------------------ the screen

const NARROW = "(max-width: 900px), (max-height: 520px)";
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function controlsScreen({ keys, touch, onTouch, back, kicker, guide = null, tune = null, info = null }) {
  let device = onTouch ? "touch" : "keys";
  const inner = h("div", { class: "qm-ctl-groups" });
  const box = scroller("qm-ctl-scroll", inner);
  box.tabIndex = 0;
  box.setAttribute("role", "region");
  box.setAttribute("aria-label", "Controls list");
  const jump = h("nav", { class: "ctl-jump", "aria-label": "Phases of play", "data-nav-list": "y" });
  const rail = h("div", { class: "ctl-rail" }, jump);
  const lesson = guide ? guideView(guide, info) : null;
  const narrow = matchMedia(NARROW);

  let view = { sections: [], jumps: [] };
  let sig = "";
  let seen = 0; // where the list was, for coming back from settings
  let at = -1;
  let held = null; // the group jumped to, until the list is moved by hand

  function mark(i) {
    if (i === at || !view.jumps[i]) return;
    if (view.jumps[at]) view.jumps[at].removeAttribute("aria-current");
    at = i;
    const b = view.jumps[i];
    b.setAttribute("aria-current", "true");
    if (narrow.matches && jump.scrollWidth > jump.clientWidth) jump.scrollTo({ left: b.offsetLeft - (jump.clientWidth - b.offsetWidth) / 2, behavior: calm() ? "auto" : "smooth" });
  }
  const topOf = (s) => s.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;

  function follow() {
    if (!view.jumps.length) return;
    const y = box.scrollTop;
    if (held) {
      if (Math.abs(y - held.y) < 3) held.there = true;
      if (!held.there && performance.now() - held.t < 1200) return;
      if (held.there && Math.abs(y - held.y) < 3) return;
      held = null;
    }
    const room = box.scrollHeight - box.clientHeight;
    if (y <= 4) return mark(0);
    if (room - y <= 4) return mark(view.sections.length - 1);
    const edge = box.getBoundingClientRect().top + Math.min(80, box.clientHeight * 0.25);
    let i = 0;
    view.sections.forEach((s, k) => {
      if (s.getBoundingClientRect().top <= edge) i = k;
    });
    mark(i);
  }
  box.addEventListener("scroll", () => {
    if (el.hidden) return;
    seen = box.scrollTop;
    follow();
  }, { passive: true });

  jump.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-jump]");
    const i = view.jumps.indexOf(b);
    if (i < 0) return;
    cue("tab");
    const room = box.scrollHeight - box.clientHeight;
    const y = i === 0 ? 0 : Math.max(0, Math.min(room, Math.round(topOf(view.sections[i]) - 8)));
    held = { y, t: performance.now(), there: Math.abs(box.scrollTop - y) < 3 };
    mark(i);
    box.scrollTo({ top: y, behavior: calm() ? "auto" : "smooth" });
  });

  function seat() {
    jump.dataset.navList = narrow.matches ? "x" : "y";
    if (!lesson) return;
    const had = document.activeElement === lesson.btn;
    if (!narrow.matches) rail.append(lesson.el);
    else if (lesson.lead || !view.sections[0]) inner.prepend(lesson.el);
    else view.sections[0].after(lesson.el);
    if (had) lesson.btn.focus({ preventScroll: true });
  }

  function fill(keep = false) {
    const groups = withScreenHelp(controlsFor(device, device === "touch" ? touch : keys), screenRulesFor(info), info && info.inGame && info.game ? info.game.mode : "");
    const next = device + JSON.stringify(groups);
    if (keep && next === sig) return;
    sig = next;
    const y = keep ? seen : 0;
    const hadJump = jump.contains(document.activeElement);
    inner.dataset.device = device;
    view = viewOf(groups, device);
    for (const b of view.jumps) b.removeAttribute("aria-current");
    at = -1;
    held = null;
    inner.replaceChildren(...view.sections);
    jump.replaceChildren(...view.jumps);
    jump.hidden = !view.jumps.length;
    if (view.jumps[0]) {
      at = 0;
      view.jumps[0].setAttribute("aria-current", "true");
    }
    seat();
    seen = y;
    if (box.isConnected) {
      box.scrollTop = y;
      jump.scrollLeft = 0;
      if (keep) follow();
      if (hadJump) (view.jumps[0] || box).focus({ preventScroll: true });
    }
    requestAnimationFrame(box.sync);
  }
  fill();

  const bar = tabs([{ id: "keys", name: "Keyboard & mouse" }, { id: "touch", name: "Touch" }], device, (d) => ((device = d), fill()), "Device");
  const tuneBtn = tune ? button({ label: "Control settings", "aria-label": "Control settings", title: "Control settings", kind: "quiet", glyph: "sliders", nav: "tune", go: tune }) : null;
  const { el, backBtn } = frame(
    { id: "controls", title: "Controls", kicker, back, side: [bar.el, tuneBtn ? h("div", { class: "qm-ctl-acts" }, tuneBtn) : null], keys: [[["↑", "↓"], "Scroll"], [["←", "→"], "Sections"], [["Q", "E"], "Device"], ["Esc", "Back"]] },
    rail,
    box
  );
  narrow.addEventListener("change", seat);
  const scroll = scrollKeys(box);
  const to = (ev, target) => {
    ev.preventDefault();
    if (target) {
      focusOn(target);
      cue("move");
    }
    return true;
  };
  const here = () => view.jumps[at] || view.jumps[0] || null;
  const tabNow = () => bar.el.querySelector('[aria-selected="true"]') || backBtn;

  return {
    id: "controls",
    el,
    still: true,
    first: () => box,
    shown(again) {
      if (!again) return;
      fill(true);
      if (seen && box.scrollTop !== seen) box.scrollTop = seen;
    },
    gone: () => narrow.removeEventListener("change", seat),
    tab: (d) => bar.turn(d),
    keys(ev, code, focus) {
      if (code === "PageUp" || code === "PageDown") {
        held = null;
        return scroll(ev, code);
      }
      const g = lesson ? lesson.btn : null;
      const flat = narrow.matches;
      if (focus && focus !== box) {
        const i = view.jumps.indexOf(focus);
        if (i >= 0) {
          const last = view.jumps.length - 1;
          if (flat) {
            if (code === "ArrowDown") return to(ev, box);
            if (code === "ArrowUp") return to(ev, tabNow());
            return false;
          }
          if (code === "ArrowRight") return to(ev, box);
          if (code === "ArrowLeft") return to(ev, null);
          if (code === "ArrowUp") return to(ev, view.jumps[i - 1] || backBtn);
          if (code === "ArrowDown") return to(ev, i < last ? view.jumps[i + 1] : g);
          return false;
        }
        if (focus === g) {
          if (flat) {
            if (code === "ArrowDown") return to(ev, box);
            if (code === "ArrowUp") return to(ev, here() || tabNow());
            return code.startsWith("Arrow") ? to(ev, null) : false;
          }
          if (code === "ArrowRight") return to(ev, box);
          if (code === "ArrowUp") return to(ev, view.jumps[view.jumps.length - 1] || backBtn);
          return code.startsWith("Arrow") ? to(ev, null) : false;
        }
        // The header.
        if (code === "ArrowRight" && focus === backBtn) return to(ev, tabNow());
        if (code === "ArrowLeft" && focus === bar.el.firstElementChild) return to(ev, backBtn);
        if (code === "ArrowRight" && focus === bar.el.lastElementChild) return to(ev, tuneBtn);
        if (code === "ArrowLeft" && focus === tuneBtn) return to(ev, bar.el.lastElementChild);
        if (code === "ArrowRight" && focus === tuneBtn) return to(ev, null);
        if (code === "ArrowUp") return to(ev, null);
        if (code === "ArrowDown") return to(ev, flat ? here() || g || box : focus === backBtn ? here() || g || box : box);
        return false;
      }
      if (code === "ArrowLeft") return to(ev, flat ? g || here() : here() || g);
      if (code === "ArrowRight") return to(ev, flat ? g : null);
      if (code === "ArrowUp" && box.scrollTop <= 0) return to(ev, flat ? here() || g || tabNow() : backBtn);
      held = null;
      return scroll(ev, code);
    },
  };
}
