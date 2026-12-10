import { DT, LINE_CLOCK, FAST_CLOCK, command, step, leadPoint, boxCount } from "./sim/engine.js";
import { DIFFICULTIES } from "./sim/difficulty.js";
import { createGame, nextScenario, startSnap, snapSetup, recordSnap, todayKey, dailyNumber, startClock, tickClock, isClockMode, punt, spike, timeout, fieldGoal } from "./sim/game.js";
import { CONCEPTS, PACKAGES, FORMATIONS, TERMINOLOGIES } from "./sim/offense.js";
import { COVERAGES } from "./sim/defense.js";
import { buildRoutePath, HOT_ROUTE_OPTIONS, ROUTES } from "./sim/routes.js";
import { passerRating } from "./sim/grading.js";
import { createCamera, cameraGoal, easeCamera, unproject, project, updateBasis } from "./render/camera.js";
import { render, cheer } from "./render/renderer.js";
import { h, kbd, clear } from "./ui/dom.js";
import { situationCard, callCard, readCard, progressionCard, resultCard, receiverButtons, situationLine, fmtClock, routeName, weatherLabel, keysTable } from "./ui/panels.js";
import { createOracle } from "./app/oracle-client.js";
import { createAudio } from "./ui/audio.js";
import { BRAND } from "./brand.js";
import { FAMILY_NAMES, shellLabel } from "./sim/defense.js";

const audio = createAudio();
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

const STORE = "qb-game:v1";
const prefs = loadPrefs();

const app = {
  game: null,
  state: null,
  scenario: null,
  diffKey: prefs.diff || "pro",
  knobs: null,
  cam: createCamera(),
  huddle: false,
  paused: true,
  frames: [],
  replay: null,
  hoverId: null,
  eventsSeen: 0,
  throwArm: null,
  lobArmed: false,
  keys: new Set(),
  lastPhase: null,
  lastEntry: null,
  menu: null,
};

// ---------------------------------------------------------------- setup

function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(STORE)) || {};
  } catch {
    return {};
  }
}

function savePrefs() {
  try {
    localStorage.setItem(STORE, JSON.stringify(prefs));
  } catch {
    /* private mode */
  }
}

// Render scale drops a step when frames run long (phones, throttled CPUs) and
// climbs back when there's headroom.
const QUALITY = [1, 0.8, 0.66, 0.5];
// High-density phones start a step down: the extra pixels aren't visible at arm's length.
let quality = (window.devicePixelRatio || 1) >= 2 && Math.min(screen.width, screen.height) < 700 ? 1 : 0;
function resize() {
  const r = stage.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2) * QUALITY[quality];
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  app.W = r.width;
  app.H = r.height;
  app.dpr = dpr;
}
window.addEventListener("resize", resize);

const dateKey = todayKey();
const oracle = createOracle();

// ---------------------------------------------------------------- game flow

async function newGame(mode, opts = {}) {
  app.diffKey = opts.diff || app.diffKey;
  prefs.diff = app.diffKey;
  savePrefs();
  // The Daily is the same game for everyone: Pro physics and defenses. Your
  // level only decides which read aids you see.
  app.knobs = DIFFICULTIES[mode === "daily" ? "pro" : app.diffKey];
  app.aids = DIFFICULTIES[app.diffKey].readAids;
  closeMenu();
  const quiz = mode === "quiz";
  const options = { dateKey: opts.dateKey || dateKey, ...opts, quiz, analyze: !quiz, asyncAnalyze: true, terminology: prefs.terminology || "westCoast" };
  app.quizTally = { right: 0, total: 0 };
  app.lastEntry = null;
  if (mode === "daily") {
    // The daily is simulated off the main thread (and cached), so the page
    // never freezes while it's built.
    let prebuilt = dailyCache.get(options.dateKey);
    if (!prebuilt) {
      showLoading("Building today's five…");
      prebuilt = await buildDaily(options.dateKey);
    }
    options.prebuilt = prebuilt;
  }
  app.game = createGame(quiz ? "practice" : mode, app.knobs, options);
  closeOverlay();
  buildDots();
  nextSnap({ huddle: !quiz });
}

function lineClockFor(game, huddle) {
  if (!huddle && game.mode === "twoMinute") return FAST_CLOCK;
  return prefs.fastClock ? FAST_CLOCK : LINE_CLOCK;
}

const dailyCache = new Map();
function buildDaily(day) {
  const key = day;
  if (!dailyCache.has(`p:${key}`)) {
    const p = oracle.daily(DIFFICULTIES.pro, { dateKey: day }).then((d) => {
      dailyCache.set(key, d);
      return d;
    });
    dailyCache.set(`p:${key}`, p);
  }
  return dailyCache.get(`p:${key}`);
}

function showLoading(text) {
  openOverlay(h("div", { class: "modal" }, h("div", { class: "loading" }, h("span", { class: "spinner" }), text)));
}

function nextSnap({ huddle = true, clockAlreadyRun = false } = {}) {
  const game = app.game;
  if (game.over) return showSummary();
  closeMenu();
  app.pendingThrow = null;
  // The 40 seconds at the line stand in for the NFL's whole 40-second clock,
  // huddle included; hurrying to the line takes about 6 seconds before the
  // 25-second hurry-up clock starts.
  if (!clockAlreadyRun && !startClock(game, huddle ? 0 : 6)) return showSummary();
  app.scenario = nextScenario(game);
  app.state = startSnap(game, app.scenario);
  app.state.lineClock = lineClockFor(game, huddle);
  app.state.playClock = app.state.lineClock;
  // The play clock starts when the huddle breaks, so the call never eats
  // into the time for reads.
  app.state.huddleFrozen = huddle;
  if (!app.scenario.analysis && game.options.analyze) {
    // Off-thread: the answer key is ready long before the play is over.
    const sc = app.scenario;
    sc.analysisPromise = oracle.analyze(snapSetup(game, sc)).then((a) => {
      sc.analysis = a;
      if (app.scenario === sc) app.state.analysis = a;
      return a;
    });
  }
  app.huddle = huddle;
  app.callTyped = false;
  app.frames = [];
  app.replay = null;
  app.eventsSeen = 0;
  app.lobArmed = false;
  app.throwArm = null;
  app.paused = false;
  app.lastEntry = null;
  app.recorded = false;
  app.quiz = null;
  app.routeCache = null;
  setupHuddle(huddle);
  hudCenter.hidden = true;
  tapeCaption.hidden = true;
  app.beatIdx = 0;
  audio.situation(app.scenario.down, isClockMode(app.game) && app.game.drive.clock < 40, {
    redZone: app.scenario.los >= 80,
    twoMinute: app.game.mode === "twoMinute",
    hurryUp: !huddle,
  });
  easeCamera(app.cam, cameraGoal(app.cam, app.state, app.W / app.H), 0, true);
  refreshAll();
}

function finishSnap() {
  app.recorded = true;
  const sc = app.scenario;
  if (sc.analysisPromise && !sc.analysis) {
    const st = app.state;
    sc.analysisPromise.then(() => app.state === st && completeSnap());
    return;
  }
  completeSnap();
}

const PRESNAP_FLAGS = new Set(["delay", "falseStart", "offside"]);

function completeSnap() {
  // A pre-snap flag in the Daily replays the down from the new spot instead
  // of using up one of the five snaps.
  if (app.game.mode === "daily" && PRESNAP_FLAGS.has(app.state.result.kind)) return replayDown();
  const entry = recordSnap(app.game, app.scenario, app.state);
  app.lastEntry = entry;
  const g = entry.grade;
  const rk = app.state.result.kind;
  audio.whistle();
  if (app.state.result.td) audio.roar(1);
  else if (rk === "int" || (rk === "sack" && app.state.result.turnover)) audio.groan();
  else if (rk === "sack") audio.hit();
  else if (rk === "complete" && entry.result.yards >= 15) audio.roar(0.5);
  cheer.level = app.state.result.td ? 1 : entry.result.kind === "complete" && entry.result.yards > 15 ? 0.6 : 0.1;
  const big = app.state.result.td ? "Touchdown" : g.label === "Dime" ? "Dime" : g.label === "Pick" ? "Picked" : g.label === "Sack" || g.label === "Strip sack" ? g.label : null;
  if (big) showBanner(big, g.label === "Pick" || /Sack/.test(g.label) ? "bad" : "good");
  if (app.game.mode === "daily") saveDaily();
  buildDots();
  refreshAll();
}

