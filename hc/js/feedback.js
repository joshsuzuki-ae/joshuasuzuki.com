import { COVERAGES, conceptBeats as conceptFits, beatsSituation, isMan } from "../../qb/js/sim/defense.js";
import { CONCEPT_VALUE } from "../../qb/js/sim/concept-beats.js";
import { CONCEPTS, formationsFor } from "../../qb/js/sim/offense.js";
import { RUN_TYPES } from "../../qb/js/sim/run-game.js";
import { spotText, playDuration } from "../../qb/js/sim/series.js";
import { hypot } from "../../qb/js/sim/math.js";
import { PROTECTIONS, tagOf, callTokens, calledPlayName, formDefOf, routesOut, playAllowed } from "./call.js";
import { isCustomCall } from "./custom.js";
import { isRun, isDropback, installFor, conceptTargetText } from "./install.js";
import { personnelName, bucketOf, describeCustomMatchup } from "./defense-ai.js";
import { isSuccess, gainOf, needFor } from "./snap.js";

// After the whistle: one coherent coaching readout per snap.
// - Matchup bar: what you called vs. what they were in (each printed once).
// - Headline tone comes strictly from result fields (first down, TD, turnover,
//   safety, points, sack).
// - Grade + Built-for + Verdict come from one call-grade verdict; "call it
//   again" appears on A/B misses with no counter, and "What beats it" shows
//   ONLY on C/D calls with legal, situational calls that pass conceptBeats().
// - Decider is facts only: a short uppercase label + record numbers/enums from
//   DECIDER_TEMPLATES, each gated by one predicate over record fields (or null).
// - Actionable warnings (fatigue, repeat-call recognition, unbought fakes,
//   safety depth) stay visible on the card instead of hidden in Snap notes.

const pct = (v) => `${Math.round(v * 100)}%`;
const yds = (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} yd/play`;
const KEY_NAMES = { flat: "flat defender", corner: "cornerback", post: "post safety" };

// The engine's picture of a throw (readSnapshot `open`): 0.7 when the first defender gets to the catch point
// with the ball; under 0.4 he is there two tenths of a second ahead of it.
const OPEN = 0.7;
const COVERED = 0.4;
const FAST_SACK_T = 2.6;
const DEFLECTED_WHY = new Set(["tipped", "batted at the line", "broken up", "contested"]);
const SHORT_SCREEN_FLAT = new Set(["screen", "bubble", "flat", "arrow", "checkdown", "swing"]);
const ROLE_LABELS = { DIME: "DB", LCB: "CB", RCB: "CB", LE: "DE", RE: "DE", LDT: "DT", RDT: "DT", NT: "DT", LILB: "LB", RILB: "LB", LOLB: "OLB", ROLB: "OLB" };

// How often a call "wins" from this down and distance, for grading on a curve.
const PAR = { "1st": 0.46, "2S": 0.6, "2M": 0.46, "2L": 0.3, "3S": 0.58, "3M": 0.42, "3L": 0.24, "4S": 0.56, "4L": 0.22 };
const TWO_PT_PAR = 0.48;

const RUN_TARGETS = {
  insideZone: "a light box",
  wideZone: "a light edge",
  duo: "a heavy box downhill",
  power: "short-yardage fronts with a lead blocker",
  counter: "fast-flowing linebackers",
  draw: "a pass rush dropping deep",
};

const COV_WEAK = {
  cover0: "quick hot slants, screens, or max-pro shots",
  cover1: "crossing routes, picks, or outside fades",
  cover1Blitz: "hot slants, screens, or quick outs",
  cover1Dog: "6–7 man protection, screens, or quick hot throws",
  cover2: "the sideline hole, seams, or smash hi-lo",
  tampa2: "sideline holes, digs under the Mike, or smash",
  twoMan: "runs, rub routes, or sideline comebacks",
  cover3: "seams, curl-flat stretches, or deep crossers",
  cover3Match: "the flat, digs under the hooks, or screens",
  cover4: "the flats, checkdowns, or shallow crossers",
  cover6: "seams/smash to the Cover 2 side or flats vs Quarters",
  palms: "#1 curls and digs behind the driving corner",
  fireZone: "hot throws into the vacated blitz lane",
  simPressure: "4-man protection checks and seams vs Cover 3",
};

function covWeakText(covKey, canRun) {
  if (covKey === "twoMan" && !canRun) return "rub routes, crossers, or sideline comebacks";
  return COV_WEAK[covKey] || COVERAGES[covKey]?.name || "coverage";
}

export function gradeLetter(grade, sit) {
  const par = sit && sit.isTwoPt ? TWO_PT_PAR : PAR[bucketOf(sit.down, sit.togo)];
  const d = grade.success - par;
  return d >= 0.14 ? "A" : d >= 0.02 ? "B" : d >= -0.12 ? "C" : "D";
}

function snapPrefix(text) {
  if (/^on this snap:/i.test(text)) return text;
  return `On this snap: ${text}`;
}

// Keep the coverage blurb faithful to the actual rush count on the field
// (e.g. Dime 4-1-6 has only one linebacker, so Cover 1 Dog brings 5, not 6).
function defenseBlurb(state, cov) {
  const n = state.rushers.length;
  if (state.coverageKey === "cover1Dog" && n > 0 && n < 6) {
    return `A-gap pressure from Dime: the lone linebacker blitzes with man underneath and one safety deep. ${n === 5 ? "Five" : n} rushers — get it out on time.`;
  }
  if (state.coverageKey === "cover0" && n > 0 && n < 6) {
    return `Zero help deep. Everyone is manned up and ${n === 5 ? "five" : n} come. The ball has to come out now.`;
  }
  return cov.blurb;
}

// A throw is "deep" only when it actually travels downfield — never a short
// shallow/stick/flat route thrown horizontally across the field.
function isDeepThrow(state, tgt, th) {
  if (!th || !th.deep || !tgt) return false;
  if (tgt.route && tgt.route.depth === "short") return false;
  const ti = state.throwInfo;
  const airY = ti && ti.aim && Number.isFinite(ti.aim.y) ? ti.aim.y - state.los : tgt.y - state.los;
  if (tgt.route && tgt.route.depth === "deep") return airY >= 10;
  return airY >= 15;
}

function incompletePhrase(why, who, route) {
  switch (why) {
    case "tipped":
      return `a defender tipped the pass to ${who}`;
    case "batted at the line":
      return "a lineman batted it down at the line";
    case "broken up":
      return `a defender broke up the ${route} to ${who}`;
    case "contested":
      return `tight coverage contested the ${route} to ${who}`;
    case "dropped":
      return `${who} dropped the ${route}`;
    case "overthrown":
      return `the QB overthrew ${who}`;
    case "off target":
      return `the throw to ${who}'s ${route} came down off target`;
    case "uncatchable":
      return `the throw to ${who} sailed uncatchable`;
    case "out of bounds":
      return `the throw to ${who} carried out of bounds`;
    case "thrown away":
      return "the QB threw it away";
    default:
      return `the ${route} to ${who} didn't connect`;
  }
}

const RUN_REASONS = {
  numbers: (o) => {
    const blk = Math.round(o.box.blk.count);
    const hats = Math.round(o.box.hats.count);
    if (blk > hats) return ["good", `You had the numbers: ${blk} blockers for ${hats} in the box.`];
    if (blk === hats) return ["good", `Even box (${blk} blockers for ${hats}) with blocking leverage to the run side.`];
    return ["good", `Run-side blocking leverage despite ${hats} vs ${blk} overall.`];
  },
  outnumbered: (o) => {
    const blk = Math.round(o.box.blk.count);
    const hats = Math.round(o.box.hats.count);
    if (hats > blk) return ["bad", `Outnumbered up front: ${hats} in the box against ${blk} blockers.`];
    return ["bad", `Even box (${hats} vs ${blk}), front leverage favored the defense.`];
  },
  keyed: (o) => ["bad", `He was playing run (${pct(o.runRead)}): the linebackers fit it downhill.`],
  unexpected: (o) => ["good", `He was playing pass (${pct(1 - o.runRead)}): the run fits were light and late.`],
  drawVsPass: (o, _v, ctx) => [
    "good",
    ctx.cov.pressure || isMan(ctx.covKey)
      ? `Draw vs ${ctx.rushers}-man rush (${pct(1 - o.runRead)} pass read).`
      : `Draw vs ${pct(1 - o.runRead)} pass read (${ctx.rushers}-man rush, ${Math.max(0, 11 - ctx.rushers)} in coverage).`,
  ],
  drawVsRun: (o) => ["bad", `Draw vs ${pct(o.runRead)} run read: front stayed home.`],
  flowed: (_o, v, ctx) => (v > 0 && ctx.gained >= 3 ? ["good", `Counter cut back for ${ctx.gained} yd.`] : null),
  blitzVacated: (_o, _v, ctx) => (ctx.gained >= 3 ? ["good", `Blitz vs run (${ctx.rushers} rushed): ${ctx.gained} yd into vacated gap.`] : null),
  blitzHit: (_o, _v, ctx) => (ctx.gained <= 2 ? ["bad", `Blitz vs run (${ctx.rushers} rushed): stopped for ${ctx.gained} yd.`] : null),
  noLead: () => ["bad", "Power without a lead blocker: nobody for the extra man at the point of attack."],
  back: (_o, v, ctx) => (v > 0 ? (ctx.gained >= 3 ? ["good", "Feature back carried it."] : null) : ctx.gained <= 3 ? ["bad", "Backup back in the game."] : null),
  tiredBack: () => ["bad", "The back is gassed: sub him out."],
  powerBack: (_o, _v, ctx) => (ctx.gained >= 1 ? ["good", `Power back finished for ${ctx.gained} yd.`] : null),
  shortYardage: () => ["bad", "Short yardage: front loaded against the run."],
  sticks: () => ["bad", "Short distance on money down: front played the line to gain."],
};

