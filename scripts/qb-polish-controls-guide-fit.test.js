"use strict";

// First Person's guide beside the reworked HUD: the wait after a call at
// the line, the result bar's own words, and room for the field on a phone
// held sideways.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);
const ctl = (file) => load(`fp/js/controls/${file}`);

const PASS = { kind: "pass", setTime: 1.3, boot: false, drift: false, canMove: true };
const DESK = { device: "desktop", source: "mouse", cam: "helmet", play: PASS, clock: 20, count: 2, huts: 0, reads: 4 };
const TOUCH = { ...DESK, device: "touch", source: "touch" };
const THROW = { id: "throw", mode: "card", pre: "line" };
const VALUES = [-2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2];
const R = (left, top, right, bottom) => ({ left, top, right, bottom });
const over = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

test("a call at the line that re-keys the play reads as a wait", async () => {
  const [{ createReader }, { keyIsHere }] = await Promise.all([ctl("guide-read.js"), load("fp/js/first-key.js")]);
  for (const mode of ["daily", "situation"]) {
    const s = { phase: "presnap", drop: { setTime: 1.2 }, dropKey: "gun3", concept: "drive", snapCount: 2, huts: 0, reads: [1, 2, 3] };
    const app = { state: s, game: { mode }, scenario: { analysis: {} }, keying: null };
    const flow = { keyPending: () => !!app.keying };
    const reader = createReader({ app, view: { mode: "helmet" } });
    let o = reader.read({ w: 390, h: 844 });
    assert.deepEqual([o.reading, o.rereading, o.queued], [false, false, false]);
    app.keying = { want: "x", huts: 0 };
    o = reader.read({ w: 390, h: 844 });
    assert.deepEqual([o.reading, o.rereading, o.queued], [true, true, false]);
    assert.equal(o.reading, !keyIsHere(app, flow));
    app.keying.huts = 2;
    o = reader.read({ w: 390, h: 844 });
    assert.deepEqual([o.reading, o.queued, o.armed], [true, true, true]);
    app.keying = null;
    app.scenario = {};
    o = reader.read({ w: 390, h: 844 });
    assert.equal(o.reading, !keyIsHere(app, flow));
    assert.equal(o.rereading, false);
    assert.equal(o.barUp, null);
    assert.equal(reader.read({ labels: { bar: true } }).barUp, true);
  }
});

test("the card never asks for a press on a waiting button", async () => {
  const { copyFor, copyKey } = await ctl("guide-copy.js");
  const waiting = { primary: "Reading…", card: true, wait: true };
  for (const o of [DESK, TOUCH]) {
    for (const more of [{ reading: true }, { labels: waiting }, { reading: true, labels: waiting }, { labels: { ...waiting, primary: "Snap armed" } }]) {
      const c = copyFor(THROW, { ...o, ...more });
      assert.equal(c.act.input, null);
      assert.ok(!c.act.point);
      assert.ok(!/Reading/.test(c.act.text));
    }
    assert.match(copyFor(THROW, { ...o, reading: true, queued: true, armed: true, huts: 2 }).act.text, /^Snapping/);
    assert.equal(copyFor(THROW, { ...o, labels: { primary: "Hut", card: true, wait: false } }).act.point, "primary");
    assert.notEqual(copyKey(THROW, { ...o, labels: waiting }), copyKey(THROW, { ...o, labels: { ...waiting, wait: false } }));
  }
});

test("grade names and numbers are the result bar's", async () => {
  const [G, bar] = await Promise.all([ctl("guide-grade.js"), load("fp/js/hud/result-model.js")]);
  for (const v of VALUES) {
    const b = bar.gradeOf({ play: v });
    assert.equal(G.gradeName(v), b.label);
    assert.equal(G.gradeShown(v), b.text);
    assert.ok(G.gradeHeadline(v).startsWith(`${b.label}: `));
    const e = G.explainGrade({ play: v, why: "Something new." }, { kind: "complete" });
    assert.deepEqual([e.name, e.shown, e.tone], [b.label, b.text, b.tier]);
    assert.ok(G.GRADE_SCALE.some((t) => t.tone === e.tone && t.name === b.label));
  }
  assert.equal(G.GRADE_SCALE.length, 5);
});

