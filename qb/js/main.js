import { leadPoint, motionPath } from "./sim/engine.js";
import { createRng } from "./sim/rng.js";
import { CENTER_X } from "./sim/field.js";
import { KNOBS } from "./sim/knobs.js";
import { createGame, startSnap, buildScenario, todayKey, dailyNumber, gameGrade } from "./sim/game.js";
import { CONCEPTS, TERMINOLOGIES, fitPlayName } from "./sim/offense.js";
import { COVERAGES } from "./sim/defense.js";
import { buildRoutePath, HOT_ROUTE_OPTIONS, ROUTES } from "./sim/routes.js";
import { passerRating, bandOf, playText, dayCeiling } from "./sim/grading.js";
import { createCamera, cameraGoal, easeCamera, unproject, project, updateBasis, render, cheer, prepareTheme, initLook, lookValue, setLook, CREDITS, bodyOf, lookNote } from "./look.js";
import { resolveTheme, TEAMS, TEAM_KEYS, PLAYBOOK_TEAMS, KICKOFFS, situationRoad } from "./render/teams.js";
import { scoreBugTeams, quarterText, yardsText, cheerAfter, bannerY } from "./ui/broadcast.js";
import { h, kbd, clear } from "./ui/dom.js";
import { SLOW_BUILD_MS, slowBuildSheet } from "./ui/slow-build.js";
import { rhythmBar } from "./ui/rhythm-bar.js";
import { situationCard, callCard, readCard, progressionCard, resultCard, receiverButtons, situationLine, routeName, weatherLabel, recallBlock, wristBlock } from "./ui/panels.js";
import { createOracle } from "./app/oracle-client.js";
import { createAudio } from "./ui/audio.js";
import { createGameEvents, EV } from "./app/game-events.js";
import { wireSound } from "./app/sound-wiring.js";
import { lineProgress } from "./app/call-flow.js";
import { createSnapFlow, mark, checkdownBack, snapArmed } from "./app/snap-flow.js";
import { MAX_FG_DIST, fieldGoal } from "./sim/series.js";
import { SITUATIONS } from "./sim/situations.js";
import { createSituationsController } from "./app/situations-flow.js";
import { situationScorebug, updateSituationClockHud, situationSideCard, situationNeed, situationClockTools, situationSummaryModal } from "./ui/situations-ui.js";
import { shippedFirstSnap, hasShippedDay } from "./app/first-snaps.js";
import { BRAND } from "./brand.js";
import * as tv from "./broadcast.js";
import { teamLook, byId as situationWords } from "./situation-words.js";
import { visionFor, updateMemory } from "./sim/vision.js";
import { PLAYBOOKS, PLAYBOOK_ORDER } from "./sim/playbooks.js";
import { createTendencies } from "./app/tendencies.js";
import { codeFor } from "./sim/audible-codes.js";
import { comparisonSection } from "./ui/comparison.js";

const audio = createAudio();
const events = createGameEvents();
const gameSound = wireSound(events, audio);
document.title = `${BRAND.name}: ${BRAND.tagline}`;
document.querySelector("[data-brand-name]").textContent = BRAND.wordmark;
document.querySelector("[data-brand-mark]").textContent = BRAND.mark;
document.querySelector("[data-brand-link]").setAttribute("aria-label", `${BRAND.name} home`);

const $ = (sel) => document.querySelector(sel);
const canvas = $("[data-canvas]");
// Opaque, low-latency canvas: the compositor never blends it with the page.
const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
const stage = $("[data-stage]");
const panel = $("[data-panel]");
const strip = $("[data-strip]");
const actions = $("[data-actions]");
const overlay = $("[data-overlay]");
const hudTl = $("[data-hud-tl]");
const hudTr = $("[data-hud-tr]");
const hudCenter = $("[data-hud-center]");
const bark = $("[data-bark]");
const rhythm = $("[data-rhythm]");
const rhythmTrack = $("[data-rhythm-track]");
const rhythmNow = $("[data-rhythm-now]");
const dots = $("[data-dots]");
const tapeCaption = $("[data-tape]");
const keyline = $("[data-keyline]");
const radio = $("[data-radio]");
const radioText = $("[data-radio-text]");
const radioMeta = $("[data-radio-meta]");
const lowerThird = $("[data-lower]");
const sitStrap = $("[data-sit-strap]");

const STORE = "qb-game:v1";
// Settings that no longer exist (difficulty levels, the 25-second clock)
// are dropped from older saves.
const RETIRED_PREFS = ["diff", "fastClock"];
const prefs = loadPrefs();
initLook({ stage, canvas, prefs, savePrefs, notice: true });
const tendencies = createTendencies();

const app = {
  game: null,
  state: null,
  scenario: null,
  knobs: null,
  cam: createCamera(),
  huddle: false,
  paused: true,
  frames: [],
  replay: null,
  hoverId: null,
  eventsSeen: 0,
  lastPhase: null,
  lastEntry: null,
  menu: null,
};

// ---------------------------------------------------------------- setup

function loadPrefs() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORE)) || {};
  } catch {
    saved = {};
  }
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) saved = {};
  if (RETIRED_PREFS.some((k) => k in saved)) {
    for (const k of RETIRED_PREFS) delete saved[k];
    try {
      localStorage.setItem(STORE, JSON.stringify(saved));
    } catch {
      /* private mode */
    }
  }
  return saved;
}

function savePrefs() {
  try {
    localStorage.setItem(STORE, JSON.stringify(prefs));
  } catch {
    /* private mode */
  }
}

// Render scale drops a step when frames keep running long (phones, throttled
// CPUs) and climbs back when there's headroom; full scale is the screen's
// device pixels, up to 2x.
const QUALITY = [1, 0.8, 0.66, 0.5];
// High-density phones start a step down: the extra pixels aren't visible at arm's length.
let quality = (window.devicePixelRatio || 1) >= 2 && Math.min(screen.width, screen.height) < 700 ? 1 : 0;
function resize() {
  const r = stage.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2) * QUALITY[quality];
  // Never zero: a stage with no size yet would leave the picture a canvas it can't draw from.
  app.W = Math.max(1, r.width);
  app.H = Math.max(1, r.height);
  canvas.width = Math.max(1, Math.round(app.W * dpr));
  canvas.height = Math.max(1, Math.round(app.H * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  app.dpr = dpr;
}
window.addEventListener("resize", resize);

// The score and clock bugs, in canvas pixels: pre-snap routes stop short of them.
const hudBugs = [$("[data-hud-tl]"), $("[data-hud-tr]")];
// Everything over the picture that a label keeps off.
const hudOver = [...hudBugs, sitStrap, radio, lowerThird, tapeCaption, bark];
function measureHud() {
  const st = stage.getBoundingClientRect();
  stage.style.setProperty("--clock-w", `${Math.ceil(hudBugs[1].offsetWidth)}px`);
  app.hud = hudBugs
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width && r.height)
    .map((r) => ({ x0: r.left - st.left, x1: r.right - st.left, y1: r.bottom - st.top }));
  app.hudBoxes = hudOver
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width && r.height)
    .map((r) => ({ x1: r.left - st.left, y1: r.top - st.top, x2: r.right - st.left, y2: r.bottom - st.top }));
}
const hudObserver = new ResizeObserver(measureHud);
for (const el of hudOver) hudObserver.observe(el);
hudObserver.observe(stage);
// How tall the tip is, so the captions over it on a wide screen clear it.
new ResizeObserver(() => stage.style.setProperty("--tip-h", `${Math.ceil(strip.offsetHeight)}px`)).observe(strip);
// The stage changes size when the helper panel slides away; the canvas
// stretches during the slide and re-renders at full sharpness once it settles.
let resizeTimer = null;
new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const r = stage.getBoundingClientRect();
    if (Math.round(r.width) !== Math.round(app.W) || Math.round(r.height) !== Math.round(app.H)) resize();
  }, 120);
}).observe(stage);
const gameEl = $("main.game");

const dateKey = todayKey();

// ---------------------------------------------------------------- game flow

const sitHooks = {
  onBeforeSnap: () => sitCtrl && sitCtrl.onBeforeSnap(),
  tickPresnap: (dt) => sitCtrl && sitCtrl.tickPresnap(dt),
  applyCommandCost: (d) => sitCtrl && sitCtrl.applyCommandCost(d),
  onSnapCompleted: (e) => sitCtrl && sitCtrl.onSnapCompleted(e),
};

const oracle = createOracle({ recover: true });
const flow = createSnapFlow({
  app,
  events,
  oracle,
  sitHooks,
  // The Daily's first snap shipped for the date (first-snaps.js): the game starts on it or on the worker's, whichever is first.
  shippedFirst: (day, book) => shippedFirstSnap(day, book),
  prefs,
  savePrefs,
  tendencies,
  dateKey,
  ui: {
    refresh: () => refreshAll(),
    closeMenu: () => closeMenu(),
    loading: (text) => showLoading(text),
    loaded: () => closeOverlay(),
    gameReady: (game) => gameReady(game),
    summary: () => showSummary(),
    shareText: (game) => shareText(game),
    snapStarting: () => {
      keyWait = 0;
      hudCenter.hidden = true;
      tapeCaption.hidden = true;
      lowerThird.hidden = true;
    },
    snapStarted: () => easeCamera(app.cam, camGoal(app.state, app.huddle), 0, true),
    bark: (text) => showBark(text),
    banner: (text, tone) => showBanner(text, tone),
    shake: (amount) => shake(amount),
    cheer: (level) => (cheer.level = level),
    lowerThird: (entry) => showLowerThird(entry),
    dots: () => buildDots(),
    replayStarted: () => (lowerThird.hidden = true),
    cutToTape: () => (app.cutCam = true),
    replayEnded: () => {
      app.cutCam = true;
      if (app.lastEntry && app.state && app.state.phase === "dead" && !(isSituation() && (app.game.recap || app.game.specialResult))) lowerThird.hidden = false;
    },
    tape: (beat) => {
      if (beat) clear(tapeCaption).append(h("b", { text: beat.title }), beat.text);
      tapeCaption.hidden = !beat;
    },
    radio: {
      call: (f) => showRadio(f.script.lines, f.lineReplay ? "Replay" : f.replaying ? "Replay · clock held" : "Coordinator", false),
      relay: (f) => showRadio(f.relay.lines, "QB · huddle", true),
      said: (n) => {
        const kids = radioText.children;
        for (let i = 0; i < kids.length; i++) kids[i].classList.toggle("said", i < n);
      },
      cut: () => {
        radio.classList.add("cut");
        radioText.append(h("span", { class: "rw rw-cut", text: "radio off at 15" }));
      },
      hide: () => (radio.hidden = true),
    },
  },
});
const { currentBook, buildDaily, newGame, nextSnap, act, replayTheCall, skipAhead, skipFilm, doSnap, throwTo, startReplay, stopReplay } = flow;
app.recallPick = flow.recallPick;
app.wristPick = flow.wristPick;

const sitCtrl = createSituationsController({
  app,
  flow,
  prefs,
  ui: {
    refresh: () => refreshAll(),
    closeMenu: () => closeMenu(),
    gameReady: (game) => gameReady(game),
    bark: (text) => showBark(text),
    banner: (text, tone) => showBanner(text, tone),
    lowerThird: (entry) => showLowerThird(entry),
    hideLowerThird: () => (lowerThird.hidden = true),
    radio: { hide: () => (radio.hidden = true) },
    situationSummary: () => showSituationSummary(),
  },
});
const isSituation = () => !!(app.game && app.game.mode === "situation");
const conceptLabel = (s, k) => fitPlayName((s && s.book && s.book.conceptNames && s.book.conceptNames[k]) || CONCEPTS[k].name, { formation: s && s.formation });

// Team colors and kickoff for the broadcast: real situation teams (including
// historical franchises like STL) in Situations mode, or the playbook coach's
// team unless the player picked one.
function themeFor(game) {
  if (game && game.mode === "situation" && game.situation) {
    return resolveTheme({
      team: game.situation.offense,
      opponent: game.situation.defense,
      playbook: currentBook(),
      seedKey: game.situation.id,
      kickoff: prefs.kickoff,
      weather: game.weather,
      road: !!game.road,
    });
  }
  return resolveTheme({ team: prefs.team, playbook: currentBook(), seedKey: game.seedKey, kickoff: prefs.kickoff, weather: game.weather, road: !!game.road });
}

const showTag = () => h("b", { text: BRAND.wordmark });
const ourLook = (theme) => teamLook(theme.road ? theme.away : theme.home);

function previewGame() {
  return createGame("daily", KNOBS, { prebuilt: { scenarios: [], weather: null }, playbook: currentBook() });
}

function refreshPreview() {
  const pg = previewGame();
  const preview = buildScenario(createRng(7), { down: 1, togo: 10, los: 35, ballX: CENTER_X }, KNOBS, { book: currentBook() });
  app.preview = startSnap(pg, preview);
  if (!app.game) {
    app.theme = themeFor(pg);
    prepareTheme(app.theme);
  }
}

function previewSituation(sit) {
  if (!sit) {
    app.sitPreview = null;
    app.sitTheme = null;
    if (app.theme) prepareTheme(app.theme);
    return;
  }
  const pg = previewGame();
  const st = sit.start;
  const preview = buildScenario(createRng(sit.id), { down: st.down, togo: st.togo, los: st.los, ballX: CENTER_X }, KNOBS, { book: currentBook() });
  app.sitPreview = startSnap(pg, preview);
  // Keep the day's light while browsing so Gameday doesn't recompile shaders between rows.
  app.sitTheme = resolveTheme({
    team: sit.offense,
    opponent: sit.defense,
    playbook: currentBook(),
    seedKey: sit.id,
    kickoff: app.theme ? app.theme.time : prefs.kickoff,
    road: situationRoad(sit),
  });
  prepareTheme(app.sitTheme);
}

