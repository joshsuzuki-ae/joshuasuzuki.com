import { CONCEPTS, conceptRoutes, fitPlayName } from "./offense.js";
import { COVERAGES, FAMILY_NAMES } from "./defense.js";
import { clamp } from "./geom.js";
import { ROUTES } from "./routes.js";
import { successYards, GOAL_OPP } from "./field.js";
import { windowAround, keyFits, answerRead } from "./engine.js";
import { closingDistance, arrivalShare, CATCH_REACH_T } from "./ball.js";
import { keyHasAnswer, ANSWER_WORTH } from "./key-answer.js";
import { verdictOf, keyView, keepsWorthAt, readWorth, soundBeat, soundAt, laterMoment, windowStart, heldForRide, dangerLateBy, LEAD, LATE, LATE_DANGER, BEAT_SHARE, SOUND_INT, LADDER, rungOf } from "./read-ladder.js";
import { CHECK_TRACK, checkShut } from "./check-track.js";
import { clockKeyView, applyClockDecision } from "./clock-grade.js";
import { downAt, beatenPress, contactYards, atContact } from "./key-clock.js";
import { screenCap, screenFeedback, screenWordsFor } from "./screen-rules.js";
import { THROW, freeGraded, pressed, offSchedule as freeOff, commitment, ranInto, climbed, circled, dodgeAt, dodgeHeld, cutShort, fledAt, brokeAt } from "./free-scramble-throw.js";

export { readWorth };


// Grade a finished snap the way a film grader does: one grade for the
// quarterback's own play, from -2 to +2 in half points, with 0 the play
// expected of him. The throw is graded, not what happened after it: a
// dropped ball keeps its grade and a dropped pick is still a danger play.
// `play` is null on a called handoff (nothing of his to grade).
export function gradeSnap(state) {
  const call = state.throwInfo && state.throwInfo.screen;
  return call && call.zone !== "legal" ? screenGrade(state, call) : gradePlay(state);
}

// setup.screenRules: a screen thrown past the line while receivers block
// downfield. The throw is graded as any throw is, on the play as it ran, and
// then held to what that risk allows, flag or no flag.
function screenGrade(state, call) {
  const r = state.result;
  const flagged = r.kind === "penalty";
  let g;
  if (flagged) {
    state.result = { ...r.calledBack, t: r.t, timeToThrow: r.timeToThrow };
    try {
      g = gradePlay(state);
    } finally {
      state.result = r;
    }
    // (The yards it gained don't count.)
    g.notes = g.notes.filter((n) => !/^(Touchdown!|Moves the chains|On schedule|No gain\.|Loss of |Gain of |Short of the sticks)/.test(n));
  } else g = gradePlay(state);
  const picked = r.kind === "int";
  // (No praise or other advice beside the foul.)
  g.notes = g.notes.filter((n) => !/^(Graded on the decision|Hot throw against pressure|Rhythm:|Anticipation:|Right read|Right to throw|Right time to leave|No good answer was there)/.test(n) && !/chased the back, so you flipped it inside him\.$/.test(n) && !/^(Audible|Kill call) paid off| was the open man at release\.$/.test(n)).map((n) => n.replace(/ (Throw it past the line to gain\.|Find a throwing lane: slide a step before you throw\.|Move him with your eyes\.|Stay in and finish the progression\.)$/, "").replace("; nothing more you could do.", "."));
  const { cap, why } = screenCap(call);
  const was = g.play;
  if (was !== null) {
    // (The risk is the reason whatever else was wrong, unless it was picked.)
    if (was >= cap || !picked) {
      const v = Math.min(was, cap);
      g.play = v;
      g.why = why;
      g.tier = tierOf(v);
      if (g.checks.feet) Object.assign(g.checks.feet, { fault: null, cost: 0 });
      g.film = filmRoom(state, { value: v }, g.checks);
    }
    if (flagged) g.label = "Flag";
    else if (!picked) g.label = TIER_LABEL[g.tier];
  }
  g.gradedAsRead = null;
  if (!picked || /^Right read|, on the move\.$/.test(g.release || "")) g.release = screenWordsFor(call).release;
  g.checks.screen = { ...call, cap, was };
  // (A play that stands leads with its result.)
  g.notes.splice(flagged ? 0 : 1, 0, ...screenFeedback(state, call, r));
  return g;
}

