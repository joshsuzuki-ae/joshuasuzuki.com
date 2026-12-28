// Playbook Designer: draw a play on the All-22 board, run it hands-off against a
// chosen defense, watch it again, and go straight back to drawing.
import { COVERAGES } from "../../../qb/js/sim/defense.js";
import { clonePlay, mirrorPlay, starterPlays } from "../sim/schema.js";
import { hasSteps, holdersOf, isStep, tidySteps } from "../sim/ball-steps.js";
import { checkPlayLegality } from "../sim/nfl-rules.js";
import { createSandboxPlay, stepSandboxPlay } from "../sim/runner.js";
import { createBoard } from "../render/board.js";
import { routesRun } from "../render/chalk.js";
import { screenX, screenY } from "../render/viewport.js";
import { canCarry, forgetJobs, likelyRunner, tidyReads } from "./assign.js";
import { pathPoints } from "./state.js";
import { carriersOf, wireBallPanel } from "./ball-panel.js";
import { howHeRan, plainDefenders, whatHeSaw, whyHeThrew, whyIncomplete, whySacked } from "./film-words.js";
import { createLibrary, PLAY_PREFIX } from "./library.js";
import { advanceLive, advanceReplay, createLiveRun, createScene, liveScene, replayScene, SPEEDS } from "./playback.js";
import { wireInspector } from "./inspector.js";
import { wirePlays } from "./plays.js";
import { wirePointer } from "./pointer.js";
import { $, $$, app, BALL_X, LOS, selectedPlayer, setHidden, setText, TOGO } from "./state.js";

const dom = {
  stage: $("[data-stage-wrap]"),
  canvas: $("[data-canvas]"),
  hint: $("[data-canvas-hint]"),
  banner: $("[data-result-banner]"),
  tools: $$("[data-tool]"),
  speeds: $$("[data-speed]"),
  mirror: $("[data-mirror-play]"),
  shell: $("[data-preview-def]"),
  designRow: $("[data-design-controls]"),
  replayRow: $("[data-replay-controls]"),
  coverage: $("[data-cov-select]"),
  defPersonnel: $("[data-def-pers]"),
  boxTilt: $("[data-box-tilt]"),
  boxTiltVal: $("[data-box-tilt-val]"),
  rules: $$("[data-rules]"),
  replayPlay: $("[data-replay-play]"),
  steps: $$("[data-replay-step]"),
  scrub: $("[data-replay-scrub]"),
  time: $("[data-replay-time]"),
  reveal: $("[data-coverage-reveal]"),
  rulesCard: $("[data-legality-card]"),
  filmCard: $("[data-film-card]"),
  editFold: $("[data-edit-fold]"),
  settings: $("[data-inspector]"),
  statusCard: $("[data-status-card]"),
  film: $("[data-film-summary]"),
  modal: $("[data-json-modal]"),
  app: $(".app"),
  dock: $("[data-dock]"),
  filmYards: $("[data-film-yards]"),
  filmOutcome: $("[data-film-outcome]"),
  filmHead: $("[data-film-head]"),
  filmWait: $("[data-film-wait]"),
  defenseButton: $("[data-defense-open]"),
  defense: $("[data-defense]"),
  panelButton: $("[data-panel-toggle]"),
  sheet: $("[data-sheet]"),
  sheetList: $("[data-sheet-list]"),
  sheetFind: $("[data-sheet-find]"),
};

const board = createBoard(dom.canvas, { ballX: BALL_X, los: LOS, togo: TOGO });
const scene = createScene();
const ui = { selectedId: null, vertex: null, armed: null, pen: null, movingId: null, asLast: false, touch: false, pitching: false, pitch: null };
const view = { at: null, mode: "design", spec: null, legality: null, shell: null, showShell: false, run: null, scene, reveal: false, ui };

let plays = null;
const library = createLibrary({
  openStorage: () => window.localStorage,
  openTabStorage: () => window.sessionStorage,
  onStatus: (s) => plays?.renderStatus(s),
  // Nothing changes under a drag, and the play on screen also waits for a path
  // being drawn or a play being watched.
  isHeld: (id) => !!app.gesture || (id === app.playId && (pointer.isDrawing() || app.mode !== "design")),
  onOutside: (changes, renamed) => plays.takeOutside(changes, renamed),
  onClash: (clash) => plays.takeClash(clash),
});

