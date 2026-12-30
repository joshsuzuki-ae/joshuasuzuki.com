import { createRng } from "./rng.js";
import { CONCEPTS } from "./offense.js";
import { COVERAGES, FAMILY_NAMES, isMan, beatsSituation } from "./defense.js";
import { CONCEPT_VALUE } from "./concept-beats.js";
import { momentOf, momentTips } from "./daily-moments.js";
import { dailyPlay, dailyCoverages, dailyConceptName } from "./daily-plays.js";

// The coach's tip on a planned Daily snap. It says only what the odds the
// snap's coverage is drawn from (daily-plays.js dailyCoverages) bear out,
// advises a kill only where the concept table has it worth more, and reads
// nothing of the coverage actually drawn. It is picked from a stream of its
// own, seeded by the snap's seed, so the draw's dice stay as they were.

// The rare plays face a few coverages only. Their tip is about the play.
export const RARE_TIPS = {
  shovel: "Be ready early: flip it to the tight end as he crosses under.",
  fleaFlicker: "We're taking our shot. Wait for the pitch back, then look deep to the post or the go.",
};

// How these plays' answers fell over 1,750 measured Daily snaps.
// Released at 2 s or later about nine times in ten.
const PATIENT = new Set(["burnerPost", "leakShot", "longDig", "overWheel", "paCrossers", "paShot", "yankee", "dagger", "daggerStick", "flood"]);
// Released before 2 s more than nine times in ten.
const EARLY = new Set(["stick", "slantFlat", "lion", "spacing", "mesh", "drift"]);
// Ten air yards or more about nine times in ten.
const DOWNFIELD = new Set(["burnerPost", "leakShot", "longDig", "overWheel", "paCrossers", "paShot", "yankee", "paBoot", "drift", "dagger", "flood", "yCross", "zIn", "curlFlat"]);
// Past the sticks in the air on third down about nine times in ten.
const PAST_STICKS = new Set(["burnerPost", "leakShot", "overWheel", "paCrossers", "paShot", "yankee", "paBoot", "drift", "dagger", "daggerStick", "drive", "flood", "yCross", "zIn", "smash", "stick", "texas"]);

// A shown rate is said when the drawn one is at least this share of it, and
// a leading family when no other is drawn much more often.
const SUPPORT = 0.8;
const CLOSE = 0.05;
const PRESSURE = 0.22;
const SIM = 0.06;
// What a kill has to gain in the concept table, and how often its look comes.
const KILL_GAIN = 0.05;
const KILL_ODDS = 0.1;

const oneHigh = (k) => String(COVERAGES[k].shell) === "1";
const twoHigh = (k) => String(COVERAGES[k].shell) === "2";
const noTwoHigh = (k) => !twoHigh(k) && !COVERAGES[k].fake;
const pressure = (k) => !!COVERAGES[k].pressure;
const family = (k) => FAMILY_NAMES[COVERAGES[k].family === "FZ" ? "C3" : COVERAGES[k].family];
const share = (odds, f) => odds.reduce((a, [k, p]) => a + (f(k) ? p : 0), 0);

const LOOKS = {
  "Cover 0": (k) => COVERAGES[k].family === "C0",
  "Cover 1": (k) => COVERAGES[k].family === "C1",
  "Cover 2": (k) => COVERAGES[k].family === "C2",
  "Cover 3": (k) => COVERAGES[k].family === "C3",
  "Cover 4": (k) => COVERAGES[k].family === "C4",
  man: isMan,
  zone: (k) => !isMan(k),
  blitz: pressure,
  "single-high": oneHigh,
};
const looksOf = (concept) => {
  const t = (CONCEPTS[concept].beats || "").toLowerCase();
  return Object.keys(LOOKS).filter((term) => t.includes(term.toLowerCase()));
};

// Whether a kill is worth more than the call against a look, over every
// coverage of that look and over the ones this snap can draw.
export function killWorthIt(concept, kill, term, sit, odds) {
  const table = CONCEPT_VALUE[beatsSituation(sit)];
  const call = table[concept];
  const other = table[kill];
  const is = LOOKS[term];
  if (!call || !other || !is) return false;
  const all = Object.keys(call).filter((k) => COVERAGES[k] && is(k));
  const often = share(odds, is);
  if (!all.length || often < KILL_ODDS) return false;
  const gain = all.reduce((a, k) => a + other[k] - call[k], 0) / all.length;
  const here = odds.reduce((a, [k, p]) => a + (is(k) ? p * (other[k] - call[k]) : 0), 0) / often;
  return gain > KILL_GAIN && here > KILL_GAIN;
}

