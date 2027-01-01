import { CONCEPTS, fitPlayName, motionAllowed } from "./offense.js";
import { PLAYBOOKS, bookSetup, bookConceptName } from "./playbooks.js";
import { CONCEPT_VALUE } from "./concept-beats.js";
import { beatsSituation } from "./defense.js";
import { MOMENTS } from "./daily-moments.js";

// The plays each playbook calls in the Daily (daily-plan.js plans them,
// game.js draws them). A list of its own: the book's pass plays and about
// ten more engine concepts in the coach's style, so five a day can change
// from one day to the next. PLAYBOOKS stays as it is for Situations, the
// menus and everything else that reads it.
//
// Each play was measured in its book and formations. `clear` is about how
// often one draw of it gives a clear key; `off` lists the spots (see
// dailySpots) where it is too weak to call. `worth` is about what its
// answer is worth (read-ladder.js readWorth, measured over the draws the
// Daily would keep), so a day's five can be balanced.
// `shot: false` keeps a deep call that mostly ends underneath here out of
// the moments that take only shots, and `chase: false` out of the hurry-up
// and comeback moments.

const DEEP = new Set(["verts", "allGoSpecial", "yankee", "burnerPost", "leakShot", "longDig", "overWheel", "paShot", "fleaFlicker"]);
// Dropbacks that usually go downfield, fit for a shot beside the deep calls.
const DOWNFIELD = new Set(["dagger", "zIn", "yCross", "flood"]);
const SIDELINE = new Set(["flood", "smash", "curlFlat", "stick", "daggerStick", "slantFlat"]);

// Concepts whose usual answer looks alike. A day takes one of each group,
// or as many as GROUP_CAP allows.
const GROUPS = {
  clearDig: ["dagger", "zIn"],
  deepCross: ["paBoot", "yankee", "leakShot", "overWheel", "paCrossers", "yCross"],
  slants: ["slantFlat", "lion", "rpoSlants"],
  curl: ["curlFlat", "texas"],
  screens: ["rbScreen", "teScreen", "bubbleScreen"],
  stickSide: ["stick", "daggerStick"],
  postDig: ["zIn", "paShot", "burnerPost", "longDig"],
  rpo: ["rpoSlants", "rpoStick", "shovel"],
};
const GROUP_CAP = { shanahan: { deepCross: 2 }, mcvay: { deepCross: 2 }, johnson: { deepCross: 2 }, reid: { rpo: 2 } };
export const groupCap = (bookId, group) => (GROUP_CAP[bookId] && GROUP_CAP[bookId][group]) || 1;

// Two plays that only work in a few spots against a few coverages. They come
// up about once a week, there and nowhere else, with the front expecting run.
// `coverages` weighs the looks they are drawn against; `yards` is what the
// draw looks for in the answer.
const RARE = {
  shovel: {
    fits: (s) => s.los >= 18 && s.los < 80 && ((s.down === 3 && s.togo <= 3) || (s.down === 2 && s.togo <= 5)),
    yards: 2.5,
    coverages: (s) => (s.down === 3 ? { cover3: 1, cover3Match: 1, cover6: 1 } : { cover3Match: 1, tampa2: 1, cover3: 1 }),
  },
  fleaFlicker: {
    fits: (s) => s.los >= 20 && s.los <= 70 && (s.down === 1 || (s.down === 2 && s.togo <= 10)),
    coverages: () => ({ cover3: 2, simPressure: 1 }),
  },
};
export const RARE_RUN_CREDIBILITY = 0.9;
export const rareYards = (p) => (p.rare && RARE[p.concept].yards) || 0;

// Spots where a concept is weak in every book that calls it.
const OFF = { smash: ["thirdLong"], overWheel: ["redZone"], curlFlat: ["thirdShort"] };

