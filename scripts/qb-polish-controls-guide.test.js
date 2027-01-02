"use strict";

// First Person's first-time guide: when it runs, its lessons, its words,
// where it sits and what it says about a grade.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);
const ctl = (file) => load(`fp/js/controls/${file}`);
const DIR = path.join(ROOT, "qb", "fp", "js", "controls");

const memory = (init = {}) => {
  const data = { ...init };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => (data[k] = String(v)) };
};
const params = (q) => new URLSearchParams(q);
const PASS = { kind: "pass", setTime: 1.3, boot: false, drift: false, canMove: true };
const GRADE = { id: "worse", value: -0.5, text: "-0.5", headline: "Below expected", tone: "minus", line: "Another receiver was the better choice.", basis: "Basis.", at: 0.4 };

// A stand-in game that feeds the steps one snap at a time.
function rig(S, opts = {}) {
  const saved = [];
  const g = S.createSteps({ save: (p) => saved.push(JSON.parse(JSON.stringify(p))), ...opts });
  let key = 0;
  let o = null;
  const r = {
    g,
    saved,
    get o() {
      return o;
    },
    wait(sec = 0.1) {
      let v = g.tick(o, 0);
      for (let t = 0; t < sec - 1e-9; t += 0.1) v = g.tick(o, 0.1);
      return v;
    },
    set(more, sec) {
      o = { ...o, ...more };
      return r.wait(sec);
    },
    snap(more = {}, play = {}) {
      key += 1;
      o = { key, phase: "huddle", stage: "call", held: false, play: { ...PASS, ...play }, playSig: `${key}`, canMoveEver: true, device: "desktop", source: "mouse", cam: "helmet", yaw: 0, clock: 20, huts: 0, count: 1, t: 0, holding: true, reads: 4, ...more };
      return r.wait();
    },
    line() {
      r.set({ stage: "walk", skipped: true });
      return r.set({ phase: "line", stage: "line" }, 1.5);
    },
    look() {
      r.set({ yaw: 0.2 });
      return r.set({ yaw: 0.45 });
    },
    go(t = 0) {
      r.set({ phase: "live", t: 0, canPass: o.play.kind === "pass" || o.play.kind === "rpo" });
      return r.at(t);
    },
    at(t) {
      return r.set({ t, canClimb: true });
    },
    throw(type = "bullet") {
      o = { ...o, thrown: type, holding: false, canPass: false };
      g.note("throw", { id: "X", type }, o);
      return r.wait();
    },
    move(move = "climb") {
      o = { ...o, moved: move };
      g.note("move", { move }, o);
      return r.wait();
    },
    end(more = {}, sec = 1.5) {
      r.set({ phase: "after", holding: false, ...more });
      return r.set({ phase: "post", grade: GRADE, result: "complete", ...more }, sec);
    },
    // One whole snap, doing what is asked.
    play(more = {}, play = {}) {
      r.snap(more, play);
      let v = r.line();
      if (v && v.id === "look") {
        r.look();
        v = r.wait(1);
      }
      r.go(1.4);
      if (v && v.id === "move") r.move();
      r.throw(v && v.id === "lob" ? "lob" : "bullet");
      r.end(more.over ? { over: true } : {});
      return v && v.id;
    },
  };
  return r;
}

test("the guide stays out of scripted and automated pages unless asked for", async () => {
  const { guideGate } = await ctl("guide-steps.js");
  const person = { webdriver: false, userAgent: "Mozilla/5.0 Chrome/140" };
  assert.equal(guideGate({ params: params(""), nav: person }).on, true);
  for (const q of ["autostart", "debug", "bench", "guide=0"]) assert.equal(guideGate({ params: params(q), nav: person }).on, false, q);
  assert.equal(guideGate({ params: params(""), bench: true, nav: person }).on, false);
  assert.equal(guideGate({ params: params(""), nav: { webdriver: true } }).on, false);
  assert.equal(guideGate({ params: params(""), nav: { userAgent: "HeadlessChrome/140" } }).on, false);
  assert.deepEqual(guideGate({ params: params("debug&autostart&guide=1"), nav: { webdriver: true } }), { on: true, fresh: true });
});