// ---- drawing ---------------------------------------------------------------

let queued = false;
let lastFrame = 0;

function redraw() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(frame);
}

function paint(now) {
  view.mode = app.mode;
  view.spec = app.spec;
  view.legality = app.legality;
  view.shell = app.shell;
  view.showShell = app.showShell;
  view.run = app.run;
  view.reveal = app.mode === "replay" && app.showReveal;
  view.at = app.mode === "replay" ? app.replayAt : null;
  ui.selectedId = app.selectedId;
  ui.vertex = app.vertex;
  ui.armed = app.tool !== "select" && !pointer.isLive() ? app.tool : null;
  ui.pen = app.pen;
  ui.movingId = app.movingId;
  ui.asLast = !!app.gesture;
  ui.touch = app.touch;
  ui.pitching = app.tool === "pitch";
  ui.pitch = app.pitch;
  if (ui.pitching) ui.armed = null;
  return board.draw(view, now);
}

let held = false; // the live play is paused
let defenseOpen = false;
const isRolling = () => (app.mode === "live" && !held) || app.playing;

// Runs only while something is moving or has just changed.
function frame(now) {
  queued = false;
  const seconds = lastFrame ? Math.min(0.1, (now - lastFrame) / 1000) : 0;
  let more = false;
  try {
    pointer.step(now);
    if (app.mode === "live" && !held) {
      safely(() => {
        const over = advanceLive(app.live, seconds, app.speed);
        liveScene(app.live, scene);
        setText(dom.time, `${Math.max(0, app.run.t).toFixed(1)}s`);
        if (over) finishRun();
      });
    } else if (app.playing) {
      moveReplay(advanceReplay(app.run, app.replayAt, seconds, app.speed));
      if (app.replayAt >= app.run.tape.length - 1) setPlaying(false);
    }
    more = paint(now);
  } finally {
    const rolling = isRolling();
    lastFrame = rolling ? now : 0;
    if (rolling || more) redraw();
  }
}

function fitBoard() {
  const W = Math.max(200, Math.round(dom.stage.clientWidth));
  const H = Math.max(100, Math.round(dom.stage.clientHeight));
  pointer.forgetRect();
  if (board.resize(W, H, Math.min(window.devicePixelRatio || 1, 2))) paint(performance.now());
}

// ---- changing the play -------------------------------------------------------

const defenseOptions = () => ({ coverage: app.coverage, defPersonnel: app.defPersonnel, runCred: app.runCred, los: LOS, ballX: BALL_X });

function refreshShell() {
  // The defense is also lined up when a play reads one of its men, to show who.
  const reads = app.spec.ballGraph.nodes.some((n) => isStep(n) && n.read);
  app.shell = null;
  // A defense that can't be lined up must not get in the way of saving the change.
  try {
    if (app.showShell || reads) app.shell = createSandboxPlay(app.spec, { ...defenseOptions(), noFlags: true, seed: 1 });
  } catch (err) {
    console.error(err);
  }
  redraw();
}

// Redraws everything that depends on the play. Nothing is saved here.
function refresh() {
  app.legality = checkPlayLegality(app.spec);
  inspector.syncRules();
  inspector.syncPlayer();
  ballPanel.sync();
  board.specChanged();
  refreshShell();
}

// Changing anything but the name of a play while watching it goes back to
// drawing first, so the film on screen is always of the play it shows.
function edit(change, options = {}) {
  if (!options.renamed) reset();
  app.pitch = null;
  change();
  tidyReads(app.spec);
  const lost = tidySteps(app.spec);
  if (lost.length && !options.note) options.note = "A pitch went with it, because the man who had the ball no longer gets it.";
  refresh();
  inspector.syncPlay();
  plays.commit(options);
  syncHint();
}

// The selection or the drawing state changed, the play did not.
function select() {
  inspector.syncPlayer();
  syncHint();
  redraw();
}

function showPlay({ opened = false, drawing = null }) {
  if (opened || !app.spec.players.some((p) => p.id === app.selectedId)) app.selectedId = app.spec.players[7].id;
  if (opened) {
    scrolledTo = dom.settings.scrollTop = 0;
    forgetJobs();
  }
  lastPath = null;
  app.pitch = null;
  app.vertex = null;
  app.drawing = drawing;
  app.pen = null;
  toDesign();
  refresh();
  inspector.syncPlay();
  syncHint();
}