function gameReady(game) {
  if (!prefs.seenIntro) {
    prefs.seenIntro = true;
    savePrefs();
  }
  app.theme = themeFor(game);
  prepareTheme(app.theme);
  coached = prefs.coach && (prefs.coachedGames || 0) < COACHED_GAMES ? { game, snapped: false } : null;
  closeOverlay();
  buildDots();
}

let slowTimer = null;
let onLeaveSlow = null;
let keyWait = 0;
function showLoading(text) {
  clearTimeout(slowTimer);
  const leave = () => {
    flow.stopWaiting();
    showMenu();
  };
  const graphic = tv.loading({ tag: showTag(), text, cancel: leave });
  openOverlay(tv.page(app.theme ? tv.wear(graphic, ourLook(app.theme)) : graphic), { name: "loading", onClose: leave });
  slowTimer = setTimeout(() => app.overlayName === "loading" && showSlowBuild(text), SLOW_BUILD_MS);
}

// The build should be here by now. It still may be (the sheet goes when it lands), but he isn't held to it.
function showSlowBuild(text, { onRetry = null, onLeave = () => flow.stopWaiting(), onClose = () => showMenu() } = {}) {
  const retry = () => {
    flow.drawHere();
    if (onRetry) onRetry();
    else showLoading(text);
  };
  const { sheet, again } = slowBuildSheet({ tv, text, onTryAgain: retry, onMenu: () => showMenu(), onClose });
  sheet.querySelector(".tv-done")?.remove();
  openOverlay(tv.page(sheet), { name: "slow", onClose, go: retry });
  onLeaveSlow = onLeave;
  again.focus({ preventScroll: true });
}

// The broadcast lower third: what just happened, without scrolling.
function showLowerThird(entry) {
  const r = entry.result;
  const s = app.state;
  const tgt = s.throwInfo && s.throwInfo.targetId ? s.byId[s.throwInfo.targetId] : null;
  const what = entry.twoPt
    ? entry.twoPt.good
      ? "2-Pt Good"
      : "2-Pt No Good"
    : s.result.td
      ? "Touchdown"
      : { complete: "Complete", incomplete: "Incomplete", int: "Intercepted", sack: "Sacked", scramble: "Scramble", run: "Run", delay: "Delay of game" }[r.kind] || r.kind;
  const yards = r.kind === "incomplete" || r.kind === "int" ? "" : yardsText(r.yards);
  const g = entry.grade;
  clear(lowerThird).append(
    h("span", { class: `lt-grade g-${mark(g.play)}`, text: playText(g.play) }),
    h("span", { class: "lt-main" }, h("b", { text: what }), tgt && r.kind !== "sack" ? ` · ${tgt.label}` : "", yards ? h("span", { class: "lt-yds", text: ` ${yards}` }) : ""),
    entry.firstDown && !s.result.td && !entry.twoPt ? h("span", { class: "lt-tag", text: "1st down" }) : g.gradedAsRead && r.kind !== "complete" ? h("span", { class: "lt-tag soft", text: "Right read" }) : g.label ? h("span", { class: "lt-tag soft", text: g.label }) : null
  );
  lowerThird.hidden = false;
  animateIn(lowerThird, true);
}

// The caption: the coordinator's call on the radio, then the QB's relay in
// the huddle, word by word as it's spoken.
function showRadio(lines, meta, relay) {
  clear(radioText).append(...lines.map((l) => h("span", { class: `rw rw-${l.kind}`, text: l.text })));
  radioMeta.textContent = meta;
  radio.classList.remove("cut");
  radio.classList.toggle("relay", relay);
  radio.hidden = false;
}

// A short camera jolt on big hits; off with reduced motion.
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
function shake(amount) {
  if (!reduceMotion.matches) app.shake = Math.max(app.shake || 0, amount);
}

function showBanner(text, tone) {
  clear(hudCenter).append(h("div", { class: `big ${tone || ""}`, text }));
  hudCenter.hidden = false;
  place2dBanner();
  clearTimeout(app.bannerTimer);
  app.bannerTimer = setTimeout(() => (hudCenter.hidden = true), 1400);
}

// The 2D look's banner: clear of the bugs, the toast and the men at the ball.
function place2dBanner() {
  const big = hudCenter.firstElementChild;
  if (document.documentElement.dataset.look === "gameday" || !app.state || !big) return;
  const st = stage.getBoundingClientRect();
  const r = big.getBoundingClientRect();
  const size = r.height || 60;
  const x0 = r.left - st.left;
  const x1 = r.right - st.left;
  const boxes = [...(app.hudBoxes || [])];
  if (!bark.hidden) {
    const b = bark.getBoundingClientRect();
    boxes.push({ x1: b.left - st.left, y1: b.top - st.top, x2: b.right - st.left, y2: b.bottom - st.top });
  }
  let top = 0;
  const keep = [];
  for (const b of boxes) {
    if (b.x2 < x0 || b.x1 > x1) continue;
    if (b.y1 < app.H / 2) top = Math.max(top, b.y2);
    else keep.push({ top: b.y1, bottom: b.y2 });
  }
  const s = app.state;
  for (const p of [...s.offense, ...s.defense]) {
    if (Math.hypot(p.x - s.ball.x, p.y - s.ball.y) > 4) continue;
    const b = bodyOf(p.id);
    if (!b || b.head.x < x0 - 20 || b.head.x > x1 + 20) continue;
    keep.push({ top: Math.min(b.head.y, b.foot.y) - 8, bottom: Math.max(b.head.y, b.foot.y) + 8 });
  }
  const y = bannerY({ h: app.H, top, bottom: 72, size, keep, gap: 8 });
  hudCenter.style.placeItems = "start center";
  big.style.marginTop = `${Math.round(y - size / 2)}px`;
}

function buildDots() {
  clear(dots);
  const g = app.game;
  const r = $("[data-rating]");
  if (!g || g.mode !== "daily") {
    if (r) r.hidden = true;
    return;
  }
  for (let i = 0; i < g.total; i++) {
    const s = g.snaps[i];
    dots.append(h("span", { class: s ? `g-${mark(s.grade.play)}` : i === g.index ? "current" : "" }));
  }
  r.hidden = !g.snaps.length;
  $("[data-rating-val]").textContent = passerRating(g.stats).toFixed(1);
}

// ---------------------------------------------------------------- UI refresh

// UI updates are batched and run right after the next paint, so input
// handlers return immediately and the field responds in the same frame.
const ui = { dirty: false, phaseKey: "" };
function refreshAll() {
  ui.dirty = true;
  // A slow first frame shouldn't hold the HUD back.
  if (!ui.timer) ui.timer = setTimeout(() => ((ui.timer = null), flushUI()), 120);
}

function flushUI() {
  if (!ui.dirty) return;
  ui.dirty = false;
  const key = phaseKey();
  const changed = key !== ui.phaseKey;
  ui.phaseKey = key;
  refreshPanel(changed);
  refreshActions(changed);
  refreshStrip();
  refreshHud();
  refreshLayout();
  syncSide();
}

// The side panel says when there is more of it below its edge.
function syncSide() {
  panel.classList.toggle("cut-off", panel.scrollHeight - panel.clientHeight - panel.scrollTop > 12);
}
panel.addEventListener("scroll", syncSide, { passive: true });
panel.addEventListener("toggle", syncSide, true);

// Broadcast mode: once the huddle breaks, the helper panel goes away and the
// field takes the room. A QB at the line has the call he heard, the defense,
// the score bug and the play clock. The panel comes back after the play.
function refreshLayout() {
  const s = app.state;
  const sitMode = isSituation();
  const ser = sitMode && app.game.sitGame ? app.game.sitGame.series : null;
  const pendingTryChoice = !!(ser && ser.pendingTry && !app.game.pendingTwoPt);
  const holdPanel = sitMode && (app.game.recap || app.game.specialResult || pendingTryChoice || (ser && ser.over));
  const live = !holdPanel && s && (s.phase === "presnap" ? !app.huddle : s.phase !== "dead");
  gameEl.classList.toggle("broadcast", !!live);
  gameEl.classList.toggle("is-situation", sitMode);
  gameEl.classList.toggle("is-dead", !!s && s.phase === "dead" && !app.replay);
  gameEl.classList.toggle("is-tape", !!app.replay);
}

function phaseKey() {
  const s = app.state;
  if (!s) return "";
  const p = s.phase === "air" || s.phase === "yac" ? "thrown" : s.phase;
  const stage = p === "presnap" && app.flow ? app.flow.stage + (app.flow.replaying ? "r" : "") : "";
  const ser = isSituation() && app.game.sitGame ? app.game.sitGame.series : null;
  const sitKey = isSituation()
    ? `:${app.game.recap ? "r" : ""}${app.game.specialResult ? "s" : ""}${app.game.pendingTwoPt ? "2" : ""}${ser && ser.pendingTry && !app.game.pendingTwoPt ? "t" : ""}${ser && ser.over ? "o" : ""}`
    : "";
  return `${s.setup.seed}:${p}:${app.huddle}:${stage}${sitKey}:${app.replay ? "tape" : ""}`;
}

function animateIn(el, on) {
  if (!on) return;
  el.classList.remove("enter");
  void el.offsetWidth;
  el.classList.add("enter");
}

function refreshPanel(changed) {
  const s = app.state;
  if (!s) return;
  const frag = [];
  if (isSituation()) {
    const showGrade = s.phase === "dead" && !!app.lastEntry && !app.game.recap && !app.game.specialResult;
    frag.push(situationSideCard(app.game, { compact: showGrade }));
    if (showGrade) {
      frag.push(resultCard(app, app.lastEntry));
    } else if (!app.game.recap && !app.game.specialResult) {
      frag.push(situationCard(app));
      if (s.phase === "presnap") {
        frag.push(callCard(app));
        if (!(app.huddle && app.recall && app.recall.hidden)) frag.push(progressionCard(app));
      } else frag.push(progressionCard(app));
      frag.push(readCard(app, false));
    }
    clear(panel).append(...frag);
    animateIn(panel, changed);
    return;
  }
  if (s.phase === "dead" && app.lastEntry) {
    frag.push(resultCard(app, app.lastEntry), driveCard());
  } else {
    frag.push(situationCard(app));
    if (s.phase === "presnap") {
      frag.push(callCard(app));
      if (!(app.huddle && app.recall && app.recall.hidden)) frag.push(progressionCard(app));
    } else frag.push(progressionCard(app));
    const firstLook = !app.game.snaps.length;
    frag.push(readCard(app, firstLook && s.phase === "presnap"));
  }
  clear(panel).append(...frag);
  animateIn(panel, changed);
}

const dayName = (g) => (!g.options || !g.options.dateKey || g.options.dateKey === dateKey ? "Today" : `Daily No. ${dailyNumber(g.options.dateKey)}`);

function driveCard() {
  const g = app.game;
  const s = g.stats;
  const line = `${s.comp}/${s.att}, ${Math.round(s.yds)} yds, ${s.td} TD, ${s.ints} INT · rating ${passerRating(s).toFixed(1)}`;
  const grade = gameGrade(g);
  return h("div", { class: "card" }, h("h3", { text: `${dayName(g)} · snap ${g.index} of ${g.total}` }), grade !== null ? h("p", {}, "Grade ", h("b", { text: grade.toFixed(1) }), ` · ${bandOf(grade)}`) : null, h("p", { class: "sub", text: line }));
}

const btn = (label, keys, fn, cls = "", disabled = false) => h("button", { class: `btn ${cls}`, type: "button", onclick: fn, disabled }, label, keys ? kbd(...keys) : null);

// The snap button at this moment. The button, the tip over it and the key line all read it here, so they say the same thing.
function snapCue(s) {
  // After a call at the line, while the answer key under it is made, a press waits for it (snap-flow.js keyUnderCalls).
  const keying = flow.keyPending() ? app.keying : null;
  // Pressed while a called shift or motion runs, the huts wait for it (engine.js "hut").
  const armed = snapArmed(s) || !!(keying && keying.huts >= s.snapCount - s.huts);
  if (armed) return { armed, huts: 0, label: keying ? "Snap armed: reading your call" : "Snap armed: after the motion", tip: keying ? "The snap is armed. It goes when your call is in." : "The snap is armed. It goes when the motion is done." };
  const huts = s.snapCount - s.huts - (keying ? keying.huts : s.queuedHuts || 0);
  const label = s.silent ? "Snap (silent count)" : huts > 1 ? "Hut (on two)" : s.snapCount === 2 ? "Hut: snap it" : "Snap";
  const tip = huts > 1 ? "Count the safeties, find the pressure, then hut twice." : s.snapCount === 2 ? "One more hut and the ball is snapped." : "Count the safeties, find the pressure, then snap.";
  return { armed, huts, label: keying ? "Reading your call…" : label, tip };
}

