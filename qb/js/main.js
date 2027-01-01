import { leadPoint, motionPath } from "./sim/engine.js";
import { createRng } from "./sim/rng.js";
import { CENTER_X } from "./sim/field.js";
import { KNOBS } from "./sim/knobs.js";
import { createGame, startSnap, buildScenario, dailyNumber, gameGrade } from "./sim/game.js";
import { CONCEPTS, TERMINOLOGIES, fitPlayName } from "./sim/offense.js";
import { COVERAGES } from "./sim/defense.js";
import { buildRoutePath, HOT_ROUTE_OPTIONS, ROUTES } from "./sim/routes.js";
import { passerRating, bandOf, playText, dayCeiling } from "./sim/grading.js";
import { createCamera, cameraGoal, easeCamera, unproject, project, updateBasis, render, cheer, prepareTheme, initLook, lookValue, setLook, lookGraphics, followGraphics, qualityScaler, pacedGap, lookHolds, lookReplay, lookState, CREDITS } from "./look.js";
import { bodyAt, drawnScale } from "./body-pick.js";
import { resolveTheme, TEAMS, TEAM_KEYS, PLAYBOOK_TEAMS, KICKOFFS, situationRoad } from "./render/teams.js";
import { scoreBugTeams, quarterText } from "./ui/broadcast.js";
import { h, kbd, clear } from "./ui/dom.js";
import { SLOW_BUILD_MS, slowBuildSheet } from "./ui/slow-build.js";
import { rhythmBar } from "./ui/rhythm-bar.js";
import { receiverButtons, situationLine, routeName, recallBlock, wristBlock, snapPlayName } from "./ui/panels.js";
import { huddleSheet, gradeCard, protectChoice, yardsText, plainWeather, keepDaily, keptDaily } from "./ui/qb1-sheet.js";
import { createOracle } from "./app/oracle-client.js";
import { createAudio } from "./ui/audio.js";
import { createGameEvents, EV } from "./app/game-events.js";
import { wireSound } from "./app/sound-wiring.js";
import { lineProgress } from "./app/call-flow.js";
import { createSnapFlow, mark, checkdownBack, snapArmed } from "./app/snap-flow.js";
import { createDailyClock, createDaySync, shiftDay } from "./app/daily-clock.js";
import { MAX_FG_DIST, fieldGoal } from "./sim/series.js";
import { SITUATIONS } from "./sim/situations.js";
import { createSituationsController } from "./app/situations-flow.js";
import { situationScorebug, updateSituationClockHud, situationSideCard, situationClockTools, situationSummaryModal } from "./ui/situations-ui.js";
import { shippedFirstSnap, hasShippedDay } from "./app/first-snaps.js";
import { BRAND } from "./brand.js";
import * as tv from "./broadcast.js";
import { teamLook, byId as situationWords } from "./situation-words.js";
import { visionFor, updateMemory } from "./sim/vision.js";
import { PLAYBOOKS, PLAYBOOK_ORDER } from "./sim/playbooks.js";
import { createTendencies } from "./app/tendencies.js";
import { codeFor } from "./sim/audible-codes.js";
import { pocketTime, rhythmTime } from "./app/play-moment.js";
import { comparisonSection } from "./ui/comparison.js";

const audio = createAudio();
const events = createGameEvents();
const sound = wireSound(events, audio, {
  catchOnYac: true,
  getState: () => app.state,
  getMood: () => {
    const ser = isSituation() && app.game.sitGame && app.game.sitGame.series;
    return { twoMinute: !!ser && (ser.quarter === 2 || ser.quarter === 4) && ser.clock <= 120, hurryUp: !!ser && !!app.game.tempo };
  },
});
document.title = `${BRAND.name}: ${BRAND.tagline}`;
document.querySelector("[data-brand-name]").textContent = BRAND.wordmark;
document.querySelector("[data-brand-mark]").textContent = BRAND.mark;
const brandLink = document.querySelector("[data-brand-link]");
brandLink.setAttribute("aria-label", `${BRAND.name} menu`);
// The mark opens the menu: it never drops a game in progress.
brandLink.addEventListener("click", (ev) => {
  ev.preventDefault();
  if (app.overlayName !== "loading") showMenu();
});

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

const STORE = "qb-game:v1";
// Settings that no longer exist (difficulty levels, the 25-second clock)
// are dropped from older saves.
const RETIRED_PREFS = ["diff", "fastClock"];
const prefs = loadPrefs();
const daySync = createDaySync(prefs, STORE, { slots: ["resume"] });
// What the new renderer is told under ?gfx=new (gfx/qb1/backend.js).
const gfxPage = {
  covered: () => !overlay.hidden,
  paused: () => !!app.state && !app.sitPreview && app.paused,
  live: (s) => !!s && !app.sitPreview && !!app.state && s.byId === app.state.byId,
  game: () => app.game,
  lead: (s) => (s === app.state ? flow.lead : 0),
  walk: (s) => (s === app.state && app.flow && app.flow.stage === "break" && app.flow.plan.jog
    ? { k: lineProgress(app.flow), seconds: app.flow.plan.jog, routes: routesForView(s) } : null),
  veiled: () => prefs.vision !== false && !!app.state && !app.sitPreview,
  onTape: () => !!app.replay,
  frames: (s) => (s === app.state ? app.frames : null),
  layout: () => gameEl.className,
  framing: () => {
    const safe = tvSafe();
    return safe ? { huddle: false, safe, holdBottom: true } : {};
  },
  changed: () => refreshAll(),
  hold: (on) => (actions.inert = panel.inert = on),
  wayOut: (offer) => offerWayOut(offer),
  show: (shown) => showFilm(shown),
};
initLook({ stage, canvas, prefs, savePrefs, gfx: gfxPage });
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
    daySync.save();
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
  // (A change of render scale alone leaves an open popover where it is.)
  if (app.menu && (Math.round(r.width) !== Math.round(app.W) || Math.round(r.height) !== Math.round(app.H))) closeMenu();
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
function measureHud() {
  const st = stage.getBoundingClientRect();
  app.hud = hudBugs
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width && r.height)
    .map((r) => ({ x0: r.left - st.left, x1: r.right - st.left, y1: r.bottom - st.top }));
}
const hudObserver = new ResizeObserver(measureHud);
for (const el of hudBugs) hudObserver.observe(el);
hudObserver.observe(stage);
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
// How far up the screen the dock and the hint reach, so what stands over them clears them.
function measureStack() {
  const up = (el) => {
    const r = el.getBoundingClientRect();
    return r.height ? Math.max(0, Math.round(window.innerHeight - r.top)) : 0;
  };
  gameEl.style.setProperty("--dock-up", `${up(actions)}px`);
  gameEl.style.setProperty("--hint-up", `${strip.textContent ? up(strip) : 0}px`);
}
const stackObserver = new ResizeObserver(measureStack);
stackObserver.observe(actions);
stackObserver.observe(strip);
window.addEventListener("resize", measureStack);

// Today, which moves on at midnight (rollDay). A game keeps the day it began on.
const dailyClock = createDailyClock();
let dateKey = dailyClock.today();
function rollDay() {
  daySync.pull();
  const now = dailyClock.today();
  if (now !== dateKey) {
    dateKey = now;
    if (!activeGame()) refreshPreview();
  }
  return dateKey;
}

// ---------------------------------------------------------------- game flow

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
  // The Daily's first snap shipped for the date (first-snaps.js): the game starts on it or on the worker's, whichever is first.
  shippedFirst: (day, book) => shippedFirstSnap(day, book),
  prefs,
  savePrefs,
  syncPrefs: daySync.pull,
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
      tape = null;
      if (window.scrollY) window.scrollTo(0, 0);
      hudCenter.hidden = true;
      tapeCaption.hidden = true;
      lowerThird.hidden = true;
    },
    snapStarted: () => easeCamera(app.cam, camGoal(app.state, app.huddle), 0, true),
    bark: (text) => showBark(text),
    banner: (text, tone) => showBanner(text, tone),
    shake: (amount) => shake(amount),
    cheer: (level) => (cheer.level = level),
    lowerThird: (entry) => {
      entry.playName = snapPlayName(app.state, app.scenario);
      showLowerThird(entry);
      saveResume();
    },
    dots: () => buildDots(),
    replayStarted: () => {
      lowerThird.hidden = true;
      queueMicrotask(() => app.replay && tapeStarted());
    },
    tape: (beat) => tapeBeat(beat),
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
      hide: () => hideRadio(),
    },
  },
});
const { currentBook, buildDaily, nextSnap, act, replayTheCall, skipAhead, skipFilm, doSnap, throwTo, startReplay } = flow;

