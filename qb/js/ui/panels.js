import { h, kbd } from "./dom.js";
import { readColor } from "../render/read-colors.js";
import { CONCEPTS, DROPS, FORMATIONS, fitPlayName } from "../sim/offense.js";
import { PLAYBOOKS } from "../sim/playbooks.js";
import { FAMILY_NAMES, shellLabel } from "../sim/defense.js";
import { downLabel, describeSpot } from "../sim/field.js";
import { killWord, codeFor } from "../sim/audible-codes.js";
import { tierOf, playText, TIER_COLOR, filmRead } from "../sim/grading.js";

const FAMILY_COLORS = ["#2f8f5b", "#4fb37c", "#8fd3a8", "#c9e9d4", "#e4f4ea"];

export function situationLine(sc, game) {
  const dd = `${downLabel(sc.down)} & ${sc.los + sc.togo >= 100 ? "Goal" : Math.max(1, Math.round(sc.togo))}`;
  const spot = describeSpot(sc.los);
  return { dd, spot: spot.charAt(0).toUpperCase() + spot.slice(1), extra: game.mode === "daily" ? `${sc.quarter} ${sc.clock}` : null };
}

// "14 mph in your face", "9 mph, left to right"...
export function weatherLabel(w) {
  if (!w) return "";
  const icon = { clear: "", wind: "\u{1F32C}\uFE0F", rain: "\u{1F327}\uFE0F", snow: "\u2744\uFE0F" }[w.kind] || "";
  const name = { clear: "Clear", wind: "Windy", rain: "Rain", snow: "Snow" }[w.kind];
  if (w.mph < 5) return `${icon} ${name}`.trim();
  const { x, y } = w.wind;
  let dir;
  if (Math.abs(y) >= Math.abs(x)) dir = y > 0 ? "at your back" : "in your face";
  else dir = x > 0 ? "left to right" : "right to left";
  return `${icon} ${name}, ${w.mph} mph ${dir}`.trim();
}

function scoreText(sc) {
  const s = sc.score;
  const q = { Q1: "1st", Q2: "2nd", Q3: "3rd", Q4: "4th" }[sc.quarter] || "";
  if (s === 0) return `Tied, ${sc.clock} left in the ${q}`;
  return `${s > 0 ? "Up" : "Down"} ${Math.abs(s)}, ${sc.clock} left in the ${q}`;
}

const conceptLabel = (state, key) => fitPlayName((state && state.book && state.book.conceptNames && state.book.conceptNames[key]) || CONCEPTS[key].name, { formation: state && state.formation });

// Fit the snap's play name to what actually runs on the field. Playbook
// builders may strip a conditional prefix (like "Shift " on gunTrips) before
// createSnap rolls motion, so recover the book's full name when the base name
// matches and let fitPlayName decide from the live snap's formation and motion.
export function snapPlayName(state, scenario) {
  if (!state || state.killed || state.audibled) return conceptLabel(state, state && state.concept);
  const motion = state.motionMan ? state.motionType : null;
  const ctx = { formation: state.formation, motion, shift: motion === "shift" };
  if (scenario && scenario.play) {
    const bookId = (state.book && state.book.id) || scenario.book;
    const book = bookId && PLAYBOOKS[bookId];
    const bookPlay = book && book.plays.find((p) => p.concept === state.concept);
    const raw = bookPlay && fitPlayName(bookPlay.name, {}) === fitPlayName(scenario.play.name, {})
      ? bookPlay.name
      : scenario.play.name;
    return fitPlayName(raw, ctx);
  }
  const raw = (state.book && state.book.conceptNames && state.book.conceptNames[state.concept]) || CONCEPTS[state.concept].name;
  return fitPlayName(raw, ctx);
}

// The headline: down and distance, the game situation, and the play.
export function situationCard(app) {
  const { state, scenario, game } = app;
  const sit = situationLine({ ...scenario, down: state.down, togo: state.togo, los: state.los }, game);
  const f = FORMATIONS[state.formation];
  let context = "";
  if (game.mode === "daily" && scenario.score !== undefined) context = scoreText(scenario);
  const playLabel = snapPlayName(state, scenario);
  return h(
    "div",
    { class: "card" },
    h("h2", { text: scenario && scenario.isTwoPt ? "2-Pt Try from the 2" : `${sit.dd} on ${sit.spot.toLowerCase()}` }),
    context ? h("div", { class: "sub", text: context }) : null,
    h("div", { class: "sub" }, h("b", { text: playLabel }), ` from ${f.name} ${state.dir > 0 ? "Right" : "Left"} · ${DROPS[state.dropKey].name}${state.book ? ` · ${state.book.name}` : ""}`)
  );
}

