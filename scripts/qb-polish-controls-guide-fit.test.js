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

// A small stand-in game for the steps.
function game(S, opts = {}) {
  const saved = [];
  const g = S.createSteps({ save: (p) => saved.push(JSON.parse(JSON.stringify(p))), ...opts });
  let o = { key: 0, phase: "" };
  const r = {
    g,
    saved,
    get o() {
      return o;
    },
    set(more = {}, sec = 0.1) {
      o = { ...o, ...more };
      let v = g.tick(o, 0);
      for (let t = 0; t < sec - 1e-9; t += 0.1) v = g.tick(o, 0.1);
      return v;
    },
    line(more = {}) {
      o = { key: o.key + 1, phase: "line", stage: "line", held: false, play: PASS, playSig: "x", canMoveEver: true, ...DESK, yaw: 0, t: 0, holding: true, ...more };
      return r.set();
    },
    go() {
      return r.set({ phase: "live", t: 1.4, canPass: true });
    },
    end(more = {}, sec = 1.5, type = "bullet") {
      r.set({ thrown: type, holding: false, canPass: false });
      return r.set({ phase: "post", grade: { id: "any-plus", value: 0.5 }, result: "complete", ...more }, sec);
    },
  };
  return r;
}
const reload = (S, p) => S.loadProgress({ getItem: () => JSON.stringify(p) });

test("a tutorial asked for mid-play says so on the result", async () => {
  const [S, { copyFor }] = await Promise.all([ctl("guide-steps.js"), ctl("guide-copy.js")]);
  const r = game(S, { progress: { ...S.blankProgress(), status: "skipped" } });
  r.line();
  r.go();
  r.g.replay(r.o);
  assert.equal(r.set(), null);
  assert.equal(r.set({ phase: "after" }), null);
  const v = r.set({ phase: "post" }, 6);
  assert.deepEqual([v.id, v.mode], ["soon", "note"]);
  assert.equal(r.set({ breakdown: true }), null);
  const labels = { primary: "Next Snap", bar: true };
  const d = copyFor(v, { ...DESK, labels });
  assert.match(d.title, /next snap/);
  assert.match(d.text, /Next Snap/);
  assert.equal(d.point, "next");
  assert.ok(!JSON.stringify(copyFor(v, { ...TOUCH, labels })).includes('"keys"'));
  assert.match(copyFor(v, { ...DESK, over: true, labels: { primary: "See your day", bar: true } }).title, /next game/);
  assert.ok(!copyFor(v, { ...DESK, sitHold: true, labels: { primary: "", bar: true } }).point);
  assert.equal(r.line().id, "look");
});

test("a tutorial asked for late carries on into the next game", async () => {
  const S = await ctl("guide-steps.js");
  const r = game(S);
  r.line({ last: true });
  r.g.replay(r.o);
  r.set();
  r.go();
  assert.equal(r.end({ over: true }).id, "grade");
  r.set({ held: true });
  assert.equal(r.g.status, "active");
  const kept = reload(S, r.saved.at(-1));
  assert.equal(kept.asked, true);
  r.set({ key: 0, phase: "", held: false });
  assert.equal(r.line().id, "lob");
  const again = game(S, { progress: kept });
  assert.equal(again.line().id, "lob");
  again.go();
  again.end({}, 1.5, "lob");
  assert.equal(again.line().id, "move");
  again.go();
  again.set({ moved: "climb" });
  assert.equal(again.end().id, "done");

  // The natural flow still ends with the game.
  const n = game(S);
  n.line({ last: true });
  n.go();
  n.end({ over: true });
  assert.equal(n.g.status, "done");
});

test("a quick pause keeps the last snap's grade card, and a reload keeps the status", async () => {
  const S = await ctl("guide-steps.js");
  for (const asked of [false, true]) {
    const r = game(S);
    r.line({ last: true });
    if (asked) {
      r.g.replay(r.o);
      r.set();
    }
    r.go();
    assert.equal(r.end({ over: true }, 0.3).id, "grade");
    assert.equal(r.set({ held: true }), null);
    assert.equal(r.set({ held: false }, 2).id, "grade");
    assert.equal(r.g.status, asked ? "active" : "done");
  }
  const progress = { ...S.blankProgress(), status: "active", learned: ["call"] };
  const g = S.createSteps({ progress, returning: true });
  assert.deepEqual([g.status, g.running, g.idle], ["active", true, false]);
  assert.equal(S.createSteps({ progress: { ...progress }, enabled: false }).status, "new");
  assert.equal(g.skip(), true);
});

