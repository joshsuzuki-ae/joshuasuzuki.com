// Presses and the pointer while the head is turned on a play fake
// (head-turn-tags.js). Everything the controls decide from reads the unseen
// board, whose tags stand where they would without the turn. This file
// answers for those tags as the page's own would have, and sends a press to
// whichever board has presses at that moment.
//
//   Mouse   Hover and steering read the unseen board. A click takes the
//           receiver drawn under the pointer, tag or body, with the usual
//           reach. With none there it does what it would have done without
//           the turn, so open grass still throws to the lit man. A man
//           picked with Tab comes first. On a small turn, and near the end
//           of the way home, the drawn tags alone decide, save that open
//           grass still throws to a lit man drawn past an edge.
//   Thumb   While the head is away a touch on the field starts no throw. A
//           thumb taps what it sees, and a touch meant to drag the view
//           round would otherwise land on an unseen tag and cut the turn
//           short. A miss costs nothing and the drag still turns him. Before
//           the head leaves taps work as ever, and once the field is back
//           in view on the way home they go to the tags as drawn.
//
// A hold begun before the turn keeps the tag it began on. One begun on a
// drawn tag is measured against where that tag was pressed, through the end
// of the turn, so the head coming home can't pull the tag out from under it.

const CHIP = ".fp-target[data-target-id]";
const RADIUS = 6; // --ds-radius
const px = (v) => Math.round(v * 4) / 4;
const byThumb = (ev) => !!ev && (ev.pointerType === "touch" || ev.pointerType === "pen");

// The box a tag's element has on the page.
export function boxOf(t, ox = 0, oy = 0) {
  const left = ox + px(t.cx - t.w / 2), top = oy + px(t.cy - t.h / 2);
  return { left, top, right: left + t.w, bottom: top + t.h, x: left, y: top, width: t.w, height: t.h };
}

function inBox(x, y, l, t, w, h, r) {
  if (x < l || y < t || x >= l + w || y >= t + h) return false;
  const dx = Math.max(l + r - x, x - (l + w - r), 0), dy = Math.max(t + r - y, y - (t + h - r), 0);
  return dx * dx + dy * dy <= r * r;
}

// Whether the pointer at x, y is on a tag, as the browser would find it.
// The lit tag's face is drawn larger than its box (hud-tags.css).
export function onTag(t, x, y, k = 1, touch = false) {
  const l = px(t.cx - t.w / 2), top = px(t.cy - t.h / 2);
  if (touch && inBox(x, y, l - 6, top - 6, t.w + 12, t.h + 12, 0)) return true;
  if (inBox(x, y, l, top, t.w, t.h, RADIUS * k)) return true;
  if (!t.on && !t.hold) return false;
  const s = t.hold ? (t.lob ? 1.16 : 1.04) : t.side ? 1.04 : 1.12;
  const w = t.w * s, h = t.h * s;
  const y0 = t.side ? top - (h - t.h) / 2 : top + t.h - h;
  return inBox(x, y, l - (w - t.w) / 2, y0, w, h, RADIUS * k * s);
}

// The tag the browser would give the pointer to: the lit one lies over the
// rest, and after Tab the others let the pointer through.
export function tagAt(list, x, y, { k = 1, touch = false, cycled = false, order = null, lights = null } = {}) {
  let best = null, rank = -Infinity;
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (t.kind !== "chip" || t.cue || t.tucked) continue;
    // (The light may have moved since the tags were laid out.)
    const on = lights && lights.has(t.id) ? lights.get(t.id) : t.on;
    const lit = on || t.hold;
    if (cycled && !touch && !lit) continue;
    if (!onTag(on === t.on ? t : { ...t, on }, x, y, k, touch)) continue;
    const r = (lit ? 1e6 : 0) + (order ? order(t.id) : i);
    if (r >= rank) { best = t; rank = r; }
  }
  return best;
}

