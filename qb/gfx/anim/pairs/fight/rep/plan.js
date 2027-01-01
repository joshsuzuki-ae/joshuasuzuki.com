// How a rep of pass protection develops: which rush the defender brings,
// how the blocker meets it, and the shape each rush takes over time.
import { track } from "../moves.js";

// The four rushes. lean, hip, wide, stag shape the rusher's stance;
// `give` is what the rush does to the blocker's lean. `half` is how far
// off the blocker's middle he works; `cant` and `blade` tilt and turn him.
export const RUSHES = {
  power: { name: "power", lean: 0.06, hip: -0.04, wide: 0.02, stag: 0.06, stride: 0.92, lift: 0.0, give: -0.06, open: 0.0, half: 0.12, cant: 0.04, blade: 0.05 },
  speed: { name: "speed", lean: 0.02, hip: 0.01, wide: -0.03, stag: 0.1, stride: 1.08, lift: 0.03, give: 0.07, open: -0.02, half: 0.14, cant: -0.06, blade: 0.15 },
  inside: { name: "inside", lean: -0.07, hip: 0.0, wide: 0.0, stag: 0.03, stride: 0.95, lift: 0.01, give: 0.04, open: 0.0, half: 0.08, cant: 0.06, blade: 0.12 },
  swim: { name: "swim", lean: -0.09, hip: 0.03, wide: -0.01, stag: 0.04, stride: 1.0, lift: 0.01, give: 0.05, open: 0.0, half: 0.14, cant: 0.08, blade: 0.18 },
};

// How a blocker carries himself.
export const BLOCKS = {
  anchor: { name: "anchor", lean: 0.03, hip: -0.04, wide: 0.05, stag: 0.0, stride: 1.05, flare: 0.35, open: 0.0, cant: 0.04, blade: 0.04, shift: 0.8 },
  mirror: { name: "mirror", lean: -0.08, hip: 0.01, wide: 0.03, stag: -0.03, stride: 0.92, flare: 0.45, open: 0.01, cant: 0.1, blade: 0.1, shift: 1.4 },
  punch: { name: "punch", lean: -0.12, hip: 0.03, wide: 0.0, stag: 0.04, stride: 0.97, flare: 0.3, open: 0.03, cant: 0.08, blade: 0.2, shift: 1.1 },
  drive: { name: "drive", lean: 0.14, hip: -0.01, wide: 0.03, stag: 0.1, stride: 1.0, flare: 0.55, open: -0.03, cant: 0.12, blade: 0.16, shift: 1.1 },
};
const NAMES = Object.keys(BLOCKS);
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
  const q = (n + (o >> 6)) % 6;
  const quiet = rush !== "swim" && (q === 1 || q === 4);
  // Spread of lean between reps, dealt so that each snap has some of both.
  const spread = (((n * 2 + (o >> 9)) % 5) - 2) / 2;
  return { b: RUSHES[rush], a: BLOCKS[block], quiet, spread };
}

// Chance that a blocker's hand lands on the chest, a shoulder or an arm.
export function fitOdds(edge, rush) {
  if (edge) return rush === "power" ? [0.48, 0.44, 0.08] : rush === "speed" ? [0.2, 0.66, 0.14] : [0.32, 0.54, 0.14];
  return rush === "inside" ? [0.68, 0.02, 0.3] : rush === "power" ? [0.88, 0.0, 0.12] : [0.76, 0.02, 0.22];
}

// ---- Shapes over time.
// off    yards the rusher's chest is to `side` of the blocker's
// surge  yards the pair moves toward the rusher's end
// sway   yards the pair moves toward `side`
// open   extra room between the chests
// fa, fb how far each turns with the line between them (1 faces the other)
// turn   both: + turns the same way round as going to `side`
// roll   both: + leans toward `side`
// pitch, rise
// on, off  hand on the `side` lane and the other: [away, up, out]
// arc    the rusher's far arm going over the top: w and ang
const H = (away, up, out) => ({ away, up, out });
export const CH = ["off", "surge", "sway", "open", "fa", "fb"];
export const MCH = ["pitch", "rise", "turn", "roll"];
export const HCH = ["away", "up", "out"];