function gradePlay(state) {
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
  const isPureRun = !!(state.drop && state.drop.run);
  const kc = !isPureRun && state.analysis && state.protectionReview && state.analysis.calls ? state.analysis.calls : null;
  const an = !isPureRun && keyFits(state) ? state.analysis : null;
  // The key's answers and the read the card leads with (read-ladder.js
  // keyView): one answer, two where it has a twin on the same route, or two
  // on a key at the line that another read beats, and there the answer isn't
  // always the key's first read. When
  // Situations mode attaches `state.clockCtx`, clockKeyView filters reads
  // the clock makes wrong (opt-in; off for Daily).
  const view = clockKeyView(state, an, keyView(state, an));
  // A key made at the line isn't one the Daily drew, so it can fail the
  // Daily's tests (key-answer.js). Then the play he ran had no good answer:
  // the box says so and names the best of what was left, nothing thrown on
  // it grades a plus, and the snap's best possible is the snap as called.
  const none = !isPureRun && (noAnswer(state) || !!view.clockNoAnswer);
  // A key that grades: any throw it didn't study is never above 0.
  const keyed = !!an && (an.reads.length > 0 || none);
  // A call the huddle heard wrong never pays more than the answer as called.
  const bustCap = an ? bustCapOf(state) : Infinity;
  const worthOf = (rd) => Math.min(bustCap, readWorth(state, rd).value);
  // Under free scrambling, what his feet did (freeGrade).
  const free = freeGraded(state);
  const inside = free ? escapeInside(state, an, view, none) : null;
  if (free) checks.feet = feetFacts(state, inside);
  // Held past the answer: the notes after it don't praise what followed.
  const held = passedUp(state, inside ? { an, view, inside } : { an, view });
  let best = null;
  if (an && an.reads.length) {
    const b = view.lead;
    const p = state.byId[b.id];
    best = { id: b.id, label: p.label, route: p.route ? p.route.name : p.routeKey, type: b.type, t: b.idealT, simulated: true };
    // A second answer: either is the right read, each worth its own throw.
    if (view.answers.length > 1) {
      const o = view.answers[1];
      const q = state.byId[o.id];
      best.second = { id: o.id, label: q.label, route: ROUTES[o.route] ? ROUTES[o.route].name : q.route ? q.route.name : q.routeKey, type: o.type, t: o.idealT, worth: worthOf(o) };
      if (an.twin === o.id) best.second.twin = true;
    }
    // The moment he snapped can change the route the key threw to (a man
    // still in jet motion runs the flat): the answer is the key's route, and
    // the box says what he ran instead (snapMoved, and what the throw to him
    // was worth here once it is graded: finish()).
    if (b.route && p.route && p.route.key !== b.route && ROUTES[b.route]) {
      best.ran = best.route;
      best.route = ROUTES[b.route].name;
      best.snapMoved = `${p.jetSnap ? "Snapped during his jet motion" : state.bustRoutes && state.bustRoutes[p.id] ? "After the busted call" : "With the snap when it came"}, ${p.label} ran the ${best.ran.toLowerCase()} instead`;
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
      const [was, now] = [readWorth(state, called).value, readWorth(state, view.top).value];
      const same = (called.id === b.id && called.route === b.route) || (!!best.second && !!best.second.twin && called.id === best.second.id && called.route === view.answers[1].route);
      // (A hard count or a dummy call that left the same answer isn't worth naming.)
      const played = state.killed || state.audibled || state.maxProtect || state.busted || Object.keys(state.hotRoutes || {}).length || Object.values(state.keptIn || {}).some(Boolean);
      if (played || !same || none) best.under = callsWords(state);
      if (none) best.called = calledLine(state, called, was);
      else if (was > now) best.called = same ? `As called it was worth ${playText(was)}.` : calledLine(state, called, was);
      else if (was < now) best.called = bustCap < Infinity ? `A busted call earns no more than the ${playText(bustCap)} the answer was worth as called.` : `As called the answer was worth ${playText(was)}.`;
    }
    if (none) {
      best.none = true;
      if (best.under === undefined) best.under = view.clockNoAnswer ? "for the clock" : callsWords(state);
    }
    // The calls before the snap are part of the answer.
    if (kc) best.calls = callsText(kc, state.centerCalls);
  } else if (none) {
    // A key made at the line that found no throw to study: no answer, and no man to name.
    const called = calledAnswer(state, an);
    // (The field's most open read at the release still says what the throw was: `openestId`, for the decision.)
    const snap = ti && ti.readSnapshot && !ti.throwaway ? ti.readSnapshot.filter((x) => x.readNum) : [];
    const top = snap.reduce((m, x) => (x.open > m.open ? x : m), { open: -1 });
    best = { id: null, none: true, simulated: true, under: callsWords(state), openestId: top.id || null };
    if (called) best.called = calledLine(state, called, readWorth(state, called).value);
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
  const done = (label, extra = {}) => finish(playGrade(state, checks, { an, view, oracleRead, none, keyed, bustCap, inside, ...extra }), label, notes, checks, best, state, gradedAsRead, none ? 0 : an && an.reads.length ? worthOf(view.lead) : null, view);
  // The play as the audible menu named it.
  const playName = fitPlayName((state.book && state.book.conceptNames && state.book.conceptNames[state.concept]) || concept.name, { formation: state.formation });

  // Pre-snap: did they get to the right play?
  // The tape says what the code meant; at the line he only said the word.
  if (state.audibled && state.audibleCode) notes.push(`"${state.audibleCode}" was the check to ${playName}.`);
  // (On a keyed snap a good check pays through the better answer it buys: the
  // key was made under it.)
  if ((state.killed || state.audibled) && !an && !isPureRun && r.kind !== "int" && r.kind !== "sack") {
    const fits = (c) => (c.beats || "").toLowerCase().includes(FAMILY_NAMES[family].toLowerCase()) || ((c.beats || "").toLowerCase().includes("man") && (family === "C0" || family === "C1"));
    if (fits(concept)) {
      checks.presnap = 1;
      notes.push(`${state.audibled ? "Audible" : "Kill call"} paid off: ${playName} beats ${FAMILY_NAMES[family]}.`);
    }
  }

  if (state.protectionReview && !isPureRun) {
    const call = kc && an ? keyCallPoints(state, kc, best, protectionNotes(state, notes, kc.protection === "max" && !state.maxProtect), notes) : protectionNotes(state, notes);
    if (call) checks.presnap = call;
  }

  if (state.drop.boot && state.containId) notes.push(`The end stayed home on the boot. When contain is waiting, ${feetAreHis(state) ? "set your feet early or " : ""}throw the flat before he closes.`);
  if (state.recallClean) notes.push("Relayed the call word for word.");
  if (state.busted) notes.push(`Busted assignment: ${state.byId[state.busted].label} ran the wrong route (${state.bustWhy || "the call didn't get through"}).`);
  if (state.headsetCut) notes.push("The radio cut out at 15: no protection call, no kill.");
  if (state.maxProtect && !isPureRun) {
    const call = COVERAGES[state.coverageKey];
    if (call.pressure) notes.push("Max protect against a real blitz: everyone picked up.");
    else if (call.fake && !(kc && kc.protection === "max")) {
      const base = conceptRoutes(state.concept, state.formation);
      const kept = state.offense.filter((p) => (p.pos === "RB" || p.pos === "TE" || p.pos === "FB") && p.role && base[p.role] && base[p.role] !== "block").length;
      const countWord = ["no", "one", "two", "three", "four"][kept] || String(kept);
      notes.push(`Max protect against a sim pressure: they dropped out and you had ${countWord} fewer receiver${kept === 1 ? "" : "s"}.`);
    }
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
      const toAnswer = !none && (!(an && an.reads.length) || view.isAnswer(oracleRead));
      notes.push(shovel ? `${none ? `${Who} chased the back` : `Right read on the shovel: ${who} chased the back`}, so you flipped it inside him.` : toAnswer ? `Right read on the RPO: ${who} stepped up for the run, so you threw behind him.` : `Right to throw on the RPO: ${who} stepped up for the run.`);
    } else if (!state.rpoBite && state.rpoGave) {
      optionRead = "right";
      notes.push(shovel ? `Right read on the shovel: ${who} sat, so you gave it.` : `Right read on the RPO: ${who} dropped, so you gave it.`);
    } else if (state.rpoBite && state.rpoGave) {
      optionRead = "wrong";
      const rpoRead = state.reads.find((x) => state.byId[x.id] && state.byId[x.id].routeKey !== "block");
      const rpoP = rpoRead ? state.byId[rpoRead.id] : null;
      const rpoRoute = rpoP ? ((rpoP.route ? rpoP.route.name : ROUTES[rpoP.routeKey]?.name || rpoP.routeKey) || "pass").toLowerCase() : "pass";
      notes.push(shovel ? `${Who} chased the back. The shovel was open inside him.` : `${Who} triggered on the run. The ${rpoRoute} was open behind him.`);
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
      if (ranBack(state)) notes.splice(1, 0, RAN_BACK_NOTE);
      return done(r.td ? "Touchdown" : "Keep", { kind: "keep", optionRead });
    }
  }
  if (r.kind === "run") {
    notes.unshift(r.note);
    if (!optionRead && (state.killed || state.audibled)) {
      best = null;
      notes.push(`Graded on the box you ${state.killed ? "killed" : "checked"} into, not the roll.`);
      return done(r.td ? "Touchdown" : "Handoff", { kind: "killRun" });
    }
    // A give that is the right read: the run's roll can't cost the grade.
    if (optionRead === "right" && state.run) {
      notes.splice(1, 0, "Right read. Graded as the read, not the roll.");
      gradedAsRead = { result: { kind: r.kind, why: null, yards: r.yards } };
      best = null;
    }
    const box = state.box;
    if (box) notes.push(`${box.inBox} in the box against ${box.blockers} blockers.`);
    return done(r.td ? "Touchdown" : "Handoff", { kind: optionRead ? "give" : "handoff", optionRead });
  }
  // The only flag in QB1: the QB let the play clock run out.
  if (r.kind === "delay") {
    notes.unshift(r.note);
    return done("Flag", { kind: "delay" });
  }
  if (r.kind === "sack" && free) {
    const g = done(r.fumble ? "Strip sack" : "Sack", { kind: "sack" });
    // (Told to take the full drop: no advice to set his feet early beside it.)
    const contain = checks.feet.fault === "short" ? notes.findIndex((n) => n.startsWith("The end stayed home on the boot.")) : -1;
    if (contain >= 0) notes.splice(contain, 1);
    notes.unshift(freeSackNote(state, an && view.last, checks.feet));
    notes.push(retreated(state) ? "Don't give ground: step up, get out or throw it away." : freePocketNote(state, checks.feet, g));
    if (state.hotFree && !ti) notes.push("A rusher came free: that one is yours. Throw hot to the flame route.");
    // (Told to set his feet or finish his drop, he isn't told to throw it away too.)
    if (state.down === 3 && checks.feet.fault !== "into" && checks.feet.fault !== "short") notes.push(state.los >= 65 && state.los + (r.yards || 0) < 75 ? "Live for the next down: on 3rd down a throwaway keeps field-goal range; a sack can lose it." : "Live for the next down: throw it away.");
    return g;
  }
  if (r.kind === "sack") {
    notes.unshift(sackNote(state, an && view.last));
    if (state.setup.scramble) notes.push(retreated(state) ? "Don't give ground: step up, get out or throw it away." : pocketNote(state));
    if (state.hotFree && !ti) notes.push("A rusher came free: that one is yours. Throw hot to the flame route.");
    // (Field-goal range starts at their 35, as the coach's tip has it.)
    if (state.down === 3) notes.push(state.los >= 65 && state.los + (r.yards || 0) < 75 ? "Live for the next down: on 3rd down a throwaway keeps field-goal range; a sack can lose it." : "Live for the next down: throw it away.");
    return done(r.fumble ? "Strip sack" : "Sack", { kind: "sack" });
  }

  const offSchedule = free ? !!inside || (freeOff(state) && state.scramble) : state.setup.scramble && state.scramble && !state.optionKeep;
  if (r.kind === "scramble") {
    notes.unshift(r.td ? "Scrambled in for the touchdown." : r.yards >= state.togo ? "Scrambled for the first down." : `Scramble for ${r.yards.toFixed(0)}.`);
    if (ranBack(state)) notes.splice(1, 0, RAN_BACK_NOTE);
    else if (offSchedule) notes.push(none && !leftUnderPressure(state) ? "No good answer was there, so you took off with your legs." : scrambleNote(state, held && !none));
    return done("Scramble", { kind: "scramble", offSchedule });
  }
  if (ti && ti.throwaway) {
    // (On a key with no answer the reason has just said nothing good was there.)
    // (Nor is a throwaway after holding past the answer praised.)
    const late = held && !none;
    if (offSchedule) {
      notes.unshift(leftUnderPressure(state) ? (late ? "Threw it away outside the pocket." : "Smart throwaway outside the pocket. Live for the next down.") : "Escaped a clean pocket and threw it away.");
    } else if (late) {
      notes.unshift(state.pressure.level !== "clean" ? "Threw it away once the rush closed." : "Threw it away with time.");
    } else {
      notes.unshift(state.pressure.level !== "clean" ? "Smart throwaway. Live for the next down." : none ? "Threw it away with time." : "Threw it away with time. Was there really nothing?");
    }
    const g = done("Throwaway", { kind: "away", offSchedule });
    if (view.clockFinal && /^Smart throwaway/.test(notes[0])) notes[0] = "Threw it away.";
    return g;
  }

  // A throw. Timing: on the beat, or early (anticipation), is on time.
  if (offSchedule && ti) {
    // Out of the pocket there is no beat to be on: the play is off schedule.
    checks.timing = "on";
    if (inside) notes.push(dodgeNote(state, inside));
    else notes.push(free && none && !leftUnderPressure(state) ? FEET_WORDS.noneLeft : scrambleNote(state, held && !!(an && an.reads.length)));
  } else if (ti && oracleRead) {
    // Where the press falls on the read's ladder (beatVerdict).
    const v = verdictOf(state, an, oracleRead, ti.commandT ?? ti.t, view);
    checks.verdict = v.verdict;
    if (v.rushed) checks.rushed = v.rushed;
    checks.timing = v.timing;
    // Whether this release earns the read its worth (read-ladder.js): the one
    // test, which the no-pick rule reads too (engine.js rightReadOnTime).
    checks.keeps = keepsWorthAt(v);
    // How often the key's own throws to him at this moment are caught (the film room's word for the man thrown to).
    checks.thrownCatch = thrownCatch(state, oracleRead, v);
    if (v.verdict === "late") {
      checks.lateBy = v.lateBy;
      notes.push(`Late: his moment was ${oracleRead.idealT.toFixed(2)} s and you pressed throw at ${(ti.commandT ?? ti.t).toFixed(2)} s.`);
    // (Not on a key with no answer: nobody was there to be thrown open.)
    } else if (v.verdict === "anticipation" && !none) notes.push(oracleRead.noBreak ? "Anticipation: the ball was out ahead of his moment, and he was ready for it." : "Anticipation: the ball was out before he broke. That's throwing a guy open.");
    else if (v.verdict === "early" && !view.credited(oracleRead)) notes.push(`Early: his moment was ${oracleRead.idealT.toFixed(2)} s.`);
    // (Where the card's reason or its tape says a shade early: the card shows when the ball left his hand, not when he pressed.)
    else if (v.verdict === "step" && (view.credited(oracleRead) || view.isAnswer(oracleRead))) notes.push(`A shade early: his moment was ${oracleRead.idealT.toFixed(2)} s and you pressed throw at ${(ti.commandT ?? ti.t).toFixed(2)} s.`);
  } else if (ti) {
    const w = state.knobs.rhythmWidth;
    const d = ti.beatDelta;
    const at = ti.windT !== undefined ? ti.commandT ?? ti.t : ti.t;
    const lateBy = at - state.lastBeat;
    if (d < -w && at < state.beats[0] - w) {
      checks.timing = "early";
      notes.push("Threw before the top of the drop. Fast is good; off-platform costs accuracy.");
    } else if (Math.abs(d) <= w || (d < 0 && at <= state.lastBeat) || lateBy <= w) checks.timing = "on";
    else {
      checks.timing = "late";
      checks.lateBy = lateBy - w;
      if (checks.lateBy > LATE) notes.push(`Late: released at ${at.toFixed(2)} s, ${lateBy.toFixed(2)} s after the last beat. Let your feet tell you when.`);
    }
  }

  // Decision: the read he chose against the key's answer. On the move the
  // key's study from the pocket says nothing of it: the field at the release
  // decides, as on a throw with no key.
  const moving = !!offSchedule && keyed;
  let openThen = null;
  if (ti && ti.readSnapshot) {
    const snap = ti.readSnapshot;
    const tgt = snap.find((s) => s.id === ti.targetId);
    const top = snap.reduce((m, s) => (s.open > m.open ? s : m), { open: 0 });
    const tOpen = tgt ? tgt.open : 0;
    // What the field at the release says of the man he threw to, key or no key.
    checks.picture = tOpen >= top.open && tOpen >= 0.45 ? "right" : tOpen >= Math.min(0.45, top.open) || top.open - tOpen <= 0.35 ? "sound" : "worse";
    if (moving) {
      // (On a risky screen the man left open is often a blocker.)
      const risky = ti.screen && ti.screen.zone !== "legal";
      if (!risky && top.id && top.id !== ti.targetId && state.byId[top.id]) openThen = state.byId[top.id].label;
    } else if (oracleRead) {
      checks.decision = { B: "right", A: "sound", C: "worse", T: "trap" }[view.tag(oracleRead)];
      if (view.tag(oracleRead) === "T") notes.push("That was the trap: he looked open, but a defender was sitting in his lane.");
    } else if ((best && (ti.targetId === best.id || (best.none && ti.targetId === best.openestId))) || (tOpen >= top.open && tOpen >= 0.45)) checks.decision = "right";
    else checks.decision = tOpen >= Math.min(0.45, top.open) || top.open - tOpen <= 0.35 ? "sound" : "worse";
    // Only the key's answer is the right read. The best of what was left on a
    // key with no answer isn't one (and isn't a worse read either), and a man
    // the key in force didn't study is no better than sound.
    if (moving) checks.decision = checks.picture;
    else if (none && oracleRead && oracleRead === view.lead && checks.decision !== "trap") checks.decision = "sound";
    else if (keyed && !oracleRead && checks.decision === "right") checks.decision = "sound";
    // Against pressure, the designated hot throw is always a sound decision.
    const hotVsPressure = ti.targetId === state.hotId && (COVERAGES[state.coverageKey].pressure || (state.protection && state.protection.free.length));
    // (With a key the key decides: a hot throw it found clearly worse isn't praised.)
    if (hotVsPressure && (moving || !(oracleRead && (view.tag(oracleRead) === "C" || view.tag(oracleRead) === "T")))) {
      if (checks.decision === "worse" || checks.decision === "trap") checks.decision = "sound";
      // (Nor one thrown off its beat.)
      if (moving || !oracleRead || checks.keeps) notes.push("Hot throw against pressure: that's where the ball goes when they bring one more than you can block.");
    }
    if (checks.decision === "worse" && tgt && top.id !== tgt.id && top.open - tOpen > 0.35 && !(an && an.reads.length)) notes.push(`${state.byId[top.id].label} was the open man at release.`);
  }
  // With a key, its answer decides; the mesh read only grades an unkeyed throw.
  if (optionRead === "wrong" && !oracleRead) checks.decision = checks.decision === "trap" ? "trap" : "worse";

  // Playbook signatures.
  const bk = state.book;
  if (bk && ti) {
    // One verdict on timing a card: when the read's own beat note speaks (a beat early or late, the step, anticipation), this line stays off.
    if (bk.mechanics.includes("timingPurity") && !offSchedule && checks.timing === "on" && (!checks.verdict || checks.verdict === "on") && Math.abs(ti.beatDelta ?? 9) <= state.knobs.rhythmWidth) notes.push("Rhythm: on the beat, the way this offense is built.");
    // The note is all this mechanic adds: the answer key decides which read is right, and no playbook credit sits on
    // top of it. It is for the dagger as the answer. Beside a card that names another man as the answer (the dagger a
    // sound read, or a throw the key didn't study), it would praise a "better answer" that wasn't.
    if (bk.mechanics.includes("betterAnswer") && state.concept === "daggerStick" && state.byRole.b1 && ti.targetId === state.byRole.b1.id && checks.decision === "right" && (!best || best.id === ti.targetId)) {
      notes.push("Better answer: you reset past the stick to the dagger behind it.");
    }
  }

  if (free && ti) notes.push(...feetNotes(state, checks, !!offSchedule));

  // (He picks the man, not the aim point or the ball: no advice he can't follow.)
  if (state.ball && state.ball.windDrift > 1.5) notes.push(`The wind moved it ${state.ball.windDrift.toFixed(1)} yards.`);

  // Accuracy: a miss is his only when his own error (pressure he could have
  // fixed, feet, eyes) moved it. Keyed throws ignore it (throwGrade).
  // (On the move there is no beat, and the grade comes from the throw.)
  const onTime = offSchedule ? null : onTimeAnswer(state, an, ti, view);
  const own = ownError(state, !!inside);
  const missed = (r.kind === "incomplete" && MISSES.has(r.why)) || (r.kind === "int" && state.catchInfo && state.catchInfo.kind === "int" && own);
  checks.accuracy = missed && own ? "miss" : "on";

  if (r.kind === "int") {
    notes.unshift(checks.verdict === "step" && view.credited(oracleRead) ? stepPickNote(state, oracleRead, checks.rushed) : intNote(state, !(free && offSchedule && !held)));
    const g = done("Pick", { kind: "throw", onTime, optionRead, offSchedule, openThen });
    if (g.play !== null && g.play > -1 && !offSchedule && oracleRead && oracleRead.int < DANGER_INT) {
      g.notes.push(`Graded on the decision (${pct(oracleRead.int)} pick risk on that read), not the bounce: not a danger play.`);
    }
    return g;
  }
  if (r.kind === "complete") {
    const y = r.yards;
    // (Not on the key's answer where the release keeps its worth: on time, or a hair late.)
    const keptAnswer = !!oracleRead && !!checks.keeps && view.answers.includes(oracleRead);
    // (On a key with no answer the fact stands, and the advice doesn't: the card has said no throw past it was there.)
    if (!r.td && y > 0 && y < state.togo && state.down >= 3 && !onTime && !keptAnswer) notes.push(`Short of the sticks on ${state.down === 3 ? "3rd" : "4th"} down.${none ? "" : " Throw it past the line to gain."}`);
    if (r.td) notes.unshift("Touchdown!");
    else if (y >= state.togo) notes.unshift(`Moves the chains: +${y.toFixed(0)}.`);
    else if (state.down <= 2 && y >= successYards(state)) notes.unshift(`On schedule: +${y.toFixed(0)} on ${state.down === 1 ? "1st" : "2nd"} and ${Math.round(state.togo)}.`);
    else if (Math.round(y) === 0) notes.unshift("No gain.");
    else if (y < 0) notes.unshift(`Loss of ${Math.abs(Math.round(y))}.`);
    else notes.unshift(`Gain of ${y.toFixed(0)}.`);
    return done(null, { kind: "throw", onTime, optionRead, offSchedule, openThen });
  }
  // Not completed. The right read on time keeps its grade; the card says so.
  const said = `${READ_RESULT[r.why] || "Incomplete"}.`;
  // (On a key with no answer there is no read's worth to keep: it is 0 caught or not.)
  const onTimeNote = !onTime ? null : checks.verdict === "step" ? said : none ? `The best of what was left, on time. ${said} Graded the same caught or not.` : `Right read, on time. ${said} Graded as the read.`;
  if (onTimeNote) notes.unshift(onTimeNote);
  // (Not on a key with no answer: the pages' lower third tags this "Right read", and nothing there is one.)
  if (onTime && checks.verdict !== "step" && !none) gradedAsRead = { result: { kind: r.kind, why: r.why || null, yards: r.yards } };
  const g = done(null, { kind: "throw", onTime, optionRead, offSchedule, openThen });
  // The film room calls the man open at the release, and a defender stopped
  // the ball: the note says who, and that he got there while it was in the
  // air, so the two lines read as one story. (The film room's word is the
  // picture at the release and never follows the result.)
  const row = g.film ? g.film.find((f) => f.thrown) : null;
  const stop = row && row.word === "open" ? stoppedBy(state) : null;
  const clause = stop ? `${stop.word}: ${stop.who} ${stop.how} in the air.` : null;
  if (onTimeNote) {
    if (clause) notes[notes.indexOf(onTimeNote)] = onTimeNote.replace(said, clause);
    return g;
  }
  // (Once the grade is known: a throw the card marks down isn't absolved by what the receiver did with it.)
  const saved = r.savedPick && !offSchedule;
  const plain = incNote(saved || !r.savedPick ? r : { ...r, savedPick: false }, state, g.play < 0 || !!(free && checks.feet.fault), g.release);
  if (!clause) notes.unshift(plain);
  else if (saved) notes.unshift(plain.replace("the defender got a hand on it", `${stop.who} got a hand on it in the air`));
  else notes.unshift(`${clause}${r.why === "tipped" && eyesAreHis(state) ? " Move him with your eyes." : ""}`);
  return g;
}

