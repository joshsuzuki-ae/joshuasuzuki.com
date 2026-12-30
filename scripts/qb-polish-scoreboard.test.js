// The score bug and play clock.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { situationBoard } from "../qb/fp/js/scoreboard/content.js";
import { patch, playClockText, playClockLow, showPlayClock, dress, splitClock, createScoreWatch, liftScore, createWatch, createFitter } from "../qb/fp/js/scoreboard/hud.js";
import { createScoreboard } from "../qb/fp/js/scoreboard/index.js";
import { applyPlay } from "../qb/js/sim/series.js";
import { resolveTheme, teamByCode, TEAMS } from "../qb/js/render/teams.js";
import { situationScorebug, updateSituationClockHud } from "../qb/js/ui/situations-ui.js";
import { situationLine } from "../qb/js/ui/panels.js";
import { dailySpot } from "../qb/fp/js/scoreboard/spot.js";
import { h } from "../qb/js/ui/dom.js";
import { FakeEl, ID, gameOf, themeOf, appOf } from "./qb-scoreboard/dom.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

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

test("a Daily spot reads in the score bug as it does on the board", () => {
  for (let los = 1; los < 100; los += 0.5) {
    const { spot } = situationLine({ down: 1, togo: 10, los }, { mode: "daily" });
    const [cell] = dress([h("span", { text: spot })], { mode: "daily" });
    assert.equal(cell.textContent, dailySpot(los), spot);
  }
  assert.equal(dress([h("span", { text: "Your 24" })], { mode: "daily" })[0].textContent, "OWN 24");
  const g = gameOf(ID, { los: 24 });
  assert.equal(dress(situationScorebug(g), g)[4].textContent, "OWN 24");
});

test("the clock keeps its room through the quarter it began long in", () => {
  const mark = (g) => dress(situationScorebug(g), g)[2].getAttribute("data-sb");
  const g = gameOf(ID, { quarter: 4, clock: 605 });
  assert.equal(mark(g), "clock-long");
  g.sitGame.series.clock = 590;
  assert.equal(mark(g), "clock-long");
  const q3 = gameOf(ID, { quarter: 3, clock: 30 });
  assert.equal(mark(q3), "clock");
  Object.assign(q3.sitGame.series, { quarter: 4, clock: 500 });
  assert.equal(mark(q3), "clock-long");
});

test("the play clock goes away while a spike or kneel is played", () => {
  const el = () => new FakeEl("div");
  const app = appOf(), clock = el();
  const sb = createScoreboard({ app, stage: el(), bar: el(), bug: el(), clock, banner: el(), card: el() });
  const parts = () => [h("span", { class: "playclock", "data-playclock": "", text: "25" })];
  assert.equal(sb.showClock(parts()), 1);
  app.sitSnap = { kind: "spike", t: 0 };
  assert.equal(sb.showClock(parts()), 0);
  assert.equal(clock.children.length, 0);
  sb.tickClock();
  app.sitSnap = null;
  assert.equal(sb.showClock(parts()), 1);
  assert.match(read("qb/fp/js/main.js"), /hudTr\.hidden = !scoreboard\.showClock\(right\)/);
});

test("the down's cell has room for goal to go on one row", () => {
  const css = read("qb/fp/scoreboard.css");
  const room = [...css.matchAll(/\[data-sb="down"\] \{\s*min-width: calc\(([\d.]+)em/g)].map((m) => +m[1]);
  assert.equal(room.length, 2);
  // ("2nd & Goal" measures 4.63em in full and 4.53em tight.)
  assert.ok(room[0] >= 4.64 && room[1] >= 4.54, room.join());
  assert.ok(!/is-situation\) [^{]*data-sb="spot"/.test(css), "the Daily's spot takes the same room");
});