export const ARCS = {
  // Under the pads, arms extending, then a long drive.
  power: {
    dur: 1.5, beats: [0.1, 0.85],
    off: [[0, 0.0], [0.6, 0.06], [1.1, -0.04], [1.5, 0.04]],
    surge: [[0, 0], [0.3, -0.14], [0.6, -0.16], [1.0, -0.26], [1.5, -0.24]],
    sway: [[0, 0], [0.6, 0.08], [1.1, -0.04], [1.5, 0]],
    open: [[0, -0.06], [0.3, 0.08], [0.7, 0.02], [1.0, 0.07], [1.5, 0.02]],
    fa: [[0, 1]], fb: [[0, 1]],
    b: { pitch: [[0, 0.08], [0.3, 0.1], [0.7, 0.04], [1.0, 0.1], [1.5, 0.04]], rise: [[0, -0.06], [0.3, 0.0], [0.7, -0.05], [1.0, 0.0], [1.5, -0.02]], turn: [[0, 0], [0.6, 0.18], [1.1, -0.12], [1.5, 0]], roll: [[0, 0], [0.6, 0.08], [1.1, -0.05], [1.5, 0]],
      on: H(null, [[0, -0.08], [0.3, 0.05], [1.5, 0.02]]), off: H(null, [[0, -0.08], [0.3, 0.05], [1.5, 0.02]]) },
    a: { pitch: [[0, 0.04], [0.3, -0.12], [0.7, -0.05], [1.0, -0.1], [1.5, -0.03]], rise: [[0, 0], [0.3, 0.06], [0.7, 0.01], [1.0, 0.05], [1.5, 0]], turn: [[0, 0], [0.7, 0.2], [1.2, -0.1], [1.5, 0]], roll: [[0, 0], [0.7, 0.08], [1.2, -0.05], [1.5, 0]] },
  },
  // One arm locked out into the middle of the chest.
  long: {
    dur: 1.4, beats: [0.1, 0.8], long: true,
    off: [[0, 0.0], [0.4, 0.1], [1.4, 0.1]],
    surge: [[0, 0], [0.3, -0.1], [1.4, -0.16]],
    open: [[0, 0], [0.3, 0.13], [1.0, 0.1], [1.4, 0.05]],
    fa: [[0, 1]], fb: [[0, 0.8]],
    b: { pitch: [[0, 0.04], [0.3, 0.1], [1.4, 0.04]], rise: [[0, -0.03], [0.3, 0.02], [1.4, 0]], turn: [[0, 0], [0.3, 0.5], [1.0, 0.45], [1.4, 0.2]], roll: [[0, 0], [0.4, -0.06], [1.4, 0]],
      on: H([[0, 0], [0.3, 0.22], [1.0, 0.2], [1.4, 0.08]], [[0, 0], [0.3, -0.15], [1.4, -0.06]], [[0, 0], [0.3, 0.1]]) },
    a: { pitch: [[0, 0], [0.35, -0.1], [1.4, -0.05]], rise: [[0, 0], [0.35, 0.05], [1.4, 0]], turn: [[0, 0], [0.4, -0.25], [1.4, -0.05]], roll: [[0, 0], [0.4, -0.08], [1.4, 0]] },
  },
  // Engaged on the move off the outside shoulder, then the bend.
  speed: {
    dur: 1.7, beats: [0.45, 1.1],
    off: [[0, 0.12], [0.5, 0.24], [1.1, 0.3], [1.7, 0.26]],
    surge: [[0, 0], [0.8, -0.1], [1.7, -0.16]],
    sway: [[0, 0], [0.8, 0.12], [1.7, 0.1]],
    open: [[0, 0.02], [0.6, 0.0], [1.2, -0.06], [1.7, -0.04]],
    fa: [[0, 0.8], [1.0, 0.9]], fb: [[0, 0.15], [0.8, 0.2], [1.4, 0.7]],
    loose: 0.85,
    b: { pitch: [[0, 0.06], [0.8, 0.04], [1.3, 0.1], [1.7, 0.08]], rise: [[0, 0.02], [0.8, 0.0], [1.3, -0.07], [1.7, -0.06]], turn: [[0, -0.1], [1.0, -0.05], [1.5, 0.1]], roll: [[0, -0.14], [0.8, -0.16], [1.3, -0.28], [1.7, -0.26]],
      off: H([[0, 0], [0.5, 0.02], [0.8, 0.08], [1.1, 0]], [[0, 0], [0.6, 0.04], [0.9, -0.12], [1.2, 0.06]], [[0, 0], [0.9, 0.06], [1.2, 0]]) },
    a: { pitch: [[0, 0.04], [1.0, 0.08], [1.7, 0.1]], rise: [[0, 0], [1.2, -0.03]], turn: [[0, 0.1], [1.0, 0.2]], roll: [[0, 0.06], [1.2, 0.1]] },
  },
  // Shows the other way, dips, and crosses the face.
  inside: {
    dur: 1.5, beats: [0.15, 0.6],
    off: [[0, 0], [0.3, -0.3], [0.45, -0.28], [0.9, 0.3], [1.5, 0.2]],
    surge: [[0, 0], [0.5, 0.02], [1.0, -0.14], [1.5, -0.14]],
    sway: [[0, 0], [0.45, -0.14], [1.1, 0.1], [1.5, 0.12]],
    open: [[0, 0], [0.5, 0.04], [0.9, -0.05], [1.5, 0]],
    fa: [[0, 0.8], [0.6, 0.5], [1.2, 0.9]], fb: [[0, 0.6], [0.6, 0.2], [1.0, 0.3], [1.5, 0.6]],
    b: { pitch: [[0, 0], [0.35, -0.06], [0.65, 0.12], [1.0, 0.08], [1.5, 0.04]], rise: [[0, 0], [0.35, 0.03], [0.62, -0.08], [1.0, -0.04], [1.5, -0.02]],
      turn: [[0, 0], [0.35, -0.35], [0.8, 0.45], [1.1, 0.35], [1.5, 0.15]], roll: [[0, 0], [0.35, -0.14], [0.7, 0.14], [1.1, -0.1], [1.5, -0.05]],
      on: H([[0, 0], [0.6, 0.1], [0.9, 0.16], [1.3, 0.04]], [[0, 0], [0.6, 0.12], [0.85, -0.14], [1.3, 0]], [[0, 0], [0.8, 0.1], [1.3, 0]]),
      off: H([[0, 0], [0.6, 0.1], [0.9, 0]], [[0, 0], [0.65, -0.14], [0.95, 0.08], [1.3, 0]]) },
    a: { pitch: [[0, 0], [0.4, 0.06], [0.9, 0.12], [1.5, 0.04]], rise: [[0, 0], [0.9, -0.03], [1.5, 0]], turn: [[0, 0], [0.5, -0.3], [0.75, -0.2], [1.15, 0.3], [1.5, 0.1]], roll: [[0, 0], [0.5, -0.12], [1.1, 0.1], [1.5, 0]],
      on: H([[0, 0], [0.65, 0.06], [0.9, 0.14], [1.3, 0]], [[0, 0], [0.85, -0.14], [1.3, 0]]) },
  },
  // Pulls the near arm down and throws the other over the top.
  swim: {
    dur: 1.3, beats: [0.1, 0.75],
    arc: { w: [[0, 0], [0.1, 0], [0.3, 1], [0.7, 1], [1.0, 0]], ang: [[0, -0.3], [0.25, 0.9], [0.42, 1.45], [0.65, 0.6], [0.85, 0.2]] },
    off: [[0, 0], [0.2, -0.1], [0.65, 0.28], [1.3, 0.16]],
    surge: [[0, 0], [0.2, 0.03], [0.7, -0.14], [1.3, -0.12]],
    sway: [[0, 0], [0.7, 0.1], [1.3, 0.1]],
    open: [[0, 0], [0.2, 0.02], [0.6, -0.08], [1.3, -0.02]],
    fa: [[0, 0.8], [0.9, 0.9]], fb: [[0, 0.6], [0.6, 0.2], [1.3, 0.6]],
    b: { pitch: [[0, 0], [0.2, 0.06], [0.42, -0.1], [0.75, 0.12], [1.3, 0.04]], rise: [[0, 0], [0.2, -0.04], [0.42, 0.05], [0.8, -0.04], [1.3, -0.02]],
      turn: [[0, 0], [0.2, -0.3], [0.6, 0.5], [0.9, 0.4], [1.3, 0.15]], roll: [[0, 0], [0.2, 0.06], [0.5, 0.14], [1.0, -0.06], [1.3, 0]],
      on: H([[0, 0], [0.25, 0.1], [0.6, 0.16], [1.1, 0.04]], [[0, 0], [0.25, -0.16], [0.6, -0.22], [1.1, -0.04]], [[0, 0], [0.5, 0.08], [1.1, 0]]) },
    a: { pitch: [[0, 0], [0.3, 0.12], [0.7, 0.14], [1.3, 0.04]], rise: [[0, 0], [0.6, -0.04], [1.3, 0]], turn: [[0, 0], [0.45, 0], [0.85, 0.35], [1.3, 0.1]], roll: [[0, 0], [0.3, 0.08], [0.7, 0.14], [1.3, 0]],
      on: H([[0, 0], [0.25, 0.08], [0.6, 0.14], [1.1, 0]], [[0, 0], [0.25, -0.16], [0.6, -0.22], [1.1, 0]], [[0, 0], [0.5, 0.12], [1.1, 0]]),
      off: H([[0, 0], [0.6, 0.06], [1.1, 0]], [[0, 0], [0.6, -0.12], [1.1, 0]]) },
  },
  // The blocker sinks his hips and stops the rush.
  anchor: {
    dur: 1.0, beats: [0.1],
    off: [[0, 0.04], [0.5, -0.04]],
    surge: [[0, -0.16], [0.5, -0.1], [1.0, -0.06]],
    open: [[0, 0.06], [0.4, -0.02], [1.0, 0.02]],
    fa: [[0, 1]], fb: [[0, 1]],
    a: { pitch: [[0, 0], [0.3, 0.14], [1.0, 0.08]], rise: [[0, 0], [0.3, -0.08], [1.0, -0.06]], turn: [[0, 0], [0.4, -0.1], [1.0, 0]] },
    b: { pitch: [[0, 0.04], [0.35, -0.14], [1.0, -0.08]], rise: [[0, 0], [0.35, 0.05], [1.0, 0.03]], turn: [[0, 0], [0.4, -0.15], [1.0, 0]] },
  },
  // The blocker gets back in front and rides him past.
  mirror: {
    dur: 1.0, beats: [0.15],
    off: [[0, 0.22], [0.5, 0.0], [1.0, 0.04]],
    surge: [[0, -0.12], [1.0, -0.14]],
    sway: [[0, 0.1], [0.6, 0.2], [1.0, 0.2]],
    open: [[0, 0], [0.4, 0.08], [1.0, 0.05]],
    fa: [[0, 1]], fb: [[0, 0.5], [0.6, 0.9]],
    a: { pitch: [[0, 0.06], [0.4, 0.0], [1.0, 0]], rise: [[0, -0.02], [0.4, -0.04], [1.0, 0]], turn: [[0, 0.2], [0.5, 0], [1.0, 0]], roll: [[0, 0.1], [0.6, 0]] },
    b: { pitch: [[0, 0.06], [0.45, -0.1], [1.0, -0.04]], rise: [[0, -0.03], [0.45, 0.04], [1.0, 0.02]], turn: [[0, 0.2], [0.5, -0.15], [1.0, 0]], roll: [[0, -0.1], [0.5, 0.06], [1.0, 0]] },
  },
  // A fresh punch that stands the rusher up.
  punch: {
    dur: 0.9, beats: [0.05],
    off: [[0, 0.12], [0.4, 0.0]],
    surge: [[0, -0.12], [0.35, 0.0], [0.9, 0.0]],
    open: [[0, 0], [0.12, -0.04], [0.35, 0.1], [0.9, 0.06]],
    fa: [[0, 1]], fb: [[0, 1]],
    a: { pitch: [[0, 0.04], [0.3, 0.06], [0.9, -0.04]], rise: [[0, -0.03], [0.3, 0.02], [0.9, 0.02]], turn: [[0, 0.1], [0.3, -0.2], [0.9, 0]] },
    b: { pitch: [[0, 0.05], [0.35, -0.2], [0.9, -0.08]], rise: [[0, 0], [0.35, 0.06], [0.9, 0.02]], turn: [[0, 0.15], [0.4, -0.25], [0.9, 0]], roll: [[0, 0], [0.4, -0.08], [0.9, 0]],
      on: H([[0, 0], [0.3, 0.12], [0.7, 0]], [[0, 0], [0.3, 0.08], [0.7, 0]], [[0, 0], [0.3, 0.12], [0.7, 0]]) },
  },
  // The blocker takes ground back.
  drive: {
    dur: 1.1, beats: [0.1],
    off: [[0, 0.12], [0.6, -0.2], [1.1, -0.16]],
    surge: [[0, -0.12], [0.8, 0.1], [1.1, 0.1]],
    open: [[0, 0], [0.4, -0.05], [1.1, -0.02]],
    fa: [[0, 1]], fb: [[0, 1]],
    a: { pitch: [[0, 0.06], [0.35, 0.18], [1.1, 0.12]], rise: [[0, 0], [0.3, -0.05], [1.1, -0.03]], turn: [[0, 0.1], [0.6, -0.25], [1.1, -0.15]], roll: [[0, 0], [0.6, -0.08]] },
    b: { pitch: [[0, 0.04], [0.4, -0.12], [1.1, -0.06]], rise: [[0, 0], [0.4, 0.04], [1.1, 0.02]], turn: [[0, 0.15], [0.7, -0.3], [1.1, -0.2]], roll: [[0, 0], [0.7, -0.1]] },
  },
  // Swats the hands down and rips up through.
  rip: {
    dur: 1.1, beats: [0.1],
    off: [[0, 0.04], [0.5, 0.26], [1.1, 0.16]],
    surge: [[0, -0.06], [0.6, -0.18], [1.1, -0.18]],
    sway: [[0, 0], [0.6, 0.1]],
    open: [[0, 0.04], [0.5, -0.06], [1.1, 0]],
    fa: [[0, 0.8]], fb: [[0, 0.7], [0.5, 0.2], [1.1, 0.5]],
    b: { pitch: [[0, 0], [0.35, 0.14], [0.7, 0.02], [1.1, 0.04]], rise: [[0, 0], [0.35, -0.08], [0.7, 0], [1.1, -0.02]], turn: [[0, 0], [0.45, -0.4], [0.8, 0.2], [1.1, 0.1]], roll: [[0, 0], [0.4, -0.2], [1.1, -0.08]],
      off: H([[0, 0], [0.25, 0.14], [0.55, 0]], [[0, 0], [0.25, -0.22], [0.6, 0.16], [1.0, 0.04]]), on: H([[0, 0], [0.2, 0.1], [0.5, 0.16], [1.0, 0.04]], [[0, 0.1], [0.3, -0.16], [1.0, 0]]) },
    a: { pitch: [[0, 0], [0.4, 0.12], [1.1, 0.04]], rise: [[0, 0], [0.6, 0.02]], turn: [[0, 0], [0.4, 0], [0.75, 0.3], [1.1, 0.1]], roll: [[0, 0], [0.6, 0.1], [1.1, 0]],
      on: H([[0, 0], [0.3, 0.1], [0.8, 0]], [[0, 0], [0.3, -0.16], [0.8, 0]]) },
  },
};
for (const [n, A] of Object.entries(ARCS)) A.name = n;

