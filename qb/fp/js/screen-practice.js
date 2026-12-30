// Screen practice: a drive where every snap is a screen, for trying the
// screen rule (sim/screen-rules.js). Opened by a link only:
//
//   /qb/fp/?screen=bubble   bubble screen
//   /qb/fp/?screen=rb       running back screen
//   /qb/fp/?screen=te       tight end screen
//   /qb/fp/?screen=1        all three in turn (`?screen=all` is the same)
//   &seed=<anything>        other defenses and dice
//
// To draw a flag, hold the ball most of a second after the receiver turns
// upfield (`turnAt`), then throw to him. Times are seconds after the snap:
//   bubble  on time near 0.8, turns at 1.5, flag near 2.5 (2.4 to 2.7)
//   te      on time near 1.4, turns at 2.1, flag near 2.9 (2.7 to 3.0);
//           the rush gets home soon after
//   rb      on time near 1.7, turns at 2.5, flag near 3.3 (3.1 to 3.4).
//           The rush gets home as he turns, so hold S from the snap (or
//           within the first second) to back straight up and have that time.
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
// so that the throw on time usually works and one held most of a second past
// `turnAt` usually draws a flag. Any other seed deals fresh dice against the
// same coverages.
export const SCREENS = {
  bubble: {
    concept: "bubbleScreen", book: "reid", formation: "gunTrips", name: "Bubble screen", seed: "bubble-1",
    brief: "Every snap is a bubble screen. Throw it on time so he catches it behind the line. Hold it to about 2.5 seconds and the catch draws a flag.",
    coverages: ["cover4", "cover6", "palms", "tampa2"],
    draws: [
      [94859862, "tampa2", 1],
      [569086491, "tampa2", -1],
      [544087943, "tampa2", 1],
      [641098499, "cover3Match", 1],
      [663819808, "cover2", 1],
      [803331153, "tampa2", -1],
      [890979723, "tampa2", 1],
      [843634402, "tampa2", -1],
    ],
  },
  rb: {
    concept: "rbScreen", book: "mcvay", formation: "ucDoubles", name: "RB screen", seed: "rb-1",
    brief: "Every snap is an RB screen. Throw it on time so he catches it behind the line. To draw a flag, back up from the snap and throw near 3.3 seconds.",
    coverages: ["cover2", "tampa2", "cover3Match", "cover4", "cover1Blitz"],
    draws: [
      [839951454, "cover2", 1],
      [32033771, "cover3Match", 1],
      [420259676, "cover2", -1],
      [648552239, "cover3Match", 1],
      [1033720525, "tampa2", -1],
      [970702534, "tampa2", 1],
      [709059550, "cover1Blitz", -1],
      [946453581, "tampa2", 1],
    ],
  },
  te: {
    concept: "teScreen", book: "johnson", formation: "aceTwins", name: "TE screen", seed: "te-1",
    brief: "Every snap is a TE screen. Throw it on time so he catches it behind the line. Hold it to just under 3 seconds and the catch draws a flag.",
    coverages: ["cover3", "cover3Match", "cover4", "tampa2"],
    draws: [
      [545620032, "cover3", -1],
      [824236908, "cover3", 1],
      [381222866, "cover4", -1],
      [710825450, "cover3", 1],
      [389133146, "cover3", -1],
      [53820115, "cover3Match", 1],
      [375849702, "cover3Match", -1],
      [884508284, "cover3", 1],
    ],
  },
};
const ORDER = Object.keys(SCREENS);
const ALL_SEED = "all-1";
const ALIASES = { 1: "all", all: "all", bubble: "bubble", rb: "rb", te: "te" };
const ALL_BRIEF = "Bubble, RB and TE screens in turn. Throw on time so the catch is behind the line. Hold it most of a second after he turns upfield and the catch draws a flag. On the RB screen, back up from the snap to have that time.";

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