function replayDown() {
  const r = app.state.result;
  const shift = r.kind === "offside" ? 5 : -5;
  const sc = { ...app.scenario, los: app.scenario.los + shift, togo: Math.max(1, app.scenario.togo - shift), analysis: null, analysisPromise: null };
  app.game.scenarios[app.game.index] = sc;
  audio.whistle();
  showBanner(r.kind === "offside" ? "Offside: +5" : r.kind === "delay" ? "Delay of game" : "False start", r.kind === "offside" ? "good" : "bad");
  showBark(`${r.note} Replay the down.`);
  setTimeout(() => nextSnap({ huddle: false }), 1200);
}

function showBanner(text, tone) {
  clear(hudCenter).append(h("div", { class: `big ${tone || ""}`, text }));
  hudCenter.hidden = false;
  clearTimeout(app.bannerTimer);
  app.bannerTimer = setTimeout(() => (hudCenter.hidden = true), 1400);
}

function saveDaily() {
  const g = app.game;
  prefs.daily = prefs.daily || {};
  prefs.daily[g.options.dateKey || dateKey] = { score: g.stats.score, rating: passerRating(g.stats), marks: g.snaps.map((s) => mark(s.grade.total)), done: g.over };
  savePrefs();
}

function mark(total) {
  return total >= 150 ? "dime" : total >= 90 ? "ok" : total >= 30 ? "meh" : "bad";
}

function buildDots() {
  clear(dots);
  const g = app.game;
  if (!g || g.mode !== "daily") return;
  for (let i = 0; i < g.total; i++) {
    const s = g.snaps[i];
    dots.append(h("span", { class: s ? `g-${mark(s.grade.total)}` : i === g.index ? "current" : "" }));
  }
  const r = $("[data-rating]");
  r.hidden = !g.snaps.length;
  $("[data-rating-val]").textContent = passerRating(g.stats).toFixed(1);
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
}

function phaseKey() {
  const s = app.state;
  if (!s) return "";
  const p = s.phase === "air" || s.phase === "yac" ? "live" : s.phase;
  return `${s.setup.seed}:${p}:${app.huddle}:${app.quiz ? (app.quiz.answer ? "qa" : "q") : ""}`;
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
  if (s.phase === "dead" && app.lastEntry) {
    frag.push(resultCard(app, app.lastEntry), driveCard());
  } else {
    frag.push(situationCard(app));
    if (s.phase === "presnap") {
      frag.push(callCard(app));
      if (!(app.huddle && app.recall && app.recall.hidden)) frag.push(progressionCard(app));
    } else frag.push(progressionCard(app));
    const firstLook = !app.game.snaps.length || app.diffKey === "rookie";
    frag.push(readCard(app, firstLook && s.phase === "presnap"));
  }
  clear(panel).append(...frag);
  animateIn(panel, changed);
}

function driveCard() {
  const g = app.game;
  const s = g.stats;
  const line = `${s.comp}/${s.att}, ${Math.round(s.yds)} yds, ${s.td} TD, ${s.ints} INT · rating ${passerRating(s).toFixed(1)}`;
  if (g.mode === "daily") return h("div", { class: "card" }, h("h3", { text: `Today · snap ${g.index} of ${g.total}` }), h("p", {}, h("b", { text: `${s.score}` }), " points"), h("p", { class: "sub", text: line }));
  const d = g.drive;
  return h(
    "div",
    { class: "card" },
    h("h3", { text: g.mode === "twoMinute" ? "Two-minute drill" : g.mode === "fourMinute" ? "Four-minute offense" : "Drive" }),
    isClockMode(g) ? h("p", {}, h("b", { text: fmtClock(d.clock) }), ` left · clock ${d.clockRunning ? "running" : "stopped"}${app.lastEntry && app.lastEntry.defTimeout ? " (their timeout)" : ""}`) : null,
    h("p", { class: "sub", text: line })
  );
}

const btn = (label, keys, fn, cls = "", disabled = false) => h("button", { class: `btn ${cls}`, type: "button", onclick: fn, disabled }, label, keys ? kbd(...keys) : null);

function refreshActions(changed) {
  const s = app.state;
  if (!s) return;
  const out = [];
  const g = app.game;
  if (app.quiz) {
    if (!app.quiz.answer) out.push(h("div", { class: "tools" }, QUIZ_CHOICES.map(([fam, label]) => btn(label, null, () => answerQuiz(fam)))));
    else out.push(btn("Next look", ["Space"], () => nextSnap({ huddle: false }), "primary"));
  } else if (s.phase === "presnap" && app.huddle) {
    out.push(btn("Break the huddle", ["Space"], () => breakHuddle(), "primary"));
  } else if (s.phase === "presnap") {
    const snapLabel = s.silent ? "Snap (silent count)" : s.snapCount === 2 ? (s.huts ? "Hut: snap it" : "Hut (on two)") : "Snap";
    out.push(btn(snapLabel, ["Space"], () => doSnap(), "primary"));
    const shell = h("div", { class: "seg", role: "group", "aria-label": "Tag the shell" }, h("span", { text: "Shell" }), [["1", "1-high"], ["2", "2-high"], ["0", "0"]].map(([v, t]) => h("button", { type: "button", class: s.shellTag === v ? "on" : "", onclick: () => act({ type: "shell", value: v }), text: t })));
    const tools = [shell];
    if (!s.headsetCut) tools.push(btn(s.killed ? "Killed" : `Kill: ${CONCEPTS[s.killConcept].name}`, ["K"], () => act({ type: "kill" }), s.killed ? "on" : "", s.killed));
    tools.push(btn(s.audibled ? "Audibled" : "Audible", ["A"], (e) => openAudibles(e), s.audibled ? "on" : "", !!s.audibled));
    if (s.motionMan) tools.push(btn("Motion", ["M"], () => act({ type: "motion" }), s.motion ? "on" : "", !!s.motion));
    tools.push(btn("More", null, (e) => openMoreTools(e), "ghost"));
    out.push(h("div", { class: "tools" }, tools));
  } else if (s.phase === "live" || s.phase === "air" || s.phase === "yac") {
    if (s.reads.length) out.push(receiverButtons(app, (id) => throwTo(id)));
    const extra = [];
    const back = checkdownBack(s);
    if (back && !s.reads.some((r) => r.id === back.id) && !s.noPass) extra.push(btn(`Check down: ${back.label}`, ["C"], () => throwTo(back.id)));
    if ((s.drop.rpo || s.drop.option) && !s.qbPulled) extra.push(btn("Give", ["G"], () => act({ type: "give" })));
    if (!s.noPass) extra.push(btn("Throw it away", ["T"], () => act({ type: "throwAway" })));
    if (s.qbRunner) extra.push(btn("Slide", ["Space"], () => act({ type: "slide" })));
    if (extra.length) out.push(h("div", { class: "tools" }, extra));
  } else if (s.phase === "dead") {
    if (g.over) out.push(btn(g.mode === "daily" ? "See your day" : "Results", ["Space"], () => showSummary(), "primary"));
    else if (g.mode === "twoMinute") {
      out.push(btn("Hurry-up", ["Space"], () => hurry(true), "primary"));
      out.push(
        h("div", { class: "tools" }, [
          btn("Huddle", ["U"], () => hurry(false)),
          btn("Spike", ["X"], () => doSpike(), "", g.drive.down >= 4),
          btn(`Timeout (${g.drive.timeouts})`, ["O"], () => doTimeout(), "", g.drive.timeouts <= 0 || !g.drive.clockRunning),
          g.drive.los >= 55 ? btn(`FG (${100 - Math.round(g.drive.los) + 17} yd)`, ["F"], () => doFieldGoal()) : null,
          btn("Teach tape", ["R"], () => startReplay(), "ghost"),
        ])
      );
    } else if (g.mode === "fourMinute") {
      out.push(btn("Huddle up", ["Space"], () => hurry(false), "primary"));
      out.push(
        h("div", { class: "tools" }, [
          btn(`Timeout (${g.drive.timeouts})`, ["O"], () => doTimeout(), "", g.drive.timeouts <= 0 || !g.drive.clockRunning),
          g.drive.down === 4 ? btn("Punt", ["P"], () => doPunt()) : null,
          g.drive.down === 4 && g.drive.los >= 55 ? btn(`FG (${100 - Math.round(g.drive.los) + 17} yd)`, ["F"], () => doFieldGoal()) : null,
          btn("Teach tape", ["R"], () => startReplay(), "ghost"),
        ])
      );
    } else {
      out.push(btn("Next snap", ["Space"], () => nextSnap({ huddle: true }), "primary"));
      out.push(btn("Teach tape", ["R"], () => startReplay(), "ghost"));
    }
  }
  clear(actions).append(...out);
  animateIn(actions, changed);
}

// The checkdown is the back, whether or not he's a numbered read.
function checkdownBack(s) {
  return s.offense.find((p) => (p.pos === "RB" || p.pos === "FB") && p.route && !p.route.block && p.status !== "blocking") || null;
}

