import { CONCEPTS, FORMATIONS } from "./offense.js";

// Selectable offenses modeled on NFL play-callers' systems (docs: coach-playbooks.md).
// Labeled "<Coach>-style"; no team names or marks. `colors` is the coach's
// team palette, used as the default theme for the book. Each book re-weights and
// renames concepts from the shared engine and adds a few mechanics.
//
// play: { name, concept, formations: [...], type, condensed?, read }
//   type: "pa" | "quick" | "dropback" | "screen" | "run" | "rpo" | "trick"

export const MECHANICS = ["runCredibility", "betterAnswer", "personnelForcing", "condensedSplits", "timingPurity", "rpo", "windowDressing", "shiftSystem", "longFake", "trickPlay"];

export const PLAYBOOKS = {
  shanahan: {
    id: "shanahan",
    colors: { primary: "#AA0000", secondary: "#B3995D" },
    displayName: "Shanahan-style",
    identity: "Under center, wide zone, then boot and play-action shots with yards after the catch.",
    qbStyle: "Point guard",
    difficulty: 2,
    tendencies: { underCenter: 0.55, playAction: 0.25, motion: 0.45 },
    personnelWeights: { 21: 0.35, 11: 0.4, 12: 0.25 },
    verbiage: { style: "numbered", formations: { iPro: "Brown", ucDoubles: "Ace", aceTwins: "Pro", gunTrey: "Gun Trey" } },
    modifiers: { rhythmScale: 1, yacMultiplier: 1.2, eyePull: 1, hardCountBonus: 0, paBlindSec: 0, runCredGain: 1.5 },
    mechanics: ["runCredibility", "betterAnswer"],
    plays: [
      { name: "Boot Keeper", concept: "paBoot", formations: ["iPro"], type: "pa" },
      { name: "Yankee", concept: "yankee", formations: ["iPro"], type: "pa" },
      { name: "Burner Post", concept: "burnerPost", formations: ["aceTwins"], type: "pa" },
      { name: "Drift", concept: "drift", formations: ["iPro"], type: "pa" },
      { name: "Dagger-Stick", concept: "daggerStick", formations: ["ucDoubles"], type: "dropback" },
      { name: "Shallow", concept: "drive", formations: ["ucDoubles"], type: "dropback" },
      { name: "Jet Sweep RB Screen", concept: "rbScreen", formations: ["gunTrey"], type: "screen", motion: "jet" },
      { name: "Wide Zone", concept: "zoneRun", formations: ["iPro"], type: "run", runType: "wideZone" },
    ],
  },
  mcvay: {
    id: "mcvay",
    colors: { primary: "#003594", secondary: "#FFA300" },
    displayName: "McVay-style",
    identity: "Condensed formations, heavy play-action, and personnel that forces the matchup.",
    qbStyle: "Eye manipulator",
    difficulty: 2,
    tendencies: { underCenter: 0.6, playAction: 0.35, motion: 0.52 },
    personnelWeights: { 11: 0.55, 13: 0.3, 12: 0.15 },
    verbiage: { style: "personnelFirst", formations: { tight13: "Tight", ucDoubles: "Spread", aceTwins: "Ace", gunBunch: "Gun Bunch", gunTrips: "Gun Trips" } },
    modifiers: { rhythmScale: 1, yacMultiplier: 1, eyePull: 1.25, hardCountBonus: 0, paBlindSec: 0, runCredGain: 1 },
    mechanics: ["personnelForcing", "condensedSplits"],
    plays: [
      { name: "13 Leak Shot", concept: "leakShot", formations: ["tight13"], type: "pa" },
      { name: "Drift", concept: "drift", formations: ["ucDoubles"], type: "pa", condensed: true },
      { name: "Dagger", concept: "dagger", formations: ["ucDoubles"], type: "dropback", condensed: true },
      { name: "Mesh", concept: "mesh", formations: ["gunBunch"], type: "dropback", condensed: true },
      { name: "Over-Wheel", concept: "overWheel", formations: ["aceTwins"], type: "pa" },
      { name: "Snap-Motion Slant-Flat", concept: "slantFlat", formations: ["gunTrips"], type: "quick", condensed: true },
      { name: "RB Screen", concept: "rbScreen", formations: ["ucDoubles"], type: "screen" },
      { name: "Duo", concept: "zoneRun", formations: ["tight13"], type: "run", runType: "duo" },
    ],
  },
  mccarthy: {
    id: "mccarthy",
    colors: { primary: "#101820", secondary: "#FFB612" },
    displayName: "McCarthy-style",
    identity: "Pure West Coast timing and spacing: throw it on time, before the break.",
    qbStyle: "Rhythm passer",
    difficulty: 1,
    tendencies: { underCenter: 0.35, playAction: 0.18, motion: 0.35 },
    personnelWeights: { 11: 0.6, 12: 0.3, 21: 0.1 },
    verbiage: { style: "westCoast", formations: { gunTrips: "Gun Right Slot", gunDoubles: "Gun Split", gunEmpty: "Gun Empty", aceTwins: "Ace", gunSplit21: "Gun King" } },
    modifiers: { rhythmScale: 0.6, yacMultiplier: 1, eyePull: 1, hardCountBonus: 0.25, paBlindSec: 0, runCredGain: 1 },
    mechanics: ["timingPurity"],
    plays: [
      { name: "Dragon", concept: "slantFlat", formations: ["gunTrips"], type: "quick" },
      { name: "Lion", concept: "lion", formations: ["gunDoubles"], type: "quick" },
      { name: "Texas", concept: "texas", formations: ["gunDoubles"], type: "quick" },
      { name: "Spacing", concept: "spacing", formations: ["gunEmpty"], type: "quick" },
      { name: "Drive", concept: "drive", formations: ["gunDoubles"], type: "dropback" },
      { name: "Smash", concept: "smash", formations: ["gunDoubles"], type: "dropback" },
      { name: "All-Go", concept: "verts", formations: ["gunTrips"], type: "dropback" },
      { name: "Inside Zone", concept: "zoneRun", formations: ["aceTwins"], type: "run", runType: "insideZone" },
    ],
  },
  reid: {
    id: "reid",
    colors: { primary: "#E31837", secondary: "#FFB81C" },
    displayName: "Reid-style",
    identity: "West Coast concepts dressed in spread, motion, RPOs, shovels and screens.",
    qbStyle: "Off-script",
    difficulty: 2,
    tendencies: { underCenter: 0.28, playAction: 0.2, motion: 0.5, rpo: 0.12 },
    personnelWeights: { 11: 0.6, 12: 0.3 },
    verbiage: { style: "spreadNamed", formations: { gunTrey: "Gun Trey", gunTrips: "Gun Trips", gunBunch: "Gun Bunch", gunDoubles: "Gun Doubles", gunEmpty: "Gun Empty" } },
    modifiers: { rhythmScale: 1, yacMultiplier: 1, eyePull: 1, hardCountBonus: 0, paBlindSec: 0, runCredGain: 1, formationRepeat: 0.1 },
    mechanics: ["rpo", "windowDressing"],
    plays: [
      { name: "OZ Double-Slant RPO", concept: "rpoSlants", formations: ["gunTrips", "gunTrey"], type: "rpo" },
      { name: "IZ Stick RPO", concept: "rpoStick", formations: ["gunTrey", "gunTrips"], type: "rpo" },
      { name: "All-Go Special", concept: "allGoSpecial", formations: ["gunTrips", "gunEmpty", "gunTrey"], type: "dropback" },
      { name: "Bunch Mesh", concept: "mesh", formations: ["gunBunch"], type: "dropback" },
      { name: "Texas", concept: "texas", formations: ["gunDoubles", "gunTrey"], type: "quick" },
      { name: "Shovel Option", concept: "shovel", formations: ["gunTrey"], type: "rpo" },
      { name: "Bubble Screen", concept: "bubbleScreen", formations: ["gunTrips", "gunDoubles"], type: "screen" },
      { name: "Z-In", concept: "zIn", formations: ["gunDoubles", "gunTrey", "gunTrips"], type: "dropback" },
    ],
  },
  johnson: {
    id: "johnson",
    colors: { primary: "#0B162A", secondary: "#C83803" },
    displayName: "Ben Johnson-style",
    identity: "Shifts, motions and cadence as weapons; long play-action fakes and the odd trick play.",
    qbStyle: "Pre-snap operator",
    difficulty: 3,
    tendencies: { underCenter: 0.55, playAction: 0.35, motion: 0.65 },
    personnelWeights: { 11: 0.5, 12: 0.35, 13: 0.15 },
    verbiage: { style: "shiftHeavy", formations: { gunTrips: "Gun Trips", aceTwins: "Tight", iPro: "Far", ucDoubles: "Doubles", tight13: "Heavy" } },
    modifiers: { rhythmScale: 1, yacMultiplier: 1, eyePull: 1, hardCountBonus: 0.2, paBlindSec: 0.25, runCredGain: 1 },
    mechanics: ["shiftSystem", "longFake", "trickPlay"],
    plays: [
      { name: "Shift Slant-Flat", concept: "slantFlat", formations: ["gunTrips"], type: "quick" },
      { name: "Long-Fake Dig", concept: "longDig", formations: ["aceTwins"], type: "pa" },
      { name: "PA Crossers", concept: "paCrossers", formations: ["iPro"], type: "pa" },
      { name: "Boot Flood", concept: "paBoot", formations: ["aceTwins"], type: "pa" },
      { name: "Stick", concept: "stick", formations: ["gunTrips"], type: "quick" },
      { name: "TE Screen", concept: "teScreen", formations: ["aceTwins"], type: "screen" },
      { name: "Flea Flicker", concept: "fleaFlicker", formations: ["ucDoubles"], type: "trick" },
      { name: "Duo", concept: "zoneRun", formations: ["aceTwins"], type: "run", runType: "duo" },
    ],
  },
};

