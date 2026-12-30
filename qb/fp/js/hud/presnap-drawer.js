// The Adjust drawer. host: { app, mount(kind, el, { update, build, drop }), resized(), shape }.
import { setText, setAttr, setClass, cls, press, closeBtn } from "./presnap-kit.js";
import { h, kbd, clear } from "../../../js/ui/dom.js";
import { cue, icon } from "./kit.js";
import { drawerModel, mikeGrid, MIKE_ROW } from "./presnap-model.js";

// on: { mike(id), slide(v), protect(on), audible(), kill(), hardCount(), dummy(), hear(), close() }
export function createDrawer(host, s, on) {
  const by = h("span", { class: "ps-by" });

  const group = (name, title, key) => {
    const note = h("p", { class: "ps-note" });
    const body = h("div", { class: "ps-ctl", role: "group", "aria-label": title });
    const el = h("section", { class: `ps-group g-${name}`, "aria-label": title }, h("div", { class: "ps-ghead" }, h("h3", { class: "hud-label", text: title }), key ? kbd(key) : null, note), body);
    return { el, note, body, say: (g) => {
      setText(note, g.brief);
      setAttr(el, "title", g.note);
      setAttr(body, "aria-description", g.note);
    } };
  };
  const mike = group("mike", "Mike", "M");
  const slide = group("slide", "Slide");
  const prot = group("protect", "Protect", "P");
  mike.body.classList.add("ps-mikes");

  const segs = (g, list, run, sound) => {
    g.body.classList.add("ps-seg");
    return list.map((o) => {
      const arrow = o.id === "left" ? icon("left") : o.id === "right" ? icon("right") : null;
      const key = o.key ? kbd(o.key) : null;
      const word = h("b", { text: o.title });
      const el = press(
        { class: `ps-opt o-${o.id}`, "aria-label": o.name, "aria-keyshortcuts": o.key || null, onclick: () => {
          if (el.getAttribute("aria-pressed") === "true") return;
          cue(sound(o));
          run(o.value);
        } },
        o.id === "left" ? [key, arrow, word] : [word, arrow, key]
      );
      g.body.append(el);
      return el;
    });
  };

  const calls = (name, title, list) => {
    const recs = list.map((c) => {
      const r = { c };
      r.word = h("span", { class: "ps-word" });
      r.cost = h("span", { class: "ps-cost hud-num", text: c.cost });
      r.note = h("span", { class: "ps-note" });
      r.el = press(
        { class: `ps-call c-${c.id}`, "aria-keyshortcuts": c.key, onclick: () => {
          if (r.c.off) return cue("error");
          if (c.id !== "audible") cue("select");
          on[c.id]();
        } },
        kbd(c.key),
        h("span", { class: "ps-call-t" }, h("b", { text: c.title }), r.word),
        r.cost,
        r.note
      );
      return r;
    });
    return { recs, el: h("section", { class: `ps-calls g-${name}`, "aria-label": title }, recs.map((r) => r.el)) };
  };

  const m0 = drawerModel(s);
  const slideEls = segs(slide, m0.slide.options, on.slide, () => "adjust");
  const protEls = segs(prot, m0.protect.options, on.protect, (o) => (o.value ? "toggleOn" : "toggleOff"));
  const line = calls("calls", "Calls at the line", m0.calls);
  const cadence = calls("cadence", "Cadence", m0.cadence);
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
    mike.el,
    slide.el,
    prot.el,
    h("div", { class: "ps-pair" }, line.el, cadence.el)
  );

  let seen = "";
  let men = "";
  let count = 0;
  const build = () => {
    const { cols } = mikeGrid(count, MIKE_ROW[host.shape] || MIKE_ROW.wide);
    el.style.setProperty("--cols", String(cols));
    setAttr(el, "data-no-mike", count ? null : "");
  };
  const update = (st) => {
    const m = drawerModel(st);
    const key = JSON.stringify(m);
    if (key === seen) return;
    const first = !seen;
    seen = key;
    setText(by, m.by);
    setClass(by, cls("ps-by", m.mine && "mine"));

    mike.say(m.mike);
    const ids = m.mike.men.map((d) => d.id).join(",");
    if (ids !== men || first) {
      men = ids;
      count = m.mike.men.length;
      build();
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
    setAttr(slide.note, "data-quiet", m.slide.back ? null : "");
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
        setAttr(r.el, "title", c.off ? c.tip : `${c.tip} Costs ${c.cost.slice(1)} of play clock.`);
        setClass(r.el, cls("ps-call", `c-${c.id}`, c.off && "off", c.warn && "warn", c.spent && "spent"));
        setAttr(r.el, "aria-disabled", c.off ? "true" : null);
      });
    }
    // Most changes leave the drawer's height alone.
    if (!first) host.resized();
  };
  update(s);
  return host.mount("drawer", el, { update, build });
}
