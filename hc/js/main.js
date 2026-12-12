import { DT } from "../../qb/js/sim/engine.js";
import { KNOBS } from "../../qb/js/sim/knobs.js";
import { createRng } from "../../qb/js/sim/rng.js";
import { CENTER_X } from "../../qb/js/sim/field.js";
import { FORMATIONS, PERSONNEL, formationsFor, motionAllowed, MOTION_WORD } from "../../qb/js/sim/offense.js";
import { PLAYBOOKS, formationWord } from "../../qb/js/sim/playbooks.js";
import { createCamera, cameraGoal, easeCamera } from "../../qb/js/render/camera.js";
import { render, cheer, prepareTheme } from "../../qb/js/render/renderer.js";
import { resolveTheme } from "../../qb/js/render/teams.js";
import { createAudio } from "../../qb/js/ui/audio.js";
import { createGameEvents, EV } from "../../qb/js/app/game-events.js";
import { wireSound } from "../../qb/js/app/sound-wiring.js";
import { clear } from "../../qb/js/ui/dom.js";
import { installFor, isRun, isDropback } from "./install.js";
import { normalizeCall, callTokens, glossary, playOf, playAllowed, motionWho, protectionAllowed, protectionCount, tagOptions, MOTIONS, MOTION_ORDER, PROTECTIONS, PROTECTION_ORDER, TEMPOS, TEMPO_ORDER } from "./call.js";
import { createPlay, buildSnap, createGrader, isSuccess, gainOf } from "./snap.js";
import { createCoordinator, callDefense, recordPlay, matchPersonnel, expectRun, personnelName, selfScout } from "./defense-ai.js";
import { createRunFilm } from "../../qb/js/sim/run-film.js";
import { createTeam, lineupFor, slotsOf, cycleSlot, spendEnergy, restAll } from "./roster.js";
import { createGame, nextScenario, newDrive, situationOf, runoff, callTimeout, applyPlay, fieldGoal, kickFieldGoal, punt, finishDrive, todayKey, downText, spotText, clockText } from "./drive.js";
import { SECTIONS, sectionFor, quickCalls } from "./sheet.js";
import { explain } from "./feedback.js";
import { createPreSnap } from "./presnap.js";
import { drawDiagram, routeList } from "./diagram.js";
import { renderBug, renderSheet, renderScout, renderResult, pickCard, helpCard, driveCard, driveEndCard, gameEndCard, menuCard, OPTION_KEYS } from "./panels.js";

const $ = (sel) => document.querySelector(sel);
const els = { stage: $("[data-stage]"), canvas: $("[data-canvas]"), bug: $("[data-bug]"), radio: $("[data-radio]"), radioSrc: $("[data-radio-src]"), radioText: $("[data-radio-text]"), toast: $("[data-toast]"), skip: $("[data-skip]"), scout: $("[data-scout]"), sheet: $("[data-sheet]"), result: $("[data-result]"), overlay: $("[data-overlay]"), where: $("[data-where]"), sound: $("[data-sound]"), view: $("[data-view]") };
const ctx = els.canvas.getContext("2d", { alpha: false, desynchronized: true });

const STORE = "hc1:v1";
const COLS = ["personnel", "formation", "motion", "protection", "play", "tag"];
const QUICK_KEYS = ["q", "w", "e", "r", "t"];
const TYPE_TAG = { run: "run", pa: "play-action", quick: "quick", dropback: "dropback", screen: "screen", rpo: "RPO", trick: "trick" };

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

const audio = createAudio();
// What is heard comes from the game's events, as in QB1.
const events = createGameEvents();
wireSound(events, audio);
const app = {
  phase: "boot", // boot | sheet | radio | play | film | result | overlay
  cam: createCamera(),
  game: null,
  drive: null,
  dc: null,
  team: null,
  install: null,
  theme: null,
  call: null,
  lastCall: null,
  focus: 4,
  subs: null,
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
  evIdx: 0,
  cadence: null,
  rerun: 0,
};

// ---------------------------------------------------------------- canvas

