import { CONCEPTS, FORMATIONS, fitPlayName, motionAllowed } from "./offense.js";
import { ROUTES } from "./routes.js";
import { refitDrop } from "./play-clock.js";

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
      { name: "Snap-Motion Slant-Flat", concept: "slantFlat", formations: ["gunTrips"], type: "quick", condensed: true, motion: "jet" },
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
    .flatMap((play) =>
      play.formations.map((formation) => ({
        formation,
        p1: play.concept,
        p2: killFor(book, play),
        play: {
          name: fitPlayName(play.name, {
            formation,
            motion: play.motion || null,
            shift: play.motion === "shift" || (!play.motion && book.mechanics.includes("shiftSystem") && motionAllowed(formation, "shift")),
          }),
          type: play.type,
          condensed: !!play.condensed,
          motion: play.motion || null,
          runType: play.runType || null,
        },
        book: book.id,
      })),
    );
}

const SHORT = new Set(["quick", "screen", "rpo"]);
const TWO_PT_CONCEPTS = new Set([
  "slantFlat", "lion", "texas", "spacing", "drive", "smash", "mesh", "stick",
  "daggerStick", "rpoSlants", "rpoStick", "shovel", "rbScreen", "bubbleScreen", "teScreen",
]);
const SIDELINE_CONCEPTS = new Set(["flood", "smash", "curlFlat", "stick", "daggerStick", "slantFlat"]);
const VERTICAL_SHOT_CONCEPTS = new Set(["verts", "allGoSpecial"]);
const SEAM_CHUNK_CONCEPTS = new Set(["verts", "allGoSpecial", "flood", "smash", "dagger", "zIn"]);
const DEEP_SHOT_CONCEPTS = new Set(["verts", "allGoSpecial", "yankee", "burnerPost", "leakShot", "longDig", "overWheel", "paShot", "fleaFlicker"]);
const DEEP_DROPS = new Set(["uc5", "uc7", "gun5", "paShot", "paLong", "paBoot", "paQuick", "screenDrift"]);
const SHORT_FIRST_READ_ROUTES = new Set([
  "shallow", "slant", "stick", "stickOut", "angle", "snag", "meshLow", "meshHigh", "shovel", "hitch",
  "flat", "arrow", "swing", "bubble", "screen", "checkdown", "quickOut", "speedOut", "whip",
]);
export function hasShortFirstRead(conceptKey) {
  const c = CONCEPTS[conceptKey];
  if (!c || !c.reads || !c.reads.length) return false;
  const r0 = c.reads[0];
  const candidates = [c.routes && c.routes[r0], c.twoByTwo && c.twoByTwo[r0]].filter(Boolean);
  return candidates.some((rk) => SHORT_FIRST_READ_ROUTES.has(rk) || ROUTES[rk]?.depth === "short");
}
const isShortChunkExcluded = (p) => p.type === "quick" || p.concept === "mesh" || hasShortFirstRead(p.concept);
const isDeepDrop = (conceptKey, qb) => DEEP_DROPS.has(refitDrop(conceptKey, CONCEPTS[conceptKey]?.drop?.[qb], CONCEPTS[conceptKey]));
const isClockFitConcept = (concept, los) =>
  SIDELINE_CONCEPTS.has(concept) || (los < 82 && VERTICAL_SHOT_CONCEPTS.has(concept));

