"use strict";

// Snow on the playing surface of the new renderer (qb/gfx/turf/snow.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", file)).href);

async function weather(spec) {
  const { createWeatherInputs } = await load("gfx/weather/inputs.js");
  const { turfWeather } = await load("gfx/weather/turf.js");
  return turfWeather(createWeatherInputs(spec));
}
const snowy = (time = "day") => weather({ id: `${time}-snow`, kind: "snow", time, active: true, relit: true, snow: 1, overcast: 1, night: time === "night" ? 1 : 0 });
const pieces = (W) => ["site", "scars", "scarred", "fetch", "cover", "under", "zone", "lines", "over", "after", "bladeKeep", "bladeH", "bladeCover", "bladeLit"].map((k) => W[k] || "").join("\n");
const taps = (src) => (src.match(/\btexture(Grad|Lod)?\s*\(/g) || []).length;

for (const time of ["day", "dusk", "night"]) {
  test(`${time}: snow reads the maps sparingly`, async () => {
    const W = await snowy(time);
    const { hooks } = await load("gfx/turf/snow.js");
    const { common } = await load("gfx/turf/glsl.js");
    const { groundBody } = await load("gfx/turf/ground.js");
    assert.ok(W.snow);
    // One broad lookup at most; the fine breakup comes from what the canopy already read.
    assert.ok(taps(pieces(W) + Object.values(hooks(W) || {}).join("\n")) <= 1);
    assert.equal(taps(W.cover), 0);
    // The scar map stays unread under snow.
    assert.match(W.scars, /\bshow = 0\.0;/);
    assert.match(common(W), /show = 0\.0;[\s\S]*if \(show > 0\.0\)/);
    for (const src of [common(W), groundBody(W)]) {
      assert.doesNotMatch(src, /NaN|undefined|Infinity/);
      assert.equal(src.split("{").length, src.split("}").length);
      assert.equal(src.split("(").length, src.split(")").length);
    }
  });
}

test("snow keeps its color, dark lines and footprints", async () => {
  const W = await snowy();
  const tint = W.head.match(/TSNOW = WX_SNOW_COLOR \* vec3\(([^)]+)\)/);
  assert.ok(tint, "snow color follows WX_SNOW_COLOR");
  for (const v of tint[1].split(",").map(Number)) assert.ok(v > 0.8 && v <= 1.1, `tint ${v}`);
  const line = W.head.match(/TLINE = vec3\(([^)]+)\)/)[1].split(",").map(Number);
  assert.ok(line.every((v) => v < 0.08), "lines stay dark");
  assert.match(W.lines, /gBound\(p, ft, ins\.x\)/);
  assert.match(W.lines, /ln \* max\(keep, 0\.9/);
  assert.match(W.site, /- [0-9.]+ \* live/);
  assert.match(W.cover, /g\.live/);
  assert.match(W.cover, /tCov = /);
  assert.match(W.bladeCover, /tCov = /);
});

test("snow leaves dry and wet turf alone", async () => {
  const { hooks, part } = await load("gfx/turf/snow.js");
  for (const spec of [{}, { id: "day-rain", kind: "rain", active: true, relit: true, wet: 1, overcast: 1 }]) {
    const W = await weather(spec);
    assert.ok(!W.snow);
    assert.deepEqual(hooks(W) || {}, {});
    assert.equal(part({ W }), null);
    assert.doesNotMatch(pieces(W), /tSnow/);
  }
});
