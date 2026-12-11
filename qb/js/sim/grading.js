import { CONCEPTS } from "./offense.js";
import { COVERAGES, FAMILY_NAMES } from "./defense.js";
import { clamp } from "./geom.js";
import { successYards, GOAL_OPP } from "./field.js";
import { rollRun } from "./run-game.js";
import { createRng } from "./rng.js";


// Grade a finished snap out of 200: outcome 100, decision 50, timing 30,
// placement 20. A pick is -40 and nothing else counts.
export function gradeSnap(state) {
  const r = state.result;
  const family = COVERAGES[state.coverageKey].family;
  const concept = CONCEPTS[state.concept];
  const ti = state.throwInfo;
  const notes = [];
  const parts = { outcome: 0, decision: 0, timing: 0, placement: 0, presnap: 0 };
  let label = "";
  // Set when the right read on time is graded as the read, not the dice
  // (gradeAsRead): { result: the real { kind, why, yards }, yards: the yards
  // it was graded as }.
  let gradedAsRead = null;
  // The simulated answer applies only if the play wasn't changed at the line.
  // Called motions and shifts are part of the play; the answer key ran them too.
  // A key worked out under protection calls (oracle.js analysis.calls) holds
  // with max protect on when max protect is one of those calls.
  const kc = (state.analysis && state.protectionReview && state.analysis.calls) || null;
  const an = state.analysis && !state.killed && !state.audibled && !changedProtection(state) && !state.busted && !Object.keys(state.hotRoutes).length ? state.analysis : null;
  let best = null;
  if (an && an.reads.length) {
    const b = an.reads[0];
    const p = state.byId[b.id];
    best = { id: b.id, label: p.label, route: p.route ? p.route.name : p.routeKey, type: b.type, t: b.idealT, simulated: true };
    // The calls before the snap are part of the answer.
    if (kc) best.calls = callsText(kc, state.centerCalls);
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

  // Pre-snap: did they get to the right play?
  // The tape says what the code meant; at the line he only said the word.
  if (state.audibled && state.audibleCode) notes.push(`"${state.audibleCode}" was the check to ${concept.name}.`);
  if ((state.killed || state.audibled) && r.kind !== "int" && r.kind !== "sack") {
    const fits = (c) => (c.beats || "").toLowerCase().includes(FAMILY_NAMES[family].toLowerCase()) || ((c.beats || "").toLowerCase().includes("man") && (family === "C0" || family === "C1"));
    if (fits(concept)) {
      parts.presnap += 10;
      notes.push(`${state.audibled ? "Audible" : "Kill call"} paid off: ${concept.name} beats ${FAMILY_NAMES[family]}.`);
    }
  }

  if (state.protectionReview) parts.presnap += kc && an ? keyCallPoints(state, kc, best, protectionNotes(state, notes), notes) : protectionNotes(state, notes);

  if (state.drop.boot && state.containId) notes.push("The end stayed home on the boot. When contain is waiting, set your feet early or throw the flat before he closes.");
  if (state.recallClean) {
    parts.presnap += 5;
    notes.push("Relayed the call word for word.");
  }
  if (state.busted) notes.push(`Busted assignment: ${state.byId[state.busted].label} ran the wrong route (${state.bustWhy || "the call didn't get through"}).`);
  if (state.headsetCut) notes.push("The radio cut out at 15: no protection call, no kill.");
  if (state.maxProtect) {
    const call = COVERAGES[state.coverageKey];
    if (call.pressure) {
      parts.presnap += 10;
      notes.push("Max protect against a real blitz: everyone picked up.");
    } else if (call.fake && !(kc && kc.protection === "max")) {
      parts.presnap -= 10;
      notes.push("Max protect against a sim pressure: they dropped out and you had two fewer receivers.");
    }
  }

  if (state.drop.rpo && !state.drop.run) {
    const conflict = state.conflictId ? state.byId[state.conflictId] : null;
    const who = conflict ? `the ${conflict.label}` : "the conflict defender";
    const threw = !!ti && !ti.throwaway;
    const Who = who.charAt(0).toUpperCase() + who.slice(1);
    // The shovel option reads the end: chasing the back, or sitting.
    const shovel = !!state.drop.shovel;
    if (state.rpoBite && threw) {
      parts.presnap += 15;
      notes.push(shovel ? `Right read on the shovel: ${who} chased the back, so you flipped it inside him.` : `Right read on the RPO: ${who} stepped up for the run, so you threw behind him.`);
    } else if (!state.rpoBite && state.rpoGave) {
      parts.presnap += 15;
      notes.push(shovel ? `Right read on the shovel: ${who} sat, so you gave it.` : `Right read on the RPO: ${who} dropped, so you gave it.`);
    } else if (state.rpoBite && state.rpoGave) notes.push(shovel ? `${Who} chased the back. The shovel was open inside him.` : `${Who} triggered on the run. The glance was open behind him.`);
    else if (!state.rpoBite && threw) notes.push(shovel ? `${Who} sat waiting for the shovel. Give it when he does.` : `${Who} dropped into the throw. Give the ball when he sits.`);
  }
  if (state.drop.option) {
    const end = state.conflictId ? state.byId[state.conflictId] : null;
    const right = (state.endCrash && state.optionKeep) || (!state.endCrash && !state.optionKeep);
    parts.decision = right ? 50 : 10;
    if (right) parts.presnap += 15;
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
      parts.outcome = clamp(Math.round(20 + r.yards * 4 + (r.yards >= state.togo ? 25 : 0)), -10, 100);
      parts.timing = 30;
      notes.unshift(r.td ? "QB keep for a touchdown!" : `QB keep for ${Math.round(r.yards)}.`);
      return finish(parts.outcome + parts.decision + parts.timing + parts.presnap, r.td ? "Touchdown" : "Keep", notes, parts, best, state);
    }
  }
  if (r.kind === "run") {
    const runOutcome = (y) => clamp(Math.round(20 + y * 4 + (y >= state.togo ? 25 : 0)), -10, 100);
    parts.outcome = runOutcome(r.yards);
    if (!state.drop.option) parts.decision = state.drop.run || !state.rpoBite ? 50 : 10;
    parts.timing = 30;
    notes.unshift(r.note);
    // A give that is the right read: the run's roll can't cost the grade.
    const rightGive = state.drop.rpo && !state.drop.run && !state.rpoBite && state.rpoGave && state.run;
    if (rightGive) {
      const expected = runOutcome(expectedRunYards(state));
      if (expected > parts.outcome) {
        parts.outcome = expected;
        notes.splice(1, 0, "Right read. Graded as the read, not the roll.");
        gradedAsRead = { result: { kind: r.kind, why: null, yards: r.yards }, yards: Math.round(expectedRunYards(state) * 10) / 10 };
      }
    }
    const box = state.box;
    if (box) notes.push(`${box.inBox} in the box against ${box.blockers} blockers.`);
    return finish(parts.outcome + parts.decision + parts.timing + parts.presnap, r.td ? "Touchdown" : "Handoff", notes, parts, best, state, gradedAsRead);
  }
  // The only flag in the game: the QB let the play clock run out.
  if (r.kind === "delay") {
    return finish(-10, "Flag", [r.note], parts, best, state);
  }
  if (r.kind === "int") {
    notes.unshift(intNote(state));
    return finish(-40, "Pick", notes, { outcome: -40, decision: 0, timing: 0, placement: 0, presnap: 0 }, best, state);
  }
  if (r.kind === "sack") {
    label = r.fumble ? "Strip sack" : "Sack";
    parts.outcome = r.turnover ? -40 : -20;
    notes.unshift(sackNote(state));
    if (state.setup.scramble) notes.push(pocketNote(state));
    if (state.hotFree && !ti) notes.push("A rusher came free: that one is yours. Throw hot to the flame route.");
    if (state.down === 3) notes.push("Live for the next down: on 3rd down a throwaway keeps field-goal range; a sack can lose it.");
    return finish(parts.outcome + parts.presnap, label, notes, parts, best, state);
  }

  // Timing: on the beat, or early (anticipation), is full marks.
  const offSchedule = state.setup.scramble && state.scramble && !state.optionKeep;
  if (offSchedule && ti && !ti.throwaway) {
    // Out of the pocket there is no beat to be on: the play is off schedule.
    parts.timing = 20;
    notes.push(scrambleNote(state));
  } else if (ti && ti.throwaway) {
    parts.timing = 20;
  } else if (ti && oracleRead) {
    const w = state.knobs.rhythmWidth;
    const d = (ti.commandT ?? ti.t) - oracleRead.idealT;
    if (d >= -0.4 && d <= w) {
      parts.timing = 30;
      if (d < -0.12) notes.push("Anticipation: the ball was out before he broke. That's throwing a guy open.");
    } else if (d < -0.4) {
      parts.timing = Math.round(clamp(30 - (-0.4 - d) * 40, 8, 30));
      notes.push(`Early: the window opened at ${oracleRead.idealT.toFixed(2)} s.`);
    } else {
      parts.timing = Math.round(clamp(30 - (d - w) * 45, 0, 30));
      notes.push(`Late: the window was at ${oracleRead.idealT.toFixed(2)} s and you let it go at ${(ti.commandT ?? ti.t).toFixed(2)} s.`);
    }
  } else if (ti) {
    const w = state.knobs.rhythmWidth;
    const d = ti.beatDelta;
    const lateBy = ti.t - state.lastBeat;
    if (d < -w && ti.t < state.beats[0] - w) {
      parts.timing = 18;
      notes.push("Threw before the top of the drop. Fast is good; off-platform costs accuracy.");
    } else if (Math.abs(d) <= w || (d < 0 && ti.t <= state.lastBeat)) {
      parts.timing = 30;
    } else if (lateBy > 0) {
      parts.timing = Math.round(clamp(30 - (lateBy - w) * 45, 0, 30));
      if (parts.timing < 20) notes.push(`Late on the beat: released at ${ti.t.toFixed(2)} s, ${lateBy.toFixed(2)} s after the last hitch. Let your feet tell you when.`);
    } else parts.timing = 26;
  }

  // Decision: how open was the man you chose compared to the best you had?
  if (ti && ti.readSnapshot && !ti.throwaway) {
    const snap = ti.readSnapshot;
    const tgt = snap.find((s) => s.id === ti.targetId);
    const top = snap.reduce((m, s) => (s.open > m.open ? s : m), { open: 0 });
    const tOpen = tgt ? tgt.open : 0;
    let dec = 50 * clamp(tOpen / Math.max(0.45, top.open), 0, 1);
    if (best && ti.targetId === best.id) dec = Math.max(dec, 42);
    if (oracleRead) {
      const bv = Math.max(0.05, an.reads[0].value);
      const ratio = clamp(oracleRead.value / bv, 0, 1);
      dec = { B: 50, A: 30 + 20 * ratio, C: 25 * ratio * ratio, T: 0 }[oracleRead.grade];
      if (oracleRead.grade === "T") notes.push("That was the trap: he looked open, but a defender was sitting in his lane.");
    }
    // Against pressure, the designated hot throw is always a sound decision.
    const hotVsPressure = ti.targetId === state.hotId && (COVERAGES[state.coverageKey].pressure || (state.protection && state.protection.free.length));
    if (hotVsPressure) {
      dec = Math.max(dec, 38);
      notes.push("Hot throw against pressure: that's the answer when they bring one more than you can block.");
    }
    parts.decision = Math.round(dec);
    // One verdict: only point at another man if your throw wasn't a good one.
    const goodChoice = oracleRead ? oracleRead.grade === "B" || oracleRead.grade === "A" : dec >= 35;
    if (!goodChoice && tgt && top.id !== tgt.id && top.open - tOpen > 0.35 && !(an && an.reads.length)) notes.push(`${state.byId[top.id].label} was the open man at release.`);
  } else if (ti && ti.throwaway) {
    parts.decision = state.pressure.level === "clean" ? 15 : 35;
  }

  // Playbook signatures.
  const bk = state.book;
  if (bk && ti && !ti.throwaway) {
    if (bk.mechanics.includes("timingPurity") && parts.timing >= 30 && Math.abs(ti.beatDelta ?? 9) <= state.knobs.rhythmWidth) {
      parts.presnap += 10;
      notes.push("Rhythm: on the beat, the way this offense is built.");
    }
    if (bk.mechanics.includes("betterAnswer") && state.concept === "daggerStick" && state.byRole.b1 && ti.targetId === state.byRole.b1.id && parts.decision >= 42 && r.kind === "complete") {
      parts.presnap += 20;
      notes.push("Better answer: you reset past the stick to the dagger behind it.");
    }
  }

  if (state.ball && state.ball.windDrift > 1.5 && !(ti && ti.throwaway)) notes.push(`The wind moved it ${state.ball.windDrift.toFixed(1)} yards. Aim into it, and use a lower ball.`);
  // Placement from the catch point.
  const ci = state.catchInfo;
  if (ci && ti && !ti.throwaway) {
    if (r.kind === "complete") parts.placement = Math.round(20 * clamp((ci.sep + 0.5) / 2.8, 0.2, 1));
    else if (ci.kind === "incomplete" && ci.why === "dropped") parts.placement = 14;
    else if (ci.kind === "incomplete" && ci.why === "contested") parts.placement = 6;
    else if (ci.kind === "incomplete" && ci.why === "off target") parts.placement = 4;
  }

  // The right read thrown on time: graded as the read (Josh's rule). Not
  // completed, it scores what it earns completed, from the key's average
  // catch; completed, it never scores less than that.
  const onTime = r.kind === "complete" || r.kind === "incomplete" ? onTimeAnswer(state, an, ti) : null;
  const asRead = onTime ? readGrade(state, onTime, ti, parts) : null;

  if (r.kind === "complete") {
    const y = r.yards;
    const c = completionOutcome(state, y, !!r.td);
    if (c.shortOnLateDown) notes.push(`Short of the sticks on ${state.down === 3 ? "3rd" : "4th"} down. Throw it past the line to gain.`);
    parts.outcome = c.outcome;
    const air = state.catchPoint ? state.catchPoint.y - state.los : 0;
    label = completionLabel(parts, c, air);
    if (r.td) notes.unshift("Touchdown!");
    else if (c.conv) notes.unshift(`Moves the chains: +${y.toFixed(0)}.`);
    else if (c.onSchedule) notes.unshift(`On schedule: +${y.toFixed(0)} on ${state.down === 1 ? "1st" : "2nd"} and ${Math.round(state.togo)}.`);
    else notes.unshift(`Gain of ${y.toFixed(0)}.`);
    if (asRead && asRead.outcome + asRead.placement > parts.outcome + parts.placement) {
      parts.outcome = asRead.outcome;
      parts.placement = asRead.placement;
      label = asRead.label;
      notes.splice(1, 0, "Right read, on time. Graded as the read.");
      gradedAsRead = { result: { kind: r.kind, why: null, yards: r.yards }, yards: asRead.yards };
    }
    const total = parts.outcome + parts.decision + parts.timing + parts.placement + parts.presnap;
    return finish(total, label, notes, parts, best, state, gradedAsRead);
  }
  if (asRead) {
    // Not completed, for any reason: the play shows it, the grade is the read's.
    parts.outcome = asRead.outcome;
    parts.placement = asRead.placement;
    notes.unshift(`Right read, on time. ${READ_RESULT[r.why] || "Incomplete"}. Graded as the read.`);
    gradedAsRead = { result: { kind: r.kind, why: r.why || null, yards: r.yards }, yards: asRead.yards };
    return finish(parts.outcome + parts.decision + parts.timing + parts.placement + parts.presnap, asRead.label, notes, parts, best, state, gradedAsRead);
  }
  if (r.kind === "scramble") {
    parts.outcome = clamp(Math.round(20 + r.yards * 3 + (r.yards >= state.togo ? 25 : 0)), -10, 90);
    notes.unshift(r.yards >= state.togo ? "Scrambled for the first down." : `Scramble for ${r.yards.toFixed(0)}.`);
    if (offSchedule) {
      // Was leaving the pocket the right call?
      parts.decision = leftUnderPressure(state) ? 40 : 10;
      notes.push(scrambleNote(state));
      return finish(parts.outcome + parts.presnap + parts.decision, "Scramble", notes, parts, best, state);
    }
    return finish(parts.outcome + parts.presnap + parts.decision * 0.3, "Scramble", notes, parts, best, state);
  }
  // Incomplete
  if (ti && ti.throwaway) {
    parts.outcome = 15;
    label = "Throwaway";
    notes.unshift(state.pressure.level === "clean" ? "Threw it away with time. Was there really nothing?" : "Smart throwaway. Live for the next down.");
  } else {
    parts.outcome = 0;
    label = r.savedPick ? "Right read" : r.why === "broken up" ? "Into leverage" : r.why === "dropped" ? "Drop" : r.why === "off target" ? "Off target" : r.why === "contested" ? "Contested" : r.why === "tipped" || r.why === "batted at the line" ? "Tipped" : "Incomplete";
    notes.unshift(incNote(r));
  }
  return finish(parts.outcome + parts.decision + parts.timing + parts.placement + parts.presnap, label, notes, parts, best, state);
}