function screenReasons(play, result, cov, letter, facts) {
  const out = [];
  if (play.ai.threw && play.ai.threw.why === "screenCovered") {
    const tone = letter === "A" || letter === "B" ? "info" : "bad";
    const text = "The screen man was covered before he could slip out, so the quarterback put it in the dirt.";
    return [[tone, tone === "info" ? snapPrefix(text) : text]];
  }
  if (result.kind !== "complete") {
    if (result.kind !== "sack" && result.kind !== "int" && result.why !== "dropped" && !DEFLECTED_WHY.has(result.why)) {
      out.push(["info", "On this snap: The screen never got going because the throw didn't get there."]);
    }
    return out;
  }
  const gained = facts ? facts.gained : Math.round(gainOf(result));
  const worked = gained >= 5 || !!(facts && (facts.isFirstDown || facts.isTd));
  const man = isMan(play.state.coverageKey);
  const badCall = letter === "D";
  const goodCall = letter === "A" || letter === "B";
  const pos = (text) => (badCall || letter === "C" ? ["info", snapPrefix(text)] : ["good", text]);
  const neg = (text) => (goodCall ? ["info", snapPrefix(text)] : ["bad", text]);
  if (cov.pressure) {
    out.push(worked ? pos("The blitzers ran past the screen: blockers out in front and nobody home.") : neg("They brought pressure, but the man assigned to the screen man stayed with him."));
  } else if (cov.fake) {
    out.push(worked ? pos("They showed pressure and dropped out, and the convoy still got to them.") : neg("They showed pressure and dropped out: defenders were sitting where the screen went."));
  } else if (man) {
    out.push(worked ? pos("Man coverage: the defenders had their backs to the screen.") : neg("Man coverage: his defender ran with the screen man and beat the block."));
  } else {
    out.push(worked ? pos("The convoy got to the zone defenders before they could rally.") : neg("Zone eyes saw the screen develop and rallied to it."));
  }
  const pRun = play.state.hc.defense.pRun ?? 0.5;
  if (worked && pRun <= 0.35) out.push(pos("He was playing pass, so the rush came hard upfield and out of the play."));
  if (!worked && pRun >= 0.6) out.push(neg("He was playing run: the front stayed home and the screen had no room."));
  return out;
}

function cutReason(play, won) {
  const s = play.state;
  const id = s.throwInfo && s.throwInfo.targetId;
  const by = id && s.byId[id].cutBy ? s.byId[s.byId[id].cutBy] : null;
  if (!by || !by.ai.cut || !by.ai.cut.collided || won) return null;
  const { down, togo } = s.hc.sit;
  return ["bad", `${down === 3 ? "Third" : "Fourth"} and ${Math.round(togo)}: an underneath defender cut ${s.byId[id].label}'s crossing route, got his hands on him and ran with him.`];
}

function runReasons(play, gained) {
  const s = play.state;
  const o = play.run.outlook;
  const ctx = { cov: COVERAGES[s.coverageKey], covKey: s.coverageKey, rushers: Array.isArray(s.rushers) ? s.rushers.length : 0, gained };
  return [...o.factors]
    .sort((a, b) => Math.abs(b.v) - Math.abs(a.v))
    .map((f) => (RUN_REASONS[f.label] ? RUN_REASONS[f.label](o, f.v, ctx) : null))
    .filter(Boolean);
}

function label(state, id) {
  const p = state.byId[id];
  return p ? p.label : "the receiver";
}

function routeName(state, id) {
  const p = state.byId[id];
  return p && p.route ? p.route.name.toLowerCase() : "route";
}

function missedOpenRead(state, threwId) {
  const ti = state.throwInfo;
  if (!ti || !ti.readSnapshot || !threwId) return null;
  const mine = ti.readSnapshot.find((x) => x.id === threwId);
  const top = ti.readSnapshot
    .filter((x) => x.readNum && x.id !== threwId && (!mine || x.depth >= mine.depth - 1))
    .reduce((m, x) => (x.open > m.open ? x : m), { open: 0 });
  if (top.id && mine && top.open - mine.open > 0.4 && top.open > OPEN && top.depth >= mine.depth - 1) return top;
  return null;
}

// What the quarterback did on this snap — faithful to route depth and actual incomplete cause.
function qbReason(play, result, letter) {
  const s = play.state;
  const ai = play.ai;
  const th = ai.threw;
  const ti = s.throwInfo;
  const badCall = letter === "D";
  const goodCall = letter === "A" || letter === "B";
  const doneTone = (done) => (done && goodCall ? "good" : "info");
  const snapIfNotGood = (done, text) => (done && badCall ? ["info", snapPrefix(text)] : [doneTone(done), text]);
  if (!th) {
    if (result.kind === "sack") {
      if (s.hotFree && ai.hot && !ai.hot.saw) return ["bad", "A rusher came free and the quarterback never saw him: no hot throw."];
      if (ai.heldUntil != null) return ["bad", "A rusher was closing on him as he went to throw, and he couldn't get it out."];
      if (s.hotFree) return ["bad", "A rusher came free and the hot route wasn't open in time."];
      if (result.t < FAST_SACK_T) return ["bad", `The rush got to him in ${result.t.toFixed(1)} seconds before the routes could break.`];
      return ["bad", `The quarterback held it ${result.t.toFixed(1)} seconds and nothing came open.`];
    }
    return null;
  }
  if (!th.id) return ["info", th.why === "pressure" ? "Under pressure with nobody open, he threw it away." : "Nothing came open, so he threw it away."];
  const tgt = s.byId[th.id];
  const who = label(s, th.id);
  const route = routeName(s, th.id);
  const n = ((ai.reads && ai.reads.length ? ai.reads : s.reads).find((r) => r.id === th.id) || {}).n;
  const missed = missedOpenRead(s, th.id);
  const done = result.kind === "complete";
  if (done && result.catcher && s.byId[result.catcher] && th.id && result.catcher !== th.id) {
    return snapIfNotGood(true, `Caught by ${label(s, result.catcher)}${ti ? `, ${ti.t.toFixed(1)} seconds after the snap` : ""}.`);
  }
  if (result.kind === "int") {
    if (th.real < COVERED) return ["bad", `The quarterback forced it to ${who} into coverage${missed ? `; ${missed.label} was open` : ""}.`];
    return ["bad", `He threw the ${route} to ${who} and a defender jumped it.`];
  }
  switch (th.why) {
    case "hot":
      return snapIfNotGood(done, `The quarterback saw the free rusher and threw hot to ${who}.`);
    case "hotLate":
      return ["bad", `He didn't see the free rusher until it was on him, and got it out late to ${who}.`];
    case "alert":
      return snapIfNotGood(done, `He took your tag: the ${route} to ${who}.`);
    case "rpo": {
      const ok = !!(ai.rpo && ai.rpo.right);
      const text = ok
        ? `RPO pull: conflict defender bit on run, threw to ${who}.`
        : `RPO pull: conflict defender stayed on pass, threw to ${who}.`;
      return ok ? snapIfNotGood(true, text) : [done && goodCall ? "info" : "bad", text];
    }
    case "checkdown":
      return [missed ? (done && goodCall ? "info" : "bad") : "info", missed ? `He checked down to ${who} and missed ${missed.label} coming open.` : `Nothing downfield came open in time, so he checked it down to ${who}.`];
    case "oneOnOne":
      return ["info", `They brought pressure with men kept in to block, so he took the one-on-one to ${who}.`];
    case "underPressure":
      return ["info", `With the rush on him he got it out to ${who}.`];
    case "late":
      return ["info", `Late in the down he came back to ${who}.`];
    default: {
      const key = ai.key && ai.key.toId === th.id ? ai.key : null;
      const keyName = (key && KEY_NAMES[key.job]) || (CONCEPTS[s.concept] && CONCEPTS[s.concept].key) || "coverage";
      if (key && !key.right && !done) return ["bad", `He misread the ${keyName} and threw the ${route} to ${who}; the ${routeName(s, key.offId)} was the read.`];
      if (!done && DEFLECTED_WHY.has(result.why)) {
        const whyText = incompletePhrase(result.why, who, route);
        return ["info", `${whyText[0].toUpperCase() + whyText.slice(1)}.`];
      }
      if (missed) {
        const text = `He threw the ${route} to ${who}, read ${n}; ${missed.label} was more open.`;
        return done && goodCall ? ["info", snapPrefix(text)] : ["bad", text];
      }
      if (!done && isDeepThrow(s, tgt, th) && th.real >= OPEN) {
        const deepRoute = /^deep\b/i.test(route) ? route : `deep ${route}`;
        return ["info", `The ${deepRoute} to ${who} was open and ${incompletePhrase(result.why, who, route)}: the long ball is his hardest throw.`];
      }
      if (!done && th.real >= OPEN) {
        return ["info", `The ${route} to ${who} was open, but ${incompletePhrase(result.why, who, route)}.`];
      }
      const beat = ai.log.some((e) => e.kind === "beat" && e.id === th.id);
      if (done && key && key.right) return snapIfNotGood(true, `He ${beat ? `waited a beat for ${who} to clear the defender inside him, read` : "read"} the ${keyName} ("${key.move}") and threw the ${route}${beat ? "" : ` to ${who}`}, ${ti ? `${ti.t.toFixed(1)} seconds after the snap` : "on time"}.`);
      if (done && beat) return snapIfNotGood(true, `He waited a beat for ${who} to clear the defender inside him, then hit the ${route}, ${ti ? `${ti.t.toFixed(1)} seconds after the snap` : "on time"}.`);
      if (done) return snapIfNotGood(true, `The quarterback hit read ${n || 1}, the ${route} to ${who}, ${ti ? `${ti.t.toFixed(1)} seconds after the snap` : "on time"}.`);
      const whyText = incompletePhrase(result.why, who, route);
      return ["info", `${whyText[0].toUpperCase() + whyText.slice(1)} (read ${n || 1}${ti ? `, ${ti.t.toFixed(1)}s` : ""}).`];
    }
  }
}

