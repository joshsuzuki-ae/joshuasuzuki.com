// QB1 from the quarterback's eyes. The same Daily, engine, game flow, call
// language, voices and 3D world as the main game (../../js), seen from
// inside the helmet, with the depth first person adds turned on in the
// engine: pointing the Mike and sliding the protection, the scramble, the
// full call. This file is what is first person's own: its inputs, its HUD
// and its frame loop.
import { DT, command, mikeCandidates } from "../../js/sim/engine.js";
import { asPlayed, calledBack, holdForFlag } from "../../js/gameday/screen-picture.js";
import { killWord, codeFor } from "../../js/sim/audible-codes.js";
import { KNOBS } from "../../js/sim/knobs.js";
import { cos, sin } from "../../js/sim/math.js";
import { createGame, startSnap, buildScenario, dailyNumber, gameGrade, rollWeather } from "../../js/sim/game.js";
import { createRng } from "../../js/sim/rng.js";
import { CENTER_X, FIELD_WIDTH, downLabel } from "../../js/sim/field.js";
import { CONCEPTS, fitPlayName } from "../../js/sim/offense.js";
import { passerRating, bandOf, playText, dayCeiling } from "../../js/sim/grading.js";
import { PLAYBOOKS } from "../../js/sim/playbooks.js";
import { resolveTheme, situationRoad } from "../../js/render/teams.js";
import { situationLine, resultCard } from "../../js/ui/panels.js";
import { h, kbd, clear } from "../../js/ui/dom.js";
import { SLOW_BUILD_MS, slowBuildSheet } from "../../js/ui/slow-build.js";
import { createOracle } from "../../js/app/oracle-client.js";
import { createFpSound, CREDITS as SOUND_CREDITS } from "./audio/index.js";
import { createGameEvents } from "../../js/app/game-events.js";
import { endTiming, sackerOf, withoutRecords } from "./interface/contact-flow.js";
import { wireSound } from "../../js/app/sound-wiring.js";
import { createSnapFlow, mark, checkdownBack, snapArmed, snapPlayName } from "../../js/app/snap-flow.js";
import { createDailyClock, createDaySync } from "../../js/app/daily-clock.js";
import { MAX_FG_DIST, SPIKE_SET_TIME, fieldGoal, spotText } from "../../js/sim/series.js";
import { createSituationsController } from "../../js/app/situations-flow.js";
import { situationScorebug, updateSituationClockHud, situationSideCard, situationClockTools } from "../../js/ui/situations-ui.js";
import { shippedFirstSnap, hasShippedDay } from "../../js/app/first-snaps.js";
import { createTendencies } from "../../js/app/tendencies.js";
import { lineProgress } from "../../js/app/call-flow.js";
import { BRAND } from "../../js/brand.js";
import { createPicture, LEVELS, CREDITS as WORLD_CREDITS } from "./picture.js";
import { createWeight, leanFor } from "../../js/gameday/weight.js";
import { nextGate, creditsWith, nextLevel, createNextPacer, createSplitGovernor, createNextPicture } from "./picture-next.js";
import { createShakeSetting } from "./camera/shake-setting.js";
import { createStill } from "./camera/shake-still.js";
import { laneOn, laneKeeps, laneHides } from "./camera/head-turn-lane.js";
import { createTurnSetting, turnAsked } from "./camera/head-turn-setting.js";
import { createTurnTags } from "./camera/head-turn-tags.js";
import { createView, updateView, ballAhead, cameraOf, stopShake, headTurn, sideOf, aimedReceiver, eligible, huddleSpot, watchingSnap, snapDuration, SNAP_TIME, separateMarks, createStateOverlay, seriesDeadState, replayViewState, clearNearLens, restoreNearLens, clamp, LOOK_LIMIT, TALL, FAKE_TURN, isSack, sidelineCamera, sitSnapCamera, inVisionCone, skyMark, nearestMark, pickVisibleTarget, angleDiff, lensFor, thumbDown, thumbMove, isTap, pressedButton, sideOfEdge, edgeColumn, placeChips, tappedMan, createMouseLook, anchorMouseLook, openingYaw, escapeYaw, uprightness, playFootprint, frontalRush, flightScale } from "./view.js";
import { yardageState } from "./yardage.js";
import { createIncompleteTail } from "./incompletion-tail.js";
import { createSidelineDrift } from "./camera/sideline.js";
import { createCarryOn, glidesIn } from "./camera/carry-on.js";
import { replayAngles, connectReplay, roomOf } from "./camera/replay.js";
import { nextMike, aimedMike, protectionCalls, protectionLine } from "./line.js";
import { createPocket, openChoice, closeChoice, backOut, decidedAt, tickPocket, pocketMoves, canManualMove, canPull, ownExit, pressWasd, wasdVector } from "./pocket.js";
import { createPlayCard, playDiagram, renderPlayCard } from "./play-card.js";
import { createMeter, createGovernor } from "./perf.js";
import { createPacing, pacingMode } from "./weight/pacing.js";
import { restPicture } from "./weight/rest.js";
import { createTapeRoom } from "./interface/tape-room.js";
import { createScoreboard } from "./scoreboard/index.js";
import { createAftermath } from "./motion/aftermath.js";
import { endHold, createHoldDrift } from "./camera/down-hold.js";
import { createDownRoom } from "./camera/down-room.js";
import { justCrossed } from "./controls/footing/line.js";
import { withRecording } from "./motion/tape-recording.js";
import { createFrameClock } from "../../js/gameday/interpolate.js";
import { createEyesWatch, watchEyes, eyesLine } from "./eyes.js";
import { SNAP_OPTIONS, linesShown } from "./options.js";
import { installControls, loadControlStyles } from "./controls/api.js";
import { createGuide } from "./controls/guide.js";
import { createInput, OVER_UI } from "./controls/input.js";
import { attachControls } from "./controls/host.js";
import { draggedOff, insideRect, tappedBody } from "./controls/aim.js";
import { createStick } from "./controls/stick.js";
import { keepsThroughTuck } from "./controls/footing/feet.js";
import { choiceMove, lineRefusal, throwRefusal } from "./controls/moves.js";
import { createSkipGuard } from "./controls/skip-guard.js";
import { keyCode, throwCode, ownsEnter } from "./controls/keys.js";
import { loadVerdicts, shippedDailies, startAtOnce, firstSnapFor, keyIsHere, snapIsKept } from "./first-key.js";
import { savedDailyFor, saveDailyResume, clearDailyResume, applyDailyResume } from "./resume.js";
import * as tv from "./menus/index.js";
import { ALL as SITUATIONS, byId as situationWords, teamLook } from "./situation-words.js";
import { screenPractice, practiceGuideParams, practiceKeeps } from "./screen-practice.js";
import { createInterfaceInput } from "./interface/input.js";
import { createLayout } from "./hud/kit.js";

import * as hudPresnap from "./hud/presnap.js";

import * as hudTags from "./hud/tags.js";

import * as hudResult from "./hud/result.js";
import { createStillLoops } from "./hud/still-loops.js";
import { putText } from "./hud/text.js";
import { markLean } from "./hud/lean-mark.js";

import * as hudLive from "./hud/live.js";

const $ = (sel) => document.querySelector(sel);
const params = new URLSearchParams(location.search);
const practice = screenPractice(params);
const stage = $("[data-stage]");
let canvas = $("[data-canvas]");
// What listens on the canvas moves with it when a lost picture gets a new one.
const canvasListeners = [];
function onCanvas(type, fn, opts) {
  canvasListeners.push([type, fn, opts]);
  canvas.addEventListener(type, fn, opts);
}
const panel = $("[data-panel]");
const actions = $("[data-actions]");
const overlay = $("[data-overlay]");
const hudTl = $("[data-hud-tl]");
const hudTr = $("[data-hud-tr]");
const hudCenter = $("[data-hud-center]");
const bark = $("[data-bark]");
const radio = $("[data-radio]");
const radioText = $("[data-radio-text]");
const radioMeta = $("[data-radio-meta]");
const lowerThird = $("[data-lower]");
const tapeCaption = $("[data-tape]");
const perfEl = $("[data-perf]");
const marksEl = $("[data-marks]");
const helmetEl = $("[data-helmet]");
const sitBoard = $("[data-sit-board]");
const playEl = $("[data-play]");
const choiceEl = $("[data-choice]");
const all22El = $("[data-all22]");
const edges = { left: $("[data-edge-left]"), right: $("[data-edge-right]"), back: $("[data-edge-back]") };
const bottomEl = $("[data-bottom]");
const topbarEl = $(".fp-topbar");
const yardageEl = $("[data-yardage]");
const ydNumEl = h("span", { class: "fp-yd-num" });
const ydUnitEl = h("span", { class: "fp-yd-unit" });
const ydTagEl = h("div", { class: "fp-yd-tag" });
if (yardageEl) yardageEl.append(h("div", { class: "fp-yd-main" }, ydNumEl, ydUnitEl), ydTagEl);
let previewDirty = true;
// Asks for a frame of the picture, waking the loop if it sleeps (weight/pacing.js).
let wakeFrames = () => {};
const redrawSoon = () => ((previewDirty = true), wakeFrames());

// What the top strip and the buttons take off each side of the picture
// (including safe-area insets on phones): the throw chips stay clear.
const clearOf = { left: 12, right: 12, top: 44, bottom: 56 };
// On a tall desktop window the HUD grows with it. What is measured on screen
// is handed back to the stylesheet in the HUD's own, unscaled pixels.
let hudScale = 1;
function syncHudScale() {
  const z = !app.touch && window.innerHeight > 900 && window.innerWidth >= 1400 ? Math.min(1.4, 1 + (window.innerHeight - 900) / 720) : 1;
  if (z === hudScale) return;
  hudScale = z;
  stage.style.setProperty("--z", z.toFixed(3));
  stage.classList.toggle("grown", z > 1);
}
function syncBottomClearance() {
  syncHudScale();
  const all = stage ? stage.getBoundingClientRect() : null;
  if (topbarEl && all) {
    const bar = topbarEl.getBoundingClientRect();
    const topH = Math.ceil(bar.bottom - all.top);
    if (topH > 0) {
      stage.style.setProperty("--fp-top", `${Math.ceil(topH / hudScale)}px`);
      clearOf.top = topH;
    }
    if (bar.width > 0) {
      clearOf.left = Math.max(0, bar.left - all.left);
      clearOf.right = Math.max(0, all.right - bar.right);
    }
  }
  const active = all22El && !all22El.hidden ? all22El : bottomEl;
  if (!active || !all) return;
  const at = active.getBoundingClientRect();
  const h = Math.ceil(at.height);
  if (h > 0) stage.style.setProperty("--fp-bot", `${Math.ceil(h / hudScale)}px`);
  clearOf.bottom = h > 0 ? Math.max(0, all.bottom - at.top) : 12;
}
if (typeof ResizeObserver === "function") {
  const ro = new ResizeObserver(syncBottomClearance);
  if (topbarEl) ro.observe(topbarEl, { box: "border-box" });
  if (bottomEl) ro.observe(bottomEl, { box: "border-box" });
  if (all22El) ro.observe(all22El, { box: "border-box" });
}
const hudLayout = createLayout(stage);

document.title = `${BRAND.name}: first person`;

// First person keeps its own settings and scores, and only reads the main
// game's playbook and colors.
const STORE = "qb-fp:v1";
const MAIN_STORE = "qb-game:v1";
function readStore(key) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}
const prefs = readStore(STORE);
const shared = readStore(MAIN_STORE);
const daySync = createDaySync(prefs, STORE, { maps: ["daily", "dailyResume"] });
function savePrefs() {
  try {
    daySync.save();
  } catch {
    /* private mode */
  }
}

// The playbook and call language default to the main game's.
if (PLAYBOOKS[params.get("book")]) prefs.playbook = params.get("book");
else if (!PLAYBOOKS[prefs.playbook] && PLAYBOOKS[shared.playbook]) prefs.playbook = shared.playbook;
if (!prefs.terminology && shared.terminology) prefs.terminology = shared.terminology;

const fpSound = createFpSound({ params });
const audio = fpSound.audio;
// One whistle gate for every path (sound-wiring EV.WHISTLE + Situations clock
// events) so a live play ending in a defensive timeout never fires two whistles.
let lastWhistleAt = -1000;
let catchPlayedFor = null;
const rawSfx = audio.sfx.bind(audio);
audio.sfx = (name, opts) => {
  if (name === "whistle" || name === "whistleShort") {
    const t = clock.now() + ((opts && opts.delay) || 0) * 1000;
    if (Math.abs(t - lastWhistleAt) < 120) return;
    lastWhistleAt = t;
  } else if (name === "catch") {
    if (catchPlayedFor && catchPlayedFor === app.state && app.state.phase === "dead") return;
    catchPlayedFor = app.state;
  }
  return rawSfx(name, opts);
};
audio.whistle = () => audio.sfx("whistle");
// The clips are 2.4 MB, as much as the field itself, so a press in the menu
// only unlocks the sound: they are fetched when a game is started, or once
// the field and its players are in.
const loadClips = audio.load;
const clips = { due: false, wanted: false };
audio.load = () => {
  clips.wanted = true;
  return clips.due ? loadClips() : Promise.resolve(false);
};
function clipsDue() {
  if (clips.due) return;
  clips.due = true;
  if (clips.wanted && audio.enabled) loadClips();
}
const events = createGameEvents();
const wired = wireSound(events, audio, fpSound.wiring);
// Today, which moves on at midnight (rollDay). A game keeps the day it began on.
const dailyClock = createDailyClock({ pinned: params.get("date") });
let dateKey = dailyClock.today();
const gameDay = (g) => (g && g.options && g.options.dateKey) || dateKey;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

// The game's clock and timers, which the shared flow runs on too. A
// frame-by-frame capture (see the debug hook at the bottom) steps it by
// hand, so barks and banners stay on screen as long as a real session's.
const clock = {
  at: performance.now(),
  manual: false,
  timers: [],
  now: () => (clock.manual ? clock.at : performance.now()),
  later(fn, ms) {
    const t = { at: clock.now() + ms, fn };
    if (clock.manual) clock.timers.push(t);
    else t.id = setTimeout(() => { try { fn(); } finally { wakeFrames(true); } }, ms);
    return t;
  },
  cancel(t) {
    if (!t) return;
    clearTimeout(t.id);
    t.fn = null;
  },
};
const { later, cancel } = clock;
function runTimers() {
  if (!clock.timers.length) return;
  const due = clock.timers.filter((t) => t.at <= clock.at);
  clock.timers = clock.timers.filter((t) => t.at > clock.at);
  for (const t of due) if (t.fn) t.fn();
}

// The flow's state lives here too (see ../../js/app/snap-flow.js).
const app = {
  game: null,
  state: null,
  scenario: null,
  flow: null,
  huddle: false,
  paused: true,
  lastEntry: null,
  frames: [],
  replay: null,
  theme: null,
  // First person's own.
  deadAt: null,
  postPlay: null,
  gradeWait: null,
  keyWait: 0,
  look: { yaw: 0, pitch: 0 },
  lookSource: "mouse",
  held: { left: false, right: false, up: false, down: false },
  wasd: { left: false, right: false, up: false, down: false },
  wasdSent: false,
  wasdLastX: 0,
  wasdLastY: 0,
  mouse: { nx: 0, ny: 0 },
  mouseLook: createMouseLook(),
  // Where the head is easing to by itself (the opening look, an escape), until he steers.
  ease: null,
  aimId: null,
  aimMikeId: null,
  pocket: createPocket(),
  eyesWatch: createEyesWatch(),
  menu: null,
  drawer: null,
  drawerEl: null,
  breakdownOpen: false,
  throwPill: null,
  visibleTargets: [],
  // Where the world drew the QB's eyes last frame, and the way his head faced.
  eye: null,
  head: null,
  sacker: null,
  qbHidden: false,
  eyeOff: null,
  cut: true,
  // Played with thumbs: a phone or a tablet, or a screen that has been touched.
  touch: false,
};

// Unified first-person controls: free mouse look + click/hold receiver throwing
// alongside full keyboard hotkeys (retiring the split keys/mouse schemes).
const LOB_HOLD_MS = 260;
const THUMB_LOB_HOLD_MS = 260;
let holdThrow = null;
let all22Dragging = false;
let replaySpeed = 1;
const camPref = () => (prefs.cam === "sky" ? "sky" : "helmet");
const controls = installControls({ device: () => (app.touch ? "touch" : "desktop") });
loadControlStyles();

// ---------------------------------------------------------------- picture

const QUALITY_LEVEL = { high: 0, medium: 2, low: 3 };
let qualityOverride = params.get("quality");
const quality = () => qualityOverride || prefs.quality || "auto";
let helmetOverride = params.get("helmet");
const weight = createWeight(leanFor(quality(), params.get("weight")));
const helmetOn = () => (helmetOverride !== null ? helmetOverride !== "0" : prefs.helmet !== false);
const fixedLevel = params.has("level") ? Number(params.get("level")) : null;
// ?players=drawn and ?motion=eased, as in the main game.
let picture = null;
const view = createView();
const shakeSetting = createShakeSetting({ calm: reduceMotion, asked: params.get("shake"), changed: redrawSoon });
// ?eyes=tall: in the pocket the view sits over his eyes, to see his
// receivers over his own line (TALL in view.js). Without it, his own eyes.
TALL.on = params.get("eyes") === "tall";
const ctl = controls.settings.values;
const turnSetting = createTurnSetting({ calm: reduceMotion, asked: params.get("turn") });
const input = createInput({ app, view, values: ctl, now: clock.now, manual: () => clock.manual });
input.syncHold(stage);
controls.onChange(() => input.syncHold(stage));
const uiInput = createInterfaceInput({ app, overlay, now: clock.now });
const stick = createStick(stage);
// ?fake=turn: on under-center play action, turn the helmet to the back at the
// fake and back downfield (FAKE_TURN in view.js). Without it, eyes stay downfield.
FAKE_TURN.on = params.get("fake") === "turn";
const meter = createMeter();
// A software renderer (no GPU) starts at the lowest level; a real one at the top.
const paced = { start: fixedLevel ?? 0, enabled: quality() === "auto" && fixedLevel === null, levels: LEVELS.length };
// ?gfx=new: the new renderer where it can draw the game (picture-next.js).
const gfx = nextGate(location.search);
const CREDITS = [...creditsWith(gfx, WORLD_CREDITS), ...SOUND_CREDITS];
const governor = gfx
  ? createSplitGovernor(createGovernor(paced), createNextPacer({ enabled: paced.enabled, start: nextLevel(quality(), fixedLevel) ?? 0, onTooSlow: () => gfx.tooSlow(), past: gfx.past }), () => !!(picture && picture.isNew), () => !picture.building && !previewDirty && !pendingCloseOverlay)
  : createGovernor(paced);


function preparePicture(snap = null, list = false) {
  if (!gfx || !picture || !app.theme) return;
  if (governor.end()) applyScale();
  picture.prepare(app.theme, snap, list);
  firstFrameState = null;
  previewDirty = true;
  // Holds the game until the first frame of this world is drawn.
  queueMicrotask(() => { if (app.state && overlay.hidden && !stageReady() && !clock.manual) closeOverlay(); });
}
function swapCanvasFor(old) {
  const fresh = old.cloneNode(false);
  fresh.removeAttribute("width");
  fresh.removeAttribute("height");
  old.replaceWith(fresh);
  canvas = fresh;
  for (const [type, fn, opts] of canvasListeners) canvas.addEventListener(type, fn, opts);
  return fresh;
}
function createGfxPicture(c, opts) {
  return createNextPicture(c, { calmCrowd: true, cheerCrowd: false, ...opts }, {
    gate: gfx,
    quality,
    weight,
    swap: swapCanvasFor,
    onReady: redrawSoon,
    live: () => app.state,
    onBroken() { pictureLost(); },
    onSwap(which, choice) {
      governor.next.clear();
      if (which === "current") governor.today.level = fixedLevel ?? (quality() === "auto" ? (picture.software ? LEVELS.length - 1 : governor.today.level) : QUALITY_LEVEL[quality()] ?? 0);
      firstFrameState = null;
      app.eye = app.head = app.sacker = app.eyeOff = null;
      app.cut = true;
      applyScale();
      // Taken away mid-game: wait for today's players as after a Resume.
      if (which === "current" && (choice.reason === "context-lost" || choice.reason === "draw-failed")) {
        cancelHoldThrow();
        clearWasd(true);
        queueMicrotask(() => { if (app.state && overlay.hidden) closeOverlay(); });
      }
    },
  });
}

function applyScale() {
  if (!picture) return;
  const r = stage.getBoundingClientRect();
  picture.resize(r.width, r.height, Math.min(window.devicePixelRatio || 1, 2), governor.level);
  redrawSoon();
  syncBottomClearance();
}
window.addEventListener("resize", applyScale);

function setQuality(q) {
  qualityOverride = null;
  prefs.quality = q;
  savePrefs();
  weight.set(leanFor(q, params.get("weight")));
  governor.enabled = q === "auto" && fixedLevel === null;
  if (q !== "auto") governor.level = QUALITY_LEVEL[q];
  if (gfx && q !== "auto") {
    governor.today.level = QUALITY_LEVEL[q];
    governor.next.level = nextLevel(q, null);
    governor.next.clear();
  }
  applyScale();
}

// ---------------------------------------------------------------- the game flow

// The depth first person turns on in the shared engine (options.js), always
// with playerEyes enabled for unified mouse look and eye-discipline throws.
const snapOptions = { ...SNAP_OPTIONS, playerEyes: true };
// Which first snaps keep their place under those options, and the
// replacements of those that don't (first-key.js); null until the file is
// read, and when it can't be used. A game started before the file is read
// waits for it behind the box the flow shows while it builds the Daily (so
// Play can't be pressed twice), but never longer than VERDICTS_WAIT_MS: past
// that it starts as it would with no file. The cap is long because the page
// is busy with the world's first draw while the file comes in (3 s in
// software): a cap that runs out during that draw wins the race against a
// file already there.
let verdicts = null;
let verdictsIn = false;
const verdictsRead = loadVerdicts().then((v) => {
  verdicts = v;
  verdictsIn = true;
});
const VERDICTS_WAIT_MS = 10000;

// The same five snaps as the main game's Daily. Passed to the flow with the
// game, the options above get each snap its own answer key.

function themeFor(game) {
  if (game && game.mode === "situation" && game.situation) {
    return resolveTheme({
      team: game.situation.offense,
      opponent: game.situation.defense,
      playbook: flow.currentBook(),
      seedKey: game.situation.id,
      kickoff: params.get("kickoff") || shared.kickoff,
      weather: game.weather,
      road: !!game.road,
    });
  }
  return resolveTheme({ team: shared.team, playbook: flow.currentBook(), seedKey: game.seedKey, kickoff: params.get("kickoff") || shared.kickoff, weather: game.weather, road: !!game.road });
}

const sitHooks = {
  onBeforeSnap: () => sitCtrl && sitCtrl.onBeforeSnap(),
  tickPresnap: (dt) => sitCtrl && sitCtrl.tickPresnap(dt),
  applyCommandCost: (d) => sitCtrl && sitCtrl.applyCommandCost(d),
  onSnapCompleted: (e) => {
    app.appliedFor = app.state;
    return sitCtrl && sitCtrl.onSnapCompleted(e);
  },
};

const flow = createSnapFlow({
  app,
  events,
  oracle: createOracle({ onDemand: true }),
  shippedDaily: shippedDailies(verdictsRead.then(() => verdicts)),
  sitHooks,
  prefs,
  savePrefs,
  syncPrefs: daySync.pull,
  // First person's snaps stay out of the main game's quarterback comparison.
  tendencies: createTendencies(null),
  dateKey,
  clock,
  // The Daily's first snap as shipped for the date: the game starts on it
  // (the same snap the worker draws) and keys it under its own options.
  shippedFirst: async (day, book) => {
    await verdictsRead;
    if (verdicts && !verdicts.dates.has(day)) return null;
    return shippedFirstSnap(day, book);
  },
  ui: {
    refresh: () => refreshAll(),
    closeMenu: () => closeMenu(),
    loading: (text) => showLoading(text, true),
    loaded: () => closeOverlay(),
    gameReady(game) {
      // A first snap known to keep its place starts at once and is keyed
      // while the call comes in; any other waits for its key as before.
      startAtOnce(game, verdicts);
      if (pendingResume) {
        applyDailyResume(game, pendingResume);
        pendingResume = null;
      }
      app.theme = themeFor(game);
      preparePicture(game.scenarios && game.scenarios[game.index || 0]);
      stage.classList.toggle("is-situation", false);
      if (!game.options.snapOptions || (game.keyed && game.keyed[game.index])) closeOverlay();
      buildDots();
    },
    summary: () => (isSituation() ? showSituationSummary() : showPostgame()),
    shareText: (g) => shareText(g),
    snapStarting() {
      hudCenter.hidden = true;
      liveHud.calmRush();
      lowerThird.hidden = true;
      tapeCaption.hidden = true;
      closeAll22Bar();
      clearBark();
      cancelHoldThrow();
      closeDrawer();
      app.deadAt = null;
      app.postPlay = null;
      app.gradeWait = null;
      app.keyWait = 0;
      catchPlayedFor = null;
      app.aimId = null;
      app.aimMikeId = null;
      app.breakdownOpen = false;
      app.throwPill = null;
      app.visibleTargets = [];
      app.pocket = createPocket();
      clearWasd(false);
      app.eyesWatch = createEyesWatch();
      playCard.open();
      playKey = "";
      syncPlayCard();
      app.eye = app.head = app.sacker = null;
      app.qbHidden = false;
      app.eyeOff = null;
      prevLineK = 1;
      viewCtx.eye = viewCtx.head = viewCtx.sacker = null;
      app.sitSnap = null;
      app.sideline = null;
      stage.classList.remove("sideline", "live-hud");
      if (sitBoard) sitBoard.hidden = true;
      app.cut = true;
      app.look.yaw = 0;
      app.look.pitch = 0;
      app.mouse.nx = 0;
      app.mouse.ny = 0;
      app.mouseLook = createMouseLook();
      app.mouseLook.held = true;
      app.ease = null;
      input.reset();
      replaySpeed = 1;
      if (app.touch) app.lookSource = "touch";
      view.mode = camPref();
      view.snapped = true;
      syncCamButton();
    },
    snapStarted() {},
    bark: (text) => showBark(text, 1500, barkKind(text)),
    banner: (text, tone) => {
      playBanner = text !== "Delay of game";
      if (!(playBanner && postPlayAll22Active())) showPlayBanner(text, tone);
    },
    shake(amount) {
      if (!reduceMotion.matches) view.shake = amount;
    },
    cheer() {},
    lowerThird: (entry) => {
      if (overlayName === "slow" && gradePending(app.state)) closeOverlay();
      if (app.state && app.state.phase === "dead" && !app.sitSnap && !app.sideline && !app.replay) {
        lowerThird.hidden = true;
        refreshAll();
      } else showLowerThird(entry);
    },
    playRunBeforeGrade: true,
    playPostFilmBeforeGrade: true,
    createPostFilm(s, meta) {
      return createIncompleteTail(s, meta);
    },
    onFilmEnd(s) {
      if (!s || !s.incompleteTail) return;
      app.deadAt = clock.now();
      deadPhaseAt = app.deadAt;
      enterPostPlayAll22(s);
    },
    deferSettle(s, settle) {
      if (s && s.incompleteTail) return false;
      if (app.sitSnap || app.sideline || app.replay || app.loopReplay || app.lastEntry || gradePending(s)) return false;
      const timing = endTiming(s);
      if (!(timing.replay > 0)) return false;
      if (app.postPlay && app.postPlay.state === s) {
        if (app.postPlay.settled) return false;
        app.postPlay.settle = settle;
        return true;
      }
      app.postPlay = {
        state: s,
        elapsed: 0,
        whistleAt: timing.whistle,
        replayAt: timing.replay,
        settled: false,
        hitPlayed: false,
        settle,
      };
      return true;
    },
    dots: () => buildDots(),
    replayStarted() {
      app.postPlay = null;
      hudCenter.hidden = true;
      lowerThird.hidden = true;
      closeAll22Bar();
      view.mode = "sky";
      view.snapped = true;
      app.cut = true;
      syncCamButton();
    },
    tape(beat) {
      resultHud.onTape(beat);
    },
    radio: {
      call: (f) => showCaption(f.script.lines, f.lineReplay ? "Replay" : f.replaying ? "Replay · clock held" : "Coordinator", false),
      relay: (f) => showCaption(f.relay.lines, "QB · huddle", true),
      said: (n) => liveHud.said(n),
      cut: () => liveHud.cut(),
      hide: () => (radio.hidden = true),
    },
  },
});

