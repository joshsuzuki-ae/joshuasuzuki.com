import { DT } from "../../qb/js/sim/engine.js";
import { KNOBS } from "../../qb/js/sim/knobs.js";
import { createRng } from "../../qb/js/sim/rng.js";
import { CENTER_X } from "../../qb/js/sim/field.js";
import { FORMATIONS, PERSONNEL, ALIGNMENT_SHELLS, CONCEPTS, formationsFor, motionIllegalReason, MOTION_WORD } from "../../qb/js/sim/offense.js";
import { ROUTES, ROUTE_DEPTH, ROUTE_BREAK_PAIR, routeDepthReason, routeBreakReason } from "../../qb/js/sim/routes.js";
import { RUN_TYPES } from "../../qb/js/sim/run-game.js";
import { PLAYBOOKS, formationWord } from "../../qb/js/sim/playbooks.js";
import { resolveTheme } from "../../qb/js/render/teams.js";
import { createAudio } from "../../qb/js/ui/audio.js";
import { createGameEvents, EV } from "../../qb/js/app/game-events.js";
import { wireSound } from "../../qb/js/app/sound-wiring.js";
import { clear } from "../../qb/js/ui/dom.js";
import { installFor, isRun, isDropback } from "./install.js";
import { normalizeCall, callTokens, glossary, playOf, formDefOf, playAllowed, motionWho, protectionIllegalReason, protectionCount, routesOut, tagOptions, MOTIONS, MOTION_ORDER, PROTECTIONS, PROTECTION_ORDER, TEMPOS, TEMPO_ORDER } from "./call.js";
import {
  SAVED_KEYS,
  SHELL_ORDER,
  RUN_ORDER,
  ACTION_ORDER,
  ACTIONS,
  ENGINE_CONCEPTS,
  FRONT_CONCEPTS,
  FRONT_ORDER,
  BACK_CONCEPTS,
  BACK_ORDER,
  BACK_JOBS,
  ROUTE_GROUPS,
  isCustomCall,
  createCustomCall,
  syncCustomToForm,
  resolveAlignmentSwitch,
  applyConceptTemplate,
  applyHalfFieldTemplate,
  applyRunTemplate,
  applyActionChange,
  setCustomRoute,
  stepRouteDepth,
  flipRouteBreak,
  moveReadOrder,
  setHotRole,
  backSideIllegalReason,
  actionIllegalReason,
  conceptIllegalReason,
  backPairIllegalReason,
  routeIllegalReason,
  customMotionIllegalReason,
  customProtectionIllegalReason,
  validateCustomCall,
  customFormDef,
  effectiveCustomPlan,
  customCallSignature,
  autoCallName,
  serializeSavedCall,
  hydrateSavedCall,
} from "./custom.js";
import { createPlay, buildSnap, createGrader, isSuccess, gainOf, separateRunFilm } from "./snap.js";
import { createCoordinator, callDefense, recordPlay, matchPersonnel, expectRun, personnelName, situationAnswerLabel, situationAnswerNote, selfScout } from "./defense-ai.js";
import { createRunFilm } from "../../qb/js/sim/run-film.js";
import { createTeam, lineupFor, slotsOf, cycleSlot, spendEnergy, restAll } from "./roster.js";
import { createGame, nextScenario, newDrive, situationOf, runoff, callTimeout, applyPlay, MAX_FG_DIST, fieldGoal, kickFieldGoal, punt, finishDrive, todayKey, downText, spotText, clockText } from "./drive.js";
import { SECTIONS, sectionFor, quickCalls } from "./sheet.js";
import { explain, pendingExplain } from "./feedback.js";
import { createPreSnap } from "./presnap.js";
import { createPicture, shouldSettleTackle } from "./picture.js";
import { renderBug, renderSheet, renderBuilder, patchBuilderRoutes, renderScout, renderResult, pickCard, helpCard, driveCard, driveEndCard, gameEndCard, menuCard, OPTION_KEYS } from "./panels.js";
import {
  getSituation,
  shortSituationTitle,
  createHcSituation,
  activeSeries,
  snapSituationOf,
  hcSituationActions,
  executeTimeout,
  executeSpike,
  executeKneel,
  executeKick,
  applySituationPlay,
  choosePatTry,
  beginTwoPtTry,
  resolveTwoPtSnap,
  advanceSituationPossession,
  situationVerdict,
} from "./situations.js";
import {
  NEED_LABEL,
  renderSituationBug,
  situationPickerCard,
  situationIntroCard,
  tryChoiceCard,
  kickoffChoiceCard,
  betweenPossessionsCard,
  situationEndCard,
} from "./situations-ui.js";

const $ = (sel) => document.querySelector(sel);
const els = { stage: $("[data-stage]"), canvas: $("[data-canvas]"), bug: $("[data-bug]"), radio: $("[data-radio]"), radioSrc: $("[data-radio-src]"), radioText: $("[data-radio-text]"), toast: $("[data-toast]"), twoMin: $("[data-2mw]"), skip: $("[data-skip]"), scout: $("[data-scout]"), sheet: $("[data-sheet]"), result: $("[data-result]"), overlay: $("[data-overlay]"), where: $("[data-where]"), sound: $("[data-sound]"), view: $("[data-view]"), chalkboard: $("[data-chalkboard]"), situations: $("[data-situations]") };

function setTwoMinBanner(on) {
  if (els.twoMin) els.twoMin.hidden = !on;
}

const STORE = "hc1:v1";
const SAVED_STORE = "hc1:saved:v1";
const GAME_STORE = "hc1:game:v1";
const COLS = ["personnel", "formation", "motion", "protection", "play", "tag"];
const QUICK_KEYS = ["q", "w", "e", "r", "t"];
const SAVED_LOW = SAVED_KEYS.map((k) => k.toLowerCase());
const TYPE_TAG = { run: "run", pa: "play-action", quick: "quick", dropback: "dropback", screen: "screen", rpo: "RPO", trick: "trick" };
const SHORT_RUN = { insideZone: "IZ", wideZone: "WZ", duo: "Duo", power: "Pwr", counter: "Ctr", draw: "Drw" };
const QB_LABELS = { center: "Center", pistol: "Pistol", gun: "Shotgun" };
const NOT_A_ROUTE = new Set(["block", "mesh", "stalk"]);

function loadPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE));
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}
const prefs = loadPrefs();
function savePrefs() {
  try {
    localStorage.setItem(STORE, JSON.stringify(prefs));
  } catch {
    /* private mode */
  }
}

function loadSavedCalls() {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVED_STORE));
    if (Array.isArray(raw)) return SAVED_KEYS.map((_, i) => (raw[i] && raw[i].custom ? raw[i] : null));
  } catch {
    /* private mode */
  }
  return SAVED_KEYS.map(() => null);
}
function persistSavedCalls() {
  try {
    localStorage.setItem(SAVED_STORE, JSON.stringify(app.saved));
  } catch {
    /* private mode */
  }
}

const audio = createAudio();
// What is heard comes from the game's events, as in QB1.
const events = createGameEvents();
wireSound(events, audio);
const pic = createPicture({ stage: els.stage, canvas: els.canvas, overlay: els.overlay, bug: els.bug, sheet: els.sheet, scout: els.scout, prefs, savePrefs });
let lastSheetH = -1;
function syncSheetVar() {
  const sh = Math.round(els.sheet.offsetHeight || 0);
  if (sh !== lastSheetH) {
    lastSheetH = sh;
    els.stage.style.setProperty("--sheet-h", `${sh}px`);
  }
}
if (typeof ResizeObserver !== "undefined") {
  new ResizeObserver(syncSheetVar).observe(els.sheet);
  new ResizeObserver(syncSheetVar).observe(els.stage);
}
const app = {
  phase: "boot", // boot | sheet | radio | play | film | result | overlay
  mode: "sheet", // sheet | build
  chalkboard: false, // no-clock chalkboard mode (clock stopped / before game / between drives / timeout)
  sheetDirty: false,
  buildFocusCol: 2, // 0: align | 1: design | 2: routes | 3: motion/prot
  buildFocusRow: 0,
  designTab: "concept", // concept | pair | run
  saved: loadSavedCalls(),
  activeSavedSlot: -1,
  editingSlot: -1,
  pickSaveSlot: false,
  lastDraft: null,
  sheetCall: null,
  customCall: null,
  cam: pic.cam,
  get W() {
    return pic.W;
  },
  get H() {
    return pic.H;
  },
  game: null,
  sit: null,
  drive: null,
  dc: null,
  team: null,
  install: null,
  theme: null,
  call: null,
  lastCall: null,
  focus: 4,
  subs: null,
  confirmTimeoutUntil: 0,
  confirmRunoffUntil: 0,
  confirmRunoffAction: null,
  enterGuardUntil: 0,
  called: 0,
  section: "normal",
  quick: [],
  preview: null,
  play: null,
  grader: null,
  film: null,
  pre: null,
  fb: null,
  seen: [],
  stats: { plays: 0, runs: 0, wins: 0, grades: [] },
  onEnter: null,
  onChalkKey: null,
  onTryKey: null,
  onOnsideKey: null,
  onCancelPick: null,
  escCloses: true,
  evIdx: 0,
  hutSaid: false,
  pendingGrade: null,
  rerun: 0,
  sitRerun: 0,
};

// ---------------------------------------------------------------- game flow

function bookId() {
  return PLAYBOOKS[prefs.playbook] ? prefs.playbook : null;
}

function saveGameProgress() {
  if (app.sit || !app.game || !app.drive || app.game.over || app.drive.over) return;
  try {
    const { dice: _gd, ...gameData } = app.game;
    const snap = {
      v: 1,
      bookId: app.game.bookId,
      day: todayKey(),
      rerun: app.rerun,
      game: gameData,
      drive: app.drive,
      dc: { log: app.dc.log, heat: app.dc.heat, lastPersonnel: app.dc.lastPersonnel },
      team: app.team,
      seen: app.seen,
      stats: app.stats,
      called: app.called,
      seed: app.seed,
      lastCall: app.lastCall,
      sheetCall: app.sheetCall,
      customCall: app.customCall,
      mode: app.mode,
    };
    localStorage.setItem(GAME_STORE, JSON.stringify(snap));
  } catch {}
}

function clearGameProgress() {
  try {
    localStorage.removeItem(GAME_STORE);
  } catch {}
}

function restoreGameProgress(book) {
  try {
    const raw = JSON.parse(localStorage.getItem(GAME_STORE));
    if (!raw || raw.v !== 1 || raw.bookId !== book || raw.day !== todayKey() || !raw.game || raw.game.over || !raw.drive || raw.drive.over) return false;
    app.rerun = raw.rerun || 0;
    app.install = installFor(book);
    app.game = { ...raw.game, dice: createRng(`${raw.game.seedKey}:g:${raw.seed || 0}`) };
    const dcBase = createCoordinator(createRng(`${raw.game.seedKey}:dc:${raw.seed || 0}`));
    app.dc = { ...dcBase, log: Array.isArray(raw.dc?.log) ? raw.dc.log : [], heat: raw.dc?.heat || dcBase.heat, lastPersonnel: raw.dc?.lastPersonnel ?? null };
    app.team = raw.team && raw.team.energy ? raw.team : createTeam();
    app.drive = raw.drive;
    app.theme = resolveTheme({ playbook: book, seedKey: app.game.seedKey });
    pic.prepareTheme(app.theme);
    const colors = PLAYBOOKS[book].colors;
    document.documentElement.style.setProperty("--pb1", colors.primary);
    document.documentElement.style.setProperty("--pb2", colors.secondary);
    app.seen = Array.isArray(raw.seen) ? raw.seen : [];
    app.stats = raw.stats && typeof raw.stats === "object" ? raw.stats : { plays: 0, runs: 0, wins: 0, grades: [] };
    app.called = raw.called || 0;
    app.seed = raw.seed || 0;
    app.lastCall = raw.lastCall || null;
    app.play = null;
    app.film = null;
    app.pendingGrade = null;
    app.chalkboard = false;
    app.pickSaveSlot = false;
    app.lastDraft = null;
    app.mode = raw.mode === "build" && raw.customCall && isCustomCall(raw.customCall) ? "build" : "sheet";
    app.phase = "sheet";
    app.editingSlot = -1;
    app.section = sectionFor(app.drive, app.called);
    app.quick = quickCalls(app.install, app.section, sit());
    app.sheetCall = raw.sheetCall ? normalizeCall(raw.sheetCall) : app.quick[0].call;
    app.customCall = raw.customCall && isCustomCall(raw.customCall) ? syncCustomToForm(raw.customCall) : null;
    app.call = app.mode === "build" && app.customCall ? app.customCall : app.sheetCall;
    app.designTab = app.mode === "build" && app.call.custom ? (app.call.custom.action === "run" ? "run" : app.call.custom.mode === "pair" ? "pair" : "concept") : "concept";
    app.sheetDirty = app.mode !== "build";
    app.focus = 4;
    app.subs = null;
    app.confirmTimeoutUntil = 0;
    app.confirmRunoffUntil = 0;
    els.result.hidden = true;
    els.stage.classList.remove("has-result");
    radioCaption.hide();
    els.skip.hidden = true;
    els.stage.classList.remove("live");
    refreshSheet();
    audio.setSituation({ down: app.drive.down, togo: app.drive.togo, offenseHome: true, phase: "huddle", noise: 0.4 });
    if (app.stats.plays > 0 || app.game.index > 0) {
      toast(`Resumed Drive ${Math.min(app.game.total, app.game.index + 1)} (${downText(app.drive)}, Q${app.drive.quarter} ${clockText(app.drive.clock)}).`);
    }
    return true;
  } catch {
    return false;
  }
}

function renderBugNow(ours = true) {
  if (app.sit) renderSituationBug(els.bug, app.sit);
  else if (app.drive && app.theme) renderBug(els.bug, app.theme, app.drive, ours);
}