// The defender who stopped a ball that wasn't caught, as the note names him:
// the man who tipped it in flight, or the man closing on the catch as the
// ball came down (ball.js closingDistance, the catch's own measure; the snap
// stands as it was when the ball arrived). Null when no defender did.
function stoppedBy(state) {
  const r = state.result;
  if (!r || r.kind !== "incomplete") return null;
  if (r.why === "tipped") {
    const who = namedDefender(state.byId[r.by]);
    return who ? { word: READ_RESULT[r.why], who, how: "got a hand on it" } : null;
  }
  if (r.why !== "contested" && r.why !== "broken up") return null;
  const ci = state.catchInfo;
  if (!ci || !ci.P) return null;
  const reach = CATCH_REACH_T * arrivalShare(ci.P.y - state.los);
  let near = null;
  let least = Infinity;
  for (const d of state.defense) {
    if (d.rush && d.rush.phase !== "dropped") continue;
    const e = closingDistance(d, ci.P, reach, ci.rec);
    if (e < least) [least, near] = [e, d];
  }
  const who = namedDefender(near || ci.def);
  return who ? { word: READ_RESULT[r.why], who, how: "closed on it" } : null;
}

// An unsound beat is -0.5, and a danger play when the key's throws there are
// picked DANGER_INT or more (the sound cutoffs are read-ladder.js's).
const DANGER_INT = 0.4;
const WORSE_INT = 0.6;
// The later beat a late throw is judged at: the read's other beat when that
// is the later one, else the moment studied for the grade only.
const laterBeat = (rd) => (rd.other && rd.other.t > rd.idealT ? rd.other : rd.later);
const beatMinus = (o) => (o.int >= WORSE_INT ? -1.5 : o.int >= DANGER_INT ? -1 : -0.5);
// The unsound earlier beat of a read, if it has one.
const unsoundBefore = (rd, need) => (rd.other && rd.other.t < rd.idealT && !soundBeat(rd, need) ? rd.other : null);