// A completion's outcome points for a gain of `y`.
function completionOutcome(state, y, td) {
  let o = clamp(30 + y * 3, 5, 90);
  const conv = y >= state.togo;
  // Short of the sticks on first or second down, a gain that keeps the
  // offense on schedule is a good play too.
  const onSchedule = !conv && state.down <= 2 && y >= successYards(state);
  if (conv) o = clamp(o + 25, 0, 100);
  else if (onSchedule) o = clamp(o + 15, 0, 100);
  if (td) o = 100;
  const shortOnLateDown = !conv && !td && state.down >= 3;
  if (shortOnLateDown) o = Math.min(o, 25);
  return { outcome: Math.round(o), conv, onSchedule, td, shortOnLateDown };
}

function completionLabel(parts, c, air) {
  const sharp = parts.placement >= 16 && parts.timing >= 26 && parts.decision >= 40;
  if (sharp && (c.conv || c.td) && air >= 10) return "Dime";
  if (sharp && (c.conv || c.td || c.onSchedule)) return "Laser";
  return parts.placement >= 11 ? "Catchable" : "Contested";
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
// set his feet, stayed in the pocket or looked at him. Placement keeps that
// part; the rest of the error is the dice.
const PLAYER_ERROR = new Set(["pressure", "hit as he threw", "feet not set", "resetting feet", "throwing across his body", "throwing on the run", "eyes not on the target"]);

// The read's grade: the throw completed for the key's average catch, placed
// where he aimed it (or where it landed, when his own error moved it).
function readGrade(state, rd, ti, parts) {
  const yards = Math.max(0, rd.comp > 0 ? rd.ypa / rd.comp : rd.ypa);
  const td = state.los + yards >= GOAL_OPP;
  const c = completionOutcome(state, td ? GOAL_OPP - state.los : yards, td);
  const b = state.ball;
  const own = !!(b && b.error && b.error.parts.some((p) => PLAYER_ERROR.has(p.label)));
  const ci = state.catchInfo;
  let sep;
  if (own && ci) sep = ci.sep;
  else if (b && b.aim) {
    let dd = Infinity;
    for (const d of state.defense) if (!d.rush || d.rush.phase === "dropped") dd = Math.min(dd, Math.hypot(d.x - b.aim.x, d.y - b.aim.y));
    sep = dd;
  } else {
    const snap = ti.readSnapshot && ti.readSnapshot.find((x) => x.id === ti.targetId);
    sep = snap ? snap.sep : 1;
  }
  const placement = Math.round(20 * clamp((sep + 0.5) / 2.8, 0.2, 1));
  const air = b && b.aim ? b.aim.y - state.los : 0;
  return { outcome: c.outcome, placement, label: completionLabel({ ...parts, placement }, c, air), yards: Math.round(yards * 10) / 10 };
}

// How the right read's incompletion is named on the card.
const READ_RESULT = { dropped: "Dropped", "broken up": "Broken up", tipped: "Tipped", "batted at the line": "Batted at the line", contested: "Contested", "off target": "Off target", overthrown: "Overthrown", uncatchable: "Uncatchable", "out of bounds": "Out of bounds" };

// A run's yards on average, from the run model's own dice (a fixed set of
// draws, the same every time for the snap).
function expectedRunYards(state) {
  const rng = createRng(`${state.setup.seed}:expected-run`);
  let sum = 0;
  for (let i = 0; i < 200; i++) sum += rollRun(rng, state.run.outlook, state.los).yards;
  return sum / 200;
}

function finish(total, label, notes, parts, best, state, gradedAsRead = null) {
  const c = CONCEPTS[state.concept];
  const call = COVERAGES[state.coverageKey];
  return {
    total: Math.round(clamp(total, -40, 200)),
    label,
    notes,
    parts,
    best,
    coverage: call.name,
    coverageBlurb: call.blurb,
    family: call.family,
    disguised: state.disguised,
    shown: state.shownShell,
    keyNote: c.keyNote,
    timeToThrow: state.throwInfo ? state.throwInfo.t : null,
    gradedAsRead,
    everyThrow: state.analysis && !state.killed && !state.audibled && !state.motion && !changedProtection(state) ? state.analysis.reads.map((r) => ({ ...r, label: state.byId[r.id].label, route: state.byId[r.id].route ? state.byId[r.id].route.name : "" })) : null,
  };
}

// Max protect changes the play, so the key no longer describes it, unless
// the key itself was worked out with max protect (analysis.calls).
function changedProtection(state) {
  const calls = state.analysis && state.analysis.calls;
  return !!state.maxProtect && !(calls && calls.protection === "max");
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
// the answer. Made, they count as the protection notes say. Not made, the
// throw still gets its read and its timing, but the pre-snap is a miss
// whether or not the pocket happened to hold, and the grade says what the
// calls were (unless the note about the free rusher just did).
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
  return Math.min(points, -10);
}

// The protectionCalls option: what the Mike and the slide did, and what
// would have been better. Returns the pre-snap points.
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
      return 15;
    }
    if (rv.blitzers.length) notes.push(`Protection held: ${rv.rushers} rushed and all ${rv.rushers} were blocked.`);
    return 0;
  }
  if (rv.best.free.length < rv.free.length) {
    const fix = rv.best.mikeId !== rv.mikeId ? `Point ${calls(rv.best)}` : `Flip the slide to ${word(rv.best.slide)}, which puts the back on his side,`;
    notes.push(`${list(rv.free)} came free. ${count}; nobody had ${many ? "them" : "him"}. ${fix} and ${rv.best.free.length ? `only ${list(rv.best.free)} comes` : "everyone is blocked"}.`);
    return rv.changed && rv.free.length > rv.centerFree.length ? -10 : 0;
  }
  notes.push(`${list(rv.free)} came free: ${rv.rushers} rushed against ${rv.blockers} blockers, and no call picks ${many ? "all of them" : "him"} up. ${many ? "Those are" : "That one is"} yours: the ball has to be out hot.`);
  return 0;
}