// The path drawn last, kept while Move is picked, so going back to its tool
// still lets its dots be used.
let lastPath = null;

function setTool(tool) {
  if (app.mode !== "design") reset();
  if (app.drawing) lastPath = app.drawing;
  app.tool = tool;
  app.drawing = null;
  app.pitch = null;
  app.pen = null;
  for (const b of dom.tools) {
    b.classList.toggle("is-active", b.dataset.tool === tool);
    b.setAttribute("aria-pressed", String(b.dataset.tool === tool));
  }
  dom.canvas.classList.toggle("is-drawing", tool !== "select");
  // The ball goes to a back unless another man already has it or is picked next.
  if (tool === "run") {
    const { early, last } = holdersOf(app.spec);
    const runner = hasSteps(app.spec) ? app.spec.players.find((p) => p.id === (early.has(app.selectedId) ? app.selectedId : last)) : likelyRunner(app.spec);
    if (runner) app.selectedId = runner.id;
    else if (!canCarry(selectedPlayer())) app.selectedId = app.spec.players.find(canCarry).id;
    app.vertex = null;
  }
  if (lastPath && lastPath.kind === tool && lastPath.playerId === app.selectedId && pathPoints(lastPath.playerId, tool)?.length) {
    app.drawing = { playerId: lastPath.playerId, kind: tool, done: true };
  }
  if (tool !== "select") lastPath = null;
  select();
}

const PATH_NAME = { route: "route", motion: "motion", run: "run path" };

const coarse = window.matchMedia("(pointer: coarse)");

function syncHint() {
  const { label } = selectedPlayer();
  const name = PATH_NAME[app.tool];
  const touch = coarse.matches || app.touch;
  const press = touch ? "Tap" : "Click";
  dom.hint.classList.toggle("is-basic", app.tool === "select");
  if (app.tool === "select") setText(dom.hint, touch ? "Drag a player to a new spot, or drag a dot to bend his path." : app.vertex ? "Arrow keys move the chosen dot one yard. Escape lets go of it." : "Drag a player from spot to spot, or drag a dot to bend his path. Arrow keys move him one yard, and [ and ] pick another man.");
  else if (app.tool === "pitch") setText(dom.hint, app.pitch ? `Now ${touch ? "tap" : "press"} the man who gets it from ${app.spec.players.find((p) => p.id === app.pitch.actorId).label}, or the spot on his path where he gets it.` : `${touch ? "Tap" : "Press"} the spot where the ball leaves ${carriersOf(app.spec)}. Drag a numbered mark to move it.`);
  else if (pointer.isDrawing()) setText(dom.hint, touch ? `Tap to add to ${label}'s ${name}. Tap the last dot to finish.` : `Click to add to ${label}'s ${name}. Press Enter or click the last dot to finish. A adds a point and the arrows move it.`);
  else if (pointer.hasBegun()) setText(dom.hint, `${press} the field to draw ${label} a new ${name} from that dot, or drag it.`);
  else if (pointer.isLive()) setText(dom.hint, `${press} the last dot to add to it, or the field to draw ${label} a new ${name}.`);
  else setText(dom.hint, touch ? `Tap the field to draw ${label} a new ${name}, or tap another player.` : `Click the field to draw ${label} a new ${name}, or click another player. A adds a point from the keyboard.`);
}

// ---- running and watching ------------------------------------------------------

let scrolledTo = 0; // where the settings were before the film took their place

function setMode(mode) {
  const filmed = app.mode !== "design";
  const film = mode !== "design";
  if (film && !filmed) scrolledTo = dom.settings.scrollTop;
  app.mode = mode;
  dom.stage.dataset.mode = mode;
  dom.dock.dataset.mode = mode;
  held = false;
  setDefense(false);
  dom.designRow.hidden = mode !== "design";
  dom.replayRow.hidden = mode === "design";
  dom.hint.hidden = mode !== "design";
  setHidden(dom.banner, true);
  setHidden(dom.filmCard, !film);
  setHidden(dom.rulesCard, film);
  dom.statusCard.classList.toggle("is-film", film);
  dom.settings.classList.toggle("is-replay", film);
  setHidden(dom.editFold, !film);
  if (mode === "live") {
    setText(dom.filmWait, `${app.spec.name || "This play"} is running. The result shows at the whistle.`);
    setHidden(dom.film, true);
    setHidden(dom.filmHead, true);
    setHidden(dom.filmWait, false);
  }
  if (film) dom.settings.scrollTop = 0;
  else if (filmed) dom.settings.scrollTop = scrolledTo;
  dom.replayPlay.disabled = mode === "design";
  dom.scrub.disabled = dom.reveal.disabled = mode !== "replay";
  for (const b of dom.steps) b.disabled = mode !== "replay";
}