test("progress is kept, and unreadable storage starts fresh", async () => {
  const S = await ctl("guide-steps.js");
  const st = memory();
  S.saveProgress(st, { ...S.blankProgress(), status: "skipped", learned: ["call"] });
  assert.ok(st.data["qb-fp:guide:v1"]);
  assert.equal(S.loadProgress(st).status, "skipped");
  assert.deepEqual(S.loadProgress(st).learned, ["call"]);
  assert.deepEqual(S.loadProgress(memory({ [S.GUIDE_STORE]: "{oops" })), S.blankProgress());
  assert.deepEqual(S.loadProgress(memory({ [S.GUIDE_STORE]: '{"status":"x","learned":["nope"],"tries":{"lob":"a"}}' })), S.blankProgress());
  const broken = { getItem() { throw new Error("no"); }, setItem() { throw new Error("no"); } };
  assert.deepEqual(S.loadProgress(broken), S.blankProgress());
  S.saveProgress(broken, S.blankProgress());
});

test("a returning player isn't started on the guide, and can start it", async () => {
  const S = await ctl("guide-steps.js");
  for (const p of [null, {}, { playbook: "x", sound: false, cam: "sky" }, { daily: {}, dailyResume: {} }]) assert.equal(S.playedBefore(p), false);
  for (const p of [{ daily: { "2026-12-01": { done: true } } }, { dailyResume: { "2026-12-29": { index: 2 } } }, { keysShown: true }, { thumbsShown: true }]) assert.equal(S.playedBefore(p), true);

  const r = rig(S, { returning: true });
  assert.equal(r.snap(), null);
  assert.equal(r.line(), null);
  assert.equal(r.go(1), null);
  assert.equal(r.g.status, "new", "Controls offers to start it");
  assert.equal(r.g.owns, true, "and the old hint stays away");
  const st = memory();
  S.saveProgress(st, r.saved.at(-1));
  assert.equal(S.createSteps({ progress: S.loadProgress(st) }).running, false, "remembered");
  r.snap();
  assert.equal(r.g.replay(r.o), true);
  assert.equal(r.wait().id, "call");
  assert.equal(S.createSteps({ progress: S.loadProgress((S.saveProgress(st, r.saved.at(-1)), st)), returning: true }).running, true, "a guide he started carries on");

  const mid = rig(S, { returning: true, progress: { ...S.blankProgress(), status: "active", learned: ["call", "look", "snap", "throw"] } });
  assert.equal(mid.snap().id, "lob", "a newcomer reloading mid-guide keeps it");
  const off = rig(S, { returning: true, enabled: false });
  assert.equal(off.saved.length, 0);
});

test("three snaps teach everything, each lesson confirmed by doing it", async () => {
  const S = await ctl("guide-steps.js");
  const r = rig(S);
  assert.equal(r.g.status, "new");
  assert.equal(r.snap().id, "call");
  assert.equal(r.g.status, "active");
  assert.equal(r.g.step, "call");
  assert.deepEqual([r.set({ stage: "walk", skipped: true }).mode], ["ok"]);
  let v = r.set({ phase: "line", stage: "line" }, 1.5);
  assert.equal(v.id, "look");
  assert.ok(r.set({ yaw: 0.15 }).meter > 0.3);
  v = r.set({ yaw: 0.4 });
  assert.deepEqual([v.id, v.mode], ["look", "ok"]);
  v = r.wait(1);
  assert.deepEqual([v.id, v.mode, v.pre, v.first], ["throw", "card", "line", true]);
  assert.equal(r.go(0).cue, "throw");
  for (const t of [0.3, 1.5, 2.4, 2.8, 4]) assert.equal(r.at(t).cue, "throw", "the same line all play long");
  v = r.throw();
  assert.deepEqual([v.mode, v.what, v.live], ["ok", "throw", true]);
  v = r.end();
  assert.deepEqual([v.id, v.grade], ["grade", GRADE]);

  v = r.snap();
  assert.deepEqual([v.id, v.mode], ["grade", "ok"]);
  v = r.wait(1);
  assert.deepEqual([v.id, v.pre], ["lob", "huddle"]);
  assert.equal(r.line().id, "lob");
  assert.equal(r.go(0.1).cue, "either");
  assert.equal(r.at(3).cue, "either");
  assert.equal(r.set({ lobReady: true }).cue, "release");
  assert.equal(r.throw("lob").what, "lob");
  assert.equal(r.end(), null);

  assert.equal(r.snap().id, "move");
  r.line();
  assert.equal(r.go(0.2).cue, "move");
  assert.equal(r.at(1.3).cue, "move");
  assert.equal(r.move().what, "moved");
  assert.equal(r.wait(0.8).cue, "throw");
  assert.equal(r.throw().what, "move");
  assert.equal(r.end().id, "done");
  assert.equal(r.g.status, "done");
  assert.equal(r.saved.at(-1).status, "done");
  assert.deepEqual(r.g.progress.learned, [...S.LESSONS]);
  assert.equal(r.wait(4), null);
  assert.equal(r.snap(), null);
  assert.equal(r.g.owns, true, "the old toast stays away");
});