// Rarely-needed line tools live behind "More".
function openMoreTools(ev) {
  const s = app.state;
  if (app.menu && app.menuKind === "more") return closeMenu();
  closeMenu();
  app.menuKind = "more";
  const items = [h("b", { text: "At the line" })];
  const add = (label, sub, fn, key) => items.push(h("button", { type: "button", onclick: () => (closeMenu(), fn()) }, key ? kbd(key) : null, label, sub ? h("small", { text: sub }) : null));
  add("Hard count", s.silent ? "not on a silent count" : "can draw them offside", () => act({ type: "hardCount" }), "H");
  add("Dummy call", "can make them show the real look", () => act({ type: "dummy" }), "D");
  add(s.maxProtect ? "Back to the called protection" : "Max protect", "backs and tight ends stay in", () => act({ type: "maxProtect" }), "P");
  if (app.game.mode === "twoMinute") add("Spike it", "costs a down, stops the clock", () => doSpike(), "X");
  if (isClockMode(app.game)) add(`Timeout (${app.game.drive.timeouts})`, app.game.drive.clockRunning ? "stops the clock" : "clock is already stopped", () => doTimeout(), "O");
  items.push(h("b", { text: "Click a defender to make him the Mike; click a receiver for a hot route." }));
  placeMenu(h("div", { class: "menu" }, items), ev);
}

// Popovers sit inside the field, clamped by their real size so nothing clips.
function placeMenu(m, ev, atPointer = false) {
  const r = stage.getBoundingClientRect();
  stage.append(m);
  const mw = m.offsetWidth;
  const mh = m.offsetHeight;
  const x = ev && ev.clientX ? ev.clientX - r.left : r.width / 2;
  const y = atPointer && ev && ev.clientY ? ev.clientY - r.top + 8 : r.height - mh - 12;
  m.style.left = `${Math.max(8, Math.min(x - mw / 2, r.width - mw - 8))}px`;
  m.style.top = `${Math.max(8, Math.min(y, r.height - mh - 8))}px`;
  app.menu = m;
}

const QUIZ_CHOICES = [["C0", "Cover 0"], ["C1", "Cover 1"], ["C2", "Cover 2 / 2-Man"], ["C3", "Cover 3"], ["C4", "Quarters / Palms"], ["C6", "Cover 6"]];

function answerQuiz(fam) {
  const s = app.state;
  let truth = COVERAGES[s.coverageKey].family;
  if (truth === "FZ") truth = "C3";
  const right = fam === truth;
  app.quiz.answer = fam;
  app.quiz.right = right;
  app.quizTally.total += 1;
  if (right) app.quizTally.right += 1;
  audio[right ? "roar" : "groan"](0.3);
  refreshAll();
}

// One short line of guidance: what matters right now.
function refreshStrip() {
  const s = app.state;
  if (!s) return;
  let text = "";
  if (app.quiz) {
    const q = app.quiz;
    text = !q.answer ? "Freeze. The rotation is done: what coverage is it?" : `${q.right ? "Right" : "Not quite"}: ${COVERAGES[s.coverageKey].name}. ${app.quizTally.right}/${app.quizTally.total} correct.`;
  } else if (s.phase === "presnap") {
    if (app.huddle && app.recall && app.recall.hidden) text = "Relay the call to the huddle, word by word.";
    else if (app.huddle) text = "Take your time with the call. The play clock starts when you break the huddle.";
    else if (s.predictedFree && s.predictedFree.length && !s.headsetCut) text = "A red ring is a rusher you can't block. He's yours: throw hot.";
    else text = app.aids.coverageHint ? `Count the safeties: they're showing ${s.shownShell === "2" ? "two high" : s.shownShell === "1" ? "one high" : "nobody deep"}. Snap when you're ready.` : "Count the safeties, find the pressure, then snap.";
  } else if (s.phase === "live") {
    if (s.drop.option && s.ball.state === "held" && !s.qbPulled) text = "Read the ringed end: he crashes, pull it (move). He sits, give it.";
    else if (s.drop.rpo && s.ball.state === "held" && s.t < s.drop.mesh) text = "Read the ringed defender: he steps up, throw it. He drops, let it ride.";
    else if (s.hotFree && s.t < 1.4) text = "Free rusher. Throw hot, now.";
    else if (s.outsidePocket) text = "Outside the tackle box: a throwaway is legal.";
    else text = CONCEPTS[s.concept].keyNote;
  } else if (s.phase === "dead" && app.lastEntry) {
    const g = app.game;
    if (g.over && app.lastEntry.drive) text = app.lastEntry.drive;
    else if (g.mode === "twoMinute") text = `${fmtClock(g.drive.clock)} left. Clock ${g.drive.clockRunning ? "running: hurry, spike or use a timeout." : "stopped."}`;
    else if (g.mode === "fourMinute") text = `${fmtClock(g.drive.clock)} left. ${g.drive.clockRunning ? "Clock running: snap it late." : app.lastEntry.defTimeout ? "They used a timeout." : "Clock stopped."}`;
    else text = matchMedia("(hover: none)").matches ? "Watch the teach tape, or go to the next snap." : "Press R for the teach tape, or Space for the next snap.";
  }
  strip.textContent = text;
  strip.classList.toggle("coach", !!prefs.coach && app.game && app.game.snaps.length < 2 && s.phase !== "dead");
}

function refreshHud() {
  const s = app.state;
  if (!s) return;
  const sit = situationLine({ ...app.scenario, down: s.down, togo: s.togo, los: s.los }, app.game);
  const parts = [];
  if (app.game.mode === "daily") parts.push(h("span", { text: `${Math.min(app.game.total, app.game.index + (s.phase === "dead" ? 0 : 1))}/${app.game.total}` }));
  if (isClockMode(app.game)) parts.push(h("span", { "data-gameclock": "", text: fmtClock(app.game.drive.clock) }));
  parts.push(h("span", { class: "dd", text: sit.dd }), h("span", { text: sit.spot }));
  if (s.weather && s.weather.kind !== "clear") parts.push(h("span", { class: "soft", text: weatherLabel(s.weather) }));
  if (s.phase === "presnap" && !app.huddle && app.aids.readNums) {
    const box = boxCount(s);
    parts.push(h("span", { class: "soft", text: `${box.inBox} in box` }));
  }
  clear(hudTl).append(...parts);
  const right = [];
  if (s.phase === "presnap") right.push(h("span", { class: "soft", text: app.huddle ? "Huddle" : "Line" }), h("span", { class: "playclock", "data-playclock": "" }));
  else if (s.phase === "dead") right.push(h("span", { text: app.lastEntry ? app.lastEntry.grade.coverage : "" }));
  else right.push(h("span", { class: "playclock", "data-stopwatch": "" }));
  clear(hudTr).append(...right);
}

