// The playbook picker: a card for each book on one side, the picked book's
// identity, play diagram and call sheet on the other.
import { h, svg, icon, button, setLabel, wear, wearVars, over, chip, frame, scroller } from "./kit.js";
import { along, focusOn, reveal } from "./nav.js";
import { cue } from "./bridge.js";
import { books } from "./parts.js";
import { bookPlays, bookDiagram, bookRoutes, screenRulesFor, DIAGRAM, plural } from "./model.js";
import { behindLine } from "../hud/screen-path.js";
import { PLAYBOOKS, formationWord } from "../../../js/sim/playbooks.js";
import { CONCEPTS, FORMATIONS, MOTION_WORD, alignFormation } from "../../../js/sim/offense.js";
import { ROUTES, routeLabel } from "../../../js/sim/routes.js";
import { CENTER_X } from "../../../js/sim/field.js";

const pct = (v) => `${Math.round(v * 100)}%`;
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");

// ------------------------------------------------------------ what a book is

const TRAIT = {
  runCredibility: "Run sets up the pass",
  betterAnswer: "Hunt the bigger throw",
  personnelForcing: "Force the matchup",
  condensedSplits: "Tight splits",
  timingPurity: "Throw on time",
  rpo: "Run-pass options",
  windowDressing: "Same play, new look",
  shiftSystem: "Shifts before the snap",
  longFake: "Long fakes",
  trickPlay: "Trick plays",
};

const GROUP = { quick: "Quick game", dropback: "Dropback", pa: "Play action", screen: "Screens", rpo: "RPO", run: "Run game", trick: "Trick plays" };
const GROUP_SAY = { quick: "quick-game plays", dropback: "dropback passes", pa: "play action", screen: "screens", rpo: "RPOs", run: "runs", trick: "trick plays" };

// "Timing: less time…" under its own heading loses the word it repeats.
export function traitOf(key, text) {
  const title = TRAIT[key] || "";
  const m = /^([^:]{3,24}):\s+(.+)$/s.exec(text);
  if (!title) return m ? { title: m[1], text: cap(m[2]) } : { title: "", text };
  const repeats = m && (m[1].split(" ").length <= 3 || m[1].toLowerCase() === title.toLowerCase());
  return { title, text: repeats ? cap(m[2]) : text };
}

// The plays of a book in groups by type, the group of its first play first.
export function callSheet(plays) {
  const groups = [];
  for (const p of plays) {
    let g = groups.find((x) => x.type === p.type);
    if (!g) groups.push((g = { type: p.type, name: GROUP[p.type] || p.kind, plays: [] }));
    g.plays.push(p);
  }
  return groups;
}

const ofCard = (c) => bookPlays(c.id, c.pool);
const formOf = (p) => FORMATIONS[p.formations[0]] || {};
const count = (c, is) => ofCard(c).filter(is).length;
const underCenter = (p) => formOf(p).qb === "center";

// The personnel groups a book's plays line up in, the most used first.
export function personnelOf(id, pool = "daily") {
  const n = {};
  for (const p of bookPlays(id, pool)) {
    const code = formOf(p).personnel;
    if (code) n[code] = (n[code] || 0) + 1;
  }
  return Object.entries(n)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([code, plays]) => {
      const backs = +code[0];
      const ends = +code[1];
      const wide = Math.max(0, 5 - backs - ends);
      const brief = [plural(backs, "back"), ends ? plural(ends, "tight end") : "no tight end", plural(wide, "wideout")].join(", ");
      return { code, backs, ends, wide, brief, plays };
    });
}

const LEANS = {
  pa: ["Play action", "Plays with a run fake"],
  quick: ["Quick game", "Plays thrown on a short drop"],
  rpo: ["RPO", "Run or pass, read at the snap"],
  dropback: ["Dropback", "Longer-developing passes"],
};

// The kind of play a book leans toward: the one its own plays have most of.
// The Daily's longer lists are mostly dropback passes in every book, so
// they keep the kind that sets the book apart.
function leanOf(card) {
  const most = (list) => {
    const of = (type) => list.filter((p) => p.type === type).length;
    return Object.keys(LEANS).reduce((a, b) => (of(b) > of(a) ? b : a));
  };
  const kind = most(bookPlays(card.id, "book"));
  return count(card, (p) => p.type === kind) ? kind : most(ofCard(card));
}

// What a book's calls lean toward: where the quarterback usually stands and
// the kind of play it favors, both counted from its plays, and the rate
// the game rolls for motion. `like` measures this book on another's terms.
export function tendenciesOf(card, like = card) {
  const book = PLAYBOOKS[card.id];
  if (!book || !PLAYBOOKS[like.id]) return card.tendencies.map((t) => ({ ...t, say: "", unit: "pts" }));
  const all = ofCard(card).length || 1;
  const counted = ([label, say], is) => {
    const n = count(card, is);
    return { label, say, n, value: n / all, text: `${n} of ${all}`, unit: "plays" };
  };
  const under = count(like, underCenter) * 2 >= ofCard(like).length;
  const main = leanOf(like);
  const m = (book.tendencies && book.tendencies.motion) || 0;
  return [
    under ? counted(["Under center", "Plays from behind the center"], underCenter) : counted(["Shotgun", "Plays from a few yards back"], (p) => formOf(p).qb === "gun"),
    counted(LEANS[main], (p) => p.type === main),
    { label: "Motion", say: "Odds of pre-snap movement", value: m, text: pct(m), unit: "pts" },
  ];
}

