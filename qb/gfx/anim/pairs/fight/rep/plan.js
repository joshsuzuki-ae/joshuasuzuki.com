// How a rep of pass protection develops: which rush the defender brings,
// how the blocker meets it, and the shape each rush takes over time.
import { track } from "../moves.js";

// The four rushes. lean, hip, wide, stag shape the rusher's stance;
// `give` is what the rush does to the blocker's lean. `half` is how far
// off the blocker's middle he works; `cant` and `blade` tilt and turn him.
export const RUSHES = {
  power: { name: "power", lean: 0.04, hip: -0.03, wide: 0.02, stag: 0.06, stride: 0.92, lift: 0.0, give: 0.03, open: -0.02, half: 0.14, cant: 0.04, blade: 0.05 },
  speed: { name: "speed", lean: 0.02, hip: 0.01, wide: -0.03, stag: 0.1, stride: 1.08, lift: 0.03, give: 0.04, open: 0.0, half: 0.12, cant: -0.08, blade: 0.15 },
  inside: { name: "inside", lean: -0.06, hip: 0.01, wide: 0.0, stag: 0.03, stride: 0.95, lift: 0.01, give: 0.02, open: 0.03, half: 0.1, cant: 0.06, blade: 0.12 },
  swim: { name: "swim", lean: -0.08, hip: 0.03, wide: -0.01, stag: 0.04, stride: 1.0, lift: 0.01, give: 0.02, open: 0.01, half: 0.14, cant: 0.08, blade: 0.18 },
};

// How a blocker carries himself.
export const BLOCKS = {
  anchor: { name: "anchor", lean: 0.03, hip: -0.03, wide: 0.05, stag: 0.0, stride: 1.05, flare: 0.35, open: 0.0, cant: 0.04, blade: 0.04, shift: 0.8 },
  mirror: { name: "mirror", lean: -0.07, hip: 0.01, wide: 0.03, stag: -0.03, stride: 0.92, flare: 0.45, open: 0.02, cant: 0.1, blade: 0.1, shift: 1.4 },
  punch: { name: "punch", lean: -0.11, hip: 0.03, wide: 0.0, stag: 0.04, stride: 0.97, flare: 0.3, open: 0.05, cant: 0.08, blade: 0.2, shift: 1.1 },
  drive: { name: "drive", lean: 0.12, hip: -0.01, wide: 0.03, stag: 0.1, stride: 1.0, flare: 0.55, open: -0.03, cant: 0.12, blade: 0.16, shift: 1.1 },
};
const NAMES = Object.keys(BLOCKS);

// How the two carry their heads. `chin` lifts the eyes of the blocker and
// the rusher, `beside` sets the helmets further off each other sideways,
// `slip` leans each away from the other, `chest` holds the upper back up
// and `tall` raises the blocker's hips over the rusher's.
export const HEADS = {
  beside: { name: "beside", chin: [0.16, 0.1], beside: 0.16, slip: 0.1, chest: 0.1, tall: 0.02, open: 0.02 },
  over: { name: "over", chin: [0.22, -0.02], beside: 0.1, slip: 0.07, chest: 0.12, tall: 0.05, open: 0.05 },
  square: { name: "square", chin: [0.14, 0.14], beside: 0.04, slip: 0.04, chest: 0.1, tall: 0.01, open: 0.08 },
  tucked: { name: "tucked", chin: [-0.12, -0.14], beside: 0.04, slip: 0.03, chest: 0.0, tall: -0.01, open: -0.02 },
};
const HEAD_DEAL = ["beside", "over", "beside", "square", "tucked", "over", "beside"];
// Dealt round the pairs of one snap. Most rushes go into the blocker.
const EDGE = ["speed", "power", "inside", "speed", "power", "swim", "speed", "power"];
const INNER = ["power", "swim", "power", "inside", "power", "swim", "power", "inside"];

