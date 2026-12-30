"use strict";

// Night rain and night snow (qb/gfx/weather/look-night-wet.js): their own
// sky and air, in every venue.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const dir = path.join(__dirname, "..", "qb", "gfx", "weather");
const load = (file) => import(pathToFileURL(path.join(dir, `${file}.js`)).href);
const NAMES = ["night-rain", "night-snow"];
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const clean = (src, what) => {
  assert.doesNotMatch(src, /NaN|undefined|Infinity|\[object/, what);
  assert.equal(src.split("{").length, src.split("}").length, what);
};

async function every() {
  const [looks, venues] = await Promise.all([load("looks"), load("venues")]);
  const out = [];
  for (const name of NAMES) {
    const L = looks.weatherFor(name);
    out.push({ name, L, what: name });
    for (const k of Object.keys(L.venues || {})) {
      const theme = venues.VENUE_KINDS.includes(k) ? { venue: k } : { homeKey: k };
      out.push({ name, L: venues.forVenue(L, theme), base: L, theme, what: `${name} in ${k}` });
    }
  }
  return out;
}

test("night rain and snow draw their own sky and air in every venue", async () => {
  const [air, sky] = await Promise.all([load("air"), load("sky")]);
  for (const { L, what } of await every()) {
    const body = air.airBody(L), S = sky.skyFields(L);
    clean(body, what); clean(S.skyPars, what); clean(S.skyGlsl, what);
    assert.ok(S.skyPars.includes("nwDeck"), what);
    // The crowd takes gxAir as a scale and an offset, so `col` is only scaled.
    const code = body.replace(/\/\/[^\n]*/g, "");
    assert.equal(code.match(/\bcol\b/g).length, 1, what);
    assert.match(code, /return col \* keep \+ /, what);
    assert.match(code, /uVis\.w/, what);
  }
});

test("the lit air is centered on the field", async () => {
  const [air, looks, shared] = await Promise.all([load("air"), load("looks"), load("../render/shared")]);
  const m = /cameraPosition\.xy - vec2\(([\d.]+), ([\d.]+)\)/.exec(air.airBody(looks.weatherFor("night-rain")));
  assert.ok(Math.abs(m[1] - shared.CENTER_X) < 0.01 && Math.abs(m[2] - shared.MID_Y) < 0.01);
});

test("venue tuning stays moderate and reaches the build", async () => {
  const [index, spec, inputs] = await Promise.all([load("index"), load("spec"), load("inputs")]);
  const list = await every();
  for (const name of NAMES) assert.ok(list.some((e) => e.name === name && e.base), `${name} has venue tuning`);
  for (const { name, L, base, theme, what } of list) {
    const W = inputs.createWeatherInputs(spec.specFor(L, name));
    assert.equal(W.wet, name === "night-rain" ? 1 : 0);
    assert.equal(W.snow, name === "night-snow" ? 1 : 0);
    assert.ok(W.lit && L.flare.beam > 0, what);
    assert.ok(!JSON.stringify(spec.rigFor(L, W)).includes("null"), what);
    if (!base) continue;
    assert.equal(L.skyLook.pic, base.skyLook.pic, what);
    assert.ok(Math.abs(L.exposure / base.exposure - 1) <= 0.15, what);
    assert.ok(Math.abs(luma(L.stands) / luma(base.stands) - 1) <= 0.3, what);
    assert.ok(Math.abs(luma(L.air.glow) / luma(base.air.glow) - 1) <= 0.3, what);
    // The turf keeps what it baked for the look, whichever venue comes next.
    assert.deepEqual(L.inputs, base.inputs, what);
    const out = await index.weatherLook(name).setup({ theme });
    // It goes in as uniforms, so every venue shares one program key.
    assert.equal(out.hook.key, `wx-${name}`, what);
    assert.deepEqual(out.hook.uniforms.uWxAirGlow.value.toArray(), L.air.glow, what);
    assert.equal(out.exposure, L.exposure);
  }
});

test("snow throws more light back than rain, and rain's turf mirrors the banks", async () => {
  const [looks, spec] = await Promise.all([load("looks"), load("spec")]);
  const rain = looks.weatherFor("night-rain"), snow = looks.weatherFor("night-snow");
  const R = spec.specFor(rain, "night-rain"), S = spec.specFor(snow, "night-snow");
  assert.ok(luma(snow.bounce) > 0.3);
  assert.ok(luma(S.stands) > luma(R.stands));
  assert.ok(R.banks.every((b) => b.glint > 0.9));
  assert.ok(snow.air.most < 1 && rain.air.most < 1);
});