test("skipping and replaying", async () => {
  const S = await ctl("guide-steps.js");
  const r = rig(S);
  r.snap();
  assert.equal(r.g.skip(), true);
  assert.equal(r.g.status, "skipped");
  assert.equal(r.wait(), null);
  assert.equal(r.g.skip(), false);
  const again = S.createSteps({ progress: r.saved.at(-1) });
  assert.equal(again.status, "skipped");
  assert.equal(again.owns, true);

  r.go(1);
  assert.equal(r.g.replay(r.o), true);
  assert.equal(r.g.status, "active");
  assert.equal(r.wait(), null, "mid-play it waits for the next snap");
  assert.equal(r.snap().id, "call");

  const off = rig(S, { enabled: false });
  assert.equal(off.snap(), null);
  assert.equal(off.g.owns, false);
  assert.equal(off.g.idle, true);
  off.g.replay(off.o);
  assert.equal(off.wait().id, "call");
});

test("a missed lesson comes back, and the guide lets go in time", async () => {
  const S = await ctl("guide-steps.js");
  const r = rig(S);
  r.snap();
  r.line();
  assert.equal(r.wait(7).id, "throw", "looking gives way to the snap");
  r.go(3);
  assert.equal(r.end({ result: "sack" }).id, "grade");
  r.snap();
  r.line();
  let v = r.wait(7);
  assert.deepEqual([v.id, v.retry], ["throw", true]);
  r.go(3);
  v = r.end({ result: "sack" });
  assert.deepEqual([v.mode, v.what], ["note", "sooner"]);
  for (let i = 0; i < 6 && r.g.status === "active"; i++) {
    r.snap();
    r.line();
    r.go(3);
    r.end({ result: "sack" });
  }
  assert.equal(r.g.status, "done");
  assert.ok(r.g.progress.snaps <= S.TUNING.snaps);
});

test("a player who races ahead is credited and not held up", async () => {
  const S = await ctl("guide-steps.js");
  const r = rig(S);
  r.snap();
  r.set({ phase: "line", stage: "line" });
  r.go(0.5);
  r.move();
  r.throw("lob");
  assert.deepEqual(r.g.progress.learned.filter((l) => ["throw", "lob", "move"].includes(l)), ["throw", "lob", "move"]);
  r.end({}, 0.3);
  r.snap();
  assert.ok(!r.g.progress.learned.includes("grade"), "a glance at the grade isn't reading it");
  r.line();
  r.go(1);
  r.throw();
  assert.equal(r.end().id, "grade");
  assert.equal(r.snap().id, "done");
  assert.equal(r.g.status, "done");
});

test("plays a lesson can't apply to", async () => {
  const S = await ctl("guide-steps.js");
  const r = rig(S);
  r.snap({}, { kind: "run" });
  r.line();
  r.look();
  let v = r.wait(1);
  assert.deepEqual([v.id, v.special], ["snap", "run"]);
  assert.equal(r.go(0.5), null);
  assert.equal(r.end({ grade: null, result: "run" }), null);
  assert.equal(r.g.progress.snaps, 0);

  r.snap({}, { kind: "option" });
  assert.equal(r.line().special, "option");
  assert.equal(r.go(0.3).cue, "keep");
  r.end({ result: "run" });

  r.snap({}, { kind: "rpo", setTime: 0.5 });
  assert.equal(r.line().id, "throw");
  assert.equal(r.go(0.2).cue, "quick");
  r.end({ result: "run" });
  assert.equal(r.g.progress.tries.throw, undefined, "handing off on an RPO is no miss");

  r.snap();
  r.line();
  r.set({ phase: "after", result: "delay" });
  assert.equal(r.set({ phase: "post", grade: GRADE }), null);
  assert.equal(r.g.progress.tries.throw, undefined);

  // The film camera has nothing to look around for.
  const sky = rig(S);
  sky.snap({ cam: "sky" });
  assert.equal(sky.line().id, "throw");

  // A quick throw puts moving off for one snap.
  const q = rig(S, { progress: { ...S.blankProgress(), status: "active", learned: ["call", "look", "snap", "throw", "grade", "lob"] } });
  q.snap({}, { setTime: 0.55 });
  assert.equal(q.line(), null);
  q.go(0.6);
  q.throw();
  q.end();
  assert.equal(q.snap({}, { setTime: 0.55 }).id, "move");
});