function play(name, concept, formations, type, o = {}) {
  return {
    name, concept, formations, type,
    own: !!(o.own || o.signature),
    signature: !!o.signature,
    weight: o.weight ?? (o.signature ? 2 : o.own ? 1.3 : 1),
    condensed: !!o.condensed,
    motion: o.motion || null,
    off: [...(OFF[concept] || []), ...(o.off || [])],
    beats: !!o.beats,
    rare: !!o.rare,
    clear: o.clear,
    worth: o.worth,
    deep: DEEP.has(concept),
    shot: o.shot ?? (DEEP.has(concept) || DOWNFIELD.has(concept) || type === "pa"),
    chase: o.chase ?? (type !== "screen" && type !== "rpo"),
    sideline: SIDELINE.has(concept),
    groups: Object.keys(GROUPS).filter((g) => GROUPS[g].includes(concept)),
  };
}

const POOLS = {
  shanahan: [
    play("Boot Keeper", "paBoot", ["iPro"], "pa", { signature: true, off: ["redZone"], worth: 0.72, clear: 0.52 }),
    play("Yankee", "yankee", ["iPro"], "pa", { signature: true, beats: true, worth: 0.77, clear: 0.7 }),
    play("Dagger-Stick", "daggerStick", ["ucDoubles"], "dropback", { signature: true, worth: 0.47, clear: 0.4 }),
    play("Burner Post", "burnerPost", ["aceTwins"], "pa", { own: true, worth: 0.84, clear: 0.68 }),
    play("Drift", "drift", ["iPro"], "pa", { own: true, worth: 0.61, clear: 0.61 }),
    play("Shallow", "drive", ["ucDoubles"], "dropback", { own: true, off: ["thirdShort"], worth: 0.61, clear: 0.45 }),
    play("Jet Sweep RB Screen", "rbScreen", ["gunTrey"], "screen", { own: true, motion: "jet", beats: true, worth: 0, clear: 1 }),
    play("Wanda Crossers", "paCrossers", ["wing12"], "pa", { weight: 0.7, worth: 0.82, clear: 0.51 }),
    play("TE Screen", "teScreen", ["iPro"], "screen", { worth: 0, clear: 0.97 }),
    play("Wanda Dig", "longDig", ["aceTwins"], "pa", { weight: 0.7, worth: 0.51, clear: 0.54 }),
    play("Deep Cross", "yCross", ["ucDoubles"], "dropback", { worth: 0.6, clear: 0.56 }),
    play("Smash", "smash", ["gunSplit21"], "dropback", { worth: 0.71, clear: 0.58 }),
    play("Four Verts", "verts", ["ucDoubles"], "dropback", { worth: 0.83, clear: 0.57 }),
    play("Bunch Mesh", "mesh", ["gunBunch"], "dropback", { worth: 0.14, clear: 0.56 }),
    play("Double Slants", "lion", ["ucDoubles"], "quick", { weight: 0.7, worth: 0.05, clear: 0.24 }),
    play("Stick", "stick", ["gunTrey"], "quick", { worth: 0.23, clear: 0.2 }),
  ],
  mcvay: [
    play("13 Leak Shot", "leakShot", ["tight13"], "pa", { signature: true, worth: 0.64, clear: 0.7 }),
    play("Dagger", "dagger", ["ucDoubles"], "dropback", { signature: true, condensed: true, worth: 0.51, clear: 0.43 }),
    play("Over-Wheel", "overWheel", ["aceTwins"], "pa", { signature: true, worth: 0.91, clear: 0.75 }),
    play("Drift", "drift", ["ucDoubles"], "pa", { own: true, condensed: true, worth: 0.71, clear: 0.59 }),
    play("Mesh", "mesh", ["gunBunch"], "dropback", { own: true, condensed: true, worth: 0.32, clear: 0.33 }),
    play("Snap-Motion Slant-Flat", "slantFlat", ["gunTrips"], "quick", { own: true, condensed: true, motion: "jet", beats: true, off: ["thirdShort"], worth: 0.06, clear: 0.29 }),
    play("RB Screen", "rbScreen", ["ucDoubles"], "screen", { own: true, worth: 0, clear: 0.98 }),
    play("Naked Boot", "paBoot", ["aceTwins"], "pa", { off: ["second"], worth: 0.94, clear: 0.44 }),
    play("Mills Shot", "paShot", ["ucDoubles"], "pa", { condensed: true, worth: 0.79, clear: 0.5 }),
    play("Long Dig", "longDig", ["aceTwins"], "pa", { weight: 0.7, worth: 0.4, clear: 0.45 }),
    play("Deep Cross", "yCross", ["ucDoubles"], "dropback", { condensed: true, worth: 0.83, clear: 0.58 }),
    play("13 Drive", "drive", ["tight13"], "dropback", { off: ["thirdShort"], worth: 0.57, clear: 0.65 }),
    play("Smash", "smash", ["ucDoubles"], "dropback", { condensed: true, worth: 0.62, clear: 0.48 }),
    play("TE Screen", "teScreen", ["tight13"], "screen", { worth: 0, clear: 0.95 }),
    play("13 Curl-Flat", "curlFlat", ["tight13"], "dropback", { worth: 0.38, clear: 0.58 }),
    play("Stick", "stick", ["gunTrips"], "quick", { worth: 0.44, clear: 0.1 }),
    play("Flood", "flood", ["gunTrips"], "dropback", { condensed: true, worth: 0.51, clear: 0.32 }),
  ],
  mccarthy: [
    play("Dragon", "slantFlat", ["gunTrips"], "quick", { signature: true, worth: 0.1, clear: 0.33 }),
    play("Lion", "lion", ["gunDoubles"], "quick", { signature: true, worth: 0.11, clear: 0.18 }),
    play("Drive", "drive", ["gunDoubles"], "dropback", { signature: true, off: ["thirdShort"], worth: 0.62, clear: 0.42 }),
    play("Texas", "texas", ["gunDoubles"], "quick", { own: true, beats: true, off: ["redZone"], worth: 0.31, clear: 0.23 }),
    play("Spacing", "spacing", ["gunEmpty"], "quick", { own: true, weight: 0.35, off: ["redZone"], worth: 0.22, clear: 0.15 }),
    play("Smash", "smash", ["gunDoubles"], "dropback", { own: true, off: ["second"], worth: 0.49, clear: 0.44 }),
    play("All-Go", "verts", ["gunTrips"], "dropback", { own: true, chase: false, shot: false, off: ["thirdLong"], worth: 0.38, clear: 0.46 }),
    play("Stick", "stick", ["gunTrips"], "quick", { worth: 0.35, clear: 0.21 }),
    play("Bunch Mesh", "mesh", ["gunBunch"], "dropback", { worth: 0.29, clear: 0.6 }),
    play("Sail", "flood", ["gunTrips"], "dropback", { worth: 0.86, clear: 0.32 }),
    play("Dagger", "dagger", ["gunDoubles"], "dropback", { worth: 0.48, clear: 0.34 }),
    play("F-Cross", "yCross", ["gunFlex12"], "dropback", { worth: 0.78, clear: 0.53 }),
    play("Waggle", "paBoot", ["aceTwins"], "pa", { worth: 0.96, clear: 0.32 }),
    play("Drift", "drift", ["aceTwins"], "pa", { worth: 0.62, clear: 0.61 }),
    play("Mills", "paShot", ["gunSplit21"], "pa", { worth: 0.85, clear: 0.72 }),
    play("HB Screen", "rbScreen", ["gunDoubles"], "screen", { worth: 0, clear: 0.98 }),
  ],
  reid: [
    play("OZ Double-Slant RPO", "rpoSlants", ["gunTrips", "gunTrey"], "rpo", { signature: true, worth: 0.12, clear: 0.8 }),
    play("All-Go Special", "allGoSpecial", ["gunTrips", "gunEmpty", "gunTrey"], "dropback", { signature: true, shot: false, worth: 0.26, clear: 0.43 }),
    play("Z-In", "zIn", ["gunDoubles", "gunTrey", "gunTrips"], "dropback", { signature: true, worth: 0.8, clear: 0.75 }),
    play("IZ Stick RPO", "rpoStick", ["gunTrey", "gunTrips"], "rpo", { own: true, worth: 0.08, clear: 0.68 }),
    play("Bunch Mesh", "mesh", ["gunBunch"], "dropback", { own: true, worth: 0.1, clear: 0.48 }),
    play("Texas", "texas", ["gunDoubles", "gunTrey"], "quick", { own: true, beats: true, worth: 0.3, clear: 0.26 }),
    play("Shovel Option", "shovel", ["gunTrey"], "rpo", { own: true, rare: true, worth: 0, clear: 0.82 }),
    play("Bubble Screen", "bubbleScreen", ["gunTrips", "gunDoubles"], "screen", { own: true, worth: 0, clear: 0.95 }),
    play("Dagger", "dagger", ["gunDoubles", "gunBunch"], "dropback", { worth: 0.56, clear: 0.53 }),
    play("Mills", "paShot", ["gunTrips", "gunTrey"], "pa", { worth: 0.68, clear: 0.6 }),
    play("Deep Cross", "yCross", ["gunFlex12", "gunDoubles"], "dropback", { worth: 0.64, clear: 0.47 }),
    play("Flood", "flood", ["gunBunch", "gunTrey", "gunTrips"], "dropback", { worth: 0.61, clear: 0.51 }),
    play("Smash", "smash", ["gunDoubles", "gunTrips", "gunTrey"], "dropback", { worth: 0.43, clear: 0.42 }),
    play("Boot", "paBoot", ["aceTwins", "gunFlex12"], "pa", { off: ["redZone"], worth: 0.98, clear: 0.38 }),
    play("Drift", "drift", ["gunTrey", "wing12"], "pa", { worth: 0.6, clear: 0.4 }),
    play("Drive", "drive", ["gunFlex12", "gunDoubles"], "dropback", { worth: 0.45, clear: 0.37 }),
    play("RB Screen", "rbScreen", ["gunTrips", "gunDoubles"], "screen", { worth: 0, clear: 0.98 }),
  ],
  johnson: [
    play("Long-Fake Dig", "longDig", ["aceTwins"], "pa", { signature: true, worth: 0.52, clear: 0.56 }),
    play("PA Crossers", "paCrossers", ["iPro"], "pa", { signature: true, worth: 0.8, clear: 0.74 }),
    play("Flea Flicker", "fleaFlicker", ["ucDoubles"], "trick", { signature: true, rare: true, worth: 1.53, clear: 0.53 }),
    play("Shift Slant-Flat", "slantFlat", ["gunTrips"], "quick", { own: true, off: ["thirdShort"], worth: 0.16, clear: 0.45 }),
    play("Boot Flood", "paBoot", ["aceTwins"], "pa", { own: true, off: ["redZone"], worth: 0.81, clear: 0.37 }),
    play("Stick", "stick", ["gunTrips"], "quick", { own: true, worth: 0.34, clear: 0.21 }),
    play("TE Screen", "teScreen", ["aceTwins"], "screen", { own: true, worth: 0, clear: 0.93 }),
    play("PA Mills", "paShot", ["aceTwins"], "pa", { worth: 0.73, clear: 0.58 }),
    play("PA Drift", "drift", ["wing12"], "pa", { worth: 0.83, clear: 0.55 }),
    play("RB Screen", "rbScreen", ["ucDoubles"], "screen", { worth: 0, clear: 1 }),
    play("Deep Cross", "yCross", ["ucDoubles"], "dropback", { worth: 0.72, clear: 0.51 }),
    play("Dagger", "dagger", ["gunTrey"], "dropback", { worth: 0.46, clear: 0.55 }),
    play("Drive", "drive", ["tight13"], "dropback", { off: ["thirdShort"], worth: 0.53, clear: 0.54 }),
    play("Smash", "smash", ["gunTrey"], "dropback", { worth: 0.18, clear: 0.65 }),
    play("Mesh", "mesh", ["gunBunch"], "dropback", { worth: 0.14, clear: 0.54 }),
    play("Curl-Flat", "curlFlat", ["tight13"], "dropback", { worth: 0.45, clear: 0.65 }),
    play("Four Verts", "verts", ["gunDoubles"], "dropback", { off: ["thirdLong"], worth: 1.03, clear: 0.59 }),
    play("Texas", "texas", ["tight13"], "quick", { off: ["redZone"], worth: 0.25, clear: 0.26 }),
  ],
};

