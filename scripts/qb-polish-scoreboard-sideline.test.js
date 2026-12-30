// The sideline view's card and layout.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { STANDARD_SCREEN, farScreen, farStrip, screenFoot, stackTop, fitStack, createSidelinePlacer } from "../qb/fp/js/scoreboard/sideline.js";
import { FIRST_STRIP, stripIn } from "../qb/fp/js/scoreboard/sideline-strip.js";
import { sidelineModel, headingOf } from "../qb/fp/js/scoreboard/sideline-model.js";
import { cardParts } from "../qb/fp/js/scoreboard/card.js";
import { saidBoard } from "../qb/fp/js/scoreboard/content.js";
import { applyPlay, applyTry, kickFieldGoal, kneel, punt, fieldGoal, clockText, spotText } from "../qb/js/sim/series.js";
import { advancePossession } from "../qb/js/sim/situations.js";
import { createRng } from "../qb/js/sim/rng.js";
import { h } from "../qb/js/ui/dom.js";
import { FakeEl, ID, gameOf, appOf } from "./qb-scoreboard/dom.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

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

// ------------------------------------------------------------ the card

const yes = { chance: () => true }, no = { chance: () => false };
const setup = (start = {}) => { const g = gameOf(ID, { quarter: 4, clock: 800, us: 14, them: 24, los: 25, down: 1, togo: 10, timeouts: 3, oppTimeouts: 3, ...start }); return { g, s: g.sitGame.series, app: appOf(g) }; };
const gain = (s, yards, playTime = 10) => applyPlay(s, { kind: "complete", yards }, { playTime });
const td = (s) => applyPlay(s, { kind: "complete", yards: 100 - s.los, td: true }, { playTime: 10 });
const pick = (s, more = {}) => applyPlay(s, { kind: "int", yards: 0, turnover: true, ...more }, { playTime: 5 });
const viewOf = (t, kind, tag = "From your sideline · Opponent possession") => ({ kind, tag, lines: ["One line.", "", "Another."], board: saidBoard(t.g, t.app.theme, "") });
// Plays on with the first dice that give what is wanted.
function onward(t, want = () => true, opts = {}) {
  for (let i = 0; i < 600; i++) {
    const copy = structuredClone(t.g.sitGame);
    const r = advancePossession(copy, createRng(`t${i}`), opts);
    if (r.kind !== "final" && want(r)) return (t.g.recap = advancePossession(t.g.sitGame, createRng(`t${i}`), opts));
  }
  throw new Error("no such outcome");
}
const ends = (k) => (r) => r.opponentDrive && r.opponentDrive.outcome === k;
const model = (t, kind) => sidelineModel(viewOf(t, kind), t.app);

test("after the opponent's drive the card tells both drives and where you take over", () => {
  const t = setup();
  gain(t.s, 15); td(t.s); applyTry(t.s, "pat", yes);
  const r = onward(t, ends("td")), d = r.opponentDrive;
  const m = model(t, "opp");
  assert.equal(m.heading, "Opponent possession");
  assert.deepEqual(m.teams.map((x) => x.abbr), [t.g.situation.offense, t.g.situation.defense]);
  const [own, theirs] = m.drives;
  assert.deepEqual([own.side, own.title, own.detail, own.plays, own.yards, own.time], ["us", "Touchdown", "Extra point good", 2, 75, "0:20"]);
  assert.deepEqual(own.points, { n: 7, by: "us", tone: "good" });
  assert.deepEqual([theirs.side, theirs.title, theirs.plays, theirs.yards, theirs.time], ["them", "Touchdown", d.plays, d.yards, clockText(d.timeUsed)]);
  assert.deepEqual(theirs.points, { n: d.points, by: "them", tone: "bad" });
  assert.match(theirs.detail, /^From (their|your) \d+ · /);
  assert.deepEqual([m.next.label, m.next.main, m.next.spot, m.next.los], ["You take over", "1st & 10", spotText(r.series.los), r.series.los]);
  assert.equal(m.next.note, d.returnKick.touchback ? "Touchback" : "Kickoff return");
  assert.deepEqual([m.score.us, m.score.them], [r.series.us, r.series.them]);
});

