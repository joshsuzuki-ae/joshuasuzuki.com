import { DT, PLAY_CLOCK_SCALE, command, step, leadPoint, boxCount } from "./sim/engine.js";
import { DIFFICULTIES } from "./sim/difficulty.js";
import { createGame, nextScenario, startSnap, recordSnap, todayKey, dailyNumber, startClock, tickClock, isClockMode, punt, spike, timeout, fieldGoal } from "./sim/game.js";
import { CONCEPTS, PACKAGES, FORMATIONS, TERMINOLOGIES } from "./sim/offense.js";
import { COVERAGES } from "./sim/defense.js";
import { buildRoutePath, HOT_ROUTE_OPTIONS, ROUTES } from "./sim/routes.js";
import { passerRating } from "./sim/grading.js";
import { createCamera, cameraGoal, easeCamera, unproject, project, updateBasis } from "./render/camera.js";
import { render, cheer } from "./render/renderer.js";
import { h, kbd, clear } from "./ui/dom.js";
import { callCard, readsCard, keysCard, resultCard, receiverButtons, situationLine, fmtClock, routeName, weatherLabel } from "./ui/panels.js";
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
const ctx = canvas.getContext("2d");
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

const STORE = "qb-dimes:v1";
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

function resize() {
  const r = stage.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  app.W = r.width;
  app.H = r.height;
  app.dpr = dpr;
}
window.addEventListener("resize", resize);

const dateKey = todayKey();
$("[data-dateline]").textContent = `${new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })} · No. ${dailyNumber(dateKey)}`;

// ---------------------------------------------------------------- game flow

function newGame(mode, opts = {}) {
  app.diffKey = opts.diff || app.diffKey;
  prefs.diff = app.diffKey;
  savePrefs();
  app.knobs = DIFFICULTIES[app.diffKey];
  const quiz = mode === "quiz";
  app.game = createGame(quiz ? "practice" : mode, app.knobs, { dateKey: opts.dateKey || dateKey, ...opts, quiz, analyze: !quiz, terminology: prefs.terminology || "westCoast" });
  app.quizTally = { right: 0, total: 0 };
  app.lastEntry = null;
  closeOverlay();
  buildDots();
  nextSnap({ huddle: true });
}

function nextSnap({ huddle = true, clockAlreadyRun = false } = {}) {
  const game = app.game;
  if (game.over) return showSummary();
  const startPlayClock = huddle ? 25 : 34;
  if (!clockAlreadyRun && !startClock(game, startPlayClock)) return showSummary();
  app.scenario = nextScenario(game);
  app.state = startSnap(game, app.scenario);
  app.state.playClock = startPlayClock;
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
  audio.situation(app.scenario.down, isClockMode(app.game) && app.game.drive.clock < 40);
  easeCamera(app.cam, cameraGoal(app.cam, app.state, app.W / app.H), 0, true);
  refreshAll();
}