let suppressSitBarkAudio = false;
let suppressSitBannerAudio = false;
let deadPhaseAt = -1000;

function incompletionTailActive(s = app.state) {
  return !!(app.runFilm && s && s.incompleteTail && s.incompleteTail.active);
}

function enterPostPlayAll22(s) {
  if (!s || app.sitSnap || app.sideline || app.runFilm) return;
  app.postPlay = null;
  cancelHoldThrow();
  closeDrawer();
  closeMenu();
  playCard.close();
  closeChoice(app.pocket);
  clearWasd(false);
  if (!sitNews) clearBark();
  radio.hidden = true;
  lowerThird.hidden = true;
  stage.classList.remove("live-hud");
  edges.left.style.opacity = "0";
  edges.right.style.opacity = "0";
  edges.back.style.opacity = "0";
  app.breakdownOpen = false;
  app.eye = app.head = app.sacker = null;
  app.eyeOff = null;
  viewCtx.eye = viewCtx.head = viewCtx.sacker = null;
  view.mode = "sky";
  view.snapped = true;
  app.cut = true;
  helmetEl.classList.add("off");
  if (awaitsGrade(s)) app.gradeWait = { state: s, waited: 0 };
  else if (!app.replay && app.frames.length > 0) {
    flow.startLoopReplay({ speed: replaySpeed });
    holdReplayEnd(s);
  }
  syncCamButton();
}

// Start the All-22 replay held on the play's end spot for yardage-bearing
// plays so the final yardage and turf mark stay visible without jumping back
// to t=0 on cutover (crucial on sacks and fast plays that cut right to All-22).
function holdReplayEnd(s) {
  const lp = app.loopReplay;
  const r = s && asPlayed(s.result);
  if (!lp || !r || !app.frames.length) return;
  if (r.kind !== "complete" && r.kind !== "run" && r.kind !== "scramble" && r.kind !== "sack") return;
  flow.setLoopTime(lp.duration);
  lp.hold = endHold(r, !!(picture && picture.isNew));
}

// The new renderer's ball (gfx/anim/ball.js) is told how a replayed play
// ended, and may keep the replay on its last frame for longer.
const ballHooks = () => (picture && picture.isNew && picture.world?.world?.parts?.ball?.userData) || null;
function tellBall(s, replaying) {
  const hooks = ballHooks();
  if (!hooks || !hooks.replayed) return;
  try { hooks.replayed(s, replaying ? s.result || null : null, replaying ? app.loopReplay : null); } catch (err) { console.warn(err); }
}

// A quick throw or a sack right after a call at the line can be over before
// the oracle has keyed the snap. The grade, and on a situation the down and
// the clock, come with that key, so until it lands the last frame of the
// play stays up, the bar says it is grading, and the next snap waits: moving
// on would throw the play away, and the replay would put the men back at the
// snap before the spot was marked.
const GRADE_WAIT_MAX = 12; // seconds; past it the oracle is not coming, and a situation can go on without the grade
const GRADE_WAIT_LONG = 3; // seconds; past it the bar says it is still at it, so the wait doesn't look stuck
function awaitsGrade(s) {
  if (app.lastEntry || app.replay || app.runFilm || !s.result || s.result.kind === "delay") return false;
  return !(app.game && (app.game.recap || app.game.specialResult));
}
const gradePending = (s) => !!app.gradeWait && app.gradeWait.state === s;
function tickGradeWait(s, dtReal) {
  const w = app.gradeWait;
  if (!w) return;
  w.waited += dtReal;
  if (w.state === s && s.phase === "dead" && awaitsGrade(s) && !(isSituation() && w.waited >= GRADE_WAIT_MAX)) {
    if (!w.long && w.waited >= GRADE_WAIT_LONG) {
      w.long = true;
      refreshAll22Bar();
    }
    if (!isSituation() && !w.slowShown && w.waited >= SLOW_BUILD_MS / 1000) {
      w.slowShown = true;
      const reset = () => {
        w.waited = 0;
        w.slowShown = false;
      };
      showSlowBuild("Still grading…", { onRetry: () => (reset(), closeOverlay()), onLeave: reset });
    }
    return;
  }
  app.gradeWait = null;
  if (w.state !== s || s.phase !== "dead" || app.replay || app.runFilm || app.sitSnap || app.sideline) return;
  if (app.frames.length > 0) {
    flow.startLoopReplay({ speed: replaySpeed });
    holdReplayEnd(s);
  }
  refreshAll();
}

function settlePostPlay(pp) {
  if (!pp || pp.settled) return;
  pp.settled = true;
  clearBark();
  const fn = pp.settle;
  pp.settle = null;
  if (fn) fn();
}

function finishPostPlay(now = clock.now()) {
  const pp = app.postPlay;
  if (!pp) return false;
  app.postPlay = null;
  settlePostPlay(pp);
  const s = app.state;
  if (s && s === pp.state && s.phase === "dead" && !app.paused && !app.replay && !app.sitSnap && !app.sideline && !app.runFilm) {
    deadPhaseAt = now;
    enterPostPlayAll22(s);
    refreshAll();
  }
  return true;
}

function tickPostPlay(s, dtReal, now) {
  const pp = app.postPlay;
  if (!pp) return;
  if (pp.state !== s || s.phase !== "dead" || app.replay || app.sitSnap || app.sideline || app.runFilm) {
    app.postPlay = null;
    return;
  }
  pp.elapsed += dtReal;
  const r = asPlayed(s.result);
  if (!pp.hitPlayed && pp.elapsed >= 0.12 && r && !r.td && !r.oob && (r.kind === "complete" || r.kind === "int" || r.kind === "run" || (r.kind === "scramble" && r.by))) {
    pp.hitPlayed = true;
    if (audio.enabled) audio.sfx("hit");
  }
  if (!pp.settled && pp.elapsed >= pp.whistleAt) {
    holdForFlag(pp, s.result);
    settlePostPlay(pp);
    refreshAll();
  }
  if (pp.elapsed >= pp.replayAt) {
    finishPostPlay(now);
  }
}

function sitWhistle(kind = "whistle") {
  if (!audio.enabled) return;
  audio.sfx(kind);
}

function sitOffenseHome() {
  return !(app.game && app.game.road);
}

// A clock move or a kick ends whatever was being said on this down.
let sitReactTimer = null;
function sitHush() {
  cancel(sitReactTimer);
  sitReactTimer = null;
  if (audio.enabled) audio.stopPlayCall?.();
}

// The foot meeting the ball.
function sitKick(kind) {
  audio.kick(kind);
}

// The new renderer draws the kicked ball (gfx/football/kick.js).
const sitWorld = () => (picture && picture.isNew && picture.world?.world) || null;
const sitKicks = () => sitWorld()?.parts?.ball?.userData.kicks || null;
let sitKickSeen = null;
// While a kicked ball is up, the score bug and the stadium's screens may
// keep what they showed before it. Leaving the view, a replay, or six
// seconds of play end that whatever the kick does.
let sitKept = null;
function sitKeepScores(game, board) {
  sitFreeScores();
  const kept = (sitKept = { game, board, view: null, left: 6000, timer: null });
  const free = () => { if (sitKept === kept) sitFreeScores(); };
  const watch = () => {
    if (!app.paused) kept.left -= 100;
    if (kept.left <= 0) free();
    else if (sitScoresKept()) kept.timer = later(watch, 100);
  };
  kept.timer = later(watch, 100);
  return free;
}
function sitFreeScores() {
  if (!sitKept) return;
  cancel(sitKept.timer);
  sitKept = null;
  refreshAll();
}
function sitScoresKept() {
  const kept = sitKept;
  if (!kept) return null;
  kept.view ||= app.sideline;
  if (kept.view && app.sideline === kept.view && app.game === kept.game && !app.replay && !app.loopReplay && sitKicks()) return kept;
  sitFreeScores();
  return null;
}
const sitSideBoard = () => sitScoresKept()?.board || scoreboard.sideline(() => sitVideoboard(app.game, nextPossessionSub(app.game)));
function sitShowKick(kind, e) {
  const kicks = sitKicks();
  sitKickSeen = null;
  const was = sitKept && sitKept.game === app.game ? sitKept.board : sitWorld()?.parts?.spot?.board || null;
  sitFreeScores();
  if (!kicks) return;
  const g = app.game, s = app.state;
  try {
    sitKickSeen = kicks.start({ kind, los: s ? s.los : 50, ballX: s ? s.ballX : CENTER_X, ...e, game: g, state: s, road: !!(g && g.road), calm: reduceMotion.matches, world: sitWorld(), banner: hudCenter, card: sitBoard, buttons: bottomEl, keep: () => sitKeepScores(g, was), paused: () => !!app.paused, replaying: () => !!(app.replay || app.loopReplay), shown: () => app.sideline, sfx: (name, o) => audio.enabled && audio.sfx(name, o), later, cancel });
  } catch (err) { console.warn(err); }
  if (!sitKickSeen) sitFreeScores();
  if (sitKickSeen && sitReactTimer && sitKickSeen.react > 0) sitReact(sitReactKind, sitKickSeen.react);
}
function sitKickFrame(s, now, dt) {
  const kicks = sitKickSeen && sitKicks();
  if (!kicks) return undefined;
  const extra = {};
  try {
    const kick = kicks.frame({ view: app.sideline, cam, dt, now: now / 1000, w: picture.size.w, h: picture.size.h, world: sitWorld(), state: s, extra });
    if (extra.aimed) picture.aim(cam);
    return kick ? { ...extra, kick } : undefined;
  } catch (err) { console.warn(err); sitKickSeen = null; sitFreeScores(); return undefined; }
}
// Seats the banner and card as the camera the kick returns to sees them.
function sitKickSeated(kicked) {
  if (!kicked || !kicked.seat) return false;
  try {
    scoreboard.place({ isNew: picture.isNew, world: picture.world, size: picture.size, screen: kicked.seat }, clearOf, hudScale);
    return true;
  } catch (err) { console.warn(err); return false; }
}

// The crowd answers a kick once the ball has come down.
let sitReactKind = "";
function sitReact(kind, ms = 1000) {
  cancel(sitReactTimer);
  sitReactKind = kind;
  const g = app.game;
  sitReactTimer = later(() => {
    sitReactTimer = null;
    if (audio.enabled && app.game === g) audio.react(kind, { offenseHome: sitOffenseHome() });
  }, ms);
}

function clearSitBanner() {
  hudCenter.hidden = true;
  cancel(app.bannerTimer);
}

const scoreboard = createScoreboard({ app, stage, bar: topbarEl, bug: hudTl, clock: hudTr, banner: hudCenter, card: sitBoard, refit: syncBottomClearance, tick: () => isSituation() && updateSituationClockHud(scoreboard.clockCell(), app.game, panel, sitLiveElapsed(app.state)) });

function sitVideoboard(game, sub) {
  return scoreboard.said(game, sub);
}

function nextPossessionSub(game) {
  const ser = game && game.sitGame ? game.sitGame.series : null;
  if (!ser) return "";
  const dist = ser.los + ser.togo >= 100 ? "GOAL" : String(Math.max(1, Math.round(ser.togo)));
  return `${downLabel(ser.down).toUpperCase()} & ${dist} · ${spotText(ser.los)}`;
}

function renderSidelineCard() {
  if (!sitBoard) return;
  const sl = app.sideline;
  if (!sl) {
    sitBoard.hidden = true;
    return;
  }
  clear(sitBoard).append(...scoreboard.card(sl));
  sitBoard.hidden = false;
}

function enterSideline(kind, { banner, tone = "", tag, lines = [], board = null }) {
  clearBark();
  clearSitBanner();
  app.postPlay = null;
  // The sideline view takes over from any replay still running.
  flow.stopReplay();
  flow.stopLoopReplay();
  lowerThird.hidden = true;
  radio.hidden = true;
  playCard.close();
  app.sitSnap = null;
  app.sideline = { kind, tag, lines, board };
  stage.classList.add("sideline");
  stage.classList.remove("live-hud");
  if (banner) showBanner(banner, tone, { persist: true });
  app.cut = true;
  previewDirty = true;
  renderSidelineCard();
  refreshAll();
}

const sitCtrl = createSituationsController({
  app,
  flow,
  prefs,
  ui: {
    refresh: () => refreshAll(),
    closeMenu: () => closeMenu(),
    gameReady(game) {
      app.theme = themeFor(game);
      preparePicture(game.scenarios && game.scenarios[game.index || 0]);
      app.sitSnap = null;
      app.sideline = null;
      stage.classList.remove("sideline");
      if (sitBoard) sitBoard.hidden = true;
      stage.classList.toggle("is-situation", true);
      closeOverlay();
      buildDots();
    },
    bark: (text) => {
      if (suppressSitBarkAudio) return;
      showBark(text, 3500);
      sitNews = true;
      if (!audio.enabled || !text) return;
      if (/^Timeout called|^Defense calls timeout/i.test(text)) sitWhistle("whistle");
    },
    banner: (text, tone) => {
      if (suppressSitBannerAudio) return;
      const opts = { belowBoard: text === "Delay of game" };
      if (text === "2-Pt Failed" && app.state && calledBack(app.state.result)) opts.state = app.state;
      playBanner = false;
      showBanner(text, tone, opts);
      if (text === "Delay of game") radio.hidden = true;
      if (!audio.enabled) return;
      if (/Warning/i.test(text)) sitWhistle("whistle");
      else if (/Delay/i.test(text)) {
        sitWhistle("whistle");
        audio.react("penaltyOffense", { offenseHome: sitOffenseHome() });
      }
    },
    lowerThird: (entry) => showLowerThird(entry),
    hideLowerThird: () => (lowerThird.hidden = true),
    radio: { hide: () => (radio.hidden = true) },
    situationSummary: () => showSituationSummary(),
  },
});
const isSituation = () => !!(app.game && app.game.mode === "situation");
const SIT_TOOL_OPTS = { tempoKey: "T" };

function buildSitSnapState(kind, base, series) {
  const los = series.los;
  const bx = series.ballX;
  const qb = { ...(base ? base.qb : { id: "o_QB", side: "O", pos: "QB", label: "QB", num: 12 }), x: bx, y: los - 1.05, vx: 0, vy: 0, facing: Math.PI / 2, status: "active", down: 0, routeKey: null, readNum: null };
  const olSlots = [
    { id: "o_LT", dx: -2.4, dy: -0.62, num: 71, label: "LT" },
    { id: "o_LG", dx: -1.2, dy: -0.56, num: 66, label: "LG" },
    { id: "o_C", dx: 0, dy: -0.46, num: 60, label: "C" },
    { id: "o_RG", dx: 1.2, dy: -0.56, num: 64, label: "RG" },
    { id: "o_RT", dx: 2.4, dy: -0.62, num: 77, label: "RT" },
  ];
  const baseById = base ? base.byId : {};
  const offense = [qb];
  for (const s of olSlots) {
    const src = baseById[s.id] || { id: s.id, side: "O", pos: "OL", label: s.label, num: s.num };
    offense.push({ ...src, x: bx + s.dx, y: los + s.dy, vx: 0, vy: 0, facing: Math.PI / 2, status: "blocking", down: 0, routeKey: "block", readNum: null });
  }
  const skillSrc = (base ? base.offense : []).filter((p) => p.pos !== "QB" && p.pos !== "OL");
  const skillSpots =
    kind === "kneel"
      ? [
          { dx: -3.5, dy: -1.6 },
          { dx: 3.5, dy: -1.6 },
          { dx: -1.8, dy: -3.6 },
          { dx: 1.8, dy: -3.6 },
          { dx: 0, dy: -6.0 },
        ]
      : [
          { dx: -14, dy: -0.5 },
          { dx: -6.5, dy: -1.1 },
          { dx: 6.5, dy: -1.1 },
          { dx: 14, dy: -0.5 },
          { dx: 2.1, dy: -3.2 },
        ];
  skillSrc.forEach((src, i) => {
    const sp = skillSpots[i] || { dx: (i - 2) * 3, dy: -2 };
    const x = clamp(bx + sp.dx, 2, 51.3);
    offense.push({ ...src, x, y: los + sp.dy, vx: 0, vy: 0, facing: Math.PI / 2, status: "blocking", down: 0, routeKey: "block", readNum: null });
  });
  const defSrc = base ? base.defense : [];
  const defSpots = [
    { dx: -2.8, dy: 0.75 },
    { dx: -0.9, dy: 0.72 },
    { dx: 0.9, dy: 0.72 },
    { dx: 2.8, dy: 0.75 },
    { dx: -3.5, dy: 3.8 },
    { dx: 0, dy: 4.1 },
    { dx: 3.5, dy: 3.8 },
    { dx: -12, dy: 4.8 },
    { dx: 12, dy: 4.8 },
    { dx: -5.5, dy: 9.5 },
    { dx: 5.5, dy: 9.5 },
  ];
  const defense = defSrc.map((src, i) => {
    const sp = defSpots[i] || { dx: (i - 5) * 2.5, dy: 4 };
    const x = clamp(bx + sp.dx, 2, 51.3);
    return { ...src, x, y: Math.min(99.5, los + sp.dy), vx: 0, vy: 0, facing: -Math.PI / 2, status: "active", down: 0 };
  });
  const byId = Object.fromEntries([...offense, ...defense].map((p) => [p.id, p]));
  return {
    ...(base || {}),
    phase: "presnap",
    t: 0,
    los,
    ballX: bx,
    down: series.down,
    togo: series.togo,
    formation: "iPro",
    qb,
    offense,
    defense,
    byId,
    reads: [],
    carrier: null,
    qbRunner: false,
    qbEyes: null,
    drop: { rpo: false, run: false, option: false, boot: false, shovel: false, setTime: 0.5 },
    ball: { state: "held", x: bx, y: los - 0.5, z: 0.16, target: null, throwaway: false },
    result: null,
    throwInfo: null,
    screen: null,
  };
}

function startSitSnap(kind) {
  const info = sitCtrl.availableActions();
  if (!info || !info.series || app.sitSnap) return false;
  flow.pumpEvents();
  clearBark();
  app.postPlay = null;
  clearSitBanner();
  lowerThird.hidden = true;
  radio.hidden = true;
  playCard.close();
  app.sideline = null;
  stage.classList.remove("sideline");
  if (sitBoard) sitBoard.hidden = true;
  const st = withoutRecords(buildSitSnapState(kind, app.state, info.series));
  app.sitSnap = {
    kind,
    t: 0,
    dur: kind === "spike" ? 1.05 : 1.12,
    los: info.series.los,
    ballX: info.series.ballX,
    hut: false,
    snapped: false,
    threw: false,
    bounced: false,
    whistled: false,
    firstFrame: true,
    state: st,
  };
  app.cut = true;
  previewDirty = true;
  sitHush();
  refreshAll();
  return true;
}

function updateSitSnapState(ss) {
  const s = ss.state;
  const los = ss.los;
  const bx = ss.ballX;
  const t = ss.t;
  if (t < 0.18) {
    s.phase = "presnap";
    s.t = 0;
    s.ball.state = "held";
    s.ball.x = bx;
    s.ball.y = los - 0.45;
    s.ball.z = 0.16;
    return;
  }
  const liveT = t - 0.18;
  const deadAt = ss.kind === "spike" ? 0.54 : 0.58;
  s.phase = liveT >= deadAt ? "dead" : "live";
  s.t = liveT;
  if (ss.kind === "spike") {
    const stepK = clamp(liveT / 0.18, 0, 1);
    s.qb.y = los - 1.05 - 0.35 * stepK;
    if (liveT < 0.16) {
      s.ball.state = "held";
      s.ball.x = bx;
      s.ball.y = s.qb.y + 0.35;
      s.ball.z = 1.25;
    } else if (liveT < 0.32) {
      const k = (liveT - 0.16) / 0.16;
      s.ball.state = "air";
      s.ball.x = bx + 0.28 * k;
      s.ball.y = s.qb.y + 0.42 + 0.48 * k;
      s.ball.z = 1.25 - 1.11 * k;
    } else {
      const bt = liveT - 0.32;
      s.ball.state = "dead";
      s.ball.x = bx + 0.30;
      s.ball.y = s.qb.y + 0.92 + Math.min(0.25, bt * 0.4);
      s.ball.z = 0.14 + 0.22 * Math.abs(Math.sin(bt * 12)) * Math.exp(-bt * 4.5);
    }
    return;
  }
  // Kneel: QB steps back 1 yard and takes a knee in victory formation.
  const backK = clamp(liveT / 0.44, 0, 1);
  s.qb.y = los - 1.05 - 1.0 * backK;
  s.qb.down = liveT >= 0.36 ? 1 : 0;
  s.ball.state = "held";
  s.ball.x = bx;
  s.ball.y = s.qb.y + 0.25;
  s.ball.z = 1.25 - 0.55 * backK;
  // Linemen step back slightly to seal the victory pocket.
  for (const p of s.offense) {
    if (p.pos === "OL") {
      const baseDy = p.id === "o_C" ? -0.46 : p.id === "o_LG" || p.id === "o_RG" ? -0.56 : -0.62;
      p.y = los + baseDy - 0.28 * clamp(liveT / 0.35, 0, 1);
    }
  }
}

function finishSitSnap() {
  const ss = app.sitSnap;
  if (!ss) return;
  app.sitSnap = null;
  if (!ss.whistled) sitWhistle("whistleShort");
  const prevOppTo = app.game && app.game.sitGame && app.game.sitGame.series ? app.game.sitGame.series.oppTimeouts : 0;
  suppressSitBarkAudio = true;
  suppressSitBannerAudio = true;
  try {
    if (ss.kind === "spike") sitCtrl.doSpike();
    else sitCtrl.doKneel();
  } finally {
    suppressSitBarkAudio = false;
    suppressSitBannerAudio = false;
  }
  const g = app.game;
  const ser = g && g.sitGame ? g.sitGame.series : null;
  if (g && g.over) return;
  if (g && g.recap) {
    const prevKind = g.recap.prevOver && g.recap.prevOver.kind;
    if (prevKind === "safety" && audio.enabled) audio.react("sack", { offenseHome: sitOffenseHome() });
    else if (prevKind === "downs" && audio.enabled) audio.react("incomplete", { offenseHome: sitOffenseHome() });
    const prevNote = g.recap.prevOver ? g.recap.prevOver.note : "";
    const oppNote = g.recap.opponentDrive ? g.recap.opponentDrive.note : "";
    enterSideline(prevKind === "safety" ? "safety" : "opp", {
      banner: prevKind === "safety" ? "Safety" : "Turnover on downs",
      tone: "bad",
      tag: "From your sideline · Opponent possession",
      lines: [prevNote, oppNote].filter(Boolean),
      board: sitVideoboard(g, nextPossessionSub(g)),
    });
    return;
  }
  if (ser && ser.oppTimeouts < prevOppTo) sitWhistle("whistle");
  if (ser && ser.over) {
    if (ser.over.kind === "downs" && audio.enabled) audio.react("incomplete", { offenseHome: sitOffenseHome() });
    else if (ser.over.kind === "safety" && audio.enabled) audio.react("sack", { offenseHome: sitOffenseHome() });
  }
  app.cut = true;
  viewCtx.eye = viewCtx.head = viewCtx.sacker = null;
  refreshAll();
}

function tickSitSnap(dt) {
  const ss = app.sitSnap;
  if (!ss || app.paused) return false;
  ss.t += dt;
  if (!ss.hut) {
    ss.hut = true;
    if (audio.enabled) {
      if (ss.kind === "spike") audio.qb.spike();
      else audio.qb.hut({ first: false });
    }
  }
  if (!ss.snapped && ss.t >= 0.18) {
    ss.snapped = true;
    if (audio.enabled) audio.sfx("snap");
  }
  if (ss.kind === "spike" && !ss.threw && ss.t >= 0.34) {
    ss.threw = true;
    if (audio.enabled) audio.sfx("throw");
  }
  if (ss.kind === "spike" && !ss.bounced && ss.t >= 0.48) {
    ss.bounced = true;
    if (audio.enabled) audio.sfx("bounce");
  }
  const whistleAt = ss.kind === "spike" ? 0.72 : 0.76;
  if (!ss.whistled && ss.t >= whistleAt) {
    ss.whistled = true;
    sitWhistle("whistleShort");
  }
  updateSitSnapState(ss);
  if (ss.t >= ss.dur) {
    finishSitSnap();
    return false;
  }
  return true;
}

function triggerSitSpike() {
  const info = sitCtrl.availableActions();
  if (!info || !info.spike || app.sitSnap) return false;
  if (info.spikeRunoff && (info.spikeRunoff.hitsTwoMin || info.spikeRunoff.expires)) {
    flow.pumpEvents();
    clearBark();
    return sitCtrl.doSpike();
  }
  return startSitSnap("spike");
}

function triggerSitKneel() {
  const info = sitCtrl.availableActions();
  if (!info || !info.kneelOffered || app.sitSnap) return false;
  const s = info.series;
  if (s.running && s.playClock > 2) {
    const bleed = Math.max(0, s.playClock - 2);
    const hits2mw = (s.quarter === 2 || s.quarter === 4) && !s.twoMinute && s.clock > 120 && s.clock - bleed <= 120;
    if (hits2mw || s.clock <= bleed) {
      flow.pumpEvents();
      clearBark();
      return sitCtrl.doKneel();
    }
  }
  return startSitSnap("kneel");
}

function triggerSitFieldGoal() {
  const info = sitCtrl.availableActions();
  if (!info || !info.fg || app.sitSnap) return false;
  sitHush();
  clearSitBanner();
  radio.hidden = true;
  lowerThird.hidden = true;
  const preKickStop = !!(info.kickRunoff && (info.kickRunoff.hitsTwoMin || info.kickRunoff.expires));
  let good;
  if (preKickStop) {
    good = sitCtrl.doFieldGoal();
  } else {
    suppressSitBarkAudio = true;
    suppressSitBannerAudio = true;
    try {
      good = sitCtrl.doFieldGoal();
    } finally {
      suppressSitBarkAudio = false;
      suppressSitBannerAudio = false;
    }
  }
  const g = app.game;
  if (g && g.specialResult && g.specialResult.kind === "fg") {
    const sp = g.specialResult;
    if (audio.enabled) {
      sitKick("fg");
      sitReact(sp.good ? "bigPlay" : "incomplete");
    }
    sitShowKick("fg", { good: sp.good, dist: sp.dist, over: g.sitGame && g.sitGame.series && g.sitGame.series.over });
    enterSideline("fg", {
      banner: sp.good ? `${sp.dist}-yd FG GOOD!` : `${sp.dist}-yd FG Missed`,
      tone: sp.good ? "good" : "bad",
      tag: "From your sideline · Field goal",
      lines: [sp.note],
      board: sitVideoboard(g, sp.good ? `${sp.dist}-YD FG GOOD` : `${sp.dist}-YD FG MISSED`),
    });
  } else if (g && g.recap) {
    const opp = g.recap.opponentDrive ? g.recap.opponentDrive.note : "";
    enterSideline("opp", {
      banner: "Your ball",
      tag: "From your sideline · Opponent possession",
      lines: [opp],
      board: sitVideoboard(g, nextPossessionSub(g)),
    });
  }
  return good;
}