function toDesign() {
  app.run = null;
  app.live = null;
  app.playing = false;
  setMode("design");
  board.runChanged();
  redraw();
}

// Puts everyone back where the play has them. Running a play never changes it,
// so its routes, motion, blocks, reads and the defense are all as they were.
function reset() {
  if (app.mode === "design") return;
  toDesign();
  syncHint();
}

// Runs a part of the simulation. If it breaks, the play stops there and the board
// goes back to the drawing, which running a play never changes.
function safely(act) {
  try {
    act();
  } catch (err) {
    console.error(err);
    reset();
    plays.sayAndKeep("This play hit a problem and had to stop. Your drawing is safe and nothing was lost. Try changing who gets the ball or who is read, then run it again.");
  }
}

function runPlay() {
  if (app.gesture) return;
  library.flush();
  plays.clearNote();
  safely(startRun);
}

function startRun() {
  app.runSeed += 1;
  app.run = createSandboxPlay(app.spec, { ...defenseOptions(), noFlags: app.noFlags, seed: 1000 + app.runSeed, down: 1, togo: TOGO });
  app.live = createLiveRun(app.run);
  app.playing = false;
  pointer.endPath();
  app.vertex = null;
  app.pitch = null;
  lastFrame = 0;
  setMode("live");
  setText(dom.replayPlay, "Pause");
  dom.scrub.value = "0";
  setText(dom.time, "0.0s");
  board.runChanged();
  redraw();
}

function finishRun() {
  app.live = null;
  setMode("replay");
  const last = app.run.tape.length - 1;
  dom.scrub.max = String(last);
  setPlaying(false);
  showResult();
  moveReplay(last);
}

const FINISH = { penalty: "Penalty", int: "Intercepted", sack: "Sack", incomplete: "Incomplete", complete: "Complete", run: "Run", scramble: "Quarterback run", fumble: "Fumble lost" };
const SHELL_WORDS = { 0: "no deep safety", 1: "one deep safety", 2: "two deep safeties" };

function showResult() {
  const { run } = app;
  const res = run.result || { kind: "incomplete", yards: 0, note: "Play ended." };
  setText(dom.banner, res.note);
  const tone = res.kind === "penalty" ? " is-flag" : res.kind === "int" || res.kind === "sack" || res.turnover ? " is-bad" : res.td || res.yards >= 4 ? " is-good" : "";
  dom.banner.className = `result-banner${tone}`;
  setText(dom.banner, plainDefenders(String(dom.banner.textContent), run));

  const { coverageName, disguised, shownShell } = run.coverageReveal;
  const defense = ["Defense", `${coverageName} (${run.defPersonnel})${disguised ? `. Before the snap it showed ${SHELL_WORDS[shownShell] || "another look"}` : ""}`];
  const outcome = res.td ? "TOUCHDOWN" : res.kind === "incomplete" ? whyIncomplete(res, run) : FINISH[res.kind] || res.kind;
  const result = ["Result", `${outcome} (${res.yards >= 0 ? "+" : ""}${res.yards.toFixed(1)} yds)`];
  setText(dom.filmYards, `${res.yards > 0 ? "+" : ""}${res.yards.toFixed(1)}`);
  setText(dom.filmOutcome, res.td ? "Touchdown" : FINISH[res.kind] || res.kind);
  dom.filmHead.className = `film-head${tone}`;
  // The banner has the result too, so what only the film can say goes first.
  const lines = [];
  lines.push(...whatHeSaw(run, res));
  if (run.throwInfo && !run.throwInfo.throwaway) {
    const { type, targetId, why, sep } = run.throwInfo;
    lines.push(["Throw", `${type} to ${run.byId[targetId]?.label || "a receiver"}, ${whyHeThrew(why, sep)}, ${sep.toFixed(1)} yd from the nearest defender`]);
  }
  if (res.kind === "sack") lines.push(["Sack", whySacked(run, res)]);
  else if (res.kind === "complete" || res.kind === "run" || res.kind === "scramble") {
    const how = howHeRan(run, res);
    if (how) lines.push([res.kind === "complete" ? "Catch" : "Run", how]);
  }
  if (res.kind === "penalty" && res.penalty) {
    lines.push(["Penalty", `${res.penalty.rule} (-${res.penalty.yards} yds): ${res.penalty.summary}`]);
  } else if (run.ignoredFlags?.length) {
    lines.push(["No Flags", `Let go: ${run.ignoredFlags.map((f) => f.rule).join(", ")}`]);
  }
  lines.push(result, defense);
  dom.film.replaceChildren(
    ...lines.map(([k, v]) => {
      const row = document.createElement("div");
      const strong = document.createElement("strong");
      strong.textContent = `${k}: `;
      row.append(strong, plainDefenders(v, run));
      return row;
    })
  );
}

