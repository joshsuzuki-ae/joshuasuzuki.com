import { CONCEPTS, fitPlayName, motionAllowed } from "./offense.js";
import { PLAYBOOKS, bookSetup } from "./playbooks.js";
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
// dailySpots) where it is too weak to call. `worth` overrides the concept's.
// `shot: false` keeps a deep call that mostly ends underneath here out of
// the moments that take only shots.

const DEEP = new Set(["verts", "allGoSpecial", "yankee", "burnerPost", "leakShot", "longDig", "overWheel", "paShot", "fleaFlicker"]);
// Dropbacks that usually go downfield, fit for a shot beside the deep calls.
const DOWNFIELD = new Set(["dagger", "zIn", "yCross", "smash", "flood"]);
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

// About what a concept's answer is worth (read-ladder.js readWorth), so a
// day's five can be balanced.
const WORTH = {
  allGoSpecial: 0.5, bubbleScreen: 0, burnerPost: 0.58, curlFlat: 0.4, dagger: 0.56, daggerStick: 0.41, drift: 0.62,
  drive: 0.4, fleaFlicker: 1.5, flood: 0.62, leakShot: 0.62, lion: 0.2, longDig: 0.62, mesh: 0.42, overWheel: 0.88,
  paBoot: 0.68, paCrossers: 0.85, paShot: 0.72, rbScreen: 0, rpoSlants: 0, rpoStick: 0.09, shovel: 0, slantFlat: 0.12,
  smash: 0.68, spacing: 0.19, stick: 0.32, teScreen: 0, texas: 0.5, verts: 0.88, yCross: 0.66, yankee: 0.95, zIn: 0.71,
};

// Two plays that only work in a few spots against a few coverages. They come
// up about once a week, there and nowhere else, with the front expecting run.
// `coverages` weighs the looks they are drawn against.
const RARE = {
  shovel: {
    fits: (s) => s.los >= 18 && s.los < 80 && ((s.down === 3 && s.togo <= 3) || (s.down === 2 && s.togo <= 5)),
    coverages: (s) => (s.down === 3 ? { cover3: 1, cover3Match: 1, cover6: 1 } : { cover3Match: 1, tampa2: 1, cover3: 1 }),
  },
  fleaFlicker: {
    fits: (s) => s.los >= 20 && s.los <= 70 && (s.down === 1 || (s.down === 2 && s.togo <= 10)),
    coverages: () => ({ cover3: 2, simPressure: 1 }),
  },
};
export const RARE_RUN_CREDIBILITY = 0.9;

// Spots where a concept is weak in every book that calls it.
const OFF = { dagger: ["redZone"], overWheel: ["redZone"], smash: ["thirdLong"] };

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
    worth: o.worth ?? WORTH[concept],
    deep: DEEP.has(concept),
    shot: o.shot ?? (DEEP.has(concept) || DOWNFIELD.has(concept) || type === "pa"),
    sideline: SIDELINE.has(concept),
    groups: Object.keys(GROUPS).filter((g) => GROUPS[g].includes(concept)),
  };
}

