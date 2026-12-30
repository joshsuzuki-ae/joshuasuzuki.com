"use strict";

// The grass itself (qb/gfx/turf/blades.js, canopy.js, lawn.js): the names
// and gates the neighbouring parts of the turf rely on stay in place.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, "gfx", file)).href);

const WEATHER = {
  clear: { id: "clear", kind: "clear" },
  wind: { id: "day-wind", kind: "wind", active: true },
  night: { id: "night", kind: "clear", time: "night", active: true, relit: true, night: 1, flood: 1, pool: 0.3 },
  rain: { id: "day-rain", kind: "rain", active: true, relit: true, wet: 1, overcast: 1 },
  snow: { id: "day-snow", kind: "snow", active: true, relit: true, snow: 1, overcast: 1 },
};

async function each(fn) {
  const [inputs, wx, blades, canopy, lawn, tiers] = await Promise.all(
    ["weather/inputs.js", "weather/turf.js", "turf/blades.js", "turf/canopy.js", "turf/lawn.js", "turf/tiers.js"].map(load));
  for (const [kind, o] of Object.entries(WEATHER)) fn({ blades, canopy, lawn, tiers }, wx.turfWeather(inputs.createWeatherInputs(o)), kind);
}

const declares = (src, name) => new RegExp(`\\b(?:float|vec[234])\\b[^;]*\\b${name}\\s*[=;,]`).test(src);

test("the ground keeps the names and gates other parts read", async () => {
  await each(({ canopy, blades, lawn, tiers }, W, kind) => {
    const body = canopy.canopyBody(W);
    for (const n of ["nearK", "off", "tf", "cn", "tone", "broad", "hv", "grain", "grass", "sunVis", "sunL", "micro", "sheen", "nrm", "under"]) {
      assert.ok(declares(body, n), `${kind}: ${n}`);
    }
    for (const k of ["side", "broad", "micro"]) assert.ok(body.includes(tiers.GATE[k]), `${kind}: GATE.${k}`);
    assert.ok(lawn.lawnMacro(W).includes(tiers.GATE.macro), `${kind}: GATE.macro`);
    assert.ok(declares(blades.bedShade(W), "bed"), `${kind}: bed`);
    assert.match(canopy.canopyHead(W), /vec2 tOff\(vec2 p\)/);
  });
});

test("blades keep the names weather reads and stay under 0.07 yd", async () => {
  await each(({ blades }, W, kind) => {
    const v = blades.bladeVertex(W);
    for (const n of ["r2", "r3", "r5", "V", "t", "res", "h", "bend", "painted", "transformed"]) {
      if (n !== "transformed") assert.ok(declares(v, n), `${kind}: ${n}`);
    }
    for (const k of ["bladeKeep", "bladeH", "bladeCover", "bladeLit"]) assert.ok(v.includes(W[k]), `${kind}: ${k}`);
    const cap = v.match(/h = min\(([\d.]+), h\)/);
    assert.ok(cap && +cap[1] < 0.07, `${kind}: blade height is capped`);
    for (const n of ["vSun", "vAmb", "vEdge", "vAt"]) assert.match(v, new RegExp(`\\b${n} = `), `${kind}: ${n} is set`);
  });
});

test("the surface shaders are well formed", async () => {
  await each(({ blades, canopy, lawn }, W, kind) => {
    const parts = [blades.bladeVertex(W), blades.bladeShape(W), blades.bedShade(W), canopy.canopyBody(W), lawn.lawnFetch(W), lawn.lawnResponse(W),
      ...Object.values(blades.hooks(W)), ...Object.values(canopy.hooks(W)), ...Object.values(lawn.hooks(W))];
    for (const src of parts) {
      assert.doesNotMatch(src, /NaN|undefined|Infinity|\[object/, kind);
      assert.equal(src.split("{").length, src.split("}").length, kind);
      assert.equal(src.split("(").length, src.split(")").length, kind);
    }
  });
});

test("the grass maps stay within their share of the download", () => {
  const bytes = ["canopy", "tuft", "macro"].reduce((n, m) => n + fs.statSync(path.join(qb, "gfx/turf/assets", `${m}.jpg`)).size, 0);
  assert.ok(bytes < 1.05e6, `${bytes} bytes`);
});