export function callCard(app) {
  const { state, scenario } = app;
  const gloss = h("div", { class: "gloss", text: "Tap or hover a word to see what it tells you." });
  const typing = !app.callTyped;
  const call = h(
    "div",
    { class: "call" },
    state.call.map((tk, i) => {
      const el = h("span", { class: `tok tok-${tk.kind}${typing ? " typing" : ""}`, text: tk.text, tabindex: "0" });
      if (typing) el.style.animationDelay = `${i * 0.12}s`;
      const show = () => (gloss.textContent = tk.gloss);
      el.addEventListener("mouseenter", show);
      el.addEventListener("focus", show);
      el.addEventListener("click", show);
      return el;
    })
  );
  app.callTyped = true;
  let body = [call, gloss];
  if (state.headsetCut) {
    const keep = new Set(["personnel", "formation", "strength", "motion", "concept"]);
    body = [
      h("div", { class: "call" }, state.call.filter((tk) => keep.has(tk.kind)).map((tk) => h("span", { class: `tok tok-${tk.kind}`, text: tk.text })), h("span", { class: "tok tok-cut", text: "radio cut at 15" })),
      h("div", { class: "gloss", text: "The headset cut out. You have the formation and concept, but no protection call, no kill and no tip." }),
    ];
  }
  if (!state.headsetCut) body.push(codesBlock(state));
  if (app.recall && app.huddle && app.recall.hidden) body = [h("div", { class: "gloss", text: "The radio's quiet. Relay the call from memory with the words under the field." })];
  else if (app.wristband && !app.wristband.found && app.huddle) body = [h("p", {}, "Radio: ", h("b", { text: `“Wristband ${app.wristband.num}.”` })), h("div", { class: "gloss", text: "Find it on your wristband under the field." })];
  return h("div", { class: "card" }, h("h3", { text: "The call" }), body, state.headsetCut || !scenario.tip ? null : h("div", { class: "tip" }, h("span", { text: "\u{1F3A7}" }), h("span", { text: scenario.tip })));
}

// What the defense likes here, folded away once you've seen a few snaps.
// The line vocabulary the QB carries out of the huddle: what the kill word
// does and what each check code means. At the line he only says the words.
function codesBlock(state) {
  const id = state.book && state.book.id;
  const kw = killWord(id);
  return h(
    "div",
    { class: "codes" },
    h("div", { class: "codes-kill" }, h("b", { text: `“${kw}, ${kw.toLowerCase()}”` }), state.killConcept && !state.killed ? ` (K) flips to ${conceptLabel(state, state.killConcept)}` : " (K) flips to the second play"),
    h("ul", { class: "codes-list", "aria-label": "Audible codes" }, (state.audibles || []).map((k, i) => h("li", {}, kbd(String(i + 1)), h("b", { text: codeFor(id, k) || "?" }), h("span", { text: conceptLabel(state, k) }))))
  );
}

export function readCard(app, open) {
  const { state, scenario } = app;
  const tend = scenario.tendencies;
  const famBar = h("div", { class: "bar" }, tend.families.slice(0, 5).map(([, p], i) => h("i", { style: { width: `${p * 100}%`, background: FAMILY_COLORS[i] } })));
  const famLegend = h("div", { class: "legend" }, tend.families.slice(0, 3).map(([n, p], i) => h("span", { vars: { "--c": FAMILY_COLORS[i] } }, `${n} `, h("b", { text: `${Math.round(p * 100)}%` }))));
  const rushBar = h("div", { class: "bar" }, h("i", { style: { width: `${tend.blitz * 100}%`, background: "#e0483e" } }), h("i", { style: { width: `${tend.sim * 100}%`, background: "#e0a43e" } }), h("i", { style: { width: `${tend.normal * 100}%`, background: "#7d8799" } }));
  const rushLegend = h("div", { class: "legend" }, h("span", { vars: { "--c": "#e0483e" } }, "Blitz ", h("b", { text: `${Math.round(tend.blitz * 100)}%` })), h("span", { vars: { "--c": "#e0a43e" } }, "Sim ", h("b", { text: `${Math.round(tend.sim * 100)}%` })), h("span", { vars: { "--c": "#7d8799" } }, "Four-man ", h("b", { text: `${Math.round(tend.normal * 100)}%` })));
  return h(
    "details",
    { class: "card", open: open || null },
    h("summary", {}, h("h3", { text: "Their tendencies here" })),
    h("div", { class: "sub", text: "Coverage" }),
    famBar,
    famLegend,
    h("div", { class: "sub", text: "Pass rush" }),
    rushBar,
    rushLegend,
    runCredLine(state)
  );
}

