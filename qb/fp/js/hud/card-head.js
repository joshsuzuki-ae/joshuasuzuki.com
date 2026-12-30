// How the play card's head shares its width between the play's name, its
// tags and its buttons. Pure: the view hands in widths read off the page,
// and without them the widths come from the display face's own advances.

// Advance of each capital in hundredths of an em, Barlow Condensed 800.
const ADVANCE = {};
for (const [chars, list] of [
  ["ABCDEFGHIJKLMNOPQRSTUVWXYZ", "51 48 47 48 44 43 47 48 24 46 51 44 56 52 48 47 47 48 45 49 48 51 71 49 49 42"],
  ["0123456789 -()/&'.+#:,", "46 29 45 45 51 45 45 42 45 45 20 34 34 34 44 62 19 24 44 63 30 22"],
]) {
  const a = list.split(" ").map(Number);
  [...chars].forEach((c, i) => (ADVANCE[c] = a[i]));
}
const WEIGHT = { 800: 1, 700: 0.98, 600: 0.96 };

// Width in pixels of `text` set in capitals. `track` is letter spacing in em.
export function textWidth(text, px, track = 0, weight = 800) {
  let em = 0;
  for (const c of String(text).toUpperCase()) em += ((ADVANCE[c] ?? 52) / 100) * (WEIGHT[weight] || 1) + track;
  return em * px;
}

const TAG_WORDS = { "Max protect": "Max pro", Cut: "Radio cut" };
export const tagWord = (t, expanded) => (expanded && t !== "Cut" ? t : TAG_WORDS[t] || t);

// The tags a card wears, in order.
export const cardTags = (diagram) => (diagram.words.some((tk) => tk.kind === "cut") ? [...diagram.tags, "Cut"] : diagram.tags);

// What the head shows before any fitting. `W` is the diagram's width and
// `width` the head's.
export function headSpec(diagram, { W, width = W, expanded = false, hear = true, zoom = true }) {
  const tags = cardTags(diagram);
  const len = tags.join("").length;
  const long = diagram.title.length + len * 0.8 > (W - 80) / 9;
  // The formation only where the whole of it fits beside the name.
  const roomy = width >= 440;
  const form = expanded && diagram.formation && diagram.title.length * 10 + diagram.formation.length * 7 + len * 7 + (roomy ? 180 : 100) < width;
  return { title: diagram.title, tags, width, expanded, hear, zoom, long, form: form ? diagram.formation : "", labeled: !!(hear && expanded && roomy) };
}

// The tag styles of hud-presnap-card.css: padding is both sides together.
export const TAG_STYLE = {
  row: { px: 12, track: 0.06, pad: 10, gap: 7 },
  stack: { px: 12, track: 0.04, pad: 8, gap: 4 },
  tight: { px: 12, track: 0.01, pad: 6, gap: 3 },
};
// Height of one row of tags under the head, and the padding beside them.
export const STRIP_ROW = 17;
const STRIP_PAD = 20;
const HEAD_PAD = 15;
const SLACK = 2;
const LEAST = 12;
// Space between the name and a tag kept beside it over the other tags.
export const BESIDE_GAP = 6;

export function tagsWidth(words, style, measure = textWidth, gap = style.gap) {
  if (!words.length) return 0;
  return words.reduce((n, w) => n + measure(w, style.px, style.track, 700) + style.pad, 0) + gap * (words.length - 1);
}

// The room the name and tags have in a head `width` wide.
export function headRoom({ width, touch = false, hear = true, zoom = true, labeled = false }, measure = textWidth) {
  const btn = touch ? 42 : 30;
  let used = HEAD_PAD;
  if (hear) used += 2 + (labeled ? Math.max(btn, 34 + measure("Hear call", 14, 0.05, 700) + (touch ? 0 : 28)) : btn);
  if (zoom) used += 2 + btn;
  return width - used;
}

// The size and spacing the name has on one line with its tags.
export const nameStyle = ({ expanded, long }) => ({ px: expanded ? 20 : long ? 15 : 18, track: long ? 0.01 : 0.02, gap: long ? 5 : 7 });

