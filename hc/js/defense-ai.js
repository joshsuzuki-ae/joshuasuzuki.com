import { tendencies } from "../../qb/js/sim/game.js";
import { COVERAGES } from "../../qb/js/sim/defense.js";
import { FORMATIONS } from "../../qb/js/sim/offense.js";
import { clamp } from "../../qb/js/sim/geom.js";
import { playOf, runSide } from "./call.js";
import { isRun } from "./install.js";
import { conceptFits } from "./matchups.js";

// The defensive coordinator. He keeps a book on the coach's calls (run or
// pass by down and distance, by personnel, and under center or in the gun),
// matches personnel, and leans his coverage and pressure on what he expects.

const BUCKETS = {
  "1st": { label: "1st down", prior: 0.5 },
  "2S": { label: "2nd & short", prior: 0.62 },
  "2M": { label: "2nd & medium", prior: 0.46 },
  "2L": { label: "2nd & long", prior: 0.27 },
  "3S": { label: "3rd & short", prior: 0.55 },
  "3M": { label: "3rd & medium", prior: 0.16 },
  "3L": { label: "3rd & long", prior: 0.07 },
  "4S": { label: "4th & short", prior: 0.5 },
  "4L": { label: "4th & long", prior: 0.06 },
};
const PERSONNEL_LEAN = { 10: -0.2, 11: -0.07, 12: 0.1, 13: 0.17, 21: 0.15 };
const SINGLE_HIGH = new Set(["cover3", "cover1", "cover3Match", "cover1Blitz", "cover1Dog", "fireZone", "cover0"]);
const TWO_HIGH = new Set(["cover2", "tampa2", "twoMan", "cover4", "cover6", "palms"]);
const EXOTIC = new Set(["palms", "cover6", "twoMan", "simPressure", "tampa2"]);

export function bucketOf(down, togo) {
  if (down <= 1) return "1st";
  if (down === 2) return togo <= 3 ? "2S" : togo <= 7 ? "2M" : "2L";
  if (down === 3) return togo <= 2 ? "3S" : togo <= 6 ? "3M" : "3L";
  return togo <= 2 ? "4S" : "4L";
}

export function createCoordinator(rng) {
  return { rng, log: [], heat: { deep: 0, blitz: 0, cool: 0 }, lastPersonnel: null };
}

function alignmentOf(formation) {
  return FORMATIONS[formation].qb === "gun" ? "gun" : "center";
}

function tally(log, pred) {
  let n = 0;
  let runs = 0;
  for (const e of log) {
    if (!pred(e)) continue;
    n += 1;
    if (e.run) runs += 1;
  }
  return { n, runs };
}

// Late and behind you throw; late and ahead you run.
function clockLean(sit) {
  if (sit.quarter === 2 && sit.clock <= 120) return -0.22;
  if (sit.quarter === 4 && sit.clock <= 300) return sit.margin < 0 ? -0.25 : sit.margin > 0 ? 0.2 : -0.05;
  return 0;
}

// His guess that this snap is a run, from 0 to 1. `look` is what he can see
// when he makes it: the personnel, and the formation once they line up.
export function expectRun(dc, sit, look) {
  const bucket = bucketOf(sit.down, sit.togo);
  let p0 = BUCKETS[bucket].prior + (PERSONNEL_LEAN[look.personnel] || 0) + clockLean(sit);
  const align = look.formation ? alignmentOf(look.formation) : null;
  if (align) p0 += align === "center" ? 0.1 : -0.08;
  if (look.formation === "gunEmpty") return 0.03;
  if (sit.los <= 8) p0 += 0.08;
  if (sit.los >= 96) p0 += 0.1;
  p0 = clamp(p0, 0.04, 0.92);
  // What you've actually done in this spot pulls the guess toward it.
  const dims = [
    [(e) => e.bucket === bucket, 0.55],
    [(e) => e.personnel === look.personnel, 0.35],
    [align ? (e) => e.align === align : null, 0.25],
  ];
  let p = p0;
  for (const [pred, k] of dims) {
    if (!pred) continue;
    const { n, runs } = tally(dc.log, pred);
    if (n < 2) continue;
    const rate = (runs + 2 * p0) / (n + 2);
    p += (n / (n + 3)) * (rate - p0) * k * 2;
  }
  return clamp(p, 0.03, 0.95);
}

