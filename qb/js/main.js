import { DT, command, step, leadPoint, autoThrowType, motionPath } from "./sim/engine.js";
import { createRng } from "./sim/rng.js";
import { CENTER_X } from "./sim/field.js";
import { KNOBS } from "./sim/knobs.js";
import { createGame, nextScenario, replayScenario, startSnap, buildScenario, recordSnap, todayKey, dailyNumber, lateClose } from "./sim/game.js";
import { CONCEPTS, PACKAGES, TERMINOLOGIES } from "./sim/offense.js";
import { COVERAGES } from "./sim/defense.js";
import { buildRoutePath, HOT_ROUTE_OPTIONS, ROUTES } from "./sim/routes.js";
import { passerRating } from "./sim/grading.js";
import { createCamera, cameraGoal, easeCamera, unproject, project, updateBasis } from "./render/camera.js";
import { render, cheer, prepareTheme } from "./render/renderer.js";
import { resolveTheme, TEAMS, TEAM_KEYS, PLAYBOOK_TEAMS, KICKOFFS } from "./render/teams.js";
import { scoreBugTeams, quarterText } from "./ui/broadcast.js";
import { h, kbd, clear } from "./ui/dom.js";
import { situationCard, callCard, readCard, progressionCard, resultCard, receiverButtons, situationLine, routeName, weatherLabel, keysTable, recallBlock, wristBlock } from "./ui/panels.js";
import { createOracle } from "./app/oracle-client.js";
import { createAudio } from "./ui/audio.js";
import { createGameEvents, EV } from "./app/game-events.js";
import { wireSound } from "./app/sound-wiring.js";
import { clockPlanFor, callTokens, callScript, scaleScript, scaleRelay, createFlow, advanceFlow, skipCall, finishRecall, replayCall, lineProgress, wordsSaid, relaySaid, AT_LINE } from "./app/call-flow.js";
import { BRAND } from "./brand.js";
import { FAMILY_NAMES, shellLabel } from "./sim/defense.js";
import { visionFor, updateMemory, rememberAll } from "./sim/vision.js";
import { PLAYBOOKS, PLAYBOOK_ORDER, DEFAULT_PLAYBOOK, mechanicBlurb } from "./sim/playbooks.js";
import { createTendencies } from "./app/tendencies.js";
import { killWord, codeFor } from "./sim/audible-codes.js";
import { comparisonSection } from "./ui/comparison.js";

const audio = createAudio();
const events = createGameEvents();
wireSound(events, audio);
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

const STORE = "qb-game:v1";
// Settings that no longer exist (difficulty levels, the 25-second clock)
// are dropped from older saves.
const RETIRED_PREFS = ["diff", "fastClock"];
const prefs = loadPrefs();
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
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  app.W = r.width;
  app.H = r.height;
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

const dateKey = todayKey();
const oracle = createOracle();

// ---------------------------------------------------------------- game flow

// The Daily Five: the same five situations, physics and defenses for
// everyone who picked the same playbook today.
async function newGame(opts = {}) {
  app.knobs = KNOBS;
  app.aids = KNOBS.readAids;
  closeMenu();
  const options = { dateKey: opts.dateKey || dateKey, asyncAnalyze: true, terminology: prefs.terminology || "book", playbook: currentBook() };
  app.lastEntry = null;
  // Built off the main thread (and cached), so the page never freezes.
  let prebuilt = dailyCache.get(`${options.dateKey}:${options.playbook}`);
  if (!prebuilt) {
    showLoading("Building today's five…");
    prebuilt = await buildDaily(options.dateKey);
  }
  options.prebuilt = prebuilt;
  app.game = createGame("daily", app.knobs, options);
  app.theme = themeFor(app.game);
  prepareTheme(app.theme);
  closeOverlay();
  buildDots();
  nextSnap();
}

// Team colors and kickoff for the broadcast: the playbook coach's team
// unless the player picked one.
function themeFor(game) {
  return resolveTheme({ team: prefs.team, playbook: currentBook(), seedKey: game.seedKey, kickoff: prefs.kickoff, weather: game.weather, road: !!game.road });
}

const dailyCache = new Map();
function currentBook() {
  return PLAYBOOKS[prefs.playbook] ? prefs.playbook : DEFAULT_PLAYBOOK;
}