// A Daily left partway today picks up where it was, unless he asks for a fresh one.
let resuming = null;
async function newGame(opts = {}) {
  const today = rollDay();
  const day = opts.dateKey || today;
  resuming = null;
  const kept = opts.resume ? keptDaily(prefs, day, currentBook()) : null;
  if (kept) {
    // The snap he left off on has to be built before the game takes the field.
    const mine = (resumeWait = {});
    showLoading("Building the next snap…");
    await buildDaily(day);
    if (resumeWait !== mine) return;
    resumeWait = null;
    resuming = kept;
  } else if (prefs.resume && prefs.resume.dateKey === day) {
    delete prefs.resume;
    savePrefs();
  }
  return flow.newGame({ dateKey: day });
}
let resumeWait = null;
function saveResume() {
  const g = app.game;
  if (!g || g.mode !== "daily" || (g.options.dateKey || dateKey) !== dailyClock.today()) return;
  const kept = keepDaily(g);
  if (kept) prefs.resume = kept;
  else delete prefs.resume;
  savePrefs();
}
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
    bark: (text) => {
      // A timeout ends what was being said for that down.
      if (/^Timeout called/.test(text || "")) {
        events.emit(EV.PHASE, { from: "presnap", to: "dead", phase: "dead" });
        if (app.state && app.state.phase === "presnap") events.emit(EV.PHASE, { to: app.huddle ? "call" : "line", phase: "presnap" });
      }
      const cue = situationCueOf(text || "");
      if (cue) sound.situationCue(cue);
      showBark(text, 3500);
    },
    banner: (text, tone) => {
      const cue = situationCueOf(text || "");
      if (cue) sound.situationCue(cue);
      showBanner(text, tone);
    },
    lowerThird: (entry) => showLowerThird(entry),
    hideLowerThird: () => (lowerThird.hidden = true),
    radio: { hide: () => hideRadio() },
    situationSummary: () => {
      const over = app.game && app.game.sitGame && app.game.sitGame.over;
      if (over) sound.situationCue(over.achieved ? "won" : "lost");
      showSituationSummary();
    },
  },
});
// The sound that goes with a Situations message.
function situationCueOf(text) {
  if (/^(Timeout called|Defense calls timeout|2:00 Warning|End of Q)/.test(text)) return "whistle";
  if (/^Spiked it/.test(text)) return "spike";
  if (/^(Knelt it|Victory formation)/.test(text)) return "kneel";
  if (/^Punted /.test(text)) return "punt";
  if (/FG GOOD/.test(text)) return "kickGood";
  if (/^PAT Good/.test(text)) return "patGood";
  if (/(FG|PAT) Missed/.test(text)) return "kickMissed";
  return /^ONSIDE RECOVERED/.test(text) ? "recovered" : null;
}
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
  return createGame("daily", KNOBS, { dateKey, prebuilt: { scenarios: [], weather: null }, playbook: currentBook() });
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
  const kept = resuming;
  resuming = null;
  if (kept && game.mode === "daily" && kept.dateKey === game.options.dateKey && kept.playbook === game.options.playbook && kept.total === game.total) {
    game.snaps = kept.snaps.slice();
    game.stats = { ...game.stats, ...kept.stats };
    game.index = game.snaps.length;
    game.rating = passerRating(game.stats);
  }
  app.theme = themeFor(game);
  prepareTheme(app.theme);
  tv.wear(document.body, ourLook(app.theme));
  guardBack();
  wipeIn();
  coached = prefs.coach && (prefs.coachedGames || 0) < COACHED_GAMES ? { game, snapped: false } : null;
  closeOverlay();
  buildDots();
}

let slowTimer = null;
let onLeaveSlow = null;
let keyWait = 0;
function showLoading(text) {
  clearTimeout(slowTimer);
  const graphic = tv.loading({ tag: showTag(), text });
  openOverlay(tv.page(app.theme ? tv.wear(graphic, ourLook(app.theme)) : graphic), { name: "loading", onClose: null });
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
  openOverlay(tv.page(sheet), { name: "slow", onClose, go: retry });
  onLeaveSlow = onLeave;
  again.focus({ preventScroll: true });
}

// A long load of the new renderer: play now with today's, or wait on.
let wayOutUp = false;
function offerWayOut(offer) {
  if (!offer) {
    if (wayOutUp && app.overlayName === "slow") closeOverlay();
    return;
  }
  const fit = { flex: "1 1 auto", padding: "0 12px", whiteSpace: "nowrap" };
  const leave = h("button", { class: "tv-slow-primary", type: "button", style: fit, onclick: () => offer.go() }, offer.leave);
  const wait = h("button", { type: "button", style: fit, onclick: () => closeOverlay() }, offer.wait);
  openOverlay(tv.page(tv.sheet("Taking a while", closeOverlay, h("p", { class: "tv-slow-copy", text: offer.say }), h("div", { class: "tv-slow-actions" }, leave, wait))), { name: "slow", onClose: closeOverlay, go: offer.go });
  wayOutUp = true;
  onLeaveSlow = () => {
    wayOutUp = false;
    offer.closed();
  };
  leave.focus({ preventScroll: true });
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
  const yards = yardsText(entry, isSituation() ? null : s.togo);
  const g = entry.grade;
  clear(lowerThird).append(
    h("span", { class: `lt-grade g-${mark(g.play)}`, text: playText(g.play) }),
    h("span", { class: "lt-main" }, h("b", { text: what }), tgt && r.kind !== "sack" ? ` · ${tgt.label}` : "", yards ? h("span", { class: "lt-yds", text: ` ${yards}` }) : ""),
    entry.firstDown && !s.result.td && !entry.twoPt ? h("span", { class: "lt-tag", text: "1st down" }) : g.gradedAsRead && r.kind !== "complete" ? h("span", { class: "lt-tag soft", text: "Right read" }) : g.label && g.label.slice(0, 4).toLowerCase() !== what.slice(0, 4).toLowerCase() ? h("span", { class: "lt-tag soft", text: g.label }) : null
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
function hideRadio() {
  radio.hidden = true;
  radio.classList.remove("relay");
}

// A short team-color wipe into a new game. It takes no input.
function wipeIn() {
  if (reduceMotion.matches) return;
  const el = h("div", { class: "wipe", "aria-hidden": "true" });
  document.body.append(el);
  setTimeout(() => el.remove(), 450);
}

// A short camera jolt on big hits; off with reduced motion.
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
function shake(amount) {
  if (!reduceMotion.matches) app.shake = Math.max(app.shake || 0, amount);
}

function showBanner(text, tone) {
  clear(hudCenter).append(h("div", { class: `big ${tone || ""}`, text }));
  if (!isSituation()) bark.hidden = true;
  hudCenter.hidden = false;
  clearTimeout(app.bannerTimer);
  app.bannerTimer = setTimeout(() => (hudCenter.hidden = true), 1400);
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
  const grade = gameGrade(g);
  r.hidden = grade === null;
  if (grade !== null) $("[data-rating-val]").textContent = grade.toFixed(1);
}

// ---------------------------------------------------------------- UI refresh

// UI updates are batched and run right after the next paint, so input
// handlers return immediately and the field responds in the same frame.
const ui = { dirty: false, phaseKey: "" };
function refreshAll() {
  ui.dirty = true;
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
}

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
  const was = gameEl.className;
  const taped = !!app.replay || !!film;
  gameEl.classList.toggle("broadcast", !!live || taped);
  gameEl.classList.toggle("is-situation", sitMode);
  gameEl.classList.toggle("is-tape", taped);
  gameEl.classList.toggle("is-huddle", !live && !!s && s.phase === "presnap");
  gameEl.classList.toggle("is-result", !live && !taped && !!s && s.phase === "dead");
  if (gameEl.className !== was) syncStageSize();
  measureStack();
}

function phaseKey() {
  const s = app.state;
  if (!s) return "";
  const p = s.phase === "air" || s.phase === "yac" ? "live" : s.phase;
  const stage = p === "presnap" && app.flow ? app.flow.stage + (app.flow.replaying ? "r" : "") : "";
  const ser = isSituation() && app.game.sitGame ? app.game.sitGame.series : null;
  const sitKey = isSituation()
    ? `:${app.game.recap ? "r" : ""}${app.game.specialResult ? "s" : ""}${app.game.pendingTwoPt ? "2" : ""}${ser && ser.pendingTry && !app.game.pendingTwoPt ? "t" : ""}${ser && ser.over ? "o" : ""}`
    : "";
  return `${s.setup.seed}:${p}:${app.huddle}:${stage}${sitKey}${app.replay ? ":tape" : ""}${film ? ":film" : ""}`;
}

const enterTimers = new WeakMap();
function animateIn(el, on) {
  if (!on) return;
  el.classList.remove("enter");
  void el.offsetWidth;
  el.classList.add("enter");
  // Off again once it has played, so a later rebuild doesn't replay it.
  clearTimeout(enterTimers.get(el));
  enterTimers.set(el, setTimeout(() => el.classList.remove("enter"), 320));
}

// What the panel shows: a new snap or a new side of it starts at the top;
// within one, open sections and the scroll position stay.
const shownPanel = { state: null, key: "", open: new Set() };
function refreshPanel() {
  const s = app.state;
  if (!s) return;
  const frag = [];
  const touch = touchOnly();
  if (isSituation()) {
    const showGrade = s.phase === "dead" && !!app.lastEntry && !app.game.recap && !app.game.specialResult;
    frag.push(situationSideCard(app.game, { compact: showGrade || (s.phase === "presnap" && app.game.snapSeq > 1) }));
    if (showGrade) frag.push(gradeCard(app, app.lastEntry));
    else if (!app.game.recap && !app.game.specialResult) frag.push(huddleSheet(app, { touch }));
  } else if (s.phase === "dead" && app.lastEntry) {
    frag.push(gradeCard(app, app.lastEntry), driveCard());
  } else {
    frag.push(huddleSheet(app, { touch }));
  }
  const key = `${s.phase === "dead" ? (app.lastEntry ? "graded" : "dead") : "pre"}:${isSituation() ? `${!!app.game.recap}${!!app.game.specialResult}` : ""}`;
  const fresh = shownPanel.state !== s || shownPanel.key !== key;
  if (fresh) {
    shownPanel.state = s;
    shownPanel.key = key;
    shownPanel.open.clear();
  } else {
    shownPanel.open = new Set([...panel.querySelectorAll("details[data-fold][open]")].map((d) => d.dataset.fold));
  }
  const top = fresh ? 0 : panel.scrollTop;
  const focused = !fresh && panel.contains(document.activeElement) ? document.activeElement.closest("details[data-fold]") : null;
  const focusKey = focused && focused.dataset.fold;
  clear(panel).append(...frag);
  for (const d of panel.querySelectorAll("details[data-fold]")) {
    d.open = shownPanel.open.has(d.dataset.fold);
    if (d.dataset.fold === focusKey) d.firstChild.focus({ preventScroll: true });
  }
  panel.scrollTop = top;
  animateIn(panel, fresh);
}

function driveCard() {
  const g = app.game;
  const s = g.stats;
  const line = `${s.comp}/${s.att}, ${Math.round(s.yds)} yds, ${s.td} TD, ${s.ints} INT · rating ${passerRating(s).toFixed(1)}`;
  const grade = gameGrade(g);
  return h("div", { class: "card day-card" }, h("h3", { text: `Today · snap ${g.index} of ${g.total}` }), grade !== null ? h("p", {}, "Grade ", h("b", { text: grade.toFixed(1) }), ` · ${bandOf(grade)}`) : null, h("p", { class: "sub", text: line }));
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
  const label = s.silent ? "Snap (silent)" : huts > 1 ? "Hut (on two)" : s.snapCount === 2 ? "Hut: snap it" : "Snap";
  const tip = huts > 1 ? "Count the safeties, find the pressure, then hut twice." : s.snapCount === 2 ? "One more hut and the ball is snapped." : "Count the safeties, find the pressure, then snap.";
  return { armed, huts, label: keying ? "Reading your call…" : label, tip };
}

// Whether the choice at the mesh is still open: not once he has kept it or asked for the give.
const giveAsked = (s) => !!s.rpoRun && s.rpoRun.asked != null && s.rpoRun.decided == null;
const meshOpen = (s) => !s.qbPulled && !giveAsked(s);

function refreshActions(changed) {
  const s = app.state;
  if (!s) return;
  const out = [];
  const g = app.game;
  if (film) {
    clear(actions).append(btn("Skip replay", ["Space"], () => lookReplay.stop()));
    animateIn(actions, changed);
    return;
  }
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
  } else if (s.phase === "live" || s.phase === "air" || s.phase === "yac") {
    if (s.reads.length) out.push(receiverButtons(app, (id) => throwTo(id)));
    const extra = [];
    const back = checkdownBack(s);
    if (back && !s.reads.some((r) => r.id === back.id) && !s.noPass) extra.push(btn(`Check down: ${back.label}`, ["C"], () => throwTo(back.id)));
    if (s.drop.option && meshOpen(s)) extra.push(btn("Keep it", ["Space"], () => act({ type: "keep" }), "primary"));
    if ((s.drop.rpo || s.drop.option) && meshOpen(s)) extra.push(btn("Give", ["G"], () => act({ type: "give" })));
    if (!s.noPass) extra.push(btn("Throw it away", ["T"], () => act({ type: "throwAway" })));
    if (extra.length) out.push(h("div", { class: "tools" }, extra));
    // Hit with the ball in hand: nothing left to press.
    if (s.tackle && s.phase === "live") {
      for (const b of extra) b.disabled = true;
      for (const el of out) for (const b of el.querySelectorAll("[data-rcv]")) b.classList.add("dim");
    }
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
        if (app.lastEntry) mainBtns.push(...tapeButtons());
        out.push(h("div", { class: "dock-main" }, ...mainBtns));
        const sitTools = situationClockTools(sitCtrl, { phase: "dead" });
        if (sitTools) out.push(...sitTools);
      }
    } else {
      out.push(g.over ? btn("See your day", ["Space"], () => showSummary(), "primary") : btn("Next snap", ["Space"], () => nextSnap(), "primary"));
      if (app.lastEntry) out.push(...(app.replay ? [h("div", { class: "tools" }, tapeButtons())] : tapeButtons()));
    }
  }
  clear(actions).append(...out);
  animateIn(actions, changed);
}

