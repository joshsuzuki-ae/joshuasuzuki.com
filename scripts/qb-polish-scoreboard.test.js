// First Person's scoreboard (qb/fp/js/scoreboard/): the live clock, what
// the stadium's board says, the score bug's updates and fit, and where the
// sideline view's banner and card stand.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { liveCost, finalCost, sitSnapCost, createLiveClock } from "../qb/fp/js/scoreboard/clock.js";
import { seriesShown, situationBoard, dailyBoard, createBoardFeed, saidBoard } from "../qb/fp/js/scoreboard/content.js";
import { patch, playClockText, playClockLow, showPlayClock, dress, splitClock, createScoreWatch, liftScore, createWatch, createFitter } from "../qb/fp/js/scoreboard/hud.js";
import { STANDARD_SCREEN, farScreen, screenFoot, stackTop, createSidelinePlacer } from "../qb/fp/js/scoreboard/sideline.js";
import { createScoreboard } from "../qb/fp/js/scoreboard/index.js";
import { newSeries, applyPlay, playDuration, clockText, spotText, downText, spike, kneel, runoff, SPIKE_SET_TIME } from "../qb/js/sim/series.js";
import { SITUATIONS, getSituation, startSituation } from "../qb/js/sim/situations.js";
import { resolveTheme, situationRoad, teamByCode, TEAMS } from "../qb/js/render/teams.js";
import { situationScorebug, updateSituationClockHud } from "../qb/js/ui/situations-ui.js";
import { h } from "../qb/js/ui/dom.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

// ------------------------------------------------------------ a small DOM

class FakeNode {
  constructor() { this.childNodes = []; this.parentNode = null; }
  appendChild(n) { if (n.parentNode) n.parentNode.removeChild(n); n.parentNode = this; this.childNodes.push(n); return n; }
  append(...ns) { for (const n of ns) this.appendChild(typeof n === "string" ? new FakeText(n) : n); }
  removeChild(n) { this.childNodes.splice(this.childNodes.indexOf(n), 1); n.parentNode = null; return n; }
  replaceChild(n, old) { this.childNodes[this.childNodes.indexOf(old)] = n; n.parentNode = this; old.parentNode = null; return old; }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
}
class FakeText extends FakeNode {
  constructor(v) { super(); this.nodeType = 3; this.nodeValue = v; }
  get textContent() { return this.nodeValue; }
}
class FakeEl extends FakeNode {
  constructor(tag) {
    super();
    this.nodeType = 1; this.nodeName = tag.toUpperCase(); this.attrs = new Map(); this.hidden = false; this.writes = 0;
    const self = this;
    this.style = {
      get cssText() { return self.attrs.get("style") || ""; },
      set cssText(v) { self.attrs.set("style", v); },
      setProperty(k, v) { const m = new Map(this.cssText.split(";").filter(Boolean).map((p) => p.split(":"))); m.set(k, v); this.cssText = [...m].map((p) => p.join(":")).join(";"); },
      getPropertyValue(k) { return (new Map(this.cssText.split(";").filter(Boolean).map((p) => p.split(":"))).get(k)) || ""; },
    };
    const list = () => (this.getAttribute("class") || "").split(" ").filter(Boolean);
    this.classList = {
      contains: (c) => list().includes(c),
      add: (c) => this.classList.toggle(c, true),
      remove: (c) => this.classList.toggle(c, false),
      toggle: (c, on = !list().includes(c)) => { const l = list().filter((x) => x !== c); if (on) l.push(c); this.attrs.set("class", l.join(" ")); return on; },
    };
  }
  get attributes() { return [...this.attrs].map(([name, value]) => ({ name, value })); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  setAttribute(k, v) { assert.notEqual(k, "style", "styles go through the style object"); this.writes++; this.attrs.set(k, String(v)); }
  removeAttribute(k) { this.attrs.delete(k); }
  set className(v) { this.attrs.set("class", v); }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v) { this.childNodes = []; if (v !== "") this.appendChild(new FakeText(String(v))); }
  get children() { return this.childNodes.filter((c) => c.nodeType === 1); }
  get firstElementChild() { return this.children[0] || null; }
  get parentElement() { return this.parentNode; }
  matches(q) { return q[0] === "." ? this.classList.contains(q.slice(1)) : this.hasAttribute(q.slice(1, -1)); }
  querySelector(q) { for (const c of this.children) { if (c.matches(q)) return c; const d = c.querySelector(q); if (d) return d; } return null; }
}
globalThis.Node = FakeNode;
globalThis.document = { createElement: (t) => new FakeEl(t), createTextNode: (v) => new FakeText(v) };
globalThis.getComputedStyle = (e) => ({ columnGap: e.gap || "0px" });