// What follows each rush when the rep goes on.
export const NEXT = { power: ["rip", "long", "inside"], speed: ["inside", "rip", "power"], inside: ["rip", "power", "swim"], swim: ["rip", "power", "inside"] };

export const blankShape = () => {
  const man = () => ({ pitch: 0, rise: 0, turn: 0, roll: 0, on: { away: 0, up: 0, out: 0 }, off: { away: 0, up: 0, out: 0 } });
  return { off: 0, surge: 0, sway: 0, open: 0, fa: 1, fb: 1, arcW: 0, arcA: 0, loose: 0, a: man(), b: man() };
};

// Fills `S` from arc `A` at time t, with sideways channels signed by
// `side` and sized by `g`.
export function shapeAt(S, A, t, side, g) {
  const g2 = 0.5 + 0.5 * g;
  S.off = track(A.off, t) * side * g; S.surge = track(A.surge, t) * g; S.sway = track(A.sway, t) * side * g;
  S.open = track(A.open, t) * g2; S.fa = A.fa ? track(A.fa, t) : 1; S.fb = A.fb ? track(A.fb, t) : 1;
  S.arcW = A.arc ? track(A.arc.w, t) : 0; S.arcA = A.arc ? track(A.arc.ang, t) : 0; S.loose = A.loose || 0;
  for (const w of WHO) {
    const D = A[w], o = S[w];
    const z = w === "a" ? 1.25 : 1.15;
    o.pitch = track(D.pitch, t) * g2 * z; o.rise = track(D.rise, t) * g2 * z; o.turn = track(D.turn, t) * side * g2 * 1.15; o.roll = track(D.roll, t) * side * g2 * 1.1;
    for (const h of TWO) for (const c of HCH) o[h][c] = D[h] ? track(D[h][c], t) : 0;
  }
  return S;
}
const WHO = ["a", "b"], TWO = ["on", "off"];