export const PLAYBOOK_ORDER = ["shanahan", "mcvay", "mccarthy", "reid", "johnson"];
export const DEFAULT_PLAYBOOK = "mccarthy";

// What each signature mechanic does in the engine, for the select card and
// the help screen. Exhaustive: a new mechanic has to say what it does.
export function mechanicBlurb(m) {
  switch (m) {
    case "runCredibility":
      return "Wide zone sets up everything: good runs make the play-action fakes bite harder.";
    case "betterAnswer":
      return "Better answer: reset past the first read to the bigger throw behind it, and the card says so when it was the answer.";
    case "personnelForcing":
      return "13 personnel usually pulls their base defense on the field: tight ends on linebackers.";
    case "condensedSplits":
      return "Condensed splits: receivers inside the numbers, crossers with rubs, room outside.";
    case "timingPurity":
      return "Timing: less time either side of the beat, and the card says so when a throw is on it.";
    case "rpo":
      return "RPOs: read the conflict defender during the mesh.";
    case "windowDressing":
      return "Window dressing: the same concepts from different formations; repeat one and they catch on.";
    case "shiftSystem":
      return "Shifts before the snap: the called shift makes the defense re-check.";
    case "longFake":
      return "Long fakes: the play-action holds linebackers longer, and the rush gets longer too.";
    case "trickPlay":
      return "One trick play per drive; it works when the run game has them biting.";
    default:
      throw new Error(`Unknown mechanic ${m}`);
  }
}

