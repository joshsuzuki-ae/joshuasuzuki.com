// What the tags over players say, how big they are and which of them show
// this frame. No DOM here, so it runs under Node; tags.js draws it.
import { readColor } from "../../../js/render/read-colors.js";
import { angleDiff, checkdownBack, eligible, inVisionCone } from "../view.js";
import { besideTag, createTagLayout, edgeOf, layoutTags, resetTagLayout, steady, DIM, EDGE, LAYOUT } from "./tags-layout.js";
import { passes } from "./tags-touch.js";
import { isShovel } from "./result-facts.js";

// Sizes in unscaled pixels. A chip is a cell for the read number and a cell
// for the letter; at an edge a chevron joins them.
export const SIZES = Object.freeze({
  helmet: { h: 28, num: 22, lbl: 28, wide: 36, chev: 16, lift: 12, gap: 8, edgeGap: 8, margin: 14, word: 24 },
  sky: { h: 22, num: 18, lbl: 22, wide: 30, chev: 14, lift: 9, gap: 6, edgeGap: 6, margin: 12, word: 22 },
  thumb: { h: 32, num: 24, lbl: 30, wide: 38, chev: 16, lift: 12, gap: 12, edgeGap: 12, margin: 10, word: 26 },
  thumbSky: { h: 26, num: 20, lbl: 26, wide: 32, chev: 16, lift: 10, gap: 12, edgeGap: 12, margin: 10, word: 24 },
});

export const sizeFor = (sky, touch) => (touch ? (sky ? SIZES.thumbSky : SIZES.thumb) : sky ? SIZES.sky : SIZES.helmet);
export const sizeName = (sky, touch) => (touch ? (sky ? "thumb-sky" : "thumb") : sky ? "film" : "eyes");

// Tags grow with the HUD, and a little less than it on a short window.
export function tagScale(hudScale, w, h, touch) {
  if (touch) return 1;
  if (hudScale > 1) return hudScale;
  return h < 560 || w < 900 ? 0.9 : 1;
}

export function labelWidth(z, label) {
  const n = String(label).length;
  return n <= 1 ? z.lbl : z.wide + (n - 2) * Math.round(z.lbl * 0.36);
}

export function chipWidth(z, label, readTag, edge) {
  const w = (readTag ? z.num : 0) + labelWidth(z, label) + (edge ? z.chev : 0);
  return z === SIZES.thumb || z === SIZES.thumbSky ? Math.max(w, 40) : w;
}

// Whether dark ink reads better than light on a color.
export function darkInk(color) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color || "");
  if (!m) return false;
  const hex = m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1];
  const lin = (i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(0) + 0.7152 * lin(2) + 0.0722 * lin(4) > 0.36;
}

const nameOf = (p) => String((p && (p.label || p.pos)) || "?").toUpperCase();

// Everyone he can throw to, in the order their tags take precedence: the
// reads, the checkdown, then the rest.
const entries = [];
export function roster(s, out = []) {
  out.length = 0;
  const add = (p, readTag, color) => {
    for (let i = 0; i < out.length; i++) if (out[i].id === p.id) return;
    const e = entries[out.length] || (entries[out.length] = { id: "", label: "", readTag: "", color: "" });
    e.id = p.id;
    e.label = nameOf(p);
    e.readTag = readTag;
    e.color = color;
    out.push(e);
  };
  for (const r of s.reads || []) {
    const p = s.byId[r.id];
    if (p && eligible(s, p)) add(p, Number.isFinite(r.n) ? String(r.n) : "", readColor(r.n));
  }
  const back = checkdownBack(s);
  if (back && eligible(s, back)) add(back, "C", "");
  for (const p of s.offense) if (eligible(s, p)) add(p, "", "");
  return out;
}

export function chipName(label, readTag) {
  const who = readTag === "C" ? `${label}, checkdown` : readTag ? `${label}, read ${readTag}` : label;
  return `Throw to ${who} (press for a bullet, hold for a lob)`;
}

// The men marked before the throw: the Mike at the line and the defender an
// option reads.
export function lineMarks(s, huddle, out = []) {
  out.length = 0;
  if (s.phase === "presnap" && !huddle) {
    const key = (s.drop.rpo || s.drop.option) && s.conflictId;
    if (s.mikeId) out.push({ id: s.mikeId, kind: "mike", text: key && s.conflictId === s.mikeId ? "MIKE · READ" : "MIKE" });
    if (key && s.conflictId !== s.mikeId) out.push({ id: s.conflictId, kind: "key", text: "READ" });
  } else if (s.phase === "live" && s.conflictId && s.ball.state === "held" && !s.tackle) out.push({ id: s.conflictId, kind: "key", text: "READ" });
  return out;
}

