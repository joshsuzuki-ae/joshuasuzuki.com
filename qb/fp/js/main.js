// QB1 from the quarterback's eyes. The same Daily, engine, game flow, call
// language, voices and 3D world as the main game (../../js), seen from
// inside the helmet, with the depth first person adds turned on in the
// engine: pointing the Mike and sliding the protection, the scramble, the
// full call. This file is what is first person's own: its inputs, its HUD
// and its frame loop.
import { DT, command } from "../../js/sim/engine.js";
import { killWord, codeFor } from "../../js/sim/audible-codes.js";
import { KNOBS } from "../../js/sim/knobs.js";
import { cos, sin } from "../../js/sim/math.js";
import { createGame, startSnap, buildScenario, todayKey, dailyNumber, gameGrade, rollWeather } from "../../js/sim/game.js";
import { createRng } from "../../js/sim/rng.js";
import { CENTER_X, downLabel } from "../../js/sim/field.js";
import { CONCEPTS, fitPlayName } from "../../js/sim/offense.js";
import { passerRating, bandOf, playText, dayCeiling } from "../../js/sim/grading.js";
import { PLAYBOOKS, PLAYBOOK_ORDER } from "../../js/sim/playbooks.js";
import { resolveTheme } from "../../js/render/teams.js";
import { readColor } from "../../js/render/read-colors.js";
import { scoreBugTeams, quarterText } from "../../js/ui/broadcast.js";
import { situationLine, weatherLabel, situationCard, callCard, progressionCard, resultCard } from "../../js/ui/panels.js";
import { h, kbd, clear } from "../../js/ui/dom.js";
import { createOracle } from "../../js/app/oracle-client.js";
import { createAudio } from "../../js/ui/audio.js";
import { createGameEvents } from "../../js/app/game-events.js";
import { wireSound } from "../../js/app/sound-wiring.js";
import { createSnapFlow, mark, checkdownBack, snapArmed } from "../../js/app/snap-flow.js";
import { MAX_FG_DIST, SPIKE_SET_TIME, fieldGoal, clockText, spotText } from "../../js/sim/series.js";
import { createSituationsController } from "../../js/app/situations-flow.js";
import { situationScorebug, updateSituationClockHud, situationSideCard, situationClockTools, situationPickerModal, situationSummaryModal } from "../../js/ui/situations-ui.js";
import { shippedFirstSnap, hasShippedDay } from "../../js/app/first-snaps.js";
import { createTendencies } from "../../js/app/tendencies.js";
import { lineProgress } from "../../js/app/call-flow.js";
import { BRAND } from "../../js/brand.js";
import { createPicture, LEVELS, CREDITS } from "./picture.js";
import { createView, updateView, cameraOf, sideOf, aimedReceiver, eligible, huddleSpot, watchingSnap, snapDuration, SNAP_TIME, separateMarks, createStateOverlay, seriesDeadState, replayViewState, clearNearLens, restoreNearLens, clamp, LOOK_LIMIT, TALL, FAKE_TURN, isSack, sidelineCamera, sitSnapCamera } from "./view.js";
import { nextMike, aimedMike, protectionCalls, protectionLine } from "./line.js";
import { createPocket, openChoice, closeChoice, decidedAt, tickPocket, pocketMoves } from "./pocket.js";
import { createPlayCard, playDiagram, renderPlayCard } from "./play-card.js";
import { createMeter, createGovernor } from "./perf.js";
import { createEyesWatch, watchEyes, eyesLine } from "./eyes.js";
import { SNAP_OPTIONS, linesShown } from "./options.js";
import { loadVerdicts, startAtOnce, firstSnapFor, keyIsHere, snapIsKept } from "./first-key.js";
import { savedDailyFor, saveDailyResume, clearDailyResume, applyDailyResume } from "./resume.js";

const $ = (sel) => document.querySelector(sel);
const params = new URLSearchParams(location.search);
const stage = $("[data-stage]");
const canvas = $("[data-canvas]");
const panel = $("[data-panel]");
const strip = $("[data-strip]");
const actions = $("[data-actions]");
const keyline = $("[data-keyline]");
const overlay = $("[data-overlay]");
const hudTl = $("[data-hud-tl]");
const hudTr = $("[data-hud-tr]");
const hudCenter = $("[data-hud-center]");
const bark = $("[data-bark]");
const reticle = $("[data-reticle]");
const focusChip = $("[data-focus]");
const radio = $("[data-radio]");
const radioText = $("[data-radio-text]");
const radioMeta = $("[data-radio-meta]");
const lowerThird = $("[data-lower]");
const tapeCaption = $("[data-tape]");
const rhythm = $("[data-rhythm]");
const rhythmTrack = $("[data-rhythm-track]");
const rhythmNow = $("[data-rhythm-now]");
const dots = $("[data-dots]");
const perfEl = $("[data-perf]");
const marksEl = $("[data-marks]");
const helmetEl = $("[data-helmet]");
const lineChip = $("[data-line]");
const sitBoard = $("[data-sit-board]");
const playEl = $("[data-play]");
const choiceEl = $("[data-choice]");
const edges = { left: $("[data-edge-left]"), right: $("[data-edge-right]"), back: $("[data-edge-back]") };
const camBtn = $("[data-cam]");
const linesBtn = $("[data-lines]");
const bottomEl = $(".fp-bottom");
let previewDirty = true;

function syncBottomClearance() {
  if (!bottomEl) return;
  const h = Math.ceil(bottomEl.getBoundingClientRect().height);
  if (h > 0) stage.style.setProperty("--fp-bot", `${h}px`);
}
if (bottomEl && typeof ResizeObserver === "function") new ResizeObserver(syncBottomClearance).observe(bottomEl);

document.title = `${BRAND.name}: first person`;
$("[data-brand-name]").textContent = BRAND.wordmark;
$("[data-brand-mark]").textContent = BRAND.mark;
$("[data-brand-link]").setAttribute("aria-label", `${BRAND.name}: back to the main game`);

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

const audio = createAudio();
// One whistle gate for every path (sound-wiring EV.WHISTLE + Situations clock
// events) so a live play ending in a defensive timeout never fires two whistles.
let lastWhistleAt = -1000;
const rawSfx = audio.sfx.bind(audio);
audio.sfx = (name, opts) => {
  if (name === "whistle" || name === "whistleShort") {
    const t = clock.now() + ((opts && opts.delay) || 0) * 1000;
    if (Math.abs(t - lastWhistleAt) < 120) return;
    lastWhistleAt = t;
  }
  return rawSfx(name, opts);
};
audio.whistle = () => audio.sfx("whistle");
const events = createGameEvents();
wireSound(events, audio);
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
  look: { yaw: 0, pitch: 0 },
  held: { left: false, right: false, up: false, down: false },
  mouse: { nx: 0, ny: 0 },
  aimId: null,
  aimMikeId: null,
  pocket: createPocket(),
  eyesWatch: createEyesWatch(),
  menu: null,
  // Where the world drew the QB's eyes last frame, and the way his head faced.
  eye: null,
  head: null,
  sacker: null,
  qbHidden: false,
  eyeOff: null,
  cut: true,
};

let schemeOverride = params.get("scheme");
const scheme = () => ((schemeOverride || prefs.scheme) === "mouse" ? "mouse" : "keys");
// A snap keeps the scheme it started with: with the mouse the player moves
// his eyes (the engine's playerEyes option), with the keys the engine does.
const mouseScheme = () => (app.state ? !!app.state.setup.playerEyes : scheme() === "mouse");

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
// ?fake=turn: on under-center play action, turn the helmet to the back at the
// fake and back downfield (FAKE_TURN in view.js). Without it, eyes stay downfield.
FAKE_TURN.on = params.get("fake") === "turn";
const meter = createMeter();
// A software renderer (no GPU) starts at the lowest level; a real one at the top.
const governor = createGovernor({ start: fixedLevel ?? 0, enabled: quality() === "auto" && fixedLevel === null, levels: LEVELS.length });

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
  applyScale();
}

// ---------------------------------------------------------------- the game flow