function triggerSitPunt() {
  const info = sitCtrl.availableActions();
  if (!info || !info.punt || app.sitSnap) return false;
  sitHush();
  clearSitBanner();
  radio.hidden = true;
  lowerThird.hidden = true;
  const drivesBefore = app.game && app.game.sitGame ? app.game.sitGame.drives.length : 0;
  const preKickStop = !!(info.kickRunoff && (info.kickRunoff.hitsTwoMin || info.kickRunoff.expires));
  let ok;
  if (preKickStop) {
    ok = sitCtrl.doPunt();
  } else {
    suppressSitBarkAudio = true;
    suppressSitBannerAudio = true;
    try {
      ok = sitCtrl.doPunt();
    } finally {
      suppressSitBarkAudio = false;
      suppressSitBannerAudio = false;
    }
  }
  const g = app.game;
  const newDrive = g && g.sitGame && g.sitGame.drives.length > drivesBefore ? g.sitGame.drives[drivesBefore] : null;
  const punted = !!(newDrive && (newDrive.outcome === "punt" || (newDrive.over && newDrive.over.kind === "punt")));
  if (ok && punted) {
    if (audio.enabled) {
      sitKick("punt");
      if (g && !g.over) sitReact("complete");
    }
    if (g && g.recap) {
      const opp = g.recap.opponentDrive ? g.recap.opponentDrive.note : "";
      const prev = g.recap.prevOver ? g.recap.prevOver.note : "Punted away.";
      const scored = g.recap.opponentDrive && g.recap.opponentDrive.points > 0;
      sitShowKick("punt", { los: newDrive.endLos, over: newDrive.over, step: g.recap });
      enterSideline("opp", {
        banner: scored ? "Opponent scored" : "Your ball",
        tone: scored ? "bad" : "good",
        tag: "From your sideline · Punt & defense",
        lines: [prev, opp].filter(Boolean),
        board: sitVideoboard(g, nextPossessionSub(g)),
      });
    }
  }
  return ok;
}

function triggerSitTry(kind) {
  const info = sitCtrl.availableActions();
  if (!info || !info.pendingTry || app.sitSnap) return false;
  if (kind === "two") {
    clearSitBanner();
    app.sideline = null;
    stage.classList.remove("sideline");
    if (sitBoard) sitBoard.hidden = true;
    return sitCtrl.chooseTry("two");
  }
  sitHush();
  clearSitBanner();
  radio.hidden = true;
  lowerThird.hidden = true;
  let ok;
  suppressSitBarkAudio = true;
  suppressSitBannerAudio = true;
  try {
    ok = sitCtrl.chooseTry("pat");
  } finally {
    suppressSitBarkAudio = false;
    suppressSitBannerAudio = false;
  }
  if (ok && app.game && app.game.sitGame && app.game.sitGame.series) {
    const over = app.game.sitGame.series.over;
    const note = (over && over.note) || "Extra point complete.";
    const patGood = !!(over && over.tryGood);
    if (audio.enabled) {
      sitKick("pat");
      sitReact(patGood ? "bigPlay" : "incomplete", 700);
    }
    sitShowKick("pat", { good: patGood, over });
    enterSideline("pat", {
      banner: patGood ? "PAT Good" : "PAT Missed",
      tone: patGood ? "good" : "bad",
      tag: "From your sideline · Extra point",
      lines: [note],
      board: sitVideoboard(app.game, patGood ? "EXTRA POINT GOOD" : "EXTRA POINT MISSED"),
    });
  }
  return ok;
}

function triggerSitAdvance({ onside = false } = {}) {
  const info = sitCtrl.availableActions();
  const prevKind = info && info.series && info.series.over ? info.series.over.kind : null;
  sitHush();
  clearSitBanner();
  radio.hidden = true;
  lowerThird.hidden = true;
  let step;
  suppressSitBarkAudio = true;
  suppressSitBannerAudio = true;
  try {
    step = sitCtrl.advancePossessionStep({ onside });
  } finally {
    suppressSitBarkAudio = false;
    suppressSitBannerAudio = false;
  }
  if (!step || step.kind === "practice") return step;
  if (audio.enabled && step.kind !== "final") {
    if (onside) {
      sitKick("onside");
      audio.sfx("bounce", { delay: 0.25 });
      sitReact(step.kind === "onsideRecovered" ? "td" : "int", 600);
    } else if (prevKind === "td" || prevKind === "fg") {
      sitKick("kickoff");
      sitReact(step.opponentDrive && step.opponentDrive.points > 0 ? "sack" : "complete");
    } else {
      audio.react(step.opponentDrive && step.opponentDrive.points > 0 ? "sack" : "complete", { offenseHome: sitOffenseHome() });
    }
  }
  if (step.kind !== "final" && step.kickoff) sitShowKick(onside ? "onside" : "kickoff", { kickoff: step.kickoff, over: step.prevOver, step });
  if (step.kind === "onsideRecovered") {
    enterSideline("onside", {
      banner: "ONSIDE RECOVERED!",
      tone: "good",
      tag: "From your sideline · Onside kick",
      lines: [step.kickoff ? step.kickoff.note : "Onside kick recovered — your ball at OWN 45."],
      board: sitVideoboard(app.game, "ONSIDE RECOVERED · OWN 45"),
    });
  } else if (step.kind !== "final" && app.game && app.game.recap) {
    const ko = step.kickoff ? step.kickoff.note : "";
    const opp = step.opponentDrive ? step.opponentDrive.note : "";
    const scored = step.opponentDrive && step.opponentDrive.points > 0;
    const banner = onside
      ? "Onside failed"
      : step.halftime
        ? "Second half"
        : scored
          ? "Opponent scored"
          : "Your ball";
    const tone = onside || scored ? "bad" : "good";
    const tag = onside
      ? "From your sideline · Onside kick & defense"
      : prevKind === "td" || prevKind === "fg"
        ? "From your sideline · Kickoff & defense"
        : "From your sideline · Opponent possession";
    enterSideline("opp", {
      banner,
      tone,
      tag,
      lines: [ko, opp].filter(Boolean),
      board: sitVideoboard(app.game, nextPossessionSub(app.game)),
    });
  }
  return step;
}

function triggerSitNext() {
  if (app.sitSnap) return finishSitSnap();
  const g = app.game;
  if (g && g.recap) {
    app.sideline = null;
    stage.classList.remove("sideline");
    if (sitBoard) sitBoard.hidden = true;
    clearSitBanner();
  }
  return sitCtrl.nextSnap();
}

const sitUiCtrl = {
  availableActions: () => sitCtrl.availableActions(),
  callOffenseTimeout: () => sitCtrl.callOffenseTimeout(),
  doSpike: () => triggerSitSpike(),
  doKneel: () => triggerSitKneel(),
  doFieldGoal: () => triggerSitFieldGoal(),
  doPunt: () => triggerSitPunt(),
  chooseTry: (kind) => triggerSitTry(kind),
  toggleTempo: () => sitCtrl.toggleTempo(),
  advancePossessionStep: (opts) => triggerSitAdvance(opts),
  nextSnap: () => triggerSitNext(),
};

function startSituationGame(situationOrId) {
  app.preview = null;
  app.state = null;
  wired.quiet();
  app.postPlay = null;
  firstFrameState = null;
  hudState = null;
  clipsDue();
  if (!pictureReady && !initPicture({ preview: false })) return false;
  pendingResume = null;
  return sitCtrl.start(situationOrId, { snapOptions: { ...snapOptions } });
}

// The name on the graphics before the snap, and his team's colors there.
const showTag = () => [h("b", { text: BRAND.wordmark }), " First Person"];
const ourLook = (theme) => teamLook(theme.road ? theme.away : theme.home);

let slowTimer = null;
let loadingText = "";
let loadingShownAt = null;
let pendingAssetText = null;
function showLoading(text, build = false) {
  loadingText = text;
  const graphic = tv.loading({ tag: showTag(), text });
  openOverlay(tv.page(app.theme ? tv.wear(graphic, ourLook(app.theme)) : graphic), null, null, null, "loading");
  loadingShownAt = clock.now();
  if (build) slowTimer = setTimeout(() => overlayName === "loading" && showSlowBuild(text), SLOW_BUILD_MS);
}

// The build should be here by now. It still may be (the sheet goes when it lands), but he isn't held to it.
function showSlowBuild(text, { onRetry = null, onLeave = () => flow.stopWaiting(), onClose = null, drawHere = true, assets = false } = {}) {
  const retry = () => {
    if (drawHere) flow.drawHere();
    if (onRetry) onRetry();
    else showLoading(text, true);
  };
  // (A Situation with no snap under it was given up for the Daily being built.)
  const toMenu = () => (!app.state && app.game && app.game.mode === "situation" ? quitGame() : showMenu());
  const leave = onClose || (() => (app.state ? closeOverlay() : toMenu()));
  const { sheet, again } = slowBuildSheet({ tv, text, onTryAgain: retry, onMenu: toMenu, onClose: leave });
  const out = assets && picture && picture.wayOut ? picture.wayOut({ sheet, again }) : null;
  openOverlay(tv.page(sheet), out ? out.go : retry, leave, null, "slow");
  onLeaveSlow = onLeave;
  (out ? out.button : again).focus({ preventScroll: true });
}

function armAssetSlow(text) {
  const elapsed = loadingShownAt != null ? Math.max(0, clock.now() - loadingShownAt) : 0;
  slowTimer = setTimeout(() => {
    if (pendingCloseOverlay && overlayName === "loading" && !playersReady()) showAssetSlowBuild(text);
  }, Math.max(0, SLOW_BUILD_MS + ((picture && picture.patience) || 0) - elapsed));
}

function showAssetSlowBuild(text) {
  showSlowBuild(text, {
    drawHere: false,
    assets: true,
    onLeave: null,
    onClose: () => showMenu(),
    onRetry: () => {
      if (picture) picture.retryPlayers();
      showLoading(text);
      revealWait = 1;
      pendingCloseOverlay = true;
      pendingAssetText = text;
      previewDirty = true;
      armAssetSlow(text);
    },
  });
  pendingCloseOverlay = true;
  pendingAssetText = text;
  previewDirty = true;
}

async function hasShippedForDate(day) {
  await verdictsRead;
  if (verdicts && !verdicts.dates.has(day)) return false;
  return hasShippedDay(day);
}

let dailyWarmed = false;
function warmDaily() {
  if (dailyWarmed) return;
  dailyWarmed = true;
  flow.warmKeys();
  flow.buildDaily(dateKey);
  flow.warmBooks(dateKey, (day) => hasShippedForDate(day));
}

let warmOwed = false;
// Moves `dateKey` on when the day has turned, and returns today.
function rollDay() {
  const now = dailyClock.today();
  if (now === dateKey) return dateKey;
  dateKey = now;
  daySync.pull();
  warmOwed = warmOwed || dailyWarmed;
  dailyWarmed = false;
  if (warmOwed && !(app.game && !app.game.over)) warmDaily();
  if (!app.game && !app.state && pictureReady && overlayName !== "loading") showPreview();
  return dateKey;
}

let pendingResume = null;
// The day this game is for is settled once, before anything is awaited.
async function newGame({ resume = null, fresh = false, dateKey: asked = null } = {}) {
  const today = rollDay();
  const day = asked || (resume && resume.dateKey) || today;
  app.preview = null;
  app.state = null;
  wired.quiet();
  app.postPlay = null;
  firstFrameState = null;
  hudState = null;
  clipsDue();
  warmDaily();
  if (!pictureReady && !(await ensurePicture("Setting the field…"))) return;
  if (fresh) {
    clearDailyResume(prefs, day);
    savePrefs();
  }
  pendingResume = resume || null;
  if (!verdictsIn) {
    showLoading("Building today's five…");
    await Promise.race([verdictsRead, new Promise((r) => setTimeout(r, VERDICTS_WAIT_MS))]);
  }
  return flow.newGame({ dateKey: day, gameOptions: { snapOptions }, firstSnap: firstSnapFor(verdicts, day, flow.currentBook(), snapOptions) });
}

function nextSnap() {
  if (isSituation()) return sitCtrl.nextSnap();
  flow.nextSnap();
}

function buildDots() {
  const g = app.game;
  if (!g) return;
  if (app.lastEntry && app.state && g.snaps.includes(app.lastEntry)) tv.tellSnap(app.lastEntry, app.state);
  if (!app.runFilm && g.mode === "daily") {
    // The name the play was called by, for the end screen.
    const last = g.snaps[g.snaps.length - 1];
    if (last && !last.called && app.state && last.scenario && last.scenario === app.scenario) last.called = snapPlayName(app.state, app.scenario);
    saveDailyResume(prefs, g, gameDay(g));
    savePrefs();
  }
}

// The caption: the coordinator's call on the radio, then the QB's relay in
// the huddle, word by word as it's spoken.
function showCaption(lines, who, relay) {
  liveHud.caption(lines, who, relay);
}

// ---------------------------------------------------------------- presses

const live = (s) => !!s && !app.paused && !app.replay && s.phase === "live";
const canPass = (s) => s.phase === "live" && s.ball.state === "held" && !s.noPass && !s.qbRunner && !s.tackle;

function act(cmd) {
  return !!flow.act(cmd);
}

function holdTargetEl(rec) {
  if (!rec) return null;
  return (rec.id && targetEls.get(rec.id)) || rec.el || null;
}

function clearHoldClass(rec) {
  if (!rec) return;
  const el = holdTargetEl(rec);
  if (el) el.classList.remove("holding");
  if (rec.el && rec.el !== el) rec.el.classList.remove("holding");
}

function cancelHoldThrow() {
  if (!holdThrow) return;
  cancel(holdThrow.timer);
  clearHoldClass(holdThrow);
  holdThrow = null;
}

function throwTo(id, throwType = "bullet") {
  const s = app.state;
  if (!live(s)) return;
  cancelHoldThrow();
  if (!canPass(s) || s.throwQueue) return;
  const r = s.byId[id];
  const type = throwType === "lob" ? "lob" : "bullet";
  flow.throwTo(id, type);
  // (Only a throw the engine took is announced.)
  if (r && (s.throwQueue || s.ball.state !== "held" || s.phase !== "live")) {
    input.drop();
    app.throwPill = { id, text: `${r.label} ${type}`, kind: type, until: clock.now() + 950 };
    guide.note("throw", { id, type });
    more.note("throw", { id, type });
  }
  closeChoice(app.pocket);
}

function holdTargetRect(rec) {
  const el = turnTags.held(rec) || holdTargetEl(rec);
  if (!el || !el.isConnected || el.hidden) return null;
  return el.getBoundingClientRect();
}

function beginHoldThrow(id, chipEl = null, ev = null) {
  const s = app.state;
  if (!s || app.paused || !canPass(s) || s.throwQueue || !eligible(s, s.byId[id])) return false;
  cancelHoldThrow();
  const el = targetEls.get(id) || chipEl;
  const thumb = byThumb(ev);
  const now = input.press(id, ev, thumb);
  if (now === "none") return false;
  if (now) {
    throwTo(id, now);
    return true;
  }
  if (!thumb && ev && ev.shiftKey) {
    throwTo(id, "lob");
    return true;
  }
  if (el) el.classList.add("holding");
  // (A slow phone or a long frame hands the press over late: the wait for the lob starts when it came down.)
  const late = thumb || (ev && !clock.manual) ? lateBy(ev) : 0;
  const wait = input.lobMs(thumb ? THUMB_LOB_HOLD_MS : LOB_HOLD_MS);
  const rec = {
    id,
    el,
    pointerId: ev && ev.pointerId != null ? ev.pointerId : null,
    downX: ev && Number.isFinite(ev.clientX) ? ev.clientX : null,
    downY: ev && Number.isFinite(ev.clientY) ? ev.clientY : null,
    downAt: ev ? ev.timeStamp : 0,
    fired: false,
    lob: false,
    wait,
    began: clock.now(),
    onChip: !ev || thumb || insideRect(holdTargetRect({ id, el }), ev.clientX, ev.clientY),
    timer: later(() => {
      if (holdThrow !== rec || rec.fired) return;
      // A thumb resting on a chip may be about to turn his head: its lob is ready now, and goes when it lifts.
      if (thumb) {
        rec.lob = true;
        return;
      }
      rec.fired = true;
      clearHoldClass(rec);
      holdThrow = null;
      throwTo(id, "lob");
    }, Math.max(0, wait - late)),
  };
  holdThrow = rec;
  input.charging(rec, ev, thumb);
  return true;
}

function checkHoldDrag(ev) {
  const rec = holdThrow;
  if (!rec || rec.fired) return false;
  if (rec.pointerId != null && ev && ev.pointerId != null && ev.pointerId !== rec.pointerId) return false;
  if (!ev || !Number.isFinite(ev.clientX) || !Number.isFinite(ev.clientY)) return false;
  const drag = { downX: rec.downX, downY: rec.downY, x: ev.clientX, y: ev.clientY, rect: holdTargetRect(rec), onChip: rec.onChip, open: rec.open, rec };
  if (input.dragged(drag, draggedOff(drag))) {
    cancelHoldThrow();
    if (!byThumb(ev)) input.rest();
    return true;
  }
  return false;
}

function finishHoldThrow(ev = null) {
  const rec = holdThrow;
  if (!rec || rec.fired) return false;
  if (rec.pointerId != null && ev && ev.pointerId != null && ev.pointerId !== rec.pointerId) return false;
  if (checkHoldDrag(ev)) return false;
  rec.fired = true;
  cancel(rec.timer);
  clearHoldClass(rec);
  holdThrow = null;
  // (By how long the thumb was down, not by whether a slow frame has got round to saying so.)
  const heldFor = !ev ? 0 : clock.manual && !byThumb(ev) ? clock.now() - rec.began : ev.timeStamp - rec.downAt;
  if (ev ? heldFor >= rec.wait : rec.lob) throwTo(rec.id, "lob");
  else throwTo(rec.id, "bullet");
  return true;
}

// Throw to the man his eyes are on (or Space / Shift+Space).
function throwToEyes(throwType = "bullet") {
  const s = app.state;
  if (!s || !canPass(s)) return;
  if (s.throwQueue) return;
  const id = app.aimId || input.fallback(s, (s.qbEyes && s.qbEyes.id) || null);
  if (id && eligible(s, s.byId[id])) throwTo(id, throwType);
  else showBark(input.noTarget(s, app.lookSource === "keys" ? "Press Tab to pick a receiver, or 1–6 to throw." : "Look at a receiver or click their tag to throw."));
}

// A throw pressed just after he ran over the line doesn't slide him.
function lateThrow(s, begun = false) {
  const late = input.lateThrow(s, begun);
  if (late && late !== "drop") {
    flow.pumpEvents(); // what the play said before this doesn't cover it
    showBark(late, 1300);
  }
  return !!late;
}

function refuse(text) {
  if (text && !sitNews && input.mayRefuse()) showBark(text, 1300);
}

// A press meant for the mesh doesn't skip the run that follows the handoff.
const skipGuard = createSkipGuard({
  app,
  say(text) {
    flow.pumpEvents();
    if (!sitNews) showBark(text, 1300);
  },
});
skipGuard.watch(window, actions);

// A throwaway pressed before he can let go waits for that moment, as a throw does.
function throwAwaySoon() {
  if (act({ type: "throwAway" }) || !input.later("away", app.state)) input.drop();
}
function keepSoon() {
  if (!act({ type: "keep" })) input.later("keep", app.state);
}

function stopTeachTape() {
  if (!app.replay) return false;
  if (flow.stopReplay) {
    flow.stopReplay();
  } else {
    app.replay.holdUntil = 0;
    app.replay.beats = [];
    app.replay.i = app.frames.length;
    flow.tick(0, clock.now());
  }
  if (app.state && app.state.phase === "dead" && !app.sitSnap && !app.sideline && app.frames.length > 0) {
    view.mode = "sky";
    view.snapped = true;
    app.cut = true;
    flow.startLoopReplay({ speed: replaySpeed });
    syncCamButton();
  }
  refreshAll();
  return true;
}

// The main press (Space, or the big button): whatever this moment asks for.
function primary(throwType = "bullet") {
  const s = app.state;
  if (!s || app.paused) return;
  if (app.sitSnap) return finishSitSnap();
  if (app.replay) return stopTeachTape();
  if (app.postPlay) return finishPostPlay();
  if (app.runFilm && skipGuard.key()) return;
  if (app.runFilm) return flow.skipFilm();
  if (gradePending(s)) return;
  if (isSituation()) {
    const info = sitCtrl.availableActions();
    if (info && info.recap) return triggerSitNext();
    if (info && info.pendingTry) return;
    if (info && info.series && info.series.over) return triggerSitAdvance({ onside: false });
  }
  if (s.phase === "presnap" && app.huddle) return flow.skipAhead();
  // (Not before the snap's key is there: the button says so for the moment it takes.)
  if (s.phase === "presnap") return keyIsHere(app, flow) || snapIsKept(flow) ? flow.doSnap() : undefined;
  if (s.phase === "live") {
    if (pocketMoves(s).slide && lateThrow(s)) return;
    if (pocketMoves(s).slide) return pocketMove("slide");
    if (s.drop.option && !s.qbPulled) return keepSoon();
    return throwToEyes(throwType);
  }
  if (s.phase === "dead" && !app.replay) {
    if (isSituation()) return app.game.over || app.game.sitGame.over ? showSituationSummary() : triggerSitNext();
    if (app.lastEntry) return app.game.over ? showPostgame() : nextSnap();
  }
}

// Unified look: the player steers his eyes freely, so every frame the engine
// is told where he's looking.
function steerEyes(s) {
  app.aimId = null;
  input.st.chose = null;
  app.aimMikeId = null;
  if (app.pocket.mode === "choose") return;
  if (view.mode === "sky" && app.lookSource === "mouse") return steerEyesFromSky(s);
  const yaw = Math.PI / 2 + app.look.yaw;
  if (s.phase === "presnap" && !app.huddle) {
    const d = aimedMike(s, yaw, s.qb.x, s.qb.y, view.pitch, view.z);
    app.aimMikeId = d && d.id !== s.mikeId ? d.id : null;
    return;
  }
  if (s.phase !== "live" || s.ball.state !== "held" || s.qbRunner || s.throwQueue || s.tackle) return;
  // (A thumb turns his head from the film camera too, where the view's own pitch says nothing about his.)
  const aimed = app.lookSource === "touch" && view.mode === "sky" ? aimedReceiver(s, yaw, s.qb.x, s.qb.y) : aimedReceiver(s, yaw, s.qb.x, s.qb.y, 0.16, view.pitch, view.z);
  app.aimId = input.choose(s, { held: holdThrow && holdThrow.id, aimed: aimed ? aimed.id : null });
  if (aimed) command(s, { type: "look", id: aimed.id });
  // (The simulation's own cos and sin: the point his eyes are sent to is the same on every engine.)
  else command(s, { type: "look", x: s.qb.x + cos(yaw) * 16, y: s.qb.y + sin(yaw) * 16 });
}

// From the film camera his eyes go where the pointer is: to the receiver
// whose chip it is nearest, or to that spot on the grass. A pointer behind the
// line is on its way to a button or back from one: his eyes stay downfield,
// over it, so a throw by key doesn't wait for his head to come round.
const SKY_AIM_PX = 64;
const SKY_DOWNFIELD = 10; // yards past the line
const onHalfYard = (v) => Math.round(v * 2) / 2;
function steerEyesFromSky(s) {
  const at = { x: ((app.mouse.nx + 1) / 2) * stage.clientWidth, y: ((app.mouse.ny + 1) / 2) * stage.clientHeight };
  // (On the frame after a switch from the helmet, the picture is still his.)
  const lens = stillCam.lens(picture);
  if (s.phase === "presnap" && !app.huddle) {
    const men = mikeCandidates(s).map((d) => ({ id: d.id, ...lens.screen(d.x, d.y, 1.1) }));
    const d = nearestMark(men, at.x, at.y, SKY_AIM_PX);
    app.aimMikeId = d && d.id !== s.mikeId ? d.id : null;
    return;
  }
  if (s.phase !== "live" || s.ball.state !== "held" || s.qbRunner || s.throwQueue || s.tackle) return;
  const chip = nearestMark(stillCam.marks(app.visibleTargets, picture, lens, tagFrame.players), at.x, at.y, SKY_AIM_PX);
  app.aimId = input.choose(s, { held: holdThrow && holdThrow.id, aimed: chip ? chip.id : null });
  if (chip) return command(s, { type: "look", id: chip.id });
  const spot = lens.ground(at.x, at.y);
  if (!spot) return;
  const x = onHalfYard(clamp(spot.x, 0, FIELD_WIDTH));
  const y = onHalfYard(spot.y < s.los ? s.los + SKY_DOWNFIELD : Math.min(spot.y, s.los + 45));
  command(s, { type: "look", x, y });
}

// ---------------------------------------------------------------- at the line

const atTheLine = (s) => !!s && !app.paused && s.phase === "presnap" && !app.huddle;

// Point out the Mike: the line blocks the four down linemen and him, and
// slides his way. `id` is the man he's looking at, or the key walks along
// the candidates left to right.
function pointMike(id, way = 1) {
  const s = app.state;
  if (!atTheLine(s)) return;
  const d = id ? s.byId[id] : nextMike(s, way);
  if (!d || !act({ type: "mike", id: d.id })) return;
  if (audio.enabled) audio.qb.mike(d.num);
}

// Flip the slide (Lion left, Ram right); the back picks up on the other side.
function setSlide(value) {
  const s = app.state;
  if (!atTheLine(s) || s.slide === value) return;
  if (!act({ type: "slide", value })) return;
  if (audio.enabled) audio.qb.slide(value);
}

const conceptLabel = (s, k) => fitPlayName((s && s.book && s.book.conceptNames && s.book.conceptNames[k]) || CONCEPTS[k].name, { formation: s && s.formation });

// The audible menu: the playbook's code words. Saying one changes the play.
function openAudibles() {
  const s = app.state;
  if (atTheLine(s) && s.audibled) refuse(lineRefusal("audible", s));
  if (!atTheLine(s) || s.audibled) return;
  closeDrawer();
  if (app.menu) return closeMenu();
  app.menu = presnapHud.audibles(s, { name: conceptLabel, pick: pickAudible, close: closeMenu });
  refreshAll();
}

function pickAudible(i) {
  const s = app.state;
  const k = s && s.audibles[i];
  closeMenu();
  if (k) act({ type: "audible", concept: k });
}

function closeMenu() {
  if (!app.menu) return;
  const el = app.menu;
  app.menu = null;
  presnapHud.unmount(el);
  refreshAll();
}

function closeDrawer() {
  const el = app.drawerEl;
  app.drawerEl = null;
  app.drawer = null;
  if (el) presnapHud.unmount(el);
}

function toggleDrawer(kind) {
  const s = app.state;
  if (!atTheLine(s)) return closeDrawer();
  closeMenu();
  if (app.drawer === kind) {
    closeDrawer();
    refreshAll();
    return;
  }
  app.drawer = kind;
  renderDrawer();
  refreshAll();
}

function renderDrawer() {
  const s = app.state;
  if (!app.drawer || !atTheLine(s)) return closeDrawer();
  if (app.drawerEl) return presnapHud.update(s);
  const then = (fn) => (v) => {
    fn(v);
    renderDrawer();
  };
  app.drawerEl = presnapHud.drawer(s, {
    mike: then(pointMike),
    slide: then(setSlide),
    protect: then(() => act({ type: "maxProtect" })),
    audible: () => openAudibles(),
    kill: () => {
      act({ type: "kill" });
      closeDrawer();
      refreshAll();
    },
    hardCount: then(() => act({ type: "hardCount" })),
    dummy: then(() => act({ type: "dummy" })),
    hear: () => hearCall(),
    close: () => toggleDrawer("adjust"),
  });
}

// ---------------------------------------------------------------- play card

const playCard = createPlayCard({ defaultOpen: true });
let playKey = "";

