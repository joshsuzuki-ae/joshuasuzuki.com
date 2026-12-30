"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

test("the controls list names the keys and buttons the game uses", async () => {
  const { bindingsFor } = await import(pathToFileURL(path.join(__dirname, "../qb/fp/js/controls/bindings.js")).href);
  const rows = (device) => new Map(bindingsFor(device, {}).flatMap((g) => g.rows).map((r) => [r.id, r]));
  const d = rows("desktop");
  assert.ok(d.get("throwKey").keys.includes("F"));
  assert.match(d.get("audible").hint, /preview/);
  assert.match(d.get("breakdown").hint, /scroll it, Esc closes/);
  assert.match(d.get("tape").hint, /Esc stops/);
  const t = rows("touch");
  assert.match(t.get("snap").gesture, /Hut/);
  assert.equal(t.get("give").gesture, "Tap Give");
  assert.match(t.get("escape").gesture, /Set feet or Run/);
});