// Per book and formation, the book's own passes that keep their shape there.
const KILLS = {
  shanahan: {
    aceTwins: ["paBoot", "yankee", "burnerPost", "drift", "daggerStick", "drive"],
    gunBunch: ["yankee", "burnerPost", "drift"],
    gunSplit21: ["paBoot", "yankee", "burnerPost", "drift", "daggerStick", "drive"],
    gunTrey: ["yankee", "burnerPost", "drift"],
    iPro: ["paBoot", "yankee", "burnerPost", "drift", "daggerStick", "drive"],
    ucDoubles: ["paBoot", "yankee", "burnerPost", "drift", "daggerStick", "drive"],
    wing12: ["yankee", "burnerPost", "drift"],
  },
  mcvay: {
    aceTwins: ["drift", "dagger", "mesh", "overWheel", "slantFlat"],
    gunBunch: ["drift", "dagger", "overWheel", "slantFlat"],
    gunTrips: ["drift", "dagger", "overWheel", "slantFlat"],
    tight13: ["leakShot", "drift", "dagger", "mesh", "overWheel", "slantFlat"],
    ucDoubles: ["drift", "dagger", "mesh", "overWheel", "slantFlat"],
  },
  mccarthy: {
    aceTwins: ["slantFlat", "lion", "texas", "drive", "smash", "verts"],
    gunBunch: ["slantFlat", "lion", "texas", "smash", "verts"],
    gunDoubles: ["slantFlat", "lion", "texas", "drive", "smash", "verts"],
    gunEmpty: ["slantFlat", "lion", "spacing", "drive", "smash", "verts"],
    gunFlex12: ["slantFlat", "lion", "texas", "drive", "smash", "verts"],
    gunSplit21: ["slantFlat", "lion", "texas", "drive", "smash", "verts"],
    gunTrips: ["slantFlat", "lion", "texas", "smash", "verts"],
  },
  reid: {
    aceTwins: ["mesh", "texas", "zIn"],
    gunBunch: ["allGoSpecial", "texas", "zIn"],
    gunDoubles: ["mesh", "texas", "zIn"],
    gunEmpty: ["allGoSpecial", "mesh", "zIn"],
    gunFlex12: ["mesh", "texas", "zIn"],
    gunTrey: ["allGoSpecial", "texas", "zIn"],
    gunTrips: ["allGoSpecial", "texas", "zIn"],
    wing12: ["allGoSpecial", "texas", "zIn"],
  },
  johnson: {
    aceTwins: ["slantFlat", "longDig", "paBoot"],
    gunBunch: ["slantFlat", "longDig", "paCrossers", "stick"],
    gunDoubles: ["slantFlat", "longDig", "paBoot"],
    gunTrey: ["slantFlat", "longDig", "paCrossers", "stick"],
    gunTrips: ["slantFlat", "longDig", "paCrossers", "stick"],
    iPro: ["slantFlat", "longDig", "paBoot"],
    tight13: ["slantFlat", "paCrossers", "stick"],
    ucDoubles: ["slantFlat", "longDig", "paBoot"],
    wing12: ["slantFlat", "longDig", "paCrossers", "stick"],
  },
};