function playCardKey(s) {
  const m = s.motion ? `${s.motion.id}:${s.motion.done ? "d" : s.motion.settle ? "s" : s.motion.idx}` : s.motionMan || "";
  const call = (s.call || []).map((tk) => tk.text).join("|");
  return `${s.setup && s.setup.seed}|${s.concept}|${s.killed ? 1 : 0}|${s.audibled || ""}|${s.maxProtect ? 1 : 0}|${s.headsetCut ? 1 : 0}|${s.slide}|${m}|${call}`;
}

const presnapHud = hudPresnap.createPresnap({
  app,
  stage,
  actions,
  bottom: bottomEl,
  play: playEl,
  layout: hudLayout,
  clear: clearOf,
  scale: () => hudScale,
  card: playCard,
  diagram: (s) => playDiagram(s, app.scenario),
  sync: () => syncPlayCard(),
  refresh: () => refreshAll(),
  dismiss: () => {
    closeDrawer();
    closeMenu();
    refreshAll();
  },
  hear: () => hearCall(),
});

function syncPlayCard() {
  const s = app.state;
  if (!playKey) presnapHud.invalidate();
  playKey = s && s.phase === "presnap" ? playCardKey(s) : "";
  presnapHud.syncCard(s, playKey);
}

// The call once more, for a mouse or a thumb: the same replay as R, which keeps to the radio's cutoff.
function hearCall() {
  if (!atTheLine(app.state)) return;
  closeDrawer();
  flow.replayTheCall();
  refreshAll();
}

function togglePlayCard() {
  const s = app.state;
  if (!s || s.phase !== "presnap") return;
  playCard.toggle();
  syncPlayCard();
}

function holdPlayCard(on) {
  const s = app.state;
  if (on && (!s || s.phase !== "presnap")) return;
  playCard.hold(on);
  syncPlayCard();
}

// ---------------------------------------------------------------- in the pocket

// The scramble button: the game drops into slow motion while he decides to
// step up or get out, left or right.
function scramble() {
  const s = app.state;
  if (!s || app.paused || app.replay) return;
  if (app.pocket.mode === "choose") {
    backOut(app.pocket);
    return dismissChoice();
  }
  const can = pocketMoves(s);
  if (can.slide) return pocketMove("slide");
  if (input.later("scramble", s)) return;
  if (!can.climb && !can.escape) return can.run ? pocketMove("run") : undefined;
  if (openChoice(app.pocket, s.t)) {
    cancelHoldThrow();
    // Opened on the move: he stops to choose, and only a new press moves him again.
    clearWasd(true);
    holdLook();
    refreshAll();
  }
}

function dismissChoice() {
  closeChoice(app.pocket);
  holdLook();
  refreshAll();
}

function clearWasd(stop = false) {
  stick.release();
  input.lifted();
  app.wasd.left = false;
  app.wasd.right = false;
  app.wasd.up = false;
  app.wasd.down = false;
  if (stop && app.wasdSent) {
    const s = app.state;
    if (s && s.phase === "live" && s.ball && s.ball.state === "held") {
      command(s, { type: "move", x: 0, y: 0, manual: true });
    }
  }
  app.wasdSent = false;
  app.wasdLastX = 0;
  app.wasdLastY = 0;
}

function syncWasdMove(s) {
  const keys = input.keyed(wasdVector(app.wasd), s, app.pocket.mode === "choose");
  const v = keys.x || keys.y ? input.move(keys, s, "keys") : input.move(stick.vector(), s, "stick");
  const active = (v.x !== 0 || v.y !== 0) && (canManualMove(s) || canPull(s));
  if (active) {
    if (app.pocket.mode === "choose") {
      closeChoice(app.pocket);
      refreshAll();
    }
    const told = input.steered(v, s, !app.wasdSent);
    if (!app.wasdSent || app.wasdLastX !== v.x || app.wasdLastY !== v.y || app.wasdLastPace !== v.pace) {
      command(s, v.pace === undefined ? { type: "move", x: v.x, y: v.y, manual: true } : { type: "move", x: v.x, y: v.y, manual: true, pace: v.pace });
      app.wasdLastPace = v.pace;
      app.wasdSent = true;
      app.wasdLastX = v.x;
      app.wasdLastY = v.y;
    }
    if (told) {
      guide.note("move", told);
      more.note("move", told);
    }
  } else if (app.wasdSent) {
    if (s && s.phase === "live" && s.ball && s.ball.state === "held") {
      command(s, { type: "move", x: 0, y: 0, manual: true });
    }
    app.wasdSent = false;
    app.wasdLastX = 0;
    app.wasdLastY = 0;
  }
}

// One of the pocket moves, sent to the engine: climb, left, right, run,
// plant or slide.
function pocketMove(move) {
  const s = app.state;
  if (!s || app.paused || s.phase !== "live") return false;
  // Leaving is timed at the press that opened the slow-motion choice, the way a throw is timed at its press.
  const at = decidedAt(app.pocket);
  const cmd = { climb: { type: "climb" }, left: { type: "escape", dir: -1, decidedAt: at }, right: { type: "escape", dir: 1, decidedAt: at }, run: { type: "run", decidedAt: at }, plant: { type: "plant" }, slide: { type: "slide" } }[move];
  const ok = !!cmd && command(s, cmd);
  if (ok) {
    input.drop();
    input.rest();
    input.helped(move, s);
    guide.note("move", { move });
    more.note("move", { move });
    // Tucked on his way downfield, he goes on the way he is steered.
    if (move === "run" && app.wasdSent && app.pocket.mode !== "choose" && keepsThroughTuck(s, app.wasdLastX, app.wasdLastY)) app.wasdLastX = NaN; // sent again next frame
    else clearWasd(false);
    closeChoice(app.pocket);
    if ((move === "left" || move === "right") && app.lookSource === "touch" && uprightness(aspectNow()) > 0.5) {
      const to = escapeYaw(move === "left" ? -1 : 1);
      if (Math.sign(to) * (to - app.look.yaw) > 0) app.ease = { to, from: 0, rate: 5 };
    }
    refreshAll();
  }
  return ok;
}

// ---------------------------------------------------------------- the tape

// The state as the picture needs it during the teach tape: live again, with
// the ball where it was at that moment.
// The snap as the teach tape is showing it: the flow has put the players and
// the ball back where they were, and says which moment that is (flow.tape).
const replayOverlay = createStateOverlay();
const tapeRoom = createTapeRoom(tapeCaption, stage);
function replayState(s) {
  return replayViewState(s, flow.tape, replayOverlay);
}

// ---------------------------------------------------------------- HUD

// UI updates are batched and run after the frame is drawn.
const ui = { dirty: false, scheduled: false };
function refreshAll() {
  ui.dirty = true;
}

function flushUI() {
  if (!ui.dirty) return;
  ui.dirty = false;
  refreshPanel();
  refreshAll22Bar();
  refreshActions();
  refreshHud(true);
  syncBottomClearance();
  hudLayout.invalidate();
  liveHud.follow();
  if (app.state && hudTl.childElementCount > 0) hudState = app.state;
}

// What his eyes did to the middle safety on this snap, worked out once after
// the whistle (eyes.js); null on most snaps.
function eyesOf(s) {
  const w = app.eyesWatch;
  if (!w || s.phase !== "dead" || !app.lastEntry) return null;
  if (w.line === undefined) w.line = eyesLine(w, s, true, app.lastEntry.grade);
  return w.line;
}

const panelScroll = h("div", { class: "fp-side-scroll" });
const panelMoreBtn = h("button", { class: "fp-side-more", type: "button", hidden: true, onclick: () => panelScroll.scrollBy({ top: 180, behavior: "smooth" }) }, "Scroll for more ↓");
// Under the scroll, not at the end of it: on a short window the card runs past the fold.
const panelTapeBtn = h("button", { class: "btn", type: "button", hidden: true, onclick: () => flow.startReplay() }, "Teach tape", kbd("R"));
const panelFoot = h("div", { class: "fp-side-actions" }, panelMoreBtn, panelTapeBtn);
const sideRoom = { x: 0 };
const resultHud = hudResult.createResultHud({
  app,
  flow,
  bar: all22El,
  panel,
  scroll: panelScroll,
  foot: panelFoot,
  tapeEl: tapeCaption,
  lowerEl: lowerThird,
  dt: DT,
  now: () => clock.now(),
  realtime: () => !clock.manual && !app.paused && !pendingCloseOverlay && !lostLayer && !app.sitSnap,
  weight,
  keysFree: () => !!app.state && !app.paused && overlay.hidden && !lostLayer && !closeSheet,
  active: () => postPlayAll22Active(),
  speed: () => replaySpeed,
  dragging: (on) => {
    if (on === undefined) return all22Dragging;
    if (on) pacing.scrubbed();
    return (all22Dragging = on);
  },
  toggleBreakdown: () => toggleBreakdown(),
  toggleSpeed: () => toggleReplaySpeed(),
  primary: () => primary(),
  toggleCam: () => toggleCam(),
  cam: () => view.mode,
  stopTape: () => stopTeachTape(),
  eyes: (s) => eyesOf(s),
  footprint: (s) => footprintOf(s),
  redraw: redrawSoon,
  refresh: () => refreshAll(),
  quiet: () => clearBark(),
  layout: hudLayout,
  scale: () => hudScale,
  drive: () => sitUiCtrl,
  setSpeed: (v) => {
    replaySpeed = v;
    if (app.loopReplay) app.loopReplay.speed = v;
    syncAll22Scrubber();
  },
  scrubbed: () => {
    previewDirty = true;
    const st = app.state;
    if (st && flow.loopTape) {
      const ds = replayViewState(st, flow.loopTape, replayOverlay);
      syncYardage(all22El.hidden ? currentYardage(st, ds, true, flow.loopTape) : null);
    }
  },
});
markLean(stage, weight);
createStillLoops({ stage, overlay, covered: () => !overlay.hidden || !!lostLayer, changed: () => syncAll22Scrubber() });
function syncPanelScroll() {
  panelFoot.hidden = panelTapeBtn.hidden;
  sideRoom.x = 0;
  // Over the replay slab neither the breakdown nor a drive's card moves the camera.
  if (!panel.hidden && !postPlayAll22Active() && stage.clientWidth) {
    const r = panel.getBoundingClientRect();
    if (r.width < stage.clientWidth * 0.6) sideRoom.x = (stage.clientWidth - r.left) / stage.clientWidth;
  }
  if (panel.hidden) {
    panelMoreBtn.hidden = true;
    panel.classList.remove("has-more");
    return;
  }
  const hasMore = panelScroll.scrollHeight > panelScroll.clientHeight + 8 && panelScroll.scrollTop + panelScroll.clientHeight < panelScroll.scrollHeight - 8;
  panelMoreBtn.hidden = !hasMore;
  panelFoot.hidden = panelMoreBtn.hidden && panelTapeBtn.hidden;
  panel.classList.toggle("has-more", hasMore);
}
panelScroll.addEventListener("scroll", syncPanelScroll, { passive: true });
window.addEventListener("resize", syncPanelScroll);

function situationHold() {
  if (!isSituation()) return null;
  const info = sitCtrl.availableActions();
  if (!info) return null;
  return info.recap || info.pendingTry || (info.series && info.series.over) ? info : null;
}

function postPlayAll22Active(s = app.state) {
  if (!s || s.phase !== "dead" || app.postPlay || app.replay || app.sitSnap || app.sideline || app.runFilm) return false;
  const sit = isSituation();
  const hold = situationHold();
  if (hold && (hold.recap || app.game.specialResult)) return false;
  return !!(app.lastEntry || sit || gradePending(s));
}

// The side panel stays collapsed by default so the 3D field fills the screen,
// opening post-play when Breakdown is toggled (or on Situations holds).
function refreshPanel() {
  const s = app.state;
  if (!s) return;
  if (app.postPlay || incompletionTailActive(s)) {
    clear(panelScroll);
    panel.hidden = true;
    syncPanelScroll();
    return;
  }
  if (app.sitSnap || app.sideline) {
    clear(panelScroll);
    panel.hidden = true;
    syncPanelScroll();
    return;
  }
  const sit = isSituation();
  const hold = situationHold();
  let cards = null;
  let tape = false;
  let own = null;
  if (sit && (app.game.recap || app.game.specialResult)) {
    cards = [situationSideCard(app.game)];
  } else if (s.phase === "dead" && !app.replay && app.breakdownOpen) {
    const out = [];
    const showGrade = !!app.lastEntry;
    const sitCard = sit ? situationSideCard(app.game, { compact: showGrade }) : null;
    if (showGrade) {
      const result = (own = resultHud.breakdown(s, app.lastEntry));
      tape = app.frames.length > 0;
      out.push(result);
    }
    // The grade leads; the situation's own card follows it.
    if (sitCard) out.push(sitCard);
    if (out.length) cards = out;
  } else if (hold && hold.pendingTry) {
    cards = [situationSideCard(app.game)];
  }
  if (!cards) clear(panelScroll);
  panel.hidden = !cards;
  panelTapeBtn.hidden = !tape;
  if (cards) {
    resultHud.fill(cards, own);
    requestAnimationFrame(syncPanelScroll);
  } else {
    syncPanelScroll();
  }
}

const yardsText = (v) => {
  const n = Math.round(v) || 0;
  return `${n > 0 ? "+" : ""}${n}`;
};
// The broadcast face has no minus sign of its own; its hyphen sits better in large figures.
const figures = (text) => text.replace("\u2212", "-");

// What the finished play covered and when its moments came, once a play.
const footprint = { of: null, n: 0, at: null };
function footprintOf(s) {
  if (!s || !app.frames.length) return null;
  if (footprint.of !== app.frames[0] || footprint.n !== app.frames.length) {
    footprint.of = app.frames[0];
    footprint.n = app.frames.length;
    footprint.at = playFootprint(app.frames, s.los, s.ballX);
  }
  return footprint.at;
}

function toggleBreakdown() {
  if (!app.lastEntry || !postPlayAll22Active()) return;
  app.breakdownOpen = !app.breakdownOpen;
  hudResult.cue(app.breakdownOpen ? "open" : "close");
  refreshAll();
}

function scrubBy(sec) {
  const lt = flow.loopTape;
  if (!lt) return;
  flow.toggleLoopPause(true);
  flow.setLoopTime(clamp(lt.t - DT + sec, 0, lt.duration));
  pacing.scrubbed(true);
  hudResult.cue("scrub");
  previewDirty = true;
  syncAll22Scrubber();
}

function toggleReplaySpeed() {
  replaySpeed = replaySpeed === 1 ? 0.5 : 1;
  if (app.loopReplay) app.loopReplay.speed = replaySpeed;
  hudResult.cue(replaySpeed !== 1 ? "toggleOn" : "toggleOff");
  syncAll22Scrubber();
}

// Put the bar away with nothing left in it: the last play's grade, a scrubber
// over its frames and its Next Snap button all belong to that play alone.
let playBanner = false;
function closeAll22Bar() {
  all22Dragging = false;
  all22El.classList.remove("enter");
  all22El.hidden = true;
  resultHud.close();
  // The teach tape carries its own controls, Stop included.
  const tape = !!app.replay && !!app.lastEntry && resultHud.openTape();
  if (!tape) resultHud.closeTape();
  bottomEl.hidden = tape;
  // The flow announces a tape just before it makes one; take hold before its first moment passes.
  if (!app.replay && app.lastEntry && !app.loopReplay) queueMicrotask(() => app.replay && closeAll22Bar());
}

function refreshAll22Bar() {
  const s = app.state;
  if (!postPlayAll22Active(s)) return closeAll22Bar();
  resultHud.closeTape();
  all22El.hidden = false;
  bottomEl.hidden = true;
  // The slab carries the outcome: the banner and the corner yardage have said it already.
  if (playBanner) clearSitBanner();
  syncYardage(null);

  const entry = app.lastEntry;
  const grading = !entry && gradePending(s);
  const sit = isSituation();
  const hold = situationHold();
  const done = app.game.over || (sit && app.game.sitGame.over);
  const info = sit ? sitCtrl.availableActions() : null;
  const nr = info && !done ? info.nextRunoff : null;
  const label = done ? (sit ? "Final whistle" : "See your day") : "Next Snap";
  const sub = !nr ? "" : nr.hitsTwoMin ? "To 2:00 warning" : nr.expires ? "Clock expires" : `-${nr.seconds}s runoff`;
  resultHud.render({
    s,
    entry,
    grading,
    slow: grading && !!app.gradeWait.long,
    open: !!app.breakdownOpen,
    over: hold && hold.series ? hold.series.over : null,
    next: hold ? null : { label, sub, quiet: !!(nr && nr.expires && info && info.timeout), runoff: nr, done },
    tools: sit && !grading ? situationClockTools(sitUiCtrl, { phase: s.phase, ...SIT_TOOL_OPTS }) : null,
  });
}

function syncAll22Scrubber() {
  if (all22El.hidden && !app.replay) return;
  resultHud.sync();
}

// The key each button answers to, shown on it wherever there is a keyboard.
const BUTTON_KEYS = { "To the line": "Space", Snap: "Space", Hut: "Space", "Stop tape": "Space", "Skip the run": "Space", Keep: "Space", "See your day": "Space", "Final whistle": "Space", Play: "W", "Point Mike": "M", "Slide Lion ◀": "Q", "Slide Ram ▶": "E", "Max protect": "P", "Base protect": "P", Audible: "A", "Hard count": "H", "Dummy call": "D", "Hear call": "R", Give: "G", Slide: "Space", "Set feet": "↓", Run: "R", Scramble: "E", "Throw away": "T", "Teach tape": "R" };
const keyFor = (label) => BUTTON_KEYS[label] || (label.startsWith("Next Snap") ? "Space" : label.startsWith("“") ? "K" : null);
const btn = (label, keys, fn, cls = "", disabled = false) => {
  const cap = keys || (keyFor(label) && [keyFor(label)]);
  return h("button", { class: `btn ${cls}`, type: "button", onclick: fn, disabled }, label, cap ? kbd(...cap) : null);
};

// What V does, for a screen with no keys: the other camera, by its name.
function camBtn(always = false) {
  if (!app.touch && !always) return null;
  const sky = view.mode === "sky";
  const onward = always && replayCam.cycles() ? replayCam.nextLabel() : null;
  if (onward) return h("button", { class: `btn fp-cam${sky ? " on" : ""}`, type: "button", "aria-label": `Switch to the ${onward.label} camera`, title: onward.title, onclick: () => toggleCam() }, h("i", { "aria-hidden": "true" }), h("span", { text: onward.label }), app.touch ? null : kbd("V"));
  return h(
    "button",
    { class: `btn fp-cam${sky ? " on" : ""}`, type: "button", "aria-label": sky ? "Switch to the helmet camera" : "Switch to the film camera", onclick: () => toggleCam() },
    h("i", { "aria-hidden": "true" }),
    h("span", { text: sky ? "Helmet" : "Film" }),
    app.touch ? null : kbd("V")
  );
}

// Whether the choice at the mesh is still open: not once he has kept it or asked for the give.
const meshOpen = (s) => !s.qbPulled && !(s.rpoRun && s.rpoRun.asked != null);

function refreshActions() {
  const s = app.state;
  if (!s) return;
  const out = [camBtn()].filter(Boolean);
  const sit = isSituation();
  const hold = situationHold();
  let runoff = null;
  const liveDock = s.phase === "live" && !s.tackle && !hold && !app.runFilm && !app.replay && !app.sitSnap && !app.postPlay;
  bottomEl.classList.toggle("fp-live", liveDock);
  bottomEl.classList.remove("has-primary");
  if (app.sitSnap || app.postPlay || incompletionTailActive(s) || postPlayAll22Active(s)) {
    presnapHud.show([]);
    return;
  }
  if (s.phase === "dead" && app.lastEntry && app.replay) {
    out.push(btn("Stop tape", null, () => stopTeachTape(), "primary"));
    presnapHud.show(out);
    return;
  }
  if (hold) {
    out.length = 0; // (on his own sideline there is one camera)
    out.push(...presnapHud.tools(sitUiCtrl, { phase: s.phase, ...SIT_TOOL_OPTS }));
    if (s.phase === "dead" && app.lastEntry && !app.replay && !hold.recap && !app.game.specialResult) out.push(btn("Teach tape", null, () => flow.startReplay()));
    presnapHud.show(out, { hold: true });
    return;
  }
  if (s.phase === "presnap" && app.huddle) {
    if (app.flow.stage === "call" || app.flow.stage === "relay") out.push(btn("To the line", null, () => flow.skipAhead(), "primary"));
    const pb = btn("Play", null, () => togglePlayCard(), playCard.isOpen(s) ? "on" : "");
    pb.dataset.playBtn = "";
    pb.setAttribute("aria-pressed", String(playCard.isOpen(s)));
    out.push(pb);
  } else if (s.phase === "presnap") {
    const armed = snapArmed(s);
    const reading = !keyIsHere(app, flow);
    const kept = snapIsKept(flow);
    const snapLabel = reading ? (kept && app.keying && app.keying.huts ? "Reading… held" : "Reading…") : armed ? "Snap armed" : s.snapCount === 2 ? (s.huts || s.queuedHuts ? "Snap" : "Hut") : "Snap";
    out.push(btn(snapLabel, null, () => primary(), armed ? "primary on" : "primary", armed || (reading && !kept)));
    const adjBtn = h(
      "button",
      {
        class: `btn${app.drawer === "adjust" || app.menu ? " on" : ""}`,
        type: "button",
        dataset: { drawerBtn: "adjust" },
        "aria-expanded": String(app.drawer === "adjust"),
        onclick: () => toggleDrawer("adjust"),
      },
      "Adjust",
      kbd("C")
    );
    out.push(adjBtn);
    const pb = btn("Play", null, () => togglePlayCard(), playCard.isOpen(s) ? "on" : "");
    pb.dataset.playBtn = "";
    pb.setAttribute("aria-pressed", String(playCard.isOpen(s)));
    out.push(pb);
  } else if (app.runFilm) {
    out.push(btn("Skip the run", null, () => skipGuard.button() || primary(), "primary"));
  } else if (s.phase === "live") {
    const can = pocketMoves(s);
    let hasPrimary = false;
    if (s.drop.option && meshOpen(s) && !s.tackle) {
      out.push(btn("Keep", null, () => keepSoon(), "primary"));
      hasPrimary = true;
    }
    if ((s.drop.rpo || s.drop.option) && meshOpen(s) && !s.tackle) {
      out.push(btn("Give", null, () => act({ type: "give" })));
      hasPrimary = true;
    }
    if (can.slide) {
      // Offered once Space will do it (lateThrow).
      if (!justCrossed(s)) {
        out.push(btn("Slide", null, () => pocketMove("slide"), "primary"));
        hasPrimary = true;
      }
    } else if (can.plant || (can.run && ownExit(s))) {
      if (can.plant) out.push(btn("Set feet", null, () => pocketMove("plant")));
      out.push(btn("Run", null, () => pocketMove("run")));
    } else if (can.climb || can.escape || can.run) {
      out.push(btn("Scramble", null, () => scramble()));
    }
    if (canPass(s)) out.push(btn("Throw away", null, () => throwAwaySoon()));
    bottomEl.classList.toggle("has-primary", hasPrimary);
  } else if (s.phase === "dead" && !app.replay && (app.lastEntry || sit)) {
    const done = app.game.over || (sit && app.game.sitGame.over);
    const info = sit ? sitCtrl.availableActions() : null;
    const nr = info && !done ? info.nextRunoff : null;
    runoff = nr;
    const nextLabel = done ? (sit ? "Final whistle" : "See your day") : "Next Snap";
    const timeoutUrgent = !!(nr && nr.expires && info && info.timeout);
    out.push(btn(nextLabel, null, () => primary(), timeoutUrgent ? "" : "primary"));
  }
  if (sit && s.phase === "presnap") {
    out.push(...presnapHud.tools(sitUiCtrl, { phase: s.phase, ...SIT_TOOL_OPTS }));
  }
  presnapHud.show(out, { live: liveDock, runoff });
  if (app.drawer) renderDrawer();
}

let wornTheme = null;
// `synced`: the caller measures the clearance right after this.
function refreshHud(synced = false) {
  const s = app.state;
  if (!s) return;
  const sitMode = isSituation();
  const hold = situationHold();
  let parts;
  if (sitMode) {
    parts = situationScorebug(app.game, app.theme);
  } else {
    const sit = situationLine({ ...app.scenario, down: s.down, togo: s.togo, los: s.los }, app.game);
    const snapNum = Math.max(1, Math.min(app.game.total, app.game.index + (s.phase === "dead" && app.lastEntry ? 0 : 1)));
    parts = [h("span", { class: "snap-num", text: `${snapNum}/${app.game.total}` }), h("span", { class: "dd", text: sit.dd }), h("span", { text: sit.spot })];
  }
  if (app.theme && wornTheme !== app.theme) {
    wornTheme = app.theme;
    tv.wear(stage, ourLook(app.theme));
  }
  if (!sitScoresKept()) scoreboard.show(parts, sitMode && ((bug) => updateSituationClockHud(bug, app.game, panel, sitLiveElapsed(s))));
  hudTl.hidden = !hudTl.firstChild;
  const right = [];
  if (hold && !app.postPlay && !incompletionTailActive(s)) {
    if (hold.recap) lowerThird.hidden = true;
  } else if (s.phase === "presnap") {
    if (sitMode && app.game.pendingTwoPt) {
      right.push(h("span", { class: "playclock", text: "2-Pt" }));
    } else {
      right.push(h("span", { class: "playclock", "data-playclock": "", text: String(Math.max(0, Math.ceil(s.playClock))) }));
    }
  }
  hudTr.hidden = !scoreboard.showClock(right);
  scoreboard.fit();
  // Measured here only for what is placed before the caller measures again.
  if (synced !== true || presnapHud.places(s) || (app.pocket.mode === "choose" && s.phase === "live")) syncBottomClearance();
  else syncHudScale();
  if (s.phase === "dead" || app.sideline || app.sitSnap) radio.hidden = true;
  stage.classList.toggle("live-hud", !hold && !app.replay && !app.sitSnap && !app.sideline && (s.phase === "live" || s.phase === "air" || s.phase === "yac" || !!app.postPlay || incompletionTailActive(s)));
  syncPlayCard();
  // The scramble choice.
  const choosing = app.pocket.mode === "choose" && s.phase === "live";
  choiceEl.hidden = !choosing;
  stage.classList.toggle("slow", choosing && app.pocket.slow);
  if (choosing) {
    const can = pocketMoves(s);
    for (const b of choiceEl.querySelectorAll("[data-move]")) b.disabled = !({ climb: can.climb, left: can.escape, right: can.escape, run: can.run }[b.dataset.move]);
    liveHud.choosing(true, app.pocket, s, can);
  } else liveHud.choosing(false);
}

// Seconds of the play the series' clock has yet to take off, or null.
function sitLiveElapsed(s) {
  return scoreboard.elapsed(s);
}

// The parts of the HUD that change during a play, a few times a second.
function tickHud() {
  const s = app.state;
  if (!s) return;
  const kept = sitScoresKept();
  if (isSituation() && !kept) {
    const liveElapsed = sitLiveElapsed(s);
    updateSituationClockHud(scoreboard.clockCell(), app.game, panel, liveElapsed);
  }
  if (!kept) scoreboard.tickClock();
  tickPressure(s);
  syncAll22Scrubber();

  // The play log as barks and game events, the beats and the caption.
  if (!app.sitSnap && !app.sideline) flow.pumpEvents();
  if (playCard.isOpen(s)) syncPlayCard();
}

