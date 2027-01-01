import { FIELD_WIDTH, NUMBERS_LEFT, NUMBERS_RIGHT } from "./field.js";
import { LINE_SPLIT, INLINE_TE, WING_OUT } from "./field.js";
import { clamp } from "./geom.js";
import { ROUTES } from "./routes.js";

// Formations are written in their "Right" orientation: the call side (front) is
// to the QB's right. Roles: f1/f2/f3 = frontside receivers numbered outside-in,
// b1/b2 = backside, rb = back. `align` describes the split.
export const FORMATIONS = {
  gunDoubles: {
    name: "Gun Doubles",
    personnel: "11",
    qb: "gun",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "H", pos: "WR", role: "b2", align: "slot" },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "RB", pos: "RB", role: "rb", align: "gunBack", side: 1 },
    ],
  },
  gunTrips: {
    name: "Gun Trips",
    personnel: "11",
    qb: "gun",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "H", pos: "WR", role: "f2", align: "slot", onBall: true },
      { label: "Y", pos: "TE", role: "f3", align: "detached" },
      { label: "RB", pos: "RB", role: "rb", align: "gunBack", side: -1 },
    ],
  },
  gunTrey: {
    name: "Gun Trey",
    personnel: "11",
    qb: "gun",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "H", pos: "WR", role: "f2", align: "slot" },
      { label: "Y", pos: "TE", role: "f3", align: "inline", onBall: true },
      { label: "RB", pos: "RB", role: "rb", align: "gunBack", side: -1 },
    ],
  },
  gunBunch: {
    name: "Gun Bunch",
    personnel: "11",
    qb: "gun",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "bunchOut" },
      { label: "H", pos: "WR", role: "f2", align: "bunchPoint", onBall: true },
      { label: "Y", pos: "TE", role: "f3", align: "bunchIn" },
      { label: "RB", pos: "RB", role: "rb", align: "gunBack", side: -1 },
    ],
  },
  gunEmpty: {
    name: "Gun Empty",
    personnel: "11",
    qb: "gun",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "RB", pos: "RB", role: "b2", align: "slot" },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "H", pos: "WR", role: "f2", align: "slot", onBall: true },
      { label: "Y", pos: "TE", role: "f3", align: "detached" },
    ],
  },
  aceTwins: {
    name: "Ace",
    personnel: "12",
    qb: "center",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "F", pos: "TE", role: "b2", align: "inline", onBall: true },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "RB", pos: "RB", role: "rb", align: "singleBack" },
    ],
  },
  ucDoubles: {
    name: "Doubles",
    personnel: "11",
    qb: "center",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "H", pos: "WR", role: "b2", align: "slot" },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "RB", pos: "RB", role: "rb", align: "singleBack" },
    ],
  },
  tight13: {
    name: "Tight",
    personnel: "13",
    qb: "center",
    skill: [
      { label: "F", pos: "TE", role: "b2", align: "inline", onBall: true },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "H", pos: "TE", role: "f3", align: "detached" },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "RB", pos: "RB", role: "rb", align: "singleBack" },
    ],
  },
  iPro: {
    name: "I",
    personnel: "21",
    qb: "center",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "F", pos: "FB", role: "b2", align: "fullback" },
      { label: "RB", pos: "RB", role: "rb", align: "tailback" },
    ],
  },
  // Two tight ends with one off the ball as a wing, under center.
  wing12: {
    name: "Wing",
    personnel: "12",
    qb: "center",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "F", pos: "TE", role: "f3", align: "detached" },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "RB", pos: "RB", role: "rb", align: "singleBack" },
    ],
  },
  // Two tight ends from the gun, one flexed into the slot.
  gunFlex12: {
    name: "Gun Flex",
    personnel: "12",
    qb: "gun",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "F", pos: "TE", role: "b2", align: "slot" },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "RB", pos: "RB", role: "rb", align: "gunBack", side: -1 },
    ],
  },
  // Two backs beside the quarterback in the gun.
  gunSplit21: {
    name: "Gun Split",
    personnel: "21",
    qb: "gun",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "F", pos: "FB", role: "b2", align: "gunBack", side: -1 },
      { label: "RB", pos: "RB", role: "rb", align: "gunBack", side: 1 },
    ],
  },
  // Four receivers, no tight end.
  gunSpread10: {
    name: "Gun Spread",
    personnel: "10",
    qb: "gun",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "H", pos: "WR", role: "b2", align: "slot" },
      { label: "W", pos: "WR", role: "f2", align: "slot", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "RB", pos: "RB", role: "rb", align: "gunBack", side: -1 },
    ],
  },
};

// Personnel groupings, named backs then tight ends; the rest of the five
// skill players are receivers.
export const PERSONNEL = {
  11: { name: "11", blurb: "1 back, 1 tight end, 3 receivers" },
  12: { name: "12", blurb: "1 back, 2 tight ends, 2 receivers" },
  13: { name: "13", blurb: "1 back, 3 tight ends, 1 receiver" },
  21: { name: "21", blurb: "2 backs, 1 tight end, 2 receivers" },
  10: { name: "10", blurb: "1 back, no tight end, 4 receivers" },
};

// The formations a grouping can line up in, in the table's order.
export function formationsFor(personnel) {
  return Object.keys(FORMATIONS).filter((key) => FORMATIONS[key].personnel === String(personnel));
}

export const QB_DEPTHS = ["center", "pistol", "gun"];

// Universal alignment shells available for custom formation composition
// (`setup.alignment`, opt-in). Every legal (personnel, shell, qb) combination
// puts 5 OL + 2 end-men on the line (7 total) and 3 skill players off-ball.
export const ALIGNMENT_SHELLS = {
  doubles: { name: "Doubles", blurb: "2×2 balanced" },
  flex: { name: "Flex", blurb: "2×2 TE/FB flexed to slot" },
  trips: { name: "Trips", blurb: "3×1 detached #3" },
  trey: { name: "Trey", blurb: "3×1 inline TE at #3" },
  wing: { name: "Wing", blurb: "3×1 inline TE + off-ball wing" },
  bunch: { name: "Bunch", blurb: "3×1 tight triangle" },
  nub: { name: "Nub", blurb: "3×1 with solo TE weak" },
  empty: { name: "Empty", blurb: "3×2 five receivers out" },
  i: { name: "I-Form", blurb: "Stacked FB and tailback" },
  split: { name: "Split Backs", blurb: "Two offset backs" },
};

const SHELL_SKILL = {
  doubles: {
    10: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "H", pos: "WR", role: "b2", align: "slot" },
      { label: "W", pos: "WR", role: "f2", align: "slot", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
    ],
    11: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "H", pos: "WR", role: "b2", align: "slot" },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
    ],
    12: [
      { label: "X", pos: "WR", role: "b1", align: "wide" },
      { label: "F", pos: "TE", role: "b2", align: "inline", onBall: true },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
    ],
    13: [
      { label: "H", pos: "TE", role: "b1", align: "detached" },
      { label: "F", pos: "TE", role: "b2", align: "inline", onBall: true },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
    ],
    21: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "F", pos: "FB", role: "b2", align: "detached" },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
    ],
  },
  flex: {
    11: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "H", pos: "WR", role: "b2", align: "slot" },
      { label: "Y", pos: "TE", role: "f2", align: "slot", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
    ],
    12: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "F", pos: "TE", role: "b2", align: "slot" },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
    ],
    13: [
      { label: "H", pos: "TE", role: "b1", align: "slot" },
      { label: "F", pos: "TE", role: "b2", align: "inline", onBall: true },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
    ],
    21: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "F", pos: "FB", role: "b2", align: "slot" },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
    ],
  },
  trips: {
    10: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "H", pos: "WR", role: "f2", align: "slot", onBall: true },
      { label: "W", pos: "WR", role: "f3", align: "detached" },
    ],
    11: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "H", pos: "WR", role: "f2", align: "slot", onBall: true },
      { label: "Y", pos: "TE", role: "f3", align: "detached" },
    ],
    12: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "F", pos: "TE", role: "f2", align: "slot", onBall: true },
      { label: "Y", pos: "TE", role: "f3", align: "detached" },
    ],
    21: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "Y", pos: "TE", role: "f2", align: "slot", onBall: true },
      { label: "F", pos: "FB", role: "f3", align: "detached" },
    ],
  },
  trey: {
    11: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "H", pos: "WR", role: "f2", align: "slot" },
      { label: "Y", pos: "TE", role: "f3", align: "inline", onBall: true },
    ],
    12: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "F", pos: "TE", role: "f2", align: "slot" },
      { label: "Y", pos: "TE", role: "f3", align: "inline", onBall: true },
    ],
    13: [
      { label: "F", pos: "TE", role: "b2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "H", pos: "TE", role: "f2", align: "slot" },
      { label: "Y", pos: "TE", role: "f3", align: "inline", onBall: true },
    ],
    21: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "F", pos: "FB", role: "f2", align: "slot" },
      { label: "Y", pos: "TE", role: "f3", align: "inline", onBall: true },
    ],
  },
  wing: {
    11: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "H", pos: "WR", role: "f3", align: "detached" },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
    ],
    12: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "F", pos: "TE", role: "f3", align: "detached" },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
    ],
    13: [
      { label: "F", pos: "TE", role: "b2", align: "inline", onBall: true },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "H", pos: "TE", role: "f3", align: "detached" },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
    ],
    21: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "F", pos: "FB", role: "f3", align: "detached" },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
    ],
  },
  bunch: {
    10: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "bunchOut" },
      { label: "H", pos: "WR", role: "f2", align: "bunchPoint", onBall: true },
      { label: "W", pos: "WR", role: "f3", align: "bunchIn" },
    ],
    11: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "bunchOut" },
      { label: "H", pos: "WR", role: "f2", align: "bunchPoint", onBall: true },
      { label: "Y", pos: "TE", role: "f3", align: "bunchIn" },
    ],
    12: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "bunchOut" },
      { label: "F", pos: "TE", role: "f2", align: "bunchPoint", onBall: true },
      { label: "Y", pos: "TE", role: "f3", align: "bunchIn" },
    ],
    13: [
      { label: "F", pos: "TE", role: "b2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "bunchOut" },
      { label: "H", pos: "TE", role: "f2", align: "bunchPoint", onBall: true },
      { label: "Y", pos: "TE", role: "f3", align: "bunchIn" },
    ],
    21: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "bunchOut" },
      { label: "Y", pos: "TE", role: "f2", align: "bunchPoint", onBall: true },
      { label: "F", pos: "FB", role: "f3", align: "bunchIn" },
    ],
  },
  nub: {
    11: [
      { label: "Y", pos: "TE", role: "b1", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "H", pos: "WR", role: "f2", align: "slot", onBall: true },
      { label: "X", pos: "WR", role: "f3", align: "detached" },
    ],
    12: [
      { label: "F", pos: "TE", role: "b1", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "X", pos: "WR", role: "f2", align: "slot" },
      { label: "Y", pos: "TE", role: "f3", align: "inline", onBall: true },
    ],
    13: [
      { label: "F", pos: "TE", role: "b1", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "H", pos: "TE", role: "f2", align: "detached" },
      { label: "Y", pos: "TE", role: "f3", align: "inline", onBall: true },
    ],
    21: [
      { label: "Y", pos: "TE", role: "b1", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "X", pos: "WR", role: "f2", align: "slot", onBall: true },
      { label: "F", pos: "FB", role: "f3", align: "detached" },
    ],
  },
  empty: {
    10: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "RB", pos: "RB", role: "b2", align: "slot" },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "H", pos: "WR", role: "f2", align: "slot", onBall: true },
      { label: "W", pos: "WR", role: "f3", align: "detached" },
    ],
    11: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "RB", pos: "RB", role: "b2", align: "slot" },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "H", pos: "WR", role: "f2", align: "slot", onBall: true },
      { label: "Y", pos: "TE", role: "f3", align: "detached" },
    ],
    12: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "RB", pos: "RB", role: "b2", align: "slot" },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "F", pos: "TE", role: "f2", align: "slot" },
      { label: "Y", pos: "TE", role: "f3", align: "inline", onBall: true },
    ],
    13: [
      { label: "F", pos: "TE", role: "b1", align: "inline", onBall: true },
      { label: "RB", pos: "RB", role: "b2", align: "slot" },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "H", pos: "TE", role: "f2", align: "slot" },
      { label: "Y", pos: "TE", role: "f3", align: "inline", onBall: true },
    ],
    21: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "RB", pos: "RB", role: "b2", align: "slot" },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "F", pos: "FB", role: "f2", align: "slot" },
      { label: "Y", pos: "TE", role: "f3", align: "inline", onBall: true },
    ],
  },
};