// Added plays that keep their shape as a kill from each formation, for the
// spots where none of the book's own fits.
const SPARE_KILLS = {
  shanahan: {
    aceTwins: ["longDig", "yCross", "smash", "verts", "mesh"],
    gunBunch: ["paCrossers", "longDig", "smash", "verts"],
    gunSplit21: ["longDig", "smash", "verts"],
    gunTrey: ["paCrossers", "longDig", "smash", "verts"],
    iPro: ["longDig", "smash", "verts"],
    ucDoubles: ["longDig", "yCross", "smash", "verts", "mesh"],
    wing12: ["paCrossers", "longDig", "smash", "verts"],
  },
  mcvay: {
    aceTwins: ["paBoot", "paShot", "longDig", "yCross", "drive", "smash", "curlFlat"],
    gunBunch: ["paShot", "longDig", "smash", "curlFlat", "flood"],
    gunTrips: ["paShot", "longDig", "smash", "curlFlat", "flood"],
    tight13: ["paShot", "yCross", "drive", "smash", "curlFlat", "flood"],
    ucDoubles: ["paBoot", "paShot", "longDig", "yCross", "drive", "smash", "curlFlat"],
  },
  mccarthy: {
    aceTwins: ["mesh", "dagger", "yCross", "paBoot", "drift", "paShot"],
    gunBunch: ["flood", "dagger", "drift", "paShot"],
    gunDoubles: ["mesh", "dagger", "yCross", "paBoot", "drift", "paShot"],
    gunEmpty: ["mesh", "flood", "dagger", "yCross"],
    gunFlex12: ["mesh", "dagger", "yCross", "paBoot", "drift", "paShot"],
    gunSplit21: ["dagger", "paBoot", "drift", "paShot"],
    gunTrips: ["flood", "dagger", "drift", "paShot"],
  },
  reid: {
    aceTwins: ["dagger", "paShot", "yCross", "smash", "paBoot", "drift", "drive"],
    gunBunch: ["dagger", "paShot", "flood", "smash", "drift"],
    gunDoubles: ["dagger", "paShot", "yCross", "smash", "paBoot", "drift", "drive"],
    gunEmpty: ["dagger", "yCross", "flood", "smash", "drive"],
    gunFlex12: ["dagger", "paShot", "yCross", "smash", "paBoot", "drift", "drive"],
    gunTrey: ["dagger", "paShot", "flood", "smash", "drift"],
    gunTrips: ["dagger", "paShot", "flood", "smash", "drift"],
    wing12: ["dagger", "paShot", "flood", "smash", "drift"],
  },
  johnson: {
    aceTwins: ["paShot", "drift", "yCross", "dagger", "drive", "smash", "mesh", "curlFlat", "verts"],
    gunBunch: ["paShot", "drift", "dagger", "smash", "curlFlat", "verts"],
    gunDoubles: ["paShot", "drift", "yCross", "dagger", "drive", "smash", "mesh", "curlFlat", "verts"],
    gunTrey: ["paShot", "drift", "dagger", "smash", "curlFlat", "verts"],
    gunTrips: ["paShot", "drift", "dagger", "smash", "curlFlat", "verts"],
    iPro: ["paShot", "drift", "dagger", "drive", "smash", "curlFlat", "verts"],
    tight13: ["paShot", "drift", "yCross", "dagger", "drive", "smash", "mesh", "curlFlat"],
    ucDoubles: ["paShot", "drift", "yCross", "dagger", "drive", "smash", "mesh", "curlFlat", "verts"],
    wing12: ["paShot", "drift", "dagger", "smash", "curlFlat", "verts"],
  },
};