function refreshActions(changed) {
  const s = app.state;
  if (!s) return;
  const out = [];
  const g = app.game;
  if (isSituation()) {
    const info = sitCtrl.availableActions();
    if (info && (info.recap || info.pendingTry || (info.series && info.series.over))) {
      const sitBtns = situationClockTools(sitCtrl, { phase: s.phase });
      if (sitBtns) out.push(...sitBtns);
      clear(actions).append(...out);
      animateIn(actions, changed);
      return;
    }
  }
  if (s.phase === "presnap" && app.huddle) {
    const f = app.flow;
    if (f.stage === "recall") out.push(app.recall ? recallBlock(app) : wristBlock(app));
    const huddleBtns = [];
    if (f.stage === "call" || f.stage === "relay") huddleBtns.push(btn(f.afterReplay === "recall" ? "Back to relaying it" : "Skip to the line", ["Space"], () => skipAhead(), "primary"));
    else if (f.stage === "break") huddleBtns.push(btn("Ready, break!", null, null, "primary", true));
    if (f.stage !== "break") huddleBtns.push(btn(f.replaying ? "Replaying…" : "Hear the call again", ["R"], () => replayTheCall(), "ghost", f.replaying));
    if (isSituation()) {
      if (huddleBtns.length) out.push(h("div", { class: "dock-main" }, ...huddleBtns));
      const sitTools = situationClockTools(sitCtrl, { phase: "presnap" });
      if (sitTools) out.push(...sitTools);
    } else {
      if (huddleBtns[0]) out.push(huddleBtns[0]);
      if (huddleBtns[1]) out.push(h("div", { class: "tools" }, huddleBtns[1]));
    }
  } else if (s.phase === "presnap") {
    const { label, armed } = snapCue(s);
    const snapBtn = btn(label, ["Space"], () => doSnap(), armed ? "primary on" : "primary", armed);
    const tools = [];
    if (!s.headsetCut) tools.push(btn(s.killed ? "Killed" : `Kill: ${conceptLabel(s, s.killConcept)}`, ["K"], () => act({ type: "kill" }), s.killed ? "on" : "", s.killed));
    tools.push(btn(s.audibled ? "Audibled" : "Audible", ["A"], (e) => openAudibles(e), s.audibled ? "on" : "", !!s.audibled));
    tools.push(btn("More", null, (e) => openMoreTools(e), "ghost"));
    if (isSituation()) {
      out.push(h("div", { class: "dock-main" }, snapBtn, ...tools));
      const sitTools = situationClockTools(sitCtrl, { phase: "presnap" });
      if (sitTools) out.push(...sitTools);
    } else {
      out.push(snapBtn, h("div", { class: "tools" }, tools));
    }
  } else if (app.runFilm) {
    out.push(btn("Skip the run", ["Space"], () => skipFilm(), "primary"));
  } else if (s.phase === "air" || s.phase === "yac") {
    const tgt = s.throwInfo && s.throwInfo.targetId ? s.byId[s.throwInfo.targetId] : null;
    out.push(h("p", { class: "dock-note", text: s.phase === "air" ? (tgt ? `Ball in the air to ${tgt.label}` : "Ball in the air") : "Ball carrier running" }));
  } else if (s.phase === "live") {
    if (s.reads.length && !s.noPass) out.push(receiverButtons(app, (id) => throwTo(id)));
    const extra = [];
    const back = checkdownBack(s);
    if (back && !s.reads.some((r) => r.id === back.id) && !s.noPass) extra.push(btn(`Check down: ${back.label}`, ["C"], () => throwTo(back.id)));
    if (s.drop.option && !s.qbPulled) extra.push(btn("Keep it", ["Space"], () => act({ type: "keep" }), "primary"));
    if ((s.drop.option || (s.drop.rpo && !s.drop.run)) && !s.qbPulled) extra.push(btn("Give", ["G"], () => act({ type: "give" })));
    if (!s.noPass) extra.push(btn("Throw it away", ["T"], () => act({ type: "throwAway" })));
    if (extra.length) out.push(h("div", { class: "tools" }, extra));
    if (!out.length && s.drop.run) out.push(h("p", { class: "dock-note", text: "Run play: the back has it." }));
  } else if (s.phase === "dead" && app.replay) {
    out.push(btn("Stop the tape", ["R"], () => stopReplay(), "primary"));
  } else if (s.phase === "dead" && !isSituation() && !app.lastEntry && s.result && s.result.kind === "delay") {
    out.push(btn("Replay the down", ["Space"], () => nextSnap(), "primary"));
  } else if (s.phase === "dead") {
    if (isSituation()) {
      if (g.over) out.push(btn("See summary", ["Space"], () => showSituationSummary(), "primary"));
      else {
        const info = sitCtrl.availableActions();
        const nr = info && info.nextRunoff;
        const nextLabel = nr
          ? nr.expires
            ? "Next snap · clock expires!"
            : nr.hitsTwoMin
              ? "Next snap · 2MW"
              : `Next snap · -${nr.seconds}s`
          : "Next snap";
        const nextCls = nr && nr.expires && info.timeout ? "" : "primary";
        const mainBtns = [btn(nextLabel, ["Space"], () => sitCtrl.nextSnap(), nextCls)];
        if (app.lastEntry) mainBtns.push(btn("Teach tape", ["R"], () => startReplay(), "ghost"));
        out.push(h("div", { class: "dock-main" }, ...mainBtns));
        const sitTools = situationClockTools(sitCtrl, { phase: "dead" });
        if (sitTools) out.push(...sitTools);
      }
    } else {
      out.push(g.over ? btn("See your day", ["Space"], () => showSummary(), "primary") : btn("Next snap", ["Space"], () => nextSnap(), "primary"));
      out.push(btn("Teach tape", ["R"], () => startReplay(), "ghost"));
    }
  }
  clear(actions).append(...out);
  animateIn(actions, changed);
}

// Rarely-needed line tools live behind "More".
function openMoreTools(ev) {
  const s = app.state;
  if (app.menu && app.menuKind === "more") return closeMenu();
  closeMenu();
  app.menuKind = "more";
  const items = [h("b", { text: "At the line" })];
  const add = (label, sub, fn, key, off = false) => items.push(h("button", { type: "button", disabled: off, onclick: (e) => (closeMenu(), fn(e)) }, key ? kbd(key) : null, label, sub ? h("small", { text: sub }) : null));
  add("Hard count", s.silent ? "not on a silent count" : "can make them show their hand", () => act({ type: "hardCount" }), "H", !!s.silent);
  add("Dummy call", "can make them show the real look", () => act({ type: "dummy" }), "D");
  add("Hear the call again", "the play clock keeps running", () => replayTheCall(), "R");
  add("Hot route", "pick a receiver, then his route", (e) => openHotRoute(e), "F");
  add(s.maxProtect ? "Back to the called protection" : "Max protect", "backs and tight ends stay in", () => maxProtect(), "P");
  items.push(h("b", { text: `${touchOnly() ? "Tap" : "Click"} a receiver on the field for a hot route.` }));
  placeMenu(h("div", { class: "menu" }, items), ev);
}

// Popovers sit inside the field, clamped by their real size so nothing clips.
function placeMenu(m, ev, atPointer = false, beside = null) {
  const r = stage.getBoundingClientRect();
  m.setAttribute("role", "menu");
  m.setAttribute("aria-label", m.firstElementChild ? m.firstElementChild.textContent : "Choices");
  for (const b of m.querySelectorAll("button")) b.setAttribute("role", "menuitem");
  stage.append(m);
  // Under the score and clock bugs when they are along the top; a list with no room there scrolls.
  let roof = Math.max(2, ...(app.hud || []).filter((b) => b.y1 < r.height / 2).map((b) => b.y1)) + 6;
  // A short stage: two columns, and over the bugs if it still doesn't fit.
  if (m.scrollHeight > r.height - roof - 12 && r.width >= 480) m.classList.add("wide");
  if (m.scrollHeight > r.height - roof - 12) roof = 8;
  m.style.maxHeight = `${Math.max(120, r.height - roof - 8)}px`;
  m.style.overflowY = "auto";
  const mw = m.offsetWidth;
  const mh = m.offsetHeight;
  const touch = !!ev && (ev.pointerType === "touch" || ev.pointerType === "pen");
  let x = ev && ev.clientX ? ev.clientX - r.left : r.width / 2;
  let y = r.height - mh - 12;
  const body = beside && bodyOf(beside);
  if (body && r.width >= mw * 2 + 80) {
    // Beside the man it's for, so he stays in view.
    const right = body.head.x < r.width / 2;
    const chip = chips.find((c) => c.id === beside);
    // His badge widens with his route once the menu is up.
    const mid = chip ? (chip.x1 + chip.x2) / 2 : body.head.x;
    const edge = right ? Math.max(body.head.x, mid) + 72 : Math.min(body.head.x, mid) - 72;
    m.dataset.beside = `${edge},${right ? 1 : -1}`;
    x = right ? edge + mw / 2 : edge - mw / 2;
    y = body.head.y - mh / 2;
  } else if (body && !ev) {
    y = body.head.y < r.height / 2 ? r.height - mh - 8 : roof;
  } else if (atPointer && ev && ev.clientY) {
    const py = ev.clientY - r.top;
    // A finger covers what's under it, and the click sent when it lifts would
    // land on the menu: open above the touch, or well clear below it.
    y = touch ? (py - mh - 24 >= 8 ? py - mh - 24 : py + 40) : py + 8;
  }
  m.style.left = `${Math.max(8, Math.min(x - mw / 2, r.width - mw - 8))}px`;
  m.style.top = `${Math.max(roof, Math.min(y, r.height - mh - 8))}px`;
  if (touch) {
    // The lift that opened the menu must not also pick from it.
    const opened = performance.now();
    m.addEventListener(
      "click",
      (e) => {
        if (performance.now() - opened < 400) {
          e.stopPropagation();
          e.preventDefault();
        }
      },
      true
    );
  }
  app.menu = m;
  app.menuFrom = ev && ev.currentTarget instanceof HTMLElement ? ev.currentTarget : document.activeElement;
  const first = m.querySelector("button:not(:disabled)");
  if (first && !touch && (!ev || !ev.pointerType)) first.focus({ preventScroll: true });
}

// A new player's first two snaps of a game come with coaching, for the first three games he snaps the ball in.
const COACHED_GAMES = 3;
let coached = null;
const coaching = () => !!coached && coached.game === app.game && app.game.snaps.length < 2;
events.on(EV.SNAP, () => {
  if (!coached || coached.snapped || coached.game !== app.game) return;
  coached.snapped = true;
  prefs.coachedGames = (prefs.coachedGames || 0) + 1;
  savePrefs();
});
const touchOnly = () => matchMedia("(hover: none) and (pointer: coarse)").matches;