export const throwWord = (kind, shovel = false) => (shovel ? "SHOVEL" : kind === "lob" ? "LOB" : "BULLET");

// The prompt beside a held chip: what letting go now throws, and the lob
// that holding on charges.
export function holdWords(lob) {
  if (lob) return { kind: "lob", word: "LOB", next: "LET GO" };
  return { kind: "bullet", word: "BULLET", next: "LOB" };
}

// The same beside the shovel man, whom either press flips it to.
export const shovelWords = (lob) => ({ kind: lob ? "lob" : "bullet", word: "SHOVEL", next: "LET GO" });

// The throw just made, while it is worth showing. A press the engine turned
// down shows nothing.
export function thrown(s, pill, now) {
  if (!pill) return null;
  const q = s.phase === "live" ? s.throwQueue : null;
  if (q) return q.id ? { id: q.id, kind: q.id === pill.id ? pill.kind : q.throwType === "lob" ? "lob" : "bullet" } : null;
  if (s.phase !== "air" || !(now < pill.until)) return null;
  const t = s.throwInfo;
  if (t && (t.throwaway || (t.targetId && t.targetId !== pill.id))) return null;
  return { id: pill.id, kind: pill.kind === "lob" ? "lob" : "bullet" };
}

// A guess at the width of a word tag, for when it can't be measured.
export function guessWidth(kind, text, z) {
  const per = kind === "thrown" ? z.h * 0.3 : z.word * 0.33;
  if (kind === "thrown") return Math.ceil(text.length * per + z.h * 1.5);
  return Math.ceil(text.length * per + z.word * (kind === "tele" ? 1.5 : 0.8));
}

export function chipClass({ sky, on, side, far, hold, lob, tucked, readTag }) {
  let c = "fp-mark fp-target fp-tag";
  if (sky) c += " sky";
  if (on) c += " on";
  if (side) c += side < 0 ? " edge left" : " edge right";
  else if (far) c += " far";
  if (hold) c += lob ? " holding lob" : " holding";
  else if (tucked) c += " tucked";
  if (readTag === "C") c += " check";
  else if (!readTag) c += " plain";
  return c;
}

// The first other tag a line from x0, y0 to x1, y1 runs behind.
function behind(it, others, x0, y0, x1, y1, m) {
  for (let i = 0; i < others.length; i++) {
    const u = others[i];
    if (u !== it && !u.tucked && passes(x0, y0, x1, y1, u.cx, u.cy, u.w / 2 + m, u.h / 2 + m)) return u;
  }
  return null;
}

// How far along a line (0 to 1) it first meets another tag.
function reachOf(it, others, x0, y0, x1, y1, m) {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 7; i++) {
    const t = (lo + hi) / 2;
    if (behind(it, others, x0, y0, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, m)) hi = t;
    else lo = t;
  }
  return lo;
}

// How a tag points at its man. `tip` slides the pointer along the tag's
// underside; further off, `line` runs from the tag to the helmet. Given the
// `others` on screen the line leaves from wherever it has a clear run, or
// stops short of the tag in its way.
export function leaderOf(it, k, out = {}, others = null) {
  const hw = it.w / 2;
  const hh = it.h / 2;
  const dx = it.x - it.cx;
  const dy = it.y - (it.cy + hh);
  const reach = Math.max(0, hw - 9 * k);
  out.tip = dx < -reach ? -reach : dx > reach ? reach : dx;
  out.line = false;
  if (it.side) return out;
  const extra = dy - it.lift;
  const off = Math.abs(dx) - reach;
  if (extra <= 7 * k && off <= 5 * k && dy > 0) return out;
  // From the nearest point of the tag's edge, kept off its corners.
  const inset = 6 * k;
  let sx = it.cx + Math.max(-hw + inset, Math.min(hw - inset, dx));
  let sy = it.cy + hh;
  if (it.y < it.cy - hh) sy = it.cy - hh;
  else if (it.y <= it.cy + hh + 2 * k) {
    sx = it.cx + (dx < 0 ? -hw : hw);
    sy = it.cy;
  }
  const ex = it.x;
  const ey = it.y - (sy === it.cy + hh ? 3 * k : 0);
  let len = Math.hypot(ex - sx, ey - sy);
  if (len < 6 * k) return out;
  if (others && behind(it, others, sx, sy, ex, ey, 0)) {
    const m = 2 * k;
    let found = false;
    for (let i = 0; i < 5 && !found; i++) {
      const x = i === 0 ? it.cx : it.cx + (i % 2 ? -1 : 1) * (i < 3 ? hw - inset : hw);
      const y = i < 3 ? it.cy + (it.y < it.cy ? -hh : hh) : it.cy;
      if (behind(it, others, x, y, ex, ey, m)) continue;
      sx = x;
      sy = y;
      found = true;
    }
    len = Math.hypot(ex - sx, ey - sy);
    if (!found) {
      len *= reachOf(it, others, sx, sy, ex, ey, m);
      if (len < 8 * k) return out;
    }
  }
  out.line = true;
  out.x = sx;
  out.y = sy;
  out.len = len;
  out.angle = Math.atan2(ey - sy, ex - sx);
  return out;
}