// Shared two-minute / hurry-up shotgun packages per playbook. Books with thin
// gun menus (Shanahan, McVay, Johnson) pair their own dropback/quick concepts
// with engine-native sideline and seam concepts so every book operates cleanly
// out of shotgun with zero play-action, boot, run, or trick calls.
const TWO_MIN_PACKAGES = {
  shanahan: [
    { name: "Dagger-Stick", concept: "daggerStick", formations: ["gunTrey", "gunDoubles"], type: "dropback" },
    { name: "Shallow", concept: "drive", formations: ["gunTrey", "gunDoubles"], type: "dropback" },
    { name: "Flood", concept: "flood", formations: ["gunTrey", "gunTrips"], type: "dropback" },
    { name: "Smash", concept: "smash", formations: ["gunTrey", "gunDoubles"], type: "dropback" },
    { name: "Curl-Flat", concept: "curlFlat", formations: ["gunDoubles", "gunTrey"], type: "dropback" },
    { name: "Stick", concept: "stick", formations: ["gunTrips", "gunTrey"], type: "quick" },
    { name: "Four Verts", concept: "verts", formations: ["gunTrey", "gunTrips"], type: "dropback" },
  ],
  mcvay: [
    { name: "Mesh", concept: "mesh", formations: ["gunBunch"], type: "dropback", condensed: true },
    { name: "Snap-Motion Slant-Flat", concept: "slantFlat", formations: ["gunTrips"], type: "quick", condensed: true, motion: "jet" },
    { name: "Dagger", concept: "dagger", formations: ["gunBunch", "gunTrips"], type: "dropback", condensed: true },
    { name: "Flood", concept: "flood", formations: ["gunBunch", "gunTrips"], type: "dropback", condensed: true },
    { name: "Smash", concept: "smash", formations: ["gunTrips", "gunDoubles"], type: "dropback" },
    { name: "Curl-Flat", concept: "curlFlat", formations: ["gunTrips", "gunDoubles"], type: "dropback" },
    { name: "Four Verts", concept: "verts", formations: ["gunTrips", "gunBunch"], type: "dropback" },
  ],
  mccarthy: [
    { name: "Dragon", concept: "slantFlat", formations: ["gunTrips"], type: "quick" },
    { name: "Lion", concept: "lion", formations: ["gunDoubles"], type: "quick" },
    { name: "Texas", concept: "texas", formations: ["gunDoubles"], type: "quick" },
    { name: "Spacing", concept: "spacing", formations: ["gunEmpty"], type: "quick" },
    { name: "Drive", concept: "drive", formations: ["gunDoubles"], type: "dropback" },
    { name: "Smash", concept: "smash", formations: ["gunDoubles"], type: "dropback" },
    { name: "All-Go", concept: "verts", formations: ["gunTrips"], type: "dropback" },
    { name: "Flood", concept: "flood", formations: ["gunTrips", "gunDoubles"], type: "dropback" },
    { name: "Curl-Flat", concept: "curlFlat", formations: ["gunDoubles"], type: "dropback" },
  ],
  reid: [
    { name: "All-Go Special", concept: "allGoSpecial", formations: ["gunTrips", "gunEmpty", "gunTrey"], type: "dropback" },
    { name: "Bunch Mesh", concept: "mesh", formations: ["gunBunch"], type: "dropback" },
    { name: "Texas", concept: "texas", formations: ["gunDoubles", "gunTrey"], type: "quick" },
    { name: "Z-In", concept: "zIn", formations: ["gunDoubles", "gunTrey", "gunTrips"], type: "dropback" },
    { name: "Flood", concept: "flood", formations: ["gunTrey", "gunTrips", "gunBunch"], type: "dropback" },
    { name: "Smash", concept: "smash", formations: ["gunDoubles", "gunTrips", "gunTrey"], type: "dropback" },
    { name: "Stick", concept: "stick", formations: ["gunTrips", "gunTrey"], type: "quick" },
    { name: "Curl-Flat", concept: "curlFlat", formations: ["gunDoubles", "gunTrips"], type: "dropback" },
  ],
  johnson: [
    { name: "Shift Slant-Flat", concept: "slantFlat", formations: ["gunTrips"], type: "quick" },
    { name: "Stick", concept: "stick", formations: ["gunTrips"], type: "quick" },
    { name: "Flood", concept: "flood", formations: ["gunTrips", "gunBunch"], type: "dropback" },
    { name: "Smash", concept: "smash", formations: ["gunDoubles", "gunTrips"], type: "dropback" },
    { name: "Curl-Flat", concept: "curlFlat", formations: ["gunDoubles", "gunTrips"], type: "dropback" },
    { name: "Dagger", concept: "dagger", formations: ["gunTrips", "gunDoubles"], type: "dropback" },
    { name: "Four Verts", concept: "verts", formations: ["gunTrips", "gunEmpty"], type: "dropback" },
  ],
};

