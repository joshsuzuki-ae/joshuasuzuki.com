import { CONCEPTS } from "./offense.js";
import { COVERAGES, FAMILY_NAMES } from "./defense.js";
import { clamp } from "./geom.js";
import { ROUTES } from "./routes.js";
import { successYards, GOAL_OPP } from "./field.js";
import { windowAround, keyFits, answerRead } from "./engine.js";
import { keyHasAnswer } from "./key-answer.js";


// Grade a finished snap the way a film grader does: one grade for the
// quarterback's own play, from -2 to +2 in half points, with 0 the play
// expected of him. The throw is graded, not what happened after it: a
// dropped ball keeps its grade and a dropped pick is still a danger play.
// `play` is null on a called handoff (nothing of his to grade).
export function gradeSnap(state) {
  const r = state.result;
  const family = COVERAGES[state.coverageKey].family;
  const concept = CONCEPTS[state.concept];
  const ti = state.throwInfo;
  const notes = [];
  // What the grade is built from (see playGrade). presnap: +1 when a call at
  // the line beat the look, -1 when he missed one he needed.
  const checks = { decision: null, timing: null, lateBy: 0, accuracy: null, presnap: 0 };
  // Set when the right read on time is graded as the read, not the dice:
  // { result: the real { kind, why, yards } }.
  let gradedAsRead = null;
  // The simulated answer applies when the key is the key for the play as he
  // ran it (engine.js keyFits): in QB1, made under his calls at the line.
  // Called motions and shifts are part of the play; the answer key ran them too.
  // A key worked out under protection calls (oracle.js analysis.calls) holds
  // with max protect on when max protect is one of those calls.
  const kc = (state.analysis && state.protectionReview && state.analysis.calls) || null;
  const an = keyFits(state) ? state.analysis : null;
  // A key made at the line isn't one the Daily drew, so it can fail the
  // Daily's tests (key-answer.js). Then the play he ran had no good answer:
  // the box says so and names the best of what was left, nothing thrown on
  // it grades a plus, and the snap's best possible is the snap as called.
  const none = noAnswer(state);
  // A key that grades: any throw it didn't study is never above 0.
  const keyed = !!an && (an.reads.length > 0 || none);
  let best = null;
  if (an && an.reads.length) {
    const b = an.reads[0];
    const p = state.byId[b.id];
    best = { id: b.id, label: p.label, route: p.route ? p.route.name : p.routeKey, type: b.type, t: b.idealT, simulated: true };
    // The moment he snapped can change the route the key threw to (a man
    // still in jet motion runs the flat): the answer is the key's route, and
    // the box says what he ran instead (snapMoved, and what the throw to him
    // was worth here once it is graded: finish()).
    if (b.route && p.route && p.route.key !== b.route && ROUTES[b.route]) {
      best.ran = best.route;
      best.route = ROUTES[b.route].name;
      best.snapMoved = `${p.jetSnap ? "Snapped during his jet motion" : "With the snap when it came"}, ${p.label} ran the ${best.ran.toLowerCase()} instead`;
    }
    // Snapped in jet motion the key is the in-motion one (engine.js
    // keyAtSnap). When the answer once he is set was worth more, the box says
    // so: when he snaps is his call.
    const set = waitedFor(state, an);
    if (set) {
      const mover = state.motion && state.byId[state.motion.id] ? state.byId[state.motion.id].label : "the motion man";
      // (The same man on the same route, only worth more once he is set: the box has just named him.)
      const same = set.rd.id === b.id && set.rd.route === b.route;
      best.waited = `Snapped with ${mover} in motion. Let him set and ${same ? "it is" : `the answer is ${state.byId[set.rd.id].label} on the ${ROUTES[set.rd.route] ? ROUTES[set.rd.route].name.toLowerCase() : "route"},`} worth ${playText(set.value)}.`;
    }
    // A key made under his calls at the line (QB1): the box says which calls,
    // and what the snap as called was worth where that differs. A check pays
    // through the answer it buys, so the card says what it bought or cost.
    const called = calledAnswer(state, an);
    if (called) {
      const [was, now] = [readWorth(state, called).value, readWorth(state, b).value];
      const same = called.id === b.id && called.route === b.route;
      // (A hard count or a dummy call that left the same answer isn't worth naming.)
      const played = state.killed || state.audibled || state.maxProtect || state.busted || Object.keys(state.hotRoutes || {}).length || Object.values(state.keptIn || {}).some(Boolean);
      if (played || !same || none) best.under = callsWords(state);
      if (none) best.called = `As called the answer was ${state.byId[called.id].label} on the ${ROUTES[called.route] ? ROUTES[called.route].name.toLowerCase() : "route"}, worth ${playText(was)}.`;
      else if (was > now) best.called = same ? `As called it was worth ${playText(was)}.` : `As called the answer was ${state.byId[called.id].label} on the ${ROUTES[called.route] ? ROUTES[called.route].name.toLowerCase() : "route"}, worth ${playText(was)}.`;
      else if (was < now) best.called = `As called the answer was worth ${playText(was)}.`;
    }
    if (none) {
      best.none = true;
      if (best.under === undefined) best.under = callsWords(state);
    }
    // The calls before the snap are part of the answer.
    if (kc) best.calls = callsText(kc, state.centerCalls);
  } else if (none) {
    // A key made at the line that found no throw to study: no answer, and no man to name.
    const called = calledAnswer(state, an);
    best = { id: null, none: true, simulated: true, under: callsWords(state) };
    if (called) best.called = `As called the answer was ${state.byId[called.id].label} on the ${ROUTES[called.route] ? ROUTES[called.route].name.toLowerCase() : "route"}, worth ${playText(readWorth(state, called).value)}.`;
  } else if (ti && ti.readSnapshot && ti.readSnapshot.length && !ti.throwaway) {
    // No answer key for a changed play: the read is the man who was most open.
    const top = ti.readSnapshot.filter((x) => x.readNum).reduce((m, x) => (x.open > m.open ? x : m), { open: -1 });
    const p = top.id ? state.byId[top.id] : null;
    best = p ? { id: p.id, label: p.label, route: p.route ? p.route.name : p.routeKey, openest: true } : null;
  } else {
    const bestRoles = concept.best[family] || [];
    const bestPlayer = bestRoles.map((role) => state.byRole[role]).find((p) => p && p.routeKey !== "block");
    best = bestPlayer ? { id: bestPlayer.id, label: bestPlayer.label, route: bestPlayer.route ? bestPlayer.route.name : bestPlayer.routeKey } : null;
  }
  const oracleRead = an && ti ? an.reads.find((r) => r.id === ti.targetId) : null;
  const done = (label, extra = {}) => finish(playGrade(state, checks, { an, oracleRead, none, keyed, ...extra }), label, notes, checks, best, state, gradedAsRead, none ? 0 : an && an.reads.length ? readWorth(state, an.reads[0]).value : null);

  // Pre-snap: did they get to the right play?
  // The tape says what the code meant; at the line he only said the word.
  if (state.audibled && state.audibleCode) notes.push(`"${state.audibleCode}" was the check to ${concept.name}.`);
  // (On a keyed snap a good check pays through the better answer it buys: the
  // key was made under it.)
  if ((state.killed || state.audibled) && !an && r.kind !== "int" && r.kind !== "sack") {
    const fits = (c) => (c.beats || "").toLowerCase().includes(FAMILY_NAMES[family].toLowerCase()) || ((c.beats || "").toLowerCase().includes("man") && (family === "C0" || family === "C1"));
    if (fits(concept)) {
      checks.presnap = 1;
      notes.push(`${state.audibled ? "Audible" : "Kill call"} paid off: ${concept.name} beats ${FAMILY_NAMES[family]}.`);
    }
  }

  if (state.protectionReview) {
    const call = kc && an ? keyCallPoints(state, kc, best, protectionNotes(state, notes), notes) : protectionNotes(state, notes);
    if (call) checks.presnap = call;
  }

  if (state.drop.boot && state.containId) notes.push(`The end stayed home on the boot. When contain is waiting, ${feetAreHis(state) ? "set your feet early or " : ""}throw the flat before he closes.`);
  if (state.recallClean) notes.push("Relayed the call word for word.");
  if (state.busted) notes.push(`Busted assignment: ${state.byId[state.busted].label} ran the wrong route (${state.bustWhy || "the call didn't get through"}).`);
  if (state.headsetCut) notes.push("The radio cut out at 15: no protection call, no kill.");
  if (state.maxProtect) {
    const call = COVERAGES[state.coverageKey];
    if (call.pressure) notes.push("Max protect against a real blitz: everyone picked up.");
    else if (call.fake && !(kc && kc.protection === "max")) notes.push("Max protect against a sim pressure: they dropped out and you had two fewer receivers.");
  }

  // The read at the mesh or the meshless option: right or wrong.
  let optionRead = null;
  if (state.drop.rpo && !state.drop.run) {
    const conflict = state.conflictId ? state.byId[state.conflictId] : null;
    const who = conflict ? `the ${conflict.label}` : "the conflict defender";
    const threw = !!ti && !ti.throwaway;
    const Who = who.charAt(0).toUpperCase() + who.slice(1);
    // The shovel option reads the end: chasing the back, or sitting.
    const shovel = !!state.drop.shovel;
    if (state.rpoBite && threw) {
      optionRead = "right";
      // (The key says which throw: with the ball to another man, the note keeps to the pull, which was right.)
      const toAnswer = !none && (!(an && an.reads.length) || an.reads[0].id === ti.targetId);
      notes.push(shovel ? `${none ? `${Who} chased the back` : `Right read on the shovel: ${who} chased the back`}, so you flipped it inside him.` : toAnswer ? `Right read on the RPO: ${who} stepped up for the run, so you threw behind him.` : `Right to throw on the RPO: ${who} stepped up for the run.`);
    } else if (!state.rpoBite && state.rpoGave) {
      optionRead = "right";
      notes.push(shovel ? `Right read on the shovel: ${who} sat, so you gave it.` : `Right read on the RPO: ${who} dropped, so you gave it.`);
    } else if (state.rpoBite && state.rpoGave) {
      optionRead = "wrong";
      notes.push(shovel ? `${Who} chased the back. The shovel was open inside him.` : `${Who} triggered on the run. The glance was open behind him.`);
    } else if (!state.rpoBite && threw) {
      optionRead = "wrong";
      // (A key with an answer says where the ball goes, and the tape names it: the card doesn't advise the give against it.)
      if (!(an && an.reads.length && !none)) notes.push(shovel ? `${Who} sat waiting for the shovel. Give it when he does.` : `${Who} dropped into the throw. Give the ball when he sits.`);
    }
  }
  if (state.drop.option) {
    const end = state.conflictId ? state.byId[state.conflictId] : null;
    optionRead = (state.endCrash && state.optionKeep) || (!state.endCrash && !state.optionKeep) ? "right" : "wrong";
    notes.push(
      state.endCrash
        ? state.optionKeep
          ? `Right read: the ${end ? end.label : "end"} crashed, so you pulled it.${state.scrapeId ? " The scrape linebacker filled for him, though." : ""}`
          : `The ${end ? end.label : "end"} crashed down on the back. Pull it when he does.`
        : state.optionKeep
          ? `The ${end ? end.label : "end"} sat wide waiting for you. Give it when he slow-plays.`
          : `Right read: the ${end ? end.label : "end"} sat, so you gave it.`
    );
    if (r.kind === "scramble") {
      notes.unshift(r.td ? "QB keep for a touchdown!" : `QB keep for ${Math.round(r.yards)}.`);
      return done(r.td ? "Touchdown" : "Keep", { kind: "keep", optionRead });
    }
  }
  if (r.kind === "run") {
    notes.unshift(r.note);
    // A give that is the right read: the run's roll can't cost the grade.
    if (optionRead === "right" && state.run) {
      notes.splice(1, 0, "Right read. Graded as the read, not the roll.");
      gradedAsRead = { result: { kind: r.kind, why: null, yards: r.yards } };
    }
    const box = state.box;
    if (box) notes.push(`${box.inBox} in the box against ${box.blockers} blockers.`);
    return done(r.td ? "Touchdown" : "Handoff", { kind: optionRead ? "give" : "handoff", optionRead });
  }
  // The only flag in the game: the QB let the play clock run out.
  if (r.kind === "delay") {
    notes.unshift(r.note);
    return done("Flag", { kind: "delay" });
  }
  if (r.kind === "sack") {
    notes.unshift(sackNote(state));
    if (state.setup.scramble) notes.push(pocketNote(state));
    if (state.hotFree && !ti) notes.push("A rusher came free: that one is yours. Throw hot to the flame route.");
    if (state.down === 3) notes.push("Live for the next down: on 3rd down a throwaway keeps field-goal range; a sack can lose it.");
    return done(r.fumble ? "Strip sack" : "Sack", { kind: "sack" });
  }

  const offSchedule = state.setup.scramble && state.scramble && !state.optionKeep;
  if (r.kind === "scramble") {
    notes.unshift(r.td ? "Scrambled in for the touchdown." : r.yards >= state.togo ? "Scrambled for the first down." : `Scramble for ${r.yards.toFixed(0)}.`);
    if (offSchedule) notes.push(scrambleNote(state));
    return done("Scramble", { kind: "scramble", offSchedule });
  }
  if (ti && ti.throwaway) {
    notes.unshift(state.pressure.level === "clean" ? "Threw it away with time. Was there really nothing?" : "Smart throwaway. Live for the next down.");
    return done("Throwaway", { kind: "away" });
  }

  // A throw. Timing: on the beat, or early (anticipation), is on time.
  if (offSchedule && ti) {
    // Out of the pocket there is no beat to be on: the play is off schedule.
    checks.timing = "on";
    notes.push(scrambleNote(state));
  } else if (ti && oracleRead) {
    // Where the press falls on the read's ladder (beatVerdict).
    const v = beatVerdict(state, oracleRead, ti.commandT ?? ti.t, SOUND_SHARE * an.reads[0].value, laterMoment(state, oracleRead, an.reads[0]));
    checks.verdict = v.verdict;
    checks.timing = v.timing;
    // How often the key's own throws to him at this moment are caught (the film room's word for the man thrown to).
    checks.thrownCatch = thrownCatch(state, oracleRead, v);
    if (v.verdict === "late") {
      checks.lateBy = v.lateBy;
      notes.push(`Late: his moment was ${oracleRead.idealT.toFixed(2)} s and you pressed throw at ${(ti.commandT ?? ti.t).toFixed(2)} s.`);
    } else if (v.verdict === "anticipation") notes.push("Anticipation: the ball was out before he broke. That's throwing a guy open.");
    else if (v.verdict === "early" && !creditedRead(oracleRead)) notes.push(`Early: his moment was ${oracleRead.idealT.toFixed(2)} s.`);
  } else if (ti) {
    const w = state.knobs.rhythmWidth;
    const d = ti.beatDelta;
    const lateBy = ti.t - state.lastBeat;
    if (d < -w && ti.t < state.beats[0] - w) {
      checks.timing = "early";
      notes.push("Threw before the top of the drop. Fast is good; off-platform costs accuracy.");
    } else if (Math.abs(d) <= w || (d < 0 && ti.t <= state.lastBeat) || lateBy <= w) checks.timing = "on";
    else {
      checks.timing = "late";
      checks.lateBy = lateBy - w;
      if (checks.lateBy > LATE) notes.push(`Late: released at ${ti.t.toFixed(2)} s, ${lateBy.toFixed(2)} s after the last beat. Let your feet tell you when.`);
    }
  }

  // Decision: the read he chose against the key's answer.
  if (ti && ti.readSnapshot) {
    const snap = ti.readSnapshot;
    const tgt = snap.find((s) => s.id === ti.targetId);
    const top = snap.reduce((m, s) => (s.open > m.open ? s : m), { open: 0 });
    const tOpen = tgt ? tgt.open : 0;
    // What the field at the release says of the man he threw to, key or no key.
    checks.picture = tOpen >= top.open && tOpen >= 0.45 ? "right" : tOpen >= Math.min(0.45, top.open) || top.open - tOpen <= 0.35 ? "sound" : "worse";
    if (oracleRead) {
      checks.decision = { B: "right", A: "sound", C: "worse", T: "trap" }[oracleRead.grade];
      if (oracleRead.grade === "T") notes.push("That was the trap: he looked open, but a defender was sitting in his lane.");
    } else if ((best && ti.targetId === best.id) || (tOpen >= top.open && tOpen >= 0.45)) checks.decision = "right";
    else checks.decision = tOpen >= Math.min(0.45, top.open) || top.open - tOpen <= 0.35 ? "sound" : "worse";
    // Only the key's answer is the right read. The best of what was left on a
    // key with no answer isn't one (and isn't a worse read either), and a man
    // the key in force didn't study is no better than sound.
    if (none && oracleRead && oracleRead === an.reads[0] && checks.decision !== "trap") checks.decision = "sound";
    else if (keyed && !oracleRead && checks.decision === "right") checks.decision = "sound";
    // Against pressure, the designated hot throw is always a sound decision.
    const hotVsPressure = ti.targetId === state.hotId && (COVERAGES[state.coverageKey].pressure || (state.protection && state.protection.free.length));
    // (With a key the key decides: a hot throw it found clearly worse isn't praised.)
    if (hotVsPressure && !(oracleRead && (oracleRead.grade === "C" || oracleRead.grade === "T"))) {
      if (checks.decision === "worse" || checks.decision === "trap") checks.decision = "sound";
      notes.push("Hot throw against pressure: that's where the ball goes when they bring one more than you can block.");
    }
    if (checks.decision === "worse" && tgt && top.id !== tgt.id && top.open - tOpen > 0.35 && !(an && an.reads.length)) notes.push(`${state.byId[top.id].label} was the open man at release.`);
  }
  // With a key, its answer decides; the mesh read only grades an unkeyed throw.
  if (optionRead === "wrong" && !oracleRead) checks.decision = checks.decision === "trap" ? "trap" : "worse";

  // Playbook signatures.
  const bk = state.book;
  if (bk && ti) {
    // One verdict on timing a card: when the read's own beat note speaks (a beat early or late, the step, anticipation), this line stays off.
    if (bk.mechanics.includes("timingPurity") && checks.timing === "on" && (!checks.verdict || checks.verdict === "on") && Math.abs(ti.beatDelta ?? 9) <= state.knobs.rhythmWidth) notes.push("Rhythm: on the beat, the way this offense is built.");
    // The note is all this mechanic adds: the answer key decides which read is right, and no playbook credit sits on
    // top of it. It is for the dagger as the answer. Beside a card that names another man as the answer (the dagger a
    // sound read, or a throw the key didn't study), it would praise a "better answer" that wasn't.
    if (bk.mechanics.includes("betterAnswer") && state.concept === "daggerStick" && state.byRole.b1 && ti.targetId === state.byRole.b1.id && checks.decision === "right" && (!best || best.id === ti.targetId)) {
      notes.push("Better answer: you reset past the stick to the dagger behind it.");
    }
  }

  // (He picks the man, not the aim point or the ball: no advice he can't follow.)
  if (state.ball && state.ball.windDrift > 1.5) notes.push(`The wind moved it ${state.ball.windDrift.toFixed(1)} yards.`);

  // Accuracy: a miss is his only when his own error (pressure he could have
  // fixed, feet, eyes) moved it. Keyed throws ignore it (throwGrade).
  const onTime = onTimeAnswer(state, an, ti);
  const own = ownError(state);
  const missed = (r.kind === "incomplete" && MISSES.has(r.why)) || (r.kind === "int" && state.catchInfo && state.catchInfo.kind === "int" && own);
  checks.accuracy = missed && own ? "miss" : "on";

  if (r.kind === "int") {
    notes.unshift(intNote(state));
    return done("Pick", { kind: "throw", onTime, optionRead, offSchedule });
  }
  if (r.kind === "complete") {
    const y = r.yards;
    if (!r.td && y < state.togo && state.down >= 3 && !onTime) notes.push(`Short of the sticks on ${state.down === 3 ? "3rd" : "4th"} down. Throw it past the line to gain.`);
    if (r.td) notes.unshift("Touchdown!");
    else if (y >= state.togo) notes.unshift(`Moves the chains: +${y.toFixed(0)}.`);
    else if (state.down <= 2 && y >= successYards(state)) notes.unshift(`On schedule: +${y.toFixed(0)} on ${state.down === 1 ? "1st" : "2nd"} and ${Math.round(state.togo)}.`);
    else notes.unshift(`Gain of ${y.toFixed(0)}.`);
    return done(null, { kind: "throw", onTime, optionRead, offSchedule });
  }
  // Not completed. The right read on time keeps its grade; the card says so.
  if (onTime && checks.verdict === "step") notes.unshift(`${READ_RESULT[r.why] || "Incomplete"}.`);
  else if (onTime) {
    notes.unshift(`${none ? "The best of what was left" : "Right read"}, on time. ${READ_RESULT[r.why] || "Incomplete"}. Graded as the read.`);
    gradedAsRead = { result: { kind: r.kind, why: r.why || null, yards: r.yards } };
  }
  const g = done(null, { kind: "throw", onTime, optionRead, offSchedule });
  // (Once the grade is known: a throw the card marks down isn't absolved by what the receiver did with it.)
  if (!onTime) notes.unshift(incNote(r, state, g.play < 0, none));
  return g;
}

