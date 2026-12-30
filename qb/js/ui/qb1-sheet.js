// QB1's side panel: the one-glance huddle sheet and the result card in
// broadcast order (grade, verdict, why, the answer). QB1 only: the shared
// cards in panels.js stay as First Person uses them.
import { h, kbd } from "./dom.js";
import { readColor } from "../render/read-colors.js";
import { CONCEPTS, DROPS, FORMATIONS, fitPlayName } from "../sim/offense.js";
import { shellLabel } from "../sim/defense.js";
import { killWord } from "../sim/audible-codes.js";
import { tierOf, playText } from "../sim/grading.js";
import { LATE } from "../sim/read-ladder.js";
import { DAILY_DRAW } from "../sim/game.js";
import { snapPlayName } from "../app/snap-flow.js";
import { codesBlock, everyThrowTable, filmRoom, readCard, routeName, scoreText, situationLine, weatherLabel } from "./panels.js";
import { momentSheetTag } from "./daily-moment-sheet.js";

const fold = (key, title, ...body) => h("details", { class: "fold", dataset: { fold: key } }, h("summary", {}, h("span", {}, title)), ...body);
const routeOf = (p) => (p.route ? p.route.name : routeName(p.routeKey));
const secs = (t) => `${t.toFixed(2)} s`;
const conceptLabel = (s, k) => fitPlayName((s.book && s.book.conceptNames && s.book.conceptNames[k]) || CONCEPTS[k].name, { formation: s.formation });

export const plainWeather = (w) => weatherLabel(w).replace(/^[^\p{L}]+/u, "");

// ------------------------------------------------------------------ huddle

function callWords(app) {
  const { state } = app;
  const gloss = h("div", { class: "gloss", text: state.headsetCut ? "The headset cut out. You have the formation and concept, but no protection call, no kill and no tip." : "Tap or hover a word to see what it tells you." });
  const keep = new Set(["personnel", "formation", "strength", "motion", "concept"]);
  const words = state.headsetCut ? state.call.filter((tk) => keep.has(tk.kind)) : state.call;
  const call = h(
    "div",
    { class: "call" },
    words.map((tk) => {
      const show = () => (gloss.textContent = tk.gloss);
      return h("button", { type: "button", class: `tok tok-${tk.kind}`, text: tk.text, onmouseenter: show, onfocus: show, onclick: show });
    }),
    state.headsetCut ? h("span", { class: "tok tok-cut", text: "radio cut at 15" }) : null
  );
  return [call, gloss];
}

function tendencies(app) {
  const card = readCard(app, false);
  const tend = app.scenario.tendencies;
  const top = tend.families[0];
  const hint = top ? `${top[0]} ${Math.round(top[1] * 100)}%` : "";
  return fold("tendencies", ["Their tendencies here", hint ? h("small", { text: hint }) : null], [...card.children].slice(1));
}

// Before he has given the call back, the sheet keeps the play to itself.
function hiddenPlay(app) {
  const { state, scenario, game } = app;
  const sit = situationLine({ ...scenario, down: state.down, togo: state.togo, los: state.los }, game);
  const wrist = app.wristband && !app.wristband.found;
  const asking = app.flow && app.flow.stage === "recall";
  return h(
    "div",
    { class: "card sheet" },
    h("div", { class: "sheet-head" }, momentSheetTag(app), h("h3", { text: wrist ? "Wristband" : "Recall" }), h("h2", { text: wrist ? `No. ${app.wristband.num}` : `${sit.dd} on ${sit.spot.toLowerCase()}` })),
    h("p", { class: "sheet-why", text: wrist ? (asking ? "Find that number on your wristband." : "Listen for your number, then find it on your wristband.") : asking ? "The radio's quiet. Relay the call from memory, in order." : "Listen closely. When the radio goes quiet, you relay the call from memory." }),
    h("div", { class: "sheet-folds" }, tendencies(app))
  );
}