const POOLS = {
  shanahan: [
    play("Boot Keeper", "paBoot", ["iPro"], "pa", { signature: true, clear: 0.53 }),
    play("Yankee", "yankee", ["iPro"], "pa", { signature: true, beats: true, clear: 0.8 }),
    play("Dagger-Stick", "daggerStick", ["ucDoubles"], "dropback", { signature: true, clear: 0.59 }),
    play("Burner Post", "burnerPost", ["aceTwins"], "pa", { own: true, clear: 0.91 }),
    play("Drift", "drift", ["iPro"], "pa", { own: true, clear: 0.82 }),
    play("Shallow", "drive", ["ucDoubles"], "dropback", { own: true, clear: 0.52 }),
    play("Jet Sweep RB Screen", "rbScreen", ["gunTrey"], "screen", { own: true, motion: "jet", beats: true, clear: 0.67 }),
    play("Wanda Crossers", "paCrossers", ["wing12"], "pa", { weight: 0.7, clear: 0.65 }),
    play("TE Screen", "teScreen", ["iPro"], "screen", { clear: 0.8 }),
    play("Wanda Dig", "longDig", ["aceTwins"], "pa", { shot: false, weight: 0.7, clear: 0.66 }),
    play("Deep Cross", "yCross", ["ucDoubles"], "dropback", { clear: 0.6 }),
    play("Smash", "smash", ["gunSplit21"], "dropback", { shot: false, clear: 0.7 }),
    play("Four Verts", "verts", ["ucDoubles"], "dropback", { off: ["thirdLong"], clear: 0.67 }),
    play("Bunch Mesh", "mesh", ["gunBunch"], "dropback", { clear: 0.68 }),
    play("Double Slants", "lion", ["ucDoubles"], "quick", { weight: 0.7, clear: 0.52 }),
    play("Stick", "stick", ["gunTrey"], "quick", { clear: 0.63 }),
  ],
  mcvay: [
    play("13 Leak Shot", "leakShot", ["tight13"], "pa", { signature: true, clear: 0.69 }),
    play("Dagger", "dagger", ["ucDoubles"], "dropback", { signature: true, condensed: true, clear: 0.61 }),
    play("Over-Wheel", "overWheel", ["aceTwins"], "pa", { signature: true, clear: 0.81 }),
    play("Drift", "drift", ["ucDoubles"], "pa", { own: true, condensed: true, clear: 0.87 }),
    play("Mesh", "mesh", ["gunBunch"], "dropback", { own: true, condensed: true, clear: 0.49 }),
    play("Snap-Motion Slant-Flat", "slantFlat", ["gunTrips"], "quick", { own: true, condensed: true, motion: "jet", off: ["backedUp"], beats: true, clear: 0.33 }),
    play("RB Screen", "rbScreen", ["ucDoubles"], "screen", { own: true, clear: 0.79 }),
    play("Naked Boot", "paBoot", ["aceTwins"], "pa", { clear: 0.6 }),
    play("Mills Shot", "paShot", ["ucDoubles"], "pa", { condensed: true, clear: 0.83 }),
    play("Long Dig", "longDig", ["aceTwins"], "pa", { shot: false, weight: 0.7, clear: 0.59 }),
    play("Deep Cross", "yCross", ["ucDoubles"], "dropback", { condensed: true, clear: 0.73 }),
    play("13 Drive", "drive", ["tight13"], "dropback", { clear: 0.61 }),
    play("Smash", "smash", ["ucDoubles"], "dropback", { worth: 0.85, condensed: true, clear: 0.63 }),
    play("TE Screen", "teScreen", ["tight13"], "screen", { clear: 0.8 }),
    play("13 Curl-Flat", "curlFlat", ["tight13"], "dropback", { off: ["thirdShort"], clear: 0.79 }),
    play("Stick", "stick", ["gunTrips"], "quick", { clear: 0.52 }),
    play("Flood", "flood", ["gunTrips"], "dropback", { condensed: true, clear: 0.55 }),
  ],
  mccarthy: [
    play("Dragon", "slantFlat", ["gunTrips"], "quick", { signature: true, clear: 0.43 }),
    play("Lion", "lion", ["gunDoubles"], "quick", { signature: true, clear: 0.41 }),
    play("Drive", "drive", ["gunDoubles"], "dropback", { signature: true, clear: 0.58 }),
    play("Texas", "texas", ["gunDoubles"], "quick", { own: true, beats: true, clear: 0.54 }),
    play("Spacing", "spacing", ["gunEmpty"], "quick", { own: true, weight: 0.35, off: ["redZone"], clear: 0.28 }),
    play("Smash", "smash", ["gunDoubles"], "dropback", { own: true, clear: 0.76 }),
    play("All-Go", "verts", ["gunTrips"], "dropback", { own: true, shot: false, worth: 0.45, off: ["thirdLong"], clear: 0.75 }),
    play("Stick", "stick", ["gunTrips"], "quick", { clear: 0.53 }),
    play("Bunch Mesh", "mesh", ["gunBunch"], "dropback", { clear: 0.73 }),
    play("Sail", "flood", ["gunTrips"], "dropback", { clear: 0.6 }),
    play("Dagger", "dagger", ["gunDoubles"], "dropback", { clear: 0.6 }),
    play("F-Cross", "yCross", ["gunFlex12"], "dropback", { clear: 0.72 }),
    play("Waggle", "paBoot", ["aceTwins"], "pa", { clear: 0.47 }),
    play("Drift", "drift", ["aceTwins"], "pa", { clear: 0.95 }),
    play("Mills", "paShot", ["gunSplit21"], "pa", { clear: 0.77 }),
    play("HB Screen", "rbScreen", ["gunDoubles"], "screen", { clear: 0.91 }),
  ],
  reid: [
    play("OZ Double-Slant RPO", "rpoSlants", ["gunTrips", "gunTrey"], "rpo", { signature: true, clear: 0.73 }),
    play("All-Go Special", "allGoSpecial", ["gunTrips", "gunEmpty", "gunTrey"], "dropback", { signature: true, clear: 0.65 }),
    play("Z-In", "zIn", ["gunDoubles", "gunTrey", "gunTrips"], "dropback", { signature: true, clear: 0.63 }),
    play("IZ Stick RPO", "rpoStick", ["gunTrey", "gunTrips"], "rpo", { own: true, clear: 0.81 }),
    play("Bunch Mesh", "mesh", ["gunBunch"], "dropback", { own: true, clear: 0.67 }),
    play("Texas", "texas", ["gunDoubles", "gunTrey"], "quick", { own: true, beats: true, clear: 0.43 }),
    play("Shovel Option", "shovel", ["gunTrey"], "rpo", { own: true, rare: true, clear: 0.68 }),
    play("Bubble Screen", "bubbleScreen", ["gunTrips", "gunDoubles"], "screen", { own: true, clear: 0.78 }),
    play("Dagger", "dagger", ["gunDoubles", "gunBunch"], "dropback", { clear: 0.61 }),
    play("Mills", "paShot", ["gunTrips", "gunTrey"], "pa", { clear: 0.67 }),
    play("Deep Cross", "yCross", ["gunFlex12", "gunDoubles"], "dropback", { clear: 0.68 }),
    play("Flood", "flood", ["gunBunch", "gunTrey", "gunTrips"], "dropback", { clear: 0.48 }),
    play("Smash", "smash", ["gunDoubles", "gunTrips", "gunTrey"], "dropback", { shot: false, worth: 0.8, clear: 0.67 }),
    play("Boot", "paBoot", ["aceTwins", "gunFlex12"], "pa", { clear: 0.57 }),
    play("Drift", "drift", ["gunTrey", "wing12"], "pa", { clear: 0.75 }),
    play("Drive", "drive", ["gunFlex12", "gunDoubles"], "dropback", { clear: 0.55 }),
    play("RB Screen", "rbScreen", ["gunTrips", "gunDoubles"], "screen", { clear: 0.87 }),
  ],
  johnson: [
    play("Long-Fake Dig", "longDig", ["aceTwins"], "pa", { signature: true, clear: 0.62 }),
    play("PA Crossers", "paCrossers", ["iPro"], "pa", { signature: true, clear: 0.63 }),
    play("Flea Flicker", "fleaFlicker", ["ucDoubles"], "trick", { signature: true, rare: true, clear: 0.6 }),
    play("Shift Slant-Flat", "slantFlat", ["gunTrips"], "quick", { own: true, clear: 0.44 }),
    play("Boot Flood", "paBoot", ["aceTwins"], "pa", { own: true, clear: 0.61 }),
    play("Stick", "stick", ["gunTrips"], "quick", { own: true, clear: 0.47 }),
    play("TE Screen", "teScreen", ["aceTwins"], "screen", { own: true, clear: 0.86 }),
    play("PA Mills", "paShot", ["aceTwins"], "pa", { clear: 0.65 }),
    play("PA Drift", "drift", ["wing12"], "pa", { worth: 0.85, clear: 0.75 }),
    play("RB Screen", "rbScreen", ["ucDoubles"], "screen", { clear: 0.85 }),
    play("Deep Cross", "yCross", ["ucDoubles"], "dropback", { clear: 0.66 }),
    play("Dagger", "dagger", ["gunTrey"], "dropback", { clear: 0.71 }),
    play("Drive", "drive", ["tight13"], "dropback", { clear: 0.71 }),
    play("Smash", "smash", ["gunTrey"], "dropback", { clear: 0.75 }),
    play("Mesh", "mesh", ["gunBunch"], "dropback", { clear: 0.57 }),
    play("Curl-Flat", "curlFlat", ["tight13"], "dropback", { off: ["thirdShort"], clear: 0.81 }),
    play("Four Verts", "verts", ["gunDoubles"], "dropback", { off: ["thirdLong"], clear: 0.69 }),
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

// Whether a play may be called in this situation.
export function playFits(p, sit) {
  const moment = MOMENTS[sit.id || (sit.moment && sit.moment.id)];
  if (moment && moment.only === "shot" && !p.shot) return false;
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
export function dailyKills(bookId, concept, formation) {
  const all = ((KILLS[bookId] && KILLS[bookId][formation]) || []).filter((k) => k !== concept);
  const other = all.filter((k) => CONCEPTS[k].family !== CONCEPTS[concept].family);
  return other.length ? other : all;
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
    let keep = calls.filter(([k]) => row[k] >= 0.4);
    if (keep.length < 3) keep = [...calls].sort((a, b) => row[b[0]] - row[a[0]]).slice(0, 4);
    menu = keep.map(([k, w]) => [k, w * row[k] * row[k]]);
  }
  if (!menu.length) menu = calls;
  return menu.map(([k, w]) => [k, seen.includes(k) ? w * 0.35 : w]);
}