function runCredLine(state) {
  const fam = CONCEPTS[state.concept].family;
  if (fam !== "playaction" && fam !== "rpo" && fam !== "run") return null;
  const v = state.runCred;
  const word = v > 0.7 ? "hot: linebackers will bite on the fake" : v > 0.45 ? "honest" : "cold: they'll sit on the pass";
  return h("p", { class: "sub" }, h("b", { text: "Run game: " }), word);
}

export function progressionCard(app) {
  const { state } = app;
  const c = CONCEPTS[state.concept];
  const label = conceptLabel(state, state.concept);
  if (!state.reads.length) return h("div", { class: "card" }, h("h3", { text: label }), h("p", { text: c.keyNote }));
  const items = state.reads.map((r) => {
    const p = state.byId[r.id];
    return h("li", {}, h("span", { class: "n", vars: { "--c": readColor(r.n) }, text: String(r.n) }), h("span", {}, h("b", { text: p.label }), ` ${p.route ? p.route.name : routeName(p.routeKey)}`), state.hotId === r.id ? h("span", { class: "muted", text: "hot" }) : null);
  });
  return h("div", { class: "card" }, h("h3", { text: `Reads: ${label}` }), h("p", { class: "sub", text: c.keyNote }), h("ul", { class: "reads" }, items));
}

export function routeName(key) {
  const map = { go: "Go", fade: "Fade", seam: "Seam", bendSeam: "Seam", slant: "Slant", quickOut: "Quick out", out: "Out", sail: "Sail", hitch: "Hitch", curl: "Curl", comeback: "Comeback", dig: "Dig", daggerDig: "Dig", shallow: "Shallow", meshHigh: "Mesh", meshLow: "Mesh", post: "Post", corner: "Corner", flat: "Flat", arrow: "Arrow", stick: "Stick", stickOut: "Stick", snag: "Snag", wheel: "Wheel", swing: "Swing", checkdown: "Checkdown", angle: "Angle", deepCross: "Cross", basic: "Dig", outUp: "Out & up", sluggo: "Slant-go", speedOut: "Speed out", whip: "Whip", block: "Block", glance: "Glance", bubble: "Bubble", stalk: "Stalk", mesh: "Mesh" };
  return map[key] || key;
}

// Relaying the call to the huddle, in the dock under the field.
export function recallBlock(app) {
  const rc = app.recall;
  return h(
    "div",
    { class: "relay" },
    h("div", { class: "call" }, rc.words.slice(0, rc.picked).map((w) => h("span", { class: "tok tok-formation", text: w })), rc.picked < rc.words.length ? h("span", { class: "tok tok-cut", text: "…" }) : null),
    h("div", { class: "recall-tiles" }, rc.shuffled.filter((e) => !e.used).map((e) => h("button", { class: "btn tile", type: "button", text: e.w, onclick: () => app.recallPick(e) }))),
    h("div", { class: "gloss", text: rc.strikes ? `${rc.strikes} wrong word${rc.strikes > 1 ? "s" : ""}. One more and someone lines up wrong.` : "Relay the call in order. Two wrong words bust an assignment." })
  );
}

export function wristBlock(app) {
  const wb = app.wristband;
  return h(
    "div",
    { class: "relay" },
    h("p", {}, "Radio: ", h("b", { text: `“Wristband ${wb.num}.”` })),
    h("div", { class: "wristband" }, wb.rows.map((r) => h("button", { class: "btn tile", type: "button", onclick: () => app.wristPick(r) }, h("b", { text: String(r.num) }), ` ${r.name}`))),
    h("div", { class: "gloss", text: "Find the number on your wristband." })
  );
}

