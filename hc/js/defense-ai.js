import { tendencies } from "../../qb/js/sim/game.js";
import { COVERAGES, DOWN_BUCKETS, downBucket, runRead, matchPersonnel as enginePersonnel, personnelName, leanCoverage, recognition, defenseKnobs, conceptBeats } from "../../qb/js/sim/defense.js";
import { FORMATIONS } from "../../qb/js/sim/offense.js";
import { ROUTES } from "../../qb/js/sim/routes.js";
import { clamp } from "../../qb/js/sim/geom.js";
import { playOf, formDefOf, runSide } from "./call.js";
import { isCustomCall, customCallSignature } from "./custom.js";
import { isRun, COV_LABELS, formatCoverageList } from "./install.js";

// The defensive coordinator. He keeps a book on the coach's calls (run or
// pass by down and distance, by personnel, and under center or in the gun),
// matches personnel, and leans his coverage and pressure on what he expects.

const BUCKETS = DOWN_BUCKETS;
const TWO_HIGH = new Set(["cover2", "tampa2", "twoMan", "cover4", "cover6", "palms"]);
const DOUBLE_MOVES = new Set(["sluggo", "outUp"]);
const QUICK_IN = new Set(["slant", "glance"]);
const WHIP_SNAG = new Set(["whip", "snag"]);
const MESH_CROSS = new Set(["meshHigh", "meshLow", "shallow", "angle"]);
const CURL_HITCH = new Set(["curl", "hitch", "stick", "stickOut", "quickOut", "speedOut", "out"]);
const FLAT_ROUTES = new Set(["flat", "arrow", "checkdown", "swing", "bubble"]);
const SEAM_VERT = new Set(["seam", "bendSeam", "go", "fade"]);
const DEEP_IN = new Set(["post", "deepCross", "dig", "daggerDig", "basic"]);
const DEEP_OUT = new Set(["corner", "comeback", "sail"]);
const SCREEN_ROUTES = new Set(["screen", "bubble", "shovel"]);
const NON_ROUTE = new Set(["block", "stalk", "mesh"]);

// Extract what a built pass call actually IS on the field (who runs what,
// where it attacks, the drop, protection, and formation) — never a concept name.
function scoutCallProfile(call, formDef) {
  const c = call.custom;
  if (!c) return null;
  const routes = c.routes || {};
  const reads = c.reads || [];
  const readRank = new Map(reads.map((r, i) => [r, i]));
  let doubleMove = 0;
  let quickIn = 0;
  let whipSnag = 0;
  let meshCross = 0;
  let wheel = 0;
  let curlHitch = 0;
  let flat = 0;
  let seamVert = 0;
  let deepIn = 0;
  let deepOut = 0;
  let screen = 0;
  let receiversOut = 0;
  for (const [role, rk] of Object.entries(routes)) {
    if (!rk || NON_ROUTE.has(rk)) continue;
    receiversOut += 1;
    const rank = readRank.has(role) ? readRank.get(role) : 4;
    const w = rank === 0 ? 1.6 : rank === 1 ? 1.1 : rank === 2 ? 0.65 : 0.35;
    if (DOUBLE_MOVES.has(rk)) doubleMove += w;
    else if (QUICK_IN.has(rk)) quickIn += w;
    else if (WHIP_SNAG.has(rk)) whipSnag += w;
    else if (MESH_CROSS.has(rk)) meshCross += w;
    else if (rk === "wheel") wheel += w;
    else if (CURL_HITCH.has(rk)) curlHitch += w;
    else if (SEAM_VERT.has(rk)) seamVert += w;
    else if (DEEP_IN.has(rk)) deepIn += w;
    else if (DEEP_OUT.has(rk)) deepOut += w;
    else if (SCREEN_ROUTES.has(rk)) screen += w;
    else if (FLAT_ROUTES.has(rk)) flat += w;
    else if (ROUTES[rk] && ROUTES[rk].depth === "deep") seamVert += w;
  }
  const action = c.action || "dropback";
  return {
    doubleMove,
    quickIn,
    whipSnag,
    meshCross,
    wheel,
    curlHitch,
    flat,
    seamVert,
    deepIn,
    deepOut,
    screen,
    receiversOut,
    fiveOut: receiversOut >= 5 || !!(formDef && formDef.empty),
    heavyPro: receiversOut <= 2 || call.protection === "max",
    action,
    slowDrop: action === "dropback" || action === "pa",
    underCenter: !!(formDef && formDef.qb === "center"),
    boot: action === "boot",
    isScreen: action === "screen",
    empty: !!(formDef && formDef.empty),
    bunch: !!(formDef && formDef.shell === "bunch"),
    condensed: !!(formDef && formDef.condensed),
  };
}

