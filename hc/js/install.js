import { FORMATIONS, CONCEPTS, PERSONNEL } from "../../qb/js/sim/offense.js";
import { PLAYBOOKS, PLAYBOOK_ORDER, RUN_PACKAGES } from "../../qb/js/sim/playbooks.js";
import { RUN_TYPES } from "../../qb/js/sim/run-game.js";

// HC1's install on top of QB1's playbooks: every book's eight plays and its
// run package. Formations, personnel groups, each book's formation words,
// the runs and the run packages are the engine's (qb/js/sim).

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
