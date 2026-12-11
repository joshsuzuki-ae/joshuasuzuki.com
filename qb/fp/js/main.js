// QB1 from the quarterback's eyes: a prototype. The same Daily, call flow,
// simulation, grading and sound as the main game (../../js), drawn in 3D from
// inside the helmet. This file is the game flow and the HUD; it mirrors
// ../../js/main.js and uses the same modules, and changes none of them.
import { DT, command, step, autoThrowType } from "../../js/sim/engine.js";
import { KNOBS } from "../../js/sim/knobs.js";
import { createGame, nextScenario, replayScenario, startSnap, buildScenario, recordSnap, snapSetup, todayKey, dailyNumber, lateClose } from "../../js/sim/game.js";
import { createRng } from "../../js/sim/rng.js";
import { CENTER_X } from "../../js/sim/field.js";
import { CONCEPTS } from "../../js/sim/offense.js";
import { buildRoutePath } from "../../js/sim/routes.js";
import { passerRating } from "../../js/sim/grading.js";
import { PLAYBOOKS, PLAYBOOK_ORDER, DEFAULT_PLAYBOOK } from "../../js/sim/playbooks.js";
import { resolveTheme } from "../../js/render/teams.js";
import { scoreBugTeams, quarterText } from "../../js/ui/broadcast.js";
import { h, kbd, clear } from "../../js/ui/dom.js";
import { createOracle } from "../../js/app/oracle-client.js";
import { createAudio } from "../../js/ui/audio.js";
import { createGameEvents, EV } from "../../js/app/game-events.js";
import { wireSound } from "../../js/app/sound-wiring.js";
import { clockPlanFor, callTokens, callScript, scaleScript, scaleRelay, createFlow, advanceFlow, skipCall, replayCall, lineProgress, wordsSaid, relaySaid } from "../../js/app/call-flow.js";
import { BRAND } from "../../js/brand.js";
import { createRenderer, probeGraphics } from "./renderer.js";
import { situationLine, weatherLabel, huddleCards, resultCard, readColor } from "./cards.js";
import { createView, updateView, aimedReceiver, checkdownBack, eligible, huddleSpot, LOOK_LIMIT } from "./view.js";
import { whoFalls } from "./figures.js";
import { createMeter, createGovernor, SCALES, DETAIL_UNTIL } from "./perf.js";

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
const rhythm = $("[data-rhythm]");
const rhythmTrack = $("[data-rhythm-track]");
const rhythmNow = $("[data-rhythm-now]");
const dots = $("[data-dots]");
const perfEl = $("[data-perf]");
const camBtn = $("[data-cam]");

document.title = `${BRAND.name}: first person (prototype)`;
$("[data-brand-name]").textContent = BRAND.wordmark;
$("[data-brand-mark]").textContent = BRAND.mark;
$("[data-brand-link]").setAttribute("aria-label", `${BRAND.name}: back to the main game`);

// This prototype keeps its own settings and scores, and only reads the main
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

const audio = createAudio();
const events = createGameEvents();
wireSound(events, audio);
const oracle = createOracle();
const dateKey = params.get("date") || todayKey();
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

// Timers run on the game's clock, so a frame-by-frame capture (see the
// debug hook at the bottom) keeps barks and banners on screen as long as a
// real session does.
const clock = { now: performance.now(), manual: false, timers: [] };
function later(fn, ms) {
  const t = { at: clock.now + ms, fn };
  if (clock.manual) clock.timers.push(t);
  else t.id = setTimeout(fn, ms);
  return t;
}
function cancel(t) {
  if (!t) return;
  clearTimeout(t.id);
  t.fn = null;
}
function runTimers() {
  if (!clock.timers.length) return;
  const due = clock.timers.filter((t) => t.at <= clock.now);
  clock.timers = clock.timers.filter((t) => t.at > clock.now);
  for (const t of due) if (t.fn) t.fn();
}

const app = {
  game: null,
  state: null,
  scenario: null,
  plan: null,
  flow: null,
  huddle: false,
  paused: true,
  lastEntry: null,
  recorded: false,
  eventsSeen: 0,
  beatIdx: 0,
  preStage: null,
  lastPhase: null,
  theme: null,
  voice: null,
  deadAt: null,
  fallers: null,
  cheer: 0,
  look: { yaw: 0, pitch: 0 },
  held: { left: false, right: false, up: false, down: false },
  mouse: { nx: 0, ny: 0 },
  aimId: null,
  frames: [],
  replay: null,
  routeNames: null,
};

const scheme = () => ((params.get("scheme") || prefs.scheme) === "mouse" ? "mouse" : "keys");
const currentBook = () => {
  const b = params.get("book") || prefs.playbook || shared.playbook;
  return PLAYBOOKS[b] ? b : DEFAULT_PLAYBOOK;
};

// ---------------------------------------------------------------- graphics

const gfx = probeGraphics();
const QUALITY_LEVEL = { high: 0, medium: 2, low: 4 };
const quality = () => params.get("quality") || prefs.quality || "auto";
const fixedScale = Number(params.get("scale")) || 0;
const wantAA = params.has("aa") ? params.get("aa") !== "0" : !gfx.software && quality() !== "low";
const renderer = gfx.webgl2 ? createRenderer(canvas, { antialias: wantAA, timing: params.has("perf") || (params.has("bench") && params.get("timer") !== "0") }) : null;
const view = createView();
const meter = createMeter();
const governor = createGovernor({ start: quality() === "auto" ? (gfx.software ? 4 : 0) : QUALITY_LEVEL[quality()] ?? 0, enabled: quality() === "auto" && !fixedScale });

