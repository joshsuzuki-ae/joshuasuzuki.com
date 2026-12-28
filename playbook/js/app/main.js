// Playbook Designer: draw a play on the All-22 board, run it hands-off against a
// chosen defense, watch it again, and go straight back to drawing.
import { COVERAGES } from "../../../qb/js/sim/defense.js";
import { clonePlay, mirrorPlay } from "../sim/schema.js";
import { hasSteps, holdersOf, isStep, tidySteps } from "../sim/ball-steps.js";
import { checkPlayLegality } from "../sim/nfl-rules.js";
import { createSandboxPlay, stepSandboxPlay } from "../sim/runner.js";
import { createBoard } from "../render/board.js";
import { screenX, screenY } from "../render/viewport.js";
import { linkReveal } from "../render/tokens.js";
import { canCarry, likelyRunner, tidyReads } from "./assign.js";
import { carriersOf, wireBallPanel } from "./ball-panel.js";
import { filmLines, resultWords } from "./film-words.js";
import { createLibrary, PLAY_PREFIX } from "./library.js";
import { advanceLive, advanceReplay, createLiveRun, createScene, liveScene, replayScene, SPEEDS } from "./playback.js";
import { wireInspector } from "./inspector.js";
import { wirePlays } from "./plays.js";
import { wirePointer } from "./pointer.js";
import { createSituationsUi } from "./situations-ui.js";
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
  settings: $("[data-inspector]"),
  statusCard: $("[data-status-card]"),
  film: $("[data-film-summary]"),
  modal: $("[data-json-modal]"),
  app: $("[data-shell]"),
  hintBar: $("[data-hint-bar]"),
  carrier: $("[data-carrier-pick]"),
  done: $("[data-path-done]"),
  zooms: $$("[data-zoom]"),
  defOpen: $("[data-def-open]"),
  defLabel: $("[data-def-label]"),
  defPop: $("[data-def-pop]"),
  speed: $(".speed"),
  speedHome: $("[data-speed-home]"),
  speedSlot: $("[data-speed-slot]"),
  speedSide: $("[data-speed-side]"),
  ticks: $("[data-scrub-ticks]"),
  legend: $("[data-legend]"),
  coachCard: $("[data-coach-card]"),
  coachTitle: $("[data-coach-title]"),
  picker: $("[data-play-select]"),
  hero: $("[data-film-hero]"),
  drawSlot: $("[data-draw-slot]"),
};

const board = createBoard(dom.canvas, { ballX: BALL_X, los: LOS, togo: TOGO });
const scene = createScene();
const ui = { selectedId: null, vertex: null, armed: null, pen: null, movingId: null, asLast: false, touch: false, pitching: false, pitch: null };
const view = { mode: "design", noFlags: false, spec: null, legality: null, shell: null, showShell: false, run: null, scene, reveal: false, ui };

let plays = null;
let situations = null;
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
  view.noFlags = app.noFlags;
  view.spec = app.watchingCoach && app.coachSpec ? app.coachSpec : app.spec;
  view.legality = app.watchingCoach && app.coachLegality ? app.coachLegality : app.legality;
  view.shell = app.shell;
  view.showShell = app.showShell;
  view.run = app.run;
  view.reveal = app.mode === "replay" && app.showReveal;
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

const isRolling = () => (app.mode === "live" && !app.held) || app.playing;

// Runs only while something is moving or has just changed.
function frame(now) {
  queued = false;
  const seconds = lastFrame ? Math.min(0.1, (now - lastFrame) / 1000) : 0;
  let more = false;
  try {
    pointer.step(now);
    if (app.mode === "live" && !app.held) {
      safely(() => {
        const over = advanceLive(app.live, seconds, app.speed);
        liveScene(app.live, scene);
        if (over) {
          finishRun();
          // The result goes up in this frame and the coverage in the next.
          more = true;
        }
      });
    } else if (app.playing) {
      moveReplay(advanceReplay(app.run, app.replayAt, seconds, app.speed));
      if (app.replayAt >= app.run.tape.length - 1) setPlaying(false);
    }
    if (refit) sizeBoard();
    if (!more) more = paint(now);
  } finally {
    const rolling = isRolling();
    lastFrame = rolling ? now : 0;
    if (rolling || more) redraw();
  }
}

