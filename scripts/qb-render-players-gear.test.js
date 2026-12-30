"use strict";

// The gear piece of the new renderer's players (qb/gfx/players/pieces/gear.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);

const M = {};
let pack, uni;
test.before(async () => {
  const files = { gear: "gfx/players/pieces/gear.js", util: "gfx/players/util.js", pack: "gfx/players/pack.js", mat: "gfx/players/material.js", dress: "gfx/players/dress.js", shared: "gfx/render/shared.js", teams: "js/render/teams.js" };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const b = fs.readFileSync(path.join(qb, "gfx/players/assets/players.bin"));
  pack = await M.pack.unpack(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), { images: false });
  uni = M.teams.uniform(M.teams.TEAMS.KC, true);
});

const ours = (head, k) => head.pieces[k].m.some((i) => head.mats[i].gearKit);

test("gear materials carry a tag in the gear range and others are left alone", () => {
  const { KIT, default: G } = M.gear;
  for (const t of Object.values(KIT)) {
    assert.ok(t >= 40 && t <= 49);
    assert.equal(G.paint(new Array(16).fill(0), { kind: M.util.KIND.gear, gearKit: t })[14], t);
  }
  assert.deepEqual(G.paint(new Array(16).fill(3), { kind: M.util.KIND.gear, slot: "towel" }), new Array(16).fill(3));
});

test("a towel at the back moves to a hip beside a back plate", () => {
  const head = { mats: [{ gearKit: M.gear.KIT.plate }, { gearKit: M.gear.KIT.towel }], pieces: {} };
  const have = {};
  for (const [n, m] of [["backplate", 0], ["towel_rear", 1], ["towel_left", 1], ["towel_right", 1]]) { head.pieces[`b/${n}`] = { m: [m] }; have[n] = [`b/${n}`]; }
  const L = { worn: ["towel_rear", "backplate"], own: { backplate: ["#f0efe9", "#1a1c21"] }, kit: { pants: "#f4f4f2" } };
  const c = { head, have, roll: () => 0.2, wear: (...n) => { L.worn.push(n[0]); return n[0]; }, drop: (k) => { L.worn = L.worn.filter((x) => x !== k); } };
  M.gear.default.look(L, c);
  assert.deepEqual(L.worn, ["backplate", "towel_left"]);
  assert.equal(L.own.backplate[0], "#1a1c21", "a pale plate on pale pants turns dark");
});

test("a pack built without the gear keeps its own", () => {
  const head = { mats: [{ slot: "towel" }], pieces: { "b/backplate": { m: [0] }, "b/towel_rear": { m: [0] } } };
  const L = { worn: ["towel_rear", "backplate"], own: { backplate: ["#ffffff", "#000000"] }, kit: { pants: "#ffffff" } };
  const fail = () => assert.fail("changed");
  M.gear.default.look(L, { head, have: { backplate: ["b/backplate"], towel_rear: ["b/towel_rear"] }, roll: () => 0, wear: fail, drop: fail });
  assert.equal(L.own.backplate[0], "#ffffff");
  assert.equal(M.gear.default.blocks.sway({ head }, "was"), "was");
  for (const add of Object.values(M.gear.default.add)) assert.equal(add({ head }), "");
});

test("the shader compiles its gear code without gaps", () => {
  const { THREE } = M.shared, out = [];
  const shade = (m, o) => { out.push(o); return m; };
  // Stand in for the packed towel when this pack was built without it.
  const has = pack.head.mats.some((m) => m.gearKit === M.gear.KIT.towel);
  const head = has ? pack.head : { ...pack.head, mats: pack.head.mats.map((m, i) => (i ? m : { ...m, gearKit: M.gear.KIT.towel })) };
  const mats = M.mat.createMaterials({ look: {}, U: {}, shade, std: (p, o) => shade(new THREE.MeshStandardMaterial(p), o) }, { ...pack, head }, new THREE.DataTexture(new Float32Array(4), 1, 1));
  const m = mats.body(mats.uniforms());
  const sh = { vertexShader: "#include <displacementmap_vertex>", fragmentShader: "" };
  m.onBeforeCompile(sh);
  assert.ok(out[0].color.includes("gearK"));
  assert.ok(sh.vertexShader.includes("gout"));
  assert.ok(!/NaN|undefined/.test(out[0].color + out[0].fPars + sh.vertexShader));
});

test("packed gear is light, follows the body's shapes and is worn where asked", () => {
  const { head } = pack, keys = Object.keys(head.pieces).filter((k) => ours(head, k));
  // A pack built before this gear has none to check.
  if (!keys.length) return;
  for (const k of keys) {
    const r = head.pieces[k].r, [full, mid, far] = [0, 1, 2].map((l) => r[l * 2 + 1] / 3);
    assert.ok(full > 0 && full <= 500 && mid < full && far <= mid, `${k}: ${full} ${mid} ${far}`);
    const body = head.pieces[k.split("/")[0] + "/body"];
    if (body.d.includes("bulk")) assert.ok(head.pieces[k].d.length > 0, `${k} follows the build`);
  }
  const seen = new Set();
  for (let i = 0; i < 80; i++) for (const pos of ["WR", "RB", "OL", "QB"]) {
    const L = M.dress.lookOf(head, { id: `o_${i}`, pos, num: i, side: "O" }, uni);
    const have = M.dress.partsOf(head, L.body);
    for (const w of L.worn) seen.add(w);
    if (L.gear.towel && have[`towel_${L.gear.towel.spot}`] && !L.worn.includes("backplate")) assert.ok(L.worn.includes(`towel_${L.gear.towel.spot}`));
    if (L.gear.backPlate && have.backplate) assert.ok(L.worn.includes("backplate") && !L.worn.includes("towel_rear"));
  }
  assert.ok(seen.has("elbow_l") || seen.has("elbow_r"));
});