// The rush at the edge of his vision: the side it's coming from glows as it
// gets close (both, low, when it's behind him). He feels it; he doesn't
// watch it.
function tickPressure(s) {
  const felt = s.phase === "live" && s.ball.state === "held" && !s.tackle && !app.replay && view.mode === "helmet" && s.pressure.ttc < 1.5;
  liveHud.pressure(s.pressure.ttc, felt ? angleDiff(view.yaw + (headTurn(view)?.yaw || 0), s.pressure.angle) : null);
  const pp = app.postPlay;
  if (pp && pp.state === s && !pp.announced && s.phase === "dead") {
    pp.announced = true;
    earlyPlayBanner(s);
  }
  liveHud.follow();
}

const liveHud = hudLive.createLiveHud({
  stage,
  layout: hudLayout,
  scale: () => hudScale,
  clock,
  calm: () => reduceMotion.matches,
  settling: () => !!app.postPlay || ui.dirty,
  flush: () => app.state && flushUI(),
  snapped: () => !!app.state && app.state.phase !== "presnap",
  app,
  board: hudLive.createBoardWatch({
    picture: () => picture,
    camera: (c, aspect) => (app.sideline || app.sitSnap || (view.mode !== "helmet" && !panel.hidden) ? null : cameraOf(view, 0, c, aspect, true)),
    los: () => (app.state ? app.state.los : NaN),
  }),
  els: { radio, radioText, radioMeta, toast: bark, banner: hudCenter, yardage: yardageEl, choice: choiceEl, helmet: helmetEl, edges },
  onCancelChoice: () => {
    closeChoice(app.pocket);
    holdLook();
    refreshAll();
  },
});

let barkTimer = null;
let sitNews = false; // clock news outlasts the cut to the replay
function clearBark() {
  sitNews = false;
  cancel(barkTimer);
  barkTimer = null;
  liveHud.hush();
  bark.textContent = "";
  bark.hidden = true;
}

function barkKind(text) {
  const evs = app.state && app.state.events;
  for (let i = Math.min(app.eventsSeen || 0, evs ? evs.length : 0) - 1, n = 0; i >= 0 && n < 6; i--, n++) if (evs[i].text === text) return evs[i].kind;
  return "";
}

function showBark(text, ms = 1500, kind = "") {
  const stay = liveHud.say(text, ms, kind);
  if (!stay) return;
  sitNews = false;
  cancel(barkTimer);
  barkTimer = later(() => (bark.hidden = true), stay);
}

function showBanner(text, tone, { persist = false, belowBoard = false, state = null, ms = 1600 } = {}) {
  if (!liveHud.announce(text, tone, { persist, belowBoard, state, ms })) return;
  cancel(app.bannerTimer);
  if (!persist) app.bannerTimer = later(() => (hudCenter.hidden = true), ms);
}

// A play's banner shows only when there is time to read it before the cut.
function showPlayBanner(text, tone) {
  const s = app.state;
  const pp = app.postPlay;
  if (!playBanner || !pp || pp.state !== s) return showBanner(text, tone, { state: playBanner ? s : null });
  const hold = situationHold();
  if (hold && (hold.recap || app.game.specialResult)) return showBanner(text, tone, { state: s });
  const b = hudLive.bannerOf(text, tone);
  if (b.kind === "dime" && pp.elapsed < pp.replayAt) {
    pp.holdForBanner = true;
    pp.replayAt = hudLive.dimeHold(pp.replayAt, pp.elapsed);
  }
  const left = pp.replayAt - pp.elapsed;
  if (hudLive.bannerPlan(b, left) === "show") showBanner(text, tone, { state: s, ms: left * 1000 });
}

function earlyPlayBanner(s) {
  const pp = app.postPlay;
  if (pp.settled) return;
  const text = hudLive.earlyBanner(s, { twoPt: !!(app.scenario && app.scenario.isTwoPt) });
  if (!text) return;
  pp.holdForBanner = true;
  pp.replayAt = hudLive.bannerHold(text, pp.replayAt);
  playBanner = true;
  showBanner(text, text === "Touchdown" ? "good" : "bad", { state: s, ms: (pp.replayAt - pp.elapsed) * 1000 });
}

function showLowerThird(entry) {
  resultHud.lower(entry, app.state);
  lowerThird.hidden = false;
  lowerThird.classList.remove("enter");
  void lowerThird.offsetWidth;
  lowerThird.classList.add("enter");
}

// ---------------------------------------------------------------- input

function toggleCam() {
  if (replayCam.cycles()) return replayAngles.next();
  view.mode = view.mode === "helmet" ? "sky" : "helmet";
  view.snapped = true;
  app.cut = true;
  previewDirty = true;
  syncCamButton();
  refreshAll();
}
function syncCamButton() {
  syncLinesButton();
}

let linesOverride = params.get("lines");
let skyLines = null;
const showLines = () => (replayCam.casting ? replayCam.lines ?? linesShown("helmet", prefs.lines, linesOverride) : view.mode === "sky" && linesOverride === null && skyLines !== null ? skyLines : linesShown(view.mode, prefs.lines, linesOverride));
function syncLinesButton() {}
function toggleLines() {
  const next = !showLines();
  if (replayCam.casting) {
    replayCam.lines = next;
    previewDirty = true;
    return;
  }
  linesOverride = null;
  if (view.mode === "helmet") {
    prefs.lines = next;
    savePrefs();
  } else {
    skyLines = next;
  }
  syncLinesButton();
}

const ARROWS = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
const WASD = { KeyW: "up", KeyS: "down", KeyA: "left", KeyD: "right" };

// The arrow keys after the snap: with the choice open they pick it, and
// otherwise left and right look around (see below); outside the pocket up runs and down sets his feet; downfield, down slides.
function arrowMove(dir) {
  const s = app.state;
  const can = pocketMoves(s);
  if (app.pocket.mode === "choose") {
    if (dir === "up") pocketMove("climb");
    else if (dir === "left" || dir === "right") pocketMove(dir);
    else if (dir === "down") pocketMove(can.plant ? "plant" : "run");
    return;
  }
  if (can.slide && dir === "down") pocketMove("slide");
  else if (can.plant && dir === "up") pocketMove("run");
  else if (can.plant && dir === "down") pocketMove("plant");
}

window.addEventListener("keydown", (ev) => {
  // Ctrl, Cmd and Alt chords belong to the browser.
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
  let code = keyCode(ev);
  if (lostLayer) return;
  if (closeSheet && code === "Escape") return closeSheet();
  // The replay's scrubber keeps the arrows once it has been dragged; every other key is still the game's.
  if (ev.target && (ev.target.tagName === "SELECT" || (ev.target.tagName === "INPUT" && (ev.target.type !== "range" || (ARROWS[code] && !ev.target.hasAttribute("data-all22-range")))))) return;
  if (code === "Backquote") return togglePerf();
  if (ev.key === "?" && !ev.repeat) {
    ev.preventDefault();
    return closeSheet ? closeSheet() : showHelp();
  }
  if (!overlay.hidden) {
    if (closeSheet) return;
    if (overlayKeys && overlayKeys(ev, code)) return;
    if (code === "Escape") {
      if (overlayEsc) overlayEsc();
      else if (app.game && overlayName !== "loading") closeOverlay();
    } else if ((code === "Space" || code === "Enter") && overlayGo && !ev.repeat) {
      // On one of the overlay's own buttons they press that one.
      if (overlay.contains(ev.target) && ev.target.closest("button, a, summary")) return;
      ev.preventDefault();
      overlayGo();
    }
    return;
  }
  const s = app.state;
  if (!s) return;
  code = more.key(ev, code);
  if (!code) return;
  // Enter moves the game on as Space does, except on a control reached by keyboard and in live play.
  if (code === "Enter" && s.phase !== "live" && !app.menu && !ownsEnter(ev.target)) {
    ev.preventDefault();
    code = "Space";
  }
  // An echo of the press that closed a menu, or Space for a button reached with Tab.
  if (code === "Space" && uiInput.key(ev)) return ev.preventDefault();
  if (code === "Space" || ARROWS[code]) ev.preventDefault();
  if (ARROWS[code]) {
    const dir = ARROWS[code];
    const across = dir === "left" || dir === "right";
    if (across && s.phase === "dead" && flow.loopTape && !app.paused) return scrubBy(dir === "left" ? -0.25 : 0.25);
    if (s.phase === "live" && (!across || app.pocket.mode === "choose")) {
      if (!ev.repeat) arrowMove(dir);
    } else {
      app.ease = null;
      app.lookSource = "keys";
      app.held[ARROWS[code]] = true;
    }
    return;
  }
  if (WASD[code] && s.phase === "live" && !app.replay && !app.sitSnap && !app.postPlay && !app.runFilm && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
    if (app.pocket.mode === "choose" && !ev.repeat) {
      const move = choiceMove(WASD[code], pocketMoves(s));
      if (move && pocketMove(move)) return input.pickedWith(WASD[code]);
    }
    if (!ev.repeat) input.pairWith(app.wasd, WASD[code]);
    pressWasd(app.wasd, WASD[code], ev.repeat);
    if (!ev.repeat) input.pressed(WASD[code], s);
    return;
  }
  if (code === "Tab" && s.phase === "presnap") {
    if (situationHold()) return;
    ev.preventDefault();
    if (!ev.repeat) holdPlayCard(true);
    return;
  }
  if (code === "Tab" && live(s) && canPass(s) && !s.throwQueue && app.pocket.mode !== "choose") {
    ev.preventDefault();
    if (!ev.repeat) input.cycle(s, ev.shiftKey ? -1 : 1, aspectNow());
    return;
  }
  if (code === "Escape") {
    if (ev.repeat) return;
    if (app.pocket.mode === "choose") {
      closeChoice(app.pocket);
      refreshAll();
      return;
    }
    if (app.drawer) {
      closeDrawer();
      refreshAll();
      return;
    }
    if (!app.menu && playCard.expanded && playCard.isOpen(s)) {
      playCard.expand(false);
      playCard.hold(false);
      return syncPlayCard();
    }
    if (!app.menu && app.breakdownOpen && app.lastEntry && postPlayAll22Active()) return toggleBreakdown();
    return app.menu ? closeMenu() : app.replay ? stopTeachTape() : showMenu();
  }
  if (ev.repeat) return;
  if (code === "KeyV") return toggleCam();
  if (code === "KeyL") return toggleLines();
  // An open audible menu takes the number keys.
  if (app.menu) {
    const m = code.match(/^Digit([1-9])$/);
    if (m) return pickAudible(Number(m[1]) - 1);
    if (code === "KeyA") return closeMenu();
  }
  if (app.sitSnap) {
    if (code === "Space") return finishSitSnap();
    return;
  }
  if (isSituation() && !app.replay && !app.postPlay && !incompletionTailActive(s) && !gradePending(s)) {
    const info = sitCtrl.availableActions();
    if (info && info.recap) {
      if (code === "Space") return triggerSitNext();
      return;
    }
    if (info && info.pendingTry) {
      if (replayKey(code)) return;
      if (code === "Digit1") return triggerSitTry("pat");
      if (code === "Digit2") return triggerSitTry("two");
      if (s.phase === "dead" && code === "KeyR" && app.lastEntry) return flow.startReplay();
      return;
    }
    if (info && info.series && info.series.over) {
      if (replayKey(code)) return;
      if (code === "Space") return triggerSitAdvance({ onside: false });
      if (code === "KeyO" && info.canOnside) return triggerSitAdvance({ onside: true });
      if (s.phase === "dead" && code === "KeyR" && app.lastEntry && !app.game.specialResult) return flow.startReplay();
      return;
    }
    if (info && !info.pendingTwoPt && (s.phase === "presnap" || s.phase === "dead")) {
      const justEnded = s.phase === "dead" && clock.now() - deadPhaseAt < 400;
      if (code === "KeyO") {
        if (info.timeout) return sitCtrl.callOffenseTimeout();
        return showBark(
          info.series.timeouts <= 0
            ? "No timeouts left."
            : info.series.deadBallTimeout && info.series.deadBallTimeout.off
              ? "Already called timeout on this dead ball."
              : "Timeout unavailable right now."
        );
      }
      if (code === "KeyX") {
        if (info.spike) return triggerSitSpike();
        return showBark(info.series.running ? "Cannot spike right now." : "Cannot spike — clock is already stopped.");
      }
      if (code === "KeyN") {
        if (info.kneelOffered) return triggerSitKneel();
        return showBark(
          info.series.us < info.series.them
            ? "Trailing — kneel is only available when tied or ahead."
            : "Kneel unavailable right now."
        );
      }
      if (code === "KeyG") {
        if (justEnded) return;
        if (info.fg) return triggerSitFieldGoal();
        return showBark(fieldGoal(info.series).dist > MAX_FG_DIST ? `Out of field goal range (max ${MAX_FG_DIST} yd).` : "Field goal unavailable right now.");
      }
      if (code === "KeyU") {
        if (info.punt) return triggerSitPunt();
        return showBark(info.series.down !== 4 ? "Punt is only available on 4th down." : "Inside opponent 25 — punt unavailable.");
      }
      if (code === "KeyT") {
        if (justEnded) return;
        return sitCtrl.toggleTempo();
      }
    }
  }
  if (code === "Space" && s.phase === "live" && input.strayKey(ev, s) && !pocketMoves(s).slide) return;
  if (code === "Space" && s.phase === "presnap" && !app.huddle) input.moved(null);
  if (code === "Space") return primary(ev.shiftKey ? "lob" : "bullet");
  if (s.phase === "presnap") {
    if (code === "KeyW") return togglePlayCard();
    if (code === "KeyR") return flow.replayTheCall();
    if (app.huddle) return;
    if (!app.paused) refuse(lineRefusal({ KeyK: "kill", KeyQ: "slideLeft", KeyE: "slideRight", KeyP: "maxProtect" }[code], s));
    if (code === "KeyC") toggleDrawer("adjust");
    else if (code === "KeyM") pointMike(null, ev.shiftKey ? -1 : 1);
    else if (code === "KeyQ") setSlide(-1);
    else if (code === "KeyE") setSlide(1);
    else if (code === "KeyA") openAudibles();
    else if (code === "KeyK" && !s.headsetCut) act({ type: "kill" });
    else if (code === "KeyH") act({ type: "hardCount" });
    else if (code === "KeyD") act({ type: "dummy" });
    else if (code === "KeyP") act({ type: "maxProtect" });
    return;
  }
  if (s.phase === "live") {
    const throwType = ev.shiftKey ? "lob" : "bullet";
    code = throwCode(code, ev.key);
    const m = code.match(/^Digit([1-6])$/);
    if (m) {
      const r = s.reads.find((x) => x.n === Number(m[1]));
      if (r && canPass(s)) throwTo(r.id, throwType);
      else if (!r) refuse(throwRefusal("read", s, m[1]));
    } else if (code === "KeyC") {
      const back = checkdownBack(s);
      if (back && canPass(s)) throwTo(back.id, throwType);
      else if (!back) refuse(throwRefusal("check", s));
    } else if (/^Key([XZYHF])$/.test(code) && canPass(s)) {
      const letter = code.slice(3);
      const rec = s.offense.find((p) => eligible(s, p) && String(p.label || "").toUpperCase() === letter);
      if (rec) throwTo(rec.id, throwType);
      else refuse(throwRefusal("label", s, letter));
    } else if (code === "KeyT") {
      if (canPass(s)) throwAwaySoon();
    } else if (code === "KeyG") {
      if (!act({ type: "give" })) refuse(throwRefusal("give", s));
    } else if (code === "KeyE") scramble();
    else if (code === "KeyR" && !pocketMove("run")) input.later("run", s);
    return;
  }
  if (s.phase === "dead" && replayKey(code)) return;
  if (s.phase === "dead" && code === "KeyR" && app.lastEntry) {
    if (app.replay) stopTeachTape();
    else flow.startReplay();
  }
});

// The replay's own keys: B for the breakdown, P to pause, H for half speed.
function replayKey(code) {
  if (app.paused || !postPlayAll22Active()) return false;
  if (code === "KeyB") toggleBreakdown();
  else if (code === "KeyP" && flow.loopTape) {
    flow.toggleLoopPause();
    syncAll22Scrubber();
  } else if (code === "KeyH" && flow.loopTape) toggleReplaySpeed();
  else return false;
  return true;
}

window.addEventListener("keyup", (ev) => {
  const code = more.keyUp(ev, keyCode(ev));
  if (ARROWS[code]) app.held[ARROWS[code]] = false;
  if (WASD[code]) {
    app.wasd[WASD[code]] = false;
    input.lifted(WASD[code]);
  }
  if (code === "Tab") holdPlayCard(false);
  // A Mac sends no keyup for keys let go while Command is down.
  if (code === "MetaLeft" || code === "MetaRight") letGoOfKeys();
});
function letGoOfKeys() {
  for (const k of Object.keys(app.held)) app.held[k] = false;
  clearWasd(true);
  holdPlayCard(false);
}
function letGoOfAll() {
  letGoOfKeys();
  cancelHoldThrow();
  input.drop();
  input.rest();
  thumbs.clear();
  turningThumb = null;
}
window.addEventListener("blur", () => {
  input.blurred();
  letGoOfAll();
});
window.addEventListener("focus", () => input.focused());
document.addEventListener("visibilitychange", () => {
  if (document.hidden) letGoOfAll();
});
// A menu over the game takes every held input with it.
new MutationObserver(() => !overlay.hidden && letGoOfAll()).observe(overlay, { attributes: true, attributeFilter: ["hidden"] });

// A button pressed with the mouse gives the keyboard back to the game, so
// Enter and Space go on meaning what they mean on the field.
stage.addEventListener("click", (ev) => {
  const b = ev.target && ev.target.closest ? ev.target.closest("button") : null;
  if (b && ev.detail > 0 && document.activeElement === b) b.blur();
});
window.addEventListener("pointerdown", (ev) => {
  const s = app.state;
  if (!s || byThumb(ev) || ev.button !== 0) return;
  if (s.phase !== "live" || !overlay.hidden || app.paused) input.moved(ev);
}, { capture: true });

// Thumbs. A screen with no pointer over it has no free mouse look, so a drag
// anywhere on the field, or off a throw chip, turns his head instead, and
// nothing under a thumb happens until it lifts: only then is it known not to
// be a drag. One thumb turns his head at a time, so the other can throw.
const byThumb = (ev) => !!ev && (ev.pointerType === "touch" || ev.pointerType === "pen");
const lateBy = (ev) => clamp(performance.now() - ev.timeStamp, 0, 500);
const thumbs = new Map();
let turningThumb = null;

// A browser makes a click of a touch only when it is the one finger down, so
// with a thumb on the field the buttons over it would do nothing. They are
// pressed here instead, as the finger lifts, and the click that a lone finger
// still brings after it is dropped, whatever it lands on by then. (In the
// windows over the game, which scroll under a finger and need only the one,
// that goes just for the touch that brings in the thumb layout.)
const buttonAt = (el) => {
  const b = el && el.closest ? el.closest("button") : null;
  return b && !marksEl.contains(b) ? b : null;
};
let pressed = null;
function pressButton(t, ev) {
  pressed = { at: ev.timeStamp, x: ev.clientX, y: ev.clientY };
  const b = pressedButton(t, (x, y) => buttonAt(document.elementFromPoint(x, y)), [...document.querySelectorAll("button")]);
  if (b && !b.disabled) b.click();
}
// Safari labels that click a mouse's, so it is known by its time and place
// alone. A real mouse press clears `pressed` as it goes down.
window.addEventListener(
  "click",
  (ev) => {
    if (!ev.isTrusted || !pressed) return;
    if (ev.timeStamp - pressed.at > 700 || Math.hypot(ev.clientX - pressed.x, ev.clientY - pressed.y) > 24) return;
    pressed = null;
    ev.stopImmediatePropagation();
    ev.preventDefault();
  },
  { capture: true }
);

function setTouch(on) {
  cancelTouchLater();
  if (app.touch === on) return;
  app.touch = on;
  document.body.classList.toggle("touch", on);
  // (Not under the press that did it: that would take the button it is on away.)
  later(refreshAll, 300);
}

// Native controls (select, label, link, summary) rely on the browser's own
// tap handling, so hold off on switching into the taller touch layout until
// the first tap after a mouse lands on them.
let touchLater = null;
function cancelTouchLater() {
  if (!touchLater) return;
  touchLater.cancel();
  touchLater = null;
}
function deferTouch(target) {
  cancelTouchLater();
  const label = target.closest && target.closest("label");
  const field = (target.closest && target.closest("select")) || (label && label.control && label.control.tagName === "SELECT" ? label.control : null);
  let timer = 0;
  const done = () => {
    if (!touchLater) return;
    cancelTouchLater();
    setTouch(true);
  };
  const finish = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (field && document.activeElement === field) return;
      done();
    }, 400);
  };
  const onClick = () => {
    if (field) return;
    clearTimeout(timer);
    timer = setTimeout(done, 0);
  };
  window.addEventListener("pointerup", finish, { once: true });
  window.addEventListener("pointercancel", finish, { once: true });
  window.addEventListener("click", onClick);
  if (field) {
    field.addEventListener("change", done, { once: true });
    field.addEventListener("blur", done, { once: true });
  }
  touchLater = {
    cancel() {
      clearTimeout(timer);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      window.removeEventListener("click", onClick);
      if (field) {
        field.removeEventListener("change", done);
        field.removeEventListener("blur", done);
      }
    },
  };
}
if (matchMedia("(hover: none) and (pointer: coarse)").matches) setTouch(true);

window.addEventListener(
  "pointerdown",
  (ev) => {
    if (!byThumb(ev)) {
      pressed = null;
      cancelTouchLater();
      return;
    }
    const over = buttonAt(ev.target);
    if (!app.touch && !over && ev.target && ev.target.closest && ev.target.closest("select, label, a, summary")) {
      pressed = null;
      app.lookSource = "touch";
      deferTouch(ev.target);
      return;
    }
    const first = !app.touch;
    setTouch(true);
    pressed = null;
    app.lookSource = "touch";
    const button = over && (first || stage.contains(over)) ? over : null;
    if (button || ev.target === canvas || marksEl.contains(ev.target)) thumbs.set(ev.pointerId, { ...thumbDown(ev.clientX, ev.clientY, ev.timeStamp), field: ev.target === canvas, button });
  },
  { capture: true }
);

window.addEventListener(
  "pointermove",
  (ev) => {
    const t = thumbs.get(ev.pointerId);
    const by = t && thumbMove(t, ev.clientX, ev.clientY);
    if (!by || t.button) return;
    if (holdThrow && holdThrow.pointerId === ev.pointerId) cancelHoldThrow();
    if (!thumbs.has(turningThumb)) turningThumb = ev.pointerId;
    if (turningThumb !== ev.pointerId || !app.state || app.paused || app.pocket.mode === "choose") return;
    app.ease = null;
    input.thumb(by.dx, by.dy);
  },
  { capture: true }
);

function liftThumb(ev) {
  const t = thumbs.get(ev.pointerId);
  thumbs.delete(ev.pointerId);
  if (turningThumb === ev.pointerId) turningThumb = null;
  return t;
}
window.addEventListener("pointerup", (ev) => {
  const t = liftThumb(ev);
  if (!t) return;
  if (t.button) return t.turning ? undefined : pressButton(t, ev);
  // (Closing the choice or a drawer costs nothing, however long the thumb rested.)
  if (t.field && (isTap(t, ev.timeStamp) || (!t.turning && (app.pocket.mode === "choose" || app.drawer || app.menu)))) tapField(t.body);
});
window.addEventListener("pointercancel", liftThumb);

// The browser's own idea of a drag (scroll, go back, pull to refresh) and of a
// long press (select, a menu) has no place on the field.
onCanvas("touchstart", (ev) => ev.preventDefault(), { passive: false });
marksEl.addEventListener("contextmenu", (ev) => ev.preventDefault());

// Cancel a pending chip hold-throw immediately in capture phase if dragged off
// the chip, restoring free mouse look on that same pointermove.
window.addEventListener("pointermove", checkHoldDrag, { capture: true });

// Unified free mouse look over the field (ignoring HUD overlays so clicking
// the play card, drawers, or All-22 scrubber never whips the helmet around).
stage.addEventListener("pointermove", (ev) => {
  if (ev.pointerType !== "mouse") return;
  if (holdThrow) {
    // The button came up where the page couldn't hear it.
    if (ev.buttons === 0 && ev.isTrusted) cancelHoldThrow();
    else return;
    input.rest();
  }
  setTouch(false);
  const r = canvas.getBoundingClientRect();
  if (!(r.width > 0) || !(r.height > 0)) return;
  const nx = clamp(((ev.clientX - r.left) / r.width) * 2 - 1, -1, 1);
  const ny = clamp(((ev.clientY - r.top) / r.height) * 2 - 1, -1, 1);
  const m = app.mouseLook;
  const dx = pointerAt.x === null ? 0 : ev.clientX - pointerAt.x;
  const dy = pointerAt.y === null ? 0 : ev.clientY - pointerAt.y;
  pointerAt.x = ev.clientX;
  pointerAt.y = ev.clientY;
  const over = (sel) => !!(ev.target && ev.target.closest && ev.target.closest(sel));
  const chip = turnTags.on ? turnTags.under(ev) : ev.target && ev.target.closest ? ev.target.closest(".fp-target[data-target-id]") : null;
  const onUi = !chip && (over(OVER_UI) || (ev.target !== canvas && !marksEl.contains(ev.target) && over("button, input, select, a")));
  input.point(ev.clientX - r.left, ev.clientY - r.top, !onUi, chip ? chip.dataset.targetId : null);
  if (onUi) {
    if (view.mode === "helmet") holdLook();
    return;
  }
  if (view.mode === "helmet") {
    if (app.pocket.mode === "choose" || app.drawer || app.menu) return holdLook();
    // In the helmet a chip under the pointer holds his head still; from the film camera the pointer is his eyes either way.
    if (chip) return app.lookSource === "mouse" ? input.restOn(nx) : undefined;
    if (app.lookSource !== "mouse") m.held = true;
    if (!input.steer(nx, ny, dx, dy)) return;
  } else if (Math.abs(dx) + Math.abs(dy) > 0) input.letGo();
  app.lookSource = "mouse";
  app.mouse.nx = nx;
  app.mouse.ny = ny;
});
const pointerAt = { x: null, y: null };
stage.addEventListener("pointerleave", (ev) => {
  if (ev.pointerType !== "mouse") return;
  input.leave();
  pointerAt.x = pointerAt.y = null;
});
const aspectNow = () => (picture ? picture.size.w / picture.size.h : 16 / 9);

// The head stays put; the next move of the mouse takes it from there.
function holdLook() {
  app.mouseLook.held = true;
  app.mouseLook.steering = false;
  app.held.left = app.held.right = app.held.up = app.held.down = false;
}

// At the snap his eyes come level. A quick throw to one side, or any snap on
// an upright screen, then opens toward the play's first reads, unless he had
// already turned to look somewhere himself.
function lookAtSnap(s) {
  app.look.pitch = 0;
  app.mouse.ny = 0;
  app.mouseLook.relevel = true;
  app.ease = null;
  if (!ctl.openingTurn) return;
  if (view.mode !== "helmet" || Math.abs(app.look.yaw) > 0.2) return;
  const to = openingYaw(s, aspectNow());
  const follow = app.lookSource === "touch" && uprightness(aspectNow()) > 0.5;
  if (!to && !follow) return;
  const quick = !!(s.drop && s.drop.rpo);
  // (The exchange itself is watched: the turn starts as the ball reaches him.)
  app.ease = { to, from: quick ? 0.15 : snapDuration(s) * 0.8, rate: quick ? 16 : 7, most: quick ? 7 : 4, until: follow ? Math.max(1, (s.drop.setTime || 1) + 0.3) : 0, opening: true };
}