function moveReplay(position) {
  app.replayAt = Math.max(0, Math.min(app.run.tape.length - 1, position));
  replayScene(app.run, app.replayAt, scene);
  const at = String(Math.round(app.replayAt * 20) / 20);
  if (dom.scrub.value !== at) dom.scrub.value = at;
  const early = app.replayAt < app.run.tape.length - 1.5;
  setHidden(dom.banner, early);
  setHidden(dom.film, early);
  setHidden(dom.filmHead, early);
  setHidden(dom.filmWait, !early);
  if (early) setText(dom.filmWait, `Replay of ${app.spec.name || "this play"}. The result shows at the whistle.`);
  setText(dom.time, `${app.run.tape[Math.floor(app.replayAt)].t.toFixed(1)}s`);
}

function setPlaying(on) {
  app.playing = on;
  setText(dom.replayPlay, on ? "Pause" : "Play");
}

function togglePlaying() {
  if (app.mode === "live") {
    held = !held;
    lastFrame = 0;
    setText(dom.replayPlay, held ? "Play" : "Pause");
    redraw();
    return;
  }
  if (app.mode !== "replay") return;
  if (!app.playing && app.replayAt >= app.run.tape.length - 1) moveReplay(0);
  setPlaying(!app.playing);
  redraw();
}

function stepReplay(frames) {
  if (app.mode !== "replay") return;
  setPlaying(false);
  moveReplay(Math.round(app.replayAt) + frames);
  redraw();
}

function setSpeed(speed) {
  app.speed = speed;
  for (const b of dom.speeds) {
    const on = Number(b.dataset.speed) === speed;
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-pressed", String(on));
  }
  library.saveSetting("speed", speed);
}

// ---- wiring ----------------------------------------------------------------------

const pointer = wirePointer({
  canvas: dom.canvas,
  board,
  scene,
  redraw,
  preview: () => {
    library.setBusy(true);
    tidySteps(app.spec);
    refresh();
  },
  commit: (options) => {
    plays.commit(options);
    library.setBusy(false);
    inspector.syncPlay();
    syncHint();
    if (app.tool === "run") ballPanel.drawn();
  },
  release: () => library.setBusy(false),
  select,
  reset,
  say: (text) => plays.say(text),
});
const inspector = wireInspector({ edit });
const ballPanel = wireBallPanel({ edit });
plays = wirePlays({ library, show: showPlay });

// A control reached with the Tab key keeps its own keys. One just clicked with
// the mouse does not, so Space still runs the play after a click on the board's
// buttons.
let byKeyboard = false;
const TEXT_TYPES = ["text", "number"];
const isTyping = (el, code) => {
  if (!(el instanceof HTMLElement)) return false;
  if (el.matches("select")) return byKeyboard || code !== "Space";
  return el.matches("textarea") || (el instanceof HTMLInputElement && TEXT_TYPES.includes(el.type));
};
const ownsKey = (el) => byKeyboard && el instanceof HTMLElement && el.matches("button, input[type=checkbox]");