// The book's kill call (Play 2) for a play: the next pass play in the book
// built on a different concept family, so the check answers something else.
function killFor(book, play) {
  const fam = CONCEPTS[play.concept].family;
  const passes = book.plays.filter((p) => p !== play && !["run", "screen"].includes(p.type) && p.type !== "trick" && CONCEPTS[p.concept].family !== "rpo");
  const other = passes.find((p) => CONCEPTS[p.concept].family !== fam) || passes[0];
  return other ? other.concept : "slantFlat";
}

// Every pass play in a book as a package, quick game first, then the
// dropbacks, then the rest (game.js falls back to these, in this order, when
// a Daily slot can't be drawn the usual way).
const PACKAGE_ORDER = ["quick", "dropback", "screen", "rpo", "pa", "trick"];
export function bookPackages(bookId) {
  const book = PLAYBOOKS[bookId] || PLAYBOOKS[DEFAULT_PLAYBOOK];
  return book.plays
    .filter((p) => p.type !== "run")
    .sort((a, b) => PACKAGE_ORDER.indexOf(a.type) - PACKAGE_ORDER.indexOf(b.type))
    .flatMap((play) => play.formations.map((formation) => ({ formation, p1: play.concept, p2: killFor(book, play), play: { name: play.name, type: play.type, condensed: !!play.condensed, motion: play.motion || null, runType: play.runType || null }, book: book.id })));
}

