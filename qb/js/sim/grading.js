import { CONCEPTS } from "./offense.js";
import { COVERAGES, FAMILY_NAMES } from "./defense.js";
import { clamp } from "./geom.js";

const SHELL_OF_FAMILY = { C0: "0", C1: "1", C2: "2", C3: "1", C4: "2", C6: "2", FZ: "1" };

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
  // The simulated answer applies only if the play wasn't changed at the line.
  const an = state.analysis && !state.killed && !state.audibled && !state.motion && !state.maxProtect && !state.busted && !Object.keys(state.hotRoutes).length ? state.analysis : null;
  let best = null;
  if (an && an.reads.length) {
    const b = an.reads[0];
    const p = state.byId[b.id];
    best = { id: b.id, label: p.label, route: p.route ? p.route.name : p.routeKey, type: b.type, t: b.idealT, simulated: true };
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

  // Pre-snap: did they diagnose the shell, and did they get to the right play?
  const trueShell = SHELL_OF_FAMILY[family];
  if (state.shellTag !== null && state.shellTag !== undefined) {
    if (state.shellTag === trueShell) {
      parts.presnap += 10;
      notes.push(`Good diagnosis: ${shellName(trueShell)} post-snap.`);
    } else notes.push(`You called ${shellName(state.shellTag)}; it rotated to ${shellName(trueShell)}.`);
  }
  if ((state.killed || state.audibled) && r.kind !== "int" && r.kind !== "sack") {
    const fits = (c) => (c.beats || "").toLowerCase().includes(FAMILY_NAMES[family].toLowerCase()) || ((c.beats || "").toLowerCase().includes("man") && (family === "C0" || family === "C1"));
    if (fits(concept)) {
      parts.presnap += 10;
      notes.push(`${state.audibled ? "Audible" : "Kill call"} paid off: ${concept.name} beats ${FAMILY_NAMES[family]}.`);
    }
  }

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
    } else if (call.fake) {
      parts.presnap -= 10;
      notes.push("Max protect against a sim pressure: they dropped out and you had two fewer receivers.");
    }
  }
  if (state.mikeId && COVERAGES[state.coverageKey].pressure && !state.protection?.free.length) {
    parts.presnap += 5;
    notes.push("Your Mike call set the protection: nobody came free.");
  }

  if (state.drop.rpo) {
    const conflict = state.conflictId ? state.byId[state.conflictId] : null;
    const who = conflict ? `the ${conflict.label}` : "the conflict defender";
    const threw = !!ti && !ti.throwaway;
    if (state.rpoBite && threw) {
      parts.presnap += 15;
      notes.push(`Right read on the RPO: ${who} stepped up for the run, so you threw behind him.`);
    } else if (!state.rpoBite && state.rpoGave) {
      parts.presnap += 15;
      notes.push(`Right read on the RPO: ${who} dropped, so you gave it.`);
    } else if (state.rpoBite && state.rpoGave) notes.push(`${who.charAt(0).toUpperCase() + who.slice(1)} triggered on the run. The glance was open behind him.`);
    else if (!state.rpoBite && threw) notes.push(`${who.charAt(0).toUpperCase() + who.slice(1)} dropped into the throw. Give the ball when he sits.`);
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
    parts.outcome = clamp(Math.round(20 + r.yards * 4 + (r.yards >= state.togo ? 25 : 0)), -10, 100);
    if (!state.drop.option) parts.decision = state.rpoBite ? 10 : 50;
    parts.timing = 30;
    notes.unshift(r.note);
    const box = state.box;
    if (box) notes.push(`${box.inBox} in the box against ${box.blockers} blockers.`);
    return finish(parts.outcome + parts.decision + parts.timing + parts.presnap, r.td ? "Touchdown" : "Handoff", notes, parts, best, state);
  }
  if (r.kind === "ineligible") {
    notes.unshift(r.note);
    return finish(-15, "Flag", notes, { ...parts, outcome: -15 }, best, state);
  }
  if (r.kind === "delay" || r.kind === "falseStart") {
    return finish(-10, "Flag", [r.note], parts, best, state);
  }
  if (r.kind === "offside") {
    return finish(60, "Free yards", [r.note, "The hard count works best on 3rd down and against aggressive fronts."], parts, best, state);
  }
  if (r.kind === "int") {
    notes.unshift(intNote(state));
    return finish(-40, "Pick", notes, { outcome: -40, decision: 0, timing: 0, placement: 0, presnap: 0 }, best, state);
  }
  if (r.kind === "sack") {
    label = r.fumble ? "Strip sack" : "Sack";
    parts.outcome = r.turnover ? -40 : -20;
    notes.unshift(sackNote(state));
    if (state.hotFree && !ti) notes.push("A rusher came free: that one is yours. Throw hot to the flame route.");
    if (state.down === 3) notes.push("Live for the next down: on 3rd down a throwaway keeps field-goal range; a sack can lose it.");
    return finish(parts.outcome + parts.presnap, label, notes, parts, best, state);
  }
  if (r.kind === "grounding") {
    notes.unshift("Intentional grounding: still inside the tackle box, under pressure, no receiver in the area. Slide outside the tackles first, then throw it past the line.");
    return finish(-25, "Grounding", notes, { ...parts, outcome: -25 }, best, state);
  }

  // Timing: on the beat, or early (anticipation), is full marks.
  if (ti && ti.throwaway) {
    parts.timing = 20;
  } else if (ti && oracleRead) {
    const w = state.knobs.rhythmWidth;
    const d = ti.t - oracleRead.idealT;
    if (d >= -0.4 && d <= w) {
      parts.timing = 30;
      if (d < -0.12) notes.push("Anticipation: the ball was out before he broke. That's throwing a guy open.");
    } else if (d < -0.4) {
      parts.timing = Math.round(clamp(30 - (-0.4 - d) * 40, 8, 30));
      notes.push(`Early: the window opened at ${oracleRead.idealT.toFixed(2)} s.`);
    } else {
      parts.timing = Math.round(clamp(30 - (d - w) * 45, 0, 30));
      notes.push(`Late: the window was at ${oracleRead.idealT.toFixed(2)} s and the ball came out at ${ti.t.toFixed(2)} s.`);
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
    if (ti.stare > 0.8 && r.kind !== "complete" && ["C2", "C3", "C4", "C6", "FZ"].includes(family)) notes.push("You stared him down. Zone defenders read your eyes and drifted to the throw.");
    if (ti.lookedOff && r.kind === "complete") notes.push("You looked one way and threw the other. That's how you move a safety.");
  } else if (ti && ti.throwaway) {
    parts.decision = state.pressure.level === "clean" ? 15 : 35;
  }

  if (state.ball && state.ball.windDrift > 1.5 && !(ti && ti.throwaway)) notes.push(`The wind moved it ${state.ball.windDrift.toFixed(1)} yards. Aim into it, and use a lower ball.`);
  // Placement from the catch point.
  const ci = state.catchInfo;
  if (ci && ti && !ti.throwaway) {
    if (r.kind === "complete") parts.placement = Math.round(20 * clamp((ci.sep + 0.5) / 2.8, 0.2, 1));
    else if (ci.kind === "incomplete" && ci.why === "dropped") parts.placement = 14;
    else if (ci.kind === "incomplete" && ci.why === "contested") parts.placement = 6;
  }

  if (r.kind === "complete") {
    const y = r.yards;
    let o = clamp(30 + y * 3, 5, 90);
    const conv = y >= state.togo;
    if (conv) o = clamp(o + 25, 0, 100);
    if (r.td) o = 100;
    if (!conv && state.down >= 3) {
      o = Math.min(o, 25);
      notes.push(`Short of the sticks on ${state.down === 3 ? "3rd" : "4th"} down. Throw it past the line to gain.`);
    }
    parts.outcome = Math.round(o);
    const total = parts.outcome + parts.decision + parts.timing + parts.placement + parts.presnap;
    const air = state.catchPoint ? state.catchPoint.y - state.los : 0;
    if (parts.placement >= 16 && parts.timing >= 26 && parts.decision >= 40 && (conv || r.td) && air >= 10) label = "Dime";
    else if (parts.placement >= 16 && parts.timing >= 26 && parts.decision >= 40 && (conv || r.td)) label = "Laser";
    else if (parts.placement >= 11) label = "Catchable";
    else label = "Contested";
    if (r.td) notes.unshift("Touchdown!");
    else if (conv) notes.unshift(`Moves the chains: +${y.toFixed(0)}.`);
    else notes.unshift(`Gain of ${y.toFixed(0)}.`);
    return finish(total, label, notes, parts, best, state);
  }
  if (r.kind === "scramble") {
    parts.outcome = clamp(Math.round(20 + r.yards * 3 + (r.yards >= state.togo ? 25 : 0)), -10, 90);
    notes.unshift(r.yards >= state.togo ? "Scrambled for the first down." : `Scramble for ${r.yards.toFixed(0)}.`);
    return finish(parts.outcome + parts.presnap + parts.decision * 0.3, "Scramble", notes, parts, best, state);
  }
  // Incomplete
  if (ti && ti.throwaway) {
    parts.outcome = 15;
    label = "Throwaway";
    notes.unshift(state.pressure.level === "clean" ? "Threw it away with time. Was there really nothing?" : "Smart throwaway. Live for the next down.");
  } else {
    parts.outcome = 0;
    if (ti && ti.keyboard && r.why === "broken up") notes.push("Click around the receiver to place the ball away from the defender.");
    label = r.why === "broken up" ? "Into leverage" : r.why === "dropped" ? "Drop" : r.why === "contested" ? "Contested" : r.why === "tipped" || r.why === "batted at the line" ? "Tipped" : "Incomplete";
    notes.unshift(incNote(r));
  }
  return finish(parts.outcome + parts.decision + parts.timing + parts.placement + parts.presnap, label, notes, parts, best, state);
}

function finish(total, label, notes, parts, best, state) {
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
    everyThrow: state.analysis && !state.killed && !state.audibled && !state.motion && !state.maxProtect ? state.analysis.reads.map((r) => ({ ...r, label: state.byId[r.id].label, route: state.byId[r.id].route ? state.byId[r.id].route.name : "" })) : null,
  };
}

function shellName(s) {
  return s === "2" ? "two-high" : s === "1" ? "one-high" : "zero-high";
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
  switch (r.why) {
    case "broken up":
      return "Broken up. The ball went to the defender's leverage; put it away from him.";
    case "dropped":
      return "Dropped. Catchable ball; nothing more you could do.";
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
