// The moments a Daily's five snaps are taken from (daily-plan.js picks them).
// A snap carries `scenario.moment = { id, label }`; everything else about
// the moment is read from here by its id.
//
//   downs    [down, least to go, most to go, weight]
//   los      yards from our own goal line
//   slots    where in the day's five it can fall (0 opens, 4 closes)
//   at       [earliest, latest] game time in seconds since kickoff, when it
//            has a time of its own; otherwise the slot's window
//   margin   our points less theirs
//   deeper   [margin, label]: another label when further behind than that
//   run      runCredibility range
//   lean     leanCoverage options (defense.js), applied in tendencies()
//   prefer   weights on play types, and on `deep`, `sideline` and `gun`
//   only     which plays it takes at all (daily-plays.js playFits)
//   air      air yards the answer should travel; the draw looks for one
//   often    weight on how often it comes up
//   worth    about what the answer is worth here, for balancing a day
//   tips     coach tips of its own, each said only where it holds
//            (daily-tips.js)

const at = (q, m, s = 0) => (q - 1) * 900 + (900 - (m * 60 + s));

export const SLOT_WINDOWS = [
  [at(1, 13), at(1, 7)],
  [at(1, 5), at(2, 10)],
  [at(2, 9), at(2, 3)],
  [at(3, 11), at(3, 2)],
  [at(4, 8), at(4, 3)],
];

const FIRST = (w = 1) => [1, 10, 10, w];
const MIDDLE = [1, 2, 3];