// Safe four-minute pass menu per playbook: under-center boots, short/medium
// inbounds concepts, and screens; zero tricks and zero low-percentage deep
// shots. `gunFormations` are used on passing downs (3rd & 4+) outside own 5.
const FOUR_MIN_PASSES = {
  shanahan: [
    { name: "Boot Keeper", concept: "paBoot", formations: ["iPro"], type: "pa" },
    { name: "Drift", concept: "drift", formations: ["iPro"], type: "pa" },
    { name: "Dagger-Stick", concept: "daggerStick", formations: ["ucDoubles"], gunFormations: ["gunTrey"], type: "dropback" },
    { name: "Shallow", concept: "drive", formations: ["ucDoubles"], gunFormations: ["gunTrey"], type: "dropback" },
    { name: "Stick", concept: "stick", formations: ["aceTwins"], gunFormations: ["gunTrey"], type: "quick" },
    { name: "Slant-Flat", concept: "slantFlat", formations: ["ucDoubles"], gunFormations: ["gunDoubles"], type: "quick" },
  ],
  mcvay: [
    { name: "Boot", concept: "paBoot", formations: ["aceTwins"], type: "pa" },
    { name: "Drift", concept: "drift", formations: ["ucDoubles"], type: "pa", condensed: true },
    { name: "Dagger", concept: "dagger", formations: ["ucDoubles"], type: "dropback", condensed: true },
    { name: "RB Screen", concept: "rbScreen", formations: ["ucDoubles"], type: "screen" },
    { name: "Mesh", concept: "mesh", formations: ["ucDoubles"], gunFormations: ["gunBunch"], type: "dropback", condensed: true },
    { name: "Snap-Motion Slant-Flat", concept: "slantFlat", formations: ["ucDoubles"], gunFormations: ["gunTrips"], type: "quick", condensed: true, motion: "jet" },
    { name: "Stick", concept: "stick", formations: ["aceTwins"], gunFormations: ["gunTrips"], type: "quick" },
  ],
  mccarthy: [
    { name: "Boot", concept: "paBoot", formations: ["aceTwins"], type: "pa" },
    { name: "Dragon", concept: "slantFlat", formations: ["ucDoubles"], gunFormations: ["gunTrips"], type: "quick" },
    { name: "Drive", concept: "drive", formations: ["ucDoubles"], gunFormations: ["gunDoubles"], type: "dropback" },
    { name: "Texas", concept: "texas", formations: ["ucDoubles"], gunFormations: ["gunDoubles"], type: "quick" },
    { name: "Stick", concept: "stick", formations: ["aceTwins"], gunFormations: ["gunTrips"], type: "quick" },
  ],
  reid: [
    { name: "Boot", concept: "paBoot", formations: ["aceTwins"], type: "pa" },
    { name: "Bunch Mesh", concept: "mesh", formations: ["ucDoubles"], gunFormations: ["gunBunch"], type: "dropback" },
    { name: "Texas", concept: "texas", formations: ["aceTwins"], gunFormations: ["gunDoubles"], type: "quick" },
    { name: "Stick", concept: "stick", formations: ["aceTwins"], gunFormations: ["gunTrey"], type: "quick" },
    { name: "Slant-Flat", concept: "slantFlat", formations: ["ucDoubles"], gunFormations: ["gunTrips"], type: "quick" },
    { name: "Curl-Flat", concept: "curlFlat", formations: ["ucDoubles"], gunFormations: ["gunDoubles"], type: "dropback" },
  ],
  johnson: [
    { name: "Boot Flood", concept: "paBoot", formations: ["aceTwins"], type: "pa" },
    { name: "TE Screen", concept: "teScreen", formations: ["aceTwins"], type: "screen" },
    { name: "Shift Slant-Flat", concept: "slantFlat", formations: ["ucDoubles"], gunFormations: ["gunTrips"], type: "quick" },
    { name: "Stick", concept: "stick", formations: ["aceTwins"], gunFormations: ["gunTrips"], type: "quick" },
    { name: "Drive", concept: "drive", formations: ["ucDoubles"], gunFormations: ["gunDoubles"], type: "dropback" },
  ],
};

function clockSecondsOf(clock) {
  if (typeof clock === "number" && Number.isFinite(clock)) return clock;
  if (typeof clock === "string" && clock.includes(":")) {
    const [m, s] = clock.split(":").map(Number);
    if (Number.isFinite(m) && Number.isFinite(s)) return m * 60 + s;
  }
  return 120;
}

export function isClockStatic(sit, sc) {
  if (!sc || (sc.mode !== "twoMin" && sc.mode !== "chase")) return false;
  if (sc.urgent) return true;
  const clk = clockSecondsOf(sit && sit.clock);
  const to = sc.timeouts ?? 3;
  if (to === 0 && clk <= 130) return true;
  if (to === 1 && clk <= 60) return true;
  if (sc.mode === "twoMin" && clk <= 45) return true;
  return false;
}

