// While an armed snap waits on pre-snap motion: what it waits for, where
// the man in motion is across the formation, and how near the snap is.
// A tag follows him while he is in the picture.
import { h } from "../../../js/ui/dom.js";
import { findSpot } from "./live-spot.js";
import { armed, createWait, readWait } from "./snap-wait-model.js";

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const pct = (v) => `${(v * 100).toFixed(1)}%`;

function loadStyles(done) {
  if (document.querySelector("link[data-snap-wait-css]")) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = new URL("../../hud-snap-wait.css", import.meta.url).href;
  link.dataset.snapWaitCss = "";
  link.addEventListener("load", done);
  document.head.append(link);
}

export function createSnapWait({ app, stage, marks, layout, picture, scale, calm }) {
  const W = createWait();
  let el = null, title, text, track, lane, line, man, bar, tag, tagWho, tagWhat;
  let said = "", seen = -1, k = -1, at = -1, span = "", way = null, up = false;

  loadStyles(() => { seen = -1; });

  function build() {
    title = h("b");
    text = h("span");
    lane = h("i", { class: "sw-lane" });
    line = h("i", { class: "sw-line" });
    man = h("i", { class: "sw-man" });
    track = h("div", { class: "sw-track", "aria-hidden": "true" }, lane, line, man);
    bar = h("i");
    el = h("div", { class: "hud-snap-wait hud-scaled", role: "status", hidden: true, dataset: { hudExtra: "snapwait" } },
      h("div", { class: "sw-head" }, title, text), track, h("div", { class: "sw-bar", "aria-hidden": "true" }, bar));
    stage.append(el);
    tagWho = h("b");
    tagWhat = h("span");
    tag = h("div", { class: "sw-tag", hidden: true }, tagWho, tagWhat);
    marks.append(tag);
  }

  function place() {
    layout.measure();
    seen = layout.version;
    const z = scale(), m = 12 * z, gap = 10 * z;
    const r = el.getBoundingClientRect();
    const obs = [];
    for (const o of layout.rects.values()) if (o.name !== "snapwait") obs.push(o);
    const dock = layout.rects.get("dock");
    const y = (dock ? dock.top : layout.h - m) - gap - r.height;
    const spot = findSpot({ w: r.width, h: r.height, cx: layout.w / 2, y, dir: -1, bounds: { left: m, top: m, right: layout.w - m, bottom: layout.h - m }, obstacles: obs, gap });
    el.style.left = `${Math.round(spot.left / z)}px`;
    el.style.top = `${Math.round(spot.top / z)}px`;
    layout.rects.set("snapwait", { name: "snapwait", left: spot.left, top: spot.top, right: spot.left + r.width, bottom: spot.top + r.height });
  }

  function hide() {
    if (!up) return;
    up = false;
    el.hidden = tag.hidden = true;
    said = ""; seen = k = at = -1; way = null; span = "";
    layout.rects.delete("snapwait");
    layout.invalidate();
  }

  // Over his helmet while he is in the picture.
  function follow() {
    const P = picture();
    const pt = W.id && P ? P.screen(W.x, W.y, 2.4) : null;
    const w = layout.w, hh = layout.h, edge = 50 * scale();
    const off = !pt || pt.x < edge * 0.5 || pt.x > w - edge * 0.5 || pt.y < hh * 0.15 || pt.y > hh * 0.72;
    if (tag.hidden !== off) tag.hidden = off;
    if (!off) tag.style.transform = `translate(${Math.round(clamp(pt.x, edge, w - edge))}px, ${Math.round(pt.y)}px) translate(-50%, -100%)`;
  }

  return {
    tick() {
      const s = app.state;
      if (!armed(s) || app.huddle || app.replay || app.sitSnap || app.sideline) { if (W.of) readWait(W, null); hide(); return; }
      readWait(W, s);
      if (!W.show) { hide(); return; }
      if (!el) build();
      if (!up) {
        up = true;
        el.hidden = false;
        if (!calm() && el.animate) el.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 180, easing: "ease-out" });
        layout.invalidate();
      }
      if (said !== W.text) {
        said = W.text;
        title.textContent = W.title;
        text.textContent = W.text;
        el.dataset.stage = W.stage;
        man.textContent = tagWho.textContent = W.who;
        tagWhat.textContent = W.what;
        track.hidden = !W.id;
      }
      if (layout.stale || seen !== layout.version) place();
      if (W.id) {
        const u = (x) => clamp((x - W.lo) / Math.max(1, W.hi - W.lo), 0, 1);
        const key = `${W.lo}|${W.hi}|${W.a}|${W.b}`;
        if (key !== span) {
          span = key;
          lane.style.left = pct(u(W.a)); lane.style.width = pct(u(W.b) - u(W.a));
          line.style.left = pct(u(s.ballX - 3.2)); line.style.width = pct(u(s.ballX + 3.2) - u(s.ballX - 3.2));
        }
        const x = Math.round(u(W.x) * 400);
        if (x !== at) { at = x; man.style.left = pct(x / 400); }
        if (way !== W.way) { way = W.way; man.dataset.way = way < 0 ? "left" : way > 0 ? "right" : ""; }
      }
      const q = Math.round(W.k * 200);
      if (q !== k) { k = q; bar.style.transform = `scaleX(${q / 200})`; }
      follow();
    },
  };
}