function tickHud() {
  const s = app.state;
  if (!s) return;
  const pc = hudTr.querySelector("[data-playclock]");
  if (pc && s.phase === "presnap") {
    pc.textContent = String(Math.max(0, Math.ceil(s.playClock)));
    pc.classList.toggle("low", s.playClock < 5 && !s.huddleFrozen);
  }
  const sw = hudTr.querySelector("[data-stopwatch]");
  if (sw) sw.textContent = (s.throwInfo ? s.throwInfo.t : s.t).toFixed(1);
  const gc = hudTl.querySelector("[data-gameclock]");
  if (gc && app.game.drive) gc.textContent = fmtClock(app.game.drive.clock - (s.phase === "presnap" || s.phase === "dead" ? 0 : s.t));
  // Rhythm bar
  if (s.phase === "live" || (s.phase === "air" && s.beats)) {
    rhythm.hidden = false;
    if (!rhythm.dataset.built || rhythm.dataset.built !== String(s.setup.seed)) {
      clear(rhythmTrack);
      const span = s.lastBeat + 1.3;
      const w = app.knobs.rhythmWidth;
      s.beats.forEach((b, i) => {
        const el = h("i");
        el.style.left = `${((b - w) / span) * 100}%`;
        el.style.width = `${((2 * w) / span) * 100}%`;
        rhythmTrack.append(el);
        const lab = h("b", { text: i === 0 ? "plant" : `hitch ${i}` });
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
    if (s.phase === "live" && app.beatIdx < s.beats.length && s.t >= s.beats[app.beatIdx]) {
      app.beatIdx++;
      audio.tick();
    }
    const w = rhythm.clientWidth || 1;
    rhythmNow.style.transform = `translateX(${Math.min(w - 3, (t / Number(rhythm.dataset.span)) * w).toFixed(1)}px)`;
  } else rhythm.hidden = true;
  // Barks and events
  while (app.eventsSeen < s.events.length) {
    const ev = s.events[app.eventsSeen++];
    if (["bark", "kill", "mike", "reveal", "motion", "scramble", "escape", "miss", "outside"].includes(ev.kind)) showBark(ev.text);
    if (ev.kind === "bark") audio.say(ev.text.replace(/!/g, ","), { rate: 1.35 });
    else if (ev.kind === "kill") audio.say("Kill! Kill!", { rate: 1.4 });
    else if (ev.kind === "mike") audio.say(ev.text.split("!")[0], { rate: 1.4 });
    else if (ev.kind === "snap") {
      audio.snap();
      audio.hush();
    } else if (ev.kind === "throw") audio.pop();
    else if (ev.kind === "catch") audio.catchThud();
    else if (ev.kind === "miss" || ev.kind === "escape") audio.hit();
    else if (ev.kind === "hitch") audio.tick();
  }
  const rc = app.recall;
  if (app.huddle && rc && !rc.done) {
    if (!rc.hidden && performance.now() - rc.t0 > 3800) {
      rc.hidden = true;
      refreshAll();
    }
  }
}

let barkTimer = null;
function showBark(text) {
  bark.textContent = text;
  bark.hidden = false;
  clearTimeout(barkTimer);
  barkTimer = setTimeout(() => (bark.hidden = true), 1500);
}

// ---------------------------------------------------------------- actions

function act(cmd) {
  const s = app.state;
  if (!s || app.paused) return;
  if (s.phase === "presnap" && app.huddle && cmd.type !== "look") return;
  const ok = command(s, cmd);
  if (ok && s.phase === "presnap") {
    app.routeCache = null;
    refreshAll();
  }
  if (ok && cmd.type === "throwAway") refreshAll();
  return ok;
}

// Huddle styles: the standard radio call, a recall challenge (rebuild the call
// from shuffled words before you can break), or a wristband lookup. Harder
// levels and hurry-up can lose the radio at 15 seconds.
function setupHuddle(huddle) {
  const s = app.state;
  const style = prefs.huddleStyle || "standard";
  const cutChance = ({ allpro: 0.15, legend: 0.25 }[app.diffKey] || 0) + (!huddle && app.game.mode === "twoMinute" ? 0.3 : 0);
  s.headsetCut = s.rng.chance(cutChance);
  app.recall = null;
  app.wristband = null;
  if (!huddle) return;
  if (style === "recall") {
    const words = s.call.filter((t) => !(s.headsetCut && ["protection", "kill", "count"].includes(t.kind))).map((t) => t.text);
    const shuffled = words.map((w, i) => ({ w, i, k: s.rng.next() })).sort((a, b) => a.k - b.k);
    app.recall = { words, shuffled, picked: 0, strikes: 0, hidden: false, t0: performance.now() };
  } else if (style === "wristband") {
    const num = s.rng.int(11, 89);
    const others = PACKAGES.filter((p) => p.p1 !== s.concept).map((p) => CONCEPTS[p.p1].name);
    const rows = [{ num, name: CONCEPTS[s.concept].name, real: true }];
    while (rows.length < 6) rows.push({ num: s.rng.int(11, 89), name: s.rng.pick(others) });
    rows.sort((a, b) => a.num - b.num);
    app.wristband = { num, rows, found: false };
  }
}

function recallPick(entry) {
  const rc = app.recall;
  if (!rc || rc.done) return;
  if (rc.words[rc.picked] === entry.w) {
    rc.picked += 1;
    entry.used = true;
    if (rc.picked >= rc.words.length) {
      rc.done = true;
      app.state.recallClean = rc.strikes === 0;
      breakHuddle(true);
      return;
    }
  } else {
    rc.strikes += 1;
    showBark("Wrong word: the huddle heard it wrong.");
    if (rc.strikes >= 2) {
      bustAssignment();
      rc.done = true;
      breakHuddle(true);
      return;
    }
  }
  refreshAll();
}

function bustAssignment() {
  const s = app.state;
  const victims = s.offense.filter((p) => p.readNum && p.pos !== "RB");
  const v = s.rng.pick(victims);
  if (!v) return;
  const wrong = ["go", "hitch", "slant", "out"].filter((k) => k !== v.routeKey);
  v.routeKey = s.rng.pick(wrong);
  v.busted = true;
  s.busted = v.id;
  app.routeCache = null;
  showBark(`Busted call: ${v.label} didn't get it.`);
}

function wristPick(row) {
  const wb = app.wristband;
  if (!wb || wb.found) return;
  if (row.real) wb.found = true;
  else {
    showBark(`That's ${row.num}. You need ${wb.num}.`);
  }
  refreshAll();
}

function breakHuddle(force) {
  if (!app.huddle) return;
  if (app.recall && !app.recall.done && !force) {
    app.recall.hidden = true;
    refreshAll();
    return;
  }
  app.huddle = false;
  const st = app.state;
  st.huddleFrozen = false;
  st.playClock = st.lineClock || LINE_CLOCK;
  showBark(st.silent ? "Silent count. Ready... break!" : st.snapCount === 2 ? "On two, on two. Ready... break!" : "On one. Ready... break!");
  refreshAll();
}
app.recallPick = recallPick;
app.wristPick = wristPick;

// Space is a "hut". The ball comes on the count from the huddle.
function doSnap() {
  const s = app.state;
  if (s.phase !== "presnap") return;
  if (app.huddle) return breakHuddle();
  audio.setSituation({ playClock: s.playClock });
  if (s.silent) audio.snap();
  else audio.say(s.huts === 0 && s.snapCount === 1 ? s.rng.pick(["Set, hut!", "Green nineteen, set hut!", "Blue eighty, hut!"]) : "Hut!", { rate: 1.5 });
  command(s, { type: "hut" });
  if (s.phase === "live" && (!s.qbEyes || !s.qbEyes.id)) command(s, { type: "look", id: s.reads[0] && s.reads[0].id });
  refreshAll();
}

// Keys and buttons turn the QB's head first and release once his eyes get
// there, the way a progression works; how fast depends on the level.
function throwTo(id, offset) {
  const s = app.state;
  if (!s || s.phase !== "live") return;
  const type = app.lobArmed ? "lob" : app.keys.has("Shift") ? "touch" : "bullet";
  app.lobArmed = false;
  command(s, { type: "look", id });
  app.pendingThrow = { id, type, offset, t0: performance.now() };
  releasePendingThrow();
}

function releasePendingThrow() {
  const s = app.state;
  const pt = app.pendingThrow;
  if (!pt || !s || s.phase !== "live") return (app.pendingThrow = null);
  const r = s.byId[pt.id];
  const want = Math.atan2(r.y - s.qb.y, r.x - s.qb.x);
  let diff = Math.abs(want - s.qbEyes.angle);
  if (diff > Math.PI) diff = 2 * Math.PI - diff;
  if (diff > 0.3 && performance.now() - pt.t0 < 350) return;
  app.pendingThrow = null;
  if (command(s, { type: "throw", id: pt.id, throwType: pt.type, offset: pt.offset, keyboard: true })) refreshAll();
}

function hurry(fast) {
  nextSnap({ huddle: !fast });
}

// Spike: hurry to the line (from the whistle) or from the line, clock it.
function doSpike() {
  const g = app.game;
  if (g.mode !== "twoMinute") return;
  if (app.state.phase === "dead" && !startClock(g, 6)) return showSummary();
  if (spike(g)) {
    showBark("Clock it! Spike.");
    audio.snap();
    if (g.over) return showSummary();
    nextSnap({ huddle: false, clockAlreadyRun: true });
  }
}

function doPunt() {
  punt(app.game);
  showSummary();
}

function doTimeout() {
  if (timeout(app.game)) {
    showBark("Timeout!");
    refreshAll();
  }
}

function doFieldGoal() {
  const res = fieldGoal(app.game);
  clear(hudCenter).append(h("div", { class: "big", text: res.good ? `${res.dist}-yd FG good` : `${res.dist}-yd FG no good` }));
  hudCenter.hidden = false;
  setTimeout(() => showSummary(), 1400);
}

// ---------------------------------------------------------------- replay

function recordFrame() {
  const s = app.state;
  const players = [...s.offense, ...s.defense];
  const f = new Float32Array(players.length * 5 + 4);
  players.forEach((p, i) => {
    f[i * 5] = p.x;
    f[i * 5 + 1] = p.y;
    f[i * 5 + 2] = p.facing;
    f[i * 5 + 3] = p.vx;
    f[i * 5 + 4] = p.vy;
  });
  const b = s.ball;
  const o = players.length * 5;
  f[o] = b.x ?? 0;
  f[o + 1] = b.y ?? 0;
  f[o + 2] = b.z ?? 0;
  f[o + 3] = b.state === "air" ? 1 : 0;
  app.frames.push(f);
}

function applyFrame(f) {
  const s = app.state;
  const players = [...s.offense, ...s.defense];
  players.forEach((p, i) => {
    p.x = f[i * 5];
    p.y = f[i * 5 + 1];
    p.facing = f[i * 5 + 2];
    p.vx = f[i * 5 + 3];
    p.vy = f[i * 5 + 4];
  });
  const o = players.length * 5;
  s.ball.x = f[o];
  s.ball.y = f[o + 1];
  s.ball.z = f[o + 2];
  s._replayBallAir = f[o + 3] === 1;
}

// Teach tape: replay at half speed and stop on the moments that decided the
// play, with telestration on the field.
function startReplay() {
  if (!app.frames.length || app.state.phase !== "dead") return;
  app.replay = { i: 0, speed: 0.5, final: app.frames[app.frames.length - 1], ballState: app.state.ball.state, beats: tapeBeats(), holdUntil: 0, tele: null };
  showBark("Teach tape: half speed");
}

function tapeBeats() {
  const s = app.state;
  const g = app.lastEntry ? app.lastEntry.grade : null;
  const beats = [];
  const deep = s.defense.filter((d) => d.ai.assign.t === "zone" && s.zones[d.ai.assign.zone] && s.zones[d.ai.assign.zone].kind === "deep");
  beats.push({
    t: 0.02,
    title: "Pre-snap",
    text: `They showed ${shellLabel(s.shownShell).toLowerCase()}${s.disguised ? ", but it was a disguise" : ""}. ${s.protection && s.protection.free.length ? "Your protection left a rusher free: the hot throw was there." : "Count the safeties first."}`,
    tele: () => [...deep.map((d) => ({ x: d.x, y: d.y, color: "#4f9bff", label: "deep" })), ...(s.protection ? s.protection.free.map((id) => ({ x: s.byId[id].x, y: s.byId[id].y, color: "#ff5a4f", label: "free" })) : [])],
  });
  beats.push({
    t: Math.max(0.3, s.confirmT || 0.4),
    title: "Confirm",
    text: `${s.coverageName}${s.disguised ? " after the rotation" : ""}. ${FAMILY_NAMES[COVERAGES[s.coverageKey].family]} rules: ${COVERAGES[s.coverageKey].blurb.split(". ")[0]}.`,
    tele: () => deep.map((d) => ({ x: d.x, y: d.y, color: "#4f9bff", label: s.zones[d.ai.assign.zone] ? "deep" : "" })),
  });
  if (s.throwInfo) {
    const ti = s.throwInfo;
    const best = g && g.best ? s.byId[g.best.id] : null;
    const tgt = ti.targetId ? s.byId[ti.targetId] : null;
    beats.push({
      t: ti.t,
      title: "Release",
      text: `Ball out at ${ti.t.toFixed(2)} s${tgt ? ` to ${tgt.label}` : ""}.${best && tgt && best.id !== tgt.id ? ` The answer was ${best.label}${g.best.t ? ` at ${g.best.t.toFixed(2)} s` : ""}.` : best && tgt ? " Right read." : ""}`,
      tele: () => {
        const out = [];
        if (tgt) {
          out.push({ x: tgt.x, y: tgt.y, color: "#ffffff", label: "your throw" });
          let near = null;
          let nd = 99;
          for (const d of s.defense) {
            const dd = Math.hypot(d.x - tgt.x, d.y - tgt.y);
            if (!d.rush && dd < nd) {
              nd = dd;
              near = d;
            }
          }
          if (near) out.push({ x: near.x, y: near.y, color: "#ff5a4f", label: `${nd.toFixed(1)} yd` });
        }
        if (best && (!tgt || best.id !== tgt.id)) out.push({ x: best.x, y: best.y, color: "#3ddc84", label: "the read" });
        return out;
      },
    });
    if (s.ball.T) beats.push({ t: ti.t + s.ball.T, title: "Catch point", text: (g && g.notes[0]) || "", tele: () => [{ x: s.ball.target.x, y: s.ball.target.y, color: "#ffd23f", label: "ball" }] });
  }
  return beats;
}

function replayStep(dtReal) {
  const rp = app.replay;
  const now = performance.now();
  if (now < rp.holdUntil) return;
  if (rp.holdUntil) {
    rp.holdUntil = 0;
    tapeCaption.hidden = true;
    rp.tele = null;
  }
  rp.i += dtReal * 60 * rp.speed;
  const i = Math.floor(rp.i);
  const t = (i + 1) * DT;
  const next = rp.beats[0];
  if (next && t >= next.t) {
    rp.beats.shift();
    applyFrame(app.frames[Math.min(i, app.frames.length - 1)]);
    rp.tele = next.tele();
    clear(tapeCaption).append(h("b", { text: next.title }), next.text);
    tapeCaption.hidden = false;
    rp.holdUntil = now + 2600;
    return;
  }
  if (i >= app.frames.length) {
    applyFrame(rp.final);
    app.replay = null;
    tapeCaption.hidden = true;
    return;
  }
  applyFrame(app.frames[i]);
}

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
    const d = Math.hypot(sx - foot.x, (sy - cy) * 0.6);
    const tol = Math.max(18, foot.scale * 0.9);
    if (d < tol && d < bd) {
      bd = d;
      best = p;
    }
  }
  return best;
}

canvas.addEventListener("pointermove", (ev) => {
  const s = app.state;
  if (!s || app.paused) return;
  if (ev.pointerType !== "mouse") return;
  const g = groundAt(ev);
  if (!g) return;
  if (s.phase === "live" || (s.phase === "presnap" && !app.huddle)) command(s, { type: "look", x: g.x, y: g.y });
  const over = playerAt(ev, (p) => (s.phase === "presnap" ? p.pos !== "OL" && p.pos !== "QB" : p.side === "O" && p.readNum));
  app.hoverId = over ? over.id : null;
});

// Touch: press on or near your QB and drag to move him in the pocket.
const touchStick = { id: null, x0: 0, y0: 0, dx: 0, dy: 0 };
function touchMove() {
  if (touchStick.id === null) return {};
  const l = Math.hypot(touchStick.dx, touchStick.dy);
  if (l < 12) return { x: 0, y: 0 };
  return { x: touchStick.dx / l, y: -touchStick.dy / l, sprint: l > 70 };
}

canvas.addEventListener("pointerdown", (ev) => {
  const s = app.state;
  if (!s || app.paused) return;
  closeMenu();
  if (s.phase === "live" && ev.pointerType !== "mouse") {
    const r = canvas.getBoundingClientRect();
    const qp = project(app.cam, s.qb.x, s.qb.y, 1);
    if (qp && Math.hypot(ev.clientX - r.left - qp.x, ev.clientY - r.top - qp.y) < Math.max(48, qp.scale * 2)) {
      Object.assign(touchStick, { id: ev.pointerId, x0: ev.clientX, y0: ev.clientY, dx: 0, dy: 0 });
      if (!prefs.stickHinted) {
        prefs.stickHinted = true;
        savePrefs();
      }
      canvas.setPointerCapture(ev.pointerId);
      return;
    }
  }
  if (s.phase === "live") {
    const g = groundAt(ev);
    if (!g) return;
    if (ev.pointerType !== "mouse") command(s, { type: "look", x: g.x, y: g.y });
    app.throwArm = { t0: performance.now(), id: ev.pointerId };
    canvas.setPointerCapture(ev.pointerId);
  } else if (s.phase === "presnap") {
    if (app.huddle) return breakHuddle();
    const p = playerAt(ev, (q) => q.pos !== "OL" && q.pos !== "QB");
    if (!p) return;
    if (p.side === "D") act({ type: "mike", id: p.id });
    else openRouteMenu(p, ev);
  }
});

canvas.addEventListener("pointermove", (ev) => {
  if (ev.pointerId !== touchStick.id) return;
  touchStick.dx = ev.clientX - touchStick.x0;
  touchStick.dy = ev.clientY - touchStick.y0;
});

canvas.addEventListener("pointerup", (ev) => {
  if (ev.pointerId === touchStick.id) {
    touchStick.id = null;
    return;
  }
  const s = app.state;
  if (!s || !app.throwArm || s.phase !== "live") {
    app.throwArm = null;
    return;
  }
  const held = (performance.now() - app.throwArm.t0) / 1000;
  app.throwArm = null;
  const g = groundAt(ev);
  if (!g) return;
  const type = held > 0.6 ? "lob" : held > 0.22 ? "touch" : "bullet";
  // Placement: where you click relative to the receiver moves the ball off his
  // in-stride spot (lead, back shoulder, high/low).
  let best = null;
  let bd = 4;
  for (const r of s.receivers) {
    if (r.status === "blocking") continue;
    const d = Math.hypot(r.x - g.x, r.y - g.y);
    if (d < bd) {
      bd = d;
      best = r;
    }
  }
  if (best) {
    const off = { x: g.x - best.x, y: g.y - best.y };
    const l = Math.hypot(off.x, off.y);
    if (l > 2.2) {
      off.x *= 2.2 / l;
      off.y *= 2.2 / l;
    }
    command(s, { type: "look", id: best.id });
    command(s, { type: "throw", id: best.id, throwType: type, offset: off });
  } else command(s, { type: "throw", x: g.x, y: g.y, throwType: type });
  refreshAll();
});

function openRouteMenu(p, ev) {
  const s = app.state;
  const r = stage.getBoundingClientRect();
  const items = [];
  const called = s.routeMap[p.role];
  items.push(h("b", { text: `${p.label}: hot route` }));
  for (const key of [called, ...HOT_ROUTE_OPTIONS.filter((k) => k !== called)]) {
    if (!key || key === "block" || !ROUTES[key]) continue;
    items.push(h("button", { type: "button", text: `${routeName(key)}${key === called ? " (called)" : ""}${p.routeKey === key ? " ✓" : ""}`, onclick: () => (act({ type: "hotRoute", id: p.id, route: key }), closeMenu()) }));
  }
  if (p.pos === "RB" || p.pos === "TE" || p.pos === "FB") items.push(h("button", { type: "button", text: p.routeKey === "block" ? "Release into his route" : "Keep him in to block", onclick: () => (act({ type: "protect", id: p.id }), closeMenu()) }));
  app.menuKind = "route";
  placeMenu(h("div", { class: "menu" }, items), ev, true);
}

// The audible wheel: four checks for this formation and situation.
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
    items.push(h("button", { type: "button", onclick: () => pickAudible(i) }, kbd(String(i + 1)), c.name, h("small", { text: `beats ${c.beats.split(" and ")[0]}` })));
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

const MOVE_KEYS = { KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };

function moveVector() {
  let x = 0;
  let y = 0;
  for (const k of app.keys) if (MOVE_KEYS[k]) {
    x += MOVE_KEYS[k][0];
    y += MOVE_KEYS[k][1];
  }
  return { x, y, sprint: app.keys.has("Shift") };
}

window.addEventListener("keydown", (ev) => {
  if (ev.target && (ev.target.tagName === "INPUT" || ev.target.tagName === "SELECT")) return;
  const code = ev.code;
  if (code === "ShiftLeft" || code === "ShiftRight") app.keys.add("Shift");
  if (MOVE_KEYS[code]) {
    app.keys.add(code);
    ev.preventDefault();
  }
  if (!overlay.hidden) {
    if (code === "Escape" && app.game) closeOverlay();
    return;
  }
  const s = app.state;
  if (!s) return;
  if (code === "Space") ev.preventDefault();
  if (app.quiz) {
    if (code === "Space" && app.quiz.answer) nextSnap({ huddle: false });
    const idx = ["Digit0", "Digit1", "Digit2", "Digit3", "Digit4", "Digit6"].indexOf(code);
    if (idx >= 0 && !app.quiz.answer) answerQuiz(QUIZ_CHOICES[idx][0]);
    return;
  }
  if (code === "KeyV") return toggleView();
  if (code === "Slash" || ev.key === "?") return showHelp();
  if (code === "Escape") return app.menu ? closeMenu() : showMenu();
  if (ev.repeat) return;
  if (s.phase === "presnap") {
    if (code === "Space") return app.huddle ? breakHuddle() : doSnap();
    if (app.huddle) return;
    if (app.audibleOpen) {
      const m = code.match(/^Digit([1-4])$/);
      if (m) pickAudible(Number(m[1]) - 1);
      else if (code === "KeyA" || code === "Escape") closeMenu();
      return;
    }
    if (code === "KeyA") openAudibles();
    else if (code === "KeyD") act({ type: "dummy" });
    else if (code === "KeyK" && !s.headsetCut) act({ type: "kill" });
    else if (code === "KeyM") act({ type: "motion" });
    else if (code === "KeyH") act({ type: "hardCount" });
    else if (code === "KeyP") act({ type: "maxProtect" });
    else if (code === "Digit1") act({ type: "shell", value: "1" });
    else if (code === "Digit2") act({ type: "shell", value: "2" });
    else if (code === "Digit0") act({ type: "shell", value: "0" });
    else if (code === "KeyX") doSpike();
    else if (code === "KeyO" && isClockMode(app.game)) doTimeout();
    return;
  }
  if (s.phase === "live") {
    const m = code.match(/^Digit([1-6])$/);
    if (m) {
      const r = s.reads.find((x) => x.n === Number(m[1]));
      if (r) throwTo(r.id);
      return;
    }
    if (code === "KeyL") {
      app.lobArmed = true;
      showBark("Lob armed: press a number");
    } else if (code === "KeyT") act({ type: "throwAway" });
    else if (code === "KeyC") {
      const back = checkdownBack(s);
      if (back) throwTo(back.id);
    } else if (code === "KeyQ" || code === "KeyE") moveEyes(code === "KeyE" ? 1 : -1);
    else if (code === "Space" && s.qbRunner) act({ type: "slide" });
    else if (code === "Space") act({ type: "hitch" });
    else if (code === "KeyG") act({ type: "give" });
    return;
  }
  if (s.phase === "dead") {
    if (code === "KeyR") return startReplay();
    const g = app.game;
    if (code === "Space") {
      if (g.over) return showSummary();
      if (g.mode === "twoMinute") return hurry(true);
      if (g.mode === "fourMinute") return hurry(false);
      return nextSnap({ huddle: true });
    }
    if (g.mode === "twoMinute" && !g.over) {
      if (code === "KeyU") hurry(false);
      else if (code === "KeyX") doSpike();
      else if (code === "KeyO") doTimeout();
      else if (code === "KeyF" && g.drive.los >= 55) doFieldGoal();
    }
    if (g.mode === "fourMinute" && !g.over) {
      if (code === "KeyO") doTimeout();
      else if (code === "KeyP" && g.drive.down === 4) doPunt();
      else if (code === "KeyF" && g.drive.down === 4 && g.drive.los >= 55) doFieldGoal();
    }
  }
});

window.addEventListener("keyup", (ev) => {
  if (ev.code === "ShiftLeft" || ev.code === "ShiftRight") app.keys.delete("Shift");
  app.keys.delete(ev.code);
});
window.addEventListener("blur", () => app.keys.clear());

function moveEyes(dir) {
  const s = app.state;
  const cur = s.qbEyes && s.qbEyes.id ? s.reads.findIndex((r) => r.id === s.qbEyes.id) : -1;
  const next = s.reads[(cur + dir + s.reads.length) % s.reads.length];
  if (next) command(s, { type: "look", id: next.id });
}

function toggleView() {
  app.cam.mode = app.cam.mode === "all22" ? "broadcast" : "all22";
  $("[data-view-toggle]").textContent = app.cam.mode === "all22" ? "Broadcast" : "All-22";
}
$("[data-view-toggle]").addEventListener("click", toggleView);
const soundBtn = $("[data-sound]");
function syncSound() {
  soundBtn.textContent = audio.enabled ? "Sound on" : "Sound off";
}
if (prefs.sound === false) audio.setEnabled(false);
syncSound();
soundBtn.addEventListener("click", () => {
  audio.setEnabled(!audio.enabled);
  prefs.sound = audio.enabled;
  savePrefs();
  syncSound();
});
for (const evName of ["pointerdown", "keydown"]) window.addEventListener(evName, () => audio.enabled && audio.unlock(), { once: false, passive: true });
$("[data-help]").addEventListener("click", () => showHelp());
$("[data-menu]").addEventListener("click", () => showMenu());

// ---------------------------------------------------------------- overlays

function closeOverlay() {
  overlay.hidden = true;
  clear(overlay);
  if (app.state) app.paused = false;
}

function openOverlay(node) {
  clear(overlay).append(node);
  overlay.hidden = false;
  app.paused = true;
}

// First visit: one screen that says what this is and gets you playing.
function showIntro() {
  openOverlay(
    h(
      "div",
      { class: "modal" },
      h("h1", { text: BRAND.wordmark }),
      h("p", { class: "lede", text: "You're the quarterback. Get the call, read the defense, and throw it on time to the right man." }),
      h(
        "ol",
        { class: "steps" },
        h("li", {}, h("b", { text: "1. Read" }), "Count the safeties and find the pressure before the snap."),
        h("li", {}, h("b", { text: "2. Snap" }), "Press Space (or tap Snap). Your QB drops on the beat."),
        h("li", {}, h("b", { text: "3. Throw" }), "Click or tap a receiver on time. Hold for a softer ball.")
      ),
      h(
        "div",
        { class: "cta" },
        h("button", { class: "btn primary", type: "button", onclick: () => ((prefs.seenIntro = true), (prefs.coach = true), savePrefs(), newGame("daily", { diff: "rookie" })) }, "Play today's five on Rookie"),
        h("button", { class: "btn", type: "button", onclick: () => ((prefs.seenIntro = true), savePrefs(), showMenu()) }, "Choose a mode")
      ),
      h("p", { class: "sub", text: "Rookie shows read numbers, ghost routes and the key defender. You can change difficulty anytime from the menu." })
    )
  );
}

function showMenu() {
  const today = prefs.daily && prefs.daily[dateKey];
  let diff = app.diffKey;
  buildDaily(dateKey);
  const diffSeg = h(
    "div",
    { class: "seg", role: "group", "aria-label": "Difficulty" },
    Object.entries(DIFFICULTIES).map(([k, d]) => {
      const el = h("button", { type: "button", class: k === diff ? "on" : "", text: d.name, title: diffBlurb(k) });
      el.addEventListener("click", () => {
        diff = k;
        diffSeg.querySelectorAll("button").forEach((c) => c.classList.toggle("on", c === el));
        diffNote.textContent = diffBlurb(k);
        buildDaily(dateKey);
      });
      return el;
    })
  );
  const diffNote = h("p", { class: "sub", text: diffBlurb(diff) });
  const choice = (title, blurb, fn, featured) => h("button", { class: `choice${featured ? " featured" : ""}`, type: "button", onclick: fn }, h("strong", { text: title }), h("small", { text: blurb }));
  const modes = h(
    "div",
    { class: "choices" },
    choice(`Daily Five · No. ${dailyNumber(dateKey)}`, today ? `Played: ${today.score} pts, rating ${today.rating.toFixed(1)}. Replays don't count.` : "Five snaps, same for everyone today, graded out of 200 each.", () => newGame("daily", { diff }), true),
    choice("Two-Minute Drill", "Own 25, 2:00 left, down 4. Hurry, spike, get out of bounds.", () => newGame("twoMinute", { diff, need: "TD" })),
    choice("Four-Minute Offense", "Up 4 with 4:00 left. Stay in bounds and bleed the clock.", () => newGame("fourMinute", { diff })),
    choice("Quick Reps", "An endless drive with real downs, distance and defenses.", () => newGame("quick", { diff })),
    choice("Coverage ID drill", "Snap, watch the rotation, then name the coverage.", () => newGame("quiz", { diff }))
  );
  const pkgSel = h("select", { "aria-label": "Concept" }, h("option", { value: "", text: "Any concept" }), PACKAGES.map((p, i) => h("option", { value: String(i), text: `${CONCEPTS[p.p1].name} (${FORMATIONS[p.formation].name})` })));
  const covSel = h("select", { "aria-label": "Coverage" }, h("option", { value: "", text: "Any coverage" }), Object.entries(COVERAGES).map(([k, v]) => h("option", { value: k, text: v.name })));
  const pastSel = h(
    "select",
    { "aria-label": "Past dailies", onchange: (e) => e.target.value && newGame("daily", { diff, dateKey: e.target.value }) },
    h("option", { value: "", text: "Replay a past daily…" }),
    Array.from({ length: 21 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - i - 1);
      return { d, key: todayKey(d) };
    })
      .filter(({ key }) => dailyNumber(key) >= 1)
      .map(({ d, key }) => {
        const done = prefs.daily && prefs.daily[key];
        return h("option", { value: key, text: `No. ${dailyNumber(key)} · ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}${done ? ` · ${done.score} pts` : ""}` });
      })
  );
  const huddleSel = h(
    "select",
    { "aria-label": "Huddle style", onchange: (e) => ((prefs.huddleStyle = e.target.value), savePrefs()) },
    [["standard", "Huddle: radio call"], ["recall", "Huddle: recall challenge"], ["wristband", "Huddle: wristband"]].map(([v, t]) => h("option", { value: v, text: t, selected: (prefs.huddleStyle || "standard") === v }))
  );
  const clockSel = h(
    "select",
    { "aria-label": "Play clock", onchange: (e) => ((prefs.fastClock = e.target.value === "fast"), savePrefs()) },
    [["real", "Play clock: 40 s"], ["fast", "Play clock: 25 s (harder)"]].map(([v, t]) => h("option", { value: v, text: t, selected: (prefs.fastClock ? "fast" : "real") === v }))
  );
  const termSel = h(
    "select",
    { "aria-label": "Play-call language", onchange: (e) => ((prefs.terminology = e.target.value), savePrefs()) },
    Object.entries(TERMINOLOGIES).map(([v, t]) => h("option", { value: v, text: `Calls: ${t.name}`, selected: (prefs.terminology || "westCoast") === v }))
  );
  openOverlay(
    h(
      "div",
      { class: "modal" },
      h("h1", { text: BRAND.wordmark }),
      h("p", { class: "lede", text: "Pick a mode. Your difficulty and settings carry over." }),
      h("h2", { text: "Difficulty" }),
      diffSeg,
      diffNote,
      h("h2", { text: "Play" }),
      modes,
      h(
        "details",
        { class: "fold" },
        h("summary", { text: "Practice a matchup or replay a past daily" }),
        h("div", { class: "row" }, pkgSel, covSel, btn("Run it", null, () => {
          const practiceOpts = {};
          if (pkgSel.value) practiceOpts.package = PACKAGES[Number(pkgSel.value)];
          if (covSel.value) practiceOpts.coverage = covSel.value;
          newGame("practice", { diff, practice: practiceOpts });
        })),
        h("div", { class: "row", style: { marginTop: "8px" } }, pastSel)
      ),
      h(
        "details",
        { class: "fold" },
        h("summary", { text: "Settings: huddle style and play-call language" }),
        h("div", { class: "row" }, huddleSel, termSel, clockSel),
        h("p", { class: "sub", text: "Recall makes you relay the call word by word; mistakes bust an assignment. Calls can be West Coast sentences, Coryell route numbers or Air Raid one-word concepts." })
      ),
      app.game ? h("div", { class: "cta" }, btn("Back to the game", ["Esc"], () => closeOverlay(), "ghost")) : null
    )
  );
}