test("Backspace just after a menu closes is let go", async () => {
  const { createBackGuard } = await ctl("guide-steps.js");
  const b = createBackGuard();
  assert.equal(b.press(false), true);
  b.tick(true, 0.1);
  assert.equal(b.press(true), false);
  for (let i = 0; i < 4; i++) {
    b.tick(false, 0.7);
    assert.equal(b.press(false), false, "each press extends the wait");
  }
  b.tick(false, 1.1);
  assert.equal(b.press(false), true);
});

test("in a Daily the grade card ties snap grades to the day's", async () => {
  const [G, GR, { copyFor, copyKey }, { createReader }] = await Promise.all([ctl("guide-grade.js"), load("js/sim/grading.js"), ctl("guide-copy.js"), ctl("guide-read.js")]);
  assert.equal(GR.dayGrade([2, 2, 2]), 100);
  assert.ok(GR.dayGrade([1, -0.5]) < GR.dayGrade([1, 1]));
  assert.match(G.DAY_LESSON, /out of 100/);
  const grade = G.explainGrade({ play: -1, ceiling: 0.5, checks: { decision: "worse", verdict: "late" }, why: "Late." }, { kind: "complete" });
  const v = { id: "grade", mode: "card", grade };
  const labels = { primary: "See your day", bar: true, grade: { name: "Decision grade", text: "-1.0", word: "Danger play", why: "Late to Y." } };
  const c = copyFor(v, { ...DESK, daily: true, over: true, labels });
  assert.ok(c.text.includes(G.DAY_LESSON));
  assert.ok(`${c.title} ${c.text} ${c.act.text}`.split(/\s+/).length <= 26, c.text);
  assert.ok(!copyFor(v, { ...DESK, situation: true, labels }).text.includes(G.DAY_LESSON));
  assert.notEqual(copyKey(v, { ...DESK, daily: true }), copyKey(v, DESK));
  const read = (mode) => createReader({ app: { state: { phase: "presnap" }, game: { mode } }, view: {} }).read();
  assert.deepEqual([read("daily").daily, read("situation").daily], [true, false]);
});

test("desktop huddle and last-snap actions use the button's label", async () => {
  const { copyFor, namedAct } = await ctl("guide-copy.js");
  const labels = { primary: "Break huddle", card: true };
  for (const v of [{ id: "call", mode: "card" }, { id: "lob", mode: "card", pre: "huddle" }]) {
    assert.equal(copyFor(v, { ...DESK, labels }).act.text, "Break huddle");
    assert.equal(copyFor(v, DESK).act.text, "To the line");
  }
  const v = { id: "grade", mode: "card", grade: { id: "x", value: 0, tone: "even", line: "Fine." } };
  assert.equal(copyFor(v, { ...DESK, over: true, labels: { primary: "Day's result", bar: true } }).act.text, "Day's result");
  const tip = { mode: "card", act: { input: { keys: ["Space"] }, text: "Go to the line", point: "primary" } };
  assert.equal(namedAct(tip, { phase: "huddle", labels }).act.text, "Break huddle");
  assert.equal(namedAct(tip, { phase: "line", labels }), tip);
});

test("on a phone held sideways a lesson waits for the radio caption", async () => {
  const [S, { createReader }] = await Promise.all([ctl("guide-steps.js"), ctl("guide-read.js")]);
  const reader = createReader({ app: { state: { phase: "presnap" }, game: { mode: "situation" } }, view: {} });
  assert.equal(reader.read({ w: 844, h: 390, labels: { radio: true } }).captionUp, true);
  assert.equal(reader.read({ w: 1440, h: 900, labels: { radio: true } }).captionUp, false);
  assert.equal(reader.read({ w: 390, h: 844, labels: { radio: true } }).captionUp, false);
  const r = game(S);
  assert.equal(r.line({ captionUp: true, clock: 25, stage: "call", busy: true }), null);
  assert.equal(r.set({ busy: false, stage: "line" }, 6), null);
  assert.equal(r.g.hushed, true);
  assert.equal(r.set({ captionUp: false }).id, "look", "the wait costs the lesson no time");
  assert.equal(r.g.hushed, false);
  assert.ok(r.set({ captionUp: true }, S.TUNING.caption + 1), "a caption that stays doesn't hold it for good");

  // While the coach talks, the control alone between the score and the clock.
  const [{ copyFor }, { rowSpot }] = await Promise.all([ctl("guide-copy.js"), ctl("guide-place.js")]);
  const t = game(S);
  const v = t.line({ captionUp: true, stage: "call", urgent: true });
  assert.deepEqual([v.id, v.cue, v.brief], ["throw", "throw", true]);
  const c = copyFor(v, TOUCH);
  assert.ok(c.brief && !c.live && !c.point);
  assert.equal(t.set({ stage: "line" }), null);
  assert.equal(t.set({ captionUp: false }).mode, "card");
  assert.equal(t.line({ captionUp: true, urgent: true }).mode, "card", "the tail of a huddle's call holds nothing");
  const inset = { left: 47, right: 47, top: 12, bottom: 21 };
  const hard = [R(47, 18, 365, 50), R(677, 12, 797, 56), R(297, 66, 651, 181), R(47, 130, 287, 305)];
  const at = rowSpot({ w: 844, cw: 240, ch: 34, hard, inset, gap: 10 });
  assert.ok(at.left >= 375 && at.left + 240 <= 667 && at.top + 34 <= 56);
  assert.equal(rowSpot({ w: 844, cw: 320, ch: 34, hard, inset, gap: 10 }), null);
});

