"use strict";

// First Person's settings screen (qb/fp/js/menus/options.js): which values
// count as changed, what a reset covers, why rows dim, and its styles.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const DIR = path.join(__dirname, "..", "qb", "fp");
const load = (file) => import(pathToFileURL(path.join(DIR, "js", file)).href);

// The controls this screen was drawn for. Later ones get a plain drawing.
const DRAWN = ["sensitivity", "invertY", "lobHold", "clickAway", "rightClickAway", "dragStyle", "touchStick", "moveRelative", "openingTurn"];
async function controls(device, only = null) {
  const { OPTIONS } = await load("controls/settings.js");
  const items = OPTIONS.filter((o) => (o.device === "all" || o.device === device) && (!only || only.includes(o.id))).map((o) => ({ ...o, id: `controls.${o.id}`, type: o.kind, options: o.choices, get: () => o.default }));
  return [...items, { id: "controls.reset", type: "action", label: "Reset controls", button: "Reset" }];
}

test("a value counts as changed only where its default is known", async () => {
  const O = await load("menus/options.js");
  const cam = { id: "camera", type: "choice", options: [{ value: "helmet", label: "Helmet" }, { value: "sky", label: "Film cam" }], get: () => "sky" };
  assert.equal(O.defaultOf(cam), "helmet");
  assert.equal(O.isChanged(cam, [], "sky"), true);
  assert.equal(O.isChanged(cam, [], "helmet"), false);
  assert.equal(O.defaultOf({ id: "mine", type: "toggle", default: true }), true);
  assert.equal(O.defaultOf({ id: "theirs", type: "toggle", default: false, get: () => true }), undefined);
  assert.equal(O.defaultOf({ id: "graphics.renderer", type: "choice", options: [{ value: "enhanced" }, { value: "standard" }], default: "enhanced" }), undefined);
  assert.equal(O.defaultOf({ id: "sound", type: "toggle", default: true, get: () => false }), undefined);
  const items = [{ id: "x.a", type: "toggle", default: false, get: () => true }, { id: "x.reset", type: "action", button: "Reset" }];
  assert.equal(O.defaultOf(items[0], items), false);
  assert.deepEqual(O.resetTargets(items[1], items), [items[0]]);
});

test("values read as their controls show them", async () => {
  const O = await load("menus/options.js");
  assert.equal(O.valueWords({ type: "toggle" }, true), "On");
  assert.equal(O.valueWords({ type: "choice", options: [{ value: 1, label: "One" }] }, 1), "One");
  assert.equal(O.valueWords({ type: "range", format: (v) => `${v}x` }, 2), "2x");
  assert.equal(O.valueWords({ type: "range", format: () => { throw new Error("no"); } }, 2), "2");
});

test("each dimmed row says why", async () => {
  const O = await load("menus/options.js");
  assert.match(O.dimWhy({ id: "audio.crowd" }), /Sound is off/);
  assert.match(O.dimWhy({ id: "controls.moveRelative" }, { touch: true }), /stick/i);
  const other = O.dimWhy({ id: "other" });
  assert.ok(other && !/sound|stick/i.test(other));
  assert.equal(O.dimWhy({ id: "other", dimWhy: (c) => (c.touch ? "No touch" : "") }, { touch: true }), "No touch");
});

test("sub-headings keep every row in order, and the first controls have their drawings", async () => {
  const O = await load("menus/options.js");
  for (const device of ["desktop", "touch"]) {
    const items = await controls(device, DRAWN);
    const parts = O.sectionsOf(items);
    assert.ok(parts && parts.length > 2, device);
    assert.deepEqual(parts.flatMap((p) => p.items), items);
    for (const d of items.slice(0, -1)) assert.ok(O.knownFor(d), `${d.id} is drawn`);
    const all = await controls(device);
    const more = O.sectionsOf(all);
    if (more) assert.deepEqual(more.flatMap((p) => p.items), all);
  }
  assert.equal(O.sectionsOf(Array.from({ length: 8 }, (_, i) => ({ id: `u${i}`, type: "toggle" }))), null);
  assert.equal(O.knownFor({ id: "camera", type: "choice", options: [{ value: "drone" }, { value: "sky" }] }), null);
  assert.equal(O.knownFor({ id: "constructor", type: "toggle" }), null);
});

test("the settings styles stay inside the settings screen", () => {
  const css = fs.readFileSync(path.join(DIR, "menus-settings.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].map((m) => m[1].trim());
  assert.ok(rules.length > 10);
  for (const sel of rules) for (const one of sel.split(/,(?![^(]*\))/)) assert.match(one.trim(), /^\.qm(\[data-input="\w+"\])? \.qm-settings/, one);
});
