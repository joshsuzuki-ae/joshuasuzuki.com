// The tendencies QB1 tracks, and the public NFL statistic each one is
// compared with.
//
// Player side: every snap gives each trait a value only when the snap offered
// the chance, and with it what that same snap asks of a quarterback with no
// leanings (see observe.js). A trait's lean is what he did minus what was
// expected, over his chances plus `prior` phantom chances, in units of
// `spread`: the spread expected between players. So one sack on one pressured
// dropback reads as "leans toward taking sacks", not "always takes sacks",
// and the estimate sharpens as chances pile up.
//
// For the choices between receivers (depth, time to throw, checkdowns, risk,
// hot throws) the expectation comes from the snap's own options and answer
// key, so nothing here needs refitting when the playbooks or the simulation
// change. `mean` is the expectation only where the snap can't supply one:
// sacks, hard counts, kills and audibles, and tallies saved before
// expectations were kept. `spread`, `prior` and `weight` are judgments about
// players and about how much each trait should count; they don't depend on
// the simulation.
//
// `noise` marks the two measured traits (depth and time to throw; the rest
// are counts of yes or no): how much one chance can differ by luck when the
// snap didn't record it (tallies saved before it was kept).
//
// NFL side: each quarterback's `stat` is expressed in standard deviations
// from the average of the quarterbacks in nfl-qbs.js.
//
// scripts/qb-comparison.test.js holds the comparison to this: a quarterback
// who throws the answer, or any man at his own time, leans nowhere in every
// playbook, and stylized ones land on the right side of each trait.
export const TRAITS = [
  {
    key: "depth",
    label: "Throw depth",
    stat: "airYards",
    mean: 0.44,
    spread: 0.1,
    prior: 1.5,
    noise: 0.09,
    weight: 1,
    more: "pushed the ball downfield",
    less: "kept the ball short",
  },
  {
    key: "tempo",
    label: "Time to throw",
    stat: "timeToThrow",
    mean: 0.42,
    spread: 0.1,
    prior: 1.5,
    noise: 0.09,
    weight: 1,
    more: "held the ball",
    less: "got the ball out fast",
  },
  {
    key: "sack",
    label: "Sacks taken",
    stat: "pressureSackPct",
    mean: 0.12,
    spread: 0.1,
    prior: 5,
    weight: 0.9,
    more: "took sacks when the rush got home",
    less: "got rid of it when the rush got home",
  },
  {
    key: "checkdown",
    label: "Checkdowns",
    stat: "checkdownPct",
    mean: 0.1,
    spread: 0.08,
    prior: 3,
    weight: 0.9,
    more: "took the checkdown",
    less: "passed up the checkdown",
  },
  {
    key: "away",
    label: "Throwaways",
    stat: "throwawayPct",
    mean: 0.04,
    spread: 0.04,
    prior: 8,
    weight: 0.7,
    more: "threw it away rather than force it",
    less: "almost never threw it away",
  },
  {
    key: "risk",
    label: "Risky throws",
    stat: "riskPct",
    mean: 0.14,
    spread: 0.08,
    prior: 5,
    weight: 1,
    more: "tested tight windows",
    less: "kept the ball out of harm's way",
  },
  {
    key: "hot",
    label: "Hot throws",
    stat: "blitzQuickPct",
    mean: 0.6,
    spread: 0.2,
    prior: 2,
    weight: 0.6,
    more: "beat pressure with the hot throw",
    less: "passed up the hot throw against pressure",
  },
  {
    key: "cadence",
    label: "Hard counts",
    stat: "offsidesPer100",
    mean: 0.12,
    spread: 0.12,
    prior: 5,
    weight: 0.35,
    more: "worked the hard count",
    less: "kept the cadence plain",
  },
  {
    // Kills and audibles aren't charted in any public data, so this one is
    // tracked and shown but takes no part in the match.
    key: "checks",
    label: "Kills & audibles",
    stat: null,
    mean: 0.1,
    spread: 0.1,
    prior: 5,
    weight: 0,
    more: "changed the play at the line",
    less: "ran what was called",
  },
];

// Beside the habits, how well he played: how often he threw the right read on
// time, set against how efficient each quarterback was (expected points added
// per dropback). It isn't a habit, so it has no "more" or "less" to name; it
// decides the match when no habit is clear and shares in it when one is.
export const EFFICIENCY = { key: "efficiency", label: "Right read on time", stat: "epaPerDropback" };

export const TRAIT_KEYS = TRAITS.map((t) => t.key);
export const MATCH_TRAITS = TRAITS.filter((t) => t.stat);

// No estimate is pushed past this many spreads from the middle.
export const Z_LIMIT = 2.5;
