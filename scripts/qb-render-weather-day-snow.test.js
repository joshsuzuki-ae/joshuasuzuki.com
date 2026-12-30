"use strict";

// The daytime snow look (qb/gfx/weather/look-day-snow.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", "gfx", "weather", file)).href);
const clean = (src) => {
  assert.doesNotMatch(src, /NaN|undefined|Infinity|\[object/);
  assert.equal(src.split("{").length, src.split("}").length);
};

async function each(fn) {
  const { weatherFor } = await load("looks.js"), { forVenue } = await load("venues.js");
  const L = weatherFor("day-snow");
  for (const homeKey of [null, "KC", "SF", "SEA", "LAR", "PIT", "DEN", "CHI"]) fn(forVenue(L, homeKey && { homeKey }));
}

test("day snow keeps full snow, no floodlights and a sound rig", async () => {
  const { specFor, rigFor } = await load("spec.js");
  await each((L) => {
    const W = specFor(L, "day-snow");
    assert.equal(W.snow, 1);
    assert.equal(W.night, 0);
    assert.equal(W.banks, undefined);
    assert.ok(W.snowColor.every((v) => v > 0.4 && v < 0.8));
    assert.ok(!JSON.stringify(rigFor(L, W)).includes("null"));
  });
});

test("day snow's sky and air build in every venue", async () => {
  const { skyFields } = await load("sky.js"), { airBody } = await load("air.js");
  await each((L) => {
    const S = skyFields(L);
    assert.ok(S.skyGlsl.includes("dsDeck(d)"));
    clean(S.skyPars + S.skyGlsl);
    clean(airBody(L));
  });
});

test("day snow's air is affine in col and leaves scenery in sight", async () => {
  const { airBody } = await load("air.js");
  await each((L) => {
    // `col` is only scaled and mixed, so air worked out per vertex holds.
    const uses = airBody(L).replace(/\/\/[^\n]*/g, "").split(/[;\n]/).map((s) => s.trim()).filter((s) => /\bcol\b/.test(s));
    assert.equal(uses.length, 2);
    assert.match(uses[0], /^col \*= /);
    assert.equal(uses[0].match(/\bcol\b/g).length, 1);
    assert.match(uses[1], /^return mix\(col, air, clamp\(f, 0\.0, 1\.0\)\)$/);
    const A = L.air;
    const cover = (dist) => {
      const run = Math.max(dist - A.start, 0), r = Math.min(run, A.reach) + Math.max(run - A.reach, 0) * A.beyond;
      return A.most * (1 - Math.exp((-r * L.haze) / A.most));
    };
    assert.equal(cover(25), 0);
    const land = (dist) => cover(dist) + A.veil * (1 - cover(dist));
    assert.ok(cover(130) > 0.08 && cover(130) < 0.28, `bowl ${cover(130)}`);
    assert.ok(land(600) > land(300) && land(600) < 0.65, `scenery ${land(600)}`);
  });
});