// The depth first person turns on in the shared engine (options.js).
const snapOptions = { ...SNAP_OPTIONS, playerEyes: scheme() === "mouse" };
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
  onSnapCompleted: (e) => sitCtrl && sitCtrl.onSnapCompleted(e),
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
    loading: (text) => showLoading(text),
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
      stage.classList.toggle("is-situation", false);
      if (!game.options.snapOptions || (game.keyed && game.keyed[game.index])) closeOverlay();
      buildDots();
    },
    summary: () => (isSituation() ? showSituationSummary() : showSummary()),
    snapStarting() {
      hudCenter.hidden = true;
      lowerThird.hidden = true;
      tapeCaption.hidden = true;
      clearBark();
      pendingSackHud = null;
      shownSackHold = false;
      app.deadAt = null;
      app.aimId = null;
      app.aimMikeId = null;
      app.pocket = createPocket();
      app.eyesWatch = createEyesWatch();
      playCard.close();
      playKey = "";
      syncPlayCard();
      app.eye = app.head = app.sacker = null;
      app.qbHidden = false;
      app.eyeOff = null;
      prevLineK = 1;
      viewCtx.eye = viewCtx.head = viewCtx.sacker = null;
      app.sitSnap = null;
      app.sideline = null;
      stage.classList.remove("sideline");
      if (sitBoard) sitBoard.hidden = true;
      app.cut = true;
      app.look.yaw = 0;
      app.look.pitch = 0;
      view.mode = "helmet";
      view.snapped = true;
      syncCamButton();
    },
    snapStarted() {},
    bark: (text) => {
      if (!isSackHold()) showBark(text);
    },
    banner: (text, tone) => {
      if (isSackHold()) deferSackHud().banner = { text, tone };
      else showBanner(text, tone);
    },
    shake(amount) {
      if (!reduceMotion.matches) view.shake = amount;
    },
    cheer() {},
    lowerThird: (entry) => {
      if (isSackHold()) {
        rhythm.hidden = true;
        deferSackHud().lowerThird = entry;
      } else showLowerThird(entry);
    },
    dots: () => buildDots(),
    replayStarted() {
      hudCenter.hidden = true;
      lowerThird.hidden = true;
      pendingSackHud = null;
      shownSackHold = false;
      app.cut = true;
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
const SACK_HUD_MIN = 0.65;
const SACK_HUD_MAX = 0.85;
const SACK_TURF_Z = 0.45;
let pendingSackHud = null;
let shownSackHold = false;

function isSackHold(s = app.state, now = clock.at) {
  if (!isSack(s) || app.replay || app.sitSnap || app.sideline) return false;
  if (app.deadAt === null) return true;
  const deadFor = (now - app.deadAt) / 1000;
  if (deadFor < SACK_HUD_MIN) return true;
  return deadFor < SACK_HUD_MAX && !!app.eye && app.eye[2] > SACK_TURF_Z;
}

function deferSackHud() {
  if (!pendingSackHud) pendingSackHud = { banner: null, lowerThird: null, bark: null };
  return pendingSackHud;
}

function releaseSackHud() {
  const held = pendingSackHud;
  pendingSackHud = null;
  if (!held) return;
  if (held.banner) showBanner(held.banner.text, held.banner.tone, held.banner.opts);
  if (held.lowerThird) showLowerThird(held.lowerThird);
  if (held.bark) showBark(held.bark);
}

function sitWhistle(kind = "whistle") {
  if (!audio.enabled) return;
  audio.sfx(kind);
}

function sitOffenseHome() {
  return !(app.game && app.game.road);
}

function clearSitBanner() {
  hudCenter.hidden = true;
  cancel(app.bannerTimer);
}

function sitVideoboard(game, sub) {
  const ser = game && game.sitGame ? game.sitGame.series : null;
  if (!ser || !game.situation) return null;
  const homeScore = game.road ? ser.them : ser.us;
  const awayScore = game.road ? ser.us : ser.them;
  return {
    top: `Q${ser.quarter} · ${clockText(ser.clock)}`,
    main: `${homeScore} – ${awayScore}`,
    sub: String(sub || "").toUpperCase(),
  };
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
  pendingSackHud = null;
  shownSackHold = false;
  lowerThird.hidden = true;
  radio.hidden = true;
  lineChip.hidden = true;
  playCard.close();
  app.sitSnap = null;
  app.sideline = { kind, tag, lines, board };
  stage.classList.add("sideline");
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
      if (isSackHold()) deferSackHud().bark = text;
      else showBark(text);
      if (!audio.enabled || !text) return;
      if (/^Timeout called|^Defense calls timeout/i.test(text)) sitWhistle("whistle");
    },
    banner: (text, tone) => {
      if (suppressSitBannerAudio) return;
      const opts = { belowBoard: text === "Delay of game" };
      if (isSackHold()) deferSackHud().banner = { text, tone, opts };
      else showBanner(text, tone, opts);
      if (text === "Delay of game") radio.hidden = true;
      if (!audio.enabled) return;
      if (/Warning/i.test(text)) sitWhistle("whistle");
      else if (/Delay/i.test(text)) {
        sitWhistle("whistle");
        audio.react("penaltyOffense", { offenseHome: sitOffenseHome() });
      }
    },
    lowerThird: (entry) => {
      if (isSackHold()) {
        rhythm.hidden = true;
        deferSackHud().lowerThird = entry;
      } else showLowerThird(entry);
    },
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
  pendingSackHud = null;
  shownSackHold = false;
  clearSitBanner();
  lowerThird.hidden = true;
  radio.hidden = true;
  lineChip.hidden = true;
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
  if (!ss.hut && ss.t >= 0.08) {
    ss.hut = true;
    if (audio.enabled) audio.qb.hut({ first: true });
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
      audio.sfx("hit");
      audio.react(sp.good ? "bigPlay" : "incomplete", { offenseHome: sitOffenseHome() });
    }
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
      audio.sfx("hit");
      if (g && !g.over) audio.react("complete", { offenseHome: sitOffenseHome() });
    }
    if (g && g.recap) {
      const opp = g.recap.opponentDrive ? g.recap.opponentDrive.note : "";
      const prev = g.recap.prevOver ? g.recap.prevOver.note : "Punted away.";
      const scored = g.recap.opponentDrive && g.recap.opponentDrive.points > 0;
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
      audio.sfx("hit");
      audio.react(patGood ? "bigPlay" : "incomplete", { offenseHome: sitOffenseHome() });
    }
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
      audio.sfx("hit");
      audio.sfx("bounce", { delay: 0.25 });
      audio.react(step.kind === "onsideRecovered" ? "td" : "int", { offenseHome: sitOffenseHome() });
    } else if (prevKind === "td" || prevKind === "fg") {
      audio.sfx("hit");
      audio.react(step.opponentDrive && step.opponentDrive.points > 0 ? "sack" : "complete", { offenseHome: sitOffenseHome() });
    } else {
      audio.react(step.opponentDrive && step.opponentDrive.points > 0 ? "sack" : "complete", { offenseHome: sitOffenseHome() });
    }
  }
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
  firstFrameState = null;
  hudState = null;
  if (!pictureReady && !initPicture({ preview: false })) return false;
  pendingResume = null;
  snapOptions.playerEyes = scheme() === "mouse";
  return sitCtrl.start(situationOrId, { snapOptions: { ...snapOptions } });
}

function showLoading(text) {
  openOverlay(h("div", { class: "modal" }, h("div", { class: "loading" }, h("span", { class: "spinner" }), text)));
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
  firstFrameState = null;
  hudState = null;
  warmDaily();
  if (!pictureReady && !(await ensurePicture("Setting the field…"))) return;
  snapOptions.playerEyes = scheme() === "mouse";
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
  snapOptions.playerEyes = scheme() === "mouse";
  if (isSituation()) return sitCtrl.nextSnap();
  flow.nextSnap();
}