function protectionReason(play, result) {
  const s = play.state;
  const call = s.hc.call;
  const cov = COVERAGES[s.coverageKey];
  if (!s.protection || !isDropback(s.hc.play)) return null;
  const rushers = s.rushers.length;
  const blockers = s.blockers.length;
  const free = s.protection.free.length;
  const name = PROTECTIONS[call.protection].name.toLowerCase();
  const ti = s.throwInfo;
  const th = play.ai && play.ai.threw;
  const tid = (th && th.id) || (ti && ti.targetId) || null;
  const tSnap = ti && ti.readSnapshot && tid ? ti.readSnapshot.find((x) => x.id === tid) : null;
  const tgtOpen = ((tSnap && Number.isFinite(tSnap.open) ? tSnap.open : th && Number.isFinite(th.real) ? th.real : 0) >= OPEN) && !(ti && ti.throwaway);
  const pressured = !!(
    (ti && (ti.pressure === "muddy" || ti.pressure === "hurried")) ||
    (th && (th.why === "underPressure" || th.pressure === "muddy" || th.pressure === "hurried"))
  );
  if (free > 0) return ["bad", `They sent ${rushers} and you had ${blockers} blocking${call.protection === "scat" ? " in scat" : ""}: one came free.`];
  if (result.kind === "sack" && rushers <= blockers) {
    if (result.t >= FAST_SACK_T) return ["info", `${blockers} blockers held up against ${rushers} rushers for ${result.t.toFixed(1)}s before the pocket collapsed.`];
    return ["bad", `${rushers} rushed ${blockers} blockers (${name}); the line lost a one-on-one in ${result.t.toFixed(1)}s.`];
  }
  if (cov.pressure && pressured) {
    const pState = (ti && ti.pressure === "hurried") || (th && th.pressure === "hurried") ? "hurried" : "muddy";
    return ["info", `${rushers} rushed ${blockers} blockers: pocket got ${pState}.`];
  }
  if (cov.pressure) return ["good", `They sent ${rushers}; ${blockers} blockers picked it up${call.protection === "max" ? " in max protect" : ""}.`];
  if (cov.fake && call.protection === "max" && (result.kind === "sack" || (result.kind === "incomplete" && !tgtOpen))) {
    return ["bad", `Showed pressure and dropped out: max protect left ${routesOut(call)} routes against ${Math.max(0, 11 - rushers)} in coverage.`];
  }
  if (call.protection === "max" && rushers <= 4 && (result.kind === "sack" || (result.kind === "incomplete" && !tgtOpen))) {
    return ["bad", `Max protect vs ${rushers}-man rush: ${routesOut(call)} routes out against ${Math.max(0, 11 - rushers)} in coverage.`];
  }
  return null;
}

function personnelReason(play, result) {
  const s = play.state;
  const { call, defense } = s.hc;
  const heavy = call.personnel === "12" || call.personnel === "13" || call.personnel === "21";
  const run = result.kind === "run";
  const hats = play.run && play.run.outlook ? play.run.outlook.box.hats.count : null;
  if (run && heavy && defense.personnel !== "base") return ["good", `They matched ${call.personnel} personnel with ${defense.personnel}: a defensive back in the run fit.`];
  if (run && defense.personnel === "dime") return ["good", "Dime on the field: one linebacker in the box."];
  if (run && call.personnel === "11" && defense.personnel === "nickel" && gainOf(result) >= 5 && (hats === null || hats <= 6)) {
    return ["info", `11 personnel kept them in nickel: ${hats ?? 6} in the box.`];
  }
  if (!run && heavy && defense.personnel === "base") {
    const ti = s.throwInfo;
    const snap = ti && ti.readSnapshot ? ti.readSnapshot.find((x) => x.id === ti.targetId) : null;
    const near = snap && snap.near ? s.byId[snap.near] : null;
    const tgt = ti && ti.targetId ? s.byId[ti.targetId] : null;
    if (tgt && near && near.pos === "LB" && (tgt.pos === "TE" || tgt.pos === "RB")) return [result.kind === "complete" ? "good" : "info", `${call.personnel} personnel got their base defense: your ${tgt.pos === "TE" ? "tight end" : "back"} on a linebacker.`];
    return ["info", `${call.personnel} personnel got their base defense and its short coverage menu.`];
  }
  return null;
}

function tendencyReason(play, result) {
  const s = play.state;
  const { defense } = s.hc;
  const hcPlay = s.hc.play;
  if (result.kind === "run") return null;
  const good = result.kind === "complete";
  if ((hcPlay.type === "pa" || hcPlay.type === "trick") && defense.pRun >= 0.55) return [good ? "good" : "info", `He was playing run (${pct(defense.pRun)}): the fake pulled the linebackers up.`];
  if ((hcPlay.type === "pa" || hcPlay.type === "trick") && defense.pRun <= 0.3) return ["bad", `He was playing pass (${pct(1 - defense.pRun)}): nobody bit on the fake.`];
  if (defense.pRun <= 0.2 && !good) return ["bad", `He knew it was a pass (${pct(1 - defense.pRun)}): the rush teed off.`];
  if (defense.pRun >= 0.62 && good) return ["good", `He was playing run (${pct(defense.pRun)}) and you threw it.`];
  return null;
}

// Pure facts extracted strictly from the snap record (state, result, entry,
// grade, built). Every decider predicate and headline rule reads only from
// this object — zero intent verbs, zero metaphors, zero hidden fields.
export function snapFacts(play, entry, built = null, letter = null) {
  const s = play.state;
  const ai = play.ai || {};
  const th = ai.threw || null;
  const ti = s.throwInfo || null;
  const { call, defense, sit } = s.hc;
  const hcPlay = s.hc.play;
  const result = play.result;
  const cov = COVERAGES[s.coverageKey];
  const gained = Number.isFinite(entry.gained) ? entry.gained : Math.round(gainOf(result));

  const isTwoPt = !!(entry.isTwoPt || sit.isTwoPt);
  const isPick6 = result.kind === "int" && !!result.pick6;
  const isInt = result.kind === "int";
  const isFumble = !isInt && !!(result.turnover || entry.turnover);
  const isTurnover = isInt || isFumble;
  const twoPtGood = isTwoPt
    ? entry.tryRes
      ? !!entry.tryRes.good
      : !isTurnover && (!!entry.td || !!result.td || gained >= (sit.togo ?? 2))
    : false;
  const isTd = !isTwoPt && !isTurnover && !!(entry.td || result.td);

  const beforeLos = entry.before && Number.isFinite(entry.before.los) ? entry.before.los : sit.los;
  const beforeDown = entry.before && Number.isFinite(entry.before.down) ? entry.before.down : sit.down;
  const beforeTogo = entry.before && Number.isFinite(entry.before.togo) ? entry.before.togo : sit.togo;
  const beforeQuarter = entry.before && Number.isFinite(entry.before.quarter) ? entry.before.quarter : sit.quarter;
  const beforeClock = entry.before && Number.isFinite(entry.before.clock) ? entry.before.clock : sit.clock;

  const overKind = entry.over ? entry.over.kind : null;
  const isSafety = !isTwoPt && !isTurnover && !isTd && (overKind === "safety" || beforeLos + gained <= 0);
  const isFirstDown = !isTwoPt && !isTurnover && !isTd && !isSafety && !!entry.firstDown;
  const playTime = entry.playTime !== undefined ? entry.playTime : playDuration(result.t);
  const clockExpired =
    !isTwoPt &&
    !isTurnover &&
    !isTd &&
    !isSafety &&
    (overKind === "clock" || ((beforeQuarter === 2 || beforeQuarter === 4) && beforeClock > 0 && beforeClock - playTime <= 0));
  const halfExpired = clockExpired && beforeQuarter === 2;
  const gameExpired = clockExpired && beforeQuarter === 4;
  const liveClockKillKind = result.kind === "run" || result.kind === "complete" || result.kind === "scramble" || result.kind === "kneel";
  const leadingClockWin = gameExpired && (sit.margin ?? 0) > 0 && !isTurnover && !isSafety && liveClockKillKind;
  const turnoverOnDowns = !isTwoPt && !isTurnover && !isTd && !isSafety && !isFirstDown && !clockExpired && (overKind === "downs" || beforeDown >= 4);
  const shortOfSticks = !isTwoPt && !isTd && !isTurnover && !isSafety && !isFirstDown ? Math.max(0, Math.ceil(beforeTogo - gained)) : 0;

  const won = isTwoPt
    ? twoPtGood
    : leadingClockWin
      ? true
      : isTurnover || isSafety || turnoverOnDowns || halfExpired || gameExpired
        ? false
        : !!(isTd || isFirstDown || isSuccess(result, sit));

  const intendedId = (th && th.id) || (ti && ti.targetId) || null;
  const divertedCatch = !!(result.kind === "complete" && result.catcher && s.byId && s.byId[result.catcher] && intendedId && result.catcher !== intendedId);
  const intended = divertedCatch && s.byId[intendedId] ? s.byId[intendedId] : null;
  const intendedLabel = intended ? intended.label : null;
  const targetId = (result.kind === "complete" && result.catcher) || intendedId || result.catcher || null;
  const tgt = targetId && s.byId ? s.byId[targetId] || null : null;
  const tgtLabel = tgt ? tgt.label : null;
  const catcherLabel = result.catcher && s.byId && s.byId[result.catcher] ? s.byId[result.catcher].label : tgtLabel || "receiver";
  const rName = tgt ? routeName(s, tgt.id) : null;
  const tgtSnap = ti && ti.readSnapshot && tgt ? ti.readSnapshot.find((x) => x.id === tgt.id) || null : null;
  const tgtSep = tgtSnap && Number.isFinite(tgtSnap.sep) ? tgtSnap.sep : null;
  const tgtDepth = tgtSnap && Number.isFinite(tgtSnap.depth) ? tgtSnap.depth : null;
  const tgtOpenVal = tgtSnap && Number.isFinite(tgtSnap.open) ? tgtSnap.open : !divertedCatch && th && Number.isFinite(th.real) ? th.real : null;
  const tgtOpen = tgtOpenVal !== null && tgtOpenVal >= OPEN;
  const isDeflected = result.kind === "incomplete" && DEFLECTED_WHY.has(result.why);
  const releaseSepText = tgtSep !== null ? `${tgtSep.toFixed(1)} yd at release` : "";
  const sepPhrase =
    !divertedCatch && tgtSep !== null
      ? !isDeflected && !isInt && tgtOpen && tgtSep >= 1.5
        ? ` open by ${tgtSep.toFixed(1)} yd`
        : `, ${releaseSepText}`
      : "";
  const openNonDeflectedMiss = !!(result.kind === "incomplete" && tgtOpen && !isDeflected && !(ti && ti.throwaway));

  const tacklerRaw = result.by && s.byId && s.byId[result.by] ? s.byId[result.by].role || s.byId[result.by].label || null : null;
  const tackler = tacklerRaw ? ROLE_LABELS[tacklerRaw] || tacklerRaw : null;
  const isScreenPlay = hcPlay.type === "screen" || !!s.screen;
  let convoyText = null;
  if (isScreenPlay) {
    const ids = s.screen ? [...(s.screen.ol || []), ...(s.screen.stalk || [])] : [];
    const total = ids.length;
    const blocked = ids
      .map((id) => s.byId && s.byId[id])
      .filter((b) => b && b.screenBlock && (b.screenBlock.engaged || b.screenBlock.last)).length;
    convoyText = total === 0 ? "no convoy" : blocked === 0 ? "0 convoy blocks" : `${blocked}/${total} convoy blocks`;
  }
  const isShortScreenOrFlat =
    result.kind === "complete" &&
    !isTd &&
    !isFirstDown &&
    ((isScreenPlay && (gained < 5 || !won)) ||
      (!isScreenPlay && gained <= 1 && !!(tgt && SHORT_SCREEN_FLAT.has(tgt.routeKey))));

  const outlook = play.run && play.run.outlook ? play.run.outlook : null;
  const hats = outlook && outlook.box && outlook.box.hats && Number.isFinite(outlook.box.hats.count) ? outlook.box.hats.count : null;
  const blk = outlook && outlook.box && outlook.box.blk && Number.isFinite(outlook.box.blk.count) ? outlook.box.blk.count : null;
  const hasBox = hats !== null && blk !== null;
  const runRead = outlook && Number.isFinite(outlook.runRead) ? outlook.runRead : defense.pRun ?? 0.5;
  const rpoBite = typeof s.rpoBite === "boolean" ? s.rpoBite : null;

  const rushers = Array.isArray(s.rushers) ? s.rushers.length : 0;
  const blockers = Array.isArray(s.blockers) ? s.blockers.length : 0;
  const hasProtection = !!(s.protection && Array.isArray(s.protection.free));
  const free = hasProtection ? s.protection.free.length : 0;

  const resultT = Number.isFinite(result.t) ? result.t.toFixed(1) : null;
  const throwT = ti && Number.isFinite(ti.t) ? ti.t.toFixed(1) : null;
  const throwaway = !!(ti && ti.throwaway);
  const pocketPressure = ti && ti.pressure ? ti.pressure : null;
  const downOrd = beforeDown === 1 ? "1st" : beforeDown === 2 ? "2nd" : beforeDown === 3 ? "3rd" : "4th";

  return {
    play,
    state: s,
    entry,
    call,
    hcPlay,
    defense,
    sit,
    result,
    cov,
    built,
    letter,
    goodCall: letter === "A" || letter === "B",
    gained,
    won,
    isTwoPt,
    twoPtGood,
    isPick6,
    isInt,
    isFumble,
    isTurnover,
    isTd,
    isSafety,
    isFirstDown,
    overKind,
    clockExpired,
    halfExpired,
    gameExpired,
    leadingClockWin,
    turnoverOnDowns,
    shortOfSticks,
    beforeLos,
    beforeSpot: spotText(beforeLos),
    beforeDown,
    beforeTogo,
    downLbl: `${downOrd} & ${Math.max(1, Math.round(beforeTogo))}`,
    runLabel: hcPlay.type === "rpo" ? "Handoff" : calledPlayName(call, hcPlay),
    isDropback: isDropback(hcPlay),
    hasProtection,
    rushers,
    blockers,
    free,
    defPkg: personnelName(defense.personnel),
    hasBox,
    hats,
    blk,
    runRead,
    rpoBite,
    rpoPullPrefix: hcPlay.type === "rpo" ? "RPO pull, " : "",
    divertedCatch,
    intendedLabel,
    tgt,
    tgtLabel,
    catcherLabel,
    routeName: rName,
    tgtSnap,
    tgtSep,
    tgtDepth,
    tgtOpenVal,
    tgtOpen,
    isDeflected,
    releaseSepText,
    sepPhrase,
    openNonDeflectedMiss,
    tackler,
    convoyText,
    isShortScreenOrFlat,
    resultT,
    throwT,
    throwaway,
    pocketPressure,
  };
}

