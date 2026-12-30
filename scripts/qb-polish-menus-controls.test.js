"use strict";

// First Person's controls screen (qb/fp/js/menus/controls.js): which bindings
// it draws large, the pictures it gives gestures, and what it says of the tutorial.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", "fp", "js", file)).href);

async function sheet(device, values = { touchStick: true }) {
  const { bindingsFor } = await load("controls/bindings.js");
  const { controlGroups } = await load("menus/settings.js");
  return controlGroups(bindingsFor(device === "touch" ? "touch" : "desktop", values));
}

test("the essentials of both devices are drawn, and no row is lost", async () => {
  const { essentials, gestureKind } = await load("menus/controls.js");
  for (const device of ["keys", "touch"]) {
    const groups = await sheet(device, { touchStick: true, rightClickAway: true });
    const top = essentials(groups, device);
    assert.equal(top.hero, "basics");
    assert.deepEqual(top.cards.map((c) => c.kind).sort(), ["lob", "look", "move", "snap", "throw"]);
    assert.equal(top.cards.length + top.rest.length, groups[0].rows.length);
    for (const c of top.cards) if (c.gesture) assert.ok(gestureKind(c.gesture, device), c.gesture);
  }
  for (const g of ["Click", "Hold", "Drag", "Right-click", "Scroll"]) assert.ok(gestureKind(g, "keys"), g);
  for (const g of ["Tap", "Hold", "Drag", "Stick"]) assert.ok(gestureKind(g, "touch"), g);
  const bare = essentials(await sheet("touch", { touchStick: false }), "touch");
  assert.ok(!bare.cards.some((c) => c.kind === "move"));
});

test("rebound and unknown rows still show", async () => {
  const { essentials } = await load("menus/controls.js");
  const { controlGroups } = await load("menus/settings.js");
  const groups = controlGroups([{ id: "basics", title: "Basics", rows: [[["Enter"], "Snap"], [["I", "J", "K", "L"], "Move"], [["Z"], "Celebrate"], [["T"], "Throw it away"]] }]);
  const top = essentials(groups, "keys");
  assert.deepEqual(top.cards.map((c) => c.keys.join("")), ["Enter", "IJKL"]);
  assert.deepEqual(top.rest.map((r) => r.action), ["Celebrate", "Throw it away"]);
  assert.equal(essentials(controlGroups([["At the line", [[["Space"], "Snap"], [["W"], "Move"]]]]), "keys").hero, null);
  assert.equal(essentials(controlGroups([["Tap", "Thing"]]), "touch").hero, null);
  assert.equal(essentials([], "keys").hero, null);
});

test("the tutorial's card follows where the player is with it", async () => {
  const { guideCard } = await load("menus/controls.js");
  const fresh = guideCard({ label: "How to play", status: "new" });
  assert.ok(fresh.primary && fresh.tone === "hot");
  assert.notEqual(guideCard({ label: "How to play", status: "new", returning: true }).chip, fresh.chip);
  const done = guideCard({ label: "Replay tutorial", status: "done" });
  assert.ok(!done.primary && done.done === done.total);
  assert.equal(guideCard({ label: "Replay tutorial", status: "active", learned: ["call", "look"] }).done, 2);
  assert.equal(guideCard({ label: "Replay tutorial" }).state, "again");
  assert.notEqual(guideCard({ status: "new", inGame: true }).say, fresh.say);
  assert.match(guideCard({ status: "done", inGame: true, start: "next" }).say, /next snap/);
  assert.match(guideCard({ status: "new", start: "daily" }).say, /Daily/);
});

test("a tutorial under way offers to restart, unless the menus chose their own words", async () => {
  const { guideCard } = await load("menus/controls.js");
  for (const label of ["How to play", "Replay tutorial"]) assert.equal(guideCard({ label, status: "active" }).label, "Restart tutorial");
  assert.equal(guideCard({ label: "How to play", status: "new" }).label, "How to play");
  assert.equal(guideCard({ label: "Replay tutorial", status: "done" }).label, "Replay tutorial");
  const on = guideCard({ label: "Continue tutorial", status: "active", say: "Back to lesson three." });
  assert.equal(on.label, "Continue tutorial");
  assert.equal(on.say, "Back to lesson three.");
});

test("the controls styles stay inside the controls screen", () => {
  const css = fs.readFileSync(path.join(ROOT, "qb", "fp", "menus-controls.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, sel] of css.matchAll(/([^{}]+)\{/g)) {
    if (sel.trim().startsWith("@")) continue;
    for (const one of sel.split(/,(?![^(]*\))/)) assert.match(one, /\.qm-controls/, one);
  }
});