function startGame() {
  clearGameProgress();
  app.sit = null;
  const book = bookId();
  const key = app.rerun ? `${todayKey()}#${app.rerun}` : todayKey();
  app.install = installFor(book);
  app.game = createGame(key, book);
  app.dc = createCoordinator(createRng(`${app.game.seedKey}:dc`));
  app.team = createTeam();
  app.theme = resolveTheme({ playbook: book, seedKey: app.game.seedKey });
  pic.prepareTheme(app.theme);
  const colors = PLAYBOOKS[book].colors;
  document.documentElement.style.setProperty("--pb1", colors.primary);
  document.documentElement.style.setProperty("--pb2", colors.secondary);
  app.seen = [];
  app.stats = { plays: 0, runs: 0, wins: 0, grades: [] };
  app.lastCall = null;
  app.play = null;
  app.pendingGrade = null;
  app.seed = 0;
  app.customCall = null;
  app.lastDraft = null;
  app.pickSaveSlot = false;
  app.mode = "sheet";
  app.chalkboard = false;
  setTwoMinBanner(false);
  nextDrive();
}

function startSituationMode(situationOrId, { rerun = 0, skipIntro = false } = {}) {
  let book = bookId();
  if (!book) {
    book = "shanahan";
    prefs.playbook = book;
    savePrefs();
  }
  const hcSit = createHcSituation(situationOrId, book, { rerun });
  if (!hcSit) return toast("Situation not found.");
  app.sit = hcSit;
  app.sitRerun = rerun;
  app.game = null;
  app.install = installFor(book);
  app.drive = activeSeries(hcSit);
  app.dc = createCoordinator(createRng(`${hcSit.seedKey}:dc`));
  app.team = createTeam();
  app.theme = hcSit.theme;
  pic.prepareTheme(app.theme);
  const colors = PLAYBOOKS[book].colors;
  document.documentElement.style.setProperty("--pb1", colors.primary);
  document.documentElement.style.setProperty("--pb2", colors.secondary);
  app.seen = [];
  app.stats = { plays: 0, runs: 0, wins: 0, grades: [] };
  app.called = 0;
  app.lastCall = null;
  app.play = null;
  app.film = null;
  app.pendingGrade = null;
  app.seed = 0;
  app.customCall = null;
  app.lastDraft = null;
  app.pickSaveSlot = false;
  app.mode = "sheet";
  app.chalkboard = false;
  setTwoMinBanner(false);
  openSheet(true);
  if (skipIntro) {
    closeOverlay();
  } else {
    const canChalk = !app.drive.running && !app.drive.over;
    const goChalk = canChalk
      ? () => {
          closeOverlay();
          enterChalkboard();
        }
      : null;
    showOverlay(
      situationIntroCard(hcSit, app.install.book.displayName, {
        onGo: closeOverlay,
        onChalkboard: goChalk,
        onPickAnother: () => openSituationsPicker(() => startSituationMode(hcSit.id, { rerun })),
      }),
      closeOverlay,
      goChalk
    );
  }
  const d = app.drive;
  audio.setSituation({
    down: d.down,
    togo: d.togo,
    offenseHome: !hcSit.road,
    phase: "huddle",
    noise: hcSit.road && !hcSit.neutralSite ? 0.7 : 0.4,
  });
}

function openSituationsPicker(onCancel = null) {
  const active = !!(app.game || app.sit);
  const back =
    onCancel ||
    (active
      ? () => closeOverlay()
      : () => pickBook());
  const backLabel = active && !onCancel ? "Back to the game" : "Back";
  app.picking = false;
  app.onCancelPick = back;
  showOverlay(
    situationPickerCard({
      currentId: app.sit ? app.sit.id : null,
      onPick(sit) {
        closeOverlay();
        startSituationMode(sit, { rerun: 0 });
      },
      onBack: back,
      backLabel,
    }),
    null,
    null,
    { escCloses: true }
  );
}

function nextDrive(openInChalkboard = false) {
  setTwoMinBanner(false);
  const sc = nextScenario(app.game);
  app.drive = newDrive(sc);
  app.called = 0;
  app.lastCall = null;
  app.play = null;
  app.film = null;
  if (app.game.index > 0) restAll(app.team);
  openSheet(true);
  saveGameProgress();
  if (openInChalkboard) {
    closeOverlay();
    enterChalkboard();
  } else {
    const startChalk = () => {
      closeOverlay();
      enterChalkboard();
    };
    showOverlay(driveCard(app.game, sc, app.install.book.displayName, closeOverlay, startChalk), closeOverlay, startChalk);
  }
  audio.setSituation({ down: 1, togo: 10, offenseHome: true, phase: "huddle", noise: 0.4 });
}

function sit() {
  return app.sit ? snapSituationOf(app.sit) : situationOf(app.drive);
}

function hurryLocked() {
  if (app.sit && app.sit.pendingTwoPt) return null;
  return app.call && app.call.tempo === "hurry" && app.lastCall ? app.lastCall.personnel : null;
}

function canChalkboard() {
  return !!app.drive && !app.drive.running && !app.drive.over && !app.drive.pendingTry && !(app.sit && app.sit.pendingTwoPt);
}

function syncChalkboardBtn() {
  if (!els.chalkboard) return;
  const ok = canChalkboard() && (app.phase === "sheet" || !els.overlay.hidden);
  els.chalkboard.disabled = !app.chalkboard && !ok;
  els.chalkboard.classList.toggle("on", app.chalkboard);
  els.chalkboard.title = app.chalkboard
    ? "Back to the huddle (D)"
    : ok
      ? "Draw up and save calls with no clock running (D)"
      : app.sit && app.sit.pendingTwoPt
        ? "Not available during a 2-point try — press B to draw up your 2-pt call"
        : "Clock is running — call a timeout (O) to pause the clock, or press B to draw up in the huddle";
}

// Open the play sheet for this down, on the section for the situation.
function openSheet(first = false) {
  const d = app.drive;
  app.phase = "sheet";
  app.chalkboard = false;
  app.editingSlot = -1;
  app.section = app.sit && app.sit.pendingTwoPt ? "goalLine" : sectionFor(d, app.called, app.sit ? sit() : null);
  app.quick = quickCalls(app.install, app.section, sit());
  // Start from the section's first call; in the hurry-up, keep personnel, formation, and hurry tempo.
  const base = app.quick[0].call;
  const carryHurry = !first && app.lastCall && app.lastCall.tempo === "hurry";
  app.sheetCall = normalizeCall(carryHurry ? { ...base, personnel: app.lastCall.personnel, formation: app.lastCall.formation, tempo: "hurry" } : base);
  if (app.mode === "build") {
    const tempo = first ? base.tempo : app.lastCall ? app.lastCall.tempo : base.tempo;
    const lock = tempo === "hurry" && app.lastCall ? app.lastCall.personnel : null;
    if (first || !app.customCall || (lock && app.customCall.personnel !== lock)) {
      app.customCall = createCustomCall(app.install.id, app.sheetCall, playOf(app.sheetCall));
      app.customCall.tempo = tempo;
    } else {
      app.customCall = { ...app.customCall, tempo };
    }
    app.call = app.customCall;
    app.sheetDirty = false;
  } else {
    app.call = app.sheetCall;
    app.sheetDirty = true;
  }
  app.focus = 4;
  app.subs = null;
  app.pickSaveSlot = false;
  app.confirmTimeoutUntil = 0;
  app.confirmRunoffUntil = 0;
  app.play = null;
  app.film = null;
  els.result.hidden = true;
  els.stage.classList.remove("has-result");
  radioCaption.hide();
  els.skip.hidden = true;
  els.stage.classList.remove("live");
  refreshSheet();
}

function enterBuild(fromCall = null) {
  app.pickSaveSlot = false;
  if (fromCall && isCustomCall(fromCall)) {
    app.customCall = syncCustomToForm(fromCall);
  } else if (!app.customCall || app.sheetDirty || app.mode === "sheet" || (fromCall && !isCustomCall(fromCall))) {
    const src = fromCall || app.sheetCall || app.call;
    app.customCall = createCustomCall(app.install.id, src, playOf(src));
  } else {
    // Keep current tempo synced
    app.customCall = { ...app.customCall, tempo: app.call ? app.call.tempo : "normal" };
  }
  const lock = hurryLocked();
  if (lock && app.customCall.personnel !== lock) {
    app.customCall = createCustomCall(app.install.id, app.sheetCall, playOf(app.sheetCall));
    app.customCall.tempo = app.call.tempo;
  }
  app.sheetDirty = false;
  app.mode = "build";
  app.call = app.customCall;
  app.designTab = app.call.custom.action === "run" ? "run" : app.call.custom.mode === "pair" ? "pair" : "concept";
  app.subs = null;
  refreshSheet();
}

function enterSheet() {
  if (app.mode === "build" && app.customCall && isCustomCall(app.customCall)) app.lastDraft = app.customCall;
  app.chalkboard = false;
  app.pickSaveSlot = false;
  app.mode = "sheet";
  app.editingSlot = -1;
  app.activeSavedSlot = -1;
  app.call = app.sheetCall || app.quick[0].call;
  app.sheetDirty = true;
  app.subs = null;
  refreshSheet();
}

function enterChalkboard() {
  if (!canChalkboard()) {
    if (app.sit && app.sit.pendingTwoPt) {
      toast("Chalkboard isn't available during a 2-point try — press B to draw up your 2-pt call.");
    } else {
      toast("Clock is running — press O for a timeout to pause it, or B to draw up in the huddle.");
    }
    return;
  }
  app.chalkboard = true;
  if (!app.customCall || app.sheetDirty) {
    const src = app.sheetCall || app.call;
    app.customCall = createCustomCall(app.install.id, src, playOf(src));
    app.sheetDirty = false;
  }
  app.mode = "build";
  app.call = app.customCall;
  app.designTab = app.call.custom.action === "run" ? "run" : app.call.custom.mode === "pair" ? "pair" : "concept";
  app.subs = null;
  refreshSheet();
}

function exitChalkboard() {
  if (!app.chalkboard) return;
  app.chalkboard = false;
  app.editingSlot = -1;
  app.call = app.customCall || app.sheetCall;
  app.mode = isCustomCall(app.call) ? "build" : "sheet";
  refreshSheet();
}

// ---------------------------------------------------------------- Sheet mutations (zero silent changes!)

function setCall(patch) {
  if (app.mode === "build") return;
  let next = { ...app.call, ...patch };
  const lock = next.tempo === "hurry" && app.lastCall ? app.lastCall.personnel : null;
  if (lock && next.personnel !== lock) return;
  // Changing formation: never silently change play if illegal; block instead.
  if (patch.formation && !patch.play) {
    const curPlay = app.install.playById[next.play];
    if (playAllowed(curPlay, patch.formation)) return;
  }
  // Changing play: never silently change formation if illegal; block instead.
  if (patch.play && !patch.formation) {
    const play = app.install.playById[patch.play];
    if (!play || playAllowed(play, next.formation)) return;
    if (isRun(play) !== isRun(playOf(app.call))) next.tag = isRun(play) ? "strong" : "none";
  }
  // A new grouping keeps the play if one of its formations can run it.
  if (patch.personnel && patch.personnel !== app.call.personnel) {
    const play = app.install.playById[next.play];
    const forms = formationsFor(next.personnel);
    const legalForm = forms.find((f) => play.formations.includes(f) && !playAllowed(play, f)) || forms.find((f) => !playAllowed(play, f));
    if (!legalForm) return;
    next.formation = legalForm;
  }
  if (patch.motion && motionIllegalReason(next.formation, patch.motion)) return;
  if (patch.protection && protectionIllegalReason(next, patch.protection)) return;
  app.sheetCall = normalizeCall(next);
  app.call = app.sheetCall;
  app.sheetDirty = true;
  app.pickSaveSlot = false;
  app.confirmRunoffUntil = 0;
  app.activeSavedSlot = -1;
  saveGameProgress();
  refreshSheet();
}

// ---------------------------------------------------------------- Builder mutations (strict legality, never silent)

function setCustom(next) {
  app.customCall = next;
  app.call = next;
  app.sheetDirty = false;
  app.pickSaveSlot = false;
  app.confirmRunoffUntil = 0;
  app.activeSavedSlot = matchSavedSlot(next);
  saveGameProgress();
  refreshSheet();
}

function setCustomRouteFast(next) {
  const prevMode = app.call && app.call.custom ? app.call.custom.mode : null;
  app.customCall = next;
  app.call = next;
  app.sheetDirty = false;
  app.pickSaveSlot = false;
  app.activeSavedSlot = matchSavedSlot(next);
  refreshPreview();
  const valid = validateCustomCall(next);
  const rows = buildRouteRows(next, false);
  const patched = patchBuilderRoutes(
    els.sheet,
    {
      tokens: callTokens(next),
      invalid: valid.ok ? null : valid.errors[0],
      hint: currentHint(),
      action: next.custom.action,
      routesOut: routesOut(next),
      rows,
      focusCol: app.buildFocusCol,
      focusRow: Math.min(app.buildFocusRow, Math.max(0, rows.length - 1)),
      subs: !!app.subs,
      activeSavedSlot: app.activeSavedSlot,
      clearedDesignOn: prevMode !== next.custom.mode && next.custom.mode === "custom",
    },
    buildHandlers
  );
  if (!patched) refreshSheet();
}

function matchSavedSlot(call) {
  if (!isCustomCall(call)) return -1;
  const sig = customCallSignature(call);
  return app.saved.findIndex((entry) => {
    if (!entry) return false;
    const h = hydrateSavedCall(entry, app.install.id, call.tempo);
    return h && customCallSignature(h) === sig && h.personnel === call.personnel && h.dir === call.dir && h.motion === call.motion && h.protection === call.protection;
  });
}