// Headline text and tone come strictly from result fields (first down,
// touchdown, turnover, safety, points, sack, clock-ending win) — never from par/grade guesses.
function headline(f) {
  if (f.isTwoPt) {
    return { text: f.twoPtGood ? "2-Pt Conversion GOOD! (+2)" : "2-Pt Conversion Failed", tone: f.twoPtGood ? "good" : "bad" };
  }
  const y = Math.abs(f.gained);
  if (f.isPick6) return { text: "Intercepted — Pick-Six (-7)", tone: "bad" };
  if (f.isInt) return { text: "Intercepted", tone: "bad" };
  if (f.isSafety) {
    if (f.result.kind === "sack") return { text: `Safety (-2) — sacked for a loss of ${y}`, tone: "bad" };
    if (f.result.kind === "run") return { text: `Safety (-2) — ${f.runLabel} for ${f.gained}`, tone: "bad" };
    if (f.result.kind === "complete") return { text: `Safety (-2) — complete to ${f.catcherLabel} for ${f.gained}`, tone: "bad" };
    return { text: "Safety (-2)", tone: "bad" };
  }
  if (f.isFumble) {
    return { text: f.result.kind === "sack" ? "Strip sack — fumble lost" : "Fumble lost", tone: "bad" };
  }
  if (f.isTd) {
    if (f.result.kind === "run") return { text: `Touchdown! ${f.runLabel} for ${f.gained} yd`, tone: "good" };
    if (f.result.kind === "complete") return { text: `Touchdown! ${f.catcherLabel} for ${f.gained} yd`, tone: "good" };
    if (f.result.kind === "scramble") return { text: `Touchdown! QB scramble for ${f.gained} yd`, tone: "good" };
    return { text: "Touchdown!", tone: "good" };
  }
  const liveFirstDown = f.isFirstDown && !f.clockExpired;
  const suffix = liveFirstDown ? ": first down" : f.turnoverOnDowns ? ": turnover on downs" : "";
  const tone = f.leadingClockWin || liveFirstDown ? "good" : f.turnoverOnDowns ? "bad" : "info";
  switch (f.result.kind) {
    case "complete":
      return { text: `Complete to ${f.catcherLabel} for ${f.gained}${suffix}`, tone };
    case "run":
      return { text: `${f.runLabel} for ${f.gained}${suffix}`, tone };
    case "sack":
      return { text: `Sacked for a loss of ${y}${f.turnoverOnDowns ? ": turnover on downs" : ""}`, tone: "bad" };
    case "scramble":
      return { text: `QB scramble for ${f.gained}${suffix}`, tone };
    case "kneel":
      return { text: `QB kneel for ${f.gained}`, tone: f.leadingClockWin ? "good" : f.turnoverOnDowns ? "bad" : "info" };
    default: {
      const base = f.throwaway ? "Thrown away" : `Incomplete${f.result.why ? `: ${f.result.why}` : ""}`;
      return { text: f.turnoverOnDowns ? `${base} — turnover on downs` : base, tone: f.turnoverOnDowns ? "bad" : "info" };
    }
  }
}

function callSummary(call, hcPlay) {
  const tokens = callTokens(call);
  return {
    tokens,
    text: tokens.map((t) => t.text).join(" · "),
    custom: !!isCustomCall(call),
    playName: calledPlayName(call, hcPlay, tokens),
    tempo: call.tempo === "hurry" ? "Hurry-up" : call.tempo === "milk" ? "Milk clock" : null,
    personnel: call.personnel,
  };
}

// Single source of truth for what this call was built to beat and how it
// grades over the replays. Always framed explicitly as replay odds ("in replays"),
// never past-tense claims about this single snap.
function builtSummary(play, call, hcPlay, cov, letter, won, pending) {
  const s = play.state;
  const { defense, sit } = s.hc;
  const result = play.result;
  const isTwoPt = !!sit.isTwoPt;
  const downOrd = sit.down === 1 ? "1st" : sit.down === 2 ? "2nd" : sit.down === 3 ? "3rd" : "4th";
  const downLbl = `${downOrd} & ${Math.max(1, Math.round(sit.togo))}`;

  if (result.kind === "run" || isRun(hcPlay)) {
    const runType = (play.run && play.run.runType) || hcPlay.runType || "insideZone";
    const target = RUN_TARGETS[runType] || "a light box";
    const o = play.run && play.run.outlook;
    const fits = o
      ? o.box.blk.count >= o.box.hats.count ||
        (runType === "draw" && o.runRead < 0.5 && !cov.pressure && o.box.hats.count <= 6) ||
        (runType === "counter" && o.runRead >= 0.55 && !cov.pressure && o.box.hats.count <= o.box.blk.count + 1)
      : won;
    if (pending) return { target, fits, status: "pending", badge: "Grading", line: `Built for ${target}.` };
    const defPkg = personnelName(defense.personnel);
    if (letter === "A" || letter === "B") {
      return fits
        ? { target, fits, status: "beat", badge: "Beat it", line: `Built for ${target} — favors offense vs ${defPkg} in replays.` }
        : {
            target,
            fits,
            status: "held",
            badge: "Held up",
            line: isTwoPt
              ? `Built for ${target} — beats ${defPkg} par in 2-pt replays.`
              : `Built for ${target} — beats par vs ${defPkg} in replays.`,
          };
    }
    if (letter === "C") return { target, fits, status: "mixed", badge: "Toss-up", line: `Built for ${target} — coin flip vs ${defPkg} in replays.` };
    const hats = o ? ` (${o.box.hats.count} in the box)` : "";
    return {
      target,
      fits,
      status: "stopped",
      badge: "Stopped",
      line: fits
        ? `Built for ${target} — trails par on ${downLbl} in replays.`
        : `Built for ${target} — loses to ${defPkg}${hats} in replays.`,
    };
  }

  let target;
  let fits;
  if (hcPlay.custom && !hcPlay.isNamedConcept) {
    const match = describeCustomMatchup(call, formDefOf(call), s.coverageKey);
    target = match ? match.target : "off coverage";
    fits = match ? match.fits : false;
  } else if (CONCEPT_VALUE[beatsSituation(sit)][hcPlay.concept]) {
    fits = conceptFits(hcPlay.concept, s.coverageKey, sit);
    target = conceptTargetText(hcPlay.concept, sit, 3, fits ? s.coverageKey : null);
  } else if (hcPlay.type === "screen") {
    target = "heavy pressure and man coverage";
    fits = !!(cov.pressure || isMan(s.coverageKey) || (defense.pRun ?? 0.5) <= 0.35);
  } else {
    target = "off coverage";
    fits = false;
  }

  if (pending) return { target, fits, status: "pending", badge: "Grading", line: `Built for ${target}.` };
  if (letter === "A" || letter === "B") {
    return fits
      ? { target, fits, status: "beat", badge: "Beat it", line: `Built for ${target} — favors offense vs ${cov.name} in replays.` }
      : { target, fits, status: "held", badge: "Held up", line: `Built for ${target} — beats par vs ${cov.name} in replays.` };
  }
  if (letter === "C") return { target, fits, status: "mixed", badge: "Toss-up", line: `Built for ${target} — coin flip vs ${cov.name} in replays.` };
  return {
    target,
    fits,
    status: "stopped",
    badge: "Stopped",
    line: fits
      ? `Built for ${target} — trails par vs ${cov.name} in replays.`
      : `Built for ${target} — loses to ${cov.name} in replays.`,
  };
}

