"use strict";

// Clear night (qb/gfx/weather/look-night.js) and the glare and shafts of
// the floodlights every look shares (qb/gfx/weather/lamps.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const dir = path.join(__dirname, "..", "qb", "gfx", "weather");
const load = (file) => import(pathToFileURL(path.join(dir, `${file}.js`)).href);
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const clean = (src, what) => {
  assert.doesNotMatch(src, /NaN|undefined|Infinity|\[object/, what);
  assert.equal(src.split("{").length, src.split("}").length, what);
};
const BANKS = [[-40, 10, 60], [93, 10, 60], [-40, 90, 60], [93, 90, 60]].map((at) => ({ at, w: 13, h: 4 }));

test("clear night draws its own sky and air in every venue", async () => {
  const [looks, venues, air, sky, spec, inputs] = await Promise.all(["looks", "venues", "air", "sky", "spec", "inputs"].map(load));
  const base = looks.weatherFor("night");
  const all = [base, ...venues.VENUE_KINDS.map((venue) => venues.forVenue(base, { venue })), venues.forVenue(base, { homeKey: "DEN" })];
  for (const L of all) {
    const what = `night in ${L.tuned || "any venue"}`;
    const body = air.airBody(L), S = sky.skyFields(L);
    clean(body, what); clean(S.skyPars, what); clean(S.skyGlsl, what);
    assert.ok(S.skyPars.includes("cnVeil"), what);
    // The crowd takes gxAir as a scale and an offset, so `col` is only scaled.
    const code = body.replace(/\/\/[^\n]*/g, "");
    assert.equal(code.match(/\bcol\b/g).length, 1, what);
    assert.match(code, /return col \* keep \+ /, what);
    assert.ok(luma(L.skyLook.zenith) < luma(L.skyLook.mid) && luma(L.skyLook.mid) < luma(L.skyLook.horizon), what);
    assert.equal(L.skyLook.pic, base.skyLook.pic, what);
    assert.deepEqual(L.inputs, base.inputs, what);
    // Every venue shares the shaders of lit materials, so a change of
    // stadium compiles none anew. Only the sky may be tuned.
    assert.equal(body, air.airBody(base), what);
    assert.deepEqual(L.stands, base.stands, what);
    assert.equal(L.led, base.led, what);
    assert.ok(L.flare.beam > 0, what);
    const W = inputs.createWeatherInputs(spec.specFor(L, "night"));
    assert.ok(W.lit && !JSON.stringify(spec.rigFor(L, W)).includes("null"), what);
    assert.deepEqual(spec.rigFor(L, W), spec.rigFor(base, inputs.createWeatherInputs(spec.specFor(base, "night"))), what);
  }
});

test("glare fits the fixture and does not pile up in a cluster", async () => {
  const [lamps, looks] = await Promise.all([load("lamps"), load("looks")]);
  const L = looks.weatherFor("night");
  const [alone] = lamps.fitGlare([{ at: [90, 50, 60], w: 13, h: 4 }], L);
  assert.equal(alone.core, 1);
  assert.equal(alone.halo, 1);
  const [small] = lamps.fitGlare([{ at: [90, 50, 60], w: 8, h: 2 }], L);
  assert.ok(small.reach < alone.reach && small.k < alone.k);

  const pair = lamps.fitGlare([{ at: [90, 48, 60], w: 13, h: 4 }, { at: [90, 52, 60], w: 13, h: 4 }], L);
  const sum = pair.reduce((s, g) => s + g.halo, 0);
  assert.ok(sum > 1 && sum < 1.5, `a pair glows ${sum}`);
  assert.equal(pair.reduce((s, g) => s + g.streak, 0), 1);

  const row = Array.from({ length: 10 }, (_, i) => ({ at: [90, 20 + i * 6, 60], w: 5, h: 1.5, power: 0.4 }));
  const lit = lamps.fitGlare(row, L).reduce((s, g) => s + g.halo, 0);
  assert.ok(lit < row.length * 0.7, `a row glows ${lit}`);
});

test("glare and shafts follow the look's flare", async () => {
  const [lamps, looks] = await Promise.all([load("lamps"), load("looks")]);
  const L = looks.weatherFor("night");
  const more = { ...L, flare: { core: 1.2, halo: 1.7, streak: 0.3, beam: L.flare.beam * 2 } };
  const a = lamps.createGlow(BANKS, L).material.uniforms.uF.value, b = lamps.createGlow(BANKS, more).material.uniforms.uF.value;
  assert.deepEqual([a.x, a.y, a.z], [L.flare.core, L.flare.halo, L.flare.streak]);
  assert.deepEqual([b.x, b.y, b.z], [1.2, 1.7, 0.3]);
  const k0 = lamps.createBeams(BANKS, L, null).material.uniforms.uK.value.x, k1 = lamps.createBeams(BANKS, more, null).material.uniforms.uK.value.x;
  assert.ok(Math.abs(k1 / k0 - 2) < 1e-6);
  const face = [{ ...BANKS[0], draw: "face" }];
  assert.ok(lamps.createFaces(face, more).material.uniforms.uLamp.value.x > lamps.createFaces(face, L).material.uniforms.uLamp.value.x);
});

test("shafts leave real fixtures and keep apart", async () => {
  const [lamps, looks] = await Promise.all([load("lamps"), load("looks")]);
  const row = Array.from({ length: 30 }, (_, i) => ({ at: [i % 2 ? 93 : -40, -20 + i * 5, 60], w: 5, h: 1.5, power: 0.4 }));
  const list = [...BANKS, { at: [-40, 14, 60], w: 13, h: 4 }, ...row];
  for (const name of ["night", "night-rain", "night-snow"]) {
    const L = looks.weatherFor(name);
    const src = lamps.shaftSources(list, L, []);
    assert.equal(src.filter((f) => f.power >= 0.75).length, 4, name);
    assert.ok(src.length <= 8, name);
    for (const f of src) assert.ok(list.some((l) => l.at === f.at), name);
    const beams = lamps.createBeams(list, L, null, [], { venue: "cauldron" });
    assert.equal(beams.geometry.attributes.position.count, src.length * 4, name);
    assert.ok(beams.material.uniforms.uT, name);
    assert.ok(beams.geometry.userData.freeAfterUpload, name);
    for (const a of Object.values(beams.geometry.attributes)) assert.ok(a.array.every(Number.isFinite), name);
  }
  // A stadium with small fixtures only still has shafts.
  assert.ok(lamps.createBeams(row, looks.weatherFor("night"), null));
});

test("shafts fall from the corner banks toward the field", async () => {
  const [lamps, looks] = await Promise.all([load("lamps"), load("looks")]);
  const { aAxis, position } = lamps.createBeams(BANKS, looks.weatherFor("night"), null).geometry.attributes;
  for (let i = 0; i < position.count; i += 4) {
    const [x, y, z] = position.array.slice(i * 3, i * 3 + 3), [ax, ay, az, reach] = aAxis.array.slice(i * 4, i * 4 + 4);
    assert.ok(Math.abs(Math.hypot(ax, ay, az) - 1) < 1e-4);
    assert.ok(az < -0.3, `shaft ${i / 4} falls`);
    assert.ok((26.67 - x) * ax > 0, `shaft ${i / 4} heads across the field`);
    assert.ok(z + az * reach > 0, `shaft ${i / 4} ends above the ground`);
    assert.ok(Math.abs(y + ay * reach - 50) < 70);
  }
});
