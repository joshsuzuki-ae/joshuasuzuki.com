import { COVERAGES, conceptBeats as conceptFits, beatsSituation, isMan } from "../../qb/js/sim/defense.js";
import { CONCEPT_VALUE } from "../../qb/js/sim/concept-beats.js";
import { CONCEPTS, formationsFor } from "../../qb/js/sim/offense.js";
import { ROUTES } from "../../qb/js/sim/routes.js";
import { RUN_TYPES } from "../../qb/js/sim/run-game.js";
import { PROTECTIONS, MOTIONS, tagOf, callTokens, formDefOf, motionWho, routesOut, playAllowed } from "./call.js";
import { isCustomCall } from "./custom.js";
import { isRun, isDropback, installFor, conceptTargetText } from "./install.js";
import { personnelName, bucketOf, describeCustomMatchup } from "./defense-ai.js";
import { isSuccess, gainOf, needFor } from "./snap.js";

// After the whistle: one coherent coaching readout per snap.
// - Matchup bar: what you called vs. what they were in (each printed once).
// - Grade + Built-for + Decider come from one verdict (never contradicting).
// - Replay numbers (% success, yd/play, 12x) live on the grade line only.
// - "What beats it" shows ONLY when the call lost or was a toss-up (C/D), and
//   only suggests calls legal with the coach's personnel that pass conceptBeats
//   and fit the down, distance and clock.
// - Actionable warnings (fatigue, repeat-call recognition, unbought fakes) stay
//   visible on the card instead of hidden in Snap notes.