// The next man left or right of the one selected.
function pickNext(step) {
  const men = [...app.spec.players].sort((a, b) => a.align.dx - b.align.dx || b.align.dy - a.align.dy);
  const i = men.findIndex((p) => p.id === app.selectedId);
  app.selectedId = men[(i + step + men.length) % men.length].id;
  app.vertex = null;
  app.drawing = null;
  lastPath = null;
  app.pen = null;
  select();
}

// Some browsers press a focused button when Space comes back up.
let spaceUsed = false;
function onKeyUp(ev) {
  if (ev.code !== "Space" || !spaceUsed) return;
  spaceUsed = false;
  ev.preventDefault();
}

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
const TOOL_KEYS = { 1: "select", 2: "route", 3: "motion", 4: "run", 5: "pitch" };

// Arrow keys move a man only from the board, or when nothing in particular has
// the focus, such as a menu item that has just closed.
function onBoard(el) {
  if (el === dom.canvas || el === document.body || el === document.documentElement || !(el instanceof HTMLElement)) return true;
  return !(el instanceof HTMLInputElement) && !el.getClientRects().length;
}

function onKey(ev) {
  if (dom.sheet.open === true || (ev.key === "Escape" && closeDefense())) return;
  if (ev.key === "Tab") byKeyboard = true;
  if (dom.modal.open || (ev.key === "Escape" && plays.dismiss())) return;
  if (isTyping(ev.target, ev.code) || app.gesture || ev.altKey) return;
  const design = app.mode === "design";
  const key = ev.key.toLowerCase();
  if (ev.ctrlKey || ev.metaKey) {
    if (key === "z" && !ev.shiftKey) plays.undo();
    else if (key === "y" || key === "z") plays.redo();
    else return;
    ev.preventDefault();
    return;
  }
  if (ARROWS[ev.key]) {
    const [dx, dy] = ARROWS[ev.key];
    if (ev.target === dom.scrub || !design) {
      if (app.mode !== "replay" || !dx) return;
      stepReplay(dx);
    } else if (!onBoard(ev.target)) {
      return;
    } else {
      pointer.nudge(dx, dy);
    }
  } else if (design && (ev.key === "[" || ev.key === "]")) {
    pickNext(ev.key === "[" ? -1 : 1);
  } else if (ev.repeat) {
    return;
  } else if (ev.code === "Space") {
    if (ownsKey(ev.target)) return;
    spaceUsed = true;
    if (design) runPlay();
    else togglePlaying();
  } else if (!design && (key === "r" || ev.key === "Escape")) {
    reset();
  } else if (design && pointer.isDrawing() && (ev.key === "Enter" || ev.key === "Escape")) {
    if (ownsKey(ev.target)) return;
    pointer.endPath();
    select();
  } else if (design && app.pitch && ev.key === "Escape") {
    app.pitch = null;
    app.pen = null;
    select();
  } else if (design && ev.key === "Escape" && app.tool !== "select") {
    setTool("select");
  } else if (design && ev.key === "Escape" && app.vertex) {
    app.vertex = null;
    select();
  } else if (design && key === "a" && (!ownsKey(ev.target) || dom.tools.includes(ev.target))) {
    if (!pointer.addAhead()) return;
    // The arrows that place the new point belong to the board.
    if (!onBoard(ev.target)) dom.canvas.focus({ preventScroll: true });
  } else if (design && (ev.key === "Delete" || ev.key === "Backspace")) {
    if (!inspector.removeDot()) return;
  } else if (TOOL_KEYS[ev.key] && (design || app.mode === "replay")) {
    setTool(TOOL_KEYS[ev.key]);
  } else if (design && key === "m") {
    dom.mirror.click();
  } else {
    return;
  }
  ev.preventDefault();
}

for (const [value, { name }] of Object.entries(COVERAGES)) {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = name;
  dom.coverage.append(o);
}
dom.coverage.value = app.coverage;