// One short line of guidance: what matters right now.
function refreshStrip() {
  const s = app.state;
  if (!s) return;
  let text = "";
  const touch = touchOnly();
  const sitInfo = isSituation() ? sitCtrl.availableActions() : null;
  if (app.replay) {
    text = touch ? "Teach tape at half speed. Stop it whenever you're ready." : "Teach tape at half speed. Press R to stop it.";
  } else if (sitInfo && sitInfo.recap) {
    text = touch ? "Take the field for the next possession." : "Press Space to take the field for the next possession.";
  } else if (sitInfo && sitInfo.pendingTry) {
    text = touch ? "Touchdown! Kick the PAT, or go for two." : "Touchdown! Press 1 for the PAT or 2 to go for two.";
  } else if (sitInfo && sitInfo.series && sitInfo.series.over) {
    if (touch) text = sitInfo.canOnside ? "Kick it deep, or declare an onside kick." : "Tap Continue when you're ready.";
    else text = sitInfo.canOnside ? "Press Space for a normal kickoff, or O for a declared onside kick." : "Press Space to continue.";
  } else if (sitInfo && app.game.over) {
    text = touch ? "Final whistle. See your summary." : "Final whistle. Press Space to see your summary.";
  } else if (s.phase === "presnap") {
    const f = app.flow;
    if (app.huddle && f.stage === "call") text = f.replaying ? "Hearing it again. The play clock holds." : touch ? "The call is coming in. Tap Skip once you have it." : "The call is coming in. Space skips to the line; R plays it again.";
    else if (app.huddle && f.stage === "relay") text = touch ? "Your QB gives it to the huddle. Tap Skip to break it now." : "Your QB gives it to the huddle. Space breaks it now; R plays the call again.";
    else if (app.huddle && f.stage === "recall") text = app.recall ? "Relay the call to the huddle: tap the words in order." : `Find ${app.wristband.num} on your wristband.`;
    else if (app.huddle) text = "Ready, break! Heading to the line.";
    else if (f && f.stage === "call" && !app.plan.huddle) {
      const twice = snapCue(s).huts > 1;
      text = `No huddle: the call comes in at the line. ${touch ? (twice ? "Hut twice" : "Snap") : twice ? "Press Space twice" : "Space snaps"} whenever you're ready.`;
    } else {
      const cue = snapCue(s);
      const firstDailyLine = !isSituation() && coaching() && !(prefs.coachedGames > 0) && app.game.snaps.length === 0 && !cue.armed && cue.huts === s.snapCount && (s.reads.length > 0 || s.drop.option);
      if (firstDailyLine) {
        const snapHow = touch ? (cue.huts > 1 ? "tap Hut twice to snap" : "tap Snap") : cue.huts > 1 ? "press Space twice to snap" : "Space snaps";
        const throwHow = touch ? "tap a receiver or his button to throw" : `${s.reads.length > 1 ? `press 1–${s.reads.length}` : "press 1"} or click a receiver to throw`;
        if (s.drop.option) {
          const keepHow = touch ? "tap Keep it" : "press Space to keep it";
          text = `Option: ${snapHow}, then read the ringed defender — he crashes, ${keepHow}; he sits, let it hand off.`;
        } else if (s.drop.shovel) {
          const flipHow = touch ? "tap the receiver or his button to flip it" : "press 1 or click the receiver to flip it";
          text = `Shovel option: ${snapHow}, then read the ringed defender — he chases the back, ${flipHow}; he sits, let it hand off.`;
        } else if (s.drop.rpo && !s.drop.run) {
          text = `RPO: ${snapHow}, then read the ringed defender — he steps up, ${throwHow}; he drops, let it hand off.`;
        } else {
          text = `Read the defense, ${snapHow} (your QB drops and reads on his own), then ${throwHow}.`;
        }
      } else {
        text = cue.tip;
      }
    }
  } else if (s.phase === "live") {
    if (s.drop.option && s.ball.state === "held" && !s.qbPulled) text = "Read the ringed end: he crashes, keep it. He sits, give it.";
    else if (s.drop.shovel && s.ball.state === "held" && s.t < s.drop.mesh && !s.qbPulled) text = "Read the ringed end: he chases the back, flip it to the shovel. He sits, let it ride.";
    else if (s.drop.rpo && s.ball.state === "held" && s.t < s.drop.mesh && !s.drop.run) text = "Read the ringed defender: he steps up, throw it. He drops, let it ride.";
    else if (coaching() && s.reads.length && !s.noPass && s.ball.state === "held") text = touch ? "Tap a receiver, or his button, to throw." : "Press a receiver's number, or click him, to throw.";
  } else if (s.phase === "dead") {
    if (sitInfo) {
      if (sitInfo.nextRunoff && sitInfo.nextRunoff.expires && sitInfo.timeout) {
        text = touch ? "The clock runs out before the next snap: call timeout!" : "Clock runs out before the next snap — press O for timeout!";
      } else if (touch) {
        text = sitInfo.timeout || sitInfo.spike ? "Go to the next snap, or stop the clock first." : "Go to the next snap when you're ready.";
      } else {
        const opts = ["Space for the next snap"];
        if (sitInfo.timeout) opts.push("O for timeout");
        if (sitInfo.spike) opts.push("X to spike");
        if (sitInfo.fg) opts.push("G for FG");
        if (app.lastEntry) opts.push("R for teach tape");
        text = `Press ${opts.length > 1 ? `${opts.slice(0, -1).join(", ")}, or ${opts[opts.length - 1]}` : opts[0]}.`;
      }
    } else if (!app.lastEntry && s.result && s.result.kind === "delay") {
      text = `${s.result.note || "Delay of game."} Replay the down.`;
    } else if (app.lastEntry) {
      if (app.game.over) text = touch ? "That's your five. See your day, or watch the teach tape." : "That's your five. Space shows your day; R plays the teach tape.";
      else text = touch ? "Watch the teach tape, or go to the next snap." : "Press R for the teach tape, or Space for the next snap.";
    }
  }
  strip.textContent = text;
  refreshKeyline();
  const coachActive = coaching() && s.phase !== "dead" && !(sitInfo && (sitInfo.recap || sitInfo.pendingTry || (sitInfo.series && sitInfo.series.over)));
  strip.classList.toggle("coach", coachActive);
}

// The keys for this step, always in the same words.
function refreshKeyline() {
  const s = app.state;
  const items = [];
  const k = (keys, label) => items.push(h("span", {}, kbd(...keys), label));
  const sitInfo = isSituation() ? sitCtrl.availableActions() : null;
  if (app.replay) {
    k(["R"], "stop the tape");
  } else if (sitInfo && sitInfo.recap) {
    k(["Space"], "take the field");
  } else if (sitInfo && sitInfo.pendingTry) {
    k(["1"], "PAT");
    k(["2"], "go for 2");
  } else if (sitInfo && sitInfo.series && sitInfo.series.over) {
    k(["Space"], sitInfo.canOnside ? "kickoff" : "continue");
    if (sitInfo.canOnside) k(["O"], "onside kick");
  } else if (sitInfo && app.game.over) {
    k(["Space"], "summary");
  } else if (s.phase === "presnap" && app.huddle) {
    if (app.flow.stage === "call" || app.flow.stage === "relay") k(["Space"], "skip to the line");
    if (app.flow.stage !== "break") k(["R"], "hear the call again");
    if (sitInfo && sitInfo.timeout) k(["O"], "timeout");
  } else if (s.phase === "presnap") {
    const { armed, huts } = snapCue(s);
    if (!armed) k(["Space"], huts > 1 ? "hut" : "snap");
    k(["R"], "hear the call again");
    k(["?"], "all keys");
  } else if (s.phase === "live") {
    if (s.drop.option && !s.qbPulled) {
      k(["Space"], "keep");
      k(["G"], "give");
    } else if (!s.noPass) {
      if (s.reads.length) k(["1", "–", String(s.reads.length)], "throw");
      const back = checkdownBack(s);
      if (back && !s.reads.some((r) => r.id === back.id)) k(["C"], "check down");
      k(["T"], "throw away");
    }
  } else if (s.phase === "dead") {
    if (sitInfo) {
      k(["Space"], "next snap");
      if (sitInfo.timeout) k(["O"], "timeout");
      else if (sitInfo.spike) k(["X"], "spike");
      if (app.lastEntry) k(["R"], "teach tape");
    } else if (app.lastEntry) {
      k(["Space"], app.game.over ? "results" : "next snap");
      k(["R"], "teach tape");
    }
  }
  clear(keyline).append(...items);
}

// The score bug's clock times the pocket: it stops when the ball leaves his
// hands (the throw or the handoff).
function pocketTime(s) {
  return s.throwInfo ? s.throwInfo.t : s.handoffT ?? s.t;
}

function refreshHud() {
  const s = app.state;
  if (!s) return;
  if (isSituation()) {
    clear(hudTl).append(...situationScorebug(app.game, app.theme));
  } else {
    const sit = situationLine({ ...app.scenario, down: s.down, togo: s.togo, los: s.los }, app.game);
    const parts = [];
    if (app.theme) parts.push(...scoreBugTeams(app.theme, app.scenario, app.game));
    const qtr = quarterText(app.scenario, app.game);
    if (qtr) parts.push(h("span", { class: "qtr", text: qtr }));
    parts.push(h("span", { "data-snapno": "", title: "Snap of the Daily" }, h("small", { text: "Snap " }), `${Math.min(app.game.total, app.game.index + (s.phase === "dead" && app.lastEntry ? 0 : 1))}/${app.game.total}`));
    parts.push(h("span", { class: "dd", text: sit.dd }), h("span", { text: sit.spot }));
    if (s.weather && s.weather.kind !== "clear") parts.push(h("span", { class: "soft", text: weatherLabel(s.weather) }));
    clear(hudTl).append(...parts);
  }
  const right = [];
  const liveTwoPt = isSituation() && app.game.pendingTwoPt;
  if (s.phase === "presnap") {
    if (liveTwoPt) right.push(h("span", { class: "soft", text: "2-Pt Try" }), h("span", { class: "playclock", text: "Untimed" }));
    else right.push(h("span", { class: "soft", text: app.huddle ? "Huddle" : "Line" }), h("span", { class: "playclock", "data-playclock": "" }));
  } else if (s.phase === "dead") {
    if (app.lastEntry && app.lastEntry.grade && app.lastEntry.grade.coverage && !(app.lastEntry.result && app.lastEntry.result.kind === "delay")) right.push(h("span", { class: "soft", text: "Coverage" }), h("span", { text: app.lastEntry.grade.coverage }));
  } else right.push(h("span", { class: "playclock", "data-stopwatch": "", text: pocketTime(s).toFixed(1) }));
  clear(hudTr).append(...right);
  hudTr.hidden = !right.length;
  refreshStrap(s);
}

// Before a situation's first snap, what it's about, when there's no huddle to show it in.
function refreshStrap(s) {
  const g = app.game;
  if (app.huddle) app.huddled = s;
  const on = isSituation() && s.phase === "presnap" && !app.huddle && app.huddled !== s && !g.snaps.length && !g.recap && !g.specialResult && !g.pendingTwoPt && !!g.situation && g.sitGame.possession <= 1;
  sitStrap.hidden = !on;
  app.strapOn = false;
  if (!on) return;
  const w = situationWords(g.situation.id);
  if (app.strapFor !== s) {
    app.strapFor = s;
    app.strapLeft = 4;
    clear(sitStrap).append(h("b", { text: situationNeed(g.situation, g.sitGame && g.sitGame.series) }), h("span", { text: w ? `${w.name}: ${w.brief}` : g.situation.brief || "" }));
  }
  app.strapOn = true;
  tickStrap(0);
}

// A small field: the strap waits out the radio and clears once read.
function tickStrap(dt) {
  if (!app.strapOn || app.strapFor !== app.state) return;
  if (app.W > 600 && app.H > 300) return;
  if (radio.hidden) app.strapLeft -= dt;
  sitStrap.hidden = !radio.hidden || app.strapLeft <= 0;
}

function tickHud(dt) {
  const s = app.state;
  if (!s) return;
  tickStrap(dt);
  if (isSituation()) updateSituationClockHud(hudTl, app.game, panel, !app.replay && !app.runFilm && (s.phase === "live" || s.phase === "air" || s.phase === "yac") ? s.t : null);
  const pc = hudTr.querySelector("[data-playclock]");
  if (pc && s.phase === "presnap") {
    pc.textContent = String(Math.max(0, Math.ceil(s.playClock)));
    pc.classList.toggle("low", s.playClock < 5 && (!s.huddleFrozen || isSituation()));
  }
  // The receiver button his eyes are on.
  const eyesId = s.phase === "live" && s.qbEyes ? s.qbEyes.id : null;
  if (eyesId !== app.eyesShown) {
    app.eyesShown = eyesId;
    for (const el of actions.querySelectorAll("[data-rcv]")) el.classList.toggle("eyes", el.dataset.rcv === eyesId);
  }
  const sw = hudTr.querySelector("[data-stopwatch]");
  if (sw) sw.textContent = pocketTime(s).toFixed(1);
  // Rhythm bar
  if (!s.noPass && (s.phase === "live" || (s.phase === "air" && s.beats))) {
    rhythm.hidden = false;
    if (!rhythm.dataset.built || rhythm.dataset.built !== String(s.setup.seed)) {
      clear(rhythmTrack);
      const bar = rhythmBar(s);
      const span = bar.span;
      for (const band of bar.bands) {
        const el = h("i");
        el.style.left = `${band.left * 100}%`;
        el.style.width = `${band.width * 100}%`;
        rhythmTrack.append(el);
        const lab = h("b", { text: band.label });
        lab.style.left = `${band.at * 100}%`;
        rhythmTrack.append(lab);
      }
      const late = h("i", { class: "late" });
      late.style.left = `${bar.late * 100}%`;
      late.style.right = "0";
      rhythmTrack.append(late);
      // Beats close together on a narrow bar: the later ones keep only their number.
      const labs = [...rhythmTrack.querySelectorAll("b")];
      const crowded = labs.some((l, i) => i && (bar.bands[i].at - bar.bands[i - 1].at) * rhythm.clientWidth < (l.offsetWidth + labs[i - 1].offsetWidth) / 2 + 6);
      if (crowded) labs.forEach((l, i) => i && (l.textContent = String(i + 1)));
      rhythm.dataset.built = String(s.setup.seed);
      rhythm.dataset.span = String(span);
    }
    const t = s.throwInfo ? s.throwInfo.t : s.t;
    const w = rhythm.clientWidth || 1;
    rhythmNow.style.transform = `translateX(${Math.min(w - 3, (t / Number(rhythm.dataset.span)) * w).toFixed(1)}px)`;
  } else rhythm.hidden = true;
  flow.pumpEvents();
}

let barkTimer = null;
function showBark(text) {
  bark.textContent = text;
  bark.hidden = false;
  if (!hudCenter.hidden) place2dBanner();
  clearTimeout(barkTimer);
  barkTimer = setTimeout(() => (bark.hidden = true), 1500);
}

// ---------------------------------------------------------------- actions

// ---------------------------------------------------------------- input

function groundAt(ev) {
  const r = canvas.getBoundingClientRect();
  updateBasis(app.cam, app.W, app.H);
  return unproject(app.cam, ev.clientX - r.left, ev.clientY - r.top);
}

// Where each receiver's label was drawn on the last frame.
const chips = [];

function playerAt(ev, filter) {
  const r = canvas.getBoundingClientRect();
  const sx = ev.clientX - r.left;
  const sy = ev.clientY - r.top;
  const s = app.state;
  // A receiver's label counts as him.
  for (const c of chips) {
    const p = s.byId[c.id];
    if (p && sx >= c.x1 && sx <= c.x2 && sy >= c.y1 && sy <= c.y2 && (!filter || filter(p))) return p;
  }
  let best = null;
  let bd = Infinity;
  for (const p of [...s.offense, ...s.defense]) {
    if (filter && !filter(p)) continue;
    const foot = project(app.cam, p.x, p.y, 0);
    const drawn = bodyOf(p.id);
    const head = drawn ? drawn.head : project(app.cam, p.x, p.y, 1.9);
    if (!foot || !head) continue;
    const base = drawn ? drawn.foot : foot;
    const top = Math.min(head.y, base.y);
    const bot = Math.max(head.y, base.y);
    const cx = (head.x + base.x) / 2;
    const dy = sy < top ? top - sy : sy > bot ? sy - bot : 0;
    const d = Math.hypot(sx - cx, dy);
    const tol = Math.max(16, Math.min(40, foot.scale * 0.8));
    if (d < tol && d < bd) {
      bd = d;
      best = p;
    }
  }
  return best;
}