const pct = (v) => `${Math.round(v * 100)}%`;
const yds = (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} yd/play`;
const KEY_NAMES = { flat: "flat defender", corner: "cornerback", post: "post safety" };

// The engine's picture of a throw (readSnapshot `open`): 0.7 when the first defender gets to the catch point
// with the ball; under 0.4 he is there two tenths of a second ahead of it.
const OPEN = 0.7;
const COVERED = 0.4;
const FAST_SACK_T = 2.6;
const DEFLECTED_WHY = new Set(["tipped", "batted at the line", "broken up", "contested"]);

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
  numbers: (o) => ["good", o.box.blk.count >= o.box.hats.count ? `You had the numbers: ${o.box.blk.count} blockers for ${o.box.hats.count} in the box.` : "You had a blocker for every man at the point of attack."],
  outnumbered: (o) => ["bad", o.box.hats.count > o.box.blk.count ? `Outnumbered up front: ${o.box.hats.count} in the box against ${o.box.blk.count} blockers.` : "They had an extra man to the side you ran."],
  keyed: (o) => ["bad", `He was playing run (${pct(o.runRead)}): the linebackers fit it downhill.`],
  unexpected: (o) => ["good", `He was playing pass (${pct(1 - o.runRead)}): the run fits were light and late.`],
  drawVsPass: () => ["good", "The draw caught them rushing upfield and dropping into coverage."],
  drawVsRun: () => ["bad", "They were sitting on the run; a draw needs them thinking pass."],
  flowed: (o, v) => (v > 0 ? ["good", "They flowed hard to the run and the counter cut back against them."] : null),
  blitzVacated: () => ["good", "They brought pressure and the run hit the gap it left."],
  blitzHit: () => ["bad", "Their pressure ran straight into the play."],
  noLead: () => ["bad", "Power without a lead blocker: nobody for the extra man at the point of attack."],
  back: (o, v) => (v > 0 ? ["good", "The feature back found the crease."] : ["bad", "This back isn't your best runner."]),
  tiredBack: () => ["bad", "The back is gassed: sub him out."],
  powerBack: () => ["good", "The power back fell forward for the tough yard."],
  shortYardage: () => ["bad", "Short yardage: they sold out against the run."],
  sticks: () => ["bad", "A few yards to go on the money down: his front was playing the line to gain."],
};

function screenReasons(play, result, cov, letter) {
  const out = [];
  if (play.ai.threw && play.ai.threw.why === "screenCovered") {
    const tone = letter === "A" || letter === "B" ? "info" : "bad";
    const text = "The screen man was covered before he could slip out, so the quarterback put it in the dirt.";
    return [[tone, tone === "info" ? snapPrefix(text) : text]];
  }
  if (result.kind !== "complete") {
    if (result.kind !== "sack" && result.why !== "dropped" && !DEFLECTED_WHY.has(result.why)) {
      out.push(["info", "On this snap: The screen never got going because the throw didn't get there."]);
    }
    return out;
  }
  const worked = result.yards >= 5;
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

function runReasons(play) {
  const o = play.run.outlook;
  return [...o.factors]
    .sort((a, b) => Math.abs(b.v) - Math.abs(a.v))
    .map((f) => (RUN_REASONS[f.label] ? RUN_REASONS[f.label](o, f.v) : null))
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
      const text = ok ? `The read defender stepped up for the run, so he pulled it and threw to ${who}.` : `He misread the RPO: the defender had dropped under the throw to ${who}.`;
      return ok ? snapIfNotGood(true, text) : ["bad", text];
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
        return ["info", `The deep ${route} to ${who} was open and ${incompletePhrase(result.why, who, route)}: the long ball is his hardest throw.`];
      }
      if (!done && th.real >= OPEN) {
        return ["info", `The ${route} to ${who} was open, but ${incompletePhrase(result.why, who, route)}.`];
      }
      const beat = ai.log.some((e) => e.kind === "beat" && e.id === th.id);
      if (done && key && key.right) return snapIfNotGood(true, `He ${beat ? `waited a beat for ${who} to clear the defender inside him, read` : "read"} the ${keyName} ("${key.move}") and threw the ${route}${beat ? "" : ` to ${who}`}, ${ti ? `${ti.t.toFixed(1)} seconds after the snap` : "on time"}.`);
      if (done && beat) return snapIfNotGood(true, `He waited a beat for ${who} to clear the defender inside him, then hit the ${route}, ${ti ? `${ti.t.toFixed(1)} seconds after the snap` : "on time"}.`);
      return snapIfNotGood(done, `The quarterback hit read ${n || 1}, the ${route} to ${who}, ${ti ? `${ti.t.toFixed(1)} seconds after the snap` : "on time"}.`);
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
  if (free > 0) return ["bad", `They sent ${rushers} and you had ${blockers} blocking${call.protection === "scat" ? " in scat" : ""}: one came free.`];
  if (cov.pressure) return ["good", `They sent ${rushers}; ${blockers} blockers picked it up${call.protection === "max" ? " in max protect" : ""}.`];
  if (cov.fake && call.protection === "max") return ["bad", "They showed pressure and dropped out: max protect left two routes against seven in coverage."];
  if (call.protection === "max" && rushers <= 4 && result.kind !== "complete") return ["bad", `Max protect against a ${rushers}-man rush: too few routes for the coverage behind it.`];
  if (result.kind === "sack" && rushers <= blockers) {
    if (result.t >= FAST_SACK_T) return ["info", `${blockers} blockers held up against ${rushers} rushers for ${result.t.toFixed(1)}s before the pocket collapsed.`];
    return ["bad", `${rushers} rushed ${blockers} blockers (${name}); the line lost a one-on-one in ${result.t.toFixed(1)}s.`];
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

// Headline tone reflects whether the play actually succeeded on this down &
// distance (so e.g. a 4-yard run on 3rd & 12 never prints in green), and a
// live two-point try reports converted vs failed explicitly.
function headline(play, result, entry, won) {
  const s = play.state;
  const sit = s.hc.sit;
  if (entry.isTwoPt || sit.isTwoPt) {
    const good = entry.tryRes ? !!entry.tryRes.good : won;
    return { text: good ? "2-Pt Conversion GOOD! (+2)" : "2-Pt Conversion Failed", tone: good ? "good" : "bad" };
  }
  const y = Math.abs(entry.gained);
  if (entry.td) return { text: "Touchdown!", tone: "good" };
  switch (result.kind) {
    case "complete":
      return {
        text: `Complete to ${label(s, result.catcher)} for ${entry.gained}${entry.firstDown ? ": first down" : ""}`,
        tone: won ? "good" : entry.gained <= 0 ? "bad" : "info",
      };
    case "run":
      return {
        text: `${s.hc.play.type === "rpo" ? "Handoff" : s.hc.play.name} for ${entry.gained}${entry.firstDown ? ": first down" : ""}`,
        tone: won ? "good" : entry.gained <= 0 ? "bad" : "info",
      };
    case "sack":
      return { text: result.turnover ? "Strip sack: fumble lost" : `Sacked for a loss of ${y}`, tone: "bad" };
    case "int":
      return { text: "Intercepted", tone: "bad" };
    case "scramble":
      return { text: `Quarterback keeps it for ${entry.gained}`, tone: won ? "good" : "info" };
    default:
      return { text: s.throwInfo && s.throwInfo.throwaway ? "Thrown away" : `Incomplete${result.why ? `: ${result.why}` : ""}`, tone: "info" };
  }
}

function callSummary(call, hcPlay) {
  const tokens = callTokens(call);
  return {
    tokens,
    text: tokens.map((t) => t.text).join(" · "),
    custom: !!isCustomCall(call),
    playName: hcPlay.name,
    tempo: call.tempo === "hurry" ? "Hurry-up" : call.tempo === "milk" ? "Milk clock" : null,
    personnel: call.personnel,
  };
}

// Single source of truth for what this call was built to beat and whether the
// replays say it did. Whenever `fits === true`, the coverage just beaten is
// guaranteed to appear inside `target` (never truncated by the 3-item cap).
function builtSummary(play, call, hcPlay, cov, letter, won, pending) {
  const s = play.state;
  const { defense, sit } = s.hc;
  const result = play.result;
  const isTwoPt = !!sit.isTwoPt;

  if (result.kind === "run" || isRun(hcPlay)) {
    const runType = (play.run && play.run.runType) || hcPlay.runType || "insideZone";
    const target = RUN_TARGETS[runType] || "a light box";
    const o = play.run && play.run.outlook;
    const fits = o
      ? o.box.blk.count >= o.box.hats.count ||
        (runType === "draw" && o.runRead < 0.5) ||
        (runType === "counter" && o.runRead >= 0.55) ||
        (cov.pressure && (RUN_TYPES[runType]?.blitz || 0) > 0) ||
        o.runRead <= 0.42
      : won;
    if (pending) return { target, fits, status: "pending", badge: "Grading", line: `Built for ${target}.` };
    const defPkg = personnelName(defense.personnel);
    const needYds = Math.max(1, Math.round(needFor(sit)));
    if (letter === "A" || letter === "B") {
      return fits
        ? { target, fits, status: "beat", badge: "Beat it", line: `Built for ${target} — won the front vs ${defPkg}.` }
        : {
            target,
            fits,
            status: "held",
            badge: "Held up",
            line: isTwoPt
              ? `Built for ${target} — held up on the 2-pt try vs ${defPkg}.`
              : needYds <= 2
                ? `Built for ${target} — still cleared the ${needYds}-yard bar vs ${defPkg}.`
                : `Built for ${target} — held up vs ${defPkg}.`,
          };
    }
    if (letter === "C") return { target, fits, status: "mixed", badge: "Toss-up", line: `Built for ${target} — coin flip vs ${defPkg}.` };
    const hats = o ? ` (${o.box.hats.count} in the box)` : "";
    return { target, fits, status: "stopped", badge: "Stopped", line: `Built for ${target} — ${defPkg}${hats} met it.` };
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
      ? { target, fits, status: "beat", badge: "Beat it", line: `Built for ${target} — right look vs ${cov.name}.` }
      : { target, fits, status: "held", badge: "Held up", line: `Built for ${target} — still held up vs ${cov.name}.` };
  }
  if (letter === "C") return { target, fits, status: "mixed", badge: "Toss-up", line: `Built for ${target} — coin flip vs ${cov.name}.` };
  return {
    target,
    fits,
    status: "stopped",
    badge: "Stopped",
    line: fits
      ? `Built for ${target} — didn't hold up in this spot.`
      : `Built for ${target} — ${cov.name} took it away.`,
  };
}

