"use strict";

// Eyes, beards and helmet shade of the players' faces (qb/gfx/players/pieces/faces.js).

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
  [M.pack, M.dress, M.mat, M.shared, M.teams, M.faces] = await Promise.all(
    ["gfx/players/pack.js", "gfx/players/dress.js", "gfx/players/material.js", "gfx/render/shared.js", "js/render/teams.js", "gfx/players/pieces/faces.js"].map(load));
  const b = fs.readFileSync(path.join(qb, "gfx/players/assets/players.bin"));
  ({ head } = await M.pack.readPack(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
  theme = M.teams.resolveTheme({ playbook: "reid", seedKey: "players", kickoff: "day", weather: { kind: "clear" } });
});

const POS = ["QB", "WR", "OT", "CB", "LB", "TE"];
const looks = (h) => Array.from({ length: 120 }, (_, i) => M.dress.lookOf(h, { id: `p${i}`, pos: POS[i % POS.length], num: i % 99, side: "O" }, theme.offense));

test("a roster has varied eyes and beards that suit each tone", () => {
  const all = looks(head);
  assert.ok(new Set(all.map((L) => L.faces.eye)).size >= 5, "eye colors");
  assert.ok(new Set(all.map((L) => L.faces.beard)).size >= 4, "beard colors");
  for (const L of all) {
    if (L.dress.skinIdx < 3) assert.ok(!["blue", "green", "gray"].includes(L.faces.eye), L.faces.eye);
    assert.ok(L.beard.every((v) => v > 0 && v < 0.3));
  }
  assert.deepEqual(looks(head)[7].faces, all[7].faces);
});

test("eyes are drawn only on a pack made for it", () => {
  const L = looks(head)[0], piece = M.faces.default;
  const row = () => new Array(16).fill(0);
  assert.ok(piece.paint(row(), { slot: "eyes", kind: 5, faces: 1 }, L)[7] > 0);
  assert.deepEqual(piece.paint(row(), { slot: "eyes", kind: 5 }, L), row());
  assert.deepEqual(piece.paint(row(), { slot: "brows", kind: 5 }, L), row());
  assert.deepEqual(piece.paint(row(), { slot: "skin", kind: 3 }, { ...L, faces: undefined }), row());
});

test("the shader builds with and without the packer's half", () => {
  const { THREE } = M.shared;
  for (const h of [head, { ...head, faces: undefined }]) {
    const asked = [], light = { look: {}, U: {}, shade: (m, o) => (asked.push(o), m), std: (p, o) => (asked.push(o), new THREE.MeshStandardMaterial(p)) };
    M.mat.createMaterials(light, { head: h, maps: {} }, new THREE.DataTexture(new Float32Array(4), 1, 1)).body(M.mat.playerUniforms());
    const src = asked[0].color + asked[0].light + asked[0].fPars;
    assert.ok(src.includes("facesFill"));
    assert.ok(!/NaN|undefined/.test(src));
  }
});