// ---------------------------------------------------------------- teach tape

// The tape's controls, over what snap-flow.js exposes: stopReplay, and the
// running tape's own place and holds (app.replay).
let tape = null;
function tapeButtons() {
  if (!app.replay || !tape) return [btn("Teach tape", ["R"], () => startReplay(), "ghost"), ...(filmOffered() ? [filmButton()] : [])];
  return [btn(tape.held ? "Play" : "Pause", ["P"], () => holdTape()), btn("Next moment", ["→"], () => nextMoment()), btn("Stop tape", ["R"], () => flow.stopReplay())];
}
const toggleTape = () => (app.replay ? flow.stopReplay() : startReplay());
function holdTape() {
  if (!tape) return;
  tape.held = !tape.held;
  refreshAll();
}
function nextMoment() {
  const rp = app.replay;
  if (!rp || !tape) return;
  tape.held = false;
  tape.left = 0;
  rp.holdUntil = 0;
  const next = rp.beats[0];
  // One step short of it: the flow's own step lands on it and marks it.
  rp.i = next ? Math.max(rp.i, Math.ceil(next.t * 60) - 1.01) : app.frames.length;
  flow.tick(1 / 30, performance.now());
  refreshAll();
}
// The caption stays up until the next moment; each hold fits its length.
function tapeBeat(beat) {
  const rp = app.replay;
  if (!rp) {
    tape = null;
    tapeCaption.hidden = true;
    if (app.lastEntry && app.state && app.state.phase === "dead") lowerThird.hidden = false;
    refreshAll();
    return;
  }
  if (!beat || !tape) return;
  tape.at++;
  tape.left = Math.max(1600, Math.min(3200, 900 + beat.text.length * 32));
  tape.words.replaceChildren(h("b", { text: `${beat.title} · ${tape.at}/${tape.count}` }), h("span", { text: beat.text }));
  tapeCaption.hidden = false;
}
function tapeStarted() {
  const rp = app.replay;
  const span = app.frames.length / 60;
  const fill = h("i", { class: "tape-fill" });
  const ticks = rp.beats.map((b) => {
    const t = h("i", { class: "tape-tick" });
    t.style.left = `${Math.min(100, (b.t / span) * 100)}%`;
    return t;
  });
  const words = h("div", { class: "tape-words" });
  tape = { at: 0, count: rp.beats.length, held: false, left: 0, fill, words };
  clear(tapeCaption).append(words, h("div", { class: "tape-line", "aria-hidden": "true" }, fill, ticks));
  hudCenter.hidden = true;
}
// Holds run on played time, so pausing the game keeps the caption.
function tickTape(dtReal, now) {
  const rp = app.replay;
  if (!tape.held) {
    if (rp.holdUntil && tape.left > 0) {
      tape.left -= dtReal * 1000;
      rp.holdUntil = tape.left > 0 ? Infinity : 1;
    }
    flow.tick(dtReal, now);
  }
  if (tape && app.replay) tape.fill.style.transform = `scaleX(${Math.min(1, app.replay.i / app.frames.length).toFixed(3)})`;
}

// ---------------------------------------------------------------- instant replay

// The directed replay the new renderer offers after a big play. While it
// runs the field is laid out as for the teach tape.
let film = null;
const filmOffered = () => !!app.state && !app.replay && !app.runFilm && lookReplay.offered(app.state);
const filmButton = () => {
  const b = btn("Replay", ["I"], () => lookReplay.start(app.state), "ghost");
  b.dataset.film = "1";
  return b;
};
function showFilm(shown) {
  if (shown && !film) {
    const words = h("b", { text: "Replay" });
    film = { s: app.state, lower: !lowerThird.hidden, words, fill: h("i", { class: "tape-fill" }) };
    closeMenu();
    hudCenter.hidden = true;
    lowerThird.hidden = true;
    clear(tapeCaption).append(h("div", { class: "tape-words" }, words), h("div", { class: "tape-line", "aria-hidden": "true" }, film.fill));
    tapeCaption.style.width = "min(320px, calc(100% - 16px))";
    tapeCaption.hidden = false;
    keyNav = false;
    refreshAll();
    flushUI();
  } else if (!shown && film) {
    const was = film;
    film = null;
    tapeCaption.style.width = "";
    if (!app.replay) {
      tapeCaption.hidden = true;
      if (was.lower && was.s === app.state) lowerThird.hidden = false;
    }
    refreshAll();
    flushUI();
  }
  if (!film) return;
  const label = shown.label ? `Replay · ${shown.label}` : "Replay";
  if (film.words.textContent !== label) film.words.textContent = label;
  film.fill.style.transform = `scaleX(${shown.share.toFixed(3)})`;
}

