// Settings, Controls and Credits.
import { h, key, button, setLabel, tabs, frame, scroller, scrollKeys, over } from "./kit.js";
import { settingGroups, settingValue, setSetting, onSettingChange, onSettingsListed, controlsFor, extraCredits } from "./settings.js";
import { cue, GFX_HINT, GFX_ABOUT } from "./bridge.js";
import { along, focusOn, focusables, touchSlide } from "./nav.js";
import { creditRow } from "./model.js";

let lastGroup = null;

const gfx = (def) => def.id === "graphics.renderer";
const hintOf = (def, ctx) => (typeof def.hint === "function" ? def.hint(ctx) : def.hint) || (gfx(def) ? GFX_HINT : "");

// One setting as one stop for the arrow keys: left and right change it.
function settingRow(def, ctx, told) {
  const id = `qm-set-${def.id.replace(/[^\w-]/g, "-")}`;
  const hint = hintOf(def, ctx);
  const note = hint || typeof def.hint === "function" ? h("span", { class: "qm-set-hint", id: `${id}-h`, text: hint }) : null;
  const words = h("div", { class: "qm-set-words" }, h("span", { class: "qm-set-label", id, text: def.label }), note);
  const row = h("div", { class: "qm-set", dataset: { type: def.type, setting: def.id } }, words);
  const aria = { "aria-labelledby": id, "aria-describedby": note ? `${id}-h` : null };
  const put = (v, sound) => {
    const was = settingValue(def.id);
    const now = setSetting(def.id, v);
    if (now !== was) cue(sound || "adjust");
    else cue("error");
    api.sync();
    return now;
  };
  const api = { row, def, stop: null, sync() {}, turn: () => false, press: () => false };

  if (def.type === "toggle") {
    const state = h("span", { class: "qm-switch-state" });
    const stop = button({ cls: "qm-switch", role: "switch", ...aria, sound: null, go: () => api.press() }, state, h("span", { class: "qm-switch-track", "aria-hidden": "true" }, h("i")));
    api.stop = stop;
    api.sync = () => {
      const on = !!settingValue(def.id);
      stop.setAttribute("aria-checked", String(on));
      state.textContent = on ? def.on || "On" : def.off || "Off";
    };
    api.press = () => (put(!settingValue(def.id), settingValue(def.id) ? "toggleOff" : "toggleOn"), true);
    api.turn = (d) => (put(d > 0, d > 0 ? "toggleOn" : "toggleOff"), true);
    row.append(stop);
  } else if (def.type === "choice") {
    const opts = def.options;
    const group = h("div", { class: "qm-seg", role: "radiogroup", tabindex: "0", ...aria });
    const btns = opts.map((o) => {
      const b = h("button", { type: "button", class: "qm-seg-opt", role: "radio", tabindex: "-1", "data-skip": "", "data-value": String(o.value), text: o.label });
      b.addEventListener("click", () => {
        group.focus({ preventScroll: true });
        if (settingValue(def.id) !== o.value) put(o.value, "select");
      });
      return b;
    });
    group.append(...btns);
    const at = () => opts.findIndex((o) => o.value === settingValue(def.id));
    api.stop = group;
    api.sync = () => {
      const v = settingValue(def.id);
      btns.forEach((b, i) => b.setAttribute("aria-checked", String(opts[i].value === v)));
    };
    api.turn = (d) => (put(opts[along(at(), d, opts.length)].value, "adjust"), true);
    api.press = () => (put(opts[along(at(), 1, opts.length, true)].value, "adjust"), true);
    row.append(group);
  } else if (def.type === "range") {
    const out = h("output", { class: "qm-range-out", "aria-hidden": "true" });
    const input = h("input", { class: "qm-range", type: "range", min: def.min, max: def.max, step: def.step, ...aria });
    const slide = (v) => {
      const was = settingValue(def.id);
      if (setSetting(def.id, v) !== was) cue("adjust");
      api.sync();
    };
    const native = touchSlide(input, def, slide, 18, () => api.sync());
    input.addEventListener("input", () => (native() ? slide(Number(input.value)) : api.sync()));
    api.stop = input;
    api.sync = () => {
      const v = settingValue(def.id);
      const text = String(def.format(v));
      input.value = String(v);
      input.setAttribute("aria-valuetext", text);
      input.style.setProperty("--fill", `${(((v - def.min) / (def.max - def.min)) * 100).toFixed(1)}%`);
      out.textContent = text;
    };
    api.turn = (d) => (put(settingValue(def.id) + d * def.step, "adjust"), true);
    row.append(h("div", { class: "qm-range-box" }, input, out));
  } else {
    const label = def.button || "Open";
    let timer = 0;
    const stop = button({ label, kind: "quiet", "aria-label": `${label}: ${def.label}`, sound: "select", go: () => {
      def.run(ctx);
      if (!def.done) return;
      setLabel(stop, def.done);
      stop.dataset.done = "";
      clearTimeout(timer);
      timer = setTimeout(() => (setLabel(stop, label), delete stop.dataset.done), 1600);
    } });
    api.stop = stop;
    row.append(stop);
  }
  row.addEventListener("focusin", () => told(def));
  row.addEventListener("pointerenter", (ev) => ev.pointerType === "mouse" && told(def));
  row.addEventListener("click", (ev) => {
    if (ev.target.closest("button, input, .qm-seg")) return;
    focusOn(api.stop);
    if (def.type === "toggle") api.press();
  });
  const show = api.sync;
  api.sync = () => {
    show();
    if (def.dim) row.toggleAttribute("data-dim", !!def.dim());
    if (note && typeof def.hint === "function") note.textContent = hintOf(def, ctx);
  };
  api.sync();
  return api;
}