// `deal` counts the pairs of one snap, so neighbours differ.
export function deal(R, edge, d, named) {
  const n = d ? d.n : Math.floor(R() * 32), o = d ? d.o : Math.floor(R() * 4096);
  const pool = edge ? EDGE : INNER;
  const rush = named || pool[((d && d.r != null ? d.r : n) + o) % pool.length];
  const block = NAMES[(n * 3 + (o >> 3)) % NAMES.length];
  // About one rep in four holds a single fit. A swim is all hands.
  const q = (n * 5 + (o >> 6)) % 7;
  const quiet = rush !== "swim" && (q === 1 || q === 4);
  // Spread of lean between reps, dealt so that each snap has some of both.
  const spread = (((n * 2 + (o >> 9)) % 5) - 2) / 2;
  const room = (((n * 3 + (o >> 11)) % 5) - 2) / 2;
  const head = HEADS[HEAD_DEAL[(n * 3 + (o >> 1)) % HEAD_DEAL.length]];
  return { b: RUSHES[rush], a: BLOCKS[block], quiet, spread, room, head };
}

// Chance that a blocker's hand lands on the chest, a shoulder or an arm.
export function fitOdds(edge, rush) {
  if (edge) return rush === "power" ? [0.44, 0.48, 0.08] : rush === "speed" ? [0.18, 0.7, 0.12] : [0.3, 0.58, 0.12];
  return rush === "inside" ? [0.62, 0.08, 0.3] : rush === "power" ? [0.8, 0.04, 0.16] : [0.7, 0.08, 0.22];
}

// ---- Shapes over time.
// off    yards the rusher's chest is to `side` of the blocker's
// surge  yards the pair moves toward the rusher's end
// sway   yards the pair moves toward `side`
// open   extra room between the chests
// fa, fb how far each turns with the line between them (1 faces the other)
// turn   both: + turns the same way round as going to `side`
// roll   both: + leans toward `side`
// pitch, rise, and `nod` for the chin
// on, off  hand on the `side` lane and the other: [away, up, out]
// arc    the rusher's far arm going over the top: w and ang
// cross  the arc sets its own offset, so that he can cross the face
// beats  when hands re-set: [t, who (0 blocker, 1 rusher), lane (1 on, -1 off), path]
const H = (away, up, out) => ({ away, up, out });
const HCH = ["away", "up", "out"];
// A hand that comes off and goes home again from t.
const jab = (t, away, up, out = 0.08, len = 0.3) => {
  const m = t + len * 0.45, e = t + len;
  return H([[t, 0], [m, away], [e, 0]], [[t, 0], [m, up], [e, 0.05], [e + 0.3, 0]], [[t, 0], [m, out], [e, 0]]);
};

