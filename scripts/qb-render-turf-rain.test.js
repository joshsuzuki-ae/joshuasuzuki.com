"use strict";

// Rain on the playing surface of the new renderer (qb/gfx/turf/rain.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", file)).href);

const bank = (deg, more = {}) => {
  const y = (deg * Math.PI) / 180, c = Math.cos(y), s = Math.sin(y);
  return { dir: [c * 0.7, s * 0.7, 0.7], at: [26 + c * 58, 50 + s * 58, 58], color: [1.8, 1.92, 2], glint: 0.9, ...more };
};
const CORNERS = [212, -32, 146, 34].map((d) => bank(d));
const PAIRED = [212, -32, -146, 34].map((d) => bank(d));

async function weather(spec, light) {
  const { createWeatherInputs } = await load("gfx/weather/inputs.js");
  const { turfWeather } = await load("gfx/weather/turf.js");
  return turfWeather(createWeatherInputs(spec), light);
}
const wet = (time = "day", banks = time === "night" ? CORNERS : [], light) => weather({
  id: `${time}-rain`, kind: "rain", time, active: true, relit: true, wet: 1, overcast: 1,
  night: { day: 0, dusk: 0.35, night: 1 }[time], flood: banks.length ? 1 : 0, banks,
}, light);
const pieces = (W) => ["site", "scars", "scarred", "fetch", "cover", "under", "zone", "lines", "over", "after", "bladeKeep", "bladeH", "bladeCover", "bladeLit"].map((k) => W[k] || "").join("\n");
const taps = (src) => (src.match(/\btexture(Grad|Lod)?\s*\(/g) || []).length;
const streaks = (src) => (src.match(/tRainStreak\((?!int )/g) || []).length;

async function sound(W) {
  const { common } = await load("gfx/turf/glsl.js");
  const { groundBody } = await load("gfx/turf/ground.js");
  for (const src of [common(W), groundBody(W), W.bladeH, W.bladeLit]) {
    assert.doesNotMatch(src, /NaN|undefined|Infinity/);
    assert.equal(src.split("{").length, src.split("}").length);
    assert.equal(src.split("(").length, src.split(")").length);
  }
}

for (const time of ["day", "dusk", "night"]) {
  test(`${time}: rain keeps wet grass, mud, gusts and beads`, async () => {
    const W = await wet(time);
    assert.ok(W.wet);
    await sound(W);
    assert.ok(taps(pieces(W) + W.pars) <= 1, "one lookup of its own at most");
    assert.match(W.site, /g\.site = /);
    assert.match(W.site, /g\.churn = /);
    assert.match(W.site, /\* live/);
    assert.match(W.fetch, /g\.col = mix\(g\.col/);
    assert.match(W.fetch, /g\.wear/);
    assert.match(W.over, /alb \*= /);
    assert.match(W.after, /lit \+= tMirror\(/);
    assert.match(W.cover, /uWxAir\.w > 3\.0|wxGustAt\(gp\)/);
    assert.match(W.cover, /sheen \+= /);
    assert.match(W.bladeH, /wxGustAt\(root\)/);
    assert.match(W.bladeLit, /vAmb \+= /);
  });
}

test("the scar map is read only in worn ground", async () => {
  const W = await wet();
  const { common } = await load("gfx/turf/glsl.js");
  const m = W.scars.match(/if \(show < ([0-9.]+)\) \{([\s\S]*)\} else show = /);
  assert.ok(m, "scars are gated by wear");
  assert.ok(+m[1] > 0 && +m[1] <= 0.1, `threshold ${m[1]} keeps the worn core`);
  assert.match(m[2], /show = 0\.0;/);
  assert.match(m[2], /g\.scuff = /);
  assert.match(common(W), /show = 0\.0;[\s\S]*if \(show > 0\.0\)/);
});

test("by day the ground mirrors the sky through wxReflect", async () => {
  for (const time of ["day", "dusk"]) {
    const W = await wet(time);
    assert.match(W.pars, /wxReflect\(vec3\(p, 0\.0\), R,/);
    assert.equal(streaks(W.pars), 0);
  }
});

// The shortcuts step aside when weather rewrites what they copy.
const copied = (W) => W.pars.includes("tRainStreak(");
const known = async () => copied(await wet("night"));

test("rewritten weather shaders are followed", async () => {
  const { createWeatherInputs } = await load("gfx/weather/inputs.js");
  const { turfWeather } = await load("gfx/weather/turf.js");
  const wx = createWeatherInputs({ id: "night-rain", kind: "rain", time: "night", active: true, relit: true, wet: 1, overcast: 1, night: 1, flood: 1, banks: CORNERS });
  const glsl = wx.glsl.replace(/(float wxGustAt\(vec2 p\)\s*\{)/, "$1\n  p += 0.0;").replace(/(vec3 wxReflect\([^)]*\)\s*\{)/, "$1\n  R.z += 0.0;");
  assert.notEqual(glsl, wx.glsl);
  const W = turfWeather({ ...wx, glsl });
  await sound(W);
  assert.match(W.cover, /wxGustAt\(gp\)/);
  assert.match(W.pars, /wxReflect\(vec3\(p, 0\.0\), R,/);
  assert.match(W.pars, /wxBankCol\(0\)/);
  assert.equal(streaks(W.pars), 0);
});

test("at night one bank at a time is mirrored", async (t) => {
  const { bankPartners } = await load("gfx/turf/rain.js");
  assert.deepEqual(bankPartners(CORNERS), [-1, -1, -1, -1]);
  if (!(await known())) return t.skip("weather rewrote wxReflect");
  for (const light of [undefined, { version: 2, rig: { floodlit: true, overcast: 1 } }]) {
    const W = await wet("night", CORNERS, light);
    await sound(W);
    assert.equal(streaks(W.pars), 1);
    assert.doesNotMatch(W.pars, /\bfor\s*\(/);
    for (let i = 0; i < 4; i++) assert.ok(W.pars.includes(`uWxBankAt[${i}]`));
    // Stands low, sky high, and streaks that narrow where water pools.
    assert.match(W.pars, /mix\(uWxMirrorLo\.rgb, uWxMirrorHi\.rgb,/);
    const [, w0, w1] = W.pars.match(/wide = mix\(([0-9.]+), ([0-9.]+), pool\)/).map(Number);
    assert.ok(w1 > 0 && w1 < w0);
  }
});

test("banks hung side by side are mirrored together", async (t) => {
  const { bankPartners } = await load("gfx/turf/rain.js");
  assert.deepEqual(bankPartners(PAIRED), [2, -1, 0, -1]);
  if (!(await known())) return t.skip("weather rewrote wxReflect");
  const W = await wet("night", PAIRED);
  await sound(W);
  assert.equal(streaks(W.pars), 2);
  assert.match(W.pars, /bi == 0 \|\| bi == 2/);
});

test("odd sets of banks still build", async () => {
  const few = await wet("night", [bank(40), bank(200, { color: [2, 1.5, 1] })]);
  await sound(few);
  if (await known()) {
    assert.match(few.pars, /1e6/);
    assert.match(few.pars, /tRainTint\(bi\)/);
  }
  const dark = await wet("night", CORNERS.map((b) => ({ ...b, glint: 0 })));
  assert.match(dark.pars, /wxReflect\(/);
});

test("rain leaves dry and snowy turf alone", async () => {
  const { hooks, part } = await load("gfx/turf/rain.js");
  for (const spec of [{}, { id: "day-wind", kind: "wind", active: true }, { id: "night", kind: "clear", time: "night", active: true, relit: true, night: 1, flood: 1, banks: CORNERS }, { id: "day-snow", kind: "snow", active: true, relit: true, snow: 1, overcast: 1 }]) {
    const W = await weather(spec);
    assert.ok(!W.wet);
    assert.deepEqual(hooks(W) || {}, {});
    assert.equal(part({ W }), null);
    assert.doesNotMatch(pieces(W) + W.pars, /tRain/);
  }
});
