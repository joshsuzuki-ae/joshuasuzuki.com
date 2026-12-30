// Where the pieces around play may go.
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const MOVABLE = new Set(["toast", "radio", "banner"]);

// Shared placement for the pieces around play. `order()` places them all;
// `idle()` says none is up.
export function createPlacer({ layout, scale, flush, order, idle = () => false }) {
  const placed = new Map(); // name -> rect in stage pixels

  const edge = () => (layout.w >= 1000 && layout.h >= 600 ? 24 : 12) * scale();

  function fixed(skip) {
    const out = [];
    for (const [name, r] of layout.measure()) {
      if (MOVABLE.has(name) || (skip && skip(name))) continue;
      out.push(r);
    }
    return out;
  }

  function size(el, maxW) {
    const z = scale();
    const cap = Math.max(120, Math.floor(maxW / z));
    el.style.setProperty("--hud-maxw", `${cap}px`);
    if (el.hudBalance) el.hudBalance(cap);
    return { w: el.offsetWidth * z, h: el.offsetHeight * z };
  }

  function put(name, el, x, y, w, hh) {
    const z = scale();
    el.style.setProperty("--hud-x", `${(x / z).toFixed(1)}px`);
    el.style.setProperty("--hud-y", `${(y / z).toFixed(1)}px`);
    const r = { name, left: x, top: y, right: x + w, bottom: y + hh };
    placed.set(name, r);
    layout.rects.set(name, r);
    return r;
  }

  function topOf(obs) {
    let t = edge();
    for (const o of obs) if (o.name === "score" || o.name === "clock") t = Math.max(t, o.bottom);
    return t;
  }

  let seen = -1;
  function arrange() {
    layout.invalidate();
    layout.measure();
    order();
    seen = layout.version;
  }
  function follow() {
    if (idle()) return;
    layout.measure();
    if (layout.version !== seen) arrange();
  }
  layout.onChange = follow;

  // A piece that has just appeared is placed around the HUD it will share
  // the screen with, before either is painted.
  let fresh = false;
  function appear() {
    arrange();
    if (!flush || fresh) return;
    fresh = true;
    queueMicrotask(() => {
      fresh = false;
      flush();
    });
  }
  return { layout, scale, placed, edge, fixed, size, put, topOf, arrange, follow, appear };
}
