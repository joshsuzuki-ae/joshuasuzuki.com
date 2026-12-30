// The room the teach tape's caption and controls take, measured off the
// page. Measured when a tape opens, when the picture or the caption changes
// size and when another beat comes up. Within one tape it only grows.

// How far an entrance animation has the element off its resting place.
function slid(el) {
  if (typeof getComputedStyle !== "function") return 0;
  if (typeof el.getAnimations === "function" && !el.getAnimations().some((a) => a.playState === "running")) return 0;
  const cs = getComputedStyle(el);
  let y = 0;
  const ty = cs.translate && cs.translate !== "none" ? cs.translate.split(" ")[1] : "";
  if (ty && ty.endsWith("px")) y += parseFloat(ty) || 0;
  if (cs.transform && cs.transform !== "none" && typeof DOMMatrixReadOnly === "function") y += new DOMMatrixReadOnly(cs.transform).m42;
  return y * (el.currentCSSZoom || 1);
}

const rectOf = (el) => (el && !el.hidden && typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null);

// The boxes the caption covers. A wrapper with no size of its own, or one
// laid over the whole picture, is read through the parts inside it.
function boxesOf(el, all, out, depth = 0) {
  const r = rectOf(el);
  if (!r) return out;
  const whole = r.height > all.height * 0.75;
  if ((whole || !(r.height > 0 && r.width > 0)) && el.children && el.children.length && depth < 3) {
    for (const c of el.children) boxesOf(c, all, out, depth + 1);
    return out;
  }
  if (r.height > 0 && r.width > 0 && !whole) {
    const off = slid(el);
    out.push({ top: r.top - off, bottom: r.bottom - off });
  }
  return out;
}

// Shares of the picture's height covered below and above by `el`.
export function coveredBy(el, size) {
  const out = { under: 0, over: 0 };
  if (!rectOf(el)) return out;
  const stage = (typeof el.closest === "function" && el.closest("[data-stage]")) || el.parentElement;
  let all = rectOf(stage);
  if (!all || !(all.height > 0)) all = { top: 0, bottom: size.h, height: size.h };
  for (const b of boxesOf(el, all, [])) {
    if ((b.top + b.bottom) / 2 > all.top + all.height / 2) out.under = Math.max(out.under, (all.bottom - b.top) / all.height);
    else out.over = Math.max(out.over, (b.bottom - all.top) / all.height);
  }
  return out;
}

export function createTeachRoom(el) {
  const room = { under: 0, over: 0 };
  let of = null, w = 0, h = 0, dirty = true, seen = null, left = 0, tries = 0;
  if (el && typeof ResizeObserver === "function") new ResizeObserver(() => (dirty = true)).observe(el, { box: "border-box" });
  return {
    // `mark` changes when the caption may have: the beat shown.
    read(tape, size, mark) {
      if (!el) return room;
      if (tape !== of || size.w !== w || size.h !== h) {
        of = tape;
        w = size.w;
        h = size.h;
        room.under = room.over = 0;
        dirty = true;
        tries = 30;
      }
      if (mark !== seen) {
        seen = mark;
        left = 3;
      }
      // A caption that comes up late is looked for a little while.
      const late = !room.under && !room.over && !el.hidden && tries > 0;
      if (late) tries--;
      if (dirty || left > 0 || late) {
        dirty = false;
        if (left > 0) left--;
        const c = coveredBy(el, size);
        room.under = Math.max(room.under, c.under);
        room.over = Math.max(room.over, c.over);
      }
      return room;
    },
  };
}
