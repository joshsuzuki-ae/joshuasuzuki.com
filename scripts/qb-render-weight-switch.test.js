import test from "node:test";
import assert from "node:assert/strict";
import { leanFor, createWeight, FULL } from "../qb/js/gameday/weight.js";

test("Auto, Medium and Low draw the lighter picture and High the full one", () => {
  assert.equal(leanFor("auto"), true);
  assert.equal(leanFor("medium"), true);
  assert.equal(leanFor("low"), true);
  assert.equal(leanFor("high"), false);
  assert.equal(leanFor("auto", "full"), false);
  assert.equal(leanFor("high", "lean"), true);
});

test("listeners hear each change once", () => {
  const w = createWeight(true), heard = [];
  const off = w.on((v) => heard.push(v));
  w.set(true); w.set(false); w.set(true);
  off(); w.set(false);
  assert.deepEqual(heard, [false, true]);
  assert.equal(FULL.lean, false);
});

test("a listener that fails doesn't keep the change from the others", (t) => {
  const said = t.mock.method(console, "error", () => {});
  const w = createWeight(false), heard = [];
  w.on(() => { throw new Error("no"); });
  w.on((v) => heard.push(v));
  w.set(true);
  assert.deepEqual(heard, [true]);
  assert.equal(said.mock.callCount(), 1);
});