// Floating receiver throw chips: short click/tap = bullet, ~190 ms hold = lob.
marksEl.addEventListener("pointerdown", pressTag);
function pressTag(ev) {
  if (turnTags.takes && turnTags.press(ev, pressTag, pressCanvas, true)) return;
  const chip = ev.target && ev.target.closest ? ev.target.closest(".fp-target[data-target-id]") : null;
  if (!chip) return;
  if (!byThumb(ev) && rightPress(ev)) {
    ev.preventDefault();
    if (input.rightClick(ev, "tag")) return;
    if (ctl.rightClickAway && !input.stray(ev) && live(app.state) && app.pocket.mode !== "choose" && canPass(app.state)) throwAwaySoon();
    return;
  }
  if (ev.button !== 0) return;
  ev.preventDefault();
  ev.stopPropagation();
  if (!byThumb(ev) && input.stray(ev)) return;
  const his = byThumb(ev) && chipUnder(ev);
  if (his) return beginHoldThrow(his.id, his.el, ev);
  if (!byThumb(ev)) {
    const r = canvas.getBoundingClientRect();
    const lit = input.onTag(chip.dataset.targetId, ev.clientX - r.left, ev.clientY - r.top);
    if (lit) return beginHoldThrow(lit.id, lit.el, ev);
  }
  beginHoldThrow(chip.dataset.targetId, chip, ev);
}

// A tag reached from the keyboard, or by assistive tech, throws when activated.
marksEl.addEventListener("click", (ev) => {
  const chip = ev.target && ev.target.closest ? ev.target.closest(".fp-target[data-target-id]") : null;
  if (chip && ev.detail === 0 && !byThumb(ev)) throwTo(chip.dataset.targetId, ev.shiftKey ? "lob" : "bullet");
});
// Control-click is a right-click on a Mac.
const onMac = /Mac/.test(navigator.platform || "");
const rightPress = (ev) => ev.button === 2 || (onMac && ev.button === 0 && ev.ctrlKey);

window.addEventListener("pointerup", (ev) => {
  all22Dragging = false;
  if (holdThrow) finishHoldThrow(ev);
});
window.addEventListener("pointercancel", (ev) => {
  all22Dragging = false;
  if (!holdThrow || holdThrow.pointerId == null || ev.pointerId == null || ev.pointerId === holdThrow.pointerId) cancelHoldThrow();
});

// Direct canvas clicks: right-click points Mike at the line or throws away
// live; left-click/hold near a visible receiver chip (or aimed receiver) fires
// bullet/lob, or advances huddle/run-film/slide/sideline.
onCanvas("pointerdown", pressCanvas);
function pressCanvas(ev) {
  if (turnTags.takes && turnTags.press(ev, pressTag, pressCanvas, false)) return;
  if (byThumb(ev)) return pressField(ev);
  if (uiInput.echo(ev)) return;
  const s = app.state;
  if (s && !app.paused && app.pocket.mode === "choose") {
    if (ev.button === 0) {
      dismissChoice();
      input.moved(ev);
    }
    return;
  }
  if (!s || app.paused || app.pocket.mode === "choose") return;
  if (app.sitSnap) {
    if (ev.button === 0) finishSitSnap();
    return;
  }
  if (app.drawer || app.menu) {
    closeDrawer();
    closeMenu();
    refreshAll();
    if (ev.button === 0 && s.phase === "presnap") return;
  }
  const hold = situationHold();
  if (hold) {
    if (ev.button === 0) pressSideline(hold);
    return;
  }
  if (rightPress(ev)) {
    if (s.phase === "presnap" && !app.huddle) {
      const under = mikeUnder(s, ev);
      if (under) app.aimMikeId = under !== s.mikeId ? under : null;
      if (app.aimMikeId) pointMike(app.aimMikeId);
    } else if (input.rightClick(ev, "field") || !ctl.rightClickAway || input.stray(ev)) {
      return;
    } else if (canPass(s)) {
      throwAwaySoon();
    }
    return;
  }
  if (ev.button !== 0) return;
  if (s.phase === "presnap" && app.huddle) return flow.skipAhead();
  if (app.runFilm && skipGuard.click(ev)) return;
  if (app.runFilm) return flow.skipFilm();
  if (s.phase === "live") {
    if (input.stray(ev)) return;
    if (pocketMoves(s).slide && lateThrow(s)) return;
    if (pocketMoves(s).slide) return pocketMove("slide");
    if (s.drop.option && !s.qbPulled) return keepSoon();
    if (canPass(s)) {
      const r = canvas.getBoundingClientRect();
      const cx = ev.clientX - r.left;
      const cy = ev.clientY - r.top;
      const pick = input.under(cx, cy);
      if (pick) return beginHoldThrow(pick.id, pick.el, ev);
      seeDock();
      const aimed = input.away(cx, cy);
      if (aimed && beginHoldThrow(aimed.id, aimed.el, ev) && holdThrow) holdThrow.open = true;
    }
  }
}

// The defender under the pointer who can be pointed as the Mike.
function mikeUnder(s, ev) {
  if (!picture) return null;
  const r = canvas.getBoundingClientRect();
  const men = [];
  for (const d of mikeCandidates(s)) {
    const top = picture.screen(d.x, d.y, 2.1);
    const low = picture.screen(d.x, d.y, 0.3);
    if (!top || !low) continue;
    const tall = Math.max(20, low.y - top.y);
    men.push({ id: d.id, x: top.x, y: top.y, body: { x: (top.x + low.x) / 2, top: top.y - 8, bottom: low.y + 8, halfW: clamp(tall * 0.3, 16, 44) } });
  }
  const hit = pickVisibleTarget(men, ev.clientX - r.left, ev.clientY - r.top, 28);
  return input.mike(s, ev.clientX - r.left, ev.clientY - r.top, men, hit ? hit.id : null);
}
onCanvas("contextmenu", (ev) => ev.preventDefault());

function pressSideline(hold) {
  if (!hold.pendingTry && !hold.canOnside && (hold.recap || app.sideline)) primary();
}

// The man whose chip a thumb has come down on, or as near as makes no difference.
function chipUnder(ev) {
  const r = canvas.getBoundingClientRect();
  const id = tappedMan(chips.trail, clock.now() - lateBy(ev), ev.clientX - r.left, ev.clientY - r.top);
  return input.chip(ev.clientX - r.left, ev.clientY - r.top, (id && app.visibleTargets.find((t) => t.id === id)) || null);
}

// Or the man whose jersey it came down on.
function bodyUnder(ev) {
  const r = canvas.getBoundingClientRect();
  const [x, y, floor] = [ev.clientX - r.left, ev.clientY - r.top, r.height - clearOf.bottom - 12];
  return input.tapped(app.visibleTargets, x, y, floor, tappedBody(app.visibleTargets, x, y, floor));
}

// A thumb down on the field beside a chip is a thumb on the chip: tapped, held
// or dragged. Anywhere else it waits to see (tapField, when it lifts).
function pressField(ev) {
  const s = app.state;
  if (!live(s) || app.pocket.mode === "choose" || app.sitSnap || app.drawer || app.menu || app.runFilm || situationHold()) return;
  if (pocketMoves(s).slide || (s.drop.option && !s.qbPulled)) return;
  const his = chipUnder(ev);
  const t = thumbs.get(ev.pointerId);
  if (his && t && beginHoldThrow(his.id, his.el, ev)) t.field = false;
  // (A thumb resting on a jersey may be about to look around: only a quick tap there throws.)
  else if (t && !his && canPass(s) && !s.throwQueue) t.body = (bodyUnder(ev) || {}).id;
}

// A thumb's tap on the open field: the same as a click, except that it never
// throws, wherever he is looking, so a tap that misses costs nothing. `body`
// is the man whose jersey it was on.
function tapField(body = null) {
  const s = app.state;
  if (s && !app.paused && app.pocket.mode === "choose") return dismissChoice();
  if (!s || app.paused || app.pocket.mode === "choose") return;
  if (app.sitSnap) return finishSitSnap();
  if (app.drawer || app.menu) {
    closeDrawer();
    closeMenu();
    return refreshAll();
  }
  const hold = situationHold();
  if (hold) return pressSideline(hold);
  if (s.phase === "presnap" && app.huddle) return flow.skipAhead();
  if (app.runFilm && skipGuard.tap()) return;
  if (app.runFilm) return flow.skipFilm();
  if (s.phase !== "live") return;
  if (pocketMoves(s).slide && lateThrow(s, !!body)) return;
  if (pocketMoves(s).slide) return pocketMove("slide");
  if (s.drop.option && !s.qbPulled) keepSoon();
  else if (body && live(s) && eligible(s, s.byId[body])) throwTo(body, "bullet");
}

// The scramble choice's buttons (the same moves as the arrow keys).
for (const b of choiceEl.querySelectorAll("[data-move]")) b.addEventListener("click", () => pocketMove(b.dataset.move));

// Unified head look: free mouse steering by default, with arrow-key panning
// available pre-snap until the mouse moves again.
function updateLook(dt) {
  const look = app.look;
  if (app.pocket.mode === "choose") return;
  const s = app.state;
  if (app.ease && s && s.phase === "live") {
    if (s.t >= app.ease.from) {
      // Through the drop on an upright screen it looks to where those reads will be when he is set.
      const following = s.t < (app.ease.until || 0) && !s.throwQueue && s.ball.state === "held";
      if (following) {
        app.ease.to = openingYaw(s, aspectNow(), 3 + 7 * (app.ease.until - s.t), app.ease.aimed ? app.ease.to : null);
        app.ease.aimed = true;
      }
      const turn = (app.ease.to - look.yaw) * (1 - Math.exp(-dt * app.ease.rate));
      look.yaw += app.ease.until ? clamp(turn, -app.ease.most * dt, app.ease.most * dt) : turn;
      if (!following && Math.abs(app.ease.to - look.yaw) < 0.005) {
        look.yaw = app.ease.to;
        app.ease = null;
      }
      anchorMouseLook(app.mouseLook, app.mouse.nx, look.yaw);
    }
    return;
  }
  if (app.lookSource === "mouse") return void (holdThrow || input.edge(dt));
  if (app.lookSource === "touch") return;
  input.keys(dt);
}

// Each frame of play: a press kept for this moment, and where the buttons are.
let dockSeen = 0;
function tickInput(s, dt) {
  if (s.tackle && s.phase === "live") {
    if (holdThrow) cancelHoldThrow();
    if (app.wasdSent) clearWasd(false);
    app.ease = null;
  }
  const due = input.due(s, !!holdThrow);
  if (due === "scramble") scramble();
  else if (due === "run") pocketMove("run");
  else if (due === "keep") act({ type: "keep" });
  else if (due === "away") throwAwaySoon();
  if (input.feet(s, dt * app.pocket.scale, aspectNow(), !!holdThrow && !holdThrow.fired)) throwTo(holdThrow.id, "bullet");
  stick.sync(s, app.touch && ctl.touchStick && !app.runFilm && !app.sideline, app.pocket.mode === "choose");
  if (s.phase === "live" && !app.touch && (dockSeen -= dt) <= 0) seeDock();
}
function seeDock() {
  dockSeen = 0.25;
  input.setDock(actions.getBoundingClientRect(), canvas.getBoundingClientRect());
}

if (prefs.sound === false || params.get("sound") === "0") audio.setEnabled(false);
// (Sound unlocks on the first press or key, ahead of what that press does: audio/index.js.)
$("[data-menu]").addEventListener("click", () => showMenu());

// ---------------------------------------------------------------- overlays

let firstFrameState = null;
let hudState = null;
let pendingCloseOverlay = false;
let revealWait = 0;

function playersReady() {
  if (!picture) return false;
  const st = picture.stats();
  return !!(st && st.players && st.players.ready);
}

function stageReady() {
  return !!app.state && firstFrameState === app.state && hudState === app.state && playersReady();
}

function leaveSlowBuild() {
  if (overlayName !== "slow") return;
  const fn = onLeaveSlow;
  onLeaveSlow = null;
  if (fn) fn();
}

function closeOverlay() {
  clearTimeout(slowTimer);
  slowTimer = null;
  const wasAssetSlow = overlayName === "slow" && !!pendingAssetText;
  const wasSlow = overlayName === "slow";
  if (!wasAssetSlow) leaveSlowBuild();
  if (app.state && ui.dirty) flushUI();
  if (picture && !clock.manual && !stageReady()) {
    if (!playersReady()) {
      const text = pendingAssetText || (overlayName === "loading" && loadingText) || "Setting the field…";
      if (wasAssetSlow) {
        pendingCloseOverlay = true;
        pendingAssetText = text;
        previewDirty = true;
        app.paused = true;
        return;
      }
      if (wasSlow) {
        showAssetSlowBuild(text);
        return;
      }
      const showingLoading = !overlay.hidden && !!overlay.querySelector(".tv-loading");
      if (!showingLoading) {
        showLoading(text);
        revealWait = 1;
      }
      pendingCloseOverlay = true;
      pendingAssetText = text;
      previewDirty = true;
      app.paused = true;
      armAssetSlow(text);
      return;
    }
    const showingLoading = !overlay.hidden && !!overlay.querySelector(".tv-loading");
    if (!showingLoading) {
      showLoading("Setting the field…");
      revealWait = 1;
    }
    pendingCloseOverlay = true;
    pendingAssetText = null;
    previewDirty = true;
    app.paused = true;
    return;
  }
  pendingCloseOverlay = false;
  pendingAssetText = null;
  loadingShownAt = null;
  revealWait = 0;
  overlayName = null;
  overlay.hidden = true;
  overlayGo = overlayEsc = overlayKeys = closeSheet = null;
  clear(overlay);
  if (app.state) app.paused = false;
}

// (What it covers can't be pressed, so a press beside it lands on the page itself.)
overlay.addEventListener("click", (ev) => closeSheet && ev.target.matches(".tv") && closeSheet());

function showHelp() {
  if (!overlay.hidden && (overlayName === "loading" || overlayName === "slow")) return;
  menus.help();
}

const THUMB_CONTROLS = [
  ["Drag on the field", "Turn his head"],
  ["Tap a receiver's tag", "Throw a bullet"],
  ["Hold the tag, then let go", "Lob it"],
  ["Tag with an arrow, at the edge", "He's past that side"],
  ["Film / Helmet", "Switch cameras"],
  ["Tap the field", "Skip the huddle, or slide"],
  ["Adjust", "Mike, slide, audible, kill"],
  ["Drag the stick", "Short drag steps, longer drag scrambles"],
  ["Scramble", "Assisted scramble: step up, get out or run"],
  ["Run", "Tuck it once out of the pocket"],
  ["Tap the play card", "Enlarge it"],
];

const KEY_CONTROLS = [
  [
    "At the line & anytime",
    [
      [["Space"], "Skip huddle / Hut / Snap"],
      [["W", "Tab"], "Toggle / enlarge Play card"],
      [["Mouse", "←", "→"], "Look across the field"],
      [["C"], "Adjust menu"],
      [["M", "Right-click"], "Point the Mike"],
      [["Q", "E"], "Slide Lion ◀ / Ram ▶"],
      [["K"], "Kill to second play"],
      [["A"], "Audible menu (1–9 pick)"],
      [["P"], "Max protect"],
      [["H", "D"], "Hard count / Dummy call"],
      [["R"], "Hear the call again"],
      [["V", "L"], "Film cam / Broadcast lines"],
      [["Esc", "?"], "Menu / This help"],
    ],
  ],
  [
    "In play & tape",
    [
      [["Click", "Hold"], "Bullet / Lob on receiver tag"],
      [["1–6", "X/Z/Y/H", "C"], "Throw bullet (Shift: lob)"],
      [["Space"], "Throw to eyes (Shift: lob) / Slide"],
      [["W", "A", "S", "D"], "Tap to step, hold to scramble"],
      [["←", "→"], "Look around after the snap"],
      [["G", "T"], "Give / Throw away (or right-click)"],
      [["E"], "Assisted scramble / Tuck once out / Slide"],
      [["↑", "←", "→"], "Assisted: climb or escape"],
      [["↓", "↑"], "Set feet or Slide / Assisted run"],
      [["R"], "Assisted run · Start/stop Teach Tape"],
      [["P", "←", "→", "H"], "Replay: pause / scrub / half speed"],
      [["B"], "Breakdown"],
    ],
  ],
  [
    "Situations (pre-snap & dead ball)",
    [
      [["O"], "Timeout / Onside kick after score"],
      [["X", "N"], "Spike / Kneel (when tied or ahead)"],
      [["G", "U"], `Field goal (≤ ${MAX_FG_DIST} yd) / Punt (4th down)`],
      [["T", "1", "2"], "Hurry or huddle tempo · PAT / 2-pt try"],
    ],
  ],
];

// What Space or Enter does while the overlay is up, what Escape does, and a
// page's own keys (true when it took the key). With a sheet open, closeSheet
// puts it away.
let overlayGo = null;
let overlayEsc = null;
let overlayKeys = null;
let closeSheet = null;
let overlayName = null;
let onLeaveSlow = null;

// A window with more of it below the screen's edge says so (fp.css), on a phone.
function syncMore() {
  if (overlay.hidden) return;
  for (const el of overlay.querySelectorAll(".modal, .sit-summary-body, .tv-sheet")) el.classList.toggle("more", el.scrollHeight - el.clientHeight - el.scrollTop > 12);
}
for (const evName of ["scroll", "toggle", "click"]) overlay.addEventListener(evName, syncMore, { capture: evName !== "click", passive: true });
window.addEventListener("resize", syncMore);

function openOverlay(node, go = null, esc = null, keys = null, name = null) {
  clearTimeout(slowTimer);
  slowTimer = null;
  if (name !== "loading") leaveSlowBuild();
  onLeaveSlow = null;
  overlayName = name;
  pendingCloseOverlay = false;
  pendingAssetText = null;
  if (name !== "loading") loadingShownAt = null;
  revealWait = 0;
  clear(overlay).append(node);
  overlay.hidden = false;
  requestAnimationFrame(syncMore);
  overlayGo = go;
  overlayEsc = esc;
  overlayKeys = keys;
  closeSheet = null;
  clearWasd(true);
  app.paused = true;
  aimPreview();
}

// How far the middle of the picture belongs from the middle of the screen
// (--aim-x, --aim-y, as shares of it), so the formation stands in the window
// the menu leaves open. Any --aim-y at all picks the menu's own camera.
const previewAim = { x: 0, y: 0 };
let gameViewDrawn = false;
function aimPreview() {
  const css = getComputedStyle(overlay.firstElementChild || overlay);
  previewAim.x = parseFloat(css.getPropertyValue("--aim-x")) || 0;
  previewAim.y = parseFloat(css.getPropertyValue("--aim-y")) || 0;
  redrawSoon();
}
window.addEventListener("resize", () => !overlay.hidden && aimPreview());

function showSituationPicker() {
  const back = () => (app.game && !app.game.over ? closeOverlay() : showMenu());
  menus.situations(back);
}

function showSituationSummary() {
  const g = app.game;
  if (!g || !g.situation) return showMenu();
  clearBark();
  clearSitBanner();
  app.postPlay = null;
  app.sitSnap = null;
  app.sideline = null;
  stage.classList.remove("sideline");
  if (sitBoard) sitBoard.hidden = true;
  sitHush();
  menus.ends(g);
  syncAudio();
  if (audio.enabled) {
    sitWhistle("whistle");
    const achieved = !!(g.sitGame && g.sitGame.over && g.sitGame.over.achieved);
    // A lost situation ends on a groan in any stadium.
    if (achieved) audio.react("td", { offenseHome: sitOffenseHome() });
    else audio.react("sack", { offenseHome: true });
  }
  menus.situationFinal(g);
}

function setSound(on) {
  audio.setEnabled(on);
  prefs.sound = audio.enabled;
  savePrefs();
}

// Everything set once and left alone.
const settings = () => [
  { label: "Sound", value: audio.enabled ? "on" : "off", options: [["on", "On"], ["off", "Off"]], set: (v) => setSound(v === "on") },
  {
    label: "Camera",
    value: camPref(),
    options: [["helmet", "Helmet"], ["sky", "Film cam"]],
    // The camera each snap starts in. After the whistle the replay keeps its own.
    set(v) {
      prefs.cam = v;
      savePrefs();
      if (app.state && app.state.phase !== "dead" && !app.replay && view.mode !== v) toggleCam();
    },
  },
  {
    label: "Broadcast lines",
    value: linesShown("helmet", prefs.lines, linesOverride) ? "on" : "off",
    options: [["off", "Off in helmet"], ["on", "On"]],
    set(v) {
      linesOverride = null;
      skyLines = null;
      prefs.lines = v === "on";
      savePrefs();
      syncLinesButton();
    },
  },
  {
    label: "Helmet",
    value: helmetOn() ? "on" : "off",
    options: [["on", "Facemask"], ["off", "Clear view"]],
    set(v) {
      helmetOverride = null;
      prefs.helmet = v === "on";
      savePrefs();
      previewDirty = true;
    },
  },
  { label: "Quality", value: quality(), options: [["auto", "Auto"], ["high", "High"], ["medium", "Medium"], ["low", "Low"]], set: setQuality },
];

function resumeDaily(day = rollDay()) {
  const saved = savedDailyFor(prefs, day, flow.currentBook());
  return newGame(saved ? { resume: saved, dateKey: day } : { fresh: true, dateKey: day });
}

// The menu's main button: where he stands, and what pressing it does.
function menuLead() {
  const g = app.game && !app.game.over ? app.game : null;
  const bookChanged = !!g && g.options.playbook !== flow.currentBook();
  if (g && isSituation()) {
    const { name, event } = situationWords(g.situation.id);
    const over = "Situation in progress";
    if (bookChanged) return { over, title: name, say: "New playbook: this starts it again.", act: "Restart", go: () => startSituationGame(g.situation) };
    return { over, title: name, say: event, act: "Resume", go: () => closeOverlay() };
  }
  const five = { over: `Daily No. ${dailyNumber(dateKey)}`, title: "Today's five", go: () => resumeDaily() };
  const today = prefs.daily && prefs.daily[dateKey];
  const saved = savedDailyFor(prefs, dateKey, flow.currentBook());
  if (g && !bookChanged) return { ...five, over: `Daily No. ${dailyNumber(gameDay(g))}`, say: `Snap ${Math.min(g.index + 1, g.total)} of ${g.total}${g.snaps.length ? ` · ${passerRating(g.stats).toFixed(1)} rating` : ""}`, act: "Resume", go: () => closeOverlay() };
  if (saved) return { ...five, say: `You're on snap ${saved.index + 1} of ${saved.total}`, act: "Resume" };
  const other = prefs.dailyResume && prefs.dailyResume[dateKey];
  if (g) return { ...five, over: `Daily No. ${dailyNumber(gameDay(g))}`, say: "New playbook: this starts a new five.", act: "Start", go: () => resumeDaily(gameDay(g)) };
  if (today && !today.done && other && other.playbook !== flow.currentBook() && savedDailyFor(prefs, dateKey, other.playbook)) return { ...five, say: "New playbook: this starts a new five.", act: "Start" };
  if (today && !today.done) return { ...five, say: "Start today's five again.", act: "Start" };
  if (today) return { ...five, say: today.grade != null ? `Your grade today: ${today.grade.toFixed(1)}` : "Played today", act: "Play again" };
  const { home, away } = themeFor(previewGame());
  return { ...five, say: `${teamLook(home).city} against ${teamLook(away).city}`, act: "Play" };
}

function showMenu() {
  rollDay();
  daySync.pull();
  if ((app.game && !isSituation()) || (!app.game && warmOwed)) warmDaily();
  previewSituation(null);
  menus.menu();
}

// A snap that is over counts before he leaves. True when its grade is still to come.
// `asking`: he may yet stay, so the teach tape and a film still running are
// left as they are. "film" when that film's snap is yet to be counted.
function settleNow(asking = false) {
  if (asking && app.runFilm && app.afterFilm && app.game.index < app.game.total - 1) return "film";
  if (app.replay && !asking) flow.stopReplay();
  if (app.runFilm) flow.skipFilm();
  settlePostPlay(app.postPlay);
  const s = app.state;
  return !!s && s.phase === "dead" && awaitsGrade(s);
}

// Out of the game and back to the start menu. A Daily's finished snaps are kept.
function quitGame() {
  // (A game given up while the next one builds has no snap left to settle.)
  if (!app.state) Object.assign(app, { replay: null, loopReplay: null, runFilm: null, afterFilm: null, postPlay: null });
  settleNow();
  if (app.game && app.game.mode === "daily") {
    // (A Daily whose day is over can't be picked up again.)
    if (app.game.over || gameDay(app.game) < dailyClock.today()) clearDailyResume(prefs, gameDay(app.game));
    else buildDots();
    savePrefs();
  }
  flow.stopWaiting();
  flow.stopLoopReplay();
  closeMenu();
  closeDrawer();
  cancelHoldThrow();
  holdLook();
  clearWasd(false);
  wired.quiet();
  sitHush();
  clearBark();
  clearSitBanner();
  closeAll22Bar();
  pendingResume = null;
  firstFrameState = hudState = null;
  Object.assign(app, { game: null, state: null, scenario: null, replay: null, loopReplay: null, runFilm: null, afterFilm: null, keying: null, flow: null, lastEntry: null, huddle: false, frames: [], deadAt: null, postPlay: null, gradeWait: null, keyWait: 0, sitSnap: null, sideline: null, throwPill: null, breakdownOpen: false, pocket: createPocket() });
  ui.dirty = false;
  for (const el of [panelScroll, actions, hudTl, hudTr, lowerThird]) clear(el);
  for (const el of [panel, lowerThird, tapeCaption, radio, choiceEl, sitBoard]) if (el) el.hidden = true;
  for (const el of Object.values(edges)) el.style.opacity = "0";
  stage.classList.remove("is-situation", "sideline", "live-hud", "slow");
  playCard.close();
  playKey = "";
  syncPlayCard();
  placeMarks(null, null);
  view.mode = camPref();
  view.snapped = true;
  audio.setSituation?.({ phase: "huddle", down: 1, lateClose: false, redZone: false });
  previewSit = null;
  if (pictureReady) showPreview();
  showMenu();
}

const menus = tv.createMenus({
  app,
  prefs,
  dateKey,
  today: () => dateKey,
  rollDay,
  pinned: dailyClock.pinned,
  forget(day) {
    if (clearDailyResume(prefs, day)) savePrefs();
  },
  overlay,
  open: (root, go, esc, keys) => openOverlay(root, go, esc, keys),
  sheet: (close) => (closeSheet = close),
  close() {
    if (app.game && !app.state) {
      closeOverlay();
      return nextSnap();
    }
    closeOverlay();
  },
  menu: () => showMenu(),
  blocked: () => !!lostLayer,
  wake: () => audio.enabled && audio.unlock(),
  aim: () => aimPreview(),
  rebuild: () => !app.state && pictureReady && showPreview(),
  settings,
  previewGame: (day) => previewGame(day),
  themeFor,
  situationTheme: (sit) => themeFor({ mode: "situation", situation: sit, weather: null, road: situationRoad(sit) }),
  picture: () => picture,
  book: () => flow.currentBook(),
  setBook(id) {
    prefs.playbook = id;
    savePrefs();
    if (dailyWarmed) flow.buildDaily(dateKey);
    if (!app.state && pictureReady) showPreview();
  },
  daily: ({ fresh, dateKey: day }) => (fresh ? newGame({ fresh: true, dateKey: day }) : resumeDaily(day)),
  async situation(sit) {
    if (!pictureReady && !(await ensurePicture("Setting the field…"))) return;
    startSituationGame(sit);
  },
  result: () => (isSituation() ? showSituationSummary() : showPostgame()),
  quit: quitGame,
  settle: settleNow,
  count: () => settlePostPlay(app.postPlay),
  clearPanels() {
    closeDrawer();
    closeMenu();
    playCard.expand(false);
    playCard.hold(false);
    syncPlayCard();
    refreshAll();
  },
  elapsed: () => sitLiveElapsed(app.state),
  sound: () => audio.enabled,
  setSound,
  lead: menuLead,
  keptText: (g) => keptText(g),
  keys: KEY_CONTROLS,
  thumbs: THUMB_CONTROLS,
  credits: () => CREDITS.map((line) => line),
  name: BRAND.wordmark,
  about: BRAND.description,
  preview: (sit) => previewSituation(sit),
  picker: () => showSituationPicker(),
  deepLink: practice ? practice.id : params.get("situation"),
  autoStart: params.has("autostart") || params.has("bench"),
});

