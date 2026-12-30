"use strict";

// The stages the new renderer's football motion is split into.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", file)).href);

test("the stages' field matches the simulation's and the game's helpers are bound", async () => {
  const [S, F, B] = await Promise.all(["gfx/football/stage.js", "js/sim/field.js", "gfx/anim/ball.js"].map(load));
  for (const k of ["GRAVITY", "FIELD_WIDTH", "END_LINE_OWN", "END_LINE_OPP"]) assert.equal(S[k], F[k], k);
  for (const k of ["ballHeightAt", "isFlip", "releaseLag", "deadBall", "snapDuration", "catchBent"]) assert.equal(typeof S.game[k], "function", k);
  const m = B.createBallMotion();
  for (const k of ["start", "frame", "step"]) assert.equal(typeof m.kicks[k], "function", k);
});

test("First Person hands kicks and a replay's outcome to the ball", () => {
  const main = fs.readFileSync(path.join(__dirname, "..", "qb", "fp", "js", "main.js"), "utf8");
  assert.match(main, /userData\.kicks/);
  for (const k of ["fg", "punt", "pat"]) assert.match(main, new RegExp(`sitShowKick\\("${k}"`));
  assert.match(main, /userData/);
  assert.match(main, /hooks\.replayed\(s, replaying \? s\.result \|\| null : null/);
  assert.match(main, /tellBall\(s, isReplaying\)/);
});

test("a replay is told its outcome and may rest longer on its end", async () => {
  const { createReplayed } = await load("gfx/anim/ball.js");
  const asked = [];
  const R = createReplayed({ hold: (r, hold) => { asked.push(hold); return r.fumble ? 9 : 0; } });
  const s = { offense: [] }, r = { fumble: true }, loop = { hold: 1.5 };
  const f = { state: { offense: s.offense }, replay: true, tape: {} };
  R.tell(s, r, loop);
  assert.equal(R.of(f), r);
  assert.equal(R.of({ ...f, replay: false }), undefined);
  assert.equal(R.of({ ...f, state: { offense: [] } }), undefined);
  assert.equal(loop.hold, 3);
  loop.hold = 2; R.tell(s, r, loop);
  assert.equal(loop.hold, 2);
  loop.hold = 0; R.tell(s, r, loop);
  loop.hold = 0.55; R.tell(s, r, loop);
  assert.deepEqual(asked, [1.5, 0.55]);
  R.tell(s, null, null);
  assert.equal(R.of(f), undefined);
  const plain = { hold: 0.55 };
  R.tell(s, {}, plain);
  assert.equal(plain.hold, 0.55);
});
