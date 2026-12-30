// The controls screen.
import { h, key, button, tabs, frame, scroller, scrollKeys } from "./kit.js";
import { controlsFor } from "./settings.js";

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