// Returns null if legal, else a short few-word reason why this alignment pick
// is illegal. Used by both the engine and UI so illegal picks are greyed out
// with the exact reason rather than silently changed.
export function alignmentIllegalReason({ personnel = "11", shell = "doubles", qb = "gun", backSide = null } = {}) {
  const p = String(personnel);
  if (!PERSONNEL[p]) return "Unknown personnel";
  if (!ALIGNMENT_SHELLS[shell]) return "Unknown formation shell";
  if (!QB_DEPTHS.includes(qb)) return "Unknown QB depth";
  if (shell === "empty" && qb !== "gun") return "Empty requires Shotgun";
  if (shell === "i") {
    if (p !== "21") return "I-form needs 21 personnel";
    if (qb !== "center") return "I-form needs Under Center";
  }
  if (shell === "split" && p !== "21") return "Split backs need 21 personnel";
  if (shell === "flex" && p === "10") return "10 has no TE or FB to flex";
  if (shell === "trips" && p === "13") return "Use Trey, Wing or Bunch for 13";
  if (shell === "trey" && p === "10") return "Trey needs a tight end";
  if (shell === "wing" && p === "10") return "Wing needs a tight end";
  if (shell === "nub" && p === "10") return "Nub needs a tight end";
  if (backSide !== null && backSide !== undefined) {
    if (shell === "empty") return "No back in Empty";
    if (qb !== "gun") return "Back side is Shotgun only";
  }
  return null;
}

// Nearest canonical FORMATIONS key for any custom alignment (for voice/call
// fallback and defense history bucketing).
export function baseFormationFor({ personnel = "11", shell = "doubles", qb = "gun" } = {}) {
  const p = String(personnel);
  if (p === "10") return "gunSpread10";
  if (p === "13") return "tight13";
  if (p === "21") return qb === "gun" ? "gunSplit21" : "iPro";
  if (p === "12") {
    if (shell === "wing" || shell === "trey" || shell === "nub") return "wing12";
    if (qb === "gun" || shell === "flex" || shell === "trips" || shell === "bunch" || shell === "empty") return "gunFlex12";
    return "aceTwins";
  }
  if (shell === "empty") return "gunEmpty";
  if (shell === "bunch") return "gunBunch";
  if (shell === "trey" || shell === "wing") return "gunTrey";
  if (shell === "trips" || shell === "nub") return "gunTrips";
  return qb === "center" ? "ucDoubles" : "gunDoubles";
}

// Compose a legal formation definition from `{ personnel, shell, qb, condensed, backSide }`.
export function buildAlignment({ personnel = "11", shell = "doubles", qb = "gun", condensed = false, backSide = -1 } = {}) {
  const p = String(personnel);
  const err = alignmentIllegalReason({ personnel: p, shell, qb });
  if (err) throw new Error(err);
  const bs = backSide > 0 ? 1 : -1;
  let skill;
  if (shell === "i") {
    skill = [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "F", pos: "FB", role: "b2", align: "fullback" },
      { label: "RB", pos: "RB", role: "rb", align: "tailback" },
    ];
  } else if (shell === "split") {
    const fb = qb === "gun" ? { align: "gunBack", side: -bs } : qb === "pistol" ? { align: "offsetBack", side: 1 } : { align: "splitBack", side: -1 };
    const rb = qb === "gun" ? { align: "gunBack", side: bs } : qb === "pistol" ? { align: "pistolBack" } : { align: "splitBack", side: 1 };
    skill = [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "F", pos: "FB", role: "b2", ...fb },
      { label: "RB", pos: "RB", role: "rb", ...rb },
    ];
  } else if (shell === "empty") {
    skill = SHELL_SKILL.empty[p].map((s) => ({ ...s }));
  } else {
    const base = SHELL_SKILL[shell][p].map((s) => ({ ...s }));
    const rb = qb === "gun" ? { label: "RB", pos: "RB", role: "rb", align: "gunBack", side: bs } : qb === "pistol" ? { label: "RB", pos: "RB", role: "rb", align: "pistolBack" } : { label: "RB", pos: "RB", role: "rb", align: "singleBack" };
    skill = [...base, rb];
  }
  const qbPrefix = qb === "gun" ? "Gun " : qb === "pistol" ? "Pistol " : "";
  const shellName = shell === "doubles" && p === "12" ? "Ace" : shell === "doubles" && p === "10" ? "Spread" : ALIGNMENT_SHELLS[shell].name;
  return {
    name: `${qbPrefix}${shellName}${condensed ? " Close" : ""}`.trim(),
    personnel: p,
    qb,
    shell,
    condensed: !!condensed,
    backSide: qb === "gun" && shell !== "empty" ? bs : null,
    empty: shell === "empty",
    skill,
  };
}

// Resolve either a canonical formation key or an opt-in custom alignment spec.
// When `alignment` is absent, returns the exact FORMATIONS[formKey] reference.
export function resolveFormation(formKey, alignment = null) {
  if (!alignment) return FORMATIONS[formKey];
  if (Array.isArray(alignment.skill)) return alignment;
  return buildAlignment(alignment);
}

// Drops: depth of the launch point behind the LOS, the time the QB hits it after
// the snap, and the hitch beats after the plant. Coaching conventions, tuned in play.
export const DROPS = {
  gun1: { name: "Gun 1-step", setDepth: 6.0, setTime: 0.55, hitches: 0, beat: 0.42 },
  gun3: { name: "Gun 3-step", setDepth: 7.2, setTime: 0.95, hitches: 2, beat: 0.42 },
  gun5: { name: "Gun 5-step", setDepth: 8.0, setTime: 1.3, hitches: 3, beat: 0.45 },
  uc3: { name: "3-step", setDepth: 5.0, setTime: 1.0, hitches: 0, beat: 0.42 },
  uc5: { name: "5-step", setDepth: 7.0, setTime: 1.45, hitches: 2, beat: 0.45 },
  uc7: { name: "7-step", setDepth: 8.6, setTime: 1.9, hitches: 2, beat: 0.45 },
  zoneRead: { name: "Zone read mesh", setDepth: 5.2, setTime: 0.45, hitches: 0, beat: 0.4, option: true, mesh: 0.8 },
  rpo: { name: "RPO mesh", setDepth: 5.4, setTime: 0.5, hitches: 0, beat: 0.4, rpo: true, mesh: 0.65 },
  // The shovel option: he rides the mesh while the end commits, then gives
  // or flips it to the tight end crossing under him at `shovel` seconds.
  shovel: { name: "Shovel ride", setDepth: 5.4, setTime: 0.5, hitches: 0, beat: 0.4, rpo: true, mesh: 0.85, shovel: 1.0 },
  // Drift deep to pull the rush past the screen.
  screenDrift: { name: "Screen drift", setDepth: 8.5, setTime: 1.2, hitches: 0, beat: 0.42 },
  paBoot: { name: "PA boot", setDepth: 6.0, setTime: 2.0, hitches: 0, beat: 0.45, boot: true, fake: 0.75 },
  paShot: { name: "PA 7-step", setDepth: 8.5, setTime: 2.4, hitches: 2, beat: 0.45, fake: 0.75 },
  paQuick: { name: "PA quick", setDepth: 6.2, setTime: 1.35, hitches: 0, beat: 0.42, fake: 0.45 },
  paLong: { name: "PA long fake", setDepth: 8.5, setTime: 2.4, hitches: 1, beat: 0.45, fake: 1.0 },
  handoff: { name: "Handoff", setDepth: 4.2, setTime: 0.45, hitches: 0, beat: 0.4, rpo: true, run: true, mesh: 0.6 },
};

