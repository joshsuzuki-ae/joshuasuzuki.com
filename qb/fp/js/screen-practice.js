// Screen practice: a drive where every snap is a screen, for trying the
// screen rule (sim/screen-rules.js). Opened by a link only:
//
//   /qb/fp/?screen=bubble   bubble screen
//   /qb/fp/?screen=rb       running back screen
//   /qb/fp/?screen=te       tight end screen
//   /qb/fp/?screen=1        all three in turn (`?screen=all` is the same)
//   &seed=<anything>        other defenses and dice
//
// To draw a flag, hold the ball about a second after the receiver turns
// upfield (`turnAt`), then throw to him:
//   bubble  turns at 1.5 s, throw near 2.5 s
//   te      turns at 2.0 s, throw near 3.0 s
//   rb      turns at 2.4 s, throw near 3.4 s. The rush gets home near 2.4 s,
//           so back straight up (S) from about 1.3 s to have that time.
//
// It runs in Situations mode (app/situations-flow.js reads `practice` off the
// situation), so nothing of it reaches the Daily or saved progress.
import { createRng } from "../../js/sim/rng.js";
import { buildScenario } from "../../js/sim/game.js";
import { bookPackages } from "../../js/sim/playbooks.js";
import { CENTER_X } from "../../js/sim/field.js";
import { PLAY_CLOCK } from "../../js/sim/series.js";
import { PLAYBOOK_TEAMS } from "../../js/render/teams.js";
import { describeUnlisted } from "./situation-words.js";

// Each screen comes from a playbook and formation that really carry it.
// `draws` are the dice the default seed deals, [seed, coverage, dir], picked
// so that the throw on time usually works and one held about a second past
// `turnAt` usually draws a flag. Any other seed deals fresh dice against the
// same coverages.
export const SCREENS = {
  bubble: {
    concept: "bubbleScreen", book: "reid", formation: "gunTrips", name: "Bubble screen", seed: "bubble-1",
    brief: "Every snap is a bubble screen. Throw it on time, while he's behind the line. Hold it to about 2.5 seconds and the catch draws a flag.",
    coverages: ["cover0", "cover1Dog", "tampa2", "cover6", "cover3", "fireZone"],
    draws: [
      [567395390, "cover1Dog", 1],
      [496984613, "tampa2", -1],
      [391653667, "cover6", 1],
      [840711316, "cover1Dog", -1],
      [498046432, "cover3", -1],
      [509958006, "tampa2", 1],
      [549773057, "cover1Dog", 1],
      [132313285, "cover6", 1],
    ],
  },
  rb: {
    concept: "rbScreen", book: "mcvay", formation: "ucDoubles", name: "RB screen", seed: "rb-1",
    brief: "Every snap is an RB screen. Throw it on time, while he's behind the line. To draw a flag, back up after the drop and throw near 3.4 seconds.",
    coverages: ["cover2", "cover3Match", "cover3", "cover6", "palms"],
    draws: [
      [192182146, "cover3", 1],
      [1027985575, "cover2", -1],
      [627094645, "cover3Match", 1],
      [558384657, "palms", -1],
      [46133523, "cover6", 1],
      [388268344, "cover3", -1],
      [610828115, "cover2", 1],
      [738904540, "cover3Match", -1],
    ],
  },
  te: {
    concept: "teScreen", book: "johnson", formation: "aceTwins", name: "TE screen", seed: "te-1",
    brief: "Every snap is a TE screen. Throw it on time, while he's behind the line. Hold it to about 3 seconds and the catch draws a flag.",
    coverages: ["cover3", "cover3Match", "cover4", "tampa2"],
    draws: [
      [111352559, "cover3", -1],
      [188345215, "cover4", 1],
      [383333010, "cover3Match", -1],
      [444893167, "cover3Match", 1],
      [268613523, "cover3", 1],
      [898005298, "cover3Match", -1],
      [548363262, "cover3Match", 1],
      [241574822, "cover3", 1],
    ],
  },
};
const ORDER = Object.keys(SCREENS);
const ALL_SEED = "all-1";
const ALIASES = { 1: "all", all: "all", bubble: "bubble", rb: "rb", te: "te" };
const ALL_BRIEF = "Bubble, RB and TE screens in turn. Throw on time, while he's behind the line. Hold it a second after he turns upfield and the catch draws a flag.";

export const PRACTICE_START = { quarter: 1, clock: 900, us: 0, them: 0, timeouts: 0, oppTimeouts: 0, los: 35, down: 1, togo: 10, ballX: CENTER_X, running: false, clockStart: "snap", playClock: PLAY_CLOCK.normal };

const packages = {};
export function screenPackage(kind) {
  const d = SCREENS[kind];
  if (!packages[kind]) packages[kind] = bookPackages(d.book).find((p) => p.p1 === d.concept && p.formation === d.formation);
  return packages[kind];
}

export const defaultSeed = (which) => (SCREENS[which] ? SCREENS[which].seed : ALL_SEED);

// Snap `n` of a practice, counted across its drives.
export function practiceScenario(which, seed, n, sit, knobs) {
  const all = which === "all";
  const kind = all ? ORDER[n % ORDER.length] : which;
  const d = SCREENS[kind];
  const dice = createRng(`screen:${which}:${seed}:${n}`);
  const plain = { ...sit, passOnly: true };
  delete plain.situationCall;
  const dealt = seed === defaultSeed(which) && d.draws.length ? d.draws[(all ? Math.floor(n / ORDER.length) : n) % d.draws.length] : null;
  const opts = dealt ? { coverage: dealt[1], dir: dealt[2] } : { coverage: dice.pick(d.coverages) };
  const sc = buildScenario(dice, plain, knobs, { package: screenPackage(kind), ...opts });
  if (dealt) sc.seed = dealt[0];
  sc.tip = null;
  sc.snapCount = 1;
  sc.motion = null;
  return sc;
}

// The situation a link asks for, or null.
export function screenPractice(params) {
  const asked = String((params && params.get("screen")) || "").toLowerCase();
  if (!Object.hasOwn(ALIASES, asked)) return null;
  const which = ALIASES[asked];
  const one = SCREENS[which] || null;
  const seed = params.get("seed") || defaultSeed(which);
  const offense = PLAYBOOK_TEAMS[(one || SCREENS.bubble).book];
  const title = one ? one.name : "All three screens";
  const sit = {
    id: `screen-practice-${which}`,
    kind: "practice",
    category: "two-minute",
    title,
    subtitle: "Screen practice",
    season: null,
    game: "Screen practice",
    date: "",
    offense,
    defense: "SEA",
    need: "td",
    difficulty: 1,
    brief: one ? one.brief : ALL_BRIEF,
    outcome: "",
    start: { ...PRACTICE_START },
    goal: { kind: "win", endQuarter: 4, targetPoints: null, tryChoice: false, singleDrive: true },
    tags: ["practice"],
    practice: { which, seed, scenario: (n, sit, knobs) => practiceScenario(which, seed, n, sit, knobs) },
  };
  describeUnlisted(sit, { name: title, event: sit.game, quarter: "1st", need: "Practice screens" });
  return sit;
}

// The tutorial stays off in practice unless the link asks for it.
export function practiceGuideParams(params) {
  if (!screenPractice(params) || params.has("guide")) return params;
  const quiet = new URLSearchParams(params);
  quiet.set("guide", "0");
  return quiet;
}