// A keyed read's worth is earned in its window (LEAD before the key's moment
// to the end of the rhythm window after it), or at its other beat when that
// beat is sound. At a beat the key studied the grade is what the key knows
// about that beat, for the answer and a sound read alike. Where a press
// falls, earliest to latest:
//   "early"           more than LEAD before the read's earliest studied
//                     beat: graded as the throw it was (earlyThrow), never
//                     better than 0 nor than that beat's own grade
//   "earlyBeat"       at an earlier beat the key found unsound (beatMinus)
//   "earlyBeatSound"  at an earlier beat that was sound: the read's worth
//   "step"            between an unsound earlier beat and the point where the
//                     throw is sound (soundLead): 0, no praise and no blame
//   "anticipation"    the lead of the window, sound: the read's worth
//   "on"              on the beat
//   "lateBeat"        at a later beat the key found unsound (beatMinus)
//   "lateBeatSound"   at a later beat that was sound: the read's worth
//   "lateGone"        past the window, up to the moment the key studied
//                     there for the grade only (`gone`, laterMoment) when
//                     that moment is unsound: the throw has gone (beatMinus)
//   "late"            past the window (lateBy past its end): the read's
//                     worth for LATE, then late (throwGrade). The later
//                     moment, when it is sound, changes nothing here
// `timing` is the plain word for it (on, early, late). `need` is the value a
// beat has to reach to be sound: SOUND_SHARE of the answer's.
const LEAD = 0.4;
const ANTICIPATION = 0.12;
function beatVerdict(state, rd, t, need, gone = null) {
  const w = state.knobs.rhythmWidth;
  const d = t - rd.idealT;
  const o = rd.other || null;
  const sound = !!o && soundBeat(rd, need);
  if (d > w) {
    if (o && o.t > rd.idealT && t - o.t <= w) return { verdict: sound ? "lateBeatSound" : "lateBeat", timing: sound ? "on" : "late", lateBy: 0 };
    if (gone && !soundAt(gone, need) && t - gone.t <= w) return { verdict: "lateGone", timing: "late", lateBy: 0 };
    return { verdict: "late", timing: "late", lateBy: d - w };
  }
  if (d >= -LEAD) {
    if (o && o.t < rd.idealT && !sound && d < soundLead(rd, w, need)) return { verdict: "step", timing: "early" };
    return { verdict: d < -ANTICIPATION ? "anticipation" : "on", timing: "on" };
  }
  if (o && o.t < rd.idealT && t - o.t >= -LEAD) return sound ? { verdict: "earlyBeatSound", timing: "on" } : { verdict: "earlyBeat", timing: "early" };
  return { verdict: "early", timing: "early" };
}