test("every way a drive ends has its own words", () => {
  const said = (play, start) => { const t = setup(start); play(t.s); onward(t); return model(t, "opp").drives[0]; };
  assert.equal(said((s) => pick(s)).title, "Interception");
  const six = said((s) => pick(s, { pick6: true }));
  assert.equal(six.title, "Pick six");
  assert.deepEqual(six.points, { n: 7, by: "them", tone: "bad" });
  assert.equal(said((s) => applyPlay(s, { kind: "run", yards: 2, turnover: true })).title, "Fumble lost");
  assert.equal(said((s) => applyPlay(s, { kind: "incomplete", yards: 0 }), { down: 4 }).title, "Turnover on downs");
  assert.equal(said((s) => { td(s); applyTry(s, "two", no); }).detail, "Two-point failed");
  assert.equal(said((s) => kickFieldGoal(s, yes), { los: 70 }).title, "47-yd field goal");
  assert.equal(said((s) => kickFieldGoal(s, no), { los: 70 }).title, "47-yd FG missed");
  let net;
  const p = said((s) => { net = punt(s, createRng("p")); }, { down: 4 });
  assert.deepEqual([p.title, p.detail, p.plays, p.yards], ["Punt", `${net} net yards`, null, null]);

  const opp = (k) => { const t = setup(); pick(t.s); const r = onward(t, ends(k)); return [model(t, "opp").drives[1], r.opponentDrive]; };
  const [fg, d] = opp("fg");
  assert.equal(fg.title, `${fieldGoal({ los: d.startSpot + d.yards }).dist}-yd field goal`);
  assert.equal(opp("int")[0].tone, "good");
  assert.match(opp("punt")[0].title, /3-and-out|Punt/);
  assert.match(opp("fgMiss")[0].title, /FG missed/);
  assert.equal(opp("fumble")[0].title, "Fumble lost");
});

test("a safety shows the points each defense scored", () => {
  const t = setup({ los: 1 });
  kneel(t.s);
  onward(t);
  const m = model(t, "safety");
  assert.equal(m.drives[0].title, "Safety");
  assert.deepEqual(m.drives[0].points, { n: 2, by: "them", tone: "bad" });
  Object.assign(t.g.recap.opponentDrive, { outcome: "safety", points: 0, returnKick: null, ourTimeoutsUsed: 2 });
  const again = model(t, "safety");
  assert.deepEqual(again.drives[1].points, { n: 2, by: "us", tone: "good" });
  assert.equal(again.drives[1].detail, "You used 2 timeouts");
  assert.equal(again.next.note, "Free kick");
});

test("a field goal and an extra point show the drive and what comes next", () => {
  const kick = (dice, start = {}) => { const t = setup({ los: 60, ...start }); gain(t.s, 10); const fg = fieldGoal(t.s); const good = kickFieldGoal(t.s, dice); t.g.specialResult = { kind: "fg", good, dist: fg.dist, prob: fg.p, note: t.s.over.note }; return t; };
  const good = kick(yes), them = good.g.situation.defense;
  let m = model(good, "fg");
  assert.deepEqual([m.drives.length, m.drives[0].title, m.drives[0].yards, m.drives[0].points.n], [1, "47-yd field goal", 10, 3]);
  assert.deepEqual([m.next.main, m.next.note], ["Kickoff", `${them} receives`]);
  assert.equal(m.score.words, "Down 7");
  m = model(kick(no), "fg");
  assert.deepEqual([m.next.label, m.next.main, m.next.spot, m.next.los], [`${them} takes over`, "1st & 10", "THEIR 37", 63]);
  assert.equal(model(kick(yes, { clock: 12 }), "fg").next.main, "Final");
  assert.equal(model(kick(yes, { quarter: 2, clock: 12 }), "fg").next.main, "Halftime");

  const t = setup();
  td(t.s); applyTry(t.s, "pat", no);
  m = model(t, "pat");
  assert.deepEqual([m.drives[0].title, m.drives[0].detail, m.drives[0].points.n, m.next.main], ["Touchdown", "Extra point missed", 6, "Kickoff"]);
});