function finishSnap() {
  app.recorded = true;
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
  if (big) {
    clear(hudCenter).append(h("div", { class: "big", text: big }));
    hudCenter.hidden = false;
    setTimeout(() => (hudCenter.hidden = true), 1600);
  }
  if (app.game.mode === "daily") saveDaily();
  buildDots();
  refreshAll();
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

function refreshAll() {
  refreshPanel();
  refreshActions();
  refreshStrip();
  refreshHud();
}

function refreshPanel() {
  clear(panel);
  if (!app.state) return;
  if (app.state.phase === "dead" && app.lastEntry) {
    panel.append(resultCard(app, app.lastEntry));
    panel.append(driveCard());
  } else {
    panel.append(callCard(app));
    if (!(app.huddle && app.recall && app.recall.hidden)) panel.append(readsCard(app));
  }
  panel.append(keysCard(app));
}

function driveCard() {
  const g = app.game;
  if (g.mode === "daily") {
    return h("div", { class: "card" }, h("h3", { text: "Today" }), h("p", {}, `Snap ${g.index} of ${g.total}. Score `, h("b", { text: String(g.stats.score) }), ` · rating `, h("b", { text: passerRating(g.stats).toFixed(1) })));
  }
  const d = g.drive;
  const s = g.stats;
  return h(
    "div",
    { class: "card" },
    h("h3", { text: g.mode === "twoMinute" ? "Two-minute drill" : g.mode === "fourMinute" ? "Four-minute offense: up 4" : "Drive" }),
    isClockMode(g) ? h("p", {}, h("b", { text: fmtClock(d.clock) }), ` left · ${d.timeouts} timeout${d.timeouts === 1 ? "" : "s"}${g.mode === "fourMinute" ? ` · they have ${d.defTimeouts}` : ""} · clock ${d.clockRunning ? "running" : "stopped"}${app.lastEntry && app.lastEntry.defTimeout ? " (they called timeout)" : ""}`) : null,
    h("p", { class: "muted", text: `${s.comp}/${s.att}, ${Math.round(s.yds)} yds, ${s.td} TD, ${s.ints} INT, ${s.sacks} sacks · rating ${passerRating(s).toFixed(1)}` })
  );
}

function refreshActions() {
  clear(actions);
  const s = app.state;
  if (!s) return;
  const btn = (label, keys, fn, cls = "", disabled = false) => h("button", { class: `btn ${cls}`, type: "button", onclick: fn, disabled }, label, keys ? kbd(...keys) : null);
  if (s.phase === "presnap") {
    if (app.huddle) {
      actions.append(btn("Break the huddle", ["Space"], () => breakHuddle(), "primary"));
      return;
    }
    actions.append(btn(s.silent ? "Snap (silent count)" : s.snapCount === 2 ? `Hut${s.huts ? " (snap)" : ""}: on two` : "Snap: on one", ["Space"], () => doSnap(), "primary"));
    actions.append(btn("Motion", ["M"], () => act({ type: "motion" }), s.motion ? "on" : "", !s.motionMan || !!s.motion));
    if (!s.headsetCut) actions.append(btn(`Kill: ${CONCEPTS[s.killConcept].name}`, ["K"], () => act({ type: "kill" }), s.killed ? "on" : "", s.killed));
    actions.append(btn("Audible", ["A"], () => openAudibles(), s.audibled ? "on" : "", !!s.audibled));
    actions.append(btn("Dummy call", ["D"], () => act({ type: "dummy" })));
    actions.append(btn("Hard count", ["H"], () => act({ type: "hardCount" })));
    actions.append(btn("Max protect", ["P"], () => act({ type: "maxProtect" }), s.maxProtect ? "on" : ""));
    for (const [v, label] of [["1", "1-high"], ["2", "2-high"], ["0", "0"]]) actions.append(btn(label, [v], () => act({ type: "shell", value: v }), s.shellTag === v ? "on" : ""));
    if (app.game.mode === "twoMinute") actions.append(btn("Spike", ["X"], () => doSpike(), "", app.game.drive.down >= 4));
    if (isClockMode(app.game)) actions.append(btn(`Timeout (${app.game.drive.timeouts})`, ["O"], () => doTimeout(), "", app.game.drive.timeouts <= 0 || !app.game.drive.clockRunning));
    return;
  }
  if (app.quiz) {
    if (!app.quiz.answer) {
      for (const [fam, label] of QUIZ_CHOICES) actions.append(btn(label, null, () => answerQuiz(fam)));
    } else actions.append(btn("Next look", ["Space"], () => nextSnap({ huddle: false }), "primary"));
    return;
  }
  if (s.phase === "live" || s.phase === "air" || s.phase === "yac") {
    actions.append(receiverButtons(app, (id) => throwTo(id)));
    actions.append(btn("Throw it away", ["T"], () => act({ type: "throwAway" })));
    return;
  }
  if (s.phase === "dead") {
    const g = app.game;
    if (g.over) {
      actions.append(btn(g.mode === "daily" ? "See your day" : "Results", ["Space"], () => showSummary(), "primary"));
    } else if (g.mode === "twoMinute") {
      actions.append(btn("Hurry-up", ["Space"], () => hurry(true), "primary"));
      actions.append(btn("Huddle", ["U"], () => hurry(false)));
      actions.append(btn("Spike", ["X"], () => doSpike(), "", g.drive.down >= 4));
      actions.append(btn(`Timeout (${g.drive.timeouts})`, ["O"], () => doTimeout(), "", g.drive.timeouts <= 0 || !g.drive.clockRunning));
      if (g.drive.los >= 55) actions.append(btn(`Field goal (${100 - Math.round(g.drive.los) + 17} yd)`, ["F"], () => doFieldGoal()));
    } else if (g.mode === "fourMinute") {
      actions.append(btn("Huddle up", ["Space"], () => hurry(false), "primary"));
      actions.append(btn(`Timeout (${g.drive.timeouts})`, ["O"], () => doTimeout(), "", g.drive.timeouts <= 0 || !g.drive.clockRunning));
      if (g.drive.down === 4) {
        actions.append(btn("Punt", ["P"], () => doPunt()));
        if (g.drive.los >= 55) actions.append(btn(`Field goal (${100 - Math.round(g.drive.los) + 17} yd)`, ["F"], () => doFieldGoal()));
      }
    } else {
      actions.append(btn("Next snap", ["Space"], () => nextSnap({ huddle: true }), "primary"));
    }
    actions.append(btn("Teach tape", ["R"], () => startReplay()));
  }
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

function refreshStrip() {
  clear(strip);
  const s = app.state;
  if (!s) return;
  let main = "";
  let sub = "";
  if (app.quiz) {
    const q = app.quiz;
    if (!q.answer) {
      main = "Freeze. The rotation is done: what coverage is it?";
      sub = "Count the deep safeties now, check the corners' depth and eyes, and look for anyone traveling with a receiver.";
    } else {
      main = `${q.right ? "Right" : "Not quite"}: ${COVERAGES[s.coverageKey].name}. ${COVERAGES[s.coverageKey].blurb}`;
      sub = `${app.quizTally.right}/${app.quizTally.total} correct.${s.disguised ? ` They showed ${shellLabel(s.shownShell).toLowerCase()} pre-snap.` : ""}`;
    }
    strip.append(h("div", { text: main }));
    if (sub) strip.append(h("small", { text: sub }));
    return;
  }
  if (s.phase === "presnap") {
    if (app.huddle && app.recall && app.recall.hidden) {
      main = "Relay the call to the huddle, word by word.";
      sub = "Click the words in the order you heard them. The play clock is running.";
    } else if (app.huddle) {
      main = `Radio: “${s.call.filter((t) => !(s.headsetCut && ["protection", "kill", "count"].includes(t.kind))).map((t) => t.text).join(" ")}${s.headsetCut ? "… (radio cut)" : ""}.”`;
      sub = "Learn the call: the protection number tells you the hot rule, the concept tells you the reads. Space breaks the huddle; the play clock is running.";
    } else {
      main = "At the line. Read the shell, find the free rusher, then snap.";
      sub = app.knobs.readAids.coverageHint ? `Hint: they're showing ${s.shownShell === "2" ? "two high" : s.shownShell === "1" ? "one high" : "zero high"}. Watch for late movement as the clock runs down.` : "Tag the shell (1, 2 or 0) for a diagnosis bonus. Motion tells man from zone. K kills to Play 2.";
    }
  } else if (s.phase === "live") {
    main = s.drop.option && s.ball.state === "held" && !s.qbPulled ? "Zone read: watch the ringed end. He crashes, pull it (hold a direction). He sits, give it (G, or let it ride)." : s.drop.rpo && s.ball.state === "held" && s.t < s.drop.mesh ? "Mesh: watch the ringed defender. He steps up, throw it. He drops, let it ride (G gives now)." : s.hotFree && s.t < 1.4 ? "Free rusher! He's yours: throw hot." : s.outsidePocket ? "Outside the tackle box: a throwaway is legal now (T)." : "Click a receiver or press his number. Throw on the beat.";
    sub = `${CONCEPTS[s.concept].keyNote}`;
  } else if (s.phase === "air") {
    main = "Ball's out.";
  } else if (s.phase === "dead" && app.lastEntry) {
    main = app.lastEntry.grade.notes[0] || "";
    const g = app.game;
    if (g.mode === "twoMinute" && !g.over) sub = `${fmtClock(g.drive.clock)} left. Clock ${g.drive.clockRunning ? "running: hurry up, spike it or burn a timeout" : "stopped"}.`;
    if (g.mode === "fourMinute" && !g.over) sub = `${fmtClock(g.drive.clock)} left, up 4. ${g.drive.clockRunning ? "Clock running: huddle up and snap it with the play clock near 1." : app.lastEntry.defTimeout ? "They called timeout to stop it." : "Clock stopped: stay in bounds and keep it on the ground."}`;
    if (g.over && app.lastEntry.drive) sub = app.lastEntry.drive;
  }
  strip.append(h("div", { text: main }));
  if (sub) strip.append(h("small", { text: sub }));
}

function refreshHud() {
  const s = app.state;
  if (!s) return;
  const sit = situationLine({ ...app.scenario, down: s.down, togo: s.togo, los: s.los }, app.game);
  clear(hudTl);
  if (app.game.mode === "daily") hudTl.append(h("span", { text: `${app.game.index + (s.phase === "dead" ? 0 : 1)}/${app.game.total}` }));
  if (sit.extra) hudTl.append(h("span", { text: sit.extra }));
  if (isClockMode(app.game)) hudTl.append(h("span", { "data-gameclock": "", text: fmtClock(app.game.drive.clock) }));
  if (app.game.mode === "fourMinute") hudTl.append(h("span", { text: "Up 4" }));
  hudTl.append(h("span", { class: "dd", text: sit.dd }), h("span", { text: sit.spot }));
  if (s.phase === "presnap" && !app.huddle && app.knobs.readAids.readNums) {
    const box = boxCount(s);
    hudTl.append(h("span", { text: `${box.inBox} in the box vs ${box.blockers}` }));
  }
  const wl = weatherLabel(s.weather);
  if (s.weather && s.weather.kind !== "clear") hudTl.append(h("span", { text: wl }));
  clear(hudTr);
  if (s.phase === "presnap") hudTr.append(h("span", { text: app.huddle ? "Huddle" : "At the line" }), h("span", { class: "playclock", "data-playclock": "" }));
  else if (s.phase === "dead") hudTr.append(h("span", { text: app.lastEntry ? app.lastEntry.grade.coverage : "" }));
  else hudTr.append(h("span", { text: s.phase === "air" ? "Ball's out" : "Live" }), h("span", { class: "playclock", "data-stopwatch": "" }));
}

function tickHud() {
  const s = app.state;
  if (!s) return;
  const pc = hudTr.querySelector("[data-playclock]");
  if (pc && s.phase === "presnap") {
    pc.textContent = String(Math.max(0, Math.ceil(s.playClock)));
    pc.classList.toggle("low", s.playClock < 5);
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
    rhythmNow.style.left = `${Math.min(100, (t / Number(rhythm.dataset.span)) * 100)}%`;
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
      refreshPanel();
    }
    if (s.playClock < 12) {
      bustAssignment();
      rc.done = true;
      breakHuddle(true);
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
    app.state.playClock -= 1.5;
    showBark("Wrong word: the huddle heard it wrong.");
    if (rc.strikes >= 2) {
      bustAssignment();
      rc.done = true;
      breakHuddle(true);
      return;
    }
  }
  refreshPanel();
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
    app.state.playClock -= 2;
    showBark(`That's ${row.num}. You need ${wb.num}.`);
  }
  refreshPanel();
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
  if (s.silent) audio.snap();
  else audio.say(s.huts === 0 && s.snapCount === 1 ? s.rng.pick(["Set, hut!", "Green nineteen, set hut!", "Blue eighty, hut!"]) : "Hut!", { rate: 1.5 });
  command(s, { type: "hut" });
  if (s.phase === "live" && (!s.qbEyes || !s.qbEyes.id)) command(s, { type: "look", id: s.reads[0] && s.reads[0].id });
  refreshAll();
}

function throwTo(id, offset) {
  const s = app.state;
  if (!s || s.phase !== "live") return;
  const type = app.lobArmed ? "lob" : app.keys.has("Shift") ? "touch" : "bullet";
  app.lobArmed = false;
  command(s, { type: "look", id });
  if (command(s, { type: "throw", id, throwType: type, offset })) refreshAll();
}

function hurry(fast) {
  nextSnap({ huddle: !fast });
}

// Spike: hurry to the line (from the whistle) or from the line, clock it.
function doSpike() {
  const g = app.game;
  if (g.mode !== "twoMinute") return;
  if (app.state.phase === "dead" && !startClock(g, 34)) return showSummary();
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
  const m = h("div", { class: "menu" }, items);
  m.style.left = `${Math.min(ev.clientX - r.left, r.width - 170)}px`;
  m.style.top = `${Math.min(ev.clientY - r.top, r.height - 200)}px`;
  stage.append(m);
  app.menu = m;
}

// The audible wheel: four checks for this formation and situation.
function openAudibles() {
  const s = app.state;
  if (!s || s.phase !== "presnap" || app.huddle || s.audibled) return;
  closeMenu();
  const items = [h("b", { text: "Audible (costs 2 s of play clock)" })];
  s.audibles.forEach((k, i) => {
    const c = CONCEPTS[k];
    items.push(h("button", { type: "button", onclick: () => pickAudible(i) }, h("kbd", { text: String(i + 1) }), ` ${c.name}`, h("small", { class: "muted", text: ` beats ${c.beats.split(" and ")[0]}` })));
  });
  const m = h("div", { class: "menu" }, items);
  m.style.left = "50%";
  m.style.top = "70px";
  m.style.transform = "translateX(-50%)";
  stage.append(m);
  app.menu = m;
  app.audibleOpen = true;
}

function pickAudible(i) {
  const s = app.state;
  const k = s.audibles[i];
  closeMenu();
  if (k) act({ type: "audible", concept: k });
}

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
  if (code === "Escape") return app.audibleOpen ? closeMenu() : showMenu();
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
      const r = s.reads.find((x) => s.byId[x.id].pos === "RB") || s.reads[s.reads.length - 1];
      if (r) throwTo(r.id);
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

function showMenu() {
  const today = prefs.daily && prefs.daily[dateKey];
  let diff = app.diffKey;
  const diffRow = h(
    "div",
    { class: "choices" },
    Object.entries(DIFFICULTIES).map(([k, d]) => {
      const el = h("button", { class: `choice${k === diff ? " sel" : ""}`, type: "button" }, h("strong", { text: d.name }), h("small", { text: diffBlurb(k) }));
      el.addEventListener("click", () => {
        diff = k;
        diffRow.querySelectorAll(".choice").forEach((c) => c.classList.remove("sel"));
        el.classList.add("sel");
      });
      return el;
    })
  );
  const pkgSel = h("select", {}, h("option", { value: "", text: "Any concept" }), PACKAGES.map((p, i) => h("option", { value: String(i), text: `${CONCEPTS[p.p1].name} (${FORMATIONS[p.formation].name}), kill ${CONCEPTS[p.p2].name}` })));
  const covSel = h("select", {}, h("option", { value: "", text: "Any coverage" }), Object.entries(COVERAGES).map(([k, v]) => h("option", { value: k, text: v.name })));
  const modes = h(
    "div",
    { class: "choices" },
    h("button", { class: "choice", type: "button", onclick: () => newGame("daily", { diff }) }, h("strong", { text: `Daily Five · No. ${dailyNumber(dateKey)}` }), h("small", { text: today ? `Played: ${today.score} pts, rating ${today.rating.toFixed(1)}. Replays don't count.` : "Five snaps, same for everyone today. Graded out of 200 each." })),
    h("button", { class: "choice", type: "button", onclick: () => newGame("twoMinute", { diff, need: "TD" }) }, h("strong", { text: "Two-Minute Drill" }), h("small", { text: "Own 25, 2:00, three timeouts, down 4. Spike, hurry, get out of bounds." })),
    h("button", { class: "choice", type: "button", onclick: () => newGame("fourMinute", { diff }) }, h("strong", { text: "Four-Minute Offense" }), h("small", { text: "Up 4, 4:00 left, they have 3 timeouts. Stay in bounds, bleed the play clock, move the chains." })),
    h("button", { class: "choice", type: "button", onclick: () => newGame("quick", { diff }) }, h("strong", { text: "Quick Reps" }), h("small", { text: "Endless drive. Real downs and distance, situational defenses." })),
    h("button", { class: "choice", type: "button", onclick: () => newGame("quiz", { diff }) }, h("strong", { text: "Coverage ID drill" }), h("small", { text: "Snap, watch the rotation, freeze, and name the coverage. Keys 0-6." }))
  );
  const pastSel = h(
    "select",
    { onchange: (e) => e.target.value && newGame("daily", { diff, dateKey: e.target.value }) },
    h("option", { value: "", text: "Replay a past daily…" }),
    Array.from({ length: 21 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - i - 1);
      const key = todayKey(d);
      const done = prefs.daily && prefs.daily[key];
      return h("option", { value: key, text: `No. ${dailyNumber(key)} · ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}${done ? ` · ${done.score} pts` : ""}` });
    }).filter((o) => dailyNumber(o.value) >= 1)
  );
  const huddleSel = h(
    "select",
    { onchange: (e) => ((prefs.huddleStyle = e.target.value), savePrefs()) },
    [["standard", "Huddle: radio call"], ["recall", "Huddle: call-recall challenge"], ["wristband", "Huddle: wristband lookup"]].map(([v, t]) => h("option", { value: v, text: t, selected: (prefs.huddleStyle || "standard") === v }))
  );
  const termSel = h(
    "select",
    { onchange: (e) => ((prefs.terminology = e.target.value), savePrefs()) },
    Object.entries(TERMINOLOGIES).map(([v, t]) => h("option", { value: v, text: `Language: ${t.name}`, selected: (prefs.terminology || "westCoast") === v }))
  );
  const practice = h(
    "div",
    {},
    h("h2", { text: "Practice a matchup" }),
    h("div", { class: "select-row" }, pkgSel, covSel, h("button", { class: "btn", type: "button", text: "Run it", onclick: () => {
      const practiceOpts = {};
      if (pkgSel.value) practiceOpts.package = PACKAGES[Number(pkgSel.value)];
      if (covSel.value) practiceOpts.coverage = covSel.value;
      newGame("practice", { diff, practice: practiceOpts });
    } }))
  );
  openOverlay(
    h(
      "div",
      { class: "modal" },
      h("h1", { text: BRAND.wordmark }),
      h("p", { class: "muted", text: "Be the quarterback. Get the call, read the shell, set the protection, beat the blitz, and throw it on time to the right man in the right spot." }),
      h("h2", { text: "Difficulty" }),
      diffRow,
      h("div", { class: "select-row" }, huddleSel, termSel, pastSel),
      h("p", { class: "muted", text: "Recall: memorize the call, then relay it word by word; mistakes bust an assignment. Language changes how the call is spoken: West Coast sentences, Coryell route numbers, or Air Raid one-word concepts." }),
      h("h2", { text: "Mode" }),
      modes,
      practice,
      h("p", { class: "muted", style: { marginTop: "14px" } }, "New here? Read ", h("a", { href: "#", onclick: (e) => (e.preventDefault(), showHelp()) }, "how to play"), " first. Rookie shows every read aid.")
    )
  );
}