// Whether a late throw is a danger play: pressed more than LATE_DANGER past
// its window (read-ladder.js). For a low-risk checkdown the time runs from
// the end of the progression at the earliest (dangerLateBy), until a
// defender has got to him (check-track.js): "shut" in that last case.
function farLate(state, checks, rd, view) {
  if (!(checks.lateBy > LATE_DANGER)) return false;
  const ti = state.throwInfo;
  const t = ti.commandT ?? ti.t;
  if (dangerLateBy(state, rd, t, view) > LATE_DANGER) return true;
  if (!CHECK_TRACK.on) return false;
  if (checkShut(state, rd, t, view) !== null) return "shut";
  // (Spared on how he stood at the press: the film room doesn't call him
  // tight or covered for what the picture says as the ball leaves.)
  const x = ti.readSnapshot && ti.readSnapshot.find((s) => s.id === ti.targetId);
  if (x && FILM_WORDS.indexOf(filmRead(x.open, x.depth).word) > 1) checks.spared = true;
  return false;
}

// A ball a defender got to without catching it.
const defended = (r) => r.kind === "incomplete" && (r.why === "broken up" || r.why === "tipped");

// Incompletions that are the thrower's miss, not the receiver's or the defender's.
const MISSES = new Set(["off target", "overthrown", "uncatchable", "out of bounds"]);


// The play grade, from -2 to +2 in half points, with the reason for it.
// Returns { value, why, kind } (value null on a called handoff).
function playGrade(state, checks, ctx) {
  const out = (value, why) => ({ value: value === null ? null : clamp(Math.round(value * 2) / 2, -2, 2), why, kind: ctx.kind });
  let raw = checks.feet ? freeGrade(state, checks, ctx, out) : rawPlayGrade(state, checks, ctx, out);
  if (raw.value !== null && raw.value > ctx.bustCap) raw = out(ctx.bustCap, `${raw.why.replace(/\.$/, "")}, but worth no more than the ${signed(ctx.bustCap)} the answer was worth as called.`);
  if (!state.clockCtx) return raw;
  let g = applyClockDecision(state, raw, ctx, out);
  // An escape excuses the hold, but a sack that ends the game still costs.
  if (checks.feet && raw.why === FEET_WORDS.escaped && g === raw) {
    const late = applyClockDecision(state, { ...raw, value: -1 }, ctx, out);
    if (late.why !== raw.why) g = late;
  }
  // (Where the clock gives the reason, his feet didn't.)
  if (checks.feet && checks.feet.fault && g.why !== raw.why && !g.why.startsWith(raw.why)) Object.assign(checks.feet, { fault: null, cost: 0 });
  return g;
}

function rawPlayGrade(state, checks, ctx, out) {
  const r = state.result;
  const ti = state.throwInfo;
  const presnapPlus = checks.presnap > 0 ? 0.5 : 0;
  const lift = (v, why) => (presnapPlus && v >= 0 && v < 2 ? out(v + presnapPlus, `${why} And the call at the line beat the look.`) : out(v, why));
  switch (ctx.kind) {
    case "handoff":
      return out(null, "A called run: nothing of the quarterback's to grade.");
    case "killRun": {
      const box = state.box;
      if (!box) return out(0, "Checked into the run: the expected play.");
      const extra = box.inBox - box.blockers;
      if (extra < 0) return out(0.5, `Good check to the run: light box (${box.inBox} in the box against ${box.blockers} blockers).`);
      if (extra === 0) return out(0.5, `Good check to the run: you had hats for them (${box.inBox} in the box against ${box.blockers} blockers).`);
      if (extra === 1) return out(0, `Even check to the run: ${box.inBox} in the box against ${box.blockers} blockers, one extra hat to beat.`);
      return out(-0.5, `${state.killed ? "Killed" : "Checked"} into a loaded box: ${box.inBox} in the box against ${box.blockers} blockers.`);
    }
    case "delay":
      return out(-0.5, "Delay of game: the clock is his.");
    case "give":
    case "keep": {
      if (ctx.kind === "keep" && ranBack(state)) return ranBackGrade(state, out);
      if (ctx.optionRead === "wrong") return out(-0.5, "The wrong read at the mesh.");
      if (ctx.kind === "keep" && r.yards >= state.togo) return lift(0.5, `The right read, and he kept it for the ${r.td ? "touchdown" : "first down"}.`);
      return lift(0, "The right read at the mesh: the expected play.");
    }
    case "sack": {
      const sack = sackGrade(state, checks, ctx);
      const back = retreated(state);
      if (!back) return sack;
      const value = back >= 15 ? -2 : back >= 10 ? -1.5 : -1;
      if (sack.value <= value) return sack;
      return out(value, `Backed up ${back} yards behind his drop and took a ${Math.round(-r.yards)}-yard loss.${r.fumble ? " And the ball came out." : ""}`);
    }
    case "scramble": {
      if (ranBack(state)) return ranBackGrade(state, out);
      const left = ctx.offSchedule && !leftUnderPressure(state);
      const gain = r.td && r.yards >= 10 ? 1 : r.yards >= state.togo ? 0.5 : 0;
      // (A score says it scored: under 10 yards it is worth what a first down is, and it is still a touchdown.)
      const what = gain >= 1 ? "Made a play with his legs: a touchdown run." : gain ? `Made a play with his legs: the ${r.td ? "touchdown" : "first down"}.` : "A scramble: the expected play.";
      if (ctx.none) return out(0, `${noAnswerWords(state)}: ${gain ? what.charAt(0).toLowerCase() + what.slice(1) : "a scramble is the expected play."}`);
      if (passedUp(state, ctx)) return afterTheAnswer(state, ctx, out, gain, what);
      if (left) return capped(state, ctx, out, gain - 0.5, `Left a clean pocket with the play still on.${gain ? ` ${what}` : ""}`);
      return capped(state, ctx, out, gain, what);
    }
    case "away": {
      const answer = !ctx.none && ctx.an && ctx.view.lead;
      // (With no good answer there was nothing to hold it past: throwing it away is the expected play.)
      if (ctx.none) return out(0, `${noAnswerWords(state)}: throwing it away is the expected play.`);
      if (passedUp(state, ctx)) return afterTheAnswer(state, ctx, out, 0, "Then threw it away.");
      if (ctx.offSchedule) {
        if (!leftUnderPressure(state)) return out(-0.5, `Left a clean pocket and threw it away.${answer && answer.value >= ANSWER_WORTH ? ` ${state.byId[answer.id].label} was the answer.` : ""}`);
        return out(0, "Got outside under pressure and threw it away: the expected play.");
      }
      if (ti.pressure === "clean" && answer && answer.value >= ANSWER_WORTH) return out(-0.5, `Threw it away from a clean pocket. ${state.byId[answer.id].label} was the answer.`);
      return out(0, "Threw it away under pressure: the expected play.");
    }
    default:
      if (ctx.offSchedule && ctx.an && ctx.an.reads.length) {
        // On the move: what the throw is worth as an unkeyed throw, then the hold and the cap.
        const t = unkeyedThrow(state, checks, ctx, out, out);
        if (passedUp(state, ctx)) return afterTheAnswer(state, ctx, out, t.value, t.why);
        return capped(state, ctx, out, t.value, t.why);
      }
      return throwGrade(state, checks, ctx, out, lift);
  }
}

// ------------------------------------------------------------ free scrambling
// Graded only on a snap the player steered under setup.freeScramble
// (free-scramble-throw.js). Every sentence added here is in FEET_WORDS.
//   A pocket step, then the right read on time: full credit, never picked.
//   The same while running hard in a clean pocket: half a point off a plus,
//     never below 0, and still never picked. Under pressure, full credit.
//   Off schedule the key's study no longer holds and nothing is protected.
//     Only a completion earns a plus, and never more than the answer.
//   Leaving a clean pocket early costs half a point whatever follows.
//   A late throw after escaping the rush inside the pocket is graded as one
//     after escaping outside it, worth 0 at most (escapeInside, escapeThrow).
//   Sacked after running into a rusher, cutting his drop short, drifting back
//     or wandering in the pocket: half a point. After escaping pressure, out
//     of the pocket or inside it, the hold is timed at the commitment, unless
//     he stood still after escaping inside it.
//   Sacked after breaking out of his drop and running on: one half point.
//     Moved away from a rush he saw in the drop: no worse than standing.
export const FEET_WORDS = {
  hard: "Threw on the run in a clean pocket.",
  hardNear: "Broke into a run before the rush came.",
  left: "Left a clean pocket with the play still on.",
  missed: "Incomplete on the move: the expected play.",
  missedSet: "Incomplete off schedule: the expected play.",
  missedDodge: "Incomplete after escaping the rush: the expected play.",
  dodged: "Escaped the rush in the pocket and got it out: the expected play.",
  dodgeNote: (who, away, t) => `${who} was ${away} s from you when you moved at ${t} s.`,
  into: "Ran into the defense from a clean pocket.",
  leftSack: "Left a clean pocket with the play still on and was sacked.",
  short: (n) => `Cut his drop ${n} yards short before the sack.`,
  drift: (n) => `Drifted ${n} yards behind his drop before the sack.`,
  circle: (n) => `Wandered ${n} yards around the pocket before the sack.`,
  escaped: "Escaped pressure, then was run down.",
  noneLeft: "No good answer was there, so you took off and threw on the move.",
  across: "You threw across your body on the run. That throw misses more often.",
  back: "You threw on the retreat. That throw misses more often.",
  intoNote: "You ran toward the defense from a clean pocket. Set your feet and throw.",
  shortNote: "You broke off your drop early. Take the full drop and let the play develop.",
  driftNote: "You gave ground in the pocket. Climb or get out to the side.",
  circleNote: (n) => `You covered ${n} yards wandering in the pocket. Reset and get rid of it.`,
};

const yardsOf = (v) => Math.round(v);

// What the card reads of his feet. `fault`: what they cost him, or null.
function feetFacts(state, inside = null) {
  const ti = state.throwInfo;
  const run = (ti && ti.run) || null;
  const off = !!inside || freeOff(state);
  const c = inside || (off ? commitment(state) : null);
  const m = state.free.footwork || null;
  return {
    off,
    inside: !!inside,
    leftAt: c ? c.t : null,
    pressed: c ? pressed(c) : null,
    gait: run ? run.gait : null,
    way: run ? run.way : null,
    speed: run ? run.speed : 0,
    boot: !!(run && run.boot),
    drift: m ? m.drift : 0,
    path: m ? m.path : 0,
    circled: circled(state),
    cutAt: null,
    fault: null,
    cost: 0,
  };
}