test("a replayed call is waited out like the first, and special plays get a cue", async () => {
  const [S, { copyFor, namedAct }, { snapAct }, { createReader }] = await Promise.all([ctl("guide-steps.js"), ctl("guide-copy.js"), ctl("guide-kit.js"), ctl("guide-read.js")]);
  const reader = createReader({ app: { state: { phase: "presnap" }, game: { mode: "daily" }, flow: { stage: "call", lineReplay: true } }, view: {} });
  assert.equal(reader.read({ w: 844, h: 390, labels: { radio: true } }).replayed, true);
  for (const first of [false, true]) {
    const r = game(S);
    r.line({ urgent: true, ...(first ? { captionUp: true, stage: "call" } : {}) }, 0.1);
    r.set({ captionUp: false, stage: "line" }, 1);
    const v = r.set({ captionUp: true, replayed: true }, 15);
    assert.ok(v && v.brief, "the cue stands in for the card");
    r.set({ replayed: false }, 0.5);
    assert.ok(r.g.hushed, "through the caption's tail");
    assert.equal(r.set({ captionUp: false }).mode, "card");
    assert.ok(r.set({ captionUp: true, replayed: true }, 10).brief, "each replay gets its own time");
  }
  for (const kind of ["run", "option", "rpo"]) {
    const r = game(S, { progress: { ...S.blankProgress(), status: "active", learned: ["call", "look", "throw", "grade"] } });
    const v = r.line({ captionUp: true, stage: "call", play: { ...PASS, kind } });
    assert.ok(v && v.brief, kind);
    for (const o of [DESK, TOUCH]) assert.ok(copyFor(v, o).title, kind);
  }
  const o = { ...TOUCH, phase: "line", labels: { primary: "Reading…", wait: true } };
  const tip = { mode: "card", act: snapAct(o) };
  assert.deepEqual(namedAct(tip, o).act, { input: null, text: "Getting the play ready…" });
});

test("a flat card shares its line fairly or puts the rows under the text", async () => {
  const { shareLine } = await ctl("guide-place.js");
  // A short text gives way to a long row.
  const w = shareLine(360, 150, 280, 60);
  assert.ok(w >= 150 / 2 && 360 - w - 60 >= 280 / 2, `${w}`);
  // Neither takes more than one line needs while the other wraps.
  assert.ok(shareLine(500, 100, 500, 60) <= 102);
  // Too much for one line: the rows go under the text.
  assert.equal(shareLine(350, 270, 280, 105), null);
  const css = fs.readFileSync(path.join(ROOT, "qb", "fp", "controls.css"), "utf8");
  assert.match(css, /\.fpg-flat\.fpg-stack [^{]*\.fpg-rows \{[^}]*order: 4;[^}]*flex: 1 1 100%/);
});

test("a tutorial asked for mid-play doesn't urge a next snap the clock won't reach", async () => {
  const [{ createReader }, { copyFor, copyKey }] = await Promise.all([ctl("guide-read.js"), ctl("guide-copy.js")]);
  const series = { quarter: 4, clock: 50, running: true };
  const game = { mode: "situation", needRunoff: true, tempo: false, sitGame: { series } };
  const app = { state: { phase: "dead", drop: { setTime: 1.2 } }, game, lastEntry: {} };
  let asked = 0;
  const sitActions = () => {
    asked += 1;
    return { nextRunoff: { expires: series.clock <= (game.tempo ? 8 : 30) } };
  };
  const reader = createReader({ app, view: { mode: "helmet" }, sitActions });
  const v = { id: "soon", mode: "note" };
  const read = () => reader.read({ labels: { primary: "Next Snap", bar: true } });
  assert.equal(copyFor(v, read()).point, "next", "an ordinary running clock");
  const before = copyKey(v, read());
  assert.equal(asked, 1, "asked once while nothing changes");
  series.clock = 12;
  const c = copyFor(v, read());
  assert.ok(!c.point && !c.text && !c.input);
  assert.match(c.title, /Tutorial/);
  assert.notEqual(copyKey(v, read()), before);
  game.tempo = true;
  assert.equal(copyFor(v, read()).point, "next", "hurry-up still gets there");
  series.running = false;
  assert.equal(read().sitEnds, false);
});