// `ctx`: { inGame, touch, close() }.
export function settingsScreen({ ctx, back, kicker, group = null }) {
  let rows = [];
  let groups = settingGroups(ctx);
  let at = [group, lastGroup].find((g) => groups.some((x) => x.name === g)) || (groups[0] && groups[0].name);
  let bar = null;
  let shape = "";
  const list = h("div", { class: "qm-set-list", "data-nav-list": "y", "data-nav-stop": "" });
  const box = scroller("qm-set-scroll", list);
  const side = h("aside", { class: "qm-set-about", "aria-hidden": "true" });
  const nav = h("div", { class: "qm-set-nav" });
  const shapeOf = (gs) => gs.map((g) => `${g.name}:${g.items.map((d) => d.id).join()}`).join("|");

  let telling = null;
  const told = (def) => {
    telling = def;
    const hint = hintOf(def, ctx);
    const about = def.about || (gfx(def) ? GFX_ABOUT : "");
    const news = about && typeof def.hint === "function" ? def.hint(ctx) : "";
    const fresh = news && news !== about && news !== GFX_HINT && news !== def.calm;
    side.replaceChildren(over(def.group), h("h2", { text: def.label }), h("p", { text: about || hint || "" }), ...(fresh ? [h("p", { class: "qm-set-news", text: news })] : []));
  };

  function fill() {
    shape = shapeOf(groups);
    if (!groups.some((g) => g.name === at)) at = groups[0] && groups[0].name;
    bar = tabs(groups.map((g) => ({ id: g.name, name: g.name })), at, (g) => {
      const inBar = bar.el.contains(document.activeElement);
      at = lastGroup = g;
      fillRows();
      if (inBar) focusOn(bar.el.querySelector('[aria-selected="true"]'));
      else if (rows[0]) focusOn(rows[0].stop);
    }, "Settings groups");
    bar.el.dataset.navList = "y";
    nav.replaceChildren(bar.el);
  }
  function fillRows() {
    const g = groups.find((x) => x.name === at);
    rows = g ? g.items.map((d) => settingRow(d, ctx, told)) : [];
    list.replaceChildren(...rows.map((r) => r.row));
    box.scrollTop = 0;
    if (rows[0]) told(rows[0].def);
    requestAnimationFrame(box.sync);
  }
  function refresh() {
    const next = settingGroups(ctx);
    if (shapeOf(next) === shape) {
      rows.forEach((r) => r.sync());
      if (telling && typeof telling.hint === "function") told(telling);
      return;
    }
    const was = document.activeElement && document.activeElement.closest(".qm-set");
    const id = was && was.dataset.setting;
    groups = next;
    fill();
    fillRows();
    if (id) focusOn((rows.find((r) => r.def.id === id) || rows[0] || {}).stop);
  }
  fill();
  fillRows();
  const offs = [onSettingChange(refresh), onSettingsListed(refresh)];

  const { el, backBtn } = frame({ id: "settings", title: "Settings", kicker, back, keys: [[["↑", "↓"], "Move"], [["←", "→"], "Change"], [["Q", "E"], "Group"], ["Esc", "Back"]] }, nav, box, side);
  const mine = (el2) => rows.find((r) => r.row.contains(el2));
  return {
    id: "settings",
    el,
    first: () => (rows[0] ? rows[0].stop : backBtn),
    tab: (d) => bar.turn(d),
    gone: () => offs.forEach((off) => off()),
    keys(ev, code, focus) {
      const r = focus && mine(focus);
      const sideways = code === "ArrowLeft" ? -1 : code === "ArrowRight" ? 1 : 0;
      if (r) {
        if (sideways) {
          ev.preventDefault();
          r.turn(sideways);
          return true;
        }
        if ((code === "Enter" || code === "Space") && r.def.type !== "action") {
          ev.preventDefault();
          if (!ev.repeat) r.press();
          return true;
        }
        return false;
      }
      if (focus && bar.el.contains(focus)) {
        const all = focusables(bar.el);
        const d = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[code];
        if (d) {
          ev.preventDefault();
          const to = all[along(all.indexOf(focus), d, all.length)];
          if (to !== focus) to.click();
          return true;
        }
        if (code === "Enter" || code === "Space") {
          ev.preventDefault();
          if (!ev.repeat && rows[0]) focusOn(rows[0].stop);
          return true;
        }
      }
      return false;
    },
  };
}