export const ARCS = {
  // Gathers low, strikes up under the pads with the arms extending, and
  // walks the blocker back upright in two heaves.
  power: {
    dur: 1.25, beats: [[0.25, 1, 1, "both"], [0.95, 0, -1, "drop"]],
    off: [[0, 0.0], [0.5, 0.1], [0.85, -0.06], [1.25, 0.04]],
    surge: [[0, 0], [0.25, 0.06], [0.5, -0.16], [0.75, -0.16], [1.0, -0.26], [1.25, -0.2]],
    sway: [[0, 0], [0.5, 0.1], [0.9, -0.06], [1.25, 0]],
    open: [[0, 0], [0.25, -0.04], [0.4, -0.08], [0.6, 0.1], [0.8, -0.04], [1.0, 0.08], [1.25, 0.02]],
    fa: [[0, 1]], fb: [[0, 1]],
    b: { pitch: [[0, 0.04], [0.25, 0.24], [0.45, 0.1], [0.62, 0.06], [0.8, 0.2], [1.0, 0.08], [1.25, 0.04]],
      rise: [[0, -0.02], [0.25, -0.13], [0.48, 0.05], [0.62, 0.02], [0.8, -0.09], [1.02, 0.03], [1.25, -0.02]],
      turn: [[0, 0], [0.25, -0.2], [0.5, 0.22], [0.85, -0.2], [1.25, 0]], roll: [[0, 0], [0.5, 0.12], [0.7, -0.1], [0.95, 0.1], [1.25, 0]],
      nod: [[0, 0], [0.25, -0.1], [0.5, 0.12], [1.25, 0]],
      on: H([[0, 0], [0.12, 0.05], [0.28, 0.2], [0.45, 0]], [[0, -0.04], [0.28, -0.18], [0.5, 0.12], [0.8, -0.06], [1.0, 0.1], [1.25, 0.02]], null),
      off: H([[0, 0], [0.14, 0.05], [0.3, 0.2], [0.47, 0]], [[0, -0.04], [0.3, -0.18], [0.52, 0.12], [0.82, -0.06], [1.02, 0.1], [1.25, 0.02]], null) },
    a: { pitch: [[0, 0.04], [0.3, 0.14], [0.52, -0.32], [0.7, -0.24], [0.84, -0.06], [1.04, -0.26], [1.25, -0.08]],
      rise: [[0, 0], [0.3, -0.04], [0.52, 0.1], [0.7, 0.07], [0.84, -0.02], [1.04, 0.07], [1.25, 0.01]],
      turn: [[0, 0], [0.35, 0], [0.55, 0.28], [0.9, -0.2], [1.25, 0]], roll: [[0, 0], [0.35, 0], [0.55, 0.16], [0.75, -0.12], [1.0, 0.1], [1.25, 0]],
      nod: [[0, 0], [0.35, 0], [0.55, 0.25], [0.85, 0.05], [1.25, 0]],
      on: H([[0, 0], [0.38, 0], [0.55, 0.14], [0.8, 0]], [[0, 0], [0.55, 0.14], [0.85, 0]], [[0, 0], [0.38, 0], [0.56, 0.22], [0.85, 0.02]]),
      off: H([[0, 0], [0.4, 0], [0.58, 0.12], [0.85, 0]], [[0, 0], [0.58, 0.1], [0.9, 0]], [[0, 0], [0.4, 0], [0.6, 0.2], [0.9, 0.02]]) },
  },
  // One arm locked out into the middle of the chest.
  long: {
    dur: 1.15, beats: [[0.15, 1, -1, "refit"], [0.8, 0, 1, "chop"]], long: true,
    off: [[0, 0.0], [0.4, 0.16], [1.15, 0.1]],
    surge: [[0, 0], [0.15, 0.04], [0.4, -0.16], [1.15, -0.18]],
    open: [[0, 0], [0.15, -0.04], [0.38, 0.2], [0.8, 0.16], [1.15, 0.06]],
    fa: [[0, 1]], fb: [[0, 0.8]],
    b: { pitch: [[0, 0.04], [0.15, 0.16], [0.4, 0.14], [0.7, 0.04], [1.15, 0.02]], rise: [[0, 0], [0.15, -0.1], [0.42, 0.04], [0.8, 0], [1.15, 0]],
      turn: [[0, 0], [0.15, -0.25], [0.4, 0.6], [0.85, 0.5], [1.15, 0.2]], roll: [[0, 0], [0.4, -0.1], [1.15, 0]],
      on: H([[0, 0], [0.35, 0.3], [0.85, 0.26], [1.15, 0.08]], [[0, 0], [0.35, -0.24], [0.85, -0.2], [1.15, -0.04]], [[0, 0], [0.35, 0.14], [1.15, 0.04]]) },
    a: { pitch: [[0, 0], [0.25, 0.06], [0.48, -0.28], [0.8, -0.16], [1.15, -0.04]], rise: [[0, 0], [0.25, -0.02], [0.48, 0.08], [1.15, 0]],
      turn: [[0, 0], [0.25, 0], [0.5, -0.38], [1.15, -0.05]], roll: [[0, 0], [0.5, -0.14], [1.15, 0]], nod: [[0, 0], [0.3, 0], [0.5, 0.2], [1.0, 0]] },
  },
  // Engaged on the move off the outside shoulder: runs tall at the edge,
  // swats the outside hand, then drops and bends under it.
  speed: {
    dur: 1.4, beats: [[0.4, 1, -1, "chop"], [1.0, 0, 1, "refit"]],
    off: [[0, 0.08], [0.35, 0.3], [0.6, 0.3], [0.9, 0.44], [1.15, 0.42], [1.4, 0.3]],
    surge: [[0, 0], [0.6, -0.06], [1.0, -0.2], [1.4, -0.16]],
    sway: [[0, 0], [0.5, 0.12], [1.1, 0.18], [1.4, 0.12]],
    open: [[0, 0.04], [0.35, 0.1], [0.6, 0.06], [0.9, -0.04], [1.4, 0.0]],
    fa: [[0, 0.8], [0.9, 0.85]], fb: [[0, 0.3], [0.5, 0.1], [1.0, 0.45], [1.4, 0.6]],
    loose: 0.9,
    b: { pitch: [[0, 0.06], [0.3, -0.12], [0.55, -0.1], [0.82, 0.22], [1.1, 0.18], [1.4, 0.06]],
      rise: [[0, 0.02], [0.3, 0.08], [0.55, 0.06], [0.82, -0.13], [1.1, -0.11], [1.4, -0.04]],
      turn: [[0, -0.1], [0.4, -0.3], [0.85, 0.15], [1.4, 0.1]], roll: [[0, -0.1], [0.5, -0.14], [0.85, -0.4], [1.15, -0.36], [1.4, -0.2]],
      nod: [[0, 0], [0.3, 0.1], [0.85, 0.05]],
      off: H([[0, 0], [0.3, 0.04], [0.45, 0.16], [0.62, 0.02], [0.75, 0.16], [0.95, 0]], [[0, 0], [0.3, 0.06], [0.45, 0.16], [0.6, -0.2], [0.75, -0.26], [0.98, 0.18], [1.3, 0.04]], [[0, 0], [0.6, 0.1], [0.95, 0]]) },
    a: { pitch: [[0, 0.02], [0.35, -0.08], [0.6, 0.0], [0.95, 0.22], [1.4, 0.08]], rise: [[0, 0], [0.35, 0.04], [0.6, 0.03], [0.95, -0.08], [1.4, -0.02]],
      turn: [[0, 0.1], [0.7, 0.05], [1.0, 0.35], [1.4, 0.2]], roll: [[0, 0.06], [0.6, 0.06], [0.95, 0.22], [1.4, 0.1]],
      on: H([[0, 0], [0.5, 0], [0.68, 0.14], [1.0, 0]], [[0, 0], [0.5, 0.04], [0.7, -0.24], [1.05, 0.02]], [[0, 0], [0.7, 0.12], [1.05, 0]]) },
  },
  // Shows the other way, dips, and crosses the face.
  inside: {
    dur: 1.35, beats: [[0.2, 1, -1, "refit"], [0.62, 1, 1, "swipe"]], cross: true,
    off: [[0, -0.05], [0.3, -0.42], [0.5, -0.42], [0.9, 0.44], [1.1, 0.42], [1.35, 0.28]],
    surge: [[0, 0], [0.3, -0.06], [0.55, 0.04], [1.0, -0.16], [1.35, -0.14]],
    sway: [[0, 0], [0.45, -0.16], [1.05, 0.12], [1.35, 0.12]],
    open: [[0, 0.02], [0.5, 0.04], [0.7, 0.12], [0.95, -0.02], [1.35, 0.02]],
    fa: [[0, 0.8], [0.7, 0.5], [1.2, 0.9]], fb: [[0, 0.6], [0.6, 0.15], [1.0, 0.3], [1.35, 0.6]],
    b: { pitch: [[0, 0], [0.3, -0.14], [0.45, -0.12], [0.65, 0.24], [0.95, 0.14], [1.35, 0.02]],
      rise: [[0, 0], [0.3, 0.08], [0.45, 0.06], [0.65, -0.13], [0.95, -0.08], [1.35, 0]],
      turn: [[0, 0], [0.32, -0.5], [0.5, -0.45], [0.85, 0.6], [1.1, 0.45], [1.35, 0.15]], roll: [[0, 0], [0.32, -0.24], [0.5, -0.2], [0.75, 0.24], [1.1, -0.12], [1.35, -0.05]],
      nod: [[0, 0], [0.3, 0.1], [0.65, -0.05], [1.0, 0.08]],
      on: H([[0, 0], [0.55, 0.1], [0.7, 0.22], [0.95, 0.12], [1.3, 0.02]], [[0, 0], [0.55, 0.1], [0.68, 0.18], [0.88, -0.22], [1.3, 0]], [[0, 0], [0.65, 0.1], [0.88, 0.24], [1.3, 0]]),
      off: H([[0, 0], [0.6, 0.06], [0.75, 0.16], [1.0, 0]], [[0, 0], [0.72, -0.24], [1.0, 0.14], [1.3, 0]], null) },
    a: { pitch: [[0, 0], [0.4, -0.06], [0.6, 0.04], [0.95, 0.22], [1.35, 0.04]], rise: [[0, 0], [0.4, 0.05], [0.6, 0.04], [1.0, -0.07], [1.35, 0]],
      turn: [[0, 0], [0.45, -0.42], [0.75, -0.36], [1.15, 0.4], [1.35, 0.2]], roll: [[0, 0], [0.45, -0.22], [0.72, -0.18], [1.1, 0.16], [1.35, 0.04]],
      on: H([[0, 0], [0.7, 0.04], [0.9, 0.2], [1.3, 0]], [[0, 0], [0.7, 0], [0.9, -0.24], [1.3, 0]], [[0, 0], [0.9, 0.16], [1.3, 0]]) },
  },
  // Pulls the near arm down and throws the other over the top.
  swim: {
    dur: 1.2, beats: [[0.12, 1, -1, "swim"], [0.85, 0, 1, "refit"]],
    arc: { w: [[0, 0], [0.12, 0], [0.3, 1], [0.7, 1], [0.98, 0]], ang: [[0, -0.2], [0.22, 0.7], [0.4, 1.4], [0.52, 1.25], [0.7, 0.5], [0.9, 0.0]] },
    off: [[0, 0], [0.2, -0.16], [0.7, 0.4], [0.95, 0.36], [1.2, 0.2]],
    surge: [[0, 0], [0.2, 0.04], [0.75, -0.16], [1.2, -0.12]],
    sway: [[0, 0], [0.2, -0.06], [0.75, 0.12], [1.2, 0.1]],
    open: [[0, 0], [0.2, 0.06], [0.65, -0.06], [1.2, 0.0]],
    fa: [[0, 0.8], [0.9, 0.9]], fb: [[0, 0.6], [0.65, 0.2], [1.2, 0.6]],
    b: { pitch: [[0, 0], [0.2, 0.14], [0.45, -0.18], [0.8, 0.22], [1.2, 0.04]], rise: [[0, 0], [0.2, -0.08], [0.45, 0.09], [0.82, -0.09], [1.2, -0.02]],
      turn: [[0, 0], [0.2, -0.4], [0.65, 0.6], [0.95, 0.45], [1.2, 0.15]], roll: [[0, 0], [0.2, 0.08], [0.5, 0.22], [1.0, -0.1], [1.2, 0]],
      on: H([[0, 0], [0.25, 0.12], [0.6, 0.18], [1.1, 0.04]], [[0, 0], [0.25, -0.14], [0.6, -0.2], [1.1, -0.04]], [[0, 0], [0.5, 0.1], [1.1, 0]]) },
    a: { pitch: [[0, 0], [0.3, 0.2], [0.65, 0.26], [1.2, 0.04]], rise: [[0, 0], [0.3, -0.04], [0.65, -0.1], [1.2, 0]],
      turn: [[0, 0], [0.45, 0], [0.85, 0.45], [1.2, 0.15]], roll: [[0, 0], [0.3, 0.12], [0.7, 0.2], [1.2, 0]], nod: [[0, 0], [0.5, -0.15], [1.1, 0]],
      on: H([[0, 0], [0.25, 0.1], [0.6, 0.18], [1.1, 0]], [[0, 0], [0.25, -0.22], [0.6, -0.3], [1.1, 0]], [[0, 0], [0.5, 0.16], [1.1, 0]]),
      off: H([[0, 0], [0.6, 0.1], [1.1, 0]], [[0, 0], [0.6, -0.18], [1.1, 0]], null) },
  },
  // The blocker sinks his hips and stops the rush, standing the rusher up.
  anchor: {
    dur: 0.95, beats: [[0.1, 0, 1, "both"]],
    off: [[0, 0.06], [0.4, -0.08], [0.95, 0]],
    surge: [[0, -0.18], [0.35, -0.04], [0.95, -0.04]],
    open: [[0, 0.02], [0.18, -0.06], [0.42, 0.08], [0.7, 0.08], [0.95, 0.04]],
    fa: [[0, 1]], fb: [[0, 1]],
    a: { pitch: [[0, -0.08], [0.25, 0.26], [0.6, 0.2], [0.95, 0.06]], rise: [[0, 0.02], [0.25, -0.13], [0.6, -0.11], [0.95, -0.03]],
      turn: [[0, 0], [0.3, -0.2], [0.7, 0.1], [0.95, 0]], roll: [[0, 0], [0.3, -0.1], [0.95, 0]], nod: [[0, 0], [0.3, 0.1], [0.95, 0]],
      on: jab(0.02, 0.18, -0.14), off: jab(0.05, 0.18, -0.14) },
    b: { pitch: [[0, 0.06], [0.15, 0.08], [0.4, -0.3], [0.65, -0.22], [0.95, -0.06]], rise: [[0, 0], [0.15, -0.02], [0.4, 0.1], [0.65, 0.08], [0.95, 0.02]],
      turn: [[0, 0], [0.42, -0.28], [0.95, 0]], roll: [[0, 0], [0.42, -0.12], [0.95, 0]], nod: [[0, 0], [0.2, 0], [0.42, 0.22], [0.9, 0]],
      on: H([[0, 0], [0.2, 0], [0.42, 0.14], [0.75, 0]], [[0, 0], [0.42, 0.1], [0.8, 0]], [[0, 0], [0.2, 0], [0.44, 0.18], [0.8, 0]]) },
  },
  // The blocker gets back in front and rides him past.
  mirror: {
    dur: 0.95, beats: [[0.15, 0, 1, "refit"]],
    off: [[0, 0.26], [0.4, -0.1], [0.7, -0.04], [0.95, 0.04]],
    surge: [[0, -0.12], [0.4, -0.06], [0.95, -0.12]],
    sway: [[0, 0.1], [0.5, 0.24], [0.95, 0.18]],
    open: [[0, 0], [0.2, -0.04], [0.45, 0.1], [0.95, 0.06]],
    fa: [[0, 1]], fb: [[0, 0.5], [0.6, 0.9]],
    a: { pitch: [[0, 0.1], [0.25, 0.18], [0.5, -0.1], [0.95, 0]], rise: [[0, -0.02], [0.25, -0.1], [0.52, 0.04], [0.95, 0]],
      turn: [[0, 0.25], [0.45, -0.25], [0.95, 0]], roll: [[0, 0.14], [0.3, 0.2], [0.6, -0.08], [0.95, 0]], on: jab(0.1, 0.2, -0.16) },
    b: { pitch: [[0, 0.1], [0.25, 0.12], [0.5, -0.24], [0.95, -0.04]], rise: [[0, -0.05], [0.25, -0.06], [0.5, 0.08], [0.95, 0.02]],
      turn: [[0, 0.2], [0.5, -0.3], [0.95, 0]], roll: [[0, -0.2], [0.25, -0.18], [0.55, 0.14], [0.95, 0]], nod: [[0, 0], [0.3, 0], [0.5, 0.15], [0.9, 0]] },
  },
  // A fresh punch that stands the rusher up.
  punch: {
    dur: 0.9, beats: [[0.05, 0, 1, "both"]],
    off: [[0, 0.14], [0.4, -0.04], [0.9, 0.0]],
    surge: [[0, -0.12], [0.15, -0.14], [0.4, 0.04], [0.9, 0.0]],
    open: [[0, 0], [0.15, -0.06], [0.4, 0.13], [0.65, 0.12], [0.9, 0.06]],
    fa: [[0, 1]], fb: [[0, 1]],
    a: { pitch: [[0, 0.04], [0.15, -0.1], [0.38, 0.2], [0.9, 0.0]], rise: [[0, 0], [0.15, -0.08], [0.4, 0.05], [0.9, 0.02]],
      turn: [[0, 0.15], [0.15, 0.25], [0.4, -0.3], [0.9, 0]], on: jab(0.02, 0.24, -0.12, 0.08, 0.34), off: jab(0.05, 0.24, -0.12, 0.08, 0.34) },
    b: { pitch: [[0, 0.06], [0.25, 0.08], [0.48, -0.32], [0.7, -0.22], [0.9, -0.08]], rise: [[0, 0], [0.25, -0.02], [0.48, 0.1], [0.9, 0.02]],
      turn: [[0, 0.15], [0.28, 0.15], [0.5, -0.35], [0.9, 0]], roll: [[0, 0], [0.5, -0.14], [0.9, 0]], nod: [[0, 0], [0.3, 0], [0.5, 0.25], [0.9, 0]],
      on: H([[0, 0], [0.28, 0], [0.48, 0.16], [0.8, 0]], [[0, 0], [0.48, 0.12], [0.8, 0]], [[0, 0], [0.28, 0], [0.5, 0.2], [0.85, 0]]),
      off: H([[0, 0], [0.3, 0], [0.5, 0.12], [0.8, 0]], null, [[0, 0], [0.3, 0], [0.52, 0.16], [0.85, 0]]) },
  },
  // The blocker takes ground back.
  drive: {
    dur: 1.0, beats: [[0.1, 0, -1, "lift"]],
    off: [[0, 0.14], [0.5, -0.26], [1.0, -0.16]],
    surge: [[0, -0.12], [0.15, -0.14], [0.5, 0.1], [1.0, 0.08]],
    open: [[0, 0.02], [0.35, -0.06], [1.0, 0.0]],
    fa: [[0, 1]], fb: [[0, 1]],
    a: { pitch: [[0, 0.04], [0.3, 0.28], [0.7, 0.22], [1.0, 0.1]], rise: [[0, 0.02], [0.25, -0.11], [0.6, -0.06], [1.0, -0.02]],
      turn: [[0, 0.1], [0.5, -0.35], [1.0, -0.15]], roll: [[0, 0], [0.5, -0.14], [1.0, -0.06]], off: jab(0.05, 0.16, -0.14) },
    b: { pitch: [[0, 0.06], [0.15, 0.08], [0.42, -0.26], [0.75, -0.18], [1.0, -0.06]], rise: [[0, 0], [0.42, 0.08], [1.0, 0.02]],
      turn: [[0, 0.15], [0.6, -0.4], [1.0, -0.2]], roll: [[0, 0], [0.6, -0.16], [1.0, -0.06]], nod: [[0, 0], [0.45, 0.18], [1.0, 0]] },
  },
  // Swats the hands down, dips under and rips up through.
  rip: {
    dur: 1.05, beats: [[0.12, 1, -1, "rip"]],
    off: [[0, 0.04], [0.2, -0.04], [0.6, 0.38], [1.05, 0.2]],
    surge: [[0, -0.04], [0.2, 0.02], [0.65, -0.2], [1.05, -0.16]],
    sway: [[0, 0], [0.6, 0.12], [1.05, 0.1]],
    open: [[0, 0.06], [0.2, 0.1], [0.55, -0.06], [1.05, 0.02]],
    fa: [[0, 0.8]], fb: [[0, 0.7], [0.55, 0.2], [1.05, 0.5]],
    b: { pitch: [[0, 0], [0.15, -0.1], [0.42, 0.26], [0.6, 0.2], [0.82, -0.06], [1.05, 0.02]], rise: [[0, 0], [0.15, 0.05], [0.42, -0.13], [0.6, -0.11], [0.82, 0.04], [1.05, 0]],
      turn: [[0, 0], [0.5, -0.5], [0.85, 0.3], [1.05, 0.1]], roll: [[0, 0], [0.45, -0.3], [0.7, -0.24], [1.05, -0.06]],
      off: H([[0, 0], [0.3, 0.2], [0.65, 0]], [[0, 0], [0.35, -0.3], [0.7, 0.22], [1.0, 0.04]], null), on: H([[0, 0], [0.2, 0.14], [0.5, 0.2], [1.0, 0.04]], [[0, 0.1], [0.3, -0.22], [1.0, 0]], null) },
    a: { pitch: [[0, 0], [0.2, -0.04], [0.48, 0.22], [0.8, -0.1], [1.05, 0]], rise: [[0, 0], [0.48, -0.06], [0.8, 0.06], [1.05, 0]],
      turn: [[0, 0], [0.4, 0], [0.75, 0.42], [1.05, 0.1]], roll: [[0, 0], [0.6, 0.16], [1.05, 0]],
      on: H([[0, 0], [0.3, 0.16], [0.8, 0]], [[0, 0], [0.3, -0.24], [0.8, 0]], [[0, 0], [0.35, 0.12], [0.8, 0]]) },
  },
};
for (const [n, A] of Object.entries(ARCS)) A.name = n;