const SHORT = new Set(["quick", "screen", "rpo"]);
const TWO_PT_CONCEPTS = new Set([
  "slantFlat", "lion", "texas", "spacing", "drive", "smash", "mesh", "stick",
  "daggerStick", "rpoSlants", "rpoStick", "shovel", "rbScreen", "bubbleScreen", "teScreen",
]);

// Choose a play for the situation, weighted by the book's tendencies.
export function pickBookPlay(rng, bookId, sit, used = {}) {
  const book = PLAYBOOKS[bookId] || PLAYBOOKS[DEFAULT_PLAYBOOK];
  const t = book.tendencies;
  const counts = {};
  for (const p of book.plays) counts[p.type] = (counts[p.type] || 0) + 1;
  const share = { pa: t.playAction, rpo: t.rpo || 0, run: 0.22, screen: 0.08, trick: 0.04 };
  const passShare = Math.max(0.2, 1 - share.pa - share.rpo - share.run - share.screen - share.trick);
  const passCount = (counts.quick || 0) + (counts.dropback || 0);
  const weightOf = (p) => {
    let w = p.type === "quick" || p.type === "dropback" ? passShare / passCount : share[p.type] / counts[p.type];
    if ((sit.daily || sit.passOnly) && p.type === "run") return 0;
    if (sit.isTwoPt && !TWO_PT_CONCEPTS.has(p.concept)) return 0;
    if (sit.down >= 3 && sit.togo <= 4) w *= SHORT.has(p.type) || p.type === "run" ? 3 : 0.4;
    if (sit.down >= 3 && sit.togo >= 8) w *= p.type === "dropback" || p.type === "pa" ? 3 : p.type === "run" ? 0.1 : 0.5;
    if (sit.los >= 82 && (p.type === "pa" || p.type === "trick")) w *= 0.3;
    if (p.type === "trick" && used.trick) return 0;
    if (p.type === "pa" || p.type === "trick") w *= 0.6 + (sit.runCredibility ?? 0.5);
    return w;
  };
  const weighted = book.plays.map((p) => [p, weightOf(p)]).filter(([, w]) => w > 0);
  const play = rng.weighted(weighted.length ? weighted : book.plays.map((p) => [p, 1]));
  const formation = book.mechanics.includes("windowDressing") ? rng.pick(play.formations) : play.formations[0];
  return { formation, p1: play.concept, p2: killFor(book, play), play: { name: play.name, type: play.type, condensed: !!play.condensed, motion: play.motion || null, runType: play.runType || null }, book: book.id };
}

// Each coach's run package: four runs, in his words (run-game.js RUN_TYPES).
export const RUN_PACKAGES = {
  shanahan: [["wideZone", "Wide Zone"], ["insideZone", "Inside Zone"], ["duo", "Duo"], ["draw", "Draw"]],
  mcvay: [["duo", "Duo"], ["wideZone", "Outside Zone"], ["power", "Power"], ["draw", "Draw"]],
  mccarthy: [["insideZone", "Inside Zone"], ["power", "Power"], ["wideZone", "Stretch"], ["draw", "Draw"]],
  reid: [["insideZone", "Inside Zone"], ["wideZone", "Outside Zone"], ["counter", "Counter"], ["draw", "Draw"]],
  johnson: [["duo", "Duo"], ["insideZone", "Inside Zone"], ["counter", "Counter"], ["draw", "Draw"]],
};

// The word a playbook uses for a formation: its own where it has one, or the
// formation's name. No two formations share a word inside a book.
export function formationWord(bookId, formation) {
  const book = PLAYBOOKS[bookId];
  return (book && book.verbiage.formations[formation]) || FORMATIONS[formation].name;
}

// The bits of a book the simulation needs for one snap (plain data, so it
// can cross to the oracle worker).
export function bookSetup(bookId, play) {
  const book = PLAYBOOKS[bookId];
  if (!book) return null;
  return { id: book.id, name: book.displayName, style: book.verbiage.style, formations: book.verbiage.formations, playName: play ? play.name : null, condensed: !!(play && play.condensed), motion: (play && play.motion) || null, runType: (play && play.runType) || null, mods: book.modifiers, mechanics: book.mechanics, motionRate: book.tendencies.motion };
}