canvas.addEventListener("pointermove", (ev) => {
  const s = app.state;
  if (!s || app.paused || ev.pointerType !== "mouse") return;
  const over = playerAt(ev, (p) => (s.phase === "presnap" ? p.side === "O" && p.pos !== "OL" && p.pos !== "QB" : p.side === "O" && p.readNum));
  app.hoverId = over ? over.id : null;
});

// One click or tap: on a receiver after the snap, throw to him; on a receiver
// at the line, his hot-route menu.
canvas.addEventListener("pointerdown", (ev) => {
  const s = app.state;
  if (!s || app.paused || (ev.pointerType === "mouse" && ev.button !== 0)) return;
  closeMenu();
  if (s.phase === "live") {
    const r = playerAt(ev, (p) => p.side === "O" && p.routeKey !== "block" && p.status !== "blocking" && (p.readNum || p === checkdownBack(s)));
    if (r) throwTo(r.id);
  } else if (s.phase === "presnap" && !app.huddle) {
    const p = playerAt(ev, (q) => q.side === "O" && q.pos !== "OL" && q.pos !== "QB");
    if (p) openRouteMenu(p, ev);
  }
});

function openRouteMenu(p, ev) {
  const s = app.state;
  const r = stage.getBoundingClientRect();
  const items = [];
  const called = s.routeMap[p.role];
  items.push(h("b", { text: `${p.label}: hot route` }));
  let n = 0;
  for (const key of [called, ...HOT_ROUTE_OPTIONS.filter((k) => k !== called)]) {
    if (!key || key === "block" || !ROUTES[key]) continue;
    n++;
    items.push(h("button", { type: "button", onclick: () => (act({ type: "hotRoute", id: p.id, route: key }), closeMenu()) }, n <= 9 ? kbd(String(n)) : null, `${routeName(key)}${key === called ? " (called)" : ""}${p.routeKey === key ? " ✓" : ""}`));
  }
  if (p.pos === "RB" || p.pos === "TE" || p.pos === "FB") items.push(h("button", { type: "button", onclick: () => (act({ type: "protect", id: p.id }), closeMenu()) }, n < 9 ? kbd(String(n + 1)) : null, p.routeKey === "block" ? "Release into his route" : "Keep him in to block"));
  app.menuKind = "route";
  app.menuFor = p.id;
  placeMenu(h("div", { class: "menu" }, items), ev, true, p.id);
}

// The audible wheel: four checks for this formation and situation.
function openAudibles(ev) {
  const s = app.state;
  if (!s || s.phase !== "presnap" || app.huddle || s.audibled) return;
  if (app.menu && app.menuKind === "audible") return closeMenu();
  closeMenu();
  app.menuKind = "audible";
  const items = [h("b", { text: "Audible (costs 2 s of play clock)" })];
  s.audibles.forEach((k, i) => {
    const c = CONCEPTS[k];
    const label = conceptLabel(s, k);
    // His code for it (what he'll say), then what it means to him.
    items.push(h("button", { type: "button", onclick: () => pickAudible(i) }, kbd(String(i + 1)), h("strong", { class: "code", text: codeFor(s.book && s.book.id, k) || label }), ` ${label}`, h("small", { text: `beats ${c.beats.split(" and ")[0]}` })));
  });
  placeMenu(h("div", { class: "menu" }, items), ev);
  app.audibleOpen = true;
}

function pickAudible(i) {
  const s = app.state;
  const k = s.audibles[i];
  closeMenu();
  if (k) act({ type: "audible", concept: k });
}

// Popovers close on any press outside them.
document.addEventListener(
  "pointerdown",
  (e) => {
    if (app.menu && !app.menu.contains(e.target) && !e.target.closest(".dock")) closeMenu();
  },
  true
);

function closeMenu() {
  app.audibleOpen = false;
  if (app.menu) {
    const had = app.menu.contains(document.activeElement);
    app.menu.remove();
    if (had && app.menuFrom && app.menuFrom.isConnected && app.menuFrom !== document.body) app.menuFrom.focus({ preventScroll: true });
  }
  app.menu = null;
  app.menuFrom = null;
  app.menuFor = null;
}

window.addEventListener("keydown", (ev) => {
  const tag = ev.target && ev.target.tagName;
  const code = ev.code;
  if (!overlay.hidden) {
    if (code === "Escape") {
      if (closeSheet) return closeSheet();
      if (overlayEsc) return overlayEsc();
      return;
    }
    if ((code === "Slash" || ev.key === "?") && !ev.ctrlKey && !ev.metaKey && !ev.altKey && tag !== "INPUT" && tag !== "SELECT") {
      if (app.overlayName === "help" && closeSheet) return closeSheet();
      if (app.overlayName !== "loading" && !closeSheet && overlay.querySelector(".tv")) return showHelp();
      return;
    }
    if (closeSheet) return;
    if (overlayKeys && overlayKeys(ev, code)) return;
    if ((code === "Space" || code === "Enter") && !ev.repeat && overlayGo) {
      if (ev.target && ev.target.closest("button, a, select, input, textarea, summary")) return;
      ev.preventDefault();
      overlayGo();
    }
    return;
  }
  if (tag === "INPUT" || tag === "SELECT") return;
  // The browser's own shortcuts stay the browser's.
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const s = app.state;
  if (!s) return idleKey(ev);
  if (app.menu && app.menu.contains(ev.target)) {
    if (code === "Enter" || code === "Space") return;
    if (code === "ArrowDown" || code === "ArrowUp" || code === "Home" || code === "End") {
      ev.preventDefault();
      const all = [...app.menu.querySelectorAll("button:not(:disabled)")];
      const i = all.indexOf(ev.target);
      const to = code === "Home" ? 0 : code === "End" ? all.length - 1 : (i + (code === "ArrowDown" ? 1 : -1) + all.length) % all.length;
      if (all[to]) all[to].focus();
      return;
    }
  }
  if (code === "Space") ev.preventDefault();
  if (code === "KeyV") return toggleView();
  if (code === "Slash" || ev.key === "?") return showHelp();
  if (code === "Escape") return app.menu ? closeMenu() : showMenu();
  if (ev.repeat) return;
  if (app.runFilm) return code === "Space" ? skipFilm() : undefined;
  // An open popover takes number keys: 1 picks its first choice.
  if (app.menu) {
    const m = code.match(/^Digit([1-9])$/);
    if (m) {
      const choices = app.menu.querySelectorAll("button");
      if (choices[Number(m[1]) - 1]) choices[Number(m[1]) - 1].click();
      return;
    }
    if (app.menuKind === "audible" && code === "KeyA") return closeMenu();
  }
  if (isSituation()) {
    const info = sitCtrl.availableActions();
    if (info && info.recap) {
      if (code === "Space") return sitCtrl.nextSnap();
      return;
    }
    if (info && info.pendingTry) {
      if (code === "Digit1") return sitCtrl.chooseTry("pat");
      if (code === "Digit2") return sitCtrl.chooseTry("two");
      return;
    }
    if (info && info.series && info.series.over) {
      if (code === "Space") return sitCtrl.advancePossessionStep({ onside: false });
      if (code === "KeyO" && info.canOnside) return sitCtrl.advancePossessionStep({ onside: true });
      return;
    }
    if ((s.phase === "presnap" || s.phase === "dead") && info && !info.pendingTwoPt) {
      if (code === "KeyO") {
        if (info.timeout) return sitCtrl.callOffenseTimeout();
        return showBark(
          info.series.timeouts <= 0
            ? "No timeouts remaining."
            : info.series.deadBallTimeout && info.series.deadBallTimeout.off
              ? "Already called a timeout during this dead ball."
              : "Timeout unavailable right now."
        );
      }
      if (code === "KeyX") {
        if (info.spike) return sitCtrl.doSpike();
        return showBark(info.series.running ? "Cannot spike right now." : "Cannot spike — clock is already stopped.");
      }
      if (code === "KeyN") {
        if (info.kneelOffered) return sitCtrl.doKneel();
        return showBark(
          info.kneel && info.series.us < info.series.them
            ? "Trailing — kneel is only available when tied or ahead."
            : "Cannot kneel right now."
        );
      }
      if (code === "KeyG") {
        if (info.fg) return sitCtrl.doFieldGoal();
        return showBark(fieldGoal(info.series).dist > MAX_FG_DIST ? `Out of field goal range (max ${MAX_FG_DIST} yd).` : "Field goal unavailable right now.");
      }
      if (code === "KeyU") {
        if (info.punt) return sitCtrl.doPunt();
        return showBark(info.series.down !== 4 ? "Punt is only available on 4th down." : "Inside opponent 25 — punt unavailable.");
      }
      if (code === "KeyM") return sitCtrl.toggleTempo();
    }
  }
  if (s.phase === "presnap") {
    if (code === "Space") return doSnap();
    if (code === "KeyR") return replayTheCall();
    if (app.huddle) return;
    if (code === "KeyA") openAudibles();
    else if (code === "KeyD") act({ type: "dummy" });
    else if (code === "KeyK" && !s.headsetCut) act({ type: "kill" });
    else if (code === "KeyH") act({ type: "hardCount" });
    else if (code === "KeyP") maxProtect();
    else if (code === "KeyF") openHotRoute();
    return;
  }
  if (s.phase === "live") {
    // Decisions only: who gets it, when, or not at all.
    const m = code.match(/^Digit([1-6])$/);
    if (m) {
      const r = s.reads.find((x) => x.n === Number(m[1]));
      if (r) throwTo(r.id);
    } else if (code === "KeyC") {
      const back = checkdownBack(s);
      if (back && !s.noPass) throwTo(back.id);
    } else if (code === "KeyT") act({ type: "throwAway" });
    else if (code === "KeyG") act({ type: "give" });
    else if (code === "Space") act({ type: "keep" });
    return;
  }
  if (s.phase === "dead") {
    if (code === "KeyR") return app.replay ? stopReplay() : startReplay();
    const g = app.game;
    if (code === "Space") {
      if (app.replay) return stopReplay();
      if (isSituation()) return g.over ? showSituationSummary() : sitCtrl.nextSnap();
      return g.over ? showSummary() : nextSnap();
    }
  }
});

// F: pick a receiver, then his hot route.
function openHotRoute(ev) {
  const s = app.state;
  if (!s || s.phase !== "presnap" || app.huddle) return;
  closeMenu();
  app.menuKind = "hotpick";
  const items = [h("b", { text: "Hot route for…" })];
  s.offense
    .filter((p) => p.pos !== "OL" && p.pos !== "QB")
    .sort((a, b) => (a.readNum || 9) - (b.readNum || 9))
    .forEach((p, i) => items.push(h("button", { type: "button", onclick: (e) => (closeMenu(), openRouteMenu(p, e.pointerType ? e : null)) }, kbd(String(i + 1)), `${p.label} · ${routeName(p.routeKey)}`)));
  placeMenu(h("div", { class: "menu" }, items), ev);
}

function toggleView() {
  app.cam.mode = app.cam.mode === "all22" ? "broadcast" : "all22";
  prefs.camera = app.cam.mode;
  savePrefs();
  syncView();
}
function syncView() {
  $("[data-view-toggle]").textContent = app.cam.mode === "all22" ? "Broadcast" : "All-22";
}
if (prefs.camera === "all22") {
  app.cam.mode = "all22";
  syncView();
}
$("[data-view-toggle]").addEventListener("click", toggleView);
function maxProtect() {
  if (act({ type: "maxProtect" })) gameSound.lineCall("maxProtect", app.state.maxProtect);
}
const soundBtn = $("[data-sound]");
function syncSound() {
  const text = audio.enabled ? "Sound on" : "Sound off";
  $("[data-sound-label]").textContent = text;
  soundBtn.title = text;
  soundBtn.setAttribute("aria-pressed", String(audio.enabled));
}
function setSound(on) {
  audio.setEnabled(on);
  prefs.sound = audio.enabled;
  savePrefs();
  syncSound();
}
if (prefs.sound === false) audio.setEnabled(false);
syncSound();
soundBtn.addEventListener("click", () => setSound(!audio.enabled));
for (const evName of ["pointerdown", "touchend", "keydown"]) window.addEventListener(evName, () => audio.enabled && audio.unlock(), { once: false, passive: true });
// The top bar stays up over an open sheet, so the button that opened one also puts it away.
for (const [name, open] of [["help", showHelp], ["situations", showSituationPicker], ["menu", showMenu]]) {
  $(`[data-${name}]`).addEventListener("click", () => {
    // A game on its way in takes the field when it is ready, whatever was opened over it.
    if (app.overlayName === "loading") return;
    if (app.overlayName === name && app.dismissOverlay) app.dismissOverlay();
    else open();
  });
}

// ---------------------------------------------------------------- overlays

// A slow build he has left doesn't take the field from what he does next.
function leaveSlowBuild() {
  if (app.overlayName !== "slow") return;
  const fn = onLeaveSlow;
  onLeaveSlow = null;
  if (fn) fn();
}

let overlayGo = null;
let overlayEsc = null;
let overlayKeys = null;
let closeSheet = null;