function needsSidelineClock(sit, sc) {
  if (!sc || (sc.mode !== "twoMin" && sc.mode !== "chase")) return false;
  const clk = clockSecondsOf(sit && sit.clock);
  const to = sc.timeouts ?? 3;
  return (to === 0 && clk <= 130) || (to === 1 && clk <= 60);
}

function playResult(book, play, formation, kill, sit = null, sc = null) {
  const noMotion = !!(sc && isClockStatic(sit, sc));
  const motion = noMotion ? null : play.motion || null;
  const shift = !noMotion && (motion === "shift" || (!motion && book.mechanics.includes("shiftSystem") && motionAllowed(formation, "shift")));
  const name = fitPlayName(play.name, { formation, motion, shift });
  return {
    formation,
    p1: play.concept,
    p2: kill,
    play: {
      name,
      type: play.type,
      condensed: !!play.condensed,
      motion,
      runType: play.runType || null,
    },
    book: book.id,
  };
}

function needsChunkPass(sit, sc) {
  if (!sc || (sc.mode !== "twoMin" && sc.mode !== "chase")) return false;
  const clk = clockSecondsOf(sit.clock);
  const los = sit.los ?? 50;
  return clk <= 25 && los > 5 && los < (sc.need === "fg" ? 62 : 82);
}

function needsDeepTdChunk(sit, sc) {
  if (!sc || sc.mode !== "twoMin") return false;
  const needTd = sc.need === "td" || sc.need === "td+2" || sc.need === "two-scores";
  if (!needTd || (sc.timeouts ?? 3) > 0) return false;
  const clk = clockSecondsOf(sit.clock);
  const los = sit.los ?? 50;
  return clk <= 75 && los > 5 && los <= 35;
}

function gunPassKill(pool, play, sit, sc) {
  const fam = CONCEPTS[play.concept].family;
  const clk = clockSecondsOf(sit.clock);
  const los = sit.los ?? 50;
  const chunks = needsChunkPass(sit, sc) || needsDeepTdChunk(sit, sc);
  const sidelineClock = needsSidelineClock(sit, sc);
  const candidates = pool.filter(
    (p) =>
      p.concept !== play.concept &&
      !["run", "screen", "pa", "trick", "rpo"].includes(p.type) &&
      CONCEPTS[p.concept].family !== "rpo" &&
      !(los >= 82 && DEEP_SHOT_CONCEPTS.has(p.concept)) &&
      !(los <= 5 && isDeepDrop(p.concept, "gun")) &&
      !(chunks && isShortChunkExcluded(p)) &&
      !(sidelineClock && !isClockFitConcept(p.concept, los)),
  );
  const diffFam = candidates.filter((p) => CONCEPTS[p.concept].family !== fam);
  const list = diffFam.length ? diffFam : candidates;
  if (!list.length) return play.concept === "slantFlat" ? "stick" : "slantFlat";
  if (chunks || (clk <= 25 && los < 82 && los > 5)) {
    const chunk = list.find((p) => SEAM_CHUNK_CONCEPTS.has(p.concept));
    if (chunk) return chunk.concept;
  }
  if (sidelineClock || (sc.timeouts ?? 3) === 0) {
    const sideline = list.find((p) => SIDELINE_CONCEPTS.has(p.concept));
    if (sideline) return sideline.concept;
  }
  return list[0].concept;
}

function fourMinRunPlay(book) {
  const existing = book.plays.find((p) => p.type === "run");
  if (existing) return existing;
  const [runType, name] = (RUN_PACKAGES[book.id] || RUN_PACKAGES.reid)[0];
  return { name, concept: "zoneRun", formations: ["aceTwins"], type: "run", runType };
}

function fourMinKill(pool, play, formation, sit) {
  const los = sit.los ?? 50;
  const qb = FORMATIONS[formation]?.qb || "center";
  if (play.type === "run") {
    if (los <= 5) {
      const safe = pool.find((p) => p.type !== "screen" && p.type !== "pa" && p.type !== "trick" && !isDeepDrop(p.concept, qb));
      return safe ? safe.concept : "slantFlat";
    }
    return "paBoot";
  }
  const earlyOrShort = sit.down <= 2 || (sit.down === 3 && sit.togo <= 3);
  if (earlyOrShort && qb === "center") {
    return "zoneRun";
  }
  const fam = CONCEPTS[play.concept].family;
  const safe = pool.filter(
    (p) =>
      p.concept !== play.concept &&
      p.type !== "screen" &&
      p.type !== "trick" &&
      !DEEP_SHOT_CONCEPTS.has(p.concept) &&
      !(los <= 5 && (p.type === "pa" || isDeepDrop(p.concept, qb))),
  );
  const other = safe.find((p) => CONCEPTS[p.concept].family !== fam) || safe[0];
  return other ? other.concept : play.concept === "slantFlat" ? "stick" : "slantFlat";
}

