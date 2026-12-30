"use strict";

// The jersey piece (qb/gfx/players/pieces/jersey.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

let J;
test.before(async () => { J = (await import(pathToFileURL(path.join(__dirname, "..", "qb/gfx/players/pieces/jersey.js")).href)).default; });

const row = (c) => [...c, 1, 1, 1, 1, 1, 0, 0, 0, 0, -1, 1.2, 0, 0];

test("tagged jersey materials carry their tag and keep their color", () => {
  const dark = row([0.01, 0.01, 0.02]), light = row([0.8, 0.8, 0.8]);
  const a = J.paint(dark, { jersey: 1 }), b = J.paint(light, { jersey: 4 });
  assert.deepEqual(a.slice(0, 14), dark.slice(0, 14));
  assert.equal(dark[14], 0, "the given row is left alone");
  assert.equal(a[14], 1); assert.equal(b[14], 4);
  assert.ok(a[15] > b[15] && a[15] <= 1 && b[15] >= 0);
});

test("a pack built without the jersey's packer half is left alone", () => {
  const r = row([0.5, 0, 0]);
  assert.equal(J.paint(r, { slot: "jersey" }), r);
  for (const f of Object.values(J.add)) {
    assert.equal(f({ head: { mats: [{ slot: "jersey" }] } }), "");
    assert.equal(f({}), "");
    assert.match(f({ head: { mats: [{ jersey: 2 }] } }), /vPl3\.z/);
  }
});