// Concepts. `reads` is the progression; `key` names the defender the read
// hinges on; `best` maps the post-snap coverage family to the right answer
// (the first role in the list is the preferred throw). `alert` is a man-beater
// route that becomes read 1 if motion shows man.
//
// `holdEyes` is the role an automatic quarterback's eyes hold through the
// fake on a call built on holding the post safety (the route under him).
//
// `keyRead` is `key` and `keyNote` as data, on the concepts whose note is a
// two-way read on one defender: his job in the coverage, the route whose
// break starts the read, and the throw each of his two moves points to
// (concept-keys.js finds the man and his move on a snap). Nothing in the
// simulation reads it.
export const CONCEPTS = {
  stick: {
    name: "Stick",
    family: "quick",
    routes: { f1: "go", f2: "stick", f3: "arrow", b1: "slant", b2: "stick", rb: "checkdown" },
    twoByTwo: { f1: "go", f2: "stick", b1: "slant", b2: "flat", rb: "checkdown" },
    reads: ["f3", "f2", "b1", "rb"],
    key: "flat defender",
    keyNote: "Read the flat defender: if he sits, throw the arrow; if he widens, throw the stick.",
    keyRead: { key: "flat", after: "f2", moves: [{ name: "sits", on: "f2", to: "f3" }, { name: "widens", on: "f3", to: "f2" }] },
    best: { C0: ["f2", "b1"], C1: ["b1", "f2"], C2: ["f2", "f3"], C3: ["f2", "f3"], C4: ["f3", "f2"], C6: ["f2", "f3"], FZ: ["f2", "b1"] },
    drop: { gun: "gun3", center: "uc3" },
    hot: "f2",
    alert: "b1",
    beats: "Cover 3, Cover 4 and man (slant alert)",
  },
  slantFlat: {
    name: "Slant-Flat",
    family: "quick",
    routes: { f1: "slant", f2: "flat", f3: "seam", b1: "slant", b2: "flat", rb: "checkdown" },
    reads: ["f1", "f2", "b1", "rb"],
    key: "flat defender",
    keyNote: "Read the flat defender: if he sinks under the slant, throw the flat; if he widens, throw the slant.",
    keyRead: { key: "flat", after: "f1", moves: [{ name: "sinks", on: "f1", to: "f2" }, { name: "widens", on: "f2", to: "f1" }] },
    best: { C0: ["f1", "b1"], C1: ["f1", "b1"], C2: ["f1", "b1"], C3: ["f2", "f1"], C4: ["f2", "f1"], C6: ["f1", "f2"], FZ: ["f2", "f1"] },
    drop: { gun: "gun1", center: "uc3" },
    hot: "f1",
    beats: "Man, Cover 3 and the blitz",
  },
  smash: {
    name: "Smash",
    family: "dropback",
    routes: { f1: "hitch", f2: "corner", f3: "flat", b1: "hitch", b2: "corner", rb: "checkdown" },
    reads: ["f2", "f1", "b2", "rb"],
    key: "cornerback",
    keyNote: "High to low on the corner: if he squats on the hitch, throw the corner; if he bails, throw the hitch.",
    keyRead: { key: "corner", after: "f1", moves: [{ name: "squats", on: "f1", to: "f2" }, { name: "bails", on: "f2", to: "f1" }] },
    best: { C0: ["f1", "b1"], C1: ["f1", "b1"], C2: ["f2", "b2"], C3: ["f1", "b1"], C4: ["f2", "f1"], C6: ["f2", "f1"], FZ: ["f1", "b1"] },
    drop: { gun: "gun3", center: "uc5" },
    hot: "f1",
    beats: "Cover 2 and Cover 4",
  },
  mesh: {
    name: "Mesh",
    family: "dropback",
    routes: { f1: "corner", f2: "meshHigh", f3: "snag", b1: "go", b2: "meshLow", rb: "swing" },
    reads: ["f1", "b2", "f2", "rb"],
    key: "hook defenders",
    keyNote: "Corner first, then the crossers: vs man they keep running off the rub, vs zone they sit in the window.",
    best: { C0: ["b2", "f2"], C1: ["b2", "f2"], C2: ["f2", "b2"], C3: ["f1", "f2"], C4: ["f2", "b2"], C6: ["f2", "b2"], FZ: ["f2", "rb"] },
    drop: { gun: "gun3", center: "uc5" },
    hot: "b2",
    beats: "Man (the rub) and zone (settle)",
  },
  curlFlat: {
    name: "Curl-Flat",
    family: "dropback",
    routes: { f1: "curl", f2: "flat", f3: "seam", b1: "curl", b2: "flat", rb: "checkdown" },
    reads: ["f1", "f2", "b1", "rb"],
    key: "curl-flat defender",
    keyNote: "High-low the curl-flat defender: if he widens with the flat, throw the curl behind him.",
    keyRead: { key: "flat", after: "f1", moves: [{ name: "widens", on: "f2", to: "f1" }, { name: "sinks", on: "f1", to: "f2" }] },
    best: { C0: ["f2", "b2"], C1: ["f2", "f1"], C2: ["f1", "b1"], C3: ["f1", "f2"], C4: ["f2", "b2"], C6: ["f1", "f2"], FZ: ["f1", "f2"] },
    drop: { gun: "gun5", center: "uc5" },
    hot: "f2",
    beats: "Cover 3",
  },
  verts: {
    name: "Four Verts",
    family: "shot",
    routes: { f1: "go", f2: "bendSeam", f3: "bendSeam", b1: "go", b2: "seam", rb: "checkdown" },
    reads: ["f2", "b2", "f1", "rb"],
    key: "post safety",
    keyNote: "Hold the post safety with your eyes, then throw the seam away from him.",
    best: { C0: ["f1", "b1"], C1: ["f2", "b2"], C2: ["f2", "b2"], C3: ["f2", "b2"], C4: ["rb", "f1"], C6: ["b2", "f2"], FZ: ["f2", "b2"] },
    drop: { gun: "gun5", center: "uc7" },
    hot: "rb",
    beats: "Cover 3 (the seams) and Cover 1",
  },
  drive: {
    name: "Drive",
    family: "dropback",
    routes: { f1: "go", f2: "dig", f3: "flat", b1: "post", b2: "shallow", rb: "checkdown" },
    reads: ["b2", "f2", "b1", "rb"],
    key: "hook defender",
    keyNote: "High-low the hook defender: if he jumps the shallow, throw the dig over him.",
    best: { C0: ["b2", "f2"], C1: ["b2", "b1"], C2: ["f2", "b2"], C3: ["f2", "b2"], C4: ["b2", "rb"], C6: ["f2", "b2"], FZ: ["f2", "b2"] },
    drop: { gun: "gun5", center: "uc5" },
    hot: "b2",
    beats: "Zone and man",
  },
  flood: {
    name: "Flood",
    family: "dropback",
    routes: { f1: "go", f2: "sail", f3: "flat", b1: "dig", b2: "dig", rb: "flat" },
    reads: ["f1", "f2", "f3", "b1"],
    key: "curl-flat defender",
    keyNote: "Three levels to one side: if the corner sinks, throw the sail; if the flat defender widens, the sail is open over him.",
    best: { C0: ["f3", "f2"], C1: ["f2", "b1"], C2: ["f2", "f3"], C3: ["f2", "f3"], C4: ["f3", "b1"], C6: ["f3", "f2"], FZ: ["f2", "f3"] },
    drop: { gun: "gun5", center: "uc7" },
    hot: "f3",
    beats: "Cover 3",
  },
  dagger: {
    name: "Dagger",
    family: "dropback",
    routes: { f1: "daggerDig", f2: "seam", f3: "checkdown", b1: "post", b2: "shallow", rb: "checkdown" },
    reads: ["f2", "f1", "b2", "rb"],
    key: "post safety and hook defender",
    keyNote: "The seam clears the safety; hit the deep dig behind the hook defender.",
    best: { C0: ["b2", "f2"], C1: ["f1", "f2"], C2: ["f2", "f1"], C3: ["f1", "f2"], C4: ["b2", "f1"], C6: ["f1", "b2"], FZ: ["f1", "b2"] },
    drop: { gun: "gun5", center: "uc7" },
    hot: "b2",
    beats: "Cover 3 and Cover 1",
  },
  yCross: {
    name: "Y-Cross",
    family: "dropback",
    routes: { f1: "post", f2: "flat", f3: "flat", b1: "curl", b2: "deepCross", rb: "checkdown" },
    reads: ["f1", "b2", "f2", "rb"],
    key: "hook-curl defender",
    keyNote: "Post first if the safety sits; then the cross behind the hook defender; then the flat.",
    best: { C0: ["f2", "b2"], C1: ["b2", "f1"], C2: ["b2", "f2"], C3: ["b2", "f2"], C4: ["b2", "f2"], C6: ["b2", "f2"], FZ: ["b2", "f2"] },
    drop: { gun: "gun5", center: "uc7" },
    hot: "f2",
    beats: "Single-high",
  },
  rpo: {
    name: "Zone Glance RPO",
    family: "rpo",
    routes: { f1: "glance", f2: "bubble", f3: "bubble", b1: "hitch", b2: "hitch", rb: "mesh" },
    reads: ["f1", "f2", "b1"],
    key: "conflict defender",
    keyNote: "Read the conflict defender during the mesh: if he steps downhill for the run, throw the glance behind him; if he drops, give the ball. Decide before the line gets downfield.",
    best: { C0: ["f2", "f1"], C1: ["f1", "f2"], C2: ["f1", "f2"], C3: ["f1", "f2"], C4: ["f1", "f2"], C6: ["f1", "f2"], FZ: ["f1", "f2"] },
    drop: { gun: "rpo", center: "rpo" },
    hot: "f2",
    beats: "Linebackers who fit the run and light boxes",
  },
  zoneRead: {
    name: "Zone Read",
    family: "run",
    routes: { f1: "stalk", f2: "stalk", f3: "stalk", b1: "stalk", b2: "stalk", rb: "mesh" },
    reads: [],
    key: "unblocked end",
    keyNote: "The backside end is left unblocked on purpose. If he crashes down on the back, pull it and run where he left (hold a direction). If he sits, give it (G, or let the mesh ride).",
    best: {},
    drop: { gun: "zoneRead", center: "zoneRead" },
    hot: null,
    beats: "Light boxes and crashing ends",
  },
  paBoot: {
    name: "Boot",
    family: "playaction",
    routes: { f1: "go", f2: "deepCross", f3: "flat", b1: "corner", b2: "flat", rb: "block" },
    bootSide: -1,
    reads: ["b2", "b1", "f2", "f1"],
    key: "flat defender on the boot side",
    keyNote: "Boot away from the fake, high and slow. Flat first, then the corner over him, then the cross coming back across. If it all closes, run or throw it away.",
    best: { C0: ["b2", "f2"], C1: ["f2", "b2"], C2: ["b1", "b2"], C3: ["b2", "f2"], C4: ["b2", "f2"], C6: ["b2", "f2"], FZ: ["f2", "b2"] },
    drop: { gun: "paBoot", center: "paBoot" },
    hot: "b2",
    beats: "Aggressive linebackers and Cover 3",
  },
  paShot: {
    name: "PA Mills",
    family: "playaction",
    routes: { f1: "dig", f2: "post", f3: "block", b1: "go", b2: "block", rb: "block" },
    reads: ["f2", "f1", "b1"],
    key: "post safety",
    keyNote: "Max protect: if the safety bites on the dig, the post is behind him.",
    holdEyes: "f1",
    keyRead: { key: "post", after: "f1", moves: [{ name: "bites", on: "f1", to: "f2" }, { name: "stays", on: "f2", to: "f1" }] },
    best: { C0: ["f2", "b1"], C1: ["f2", "f1"], C2: ["f2", "f1"], C3: ["f2", "f1"], C4: ["f1", "f2"], C6: ["f1", "f2"], FZ: ["f2", "f1"] },
    drop: { gun: "paShot", center: "paShot" },
    hot: "f1",
    beats: "Single-high and safeties that trigger on play-action",
  },

  // ---- Playbook concepts (see playbooks.js). Same engine, new route combinations.
  drift: {
    // Both backs stay in and nobody runs underneath: called, the back checks
    // his man and releases on the checkdown (game.js snapSetup).
    checkRelease: true,
    name: "Drift",
    family: "playaction",
    routes: { f1: "go", f2: "glance", f3: "flat", b1: "post", b2: "block", rb: "block" },
    reads: ["f2", "f3", "f1"],
    key: "hook defenders",
    keyNote: "The fake pulls the linebackers up; the drift settles in behind them at 8 to 10 yards.",
    best: { C0: ["f2", "f1"], C1: ["f2", "f3"], C2: ["f2", "f3"], C3: ["f2", "f3"], C4: ["f3", "f2"], C6: ["f2", "f3"], FZ: ["f2", "f3"] },
    drop: { gun: "paQuick", center: "paQuick" },
    hot: "f3",
    beats: "Cover 3 and linebackers who bite on the run",
  },
  yankee: {
    name: "Yankee",
    family: "playaction",
    routes: { f1: "deepCross", f2: "block", f3: "block", b1: "post", b2: "block", rb: "block" },
    reads: ["b1", "f1"],
    key: "post safety",
    keyNote: "Max protect and two routes: the deep over and the post. If the post safety jumps the over, throw the post behind him.",
    holdEyes: "f1",
    keyRead: { key: "post", after: "f1", moves: [{ name: "jumps", on: "f1", to: "b1" }, { name: "stays", on: "b1", to: "f1" }] },
    best: { C0: ["b1", "f1"], C1: ["b1", "f1"], C2: ["f1", "b1"], C3: ["f1", "b1"], C4: ["f1", "b1"], C6: ["f1", "b1"], FZ: ["f1", "b1"] },
    drop: { gun: "paShot", center: "paShot" },
    hot: "f1",
    beats: "Single-high and safeties that jump the over",
  },
  burnerPost: {
    name: "Burner Post",
    family: "playaction",
    routes: { f1: "post", f2: "dig", f3: "flat", b1: "go", b2: "block", rb: "block" },
    reads: ["f1", "f2", "f3"],
    key: "middle-field safety",
    keyNote: "The post splits Cover 3 deep; if the safety stays on top, the dig is under him.",
    holdEyes: "f2",
    keyRead: { key: "post", after: "f2", moves: [{ name: "stays", on: "f1", to: "f2" }, { name: "comes down", on: "f2", to: "f1" }] },
    best: { C0: ["f1", "f3"], C1: ["f2", "f1"], C2: ["f2", "f1"], C3: ["f1", "f2"], C4: ["f2", "f3"], C6: ["f2", "f1"], FZ: ["f2", "f1"] },
    drop: { gun: "paShot", center: "paShot" },
    hot: "f3",
    beats: "Cover 3",
  },
  daggerStick: {
    name: "Dagger-Stick",
    family: "dropback",
    routes: { f1: "go", f2: "stick", f3: "flat", b1: "daggerDig", b2: "seam", rb: "checkdown" },
    twoByTwo: { f1: "flat", f2: "stick", b1: "daggerDig", b2: "seam", rb: "checkdown" },
    reads: ["f2", "f3", "b1", "rb"],
    key: "flat defender, then the backside",
    keyNote: "Stick and flat first; if the flat defender sits on them, reset your feet to the backside dagger. The better answer beats the first one.",
    keyRead: { key: "flat", after: "f2", moves: [{ name: "sits", on: "f2", to: "b1" }] },
    best: { C0: ["f3", "f2"], C1: ["b1", "f2"], C2: ["f2", "f3"], C3: ["f2", "f3"], C4: ["f3", "f2"], C6: ["f2", "b1"], FZ: ["f2", "f3"] },
    drop: { gun: "gun5", center: "uc5" },
    hot: "f3",
    beats: "Cover 3, Cover 4 and man (the dagger)",
  },
  rbScreen: {
    name: "Screen (RB)",
    family: "screen",
    routes: { f1: "stalk", f2: "stalk", f3: "stalk", b1: "stalk", b2: "stalk", rb: "screen" },
    reads: ["rb"],
    key: "the edge",
    keyNote: "Let the rush come, then dump it to the back with blockers in front of him.",
    best: { C0: ["rb"], C1: ["rb"], C2: ["rb"], C3: ["rb"], C4: ["rb"], C6: ["rb"], FZ: ["rb"] },
    drop: { gun: "screenDrift", center: "screenDrift" },
    hot: "rb",
    beats: "Blitzes and upfield rushers",
  },
  bubbleScreen: {
    name: "Jet Sweep Bubble",
    family: "screen",
    routes: { f1: "stalk", f2: "bubble", f3: "stalk", b1: "stalk", b2: "stalk", rb: "block" },
    reads: ["f2"],
    key: "the apex defender",
    keyNote: "Catch and throw: if the box is loaded and the slot defender is inside, get it to the bubble now.",
    best: { C0: ["f2"], C1: ["f2"], C2: ["f2"], C3: ["f2"], C4: ["f2"], C6: ["f2"], FZ: ["f2"] },
    drop: { gun: "gun1", center: "uc3" },
    hot: "f2",
    beats: "Loaded boxes and soft corners",
  },
  zoneRun: {
    name: "Inside Zone",
    family: "run",
    routes: { f1: "stalk", f2: "stalk", f3: "stalk", b1: "stalk", b2: "stalk", rb: "mesh" },
    reads: [],
    key: "the box count",
    keyNote: "A called run: hand it off (or let the mesh ride). Good runs build credibility, and the play-action shots bite harder.",
    best: {},
    drop: { gun: "handoff", center: "handoff" },
    hot: null,
    beats: "Light boxes",
  },
  leakShot: {
    name: "13 Leak Shot",
    family: "playaction",
    routes: { f1: "deepCross", f2: "seam", f3: "flat", b1: "go", b2: "flat", rb: "block" },
    reads: ["f2", "f1", "b2"],
    key: "the linebacker on the tight end",
    keyNote: "13 personnel usually brings out their base defense: a linebacker on your tight end. Take the seam if you have the match-up, work the deep cross behind the linebackers if it's capped, and check to the leak in the flat.",
    best: { C0: ["f2", "b2"], C1: ["f2", "f1"], C2: ["f1", "b2"], C3: ["f2", "b2"], C4: ["b2", "f1"], C6: ["f1", "b2"], FZ: ["b2", "f2"] },
    drop: { gun: "paShot", center: "paShot" },
    hot: "b2",
    beats: "Base defense and linebackers in man",
  },
  overWheel: {
    name: "Over-Wheel",
    family: "playaction",
    routes: { f1: "deepCross", f2: "block", f3: "flat", b1: "go", b2: "dig", rb: "wheel" },
    reads: ["f1", "rb", "f3"],
    key: "the linebacker on the back",
    keyNote: "The deep over first; if a linebacker has the back in man, the wheel beats him up the sideline.",
    best: { C0: ["rb", "f1"], C1: ["rb", "f1"], C2: ["f1", "rb"], C3: ["f1", "rb"], C4: ["rb", "f3"], C6: ["f1", "rb"], FZ: ["rb", "f1"] },
    drop: { gun: "paShot", center: "paShot" },
    hot: "f3",
    beats: "Man and Cover 3",
  },
  lion: {
    name: "Lion",
    family: "quick",
    routes: { f1: "slant", f2: "slant", f3: "flat", b1: "slant", b2: "flat", rb: "checkdown" },
    reads: ["f2", "f1", "b1", "rb"],
    key: "the inside linebacker",
    keyNote: "Double slants, inside to outside: if the inside slant is walled, the outside one is the throw.",
    best: { C0: ["f2", "f1"], C1: ["f1", "f2"], C2: ["f2", "f1"], C3: ["f2", "f1"], C4: ["f1", "f2"], C6: ["f2", "f1"], FZ: ["f1", "f2"] },
    drop: { gun: "gun1", center: "uc3" },
    hot: "f2",
    beats: "Man, Cover 3 and the blitz",
  },
  texas: {
    name: "Texas",
    family: "quick",
    routes: { f1: "curl", f2: "go", f3: "go", b1: "curl", b2: "seam", rb: "angle" },
    reads: ["rb", "f1", "b1"],
    key: "the linebacker over the back",
    keyNote: "The back's angle route against a linebacker: he releases outside, then breaks back in. If the linebacker widens, throw it on the break.",
    best: { C0: ["rb", "f1"], C1: ["rb", "f1"], C2: ["rb", "f1"], C3: ["f1", "rb"], C4: ["rb", "f1"], C6: ["rb", "f1"], FZ: ["f1", "rb"] },
    drop: { gun: "gun3", center: "uc5" },
    hot: "rb",
    beats: "Linebackers in man and two-high zone",
  },
  spacing: {
    name: "Spacing",
    family: "quick",
    routes: { f1: "hitch", f2: "hitch", f3: "flat", b1: "hitch", b2: "snag", rb: "flat" },
    reads: ["f2", "f3", "b2", "f1"],
    key: "underneath zone defenders",
    keyNote: "Five receivers spread across the field: find the window between the zone defenders and throw on the plant.",
    best: { C0: ["f1", "f3"], C1: ["f3", "b2"], C2: ["f2", "b2"], C3: ["f2", "f3"], C4: ["f3", "f2"], C6: ["f2", "f3"], FZ: ["f2", "b2"] },
    drop: { gun: "gun3", center: "uc3" },
    hot: "f3",
    beats: "Zone",
  },
  allGoSpecial: {
    name: "All-Go Special",
    family: "shot",
    routes: { f1: "go", f2: "bendSeam", f3: "bendSeam", b1: "go", b2: "shallow", rb: "checkdown" },
    reads: ["f2", "f3", "b2", "rb"],
    key: "post safety",
    keyNote: "Four verticals and a shallow underneath: hold the post safety, then the seam away from him. If they all bail, the shallow.",
    best: { C0: ["f1", "b2"], C1: ["f2", "b2"], C2: ["f2", "f3"], C3: ["f2", "f3"], C4: ["b2", "rb"], C6: ["f3", "b2"], FZ: ["f2", "b2"] },
    drop: { gun: "gun5", center: "uc7" },
    hot: "b2",
    beats: "Cover 3 and Cover 1",
  },
  rpoSlants: {
    name: "OZ Double-Slant RPO",
    family: "rpo",
    routes: { f1: "slant", f2: "slant", f3: "slant", b1: "stalk", b2: "stalk", rb: "mesh" },
    reads: ["f2", "f1"],
    key: "box linebacker",
    keyNote: "Read the box linebacker during the mesh: he fills for the run, throw the slants behind him; he drops, hand off.",
    best: { C0: ["f2", "f1"], C1: ["f2", "f1"], C2: ["f2", "f1"], C3: ["f2", "f1"], C4: ["f2", "f1"], C6: ["f2", "f1"], FZ: ["f2", "f1"] },
    drop: { gun: "rpo", center: "rpo" },
    hot: "f2",
    beats: "Linebackers who fit the run",
  },
  rpoStick: {
    name: "IZ Stick RPO",
    family: "rpo",
    routes: { f1: "stalk", f2: "stick", f3: "flat", b1: "stalk", b2: "stalk", rb: "mesh" },
    reads: ["f2", "f3"],
    key: "apex defender",
    keyNote: "Read the apex defender: he fits the run, throw the stick; two defenders expand to it, give.",
    best: { C0: ["f2", "f3"], C1: ["f2", "f3"], C2: ["f2", "f3"], C3: ["f2", "f3"], C4: ["f3", "f2"], C6: ["f2", "f3"], FZ: ["f2", "f3"] },
    drop: { gun: "rpo", center: "rpo" },
    hot: "f2",
    beats: "Apex defenders who fit the run",
  },
  shovel: {
    name: "Shovel Option",
    family: "rpo",
    routes: { f1: "stalk", f2: "stalk", f3: "shovel", b1: "stalk", b2: "stalk", rb: "mesh" },
    reads: ["f3"],
    key: "the end",
    keyNote: "Jet action holds the edge; read the end. He chases the back, flip it to the tight end underneath; he sits, hand off.",
    best: { C0: ["f3"], C1: ["f3"], C2: ["f3"], C3: ["f3"], C4: ["f3"], C6: ["f3"], FZ: ["f3"] },
    drop: { gun: "shovel", center: "shovel" },
    hot: "f3",
    beats: "Ends who crash",
  },
  zIn: {
    name: "Z-In",
    family: "dropback",
    routes: { f1: "dig", f2: "post", f3: "flat", b1: "go", b2: "shallow", rb: "checkdown" },
    reads: ["f1", "f2", "b2", "rb"],
    key: "the hook-curl defender",
    keyNote: "The post clears the middle; the Z's dig comes open under it against Cover 3.",
    best: { C0: ["b2", "f1"], C1: ["f1", "b2"], C2: ["f1", "f2"], C3: ["f1", "f2"], C4: ["b2", "f1"], C6: ["f1", "b2"], FZ: ["f1", "b2"] },
    drop: { gun: "gun5", center: "uc5" },
    hot: "b2",
    beats: "Cover 3",
  },
  longDig: {
    // Both backs stay in and nobody runs underneath: called, the back checks
    // his man and releases on the checkdown (game.js snapSetup).
    checkRelease: true,
    name: "Long-Fake Dig",
    family: "playaction",
    routes: { f1: "dig", f2: "block", f3: "flat", b1: "post", b2: "block", rb: "block" },
    reads: ["f1", "b1", "f3"],
    key: "hook-curl defender",
    keyNote: "The long fake holds the second level; the deep dig opens behind the linebackers. Survive the extra half-second of rush.",
    best: { C0: ["f3", "f1"], C1: ["f1", "b1"], C2: ["f1", "b1"], C3: ["f1", "f3"], C4: ["f1", "f3"], C6: ["f1", "b1"], FZ: ["f1", "f3"] },
    drop: { gun: "paLong", center: "paLong" },
    hot: "f3",
    beats: "Linebackers who step up on the run",
  },
  paCrossers: {
    // Both backs stay in and nobody runs underneath: called, the back checks
    // his man and releases on the checkdown (game.js snapSetup).
    checkRelease: true,
    name: "Play-Action Crossers",
    family: "playaction",
    routes: { f1: "go", f2: "deepCross", f3: "shallow", b1: "post", b2: "block", rb: "block" },
    reads: ["f2", "f3", "b1"],
    key: "hook defender",
    keyNote: "High-low the hook defender with two crossers: deep over first, then the shallow under him.",
    best: { C0: ["f3", "f2"], C1: ["f2", "f3"], C2: ["f2", "f3"], C3: ["f2", "f3"], C4: ["f3", "f2"], C6: ["f2", "f3"], FZ: ["f2", "f3"] },
    drop: { gun: "paShot", center: "paShot" },
    hot: "f3",
    beats: "Man and Cover 3",
  },
  teScreen: {
    name: "TE Screen",
    family: "screen",
    olRelease: true,
    routes: { f1: "stalk", f2: "screen", f3: "stalk", b1: "stalk", b2: "stalk", rb: "block" },
    reads: ["f2"],
    key: "the edge",
    keyNote: "Off a run look: the tight end slips out behind the line. Get it to him before the end recovers.",
    best: { C0: ["f2"], C1: ["f2"], C2: ["f2"], C3: ["f2"], C4: ["f2"], C6: ["f2"], FZ: ["f2"] },
    drop: { gun: "gun1", center: "uc3" },
    hot: "f2",
    beats: "Aggressive fronts",
  },
  fleaFlicker: {
    name: "Flea Flicker",
    family: "playaction",
    routes: { f1: "go", f2: "block", f3: "block", b1: "post", b2: "block", rb: "block" },
    reads: ["b1", "f1"],
    key: "the safeties",
    keyNote: "Handoff, pitch back, deep shot. Huge if the safeties bit on the run; a long time to hold it if they didn't.",
    best: { C0: ["b1", "f1"], C1: ["b1", "f1"], C2: ["f1", "b1"], C3: ["b1", "f1"], C4: ["f1", "b1"], C6: ["b1", "f1"], FZ: ["b1", "f1"] },
    drop: { gun: "paLong", center: "paLong" },
    hot: "f1",
    beats: "Safeties who trigger on the run",
    trick: true,
    // A handoff and a pitch back: run action, not just a fake (engine.js).
    runAction: true,
  },
};