// Render scale drops a step when frames run long and climbs back with headroom.
const QUALITY = [1, 0.8, 0.66, 0.5];
let quality = 0;
function resize() {
  const r = els.stage.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2) * QUALITY[quality];
  els.canvas.width = Math.max(2, Math.round(r.width * dpr));
  els.canvas.height = Math.max(2, Math.round(r.height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  app.W = r.width;
  app.H = r.height;
}
window.addEventListener("resize", resize);

let frameEma = 16.7;
let slowFor = 0;
let fastFor = 0;
function adaptQuality(dtMs) {
  if (dtMs > 200) return;
  frameEma = frameEma * 0.92 + dtMs * 0.08;
  slowFor = frameEma > 19 ? slowFor + dtMs : 0;
  fastFor = frameEma < 15.5 ? fastFor + dtMs : 0;
  if (slowFor > 400 && quality < QUALITY.length - 1) {
    quality += 1;
    slowFor = 0;
    frameEma = 16.7;
    resize();
  } else if (fastFor > 12000 && quality > 0) {
    quality -= 1;
    fastFor = 0;
    resize();
  }
}

// ---------------------------------------------------------------- game flow

function bookId() {
  return PLAYBOOKS[prefs.playbook] ? prefs.playbook : null;
}

function startGame() {
  const book = bookId();
  const key = app.rerun ? `${todayKey()}#${app.rerun}` : todayKey();
  app.install = installFor(book);
  app.game = createGame(key, book);
  app.dc = createCoordinator(createRng(`${app.game.seedKey}:dc`));
  app.team = createTeam();
  app.theme = resolveTheme({ playbook: book, seedKey: app.game.seedKey });
  prepareTheme(app.theme);
  const colors = PLAYBOOKS[book].colors;
  document.documentElement.style.setProperty("--pb1", colors.primary);
  document.documentElement.style.setProperty("--pb2", colors.secondary);
  app.seen = [];
  app.stats = { plays: 0, runs: 0, wins: 0, grades: [] };
  app.lastCall = null;
  app.play = null;
  app.seed = 0;
  nextDrive();
}

function nextDrive() {
  const sc = nextScenario(app.game);
  app.drive = newDrive(sc);
  app.called = 0;
  app.lastCall = null;
  app.play = null;
  app.film = null;
  if (app.game.index > 0) restAll(app.team);
  openSheet(true);
  showOverlay(driveCard(app.game, sc, app.install.book.displayName, closeOverlay), closeOverlay);
  audio.setSituation({ down: 1, togo: 10, offenseHome: true, phase: "huddle", noise: 0.4 });
}

function sit() {
  return situationOf(app.drive);
}

function hurryLocked() {
  return app.call && app.call.tempo === "hurry" && app.lastCall ? app.lastCall.personnel : null;
}

// Open the play sheet for this down, on the section for the situation.
function openSheet(first = false) {
  const d = app.drive;
  app.phase = "sheet";
  app.section = sectionFor(d, app.called);
  app.quick = quickCalls(app.install, app.section, sit());
  // Start from the section's first call; in the hurry-up, from the last one.
  const base = app.quick[0].call;
  app.call = normalizeCall(app.lastCall && app.lastCall.tempo === "hurry" && !first ? { ...base, personnel: app.lastCall.personnel, formation: app.lastCall.formation } : base);
  app.focus = 4;
  app.subs = null;
  app.play = null;
  app.film = null;
  els.result.hidden = true;
  radioCaption.hide();
  els.skip.hidden = true;
  els.stage.classList.remove("live");
  refreshSheet();
}

function setCall(patch) {
  let next = { ...app.call, ...patch };
  const lock = next.tempo === "hurry" && app.lastCall ? app.lastCall.personnel : null;
  if (lock) next.personnel = lock;
  // A new grouping keeps the play if one of its formations can run it.
  if (patch.personnel && patch.personnel !== app.call.personnel) {
    const play = app.install.playById[next.play];
    const forms = formationsFor(next.personnel);
    next.formation = forms.find((f) => play.formations.includes(f)) || forms.find((f) => !playAllowed(play, f)) || forms[0];
  }
  // A play the formation can't run (no back in empty) moves the formation.
  if (patch.play) {
    const play = app.install.playById[patch.play];
    if (playAllowed(play, next.formation)) next.formation = formationsFor(next.personnel).find((f) => !playAllowed(play, f)) || "gunDoubles";
    if (isRun(play) !== isRun(playOf(app.call))) next.tag = isRun(play) ? "strong" : "none";
  }
  app.call = normalizeCall(next);
  refreshSheet();
}

function lineup() {
  return lineupFor(app.team, app.call.formation);
}

function refreshPreview() {
  const call = app.call;
  const s = sit();
  const personnel = matchPersonnel(app.dc, s, call.personnel, { hurry: !!hurryLocked() });
  const state = buildSnap({ call, defense: { coverage: "cover3", personnel, pRun: 0.5, mods: {}, why: [], paBite: 0.5 }, sit: s, seed: 7, team: app.team, lineup: lineup() });
  // The diagram shows the offense only: the defense hasn't lined up yet.
  app.preview = { ...state, defense: [], ball: { state: "sheet" } };
}

function columnOptions(col) {
  const call = app.call;
  const inst = app.install;
  const play = playOf(call);
  const s = sit();
  switch (col) {
    case "personnel": {
      const lock = hurryLocked();
      return inst.groups.map((g) => ({ id: g, text: `${g} personnel`, x: matchPersonnel(app.dc, s, g, { hurry: !!lock }), blurb: PERSONNEL[g].blurb, on: call.personnel === g, disabled: !!lock && g !== lock }));
    }
    case "formation":
      return formationsFor(call.personnel).map((f) => ({ id: f, text: formationWord(inst.id, f), x: FORMATIONS[f].qb === "gun" ? "gun" : "under", on: call.formation === f }));
    case "motion":
      return MOTION_ORDER.filter((mo) => motionAllowed(call.formation, mo)).map((mo) => {
        const who = motionWho({ ...call, motion: mo });
        // A play named for its motion comes with it.
        const built = !!play.motion && call.motion === play.motion;
        return { id: mo, text: who ? `${who.label} ${MOTION_WORD[mo]}` : "None", blurb: built && mo === play.motion ? `Built into ${play.name}. ${MOTIONS[mo].blurb}` : MOTIONS[mo].blurb, on: call.motion === mo, disabled: built && mo !== play.motion };
      });
    case "protection":
      if (!isDropback(play)) return [{ id: call.protection, text: isRun(play) ? "Run blocking" : "Built into the play", on: true, disabled: true }];
      return PROTECTION_ORDER.map((p) => ({ id: p, text: PROTECTIONS[p].name, x: `${protectionCount({ ...call, protection: p })}-man`, blurb: PROTECTIONS[p].blurb, on: call.protection === p, disabled: !protectionAllowed(call, p) }));
    case "play":
      return inst.plays.map((p) => ({ id: p.id, text: p.name, kind: p.type, blurb: TYPE_TAG[p.type], on: call.play === p.id }));
    default:
      return tagOptions(call).map((t) => ({ id: t.id, text: t.text, blurb: t.blurb, on: call.tag === t.id }));
  }
}

const COL_TITLE = { personnel: "Personnel", formation: "Formation", motion: "Motion", protection: "Protection", play: "Play", tag: "Tag" };

function sameCall(a, b) {
  return COLS.every((k) => a[k] === b[k]) && a.tempo === b.tempo;
}

function refreshSheet() {
  refreshPreview();
  const call = app.call;
  const d = app.drive;
  const s = sit();
  const play = playOf(call);
  const gl = glossary(call);
  const lu = lineup();
  const slots = slotsOf(call.formation);
  const cols = COLS.map((id, i) => ({
    id,
    title: id === "tag" && isRun(play) ? "Side" : COL_TITLE[id],
    extra: id === "formation" ? { text: call.dir > 0 ? "Right" : "Left", key: "F" } : null,
    options: columnOptions(id),
    focus: app.focus === i && !app.subs,
    two: id === "play" || (id === "tag" && !isRun(play)),
  }));
  const model = {
    section: SECTIONS[app.section],
    tokens: callTokens(call),
    quick: app.quick.map((q) => ({ ...q, on: sameCall(q.call, call) })),
    cols,
    lineup: slots.map((sl, i) => ({ label: sl.label, tag: lu[sl.label].tag, name: lu[sl.label].name, energy: app.team.energy[lu[sl.label].id], sel: !!app.subs && app.subs.idx === i })),
    hint: app.subs ? "Substitutions: left and right pick the slot, up and down change the man. S when done." : `${COLS[app.focus] === "play" ? `${TYPE_TAG[play.type][0].toUpperCase()}${TYPE_TAG[play.type].slice(1)}. ` : ""}${gl[COLS[app.focus]]}`,
    tempo: TEMPOS[call.tempo],
    fourth: d.down === 4 ? fieldGoal(d) : null,
    canTimeout: d.running && d.timeouts > 0,
    subs: !!app.subs,
  };
  renderSheet(els.sheet, model, sheetHandlers);
  // The defense's answer and your own tendencies.
  const answer = matchPersonnel(app.dc, s, call.personnel, { hurry: !!hurryLocked() });
  const pRun = expectRun(app.dc, s, { personnel: call.personnel, formation: call.formation });
  const lean = pRun >= 0.6 ? "He is leaning run: fakes will bite, runs will be met." : pRun <= 0.35 ? "He is leaning pass: a lighter box, and the rush is coming." : "He isn't sure. Keep him guessing.";
  const body = answer === "base" ? "Base: a heavier box and a short coverage menu." : answer === "nickel" ? "Nickel: an extra defensive back, a lighter box." : "Dime: six defensive backs, one linebacker in the box.";
  renderScout(els.scout, { answer: personnelName(answer), personnel: call.personnel, pRun, note: `${body} ${lean}`, scout: selfScout(app.dc), seen: app.seen.slice(-4).reverse() });
  renderBug(els.bug, app.theme, d, true);
  els.where.replaceChildren(Object.assign(document.createElement("b"), { textContent: app.install.book.displayName }), ` · Drive ${Math.min(app.game.total, app.game.index + 1)} of ${app.game.total} · ${d.name}`);
}

const sheetHandlers = {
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
  },
  quick(key) {
    const q = app.quick.find((x) => x.key === key);
    if (!q) return;
    app.subs = null;
    setCall({ ...q.call, tempo: app.section === "twoMinute" || app.section === "fourMinute" ? q.call.tempo : app.call.tempo });
  },
  send,
  punt() {
    kick("punt");
  },
  kick() {
    kick("fg");
  },
  timeout() {
    if (callTimeout(app.drive)) {
      toast("Timeout. The clock is stopped.");
      refreshSheet();
    }
  },
  tempo() {
    setCall({ tempo: TEMPO_ORDER[(TEMPO_ORDER.indexOf(app.call.tempo) + 1) % TEMPO_ORDER.length] });
  },
  subs() {
    app.subs = app.subs ? null : { idx: 0 };
    refreshSheet();
  },
  sub(label) {
    cycleSlot(app.team, app.call.formation, label, 1);
    refreshSheet();
  },
};