export const dailyPlays = (bookId) => (Object.prototype.hasOwnProperty.call(POOLS, bookId) ? POOLS[bookId] : null);
export const dailyPlay = (bookId, concept) => (dailyPlays(bookId) || []).find((p) => p.concept === concept) || null;

// The spots a situation is: one for its down and distance, and one more
// when the ball is backed up or in the red zone.
export function dailySpots({ down, togo, los }) {
  const spots = [down === 1 ? "first10" : down === 2 ? (togo >= 11 ? "secondLong" : "second") : togo <= 3 ? "thirdShort" : togo >= 8 ? "thirdLong" : "thirdMid"];
  if (los < 18) spots.push("backedUp");
  if (los >= 80) spots.push("redZone");
  return spots;
}

const HEAVY = new Set(["tight13", "iPro"]);
const momentFor = (sit) => MOMENTS[sit.id || (sit.moment && sit.moment.id)];

// The formations a play may be called from here: no heavy sets in a hurry.
export const dailyFormations = (p, sit) => ((momentFor(sit) || {}).stopClock ? p.formations.filter((f) => !HEAVY.has(f)) : p.formations);

// Whether a play may be called in this situation.
export function playFits(p, sit) {
  const moment = momentFor(sit);
  if (moment && moment.stopClock && p.formations.every((f) => HEAVY.has(f))) return false;
  if (moment && moment.only === "shot" && !p.shot) return false;
  if (moment && moment.only === "chase" && !p.chase) return false;
  if (p.rare) return RARE[p.concept].fits(sit);
  const { down, togo, los } = sit;
  const long = (down >= 3 && togo >= 6) || (down === 2 && togo >= 11);
  if ((p.type === "screen" || p.type === "rpo") && long) return false;
  if (p.type === "quick" && ((down >= 3 && togo >= 8) || (down === 2 && togo >= 11))) return false;
  if (p.type === "rpo" && los >= 80) return false;
  if (p.type === "screen" && los < 18) return false;
  if (!p.off.length) return true;
  return !dailySpots(sit).some((s) => p.off.includes(s) || (s === "thirdMid" && p.off.includes("second")));
}

