// Pieces more than one screen draws.
import { h, icon, button, link, setLabel, wearVars, mark, timeouts, grade, legend, scroller, scrollKeys, diagram } from "./kit.js";
import { cue } from "./bridge.js";
import { bookCards, bookDiagram, situationCards } from "./model.js";

const TIER_WORDS = { dime: "dime", plus: "plus play", even: "even play", minus: "minus play", danger: "danger play", none: "not graded", next: "next", open: "to come" };
export const spoken = (marks) => marks.map((m, i) => `Snap ${i + 1}: ${TIER_WORDS[m] || m}`).join(", ");

// A button whose face is a whole tile or row.
export const press = (nav, cls, go, props, ...kids) => button({ nav, go, cls: `qm-bare ${cls}`, ...props }, ...kids);

export function soundButton(sound) {
  const b = button({ kind: "ghost", nav: "sound", cls: "qm-sound", sound: null, go: () => {
    const on = sound.toggle();
    cue(on ? "toggleOn" : "toggleOff");
    sync();
  } });
  const sync = () => {
    const on = !!sound.on();
    const words = on ? "Sound on" : "Sound off";
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-label", words);
    b.replaceChildren(icon(on ? "sound" : "mute"), h("span", { class: "qm-btn-label", text: words }));
  };
  sync();
  return { el: b, sync, off: sound.watch(sync) };
}

export const mainLink = (ctx) => link({ label: "Main game", href: ctx.href, kind: "ghost", cls: "qm-main-link", before: ctx.toMain });

// The two sides, each on its own color.
export function matchupSlabs(m) {
  const side = (t, who) => h("span", { class: "qm-slab", "data-side": who, vars: wearVars(t) }, h("b", { text: t.code }), h("span", { text: t.city }));
  return h("div", { class: "qm-slabs", role: "img", "aria-label": `${m.us.city} ${m.joiner === "at" ? "at" : "versus"} ${m.them.city}` }, side(m.us, "us"), h("i", { text: m.joiner }), side(m.them, "them"));
}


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

const cards = new Map();
export function books(pool = "daily") {
  if (!cards.has(pool)) cards.set(pool, bookCards(pool));
  return cards.get(pool);
}
const drawn = new Map();
export function playArt(id, i = 0, pool = "daily") {
  const k = `${pool}:${id}:${i}`;
  if (!drawn.has(k)) {
    let men = [];
    try {
      men = bookDiagram(id, i, pool);
    } catch (e) {
      console.warn(e);
    }
    drawn.set(k, men);
  }
  return diagram(drawn.get(k));
}
export const meters = (list) => h("dl", { class: "qm-meters" }, list.map((t) => h("div", { vars: { "--v": `${Math.round(Math.min(1, t.value / 0.75) * 100)}%` } }, h("dt", { text: t.label }), h("dd", { text: t.text }), h("dd", { class: "qm-meter", "aria-hidden": "true" }, h("i")))));

let sits = null;
export const situations = () => (sits ||= situationCards());

export const snapList = (snaps, { why = false, most = Infinity } = {}) =>
  h(
    "ol",
    { class: "qm-snaps" },
    snaps.slice(-most).map((x, i) =>
      h(
        "li",
        { "data-tier": x.tier, vars: { "--i": String(Math.min(i, 10)) } },
        h("span", { class: "qm-snap-n", text: String(x.n) }),
        grade(x.grade, x.tier),
        h("span", { class: "qm-snap-play" }, h("b", { text: x.play }), x.coverage ? h("small", { text: `vs ${x.coverage}` }) : null, why && x.why ? h("em", { text: x.why }) : null),
        h("span", { class: "qm-snap-out" }, h("b", { text: x.outcome }), x.label ? h("small", { text: x.label }) : null)
      )
    )
  );

// Copies `text`, and says on the button whether it did.
export function copyButton(text, { label = "Copy result", kind = "", nav = "copy", cls = "", fallback = null } = {}) {
  let timer = 0;
  const say = (words, ok) => {
    setLabel(b, words);
    b.dataset.state = ok ? "done" : "failed";
    if (!ok) cue("error");
    clearTimeout(timer);
    timer = setTimeout(() => (setLabel(b, label), delete b.dataset.state), 2200);
  };
  const failed = () => {
    say("Can't copy here", false);
    if (fallback) fallback(text);
  };
  const b = button({ label, kind, nav, cls, glyph: "copy", go: () => {
    if (!navigator.clipboard || !navigator.clipboard.writeText) return failed();
    navigator.clipboard.writeText(text).then(() => say("Copied", true), failed);
  } });
  b.setAttribute("aria-live", "polite");
  return b;
}

// Where copying isn't allowed the words are shown to copy by hand.
export function shareBox() {
  const el = h("textarea", { class: "qm-share", readonly: true, rows: "3", "aria-label": "Your result", hidden: true });
  return { el, show: (text) => ((el.value = text), (el.hidden = false), el.focus(), el.select()) };
}

const top = (words) => h("header", { class: "qm-final-top" }, mark(), h("p", { class: "qm-final-where" }, h("b", { text: "Final" }), h("span", { text: words })));

export function finalScreen({ id, marker, tone, label, where, lead, body, acts, again, back, bar = null, stop = null }) {
  const box = scroller("qm-final-scroll", body);
  const el = h(
    "section",
    { class: `qm-screen qm-final qm-${id}`, "data-tone": tone, "aria-label": label },
    // (The game's sound knows an end screen by this class.)
    h("i", { class: marker, hidden: true }),
    top(where),
    h("div", { class: "qm-final-main" }, h("div", { class: "qm-final-lead" }, lead), h("div", { class: "qm-final-body" }, bar ? bar.el : null, box)),
    h("footer", { class: "qm-final-foot" }, h("div", { class: "qm-acts", "data-nav-list": "x" }, acts), legend([[["←", "→"], "Move"], [["↑", "↓"], "Scroll"], bar ? [["Q", "E"], "Tab"] : null, ["Esc", "Menu"]]))
  );
  const scroll = scrollKeys(box);
  return {
    id,
    el,
    guard: 450,
    still: true,
    first: () => acts[0],
    go: again,
    back,
    tab: bar ? (d) => bar.turn(d) : null,
    gone: stop,
    box,
    keys(ev, code, focus) {
      if (focus && focus.tagName === "TEXTAREA") return code !== "Tab";
      if (focus && bar && bar.el.contains(focus)) {
        if (code !== "ArrowDown") return false;
        ev.preventDefault();
        acts[0].focus({ preventScroll: true });
        return true;
      }
      return scroll(ev, code);
    },
  };
}