// ------------------------------------------------------------ fixtures

const ID = "2026-wk14-buccaneers-down-9-ravens";
function gameOf(id = ID, start = {}) {
  const situation = getSituation(id);
  return { mode: "situation", situation, road: !!situationRoad(situation), sitGame: startSituation(situation, { tryChoice: true, start }) };
}
const themeOf = (g) => resolveTheme({ team: g.situation.offense, opponent: g.situation.defense, seedKey: g.situation.id, road: g.road });
const appOf = (g = gameOf()) => ({ game: g, theme: themeOf(g), state: { phase: "presnap", t: 0, playClock: 25, down: 1, togo: 10, los: 35 }, scenario: {} });
const secs = (text) => { const [m, s] = text.split(":").map(Number); return m * 60 + s; };
const shownSecs = (ser, e) => secs(clockText(e === null ? ser.clock : Math.max(0, ser.clock - e)));

// ------------------------------------------------------------ clock

test("the shown clock never runs past what the series takes off", () => {
  let was = 0;
  for (let t = 1 / 60; t < 20; t += 1 / 60) {
    const c = liveCost(t);
    assert.ok(c >= was && c - was < 0.05, `smooth at ${t}`);
    assert.ok(c <= finalCost(t) + 1e-9, `not past the series at ${t}`);
    if (t >= 1.5) assert.ok(finalCost(t) - c <= 1 + 1e-9, `within a second at ${t}`);
    was = c;
  }
  assert.equal(liveCost(0), 0);
  assert.equal(finalCost(3.2), playDuration(3.2));
});

test("the clock steps one second at a time from the snap to the applied result", () => {
  for (const start of [600, 300.4, 125.7, 61.02]) {
    for (const end of [1.6, 2.3, 2.5, 3.1, 4.49, 5.5, 7.8]) {
      for (const how of ["post", "tail", "wait", "instant"]) {
        const app = appOf(gameOf(ID, { quarter: 4, clock: start, los: 30 })), s = app.state, ser = app.game.sitGame.series, clock = createLiveClock();
        assert.equal(clock.read(app, s), null, "nothing before the snap");
        let last = shownSecs(ser, null);
        const see = (e) => { const now = shownSecs(ser, e); assert.ok(last - now >= 0 && last - now <= 1, `${how} ${start}/${end}: ${last} to ${now}`); last = now; };
        s.phase = "live";
        for (let t = 0; t <= end; t += 1 / 60) { s.t = t; see(clock.read(app, s)); }
        s.t = end; see(clock.read(app, s));
        s.phase = "dead"; s.result = { kind: how === "tail" ? "incomplete" : "complete", yards: 5 };
        if (how === "post") {
          app.postPlay = { state: s, elapsed: 0, whistleAt: 0.6 };
          for (; app.postPlay.elapsed <= 0.62; app.postPlay.elapsed += 1 / 60) see(clock.read(app, s));
        } else if (how === "tail") {
          s.incompleteTail = { missT: end, duration: 0.9 };
          for (let k = 0; k <= 0.9; k += 1 / 60) { s.t = end + k; see(clock.read(app, s)); }
        } else if (how === "wait") {
          app.gradeWait = { state: s, waited: 0 };
          for (; app.gradeWait.waited <= 0.6; app.gradeWait.waited += 1 / 60) see(clock.read(app, s));
        }
        if (how !== "instant") assert.equal(clock.read(app, s), playDuration(end), "arrives where the series puts it");
        applyPlay(ser, s.result, { playTime: playDuration(end) });
        app.appliedFor = s;
        assert.equal(clock.read(app, s), null);
        see(null);
      }
    }
  }
});

test("a handoff's clock follows the run and ends at the time charged", () => {
  const app = appOf(), s = app.state, clock = createLiveClock();
  s.phase = "live"; s.t = 0.9; clock.read(app, s);
  Object.assign(s, { phase: "yac", yacStart: 0.9, run: { yards: 8 }, result: { kind: "run", yards: 8 } });
  app.runFilm = {};
  let was = clock.read(app, s);
  for (let k = 0; k < 3; k += 0.05) { s.t = 0.9 + k; const e = clock.read(app, s); assert.ok(e >= was); was = e; }
  assert.equal(was, playDuration(0.9));
  app.runFilm = null; s.phase = "dead";
  assert.equal(clock.read(app, s), playDuration(0.9));
});