function buildDots() {
  clear(dots);
  const g = app.game;
  if (!g) return;
  const finite = Number.isFinite(g.total);
  dots.hidden = !finite;
  const shown = g.snaps.length;
  const cur = g.index;
  if (finite) {
    for (let i = 0; i < g.total; i++) {
      const sn = i < shown ? g.snaps[i] : null;
      dots.append(h("span", { class: sn ? `g-${mark(sn.grade.play)}` : i === cur ? "current" : "" }));
    }
  }
  $("[data-rating]").hidden = !finite || !shown;
  $("[data-rating-val]").textContent = passerRating(g.stats).toFixed(1);
  if (!app.runFilm && g.mode === "daily") {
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

function throwTo(id) {
  if (!live(app.state)) return;
  flow.throwTo(id);
  closeChoice(app.pocket);
}

// The one throw button: the man his eyes are on.
function throwToEyes() {
  const s = app.state;
  if (!s || !canPass(s)) return;
  const id = mouseScheme() ? app.aimId : s.qbEyes && s.qbEyes.id;
  if (id && eligible(s, s.byId[id])) throwTo(id);
  else if (mouseScheme()) showBark("Nobody there. Put your eyes on a receiver.");
}

function stopTeachTape() {
  if (!app.replay) return false;
  if (flow.stopReplay) {
    flow.stopReplay();
    refreshAll();
    return true;
  }
  app.replay.holdUntil = 0;
  app.replay.beats = [];
  app.replay.i = app.frames.length;
  flow.tick(0, clock.now());
  refreshAll();
  return true;
}

// The main press (Space, a click on the field, the big button): whatever
// this moment asks for.
function primary() {
  const s = app.state;
  if (!s || app.paused) return;
  if (app.sitSnap) return finishSitSnap();
  if (app.replay) return stopTeachTape();
  if (isSackHold()) return;
  if (isSituation()) {
    const info = sitCtrl.availableActions();
    if (info && info.recap) return triggerSitNext();
    if (info && info.pendingTry) return;
    if (info && info.series && info.series.over) return triggerSitAdvance({ onside: false });
  }
  // After a give the flow plays the back's run; the result waits for it.
  if (app.runFilm) return flow.skipFilm();
  if (s.phase === "presnap" && app.huddle) return flow.skipAhead();
  // (Not before the snap's key is there: the button says so for the moment it takes.)
  if (s.phase === "presnap") return keyIsHere(app, flow) || snapIsKept(flow) ? flow.doSnap() : undefined;
  if (s.phase === "live") {
    if (s.drop.option && !s.qbPulled) return act({ type: "keep" });
    return throwToEyes();
  }
  if (s.phase === "dead" && !app.replay) {
    if (isSituation()) return app.game.over || app.game.sitGame.over ? showSituationSummary() : triggerSitNext();
    if (app.lastEntry) return app.game.over ? showSummary() : nextSnap();
  }
}

// Mouse look: the player moves his eyes, so every frame the engine is told
// where he's looking.
function steerEyes(s) {
  app.aimId = null;
  app.aimMikeId = null;
  if (!mouseScheme() || view.mode !== "helmet" || app.pocket.mode === "choose") return;
  const yaw = Math.PI / 2 + app.look.yaw;
  if (s.phase === "presnap" && !app.huddle) {
    const d = aimedMike(s, yaw, s.qb.x, s.qb.y, view.pitch, view.z);
    app.aimMikeId = d && d.id !== s.mikeId ? d.id : null;
    return;
  }
  if (s.phase !== "live" || s.ball.state !== "held" || s.qbRunner || s.throwQueue) return;
  const aimed = aimedReceiver(s, yaw, s.qb.x, s.qb.y, 0.16, view.pitch, view.z);
  app.aimId = aimed ? aimed.id : null;
  if (aimed) command(s, { type: "look", id: aimed.id });
  // (The simulation's own cos and sin: the point his eyes are sent to is the same on every engine.)
  else command(s, { type: "look", x: s.qb.x + cos(yaw) * 16, y: s.qb.y + sin(yaw) * 16 });
}

// ---------------------------------------------------------------- at the line

const atTheLine = (s) => !!s && !app.paused && s.phase === "presnap" && !app.huddle;

// Point out the Mike: the line blocks the four down linemen and him, and
// slides his way. `id` is the man he's looking at, or the key walks along
// the candidates left to right.
function pointMike(id) {
  const s = app.state;
  if (!atTheLine(s)) return;
  const d = id ? s.byId[id] : nextMike(s);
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
  if (!atTheLine(s) || s.audibled) return;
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

// ---------------------------------------------------------------- wristband

const playCard = createPlayCard();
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
  if (s) lineChip.hidden = !(s.phase === "presnap" && !app.huddle && !open && !situationHold() && !app.sitSnap && !app.sideline && lineChip.childElementCount > 0);
  const pb = actions.querySelector("[data-play-btn]");
  if (pb) {
    pb.classList.toggle("on", open);
    pb.setAttribute("aria-pressed", String(open));
  }
  if (!open) return;
  const key = playCardKey(s);
  if (key === playKey && playEl.firstChild) return;
  playKey = key;
  clear(playEl).append(renderPlayCard(playDiagram(s, app.scenario), { onClose: closePlayCard }));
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
  const can = pocketMoves(s);
  if (can.slide) return pocketMove("slide");
  if (!can.climb && !can.escape) return can.run ? pocketMove("run") : undefined;
  if (openChoice(app.pocket, s.t)) refreshAll();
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
    closeChoice(app.pocket);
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
  refreshActions();
  refreshStrip();
  refreshHud();
  syncBottomClearance();
  if (app.state && hudTl.childElementCount > 0) hudState = app.state;
}

// What his eyes did to the middle safety on this snap, worked out once after
// the whistle (eyes.js); null on most snaps.
function eyesOf(s) {
  const w = app.eyesWatch;
  if (!w || s.phase !== "dead" || !app.lastEntry) return null;
  if (w.line === undefined) w.line = eyesLine(w, s, mouseScheme(), app.lastEntry.grade);
  return w.line;
}

const panelScroll = h("div", { class: "fp-side-scroll" });
const panelMoreBtn = h("button", { class: "fp-side-more", type: "button", hidden: true, onclick: () => panelScroll.scrollBy({ top: 180, behavior: "smooth" }) }, "Scroll for more ↓");
function syncPanelScroll() {
  if (panel.hidden) {
    panelMoreBtn.hidden = true;
    panel.classList.remove("has-more");
    return;
  }
  const hasMore = panelScroll.scrollHeight > panelScroll.clientHeight + 8 && panelScroll.scrollTop + panelScroll.clientHeight < panelScroll.scrollHeight - 8;
  panelMoreBtn.hidden = !hasMore;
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

// The helper panel shows in the huddle and after the play, never at the
// line. The cards are the main game's.
function refreshPanel() {
  const s = app.state;
  if (!s) return;
  if (app.sitSnap || app.sideline) {
    clear(panelScroll);
    panel.hidden = true;
    syncPanelScroll();
    return;
  }
  if (isSackHold()) {
    clear(panelScroll);
    panel.hidden = true;
    syncPanelScroll();
    return;
  }
  const sit = isSituation();
  const hold = situationHold();
  let cards = null;
  if (sit && (app.game.recap || app.game.specialResult)) {
    cards = [situationSideCard(app.game)];
  } else if (s.phase === "dead" && !app.replay) {
    const out = [];
    const showGrade = !!app.lastEntry;
    if (sit) out.push(situationSideCard(app.game, { compact: showGrade }));
    if (showGrade) {
      const line = protectionLine(s);
      const eyes = eyesOf(s);
      const result = resultCard(app, app.lastEntry);
      // The eyes line goes in the shared card, above the coverage, where it shows without scrolling.
      if (eyes) {
        const el = h("div", { class: `callout${eyes.kind === "off" ? " good" : ""}`, dataset: { eyes: eyes.kind } }, h("b", { text: "Eyes. " }), eyes.card);
        const first = result.querySelector(".callout");
        if (first) first.before(el);
        else result.append(el);
      }
      out.push(result, line ? h("div", { class: "card fp-prot" }, h("h3", { text: "Protection" }), h("p", { text: line })) : null);
    }
    if (out.length) cards = out;
  } else if (hold && hold.pendingTry) {
    cards = [situationSideCard(app.game)];
  } else if (s.phase === "presnap" && app.huddle) {
    cards = [sit ? situationSideCard(app.game) : null, sit ? null : situationCard(app), callCard(app), progressionCard(app)];
  }
  clear(panelScroll);
  panel.hidden = !cards;
  if (cards) {
    if (!panel.contains(panelScroll)) clear(panel).append(panelScroll, panelMoreBtn);
    panelScroll.append(...cards.filter(Boolean));
    panelScroll.scrollTop = 0;
    requestAnimationFrame(syncPanelScroll);
  } else {
    syncPanelScroll();
  }
}

const btn = (label, keys, fn, cls = "", disabled = false) => h("button", { class: `btn ${cls}`, type: "button", onclick: fn, disabled }, label, keys ? kbd(...keys) : null);

function patchMouseHoldKeys(nodes) {
  if (!mouseScheme() || !nodes) return;
  for (const el of nodes) {
    for (const k of el.querySelectorAll("kbd")) {
      if (k.textContent === "Space") k.textContent = "Click";
    }
  }
}

function refreshActions() {
  const s = app.state;
  if (!s) return;
  const out = [];
  const primaryKey = mouseScheme() ? ["Click"] : ["Space"];
  const sit = isSituation();
  const hold = situationHold();
  if (app.sitSnap || isSackHold()) {
    clear(actions);
    return;
  }
  if (s.phase === "dead" && app.lastEntry && app.replay) {
    out.push(btn("Stop tape", primaryKey, () => stopTeachTape(), "primary"));
    clear(actions).append(...out);
    return;
  }
  if (hold) {
    const tools = situationClockTools(sitUiCtrl, { phase: s.phase, ...SIT_TOOL_OPTS });
    if (tools) {
      patchMouseHoldKeys(tools);
      out.push(...tools);
    }
    if (s.phase === "dead" && app.lastEntry && !app.replay && !hold.recap && !app.game.specialResult) out.push(btn("Teach tape", ["R"], () => flow.startReplay()));
    clear(actions).append(...out);
    return;
  }
  if (s.phase === "presnap" && app.huddle) {
    if (app.flow.stage === "call" || app.flow.stage === "relay") out.push(btn("Skip to the line", primaryKey, () => flow.skipAhead(), "primary"));
    const pb = btn("Play", ["W"], () => togglePlayCard(), playCard.isOpen(s) ? "on" : "");
    pb.dataset.playBtn = "";
    pb.setAttribute("aria-pressed", String(playCard.isOpen(s)));
    out.push(pb);
  } else if (s.phase === "presnap") {
    // Pressed while a called shift or motion runs, the huts wait for it: the snap is armed, as in the main game.
    const armed = snapArmed(s);
    // A first snap started at once is keyed while the call comes in. Skipped to the line faster than that, the snap waits for the key.
    // After a call of his that changes the play the key is made again, the football holds, and a snap pressed meanwhile is kept for it.
    const reading = !keyIsHere(app, flow);
    const kept = snapIsKept(flow);
    const snapLabel = reading ? (kept && app.keying && app.keying.huts ? "Reading the defense… snap held" : "Reading the defense…") : armed ? "Snap armed: after the motion" : s.silent ? "Snap (silent count)" : s.snapCount === 2 ? (s.huts || s.queuedHuts ? "Hut: snap it" : "Hut (on two)") : "Snap";
    out.push(btn(snapLabel, primaryKey, () => primary(), armed ? "primary on" : "primary", armed || (reading && !kept)));
    const pb = btn("Play", ["W"], () => togglePlayCard(), playCard.isOpen(s) ? "on" : "");
    pb.dataset.playBtn = "";
    pb.setAttribute("aria-pressed", String(playCard.isOpen(s)));
    out.push(pb);
    out.push(btn("Mike", ["M"], () => pointMike()));
    out.push(btn(s.slide < 0 ? "Flip slide → Ram ▶" : "Flip slide → Lion ◀", [s.slide < 0 ? "E" : "Q"], () => setSlide(-s.slide)));
    // At the line he says only the kill word and the code words.
    const kw = killWord(s.book && s.book.id);
    if (!s.headsetCut && !s.killed) out.push(btn(`“${kw}, ${kw.toLowerCase()}!”`, ["K"], () => act({ type: "kill" })));
    if (!s.audibled) out.push(btn("Audible", ["A"], () => openAudibles()));
    // The rest of what he can say at the line, so the mouse has it too.
    out.push(btn(s.maxProtect ? "Called protection" : "Max protect", ["P"], () => act({ type: "maxProtect" })));
    if (!s.silent) out.push(btn("Hard count", ["H"], () => act({ type: "hardCount" })));
    out.push(btn("Dummy call", ["D"], () => act({ type: "dummy" })));
  } else if (app.runFilm) {
    out.push(btn("Skip the run", primaryKey, () => primary(), "primary"));
  } else if (s.phase === "live") {
    const can = pocketMoves(s);
    if (s.drop.option && !s.qbPulled) out.push(btn("Keep it", primaryKey, () => act({ type: "keep" }), "primary"));
    else if (canPass(s)) out.push(btn("Throw", primaryKey, () => throwToEyes(), "primary"));
    if ((s.drop.rpo || s.drop.option) && !s.qbPulled) out.push(btn("Give", ["G"], () => act({ type: "give" })));
    if (can.slide) out.push(btn("Slide", mouseScheme() ? ["Click"] : ["↓"], () => pocketMove("slide"), "primary"));
    else if (can.plant) {
      out.push(btn("Set your feet", ["↓"], () => pocketMove("plant")));
      out.push(btn("Run", mouseScheme() ? ["Scroll"] : ["S", "/", "↑"], () => pocketMove("run")));
    } else if (can.climb || can.escape || can.run) out.push(btn("Scramble", mouseScheme() ? ["Scroll"] : ["S"], () => scramble()));
    if (canPass(s)) out.push(btn("Throw it away", mouseScheme() ? ["Right-click"] : ["T"], () => act({ type: "throwAway" })));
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
          ? "Next snap · 2MW"
          : nr.expires
            ? "Next snap · clock expires!"
            : `Next snap · -${nr.seconds}s`
        : "Next snap";
    const timeoutUrgent = !!(nr && nr.expires && info && info.timeout);
    out.push(btn(nextLabel, primaryKey, () => primary(), timeoutUrgent ? "" : "primary"));
    if (app.lastEntry) out.push(btn("Teach tape", ["R"], () => flow.startReplay()));
  }
  if (sit && (s.phase === "presnap" || (s.phase === "dead" && !app.replay))) {
    const tools = situationClockTools(sitUiCtrl, { phase: s.phase, ...SIT_TOOL_OPTS });
    if (tools) {
      patchMouseHoldKeys(tools);
      out.push(...tools);
    }
  }
  clear(actions).append(...out);
}

function refreshStrip() {
  const s = app.state;
  if (!s) return;
  const mouse = mouseScheme();
  let text = "";
  const items = [];
  const k = (keys, label) => items.push(h("span", {}, kbd(...keys), label));
  const sit = isSituation();
  const info = sit ? sitCtrl.availableActions() : null;
  const hold = situationHold();
  if (app.sitSnap) {
    strip.textContent = app.sitSnap.kind === "spike" ? "Clock! Clock! Spiking it into the turf." : "Victory formation — taking a knee.";
    clear(keyline);
    return;
  }
  if (isSackHold()) {
    strip.textContent = "";
    clear(keyline);
    return;
  }
  if (app.replay) {
    text = "Teach tape: half speed.";
    k(mouse ? ["Click"] : ["Space"], "stop tape");
    k(["V"], view.mode === "helmet" ? "film camera" : "helmet camera");
    strip.textContent = text;
    clear(keyline).append(...items);
    return;
  }
  if (hold) {
    if (hold.recap) {
      text = mouse ? "Click or press Space to take the field for the next possession." : "Press Space to take the field for the next possession.";
      k(mouse ? ["Click"] : ["Space"], "take the field");
    } else if (hold.pendingTry) {
      text = "Touchdown. Kick the PAT or go for two from the 2-yard line.";
      k(["1"], "PAT (1 pt)");
      k(["2"], "go for 2");
    } else if (hold.series && hold.series.over) {
      const scored = hold.series.over.kind === "td" || hold.series.over.kind === "fg";
      text = app.sideline
        ? hold.canOnside
          ? "Choose kickoff or onside kick."
          : mouse
            ? "Click or press Space to continue."
            : "Press Space to continue."
        : hold.series.over.note || "";
      k(mouse ? ["Click"] : ["Space"], scored ? "kickoff" : "continue");
      if (hold.canOnside) k(["O"], "onside kick");
    }
    if (s.phase === "dead" && app.lastEntry && !hold.recap && !app.game.specialResult) k(["R"], "teach tape");
    strip.textContent = text;
    clear(keyline).append(...items);
    return;
  }
  if (s.phase === "presnap" && app.huddle) {
    const stage = app.flow.stage;
    text = stage === "call" ? "The call is coming in." : stage === "relay" ? "You give it to the huddle." : "Ready, break! Heading to the line.";
    if (stage === "call" || stage === "relay") k(mouse ? ["Click"] : ["Space"], "skip to the line");
    k(["Tab", "/", "W"], "play");
    if (app.flow.stage !== "break") k(["R"], "hear the call again");
  } else if (s.phase === "presnap") {
    text = sit && app.game.pendingTwoPt
      ? "Two-point conversion from the 2-yard line. Find the leverage and snap."
      : "Find the pressure. The line has the four down linemen and the Mike: point him out, then snap.";
    if (mouse) {
      k(["Mouse"], "look");
      k(["Tab", "/", "W"], "play");
      k(["Right-click"], "a linebacker: he's the Mike");
      k(["Scroll"], "flip the slide");
      if (!snapArmed(s) && keyIsHere(app, flow)) k(["Click"], s.snapCount === 2 && !s.huts && !s.queuedHuts ? "hut" : "snap");
    } else {
      k(["←", "→"], "look");
      k(["Tab", "/", "W"], "play");
      k(["M"], "point the Mike");
      k(["Q", "E"], "slide Lion or Ram");
      k(["K"], "kill");
      k(["A"], "audible");
      if (!snapArmed(s) && keyIsHere(app, flow)) k(["Space"], s.snapCount === 2 && !s.huts && !s.queuedHuts ? "hut" : "snap");
    }
  } else if (s.phase === "live") {
    const can = pocketMoves(s);
    if (app.pocket.mode === "choose") text = "Step up, or get out?";
    else if (s.drop.option && !s.qbPulled) {
      text = "Read the ringed end: he crashes, keep it. He sits, give it.";
      k(mouse ? ["Click"] : ["Space"], "keep");
      k(["G"], "give");
    } else if (can.slide) {
      text = "Get what you can, then get down.";
      k(mouse ? ["Click"] : ["↓"], "slide");
    } else if (canPass(s)) {
      // The main game's words for the two reads at the mesh.
      if (s.drop.shovel && s.t < s.drop.mesh && !s.qbPulled) text = "Read the ringed end: he chases the back, flip it to the shovel. He sits, let it ride.";
      else if (s.drop.rpo && s.t < s.drop.mesh) text = "Read the ringed defender: he steps up, throw it. He drops, let it ride.";
      // His feet are his own only once he has the ball to himself (not while he's catching the snap or riding the mesh).
      const feet = can.climb || can.escape || can.run;
      if (mouse) {
        k(["Mouse"], "eyes");
        k(["Click"], "throw");
        k(["Right-click"], "throw it away");
        if (can.plant) {
          k(["Scroll"], "tuck it and run");
          k(["↓"], "set your feet");
        } else if (feet) k(["Scroll"], "scramble");
      } else {
        k(["Space"], "throw where he's looking");
        if (s.reads.length) k(["1", "–", String(s.reads.length)], "throw to a read");
        k(["T"], "throw it away");
        if (s.drop.rpo && !s.qbPulled && s.t < s.drop.mesh) k(["G"], "give");
        if (can.plant) {
          k(["S", "/", "↑"], "tuck and run");
          k(["↓"], "set your feet");
        } else if (feet) k(["S"], "scramble");
      }
    }
  } else if (app.runFilm) {
    k(mouse ? ["Click"] : ["Space"], "skip the run");
  } else if (s.phase === "dead" && (app.lastEntry || sit)) {
    const done = app.game.over || (sit && app.game.sitGame.over);
    const urgent = !!(info && info.nextRunoff && info.nextRunoff.expires && info.timeout);
    text = done ? (sit ? "Final whistle." : "That's your five.") : urgent ? "Clock runs out before the next snap — press O for timeout!" : "";
    k(mouse ? ["Click"] : ["Space"], done ? "results" : "next snap");
    if (app.lastEntry) k(["R"], "teach tape");
    k(["V"], view.mode === "helmet" ? "film camera" : "helmet camera");
  }
  if (info && !info.pendingTwoPt && (s.phase === "presnap" || s.phase === "dead")) {
    if (info.timeout) k(["O"], "timeout");
    if (info.spike) k(["X"], "spike");
    if (info.kneelOffered) k(["N"], "kneel");
    if (info.fg) k(["G"], "FG");
    if (info.punt) k(["U"], "punt");
    k(["T"], "tempo");
  }
  strip.textContent = text;
  clear(keyline).append(...items);
}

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
    parts = [...scoreBugTeams(app.theme, app.scenario, app.game)];
    const qtr = quarterText(app.scenario, app.game);
    if (qtr) parts.push(h("span", { class: "qtr", text: qtr }));
    const snapNum = Math.max(1, Math.min(app.game.total, app.game.index + (s.phase === "dead" ? 0 : 1)));
    parts.push(h("span", { text: `${snapNum}/${app.game.total}` }));
    parts.push(h("span", { class: "dd", text: sit.dd }), h("span", { text: sit.spot }));
  }
  if (s.weather && s.weather.kind !== "clear") parts.push(h("span", { class: "soft", text: weatherLabel(s.weather) }));
  clear(hudTl).append(...parts);
  hudTl.hidden = !parts.length;
  const right = [];
  if (hold) {
    if (hold.recap) lowerThird.hidden = true;
    else if (hold.pendingTry) right.push(h("span", { class: "soft", text: "Try" }));
    else if (!app.game.specialResult && s.phase === "dead" && !isSackHold()) {
      const cov = app.lastEntry && app.lastEntry.grade && app.lastEntry.grade.coverage;
      if (cov) right.push(h("span", { text: cov }));
    }
  } else if (s.phase === "presnap") {
    if (sitMode && app.game.pendingTwoPt) {
      right.push(h("span", { class: "soft", text: "2-Pt Try" }), h("span", { class: "playclock", text: "Untimed" }));
    } else {
      right.push(h("span", { class: "soft", text: app.huddle ? "Huddle" : "Line" }), h("span", { class: "playclock", "data-playclock": "", text: String(Math.max(0, Math.ceil(s.playClock))) }));
    }
  } else if (s.phase === "dead") {
    if (!isSackHold()) {
      const cov = app.lastEntry && app.lastEntry.grade && app.lastEntry.grade.coverage;
      if (cov && !(sitMode && app.game.specialResult)) right.push(h("span", { text: cov }));
    }
  } else {
    right.push(h("span", { class: "playclock", "data-stopwatch": "", text: s.t.toFixed(1) }));
  }
  clear(hudTr).append(...right);
  hudTr.hidden = !right.length;
  if (s.phase === "dead" || app.sideline || app.sitSnap) radio.hidden = true;
  const aiming = mouseScheme() && view.mode === "helmet" && s.phase !== "dead" && !app.huddle && !app.runFilm && app.pocket.mode !== "choose" && !hold && !app.sitSnap && !app.sideline;
  reticle.hidden = !aiming;
  stage.classList.toggle("aim", aiming);
  // The protection calls in force, while he's at the line (and wristband is closed).
  const atLine = s.phase === "presnap" && !app.huddle && !hold && !app.sitSnap && !app.sideline;
  if (atLine) {
    const c = protectionCalls(s);
    clear(lineChip).append(h("span", {}, "Mike ", h("b", { text: c.mike })), h("span", {}, "Slide ", h("b", { text: c.slide < 0 ? "◀ Lion" : "Ram ▶" })), h("small", { text: c.by === "you" ? "your call" : "the center's call" }));
  }
  lineChip.hidden = !(atLine && !playCard.isOpen(s));
  syncPlayCard();
  if (s.phase === "dead" || app.replay || !lowerThird.hidden) rhythm.hidden = true;
  // The scramble choice.
  const choosing = app.pocket.mode === "choose" && s.phase === "live";
  choiceEl.hidden = !choosing;
  stage.classList.toggle("slow", choosing && app.pocket.slow);
  if (choosing) {
    const can = pocketMoves(s);
    for (const b of choiceEl.querySelectorAll("[data-move]")) b.disabled = !({ climb: can.climb, left: can.escape, right: can.escape, run: can.run }[b.dataset.move]);
  }
}

// The parts of the HUD that change during a play, a few times a second.
function tickHud() {
  const s = app.state;
  if (!s) return;
  if (isSituation()) updateSituationClockHud(hudTl, app.game, panel);
  const pc = hudTr.querySelector("[data-playclock]");
  if (pc && s.phase === "presnap") {
    pc.textContent = String(Math.max(0, Math.ceil(s.playClock)));
    pc.classList.toggle("low", s.playClock < 5 && (!s.huddleFrozen || isSituation()));
  }
  const sw = hudTr.querySelector("[data-stopwatch]");
  if (sw) sw.textContent = (s.throwInfo ? s.throwInfo.t : s.t).toFixed(1);

  // The man his eyes are on.
  const passing = canPass(s) && !app.replay;
  const mouse = mouseScheme();
  // At the line with the mouse: the linebacker he's looking at can be pointed out.
  const focusId = passing ? (mouse ? app.aimId : !s.drop.rpo && watchingSnap(s) ? null : s.qbEyes && s.qbEyes.id) : app.aimMikeId;
  if (focusId !== app.focusShown) {
    app.focusShown = focusId;
    const p = focusId ? s.byId[focusId] : null;
    focusChip.hidden = !p;
    if (p && p.side === "D") clear(focusChip).append(h("span", { class: "n", text: String(p.num) }), h("span", { text: `No. ${p.num}` }), h("small", { text: "right-click: he's the Mike" }));
    else if (p) {
      clear(focusChip).append(
        h("span", { class: "n", vars: { "--c": p.readNum ? readColor(p.readNum) : "#6b7890" }, text: p.readNum ? String(p.readNum) : "C" }),
        h("span", { text: `${p.label} · ${p.route ? p.route.name : ""}` }),
        h("small", { text: mouse ? "click throws" : "Space throws" })
      );
    }
    reticle.classList.toggle("on", !!p && mouse);
  }
  tickPressure(s);

  // The rhythm bar: plant, then each hitch.
  if ((s.phase === "live" || (s.phase === "air" && s.beats)) && !app.replay && lowerThird.hidden) {
    rhythm.hidden = false;
    if (rhythm.dataset.built !== String(s.setup.seed)) {
      clear(rhythmTrack);
      const span = s.lastBeat + 1.3;
      // The snap's own window (the book's): what the card calls on time.
      const w = s.knobs.rhythmWidth;
      s.beats.forEach((b, i) => {
        const el = h("i");
        el.style.left = `${((b - w) / span) * 100}%`;
        el.style.width = `${((2 * w) / span) * 100}%`;
        rhythmTrack.append(el);
        const lab = h("b", { text: i === 0 ? "plant" : String(i) });
        lab.style.left = `${(b / span) * 100}%`;
        rhythmTrack.append(lab);
      });
      const late = h("i", { class: "late" });
      late.style.left = `${((s.lastBeat + w + 0.35) / span) * 100}%`;
      late.style.right = "0";
      rhythmTrack.append(late);
      rhythm.dataset.built = String(s.setup.seed);
      rhythm.dataset.span = String(span);
    }
    const t = s.throwInfo ? s.throwInfo.t : s.t;
    const w = rhythm.clientWidth || 1;
    rhythmNow.style.transform = `translateX(${Math.min(w - 3, (t / Number(rhythm.dataset.span)) * w).toFixed(1)}px)`;
  } else rhythm.hidden = true;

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
    if (side < 0) left = amount;
    else if (side > 0) right = amount;
    else back = amount;
  }
  edges.left.style.opacity = left.toFixed(2);
  edges.right.style.opacity = right.toFixed(2);
  edges.back.style.opacity = back.toFixed(2);
}