// Football matchup score between a scouted route/drop/protection profile and a
// coverage call (>0 answers the call; <0 the call exploits that coverage).
function coverageScoreForProfile(p, covKey) {
  let s = 0;
  // Double moves burn squatting 2-high cloud corners; quarters/match stay on top
  // and pressure disrupts them when the QB stays in the pocket.
  if (p.doubleMove > 0) {
    if (covKey === "cover2" || covKey === "tampa2") s -= 3.2 * p.doubleMove;
    else if (p.boot) {
      if (covKey === "simPressure" || covKey === "cover3" || covKey === "cover6" || covKey === "cover3Match") s += 1.8 * p.doubleMove;
      else if (covKey === "fireZone" || covKey === "cover4") s += 0.6 * p.doubleMove;
      else if (covKey === "palms") s -= 0.4 * p.doubleMove;
    } else {
      if (covKey === "cover4" || covKey === "cover1Dog") s += 2.2 * p.doubleMove;
      else if (covKey === "simPressure" || covKey === "cover1Blitz") s += 1.7 * p.doubleMove;
      else if (covKey === "palms") s += 0.3 * p.doubleMove;
      else if (covKey === "cover3Match") s -= 2.2 * p.doubleMove;
      else if (covKey === "cover6" || covKey === "cover3") s -= 1.2 * p.doubleMove;
    }
  }
  // Quick inside breaks (slant/glance) find holes in soft 2-high; condensed
  // bunch rubs straight man so zone exchange / zero blitz answers it instead.
  if (p.quickIn > 0 && !p.boot) {
    if (covKey === "cover2" || covKey === "tampa2" || covKey === "cover6") s -= 2.4 * p.quickIn;
    if (p.bunch && p.condensed) {
      if (covKey === "cover0" || covKey === "fireZone" || covKey === "simPressure" || covKey === "palms" || covKey === "cover4") s += 1.65 * p.quickIn;
      else if (covKey === "cover1" || covKey === "cover1Dog" || covKey === "cover3" || covKey === "cover3Match") s -= 1.6 * p.quickIn;
    } else if (p.whipSnag === 0) {
      if (covKey === "cover1") s += 2.2 * p.quickIn;
      else if (covKey === "cover0" || covKey === "cover1Dog") s += 1.85 * p.quickIn;
      else if (covKey === "cover1Blitz" || covKey === "fireZone") s += 0.9 * p.quickIn;
      else if (covKey === "twoMan" && p.deepIn === 0 && p.wheel === 0) s -= 0.8 * p.quickIn;
      else if ((covKey === "cover4" || covKey === "palms") && p.doubleMove === 0) s -= 1.2 * p.quickIn;
    }
  }
  // Option/whip & snag breaks separate from pure man; zone eyes sit on them.
  if (p.whipSnag > 0 && p.doubleMove === 0) {
    if (covKey === "cover1" || covKey === "cover0" || covKey === "twoMan" || covKey === "cover2") s -= 1.9 * p.whipSnag;
    else if (covKey === "simPressure" || covKey === "cover3" || covKey === "cover3Match" || covKey === "cover4") s += 1.7 * p.whipSnag;
  }
  // Wheel + mesh stresses flat/quarters zones; man + 5-man fire-zone/zero stop it.
  if (p.wheel > 0) {
    const mw = p.wheel + 0.5 * p.meshCross;
    if (covKey === "fireZone" || covKey === "twoMan" || covKey === "cover0" || covKey === "simPressure" || covKey === "cover3") s += 1.8 * mw;
    else if (covKey === "cover2" || covKey === "cover6" || covKey === "palms" || covKey === "cover1Blitz") s -= 2.2 * mw;
  } else if (p.meshCross > 0) {
    if (covKey === "cover0" || covKey === "cover1Dog" || covKey === "fireZone" || covKey === "twoMan" || covKey === "simPressure") s += 1.0 * p.meshCross;
    else if (covKey === "cover6" || covKey === "palms" || covKey === "cover4") s -= 0.9 * p.meshCross;
  }
  // Vertical seams stretch split-safety/quarters zones; man & pressure carry them.
  if (p.seamVert > 0) {
    if (covKey === "cover4" || covKey === "cover6" || covKey === "palms") s -= 1.8 * p.seamVert;
    else if (covKey === "cover1Dog" || covKey === "cover0" || covKey === "cover1" || covKey === "cover1Blitz" || covKey === "tampa2" || covKey === "twoMan") s += 1.45 * p.seamVert;
  }
  // Deep middle breakers (post / dig / deep cross).
  if (p.deepIn > 0) {
    if (p.curlHitch >= p.deepOut && p.curlHitch > 0) {
      // Post + hitch exploits soft off-zone CBs; man, fire-zone & Tampa 2 jump it.
      if (covKey === "cover3" || covKey === "cover3Match" || covKey === "cover6" || covKey === "cover4") s -= 1.8 * p.deepIn;
      else if (covKey === "fireZone" || covKey === "twoMan" || covKey === "cover1" || covKey === "cover1Blitz" || covKey === "tampa2") s += 1.65 * p.deepIn;
    } else if (p.deepOut > 0.6 && !p.boot) {
      // Post + corner / comeback: cap the sideline with 2-high or blitz before it breaks.
      const d = p.deepIn + 0.6 * p.deepOut;
      if (covKey === "cover0" || covKey === "cover1Dog" || covKey === "tampa2" || covKey === "cover2" || covKey === "cover4") s += 1.3 * d;
      else if (covKey === "cover6" || covKey === "cover1Blitz" || covKey === "fireZone" || covKey === "simPressure") s -= 1.3 * d;
    } else if (!p.boot) {
      // Pure deep in-breakers (Yankee, Long-Fake Dig, Post-Deep cross).
      if (covKey === "cover0" || covKey === "cover1Dog" || covKey === "palms" || covKey === "cover4" || covKey === "cover1Blitz") s += 1.25 * p.deepIn;
      else if (covKey === "twoMan") s += (p.action === "pa" ? -0.9 : 1.25) * p.deepIn;
      else if (covKey === "cover3" || covKey === "cover3Match" || covKey === "cover6") s -= 1.2 * p.deepIn;
      if (p.action === "pa" && (covKey === "tampa2" || covKey === "cover2")) s -= 1.4 * p.deepIn;
    }
  }
  // Curl-flat / quick-out timing without deep shots or whip.
  if (p.curlHitch > 0 && p.deepIn === 0 && p.doubleMove === 0 && p.whipSnag === 0) {
    if (p.empty) {
      if (covKey === "cover0" || covKey === "cover1Dog" || covKey === "cover2" || covKey === "twoMan" || covKey === "simPressure") s += 1.3 * p.curlHitch;
      else if (covKey === "cover4" || covKey === "cover6" || covKey === "tampa2" || covKey === "cover1Blitz") s -= 1.3 * p.curlHitch;
    } else if (p.quickIn === 0) {
      if (covKey === "cover2" || covKey === "fireZone" || covKey === "cover3Match" || covKey === "tampa2") s += 1.5 * p.curlHitch;
      else if (covKey === "cover0" || covKey === "cover1Dog" || covKey === "cover1Blitz" || covKey === "cover4") s -= 1.3 * p.curlHitch;
    }
  }
  // Screens beat blitzes; zone vision rallies to them.
  if (p.isScreen || (p.screen > 0 && p.doubleMove === 0)) {
    const sw = p.isScreen ? 2.2 : p.screen;
    if (covKey === "cover0" || covKey === "cover1Dog" || covKey === "cover1Blitz") s -= 1.8 * sw;
    else if (covKey === "cover2" || covKey === "cover3" || covKey === "cover4" || covKey === "palms" || covKey === "cover3Match" || covKey === "simPressure") s += 1.3 * sw;
  }
  // Drop & protection structure: boot outflanks man/zero; 5-out dropback
  // without a blocking back invites blitz; max-pro deep shots invite coverage/dog.
  if (p.boot) {
    if (covKey === "cover0") s -= 3.8;
    else if (covKey === "cover1Dog" || covKey === "cover1Blitz") s -= 3.0;
    else if (covKey === "cover1" || covKey === "twoMan") s -= 2.4;
    else if (covKey === "cover2" || covKey === "tampa2") s -= 2.4;
    else if (covKey === "simPressure") s += 2.8;
    else if (covKey === "cover6" || covKey === "cover3") s += 2.4;
    else if (covKey === "cover3Match") s += 2.1;
    else if (covKey === "fireZone") s += 1.0;
    else if (covKey === "cover4") s += 0.5;
    else if (covKey === "palms") s -= 0.5;
  } else if (!p.isScreen) {
    const pureCurlFlat = p.curlHitch > 1.2 && p.quickIn === 0 && p.deepIn === 0 && p.seamVert === 0 && !p.empty;
    if (p.fiveOut && p.whipSnag === 0 && !pureCurlFlat) {
      if (covKey === "cover0") s += 1.4;
      else if (covKey === "cover1Dog") s += 1.45;
      else if (covKey === "fireZone" || covKey === "simPressure" || covKey === "twoMan") s += 0.95;
    }
    if (p.slowDrop && p.underCenter && !pureCurlFlat && !p.heavyPro) {
      if (covKey === "cover0" || covKey === "cover1Dog" || covKey === "fireZone") s += 0.85;
    }
    // Max-protect 2-man route shots pick up zero blitz; drop numbers into coverage.
    if (p.receiversOut <= 2) {
      if (covKey === "cover0") s -= 1.9;
      else if (covKey === "palms" || covKey === "cover4" || covKey === "cover1Blitz" || covKey === "cover1" || covKey === "simPressure") s += 1.3;
    }
    if (p.heavyPro && p.whipSnag > 0) {
      if (covKey === "simPressure" || covKey === "cover3" || covKey === "cover3Match" || covKey === "cover4") s += 1.4;
      else if (covKey === "cover0" || covKey === "cover1" || covKey === "twoMan") s -= 1.4;
    }
  }
  return s;
}

