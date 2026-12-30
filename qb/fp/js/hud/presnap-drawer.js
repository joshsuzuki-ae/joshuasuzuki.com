// The Adjust drawer. host: { app, mount(kind, el, { update, build, drop }), resized(), shape }.
import { setText, setAttr, setClass, cls, press, closeBtn } from "./presnap-kit.js";
import { h, kbd, clear } from "../../../js/ui/dom.js";
import { cue, icon } from "./kit.js";
import { drawerModel } from "./presnap-model.js";

// on: { mike(id), slide(v), protect(on), audible(), kill(), hardCount(), dummy(), hear(), close() }
export function createDrawer(host, s, on) {
  const group = (name, title, key, shows = false) => {
    const state = h("b", { class: "ps-state" });
    const note = h("p", { class: "ps-note" });
    const brief = h("p", { class: "ps-note brief" });
    const body = h("div", { class: "ps-ctl" });
    const el = h("section", { class: `ps-group g-${name}`, "aria-label": title }, h("div", { class: "ps-ghead" }, h("h3", { class: "hud-label", text: title }), shows ? state : null, note, brief, key ? kbd(key) : null), body);
    return { el, state, body, say: (g) => {
      setText(note, g.note);
      setText(brief, g.brief);
    } };
  };
  const mike = group("mike", "Mike", "M", true);
  const slide = group("slide", "Slide");
  const prot = group("protect", "Protection", "P");
  mike.body.classList.add("ps-mikes");

  const segs = (g, list, run, sound) => {
    g.body.classList.add("ps-seg");
    g.body.setAttribute("role", "group");
    return list.map((o) => {
      const arrow = o.id === "left" ? icon("left") : o.id === "right" ? icon("right") : null;
      const words = h("span", { class: "ps-seg-t" }, h("b", { text: o.title }), h("span", { text: o.sub }));
      const el = press(
        { class: `ps-opt o-${o.id}`, "aria-label": o.name, "aria-keyshortcuts": o.key || null, onclick: () => {
          if (el.getAttribute("aria-pressed") === "true") return;
          cue(sound(o));
          run(o.value);
        } },
        o.id === "left" ? [o.key ? kbd(o.key) : null, arrow, words] : [words, arrow, o.key ? kbd(o.key) : null]
      );
      g.body.append(el);
      return el;
    });
  };

  const calls = (name, title, list) => {
    const recs = list.map((c) => {
      const r = { c };
      r.word = h("span", { class: "ps-word" });
      r.cost = h("span", { class: "ps-cost hud-num", text: c.cost, title: "Play clock" });
      r.note = h("span", { class: "ps-note" });
      r.el = press(
        { class: `ps-call c-${c.id}`, "aria-keyshortcuts": c.key, onclick: () => {
          if (r.c.off) return cue("error");
          if (c.id !== "audible") cue("select");
          on[c.id]();
        } },
        h("span", { class: "ps-call-t" }, h("b", { text: c.title }), r.word),
        r.cost,
        kbd(c.key),
        r.note
      );
      return r;
    });
    return { recs, el: h("section", { class: `ps-group g-${name}`, "aria-label": title }, h("div", { class: "ps-ghead" }, h("h3", { class: "hud-label", text: title })), h("div", { class: "ps-calls" }, recs.map((r) => r.el))) };
  };

  const m0 = drawerModel(s);
  const slideEls = segs(slide, m0.slide.options, on.slide, () => "adjust");
  const protEls = segs(prot, m0.protect.options, on.protect, (o) => (o.value ? "toggleOn" : "toggleOff"));
  const line = calls("calls", "Calls at the line", m0.calls);
  const cadence = calls("cadence", "Cadence", m0.cadence);
  const by = h("span", { class: "ps-by" });
  const head = h(
    "header",
    { class: "ps-head" },
    h("h2", { text: "Adjust" }),
    by,
    press({ class: "ps-hear", "aria-label": "Hear call", "aria-keyshortcuts": "R", title: "Hear the call again (R)", onclick: on.hear }, icon("speaker"), h("span", { text: "Hear call" }), kbd("R")),
    closeBtn(on.close, "Esc")
  );
  const el = h(
    "div",
    { class: "fp-drawer ps-panel hud-panel", role: "dialog", "aria-label": "Adjust at the line", dataset: { drawer: "adjust" } },
    head,
    h("div", { class: "ps-body" }, h("div", { class: "ps-col c1" }, mike.el, slide.el, prot.el), h("div", { class: "ps-col c2" }, line.el, cadence.el))
  );

  let seen = "";
  let men = "";
  const update = (st) => {
    const m = drawerModel(st);
    const key = JSON.stringify(m);
    if (key === seen) return;
    const first = !seen;
    seen = key;
    setText(by, m.by);
    setClass(by, cls("ps-by", m.mine && "mine"));

    setText(mike.state, m.mike.num);
    mike.say(m.mike);
    const ids = m.mike.men.map((d) => d.id).join(",");
    if (ids !== men) {
      men = ids;
      const n = m.mike.men.length;
      mike.body.style.setProperty("--cols", String(n > 4 ? Math.ceil(n / 2) : Math.max(1, n)));
      clear(mike.body).append(
        ...m.mike.men.map((d) => press({ class: "ps-mike hud-num", "aria-label": `Point Mike ${d.num}`, text: d.num, onclick: (ev) => {
          if (ev.currentTarget.getAttribute("aria-pressed") === "true") return;
          cue("adjust");
          on.mike(d.id);
        } }))
      );
    }
    m.mike.men.forEach((d, i) => setAttr(mike.body.children[i], "aria-pressed", String(d.on)));

    slide.say(m.slide);
    m.slide.options.forEach((o, i) => setAttr(slideEls[i], "aria-pressed", String(o.on)));
    prot.say(m.protect);
    m.protect.options.forEach((o, i) => {
      setAttr(protEls[i], "aria-pressed", String(o.on));
      protEls[i].disabled = m.protect.off;
    });

    for (const [recs, list] of [[line.recs, m.calls], [cadence.recs, m.cadence]]) {
      recs.forEach((r, i) => {
        const c = (r.c = list[i]);
        setText(r.word, c.word ? `“${c.word}”` : "");
        r.word.hidden = !c.word;
        setText(r.note, c.note);
        setClass(r.el, cls("ps-call", `c-${c.id}`, c.off && "off", c.warn && "warn", c.spent && "spent"));
        setAttr(r.el, "aria-disabled", c.off ? "true" : null);
      });
    }
    // Most changes leave the drawer's height alone.
    if (!first) host.resized();
  };
  update(s);
  return host.mount("drawer", el, { update });
}
