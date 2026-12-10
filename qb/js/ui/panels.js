import { h, kbd } from "./dom.js";
import { readColor } from "../render/renderer.js";
import { CONCEPTS, DROPS, FORMATIONS } from "../sim/offense.js";
import { COVERAGES, FAMILY_NAMES, shellLabel } from "../sim/defense.js";
import { downLabel, describeSpot } from "../sim/field.js";

const FAMILY_COLORS = ["#2f8f5b", "#4fb37c", "#8fd3a8", "#c9e9d4", "#e4f4ea"];

export function situationLine(sc, game) {
  const dd = `${downLabel(sc.down)} & ${sc.los + sc.togo >= 100 ? "Goal" : Math.max(1, Math.round(sc.togo))}`;
  const spot = describeSpot(sc.los);
  return { dd, spot: spot.charAt(0).toUpperCase() + spot.slice(1), extra: game.mode === "daily" ? `${sc.quarter} ${sc.clock}` : null };
}

export function callCard(app) {
  const { state, scenario, game } = app;
  const sit = situationLine(scenario, game);
  const c = CONCEPTS[state.concept];
  const f = FORMATIONS[state.formation];
  const gloss = h("div", { class: "gloss", text: "Hover a word in the call to see what it tells you." });
  const call = h(
    "div",
    { class: "call" },
    state.call.map((tk, i) => {
      const el = h("span", { class: `tok tok-${tk.kind}${tk.killed ? " killed" : ""}`, text: tk.text, tabindex: "0" });
      el.style.animationDelay = app.callTyped ? "0s" : `${i * 0.22}s`;
      const show = () => (gloss.textContent = tk.gloss);
      el.addEventListener("mouseenter", show);
      el.addEventListener("focus", show);
      return el;
    })
  );
  app.callTyped = true;
  let callBlock = [call, gloss];
  if (state.headsetCut) {
    const keep = new Set(["personnel", "formation", "strength", "motion", "concept"]);
    callBlock = [
      h("div", { class: "call" }, state.call.filter((tk) => keep.has(tk.kind)).map((tk) => h("span", { class: `tok tok-${tk.kind}`, text: tk.text })), h("span", { class: "tok tok-cut", text: "— radio cut at 15 —" })),
      h("div", { class: "gloss", text: "The headset cut out at 15 seconds. You got the formation and concept, but not the protection, the kill call or the tip. No kill available, and the line will use its default slide." }),
    ];
  }
  if (app.recall && app.huddle) callBlock = [recallBlock(app)];
  else if (app.wristband && !app.wristband.found && app.huddle) callBlock = [wristBlock(app)];
  const scoreLine = game.mode === "daily" && scenario.score !== undefined ? scoreText(scenario) : game.mode === "twoMinute" ? `${fmtClock(game.drive.clock)} left · ${game.drive.timeouts} timeouts · need a ${game.drive.need}` : "";
  const tend = scenario.tendencies;
  const famBar = h("div", { class: "bar" }, tend.families.slice(0, 5).map(([, p], i) => h("i", { style: { width: `${p * 100}%`, background: FAMILY_COLORS[i] } })));
  const famLegend = h("div", { class: "legend" }, tend.families.slice(0, 3).map(([n, p], i) => h("span", { vars: { "--c": FAMILY_COLORS[i] } }, `${n} `, h("b", { text: `${Math.round(p * 100)}%` }))));
  const rushBar = h("div", { class: "bar" }, h("i", { style: { width: `${tend.blitz * 100}%`, background: "#e0483e" } }), h("i", { style: { width: `${tend.sim * 100}%`, background: "#e0a43e" } }), h("i", { style: { width: `${tend.normal * 100}%`, background: "#7d8799" } }));
  const rushLegend = h("div", { class: "legend" }, h("span", { vars: { "--c": "#e0483e" } }, "Blitz ", h("b", { text: `${Math.round(tend.blitz * 100)}%` })), h("span", { vars: { "--c": "#e0a43e" } }, "Sim pressure ", h("b", { text: `${Math.round(tend.sim * 100)}%` })), h("span", { vars: { "--c": "#7d8799" } }, "Four-man ", h("b", { text: `${Math.round(tend.normal * 100)}%` })));
  return h(
    "div",
    { class: "card" },
    h("h2", { text: `${sit.dd} on ${sit.spot.toLowerCase()}` }),
    scoreLine ? h("p", { class: "muted", text: scoreLine }) : null,
    h("h3", { text: "The call" }),
    callBlock,
    state.headsetCut ? null : h("div", { class: "tip" }, h("span", { text: "\u{1F3A7}" }), h("span", { text: scenario.tip })),
    h("h3", { text: "Their coverage here", style: { marginTop: "14px" } }),
    famBar,
    famLegend,
    h("h3", { text: "Their pass rush here", style: { marginTop: "12px" } }),
    rushBar,
    rushLegend,
    runCredLine(state),
    h("p", { class: "muted", style: { marginTop: "10px", fontSize: "13px" } }, `${f.name}: ${DROPS[state.dropKey].name} drop${DROPS[state.dropKey].hitches ? `, ${DROPS[state.dropKey].hitches} hitch${DROPS[state.dropKey].hitches > 1 ? "es" : ""}` : ""}. Beats ${c.beats}.`)
  );
}