function terminalTail(f) {
  const tail = [];
  if (f.turnoverOnDowns) tail.push("turnover on downs");
  if (f.halfExpired) tail.push("half expired");
  else if (f.gameExpired) tail.push("time expired");
  return tail;
}

function formatResultTerminal(f) {
  const parts = [];
  if (f.result.kind === "scramble") {
    parts.push(f.resultT ? `QB scramble at ${f.resultT} s` : "QB scramble");
    parts.push(`${f.rushers} rushed`, `${f.blockers} blocked`, `${f.gained} yd`);
  } else if (f.result.kind === "sack") {
    parts.push(`${f.hcPlay.type} play`, f.resultT ? `sacked at ${f.resultT} s for ${f.gained} yd` : `sacked for ${f.gained} yd`);
  } else if (f.result.kind === "kneel") {
    parts.push(`QB kneel for ${f.gained} yd`);
  } else {
    parts.push(`${f.result.kind} for ${f.gained} yd`);
  }
  if (!f.isTwoPt && !f.isTd && !f.isFirstDown && f.shortOfSticks > 0) {
    parts.push(`${f.shortOfSticks} short of ${f.downLbl}`);
  } else if (!f.isTwoPt && f.isFirstDown && !f.clockExpired) {
    parts.push("first down");
  } else if (!f.isTwoPt && f.isTd) {
    parts.push("touchdown");
  }
  parts.push(...terminalTail(f));
  return parts.join(", ");
}

// Facts-only decider templates evaluated in strict priority order.
// Each entry has one predicate over record fields and formats ONLY numbers and
// enums straight from the snap record. Primary PROTECTION/BOX/THROW facts always
// take the slot over generic RESULT summaries, and COVERAGE never repeats Built-for.
// If no predicate holds, pickDecider returns null and no decider is rendered.
export const DECIDER_TEMPLATES = [
  {
    id: "SAFETY",
    part: "SAFETY",
    fields: ["entry.over.kind", "entry.before.los", "entry.gained", "result.kind", "result.t", "state.rushers.length", "state.blockers.length", "state.hc.play.type"],
    predicate: (f) => f.isSafety,
    tone: () => "bad",
    format: (f) => {
      if (f.result.kind === "sack") {
        const sAt = f.resultT ? ` at ${f.resultT} s` : "";
        const extra = f.isDropback && f.hasProtection ? `, ${f.rushers} rushed, ${f.blockers} blocked` : `, ${f.hcPlay.type} play`;
        return `sacked${sAt} for ${f.gained} yd from ${f.beforeSpot}${extra}, -2 pts`;
      }
      if (f.result.kind === "run") return `${f.runLabel} for ${f.gained} yd from ${f.beforeSpot}, -2 pts`;
      if (f.result.kind === "complete") return `complete to ${f.catcherLabel} for ${f.gained} yd from ${f.beforeSpot}, -2 pts`;
      return `${f.result.kind} for ${f.gained} yd from ${f.beforeSpot}, -2 pts`;
    },
  },
  {
    id: "TURNOVER_INT",
    part: "TURNOVER",
    fields: ["result.kind", "result.pick6", "state.throwInfo.targetId", "state.throwInfo.readSnapshot[].sep", "state.coverageKey", "entry.isTwoPt"],
    predicate: (f) => f.isInt,
    tone: () => "bad",
    format: (f) => {
      const parts = [f.tgt ? `intercepted on ${f.tgtLabel} (${f.routeName})` : "intercepted"];
      if (f.releaseSepText) parts.push(f.releaseSepText);
      parts.push(f.cov.name);
      if (f.isPick6 && !f.isTwoPt) parts.push("pick-six (-7 pts)");
      if (f.isTwoPt) parts.push("2-pt try failed");
      return parts.join(", ");
    },
  },
  {
    id: "TURNOVER_FUMBLE",
    part: "TURNOVER",
    fields: ["result.kind", "result.turnover", "result.t", "entry.turnover", "entry.gained", "state.rushers.length", "state.blockers.length", "state.hc.play.type", "entry.isTwoPt"],
    predicate: (f) => f.isFumble,
    tone: () => "bad",
    format: (f) => {
      const parts = [];
      if (f.result.kind === "sack") {
        const sAt = f.resultT ? ` at ${f.resultT} s` : "";
        if (f.isDropback && f.hasProtection) parts.push(`strip sack${sAt}`, `${f.rushers} rushed`, `${f.blockers} blocked`, "fumble lost");
        else parts.push(`strip sack${sAt} (${f.hcPlay.type})`, "fumble lost");
      } else {
        parts.push(`fumble lost on ${f.result.kind} for ${f.gained} yd`);
      }
      if (f.isTwoPt) parts.push("2-pt try failed");
      return parts.join(", ");
    },
  },
  {
    id: "PROTECTION_SACK",
    part: "PROTECTION",
    fields: ["state.hc.play.type", "state.protection.free", "state.rushers.length", "state.blockers.length", "result.kind", "result.t", "entry.over.kind"],
    predicate: (f) => f.isDropback && f.hasProtection && f.result.kind === "sack",
    tone: () => "bad",
    format: (f) => {
      const parts = [`${f.rushers} rushed`, `${f.blockers} blocked`];
      if (f.free > 0) parts.push(`${f.free} unblocked`);
      parts.push(f.resultT ? `sacked at ${f.resultT} s` : "sacked");
      parts.push(...terminalTail(f));
      return parts.join(", ");
    },
  },
  {
    id: "PROTECTION_FREE",
    part: "PROTECTION",
    fields: ["state.hc.play.type", "state.protection.free", "state.rushers.length", "state.blockers.length", "result.kind", "result.why", "state.throwInfo.throwaway", "entry.over.kind"],
    predicate: (f) => f.isDropback && f.hasProtection && f.free > 0 && f.result.kind === "incomplete",
    tone: () => "bad",
    format: (f) => {
      const end = f.throwaway
        ? "thrown away"
        : f.isDeflected
          ? f.result.why === "contested"
            ? "contested"
            : `deflected (${f.result.why})`
          : `incomplete${f.result.why ? `, ${f.result.why}` : ""}`;
      return [`${f.rushers} rushed`, `${f.blockers} blocked`, `${f.free} unblocked`, end, ...terminalTail(f)].join(", ");
    },
  },
  {
    id: "PROTECTION_PICKUP",
    part: "PROTECTION",
    fields: ["state.hc.play.type", "state.protection.free", "state.rushers.length", "state.blockers.length", "state.coverageKey", "result.kind", "result.catcher", "entry.gained", "state.throwInfo.t", "entry.over.kind"],
    predicate: (f) =>
      f.isDropback &&
      f.hasProtection &&
      !!f.cov.pressure &&
      f.free === 0 &&
      f.rushers >= 5 &&
      f.result.kind === "complete" &&
      f.won &&
      !f.isShortScreenOrFlat,
    tone: (f) => (f.goodCall && !f.clockExpired ? "good" : "info"),
    format: (f) => {
      const catchLbl = f.divertedCatch && f.intendedLabel ? `${f.catcherLabel} (intended for ${f.intendedLabel})` : f.catcherLabel;
      return [
        `${f.rushers} rushed`,
        `${f.blockers} blocked`,
        "0 unblocked",
        `complete to ${catchLbl} for ${f.gained} yd${f.throwT ? ` at ${f.throwT} s` : ""}`,
        ...terminalTail(f),
      ].join(", ");
    },
  },
  {
    id: "BOX",
    part: "BOX",
    fields: ["result.kind", "play.run.outlook.box.hats.count", "play.run.outlook.box.blk.count", "play.run.outlook.runRead", "state.hc.defense.personnel", "state.hc.play.type", "state.rpoBite", "entry.before", "entry.gained", "entry.over.kind"],
    predicate: (f) => f.result.kind === "run" && f.hasBox,
    tone: (f) => (f.turnoverOnDowns ? "bad" : f.letter === "D" ? (f.won ? "info" : "bad") : f.letter === "C" ? "info" : f.won ? "good" : "info"),
    format: (f) => {
      const parts = [`${f.hats} in the box`, `${f.blk} blockers`, f.defPkg, `${pct(f.runRead)} run read`];
      if (f.hcPlay.type === "rpo") {
        parts.push("RPO give");
        if (f.rpoBite !== null) parts.push(f.rpoBite ? "read defender on run" : "read defender on pass");
      }
      if (!f.isTwoPt && !f.isTd && !f.isFirstDown && !f.leadingClockWin && (f.beforeDown >= 3 || f.clockExpired) && f.shortOfSticks > 0) {
        parts.push(`${f.shortOfSticks} short of ${f.downLbl}`);
      }
      parts.push(...terminalTail(f));
      return parts.join(", ");
    },
  },
  {
    id: "THROW_THROWAWAY",
    part: "THROW",
    fields: ["result.kind", "state.throwInfo.throwaway", "state.throwInfo.t", "state.throwInfo.pressure", "entry.over.kind"],
    predicate: (f) => f.result.kind === "incomplete" && f.throwaway,
    tone: (f) => (f.turnoverOnDowns || f.letter === "D" ? "bad" : "info"),
    format: (f) => {
      const parts = [f.throwT ? `thrown away at ${f.throwT} s` : "thrown away"];
      if (f.pocketPressure && f.pocketPressure !== "clean") parts.push(`${f.pocketPressure} pocket`);
      parts.push(...terminalTail(f));
      return parts.join(", ");
    },
  },
  {
    id: "THROW_INCOMPLETE",
    part: "THROW",
    fields: ["result.kind", "result.why", "state.hc.play.type", "state.throwInfo.targetId", "state.throwInfo.readSnapshot[].sep", "state.throwInfo.readSnapshot[].open", "entry.over.kind"],
    predicate: (f) => f.result.kind === "incomplete",
    tone: (f) => (f.turnoverOnDowns || (f.letter === "D" && !f.openNonDeflectedMiss) ? "bad" : "info"),
    format: (f) => {
      const base = f.tgt ? `${f.rpoPullPrefix}${f.tgtLabel} (${f.routeName})` : `${f.rpoPullPrefix}pass`;
      const parts = [];
      if (f.isDeflected) {
        parts.push(base);
        if (f.result.why === "batted at the line") {
          parts.push("deflected (batted at the line)");
        } else if (f.result.why === "contested") {
          parts.push("contested");
          if (f.releaseSepText) parts.push(f.releaseSepText);
        } else {
          parts.push(`deflected (${f.result.why})`);
          if (f.releaseSepText) parts.push(f.releaseSepText);
        }
      } else {
        parts.push(`${base}${f.sepPhrase}`, "incomplete");
        if (f.result.why) parts.push(f.result.why);
      }
      parts.push(...terminalTail(f));
      return parts.join(", ");
    },
  },
  {
    id: "THROW_COMPLETE",
    part: "THROW",
    fields: ["result.kind", "result.catcher", "result.by", "result.oob", "entry.gained", "entry.before", "entry.firstDown", "entry.td", "state.hc.play.type", "state.screen", "state.throwInfo.t", "state.throwInfo.readSnapshot[].sep", "state.throwInfo.readSnapshot[].depth", "entry.over.kind"],
    predicate: (f) => f.result.kind === "complete" && !!f.tgt,
    tone: (f) => (f.turnoverOnDowns ? "bad" : f.letter === "D" ? (f.won ? "info" : "bad") : f.letter === "C" ? "info" : f.won && !f.clockExpired ? "good" : "info"),
    format: (f) => {
      const parts = [];
      const recHead =
        f.divertedCatch && f.intendedLabel
          ? `${f.rpoPullPrefix}${f.catcherLabel} (intended for ${f.intendedLabel})`
          : `${f.rpoPullPrefix}${f.tgtLabel} (${f.routeName})`;
      if (f.isShortScreenOrFlat) {
        parts.push(recHead, `complete for ${f.gained} yd${f.throwT ? ` at ${f.throwT} s` : ""}`);
        if (f.convoyText) parts.push(f.convoyText);
        if (f.tackler) parts.push(`tackled by ${f.tackler}`);
        else if (f.result.oob) parts.push("out of bounds");
        else if (f.tgtDepth !== null) parts.push(`caught at ${f.tgtDepth >= 0 ? "+" : ""}${f.tgtDepth.toFixed(1)} yd`);
        else parts.push("stopped at catch");
      } else {
        parts.push(`${recHead}${f.sepPhrase}`, `complete for ${f.gained} yd${f.throwT ? ` at ${f.throwT} s` : ""}`);
      }
      if (!f.isTwoPt && !f.isTd && !f.isFirstDown && !f.leadingClockWin && (f.beforeDown >= 3 || f.clockExpired) && f.shortOfSticks > 0) {
        parts.push(`${f.shortOfSticks} short of ${f.downLbl}`);
      }
      parts.push(...terminalTail(f));
      return parts.join(", ");
    },
  },
  {
    id: "RESULT_TERMINAL",
    part: "RESULT",
    fields: ["result.kind", "result.t", "entry.gained", "entry.before", "entry.firstDown", "entry.td", "entry.over.kind", "state.hc.play.type", "state.rushers.length", "state.blockers.length"],
    predicate: (f) => (f.result.kind === "sack" && (!f.isDropback || !f.hasProtection)) || f.result.kind === "scramble" || f.result.kind === "kneel",
    tone: (f) => {
      if (f.turnoverOnDowns || f.result.kind === "sack") return "bad";
      if ((f.isTd || (f.isFirstDown && !f.clockExpired)) && f.goodCall) return "good";
      return "info";
    },
    format: formatResultTerminal,
  },
];