function syncMore() {
  if (overlay.hidden) return;
  for (const el of overlay.querySelectorAll(".tv-sheet")) {
    el.classList.toggle("more", el.scrollHeight - el.clientHeight - el.scrollTop > 12);
  }
}
for (const evName of ["scroll", "click", "toggle"]) overlay.addEventListener(evName, syncMore, { capture: evName !== "click", passive: true });
window.addEventListener("resize", syncMore);

function syncStageSize() {
  const r = stage.getBoundingClientRect();
  if (Math.round(r.width) !== Math.round(app.W) || Math.round(r.height) !== Math.round(app.H)) resize();
}

function closeOverlay() {
  clearTimeout(slowTimer);
  slowTimer = null;
  leaveSlowBuild();
  app.sitPickerOpen = false;
  previewSituation(null);
  overlay.hidden = true;
  overlayGo = overlayEsc = overlayKeys = closeSheet = null;
  app.dismissOverlay = null;
  app.overlayName = null;
  clear(overlay);
  holdBehind(false);
  syncStageSize();
  gameSound.resume();
  if (app.state) {
    app.paused = false;
    easeCamera(app.cam, camGoal(app.state, app.huddle), 0, true);
  } else if (!app.game) {
    showIdle();
  }
}

// A modal holds the keyboard: the game behind it can't be reached. The
// footer stays reachable where it shows under the summaries.
function holdBehind(on) {
  const appEl = $(".app");
  const foot = $("footer.foot");
  if (appEl) appEl.inert = on;
  overlay.classList.toggle("modal-up", on);
  if (foot) foot.inert = on && document.documentElement.dataset.look !== "gameday";
}

// onClose: what Esc and the close button do. Left out, both go back to the game under the overlay, when there is one.
function openOverlay(node, { name = null, onClose = app.game ? closeOverlay : null, go = null, keys = null } = {}) {
  clearTimeout(slowTimer);
  slowTimer = null;
  if (name !== "loading") leaveSlowBuild();
  onLeaveSlow = null;
  if (name !== "situations") previewSituation(null);
  app.dismissOverlay = onClose;
  app.overlayName = name;
  overlayGo = go;
  overlayEsc = onClose;
  overlayKeys = keys;
  closeSheet = null;
  const isTv = node.classList && node.classList.contains("tv");
  if (onClose && !isTv) {
    // First in the sheet and stuck to its top edge, so it stays in reach however far the sheet is scrolled.
    node.prepend(h("div", { class: "modal-bar" }, h("button", { class: "modal-close", type: "button", "data-overlay-close": "", "aria-label": "Close", title: "Close (Esc)", onclick: () => onClose() }, h("span", { "aria-hidden": "true", text: "\u00d7" }))));
  }
  if (!isTv) {
    node.setAttribute("role", "dialog");
    node.setAttribute("aria-modal", "true");
    const title = node.querySelector("h1");
    if (title) node.setAttribute("aria-label", title.textContent);
  }
  clear(overlay).append(node);
  overlay.hidden = false;
  holdBehind(!isTv);
  if (!isTv) {
    const first = node.querySelector(".cta .primary") || node.querySelector(".cta button");
    if (first) first.focus({ preventScroll: true });
  }
  syncStageSize();
  requestAnimationFrame(syncMore);
  app.paused = true;
  const g = app.game;
  if (name && g && app.state && !g.over && !(g.sitGame && g.sitGame.over)) gameSound.pause();
  else gameSound.resume();
  const s = app.sitPreview || app.state || app.preview;
  if (s && isTv) easeCamera(app.cam, camGoal(s, false), 0, true);
}

// Settings or controls, over the broadcast menu or over the game.
function openSheet(title, body, { name = null, closed = null } = {}) {
  let under = overlay.hidden ? null : overlay.querySelector(".tv");
  const alone = !under;
  const prevName = app.overlayName;
  // Over a modal, the sheet hands back to that modal.
  const modal = alone && !overlay.hidden && overlay.firstElementChild ? { node: overlay.firstElementChild, name: prevName, onClose: overlayEsc, go: overlayGo, keys: overlayKeys } : null;
  const back = () => {
    if (!modal) return app.game ? closeOverlay() : showMenu();
    modal.node.querySelector(":scope > .modal-bar")?.remove();
    openOverlay(modal.node, modal);
  };
  if (alone) openOverlay((under = tv.page()), { name, onClose: back });
  else if (name) app.overlayName = name;
  const from = document.activeElement;
  const covered = [...under.children];
  const done = () => {
    closeSheet = null;
    if (alone) return back();
    el.remove();
    for (const x of covered) x.inert = false;
    app.overlayName = prevName;
    if (closed) closed();
    if (from && from.isConnected) from.focus({ preventScroll: true });
  };
  closeSheet = done;
  const el = tv.sheet(title, done, ...body);
  for (const x of covered) x.inert = true;
  under.append(el);
  requestAnimationFrame(syncMore);
  el.focus({ preventScroll: true });
}
overlay.addEventListener("click", (ev) => closeSheet && ev.target.matches(".tv") && closeSheet());

// Another game ends the one he is in, so he is asked first, once there is a play in it to lose.
function leaveGameFor(label, start) {
  const g = app.game;
  const over = g && (g.over || (g.sitGame && g.sitGame.over));
  const played = g && !over && (g.snaps.length > 0 || g.snapSeq > 1 || app.state.phase !== "presnap");
  if (!played) return start();
  const keep = btn("Keep playing", null, () => closeOverlay(), "primary");
  openOverlay(
    h(
      "div",
      { class: "modal ask-modal" },
      h("h1", { text: "End this game?" }),
      h("p", { class: "lede", text: "Once another one starts, you can't come back to this one." }),
      h("div", { class: "cta" }, keep, btn(label, null, start))
    ),
    { name: "ask", onClose: closeOverlay }
  );
  keep.focus();
}

// A sheet closed before any game has started: the field, and one button that starts today's five.
function showIdle() {
  scheduleDailyWarm(250);
  gameEl.classList.add("broadcast");
  strip.textContent = "Today's five snaps are ready when you are.";
  clear(keyline).append(h("span", {}, kbd("Space"), "play"), h("span", {}, kbd("Esc"), "menu"), h("span", {}, kbd("?"), "controls"));
  clear(actions).append(btn("Play today's five", ["Space"], () => newGame(), "primary"));
}

function idleKey(ev) {
  if (ev.repeat) return;
  if (ev.code === "Space") {
    ev.preventDefault();
    newGame();
  } else if (ev.code === "Escape") showMenu();
  else if (ev.code === "Slash" || ev.key === "?") showHelp();
}

let dailyWarmTimer = null;
function cancelDailyWarm() {
  if (dailyWarmTimer) {
    clearTimeout(dailyWarmTimer);
    dailyWarmTimer = null;
  }
}
function scheduleDailyWarm(delayMs = 250) {
  cancelDailyWarm();
  dailyWarmTimer = setTimeout(() => {
    dailyWarmTimer = null;
    if (app.sitPickerOpen || isSituation()) return;
    buildDaily(dateKey);
    flow.warmBooks(dateKey, (day) => hasShippedDay(day));
  }, delayMs);
}

const activeGame = () => {
  const g = app.game;
  if (!g || g.over || (g.sitGame && g.sitGame.over)) return null;
  return g;
};

function updateThemeLive() {
  const g = activeGame();
  app.theme = themeFor(g || previewGame());
  prepareTheme(app.theme);
}

function pastDays() {
  return Array.from({ length: 21 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - i - 1);
    return { d, key: todayKey(d) };
  }).filter(({ key }) => dailyNumber(key) >= 1);
}

const HUDDLE_NOTES = {
  standard: "The coordinator calls the play and your QB relays it to the huddle.",
  recall: "Hear the call, then tap its words back in order to relay it.",
  wristband: "Find the called number on your wristband.",
};

function showSettings(closed = null) {
  const choices = [
    { label: "Sound", value: audio.enabled ? "on" : "off", options: [["on", "On"], ["off", "Off"]], set: (v) => setSound(v === "on") },
    { label: "Look", value: lookValue(), options: [["auto", "Auto"], ["gameday", "3D"], ["classic", "2D"]], set: setLook, note: () => lookNote() },
    { label: "Camera", value: app.cam.mode, options: [["broadcast", "Broadcast"], ["all22", "All-22"]], set: (v) => app.cam.mode !== v && toggleView() },
    { label: "Huddle", value: prefs.huddleStyle || "standard", options: [["standard", "Radio call"], ["recall", "Recall"], ["wristband", "Wristband"]], set: (v) => ((prefs.huddleStyle = v), savePrefs()), note: (v) => HUDDLE_NOTES[v] },
    {
      label: "Play calls",
      value: prefs.terminology || "book",
      options: [["book", "Playbook"], ...Object.entries(TERMINOLOGIES).map(([v, t]) => [v, v === "coryell" ? "Coryell" : t.name])],
      set: (v) => ((prefs.terminology = v), savePrefs()),
      note: (v) => `${TERMINOLOGIES[v] ? TERMINOLOGIES[v].blurb : "Each playbook's own way of calling plays."}${activeGame() ? " Applies next game." : ""}`,
    },
    { label: "QB vision", value: prefs.vision === false ? "off" : "on", options: [["on", "QB's eyes"], ["off", "Whole field"]], set: (v) => ((prefs.vision = v === "on"), savePrefs()), note: (v) => (v === "on" ? "You see what your QB is looking at; the rest of the field fades." : "Every player stays in full view.") },
    {
      label: "Kickoff",
      value: KICKOFFS[prefs.kickoff] ? prefs.kickoff : "",
      options: [["", "Any"], ["day", "Day"], ["dusk", "Dusk"], ["night", "Night"]],
      set: (v) => ((prefs.kickoff = v || undefined), savePrefs(), updateThemeLive()),
    },
  ];
  const bookTeam = TEAMS[PLAYBOOK_TEAMS[currentBook()]];
  const teamSel = h(
    "select",
    {
      "aria-label": "Team colors",
      onchange: (e) => {
        prefs.team = e.target.value || undefined;
        savePrefs();
        updateThemeLive();
      },
    },
    h("option", { value: "", text: `Playbook's team (${bookTeam.label})`, selected: !TEAMS[prefs.team] }),
    TEAM_KEYS.map((k) => h("option", { value: k, text: TEAMS[k].label, selected: prefs.team === k }))
  );
  const past = pastDays();
  const pastGo = h(
    "button",
    {
      type: "button",
      disabled: true,
      onclick: () => {
        const day = pastSel.value;
        if (day) leaveGameFor(`End it and play No. ${dailyNumber(day)}`, () => newGame({ dateKey: day }));
      },
    },
    "Play"
  );
  const pastSel = past.length
    ? h(
        "select",
        {
          "aria-label": "Past dailies",
          onchange: ({ target }) => (pastGo.disabled = !target.value),
        },
        h("option", { value: "", text: "Pick a past daily…" }),
        past.map(({ d, key }) => {
          const done = prefs.daily && prefs.daily[key];
          return h("option", {
            value: key,
            text: `No. ${dailyNumber(key)} · ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}${done && done.done && Number.isFinite(done.grade) ? ` · ${done.grade.toFixed(1)}` : ""}`,
          });
        })
      )
    : null;
  openSheet(
    "Settings",
    [
      ...choices.map(tv.choice),
      h("label", { class: "tv-select-row" }, h("span", { text: "Team colors" }), teamSel),
      pastSel ? h("div", { class: "tv-select-row" }, h("span", { text: "Past daily" }), h("div", { class: "tv-past" }, pastSel, pastGo)) : null,
      h("details", { class: "tv-credits" }, h("summary", { text: "Credits" }), h("ul", {}, CREDITS.map((line) => h("li", { text: line })))),
      h(
        "div",
        { class: "tv-about" },
        h("span", { text: "Original simulation informed by public coaching material and quarterbacks in their own words. Not affiliated with the NFL." }),
        h("a", { href: "/" }, "joshuasuzuki.com")
      ),
    ],
    { name: "settings", closed }
  );
}

// The menu's main button: where he stands, and what pressing it does.
function menuLead() {
  const g = activeGame();
  const bookChanged = !!g && g.options.playbook !== currentBook();
  if (g && isSituation()) {
    const sit = g.situation;
    const b = situationWords(sit.id);
    const over = "Situation in progress";
    const title = b ? b.name : sit.title;
    if (bookChanged) return { over, title, say: "New playbook: this starts it again.", act: "Restart", go: () => leaveGameFor("End it and restart", () => sitCtrl.start(sit)) };
    return { over, title, say: b ? b.event : sit.game, act: "Resume", go: () => closeOverlay() };
  }
  if (g) {
    const day = (g.options && g.options.dateKey) || dateKey;
    const isPast = day !== dateKey;
    const over = isPast ? "Past daily" : `Daily No. ${dailyNumber(day)}`;
    const title = isPast ? `Daily No. ${dailyNumber(day)}` : "Today's five";
    if (bookChanged) {
      return { over, title, say: "New playbook: this starts a new five.", act: "Start", go: () => leaveGameFor(`End it and play ${isPast ? `No. ${dailyNumber(day)}` : "today's five"}`, () => newGame({ dateKey: day })) };
    }
    const n = Math.min(g.total, app.state && app.state.phase === "dead" && g.snaps.length ? g.snaps.length : g.snaps.length + 1);
    const rating = g.snaps.length ? ` · ${passerRating(g.stats).toFixed(1)} rating` : "";
    return { over, title, say: `Snap ${n} of ${g.total}${rating}`, act: "Resume", go: () => closeOverlay() };
  }
  const five = { over: `Daily No. ${dailyNumber(dateKey)}`, title: "Today's five", go: () => newGame() };
  const today = prefs.daily && prefs.daily[dateKey];
  if (today && today.done) {
    return {
      ...five,
      say: Number.isFinite(today.grade) ? `Your grade today: ${today.grade.toFixed(1)}` : Number.isFinite(today.rating) ? `Played today · ${today.rating.toFixed(1)} rating` : "Played today",
      act: "Play again",
    };
  }
  const { home, away } = themeFor(previewGame());
  return { ...five, say: `${teamLook(home).city} against ${teamLook(away).city}`, act: "Play" };
}