// What follows each rush when the rep goes on.
export const NEXT = { power: ["rip", "long", "inside", "power"], speed: ["inside", "rip", "power", "speed"], inside: ["rip", "power", "swim"], swim: ["rip", "power", "inside"] };

export const blankShape = () => {
  const man = () => ({ pitch: 0, rise: 0, turn: 0, roll: 0, nod: 0, on: { away: 0, up: 0, out: 0 }, off: { away: 0, up: 0, out: 0 } });
  return { off: 0, surge: 0, drive: 0, sway: 0, open: 0, fa: 1, fb: 1, arcW: 0, arcA: 0, loose: 0, cross: 0, a: man(), b: man() };
};

// Fills `S` from arc `A` at time t, with sideways channels signed by
// `side` and sized by `g`. `hands` sizes how far hands leave their holds.
export function shapeAt(S, A, t, side, g, hands = 1) {
  const g2 = g > 0 ? 0.6 + 0.4 * g : 0;
  S.off = track(A.off, t) * side * g; S.surge = track(A.surge, t) * g; S.sway = track(A.sway, t) * side * g;
  S.open = track(A.open, t) * g2; S.fa = A.fa && g > 0 ? track(A.fa, t) : 1; S.fb = A.fb && g > 0 ? track(A.fb, t) : 1;
  S.arcW = A.arc ? track(A.arc.w, t) : 0; S.arcA = A.arc ? track(A.arc.ang, t) : 0; S.loose = A.loose || 0; S.cross = A.cross ? 1 : 0;
  for (const w of WHO) {
    const D = A[w], o = S[w];
    o.pitch = track(D.pitch, t) * g2; o.rise = track(D.rise, t) * g2; o.nod = track(D.nod, t) * g2;
    o.turn = track(D.turn, t) * side * g2; o.roll = track(D.roll, t) * side * g2;
    for (const h of TWO) for (const c of HCH) o[h][c] = D[h] ? track(D[h][c], t) * hands : 0;
  }
  return S;
}

// Mixes `S` in over the shape `F` it came from; e = 1 is all `S`.
// `swap` says the two were written for opposite sides.
export function blendShape(S, F, e, swap) {
  for (const c of PAIR) S[c] = F[c] + (S[c] - F[c]) * e;
  for (const w of WHO) {
    const o = S[w], f = F[w];
    for (const c of BODY) o[c] = f[c] + (o[c] - f[c]) * e;
    for (const h of TWO) {
      const g = f[swap ? (h === "on" ? "off" : "on") : h];
      for (const c of HCH) o[h][c] = g[c] + (o[h][c] - g[c]) * e;
    }
  }
  return S;
}
const WHO = ["a", "b"], TWO = ["on", "off"], BODY = ["pitch", "rise", "turn", "roll", "nod"], PAIR = ["off", "surge", "sway", "open", "fa", "fb", "loose", "cross"];