for (const b of dom.tools) {
  b.addEventListener("click", (ev) => {
    setTool(b.dataset.tool);
    // After a mouse click the arrow keys belong to the board again.
    if (ev.detail > 0) b.blur();
  });
}
for (const b of dom.speeds) b.addEventListener("click", () => setSpeed(Number(b.dataset.speed)));
dom.mirror.addEventListener("click", () => {
  app.drawing = null;
  lastPath = null;
  edit(() => {
    forgetJobs();
    app.spec = mirrorPlay(app.spec);
  }, { renamed: false });
});
dom.shell.addEventListener("change", () => {
  app.showShell = dom.shell.checked;
  refreshShell();
});
dom.coverage.addEventListener("change", () => {
  app.coverage = dom.coverage.value;
  refreshShell();
});
dom.defPersonnel.addEventListener("change", () => {
  app.defPersonnel = dom.defPersonnel.value;
  refreshShell();
});
dom.boxTilt.addEventListener("input", () => {
  app.runCred = Number(dom.boxTilt.value) / 100;
  setText(dom.boxTiltVal, `${dom.boxTilt.value}%`);
  refreshShell();
});
for (const b of dom.rules) {
  b.addEventListener("click", () => {
    app.noFlags = b.dataset.rules === "none";
    for (const other of dom.rules) {
      other.classList.toggle("is-active", other === b);
      other.setAttribute("aria-pressed", String(other === b));
    }
    inspector.syncRules();
  });
}
$("[data-run-play]").addEventListener("click", runPlay);
$("[data-rerun-play]").addEventListener("click", runPlay);
$("[data-reset-play]").addEventListener("click", reset);
dom.editFold.addEventListener("click", (ev) => {
  reset();
  if (ev.detail === 0) dom.canvas.focus({ preventScroll: true });
});
dom.replayPlay.addEventListener("click", togglePlaying);
for (const b of dom.steps) b.addEventListener("click", () => stepReplay(Number(b.dataset.replayStep)));
dom.scrub.addEventListener("input", () => {
  if (app.mode !== "replay") return;
  setPlaying(false);
  moveReplay(Number(dom.scrub.value));
  redraw();
});
dom.reveal.addEventListener("change", () => {
  app.showReveal = dom.reveal.checked;
  redraw();
});
// On smaller screens the rest of the defense settings open over the board.
function setDefense(on) {
  dom.defense.classList.toggle("is-open", on);
  dom.defenseButton.setAttribute("aria-expanded", String(on));
  defenseOpen = on;
}
function closeDefense() {
  if (!defenseOpen) return false;
  setDefense(false);
  dom.defenseButton.focus();
  return true;
}
dom.defenseButton.addEventListener("click", () => setDefense(!defenseOpen));
document.addEventListener("pointerdown", (ev) => {
  if (defenseOpen && !ev.target.closest("[data-defense], [data-defense-open]")) setDefense(false);
});

dom.panelButton.addEventListener("click", () => {
  const shut = dom.app.classList.toggle("is-wide");
  dom.panelButton.setAttribute("aria-expanded", String(!shut));
});

// ---- the play sheet -----------------------------------------------------------

const SVG = "http://www.w3.org/2000/svg";
const starters = starterPlays();
function diagram(play) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "-27 -26 54 36");
  svg.setAttribute("aria-hidden", "true");
  const line = (pts, kind) => {
    const l = document.createElementNS(SVG, "polyline");
    l.setAttribute("points", pts.map((q) => `${q.dx},${-q.dy}`).join(" "));
    l.setAttribute("class", kind);
    svg.append(l);
  };
  line([{ dx: -27, dy: 0 }, { dx: 27, dy: 0 }], "sheet-los");
  const only = routesRun(play);
  for (const p of play.players) {
    const a = play.assignments[p.id];
    const pts = a?.route?.pts || a?.run?.pts;
    if (pts?.length && (a.run || !only || only.has(p.id))) line([p.align, ...pts], a.run ? "sheet-run" : "sheet-route");
    const dot = document.createElementNS(SVG, "circle");
    dot.setAttribute("cx", p.align.dx);
    dot.setAttribute("cy", -p.align.dy);
    dot.setAttribute("r", 1.3);
    svg.append(dot);
  }
  return svg;
}

function fillSheet() {
  const find = String(dom.sheetFind.value || "").trim().toLowerCase();
  const groups = [["My plays", library.list().map((e) => e.play)], ["Starter plays", starters]];
  const out = [];
  for (const [title, list] of groups) {
    const shown = list.filter((p) => !find || p.name.toLowerCase().includes(find));
    if (!shown.length) continue;
    const h = document.createElement("h3");
    h.className = "panel-title";
    h.textContent = title;
    const grid = document.createElement("div");
    grid.className = "sheet-grid";
    for (const p of shown) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `sheet-play${p.id === app.playId ? " is-active" : ""}`;
      b.dataset.sheetPlay = p.id;
      const name = document.createElement("span");
      name.textContent = p.name;
      b.append(diagram(p), name);
      grid.append(b);
    }
    out.push(h, grid);
  }
  if (!out.length) {
    const none = document.createElement("p");
    none.textContent = "No play has that name.";
    out.push(none);
  }
  dom.sheetList.replaceChildren(...out);
}