function saveToSlot(idx) {
  if (!isCustomCall(app.call)) return;
  const v = validateCustomCall(app.call);
  if (!v.ok) return toast(v.errors[0]);
  const existing = app.saved[idx];
  const entry = serializeSavedCall(app.call, app.call.custom.name || (existing && existing.name && app.activeSavedSlot === idx ? existing.name : ""));
  app.saved[idx] = entry;
  app.customCall = { ...app.call, custom: { ...app.call.custom, id: entry.id, name: entry.name } };
  app.call = app.customCall;
  app.activeSavedSlot = idx;
  app.pickSaveSlot = false;
  persistSavedCalls();
  toast(`Saved "${entry.name}" to key ${SAVED_KEYS[idx]}.`);
  refreshSheet();
}

function saveCurrentCustom() {
  if (!isCustomCall(app.call)) return;
  const v = validateCustomCall(app.call);
  if (!v.ok) return toast(v.errors[0]);
  if (app.activeSavedSlot >= 0) return saveToSlot(app.activeSavedSlot);
  const open = app.saved.findIndex((x) => !x);
  if (open >= 0) return saveToSlot(open);
  // All 5 slots are full: let the coach choose which slot to replace instead of silently erasing Z.
  app.pickSaveSlot = true;
  toast("All 5 slots (Z–H) are full — press Z/X/A/G/H or click a slot to replace it (Esc to cancel).");
  refreshSheet();
}

function recallSavedSlot(idx) {
  const entry = app.saved[idx];
  if (!entry) return;
  const lock = hurryLocked();
  if (lock && entry.personnel !== lock) {
    toast(`Hurry-up locks ${lock} personnel — press C to huddle or pick a ${lock} call.`);
    return;
  }
  const hydrated = hydrateSavedCall(entry, app.install.id, app.call ? app.call.tempo : "normal");
  if (!hydrated) return toast("That saved call isn't legal anymore.");
  app.customCall = hydrated;
  app.call = hydrated;
  app.mode = "build";
  app.activeSavedSlot = idx;
  app.designTab = hydrated.custom.action === "run" ? "run" : hydrated.custom.mode === "pair" ? "pair" : "concept";
  app.subs = null;
  toast(`Loaded ${SAVED_KEYS[idx]}: ${entry.name}`);
  refreshSheet();
}

function lineup() {
  return lineupFor(app.team, formDefOf(app.call));
}

function refreshPreview() {
  const call = app.call;
  const s = sit();
  const personnel = matchPersonnel(app.dc, s, call.personnel, { hurry: !!hurryLocked() });
  const goal = app.sit && app.sit.situation ? app.sit.situation.goal : null;
  const state = buildSnap({ call, defense: { coverage: "cover3", personnel, pRun: 0.5, mods: {}, why: [], paBite: 0.5 }, sit: s, series: app.drive, goal, seed: 7, team: app.team, lineup: lineup() });
  // The diagram shows the offense only: the defense hasn't lined up yet.
  app.preview = { ...state, defense: [], ball: { state: "sheet" } };
}

function shortReason(why) {
  if (!why) return null;
  return why
    .replace("Needs a back in the backfield", "Needs a back")
    .replace("I-form needs 21 personnel", "21 only")
    .replace("I-form needs Under Center", "Center only")
    .replace("Split backs need 21 personnel", "21 only")
    .replace("Empty requires Shotgun", "Shotgun only")
    .replace("10 has no TE or FB to flex", "No TE/FB")
    .replace("Use Trey, Wing or Bunch for 13", "Use Trey/Wing")
    .replace("Trey needs a tight end", "Needs TE")
    .replace("Wing needs a tight end", "Needs TE")
    .replace("Nub needs a tight end", "Needs TE")
    .replace("Back side is Shotgun only", "Shotgun only")
    .replace("No back in Empty", "No back")
    .replace("Needs 2 backside receivers", "Needs 2 back")
    .replace("Needs a tight end", "Needs TE")
    .replace("Orbit needs Gun or Pistol", "Gun/Pistol")
    .replace("No back or inline TE left to keep in", "No extra blocker")
    .replace("RB isn't on checkdown", "Not checkdown")
    .replace("RPO uses run blocking", "Run blocking")
    .replace("Screen releases the line", "Line releases")
    .replace("Hurry-up locks personnel", "Hurry-up locked");
}

function columnOptions(col) {
  const call = app.call;
  const inst = app.install;
  const play = playOf(call);
  const s = sit();
  switch (col) {
    case "personnel": {
      const lock = hurryLocked();
      return inst.groups.map((g) => {
        const disabled = !!lock && g !== lock;
        return { id: g, text: `${g} personnel`, x: matchPersonnel(app.dc, s, g, { hurry: !!lock }), blurb: PERSONNEL[g].blurb, on: call.personnel === g, disabled, why: disabled ? "Hurry-up locked" : null };
      });
    }
    case "formation":
      return formationsFor(call.personnel).map((f) => {
        const why = playAllowed(play, f);
        return { id: f, text: formationWord(inst.id, f), x: FORMATIONS[f].qb === "gun" ? "gun" : "under", on: call.formation === f, disabled: !!why, why: why ? "Play needs back" : null };
      });
    case "motion":
      return MOTION_ORDER.map((mo) => {
        const built = !!play.motion && call.motion === play.motion;
        const mErr = mo === "none" ? null : motionIllegalReason(call.formation, mo);
        const who = !mErr ? motionWho({ ...call, motion: mo }) : null;
        const disabled = !!mErr || (built && mo !== play.motion);
        const why = built && mo !== play.motion ? "Built into play" : shortReason(mErr);
        return { id: mo, text: mo === "none" ? "None" : who ? `${who.label} ${MOTION_WORD[mo]}` : MOTION_WORD[mo], blurb: built && mo === play.motion ? `Built into ${play.name}. ${MOTIONS[mo].blurb}` : MOTIONS[mo].blurb, on: call.motion === mo, disabled, why };
      });
    case "protection":
      if (!isDropback(play)) return [{ id: call.protection, text: isRun(play) ? "Run blocking" : "Built into the play", on: true, disabled: true }];
      return PROTECTION_ORDER.map((p) => {
        const why = protectionIllegalReason(call, p);
        return { id: p, text: PROTECTIONS[p].name, x: `${protectionCount({ ...call, protection: p })}-man`, blurb: PROTECTIONS[p].blurb, on: call.protection === p, disabled: !!why, why: shortReason(why) };
      });
    case "play":
      return inst.plays.map((p) => {
        const why = playAllowed(p, call.formation);
        return { id: p.id, text: p.name, kind: p.type, blurb: why || TYPE_TAG[p.type], on: call.play === p.id, disabled: !!why, why: shortReason(why) };
      });
    default:
      return tagOptions(call).map((t) => ({ id: t.id, text: t.text, blurb: t.blurb, on: call.tag === t.id }));
  }
}

const COL_TITLE = { personnel: "Personnel", formation: "Formation", motion: "Motion", protection: "Protection", play: "Play", tag: "Tag" };

function sameCall(a, b) {
  if (isCustomCall(a) || isCustomCall(b)) return false;
  return COLS.every((k) => a[k] === b[k]) && a.tempo === b.tempo;
}

function savedModel() {
  const lock = hurryLocked();
  return SAVED_KEYS.map((key, idx) => {
    const entry = app.saved[idx];
    const why = entry && lock && entry.personnel !== lock ? `${lock} only (hurry)` : null;
    return { key, idx, entry, on: app.activeSavedSlot === idx && isCustomCall(app.call), why };
  });
}

function depthShortReason(why) {
  if (!why) return "Fixed";
  if (/Vertical/i.test(why)) return "Vertical";
  if (/Mesh/i.test(why)) return "Mesh rub";
  if (/Blocking/i.test(why)) return "Block";
  return "Fixed";
}

function breakShortReason(why) {
  if (!why) return "Fixed";
  if (/Vertical/i.test(why)) return "No flip";
  if (/Blocking/i.test(why)) return "Block";
  if (/Mesh/i.test(why)) return "Fixed";
  return "Stem only";
}

function buildRouteRows(call, includeGroups = true) {
  const c = call.custom;
  const formDef = customFormDef(call);
  const eff = effectiveCustomPlan(call);
  return formDef.skill.map((sk) => {
    const rk = eff.routes[sk.role] || "block";
    const protLock = eff.lockedBy[sk.role] || null;
    const mod = (c.routeMods && c.routeMods[sk.role]) || null;
    const readIdx = eff.reads.indexOf(sk.role);
    const readNum = readIdx >= 0 ? readIdx + 1 : 0;
    const isBack = sk.pos === "RB" || sk.pos === "FB";
    const dWhy = c.action === "run"
      ? "Run blocking"
      : protLock === "max"
        ? "Stays in under Max protect"
        : protLock === "scat"
          ? "Scat releases RB on a swing"
          : protLock === "check"
            ? "Check-release outlet under slide protection"
            : routeDepthReason(rk);
    const dSpec = ROUTE_DEPTH[rk];
    const depth = dSpec ? (mod && Number.isFinite(mod.depth) ? mod.depth : dSpec.base) : null;
    const bWhy = c.action === "run"
      ? "Run blocking"
      : protLock === "max"
        ? "Stays in under Max protect"
        : routeBreakReason(rk, isBack);
    let breakLabel = "—";
    let breakTip = "";
    let breakMod = false;
    if (!bWhy) {
      if (isBack) {
        const effSide = mod && (mod.side === -1 || mod.side === 1) ? mod.side : (sk.side ?? 1) * call.dir;
        breakLabel = effSide > 0 ? "Right ⇄" : "Left ⇄";
        breakMod = !!(mod && (mod.side === -1 || mod.side === 1));
        breakTip = "Flip back release side (Left / Right) — priced by coverage";
      } else {
        const pair = ROUTE_BREAK_PAIR[rk];
        const opp = pair && ROUTES[pair.opposite] ? ROUTES[pair.opposite].name : "other side";
        breakLabel = pair.dir === "in" ? "In ⇄ Out" : "Out ⇄ In";
        breakTip = `Flip break side: swaps to ${opp} so coverage & safety keys price it honestly`;
      }
    }
    const groups = includeGroups
      ? ROUTE_GROUPS.map((g) => ({
          label: g.label,
          options: g.routes.map((rKey) => ({
            id: rKey,
            name: c.action === "run" && rKey === "block" ? "Run block" : ROUTES[rKey].name,
            why: shortReason(routeIllegalReason(call, sk.role, rKey)),
          })),
        }))
      : null;
    const hotWhy = c.action === "run"
      ? "Run call"
      : protLock === "max"
        ? "Blocking under Max protect"
        : NOT_A_ROUTE.has(rk)
          ? "Not running a route"
          : null;
    const depthShort = protLock === "max" ? "Max pro" : protLock === "scat" ? "Scat" : protLock === "check" ? "Outlet" : depthShortReason(dWhy);
    const breakShort = protLock === "max" ? "Max pro" : breakShortReason(bWhy);
    const lockWhy = protLock === "max" ? "Stays in to block under Max protect — change protection to release" : null;
    return {
      role: sk.role,
      label: sk.label,
      pos: sk.pos,
      route: rk,
      locked: c.action === "run" || (c.action === "rpo" && sk.role === "rb") || protLock === "max",
      lockWhy,
      readNum,
      canMoveUp: readIdx > 0,
      canMoveDown: readIdx >= 0 && readIdx < eff.reads.length - 1,
      groups,
      depthWhy: dWhy,
      depthShort,
      depth,
      depthMin: dSpec ? dSpec.min : 0,
      depthMax: dSpec ? dSpec.max : 0,
      depthCustom: !!(dSpec && mod && Number.isFinite(mod.depth) && mod.depth !== dSpec.base),
      breakWhy: bWhy,
      breakShort,
      breakLabel,
      breakTip,
      breakMod,
      hot: eff.hot === sk.role && !hotWhy,
      hotWhy,
    };
  });
}