// Rarely-needed line tools live behind "More".
function openMoreTools(ev) {
  const s = app.state;
  if (app.menu && app.menuKind === "more") return closeMenu();
  closeMenu();
  app.menuKind = "more";
  const items = [h("b", { text: "At the line" })];
  const add = (label, sub, fn, key, off = false) => items.push(h("button", { type: "button", disabled: off, onclick: () => (closeMenu(), fn()) }, key ? kbd(key) : null, h("span", { class: "menu-what" }, h("b", { text: label }), sub ? h("small", { text: sub }) : null)));
  add("Hard count", s.silent ? "not on a silent count" : "can make them show their hand", () => act({ type: "hardCount" }), "H", !!s.silent);
  add("Dummy call", "can make them show the real look", () => act({ type: "dummy" }), "D");
  add("Hear the call again", "the play clock keeps running", () => replayTheCall(), "R");
  add("Hot route", "for the man you're looking at", () => openHotRoute(), "F");
  add(s.maxProtect ? "Back to the called protection" : "Max protect", "backs and tight ends stay in", () => act({ type: "maxProtect" }), "P");
  items.push(h("b", { text: `${touchOnly() ? "Tap" : "Click"} a receiver on the field for a hot route.` }));
  placeMenu(h("div", { class: "menu" }, items), ev);
}

// Popovers sit inside the field, clamped by their real size so nothing clips.
// Opened from the dock or a key, one stands over the dock, clear of the QB.
function placeMenu(m, ev, atPointer = false) {
  const r = stage.getBoundingClientRect();
  m.classList.add("pop");
  m.setAttribute("role", "group");
  stage.append(m);
  // Under the score and clock bugs when they are along the top; a list with no room there scrolls.
  let roof = Math.max(2, ...(app.hud || []).filter((b) => b.y1 < r.height / 2).map((b) => b.y1)) + 6;
  let floor = r.height - 12;
  let right = r.width - 8;
  const dock = actions.getBoundingClientRect();
  const over = dock.top < r.bottom && dock.bottom > r.top && dock.height > 0;
  const bug = hudTl.getBoundingClientRect();
  const bugFloor = bug.height && bug.top - r.top > r.height / 2 ? bug.top - r.top - 8 : floor;
  if (over) {
    roof = Math.max(roof, $(".topbar").getBoundingClientRect().bottom - r.top + 6);
    floor = dock.top - r.top - 8;
    right = dock.right - r.left;
    const clock = hudTr.hidden ? bug : hudTr.getBoundingClientRect();
    const wide = m.offsetWidth;
    const from = atPointer && ev && ev.clientX ? Math.max(8, Math.min(ev.clientX - r.left - wide / 2, r.width - wide - 8)) : right - wide;
    if (from + wide < dock.left - r.left) floor = bugFloor;
    else if (from < Math.max(bug.right, clock.right) - r.left) floor = Math.min(floor, bugFloor);
  } else {
    if (r.height > 500) roof = Math.max(roof, $(".topbar").getBoundingClientRect().bottom - r.top + 6);
    floor = bugFloor;
  }
  m.dataset.placed = "1";
  m.style.maxHeight = `${Math.max(160, floor - roof)}px`;
  m.style.overflowY = "auto";
  const mw = m.offsetWidth;
  const mh = m.offsetHeight;
  const touch = !!ev && (ev.pointerType === "touch" || ev.pointerType === "pen");
  const x = ev && ev.clientX ? ev.clientX - r.left : r.width / 2;
  let left = over ? right - mw : x - mw / 2;
  let y = floor - mh;
  if (atPointer && ev && ev.clientY) {
    left = x - mw / 2;
    const py = ev.clientY - r.top;
    // A finger covers what's under it, and the click sent when it lifts would
    // land on the menu: open above the touch, or well clear below it.
    y = touch ? (py - mh - 24 >= roof ? py - mh - 24 : py + 40) : py + 8;
  }
  m.style.left = `${Math.max(8, Math.min(left, r.width - mw - 8))}px`;
  m.style.top = `${Math.max(roof, Math.min(y, floor - mh))}px`;
  // Opened from the keyboard: the focus goes in with it.
  if (keyNav) {
    const first = m.querySelector("button:not([disabled])");
    if (first) first.focus({ preventScroll: true });
  }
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
  if (sitInfo && sitInfo.recap) {
    text = touch ? "Take the field for the next possession." : "Press Space to take the field for the next possession.";
  } else if (sitInfo && sitInfo.pendingTry) {
    text = "Touchdown! Kick the extra point, or go for two.";
  } else if (sitInfo && sitInfo.series && sitInfo.series.over) {
    if (touch) text = sitInfo.canOnside ? "Kick it deep, or declare an onside kick." : "Tap Continue when you're ready.";
    else text = sitInfo.canOnside ? "Press Space for a normal kickoff, or O for a declared onside kick." : "Press Space to continue.";
  } else if (sitInfo && app.game.over) {
    text = touch ? "Final whistle. See your summary." : "Final whistle. Press Space to see your summary.";
  } else if (s.phase === "presnap") {
    const f = app.flow;
    // The buttons carry their own keys: the routine lines are for a new player only.
    const teach = coaching() && app.game.snaps.length === 0;
    if (app.huddle && f.stage === "call") text = f.replaying ? "Hearing it again. The play clock holds." : !teach ? "" : "The call is coming in. Learn your reads, then skip ahead once you have it.";
    else if (app.huddle && f.stage === "relay") text = teach ? "Your QB gives it to the huddle. This sheet goes away at the line." : "";
    else if (app.huddle && f.stage === "recall") text = app.recall ? "Relay the call to the huddle: tap the words in order." : `Find ${app.wristband.num} on your wristband.`;
    else if (app.huddle) text = "";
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
      } else if (cue.armed || coaching()) {
        text = cue.tip;
      }
    }
  } else if (s.phase === "live" && !s.tackle && !giveAsked(s)) {
    if (s.drop.option && s.ball.state === "held" && meshOpen(s)) text = "Read the ringed end: he crashes, keep it. He sits, give it.";
    else if (s.drop.shovel && s.ball.state === "held" && s.t < s.drop.mesh && meshOpen(s)) text = "Read the ringed end: he chases the back, flip it to the shovel. He sits, let it ride.";
    else if (s.drop.rpo && s.ball.state === "held" && s.t < s.drop.mesh && !s.drop.run) text = "Read the ringed defender: he steps up, throw it. He drops, let it ride.";
    else if (coaching() && s.reads.length && !s.noPass && s.ball.state === "held") text = touch ? "Tap a receiver, or his button, to throw." : "Press a receiver's number, or click him, to throw.";
  } else if (s.phase === "dead" && !app.replay && !film) {
    if (sitInfo) {
      if (sitInfo.nextRunoff && sitInfo.nextRunoff.expires && sitInfo.timeout) {
        text = touch ? "The clock runs out before the next snap: call timeout!" : "Clock runs out before the next snap — press O for timeout!";
      } else if (coaching() && sitInfo.series.running && sitInfo.series.us <= sitInfo.series.them && (sitInfo.timeout || sitInfo.spike)) {
        text = "Go to the next snap, or stop the clock first.";
      }
    } else if (app.lastEntry) {
      if (app.game.over) text = "That's your five.";
      else if (coaching() && app.game.snaps.length === 1) text = "The teach tape walks you back through the play.";
    }
  }
  strip.textContent = text;
  refreshKeyline();
  const coachActive = coaching() && s.phase !== "dead" && !(sitInfo && (sitInfo.recap || sitInfo.pendingTry || (sitInfo.series && sitInfo.series.over)));
  strip.classList.toggle("coach", coachActive);
}

// The keys for this step that no button on screen shows.
function refreshKeyline() {
  const s = app.state;
  const items = [];
  const k = (keys, label) => items.push(h("span", {}, kbd(...keys), label));
  const sitInfo = isSituation() ? sitCtrl.availableActions() : null;
  const between = sitInfo && (sitInfo.recap || sitInfo.pendingTry || (sitInfo.series && sitInfo.series.over));
  // (Between possessions the buttons carry every key.)
  if (!between && s.phase === "presnap" && !app.huddle) {
    k(["R"], "hear the call again");
    k(["F"], "hot route");
    k(["?"], "all keys");
  } else if (!between && s.phase === "live" && !s.tackle) {
    if (!s.noPass && !(s.drop.option && !s.qbPulled)) {
      const n = s.reads.length;
      if (n) k([n > 1 ? `1–${n}` : "1"], "throw");
      const back = checkdownBack(s);
      // (A back who isn't a read has his own button.)
      if (back && s.reads.some((r) => r.id === back.id)) k(["C"], "check down");
    }
  } else if (!between && s.phase === "dead" && app.replay) {
    k(["Esc"], "stop tape");
  }
  if (film) items.length = 0;
  clear(keyline).append(...items);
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
    parts.push(h("span", { text: `${Math.min(app.game.total, app.game.index + (s.phase === "dead" ? 0 : 1))}/${app.game.total}` }));
    parts.push(h("span", { class: "dd", text: sit.dd }), h("span", { text: sit.spot }));
    if (s.weather && s.weather.kind !== "clear") parts.push(h("span", { class: "soft", text: plainWeather(s.weather) }));
    clear(hudTl).append(...parts);
  }
  const right = [];
  const liveTwoPt = isSituation() && app.game.pendingTwoPt;
  if (s.phase === "presnap") {
    if (liveTwoPt) right.push(h("span", { class: "soft", text: "2-Pt Try" }), h("span", { class: "playclock", text: "Untimed" }));
    else right.push(h("span", { class: "soft", text: app.huddle ? "Huddle" : "Line" }), h("span", { class: "playclock", "data-playclock": "" }));
  } else if (s.phase === "dead") {
    // (The coverage is on the card; the tape names it here.)
    if (app.replay && app.lastEntry && app.lastEntry.grade && app.lastEntry.grade.coverage) right.push(h("span", { text: app.lastEntry.grade.coverage }));
  } else right.push(h("span", { class: "playclock", "data-stopwatch": "", text: pocketTime(s).toFixed(1) }));
  clear(hudTr).append(...right);
  hudTr.hidden = !right.length;
}