// Situational play, formation, and kill selector for Situations mode
// (`twoMin`, `chase`, `fourMin`). Only entered when `sit.situationCall` is set,
// keeping Daily Five draws byte-for-byte identical.
export function pickSituationPlay(rng, bookId, sit, used = {}) {
  const book = PLAYBOOKS[bookId] || PLAYBOOKS[DEFAULT_PLAYBOOK];
  const sc = sit && sit.situationCall;
  if (!sc || !sc.mode) return pickBookPlay(rng, bookId, { ...sit, situationCall: null }, used);

  const clk = clockSecondsOf(sit.clock);
  const down = sit.down ?? 1;
  const togo = sit.togo ?? 10;
  const los = sit.los ?? 50;
  const gunPool = TWO_MIN_PACKAGES[book.id] || TWO_MIN_PACKAGES[DEFAULT_PLAYBOOK];

  if (sc.mode === "twoMin") {
    const chunks = needsChunkPass(sit, sc) || needsDeepTdChunk(sit, sc);
    const sidelineClock = needsSidelineClock(sit, sc);
    const eligible = gunPool.filter(
      (p) =>
        !(los <= 5 && (p.type === "screen" || p.type === "pa" || isDeepDrop(p.concept, "gun"))) &&
        !(los >= 82 && DEEP_SHOT_CONCEPTS.has(p.concept)) &&
        !(chunks && isShortChunkExcluded(p)) &&
        !(sidelineClock && !isClockFitConcept(p.concept, los)),
    );
    const activePool = eligible.length ? eligible : gunPool;
    const weighted = activePool.map((p) => {
      let w = 1;
      if (down >= 3 && togo <= 4) w *= p.type === "quick" ? 2.2 : 0.75;
      if (down >= 3 && togo >= 8) w *= p.type === "dropback" ? 2.2 : 0.5;
      if ((sc.timeouts ?? 3) === 0 && SIDELINE_CONCEPTS.has(p.concept)) w *= 2.5;
      if (chunks && SEAM_CHUNK_CONCEPTS.has(p.concept)) w *= 2.5;
      return [p, w];
    });
    const play = rng.weighted(weighted);
    const formation = rng.pick(play.formations);
    const kill = gunPassKill(gunPool, play, sit, sc);
    return playResult(book, play, formation, kill, sit, sc);
  }

  if (sc.mode === "chase") {
    const chunks = needsChunkPass(sit, sc);
    const sidelineClock = needsSidelineClock(sit, sc);
    const eligible = gunPool.filter(
      (p) =>
        !(los <= 5 && (p.type === "screen" || p.type === "pa" || isDeepDrop(p.concept, "gun"))) &&
        !(los >= 82 && DEEP_SHOT_CONCEPTS.has(p.concept)) &&
        !(chunks && isShortChunkExcluded(p)) &&
        !(sidelineClock && !isClockFitConcept(p.concept, los)),
    );
    const activePool = eligible.length ? eligible : gunPool;
    const weighted = [];
    for (const p of activePool) {
      let w = 1;
      if (down >= 3 && togo <= 4) w *= p.type === "quick" ? 2.0 : 0.75;
      if (down >= 3 && togo >= 8) w *= p.type === "dropback" ? 2.2 : 0.45;
      if (clk <= 180 && (sc.timeouts ?? 3) === 0 && SIDELINE_CONCEPTS.has(p.concept)) w *= 2.0;
      if (chunks && SEAM_CHUNK_CONCEPTS.has(p.concept)) w *= 2.5;
      weighted.push([p, w]);
    }
    // Comebacks stay in the gun: spread books can sprinkle shotgun RPOs and
    // bubble screens above 5:00 (never inside own 5, never on 3rd & long,
    // never at or under 5:00), never under-center PA.
    if (clk > 300) {
      for (const p of book.plays) {
        const gunOnly = p.formations.filter((f) => FORMATIONS[f] && FORMATIONS[f].qb === "gun");
        if (!gunOnly.length) continue;
        if (down >= 3 && togo >= 8) continue;
        if (los <= 5 && (p.type === "screen" || isDeepDrop(p.concept, "gun"))) continue;
        if ((p.type === "rpo" && p.concept !== "shovel") || p.concept === "bubbleScreen") {
          weighted.push([{ ...p, formations: gunOnly }, 0.45]);
        }
      }
    }
    const play = rng.weighted(weighted);
    const formation = rng.pick(play.formations);
    const kill = gunPassKill(gunPool, play, sit, sc);
    return playResult(book, play, formation, kill, sit, sc);
  }

  if (sc.mode === "fourMin") {
    const backedUp = los <= 10;
    const passingDown = down >= 3 && togo >= 4;
    const fourthShort = down === 4 && togo <= 2;
    const runProb = passingDown ? 0.15 : fourthShort ? 0.45 : backedUp ? 0.78 : 0.65;
    const passPool = FOUR_MIN_PASSES[book.id] || FOUR_MIN_PASSES[DEFAULT_PLAYBOOK];

    if (rng.chance(runProb)) {
      const runPlay = fourMinRunPlay(book);
      const formation = rng.pick(runPlay.formations);
      const kill = fourMinKill(passPool, runPlay, formation, sit);
      return playResult(book, runPlay, formation, kill, sit, sc);
    }

    const weighted = passPool
      .filter(
        (p) =>
          p.type !== "trick" &&
          !DEEP_SHOT_CONCEPTS.has(p.concept) &&
          !(los <= 5 && (p.type === "screen" || p.type === "pa" || isDeepDrop(p.concept, "center"))),
      )
      .map((p) => {
        let w = 1;
        if (p.type === "pa") {
          w *= down <= 2 ? 1.35 : 0.4;
        } else if (p.type === "screen") {
          w *= 0.65;
        } else if (passingDown) {
          w *= 1.6;
        }
        return [p, w];
      });
    const play = rng.weighted(weighted);
    const useGun = passingDown && los > 5 && play.gunFormations && play.gunFormations.length;
    const formation = rng.pick(useGun ? play.gunFormations : play.formations);
    const kill = fourMinKill(passPool, play, formation, sit);
    return playResult(book, play, formation, kill, sit, sc);
  }

  return pickBookPlay(rng, bookId, { ...sit, situationCall: null }, used);
}

