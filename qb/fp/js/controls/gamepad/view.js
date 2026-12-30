// What the gamepad draws: a short legend, a focus ring, and pad buttons in
// place of the keycaps and read numbers already on screen.

const make = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
};

const PIECES = "[data-hud-tl], .fp-top-right, [data-yardage], [data-hud-center] > *, [data-bark], [data-radio], [data-tape], [data-lower], [data-play], .fp-drawer, .fp-menu, [data-panel], [data-sit-board], [data-all22], .fp-guide, .fp-stick, [data-choice] [data-move], [data-actions] button, [data-hud-piece], [data-hud-extra]";
const GAP = 10;

export const shown = (el) => !!el && el.isConnected && !el.closest("[hidden], [inert]") && el.getClientRects().length > 0 && (!el.checkVisibility || el.checkVisibility({ visibilityProperty: true }));

// The first free spot for a w×h box among `taken`, or null.
export function spotFor(w, h, W, H, taken, edge = 16) {
  const free = (x, y) => x >= 0 && y >= 0 && x + w <= W && y + h <= H && !taken.some((r) => x < r.right + GAP && x + w > r.left - GAP && y < r.bottom + GAP && y + h > r.top - GAP);
  const xs = [W - edge - w, edge, Math.round((W - w) / 2)];
  const ys = [H - edge - h];
  for (const r of taken) if (r.top > H / 2) ys.push(r.top - GAP - h);
  ys.sort((a, b) => b - a);
  for (const x of xs.slice(0, 2)) for (const y of ys) if (free(x, y)) return { x, y };
  for (const y of ys) if (free(xs[2], y)) return { x: xs[2], y };
  // Under the scorebug, as a last resort.
  const tops = [edge, ...taken.filter((r) => r.bottom < H / 2).map((r) => r.bottom + GAP)].sort((a, b) => a - b);
  for (const y of tops) for (const x of xs) if (free(x, y)) return { x, y };
  return null;
}

export function createView({ stage, overlay, marks, hudLayout }) {
  const doc = stage.ownerDocument;
  const legend = make("div", "fp-pad-legend");
  legend.setAttribute("data-hud-extra", "gamepad");
  legend.setAttribute("aria-hidden", "true");
  legend.hidden = true;
  stage.append(legend);
  const ring = make("div", "fp-pad-ring");
  ring.setAttribute("aria-hidden", "true");
  ring.hidden = true;
  doc.body.append(ring);

  let drawn = "";
  let placed = "";
  let ringAt = "";
  let size = { w: 0, h: 0 };
  const marked = new Set();

  const relayout = () => hudLayout && hudLayout.invalidate && hudLayout.invalidate();

  function mark(el, text) {
    if (el.getAttribute("data-fp-pad") !== text) el.setAttribute("data-fp-pad", text);
    marked.add(el);
  }

  return {
    legend,
    show(rows) {
      const key = JSON.stringify(rows);
      if (key === drawn) return false;
      drawn = key;
      legend.replaceChildren(...rows.map(([bs, words]) => {
        const row = make("span", "fp-pad-row");
        const keys = make("span", "fp-pad-keys");
        for (const b of bs) {
          const k = make("b", "fp-pad-key", b);
          k.setAttribute("data-pad", b);
          keys.append(k);
        }
        row.append(keys, make("span", "fp-pad-word", words));
        return row;
      }));
      legend.hidden = !rows.length;
      legend.removeAttribute("data-off");
      placed = "";
      if (rows.length) size = { w: legend.offsetWidth, h: legend.offsetHeight };
      return true;
    },
    place(force) {
      if (legend.hidden) return;
      const all = stage.getBoundingClientRect();
      const taken = [];
      for (const el of stage.querySelectorAll(PIECES)) {
        if (el === legend || el.closest("[hidden]")) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2 || r.width * r.height > all.width * all.height * 0.5) continue;
        if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) continue;
        taken.push({ left: r.left - all.left, top: r.top - all.top, right: r.right - all.left, bottom: r.bottom - all.top });
      }
      if (force || !size.w) size = { w: legend.offsetWidth, h: legend.offsetHeight };
      const at = spotFor(size.w, size.h, all.width, all.height, taken, all.width < 700 ? 8 : 20);
      const key = at ? `${Math.round(at.x)},${Math.round(at.y)}` : "off";
      if (key === placed) return;
      placed = key;
      legend.toggleAttribute("data-off", !at);
      if (at) {
        legend.style.left = `${Math.round(at.x)}px`;
        legend.style.top = `${Math.round(at.y)}px`;
      }
      relayout();
    },
    resize() {
      size = { w: 0, h: 0 };
      placed = "";
    },
    ring(el) {
      if (!el || !shown(el)) {
        if (!ring.hidden) ring.hidden = true;
        ringAt = "";
        return;
      }
      const r = el.getBoundingClientRect();
      const key = `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`;
      if (key === ringAt && !ring.hidden) return;
      ringAt = key;
      ring.hidden = false;
      ring.style.transform = `translate(${Math.round(r.left) - 4}px, ${Math.round(r.top) - 4}px)`;
      ring.style.width = `${Math.round(r.width) + 8}px`;
      ring.style.height = `${Math.round(r.height) + 8}px`;
    },
    // `capFor(text, el)` gives the pad's name for a keycap, "" to hide it,
    // or null to leave it.
    caps(root, capFor) {
      for (const k of root.querySelectorAll("kbd")) {
        if (k.classList.contains("qm-key-real") || k.classList.contains("fpg-padkey")) continue;
        if (k.closest(".fp-guide") && !k.closest(".fpg-skip")) continue;
        if (root === overlay && !k.closest(".qm-legend, button")) continue;
        const text = (k.textContent || "").trim() || k.getAttribute("aria-label") || "";
        const to = capFor(text, k);
        if (to === null) k.removeAttribute("data-fp-pad");
        else mark(k, to);
      }
      for (const el of marked) if (!el.isConnected) marked.delete(el);
    },
    tags(byTag) {
      if (!marks) return;
      for (const n of marks.querySelectorAll(".fp-tgt-num")) {
        const t = n.textContent;
        if (!t) continue;
        const to = byTag[t];
        if (to) mark(n, to);
        else n.removeAttribute("data-fp-pad");
      }
    },
    clear() {
      for (const el of marked) el.removeAttribute("data-fp-pad");
      marked.clear();
      drawn = placed = ringAt = "";
      legend.hidden = true;
      ring.hidden = true;
      relayout();
    },
  };
}
