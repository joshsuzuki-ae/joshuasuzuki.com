import { FORMATIONS, CONCEPTS, PERSONNEL } from "../../qb/js/sim/offense.js";
import { PLAYBOOKS, PLAYBOOK_ORDER, RUN_PACKAGES } from "../../qb/js/sim/playbooks.js";
import { RUN_TYPES } from "../../qb/js/sim/run-game.js";
import { COVERAGES, conceptBeats, beatsSituation } from "../../qb/js/sim/defense.js";
import { CONCEPT_VALUE } from "../../qb/js/sim/concept-beats.js";

// HC1's install on top of QB1's playbooks: every book's eight plays and its
// run package. Formations, personnel groups, each book's formation words,
// the runs and the run packages are the engine's (qb/js/sim).

export const COV_LABELS = Object.fromEntries(
  Object.entries(COVERAGES).map(([k, v]) => [k, v.name === "Palms (Cover 9)" ? "Palms" : v.name])
);

const ALL_COV_KEYS = Object.keys(COVERAGES);

// Single source of truth for what coverages a named concept beats in a given
// situation: reads the exact same CONCEPT_VALUE table as conceptBeats() and
// defense-ai.js leanCoverage(), so the Play Sheet hint, result card, Built-for
// badge, counter line, and DC can never contradict each other.
export function conceptBeatenCoverages(conceptKey, sit = null) {
  const row = CONCEPT_VALUE[beatsSituation(sit)][conceptKey];
  if (!row) return [];
  return ALL_COV_KEYS.filter((k) => row[k] !== undefined && conceptBeats(conceptKey, k, sit)).sort((a, b) => row[b] - row[a]);
}

export function formatCoverageList(keys, max = 3, includeKey = null) {
  const ordered = includeKey && keys.includes(includeKey)
    ? (() => {
        const top = keys.slice(0, max);
        return top.includes(includeKey) ? top : [...keys.slice(0, Math.max(0, max - 1)), includeKey];
      })()
    : keys.slice(0, max);
  const names = [];
  for (const k of ordered) {
    const lbl = COV_LABELS[k] || (COVERAGES[k] && COVERAGES[k].name) || k;
    if (!names.includes(lbl)) names.push(lbl);
    if (names.length >= max) break;
  }
  if (!names.length) return "off coverage";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

export function conceptTargetText(conceptKey, sit = null, max = 3, includeKey = null) {
  const keys = conceptBeatenCoverages(conceptKey, sit);
  return formatCoverageList(keys, max, includeKey);
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function buildInstall(bookId) {
  const book = PLAYBOOKS[bookId];
  const plays = [];
  for (const p of book.plays) {
    if (p.type === "run") continue; // the run package below carries the book's run
    plays.push({ id: slug(p.name), name: p.name, concept: p.concept, type: p.type, formations: p.formations, condensed: !!p.condensed, motion: p.motion || null, book: true });
  }
  for (const [runType, name] of RUN_PACKAGES[bookId]) {
    plays.push({ id: slug(name), name, concept: "zoneRun", type: "run", runType, formations: [], condensed: false, book: book.plays.some((p) => p.type === "run" && p.name === name) });
  }
  const weights = book.personnelWeights;
  const groups = Object.keys(PERSONNEL).sort((a, b) => (weights[b] || 0) - (weights[a] || 0) || Number(a) - Number(b));
  return { id: bookId, book, plays, playById: Object.fromEntries(plays.map((p) => [p.id, p])), groups };
}

const installs = {};
export function installFor(bookId) {
  const id = PLAYBOOKS[bookId] ? bookId : PLAYBOOK_ORDER[0];
  if (!installs[id]) installs[id] = buildInstall(id);
  return installs[id];
}

export function isRun(play) {
  return play.type === "run";
}

// A pass the quarterback drops back on (tags and protection apply).
export function isDropback(play) {
  return play.type === "quick" || play.type === "dropback" || play.type === "pa" || play.type === "trick";
}

export { FORMATIONS, CONCEPTS, PLAYBOOKS, PLAYBOOK_ORDER, RUN_TYPES };
