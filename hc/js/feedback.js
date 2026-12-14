import { COVERAGES } from "../../qb/js/sim/defense.js";
import { PROTECTIONS, tagOf } from "./call.js";
import { isRun, isDropback } from "./install.js";
import { personnelName, bucketOf } from "./defense-ai.js";
import { isSuccess, gainOf } from "./snap.js";
import { conceptBeats as conceptFits, beatsText } from "../../qb/js/sim/defense.js";
import { CONCEPTS } from "../../qb/js/sim/offense.js";

// After the whistle: what the defense was in, and up to four reasons the
// call worked or didn't. The call and the execution are judged apart: the
// call by its odds against that defense, the play by what happened.

const pct = (v) => `${Math.round(v * 100)}%`;
// A key defender's job in the coverage (qb/js/sim/concept-keys.js), in the card's words.
const KEY_NAMES = { flat: "flat defender", corner: "cornerback", post: "post safety" };

// The engine's picture of a throw (readSnapshot `open`): 0.7 when the first defender gets to the catch point
// with the ball; under 0.4 he is there two tenths of a second ahead of it.
const OPEN = 0.7;
const COVERED = 0.4;

// How often a call "wins" from this down and distance, for grading on a curve.
const PAR = { "1st": 0.46, "2S": 0.6, "2M": 0.46, "2L": 0.3, "3S": 0.58, "3M": 0.42, "3L": 0.24, "4S": 0.56, "4L": 0.22 };

