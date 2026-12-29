// On the field: receiver and Mike tags, edge cues and the throw prompt.
// tags-model.js decides what shows and tags-layout.js where; this draws it,
// touching the page only where something changed.
import { icon } from "./kit.js";
import { addChip, addLineMarks, addTele, addThrown, beginFrame, chipName, chipsUp, createBoard, crownOf, darkInk, endFrame, leaderOf, lobMs, roster, sizeName } from "./tags-model.js";

export const part = "tags";

const LINE = 100; // length of a leader as styled
const PROMPT_AFTER_MS = 70;
const RESETTLE_MS = 420; // HUD pieces that slide in are measured again once there

function el(tag, cls, ...kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const c of kids) e.append(c);
  return e;
}
const px = (v) => Math.round(v * 4) / 4;
const show = (e, on) => {
  if (e.hidden !== !on) e.hidden = !on;
};
const text = (e, t) => {
  if (e.textContent !== t) e.textContent = t;
};
const klass = (e, c) => {
  if (e.className !== c) e.className = c;
};

function glyph(kind) {
  return icon(kind === "lob" ? "arc" : "bolt", "fp-tag-ico");
}

// The inside of a word tag.
function fillWord(face, kind, cls, all, label, word) {
  face.textContent = "";
  const how = /\blob\b/.test(cls) ? "lob" : "bullet";
  if (kind === "thrown") {
    const who = el("span", "fp-tag-who");
    who.textContent = label;
    const what = el("span", "fp-tag-what", glyph(how));
    what.append(word);
    face.append(who, what);
  } else if (kind === "hold") {
    const now = el("span", "fp-tag-what", glyph(how));
    now.append(label);
    const next = el("span", "fp-tag-next", el("i", "fp-tag-fill"));
    if (how === "bullet") next.append(glyph("lob"));
    next.append(el("span", "", word));
    face.append(now, next);
  } else {
    const what = el("span", "fp-tag-what");
    what.textContent = all;
    face.append(what);
  }
}