// The one figure that sets each book furthest from the others, chosen so
// that no two books lead with the same figure.
export function signatures(cards) {
  const figs = [
    ["Under center", underCenter],
    ["In shotgun", (p) => !underCenter(p)],
    ["Play action", (p) => p.type === "pa"],
    ["Quick plays", (p) => p.type === "quick"],
    ["RPO plays", (p) => p.type === "rpo"],
    ["Tight splits", (p) => !!p.condensed],
    ["Pre-snap motion", null],
  ];
  const rate = (c) => (PLAYBOOKS[c.id] && PLAYBOOKS[c.id].tendencies && PLAYBOOKS[c.id].tendencies.motion) || 0;
  const table = figs.map(([, is]) => {
    const vals = cards.map((c) => (is ? count(c, is) / (ofCard(c).length || 1) : rate(c)));
    const mean = vals.reduce((x, y) => x + y, 0) / (vals.length || 1);
    const top = Math.max(...vals);
    const only = vals.filter((v) => v > 0).length === 1 ? 1 : 0;
    return vals.map((v) => ({ v, score: v > 0 ? (v - mean) / Math.max(0.05, top - mean) + (v === top ? 0.6 : 0) + only : -9 }));
  });
  let best = { score: -Infinity, pick: [] };
  const seek = (i, used, pick, score) => {
    if (i === cards.length) {
      if (score > best.score) best = { score, pick: [...pick] };
      return;
    }
    if (used.size === figs.length) return seek(i + 1, used, [...pick, -1], score);
    figs.forEach((_, f) => {
      if (used.has(f)) return;
      used.add(f);
      seek(i + 1, used, [...pick, f], score + table[f][i].score);
      used.delete(f);
    });
  };
  seek(0, new Set(), [], 0);
  const out = {};
  cards.forEach((c, i) => {
    const f = best.pick[i];
    if (f < 0 || table[f][i].v <= 0) out[c.id] = { value: String(c.plays.length), label: "Plays" };
    else if (figs[f][1]) out[c.id] = { value: `${count(c, figs[f][1])} of ${ofCard(c).length}`, label: figs[f][0] };
    else out[c.id] = { value: pct(table[f][i].v), label: figs[f][0] };
  });
  return out;
}

// How each tendency of `book` differs from the installed book's.
export function compare(book, mine) {
  const theirs = mine && mine.id !== book.id ? tendenciesOf(mine, book) : [];
  return tendenciesOf(book).map((t) => {
    const was = theirs.find((o) => o.label === t.label);
    if (!was) return { ...t, was: null, wasText: "", delta: null, deltaText: "", deltaSay: "" };
    const d = t.unit === "plays" ? t.n - was.n : Math.round(t.value * 100) - Math.round(was.value * 100);
    const by = t.unit === "plays" ? plural(Math.abs(d), "play") : plural(Math.abs(d), "point");
    return { ...t, was: was.value, wasText: was.text, delta: d, deltaText: d === 0 ? "Same" : `${d > 0 ? "+" : "-"}${Math.abs(d)}`, deltaSay: d === 0 ? `same as ${mine.short}` : `${by} ${d > 0 ? "more" : "fewer"} than ${mine.short}` };
  });
}

// ------------------------------------------------------------ one play

// The drawing's frame, in tenths of a yard. The middle of the field is drawn
// a little wider than life so that every man has room for his letter.
export const FIELD = { w: 600, top: 24.4, low: 11.2, r: 15 };
const SY = 10;
// Behind the line of scrimmage the drawing is stretched a little deeper.
const deep = (y) => (y < 0 ? y * 1.2 : y);
const spread = (x) => Math.sign(x) * (Math.abs(x) + 3.4 * (1 - Math.exp(-Math.abs(x) / 5)));
const SX = (FIELD.w / 2 - 20) / spread(DIAGRAM.half);
const fx = (x) => FIELD.w / 2 + spread(x) * SX;
const fy = (y) => (FIELD.top - deep(y)) * SY;
FIELD.h = Math.round((FIELD.top + FIELD.low) * SY);

function apart(pts, gap, fixed = []) {
  for (let n = 0; n < 40; n++) {
    let moved = false;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      for (let j = 0; j < pts.length + fixed.length; j++) {
        if (j <= i) continue;
        const b = j < pts.length ? pts[j] : fixed[j - pts.length];
        const still = j >= pts.length;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        const need = still ? (b.gap || gap) : gap;
        if (d >= need) continue;
        if (d < 0.01) ((dx = 1), (dy = 0), (d = 1));
        const push = (need - d) / d;
        const ka = still ? 1 : 0.5;
        a.x -= dx * push * ka;
        a.y -= dy * push * ka;
        if (!still) ((b.x += dx * push * 0.5), (b.y += dy * push * 0.5));
        moved = true;
      }
    }
    if (!moved) break;
  }
  return pts;
}

const plays = new Map();
const sigKept = new Map();

