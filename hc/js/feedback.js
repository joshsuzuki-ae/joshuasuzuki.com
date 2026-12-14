import { COVERAGES, conceptBeats as conceptFits, beatsSituation, isMan } from "../../qb/js/sim/defense.js";
import { CONCEPT_VALUE } from "../../qb/js/sim/concept-beats.js";
import { CONCEPTS } from "../../qb/js/sim/offense.js";
import { ROUTES } from "../../qb/js/sim/routes.js";
import { RUN_TYPES } from "../../qb/js/sim/run-game.js";
import { PROTECTIONS, MOTIONS, tagOf, callTokens, formDefOf, motionWho, routesOut } from "./call.js";
import { isCustomCall } from "./custom.js";
import { isRun, isDropback, installFor, conceptTargetText } from "./install.js";
import { personnelName, bucketOf, describeCustomMatchup } from "./defense-ai.js";
import { isSuccess, gainOf, needFor } from "./snap.js";

// After the whistle: what you called vs. what the defense was in, what the
// call was built to beat and whether it did (from one shared CONCEPT_VALUE /
// route-profile source of truth), the single decisive factor (separating the
// call decision over the replays from execution / bailouts on this snap),
// bullets aligned with the grade, and one actionable line on what beats that
// defense.

const pct = (v) => `${Math.round(v * 100)}%`;
const yds = (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} yd/play`;
// A key defender's job in the coverage (qb/js/sim/concept-keys.js), in the card's words.
const KEY_NAMES = { flat: "flat defender", corner: "cornerback", post: "post safety" };

// The engine's picture of a throw (readSnapshot `open`): 0.7 when the first defender gets to the catch point
// with the ball; under 0.4 he is there two tenths of a second ahead of it.
const OPEN = 0.7;
const COVERED = 0.4;

// How often a call "wins" from this down and distance, for grading on a curve.
const PAR = { "1st": 0.46, "2S": 0.6, "2M": 0.46, "2L": 0.3, "3S": 0.58, "3M": 0.42, "3L": 0.24, "4S": 0.56, "4L": 0.22 };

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

export function gradeLetter(grade, sit) {
  const par = PAR[bucketOf(sit.down, sit.togo)];
  const d = grade.success - par;
  return d >= 0.14 ? "A" : d >= 0.02 ? "B" : d >= -0.12 ? "C" : "D";
}

function snapPrefix(text) {
  if (/^on this snap:/i.test(text)) return text;
  return `On this snap: ${text}`;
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

// Why this snap's screen went the way it did, kept aligned with the call's
// replay grade so a D screen never prints green bullets and an A/B screen
// never prints a snap miss as a call failure.
function screenReasons(play, result, cov, letter) {
  const out = [];
  if (play.ai.threw && play.ai.threw.why === "screenCovered") {
    const tone = letter === "A" || letter === "B" ? "info" : "bad";
    const text = "The screen man was covered before he could slip out, so the quarterback put it in the dirt.";
    return [[tone, tone === "info" ? snapPrefix(text) : text]];
  }
  if (result.kind !== "complete") {
    if (result.kind !== "sack" && result.why !== "dropped") out.push(["info", "On this snap: the screen never got going because the throw didn't get there."]);
    return out;
  }
  const worked = result.yards >= 5;
  const man = isMan(play.state.coverageKey);
  const badCall = letter === "D";
  const goodCall = letter === "A" || letter === "B";
  const pos = (text) => (badCall ? ["info", snapPrefix(text)] : ["good", text]);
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

// Third or fourth and short: an underneath defender took the crosser man to man.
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

// What the quarterback did on this snap.
function qbReason(play, result, letter) {
  const s = play.state;
  const ai = play.ai;
  const th = ai.threw;
  const ti = s.throwInfo;
  const badCall = letter === "D";
  const goodCall = letter === "A" || letter === "B";
  const doneTone = (done) => (done && !badCall ? "good" : "info");
  const snapIfD = (done, text) => (done && badCall ? ["info", snapPrefix(text)] : [doneTone(done), text]);
  if (!th) {
    if (result.kind === "sack") {
      if (s.hotFree && ai.hot && !ai.hot.saw) return ["bad", "A rusher came free and the quarterback never saw him: no hot throw."];
      if (ai.heldUntil != null) return ["bad", "A rusher was closing on him as he went to throw, and he couldn't get it out."];
      if (s.hotFree) return ["bad", "A rusher came free and the hot route wasn't open in time."];
      return ["bad", `The quarterback held it ${result.t.toFixed(1)} seconds and nothing came open.`];
    }
    return null;
  }
  if (!th.id) return ["info", th.why === "pressure" ? "Under pressure with nobody open, he threw it away." : "Nothing came open, so he threw it away."];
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
      return snapIfD(done, `The quarterback saw the free rusher and threw hot to ${who}.`);
    case "hotLate":
      return ["bad", `He didn't see the free rusher until it was on him, and got it out late to ${who}.`];
    case "alert":
      return snapIfD(done, `He took your tag: the ${route} to ${who}.`);
    case "rpo": {
      const ok = !!(ai.rpo && ai.rpo.right);
      const text = ok ? `The read defender stepped up for the run, so he pulled it and threw to ${who}.` : `He misread the RPO: the defender had dropped under the throw to ${who}.`;
      return ok ? snapIfD(true, text) : ["bad", text];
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
      if (missed) {
        const text = `He threw the ${route} to ${who}, read ${n}; ${missed.label} was more open.`;
        return done && goodCall ? ["info", snapPrefix(text)] : ["bad", text];
      }
      if (!done && th.deep && th.real >= OPEN) return ["info", `The deep ${route} to ${who} was open and the throw missed him: the long ball is his hardest throw.`];
      if (!done && th.real >= OPEN) return ["info", `The ${route} to ${who} was there; ${result.why === "dropped" ? "he dropped it" : result.why === "overthrown" ? "the throw sailed" : result.why === "off target" ? "the throw came down a yard off him" : "the throw missed"}.`];
      const beat = ai.log.some((e) => e.kind === "beat" && e.id === th.id);
      if (done && key && key.right) return snapIfD(true, `He ${beat ? `waited a beat for ${who} to clear the defender inside him, read` : "read"} the ${keyName} ("${key.move}") and threw the ${route}${beat ? "" : ` to ${who}`}, ${ti ? `${ti.t.toFixed(1)} seconds after the snap` : "on time"}.`);
      if (done && beat) return snapIfD(true, `He waited a beat for ${who} to clear the defender inside him, then hit the ${route}, ${ti ? `${ti.t.toFixed(1)} seconds after the snap` : "on time"}.`);
      return snapIfD(done, `The quarterback hit read ${n || 1}, the ${route} to ${who}, ${ti ? `${ti.t.toFixed(1)} seconds after the snap` : "on time"}.`);
    }
  }
}

