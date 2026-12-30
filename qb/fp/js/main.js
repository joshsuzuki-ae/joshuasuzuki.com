// QB1 from the quarterback's eyes. The same Daily, engine, game flow, call
// language, voices and 3D world as the main game (../../js), seen from
// inside the helmet, with the depth first person adds turned on in the
// engine: pointing the Mike and sliding the protection, the scramble, the
// full call. This file is what is first person's own: its inputs, its HUD
// and its frame loop.
import { DT, command, mikeCandidates } from "../../js/sim/engine.js";
import { killWord, codeFor } from "../../js/sim/audible-codes.js";
import { KNOBS } from "../../js/sim/knobs.js";
import { cos, sin } from "../../js/sim/math.js";
import { createGame, startSnap, buildScenario, todayKey, dailyNumber, gameGrade, rollWeather } from "../../js/sim/game.js";
import { createRng } from "../../js/sim/rng.js";
import { CENTER_X, FIELD_WIDTH, downLabel } from "../../js/sim/field.js";
import { CONCEPTS, fitPlayName } from "../../js/sim/offense.js";
import { passerRating, bandOf, playText, dayCeiling } from "../../js/sim/grading.js";
import { PLAYBOOKS, PLAYBOOK_ORDER } from "../../js/sim/playbooks.js";
import { resolveTheme, situationRoad } from "../../js/render/teams.js";
import { readColor } from "../../js/render/read-colors.js";
import { situationLine, resultCard } from "../../js/ui/panels.js";
import { h, kbd, clear } from "../../js/ui/dom.js";
import { SLOW_BUILD_MS, slowBuildSheet } from "../../js/ui/slow-build.js";
import { createOracle } from "../../js/app/oracle-client.js";
import { createFpSound } from "./audio/index.js";
import { createGameEvents } from "../../js/app/game-events.js";
import { wireSound } from "../../js/app/sound-wiring.js";
import { createSnapFlow, mark, checkdownBack, snapArmed, snapPlayName } from "../../js/app/snap-flow.js";
import { MAX_FG_DIST, SPIKE_SET_TIME, fieldGoal, spotText } from "../../js/sim/series.js";
import { createSituationsController } from "../../js/app/situations-flow.js";
import { situationScorebug, updateSituationClockHud, situationSideCard, situationClockTools, situationSummaryModal } from "../../js/ui/situations-ui.js";
import { shippedFirstSnap, hasShippedDay } from "../../js/app/first-snaps.js";
import { createTendencies } from "../../js/app/tendencies.js";
import { lineProgress } from "../../js/app/call-flow.js";
import { BRAND } from "../../js/brand.js";
import { createPicture, LEVELS, CREDITS as WORLD_CREDITS } from "./picture.js";
import { nextGate, creditsWith, nextLevel, createNextPacer, createSplitGovernor, createNextPicture } from "./picture-next.js";
import { createView, updateView, ballAhead, cameraOf, sideOf, aimedReceiver, eligible, huddleSpot, watchingSnap, snapDuration, SNAP_TIME, separateMarks, createStateOverlay, seriesDeadState, replayViewState, clearNearLens, restoreNearLens, clamp, LOOK_LIMIT, TALL, FAKE_TURN, isSack, postPlayTiming, sidelineCamera, sitSnapCamera, inVisionCone, skyMark, nearestMark, pickVisibleTarget, angleDiff, lensFor, thumbDown, thumbMove, isTap, pressedButton, sideOfEdge, edgeColumn, placeChips, tappedMan, createMouseLook, anchorMouseLook, openingYaw, escapeYaw, uprightness, playFootprint, carrierBlocked, frontalRush, flightScale } from "./view.js";
import { yardageState } from "./yardage.js";
import { createIncompleteTail } from "./incompletion-tail.js";
import { createSidelineDrift, drawnWorld } from "./camera/sideline.js";
import { createCarryOn, glidesIn } from "./camera/carry-on.js";
import { nextMike, aimedMike, protectionCalls, protectionLine } from "./line.js";
import { createPocket, openChoice, closeChoice, decidedAt, tickPocket, pocketMoves, canManualMove, pressWasd, wasdVector } from "./pocket.js";
import { createPlayCard, playDiagram, renderPlayCard } from "./play-card.js";
import { createMeter, createGovernor } from "./perf.js";
import { createScoreboard } from "./scoreboard/index.js";
import { createFrameClock } from "../../js/gameday/interpolate.js";
import { createEyesWatch, watchEyes, eyesLine } from "./eyes.js";
import { SNAP_OPTIONS, linesShown } from "./options.js";
import { installControls, loadControlStyles } from "./controls/api.js";
import { createGuide } from "./controls/guide.js";
import { createInput, OVER_UI } from "./controls/input.js";
import { draggedOff, insideRect } from "./controls/aim.js";
import { choiceMove, lineRefusal, throwRefusal } from "./controls/moves.js";
import { keyCode, throwCode, ownsEnter } from "./controls/keys.js";
import { legacyBindings } from "./controls/bindings.js";
import { loadVerdicts, startAtOnce, firstSnapFor, keyIsHere, snapIsKept } from "./first-key.js";
import { savedDailyFor, saveDailyResume, clearDailyResume, applyDailyResume } from "./resume.js";
import * as tv from "./broadcast.js";
import { ALL as SITUATIONS, byId as situationWords, teamLook } from "./situation-words.js";