function feetNotes(state, checks, off) {
  const run = state.throwInfo.run;
  const k = checks.feet;
  const out = [];
  if (run && run.gait === "run" && !run.boot && state.result.kind !== "complete") {
    if (run.way === "across") out.push(FEET_WORDS.across);
    if (run.way === "back") out.push(FEET_WORDS.back);
  }
  if (!off && checks.timing === "late" && checks.lateBy > LATE) {
    if (k.circled) out.push(FEET_WORDS.circleNote(yardsOf(k.path)));
    else if (k.drift >= THROW.drift) out.push(FEET_WORDS.driftNote);
  }
  return out;
}

// His own error under free scrambling. A pocket step's is too small to
// charge, and after escaping pressure neither the rush nor running with the
// flow is his fault.
function freeError(state, inside) {
  const b = state.ball;
  if (!b || !b.error) return false;
  const run = state.throwInfo && state.throwInfo.run;
  const escaped = inside || (freeOff(state) && pressed(commitment(state)));
  return b.error.parts.some((p) => {
    if (!PLAYER_ERROR.has(p.label)) return false;
    if (!run) return true;
    if (p.label === "resetting feet" || (run.boot && p.label === run.label)) return false;
    if (escaped && (p.label === "pressure" || p.label === "hit as he threw" || p.label === "throwing on the run")) return false;
    return true;
  });
}

function freeGrade(state, checks, ctx, out) {
  const k = checks.feet;
  const charge = (fault, cost) => {
    k.fault = fault;
    k.cost = cost;
  };
  const r = state.result;
  switch (ctx.kind) {
    case "sack":
      return freeSack(state, checks, ctx, out, charge);
    case "scramble":
    case "away": {
      const g = rawPlayGrade(state, checks, ctx, out);
      if (/^Left a clean pocket/.test(g.why)) charge("left", THROW.fault);
      else if (/^Held it/.test(g.why)) charge("held", 0.5);
      return g;
    }
    case "throw":
      break;
    default:
      return rawPlayGrade(state, checks, ctx, out);
  }
  if (!ctx.offSchedule) {
    const g = rawPlayGrade(state, checks, ctx, out);
    const run = state.throwInfo && state.throwInfo.run;
    if (!run || !run.needless || !(THROW.hardCost > 0) || !(g.value > 0)) return g;
    // (Only a read that kept its worth, or a throw with no key.)
    if (ctx.keyed && !checks.keeps) return g;
    const from = Math.min(g.value, ctx.bustCap);
    if (!(from > 0)) return g;
    const v = Math.max(0, from - THROW.hardCost);
    charge("hard", from - v);
    return out(v, `${g.why} ${run.near || state.throwInfo.hit ? FEET_WORDS.hardNear : FEET_WORDS.hard}`);
  }
  if (k.inside) return escapeThrow(state, checks, ctx, out, charge);
  const t = unkeyedThrow(state, checks, ctx, out, out);
  let gain = t.value;
  let what = t.why;
  if (gain > 0 && r.kind !== "complete") [gain, what] = [0, k.gait === "set" ? FEET_WORDS.missedSet : FEET_WORDS.missed];
  const plain = what.replace(/:? the expected play\.$/, ".");
  if (ctx.none) return gain < 0 ? out(gain, what) : out(0, `${noAnswerWords(state)}: the expected play.`);
  if (passedUp(state, ctx)) {
    charge("held", 0.5);
    return afterTheAnswer(state, ctx, out, gain, what);
  }
  if (!k.pressed) {
    charge("left", THROW.fault);
    const v = gain <= -1 ? gain - THROW.fault : Math.max(-0.5, gain - THROW.fault);
    return capped(state, ctx, out, v, `${FEET_WORDS.left} ${plain}`);
  }
  return capped(state, ctx, out, gain, what);
}

// The escape inside the pocket this snap is graded on, or null. A throw made
// from the pocket soon after he ran from the rush there, once the answer's
// moment has passed or on a key with no answer, is graded as one made after
// escaping outside. A throw that keeps its worth on the key never is.
function escapeInside(state, an, view, none) {
  const ti = state.throwInfo;
  const r = state.result;
  const run = ti && ti.run;
  if (!an || !run || !run.dodge || run.off || run.boot || ti.throwaway || r.savedPick) return null;
  if (r.kind !== "complete" && r.kind !== "incomplete" && r.kind !== "int") return null;
  const t = ti.commandT ?? ti.t;
  const rd = an.reads.find((x) => x.id === ti.targetId);
  if (rd && keepsWorthAt(verdictOf(state, an, rd, t, view))) return null;
  if (none) return run.dodge;
  return view.last && t > view.last.idealT + state.knobs.rhythmWidth + HELD_PAST ? run.dodge : null;
}

// That throw: graded as thrown, the hold timed when he moved, worth 0 at most.
function escapeThrow(state, checks, ctx, out, charge) {
  const t = unkeyedThrow(state, checks, ctx, out, out);
  const [gain, what] = t.value > 0 && state.result.kind !== "complete" ? [0, checks.feet.gait === "set" ? FEET_WORDS.missedDodge : FEET_WORDS.missed] : [t.value, t.why];
  if (ctx.none) return gain < 0 ? out(gain, what) : out(0, `${noAnswerWords(state)}: the expected play.`);
  if (passedUp(state, ctx)) {
    charge("held", 0.5);
    return afterTheAnswer(state, ctx, out, Math.min(gain, 0.5), what);
  }
  return gain > 0 ? out(0, FEET_WORDS.dodged) : out(gain, what);
}

function dodgeNote(state, at) {
  const from = at.rusherId ? state.byId[at.rusherId] : null;
  return FEET_WORDS.dodgeNote(from ? (from.num ? `No. ${from.num}` : from.label) : "The rush", rushAway(Math.min(at.ttc, 9), true), at.t.toFixed(2));
}

// The escape a sack followed, outside the pocket or inside it. Inside, one
// that drifted back, wandered about or ended in standing still is no escape.
function sackEscape(state, k) {
  if (k.off) return k.pressed ? commitment(state) : null;
  if (k.drift >= THROW.drift || k.circled || retreated(state)) return null;
  return dodgeHeld(state, downAt(state));
}

function freeSack(state, checks, ctx, out, charge) {
  const r = state.result;
  const k = checks.feet;
  const down = downAt(state);
  const fled = retreated(state) ? null : fledAt(state);
  if (fled) {
    // What a sack at that moment would have cost, and nothing for his feet.
    const g = sackGrade(state, checks, ctx, Math.max(fled.t, down - THROW.fleeFor));
    if (!/^Held it/.test(g.why)) {
      Object.assign(k, { leftAt: fled.t, pressed: true });
      if (!k.off && (g.value === 0 || sackGrade(state, checks, ctx).value !== g.value)) k.inside = true;
      if (g.value < 0) return g;
      if (!r.oob && !/^Not his: the ball/.test(g.why) && !ctx.none) return out(0, FEET_WORDS.escaped);
      if (k.off && g.why === "Run down outside the pocket.") return out(0, ctx.none ? `${noAnswerWords(state)}: the sack costs nothing.` : "The sack costs nothing.");
      return g;
    }
  }
  const m = state.free.footwork || null;
  const answer = ctx.an && ctx.view.last;
  const there = !ctx.none && (!answer || answer.value >= ANSWER_WORTH);
  // Cutting the drop well short is his doing unless the rush made him.
  const cut = there ? cutShort(state) : null;
  // After escaping pressure the hold is timed at the commitment, for as long
  // as THROW.escapeFor.
  const esc = cut ? null : sackEscape(state, k);
  const at = esc ? Math.max(esc.t, down - THROW.escapeFor) : down;
  let g = sackGrade(state, checks, ctx, at);
  // Broke out of his drop in good time and ran on: one charge for that.
  const broke = there && !esc && /^Held it/.test(g.why) && !retreated(state) ? brokeAt(state) : null;
  const early = broke !== null && (cut || (k.off && !k.pressed)) ? sackGrade(state, checks, ctx, Math.max(broke, down - THROW.brokeFor)) : null;
  if (early && !/^Held it/.test(early.why)) g = early;
  // (A sack charged to the protection either way owes nothing to the escape.)
  if (esc && !k.off && (g.value === 0 || /^Held it/.test(g.why) || sackGrade(state, checks, ctx).value !== g.value)) Object.assign(k, { inside: true, leftAt: esc.t, pressed: true });
  const back = retreated(state);
  const backValue = back >= 15 ? -2 : back >= 10 ? -1.5 : -1;
  const backed = () => {
    charge("back", -backValue);
    return out(backValue, `Backed up ${back} yards behind his drop and took a ${Math.round(-r.yards)}-yard loss.${r.fumble ? " And the ball came out." : ""}`);
  };
  if (g.value < 0) {
    if (back && g.value > backValue) return backed();
    if (/^Held it/.test(g.why)) {
      charge("held", -g.value);
      // (Out of the pocket before the hold began: he kept it out there.)
      if (k.off && !passedUp(state, ctx)) k.early = true;
    }
    return g;
  }
  if (back) return backed();
  const lost = r.fumble ? " And the ball came out." : "";
  if (there) {
    const cost = THROW.fault * (r.fumble ? 2 : 1);
    const clean = k.off ? !k.pressed : !!(m && m.go && !pressed(m.go));
    const then = atContact(state);
    if ((clean && ranInto(then, r.by)) || (!k.off && !esc && climbed(then))) {
      charge("into", cost);
      return out(-cost, `${FEET_WORDS.into}${lost}`);
    }
    if (k.off && !k.pressed) {
      charge("left", cost);
      return out(-cost, `${FEET_WORDS.leftSack}${lost}`);
    }
    if (cut) {
      charge("short", cost);
      k.cutAt = cut.t;
      return out(-cost, `${FEET_WORDS.short(yardsOf(cut.short))}${lost}`);
    }
    if (!k.off && k.drift >= THROW.drift && Math.round(-r.yards) > 0) {
      charge("drift", THROW.fault);
      return out(-THROW.fault, FEET_WORDS.drift(yardsOf(k.drift)));
    }
    if (!k.off && k.circled) {
      charge("circle", THROW.fault);
      return out(-THROW.fault, FEET_WORDS.circle(yardsOf(k.path)));
    }
  }
  if (esc && !r.oob && !/^Not his: the ball/.test(g.why) && !ctx.none) return out(0, FEET_WORDS.escaped);
  // (Left clean with no answer to leave: the plain reason.)
  if (k.off && g.why === "Run down outside the pocket.") return out(0, ctx.none ? `${noAnswerWords(state)}: the sack costs nothing.` : "The sack costs nothing.");
  return g;
}

