// Moving through the menus with the arrow keys, the way a console's pad does.

export const DIRS = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
const STEP = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

const mid = (r) => [(r.left + r.right) / 2, (r.top + r.bottom) / 2];

// Which of `rects` lies next from `from` in `dir`, as an index, or -1. What
// lines up with `from` wins over what is nearer but off to the side.
export function nearest(from, rects, dir) {
  const [sx, sy] = STEP[dir];
  const [fx, fy] = mid(from);
  let best = -1;
  let least = Infinity;
  rects.forEach((r, i) => {
    if (!r) return;
    const [x, y] = mid(r);
    const along = sx ? (x - fx) * sx : (y - fy) * sy;
    if (along <= 1) return;
    const gap = sx > 0 ? r.left - from.right : sx < 0 ? from.left - r.right : sy > 0 ? r.top - from.bottom : from.top - r.bottom;
    const half = sx ? (from.right - from.left) / 2 : (from.bottom - from.top) / 2;
    // Mostly beside it on the other axis: not that way.
    if (gap < -Math.min(half, 24) && along < half) return;
    const off = sx ? Math.max(0, Math.max(r.top, from.top) - Math.min(r.bottom, from.bottom)) : Math.max(0, Math.max(r.left, from.left) - Math.min(r.right, from.right));
    const drift = sx ? Math.abs(y - fy) : Math.abs(x - fx);
    const cost = Math.max(0, gap) + along * 0.05 + (off > 0 ? 60 + off * 3 : 0) + drift * 0.15;
    if (cost < least) {
      least = cost;
      best = i;
    }
  });
  return best;
}

// The next index along a list, going round its ends when `wrap`.
export function along(i, d, n, wrap = false) {
  if (n <= 0) return -1;
  if (i < 0) return d > 0 ? 0 : n - 1;
  const j = i + d;
  if (wrap) return (j + n) % n;
  return Math.max(0, Math.min(n - 1, j));
}

export const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), [tabindex="0"]';

export function focusables(root) {
  return [...root.querySelectorAll(FOCUSABLE)].filter((el) => !el.closest("[inert], [hidden], [data-skip]") && el.getClientRects().length > 0);
}

export function focusOn(el, { scroll = true } = {}) {
  if (!el) return false;
  el.focus({ preventScroll: true });
  if (scroll) reveal(el);
  return true;
}

// Brings `el` into view inside whatever scrolls around it, and nothing else.
export function reveal(el, pad = 12) {
  for (let box = el.parentElement; box && !box.hasAttribute("data-overlay"); box = box.parentElement) {
    const down = box.scrollHeight - box.clientHeight > 1;
    const across = box.scrollWidth - box.clientWidth > 1;
    if (!down && !across) continue;
    const css = getComputedStyle(box);
    const a = el.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (down && /auto|scroll/.test(css.overflowY)) {
      if (a.top < b.top + pad) box.scrollTop -= b.top + pad - a.top;
      else if (a.bottom > b.bottom - pad) box.scrollTop += Math.min(a.bottom - b.bottom + pad, a.top - b.top - pad);
    }
    if (across && /auto|scroll/.test(css.overflowX)) {
      if (a.left < b.left + pad) box.scrollLeft -= b.left + pad - a.left;
      else if (a.right > b.right - pad) box.scrollLeft += a.right - b.right + pad;
    }
  }
}