const PROFILE_COV_KEYS = Object.keys(COVERAGES);

// What a drawn-up pass call is built to beat, using the DC's own route-profile scorer.
export function describeCustomMatchup(call, formDef, coverageKey) {
  const profile = scoutCallProfile(call, formDef);
  if (!profile) return null;
  const scored = PROFILE_COV_KEYS.map((k) => ({ key: k, s: coverageScoreForProfile(profile, k) }));
  const thisScore = scored.find((x) => x.key === coverageKey)?.s ?? 0;
  const best = scored.filter((x) => x.s <= -0.45).sort((a, b) => a.s - b.s);
  const topKeys = best.map((x) => x.key);
  const fits = thisScore <= -0.35;
  const displayKeys = fits && !topKeys.includes(coverageKey) ? [...topKeys, coverageKey] : topKeys;
  let target;
  if (displayKeys.length > 0) target = formatCoverageList(displayKeys, 3, fits ? coverageKey : null);
  else if (profile.isScreen) target = "heavy pressure and man coverage";
  else if (profile.boot) target = "man coverage, blitzes, and 2-high";
  else if (profile.doubleMove > 0) target = "squatting 2-high corners";
  else if (profile.quickIn > 0) target = "soft zones and Cover 2";
  else if (profile.whipSnag > 0) target = "man coverage";
  else if (profile.seamVert > 0) target = "Quarters and split-safety zones";
  else if (profile.deepIn > 0) target = "Cover 3 Sky and soft zones";
  else target = "off coverage";
  return {
    target,
    fits: thisScore <= -0.35,
    countered: thisScore >= 0.75,
    score: thisScore,
    bestKeys: topKeys,
    covLabel: COV_LABELS[coverageKey] || COVERAGES[coverageKey]?.name || coverageKey,
  };
}