test("the last snap, a resumed game, situations and menus", async () => {
  const S = await ctl("guide-steps.js");
  const r = rig(S, { progress: { ...S.blankProgress(), status: "active", learned: ["call", "look", "snap", "throw"] } });
  assert.equal(r.snap({ last: true }).id, "lob");
  r.line();
  assert.equal(r.set({ held: true }), null, "hidden behind a menu");
  assert.equal(r.set({ held: false }).id, "lob");
  r.go(1.4);
  r.throw();
  assert.equal(r.end({ over: true }).id, "grade");
  assert.equal(r.g.status, "done");
  assert.equal(r.wait(2).id, "grade", "the card stays until he leaves");

  const sit = rig(S);
  sit.snap({ situation: true, urgent: true });
  assert.equal(sit.line().id, "throw", "nothing extra with the clock running");
  sit.go(1.4);
  sit.throw();
  sit.end();
  assert.equal(sit.play({ situation: true }), "lob");
  assert.equal(sit.g.status, "done", "no extra snap for moving in a situation");
});

test("the turn-sideways advice outlives the lessons, once", async () => {
  const S = await ctl("guide-steps.js");
  const r = rig(S, { progress: { ...S.blankProgress(), status: "skipped" } });
  r.snap({ device: "touch", upright: true });
  assert.equal(r.set({ phase: "line" }).id, "sideways");
  assert.equal(r.wait(5), null);
  r.snap({ device: "touch", upright: true });
  assert.equal(r.set({ phase: "line" }), null);
  assert.equal(r.g.idle, true);
});

test("words fit the device and stay short", async () => {
  const { copyFor, copyKey } = await ctl("guide-copy.js");
  const base = { device: "desktop", source: "mouse", cam: "helmet", play: PASS, clock: 20, count: 1, huts: 0, reads: 4, canClimb: true };
  const devices = [base, { ...base, source: "keys" }, { ...base, device: "touch", source: "touch", upright: true }, { ...base, device: "touch", source: "touch", stickMode: true }];
  const views = [
    { id: "call", mode: "card" },
    { id: "look", mode: "card" },
    { id: "grade", mode: "card", grade: GRADE },
    { id: "done", mode: "note" },
    { id: "sideways", mode: "note" },
    { id: "throw", mode: "note", what: "sooner" },
    { id: "look", mode: "ok", what: "look" },
    ...[undefined, "run", "option", "rpo"].map((special) => ({ id: "snap", mode: "card", pre: "line", special })),
    ...["throw", "lob", "move"].flatMap((id) => ["huddle", "walk", "line"].map((pre) => ({ id, mode: "card", pre }))),
    ...["throw", "quick", "either", "release", "move", "choose", "keep"].map((cue) => ({ id: "move", mode: "live", cue })),
  ];
  const words = (c) => [c.title, c.text, c.aside, c.act && c.act.text, ...(c.rows || []).map((x) => x.text), ...(c.pair || []).map((x) => x.text)].filter(Boolean).join(" ");
  for (const o of devices) {
    for (const v of views) {
      const c = copyFor(v, o);
      assert.ok(c, JSON.stringify(v));
      const w = words(c);
      assert.ok(w.split(/\s+/).length <= (v.mode === "live" ? 6 : 26), w);
      assert.ok(!/undefined|null|[\u2190-\u21ff]/.test(w), w);
      if (o.device === "touch") assert.ok(!JSON.stringify(c).includes('"keys"'), `no keycaps on touch: ${w}`);
      assert.ok(copyKey(v, o));
    }
  }
  // In play the guide says how and leaves the moment to the player.
  for (const o of devices) {
    for (const id of ["throw", "lob", "move"]) {
      for (const cue of ["throw", "either", "move"]) {
        const c = copyFor({ id, mode: "live", cue }, o);
        assert.equal(c.tone, "calm");
        assert.ok(!/\b(now|wait|go|hurry|quick)\b/i.test(words(c)), words(c));
      }
    }
    assert.ok(!/\bnow\b/i.test(copyFor({ id: "move", mode: "ok", what: "moved" }, o).title));
    assert.match(copyFor({ id: "throw", mode: "live", cue: "throw" }, o).title, /throw/);
  }
  assert.match(copyFor({ id: "lob", mode: "card", pre: "line" }, devices[2]).rows[1].text, /tag/);
  const mv = { id: "move", mode: "live", cue: "move" };
  assert.equal(copyFor(mv, devices[2]).point, "scramble");
  assert.equal(copyFor(mv, devices[3]).point, "stick");
  assert.deepEqual(copyFor(mv, devices[0]).input.keys, ["W", "A", "S", "D"]);
  assert.notEqual(copyKey(mv, devices[2]), copyKey(mv, devices[3]));
});

