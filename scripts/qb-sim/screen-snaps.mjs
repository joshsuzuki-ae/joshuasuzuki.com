// Screen snaps under First Person's options for the screen rules' tests.
import { command, step, autoThrowType } from "../../qb/js/sim/engine.js";
import { buildScenario, snapSetup } from "../../qb/js/sim/game.js";
import { freshSnap } from "../../qb/js/sim/oracle.js";
import { createRng } from "../../qb/js/sim/rng.js";
import { KNOBS } from "../../qb/js/sim/knobs.js";
import { SNAP_OPTIONS } from "../../qb/fp/js/options.js";

export const SCREENS = [
  ["bubbleScreen", "gunTrips"],
  ["teScreen", "aceTwins"],
  ["rbScreen", "gunTrey"],
  ["bubbleScreen", "gunDoubles"],
  ["teScreen", "iPro"],
  ["rbScreen", "ucDoubles"],
];
const SITS = [
  { down: 1, togo: 10, los: 35 },
  { down: 2, togo: 7, los: 60 },
  { down: 3, togo: 6, los: 12 },
  { down: 4, togo: 8, los: 45 },
  { down: 1, togo: 10, los: 92 },
  { down: 2, togo: 4, los: 24 },
];

export function screenGame(options = SNAP_OPTIONS) {
  return { mode: "practice", knobs: KNOBS, options: { snapOptions: { ...options, playerEyes: false } }, snaps: [], index: 0, total: 99, stats: { att: 0, comp: 0, yds: 0, td: 0, ints: 0, sacks: 0 } };
}

// The i-th screen snap's setup, spread over plays and situations.
export function screenSetup(i, more = {}) {
  const [concept, formation] = SCREENS[i % SCREENS.length];
  const sit = { ...SITS[Math.floor(i / SCREENS.length) % SITS.length], ballX: 26.67 };
  const sc = buildScenario(createRng(`screen:${i}`), sit, KNOBS, { package: { formation, p1: concept, p2: "stick" } });
  return { sc, setup: { ...snapSetup(screenGame(), sc), ...more } };
}

// A key with one sound answer at `t`, as the oracle would write it.
export function screenKey(s, t) {
  const id = s.reads[0].id;
  const rd = { id, n: 1, idealT: t, openAtIdeal: 1, comp: 0.875, conv: 0.5, succ: 0.75, big: 0, int: 0, ypa: 7, value: 0.9, type: "bullet", out: 1, air: -1.5, window: 3, grade: "B", route: s.byId[id].route.key };
  return { reads: [rd], bestId: id, clear: true, beaten: false, sackT: 4, lastBeat: s.lastBeat };
}

// `calm`: no rush, so a late throw always gets out.
export function screenSnap(setup, { keyed = true, extra = {}, calm = false } = {}) {
  const s = freshSnap(setup, extra, 12, true);
  const R = s.screen && s.screen.rules;
  if (keyed && R) s.analysis = screenKey(s, Math.max(R.readyAt, s.drop.setTime, 0.6));
  if (calm) s.rushers = [];
  return s;
}

// Plays the snap, pressing throw to the screen man at `at(s)`. `move`: steer
// out toward his side from that time on.
export function playScreen(s, at, { type, move, each } = {}) {
  const id = s.screen.targetId;
  const t = at(s);
  let pressed = false;
  for (let i = 0; i < 2400 && s.phase !== "dead"; i++) {
    if (s.phase === "live" && !pressed) {
      if (move != null && s.t >= move) command(s, { type: "move", x: s.screen.side, y: 0, manual: true });
      if (s.t >= t) pressed = command(s, { type: "throw", id, throwType: type || autoThrowType(s, s.byId[id]) });
    }
    step(s);
    if (each) each(s);
  }
  return s;
}

// `count` finished screen snaps, thrown on time and at several moments after
// he turns upfield, some on the move and some with no key.
export function playedScreens(count = 180) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const { sc, setup } = screenSetup(i);
    const way = i % 5;
    const s = screenSnap(setup, { calm: way !== 4, keyed: i % 7 !== 6, extra: { throwSeed: 100 + i } });
    const R = s.screen.rules;
    const at = [Math.max(R.readyAt, s.drop.setTime, 0.6), R.turnAt + 0.15, R.turnAt + 0.4, R.turnAt + 1, R.turnAt + 0.5][way];
    playScreen(s, () => at, { type: i % 3 ? "bullet" : undefined, move: way === 4 ? 0.8 : null });
    out.push({ sc, s, way });
  }
  return out;
}

// Screens inside an RPO (screen-rules.js `screenOption`).
export const OPTION_PLAYS = [
  ["rpo", "gunTrips"],
  ["shovel", "gunTrey"],
  ["rpo", "gunTrey"],
  ["shovel", "gunTrey"],
  ["rpo", "gunBunch"],
  ["rpo", "gunDoubles"],
];
const OPTION_COVERAGES = ["cover3", "cover2", "cover4", "tampa2", "cover3Match", "cover1", "cover6"];

export function optionSetup(i, more = {}, [concept, formation] = OPTION_PLAYS[i % OPTION_PLAYS.length]) {
  const sit = { ...SITS[Math.floor(i / OPTION_PLAYS.length) % SITS.length], ballX: 26.67 };
  const sc = buildScenario(createRng(`option:${i}`), sit, KNOBS, { package: { formation, p1: concept, p2: "stick" }, coverage: OPTION_COVERAGES[i % OPTION_COVERAGES.length], dir: i % 2 ? -1 : 1 });
  return { sc, setup: { ...snapSetup(screenGame(), sc), ...(concept === "shovel" ? { runCredibility: 0.9 } : null), ...more } };
}

// When an on-time throw to the option's man is pressed: on the measured
// clock, where the answer key presses it (oracle.js), 0.15 s before the mesh.
export const optionOnTime = (s) => (s.physics === 2 ? Math.round((s.drop.mesh - 0.15) * 100) / 100 : s.drop.shovel ? 0.6 : 0.5);

// A key whose one sound answer is the option's man.
export function optionKey(s, t = optionOnTime(s)) {
  const key = screenKey(s, t);
  const id = s.screen.rules.id;
  Object.assign(key.reads[0], { id, n: s.reads.find((r) => r.id === id).n, route: s.byId[id].route.key });
  key.bestId = id;
  return key;
}

// `keep`: he keeps the ball at the mesh.
export function optionSnap(setup, { keyed = true, extra = {}, calm = false, keep = true } = {}) {
  const s = freshSnap(setup, extra, 12, keep);
  if (keyed && s.screen && s.screen.rules) s.analysis = optionKey(s);
  if (calm) s.rushers = [];
  return s;
}

// `count` finished option snaps, thrown on time and after he turns upfield.
export function playedOptions(count = 120) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const { sc, setup } = optionSetup(i);
    const way = (i + Math.floor(i / OPTION_PLAYS.length)) % 5;
    const s = optionSnap(setup, { calm: way !== 4, keyed: i % 7 !== 6, extra: { throwSeed: 200 + i } });
    const R = s.screen.rules;
    const at = [optionOnTime(s), R.turnAt + 0.2, R.turnAt + 0.45, R.turnAt + 1, R.turnAt + 0.6][way];
    playScreen(s, () => at, { type: i % 3 ? "bullet" : undefined, move: way === 4 ? 0.8 : null });
    out.push({ sc, s, way });
  }
  return out;
}
