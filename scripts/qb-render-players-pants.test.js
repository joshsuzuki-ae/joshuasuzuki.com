"use strict";

// The pants piece of the new renderer's players (qb/gfx/players/pieces/pants.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const M = {};

test.before(async () => {
  const [piece, dress, util, teams, pack] = await Promise.all(["gfx/players/pieces/pants.js", "gfx/players/dress.js", "gfx/players/util.js", "js/render/teams.js", "gfx/players/pack.js"].map(load));
  Object.assign(M, { piece: piece.default, dress, util, teams });
  const b = fs.readFileSync(path.join(qb, "gfx/players/assets/players.bin"));
  M.src = await pack.readPack(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
});

const FIT = { hem: 0.53, waist: 1.19, hw: 0.016, arc: 0.55 };
const contrast = (a, b) => { const x = M.util.lum(a), y = M.util.lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test("a pack built without the pants leaves the shader and palette alone", () => {
  const c = { head: { mats: [] } };
  for (const add of Object.values(M.piece.add)) assert.equal(add(c), "");
  assert.equal(M.piece.blocks.sock(c, "was"), "was");
  const row = new Array(16).fill(0), L = { kit: {} };
  M.piece.look(L, c);
  M.piece.paint(row, { slot: "pants", kind: 0 }, L);
  assert.deepEqual(row, new Array(16).fill(0));
  assert.deepEqual(L, { kit: {} });
});

test("every team's pinstripes and sock rings stand out", () => {
  const head = { pants: [FIT, FIT, null] };
  assert.ok(M.piece.add.fPars({ head }).includes("pantsFit"));
  assert.ok(M.piece.blocks.sock({ head }, "was").includes("was"));
  for (const k of M.teams.TEAM_KEYS) for (const home of [true, false]) {
    const uni = M.teams.uniform(M.teams.TEAMS[k], home), kit = M.dress.kitColors(uni, M.teams.TEAMS[k]), L = { kit };
    M.piece.look(L, { head, uni });
    const col = (s) => M.util.kitColor(kit[s]);
    const paint = (what, slot, kind) => { const row = [...col(slot), kind, 0, 0, 0, 1, 0, 0, 0, 0, -1, 1, 0, 0]; M.piece.paint(row, { slot, kind, pants: [what, 1] }, L); return row; };
    const cloth = paint("cloth", "pants", 0), sock = paint("sock", "socks", 2), belt = paint("belt", "belt", 0);
    for (const r of [cloth, sock, belt]) { assert.ok(r.every(Number.isFinite), k); assert.ok(r[14] >= 10 && r[14] <= 19 && r[15] === 1); }
    assert.deepEqual(cloth.slice(0, 3), col("pants"), `${k} keeps its pants' color`);
    const ring = sock.slice(4, 7);
    assert.ok(contrast(ring, col("socks")) > 1.35 || apart(ring, col("socks")) > 0.3, `${k} sock rings`);
    const pin = cloth.slice(8, 11);
    assert.ok(contrast(pin, col("pants")) > 1.2 || apart(pin, col("pants")) > 0.2, `${k} pinstripe`);
  }
});

test("a pack built with the pants carries their measurements", (t) => {
  const { head, A } = M.src;
  if (!head.pants) return t.skip("pack built before the pants piece");
  const mine = head.mats.map((m, i) => [m, i]).filter(([m]) => m.pants);
  for (const what of ["cloth", "belt", "buckle", "sock"]) assert.ok(mine.some(([m]) => m.pants[0] === what), what);
  for (const [m, i] of mine) {
    const fit = head.pants[m.pants[1]];
    assert.ok(fit && fit.hem < fit.waist && fit.hw > 0 && fit.arc > 0.3);
    if (m.pants[0] !== "cloth") continue;
    let on = 0, all = 0;
    for (let v = 0; v < head.verts; v++) {
      if (A.info[v * 4] !== i) continue;
      all++;
      if (Math.abs(A.aux[v * 4] / 32767 * 4) < fit.hw && A.aux[v * 4 + 1] / 32767 * 4 > 0.05) on++;
      assert.equal(A.aux[v * 4 + 3], 0);
    }
    assert.ok(on > all * 0.02 && on < all * 0.3, `stripe covers ${on} of ${all}`);
  }
});