// The moment's tips that hold for this play and these odds, in the order
// daily-moments.js lists them.
function ownTips(sc, odds) {
  const tips = momentTips(sc);
  const screen = !!sc.play && sc.play.type === "screen";
  const holds = {
    backedUp: [PATIENT.has(sc.concept), !PATIENT.has(sc.concept) && DOWNFIELD.has(sc.concept), share(odds, oneHigh) >= 0.65],
    redZone: [!screen && share(odds, isMan) >= 0.4],
    beforeHalf: [!screen && share(odds, twoHigh) >= 0.55],
    twoMinute: [!screen && share(odds, twoHigh) >= 0.55],
    sealWin: [share(odds, noTwoHigh) >= 0.7 && share(odds, pressure) >= PRESSURE],
  }[sc.moment.id] || [];
  return tips.filter((_, i) => holds[i]);
}

// What is left to say when nothing else holds: the shell both the shown and
// the drawn odds favor, or how the play usually goes.
function spareTip(sc, odds) {
  const both = (f, least) => share(odds, f) >= least && share(sc.tendencies.calls, f) >= least - CLOSE;
  if (both(oneHigh, 0.65)) return "Expect one safety deep here most of the time.";
  if (both(twoHigh, 0.55)) return "Expect two safeties deep here more often than not.";
  if (PATIENT.has(sc.concept)) return "This one takes time. Be patient and let it develop.";
  if (EARLY.has(sc.concept) && sc.moment.id !== "backedUp") return "This one comes open early. Be ready to let it go.";
  if (DOWNFIELD.has(sc.concept)) return "This one usually goes downfield. Keep your eyes there.";
  return null;
}

// Every tip that may be said on this snap: { own, general, spare }.
export function dailyTipChoices(sc, drawn) {
  const play = dailyPlay(sc.book, sc.concept);
  const menu = drawn || (play ? dailyCoverages(sc.tendencies.calls, play, sc) : sc.tendencies.calls);
  const total = menu.reduce((a, [, w]) => a + w, 0);
  const odds = menu.map(([k, w]) => [k, w / total]);
  if (RARE_TIPS[sc.concept]) return { own: [RARE_TIPS[sc.concept]], general: [], spare: null };

  const tend = sc.tendencies;
  const general = [];
  const [top, shown] = tend.families[0];
  const real = share(odds, (k) => family(k) === top);
  const leads = Object.values(FAMILY_NAMES).every((f) => f === top || share(odds, (k) => family(k) === f) <= real + CLOSE);
  if (leads && real >= SUPPORT * shown) general.push(`They love ${top} here: ${Math.round(shown * 100)}% of the time.`);
  const blitz = share(odds, pressure);
  if (tend.blitz > PRESSURE && blitz > PRESSURE && blitz >= SUPPORT * tend.blitz) general.push(`Watch for pressure: they bring it ${Math.round(tend.blitz * 100)}% of the time in this spot.`);
  if (tend.sim > SIM && share(odds, (k) => !!COVERAGES[k].fake) > SIM) general.push("They like to show six and drop out. Count who's really coming.");

  if (sc.kill && CONCEPTS[sc.kill]) {
    const base = looksOf(sc.concept);
    const term = looksOf(sc.kill).find((t) => !base.includes(t));
    const kill = dailyPlay(sc.book, sc.kill);
    const only = (momentOf(sc) || {}).only;
    const fits = only === "shot" ? !!(kill && kill.shot) : only === "chase" ? !!(kill && kill.chase) : true;
    if (term && fits && killWorthIt(sc.concept, sc.kill, term, sc, odds)) {
      general.push(`If it's ${term}, don't be afraid to kill to ${dailyConceptName(sc.book, sc.kill, { formation: sc.formation })}.`);
    }
  }
  if (sc.down === 3 && PAST_STICKS.has(sc.concept)) general.push(`It's 3rd and ${Math.round(sc.togo)}: get it past the sticks.`);
  return { own: ownTips(sc, odds), general, spare: spareTip(sc, odds) };
}

// `drawn`: the [coverage, weight] pairs the snap's coverage came from. Null
// when there is nothing true to say; the sheet then shows no tip.
export function dailyTip(sc, drawn) {
  const { own, general, spare } = dailyTipChoices(sc, drawn);
  const dice = createRng(`tip:${sc.seed}`);
  if (own.length && (!general.length || dice.chance(0.5))) return dice.pick(own);
  return general.length ? dice.pick(general) : spare;
}