export function huddleSheet(app, { touch = false } = {}) {
  const { state, scenario, game } = app;
  if (app.huddle && ((app.wristband && !app.wristband.found) || (app.recall && !app.recall.done))) return hiddenPlay(app);
  const c = CONCEPTS[state.concept];
  const f = FORMATIONS[state.formation];
  const sit = situationLine({ ...scenario, down: state.down, togo: state.togo, los: state.los }, game);
  const over = scenario && scenario.isTwoPt ? "2-Pt Try from the 2" : game.mode === "daily" && scenario.score !== undefined ? scoreText(scenario) : `${sit.dd} on ${sit.spot.toLowerCase()}`;
  const reads = state.reads.map((r) => {
    const p = state.byId[r.id];
    return h("li", {}, h("span", { class: "n", vars: { "--c": readColor(r.n) }, text: String(r.n) }), h("b", { text: p.label }), h("span", { class: "sheet-route", text: routeOf(p) }), state.hotId === r.id ? h("span", { class: "sheet-hot", text: "hot" }) : null);
  });
  let codes = null;
  if (!state.headsetCut) {
    const block = codesBlock(state);
    const kw = killWord(state.book && state.book.id);
    const to = state.killConcept && !state.killed ? conceptLabel(state, state.killConcept) : "the second play";
    block.firstChild.replaceChildren(h("b", { text: `“${kw}, ${kw.toLowerCase()}”` }), " ", ...(touch ? [] : [kbd("K")]), ` flips to ${to}`);
    codes = fold("codes", ["Kill and audible codes", h("small", { text: `${kw} → ${to}` })], block);
  }
  return h(
    "div",
    { class: "card sheet" },
    h("div", { class: "sheet-head" }, momentSheetTag(app), h("h3", { text: over }), h("h2", { text: snapPlayName(state, scenario) }), h("div", { class: "sub", text: `${f.name} ${state.dir > 0 ? "Right" : "Left"} · ${DROPS[state.dropKey].name}` })),
    reads.length ? h("ol", { class: "reads sheet-reads", "aria-label": "Reads" }, reads) : null,
    c.keyNote ? h("p", { class: "sheet-key", text: c.keyNote }) : null,
    !state.headsetCut && scenario.tip ? h("div", { class: "tip sheet-tip" }, h("b", { text: "Coach" }), h("span", { text: scenario.tip })) : null,
    h("div", { class: "sheet-folds" }, codes, fold("call", state.headsetCut ? "The call (cut off)" : "What each word means", callWords(app)), tendencies(app))
  );
}

// ------------------------------------------------------------------ result

const OUTCOME = { complete: "Complete", incomplete: "Incomplete", int: "Intercepted", sack: "Sacked", scramble: "Scramble", run: "Run", delay: "Delay of game" };

// Whole yards, never rounding a gain short of the sticks up to them.
export function shownYards(entry, togo = entry.scenario && entry.scenario.togo) {
  const y = entry.result.yards || 0;
  const n = Math.round(y);
  return !entry.firstDown && !entry.result.td && Number.isFinite(togo) && y > 0 && y < togo && n >= Math.round(togo) ? Math.floor(y) : n;
}

export function outcomeText(entry) {
  const r = entry.result;
  if (entry.twoPt) return entry.twoPt.good ? "2-Pt Good" : "2-Pt No Good";
  return r.td ? "Touchdown" : OUTCOME[r.kind] || r.kind;
}

export function yardsText(entry, togo) {
  const r = entry.result;
  if (r.kind === "incomplete" || r.kind === "int") return "";
  const n = shownYards(entry, togo);
  return `${n >= 0 ? "+" : "−"}${Math.abs(n)}`;
}

