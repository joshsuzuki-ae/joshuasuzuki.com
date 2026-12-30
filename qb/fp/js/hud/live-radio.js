// The radio caption.
import { clamp } from "./live-kit.js";
import { h, clear } from "../../../js/ui/dom.js";
import { icon } from "./kit.js";
import { callGroups, radioSource, balancedWidth } from "./live-radio-words.js";
import { findSpot, freeSpan } from "./live-spot.js";

// placer: see live-kit.js.
export function createRadio(placer, { els, clock, snapped, stage, calm, board, app }) {
  const { layout, scale, placed, edge, fixed, size, put, topOf, arrange, appear } = placer;
  const { radio, radioText, radioMeta } = els;
  // Evens out the rows of a call that wraps.
  function balance(cap) {
    radioText.style.maxWidth = "";
    if (groups.length < 3) return;
    const cs = getComputedStyle(radio);
    const inner = cap - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 2;
    const gap = parseFloat(getComputedStyle(radioText).columnGap) || 0;
    const widths = groups.map((g) => g.el.getBoundingClientRect().width / scale());
    if (widths.some((w) => w >= inner - 1)) return;
    const total = widths.reduce((a, w) => a + w, 0) + gap * (widths.length - 1);
    if (total > inner) radioText.style.maxWidth = `${Math.min(inner, balancedWidth(widths, gap, inner) + 2)}px`;
  }

  radio.hudBalance = balance;

  function placeRadio() {
    if (radio.hidden) return placed.delete("radio");
    // About to go: it stays put while the dock clears.
    if (placed.has("radio") && snapped()) return layout.rects.set("radio", placed.get("radio"));
    const obs = fixed();
    const z = scale();
    const m = edge();
    const gap = 10 * z;
    const W = layout.w;
    const H = layout.h;
    const bounds = { left: m, top: topOf(obs) + gap, right: W - m, bottom: H - m };
    const want = Math.min(820 * z, W - m * 2);
    const least = Math.min(want, 340 * z);
    const short = H <= 520;
    let { w, h: hh } = size(radio, want);
    const dock = obs.find((o) => o.name === "dock");
    const floor = dock ? Math.min(bounds.bottom, dock.top - gap) : bounds.bottom;
    const tries = [];
    const low = { y: floor - hh, dir: -1 };
    const high = { y: Math.max(bounds.top, short ? 0 : H * 0.2), dir: 1 };
    if (short) tries.push(high, low);
    else tries.push(low, high);
    for (const t of tries) {
      // Narrow it to the free stretch beside the play card before moving away.
      const span = freeSpan(obs, t.y, t.y + hh, bounds.left, bounds.right, gap);
      let sw = w;
      let sh = hh;
      let y = t.y;
      let cx = W / 2;
      if (span && span.right - span.left >= least) {
        const room = span.right - span.left;
        if (room < w) {
          ({ w: sw, h: sh } = size(radio, room));
          if (t.dir < 0) y = floor - sh;
          const again = freeSpan(obs, y, y + sh, bounds.left, bounds.right, gap);
          if (again && again.right - again.left >= least && again.right - again.left < sw) {
            ({ w: sw, h: sh } = size(radio, again.right - again.left));
            if (t.dir < 0) y = floor - sh;
          }
        }
        cx = clamp(W / 2, span.left + sw / 2, span.right - sw / 2);
      }
      const spot = findSpot({ w: sw, h: sh, cx, y, dir: t.dir, bounds, obstacles: obs, gap, reach: H * 0.22 });
      if (spot.fits) {
        radio.classList.toggle("hud-away", false);
        return put("radio", radio, spot.left, spot.top, sw, sh);
      }
      ({ w, h: hh } = size(radio, want));
    }
    const spot = findSpot({ w, h: hh, cx: W / 2, y: tries[0].y, dir: tries[0].dir, bounds, obstacles: obs, gap });
    radio.classList.toggle("hud-away", !spot.fits);
    if (!spot.fits) {
      placed.delete("radio");
      layout.rects.delete("radio");
      return null;
    }
    return put("radio", radio, spot.left, spot.top, w, hh);
  }

  const src = radio.querySelector(".radio-src");
  const srcIcon = h("span", { class: "hud-radio-ico" });
  const srcNote = h("span", { class: "hud-radio-note" });
  const wave = h("span", { class: "hud-wave", "aria-hidden": "true" }, h("i"), h("i"), h("i"), h("i"));
  src.prepend(srcIcon);
  src.append(srcNote, wave);
  radio.classList.add("hud-radio");
  let words = [];
  let groups = [];
  let saidN = -1;
  let settle = null;
  const finished = () => {
    radio.classList.add("done");
    for (const g of groups) g.el.classList.remove("now");
    for (const w of words) w.el.classList.remove("now");
  };

  function caption(lines, who, relay) {
    const s = radioSource(who, relay);
    srcIcon.replaceChildren(icon(s.icon));
    radioMeta.textContent = s.name;
    srcNote.textContent = s.note;
    words = [];
    groups = callGroups(lines).map((g) => {
      const el = h(
        "span",
        { class: `hud-cg hud-cg-${g.id}` },
        g.label ? h("span", { class: "hud-cg-label", text: g.label }) : null,
        h(
          "span",
          { class: "hud-cg-words" },
          g.words.map((w) => {
            const word = h("span", { class: `rw rw-${w.kind}`, text: w.text });
            words.push({ i: w.i, el: word });
            return word;
          })
        )
      );
      return { el, from: g.words[0].i, to: g.words[g.words.length - 1].i };
    });
    clear(radioText).append(...groups.map((g) => g.el));
    clock.cancel(settle);
    radio.classList.remove("cut", "done", "hud-away");
    radio.classList.toggle("relay", !!relay);
    radio.hidden = false;
    saidN = -1;
    said(0);
    placed.delete("radio");
    appear();
  }

  function said(n) {
    if (n === saidN) return;
    saidN = n;
    for (const w of words) {
      w.el.classList.toggle("said", w.i < n);
      w.el.classList.toggle("now", w.i === n - 1);
    }
    for (const g of groups) {
      g.el.classList.toggle("on", n > g.from);
      g.el.classList.toggle("now", n > g.from && n - 1 <= g.to);
    }
    if (words.length && n > words[words.length - 1].i) settle = clock.later(finished, 500);
  }

  function cut() {
    clock.cancel(settle);
    radio.classList.add("cut");
    srcNote.textContent = "Radio off at 15";
    finished();
    arrange();
  }

  return { caption, said, cut, placeRadio };
}
