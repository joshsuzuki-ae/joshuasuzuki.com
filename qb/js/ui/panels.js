import { h, kbd } from "./dom.js";
import { readColor } from "../render/renderer.js";
import { CONCEPTS, DROPS, FORMATIONS } from "../sim/offense.js";
import { FAMILY_NAMES, shellLabel } from "../sim/defense.js";
import { downLabel, describeSpot } from "../sim/field.js";

const FAMILY_COLORS = ["#2f8f5b", "#4fb37c", "#8fd3a8", "#c9e9d4", "#e4f4ea"];

export function situationLine(sc, game) {
  const dd = `${downLabel(sc.down)} & ${sc.los + sc.togo >= 100 ? "Goal" : Math.max(1, Math.round(sc.togo))}`;
  const spot = describeSpot(sc.los);
  return { dd, spot: spot.charAt(0).toUpperCase() + spot.slice(1), extra: game.mode === "daily" ? `${sc.quarter} ${sc.clock}` : null };
}

export function fmtClock(sec) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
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

// The headline: down and distance, the game situation, and the play.
export function situationCard(app) {
  const { state, scenario, game } = app;
  const sit = situationLine({ ...scenario, down: state.down, togo: state.togo, los: state.los }, game);
  const c = CONCEPTS[state.concept];
  const f = FORMATIONS[state.formation];
  let context = "";
  if (game.mode === "daily" && scenario.score !== undefined) context = scoreText(scenario);
  else if (game.mode === "twoMinute") context = `${fmtClock(game.drive.clock)} left · need a ${game.drive.need} · ${game.drive.timeouts} timeouts`;
  else if (game.mode === "fourMinute") context = `Up 4 · ${fmtClock(game.drive.clock)} left · they have ${game.drive.defTimeouts} timeouts`;
  return h(
    "div",
    { class: "card" },
    h("h2", { text: `${sit.dd} on ${sit.spot.toLowerCase()}` }),
    context ? h("div", { class: "sub", text: context }) : null,
    h("div", { class: "sub" }, h("b", { text: scenario.play && !state.killed && !state.audibled ? scenario.play.name : c.name }), ` from ${f.name} ${state.dir > 0 ? "Right" : "Left"} · ${DROPS[state.dropKey].name}${state.book ? ` · ${state.book.name}` : ""}`)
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
  if (app.recall && app.huddle && app.recall.hidden) body = [h("div", { class: "gloss", text: "The radio's quiet. Relay the call from memory with the words under the field." })];
  else if (app.wristband && !app.wristband.found && app.huddle) body = [h("p", {}, "Radio: ", h("b", { text: `“Wristband ${app.wristband.num}.”` })), h("div", { class: "gloss", text: "Find it on your wristband under the field." })];
  return h("div", { class: "card" }, h("h3", { text: "The call" }), body, state.headsetCut || !scenario.tip ? null : h("div", { class: "tip" }, h("span", { text: "\u{1F3A7}" }), h("span", { text: scenario.tip })));
}

// What the defense likes here, folded away once you've seen a few snaps.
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
  if (!state.reads.length) return h("div", { class: "card" }, h("h3", { text: c.name }), h("p", { text: c.keyNote }));
  const items = state.reads.map((r) => {
    const p = state.byId[r.id];
    return h("li", {}, h("span", { class: "n", vars: { "--c": readColor(r.n) }, text: String(r.n) }), h("span", {}, h("b", { text: p.label }), ` ${p.route ? p.route.name : routeName(p.routeKey)}`), state.hotId === r.id ? h("span", { class: "muted", text: "hot" }) : null);
  });
  return h("div", { class: "card" }, h("h3", { text: `Reads: ${c.name}` }), h("p", { class: "sub", text: c.keyNote }), h("ul", { class: "reads" }, items));
}