export function createTags({ root, els, layout, hold = 260, thumbHold = 260 }) {
  const B = createBoard();
  const lines = el("div", "fp-tag-lines");
  root.prepend(lines);
  const chips = new Map(); // id -> drawn chip
  const cues = new Map();
  const words = new Map();
  const widths = new Map();
  const avoid = [];
  const lead = {};
  const f = { measure };
  let mode = "";
  let scaled = "";
  let version = -1;
  let again = 0;
  let prompt = null;
  let holdRec = null;
  let holdAt = 0;
  let holdFor = hold;
  let live = false;

  if (document.fonts && document.fonts.addEventListener) {
    document.fonts.addEventListener("loadingdone", () => {
      widths.clear();
      for (const m of B.men.values()) m.uw = 0;
    });
  }

  function wordTag() {
    const face = el("span", "fp-tag-face");
    const tip = el("i", "fp-tag-tip");
    const e = el("span", "fp-mark fp-tag", face, tip);
    root.append(e);
    return { e, face, tip, key: "", color: null, w: 0, h: 0, x: NaN, y: NaN, t: NaN, line: null, seen: 0 };
  }

  function setWord(d, kind, cls, all, label, word) {
    const key = `${cls}|${all}`;
    if (d.key === key) return;
    d.key = key;
    klass(d.e, cls);
    fillWord(d.face, kind, cls, all, label, word);
    d.fill = d.face.querySelector(".fp-tag-fill");
    d.charge = -1;
  }

  function wordFor(id) {
    let d = words.get(id);
    if (!d) words.set(id, (d = wordTag()));
    return d;
  }

  function promptTag() {
    if (!prompt) {
      prompt = wordTag();
      prompt.tip.remove();
    }
    return prompt;
  }

  // Measured once for each thing a tag says.
  function measure(m, kind, cls, all, label, word) {
    const key = `${mode}|${cls}|${all}`;
    let w = widths.get(key);
    if (w) return w;
    const d = kind === "hold" ? promptTag() : wordFor(m.id);
    setWord(d, kind, cls, all, label, word);
    show(d.e, true);
    d.e.style.width = "";
    d.w = 0;
    w = Math.ceil(d.face.offsetWidth);
    if (widths.size > 400) widths.clear();
    if (w > 0) widths.set(key, w);
    return w;
  }

  function chipTag(id, cue) {
    const num = el("i", "fp-tgt-num");
    const lbl = el("span", "fp-tgt-lbl");
    const chev = el("b", "fp-tag-chev");
    const face = el("span", "fp-tag-face", num, lbl, chev);
    const tip = el("i", "fp-tag-tip");
    const e = el(cue ? "span" : "button", "fp-mark fp-tag", face, tip);
    if (!cue) {
      e.type = "button";
      e.dataset.targetId = id;
      els.set(id, e);
    }
    root.append(e);
    return { e, face, tip, num, lbl, label: null, readTag: null, color: null, w: 0, h: 0, x: NaN, y: NaN, t: NaN, line: null, seen: 0 };
  }

  function setColor(d, c) {
    if (d.color === c) return;
    d.color = c;
    if (c) d.e.style.setProperty("--c", c);
    else d.e.style.removeProperty("--c");
    d.e.toggleAttribute("data-dark", darkInk(c));
  }

  function place(d, it) {
    const k = B.k;
    const w = it.w / k;
    const h = it.h / k;
    if (d.w !== w || d.h !== h) {
      d.w = w;
      d.h = h;
      d.e.style.width = `${w}px`;
      d.e.style.height = `${h}px`;
    }
    const x = px(it.cx - it.w / 2);
    const y = px(it.cy - it.h / 2);
    if (d.x !== x || d.y !== y || d.k !== k) {
      d.x = x;
      d.y = y;
      d.k = k;
      d.e.style.transform = `translate(${x}px, ${y}px)${scaled}`;
    }
    show(d.e, true);
    d.seen = B.frame;
  }

  function point(d, it, tone) {
    leaderOf(it, B.k, lead);
    const t = lead.line || it.side ? null : Math.round(lead.tip / B.k);
    if (d.t !== t) {
      d.t = t;
      if (t === null) show(d.tip, false);
      else {
        show(d.tip, true);
        d.tip.style.transform = `translateX(${t}px)`;
      }
    }
    if (!lead.line || it.tucked) {
      if (d.line) show(d.line, false);
      return;
    }
    if (!d.line) {
      d.line = el("i", "fp-tag-line");
      lines.append(d.line);
    }
    klass(d.line, tone);
    const tr = `translate(${px(lead.x)}px, ${px(lead.y)}px) rotate(${lead.angle.toFixed(3)}rad) scale(${(lead.len / LINE).toFixed(3)}, ${B.k})`;
    if (d.tr !== tr) {
      d.tr = tr;
      d.line.style.transform = tr;
    }
    show(d.line, true);
  }

  function hide(d) {
    show(d.e, false);
    if (d.line) show(d.line, false);
  }

  function drawChip(d, it, cls) {
    if (d.label !== it.label || d.readTag !== it.readTag) {
      d.label = it.label;
      d.readTag = it.readTag;
      text(d.lbl, it.label);
      const numEl = d.num;
      text(numEl, it.readTag);
      numEl.hidden = !it.readTag;
      if (d.e.tagName === "BUTTON") d.e.setAttribute("aria-label", chipName(it.label, it.readTag));
    }
    setColor(d, it.color);
    klass(d.e, cls);
    place(d, it);
  }

  function hudRects(now) {
    if (!layout) return avoid;
    if (again && now >= again) {
      again = -1;
      layout.invalidate();
    }
    const rects = layout.measure();
    if (layout.version !== version) {
      version = layout.version;
      let changed = rects.size !== avoid.length;
      let i = 0;
      for (const r of rects.values()) {
        const o = avoid[i++];
        if (!o || o.left !== r.left || o.top !== r.top || o.right !== r.right || o.bottom !== r.bottom) changed = true;
      }
      if (changed) {
        avoid.length = 0;
        for (const r of rects.values()) avoid.push(r);
        if (again !== -1) again = now + RESETTLE_MS;
      }
      if (again === -1) again = 0;
    }
    return avoid;
  }

  function clear() {
    if (!live) return;
    live = false;
    for (const d of chips.values()) hide(d);
    for (const d of cues.values()) hide(d);
    for (const d of words.values()) hide(d);
    if (prompt) hide(prompt);
    B.of = null;
  }

  return {
    board: B,
    clear,
    // The stage's size, from the cached layout.
    size(stage) {
      if (layout) {
        layout.measure();
        if (layout.w > 0 && layout.h > 0) return layout;
      }
      return { w: stage.clientWidth || 1280, h: stage.clientHeight || 720 };
    },
    begin(o) {
      Object.assign(f, o);
      const next = sizeName(f.sky, f.touch);
      if (next !== mode) {
        mode = next;
        root.dataset.tags = mode;
      }
      f.avoid = hudRects(f.now);
      beginFrame(B, f);
      scaled = B.k === 1 ? "" : ` scale(${B.k})`;
      live = true;
      return B;
    },
    crown: (id) => crownOf(B, id),
    chips: () => (chipsUp(B) ? roster(f.s, B.list) : null),
    chip: (r, at, pt, seen, hidden) => addChip(B, r, at, pt, seen, hidden),
    // Lay out and draw. `each(item, el)` hears of every chip that can be pressed.
    end(teleClass, each) {
      if (f.tele) addTele(B, teleClass);
      else {
        addThrown(B);
        addLineMarks(B);
      }
      const items = endFrame(B);
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.kind === "chip") {
          const map = it.cue ? cues : chips;
          let d = map.get(it.id);
          if (!d) map.set(it.id, (d = chipTag(it.id, it.cue)));
          if (it.cue) {
            drawChip(d, it, it.cls.replace("fp-target", "fp-cue"));
            show(d.tip, false);
            d.t = null;
            continue;
          }
          drawChip(d, it, it.cls);
          point(d, it, it.on || it.hold ? "fp-tag-line on" : it.far ? "fp-tag-line far" : "fp-tag-line");
          if (!it.tucked) each(it, d.e);
        } else {
          const d = wordFor(it.id);
          setWord(d, it.kind, it.cls, it.text, it.label, it.word);
          setColor(d, it.color);
          place(d, it);
          point(d, it, it.kind === "mike" ? "fp-tag-line on" : "fp-tag-line");
        }
      }
      for (const d of chips.values()) if (d.seen !== B.frame) hide(d);
      for (const d of cues.values()) if (d.seen !== B.frame) hide(d);
      for (const d of words.values()) if (d.seen !== B.frame) hide(d);
      const p = B.prompt;
      if (p) {
        const d = promptTag();
        if (holdRec !== f.hold) {
          holdRec = f.hold;
          holdAt = f.now;
          const c = window.fpControls;
          let set;
          try {
            set = c && c.get ? c.get("lobHold") : undefined;
          } catch {
            set = undefined;
          }
          holdFor = lobMs(set, f.touch ? thumbHold : hold);
        }
        setWord(d, "hold", p.cls, p.text, p.label, p.word);
        // A quick click is over before the prompt would be read.
        if (!p.lob && f.now - holdAt < PROMPT_AFTER_MS) {
          hide(d);
          return;
        }
        place(d, p);
        const c = p.lob ? 1 : Math.min(1, Math.round(((f.now - holdAt) / holdFor) * 50) / 50);
        if (d.charge !== c) {
          d.charge = c;
          d.fill.style.transform = `scaleX(${c})`;
        }
      } else {
        holdRec = null;
        if (prompt) hide(prompt);
      }
    },
  };
}