$("[data-sheet-open]").addEventListener("click", () => {
  dom.sheetFind.value = "";
  fillSheet();
  dom.sheet.showModal();
});
dom.sheetFind.addEventListener("input", fillSheet);
$("[data-sheet-close]").addEventListener("click", () => dom.sheet.close());
dom.sheetList.addEventListener("click", (ev) => {
  const id = ev.target.closest("[data-sheet-play]")?.dataset.sheetPlay;
  if (!id) return;
  dom.sheet.close();
  const pick = $("[data-play-select]");
  pick.value = id;
  pick.dispatchEvent(new Event("change"));
});

window.addEventListener("keydown", onKey);
window.addEventListener("keyup", onKeyUp);
window.addEventListener("pointerdown", () => {
  byKeyboard = false;
}, true);
window.addEventListener("pagehide", () => library.flush());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") library.flush();
  else plays.wake();
});
// The browser says when another tab saves, but not to a tab that is asleep, so
// one that wakes looks for itself.
window.addEventListener("pageshow", (ev) => {
  if (ev.persisted) plays.wake();
});
window.addEventListener("storage", (ev) => {
  if (ev.key === null) plays.sync();
  else if (ev.key.startsWith(PLAY_PREFIX)) plays.sync([ev.key.slice(PLAY_PREFIX.length)]);
});

// For automated playtests; the page itself never reads it.
window.__playbookDebug = {
  getState: () => ({
    mode: app.mode,
    tool: app.tool,
    playId: app.playId,
    selectedPlayerId: app.selectedId,
    coverage: app.coverage,
    noFlags: app.noFlags,
    speed: app.speed,
    saved: library.status,
    legality: app.legality,
    result: app.run?.result || null,
    tapeLen: app.run?.tape.length || 0,
    replayIdx: Math.round(app.replayAt),
    seed: app.run ? 1000 + app.runSeed : null,
    phase: app.run ? scene.phase : null,
    showCoverageReveal: app.showReveal,
  }),
  getPlay: () => clonePlay(app.spec),
  fieldToCanvasPoint: (dx, dy) => {
    const rect = dom.canvas.getBoundingClientRect();
    return { x: rect.left + screenX(board.vp, BALL_X + dx), y: rect.top + screenY(board.vp, LOS + dy) };
  },
};

plays.start();
setSpeed(SPEEDS.includes(library.setting("speed")) ? library.setting("speed") : app.speed);
setTool("select");
new ResizeObserver(fitBoard).observe(dom.stage);
fitBoard();
warmUp();
// Words drawn on the board before its type has loaded are drawn again with it.
if (typeof FontFaceSet !== "undefined" && document.fonts instanceof FontFaceSet) {
  Promise.all([document.fonts.load("600 16px 'Barlow Condensed'"), document.fonts.load("700 16px 'Barlow Condensed'")]).then(() => {
    board.fontsChanged();
    redraw();
  }, () => {});
}

// The first run of a play is slow until the browser has compiled the simulation,
// so a throwaway play is run in the gaps after the page has drawn itself.
function warmUp() {
  const idle = window.requestIdleCallback || ((fn) => setTimeout(() => fn({ timeRemaining: () => 4 }), 60));
  let left = 3;
  let state = null;
  const slice = (deadline) => {
    try {
      warm(deadline);
    } catch (err) {
      console.error(err);
      return;
    }
    if (left > 0) idle(slice);
  };
  const warm = (deadline) => {
    while (left > 0 && isRolling() === false && deadline.timeRemaining() > 2) {
      if (!state) state = createSandboxPlay(app.spec, { ...defenseOptions(), noFlags: true, seed: left });
      for (let i = 0; i < 4 && state.phase !== "dead"; i++) stepSandboxPlay(state);
      if (state.phase === "dead") {
        state = null;
        left -= 1;
      }
    }
  };
  idle(slice);
}