// "a and b", "a, b and c".
export const listed = (xs) => (xs.length < 3 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

// Everything the diagram and its notes say about play `i` of a book.
export function playFacts(id, i, pool = "daily", rules = screenRulesFor()) {
  const k = `${pool}:${id}:${i}${rules ? ":rules" : ""}`;
  if (plays.has(k)) return plays.get(k);
  const book = PLAYBOOKS[id];
  const p = bookPlays(id, pool)[i];
  const form = p.formations[0];
  const c = CONCEPTS[p.concept] || {};
  const f = FORMATIONS[form] || {};
  let men = [];
  let roles = [];
  let routes = {};
  let outlet = null;
  try {
    men = bookDiagram(id, i, pool, rules);
    roles = alignFormation(form, 1, CENTER_X, 40, { condensed: !!p.condensed });
    ({ routes, outlet } = bookRoutes(p.concept, form));
  } catch (e) {
    console.warn(e);
  }
  const order = (c.reads || []).filter((r) => roles.some((m) => m.role === r) && routes[r] !== "block" && routes[r] !== "mesh" && !(ROUTES[routes[r]] || {}).block);
  if (outlet && !order.includes(outlet)) order.push(outlet);
  const isRun = p.type === "run";

  const drawn = men.map((m, n) => {
    const role = roles[n] ? roles[n].role : "";
    const read = order.indexOf(role) + 1;
    const key = routes[role];
    let kind = m.kind;
    if (kind === "run" && !isRun) kind = "option";
    else if (kind === "route" && !read) kind = "clear";
    let x = fx(m.x);
    let y = fy(m.y);
    if (m.role === "qb") y = Math.max(y, fy(-2.9));
    if (m.role === "skill") y = Math.max(y, fy(-1.8));
    return { label: m.label, role: m.role, kind, read, lead: isRun ? m.kind === "run" : read === 1, route: key ? routeLabel(key) : "", x, y, ox: fx(m.x), oy: fy(m.y), pts: m.route.map((q) => ({ x: fx(q.x), y: fy(q.y) })), ...(m.legal ? { legal: m.legal } : null) };
  });

  const skill = drawn.filter((m) => m.role === "skill");
  const qb = drawn.filter((m) => m.role === "qb").map((m) => ({ x: m.x, y: m.y, gap: FIELD.r + 11 }));
  const wall = [-2, -1, 0, 1, 2].map((n) => ({ x: FIELD.w / 2 + n * 14, y: fy(-0.8), gap: FIELD.r + 8 }));
  // Men bunched together keep their shape: the cluster opens up around its middle.
  const near = skill.filter((m) => Math.abs(m.x - FIELD.w / 2) > 60);
  const seen = new Set();
  for (const m of near) {
    if (seen.has(m)) continue;
    const set = [m];
    seen.add(m);
    for (let n = 0; n < set.length; n++) for (const o of near) if (!seen.has(o) && Math.hypot(o.x - set[n].x, o.y - set[n].y) < FIELD.r * 2 + 4) (seen.add(o), set.push(o));
    if (set.length < 2) continue;
    const cx = set.reduce((t, o) => t + o.x, 0) / set.length;
    const top = Math.min(...set.map((o) => o.y));
    let least = Infinity;
    for (const o of set) for (const q of set) if (o !== q) least = Math.min(least, Math.hypot(o.x - q.x, o.y - q.y));
    const k = Math.min(3, Math.max(1, (FIELD.r * 2 + 4) / Math.max(4, least)));
    for (const o of set) ((o.x = cx + (o.x - cx) * k), (o.y = top + (o.y - top) * Math.min(k, 2.2)));
  }
  apart(skill, FIELD.r * 2 + 3, [...qb, ...wall]);
  for (const m of skill) m.y = Math.min(FIELD.h - FIELD.r - 4, m.y);
  for (const m of skill) {
    if (m.pts.length < 2) continue;
    m.pts[0] = { x: m.x, y: m.y };
    if (m.kind === "block") {
      // A block is a short stem and a bar, the same for every man.
      const last = m.pts[m.pts.length - 1];
      const len = Math.max(FIELD.r + 16, Math.min(FIELD.r + 44, m.oy - last.y + FIELD.r));
      m.pts = [m.pts[0], { x: m.x, y: m.y - len }];
    } else if (m.kind === "run" || m.kind === "option") {
      // The carry goes round the quarterback, on the side of the hole.
      const end = m.pts[m.pts.length - 1];
      const q = qb[0] || { x: FIELD.w / 2, y: fy(-3) };
      const mesh = { x: Math.max(q.x + 26, m.x + 10), y: Math.min(q.y + 6, m.y - 12) };
      m.pts = [m.pts[0], mesh, { x: Math.max(end.x, mesh.x + 16), y: Math.min(end.y, fy(6)) }];
    } else if (m.legal) {
      const boxes = [...skill.filter((o) => o !== m).map((o) => ({ x: o.x, y: o.y, hw: FIELD.r, hh: FIELD.r })), { x: FIELD.w / 2, y: fy(-0.8), hw: 36, hh: 8 }, ...qb.map((q) => ({ x: q.x, y: q.y, hw: 12, hh: 12 }))];
      m.pts = behindLine(m.pts, { los: fy(0), air: 20, run: FIELD.r + 44, dip: m.legal === "bubble" ? 16 : 0, left: 24, right: FIELD.w - 24, bottom: FIELD.h - 16, boxes, room: 18, own: FIELD.r });
    } else {
      // A route shifted with its man eases back onto its own path.
      const dx = m.x - m.ox;
      if (Math.abs(dx) > 1) for (let n = 1; n < m.pts.length; n++) m.pts[n].x += dx * Math.max(0, 1 - Math.abs(m.pts[n].y - m.oy) / 160);
      // Drop bends that now sit inside the man or behind him.
      while (m.pts.length > 2 && Math.hypot(m.pts[1].x - m.x, m.pts[1].y - m.y) < FIELD.r + 6) m.pts.splice(1, 1);
    }
  }

  // Each read's number sits just past the end of its route.
  const marks = skill.filter((m) => m.read && m.pts.length > 1);
  const spots = marks.map((m) => {
    const b = m.pts[m.pts.length - 1];
    const a = m.pts[m.pts.length - 2];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    if (m.legal) return { m, x: b.x + Math.sign(b.x - a.x || 1) * 18, y: b.y };
    // A route that comes back toward the line takes its number above the break.
    if (b.y > a.y + 2) {
      const crest = m.pts.reduce((u, q) => (q.y < u.y ? q : u));
      return { m, x: crest.x, y: crest.y - 17 };
    }
    return { m, x: b.x + ((b.x - a.x) / len) * 16, y: b.y + ((b.y - a.y) / len) * 16 };
  });
  // The frame closes in on plays that keep to the middle of the field.
  let reach = 0;
  for (const m of skill) for (const q of [m, ...m.pts]) reach = Math.max(reach, Math.abs(q.x - FIELD.w / 2));
  const half = Math.min(FIELD.w / 2, Math.max(240, reach + 40));
  // ...and on plays that stay short of the deep field.
  let high = fy(0);
  let low = fy(0);
  for (const m of drawn) if (m.role !== "line") for (const q of [m, ...m.pts]) ((high = Math.min(high, q.y)), (low = Math.max(low, q.y)));
  const bottom = Math.min(FIELD.h, Math.max(fy(-8), low + FIELD.r + 14));
  const top = Math.max(0, Math.min(high - 40, bottom - half * 2 * 0.56));
  const left = FIELD.w / 2 - half;
  const right = FIELD.w / 2 + half;
  const keep = (s) => ((s.x = Math.max(left + 15, Math.min(right - 15, s.x))), (s.y = Math.max(top + 15, Math.min(bottom - 15, s.y))));
  for (let n = 0; n < 4; n++) {
    spots.forEach(keep);
    apart(spots, 29, skill.map((m) => ({ x: m.x, y: m.y, gap: FIELD.r + 15 })));
  }
  spots.forEach((s) => (keep(s), (s.m.mark = { x: s.x, y: s.m.legal ? Math.max(s.y, fy(0) + 15) : s.y })));

  const word = formationWord(id, form);
  const more = pool === "daily" || (book.mechanics && book.mechanics.includes("windowDressing")) ? p.formations.slice(1).map((x) => formationWord(id, x)) : [];
  const facts = {
    men: drawn,
    view: [n1(left), n1(top), n1(half * 2), n1(bottom - top)],
    reads: skill.filter((m) => m.read).sort((a, b) => a.read - b.read).map((m) => ({ n: m.read, label: m.label, route: m.route })),
    kinds: [...new Set(skill.filter((m) => !m.lead && m.kind).map((m) => m.kind))],
    run: isRun,
    carrier: (skill.find((m) => m.kind === "run" || m.kind === "option") || {}).label || "",
    // (Without a third receiver to the call side this play has no shallow crosser.)
    note: p.concept === "paCrossers" && !routes.f3 ? "The fake holds the linebackers and the deep cross opens behind them. Then the post, then the back underneath." : c.keyNote || "",
    beats: c.beats || "",
    watch: c.key ? cap(c.key) : "",
    formation: word,
    shape: f.name && !word.toLowerCase().includes(f.name.toLowerCase()) ? (f.name.length < 3 ? `${f.name} formation` : f.name) : "",
    personnel: f.personnel || "",
    more,
    tags: [p.motion ? `${MOTION_WORD[p.motion] || cap(p.motion)} motion` : "", p.condensed ? "Tight splits" : ""].filter(Boolean),
  };
  plays.set(k, facts);
  return facts;
}

// ------------------------------------------------------------ drawing

const n1 = (v) => Math.round(v * 10) / 10;
const line = (pts) => `M${pts.map((p) => `${n1(p.x)},${n1(p.y)}`).join("L")}`;
const text = (attrs, words) => svg("text", { "text-anchor": "middle", "dominant-baseline": "central", ...attrs }, document.createTextNode(words));

function fieldArt([left, top, width]) {
  const { w } = FIELD;
  const g = svg("g", { class: "pb-turf" });
  const x0 = -600;
  const x1 = w + 600;
  let bands = "";
  let yards = "";
  let hash = "";
  for (let y = -20; y < FIELD.top + 15; y += 5) {
    if (((y / 5) % 2 + 2) % 2 === 0) bands += `M${x0},${n1(fy(y + 5))}H${x1}V${n1(fy(y))}H${x0}Z`;
    if (y !== 0) yards += `M${x0},${n1(fy(y))}H${x1}`;
  }
  for (let y = -9; y <= FIELD.top; y++) {
    if (y % 5 === 0) continue;
    const yy = n1(fy(y));
    for (const x of [-3.08, 3.08]) hash += `M${n1(fx(x) - 4)},${yy}h8`;
  }
  g.append(svg("path", { class: "pb-band", d: bands }), svg("path", { class: "pb-hash", d: hash }), svg("path", { class: "pb-yard", d: yards }));
  for (const y of [10, 20]) if (fy(y) > top + 12) g.append(text({ class: "pb-num", x: n1(left + 32), y: n1(fy(y)) }, String(y)), text({ class: "pb-num", x: n1(left + width - 32), y: n1(fy(y)) }, String(y)));
  g.append(svg("path", { class: "pb-los", d: `M${x0},${n1(fy(0))}H${x1}` }));
  return g;
}

function routeArt(m) {
  const pts = m.pts;
  const b = pts[pts.length - 1];
  const a = pts[pts.length - 2];
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  const g = svg("g", { class: `pb-r pb-r-${m.kind}${m.lead ? " pb-lead" : ""}` });
  if (m.kind === "block") {
    g.append(svg("path", { d: `${line(pts)}M${n1(b.x - 8)},${n1(b.y)}h16` }));
    return g;
  }
  const k = Math.min(m.lead ? 16 : 13, len * 0.8);
  const s = k * 0.56;
  const nx = b.x - ux * k;
  const ny = b.y - uy * k;
  const body = line([...pts.slice(0, -1), { x: nx + ux * 3, y: ny + uy * 3 }]);
  if (m.lead) g.append(svg("path", { class: "pb-glow", d: body }));
  g.append(svg("path", { class: "pb-edge", d: body }), svg("path", { class: "pb-line", d: body }));
  g.append(svg("path", { class: "pb-tip", d: `M${n1(b.x)},${n1(b.y)}L${n1(nx - uy * s)},${n1(ny + ux * s)}L${n1(nx + uy * s)},${n1(ny - ux * s)}Z` }));
  return g;
}

const RANK = { block: 0, clear: 1, check: 2, option: 3, route: 4, run: 5 };

function playBoard(facts, name) {
  const el = svg("svg", { class: "pb-board", viewBox: facts.view.join(" "), role: "img", "aria-label": spokenPlay(facts, name) });
  el.append(fieldArt(facts.view));
  const skill = facts.men.filter((m) => m.role === "skill");
  const routes = skill.filter((m) => m.pts.length > 1).sort((a, b) => a.lead - b.lead || RANK[a.kind] - RANK[b.kind] || b.read - a.read);
  const layer = svg("g", { class: "pb-routes" });
  for (const m of routes) {
    const g = routeArt(m);
    g.style.setProperty("--pb-i", String(m.lead ? 0 : Math.min(4, m.read || 3)));
    layer.append(g);
  }
  el.append(layer);

  const front = svg("g", { class: "pb-front" });
  front.append(svg("path", { d: [-2, -1, 1, 2].map((n) => `M${FIELD.w / 2 + n * 14 - 5},${n1(fy(-0.8) - 5)}h10v10h-10Z`).join("") }));
  front.append(svg("rect", { class: "pb-center", x: FIELD.w / 2 - 5, y: n1(fy(-0.8) - 5), width: 10, height: 10 }));
  for (const m of facts.men) if (m.role === "qb") front.append(svg("circle", { class: "pb-qb", cx: n1(m.x), cy: n1(m.y), r: 7 }));
  el.append(front);

  for (const m of [...skill].sort((a, b) => a.lead - b.lead)) {
    const cls = `pb-man${m.lead ? " pb-lead" : m.read ? "" : " pb-off"}`;
    el.append(svg("g", { class: cls }, svg("circle", { cx: n1(m.x), cy: n1(m.y), r: FIELD.r }), text({ x: n1(m.x), y: n1(m.y + 0.5), class: m.label.length > 1 ? "pb-two" : null }, m.label)));
  }
  for (const m of skill) {
    if (!m.mark) continue;
    const g = svg("g", { class: `pb-mark${m.lead ? " pb-lead" : ""}` }, svg("circle", { cx: n1(m.mark.x), cy: n1(m.mark.y), r: 12 }), text({ x: n1(m.mark.x), y: n1(m.mark.y + 0.5) }, String(m.read)));
    g.style.setProperty("--pb-i", String(Math.min(4, m.read - 1)));
    el.append(g);
  }
  return el;
}

export function spokenPlay(facts, name) {
  if (facts.run) return `${name}: handoff to ${facts.carrier || "the back"}.`;
  return `${name}. Reads in order: ${facts.reads.map((r) => `${r.n}, ${r.label} on ${r.route.toLowerCase()}`).join("; ")}.`;
}

// A few strokes of a book's first play, for its card.
function sketch(facts) {
  const el = svg("svg", { class: "pb-sketch", viewBox: facts.view.join(" "), "aria-hidden": "true", preserveAspectRatio: "xMidYMid meet" });
  const skill = facts.men.filter((m) => m.role === "skill" && m.pts.length > 1 && m.kind !== "block");
  el.append(svg("path", { d: skill.filter((m) => !m.lead).map((m) => line(m.pts)).join("") || "M0,0" }));
  for (const m of skill) if (m.lead) el.append(svg("path", { class: "pb-lead", d: line(m.pts) }));
  el.append(svg("path", { class: "pb-dots", d: facts.men.filter((m) => m.role !== "line").map((m) => `M${n1(m.x)},${n1(m.y)}h0.1`).join("") }));
  return el;
}

const KEYS = { lead: "First read", carry: "Ball carrier", route: "Later read", check: "Checkdown", clear: "Other route", option: "Handoff option", block: "Block" };

function keyArt(kind) {
  const d = kind === "block" ? "M2,6H18M18,1.5V10.5" : "M2,6H20M16,2L21,6L16,10";
  return svg("svg", { class: `pb-key pb-r pb-r-${kind}`, viewBox: "0 0 24 12", "aria-hidden": "true" }, svg("path", { d }));
}

// ------------------------------------------------------------ the screen

// `pick(id)` takes the book. `saved(id)` is a word for a book with progress kept.
// `pool`: which of the book's lists of plays (model.js poolFor).
export function playbookScreen({ current, pick, back, kicker, pool = "daily", note = "", saved = () => "", info = null }) {
  const rules = screenRulesFor(info);
  const all = books(pool);
  const mine = all.find((b) => b.id === current) || null;
  let at = mine || all[0];
  let play = 0;
  let order = [];
  let calls = [];
  if (!sigKept.has(pool)) sigKept.set(pool, signatures(all));
  const sig = sigKept.get(pool);

  const rows = all.map((b, i) => {
    const kept = saved(b.id);
    const s = sig[b.id];
    return button(
      { cls: "qm-book pb-card", nav: `book-${b.id}`, sound: null, vars: { ...wearVars(b.look), "--pb-i": String(i) }, "data-book": b.id, onfocus: () => show(b), go: () => show(b, { sound: true }), ondblclick: () => take() },
      h("span", { class: "pb-card-bg", "aria-hidden": "true" }, b.plays.length ? sketch(playFacts(b.id, 0, pool, rules)) : null),
      h("span", { class: "pb-card-edge", "aria-hidden": "true" }),
      h("span", { class: "qm-book-words pb-card-words" }, h("b", { text: b.short }), h("small", {}, b.style, b.id === current ? h("span", { class: "qm-book-on pb-card-on", title: "Installed" }, icon("check"), h("span", { class: "qm-sr", text: ", installed" })) : null), kept ? h("em", { class: "pb-card-kept", text: kept }) : null),
      h("span", { class: "pb-card-sig" }, h("b", { text: s.value }), h("span", { text: s.label }))
    );
  });
  const list = h("div", { class: "qm-book-list pb-list", role: "group", "aria-label": "Playbooks", "data-nav-list": "y" }, rows);

  const head = h("div", { class: "pb-id" });
  const tends = h("section", { class: "pb-tends" });
  const art = h("div", { class: "qm-art pb-field" });
  const artName = h("b");
  const artKind = h("small");
  const artAt = h("span", { class: "qm-art-at" });
  const legend = h("ul", { class: "pb-legend", "aria-label": "Diagram key" });
  const reads = h("ol", { class: "pb-reads" });
  const coach = h("div", { class: "pb-coach" });
  const turn = (d) => {
    play = along(play, d, order.length, true);
    cue("tab");
    drawPlay();
  };
  const sheet = h("div", { class: "pb-sheet-list", role: "group", "aria-label": "Plays in this book", "data-nav-list": "y" });
  const sheetBox = scroller("pb-sheet-scroll", sheet);
  const sheetCount = h("span");
  const traits = h("section", { class: "pb-traits" });
  const crew = h("section", { class: "pb-crew" });
  const aboutBox = scroller("pb-about-scroll", h("div", { class: "pb-about" }, traits, crew));
  const use = button({ label: "", kind: "primary", nav: "use", sound: null, hint: "Enter", go: () => take() });
  const versus = h("div", { class: "pb-versus" });

  const stage = h(
    "div",
    { class: "pb-stage" },
    h(
      "div",
      { class: "qm-art-head pb-stage-head" },
      h("div", { "aria-live": "polite" }, artName, artKind),
      h("div", { class: "qm-art-turn" }, button({ cls: "qm-round", glyph: "back", sound: null, "aria-label": "Previous play", go: () => turn(-1) }), artAt, button({ cls: "qm-round", glyph: "next", sound: null, "aria-label": "Next play", go: () => turn(1) }))
    ),
    h("div", { class: "pb-pitch" }, art, legend),
    h("div", { class: "pb-notes" }, reads, coach)
  );
  const inner = h(
    "div",
    { class: "pb-in" },
    h("header", { class: "pb-hero" }, head, tends),
    h("section", { class: "pb-sheet" }, h("h3", { class: "pb-h" }, "Call sheet", sheetCount), sheetBox),
    stage,
    aboutBox
  );
  const box = scroller("qm-detail-scroll pb-scroll", inner);
  const detail = h("section", { class: "qm-detail pb-detail", "aria-label": "Playbook details" }, box, h("div", { class: "qm-detail-act" }, note ? h("p", { text: note }) : versus, use));

  function drawPlay() {
    const p = order[play];
    if (!p) return;
    const f = playFacts(at.id, p.i, pool, rules);
    artName.textContent = p.name;
    const form = f.shape ? `${p.formation} (${f.shape})` : p.formation;
    artKind.textContent = [p.kind, form, f.personnel ? `${f.personnel} personnel` : "", ...f.tags].filter(Boolean).join(" · ");
    artAt.textContent = `${play + 1}/${order.length}`;
    art.replaceChildren(playBoard(f, p.name));
    const keys = [f.run ? "carry" : "lead", ...["route", "check", "option", "clear", "block"].filter((k) => f.kinds.includes(k))];
    legend.replaceChildren(...keys.map((k) => h("li", {}, keyArt(k), KEYS[k])));
    reads.setAttribute("aria-label", f.run ? "Ball carrier" : "Read order");
    const items = f.reads.map((r) => h("li", { class: r.n === 1 ? "pb-lead" : null }, h("i", { text: String(r.n) }), h("b", { text: r.label }), h("span", { text: r.route })));
    if (f.carrier) items.push(h("li", { class: f.run ? "pb-lead" : "pb-opt" }, h("i", {}, icon("arrowRight")), h("b", { text: f.carrier }), h("span", { text: f.run ? "Handoff" : "or hand off" })));
    reads.replaceChildren(...items);
    coach.replaceChildren(
      ...[
        f.note ? h("p", { text: f.note }) : null,
        h("dl", {}, f.watch ? h("div", {}, h("dt", { text: "Watch" }), h("dd", { text: f.watch })) : null, f.beats ? h("div", {}, h("dt", { text: "Beats" }), h("dd", { text: f.beats })) : null, f.more.length ? h("div", {}, h("dt", { text: "Also from" }), h("dd", { text: f.more.join(", ") })) : null),
      ].filter(Boolean)
    );
    calls.forEach((b, i) => {
      b.setAttribute("aria-pressed", String(i === play));
      b.toggleAttribute("data-kept", i === play);
    });
    // Keep the chosen call in view inside its own list, leaving the page be.
    const on = sheetBox.isConnected ? calls[play] : null;
    if (on && sheetBox.scrollWidth > sheetBox.clientWidth + 1) {
      const a = on.getBoundingClientRect();
      const o = sheetBox.getBoundingClientRect();
      if (a.left < o.left + 12) sheetBox.scrollLeft -= o.left + 12 - a.left;
      else if (a.right > o.right - 12) sheetBox.scrollLeft += a.right - o.right + 12;
    }
    if (on && sheetBox.scrollHeight > sheetBox.clientHeight + 1) {
      const a = on.getBoundingClientRect();
      const o = sheetBox.getBoundingClientRect();
      if (a.top < o.top + 24) sheetBox.scrollTop -= o.top + 24 - a.top;
      else if (a.bottom > o.bottom - 16) sheetBox.scrollTop += a.bottom - o.bottom + 16;
    }
  }

  function showField() {
    const a = art.getBoundingClientRect();
    const o = box.getBoundingClientRect();
    if (a.top >= o.top - 1 && a.bottom <= o.bottom + 1) return;
    const top = box.scrollTop + stage.firstChild.getBoundingClientRect().top - o.top - 8;
    box.scrollTo({ top, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }

  function show(b, { sound = false } = {}) {
    if (b === at && head.firstChild) return;
    if (sound) cue("select");
    at = b;
    play = 0;
    const src = PLAYBOOKS[b.id] || {};
    for (const r of rows) r.setAttribute("aria-current", String(r.dataset.book === b.id));
    wear(detail, b.look);
    head.replaceChildren(
      h("div", { class: "qm-kicker" }, over(b.style), b.id === current ? chip("Installed", "good") : null, saved(b.id) ? chip(saved(b.id)) : null),
      h("h2", { class: "qm-title", text: b.name }),
      h("p", { class: "qm-prose", text: b.say })
    );

    const cmp = compare(b, mine);
    const other = mine && mine.id !== b.id;
    const bar = (v) => `${Math.round(Math.min(1, v) * 100)}%`;
    tends.replaceChildren(
      h("h3", { class: "pb-h" }, "Tendencies", other ? h("span", { class: "pb-vs" }, h("i", { "aria-hidden": "true" }), `Compared with ${mine.short}`) : null),
      h(
        "dl",
        {},
        cmp.map((t) =>
          h(
            "div",
            { vars: { "--v": bar(t.value), "--was": t.was === null ? "0%" : bar(t.was) } },
            h("dt", {}, h("b", { text: t.label }), h("small", { text: t.say })),
            h("dd", { class: "pb-fig" }, t.text, t.delta === null ? null : h("em", { "data-dir": t.delta > 0 ? "up" : t.delta < 0 ? "down" : "same", title: `${mine.short}: ${t.wasText}`, "aria-label": t.deltaSay }, t.deltaText)),
            h("dd", { class: "pb-bar", "aria-hidden": "true" }, h("span", {}, h("i")), t.was === null ? null : h("b"))
          )
        )
      )
    );

    const groups = callSheet(b.plays);
    order = groups.flatMap((g) => g.plays);
    calls = [];
    sheet.replaceChildren(
      ...groups.map((g) =>
        h(
          "div",
          { class: "pb-group", role: "group", "aria-label": g.name, vars: { "--pb-n": String(g.plays.length) } },
          h("h4", { text: g.name }),
          g.plays.map((p) => {
            const i = calls.length;
            const go = (ev) => {
              play = i;
              drawPlay();
              // A tap on a call far below the diagram brings the diagram back.
              if (ev && ev.detail) showField();
            };
            const el = button({ cls: "qm-play pb-call", sound: "tab", go }, h("b", { text: p.name }), h("small", { text: p.formation }));
            calls.push(el);
            return el;
          })
        )
      )
    );
    sheetCount.textContent = plural(order.length, "play");
    sheetBox.scrollTop = 0;
    sheetBox.scrollLeft = 0;

    const mech = src.mechanics || [];
    traits.replaceChildren(
      h("h3", { class: "pb-h", text: "What sets it apart" }),
      h("ul", {}, b.traits.map((t, i) => {
        const tr = traitOf(mech[i], t);
        return h("li", {}, tr.title ? h("b", { text: tr.title }) : null, h("span", { text: tr.text }));
      }))
    );
    const groupsOf = personnelOf(b.id, pool);
    const had = other ? personnelOf(mine.id, pool).map((g) => g.code) : [];
    crew.replaceChildren(
      h("h3", { class: "pb-h" }, "Personnel", h("span", { class: "pb-crew-key" }, [["rb", "Back"], ["te", "Tight end"], ["wr", "Wideout"]].map(([k, w]) => h("span", {}, h("i", { "data-p": k, "aria-hidden": "true" }), w)))),
      h(
        "ul",
        {},
        groupsOf.map((g) => {
          const fresh = other && !had.includes(g.code);
          const dots = [...Array(g.backs).fill("rb"), ...Array(g.ends).fill("te"), ...Array(g.wide).fill("wr")];
          return h("li", {}, h("b", { text: g.code }), h("span", { class: "pb-five", "aria-hidden": "true" }, dots.map((k) => h("i", { "data-p": k }))), h("span", { class: "pb-crew-say" }, g.brief, fresh ? h("em", { text: "New" }) : null), h("span", { class: "pb-share", text: plural(g.plays, "play") }));
        })
      )
    );

    drawPlay();
    const isMine = b.id === current;
    setLabel(use, isMine ? "Keep this playbook" : `Use ${b.short}`);
    if (!note) versus.replaceChildren(...summary(b, groups, cmp, other));
    box.scrollTop = 0;
    aboutBox.scrollTop = 0;
    requestAnimationFrame(() => (box.sync(), sheetBox.sync(), aboutBox.sync()));
  }

  // One line beside the button: what changes if this book is taken.
  function summary(b, groups, cmp, other) {
    if (!other) {
      const top = [...groups].sort((x, y) => y.plays.length - x.plays.length)[0];
      return top ? [h("span", { class: "pb-versus-k", text: "Core" }), h("span", { text: `${cap(GROUP_SAY[top.type] || top.name)}: ${top.plays.length} of its ${b.plays.length} plays` })] : [];
    }
    const gap = (t) => Math.abs(t.value - t.was);
    const big = cmp.filter((t) => t.delta).sort((x, y) => gap(y) - gap(x))[0];
    const had = new Set(mine.plays.map((p) => p.type));
    const adds = groups.filter((g) => !had.has(g.type)).map((g) => GROUP_SAY[g.type] || g.name.toLowerCase());
    const bits = [big ? `${big.label} goes from ${big.wasText} to ${big.text}${big.unit === "plays" ? " plays" : ""}` : "", adds.length ? `Adds ${listed(adds)}` : ""].filter(Boolean);
    return [h("span", { class: "pb-versus-k", text: `Vs ${mine.short}` }), h("span", { text: cap(bits.join(" · ")) || "Same tendencies" })];
  }

  function take() {
    cue(at.id === current ? "back" : "select");
    pick(at.id);
  }

  show(at);
  const row = () => rows[all.indexOf(at)];
  const { el } = frame({ id: "playbook", title: "Playbook", kicker, back, keys: [[["↑", "↓"], "Move"], ["→", "Browse plays"], ["Enter", "Use playbook"], [["Q", "E"], "Next play"], ["Esc", "Back"]] }, list, detail);
  const across = () => getComputedStyle(list).flexDirection === "row";
  return {
    id: "playbook",
    el,
    first: row,
    shown: () => {
      reveal(row());
      if (across()) list.scrollLeft = row().offsetLeft - (list.clientWidth - row().offsetWidth) / 2;
    },
    go: take,
    tab: turn,
    keys(ev, code, focus) {
      if (!focus) return false;
      // Out of the call sheet, left goes back to the book it belongs to.
      if (sheet.contains(focus) && code === "ArrowLeft" && !across()) {
        ev.preventDefault();
        focusOn(row());
        cue("move");
        return true;
      }
      if (!list.contains(focus)) return false;
      if (code === "Enter" || code === "Space") {
        ev.preventDefault();
        if (!ev.repeat) take();
        return true;
      }
      // Laid out across on a narrow screen, the same list goes sideways.
      const side = list.scrollWidth > list.clientWidth + 1 || across();
      if (!side && code === "ArrowRight" && calls[play]) {
        ev.preventDefault();
        focusOn(calls[play]);
        cue("move");
        return true;
      }
      const d = { ArrowUp: -1, ArrowDown: 1, ...(side ? { ArrowLeft: -1, ArrowRight: 1 } : {}) }[code];
      if (!d) return false;
      ev.preventDefault();
      const to = rows[along(all.indexOf(at), d, all.length)];
      if (to !== focus) {
        focusOn(to);
        cue("move");
      }
      return true;
    },
  };
}