test("replays, delays, two-point tries and the sideline show the series' own clock", () => {
  const live = () => { const a = appOf(); Object.assign(a.state, { phase: "live", t: 2 }); return a; };
  const c = createLiveClock();
  assert.ok(c.read(live(), live().state) > 2);
  for (const k of ["lastEntry", "replay", "loopReplay", "sideline"]) { const a = live(); a[k] = {}; assert.equal(c.read(a, a.state), null, k); }
  const two = live(); two.scenario = { isTwoPt: true }; assert.equal(c.read(two, two.state), null);
  const delay = live(); Object.assign(delay.state, { phase: "dead", result: { kind: "delay" } }); assert.equal(c.read(delay, delay.state), null);
  assert.equal(c.read(live(), null), null);
});

test("a spike or kneel runs the clock down to where the series leaves it, on a copy", () => {
  const cases = [
    ["spike", true, { quarter: 4, clock: 100, running: true }],
    ["spike", false, { quarter: 4, clock: 100, running: true }],
    ["kneel", true, { quarter: 4, clock: 100, running: true, us: 20, them: 10 }],
    ["kneel", true, { quarter: 4, clock: 100, running: false, us: 20, them: 10 }],
    ["kneel", true, { quarter: 3, clock: 20, running: true, us: 20, them: 10 }],
  ];
  for (const [kind, atLine, start] of cases) {
    const ser = newSeries(start), kept = JSON.stringify(ser);
    const cost = sitSnapCost(kind, ser, atLine);
    assert.equal(JSON.stringify(ser), kept, "the series is untouched");
    const real = newSeries(start);
    if (kind === "spike") spike(real, { getSet: atLine ? 0 : SPIKE_SET_TIME });
    else { if (real.running && real.playClock > 2) runoff(real, real.playClock - 2); kneel(real); }
    assert.equal(cost, real.quarter === ser.quarter ? ser.clock - real.clock : ser.clock, `${kind} ${JSON.stringify(start)}`);

    const app = appOf();
    app.game.sitGame.series = newSeries(start);
    app.state.phase = atLine ? "presnap" : "dead";
    app.sitSnap = { kind, t: 0 };
    const c = createLiveClock();
    assert.equal(c.read(app, app.state), 0);
    app.sitSnap.t = 0.8;
    assert.equal(c.read(app, app.state), cost);
  }
  assert.equal(sitSnapCost("spike", null, true), 0);
});

// ------------------------------------------------------------ content

test("the board lists the player's team first, home or away, as the score bug does", () => {
  for (const sit of SITUATIONS) {
    const g = gameOf(sit.id), theme = themeOf(g), ser = g.sitGame.series;
    const b = situationBoard(g, theme), parts = situationScorebug(g, theme);
    const [a, z] = b.live.teams;
    assert.equal(a.abbr + a.points, parts[0].textContent, sit.id);
    assert.equal(z.abbr + z.points, parts[1].textContent, sit.id);
    assert.equal(a.primary, parts[0].style.getPropertyValue("--tc"));
    assert.equal(`${b.live.quarter} ${b.live.clock}`, parts[2].textContent);
    assert.equal(b.live.down, parts[3].textContent.toUpperCase());
    assert.equal(b.live.spot, parts[4].textContent);
    assert.deepEqual([a.timeouts, z.timeouts, a.ball, z.ball], [ser.timeouts, ser.oppTimeouts, true, false]);
    // A menu preview has no mode and may be handed another game's theme.
    const other = resolveTheme({ team: "GB", opponent: "CHI", road: g.road });
    const pre = saidBoard({ situation: sit, road: g.road, sitGame: { series: sit.start } }, other, `${downText(ser)} · ${spotText(ser.los)}`);
    assert.equal(pre.live.teams[0].primary, teamByCode(sit.offense).primary);
    assert.equal(pre.live.news, "");
  }
});

