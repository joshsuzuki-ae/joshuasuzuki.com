import { FORMATIONS, CONCEPTS, PERSONNEL } from "../../qb/js/sim/offense.js";
import { PLAYBOOKS, PLAYBOOK_ORDER } from "../../qb/js/sim/playbooks.js";

// HC1's install on top of QB1's playbooks: every book's eight plays and a run
// package. Formations, personnel groups and each book's formation words are
// the engine's (qb/js/sim/offense.js, playbooks.js).

// Runs. The engine runs the mesh; run-game.js decides what the run gains.
//   base: yards against an even box; box: yards per extra blocker;
//   sd: spread; key: yards lost per 10% the defense leans run (the draw
//   lives on a defense playing pass; the counter likes one flowing to the
//   run); blitz: against a pressure call;
//   bust: chance of a long one.
export const RUN_TYPES = {
  insideZone: { name: "Inside Zone", base: 3.8, box: 1.25, sd: 2.6, key: 0.3, blitz: 0, bust: 0.045, blurb: "Double teams and a cutback: steady against a light box." },
  wideZone: { name: "Wide Zone", base: 3.9, box: 1.1, sd: 3.3, key: 0.34, blitz: 0.6, bust: 0.07, blurb: "Stretch the front and cut: big when the edge is light; sets up boot and play-action." },
  duo: { name: "Duo", base: 3.5, box: 0.7, sd: 1.8, key: 0.2, blitz: -0.3, bust: 0.03, blurb: "Two double teams downhill: dependable yards even into a loaded box." },
  power: { name: "Power", base: 3.6, box: 0.9, sd: 2.0, key: 0.22, blitz: -0.6, bust: 0.035, lead: true, blurb: "A pulling guard at the point of attack: short-yardage muscle." },
  counter: { name: "Counter", base: 3.7, box: 1.0, sd: 3.4, key: -0.1, blitz: -1.4, bust: 0.075, blurb: "Misdirection: punishes linebackers who flow fast to the run; dies against penetration." },
  draw: { name: "Draw", base: 3.3, box: 1.0, sd: 3.0, key: 0.55, blitz: 1.0, bust: 0.06, blurb: "Looks like pass: gashes a defense that is rushing upfield and dropping deep." },
};

const RUN_PACKAGES = {
  shanahan: [["wideZone", "Wide Zone"], ["insideZone", "Inside Zone"], ["duo", "Duo"], ["draw", "Draw"]],
  mcvay: [["duo", "Duo"], ["wideZone", "Outside Zone"], ["power", "Power"], ["draw", "Draw"]],
  mccarthy: [["insideZone", "Inside Zone"], ["power", "Power"], ["wideZone", "Stretch"], ["draw", "Draw"]],
  reid: [["insideZone", "Inside Zone"], ["wideZone", "Outside Zone"], ["counter", "Counter"], ["draw", "Draw"]],
  johnson: [["duo", "Duo"], ["insideZone", "Inside Zone"], ["counter", "Counter"], ["draw", "Draw"]],
};

// The run each RPO hands off when the quarterback gives.
const RPO_RUNS = { rpoSlants: "wideZone", rpoStick: "insideZone", shovel: "insideZone", rpo: "insideZone" };

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function buildInstall(bookId) {
  const book = PLAYBOOKS[bookId];
  const plays = [];
  for (const p of book.plays) {
    if (p.type === "run") continue; // the run package below carries the book's run
    plays.push({ id: slug(p.name), name: p.name, concept: p.concept, type: p.type, formations: p.formations, condensed: !!p.condensed, runType: RPO_RUNS[p.concept] || null, motion: p.motion || null, book: true });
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

export { FORMATIONS, CONCEPTS, PLAYBOOKS, PLAYBOOK_ORDER };