// On phones the board changes size with the mode. Fitting it before the next
// frame saves painting that frame twice.
let refit = false;

function sizeBoard() {
  refit = false;
  const W = Math.max(200, Math.round(dom.stage.clientWidth));
  const H = Math.max(100, Math.round(dom.stage.clientHeight));
  pointer.forgetRect();
  return board.resize(W, H, Math.min(window.devicePixelRatio || 1, 2));
}

function fitBoard() {
  if (sizeBoard()) paint(performance.now());
}

// ---- changing the play -------------------------------------------------------

const defenseOptions = () =>
  situations?.defenseOptions() || { coverage: app.coverage, defPersonnel: app.defPersonnel, runCred: app.runCred, los: LOS, ballX: BALL_X };

function refreshShell() {
  // The defense is also lined up when a play reads one of its men, to show who.
  const reads = app.spec.playType === "run" && app.spec.ballGraph.nodes.some((n) => isStep(n) && n.read);
  app.shell = null;
  // A defense that can't be lined up must not get in the way of saving the change.
  try {
    const seed = situations?.shellSeed() ?? 1;
    if (app.showShell || reads) app.shell = createSandboxPlay(app.spec, { ...defenseOptions(), noFlags: true, seed });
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
  if (!app.gesture && !pointer.isDrawing()) frameBoard(true);
  refreshShell();
}

// The view fits the play when it opens and only grows while it is edited.
function frameBoard(grow = false, keep = false) {
  board.frame(app.watchingCoach && app.coachSpec ? app.coachSpec : app.spec, { wide: app.wide, grow, keep });
  syncZoom();
}

// Fingers get a closer look; larger screens get a wider one.
function syncZoom() {
  const near = board.zoom() > 1.01;
  const on = near || app.wide;
  for (const b of dom.zooms) {
    b.setAttribute("aria-pressed", String(on));
    setText(b, on ? "Fit play" : coarse.matches ? "Zoom in" : "Zoom out");
  }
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
  usedBoard();
  if (!options.renamed) situations?.onPlayChanged();
  syncHint();
}

// The selection or the drawing state changed, the play did not.
let shownId = null;
function select() {
  // A man just picked has his controls brought into view.
  if (app.selectedId !== shownId) {
    if (shownId && app.mode === "design") dom.settings.scrollTop = 0;
    shownId = app.selectedId;
  }
  inspector.syncPlayer();
  syncHint();
  redraw();
}

function showPlay({ opened = false, drawing = null }) {
  if (opened || !app.spec.players.some((p) => p.id === app.selectedId)) app.selectedId = app.spec.players[7].id;
  if (opened) scrolledTo = dom.settings.scrollTop = 0;
  app.pitch = null;
  app.vertex = null;
  app.drawing = drawing;
  app.pen = null;
  situations?.onPlayChanged();
  toDesign();
  shownId = app.selectedId;
  if (opened) frameBoard();
  refresh();
  inspector.syncPlay();
  syncHint();
}

function setTool(tool) {
  if (app.mode !== "design") reset();
  // Nothing lies over the field while a path is drawn.
  if (tool !== "select") plays.clearNote();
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
  select();
}

const PATH_NAME = { route: "route", motion: "motion", run: "run path" };

const coarse = window.matchMedia("(pointer: coarse)");
const narrow = window.matchMedia("(max-width: 980px)");

// The standing hint goes once the board has been used.
function usedBoard() {
  dom.hintBar.classList.add("is-used");
}

let carriers = "";
function syncHint() {
  const { label } = selectedPlayer();
  const name = PATH_NAME[app.tool];
  const touch = app.touch || coarse.matches;
  const press = touch ? "Tap" : "Click";
  const lower = press.toLowerCase();
  const drawing = pointer.isDrawing();
  dom.hintBar.classList.toggle("is-basic", app.tool === "select");
  setHidden(dom.done, app.tool === "select" || (!touch && !drawing));
  // On small screens these go beside Run Play, so the whole field takes taps.
  const home = narrow.matches ? dom.drawSlot : dom.hintBar;
  if (dom.done.parentNode !== home) home.append(dom.carrier, dom.done);
  dom.app.classList.toggle("is-tooling", app.tool !== "select");
  const choosing = app.tool === "run" && !drawing;
  setHidden(dom.carrier, !choosing);
  if (choosing) {
    const men = app.spec.players.filter(canCarry);
    const key = men.map((p) => `${p.id}:${p.label}`).join();
    if (key !== carriers) {
      carriers = key;
      dom.carrier.replaceChildren(...men.map((p) => new Option(p.label, p.id)));
    }
    dom.carrier.value = app.selectedId;
  }
  if (app.tool === "select") setText(dom.hint, "Drag a player to move him, or drag a dot to bend his path. Arrow keys nudge, [ and ] pick another man.");
  else if (app.tool === "pitch") setText(dom.hint, app.pitch ? `Now ${lower} the man who gets it from ${app.spec.players.find((p) => p.id === app.pitch.actorId).label}, or the spot on his path where he gets it.` : `${press} the spot where the ball leaves ${carriersOf(app.spec)}. Drag a numbered mark to move it.`);
  else if (drawing) setText(dom.hint, `${press} to add to ${label}'s ${name}. ${touch ? "Tap Done" : "Press Enter"} to finish.`);
  else if (pointer.hasBegun()) setText(dom.hint, `${press} the field to draw ${label} a new ${name} from that dot, or drag it.`);
  else if (pointer.isLive()) setText(dom.hint, `${press} the last dot to add to it, or the field to draw ${label} a new ${name}.`);
  else if (choosing && touch) setText(dom.hint, `Tap the field to draw ${label}'s run path, or choose another carrier beside Done.`);
  else setText(dom.hint, `${press} the field to draw ${label} a new ${name}, or ${lower} another player.`);
}

// ---- running and watching ------------------------------------------------------

let scrolledTo = 0; // where the settings were before the film took their place

function setMode(mode) {
  const filmed = app.mode === "replay";
  if (mode === "replay" && !filmed) scrolledTo = dom.settings.scrollTop;
  if ((app.mode === "design") !== (mode === "design")) refit = true;
  app.mode = mode;
  app.held = false;
  dom.stage.dataset.mode = mode;
  dom.app.dataset.mode = mode;
  dom.designRow.hidden = mode !== "design";
  dom.replayRow.hidden = mode === "design";
  dom.hintBar.hidden = mode !== "design";
  for (const b of dom.zooms) setHidden(b, mode !== "design");
  board.stepBack(mode !== "design");
  syncZoom();
  setDefenseMenu(false);
  placeSpeed();
  syncCoach();
  setHidden(dom.banner, true);
  setHidden(dom.filmCard, mode !== "replay");
  setHidden(dom.rulesCard, mode === "replay");
  dom.statusCard.classList.toggle("is-film", mode === "replay");
  if (mode === "replay") dom.settings.scrollTop = 0;
  else if (filmed) dom.settings.scrollTop = scrolledTo;
  dom.replayPlay.disabled = mode === "design";
  dom.scrub.disabled = mode !== "replay";
  for (const b of dom.steps) {
    const ahead = b.dataset.replayStep === "1";
    b.disabled = mode === "design" || (mode === "live" && !ahead);
    if (ahead) {
      setText(b, mode === "live" ? "Skip" : ">");
      b.setAttribute("aria-label", mode === "live" ? "Skip to the result" : "Forward one frame");
    }
  }
}

// While the coach's call is on the board, the panels are about that call.
function syncCoach() {
  const on = !!app.watchingCoach && app.mode !== "design";
  if (on === !dom.coachCard.hidden) return;
  dom.app.classList.toggle("is-coach", on);
  setHidden(dom.coachCard, !on);
  setHidden(dom.coachTitle, !on);
  setHidden(dom.picker, on);
  if (on) {
    setText(dom.coachTitle, `Coach: ${situations?.active()?.coach.callName || ""}`);
    dom.settings.scrollTop = 0;
  }
  inspector.syncRules();
}

function toDesign() {
  if (app.watchingCoach) {
    app.watchingCoach = false;
    app.coachSpec = null;
    app.coachLegality = null;
    board.specChanged();
  }
  const coached = !dom.coachCard.hidden;
  app.run = null;
  app.live = null;
  app.playing = false;
  if (coached) frameBoard(false, true);
  setMode("design");
  board.runChanged();
  redraw();
}

// Puts everyone back where the play has them. Running a play never changes it,
// so its routes, motion, blocks, reads and the defense are all as they were.
function reset() {
  situations?.onBeforeReset();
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

function rerunPlay() {
  if (app.gesture) return;
  if (app.watchingCoach && situations?.rerunCoach()) return;
  runPlay();
}

function startRunWith(spec, opts) {
  app.run = createSandboxPlay(spec, opts);
  app.live = createLiveRun(app.run);
  // Filled now, in case the play is held before its first frame.
  liveScene(app.live, scene);
  app.playing = false;
  pointer.endPath();
  app.vertex = null;
  app.pitch = null;
  lastFrame = 0;
  setMode("live");
  setText(dom.replayPlay, "Pause");
  dom.ticks.replaceChildren();
  setHidden(dom.reveal.parentNode, !!app.run.isRunPlay);
  dom.scrub.value = "0";
  setText(dom.time, "0.0s");
  board.runChanged();
  redraw();
}

function startRun() {
  if (app.watchingCoach) {
    app.watchingCoach = false;
    app.coachSpec = null;
    app.coachLegality = null;
    board.specChanged();
  }
  app.runSeed += 1;
  const sitOpts = situations?.runOptions();
  const opts = sitOpts || { ...defenseOptions(), noFlags: app.noFlags, seed: 1000 + app.runSeed, down: 1, togo: TOGO };
  startRunWith(app.spec, opts);
}

function finishRun() {
  app.live = null;
  setMode("replay");
  const last = app.run.tape.length - 1;
  dom.scrub.max = String(last);
  setPlaying(false);
  moveReplay(last);
  showTicks();
  showResult();
}

// Marks on the timeline for the snap, the throw and the catch.
function showTicks() {
  const { tape } = app.run;
  const last = Math.max(1, tape.length - 1);
  const marks = [["snap", (f) => f.phase !== "presnap"], ["throw", (f) => f.phase === "air"], ["catch", (f) => f.phase === "yac"]];
  dom.ticks.replaceChildren(...marks.map(([kind, is]) => [kind, tape.findIndex(is)]).filter(([, i]) => i > 0).map(([kind, i]) => {
    const tick = document.createElement("i");
    tick.className = `tick-${kind}`;
    tick.style.left = `${(i / last) * 100}%`;
    return tick;
  }));
}

const LEGEND = { deep: "Deep zone", under: "Short zone", man: "Man coverage", rush: "Pass rush", blitz: "Blitz" };

function showResult() {
  const { run } = app;
  const res = run.result || { kind: "incomplete", yards: 0, note: "Play ended." };
  const sitOutcome = situations?.onRunFinished(run, app.spec) || null;
  const words = resultWords(run, run.result);
  const head = sitOutcome?.head || words.head;
  const tone = sitOutcome ? sitOutcome.tone : words.tone;
  const detail = sitOutcome ? sitOutcome.filmLabel : words.detail;
  // The banner takes the edge of the board away from the ball.
  const low = screenY(board.vp, scene.ballY) < board.vp.H * 0.4;
  dom.banner.className = `result-banner ${tone}${words.big ? " is-big" : ""}${low ? " is-low" : ""}`;
  setHidden($("[data-rb-yards]"), !words.yards);
  setText($("[data-rb-num]"), words.yards);
  setText($("[data-rb-head]"), head);
  setText($("[data-rb-detail]"), detail);
  dom.hero.className = `film-hero ${tone}`;
  const yards = $("[data-film-yards]");
  setHidden(yards, !words.yards);
  setText(yards, words.yards);
  setText($("[data-film-head]"), head);
  setText($("[data-film-detail]"), words.detail);
  if (words.big) {
    board.burst(performance.now());
    redraw();
  }

  const lines = sitOutcome ? [["Situation", sitOutcome.filmLabel]] : [];
  lines.push(...filmLines(run, res));
  dom.film.replaceChildren(
    ...lines.map(([k, v]) => {
      const row = document.createElement("div");
      const strong = document.createElement("strong");
      strong.textContent = `${k}: `;
      row.append(strong, v);
      return row;
    })
  );
  const kinds = new Set(linkReveal(run).map((l) => l.kind));
  dom.legend.replaceChildren(...Object.keys(LEGEND).filter((k) => kinds.has(k)).map((k) => {
    const li = document.createElement("li");
    li.className = `key-${k}`;
    li.textContent = LEGEND[k];
    return li;
  }));
  setHidden(dom.legend, !app.showReveal || !kinds.size);
  setHidden(dom.reveal.parentNode, !kinds.size);
}

function moveReplay(position) {
  app.replayAt = Math.max(0, Math.min(app.run.tape.length - 1, position));
  replayScene(app.run, app.replayAt, scene);
  const at = String(Math.round(app.replayAt * 20) / 20);
  if (dom.scrub.value !== at) dom.scrub.value = at;
  setHidden(dom.banner, app.replayAt < app.run.tape.length - 1.5);
  setText(dom.time, `${app.run.tape[Math.floor(app.replayAt)].t.toFixed(1)}s`);
}

function setPlaying(on) {
  app.playing = on;
  setText(dom.replayPlay, on ? "Pause" : "Play");
}

function togglePlaying() {
  if (app.mode === "live") {
    app.held = !app.held;
    setText(dom.replayPlay, app.held ? "Play" : "Pause");
    lastFrame = 0;
    redraw();
    return;
  }
  if (app.mode !== "replay") return;
  if (!app.playing && app.replayAt >= app.run.tape.length - 1) moveReplay(0);
  setPlaying(!app.playing);
  redraw();
}

// Straight to the end of a play that is running.
function skipToEnd() {
  if (app.mode !== "live") return;
  safely(() => {
    advanceLive(app.live, 600, 1);
    liveScene(app.live, scene);
    finishRun();
  });
  redraw();
}

function stepReplay(frames) {
  if (app.mode === "live" && frames > 0) return skipToEnd();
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
    usedBoard();
    situations?.onPlayChanged();
    library.setBusy(false);
    inspector.syncPlay();
    syncHint();
    if (app.tool === "run") ballPanel.drawn();
  },
  release: () => library.setBusy(false),
  select,
  reset,
  say: (text) => plays.say(text),
  zoomed: syncZoom,
});
const inspector = wireInspector({ edit });
const ballPanel = wireBallPanel({ edit });
plays = wirePlays({ library, show: showPlay });
situations = createSituationsUi({
  board,
  plays,
  refresh,
  reset,
  library,
  startCoachRun: (coachSpec, opts) => {
    dom.reveal.checked = app.showReveal;
    frameBoard(false, true);
    safely(() => startRunWith(coachSpec, opts));
  },
  syncHint,
  syncReveal: () => {
    dom.reveal.checked = app.showReveal;
  },
  syncDefenseControls,
  redraw,
});