// ------------------------------------------------------------ controls

export function controlsScreen({ keys, touch, onTouch, back, kicker, guide = null, tune = null }) {
  let device = onTouch ? "touch" : "keys";
  const inner = h("div", { class: "qm-ctl-groups" });
  const box = scroller("qm-ctl-scroll", inner);
  box.tabIndex = 0;
  box.setAttribute("role", "region");
  box.setAttribute("aria-label", "Controls list");

  const row = (r) =>
    h(
      "li",
      {},
      h("span", { class: "qm-ctl-do" }, h("span", { text: r.action }), r.hint ? h("small", { text: r.hint }) : null),
      h("span", { class: "qm-ctl-keys" }, r.gesture ? h("span", { class: "qm-gesture", text: r.gesture }) : null, r.keys.map((k) => key(k, true)))
    );
  function fill(keep = false) {
    const groups = controlsFor(device, device === "touch" ? touch : keys);
    inner.dataset.device = device;
    inner.replaceChildren(...groups.map((g) => h("section", { class: "qm-ctl-group", "data-group": g.id }, g.title ? h("h2", { text: g.title }) : null, h("ul", {}, g.rows.map(row)))));
    if (!keep) box.scrollTop = 0;
    requestAnimationFrame(box.sync);
  }
  fill();
  const bar = tabs([{ id: "keys", name: "Keyboard & mouse" }, { id: "touch", name: "Touch" }], device, (d) => ((device = d), fill()), "Device");
  const acts = [guide ? button({ label: guide.label, kind: "primary", glyph: "help", nav: "guide", sound: "start", go: guide.go }) : null, tune ? button({ label: "Control settings", "aria-label": "Control settings", title: "Control settings", kind: "quiet", glyph: "sliders", nav: "tune", go: tune }) : null].filter(Boolean);
  const { el } = frame({ id: "controls", title: "Controls", kicker, back, side: [bar.el, acts.length ? h("div", { class: "qm-ctl-acts" }, acts) : null], keys: [[["↑", "↓"], "Scroll"], [["Q", "E"], "Device"], ["Esc", "Back"]] }, box);
  const scroll = scrollKeys(box);
  return {
    id: "controls",
    el,
    still: true,
    first: () => box,
    shown: (again) => again && fill(true),
    tab: (d) => bar.turn(d),
    keys(ev, code, focus) {
      if (code === "PageUp" || code === "PageDown") return scroll(ev, code);
      if (focus && focus !== box) return false;
      if (code === "ArrowUp" && box.scrollTop <= 0) return false;
      return scroll(ev, code);
    },
  };
}

// ------------------------------------------------------------ credits

// (The full notice is in fonts/menus/CREDITS.md.)
const FONT_CREDIT = "Type: Barlow and Barlow Condensed by Jeremy Tribby, SIL Open Font License 1.1.";

export function creditsScreen({ lines, back, kicker, name, about }) {
  const rows = [...lines, FONT_CREDIT, ...extraCredits()].map(creditRow);
  const inner = h(
    "div",
    { class: "qm-credits-in" },
    h("div", { class: "qm-credits-lead" }, h("p", { class: "qm-credits-name", text: name }), h("p", { class: "qm-credits-sub", text: "First Person" }), h("p", { class: "qm-prose", text: about })),
    h("dl", { class: "qm-credit-list" }, rows.map((r) => h("div", {}, h("dt", { text: r.head || "Credit" }), h("dd", { text: r.text }))))
  );
  const box = scroller("qm-credits-scroll", inner);
  box.tabIndex = 0;
  box.setAttribute("role", "region");
  box.setAttribute("aria-label", "Credits list");
  const { el } = frame({ id: "credits", title: "Credits", kicker, back, keys: [[["↑", "↓"], "Scroll"], ["Esc", "Back"]] }, box);
  const scroll = scrollKeys(box);
  return { id: "credits", el, still: true, first: () => box, keys: (ev, code, focus) => (focus && focus !== box ? false : scroll(ev, code)) };
}

