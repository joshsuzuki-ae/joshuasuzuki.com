"use strict";

// Skin tones and shading of the players (qb/gfx/players/pieces/skin.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const M = {};
let head, theme;

test.before(async () => {
  [M.pack, M.dress, M.mat, M.shared, M.teams, M.looks, M.util, M.weather, M.skin] = await Promise.all(
    ["gfx/players/pack.js", "gfx/players/dress.js", "gfx/players/material.js", "gfx/render/shared.js", "js/render/teams.js", "js/gameday/looks.js", "gfx/players/util.js", "gfx/weather/inputs.js", "gfx/players/pieces/skin.js"].map(load));
  const b = fs.readFileSync(path.join(qb, "gfx/players/assets/players.bin"));
  ({ head } = await M.pack.readPack(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
  theme = M.teams.resolveTheme({ playbook: "reid", seedKey: "players", kickoff: "day", weather: { kind: "clear" } });
});

const look = () => M.dress.lookOf(head, { id: "p1", pos: "QB", num: 12, side: "O" }, theme.offense);
function tintOf(L, skin) {
  const used = head.mats.map((_, i) => i), out = new Float32Array(used.length * 16);
  M.dress.paint(head, { ...L, dress: { ...L.dress, skin } }, used, out);
  return used.filter((i) => head.mats[i].kind === 3 || head.mats[i].kind === 4).map((i) => [...out.slice(i * 16, i * 16 + 3)]);
}

test("each of the eight tones has its own albedo, rising evenly from deep to fair", () => {
  assert.deepEqual(M.skin.SKIN_TONES.map((t) => t[0]), M.looks.SKIN);
  const L = look();
  let last = 0;
  for (const hex of M.looks.SKIN) {
    const a = M.skin.skinAlbedo(hex), l = M.util.lum(a);
    assert.ok(l > last * 1.1, `${hex} stands apart`);
    assert.ok(a[0] > a[1] && a[1] > a[2] && a[0] < 0.8);
    last = l;
    const rows = tintOf(L, hex);
    assert.ok(rows.length >= 3);
    for (const r of rows) r.forEach((v, i) => assert.ok(Math.abs(v * head.skinMean[i] - a[i]) < 1e-4, hex));
  }
});

test("other skin colors keep the shared rule", () => {
  const want = M.util.skinTint(head, "#777777");
  for (const r of tintOf(look(), "#777777")) r.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-5));
});

test("the pore map holds varied relief", () => {
  const n = 64, d = M.skin.skinPores(n);
  assert.equal(d.length, n * n * 4);
  let lo = 255, hi = 0;
  for (let i = 0; i < d.length; i += 4) { lo = Math.min(lo, d[i]); hi = Math.max(hi, d[i]); }
  assert.ok(hi - lo > 60);
});

test("the shader builds for every kind of light, with and without the pore map", () => {
  const { THREE } = M.shared;
  const maps = M.skin.default.maps({ maps: { fine: M.mat.detailMap(16) } });
  assert.ok(maps.skinPores && maps.skinPores.isDataTexture);
  const bank = (key) => ({ dir: [0, 0, 1], at: [0, 0, 50], color: [1, 1, 1], key, glint: 0 });
  const night = { weather: M.weather.createWeatherInputs({ active: true, relit: true, night: 1, banks: [bank(true), bank(false)] }) };
  const rig = { apply: true, given: true, key: { player: 0.7 }, pool: 0.5, banks: [{}], floods: { player: 0.7 }, overcast: 0.2 };
  for (const more of [{ look: {} }, { look: night }, { look: {}, version: 2 }, { look: {}, version: 2, rig }]) for (const m of [{}, maps]) {
    const asked = [], shade = (mat, o) => (asked.push(o), mat);
    const light = { U: {}, shade, std: (p, o) => shade(new THREE.MeshStandardMaterial(p), o), ...more };
    M.mat.createMaterials(light, { head, maps: m }, new THREE.DataTexture(new Float32Array(4), 1, 1)).body(M.mat.playerUniforms());
    const o = asked[0], src = o.color + o.light + o.fPars;
    assert.ok(src.includes("skinBleed"));
    assert.ok(!/NaN|undefined|Infinity/.test(src));
    assert.equal(src.includes("tSkinPores"), !!m.skinPores);
    assert.equal(!!o.uniforms.tSkinPores, !!m.skinPores);
    if (m.skinPores) assert.ok(src.indexOf("vec3 clothN") >= 0 && src.indexOf("vec3 clothN") < src.indexOf("abs(clothN);"));
  }
});