function syncDefenseControls() {
  dom.coverage.value = app.coverage;
  dom.defPersonnel.value = app.defPersonnel;
  dom.boxTilt.value = String(Math.round(app.runCred * 100));
  setText(dom.boxTiltVal, `${Math.round(app.runCred * 100)}%`);
  dom.shell.checked = app.showShell;
  for (const b of dom.rules) {
    const active = (b.dataset.rules === "none") === app.noFlags;
    b.classList.toggle("is-active", active);
    b.setAttribute("aria-pressed", String(active));
  }
  syncDefenseLabel();
}

// ---- the settings folded away beside Run Play ------------------------------------

const compact = window.matchMedia("(max-width: 1260px), (max-height: 520px)");

function syncDefenseLabel() {
  const name = app.situationId ? "Speed" : compact.matches ? `${COVERAGES[app.coverage]?.name || "Defense"}${app.noFlags ? " · No flags" : ""}` : "More defense";
  setText(dom.defLabel, name);
}

function setDefenseMenu(on) {
  dom.defPop.classList.toggle("is-open", on);
  dom.defOpen.setAttribute("aria-expanded", String(on));
}

// On small screens the speed sits with the other settings until a play runs,
// and then at the top of the panel, where the dock has no room for it.
function placeSpeed() {
  const side = compact.matches && app.mode !== "design";
  const home = side ? dom.speedSide : compact.matches ? dom.speedSlot : dom.speedHome;
  setHidden(dom.speedSide, !side);
  if (dom.speed.parentNode !== home) home.append(dom.speed);
  syncDefenseLabel();
}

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
const ownsKey = (el) => byKeyboard && el instanceof HTMLElement && el.matches("button, summary, input[type=checkbox]");