// Moves the focus one step in `dir` among what `root` holds. A group marked
// data-nav-list="y" or "x" keeps its own order along that axis. Returns the
// element reached, or null.
export function move(root, dir, from = document.activeElement) {
  const all = focusables(root);
  if (!all.length) return null;
  if (!from || !all.includes(from)) return all[0];
  const axis = dir === "up" || dir === "down" ? "y" : "x";
  const d = dir === "up" || dir === "left" ? -1 : 1;
  const list = from.closest("[data-nav-list]");
  // (Marked data-nav-grid, a list laid out in columns goes by where its items are.)
  const columns = list && list.hasAttribute("data-nav-grid") && getComputedStyle(list).display === "grid";
  if (list && !columns && list.dataset.navList[0] === axis) {
    const mine = all.filter((el) => list.contains(el));
    const i = mine.indexOf(from);
    const j = along(i, d, mine.length, list.dataset.navList.endsWith("wrap"));
    if (j !== i) return mine[j];
    if (list.hasAttribute("data-nav-stop")) return null;
  }
  const box = from.getBoundingClientRect();
  // Inside the same scrolling box first, so what is scrolled out of it isn't
  // passed over for something that only looks nearer.
  const scroller = from.closest("[data-scroll]");
  const pick = (set) => {
    const i = nearest(box, set.map((el) => (el === from ? null : el.getBoundingClientRect())), dir);
    return i < 0 ? null : set[i];
  };
  let to = (scroller && pick(all.filter((el) => scroller.contains(el)))) || pick(all.filter((el) => {
    const other = el.closest("[data-scroll]");
    if (!other || other === scroller) return true;
    const r = el.getBoundingClientRect();
    const o = other.getBoundingClientRect();
    return r.bottom > o.top && r.top < o.bottom;
  }));
  // Into another list, land where that list was left.
  const into = to && to.closest("[data-nav-list]");
  if (into && into !== list) {
    const kept = into.querySelector('[aria-current="true"], [aria-selected="true"], [data-kept]');
    if (kept && all.includes(kept)) to = kept;
  }
  return to;
}

// Tab stays inside `root`.
export function trapTab(root, ev) {
  const all = focusables(root).filter((el) => el.tabIndex >= 0);
  if (!all.length) return ev.preventDefault();
  const i = all.indexOf(document.activeElement);
  if (i < 0 || (ev.shiftKey ? i === 0 : i === all.length - 1)) {
    ev.preventDefault();
    focusOn(all[ev.shiftKey ? all.length - 1 : 0]);
  }
}

// A finger on a slider in a scrolling list. A swipe up or down scrolls and
// leaves the value alone; a tap or a sideways drag sets it. `apply(value)`
// takes the new value. Returns whether a native input event may pass.
// The sound module may guard the same slider and put back the value it saw
// the touch begin with, so `show()` shows the kept value again after it.
export function touchSlide(input, { min, max, step }, apply, thumb = 18, show = null) {
  let g = null;
  let quiet = 0;
  const held = () => !!g || performance.now() < quiet;
  const at = (x) => {
    const r = input.getBoundingClientRect();
    const share = Math.max(0, Math.min(1, (x - r.left - thumb / 2) / Math.max(1, r.width - thumb)));
    return Math.min(max, min + Math.round((share * (max - min)) / step) * step);
  };
  const doc = show && input.ownerDocument;
  const WATCHED = ["pointermove", "pointerup", "pointercancel", "input"];
  let due = 0;
  let over = 0;
  const later = (ev) => {
    if (ev.target !== input || due) return;
    due = setTimeout(() => {
      due = 0;
      show();
    }, 0);
  };
  const watch = (on) => {
    if (!doc) return;
    clearTimeout(over);
    for (const k of WATCHED) doc[on ? "addEventListener" : "removeEventListener"](k, later, true);
  };
  const calm = () => {
    quiet = 0;
    watch(false);
  };
  input.addEventListener("touchstart", (ev) => {
    const t = ev.touches[0];
    g = ev.touches.length === 1 ? { x: t.clientX, y: t.clientY, way: "" } : { way: "scroll" };
    watch(true);
  }, { passive: true });
  input.addEventListener("touchmove", (ev) => {
    if (!g || g.way === "scroll") return;
    const t = ev.touches[0];
    const dx = Math.abs(t.clientX - g.x);
    const dy = Math.abs(t.clientY - g.y);
    if (!g.way && Math.max(dx, dy) >= 8) g.way = dx > dy ? "slide" : "scroll";
    if (g.way !== "slide") return;
    if (ev.cancelable) ev.preventDefault();
    apply(at(t.clientX));
  }, { passive: false });
  const end = (tap) => {
    if (!g) return;
    if (tap && !g.way) apply(at(g.x));
    g = null;
    // (The browser may still send what it made of the same touch.)
    quiet = performance.now() + 400;
    if (doc) {
      show();
      over = setTimeout(() => (show(), watch(false)), 450);
    }
  };
  input.addEventListener("touchend", () => end(true), { passive: true });
  input.addEventListener("touchcancel", () => end(false), { passive: true });
  input.addEventListener("pointerdown", (ev) => ev.pointerType !== "touch" && calm());
  return () => !held();
}