function diffBlurb(k) {
  return {
    rookie: "Read numbers, key-defender rings, ghost routes, honest shells and a slow rush.",
    pro: "Some disguise, real tells, read numbers only. The standard.",
    allpro: "Late rotations, fewer aids, eyes take time to move, ball-hawks.",
    legend: "Disguise on most snaps, fake tells, a fast rush and no aids.",
  }[k];
}

function showHelp() {
  openOverlay(
    h(
      "div",
      { class: "modal" },
      h("h1", { text: "How to play" }),
      h("p", { class: "lede", text: "Win it before the snap, throw it on rhythm, and handle it when it breaks down." }),
      h("h2", { text: "Before the snap" }),
      h("ul", {}, [
        "The call comes in over the radio. Tap a word for what it means; the tip under it is real scouting.",
        "Count the safeties: one deep usually means Cover 1 or 3, two deep means Cover 2, 4 or 6, none means a blitz. Tag it with 1, 2 or 0.",
        "The 40-second play clock starts when you break the huddle. Inside 20 seconds, disguised defenders start drifting toward their real spots. Waiting shows more; zero is delay of game.",
        "A red ring is a rusher your protection can't block. Throw hot before he gets there.",
        "Motion tells man from zone. Kill and Audible change the play. More has the hard count, dummy call and max protect.",
        "The call ends with the snap count. Each Space is a hut; on two, the ball comes on the second.",
      ].map((t) => h("li", { text: t }))),
      h("h2", { text: "After the snap" }),
      h("ul", {}, [
        "Throw on a green beat of the rhythm bar. After the last hitch the pocket collapses.",
        "Your mouse is your eyes: the deep safety drifts where you look. Look one way, throw the other.",
        "Click a receiver to throw; where you click around him places the ball. Tap for a bullet, hold for touch, hold longer for a lob.",
        "Step up (W or Space) against the edge, slide (A/D) away from inside pressure, Shift to escape. Outside the tackle box you can throw it away.",
        "On an RPO or zone read, watch the ringed defender and decide during the mesh.",
      ].map((t) => h("li", { text: t }))),
      h("h2", { text: "Scoring" }),
      h("p", { text: "Each snap is out of 200: outcome, decision, timing and placement, plus pre-snap bonuses. A pick is −40. After every snap, the grade card shows the perfect throw and the odds for every receiver, found by simulating each one." }),
      h("h2", { text: "Keys" }),
      keysTable(),
      h("div", { class: "cta" }, btn(app.game ? "Back to the game" : "Pick a mode", null, () => (app.game ? closeOverlay() : showMenu()), "primary"))
    )
  );
}