// The key's word for each read. A "C" read is clearly worse by the key's
// value (grading.js), which isn't the same as covered: a checkdown caught
// every time is worth less, not covered.
// (The card's own words for them: "The answer", "A sound read".)
// ("L": the best read of a key with no answer, the best of what was left.)
const GRADE_TEXT = { B: "answer", A: "sound", T: "trap", L: "best left" };
const gradeWord = (r) => GRADE_TEXT[r.grade] || (r.int >= 0.3 ? "risky" : "worth less");

export function resultCard(app, entry) {
  const g = entry.grade;
  const state = app.state;
  const color = TIER_COLOR[tierOf(g.play)];
  const ti = state.throwInfo;
  const best = !g.best
    ? null
    : g.best.none
      ? // A key made at the line with no answer (grading.js noAnswer): the box says so and names the best of what was left.
        h(
          "div",
          { class: "callout good" },
          h("b", { text: `No good answer${g.best.under ? ` ${g.best.under}` : ""}. ` }),
          `${g.best.id ? `The best of what was left: ${g.best.label} on the ${g.best.route.toLowerCase()}, ${g.best.type}, at ${g.best.t.toFixed(2)} s.` : "The answer key found no throw to study."}${g.best.called ? ` ${g.best.called}` : ""}`
        )
      : h(
          "div",
          { class: "callout good" },
          // (A key made under his calls at the line says which: "The answer after the kill (+0.5): …". With two
          // answers, each carries its own worth: "The answers after the kill: Z on the slant … (0.0), or X on the slant … (+0.5).")
          h("b", { text: !g.best.simulated ? "The read: " : g.best.second ? `The answers${g.best.under ? ` ${g.best.under}` : ""}: ` : `The answer${g.best.under ? ` ${g.best.under}` : ""}${g.answerWorth !== null && g.answerWorth !== undefined ? ` (${playText(g.answerWorth)})` : ""}: ` }),
          // A key worked out under protection calls leads with them (grading.js callsText).
          g.best.simulated
            ? `${g.best.calls ? `${g.best.calls}, then ` : ""}${g.best.label} on the ${g.best.route.toLowerCase()}, ${g.best.type}, at ${g.best.t.toFixed(2)} s${g.best.second ? ` (${playText(g.answerWorth)}), or ${g.best.second.label} on the ${g.best.second.route.toLowerCase()}, ${g.best.second.type}, at ${g.best.second.t.toFixed(2)} s (${playText(g.best.second.worth)})` : ""}.${g.best.snapMoved ? ` ${g.best.snapMoved}` : ""}${g.best.waited ? ` ${g.best.waited}` : ""}${g.best.called ? ` ${g.best.called}` : ""}`
            : `${g.best.label} on the ${g.best.route.toLowerCase()}.`
        );
  return h(
    "div",
    { class: "card" },
    h("span", { class: "tag", vars: { "--c": color }, text: g.label || "Result" }),
    h("div", { class: "result-score" }, h("b", { text: playText(g.play) }), h("span", { class: "muted", text: g.play === null ? "not graded" : "play grade, \u22122 to +2" })),
    h("p", { text: g.why }),
    h("p", { class: "sub", text: g.notes[0] || "" }),
    g.timeToThrow ? h("p", { class: "sub" }, "Time to throw (snap to release) ", h("b", { text: `${g.timeToThrow.toFixed(2)} s`, style: { color: g.timeToThrow < 2.5 ? "var(--good)" : g.timeToThrow < 3 ? "var(--warn)" : "var(--bad)" } })) : null,
    g.notes.length > 1 ? h("ul", { class: "notes" }, g.notes.slice(1, 5).map((n) => h("li", { text: n }))) : null,
    h(
      "div",
      { class: "callout" },
      h("b", { text: `${g.coverage}. ` }),
      g.disguised ? `They showed ${shellLabel(g.shown).toLowerCase()} and rotated. ` : "",
      g.coverageBlurb,
      // The play's key defender and what he did (app/key-line.js): after the play only.
      entry.keyLine ? h("p", { class: "sub", style: { margin: "8px 0 0" }, text: entry.keyLine }) : null
    ),
    best,
    g.everyThrow ? h("details", { class: "fold" }, h("summary", { text: "Every throw: the odds for each receiver" }), everyThrowTable(g, state)) : null,
    ti && ti.readSnapshot ? h("details", { class: "fold" }, h("summary", { text: "Film room: how open each man was at release" }), filmRoom(ti, g)) : null
  );
}