// Send the call in: the clock runs, the defense answers, the radio reads it.
function send() {
  if (app.phase !== "sheet") return;
  const d = app.drive;
  const call = normalizeCall(app.call);
  const ev = runoff(d, call.tempo);
  if (ev === "expired") return endDrive();
  if (ev === "twoMinute") toast("Two-minute warning.");
  const s = sit();
  const defense = callDefense(app.dc, s, call, KNOBS, { hurry: call.tempo === "hurry" && !!app.lastCall });
  const lu = lineup();
  app.seed += 1;
  const spec = { call, defense, sit: s, seed: `${app.game.seedKey}:${app.game.index}:${app.seed}`, team: app.team, lineup: lu };
  app.spec = spec;
  app.play = createPlay(spec);
  app.grader = createGrader(spec, 12);
  app.evIdx = 0;
  app.film = null;
  app.lineupUsed = lu;
  app.phase = "radio";
  els.stage.classList.add("live");
  els.skip.hidden = false;
  els.skip.replaceChildren("Skip ahead ", Object.assign(document.createElement("kbd"), { textContent: "Enter" }));
  renderBug(els.bug, app.theme, d, true);
  // Before the snap: the call over the radio, the huddle, the walk to the line (presnap.js).
  const mike = app.play.state.defense.find((p) => p.role === "MIKE");
  app.pre = createPreSnap(events, {
    tokens: callTokens(call),
    sit: { down: s.down, togo: s.togo, los: s.los, lateClose: s.quarter === 4 && s.clock <= 300 && Math.abs(s.margin) <= 8, noise: 0.4 },
    noHuddle: call.tempo === "hurry",
    mikeNum: mike ? mike.num : null,
    slide: app.play.state.slide,
    // With the sound off there is nothing to wait for at the line.
    lineTime: prefs.sound === false ? 0.4 : undefined,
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

// The offense is set at the line: he starts the count and the play runs.
function toLine() {
  app.phase = "play";
  app.cadence = 0.25;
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
function whistle() {
  app.cadence = null;
  radioCaption.hide();
  const play = app.play;
  const r = play.result;
  const s = play.state;
  if (play.run) {
    s.result = r;
    app.film = createRunFilm(s, play.run);
  }
  if (app.film) app.phase = "film";
  else showResult();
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
  const entry = applyPlay(d, r, { endX: holder ? holder.x : undefined, call });
  const won = isSuccess(r, before);
  recordPlay(app.dc, before, call, defense, { kind: r.kind, yards: gainOf(r), success: won });
  spendEnergy(app.team, app.lineupUsed, { routes: s.hc.routes, carrier: r.kind === "run" ? "RB" : r.catcher ? s.byId[r.catcher].label : null, hurry: call.tempo === "hurry" });
  const grade = app.grader.result();
  const fb = explain(play, entry, grade);
  app.fb = fb;
  app.lastCall = call;
  app.called += 1;
  app.stats.plays += 1;
  if (r.kind === "run") app.stats.runs += 1;
  if (won) app.stats.wins += 1;
  app.stats.grades.push(fb.letter);
  app.seen.push({ vs: `${call.personnel} · ${formationWord(app.install.id, call.formation)}:`, text: `${fb.defense.personnel.split(" ")[0]}, ${fb.defense.coverage}${fb.defense.rushers ? `, ${fb.defense.rushers} rushed` : ""}` });
  app.phase = "result";
  els.skip.hidden = true;
  events.emit(r.kind === "sack" ? EV.SACK : EV.WHISTLE, { phase: "dead" });
  events.emit(EV.PHASE, { from: "live", to: "dead", phase: "dead" });
  // The crowd answers the play (sound-wiring.js); giving the ball away is booed like an interception.
  events.emit(EV.RESULT, { kind: entry.turnover && !entry.td ? "int" : r.kind, yards: entry.gained, td: !!entry.td, firstDown: !!entry.firstDown, turnover: !!entry.turnover, phase: "dead" });
  if (entry.td || entry.gained >= 20) cheer.level = 1;
  const next = d.over ? d.over.note : `${downText(d)} at ${spotText(d.los)}`;
  const note = entry.clockEvent === "twoMinute" ? "Two-minute warning. " : entry.clockEvent === "quarter" ? `End of the quarter. ` : "";
  renderResult(els.result, fb, { next, clock: `${note}Q${d.quarter} ${clockText(d.clock)} · ${d.running ? "clock running" : "clock stopped"}`, button: d.over ? "Drive summary" : "Next call" }, nextDown);
  els.result.hidden = false;
  renderBug(els.bug, app.theme, d, true);
}

function nextDown() {
  if (app.phase !== "result") return;
  if (app.drive.over) endDrive();
  else openSheet();
}

function kick(kind) {
  if (app.phase !== "sheet" || app.drive.down !== 4) return;
  const d = app.drive;
  if (kind === "fg") kickFieldGoal(d, app.game.dice);
  else punt(d, app.game.dice);
  audio.sfx("whistle");
  if (d.over.kind === "fg") audio.react("firstDown", { offenseHome: true });
  endDrive();
}

function endDrive() {
  const d = app.drive;
  els.result.hidden = true;
  els.stage.classList.add("live");
  els.skip.hidden = true;
  renderBug(els.bug, app.theme, d, false);
  const answer = finishDrive(app.game, d);
  const go = () => {
    closeOverlay();
    if (app.game.over) endGame();
    else nextDrive();
  };
  app.phase = "overlay";
  showOverlay(driveEndCard(app.game, d, answer, go), go);
}

function endGame() {
  const st = app.stats;
  const counts = ["A", "B", "C", "D"].map((g) => `${st.grades.filter((x) => x === g).length}${g}`).join(" ");
  const again = () => {
    closeOverlay();
    app.rerun += 1;
    startGame();
  };
  app.phase = "overlay";
  showOverlay(gameEndCard(app.game, { plays: st.plays, runs: st.runs, success: st.plays ? st.wins / st.plays : 0, grades: counts }, { again, book: pickBook }), again);
}

// ---------------------------------------------------------------- overlays

function showOverlay(node, onEnter) {
  clear(els.overlay).append(node);
  els.overlay.hidden = false;
  app.onEnter = onEnter || null;
}

function closeOverlay() {
  els.overlay.hidden = true;
  clear(els.overlay);
  app.onEnter = null;
}

function pickBook() {
  app.picking = true;
  showOverlay(
    pickCard(bookId(), (id) => {
      prefs.playbook = id;
      savePrefs();
      app.picking = false;
      closeOverlay();
      app.rerun = 0;
      startGame();
      if (!prefs.seenHelp) {
        prefs.seenHelp = true;
        savePrefs();
        showHelp();
      }
    }),
    null
  );
}

function showHelp() {
  const back = els.overlay.hidden ? null : [...els.overlay.childNodes];
  const backEnter = app.onEnter;
  const close = () => {
    if (back && back.length) {
      clear(els.overlay).append(...back);
      app.onEnter = backEnter;
    } else closeOverlay();
  };
  showOverlay(helpCard(close), close);
}

function showMenu() {
  if (!app.game) return;
  showOverlay(
    menuCard(app.install.book.displayName, {
      resume: closeOverlay,
      restart() {
        closeOverlay();
        startGame();
      },
      book: pickBook,
      help: showHelp,
    }),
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
  refreshSheet();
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

function skipAhead() {
  if (app.phase === "radio") {
    app.pre.skip();
    toLine();
  } else if (app.phase === "play") {
    for (let i = 0; i < 4000 && !app.play.tick(); i++);
    fieldSounds();
    whistle();
    if (app.film) skipAhead();
  } else if (app.phase === "film") {
    for (let i = 0; i < 2000 && !app.film.step(DT); i++);
    showResult();
  }
}

function onKey(ev) {
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  audio.unlock();
  const key = ev.key;
  const low = key.length === 1 ? key.toLowerCase() : key;
  if (!els.overlay.hidden) {
    if (app.picking && /^[1-5]$/.test(key)) els.overlay.querySelectorAll(".pb-card")[Number(key) - 1].click();
    else if ((key === "Enter" || key === " ") && app.onEnter) {
      ev.preventDefault();
      app.onEnter();
    } else if (key === "Escape" && !app.picking && app.onEnter) app.onEnter();
    return;
  }
  if (low === "v") return toggleView();
  if (low === "m") {
    prefs.sound = prefs.sound === false;
    savePrefs();
    return syncSound();
  }
  if (key === "?") return showHelp();
  if (key === "Escape") return app.subs ? sheetHandlers.subs() : showMenu();
  if (app.phase === "radio" || app.phase === "play" || app.phase === "film") {
    if (key === "Enter" || key === " ") {
      ev.preventDefault();
      skipAhead();
    }
    return;
  }
  if (app.phase === "result") {
    if (key === "Enter" || key === " ") {
      ev.preventDefault();
      nextDown();
    }
    return;
  }
  if (app.phase !== "sheet") return;
  if (key.startsWith("Arrow") || key === "Tab" || key === " ") ev.preventDefault();
  if (app.subs) {
    const slots = slotsOf(app.call.formation);
    if (key === "ArrowLeft" || key === "ArrowRight") app.subs.idx = (app.subs.idx + (key === "ArrowRight" ? 1 : -1) + slots.length) % slots.length;
    else if (key === "ArrowUp" || key === "ArrowDown") cycleSlot(app.team, app.call.formation, slots[app.subs.idx].label, key === "ArrowDown" ? 1 : -1);
    else if (low === "s" || key === "Enter") app.subs = null;
    else return;
    return refreshSheet();
  }
  if (key === "Enter") return send();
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
    return;
  }
  const q = QUICK_KEYS.indexOf(low);
  if (q >= 0 && app.quick[q]) return sheetHandlers.quick(app.quick[q].key);
  if (low === "f") return setCall({ dir: -app.call.dir });
  if (low === "c") return sheetHandlers.tempo();
  if (low === "s") return sheetHandlers.subs();
  if (low === "o") return sheetHandlers.timeout();
  if (low === "p") return kick("punt");
  if (low === "k") return kick("fg");
}

function toggleView() {
  app.cam.mode = app.cam.mode === "all22" ? "broadcast" : "all22";
  els.view.textContent = app.cam.mode === "all22" ? "Broadcast" : "All-22";
}

window.addEventListener("keydown", onKey);
window.addEventListener("pointerdown", () => audio.unlock(), { passive: true });
els.sound.addEventListener("click", () => {
  prefs.sound = prefs.sound === false;
  savePrefs();
  syncSound();
});
els.view.addEventListener("click", toggleView);
$("[data-help]").addEventListener("click", showHelp);
$("[data-menu]").addEventListener("click", showMenu);
new ResizeObserver(() => {
  const r = els.stage.getBoundingClientRect();
  if (Math.round(r.width) !== Math.round(app.W) || Math.round(r.height) !== Math.round(app.H)) resize();
}).observe(els.stage);

// ---------------------------------------------------------------- loop

// The sheet's camera: high over the formation, with the picture pushed up and
// left of the sheet and the scouting panel.
function sheetGoal(state) {
  const fov = 46;
  const back = 20;
  const z = 50;
  const dist = Math.hypot(back, z);
  const pxPerYd = app.H / (2 * dist * Math.tan((fov * Math.PI) / 360));
  const sheetH = els.sheet.offsetHeight || app.H * 0.45;
  const scoutW = app.W > 900 ? els.scout.offsetWidth + 12 : 0;
  const x = CENTER_X + scoutW / 2 / pxPerYd;
  const lookY = state.los + 4.5 - ((sheetH / 2 / pxPerYd) * dist) / z;
  return { x, y: lookY - back, z, lx: x, ly: lookY, lz: 0, fov };
}

// Where the score bug and the scouting panel sit on the canvas, so route art stays clear of them.
function hudRects(live) {
  const base = els.stage.getBoundingClientRect();
  return [els.bug, live ? null : els.scout].filter(Boolean).map((el) => {
    const r = el.getBoundingClientRect();
    return { x0: r.left - base.left, x1: r.right - base.left, y1: r.bottom - base.top };
  });
}

let last = performance.now();
let acc = 0;
let snapCam = true;
let overlayFrames = 0;
function frame(now) {
  const dtReal = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!document.hidden) adaptQuality(dtReal * 1000);
  if (app.phase === "radio") {
    if (app.pre.step(dtReal)) toLine();
    app.grader.step();
  } else if (app.phase === "play") {
    if (app.cadence !== null && (app.cadence -= dtReal) <= 0) {
      app.cadence = null;
      events.emit(EV.HUT, { text: "Hut!", n: 1, playClock: null, phase: "presnap" });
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
    acc += dtReal;
    let done = false;
    while (acc >= DT && !done) {
      done = app.film.step(DT);
      acc -= DT;
    }
    if (done) {
      acc = 0;
      audio.sfx("hit");
      showResult();
    }
  }
  const live = app.play && app.phase !== "sheet";
  const state = live ? app.play.state : app.preview;
  // Behind an overlay the picture holds still: paint it a few times, then rest.
  overlayFrames = els.overlay.hidden ? 0 : overlayFrames + 1;
  if (overlayFrames > 20) return void requestAnimationFrame(frame);
  if (state && app.theme) {
    // QB1's broadcast look: figures a little larger than life, the camera as close as the play allows.
    const figScale = app.cam.mode === "all22" ? 1 : 1.25;
    const goal = live ? cameraGoal(app.cam, state, app.W / app.H, false, { figScale }) : sheetGoal(state);
    easeCamera(app.cam, goal, dtReal, snapCam);
    snapCam = false;
    const dead = state.phase === "dead" && app.phase === "result";
    const hud = hudRects(live);
    // At the line the offense's routes show, as in QB1; the defense is read from how it lines up.
    const routes = live && state.phase === "presnap" && !isRun(state.hc.play) ? routeList(state) : null;
    const view = { aids: { readNums: false, ghost: 0 }, routes, routeNames: null, hud, hoverId: null, keyDefender: null, huddle: false, vision: null, focusId: null, knownRoutes: null, defLabels: dead, reveal: dead, tele: null, quality, theme: app.theme, replay: false, figScale };
    render(ctx, app.cam, state, view, app.W, app.H, now / 1000);
    if (!live) drawDiagram(ctx, app.cam, state, app.call, hud);
  } else {
    ctx.fillStyle = "#0d1526";
    ctx.fillRect(0, 0, app.W, app.H);
  }
  cheer.level *= 0.99;
  requestAnimationFrame(frame);
}

resize();
syncSound();
if (new URLSearchParams(location.search).has("debug")) window.hcApp = app;
if (bookId()) startGame();
else pickBook();
requestAnimationFrame(frame);