test("the card keeps clear of the HUD", async () => {
  const { placeCard } = await ctl("guide-place.js");
  const R = (left, top, right, bottom) => ({ left, top, right, bottom });
  const over = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  const check = (args) => {
    const p = placeCard(args);
    const box = R(p.left, p.top, p.left + args.cw, p.top + args.ch);
    assert.ok(p.clear);
    assert.ok(box.left >= 0 && box.top >= 0 && box.right <= args.w && box.bottom <= args.h);
    for (const h of [...args.hard, ...(args.soft || [])]) assert.ok(!over(box, h), JSON.stringify([box, h]));
    return p;
  };
  const desk = [R(24, 24, 220, 56), R(1300, 24, 1416, 56), R(24, 692, 312, 876), R(460, 748, 980, 828), R(553, 836, 887, 876)];
  const home = check({ w: 1440, h: 900, cw: 380, ch: 220, hard: desk, edge: 24, gap: 12 });
  assert.deepEqual([home.left + 380, home.top + 220], [1416, 876]);
  const kept = check({ w: 1440, h: 900, cw: 380, ch: 240, hard: desk, edge: 24, gap: 12, keep: home.anchor });
  assert.equal(kept.top + 240, 876);
  check({ w: 1440, h: 900, cw: 380, ch: 220, hard: [...desk, R(1100, 700, 1416, 876)], edge: 24, gap: 12 });

  const phone = [R(12, 12, 160, 56), R(270, 12, 378, 56), R(12, 788, 60, 832), R(140, 788, 378, 832), R(16, 650, 120, 754)];
  check({ w: 390, h: 844, cw: 300, ch: 52, hard: phone, soft: [R(150, 600, 240, 660)], scene: "live" });
  const top = check({ w: 390, h: 844, cw: 366, ch: 200, hard: phone.slice(0, 4) });
  assert.ok(top.top < 100);
  const bar = R(280, 725, 1160, 876);
  check({ w: 1440, h: 900, cw: 380, ch: 220, hard: [bar], near: bar, scene: "post" });
  assert.equal(placeCard({ w: 400, h: 300, cw: 380, ch: 280, hard: [R(0, 0, 400, 100)] }).clear, false);
});