// Each playbook has its own daily (same five situations for everyone who
// picked that book today).
function buildDaily(day, book = currentBook()) {
  const key = `${day}:${book}`;
  if (!dailyCache.has(`p:${key}`)) {
    const p = oracle.daily(KNOBS, { dateKey: day, playbook: book }).then((d) => {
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

function nextSnap() {
  const game = app.game;
  if (game.over) return showSummary();
  closeMenu();
  app.scenario = nextScenario(game);
  app.state = startSnap(game, app.scenario);
  app.plan = clockPlanFor();
  app.state.playClock = app.plan.start;
  app.state.huddleFrozen = false;
  if (!app.scenario.analysis && game.options.analyze) {
    // Off-thread: the answer key is ready long before the play is over.
    const sc = app.scenario;
    sc.analysisPromise = oracle.analyze(snapSetup(game, sc)).then((a) => {
      sc.analysis = a;
      if (app.scenario === sc) app.state.analysis = a;
      return a;
    });
  }
  app.huddle = app.plan.huddle;
  app.callTyped = false;
  app.frames = [];
  app.replay = null;
  app.eventsSeen = 0;
  app.paused = false;
  app.lastEntry = null;
  app.recorded = false;
  app.routeCache = null;
  setupHuddle(app.plan.huddle);
  hudCenter.hidden = true;
  tapeCaption.hidden = true;
  lowerThird.hidden = true;
  app.beatIdx = 0;
  app.preStage = null;
  app.mem = new Map();
  // Home or road comes with the day's Daily (see createGame).
  const noise = game.knobs.crowdNoise ?? 0;
  events.emit(EV.DOWN_START, { down: app.scenario.down, togo: app.scenario.togo, los: app.scenario.los, lateClose: lateClose(app.scenario), offenseHome: !game.road, noise, phase: "presnap" });
  startCall(false);
  easeCamera(app.cam, camGoal(app.state, app.huddle), 0, true);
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

function completeSnap() {
  // A delay of game replays the down five yards back instead of using up one
  // of the five snaps.
  if (app.state.result.kind === "delay") return replayDown();
  const entry = recordSnap(app.game, app.scenario, app.state);
  tendencies.observe(entry, app.state);
  if (app.game.over) tendencies.finishDaily(app.game);
  app.lastEntry = entry;
  const g = entry.grade;
  const res = app.state.result;
  const rk = res.kind;
  const detail = { kind: rk, yards: entry.result.yards, note: res.note, grade: g.total, label: g.label, td: !!res.td, firstDown: !!entry.firstDown, turnover: !!res.turnover, phase: "dead" };
  events.emit(EV.WHISTLE, { phase: "dead" });
  const specific = res.td ? EV.TOUCHDOWN : { complete: EV.CATCH, int: EV.INTERCEPTION, sack: EV.SACK, incomplete: EV.INCOMPLETE }[rk];
  if (specific) events.emit(specific, detail);
  events.emit(EV.RESULT, detail);
  if (entry.firstDown) events.emit(EV.FIRST_DOWN, { los: app.scenario.los, phase: "dead" });
  cheer.level = res.td ? 1 : entry.result.kind === "complete" && entry.result.yards > 15 ? 0.6 : 0.1;
  const big = res.td ? "Touchdown" : g.label === "Dime" ? "Dime" : g.label === "Pick" ? "Picked" : g.label === "Sack" || g.label === "Strip sack" ? g.label : entry.firstDown ? "First down" : null;
  if (big) showBanner(big, g.label === "Pick" || /Sack/.test(g.label) ? "bad" : "good");
  if (rk === "sack" || rk === "int") shake(rk === "sack" ? 1 : 0.6);
  showLowerThird(entry);
  if (app.game.mode === "daily") saveDaily();
  buildDots();
  refreshAll();
}

function replayDown() {
  const r = app.state.result;
  app.game.scenarios[app.game.index] = replayScenario(app.scenario);
  events.emit(EV.WHISTLE, { phase: "dead" });
  events.emit(EV.PENALTY, { kind: r.kind, yards: r.yards, note: r.note, phase: "dead" });
  showBanner("Delay of game", "bad");
  showBark(`${r.note} Replay the down.`);
  setTimeout(() => nextSnap(), 1200);
}

// The broadcast lower third: what just happened, without scrolling.
function showLowerThird(entry) {
  const r = entry.result;
  const s = app.state;
  const tgt = s.throwInfo && s.throwInfo.targetId ? s.byId[s.throwInfo.targetId] : null;
  const what =
    s.result.td ? "Touchdown" : { complete: "Complete", incomplete: "Incomplete", int: "Intercepted", sack: "Sacked", scramble: "Scramble", run: "Run", delay: "Delay of game" }[r.kind] || r.kind;
  const yards = r.kind === "incomplete" || r.kind === "int" ? "" : `${r.yards >= 0 ? "+" : ""}${Math.round(r.yards)}`;
  const g = entry.grade;
  clear(lowerThird).append(
    h("span", { class: `lt-grade g-${mark(g.total)}`, text: String(g.total) }),
    h("span", { class: "lt-main" }, h("b", { text: what }), tgt && r.kind !== "sack" ? ` · ${tgt.label}` : "", yards ? h("span", { class: "lt-yds", text: ` ${yards}` }) : ""),
    entry.firstDown && !s.result.td ? h("span", { class: "lt-tag", text: "1st down" }) : g.label ? h("span", { class: "lt-tag soft", text: g.label }) : null
  );
  lowerThird.hidden = false;
  animateIn(lowerThird, true);
}

// A short camera jolt on big hits; off with reduced motion.
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
function shake(amount) {
  if (!reduceMotion.matches) app.shake = Math.max(app.shake || 0, amount);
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
  refreshLayout();
}

// Broadcast mode: once the huddle breaks, the helper panel goes away and the
// field takes the room. A QB at the line has the call he heard, the defense,
// the score bug and the play clock. The panel comes back after the play.
function refreshLayout() {
  const s = app.state;
  const live = s && (s.phase === "presnap" ? !app.huddle : s.phase !== "dead");
  gameEl.classList.toggle("broadcast", !!live);
}

function phaseKey() {
  const s = app.state;
  if (!s) return "";
  const p = s.phase === "air" || s.phase === "yac" ? "live" : s.phase;
  const stage = p === "presnap" && app.flow ? app.flow.stage + (app.flow.replaying ? "r" : "") : "";
  return `${s.setup.seed}:${p}:${app.huddle}:${stage}`;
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
    const firstLook = !app.game.snaps.length;
    frag.push(readCard(app, firstLook && s.phase === "presnap"));
  }
  clear(panel).append(...frag);
  animateIn(panel, changed);
}

function driveCard() {
  const g = app.game;
  const s = g.stats;
  const line = `${s.comp}/${s.att}, ${Math.round(s.yds)} yds, ${s.td} TD, ${s.ints} INT · rating ${passerRating(s).toFixed(1)}`;
  return h("div", { class: "card" }, h("h3", { text: `Today · snap ${g.index} of ${g.total}` }), h("p", {}, h("b", { text: `${s.score}` }), " points"), h("p", { class: "sub", text: line }));
}

const btn = (label, keys, fn, cls = "", disabled = false) => h("button", { class: `btn ${cls}`, type: "button", onclick: fn, disabled }, label, keys ? kbd(...keys) : null);

function refreshActions(changed) {
  const s = app.state;
  if (!s) return;
  const out = [];
  const g = app.game;
  if (s.phase === "presnap" && app.huddle) {
    const f = app.flow;
    if (f.stage === "recall") out.push(app.recall ? recallBlock(app) : wristBlock(app));
    if (f.stage === "call" || f.stage === "relay") out.push(btn(f.afterReplay === "recall" ? "Back to relaying it" : "Skip to the line", ["Space"], () => skipAhead(), "primary"));
    else if (f.stage === "break") out.push(btn("Ready, break!", null, null, "primary", true));
    if (f.stage !== "break") out.push(h("div", { class: "tools" }, btn(f.replaying ? "Replaying…" : "Hear the call again", ["R"], () => replayTheCall(), "ghost", f.replaying)));
  } else if (s.phase === "presnap") {
    const snapLabel = s.silent ? "Snap (silent count)" : s.snapCount === 2 ? (s.huts ? "Hut: snap it" : "Hut (on two)") : "Snap";
    out.push(btn(snapLabel, ["Space"], () => doSnap(), "primary"));
    const tools = [];
    if (!s.headsetCut) tools.push(btn(s.killed ? "Killed" : `Kill: ${CONCEPTS[s.killConcept].name}`, ["K"], () => act({ type: "kill" }), s.killed ? "on" : "", s.killed));
    tools.push(btn(s.audibled ? "Audibled" : "Audible", ["A"], (e) => openAudibles(e), s.audibled ? "on" : "", !!s.audibled));
    tools.push(btn("More", null, (e) => openMoreTools(e), "ghost"));
    out.push(h("div", { class: "tools" }, tools));
  } else if (s.phase === "live" || s.phase === "air" || s.phase === "yac") {
    if (s.reads.length) out.push(receiverButtons(app, (id) => throwTo(id)));
    const extra = [];
    const back = checkdownBack(s);
    if (back && !s.reads.some((r) => r.id === back.id) && !s.noPass) extra.push(btn(`Check down: ${back.label}`, ["C"], () => throwTo(back.id)));
    if (s.drop.option && !s.qbPulled) extra.push(btn("Keep it", ["Space"], () => act({ type: "keep" }), "primary"));
    if ((s.drop.rpo || s.drop.option) && !s.qbPulled) extra.push(btn("Give", ["G"], () => act({ type: "give" })));
    if (!s.noPass) extra.push(btn("Throw it away", ["T"], () => act({ type: "throwAway" })));
    if (extra.length) out.push(h("div", { class: "tools" }, extra));
  } else if (s.phase === "dead") {
    if (g.over) out.push(btn("See your day", ["Space"], () => showSummary(), "primary"));
    else {
      out.push(btn("Next snap", ["Space"], () => nextSnap(), "primary"));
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
  add("Hard count", s.silent ? "not on a silent count" : "can make them show their hand", () => act({ type: "hardCount" }), "H");
  add("Dummy call", "can make them show the real look", () => act({ type: "dummy" }), "D");
  add("Hear the call again", "the play clock keeps running", () => replayTheCall(), "R");
  add("Hot route", "for the man you're looking at", () => openHotRoute(), "F");
  add(s.maxProtect ? "Back to the called protection" : "Max protect", "backs and tight ends stay in", () => act({ type: "maxProtect" }), "P");
  items.push(h("b", { text: "Click a receiver for a hot route." }));
  placeMenu(h("div", { class: "menu" }, items), ev);
}

// Popovers sit inside the field, clamped by their real size so nothing clips.
function placeMenu(m, ev, atPointer = false) {
  const r = stage.getBoundingClientRect();
  stage.append(m);
  const mw = m.offsetWidth;
  const mh = m.offsetHeight;
  const touch = !!ev && (ev.pointerType === "touch" || ev.pointerType === "pen");
  const x = ev && ev.clientX ? ev.clientX - r.left : r.width / 2;
  let y = r.height - mh - 12;
  if (atPointer && ev && ev.clientY) {
    const py = ev.clientY - r.top;
    // A finger covers what's under it, and the click sent when it lifts would
    // land on the menu: open above the touch, or well clear below it.
    y = touch ? (py - mh - 24 >= 8 ? py - mh - 24 : py + 40) : py + 8;
  }
  m.style.left = `${Math.max(8, Math.min(x - mw / 2, r.width - mw - 8))}px`;
  m.style.top = `${Math.max(8, Math.min(y, r.height - mh - 8))}px`;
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

// One short line of guidance: what matters right now.
function refreshStrip() {
  const s = app.state;
  if (!s) return;
  let text = "";
  if (s.phase === "presnap") {
    const f = app.flow;
    const touch = matchMedia("(hover: none)").matches;
    if (app.huddle && f.stage === "call") text = f.replaying ? "Hearing it again. The play clock holds." : touch ? "The call is coming in. Tap Skip once you have it." : "The call is coming in. Space skips to the line; R plays it again.";
    else if (app.huddle && f.stage === "relay") text = touch ? "Your QB gives it to the huddle. Tap Skip to break it now." : "Your QB gives it to the huddle. Space breaks it now; R plays the call again.";
    else if (app.huddle && f.stage === "recall") text = app.recall ? "Relay the call to the huddle: tap the words in order." : `Find ${app.wristband.num} on your wristband.`;
    else if (app.huddle) text = "Ready, break! Heading to the line.";
    else if (f && f.stage === "call" && !app.plan.huddle) text = touch ? "No huddle: the call comes in at the line. Snap whenever you're ready." : "No huddle: the call comes in at the line. Space snaps whenever you're ready.";
    else text = "Count the safeties, find the pressure, then snap.";
  } else if (s.phase === "live") {
    if (s.drop.option && s.ball.state === "held" && !s.qbPulled) text = "Read the ringed end: he crashes, keep it. He sits, give it.";
    else if (s.drop.rpo && s.ball.state === "held" && s.t < s.drop.mesh && !s.drop.run) text = "Read the ringed defender: he steps up, throw it. He drops, let it ride.";
  } else if (s.phase === "dead" && app.lastEntry) {
    if (app.game.over) text = "That's your five. See your day.";
    else text = matchMedia("(hover: none)").matches ? "Watch the teach tape, or go to the next snap." : "Press R for the teach tape, or Space for the next snap.";
  }
  strip.textContent = text;
  refreshKeyline();
  strip.classList.toggle("coach", !!prefs.coach && app.game && app.game.snaps.length < 2 && s.phase !== "dead");
}

// The keys for this step, always in the same words.
function refreshKeyline() {
  const s = app.state;
  const items = [];
  const k = (keys, label) => items.push(h("span", {}, kbd(...keys), label));
  if (s.phase === "presnap" && app.huddle) {
    if (app.flow.stage === "call" || app.flow.stage === "relay") k(["Space"], "skip to the line");
    if (app.flow.stage !== "break") k(["R"], "hear the call again");
  } else if (s.phase === "presnap") {
    k(["Space"], s.snapCount === 2 && !s.huts ? "hut" : "snap");
    k(["R"], "hear the call again");
    k(["?"], "all keys");
  } else if (s.phase === "live") {
    if (s.drop.option && !s.qbPulled) {
      k(["Space"], "keep");
      k(["G"], "give");
    } else if (!s.noPass) {
      if (s.reads.length) k(["1", "–", String(s.reads.length)], "throw");
      k(["C"], "check down");
      k(["T"], "throw away");
    }
  } else if (s.phase === "dead" && app.lastEntry) {
    k(["Space"], app.game.over ? "results" : "next snap");
    k(["R"], "teach tape");
  }
  clear(keyline).append(...items);
}

function refreshHud() {
  const s = app.state;
  if (!s) return;
  const sit = situationLine({ ...app.scenario, down: s.down, togo: s.togo, los: s.los }, app.game);
  const parts = [];
  if (app.theme) parts.push(...scoreBugTeams(app.theme, app.scenario, app.game));
  const qtr = quarterText(app.scenario, app.game);
  if (qtr) parts.push(h("span", { class: "qtr", text: qtr }));
  parts.push(h("span", { text: `${Math.min(app.game.total, app.game.index + (s.phase === "dead" ? 0 : 1))}/${app.game.total}` }));
  parts.push(h("span", { class: "dd", text: sit.dd }), h("span", { text: sit.spot }));
  if (s.weather && s.weather.kind !== "clear") parts.push(h("span", { class: "soft", text: weatherLabel(s.weather) }));
  clear(hudTl).append(...parts);
  const right = [];
  if (s.phase === "presnap") right.push(h("span", { class: "soft", text: app.huddle ? "Huddle" : "Line" }), h("span", { class: "playclock", "data-playclock": "" }));
  else if (s.phase === "dead") right.push(h("span", { text: app.lastEntry ? app.lastEntry.grade.coverage : "" }));
  else right.push(h("span", { class: "playclock", "data-stopwatch": "", text: s.t.toFixed(1) }));
  clear(hudTr).append(...right);
  hudTr.hidden = !right.length;
}

function tickHud() {
  const s = app.state;
  if (!s) return;
  const pc = hudTr.querySelector("[data-playclock]");
  if (pc && s.phase === "presnap") {
    pc.textContent = String(Math.max(0, Math.ceil(s.playClock)));
    pc.classList.toggle("low", s.playClock < 5 && !s.huddleFrozen);
  }
  // The receiver button his eyes are on.
  const eyesId = s.phase === "live" && s.qbEyes ? s.qbEyes.id : null;
  if (eyesId !== app.eyesShown) {
    app.eyesShown = eyesId;
    for (const el of actions.querySelectorAll("[data-rcv]")) el.classList.toggle("eyes", el.dataset.rcv === eyesId);
  }
  const sw = hudTr.querySelector("[data-stopwatch]");
  if (sw) sw.textContent = (s.throwInfo ? s.throwInfo.t : s.t).toFixed(1);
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
    if (s.phase === "live" && app.beatIdx < s.beats.length && s.t >= s.beats[app.beatIdx]) {
      events.emit(EV.BEAT, { index: app.beatIdx, phase: "live" });
      app.beatIdx++;
    }
    const w = rhythm.clientWidth || 1;
    rhythmNow.style.transform = `translateX(${Math.min(w - 3, (t / Number(rhythm.dataset.span)) * w).toFixed(1)}px)`;
  } else rhythm.hidden = true;
  // Barks and events
  while (app.eventsSeen < s.events.length) {
    const ev = s.events[app.eventsSeen++];
    if (SHOWN.has(ev.kind)) showBark(ev.text);
    const name = ev.kind === "throw" && /away/.test(ev.text) ? EV.THROWAWAY : ENGINE_EVENTS[ev.kind];
    // What he says at the line is a code: the kill word, a check code, or a dead one.
    const code = ev.kind === "kill" ? killWord(s.book && s.book.id) : ev.kind === "audible" ? s.audibleCode : ev.kind === "dummy" ? ev.text.split("!")[0] : undefined;
    if (name) events.emit(name, { text: ev.text, code, phase: ev.phase, concept: CONCEPTS[s.concept].name, throwType: ev.kind === "throw" && s.throwInfo ? s.throwInfo.type : undefined });
  }
  tickRadio();
}

const SHOWN = new Set(["bark", "shift", "kill", "audible", "dummy", "hardCount", "mike", "reveal", "motion", "scramble", "escape", "miss"]);
// The engine's play log, as game events ("hut" is emitted by the snap control).
const ENGINE_EVENTS = { kill: EV.KILL, audible: EV.AUDIBLE, dummy: EV.DUMMY, hardCount: EV.HARD_COUNT, mike: EV.MIKE, reveal: EV.REVEAL, motion: EV.MOTION, shift: EV.SHIFT, snap: EV.SNAP, throw: EV.THROW, hitch: EV.HITCH, scramble: EV.SCRAMBLE, miss: EV.TACKLE_MISS, escape: EV.TACKLE_MISS };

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

// Huddle styles: the standard radio call, a recall challenge (relay the call
// word by word once the radio goes quiet), or a wristband number.
function setupHuddle(huddle) {
  const s = app.state;
  const style = prefs.huddleStyle || "standard";
  s.headsetCut = false;
  app.recall = null;
  app.wristband = null;
  if (!huddle) return;
  if (style === "recall") {
    const words = s.call.filter((t) => !(s.headsetCut && ["protection", "kill", "count", "tag"].includes(t.kind))).map((t) => t.text);
    const shuffled = words.map((w, i) => ({ w, i, k: s.rng.next() })).sort((a, b) => a.k - b.k);
    app.recall = { words, shuffled, picked: 0, strikes: 0, hidden: false };
  } else if (style === "wristband") {
    const num = s.rng.int(11, 89);
    const others = PACKAGES.filter((p) => p.p1 !== s.concept).map((p) => CONCEPTS[p.p1].name);
    const rows = [{ num, name: CONCEPTS[s.concept].name, real: true }];
    while (rows.length < 6) rows.push({ num: s.rng.int(11, 89), name: s.rng.pick(others) });
    rows.sort((a, b) => a.num - b.num);
    app.wristband = { num, rows, found: false };
  }
}

// The coordinator's call over the radio. Its length (the voice track's, or an
// estimate from the words) paces the call phase.
function startCall(replay) {
  const s = app.state;
  stopVoice();
  if (!replay) {
    const tokens = callTokens(s.call, { headsetCut: s.headsetCut, wristband: app.wristband && app.wristband.num });
    const count = s.silent ? "silent" : s.snapCount;
    app.flow = createFlow(app.plan, callScript(tokens), { recall: !!(app.recall || app.wristband), count, relayCall: app.wristband ? callTokens(s.call) : null });
  } else if (!replayCall(app.flow)) return;
  const flow = app.flow;
  if (flow.stage !== "call") {
    if (flow.stage === "line") onFlow(["atLine"]);
    return;
  }
  const v = events.callVoice;
  const handle = v ? v.speakCall({ tokens: flow.script.lines, speech: flow.script.speech, down: s.down, togo: s.togo, goal: s.los + s.togo >= 100 }) : null;
  app.voice = handle;
  if (handle && handle.duration) {
    Promise.resolve(handle.duration).then((sec) => {
      if (app.flow === flow && app.voice === handle && sec > 0) flow.script = scaleScript(flow.script, sec);
    });
  }
  events.emit(EV.CALL_START, { tokens: flow.script.lines, speech: flow.script.speech, seconds: flow.script.seconds, replay: !!replay, atLine: !!flow.lineReplay || !app.plan.huddle, plan: app.plan.kind, playClock: s.playClock, phase: "presnap" });
  buildRadio();
  notePreStage();
  refreshAll();
}

function stopVoice() {
  if (app.voice) app.voice.stop();
  app.voice = null;
}

// The QB relays the call to the huddle in his own voice. The relay voice's
// length for the call words paces it; without one it's caption-only.
function startRelay() {
  const s = app.state;
  const flow = app.flow;
  stopVoice();
  const v = events.relayVoice;
  const handle = v && flow.relay.words ? v.speakRelay({ tokens: flow.relay.lines.slice(0, flow.relay.words), speech: flow.relay.speech, count: flow.count, down: s.down, togo: s.togo }) : null;
  app.voice = handle;
  if (handle && handle.duration) {
    Promise.resolve(handle.duration).then((sec) => {
      if (app.flow === flow && app.voice === handle && flow.stage === "relay" && sec > 0) flow.relay = scaleRelay(flow.relay, sec);
    });
  }
  events.emit(EV.RELAY_START, { tokens: flow.relay.lines, speech: flow.relay.speech, seconds: flow.relay.seconds, count: flow.count, voiced: !!(handle && handle.duration), phase: "presnap" });
  buildRelay();
}

// Reacts to what the pre-snap flow reports.
function onFlow(outs) {
  const s = app.state;
  const flow = app.flow;
  for (const o of outs) {
    if (o === "radioCut") {
      stopVoice();
      s.headsetCut = true;
      showBark("Radio's off at 15.");
      events.emit(EV.RADIO_CUT, { playClock: s.playClock, phase: "presnap" });
    } else if (o === "callSkip") {
      stopVoice();
      events.emit(EV.CALL_SKIP, { phase: "presnap" });
    } else if (o === "callEnd") {
      app.voice = null;
      if (flow.stage === "recall" && app.recall) app.recall.hidden = true;
      events.emit(EV.CALL_END, { cut: flow.cut, phase: "presnap" });
      hideCaptionSoon(flow);
    } else if (o === "relayStart") {
      startRelay();
    } else if (o === "relayEnd" || o === "relaySkip") {
      if (o === "relaySkip") stopVoice();
      else app.voice = null;
      events.emit(EV.RELAY_END, { skipped: o === "relaySkip", phase: "presnap" });
      hideCaptionSoon(flow);
    } else if (o === "huddleBreak") {
      const text = s.silent ? "Silent count. Ready, break!" : s.snapCount === 2 ? "On two, on two. Ready, break!" : "On one. Ready, break!";
      // The relay caption already shows it, unless the relay was skipped.
      if (flow.stage !== "relay") showBark(text);
      events.emit(EV.HUDDLE_BREAK, { count: s.silent ? "silent" : s.snapCount, text, phase: "presnap" });
    } else if (o === "atLine") {
      app.huddle = false;
      // Walking up, he saw everyone; his eyes start downfield.
      rememberAll(app.mem, s, performance.now() / 1000);
      if (!s.qbEyes) command(s, { type: "look", x: s.ballX, y: s.los + 14 });
      // Called shifts and motions run from here.
      command(s, { type: "set" });
      const mike = s.defense.find((d) => d.role === "MIKE");
      events.emit(EV.AT_LINE, { playClock: s.playClock, mikeNum: mike ? mike.num : null, slide: s.slide, phase: "presnap" });
    }
  }
  if (outs.length) {
    notePreStage();
    refreshAll();
  }
}

function notePreStage() {
  const to = app.flow ? app.flow.stage : null;
  if (to === app.preStage) return;
  events.emit(EV.PHASE, { from: app.preStage, to, phase: "presnap" });
  app.preStage = to;
}

function hideCaptionSoon(flow) {
  clearTimeout(app.radioTimer);
  const live = () => flow.stage === "call" || flow.stage === "relay";
  app.radioTimer = setTimeout(() => app.flow === flow && !live() && (radio.hidden = true), flow.stage === "line" || flow.stage === "break" ? 900 : 0);
}

// The caption: the coordinator's call on the radio, then the QB's relay in
// the huddle, word by word as it's spoken.
function buildRadio() {
  const flow = app.flow;
  clearTimeout(app.radioTimer);
  clear(radioText).append(...flow.script.lines.map((l) => h("span", { class: `rw rw-${l.kind}`, text: l.text })));
  radioMeta.textContent = flow.lineReplay ? "Replay" : flow.replaying ? "Replay · clock held" : "Coordinator";
  radio.classList.remove("cut", "relay");
  radio.hidden = false;
  app.radioSaid = -1;
}

function buildRelay() {
  const flow = app.flow;
  clearTimeout(app.radioTimer);
  clear(radioText).append(...flow.relay.lines.map((l) => h("span", { class: `rw rw-${l.kind}`, text: l.text })));
  radioMeta.textContent = "QB · huddle";
  radio.classList.remove("cut");
  radio.classList.add("relay");
  radio.hidden = false;
  app.radioSaid = -1;
}

function tickRadio() {
  const flow = app.flow;
  if (!flow || radio.hidden) return;
  const said = radio.classList.contains("relay") ? relaySaid(flow) : wordsSaid(flow);
  if (said === app.radioSaid) return;
  app.radioSaid = said;
  const kids = radioText.children;
  for (let i = 0; i < kids.length; i++) kids[i].classList.toggle("said", i < said);
  if (flow.cut && !radio.classList.contains("cut") && !radio.classList.contains("relay")) {
    radio.classList.add("cut");
    radioText.append(h("span", { class: "rw rw-cut", text: "radio off at 15" }));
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
      onFlow(finishRecall(app.flow));
      return;
    }
  } else {
    rc.strikes += 1;
    showBark("Wrong word: the huddle heard it wrong.");
    if (rc.strikes >= 2) {
      bustAssignment();
      rc.done = true;
      onFlow(finishRecall(app.flow));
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
  if (row.real) {
    wb.found = true;
    onFlow(finishRecall(app.flow));
    return;
  }
  showBark(`That's ${row.num}. You need ${wb.num}.`);
  refreshAll();
}

// Space in the huddle skips the rest of the call.
function skipAhead() {
  const f = app.flow;
  if (f && (f.stage === "call" || f.stage === "relay")) onFlow(skipCall(f, app.state));
}

function replayTheCall() {
  const s = app.state;
  if (!s || s.phase !== "presnap" || !app.flow) return;
  startCall(true);
}
app.recallPick = recallPick;
app.wristPick = wristPick;

// Space is a "hut". The ball comes on the count from the huddle.
function doSnap() {
  const s = app.state;
  if (s.phase !== "presnap") return;
  const f = app.flow;
  if (app.huddle) return skipAhead();
  if (f && f.stage === "call") {
    // Snapping over the call (no-huddle, or a replay at the line).
    stopVoice();
    f.stage = "line";
    f.lineReplay = false;
    radio.hidden = true;
  }
  if (!s.silent) {
    const text = s.huts === 0 && s.snapCount === 1 ? s.rng.pick(["Set, hut!", "Green nineteen, set hut!", "Blue eighty, hut!"]) : "Hut!";
    events.emit(EV.HUT, { text, n: s.huts + 1, playClock: s.playClock, phase: "presnap" });
  }
  command(s, { type: "hut" });
  if (s.phase === "live" && (!s.qbEyes || !s.qbEyes.id)) command(s, { type: "look", id: s.reads[0] && s.reads[0].id });
  refreshAll();
}

// Keys and buttons turn the QB's head first and release once his eyes get
// there, the way a progression works.
// One press per throw. The QB turns his head to the man and lets it go once
// his eyes get there; the ball type comes from the route.
function throwTo(id) {
  const s = app.state;
  if (!s || s.phase !== "live" || s.ball.state !== "held" || s.noPass) return;
  const r = s.byId[id];
  if (r && command(s, { type: "throw", id, throwType: autoThrowType(s, r) })) refreshAll();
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
  lowerThird.hidden = true;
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
  if (!s || app.paused || ev.pointerType !== "mouse") return;
  const over = playerAt(ev, (p) => (s.phase === "presnap" ? p.side === "O" && p.pos !== "OL" && p.pos !== "QB" : p.side === "O" && p.readNum));
  app.hoverId = over ? over.id : null;
});

// One click or tap: on a receiver after the snap, throw to him; on a receiver
// at the line, his hot-route menu.
canvas.addEventListener("pointerdown", (ev) => {
  const s = app.state;
  if (!s || app.paused) return;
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
    // His code for it (what he'll say), then what it means to him.
    items.push(h("button", { type: "button", onclick: () => pickAudible(i) }, kbd(String(i + 1)), h("b", { text: codeFor(s.book && s.book.id, k) || c.name }), ` ${c.name}`, h("small", { text: `beats ${c.beats.split(" and ")[0]}` })));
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

window.addEventListener("keydown", (ev) => {
  if (ev.target && (ev.target.tagName === "INPUT" || ev.target.tagName === "SELECT")) return;
  const code = ev.code;
  if (!overlay.hidden) {
    if (code === "Escape" && app.game) closeOverlay();
    return;
  }
  const s = app.state;
  if (!s) return;
  if (code === "Space") ev.preventDefault();
  if (code === "KeyV") return toggleView();
  if (code === "Slash" || ev.key === "?") return showHelp();
  if (code === "Escape") return app.menu ? closeMenu() : showMenu();
  if (ev.repeat) return;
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
    if (code === "KeyR") return startReplay();
    const g = app.game;
    if (code === "Space") return g.over ? showSummary() : nextSnap();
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
        h("li", {}, h("b", { text: "3. Throw" }), "Your eyes work the reads on their own. Press a number, or click or tap a receiver, on time.")
      ),
      h(
        "div",
        { class: "cta" },
        h("button", { class: "btn primary", type: "button", onclick: () => ((prefs.seenIntro = true), (prefs.coach = true), savePrefs(), showPlaybookPick(() => newGame())) }, "Pick a playbook and play"),
        h("button", { class: "btn", type: "button", onclick: () => ((prefs.seenIntro = true), savePrefs(), showMenu()) }, "Settings")
      ),
    )
  );
}

function showMenu() {
  const today = prefs.daily && prefs.daily[dateKey];
  buildDaily(dateKey);
  const choice = (title, blurb, fn, featured) => h("button", { class: `choice${featured ? " featured" : ""}`, type: "button", onclick: fn }, h("strong", { text: title }), h("small", { text: blurb }));
  const dailyBlurb = () => (today ? `Played: ${today.score} pts, rating ${today.rating.toFixed(1)}. Replays don't count.` : `Five ${PLAYBOOKS[currentBook()].displayName} snaps, same for everyone today, graded out of 200 each.`);
  const dailyChoice = choice(`Play today's five · No. ${dailyNumber(dateKey)}`, dailyBlurb(), () => newGame(), true);
  const pastSel = h(
    "select",
    { "aria-label": "Past dailies", onchange: (e) => e.target.value && newGame({ dateKey: e.target.value }) },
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
  const bookTeam = TEAMS[PLAYBOOK_TEAMS[currentBook()]];
  const teamSel = h(
    "select",
    { "aria-label": "Team colors", onchange: (e) => ((prefs.team = e.target.value || undefined), savePrefs(), app.game && (app.theme = themeFor(app.game))) },
    h("option", { value: "", text: `Colors: playbook's team (${bookTeam.label})`, selected: !TEAMS[prefs.team] }),
    TEAM_KEYS.map((k) => h("option", { value: k, text: `Colors: ${TEAMS[k].label}`, selected: prefs.team === k }))
  );
  const kickSel = h(
    "select",
    { "aria-label": "Kickoff", onchange: (e) => ((prefs.kickoff = e.target.value || undefined), savePrefs(), app.game && (app.theme = themeFor(app.game))) },
    h("option", { value: "", text: "Kickoff: any time", selected: !KICKOFFS[prefs.kickoff] }),
    Object.entries(KICKOFFS).map(([k, t]) => h("option", { value: k, text: `Kickoff: ${t}`, selected: prefs.kickoff === k }))
  );
  const visionSel = h(
    "select",
    { "aria-label": "QB vision", onchange: (e) => ((prefs.vision = e.target.value === "on"), savePrefs()) },
    [["on", "Vision: the QB's eyes"], ["off", "Vision: whole field"]].map(([v, t]) => h("option", { value: v, text: t, selected: (prefs.vision === false ? "off" : "on") === v }))
  );
  const termSel = h(
    "select",
    { "aria-label": "Play-call language", onchange: (e) => ((prefs.terminology = e.target.value), savePrefs()) },
    [h("option", { value: "book", text: "Calls: the playbook's own", selected: (prefs.terminology || "book") === "book" }), ...Object.entries(TERMINOLOGIES).map(([v, t]) => h("option", { value: v, text: `Calls: ${t.name}`, selected: prefs.terminology === v }))]
  );
  openOverlay(
    h(
      "div",
      { class: "modal" },
      h("h1", { text: BRAND.wordmark }),
      h("p", { class: "lede", text: "Today's five snaps, the same for everyone: pick your playbook, then play." }),
      h("h2", { text: "Playbook" }),
      playbookCards(() => {
        buildDaily(dateKey);
        dailyChoice.querySelector("small").textContent = dailyBlurb();
      }),
      h("div", { class: "choices" }, dailyChoice),
      h("details", { class: "fold" }, h("summary", { text: "Replay a past daily" }), h("div", { class: "row" }, pastSel)),
      h(
        "details",
        { class: "fold" },
        h("summary", { text: "Settings: huddle style, play-call language, team colors" }),
        h("div", { class: "row" }, huddleSel, termSel, visionSel, teamSel, kickSel),
        h("p", { class: "sub", text: "Recall makes you relay the call word by word; mistakes bust an assignment. Calls can be West Coast sentences, Coryell route numbers or Air Raid one-word concepts." })
      ),
      app.game ? h("div", { class: "cta" }, btn("Back to the game", ["Esc"], () => closeOverlay(), "ghost")) : null
    )
  );
}

function showHelp() {
  openOverlay(
    h(
      "div",
      { class: "modal" },
      h("h1", { text: "How to play" }),
      h("p", { class: "lede", text: "The mental side of the position: hear the call, read the defense, and get the ball to the right man on time." }),
      h("h2", { text: "Before the snap" }),
      h("ul", {}, [
        "The coordinator's call comes in over the radio while the 40-second clock runs. You reach the line with about 20 left.",
        "The call runs itself: the formation lines up, and any shift or motion in the call happens before the snap.",
        "Read the defense from how it lines up: how many safeties are deep, how the corners play your receivers, who walks up.",
        "Snap with Space (or tap Snap). On two, the ball comes on the second hut. Zero on the play clock is delay of game.",
        "Optional: kill to the second play, audible, hot routes (click a receiver), hard count, max protect.",
      ].map((t) => h("li", { text: t }))),
      h("h2", { text: "After the snap" }),
      h("ul", {}, [
        "Your QB drops and sets on his own, and his eyes work the progression on their own: read 1 through the drop, then 2, 3 and the checkdown on the beats.",
        "Throw with one press: a number key, or a click or tap on the receiver. Throwing away from his eyes costs the time it takes to turn his head.",
        "Zone defenders drift where his eyes go. Hold the ball too long and the pocket closes.",
        "T throws it away out of bounds. On a zone read, keep it (Space) or give it (G); on an RPO, throw or let it ride.",
      ].map((t) => h("li", { text: t }))),
      h("h2", { text: "Scoring" }),
      h("p", { text: "Each snap is out of 200: outcome, decision, timing and placement, plus pre-snap bonuses. A pick is −40. After every snap, the grade card shows the perfect throw and the odds for every receiver, found by simulating each one." }),
      h("h2", { text: "Keys" }),
      keysTable(),
      h("div", { class: "cta" }, btn(app.game ? "Back to the game" : "Play today's five", null, () => (app.game ? closeOverlay() : showMenu()), "primary"))
    )
  );
}

function showSummary() {
  const g = app.game;
  const s = g.stats;
  const rating = passerRating(s);
  const headline = `${s.score} points`;
  const marks = g.snaps.map((x) => ({ dime: "\u{1F7E2}", ok: "\u{1F535}", meh: "\u{1F7E1}", bad: "\u{1F534}" })[mark(x.grade.total)]).join("");
  const bookName = PLAYBOOKS[g.options.playbook] ? ` · ${PLAYBOOKS[g.options.playbook].displayName}` : "";
  const comp = tendencies.report(g);
  const share = `${BRAND.name} No. ${dailyNumber(g.options.dateKey || dateKey)}${bookName}\n${marks}\n${s.score} pts · ${rating.toFixed(1)} rating${comp.share ? `\n${comp.share}` : ""}`;
  const list = h("ol", { class: "notes" }, g.snaps.map((x) => h("li", {}, h("b", { text: `${x.grade.total}` }), ` ${x.grade.label || x.result.kind} · ${x.concept} vs ${x.coverage}`)));
  openOverlay(
    h(
      "div",
      { class: "modal summary" },
      h("h1", { text: headline }),
      h("p", { class: "lede", text: `${s.comp}/${s.att} for ${Math.round(s.yds)} yards, ${s.td} TD, ${s.ints} INT. Passer rating ${rating.toFixed(1)}.` }),
      h("p", { class: "marks", text: marks }),
      list,
      comparisonSection(comp),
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

// ---------------------------------------------------------------- loop

// The camera frames the action (the huddle, the formation, the routes, the
// ball); figures draw beyond true size so they read at a glance.
function figScale() {
  return app.cam.mode === "all22" ? 1 : app.W < 600 ? 1.6 : 1.25;
}

// In the huddle the shot keeps every player above the caption card (the
// coach's call, then the QB's relay).
function camGoal(state, huddle = false) {
  const cardTop = huddle && !radio.hidden && app.H ? radio.offsetTop / app.H : 1;
  return cameraGoal(app.cam, state, app.W / app.H, !!app.replay, { huddle, figScale: figScale(), cardTop });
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

// The five playbooks as cards: pick one, and it carries over to every Daily.
function playbookCards(onPick) {
  const wrap = h("div", { class: "pb-cards", role: "radiogroup", "aria-label": "Playbook" });
  const bar = (label, v) => h("div", { class: "pb-bar" }, h("span", { text: label }), h("i", {}, h("b", { style: { width: `${Math.round(v * 100)}%` } })), h("em", { text: `${Math.round(v * 100)}%` }));
  for (const id of PLAYBOOK_ORDER) {
    const b = PLAYBOOKS[id];
    const el = h(
      "button",
      { class: `pb-card${currentBook() === id ? " on" : ""}`, type: "button", role: "radio", "aria-checked": String(currentBook() === id), title: b.mechanics.map(mechanicBlurb).join(" "), vars: { "--pb1": b.colors.primary, "--pb2": b.colors.secondary } },
      h("strong", { text: b.displayName }),
      h("small", { text: b.identity }),
      bar("Under center", b.tendencies.underCenter),
      bar("Play-action", b.tendencies.playAction),
      bar("Motion", b.tendencies.motion),
      h("div", { class: "pb-meta" }, h("span", { class: "pb-tag", text: b.qbStyle }), h("span", { class: "pb-pips", "aria-label": `Complexity ${b.difficulty} of 3`, text: "●".repeat(b.difficulty) + "○".repeat(3 - b.difficulty) }))
    );
    el.addEventListener("click", () => {
      prefs.playbook = id;
      savePrefs();
      wrap.querySelectorAll(".pb-card").forEach((c) => {
        c.classList.toggle("on", c === el);
        c.setAttribute("aria-checked", String(c === el));
      });
      if (onPick) onPick(id);
    });
    wrap.append(el);
  }
  return wrap;
}

// First run: pick a book, then straight into today's five.
function showPlaybookPick(then) {
  openOverlay(
    h(
      "div",
      { class: "modal" },
      h("h1", { text: "Pick your playbook" }),
      h("p", { class: "lede", text: "Each one plays differently: its own calls, formations, play-action and signature tricks. You can switch anytime from the menu." }),
      playbookCards(),
      h("div", { class: "cta" }, h("button", { class: "btn primary", type: "button", onclick: () => then() }, "Play today's five"))
    )
  );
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
let acc = 0;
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
  const dtReal = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!document.hidden) adaptQuality(dtReal * 1000, now);
  const t0 = app.perfLog ? performance.now() : 0;
  const s = app.state || app.preview;
  if (s && s === app.state && !app.paused) {
    if (app.replay) {
      replayStep(dtReal);
    } else if (s.phase === "dead" && !app.recorded) {
      finishSnap();
    } else if (s.phase !== "dead") {
      const presnapAtStart = s.phase === "presnap";
      const pc0 = s.playClock;
      if (presnapAtStart && app.flow) onFlow(advanceFlow(app.flow, s, dtReal));
      acc += dtReal;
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
      if (s.phase === "live" && app.mem) rememberAll(app.mem, s, now / 1000);
      if (s === app.state && app.lastPhase && s.phase !== "presnap") events.emit(EV.PHASE, { from: app.lastPhase, to: s.phase, phase: s.phase });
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
    const huddleK = s === app.state && app.flow && s.phase === "presnap" ? lineProgress(app.flow) : 1;
    easeCamera(app.cam, camGoal(camState, huddleK < 1), dtReal);
    const aids = app.aids || KNOBS.readAids;
    const presnap = s.phase === "presnap";
    const view = {
      aids,
      routes: presnap && s === app.state ? routesForView(s) : null,
      hud: app.hud || [],
      routeNames: presnap && app.routeCache ? app.routeCache.names : null,
      hoverId: app.hoverId,
      // No defensive markers before the snap: the defense reads from how it
      // lines up. Live, the RPO or option conflict defender stays ringed.
      keyDefender: s === app.state && s.conflictId && s.phase === "live" ? s.conflictId : null,
      huddle: huddleK < 1,
      vision: visionView(s, now / 1000),
      focusId: s !== app.state ? null : presnap ? app.hoverId : s.qbEyes && s.qbEyes.id,
      knownRoutes: s === app.state && !presnap ? knownRoutesFor(s) : null,
      // Defenders' roles only on the film after the play: before it, you
      // read them from where they line up.
      defLabels: s.phase === "dead",
      reveal: s.phase === "dead",
      tele: app.replay ? app.replay.tele : null,
      quality,
      theme: app.theme,
      replay: !!app.replay,
      figScale: figScale(),
    };
    if (app.replay) s.ball.state = s._replayBallAir ? "air" : "carried";
    const saved = huddleK < 1 ? placeHuddle(s, huddleK) : null;
    ctx.save();
    if (app.shake) {
      ctx.translate((Math.random() - 0.5) * app.shake * 10, (Math.random() - 0.5) * app.shake * 7);
      app.shake = app.shake < 0.03 ? 0 : app.shake * Math.exp(-dtReal * 7);
    }
    render(ctx, app.cam, s, view, app.W, app.H, now / 1000);
    ctx.restore();
    if (saved) restorePlayers(saved);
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
if (params.has("debug")) window.qbApp = { app, project, updateBasis, audio, events };
{
  // A field to look at behind the first screen (no answer key needed).
  const previewGame = createGame("daily", KNOBS, { prebuilt: { scenarios: [], weather: null }, playbook: currentBook() });
  const preview = buildScenario(createRng(7), { down: 1, togo: 10, los: 35, ballX: CENTER_X }, KNOBS, { book: currentBook() });
  app.preview = startSnap(previewGame, preview);
  app.theme = themeFor(previewGame);
  easeCamera(app.cam, cameraGoal(app.cam, app.preview, app.W / app.H), 0, true);
  // Warm today's daily in the worker while the first screen is up.
  buildDaily(dateKey);
  if (!prefs.seenIntro) showIntro();
  else showMenu();
}
requestAnimationFrame(frame);

export { app, leadPoint };