// A read's other beat is sound when a throw there is worth SOUND_SHARE of the
// answer's value and is picked under SOUND_INT: the cutoffs any other read is
// held to (oracle.js grades). Unsound, it is -0.5, and a danger play when
// the key's throws there are picked DANGER_INT or more.
const SOUND_SHARE = 0.62;
const SOUND_INT = 0.3;
const DANGER_INT = 0.4;
const WORSE_INT = 0.6;
const soundAt = (o, need) => o.value >= need && o.int < SOUND_INT;
const soundBeat = (rd, need) => soundAt(rd.other, need);
// A read with no later beat of its own keeps its worth for LATE past its
// window, and nothing in the key says whether the throw is still there. So
// the key studies one more moment, a hitch after the read's, for the grade
// only (`rd.later`: never an answer, never a beat to be praised on). Unsound
// there, the throw has gone and takes that moment's minus from the window's
// end; sound, nothing changes. Which reads it counts for is
// knobs.laterStudy: "plus" (the default: a read worth a plus; a read worth 0
// keeps its 0 a hair late), "all" or "none".
function laterMoment(state, rd, answer) {
  const which = state.knobs.laterStudy ?? "plus";
  const o = rd.later;
  if (!o || which === "none" || !creditedRead(rd) || (rd.other && rd.other.t > rd.idealT)) return null;
  if (which === "plus" && Math.min(readWorth(state, rd).value, readWorth(state, answer).value) <= 0) return null;
  return o;
}
// The later beat a late throw is judged at: the read's other beat when that
// is the later one, else the moment studied for the grade only.
const laterBeat = (rd) => (rd.other && rd.other.t > rd.idealT ? rd.other : rd.later);
const beatMinus = (o) => (o.int >= WORSE_INT ? -1.5 : o.int >= DANGER_INT ? -1 : -0.5);
// The unsound earlier beat of a read, if it has one.
const unsoundBefore = (rd, need) => (rd.other && rd.other.t < rd.idealT && !soundBeat(rd, need) ? rd.other : null);

// Between an unsound earlier beat and the read's moment the key has studied
// nothing, so the throw's value and pick chance are taken on a straight line
// between the two. It is sound from where that line reaches `need` with a
// pick chance under SOUND_INT: returned as seconds before the read's moment
// (negative). Never later than the start of the read's own rhythm window,
// and never less than STEP_MIN after the lead begins, so there is always a
// step between the minus and the plus.
const STEP_MIN = 0.05;
function soundLead(rd, w, need) {
  const o = rd.other;
  const gap = rd.idealT - o.t;
  const byValue = o.value >= need ? 0 : rd.value > o.value ? (need - o.value) / (rd.value - o.value) : 1;
  const byPicks = o.int < SOUND_INT ? 0 : o.int > rd.int && rd.int < SOUND_INT ? (o.int - SOUND_INT) / (o.int - rd.int) : 1;
  const f = clamp(Math.max(byValue, byPicks), 0, 1);
  return Math.min(-w, Math.max(-gap * (1 - f), -LEAD + STEP_MIN));
}

// When a read's window starts: where a throw to him first earns his worth.
function windowStart(rd, w, need) {
  const o = rd.other;
  if (!o || o.t > rd.idealT) return rd.idealT - LEAD;
  return soundBeat(rd, need) ? o.t - LEAD : rd.idealT + soundLead(rd, w, need);
}

// Reads whose plus comes from the key's study at their moment: the answer
// and a sound read.
const creditedRead = (rd) => rd.grade === "B" || rd.grade === "A";

// Released this long past the window's end, the throw is late enough to
// grade down. Inside it, a hair late is still the expected play.
const LATE = 0.3;
const LATE_DANGER = 0.8;

// Incompletions that are the thrower's miss, not the receiver's or the defender's.
const MISSES = new Set(["off target", "overthrown", "uncatchable", "out of bounds"]);

// Air yards that make a throw a big-time throw, and a bigger one.
const DEEP = 18;
// A deep ball needs this much room to count: closer, it's thrown into the defender.
const OPEN_DEEP = 0.6;
const VERY_DEEP = 30;

// A window this narrow (yards from the nearest defender to where the ball was
// put, but not closer than OPEN_DEEP, which is thrown into him), or a throw
// made under pressure (unkeyed throws only), earns half a point more when it's
// thrown on time and accurately at least this far downfield.
const NARROW = 1.3;
const NARROW_AIR = 8;

// The play grade, from -2 to +2 in half points, with the reason for it.
// Returns { value, why, kind } (value null on a called handoff).
function playGrade(state, checks, ctx) {
  const r = state.result;
  const ti = state.throwInfo;
  const out = (value, why) => ({ value: value === null ? null : clamp(Math.round(value * 2) / 2, -2, 2), why, kind: ctx.kind });
  const presnapPlus = checks.presnap > 0 ? 0.5 : 0;
  const lift = (v, why) => (presnapPlus && v >= 0 && v < 2 ? out(v + presnapPlus, `${why} And the call at the line beat the look.`) : out(v, why));
  switch (ctx.kind) {
    case "handoff":
      return out(null, "A called run: nothing of the quarterback's to grade.");
    case "delay":
      return out(-0.5, "Delay of game: the clock is his.");
    case "give":
    case "keep": {
      if (ctx.optionRead === "wrong") return out(-0.5, "The wrong read at the mesh.");
      if (ctx.kind === "keep" && r.yards >= state.togo) return lift(0.5, `The right read, and he kept it for the ${r.td ? "touchdown" : "first down"}.`);
      return lift(0, "The right read at the mesh: the expected play.");
    }
    case "sack":
      return sackGrade(state, checks, ctx);
    case "scramble": {
      const left = ctx.offSchedule && !leftUnderPressure(state);
      const gain = r.td && r.yards >= 10 ? 1 : r.yards >= state.togo ? 0.5 : 0;
      // (A score says it scored: under 10 yards it is worth what a first down is, and it is still a touchdown.)
      const what = gain >= 1 ? "Made a play with his legs: a touchdown run." : gain ? `Made a play with his legs: the ${r.td ? "touchdown" : "first down"}.` : "A scramble: the expected play.";
      if (passedUp(state, ctx.an)) return afterTheAnswer(state, ctx, out, gain, what);
      if (left) return capped(state, ctx, out, gain - 0.5, `Left a clean pocket with the play still on.${gain ? ` ${what}` : ""}`);
      return capped(state, ctx, out, gain, what);
    }
    case "away": {
      const answer = !ctx.none && ctx.an && ctx.an.reads[0];
      // (With no good answer there was nothing to hold it past: throwing it away is the expected play.)
      if (ctx.none) return out(0, `${noAnswerWords(state)}: throwing it away is the expected play.`);
      if (passedUp(state, ctx.an)) return afterTheAnswer(state, ctx, out, 0, "Then threw it away.");
      if (ti.pressure === "clean" && answer && answer.value >= 0.25) return out(-0.5, `Threw it away from a clean pocket. ${state.byId[answer.id].label} was the answer.`);
      return out(0, "Threw it away under pressure: the expected play.");
    }
    default:
      if (ctx.offSchedule && ctx.an && ctx.an.reads.length) {
        // On the move: what the throw is worth as an unkeyed throw, then the hold and the cap.
        const t = unkeyedThrow(state, checks, ctx, out, out);
        if (passedUp(state, ctx.an)) return afterTheAnswer(state, ctx, out, t.value, t.why);
        return capped(state, ctx, out, t.value, t.why);
      }
      return throwGrade(state, checks, ctx, out, lift);
  }
}