function builderModel() {
  const call = app.call;
  const c = call.custom;
  const formDef = customFormDef(call);
  const lock = hurryLocked();
  const hasBack = formDef.skill.some((s) => s.role === "rb");

  const personnel = Object.keys(PERSONNEL).map((p) => {
    const locked = !!lock && p !== lock;
    const sw = locked ? null : resolveAlignmentSwitch(call, { personnel: p }, lock);
    const note = sw && sw.ok && sw.notes.length ? ` (${sw.notes.join("; ")})` : "";
    return {
      id: p,
      text: p,
      on: call.personnel === p,
      disabled: locked,
      why: locked ? "Hurry-up locked" : null,
      blurb: `${PERSONNEL[p].blurb}${note}`,
    };
  });

  const qb = ["center", "pistol", "gun"].map((q) => {
    const sw = resolveAlignmentSwitch(call, { qb: q }, lock);
    const note = sw && sw.ok && sw.notes.length ? ` (${sw.notes.join("; ")})` : "";
    const baseBlurb = q === "pistol" ? "Pistol: 4-yard QB depth, back directly behind QB" : q === "gun" ? "Shotgun: 5-yard QB depth" : "Under center: full run-action credibility";
    return {
      id: q,
      text: QB_LABELS[q],
      on: c.qb === q,
      disabled: !sw.ok,
      why: sw.ok ? null : shortReason(sw.reason),
      blurb: `${baseBlurb}${note}`,
    };
  });

  const shells = SHELL_ORDER.map((sh) => {
    const sw = resolveAlignmentSwitch(call, { shell: sh }, lock);
    const note = sw && sw.ok && sw.notes.length ? ` (${sw.notes.join("; ")})` : "";
    return {
      id: sh,
      text: ALIGNMENT_SHELLS[sh].name,
      on: c.shell === sh,
      disabled: !sw.ok,
      why: sw.ok ? null : shortReason(sw.reason),
      blurb: `${ALIGNMENT_SHELLS[sh].blurb}${note}`,
    };
  });

  const backSideWhy = shortReason(backSideIllegalReason(call));

  const actions = ACTION_ORDER.map((a) => {
    const why = actionIllegalReason(call, a);
    return { id: a, text: ACTIONS[a].name === "Play-Action" ? "PA" : ACTIONS[a].name === "Dropback" ? "Drop" : ACTIONS[a].name, on: c.action === a, disabled: !!why, why: shortReason(why), blurb: ACTIONS[a].blurb };
  });

  const concepts = ENGINE_CONCEPTS.map((co) => {
    const why = conceptIllegalReason(call, co.id);
    const kind = co.family === "playaction" ? "pa" : co.family === "rpo" ? "rpo" : co.family === "screen" ? "screen" : co.family === "quick" ? "quick" : "dropback";
    return { id: co.id, text: co.name, kind, on: c.mode === "concept" && c.concept === co.id, disabled: !!why, why: shortReason(why), blurb: `${co.keyNote} Beats ${co.beats}.` };
  });

  const frontPairs = FRONT_ORDER.map((id) => ({ id, text: FRONT_CONCEPTS[id].name, on: c.mode === "pair" && c.frontPair === id, disabled: false, blurb: FRONT_CONCEPTS[id].blurb }));
  const backPairsAll = BACK_ORDER.map((id) => {
    const why = backPairIllegalReason(call, id);
    return { id, text: BACK_CONCEPTS[id].name, on: c.mode === "pair" && c.backPair === id, disabled: !!why, why: shortReason(why), blurb: BACK_CONCEPTS[id].blurb };
  });
  // Show legal backside routes first so 1-receiver shells (I-Form, Trips, etc.)
  // don't bury all 8 Solo backside routes underneath disabled 2-man pairs.
  const backPairs = [...backPairsAll.filter((x) => !x.disabled), ...backPairsAll.filter((x) => x.disabled)];
  const backJobs = BACK_JOBS.filter((j) => j.id !== "mesh" || c.action === "rpo").map((j) => {
    const why = routeIllegalReason(call, "rb", j.id);
    return { id: j.id, text: j.name, on: c.routes.rb === j.id, disabled: !!why, why: shortReason(why), blurb: j.blurb };
  });

  const runWhy = actionIllegalReason(call, "run");
  const runs = RUN_ORDER.map((id) => ({
    id,
    text: RUN_TYPES[id].name,
    short: SHORT_RUN[id],
    on: (c.action === "run" || c.action === "rpo") && c.runType === id,
    disabled: !!runWhy,
    why: shortReason(runWhy),
    blurb: RUN_TYPES[id].blurb,
  }));

  // 5-man route rows (using effective plan so Max protect / Scat / check-release match the field)
  const rows = buildRouteRows(call, true);

  const motions = MOTION_ORDER.map((mo) => {
    const why = mo === "none" ? null : customMotionIllegalReason(call, mo);
    return { id: mo, text: mo === "none" ? "None" : MOTION_WORD[mo], on: call.motion === mo, disabled: !!why, why: shortReason(why), blurb: MOTIONS[mo].blurb };
  });

  const motionMen = formDef.skill.map((sk) => {
    const why = call.motion === "none" ? null : customMotionIllegalReason(call, call.motion, sk.role);
    return { id: sk.role, short: sk.label, text: `${sk.label} (${sk.pos})`, on: call.motionRole === sk.role, disabled: !!why, why: shortReason(why), blurb: `Send ${sk.label} in ${call.motion} motion` };
  });

  const protections = PROTECTION_ORDER.map((p) => {
    const why = customProtectionIllegalReason(call, p);
    return {
      id: p,
      text: PROTECTIONS[p].name,
      x: !why ? `${protectionCount({ ...call, protection: p })}-man` : null,
      on: !why && call.protection === p,
      disabled: !!why,
      why: shortReason(why),
      blurb: PROTECTIONS[p].blurb,
    };
  });

  return {
    focusCol: app.buildFocusCol,
    focusRow: Math.min(app.buildFocusRow, Math.max(0, rows.length - 1)),
    hurryLock: !!lock,
    dir: call.dir,
    condensed: !!c.condensed,
    backSide: c.backSide ?? -1,
    backSideWhy,
    action: c.action,
    bootOn: c.action === "boot",
    bootSide: c.bootSide || 1,
    rpoOn: c.action === "rpo",
    runDisabledWhy: shortReason(runWhy),
    runDirTag: call.tag,
    designTab: app.designTab,
    hasBack,
    routesOut: routesOut(call),
    personnel,
    qb,
    shells,
    actions,
    concepts,
    frontPairs,
    backPairs,
    backJobs,
    runs,
    rows,
    motion: call.motion,
    motions,
    motionMen,
    protections,
  };
}

function runoffWillExpire(d, tempoKey) {
  if (!d || !d.running || d.over || d.pendingTry || (app.sit && app.sit.pendingTwoPt)) return false;
  if (d.quarter !== 2 && d.quarter !== 4) return false;
  if (d.quarter === 4 && d.us > d.them) return false;
  const cost = TEMPOS[tempoKey] ? TEMPOS[tempoKey].runoff : 30;
  return d.clock <= cost;
}

function canResumeDraft() {
  if (app.mode !== "build" || !app.lastDraft || !isCustomCall(app.lastDraft) || !app.call) return false;
  const lock = hurryLocked();
  if (lock && app.lastDraft.personnel !== lock) return false;
  return customCallSignature(app.lastDraft) !== customCallSignature(app.call) || app.lastDraft.personnel !== app.call.personnel || app.lastDraft.dir !== app.call.dir;
}

function currentHint() {
  const call = app.call;
  const play = playOf(call);
  const gl = glossary(call);
  if (app.pickSaveSlot) return "All 5 slots (Z–H) are full: press Z/X/A/G/H or click any slot to overwrite it, or Esc to cancel.";
  if (app.subs) return "Substitutions: left and right pick the slot, up and down change the man. S when done.";
  if (app.sit && app.sit.pendingTwoPt) return "2-Pt Try from the OPP 2 (untimed): call a play from the sheet or press B to draw it up, then press Enter.";
  if (runoffWillExpire(app.drive, call.tempo)) {
    const cost = TEMPOS[call.tempo] ? TEMPOS[call.tempo].runoff : 30;
    const endLbl = app.drive.quarter === 2 ? "the half" : "the game";
    return `Clock warning: ${TEMPOS[call.tempo].name} runoff (${cost}s) will expire ${endLbl} (Q${app.drive.quarter} ${clockText(app.drive.clock)} left). Switch tempo (C) or call Timeout (O).`;
  }
  if (app.mode === "build") {
    if (app.chalkboard) return "No clock running: draw up alignments, routes, break depths and save to Z–H. Press Enter or D when ready for the huddle.";
    if (app.buildFocusCol === 2) return "Routes: ↑/↓ picks receiver, [ / ] steps break depth (yd), I flips break side, U/J moves read. Defense prices route depth & break.";
    return `${autoCallName(call)} · ${gl.formation} ${gl.play}`;
  }
  return `${COLS[app.focus] === "play" ? `${TYPE_TAG[play.type][0].toUpperCase()}${TYPE_TAG[play.type].slice(1)}. ` : ""}${gl[COLS[app.focus]]}`;
}

// Update focus rings and footer hint in-place on pointerdown so child controls
// still receive their first click/change instead of being destroyed mid-gesture.
function syncFocusDom() {
  if (app.mode === "build") {
    els.sheet.querySelectorAll(".hc-bcol").forEach((colEl) => {
      colEl.classList.toggle("focus", Number(colEl.dataset.bcol) === app.buildFocusCol && !app.subs);
    });
    els.sheet.querySelectorAll(".hc-rrow").forEach((rowEl) => {
      rowEl.classList.toggle("sel", app.buildFocusCol === 2 && Number(rowEl.dataset.rrow) === app.buildFocusRow && !app.subs);
    });
  } else {
    els.sheet.querySelectorAll(".hc-col[data-col]").forEach((colEl) => {
      colEl.classList.toggle("focus", COLS.indexOf(colEl.dataset.col) === app.focus && !app.subs);
    });
  }
  if (!app.subs) {
    els.sheet.querySelectorAll(".hc-slot.sel").forEach((el) => el.classList.remove("sel"));
    els.sheet.querySelectorAll(".hc-act.hot").forEach((el) => el.classList.remove("hot"));
  }
  const hintEl = els.sheet.querySelector(".hc-hint");
  if (hintEl) hintEl.textContent = currentHint();
}

function refreshSheet() {
  refreshPreview();
  syncChalkboardBtn();
  const call = app.call;
  const d = app.drive;
  const s = sit();
  const play = playOf(call);
  const formDef = formDefOf(call);
  const lu = lineup();
  const slots = slotsOf(formDef);
  const valid = isCustomCall(call) ? validateCustomCall(call) : { ok: true, errors: [] };
  const invalid = valid.ok ? null : valid.errors[0];

  const sitActs = app.sit ? { ...hcSituationActions(app.sit, call.tempo), timeoutsLeft: d.timeouts } : null;
  const twoPt = !!(app.sit && app.sit.pendingTwoPt);
  const baseModel = {
    section: twoPt
      ? { title: "2-Pt Try", blurb: "Untimed snap from the 2 — call it from the sheet or press B to draw it up." }
      : SECTIONS[app.section],
    tokens: callTokens(call),
    saved: savedModel(),
    editingSlot: app.editingSlot,
    pickSaveSlot: app.pickSaveSlot,
    canResumeDraft: canResumeDraft(),
    chalkboard: app.chalkboard,
    canChalkboard: canChalkboard(),
    invalid,
    lineup: slots.map((sl, i) => ({ label: sl.label, tag: lu[sl.label].tag, name: lu[sl.label].name, energy: app.team.energy[lu[sl.label].id], sel: !!app.subs && app.subs.idx === i })),
    tempo: TEMPOS[call.tempo],
    fourth: !app.sit && d.down === 4 ? fieldGoal(d) : null,
    canTimeout: !app.sit && d.running && d.timeouts > 0,
    sitActions: sitActs,
    hurryLock: !!hurryLocked(),
    subs: !!app.subs,
  };

  if (app.mode === "build") {
    renderBuilder(els.sheet, { ...baseModel, builder: builderModel(), hint: currentHint() }, buildHandlers);
    els.sheet.querySelectorAll(".hc-bscroll").forEach((box) => {
      const on = box.querySelector(".on");
      if (!on) return;
      const top = on.offsetTop - box.offsetTop;
      const bot = top + on.offsetHeight;
      if (top < box.scrollTop) box.scrollTop = top;
      else if (bot > box.scrollTop + box.clientHeight) box.scrollTop = bot - box.clientHeight;
    });
    if (app.editingSlot >= 0) {
      const inp = els.sheet.querySelector(".hc-sv-input");
      if (inp) {
        inp.focus();
        inp.select();
      }
    }
  } else {
    const cols = COLS.map((id, i) => ({
      id,
      title: id === "tag" && isRun(play) ? "Side" : COL_TITLE[id],
      extra: id === "formation" ? { text: call.dir > 0 ? "Right" : "Left", key: "F" } : null,
      options: columnOptions(id),
      focus: app.focus === i && !app.subs,
      two: id === "play" || (id === "tag" && !isRun(play)),
    }));
    const lock = hurryLocked();
    const model = {
      ...baseModel,
      quick: app.quick.map((q) => ({ ...q, on: sameCall(q.call, call), why: lock && q.call.personnel !== lock ? `${lock} only (hurry)` : null })),
      cols,
      hint: currentHint(),
    };
    renderSheet(els.sheet, model, sheetHandlers);
  }

  // The defense's answer and your own tendencies.
  const answer = matchPersonnel(app.dc, s, call.personnel, { hurry: !!hurryLocked() });
  const pRun = expectRun(app.dc, s, isCustomCall(call) ? { personnel: call.personnel, formation: call.formation, formDef, qb: formDef.qb, empty: !!formDef.empty } : { personnel: call.personnel, formation: call.formation });
  const lean = pRun >= 0.6 ? "He is leaning run: fakes will bite, runs will be met." : pRun <= 0.35 ? "He is leaning pass: a lighter box, and the rush is coming." : "He isn't sure. Keep him guessing.";
  const body = answer === "base" ? "Base: a heavier box and a short coverage menu." : answer === "nickel" ? "Nickel: an extra defensive back, a lighter box." : "Dime: six defensive backs, one linebacker in the box.";
  const sitNote = app.sit ? situationAnswerNote(answer, pRun, s) : null;
  const answerText = app.sit ? situationAnswerLabel(answer, s) : personnelName(answer);
  const scoutSit = app.sit
    ? {
        title: shortSituationTitle(app.sit.situation),
        category: app.sit.situation.category,
        needLabel: NEED_LABEL[app.sit.situation.need] || app.sit.situation.need,
        possession: app.sit.sitGame.possession,
        offense: app.sit.situation.offense,
        defense: app.sit.situation.defense,
        timeouts: d.timeouts,
        oppTimeouts: d.oppTimeouts,
      }
    : null;
  renderScout(els.scout, { situation: scoutSit, answer: answerText, personnel: call.personnel, pRun, note: sitNote || `${body} ${lean}`, scout: selfScout(app.dc), seen: app.seen.slice(-4).reverse() });
  renderBugNow(true);
  syncSheetVar();
  if (app.sit) {
    const info = app.sit.situation;
    els.where.replaceChildren(
      Object.assign(document.createElement("b"), { textContent: shortSituationTitle(info) }),
      ` · Poss ${app.sit.sitGame.possession} · ${app.install.book.displayName}`
    );
  } else {
    els.where.replaceChildren(Object.assign(document.createElement("b"), { textContent: app.install.book.displayName }), ` · Drive ${Math.min(app.game.total, app.game.index + 1)} of ${app.game.total} · ${d.name}`);
  }
}