function showMenu() {
  app.sitPickerOpen = false;
  scheduleDailyWarm(250);
  const g = activeGame();
  const inGame = !!g;
  const small = (text, onclick) => h("button", { type: "button", onclick }, text);
  const extra = (text, onclick) => h("button", { class: "tv-extra", type: "button", onclick }, text);
  const backToGame = extra("Back to game", () => closeOverlay());
  const sound = small("", () => {
    setSound(!audio.enabled);
    sync();
  });
  const book = h("button", { class: "tv-book", type: "button", "aria-haspopup": "dialog", onclick: () => showBooks(sync) }, PLAYBOOKS[currentBook()].displayName);
  function showBooks(after) {
    const level = ["", "Easier", "Medium", "Harder"];
    const cards = PLAYBOOK_ORDER.map((id) => {
      const b = PLAYBOOKS[id];
      return { id, title: b.displayName, facts: `${b.qbStyle} · ${level[b.difficulty] || "Medium"}`, say: b.identity, color: b.colors && b.colors.primary };
    });
    const pick = (id) => {
      prefs.playbook = id;
      savePrefs();
      buildDaily(dateKey);
      if (!inGame) refreshPreview();
      closeSheet();
    };
    openSheet("Playbook", [tv.cardPicker({ label: "Playbook", value: currentBook(), cards, pick })], { name: "books", closed: after });
    overlay.querySelector('.tv-pick[aria-pressed="true"]')?.focus({ preventScroll: true });
  }
  const showDailyExtra = inGame && (isSituation() || (g.options && g.options.dateKey && g.options.dateKey !== dateKey));
  const third = tv.lowerThird({
    tag: showTag(),
    lead: tv.leadButton(menuLead()),
    side: { title: "Situations", say: `${SITUATIONS.length} real NFL finishes`, go: () => showSituationPicker() },
    strip: [
      h("label", {}, h("span", { text: "Playbook" }), book),
      showDailyExtra ? extra("Today's five", () => leaveGameFor("End it and play today's five", () => newGame())) : null,
      backToGame,
      sound,
      small("Settings", () => showSettings(sync)),
      small("Controls", () => showHelp()),
    ],
  });
  function sync() {
    const active = activeGame();
    const t = active ? app.theme : themeFor(previewGame());
    tv.wear(third, ourLook(t));
    third.querySelector(".tv-lead").replaceWith(tv.leadButton(menuLead()));
    backToGame.hidden = !(active && active.options.playbook !== currentBook());
    sound.textContent = audio.enabled ? "Sound on" : "Sound off";
    book.textContent = PLAYBOOKS[currentBook()].displayName;
  }
  sync();
  openOverlay(tv.page(third), { name: "menu", go: () => menuLead().go(), onClose: inGame ? closeOverlay : null });
}

const TOUCH_CONTROLS = [
  ["Tap a receiver at the line", "Hot route"],
  ["Tap a receiver, or his button", "Throw to him"],
  ["Skip to the line / Snap / Next snap", "Leave the huddle, hut or snap, advance"],
  ["Kill / Audible", "Switch to the second play or call an audible"],
  ["More", "Hard count, dummy call, hot route, max protect"],
  ["Check down / Throw it away", "Under the field while live"],
  ["Give / Keep it", "On an RPO or zone read"],
  ["Teach tape", "Watch the play back after the whistle"],
  ["Timeout / Spike / Kneel / FG", "Clock buttons in Situations"],
];

const KEY_CONTROLS = [
  [
    "Before the snap",
    [
      [["Space"], "Skip huddle / Hut / Snap"],
      [["R"], "Hear the call again"],
      [["K", "A"], "Kill to second play / Audible (1–4)"],
      [["F", "Click"], "Hot route on a receiver"],
      [["H", "D"], "Hard count / Dummy call"],
      [["P"], "Max protect"],
    ],
  ],
  [
    "After the snap & camera",
    [
      [["1–5", "Click"], "Throw to a read or receiver"],
      [["C", "T"], "Check down / Throw it away"],
      [["G", "Space"], "Give or keep on RPO / zone read"],
      [["R"], "Watch or stop the teach tape"],
      [["V"], "Switch Broadcast / All-22 camera"],
      [["Esc", "?"], "Menu / Controls"],
    ],
  ],
  [
    "Situations (pre-snap & dead ball)",
    [
      [["O"], "Timeout / Onside kick after score"],
      [["X", "N"], "Spike / Kneel (when tied or ahead)"],
      [["G", "U"], `Field goal (≤ ${MAX_FG_DIST} yd) / Punt (4th down)`],
      [["M", "1", "2"], "Hurry or huddle tempo · PAT / 2-pt try"],
    ],
  ],
];

function showHelp() {
  if (app.overlayName === "loading") return;
  const lead = h("p", {
    class: "tv-help-lead",
    text: "Your QB drops and works his reads on his own. Read the defense before the snap, snap it, and throw on time.",
  });
  const how = h(
    "div",
    { class: "tv-how" },
    h("h3", { text: "How it works" }),
    [
      ["Read the defense", "Before the snap, count the safeties and look for pressure. Kill or audible when the call is wrong for the look."],
      ["Throw on time", "Each route has a beat on the rhythm bar. Throw as your man comes open, with a window to catch it in."],
      ["Grades", "Each snap is graded from −2 to +2 against the answer: the right read on time earns the most, a risky or late throw costs you."],
    ].map(([t, d]) => h("p", {}, h("b", { text: t }), d))
  );
  openSheet(
    "Controls",
    [lead, how, ...(touchOnly() ? [tv.controlList(null, TOUCH_CONTROLS)] : KEY_CONTROLS.map(([title, rows]) => tv.controlList(title, rows)))],
    { name: "help" }
  );
}

// The share text's marks: a dime, a plus play, expected, a minus play, a
// danger play, and a snap with nothing to grade (a called run).
const SHARE_MARKS = { dime: "\u{1F7E2}", plus: "\u{1F535}", even: "\u26AA", minus: "\u{1F7E1}", danger: "\u{1F534}", none: "\u2796" };

function showSituationPicker() {
  cancelDailyWarm();
  app.sitPickerOpen = true;
  const back = () => (activeGame() ? closeOverlay() : showMenu());
  const list = tv.situationList({
    play: (sit) => {
      app.sitPickerOpen = false;
      previewSituation(null);
      leaveGameFor("End it and start this one", () => sitCtrl.start(sit));
    },
    back,
    preview: previewSituation,
    cleared: Array.isArray(prefs.cleared) ? prefs.cleared : [],
  });
  openOverlay(list.el, { name: "situations", go: list.go, onClose: back, keys: list.keys });
  list.shown();
}

function showSituationSummary() {
  const g = app.game;
  if (!g || g.mode !== "situation") return;
  if (g.sitGame.over && g.sitGame.over.achieved) {
    const cleared = Array.isArray(prefs.cleared) ? prefs.cleared : [];
    if (!cleared.includes(g.situation.id)) {
      prefs.cleared = [...cleared, g.situation.id];
      savePrefs();
    }
  }
  openOverlay(
    situationSummaryModal(g, {
      board: true,
      onReplay: () => sitCtrl.start(g.situation),
      onPickAnother: () => showSituationPicker(),
      onDaily: () => newGame(),
      onMenu: () => showMenu(),
    })
  );
}

// What "Copy result" copies for a finished Daily.
function shareText(g) {
  const grade = gameGrade(g);
  const day = dayCeiling(g.snaps.map((x) => x.grade));
  const line = grade === null ? "" : day.perfect ? `Grade ${grade.toFixed(1)}, the best possible · ` : `Grade ${grade.toFixed(1)} of ${day.best.toFixed(1)} possible · `;
  const bookName = PLAYBOOKS[g.options.playbook] ? ` · ${PLAYBOOKS[g.options.playbook].displayName}` : "";
  const comp = tendencies.report(g);
  return `${shareTitle(g)}${bookName}\n${shareMarks(g.snaps.map((x) => mark(x.grade.play)))}\n${line}${passerRating(g.stats).toFixed(1)} rating${comp.share ? `\n${comp.share}` : ""}`;
}
const shareTitle = (g) => `${BRAND.name} No. ${dailyNumber(g.options.dateKey || dateKey)}`;
const shareMarks = (marks) => marks.map((m) => SHARE_MARKS[m]).join("");
// A replay's game copies the day's kept result. (A day finished before its text was kept: the result without the playbook.)
const keptText = (g) => g.kept.share || `${shareTitle(g)}\n${shareMarks(g.kept.marks)}\n${g.kept.grade == null ? "" : `Grade ${g.kept.grade.toFixed(1)} · `}${Number.isFinite(g.kept.rating) ? `${g.kept.rating.toFixed(1)} rating` : "Played"}`;

function showSummary() {
  const g = app.game;
  const s = g.stats;
  const rating = passerRating(s);
  const grade = gameGrade(g);
  const day = dayCeiling(g.snaps.map((x) => x.grade));
  const graded = (v) => (v != null ? `${v.toFixed(1)} · ${bandOf(v)}` : "Not graded");
  const dayKey = g.options.dateKey || dateKey;
  const when = dayKey === dateKey ? "today" : `on No. ${dailyNumber(dayKey)}`;
  // A perfect day can land anywhere from the 70s to the 90s (it depends on
  // how hard the day's answers were), so the ceiling is said beside the grade.
  const ceiling = grade === null || day.best === null ? null : day.perfect ? `Every play earned the answer's worth: that's the best possible grade ${when}.` : `Best possible ${when}: ${day.best.toFixed(1)}.`;
  const comp = tendencies.report(g);
  if (dayKey !== dateKey) comp.when = `Daily No. ${dailyNumber(dayKey)}`;
  const share = g.kept ? keptText(g) : shareText(g);
  const pct = (v) => `${Math.max(0, Math.min(100, v)).toFixed(1)}%`;
  const meter = grade === null ? null : h("div", { class: "pg-meter", "aria-hidden": "true", vars: { "--got": pct(grade), "--best": pct(day.best ?? grade) } }, h("i"), day.best === null ? null : h("b"));
  const stat = (label, value) => h("div", {}, h("dt", { text: label }), h("dd", { text: value }));
  const list = h(
    "ol",
    { class: "pg-snaps", "aria-label": "Your five snaps" },
    g.snaps.map((x, i) =>
      h(
        "li",
        { class: `g-${mark(x.grade.play)}` },
        h("span", { class: "pg-n", text: `Snap ${i + 1}` }),
        h("b", { class: "pg-grade", text: playText(x.grade.play) }),
        h("strong", { text: x.grade.label || x.result.kind }),
        h("span", { class: "pg-play", text: `${x.playName || x.concept} vs ${x.coverage}` })
      )
    )
  );
  const fallback = h("textarea", { class: "pg-share", readonly: true, rows: 4, hidden: true, "aria-label": "Your result to copy" });
  const copy = (e) => {
    const b = e.currentTarget || e.target;
    const manual = () => {
      fallback.value = share;
      fallback.hidden = false;
      fallback.focus();
      fallback.select();
      b.textContent = "Select and copy";
    };
    try {
      if (!navigator.clipboard) return manual();
      navigator.clipboard.writeText(share).then(() => (b.textContent = "Copied"), manual);
    } catch {
      manual();
    }
  };
  openOverlay(
    h(
      "div",
      { class: "modal summary", "data-postgame": "" },
      h(
        "div",
        { class: "pg-head" },
        h("span", { class: "pg-tag", text: `Final · Daily No. ${dailyNumber(dayKey)}` }),
        h("h1", { text: `${g.kept ? "Replay: " : ""}${graded(grade)}` }),
        meter,
        g.kept ? h("p", { class: "lede", text: `The day's result is still ${graded(g.kept.grade)}. Copy result copies that one.` }) : null,
        ceiling ? h("p", { class: "sub", text: ceiling }) : null
      ),
      h("dl", { class: "pg-stats" }, stat("Comp", `${s.comp}/${s.att}`), stat("Yards", String(Math.round(s.yds))), stat("TD", String(s.td)), stat("INT", String(s.ints)), stat("Rating", rating.toFixed(1))),
      list,
      comparisonSection(comp),
      fallback,
      h(
        "div",
        { class: "cta" },
        h("button", { class: "btn primary", type: "button", text: "Copy result", onclick: copy }),
        h("button", { class: "btn", type: "button", text: "Play it again", onclick: () => newGame({ dateKey: g.options.dateKey }) }),
        h("button", { class: "btn", type: "button", text: "Menu", onclick: () => showMenu() })
      )
    )
  );
}

// ---------------------------------------------------------------- loop