test("an onside kick, recovered or not", () => {
  const t = setup();
  td(t.s); applyTry(t.s, "pat", yes);
  onward(t, (r) => r.kind === "onsideRecovered", { onside: true });
  const m = model(t, "onside");
  assert.deepEqual([m.drives.length, m.next.spot, m.next.note], [1, "OWN 45", "Onside kick recovered"]);
  const f = setup();
  td(f.s); applyTry(f.s, "pat", yes);
  onward(f, (r) => r.kind === "nextPossession", { onside: true });
  assert.match(model(f, "opp").drives[1].detail, /^Onside kick failed/);
});

test("halftime is told on either side of the break", () => {
  const a = setup({ quarter: 2, clock: 8 });
  gain(a.s, 5); onward(a);
  for (const kind of ["opp", "halftime"]) {
    const m = model(a, kind);
    assert.deepEqual([m.kind, m.half], ["halftime", 1]);
    assert.equal(m.drives[0].title, "End of half");
    assert.match(m.drives[1].detail, /^Opened the second half/);
  }
  const b = setup({ quarter: 2, clock: 30 });
  pick(b.s); onward(b, (r) => r.halftime);
  const m = model(b, "opp");
  assert.deepEqual([m.kind, m.half, m.next.note, m.next.spot], ["halftime", 2, "Second-half kickoff", "OWN 35"]);
});