const commonHandlers = {
  setMode(mode) {
    if (mode === "build") enterBuild();
    else enterSheet();
  },
  openChalkboard: enterChalkboard,
  exitChalkboard,
  recallSlot: recallSavedSlot,
  saveSlot: saveToSlot,
  saveCurrent: saveCurrentCustom,
  resumeDraft() {
    if (!canResumeDraft()) return;
    const restored = syncCustomToForm({ ...app.lastDraft, tempo: app.call ? app.call.tempo : "normal" });
    app.lastDraft = null;
    app.customCall = restored;
    app.call = restored;
    app.designTab = restored.custom.action === "run" ? "run" : restored.custom.mode === "pair" ? "pair" : "concept";
    app.activeSavedSlot = matchSavedSlot(restored);
    app.pickSaveSlot = false;
    toast(`Resumed draft: ${autoCallName(restored)}`);
    refreshSheet();
  },
  startRename(idx) {
    app.editingSlot = idx;
    refreshSheet();
  },
  commitRename(idx, val) {
    if (app.editingSlot !== idx) return;
    app.editingSlot = -1;
    const clean = String(val || "").trim().slice(0, 28);
    if (clean && app.saved[idx]) {
      app.saved[idx] = { ...app.saved[idx], name: clean, custom: { ...app.saved[idx].custom, name: clean } };
      if (app.activeSavedSlot === idx && isCustomCall(app.call)) {
        app.customCall = { ...app.call, custom: { ...app.call.custom, name: clean } };
        app.call = app.customCall;
      }
      persistSavedCalls();
    }
    refreshSheet();
  },
  cancelRename() {
    app.editingSlot = -1;
    refreshSheet();
  },
  deleteSlot(idx) {
    if (!app.saved[idx]) return;
    const name = app.saved[idx].name;
    app.saved[idx] = null;
    if (app.activeSavedSlot === idx) app.activeSavedSlot = -1;
    persistSavedCalls();
    toast(`Removed ${SAVED_KEYS[idx]} (${name}).`);
    refreshSheet();
  },
  send,
  punt() {
    kick("punt");
  },
  kick() {
    kick("fg");
  },
  spike() {
    doSpike();
  },
  kneel() {
    doKneel();
  },
  timeout() {
    const d = app.drive;
    if (!d || d.over) return;
    if (app.sit && app.sit.pendingTwoPt) return toast("Cannot call timeout during an untimed 2-point try.");
    if (d.pendingTry) return;
    if (d.timeouts <= 0) return toast("No timeouts left.");
    if (d.deadBallTimeout && d.deadBallTimeout.off) return toast("You already called a timeout during this stoppage.");
    const wasRunning = !!d.running;
    const locked = !!hurryLocked();
    if (!wasRunning) {
      const now = performance.now();
      if (now > app.confirmTimeoutUntil) {
        app.confirmTimeoutUntil = now + 5000;
        return toast(
          locked
            ? "Clock is stopped, but hurry-up locks personnel — a timeout unlocks substitutions & Chalkboard (D). Click Timeout or press O again to use one."
            : "Clock is already stopped and nothing is locked — a timeout here only costs you one. Click Timeout or press O again to spend it anyway."
        );
      }
    }
    app.confirmTimeoutUntil = 0;
    app.confirmRunoffUntil = 0;
    setTwoMinBanner(false);
    if (app.sit) {
      const res = executeTimeout(app.sit, { hurryLocked: locked });
      if (!res.ok) return toast(res.reason);
      app.lastCall = null;
      if (app.sheetCall && app.sheetCall.tempo === "hurry") app.sheetCall = { ...app.sheetCall, tempo: "normal" };
      if (app.customCall && app.customCall.tempo === "hurry") app.customCall = { ...app.customCall, tempo: "normal" };
      if (app.call && app.call.tempo === "hurry") app.call = { ...app.call, tempo: "normal" };
      toast(res.note);
      refreshSheet();
      return;
    }
    if (callTimeout(d)) {
      // A timeout breaks no-huddle: all personnel, formations, and subs unlock.
      app.lastCall = null;
      if (app.sheetCall && app.sheetCall.tempo === "hurry") app.sheetCall = { ...app.sheetCall, tempo: "normal" };
      if (app.customCall && app.customCall.tempo === "hurry") app.customCall = { ...app.customCall, tempo: "normal" };
      if (app.call && app.call.tempo === "hurry") app.call = { ...app.call, tempo: "normal" };
      toast(
        wasRunning
          ? "Timeout — clock stopped. Personnel, formations & subs unlocked (D for Chalkboard)."
          : locked
            ? "Timeout — clock was already stopped. Hurry-up personnel, subs & Chalkboard (D) unlocked."
            : "Timeout spent — clock was already stopped and nothing was locked."
      );
      saveGameProgress();
      refreshSheet();
    }
  },
  tempo() {
    if (app.sit && app.sit.pendingTwoPt) return toast("Untimed 2-pt try — pick your play and press Enter.");
    app.confirmRunoffUntil = 0;
    const nextTempo = TEMPO_ORDER[(TEMPO_ORDER.indexOf(app.call.tempo) + 1) % TEMPO_ORDER.length];
    const mustKeep = nextTempo === "hurry" && app.lastCall && app.call.personnel !== app.lastCall.personnel ? app.lastCall.personnel : null;
    if (app.mode === "build") {
      if (mustKeep) {
        const sw = resolveAlignmentSwitch(app.call, { personnel: mustKeep }, null);
        if (!sw.ok) {
          return toast(`Hurry-up requires ${mustKeep} personnel from the last snap — switch to ${mustKeep} or call Timeout (O).`);
        }
        toast(`Hurry-up keeps ${mustKeep} personnel from the last snap (press C to huddle or O for a timeout to sub).`);
        return setCustom({ ...sw.call, tempo: nextTempo });
      }
      setCustom({ ...app.call, tempo: nextTempo });
    } else {
      if (mustKeep) {
        const forms = formationsFor(mustKeep);
        const play = app.install.playById[app.call.play];
        const legalForm =
          (app.lastCall && forms.includes(app.lastCall.formation) && !playAllowed(play, app.lastCall.formation) && app.lastCall.formation) ||
          forms.find((f) => play.formations.includes(f) && !playAllowed(play, f)) ||
          forms.find((f) => !playAllowed(play, f));
        const fallbackForm = legalForm || (app.lastCall && forms.includes(app.lastCall.formation) ? app.lastCall.formation : forms[0]);
        const nextPlay = !playAllowed(play, fallbackForm)
          ? app.call.play
          : (app.install.plays.find((p) => !playAllowed(p, fallbackForm)) || play).id;
        toast(`Hurry-up keeps ${mustKeep} personnel from the last snap (press C to huddle or O for a timeout to sub).`);
        return setCall({ personnel: mustKeep, formation: fallbackForm, play: nextPlay, tempo: nextTempo });
      }
      setCall({ tempo: nextTempo });
    }
  },
  subs() {
    if (hurryLocked()) {
      app.subs = null;
      return toast("Hurry-up keeps the same 11 on the field — press C to huddle or O for a timeout.");
    }
    app.subs = app.subs ? null : { idx: 0 };
    refreshSheet();
  },
  sub(label) {
    if (hurryLocked()) {
      return toast("Hurry-up keeps the same 11 on the field — press C to huddle or O for a timeout.");
    }
    cycleSlot(app.team, formDefOf(app.call), label, 1);
    saveGameProgress();
    refreshSheet();
  },
};

const sheetHandlers = {
  ...commonHandlers,
  pick(col, id) {
    app.focus = COLS.indexOf(col);
    app.subs = null;
    setCall({ [col]: id });
  },
  focus(col) {
    const i = COLS.indexOf(col);
    if (i === app.focus && !app.subs) return;
    app.focus = i;
    app.subs = null;
    syncFocusDom();
  },
  quick(key) {
    const q = app.quick.find((x) => x.key === key);
    if (!q) return;
    const lock = hurryLocked();
    if (lock && q.call.personnel !== lock) {
      return toast(`Hurry-up locks ${lock} personnel — press C to huddle or O for a timeout.`);
    }
    app.subs = null;
    app.mode = "sheet";
    app.chalkboard = false;
    app.activeSavedSlot = -1;
    const tempo = lock ? "hurry" : app.section === "twoMinute" || app.section === "fourMinute" ? q.call.tempo : app.call.tempo;
    app.sheetCall = normalizeCall({ ...q.call, tempo });
    app.call = app.sheetCall;
    app.sheetDirty = true;
    refreshSheet();
  },
};

const buildHandlers = {
  ...commonHandlers,
  focusCol(col) {
    if (app.buildFocusCol === col && !app.subs) return;
    app.buildFocusCol = col;
    app.subs = null;
    syncFocusDom();
  },
  focusRow(idx) {
    if (app.buildFocusCol === 2 && app.buildFocusRow === idx && !app.subs) return;
    app.buildFocusCol = 2;
    app.buildFocusRow = idx;
    app.subs = null;
    syncFocusDom();
  },
  setPersonnel(p) {
    const sw = resolveAlignmentSwitch(app.call, { personnel: p }, hurryLocked());
    if (!sw.ok) return toast(sw.reason);
    if (sw.notes.length) toast(`${p} personnel — ${sw.notes.join("; ")}.`);
    setCustom(sw.call);
  },
  setQb(qb) {
    const sw = resolveAlignmentSwitch(app.call, { qb }, hurryLocked());
    if (!sw.ok) return toast(sw.reason);
    if (sw.notes.length) toast(`${QB_LABELS[qb]} — ${sw.notes.join("; ")}.`);
    setCustom(sw.call);
  },
  setShell(shell) {
    const sw = resolveAlignmentSwitch(app.call, { shell }, hurryLocked());
    if (!sw.ok) return toast(sw.reason);
    if (sw.notes.length) toast(`${ALIGNMENT_SHELLS[shell].name} — ${sw.notes.join("; ")}.`);
    setCustom(sw.call);
  },
  flipDir() {
    setCustom({ ...app.call, dir: -app.call.dir });
  },
  toggleCondensed() {
    setCustom(syncCustomToForm({ ...app.call, custom: { ...app.call.custom, condensed: !app.call.custom.condensed } }));
  },
  toggleBackSide() {
    if (backSideIllegalReason(app.call)) return;
    setCustom(syncCustomToForm({ ...app.call, custom: { ...app.call.custom, backSide: -(app.call.custom.backSide ?? -1) } }));
  },
  setAction(action) {
    if (actionIllegalReason(app.call, action)) return;
    if (action === "run") app.designTab = "run";
    else if (app.designTab === "run") app.designTab = "concept";
    setCustom(applyActionChange(app.call, action));
  },
  flipBoot() {
    setCustom({ ...app.call, custom: { ...app.call.custom, bootSide: -(app.call.custom.bootSide || 1) } });
  },
  setRpoRun(runType) {
    setCustom({ ...app.call, custom: { ...app.call.custom, runType } });
  },
  setDesignTab(tab) {
    app.designTab = tab;
    if (tab === "run" && !actionIllegalReason(app.call, "run")) {
      return setCustom(applyRunTemplate(app.call, app.call.custom.runType || "insideZone"));
    }
    refreshSheet();
  },
  pickConcept(id) {
    if (conceptIllegalReason(app.call, id)) return;
    setCustom(applyConceptTemplate(app.call, id));
  },
  pickFront(frontPair) {
    setCustom(applyHalfFieldTemplate(app.call, { frontPair }));
  },
  pickBack(backPair) {
    if (backPairIllegalReason(app.call, backPair)) return;
    setCustom(applyHalfFieldTemplate(app.call, { backPair }));
  },
  pickBackJob(backJob) {
    if (routeIllegalReason(app.call, "rb", backJob)) return;
    if (app.call.custom.mode === "pair") setCustom(applyHalfFieldTemplate(app.call, { backJob }));
    else setCustom(setCustomRoute(app.call, "rb", backJob));
  },
  pickRun(runType) {
    if (actionIllegalReason(app.call, "run")) return;
    setCustom(applyRunTemplate(app.call, runType));
  },
  setRunSide(side) {
    setCustom({ ...app.call, tag: side });
  },
  setRoute(role, routeKey) {
    if (routeIllegalReason(app.call, role, routeKey)) return;
    const next = setCustomRoute(app.call, role, routeKey);
    if (next.custom.action === "screen") setCustom(next);
    else setCustomRouteFast(next);
  },
  stepDepth(role, delta) {
    setCustomRouteFast(stepRouteDepth(app.call, role, delta));
  },
  flipBreak(role) {
    setCustomRouteFast(flipRouteBreak(app.call, role));
  },
  moveRead(role, step) {
    setCustomRouteFast(moveReadOrder(app.call, role, step));
  },
  setHot(role) {
    setCustomRouteFast(setHotRole(app.call, role));
  },
  setMotion(mo) {
    if (mo !== "none" && customMotionIllegalReason(app.call, mo)) return;
    const formDef = customFormDef(app.call);
    const keep = mo !== "none" && app.call.motionRole && !customMotionIllegalReason(app.call, mo, app.call.motionRole) ? app.call.motionRole : null;
    const first = mo === "none" ? null : keep || (formDef.skill.find((s) => !customMotionIllegalReason(app.call, mo, s.role)) || {}).role || null;
    setCustom({ ...app.call, motion: mo, motionRole: first });
  },
  setMotionRole(role) {
    if (app.call.motion === "none" || customMotionIllegalReason(app.call, app.call.motion, role)) return;
    setCustom({ ...app.call, motionRole: role });
  },
  setProtection(prot) {
    if (customProtectionIllegalReason(app.call, prot)) return;
    setCustom({ ...app.call, protection: prot });
  },
};