test("the board's headlines follow the drive", () => {
  const at = (start, result) => { const g = gameOf(ID, { quarter: 4, clock: 200, los: 40, ...start }); applyPlay(g.sitGame.series, result, { playTime: 5 }); return g; };
  const td = at({ los: 95 }, { kind: "complete", yards: 5, td: true });
  assert.equal(situationBoard(td).live.news, "TOUCHDOWN");
  td.pendingTwoPt = true;
  assert.equal(situationBoard(td, null, { elapsed: 3 }).live.news, "2-PT TRY");
  assert.equal(situationBoard(td, null, { elapsed: 3 }).live.clock, clockText(td.sitGame.series.clock), "a try is untimed");
  const pick = situationBoard(at({}, { kind: "int", yards: 0 })).live;
  assert.deepEqual([pick.news, pick.tone, pick.down, pick.teams[0].ball, pick.teams[1].ball], ["INTERCEPTION", "bad", "", false, true]);
  assert.equal(situationBoard(at({ down: 4 }, { kind: "incomplete", yards: 0 })).live.news, "TURNOVER ON DOWNS");
  assert.equal(situationBoard(at({ clock: 3 }, { kind: "incomplete", yards: 0 })).live.news, "FINAL");
  assert.equal(situationBoard(at({ quarter: 2, clock: 3 }, { kind: "incomplete", yards: 0 })).live.news, "HALFTIME");
  const over = gameOf();
  Object.assign(over.sitGame, { series: null, over: {}, quarter: 2, clock: 0, us: 24, them: 21 });
  assert.ok(seriesShown(over));
  const fin = situationBoard(over);
  assert.deepEqual([fin.main, fin.sub], ["24 – 21", "FINAL"]);
  assert.equal(situationBoard({}), null);
});

test("a sideline line is a headline unless it only gives the down and spot", () => {
  const g = gameOf(), ser = g.sitGame.series;
  const plain = saidBoard(g, null, `${downText(ser).toUpperCase()} · ${spotText(ser.los)}`);
  assert.equal(plain.live.news, "");
  assert.equal(plain.live.los, ser.los);
  assert.deepEqual(["42-YD FG GOOD", "57-YD FG MISSED", "EXTRA POINT MISSED", "ONSIDE RECOVERED · OWN 45"].map((s) => saidBoard(g, null, s).live.tone), ["good", "bad", "bad", "good"]);
  assert.equal(saidBoard(g, null, "42-YD FG GOOD").sub, "42-YD FG GOOD");
});

test("a Daily snap's board carries its score, clock and spot", () => {
  const theme = resolveTheme({ team: "PIT", opponent: "TEN", road: true });
  const sc = { us: 10, them: 13, quarter: "Q4", clock: "2:32" };
  const b = dailyBoard(sc, { down: 3, togo: 9, los: 24 }, theme);
  assert.deepEqual(b.live.teams.map((t) => [t.abbr, t.points]), [["PIT", 10], ["TEN", 13]]);
  assert.deepEqual([b.top, b.main, b.sub], ["Q4 · 2:32", "10 – 13", "3RD & 9 · OWN 24"]);
  assert.equal(dailyBoard(sc, { down: 1, togo: 6, los: 94 }, theme).live.down, "1ST & GOAL");
  assert.equal(dailyBoard({}, { down: 1, togo: 10, los: 25 }, theme), null, "no score, no live board");
});

test("the feed builds a board only when something shown changes", () => {
  const app = appOf(), ser = app.game.sitGame.series, feed = createBoardFeed();
  ser.clock = 300;
  const a = feed(app, 1.2);
  assert.equal(feed(app, 1.7), a, "same second");
  const b = feed(app, 2.1);
  assert.notEqual(b.key, a.key);
  ser.timeouts = 1;
  assert.equal(feed(app, 2.1).live.teams[0].timeouts, 1);
  const side = saidBoard(app.game, app.theme, "40-YD FG GOOD");
  app.sideline = { board: side };
  assert.equal(feed(app, null), side);
  assert.equal(feed({}, null), null);
  const daily = { game: { mode: "daily" }, theme: app.theme, scenario: { us: 0, them: 0, quarter: "Q1", clock: "9:00" }, state: { down: 1, togo: 10, los: 30 } };
  const d = feed(daily, null);
  assert.equal(feed(daily, null), d);
  daily.state.los = 25;
  assert.equal(feed(daily, null).live.spot, "OWN 25");
});

// ------------------------------------------------------------ score bug