let barkTimer = null;
function clearBark() {
  cancel(barkTimer);
  barkTimer = null;
  bark.textContent = "";
  bark.hidden = true;
}

function showBark(text) {
  bark.textContent = text;
  bark.hidden = false;
  cancel(barkTimer);
  barkTimer = later(() => (bark.hidden = true), 1500);
}

function showBanner(text, tone, { persist = false, belowBoard = false } = {}) {
  clear(hudCenter).append(h("div", { class: `big ${tone || ""}`, text }));
  hudCenter.classList.toggle("below-board", !!belowBoard);
  hudCenter.hidden = false;
  cancel(app.bannerTimer);
  if (!persist) app.bannerTimer = later(() => (hudCenter.hidden = true), 1400);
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
  rhythm.hidden = true;
  lowerThird.hidden = false;
  lowerThird.classList.remove("enter");
  void lowerThird.offsetWidth;
  lowerThird.classList.add("enter");
}

// ---------------------------------------------------------------- input

function toggleCam() {
  view.mode = view.mode === "helmet" ? "sky" : "helmet";
  app.cut = true;
  syncCamButton();
  refreshAll();
}
function syncCamButton() {
  camBtn.textContent = view.mode === "helmet" ? "Film cam" : "Helmet cam";
  syncLinesButton();
}
camBtn.addEventListener("click", toggleCam);