// How far up the page's order a tag's element stands. Tags sit in a
// carrier of their own (hud/tags-carrier.js).
export function rankIn(root, e) {
  if (!e || !root.children) return 1e4;
  const up = e.parentNode;
  return Array.prototype.indexOf.call(root.children, up && up !== root && up.parentNode === root ? up : e);
}

// The box around a man's body, as main.js works it out for a mark.
export function bodyOf(at, screen) {
  const top = screen(at.head[0], at.head[1], at.head[2] + 0.08);
  const bot = screen(at.head[0], at.head[1], Math.max(0.35, at.head[2] - 1.35));
  if (!top || !bot || !(bot.y > top.y)) return null;
  return { x: (top.x + bot.x) * 0.5, top: top.y - 12, bottom: bot.y + 12, halfW: Math.max(22, Math.min(54, (bot.y - top.y) * 0.34)) };
}

function sent(ev, target) {
  return {
    target, type: ev.type, button: ev.button, buttons: ev.buttons, clientX: ev.clientX, clientY: ev.clientY,
    pointerId: ev.pointerId, pointerType: ev.pointerType, timeStamp: ev.timeStamp, isTrusted: ev.isTrusted, isPrimary: ev.isPrimary,
    shiftKey: ev.shiftKey, ctrlKey: ev.ctrlKey, altKey: ev.altKey, metaKey: ev.metaKey, detail: ev.detail,
    preventDefault: () => ev.preventDefault(), stopPropagation: () => ev.stopPropagation(),
  };
}