function everyThrowTable(g, state) {
  const ti = state.throwInfo;
  const pct = (v) => `${Math.round(v * 100)}%`;
  return h(
    "table",
    { class: "every" },
    h("thead", {}, h("tr", {}, ["", "Catch", "Success", "Yards", "Pick", "When", ""].map((t) => h("th", { text: t })))),
    h(
      "tbody",
      {},
      g.everyThrow.map((r) =>
        h(
          "tr",
          {},
          h("td", {}, h("b", { text: r.label }), " ", h("small", { text: r.route })),
          h("td", { text: pct(r.comp) }),
          // Kept the offense on schedule (oracle.js): the first down itself on third and fourth.
          h("td", { text: pct(r.succ ?? r.conv) }),
          // Yards a throw, incompletions counted: why a deep answer leads a checkdown caught as often. (It
          // stands where the share of throws gaining 20 or more stood: the card keeps seven columns, which is
          // what first person's narrower panel holds.)
          h("td", { text: typeof r.ypa === "number" ? `${Math.round(r.ypa)}` : "" }),
          h("td", { text: pct(r.int) }),
          h("td", { text: `${r.idealT.toFixed(1)}s` }),
          h("td", {}, h("span", { class: `grade g-${r.grade}`, text: gradeWord(r) }), ti && ti.targetId === r.id ? " \u{1F3C8}" : "")
        )
      )
    )
  );
}

// How open each man was at the release: a word that means about the same
// chance of a catch on any throw, and a bar that fills a quarter for each
// word (grading.js filmRoom). Not a percent: the picture isn't a chance.
const OPEN_COLOR = { open: "#34d27b", even: "#c9d84a", tight: "#ffa53d", covered: "#ff5a4f" };
function filmRoom(ti, g) {
  // (A card graded before the film room's rows were kept is read from the picture alone.)
  const rows =
    (g && g.film) ||
    ti.readSnapshot
      .filter((s) => s.readNum)
      .sort((a, b) => a.readNum - b.readNum)
      .map((s) => ({ id: s.id, label: s.label, thrown: s.id === ti.targetId, ...filmRead(s.open, s.depth) }));
  return h(
    "div",
    { class: "film" },
    rows.map((r) => h("div", { class: "film-row" }, h("b", { text: r.label }), h("div", { class: "meter" }, h("i", { style: { width: `${Math.round(r.fill * 100)}%` }, vars: { "--c": OPEN_COLOR[r.word] } })), h("span", { class: "muted", text: `${r.word}${r.thrown ? " \u{1F3C8}" : ""}` })))
  );
}

export function receiverButtons(app, onThrow) {
  const { state } = app;
  return h(
    "div",
    { class: "receivers" },
    state.reads.map((r) => {
      const p = state.byId[r.id];
      return h("button", { class: `rcv${p.status === "blocking" ? " dim" : ""}`, vars: { "--c": readColor(r.n) }, type: "button", "data-rcv": p.id, onclick: () => onThrow(p.id) }, h("strong", {}, p.label, kbd(String(r.n))), h("small", { text: p.route ? p.route.name : routeName(p.routeKey) }));
    })
  );
}

export function keysTable() {
  const row = (keys, text) => [h("div", { class: "k" }, kbd(...keys)), h("div", { text })];
  return h(
    "div",
    { class: "keys" },
    row(["Space"], "Skip the rest of the call; snap (each press is a hut); next snap; keep it on a zone read"),
    row(["R"], "Before the snap: hear the call again. After the play: teach tape"),
    row(["K", "A"], "Kill to the second play; audible (then 1–4)"),
    row(["F", "H", "D", "P"], "Hot route (pick a receiver, then a route); hard count; dummy call; max protect"),
    row(["1", "–", "5"], "Throw to that read"),
    row(["C", "T", "G"], "Check down; throw it away; give on an RPO or zone read"),
    row(["V", "Esc", "?"], "Camera; menu; this help"),
    row(["O", "X", "N"], "Situations: timeout (or onside kick); spike; kneel"),
    row(["G", "U", "M"], "Situations: field goal; punt; hurry/huddle tempo (1 PAT / 2 two-pt after TD)"),
    row(["Click"], "A receiver: hot route at the line, throw after the snap")
  );
}

export function familyName(f) {
  return FAMILY_NAMES[f] || f;
}