// Choose a play for the situation, weighted by the book's tendencies.
export function pickBookPlay(rng, bookId, sit, used = {}) {
  if (sit && sit.situationCall && !sit.isTwoPt) return pickSituationPlay(rng, bookId, sit, used);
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
  const shift = play.motion === "shift" || (!play.motion && book.mechanics.includes("shiftSystem") && motionAllowed(formation, "shift"));
  const name = fitPlayName(play.name, { formation, motion: play.motion || null, shift });
  return { formation, p1: play.concept, p2: killFor(book, play), play: { name, type: play.type, condensed: !!play.condensed, motion: play.motion || null, runType: play.runType || null }, book: book.id };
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

// The name a playbook gives a concept when it has its own, fitted to the
// call's formation, personnel, motion, and shift (else the engine's name).
export function bookConceptName(bookId, conceptKey, ctx = {}) {
  const book = PLAYBOOKS[bookId];
  const play = book && book.plays.find((p) => p.concept === conceptKey);
  const raw = play ? play.name : CONCEPTS[conceptKey] ? CONCEPTS[conceptKey].name : conceptKey;
  return fitPlayName(raw, ctx);
}

// The bits of a book the simulation needs for one snap (plain data, so it
// can cross to the oracle worker).
export function bookSetup(bookId, play, formation = null) {
  const book = PLAYBOOKS[bookId];
  if (!book) return null;
  const conceptNames = {};
  for (const p of book.plays) {
    if (!(p.concept in conceptNames)) conceptNames[p.concept] = fitPlayName(p.name, { formation });
  }
  const shift = !!(play && (play.motion === "shift" || (!play.motion && book.mechanics.includes("shiftSystem") && (!formation || motionAllowed(formation, "shift")))));
  const playName = play ? (formation ? fitPlayName(play.name, { formation, motion: play.motion || null, shift }) : play.name) : null;
  return { id: book.id, name: book.displayName, style: book.verbiage.style, formations: book.verbiage.formations, conceptNames, playName, condensed: !!(play && play.condensed), motion: (play && play.motion) || null, runType: (play && play.runType) || null, mods: book.modifiers, mechanics: book.mechanics, motionRate: book.tendencies.motion };
}