function diffBlurb(k) {
  return {
    rookie: "Read numbers, key-defender rings, ghost routes, honest shells, a slow rush.",
    pro: "Some disguise, real tells, read numbers only. The standard.",
    allpro: "Late rotations, fewer aids, eyes take time to move, ball-hawks.",
    legend: "Disguise most snaps, fake tells, fast rush, no aids. Sunday.",
  }[k];
}

function showHelp() {
  const wasPaused = app.paused;
  openOverlay(
    h(
      "div",
      { class: "modal" },
      h("h1", { text: "How to play" }),
      h("p", { text: "Every snap has three moments, the way quarterbacks describe it: win it before the snap, throw it on rhythm at the top of the drop, and handle it when it breaks down." }),
      h("h2", { text: "1. The call and the huddle" }),
      h("p", { text: "The coordinator's call types in over the radio. Each word means something: personnel, formation, strength, the protection (50/60, Ram/Lion slide) and the concept. Hover a word for its meaning. The tip under it is real scouting. Press Space to break the huddle. The play clock is already running." }),
      h("h2", { text: "2. At the line" }),
      h("ul", {}, [
        "Read the shell: one safety deep (middle closed) usually means Cover 1 or 3; two deep means Cover 2, 4 or 6; nobody deep means zero and a blitz. Tag it with 1, 2 or 0 for a bonus.",
        "Defenses disguise. As the play clock runs down they drift toward their real spots: a safety creeping, a linebacker sneaking into the A-gap. Waiting shows more, but at 0 it's delay of game.",
        "M sends motion. If a defender runs with him, it's man. If they bump over, it's zone.",
        "K kills to Play 2, usually a man-beater for a zone-beater. Click a defender to declare him the Mike: the line slides to him. Click a receiver for a hot route, or keep a back in to block.",
        "A red ring is a rusher your protection can't block. He's yours: throw hot (the flame) before he gets there.",
        "H is a hard count. It can draw them offside or make blitzers flinch, and on the road it can make your own line jump.",
        "The call ends with the snap count. Each Space is a \"hut\": on two, the ball comes on the second one. Loud road games use a silent count (one Space, no hard counts).",
        "P is max protect: backs and tight ends stay in. It's great against a real blitz and costs you against a sim pressure.",
        "Harder levels can lose the radio at 15 seconds: no protection call, no kill, no tip. In the menu you can switch the huddle to a recall challenge (relay the call word by word) or a wristband lookup.",
      ].map((t) => h("li", { text: t }))),
      h("h2", { text: "3. After the snap" }),
      h("ul", {}, [
        "The QB drops automatically. The rhythm bar shows the plant and each hitch: throw on a green beat. Late throws close windows. After the last hitch the pocket collapses.",
        "Your mouse is your eyes. Zone defenders, especially the deep middle safety, drift where you look. Stare too long and they jump the throw. Look one way, throw the other.",
        "Click a receiver to throw. Where you click around him places the ball: lead him, back shoulder, away from the defender. Tap for a bullet, hold for touch over linebackers, hold longer for a lob. Or press 1–5 (Shift for touch, L then a number for a lob).",
        "W climbs the pocket (edge rushers run past you), A/D slides, S drifts back (don't: the edge gets a shorter path). Hold Shift to escape and scramble; receivers run the scramble drill.",
        "Outside the tackle box, T throws it away legally. Inside it, under pressure with nobody near, it's intentional grounding.",
      ].map((t) => h("li", { text: t }))),
      h("h2", { text: "After the play" }),
      h("p", { text: "The grade card shows the perfect throw for that snap and an Every throw table, both found by simulating every read. R runs the teach tape, which stops on the moments that decided the play. The Coverage ID drill freezes after the rotation so you can practice naming it." }),
      h("h2", { text: "Scoring" }),
      h("p", { text: "Each snap is graded out of 200: outcome (yards against the sticks), decision (how open your man was versus the best one), timing (on the beat), placement (away from leverage), plus pre-snap bonuses. A pick is −40. Your day also gets a passer rating." }),
      h("button", { class: "btn primary", type: "button", text: app.game ? "Back to the game" : "Pick a mode", onclick: () => (app.game ? (closeOverlay(), (app.paused = wasPaused && false)) : showMenu()) })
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
  const share = `${BRAND.name} No. ${dailyNumber(g.options.dateKey || dateKey)} · ${app.knobs.name}\n${marks}\n${s.score} pts · ${rating.toFixed(1)} rating`;
  const list = h("ol", { class: "notes" }, g.snaps.map((x) => h("li", {}, h("b", { text: `${x.grade.total}` }), ` ${x.grade.label || x.result.kind} · ${x.concept} vs ${x.coverage}`)));
  openOverlay(
    h(
      "div",
      { class: "modal" },
      h("h1", { text: headline }),
      h("p", { class: "muted", text: `${s.comp}/${s.att}, ${Math.round(s.yds)} yards, ${s.td} TD, ${s.ints} INT, ${s.sacks} sacks. Passer rating ${rating.toFixed(1)}.` }),
      g.mode === "daily" ? h("p", { text: marks, style: { fontSize: "28px", letterSpacing: "4px" } }) : null,
      list,
      h(
        "div",
        { class: "select-row" },
        g.mode === "daily" ? h("button", { class: "btn", type: "button", text: "Copy result", onclick: (e) => navigator.clipboard && navigator.clipboard.writeText(share).then(() => (e.target.textContent = "Copied")) }) : null,
        h("button", { class: "btn primary", type: "button", text: "Play again", onclick: () => newGame(g.mode, { diff: app.diffKey, need: "TD", practice: g.options.practice }) }),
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
function frame(now) {
  const dtReal = Math.min(0.1, (now - last) / 1000);
  last = now;
  const s = app.state;
  if (s && !app.paused) {
    if (app.replay) {
      replayStep(dtReal);
    } else if (s.phase === "dead" && !app.recorded) {
      finishSnap();
    } else if (s.phase !== "dead") {
      if (s.phase === "presnap" && isClockMode(app.game) && !tickClock(app.game, dtReal * PLAY_CLOCK_SCALE)) {
        app.paused = true;
        showSummary();
      }
      acc += dtReal;
      if (s.phase === "live") command(s, { type: "move", ...moveVector(), ...touchMove() });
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
    const aids = app.knobs.readAids;
    const presnap = s.phase === "presnap";
    const view = {
      aids,
      routes: presnap ? routesForView(s) : null,
      routeNames: presnap && app.routeCache ? app.routeCache.names : null,
      hoverId: app.hoverId,
      keyDefender: s.conflictId && s.phase === "live" ? s.conflictId : presnap && aids.keyRing ? keyDefender(s) : null,
      showFree: !app.huddle && !s.headsetCut,
      defLabels: app.cam.mode === "all22" || aids.coverageHint,
      reveal: s.phase === "dead" || !!(app.quiz && app.quiz.answer),
      tele: app.replay ? app.replay.tele : null,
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
  newGame("practice", { diff: app.diffKey });
  app.paused = true;
  showMenu();
}
requestAnimationFrame(frame);

export { app, leadPoint };
