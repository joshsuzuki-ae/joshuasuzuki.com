"use strict";

// Dusk in rain and in snow (qb/gfx/weather/look-dusk.js, dusk-air.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", "gfx", "weather", `${file}.js`)).href);
const NAMES = ["dusk-rain", "dusk-snow"];
const HOMES = [null, "KC", "SF", "SEA", "LAR", "PIT", "DEN", "CHI"];
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const clean = (src, what) => {
  assert.doesNotMatch(src, /NaN|undefined|Infinity|\[object/, what);
  assert.equal(src.split("{").length, src.split("}").length, what);
};

async function every() {
  const [looks, venues] = await Promise.all([load("looks"), load("venues")]);
  return NAMES.flatMap((name) => {
    const base = looks.weatherFor(name);
    return HOMES.map((homeKey) => ({ name, base, L: venues.forVenue(base, homeKey && { homeKey }), what: `${name} ${homeKey || ""}` }));
  });
}

test("dusk's lamps are on with no extra floodlight banks", async () => {
  const [spec, inputs] = await Promise.all([load("spec"), load("inputs")]);
  for (const { name, base, L, what } of await every()) {
    const W = inputs.createWeatherInputs(spec.specFor(L, name));
    assert.equal(W.wet, name === "dusk-rain" ? 1 : 0);
    assert.equal(W.snow, name === "dusk-snow" ? 1 : 0);
    assert.ok(W.night > 0 && W.night < 1 && W.flood > 0 && W.flood <= 1, what);
    assert.equal(W.lit, false, what);
    assert.equal(L.night, false, what);
    assert.ok(L.flare.beam > 0, what);
    const rig = spec.rigFor(L, W);
    assert.equal(rig.floods, undefined, what);
    assert.ok(!JSON.stringify(rig).includes("null"), what);
    // The turf keeps what it baked for the look, whichever venue comes next.
    assert.deepEqual(L.inputs, base.inputs, what);
    assert.equal(L.skyLook.pic, base.skyLook.pic, what);
  }
});

test("dusk's key light falls on the side of the players the quarterback sees", async () => {
  const { dirOf } = await load("spec");
  for (const { L, what } of await every()) assert.ok(dirOf(L)[1] < 0, what);
});

test("dusk draws its own sky and air in every venue", async () => {
  const [air, sky] = await Promise.all([load("air"), load("sky")]);
  for (const { L, what } of await every()) {
    const S = sky.skyFields(L), body = air.airBody(L);
    clean(S.skyPars, what); clean(S.skyGlsl, what); clean(body, what);
    assert.ok(S.skyGlsl.includes("dkDeck(d"), what);
    // The crowd takes gxAir as a scale and an offset, so `col` is only scaled.
    const code = body.replace(/\/\/[^\n]*/g, "");
    assert.equal(code.match(/\bcol\b/g).length, 1, what);
    assert.match(code, /return col \* \(k \* \(1\.0 - f\)\) \+ add;/, what);
    assert.match(code, /uVis\.w/, what);
  }
});

test("the field is lit brighter than the bowl and the land beyond", async () => {
  for (const { L, what } of await every()) {
    const A = L.air, S = L.skyLook;
    assert.ok(luma(A.field) > luma(A.bowl) && luma(A.bowl) > luma(A.land), what);
    assert.ok(A.pool >= 0 && A.pool < 0.5 && A.bodies > 0.7 && A.aloft >= 1, what);
    // Cool ambient and haze, warm last light.
    for (const c of [L.skyAvg, L.hazeCol, S.zenith]) assert.ok(c[2] > c[0], what);
    for (const c of [S.warm, S.glow]) assert.ok(c[0] > c[2], what);
  }
});