// The next man left or right of the one selected.
function pickNext(step) {
  const men = [...app.spec.players].sort((a, b) => a.align.dx - b.align.dx || b.align.dy - a.align.dy);
  const i = men.findIndex((p) => p.id === app.selectedId);
  app.selectedId = men[(i + step + men.length) % men.length].id;
  app.vertex = null;
  app.drawing = null;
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

function onKey(ev) {
  if (ev.key === "Tab") byKeyboard = true;
  if (dom.modal.open || situations?.isModalOpen() || (ev.key === "Escape" && plays.dismiss())) return;
  if (ev.key === "Escape" && dom.defPop.classList.contains("is-open")) {
    setDefenseMenu(false);
    dom.defOpen.focus();
    return;
  }
  // Keys pressed in an open menu stay in it.
  if (plays.menuOpen() || (ev.target instanceof HTMLElement && ev.target.closest(".def-more"))) return;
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
    } else if (ev.target instanceof HTMLInputElement || (ev.target !== dom.canvas && ownsKey(ev.target))) {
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
    frameBoard(true);
    select();
  } else if (design && app.pitch && ev.key === "Escape") {
    app.pitch = null;
    app.pen = null;
    select();
  } else if (design && app.tool !== "select" && ev.key === "Escape") {
    setTool("select");
  } else if (app.mode === "live" && ev.key === "Enter") {
    if (ownsKey(ev.target)) return;
    skipToEnd();
  } else if (design && (ev.key === "Delete" || ev.key === "Backspace")) {
    if (!inspector.removeDot()) return;
  } else if (design && TOOL_KEYS[ev.key]) {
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

for (const b of dom.tools) b.addEventListener("click", () => setTool(b.dataset.tool));
for (const b of dom.speeds) b.addEventListener("click", () => setSpeed(Number(b.dataset.speed)));
dom.mirror.addEventListener("click", () => {
  app.drawing = null;
  edit(() => {
    app.spec = mirrorPlay(app.spec);
  }, { renamed: false });
});
dom.shell.addEventListener("change", () => {
  app.showShell = dom.shell.checked;
  refreshShell();
});
dom.coverage.addEventListener("change", () => {
  app.coverage = dom.coverage.value;
  library.saveSetting("coverage", app.coverage);
  syncDefenseLabel();
  refreshShell();
});
dom.defPersonnel.addEventListener("change", () => {
  app.defPersonnel = dom.defPersonnel.value;
  library.saveSetting("defPersonnel", app.defPersonnel);
  refreshShell();
});
dom.boxTilt.addEventListener("input", () => {
  app.runCred = Number(dom.boxTilt.value) / 100;
  library.saveSetting("runCred", app.runCred);
  setText(dom.boxTiltVal, `${dom.boxTilt.value}%`);
  refreshShell();
});
for (const b of dom.rules) {
  b.addEventListener("click", () => {
    app.noFlags = b.dataset.rules === "none";
    library.saveSetting("noFlags", app.noFlags);
    syncDefenseControls();
    inspector.syncRules();
    ballPanel.sync();
    board.specChanged();
    redraw();
  });
}
dom.defOpen.addEventListener("click", () => setDefenseMenu(!dom.defPop.classList.contains("is-open")));
$("[data-def-close]").addEventListener("click", () => {
  setDefenseMenu(false);
  dom.defOpen.focus({ preventScroll: true });
});
document.addEventListener("pointerdown", (ev) => {
  if (!ev.target.closest?.("[data-def-pop], [data-def-open]")) setDefenseMenu(false);
});
compact.addEventListener?.("change", placeSpeed);
narrow.addEventListener?.("change", syncHint);
for (const b of dom.zooms) b.addEventListener("click", () => {
  if (board.zoom() > 1.01 || app.wide) {
    app.wide = false;
    frameBoard();
  } else if (coarse.matches) {
    const { dx } = selectedPlayer().align;
    board.zoomTo(1.8, app.ballX + dx, app.los + 2);
    syncZoom();
  } else {
    app.wide = true;
    frameBoard();
  }
  redraw();
});
$("[data-mirror-item]").addEventListener("click", () => dom.mirror.click());
dom.done.addEventListener("click", () => {
  if (pointer.isDrawing()) {
    pointer.endPath();
    frameBoard(true);
    select();
  } else setTool("select");
});
dom.carrier.addEventListener("change", () => {
  app.selectedId = dom.carrier.value;
  app.vertex = app.drawing = app.pen = null;
  select();
});
$("[data-draw-motion]").addEventListener("click", () => setTool("motion"));
$("[data-draw-run]").addEventListener("click", () => {
  const id = app.selectedId;
  setTool("run");
  app.selectedId = id;
  select();
});
$("[data-skip]").addEventListener("click", () => {
  dom.settings.scrollTop = 0;
  (app.watchingCoach ? $("[data-coach-back]") : $("[data-p-role]")).focus();
});
$("[data-run-play]").addEventListener("click", runPlay);
$("[data-rerun-play]").addEventListener("click", rerunPlay);
$("[data-reset-play]").addEventListener("click", reset);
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
  setHidden(dom.legend, !app.showReveal || !dom.legend.childElementCount);
  redraw();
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
  getSituation: () => situations.debugState(),
  enterSituation: (id) => situations.enterSituation(id),
  exitSituation: () => situations.exitSituation(),
  openSituations: () => situations.openPicker(),
  openCompare: () => situations.openCompare(),
  fieldToCanvasPoint: (dx, dy) => {
    const rect = dom.canvas.getBoundingClientRect();
    return { x: rect.left + screenX(board.vp, app.ballX + dx), y: rect.top + screenY(board.vp, app.los + dy) };
  },
};

plays.start();
const kept = (key) => library.setting(key);
if (Object.hasOwn(COVERAGES, kept("coverage"))) app.coverage = kept("coverage");
if (["auto", "base", "nickel", "dime"].includes(kept("defPersonnel"))) app.defPersonnel = kept("defPersonnel");
if (kept("runCred") >= 0.15 && kept("runCred") <= 0.85) app.runCred = kept("runCred");
app.noFlags = kept("noFlags") === true;
syncDefenseControls();
placeSpeed();
refresh();
setSpeed(SPEEDS.includes(library.setting("speed")) ? library.setting("speed") : app.speed);
setTool("select");
new ResizeObserver(fitBoard).observe(dom.stage);
fitBoard();
warmUp();
// Tokens drawn before the typeface arrived are drawn again in it.
if (document.fonts?.load) {
  Promise.all([document.fonts.load('700 14px "Barlow Condensed"'), document.fonts.load('800 14px "Barlow Condensed"')]).then(() => {
    board.fontsReady();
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
