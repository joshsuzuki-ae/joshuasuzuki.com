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
  assert.match(main, /outcome: replay && gfx && app\.state \? app\.state\.result/);
});