// Adjust a coverage menu for repeated built calls from this formation using
// both structural scouting (what the routes/drop/pro are) and live sideline
// evidence (which coverages actually stopped or got beaten on this formation).
function adaptCustomMenu(menu, dc, formKey, currentSig) {
  const relevant = dc.log.filter((e) => e.custom && !e.run && e.formation === formKey);
  if (!relevant.length) return { menu, answers: new Set() };
  const nSame = relevant.filter((e) => e.sig === currentSig).length;
  const totalW = menu.reduce((a, [, w]) => a + w, 0);
  const avgW = totalW / Math.max(1, menu.length);
  // On repeated built looks, stop leaning on generic down-and-distance priors
  // (which bury low-frequency blitz/match answers) and dial up the actual answer.
  const flat = Math.min(0.88, 0.25 * relevant.length + 0.18 * nSame);
  const strength = Math.min(3.2, 0.75 + 0.65 * relevant.length + 0.35 * nSame);
  const scored = menu.map(([covKey, weight]) => {
    const cov = COVERAGES[covKey];
    let sum = 0;
    let wSum = 0;
    for (const e of relevant) {
      const w = e.sig === currentSig ? 1.5 : 0.65;
      wSum += w;
      if (e.profile) sum += coverageScoreForProfile(e.profile, covKey) * w;
      if (e.coverage === covKey) {
        if (e.success || e.yards >= 10) sum -= (e.yards >= 18 ? 4.4 : e.yards >= 10 ? 2.8 : 1.7) * w;
        else if (e.sack || e.int) sum += 3.2 * w;
        else if (e.yards <= 4) sum += (e.yards <= 0 ? 2.4 : 1.4) * w;
      } else if (e.family && e.family === cov.family) {
        if (e.success || e.yards >= 10) sum -= (e.yards >= 18 ? 1.1 : 0.45) * w;
        else if (e.sack || e.int || e.yards <= 2) sum += 0.5 * w;
      }
    }
    return { covKey, weight, avg: sum / Math.max(1, wSum) };
  });
  const bestAvg = scored.reduce((m, r) => (r.avg > m ? r.avg : m), -1e9);
  const answers = new Set();
  const adjusted = scored.map(({ covKey, weight, avg }) => {
    if (avg >= 0.6 && avg >= bestAvg - 2.2) answers.add(covKey);
    const prior = (1 - flat) * weight + flat * avgW;
    // Rank against the top scouted answer using pure arithmetic (no Math.exp/
    // Math.pow so the deterministic-math gate stays clean) without cap collisions.
    const gap = Math.max(0, bestAvg - avg);
    const penal = avg < 0 ? 1 + 0.55 * (-avg) * strength : 1;
    const mult = 1 / ((1 + 0.27 * gap * strength) * (1 + 0.27 * gap * strength) * penal);
    return [covKey, Math.max(0.0001, prior * mult)];
  });
  return { menu: adjusted, answers };
}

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