function recallBlock(app) {
  const rc = app.recall;
  if (!rc.hidden) {
    return h("div", {}, h("div", { class: "call" }, rc.words.map((w) => h("span", { class: "tok tok-concept", text: w }))), h("div", { class: "gloss", text: "Memorize the call. In a moment it disappears and you'll relay it to the huddle word by word (Space to start now)." }));
  }
  return h(
    "div",
    {},
    h("div", { class: "call recall-built" }, rc.words.slice(0, rc.picked).map((w) => h("span", { class: "tok tok-formation", text: w })), h("span", { class: "tok tok-cut", text: rc.picked < rc.words.length ? "…" : "" })),
    h("div", { class: "recall-tiles" }, rc.shuffled.filter((e) => !e.used).map((e) => h("button", { class: "btn tile", type: "button", text: e.w, onclick: () => app.recallPick(e) }))),
    h("div", { class: "gloss", text: `Relay the call in order. ${rc.strikes ? `${rc.strikes} wrong word${rc.strikes > 1 ? "s" : ""}: one more and someone lines up wrong.` : "Two wrong words and an assignment busts."}` })
  );
}

function wristBlock(app) {
  const wb = app.wristband;
  return h(
    "div",
    {},
    h("p", {}, "Radio: ", h("b", { text: `“Wristband ${wb.num}.”` })),
    h("div", { class: "wristband" }, wb.rows.map((r) => h("button", { class: "btn tile", type: "button", onclick: () => app.wristPick(r) }, h("b", { text: String(r.num) }), ` ${r.name}`))),
    h("div", { class: "gloss", text: "Find the number on your wristband to get the full call. Wrong rows cost play clock." })
  );
}

function runCredLine(state) {
  const fam = CONCEPTS[state.concept].family;
  if (fam !== "playaction" && fam !== "rpo" && fam !== "run") return null;
  const v = state.runCred;
  const word = v > 0.7 ? "hot: linebackers will bite on the fake" : v > 0.45 ? "honest" : "cold: they'll sit on the pass";
  return h("p", { style: { marginTop: "10px", fontSize: "13px" } }, h("b", { text: "Run game: " }), word);
}