// The part of the picture tags may use.
export function boundsFor(w, h, z, k, clear, sky, touch, out = {}) {
  const m = z.margin * k;
  const l = clear ? clear.left || 0 : 0;
  const r = clear ? clear.right || 0 : 0;
  // On a phone the notch and the home bar are outside what the top strip spans.
  out.left = touch ? Math.max(m, l) : m;
  out.right = w - (touch ? Math.max(m, r) : m);
  out.top = touch ? Math.max(m, Math.min(h * 0.3, (clear ? clear.top : 0) + 8)) : m;
  // Low in the helmet is the facemask and his own hands.
  const low = sky ? m : touch ? Math.max(64, (clear ? clear.bottom : 0) + 10) : Math.max(m, Math.min(h * 0.12, 110 * k));
  out.bottom = Math.max(out.top + z.h * k * 2, h - low);
  return out;
}

export const TUCK_FADE = 0.3; // seconds a tucked tag takes to go

export function createBoard() {
  return { L: createTagLayout(), men: new Map(), rows: [new Map(), new Map()], items: [], box: {}, opts: {}, list: [], marks: [], of: null, key: "", at: -1, dt: 0, k: 1, z: SIZES.helmet, prompt: null, promptWas: -1, promptOf: null, tuckAt: -1, frame: 0, f: null, shot: null };
}

function manFor(B, id) {
  let m = B.men.get(id);
  if (!m) {
    m = { id, kind: "chip", label: "", readTag: "", color: "", text: "", x: 0, y: 0, w: 0, h: 0, lift: 0, side: 0, held: 1, hold: false, lob: false, on: false, far: false, dim: {}, tucked: false, glide: false, row: 0, near: 0, cross: 0, enter: 0, cue: false, seen: -9, cx: 0, cy: 0, gx: 0, gy: 0, pt: null, at: null, word: "", cls: "" };
    B.men.set(id, m);
  }
  return m;
}

// Start a frame. f: { s, players, screen, cam, w, h, now, sky, touch, scale,
// clear, avoid, aim, hold, pill, canPass, huddle, tele, measure }.
export function beginFrame(B, f) {
  const key = `${f.sky ? 1 : 0}${f.touch ? 1 : 0}|${f.w}|${f.h}|${f.tele ? 1 : 0}`;
  const of = f.of || f.s;
  if (B.of !== of || B.key !== key) {
    resetTagLayout(B.L);
    B.men.clear();
    B.rows[0].clear();
    B.rows[1].clear();
    B.of = of;
    B.key = key;
    B.at = -1;
    B.tuckAt = -1;
    B.promptWas = -1;
  }
  B.dt = B.at < 0 ? Infinity : Math.max(0, (f.now - B.at) / 1000);
  B.at = f.now;
  B.frame++;
  B.f = f;
  B.z = sizeFor(f.sky, f.touch);
  B.k = tagScale(f.scale || 1, f.w, f.h, f.touch);
  B.items.length = 0;
  B.prompt = null;
  boundsFor(f.w, f.h, B.z, B.k, f.clear, f.sky, f.touch, B.box);
  return B;
}

const stepOf = (B) => (B.dt > LAYOUT.cut ? 0 : B.dt);

// The top of a man's helmet on screen.
export function crownOf(B, id) {
  const at = B.f.players.get(id);
  return at && at.head ? B.f.screen(at.head[0], at.head[1], at.head[2]) : null;
}