// Situational defensive regime — ONLY active when `sit.situationMode === true`
// (Real NFL Situations). HC1's normal 4-drive game never sets `situationMode`,
// so its coordinator probabilities, personnel matching, and coverage menus stay
// provably bit-identical.
export function situationDefenseRegime(sit) {
  if (!sit || !sit.situationMode) return null;
  if (sit.isTwoPt || sit.los >= 95) return "goalLine";
  const q = sit.quarter ?? 4;
  const clk = sit.clock ?? 120;
  const margin = sit.margin ?? 0; // offense minus defense
  if (q === 4 && margin > 0 && clk <= 300) return "fourMinute";
  if ((q === 4 && margin <= 0 && clk <= 45) || (q === 2 && clk <= 45)) return "prevent";
  if ((q === 4 && margin <= 0 && clk <= 125) || (q === 2 && clk <= 125)) return "twoMinute";
  if (q === 4 && margin <= -9) return "comeback";
  return null;
}

// Human-readable defensive package label for the Scout panel in Situations.
export function situationAnswerLabel(personnel, sit) {
  const regime = situationDefenseRegime(sit);
  if (regime === "prevent" && personnel === "dime") return "Dime Prevent";
  return personnelName(personnel);
}

// Situational scout-panel note explaining the defense's clock/score posture.
export function situationAnswerNote(personnel, pRun, sit) {
  const regime = situationDefenseRegime(sit);
  const redZone = !!(sit && sit.los >= 80 && sit.los < 95);
  if (regime === "prevent") {
    return redZone
      ? "Red-zone pass shell: tightened windows near the goal line — he knows you're throwing."
      : "Prevent shell: six DBs deep, protecting the end zone and sidelines. He knows you're throwing.";
  }
  if (regime === "twoMinute") {
    if (redZone) return "Red-zone two-minute shell: tightened windows near the goal line — expecting pass first.";
    return personnel === "dime"
      ? "Two-minute Dime: six DBs on the field, keeping everything in front and guarding the sidelines."
      : "Two-minute Nickel: lighter box, defending the pass and sidelines against the clock.";
  }
  if (regime === "comeback") {
    return redZone
      ? "Red-zone shell: tightened windows near the goal line — expecting pass first."
      : "Protecting a multi-score lead: softer shell to keep explosives in front and make you burn clock.";
  }
  if (regime === "fourMinute") {
    if (pRun < 0.45) return "Four-minute long yardage: extra DBs guarding the sticks against a conversion.";
    return pRun >= 0.7
      ? "Four-minute box: loading up against the run to force a punt and get the ball back."
      : "Four-minute money down: watching the sticks while keeping help inside against the run.";
  }
  return null;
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
  const regime = situationDefenseRegime(sit);
  if (regime === "prevent") {
    // Up or tied with <= 45s left outside the 10: nobody is running the ball.
    return clamp(Math.min(p * 0.15, sit.clock <= 20 ? 0.03 : 0.05), 0.02, 0.06);
  }
  if (regime === "twoMinute") {
    const shortYard = sit.down >= 3 && sit.togo <= 2 && sit.clock >= 35;
    const cap = shortYard ? 0.26 : sit.clock <= 75 ? 0.08 : 0.14;
    return clamp(Math.min(p * 0.35, cap), 0.03, cap);
  }
  if (regime === "comeback") {
    const cap = sit.clock <= 300 ? (sit.down >= 2 && sit.togo >= 7 ? 0.12 : 0.2) : sit.down >= 2 && sit.togo >= 7 ? 0.16 : 0.28;
    return clamp(Math.min(p * 0.65, cap), 0.05, cap);
  }
  if (regime === "fourMinute") {
    if (sit.down >= 3 && sit.togo >= 8) return clamp(Math.min(p, sit.togo >= 10 ? 0.14 : 0.24), 0.03, 0.28);
    if (sit.down >= 3 && sit.togo >= 5) return clamp(sit.down === 4 ? Math.min(p, 0.42) : Math.max(p, 0.56), 0.03, 0.75);
    const floor = sit.down <= 2 || sit.togo <= 3 ? 0.84 : 0.66;
    return clamp(Math.max(p, floor), 0.03, 0.95);
  }
  return clamp(p, 0.03, 0.95);
}