// The book's own plays that keep their shape as a kill from this formation.
// Given a situation, only those that suit it, or failing any the added
// plays that do; of those, the ones from another family when there are any.
export function dailyKills(bookId, concept, formation, sit = null) {
  const from = (table) => ((table[bookId] && table[bookId][formation]) || []).filter((k) => k !== concept);
  const all = from(KILLS);
  if (!sit) return all;
  const fitting = (list) => list.filter((k) => playFits(dailyPlay(bookId, k), sit));
  let kills = fitting(all);
  if (!kills.length) kills = fitting(from(SPARE_KILLS));
  if (!kills.length) kills = all;
  const other = kills.filter((k) => CONCEPTS[k].family !== CONCEPTS[concept].family);
  return other.length ? other : kills;
}

// What the Daily calls a concept in this book.
export function dailyConceptName(bookId, concept, ctx = {}) {
  const p = dailyPlay(bookId, concept);
  return p && !p.own ? fitPlayName(p.name, ctx) : bookConceptName(bookId, concept, ctx);
}

// A planned call as the package game.js buildScenario takes.
export function dailyPackage(bookId, { concept, formation, kill }) {
  const p = dailyPlay(bookId, concept);
  const shift = p.motion === "shift" || (!p.motion && PLAYBOOKS[bookId].mechanics.includes("shiftSystem") && motionAllowed(formation, "shift"));
  const name = fitPlayName(p.name, { formation, motion: p.motion, shift });
  return { formation, p1: concept, p2: kill, play: { name, type: p.type, condensed: p.condensed, motion: p.motion, runType: null }, book: bookId };
}