function freeSackNote(state, answer, k) {
  const n = sackNote(state, answer);
  return k.fault !== "held" && (k.off || k.inside || k.fault) && /You got to the last beat/.test(n) ? `Sacked at ${downAt(state).toFixed(2)} s.` : n;
}

function freePocketNote(state, k, g) {
  if (k.fault === "into") return FEET_WORDS.intoNote;
  if (k.fault === "left") return scrambleNote(state);
  if (k.fault === "short") return FEET_WORDS.shortNote;
  if (k.fault === "drift") return FEET_WORDS.driftNote;
  if (k.fault === "circle" || (!k.off && k.circled && k.fault === "held")) return FEET_WORDS.circleNote(yardsOf(k.path));
  if (!k.off && k.fault === "held" && k.drift >= THROW.drift) return FEET_WORDS.driftNote;
  // (A sack charged to the protection keeps the advice on it.)
  if (k.inside && (g.play === 0 || k.fault === "held")) return dodgeNote(state, fledAt(state) || dodgeAt(state, downAt(state)));
  return pocketNote(state);
}

// A runner the player steered backward (engine.js state.steered) and who
// finished behind the line: the whole yards of that loss he ran back himself.
// A runner only tackled where he was, or never steered, is charged nothing.
const RAN_BACK_NOTE = "Once you're a runner, take the yards in front of you or go down.";
function ranBack(state) {
  const r = state.result;
  if (!state.setup.scramble || !state.steered || r.kind !== "scramble" || r.td || r.yards >= 0) return 0;
  return Math.round(Math.min(-r.yards, -contactYards(state), state.steered.gaveBack));
}

// Sacked well behind his drop after the player steered him back there: the
// whole yards he gave up. A few yards of drift in the pocket cost nothing.
const RETREAT_FROM = 6;
function retreated(state) {
  const r = state.result;
  if (!state.setup.scramble || !state.steered || r.kind !== "sack") return 0;
  const drop = state.setPoint || state.dropTarget;
  const back = Math.round(Math.min(drop.y - (state.los + contactYards(state)), state.steered.retreated));
  return back >= RETREAT_FROM ? back : 0;
}

// The more ground he gave away, the worse the grade. From 4 yards it costs
// what a sack he held too long does.
function ranBackGrade(state, out) {
  const lost = Math.round(-state.result.yards);
  const own = ranBack(state);
  const yards = `${lost} yard${lost === 1 ? "" : "s"}`;
  if (state.los + state.result.yards <= 0 && own >= 4) return out(-2, `Ran backward into his own end zone, a loss of ${yards}.`);
  const value = own >= 15 ? -2 : own >= 8 ? -1.5 : own >= 4 ? -1 : -0.5;
  return out(value, `Ran backward with the ball for a loss of ${yards}.`);
}

// A read thrown at a beat the key studied and found unsound: -0.5, or a
// danger play when the key's throws there are picked DANGER_INT or more, and
// the card says which way he missed and who was there. The read is graded,
// not the catch: caught anyway, the grade stands and the note says he got
// away with it.
const ROLE_WORDS = { MIKE: "the Mike", WILL: "the Will", SAM: "the Sam", NB: "the nickel", DIME: "the dime", LCB: "the corner", RCB: "the corner", FS: "the safety", SS: "the safety" };
// A defender as a note names him. (A lineman who dropped out has a word here too.)
const namedDefender = (d) => (d ? ROLE_WORDS[d.role] || { LE: "the end", RE: "the end", LDT: "the tackle", RDT: "the tackle" }[d.role] || "a defender" : null);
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
  if (answer === rd) return `The best of what was left: the ${routeWord(state, rd)} is caught ${pct(rd.comp)} of the time.`;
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
  if (cap < 0 && defended(r)) return out(Math.min(cap, -1), `${when}. His first beat was too early as well, and a defender got to it. A danger play.`);
  if (cap <= -1) return out(cap, `${when}. His first beat was too early as well: ${pct(before.int)} of throws there are picked. A danger play.`);
  // (This far ahead "wait a beat" would land him on the unsound beat: say where the throw is.)
  if (cap < 0) return out(cap, `${when}. His first beat was too early as well: the throw is a beat later, at ${rd.idealT.toFixed(2)} s.`);
  return out(0, `${when}: the expected play.`);
}

// The step between an unsound earlier beat and the sound part of the window:
// 0 whatever became of the ball. Picked, or with a defender on it (broken up,
// tipped, or knocked loose at the catch), the card doesn't call that the
// expected play.
// (Rushed: thrown well ahead of his break, or before the passer's feet were set.)
const RUSHED_WHY = { break: "too far ahead of his break", feet: "before your feet were set" };
function stepWhy(state, isAnswer, rushed = null) {
  const r = state.result;
  const what = rushed ? `${isAnswer ? "A" : "A sound read, a"} shade early, ${RUSHED_WHY[rushed]}` : isAnswer ? "Between the beats, a shade before he came clear" : "A sound read, between the beats, a shade before he came clear";
  return r.kind === "int" || defended(r) || r.why === "contested" ? `${what}.` : `${what}: the expected play.`;
}