function handlePreSnapStoppage(ev) {
  if (!ev) return false;
  const d = app.drive;
  if (ev === "expired") {
    if (app.sit) afterSituationDriveEnd(d.over ? d.over.note : "Time ran out.");
    else endDrive();
    return true;
  }
  // Official stoppage breaks no-huddle and stops the clock before the snap.
  app.lastCall = null;
  app.section = sectionFor(d, app.called, app.sit ? sit() : null);
  app.quick = quickCalls(app.install, app.section, sit());
  const tempo = app.quick[0].call.tempo;
  if (app.sheetCall) app.sheetCall = { ...app.sheetCall, tempo };
  if (app.customCall) app.customCall = { ...app.customCall, tempo };
  if (app.call) app.call = { ...app.call, tempo };
  audio.sfx("whistle");
  if (ev === "twoMinute") setTwoMinBanner(true);
  const msg =
    ev === "twoMinute"
      ? `Two-minute warning — Q${d.quarter} 2:00, clock stopped. Call your next play or press D for Chalkboard.`
      : `End of Q${d.quarter - 1} — Q${d.quarter} 15:00, clock stopped. Call your next play.`;
  toast(msg);
  refreshSheet();
  return true;
}

// Send the call in: the clock runs, the defense answers, the radio reads it.
function send() {
  if (app.phase !== "sheet" || app.chalkboard) return;
  if (isCustomCall(app.call)) {
    const v = validateCustomCall(app.call);
    if (!v.ok) return toast(v.errors[0]);
  }
  const d = app.drive;
  const call = normalizeCall(app.call);
  const twoPt = !!(app.sit && app.sit.pendingTwoPt);
  if (!twoPt && call.tempo === "hurry" && app.lastCall && call.personnel !== app.lastCall.personnel) {
    return toast(`Hurry-up requires ${app.lastCall.personnel} personnel from the last snap — switch tempo (C) or personnel first.`);
  }
  setTwoMinBanner(false);
  if (!twoPt) {
    if (runoffWillExpire(d, call.tempo)) {
      const now = performance.now();
      if (now > app.confirmRunoffUntil || app.confirmRunoffAction !== "send") {
        app.confirmRunoffUntil = now + 6000;
        app.confirmRunoffAction = "send";
        const cost = TEMPOS[call.tempo] ? TEMPOS[call.tempo].runoff : 30;
        const endLbl = d.quarter === 2 ? "the half" : "the game";
        const alt = d.timeouts > 0 ? "press C for Hurry-up, O for Timeout," : "press C for Hurry-up";
        return toast(`${TEMPOS[call.tempo].name} runoff (${cost}s) will expire ${endLbl} — ${alt} or press Enter again to run out the clock.`);
      }
    }
    app.confirmRunoffUntil = 0;
    app.confirmRunoffAction = null;
    const ev = runoff(d, call.tempo);
    if (handlePreSnapStoppage(ev)) return;
  }
  const s = sit();
  const defense = callDefense(app.dc, s, call, KNOBS, { hurry: !twoPt && call.tempo === "hurry" && !!app.lastCall });
  const lu = lineup();
  app.seed += 1;
  const seed = app.sit
    ? `${app.sit.seedKey}:${app.sit.sitGame.possession}:${app.seed}`
    : `${app.game.seedKey}:${app.game.index}:${app.seed}`;
  const goal = app.sit && app.sit.situation ? app.sit.situation.goal : null;
  const spec = { call, defense, sit: s, series: d, goal, seed, team: app.team, lineup: lu };
  app.spec = spec;
  app.play = createPlay(spec);
  app.grader = createGrader(spec, 12);
  app.evIdx = 0;
  app.film = null;
  app.tackleT = 0;
  app.whistled = false;
  app.lineupUsed = lu;
  app.phase = "radio";
  syncChalkboardBtn();
  els.stage.classList.add("live");
  els.skip.hidden = false;
  els.skip.replaceChildren("Skip ahead ", Object.assign(document.createElement("kbd"), { textContent: "Enter" }));
  renderBugNow(true);
  // Before the snap: the call over the radio, the huddle break, and the line (presnap.js).
  const mike = app.play.state.defense.find((p) => p.role === "MIKE");
  const voiced = prefs.sound !== false && audio.enabled && audio.loaded.includes("coach");
  app.pendingGrade = null;
  app.pre = createPreSnap(events, {
    tokens: callTokens(call),
    sit: { down: s.down, togo: s.togo, los: s.los, lateClose: s.quarter === 4 && s.clock <= 300 && Math.abs(s.margin) <= 8, noise: 0.4 },
    noHuddle: call.tempo === "hurry",
    mikeNum: mike ? mike.num : null,
    slide: app.play.state.slide,
    silent: !voiced,
    ui: radioCaption,
  });
  audio.setSituation({ twoMinute: s.clock <= 120 && s.quarter % 2 === 0, hurryUp: call.tempo === "hurry" });
}

// The caption: your call on the headset, then your quarterback's in the huddle, lit a part at a time as it is said.
const radioCaption = {
  parts: [],
  show(src, lines) {
    els.radioSrc.textContent = src;
    clear(els.radioText);
    this.parts = lines.map((line) =>
      line.text.split(/\s+/).map((w) => {
        const span = document.createElement("span");
        span.className = `rw rw-${line.kind}`;
        span.textContent = w;
        els.radioText.append(span);
        return span;
      })
    );
    els.radio.hidden = false;
  },
  call(lines) {
    this.show("You, on the headset", lines);
  },
  relay(lines) {
    this.show("Your quarterback, in the huddle", lines);
  },
  said(n) {
    this.parts.forEach((part, i) => part.forEach((span) => span.classList.toggle("said", i < n)));
  },
  hide() {
    els.radio.hidden = true;
  },
};

// The offense is set at the line: motion and tell run before the snap count.
function toLine() {
  app.phase = "play";
  app.hutSaid = false;
}

// Sounds for what just happened on the field.
function fieldSounds() {
  const s = app.play.state;
  for (; app.evIdx < s.events.length; app.evIdx++) {
    const e = s.events[app.evIdx];
    if (e.kind === "snap") {
      events.emit(EV.SNAP, { phase: "live" });
      audio.sfx("lineClash", { delay: 0.12 });
      events.emit(EV.PHASE, { from: "line", to: "live", phase: "live" });
    } else if (e.kind === "throw") events.emit(EV.THROW, { phase: s.phase });
    else if (e.kind === "catch" || e.kind === "int") events.emit(EV.CATCH, { phase: s.phase });
    else if (e.kind === "miss") events.emit(EV.TACKLE_MISS, { phase: s.phase });
  }
}

// The whistle. A handoff's run is then played out by the engine's run film, stepped at the sim's DT on
// the same accumulator as the play (so it runs at one speed on any display), and the result card waits
// for the film to end or be skipped.
// Let a live 3D sack or tackle finish going to the turf before `.hc-result` rises over the bottom band.
const TACKLE_SETTLE = 0.95;

function emitWhistle(r) {
  if (app.whistled) return;
  app.whistled = true;
  events.emit(r.kind === "sack" ? EV.SACK : EV.WHISTLE, { phase: "dead" });
  events.emit(EV.PHASE, { from: "live", to: "dead", phase: "dead" });
}

function whistle() {
  app.hutSaid = true;
  radioCaption.hide();
  const play = app.play;
  const r = play.result;
  const s = play.state;
  if (play.run) {
    s.result = r;
    app.film = createRunFilm(s, play.run);
  }
  if (app.film) {
    app.phase = "film";
  } else if (shouldSettleTackle(s, pic.lookState())) {
    emitWhistle(r);
    app.tackleT = 0;
    app.phase = "tackle";
  } else {
    showResult();
  }
}

function formatResultFb(play, entry, grade) {
  const fb = explain(play, entry, grade);
  if (entry.isTwoPt && entry.tryRes) {
    return {
      ...fb,
      headline: {
        text: entry.tryRes.good ? "2-Pt Conversion GOOD! (+2)" : "2-Pt Conversion Failed",
        tone: entry.tryRes.good ? "good" : "bad",
      },
    };
  }
  return fb;
}

function finalizePendingGrade() {
  if (!app.pendingGrade) return;
  const { play, entry, info } = app.pendingGrade;
  app.pendingGrade = null;
  const grade = app.grader.result();
  const fb = formatResultFb(play, entry, grade);
  app.fb = fb;
  if (!entry.isTwoPt) app.stats.grades.push(fb.letter);
  if (app.phase === "result") renderResult(els.result, fb, info, nextDown);
}

function showResult() {
  const play = app.play;
  const r = play.result;
  const s = play.state;
  const d = app.drive;
  const before = sit();
  const call = app.spec.call;
  const defense = app.spec.defense;
  const holder = r.kind === "sack" ? s.qb : s.byId[r.catcher] || (play.run ? s.byRole.rb : null);

  let entry;
  let defTimeout = false;
  let info;

  if (app.sit && app.sit.pendingTwoPt) {
    const tryRes = resolveTwoPtSnap(app.sit, r);
    entry = {
      before,
      result: r,
      gained: Math.round(gainOf(r)),
      firstDown: false,
      td: !!(tryRes && tryRes.good),
      turnover: r.kind === "int" || !!r.turnover,
      clockEvent: null,
      isTwoPt: true,
      tryRes,
    };
    app.lastCall = null;
    const acts = hcSituationActions(app.sit);
    const btn = acts && acts.canOnside
      ? "Kickoff choice"
      : d.clock <= 0 && d.quarter >= app.sit.sitGame.endQuarter
        ? "Final whistle"
        : "Next possession";
    info = { next: tryRes ? tryRes.note : "Two-point try complete.", clock: `Q${d.quarter} ${clockText(d.clock)} · untimed 2-pt try`, button: btn };
  } else if (app.sit) {
    const applied = applySituationPlay(app.sit, r, { endX: holder ? holder.x : undefined, call });
    entry = applied.entry;
    defTimeout = applied.defTimeout;
    const won = isSuccess(r, before);
    recordPlay(app.dc, before, call, defense, { kind: r.kind, yards: gainOf(r), success: won });
    spendEnergy(app.team, app.lineupUsed, { routes: s.hc.routes, carrier: r.kind === "run" ? "RB" : r.catcher ? s.byId[r.catcher].label : null, hurry: call.tempo === "hurry" });
    app.lastCall = entry.clockEvent === "twoMinute" || entry.clockEvent === "quarter" || defTimeout ? null : call;
    app.called += 1;
    app.stats.plays += 1;
    if (r.kind === "run") app.stats.runs += 1;
    if (won) app.stats.wins += 1;
    const acts = hcSituationActions(app.sit);
    const next = d.pendingTry ? "Touchdown! Choose PAT or 2-pt try." : d.over ? d.over.note : `${downText(d)} at ${spotText(d.los)}`;
    let note = entry.clockEvent === "twoMinute" ? "Two-minute warning. " : entry.clockEvent === "quarter" ? "End of the quarter. " : "";
    if (defTimeout) note += `${app.sit.situation.defense} called timeout (${d.oppTimeouts} left). `;
    const button = d.pendingTry
      ? "PAT or 2-pt try"
      : d.over
        ? acts && acts.canOnside
          ? "Kickoff choice"
          : d.clock <= 0 && d.quarter >= app.sit.sitGame.endQuarter
            ? "Final whistle"
            : "Next possession"
        : "Next call";
    info = { next, clock: `${note}Q${d.quarter} ${clockText(d.clock)} · ${d.running ? "clock running" : "clock stopped"}`, button };
  } else {
    entry = applyPlay(d, r, { endX: holder ? holder.x : undefined, call });
    const won = isSuccess(r, before);
    recordPlay(app.dc, before, call, defense, { kind: r.kind, yards: gainOf(r), success: won });
    spendEnergy(app.team, app.lineupUsed, { routes: s.hc.routes, carrier: r.kind === "run" ? "RB" : r.catcher ? s.byId[r.catcher].label : null, hurry: call.tempo === "hurry" });
    app.lastCall = entry.clockEvent === "twoMinute" || entry.clockEvent === "quarter" ? null : call;
    app.called += 1;
    app.stats.plays += 1;
    if (r.kind === "run") app.stats.runs += 1;
    if (won) app.stats.wins += 1;
    const next = d.over ? d.over.note : `${downText(d)} at ${spotText(d.los)}`;
    const note = entry.clockEvent === "twoMinute" ? "Two-minute warning. " : entry.clockEvent === "quarter" ? `End of the quarter. ` : "";
    info = { next, clock: `${note}Q${d.quarter} ${clockText(d.clock)} · ${d.running ? "clock running" : "clock stopped"}`, button: d.over ? "Drive summary" : "Next call" };
  }

  let fb;
  if (app.grader.done()) {
    fb = formatResultFb(play, entry, app.grader.result());
    app.fb = fb;
    if (!entry.isTwoPt) app.stats.grades.push(fb.letter);
    app.pendingGrade = null;
  } else {
    const rawPending = pendingExplain(play, entry, app.grader.progress().total);
    fb = entry.isTwoPt && entry.tryRes
      ? { ...rawPending, headline: { text: entry.tryRes.good ? "2-Pt Conversion GOOD! (+2)" : "2-Pt Conversion Failed", tone: entry.tryRes.good ? "good" : "bad" } }
      : rawPending;
    app.fb = fb;
    app.pendingGrade = { play, entry, info };
  }
  const formTag = isCustomCall(call) ? formDefOf(call).name : formationWord(app.install.id, call.formation);
  app.seen.push({ vs: `${call.personnel} · ${formTag}:`, text: `${fb.defense.personnel.split(" ")[0]}, ${fb.defense.coverage}${fb.defense.rushers ? `, ${fb.defense.rushers} rushed` : ""}` });
  app.phase = "result";
  app.enterGuardUntil = performance.now() + 350;
  els.skip.hidden = true;
  emitWhistle(r);
  // The crowd answers the play (sound-wiring.js); giving the ball away is booed like an interception.
  events.emit(EV.RESULT, { kind: entry.turnover && !entry.td ? "int" : r.kind, yards: entry.gained, td: !!entry.td, firstDown: !!entry.firstDown, turnover: !!entry.turnover, phase: "dead" });
  if (entry.td || entry.gained >= 20) pic.cheer.level = 1;
  if (entry.clockEvent === "twoMinute") setTwoMinBanner(true);
  renderResult(els.result, fb, info, nextDown);
  els.result.hidden = false;
  els.stage.classList.add("has-result");
  renderBugNow(true);
  syncChalkboardBtn();
  saveGameProgress();
}