export function gradeLetter(grade, sit) {
  const par = PAR[bucketOf(sit.down, sit.togo)];
  const d = grade.success - par;
  return d >= 0.14 ? "A" : d >= 0.02 ? "B" : d >= -0.12 ? "C" : "D";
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

// Why a screen went the way it did, from what the defense was in and what
// the convoy got: QB1's engine plays the screen out, blockers and all.
function screenReasons(play, result, cov) {
  const out = [];
  if (play.ai.threw && play.ai.threw.why === "screenCovered") return [["bad", "The screen man was covered before he could slip out, so the quarterback put it in the dirt."]];
  if (result.kind !== "complete") {
    if (result.kind !== "sack" && result.why !== "dropped") out.push(["info", "The screen never got going: the throw didn't get there."]);
    return out;
  }
  const worked = result.yards >= 5;
  const man = cov.family === "C0" || cov.family === "C1" || play.state.coverageKey === "twoMan";
  if (cov.pressure) out.push(worked ? ["good", "The blitzers ran past the screen: blockers out in front and nobody home."] : ["bad", "They brought pressure, but the man assigned to the screen man stayed with him."]);
  else if (cov.fake) out.push(worked ? ["good", "They showed pressure and dropped out, and the convoy still got to them."] : ["bad", "They showed pressure and dropped out: defenders were sitting where the screen went."]);
  else if (man) out.push(worked ? ["good", "Man coverage: the defenders had their backs to the screen."] : ["bad", "Man coverage: his defender ran with the screen man and beat the block."]);
  else out.push(worked ? ["good", "The convoy got to the zone defenders before they could rally."] : ["bad", "Zone eyes saw the screen develop and rallied to it."]);
  const pRun = play.state.hc.defense.pRun ?? 0.5;
  if (worked && pRun <= 0.35) out.push(["good", "He was playing pass, so the rush came hard upfield and out of the play."]);
  if (!worked && pRun >= 0.6) out.push(["bad", "He was playing run: the front stayed home and the screen had no room."]);
  return out;
}

// Third or fourth and short: an underneath defender took the crosser man to man.
function cutReason(play, won) {
  const s = play.state;
  const id = s.throwInfo && s.throwInfo.targetId;
  // The engine's third-and-short technique: who took him, and whether he got his hands on him.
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

// What the quarterback did with it.
function qbReason(play, result) {
  const s = play.state;
  const ai = play.ai;
  const th = ai.threw;
  const ti = s.throwInfo;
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
  // Was somebody clearly more open when he let it go?
  let missed = null;
  if (ti && ti.readSnapshot) {
    const mine = ti.readSnapshot.find((x) => x.id === th.id);
    const top = ti.readSnapshot.filter((x) => x.readNum && x.id !== th.id && (!mine || x.depth >= mine.depth - 1)).reduce((m, x) => (x.open > m.open ? x : m), { open: 0 });
    // Someone at least as far downfield, not just the checkdown.
    if (top.id && mine && top.open - mine.open > 0.4 && top.open > OPEN && top.depth >= mine.depth - 1) missed = top;
  }
  const done = result.kind === "complete";
  if (result.kind === "int") {
    if (th.real < COVERED) return ["bad", `The quarterback forced it to ${who} into coverage${missed ? `; ${missed.label} was open` : ""}.`];
    return ["bad", `He threw the ${route} to ${who} and a defender jumped it.`];
  }
  switch (th.why) {
    case "hot":
      return [done ? "good" : "info", `The quarterback saw the free rusher and threw hot to ${who}.`];
    case "hotLate":
      return ["bad", `He didn't see the free rusher until it was on him, and got it out late to ${who}.`];
    case "alert":
      return [done ? "good" : "info", `He took your tag: the ${route} to ${who}.`];
    case "rpo":
      return [ai.rpo && ai.rpo.right ? "good" : "bad", ai.rpo && ai.rpo.right ? `The read defender stepped up for the run, so he pulled it and threw to ${who}.` : `He misread the RPO: the defender had dropped under the throw to ${who}.`];
    case "checkdown":
      return [missed ? "bad" : "info", missed ? `He checked down to ${who} and missed ${missed.label} coming open.` : `Nothing downfield came open in time, so he checked it down to ${who}.`];
    case "oneOnOne":
      return ["info", `They brought pressure with men kept in to block, so he took the one-on-one to ${who}.`];
    case "underPressure":
      return ["info", `With the rush on him he got it out to ${who}.`];
    case "late":
      return ["info", `Late in the down he came back to ${who}.`];
    default: {
      // (The concept's key: he read the key defender and threw the route that man had left.)
      const key = ai.key && ai.key.toId === th.id ? ai.key : null;
      const keyName = (key && KEY_NAMES[key.job]) || (CONCEPTS[s.concept] && CONCEPTS[s.concept].key) || "coverage";
      if (key && !key.right && !done) return ["bad", `He misread the ${keyName} and threw the ${route} to ${who}; the ${routeName(s, key.offId)} was the read.`];
      if (missed) return ["bad", `He threw the ${route} to ${who}, read ${n}; ${missed.label} was more open.`];
      if (!done && th.deep && th.real >= OPEN) return ["info", `The deep ${route} to ${who} was open and the throw missed him: the long ball is his hardest throw.`];
      if (!done && th.real >= OPEN) return ["info", `The ${route} to ${who} was there; ${result.why === "dropped" ? "he dropped it" : result.why === "overthrown" ? "the throw sailed" : result.why === "off target" ? "the throw came down a yard off him" : "the throw missed"}.`];
      // (The slant as a read: he waited for the receiver to clear the man in its lane.)
      const beat = ai.log.some((e) => e.kind === "beat" && e.id === th.id);
      if (done && key && key.right) return ["good", `He ${beat ? `waited a beat for ${who} to clear the defender inside him, read` : "read"} the ${keyName} ("${key.move}") and threw the ${route}${beat ? "" : ` to ${who}`}, ${ti ? `${ti.t.toFixed(1)} seconds after the snap` : "on time"}.`];
      if (done && beat) return ["good", `He waited a beat for ${who} to clear the defender inside him, then hit the ${route}, ${ti ? `${ti.t.toFixed(1)} seconds after the snap` : "on time"}.`];
      return [done ? "good" : "info", `The quarterback hit read ${n || 1}, the ${route} to ${who}, ${ti ? `${ti.t.toFixed(1)} seconds after the snap` : "on time"}.`];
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
  if (result.kind === "sack" && rushers <= blockers) return ["info", `${rushers} rushed ${blockers} blockers (${name}); the line lost a one-on-one.`];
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

// Immediate result-card model while the 12 replay-grade steps finish over a
// few animation frames after an instant skip, avoiding an ~85 ms main-thread stall.
export function pendingExplain(play, entry, total = 12) {
  const s = play.state;
  const { defense, sit } = s.hc;
  const hcPlay = s.hc.play;
  const result = play.result;
  const cov = COVERAGES[s.coverageKey];
  return {
    pending: true,
    headline: headline(play, result, entry),
    won: isSuccess(result, sit),
    verdict: "Grading the call…",
    letter: "…",
    grade: { n: total, yards: 0, success: 0, sack: 0, int: 0, comp: null },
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
  if (result.kind === "run") {
    for (const r of runReasons(play)) add(r);
    add(personnelReason(play, result));
    if (play.run.roll.broke) add(["good", "And the back broke it into the secondary."]);
    if (hcPlay.type === "rpo") add(play.ai.rpo && play.ai.rpo.right ? ["good", "The read defender sat back, so the quarterback handed it off."] : ["bad", "The quarterback gave it into a defender who had stepped up; the throw was there."]);
  } else {
    if (hcPlay.type !== "screen") {
      // What the replays say about this call against this coverage, next to what it is drawn up for.
      const odds = pct(grade.success);
      if (hcPlay.custom && !hcPlay.isNamedConcept) {
        if (letter === "A" || letter === "B") add(["good", `${hcPlay.name} beat ${cov.name}: it won ${odds} of the replays.`]);
        else if (letter === "C") add(["info", `${hcPlay.name} into ${cov.name} is close to a coin flip: it won ${odds} of the replays.`]);
        else add(["bad", `${cov.name} took ${hcPlay.name} away: it won ${odds} of the replays.`]);
      } else {
        const fits = conceptFits(hcPlay.concept, s.coverageKey, { down: s.down, togo: s.togo });
        const built = `It is drawn up for ${beatsText(hcPlay.concept)}.`;
        if (letter === "A" || letter === "B") {
          add([
            "good",
            fits
              ? `${cov.name} is a look ${hcPlay.name} beats: it won ${odds} of the replays.`
              : `${hcPlay.name} held up against ${cov.name}: it won ${odds} of the replays, though it is drawn up for ${beatsText(hcPlay.concept)}.`,
          ]);
        } else if (letter === "C") add(["info", `${hcPlay.name} into ${cov.name} is close to a coin flip: it won ${odds} of the replays. ${built}`]);
        else add(["bad", `${cov.name} takes ${hcPlay.name} away: it won ${odds} of the replays. ${built}`]);
      }
    }
    add(cutReason(play, won));
    add(protectionReason(play, result));
    add(qbReason(play, result));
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
  if (hcPlay.type === "screen") for (const r of screenReasons(play, result, cov)) add(r);
  const tired = Object.values(s.offense).find((p) => p.hc && p.hc.energy < 55 && (p.id === result.catcher || (s.throwInfo && p.id === s.throwInfo.targetId)));
  if (tired && !won) add(["bad", `${tired.label} is gassed (${Math.round(tired.hc.energy)}% energy): sub him.`]);
  const goodCall = letter === "A" || letter === "B";
  const verdict = goodCall ? (won ? "Good call, and it worked." : "Good call. It didn't come off this time.") : letter === "C" ? (won ? "A fair call that came through." : "A fair call that came up short.") : won ? "It worked, against the odds." : "Wrong call for that look.";
  const tag = isDropback(hcPlay) ? tagOf(call) : null;
  return {
    headline: headline(play, result, entry),
    won,
    verdict,
    letter,
    grade,
    defense: {
      personnel: personnelName(defense.personnel),
      coverage: cov.name,
      blurb: cov.blurb,
      rushers: s.rushers.length || null,
      expected: defense.pRun,
      why: defense.why.filter((w) => !/seen/.test(w)),
      disguised: !!s.disguised,
    },
    reasons: reasons.map(([tone, text]) => ({ tone, text })),
    run: isRun(hcPlay) || result.kind === "run",
    tagged: tag && tag.route ? tag.text : null,
  };
}