// bookSetup with the Daily's names for the concepts the book doesn't carry.
export function dailyBookSetup(bookId, call, formation) {
  const setup = bookSetup(bookId, call, formation);
  const plays = dailyPlays(bookId);
  if (!setup || !plays) return setup;
  for (const p of plays) if (!(p.concept in setup.conceptNames)) setup.conceptNames[p.concept] = fitPlayName(p.name, { formation });
  return setup;
}

// A coverage the concept is worth less than `least` against is left out.
export const COVERAGE_FIT = { least: 0.4 };

// The coverages to draw from for a play: the situation's odds leaned toward
// the ones it is worth more against (concept-beats.js). `narrow` keeps only
// those it beats. A coverage already seen today is less likely.
export function dailyCoverages(calls, p, sit, seen = [], narrow = false) {
  let menu;
  const row = CONCEPT_VALUE[beatsSituation(sit)][p.concept];
  if (p.rare) {
    const only = RARE[p.concept].coverages(sit);
    menu = calls.filter(([k]) => only[k]).map(([k]) => [k, only[k]]);
  } else if (!row) menu = calls;
  else if (narrow || p.beats) {
    const values = Object.values(row);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    menu = calls.filter(([k]) => row[k] >= mean);
  } else {
    let keep = calls.filter(([k]) => row[k] >= COVERAGE_FIT.least);
    if (keep.length < 3) keep = [...calls].sort((a, b) => row[b[0]] - row[a[0]]).slice(0, 4);
    menu = keep.map(([k, w]) => [k, w * row[k] * row[k]]);
  }
  if (!menu.length) menu = calls;
  return menu.map(([k, w]) => [k, seen.includes(k) ? w * 0.35 : w]);
}