// A read thrown at a beat the key studied and found unsound: -0.5, or a
// danger play when the key's throws there are picked DANGER_INT or more, and
// the card says which way he missed and who was there. The read is graded,
// not the catch: caught anyway, the grade stands and the note says he got
// away with it.
const ROLE_WORDS = { MIKE: "the Mike", WILL: "the Will", SAM: "the Sam", NB: "the nickel", DIME: "the dime", LCB: "the corner", RCB: "the corner", FS: "the safety", SS: "the safety" };
// Why one throw is the better of two, in the key's own numbers: the ones the
// card's "Every throw" table shows for each man at his moment (how often it
// is caught, how often it is a success), rounded as the table rounds them,
// so the line and the table can't disagree. The column with the wider gap is
// the telling one. Where neither rate favors the better throw, the yards a
// throw gains do (the table's Yards column, in whole yards), when the two are
// YARDS_APART or more apart: a deep answer caught no more often than the
// checkdown is the answer for what it gains. Null when nothing separates them.
const YARDS_APART = 2;
function telling(better, worse) {
  let best = null;
  for (const [word, of] of [["caught", (x) => x.comp], ["a success", (x) => x.succ ?? x.conv]]) {
    const [a, b] = [of(better), of(worse)];
    if (typeof a !== "number" || typeof b !== "number") continue;
    const gap = Math.round(a * 100) - Math.round(b * 100);
    if (gap > 0 && (!best || gap > best.gap)) best = { word, a, b, gap };
  }
  if (best || typeof better.ypa !== "number" || typeof worse.ypa !== "number") return best;
  const [a, b] = [Math.round(better.ypa), Math.round(worse.ypa)];
  return a - b >= YARDS_APART ? { yards: true, a, b } : null;
}
const routeWord = (state, rd) => {
  const name = (ROUTES[rd.route] ? ROUTES[rd.route].name : state.byId[rd.id].route ? state.byId[rd.id].route.name : "route").toLowerCase();
  return name === "corner" ? "corner route" : name;
};
// A clearly worse read, with what made it so: a caught ball marked down is
// told how that throw fares, not only who the answer was.
function betterRead(state, answer, rd) {
  const who = state.byId[answer.id].label;
  if (rd.int >= SOUND_INT) return `${who} was the better read: the ${routeWord(state, rd)} is picked ${pct(rd.int)} of the time.`;
  const t = telling(answer, rd);
  if (t) return `${who} was the better read: ${t.yards ? `${t.a} yards a throw, against ${t.b}` : `${t.word} ${pct(t.a)} of the time, against ${pct(t.b)}`} for the ${routeWord(state, rd)}.`;
  // Level on the catch, the success and the yards: what is left is how often it is picked.
  if (Math.round(rd.int * 100) > Math.round((answer.int || 0) * 100)) return `${who} was the better read: the ${routeWord(state, rd)} is picked ${pct(rd.int)} of the time.`;
  return `${who} was the better read.`;
}

function unsoundBeat(state, rd, way, isAnswer) {
  const o = way === "late" ? laterBeat(rd) : rd.other;
  const caught = state.result.kind === "complete";
  const g = beatMinus(o);
  // (Beside a tape that names the answer, a throw to another man names him.)
  const head = `${way === "early" ? "Early" : "Late"}${isAnswer ? "" : ` to ${state.byId[rd.id].label}`}`;
  if (g <= -1) return [g, `${head}: ${pct(o.int)} of throws on that beat are picked.${caught ? " He got away with it." : ""} A danger play.`];
  const snap = state.throwInfo && state.throwInfo.readSnapshot ? state.throwInfo.readSnapshot.find((x) => x.id === rd.id) : null;
  const d = snap && snap.contest ? state.defense.find((x) => x.id === snap.contest) : null;
  const who = d ? ROLE_WORDS[d.role] || "the defender" : "the coverage";
  if (caught) {
    // Caught and still marked down: how a throw on that beat fares beside the read's own moment, where the key has it.
    const t = telling(rd, o);
    const fares = !t ? "" : t.yards ? ` A throw there gains ${t.b} yards, against ${t.a} on his beat.` : ` A throw there is ${t.word} ${pct(t.b)} of the time, against ${pct(t.a)} on his beat.`;
    return [g, way === "early" ? `${head}: he hadn't cleared ${who} yet.${fares} He got away with it; wait a beat.` : `${head}: by then ${who} was closing on him.${fares} He got away with it; throw it on the beat.`];
  }
  return [g, way === "early" ? `${head}: he hadn't cleared ${who}. Wait a beat.` : `${head}: by then ${who} had got to him. Throw it on the beat.`];
}
// At a sound other beat the read is worth what it is on its own.
const beatWords = (v) => (v === "earlyBeatSound" ? "A beat early, and it was there too. " : v === "lateBeatSound" ? "A beat late, and it was there too. " : "");

// Thrown before anything the key studied (more than LEAD before the read's
// earliest beat): graded as the throw it was, the way a throw with no key is
// (the field at the release, his own miss, a ball a defender got to). Never
// above 0, and never above what the key knows of that earliest beat: ahead
// of an unsound beat it is that beat's minus at best, and a danger play when
// it is picked or a defender got to it.
function earlyThrow(state, checks, ctx, out, rd, need, isAnswer) {
  const when = `Thrown${isAnswer ? "" : ` to ${state.byId[rd.id].label}`} before he was on time (from ${windowStart(rd, state.knobs.rhythmWidth, need).toFixed(2)} s)`;
  // Who the field had open then, for a throw graded as a worse read.
  const snap = (state.throwInfo && state.throwInfo.readSnapshot) || [];
  const top = snap.reduce((m, x) => (x.open > m.open ? x : m), { open: 0 });
  const openThen = top.id && top.id !== rd.id && state.byId[top.id] ? state.byId[top.id].label : null;
  const t = unkeyedThrow(state, { ...checks, decision: checks.picture || "sound", timing: "early", lateBy: 0 }, { ...ctx, onTime: null, openThen }, out, out);
  const before = unsoundBefore(rd, need);
  const cap = before ? beatMinus(before) : 0;
  if (t.value < 0 && t.value <= cap) return out(t.value, `${when}. ${t.why}`);
  // Ahead of an unsound beat the throw has a fault of its own, so a ball a
  // defender got to is a danger play there, as it is on any faulted throw.
  const r = state.result;
  if (cap < 0 && r.kind === "incomplete" && (r.why === "broken up" || r.why === "tipped")) return out(Math.min(cap, -1), `${when}. His first beat was too early as well, and a defender got to it. A danger play.`);
  if (cap <= -1) return out(cap, `${when}. His first beat was too early as well: ${pct(before.int)} of throws there are picked. A danger play.`);
  // (This far ahead "wait a beat" would land him on the unsound beat: say where the throw is.)
  if (cap < 0) return out(cap, `${when}. His first beat was too early as well: the throw is a beat later, at ${rd.idealT.toFixed(2)} s.`);
  return out(0, `${when}: the expected play.`);
}

// The step between an unsound earlier beat and the sound part of the window.
const STEP_WHY = "Between the beats, a shade before he came clear: the expected play.";
const SOUND_STEP_WHY = "A sound read, between the beats, a shade before he came clear: the expected play.";

