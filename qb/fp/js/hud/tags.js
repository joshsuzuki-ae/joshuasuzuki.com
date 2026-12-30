// On the field: receiver and Mike tags, edge cues and the throw prompt.
// tags-model.js decides what shows and tags-layout.js where; this draws it,
// touching the page only where something changed.
import { icon } from "./kit.js";
import { setText as text } from "./text.js";
import { carry, liftOf } from "./tags-carrier.js";
import { addChip, addLineMarks, addTele, addThrown, beginFrame, chipName, chipsUp, createBoard, crownOf, darkInk, endFrame, leaderOf, roster, sizeName } from "./tags-model.js";

export const part = "tags";

const LINE = 100; // length of a leader as styled
const PROMPT_AFTER_MS = 70;
const HOP_MS = 140; // a handed-off chip fading in
const GHOST_MS = 120; // and the trace it leaves fading out
const HOP_IN = [{ opacity: 0.4 }, { opacity: 1 }];
const GHOST_OUT = [{ opacity: 0.7 }, { opacity: 0 }];

function el(tag, cls, ...kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const c of kids) e.append(c);
  return e;
}
const px = (v) => Math.round(v * 4) / 4;
// What was last written is kept beside each tag, so an unchanged frame
// asks the page nothing.
const show = (d, on) => {
  if (d.up === on) return;
  d.up = on;
  d.e.hidden = !on;
};
// Pointers and leaders come and go often, so they stay laid out.
const revealTip = (d, on) => {
  if (d.tipUp === on) return;
  d.tipUp = on;
  d.tip.style.visibility = on ? "" : "hidden";
};
const revealLine = (d, on) => {
  if (d.lineUp === on) return;
  d.lineUp = on;
  d.line.style.visibility = on ? "" : "hidden";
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
  let B = createBoard();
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
  let prompt = null;
  let holdRec = null;
  let holdAt = 0;
  let holdFor = hold;
  let live = false;
  let drawn = [];
  const still = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;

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
    const box = carry(root, e);
    return { e, box, face, tip, up: true, tipUp: true, lineUp: true, key: "", color: null, w: 0, h: 0, x: NaN, y: NaN, t: NaN, line: null, seen: 0 };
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
      prompt.box.style.zIndex = liftOf("fp-pill hold");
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
    show(d, true);
    d.e.style.width = "max-content";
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
    const box = carry(root, e, !cue);
    return { e, box, face, tip, up: true, tipUp: true, lineUp: true, num, lbl, label: null, readTag: null, color: null, w: 0, h: 0, x: NaN, y: NaN, t: NaN, line: null, seen: 0 };
  }

  function setColor(d, c) {
    if (d.color === c) return;
    d.color = c;
    if (c) d.e.style.setProperty("--c", c);
    else d.e.style.removeProperty("--c");
    d.e.toggleAttribute("data-dark", darkInk(c));
  }

  // A chip handed off to a new place fades in there, and a trace of it fades
  // out where it was, unless another chip has taken that place.
  function handOff(d, it, cls) {
    if (!d.face.animate || (still && still.matches) || it.tucked) return;
    if (d.fade) d.fade.cancel();
    d.fade = d.face.animate(HOP_IN, { duration: HOP_MS, easing: "ease-out" });
    for (let i = 0; i < drawn.length; i++) {
      const u = drawn[i];
      if (Math.abs(u.cx - d.cx) < (u.w + d.w) / 2 && Math.abs(u.cy - d.cy) < (u.h + d.h) / 2) return;
    }
    if (d.ghost) d.ghost.remove();
    const g = (d.ghost = el("span", `${cls} fp-tag-ghost`, d.face.cloneNode(true)));
    g.style.cssText = d.e.style.cssText;
    g.style.transform = d.box.style.transform;
    g.toggleAttribute("data-dark", d.e.hasAttribute("data-dark"));
    lines.append(g);
    const a = g.animate(GHOST_OUT, { duration: GHOST_MS, easing: "ease-in", fill: "forwards" });
    a.onfinish = a.oncancel = () => {
      g.remove();
      if (d.ghost === g) d.ghost = null;
    };
  }

  function place(d, it) {
    const k = B.k;
    const hop = it.hop || 0;
    if (hop > d.hop && d.seen === B.frame - 1 && d.up) handOff(d, it, d.was);
    d.hop = hop;
    d.was = d.e.className;
    d.cx = it.cx;
    d.cy = it.cy;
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
      d.box.style.transform = `translate(${x}px, ${y}px)${scaled}`;
    }
    show(d, true);
    d.seen = B.frame;
  }

  function point(d, it, tone) {
    leaderOf(it, B.k, lead, drawn);
    const t = lead.line || it.side ? null : Math.round(lead.tip / B.k);
    if (d.t !== t) {
      d.t = t;
      if (t === null) revealTip(d, false);
      else {
        revealTip(d, true);
        d.tip.style.transform = `translateX(${t}px)`;
      }
    }
    if (!lead.line || it.tucked) {
      if (d.line) revealLine(d, false);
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
    revealLine(d, true);
  }

  function hide(d) {
    if (!d.up) return;
    show(d, false);
    if (d.line) revealLine(d, false);
    if (d.ghost) {
      d.ghost.remove();
      d.ghost = null;
    }
  }

  function drawChip(d, it, cls) {
    if (d.label !== it.label || d.readTag !== it.readTag) {
      d.label = it.label;
      d.readTag = it.readTag;
      text(d.lbl, it.label);
      const numEl = d.num;
      text(numEl, it.readTag);
      if (numEl.hidden !== !it.readTag) numEl.hidden = !it.readTag;
      if (d.e.tagName === "BUTTON") d.e.setAttribute("aria-label", chipName(it.label, it.readTag));
    }
    setColor(d, it.color);
    klass(d.e, cls);
    place(d, it);
  }

  // The HUD's pieces, as the shared layout keeps them.
  function hudRects() {
    if (!layout) return avoid;
    const rects = layout.measure();
    if (layout.version !== version) {
      version = layout.version;
      avoid.length = 0;
      const panel = rects.has("choice-panel");
      for (const r of rects.values()) {
        // The scramble panel holds its moves.
        if (panel && r.name !== "choice-panel" && r.name.startsWith("choice-")) continue;
        avoid.push(r);
      }
    }
    return avoid;
  }

  function clear() {
    if (f.turn) f.turn.end();
    if (!live) return;
    live = false;
    for (const d of chips.values()) hide(d);
    for (const d of cues.values()) hide(d);
    for (const d of words.values()) hide(d);
    if (prompt) hide(prompt);
    B.of = null;
  }

  return {
    get board() { return B; },
    set board(b) { B = b; },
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
      f.avoid = hudRects();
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
      const items = (drawn = f.turn ? f.turn.draw(B, endFrame(B), each) : endFrame(B));
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.kind === "chip") {
          const map = it.cue ? cues : chips;
          let d = map.get(it.id);
          if (!d) map.set(it.id, (d = chipTag(it.id, it.cue)));
          if (it.cue) {
            if (d.cls !== it.cls) {
              d.cls = it.cls;
              d.cueCls = it.cls.replace("fp-target", "fp-cue");
            }
            drawChip(d, it, d.cueCls);
            if (f.turn) f.turn.drew(it, d);
            revealTip(d, false);
            continue;
          }
          drawChip(d, it, it.cls);
          point(d, it, it.on || it.hold ? "fp-tag-line on" : it.far ? "fp-tag-line far" : "fp-tag-line");
          if (f.turn) f.turn.drew(it, d);
          else if (!it.tucked) each(it, d.e);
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
      const p = f.turn ? f.turn.prompt : B.prompt;
      if (p) {
        const d = promptTag();
        if (holdRec !== f.hold) {
          holdRec = f.hold;
          holdAt = Number.isFinite(f.hold.began) ? f.hold.began : f.now;
          // The press carries the wait the player's setting gave it.
          holdFor = f.hold.wait > 0 ? f.hold.wait : f.touch ? thumbHold : hold;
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