test("the score bug is changed in place", () => {
  const g = gameOf(), theme = themeOf(g), ser = g.sitGame.series, bug = new FakeEl("div");
  patch(bug, situationScorebug(g, theme));
  const kids = [...bug.children], text = kids[2].lastChild;
  const writes = kids.reduce((n, k) => n + k.writes, 0);
  patch(bug, situationScorebug(g, theme));
  assert.equal(kids.reduce((n, k) => n + k.writes, 0), writes, "nothing written when nothing changed");
  ser.us += 3; ser.timeouts = 1; ser.clock -= 7; ser.down = 2; ser.running = true;
  const next = situationScorebug(g, theme), want = next.map((n) => n.textContent);
  patch(bug, next);
  assert.deepEqual(bug.children.map((k, i) => k === kids[i]), kids.map(() => true));
  assert.equal(kids[2].lastChild, text);
  assert.deepEqual(bug.children.map((k) => k.textContent), want);
  assert.ok(kids[2].classList.contains("running"));
  assert.equal(kids[0].querySelector(".to-pips").getAttribute("aria-label"), "1 timeouts left");
  patch(bug, situationScorebug(g, resolveTheme({ team: "GB", opponent: "CHI", road: g.road })));
  assert.equal(kids[0].style.getPropertyValue("--tc"), teamByCode("GB").primary);
  applyPlay(ser, { kind: "complete", yards: 99, td: true });
  ser.pendingTry = null; ser.over = { kind: "td" };
  patch(bug, situationScorebug(g, theme));
  assert.equal(bug.children.length, 4);
  patch(bug, [h("span", { class: "snap-num", text: "1/5" }), h("span", { class: "dd", text: "1st & 10" }), h("span", { text: "Your 30" })]);
  assert.equal(bug.textContent, "1/51st & 10Your 30");
  patch(bug, []);
  assert.equal(bug.children.length, 0);
});

test("the play clock is marked low as soon as it is shown", () => {
  assert.equal(playClockText(4.2), "5");
  assert.equal(playClockText(-1), "0");
  assert.equal(playClockLow({ playClock: 5 }, false), false);
  assert.equal(playClockLow({ playClock: 4.9 }, false), true);
  assert.equal(playClockLow({ playClock: 3, huddleFrozen: true }, false), false);
  assert.equal(playClockLow({ playClock: 3, huddleFrozen: true }, true), true);
  const el = h("span", { class: "playclock", "data-playclock": "", text: "9" });
  showPlayClock(el, { playClock: 3.5 }, false);
  assert.equal(el.textContent, "4");
  assert.ok(el.classList.contains("low"));
  showPlayClock(el, { playClock: 25 }, false);
  assert.ok(!el.classList.contains("low"));
});

test("each marked cell has a reserved width in the stylesheet", () => {
  const css = read("qb/fp/scoreboard.css");
  const marks = (g) => dress(situationScorebug(g, themeOf(g)), g).map((p) => p.getAttribute("data-sb"));
  assert.deepEqual(marks(gameOf(ID, { clock: 300 })), [null, null, "clock", "down", "spot"]);
  assert.equal(marks(gameOf(ID, { clock: 700 }))[2], "clock-long");
  for (const k of ["clock", "clock-long", "down", "spot"]) assert.match(css, new RegExp(`\\[data-sb="${k}"\\] \\{\\s*min-width`));
  for (const m of css.matchAll(/url\("([^"]+)"\)/g)) {
    const file = fs.readFileSync(path.join(ROOT, "qb/fp", m[1]));
    assert.equal(file.toString("latin1", 0, 4), "wOF2");
    assert.ok(file.length < 8000, "only the figures");
  }
  assert.ok(!/https?:|data:|blob:/.test(css));
});