// Play packages: what gets called together with its kill call (Play 2).
export const PACKAGES = [
  { formation: "gunTrips", p1: "stick", p2: "verts" },
  { formation: "gunDoubles", p1: "smash", p2: "slantFlat" },
  { formation: "gunDoubles", p1: "mesh", p2: "curlFlat" },
  { formation: "gunTrey", p1: "flood", p2: "slantFlat" },
  { formation: "gunTrips", p1: "dagger", p2: "stick" },
  { formation: "gunDoubles", p1: "drive", p2: "smash" },
  { formation: "gunBunch", p1: "mesh", p2: "flood" },
  { formation: "gunEmpty", p1: "slantFlat", p2: "verts" },
  { formation: "gunDoubles", p1: "yCross", p2: "curlFlat" },
  { formation: "aceTwins", p1: "paShot", p2: "curlFlat" },
  { formation: "iPro", p1: "paBoot", p2: "smash" },
  { formation: "gunDoubles", p1: "verts", p2: "drive" },
  { formation: "gunDoubles", p1: "rpo", p2: "slantFlat" },
  { formation: "gunTrey", p1: "rpo", p2: "stick" },
  { formation: "gunDoubles", p1: "zoneRead", p2: "slantFlat" },
  { formation: "gunTrips", p1: "zoneRead", p2: "stick" },
];