// The scramble option: did he leave the pocket because he had to?
function leftUnderPressure(state) {
  const sc = state.scramble;
  return sc.pressure !== "clean" || sc.ttc < 1.4;
}

function scrambleNote(state) {
  const sc = state.scramble;
  const from = sc.rusherId ? state.byId[sc.rusherId] : null;
  if (leftUnderPressure(state)) return `Right time to leave: ${from ? `${from.num ? `No. ${from.num}` : from.label} was` : "the rush was"} ${sc.ttc.toFixed(1)} s from you at ${sc.t0.toFixed(2)} s.`;
  return `You left a clean pocket at ${sc.t0.toFixed(2)} s: the nearest rusher was ${Math.min(sc.ttc, 9).toFixed(1)} s away. Stay in and finish the progression.`;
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
  if (ti && ti.stare > 0.8) return "Picked. You stared him down and the defender read your eyes all the way.";
  if (ti && ti.t - state.lastBeat > 0.5) return "Picked. Late throws give the defense time to close.";
  if (ci && ci.def) return `Picked by the ${ci.def.label}. The ball went to his leverage, not away from it.`;
  return "Picked off in the throwing lane. Find the underneath defender before you let it go.";
}

function sackNote(state) {
  const r = state.result;
  const t = r.t;
  if (state.stunt && !state.stunt.passed && r.by && state.byId[r.by].rush?.loop) return `Sacked at ${t.toFixed(2)} s. The end looped inside on a twist and the line didn't pass it off.`;
  if (r.blind) return `Sacked from the blind side at ${t.toFixed(2)} s.${r.fumble ? " The ball came out." : ""}`;
  if (t > state.lastBeat + 0.6) return `Sacked at ${t.toFixed(2)} s. You got to the last hitch and held it: that's when the pocket closes.`;
  return `Sacked at ${t.toFixed(2)} s.`;
}

function incNote(r) {
  // The right read on time, with a defender's hand on it (noPickOnRightRead).
  if (r.savedPick) return "Right read, on time: the defender got a hand on it. Nothing to change; that one's his.";
  switch (r.why) {
    case "broken up":
      return "Broken up. The ball went to the defender's leverage; put it away from him.";
    case "dropped":
      return "Dropped. Catchable ball; nothing more you could do.";
    case "off target":
      return "Off target: it came down a yard off him and he couldn't bring it in. Lead him to where he'll be, on time.";
    case "contested":
      return "Contested at the catch point and knocked loose. More separation, or put it where only he can get it.";
    case "tipped":
      return "Tipped in the lane by an underneath defender. Throw over him with touch or move him with your eyes.";
    case "batted at the line":
      return "Batted at the line. Find a throwing lane: slide a step before you throw.";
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