function showSummary() {
  const g = app.game;
  const s = g.stats;
  const rating = passerRating(s);
  const d = g.drive;
  let headline = `${s.score} points`;
  if (g.mode === "twoMinute") headline = d.points === 7 ? "Touchdown drive" : d.points === 3 ? "Field goal" : g.endReason || g.snaps.at(-1)?.drive || "Drive over";
  if (g.mode === "fourMinute") headline = d.won ? (d.points === 7 ? "Iced it with a touchdown" : d.points === 3 ? "Field goal: up 7" : "Closed it out") : g.endReason || g.snaps.at(-1)?.drive || "They got the ball back";
  const marks = g.snaps.map((x) => ({ dime: "\u{1F7E2}", ok: "\u{1F535}", meh: "\u{1F7E1}", bad: "\u{1F534}" })[mark(x.grade.total)]).join("");
  const share = `${BRAND.name} No. ${dailyNumber(g.options.dateKey || dateKey)}${app.diffKey === "pro" ? "" : ` · ${DIFFICULTIES[app.diffKey].name} aids`}\n${marks}\n${s.score} pts · ${rating.toFixed(1)} rating`;
  const list = h("ol", { class: "notes" }, g.snaps.map((x) => h("li", {}, h("b", { text: `${x.grade.total}` }), ` ${x.grade.label || x.result.kind} · ${x.concept} vs ${x.coverage}`)));
  openOverlay(
    h(
      "div",
      { class: "modal" },
      h("h1", { text: headline }),
      h("p", { class: "lede", text: `${s.comp}/${s.att} for ${Math.round(s.yds)} yards, ${s.td} TD, ${s.ints} INT. Passer rating ${rating.toFixed(1)}.` }),
      g.mode === "daily" ? h("p", { class: "marks", text: marks }) : null,
      list,
      h(
        "div",
        { class: "cta" },
        h("button", { class: "btn primary", type: "button", text: "Play again", onclick: () => newGame(g.mode, { diff: app.diffKey, need: "TD", practice: g.options.practice }) }),
        g.mode === "daily" ? h("button", { class: "btn", type: "button", text: "Copy result", onclick: (e) => navigator.clipboard && navigator.clipboard.writeText(share).then(() => (e.target.textContent = "Copied")) }) : null,
        h("button", { class: "btn", type: "button", text: "Menu", onclick: () => showMenu() })
      )
    )
  );
}