// Who he sends on when he sees the offense's grouping.
export function matchPersonnel(dc, sit, personnel, { hurry = false } = {}) {
  if (hurry && dc.lastPersonnel) return dc.lastPersonnel;
  const long = sit.down >= 3 && sit.togo >= 7;
  const p = expectRun(dc, sit, { personnel });
  switch (personnel) {
    case "10":
      return p >= 0.5 ? "nickel" : "dime";
    case "11":
      return long || (sit.quarter !== 1 && sit.clock <= 120 && sit.togo >= 8) ? "dime" : "nickel";
    case "12":
      return (sit.down >= 3 && sit.togo >= 5) || p < 0.45 ? "nickel" : "base";
    default:
      return sit.down >= 3 && sit.togo >= 8 ? "nickel" : "base";
  }
}

export function personnelName(p) {
  return p === "base" ? "Base 4-3" : p === "nickel" ? "Nickel 4-2-5" : "Dime 4-1-6";
}

// How many times he has seen this play from this formation.
function seenBefore(dc, call) {
  return dc.log.filter((e) => e.play === call.play && e.formation === call.formation && (!e.run || e.side === runSide(call) * call.dir)).length;
}

// The defensive call for this snap, with his reasons.
export function callDefense(dc, sit, call, knobs, opts = {}) {
  const rng = dc.rng;
  const play = playOf(call);
  const personnel = matchPersonnel(dc, sit, call.personnel, opts);
  const pRun = expectRun(dc, sit, { personnel: call.personnel, formation: call.formation });
  const lean = pRun - 0.5;
  const base = tendencies({ down: sit.down, togo: sit.togo, los: sit.los }, knobs).calls;
  const why = [];
  const w = {};
  for (const [key, p] of base) {
    let v = p;
    const cov = COVERAGES[key];
    if (SINGLE_HIGH.has(key)) v *= lean > 0 ? 1 + 1.7 * lean : 1 + 0.7 * lean;
    if (TWO_HIGH.has(key)) v *= lean > 0 ? 1 - 1.4 * lean : 1 - 1.3 * lean;
    if (cov.pressure && lean > 0.1) v *= 1 + lean;
    if (personnel === "base") {
      if (TWO_HIGH.has(key)) v *= 0.45;
      if (EXOTIC.has(key)) v *= 0.3;
    }
    if (personnel === "dime" && (cov.pressure || cov.fake || key === "twoMan")) v *= 1.25;
    if (dc.heat.deep > 0) v *= TWO_HIGH.has(key) ? 1.7 : cov.pressure ? 0.6 : 1;
    if (dc.heat.blitz > 0 && cov.pressure) v *= 1.5;
    if (dc.heat.cool > 0 && (cov.pressure || cov.fake)) v *= 0.5;
    w[key] = Math.max(0.0001, v);
  }
  // What you've thrown from this formation: he leans to the coverages that
  // stop it. The same concept from a new look gets a fresh answer.
  const thrown = new Map();
  for (const e of dc.log) if (e.formation === call.formation && !e.run && e.type !== "screen") thrown.set(e.concept, (thrown.get(e.concept) || 0) + 1);
  for (const [concept, n] of thrown) for (const key of Object.keys(w)) w[key] *= conceptFits(concept, key) ? 1 / (1 + 0.7 * n) : 1 + 0.3 * n;
  const coverage = opts.coverage || rng.weighted(Object.entries(w));
  const seen = seenBefore(dc, call);
  const run = isRun(play);
  const mods = { defReact: 1, rushTime: 1, ballHawk: 1, runKey: 0 };
  if (seen >= 1) {
    if (run) mods.runKey = Math.min(0.18, 0.07 * seen);
    else {
      mods.defReact = seen >= 3 ? 0.7 : seen === 2 ? 0.8 : 0.9;
      mods.ballHawk = seen >= 3 ? 1.4 : seen === 2 ? 1.25 : 1.1;
    }
    const answered = !run && play.type !== "screen" && !conceptFits(play.concept, coverage);
    why.push(`He has seen ${play.name} from this formation ${seen === 1 ? "once" : `${seen} times`} already: ${answered ? "he called a coverage to take it away, and they" : "they"} ${run ? "fit it faster" : "broke on it faster"}.`);
  }
  if (pRun <= 0.2) mods.rushTime = 0.93;
  else if (pRun >= 0.62) mods.rushTime = 1.07;
  const bucket = bucketOf(sit.down, sit.togo);
  const t = tally(dc.log, (e) => e.bucket === bucket);
  const tp = tally(dc.log, (e) => e.personnel === call.personnel);
  if (lean >= 0.12) {
    if (t.n >= 3 && t.runs / t.n >= 0.65) why.push(`You had run on ${t.runs} of ${t.n} on ${BUCKETS[bucket].label}: he was playing run.`);
    else if (tp.n >= 3 && tp.runs / tp.n >= 0.65) why.push(`${call.personnel} personnel had been a run ${tp.runs} of ${tp.n} times: he was playing run.`);
    else why.push(`${BUCKETS[bucket].label} with ${call.personnel} personnel ${alignmentOf(call.formation) === "center" ? "under center" : "on the field"}: he leaned run.`);
  } else if (lean <= -0.15) {
    if (t.n >= 3 && t.runs / t.n <= 0.34) why.push(`You had thrown on ${t.n - t.runs} of ${t.n} on ${BUCKETS[bucket].label}: he was playing pass.`);
    else why.push(`${BUCKETS[bucket].label}: he was playing pass.`);
  }
  if (dc.heat.deep > 0 && TWO_HIGH.has(coverage)) why.push("You hit him deep, so he backed his safeties off.");
  if (dc.heat.blitz > 0 && COVERAGES[coverage].pressure) why.push("The pressure got home last time, so he sent it again.");
  // How hard the linebackers bite on a run fake.
  const recentRuns = dc.log.filter((e) => e.run).slice(-4);
  const working = recentRuns.length ? recentRuns.filter((e) => e.success).length / recentRuns.length - 0.4 : 0;
  // Every play-action pass he has seen from this grouping makes them bite less.
  const fakes = dc.log.filter((e) => e.personnel === call.personnel && (e.type === "pa" || e.type === "trick")).length;
  const paBite = clamp((0.12 + 0.95 * pRun + 0.3 * working) / (1 + 0.3 * fakes), 0.1, 1);
  // A fake nobody buys doesn't slow the rush: it comes off the ball playing
  // pass, and the long fake gives it a head start.
  if (play.type === "pa" || play.type === "trick") {
    mods.rushTime *= 0.55 + 0.5 * paBite;
    if (paBite < 0.35) why.push("Nobody bought the fake, so the rush came off the ball playing pass.");
  }
  // A screen needs the rush coming upfield. A front playing run is still at
  // the line reading it, and gets to the screen sooner.
  if (play.type === "screen") mods.defReact *= clamp(1.15 - pRun, 0.6, 1.05);
  return { personnel, coverage, pRun, seen, mods, why, paBite };
}