function executionMissCause(play, result, entry) {
  const s = play.state;
  const ai = play.ai;
  const th = ai.threw;
  if (result.kind === "run") {
    const o = play.run && play.run.outlook;
    if (o && o.factors.some((f) => f.label === "tiredBack")) return "your back was gassed";
    if (o && o.factors.some((f) => f.label === "back" && f.v < 0)) return "this back didn't find the crease";
    return "the run roll came up short against a winning box";
  }
  if (result.kind === "sack") {
    if (s.hotFree && ai.hot && !ai.hot.saw) return "the QB missed the free rusher and never threw hot";
    if (s.protection && s.protection.free.length === 0) {
      return result.t < FAST_SACK_T
        ? `the line lost a 1-on-1 block in ${result.t.toFixed(1)}s (${s.rushers.length} rushed ${s.blockers.length} blockers)`
        : `the pocket broke down after ${result.t.toFixed(1)}s (${s.rushers.length} rushed ${s.blockers.length} blockers)`;
    }
    return "the QB couldn't get the ball out in time";
  }
  // Completed pass tackled short of the sticks / par: NEVER call it an incompletion!
  if (result.kind === "complete") {
    const cid = result.catcher || (th && th.id);
    const who = cid ? label(s, cid) : "the receiver";
    const route = cid ? routeName(s, cid) : "pass";
    const missed = th && th.id ? missedOpenRead(s, th.id) : null;
    const g = entry ? entry.gained : Math.round(gainOf(result));
    if (missed) return `the QB settled for ${who} (${g} yd) while ${missed.label} was open downfield`;
    if (th && th.why === "checkdown") return `the QB checked down to ${who} for ${g} yd, short of the sticks`;
    return `${who} caught the ${route} for ${g} yd, stopped short of the sticks`;
  }
  if (th && th.id) {
    const who = label(s, th.id);
    const route = routeName(s, th.id);
    const missed = missedOpenRead(s, th.id);
    if (result.kind === "int") {
      return missed
        ? `the QB forced it to ${who} into coverage while ${missed.label} was open`
        : `the QB threw ${who}'s ${route} into traffic and got jumped`;
    }
    if (DEFLECTED_WHY.has(result.why)) return incompletePhrase(result.why, who, route);
    if (result.why === "dropped") return `${who} dropped an open ${route}`;
    if (th.why === "rpo" && ai.rpo && !ai.rpo.right) return `the QB misread the RPO defender on the throw to ${who}`;
    if (th.why === "hotLate") return `the QB saw the blitz late and rushed the throw to ${who}`;
    const key = ai.key && ai.key.toId === th.id ? ai.key : null;
    if (key && !key.right) return `the QB misread the ${KEY_NAMES[key.job] || "coverage"} and skipped the ${routeName(s, key.offId)}`;
    if (missed) return `the QB passed up an open ${missed.label} and threw to ${who}`;
    return incompletePhrase(result.why, who, route);
  }
  if (result.kind === "scramble") return "the QB tucked it and scrambled short of the sticks";
  if (s.throwInfo && s.throwInfo.throwaway) return "the QB threw it away";
  return "the throw didn't connect on this snap";
}

function isClearExecutionMiss(play, result) {
  const s = play.state;
  const ai = play.ai;
  const th = ai.threw;
  if (result.kind === "run") return false;
  if (result.kind === "sack") return false; // fast 1-on-1 loss on C/D is a Protection decider; on A/B handled in Q2
  if (!th || !th.id) return false;
  if (result.why === "dropped") return true;
  if (th.why === "rpo" && ai.rpo && !ai.rpo.right) return true;
  const key = ai.key && ai.key.toId === th.id ? ai.key : null;
  if (key && !key.right) return true;
  if (missedOpenRead(s, th.id)) return true;
  if (!DEFLECTED_WHY.has(result.why) && th.real >= OPEN && result.kind !== "complete" && result.kind !== "int") return true;
  return false;
}

function describeRouteMod(call, tgt) {
  if (!call.custom || !tgt || !tgt.role) return null;
  const mod = call.custom.routeMods && call.custom.routeMods[tgt.role];
  const rName = (tgt.route && tgt.route.name.toLowerCase()) || (ROUTES[call.custom.routes[tgt.role]]?.name || "route").toLowerCase();
  if (!mod || (!mod.depth && !mod.side)) return null;
  const bits = [];
  if (mod.depth) bits.push(`${mod.depth}y`);
  if (mod.side) bits.push("flipped");
  return `${bits.join(" ")} ${rName}`;
}

function isDefaultCheckdown(call, tgt) {
  if (!tgt) return false;
  if (tgt.routeKey !== "checkdown") return false;
  if (!call.custom) return true;
  const mod = call.custom.routeMods && call.custom.routeMods[tgt.role];
  if (mod && (mod.depth || mod.side)) return false;
  if (call.custom.hot === tgt.role) return false;
  return true;
}