function scoreText(sc) {
  const s = sc.score;
  const q = { Q1: "1st", Q2: "2nd", Q3: "3rd", Q4: "4th" }[sc.quarter] || "";
  if (s === 0) return `Tied with ${sc.clock} left in the ${q}`;
  return `${s > 0 ? "Up" : "Down"} ${Math.abs(s)} with ${sc.clock} left in the ${q}`;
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

export function fmtClock(sec) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function readsCard(app) {
  const { state } = app;
  const c = CONCEPTS[state.concept];
  const items = state.reads.map((r) => {
    const p = state.byId[r.id];
    return h("li", {}, h("span", { class: "n", vars: { "--c": readColor(r.n) }, text: String(r.n) }), h("span", {}, h("b", { text: p.label }), ` ${p.route ? p.route.name : routeName(p.routeKey)}`), state.hotId === r.id ? h("span", { class: "muted", text: "hot \u{1F525}" }) : null);
  });
  return h("div", { class: "card" }, h("h3", { text: `Progression: ${c.name}` }), h("p", { text: c.keyNote, style: { fontSize: "14px" } }), h("ul", { class: "reads" }, items));
}

export function routeName(key) {
  const map = { go: "Go", fade: "Fade", seam: "Seam", bendSeam: "Seam", slant: "Slant", quickOut: "Quick out", out: "Out", sail: "Sail", hitch: "Hitch", curl: "Curl", comeback: "Comeback", dig: "Dig", daggerDig: "Dig", shallow: "Shallow", meshHigh: "Mesh", meshLow: "Mesh", post: "Post", corner: "Corner", flat: "Flat", arrow: "Arrow", stick: "Stick", stickOut: "Stick", snag: "Snag", wheel: "Wheel", swing: "Swing", checkdown: "Check", angle: "Angle", deepCross: "Cross", basic: "Dig", outUp: "Out & up", sluggo: "Slant-go", speedOut: "Speed out", whip: "Whip", block: "Block" };
  return map[key] || key;
}

export function keysCard(app) {
  const phase = app.state ? app.state.phase : "presnap";
  const row = (keys, text, active) => [h("div", { class: "k" }, kbd(...keys)), h("div", { class: active ? "" : "muted", text })];
  return h(
    "div",
    { class: "card" },
    h("h3", { text: "Your keys" }),
    h(
      "div",
      { class: "keys" },
      row(["Space"], app.huddle ? "Break the huddle" : "Snap", phase === "presnap"),
      row(["1", "2", "0"], "Tag the shell: one-high, two-high, zero", phase === "presnap"),
      row(["M"], "Motion (man or zone tell)", phase === "presnap"),
      row(["K"], "Kill to Play 2", phase === "presnap"),
      row(["A"], "Audible wheel: pick one of four checks", phase === "presnap"),
      row(["D"], "Dummy call: can make the defense show its hand", phase === "presnap"),
      row(["H"], "Hard count", phase === "presnap"),
      row(["P"], "Max protect: backs and tight ends stay in", phase === "presnap"),
      row(["Click"], "A defender: he's the Mike (slide to him). A receiver: hot route", phase === "presnap"),
      row(["Mouse"], "Your eyes. Defenders read them", phase !== "presnap"),
      row(["1", "–", "5"], "Throw to that read. Shift for touch, L then number for a lob", phase !== "presnap"),
      row(["Click"], "Throw to the spot. Tap = bullet, hold = touch, long hold = lob", phase !== "presnap"),
      row(["Q", "E"], "Move your eyes back / forward in the progression", phase !== "presnap"),
      row(["W", "A", "S", "D"], "Climb, slide, drift. Shift to escape and scramble", phase !== "presnap"),
      row(["Space"], "Hitch up a step (keeps your feet set); slide when running", phase !== "presnap"),
      row(["T"], "Throw it away (legal outside the tackle box)", phase !== "presnap"),
      row(["C"], "Check it down", phase !== "presnap"),
      row(["G"], "RPO: give it to the back now", phase !== "presnap"),
      row(["V"], "Broadcast / all-22 camera", true),
      row(["R"], "Teach tape (after the play)", phase === "dead")
    )
  );
}

export function resultCard(app, entry) {
  const g = entry.grade;
  const state = app.state;
  const color = g.total >= 150 ? "#2fbf71" : g.total >= 90 ? "#3b82f6" : g.total >= 30 ? "#d4a017" : "#e0483e";
  const parts = g.parts;
  const ti = state.throwInfo;
  const film = ti && ti.readSnapshot ? filmRoom(state, ti) : null;
  const best = g.best
    ? h(
        "div",
        { class: "callout" },
        h("b", { text: g.best.simulated ? "The perfect 200: " : "The read: " }),
        g.best.simulated ? `${g.best.label} on the ${g.best.route.toLowerCase()}, ${g.best.type}, at ${g.best.t.toFixed(2)} s. ` : `${g.best.label} on the ${g.best.route.toLowerCase()} vs ${g.coverage}. `,
        g.keyNote
      )
    : null;
  const every = g.everyThrow ? everyThrowTable(g, state) : null;
  return h(
    "div",
    { class: "card" },
    h("span", { class: "tag", vars: { "--c": color }, text: g.label || "Result" }),
    h("div", { class: "result-score" }, h("b", { text: String(g.total) }), h("span", { class: "muted", text: "/ 200" })),
    h("ul", { class: "notes" }, g.notes.slice(0, 5).map((n) => h("li", { text: n }))),
    h(
      "div",
      { class: "parts" },
      h("span", { text: "Outcome" }),
      h("span", { text: String(parts.outcome) }),
      h("span", { text: "Decision" }),
      h("span", { text: String(parts.decision) }),
      h("span", { text: "Timing" }),
      h("span", { text: String(parts.timing) }),
      h("span", { text: "Placement" }),
      h("span", { text: String(parts.placement) }),
      parts.presnap ? [h("span", { text: "Pre-snap" }), h("span", { text: `+${parts.presnap}` })] : null,
      g.timeToThrow ? [h("span", { text: "Time to throw" }), h("span", { text: `${g.timeToThrow.toFixed(2)} s`, style: { color: g.timeToThrow < 2.5 ? "#3ddc84" : g.timeToThrow < 3 ? "#ffd23f" : "#ff5a4f" } })] : null
    ),
    h("div", { class: "callout" }, h("b", { text: `${g.coverage}. ` }), g.disguised ? `They showed ${shellLabel(g.shown).toLowerCase()} and rotated. ` : "", g.coverageBlurb),
    best,
    every ? h("details", { open: true }, h("summary", { text: `Every throw on ${downLabelShort(state)}` }), every) : null,
    film ? h("details", {}, h("summary", { text: "Film room: how open each man was at release" }), film) : null
  );
}

function downLabelShort(state) {
  return `${["", "1st", "2nd", "3rd", "4th"][state.down]} & ${Math.max(1, Math.round(state.togo))}`;
}

const GRADE_TEXT = { B: "best", A: "fine", C: "covered", T: "trap" };

function everyThrowTable(g, state) {
  const ti = state.throwInfo;
  const pct = (v) => `${Math.round(v * 100)}%`;
  return h(
    "table",
    { class: "every" },
    h("thead", {}, h("tr", {}, ["", "Catch", "1st down", "20+", "Pick", "When", ""].map((t) => h("th", { text: t })))),
    h(
      "tbody",
      {},
      g.everyThrow.map((r) =>
        h(
          "tr",
          { class: `g-${r.grade}` },
          h("td", {}, h("b", { text: r.label }), " ", h("small", { text: r.route })),
          h("td", { text: pct(r.comp) }),
          h("td", { text: pct(r.conv) }),
          h("td", { text: pct(r.big) }),
          h("td", { text: pct(r.int) }),
          h("td", { text: `${r.idealT.toFixed(1)} s` }),
          h("td", {}, h("span", { class: `grade g-${r.grade}`, text: GRADE_TEXT[r.grade] }), ti && ti.targetId === r.id ? " \u{1F3C8}" : "")
        )
      )
    )
  );
}

function filmRoom(state, ti) {
  const rows = ti.readSnapshot
    .filter((s) => s.readNum)
    .sort((a, b) => a.readNum - b.readNum)
    .map((s) => {
      const pct = Math.round(Math.min(1, s.open) * 100);
      const col = s.open > 0.75 ? "#3ddc84" : s.open > 0.45 ? "#ffd23f" : "#ff5a4f";
      return h("div", { class: "film-row" }, h("b", { text: s.label }), h("div", { class: "meter" }, h("i", { style: { width: `${pct}%` }, vars: { "--c": col } })), h("span", { class: "muted", text: `${s.sep.toFixed(1)} yd${s.id === ti.targetId ? " \u{1F3C8}" : ""}` }));
    });
  return h("div", { class: "film" }, rows);
}

export function receiverButtons(app, onThrow) {
  const { state } = app;
  const list = state.reads.map((r) => state.byId[r.id]);
  return h(
    "div",
    { class: "receivers" },
    list.map((p) => {
      const n = p.readNum;
      return h("button", { class: `rcv${p.status === "blocking" ? " dim" : ""}`, vars: { "--c": readColor(n) }, type: "button", onclick: () => onThrow(p.id) }, h("strong", {}, p.label, " ", kbd(String(n))), h("small", { text: p.route ? p.route.name : routeName(p.routeKey) }));
    })
  );
}

export function familyName(f) {
  return FAMILY_NAMES[f] || f;
}

export function coverageList() {
  return Object.entries(COVERAGES).map(([k, v]) => [k, v.name]);
}