function pickDecider(f) {
  for (const tpl of DECIDER_TEMPLATES) {
    if (tpl.predicate(f)) {
      return {
        id: tpl.id,
        part: tpl.part,
        tone: tpl.tone(f),
        headline: tpl.format(f),
        detail: "",
      };
    }
  }
  return null;
}

// One actionable line on what a real coach would call here against this look.
// Rules:
// - Shown ONLY on C (toss-up) or D (lost call); NEVER on A/B (even on execution misses).
// - Every pass play named MUST pass conceptBeats() vs covKey AND be legal on
//   this sheet with the coach's personnel.
// - Never suggests a run on 3rd & 9+, 4th & 4+, in a two-minute drill, or hurry-up.
// - Never calls Nickel or Dime a "run box".
// - If nothing qualifies, returns show: false (says nothing).
function counterLine(play, call, hcPlay, cov, letter) {
  const none = { label: "", strong: false, show: false, text: "" };
  if (letter !== "C" && letter !== "D") return none;

  const s = play.state;
  const { defense, sit } = s.hc;
  const inst = installFor(call.book);
  const sitKey = beatsSituation(sit);
  const table = CONCEPT_VALUE[sitKey] || CONCEPT_VALUE.first10;
  const covKey = s.coverageKey;

  const forms = formationsFor(call.personnel);
  const legalWithPers = (p) => forms.some((f) => !playAllowed(p, f));

  const ranked = inst.plays
    .filter(
      (p) =>
        !isRun(p) &&
        p.concept !== hcPlay.concept &&
        legalWithPers(p) &&
        table[p.concept] &&
        table[p.concept][covKey] !== undefined &&
        conceptFits(p.concept, covKey, sit)
    )
    .map((p) => ({ play: p, v: table[p.concept][covKey] }))
    .sort((a, b) => b.v - a.v);

  const pickNames = (list, n = 2) => {
    const out = [];
    for (const x of list) {
      if (!out.includes(x.play.name)) out.push(x.play.name);
      if (out.length >= n) break;
    }
    return out;
  };

  const topNames = pickNames(ranked, 2);
  const legalRuns = inst.plays.filter((p) => isRun(p) && legalWithPers(p));
  const bestRun = legalRuns.find((p) => p.runType === "insideZone" || p.runType === "draw") || legalRuns[0] || null;
  const twoMin = (sit.quarter === 2 && sit.clock <= 150) || (sit.quarter === 4 && sit.clock <= 180 && (sit.margin ?? 0) <= 0);
  // Matches defense-ai's downBucket "3L" (3rd & 7+) and 4th & 4+ so we never
  // suggest running beneath a "3rd & long" line.
  const longDown = (sit.down === 3 && sit.togo >= 7) || (sit.down === 4 && sit.togo >= 4);
  const canSuggestRun = !!(bestRun && play.result.kind !== "run" && !longDown && !twoMin && call.tempo !== "hurry");
  const labelText = `What beats ${cov.name}`;
  const weakTail = covWeakText(covKey, canSuggestRun);

  if (cov.pressure) {
    const fast = pickNames(
      ranked.filter((x) => x.play.type === "quick" || x.play.type === "screen"),
      2
    );
    const answers = fast.length ? fast : topNames;
    if (!answers.length) {
      return {
        label: labelText,
        strong: true,
        show: true,
        text: `Keep 6–7 in to protect and work quick hot answers vs ${cov.name}.`,
      };
    }
    return {
      label: labelText,
      strong: true,
      show: true,
      text: `Keep 6–7 in to protect, or hit ${answers.join(" or ")} fast behind the blitz.`,
    };
  }

  // Only say "playing run" / "Base run box" when defense.pRun actually confirms a run lean!
  const leaningRun = (defense.pRun ?? 0.5) >= 0.62;
  const baseRunBox = defense.personnel === "base" && (defense.pRun ?? 0.5) >= 0.55;
  if (leaningRun || baseRunBox) {
    const pa = pickNames(
      ranked.filter((x) => x.play.type === "pa"),
      1
    );
    const merged = [...new Set([...pa, ...topNames])].slice(0, 2);
    if (!merged.length) return none;
    const frontText = baseRunBox ? "the Base run box" : "them playing run";
    return {
      label: labelText,
      strong: true,
      show: true,
      text: `Punish ${frontText} with ${merged.join(" or ")} (${weakTail}).`,
    };
  }

  if (canSuggestRun && (defense.personnel === "dime" || (defense.pRun ?? 0.5) <= 0.32)) {
    const boxText = defense.personnel === "base" ? "while they're leaning pass" : `into the light ${defense.personnel} box`;
    const passTail = topNames.length ? `, or attack ${cov.name} with ${topNames[0]}` : "";
    return {
      label: labelText,
      strong: true,
      show: true,
      text: `Run ${bestRun.name} ${boxText}${passTail}.`,
    };
  }

  if (!topNames.length) return none;
  return {
    label: labelText,
    strong: true,
    show: true,
    text: `${topNames.join(" or ")} — attack ${weakTail}.`,
  };
}

function normRole(role) {
  return role ? ROLE_LABELS[role] || role : null;
}