// One coherent verdict per snap, strictly aligned with the grade and status.
function pickDecider(play, entry, grade, built, letter, won) {
  const s = play.state;
  const ai = play.ai;
  const th = ai.threw;
  const ti = s.throwInfo;
  const { call, defense, sit } = s.hc;
  const hcPlay = s.hc.play;
  const result = play.result;
  const cov = COVERAGES[s.coverageKey];
  const formDef = formDefOf(call);
  const isTwoPt = !!(entry.isTwoPt || sit.isTwoPt);
  const tossUpWin = letter === "C" && won;
  // On a winning C (TOSS-UP) card, decider tone is neutral "info" (never green
  // "good" arguing with yellow TOSS-UP) and uses "came through" wording.
  const winTone = tossUpWin ? "info" : "good";
  const winVerb = (defName) => (tossUpWin ? `came through vs ${defName}` : `beat ${defName}`);

  // 1. Decision vs. Result separation.
  if ((letter === "A" || letter === "B") && !won) {
    const whyExec = executionMissCause(play, result, entry);
    return {
      part: "Execution",
      tone: "info",
      headline: "The call won, the play didn't",
      detail: `${whyExec[0].toUpperCase() + whyExec.slice(1)} — not the call. Call it again against this look.`,
    };
  }
  if (letter === "D" && won) {
    const bail =
      result.kind === "run" && play.run && play.run.roll.broke
        ? "On this snap the back broke a tackle into the secondary"
        : result.kind === "run"
          ? "On this snap the run rolled above expectation"
          : hcPlay.type === "screen"
            ? `On this snap the convoy cleared a lane for ${entry.gained} yards`
            : result.kind === "scramble"
              ? "On this snap the QB bailed it out with his legs"
              : "On this snap the QB threaded a low-percentage window";
    if (result.kind === "run") {
      const o = play.run && play.run.outlook;
      const front = `${personnelName(defense.personnel)}${o ? ` (${o.box.hats.count} in the box)` : ""}`;
      return {
        part: "Bailed out",
        tone: "info",
        headline: "The call lost — the play bailed it out",
        detail: `${bail}, but ${front} beats ${hcPlay.name} over the replays. Change the call next time.`,
      };
    }
    return {
      part: "Bailed out",
      tone: "info",
      headline: "The call lost — the play bailed it out",
      detail: built.fits
        ? `${bail}, but ${hcPlay.name} still struggles here over the replays. Change the call next time.`
        : `${bail}, but ${cov.name} beats ${hcPlay.name} over the replays. Change the call next time.`,
    };
  }
  if (!won && letter === "C" && isClearExecutionMiss(play, result)) {
    const whyExec = executionMissCause(play, result, entry);
    return {
      part: "Execution",
      tone: "info",
      headline: "Fair call — execution missed",
      detail: `${whyExec[0].toUpperCase() + whyExec.slice(1)} on a coin-flip call.`,
    };
  }

  // 2. Call levers drove the outcome. Pick the single #1 lever.
  const rushers = s.rushers.length;
  const blockers = s.blockers.length;
  const free = s.protection ? s.protection.free.length : 0;
  const protName = formDef.empty ? "5-man line" : PROTECTIONS[call.protection] ? PROTECTIONS[call.protection].name : "Protection";
  const tgt = th && th.id ? s.byId[th.id] : null;
  const who = tgt ? tgt.label : "the receiver";
  const rName = tgt ? routeName(s, tgt.id) : "route";
  const heavy = call.personnel === "12" || call.personnel === "13" || call.personnel === "21";

  // 2a. Free rusher / Empty blitz vulnerability on a failed pass.
  if (result.kind !== "run" && free > 0 && !won) {
    if (formDef.empty) {
      return {
        part: "Formation",
        tone: "bad",
        headline: `Empty left no back against ${rushers} rushers`,
        detail: `${cov.name} brought ${rushers} against 5 linemen${result.kind === "sack" ? (result.turnover ? " — strip sack." : " — instant sack.") : " and broke the play before routes developed."}`,
      };
    }
    return {
      part: "Protection",
      tone: "bad",
      headline: `${protName} left a rusher free (${rushers} vs ${blockers})`,
      detail:
        result.kind === "sack"
          ? `${result.turnover ? "Free rusher forced a strip sack" : "Free rusher sacked the QB"} before the ball could come out.`
          : `Unblocked blitzer forced ${th && !th.id ? "a throwaway" : "a hurried throw"} against ${cov.name}.`,
    };
  }

  // 2b. Sacks without a free rusher: < 2.6s is protection, >= 2.6s is coverage.
  if (result.kind === "sack") {
    if (call.protection === "max" && (cov.fake || rushers <= 4)) {
      return {
        part: "Protection",
        tone: "bad",
        headline: "Max protect left too few routes",
        detail: `${cov.fake ? "They showed pressure and dropped out" : `Only ${rushers} rushed`}: keeping ${blockers} in left ${routesOut(call)} routes against coverage until the rush arrived.`,
      };
    }
    if (result.t < FAST_SACK_T) {
      return {
        part: "Protection",
        tone: "bad",
        headline: `${protName} lost a 1-on-1 in ${result.t.toFixed(1)}s`,
        detail: `${rushers} rushed ${blockers} blockers and beat a block before routes could break${result.turnover ? " — strip sack" : ""}.`,
      };
    }
    if (hcPlay.custom && !hcPlay.isNamedConcept) {
      return {
        part: "Route you drew",
        tone: "bad",
        headline: "Drawn routes didn't separate in time",
        detail: `${blockers} blockers held for ${result.t.toFixed(1)}s, but ${cov.name} blanketed every route${result.turnover ? " until the strip sack" : ""}.`,
      };
    }
    return {
      part: "Concept",
      tone: "bad",
      headline: `${cov.name} blanketed ${hcPlay.name}`,
      detail: `Protection held for ${result.t.toFixed(1)}s, but nothing opened against ${cov.name}${result.turnover ? " before the strip sack" : ""}.`,
    };
  }

  // 2c. Run plays.
  if (result.kind === "run") {
    const o = play.run && play.run.outlook;
    const runType = (play.run && play.run.runType) || hcPlay.runType || "insideZone";
    const sorted = o ? [...o.factors].sort((a, b) => Math.abs(b.v) - Math.abs(a.v)) : [];
    const top = sorted[0] ? sorted[0].label : null;
    if (hcPlay.type === "rpo") {
      return {
        part: "Concept",
        tone: won ? winTone : "bad",
        headline: won ? (tossUpWin ? "RPO handoff came through" : "RPO handoff punished a soft box") : "RPO handoff ran into a heavy box",
        detail: won ? `Read defender stayed back, giving the back ${entry.gained} yards.` : `Front squeezed the mesh and stopped the handoff for ${entry.gained}.`,
      };
    }
    // 3rd/4th & long run that failed to convert — diagnose the distance, and
    // only call the box "soft" when blockers actually matched or beat box hats.
    if (!won && !isTwoPt && sit.down >= 3 && sit.togo >= 7) {
      const defShort = personnelName(defense.personnel).split(" ")[0];
      const downLbl = sit.down === 3 ? `3rd & ${Math.round(sit.togo)}` : `4th & ${Math.round(sit.togo)}`;
      const softBox = !o || o.box.blk.count >= o.box.hats.count;
      return {
        part: "Run call",
        tone: "bad",
        headline: `Run call came up short of ${downLbl}`,
        detail: softBox
          ? `Even against an even ${defShort} box (${o ? `${o.box.blk.count} blockers vs ${o.box.hats.count}` : "light front"}), running rarely covers ${Math.round(sit.togo)} yards.`
          : `${defShort} had ${o.box.hats.count} in the box vs ${o.box.blk.count} blockers on ${downLbl}, and running rarely covers ${Math.round(sit.togo)} yards.`,
      };
    }
    if (defense.seen >= 1 && !won) {
      const times = defense.seen === 1 ? "once" : `${defense.seen} times`;
      return {
        part: "Run call",
        tone: "bad",
        headline: `Repeated ${hcPlay.name} — front fit it fast`,
        detail: `They had seen ${hcPlay.name} from this look ${times} already and crashed the gap.`,
      };
    }
    if (call.tempo === "hurry") {
      if (o && o.factors.some((f) => f.label === "tiredBack") && !won) {
        return { part: "Tempo", tone: "bad", headline: "Hurry-up gassed the back", detail: "No-huddle fatigue slowed the runner — huddle or sub him out." };
      }
      if (won && heavy && defense.trappedPersonnel && defense.personnel !== "base") {
        return {
          part: "Tempo",
          tone: winTone,
          headline: `Hurry-up trapped ${defense.personnel} vs ${call.personnel}`,
          detail: `No-huddle kept a DB in the run fit (${o ? `${o.box.blk.count} blockers vs ${o.box.hats.count} hats` : "light box"}) for ${entry.gained} yards.`,
        };
      }
    }
    // Winning A/B run where all outlook factors were negative (short yardage / 2-pt try).
    if (won && (letter === "A" || letter === "B") && o && !o.factors.some((f) => f.v > 0)) {
      const needYds = Math.max(1, Math.round(needFor(sit)));
      return {
        part: "Run call",
        tone: "good",
        headline: isTwoPt ? `${hcPlay.name} converted the 2-point try` : `${hcPlay.name} beat the ${needYds}-yard bar`,
        detail: `Even against ${o.box.hats.count} in the box (${pct(o.runRead)} run read), needing ${needYds} yd kept the odds in your favor${play.run.roll.broke ? `; on this snap the back broke it for ${entry.gained}` : ""}.`,
      };
    }
    if (top === "numbers" && won && o && o.box.blk.count >= o.box.hats.count) {
      return {
        part: "Personnel",
        tone: winTone,
        headline: `${call.personnel} personnel won the box (${o.box.blk.count} vs ${o.box.hats.count})`,
        detail: `${heavy && defense.personnel !== "base" ? `Caught ${defense.personnel} on the field — ` : ""}extra blocker at the point of attack opened ${entry.gained} yards.`,
      };
    }
    if ((top === "outnumbered" || top === "noLead") && !won && o) {
      if (top === "noLead") {
        return {
          part: "Personnel",
          tone: "bad",
          headline: `No lead blocker in ${call.personnel} for Power`,
          detail: "Power needs a fullback or lead hat for the extra box defender.",
        };
      }
      if (o.box.hats.count > o.box.blk.count) {
        return {
          part: "Personnel",
          tone: "bad",
          headline: `Outnumbered up front (${o.box.hats.count} vs ${o.box.blk.count})`,
          detail: `${personnelName(defense.personnel)} loaded ${o.box.hats.count} in the box against ${o.box.blk.count} blockers.`,
        };
      }
      return {
        part: "Run call",
        tone: "bad",
        headline: "Extra defender to the run side",
        detail: `${personnelName(defense.personnel)} had an extra hat to the side ${hcPlay.name} hit (${o.box.blk.count} blockers vs ${o.box.hats.count} in the box).`,
      };
    }
    if ((top === "keyed" || top === "shortYardage" || top === "sticks" || top === "drawVsRun") && !won && o) {
      return {
        part: "Run call",
        tone: "bad",
        headline: top === "drawVsRun" ? "Draw ran into a run-first front" : `Defense was sitting on the run (${pct(o.runRead)})`,
        detail: `Linebackers fit downhill immediately and swallowed ${hcPlay.name} for ${entry.gained}.`,
      };
    }
    if ((top === "unexpected" || top === "drawVsPass") && won && o) {
      return {
        part: "Run call",
        tone: winTone,
        headline: runType === "draw" ? "Draw caught them rushing the passer" : `Caught them playing pass (${pct(1 - o.runRead)})`,
        detail: `Light box and late run fits gave ${hcPlay.name} ${entry.gained} yards.`,
      };
    }
    if (top === "blitzVacated" && won) {
      return { part: "Run call", tone: winTone, headline: `${hcPlay.name} hit the vacated blitz gap`, detail: `Pressure cleared out the lane for ${entry.gained} yards.` };
    }
    if (top === "blitzHit" && !won) {
      return { part: "Run call", tone: "bad", headline: `Blitz blew up ${hcPlay.name}`, detail: `Penetration hit the backfield before the run could get started.` };
    }
    if (top === "flowed" && won) {
      return { part: "Run call", tone: winTone, headline: "Counter cut back against flowing LBs", detail: `Fast run flow opened the backside lane for ${entry.gained} yards.` };
    }
    if (call.motion !== "none" && won) {
      const mover = motionWho(call);
      const mWord = MOTIONS[call.motion]?.name || call.motion;
      return {
        part: "Motion",
        tone: winTone,
        headline: `${mover ? mover.label : "Pre-snap"} ${mWord} motion stretched the front`,
        detail: `Moved leverage before the snap and opened ${hcPlay.name} for ${entry.gained} yards.`,
      };
    }
    return {
      part: "Run call",
      tone: won ? winTone : "bad",
      headline: won
        ? isTwoPt
          ? `${hcPlay.name} converted the 2-point try`
          : tossUpWin
            ? `${hcPlay.name} came through for ${entry.gained}`
            : `${hcPlay.name} won the front for ${entry.gained}`
        : isTwoPt
          ? `${personnelName(defense.personnel)} stopped the 2-pt run`
          : `${personnelName(defense.personnel)} met ${hcPlay.name} at the line`,
      detail: o ? `${o.box.blk.count} blockers vs ${o.box.hats.count} in the box (${pct(o.runRead)} run read).` : `${hcPlay.name} went for ${entry.gained}.`,
    };
  }

  // 2d. Pass / Screen / RPO-pass / Scramble levers.
  const tag = !hcPlay.custom && isDropback(hcPlay) ? tagOf(call) : null;
  if (tag && tag.route && tgt && (th.why === "alert" || tgt.role === tag.role)) {
    return {
      part: "Tag",
      tone: won ? winTone : "bad",
      headline: won ? `Your ${tag.text} tag ${winVerb(cov.name)}` : `Your ${tag.text} tag ran into ${cov.name}`,
      detail: won
        ? `QB went right to your tagged ${rName} to ${who} for ${entry.gained} yards.`
        : result.kind === "int"
          ? `${cov.name} sat on your tagged ${rName} to ${who} and picked it off.`
          : `${cov.name} covered your tagged ${rName} to ${who}.`,
    };
  }

  // Screen calls live on their releasing convoy — never credit dropback slide protection.
  if (hcPlay.type === "screen") {
    return {
      part: "Concept",
      tone: won ? winTone : "bad",
      headline: won
        ? cov.pressure
          ? tossUpWin ? "Screen came through vs the blitz" : "Screen punished the blitz"
          : tossUpWin ? "Screen convoy came through" : "Screen convoy cleared the alley"
        : cov.pressure
          ? "Blitz defender stayed with the screen"
          : `${cov.name} rallied to the screen`,
      detail: won
        ? cov.pressure
          ? `Blitzers ran past the screen and the convoy cleared ${entry.gained} yards.`
          : `Blockers got out in front of ${cov.name} for ${entry.gained} yards.`
        : "Defenders read the screen early and blew it up before the convoy could seal.",
    };
  }

  // Unmodified default RB checkdown (whether thrown via checkdown or progression;
  // never falsely credit "Route you drew").
  if (tgt && isDefaultCheckdown(call, tgt)) {
    return {
      part: "Checkdown",
      tone: won ? winTone : "bad",
      headline: won
        ? isTwoPt
          ? `Checkdown to ${who} converted the try`
          : `Checkdown to ${who} moved the chains`
        : `Coverage forced a short checkdown to ${who}`,
      detail: won
        ? `Downfield routes were covered, so the QB dumped it off to ${who} for ${entry.gained} yards${ti ? ` (${ti.t.toFixed(1)}s)` : ""}.`
        : `${cov.name} blanketed downfield and rallied to ${who} for ${entry.gained}.`,
    };
  }

  // Custom / built calls: credit or diagnose a genuinely drawn route, hot, or pairing.
  if (hcPlay.custom) {
    const modDesc = describeRouteMod(call, tgt);
    if (modDesc && tgt) {
      return {
        part: "Route you drew",
        tone: won ? winTone : "bad",
        headline: won
          ? `Your ${modDesc} to ${who} ${winVerb(cov.name)}`
          : built.fits
            ? `Your ${modDesc} to ${who} didn't separate`
            : `Your ${modDesc} to ${who} ran into ${cov.name}`,
        detail: won
          ? `Your custom stem put ${who} in the window for ${entry.gained} yards${ti ? ` (${ti.t.toFixed(1)}s)` : ""}.`
          : result.kind === "int"
            ? `${cov.name} jumped your drawn ${modDesc} to ${who}.`
            : built.fits
              ? `Even against ${cov.name}, your drawn ${modDesc} to ${who} had no throwing lane in this spot.`
              : `${cov.name} took away your drawn ${modDesc} to ${who}.`,
      };
    }
    if (th && th.why === "hot" && tgt && call.custom.hot === tgt.role) {
      return {
        part: "Route you drew",
        tone: won ? winTone : "bad",
        headline: won ? `Your hot ${rName} to ${who} ${tossUpWin ? "came through vs the blitz" : "beat the blitz"}` : `Your hot ${rName} to ${who} was covered`,
        detail: won ? `QB fired hot to your designated ${who} against ${rushers} rushers for ${entry.gained}.` : `${cov.name} stayed on your hot answer to ${who}.`,
      };
    }
    if (call.custom.mode === "pair" || !hcPlay.isNamedConcept) {
      const drawnTarget = tgt && !isDefaultCheckdown(call, tgt);
      return {
        part: drawnTarget ? "Route you drew" : "Concept",
        tone: won ? winTone : "bad",
        headline: won
          ? drawnTarget
            ? `Your ${rName} to ${who} ${winVerb(cov.name)}`
            : `${hcPlay.name} ${winVerb(cov.name)}`
          : built.fits
            ? `${hcPlay.name} didn't hold up in this spot`
            : `${cov.name} shut down ${hcPlay.name}`,
        detail: won
          ? `${drawnTarget ? "Custom design" : hcPlay.name} found ${who} for ${entry.gained} yards${ti ? ` (${ti.t.toFixed(1)}s)` : ""}.`
          : result.kind === "int"
            ? `${cov.name} jumped ${who}'s ${rName}.`
            : `${cov.name} stayed on top of the drawn routes and closed the windows.`,
      };
    }
  }

  // Dropback blitz pickup on a winning call (accurate for Empty 5-man line vs back-assisted slide).
  if (isDropback(hcPlay) && s.protection && cov.pressure && free === 0 && won && (call.protection === "max" || rushers >= 5)) {
    return {
      part: "Protection",
      tone: winTone,
      headline: `${protName} ${tossUpWin ? "held up vs" : "picked up"} the ${rushers}-man blitz`,
      detail: `${blockers} blockers absorbed ${cov.name} and bought time to hit ${who} for ${entry.gained}.`,
    };
  }

  if (isDropback(hcPlay) && s.protection && call.protection === "max" && (cov.fake || rushers <= 4) && !won) {
    return {
      part: "Protection",
      tone: "bad",
      headline: "Max protect left too few routes",
      detail: `${cov.fake ? "They showed blitz and dropped out" : `Only ${rushers} rushed`}, leaving ${routesOut(call)} routes against coverage.`,
    };
  }

  if (isDropback(hcPlay) && s.protection && call.protection === "scat" && !cov.pressure && won && tgt && tgt.pos === "RB") {
    return {
      part: "Protection",
      tone: winTone,
      headline: "Scat release got the back free",
      detail: `Releasing all 5 out found ${who} underneath vs ${cov.name} for ${entry.gained} yards.`,
    };
  }

  // Motion that directly won or revealed man coverage.
  if (call.motion !== "none" && s.motion) {
    const mover = motionWho(call);
    const mWord = MOTIONS[call.motion]?.name || call.motion;
    if (call.motion === "jet" && tgt && tgt.id === s.motion.id) {
      return {
        part: "Motion",
        tone: won ? winTone : "bad",
        headline: won ? `${who}'s jet motion ${tossUpWin ? "got loose to the flat" : "outflanked the defense"}` : `${who}'s jet motion met flat coverage`,
        detail: won ? `Full-speed motion beat the edge to the flat for ${entry.gained} yards.` : `${cov.name} rallied to the jet flat immediately.`,
      };
    }
    if (s.motion.followerId && won) {
      return {
        part: "Motion",
        tone: winTone,
        headline: `${mover ? mover.label : "Pre-snap"} ${mWord} motion exposed man coverage`,
        detail: `Defender traveled with ${mover ? mover.label : "motion"}, confirming ${cov.name} for the throw to ${who} (${entry.gained} yd).`,
      };
    }
  }

  // Hurry-up fatigue or genuinely trapped defensive personnel (verified against matchPersonnel).
  const tired = Object.values(s.offense).find((p) => p.hc && p.hc.energy < 55 && (p.id === result.catcher || (ti && p.id === ti.targetId)));
  if (call.tempo === "hurry") {
    if (tired && !won) {
      return {
        part: "Tempo",
        tone: "bad",
        headline: `Hurry-up gassed ${tired.label} (${Math.round(tired.hc.energy)}%)`,
        detail: "Tired legs lost separation — huddle or substitute before forcing him the ball.",
      };
    }
    if (won && defense.trappedPersonnel && defense.personnel === "base") {
      return {
        part: "Tempo",
        tone: winTone,
        headline: "Hurry-up kept Base 4-3 trapped against the pass",
        detail: `No-huddle prevented them from subbing DBs in — ${hcPlay.name} hit ${who} for ${entry.gained}.`,
      };
    }
  }

  // Personnel mismatch (heavy grouping putting TE/RB on an LB).
  if (heavy && defense.personnel === "base" && tgt && won) {
    const snap = ti && ti.readSnapshot ? ti.readSnapshot.find((x) => x.id === tgt.id) : null;
    const near = snap && snap.near ? s.byId[snap.near] : null;
    if (near && near.pos === "LB" && (tgt.pos === "TE" || tgt.pos === "RB")) {
      return {
        part: "Personnel",
        tone: winTone,
        headline: `${call.personnel} personnel put ${who} on a linebacker`,
        detail: `Forced Base 4-3 and isolated your ${tgt.pos === "TE" ? "tight end" : "back"} for ${entry.gained} yards.`,
      };
    }
  }

  // Play-action / Boot / Trick run-fake credibility.
  if ((hcPlay.type === "pa" || hcPlay.type === "trick") && (defense.pRun ?? 0.5) >= 0.55 && won) {
    return {
      part: "Formation",
      tone: winTone,
      headline: `Run look sold play-action (${pct(defense.pRun)} run read)`,
      detail: `Linebackers bit on the fake and opened ${who}'s ${rName} behind them for ${entry.gained}.`,
    };
  }
  if ((hcPlay.type === "pa" || hcPlay.type === "trick") && (defense.pRun ?? 0.5) <= 0.3 && !won) {
    return {
      part: "Concept",
      tone: "bad",
      headline: `Nobody bit on play-action (${pct(1 - defense.pRun)} pass read)`,
      detail: `Defense expected pass, stayed deep, and closed ${hcPlay.name}.`,
    };
  }

  // Repeated call jumped by DC.
  if (defense.seen >= 1 && !won) {
    const times = defense.seen === 1 ? "once" : `${defense.seen} times`;
    return {
      part: "Concept",
      tone: "bad",
      headline: `DC jumped repeated ${hcPlay.name}`,
      detail: `He had seen ${hcPlay.name} from this formation ${times} already and dialed up ${cov.name} to break on it faster.`,
    };
  }

  // Standard concept matchup win / loss (aligned with built.fits so a fits=true
  // D loss never prints "<Cov> took <Play> away" beneath "Built for ... <Cov>").
  if (won) {
    return {
      part: "Concept",
      tone: winTone,
      headline: isTwoPt ? `${hcPlay.name} converted the 2-pt try` : `${hcPlay.name} ${winVerb(cov.name)}`,
      detail: tgt ? `Hit ${who}'s ${rName} for ${entry.gained} yards${ti ? ` (${ti.t.toFixed(1)}s)` : ""}.` : `${hcPlay.name} gained ${entry.gained} yards.`,
    };
  }
  if (built.fits) {
    return {
      part: "Concept",
      tone: "bad",
      headline: isTwoPt ? `${hcPlay.name} came up short on the 2-pt try` : `${hcPlay.name} didn't hold up in this spot`,
      detail:
        result.kind === "int"
          ? `${cov.name} jumped ${who}'s ${rName}.`
          : tgt && DEFLECTED_WHY.has(result.why)
            ? `${incompletePhrase(result.why, who, rName)[0].toUpperCase() + incompletePhrase(result.why, who, rName).slice(1)}.`
            : tgt
              ? `Even against ${cov.name}, ${who}'s ${rName} had no throwing lane in this spot.`
              : `Even against ${cov.name}, nothing separated before the quarterback ran out of time.`,
    };
  }
  return {
    part: "Concept",
    tone: "bad",
    headline: isTwoPt ? `${cov.name} stopped the 2-pt try` : `${cov.name} took ${hcPlay.name} away`,
    detail:
      result.kind === "int"
        ? `${cov.name} jumped ${who}'s ${rName}.`
        : tgt && DEFLECTED_WHY.has(result.why)
          ? `${incompletePhrase(result.why, who, rName)[0].toUpperCase() + incompletePhrase(result.why, who, rName).slice(1)}.`
          : tgt
            ? `${cov.name} blanketed ${who}'s ${rName} and closed the window.`
            : `Nothing separated against ${cov.name} before the quarterback ran out of time.`,
  };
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

// High-priority actionable cues that must NEVER hide inside collapsed Snap notes:
// gassed player to sub, repeat-call DC recognition, unbought fake, safety depth.
function buildAlerts(play, result, cov, decider) {
  const s = play.state;
  const { defense } = s.hc;
  const hcPlay = s.hc.play;
  const ti = s.throwInfo;
  const dec = decider ? `${decider.headline} ${decider.detail}`.toLowerCase() : "";
  const alerts = [];

  // 1. Gassed player involved in the snap.
  const carrierId = result.kind === "run" ? s.byRole?.rb?.id : result.catcher || (ti && ti.targetId);
  const tired = carrierId && s.byId[carrierId] && s.byId[carrierId].hc && s.byId[carrierId].hc.energy < 55 ? s.byId[carrierId] : null;
  if (tired && !/gassed/.test(dec)) {
    alerts.push({ tone: "bad", tag: "Sub", text: `${tired.label} is gassed (${Math.round(tired.hc.energy)}% energy) — sub him.` });
  }

  // 2. DC repeat-call recognition.
  if (defense.seen >= 1 && !/seen .* already|repeated/.test(dec)) {
    const times = defense.seen === 1 ? "once" : `${defense.seen} times`;
    alerts.push({
      tone: "warn",
      tag: "Scouted",
      text: defense.answered
        ? `DC has seen ${hcPlay.name} ${times} here — dialed up ${cov.name} to counter it.`
        : `DC has seen ${hcPlay.name} ${times} here — defenders broke faster.`,
    });
  }

  // 3. Unbought play-action fake.
  if ((hcPlay.type === "pa" || hcPlay.type === "trick") && (defense.pRun ?? 0.5) <= 0.3 && !/nobody bit/.test(dec)) {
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
function reconcileReasons(reasons, { letter, won, grade, sit, hcPlay, cov, isRunResult, allNegRunBox, isTwoPt }) {
  const out = reasons.map(([tone, text]) => [tone, text]);
  if (letter === "A" || letter === "B") {
    const hasGood = out.some(([t]) => t === "good");
    if (!hasGood || (isRunResult && allNegRunBox)) {
      const needYds = Math.max(1, Math.round(needFor(sit)));
      const msg = isTwoPt
        ? `Over ${grade.n} tries: ${hcPlay.name} converted ${pct(grade.success)} against ${cov.name}.`
        : isRunResult
          ? `Over ${grade.n} replays: needing ${needYds} yd kept ${hcPlay.name} ahead of par (${pct(grade.success)} success, ${yds(grade.yards)}).`
          : `Over ${grade.n} replays: ${hcPlay.name} won ${pct(grade.success)} (${yds(grade.yards)}) against ${cov.name}.`;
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
        ? `Over ${grade.n} tries: ${hcPlay.name} only converted ${pct(grade.success)} against ${cov.name}.`
        : `Over ${grade.n} replays: ${hcPlay.name} only won ${pct(grade.success)} (${yds(grade.yards)}) against ${cov.name}.`;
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
  const { call, defense, sit } = s.hc;
  const hcPlay = s.hc.play;
  const result = play.result;
  const cov = COVERAGES[s.coverageKey];
  const won = entry.isTwoPt && entry.tryRes ? !!entry.tryRes.good : !!(entry.td || entry.firstDown || isSuccess(result, sit));
  const isTwoPt = !!(entry.isTwoPt || sit.isTwoPt);
  const built = builtSummary(play, call, hcPlay, cov, "…", won, true);
  return {
    pending: true,
    twoPt: isTwoPt,
    headline: headline(play, result, entry, won),
    won,
    verdict: "Grading the call…",
    letter: "…",
    grade: { n: total, yards: 0, success: 0, sack: 0, int: 0, comp: null },
    call: callSummary(call, hcPlay),
    built,
    decider: {
      part: "Grading",
      tone: "info",
      headline: "Checking the call against this look…",
      detail: `Replaying the snap ${total} times to separate the call from execution.`,
    },
    alerts: [],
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

// play: the finished play from snap.js; entry: its line in the drive;
// grade: the call's odds from gradeCall (or the run model).
export function explain(play, entry, grade) {
  const s = play.state;
  const { call, defense, sit } = s.hc;
  const hcPlay = s.hc.play;
  const result = play.result;
  const cov = COVERAGES[s.coverageKey];
  const isTwoPt = !!(entry.isTwoPt || sit.isTwoPt);
  const reasons = [];
  const add = (r) => {
    if (r && reasons.length < 4 && !reasons.some((x) => x[1] === r[1])) reasons.push(r);
  };
  const won = entry.isTwoPt && entry.tryRes ? !!entry.tryRes.good : !!(entry.td || entry.firstDown || isSuccess(result, sit));
  const letter = gradeLetter(grade, sit);
  const built = builtSummary(play, call, hcPlay, cov, letter, won, false);

  if (result.kind === "run") {
    for (const r of runReasons(play)) add(r);
    add(personnelReason(play, result));
    if (play.run.roll.broke) {
      add(letter === "D" || letter === "C" ? ["info", "On this snap: The back broke it into the secondary."] : ["good", "On this snap: The back broke it into the secondary."]);
    }
    if (hcPlay.type === "rpo") add(play.ai.rpo && play.ai.rpo.right ? ["good", "The read defender sat back, so the quarterback handed it off."] : ["bad", "The quarterback gave it into a defender who had stepped up; the throw was there."]);
  } else {
    const odds = pct(grade.success);
    if (hcPlay.custom && !hcPlay.isNamedConcept) {
      if (letter === "A" || letter === "B") add(["good", `${hcPlay.name} beat ${cov.name}: it won ${odds} of the replays.`]);
      else if (letter === "C") add(["info", `${hcPlay.name} into ${cov.name} is close to a coin flip: it won ${odds} of the replays.`]);
      else add(["bad", built.fits ? `Over ${grade.n} replays: even against ${cov.name}, ${hcPlay.name} only won ${odds} (${yds(grade.yards)}).` : `${cov.name} took ${hcPlay.name} away: it won ${odds} of the replays.`]);
    } else {
      const builtNote = `It is drawn up for ${built.target}.`;
      if (letter === "A" || letter === "B") {
        add([
          "good",
          built.fits
            ? `${cov.name} is a look ${hcPlay.name} beats: it won ${odds} of the replays.`
            : `${hcPlay.name} held up against ${cov.name}: it won ${odds} of the replays, though it is drawn up for ${built.target}.`,
        ]);
      } else if (letter === "C") {
        add(["info", built.fits ? `${hcPlay.name} into ${cov.name} is close to a coin flip: it won ${odds} of the replays.` : `${hcPlay.name} into ${cov.name} is close to a coin flip: it won ${odds} of the replays. ${builtNote}`]);
      } else {
        add([
          "bad",
          built.fits
            ? `Over ${grade.n} replays: even against ${cov.name}, ${hcPlay.name} only won ${odds} (${yds(grade.yards)}) in this spot.`
            : `${cov.name} takes ${hcPlay.name} away: it won ${odds} of the replays. ${builtNote}`,
        ]);
      }
    }
    add(cutReason(play, won));
    add(protectionReason(play, result));
    add(qbReason(play, result, letter));
    if (defense.seen >= 1) {
      const times = defense.seen === 1 ? "once" : `${defense.seen} times`;
      if (defense.answered && (letter === "A" || letter === "B")) {
        add(["info", `He has seen ${hcPlay.name} from this formation ${times} already: he dialed up ${cov.name} to counter it and they broke on it faster, though the call still held up in the replays.`]);
      } else if (defense.answered) {
        add(["bad", `He has seen ${hcPlay.name} from this formation ${times} already: he called a coverage to take it away, and they broke on it faster.`]);
      } else {
        add(["bad", `He has seen ${hcPlay.name} from this formation ${times} already: they broke on it faster.`]);
      }
    }
    add(tendencyReason(play, result));
    add(personnelReason(play, result));
  }
  if (result.kind === "run" && defense.seen >= 1) {
    const times = defense.seen === 1 ? "once" : `${defense.seen} times`;
    add(["bad", `He has seen ${hcPlay.name} from this formation ${times} already: they fit it faster.`]);
  }
  if (!defense.seen) {
    for (const w of defense.why) if (/seen/.test(w)) add(["bad", w]);
  }
  if (hcPlay.type === "screen") for (const r of screenReasons(play, result, cov, letter)) add(r);
  const tired = Object.values(s.offense).find((p) => p.hc && p.hc.energy < 55 && (p.id === result.catcher || (s.throwInfo && p.id === s.throwInfo.targetId)));
  if (tired && !won) add(["bad", `${tired.label} is gassed (${Math.round(tired.hc.energy)}% energy): sub him.`]);

  const allNegRunBox = !!(result.kind === "run" && play.run && play.run.outlook && play.run.outlook.factors.length > 0 && !play.run.outlook.factors.some((f) => f.v > 0));
  const aligned = reconcileReasons(reasons, { letter, won, grade, sit, hcPlay, cov, isRunResult: result.kind === "run", allNegRunBox, isTwoPt });
  const goodCall = letter === "A" || letter === "B";
  const verdict = goodCall ? (won ? "Good call, and it worked." : "Good call. It didn't come off this time.") : letter === "C" ? (won ? "A fair call that came through." : "A fair call that came up short.") : won ? "It worked, against the odds." : "Wrong call for that look.";
  const tag = !hcPlay.custom && isDropback(hcPlay) ? tagOf(call) : null;
  const decider = pickDecider(play, entry, grade, built, letter, won);
  const alerts = buildAlerts(play, result, cov, decider);
  const counter = counterLine(play, call, hcPlay, cov, letter);
  return {
    twoPt: isTwoPt,
    headline: headline(play, result, entry, won),
    won,
    verdict,
    letter,
    grade,
    call: callSummary(call, hcPlay),
    built,
    decider,
    alerts,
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
