// What the audible menu offers and previews.
import { codeFor } from "../../../js/sim/audible-codes.js";
import { CONCEPTS, DROPS, FORMATIONS, conceptRoutes, calledRoutes, dropFor, fitPlayName } from "../../../js/sim/offense.js";
import { refitDrop } from "../../../js/sim/play-clock.js";
import { playDiagram } from "../play-card.js";
import { COST, costText, keepsIn } from "./presnap-shared.js";

const FAMILY = { quick: "Quick game", dropback: "Dropback", shot: "Deep shot", playaction: "Play action", screen: "Screen", rpo: "RPO", run: "Run" };

export const conceptName = (s, k) => fitPlayName((s && s.book && s.book.conceptNames && s.book.conceptNames[k]) || CONCEPTS[k].name, { formation: s && s.formation });

// The offense as it would line up after checking to `concept`: a copy, so
// the snap itself is never touched. Mirrors the engine's dealNewPlay.
export function previewState(s, concept) {
  const c = CONCEPTS[concept];
  const su = s.setup || {};
  const form = s.formDef || FORMATIONS[s.formation];
  if (!c || !form) return null;
  const ref = su.alignment ? form : s.formation;
  const called = concept === su.concept && (su.protection || su.tag) ? calledRoutes(concept, ref, { protection: su.protection, tag: su.tag }) : null;
  const routes = called ? called.routes : conceptRoutes(concept, ref);
  const dropKey = refitDrop(concept, dropFor(concept, ref), c);
  const offense = s.offense.map((p) => ({ ...p }));
  const byRole = {};
  for (const p of offense) if (p.role && p.role !== "ol" && p.role !== "qb") byRole[p.role] = p;
  let reads = [];
  const first = called ? called.first : null;
  for (const role of first ? [first, ...c.reads.filter((r) => r !== first)] : c.reads) {
    const p = byRole[role];
    if (p && routes[role] !== "block" && routes[role] !== "mesh") reads.push({ id: p.id, n: reads.length + 1, role });
  }
  const outlet = called ? called.outlet : null;
  if (outlet && byRole[outlet] && !reads.some((r) => r.role === outlet)) reads.push({ id: byRole[outlet].id, n: reads.length + 1, role: outlet });
  const kept = new Set();
  for (const p of Object.values(byRole)) {
    p.routeKey = routes[p.role] || "checkdown";
    p.routeMod = null;
    const r = reads.find((x) => x.id === p.id);
    p.readNum = r ? r.n : null;
  }
  for (const p of offense) {
    if ((s.maxProtect && keepsIn(p)) || (s.keptIn || {})[p.id]) {
      p.routeKey = "block";
      p.readNum = null;
      kept.add(p.id);
    }
  }
  reads = reads.filter((r) => !kept.has(r.id));
  const byId = {};
  for (const p of offense) byId[p.id] = p;
  return {
    concept,
    formation: s.formation,
    formDef: s.formDef,
    dropKey,
    drop: DROPS[dropKey],
    dir: s.dir,
    los: s.los,
    ballX: s.ballX,
    book: s.book,
    setup: su,
    offense,
    byId,
    qb: byId[s.qb.id] || s.qb,
    reads,
    call: [],
    killed: false,
    audibled: concept,
    maxProtect: !!s.maxProtect,
    motion: s.motion,
    motionMan: s.motionMan,
    motionType: s.motionType,
  };
}

// The audible menu's rows. `name` is how the game names a concept.
export function audibleModel(s, name = conceptName) {
  const book = s.book && s.book.id;
  const rows = [];
  (s.audibles || []).forEach((k, i) => {
    const c = CONCEPTS[k];
    if (!c) return;
    const code = codeFor(book, k) || "";
    const title = name(s, k);
    const kind = FAMILY[c.family] || "";
    rows.push({ i, n: i + 1, concept: k, code, name: title, kind: title.toLowerCase().includes(kind.toLowerCase()) ? "" : kind });
  });
  const late = s.playClock < 3;
  return { rows, cost: costText(COST.audible), costNote: late ? "Late: a receiver may miss it" : "play clock", costBrief: late ? "Receiver may miss it" : "play clock", late };
}

export function audiblePreview(s, concept) {
  const p = previewState(s, concept);
  return p ? playDiagram(p, null) : null;
}

// The widths the menu is built for, and the size of an audible's preview.
export const AUDIBLES_W = { wide: 560, short: 600, narrow: 420 };
export const PREVIEW = { wide: { w: 240, h: 134 }, short: { w: 76, h: 40 }, narrow: { w: 80, h: 40 } };
// A tablet's rows are taller, so its preview is too.
export const PREVIEW_TOUCH = { w: 280, h: 178 };

// What a key does in the open menu: { at, pick } or null to leave it alone.
export function audibleKey(code, at, count) {
  if (!count) return null;
  const here = Math.max(0, Math.min(count - 1, at));
  if (code === "ArrowDown") return { at: (here + 1) % count, pick: false };
  if (code === "ArrowUp") return { at: (here + count - 1) % count, pick: false };
  if (code === "Enter") return { at: here, pick: true };
  return null;
}

// Rough width of capitals in the display face, in ems.
const CAPS = { W: 0.73, M: 0.58, "&": 0.64, I: 0.25, 1: 0.31, " ": 0.22, "-": 0.36, "'": 0.21, "’": 0.21, ".": 0.25, ",": 0.25 };
export function capsWidth(text) {
  let em = 0;
  for (const ch of String(text).toUpperCase()) em += CAPS[ch] || 0.5;
  return em;
}

// The pixels a row leaves for its name (and, beside it, its code word),
// the name's size, and what the key number takes. Matches the stylesheet.
const ROOM = {
  wide: { px: 287, size: 20, beside: true, keys: 31 },
  short: { px: 152, size: 19, beside: false, keys: 29 },
  narrow: { px: 194, size: 19, beside: false, keys: 29 },
};

// How a row's name is set so that all of it shows: "" at full size, "long"
// a size down, "wrap" on two lines. `less` is width the menu had to give up.
export function nameFit(row, shape = "wide", { touch = false, less = 0 } = {}) {
  const r = ROOM[shape] || ROOM.wide;
  let room = r.px - (touch ? 0 : r.keys) - (shape === "short" ? less / 2 : less);
  if (r.beside && row.code) room -= (capsWidth(row.code) + 0.06 * row.code.length) * 14 + 23;
  const em = capsWidth(row.name);
  if (em * r.size <= room) return "";
  return em * r.size * 0.84 <= room ? "long" : "wrap";
}