dailyClock.watch(() => menus.follow());
daySync.watch(() => menus.follow());

// The share marks, as the main game has them: a dime, a plus play, expected,
// a minus play, a danger play, and a snap with nothing to grade (a called run).
const SHARE_MARKS = { dime: "\u{1F7E2}", plus: "\u{1F535}", even: "\u26AA", minus: "\u{1F7E1}", danger: "\u{1F534}", none: "\u2796" };

// The day: its grade out of 100 and what that is called, then each snap's play grade.
function showSummary() {
  const g = app.game;
  const s = g.stats;
  const rating = passerRating(s);
  const grade = gameGrade(g);
  const graded = (v) => (v != null ? `${v.toFixed(1)} · ${bandOf(v)}` : "Not graded");
  const marks = g.snaps.map((x) => SHARE_MARKS[mark(x.grade.play)]).join("");
  // A perfect day can land anywhere from the 70s to the 90s, so the day's ceiling is said under the grade.
  const day = dayCeiling(g.snaps.map((x) => x.grade));
  const ceiling = grade === null || day.best === null ? null : day.perfect ? "Every play earned the answer's worth: that's the best possible grade today." : `Best possible today: ${day.best.toFixed(1)}.`;
  const played = (g.options && g.options.dateKey) || dateKey;
  clearDailyResume(prefs, played);
  savePrefs();
  const again = () => newGame({ fresh: true, dateKey: played });
  const onward = () => showMenu();
  openOverlay(
    h(
      "div",
      { class: "modal" },
      h("h1", { text: `${g.kept ? "Replay: " : ""}${graded(grade)}` }),
      g.kept ? h("p", { class: "lede", text: `The day's result is still ${graded(g.kept.grade)}.` }) : null,
      ceiling ? h("p", { class: "sub", text: ceiling }) : null,
      h("p", { class: "lede", text: `${s.comp}/${s.att} for ${Math.round(s.yds)} yards, ${s.td} TD, ${s.ints} INT. Passer rating ${rating.toFixed(1)}.` }),
      h("p", { class: "marks", text: marks }),
      h("ol", { class: "notes" }, g.snaps.map((x) => h("li", {}, h("b", { text: playText(x.grade.play) }), ` ${x.grade.label || x.result.kind} · ${x.concept} vs ${x.coverage}`))),
      h("div", { class: "cta" }, h("button", { class: "btn primary", type: "button", onclick: onward }, "Menu", kbd("Space")), h("button", { class: "btn", type: "button", onclick: again }, "Play it again"), h("a", { class: "btn", href: "../" }, "Main game"))
    ),
    onward
  );
}

const shareTitle = (g) => `${BRAND.name} First Person No. ${dailyNumber(g.options.dateKey || dateKey)}`;
const shareMarks = (marks) => marks.map((m) => SHARE_MARKS[m] || "").join("");
function shareText(g) {
  const grade = gameGrade(g);
  const day = dayCeiling(g.snaps.map((x) => x.grade));
  const line = grade === null ? "" : day.perfect ? `Grade ${grade.toFixed(1)}, the best possible · ` : `Grade ${grade.toFixed(1)} of ${day.best.toFixed(1)} possible · `;
  const book = PLAYBOOKS[g.options.playbook];
  return `${shareTitle(g)}${book ? ` · ${book.displayName}` : ""}\n${shareMarks(g.snaps.map((x) => mark(x.grade.play)))}\n${line}${passerRating(g.stats).toFixed(1)} rating`;
}
// A replayed day copies the result that was kept.
const keptText = (g) => g.kept.share || `${shareTitle(g)}\n${shareMarks(g.kept.marks || [])}\n${g.kept.grade == null ? "" : `Grade ${g.kept.grade.toFixed(1)} · `}${(g.kept.rating || 0).toFixed(1)} rating`;

// The end of the day: showSummary keeps it, and the postgame screen shows it.
function showPostgame() {
  showSummary();
  const g = app.game;
  menus.dailyFinal(g, g.kept ? keptText(g) : shareText(g));
}

function showUnsupported() {
  menus.unsupported();
}

// The browser took the 3D context away (a phone does after a spell in another
// app). The game waits under a sheet of its own, leaving whatever was open as
// it was, and Resume builds the picture again on a new canvas.
let lostLayer = null;
function pictureLost() {
  if (lostLayer) return;
  cancelHoldThrow();
  holdLook();
  clearWasd(true);
  app.paused = true;
  showLost(false);
  syncAudio();
}

function showLost(again) {
  const inGame = !!app.state && !!app.game && !app.game.over;
  const { el: modal, go } = menus.lost({ again, inGame, restore: restorePicture, reload: () => location.reload() });
  if (!lostLayer) {
    lostLayer = h("div", { class: "overlay fp-lost" });
    overlay.after(lostLayer);
    stage.inert = overlay.inert = true;
  }
  clear(lostLayer).append(modal);
  go.focus({ preventScroll: true });
}

async function restorePicture(button) {
  if (button.disabled) return;
  button.disabled = true;
  button.textContent = "Setting the field…";
  await paintFrame();
  if (picture) {
    try {
      picture.dispose();
    } catch {
      // A lost context has little left to free.
    }
    picture = null;
  }
  const fresh = canvas.cloneNode(false);
  fresh.removeAttribute("width");
  fresh.removeAttribute("height");
  canvas.replaceWith(fresh);
  canvas = fresh;
  for (const [type, fn, opts] of canvasListeners) canvas.addEventListener(type, fn, opts);
  const level = governor.level;
  pictureReady = false;
  if (!initPicture({ preview: false, again: true })) return showLost(true);
  preparePicture(app.state);
  governor.level = level;
  applyScale();
  firstFrameState = null;
  gameViewDrawn = false;
  app.cut = true;
  previewDirty = true;
  lostLayer.remove();
  lostLayer = null;
  stage.inert = overlay.inert = false;
  if (overlay.hidden) {
    if (app.state) closeOverlay(); // waits for the players as a new game does
    else showPreview();
  }
  syncAudio();
}

// ---------------------------------------------------------------- perf HUD

let perfOn = params.has("perf") || params.has("bench");
perfEl.hidden = !perfOn;
function togglePerf() {
  perfOn = !perfOn;
  perfEl.hidden = !perfOn;
}

function perfText() {
  const m = meter.summary();
  const st = picture.stats();
  const size = picture.size;
  return [
    `${m.fps.toFixed(1)} fps   frame ${m.mean.toFixed(1)} ms  (p95 ${m.p95.toFixed(1)}, max ${m.max.toFixed(1)})`,
    `script ${m.cpuMean.toFixed(2)} ms  (p95 ${m.cpuP95.toFixed(2)})`,
    `${Math.round(size.w * size.ratio * (st.scale || 1))}x${Math.round(size.h * size.ratio * (st.scale || 1))}  level ${governor.level + 1}/${picture.levels || LEVELS.length} (${quality()})  shadows ${st.shadow || "off"}`,
    ...(gfx ? [`${picture.choice.renderer} renderer (${picture.choice.reason})`] : []),
    `${st.calls} draw calls  ${Math.round(st.triangles / 1000)}k triangles`,
    picture.gpu.slice(0, 84),
    ...(pacing.mode === "off" ? [] : [pacing.text()]),
  ].join("\n");
}

// ---------------------------------------------------------------- bench

// ?bench=<seconds>: plays the Daily by itself and reports frame times, for
// measuring a machine. Results land in window.__fpBench and the perf HUD.
const bench = params.has("bench") ? { seconds: Number(params.get("bench")) || 20, t: 0, done: false, wait: 0 } : null;

function autopilot(dt) {
  const s = app.state;
  if (!s || app.paused) return;
  bench.wait -= dt;
  if (s.phase === "presnap") {
    if (app.huddle) {
      if ((app.flow.stage === "call" && app.flow.t > 1.2) || app.flow.stage === "relay") flow.skipAhead();
    } else if (s.playClock < 18.5 && bench.wait <= 0 && keyIsHere(app, flow)) {
      flow.doSnap();
      bench.wait = 0.4;
    }
  } else if (s.phase === "live") {
    if (s.t > s.beats[0] + 0.3 && canPass(s) && !s.throwQueue) {
      if (s.drop.option && !s.qbPulled) act({ type: "give" });
      else if (s.reads[0]) throwTo(s.reads[0].id);
    }
  } else if (s.phase === "dead" && app.lastEntry && app.deadAt !== null && clock.now() - app.deadAt > 1500) {
    bench.wait = 0;
    if (app.game.over) newGame();
    else nextSnap();
  }
}

// ---------------------------------------------------------------- loop

let last = performance.now();
let queued = 0;
let shownPhase = null;
let shownTape = false;
let shownFilm = false;
let shownKey = true;
let skipped = 0;
let hudTimer = 0;
let perfTimer = 0;
const viewCtx = { eye: null, head: null, sacker: null, qbX: 0, qbY: 0, look: app.look, mouseLook: false, ball: [0, 0, 0], deadFor: 0, calm: false };
const cam = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 60 };
const sidelineDrift = createSidelineDrift();
const stillCam = createStill();
const carryOn = createCarryOn();
const hidden = new Set();
// The post-whistle replay's own cameras (camera/replay.js).
const replayCam = connectReplay({
  app,
  view,
  active: postPlayAll22Active,
  picture: () => picture,
  calm: () => reduceMotion.matches,
  room: roomOf({ clearOf, sideRoom, bar: all22El, panel, stage, sync: () => (syncBottomClearance(), syncPanelScroll()) }),
  settle: () => (refreshAll(), flushUI()),
  changed: () => ((previewDirty = true), syncCamButton(), refreshAll()),
  refresh: refreshAll,
  lines: () => linesShown("helmet", prefs.lines, linesOverride),
  caption: tapeCaption,
  ctx: viewCtx,
});
window.fpReplayAngles = replayAngles;
const nearLensMem = new Map();
const downRoom = createDownRoom();
const holdDrift = createHoldDrift();
const aftermath = createAftermath({ app, view, carryOn, picture: () => picture, calm: () => reduceMotion.matches });
const smooth = (t) => t * t * (3 - 2 * t);

// Draw the offense in the huddle, or jogging from it to the line (k: 0..1).
// The simulation keeps the real alignment; only the picture moves.
const savedSpots = [];
function placeHuddle(s, k) {
  savedSpots.length = 0;
  const jog = app.flow.plan.jog || 1;
  s.offense.forEach((p, i) => {
    savedSpots.push(p.x, p.y, p.facing, p.vx, p.vy);
    const hs = huddleSpot(s, p);
    // The line goes first and the QB last, so nobody jogs through his view.
    const delay = p.pos === "OL" ? 0 : p.pos === "QB" ? 0.28 : 0.08 + (i % 5) * 0.04;
    const kk = Math.max(0, Math.min(1, (k - delay) / (1 - 0.28)));
    const e = smooth(kk);
    const dx = p.x - hs.x;
    const dy = p.y - hs.y;
    p.x = hs.x + dx * e;
    p.y = hs.y + dy * e;
    const moving = kk > 0 && kk < 1;
    const speed = moving ? (Math.hypot(dx, dy) / (jog * 0.72)) * 1.5 * (6 * kk * (1 - kk)) : 0;
    const ang = Math.atan2(dy, dx);
    p.vx = Math.cos(ang) * speed;
    p.vy = Math.sin(ang) * speed;
    if (moving) p.facing = ang;
    else if (kk <= 0) p.facing = hs.facing;
  });
}

function restorePlayers(s) {
  s.offense.forEach((p, i) => {
    p.x = savedSpots[i * 5];
    p.y = savedSpots[i * 5 + 1];
    p.facing = savedSpots[i * 5 + 2];
    p.vx = savedSpots[i * 5 + 3];
    p.vy = savedSpots[i * 5 + 4];
  });
}

let prevLineK = 1;

function previewGame(day = dateKey) {
  const weather = rollWeather(createRng(`daily:${day}`));
  return createGame("daily", KNOBS, { dateKey: day, prebuilt: { scenarios: [], weather }, playbook: flow.currentBook() });
}

let previewSit = null;
function previewSituation(sit) {
  if (sit === previewSit) return;
  previewSit = sit;
  if (pictureReady && !app.state) showPreview();
}

// Behind the first screen: a formation at the line, seen from the helmet. With
// a situation picked in the list, its spot, its two teams and its score on the
// board. (The day's light stays: a new one is seconds of shaders on a slow phone.)
function showPreview() {
  const sit = previewSit;
  const game = previewGame();
  const spot = sit ? { seed: 7, at: sit.start, more: {} } : tv.backdropSpot({ dateKey, book: flow.currentBook(), game, centerX: CENTER_X });
  const at = spot.at;
  const scenario = buildScenario(createRng(spot.seed), { down: at.down, togo: at.togo, los: at.los, ballX: at.ballX }, KNOBS, { ...spot.more, book: flow.currentBook() });
  app.preview = startSnap(game, scenario);
  app.theme = themeFor(game);
  if (sit) {
    const road = situationRoad(sit);
    app.preview.board = sitVideoboard({ situation: sit, road, sitGame: { series: at } }, `${downLabel(at.down)} & ${at.los + at.togo >= 100 ? "goal" : at.togo} · ${spotText(at.los)}`);
    app.theme = resolveTheme({ team: sit.offense, opponent: sit.defense, playbook: flow.currentBook(), seedKey: sit.id, kickoff: app.theme.time, weather: game.weather, road });
  }
  preparePicture(app.preview, !!sit);
  app.eye = app.head = app.sacker = null;
  app.qbHidden = false;
  app.eyeOff = null;
  app.cut = true;
  previewDirty = true;
}

const deadOverlay = createStateOverlay();
const sidelineOverlay = createStateOverlay();

const ydCache = { shown: false, theme: null, text: "", unit: "", tag: null, tone: "", final: false };

function currentYardage(s, ds, isReplaying, activeTape) {
  if (!s || !overlay.hidden) return null;
  return yardageState(s, {
    view: ds,
    entry: app.lastEntry,
    replay: isReplaying,
    tape: activeTape,
    frameCount: app.frames.length,
    runFilm: app.runFilm,
    sitSnap: app.sitSnap,
    sideline: app.sideline,
    isTwoPt: !!(app.scenario && app.scenario.isTwoPt) || !!(app.lastEntry && app.lastEntry.twoPt),
    isSituation: isSituation(),
  });
}

const INCOMPLETE_TAG = Object.freeze({ text: "", unit: "", tag: "Incomplete", tone: "miss", final: true });

function syncYardage(yd) {
  if (!yardageEl) return;
  liveHud.yards(yd, app.state);
  if (!yd) {
    if (ydCache.shown) {
      yardageEl.hidden = true;
      yardageEl.classList.remove("pop");
      ydCache.shown = false;
      ydCache.final = false;
    }
    return;
  }
  if (app.theme && ydCache.theme !== app.theme) {
    tv.wear(yardageEl, ourLook(app.theme));
    ydCache.theme = app.theme;
  }
  if (ydCache.text !== yd.text) {
    putText(ydNumEl, yd.text);
    ydCache.text = yd.text;
  }
  if (ydCache.unit !== yd.unit) {
    putText(ydUnitEl, yd.unit);
    ydCache.unit = yd.unit;
  }
  const tag = liveHud.tagOf(yd, app.state);
  if (ydCache.tag !== tag) {
    putText(ydTagEl, tag);
    ydTagEl.hidden = !tag;
    ydCache.tag = tag;
  }
  if (ydCache.tone !== yd.tone) {
    yardageEl.dataset.tone = yd.tone;
    ydCache.tone = yd.tone;
  }
  const wasShown = ydCache.shown;
  if (!wasShown) {
    yardageEl.hidden = false;
    ydCache.shown = true;
  }
  if (yd.final && !ydCache.final) {
    ydCache.final = true;
    if (wasShown && !reduceMotion.matches) {
      yardageEl.classList.remove("pop");
      void yardageEl.offsetWidth;
      yardageEl.classList.add("pop");
    }
  } else if (!yd.final && ydCache.final) {
    ydCache.final = false;
    yardageEl.classList.remove("pop");
  }
}

// One frame of the picture: aim the camera from his eyes, draw the world,
// and put the labels where the players ended up.
function draw(s, now, { ahead = 0, huddle = false, replay = false, tape = null, labels = true, dt = 1 / 60, preview = false, gainMark = null } = {}) {
  stillCam.forget();
  const ser = !app.postPlay && !incompletionTailActive(s) && isSituation() && app.game && app.game.sitGame && !carryOn.holds(s) ? app.game.sitGame.series : null;
  if (app.sitSnap) {
    const ss = app.sitSnap;
    sitSnapCamera(ss.kind, ss.t, ss.los, ss.ballX, cam);
    cam.fov = lensFor(cam.fov, picture.size.w / picture.size.h);
    picture.aim(cam);
    hidden.clear();
    if (cam.y < ss.state.qb.y - 0.25) hidden.add(ss.state.qb.id);
    picture.draw({
      state: ss.state,
      theme: app.theme,
      now: now / 1000,
      lead: 0,
      huddle: false,
      replay: true,
      coach: true,
      tape: null,
      cut: ss.firstFrame,
      eyes: ss.state.qb.id,
      hide: hidden.size ? hidden : undefined,
      lines: showLines(),
      board: scoreboard.board(),
      ballScale: ss.state.ball.state === "air" ? 1 + 0.5 * Math.sin(Math.PI * clamp((ss.t - 0.34) / 0.16, 0, 1)) : 1,
    });
    if (!preview && app.state && playersReady()) firstFrameState = app.state;
    ss.firstFrame = false;
    app.cut = false;
    app.qbHidden = false;
    app.eyeOff = null;
    placeMarks(null, null);
    helmetEl.classList.toggle("off", !helmetOn());
    return;
  }
  if (app.sideline && !replay) {
    sidelineCamera(!!(app.game && app.game.road), ser ? ser.los : s.los, cam, ser ? ser.togo : s.togo);
    if (gfx) picture.sideline(cam, { los: ser ? clamp(ser.los, 1, 99) : s.los, togo: ser ? ser.togo : s.togo, down: ser ? ser.down : s.down, ballX: s.ballX, board: sitSideBoard() });
    sidelineDrift.frame(cam, app.sideline, dt, now, picture, reduceMotion.matches, ser || s);
    picture.aim(cam);
    const kicked = sitKickFrame(s, now, dt);
    hidden.clear();
    for (const p of s.offense) hidden.add(p.id);
    for (const p of s.defense) hidden.add(p.id);
    const board = sitSideBoard();
    const boardPatch = ser
      ? { phase: "dead", down: ser.down, togo: ser.togo, los: clamp(ser.los, 1, 99), board }
      : { phase: "dead", board };
    const boardState = sidelineOverlay(s, boardPatch, { state: "dead", x: -999, y: -999, z: -10 });
    picture.draw({
      state: boardState,
      theme: app.theme,
      now: now / 1000,
      lead: 0,
      huddle: false,
      replay: false,
      tape: null,
      cut: app.cut,
      hide: hidden,
      lines: false,
      ballScale: 1,
      ...kicked,
    });
    if (!preview && app.state && playersReady()) firstFrameState = app.state;
    app.cut = false;
    app.qbHidden = false;
    app.eyeOff = null;
    placeMarks(null, null);
    helmetEl.classList.add("off");
    if (!sitKickSeated(kicked)) scoreboard.place(picture, clearOf, hudScale);
    return;
  }
  const helmet = view.mode === "helmet" && !(preview && previewAim.y);
  viewCtx.eye = helmet ? app.eye : null;
  viewCtx.head = helmet ? app.head : null;
  viewCtx.sacker = helmet ? app.sacker : null;
  const filmed = !preview && replayCam.aim(cam);
  if (!filmed) cameraOf(view, now / 1000, cam, picture.size.w / picture.size.h);
  if (!preview) holdDrift.frame(cam, app.state, app, dt, filmed && !helmet && !app.replay && !replayCam.casting && !replayCam.glides && !reduceMotion.matches);
  if (preview) {
    if (previewAim.y) menus.backdrop(cam, s, previewAim, picture.size.w / picture.size.h);
  } else if (!filmed && !helmet && !panel.hidden) {
    // The replay moves into the part of the picture the breakdown leaves open.
    const half = Math.tan((cam.fov * Math.PI) / 360);
    if (sideRoom.x) cam.yaw -= Math.atan(sideRoom.x * half * (picture.size.w / picture.size.h));
  }
  picture.aim(cam);
  if (!filmed && !preview) stillCam.hold(view, cam, picture.size.w / picture.size.h);
  // (The world is told how far over his eyes the view is carried, so the
  // ball he holds comes up with it: nothing, unless the page was asked for
  // the tall view.)
  // Once the ball is gone, a body right on top of him would hide the catch
  // (never the man with the ball: a back taking the handoff starts there).
  hidden.clear();
  const underCenter = snapDuration(s) <= SNAP_TIME.center;
  const hideQb =
    helmet &&
    underCenter &&
    (s.phase === "presnap"
      ? cam.y < s.qb.y - 0.15
      : s.phase === "live" && !s.qbRunner && !s.scramble && !s.qbSet && cam.y < s.qb.y - (app.qbHidden ? 0.05 : 0.25) && (app.qbHidden || replay || s.t < 0.1));
  if (hideQb) {
    hidden.add(s.qb.id);
    if (cam.y < s.qb.y - 0.25 && s.phase === "presnap") {
      for (const p of s.offense) {
        if (p !== s.qb && p.pos !== "OL" && p.id !== s.carrier && Math.hypot(p.x - cam.x, p.y - cam.y) < 0.95) hidden.add(p.id);
      }
    }
  }
  if (helmet && (s.phase === "air" || s.phase === "yac" || (s.phase === "dead" && (!!app.postPlay || incompletionTailActive(s)) && !isSack(s) && !(s.result && s.result.kind === "scramble")))) {
    for (const p of s.offense) if (p !== s.qb && p.id !== s.carrier && laneHides(nearLensMem, p, cam)) hidden.add(p.id);
    for (const p of s.defense) if (Math.hypot(p.x - cam.x, p.y - cam.y) < 1.3) hidden.add(p.id);
  }
  const downing = helmet && !filmed && !replay && !preview && !picture.isNew;
  if (helmet && !filmed && !replay && !preview && downRoom.hides(s, downing ? null : picture)) hidden.add(s.qb.id);
  if (filmed) replayCam.hide(hidden);
  const drawState = seriesDeadState(s, ser, replay, deadOverlay);
  const tele = replay && app.replay && app.replay.tele && app.replay.tele.length ? app.replay.tele : null;
  const ringKey = !replay && (s.drop.rpo || s.drop.option) && s.conflictId && (s.phase === "presnap" || (s.phase === "live" && s.ball.state === "held" && !s.qbPulled && s.t <= (s.drop.mesh || 0.7) + 0.15));
  if (gainMark && helmet && !filmed && downRoom.over(s)) gainMark = null;
  const art = tele || ringKey || gainMark ? { ...(tele ? { tele } : {}), ...(ringKey ? { keyDefender: s.conflictId } : {}), ...(gainMark ? { gainMark } : {}) } : undefined;
  const wasCut = app.cut;
  if (wasCut || (s.phase !== "live" && (replay || !laneKeeps(nearLensMem, s)))) nearLensMem.clear();
  const filmShifts = filmed ? replayCam.shift(drawState) : null;
  const turned = !filmed && !preview && !replay ? headTurn(view) : undefined;
  let nearShifts = !filmed && !replay && helmet && !picture.isNew && ((underCenter && s.phase === "live" && !s.qbRunner && !s.scramble) || laneOn(nearLensMem, s, turned)) ? clearNearLens(drawState, cam, nearLensMem, ahead, dt, turned) : null;
  if (downing) nearShifts = downRoom.shift(drawState, dt, nearShifts);
  let out;
  try {
    out = picture.draw({ state: drawState, theme: app.theme, now: now / 1000, lead: ahead, huddle, replay, tape, cut: wasCut, eyes: helmet ? s.qb.id : undefined, eyesUp: view.over, steadyEye: true, handBob: shakeSetting.gain(), headTurn: turned, windup: !replay && holdThrow && !holdThrow.fired ? { id: holdThrow.id, lob: !!holdThrow.lob } : undefined, hide: hidden.size ? hidden : undefined, lines: showLines(), ballScale: flightScale(s, ahead), art, coach: preview && !!previewAim.y, board: preview ? null : scoreboard.board(), ...(filmed ? replayCam.extra : downing ? downRoom.extra(s, viewCtx.deadFor) : null) });
  } finally {
    restoreNearLens(nearShifts);
    replayCam.restore(filmShifts);
  }
  if (!preview && app.state && playersReady()) firstFrameState = app.state;
  app.cut = false;
  const me = out.players.get(s.qb.id);
  const sk = !replay && sackerOf(s) ? out.players.get(sackerOf(s)) : null;
  app.sacker = sk && sk.head ? { head: sk.head, chest: sk.chest || sk.head } : null;
  if (!hideQb) {
    if (me && me.eye) {
      if (wasCut || !helmet || isSack(s)) {
        app.eyeOff = null;
      } else if (app.qbHidden) {
        app.eyeOff = [cam.x - me.eye[0], cam.y - me.eye[1], cam.z - me.eye[2]];
      } else if (app.eyeOff) {
        const decay = Math.exp(-Math.max(0, dt) * 10);
        app.eyeOff[0] *= decay;
        app.eyeOff[1] *= decay;
        app.eyeOff[2] *= decay;
        if (Math.hypot(app.eyeOff[0], app.eyeOff[1], app.eyeOff[2]) < 1e-3) app.eyeOff = null;
      }
      app.eye = app.eyeOff ? [me.eye[0] + app.eyeOff[0], me.eye[1] + app.eyeOff[1], me.eye[2] + app.eyeOff[2]] : me.eye;
    } else {
      app.eye = null;
      app.eyeOff = null;
    }
    app.head = me ? me.look : null;
  } else {
    app.eye = [s.qb.x, s.qb.y, app.eye ? app.eye[2] : 1.72];
    app.head = null;
    app.eyeOff = null;
  }
  app.qbHidden = hideQb;
  stillCam.release();
  turnTags.hold(cam, picture, labels && !filmed && !preview && !replay);
  placeMarks(labels ? s : null, out.players);
  turnTags.release();
  // An SVG element has no `hidden` property, so the facemask goes by class.
  helmetEl.classList.toggle("off", !helmet || !helmetOn());
}