export const ROLE_ORDER = ["f1", "f2", "f3", "b1", "b2", "rb"];

function wideX(sideSign, ballX) {
  if (sideSign < 0) return clamp(Math.min(NUMBERS_LEFT, ballX - 11), 5, ballX - 9);
  return clamp(Math.max(NUMBERS_RIGHT, ballX + 11), ballX + 9, FIELD_WIDTH - 5);
}

const formOf = (formOrKey) => (typeof formOrKey === "string" ? FORMATIONS[formOrKey] : formOrKey);

// Absolute alignment for every offensive player. `dir` = +1 for a Right call,
// -1 for Left (mirror).
// `condensed` pulls the receivers inside the numbers (tighter splits).
export function alignFormation(formKey, dir, ballX, los, opts = {}) {
  const f = formOf(formKey);
  const out = [];
  const olNames = ["LT", "LG", "C", "RG", "RT"];
  for (let i = 0; i < 5; i++) {
    out.push({ label: olNames[i], pos: "OL", role: "ol", x: ballX + (i - 2) * LINE_SPLIT, y: los - (i === 2 ? 0.4 : 0.75) });
  }
  const qbDepth = f.qb === "gun" ? 5 : f.qb === "pistol" ? 4 : 0.9;
  out.push({ label: "QB", pos: "QB", role: "qb", x: ballX, y: los - qbDepth });
  for (const s of f.skill) {
    let side = s.side ?? (s.role.startsWith("f") ? 1 : s.role.startsWith("b") ? -1 : 1);
    side *= dir;
    const wx = wideX(side, ballX);
    let x = ballX;
    let y = los - (s.onBall ? 0.7 : 1.4);
    switch (s.align) {
      case "wide":
        x = opts.condensed ? ballX + side * 9.5 : wx;
        break;
      case "slot":
        x = opts.condensed ? ballX + side * 5.6 : ballX + side * Math.max(6.5, (Math.abs(wx - ballX) + 3.9) / 2);
        break;
      case "detached":
        x = ballX + side * (f.skill.some((q) => q.align === "inline" && (q.side ?? (q.role.startsWith("b") ? -1 : 1)) * dir === side) ? WING_OUT : 5.2);
        break;
      case "inline":
        x = ballX + side * INLINE_TE;
        break;
      case "bunchPoint":
        x = ballX + side * 8.5;
        break;
      case "bunchOut":
        x = ballX + side * 9.8;
        y = los - 1.6;
        break;
      case "bunchIn":
        x = ballX + side * 7.2;
        y = los - 1.6;
        break;
      case "gunBack":
        x = ballX + side * 1.4;
        y = los - 5;
        break;
      case "pistolBack":
        y = los - 7.2;
        break;
      case "offsetBack":
        x = ballX + side * 1.9;
        y = los - 5.2;
        break;
      case "splitBack":
        x = ballX + side * 2.1;
        y = los - 5.8;
        break;
      case "singleBack":
        y = los - 7;
        break;
      case "tailback":
        y = los - 7.2;
        break;
      case "fullback":
        y = los - 4.2;
        break;
      default:
        break;
    }
    out.push({ label: s.label, pos: s.pos, role: s.role, side, x, y });
  }
  return out;
}