function protectionReason(play, result) {
  const s = play.state;
  const call = s.hc.call;
  const cov = COVERAGES[s.coverageKey];
  if (!s.protection) return null;
  const rushers = s.rushers.length;
  const blockers = s.blockers.length;
  const free = s.protection.free.length;
  const name = PROTECTIONS[call.protection].name.toLowerCase();
  if (free > 0) return ["bad", `They sent ${rushers} and you had ${blockers} blocking${call.protection === "scat" ? " in scat" : ""}: one came free.`];
  if (cov.pressure) return ["good", `They sent ${rushers}; ${blockers} blockers picked it up${call.protection === "max" ? " in max protect" : ""}.`];
  if (cov.fake && call.protection === "max") return ["bad", "They showed pressure and dropped out: max protect left two routes against seven in coverage."];
  if (call.protection === "max" && rushers <= 4 && result.kind !== "complete") return ["bad", `Max protect against a ${rushers}-man rush: too few routes for the coverage behind it.`];
  if (result.kind === "sack" && rushers <= blockers) {
    if (result.t >= 2.8) return ["info", `${blockers} blockers held up against ${rushers} rushers for ${result.t.toFixed(1)}s before the pocket collapsed.`];
    return ["info", `${rushers} rushed ${blockers} blockers (${name}); the line lost a one-on-one.`];
  }
  return null;
}