// Labels over the picture: floating clickable receiver target chips inside
// the clear vision cone during live play, throw-type pill in flight, Mike at
// the line, and Teach Tape telestration markers. hud/tags.js lays them out
// and draws them.
const targetEls = new Map();
// Where each man's chip has been for the last third of a second, while
// this play is seen from this camera on a screen this size.
const chips = { of: null, mode: "", w: 0, h: 0, trail: [] };
function chipsFor(s, w, h) {
  if (chips.of !== s || chips.mode !== view.mode || chips.w !== w || chips.h !== h) Object.assign(chips, { of: s, mode: view.mode, w, h, trail: [] });
  return chips;
}
const tags = hudTags.createTags({ root: marksEl, els: targetEls, layout: hudLayout, hold: LOB_HOLD_MS, thumbHold: THUMB_LOB_HOLD_MS });
const tagFrame = { screen: (x, y, z) => picture.screen(x, y, z) };
const turnTags = createTurnTags({ view, tags, frame: tagFrame, still: stillCam, app, input, els: targetEls, root: marksEl, canvas: () => canvas, thumbs, chips, holding: () => holdThrow });
const blockers = [];
const occluded = (pt) => blockers.some((b) => b.depth < pt.depth - 1.2 && Math.abs(b.x - pt.x) < 34 && Math.abs(b.y - pt.y) < 64);
function placeMarks(s, players) {
  app.visibleTargets = [];
  const tele = s && app.replay && app.replay.tele && app.replay.tele.length ? app.replay.tele : null;
  if (!s || (!tele && (app.replay || app.loopReplay))) return tags.clear();
  const { w, h: hStage } = tags.size(stage);
  const sky = view.mode === "sky";
  Object.assign(tagFrame, { s, of: app.state, players, cam, w, h: hStage, now: clock.now(), sky, touch: !!app.touch, scale: hudScale, clear: clearOf, aim: app.aimId, hold: holdThrow && !holdThrow.fired ? holdThrow : null, pill: app.throwPill, canPass: !tele && canPass(s), huddle: !!app.huddle, tele });
  tags.begin(tagFrame);
  const men = tele ? null : tags.chips();
  if (men) {
    blockers.length = 0;
    if (!sky) {
      for (const team of [s.defense, s.offense]) {
        for (const p of team) {
          if (p === s.qb || eligible(s, p)) continue;
          const at = players.get(p.id);
          if (!at) continue;
          const hd = tagFrame.screen(at.head[0], at.head[1], at.head[2] - 0.35);
          if (hd && hd.depth < 14) blockers.push(hd);
        }
      }
    }
    for (const r of men) {
      const at = players.get(r.id);
      if (!at) continue;
      const pt = tags.crown(r.id);
      const seen = sky || inVisionCone(cam.yaw, cam.x, cam.y, at.head[0], at.head[1], pt, w, hStage);
      // Past the edge of the picture he gets a mark on that side, the same for every one of his men.
      tags.chip(r, at, pt, seen, !!pt && !sky && occluded(pt));
    }
  }
  const rack = app.touch && men ? chipsFor(s, w, hStage) : null;
  const trail = rack ? [] : null;
  tags.end("fp-mark tele", (t, el) => {
    let body = null;
    if (!t.side && !sky) {
      const at = t.at;
      const bodyTop = tagFrame.screen(at.head[0], at.head[1], at.head[2] + 0.08);
      const bodyBot = tagFrame.screen(at.head[0], at.head[1], Math.max(0.35, at.head[2] - 1.35));
      if (bodyTop && bodyBot && bodyBot.y > bodyTop.y) {
        const bodyH = bodyBot.y - bodyTop.y;
        body = { x: (bodyTop.x + bodyBot.x) * 0.5, top: bodyTop.y - 12, bottom: bodyBot.y + 12, halfW: clamp(bodyH * 0.34, 22, 54) };
      }
    }
    app.visibleTargets.push({ id: t.id, label: t.label, x: t.cx, y: t.cy, el, body });
    if (trail) trail.push({ id: t.id, x: t.cx, y: t.cy });
  });
  if (rack) {
    const at = clock.now();
    rack.trail.push({ at, marks: trail });
    while (rack.trail.length > 1 && rack.trail[1].at < at - 400) rack.trail.shift();
  }
  input.placed(s, marksEl);
}

// The sound follows the game: held while a menu is over a game in progress,
// and drawn in while the scramble choice runs in slow motion.
const heard = { paused: false, focus: 0 };
function syncAudio() {
  const g = app.game;
  const paused = (!overlay.hidden || !!lostLayer) && !!app.state && !!g && ((!g.over && !(g.sitGame && g.sitGame.over)) || (!lostLayer && menus.holds())) && overlayName !== "loading";
  if (paused !== heard.paused) {
    heard.paused = paused;
    audio.setPaused?.(paused);
  }
  const focus = !app.paused && app.state && app.state.phase === "live" && app.pocket.mode === "choose" && app.pocket.slow ? 1 : 0;
  if (focus !== heard.focus) {
    heard.focus = focus;
    audio.setFocus?.(focus);
  }
  fpSound.tick();
}
fpSound.attach({
  app, view, flow, events, overlay, weight,
  covered: () => !overlay.hidden || pendingCloseOverlay || !!lostLayer || app.paused,
  menuOpen: () => !overlay.hidden,
  loadingScreen: () => !overlay.hidden && (overlayName === "loading" || overlayName === "slow"),
  turned: () => headTurn(view)?.yaw || 0,
  lobArmed: () => !!(holdThrow && holdThrow.lob && !holdThrow.fired),
  setSound: (on) => setSound(on),
  grade: (g) => gameGrade(g),
  atEnd: () => !overlay.hidden && !!overlay.querySelector(".fp-final, .sit-summary"),
  nextRenderer: () => !!(picture && picture.isNew),
  // The new renderer's world while it draws: parts.ball is the drawn ball.
  drawn: () => (picture && picture.isNew && picture.world && picture.world.world) || null,
});
new MutationObserver(syncAudio).observe(overlay, { attributes: true, attributeFilter: ["hidden"], childList: true });

// The first-time guide watches play and never touches it.
const guide = createGuide({
  app,
  view,
  flow,
  stage,
  overlay,
  params: practiceGuideParams(params),
  prefs,
  clock,
  clearOf,
  controls,
  bench: !!bench,
  hudScale: () => hudScale,
  isSituation: () => isSituation(),
  held: () => app.paused || pendingCloseOverlay || !!lostLayer || !overlay.hidden,
  atLine: () => prevLineK === 1,
  canPass: (s) => !!s && canPass(s),
  holding: () => (holdThrow && !holdThrow.fired ? { id: holdThrow.id, lob: holdThrow.lob } : null),
  changed: () => controls.guideChanged(),
  hooks: () => more.hooks,
  hudLayout,
  sitActions: () => (isSituation() ? sitCtrl.availableActions() : null),
  checkdown: (s) => checkdownBack(s),
});
controls.attachGuide(guide);
// Once each, the first time he is at the line.
function firstHints(s) {
  if (guide.owns || (app.game && app.game.practice)) return;
  if (!atTheLine(s) || s.noPass || bench || !radio.hidden) return;
  const upright = app.touch && uprightness(aspectNow()) > 0.5;
  if (app.touch && !prefs.thumbsShown) {
    prefs.thumbsShown = true;
    if (upright) prefs.sidewaysShown = true;
    savePrefs();
    showBark(`Drag to look. Tap a receiver's tag to throw, hold to lob.${upright ? " Turn sideways for the full field." : ""}`, upright ? 6500 : 5000);
  } else if (upright && !prefs.sidewaysShown && bark.hidden) {
    prefs.sidewaysShown = true;
    savePrefs();
    showBark("Turn sideways for the full field.", 4000);
  } else if (!app.touch && !prefs.keysShown) {
    prefs.keysShown = true;
    savePrefs();
    showBark("Mouse to look, WASD to move and scramble. Click a receiver to throw, hold to lob. Press ? for keys.", 6000);
  }
}

// What the further parts of the controls may use of the page (controls/host.js).
const more = attachControls({
  app, view, flow, events, stage, overlay, marks: marksEl, actions, params, prefs, clock, clearOf, controls, input, stick, guide, hudLayout, playCard,
  bench: !!bench,
  storage: (() => { try { return window.localStorage; } catch { return null; } })(),
  canvas: () => canvas,
  picture: () => picture,
  aspect: () => aspectNow(),
  hudScale: () => hudScale,
  calm: () => reduceMotion.matches,
  held: () => app.paused || pendingCloseOverlay || !!lostLayer || !overlay.hidden,
  overlayName: () => (overlay.hidden ? null : closeSheet ? "sheet" : overlayName),
  live, canPass, atTheLine, act, primary, throwTo, throwToEyes, scramble, pocketMove, dismissChoice, keepSoon, refuse,
  throwAway: throwAwaySoon,
  beginHold: beginHoldThrow, finishHold: finishHoldThrow, cancelHold: cancelHoldThrow,
  holding: () => holdThrow,
  checkdown: checkdownBack, eligible, mikeCandidates,
  pointMike, setSlide, openAudibles, pickAudible, closeAudibles: closeMenu, toggleDrawer, closeDrawer,
  togglePlayCard, holdPlayCard, toggleCam, toggleLines, holdLook, letGoOfAll, refreshAll, showBark, showMenu, showHelp, closeOverlay, scrubBy,
  isSituation, sitCtrl, situationHold, replayActive: postPlayAll22Active,
});

// Frame stamps' wobble is evened out before anything moves by them.
const frameClock = createFrameClock();
let paceOwed = 0;
// Caps the frame rate, rests the loop on still screens and thins drawing in calm moments.
const pacing = createPacing({
  mode: pacingMode(params.get("fps"), !!bench), app, view, flow, clock, ui, overlay, weight, governor, meter, frame,
  picture: () => picture, dirty: () => previewDirty, waiting: () => pendingCloseOverlay, lost: () => !!lostLayer,
  busy: () => !!(holdThrow && !holdThrow.fired) || all22Dragging, gliding: () => replayCam.glides || glidesIn(view),
  kick: () => sitKickSeen, driving: () => !!input.st.drive, angle: () => (replayCam.casting ? "cast" : view.mode),
  onward: (s) => aftermath.on || carryOn.onward(s) || holdDrift.on,
});
wakeFrames = (soon) => (soon ? pacing.check() : pacing.wake());
const endRest = restPicture({ weight, app, clock, pacing, overlay, waiting: () => pendingCloseOverlay, lost: () => !!lostLayer });
// `paint` false advances the game without drawing (scripted runs).
function frame(now, paint = true) {
  if (!clock.manual) {
    const next = pacing.next(now);
    if (!next) return;
    queued = next;
  }
  // Time only runs forward. A frame stamped before the last one (the first
  // frame's stamp can be earlier than the page's own clock) is a frame of no
  // time; a negative gap would hold the snap still until it was paid back.
  let gap = Math.max(0, now - last);
  last += gap;
  if (!clock.manual) gap = pacing.gap(gap);
  clock.at = last;
  runTimers();
  let paced = gap;
  if (clock.manual) paceOwed = 0;
  else {
    paced = frameClock.next(gap);
    paceOwed = gap > 250 ? 0 : paceOwed + gap - paced;
    now -= paceOwed;
  }
  const dtReal = Math.min(0.1, paced / 1000);
  const t0 = performance.now();
  const phaseNow = app.state ? app.state.phase : "";
  const inPlay = !!app.replay || !!app.sitSnap || phaseNow === "live" || phaseNow === "air" || phaseNow === "yac" || (!!app.postPlay && !app.postPlay.settled) || !!flow.loopTape;
  if (!document.hidden && !app.paused && !pendingCloseOverlay && governor.tick(gap, inPlay, app.sideline ? null : app.state)) applyScale();
  else if (gfx && app.paused && !document.hidden && governor.rest(gap, app.game)) applyScale();
  if (bench && !bench.done) autopilot(dtReal);
  let s = app.state;
  let drawDt = dtReal, rest = false;
  // Written only when it changes, so the frame loop may sleep behind it.
  if (lostLayer && !app.paused) app.paused = true;
  if (s && !app.paused && !pendingCloseOverlay) {
    if (app.sitSnap) {
      tickSitSnap(dtReal);
    } else {
      if (s.phase !== "dead" && !app.replay) {
        updateLook(dtReal);
        tickInput(s, dtReal);
        steerEyes(s);
      }
      // The scramble choice runs the game in slow motion while he picks.
      if (tickPocket(app.pocket, dtReal) || (app.pocket.mode === "choose" && (s.phase !== "live" || s.tackle))) {
        closeChoice(app.pocket);
        refreshAll();
      }
      if (!app.replay) syncWasdMove(s);
      const dt = dtReal * (s.phase === "live" ? app.pocket.scale : 1);
      const waitSec = Math.min(1, gap / 1000);
      flow.tick(dt, now);
      tickGradeWait(app.state, waitSec);
      if (!isSituation() && app.state && app.state.phase === "presnap" && !keyIsHere(app, flow)) {
        app.keyWait = (app.keyWait || 0) + waitSec;
        if (!app.huddle && app.keyWait >= SLOW_BUILD_MS / 1000) {
          app.keyWait = 0;
          const st = app.state;
          const sc = app.scenario;
          const ask = app.keying;
          showSlowBuild("Reading the defense…", { onRetry: () => closeOverlay(), onLeave: () => (app.keyWait = 0) });
          if (sc && sc.analysisPromise && !sc.analysis) {
            sc.analysisPromise.then(() => overlayName === "slow" && app.state === st && keyIsHere(app, flow) && closeOverlay());
          }
          if (ask && ask.ready) {
            ask.ready.then((a) => a && overlayName === "slow" && app.state === st && keyIsHere(app, flow) && closeOverlay());
          }
        }
      } else {
        app.keyWait = 0;
      }
      if (s.phase === "live" && s.bootPlanted && !s.scramble && !s.tucked && s.moveInput && !s.moveInput.manual && s.moveInput.y < 0 && s.t >= s.drop.setTime + 1.8) {
        command(s, { type: "move", x: 0, y: 0 });
      }
      if (practiceKeeps(app.game, s)) command(s, { type: "pull" });
      if (!app.replay) watchEyes(app.eyesWatch, app.state, dt);
    }
    // The teach tape takes the card and the buttons down while it plays, and
    // returns smoothly to the looping All-22 replay when it finishes.
    if (!!app.replay !== shownTape) {
      const wasTape = shownTape;
      shownTape = !!app.replay;
      if (wasTape && !app.replay && s.phase === "dead" && !app.sitSnap && !app.sideline && app.frames.length > 0) {
        view.mode = "sky";
        view.snapped = true;
        app.cut = true;
        flow.startLoopReplay({ speed: replaySpeed });
        holdReplayEnd(s);
        syncCamButton();
      }
      refreshAll();
    }
    if (!!app.runFilm !== shownFilm) {
      shownFilm = !!app.runFilm;
      if (shownFilm) skipGuard.began(!!holdThrow && !holdThrow.fired);
      buildDots();
      refreshAll();
    }
    // The snap button reads "Reading the defense…" until the key is there.
    if (keyIsHere(app, flow) !== shownKey) {
      shownKey = keyIsHere(app, flow);
      if (s.phase === "presnap") refreshAll();
    }
    const prevShownPhase = shownPhase;
    if (s.phase !== shownPhase) {
      const was = shownPhase;
      shownPhase = s.phase;
      if (was === "live") clearWasd(false);
      if (s.phase !== "live") stick.sync(s, false);
      if (was === "presnap" && s.phase === "live") {
        flow.pumpEvents();
        clearBark();
        closeDrawer();
        closeMenu();
        lookAtSnap(s);
      }
      if (was === "air" && (s.phase === "yac" || (s.phase === "dead" && s.result && (s.result.kind === "complete" || s.result.kind === "int")))) {
        if (audio.enabled) audio.sfx("catch");
      } else if (was === "air" && s.phase === "dead" && calledBack(s.result) && audio.enabled) audio.sfx("catch");
      if (s.phase !== "presnap") playCard.close();
      if (s.phase === "dead") {
        app.deadAt = now;
        deadPhaseAt = now;
        if (app.postPlay && app.postPlay.state === s) {
          // Hold the live helmet view through the tackle, OOB step, TD, or incomplete drop.
        } else if (!app.lastEntry && !app.sitSnap && !app.sideline && !app.runFilm && !(s && s.incompleteTail) && endTiming(s).replay > 0) {
          const timing = endTiming(s);
          app.postPlay = {
            state: s,
            elapsed: 0,
            whistleAt: timing.whistle,
            replayAt: timing.replay,
            settled: false,
            hitPlayed: false,
            settle: null,
          };
        } else {
          enterPostPlayAll22(s);
        }
      }
      refreshAll();
    } else if (prevShownPhase === "dead" && app.postPlay && s.phase === "dead" && !app.sitSnap) {
      tickPostPlay(s, dtReal, now);
    }
    // What his feet can do changes as the play goes (in the pocket, out of
    // it, past the line): keep the buttons and the key line in step.
    const feet = s.phase === "live" ? Object.values(pocketMoves(s)).join() + canPass(s) + justCrossed(s) : "";
    if (feet !== app.feetShown) {
      app.feetShown = feet;
      refreshAll();
    }
    // A calm moment's frames between drawn ones run the game and input only.
    const shown = app.state;
    if (!clock.manual && paint && pacing.mode !== "off" && shown && picture && !app.paused && !pendingCloseOverlay) {
      rest = !pacing.draws(shown, app.flow && shown.phase === "presnap" && !app.sitSnap && !app.sideline ? lineProgress(app.flow) : 1, dtReal, previewDirty);
      drawDt = pacing.dt;
    }
    hudTimer += dtReal;
    if (hudTimer > 0.05 && (!rest || pacing.still)) {
      hudTimer = 0;
      tickHud();
    }
  }
  s = app.state;
  if (!s) replayCam.leave();
  if (!s) syncYardage(null);
  if (!s || app.sitSnap) stick.sync(s, false);
  if (!s && app.preview && picture && paint && previewDirty && (clock.manual || playersReady())) {
    previewDirty = false;
    viewCtx.qbX = app.preview.qb.x;
    viewCtx.qbY = app.preview.qb.y;
    viewCtx.mouseLook = false;
    viewCtx.shake = "off";
    viewCtx.turn = "off";
    updateView(view, app.preview, viewCtx, 0);
    // The first time, the game's own view is drawn too, under the turned one:
    // what only that shows would otherwise hold up the first frames after Play.
    if (!gameViewDrawn) {
      gameViewDrawn = true;
      const { x, y } = previewAim;
      previewAim.x = previewAim.y = 0;
      draw(app.preview, now, { labels: false, dt: 0, preview: true });
      Object.assign(previewAim, { x, y });
      app.cut = true;
    }
    draw(app.preview, now, { labels: false, dt: 0, preview: true });
  }
  if (s && picture && !rest) {
    // Seconds since the last simulation step, as the main game passes it:
    // the world draws the players and the ball that far on, and so does his eye.
    const activeTape = app.replay ? flow.tape : flow.loopTape;
    withRecording(activeTape, s, app.frames);
    const isReplaying = !!(app.replay || flow.loopTape);
    const ahead = isReplaying ? 0 : flow.lead;
    const k = app.flow && s.phase === "presnap" && !app.sitSnap && !app.sideline ? lineProgress(app.flow) : 1;
    if (k === 1 && prevLineK < 0.95) {
      view.snapped = true;
      app.cut = true;
      app.eye = app.head = app.sacker = null;
      app.qbHidden = false;
      app.eyeOff = null;
    }
    prevLineK = k;
    if (k === 1) firstHints(s);
    if (k < 1) placeHuddle(s, k);
    const deadFor = app.deadAt !== null && s.phase === "dead" ? (now - app.deadAt) / 1000 : 0;
    const ds = isReplaying ? replayViewState(s, activeTape, replayOverlay) : s;
    if (gfx) tellBall(s, isReplaying);
    viewCtx.qbX = s.qb.x + s.qb.vx * ahead;
    viewCtx.qbY = s.qb.y + s.qb.vy * ahead;
    viewCtx.mouseLook = true;
    viewCtx.ball[0] = s.ball.x ?? s.qb.x;
    viewCtx.ball[1] = s.ball.y ?? s.qb.y;
    viewCtx.ball[2] = s.ball.z ?? 1.5;
    viewCtx.glide = true;
    viewCtx.polish = true;
    viewCtx.taped = isReplaying;
    viewCtx.lead = isReplaying ? activeTape.fraction * DT : ahead;
    viewCtx.softLook = !!app.ease || (app.lookSource !== "mouse" && app.lookSource !== "touch");
    viewCtx.deadFor = isReplaying ? 0 : deadFor;
    if (!isReplaying) ballAhead(s, ahead, viewCtx.ball);
    viewCtx.calm = reduceMotion.matches;
    viewCtx.shake = shakeSetting.level();
    viewCtx.turn = FAKE_TURN.on ? "off" : turnSetting.level();
    viewCtx.asked = turnAsked(input.st, ctl, s, app.pocket.mode === "choose");
    viewCtx.pace = app.pocket.scale;
    viewCtx.holding = !!holdThrow && !holdThrow.fired;
    viewCtx.aspect = picture.size.w / picture.size.h;
    // A frame that isn't drawn leaves the world's word on his eyes a frame
    // older. A frame or two old it is still his eyes (a capture that draws
    // every other frame); older than that he is taken to be standing where
    // the simulation has him.
    if (paint) {
      skipped = 0;
      viewCtx.eye = view.mode === "helmet" ? app.eye : null;
      viewCtx.head = view.mode === "helmet" ? app.head : null;
      viewCtx.sacker = view.mode === "helmet" ? app.sacker : null;
    } else if (++skipped > 2) app.eye = app.head = app.sacker = viewCtx.eye = viewCtx.head = viewCtx.sacker = null;
    else {
      viewCtx.eye = view.mode === "helmet" ? app.eye : null;
      viewCtx.head = view.mode === "helmet" ? app.head : null;
      viewCtx.sacker = view.mode === "helmet" ? app.sacker : null;
    }
    const held = app.paused || pendingCloseOverlay;
    const slab = !all22El.hidden;
    viewCtx.frame = true;
    // (The slab comes up a frame after the cut; the framing is there for the cut.)
    viewCtx.film = postPlayAll22Active(s) ? footprintOf(s) : null;
    viewCtx.under = slab ? clearOf.bottom / Math.max(1, picture.size.h) : tapeRoom.under(app.replay, picture.size);
    if (!replayCam.update(s, held ? 0 : drawDt) && !app.sitSnap && !app.sideline) updateView(view, ds, viewCtx, held ? 0 : drawDt);
    else stopShake(view);
    carryOn.frame(s, app, view.mode === "sky" && !replayCam.casting && !app.sitSnap && !app.sideline, replayCam.on ? replayCam.glides : glidesIn(view));
    const yd = currentYardage(s, ds, isReplaying, activeTape);
    syncYardage(slab ? null : yd || (!isReplaying && overlay.hidden && incompletionTailActive(s) ? INCOMPLETE_TAG : null));
    if (pendingCloseOverlay && revealWait > 0) {
      revealWait--;
    } else if (paint && (clock.manual || playersReady()) && (!app.paused || previewDirty || pendingCloseOverlay)) {
      previewDirty = false;
      aftermath.frame(s, activeTape, held ? 0 : drawDt);
      app.cut = carryOn.cut(app.cut);
      const on = carryOn.holds(s);
      draw(on ? s : ds, carryOn.clock(now), { ahead, huddle: k < 1, replay: isReplaying && !on, tape: on ? null : activeTape, dt: held ? 0 : drawDt, gainMark: yd ? yd.mark : null });
      if (pendingCloseOverlay) {
        if (ui.dirty) flushUI();
        if (stageReady()) closeOverlay();
      }
    }
    if (k < 1) restorePlayers(s);
    if (flow.loopTape || app.replay) syncAll22Scrubber();
    if (app.pocket.mode === "choose") liveHud.countdown(app.pocket);
    liveHud.keepClear();
  }
  more.tick(dtReal);
  if (!rest) guide.tick(drawDt);
  else if (pacing.still) guide.tick(Math.min(0.25, gap / 1000)); // its cards still time out over a held picture
  syncAudio();
  if (!clips.due && playersReady()) clipsDue();
  meter.add(gap, performance.now() - t0);
  if (perfOn && picture) {
    perfTimer += gap;
    if (perfTimer > 400) {
      perfTimer = 0;
      perfEl.textContent = perfText() + (bench && bench.done ? "\nbench done" : "");
    }
  }
  if (bench && !bench.done && s && !app.paused) {
    bench.t += gap / 1000;
    if (bench.t >= bench.seconds) {
      bench.done = true;
      const st = picture.stats();
      window.__fpBench = { ...meter.summary(), seconds: bench.t, level: governor.level, calls: st.calls, tris: st.triangles, renderer: picture.gpu, dpr: window.devicePixelRatio };
    }
  }
  if (!clock.manual && ui.dirty && scoreboard.stale(app)) (app.sideline ? flushUI : refreshHud)();
  if (clock.manual) flushUI();
  else if (ui.dirty && !ui.scheduled) {
    ui.scheduled = true;
    setTimeout(() => {
      ui.scheduled = false;
      flushUI();
    }, 0);
  }
  if (!clock.manual) pacing.done();
}

if (params.has("debug")) {
  window.qbFp = {
    app,
    hudLayout,
    liveHud,
    flow,
    sitCtrl,
    sitUiCtrl,
    audio,
    view,
    picture,
    governor,
    weight,
    meter,
    pacing,
    events,
    startSituation: (id) => startSituationGame(id),
    yardage: () => {
      const s = app.state;
      if (!s) return null;
      const activeTape = app.replay ? flow.tape : flow.loopTape;
      const isReplaying = !!(app.replay || flow.loopTape);
      const ds = isReplaying ? replayViewState(s, activeTape, replayOverlay) : s;
      return currentYardage(s, ds, isReplaying, activeTape);
    },
    // Frame-by-frame mode for captures and tests: stop the display loop and
    // advance the game `ms` at a time.
    manual() {
      clock.manual = true;
      cancelAnimationFrame(queued);
      pacing.stop();
      endRest();
    },
    // `paint` false skips the drawing, for scripted runs.
    tick(ms = 1000 / 60, paint = true) {
      frame(last + ms, paint);
    },
  };
}
let pictureReady = false;
let pictureFailed = false;
let pictureTimer = 0;

function initPicture({ preview = true, again = false } = {}) {
  if (pictureReady) return true;
  if (pictureFailed) return false;
  if (pictureTimer) {
    clearTimeout(pictureTimer);
    pictureTimer = 0;
  }
  const small = Math.min(window.innerWidth, window.innerHeight) < 600;
  const aaParam = params.get("aa");
  picture = (gfx ? createGfxPicture : createPicture)(canvas, {
    antialias: aaParam !== null ? aaParam !== "0" : (window.devicePixelRatio || 1) < 2,
    small,
    sidelines: true,
    players: params.get("players") === "drawn" ? "drawn" : undefined,
    motion: params.get("motion") === "eased" ? "eased" : undefined,
    weight,
  });
  governor.level = fixedLevel ?? (quality() === "auto" ? (picture && picture.software ? LEVELS.length - 1 : 0) : QUALITY_LEVEL[quality()] ?? 0);
  if (window.qbFp) window.qbFp.picture = picture;
  applyScale();
  if (!picture && again) return false;
  if (!picture) {
    pictureFailed = true;
    showUnsupported();
    return false;
  }
  pictureReady = true;
  picture.onLost(pictureLost);
  if (preview && !app.state) showPreview();
  if (!queued && !clock.manual) queued = requestAnimationFrame(frame);
  return true;
}

const paintFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
// The same, and no sooner than the GPU has been asked about.
const paintProbed = () => (gfx && gfx.probed ? paintFrame().then(() => gfx.probed) : paintFrame());
let previewOwed = false;

async function ensurePicture(loadingText = "Setting the field…") {
  if (pictureReady) return true;
  if (pictureFailed) return false;
  if (pictureTimer) {
    clearTimeout(pictureTimer);
    pictureTimer = 0;
  }
  previewOwed = false;
  showLoading(loadingText);
  await paintProbed();
  return initPicture({ preview: false });
}

const sitParam = practice || params.get("situation");
if (sitParam) {
  showLoading("Setting the field…");
  paintProbed().then(() => {
    if (!initPicture({ preview: false })) return;
    if (!startSituationGame(sitParam)) {
      showPreview();
      showMenu();
    }
  });
} else if (bench || params.has("autostart")) {
  warmDaily();
  showLoading("Setting the field…");
  paintProbed().then(() => {
    if (!initPicture({ preview: false })) return;
    newGame();
  });
} else {
  warmDaily();
  showMenu();
  const soon = () => requestAnimationFrame(() => {
    pictureTimer = setTimeout(() => {
      pictureTimer = 0;
      initPicture({ preview: true });
    }, 60);
  });
  if (gfx && gfx.probed) {
    previewOwed = true;
    gfx.probed.then((now) => {
      if (!previewOwed) return;
      previewOwed = false;
      if (now) initPicture({ preview: true });
      else soon();
    });
  } else soon();
}