// The release in the grade's own terms (grading.js rightMan): { word, tone }.
// Null where there is no timing to judge, as on a throwaway.
export function timingOf(g, ti) {
  const c = g.checks;
  if (!ti || ti.throwaway || !ti.targetId || !c || !c.timing) return null;
  switch (c.verdict) {
    case "on":
      return { word: "On time", tone: "good" };
    case "anticipation":
      return { word: "Anticipation", tone: "good" };
    case "earlyBeatSound":
    case "lateBeatSound":
      return { word: c.verdict === "earlyBeatSound" ? "A beat early, there too" : "A beat late, there too", tone: "good" };
    case "step":
      return { word: "A shade early", tone: "warn" };
    case "earlyBeat":
      return { word: "A beat early", tone: "warn" };
    case "lateBeat":
      return { word: "A beat late", tone: "warn" };
    case "early":
      return { word: "Early", tone: "bad" };
    case "lateGone":
      return { word: "Late", tone: "bad" };
    default:
      if (c.timing === "early") return { word: "Early", tone: "bad" };
      if (c.timing === "late") return c.lateBy > LATE ? { word: "Late", tone: "bad" } : { word: "A hair late", tone: "warn" };
      return { word: "On time", tone: "good" };
  }
}

const wordsOf = (t) => new Set(String(t).toLowerCase().match(/[a-z0-9']{3,}/g) || []);
// The card's notes, less any that only say again what the reason said.
export function distinctNotes(g) {
  const said = wordsOf(g.why || "");
  const seen = new Set();
  return (g.notes || []).filter((n) => {
    if (!n || seen.has(n)) return false;
    seen.add(n);
    const w = [...wordsOf(n)];
    return !w.length || w.filter((x) => said.has(x)).length / w.length < 0.8;
  });
}

function yourSide(state, entry) {
  const g = entry.grade;
  const ti = state.throwInfo;
  const tgt = ti && ti.targetId && !ti.throwaway ? state.byId[ti.targetId] : null;
  const timing = timingOf(g, ti);
  const what = tgt ? [h("b", { text: tgt.label }), ` ${routeOf(tgt)}`] : h("b", { text: ti ? "Throwaway" : entry.result.kind === "run" ? "Handoff" : outcomeText(entry) });
  return h(
    "div",
    { class: "vs-side" },
    h("h3", { text: "You" }),
    h("div", { class: "vs-who" }, what),
    // When he pressed throw, as the grade and the answer time it.
    ti ? h("div", { class: `vs-when ${timing ? timing.tone : ""}` }, h("span", { text: secs(ti.commandT ?? ti.t) }), timing ? h("em", { text: timing.word }) : null) : null
  );
}

// The answer, in the shared card's words without the throw type QB1 picks for him.
function answerSide(g) {
  const b = g.best;
  if (!b) return null;
  const worth = g.answerWorth !== null && g.answerWorth !== undefined;
  const under = b.under ? ` ${b.under}` : "";
  const who = (x) => [h("b", { text: x.label }), ` ${x.route}`];
  if (b.none) {
    return h("div", { class: "vs-side answer" }, h("h3", { text: `No good answer${under}` }), b.id ? [h("div", { class: "vs-lead", text: "The best of what was left" }), h("div", { class: "vs-who" }, who(b)), h("div", { class: "vs-when", text: secs(b.t) })] : h("div", { class: "vs-lead", text: "The answer key found no throw to study." }));
  }
  const title = !b.simulated ? "The read" : b.second ? `The answers${under}` : `The answer${under}`;
  return h(
    "div",
    { class: "vs-side answer" },
    h("h3", {}, title, worth && b.simulated && !b.second ? h("span", { text: ` ${playText(g.answerWorth)}` }) : null),
    b.calls ? h("div", { class: "vs-lead", text: `${b.calls}, then` }) : null,
    h("div", { class: "vs-who" }, who(b)),
    b.simulated ? h("div", { class: "vs-when good" }, h("span", { text: secs(b.t) }), b.second ? h("em", { text: playText(g.answerWorth) }) : null) : null,
    b.second ? [h("div", { class: "vs-who" }, "or ", who(b.second)), h("div", { class: "vs-when good" }, h("span", { text: secs(b.second.t) }), h("em", { text: playText(b.second.worth) }))] : null
  );
}

const unmark = (el) => {
  for (const cell of el.querySelectorAll("td:last-child, .film-row > span")) {
    const last = cell.lastChild;
    if (last && last.nodeType === 3 && last.textContent.includes("\u{1F3C8}")) {
      last.textContent = last.textContent.replace(" \u{1F3C8}", "");
      cell.parentElement.classList.add("mine");
      cell.parentElement.title = "Your throw";
    }
  }
  return el;
};

export function gradeCard(app, entry) {
  const g = entry.grade;
  const state = app.state;
  const tier = tierOf(g.play);
  const ti = state.throwInfo;
  const notes = distinctNotes(g);
  const b = g.best || {};
  const more = [b.snapMoved, b.waited, b.called, ...notes].filter(Boolean);
  const yds = yardsText(entry, app.game && app.game.mode === "situation" ? null : state.togo);
  const tgt = ti && ti.targetId && entry.result.kind !== "sack" ? state.byId[ti.targetId] : null;
  const answer = answerSide(g);
  return h(
    "div",
    { class: `card sheet grade-card g-${tier}` },
    h(
      "div",
      { class: "gc-head" },
      h("b", { class: `gc-grade g-${tier}`, title: g.play === null ? "Not graded" : "Play grade, −2 to +2", text: playText(g.play) }),
      h("div", { class: "gc-verdict" }, h("h2", { text: g.label || "Result" }), h("div", { class: "gc-outcome" }, [outcomeText(entry), tgt && tgt.label, yds, entry.firstDown && !state.result.td && !entry.twoPt ? "1st down" : null].filter(Boolean).join(" · ")))
    ),
    g.why ? h("p", { class: "sheet-why", text: g.why }) : null,
    answer || ti ? h("div", { class: `vs${answer ? "" : " solo"}` }, yourSide(state, entry), answer) : null,
    more.length ? h("ul", { class: "notes gc-notes" }, more.slice(0, 5).map((n) => h("li", { text: n }))) : null,
    h(
      "div",
      { class: "sheet-folds" },
      fold("coverage", ["Coverage", h("small", { text: g.coverage })], h("p", { class: "sub", text: `${g.disguised ? `They showed ${shellLabel(g.shown).toLowerCase()} and rotated. ` : ""}${g.coverageBlurb || ""}` }), entry.keyLine ? h("p", { class: "sub", text: entry.keyLine }) : null),
      g.everyThrow ? fold("every", "Every throw: the odds for each receiver", unmark(everyThrowTable(g, state))) : null,
      ti && ti.readSnapshot ? fold("film", "Film room: how open each man was", unmark(filmRoom(ti, g))) : null
    )
  );
}

// SIM-3: the engine's "protect" only undoes a man he kept in himself.
export function protectChoice(s, p, called) {
  if (!(p.pos === "RB" || p.pos === "TE" || p.pos === "FB") || s.maxProtect) return null;
  if (p.routeKey !== "block") return "Keep him in to block";
  return s.keptIn && s.keptIn[p.id] && called !== "block" ? "Release into his route" : null;
}

// ------------------------------------------------------------------ resume

// A Daily left partway: what the end screen and the comparison need of each
// finished snap.
export function keepDaily(game) {
  if (!game || game.mode !== "daily" || game.over || !game.snaps.length || game.snaps.length !== game.index) return null;
  return {
    dateKey: game.options.dateKey,
    draw: DAILY_DRAW,
    playbook: game.options.playbook,
    total: game.total,
    stats: { ...game.stats },
    snaps: game.snaps.map((x) => ({
      concept: x.concept,
      playName: x.playName,
      coverage: x.coverage,
      firstDown: !!x.firstDown,
      tendency: x.tendency,
      scenario: { down: x.scenario.down, togo: x.scenario.togo, los: x.scenario.los },
      result: { kind: x.result.kind, yards: x.result.yards, td: !!x.result.td },
      grade: { play: x.grade.play, ceiling: x.grade.ceiling, label: x.grade.label, why: x.grade.why, coverage: x.grade.coverage },
    })),
  };
}

export function keptDaily(prefs, dateKey, playbook) {
  const k = prefs && prefs.resume;
  if (!k || k.draw !== DAILY_DRAW || k.dateKey !== dateKey || k.playbook !== playbook || !k.stats || !Array.isArray(k.snaps)) return null;
  if (!k.snaps.length || k.snaps.length >= k.total || k.snaps.some((x) => !x || !x.grade || !x.result || !x.scenario)) return null;
  return k;
}
