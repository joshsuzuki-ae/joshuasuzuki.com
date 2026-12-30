"use strict";

// The snow-only turf map is fetched only for fields under snow.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", file)).href);

const fakeRenderer = () => ({
  initTexture() {}, setRenderTargetTextures() {}, setRenderTarget() {}, getRenderTarget: () => ({ height: 720 }), clear() {}, render() {},
  getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) },
});

test("only snow looks fetch the snow map, and a missing one fails only them", async (t) => {
  const [shared, lighting, looks, teams, turf, follow] = await Promise.all(
    ["gfx/render/shared.js", "gfx/render/lighting.js", "gfx/render/looks/index.js", "js/render/teams.js", "gfx/turf/turf.js", "gfx/render/follow.js"].map(load));
  const { THREE } = shared;
  const asked = [];
  let missing = true;
  t.mock.method(THREE.TextureLoader.prototype, "loadAsync", async (url) => {
    const n = path.basename(url, ".jpg");
    asked.push(n);
    if (missing && n === "drift") throw new Error("404");
    return new THREE.Texture();
  });
  t.mock.method(console, "warn", () => {});
  const themeOf = (kickoff, kind) => teams.resolveTheme({ team: "KC", seedKey: "maps", kickoff, weather: { kind } });
  const keyOf = (th) => follow.buildKey(th, looks.lookName(undefined, th));
  const clear = themeOf("day", "clear"), snowy = themeOf("day", "snow");

  const maps = await turf.sharedTurfMaps(8, keyOf(clear)).ready;
  assert.ok(maps.canopy && maps.tuft);
  assert.ok(!asked.includes("drift"), "a clear day fetched the snow map");

  for (const k of ["day", "dusk", "night"]) {
    await assert.rejects(turf.sharedTurfMaps(8, keyOf(themeOf(k, "snow"))).ready, /could not load drift.jpg/, `${k} snow waits for its map`);
  }
  assert.equal(await turf.sharedTurfMaps(8, keyOf(clear)).ready, maps, "the shared maps survive");

  missing = false;
  const scene = new THREE.Scene();
  const tex = () => new THREE.Texture();
  const assets = { sky: tex(), noise: tex(), concrete: tex(), surfaces: tex() };
  const look = await looks.resolveLook("day-snow", snowy);
  const light = lighting.createLighting(fakeRenderer(), scene, assets, { ...look, ...(await look.setup({ renderer: fakeRenderer(), scene, settings: {}, theme: snowy, options: {} })) });
  // A field built without naming its look still gets the map.
  const field = turf.createTurf({ light, assets, theme: snowy, maps, bounds: { w: 84, h: 152 } });
  await field.ready;
  assert.ok(maps.drift);
  assert.equal(field.uniforms.tTuft.value, maps.drift);
  assert.equal(await turf.sharedTurfMaps(8, keyOf(snowy)).ready, maps);
  assert.equal(asked.filter((n) => n === "drift").length, 4, "fetched once after it arrived");
  field.dispose();
});