export const MOMENTS = {
  openingDrive: {
    label: "Opening drive", slots: [0], at: [at(1, 14, 30), at(1, 11)],
    downs: [FIRST(3), [2, 5, 9, 1]], los: [25, 42], margin: [0, 0], run: [0.5, 0.8], worth: 0.5,
  },
  scriptedShot: {
    label: "Scripted shot", slots: [0, 1, 2], often: 0.6,
    downs: [FIRST(3), [2, 3, 6, 1]], los: [35, 60], margin: [-7, 7], run: [0.7, 0.9],
    lean: { runRead: 0.7 }, only: "shot", air: 10, prefer: { deep: 1.5 }, worth: 0.65,
  },
  backedUp: {
    label: "Backed up", slots: [0, 1, 2, 3],
    downs: [FIRST(2), [2, 5, 10, 1]], los: [6, 12], margin: [-7, 7], run: [0.5, 0.85],
    lean: { runRead: 0.65 }, prefer: { pa: 1.5 }, worth: 0.52,
    tips: [
      "Backed up near our own goal. Be patient and let this one develop.",
      "Backed up near our own goal. There's room to work, so look downfield.",
      "Backed up near our own goal. Expect one safety deep most of the time.",
    ],
  },
  shortField: {
    label: "Short field", slots: [0, 1, 2, 3],
    downs: [FIRST(3), [2, 4, 8, 1]], los: [58, 76], margin: [-7, 7], run: [0.5, 0.85],
    lean: { runRead: 0.6 }, prefer: { pa: 1.5 }, worth: 0.5,
  },
  behindChains: {
    label: "Behind the chains", slots: MIDDLE,
    downs: [[2, 11, 15, 1]], los: [20, 70], margin: [-10, 7], run: [0.3, 0.6],
    lean: { runRead: 0.3 }, prefer: { dropback: 2, pa: 2 }, worth: 0.58,
  },
  aheadOfChains: {
    label: "Ahead of the chains", slots: [0, 1, 2, 3],
    downs: [[2, 2, 4, 1]], los: [22, 72], margin: [-7, 7], run: [0.65, 0.95],
    lean: { runRead: 0.7 }, prefer: { pa: 1.2, rpo: 1.5 }, worth: 0.55,
  },
  moneyDown: {
    label: "Money down", slots: MIDDLE,
    downs: [[3, 3, 7, 1]], los: [25, 75], margin: [-7, 7], run: [0.3, 0.7],
    prefer: { dropback: 1.3 }, worth: 0.52,
  },
  thirdAndLong: {
    label: "Third and long", slots: MIDDLE, often: 0.7,
    downs: [[3, 8, 12, 1]], los: [25, 72], margin: [-10, 7], run: [0.25, 0.5],
    prefer: { pa: 1.4, dropback: 1.2 }, worth: 0.65,
  },
  shortYardage: {
    label: "Short yardage", slots: MIDDLE,
    downs: [[3, 1, 2, 1]], los: [22, 74], margin: [-7, 7], run: [0.6, 0.9],
    prefer: { quick: 2, rpo: 2, pa: 1.2, deep: 0.5 }, worth: 0.4,
  },
  fieldGoalRange: {
    label: "Into field goal range", slots: MIDDLE,
    downs: [[2, 6, 10, 1], [3, 4, 8, 1.2]], los: [52, 62], margin: [-7, 7], run: [0.35, 0.7],
    prefer: { dropback: 1.4, quick: 1.2 }, worth: 0.52,
  },
  redZone: {
    label: "Red zone", slots: [0, 1, 2, 3],
    downs: [FIRST(2), [2, 4, 9, 2], [3, 3, 7, 1]], los: [80, 88], margin: [-7, 7], run: [0.4, 0.8],
    prefer: { pa: 1.4, quick: 1.3, deep: 0.6 }, worth: 0.38,
    tips: ["Red zone. They play more man coverage here than usual, so watch the matchups."],
  },
  beforeHalf: {
    label: "Points before the half", slots: [2], at: [at(2, 1, 50), at(2, 0, 50)],
    downs: [FIRST(1), [2, 5, 10, 1]], los: [30, 55], margin: [-7, 7], run: [0.2, 0.4],
    lean: { runRead: 0.25 }, stopClock: true, prefer: { dropback: 2, pa: 0.4, gun: 2, sideline: 1.5 }, worth: 0.38,
    tips: ["Before the half, expect two safeties deep more often than not."],
  },
  twoMinute: {
    label: "Two-minute drill", slots: [4], at: [at(4, 1, 55), at(4, 0, 50)],
    downs: [FIRST(1), [2, 5, 10, 1], [3, 4, 8, 1]], los: [25, 60], margin: [-7, -1], run: [0.2, 0.4],
    lean: { runRead: 0.25 }, stopClock: true, prefer: { dropback: 2, pa: 0.4, gun: 2, sideline: 1.5 }, worth: 0.48,
    tips: ["Two-minute drill. Expect two safeties deep more often than not."],
  },
  sealWin: {
    label: "Seal the win", slots: [4], at: [at(4, 3, 30), at(4, 1, 30)],
    downs: [[3, 2, 6, 1]], los: [20, 60], margin: [1, 7], run: [0.7, 0.95],
    lean: { runRead: 0.8 }, prefer: { pa: 1.6, quick: 1.5, deep: 0.3 }, worth: 0.5,
    tips: ["A first down here goes a long way. They'll be selling out to stop us."],
  },
  comeback: {
    // (A touchdown and two is 8, so 17 down takes a third score.)
    label: "Two-score comeback", deeper: [-16, "Three-score comeback"], slots: [4], at: [at(4, 12), at(4, 6)],
    downs: [FIRST(2), [2, 6, 10, 1], [3, 4, 10, 1]], los: [20, 65], margin: [-17, -10], run: [0.25, 0.5],
    lean: { runRead: 0.25, hitDeep: true }, prefer: { dropback: 2, pa: 0.6, gun: 1.5 }, worth: 0.46,
  },
  goAhead: {
    label: "Go-ahead drive", slots: [4], at: [at(4, 7), at(4, 3)],
    downs: [FIRST(1), [2, 5, 10, 1], [3, 3, 9, 1.5]], los: [40, 74], margin: [-6, 0], run: [0.35, 0.7],
    prefer: { dropback: 1.3, pa: 1.2 }, worth: 0.48,
  },
};

export const MOMENT_IDS = Object.keys(MOMENTS);

export const momentLabelFor = (id, margin) => {
  const { label, deeper } = MOMENTS[id];
  return deeper && margin < deeper[0] ? deeper[1] : label;
};

export const momentOf = (sit) => {
  const id = sit && sit.moment && sit.moment.id;
  return id && Object.prototype.hasOwnProperty.call(MOMENTS, id) ? MOMENTS[id] : null;
};
export const momentLean = (sit) => (momentOf(sit) || {}).lean || null;
export const momentAir = (sit) => (momentOf(sit) || {}).air ?? null;
export const momentTips = (sit) => (momentOf(sit) || {}).tips || [];