test("the card is built from the model and keeps its tag", () => {
  const t = setup();
  pick(t.s, { pick6: true }); onward(t, ends("punt"));
  const card = h("div", {}, cardParts(viewOf(t, "opp"), t.app));
  assert.equal(card.querySelector(".sit-sl-tag").textContent, "Opponent possession");
  assert.equal(card.querySelector(".sl-card").getAttribute("data-kind"), "opp");
  assert.equal(card.querySelector(".sl-drives").children.length, 2);
  assert.match(card.querySelector(".sl-drive").style.getPropertyValue("--sl-team"), /^#[0-9a-f]{6}$/i);
  assert.equal(card.querySelector(".sl-pts").textContent, `${t.g.situation.defense}+7`);
  assert.equal(card.querySelector(".sl-yard").textContent, spotText(t.g.recap.series.los));
  assert.equal(headingOf("Plain"), "Plain");
});

test("without the drives behind it the card shows the view's lines", () => {
  const plain = (view, app) => {
    const parts = cardParts(view, app);
    assert.ok(parts[0].classList.contains("sit-sl-tag"));
    assert.deepEqual(parts.map((p) => p.textContent), [view.tag, "One line.", "Another."]);
  };
  const t = setup();
  for (const kind of ["opp", "safety", "fg", "pat", "onside", "halftime", "other"]) plain(viewOf(t, kind), t.app);
  plain(viewOf(t, "opp"), undefined);
  plain(viewOf(t, "opp"), { game: { mode: "daily" } });
  pick(t.s);
  plain(viewOf(t, "fg"), t.app);
  plain(viewOf(t, "pat"), t.app);
  onward(t);
  for (const kind of ["safety", "onside", "halftime", "fg"]) plain(viewOf(t, kind), t.app);
  t.g.recap = { ...t.g.recap, opponentDrive: { note: "Only words." } };
  plain(viewOf(t, "opp"), t.app);
  t.g.sitGame.drives = [];
  plain(viewOf(t, "opp"), t.app);
});

// ------------------------------------------------------------ replay

test("the card steps aside for a replay and comes back with its banner", () => {
  const stage = new FakeEl("div"), banner = new FakeEl("div"), card = new FakeEl("div");
  const big = h("div", { class: "big good", text: "Extra point good" });
  big.offsetHeight = 60; banner.append(big);
  card.getBoundingClientRect = () => ({ height: 100 });
  const pic = { size: { w: 1440, h: 900 }, screen: () => ({ y: 300 }) };
  const p = createSidelinePlacer({ stage, banner, card }), app = { sideline: {} }, clear = { top: 56, bottom: 100 };
  p.place(app.sideline, pic, clear); p.shown(app);
  const at = stage.style.getPropertyValue("--sb-card");
  for (const early of [false, true]) {
    banner.hidden = true; app.replay = {};
    p.shown(app); p.shown(app);
    assert.ok(card.hidden && banner.hidden);
    app.replay = null;
    if (early) {
      p.place(app.sideline, pic, { top: 56, bottom: 500 });
      assert.ok(!card.hidden && !banner.hidden, "back on the first frame");
      assert.equal(stage.style.getPropertyValue("--sb-card"), at, "where it stood");
    }
    p.shown(app);
    p.place(app.sideline, pic, clear);
    assert.ok(!card.hidden && !banner.hidden);
    assert.equal(card.getAttribute("data-tone"), "good");
    assert.equal(stage.style.getPropertyValue("--sb-card"), at);
  }
  // A view left during its replay brings nothing back.
  banner.hidden = true; app.replay = {};
  p.shown(app);
  app.replay = null; app.sideline = null;
  p.clear();
  assert.ok(card.hidden && banner.hidden);
  // A banner that was never this view's stays away.
  card.hidden = false; app.sideline = {};
  p.shown(app);
  app.replay = {}; p.shown(app);
  app.replay = null; p.shown(app);
  assert.ok(!card.hidden && banner.hidden);
});

// ------------------------------------------------------------ strips and fit

test("the stack clears the strip under the screen where there is room", () => {
  const base = { foot: 300, top: 56, bottom: 800, height: 200, view: 900 };
  assert.equal(stackTop({ ...base, under: 420 }), 434);
  assert.equal(stackTop({ ...base, under: 700 }), 387, "no room: as before");
  const heights = { "": 260, snug: 200, tight: 150 };
  const fit = (o) => fitStack({ foot: 300, top: 56, bottom: 800, lead: 68, view: 900, measure: (f) => heights[f], ...o });
  assert.equal(fit({}).fit, "");
  assert.equal(fit({ under: 400 }).fit, "");
  assert.deepEqual(fit({ under: 480 }), { fit: "snug", height: 200, top: 494 });
  assert.equal(fit({ under: 540 }).fit, "", "one step at most for the strip");
  assert.equal(fit({ bottom: 620 }).fit, "snug");
  assert.equal(fit({ bottom: 560 }).fit, "tight");
});

test("the strip is found in either kind of new stadium", () => {
  const first = { at: [...FIRST_STRIP.screen], w: 38, h: 19 };
  const pic = (world) => ({ isNew: true, world: { world } });
  assert.equal(farStrip(pic({ board: first })), FIRST_STRIP);
  assert.equal(farStrip({ isNew: false }), null);
  assert.equal(farStrip(pic({ board: { at: [26, 160, 40], w: 40, h: 20 } })), null);
  const quad = (x0, x1, y, z0, z1) => [x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1];
  const pos = [...quad(6, 46, 160, 28, 48), ...quad(14, 38, 159, 22, 25), ...quad(14, 38, 130, 1, 3), ...quad(14, 38, -60, 22, 25)];
  const idx = [0, 4, 8, 12].flatMap((i) => [i, i + 1, i + 2, i, i + 2, i + 3]);
  const screen = { at: [26, 160, 38], w: 40, h: 20, facing: [0, -1, 0] };
  const want = { at: [26, 159, 23.5], w: 24, h: 3 };
  assert.deepEqual(stripIn(pos, idx, screen), want);
  assert.equal(stripIn(pos.slice(0, 12), idx.slice(0, 6), screen), null);
  const mesh = { name: "scoreboard", geometry: { attributes: { position: { array: pos, itemSize: 3 } }, index: { array: idx } } };
  assert.deepEqual(farStrip(pic({ board: screen, parts: { stadium: { group: { children: [mesh] } } } })), want);
});

test("the stylesheet keeps to the design's tokens and honors reduced motion", () => {
  const css = read("qb/fp/scoreboard-sideline.css"), tokens = read("qb/fp/menus-tokens.css");
  for (const [, t] of css.matchAll(/var\((--ds-[a-z0-9-]+)/g)) assert.ok(tokens.includes(`${t}:`), t);
  assert.ok(!/backdrop-filter|https?:|data:|blob:/.test(css));
  assert.match(css, /prefers-reduced-motion: reduce/);
});