function sideFor(B, m, at, pt, seen) {
  const f = B.f;
  if (f.sky) return 0;
  const dx = at.head[0] - f.cam.x;
  const dy = at.head[1] - f.cam.y;
  const off = angleDiff(f.cam.yaw, Math.atan2(dy, dx));
  m.near = Math.abs(off);
  const known = m.seen === B.frame - 1;
  // A thumb's chip waits at the edge until its man is properly in view.
  const inset = f.touch ? Math.max(0, (f.clear ? f.clear.left : 0) - 6) + 15 : 0;
  let verdict = seen;
  if (f.touch) verdict = undefined;
  else if (verdict === undefined) verdict = inVisionCone(f.cam.yaw, f.cam.x, f.cam.y, at.head[0], at.head[1], pt, f.w, f.h);
  let side = edgeOf(known ? m.side : 0, known ? m.held : 1, pt, off, f.w, f.h, verdict, inset, !f.touch);
  if (!(known && m.side && !side)) m.enter = 0;
  if (known && m.side && side !== m.side) {
    if (side) {
      // Over to the other edge only once he has stayed on that side.
      m.cross += stepOf(B);
      if (m.cross < EDGE.cross) side = m.side;
      else m.cross = 0;
    } else {
      m.cross = 0;
      const far = Math.hypot(dx, dy);
      if (far < EDGE.close) side = m.side;
      else if (!f.touch && far < EDGE.near && pt && Math.min(pt.x, f.w - pt.x) < EDGE.deep * B.k) {
        m.enter += stepOf(B);
        if (m.enter < EDGE.enter) side = m.side;
      }
    }
  } else m.cross = 0;
  // A chip under a thumb stays where the thumb is.
  if (known && f.touch && f.hold && f.hold.id === m.id) side = m.side;
  m.held = known && side === m.side ? m.held + Math.min(B.dt, 1) : 0;
  return side;
}

// Whether chips are up this frame.
export function chipsUp(B) {
  const f = B.f;
  const s = f.s;
  B.shot = thrown(s, f.pill, f.now);
  if (!f.canPass || B.shot) return false;
  if (s.tucked) {
    if (B.tuckAt < 0) B.tuckAt = f.now;
    return f.now - B.tuckAt < TUCK_FADE * 1000 || !!f.hold;
  }
  B.tuckAt = -1;
  return true;
}

// One receiver. Returns his tag, or null when there is none to draw.
export function addChip(B, r, at, pt, seen, hidden) {
  const f = B.f;
  if (!at) return null;
  const tucked = !!f.s.tucked;
  const hold = !!(f.hold && f.hold.id === r.id);
  if (tucked && !hold && f.now - B.tuckAt >= TUCK_FADE * 1000) return null;
  if (f.sky && !pt) return null;
  const m = manFor(B, r.id);
  const known = m.seen === B.frame - 1;
  const side = sideFor(B, m, at, pt, seen);
  if (!known || side) m.dim.v = undefined;
  // While one is held, letting go throws to him whatever the eyes are on.
  const on = (f.hold ? hold : r.id === f.aim) && !tucked;
  // Looking at a man brings his tag up, through the same steadying.
  const far = !side && steady(m.dim, hidden && !on && !hold, stepOf(B), DIM.on, on || hold ? 0.1 : DIM.off);
  const z = B.z;
  const k = B.k;
  m.kind = "chip";
  if (side && !f.touch) {
    // Each man keeps the row he first had on that side for the whole play.
    const rows = B.rows[side < 0 ? 0 : 1];
    let row = rows.get(r.id);
    if (row === undefined) rows.set(r.id, (row = rows.size));
    m.row = row;
  }
  m.label = r.label;
  m.readTag = r.readTag;
  m.color = r.color;
  m.side = side;
  m.seen = B.frame;
  m.x = pt ? pt.x : 0;
  m.y = pt ? pt.y : 0;
  m.w = chipWidth(z, r.label, r.readTag, !!side) * k;
  m.h = z.h * k;
  m.lift = z.lift * k;
  m.hold = hold;
  m.lob = hold && !!f.hold.lob;
  m.on = on;
  m.far = far;
  m.tucked = tucked && !hold;
  m.cue = !!side && !f.touch;
  m.glide = !!f.touch;
  m.pt = pt;
  m.at = at;
  m.sky = !!f.sky;
  m.cls = chipClass(m);
  B.items.push(m);
  return m;
}

function addWord(B, id, kind, cls, text, color, x, y, label = "", word = "", side = 0) {
  const f = B.f;
  const z = B.z;
  const k = B.k;
  const m = manFor(B, id);
  const h = kind === "thrown" ? z.h : z.word;
  if (m.kind !== kind || m.text !== text || m.cls !== cls || !m.uw) {
    const all = kind === "thrown" ? `${label} ${word}` : text;
    m.uw = (f.measure && f.measure(m, kind, cls, all, label, word)) || guessWidth(kind, all, z);
  }
  m.kind = kind;
  m.cls = cls;
  m.text = text;
  m.label = label;
  m.word = word;
  m.color = color || "";
  m.side = side;
  m.seen = B.frame;
  m.x = x;
  m.y = y;
  m.w = m.uw * k;
  m.h = h * k;
  m.lift = z.lift * k;
  m.hold = m.lob = m.on = m.far = m.tucked = m.cue = false;
  m.glide = !!f.touch || kind === "thrown";
  B.items.push(m);
  return m;
}