// The largest size up to `most` at which the name fits `room`.
function fitSize(title, room, most, measure) {
  const w = measure(title, most, 0.01, 800);
  return w <= room ? most : Math.floor(((most * room) / w) * 2) / 2;
}

// { mode, words, form, labeled, tight, size, beside, wrap, strip, plain }
//   row    name and tags on one line, as drawn when they fit
//   stack  the tags under the name, inside the same head (`beside` of them
//          stay next to the name when all of them won't fit under it)
//   strip  the tags on a row of their own under the head, `strip` px tall
// `seen` carries what the page measured: { fits, room, bare, width, measure }.
export function planHead(spec, { touch = false, seen = {} } = {}) {
  const { title, tags, width, expanded = false, form = "", labeled = false } = spec;
  const measure = seen.measure || textWidth;
  const words = tags.map((t) => tagWord(t, expanded));
  const plain = { mode: "row", plain: true, words, form, labeled, tight: false, size: 0, beside: 0, wrap: false, strip: 0 };
  if (!tags.length) return plain;
  const roomFor = (l) => (l ? seen.room : seen.bare) ?? headRoom({ ...spec, touch, labeled: l }, measure);
  const st = nameStyle(spec);
  const name = measure(title, st.px, st.track, 800);
  const formW = form ? measure(form, 14, 0.05, 600) + st.gap : 0;
  const rowFits = (ws, f, l, slack = 0) => name + f + st.gap + tagsWidth(ws, TAG_STYLE.row, measure, st.gap) <= roomFor(l) - slack;
  if (seen.fits ?? rowFits(words, formW, labeled)) return plain;

  const short = tags.map((t) => tagWord(t, false));
  // The large card gives up its extras before it rearranges.
  if (expanded) {
    for (const [ws, l] of [[words, labeled], [short, labeled], [words, false], [short, false]]) {
      if (rowFits(ws, 0, l, SLACK)) return { ...plain, plain: false, words: ws, form: "", labeled: l };
    }
  }
  const room = roomFor(false) - SLACK;
  const base = { ...plain, plain: false, form: "", labeled: false };
  const most = expanded ? (touch ? 18 : 16) : touch ? 17 : 15;
  const size = fitSize(title, room, most, measure);
  if (size >= LEAST) {
    for (const ws of expanded ? [words, short] : [words]) {
      if (tagsWidth(ws, TAG_STYLE.stack, measure) <= room) return { ...base, mode: "stack", words: ws, size };
    }
    if (tagsWidth(short, TAG_STYLE.tight, measure) <= room) return { ...base, mode: "stack", words: short, tight: true, size };
    for (const tight of [false, true]) {
      const style = tight ? TAG_STYLE.tight : TAG_STYLE.stack;
      for (let n = 1; n < short.length; n++) {
        if (tagsWidth(short.slice(n), style, measure) > room) continue;
        const px = fitSize(title, room - BESIDE_GAP - tagsWidth(short.slice(0, n), style, measure), most, measure);
        if (px >= 14) return { ...base, mode: "stack", words: short, tight, size: px, beside: n };
      }
    }
  }

  const across = (seen.width ?? width) - STRIP_PAD - SLACK;
  const tight = tagsWidth(short, TAG_STYLE.stack, measure) > across;
  const style = tight ? TAG_STYLE.tight : TAG_STYLE.stack;
  let rows = 1;
  let at = 0;
  for (const w of short) {
    const one = tagsWidth([w], style, measure);
    if (at && at + style.gap + one > across) {
      rows++;
      at = one;
    } else at += (at ? style.gap : 0) + one;
  }
  const alone = fitSize(title, room, expanded ? 20 : 18, measure);
  const wrap = alone < LEAST;
  return { ...base, mode: "strip", words: short, tight, size: wrap ? (touch ? 15 : 14) : alone, wrap, strip: rows * STRIP_ROW };
}
