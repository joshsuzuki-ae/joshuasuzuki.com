"use strict";

// What the split HUD pieces rely on each other for.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const DIR = path.join(__dirname, "..", "qb", "fp", "js", "hud");
const load = (file) => import(pathToFileURL(path.join(DIR, file)).href);
const src = (file) => fs.readFileSync(path.join(DIR, file), "utf8");

test("floating pieces measure nothing while none is up", async () => {
  const { createPlacer } = await load("live-kit.js");
  let measured = 0;
  let placed = 0;
  let idle = true;
  const layout = { w: 100, h: 100, version: 0, rects: new Map(), invalidate() {}, measure: () => (measured++, new Map()) };
  const placer = createPlacer({ layout, scale: () => 1, flush: null, order: () => placed++, idle: () => idle });
  placer.follow();
  assert.deepEqual([measured, placed], [0, 0]);
  idle = false;
  placer.follow();
  assert.equal(placed, 1);
  assert.match(src("live.js"), /idle: \(\) => toast\.hidden && radio\.hidden && banner\.hidden && choice\.hidden/);
});

test("each toast reads the banner showing at that moment", () => {
  assert.match(src("live.js"), /function say\([^)]*\) \{\s*const \{ shown[^}]*\} = big\.last\(\);/);
});

test("a panel may set its own width and adjust its place", async () => {
  const { arrange, PANEL } = await load("presnap-model.js");
  const room = { w: 1440, h: 900, top: 60, dock: { left: 500, top: 820, right: 940, bottom: 876 } };
  assert.equal(arrange({ ...room, panel: { kind: "audibles", h: 200 } }).panel.w, PANEL.audibles.wide);
  assert.equal(arrange({ ...room, panel: { kind: "audibles", h: 200, w: 480 } }).panel.w, 480);
  const fit = (out) => ({ ...out, panel: { ...out.panel, left: 40 } });
  assert.equal(arrange({ ...room, panel: { kind: "audibles", h: 200, fit } }).panel.left, 40);
});

test("no HUD piece brings back the old 200-point score", () => {
  for (const f of fs.readdirSync(DIR)) assert.ok(!/grade\.total|\.score\b|grade\.parts/.test(src(f)), f);
});