function throwGrade(state, checks, ctx, out, lift) {
  const rd = ctx.oracleRead;
  if (!rd && ctx.keyed && !ctx.offSchedule) return unstudied(state, checks, ctx, out);
  if (!rd || ctx.offSchedule) return unkeyedThrow(state, checks, ctx, out, lift);
  // A keyed read is graded from what the key knows about it at its moment,
  // never from the dice: the answer is worth what its throw is worth, and no
  // other read is worth more. He controls the decision and the timing, not
  // the ball, so where it lands never moves the grade: only a late release
  // or a missed call at the line does.
  const answer = ctx.an.reads[0];
  const isAnswer = rd.id === answer.id;
  const top = isAnswer ? thrownWorth(state, rd) : readWorth(state, answer);
  const v = checks.verdict;
  // The answer and a sound read climb one ladder (beatVerdict): the throw it
  // was before anything the key studied, what the key knows at a beat it
  // found unsound, the step, then the read's worth.
  const credited = creditedRead(rd);
  if (credited && v === "early") return earlyThrow(state, checks, ctx, out, rd, SOUND_SHARE * answer.value, isAnswer);
  let g;
  let why;
  if (credited && (v === "earlyBeat" || v === "lateBeat" || v === "lateGone")) {
    [g, why] = unsoundBeat(state, rd, v === "earlyBeat" ? "early" : "late", isAnswer);
    // (The card says a defender had him: the film room doesn't call him open.)
    checks.beatMinus = true;
  }
  else if (credited && v === "step") [g, why] = [0, isAnswer ? STEP_WHY : SOUND_STEP_WHY];
  else if (isAnswer) [g, why] = [top.value, `${beatWords(v)}${top.why}`];
  else if (rd.int >= 0.6) [g, why] = [-1.5, `${pct(rd.int)} of these throws are picked. A danger play.`];
  else if (rd.int >= 0.4) [g, why] = [-1, `${pct(rd.int)} of these throws are picked. A danger play.`];
  else if (rd.grade === "C") [g, why] = [-0.5, betterRead(state, answer, rd)];
  else {
    const own = thrownWorth(state, rd);
    [g, why] = own.value > top.value ? [top.value, `${beatWords(v)}A sound read, worth no more than the answer's ${signed(top.value)}.`] : [own.value, `${beatWords(v)}A sound read. ${own.why}`];
  }
  // On a key with no answer nothing is a plus: the best of what was left,
  // thrown on time, is the expected play. A minus stays a minus.
  if (ctx.none && g > 0) [g, why] = [0, isAnswer ? `${noAnswerWords(state)}. ${state.byId[rd.id].label} was the best of what was left: the expected play.` : `${noAnswerWords(state)}: the expected play.`];
  const wrong = [];
  if (checks.timing === "late" && checks.lateBy > LATE) wrong.push(["late", checks.lateBy > LATE_DANGER ? 1 : 0.5]);
  // A call the key needs is part of the answer, missed even if the pocket held.
  if (checks.presnap < 0 && (ctx.an.calls || state.pressure.level !== "clean" || state.throwInfo.hit)) wrong.push(["missed the call at the line", 0.5]);
  if (wrong.length) {
    // Minor faults don't add up past -0.5; -1 and below is a danger play (the
    // key's pick chance, or a throw more than LATE_DANGER late).
    const sum = Math.min(g, 0) - wrong.reduce((s, [, d]) => s + d, 0);
    const danger = g <= -1 || (checks.timing === "late" && checks.lateBy > LATE_DANGER);
    const v = danger ? sum : Math.max(-0.5, sum);
    const list = wrong.map(([w]) => w).join(", ");
    return out(v, `${list.charAt(0).toUpperCase()}${list.slice(1)}.${v <= -1 ? " A danger play." : ""}${g < 0 ? ` ${why}` : ""}`);
  }
  // The key's calls at the line are part of its answer: made, they earn
  // nothing extra (missed, they cost above).
  return out(g, why);
}

// With a key in force, a throw to a man it didn't study (he isn't among its
// reads): graded as the throw it was, the way a throw with no key is (the
// field at the release, his own miss, a ball a defender got to), and never
// above 0. The ladder's rule for a throw before anything the key studied
// (earlyThrow), for every man it didn't study.
function unstudied(state, checks, ctx, out) {
  const t = unkeyedThrow(state, checks, ctx, out, out);
  if (t.value < 0) return t;
  if (ctx.none) return out(0, `${noAnswerWords(state)}: the expected play.`);
  const p = state.byId[state.throwInfo.targetId];
  return out(0, `The answer key studied no throw to ${p ? p.label : "him"}: the expected play.`);
}

// What a keyed read is worth thrown at its moment, from the key's own throw:
// how far it goes in the air and how narrow the window was where it came down.
export function readWorth(state, rd) {
  const air = Math.max(0, rd.air ?? 0);
  const room = rd.window ?? 9;
  const goal = state.los + air >= GOAL_OPP;
  const y = Math.round(air);
  let value = 0;
  let why = air >= 5 ? `${y} yards in the air, short of the sticks: the expected play.` : "Underneath: the expected play.";
  if (air >= VERY_DEEP && room >= OPEN_DEEP) [value, why] = [1.5, `A dime: ${y} yards in the air.`];
  else if (air >= DEEP && room >= OPEN_DEEP) [value, why] = [1, `A dime: ${y} yards in the air.`];
  else if ((air >= state.togo || goal) && air >= 5) [value, why] = [0.5, `Through the sticks in the air: ${y} yards.`];
  if (air >= NARROW_AIR && room <= NARROW && room >= OPEN_DEEP) {
    value += 0.5;
    why = `${why.replace(/[:,] (short of the sticks: )?the expected play\.$/, ".")} Into a ${room.toFixed(1)}-yard window.`;
  }
  return { value: Math.min(2, value), why };
}

// A key made under his calls at the line (engine.js keyUnderCalls: not the
// snap's own, which the Daily drew) that has no answer (engine.js answerRead,
// by the Daily's own tests: key-answer.js keyHasAnswer).
const noAnswer = (state) => keyFits(state) && !!state.keyUnderCalls && !answerRead(state);
// "No good answer after the kill", for the reason line and the box.
export function noAnswerWords(state) {
  const under = callsWords(state);
  return `No good answer${under ? ` ${under}` : ""}`;
}

// Snapped in jet motion: the set key's answer and its worth, when it was
// worth more than the in-motion key's.
// The snap's own answer, when the key in force was made under his calls at
// the line (`state.calledKey`: the snap's own key, kept by the game, with its
// in-motion key on it; the answer for the snap as he took it). Null when the
// key in force is the snap's own.
function calledAnswer(state, an) {
  const k = state.calledKey;
  if (!k || !state.keyUnderCalls) return null;
  const own = state.snapInMotion && k.inMotion && k.inMotion.reads.length ? k.inMotion : k;
  return own.reads.length ? own.reads[0] : null;
}
// His calls at the line that changed the play, as the answer box names them:
// "after the kill", "with max protect on", "after the audible, with H on a
// hot route". A hard count or a dummy call is named only when nothing else was
// called (they change the snap's dice, not the play).
function callsWords(state) {
  const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0]);
  const label = (id) => (state.byId[id] ? state.byId[id].label : "a man");
  const after = [];
  if (state.killed) after.push("the kill");
  if (state.audibled) after.push("the audible");
  const withs = [];
  const hot = Object.keys(state.hotRoutes || {});
  if (hot.length) withs.push(`${list(hot.map(label))} on ${hot.length > 1 ? "hot routes" : "a hot route"}`);
  const kept = Object.keys(state.keptIn || {}).filter((id) => state.keptIn[id]);
  if (state.maxProtect) withs.push("max protect on");
  else if (kept.length) withs.push(`${list(kept.map(label))} kept in`);
  if (!after.length && !withs.length) {
    if (state.hardCounts) after.push("the hard count");
    else if (state.dummies) after.push("the dummy call");
  }
  return [after.length ? `after ${list(after)}` : "", withs.length ? `with ${list(withs)}` : ""].filter(Boolean).join(", ");
}

// `state.calledKey`: the snap's own key, kept by the game when a key under his
// calls at the line is in (it has its in-motion key, if any, on it). A key
// under his calls counts only with an answer (engine.js answerRead); without
// one the snap's best possible is the snap as called.
function ceilingOf(state) {
  const an = state.analysis;
  const k = state.calledKey;
  // (A down keyed at the line with no key of its own, a replay, and no answer: nothing on it grades above the expected play.)
  if (noAnswer(state) && !k) return 0;
  if (!state.keyUnderCalls || !k) return an && an.reads.length ? Math.max(readWorth(state, an.reads[0]).value, waitedFor(state, an)?.value ?? -Infinity) : null;
  const under = answerRead(state);
  const waited = under && state.setKey && keyHasAnswer(state.setKey) ? waitedFor(state, an)?.value ?? -Infinity : -Infinity;
  const moved = state.snapInMotion && k.inMotion && k.inMotion.reads.length ? readWorth(state, k.inMotion.reads[0]).value : -Infinity;
  const called = k.reads.length ? readWorth(state, k.reads[0]).value : -Infinity;
  const best = Math.max(under ? readWorth(state, under).value : -Infinity, waited, called, moved);
  return best === -Infinity ? null : best;
}

function waitedFor(state, an) {
  const k = state.snapInMotion && an && an === state.analysis ? state.setKey : null;
  const rd = k && k.reads[0];
  if (!rd || !an.reads.length) return null;
  const value = readWorth(state, rd).value;
  return value > readWorth(state, an.reads[0]).value ? { rd, value } : null;
}

// A keyed read's worth, unless the snap he chose changed the route the key
// threw to (snapped during a jet motion, the seam becomes a flat): then the
// throw is worth what it was, from where he put it.
function thrownWorth(state, rd) {
  const r = state.byId[rd.id];
  if (!rd.route || !r || !r.route || r.route.key === rd.route) return readWorth(state, rd);
  const b = state.ball;
  const at = b && b.aim ? b.aim : null;
  if (!at) return readWorth(state, rd);
  return readWorth(state, { air: at.y - state.los, window: windowAt(state, state.catchInfo) });
}

const pct = (v) => `${Math.round(v * 100)}%`;
const signed = (v) => (v > 0 ? `+${v.toFixed(1)}` : v.toFixed(1));

