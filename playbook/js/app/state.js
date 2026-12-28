// What the page is showing, shared by the modules that change it.
import { CENTER_X } from "../../../qb/js/sim/field.js";
import { DEFAULT_SPEED } from "./playback.js";

export const LOS = 30;
export const TOGO = 10;
export const BALL_X = CENTER_X;

export const $ = (sel) => document.querySelector(sel);
export const $$ = (sel) => [...document.querySelectorAll(sel)];

export const app = {
  mode: "design", // "design" | "live" | "replay"
  spec: null,
  legality: null,
  playId: null, // the starter or saved play being shown
  changed: false, // since it was opened

  los: LOS,
  togo: TOGO,
  down: 1,
  ballX: BALL_X,
  situationId: null,
  watchingCoach: false,

  tool: "select", // "select" | "route" | "motion" | "run" | "pitch"
  pitch: null, // the spot picked for a pitch that has nobody to go to yet: { actorId, at }
  selectedId: "p7",
  vertex: null, // { playerId, kind: "route" | "run" | "motion", idx }
  // The path being drawn click by click: { playerId, kind, done }. Once it is
  // done it stays here, so its dots still work, until something else is picked.
  drawing: null,
  gesture: null, // the press in progress on the board
  pen: null, // the line from the path's end to the pointer
  touch: false,

  showShell: false,
  shell: null,
  coverage: "cover3",
  defPersonnel: "auto",
  runCred: 0.5,
  noFlags: false,

  runSeed: 1,
  run: null, // the simulation being watched
  live: null,
  replayAt: 0,
  playing: false,
  speed: DEFAULT_SPEED,
  showReveal: true,
  held: false, // a running play paused
  wide: false, // the board shows more than the play needs
};

export const selectedPlayer = () => app.spec.players.find((p) => p.id === app.selectedId) || app.spec.players[0];

export const motionStep = (playerId) => app.spec.presnap.find((s) => s.kind === "motion" && s.playerId === playerId) || null;

// The points of one of a player's paths, or null when he has none of that kind.
export function pathPoints(playerId, kind) {
  if (kind === "motion") return motionStep(playerId)?.path || null;
  const a = app.spec.assignments[playerId];
  if (kind === "route") return a?.role === "route" ? a.route.pts : null;
  return a?.role === "runner" ? a.run.pts : null;
}

// Page writes that skip the work when nothing changed.
export function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}
export function setValue(el, value) {
  if (el.value !== value) el.value = value;
}
export function setClass(el, name) {
  if (el.className !== name) el.className = name;
}
export function setHidden(el, hidden) {
  if (el.hidden !== hidden) el.hidden = hidden;
}