test("the grade card follows the live labels and adds to the bar", async () => {
  const [G, { copyFor, copyKey }] = await Promise.all([ctl("guide-grade.js"), ctl("guide-copy.js")]);
  const grade = G.explainGrade({ play: -0.5, ceiling: 0.5, checks: { decision: "right", verdict: "late" }, why: "Late." }, { kind: "complete" });
  const v = { id: "grade", mode: "card", grade };
  const why = "Late to Y: the Mike was closing on him.";
  const labels = { primary: "Next Snap", card: false, wait: false, bar: true, breakdown: "Breakdown", grade: { name: "Decision grade", text: "-0.5", word: "Minus play", why } };

  const d = copyFor(v, { ...DESK, labels });
  assert.equal(d.act.text, "Next Snap");
  assert.equal(d.act.point, "next");
  assert.equal(d.eyebrow, "Decision grade");
  assert.match(d.title, /^Minus play: /);
  assert.equal(d.grade.shown, "-0.5");
  assert.deepEqual(d.grade.scale.filter((t) => t.on).map((t) => t.name), ["Minus play"]);
  assert.notEqual(d.text, why);
  assert.notEqual(d.text, grade.line);
  assert.ok(`${d.title} ${d.text} ${d.act.text}`.split(/\s+/).length <= 26);

  const t = copyFor(v, { ...TOUCH, labels });
  assert.equal(t.act.input.button, "Next Snap");

  // Reworded on the bar, reworded on the card.
  const other = { ...labels, primary: "Carry on", grade: { name: "Read score", text: "\u22120.5", word: "Costly", why } };
  const r = copyFor(v, { ...DESK, labels: other });
  assert.deepEqual([r.act.text, r.eyebrow, r.grade.shown, r.grade.name], ["Carry on", "Read score", "\u22120.5", "Costly"]);
  assert.match(r.title, /^Costly: /);
  assert.notEqual(copyKey(v, { ...DESK, labels }), copyKey(v, { ...DESK, labels: other }));

  for (const o of [DESK, TOUCH]) {
    const held = copyFor(v, { ...o, sitHold: true, labels: { ...labels, primary: "", breakdown: "Details" } });
    assert.equal(held.act.point, "breakdown");
    assert.equal(o.device === "touch" ? held.act.input.button : held.act.text, "Details");
  }
  assert.equal(copyFor(v, DESK).act.text, "Next Snap");
  assert.equal(copyFor(v, DESK).text, grade.line);
  assert.ok(!/caught or not/.test(G.gradeLesson({ studied: true }, "Graded on the read. Late.")));
});

test("on a phone held sideways the card lies above the field", async () => {
  const { isShort, stripRooms, placeCard, fieldZone } = await ctl("guide-place.js");
  assert.ok(isShort(844, 390));
  assert.ok(!isShort(390, 844) && !isShort(1366, 650));
  const inset = { left: 47, right: 47, top: 12, bottom: 21 };
  const hard = [R(47, 20, 204, 52), R(677, 12, 797, 58), R(47, 204, 287, 369), R(496, 328, 797, 369)];
  const rooms = stripRooms({ w: 844, h: 390, hard, inset, gap: 8 });
  assert.ok(rooms.length >= 2);
  const [first] = rooms;
  assert.ok(first.left >= 204 && first.left + first.width <= 677 && first.width >= 400);
  for (const r of rooms) {
    assert.ok(r.most >= 70, JSON.stringify(r));
    const box = R(r.left, r.top, r.left + r.width, r.top + r.most);
    for (const h of hard) assert.ok(!over(box, h), JSON.stringify([box, h]));
    assert.ok(box.bottom <= 390 * 0.45);
  }
  assert.ok(first.top + first.most <= fieldZone(844, 390).top + 1);

  const p = placeCard({ w: 844, h: 390, cw: 340, ch: 120, hard, inset, gap: 8 });
  assert.ok(p.clear && p.top < 100);
  const low = placeCard({ w: 844, h: 390, cw: 340, ch: 120, hard, inset, gap: 8, low: true });
  assert.ok(low.clear && low.top > p.top);

  const bar = R(47, 278, 797, 369);
  const [post] = stripRooms({ w: 844, h: 390, hard: [hard[0], bar], near: bar, scene: "post", inset, gap: 8 });
  assert.equal(post.bottom, 270);
  assert.equal(post.left + post.width, 797);
});

test("the grade card sits by the bar's grade and a choice cue by its panel", async () => {
  const { placeCard } = await ctl("guide-place.js");
  const bar = R(173, 491, 1193, 626);
  const p = placeCard({ w: 1366, h: 650, cw: 420, ch: 220, hard: [bar], near: bar, scene: "post", edge: 24, gap: 10, align: "right" });
  assert.ok(p.clear);
  assert.equal(p.top + 220, 481);
  assert.ok(p.left + 420 >= 1193);
  const panel = R(520, 600, 920, 700);
  const c = placeCard({ w: 1440, h: 900, cw: 300, ch: 50, hard: [panel], near: panel, scene: "live", edge: 24, gap: 10 });
  assert.deepEqual([c.left, c.top], [570, 540]);
});

test("the tightest card keeps its advice, and tips keep their extensions", () => {
  const css = fs.readFileSync(path.join(ROOT, "qb", "fp", "controls.css"), "utf8");
  for (const m of css.matchAll(/([^{}]*fpg-tighter[^{}]*)\{([^}]*)\}/g)) {
    if (/display:\s*none/.test(m[2])) assert.ok(!/fpg-text|fpg-rows|fpg-act(?!\.onward)/.test(m[1]), m[1]);
  }
  const tips = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "controls", "guide-tips.css"), "utf8");
  assert.ok(!/backdrop-filter|https?:\/\/|data:/.test(tips));
  for (const m of tips.matchAll(/var\(--ds-[\w-]+(.)/g)) assert.equal(m[1], ",", `${m[0]} has a fallback`);
  const view = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "controls", "guide-view.js"), "utf8");
  for (const k of ["i.pad", "point.sel", "point.text", "c.meter", "c.tip", '"Got it"', "export const addIcons", '"up"', '"down"']) assert.ok(view.includes(k), k);
});