// `page`: { app, input, els, root, canvas(), thumbs, chips, holding() }.
// `T` is the turn's state in head-turn-tags.js.
export function createTurnInput(page, T) {
  const { app, input, els, root } = page;
  const stand = new Map();
  let inside = false;
  let pinned = null; // { rec, el }: a hold begun on a drawn tag, and where
  let origin = { left: 0, top: 0 };

  const measure = () => { origin = root.getBoundingClientRect(); return origin; };
  const rankOf = (id) => rankIn(root, els.get(id));

  // What stands in for the element of a tag on one board.
  function elFor(id, drawn) {
    const key = drawn ? `d:${id}` : id;
    let el = stand.get(key);
    if (el) return el;
    const item = () => T.itemOf(id, drawn);
    const real = () => els.get(id) || null;
    const live = () => T.on || (drawn && T.after);
    const light = (c, on) => {
      if (live() && !drawn && c === "on") T.light(id, on);
      const e = real();
      if (e && (!live() || c !== "on")) e.classList.toggle(c, on);
    };
    el = {
      dataset: { targetId: id },
      get isConnected() { return live() || !!(real() && real().isConnected); },
      get hidden() {
        if (!live()) return !real() || real().hidden;
        const t = item();
        return !t || t.kind !== "chip" || !!t.cue;
      },
      getBoundingClientRect() {
        if (!live()) return real() ? real().getBoundingClientRect() : boxOf({ cx: 0, cy: 0, w: 0, h: 0 });
        const t = item();
        const o = measure();
        return t ? boxOf(t, o.left, o.top) : boxOf({ cx: 0, cy: 0, w: 0, h: 0 });
      },
      closest: (sel) => (sel === CHIP || sel === ".fp-target" ? el : null),
      classList: {
        add: (c) => light(c, true),
        remove: (c) => light(c, false),
        toggle(c, on) {
          const to = on === undefined ? !this.contains(c) : !!on;
          light(c, to);
          return to;
        },
        contains(c) {
          const t = live() ? item() : null;
          if (t && c === "on") return !!t.on;
          return !!(real() && real().classList.contains(c));
        },
      },
    };
    stand.set(key, el);
    return el;
  }

  const find = (list, ev) => {
    const o = measure();
    return tagAt(list, ev.clientX - o.left, ev.clientY - o.top, { lights: T.lit, k: T.k, touch: T.touch, cycled: root.classList.contains("fp-cycled"), order: rankOf });
  };

  // A fixed box standing in for the tag a hold was begun on.
  const spot = (id) => {
    const t = T.itemOf(id, true), o = measure();
    const r = t ? boxOf(t, o.left, o.top) : boxOf({ cx: 0, cy: 0, w: 0, h: 0 });
    return { isConnected: true, hidden: false, getBoundingClientRect: () => r };
  };

  function run(fn, ev) {
    inside = true;
    try { return fn(ev); } finally { inside = false; }
  }

  // A press resolved on the drawn tags reads their marks for its length.
  function onDrawn(fn, ev) {
    const marks = app.visibleTargets, trail = page.chips.trail, chip = input.st.chip;
    const was = page.holding();
    app.visibleTargets = T.marks;
    page.chips.trail = T.trail;
    // The tag the pointer last came to rest on is the unseen board's.
    if (chip && !T.marks.some((m) => m.id === chip && Math.hypot(m.x - input.st.x, m.y - input.st.y) < 60)) input.st.chip = null;
    const swapped = input.st.chip;
    inside = "drawn";
    try { return fn(ev); } finally {
      inside = false;
      if (app.visibleTargets === T.marks) app.visibleTargets = marks;
      if (page.chips.trail === T.trail) page.chips.trail = trail;
      if (input.st.chip === swapped) input.st.chip = chip;
      const now = page.holding();
      if (now && now !== was) pinned = { rec: now, el: spot(now.id) };
    }
  }

  // Whether a receiver is drawn within reach of x, y.
  function drawnNear(x, y) {
    const marks = app.visibleTargets, chip = input.st.chip;
    app.visibleTargets = T.marks;
    input.st.chip = null;
    try { return !!input.pointed(x, y); } finally { app.visibleTargets = marks; input.st.chip = chip; }
  }

  const drawnHold = (rec) => !!pinned && !!rec && pinned.rec === rec;

  return {
    elFor,
    // Whether a hold is kept to the drawn tag it began on.
    onDrawnHold: (rec) => drawnHold(rec),
    reset() { pinned = null; },
    // The tag under a moving pointer, for the controls.
    under(ev) {
      const e = ev.target;
      if (e !== page.canvas() && !root.contains(e)) return e && e.closest ? e.closest(CHIP) : null;
      const t = find(T.unseen, ev);
      return t ? elFor(t.id, false) : null;
    },
    // The element a hold is measured against.
    held(rec) {
      if (!rec || !rec.id) return null;
      if (inside === "drawn") return elFor(rec.id, true);
      if (drawnHold(rec)) return pinned.el;
      return T.on ? elFor(rec.id, false) : null;
    },
    // Sends a press on. True when it has been dealt with here.
    press(ev, tag, field, fromTag) {
      if (inside) return false;
      const thumb = byThumb(ev);
      let mode = thumb ? T.thumbs : T.clicks; // "unseen", "first" (drawn, else unseen), "drawn" or "none"
      if (!thumb && mode !== "unseen") {
        const o = measure(), x = ev.clientX - o.left, y = ev.clientY - o.top;
        if (ev.button !== 0 || input.cycledAt(x, y)) mode = "unseen";
        else if (find(T.drawn, ev) || drawnNear(x, y)) mode = "drawn";
        else if (mode === "first" || (T.on && app.aimId && !T.marks.some((m) => m.id === app.aimId))) mode = "unseen";
      }
      if (thumb) {
        const t = page.thumbs.get(ev.pointerId);
        if (mode === "none") {
          if (t) t.field = true;
          if (fromTag) { ev.preventDefault(); ev.stopPropagation(); }
          return true;
        }
      }
      const drawn = mode === "drawn";
      const hit = find(drawn ? T.drawn : T.unseen, ev);
      const go = drawn ? onDrawn : run;
      if (hit) go(tag, sent(ev, elFor(hit.id, drawn)));
      else {
        if (thumb) { const t = page.thumbs.get(ev.pointerId); if (t) t.field = true; }
        go(field, sent(ev, page.canvas()));
      }
      return true;
    },
  };
}
