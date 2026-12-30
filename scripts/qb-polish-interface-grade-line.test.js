"use strict";

// First Person's throw lesson says what the grade rewards.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ctl = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", "fp", "js", "controls", file)).href);
const LINE = "Your grade rewards the right read thrown on time.";
const DESK = { device: "desktop", source: "mouse", cam: "helmet", play: { kind: "pass", setTime: 1.3 }, clock: 20, count: 2, huts: 0, reads: 4, phase: "line" };
const DEVICES = [DESK, { ...DESK, source: "keys" }, { ...DESK, device: "touch", source: "touch", upright: true }, { ...DESK, device: "touch", source: "touch", stickMode: true }];
const words = (c) => [c.title, c.text, c.aside, c.act && c.act.text, ...(c.rows || []).map((x) => x.text)].filter(Boolean).join(" ");

test("the throw card says the grade rewards the right read thrown on time", async () => {
  const [{ copyFor }, { padCopy }] = await Promise.all([ctl("guide-copy.js"), ctl("gamepad/words.js")]);
  for (const d of DEVICES) {
    for (const setTime of [0.5, 1.3]) {
      const o = { ...d, play: { kind: "pass", setTime } };
      const c = copyFor({ id: "throw", mode: "card", pre: "line", first: true }, o);
      assert.equal(c.text.split(LINE).length, 2, c.text);
      assert.ok(words(c).split(/\s+/).length <= 26, words(c));
      assert.ok(padCopy(c, { ...o, pad: true }).text.includes(LINE));
    }
  }
});

test("no other lesson repeats it", async () => {
  const { copyFor } = await ctl("guide-copy.js");
  for (const id of ["call", "look", "snap", "lob", "move"]) assert.ok(!words(copyFor({ id, mode: "card", pre: "line" }, DESK)).includes(LINE), id);
});