// Pure motion facts extracted strictly from state.motion, drawn preMotion/postMotion
// snapshots, coverage man assignments, and state.throwInfo.readSnapshot.
export function motionFacts(play, f) {
  const s = play.state;
  const m = s.motion;
  const pre = s.hc && s.hc.preMotion;
  const post = s.hc && s.hc.postMotion;
  if (!m || !pre || !post) return null;

  const moverId = m.id;
  const who = s.byId && s.byId[moverId] ? s.byId[moverId].label : null;
  if (!who) return null;

  const covIsMan = isMan(s.coverageKey);
  const covDefs = s.defense.filter((d) => d.pos !== "DL" && d.pos !== "EDGE");
  const covTotal = covDefs.length;
  const preSides = pre.defSides;
  const postSides = post.defSides;
  const countsConserved = preSides.L + preSides.R === covTotal && postSides.L + postSides.R === covTotal;
  const sidesChanged = countsConserved && (preSides.L !== postSides.L || preSides.R !== postSides.R);

  const preMan = covDefs.find((d) => pre.def[d.id]?.assign?.t === "man" && pre.def[d.id]?.assign?.targetId === moverId) || null;
  const postMan = covDefs.find((d) => post.def[d.id]?.assign?.t === "man" && post.def[d.id]?.assign?.targetId === moverId) || null;
  let travelerId = m.followerId || null;
  if (!travelerId && m.type === "shift" && preMan && postMan && preMan.id === postMan.id) {
    const p0 = pre.def[preMan.id];
    const p1 = post.def[preMan.id];
    if (p0 && p1 && hypot(p1.x - p0.x, p1.y - p0.y) >= 3.0) travelerId = preMan.id;
  }
  const travelerRole = travelerId && s.byId[travelerId] ? normRole(s.byId[travelerId].role) : null;
  const bump = !!m.bump;

  const targetCovIds = new Set();
  const ti = s.throwInfo;
  const tSnap = !f.divertedCatch && ti && ti.targetId && ti.readSnapshot ? ti.readSnapshot.find((x) => x.id === ti.targetId) || null : null;
  const targetLabel = tSnap && s.byId[ti.targetId] ? s.byId[ti.targetId].label : null;
  if (tSnap) {
    if (tSnap.near) targetCovIds.add(tSnap.near);
    if (tSnap.contest) targetCovIds.add(tSnap.contest);
  }

  const dirOf = (p0, p1) => {
    const dx = p1.x - p0.x;
    const inward = Math.abs(p1.x - s.ballX) - Math.abs(p0.x - s.ballX);
    if ((p0.x - s.ballX) * (p1.x - s.ballX) < 0 && Math.abs(dx) >= 4) return "across";
    if (inward <= -2.0) return "inside";
    if (inward >= 2.0) return "outside";
    return "across";
  };

  const moved = [];
  for (const d of covDefs) {
    const p0 = pre.def[d.id];
    const p1 = post.def[d.id];
    if (!p0 || !p1) continue;
    const dist = hypot(p1.x - p0.x, p1.y - p0.y);
    if (dist >= 2.0) {
      moved.push({ id: d.id, role: normRole(d.role), dist, dir: dirOf(p0, p1), onTarget: targetCovIds.has(d.id) });
    }
  }
  moved.sort((a, b) => (b.onTarget ? 1 : 0) - (a.onTarget ? 1 : 0) || b.dist - a.dist);
  const primary = moved[0] || null;
  const tSnapPost = travelerId ? post.def[travelerId] : null;
  const travelerPeak = tSnapPost && Number.isFinite(tSnapPost.peakDist) ? tSnapPost.peakDist : 0;

  // Show the visible Motion chip ONLY for a traveling man, a defender who moved >= 3 yd,
  // or one who ended on target; a changed side count alone stays in collapsed Snap notes.
  const mattered = !!(
    travelerId ||
    (primary && (primary.onTarget || primary.dist >= 3.0))
  );

  const countNote = sidesChanged
    ? `Coverage alignment: ${preSides.L} left, ${preSides.R} right → ${postSides.L} left, ${postSides.R} right (${covTotal} coverage defenders).`
    : null;

  return {
    who,
    type: m.type,
    covIsMan,
    covTotal,
    travelerId,
    travelerRole,
    travelerPeak,
    bump,
    preSides,
    postSides,
    sidesChanged,
    targetLabel,
    moved,
    primary,
    mattered,
    countNote,
  };
}

// Facts-only motion templates evaluated in strict priority order.
// Visible chip carries ONLY the tell + defender who mattered (no side counts, no doubled receiver).
// Silent (null) when nobody traveled, nobody shifted >= 2.0 yd, and side counts didn't change.
export const MOTION_TEMPLATES = [
  {
    id: "MOTION_MAN",
    fields: ["state.coverageKey", "state.motion.id", "state.motion.type", "state.motion.followerId", "state.motion.bump", "state.hc.preMotion", "state.hc.postMotion", "state.throwInfo.readSnapshot[].{near,contest}"],
    predicate: (mf) => !!mf && (!!mf.travelerId || !!mf.bump || (mf.covIsMan && (mf.moved.length > 0 || mf.sidesChanged))),
    format: (mf) => {
      if (mf.travelerId) {
        return `man: ${mf.travelerRole} traveled with ${mf.who}`;
      }
      const tag = mf.type === "shift" && !mf.bump ? "man (reset)" : "man (passed off)";
      if (mf.primary && mf.primary.onTarget && mf.targetLabel) {
        return `${tag}: nobody traveled, ${mf.primary.role} shifted ${mf.primary.dist.toFixed(1)} yd ${mf.primary.dir} onto ${mf.targetLabel}`;
      }
      if (mf.primary) {
        return `${tag}: nobody traveled with ${mf.who}, ${mf.primary.role} shifted ${mf.primary.dist.toFixed(1)} yd ${mf.primary.dir}`;
      }
      return `${tag}: nobody traveled with ${mf.who}`;
    },
  },
  {
    id: "MOTION_ZONE",
    fields: ["state.coverageKey", "state.motion.id", "state.motion.followerId", "state.motion.bump", "state.hc.preMotion", "state.hc.postMotion", "state.throwInfo.readSnapshot[].{near,contest}"],
    predicate: (mf) => !!mf && !mf.travelerId && !mf.bump && !mf.covIsMan && (mf.sidesChanged || mf.moved.length > 0),
    format: (mf) => {
      const shift = mf.primary
        ? `, ${mf.primary.role} shifted ${mf.primary.dist.toFixed(1)} yd ${mf.primary.dir}${mf.primary.onTarget && mf.targetLabel ? ` onto ${mf.targetLabel}` : ""}`
        : "";
      return `zone: nobody traveled${shift}`;
    },
  },
];

function motionSummary(play, f) {
  const mf = motionFacts(play, f);
  if (!mf) return null;
  for (const tpl of MOTION_TEMPLATES) {
    if (tpl.predicate(mf)) {
      return { id: tpl.id, text: tpl.format(mf), mattered: mf.mattered, countNote: mf.countNote };
    }
  }
  return null;
}

// High-priority actionable cues that must NEVER hide inside collapsed Snap notes:
// gassed player to sub, repeat-call DC recognition, material motion tell, unbought fake, safety depth.
function buildAlerts(play, result, cov, motion, playName) {
  const s = play.state;
  const { defense } = s.hc;
  const hcPlay = s.hc.play;
  const name = playName || calledPlayName(s.hc.call, hcPlay);
  const ti = s.throwInfo;
  const th = play.ai && play.ai.threw;
  const alerts = [];

  // 1. Gassed player involved in the snap.
  const carrierId = result.kind === "run" ? s.byRole?.rb?.id : result.catcher || (ti && ti.targetId) || (th && th.id);
  const tired = carrierId && s.byId[carrierId] && s.byId[carrierId].hc && s.byId[carrierId].hc.energy < 55 ? s.byId[carrierId] : null;
  if (tired) {
    alerts.push({ tone: "bad", tag: "Sub", text: `${tired.label} is gassed (${Math.round(tired.hc.energy)}% energy) — sub him.` });
  }

  // 2. DC repeat-call recognition.
  if (defense.seen >= 1) {
    const times = defense.seen === 1 ? "once" : `${defense.seen} times`;
    alerts.push({
      tone: "warn",
      tag: "Scouted",
      text: defense.answered
        ? `DC has seen ${name} ${times} here — dialed up ${cov.name} to counter it.`
        : `DC has seen ${name} ${times} here — defenders broke faster.`,
    });
  }

  // 3. Material pre-snap motion tell (below Sub and Scouted; card height budget unchanged at 2 alerts).
  if (motion && motion.mattered) {
    alerts.push({ tone: "info", tag: "Motion", text: motion.text });
  }

  // 3. Unbought play-action fake.
  if ((hcPlay.type === "pa" || hcPlay.type === "trick") && (defense.pRun ?? 0.5) <= 0.3) {
    alerts.push({
      tone: "warn",
      tag: "No bite",
      text: `Nobody bought the fake (${pct(1 - defense.pRun)} pass read) — the rush came straight upfield.`,
    });
  }

  // 4. Safety-depth shift after a deep completion.
  if (defense.why.some((w) => /backed his safeties off/i.test(w))) {
    alerts.push({ tone: "info", tag: "Look", text: "Hit him deep earlier — safeties backed off." });
  }

  return alerts.slice(0, 2);
}

// Keep the bullet list aligned with the replay grade across all play types.
function reconcileReasons(reasons, { letter, won, grade, sit, playName, cov, isRunResult, allNegRunBox, isTwoPt }) {
  const out = reasons.map(([tone, text]) => [tone, text]);
  if (letter === "A" || letter === "B") {
    const hasGood = out.some(([t]) => t === "good");
    if (!hasGood || (isRunResult && allNegRunBox)) {
      const needYds = Math.max(1, Math.round(needFor(sit)));
      const msg = isTwoPt
        ? `Over ${grade.n} tries: ${playName} converted ${pct(grade.success)} against ${cov.name}.`
        : isRunResult
          ? `Over ${grade.n} replays: needing ${needYds} yd kept ${playName} ahead of par (${pct(grade.success)} success, ${yds(grade.yards)}).`
          : `Over ${grade.n} replays: ${playName} won ${pct(grade.success)} (${yds(grade.yards)}) against ${cov.name}.`;
      out.unshift(["good", msg]);
      if (out.length > 4) out.pop();
    }
    for (let i = 0; i < out.length; i++) {
      if (out[i][0] === "bad") {
        if (won) out[i] = ["info", out[i][1]];
        else out[i] = ["bad", snapPrefix(out[i][1])];
      }
    }
    const gIdx = out.findIndex(([t]) => t === "good");
    if (gIdx > 0) out.unshift(out.splice(gIdx, 1)[0]);
  } else if (letter === "D") {
    const hasBad = out.some(([t]) => t === "bad");
    if (!hasBad) {
      const msg = isTwoPt
        ? `Over ${grade.n} tries: ${playName} only converted ${pct(grade.success)} against ${cov.name}.`
        : `Over ${grade.n} replays: ${playName} only won ${pct(grade.success)} (${yds(grade.yards)}) against ${cov.name}.`;
      out.unshift(["bad", msg]);
      if (out.length > 4) out.pop();
    }
    for (let i = 0; i < out.length; i++) {
      if (out[i][0] === "good") {
        out[i] = ["info", snapPrefix(out[i][1])];
      }
    }
    const bIdx = out.findIndex(([t]) => t === "bad");
    if (bIdx > 0) out.unshift(out.splice(bIdx, 1)[0]);
  }
  return out;
}