test("the stylesheet reads only tokens the design system has", () => {
  const css = read("qb/fp/scoreboard.css"), tokens = read("qb/fp/menus-tokens.css");
  assert.match(read("qb/fp/index.html"), /data-css="[^"]*\.\/menus-tokens\.css\?v=\d+[^"]*\.\/scoreboard\.css/);
  const used = [...css.matchAll(/var\((--ds-[a-z0-9-]+)/g)].map((m) => m[1]);
  assert.ok(used.length > 20);
  for (const t of used) assert.ok(tokens.includes(`${t}:`), t);
  assert.ok(!/backdrop-filter/.test(css));
});

test("every team's wash carries white figures", () => {
  const lum = (c) => { const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(c.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const g = gameOf();
  for (const code of Object.keys(TEAMS)) {
    const theme = resolveTheme({ team: code, opponent: code === "KC" ? "DEN" : "KC", road: g.road });
    const [mine, theirs] = dress(situationScorebug(g, theme), g, theme);
    const [snap] = dress([h("span", { class: "snap-num", text: "1/5" })], { mode: "daily" }, theme);
    for (const el of [mine, theirs, snap]) {
      const wash = el.style.getPropertyValue("--sb-team");
      assert.match(wash, /^#[0-9a-f]{6}$/i, code);
      assert.match(el.style.getPropertyValue("--sb-edge"), /^#[0-9a-f]{6}$/i, code);
      assert.ok((lum("#f5f6f8") + 0.05) / (lum(wash) + 0.05) >= 4, `${code} ${wash}`);
    }
    assert.equal(snap.style.getPropertyValue("--sb-team"), mine.style.getPropertyValue("--sb-team"));
  }
});

test("the end of a drive is toned as the stadium's board tones it", () => {
  const tone = (g) => dress(situationScorebug(g, themeOf(g)), g)[3].getAttribute("data-tone");
  const g = gameOf(), ser = g.sitGame.series;
  assert.equal(tone(g), null);
  for (const [kind, want] of [["td", "good"], ["fg", "good"], ["int", "bad"], ["downs", "bad"], ["punt", "over"], ["clock", "over"]]) {
    ser.over = { kind };
    assert.equal(tone(g), want, kind);
    assert.equal(situationBoard(g, themeOf(g)).live.tone || "over", want, kind);
  }
  ser.over = null; ser.pendingTry = {};
  assert.equal(tone(g), "good");
  g.pendingTwoPt = {};
  assert.equal(tone(g), null, "a try to be played reads as a down");
  assert.equal(dress([h("span", { class: "dd", text: "1st & 10" })], { mode: "daily" })[0].getAttribute("data-tone"), null);
});

test("the quarter stands apart and the clock's text stays whole", () => {
  const g = gameOf(ID, { quarter: 4, clock: 300 }), theme = themeOf(g), bug = new FakeEl("div");
  const show = () => { const parts = situationScorebug(g, theme); splitClock(parts[2]); patch(bug, parts); };
  show();
  const cell = bug.querySelector("[data-sit-clock]"), q = cell.querySelector(".sb-q"), fig = cell.lastChild;
  assert.equal(q.textContent, "Q4");
  assert.equal(fig.nodeValue, " 5:00");
  updateSituationClockHud(bug, g, null, 3);
  splitClock(cell);
  assert.equal(cell.textContent, "Q4 4:57");
  assert.equal(fig.nodeValue, " 4:57");
  splitClock(cell);
  assert.equal(cell.textContent, "Q4 4:57", "once is enough");
  g.sitGame.series.clock = 200;
  show();
  assert.equal(cell.querySelector(".sb-q"), q);
  assert.equal(cell.lastChild, fig);
  assert.equal(cell.textContent, "Q4 3:20");
  assert.equal(splitClock(null), null);
});

test("a score that goes up is lifted, in the same game only", () => {
  const scored = createScoreWatch(), g = gameOf(), ser = g.sitGame.series;
  assert.deepEqual(scored(g), []);
  assert.deepEqual(scored(g), []);
  ser.us += 6;
  assert.deepEqual(scored(g), [0]);
  ser.them += 3;
  assert.deepEqual(scored(g), [1]);
  ser.us -= 6;
  assert.deepEqual(scored(g), []);
  assert.deepEqual(scored(gameOf(ID, { us: 60 })), []);
  assert.deepEqual(scored({ mode: "daily" }), []);
  const [cell] = situationScorebug(g);
  liftScore(cell);
  let n = 0;
  cell.children[1].animate = (frames) => { n++; assert.ok(frames.every((f) => Object.keys(f).every((k) => k === "transform" || k === "opacity"))); };
  globalThis.matchMedia = () => ({ matches: false });
  liftScore(cell);
  globalThis.matchMedia = () => ({ matches: true });
  liftScore(cell);
  delete globalThis.matchMedia;
  assert.equal(n, 1, "and not for those who ask for less motion");
});

test("a change of snap, score or down is stale until shown", () => {
  const app = appOf(), ser = app.game.sitGame.series, w = createWatch();
  assert.ok(w.stale(app));
  w.seen(app);
  ser.clock -= 1; app.state.playClock -= 1;
  assert.ok(!w.stale(app), "ticking is left to the tick");
  for (const change of [() => (app.state.phase = "live"), () => (app.lastEntry = {}), () => ser.us++, () => ser.down++, () => ser.timeouts--, () => (app.sideline = {}), () => (app.state = { ...app.state })]) {
    change();
    assert.ok(w.stale(app));
    w.seen(app);
    assert.ok(!w.stale(app));
  }
  assert.ok(!w.stale({}));
});

test("the score bug tightens, then takes two rows, and holds its fit through a play", () => {
  const bar = new FakeEl("div"), bug = new FakeEl("div"), right = new FakeEl("div"), clock = new FakeEl("div");
  bar.gap = "8px"; right.gap = "6px";
  bar.append(bug, right); right.append(clock);
  patch(bug, situationScorebug(gameOf()));
  const widths = { "": 400, tight: 330, rows: 220 };
  let fits = 0;
  Object.defineProperty(bug, "offsetWidth", { get: () => (fits++, widths[bug.getAttribute("data-fit") || ""]) });
  bug.scrollWidth = 0;
  clock.offsetWidth = 40;
  Object.defineProperty(right, "offsetWidth", { get: () => (clock.hidden ? 60 : 106) });
  const fit = createFitter({ bar, bug, clock });
  const at = (w) => { bar.clientWidth = w; fit(); return bug.getAttribute("data-fit") || ""; };
  assert.equal(at(1000), "");
  assert.equal(at(500), "tight");
  clock.hidden = true;
  const n = fits;
  assert.equal(at(500), "tight", "the play clock's room is kept");
  assert.equal(fits, n, "and nothing is measured again");
  clock.hidden = false;
  assert.equal(at(400), "rows");
  assert.equal(bug.style.getPropertyValue("--sb-room"), "286px");
  patch(bug, [h("span", { class: "dd", text: "1st & 10" })]);
  assert.equal(at(400), "tight", "the Daily's three cells stay on one row");
  bar.ownerDocument = { documentElement: { clientHeight: 390 } };
  assert.equal(at(1000), "tight", "a short window starts tight");
  bar.ownerDocument.documentElement.clientHeight = 720;
  assert.equal(at(1000), "");
});

// ------------------------------------------------------------ sideline

test("the sideline stack stands under the far screen and above the buttons", () => {
  assert.equal(stackTop({ foot: 300, top: 56, bottom: 800, height: 150, view: 900 }), 387);
  assert.equal(stackTop({ foot: 450, top: 56, bottom: 800, height: 150, view: 900 }), 477);
  assert.equal(stackTop({ foot: null, top: 56, bottom: 800, height: 150, view: 900 }), 387);
  assert.equal(stackTop({ foot: 700, top: 56, bottom: 800, height: 150, view: 900 }), 638, "clear of the buttons");
  assert.equal(stackTop({ foot: 700, top: 56, bottom: 150, height: 150, view: 900 }), 66, "never over the top bar");
  for (const view of [390, 650, 720, 844, 900, 1080]) {
    const y = stackTop({ foot: view * 0.4, top: 50, bottom: view - 90, height: 110, view });
    assert.ok(y > view * 0.4 && y + 110 <= view - 90, `${view}`);
  }
});

test("the far screen is found on either renderer", () => {
  const board = { at: [26, 160, 40], w: 40, h: 20 };
  assert.equal(farScreen({ isNew: true, world: { world: { board } } }), board);
  assert.equal(farScreen({ isNew: true, world: { world: null } }), null);
  assert.equal(farScreen({ isNew: false }), STANDARD_SCREEN);
  assert.equal(farScreen({}), STANDARD_SCREEN);
  assert.match(read("qb/js/gameday/stadium.js"), /addVideoboard\(173\.8, 46, 14\.2, 43\.2, true\)/, "the standard screen is where it is taken to be");
  assert.ok(Math.abs(STANDARD_SCREEN.at[2] - STANDARD_SCREEN.h / 2 - 43.2) < 1e-9);
  assert.equal(screenFoot({ screen: (x, y, z) => ({ y: 500 - z + x }) }, board), 500 - 30 + 46);
  assert.equal(screenFoot({ screen: () => null }, board), null);
});

test("the stack is placed once for each view and window size", () => {
  const stage = new FakeEl("div"), banner = new FakeEl("div"), card = new FakeEl("div");
  const big = h("div", { class: "big", text: "Your ball" });
  big.offsetHeight = 60; banner.append(big);
  card.getBoundingClientRect = () => ({ height: 100 });
  let foot = 500;
  const pic = { size: { w: 1440, h: 900 }, screen: () => ({ y: foot }) };
  const p = createSidelinePlacer({ stage, banner, card }), view = {}, clear = { top: 56, bottom: 100 };
  p.place(view, pic, clear, 1);
  assert.ok(stage.classList.contains("sb-placed"));
  assert.equal(stage.style.getPropertyValue("--sb-top"), "527px");
  assert.equal(stage.style.getPropertyValue("--sb-card"), "595.0px");
  foot = 520;
  p.place(view, pic, clear, 1);
  assert.equal(stage.style.getPropertyValue("--sb-top"), "527px", "a drifting camera leaves it still");
  p.place(view, pic, clear, 1.25);
  assert.equal(stage.style.getPropertyValue("--sb-card"), `${((547 + 68) / 1.25).toFixed(1)}px`, "in the card's own pixels");
  big.classList.add("bad");
  p.place({}, pic, clear, 1);
  assert.equal(card.getAttribute("data-tone"), "bad", "the card takes the banner's tone");
  banner.hidden = true;
  p.place(view, pic, clear, 1);
  assert.equal(card.getAttribute("data-tone"), null);
  assert.equal(stage.style.getPropertyValue("--sb-card"), "547.0px");
  p.place(null, pic, clear, 1);
  assert.ok(!stage.classList.contains("sb-placed"));
});

// ------------------------------------------------------------ together

test("the score bug and the board turn over in the same frame", () => {
  const app = appOf(gameOf(ID, { quarter: 4, clock: 300 }));
  const el = () => new FakeEl("div");
  const bug = el(), clock = el();
  let ticks = 0;
  const sb = createScoreboard({ app, stage: el(), bar: el(), bug, clock, banner: el(), card: el(), tick: () => { ticks++; updateSituationClockHud(bug, app.game, null, sb.elapsed()); } });
  const show = () => sb.show(situationScorebug(app.game, app.theme), (b) => updateSituationClockHud(b, app.game, null, sb.elapsed()));
  show();
  assert.ok(!sb.stale());
  app.state.playClock = 3;
  sb.showClock([h("span", { class: "playclock", "data-playclock": "", text: "3" })]);
  assert.ok(clock.firstChild.classList.contains("low"));
  app.state.playClock = 20;
  sb.tickClock();
  assert.equal(clock.textContent, "20");
  sb.board();
  app.state.phase = "live";
  assert.ok(sb.stale());
  ticks = 0;
  for (let t = 0; t < 5; t += 1 / 60) {
    app.state.t = t;
    const b = sb.board();
    assert.equal(bug.querySelector("[data-sit-clock]").textContent, `Q4 ${b.live.clock}`);
    if (Math.round(t * 60) % 50 === 0) { show(); assert.equal(bug.querySelector("[data-sit-clock]").textContent, `Q4 ${b.live.clock}`, "a refresh keeps the live clock"); }
  }
  assert.ok(ticks >= 6 && ticks <= 7, `${ticks} ticks`);
  updateSituationClockHud(bug, app.game, null, 9);
  sb.tickClock();
  assert.match(bug.querySelector("[data-sit-clock]").lastChild.nodeValue, /^ \d:\d\d$/, "the HUD's own tick is split too");
  const daily = createScoreboard({ app: { game: { mode: "daily" }, state: { phase: "live", t: 3 } }, stage: el(), bug: el(), clock: el() });
  assert.equal(daily.elapsed(), null);
});

test("main.js hands the scoreboard its parts", () => {
  const main = read("qb/fp/js/main.js");
  assert.match(read("qb/fp/index.html"), /data-css="[^"]*\.\/scoreboard\.css/);
  assert.match(main, /function sitLiveElapsed\(s\) \{\s*return scoreboard\.elapsed\(s\);/);
  assert.match(main, /board: preview \? null : scoreboard\.board\(\)/);
  assert.match(main, /board: scoreboard\.board\(\)/);
  assert.match(main, /function enterSideline\([^]*?flow\.stopReplay\(\);\s*flow\.stopLoopReplay\(\);[^]*?app\.sideline = /);
  assert.match(main, /scoreboard\.place\(picture, clearOf, hudScale\)/);
  assert.match(main, /ui\.dirty && scoreboard\.stale\(app\)/);
});