// The throw just made takes the place of its man's chip.
export function addThrown(B) {
  const f = B.f;
  const t = B.shot;
  if (!t) return null;
  const at = f.players.get(t.id);
  const p = f.s.byId[t.id];
  if (!at || !at.head || !p) return null;
  const pt = f.screen(at.head[0], at.head[1], at.head[2]);
  if (f.sky && !pt) return null;
  const m = manFor(B, t.id);
  const side = sideFor(B, m, at, pt);
  const label = nameOf(p);
  const word = throwWord(t.kind, isShovel(f.s, t.id));
  const cls = `fp-mark fp-pill fp-tag ${t.kind}${side ? (side < 0 ? " edge left" : " edge right") : ""}`;
  return addWord(B, t.id, "thrown", cls, `${label} ${word}`, "", pt ? pt.x : 0, pt ? pt.y : 0, label, word, side);
}

export function addLineMarks(B) {
  const f = B.f;
  for (const l of lineMarks(f.s, f.huddle, B.marks)) {
    const pt = crownOf(B, l.id);
    // Off the picture there is nobody to point at.
    if (!pt || pt.x < -20 || pt.x > f.w + 20 || pt.y < -40 || pt.y > f.h + 40) continue;
    addWord(B, `line:${l.kind}`, l.kind, `fp-mark ${l.kind} fp-tag`, l.text, "", pt.x, pt.y);
  }
}

export function addTele(B, cls) {
  const f = B.f;
  for (let i = 0; i < f.tele.length; i++) {
    const t = f.tele[i];
    if (!t || !t.label) continue;
    const pt = f.screen(t.x, t.y, t.label === "ball" ? 0.55 : 2.1);
    // The tape's labels stay in the picture, held at its edge.
    if (!pt) continue;
    addWord(B, `tele:${i}`, "tele", `${cls} fp-tag`, String(t.label), t.color || "", pt.x, pt.y);
  }
}

export function endFrame(B) {
  const f = B.f;
  const z = B.z;
  const k = B.k;
  const o = B.opts;
  o.scale = k;
  o.gap = z.gap;
  o.edgeGap = z.edgeGap;
  o.sticky = !!f.touch;
  o.above = true;
  o.rows = f.touch ? 0 : Math.max(5, B.rows[0].size, B.rows[1].size);
  if (!f.sky) {
    // Level with a man far downfield, whose helmet is about as high as his own eyes.
    const far = f.screen(f.cam.x + Math.cos(f.cam.yaw) * 30, f.cam.y + Math.sin(f.cam.yaw) * 30, f.cam.z);
    const level = (far ? far.y : f.h / 2) - (z.lift + z.h / 2) * k;
    // Cues wait in the open above the row the tags are in. A thumb's chips
    // stack up from that row on a wide screen, so they have a short way in
    // and out; tags-touch.js raises them on an upright one.
    o.level = f.touch ? level : level - (z.h + z.gap) * 2.6 * k;
  } else o.level = f.h / 2;
  layoutTags(B.L, B.items, B.box, f.avoid, B.dt, o);
  const held = f.hold && B.items.find((m) => m.kind === "chip" && m.hold);
  if (held) {
    const words = isShovel(f.s, held.id) ? shovelWords(held.lob) : holdWords(held.lob);
    const cls = `fp-mark fp-pill fp-tag hold ${words.kind}`;
    const text = `${words.word} ${words.next}`;
    const w = ((f.measure && f.measure(null, "hold", cls, text, words.word, words.next)) || guessWidth("thrown", text, z)) * k;
    const h = z.word * k;
    if (B.promptOf !== held.id) B.promptWas = -1;
    B.promptOf = held.id;
    const p = besideTag(B.L, held, w, h, B.box, (z.gap + 2) * k, B.promptWas);
    B.promptWas = p.i;
    B.prompt = { kind: "hold", cls, text, label: words.word, word: words.next, w, h, cx: p.x, cy: p.y, lob: held.lob };
  } else {
    B.promptOf = null;
    B.promptWas = -1;
  }
  return B.items;
}