// Seconds since the snap, from the snap until the series has taken the result.
function liveElapsed(s) {
  if (s.phase === "presnap" || app.lastEntry || app.scenario.isTwoPt) return null;
  return s.phase !== "dead" || (app.recorded && !app.game.over && !app.game.recap && !app.game.specialResult && app.frames.length) ? s.t : null;
}

function tickHud() {
  const s = app.state;
  if (!s) return;
  if (isSituation()) updateSituationClockHud(hudTl, app.game, panel, liveElapsed(s));
  const pc = hudTr.querySelector("[data-playclock]");
  if (pc && s.phase === "presnap") {
    pc.textContent = String(Math.max(0, Math.ceil(s.playClock)));
    pc.classList.toggle("low", s.playClock < 5 && (!s.huddleFrozen || isSituation()));
  }
  // The receiver button his eyes are on.
  const eyesId = s.phase === "live" && !s.tackle && s.qbEyes ? s.qbEyes.id : null;
  if (eyesId !== app.eyesShown) {
    app.eyesShown = eyesId;
    for (const el of actions.querySelectorAll("[data-rcv]")) el.classList.toggle("eyes", el.dataset.rcv === eyesId);
  }
  const sw = hudTr.querySelector("[data-stopwatch]");
  if (sw) sw.textContent = pocketTime(s).toFixed(1);
  // Rhythm bar
  if (s.phase === "live" || (s.phase === "air" && s.beats)) {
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
        // (Numbers here would read as the reads' numbers.)
        if (band !== bar.bands[0] && band !== bar.bands[1]) continue;
        const lab = h("b", { text: band.label === "plant" ? "Plant" : "Hitch" });
        if (band === bar.bands[1] && (band.at - bar.bands[0].at) * (rhythm.clientWidth || 300) < 44) continue;
        lab.style.left = `${band.at * 100}%`;
        rhythmTrack.append(lab);
      }
      const late = h("i", { class: "late" });
      late.style.left = `${bar.late * 100}%`;
      late.style.right = "0";
      rhythmTrack.append(late);
      const lateLab = h("b", { class: "late", text: "Late" });
      rhythmTrack.append(lateLab);
      rhythm.dataset.built = String(s.setup.seed);
      rhythm.dataset.span = String(span);
    }
    const t = rhythmTime(s);
    const out = !!s.throwInfo || !!s.tackle;
    if (out !== rhythm.classList.contains("out")) {
      rhythm.classList.toggle("out", out);
      const onBeat = !!s.throwInfo && s.beats.some((b) => Math.abs((s.throwInfo.commandT ?? t) - b) <= s.knobs.rhythmWidth);
      rhythm.classList.toggle("on-beat", onBeat);
    }
    const w = rhythm.clientWidth || 1;
    rhythmNow.style.transform = `translateX(${Math.min(w - 3, (t / Number(rhythm.dataset.span)) * w).toFixed(1)}px)`;
  } else rhythm.hidden = true;
  flow.pumpEvents();
}

let barkTimer = null;
function showBark(text, ms = 1500) {
  bark.textContent = text;
  bark.hidden = false;
  clearTimeout(barkTimer);
  barkTimer = setTimeout(() => (bark.hidden = true), ms);
}

// ---------------------------------------------------------------- actions

// ---------------------------------------------------------------- input

function groundAt(ev) {
  const r = canvas.getBoundingClientRect();
  updateBasis(app.cam, app.W, app.H);
  return unproject(app.cam, ev.clientX - r.left, ev.clientY - r.top);
}

function playerAt(ev, filter) {
  const r = canvas.getBoundingClientRect();
  const sx = ev.clientX - r.left;
  const sy = ev.clientY - r.top;
  const s = app.state;
  let best = null;
  let bd = 26;
  for (const p of [...s.offense, ...s.defense]) {
    if (filter && !filter(p)) continue;
    const foot = project(app.cam, p.x, p.y, 0);
    const head = project(app.cam, p.x, p.y, 1.9);
    if (!foot || !head) continue;
    const cy = (foot.y + head.y) / 2;
    // The badge over his head counts as him.
    const chip = app.chips && app.chips.find((c) => c.id === p.id);
    if (chip && sx >= chip.x1 - 3 && sx <= chip.x2 + 3 && sy >= chip.y1 - 3 && sy <= chip.y2 + 3) return p;
    const d = Math.hypot(sx - foot.x, (sy - cy) * 0.6);
    const tol = Math.max(18, foot.scale * 0.9);
    if (d < tol && d < bd) {
      bd = d;
      best = p;
    }
  }
  // Past that reach, anywhere on his drawn body.
  return best || bodyAt(sx, sy, [...s.offense, ...s.defense], filter, (x, y, z) => project(app.cam, x, y, z), drawnScale(canvas, app.cam, app.W, app.H, figScale(), lookState));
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
  if (!s || app.paused || ev.button > 0 || lookHolds()) return;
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
  const items = [];
  const called = s.routeMap[p.role];
  items.push(h("b", { text: `${p.label}: hot route` }));
  let n = 0;
  for (const key of [called, ...HOT_ROUTE_OPTIONS.filter((k) => k !== called)]) {
    if (!key || key === "block" || !ROUTES[key]) continue;
    n++;
    items.push(h("button", { type: "button", onclick: () => (act({ type: "hotRoute", id: p.id, route: key }), closeMenu()) }, n <= 9 ? kbd(String(n)) : null, `${routeName(key)}${key === called ? " (called)" : ""}${p.routeKey === key ? " ✓" : ""}`));
  }
  const protect = protectChoice(s, p, called);
  if (protect) items.push(h("button", { type: "button", onclick: () => (act({ type: "protect", id: p.id }), closeMenu()) }, n < 9 ? kbd(String(n + 1)) : null, protect));
  app.menuKind = "route";
  placeMenu(h("div", { class: "menu" }, items), ev, true);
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
    items.push(h("button", { type: "button", onclick: () => pickAudible(i) }, kbd(String(i + 1)), h("span", { class: "menu-what" }, h("b", { text: codeFor(s.book && s.book.id, k) || label }), h("small", { text: `${label} · beats ${c.beats.split(" and ")[0]}` }))));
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
  if (app.menu) app.menu.remove();
  app.menu = null;
}

// Whether he is moving through the controls with Tab or the arrows: then
// Space works the focused control. Otherwise Space is always "go".
let keyNav = false;
window.addEventListener("pointerdown", () => (keyNav = false), true);

// Escape and the browser's Back: close what is on top, else pause.
function goBack() {
  if (!overlay.hidden) {
    if (closeSheet) closeSheet();
    else if (overlayEsc) overlayEsc();
    return;
  }
  if (app.menu) closeMenu();
  else if (film) lookReplay.stop();
  else if (app.replay) flow.stopReplay();
  else showMenu();
}
// One history entry while a game is on, so Back pauses it.
function guardBack() {
  if (history.state && history.state.qb1) return;
  try {
    history.pushState({ qb1: true }, "");
  } catch {
    /* sandboxed */
  }
}
window.addEventListener("popstate", () => {
  if (!activeGame()) return;
  guardBack();
  goBack();
});