export function conceptRoutes(conceptKey, formKey) {
  const c = CONCEPTS[conceptKey];
  const f = formOf(formKey);
  const roles = new Set(f.skill.map((s) => s.role));
  const base = !roles.has("f3") && c.twoByTwo ? c.twoByTwo : c.routes;
  const map = {};
  for (const r of ROLE_ORDER) if (roles.has(r)) map[r] = base[r] || "checkdown";
  return map;
}

// Who a call can send in motion from a formation (the inside receiver away
// from the call side if there is one, else the inside receiver to it, else
// the flanker), and who can shift (an inline tight end trading sides).
export function motionMen(formKey) {
  const skill = formOf(formKey).skill;
  const at = (role) => skill.find((s) => s.role === role) || null;
  const b2 = at("b2");
  const f2 = at("f2");
  const f1 = at("f1");
  const motion = b2 && (b2.pos === "WR" || b2.pos === "RB") ? b2 : f2 && f2.pos === "WR" ? f2 : f1 && !f1.onBall ? f1 : null;
  const shift = skill.find((s) => s.pos === "TE" && s.align === "inline" && (s.role === "f2" || s.role === "f3" || s.role === "b2")) || null;
  return { motion, shift };
}

const DEEP_BACK_ALIGNS = new Set(["singleBack", "tailback", "fullback", "pistolBack", "splitBack", "offsetBack"]);

// Returns null if this player can legally run `type` motion from `formOrKey`,
// else a short few-word reason why not.
export function motionIllegalReason(formOrKey, type, role = null) {
  if (!type || type === "none") return null;
  if (!MOTION_WORD[type]) return "Unknown motion";
  const f = formOf(formOrKey);
  if (!f) return "Unknown formation";
  if (type === "shift") {
    const te = role ? f.skill.find((s) => s.role === role) : f.skill.find((s) => s.pos === "TE" && s.align === "inline");
    if (!te) return "Needs an inline TE";
    if (te.pos !== "TE" || te.align !== "inline") return "Only an inline TE shifts";
    return null;
  }
  if (type === "orbit" && f.qb === "center") return "Orbit needs Gun or Pistol";
  if (!role) {
    const offBall = f.skill.filter((s) => !s.onBall && (type !== "jet" || !DEEP_BACK_ALIGNS.has(s.align)));
    if (!offBall.length) return type === "jet" ? "No off-ball receiver for jet" : "No off-ball motion man";
    return null;
  }
  const man = f.skill.find((s) => s.role === role);
  if (!man) return "Role not in formation";
  if (man.onBall) return "On the line of scrimmage";
  if (type === "jet" && DEEP_BACK_ALIGNS.has(man.align)) return "Deep back can't run jet";
  return null;
}

// Whether a call can carry this motion from this formation.
export function motionAllowed(formKey, type, role = null) {
  if (!type || type === "none") return true;
  if (!MOTION_WORD[type]) return false;
  if (role) return !motionIllegalReason(formKey, type, role);
  const men = motionMen(formKey);
  if (type === "shift") return !!men.shift;
  if (!men.motion) return false;
  return type !== "orbit" || formOf(formKey).qb !== "center";
}

// Max protection: the roles kept in to block on top of the concept's own
// blockers. The back, if the concept releases him, and one inline tight end.
export function maxProtectors(conceptKey, formKey) {
  const routes = conceptRoutes(conceptKey, formKey);
  const skill = formOf(formKey).skill;
  const out = [];
  if (skill.some((s) => s.role === "rb") && routes.rb && routes.rb !== "block") out.push("rb");
  const te = ["f2", "b2", "f3"].map((role) => skill.find((s) => s.role === role)).find((s) => s && s.pos === "TE" && s.align === "inline" && routes[s.role] !== "block");
  if (te) out.push(te.role);
  return out;
}

const NOT_A_ROUTE = new Set(["block", "mesh", "stalk"]);

// Check-release: the back the concept keeps in to block (the tailback, else
// the fullback), who can be called to check his man and then leak out
// underneath. Null when the concept already sends its backs out.
export function checkReleaser(conceptKey, formKey) {
  const routes = conceptRoutes(conceptKey, formKey);
  const kept = (pos) => formOf(formKey).skill.find((s) => s.pos === pos && routes[s.role] === "block");
  const man = kept("RB") || kept("FB");
  return man ? man.role : null;
}

// The routes a call puts on the field: the concept's, changed by the called
// protection ("max" keeps the back and a tight end in; "scat" sends the
// checking back out on a swing at the snap; "check" has the back the concept
// keeps in check and release on the checkdown) and by a tag ({ role, route }:
// one man's route changed, and he becomes the first look). `first` is the
// tagged role, or null; `outlet` the role on a called check-release, or null.
export function calledRoutes(conceptKey, formKey, { protection = null, tag = null } = {}) {
  const routes = conceptRoutes(conceptKey, formKey);
  if (protection === "max") for (const role of maxProtectors(conceptKey, formKey)) routes[role] = "block";
  if (protection === "scat" && routes.rb === "checkdown") routes.rb = "swing";
  const outlet = protection === "check" ? checkReleaser(conceptKey, formKey) : null;
  if (outlet) routes[outlet] = "checkdown";
  let first = null;
  if (tag && routes[tag.role] && !NOT_A_ROUTE.has(routes[tag.role]) && ROUTES[tag.route]) {
    routes[tag.role] = tag.route;
    first = tag.role;
  }
  return { routes, first, outlet };
}

export function dropFor(conceptKey, formKey) {
  const c = CONCEPTS[conceptKey];
  const f = formOf(formKey);
  return c.drop[f.qb === "center" ? "center" : "gun"];
}

// Protection words: "Ram"/"Lion" slide right/left; 50/60/70 = 5/6/7-man.
export function protectionFor(routeMap) {
  const blockers = 5 + Object.values(routeMap).filter((r) => r === "block" || r === "mesh").length;
  const checkRelease = Object.values(routeMap).includes("checkdown");
  return { count: blockers + (checkRelease ? 1 : 0), checkRelease };
}

// Route-tree digits in the Air Coryell numbering: odd numbers break outside,
// even break inside, and 9 is the go.
export const DIGITS = {
  hitch: 0, flat: 1, arrow: 1, quickOut: 1, speedOut: 1, swing: 1, bubble: 1,
  slant: 2, glance: 2, comeback: 3, curl: 4, stick: 4, stickOut: 4, snag: 4, checkdown: 4,
  out: 5, sail: 5, whip: 5, dig: 6, daggerDig: 6, basic: 6, shallow: 6, meshHigh: 6, meshLow: 6, deepCross: 6, angle: 6,
  corner: 7, post: 8, go: 9, fade: 9, seam: 9, bendSeam: 9, wheel: 9, outUp: 9, sluggo: 9,
};
export const TERMINOLOGIES = {
  westCoast: { name: "West Coast", blurb: "Long calls: personnel, formation, strength, motion, protection, concept, kill, snap count." },
  coryell: { name: "Coryell digits", blurb: "Numbers: the three digits are the routes for X, Y and Z from the route tree; tags handle everyone else." },
  airRaid: { name: "Air Raid", blurb: "Short calls: formation, direction, and one word for the concept." },
};