// A throw with no key (the play was changed at the line, or he left the
// pocket): graded from the field at release and where he put it.
function unkeyedThrow(state, checks, ctx, out, lift) {
  const r = state.result;
  const ti = state.throwInfo;
  const late = checks.timing === "late" && checks.lateBy > LATE;
  const wrong = [];
  // Who the field had open, when the card names him: a sentence of its own,
  // so the faults listed after it are plainly the throw's.
  let lead = "";
  let g = 0;
  if (checks.decision === "trap") {
    g -= 1;
    wrong.push("threw into the trap");
  } else if (checks.decision === "worse") {
    g -= 0.5;
    if (ctx.optionRead !== "wrong" && ctx.openThen) lead = `${ctx.openThen} was the open man then`;
    else wrong.push(ctx.optionRead === "wrong" ? "the wrong read" : "a better read was there");
  }
  if (late) {
    g -= 0.5;
    wrong.push("late");
  }
  if (checks.accuracy === "miss") {
    g -= 0.5;
    wrong.push("off the mark");
  }
  if (checks.presnap < 0 && (state.pressure.level !== "clean" || ti.hit)) {
    g -= 0.5;
    wrong.push("missed the call at the line");
  }
  const said = (xs) => xs.join(", ").replace(/^./, (c) => c.toUpperCase());
  const list = (xs) => (lead ? (wrong.length ? `${lead}. ${said(wrong.map((w) => (w === "off the mark" ? "the throw was off the mark" : w)))}` : lead) : said(xs));
  // A ball put where a defender can take it is a danger play however it ends.
  const ci = state.catchInfo;
  const intoDefender = r.kind === "int" || (!ctx.onTime && r.kind === "incomplete" && (r.why === "broken up" || r.why === "tipped") && (g < 0 || late));
  if (intoDefender && !ctx.onTime) {
    const v = Math.min(g - 0.5, -1);
    return out(v, `${list(wrong.length || lead ? wrong : ["into a defender"])}: ${r.kind === "int" ? "picked" : "a defender got to it"}. A danger play.`);
  }
  // Minor faults don't add up past -0.5 (the trap, or a throw more than
  // LATE_DANGER late, is a danger play).
  if (g < 0) return out(checks.decision === "trap" || (checks.timing === "late" && checks.lateBy > LATE_DANGER) ? Math.min(g, -1) : Math.max(-0.5, g), `${list(wrong)}.`);
  if (checks.decision !== "right" && checks.decision !== "sound") return out(0, "The expected play.");

  // On time, the right read, on the money: how much more than expected?
  const b = state.ball;
  const at = b && b.aim ? b.aim : state.catchPoint;
  const air = at ? Math.max(0, at.y - state.los) : 0;
  const goal = at ? at.y >= GOAL_OPP : false;
  const room = windowAt(state, ci);
  const pressured = ti.pressure !== "clean" || !!ti.hit;
  let v = 0;
  // Out of the pocket there's no beat to be on time to; "on the money" only
  // for a ball he could catch.
  const when = ctx.offSchedule ? "on the move" : "on time";
  const how = r.kind === "complete" || r.why === "dropped" ? `${when} and on the money` : when;
  let why = air >= 5 ? `${Math.round(air)} yards in the air, ${when}.` : `Underneath, ${how}.`;
  if (air >= VERY_DEEP && room >= OPEN_DEEP) [v, why] = [1.5, `A dime: ${Math.round(air)} yards in the air, ${how}.`];
  else if (air >= DEEP && room >= OPEN_DEEP) [v, why] = [1, `A dime: ${Math.round(air)} yards in the air, ${how}.`];
  else if ((air >= state.togo || goal) && air >= 5) [v, why] = [0.5, `Through the sticks in the air: ${Math.round(air)} yards, ${how}.`];
  else why = air >= 5 ? `${Math.round(air)} yards in the air, ${when}: the expected play.` : `Underneath, ${when}: the expected play.`;
  if (air >= NARROW_AIR && ((room <= NARROW && room >= OPEN_DEEP) || pressured)) {
    v += 0.5;
    why = `${why.replace(/:? the expected play\.$/, ".")} ${room <= NARROW && room >= OPEN_DEEP ? `Into a ${room.toFixed(1)}-yard window.` : "With the rush on him."}`;
  }
  return lift(v, why);
}

// The yards between the ball and the nearest coverage defender where he put
// it (where it landed, when his own error moved it).
function windowAt(state, ci) {
  const b = state.ball;
  if (ownError(state) && ci && ci.sep !== undefined) return ci.sep;
  if (b && b.aim) return windowAround(state, b.aim);
  return ci && ci.sep !== undefined ? ci.sep : 9;
}

// On a keyed snap nothing he does after passing up the answer out-grades it.
// He passed it up when he left the pocket, threw it or threw it away more
// than HELD_PAST past the answer's window, with the answer there.
const HELD_PAST = 0.5;

function passedUp(state, an) {
  const a = an && an.reads[0];
  if (!a || a.value < 0.25) return false;
  const ti = state.throwInfo;
  // Timed at the decision: the press that left the pocket (decidedAt, from a
  // game that slows time for the choice) or the throw's press.
  const left = state.scramble ? Math.min(state.scramble.t0, state.decidedAt ?? Infinity) : null;
  const t = left ?? (ti ? (ti.commandT ?? ti.t) : null);
  return t !== null && t > a.idealT + state.knobs.rhythmWidth + HELD_PAST;
}

// Held past the answer: -0.5, and what he made of it after (gain: the play
// grade it earns on its own) on top, capped at the answer's worth.
// Minor faults don't stack past -0.5: only a danger play (gain -1 or below)
// goes lower. After a hold only what happens wins it back: an incompletion
// adds nothing, and nothing after it is "the expected play".
function afterTheAnswer(state, ctx, out, gain, what) {
  const a = ctx.an.reads[0];
  const held = `Held it: ${state.byId[a.id].label} was the ${ctx.none ? "best of what was left" : "answer"} at ${a.idealT.toFixed(2)} s.`;
  const r = state.result;
  const made = r.kind === "complete" || r.kind === "scramble";
  let g = gain;
  if (!made && g > 0) g = 0;
  const v = g <= -1 ? g - 0.5 : Math.max(-0.5, g - 0.5);
  return capped(state, ctx, out, v, `${held} ${what.replace(/:? the expected play\.$/, ".")}`);
}

// Off schedule on a keyed snap: never more than the answer was worth.
function capped(state, ctx, out, v, why) {
  const a = ctx.an && ctx.an.reads[0];
  if (!a) return out(v, why);
  const worth = readWorth(state, a).value;
  if (v > worth) return out(worth, `${why.replace(/\.$/, "")}, but worth no more than the answer's ${signed(worth)}.`);
  return out(v, why);
}

// A sack is his when he held the ball past the answer, missed the call that
// would have blocked the rusher (said first: it's what the key asked for), or
// left a free rusher unanswered. A strip of a
// ball he held too long is a danger play; the rest are 0.
function sackGrade(state, checks, ctx) {
  const r = state.result;
  const out = (value, why) => ({ value, why, kind: "sack" });
  const answer = ctx.an && ctx.an.reads[0];
  // A press the rusher beat is excused only if it came inside the allowance.
  const limit = answer ? answer.idealT + state.knobs.rhythmWidth + HELD_PAST : state.lastBeat + 0.6;
  const queued = !!state.throwQueue && state.throwQueue.t0 <= limit;
  const heldPast = answer && answer.value >= 0.25 && r.t > limit && !queued;
  const heldLong = !answer && r.t > limit && !queued;
  if (heldPast || heldLong) {
    const why = heldPast ? `Held it: ${state.byId[answer.id].label} was the ${ctx.none ? "best of what was left" : "answer"} at ${answer.idealT.toFixed(2)} s.` : "Held it past the last beat.";
    if (r.fumble) return out(-1.5, `${why} And the ball came out. A danger play.`);
    return out(heldPast ? -1 : -0.5, why);
  }
  const hot = state.hotFree && !state.throwInfo && !state.throwQueue;
  if (checks.presnap < 0) return out(-0.5, `The call at the line would have picked him up.${hot ? " The hot throw was there too." : ""}`);
  if (hot) return out(-0.5, "A rusher came free and the hot throw was there.");
  return out(0, "Not his: the ball was coming out on time.");
}

// The key's answer, released inside its on-time window: the window that
// protects it from picks (engine.js rightReadOnTime). Returns the key's read.
function onTimeAnswer(state, an, ti) {
  if (!an || !an.bestId || !ti || ti.throwaway || ti.targetId !== an.bestId) return null;
  const rd = an.reads.find((x) => x.id === an.bestId);
  if (!rd) return null;
  const d = (ti.commandT ?? ti.t) - rd.idealT;
  return d >= -0.4 && d <= (state.setup.knobs || state.knobs).rhythmWidth ? rd : null;
}

// What a throw's error owes to the player: he could have called protection,
// set his feet, stayed in the pocket or looked at him. The rest is the dice.
const PLAYER_ERROR = new Set(["pressure", "hit as he threw", "feet not set", "resetting feet", "throwing across his body", "throwing on the run", "eyes not on the target"]);

function ownError(state) {
  const b = state.ball;
  return !!(b && b.error && b.error.parts.some((p) => PLAYER_ERROR.has(p.label)));
}

// How the right read's incompletion is named on the card.
const READ_RESULT = { dropped: "Dropped", "broken up": "Broken up", tipped: "Tipped", "batted at the line": "Batted at the line", contested: "Contested", "off target": "Off target", overthrown: "Overthrown", uncatchable: "Uncatchable", "out of bounds": "Out of bounds" };