function personnelReason(play, result) {
  const s = play.state;
  const { call, defense } = s.hc;
  const heavy = call.personnel === "12" || call.personnel === "13" || call.personnel === "21";
  const run = result.kind === "run";
  if (run && heavy && defense.personnel !== "base") return ["good", `They matched ${call.personnel} personnel with ${defense.personnel}: a defensive back in the run fit.`];
  if (run && defense.personnel === "dime") return ["good", "Dime on the field: one linebacker in the box."];
  if (run && call.personnel === "11" && defense.personnel === "nickel" && gainOf(result) >= 5) return ["info", "11 personnel kept them in nickel: six in the box."];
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

function headline(play, result, entry) {
  const s = play.state;
  const y = Math.abs(entry.gained);
  if (entry.td) return { text: "Touchdown!", tone: "good" };
  switch (result.kind) {
    case "complete":
      return { text: `Complete to ${label(s, result.catcher)} for ${entry.gained}${entry.firstDown ? ": first down" : ""}`, tone: entry.firstDown || entry.gained >= 5 ? "good" : "info" };
    case "run":
      return { text: `${s.hc.play.type === "rpo" ? "Handoff" : s.hc.play.name} for ${entry.gained}${entry.firstDown ? ": first down" : ""}`, tone: entry.firstDown || entry.gained >= 4 ? "good" : entry.gained <= 0 ? "bad" : "info" };
    case "sack":
      return { text: result.turnover ? "Strip sack: fumble lost" : `Sacked for a loss of ${y}`, tone: "bad" };
    case "int":
      return { text: "Intercepted", tone: "bad" };
    case "scramble":
      return { text: `Quarterback keeps it for ${entry.gained}`, tone: "info" };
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
// replays say it did: uses CONCEPT_VALUE (via conceptTargetText / conceptFits)
// for named concepts (including screens & RPOs), describeCustomMatchup for
// drawn-up custom pass calls, and RUN_TYPES + box/need math for runs.
function builtSummary(play, call, hcPlay, cov, grade, letter, won, pending) {
  const s = play.state;
  const { defense, sit } = s.hc;
  const result = play.result;
  const odds = grade ? pct(grade.success) : "";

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
    if (pending) return { target, fits, status: "pending", badge: "Grading…", line: `Built for ${target}.` };
    const defPkg = personnelName(defense.personnel);
    const needYds = Math.max(1, Math.round(needFor(sit)));
    if (letter === "A" || letter === "B") {
      return fits
        ? { target, fits, status: "beat", badge: "Beat it", line: `Built for ${target} — won the look (${odds} in replays).` }
        : {
            target,
            fits,
            status: "held",
            badge: "Held up",
            line:
              needYds <= 2
                ? `Built for ${target} — still won ${odds} of replays needing ${needYds} yd vs ${defPkg}.`
                : `Built for ${target} — still held up vs ${defPkg} (${odds} in replays).`,
          };
    }
    if (letter === "C") return { target, fits, status: "mixed", badge: "Toss-up", line: `Built for ${target} — coin flip vs ${defPkg} (${odds} in replays).` };
    const hats = o ? ` (${o.box.hats.count} in the box)` : "";
    return { target, fits, status: "stopped", badge: "Stopped", line: `Built for ${target} — ${defPkg}${hats} met it (${odds} in replays).` };
  }

  let target;
  let fits;
  if (hcPlay.custom && !hcPlay.isNamedConcept) {
    const match = describeCustomMatchup(call, formDefOf(call), s.coverageKey);
    target = match ? match.target : "off coverage";
    fits = match ? match.fits : false;
  } else if (CONCEPT_VALUE[beatsSituation(sit)][hcPlay.concept]) {
    target = conceptTargetText(hcPlay.concept, sit);
    fits = conceptFits(hcPlay.concept, s.coverageKey, sit);
  } else if (hcPlay.type === "screen") {
    target = "heavy pressure and man coverage";
    fits = !!(cov.pressure || isMan(s.coverageKey) || (defense.pRun ?? 0.5) <= 0.35);
  } else {
    target = "off coverage";
    fits = false;
  }

  if (pending) return { target, fits, status: "pending", badge: "Grading…", line: `Built for ${target}.` };
  if (letter === "A" || letter === "B") {
    return fits
      ? { target, fits, status: "beat", badge: "Beat it", line: `Built for ${target} — beat ${cov.name} (${odds} in replays).` }
      : { target, fits, status: "held", badge: "Held up", line: `Built for ${target} — still held up vs ${cov.name} (${odds} in replays).` };
  }
  if (letter === "C") return { target, fits, status: "mixed", badge: "Toss-up", line: `Built for ${target} — coin flip vs ${cov.name} (${odds} in replays).` };
  // Never print "X took it away" beside "Built for ... X": when a concept sits
  // above its own average vs this coverage yet still grades D in this down/spot
  // (e.g. a screen on 1st & 10), report the replay shortfall directly.
  return {
    target,
    fits,
    status: "stopped",
    badge: "Stopped",
    line: fits
      ? `Built for ${target} — still only won ${odds} of the replays here (${yds(grade.yards)}).`
      : `Built for ${target} — ${cov.name} took it away (${odds} in replays).`,
  };
}

// Describe why execution failed on a snap when the call itself was sound (A/B,
// or an explicit execution miss on a fair C call). Never blames a call lever.
function executionMissCause(play, result) {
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
    if (s.protection && s.protection.free.length === 0) return `the line lost a 1-on-1 block (${s.rushers.length} rushed ${s.blockers.length} blockers)`;
    return "the QB couldn't get the ball out in time";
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
    if (result.why === "dropped") return `${who} dropped an open ${route}`;
    if (th.why === "rpo" && ai.rpo && !ai.rpo.right) return `the QB misread the RPO defender on the throw to ${who}`;
    if (th.why === "hotLate") return `the QB saw the blitz late and rushed the throw to ${who}`;
    const key = ai.key && ai.key.toId === th.id ? ai.key : null;
    if (key && !key.right) return `the QB misread the ${KEY_NAMES[key.job] || "coverage"} and skipped the ${routeName(s, key.offId)}`;
    if (missed) return `the QB passed up an open ${missed.label} and threw to ${who}`;
    if (th.real >= OPEN) {
      return result.why === "overthrown"
        ? `the QB overthrew an open ${who}`
        : `an open ${route} to ${who} missed off target`;
    }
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
  if (result.kind === "sack") {
    return !!(s.protection && s.protection.free.length === 0 && result.t < 2.6 && s.hc.call.protection !== "max");
  }
  if (!th || !th.id) return false;
  if (result.why === "dropped") return true;
  if (th.why === "rpo" && ai.rpo && !ai.rpo.right) return true;
  const key = ai.key && ai.key.toId === th.id ? ai.key : null;
  if (key && !key.right) return true;
  if (missedOpenRead(s, th.id)) return true;
  if (th.real >= OPEN && result.kind !== "complete" && result.kind !== "int") return true;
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

// One clear takeaway per snap: separates the call decision (graded over the
// replays) from execution luck so the coach knows whether to call it again or
// change a lever.
function pickDecider(play, entry, grade, built, letter, won, pending) {
  const s = play.state;
  const ai = play.ai;
  const th = ai.threw;
  const ti = s.throwInfo;
  const { call, defense, sit } = s.hc;
  const hcPlay = s.hc.play;
  const result = play.result;
  const cov = COVERAGES[s.coverageKey];
  const formDef = formDefOf(call);
  const oddsText = grade && !pending ? `${pct(grade.success)} success (${yds(grade.yards)}) over ${grade.n} replays` : "";

  // 1. Decision vs. Result separation (once replays are in — or on unmistakable
  //    execution misses while the grade is still settling).
  if (!pending && (letter === "A" || letter === "B") && !won) {
    const whyExec = executionMissCause(play, result);
    return {
      part: "Execution",
      tone: "info",
      headline: "The call won, the play didn't",
      detail: `${whyExec[0].toUpperCase() + whyExec.slice(1)} — not the call. ${oddsText}: call it again against this look.`,
    };
  }
  if (!pending && letter === "D" && won) {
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
    return {
      part: "Bailed out",
      tone: "info",
      headline: "The call lost — the play bailed it out",
      detail: `${bail}, but ${hcPlay.name} only hits ${oddsText} vs ${cov.name}. Change the call next time.`,
    };
  }
  if (!won && isClearExecutionMiss(play, result) && (pending || letter === "C")) {
    const whyExec = executionMissCause(play, result);
    return {
      part: "Execution",
      tone: "info",
      headline: pending ? "Execution missed on this snap" : "Fair call — execution missed",
      detail: pending
        ? `${whyExec[0].toUpperCase() + whyExec.slice(1)} (grading the call across replays…).`
        : `${whyExec[0].toUpperCase() + whyExec.slice(1)}; ${oddsText}.`,
    };
  }

  // 2. Call levers drove the outcome. Pick the single #1 lever.
  const rushers = s.rushers.length;
  const blockers = s.blockers.length;
  const free = s.protection ? s.protection.free.length : 0;
  const protName = PROTECTIONS[call.protection] ? PROTECTIONS[call.protection].name : "Protection";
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

  // 2b. Sacks without a free rusher (coverage sack or max-pro 2-route stall).
  if (result.kind === "sack") {
    if (call.protection === "max" && (cov.fake || rushers <= 4)) {
      return {
        part: "Protection",
        tone: "bad",
        headline: "Max protect left too few routes",
        detail: `${cov.fake ? "They showed pressure and dropped out" : `Only ${rushers} rushed`}: keeping ${blockers} in left ${routesOut(call)} routes against coverage until the rush arrived.`,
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
        tone: won ? "good" : "bad",
        headline: won ? "RPO handoff punished a soft box" : "RPO handoff ran into a heavy box",
        detail: won ? `Read defender stayed back, giving the back ${entry.gained} yards.` : `Front squeezed the mesh and stopped the handoff for ${entry.gained}.`,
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
      if (won && heavy && defense.personnel !== "base") {
        return {
          part: "Tempo",
          tone: "good",
          headline: `Hurry-up trapped ${defense.personnel} vs ${call.personnel}`,
          detail: `No-huddle kept a DB in the run fit (${o ? `${o.box.blk.count} blockers vs ${o.box.hats.count} hats` : "light box"}) for ${entry.gained} yards.`,
        };
      }
    }
    // Winning A/B run where all outlook factors were negative (e.g. 2nd & 1
    // short yardage where +1.8 yd/play still clears the 1-yard bar 67% of the time).
    if (won && !pending && (letter === "A" || letter === "B") && o && !o.factors.some((f) => f.v > 0)) {
      const needYds = Math.max(1, Math.round(needFor(sit)));
      return {
        part: "Run call",
        tone: "good",
        headline: `${hcPlay.name} beat the ${needYds}-yard bar (${pct(grade.success)} in replays)`,
        detail: `Even against ${o.box.hats.count} in the box (${pct(o.runRead)} run read), needing ${needYds} yd kept the odds above par (${yds(grade.yards)})${play.run.roll.broke ? `; on this snap the back broke it for ${entry.gained}` : ""}.`,
      };
    }
    if (top === "numbers" && won && o) {
      return {
        part: "Personnel",
        tone: "good",
        headline: `${call.personnel} personnel won the box (${o.box.blk.count} vs ${o.box.hats.count})`,
        detail: `${heavy && defense.personnel !== "base" ? `Caught ${defense.personnel} on the field — ` : ""}extra blocker at the point of attack opened ${entry.gained} yards.`,
      };
    }
    if ((top === "outnumbered" || top === "noLead") && !won && o) {
      return {
        part: "Personnel",
        tone: "bad",
        headline: top === "noLead" ? `No lead blocker in ${call.personnel} for Power` : `Outnumbered up front (${o.box.hats.count} vs ${o.box.blk.count})`,
        detail:
          top === "noLead"
            ? "Power needs a fullback or lead hat for the extra box defender."
            : `${personnelName(defense.personnel)} loaded ${o.box.hats.count} in the box against ${o.box.blk.count} blockers.`,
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
        tone: "good",
        headline: runType === "draw" ? "Draw caught them rushing the passer" : `Caught them playing pass (${pct(1 - o.runRead)})`,
        detail: `Light box and late run fits gave ${hcPlay.name} ${entry.gained} yards.`,
      };
    }
    if (top === "blitzVacated" && won) {
      return { part: "Run call", tone: "good", headline: `${hcPlay.name} hit the vacated blitz gap`, detail: `Pressure cleared out the lane for ${entry.gained} yards.` };
    }
    if (top === "blitzHit" && !won) {
      return { part: "Run call", tone: "bad", headline: `Blitz blew up ${hcPlay.name}`, detail: `Penetration hit the backfield before the run could get started.` };
    }
    if (top === "flowed" && won) {
      return { part: "Run call", tone: "good", headline: "Counter cut back against flowing LBs", detail: `Fast run flow opened the backside lane for ${entry.gained} yards.` };
    }
    if (call.motion !== "none" && won) {
      const mover = motionWho(call);
      const mWord = MOTIONS[call.motion]?.name || call.motion;
      return {
        part: "Motion",
        tone: "good",
        headline: `${mover ? mover.label : "Pre-snap"} ${mWord} motion stretched the front`,
        detail: `Moved leverage before the snap and opened ${hcPlay.name} for ${entry.gained} yards.`,
      };
    }
    return {
      part: "Run call",
      tone: won ? "good" : "bad",
      headline: won ? `${hcPlay.name} won the front for ${entry.gained}` : `${personnelName(defense.personnel)} stonewalled ${hcPlay.name}`,
      detail: o ? `${o.box.blk.count} blockers vs ${o.box.hats.count} in the box (${pct(o.runRead)} run read).` : `${hcPlay.name} went for ${entry.gained}.`,
    };
  }

  // 2d. Pass / Screen / RPO-pass / Scramble levers.
  const tag = !hcPlay.custom && isDropback(hcPlay) ? tagOf(call) : null;
  if (tag && tag.route && tgt && (th.why === "alert" || tgt.role === tag.role)) {
    return {
      part: "Tag",
      tone: won ? "good" : "bad",
      headline: won ? `Your ${tag.text} tag beat ${cov.name}` : `Your ${tag.text} tag ran into ${cov.name}`,
      detail: won
        ? `QB went right to your tagged ${rName} to ${who} for ${entry.gained} yards.`
        : result.kind === "int"
          ? `${cov.name} sat on your tagged ${rName} to ${who} and picked it off.`
          : `${cov.name} covered your tagged ${rName} to ${who}.`,
    };
  }

  // Custom / built calls: credit or diagnose the drawn route, hot, or half-field design.
  if (hcPlay.custom) {
    const modDesc = describeRouteMod(call, tgt);
    if (modDesc && tgt) {
      return {
        part: "Route you drew",
        tone: won ? "good" : "bad",
        headline: won ? `Your ${modDesc} to ${who} beat ${cov.name}` : `Your ${modDesc} to ${who} ran into ${cov.name}`,
        detail: won
          ? `Your custom stem put ${who} in the window for ${entry.gained} yards${ti ? ` (${ti.t.toFixed(1)}s)` : ""}.`
          : result.kind === "int"
            ? `${cov.name} jumped your drawn ${modDesc} to ${who}.`
            : `${cov.name} took away your drawn ${modDesc} to ${who}.`,
      };
    }
    if (th && th.why === "hot" && tgt && call.custom.hot === tgt.role) {
      return {
        part: "Route you drew",
        tone: won ? "good" : "bad",
        headline: won ? `Your hot ${rName} to ${who} beat the blitz` : `Your hot ${rName} to ${who} was covered`,
        detail: won ? `QB fired hot to your designated ${who} against ${rushers} rushers for ${entry.gained}.` : `${cov.name} stayed on your hot answer to ${who}.`,
      };
    }
    if (call.custom.mode === "pair" || !hcPlay.isNamedConcept) {
      return {
        part: "Route you drew",
        tone: won ? "good" : "bad",
        headline: won
          ? `Your ${tgt ? `${rName} to ${who}` : hcPlay.name} beat ${cov.name}`
          : `${cov.name} shut down ${hcPlay.name}`,
        detail: won
          ? `Custom design stressed ${cov.name} and hit ${who} for ${entry.gained} yards${ti ? ` (${ti.t.toFixed(1)}s)` : ""}.`
          : result.kind === "int"
            ? `${cov.name} jumped ${who}'s drawn ${rName}.`
            : `${cov.name} covered the drawn routes (${built.target ? `built for ${built.target}` : "tight windows"}).`,
      };
    }
  }

  // Blitz pickup on a winning call (including 6-man slide picking up Cover 1 Dog!).
  if (s.protection && cov.pressure && free === 0 && won && (call.protection === "max" || rushers >= 5)) {
    return {
      part: "Protection",
      tone: "good",
      headline: `${protName} picked up the ${rushers}-man blitz`,
      detail: `${blockers} blockers absorbed ${cov.name} and bought time to hit ${who} for ${entry.gained}.`,
    };
  }

  if (s.protection && call.protection === "max" && (cov.fake || rushers <= 4) && !won) {
    return {
      part: "Protection",
      tone: "bad",
      headline: "Max protect left too few routes",
      detail: `${cov.fake ? "They showed blitz and dropped out" : `Only ${rushers} rushed`}, leaving ${routesOut(call)} routes against coverage.`,
    };
  }

  // Scat 5-out win to the releasing back.
  if (s.protection && call.protection === "scat" && !cov.pressure && won && tgt && tgt.pos === "RB") {
    return {
      part: "Protection",
      tone: "good",
      headline: "Scat release got the back free",
      detail: `Releasing all 5 out beat ${cov.name} underneath to ${who} for ${entry.gained} yards.`,
    };
  }

  // Motion that directly won or revealed man coverage.
  if (call.motion !== "none" && s.motion) {
    const mover = motionWho(call);
    const mWord = MOTIONS[call.motion]?.name || call.motion;
    if (call.motion === "jet" && tgt && tgt.id === s.motion.id) {
      return {
        part: "Motion",
        tone: won ? "good" : "bad",
        headline: won ? `${who}'s jet motion outflanked the defense` : `${who}'s jet motion met flat coverage`,
        detail: won ? `Full-speed motion beat the edge to the flat for ${entry.gained} yards.` : `${cov.name} rallied to the jet flat immediately.`,
      };
    }
    if (s.motion.followerId && won) {
      return {
        part: "Motion",
        tone: "good",
        headline: `${mover ? mover.label : "Pre-snap"} ${mWord} motion exposed man coverage`,
        detail: `Defender traveled with ${mover ? mover.label : "motion"}, confirming ${cov.name} for the throw to ${who} (${entry.gained} yd).`,
      };
    }
  }

  // Hurry-up fatigue or personnel lock.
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
    if (won && defense.personnel === "base" && (call.personnel === "11" || call.personnel === "10" || call.personnel === "12")) {
      return {
        part: "Tempo",
        tone: "good",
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
        tone: "good",
        headline: `${call.personnel} personnel put ${who} on a linebacker`,
        detail: `Forced Base 4-3 and isolated your ${tgt.pos === "TE" ? "tight end" : "back"} for ${entry.gained} yards.`,
      };
    }
  }

  // Play-action / Boot / Trick run-fake credibility.
  if ((hcPlay.type === "pa" || hcPlay.type === "trick") && (defense.pRun ?? 0.5) >= 0.55 && won) {
    return {
      part: "Formation",
      tone: "good",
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

  // Screen outcome.
  if (hcPlay.type === "screen") {
    return {
      part: "Concept",
      tone: won ? "good" : "bad",
      headline: won ? (cov.pressure ? "Screen punished the blitz" : "Screen convoy cleared the alley") : cov.pressure ? "Blitz defender stayed with the screen" : `${cov.name} rallied to the screen`,
      detail: won ? `Blockers got out in front of ${cov.name} for ${entry.gained} yards.` : `Defenders read the screen early and blew it up before the convoy could seal.`,
    };
  }

  // Standard concept matchup win / loss.
  if (won) {
    return {
      part: "Concept",
      tone: "good",
      headline: `${hcPlay.name} beat ${cov.name}`,
      detail: tgt ? `Hit ${who}'s ${rName} for ${entry.gained} yards${ti ? ` (${ti.t.toFixed(1)}s)` : ""}.` : `${hcPlay.name} moved the chains for ${entry.gained} yards.`,
    };
  }
  return {
    part: "Concept",
    tone: "bad",
    headline: `${cov.name} took ${hcPlay.name} away`,
    detail:
      result.kind === "int"
        ? `Bad look for ${hcPlay.name} — ${cov.name} jumped the ${rName} to ${who}.`
        : built.fits
          ? `${hcPlay.name} struggled in this spot against ${cov.name}.`
          : `${hcPlay.name} is built for ${built.target}; ${cov.name} closed the window.`,
  };
}

// One cheap (<0.05 ms) coaching line naming concrete plays from the coach's
// current playbook that beat the exact defense just faced (from CONCEPT_VALUE).
function counterLine(play, call, hcPlay, cov, letter, won, pending) {
  const s = play.state;
  const { defense, sit } = s.hc;
  const inst = installFor(call.book);
  const sitKey = beatsSituation(sit);
  const table = CONCEPT_VALUE[sitKey] || CONCEPT_VALUE.first10;
  const covKey = s.coverageKey;

  const ranked = inst.plays
    .filter((p) => !isRun(p) && p.concept !== hcPlay.concept && table[p.concept] && table[p.concept][covKey] !== undefined)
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
  const runPlays = inst.plays.filter((p) => isRun(p));
  const bestRun = (runPlays.find((p) => p.runType === "insideZone" || p.runType === "draw") || runPlays[0] || { name: "Inside Zone" }).name;
  const strong = !won || (!pending && (letter === "C" || letter === "D"));
  const labelText = strong ? `What beats ${cov.name}` : `Also beats ${cov.name}`;

  if (cov.pressure) {
    const fast = pickNames(
      ranked.filter((x) => (x.play.type === "quick" || x.play.type === "screen") && conceptFits(x.play.concept, covKey, sit)),
      2
    );
    const answers = fast.length ? fast : topNames;
    const ansText = answers.length ? answers.join(" or ") : "a quick slant or screen";
    return {
      label: labelText,
      strong,
      text: `Keep 6–7 in to protect, or hit ${ansText} fast behind the blitz.`,
    };
  }

  const runOutnumbered = play.result.kind === "run" && play.run && play.run.outlook && play.run.outlook.box.hats.count > play.run.outlook.box.blk.count;
  if (runOutnumbered || (defense.pRun ?? 0.5) >= 0.62) {
    const pa = pickNames(
      ranked.filter((x) => x.play.type === "pa" && conceptFits(x.play.concept, covKey, sit)),
      1
    );
    const merged = [...new Set([...pa, ...topNames])].slice(0, 2);
    const defPkg = personnelName(defense.personnel).split(" ")[0];
    return {
      label: labelText,
      strong,
      text: `Punish the ${defPkg} run box with ${merged.length ? merged.join(" or ") : "play-action"} (${COV_WEAK[covKey] || "stretch behind the LBs"}).`,
    };
  }

  if ((defense.personnel === "dime" || (defense.pRun ?? 0.5) <= 0.32) && play.result.kind !== "run") {
    const boxText = defense.personnel === "base" ? "while they're leaning pass" : `into the light ${defense.personnel} box`;
    return {
      label: labelText,
      strong,
      text: `Run ${bestRun} ${boxText}, or attack ${cov.name} with ${topNames[0] || "underneath crossers"}.`,
    };
  }

  const ans = topNames.length ? `${topNames.join(" or ")} — ` : "";
  return {
    label: labelText,
    strong,
    text: `${ans}attack ${COV_WEAK[covKey] || cov.name}.`,
  };
}

// Keep the bullet list aligned with the replay grade: an A/B grade always
// explains why the call won over the replays (and never sits over all-red
// bullets), while a D grade always explains why the call lost over the replays
// (and never sits over green snap-bailout bullets).
function reconcileReasons(reasons, { letter, won, grade, sit, hcPlay, cov, isRunResult, allNegRunBox }) {
  const out = reasons.map(([tone, text]) => [tone, text]);
  if (letter === "A" || letter === "B") {
    const hasGood = out.some(([t]) => t === "good");
    if (!hasGood || (isRunResult && allNegRunBox)) {
      const needYds = Math.max(1, Math.round(needFor(sit)));
      const msg = isRunResult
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
      out.unshift(["bad", `Over ${grade.n} replays: ${hcPlay.name} only won ${pct(grade.success)} (${yds(grade.yards)}) against ${cov.name}.`]);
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

// Immediate result-card model while the 12 replay-grade steps finish over a
// few animation frames after an instant skip, avoiding an ~85 ms main-thread stall.
export function pendingExplain(play, entry, total = 12) {
  const s = play.state;
  const { call, defense, sit } = s.hc;
  const hcPlay = s.hc.play;
  const result = play.result;
  const cov = COVERAGES[s.coverageKey];
  const won = isSuccess(result, sit);
  const built = builtSummary(play, call, hcPlay, cov, null, "…", won, true);
  const decider = pickDecider(play, entry, null, built, "…", won, true);
  const counter = counterLine(play, call, hcPlay, cov, "…", won, true);
  return {
    pending: true,
    headline: headline(play, result, entry),
    won,
    verdict: "Grading the call…",
    letter: "…",
    grade: { n: total, yards: 0, success: 0, sack: 0, int: 0, comp: null },
    call: callSummary(call, hcPlay),
    built,
    decider,
    counter,
    defense: {
      personnel: personnelName(defense.personnel),
      coverage: cov.name,
      blurb: cov.blurb,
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
  const reasons = [];
  const add = (r) => {
    if (r && reasons.length < 4 && !reasons.some((x) => x[1] === r[1])) reasons.push(r);
  };
  const won = isSuccess(result, sit);
  const letter = gradeLetter(grade, sit);
  const built = builtSummary(play, call, hcPlay, cov, grade, letter, won, false);

  if (result.kind === "run") {
    for (const r of runReasons(play)) add(r);
    add(personnelReason(play, result));
    if (play.run.roll.broke) {
      add(letter === "D" ? ["info", "On this snap: the back broke it into the secondary."] : ["good", "On this snap: the back broke it into the secondary."]);
    }
    if (hcPlay.type === "rpo") add(play.ai.rpo && play.ai.rpo.right ? ["good", "The read defender sat back, so the quarterback handed it off."] : ["bad", "The quarterback gave it into a defender who had stepped up; the throw was there."]);
  } else {
    // Every pass play (including screens!) gets a call-grade vs coverage bullet
    // from the single source of truth (`built.target` / `built.fits`).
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
  const aligned = reconcileReasons(reasons, { letter, won, grade, sit, hcPlay, cov, isRunResult: result.kind === "run", allNegRunBox });
  const goodCall = letter === "A" || letter === "B";
  const verdict = goodCall ? (won ? "Good call, and it worked." : "Good call. It didn't come off this time.") : letter === "C" ? (won ? "A fair call that came through." : "A fair call that came up short.") : won ? "It worked, against the odds." : "Wrong call for that look.";
  const tag = !hcPlay.custom && isDropback(hcPlay) ? tagOf(call) : null;
  const decider = pickDecider(play, entry, grade, built, letter, won, false);
  const counter = counterLine(play, call, hcPlay, cov, letter, won, false);
  return {
    headline: headline(play, result, entry),
    won,
    verdict,
    letter,
    grade,
    call: callSummary(call, hcPlay),
    built,
    decider,
    counter,
    defense: {
      personnel: personnelName(defense.personnel),
      coverage: cov.name,
      blurb: cov.blurb,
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