// Neutral immediate result-card model while the 12 replay steps finish over a
// few frames after a fast skip: shows only final facts (matchup, headline,
// defense, built-for target) and never flashes a provisional verdict that flips.
export function pendingExplain(play, entry, total = 12) {
  const s = play.state;
  const { call, defense } = s.hc;
  const hcPlay = s.hc.play;
  const result = play.result;
  const cov = COVERAGES[s.coverageKey];
  const baseFacts = snapFacts(play, entry, null, null);
  const built = builtSummary(play, call, hcPlay, cov, "…", baseFacts.won, true);
  return {
    pending: true,
    twoPt: baseFacts.isTwoPt,
    headline: headline(baseFacts),
    won: baseFacts.won,
    verdict: "Grading the call…",
    letter: "…",
    grade: { n: total, yards: 0, success: 0, sack: 0, int: 0, comp: null },
    call: callSummary(call, hcPlay),
    built,
    decider: {
      id: "GRADING",
      part: "GRADING",
      tone: "info",
      headline: `Replaying snap (${total}×)`,
      detail: "",
    },
    alerts: [],
    motion: null,
    counter: { label: "", strong: false, show: false, text: "" },
    defense: {
      personnel: personnelName(defense.personnel),
      coverage: cov.name,
      blurb: defenseBlurb(s, cov),
      rushers: s.rushers.length || null,
      expected: defense.pRun,
      why: defense.why.filter((w) => !/seen/.test(w)),
      disguised: !!s.disguised,
    },
    reasons: [],
    run: isRun(hcPlay) || result.kind === "run",
    tagged: null,
  };
}

function runBoxNote(play, gained, letter) {
  const o = play.run && play.run.outlook;
  if (!o || !o.box || !o.box.hats || !o.box.blk) return null;
  const hats = Math.round(o.box.hats.count);
  const blk = Math.round(o.box.blk.count);
  const edge = Number.isFinite(o.box.edge) ? o.box.edge : blk - hats;
  if (hats > blk) {
    return ["info", `Box leverage: defense +${hats - blk} in the box (${hats} vs ${blk}), ${gained} yd.`];
  }
  if (blk > hats) {
    return [letter === "D" ? "info" : "good", `Box leverage: offense +${blk - hats} in the box (${blk} blockers vs ${hats}), ${gained} yd.`];
  }
  const lean = edge >= 0.25 ? ", blocking edge to offense" : edge <= -0.25 ? ", front leverage to defense" : "";
  return [letter === "D" ? "info" : edge >= 0.25 ? "good" : "info", `Box leverage: even box (${hats} vs ${blk})${lean}, ${gained} yd.`];
}

// play: the finished play from snap.js; entry: its line in the drive;
// grade: the call's odds from gradeCall (or the run model).
export function explain(play, entry, grade) {
  const s = play.state;
  const { call, defense, sit } = s.hc;
  const hcPlay = s.hc.play;
  const callInfo = callSummary(call, hcPlay);
  const playName = callInfo.playName;
  const result = play.result;
  const cov = COVERAGES[s.coverageKey];
  const reasons = [];
  const add = (r) => {
    if (r && reasons.length < 4 && !reasons.some((x) => x[1] === r[1])) reasons.push(r);
  };
  const preFacts = snapFacts(play, entry, null, null);
  const won = preFacts.won;
  const isTwoPt = preFacts.isTwoPt;
  const letter = gradeLetter(grade, sit);
  const built = builtSummary(play, call, hcPlay, cov, letter, won, false);
  const f = snapFacts(play, entry, built, letter);

  if (result.kind === "run") {
    if (play.run && play.run.roll && play.run.roll.broke) {
      add([letter === "D" || letter === "C" ? "info" : "good", `On this snap: Back broke a tackle for ${f.gained} yd.`]);
    }
    add(runBoxNote(play, f.gained, letter));
    if (play.run && play.run.outlook) for (const r of runReasons(play, f.gained)) add(r);
    add(personnelReason(play, result));
    if (hcPlay.type === "rpo") {
      add(
        play.ai && play.ai.rpo && play.ai.rpo.right
          ? ["good", "RPO give: conflict defender stayed on pass."]
          : ["bad", "RPO give: conflict defender bit on run."]
      );
    }
  } else {
    const odds = pct(grade.success);
    if (hcPlay.custom && !hcPlay.isNamedConcept) {
      if (letter === "A" || letter === "B") add(["good", `${playName} beat ${cov.name}: it won ${odds} of the replays.`]);
      else if (letter === "C") add(["info", `${playName} into ${cov.name} is close to a coin flip: it won ${odds} of the replays.`]);
      else add(["bad", built.fits ? `Over ${grade.n} replays: even against ${cov.name}, ${playName} only won ${odds} (${yds(grade.yards)}).` : `${cov.name} took ${playName} away: it won ${odds} of the replays.`]);
    } else {
      const builtNote = `It is drawn up for ${built.target}.`;
      if (letter === "A" || letter === "B") {
        add([
          "good",
          built.fits
            ? `${cov.name} is a look ${playName} beats: it won ${odds} of the replays.`
            : `${playName} held up against ${cov.name}: it won ${odds} of the replays, though it is drawn up for ${built.target}.`,
        ]);
      } else if (letter === "C") {
        add(["info", built.fits ? `${playName} into ${cov.name} is close to a coin flip: it won ${odds} of the replays.` : `${playName} into ${cov.name} is close to a coin flip: it won ${odds} of the replays. ${builtNote}`]);
      } else {
        add([
          "bad",
          built.fits
            ? `Over ${grade.n} replays: even against ${cov.name}, ${playName} only won ${odds} (${yds(grade.yards)}) in this spot.`
            : `${cov.name} takes ${playName} away: it won ${odds} of the replays. ${builtNote}`,
        ]);
      }
    }
    add(cutReason(play, won));
    add(protectionReason(play, result));
    add(qbReason(play, result, letter));
    if (hcPlay.type === "screen") for (const r of screenReasons(play, result, cov, letter, f)) add(r);
    if (defense.seen >= 1) {
      const times = defense.seen === 1 ? "once" : `${defense.seen} times`;
      if (defense.answered && (letter === "A" || letter === "B")) {
        add(["info", `He has seen ${playName} from this formation ${times} already: he dialed up ${cov.name} to counter it and they broke on it faster, though the call still held up in the replays.`]);
      } else if (defense.answered) {
        add(["bad", `He has seen ${playName} from this formation ${times} already: he called a coverage to take it away, and they broke on it faster.`]);
      } else {
        add(["bad", `He has seen ${playName} from this formation ${times} already: they broke on it faster.`]);
      }
    }
    add(tendencyReason(play, result));
    add(personnelReason(play, result));
  }
  if (result.kind === "run" && defense.seen >= 1) {
    const times = defense.seen === 1 ? "once" : `${defense.seen} times`;
    add(["bad", `He has seen ${playName} from this formation ${times} already: they fit it faster.`]);
  }
  if (!defense.seen) {
    for (const w of defense.why) if (/seen/.test(w)) add(["bad", w]);
  }
  const tired = Object.values(s.offense).find((p) => p.hc && p.hc.energy < 55 && (p.id === result.catcher || (s.throwInfo && p.id === s.throwInfo.targetId)));
  if (tired && !won) add(["bad", `${tired.label} is gassed (${Math.round(tired.hc.energy)}% energy): sub him.`]);

  const allNegRunBox = !!(result.kind === "run" && play.run && play.run.outlook && play.run.outlook.factors.length > 0 && !play.run.outlook.factors.some((f) => f.v > 0));
  const aligned = reconcileReasons(reasons, { letter, won, grade, sit, playName, cov, isRunResult: result.kind === "run", allNegRunBox, isTwoPt });
  const goodCall = letter === "A" || letter === "B";
  const verdict = goodCall
    ? won
      ? "Good call, and it worked."
      : "Good call — call it again against this look."
    : letter === "C"
      ? won
        ? "A fair call that came through."
        : "A fair call that came up short."
      : won
        ? "Call lost over the replays — change the call."
        : "Wrong call for that look.";
  const tag = !hcPlay.custom && isDropback(hcPlay) ? tagOf(call) : null;
  const decider = pickDecider(f);
  const motion = motionSummary(play, f);
  const alerts = buildAlerts(play, result, cov, motion, playName);
  const motionInAlerts = alerts.some((a) => a.tag === "Motion");
  const counter = counterLine(play, call, hcPlay, cov, letter);
  return {
    twoPt: isTwoPt,
    headline: headline(f),
    won,
    verdict,
    letter,
    grade,
    call: callInfo,
    built,
    decider,
    alerts,
    motion: motion ? { ...motion, inAlerts: motionInAlerts } : null,
    counter,
    defense: {
      personnel: personnelName(defense.personnel),
      coverage: cov.name,
      blurb: defenseBlurb(s, cov),
      rushers: s.rushers.length || null,
      expected: defense.pRun,
      why: defense.why.filter((w) => !/seen/.test(w)),
      disguised: !!s.disguised,
    },
    reasons: aligned.map(([tone, text]) => ({ tone, text })),
    run: isRun(hcPlay) || result.kind === "run",
    tagged: tag && tag.route ? tag.text : null,
  };
}