// ---------------------------------------------------------------- loop

function keyDefender(state) {
  const c = CONCEPTS[state.concept];
  const key = c.key;
  const dir = state.dir * (c.bootSide || 1);
  const D = state.defense;
  if (key.includes("post safety")) return [...D].sort((a, b) => b.y - a.y)[0]?.id;
  if (key === "cornerback") return (dir > 0 ? state.byId.d_RCB : state.byId.d_LCB)?.id;
  if (key.includes("hook")) return state.byId.d_MIKE?.id;
  const f2 = state.byRole.f2 || state.byRole.f1;
  const under = D.filter((d) => d.pos !== "DL" && d.pos !== "EDGE" && d.y - state.los < 8 && Math.sign(d.x - state.ballX) === dir);
  under.sort((a, b) => Math.abs(a.x - f2.x) - Math.abs(b.x - f2.x));
  return (under[0] || D[0]).id;
}

function routesForView(state) {
  if (app.routeCache && app.routeCache.key === routeKey(state)) return app.routeCache.list;
  const list = [];
  const names = {};
  for (const p of state.offense) {
    if (p.pos === "OL" || p.pos === "QB") continue;
    const side = p.x < state.ballX ? -1 : 1;
    const rp = buildRoutePath(p.routeKey || "checkdown", side, p.x, state.los);
    names[p.id] = rp.name;
    list.push({ x: p.x, y: p.y, pts: rp.pts, readNum: p.readNum, block: rp.block, check: rp.check });
  }
  app.routeCache = { key: routeKey(state), list, names };
  return list;
}