// Real grades from shipped Daily snaps: [line, value, result, ceiling, checks, reason].
const GRADED = [
  ["chains", 0.5, "complete", 0.5, {"decision":"right","verdict":"on","keeps":true}, "Through the sticks in the air: 9 yards."],
  ["deep-missed", 0.5, "incomplete", 0.5, {"decision":"right","verdict":"on","keeps":true}, "Through the sticks in the air: 9 yards."],
  ["too-early-even", 0, "incomplete", 0.5, {"decision":"right","verdict":"early"}, "Thrown before he was on time (from 0.77 s): the expected play."],
  ["late", -0.5, "complete", 0.5, {"decision":"right","verdict":"late"}, "Late."],
  ["worse", -0.5, "incomplete", 0.5, {"decision":"worse","verdict":"anticipation","keeps":true}, "Y was the better read: caught 88% of the time, against 0% for the go."],
  ["late-closed", -1.5, "complete", 0.5, {"decision":"worse","verdict":"late"}, "Late. A defender had already closed on the back. A danger play. Y was the better read: caught 88% of the time, against 50% for the flat."],
  ["late-worse", -0.5, "incomplete", 0.5, {"decision":"worse","verdict":"late"}, "Late. Y was the better read: caught 88% of the time, against 0% for the go."],
  ["sack-held", -1, "sack", 0.5, {}, "Held it: Y was the answer at 1.17 s."],
  ["away-early", -0.5, "incomplete/away", 0.5, {}, "Threw it away from a clean pocket. Y was the answer."],
  ["away-held", -0.5, "incomplete/away", 0.5, {}, "Held it: Y was the answer at 1.17 s. Then threw it away."],
  ["capped", 0.5, "complete", 0.5, {"decision":"sound"}, "Through the sticks in the air: 10 yards, on the move and on the money. Into a 1.1-yard window, but worth no more than the answer's +0.5."],
  ["held", -1.5, "int", 0.5, {"decision":"sound"}, "Held it: Y was the answer at 1.17 s. Off the mark: picked. A danger play."],
  ["ran-early", -0.5, "scramble", 0.5, {}, "Left a clean pocket with the play still on."],
  ["ran-saved", 0, "scramble", 0.5, {}, "Held it: Y was the answer at 1.17 s. Made a play with his legs: the first down."],
  ["sack-back", -2, "sack", 0.5, {}, "Backed up 15 yards behind his drop and took a 20-yard loss."],
  ["shade", 0, "complete", 0.5, {"decision":"right","verdict":"step"}, "Between the beats, a shade before he came clear: the expected play."],
  ["early", -0.5, "complete", 0.5, {"decision":"right","verdict":"earlyBeat"}, "Early: he hadn't cleared the safety yet. A throw there is caught 38% of the time, against 88% on his beat. He got away with it; wait a beat."],
  ["too-early", -0.5, "incomplete", 0.5, {"decision":"right","verdict":"early"}, "Thrown before he was on time (from 1.32 s). His first beat was too early as well: the throw is a beat later, at 1.59 s."],
  ["held-saved", 0.5, "complete", 0.5, {"decision":"right"}, "Held it: Y was the answer at 1.59 s. Through the sticks in the air: 15 yards, on the move and on the money. With the rush on him."],
  ["open-other", -0.5, "complete", 0.5, {"decision":"worse"}, "Y was the open man then."],
  ["off-mark", -0.5, "incomplete", 0.5, {"decision":"right"}, "Off the mark."],
  ["best-even", 0, "complete", 0, {"decision":"right","verdict":"on","keeps":true}, "5 yards in the air, short of the sticks: the expected play."],
  ["away-ok", 0, "incomplete/away", 0, {}, "Threw it away under pressure: the expected play."],
  ["ran-even", 0, "scramble", 0, {}, "A scramble: the expected play."],
  ["deep", 1, "complete", 1, {"decision":"right","verdict":"on","keeps":true}, "A dime: 22 yards in the air."],
  ["ran-plus", 0.5, "scramble", 1, {}, "Made a play with his legs: the first down."],
  ["unstudied", 0, "complete", 0.5, {"decision":"sound"}, "The answer key studied no throw to H: the expected play."],
  ["sack-free", 0, "sack", 0, {}, "Sacked soon after the answer's moment: no charge."],
  ["capped-even", 0, "complete", 0, {"decision":"sound"}, "Through the sticks in the air: 10 yards, on the move and on the money. Into a 0.8-yard window, but worth no more than the answer's 0.0."],
  ["any-even", 0, "complete", 0.5, {"decision":"right"}, "10 yards in the air, on the move: the expected play."],
  ["ran-held", -0.5, "scramble", 0, {}, "Held it: Y was the answer at 1.32 s. A scramble."],
  ["sack-hot", -0.5, "sack", 0.5, {}, "A rusher came free and the hot throw was there."],
  ["defender", -1, "int", 0.5, {"decision":"right"}, "Off the mark: picked. A danger play."],
  ["pressure", 0.5, "complete", 0.5, {"decision":"right"}, "9 yards in the air, on the move. With the rush on him."],
  ["good-even", 0, "complete", 0.5, {"decision":"sound","verdict":"late","keeps":true}, "A sound read. Underneath: the expected play."],
  ["mesh-right", 0, "run", 0.5, {}, "The right read at the mesh: the expected play."],
  ["window", 0.5, "incomplete", 1, {"decision":"sound"}, "10 yards in the air, on the move. Into a 0.9-yard window."],
  ["risky", -1, "incomplete", 0.5, {"decision":"worse","verdict":"early"}, "50% of these throws are picked. A danger play."],
  ["mesh-wrong", -0.5, "run", 0, {}, "The wrong read at the mesh."],
  ["good-missed", 0, "incomplete", 0.5, {"decision":"sound","verdict":"on","keeps":true}, "A sound read. Underneath: the expected play."],
  ["clock", -1, "complete", 0.5, {}, "Tackled in bounds short of the goal with 0:04 left: no time for another snap."],
  ["delay", -0.5, "delay", 0.5, {}, "Delay of game: the clock is his."],
  ["sack-call", -0.5, "sack", 0.5, {}, "The call at the line would have picked him up."],
  ["away-even", 0, "incomplete/away", 0, {}, "No clock-legal answer: throwing it away stops the clock for the next down."],
  ["ran-back", -1, "scramble", 0.5, {}, "Ran backward with the ball for a loss of 6 yards."],
  ["check-run", -0.5, "run", 0.5, {}, "Killed into a loaded box: 8 in the box against 6 blockers."],
  ["call-missed", -0.5, "complete", 0.5, {}, "Missed the call at the line."],
  ["no-answer", 0, "complete", 0, {}, "No good answer after the kill."],
  ["lifted", 0.5, "complete", 0.5, {}, "Underneath. And the call at the line beat the look."],
  ["any-plus", 0.5, "complete", 0.5, {}, "Something new."],
  ["any-minus", -0.5, "complete", 0.5, {}, "Something new."],
];