const $ = (sel) => document.querySelector(sel);
const params = new URLSearchParams(location.search);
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
function savePrefs() {
  try {
    localStorage.setItem(STORE, JSON.stringify(prefs));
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
wireSound(events, audio, fpSound.wiring);
const dateKey = params.get("date") || todayKey();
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
    else t.id = setTimeout(fn, ms);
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
const helmetOn = () => (helmetOverride !== null ? helmetOverride !== "0" : prefs.helmet !== false);
const fixedLevel = params.has("level") ? Number(params.get("level")) : null;
// ?players=drawn and ?motion=eased, as in the main game.
let picture = null;
const view = createView();
// ?eyes=tall: in the pocket the view sits over his eyes, to see his
// receivers over his own line (TALL in view.js). Without it, his own eyes.
TALL.on = params.get("eyes") === "tall";
const ctl = controls.settings.values;
const input = createInput({ app, view, values: ctl, now: clock.now, manual: () => clock.manual });
input.syncHold(stage);
controls.onChange(() => input.syncHold(stage));
// ?fake=turn: on under-center play action, turn the helmet to the back at the
// fake and back downfield (FAKE_TURN in view.js). Without it, eyes stay downfield.
FAKE_TURN.on = params.get("fake") === "turn";
const meter = createMeter();
// A software renderer (no GPU) starts at the lowest level; a real one at the top.
const paced = { start: fixedLevel ?? 0, enabled: quality() === "auto" && fixedLevel === null, levels: LEVELS.length };
// ?gfx=new: the new renderer where it can draw the game (picture-next.js).
const gfx = nextGate(location.search);
const CREDITS = creditsWith(gfx, WORLD_CREDITS);
const governor = gfx
  ? createSplitGovernor(createGovernor(paced), createNextPacer({ enabled: paced.enabled, start: nextLevel(quality(), fixedLevel) ?? 0, onTooSlow: () => gfx.tooSlow(), past: gfx.past }), () => !!(picture && picture.isNew))
  : createGovernor(paced);


function preparePicture(snap = null, list = false) {
  if (!gfx || !picture || !app.theme) return;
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
    swap: swapCanvasFor,
    onReady() { previewDirty = true; },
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
  previewDirty = true;
  syncBottomClearance();
}
window.addEventListener("resize", applyScale);

function setQuality(q) {
  qualityOverride = null;
  prefs.quality = q;
  savePrefs();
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
  oracle: createOracle(),
  sitHooks,
  prefs,
  savePrefs,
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
    bark: (text) => showBark(text),
    banner: (text, tone) => {
      playBanner = text !== "Delay of game";
      if (!(playBanner && postPlayAll22Active())) showBanner(text, tone);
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
      const timing = postPlayTiming(s);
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
      tapeCaption.hidden = !beat;
      // At the release the tape also says what his eyes had done to the middle safety.
      const eyes = beat && beat.title === "Release" && app.state ? eyesOf(app.state) : null;
      if (beat) clear(tapeCaption).append(h("b", { text: beat.title }), eyes ? `${beat.text} ${eyes.tape}` : beat.text);
    },
    radio: {
      call: (f) => showCaption(f.script.lines, f.lineReplay ? "Replay" : f.replaying ? "Replay · clock held" : "Coordinator", false),
      relay: (f) => showCaption(f.relay.lines, "QB · huddle", true),
      said(n) {
        const kids = radioText.children;
        for (let k = 0; k < kids.length; k++) kids[k].classList.toggle("said", k < n);
      },
      cut() {
        radio.classList.add("cut");
        radioText.append(h("span", { class: "rw rw-cut", text: "radio off at 15" }));
      },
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
  const r = s && s.result;
  if (!lp || !r || !app.frames.length) return;
  if (r.kind !== "complete" && r.kind !== "run" && r.kind !== "scramble" && r.kind !== "sack") return;
  flow.setLoopTime(lp.duration);
  lp.hold = r.kind === "sack" ? 1.5 : 1.1;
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
  const r = s.result;
  if (!pp.hitPlayed && pp.elapsed >= 0.12 && r && !r.td && !r.oob && (r.kind === "complete" || r.kind === "int" || r.kind === "run" || (r.kind === "scramble" && r.by))) {
    pp.hitPlayed = true;
    if (audio.enabled) audio.sfx("hit");
  }
  if (!pp.settled && pp.elapsed >= pp.whistleAt) {
    settlePostPlay(pp);
    refreshAll();
  }
  // With a body between him and the carrier there is nothing more to watch: on to the replay.
  if (pp.elapsed >= pp.replayAt || (pp.blocked && pp.settled && pp.elapsed >= pp.whistleAt + 0.15)) {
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

// The foot meeting the ball: a dull thump, not shoulder pads.
function sitKick() {
  audio.sfx("bounce");
  audio.sfx("catch", { gainValue: 0.8 });
}

// The new renderer draws the kicked ball (gfx/football/kick.js).
const sitKicks = () => drawnWorld(picture)?.parts?.ball?.userData.kicks || null;
let sitKickSeen = null;
function sitShowKick(kind, e) {
  const kicks = sitKicks();
  sitKickSeen = null;
  if (!kicks) return;
  const g = app.game, s = app.state;
  try {
    sitKickSeen = kicks.start({ kind, los: s ? s.los : 50, ballX: s ? s.ballX : CENTER_X, ...e, game: g, state: s, road: !!(g && g.road), calm: reduceMotion.matches, world: drawnWorld(picture), banner: hudCenter, card: sitBoard, shown: () => app.sideline, sfx: (name, o) => audio.enabled && audio.sfx(name, o), later, cancel });
  } catch (err) { console.warn(err); }
  if (sitKickSeen && sitReactTimer && sitKickSeen.react > 0) sitReact(sitReactKind, sitKickSeen.react);
}
function sitKickFrame(s, now, dt) {
  const kicks = sitKickSeen && sitKicks();
  if (!kicks) return undefined;
  const extra = {};
  try {
    const kick = kicks.frame({ view: app.sideline, cam, dt, now: now / 1000, w: picture.size.w, h: picture.size.h, world: drawnWorld(picture), state: s, extra });
    if (extra.aimed) picture.aim(cam);
    return kick ? { ...extra, kick } : undefined;
  } catch (err) { console.warn(err); sitKickSeen = null; return undefined; }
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

const scoreboard = createScoreboard({ app, stage, bar: topbarEl, bug: hudTl, clock: hudTr, banner: hudCenter, card: sitBoard, refit: syncBottomClearance, tick: () => isSituation() && updateSituationClockHud(hudTl, app.game, panel, sitLiveElapsed(app.state)) });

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
  clear(sitBoard).append(
    h("span", { class: "sit-sl-tag", text: sl.tag }),
    ...(sl.lines || []).filter(Boolean).map((line) => h("p", { text: line }))
  );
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
  const st = buildSitSnapState(kind, app.state, info.series);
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
      sitKick();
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
      sitKick();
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
      sitKick();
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
  if (!step) return null;
  if (audio.enabled && step.kind !== "final") {
    if (onside) {
      sitKick();
      audio.sfx("bounce", { delay: 0.25 });
      sitReact(step.kind === "onsideRecovered" ? "td" : "int", 600);
    } else if (prevKind === "td" || prevKind === "fg") {
      sitKick();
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
  const leave = onClose || (() => (app.state ? closeOverlay() : showMenu()));
  const { sheet, again } = slowBuildSheet({ tv, text, onTryAgain: retry, onMenu: () => showMenu(), onClose: leave });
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

let pendingResume = null;
async function newGame({ resume = null, fresh = false } = {}) {
  app.preview = null;
  app.state = null;
  app.postPlay = null;
  firstFrameState = null;
  hudState = null;
  clipsDue();
  warmDaily();
  if (!pictureReady && !(await ensurePicture("Setting the field…"))) return;
  if (fresh) {
    clearDailyResume(prefs, dateKey);
    savePrefs();
  }
  pendingResume = resume || null;
  if (!verdictsIn) {
    showLoading("Building today's five…");
    await Promise.race([verdictsRead, new Promise((r) => setTimeout(r, VERDICTS_WAIT_MS))]);
  }
  return flow.newGame({ gameOptions: { snapOptions }, firstSnap: firstSnapFor(verdicts, dateKey, flow.currentBook(), snapOptions) });
}

function nextSnap() {
  if (isSituation()) return sitCtrl.nextSnap();
  flow.nextSnap();
}

function buildDots() {
  const g = app.game;
  if (!g) return;
  if (!app.runFilm && g.mode === "daily") {
    // The name the play was called by, for the end screen.
    const last = g.snaps[g.snaps.length - 1];
    if (last && !last.called && app.state && last.scenario && last.scenario === app.scenario) last.called = snapPlayName(app.state, app.scenario);
    saveDailyResume(prefs, g, dateKey);
    savePrefs();
  }
}

// The caption: the coordinator's call on the radio, then the QB's relay in
// the huddle, word by word as it's spoken.
function showCaption(lines, who, relay) {
  clear(radioText).append(...lines.map((l) => h("span", { class: `rw rw-${l.kind}`, text: l.text })));
  radioMeta.textContent = who;
  radio.classList.remove("cut");
  radio.classList.toggle("relay", relay);
  radio.hidden = false;
}

// ---------------------------------------------------------------- presses

const live = (s) => !!s && !app.paused && !app.replay && s.phase === "live";
const canPass = (s) => s.phase === "live" && s.ball.state === "held" && !s.noPass && !s.qbRunner;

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
  }
  closeChoice(app.pocket);
}

function holdTargetRect(rec) {
  const el = holdTargetEl(rec);
  if (!el || !el.isConnected || el.hidden) return null;
  return el.getBoundingClientRect();
}

function beginHoldThrow(id, chipEl = null, ev = null) {
  const s = app.state;
  if (!s || app.paused || !canPass(s) || s.throwQueue || !eligible(s, s.byId[id])) return false;
  cancelHoldThrow();
  const el = targetEls.get(id) || chipEl;
  const thumb = byThumb(ev);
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
  return true;
}

function checkHoldDrag(ev) {
  const rec = holdThrow;
  if (!rec || rec.fired) return false;
  if (rec.pointerId != null && ev && ev.pointerId != null && ev.pointerId !== rec.pointerId) return false;
  if (!ev || !Number.isFinite(ev.clientX) || !Number.isFinite(ev.clientY)) return false;
  if (draggedOff({ downX: rec.downX, downY: rec.downY, x: ev.clientX, y: ev.clientY, rect: holdTargetRect(rec), onChip: rec.onChip })) {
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
  const id = app.aimId || (s.qbEyes && s.qbEyes.id);
  if (id && eligible(s, s.byId[id])) throwTo(id, throwType);
  else showBark(app.lookSource === "keys" ? "Press Tab to pick a receiver, or 1–6 to throw." : "Look at a receiver or click their tag to throw.");
}

function refuse(text) {
  if (text && !sitNews && input.mayRefuse()) showBark(text, 1300);
}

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
  app.aimMikeId = null;
  if (app.pocket.mode === "choose") return;
  if (view.mode === "sky" && app.lookSource === "mouse") return steerEyesFromSky(s);
  const yaw = Math.PI / 2 + app.look.yaw;
  if (s.phase === "presnap" && !app.huddle) {
    const d = aimedMike(s, yaw, s.qb.x, s.qb.y, view.pitch, view.z);
    app.aimMikeId = d && d.id !== s.mikeId ? d.id : null;
    return;
  }
  if (s.phase !== "live" || s.ball.state !== "held" || s.qbRunner || s.throwQueue) return;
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
  if (s.phase === "presnap" && !app.huddle) {
    const men = mikeCandidates(s).map((d) => ({ id: d.id, ...picture.screen(d.x, d.y, 1.1) }));
    const d = nearestMark(men, at.x, at.y, SKY_AIM_PX);
    app.aimMikeId = d && d.id !== s.mikeId ? d.id : null;
    return;
  }
  if (s.phase !== "live" || s.ball.state !== "held" || s.qbRunner || s.throwQueue) return;
  const chip = nearestMark(app.visibleTargets, at.x, at.y, SKY_AIM_PX);
  app.aimId = input.choose(s, { held: holdThrow && holdThrow.id, aimed: chip ? chip.id : null });
  if (chip) return command(s, { type: "look", id: chip.id });
  const spot = picture.ground(at.x, at.y);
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
  const book = s.book && s.book.id;
  const items = [h("b", { text: "Audible (costs 2 s of play clock)" })];
  s.audibles.forEach((k, i) => {
    items.push(h("button", { type: "button", onclick: () => pickAudible(i) }, kbd(String(i + 1)), h("b", { text: codeFor(book, k) || "?" }), h("small", { text: conceptLabel(s, k) })));
  });
  app.menu = h("div", { class: "menu fp-menu" }, items);
  stage.append(app.menu);
}

function pickAudible(i) {
  const s = app.state;
  const k = s && s.audibles[i];
  closeMenu();
  if (k) act({ type: "audible", concept: k });
}

function closeMenu() {
  if (app.menu) app.menu.remove();
  app.menu = null;
}

function closeDrawer() {
  if (app.drawerEl) app.drawerEl.remove();
  app.drawerEl = null;
  app.drawer = null;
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
  if (app.drawerEl) {
    app.drawerEl.remove();
    app.drawerEl = null;
  }
  const s = app.state;
  if (!app.drawer || !atTheLine(s)) {
    app.drawer = null;
    return;
  }
  const c = protectionCalls(s);
  const kw = killWord(s.book && s.book.id);
  const protItems = [
    h("div", { class: "fp-drawer-label" }, h("span", { text: `Protection · Mike ${c.mike}` }), h("small", { text: c.by === "you" ? "your call" : "center's call" })),
    btn("Point Mike", null, () => { pointMike(); renderDrawer(); }),
    btn("Slide Lion ◀", null, () => { setSlide(-1); renderDrawer(); }, s.slide < 0 ? "on" : ""),
    btn("Slide Ram ▶", null, () => { setSlide(1); renderDrawer(); }, s.slide > 0 ? "on" : ""),
    btn(s.maxProtect ? "Base protect" : "Max protect", null, () => { act({ type: "maxProtect" }); renderDrawer(); }, s.maxProtect ? "on" : ""),
  ];
  const callItems = [h("div", { class: "fp-drawer-label" }, h("span", { text: "Line calls" }))];
  if (!s.audibled) callItems.push(btn("Audible", null, () => openAudibles()));
  if (!s.headsetCut && !s.killed) callItems.push(btn(`“${kw}”`, null, () => { act({ type: "kill" }); closeDrawer(); }));
  if (!s.silent) callItems.push(btn("Hard count", null, () => { act({ type: "hardCount" }); renderDrawer(); }));
  callItems.push(btn("Dummy call", null, () => { act({ type: "dummy" }); renderDrawer(); }));
  callItems.push(btn("Hear call", null, () => hearCall()));

  app.drawerEl = h(
    "div",
    { class: "fp-drawer", dataset: { drawer: app.drawer } },
    h("div", { class: "fp-drawer-sec" }, protItems),
    h("div", { class: "fp-drawer-sec" }, callItems)
  );
  stage.append(app.drawerEl);
}

// ---------------------------------------------------------------- play card

const playCard = createPlayCard({ defaultOpen: true });
let playKey = "";

function playCardKey(s) {
  const m = s.motion ? `${s.motion.id}:${s.motion.done ? "d" : s.motion.settle ? "s" : s.motion.idx}` : s.motionMan || "";
  const call = (s.call || []).map((tk) => tk.text).join("|");
  return `${s.setup && s.setup.seed}|${s.concept}|${s.killed ? 1 : 0}|${s.audibled || ""}|${s.maxProtect ? 1 : 0}|${s.headsetCut ? 1 : 0}|${s.slide}|${m}|${call}`;
}

function syncPlayCard() {
  const s = app.state;
  const open = playCard.isOpen(s);
  playEl.hidden = !open;
  const pb = actions.querySelector("[data-play-btn]");
  if (pb) {
    pb.classList.toggle("on", open);
    pb.setAttribute("aria-pressed", String(open));
  }
  if (!open) return;
  const expanded = playCard.expanded;
  const hear = !app.huddle;
  const key = `${playCardKey(s)}|${expanded ? 1 : 0}|${hear ? 1 : 0}`;
  if (key === playKey && playEl.firstChild) return;
  playKey = key;
  playEl.classList.toggle("wide", expanded);
  clear(playEl).append(
    renderPlayCard(playDiagram(s, app.scenario), {
      onClose: closePlayCard,
      onExpand: () => {
        playCard.expand(!playCard.expanded);
        syncPlayCard();
      },
      onHear: hear ? hearCall : null,
      expanded,
      size: expanded ? 1.1 : 1.35,
    })
  );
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

function closePlayCard() {
  if (!playCard.close()) return;
  syncPlayCard();
}

// ---------------------------------------------------------------- in the pocket

// The scramble button: the game drops into slow motion while he decides to
// step up or get out, left or right.
function scramble() {
  const s = app.state;
  if (!s || app.paused || app.replay) return;
  if (app.pocket.mode === "choose") return dismissChoice();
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
  const v = input.move(wasdVector(app.wasd), s);
  const active = (v.x !== 0 || v.y !== 0) && canManualMove(s);
  if (active) {
    if (app.pocket.mode === "choose") {
      closeChoice(app.pocket);
      refreshAll();
    }
    if (!app.wasdSent || app.wasdLastX !== v.x || app.wasdLastY !== v.y) {
      command(s, { type: "move", x: v.x, y: v.y, manual: true });
      app.ease = null; // on his own feet now: the opening turn lets go
      app.wasdSent = true;
      app.wasdLastX = v.x;
      app.wasdLastY = v.y;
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
    guide.note("move", { move });
    clearWasd(false);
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
  refreshHud();
  syncBottomClearance();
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
function syncPanelScroll() {
  panelFoot.hidden = panelTapeBtn.hidden;
  sideRoom.x = 0;
  if (!panel.hidden && stage.clientWidth) {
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
  if (sit && (app.game.recap || app.game.specialResult)) {
    cards = [situationSideCard(app.game)];
  } else if (s.phase === "dead" && !app.replay && app.breakdownOpen) {
    const out = [];
    const showGrade = !!app.lastEntry;
    const sitCard = sit ? situationSideCard(app.game, { compact: showGrade }) : null;
    if (showGrade) {
      const line = protectionLine(s);
      const eyes = eyesOf(s);
      const result = resultCard(app, app.lastEntry);
      // The eyes line goes in the shared card, above the coverage, where it shows without scrolling.
      if (eyes) {
        const el = h("div", { class: `callout${eyes.good ? " good" : ""}`, dataset: { eyes: eyes.kind } }, h("b", { text: "Eyes. " }), eyes.card);
        const first = result.querySelector(".callout");
        if (first) first.before(el);
        else result.append(el);
      }
      tape = app.frames.length > 0;
      result.classList.add("fp-result", `g-${mark(app.lastEntry.grade.play)}`);
      if (line) {
        const prot = h("div", { class: "fp-prot" }, h("h3", { text: "Protection" }), h("p", { text: line }));
        const fold = result.querySelector("details");
        if (fold) fold.before(prot);
        else result.append(prot);
      }
      out.push(result);
    }
    // The grade leads; the situation's own card follows it.
    if (sitCard) out.push(sitCard);
    if (out.length) cards = out;
  } else if (hold && hold.pendingTry) {
    cards = [situationSideCard(app.game)];
  }
  clear(panelScroll);
  panel.hidden = !cards;
  panelTapeBtn.hidden = !tape;
  if (cards) {
    if (!panel.contains(panelScroll)) clear(panel).append(panelScroll, panelFoot);
    panelScroll.append(...cards.filter(Boolean));
    panelScroll.scrollTop = 0;
    requestAnimationFrame(syncPanelScroll);
  } else {
    syncPanelScroll();
  }
}

function outcomeSummary(s, entry) {
  const r = (entry && entry.result) || s.result;
  if (!r) return { what: "Play over", yards: "" };
  if (r.kind === "run" && s.run && s.runAwaitingFilm && !entry) return { what: "Run", yards: "" };
  const tgt = s.throwInfo && s.throwInfo.targetId ? s.byId[s.throwInfo.targetId] : null;
  const what = entry && entry.twoPt
    ? entry.twoPt.good ? "2-Pt Good" : "2-Pt No Good"
    : r.td
      ? "Touchdown"
      : { complete: "Complete", incomplete: "Incomplete", int: "Intercepted", sack: "Sacked", scramble: "Scramble", run: "Run", delay: "Delay" }[r.kind] || r.kind;
  const yards = r.kind === "incomplete" || r.kind === "int" ? "" : `${yardsText(r.yards)} yd`;
  const lead = entry && entry.firstDown && !r.td && !entry.twoPt ? "First down" : what;
  return { what: tgt && r.kind !== "sack" && r.kind !== "delay" ? `${lead} · ${tgt.label}` : lead, yards };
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
  refreshAll();
}

function scrubBy(sec) {
  const lt = flow.loopTape;
  if (!lt) return;
  flow.toggleLoopPause(true);
  flow.setLoopTime(clamp(lt.t - DT + sec, 0, lt.duration));
  previewDirty = true;
  syncAll22Scrubber();
}

function toggleReplaySpeed() {
  replaySpeed = replaySpeed === 1 ? 0.5 : 1;
  if (app.loopReplay) app.loopReplay.speed = replaySpeed;
  const b = all22El.querySelector("[data-all22-speed]");
  if (b) {
    b.textContent = speedText();
    b.classList.toggle("on", replaySpeed !== 1);
    b.setAttribute("aria-pressed", String(replaySpeed !== 1));
  }
}
const speedText = () => (replaySpeed === 1 ? "1x" : "0.5x");

// Put the bar away with nothing left in it: the last play's grade, a scrubber
// over its frames and its Next Snap button all belong to that play alone.
let slabFor = null;
let playBanner = false;
function closeAll22Bar() {
  all22Dragging = false;
  slabFor = null;
  all22El.classList.remove("enter");
  all22El.hidden = true;
  if (all22El.firstChild) clear(all22El);
  bottomEl.hidden = false;
}

function refreshAll22Bar() {
  const s = app.state;
  if (!postPlayAll22Active(s)) return closeAll22Bar();
  all22El.hidden = false;
  bottomEl.hidden = true;
  // The slab carries the outcome: the banner and the corner yardage have said it already.
  if (playBanner) clearSitBanner();
  syncYardage(null);

  const entry = app.lastEntry;
  const grading = !entry && gradePending(s);
  const g = entry ? entry.grade : null;
  const sit = isSituation();
  const hold = situationHold();
  const done = app.game.over || (sit && app.game.sitGame.over);
  const info = sit ? sitCtrl.availableActions() : null;
  const nr = info && !done ? info.nextRunoff : null;
  const { what, yards } = outcomeSummary(s, entry);
  const cov = (g && g.coverage) || s.coverageName || "";

  const tier = g ? mark(g.play) : "none";
  const verdict = g ? g.label || "Result" : "";
  const why = g ? g.why || (g.notes && g.notes[0]) || "" : "";
  const gradeEl = g ? h("span", { class: `fp-all22-grade g-${tier}`, text: figures(playText(g.play)) }) : grading ? h("span", { class: "fp-all22-grade grading", text: app.gradeWait.long ? "Still grading…" : "Grading…" }) : null;
  const left = h(
    "div",
    { class: "fp-all22-say" },
    g ? h("strong", { class: "fp-all22-verdict", text: verdict }) : null,
    why ? h("p", { class: "fp-all22-why", text: why, title: why }) : null,
    h(
      "div",
      { class: "fp-all22-outcome" },
      h("b", { text: what }),
      yards ? h("span", { class: "fp-all22-yds", text: yards }) : null,
      cov ? h("span", { class: "fp-all22-cov", text: cov }) : null
    )
  );

  const nextLabel = done
    ? sit
      ? "Final whistle"
      : "See your day"
    : nr
      ? nr.hitsTwoMin
        ? "Next Snap · 2MW"
        : nr.expires
          ? "Next Snap · expires!"
          : `Next Snap · -${nr.seconds}s`
      : "Next Snap";
  const timeoutUrgent = !!(nr && nr.expires && info && info.timeout);

  const rightBtns = [];
  if (entry || grading) {
    rightBtns.push(
      h(
        "button",
        {
          class: `btn fp-all22-btn${app.breakdownOpen ? " on" : ""}`,
          type: "button",
          disabled: grading,
          dataset: { breakdownBtn: "" },
          "aria-expanded": String(app.breakdownOpen),
          onclick: () => toggleBreakdown(),
        },
        app.breakdownOpen ? "Hide" : "Breakdown",
        kbd("B")
      )
    );
  }
  if (!hold) {
    rightBtns.push(btn(nextLabel, null, () => primary(), timeoutUrgent ? "fp-all22-btn" : "primary fp-all22-next", grading));
  }
  const right = h("div", { class: "fp-all22-actions" }, ...rightBtns);

  let scrubRow = null;
  const lt = flow.loopTape;
  if (lt && app.frames.length > 0) {
    const dur = Math.max(DT, lt.duration || app.frames.length * DT);
    const playBtn = h("button", {
      class: "fp-all22-toggle",
      type: "button",
      dataset: { all22Toggle: "" },
      "aria-label": lt.paused ? "Play replay" : "Pause replay",
      "aria-keyshortcuts": "P",
      title: "Play or pause (P)",
      text: lt.paused ? "▶" : "❚❚",
      onclick: () => {
        const paused = flow.toggleLoopPause();
        playBtn.textContent = paused ? "▶" : "❚❚";
        playBtn.setAttribute("aria-label", paused ? "Play replay" : "Pause replay");
      },
    });
    const range = h("input", {
      class: "fp-all22-range",
      type: "range",
      min: "0",
      max: dur.toFixed(3),
      step: "0.016",
      value: Math.min(dur, lt.t).toFixed(3),
      dataset: { all22Range: "" },
      "aria-label": "All-22 replay timeline",
      onpointerdown: () => {
        all22Dragging = true;
        flow.toggleLoopPause(true);
        playBtn.textContent = "▶";
        playBtn.setAttribute("aria-label", "Play replay");
      },
      oninput: (ev) => {
        flow.setLoopTime(Number(ev.target.value));
        syncAll22Scrubber();
        previewDirty = true;
        const st = app.state;
        if (st && flow.loopTape) {
          const ds = replayViewState(st, flow.loopTape, replayOverlay);
          syncYardage(all22El.hidden ? currentYardage(st, ds, true, flow.loopTape) : null);
        }
      },
      onchange: () => {
        all22Dragging = false;
      },
    });
    const timeEl = h("span", { class: "fp-all22-time", dataset: { all22Time: "" }, text: `${Math.min(dur, lt.t).toFixed(1)} / ${dur.toFixed(1)} s` });
    const fp = footprintOf(s);
    const tick = (i, name) => (i === null || i === undefined ? null : h("i", { class: `fp-tick ${name}`, title: name, vars: { "--at": `${clamp(((i * DT) / dur) * 100, 0, 100).toFixed(1)}%` } }));
    const ticks = fp ? h("span", { class: "fp-ticks", "aria-hidden": "true" }, tick(0, "snap"), tick(fp.release, "release"), tick(fp.arrive, fp.caught ? "catch" : "drop")) : null;
    const track = h("div", { class: "fp-all22-track" }, ticks, range);
    const speedBtn = h("button", { class: `fp-all22-speed${replaySpeed !== 1 ? " on" : ""}`, type: "button", dataset: { all22Speed: "" }, "aria-label": "Half-speed replay", "aria-pressed": String(replaySpeed !== 1), title: "Replay speed (H)", text: speedText(), onclick: () => toggleReplaySpeed() });
    scrubRow = h("div", { class: "fp-all22-scrub" }, playBtn, track, timeEl, speedBtn, camBtn(true));
  }

  let sitRow = null;
  if (sit && !grading) {
    const tools = situationClockTools(sitUiCtrl, { phase: s.phase, ...SIT_TOOL_OPTS });
    if (tools && tools.length) sitRow = h("div", { class: "fp-all22-sit" }, ...tools);
  }

  all22El.dataset.tier = tier;
  clear(all22El).append(...[h("div", { class: "fp-all22-top" }, gradeEl, left, right), scrubRow, sitRow].filter(Boolean));
  if (slabFor !== s) {
    slabFor = s;
    all22El.classList.add("enter");
  }
}

function syncAll22Scrubber() {
  if (all22El.hidden) return;
  const lt = flow.loopTape;
  if (!lt) return;
  const dur = Math.max(DT, lt.duration || app.frames.length * DT);
  const t = Math.min(dur, lt.t);
  const range = all22El.querySelector("[data-all22-range]");
  if (range && !all22Dragging) range.value = t.toFixed(3);
  if (range) range.parentElement.style.setProperty("--done", `${((t / dur) * 100).toFixed(1)}%`);
  const timeEl = all22El.querySelector("[data-all22-time]");
  if (timeEl) timeEl.textContent = `${t.toFixed(1)} / ${dur.toFixed(1)} s`;
  const toggleBtn = all22El.querySelector("[data-all22-toggle]");
  if (toggleBtn) {
    const want = lt.paused ? "▶" : "❚❚";
    if (toggleBtn.textContent !== want) {
      toggleBtn.textContent = want;
      toggleBtn.setAttribute("aria-label", lt.paused ? "Play replay" : "Pause replay");
    }
  }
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
  return h(
    "button",
    { class: `btn fp-cam${sky ? " on" : ""}`, type: "button", "aria-label": sky ? "Switch to the helmet camera" : "Switch to the film camera", onclick: () => toggleCam() },
    h("i", { "aria-hidden": "true" }),
    h("span", { text: sky ? "Helmet" : "Film" }),
    app.touch ? null : kbd("V")
  );
}

function refreshActions() {
  const s = app.state;
  if (!s) return;
  const out = [camBtn()].filter(Boolean);
  const sit = isSituation();
  const hold = situationHold();
  const liveDock = s.phase === "live" && !hold && !app.runFilm && !app.replay && !app.sitSnap && !app.postPlay;
  bottomEl.classList.toggle("fp-live", liveDock);
  bottomEl.classList.remove("has-primary");
  if (app.sitSnap || app.postPlay || incompletionTailActive(s) || postPlayAll22Active(s)) {
    clear(actions);
    return;
  }
  if (s.phase === "dead" && app.lastEntry && app.replay) {
    out.push(btn("Stop tape", null, () => stopTeachTape(), "primary"));
    clear(actions).append(...out);
    return;
  }
  if (hold) {
    out.length = 0; // (on his own sideline there is one camera)
    const tools = situationClockTools(sitUiCtrl, { phase: s.phase, ...SIT_TOOL_OPTS });
    if (tools) out.push(...tools);
    if (s.phase === "dead" && app.lastEntry && !app.replay && !hold.recap && !app.game.specialResult) out.push(btn("Teach tape", null, () => flow.startReplay()));
    clear(actions).append(...out);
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
    out.push(btn("Skip the run", null, () => primary(), "primary"));
  } else if (s.phase === "live") {
    const can = pocketMoves(s);
    let hasPrimary = false;
    if (s.drop.option && !s.qbPulled) {
      out.push(btn("Keep", null, () => keepSoon(), "primary"));
      hasPrimary = true;
    }
    if ((s.drop.rpo || s.drop.option) && !s.qbPulled) {
      out.push(btn("Give", null, () => act({ type: "give" })));
      hasPrimary = true;
    }
    if (can.slide) {
      out.push(btn("Slide", null, () => pocketMove("slide"), "primary"));
      hasPrimary = true;
    } else if (can.plant) {
      out.push(btn("Set feet", null, () => pocketMove("plant")));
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
    const nextLabel = done
      ? sit
        ? "Final whistle"
        : "See your day"
      : nr
        ? nr.hitsTwoMin
          ? "Next Snap · 2MW"
          : nr.expires
            ? "Next Snap · expires!"
            : `Next Snap · -${nr.seconds}s`
        : "Next Snap";
    const timeoutUrgent = !!(nr && nr.expires && info && info.timeout);
    out.push(btn(nextLabel, null, () => primary(), timeoutUrgent ? "" : "primary"));
  }
  if (sit && s.phase === "presnap") {
    const tools = situationClockTools(sitUiCtrl, { phase: s.phase, ...SIT_TOOL_OPTS });
    if (tools) out.push(...tools);
  }
  clear(actions).append(...out);
  if (app.drawer) renderDrawer();
}

let wornTheme = null;
function refreshHud() {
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
  scoreboard.show(parts, sitMode && ((bug) => updateSituationClockHud(bug, app.game, panel, sitLiveElapsed(s))));
  hudTl.hidden = !parts.length;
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
  scoreboard.showClock(right);
  hudTr.hidden = !right.length;
  scoreboard.fit();
  syncBottomClearance();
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
  }
}

// Seconds of the play the series' clock has yet to take off, or null.
function sitLiveElapsed(s) {
  return scoreboard.elapsed(s);
}

// The parts of the HUD that change during a play, a few times a second.
function tickHud() {
  const s = app.state;
  if (!s) return;
  if (isSituation()) {
    const liveElapsed = sitLiveElapsed(s);
    updateSituationClockHud(hudTl, app.game, panel, liveElapsed);
  }
  scoreboard.tickClock();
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
  let left = 0;
  let right = 0;
  let back = 0;
  if (s.phase === "live" && s.ball.state === "held" && !app.replay && view.mode === "helmet" && s.pressure.ttc < 1.5) {
    const amount = clamp(1 - (s.pressure.ttc - 0.25) / 1.25, 0, 1);
    const side = sideOf(view, s.pressure.angle);
    if (frontalRush(view, s.pressure.angle)) left = right = amount * 0.7;
    else if (side < 0) left = amount;
    else if (side > 0) right = amount;
    else back = amount;
  }
  edges.left.style.opacity = left.toFixed(2);
  edges.right.style.opacity = right.toFixed(2);
  edges.back.style.opacity = back.toFixed(2);
}

let barkTimer = null;
let sitNews = false; // clock news outlasts the cut to the replay
function clearBark() {
  sitNews = false;
  cancel(barkTimer);
  barkTimer = null;
  bark.textContent = "";
  bark.hidden = true;
}

function showBark(text, ms = 1500) {
  sitNews = false;
  bark.textContent = text;
  bark.hidden = false;
  cancel(barkTimer);
  barkTimer = later(() => (bark.hidden = true), ms);
}

function showBanner(text, tone, { persist = false, belowBoard = false } = {}) {
  clear(hudCenter).append(h("div", { class: `big ${tone || ""}`, text }));
  hudCenter.classList.toggle("below-board", !!belowBoard);
  hudCenter.hidden = false;
  cancel(app.bannerTimer);
  if (!persist) app.bannerTimer = later(() => (hudCenter.hidden = true), 1100);
}

function showLowerThird(entry) {
  const r = entry.result;
  const s = app.state;
  const tgt = s.throwInfo && s.throwInfo.targetId ? s.byId[s.throwInfo.targetId] : null;
  const what = entry.twoPt ? (entry.twoPt.good ? "2-Pt Good" : "2-Pt No Good") : s.result.td ? "Touchdown" : { complete: "Complete", incomplete: "Incomplete", int: "Intercepted", sack: "Sacked", scramble: "Scramble", run: "Run", delay: "Delay" }[r.kind] || r.kind;
  const yards = r.kind === "incomplete" || r.kind === "int" ? "" : `${r.yards >= 0 ? "+" : ""}${Math.round(r.yards)}`;
  const g = entry.grade;
  clear(lowerThird).append(
    h("span", { class: `lt-grade g-${mark(g.play)}`, text: playText(g.play) }),
    h("span", { class: "lt-main" }, h("b", { text: what }), tgt && r.kind !== "sack" ? ` · ${tgt.label}` : "", yards ? h("span", { class: "lt-yds", text: ` ${yards}` }) : ""),
    entry.firstDown && !s.result.td ? h("span", { class: "lt-tag", text: "1st down" }) : g.gradedAsRead && r.kind !== "complete" ? h("span", { class: "lt-tag soft", text: "Right read" }) : g.label ? h("span", { class: "lt-tag soft", text: g.label }) : null
  );
  lowerThird.hidden = false;
  lowerThird.classList.remove("enter");
  void lowerThird.offsetWidth;
  lowerThird.classList.add("enter");
}

// ---------------------------------------------------------------- input

function toggleCam() {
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
const showLines = () => (view.mode === "sky" && linesOverride === null && skyLines !== null ? skyLines : linesShown(view.mode, prefs.lines, linesOverride));
function syncLinesButton() {}
function toggleLines() {
  const next = !showLines();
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
  // Enter moves the game on as Space does, except on a control reached by keyboard and in live play.
  if (code === "Enter" && s.phase !== "live" && !ownsEnter(ev.target)) {
    ev.preventDefault();
    code = "Space";
  }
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
      if (move && pocketMove(move)) return;
    }
    pressWasd(app.wasd, WASD[code], ev.repeat);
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
  if (code === "Space" && s.phase === "live" && input.strayKey(ev) && !pocketMoves(s).slide) return;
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
  const code = keyCode(ev);
  if (ARROWS[code]) app.held[ARROWS[code]] = false;
  if (WASD[code]) app.wasd[WASD[code]] = false;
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
window.addEventListener(
  "click",
  (ev) => {
    if (!ev.isTrusted || ev.pointerType === "mouse" || !pressed) return;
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
  if (t.field && isTap(t, ev.timeStamp)) tapField();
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
  const chip = ev.target && ev.target.closest ? ev.target.closest(".fp-target[data-target-id]") : null;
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
  app.ease = { to, from: quick ? 0.15 : snapDuration(s) * 0.8, rate: quick ? 16 : 7, most: quick ? 7 : 4, until: follow ? Math.max(1, (s.drop.setTime || 1) + 0.3) : 0 };
}

// Floating receiver throw chips: short click/tap = bullet, ~190 ms hold = lob.
marksEl.addEventListener("pointerdown", (ev) => {
  const chip = ev.target && ev.target.closest ? ev.target.closest(".fp-target[data-target-id]") : null;
  if (!chip) return;
  if (!byThumb(ev) && rightPress(ev)) {
    ev.preventDefault();
    if (ctl.rightClickAway && !input.stray(ev) && live(app.state) && app.pocket.mode !== "choose" && canPass(app.state)) throwAwaySoon();
    return;
  }
  if (ev.button !== 0) return;
  ev.preventDefault();
  ev.stopPropagation();
  if (!byThumb(ev) && input.stray(ev)) return;
  const his = byThumb(ev) && chipUnder(ev);
  if (his) return beginHoldThrow(his.id, his.el, ev);
  beginHoldThrow(chip.dataset.targetId, chip, ev);
});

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
onCanvas("pointerdown", (ev) => {
  if (byThumb(ev)) return pressField(ev);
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
    } else if (!ctl.rightClickAway || input.stray(ev)) {
      return;
    } else if (canPass(s)) {
      throwAwaySoon();
    }
    return;
  }
  if (ev.button !== 0) return;
  if (s.phase === "presnap" && app.huddle) return flow.skipAhead();
  if (app.runFilm) return flow.skipFilm();
  if (s.phase === "live") {
    if (input.stray(ev)) return;
    if (pocketMoves(s).slide) return pocketMove("slide");
    if (s.drop.option && !s.qbPulled) return keepSoon();
    if (canPass(s)) {
      const r = canvas.getBoundingClientRect();
      const cx = ev.clientX - r.left;
      const cy = ev.clientY - r.top;
      const pick = input.under(cx, cy);
      if (pick) return beginHoldThrow(pick.id, pick.el, ev);
      const aimed = input.away(cx, cy);
      if (aimed) return beginHoldThrow(aimed.id, aimed.el, ev);
    }
  }
});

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
  return hit ? hit.id : null;
}
onCanvas("contextmenu", (ev) => ev.preventDefault());

function pressSideline(hold) {
  if (!hold.pendingTry && !hold.canOnside && (hold.recap || app.sideline)) primary();
}

// The man whose chip a thumb has come down on, or as near as makes no difference.
function chipUnder(ev) {
  const r = canvas.getBoundingClientRect();
  const id = tappedMan(chips.trail, clock.now() - lateBy(ev), ev.clientX - r.left, ev.clientY - r.top);
  return (id && app.visibleTargets.find((t) => t.id === id)) || null;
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
}

// A thumb's tap on the open field: the same as a click, except that it never
// throws, wherever he is looking, so a tap that misses costs nothing.
function tapField() {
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
  if (app.runFilm) return flow.skipFilm();
  if (s.phase !== "live") return;
  if (pocketMoves(s).slide) return pocketMove("slide");
  if (s.drop.option && !s.qbPulled) keepSoon();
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
  const due = input.due(s);
  if (due === "scramble") scramble();
  else if (due === "run") pocketMove("run");
  else if (due === "keep") act({ type: "keep" });
  else if (due === "away") throwAwaySoon();
  if (s.phase === "live" && !app.touch && (dockSeen -= dt) <= 0) {
    dockSeen = 0.25;
    input.setDock(actions.getBoundingClientRect(), canvas.getBoundingClientRect());
  }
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

// Settings or controls, over the page they were asked for on, or over the game.
function openSheet(title, body, closed = null) {
  let under = overlay.hidden ? null : overlay.querySelector(".tv");
  const alone = !under;
  if (alone) openOverlay((under = tv.page()));
  const from = document.activeElement;
  const covered = [...under.children];
  closeSheet = () => {
    closeSheet = null;
    if (alone) return app.game ? closeOverlay() : showMenu();
    el.remove();
    for (const x of covered) x.inert = false;
    if (closed) closed();
    if (from && from.isConnected) from.focus({ preventScroll: true });
  };
  const el = tv.sheet(title, closeSheet, ...body);
  for (const x of covered) x.inert = true;
  under.append(el);
  syncMore();
  el.focus({ preventScroll: true });
}
// (What it covers can't be pressed, so a press beside it lands on the page itself.)
overlay.addEventListener("click", (ev) => closeSheet && ev.target.matches(".tv") && closeSheet());

function showHelp() {
  if (!overlay.hidden && (overlayName === "loading" || overlayName === "slow")) return;
  const list = legacyBindings(app.touch ? "touch" : "desktop", ctl);
  openSheet("Controls", [...(app.touch ? [tv.controlList(null, list)] : list.map(([title, rows]) => tv.controlList(title, rows))), replayGuideButton()].filter(Boolean));
}

const THUMB_CONTROLS = [
  ["Drag on the field", "Turn his head"],
  ["Tap a receiver's tag", "Throw a bullet"],
  ["Hold the tag, then let go", "Lob it"],
  ["Tag with an arrow, at the edge", "He's past that side"],
  ["Film / Helmet", "Switch cameras"],
  ["Tap the field", "Skip the huddle, or slide"],
  ["Adjust", "Mike, slide, audible, kill"],
  ["Scramble", "Step up, get out or run"],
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
    "Pocket & tape",
    [
      [["Click", "Hold"], "Bullet / Lob on receiver tag"],
      [["1–6", "X/Z/Y/H", "C"], "Throw bullet (Shift: lob)"],
      [["Space"], "Throw to eyes (Shift: lob) / Slide"],
      [["W", "A", "S", "D"], "Move in pocket & scramble"],
      [["←", "→"], "Look around in the pocket"],
      [["G", "T"], "Give / Throw away (or right-click)"],
      [["E"], "Slow-mo scramble choice / Slide"],
      [["↑", "←", "→"], "In the choice: climb or escape"],
      [["↓", "↑"], "Set feet or Slide / Tuck & run"],
      [["R"], "Tuck & run · Start/stop Teach Tape"],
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

// A page says in broadcast.css how far the middle of the picture belongs from
// the middle of the screen (--aim-x, --aim-y, as shares of it), so what it lays
// over the stadium covers grass and stands and not the line of scrimmage. The
// camera behind the first screen turns that much.
const previewAim = { x: 0, y: 0 };
let gameViewDrawn = false;
function aimPreview() {
  const css = getComputedStyle(overlay.firstElementChild || overlay);
  previewAim.x = parseFloat(css.getPropertyValue("--aim-x")) || 0;
  previewAim.y = parseFloat(css.getPropertyValue("--aim-y")) || 0;
  previewDirty = true;
}
window.addEventListener("resize", () => !overlay.hidden && aimPreview());

function showSituationPicker() {
  const back = () => (app.game && !app.game.over ? closeOverlay() : showMenu());
  const list = tv.situationList({
    play: async (sit) => {
      if (!pictureReady && !(await ensurePicture("Setting the field…"))) return;
      startSituationGame(sit);
    },
    back,
    preview: previewSituation,
  });
  openOverlay(list.el, list.go, back, list.keys);
  list.shown();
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
  if (audio.enabled) {
    sitWhistle("whistle");
    const achieved = !!(g.sitGame && g.sitGame.over && g.sitGame.over.achieved);
    // A lost situation ends on a groan in any stadium.
    if (achieved) audio.react("td", { offenseHome: sitOffenseHome() });
    else audio.react("sack", { offenseHome: true });
  }
  const again = () => startSituationGame(g.situation);
  const modal = situationSummaryModal(g, {
    onReplay: again,
    onPickAnother: () => showSituationPicker(),
    onDaily: () => newGame(),
    onMenu: () => showMenu(),
  });
  // Keep verdict + headline pinned above and all 4 CTA buttons pinned below
  // inside a single scrollable body so long comebacks never clip buttons at 720p.
  const cta = modal.querySelector(".cta");
  const head = modal.querySelector("h1");
  if (cta && head) {
    const body = h("div", { class: "sit-summary-body" });
    let node = head.nextSibling;
    while (node && node !== cta) {
      const next = node.nextSibling;
      body.append(node);
      node = next;
    }
    modal.insertBefore(body, cta);
  }
  openOverlay(modal, again, () => showMenu());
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
  ...controls.legacySettings(),
];

function resumeDaily() {
  const saved = savedDailyFor(prefs, dateKey, flow.currentBook());
  return newGame(saved ? { resume: saved } : { fresh: true });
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
  const five = { over: `Daily No. ${dailyNumber(dateKey)}`, title: "Today's five", go: resumeDaily };
  const today = prefs.daily && prefs.daily[dateKey];
  const saved = savedDailyFor(prefs, dateKey, flow.currentBook());
  if (g && !bookChanged) return { ...five, say: `Snap ${Math.min(g.index + 1, g.total)} of ${g.total}${g.snaps.length ? ` · ${passerRating(g.stats).toFixed(1)} rating` : ""}`, act: "Resume", go: () => closeOverlay() };
  if (saved) return { ...five, say: `You're on snap ${saved.index + 1} of ${saved.total}`, act: "Resume" };
  const other = prefs.dailyResume && prefs.dailyResume[dateKey];
  if (g || (today && !today.done && other && other.playbook !== flow.currentBook())) return { ...five, say: "New playbook: this starts a new five.", act: "Start" };
  if (today && !today.done) return { ...five, say: "Start today's five again.", act: "Start" };
  if (today) return { ...five, say: today.grade != null ? `Your grade today: ${today.grade.toFixed(1)}` : "Played today", act: "Play again" };
  const { home, away } = themeFor(previewGame());
  return { ...five, say: `${teamLook(home).city} against ${teamLook(away).city}`, act: "Play" };
}

function showMenu() {
  if (app.game && !isSituation()) warmDaily();
  previewSituation(null);
  const inGame = !!app.game && !app.game.over;
  const small = (text, onclick) => h("button", { type: "button", onclick }, text);
  const extra = (text, onclick) => h("button", { class: "tv-extra", type: "button", onclick }, text);
  const startOver = extra("Start over", () => newGame({ fresh: true }));
  const sound = small("", () => {
    setSound(!audio.enabled);
    sync();
  });
  const book = h(
    "select",
    {
      onchange: () => {
        prefs.playbook = book.value;
        savePrefs();
        if (dailyWarmed) flow.buildDaily(dateKey);
        sync();
        if (!app.state) showPreview();
      },
    },
    PLAYBOOK_ORDER.map((id) => h("option", { value: id, text: PLAYBOOKS[id].displayName, selected: id === flow.currentBook() }))
  );
  const third = tv.lowerThird({
    tag: showTag(),
    lead: tv.leadButton(menuLead()),
    side: { title: "Situations", say: `${SITUATIONS.length} real NFL finishes`, go: () => showSituationPicker() },
    strip: [
      h("label", {}, h("span", { text: "Playbook" }), book),
      startOver,
      inGame && isSituation() ? extra("Today's five", resumeDaily) : null,
      sound,
      small("Settings", () => openSheet("Settings", [...fpSound.settingsRows(settings().map(tv.choice)), h("details", { class: "tv-credits" }, h("summary", { text: "Credits" }), h("ul", {}, CREDITS.map((line) => h("li", { text: line }))))], sync)),
      small("Controls", () => showHelp()),
      h("a", { href: "../" }, "Main game"),
    ],
  });
  // (With no team of his own picked in the main game, the playbook says whose colors he wears.)
  function sync() {
    tv.wear(third, ourLook(inGame ? app.theme : themeFor(previewGame())));
    third.querySelector(".tv-lead").replaceWith(tv.leadButton(menuLead()));
    startOver.hidden = inGame || !savedDailyFor(prefs, dateKey, flow.currentBook());
    sound.textContent = audio.enabled ? "Sound on" : "Sound off";
  }
  sync();
  openOverlay(tv.page(third), () => menuLead().go(), () => inGame && closeOverlay());
}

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
  clearDailyResume(prefs, dateKey);
  savePrefs();
  const again = () => newGame({ fresh: true });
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
      h("div", { class: "cta" }, h("button", { class: "btn primary", type: "button", onclick: again }, "Play it again", kbd("Space")), h("button", { class: "btn", type: "button", onclick: () => showMenu() }, "Menu"), h("a", { class: "btn", href: "../" }, "Main game"))
    ),
    again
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

// The end of the day, dressed as a postgame show around showSummary's words.
function showPostgame() {
  showSummary();
  const g = app.game;
  const el = overlay.firstElementChild;
  if (!g || !el || !el.classList.contains("modal")) return;
  const s = g.stats;
  const grade = gameGrade(g);
  const day = dayCeiling(g.snaps.map((x) => x.grade));
  const head = el.querySelector("h1");
  const paras = [...el.querySelectorAll(":scope > p:not(.marks)")];
  const statLine = paras.pop();
  statLine.remove();
  const list = el.querySelector("ol");
  const cta = el.querySelector(".cta");
  el.querySelector(".marks").remove();
  el.classList.add("fp-final");
  el.dataset.tone = grade === null ? "even" : grade >= 70 ? "good" : grade >= 60 ? "even" : "bad";
  if (app.theme) tv.wear(el, ourLook(app.theme));
  if (grade !== null) clear(head).append(h("span", { class: "fp-final-num", text: grade.toFixed(1) }), h("span", { class: "fp-final-band", text: `${g.kept ? "Replay · " : ""}${bandOf(grade)}` }));
  const meterEl = grade !== null && day.best !== null ? h("div", { class: "fp-final-meter", "aria-hidden": "true", vars: { "--got": `${clamp(grade, 0, 100)}%`, "--best": `${clamp(day.best, 0, 100)}%` } }, h("i"), h("b")) : null;
  const tile = (label, value) => h("div", {}, h("dt", { text: label }), h("dd", { text: String(value) }));
  const book = PLAYBOOKS[g.options.playbook];
  const lead = h(
    "section",
    { class: "fp-final-lead" },
    h("div", { class: "fp-final-tag" }, h("b", { text: "Final" }), h("span", { text: `Daily No. ${dailyNumber(g.options.dateKey || dateKey)}${book ? ` · ${book.displayName}` : ""}` })),
    head,
    meterEl,
    ...paras,
    h("dl", { class: "fp-final-stats" }, tile("Comp", `${s.comp}/${s.att}`), tile("Yards", Math.round(s.yds)), tile("TD", s.td), tile("INT", s.ints), tile("Rating", passerRating(s).toFixed(1)))
  );
  [...list.children].forEach((li, i) => {
    const x = g.snaps[i];
    const r = x.result;
    const kind = r.td ? "Touchdown" : { complete: "Complete", incomplete: "Incomplete", int: "Intercepted", sack: "Sacked", scramble: "Scramble", run: "Run", delay: "Delay" }[r.kind] || r.kind;
    const yds = r.kind === "incomplete" || r.kind === "int" || !Number.isFinite(r.yards) ? "" : ` ${yardsText(r.yards)}`;
    li.className = `g-${mark(x.grade.play)}`;
    clear(li).append(
      h("b", { class: "fp-final-grade", text: figures(playText(x.grade.play)) }),
      h("span", { class: "fp-final-play" }, h("strong", { text: x.called || x.concept }), h("small", { text: `vs ${x.coverage}` })),
      h("span", { class: "fp-final-out" }, h("strong", { text: `${kind}${yds}` }), h("small", { text: x.grade.label || "" }))
    );
  });
  const share = g.kept ? keptText(g) : shareText(g);
  const copy = h("button", { class: "btn", type: "button", text: "Copy result" });
  copy.addEventListener("click", () => {
    if (!navigator.clipboard) return (copy.textContent = "Can't copy here");
    navigator.clipboard.writeText(share).then(() => (copy.textContent = "Copied"), () => (copy.textContent = "Can't copy here"));
  });
  cta.firstElementChild.after(copy);
  clear(el).append(lead, list, cta);
}

function showUnsupported() {
  openOverlay(
    h(
      "div",
      { class: "modal" },
      h("h1", { text: "First person needs WebGL 2" }),
      h("p", { class: "lede", text: "The first-person view draws real 3D, and this browser didn't give it a WebGL 2 context. Current Safari, Chrome, Edge and Firefox all have it; check that hardware acceleration is on." }),
      h("div", { class: "cta" }, h("a", { class: "btn primary", href: "../" }, "Play the main game"))
    )
  );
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
  const go = h("button", { class: "btn primary", type: "button", onclick: () => restorePicture(go) }, inGame ? "Resume" : "Try again");
  const lede = again
    ? "The browser still isn't giving the game its 3D graphics. Wait a moment and try again, or reload the page."
    : `The browser interrupted the 3D graphics, which can happen after switching apps.${inGame ? " Your game is paused where you left it." : ""}`;
  const modal = h(
    "div",
    { class: "modal", role: "alertdialog", "aria-modal": "true", "aria-label": "Graphics interrupted" },
    h("h1", { text: "Graphics interrupted" }),
    h("p", { class: "lede", text: lede }),
    h("div", { class: "cta" }, go, again ? h("button", { class: "btn", type: "button", onclick: () => location.reload() }, "Reload") : null, h("a", { class: "btn", href: "../" }, "Play the main game"))
  );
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
const carryOn = createCarryOn();
const hidden = new Set();
const nearLensMem = new Map();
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

function previewGame() {
  const weather = rollWeather(createRng(`daily:${dateKey}`));
  return createGame("daily", KNOBS, { dateKey, prebuilt: { scenarios: [], weather }, playbook: flow.currentBook() });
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
  const at = sit ? sit.start : { down: 1, togo: 10, los: 35, ballX: CENTER_X };
  const scenario = buildScenario(createRng(7), { down: at.down, togo: at.togo, los: at.los, ballX: at.ballX }, KNOBS, { book: flow.currentBook() });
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
    ydNumEl.textContent = yd.text;
    ydCache.text = yd.text;
  }
  if (ydCache.unit !== yd.unit) {
    ydUnitEl.textContent = yd.unit;
    ydCache.unit = yd.unit;
  }
  if (ydCache.tag !== yd.tag) {
    ydTagEl.textContent = yd.tag;
    ydTagEl.hidden = !yd.tag;
    ydCache.tag = yd.tag;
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
    if (gfx) picture.sideline(cam, { los: ser ? clamp(ser.los, 1, 99) : s.los, togo: ser ? ser.togo : s.togo, down: ser ? ser.down : s.down, ballX: s.ballX, board: app.sideline.board || sitVideoboard(app.game, nextPossessionSub(app.game)) });
    sidelineDrift.frame(cam, app.sideline, dt, now, picture, reduceMotion.matches, ser || s);
    picture.aim(cam);
    const kicked = sitKickFrame(s, now, dt);
    hidden.clear();
    for (const p of s.offense) hidden.add(p.id);
    for (const p of s.defense) hidden.add(p.id);
    const board = app.sideline.board || sitVideoboard(app.game, nextPossessionSub(app.game));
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
    scoreboard.place(picture, clearOf, hudScale);
    return;
  }
  const helmet = view.mode === "helmet";
  viewCtx.eye = helmet ? app.eye : null;
  viewCtx.head = helmet ? app.head : null;
  viewCtx.sacker = helmet ? app.sacker : null;
  cameraOf(view, now / 1000, cam, picture.size.w / picture.size.h);
  if (preview) {
    const half = Math.tan((cam.fov * Math.PI) / 360);
    cam.yaw += Math.atan(2 * previewAim.x * half * (picture.size.w / picture.size.h));
    cam.pitch += Math.atan(2 * previewAim.y * half);
  } else if (!helmet && !panel.hidden) {
    // The replay moves into the part of the picture the breakdown leaves open.
    const half = Math.tan((cam.fov * Math.PI) / 360);
    if (sideRoom.x) cam.yaw -= Math.atan(sideRoom.x * half * (picture.size.w / picture.size.h));
  }
  picture.aim(cam);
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
  // (With the first screen's camera turned down he would see himself, and the pocket's clock around him.)
  if (preview && previewAim.y) hidden.add(s.qb.id);
  if (hideQb) {
    hidden.add(s.qb.id);
    if (cam.y < s.qb.y - 0.25 && s.phase === "presnap") {
      for (const p of s.offense) {
        if (p !== s.qb && p.pos !== "OL" && p.id !== s.carrier && Math.hypot(p.x - cam.x, p.y - cam.y) < 0.95) hidden.add(p.id);
      }
    }
  }
  if (helmet && (s.phase === "air" || s.phase === "yac" || (s.phase === "dead" && (!!app.postPlay || incompletionTailActive(s)) && !isSack(s) && !(s.result && s.result.kind === "scramble")))) {
    for (const p of s.offense) if (p !== s.qb && p.id !== s.carrier && Math.hypot(p.x - cam.x, p.y - cam.y) < 1.3) hidden.add(p.id);
    for (const p of s.defense) if (Math.hypot(p.x - cam.x, p.y - cam.y) < 1.3) hidden.add(p.id);
  }
  const drawState = seriesDeadState(s, ser, replay, deadOverlay);
  const tele = replay && app.replay && app.replay.tele && app.replay.tele.length ? app.replay.tele : null;
  const ringKey = !replay && (s.drop.rpo || s.drop.option) && s.conflictId && (s.phase === "presnap" || (s.phase === "live" && s.ball.state === "held" && !s.qbPulled && s.t <= (s.drop.mesh || 0.7) + 0.15));
  const art = tele || ringKey || gainMark ? { ...(tele ? { tele } : {}), ...(ringKey ? { keyDefender: s.conflictId } : {}), ...(gainMark ? { gainMark } : {}) } : undefined;
  const wasCut = app.cut;
  if (wasCut || s.phase !== "live") nearLensMem.clear();
  const nearShifts = !replay && helmet && !picture.isNew && underCenter && s.phase === "live" && !s.qbRunner && !s.scramble ? clearNearLens(drawState, cam, nearLensMem, ahead, dt) : null;
  let out;
  try {
    out = picture.draw({ state: drawState, theme: app.theme, now: now / 1000, lead: ahead, huddle, replay, tape, cut: wasCut, eyes: helmet ? s.qb.id : undefined, eyesUp: view.over, steadyEye: true, windup: !replay && holdThrow && !holdThrow.fired ? { id: holdThrow.id, lob: !!holdThrow.lob } : undefined, hide: hidden.size ? hidden : undefined, lines: showLines(), ballScale: flightScale(s, ahead), art, coach: preview && !!previewAim.y, outcome: replay && gfx && app.state ? app.state.result : undefined, board: preview ? null : scoreboard.board() });
  } finally {
    restoreNearLens(nearShifts);
  }
  if (!preview && app.state && playersReady()) firstFrameState = app.state;
  app.cut = false;
  const me = out.players.get(s.qb.id);
  const sk = !replay && s.phase === "dead" && s.result && s.result.kind === "sack" && s.result.by ? out.players.get(s.result.by) : null;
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
  placeMarks(labels ? s : null, out.players);
  // An SVG element has no `hidden` property, so the facemask goes by class.
  helmetEl.classList.toggle("off", !helmet || !helmetOn());
}

// Labels over the picture: floating clickable receiver target chips inside
// the clear vision cone during live play, throw-type pill in flight, Mike at
// the line, and Teach Tape telestration markers.
const markPool = [];
const targetEls = new Map();
const CHIP_LIFT_PX = 22;
// How far over its point a chip's middle is drawn (its margins in fp.css): what a press or the pointer is near.
const CHIP_UP_PX = { helmet: 25, sky: 20 };
// Under thumbs: chips big enough to hit, further apart, and none out of reach
// (the men he can't see are at the edge they are past).
const THUMB_UP_PX = { helmet: 30, sky: 22 };
const THUMB_CHIP = { gap: 54, edge: 32, over: 56 };
// Where each man's chip is, and has been for the last third of a second, while
// this play is seen from this camera on a screen this size.
const chips = { of: null, mode: "", w: 0, h: 0, at: 0, places: new Map(), trail: [] };
function chipsFor(s, w, h) {
  if (chips.of !== s || chips.mode !== view.mode || chips.w !== w || chips.h !== h) {
    Object.assign(chips, { of: s, mode: view.mode, w, h, at: clock.now(), trail: [] });
    chips.places.clear();
  }
  return chips;
}
const chipUp = () => (app.touch ? THUMB_UP_PX : CHIP_UP_PX)[view.mode === "sky" ? "sky" : "helmet"];
function placeMarks(s, players) {
  let n = 0;
  app.visibleTargets = [];
  const blockers = [];
  if (s && !app.replay && !app.loopReplay && view.mode === "helmet" && canPass(s)) {
    for (const p of [...s.defense, ...s.offense]) {
      if (p === s.qb || eligible(s, p)) continue;
      const at = players.get(p.id);
      if (!at) continue;
      const hd = picture.screen(at.head[0], at.head[1], at.head[2] - 0.35);
      if (hd && hd.depth < 14) blockers.push(hd);
    }
  }
  const occluded = (pt) => blockers.some((b) => b.depth < pt.depth - 1.2 && Math.abs(b.x - pt.x) < 34 && Math.abs(b.y - pt.y) < 52);
  const w = stage.clientWidth || 1280;
  const hStage = stage.clientHeight || 720;
  const maxX = Math.max(28, w - 28);
  const maxY = Math.max(64, hStage - 76);
  const items = [];
  const targets = [];
  const cues = [];
  const pushItem = (cls, text, color, x, y) => items.push({ cls, text, color, x, y });
  const put = (id, cls, text, color, checkOccluded = false) => {
    const at = players.get(id);
    const pt = at && picture.screen(at.head[0], at.head[1], at.head[2] + 0.28);
    if (!pt) return;
    const fullCls = checkOccluded && occluded(pt) ? `${cls} far` : cls;
    pushItem(fullCls, text, color, clamp(pt.x, 28, maxX), clamp(pt.y, 56, maxY));
  };
  if (s && app.replay && app.replay.tele && app.replay.tele.length) {
    const teleMinX = 64;
    const teleMaxX = Math.max(teleMinX, w - 64);
    for (const m of app.replay.tele) {
      if (!m || !m.label) continue;
      const pt = picture.screen(m.x, m.y, m.label === "ball" ? 0.55 : 2.15);
      if (!pt) continue;
      pushItem("fp-mark tele", m.label, m.color || "#ffffff", clamp(pt.x, teleMinX, teleMaxX), clamp(pt.y, 56, maxY));
    }
    separateMarks(items, { minY: 56, maxY, gapX: 72, gapY: 24 });
  } else if (s && !app.replay && !app.loopReplay) {
    const sky = view.mode === "sky";
    if (s.phase === "presnap" && !app.huddle) {
      const showKey = (s.drop.rpo || s.drop.option) && s.conflictId;
      if (s.mikeId) put(s.mikeId, "fp-mark mike", showKey && s.conflictId === s.mikeId ? "MIKE · READ" : "MIKE");
      if (showKey && s.conflictId !== s.mikeId) put(s.conflictId, "fp-mark key", "READ");
    }
    if (s.phase === "live" && s.conflictId && s.ball.state === "held") put(s.conflictId, "fp-mark key", "READ");
    if (canPass(s)) {
      const focusId = app.aimId;
      const minTargetX = Math.min(20, w * 0.5);
      const maxTargetX = Math.max(minTargetX, w - minTargetX);
      const minTargetY = Math.ceil(clearOf.top + (sky ? 40 : 50));
      const maxTargetY = Math.max(minTargetY + 20, hStage - Math.max(64, Math.ceil(clearOf.bottom + 14)));
      const box = app.touch
        ? { left: clearOf.left + THUMB_CHIP.edge, right: w - clearOf.right - THUMB_CHIP.edge, top: clearOf.top + THUMB_CHIP.over, bottom: hStage - Math.max(76, clearOf.bottom + 12) }
        : null;
      const rack = box && chipsFor(s, w, hStage);
      const pushTarget = (p, readTag, color) => {
        const at = players.get(p.id);
        const head = at && picture.screen(at.head[0], at.head[1], at.head[2] + 0.52);
        // Half a yard over the helmet of a man beside him is most of the way up the picture: held near the helmet.
        const crown = head && !sky && picture.screen(at.head[0], at.head[1], at.head[2] + 0.04);
        if (crown) head.y = Math.max(head.y, crown.y - CHIP_LIFT_PX);
        const was = box && rack.places.get(p.id);
        const side = box && at && !sky ? sideOfEdge(was ? was.side : 0, head, angleDiff(cam.yaw, Math.atan2(at.head[1] - cam.y, at.head[0] - cam.x)), box) : 0;
        const pt = sky ? skyMark(head, w, hStage) : head;
        if (!side && (!pt || (!sky && !box && !inVisionCone(cam.yaw, cam.x, cam.y, at.head[0], at.head[1], pt, w, hStage)))) {
          // Past the edge of the picture: a small mark on that side, the same for every one of his men.
          if (at && !sky && !box) cues.push({ side: angleDiff(cam.yaw, Math.atan2(at.head[1] - cam.y, at.head[0] - cam.x)) > 0 ? -1 : 1, text: readTag ? `${readTag} ${p.label}` : String(p.label), color, x: 0, y: 0 });
          return;
        }
        const holding = !!(holdThrow && holdThrow.id === p.id && !holdThrow.fired);
        const seen = side ? ` edge ${side < 0 ? "left" : "right"}` : occluded(pt) ? " far" : "";
        const cls = `fp-mark fp-target${sky ? " sky" : ""}${p.id === focusId ? " on" : ""}${seen}${holding ? (holdThrow.lob ? " holding lob" : " holding") : ""}${s.tucked && !holding ? " tucked" : ""}`;
        let body = null;
        if (!side && !sky && at) {
          const bodyTop = picture.screen(at.head[0], at.head[1], at.head[2] + 0.08);
          const bodyBot = picture.screen(at.head[0], at.head[1], Math.max(0.35, at.head[2] - 1.35));
          if (bodyTop && bodyBot && bodyBot.y > bodyTop.y) {
            const bodyH = bodyBot.y - bodyTop.y;
            body = { x: (bodyTop.x + bodyBot.x) * 0.5, top: bodyTop.y - 12, bottom: bodyBot.y + 12, halfW: clamp(bodyH * 0.34, 22, 54) };
          }
        }
        const mark = { id: p.id, label: p.label, readTag, color, cls, side, rx: 0, ry: 0, x: 0, y: 0, body };
        if (!side) {
          mark.x = mark.rx = box ? clamp(pt.x, box.left, box.right) : clamp(pt.x, minTargetX, maxTargetX);
          mark.y = mark.ry = box ? clamp(pt.y, box.top, box.bottom) : clamp(pt.y, minTargetY, maxTargetY);
        }
        targets.push(mark);
      };
      const seenIds = new Set();
      for (const r of s.reads) {
        const p = s.byId[r.id];
        if (p && eligible(s, p)) {
          seenIds.add(p.id);
          pushTarget(p, String(r.n), readColor(r.n));
        }
      }
      const back = checkdownBack(s);
      if (back && !seenIds.has(back.id) && eligible(s, back)) {
        seenIds.add(back.id);
        pushTarget(back, "C", "#6b7890");
      }
      for (const p of s.offense) {
        if (!seenIds.has(p.id) && eligible(s, p)) {
          seenIds.add(p.id);
          pushTarget(p, "", "#7d93b2");
        }
      }
      if (box) {
        // Level with a man far downfield, whose helmet is about as high as his own eyes.
        const far = picture.screen(cam.x + Math.cos(cam.yaw) * 30, cam.y + Math.sin(cam.yaw) * 30, cam.z);
        const level = (far ? far.y : hStage / 2) - CHIP_LIFT_PX;
        const at = clock.now();
        placeChips(rack.places, targets, box, THUMB_CHIP.gap, level, Math.max(0, at - rack.at) / 1000);
        rack.at = at;
        rack.trail.push({ at, marks: targets.map((t) => ({ id: t.id, x: t.x, y: t.y - chipUp() })) });
        while (rack.trail.length > 1 && rack.trail[1].at < at - 400) rack.trail.shift();
      } else separateMarks(targets, sky ? { minY: minTargetY, maxY: maxTargetY, gapX: 32, gapY: 32 } : { minY: minTargetY, maxY: maxTargetY, gapX: 44, gapY: 42 });
    }
    if (app.throwPill && clock.now() < app.throwPill.until && (s.phase === "air" || s.phase === "live")) {
      put(app.throwPill.id, `fp-mark fp-pill ${app.throwPill.kind}`, app.throwPill.text, "#f5b83c");
    }
    separateMarks(items, { minY: 56, maxY, gapX: 28, gapY: 28 });
    if (cues.length) {
      const far = picture.screen(cam.x + Math.cos(cam.yaw) * 30, cam.y + Math.sin(cam.yaw) * 30, cam.z);
      const room = { left: 0, right: w, top: clearOf.top + 24, bottom: Math.max(clearOf.top + 60, hStage - Math.max(90, clearOf.bottom + 24)) };
      for (const side of [-1, 1]) {
        for (const c of edgeColumn(cues.filter((q) => q.side === side), side, room, (far ? far.y : hStage / 2) - 40, 28)) {
          pushItem(`fp-mark fp-cue ${side < 0 ? "left" : "right"}${s.tucked ? " tucked" : ""}`, c.text, c.color, c.x, c.y);
        }
      }
    }
    const lob = holdThrow && holdThrow.lob && targets.find((t) => t.id === holdThrow.id);
    if (lob) pushItem("fp-mark fp-pill lob", "Let go to lob", "#f5b83c", clamp(lob.x, 56, w - 56), Math.max(62, lob.y - THUMB_CHIP.over));
  }
  for (const item of items) {
    let el = markPool[n];
    if (!el) {
      el = markPool[n] = h("span");
      marksEl.append(el);
    }
    n++;
    if (el.className !== item.cls) el.className = item.cls;
    if (el.textContent !== item.text) el.textContent = item.text;
    el.style.setProperty("--c", item.color || "");
    el.style.transform = `translate(${item.x.toFixed(1)}px, ${item.y.toFixed(1)}px)`;
    el.hidden = false;
  }
  for (let i = n; i < markPool.length; i++) markPool[i].hidden = true;

  const activeIds = new Set();
  for (const t of targets) {
    activeIds.add(t.id);
    let el = targetEls.get(t.id);
    if (!el) {
      el = h("button", { type: "button", class: "fp-mark fp-target" }, h("span", { class: "fp-tgt-lbl" }), h("i", { class: "fp-tgt-num" }));
      el.dataset.targetId = t.id;
      marksEl.append(el);
      targetEls.set(t.id, el);
    }
    if (el.dataset.targetId !== t.id) el.dataset.targetId = t.id;
    el.setAttribute("aria-label", `Throw to ${t.label} (click bullet, hold lob)`);
    if (el.className !== t.cls) el.className = t.cls;
    const lblEl = el.firstChild;
    const numEl = el.lastChild;
    if (lblEl.textContent !== t.label) lblEl.textContent = t.label;
    if (numEl.textContent !== t.readTag) numEl.textContent = t.readTag;
    numEl.hidden = !t.readTag;
    el.style.setProperty("--c", t.color || "");
    el.style.transform = `translate(${t.x.toFixed(1)}px, ${t.y.toFixed(1)}px)`;
    el.hidden = false;
    app.visibleTargets.push({ id: t.id, label: t.label, x: t.x, y: t.y - chipUp(), el, body: t.body });
  }
  for (const [id, el] of targetEls) {
    if (!activeIds.has(id)) el.hidden = true;
  }
}

// The sound follows the game: held while a menu is over a game in progress,
// and drawn in while the scramble choice runs in slow motion.
const heard = { paused: false, focus: 0 };
function syncAudio() {
  const g = app.game;
  const paused = (!overlay.hidden || !!lostLayer) && !!app.state && !!g && !g.over && !(g.sitGame && g.sitGame.over) && overlayName !== "loading";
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
  app, view, flow, events, overlay,
  covered: () => !overlay.hidden || pendingCloseOverlay || !!lostLayer || app.paused,
  menuOpen: () => !overlay.hidden,
  loadingScreen: () => !overlay.hidden && (overlayName === "loading" || overlayName === "slow"),
  lobArmed: () => !!(holdThrow && holdThrow.lob && !holdThrow.fired),
  setSound: (on) => setSound(on),
  grade: (g) => gameGrade(g),
  atEnd: () => !overlay.hidden && !!overlay.querySelector(".fp-final, .sit-summary"),
});
new MutationObserver(syncAudio).observe(overlay, { attributes: true, attributeFilter: ["hidden"], childList: true });

// The first-time guide watches play and never touches it.
const guide = createGuide({
  app,
  view,
  flow,
  stage,
  overlay,
  params,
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
});
controls.attachGuide(guide);
// Until the menus offer it themselves: the guide again, from the controls sheet.
function replayGuideButton() {
  if (controls.ownSettings || bench || guide.available === false) return null;
  return h("button", {
    class: "btn fp-guide-replay",
    type: "button",
    text: guide.status === "done" || guide.status === "skipped" ? "Replay tutorial" : "Start tutorial",
    onclick: () => {
      guide.replay();
      if (closeSheet) closeSheet();
      menuLead().go();
    },
  });
}

// Once each, the first time he is at the line.
function firstHints(s) {
  if (guide.owns) return;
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
    showBark("Mouse to look, WASD to move. Click a receiver to throw, hold to lob. Press ? for keys.", 6000);
  }
}

// Frame stamps' wobble is evened out before anything moves by them.
const frameClock = createFrameClock();
let paceOwed = 0;
// `paint` false advances the game without drawing (scripted runs).
function frame(now, paint = true) {
  if (!clock.manual) queued = requestAnimationFrame(frame);
  // Time only runs forward. A frame stamped before the last one (the first
  // frame's stamp can be earlier than the page's own clock) is a frame of no
  // time; a negative gap would hold the snap still until it was paid back.
  const gap = Math.max(0, now - last);
  last += gap;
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
  if (!document.hidden && !app.paused && !pendingCloseOverlay && governor.tick(gap, inPlay)) applyScale();
  if (bench && !bench.done) autopilot(dtReal);
  let s = app.state;
  if (lostLayer) app.paused = true;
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
      if (tickPocket(app.pocket, dtReal) || (app.pocket.mode === "choose" && s.phase !== "live")) {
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
      if (was === "presnap" && s.phase === "live") {
        flow.pumpEvents();
        clearBark();
        closeDrawer();
        closeMenu();
        lookAtSnap(s);
      }
      if (was === "air" && (s.phase === "yac" || (s.phase === "dead" && s.result && (s.result.kind === "complete" || s.result.kind === "int")))) {
        if (audio.enabled) audio.sfx("catch");
      }
      if (s.phase !== "presnap") playCard.close();
      if (s.phase === "dead") {
        app.deadAt = now;
        deadPhaseAt = now;
        if (app.postPlay && app.postPlay.state === s) {
          // Hold the live helmet view through the tackle, OOB step, TD, or incomplete drop.
        } else if (!app.lastEntry && !app.sitSnap && !app.sideline && !app.runFilm && !(s && s.incompleteTail) && postPlayTiming(s).replay > 0) {
          const timing = postPlayTiming(s);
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
    const feet = s.phase === "live" ? Object.values(pocketMoves(s)).join() + canPass(s) : "";
    if (feet !== app.feetShown) {
      app.feetShown = feet;
      refreshAll();
    }
    hudTimer += dtReal;
    if (hudTimer > 0.05) {
      hudTimer = 0;
      tickHud();
    }
  }
  s = app.state;
  if (!s) syncYardage(null);
  if (!s && app.preview && picture && paint && previewDirty && (clock.manual || playersReady())) {
    previewDirty = false;
    viewCtx.qbX = app.preview.qb.x;
    viewCtx.qbY = app.preview.qb.y;
    viewCtx.mouseLook = false;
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
  if (s && picture) {
    // Seconds since the last simulation step, as the main game passes it:
    // the world draws the players and the ball that far on, and so does his eye.
    const activeTape = app.replay ? flow.tape : flow.loopTape;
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
    viewCtx.under = slab ? clearOf.bottom / Math.max(1, picture.size.h) : 0;
    const pp = app.postPlay;
    if (pp && pp.blocked === undefined && view.mode === "helmet") pp.blocked = !reduceMotion.matches && carrierBlocked(s, view);
    viewCtx.lift = isReplaying ? 0 : pp && pp.blocked ? 0.6 : 0;
    if (!app.sitSnap && !app.sideline) updateView(view, ds, viewCtx, held ? 0 : dtReal);
    carryOn.frame(s, app, view.mode === "sky" && !app.sitSnap && !app.sideline, glidesIn(view));
    const yd = currentYardage(s, ds, isReplaying, activeTape);
    syncYardage(slab ? null : yd || (!isReplaying && overlay.hidden && incompletionTailActive(s) ? INCOMPLETE_TAG : null));
    if (pendingCloseOverlay && revealWait > 0) {
      revealWait--;
    } else if (paint && (clock.manual || playersReady()) && (!app.paused || previewDirty || pendingCloseOverlay)) {
      previewDirty = false;
      app.cut = carryOn.cut(app.cut);
      const on = carryOn.holds(s);
      draw(on ? s : ds, now, { ahead, huddle: k < 1, replay: isReplaying && !on, tape: on ? null : activeTape, dt: held ? 0 : dtReal, gainMark: yd ? yd.mark : null });
      if (pendingCloseOverlay) {
        if (ui.dirty) flushUI();
        if (stageReady()) closeOverlay();
      }
    }
    if (k < 1) restorePlayers(s);
    if (flow.loopTape) syncAll22Scrubber();
  }
  guide.tick(dtReal);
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
}

if (params.has("debug")) {
  window.qbFp = {
    app,
    flow,
    sitCtrl,
    sitUiCtrl,
    audio,
    view,
    picture,
    governor,
    meter,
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

async function ensurePicture(loadingText = "Setting the field…") {
  if (pictureReady) return true;
  if (pictureFailed) return false;
  if (pictureTimer) {
    clearTimeout(pictureTimer);
    pictureTimer = 0;
  }
  showLoading(loadingText);
  await paintFrame();
  return initPicture({ preview: false });
}

const sitParam = params.get("situation");
if (sitParam) {
  showLoading("Setting the field…");
  paintFrame().then(() => {
    if (!initPicture({ preview: false })) return;
    if (!startSituationGame(sitParam)) {
      showPreview();
      showMenu();
    }
  });
} else if (bench || params.has("autostart")) {
  warmDaily();
  showLoading("Setting the field…");
  paintFrame().then(() => {
    if (!initPicture({ preview: false })) return;
    newGame();
  });
} else {
  warmDaily();
  showMenu();
  requestAnimationFrame(() => {
    pictureTimer = setTimeout(() => {
      pictureTimer = 0;
      initPicture({ preview: true });
    }, 60);
  });
}