const MOTION_GLOSS = {
  jet: "full-speed motion across the formation; the ball can be snapped while he's moving.",
  across: "motions across the formation and resets on the other side.",
  return: "yo-yo: motions in and comes back to where he started.",
  orbit: "loops behind the backfield to the other side.",
  shift: "the tight end shifts to the other side, changing the strength.",
};
export const MOTION_WORD = { jet: "Jet", across: "Zip", return: "Yo-yo", orbit: "Orbit", shift: "Shift" };

// A formation, personnel or motion word stays in a play name only when the call
// carries that formation, personnel, motion or shift.
export function fitPlayName(name, { formation = null, motion = null, shift = false } = {}) {
  if (!name) return name;
  const f = typeof formation === "string" ? FORMATIONS[formation] : formation;
  const mt = typeof motion === "string" ? motion : motion && motion.type ? motion.type : null;
  let out = name;
  if (!(f && /\bbunch\b/i.test(f.name))) out = out.replace(/^Bunch\s+/i, "");
  if (!(f && f.personnel === "13")) out = out.replace(/^13\s+/, "");
  if (mt !== "jet") out = out.replace(/^(Jet Sweep|Snap-Motion)\s+/i, "");
  if (!(shift || mt === "shift")) out = out.replace(/^Shift\s+/i, "");
  return out;
}

// Play-call grammar, in one of three terminology systems. Each token carries
// its glossary entry and a kind for color coding.
//
// `full` (the fullCall option, off by default) adds everything else on the
// field to the call: where the back lines up, condensed splits, the
// protection's count and type, a tag for each route the concept's name
// doesn't cover, and the hot receiver.
export function buildCall({ formation, dir, concept, kill, slide, motion, shift = false, tag, count, killed, audibled = false, system = "westCoast", book = null, full = false, routes: called = null, option = null }) {
  const f = FORMATIONS[formation];
  const c = CONCEPTS[concept];
  const k = CONCEPTS[kill];
  // A call with a called protection or tag passes the routes it puts on the field.
  const routes = called || conceptRoutes(concept, formation);
  const prot = protectionFor(routes);
  const protNum = prot.count >= 7 ? "70" : prot.count >= 6 ? "60" : "50";
  const side = dir > 0 ? "Right" : "Left";
  const labelOf = (role) => (f.skill.find((sk) => sk.role === role) || {}).label;
  const tokens = [];
  const motionTok = motion ? { kind: "motion", text: `${motion.label}-${MOTION_WORD[motion.type] || "Jet"}`, gloss: `${motion.label} ${MOTION_GLOSS[motion.type] || MOTION_GLOSS.jet} A defender who travels with him means man.` } : null;
  const countTok = count === "silent" ? { kind: "count", text: "Silent", gloss: "Silent count: too loud to hear. The center snaps on your leg lift: one Space, and no hard counts." } : count ? { kind: "count", text: count === 2 ? "On two" : "On one", gloss: `Snap count: the ball comes on ${count === 2 ? "the second" : "the first"} "hut". Each Space is a hut.` } : null;
  const callCtx = { formation: f, motion, shift: !!(book && book.style === "shiftHeavy" && shift) };
  const checkCtx = { formation: f, motion: null, shift: false };
  const bookConcept = (key) => fitPlayName((book && book.conceptNames && book.conceptNames[key]) || CONCEPTS[key].name, checkCtx);
  const checked = killed || audibled;
  const checkPrefix = killed ? "Kill → " : audibled ? "Audible → " : "";
  const killName = k ? (book ? bookConcept(kill) : fitPlayName(k.name, checkCtx)) : "";
  const killTok = checked || !k ? null : { kind: "kill", text: system === "airRaid" ? `Check ${killName}` : `Kill ${killName}`, gloss: `Kill call: press K at the line to flip to ${killName}. Beats ${k.beats}.` };
  if (book) {
    // A playbook's own voice: its formation words and play names.
    // A formation word with its own side in it ("Gun Right Slot") flips with the call.
    const named = (book.formations && book.formations[formation]) || f.name;
    const sided = /\b(Right|Left)\b/.test(named);
    const fname = sided ? named.replace(/\b(Right|Left)\b/, side) : named;
    const play = checked ? bookConcept(concept) : fitPlayName(book.playName || bookConcept(concept), callCtx);
    const pers = { kind: "personnel", text: book.style === "numbered" ? `${f.personnel} Personnel` : f.personnel, gloss: `${f.personnel} personnel: ${f.personnel[0]} back, ${f.personnel[1]} tight end${f.personnel[1] === "1" ? "" : "s"}.` };
    const form = { kind: "formation", text: sided ? fname : `${fname} ${side}`, gloss: `${fname} (${f.name}): ${f.qb === "gun" ? "QB in the gun" : "QB under center"}, strength ${side.toLowerCase()}.` };
    const prot = book.style === "numbered"
      ? { kind: "protection", text: slide > 0 ? "18" : "19", gloss: `Protection ${slide > 0 ? "18: slide right" : "19: slide left"}, ${protNum[0]}-man. Any rusher past the count is yours: throw hot.` }
      : { kind: "protection", text: `${protNum} ${slide > 0 ? "Ram" : "Lion"}`, gloss: `${protNum[0]}-man protection sliding ${slide > 0 ? "right" : "left"}. Any rusher past the count is yours: throw hot.` };
    const hasShiftMotion = !!(motion && motion.type === "shift");
    const playText = hasShiftMotion || !shift ? play.replace(/^Shift\s+/i, "") : play;
    const conceptTok = { kind: "concept", text: `${checkPrefix}${playText}`, gloss: checked ? `${playText}${playText !== c.name ? ` (${c.name})` : ""}: ${c.keyNote}` : `${playText} (${c.name}): ${c.keyNote}` };
    if (book.style !== "spreadNamed") tokens.push(pers);
    tokens.push(form);
    if (book.style === "shiftHeavy" && shift && !hasShiftMotion && !/\bshift\b/i.test(playText)) {
      tokens.push({ kind: "motion", text: "Shift", gloss: "This book shifts before the snap (S at the line): every shift makes the defense re-check, and every extra one risks a flag." });
    }
    if (motionTok) tokens.push(motionTok);
    if (book.style === "numbered" || book.style === "westCoast") tokens.push(prot);
    tokens.push(conceptTok);
  } else if (system === "airRaid") {
    const cname = fitPlayName(c.name, checked ? checkCtx : callCtx);
    tokens.push({ kind: "formation", text: f.name.replace("Gun ", ""), gloss: `${f.name}: the Air Raid lives in the gun; personnel is implied by the formation.` });
    tokens.push({ kind: "strength", text: dir > 0 ? "Rt" : "Lt", gloss: "Direction: frontside receivers line up this way." });
    if (motionTok) tokens.push(motionTok);
    tokens.push({ kind: "concept", text: `${checkPrefix}${cname}`, gloss: `In the Air Raid the concept name is the play. ${cname}: ${c.keyNote} Protection is the base ${protNum[0]}-man unless you change it.` });
  } else if (system === "coryell") {
    tokens.push({ kind: "formation", text: `${f.name} ${side}`, gloss: `${f.name} ${side}: ${f.qb === "gun" ? "QB in the gun" : "QB under center"}, strength ${side.toLowerCase()}.` });
    if (motionTok) tokens.push(motionTok);
    tokens.push({ kind: "protection", text: `${protNum[0]}${slide > 0 ? 2 : 3}`, gloss: `${protNum[0]}-man protection; a ${slide > 0 ? "2 (even: slide right)" : "3 (odd: slide left)"} sets the slide. Any rusher past the count is yours: throw hot.` });
    const digits = ["b1", "f2", "f1"].map((role) => (routes[role] !== undefined ? DIGITS[routes[role]] ?? 9 : null));
    const order = ["X", "Y", "Z"];
    const roleFor = { X: "b1", Y: "f2", Z: "f1" };
    const dg = digits.map((d) => (d === null ? "" : String(d))).join("");
    tokens.push({ kind: "concept", text: `${checkPrefix}${dg}`, gloss: `${order.map((l) => `${labelOf(roleFor[l]) || l}: ${DIGITS[routes[roleFor[l]]] ?? "–"} (${routes[roleFor[l]] || "none"})`).join(", ")}. Route tree: 0 hitch, 1 flat, 2 slant, 3 comeback, 4 curl, 5 out, 6 dig, 7 corner, 8 post, 9 go. This is ${c.name}.` });
    for (const role of ["f3", "b2", "rb"]) {
      const rk = routes[role];
      if (!rk || rk === "block" || rk === "checkdown" || rk === "mesh" || rk === "stalk" || (option && option.spare.includes(role))) continue;
      tokens.push({ kind: "tag", text: `${labelOf(role)}-${ROUTE_TAG[rk] || rk}`, gloss: `A tag: ${labelOf(role)} runs ${ROUTE_TAG[rk] || rk}.` });
    }
  } else {
    const cname = fitPlayName(c.name, checked ? checkCtx : callCtx);
    tokens.push({ kind: "personnel", text: f.personnel, gloss: `${f.personnel} personnel: ${f.personnel[0]} back, ${f.personnel[1]} tight end${f.personnel[1] === "1" ? "" : "s"}.` });
    tokens.push({ kind: "formation", text: f.name, gloss: `${f.name}: ${f.qb === "gun" ? "QB in the gun at 5 yards" : "QB under center"}.` });
    tokens.push({ kind: "strength", text: side, gloss: "The call side: frontside receivers line up this way." });
    if (motionTok) tokens.push(motionTok);
    const slideWord = slide > 0 ? "Ram" : "Lion";
    tokens.push({ kind: "protection", text: `${protNum} ${slideWord}`, gloss: `${protNum}: ${protNum[0]}-man protection. ${slideWord}: the line slides ${slide > 0 ? "right" : "left"}. Any rusher past the count is yours: throw hot.` });
    tokens.push({ kind: "concept", text: `${checkPrefix}${cname}`, gloss: `${cname}: ${c.keyNote}` });
  }
  if (tag) tokens.push({ kind: "tag", text: tag, gloss: "A tag changes one route in the concept." });
  if (full) fullCall(tokens, { f, c, routes, prot, protNum, slide, condensed: !!(book && book.condensed), own: conceptRoutes(concept, formation), option });
  if (killTok) tokens.push(killTok);
  if (countTok) tokens.push(countTok);
  return tokens;
}

