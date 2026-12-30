"use strict";

// The daytime rain look (qb/gfx/weather/look-day-rain.js, day-rain-air.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", "gfx", "weather", `${file}.js`)).href);
const HOMES = [null, "KC", "SF", "SEA", "LAR", "PIT", "DEN", "CHI"];
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const clean = (src, what) => {
  assert.doesNotMatch(src, /NaN|undefined|Infinity|\[object/, what);
  assert.equal(src.split("{").length, src.split("}").length, what);
};

async function every() {
  const [{ weatherFor }, { forVenue }] = await Promise.all([load("looks"), load("venues")]);
  const base = weatherFor("day-rain");
  return HOMES.map((homeKey) => ({ base, L: forVenue(base, homeKey && { homeKey }), what: homeKey || "base" }));
}

test("day rain is wet, overcast daylight with no floodlights", async () => {
  const { specFor, rigFor } = await load("spec");
  for (const { base, L, what } of await every()) {
    const W = specFor(L, "day-rain");
    assert.equal(W.wet, 1, what);
    assert.equal(W.snow, 0, what);
    assert.equal(W.night, 0, what);
    assert.equal(W.banks, undefined, what);
    assert.equal(L.night, false, what);
    assert.equal(L.flare.beam, 0, what);
    const rig = rigFor(L, W);
    assert.equal(rig.floods, undefined, what);
    assert.ok(!JSON.stringify(rig).includes("null"), what);
    assert.deepEqual(L.inputs, base.inputs, what);
    assert.equal(L.skyLook.pic, base.skyLook.pic, what);
    // Neutral overcast light: no warm cast anywhere.
    const S = L.skyLook;
    for (const c of [L.sunColor, L.skyAvg, L.hazeCol, L.air.col, L.air.far, S.zenith, S.horizon, S.glow, S.shaftCol]) {
      assert.ok(c[0] <= c[2] && c[2] - c[0] <= 0.3 * luma(c), `${what} ${c}`);
    }
  }
});

test("day rain draws its own sky and air in every venue", async () => {
  const [{ skyFields }, { airBody }] = await Promise.all([load("sky"), load("air")]);
  for (const { L, what } of await every()) {
    const S = skyFields(L), body = airBody(L);
    clean(S.skyPars + S.skyGlsl, what); clean(body, what);
    assert.ok(S.skyGlsl.includes("drUv(d)"), what);
    // The crowd takes gxAir as a scale and an offset, so `col` is only scaled.
    const code = body.replace(/\/\/[^\n]*/g, "");
    assert.equal(code.match(/\bcol\b/g).length, 1, what);
    assert.match(code, /return col \* \(gain \* \(1\.0 - f\)\) \+ add;/, what);
    // Far scenery reads the air's color back from that scale and offset.
    assert.match(code, /vec3\(1\.0\), smoothstep\(/, what);
  }
});

test("day rain lights the field and leaves scenery in sight", async () => {
  for (const { L, what } of await every()) {
    const A = L.air;
    assert.ok(luma(A.field) > 1 && luma(A.field) * A.bodies > 1, what);
    assert.ok(luma(A.field) > luma(A.bowl) && A.aloft >= 1, what);
    for (const c of [A.bowl, A.rim]) assert.ok(Math.abs(luma(c) - 1) < 0.15, what);
    const cover = (dist) => {
      const run = Math.max(dist - A.start, 0), r = Math.min(run, A.reach) + Math.max(run - A.reach, 0) * A.beyond;
      return A.most * (1 - Math.exp((-r * L.haze) / A.most));
    };
    assert.equal(cover(25), 0, what);
    assert.ok(cover(130) > 0.08 && cover(130) < 0.3, `${what} bowl ${cover(130)}`);
    const land = cover(600) + (A.veil + A.low) * (1 - cover(600));
    assert.ok(land > cover(130) && land < 0.7, `${what} scenery ${land}`);
  }
});