function applyScale() {
  if (!renderer) return;
  const r = stage.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.resize(r.width, r.height, fixedScale || dpr * SCALES[governor.level]);
}
window.addEventListener("resize", applyScale);

function setQuality(q) {
  prefs.quality = q;
  savePrefs();
  governor.enabled = q === "auto" && !fixedScale;
  governor.level = q === "auto" ? Math.min(governor.level, SCALES.length - 1) : QUALITY_LEVEL[q];
  applyScale();
}

// ---------------------------------------------------------------- game flow

const dailyCache = new Map();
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

function themeFor(game) {
  return resolveTheme({ team: shared.team, playbook: currentBook(), seedKey: game.seedKey, kickoff: params.get("kickoff") || shared.kickoff, weather: game.weather, road: !!game.road });
}

async function newGame() {
  const options = { dateKey, asyncAnalyze: true, terminology: shared.terminology || "book", playbook: currentBook() };
  let prebuilt = dailyCache.get(`${options.dateKey}:${options.playbook}`);
  if (!prebuilt) {
    openOverlay(h("div", { class: "modal" }, h("div", { class: "loading" }, h("span", { class: "spinner" }), "Building today's five…")));
    prebuilt = await buildDaily(options.dateKey);
  }
  options.prebuilt = prebuilt;
  app.game = createGame("daily", KNOBS, options);
  app.theme = themeFor(app.game);
  if (renderer) renderer.setTheme(app.theme);
  closeOverlay();
  buildDots();
  nextSnap();
}

function nextSnap() {
  const game = app.game;
  if (game.over) return showSummary();
  app.scenario = nextScenario(game);
  app.state = startSnap(game, app.scenario);
  app.plan = clockPlanFor();
  app.state.playClock = app.plan.start;
  app.state.huddleFrozen = false;
  app.state.headsetCut = false;
  if (!app.scenario.analysis) {
    // Off-thread: the answer key is ready long before the play is over.
    const sc = app.scenario;
    sc.analysisPromise = oracle.analyze(snapSetup(game, sc)).then((a) => {
      sc.analysis = a;
      if (app.scenario === sc) app.state.analysis = a;
      return a;
    });
  }
  app.huddle = app.plan.huddle;
  app.frames = [];
  app.replay = null;
  app.eventsSeen = 0;
  app.paused = false;
  app.lastEntry = null;
  app.recorded = false;
  app.beatIdx = 0;
  app.preStage = null;
  app.deadAt = null;
  app.fallers = null;
  app.aimId = null;
  app.routeNames = null;
  app.look.yaw = 0;
  app.look.pitch = 0;
  view.mode = "helmet";
  view.snapped = true;
  syncCamButton();
  hudCenter.hidden = true;
  lowerThird.hidden = true;
  const noise = game.knobs.crowdNoise ?? 0;
  events.emit(EV.DOWN_START, { down: app.scenario.down, togo: app.scenario.togo, los: app.scenario.los, lateClose: lateClose(app.scenario), offenseHome: !game.road, noise, phase: "presnap" });
  startCall(false);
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
  // A delay of game replays the down five yards back.
  if (app.state.result.kind === "delay") return replayDown();
  const entry = recordSnap(app.game, app.scenario, app.state);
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
  app.cheer = res.td ? 1 : rk === "complete" && entry.result.yards > 15 ? 0.6 : 0.1;
  const big = res.td ? "Touchdown" : g.label === "Dime" ? "Dime" : g.label === "Pick" ? "Picked" : g.label === "Sack" || g.label === "Strip sack" ? g.label : entry.firstDown ? "First down" : null;
  if (big) showBanner(big, g.label === "Pick" || /Sack/.test(g.label) ? "bad" : "good");
  if (rk === "sack" && !reduceMotion.matches) view.shake = 1;
  showLowerThird(entry);
  saveDaily();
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
  later(() => nextSnap(), 1200);
}

const mark = (total) => (total >= 150 ? "dime" : total >= 90 ? "ok" : total >= 30 ? "meh" : "bad");

function saveDaily() {
  const g = app.game;
  prefs.daily = prefs.daily || {};
  prefs.daily[g.options.dateKey] = { score: g.stats.score, rating: passerRating(g.stats), marks: g.snaps.map((s) => mark(s.grade.total)), done: g.over };
  savePrefs();
}

function buildDots() {
  clear(dots);
  const g = app.game;
  if (!g) return;
  for (let i = 0; i < g.total; i++) {
    const s = g.snaps[i];
    dots.append(h("span", { class: s ? `g-${mark(s.grade.total)}` : i === g.index ? "current" : "" }));
  }
  $("[data-rating]").hidden = !g.snaps.length;
  $("[data-rating-val]").textContent = passerRating(g.stats).toFixed(1);
}

// ---------------------------------------------------------------- the call

function startCall(replay) {
  const s = app.state;
  stopVoice();
  if (!replay) {
    const tokens = callTokens(s.call, { headsetCut: s.headsetCut });
    app.flow = createFlow(app.plan, callScript(tokens), { recall: false, count: s.silent ? "silent" : s.snapCount });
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
  buildCaption(flow.relay.lines, "QB · huddle", true);
}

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
  cancel(app.radioTimer);
  const speaking = () => flow.stage === "call" || flow.stage === "relay";
  app.radioTimer = later(() => app.flow === flow && !speaking() && (radio.hidden = true), flow.stage === "line" || flow.stage === "break" ? 900 : 0);
}

