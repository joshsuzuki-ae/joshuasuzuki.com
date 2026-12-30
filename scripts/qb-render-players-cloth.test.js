"use strict";

// The cloth piece of the new renderer's players (qb/gfx/players/pieces/cloth.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);

const M = {};
let pack;
test.before(async () => {
  const files = { cloth: "gfx/players/pieces/cloth.js", weave: "gfx/players/pieces/cloth/weave.js", util: "gfx/players/util.js", pack: "gfx/players/pack.js", mat: "gfx/players/material.js", dress: "gfx/players/dress.js", shared: "gfx/render/shared.js", weather: "gfx/weather/inputs.js", teams: "js/render/teams.js" };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const b = fs.readFileSync(path.join(qb, "gfx/players/assets/players.bin"));
  pack = await M.pack.unpack(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), { images: false });
});

function asked(weather, more = {}) {
  const { THREE } = M.shared, out = [];
  const shade = (m, o) => { out.push(o); return m; };
  const light = { look: weather ? { weather: M.weather.createWeatherInputs(weather) } : {}, U: {}, shade, std: (p, o) => shade(new THREE.MeshStandardMaterial(p), o), ...more };
  const mats = M.mat.createMaterials(light, pack, new THREE.DataTexture(new Float32Array(4), 1, 1));
  mats.body(mats.uniforms());
  return out[0];
}

test("materials sort into fabrics by slot", () => {
  const { fabricOf, FABRIC } = M.cloth, K = M.util.KIND;
  assert.equal(fabricOf({ slot: "jersey", kind: K.jersey, cloth: 1 }), FABRIC.jersey);
  assert.equal(fabricOf({ slot: "trim2", kind: K.gear, cloth: 1 }), FABRIC.trim);
  assert.equal(fabricOf({ slot: "pants_trim", kind: K.gear, cloth: 1 }), FABRIC.pants);
  assert.equal(fabricOf({ slot: "socks", kind: K.sock, cloth: 1 }), FABRIC.sock);
  assert.equal(fabricOf({ slot: "skin", kind: K.arm }), FABRIC.sleeve);
  assert.equal(fabricOf({ slot: "towel", kind: K.gear, cloth: 1 }), FABRIC.towel);
  for (const m of [null, {}, { slot: "helmet", kind: K.gear, cloth: -1 }, { slot: "skin", kind: K.skin }, { slot: "pants", kind: K.gear, cloth: 0 }, { slot: "tape", kind: K.gear, cloth: 0.6 }]) assert.equal(fabricOf(m), FABRIC.other);
  const seen = new Set(pack.head.mats.map(fabricOf));
  for (const k of [FABRIC.jersey, FABRIC.pants, FABRIC.sock]) assert.ok(seen.has(k));
});

test("the weave map is small and averages out with distance", () => {
  const n = 128, d = M.weave.weaveData(n);
  for (let c = 0; c < 4; c++) {
    let sum = 0, lo = 255, hi = 0;
    for (let i = c; i < d.length; i += 4) { sum += d[i]; lo = Math.min(lo, d[i]); hi = Math.max(hi, d[i]); }
    assert.ok(Math.abs(sum / (n * n) - 127.5) < 4, `channel ${c} mean`);
    assert.ok(hi - lo > 60, `channel ${c} has contrast`);
  }
  const t = M.cloth.default.maps(pack).cloth;
  assert.ok((t.image.width * t.image.height * 4 * 4) / 3 <= 2 ** 20);
});

test("other blocks still find fine, blot and the shared names", () => {
  const dry = asked(null);
  for (const name of ["vec4 fine", "float blot", "float plWeave"]) assert.ok(dry.color.includes(name), name);
  assert.ok("tCloth" in dry.uniforms && "uCloth" in dry.uniforms);
  const banks = [0, 1, 2, 3].map((i) => ({ dir: [0, 0.6, 0.8], at: [0, 0, 50], color: [1, 1, 1], key: i === 0 }));
  const all = [dry, asked({ active: true, relit: true, wet: 1, overcast: 1 }), asked({ active: true, relit: true, snow: 1, overcast: 1 }), asked({ active: true, relit: true, wet: 1, night: 1, banks }), asked({ active: true, relit: true, night: 1, banks, rigged: true }, { version: 2, rig: { apply: true, given: true, key: { player: 0.7 } } })];
  assert.ok(all[1].color.includes("float plWet"));
  assert.ok(all[3].light.includes("clothWas = ") && !all[4].light.includes("clothWas = "));
  for (const o of all) {
    const src = [o.vPars, o.vMain, o.fPars, o.color, o.normal, o.light].join("\n");
    assert.ok(!/NaN|undefined|Infinity/.test(src));
  }
});

test("each man's grain falls in a place of his own, the same every time", () => {
  const uni = M.teams.uniform(M.teams.TEAMS.KC, true);
  const of = (i) => M.dress.lookOf(pack.head, { id: `o_${i}`, pos: "OL", num: 60 + i, side: "O" }, uni).cloth;
  const a = [0, 1, 2, 3].map(of);
  assert.deepEqual(a, [0, 1, 2, 3].map(of));
  assert.ok(new Set(a.map((w) => w.x)).size > 1);
  const me = { look: { cloth: a[0] }, u: M.mat.playerUniforms() };
  M.cloth.default.squad({}).make(me);
  assert.equal(me.u.uCloth.value.x, a[0].x);
  M.cloth.default.squad({}).make({});
});
