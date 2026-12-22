// Whether the pitch man of an option gets outside the quarterback before he has to
// decide. That turns on both paths, on who else is out there and on how fast they all
// are, so a few snaps are run to see.
import { createSandboxPlay, stepSandboxPlay, DT } from "./runner.js";
import { drawnWrong, isOption, manOf, meetingOf, startOf } from "./ball-steps.js";

const LOOKS = ["cover4", "cover3", "cover1", "twoMan", "tampa2", "palms", "cover0", "cover2"];
const PITCHED = 2; // as many as this and he does get there
const KEPT = 3; // and as many as this and he doesn't
const LONGEST = 10; // seconds
const KNOWN = 40; // answers to remember

const known = new Map(); // by play and step
const latest = new WeakMap(); // by step

// One snap on which the man he reads goes for the quarterback, so that he should
// pitch it. Returns whether he did, or null when it never came to that.
function pitchesIt(spec, stepId, coverage, seed) {
  const state = createSandboxPlay(spec, { coverage, seed, noFlags: true });
  let step = null;
  for (let i = 0; i < LONGEST / DT && state.phase !== "dead"; i++) {
    stepSandboxPlay(state, DT);
    if (!step && state.way) {
      step = state.way.steps.find((s) => s.id === stepId);
      for (const s of state.way.steps) if (s.man?.option?.step === s) s.man.option.takes = s === step ? "keep" : "give";
    }
    if (step?.resolved) return state.way.log.some((e) => e.kind === "pitch" && e.toId === step.toId);
  }
  return null;
}

function getsThere(spec, step) {
  let pitched = 0;
  let kept = 0;
  for (const [i, coverage] of LOOKS.entries()) {
    const did = pitchesIt(spec, step.id, coverage, 77 + i);
    if (did) pitched += 1;
    else if (did === false) kept += 1;
    if (pitched >= PITCHED) return true;
    if (kept >= KEPT) return false;
  }
  return pitched >= kept;
}

function isLate(spec, step) {
  const key = JSON.stringify([step.id, spec.players, spec.assignments, spec.ballGraph, spec.playType, spec.presnap, spec.drop, spec.protection]);
  if (!known.has(key)) {
    if (known.size >= KNOWN) known.delete(known.keys().next().value);
    known.set(key, !getsThere(spec, step));
  }
  latest.set(step, known.get(key));
  return known.get(key);
}

// What is wrong with a step, for the list and the board. With `asLast` it says what it
// last said about the pitch man, as under a drag and while the play runs.
export function troubleWith(spec, step, { asLast = false } = {}) {
  const wrong = drawnWrong(spec, step);
  if (wrong || !isOption(spec, step) || !(asLast ? latest.get(step) : isLate(spec, step))) return wrong;
  const to = manOf(spec, step.toId);
  const by = manOf(spec, step.actorId);
  const side = Math.sign(meetingOf(spec, step).dx - startOf(spec, by).dx);
  const text = (startOf(spec, by).dx - startOf(spec, to).dx) * side > 1
    ? `${to.label} starts too far away to get outside ${by.label} in time, so ${by.label} will mostly keep it. Start him closer, or pick somebody else.`
    : `${by.label} won't have time to get it to ${to.label} here, so he will mostly keep it. Change the paths, or pick somebody else.`;
  return { kind: "late", illegal: false, text };
}