window.addEventListener("keydown", (ev) => {
  const tag = ev.target && ev.target.tagName;
  // Browser shortcuts (Ctrl+F, Cmd+R) are the browser's.
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const code = ev.code.replace(/^Numpad(\d)$/, "Digit$1").replace("NumpadEnter", "Enter");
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
  const s = app.state;
  if (!s) return idleKey(ev);
  if ((film || lookHolds()) && !["Slash", "Escape", "Tab"].includes(code) && ev.key !== "?") {
    if (keyNav && (code === "Enter" || code === "Space") && ev.target.closest && ev.target.closest(".topbar button, .topbar a")) return;
    if (/^F\d+$/.test(code)) return;
    ev.preventDefault();
    if (film && !ev.repeat && ["Space", "Enter", "KeyI"].includes(code)) lookReplay.stop();
    return;
  }
  if ((code === "Tab" || code.startsWith("Arrow")) && !app.replay) keyNav = true;
  if (code === "Space") {
    if (keyNav && ev.target.closest && ev.target.closest("button, summary, a")) return;
    ev.preventDefault();
  }
  if (code === "KeyV") return toggleView();
  if (code === "Slash" || ev.key === "?") return showHelp();
  if (code === "Escape") return goBack();
  if (app.menu && (code === "ArrowDown" || code === "ArrowUp")) {
    ev.preventDefault();
    const list = [...app.menu.querySelectorAll("button:not([disabled])")];
    const i = list.indexOf(document.activeElement);
    if (list.length) list[(i + (code === "ArrowDown" ? 1 : i < 0 ? 0 : -1) + list.length) % list.length].focus();
    return;
  }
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
    else if (code === "KeyP") act({ type: "maxProtect" });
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
    if (code === "KeyR") return toggleTape();
    if (code === "KeyI" && actions.querySelector("[data-film]")) return lookReplay.start(s);
    if (app.replay && code === "KeyP") return holdTape();
    if (app.replay && code === "ArrowRight") return nextMoment();
    const g = app.game;
    if (code === "Space") {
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
    .forEach((p, i) => items.push(h("button", { type: "button", onclick: () => (closeMenu(), openRouteMenu(p, null)) }, kbd(String(i + 1)), `${p.label} · ${routeName(p.routeKey)}`)));
  placeMenu(h("div", { class: "menu" }, items), ev);
}

function toggleView() {
  app.cam.mode = app.cam.mode === "all22" ? "broadcast" : "all22";
  $("[data-view-toggle]").textContent = app.cam.mode === "all22" ? "Broadcast" : "All-22";
}
$("[data-view-toggle]").addEventListener("click", toggleView);
const soundBtn = $("[data-sound]");
function syncSound() {
  const text = audio.enabled ? "Sound on" : "Sound off";
  $("[data-sound-label]").textContent = text;
  soundBtn.title = text;
  soundBtn.setAttribute("aria-pressed", String(audio.enabled));
}
const VOLUMES = { low: 0.35, medium: 0.6, high: 0.9 };
const CROWDS = { low: 0.36, medium: 0.54, high: 0.72 };
function applyVolume() {
  if (VOLUMES[prefs.volume]) audio.setVolume({ master: VOLUMES[prefs.volume] });
  if (CROWDS[prefs.crowd]) audio.setVolume({ crowd: CROWDS[prefs.crowd] });
}
applyVolume();
function setSound(on) {
  audio.setEnabled(on);
  prefs.sound = audio.enabled;
  savePrefs();
  syncSound();
}
if (prefs.sound === false) audio.setEnabled(false);
syncSound();
soundBtn.addEventListener("click", () => setSound(!audio.enabled));
// (A touch only counts as a gesture for audio when the finger lifts.)
for (const evName of ["pointerdown", "pointerup", "touchend", "click", "keydown"]) window.addEventListener(evName, () => audio.enabled && audio.unlock(), { once: false, passive: true, capture: true });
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
  resumeWait = null;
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
  gameEl.inert = false;
  keyNav = false;
  syncStageSize();
  audio.setPaused(false);
  if (app.state) {
    app.paused = false;
    easeCamera(app.cam, camGoal(app.state, app.huddle), 0, true);
  } else if (!app.game) {
    showIdle();
  }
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
  closeMenu();
  clear(overlay).append(node);
  overlay.hidden = false;
  gameEl.inert = true;
  syncStageSize();
  requestAnimationFrame(syncMore);
  app.paused = true;
  // A game held under a menu holds its voices too.
  audio.setPaused(!!app.state && !!activeGame() && name !== "loading" && name !== "slow");
  if (!isTv) {
    dressPostgame(node);
    offerNextDaily(node);
    node.setAttribute("role", "dialog");
    node.setAttribute("aria-modal", "true");
    node.tabIndex = -1;
    node.focus({ preventScroll: true });
  }
  const s = app.sitPreview || app.state || app.preview;
  if (s && isTv) easeCamera(app.cam, camGoal(s, false), 0, true);
}

// Settings or controls, over the broadcast menu or over the game.
function openSheet(title, body, { name = null, closed = null } = {}) {
  let under = overlay.hidden ? null : overlay.querySelector(".tv");
  const alone = !under;
  const prevName = app.overlayName;
  if (alone) openOverlay((under = tv.page()), { name, onClose: () => (app.game ? closeOverlay() : showMenu()) });
  else if (name) app.overlayName = name;
  const from = document.activeElement;
  const covered = [...under.children];
  const done = () => {
    closeSheet = null;
    if (alone) return app.game ? closeOverlay() : showMenu();
    el.remove();
    for (const x of covered) x.inert = false;
    app.overlayName = prevName;
    if (closed) closed();
    if (from && from.isConnected) from.focus({ preventScroll: true });
    followDay();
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
function leaveGameFor(label, start, say = "Once another one starts, you can't come back to this one.") {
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
      h("p", { class: "lede", text: say }),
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
  clear(actions).append(btn("Play today's five", ["Space"], () => newGame({ resume: true }), "primary"));
}

function idleKey(ev) {
  if (ev.repeat) return;
  if (ev.code === "Space") {
    ev.preventDefault();
    newGame({ resume: true });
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
  const today = rollDay();
  return Array.from({ length: 21 }, (_, i) => {
    const key = shiftDay(today, -i - 1);
    const [y, m, d] = key.split("-").map(Number);
    return { d: new Date(y, m - 1, d, 12), key };
  }).filter(({ key }) => dailyNumber(key) >= 1);
}

function showSettings(closed = null) {
  const choices = [
    { label: "Sound", value: audio.enabled ? "on" : "off", options: [["on", "On"], ["off", "Off"]], set: (v) => setSound(v === "on") },
    { label: "Volume", value: VOLUMES[prefs.volume] ? prefs.volume : "high", options: [["low", "Low"], ["medium", "Medium"], ["high", "High"]], set: (v) => ((prefs.volume = v), savePrefs(), applyVolume()) },
    { label: "Crowd", value: CROWDS[prefs.crowd] ? prefs.crowd : "high", options: [["low", "Low"], ["medium", "Medium"], ["high", "High"]], set: (v) => ((prefs.crowd = v), savePrefs(), applyVolume()) },
    { label: "Look", value: lookValue(), options: [["auto", "Auto"], ["gameday", "3D"], ["classic", "2D"]], set: setLook },
    ...[lookGraphics()].filter(Boolean),
    { label: "Camera", value: app.cam.mode, options: [["broadcast", "Broadcast"], ["all22", "All-22"]], set: (v) => app.cam.mode !== v && toggleView() },
    { label: "Huddle", value: prefs.huddleStyle || "standard", options: [["standard", "Radio call"], ["recall", "Recall"], ["wristband", "Wristband"]], set: (v) => ((prefs.huddleStyle = v), savePrefs()), note: "Recall: repeat the call from memory. Wristband: find the play by its number." },
    {
      label: "Play calls",
      value: prefs.terminology || "book",
      options: [["book", "Playbook"], ...Object.entries(TERMINOLOGIES).map(([v, t]) => [v, v === "coryell" ? "Coryell" : t.name])],
      set: (v) => ((prefs.terminology = v), savePrefs()),
      note: "The words the coach uses. Coryell calls routes by number.",
    },
    { label: "QB vision", value: prefs.vision === false ? "off" : "on", options: [["on", "QB's eyes"], ["off", "Whole field"]], set: (v) => ((prefs.vision = v === "on"), savePrefs()) },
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
  const pastSel = past.length
    ? h(
        "select",
        {
          "aria-label": "Past dailies",
          onchange: ({ target }) => {
            const day = target.value;
            target.value = "";
            if (!day) return;
            leaveGameFor(`End it and play No. ${dailyNumber(day)}`, () => newGame({ dateKey: day }));
          },
        },
        h("option", { value: "", text: "Replay a past daily…" }),
        past.map(({ d, key }) => {
          const done = prefs.daily && prefs.daily[key];
          return h("option", {
            value: key,
            text: `No. ${dailyNumber(key)} · ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}${done && done.grade != null ? ` · ${done.grade.toFixed(1)}` : ""}`,
          });
        })
      )
    : null;
  openSheet(
    "Settings",
    [
      ...choices.flatMap((c) => [tv.choice(c), c.note ? h("p", { class: "tv-note", text: c.note }) : null]),
      h("label", { class: "tv-select-row" }, h("span", { text: "Team colors" }), teamSel),
      pastSel ? h("label", { class: "tv-select-row" }, h("span", { text: "Past daily" }), pastSel) : null,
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
  followGraphics(overlay, tv.choice, syncMore);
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
    const n = Math.min(g.total, g.snaps.length + 1);
    const grade = gameGrade(g);
    const rating = grade !== null ? ` · ${grade.toFixed(1)} grade` : "";
    return { over, title, say: `Snap ${n} of ${g.total}${rating}`, act: "Resume", go: () => closeOverlay() };
  }
  const five = { over: `Daily No. ${dailyNumber(dateKey)}`, title: "Today's five", go: () => newGame() };
  const kept = keptDaily(prefs, dateKey, currentBook());
  if (kept) return { ...five, say: `Snap ${kept.snaps.length + 1} of ${kept.total}`, act: "Resume", go: () => newGame({ resume: true }) };
  const today = prefs.daily && prefs.daily[dateKey];
  if (today && today.done) {
    return {
      ...five,
      say: today.grade != null ? `Your grade today: ${today.grade.toFixed(1)}` : `Played today · ${today.rating.toFixed(1)} rating`,
      act: "Play again",
    };
  }
  const { home, away } = themeFor(previewGame());
  return { ...five, say: `${teamLook(home).city} against ${teamLook(away).city}`, act: "Play" };
}

function pickBook(id) {
  if (id === currentBook()) return;
  prefs.playbook = id;
  savePrefs();
  buildDaily(dateKey);
  if (!activeGame()) refreshPreview();
}

function showBooks(changed) {
  const picker = tv.bookPicker({
    books: PLAYBOOK_ORDER.map((id) => ({ id, name: PLAYBOOKS[id].displayName, style: PLAYBOOKS[id].qbStyle, say: PLAYBOOKS[id].identity, look: teamLook(TEAMS[PLAYBOOK_TEAMS[id]]) })),
    picked: currentBook(),
    pick: (id) => {
      pickBook(id);
      changed();
    },
  });
  openSheet("Choose your playbook", [picker.el]);
  picker.current().focus({ preventScroll: true });
}

// Out of the game and back to the title.
function quitGame() {
  closeMenu();
  flow.stopWaiting();
  audio.stopPlayCall();
  audio.setSituation({ phase: "huddle", down: 1, lateClose: false, redZone: false });
  if (prefs.resume && app.game && app.game.mode === "daily" && app.game.options.dateKey === prefs.resume.dateKey) {
    delete prefs.resume;
    savePrefs();
  }
  Object.assign(app, { game: null, state: null, scenario: null, replay: null, runFilm: null, afterFilm: null, keying: null, flow: null, lastEntry: null, huddle: false, frames: [] });
  tape = null;
  ui.phaseKey = "";
  for (const el of [panel, actions, keyline, hudTl, hudTr, lowerThird]) clear(el);
  strip.textContent = "";
  for (const el of [hudCenter, tapeCaption, lowerThird, rhythm, bark]) el.hidden = true;
  hideRadio();
  gameEl.className = "game";
  buildDots();
  refreshPreview();
  showMenu();
}

function showPause(g) {
  const lead = menuLead();
  const sit = isSituation();
  const day = (g.options && g.options.dateKey) || dateKey;
  const restart = () => (sit ? sitCtrl.start(g.situation) : newGame({ dateKey: day }));
  const sound = h("button", { type: "button", onclick: () => (setSound(!audio.enabled), (sound.textContent = audio.enabled ? "Sound on" : "Sound off")) }, audio.enabled ? "Sound on" : "Sound off");
  const menu = tv.pauseMenu({
    tag: showTag(),
    over: `Paused · ${lead.over}`,
    title: lead.title,
    say: lead.say,
    resume: () => closeOverlay(),
    items: [
      ["Restart", () => leaveGameFor("Restart", restart, "Restarting clears the plays you've made in this game.")],
      ["Controls", () => showHelp()],
      ["Settings", () => showSettings(() => (sound.textContent = audio.enabled ? "Sound on" : "Sound off"))],
      ["Quit to title", () => leaveGameFor("Quit", quitGame, "Quitting clears the plays you've made in this game.")],
    ],
    foot: [
      sit || day !== dateKey ? h("button", { type: "button", onclick: () => leaveGameFor("End it and play today's five", () => newGame({ resume: true })) }, "Today's five") : null,
      h("button", { type: "button", onclick: () => showSituationPicker() }, "Situations"),
      sound,
    ],
  });
  tv.wear(menu.el, ourLook(app.theme));
  openOverlay(tv.page(menu.el), { name: "menu", go: () => closeOverlay(), onClose: closeOverlay, keys: menu.keys });
  menu.first.focus({ preventScroll: true });
}

// The menu on screen, to bring up to date when the day turns under it.
let shownMenu = null;

// Brings an open menu or end screen up to today. A game under it is left alone.
function followDay() {
  rollDay();
  if (overlay.hidden || closeSheet) return;
  const end = overlay.querySelector("[data-postgame]");
  if (end) return offerNextDaily(end);
  if (app.overlayName !== "menu" || !shownMenu) return;
  if (shownMenu.day !== dateKey) showMenu();
  else if (shownMenu.sync && shownMenu.seen !== savedNow()) {
    const focused = !!document.activeElement && !!document.activeElement.closest(".tv-lead");
    shownMenu.seen = savedNow();
    shownMenu.sync();
    if (focused) overlay.querySelector(".tv-lead").focus({ preventScroll: true });
  }
}
const savedNow = () => JSON.stringify([prefs.daily && prefs.daily[dateKey], prefs.resume]);

function showMenu() {
  rollDay();
  shownMenu = { day: dateKey, sync: null, seen: savedNow() };
  app.sitPickerOpen = false;
  scheduleDailyWarm(250);
  const g = activeGame();
  if (g) return showPause(g);
  const small = (text, onclick) => h("button", { type: "button", onclick }, text);
  const extra = (text, onclick) => h("button", { class: "tv-extra", type: "button", onclick }, text);
  const sound = small("", () => {
    setSound(!audio.enabled);
    sync();
  });
  const bookName = h("b");
  const bookStyle = h("small");
  const book = h("button", { class: "tv-pick", type: "button", "aria-haspopup": "dialog", onclick: () => showBooks(sync) }, h("span", { text: "Playbook" }), bookName, bookStyle);
  // Test and capture tools (?debug) still pick a book through the old list.
  const toolBook = window.qbApp ? h("select", { hidden: true, "aria-label": "Playbook", onchange: () => (pickBook(toolBook.value), sync()) }, PLAYBOOK_ORDER.map((id) => h("option", { value: id, text: PLAYBOOKS[id].displayName, selected: id === currentBook() }))) : null;
  const done = app.game && app.game.over ? extra(isSituation() ? "See summary" : "See your day", () => (isSituation() ? showSituationSummary() : showSummary())) : null;
  const fresh = extra("Start over", () => newGame());
  const third = tv.lowerThird({
    tag: showTag(),
    lead: tv.leadButton(menuLead()),
    side: { title: "Situations", say: `${SITUATIONS.length} real NFL finishes`, go: () => showSituationPicker() },
    strip: [book, done, fresh, sound, small("Settings", () => showSettings(sync)), small("Controls", () => showHelp())],
  });
  if (toolBook) third.append(toolBook);
  function sync() {
    tv.wear(third, ourLook(themeFor(previewGame())));
    third.querySelector(".tv-lead").replaceWith(tv.leadButton(menuLead()));
    const b = PLAYBOOKS[currentBook()];
    bookName.textContent = b.displayName;
    bookStyle.textContent = b.qbStyle;
    if (toolBook) toolBook.value = currentBook();
    fresh.hidden = !keptDaily(prefs, dateKey, currentBook());
    sound.textContent = audio.enabled ? "Sound on" : "Sound off";
  }
  sync();
  shownMenu.sync = sync;
  openOverlay(tv.page(third), { name: "menu", go: () => (rollDay(), menuLead().go()), onClose: null });
}

const TOUCH_CONTROLS = [
  ["Tap a receiver at the line", "Hot route"],
  ["Tap a receiver, or his button", "Throw to him"],
  ["Snap / Next snap", "Skip huddle, hut, or advance"],
  ["Kill / Audible", "Change the play at the line"],
  ["More", "Hard count, dummy call, max protect"],
  ["Check down / Throw it away", "Beside the receiver buttons while live"],
  ["Give / Keep", "On an RPO or zone read"],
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
      [["R"], "Start or stop the teach tape"],
      [["P", "→"], "Pause the tape / next moment"],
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
  if (app.overlayName === "loading" || wayOutUp) return;
  const lead = h("p", {
    class: "tv-help-lead",
    text: "Your QB drops and works his reads on his own. Read the defense before the snap, snap it, and throw on time.",
  });
  openSheet(
    "Controls",
    [lead, ...(touchOnly() ? [tv.controlList(null, TOUCH_CONTROLS)] : KEY_CONTROLS.map(([title, rows]) => tv.controlList(title, rows)))],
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
  });
  openOverlay(list.el, { name: "situations", go: list.go, onClose: back, keys: list.keys });
  list.shown();
}

function showSituationSummary() {
  const g = app.game;
  if (!g || g.mode !== "situation") return;
  openOverlay(
    situationSummaryModal(g, {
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
const keptText = (g) => g.kept.share || `${shareTitle(g)}\n${shareMarks(g.kept.marks)}\n${g.kept.grade == null ? "" : `Grade ${g.kept.grade.toFixed(1)} · `}${g.kept.rating.toFixed(1)} rating`;

function showSummary() {
  const g = app.game;
  const s = g.stats;
  const rating = passerRating(s);
  const grade = gameGrade(g);
  const day = dayCeiling(g.snaps.map((x) => x.grade));
  const graded = (v) => (v != null ? `${v.toFixed(1)} · ${bandOf(v)}` : "Not graded");
  // A perfect day can land anywhere from the 70s to the 90s (it depends on
  // how hard the day's answers were), so the ceiling is said beside the grade.
  const ceiling = grade === null || day.best === null ? null : day.perfect ? "Every play earned the answer's worth: that's the best possible grade today." : `Best possible today: ${day.best.toFixed(1)}.`;
  const comp = tendencies.report(g);
  const share = g.kept ? keptText(g) : shareText(g);
  // (This function runs on its own in scripts/qb-snap-flow.test.js: it uses only what that test hands it.)
  const OUT = { complete: "Complete", incomplete: "Incomplete", int: "Intercepted", sack: "Sacked", scramble: "Scramble", run: "Run" };
  const outcome = (x) => {
    const r = x.result;
    const what = r.td ? "Touchdown" : OUT[r.kind] || r.kind;
    if (r.kind === "incomplete" || r.kind === "int" || !Number.isFinite(r.yards)) return what;
    const togo = x.scenario && x.scenario.togo;
    let n = Math.round(r.yards);
    if (!x.firstDown && !r.td && r.yards > 0 && r.yards < togo && n >= Math.round(togo)) n = Math.floor(r.yards);
    return `${what} ${n >= 0 ? "+" : "−"}${Math.abs(n)}`;
  };
  const list = h(
    "ol",
    { class: "pg-plays", "aria-label": "Your five plays" },
    g.snaps.map((x, i) =>
      h(
        "li",
        { class: `g-${mark(x.grade.play)}` },
        h(
          "details",
          {},
          h(
            "summary",
            {},
            h("b", { class: "pg-mark", text: playText(x.grade.play) }),
            h("span", { class: "pg-play" }, h("strong", { text: x.playName || x.concept }), h("small", { text: `${i + 1} · ${x.grade.label || x.result.kind}` })),
            h("span", { class: "pg-out" }, h("strong", { text: outcome(x) }), h("small", { text: `vs ${x.coverage}` }))
          ),
          x.grade.why ? h("p", { text: x.grade.why }) : null
        )
      )
    )
  );
  const stat = (v, label) => h("div", {}, h("b", { text: String(v) }), h("span", { text: label }));
  const meter = grade === null || day.best === null ? null : h("div", { class: "pg-meter", "aria-hidden": "true", vars: { "--got": `${grade}%`, "--best": `${day.best}%` } }, h("i"), h("em"));
  openOverlay(
    h(
      "div",
      { class: "modal summary", "data-postgame": "", "aria-label": "Final" },
      h(
        "div",
        { class: "pg-grid" },
        h(
          "section",
          { class: "pg-main" },
          h("div", { class: "pg-over", text: `Final · ${shareTitle(g)}${PLAYBOOKS[g.options.playbook] ? ` · ${PLAYBOOKS[g.options.playbook].displayName}` : ""}` }),
          h("h1", { class: "pg-grade", "data-grade": grade === null ? "" : grade.toFixed(1), "data-band": grade === null ? "" : bandOf(grade), text: `${g.kept ? "Replay: " : ""}${graded(grade)}` }),
          g.kept ? h("p", { class: "lede", text: `The day's result is still ${graded(g.kept.grade)}. Copy result copies that one.` }) : null,
          meter,
          ceiling ? h("p", { class: "sub", text: ceiling }) : null,
          h("div", { class: "pg-stats" }, stat(`${s.comp}/${s.att}`, "Comp"), stat(Math.round(s.yds), "Yards"), stat(s.td, "TD"), stat(s.ints, "INT"), stat(rating.toFixed(1), "Rating")),
          list
        ),
        comparisonSection(comp)
      ),
      h(
        "div",
        { class: "cta" },
        h("button", { class: "btn primary", type: "button", text: "Copy result", onclick: (e) => navigator.clipboard && navigator.clipboard.writeText(share).then(() => (e.target.textContent = "Copied")) }),
        h("button", { class: "btn", type: "button", text: "Play it again", onclick: () => newGame({ dateKey: g.options.dateKey }) }),
        h("button", { class: "btn", type: "button", text: "Menu", onclick: () => showMenu() })
      )
    )
  );
}

// After an earlier day's Daily, today's is the way on, unless it is played too.
function offerNextDaily(node) {
  const bar = node.hasAttribute("data-postgame") && node.querySelector(".cta");
  const g = app.game;
  if (!bar || !g || g.mode !== "daily") return;
  const today = rollDay();
  const had = bar.querySelector("[data-next-daily]");
  const done = prefs.daily && prefs.daily[today] && prefs.daily[today].done;
  const want = g.options.dateKey < today && !done ? today : null;
  if ((had ? had.dataset.nextDaily : null) === want) return;
  if (had) had.remove();
  bar.firstElementChild.classList.toggle("primary", !want);
  bar.toggleAttribute("data-many", !!want);
  if (want) bar.prepend(h("button", { class: "btn primary", type: "button", "data-next-daily": want, text: `Play Daily No. ${dailyNumber(want)}`, onclick: () => newGame({ resume: true }) }));
}

// The end screen's headline, set as a broadcast graphic: the number large, the band beside it.
function dressPostgame(node) {
  const head = node.querySelector(".pg-grade[data-grade]");
  if (!head || !head.dataset.grade) return;
  const replay = head.textContent.startsWith("Replay");
  head.setAttribute("aria-label", head.textContent);
  head.replaceChildren(...[replay ? h("small", { text: "Replay" }) : null, h("b", { text: head.dataset.grade }), h("span", { text: head.dataset.band })].filter(Boolean));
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
  const pause = overlay.querySelector(".tv-pause");
  if (pause) {
    const r = pause.getBoundingClientRect();
    if (r.width > app.W * 0.7) return { left: 0.05, right: 0.95, top: 0.08, bottom: Math.max(0.36, (r.top - 14) / app.H) };
    return { left: Math.min(0.68, (r.right + 16) / app.W), right: 0.96, top: 0.08, bottom: 0.88 };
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
  return cameraGoal(app.cam, state, app.W / app.H, !!app.replay, safe ? { huddle: false, figScale: figScale(), safe, holdBottom: true } : { huddle, figScale: figScale(), cardTop });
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
let voicesHeld = false; // while ?gfx=new builds a stadium
let hudTimer = 0;
let paceOwed = 0; // ms the picture's clock runs behind the page's
// The scaler in gameday/policy.js. A step down needs a quarter of
// recent frames to miss (a few long frames at load or a snap don't); a step
// back up needs three seconds of clean frames, which a 60 Hz display meets
// at 16.7 ms. A level that fails right after a step up isn't retried.
const scaleQuality = qualityScaler({ steps: QUALITY.length, start: quality });
function adaptQuality(dtMs, now) {
  const ph = app.state && !app.paused ? app.state.phase : "";
  const next = scaleQuality(dtMs, now, !!app.replay || ph === "live" || ph === "air" || ph === "yac");
  if (next === quality) return;
  quality = next;
  resize();
}

function frame(now) {
  const gap = now - last;
  last = now;
  if (!document.hidden) adaptQuality(Math.min(100, gap), now);
  const paced = pacedGap(gap);
  paceOwed += gap - paced;
  const dtReal = Math.min(0.1, paced / 1000);
  const t0 = app.perfLog ? performance.now() : 0;
  const s = app.sitPreview || app.state || app.preview;
  const activeTheme = app.sitTheme || app.theme;
  if (s && s === app.state && app.paused) heldMs += paced;
  const pictureNow = (now - paceOwed - heldMs) / 1000;
  if (!app.paused && (voicesHeld || lookHolds())) {
    voicesHeld = lookHolds() && !!app.state;
    audio.setPaused(voicesHeld);
  }
  if (s && s === app.state && !app.paused && !lookHolds()) {
    if (app.replay && tape) tickTape(dtReal, now);
    else flow.tick(dtReal, now);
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
      hudTimer = 0;
      tickHud();
    }
  }
  if (s) {
    // During the teach tape, frame the replayed moment, not the final whistle.
    const camState = app.replay ? { ...s, phase: s._replayBallAir ? "air" : "live", carrier: null, qbRunner: false } : s;
    const huddleK = s === app.state && app.flow && s.phase === "presnap" ? lineProgress(app.flow) : 1;
    easeCamera(app.cam, camGoal(camState, huddleK < 1), dtReal);
    const aids = app.aids || KNOBS.readAids;
    const presnap = s.phase === "presnap";
    // Behind a menu the field is only a backdrop: no gameplay marks.
    const clean = s !== app.state || !overlay.hidden;
    app.chips = [];
    const view = {
      aids,
      clean,
      coach: clean,
      chips: app.chips,
      routes: presnap && !clean ? routesForView(s) : null,
      hud: app.hud || [],
      routeNames: presnap && app.routeCache ? app.routeCache.names : null,
      hoverId: app.hoverId,
      // No defensive markers before the snap: the defense reads from how it
      // lines up. Live, the RPO or option conflict defender stays ringed.
      keyDefender: !clean && s.conflictId && s.phase === "live" && !s.tackle ? s.conflictId : null,
      huddle: huddleK < 1,
      vision: clean ? null : visionView(s, pictureNow),
      focusId: clean ? null : presnap ? app.hoverId : s.qbEyes && s.qbEyes.id,
      knownRoutes: !clean && !presnap ? knownRoutesFor(s) : null,
      // Defenders' roles only on the film after the play: before it, you
      // read them from where they line up.
      defLabels: !clean && s.phase === "dead",
      reveal: !clean && s.phase === "dead",
      tele: !clean && app.replay ? app.replay.tele : null,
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
  cheer.level *= Math.pow(0.995, Math.max(0, paced) * 0.06);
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
dailyClock.watch(followDay);
daySync.watch(followDay);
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

export { app, leadPoint };