export function routeName(key) {
  const map = { go: "Go", fade: "Fade", seam: "Seam", bendSeam: "Seam", slant: "Slant", quickOut: "Quick out", out: "Out", sail: "Sail", hitch: "Hitch", curl: "Curl", comeback: "Comeback", dig: "Dig", daggerDig: "Dig", shallow: "Shallow", meshHigh: "Mesh", meshLow: "Mesh", post: "Post", corner: "Corner", flat: "Flat", arrow: "Arrow", stick: "Stick", stickOut: "Stick", snag: "Snag", wheel: "Wheel", swing: "Swing", checkdown: "Check", angle: "Angle", deepCross: "Cross", basic: "Dig", outUp: "Out & up", sluggo: "Slant-go", speedOut: "Speed out", whip: "Whip", block: "Block", glance: "Glance", bubble: "Bubble", stalk: "Stalk", mesh: "Mesh" };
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

const GRADE_TEXT = { B: "best", A: "fine", C: "covered", T: "trap" };

export function resultCard(app, entry) {
  const g = entry.grade;
  const state = app.state;
  const color = g.total >= 150 ? "#22a862" : g.total >= 90 ? "#3b82f6" : g.total >= 30 ? "#c99a12" : "#d8443a";
  const p = g.parts;
  const ti = state.throwInfo;
  const part = (label, v) => h("div", { class: "part" }, h("b", { text: String(v) }), h("small", { text: label }));
  const best = g.best
    ? h(
        "div",
        { class: "callout good" },
        h("b", { text: g.best.simulated ? "The perfect 200: " : "The read: " }),
        g.best.simulated ? `${g.best.label} on the ${g.best.route.toLowerCase()}, ${g.best.type}, at ${g.best.t.toFixed(2)} s.` : `${g.best.label} on the ${g.best.route.toLowerCase()}.`
      )
    : null;
  return h(
    "div",
    { class: "card" },
    h("span", { class: "tag", vars: { "--c": color }, text: g.label || "Result" }),
    h("div", { class: "result-score" }, h("b", { text: String(g.total) }), h("span", { class: "muted", text: "/ 200" })),
    h("p", { text: g.notes[0] || "" }),
    h("div", { class: "parts" }, part("Outcome", p.outcome), part("Decision", p.decision), part("Timing", p.timing), part("Placement", p.placement)),
    p.presnap ? h("p", { class: "sub", text: `Pre-snap ${p.presnap > 0 ? "+" : ""}${p.presnap}` }) : null,
    g.timeToThrow ? h("p", { class: "sub" }, "Time to throw ", h("b", { text: `${g.timeToThrow.toFixed(2)} s`, style: { color: g.timeToThrow < 2.5 ? "var(--good)" : g.timeToThrow < 3 ? "var(--warn)" : "var(--bad)" } })) : null,
    g.notes.length > 1 ? h("ul", { class: "notes" }, g.notes.slice(1, 5).map((n) => h("li", { text: n }))) : null,
    h("div", { class: "callout" }, h("b", { text: `${g.coverage}. ` }), g.disguised ? `They showed ${shellLabel(g.shown).toLowerCase()} and rotated. ` : "", g.coverageBlurb),
    best,
    g.everyThrow ? h("details", { class: "fold" }, h("summary", { text: "Every throw: the odds for each receiver" }), everyThrowTable(g, state)) : null,
    ti && ti.readSnapshot ? h("details", { class: "fold" }, h("summary", { text: "Film room: how open each man was at release" }), filmRoom(ti)) : null
  );
}

function everyThrowTable(g, state) {
  const ti = state.throwInfo;
  const pct = (v) => `${Math.round(v * 100)}%`;
  return h(
    "table",
    { class: "every" },
    h("thead", {}, h("tr", {}, ["", "Catch", "1st", "20+", "Pick", "When", ""].map((t) => h("th", { text: t })))),
    h(
      "tbody",
      {},
      g.everyThrow.map((r) =>
        h(
          "tr",
          {},
          h("td", {}, h("b", { text: r.label }), " ", h("small", { text: r.route })),
          h("td", { text: pct(r.comp) }),
          h("td", { text: pct(r.conv) }),
          h("td", { text: pct(r.big) }),
          h("td", { text: pct(r.int) }),
          h("td", { text: `${r.idealT.toFixed(1)}s` }),
          h("td", {}, h("span", { class: `grade g-${r.grade}`, text: GRADE_TEXT[r.grade] }), ti && ti.targetId === r.id ? " \u{1F3C8}" : "")
        )
      )
    )
  );
}

function filmRoom(ti) {
  const rows = ti.readSnapshot
    .filter((s) => s.readNum)
    .sort((a, b) => a.readNum - b.readNum)
    .map((s) => {
      const pct = Math.round(Math.min(1, s.open) * 100);
      const col = s.open > 0.75 ? "#34d27b" : s.open > 0.45 ? "#ffcf3d" : "#ff5a4f";
      return h("div", { class: "film-row" }, h("b", { text: s.label }), h("div", { class: "meter" }, h("i", { style: { width: `${pct}%` }, vars: { "--c": col } })), h("span", { class: "muted", text: `${s.sep.toFixed(1)} yd${s.id === ti.targetId ? " \u{1F3C8}" : ""}` }));
    });
  return h("div", { class: "film" }, rows);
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
    row(["Space"], "Skip the rest of the call; each press at the line is a hut; hitch up in the pocket; next snap"),
    row(["R"], "Before the snap: hear the call again (free in the huddle; at the line the clock runs)"),
    row(["1", "–", "5"], "At the line: eyes on that read (his route comes up). After the snap: hold to look, release to throw; keep holding once you're on him for touch, longer for a lob"),
    row(["←", "→"], "At the line: scan the defense (Q and E too). You only see what your eyes are on"),
    row(["F"], "Hot route for the man you're looking at (then a number)"),
    row(["K", "A"], "Kill to Play 2; audible wheel (then 1–4)"),
    row(["M", "D", "H", "P"], "Motion; dummy call; hard count; max protect"),
    row(["Click"], "At the line: a receiver gets a hot route; anywhere else turns your eyes"),
    row(["Mouse"], "Your eyes. Zone defenders read them"),
    row(["Click"], "Throw to the spot: tap for a bullet, hold for touch, hold longer for a lob"),
    row(["Q", "E"], "Move your eyes through the progression"),
    row(["W", "A", "S", "D"], "Climb, slide, drift. Shift to escape"),
    row(["T", "C", "G"], "Throw it away; check it down (hold and release like a read); give on an RPO or read"),
    row(["X", "O", "U"], "Clock modes: spike; timeout; huddle instead of hurry-up"),
    row(["R", "V", "Esc"], "After the play: teach tape; camera; menu")
  );
}

export function familyName(f) {
  return FAMILY_NAMES[f] || f;
}