// The film room on the card: a word for how open each man was when the ball
// left, from the picture's scale (engine.js readSnapshot: 0.7 is a dead heat
// between the ball and the first defender to the catch, more when the ball is
// there first). A word should mean about the same chance of a catch on any throw,
// and one cut on the picture's scale doesn't: under 0.4 a deep throw is
// caught about one time in eight and a short one nearly half the time. So
// the cuts go by how far downfield the man is at the release (FILM_BANDS).
// Measured on 19,728 throws over 600 Daily snaps (every keyed read at its
// moment and 0.3 s either side), the words then stand for:
//   open     caught about 83% (84% short, 79% in the middle, 80% deep)
//   even     about 64% (63%, 65%, 63%)
//   tight    about 44% (51%, 42%, 50%)
//   covered  about 22% (36%, 24%, 13%)
// The man thrown to on a keyed throw is named from the key's own numbers for
// that throw (how often the key's throws to him at that moment are caught,
// the card's "Every throw" column), which know what the picture at the
// release can't: a defender running the other way, a window that opens as
// the ball flies. FILM_RATES puts the key's rate on the same words: played
// again with fresh dice, a throw the key caught 6 times in 8 or more is
// caught 78% and up, 4 or 5 in 8 is 60 to 69%, 3 in 8 is 41%, and 2 in 8 or
// fewer is 29% and down.
// "Open" takes both. Eight throws can't tell 7 in 8 from a contest that went
// the receiver's way: where the key caught 6 or 7 of 8 and the picture at
// the release says less than open, fresh throws are caught 67% with a
// defender on the ball one time in five (83% and one in thirty where the
// picture says open too). So he reads "open" when the key's rate and the
// picture both say so, or the key caught all 8 (82% even where the picture
// says less), and "even" otherwise. The word never follows what happened to
// the ball: the same throw reads the same caught or broken up.
export const FILM_WORDS = ["open", "even", "tight", "covered"];
const FILM_BANDS = [
  { under: 6, cuts: [1.0, 0.4, 0.1] },
  { under: 18, cuts: [1.0, 0.7, 0.4] },
  { under: Infinity, cuts: [1.0, 0.7, 0.5] },
];
const FILM_RATES = [0.75, 0.5, 0.3];
const SCALE_TOP = 1.4;
// The word, and how far the bar fills: a quarter for each word, so the bar
// and the word agree at every depth.
function banded(v, cuts, top) {
  const at = cuts.findIndex((c) => v >= c);
  const i = at < 0 ? 3 : at;
  const hi = i === 0 ? top : cuts[i - 1];
  const lo = i === 3 ? 0 : cuts[i];
  return { word: FILM_WORDS[i], fill: (3 - i) / 4 + (hi > lo ? clamp((v - lo) / (hi - lo), 0, 1) : 1) / 4 };
}
// The picture's word for a man `depth` yards downfield at the release (the
// middle band's where his depth isn't known).
export function filmRead(open, depth) {
  return banded(open, (Number.isFinite(depth) ? FILM_BANDS.find((b) => depth < b.under) : FILM_BANDS[1]).cuts, SCALE_TOP);
}
// How often the key's own throws to him are caught at the moment he was
// thrown: the read's moment (a hair late still counts as it), or the other
// beat he was thrown on. Null where the key studied nothing, or the snap's
// moment changed the route the key threw to.
function thrownCatch(state, rd, v) {
  const p = state.byId[rd.id];
  if (rd.route && p && p.route && p.route.key !== rd.route) return null;
  const o = v.verdict === "on" || v.verdict === "anticipation" || (v.verdict === "late" && v.lateBy <= LATE) ? rd : v.verdict === "earlyBeat" || v.verdict === "earlyBeatSound" ? rd.other : v.verdict === "lateBeat" || v.verdict === "lateBeatSound" || v.verdict === "lateGone" ? laterBeat(rd) : null;
  return o && typeof o.comp === "number" ? o.comp : null;
}
// The card's film room: each numbered read with his word and his bar. The
// man thrown to is held to the card's verdict: never "covered" beside a
// plus, never "open" beside a throw the card says a defender had (an
// unsound beat, or a danger play).
function filmRoom(state, play, checks) {
  const ti = state.throwInfo;
  if (!ti || !ti.readSnapshot) return null;
  return ti.readSnapshot
    .filter((s) => s.readNum)
    .sort((a, b) => a.readNum - b.readNum)
    .map((s) => {
      const thrown = !ti.throwaway && s.id === ti.targetId;
      let r = filmRead(s.open, s.depth);
      if (thrown) {
        if (typeof checks.thrownCatch === "number") {
          const picture = r.word;
          r = banded(checks.thrownCatch, FILM_RATES, 1);
          if (r.word === "open" && checks.thrownCatch < 1 && picture !== "open") r = { word: "even", fill: 0.75 };
        }
        if (play.value > 0 && r.word === "covered") r = { word: "tight", fill: 0.25 };
        if ((checks.beatMinus || (play.value !== null && play.value <= -1)) && r.word === "open") r = { word: "even", fill: 0.75 };
      }
      return { id: s.id, label: s.label, word: r.word, fill: r.fill, thrown };
    });
}

// Our names for the play grades. +1 and up is a dime; -1 and down is a
// danger play (the ball is a turnover about half the time).
export function tierOf(play) {
  if (play === null || play === undefined) return "none";
  return play >= 1 ? "dime" : play >= 0.5 ? "plus" : play >= 0 ? "even" : play > -1 ? "minus" : "danger";
}
// A play grade as it's shown: "+0.5", "0.0", "\u22121.0", or a dash when not graded.
export function playText(play) {
  return play === null || play === undefined ? "\u2013" : `${play > 0 ? "+" : play < 0 ? "\u2212" : ""}${Math.abs(play).toFixed(1)}`;
}
export const TIER_COLOR = { dime: "#22a862", plus: "#3b82f6", even: "#8a94a6", minus: "#c99a12", danger: "#d8443a", none: "#8a94a6" };
export const TIER_LABEL = { dime: "Dime", plus: "Plus play", even: "Expected", minus: "Minus play", danger: "Danger play", none: "Not graded" };

// The day's grade, 0-100, from the play grades: 70 for a day of nothing but
// expected plays and 15 points for each half point above it on average, so
// the 90s (elite) take an average of +0.67. A minus weighs MINUS_WEIGHT times
// a plus: five minus plays are a 45 (poor). A danger play keeps a day out of
// the 90s. Returns null with nothing graded.
export const DAY_BASE = 70;
export const DAY_SCALE = 30;
export const MINUS_WEIGHT = 5 / 3;
export const DAY_CAP_WITH_DANGER = 89.9;
export function dayGrade(plays) {
  const graded = plays.filter((p) => p !== null && p !== undefined);
  if (!graded.length) return null;
  const mean = graded.reduce((s, p) => s + (p < 0 ? MINUS_WEIGHT * p : p), 0) / graded.length;
  let v = clamp(DAY_BASE + DAY_SCALE * mean, 0, 100);
  if (graded.some((p) => p <= -1)) v = Math.min(v, DAY_CAP_WITH_DANGER);
  return Math.round(v * 10) / 10;
}
// The day's best possible grade: every snap at its ceiling (the better of the
// snap as called and the snap under his calls at the line: every snap is
// graded by a key, so none grades above it). `perfect` when every graded
// snap reached its ceiling.
export function dayCeiling(grades) {
  const got = dayGrade(grades.map((g) => g.play));
  const best = dayGrade(grades.map((g) => (g.play === null ? null : (g.ceiling ?? g.play))));
  return { grade: got, best, perfect: grades.every((g) => g.play === null || g.ceiling === null || g.play >= g.ceiling) };
}

export const BANDS = [
  [90, "Elite"],
  [80, "High quality"],
  [70, "Above average"],
  [60, "Average"],
  [50, "Below average"],
  [0, "Poor"],
];
export function bandOf(grade) {
  return grade === null ? "" : BANDS.find(([lo]) => grade >= lo)[1];
}

// The tape's verdict on the release, from the same checks the card's grade
// is built on: the right man on his beat is the right read; the right man
// off it is said so; any other man names the answer.
function releaseVerdict(state, checks, best) {
  const ti = state.throwInfo;
  if (!ti || ti.throwaway || !ti.targetId || !best) return "";
  // A key with no answer: nothing is the right read. The best of what was left is named as that.
  if (best.none) {
    if (!best.id) return "";
    if (best.id !== ti.targetId) return `The best of what was left was ${best.label}${best.t ? ` at ${best.t.toFixed(2)} s` : ""}.`;
    return rightMan(state, checks).replace(/^Right (read|man)/, "The best of what was left");
  }
  if (best.id !== ti.targetId) return `The ${best.simulated ? "answer" : "read"} was ${best.label}${best.t ? ` at ${best.t.toFixed(2)} s` : ""}.`;
  return rightMan(state, checks);
}
function rightMan(state, checks) {
  if (state.setup.scramble && state.scramble && !state.optionKeep) return "Right man, on the move.";
  const late = checks.timing === "late" && checks.lateBy > LATE;
  switch (checks.verdict) {
    case "early":
      return "Right man, before he was on time.";
    case "earlyBeat":
      return "Right man, a beat early.";
    case "earlyBeatSound":
      return "Right read, a beat early: it was there too.";
    case "step":
      return "Right man, a shade early.";
    case "lateBeat":
      return "Right man, a beat late.";
    case "lateBeatSound":
      return "Right read, a beat late: it was there too.";
    case "lateGone":
      return "Right man, late.";
    case "late":
      return late ? "Right man, late." : "Right read, a hair late.";
    case "anticipation":
    case "on":
      return "Right read.";
    default:
      // No key: the timing is the drop's.
      return checks.timing === "early" ? "Right man, early." : late ? "Right man, late." : "Right read.";
  }
}

function finish(play, label, notes, checks, best, state, gradedAsRead = null, answerWorth = null) {
  const c = CONCEPTS[state.concept];
  const call = COVERAGES[state.coverageKey];
  const tier = tierOf(play.value);
  return {
    play: play.value,
    why: play.why,
    // What the key's answer thrown in its window grades (the most any read can).
    answerWorth,
    // The most this snap could grade, null on a called handoff: the better of
    // the snap as called and the snap under his calls at the line, each at its
    // answer's worth. (Snapped in jet motion, the better of the in-motion key
    // and the key once he is set: waiting was his to choose.)
    ceiling: play.value === null ? null : ceilingOf(state),
    tier,
    label: label || TIER_LABEL[tier],
    notes,
    checks,
    // (A throw to the answer's man on a route the snap's moment changed: what it was worth here.)
    best: best && best.snapMoved ? { ...best, snapMoved: `${best.snapMoved}${state.throwInfo && state.throwInfo.targetId === best.id && !state.throwInfo.throwaway && state.ball ? `, worth ${playText(thrownWorth(state, state.analysis.reads[0]).value)} here` : ""}.` } : best,
    // The film room's rows (ui/panels.js).
    film: filmRoom(state, play, checks),
    // The tape's caption for the release (app/snap-flow.js).
    release: releaseVerdict(state, checks, best),
    coverage: call.name,
    coverageBlurb: call.blurb,
    family: call.family,
    disguised: state.disguised,
    shown: state.shownShell,
    keyNote: c.keyNote,
    timeToThrow: state.throwInfo ? state.throwInfo.t : null,
    gradedAsRead,
    // (On a key with no answer no row is tagged the answer or sound: its best read is the best of what was left, "L".)
    everyThrow: keyFits(state) && !state.motion && state.analysis.reads.length ? state.analysis.reads.map((r, i) => ({ ...r, ...(best && best.none && (i === 0 || r.grade === "A" || r.grade === "B") ? { grade: i === 0 ? "L" : "C" } : {}), label: state.byId[r.id].label, route: state.byId[r.id].route ? state.byId[r.id].route.name : "" })) : null,
  };
}