function routeKey(state) {
  return state.offense.map((p) => `${p.routeKey}:${p.x.toFixed(1)}`).join("|") + state.concept;
}

let last = performance.now();
let acc = 0;
let hudTimer = 0;
let frameEma = 16.7;
let slowFor = 0;
let fastFor = 0;
function adaptQuality(dtMs) {
  if (dtMs > 200) return; // tab switches and breakpoints aren't frames
  frameEma = frameEma * 0.92 + dtMs * 0.08;
  slowFor = frameEma > 19 ? slowFor + dtMs : 0;
  fastFor = frameEma < 15.5 ? fastFor + dtMs : 0;
  if (slowFor > 400 && quality < QUALITY.length - 1) {
    quality++;
    slowFor = 0;
    frameEma = 16.7;
    resize();
  } else if (fastFor > 12000 && quality > 0) {
    quality--;
    fastFor = 0;
    resize();
  }
}

function frame(now) {
  const dtReal = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!document.hidden) adaptQuality(dtReal * 1000);
  const t0 = app.perfLog ? performance.now() : 0;
  const s = app.state || app.preview;
  if (s && s === app.state && !app.paused) {
    if (app.replay) {
      replayStep(dtReal);
    } else if (s.phase === "dead" && !app.recorded) {
      finishSnap();
    } else if (s.phase !== "dead") {
      if (s.phase === "presnap" && isClockMode(app.game) && !tickClock(app.game, dtReal)) {
        app.paused = true;
        showSummary();
      }
      acc += dtReal;
      if (s.phase === "live") {
        command(s, { type: "move", ...moveVector(), ...touchMove() });
        if (app.pendingThrow) releasePendingThrow();
      }
      if (app.game.options.quiz && !app.quiz && s.phase === "live" && s.t >= (s.confirmT || 0.4) + 0.35) {
        app.quiz = { asked: true };
        app.paused = true;
        refreshAll();
      }
      while (acc >= DT) {
        step(s, DT);
        acc -= DT;
        if (s.phase !== "presnap") recordFrame();
        if (s.phase === "dead") break;
      }
      if (s.phase === "dead") {
        acc = 0;
        finishSnap();
      }
    }
    if (s.phase !== app.lastPhase) {
      app.lastPhase = s.phase;
      if (s.phase !== "dead") refreshAll();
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
    easeCamera(app.cam, cameraGoal(app.cam, camState, app.W / app.H), dtReal);
    const aids = app.aids || DIFFICULTIES.pro.readAids;
    const presnap = s.phase === "presnap";
    const view = {
      aids,
      routes: presnap && s === app.state ? routesForView(s) : null,
      routeNames: presnap && app.routeCache ? app.routeCache.names : null,
      hoverId: app.hoverId,
      keyDefender: s !== app.state ? null : s.conflictId && s.phase === "live" ? s.conflictId : presnap && aids.keyRing ? keyDefender(s) : null,
      showFree: s === app.state && !app.huddle && !s.headsetCut,
      defLabels: app.cam.mode === "all22" || aids.coverageHint,
      reveal: s.phase === "dead" || !!(app.quiz && app.quiz.answer),
      tele: app.replay ? app.replay.tele : null,
      crowd: [900, 600, 380, 240][quality] * (app.W < 600 ? 0.6 : 1),
      figScale: app.W < 600 && app.cam.mode !== "all22" ? 1.35 : 1,
      stickHint: s === app.state && s.phase === "live" && !prefs.stickHinted && matchMedia("(hover: none)").matches && !s.qbRunner,
    };
    if (app.replay) s.ball.state = s._replayBallAir ? "air" : "carried";
    ctx.save();
    render(ctx, app.cam, s, view, app.W, app.H, now / 1000);
    ctx.restore();
    if (app.replay) s.ball.state = app.replay.ballState;
  } else {
    ctx.fillStyle = "#0d1526";
    ctx.fillRect(0, 0, app.W, app.H);
  }
  cheer.level *= 0.995;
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
if (params.has("debug")) window.qbApp = { app, project, updateBasis };
if (params.get("mode")) {
  const wx = params.get("weather");
  const weather = wx ? { kind: wx, mph: 12, wind: { x: 4, y: -3.5 } } : undefined;
  newGame(params.get("mode"), { diff: params.get("diff") || app.diffKey, weather });
} else {
  // A field to look at behind the first screen.
  const previewGame = createGame("practice", DIFFICULTIES.pro, { seed: 7, analyze: false });
  app.preview = startSnap(previewGame, nextScenario(previewGame));
  easeCamera(app.cam, cameraGoal(app.cam, app.preview, app.W / app.H), 0, true);
  // Warm today's daily in the worker while the first screen is up.
  buildDaily(dateKey);
  if (!prefs.seenIntro) showIntro();
  else showMenu();
}
requestAnimationFrame(frame);

export { app, leadPoint };