// Write the snap in his book and let the result move him.
export function recordPlay(dc, sit, call, defense, outcome) {
  const play = playOf(call);
  const run = outcome.kind === "run";
  dc.log.push({
    bucket: bucketOf(sit.down, sit.togo),
    personnel: call.personnel,
    formation: call.formation,
    align: alignmentOf(call.formation),
    play: call.play,
    concept: play.concept,
    name: play.name,
    type: play.type,
    run,
    side: run ? runSide(call) * call.dir : 0,
    success: !!outcome.success,
    yards: outcome.yards || 0,
  });
  dc.lastPersonnel = defense.personnel;
  for (const k of Object.keys(dc.heat)) dc.heat[k] = Math.max(0, dc.heat[k] - 1);
  const pressure = COVERAGES[defense.coverage].pressure;
  if (!run && outcome.kind === "complete" && outcome.yards >= 20) dc.heat.deep = 2;
  if (pressure && (outcome.kind === "sack" || outcome.kind === "int")) dc.heat.blitz = 2;
  if (pressure && (outcome.kind === "complete" || run) && outcome.yards >= 8) dc.heat.cool = 2;
}

// The coach's own tendencies, the way the coordinator's book has them.
export function selfScout(dc) {
  const row = (label, pred) => {
    const { n, runs } = tally(dc.log, pred);
    return { label, n, runs, rate: n ? runs / n : null };
  };
  const downs = [
    row("1st down", (e) => e.bucket === "1st"),
    row("2nd down", (e) => e.bucket[0] === "2"),
    row("3rd & 4th", (e) => e.bucket[0] === "3" || e.bucket[0] === "4"),
  ];
  const groups = [...new Set(dc.log.map((e) => e.personnel))].sort().map((g) => row(`${g} personnel`, (e) => e.personnel === g));
  const aligns = [row("Under center", (e) => e.align === "center"), row("Shotgun", (e) => e.align === "gun")];
  const counts = new Map();
  for (const e of dc.log) {
    const k = `${e.name}|${e.formation}`;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const repeats = [...counts.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => ({ name: k.split("|")[0], formation: k.split("|")[1], n }));
  return { plays: dc.log.length, downs, groups, aligns: aligns.filter((r) => r.n), repeats };
}