// The calls a key was worked out under, as he would make them at the line:
// "point the WILL, No. 50, Ram", or just "flip the slide to Lion" when the
// Mike is the one the center already has, with "max protect" when the key
// needs it. `center` is the center's own calls ({ mikeId, slide }).
export function callsText(calls, center) {
  const word = calls.slide < 0 ? "Lion" : "Ram";
  const sameMike = !!center && center.mikeId === calls.mikeId;
  const who = calls.mikeLabel && calls.mikeNum ? `the ${calls.mikeLabel}, No. ${calls.mikeNum}` : calls.mikeNum ? `No. ${calls.mikeNum}` : `the ${calls.mikeLabel || "Mike"}`;
  const line = !sameMike ? `point ${who}, ${word}` : center.slide !== calls.slide ? `flip the slide to ${word}` : "";
  return [line, calls.protection === "max" ? "max protect" : ""].filter(Boolean).join(", ") || `point ${who}, ${word}`;
}

// Did he make the calls the key needs? The same Mike and slide, or calls of
// his own that leave nobody free; and max protect when the key has it.
function madeKeyCalls(state, calls) {
  const rv = state.protectionReview;
  const line = (state.mikeId === calls.mikeId && state.slide === calls.slide) || !rv.free.length;
  return line && (calls.protection !== "max" || !!state.maxProtect);
}

// A key that carries protection calls: the fix before the snap is part of
// the answer. Made, they count as the protection notes say. Not made, they
// are a miss (-1), which costs the grade when the rush got to him, and the
// notes say what the calls were (unless the note about the free rusher just did).
function keyCallPoints(state, calls, best, points, notes) {
  if (madeKeyCalls(state, calls)) {
    // Against a real blitz the max-protect note above has already said so.
    if (calls.protection === "max" && !COVERAGES[state.coverageKey].pressure) notes.push("Max protect was part of the answer here: it bought the time the throw needed.");
    return points;
  }
  const rv = state.protectionReview;
  const named = rv.free.length && rv.best.free.length < rv.free.length && calls.protection !== "max";
  if (!named) {
    const who = best ? `${best.label} on the ${String(best.route).toLowerCase()}` : "the throw";
    notes.push(`The answer started before the snap: ${callsText(calls, state.centerCalls)}, then ${who}. Without ${calls.protection === "max" ? "it" : "that call"} the rush can get home before he comes open.`);
  }
  return -1;
}

// The protectionCalls option: what the Mike and the slide did, and what
// would have been better. Returns 1 when his call picked up a rusher, -1
// when it let one free, else 0.
function protectionNotes(state, notes) {
  const rv = state.protectionReview;
  const name = (id) => {
    const d = state.byId[id];
    return d.num ? `No. ${d.num}` : d.label;
  };
  const many = rv.free.length > 1;
  const list = (ids) => ids.map(name).join(" and ");
  const word = (slide) => (slide < 0 ? "Lion" : "Ram");
  const calls = (c) => `${name(c.mikeId)} as the Mike and ${word(c.slide)}`;
  const count = `The line had the four down linemen and ${name(rv.mikeId)}`;
  if (!rv.free.length) {
    if (rv.changed && rv.centerFree.length) {
      notes.push(`Your protection call picked it up: with the center's ${calls(state.centerCalls)}, ${list(rv.centerFree)} comes free.`);
      return 1;
    }
    if (rv.blitzers.length) notes.push(`Protection held: ${rv.rushers} rushed and all ${rv.rushers} were blocked.`);
    return 0;
  }
  if (rv.best.free.length < rv.free.length) {
    const fix = rv.best.mikeId !== rv.mikeId ? `Point ${calls(rv.best)}` : `Flip the slide to ${word(rv.best.slide)}, which puts the back on his side,`;
    notes.push(`${list(rv.free)} came free. ${count}; nobody had ${many ? "them" : "him"}. ${fix} and ${rv.best.free.length ? `only ${list(rv.best.free)} comes` : "everyone is blocked"}.`);
    return rv.changed && rv.free.length > rv.centerFree.length ? -1 : 0;
  }
  notes.push(`${list(rv.free)} came free: ${rv.rushers} rushed against ${rv.blockers} blockers, and no call picks ${many ? "all of them" : "him"} up. ${many ? "Those are" : "That one is"} yours: the ball has to be out hot.`);
  return 0;
}

// The scramble option: did he leave the pocket because he had to?
function leftUnderPressure(state) {
  const sc = state.scramble;
  return sc.pressure !== "clean" || sc.ttc < CLOSE;
}

// How far off the rush was, as the note prints it: to a tenth, and to a
// hundredth near the CLOSE line, rounded away from it (down when he had to
// leave, up when he didn't), so two snaps either side of the line never
// print the same number.
const CLOSE = 1.4;
function rushAway(ttc, pressed) {
  if (Math.abs(ttc - CLOSE) >= 0.1) return ttc.toFixed(1);
  if (ttc < CLOSE) return (Math.floor(ttc * 100 + 1e-9) / 100).toFixed(2);
  return (pressed ? ttc : Math.max(CLOSE, Math.ceil(ttc * 100 - 1e-9) / 100)).toFixed(2);
}

function scrambleNote(state) {
  const sc = state.scramble;
  const from = sc.rusherId ? state.byId[sc.rusherId] : null;
  if (leftUnderPressure(state)) return `Right time to leave: ${from ? `${from.num ? `No. ${from.num}` : from.label} was` : "the rush was"} ${rushAway(sc.ttc, true)} s from you at ${sc.t0.toFixed(2)} s.`;
  return `You left a clean pocket at ${sc.t0.toFixed(2)} s: the nearest rusher was ${rushAway(Math.min(sc.ttc, 9), false)} s away. Stay in and finish the progression.`;
}

// Sacked with the scramble available: which move was the answer.
function pocketNote(state) {
  const by = state.result.by ? state.byId[state.result.by] : null;
  if (state.scramble) return "He ran you down outside the pocket. Out there, throw it away before he gets to you.";
  if (!by || !by.rush) return "Feel the rush: step up or get out before it gets home.";
  const side = by.rush.side < 0 ? "left" : "right";
  if (by.rush.edge) return `The rush came off the ${side} edge. Step up inside it: an edge rusher's arc carries him past a quarterback who climbs.`;
  return `The rush came up the middle${state.climbs ? " and you stepped up into it" : ""}. Get out to the side away from it.`;
}

function intNote(state) {
  const ci = state.catchInfo;
  const ti = state.throwInfo;
  // (The stare is his own only when the game hands him the eyes; QB1's quarterback works them himself.)
  if (ti && ti.stare > 0.8) return eyesAreHis(state) ? "Picked. You stared him down and the defender read your eyes all the way." : "Picked. His eyes had been on that man the whole way, and the defender read them.";
  if (ti && ti.t - state.lastBeat > 0.5) return "Picked. Late throws give the defense time to close.";
  if (ci && ci.def) return `Picked by the ${ci.def.label}. The ball went to his leverage.`;
  return "Picked off in the throwing lane. Find the underneath defender before you let it go.";
}

function sackNote(state) {
  const r = state.result;
  const t = r.t;
  if (state.stunt && !state.stunt.passed && r.by && state.byId[r.by].rush?.loop) return `Sacked at ${t.toFixed(2)} s. The end looped inside on a twist and the line didn't pass it off.`;
  if (r.blind) return `Sacked from the blind side at ${t.toFixed(2)} s.${r.fumble ? " The ball came out." : ""}`;
  if (t > state.lastBeat + 0.6) return `Sacked at ${t.toFixed(2)} s. You got to the last beat and held it: that's when the pocket closes.`;
  return `Sacked at ${t.toFixed(2)} s.`;
}

// Advice is only given about what this game lets him do. The man and the
// moment are his in every game. His eyes are his when the game hands them to
// him (setup.playerEyes) and his feet when it lets him move in the pocket
// (setup.scramble); QB1's quarterback does both on his own. Where the ball
// is put and what kind of ball it is are never his.
const eyesAreHis = (state) => !!state.setup.playerEyes;
const feetAreHis = (state) => !!state.setup.scramble;

// What happened to the ball, as a fact, with advice only where he has the
// control to follow it.
function incNote(r, state, markedDown = false, none = false) {
  // The right read on time, with a defender's hand on it (noPickOnRightRead).
  if (r.savedPick) return `${none ? "The best of what was left" : "Right read"}, on time: the defender got a hand on it. Nothing to change; that one's his.`;
  switch (r.why) {
    case "broken up":
      return "Broken up. The ball went to the defender's leverage.";
    case "dropped":
      return markedDown ? "Dropped. Catchable ball." : "Dropped. Catchable ball; nothing more you could do.";
    case "off target":
      return "Off target: it came down a yard off him and he couldn't bring it in.";
    case "contested":
      return "Contested at the catch point and knocked loose.";
    case "tipped":
      return `Tipped in the lane by an underneath defender.${eyesAreHis(state) ? " Move him with your eyes." : ""}`;
    case "batted at the line":
      return `Batted at the line.${feetAreHis(state) ? " Find a throwing lane: slide a step before you throw." : ""}`;
    case "out of bounds":
      return "Out of bounds.";
    case "overthrown":
      return "Overthrown.";
    default:
      return "Incomplete: the ball wasn't catchable.";
  }
}

export function passerRating({ att, comp, yds, td, ints }) {
  if (!att) return 0;
  const c = (v) => clamp(v, 0, 2.375);
  const a = c((comp / att - 0.3) * 5);
  const b = c((yds / att - 3) * 0.25);
  const cc = c((td / att) * 20);
  const d = c(2.375 - (ints / att) * 25);
  return ((a + b + cc + d) / 6) * 100;
}