const MINUS = ["clock", "delay", "sack-held", "sack-back", "sack-call", "sack-hot", "away-held", "away-early", "ran-back", "mesh-wrong", "ran-held", "ran-early", "held", "too-early", "early", "late-closed", "late-worse", "late", "call-missed", "risky", "worse", "open-other", "defender", "off-mark", "any-minus"];
const PLUS = ["ran-plus", "lifted", "deep-missed", "deep", "chains-goal", "chains", "window", "pressure", "capped", "any-plus"];
const EITHER = ["check-run", "mesh-right", "held-saved"];
function sound(e, g, r) {
  const say = `${e.id}: ${g.play} ${r.kind} ${g.why}`;
  if (MINUS.includes(e.id)) assert.ok(g.play < 0, say);
  else if (PLUS.includes(e.id)) assert.ok(g.play > 0, say);
  else if (!EITHER.includes(e.id)) assert.equal(g.play, 0, say);
  if (e.id.startsWith("sack")) assert.equal(r.kind, "sack", say);
  if (e.id.startsWith("ran")) assert.equal(r.kind, "scramble", say);
  if (e.id.endsWith("missed") && e.id !== "call-missed") assert.equal(r.kind, "incomplete", say);
  if (e.id === "best-even" || e.id === "capped-even") assert.equal(g.ceiling, 0, say);
  if (e.id === "ran-plus" && r.togo) assert.ok(r.td || r.yards >= r.togo - 0.5, say);
  if (g.tier) assert.equal(e.tone, g.tier, say);
  assert.ok(e.line.length <= 72, e.line);
}

test("each grade line answers its own reason", async () => {
  const G = await ctl("guide-grade.js");
  const covered = new Set(["chains-goal"]);
  for (const [id, play, kind, ceiling, checks, why] of GRADED) {
    const [k, away] = kind.split("/");
    const r = { kind: k, why: away ? "thrown away" : undefined };
    const g = { play, ceiling, checks, why };
    const e = G.explainGrade(g, r);
    assert.equal(e.id, id, why);
    sound(e, g, r);
    covered.add(id);
  }
  assert.deepEqual(G.GRADE_LINES.map((l) => l[0]).filter((id) => !covered.has(id)), []);
  assert.equal(G.explainGrade({ play: 0.5, why: "Through the sticks in the air: 9 yards." }, { kind: "complete", goal: true }).id, "chains-goal");
  assert.equal(G.explainGrade({ play: null, why: "A called run." }, { kind: "run" }), null);
  assert.equal(G.explainGrade(null, null), null);
  assert.equal(G.gradeText(1), "+1.0");
  assert.equal(G.gradeText(0), "0.0");
});