function throwGrade(state, checks, ctx, out, lift) {
  const rd = ctx.oracleRead;
  if (!rd && ctx.keyed && !ctx.offSchedule) return unstudied(state, checks, ctx, out);
  if (!rd || ctx.offSchedule) return unkeyedThrow(state, checks, ctx, out, lift);
  // A keyed read is graded from what the key knows about it at its moment,
  // never from the dice: the answer is worth what its throw is worth, and no
  // other read is worth more. He controls the decision and the timing, not
  // the ball, so where it lands never moves the grade: only a late release
  // or a missed call at the line does.
  // (An answer earns its own throw's worth: on a key with two, each its own.
  // Any other read is held to the answer worth most.)
  const answer = ctx.view.lead;
  const isAnswer = ctx.view.isAnswer(rd);
  const tag = ctx.view.tag(rd);
  const top = isAnswer ? thrownWorth(state, rd) : readWorth(state, ctx.view.top);
  const v = checks.verdict;
  // The answer and a sound read climb one ladder (beatVerdict): the throw it
  // was before anything the key studied, what the key knows at a beat it
  // found unsound, the step, then the read's worth.
  const credited = tag === "B" || tag === "A";
  if (credited && v === "early") return earlyThrow(state, checks, ctx, out, rd, BEAT_SHARE * answer.value, isAnswer);
  let g;
  let why;
  if (credited && (v === "earlyBeat" || v === "lateBeat" || v === "lateGone")) {
    [g, why] = unsoundBeat(state, rd, v === "earlyBeat" ? "early" : "late", isAnswer);
    // (The card says a defender had him: the film room doesn't call him open.)
    checks.beatMinus = true;
  }
  else if (credited && v === "step") [g, why] = [0, stepWhy(state, isAnswer, checks.rushed)];
  else if (isAnswer) [g, why] = [top.value, `${beatWords(v)}${top.why}`];
  else if (rd.int >= 0.6) [g, why] = [-1.5, `${pct(rd.int)} of these throws are picked. A danger play.`];
  else if (rd.int >= 0.4) [g, why] = [-1, `${pct(rd.int)} of these throws are picked. A danger play.`];
  else if (tag === "C") [g, why] = [-0.5, betterRead(state, answer, rd)];
  else {
    const own = thrownWorth(state, rd);
    [g, why] = own.value > top.value ? [top.value, `${beatWords(v)}A sound read, worth no more than the answer's ${signed(top.value)}.`] : [own.value, `${beatWords(v)}A sound read. ${own.why}`];
  }
  // On a key with no answer nothing is a plus: the best of what was left,
  // thrown on time, is the expected play. A minus stays a minus.
  if (ctx.none && g > 0) [g, why] = [0, isAnswer ? `${noAnswerWords(state)}. ${state.byId[rd.id].label} was the best of what was left: the expected play.` : `${noAnswerWords(state)}: the expected play.`];
  const wrong = [];
  // Past the window and no longer keeping its worth (checks.keeps): late.
  const far = farLate(state, checks, rd, ctx.view);
  if (v === "late" && !checks.keeps) wrong.push(["late", far ? 1 : 0.5]);
  // A call the key needs is part of the answer, missed even if the pocket held.
  if (checks.presnap < 0 && (ctx.an.calls || state.pressure.level !== "clean" || state.throwInfo.hit)) wrong.push(["missed the call at the line", 0.5]);
  if (wrong.length) {
    // Minor faults don't add up past -0.5; -1 and below is a danger play (the
    // key's pick chance, or a throw more than LATE_DANGER late).
    const sum = Math.min(g, 0) - wrong.reduce((s, [, d]) => s + d, 0);
    const danger = g <= -1 || (checks.timing === "late" && far);
    const v = danger ? sum : Math.max(-0.5, sum);
    // Once late the grade only falls: past a later beat the key found
    // unsound, never better than that beat's minus.
    const gone = credited && checks.verdict === "late" && !checks.keeps ? laterBeat(rd) : null;
    if (gone && (gone === rd.other || laterMoment(state, rd, isAnswer ? rd : answer, ctx.view)) && !soundAt(gone, BEAT_SHARE * answer.value) && beatMinus(gone) < v) {
      const [floor, said] = unsoundBeat(state, rd, "late", isAnswer);
      return out(floor, said);
    }
    const list = wrong.map(([w]) => w).join(", ");
    const shut = far === "shut" && wrong[0][0] === "late" ? " A defender had already closed on the back." : "";
    return out(v, `${list.charAt(0).toUpperCase()}${list.slice(1)}.${shut}${v <= -1 ? " A danger play." : ""}${g < 0 ? ` ${why}` : ""}`);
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


// A key made under his calls at the line (engine.js keyUnderCalls: not the
// snap's own, which the Daily drew) that has no answer (engine.js answerRead,
// by the Daily's own tests: key-answer.js keyHasAnswer).
const noAnswer = (state) => keyFits(state) && !!state.keyUnderCalls && !answerRead(state);
// "No good answer after the kill", for the reason line and the box.
export function noAnswerWords(state) {
  const under = callsWords(state);
  return `No good answer${under ? ` ${under}` : ""}`;
}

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
// The box's line on what his calls cost, where it names the snap's answer as
// called: "As called the answer was Y on the corner, worth +1.5." Where that
// man is a back or tight end his max protect keeps in, it says so: that is
// where the answer went. (Not after a kill or an audible: "as called" is then
// the play before it, and its answer isn't what max protect took.)
function calledLine(state, called, was) {
  const p = state.byId[called.id];
  const keptIn = state.maxProtect && !state.killed && !state.audibled && p.routeKey === "block";
  return `As called the answer was ${p.label} on the ${ROUTES[called.route] ? ROUTES[called.route].name.toLowerCase() : "route"}, worth ${playText(was)}.${keptIn ? " Your max protect kept him in to block." : ""}`;
}
// What the answer as called was worth, on a snap whose huddle call was busted
// (engine.js `bust`): the most anything on it grades. Infinity otherwise,
// and once a kill or an audible has replaced that play.
function bustCapOf(state) {
  const k = state.calledKey;
  if (!state.huddleBust || !state.keyUnderCalls || !k || !k.reads.length) return Infinity;
  const moved = state.snapInMotion && k.inMotion && k.inMotion.reads.length ? readWorth(state, k.inMotion.reads[0]).value : -Infinity;
  return Math.max(readWorth(state, k.reads[0]).value, moved);
}
// His calls at the line that changed the play, as the answer box names them:
// "after the kill", "with max protect on", "after the audible, with H on a
// hot route". A hard count or a dummy call is named only when nothing else was
// called (they change the snap's dice, not the play).
function callsWords(state) {
  const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0]);
  const label = (id) => (state.byId[id] ? state.byId[id].label : "a man");
  const after = [];
  if (state.huddleBust && state.busted) after.push("the busted call");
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
function ceilingOf(state, view = null) {
  if (view && view.clockMode) {
    if (view.clockNoAnswer) return 0;
    return view.top ? readWorth(state, view.top).value : null;
  }
  const an = state.analysis;
  const k = state.calledKey;
  // (A down keyed at the line with no key of its own, a replay, and no answer: nothing on it grades above the expected play.)
  if (noAnswer(state) && !k) return 0;
  if (!state.keyUnderCalls || !k) return an && an.reads.length ? Math.max(readWorth(state, an.reads[0]).value, waitedFor(state, an)?.value ?? -Infinity) : null;
  // (Under his calls: the answer worth most, where the key has two.)
  const under = answerRead(state) ? keyView(state, an).top : null;
  const waited = under && state.setKey && keyHasAnswer(state.setKey, { atTheLine: true }) ? waitedFor(state, an)?.value ?? -Infinity : -Infinity;
  const moved = state.snapInMotion && k.inMotion && k.inMotion.reads.length ? readWorth(state, k.inMotion.reads[0]).value : -Infinity;
  const called = k.reads.length ? readWorth(state, k.reads[0]).value : -Infinity;
  const best = Math.min(bustCapOf(state), Math.max(under ? readWorth(state, under).value : -Infinity, waited, called, moved));
  return best === -Infinity ? null : best;
}

// Snapped in jet motion: the set key's answer and its worth, when it was
// worth more than the in-motion key's.
function waitedFor(state, an) {
  const k = state.snapInMotion && an && an === state.analysis ? state.setKey : null;
  const rd = k && k.reads[0];
  if (!rd || !an.reads.length) return null;
  const value = readWorth(state, rd).value;
  return value > readWorth(state, keyView(state, an).top).value ? { rd, value } : null;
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
  const intoDefender = r.kind === "int" || (!ctx.onTime && defended(r) && (g < 0 || late));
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
  const room = windowAt(state, ci, !!ctx.inside);
  const pressured = ti.pressure !== "clean" || !!ti.hit;
  // Out of the pocket there's no beat to be on time to; "on the money" only
  // for a ball he could catch.
  const when = ctx.offSchedule ? "on the move" : "on time";
  const how = r.kind === "complete" || r.why === "dropped" ? `${when} and on the money` : when;
  const rung = rungOf(air, room, air >= state.togo || goal);
  let v = rung.value;
  let why = v >= 1 ? `A dime: ${Math.round(air)} yards in the air, ${how}.`
    : v > 0 ? `Through the sticks in the air: ${Math.round(air)} yards, ${how}.`
    : air >= LADDER.sticks ? `${Math.round(air)} yards in the air, ${when}: the expected play.` : `Underneath, ${when}: the expected play.`;
  if (rung.narrow || (pressured && air >= LADDER.narrowAir)) {
    v += 0.5;
    why = `${why.replace(/:? the expected play\.$/, ".")} ${rung.narrow ? `Into a ${room.toFixed(1)}-yard window.` : "With the rush on him."}`;
  }
  return lift(v, why);
}

// The yards between the ball and the nearest coverage defender where he put
// it (where it landed, when his own error moved it).
function windowAt(state, ci, inside = false) {
  const b = state.ball;
  if (ownError(state, inside) && ci && ci.sep !== undefined) return ci.sep;
  // (As it was when the ball came down: the run after it moves everyone.)
  if (b && b.aim) return state.catchWindow ?? windowAround(state, b.aim);
  return ci && ci.sep !== undefined ? ci.sep : 9;
}

// On a keyed snap nothing he does after passing up the answer out-grades it.
// He passed it up when he left the pocket, threw it or threw it away more
// than HELD_PAST past the answer's window, with the answer there.
const HELD_PAST = 0.5;

function passedUp(state, ctx) {
  // (Timed from the answer whose moment comes last: with two, he may have been waiting for the second.)
  const a = ctx.an && ctx.view.last;
  if (!a || a.value < ANSWER_WORTH) return false;
  const ti = state.throwInfo;
  // Timed at the decision: the press that left the pocket (decidedAt, from a
  // game that slows time for the choice) or the throw's press.
  if (state.free && (state.scramble || ctx.inside) && freeGraded(state)) {
    const at = ctx.inside ? ctx.inside.t : freeOff(state) ? commitment(state).t : ti ? (ti.commandT ?? ti.t) : null;
    return at !== null && at > a.idealT + state.knobs.rhythmWidth + HELD_PAST;
  }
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
  const a = ctx.view.last;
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
  const a = ctx.an && ctx.view.top;
  if (!a) return out(v, why);
  const worth = readWorth(state, a).value;
  if (v > worth) return out(worth, `${why.replace(/\.$/, "")}, but worth no more than the answer's ${signed(worth)}.`);
  return out(v, why);
}

// A sack is his when he held the ball past the answer, missed the call that
// would have blocked the rusher (said first: it's what the key asked for), or
// left a free rusher unanswered. A strip of a
// ball he held too long is a danger play; the rest are 0.
function sackGrade(state, checks, ctx, at = downAt(state)) {
  const r = state.result;
  const down = downAt(state);
  const press = beatenPress(state);
  const out = (value, why) => ({ value, why, kind: "sack" });
  const answer = ctx.an && ctx.view.last;
  // A press the rusher beat is excused only if it came inside the allowance.
  const limit = answer ? answer.idealT + state.knobs.rhythmWidth + HELD_PAST : state.lastBeat + 0.6;
  const queued = !!press && press.t0 <= limit;
  const heldPast = answer && answer.value >= ANSWER_WORTH && at > limit && !queued;
  const heldLong = !answer && at > limit && !queued;
  if (heldPast || heldLong) {
    const why = heldPast ? `Held it: ${state.byId[answer.id].label} was the ${ctx.none ? "best of what was left" : "answer"} at ${answer.idealT.toFixed(2)} s.` : "Held it past the last beat.";
    if (r.fumble) return out(-1.5, `${why} And the ball came out. A danger play.`);
    return out(heldPast ? -1 : -0.5, why);
  }
  const hot = state.hotFree && !state.throwInfo && !press;
  if (checks.presnap < 0) return out(-0.5, `The call at the line would have picked him up.${hot ? " The hot throw was there too." : ""}`);
  if (hot) return out(-0.5, "A rusher came free and the hot throw was there.");
  if (queued) return out(0, "Not his: the ball was coming out on time.");
  // Any other sack is 0. The reason says only what is true of this one.
  if (state.scramble && !state.optionKeep) return out(0, "Run down outside the pocket.");
  if (ctx.none) return out(0, `${noAnswerWords(state)}: the sack costs nothing.`);
  if (answer && down >= answer.idealT) return out(0, down <= limit ? "Sacked soon after the answer's moment: no charge." : "The sack costs nothing.");
  return out(0, "Not his: the rush got home before the read came open.");
}

// The key's answer, released on time: from LEAD before its moment to the end
// of the book's rhythm window after it (state.knobs: McCarthy's is shorter,
// and the card's verdict on the release reads the same one). Returns the
// key's read.
function onTimeAnswer(state, an, ti, view) {
  if (!an || !an.bestId || !ti || ti.throwaway) return null;
  // (Any of the key's answers; on a key with none, the read it studied as the best.)
  const rd = view.answers.length ? view.answers.find((x) => x.id === ti.targetId) : view.clockNoAnswer ? (view.isAnswer(view.lead) && view.lead.id === ti.targetId ? view.lead : null) : an.reads.find((x) => x.id === an.bestId && x.id === ti.targetId);
  if (!rd) return null;
  const d = (ti.commandT ?? ti.t) - rd.idealT;
  return (d >= -LEAD || heldForRide(state, rd, ti.commandT ?? ti.t)) && d <= state.knobs.rhythmWidth ? rd : null;
}

// What a throw's error owes to the player: he could have called protection,
// set his feet, stayed in the pocket or looked at him. The rest is the dice.
const PLAYER_ERROR = new Set(["pressure", "hit as he threw", "feet not set", "ahead of his break", "resetting feet", "throwing across his body", "throwing on the retreat", "throwing on the run", "eyes not on the target"]);

function ownError(state, inside = false) {
  const b = state.ball;
  if (state.free && freeGraded(state)) return freeError(state, inside);
  return !!(b && b.error && b.error.parts.some((p) => PLAYER_ERROR.has(p.label)));
}

// How the right read's incompletion is named on the card.
const READ_RESULT = { dropped: "Dropped", "broken up": "Broken up", tipped: "Tipped", "batted at the line": "Batted at the line", contested: "Contested", "off target": "Off target", overthrown: "Overthrown", uncatchable: "Uncatchable", "out of bounds": "Out of bounds" };

// The film room on the card: a word for how open each man was when the ball
// left, from the picture's scale (engine.js readSnapshot: 0.7 is a dead heat
// between the ball and the first defender to the catch, more when the ball is
// there first). A word should mean about the same chance of a catch on any throw,
// and one cut on the picture's scale doesn't quite: under 0.4 a throw from
// 6 yards or more downfield is caught about one time in five and a shorter
// one one time in three. So the cuts go by how far downfield the man is at
// the release (FILM_BANDS). From 6 yards on "even" starts at the dead heat.
// Measured on 2,749 throws over 400 snaps, the words then stand for:
//   open     caught about 89% (90% short, 85% from 6 yards)
//   even     about 70% (72%, 67%)
//   tight    about 45% (48%, 44%)
//   covered  about 19% (22%, 18%)
// The man thrown to on a keyed throw is named from the key's own numbers for
// that throw (how often the key's throws to him at that moment are caught,
// the card's "Every throw" column), which know what the picture at the
// release can't: a defender running the other way, a window that opens as
// the ball flies. FILM_RATES puts the key's rate on the same words: played
// again with fresh dice, a throw the key caught 6 times in 8 or more is
// caught 81% and up, 4 or 5 in 8 is 50 to 66%, 3 in 8 is 40%, and 2 in 8 or
// fewer is about 30% and down.
// "Open" takes both. Eight throws can't tell 7 in 8 from a contest that went
// the receiver's way: where the key caught 6 or 7 of 8 and the picture at
// the release says less than open, fresh throws are caught 67% with a
// defender on the ball one time in five (83% and one in thirty where the
// picture says open too). So he reads "open" when the key's rate and the
// picture both say so, or the key caught all 8 (82% even where the picture
// says less), and "even" otherwise. The word never follows what happened to
// the ball: the same throw reads the same caught or broken up.
export const FILM_WORDS = ["open", "even", "tight", "covered"];
export const FILM_BANDS = [
  { under: 6, cuts: [1.0, 0.55, 0.3] },
  { under: 18, cuts: [1.0, 0.7, 0.4] },
  { under: Infinity, cuts: [1.0, 0.7, 0.4] },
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
// unsound beat, or a danger play), never "tight" or "covered" beside a late
// checkdown spared as safe (farLate).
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
        if (checks.spared && play.value > -1 && (r.word === "tight" || r.word === "covered")) r = { word: "even", fill: 0.5 };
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
  if (best.id !== ti.targetId && !(best.second && best.second.id === ti.targetId)) return `The ${best.simulated ? "answer" : "read"} was ${best.label}${best.t ? ` at ${best.t.toFixed(2)} s` : ""}.`;
  return rightMan(state, checks);
}
function rightMan(state, checks) {
  if (checks.feet && checks.feet.off) return checks.decision === "worse" || checks.feet.fault ? "Thrown on the move." : "Right man, on the move.";
  if (!checks.feet && state.setup.scramble && state.scramble && !state.optionKeep) return checks.decision === "worse" ? "Thrown on the move." : "Right man, on the move.";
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

function finish(play, label, notes, checks, best, state, gradedAsRead = null, answerWorth = null, view = null) {
  const c = CONCEPTS[state.concept];
  const call = COVERAGES[state.coverageKey];
  const tier = tierOf(play.value);
  const runCeiling = () => {
    const k = state.calledKey;
    const called = k && k.reads && k.reads.length ? readWorth(state, k.reads[0]).value : -Infinity;
    return Math.max(play.value, 0.5, called);
  };
  return {
    play: play.value,
    why: play.why,
    // What the key's answer thrown in its window grades (the most any read can).
    answerWorth,
    // The most this snap could grade, null on a called handoff: the better of
    // the snap as called and the snap under his calls at the line, each at its
    // answer's worth. (Snapped in jet motion, the better of the in-motion key
    // and the key once he is set: waiting was his to choose.)
    ceiling: play.value === null ? null : play.kind === "killRun" ? runCeiling() : ceilingOf(state, view),
    tier,
    label: label || TIER_LABEL[tier],
    notes,
    checks,
    // (A throw to the answer's man on a route the snap's moment changed: what it was worth here.)
    best: best && best.snapMoved ? { ...best, snapMoved: `${best.snapMoved}${state.throwInfo && state.throwInfo.targetId === best.id && !state.throwInfo.throwaway && state.ball ? `, worth ${playText(Math.min(bustCapOf(state), thrownWorth(state, state.analysis.reads[0]).value))} here` : ""}.` } : best,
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
    // (With no answer for the clock that read is the one the box names, wherever it sits in the key.)
    // (A row names the route the key studied, which is what its odds are for.)
    everyThrow: !(state.drop && state.drop.run) && keyFits(state) && state.analysis.reads.length ? state.analysis.reads.map((r, i) => ({ ...r, ...(best && best.none && view && view.clockNoAnswer ? { grade: r === view.lead ? "L" : view.tag(r) === "T" ? "T" : "C" } : best && best.none && (i === 0 || r.grade === "A" || r.grade === "B") ? { grade: i === 0 ? "L" : "C" } : view ? { grade: view.tag(r) } : {}), label: state.byId[r.id].label, route: state.byId[r.id].route && r.route && state.byId[r.id].route.key !== r.route && ROUTES[r.route] ? ROUTES[r.route].name : state.byId[r.id].route ? state.byId[r.id].route.name : "" })) : null,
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
function protectionNotes(state, notes, needsMax = false) {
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
    if (rv.blitzers.length) notes.push(state.result && state.result.kind === "sack" ? `${rv.rushers} rushed and all ${rv.rushers} were accounted for.` : `Protection held: ${rv.rushers} rushed and all ${rv.rushers} were blocked.`);
    return 0;
  }
  if (rv.best.free.length < rv.free.length) {
    const fix = rv.best.mikeId !== rv.mikeId ? `Point ${calls(rv.best)}` : `Flip the slide to ${word(rv.best.slide)}, which puts the back on his side,`;
    notes.push(`${list(rv.free)} came free. ${count}; nobody had ${many ? "them" : "him"}. ${fix} and ${rv.best.free.length ? `only ${list(rv.best.free)} comes` : "everyone is blocked"}.`);
    return rv.changed && rv.free.length > rv.centerFree.length ? -1 : 0;
  }
  // (The key's max protect was the call that helped: the next note names it.)
  if (needsMax) {
    notes.push(`${list(rv.free)} came free: ${rv.rushers} rushed against ${rv.blockers} blockers.`);
    return 0;
  }
  notes.push(`${list(rv.free)} came free: ${rv.rushers} rushed against ${rv.blockers} blockers, and no call picks ${many ? "all of them" : "him"} up. ${many ? "Those are" : "That one is"} yours: the ball has to be out hot.`);
  return 0;
}

// The scramble option: did he leave the pocket because he had to?
function leftUnderPressure(state) {
  if (state.free && freeGraded(state)) return pressed(commitment(state));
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

function scrambleNote(state, held = false) {
  const c = state.free && freeGraded(state) ? commitment(state) : null;
  const sc = c ? { ...c, t0: c.t, ttc: Math.min(c.ttc, 9) } : state.scramble;
  const from = sc.rusherId ? state.byId[sc.rusherId] : null;
  // (After holding past the answer, the fact alone.)
  if (held && leftUnderPressure(state)) return `${from ? `${from.num ? `No. ${from.num}` : from.label} was` : "The rush was"} ${rushAway(sc.ttc, true)} s from you when you left at ${sc.t0.toFixed(2)} s.`;
  if (leftUnderPressure(state)) return `Right time to leave: ${from ? `${from.num ? `No. ${from.num}` : from.label} was` : "the rush was"} ${rushAway(sc.ttc, true)} s from you at ${sc.t0.toFixed(2)} s.`;
  return `You left a clean pocket at ${sc.t0.toFixed(2)} s: the nearest rusher was ${rushAway(Math.min(sc.ttc, 9), false)} s away. Stay in and finish the progression.`;
}

// Sacked with the scramble available: which move was the answer.
function pocketNote(state) {
  const by = state.result.by ? state.byId[state.result.by] : null;
  if (state.scramble) return "He ran you down outside the pocket. Out there, throw it away before he gets to you.";
  if (!by || !by.rush) return "Feel the rush: step up or get out before it gets home.";
  if (state.stunt && !state.stunt.passed && by.rush.loop) return "The end looped inside on a twist. Get out to the side away from it.";
  const side = by.rush.side < 0 ? "left" : "right";
  if (by.rush.edge) return `The rush came off the ${side} edge. Step up inside it: an edge rusher's arc carries him past a quarterback who climbs.`;
  return `The rush came up the middle${state.climbs ? " and you stepped up into it" : ""}. Get out to the side away from it.`;
}

// The step, picked: the note ties the pick to the press. (The key found the
// throw unsound that early; the moment is his in every game.)
function stepPickNote(state, rd, rushed = null) {
  const who = namedDefender(state.byId[state.result.by]);
  if (rushed) return `Picked${who ? ` by ${who}` : ""}: the ball was out ${rushed === "feet" ? "before your feet were set" : `too far ahead of the ${routeWord(state, rd)}'s break`}. Wait for the beat.`;
  return `Picked${who ? ` by ${who}` : ""}: the ball was out before the ${routeWord(state, rd)} came clear${who ? " of him" : ""}. Wait for the beat.`;
}

function intNote(state, beats = true) {
  const ci = state.catchInfo;
  const ti = state.throwInfo;
  // (The stare is his own only when the game hands him the eyes; QB1's quarterback works them himself.)
  if (ti && ti.stare > 0.8) return eyesAreHis(state) ? "Picked. You stared him down and the defender read your eyes all the way." : "Picked. His eyes had been on that man the whole way, and the defender read them.";
  // (Off schedule in good time, under free scrambling, no beat was missed.)
  if (beats && ti && (ti.windT !== undefined ? ti.commandT ?? ti.t : ti.t) - state.lastBeat > 0.5) return "Picked. Late throws give the defense time to close.";
  if (ci && ci.def) return `Picked by the ${ci.def.label}. The ball went to his leverage.`;
  return "Picked off in the throwing lane. Find the underneath defender before you let it go.";
}

function sackNote(state, answer = null) {
  const r = state.result;
  const t = downAt(state);
  if (state.stunt && !state.stunt.passed && r.by && state.byId[r.by].rush?.loop) return `Sacked at ${t.toFixed(2)} s. The end looped inside on a twist and the line didn't pass it off.`;
  if (r.blind) return `Sacked from the blind side at ${t.toFixed(2)} s.${r.fumble ? " The ball came out." : ""}`;
  // (Not while the answer's moment was still to come.)
  if (t > state.lastBeat + 0.6 && !(answer && t < answer.idealT)) return `Sacked at ${t.toFixed(2)} s. You got to the last beat and held it: that's when the pocket closes.`;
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
function incNote(r, state, markedDown = false, said = "") {
  // A release that keeps the read's worth, with a defender's hand on it (noPickOnRightRead): the tape's words for the release (`said`), then whose it was.
  if (r.savedPick) {
    const lead = said.replace(/\.$/, "").replace(/: it was there too$/, "") || "Right read";
    return lead === "Right read" || lead === "The best of what was left" ? `${lead}, on time: the defender got a hand on it. Nothing to change; that one's his.` : `${lead}: the defender got a hand on it. That one's his.`;
  }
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
