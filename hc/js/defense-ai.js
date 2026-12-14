import { tendencies } from "../../qb/js/sim/game.js";
import { COVERAGES, DOWN_BUCKETS, downBucket, runRead, matchPersonnel as enginePersonnel, personnelName, leanCoverage, recognition, defenseKnobs, conceptBeats } from "../../qb/js/sim/defense.js";
import { FORMATIONS } from "../../qb/js/sim/offense.js";
import { clamp } from "../../qb/js/sim/geom.js";
import { playOf, formDefOf, runSide } from "./call.js";
import { isCustomCall, customCallSignature } from "./custom.js";
import { isRun } from "./install.js";

// The defensive coordinator. He keeps a book on the coach's calls (run or
// pass by down and distance, by personnel, and under center or in the gun),
// matches personnel, and leans his coverage and pressure on what he expects.

const BUCKETS = DOWN_BUCKETS;
const TWO_HIGH = new Set(["cover2", "tampa2", "twoMan", "cover4", "cover6", "palms"]);

export const bucketOf = downBucket;

// `dice` is the coordinator's own stream for the whole game.
export function createCoordinator(dice) {
  return { dice, log: [], heat: { deep: 0, blitz: 0, cool: 0 }, lastPersonnel: null };
}

function alignmentOf(formation, formDef = null) {
  const f = formDef || FORMATIONS[formation];
  if (!f) return "gun";
  return f.qb === "gun" ? "gun" : f.qb === "pistol" ? "pistol" : "center";
}

function lookFormKey(call) {
  if (!isCustomCall(call)) return call.formation;
  const f = formDefOf(call);
  return `${f.personnel}_${f.qb}_${f.shell || "custom"}${f.condensed ? "_c" : ""}`;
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

// His guess that this snap is a run, from 0 to 1. `look` is what he can see
// when he makes it: the personnel, and the formation once they line up. It
// starts from the engine's read of the situation.
export function expectRun(dc, sit, look) {
  if (look.empty || look.formation === "gunEmpty" || (look.formDef && look.formDef.empty)) return 0.03;
  const bucket = bucketOf(sit.down, sit.togo);
  const p0 = runRead(sit, look);
  const align = look.formDef || look.formation ? alignmentOf(look.formation, look.formDef) : null;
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
  return enginePersonnel(personnel, sit, { runRead: expectRun(dc, sit, { personnel }), hurry, last: dc.lastPersonnel });
}

export { personnelName };

// How many times he has seen this play from this formation.
function seenBefore(dc, call) {
  if (isCustomCall(call)) {
    const sig = customCallSignature(call);
    const play = playOf(call);
    const side = isRun(play) ? runSide(call) * call.dir : 0;
    return dc.log.filter((e) => e.sig === sig && (!e.run || e.side === side)).length;
  }
  return dc.log.filter((e) => !e.sig && e.play === call.play && e.formation === call.formation && (!e.run || e.side === runSide(call) * call.dir)).length;
}

// The defensive call for this snap, with his reasons.
export function callDefense(dc, sit, call, knobs, opts = {}) {
  const rng = dc.dice;
  const play = playOf(call);
  const formDef = isCustomCall(call) ? formDefOf(call) : null;
  const formKey = lookFormKey(call);
  const personnel = matchPersonnel(dc, sit, call.personnel, opts);
  const pRun = expectRun(dc, sit, formDef ? { personnel: call.personnel, formation: call.formation, formDef, qb: formDef.qb, empty: !!formDef.empty } : { personnel: call.personnel, formation: call.formation });
  const lean = pRun - 0.5;
  const base = tendencies({ down: sit.down, togo: sit.togo, los: sit.los }, knobs).calls;
  const why = [];
  // What you've thrown from this formation: he leans to the coverages that
  // stop it. The same concept from a new look gets a fresh answer.
  const thrown = new Map();
  for (const e of dc.log) if (e.formation === formKey && !e.run && (!e.custom || e.isNamedConcept)) thrown.set(e.concept, (thrown.get(e.concept) || 0) + 1);
  const menu = leanCoverage(base, { runRead: pRun, personnel, hitDeep: dc.heat.deep > 0, pressureWon: dc.heat.blitz > 0, pressureBeaten: dc.heat.cool > 0, thrown, sit });
  const coverage = opts.coverage || rng.weighted(menu);
  const seen = seenBefore(dc, call);
  const run = isRun(play);
  // How a defense plays a call it has seen, and the front by what it expects.
  // (A screen against what he expects is the engine's own: it reads the snap's run read.)
  const kind = run ? "run" : "pass";
  const one = { defReact: 1, ballHawk: 1, rushTime: 1 };
  const played = defenseKnobs(one, { seen, runRead: pRun, kind });
  const mods = { defReact: played.defReact, rushTime: played.rushTime, ballHawk: played.ballHawk, runKey: run ? recognition(seen).runKey : 0 };
  if (seen >= 1) {
    const answered = !run && (!play.custom || play.isNamedConcept) && !conceptBeats(play.concept, coverage, sit);
    why.push(`He has seen ${play.name} from this formation ${seen === 1 ? "once" : `${seen} times`} already: ${answered ? "he called a coverage to take it away, and they" : "they"} ${run ? "fit it faster" : "broke on it faster"}.`);
  }
  const bucket = bucketOf(sit.down, sit.togo);
  const t = tally(dc.log, (e) => e.bucket === bucket);
  const tp = tally(dc.log, (e) => e.personnel === call.personnel);
  if (lean >= 0.12) {
    if (t.n >= 3 && t.runs / t.n >= 0.65) why.push(`You had run on ${t.runs} of ${t.n} on ${BUCKETS[bucket].label}: he was playing run.`);
    else if (tp.n >= 3 && tp.runs / tp.n >= 0.65) why.push(`${call.personnel} personnel had been a run ${tp.runs} of ${tp.n} times: he was playing run.`);
    else why.push(`${BUCKETS[bucket].label} with ${call.personnel} personnel ${alignmentOf(call.formation, formDef) === "center" ? "under center" : "on the field"}: he leaned run.`);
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
  // A fake nobody buys doesn't slow the rush: the engine brings it off the
  // ball playing pass (fakeRead, by this bite).
  if ((play.type === "pa" || play.type === "trick") && paBite < 0.35) why.push("Nobody bought the fake, so the rush came off the ball playing pass.");
  return { personnel, coverage, pRun, seen, mods, why, paBite };
}

// Write the snap in his book and let the result move him.
export function recordPlay(dc, sit, call, defense, outcome) {
  const play = playOf(call);
  const custom = isCustomCall(call);
  const formDef = custom ? formDefOf(call) : null;
  const run = outcome.kind === "run";
  dc.log.push({
    bucket: bucketOf(sit.down, sit.togo),
    personnel: call.personnel,
    formation: lookFormKey(call),
    align: alignmentOf(call.formation, formDef),
    play: call.play,
    sig: custom ? customCallSignature(call) : null,
    custom,
    isNamedConcept: !!play.isNamedConcept,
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
  const aligns = [row("Under center", (e) => e.align === "center"), row("Pistol", (e) => e.align === "pistol"), row("Shotgun", (e) => e.align === "gun")];
  const counts = new Map();
  for (const e of dc.log) {
    const k = `${e.name}|${e.formation}`;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const repeats = [...counts.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => ({ name: k.split("|")[0], formation: k.split("|")[1], n }));
  return { plays: dc.log.length, downs, groups, aligns: aligns.filter((r) => r.n), repeats };
}