// The camera frames the action (the huddle, the formation, the routes, the
// ball); figures draw beyond true size so they read at a glance.
function figScale() {
  return app.cam.mode === "all22" ? 1 : app.W < 600 ? 1.6 : 1.25;
}

function tvSafe() {
  if (overlay.hidden || !app.W || !app.H) return null;
  const third = overlay.querySelector(".tv-third");
  if (third) {
    const r = third.getBoundingClientRect();
    if (r.height > 10) return { left: 0.05, right: 0.95, top: 0.08, bottom: Math.max(0.36, Math.min(0.88, (r.top - 14) / app.H)) };
  }
  const board = overlay.querySelector(".tv-board");
  if (board) {
    const br = board.getBoundingClientRect();
    const detail = overlay.querySelector(".tv-detail");
    const dr = detail ? detail.getBoundingClientRect() : null;
    if (br.width > app.W * 0.85) return null;
    return {
      left: Math.min(0.68, (br.right + 16) / app.W),
      right: 0.96,
      top: 0.08,
      bottom: dr && dr.height > 10 ? Math.max(0.34, Math.min(0.88, (dr.top - 14) / app.H)) : 0.88,
    };
  }
  return null;
}

// In the huddle the shot keeps every player above the caption card (the
// coach's call, then the QB's relay). While a broadcast overlay (.tv) is up,
// the stadium stays framed clear of it.
function camGoal(state, huddle = false) {
  const cardTop = huddle && !radio.hidden && app.H ? radio.offsetTop / app.H : 1;
  const safe = tvSafe();
  return cameraGoal(app.cam, state, app.W / app.H, !!app.replay, safe ? { huddle: false, figScale: figScale(), safe, holdBottom: true, follow: true } : { huddle, figScale: figScale(), cardTop, follow: true, tape: app.replay ? flow.tape : null });
}

function huddleCenter(state) {
  return { x: state.ballX, y: state.los - 9 };
}

// Where each man stands in the huddle: the line in the back row, the skill
// players in front, the QB facing them with his back to the defense.
function huddleSpot(state, p, i) {
  const c = huddleCenter(state);
  if (p.pos === "QB") return { x: c.x, y: c.y + 1.7, facing: -Math.PI / 2 };
  const ol = state.offense.filter((q) => q.pos === "OL");
  const skill = state.offense.filter((q) => q.pos !== "OL" && q.pos !== "QB");
  const row = p.pos === "OL" ? ol : skill;
  const k = row.indexOf(p);
  const n = row.length;
  const x = (k - (n - 1) / 2) * (p.pos === "OL" ? 1.25 : 1.05);
  const y = p.pos === "OL" ? c.y - 1.1 - Math.abs(x) * 0.12 : c.y + 0.1 - Math.abs(x) * 0.18;
  return { x: c.x + x, y, facing: Math.PI / 2 };
}

const smooth = (t) => t * t * (3 - 2 * t);
// Draw the offense in the huddle, or jogging from it to the line (k: 0..1).
// The simulation keeps the real alignment; only the picture moves.
function placeHuddle(state, k) {
  const saved = [];
  const jog = app.plan.jog || 1;
  state.offense.forEach((p, i) => {
    saved.push([p, p.x, p.y, p.facing, p.vx, p.vy]);
    const hs = huddleSpot(state, p, i);
    const delay = p.pos === "OL" ? 0 : 0.08 + (i % 5) * 0.04;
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
  return saved;
}

function restorePlayers(saved) {
  for (const [p, x, y, f, vx, vy] of saved) {
    p.x = x;
    p.y = y;
    p.facing = f;
    p.vx = vx;
    p.vy = vy;
  }
}

// The QB's eyes: on at the line and during the play, off in the huddle, on
// the teach tape (or when turned off in settings).
function visionView(s, now) {
  if (s !== app.state || prefs.vision === false || app.replay || app.huddle) return null;
  // Before the snap he sees the whole defense; the cone matters once it's live.
  if (s.phase !== "live" && s.phase !== "air") return null;
  const v = visionFor(s, KNOBS);
  if (!v) return null;
  updateMemory(app.mem, s, v, now);
  return { v, mem: app.mem, now };
}

function routesForView(state) {
  if (app.routeCache && app.routeCache.key === routeKey(state)) return app.routeCache.list;
  const list = [];
  const names = {};
  // The motion man's route runs from where the called motion takes him; a
  // jet runs to the flat the way he's going (as the engine builds it).
  const m = state.motion && !state.motion.done ? state.motion : null;
  for (const p of state.offense) {
    if (p.pos === "OL" || p.pos === "QB") continue;
    let key = p.routeKey || "checkdown";
    const type = m ? m.type : state.motionType || "across";
    const lead = m && m.id === p.id ? m.path.slice(m.idx) : !state.motion && state.motionMan === p.id ? motionPath(state, p, type) : [];
    const x = lead.length ? lead[lead.length - 1].x : p.x;
    let side = Math.abs(x - state.ballX) < 0.6 && p.alignSide ? Math.sign(p.alignSide) : x < state.ballX ? -1 : 1;
    if (key === "screen" && type === "jet" && state.motionMan) {
      const mm = state.byId[state.motionMan];
      side = -(m ? m.dir : mm.x < state.ballX ? 1 : -1);
    }
    if (lead.length && type === "jet" && key !== "block") {
      key = "flat";
      side = (m ? m.from.x : p.x) < state.ballX ? 1 : -1;
    }
    const rp = buildRoutePath(key, side, x, state.los);
    names[p.id] = rp.name;
    list.push({ id: p.id, x: p.x, y: p.y, pts: rp.block ? rp.pts : [...lead, ...rp.pts], readNum: p.readNum, block: rp.block, check: rp.check });
  }
  app.routeCache = { key: routeKey(state), list, names };
  return list;
}

// After the snap: the routes the engine built, from where each man was when
// the ball was snapped (the first frame after it).
function knownRoutesFor(state) {
  if (app.known && app.known.state === state) return app.known.list;
  const list = (state.receivers || []).filter((r) => r.route).map((r) => ({ id: r.id, x: r.x, y: r.y, pts: r.route.pts, readNum: r.readNum, block: r.route.block }));
  app.known = { state, list };
  return list;
}

function routeKey(state) {
  const m = state.motion;
  return state.offense.map((p) => `${p.routeKey}:${p.x.toFixed(1)}`).join("|") + state.concept + (m ? `${m.idx}${m.done ? "d" : ""}` : "-");
}

let last = performance.now();
// Time spent with the game held under a menu, taken out of the clock the picture animates on.
let heldMs = 0;
let hudTimer = 0;
// Frame intervals over the last few seconds. A step down needs a quarter of
// recent frames to miss (a few long frames at load or a snap don't); a step
// back up needs three seconds of clean frames, which a 60 Hz display meets
// at 16.7 ms. A level that fails right after a step up isn't retried.
const frameLog = [];
let settleUntil = 0;
let raisedAt = -1e9;
let bestQuality = 0;
function adaptQuality(dtMs, now) {
  if (dtMs > 250 || now < settleUntil) return;
  frameLog.push(dtMs);
  if (frameLog.length > 180) frameLog.shift();
  const recent = frameLog.slice(-45);
  const missed = (list) => list.filter((d) => d > 21).length;
  let next = quality;
  if (recent.length === 45 && missed(recent) > 11 && quality < QUALITY.length - 1) {
    next = quality + 1;
    if (now - raisedAt < 5000) bestQuality = next;
  } else if (frameLog.length === 180 && missed(frameLog) <= 4 && quality > bestQuality) {
    next = quality - 1;
    raisedAt = now;
  }
  if (next === quality) return;
  quality = next;
  frameLog.length = 0;
  settleUntil = now + 1000;
  resize();
}

function frame(now) {
  const gap = now - last;
  const dtReal = Math.min(0.1, gap / 1000);
  last = now;
  if (!document.hidden) adaptQuality(dtReal * 1000, now);
  const t0 = app.perfLog ? performance.now() : 0;
  const s = app.sitPreview || app.state || app.preview;
  const activeTheme = app.sitTheme || app.theme;
  if (s && s === app.state && app.paused) {
    heldMs += gap;
    // A teach tape's pause on a beat waits out the menu too.
    if (app.replay && app.replay.holdUntil) app.replay.holdUntil += gap;
  }
  const pictureNow = (now - heldMs) / 1000;
  if (s && s === app.state && !app.paused) {
    flow.tick(dtReal, now);
    if (s.phase === "presnap" && flow.keyPending()) {
      keyWait += Math.min(1000, Math.max(0, gap));
      if (keyWait >= SLOW_BUILD_MS) {
        keyWait = 0;
        const ask = app.keying;
        const close = () => {
          keyWait = 0;
          closeOverlay();
        };
        showSlowBuild("Reading the defense…", { onRetry: close, onLeave: () => (keyWait = 0), onClose: close });
        if (ask && ask.ready) {
          ask.ready.then((a) => a && app.overlayName === "slow" && app.keying === ask && closeOverlay());
        }
      }
    } else {
      keyWait = 0;
    }
    hudTimer += dtReal;
    if (hudTimer > 0.05) {
      tickHud(hudTimer);
      hudTimer = 0;
    }
  }
  if (s) {
    // During the teach tape, frame the replayed moment, not the final whistle.
    const camState = app.replay ? { ...s, phase: s._replayBallAir ? "air" : "live", carrier: null, qbRunner: false } : s;
    const huddleK = s === app.state && app.flow && s.phase === "presnap" ? lineProgress(app.flow) : 1;
    if (app.cutCam) {
      // Cut on the stage the tape is shown on.
      flushUI();
      const r = stage.getBoundingClientRect();
      if (Math.round(r.width) !== Math.round(app.W) || Math.round(r.height) !== Math.round(app.H)) resize();
    }
    easeCamera(app.cam, camGoal(camState, huddleK < 1), dtReal, !!app.cutCam);
    app.cutCam = false;
    const aids = app.aids || KNOBS.readAids;
    const presnap = s.phase === "presnap";
    const view = {
      aids,
      routes: presnap && s === app.state ? routesForView(s) : null,
      hud: app.hud || [],
      hudBoxes: app.hudBoxes || [],
      chips,
      routeNames: presnap && app.routeCache ? app.routeCache.names : null,
      hoverId: app.hoverId,
      // No defensive markers before the snap: the defense reads from how it
      // lines up. Live, the RPO or option conflict defender stays ringed.
      keyDefender: s === app.state && s.conflictId && s.phase === "live" ? s.conflictId : null,
      huddle: huddleK < 1,
      vision: visionView(s, pictureNow),
      focusId: s !== app.state ? null : presnap ? (app.menu && app.menuFor) || app.hoverId : s.qbEyes && s.qbEyes.id,
      knownRoutes: s === app.state && !presnap ? knownRoutesFor(s) : null,
      // Defenders' roles only on the film after the play: before it, you
      // read them from where they line up.
      defLabels: s.phase === "dead",
      reveal: s.phase === "dead",
      tele: app.replay ? app.replay.tele : null,
      quality,
      theme: activeTheme,
      replay: !!app.replay,
      figScale: figScale(),
      shake: app.shake,
      // Seconds since the last simulation step; the Gameday look draws
      // the players and the ball that far on. On the teach tape, what the
      // tape is showing, so it poses the players as they were then.
      lead: s === app.state && !app.replay ? flow.lead : 0,
      tape: s === app.state ? flow.tape : null,
    };
    if (app.replay) s.ball.state = s._replayBallAir ? "air" : "carried";
    const saved = huddleK < 1 ? placeHuddle(s, huddleK) : null;
    ctx.save();
    if (app.shake) {
      ctx.translate((Math.random() - 0.5) * app.shake * 10, (Math.random() - 0.5) * app.shake * 7);
      app.shake = app.shake < 0.03 ? 0 : app.shake * Math.exp(-dtReal * 7);
    }
    render(ctx, app.cam, s, view, app.W, app.H, pictureNow);
    ctx.restore();
    if (saved) restorePlayers(saved);
    if (app.replay) s.ball.state = app.replay.ballState;
  } else {
    ctx.fillStyle = "#0d1526";
    ctx.fillRect(0, 0, app.W, app.H);
  }
  cheer.level = cheerAfter(cheer.level, dtReal);
  if (app.perfLog) app.perfLog.push({ ms: performance.now() - t0, q: quality, phase: s ? s.phase : "" });
  if (ui.dirty && !ui.scheduled) {
    // After this frame paints: rebuild panels without delaying the field.
    ui.scheduled = true;
    setTimeout(() => {
      ui.scheduled = false;
      flushUI();
    }, 0);
  }
  requestAnimationFrame(frame);
}

resize();
const params = new URLSearchParams(location.search);
if (params.has("debug")) window.qbApp = { app, sitCtrl, project, updateBasis, audio, events };
{
  // A field to look at behind the first screen (no answer key needed).
  refreshPreview();
  easeCamera(app.cam, camGoal(app.preview, false), 0, true);
  // A new player gets the coaching however he starts: from the first screen, the field, or a link to a situation.
  if (!prefs.seenIntro) prefs.coach = true;
  const sitParam = params.get("situation");
  if (sitParam && sitCtrl.start(sitParam)) {
    // Deep-linked directly into a verified real NFL situation: skip Daily Five
    // worker builds so the situation loads without background contention.
  } else {
    showMenu();
  }
}
requestAnimationFrame(frame);
document.documentElement.setAttribute("data-booted", "");

export { app, leadPoint };