function nextDown() {
  if (app.phase !== "result") return;
  finalizePendingGrade();
  if (app.sit) {
    if (app.drive.pendingTry && !app.sit.pendingTwoPt) return showSituationTryChoice();
    if (app.drive.over) return afterSituationDriveEnd(app.drive.over.note);
    return openSheet();
  }
  if (app.drive.over) endDrive();
  else openSheet();
}

function doSpike() {
  if (!app.sit || app.phase !== "sheet" || app.chalkboard) return;
  const res = executeSpike(app.sit);
  if (!res.ok) return toast(res.reason);
  audio.sfx("whistle");
  app.lastCall = null;
  setTwoMinBanner(res.beforeSnap === "twoMinute");
  toast(res.note);
  if (res.over) return afterSituationDriveEnd(res.note);
  openSheet(false);
}

function doKneel() {
  if (!app.sit || app.phase !== "sheet" || app.chalkboard) return;
  const res = executeKneel(app.sit);
  if (!res.ok) return toast(res.reason);
  audio.sfx("whistle");
  if (res.beforeSnap || res.defTimeout || res.over) app.lastCall = null;
  setTwoMinBanner(res.beforeSnap === "twoMinute" || (res.entry && res.entry.clockEvent === "twoMinute"));
  toast(res.note);
  if (res.over) return afterSituationDriveEnd(res.note);
  openSheet(false);
}

function kick(kind) {
  if (app.phase !== "sheet" || app.chalkboard) return;
  if (app.sit) {
    const res = executeKick(app.sit, kind);
    if (!res.ok) return toast(res.reason);
    audio.sfx("whistle");
    if (res.kicked && res.kind === "fg" && res.good) audio.react("firstDown", { offenseHome: !app.sit.road });
    app.lastCall = null;
    setTwoMinBanner(res.beforeSnap === "twoMinute");
    toast(res.note);
    if (res.over) return afterSituationDriveEnd(res.note);
    openSheet(false);
    return;
  }
  if (app.drive.down !== 4) return;
  const d = app.drive;
  if (kind === "fg") {
    const fg = fieldGoal(d);
    if (!fg.inRange) return toast(`Out of field-goal range (${fg.dist} yd — max ${MAX_FG_DIST} yd).`);
  }
  const tempo = app.call ? app.call.tempo : "normal";
  if (runoffWillExpire(d, tempo)) {
    const now = performance.now();
    const act = `kick:${kind}`;
    if (now > app.confirmRunoffUntil || app.confirmRunoffAction !== act) {
      app.confirmRunoffUntil = now + 6000;
      app.confirmRunoffAction = act;
      const cost = TEMPOS[tempo] ? TEMPOS[tempo].runoff : 30;
      const endLbl = d.quarter === 2 ? "the half" : "the game";
      const alt = d.timeouts > 0 ? "press C for Hurry-up, O for Timeout," : "press C for Hurry-up";
      const keyLbl = kind === "fg" ? "K" : "P";
      const actLbl = kind === "fg" ? "field goal" : "punt";
      return toast(`${TEMPOS[tempo].name} runoff (${cost}s) will expire ${endLbl} before the ${actLbl} — ${alt} or press ${keyLbl} again to run out the clock.`);
    }
  }
  app.confirmRunoffUntil = 0;
  app.confirmRunoffAction = null;
  const ev = runoff(d, tempo);
  if (handlePreSnapStoppage(ev)) return;
  if (kind === "fg") kickFieldGoal(d, app.game.dice);
  else punt(d, app.game.dice);
  audio.sfx("whistle");
  if (d.over.kind === "fg") audio.react("firstDown", { offenseHome: true });
  endDrive();
}

function showSituationTryChoice() {
  els.result.hidden = true;
  els.stage.classList.remove("has-result");
  els.stage.classList.add("live");
  els.skip.hidden = true;
  renderBugNow(false);
  const onPat = () => {
    const res = choosePatTry(app.sit);
    closeOverlay();
    toast(res ? res.note : "Extra point resolved.");
    afterSituationDriveEnd(res ? res.note : "");
  };
  const onTwo = () => {
    beginTwoPtTry(app.sit);
    closeOverlay();
    openSheet(true);
    toast("2-Pt Try from the OPP 2 — call it from the sheet or press B to draw it up.");
  };
  app.phase = "overlay";
  app.enterGuardUntil = performance.now() + 350;
  syncChalkboardBtn();
  showOverlay(tryChoiceCard(app.sit, { onPat, onTwo }), null, null, {
    escCloses: false,
    onTryKey: (k) => (k === "1" ? onPat() : onTwo()),
  });
}

function afterSituationDriveEnd(headlineNote = "") {
  const d = app.drive;
  els.result.hidden = true;
  els.stage.classList.remove("has-result");
  els.stage.classList.add("live");
  els.skip.hidden = true;
  renderBugNow(false);
  const acts = hcSituationActions(app.sit);
  if (acts && acts.canOnside) {
    const onKickoff = () => runAdvancePossession(false);
    const onOnside = () => runAdvancePossession(true);
    app.phase = "overlay";
    app.enterGuardUntil = performance.now() + 350;
    syncChalkboardBtn();
    showOverlay(
      kickoffChoiceCard(app.sit, headlineNote || (d && d.over ? d.over.note : ""), { onKickoff, onOnside }),
      onKickoff,
      null,
      { escCloses: false, onOnsideKey: onOnside }
    );
    return;
  }
  runAdvancePossession(false);
}

function runAdvancePossession(onside) {
  closeOverlay();
  setTwoMinBanner(false);
  const step = advanceSituationPossession(app.sit, { onside });
  if (step.kind === "final") {
    showSituationEnd();
    return;
  }
  app.drive = activeSeries(app.sit);
  app.called = 0;
  app.lastCall = null;
  app.play = null;
  app.film = null;
  restAll(app.team);
  openSheet(true);
  const go = () => closeOverlay();
  const goChalk = () => {
    closeOverlay();
    enterChalkboard();
  };
  app.enterGuardUntil = performance.now() + 350;
  syncChalkboardBtn();
  showOverlay(betweenPossessionsCard(app.sit, step, { onGo: go, onChalkboard: goChalk }), go, goChalk, { escCloses: false });
}

function showSituationEnd() {
  const verdict = situationVerdict(app.sit);
  const st = app.stats;
  const counts = ["A", "B", "C", "D"].map((g) => `${st.grades.filter((x) => x === g).length}${g}`).join(" ");
  const onReplay = () => {
    closeOverlay();
    startSituationMode(app.sit.id, { rerun: app.sitRerun + 1 });
  };
  const onPickAnother = () => openSituationsPicker(() => showSituationEnd());
  const onDaily = () => {
    closeOverlay();
    app.sit = null;
    startGame();
  };
  const onBook = () => pickBook(true, () => showSituationEnd());
  app.phase = "overlay";
  app.enterGuardUntil = performance.now() + 350;
  renderBugNow(false);
  syncChalkboardBtn();
  showOverlay(
    situationEndCard(
      app.sit,
      verdict,
      { plays: st.plays, runs: st.runs, success: st.plays ? st.wins / st.plays : 0, grades: counts },
      { onReplay, onPickAnother, onDaily, onBook }
    ),
    onReplay,
    null,
    { escCloses: false }
  );
}

function endDrive() {
  const d = app.drive;
  els.result.hidden = true;
  els.stage.classList.remove("has-result");
  els.stage.classList.add("live");
  els.skip.hidden = true;
  renderBug(els.bug, app.theme, d, false);
  const answer = finishDrive(app.game, d);
  const go = () => {
    closeOverlay();
    if (app.game.over) endGame();
    else nextDrive(false);
  };
  const goChalk = app.game.over
    ? null
    : () => {
        closeOverlay();
        nextDrive(true);
      };
  app.phase = "overlay";
  app.enterGuardUntil = performance.now() + 350;
  syncChalkboardBtn();
  showOverlay(driveEndCard(app.game, d, answer, go, goChalk), go, goChalk, { escCloses: false });
}

function endGame() {
  clearGameProgress();
  const st = app.stats;
  const counts = ["A", "B", "C", "D"].map((g) => `${st.grades.filter((x) => x === g).length}${g}`).join(" ");
  const again = () => {
    closeOverlay();
    app.rerun += 1;
    startGame();
  };
  app.phase = "overlay";
  app.enterGuardUntil = performance.now() + 350;
  showOverlay(gameEndCard(app.game, { plays: st.plays, runs: st.runs, success: st.plays ? st.wins / st.plays : 0, grades: counts }, { again, book: () => pickBook(true, () => endGame()) }), again, null, { escCloses: false });
}

// ---------------------------------------------------------------- overlays

function showOverlay(node, onEnter, onChalkKey = null, { escCloses = true, onTryKey = null, onOnsideKey = null } = {}) {
  clear(els.overlay).append(node);
  els.overlay.hidden = false;
  app.onEnter = onEnter || null;
  app.onChalkKey = onChalkKey || null;
  app.onTryKey = onTryKey || null;
  app.onOnsideKey = onOnsideKey || null;
  app.escCloses = escCloses;
}

function closeOverlay() {
  els.overlay.hidden = true;
  clear(els.overlay);
  app.onEnter = null;
  app.onChalkKey = null;
  app.onTryKey = null;
  app.onOnsideKey = null;
  app.onCancelPick = null;
  app.escCloses = true;
  if (document.activeElement && document.activeElement.tagName === "BUTTON") document.activeElement.blur();
  syncChalkboardBtn();
}

function pickBook(canCancel = false, onBack = null) {
  app.picking = true;
  const active = !!(app.game || app.sit);
  const cancel = canCancel && active
    ? () => {
        app.picking = false;
        app.onCancelPick = null;
        if (onBack) onBack();
        else closeOverlay();
      }
    : null;
  app.onCancelPick = cancel;
  showOverlay(
    pickCard(
      bookId(),
      (id) => {
        prefs.playbook = id;
        savePrefs();
        app.picking = false;
        app.onCancelPick = null;
        closeOverlay();
        if (app.sit) {
          startSituationMode(app.sit.id, { rerun: app.sitRerun });
        } else {
          app.rerun = 0;
          startGame();
        }
        if (!prefs.seenHelp) {
          prefs.seenHelp = true;
          savePrefs();
          showHelp();
        }
      },
      cancel,
      () => {
        app.picking = false;
        app.onCancelPick = null;
        openSituationsPicker(() => pickBook(canCancel, onBack));
      }
    ),
    null
  );
}

function showHelp() {
  const back = els.overlay.hidden ? null : [...els.overlay.childNodes];
  const backEnter = app.onEnter;
  const backChalk = app.onChalkKey;
  const backTry = app.onTryKey;
  const backOnside = app.onOnsideKey;
  const backCancel = app.onCancelPick;
  const backEsc = app.escCloses;
  const close = () => {
    if (back && back.length) {
      clear(els.overlay).append(...back);
      app.onEnter = backEnter;
      app.onChalkKey = backChalk;
      app.onTryKey = backTry;
      app.onOnsideKey = backOnside;
      app.onCancelPick = backCancel;
      app.escCloses = backEsc;
    } else closeOverlay();
  };
  showOverlay(helpCard(close, pic.CREDITS), close);
}

function showMenu() {
  if (!app.game && !app.sit) return;
  showOverlay(
    menuCard(
      app.sit ? `${app.sit.situation.title} · ${app.install.book.displayName}` : app.install.book.displayName,
      {
        resume: closeOverlay,
        situations: () => openSituationsPicker(() => showMenu()),
        daily: app.sit
          ? () => {
              closeOverlay();
              app.sit = null;
              startGame();
            }
          : null,
        restartLabel: app.sit ? "Restart this situation" : "Start the game over",
        restart() {
          closeOverlay();
          if (app.sit) startSituationMode(app.sit.id, { rerun: app.sitRerun + 1 });
          else startGame();
        },
        book: () => pickBook(true),
        help: showHelp,
      },
      pic.lookSetting()
    ),
    closeOverlay
  );
}

let toastTimer = null;
function toast(text) {
  els.toast.textContent = text;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (els.toast.hidden = true), 2200);
}

function syncSound() {
  const on = prefs.sound !== false;
  audio.setEnabled(on);
  els.sound.textContent = on ? "Sound on" : "Sound off";
  els.sound.setAttribute("aria-pressed", String(on));
}

// ---------------------------------------------------------------- input

// The next column over that has a choice to make; stops at the ends.
function moveFocus(step) {
  for (let i = app.focus + step; i >= 0 && i < COLS.length; i += step) {
    if (columnOptions(COLS[i]).some((o) => !o.disabled)) {
      app.focus = i;
      break;
    }
  }
  syncFocusDom();
}

function moveOption(step) {
  const col = COLS[app.focus];
  const opts = columnOptions(col);
  let i = opts.findIndex((o) => o.on);
  for (let n = 0; n < opts.length; n++) {
    i = (i + step + opts.length) % opts.length;
    if (!opts[i].disabled) return setCall({ [col]: opts[i].id });
  }
}

function cycleList(items, onPick, step) {
  let i = items.findIndex((o) => o.on);
  if (i < 0) i = 0;
  for (let n = 0; n < items.length; n++) {
    i = (i + step + items.length) % items.length;
    if (!items[i].disabled) return onPick(items[i].id);
  }
}