// The caption: the coordinator's call on the radio, then the QB's relay in
// the huddle, word by word as it's spoken.
function buildCaption(lines, who, relay) {
  cancel(app.radioTimer);
  clear(radioText).append(...lines.map((l) => h("span", { class: `rw rw-${l.kind}`, text: l.text })));
  radioMeta.textContent = who;
  radio.classList.remove("cut");
  radio.classList.toggle("relay", relay);
  radio.hidden = false;
  app.radioSaid = -1;
}

function buildRadio() {
  const flow = app.flow;
  buildCaption(flow.script.lines, flow.lineReplay ? "Replay" : flow.replaying ? "Replay · clock held" : "Coordinator", false);
}

function tickRadio() {
  const flow = app.flow;
  if (!flow || radio.hidden) return;
  const relay = radio.classList.contains("relay");
  const said = relay ? relaySaid(flow) : wordsSaid(flow);
  if (said === app.radioSaid) return;
  app.radioSaid = said;
  const kids = radioText.children;
  for (let i = 0; i < kids.length; i++) kids[i].classList.toggle("said", i < said);
  if (flow.cut && !relay && !radio.classList.contains("cut")) {
    radio.classList.add("cut");
    radioText.append(h("span", { class: "rw rw-cut", text: "radio off at 15" }));
  }
}

function skipAhead() {
  const f = app.flow;
  if (f && (f.stage === "call" || f.stage === "relay")) onFlow(skipCall(f, app.state));
}

function replayTheCall() {
  const s = app.state;
  if (!s || s.phase !== "presnap" || !app.flow) return;
  startCall(true);
}

// ---------------------------------------------------------------- actions

function act(cmd) {
  const s = app.state;
  if (!s || app.paused) return false;
  if (s.phase === "presnap" && app.huddle) return false;
  const ok = command(s, cmd);
  if (ok) {
    if (s.phase === "presnap") app.routeNames = null;
    refreshAll();
  }
  return ok;
}