// Who he sends on when he sees the offense's grouping.
export function matchPersonnel(dc, sit, personnel, { hurry = false } = {}) {
  const regime = situationDefenseRegime(sit);
  if (regime && !hurry) {
    if (regime === "prevent") return "dime";
    if (regime === "twoMinute") {
      if (personnel === "10" || personnel === "11" || sit.clock <= 90 || (sit.down >= 3 && sit.togo >= 5)) return "dime";
      return "nickel";
    }
    if (regime === "comeback") {
      if (personnel === "10" || (sit.down >= 3 && sit.togo >= 7)) return "dime";
      if (personnel === "13" && sit.togo <= 2) return "base";
      return "nickel";
    }
    if (regime === "fourMinute") {
      if (sit.down >= 3 && sit.togo >= 10) return personnel === "21" || personnel === "13" ? "nickel" : "dime";
      if (sit.down >= 3 && sit.togo >= 6) return "nickel";
      if (personnel === "10") return "nickel";
      if (sit.down >= 3 && sit.togo >= 4 && personnel === "11") return "nickel";
      if (personnel === "21" || personnel === "12" || personnel === "13") return "base";
      if (sit.down <= 2 || sit.togo <= 4) return "base";
      return "nickel";
    }
  }
  const base = enginePersonnel(personnel, sit, { runRead: expectRun(dc, sit, { personnel }), hurry, last: dc.lastPersonnel });
  if (hurry || base !== "base") return base;
  // Once an offense has shown it is passing (or spreading empty) out of heavy
  // personnel (12/13/21), he adjusts into Nickel instead of staying in Base.
  const seen = dc.log.filter((e) => e.custom && e.personnel === personnel);
  if (seen.length >= 2) {
    const passes = seen.filter((e) => !e.run).length;
    if (passes / seen.length >= 0.7 || seen.some((e) => e.empty)) return "nickel";
  }
  return base;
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
  const custom = isCustomCall(call);
  const formDef = custom ? formDefOf(call) : null;
  const formKey = lookFormKey(call);
  const currentSig = custom ? customCallSignature(call) : null;
  const personnel = matchPersonnel(dc, sit, call.personnel, opts);
  const normalPersonnel = opts.hurry ? matchPersonnel(dc, sit, call.personnel, { ...opts, hurry: false }) : personnel;
  const trappedPersonnel = !!(opts.hurry && dc.lastPersonnel && personnel !== normalPersonnel);
  const pRun = expectRun(dc, sit, formDef ? { personnel: call.personnel, formation: call.formation, formDef, qb: formDef.qb, empty: !!formDef.empty } : { personnel: call.personnel, formation: call.formation });
  const lean = pRun - 0.5;
  const base = tendencies({ down: sit.down, togo: sit.togo, los: sit.los }, knobs).calls;
  const why = [];
  // What you've thrown from this formation: he leans to the coverages that
  // stop it. Sheet calls read the measured concept table; built calls are
  // learned from their routes, drop, protection, formation and results.
  const thrown = new Map();
  for (const e of dc.log) if (e.formation === formKey && !e.run && !e.custom) thrown.set(e.concept, (thrown.get(e.concept) || 0) + 1);
  let menu = leanCoverage(base, { runRead: pRun, personnel, hitDeep: dc.heat.deep > 0, pressureWon: dc.heat.blitz > 0, pressureBeaten: dc.heat.cool > 0, thrown, sit });
  const sitRegime = situationDefenseRegime(sit);
  if (sitRegime === "prevent") {
    const mult = { cover4: 3.6, cover2: 3.0, tampa2: 2.4, cover6: 2.2, twoMan: 1.8, cover3: 1.5, cover0: 0.06, cover1Dog: 0.1, cover1Blitz: 0.22 };
    menu = menu.map(([k, w]) => [k, w * (mult[k] ?? 0.65)]);
  } else if (sitRegime === "twoMinute") {
    const mult = { cover4: 2.1, cover2: 1.9, tampa2: 1.7, cover6: 1.6, twoMan: 1.5, cover0: 0.35, cover1Dog: 0.45 };
    menu = menu.map(([k, w]) => [k, w * (mult[k] ?? 1)]);
  } else if (sitRegime === "comeback") {
    const mult = { cover4: 1.5, cover2: 1.45, cover6: 1.4, tampa2: 1.35, cover0: 0.5 };
    menu = menu.map(([k, w]) => [k, w * (mult[k] ?? 1)]);
  } else if (sitRegime === "fourMinute") {
    const mult = { cover1: 2.0, cover3: 1.8, cover1Blitz: 1.5, cover0: sit.togo <= 3 ? 1.4 : 0.9, cover4: 0.4, cover2: 0.55 };
    menu = menu.map(([k, w]) => [k, w * (mult[k] ?? 1)]);
  }
  const adapted = adaptCustomMenu(menu, dc, formKey, currentSig);
  menu = adapted.menu;
  const coverage = opts.coverage || rng.weighted(menu);
  const seen = seenBefore(dc, call);
  const run = isRun(play);
  // How a defense plays a call it has seen, and the front by what it expects.
  // (A screen against what he expects is the engine's own: it reads the snap's run read.)
  const kind = run ? "run" : "pass";
  const one = { defReact: 1, ballHawk: 1, rushTime: 1 };
  const played = defenseKnobs(one, { seen, runRead: pRun, kind });
  const mods = { defReact: played.defReact, rushTime: played.rushTime, ballHawk: played.ballHawk, runKey: run ? recognition(seen).runKey : 0 };
  const answered = seen >= 1 && !run && (custom ? adapted.answers.has(coverage) : !conceptBeats(play.concept, coverage, sit));
  if (seen >= 1) {
    why.push(`He has seen ${play.name} from this formation ${seen === 1 ? "once" : `${seen} times`} already: ${answered ? "he called a coverage to take it away, and they" : "they"} ${run ? "fit it faster" : "broke on it faster"}.`);
  }
  const bucket = bucketOf(sit.down, sit.togo);
  const t = tally(dc.log, (e) => e.bucket === bucket);
  const tp = tally(dc.log, (e) => e.personnel === call.personnel);
  if (sitRegime === "prevent") why.push("Late-clock prevent: extra DBs protecting deep and the sidelines.");
  else if (sitRegime === "twoMinute") why.push("Two-minute defense: playing pass first and guarding the sidelines.");
  else if (sitRegime === "fourMinute" && pRun >= 0.7) why.push("Four-minute box: selling out against the run to get the ball back.");
  const spotLbl = sit.isTwoPt ? "2-pt try" : BUCKETS[bucket].label;
  if (lean >= 0.12) {
    if (!sit.isTwoPt && t.n >= 3 && t.runs / t.n >= 0.65) why.push(`You had run on ${t.runs} of ${t.n} on ${spotLbl}: he was playing run.`);
    else if (tp.n >= 3 && tp.runs / tp.n >= 0.65) why.push(`${call.personnel} personnel had been a run ${tp.runs} of ${tp.n} times: he was playing run.`);
    else why.push(`${spotLbl} with ${call.personnel} personnel ${alignmentOf(call.formation, formDef) === "center" ? "under center" : "on the field"}: he leaned run.`);
  } else if (lean <= -0.15) {
    if (!sit.isTwoPt && t.n >= 3 && t.runs / t.n <= 0.34) why.push(`You had thrown on ${t.n - t.runs} of ${t.n} on ${spotLbl}: he was playing pass.`);
    else why.push(`${spotLbl}: he was playing pass.`);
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
  return { personnel, coverage, pRun, seen, answered, trappedPersonnel, mods, why, paBite };
}

// Write the snap in his book and let the result move him.
export function recordPlay(dc, sit, call, defense, outcome) {
  const play = playOf(call);
  const custom = isCustomCall(call);
  const formDef = custom ? formDefOf(call) : null;
  const run = outcome.kind === "run";
  const cov = COVERAGES[defense.coverage];
  dc.log.push({
    bucket: bucketOf(sit.down, sit.togo),
    personnel: call.personnel,
    formation: lookFormKey(call),
    align: alignmentOf(call.formation, formDef),
    empty: !!(formDef && formDef.empty),
    play: call.play,
    sig: custom ? customCallSignature(call) : null,
    custom,
    isNamedConcept: !!play.isNamedConcept,
    concept: play.concept,
    name: play.name,
    type: play.type,
    profile: custom && !run ? scoutCallProfile(call, formDef) : null,
    coverage: defense.coverage,
    family: cov ? cov.family : null,
    run,
    side: run ? runSide(call) * call.dir : 0,
    success: !!outcome.success,
    yards: outcome.yards || 0,
    sack: outcome.kind === "sack",
    int: outcome.kind === "int",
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