// How many block on a called pass: five linemen, anyone the concept or max
// protection keeps in, and each man who checks before he releases (nobody
// checks on scat).
export function protectionCount(conceptKey, formKey, protection = null) {
  const routes = conceptRoutes(conceptKey, formKey);
  const staying = new Set(protection === "max" ? maxProtectors(conceptKey, formKey) : []);
  let n = 5;
  for (const [role, r] of Object.entries(routes)) {
    if (r === "block" || staying.has(role)) n += 1;
    else if (r === "checkdown" && protection !== "scat") n += 1;
  }
  return n;
}

// Each call style's words for the protection: the slide right and left, and
// whether the count is spoken ("60 Ram") or seven and more is "Max".
const PROTECTION_WORDS = {
  numbered: { r: "18", l: "19" },
  westCoast: { r: "Ram", l: "Lion", counted: true },
  personnelFirst: { r: "2 Jet", l: "3 Jet" },
  shiftHeavy: { r: "2 Jet", l: "3 Jet" },
  spreadNamed: { r: "22", l: "23" },
};

// The call a coach sends in from his sheet, in his playbook's language and
// in the order it is spoken: personnel, formation and its side, motion,
// protection, play, tag. Tokens are { kind, text }, like `buildCall`'s.
//   book        a playbook's setup (playbooks.js bookSetup): its style and formation words
//   formation, dir
//   motion      { label, type } or null
//   play        the play's name in the book
//   run         { side } for a called run (+1 right): no protection is spoken
//   protection  { slide, count, scat } for a dropback pass, else null (a
//               screen or an RPO carries its own)
//   tag         the tag as spoken ("X Go"), or null
export function sheetCall({ book, formation, dir, motion = null, shift = false, play, run = null, protection = null, tag = null }) {
  const f = FORMATIONS[formation];
  const style = book.style;
  const side = dir > 0 ? "Right" : "Left";
  const hasShiftMotion = !!(motion && motion.type === "shift");
  const fitted = fitPlayName(play, { formation: f, motion, shift: !!shift });
  const playText = hasShiftMotion ? fitted.replace(/^Shift\s+/i, "") : fitted;
  const tokens = [{ kind: "personnel", text: style === "numbered" ? `${f.personnel} Personnel` : f.personnel }];
  const word = (book.formations && book.formations[formation]) || f.name;
  const sided = /\b(Right|Left)\b/.test(word);
  tokens.push({ kind: "formation", text: sided ? word.replace(/\b(Right|Left)\b/, side) : `${word} ${side}` });
  if (motion && MOTION_WORD[motion.type]) tokens.push({ kind: "motion", text: `${motion.label} ${MOTION_WORD[motion.type]}` });
  if (run) {
    const right = run.side > 0;
    tokens.push({ kind: "concept", text: style === "numbered" ? `${right ? "18" : "19"} ${playText}` : `${playText} ${right ? "Right" : "Left"}` });
    return tokens;
  }
  if (protection) {
    const w = PROTECTION_WORDS[style] || PROTECTION_WORDS.personnelFirst;
    const slide = protection.slide > 0 ? w.r : w.l;
    // Seven or more blocking is "Max", whether the coach asked or the play is built that way.
    const text = w.counted ? `${Math.min(7, Math.max(5, protection.count))}0 ${slide}` : protection.count >= 7 ? `${slide} Max` : protection.scat ? `${slide} Scat` : slide;
    tokens.push({ kind: "protection", text });
  }
  tokens.push({ kind: "concept", text: playText });
  if (tag) tokens.push({ kind: "tag", text: tag });
  return tokens;
}

// The fullCall option: the rest of what's on the field, in the coach's words.
const FULL_TAG = { fade: "Fade", quickOut: "Quick Out", comeback: "Comeback", basic: "Dig", outUp: "Out and Up", sluggo: "Sluggo", speedOut: "Speed Out", whip: "Whip", stickOut: "Stick", screen: "Screen" };
// Routes the call doesn't name: blockers, the back's check-release (the
// protection covers him) and receivers blocking for a screen.
const SILENT_ROUTES = new Set(["block", "mesh", "checkdown", "stalk"]);

// (`option`: { men, spare } by role under setup.screenRules, where the call
// names the bubble man and leaves out a spare one who blocks for him.)
function fullCall(tokens, { f, c, routes, prot, protNum, slide, condensed, own, option }) {
  const at = (kinds) => tokens.reduce((last, t, i) => (kinds.includes(t.kind) ? i : last), -1);
  const insert = (i, ...toks) => tokens.splice(i + 1, 0, ...toks);
  const skill = (role) => f.skill.find((sk) => sk.role === role);
  const slideWord = slide > 0 ? "Ram" : "Lion";

  // The formation's details: condensed splits, and which side the back sets to.
  const detail = [];
  if (condensed) detail.push({ kind: "formation", text: "Close", gloss: "Close: condensed splits. The receivers line up tight to the formation, so routes can break either way." });
  const back = f.skill.find((sk) => sk.align === "gunBack");
  if (back) {
    const strong = (back.side ?? 1) > 0;
    detail.push({ kind: "formation", text: strong ? "Back Strong" : "Back Weak", gloss: `The back sets ${strong ? "to the call side" : "away from the call side"}, next to you.` });
  }
  insert(at(["formation", "strength"]), ...detail);

  // The protection: how many stay in, what kind, and which way the line slides.
  // A back who checks and releases isn't max protection, whatever the count.
  const kind = prot.count >= 7 && !prot.checkRelease ? "Max" : prot.count <= 5 ? "Scat" : "";
  const who = prot.count <= 5 ? "the five linemen and nobody else: every back and tight end is out in the route" : prot.checkRelease ? `the five linemen${prot.count >= 7 ? ", one more" : ""} and the back, who blocks first and releases if nobody comes` : prot.count >= 7 ? "the five linemen plus a back and a tight end" : "the five linemen and one more";
  const gloss = `${prot.count >= 7 ? "Seven" : prot.count <= 5 ? "Five" : "Six"}-man protection: ${who}. ${slideWord}: the line slides ${slide > 0 ? "right" : "left"}, and a back in the protection picks up away from the slide. Any rusher they can't block is yours: throw hot.`;
  const pi = at(["protection"]);
  if (pi >= 0) {
    const t = tokens[pi];
    // "50 Lion" becomes "50 Scat Lion"; a numbered protection ("18") gets the word after it.
    const text = !kind ? t.text : / (Ram|Lion)$/.test(t.text) ? t.text.replace(/ (Ram|Lion)$/, ` ${kind} $1`) : `${t.text} ${kind}`;
    tokens[pi] = { ...t, text, gloss };
  } else {
    insert(at(["concept"]) - 1, { kind: "protection", text: `${protNum}${kind ? ` ${kind}` : ""} ${slideWord}`, gloss });
  }

  // A tag for every route the concept's name doesn't cover. The name is the
  // combination the first two reads run; everyone else who's out is tagged.
  const core = new Set(c.reads.filter((role) => routes[role] && !SILENT_ROUTES.has(routes[role])).slice(0, 2));
  if (option) for (const role of option.men) core.delete(role);
  const tags = [];
  for (const role of [...c.reads, ...ROLE_ORDER.filter((r) => !c.reads.includes(r))]) {
    const rk = routes[role];
    const sk = skill(role);
    if (!sk || !rk || core.has(role) || SILENT_ROUTES.has(rk) || (option && option.spare.includes(role))) continue;
    const n = c.reads.filter((x) => routes[x] && !SILENT_ROUTES.has(routes[x])).indexOf(role);
    const name = FULL_TAG[rk] || ROUTE_TAG[rk] || rk;
    tags.push({ kind: "tag", text: `${sk.label} ${name}`, gloss: `${sk.label} runs the ${name.toLowerCase()}${n >= 0 ? `: read ${n + 1}` : ": not in the progression, but he moves a defender"}.` });
  }
  // A back the call releases (the concept alone keeps him in): "F Check".
  for (const sk of f.skill) {
    if (routes[sk.role] === "checkdown" && own && own[sk.role] === "block") tags.push({ kind: "tag", text: `${sk.label} Check`, gloss: `${sk.label} checks his man in the protection, then releases underneath if nobody comes: your last look.` });
  }
  const hot = skill(c.hot);
  if (hot && c.family !== "screen" && routes[c.hot] && !SILENT_ROUTES.has(routes[c.hot])) tags.push({ kind: "tag", text: `Hot ${hot.label}`, gloss: `${hot.label} is hot: if a rusher comes free, he's the quick throw.` });
  insert(at(["concept", "tag"]), ...tags);
}

export const ROUTE_TAG = { shallow: "Drag", meshHigh: "Mesh", meshLow: "Mesh", flat: "Flat", arrow: "Arrow", swing: "Swing", wheel: "Wheel", seam: "Seam", bendSeam: "Seam", snag: "Snag", stick: "Stick", deepCross: "Over", dig: "Dig", post: "Post", corner: "Corner", go: "Go", hitch: "Hitch", slant: "Slant", out: "Out", sail: "Sail", curl: "Curl", bubble: "Bubble", glance: "Glance", daggerDig: "Dig", angle: "Angle" };