test("grade lines and the reader hold over real snaps, and change nothing", async () => {
  const [E, Gm, GR, { unpack }, { dailyRequest }, G, { createReader, playOf }] = await Promise.all([load("js/sim/engine.js"), load("js/sim/game.js"), load("js/sim/grading.js"), load("js/app/first-snaps.js"), load("js/app/daily-request.js"), ctl("guide-grade.js"), ctl("guide-read.js")]);
  const dir = path.join(ROOT, "qb", "data", "first-snaps");
  const files = fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  const thr = (s, id, throwType = "bullet") => E.command(s, { type: "throw", id, throwType });
  const acts = [
    (s, rd) => s.t >= rd.idealT && thr(s, rd.id),
    (s, rd) => s.t >= rd.idealT + 0.8 && thr(s, rd.id),
    (s, rd) => s.t >= 0.3 && thr(s, rd.id),
    (s, rd) => s.t >= rd.idealT && thr(s, (s.reads.find((x) => x.id !== rd.id) || rd).id, "lob"),
    (s) => s.t >= 1 && E.command(s, { type: "throwAway" }),
    (s) => s.t >= s.drop.setTime && E.command(s, { type: "run" }),
    (s) => s.t >= s.drop.setTime * 0.7 && E.command(s, { type: "climb" }),
    () => true,
  ];
  const run = (game, sc, act, watch) => {
    const s = Gm.startSnap(game, sc);
    const app = { state: s, game, scenario: sc, look: { yaw: 0 }, pocket: { mode: "play" } };
    const reader = createReader({ app, view: { mode: "helmet" } });
    const seen = new Set();
    const look = () => {
      if (!watch) return;
      const o = reader.read({ w: 1440, h: 900 });
      seen.add(o.phase);
      if (o.thrown) seen.add(o.thrown);
      if (o.moved) seen.add(o.moved);
    };
    look();
    E.command(s, { type: "set" });
    for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
      if (i % 9 === 0) E.command(s, { type: "hut" });
      E.step(s);
    }
    const an = s.analysis || sc.analysis;
    const rd = an && an.reads && an.reads[0];
    let acted = false;
    for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
      if (!acted && rd && s.phase === "live" && s.ball.state === "held" && act(s, rd)) {
        acted = true;
        look();
      }
      E.step(s);
      if (i % 20 === 0) look();
    }
    const g = GR.gradeSnap(s);
    app.lastEntry = { grade: g, result: s.result };
    look();
    return { s, g, seen, o: watch ? reader.read() : null };
  };
  let n = 0;
  let generic = 0;
  const seen = new Set();
  for (let i = 0; i < 16 && files.length; i++) {
    const f = files[Math.floor((i * files.length) / 16)];
    const books = Object.entries(JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).books);
    const [book, packed] = books[i % books.length];
    const { knobs, options } = dailyRequest(f.slice(0, 10), book);
    const game = Gm.createGame("daily", knobs, { ...options, prebuilt: unpack(packed), snapOptions: { protectionCalls: true, scramble: true, fullCall: true, playerEyes: true } });
    const sc = game.scenarios[0];
    acts.forEach((act, k) => {
      const { s, g, seen: got, o } = run(game, sc, act, true);
      got.forEach((x) => seen.add(x));
      assert.ok(["pass", "run", "rpo", "option"].includes(playOf(s).kind));
      assert.equal(o.phase, "post");
      if (i < 2 && k < 3) {
        const plain = run(game, sc, act, false);
        assert.deepEqual([s.result, g.play, g.why], [plain.s.result, plain.g.play, plain.g.why]);
      }
      const e = G.explainGrade(g, s.result);
      if (!e) return;
      n += 1;
      if (e.id.startsWith("any")) generic += 1;
      sound(e, g, { ...s.result, togo: s.togo });
    });
  }
  assert.ok(n >= 100, `${n} graded snaps`);
  assert.ok(generic / n < 0.1, `${generic} of ${n} grades got a general line`);
  for (const x of ["line", "live", "post", "bullet", "lob"]) assert.ok(seen.has(x), x);
});

test("the guide only reads, and its files keep the page's rules", async () => {
  const files = fs.readdirSync(DIR).filter((f) => /^guide.*\.js$/.test(f));
  assert.ok(files.includes("guide.js"));
  for (const f of files) {
    const src = fs.readFileSync(path.join(DIR, f), "utf8");
    assert.ok(!/https?:\/\/|eyesUp|getContext\(|innerHTML|setAttribute\("style"/.test(src), f);
    assert.ok(!/\bcommand\(|flow\.\w+\(|\b(app|view|flow|s)\.[\w.]+\s*=[^=]/.test(src), `${f} touches the game`);
    assert.ok(!/setTimeout|setInterval|requestAnimationFrame|Date\.now/.test(src), `${f} keeps its own time`);
  }
  for (const f of ["guide-steps.js", "guide-copy.js", "guide-grade.js", "guide-place.js"]) assert.ok(!/\b(document|window)\./.test(fs.readFileSync(path.join(DIR, f), "utf8")), `${f} needs no DOM`);
  const css = fs.readFileSync(path.join(ROOT, "qb", "fp", "controls.css"), "utf8");
  assert.ok(css.startsWith('@import "./js/controls/input.css";'));
  assert.ok(!/backdrop-filter|https?:\/\//.test(css));
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /var\(--z/);
  for (const m of css.matchAll(/var\(--ds-[\w-]+(.)/g)) assert.equal(m[1], ",", `${m[0]} has a fallback`);
});

test("without a page the guide is inert and replay still answers", async () => {
  const { createGuide } = await ctl("guide.js");
  let told = 0;
  const g = createGuide({ app: {}, view: {}, params: params("debug"), changed: () => told++ });
  assert.deepEqual([g.status, g.step, g.owns], ["new", null, false]);
  assert.notEqual(g.available, false);
  g.tick(0.016);
  g.note("throw", { id: "X", type: "bullet" });
  assert.equal(g.replay(), false, "no window, nothing to show");
  assert.equal(told, 0);
  assert.equal(createGuide({ app: {}, params: params(""), bench: true }).replay(), false);
});
