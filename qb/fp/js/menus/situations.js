// The situations picker: a list on one side, what is picked in it on the other.
import { h, button, setLabel, wear, wearVars, over, chip, level, fieldStrip, tabs, frame, scroller } from "./kit.js";
import { situationGroups } from "./model.js";
import { focusOn, reveal } from "./nav.js";
import { cue } from "./bridge.js";
import { scoreboard, situations } from "./parts.js";

const fact = (label, ...value) => h("div", {}, h("dt", { text: label }), h("dd", {}, ...value));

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