function handleBuildKey(key, low, ev) {
  if (key === "ArrowLeft" || (key === "Tab" && ev.shiftKey)) {
    app.buildFocusCol = Math.max(0, app.buildFocusCol - 1);
    return syncFocusDom();
  }
  if (key === "ArrowRight" || key === "Tab") {
    app.buildFocusCol = Math.min(3, app.buildFocusCol + 1);
    return syncFocusDom();
  }
  if (app.buildFocusCol === 2) {
    const skill = customFormDef(app.call).skill;
    const focusRow = Math.min(app.buildFocusRow, Math.max(0, skill.length - 1));
    const sk = skill[focusRow];
    if (key === "ArrowUp") {
      app.buildFocusRow = (focusRow - 1 + skill.length) % skill.length;
      return syncFocusDom();
    }
    if (key === "ArrowDown") {
      app.buildFocusRow = (focusRow + 1) % skill.length;
      return syncFocusDom();
    }
    if (sk) {
      if (key === "[") return buildHandlers.stepDepth(sk.role, -1);
      if (key === "]") return buildHandlers.stepDepth(sk.role, 1);
      if (low === "i") return buildHandlers.flipBreak(sk.role);
      if (low === "u") return buildHandlers.moveRead(sk.role, -1);
      if (low === "j") return buildHandlers.moveRead(sk.role, 1);
    }
    const n = OPTION_KEYS.indexOf(key);
    if (n >= 0 && n < skill.length) {
      app.buildFocusRow = n;
      return syncFocusDom();
    }
    return;
  }
  const b = builderModel();
  if (app.buildFocusCol === 0) {
    if (key === "ArrowUp" || key === "ArrowDown") return cycleList(b.shells, buildHandlers.setShell, key === "ArrowDown" ? 1 : -1);
    const n = OPTION_KEYS.indexOf(key);
    if (n >= 0 && b.shells[n] && !b.shells[n].disabled) return buildHandlers.setShell(b.shells[n].id);
    return;
  }
  if (app.buildFocusCol === 1) {
    const list = b.designTab === "concept" ? b.concepts : b.designTab === "pair" ? b.frontPairs : b.runs;
    const pick = b.designTab === "concept" ? buildHandlers.pickConcept : b.designTab === "pair" ? buildHandlers.pickFront : buildHandlers.pickRun;
    if (key === "ArrowUp" || key === "ArrowDown") return cycleList(list, pick, key === "ArrowDown" ? 1 : -1);
    const n = OPTION_KEYS.indexOf(key);
    if (n >= 0 && list[n] && !list[n].disabled) return pick(list[n].id);
    return;
  }
  if (app.buildFocusCol === 3) {
    if (key === "ArrowUp" || key === "ArrowDown") return cycleList(b.protections, buildHandlers.setProtection, key === "ArrowDown" ? 1 : -1);
    const n = OPTION_KEYS.indexOf(key);
    if (n >= 0 && b.motions[n] && !b.motions[n].disabled) return buildHandlers.setMotion(b.motions[n].id);
  }
}

function skipAhead() {
  if (app.phase === "radio") {
    app.pre.skip();
    toLine();
  } else if (app.phase === "play") {
    for (let i = 0; i < 4000 && !app.play.tick(); i++);
    fieldSounds();
    whistle();
    if (app.film || app.phase === "tackle") skipAhead();
    else pic.snap();
  } else if (app.phase === "film") {
    for (let i = 0; i < 2000 && !app.film.step(DT); i++);
    showResult();
    pic.snap();
  } else if (app.phase === "tackle") {
    showResult();
    pic.snap();
  }
}

function onKey(ev) {
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const tag = ev.target && ev.target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA") return;
  audio.unlock();
  const key = ev.key;
  const low = key.length === 1 ? key.toLowerCase() : key;
  if (!els.overlay.hidden) {
    if (key === "Escape" && app.onCancelPick) {
      ev.preventDefault();
      return app.onCancelPick();
    }
    if (app.picking && /^[1-5]$/.test(key)) els.overlay.querySelectorAll(".pb-card")[Number(key) - 1].click();
    else if (app.onTryKey && (key === "1" || key === "2")) {
      ev.preventDefault();
      if (ev.repeat || performance.now() < app.enterGuardUntil) return;
      app.onTryKey(key);
    } else if (app.onOnsideKey && low === "o") {
      ev.preventDefault();
      if (ev.repeat || performance.now() < app.enterGuardUntil) return;
      app.onOnsideKey();
    } else if (low === "d" && app.onChalkKey) {
      ev.preventDefault();
      app.onChalkKey();
    } else if ((key === "Enter" || key === " ") && app.onEnter) {
      ev.preventDefault();
      if (!app.escCloses && (ev.repeat || performance.now() < app.enterGuardUntil)) return;
      app.onEnter();
    } else if (key === "Escape" && !app.picking && app.escCloses && app.onEnter) app.onEnter();
    return;
  }
  if (tag === "SELECT") {
    if (key === "Escape") ev.target.blur();
    return;
  }
  if (low === "v") return toggleView();
  if (low === "m") {
    prefs.sound = prefs.sound === false;
    savePrefs();
    return syncSound();
  }
  if (key === "?") return showHelp();
  if (key === "Escape") {
    if (app.pickSaveSlot) {
      app.pickSaveSlot = false;
      return refreshSheet();
    }
    return app.subs ? commonHandlers.subs() : app.chalkboard ? exitChalkboard() : showMenu();
  }
  if (app.phase === "radio" || app.phase === "play" || app.phase === "film" || app.phase === "tackle") {
    if (key === "Enter" || key === " ") {
      ev.preventDefault();
      if (ev.repeat) return;
      skipAhead();
    }
    return;
  }
  if (app.phase === "result") {
    if (low === "n") {
      const more = els.result.querySelector(".hc-more");
      if (more) {
        ev.preventDefault();
        more.open = !more.open;
      }
      return;
    }
    if (key === "Enter" || key === " ") {
      if (ev.target && ev.target.closest && ev.target.closest("summary")) return;
      ev.preventDefault();
      if (ev.repeat || performance.now() < app.enterGuardUntil) return;
      nextDown();
    }
    return;
  }
  if (app.phase !== "sheet") return;
  if (key.startsWith("Arrow") || key === "Tab" || key === " ") ev.preventDefault();
  if (app.subs) {
    const form = formDefOf(app.call);
    const slots = slotsOf(form);
    if (key === "ArrowLeft" || key === "ArrowRight") app.subs.idx = (app.subs.idx + (key === "ArrowRight" ? 1 : -1) + slots.length) % slots.length;
    else if (key === "ArrowUp" || key === "ArrowDown") {
      cycleSlot(app.team, form, slots[app.subs.idx].label, key === "ArrowDown" ? 1 : -1);
      saveGameProgress();
    } else if (low === "s" || key === "Enter") {
      if (key === "Enter") ev.preventDefault();
      app.subs = null;
    } else return;
    return refreshSheet();
  }
  // Global huddle / chalkboard shortcuts
  if (low !== "o") app.confirmTimeoutUntil = 0;
  if (key !== "Enter" && low !== "k" && low !== "p") {
    app.confirmRunoffUntil = 0;
    app.confirmRunoffAction = null;
  }
  const sv = SAVED_LOW.indexOf(low);
  if (app.pickSaveSlot && app.mode === "build") {
    if (sv >= 0) return saveToSlot(sv);
    if (low === "n") {
      app.pickSaveSlot = false;
      return refreshSheet();
    }
    return;
  }
  if (low === "d") return app.chalkboard ? exitChalkboard() : enterChalkboard();
  if (low === "b" && !app.chalkboard) return app.mode === "build" ? enterSheet() : enterBuild();
  if (low === "n" && app.mode === "build") return saveCurrentCustom();
  if (sv >= 0 && app.saved[sv]) return recallSavedSlot(sv);
  const q = QUICK_KEYS.indexOf(low);
  if (q >= 0 && app.quick[q] && !app.chalkboard) return sheetHandlers.quick(app.quick[q].key);
  if (key === "Enter") {
    ev.preventDefault();
    if (ev.repeat) return;
    if (document.activeElement && document.activeElement.tagName === "BUTTON") document.activeElement.blur();
    return app.chalkboard ? exitChalkboard() : send();
  }
  if (low === "f") return app.mode === "build" ? buildHandlers.flipDir() : setCall({ dir: -app.call.dir });
  if (low === "c" && !app.chalkboard) return commonHandlers.tempo();
  if (low === "s") return commonHandlers.subs();
  if (low === "o" && !app.chalkboard) return commonHandlers.timeout();
  if (low === "p" && !app.chalkboard) return kick("punt");
  if (low === "k" && !app.chalkboard) return kick("fg");
  if (low === "y" && app.sit && !app.chalkboard) return doSpike();
  if (low === "l" && app.sit && !app.chalkboard) return doKneel();

  if (app.mode === "build") return handleBuildKey(key, low, ev);

  if (key === "ArrowLeft" || (key === "Tab" && ev.shiftKey)) return moveFocus(-1);
  if (key === "ArrowRight" || key === "Tab") return moveFocus(1);
  if (key === "ArrowUp") return moveOption(-1);
  if (key === "ArrowDown") return moveOption(1);
  const n = OPTION_KEYS.indexOf(key);
  if (n >= 0) {
    const col = COLS[app.focus];
    const opt = columnOptions(col)[n];
    if (!opt || opt.disabled) return;
    setCall({ [col]: opt.id });
    // On to the next column that has a choice to make.
    if (app.focus < COLS.length - 1) moveFocus(1);
  }
}

function toggleView() {
  app.cam.mode = app.cam.mode === "all22" ? "broadcast" : "all22";
  els.view.textContent = app.cam.mode === "all22" ? "Broadcast" : "All-22";
}

window.addEventListener("keydown", onKey);
window.addEventListener("pointerdown", () => audio.unlock(), { passive: true });
els.chalkboard.addEventListener("click", (ev) => {
  ev.currentTarget.blur();
  if (!els.overlay.hidden && app.onChalkKey) return app.onChalkKey();
  if (app.chalkboard) exitChalkboard();
  else enterChalkboard();
});
els.sound.addEventListener("click", (ev) => {
  ev.currentTarget.blur();
  prefs.sound = prefs.sound === false;
  savePrefs();
  syncSound();
});
els.view.addEventListener("click", (ev) => {
  ev.currentTarget.blur();
  toggleView();
});
els.skip.addEventListener("click", (ev) => {
  ev.currentTarget.blur();
  audio.unlock();
  skipAhead();
});
$("[data-help]").addEventListener("click", (ev) => {
  ev.currentTarget.blur();
  showHelp();
});
$("[data-menu]").addEventListener("click", (ev) => {
  ev.currentTarget.blur();
  showMenu();
});
if (els.situations)
  els.situations.addEventListener("click", (ev) => {
    ev.currentTarget.blur();
    openSituationsPicker();
  });
const brandLink = $("a.brand");
if (brandLink) {
  brandLink.addEventListener("click", (ev) => {
    if (!app.game && !app.sit) return;
    ev.preventDefault();
    showMenu();
  });
}
window.addEventListener("pagehide", saveGameProgress);

// ---------------------------------------------------------------- loop

let last = performance.now();
let acc = 0;
let overlayFrames = 0;
function frame(now) {
  const dtReal = Math.min(0.1, (now - last) / 1000);
  last = now;
  const paused = !els.overlay.hidden;
  if (paused) {
    acc = 0;
  } else if (app.phase === "radio") {
    if (app.pre.step(dtReal)) toLine();
    app.grader.step();
  } else if (app.phase === "play") {
    const s = app.play.state;
    if (!app.hutSaid && s.phase === "presnap" && s.atLine) {
      const m = s.motion;
      const nearSnap =
        !m
          ? s.t - s.atLineT >= 0.75
          : m.type === "jet"
            ? m.progress > 0.65
            : m.done && m.doneT !== undefined && s.t - m.doneT >= (m.type === "shift" ? 0.65 : 0.25);
      if (nearSnap) {
        app.hutSaid = true;
        events.emit(EV.HUT, { text: "Hut!", n: 1, playClock: null, phase: "presnap" });
      }
    }
    app.grader.step();
    acc += dtReal;
    let done = false;
    while (acc >= DT && !done) {
      done = app.play.tick();
      acc -= DT;
    }
    fieldSounds();
    if (done) {
      acc = 0;
      whistle();
    }
  } else if (app.phase === "film") {
    app.grader.step();
    acc += dtReal;
    let done = false;
    while (acc >= DT && !done) {
      done = app.film.step(DT);
      if (!done) separateRunFilm(app.play.state, app.film);
      acc -= DT;
    }
    if (done) {
      acc = 0;
      audio.sfx("hit");
      showResult();
    }
  } else if (app.phase === "tackle") {
    app.grader.step();
    app.tackleT = (app.tackleT || 0) + dtReal;
    if (app.tackleT >= TACKLE_SETTLE || !shouldSettleTackle(app.play.state, pic.lookState())) showResult();
  } else if (app.phase === "result" && app.pendingGrade) {
    if (app.grader.step()) finalizePendingGrade();
  }
  const live = !!(app.play && app.phase !== "sheet");
  const state = live ? app.play.state : app.preview;
  // Behind an overlay the picture holds still once the active look has settled.
  overlayFrames = els.overlay.hidden || !pic.settled() ? 0 : overlayFrames + 1;
  if (overlayFrames > 20) return void requestAnimationFrame(frame);
  const dead = !!(state && state.phase === "dead" && app.phase === "result");
  const lead = paused ? 0 : app.phase === "play" || app.phase === "film" ? acc : 0;
  pic.draw({ state, call: app.call, theme: app.theme, live, dead, dt: dtReal, now: now / 1000, lead, paused });
  pic.cheer.level *= 0.99;
  requestAnimationFrame(frame);
}

pic.resize();
syncSound();
if (new URLSearchParams(location.search).has("debug")) window.hcApp = app;
const urlSit = new URLSearchParams(location.search).get("situation");
if (urlSit && getSituation(urlSit)) {
  startSituationMode(urlSit);
} else if (bookId()) {
  if (!restoreGameProgress(bookId())) startGame();
} else pickBook();
requestAnimationFrame(frame);