let linesOverride = params.get("lines");
let skyLines = null;
const showLines = () => (view.mode === "sky" && linesOverride === null && skyLines !== null ? skyLines : linesShown(view.mode, prefs.lines, linesOverride));
function syncLinesButton() {
  const on = showLines();
  linesBtn.textContent = on ? "Lines: on" : "Lines: off";
  linesBtn.classList.toggle("on", on);
  linesBtn.setAttribute("aria-pressed", String(on));
}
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
linesBtn.addEventListener("click", toggleLines);
syncLinesButton();

const ARROWS = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

// The arrow keys after the snap are his feet: with the choice open they pick
// it; outside the pocket up runs and down sets his feet; downfield, down slides.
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
  if (ev.target && (ev.target.tagName === "INPUT" || ev.target.tagName === "SELECT")) return;
  const code = ev.code || ev.key;
  if (code === "Backquote") return togglePerf();
  if (ev.key === "?" && !ev.repeat) {
    ev.preventDefault();
    if (!overlay.hidden && overlay.dataset.help) return app.game ? closeOverlay() : showMenu();
    return showHelp();
  }
  if (!overlay.hidden) {
    if (code === "Escape") {
      if (overlayEsc) overlayEsc();
      else if (overlay.dataset.help) return app.game ? closeOverlay() : showMenu();
      else if (app.game) closeOverlay();
    } else if ((code === "Space" || code === "Enter") && overlay.dataset.go && !ev.repeat) {
      ev.preventDefault();
      overlayGo();
    }
    return;
  }
  const s = app.state;
  if (!s) return;
  if (code === "Space" || ARROWS[code]) ev.preventDefault();
  if (ARROWS[code]) {
    if (s.phase === "live") {
      if (!ev.repeat) arrowMove(ARROWS[code]);
    } else app.held[ARROWS[code]] = true;
    return;
  }
  if (code === "Tab" && s.phase === "presnap") {
    if (situationHold()) return;
    ev.preventDefault();
    if (!ev.repeat) holdPlayCard(true);
    return;
  }
  if (code === "Escape") {
    if (app.pocket.mode === "choose") {
      closeChoice(app.pocket);
      refreshAll();
      return;
    }
    return app.menu ? closeMenu() : playCard.isOpen(s) ? closePlayCard() : app.replay ? stopTeachTape() : showMenu();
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
  if (isSackHold()) return;
  if (isSituation() && !app.replay) {
    const info = sitCtrl.availableActions();
    if (info && info.recap) {
      if (code === "Space") return triggerSitNext();
      return;
    }
    if (info && info.pendingTry) {
      if (code === "Digit1") return triggerSitTry("pat");
      if (code === "Digit2") return triggerSitTry("two");
      if (s.phase === "dead" && code === "KeyR" && app.lastEntry) return flow.startReplay();
      return;
    }
    if (info && info.series && info.series.over) {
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
  if (code === "Space") return primary();
  if (s.phase === "presnap") {
    if (code === "KeyW") return togglePlayCard();
    if (code === "KeyR") return flow.replayTheCall();
    if (app.huddle) return;
    if (code === "KeyM") pointMike();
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
    const m = code.match(/^Digit([1-6])$/);
    if (m) {
      const r = s.reads.find((x) => x.n === Number(m[1]));
      if (r) throwTo(r.id);
    } else if (code === "KeyC") {
      const back = checkdownBack(s);
      if (back && canPass(s)) throwTo(back.id);
    } else if (code === "KeyT") act({ type: "throwAway" });
    else if (code === "KeyG") act({ type: "give" });
    else if (code === "KeyS") scramble();
    else if (code === "KeyR") pocketMove("run");
    return;
  }
  if (s.phase === "dead" && code === "KeyR" && app.lastEntry) {
    if (app.replay) stopTeachTape();
    else flow.startReplay();
  }
});

window.addEventListener("keyup", (ev) => {
  if (ARROWS[ev.code]) app.held[ARROWS[ev.code]] = false;
  if (ev.code === "Tab") holdPlayCard(false);
});
window.addEventListener("blur", () => {
  for (const k of Object.keys(app.held)) app.held[k] = false;
  holdPlayCard(false);
});

canvas.addEventListener("pointermove", (ev) => {
  if (ev.pointerType !== "mouse") return;
  const r = canvas.getBoundingClientRect();
  app.mouse.nx = ((ev.clientX - r.left) / r.width) * 2 - 1;
  app.mouse.ny = ((ev.clientY - r.top) / r.height) * 2 - 1;
});

// Mouse look. A click is the main press: it snaps, then throws (or slides,
// once he's running). Right-click is the other one: at the line it points
// out the Mike (the linebacker he's looking at, or the next one along);
// after the snap it throws the ball away.
canvas.addEventListener("pointerdown", (ev) => {
  const s = app.state;
  if (!s || app.paused || !mouseScheme() || app.pocket.mode === "choose") return;
  if (app.sitSnap) {
    if (ev.button === 0) finishSitSnap();
    return;
  }
  const hold = situationHold();
  if (hold) {
    if (ev.button === 0 && !hold.pendingTry && !hold.canOnside) primary();
    return;
  }
  if (s.phase === "dead") {
    if (ev.button === 0) primary();
    return;
  }
  closeMenu();
  if (ev.button === 2) {
    if (s.phase === "presnap") {
      if (app.aimMikeId) pointMike(app.aimMikeId);
    } else act({ type: "throwAway" });
  } else if (ev.button !== 0) return;
  else if (s.phase === "live" && pocketMoves(s).slide) pocketMove("slide");
  else primary();
});
canvas.addEventListener("contextmenu", (ev) => ev.preventDefault());

// The scroll wheel is the mouse's second button: at the line it flips the
// slide; after the snap it scrambles, then tucks it, then slides.
let wheelAt = 0;
canvas.addEventListener(
  "wheel",
  (ev) => {
    ev.preventDefault();
    const s = app.state;
    if (!s || app.paused || !mouseScheme() || clock.now() - wheelAt < 350) return;
    wheelAt = clock.now();
    if (atTheLine(s)) return setSlide(-s.slide);
    if (s.phase !== "live") return;
    const can = pocketMoves(s);
    if (can.slide) pocketMove("slide");
    else if (can.plant) pocketMove("run");
    else scramble();
  },
  { passive: false }
);

// The scramble choice's buttons (the same moves as the arrow keys).
for (const b of choiceEl.querySelectorAll("[data-move]")) b.addEventListener("click", () => pocketMove(b.dataset.move));

// Where he's looking: the mouse, or the arrow keys before the snap. The
// mouse is his to move freely while he picks a scramble.
function updateLook(dt) {
  const look = app.look;
  if (mouseScheme()) {
    if (app.pocket.mode === "choose") return;
    look.yaw = -app.mouse.nx * LOOK_LIMIT;
    look.pitch = -app.mouse.ny * 0.3;
    return;
  }
  const hd = app.held;
  look.yaw = clamp(look.yaw + ((hd.left ? 1 : 0) - (hd.right ? 1 : 0)) * 1.9 * dt, -LOOK_LIMIT, LOOK_LIMIT);
  look.pitch = clamp(look.pitch + ((hd.up ? 1 : 0) - (hd.down ? 1 : 0)) * 0.9 * dt, -0.3, 0.3);
}

const soundBtn = $("[data-sound]");
function syncSound() {
  soundBtn.textContent = audio.enabled ? "Sound on" : "Sound off";
}
if (prefs.sound === false || params.get("sound") === "0") audio.setEnabled(false);
syncSound();
soundBtn.addEventListener("click", () => {
  audio.setEnabled(!audio.enabled);
  prefs.sound = audio.enabled;
  savePrefs();
  syncSound();
});
for (const evName of ["pointerdown", "keydown"]) window.addEventListener(evName, () => audio.enabled && audio.unlock(), { passive: true });
$("[data-situations]").addEventListener("click", () => showSituationPicker());
$("[data-menu]").addEventListener("click", () => showMenu());
$("[data-help]").addEventListener("click", () => showHelp());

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

function closeOverlay() {
  if (app.state && ui.dirty) flushUI();
  if (picture && !clock.manual && !stageReady()) {
    const showingSpinner = !overlay.hidden && !!overlay.querySelector(".loading");
    if (!showingSpinner) {
      showLoading("Setting the field…");
      revealWait = 1;
    }
    pendingCloseOverlay = true;
    previewDirty = true;
    return;
  }
  pendingCloseOverlay = false;
  revealWait = 0;
  overlay.hidden = true;
  delete overlay.dataset.go;
  delete overlay.dataset.help;
  overlayAction = null;
  overlayEsc = null;
  clear(overlay);
  if (app.state) app.paused = false;
}

function showHelp() {
  const row = (keys, desc) => h("li", {}, h("span", { text: desc }), h("span", {}, ...keys.map((k) => kbd(k))));
  const close = () => (app.game ? closeOverlay() : showMenu());
  openOverlay(
    h(
      "div",
      { class: "modal" },
      h("h1", { text: "Controls" }),
      h(
        "div",
        { class: "fp-help-grid" },
        h(
          "div",
          { class: "fp-help-col" },
          h("h3", { text: "At the line" }),
          h(
            "ul",
            { class: "fp-help-list" },
            row(["Space"], "Skip huddle / Hut / Snap (Click in Mouse)"),
            row(["Tab", "W"], "Hold or toggle Play wristband"),
            row(["←", "→"], "Look left / right"),
            row(["M"], "Point the Mike (Right-click in Mouse)"),
            row(["Q", "E"], "Slide Lion ◀ / Ram ▶ (Scroll in Mouse)"),
            row(["K"], "Kill to second play"),
            row(["A"], "Audible menu (1–9 pick)"),
            row(["P"], "Max protect"),
            row(["H", "D"], "Hard count / Dummy call"),
            row(["R"], "Hear the call again")
          )
        ),
        h(
          "div",
          { class: "fp-help-col" },
          h("h3", { text: "Pocket, camera & tape" }),
          h(
            "ul",
            { class: "fp-help-list" },
            row(["Space"], "Throw to eyes (Click in Mouse)"),
            row(["1–6", "C"], "Throw to read 1–6 / Checkdown"),
            row(["G"], "Give on RPO or option"),
            row(["T"], "Throw it away (Right-click in Mouse)"),
            row(["S"], "Scramble choice (Scroll in Mouse)"),
            row(["↑", "←", "→"], "Climb / Escape left or right"),
            row(["↓", "↑"], "Set feet or Slide / Tuck & run"),
            row(["R"], "Start or stop Teach Tape"),
            row(["V", "L"], "Film cam / Broadcast lines"),
            row(["?", "`"], "This help / Frame times")
          )
        )
      ),
      h(
        "div",
        { class: "fp-help-sit" },
        h("h3", { text: "Situations (pre-snap & dead ball)" }),
        h(
          "ul",
          { class: "fp-help-list" },
          row(["O"], "Timeout / Onside kick after score"),
          row(["X", "N"], "Spike / Kneel (when tied or ahead)"),
          row(["G", "U"], `Field goal (≤ ${MAX_FG_DIST} yd) / Punt (4th down)`),
          row(["T", "1", "2"], "Hurry or huddle tempo · PAT / 2-pt try")
        )
      ),
      h("div", { class: "cta" }, h("button", { class: "btn primary", type: "button", onclick: close }, app.game ? "Back to the game" : "Back to menu", kbd("Esc")))
    ),
    close,
    close
  );
  overlay.dataset.help = "1";
}

let overlayAction = null;
let overlayEsc = null;
function overlayGo() {
  if (overlayAction) overlayAction();
}

// `go` is what Space or Enter does while the overlay is up.
function openOverlay(node, go = null, esc = null) {
  pendingCloseOverlay = false;
  revealWait = 0;
  clear(overlay).append(node);
  overlay.hidden = false;
  overlayAction = go;
  overlayEsc = esc;
  if (go) overlay.dataset.go = "1";
  else delete overlay.dataset.go;
  app.paused = true;
  previewDirty = true;
}

function select(label, value, options, onChange) {
  return h("label", {}, label, h("select", { onchange: (e) => onChange(e.target.value) }, options.map(([v, t]) => h("option", { value: v, text: t, selected: v === value }))));
}

function showSituationPicker() {
  const inGame = !!(app.game && !app.game.over);
  const back = () => (inGame ? closeOverlay() : showMenu());
  const modal = situationPickerModal({
    onPick: async (sit) => {
      if (!pictureReady && !(await ensurePicture("Setting the field…"))) return;
      startSituationGame(sit);
    },
    onBack: back,
    backLabel: inGame ? "Back to game" : "Back to menu",
  });
  openOverlay(modal, null, back);
}

function showSituationSummary() {
  const g = app.game;
  if (!g || !g.situation) return showMenu();
  clearBark();
  clearSitBanner();
  app.sitSnap = null;
  app.sideline = null;
  stage.classList.remove("sideline");
  if (sitBoard) sitBoard.hidden = true;
  if (audio.enabled) {
    sitWhistle("whistle");
    const achieved = !!(g.sitGame && g.sitGame.over && g.sitGame.over.achieved);
    audio.react(achieved ? "td" : "incomplete", { offenseHome: sitOffenseHome() });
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

function showMenu() {
  if (app.game && !isSituation()) warmDaily();
  const bookChanged = () => !!(app.game && !app.game.over && app.game.options.playbook !== flow.currentBook());
  const canResume = () => !!(app.game && !app.game.over && !bookChanged());
  const today = prefs.daily && prefs.daily[dateKey];
  const savedForBook = () => (!app.game || app.game.over ? savedDailyFor(prefs, dateKey, flow.currentBook()) : null);
  const start = () => {
    if (canResume()) return closeOverlay();
    if (isSituation() && app.game && !app.game.over && app.game.situation) return startSituationGame(app.game.situation);
    const saved = savedForBook();
    return newGame(saved ? { resume: saved } : { fresh: true });
  };
  const goBtn = h("button", { class: "btn primary", type: "button", onclick: start });
  const freshBtn = h("button", { class: "btn", type: "button", hidden: true, onclick: () => newGame({ fresh: true }) }, "Start over");
  const noteEl = h("p", { class: "fp-note" });
  const syncStartBtn = () => {
    const bookName = PLAYBOOKS[flow.currentBook()].displayName;
    const saved = savedForBook();
    const label = !app.game || app.game.over
      ? saved
        ? `Resume today's five (Snap ${saved.index + 1}/${saved.total})`
        : "Play today's five"
      : bookChanged()
        ? isSituation()
          ? `Restart situation (${bookName})`
          : `Start new Daily (${bookName})`
        : "Back to the game";
    clear(goBtn).append(label, ...kbd((canResume() ? mouseScheme() : scheme() === "mouse") ? "Click" : "Space"));
    freshBtn.hidden = !saved;
    noteEl.textContent = saved
      ? `In progress today (${saved.index}/${saved.total} played). Resume picks up at Snap ${saved.index + 1}; grades here don't touch your main-game Daily.`
      : today && today.done
        ? `Played in first person today${today.grade != null ? `: grade ${today.grade.toFixed(1)}` : ""}. Grades here don't touch your main-game Daily.`
        : today
          ? `In progress today (${today.marks ? today.marks.length : 0}/5 played). Starting fresh replaces today's run; grades here don't touch your main-game Daily.`
          : `Daily No. ${dailyNumber(dateKey)}. Grades here don't touch your main-game Daily.`;
  };
  syncStartBtn();
  openOverlay(
    h(
      "div",
      { class: "modal" },
      h("h1", { text: `${BRAND.wordmark} · first person` }),
      h("p", { class: "lede", text: "Today's five snaps or 30 real NFL late-game situations from inside the quarterback's helmet: the same calls, clock rules and defenses as the main game, with the work a quarterback does at the line and in the pocket." }),
      h(
        "ol",
        { class: "steps" },
        h("li", {}, h("b", { text: "1. At the line" }), "Find the pressure. Point out the Mike so the line picks him up, and slide the protection."),
        h("li", {}, h("b", { text: "2. Snap" }), "He drops on his own. One press throws to the man he's looking at."),
        h("li", {}, h("b", { text: "3. Under pressure" }), "Scramble: the game slows down while you step up or get out, then throw or run.")
      ),
      h(
        "div",
        { class: "fp-opts" },
        select("Controls", scheme(), [["keys", "Keyboard: his eyes work the reads, Space throws"], ["mouse", "Mouse: you move his eyes, click throws"]], (v) => {
          schemeOverride = null;
          prefs.scheme = v;
          savePrefs();
          syncStartBtn();
          refreshAll();
        }),
        select("Playbook", flow.currentBook(), PLAYBOOK_ORDER.map((id) => [id, PLAYBOOKS[id].displayName]), (v) => {
          prefs.playbook = v;
          savePrefs();
          if (dailyWarmed) flow.buildDaily(dateKey);
          syncStartBtn();
          if (!app.state) showPreview();
        }),
        select("Picture quality", quality(), [["auto", "Auto: adjusts to hold a smooth frame rate"], ["high", "High"], ["medium", "Medium"], ["low", "Low"]], setQuality),
        select("Helmet", helmetOn() ? "on" : "off", [["on", "Show the facemask"], ["off", "Clear view"]], (v) => {
          helmetOverride = null;
          prefs.helmet = v === "on";
          savePrefs();
        }),
        select("Broadcast lines", linesShown("helmet", prefs.lines, linesOverride) ? "on" : "off", [["off", "Off in helmet: read the sideline sticks"], ["on", "Show LOS & first-down lines"]], (v) => {
          linesOverride = null;
          prefs.lines = v === "on";
          savePrefs();
          syncLinesButton();
        })
      ),
      noteEl,
      h(
        "div",
        { class: "cta" },
        goBtn,
        freshBtn,
        h("button", { class: "btn", type: "button", onclick: () => showSituationPicker() }, "Situations"),
        isSituation() && !app.game.over
          ? h("button", { class: "btn", type: "button", onclick: () => { const saved = savedDailyFor(prefs, dateKey, flow.currentBook()); newGame(saved ? { resume: saved } : { fresh: true }); } }, "Today's five")
          : null,
        h("button", { class: "btn", type: "button", onclick: () => showHelp() }, "Controls", kbd("?")),
        h("a", { class: "btn", href: "/qb/" }, "Main game")
      ),
      h("p", { class: "fp-note", text: "A change of controls takes effect on the next snap. V switches to a film camera. L toggles the broadcast lines. ? lists all controls. The ` key shows frame times." }),
      h("details", { class: "fp-credits" }, h("summary", { text: "Credits" }), h("ul", {}, CREDITS.map((line) => h("li", { text: line }))))
    ),
    start
  );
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
      h("h1", { text: grade !== null ? `${grade.toFixed(1)} · ${bandOf(grade)}` : "Not graded" }),
      ceiling ? h("p", { class: "sub", text: ceiling }) : null,
      h("p", { class: "lede", text: `${s.comp}/${s.att} for ${Math.round(s.yds)} yards, ${s.td} TD, ${s.ints} INT. Passer rating ${rating.toFixed(1)}.` }),
      h("p", { class: "marks", text: marks }),
      h("ol", { class: "notes" }, g.snaps.map((x) => h("li", {}, h("b", { text: playText(x.grade.play) }), ` ${x.grade.label || x.result.kind} · ${x.concept} vs ${x.coverage}`))),
      h("div", { class: "cta" }, h("button", { class: "btn primary", type: "button", onclick: again }, "Play it again", kbd(scheme() === "mouse" ? "Click" : "Space")), h("button", { class: "btn", type: "button", onclick: () => showMenu() }, "Menu"), h("a", { class: "btn", href: "/qb/" }, "Main game"))
    ),
    again
  );
}

function showUnsupported() {
  openOverlay(
    h(
      "div",
      { class: "modal" },
      h("h1", { text: "First person needs WebGL 2" }),
      h("p", { class: "lede", text: "The first-person view draws real 3D, and this browser didn't give it a WebGL 2 context. Current Safari, Chrome, Edge and Firefox all have it; check that hardware acceleration is on." }),
      h("div", { class: "cta" }, h("a", { class: "btn primary", href: "/qb/" }, "Play the main game"))
    )
  );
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
    `${Math.round(size.w * size.ratio * (st.scale || 1))}x${Math.round(size.h * size.ratio * (st.scale || 1))}  level ${governor.level + 1}/${LEVELS.length} (${quality()})  shadows ${st.shadow || "off"}`,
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

// Behind the first screen: a formation at the line, seen from the helmet.
function showPreview() {
  const weather = rollWeather(createRng(`daily:${dateKey}`));
  const game = createGame("daily", KNOBS, { dateKey, prebuilt: { scenarios: [], weather }, playbook: flow.currentBook() });
  const scenario = buildScenario(createRng(7), { down: 1, togo: 10, los: 35, ballX: CENTER_X }, KNOBS, { book: flow.currentBook() });
  app.preview = startSnap(game, scenario);
  app.theme = themeFor(game);
  app.eye = app.head = app.sacker = null;
  app.qbHidden = false;
  app.eyeOff = null;
  app.cut = true;
  previewDirty = true;
}

const deadOverlay = createStateOverlay();
const sidelineOverlay = createStateOverlay();

// One frame of the picture: aim the camera from his eyes, draw the world,
// and put the labels where the players ended up.
function draw(s, now, { ahead = 0, huddle = false, replay = false, tape = null, labels = true, dt = 1 / 60, preview = false } = {}) {
  const ser = isSituation() && app.game && app.game.sitGame ? app.game.sitGame.series : null;
  if (app.sitSnap) {
    const ss = app.sitSnap;
    sitSnapCamera(ss.kind, ss.t, ss.los, ss.ballX, cam);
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
      ballScale: ss.state.ball.state === "air" ? 1.5 : 1,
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
    sidelineCamera(!!(app.game && app.game.road), ser ? ser.los : s.los, cam);
    picture.aim(cam);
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
    });
    if (!preview && app.state && playersReady()) firstFrameState = app.state;
    app.cut = false;
    app.qbHidden = false;
    app.eyeOff = null;
    placeMarks(null, null);
    helmetEl.classList.add("off");
    return;
  }
  const helmet = view.mode === "helmet";
  viewCtx.eye = helmet ? app.eye : null;
  viewCtx.head = helmet ? app.head : null;
  viewCtx.sacker = helmet ? app.sacker : null;
  cameraOf(view, now / 1000, cam);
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
  if (hideQb) {
    hidden.add(s.qb.id);
    if (cam.y < s.qb.y - 0.25 && s.phase === "presnap") {
      for (const p of s.offense) {
        if (p !== s.qb && p.pos !== "OL" && p.id !== s.carrier && Math.hypot(p.x - cam.x, p.y - cam.y) < 0.95) hidden.add(p.id);
      }
    }
  }
  if (helmet && (s.phase === "air" || s.phase === "yac")) {
    for (const p of s.offense) if (p !== s.qb && p.id !== s.carrier && Math.hypot(p.x - cam.x, p.y - cam.y) < 1.3) hidden.add(p.id);
    for (const p of s.defense) if (Math.hypot(p.x - cam.x, p.y - cam.y) < 1.3) hidden.add(p.id);
  }
  const drawState = seriesDeadState(s, ser, replay, deadOverlay);
  const tele = replay && app.replay && app.replay.tele && app.replay.tele.length ? app.replay.tele : null;
  const ringKey = !replay && (s.drop.rpo || s.drop.option) && s.conflictId && (s.phase === "presnap" || (s.phase === "live" && s.ball.state === "held" && !s.qbPulled && s.t <= (s.drop.mesh || 0.7) + 0.15));
  const art = tele || ringKey ? { ...(tele ? { tele } : {}), ...(ringKey ? { keyDefender: s.conflictId } : {}) } : undefined;
  const wasCut = app.cut;
  if (wasCut || s.phase !== "live") nearLensMem.clear();
  const nearShifts = !replay && helmet && underCenter && s.phase === "live" && !s.qbRunner && !s.scramble ? clearNearLens(drawState, cam, nearLensMem, ahead, dt) : null;
  let out;
  try {
    out = picture.draw({ state: drawState, theme: app.theme, now: now / 1000, lead: ahead, huddle, replay, tape, cut: wasCut, eyes: helmet ? s.qb.id : undefined, eyesUp: view.over, hide: hidden.size ? hidden : undefined, lines: showLines(), ballScale: s.ball.state === "air" ? 1.5 : 1, art });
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

// Labels over the picture: the read numbers after the snap, the Mike at the
// line, the ring on an option or RPO's read defender. They sit over each
// man's helmet, wherever the world drew it.
const markPool = [];
function placeMarks(s, players) {
  let n = 0;
  const blockers = [];
  if (s && !app.replay && view.mode === "helmet" && canPass(s)) {
    for (const p of [...s.defense, ...s.offense]) {
      if (p === s.qb || p.readNum) continue;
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
  const maxY = Math.max(106, hStage - 120);
  const items = [];
  const pushItem = (cls, text, color, x, y) => items.push({ cls, text, color, x, y });
  const put = (id, cls, text, color, checkOccluded = false) => {
    const at = players.get(id);
    const pt = at && picture.screen(at.head[0], at.head[1], at.head[2] + 0.28);
    if (!pt) return;
    const fullCls = checkOccluded && occluded(pt) ? `${cls} far` : cls;
    pushItem(fullCls, text, color, clamp(pt.x, 28, maxX), clamp(pt.y, 106, maxY));
  };
  if (s && app.replay && app.replay.tele && app.replay.tele.length) {
    const teleMinX = 64;
    const teleMaxX = Math.max(teleMinX, w - 64);
    for (const m of app.replay.tele) {
      if (!m || !m.label) continue;
      const pt = picture.screen(m.x, m.y, m.label === "ball" ? 0.55 : 2.15);
      if (!pt) continue;
      pushItem("fp-mark tele", m.label, m.color || "#ffffff", clamp(pt.x, teleMinX, teleMaxX), clamp(pt.y, 106, maxY));
    }
    separateMarks(items, { minY: 106, maxY, gapX: 72, gapY: 24 });
  } else if (s && !app.replay && view.mode === "helmet") {
    if (s.phase === "presnap" && !app.huddle) {
      const showKey = (s.drop.rpo || s.drop.option) && s.conflictId;
      if (s.mikeId) put(s.mikeId, "fp-mark mike", showKey && s.conflictId === s.mikeId ? "MIKE · READ" : "MIKE");
      if (showKey && s.conflictId !== s.mikeId) put(s.conflictId, "fp-mark key", "READ");
    }
    if (s.phase === "live" && s.conflictId && s.ball.state === "held") put(s.conflictId, "fp-mark key", "READ");
    if (canPass(s)) {
      const focusId = mouseScheme() ? app.aimId : !s.drop.rpo && watchingSnap(s) ? null : s.qbEyes && s.qbEyes.id;
      for (const r of s.reads) {
        if (s.byId[r.id].status !== "blocking") put(r.id, r.id === focusId ? "fp-mark read on" : "fp-mark read", String(r.n), readColor(r.n), true);
      }
      const back = checkdownBack(s);
      if (back && !back.readNum) put(back.id, back.id === focusId ? "fp-mark read on" : "fp-mark read", "C", "#6b7890", true);
    }
    separateMarks(items, { minY: 106, maxY, gapX: 28, gapY: 28 });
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
}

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
  const dtReal = Math.min(0.1, gap / 1000);
  const t0 = performance.now();
  if (!document.hidden && !app.paused && !pendingCloseOverlay && governor.tick(gap)) applyScale();
  if (bench && !bench.done) autopilot(dtReal);
  let s = app.state;
  if (s && !app.paused && !pendingCloseOverlay) {
    if (app.sitSnap) {
      tickSitSnap(dtReal);
    } else {
      if (s.phase !== "dead" && !app.replay) {
        updateLook(dtReal);
        steerEyes(s);
      }
      // The scramble choice runs the game in slow motion while he picks.
      if (tickPocket(app.pocket, dtReal) || (app.pocket.mode === "choose" && s.phase !== "live")) {
        closeChoice(app.pocket);
        refreshAll();
      }
      const dt = dtReal * (s.phase === "live" ? app.pocket.scale : 1);
      flow.tick(dt, now);
      if (s.phase === "live" && s.bootPlanted && !s.scramble && !s.tucked && s.moveInput && s.moveInput.y < 0 && s.t >= s.drop.setTime + 1.8) {
        command(s, { type: "move", x: 0, y: 0 });
      }
      if (!app.replay) watchEyes(app.eyesWatch, app.state, dt);
    }
    // The teach tape takes the card and the buttons down while it plays, and
    // they come back when it ends.
    if (!!app.replay !== shownTape) {
      shownTape = !!app.replay;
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
    if (s.phase !== shownPhase) {
      const was = shownPhase;
      shownPhase = s.phase;
      if (was === "presnap" && s.phase === "live") {
        flow.pumpEvents();
        clearBark();
      }
      if (s.phase !== "presnap") playCard.close();
      if (s.phase === "dead") {
        app.deadAt = now;
        deadPhaseAt = now;
        if (isSack(s)) {
          clearBark();
          focusChip.hidden = true;
          app.focusShown = null;
          reticle.classList.remove("on");
          tickPressure(s);
          rhythm.hidden = true;
        }
      }
      refreshAll();
    }
    const sackHeld = isSackHold(s, now);
    if (sackHeld !== shownSackHold) {
      shownSackHold = sackHeld;
      if (!sackHeld) releaseSackHud();
      refreshAll();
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
  if (!s && app.preview && picture && paint && previewDirty && (clock.manual || playersReady())) {
    previewDirty = false;
    viewCtx.qbX = app.preview.qb.x;
    viewCtx.qbY = app.preview.qb.y;
    viewCtx.mouseLook = false;
    updateView(view, app.preview, viewCtx, 0);
    draw(app.preview, now, { labels: false, dt: 0, preview: true });
  }
  if (s && picture) {
    // Seconds since the last simulation step, as the main game passes it:
    // the world draws the players and the ball that far on, and so does his eye.
    const ahead = app.replay ? 0 : flow.lead;
    const k = app.flow && s.phase === "presnap" && !app.sitSnap && !app.sideline ? lineProgress(app.flow) : 1;
    if (k === 1 && prevLineK < 0.95) {
      view.snapped = true;
      app.cut = true;
      app.eye = app.head = app.sacker = null;
      app.qbHidden = false;
      app.eyeOff = null;
    }
    prevLineK = k;
    if (k < 1) placeHuddle(s, k);
    const deadFor = app.deadAt !== null && s.phase === "dead" ? (now - app.deadAt) / 1000 : 0;
    const ds = app.replay ? replayState(s) : s;
    viewCtx.qbX = s.qb.x + s.qb.vx * ahead;
    viewCtx.qbY = s.qb.y + s.qb.vy * ahead;
    viewCtx.mouseLook = mouseScheme();
    viewCtx.ball[0] = s.ball.x ?? s.qb.x;
    viewCtx.ball[1] = s.ball.y ?? s.qb.y;
    viewCtx.ball[2] = s.ball.z ?? 1.5;
    viewCtx.deadFor = app.replay ? 0 : deadFor;
    viewCtx.calm = reduceMotion.matches;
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
    if (!app.sitSnap && !app.sideline) updateView(view, ds, viewCtx, held ? 0 : dtReal);
    if (pendingCloseOverlay && revealWait > 0) {
      revealWait--;
    } else if (paint && (!pendingCloseOverlay || playersReady()) && (!app.paused || previewDirty || pendingCloseOverlay)) {
      previewDirty = false;
      draw(ds, now, { ahead, huddle: k < 1, replay: !!app.replay, tape: flow.tape, dt: held ? 0 : dtReal });
      if (pendingCloseOverlay) {
        if (ui.dirty) flushUI();
        if (stageReady()) closeOverlay();
      }
    }
    if (k < 1) restorePlayers(s);
  }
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

function initPicture({ preview = true } = {}) {
  if (pictureReady) return true;
  if (pictureFailed) return false;
  if (pictureTimer) {
    clearTimeout(pictureTimer);
    pictureTimer = 0;
  }
  picture = createPicture(canvas, {
    antialias: params.get("aa") !== "0",
    players: params.get("players") === "drawn" ? "drawn" : undefined,
    motion: params.get("motion") === "eased" ? "eased" : undefined,
  });
  governor.level = fixedLevel ?? (quality() === "auto" ? (picture && picture.software ? LEVELS.length - 1 : 0) : QUALITY_LEVEL[quality()] ?? 0);
  if (window.qbFp) window.qbFp.picture = picture;
  applyScale();
  if (!picture) {
    pictureFailed = true;
    showUnsupported();
    return false;
  }
  pictureReady = true;
  // If the browser takes the 3D context away there is nothing to draw with.
  picture.onLost(() => showUnsupported());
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