// Each press is a "hut". The ball comes on the count from the huddle.
function doSnap() {
  const s = app.state;
  if (!s || s.phase !== "presnap" || app.paused) return;
  const f = app.flow;
  if (app.huddle) return skipAhead();
  if (f && f.stage === "call") {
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

// One press per throw. With automatic eyes the QB turns his head to the man
// first; with mouse look his eyes are already there.
function throwTo(id) {
  const s = app.state;
  if (!s || app.paused || s.phase !== "live" || s.ball.state !== "held" || s.noPass) return false;
  const r = s.byId[id];
  if (!r) return false;
  // Every throw goes through the sim's queue, mouse look included, so a
  // press before he can release is held, not dropped.
  s.auto = !!s.setup.auto;
  const ok = command(s, { type: "throw", id, throwType: autoThrowType(s, r) });
  if (ok) refreshAll();
  return ok;
}

const canPass = (s) => s.phase === "live" && s.ball.state === "held" && !s.noPass && !s.qbRunner;

// The one throw button: the man his eyes are on.
function throwToEyes() {
  const s = app.state;
  if (!s || !canPass(s)) return;
  const id = scheme() === "mouse" ? app.aimId : s.qbEyes && s.qbEyes.id;
  if (id && eligible(s, s.byId[id])) throwTo(id);
  else if (scheme() === "mouse") showBark("Nobody there. Put your eyes on a receiver.");
}

// The main press (Space, a click on the field, the big button): whatever
// this moment asks for.
function primary() {
  const s = app.state;
  if (!s || app.paused) return;
  if (s.phase === "presnap") return doSnap();
  if (s.phase === "live") {
    if (s.drop.option && !s.qbPulled) return act({ type: "keep" });
    return throwToEyes();
  }
  if (s.phase === "dead" && app.lastEntry) return app.game.over ? showSummary() : nextSnap();
}

// Mouse look steers the sim's eyes itself, so the automatic progression
// steps aside while the ball is in his hands.
function steerEyes(s) {
  if (scheme() !== "mouse" || view.mode !== "helmet") {
    if (s.setup.auto) s.auto = true;
    app.aimId = null;
    return;
  }
  if (s.phase !== "live" || s.ball.state !== "held" || s.qbRunner || s.throwQueue) {
    s.auto = !!s.setup.auto;
    app.aimId = null;
    return;
  }
  s.auto = false;
  const yaw = Math.PI / 2 + app.look.yaw;
  const aimed = aimedReceiver(s, yaw, s.qb.x, s.qb.y);
  app.aimId = aimed ? aimed.id : null;
  if (aimed) command(s, { type: "look", id: aimed.id });
  else command(s, { type: "look", x: s.qb.x + Math.cos(yaw) * 16, y: s.qb.y + Math.sin(yaw) * 16 });
}

// ---------------------------------------------------------------- replay

function recordFrame() {
  const s = app.state;
  const players = app.players;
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
  app.players.forEach((p, i) => {
    p.x = f[i * 5];
    p.y = f[i * 5 + 1];
    p.facing = f[i * 5 + 2];
    p.vx = f[i * 5 + 3];
    p.vy = f[i * 5 + 4];
  });
  const o = app.players.length * 5;
  s.ball.x = f[o];
  s.ball.y = f[o + 1];
  s.ball.z = f[o + 2];
  return f[o + 3] === 1;
}

// Watch it again, a little slower. The film camera is one key away (V).
function startReplay() {
  const s = app.state;
  if (!s || s.phase !== "dead" || !app.frames.length || !app.lastEntry) return;
  app.replay = { i: 0, speed: 0.6, final: app.frames[app.frames.length - 1], air: false };
  lowerThird.hidden = true;
  showBark("Watching it again");
  refreshAll();
}

function replayStep(dtReal) {
  const rp = app.replay;
  rp.i += dtReal * 60 * rp.speed;
  const i = Math.floor(rp.i);
  if (i >= app.frames.length) {
    applyFrame(rp.final);
    app.replay = null;
    refreshAll();
    return;
  }
  rp.air = applyFrame(app.frames[i]);
}

// The state as the picture needs it during a replay: live again, with the
// ball where it was at that moment.
function replayState(s) {
  const rp = app.replay;
  const t = (Math.floor(rp.i) + 1) * DT;
  const ti = s.throwInfo;
  const thrown = ti && t >= ti.t;
  const caught = thrown && !rp.air;
  return { ...s, phase: rp.air ? "air" : caught ? "yac" : "live", t, result: null, carrier: caught ? s.carrier : null, ball: { ...s.ball, state: rp.air ? "air" : caught ? (s.carrier ? "carried" : "dead") : "held" } };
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
}

// Route names for the huddle card (the routes aren't built until the snap).
function routeNames(s) {
  if (app.routeNames) return app.routeNames;
  const names = {};
  for (const p of s.offense) {
    if (p.pos === "OL" || p.pos === "QB") continue;
    names[p.id] = buildRoutePath(p.routeKey || "checkdown", p.x < s.ballX ? -1 : 1, p.x, s.los).name;
  }
  app.routeNames = names;
  return names;
}

// The helper panel shows in the huddle and after the play, never at the line.
function refreshPanel() {
  const s = app.state;
  if (!s) return;
  let cards = null;
  if (s.phase === "dead" && app.lastEntry && !app.replay) cards = [resultCard(s, app.lastEntry)];
  else if (s.phase === "presnap" && app.huddle) cards = huddleCards(s, app.scenario, routeNames(s));
  clear(panel);
  panel.hidden = !cards;
  if (cards) panel.append(...cards);
}

const btn = (label, keys, fn, cls = "") => h("button", { class: `btn ${cls}`, type: "button", onclick: fn }, label, keys ? kbd(...keys) : null);

function refreshActions() {
  const s = app.state;
  if (!s) return;
  const out = [];
  if (s.phase === "presnap" && app.huddle) {
    if (app.flow.stage === "call" || app.flow.stage === "relay") out.push(btn("Skip to the line", ["Space"], () => skipAhead(), "primary"));
  } else if (s.phase === "presnap") {
    out.push(btn(s.silent ? "Snap (silent count)" : s.snapCount === 2 ? (s.huts ? "Hut: snap it" : "Hut (on two)") : "Snap", ["Space"], () => doSnap(), "primary"));
    if (!s.headsetCut && !s.killed) out.push(btn(`Kill: ${CONCEPTS[s.killConcept].name}`, ["K"], () => act({ type: "kill" })));
  } else if (s.phase === "live") {
    if (s.drop.option && !s.qbPulled) out.push(btn("Keep it", ["Space"], () => act({ type: "keep" }), "primary"));
    else if (!s.noPass) out.push(btn("Throw", ["Space"], () => throwToEyes(), "primary"));
    if ((s.drop.rpo || s.drop.option) && !s.qbPulled) out.push(btn("Give", ["G"], () => act({ type: "give" })));
    if (!s.noPass) out.push(btn("Throw it away", ["T"], () => act({ type: "throwAway" })));
  } else if (s.phase === "dead" && app.lastEntry && !app.replay) {
    out.push(btn(app.game.over ? "See your day" : "Next snap", ["Space"], () => primary(), "primary"));
    out.push(btn("Watch it again", ["R"], () => startReplay()));
  }
  clear(actions).append(...out);
}

function refreshStrip() {
  const s = app.state;
  if (!s) return;
  const mouse = scheme() === "mouse";
  let text = "";
  const items = [];
  const k = (keys, label) => items.push(h("span", {}, kbd(...keys), label));
  if (s.phase === "presnap" && app.huddle) {
    const stage = app.flow.stage;
    text = stage === "call" ? "The call is coming in." : stage === "relay" ? "You give it to the huddle." : "Ready, break! Heading to the line.";
    if (stage === "call" || stage === "relay") k(mouse ? ["Click"] : ["Space"], "skip to the line");
    if (app.flow.stage !== "break") k(["R"], "hear the call again");
  } else if (s.phase === "presnap") {
    text = "Look over the line: count the safeties, find the pressure, then snap.";
    k(mouse ? ["Mouse"] : ["←", "→"], "turn your head");
    k(mouse ? ["Click"] : ["Space"], s.snapCount === 2 && !s.huts ? "hut" : "snap");
    if (!mouse) k(["R"], "hear the call again");
  } else if (s.phase === "live") {
    if (s.drop.option && !s.qbPulled) {
      text = "Read the ringed end: he crashes, keep it. He sits, give it.";
      k(["Space"], "keep");
      k(["G"], "give");
    } else if (!s.noPass) {
      if (s.drop.rpo && s.t < s.drop.mesh) text = "Read the ringed defender: he steps up, throw it. He drops, let it ride.";
      if (mouse) {
        k(["Mouse"], "eyes");
        k(["Click"], "throw");
        k(["Right-click"], "throw it away");
      } else {
        k(["Space"], "throw where he's looking");
        if (s.reads.length) k(["1", "–", String(s.reads.length)], "throw to a read");
        k(["C"], "check down");
        k(["T"], "throw it away");
      }
    }
  } else if (s.phase === "dead" && app.lastEntry) {
    text = app.replay ? "Watching it again." : app.game.over ? "That's your five." : "";
    if (!app.replay) {
      k(["Space"], app.game.over ? "results" : "next snap");
      k(["R"], "watch it again");
    }
    k(["V"], view.mode === "helmet" ? "film camera" : "helmet camera");
  }
  strip.textContent = text;
  clear(keyline).append(...items);
}

function refreshHud() {
  const s = app.state;
  if (!s) return;
  const sit = situationLine({ ...app.scenario, down: s.down, togo: s.togo, los: s.los });
  const parts = [...scoreBugTeams(app.theme, app.scenario, app.game)];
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
  const aiming = scheme() === "mouse" && view.mode === "helmet" && s.phase !== "dead" && !app.huddle;
  reticle.hidden = !aiming;
  stage.classList.toggle("aim", aiming);
}

const SHOWN = new Set(["bark", "shift", "kill", "audible", "dummy", "hardCount", "mike", "reveal", "motion", "scramble", "escape", "miss"]);
const ENGINE_EVENTS = { kill: EV.KILL, audible: EV.AUDIBLE, dummy: EV.DUMMY, hardCount: EV.HARD_COUNT, mike: EV.MIKE, reveal: EV.REVEAL, motion: EV.MOTION, shift: EV.SHIFT, snap: EV.SNAP, throw: EV.THROW, hitch: EV.HITCH, scramble: EV.SCRAMBLE, miss: EV.TACKLE_MISS, escape: EV.TACKLE_MISS };

// The parts of the HUD that change during a play, a few times a second.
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

  // The man his eyes are on.
  const live = canPass(s) && !app.replay;
  const focusId = live ? (scheme() === "mouse" ? app.aimId : s.qbEyes && s.qbEyes.id) : null;
  if (focusId !== app.focusShown) {
    app.focusShown = focusId;
    const p = focusId ? s.byId[focusId] : null;
    focusChip.hidden = !p;
    if (p) {
      clear(focusChip).append(
        h("span", { class: "n", vars: { "--c": p.readNum ? readColor(p.readNum) : "#6b7890" }, text: p.readNum ? String(p.readNum) : "C" }),
        h("span", { text: `${p.label} · ${p.route ? p.route.name : ""}` }),
        h("small", { text: scheme() === "mouse" ? "click throws" : "Space throws" })
      );
    }
    reticle.classList.toggle("on", !!p && scheme() === "mouse");
  }

  // The rhythm bar: plant, then each hitch.
  if ((s.phase === "live" || (s.phase === "air" && s.beats)) && !app.replay) {
    rhythm.hidden = false;
    if (rhythm.dataset.built !== String(s.setup.seed)) {
      clear(rhythmTrack);
      const span = s.lastBeat + 1.3;
      const w = KNOBS.rhythmWidth;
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

  // The engine's play log: barks on screen, and game events for the sound.
  while (app.eventsSeen < s.events.length) {
    const ev = s.events[app.eventsSeen++];
    if (SHOWN.has(ev.kind)) showBark(ev.text);
    const name = ev.kind === "throw" && /away/.test(ev.text) ? EV.THROWAWAY : ENGINE_EVENTS[ev.kind];
    if (name) events.emit(name, { text: ev.text, phase: ev.phase, concept: CONCEPTS[s.concept].name, throwType: ev.kind === "throw" && s.throwInfo ? s.throwInfo.type : undefined });
  }
  tickRadio();
}

let barkTimer = null;
function showBark(text) {
  bark.textContent = text;
  bark.hidden = false;
  cancel(barkTimer);
  barkTimer = later(() => (bark.hidden = true), 1500);
}

function showBanner(text, tone) {
  clear(hudCenter).append(h("div", { class: `big ${tone || ""}`, text }));
  hudCenter.hidden = false;
  cancel(app.bannerTimer);
  app.bannerTimer = later(() => (hudCenter.hidden = true), 1400);
}

function showLowerThird(entry) {
  const r = entry.result;
  const s = app.state;
  const tgt = s.throwInfo && s.throwInfo.targetId ? s.byId[s.throwInfo.targetId] : null;
  const what = s.result.td ? "Touchdown" : { complete: "Complete", incomplete: "Incomplete", int: "Intercepted", sack: "Sacked", scramble: "Scramble", run: "Run" }[r.kind] || r.kind;
  const yards = r.kind === "incomplete" || r.kind === "int" ? "" : `${r.yards >= 0 ? "+" : ""}${Math.round(r.yards)}`;
  const g = entry.grade;
  clear(lowerThird).append(
    h("span", { class: `lt-grade g-${mark(g.total)}`, text: String(g.total) }),
    h("span", { class: "lt-main" }, h("b", { text: what }), tgt && r.kind !== "sack" ? ` · ${tgt.label}` : "", yards ? h("span", { class: "lt-yds", text: ` ${yards}` }) : ""),
    entry.firstDown && !s.result.td ? h("span", { class: "lt-tag", text: "1st down" }) : g.label ? h("span", { class: "lt-tag soft", text: g.label }) : null
  );
  lowerThird.hidden = false;
  lowerThird.classList.remove("enter");
  void lowerThird.offsetWidth;
  lowerThird.classList.add("enter");
}

// ---------------------------------------------------------------- input

function toggleCam() {
  view.mode = view.mode === "helmet" ? "sky" : "helmet";
  syncCamButton();
  refreshAll();
}
function syncCamButton() {
  camBtn.textContent = view.mode === "helmet" ? "Film cam" : "Helmet cam";
}
camBtn.addEventListener("click", toggleCam);

const ARROWS = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

window.addEventListener("keydown", (ev) => {
  if (ev.target && (ev.target.tagName === "INPUT" || ev.target.tagName === "SELECT")) return;
  const code = ev.code;
  if (code === "Backquote") return togglePerf();
  if (!overlay.hidden) {
    if (code === "Escape" && app.game) closeOverlay();
    else if ((code === "Space" || code === "Enter") && overlay.dataset.go && !ev.repeat) {
      ev.preventDefault();
      overlayGo();
    }
    return;
  }
  const s = app.state;
  if (!s) return;
  if (code === "Space" || ARROWS[code]) ev.preventDefault();
  if (ARROWS[code]) {
    app.held[ARROWS[code]] = true;
    return;
  }
  if (code === "Escape") return showMenu();
  if (ev.repeat) return;
  if (code === "KeyV") return toggleCam();
  if (code === "Space") return primary();
  if (s.phase === "presnap") {
    if (code === "KeyR") return replayTheCall();
    if (app.huddle) return;
    if (code === "KeyK" && !s.headsetCut) act({ type: "kill" });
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
      if (back) throwTo(back.id);
    } else if (code === "KeyT") act({ type: "throwAway" });
    else if (code === "KeyG") act({ type: "give" });
    return;
  }
  if (s.phase === "dead" && code === "KeyR") startReplay();
});

window.addEventListener("keyup", (ev) => {
  if (ARROWS[ev.code]) app.held[ARROWS[ev.code]] = false;
});
window.addEventListener("blur", () => {
  for (const k of Object.keys(app.held)) app.held[k] = false;
});

canvas.addEventListener("pointermove", (ev) => {
  if (ev.pointerType !== "mouse") return;
  const r = canvas.getBoundingClientRect();
  app.mouse.nx = ((ev.clientX - r.left) / r.width) * 2 - 1;
  app.mouse.ny = ((ev.clientY - r.top) / r.height) * 2 - 1;
});

// Mouse look: a click on the field is the main press; right-click throws
// it away.
canvas.addEventListener("pointerdown", (ev) => {
  const s = app.state;
  if (!s || app.paused || scheme() !== "mouse" || s.phase === "dead") return;
  if (ev.button === 2) act({ type: "throwAway" });
  else if (ev.button === 0) primary();
});
canvas.addEventListener("contextmenu", (ev) => ev.preventDefault());

// Where he's looking: the mouse, or the arrow keys before the snap.
function updateLook(dt) {
  const look = app.look;
  if (scheme() === "mouse") {
    look.yaw = -app.mouse.nx * LOOK_LIMIT;
    look.pitch = -app.mouse.ny * 0.3;
    return;
  }
  const hd = app.held;
  look.yaw = Math.max(-LOOK_LIMIT, Math.min(LOOK_LIMIT, look.yaw + ((hd.left ? 1 : 0) - (hd.right ? 1 : 0)) * 1.9 * dt));
  look.pitch = Math.max(-0.3, Math.min(0.3, look.pitch + ((hd.up ? 1 : 0) - (hd.down ? 1 : 0)) * 0.9 * dt));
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
$("[data-menu]").addEventListener("click", () => showMenu());

// ---------------------------------------------------------------- overlays

function closeOverlay() {
  overlay.hidden = true;
  delete overlay.dataset.go;
  clear(overlay);
  if (app.state) app.paused = false;
}

let overlayAction = null;
function overlayGo() {
  if (overlayAction) overlayAction();
}

// `go` is what Space or Enter does while the overlay is up.
function openOverlay(node, go = null) {
  clear(overlay).append(node);
  overlay.hidden = false;
  overlayAction = go;
  if (go) overlay.dataset.go = "1";
  else delete overlay.dataset.go;
  app.paused = true;
}

function select(label, value, options, onChange) {
  return h("label", {}, label, h("select", { onchange: (e) => onChange(e.target.value) }, options.map(([v, t]) => h("option", { value: v, text: t, selected: v === value }))));
}

function showMenu() {
  buildDaily(dateKey);
  const start = () => (app.game && !app.game.over && app.game.options.playbook === currentBook() ? closeOverlay() : newGame());
  const today = prefs.daily && prefs.daily[dateKey];
  openOverlay(
    h(
      "div",
      { class: "modal" },
      h("h1", { text: `${BRAND.wordmark} · first person` }),
      h("p", { class: "lede", text: "A prototype: today's five snaps from inside the quarterback's helmet. Same calls, defenses and grading as the main game." }),
      h(
        "ol",
        { class: "steps" },
        h("li", {}, h("b", { text: "1. Look" }), "At the line, turn your head and read the defense over your linemen."),
        h("li", {}, h("b", { text: "2. Snap" }), "He drops on his own, and his eyes work the progression on their own."),
        h("li", {}, h("b", { text: "3. Throw" }), "One press throws to the man he's looking at.")
      ),
      h(
        "div",
        { class: "fp-opts" },
        select("Controls", scheme(), [["keys", "Keyboard: automatic eyes, Space throws"], ["mouse", "Mouse: you move his eyes, click throws"]], (v) => {
          prefs.scheme = v;
          savePrefs();
          refreshAll();
        }),
        select("Playbook", currentBook(), PLAYBOOK_ORDER.map((id) => [id, PLAYBOOKS[id].displayName]), (v) => {
          prefs.playbook = v;
          savePrefs();
          buildDaily(dateKey);
          if (!app.state) showPreview();
        }),
        select("Picture quality", quality(), [["auto", "Auto: adjusts to hold a smooth frame rate"], ["high", "High"], ["medium", "Medium"], ["low", "Low"]], setQuality),
        select("Helmet", prefs.helmet === false ? "off" : "on", [["on", "Show the facemask"], ["off", "Clear view"]], (v) => {
          prefs.helmet = v === "on";
          savePrefs();
        })
      ),
      h("p", { class: "fp-note", text: today ? `Played in first person today: ${today.score} points. Replays here don't touch your main-game Daily.` : `Daily No. ${dailyNumber(dateKey)}. Scores here don't touch your main-game Daily.` }),
      h(
        "div",
        { class: "cta" },
        h("button", { class: "btn primary", type: "button", onclick: start }, app.game && !app.game.over ? "Back to the game" : "Play today's five", kbd("Space")),
        h("a", { class: "btn", href: "/qb/" }, "Main game")
      ),
      h("p", { class: "fp-note", text: "V switches to a film camera. The ` key shows frame times." })
    ),
    start
  );
}

function showSummary() {
  const g = app.game;
  const s = g.stats;
  const rating = passerRating(s);
  const marks = g.snaps.map((x) => ({ dime: "\u{1F7E2}", ok: "\u{1F535}", meh: "\u{1F7E1}", bad: "\u{1F534}" })[mark(x.grade.total)]).join("");
  const again = () => newGame();
  openOverlay(
    h(
      "div",
      { class: "modal" },
      h("h1", { text: `${s.score} points` }),
      h("p", { class: "lede", text: `${s.comp}/${s.att} for ${Math.round(s.yds)} yards, ${s.td} TD, ${s.ints} INT. Passer rating ${rating.toFixed(1)}.` }),
      h("p", { class: "marks", text: marks }),
      h("ol", { class: "notes" }, g.snaps.map((x) => h("li", {}, h("b", { text: `${x.grade.total}` }), ` ${x.grade.label || x.result.kind} · ${x.concept} vs ${x.coverage}`))),
      h("div", { class: "cta" }, h("button", { class: "btn primary", type: "button", onclick: again }, "Play it again", kbd("Space")), h("button", { class: "btn", type: "button", onclick: () => showMenu() }, "Menu"), h("a", { class: "btn", href: "/qb/" }, "Main game"))
    ),
    again
  );
}

function showUnsupported() {
  openOverlay(
    h(
      "div",
      { class: "modal" },
      h("h1", { text: "This prototype needs WebGL 2" }),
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
  const st = renderer.stats;
  const q = quality();
  return [
    `${m.fps.toFixed(1)} fps   frame ${m.mean.toFixed(1)} ms  (p95 ${m.p95.toFixed(1)}, max ${m.max.toFixed(1)})`,
    `script ${m.cpuMean.toFixed(2)} ms  (p95 ${m.cpuP95.toFixed(2)})${st.gpuMs !== null ? `   gpu ${st.gpuMs.toFixed(2)} ms` : ""}`,
    `${st.width}x${st.height}  scale ${(st.width / (stage.clientWidth || 1)).toFixed(2)}  step ${governor.level + 1}/${SCALES.length} (${q})  aa ${wantAA ? "on" : "off"}`,
    `${st.calls} draw calls  ${(st.tris / 1000).toFixed(1)}k triangles  ${st.instances} instances`,
    gfx.renderer.slice(0, 84),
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
      if ((app.flow.stage === "call" && app.flow.t > 1.2) || app.flow.stage === "relay") skipAhead();
    } else if (s.playClock < 18.5 && bench.wait <= 0) {
      doSnap();
      bench.wait = 0.4;
    }
  } else if (s.phase === "live") {
    if (s.t > s.beats[0] + 0.3 && canPass(s) && !s.throwQueue) {
      if (s.drop.option && !s.qbPulled) act({ type: "give" });
      else if (s.reads[0]) throwTo(s.reads[0].id);
    }
  } else if (s.phase === "dead" && app.lastEntry && app.deadAt !== null && clock.now - app.deadAt > 1500) {
    bench.wait = 0;
    if (app.game.over) newGame();
    else nextSnap();
  }
}

// ---------------------------------------------------------------- loop

let last = performance.now();
let acc = 0;
let hudTimer = 0;
let perfTimer = 0;
const viewCtx = { qbX: 0, qbY: 0, atLine: 1, look: app.look, mouseLook: false, ball: [0, 0, 0], deadFor: 0, calm: false };
const frameInfo = { state: null, view, time: 0, lead: 0, players: null, huddle: false, deadFor: 0, fallers: null, marks: [], helmet: true, detail: true, cheer: 0 };
const smooth = (t) => t * t * (3 - 2 * t);

// Draw the offense in the huddle, or jogging from it to the line (k: 0..1).
// The simulation keeps the real alignment; only the picture moves.
const savedSpots = [];
function placeHuddle(s, k) {
  savedSpots.length = 0;
  const jog = app.plan.jog || 1;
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

// Behind the first screen: a formation at the line, seen from the helmet.
function showPreview() {
  const game = createGame("daily", KNOBS, { prebuilt: { scenarios: [], weather: null }, playbook: currentBook() });
  const scenario = buildScenario(createRng(7), { down: 1, togo: 10, los: 35, ballX: CENTER_X }, KNOBS, { book: currentBook() });
  app.preview = startSnap(game, scenario);
  app.previewPlayers = [...app.preview.offense, ...app.preview.defense];
  renderer.setTheme(themeFor(game));
}

function drawPreview(now) {
  const s = app.preview;
  viewCtx.qbX = s.qb.x;
  viewCtx.qbY = s.qb.y;
  viewCtx.atLine = 1;
  viewCtx.mouseLook = false;
  viewCtx.deadFor = 0;
  updateView(view, s, viewCtx, 0);
  frameInfo.state = s;
  frameInfo.time = now / 1000;
  frameInfo.lead = 0;
  frameInfo.players = app.previewPlayers;
  frameInfo.huddle = false;
  frameInfo.deadFor = 0;
  frameInfo.fallers = null;
  frameInfo.marks.length = 0;
  frameInfo.helmet = prefs.helmet !== false && params.get("helmet") !== "0";
  frameInfo.detail = governor.level <= DETAIL_UNTIL;
  frameInfo.cheer = 0;
  renderer.draw(frameInfo);
}

function buildMarks(s) {
  const marks = frameInfo.marks;
  marks.length = 0;
  if (app.replay || view.mode !== "helmet") return;
  if (s.phase !== "live") return;
  if (s.conflictId && s.ball.state === "held") marks.push({ id: s.conflictId, ring: true });
  if (!canPass(s)) return;
  const focusId = scheme() === "mouse" ? app.aimId : s.qbEyes && s.qbEyes.id;
  for (const r of s.reads) {
    const p = s.byId[r.id];
    if (p.status === "blocking") continue;
    marks.push({ id: r.id, n: r.n, focus: r.id === focusId });
  }
  const back = checkdownBack(s);
  if (back && !back.readNum) marks.push({ id: back.id, n: 0, focus: back.id === focusId });
}

function frame(now) {
  if (!clock.manual) requestAnimationFrame(frame);
  const gap = now - last;
  last = now;
  clock.now = now;
  runTimers();
  const dtReal = Math.min(0.1, gap / 1000);
  const t0 = performance.now();
  if (!document.hidden && governor.tick(gap)) applyScale();
  if (bench && !bench.done) autopilot(dtReal);
  const s = app.state;
  if (s && !app.paused) {
    if (app.replay) replayStep(dtReal);
    else if (s.phase === "dead" && !app.recorded) finishSnap();
    else if (s.phase !== "dead") {
      if (s.phase === "presnap" && app.flow) onFlow(advanceFlow(app.flow, s, dtReal));
      updateLook(dtReal);
      steerEyes(s);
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
      if (app.lastPhase && s.phase !== "presnap") events.emit(EV.PHASE, { from: app.lastPhase, to: s.phase, phase: s.phase });
      if (s.phase === "dead") {
        app.deadAt = now;
        app.fallers = whoFalls(s);
      }
      app.lastPhase = s.phase;
      refreshAll();
    }
    hudTimer += dtReal;
    if (hudTimer > 0.05) {
      hudTimer = 0;
      tickHud();
    }
  }
  if (!s && app.preview && renderer) drawPreview(now);
  if (s && renderer) {
    const moving = s.phase !== "presnap" && s.phase !== "dead" && !app.paused && !app.replay;
    const lead = moving ? acc : 0;
    const k = app.flow && s.phase === "presnap" ? lineProgress(app.flow) : 1;
    if (k < 1) placeHuddle(s, k);
    const deadFor = app.deadAt !== null && s.phase === "dead" ? (now - app.deadAt) / 1000 : 0;
    const ds = app.replay ? replayState(s) : s;
    viewCtx.qbX = s.qb.x + s.qb.vx * lead;
    viewCtx.qbY = s.qb.y + s.qb.vy * lead;
    viewCtx.atLine = smooth(k);
    viewCtx.mouseLook = scheme() === "mouse";
    viewCtx.ball[0] = s.ball.x ?? s.qb.x;
    viewCtx.ball[1] = s.ball.y ?? s.qb.y;
    viewCtx.ball[2] = s.ball.z ?? 1.5;
    viewCtx.deadFor = app.replay ? 0 : deadFor;
    viewCtx.calm = reduceMotion.matches;
    updateView(view, ds, viewCtx, app.paused ? 0 : dtReal);
    buildMarks(s);
    frameInfo.state = ds;
    frameInfo.time = now / 1000;
    frameInfo.lead = lead;
    frameInfo.players = app.players;
    frameInfo.huddle = k < 1;
    frameInfo.deadFor = app.replay ? 0 : deadFor;
    frameInfo.fallers = app.replay ? null : app.fallers;
    frameInfo.helmet = prefs.helmet !== false && params.get("helmet") !== "0";
    frameInfo.detail = governor.level <= DETAIL_UNTIL;
    frameInfo.cheer = app.cheer;
    renderer.draw(frameInfo);
    if (k < 1) restorePlayers(s);
  }
  app.cheer *= 0.994;
  meter.add(gap, performance.now() - t0);
  if (perfOn && renderer) {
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
      const st = renderer.stats;
      window.__fpBench = { ...meter.summary(), seconds: bench.t, gpuMs: st.gpuMs, width: st.width, height: st.height, level: governor.level, aa: wantAA, calls: st.calls, tris: st.tris, renderer: gfx.renderer, dpr: window.devicePixelRatio };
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

// The players in a fixed order, for drawing and for replay frames.
Object.defineProperty(app, "players", {
  get() {
    const s = app.state;
    if (app.playersOf !== s) {
      app.playersOf = s;
      app.playerList = s ? [...s.offense, ...s.defense] : [];
    }
    return app.playerList;
  },
});

if (params.has("debug")) {
  window.qbFp = {
    app,
    view,
    renderer,
    governor,
    meter,
    events,
    gfx,
    // Frame-by-frame mode for captures and tests: stop the display loop and
    // advance the game `ms` at a time.
    manual() {
      clock.manual = true;
    },
    tick(ms = 1000 / 60) {
      frame(last + ms);
    },
  };
}
applyScale();
if (!renderer) showUnsupported();
else {
  buildDaily(dateKey);
  if (bench || params.has("autostart")) newGame();
  else {
    showPreview();
    showMenu();
  }
  requestAnimationFrame(frame);
}
