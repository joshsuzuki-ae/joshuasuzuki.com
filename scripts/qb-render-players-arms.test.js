"use strict";

// The quarterback's arms (qb/gfx/players/pieces/arms.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);

let arms, util, src, P;
test.before(async () => {
  arms = (await load("gfx/players/pieces/arms.js")).default;
  util = await load("gfx/players/util.js");
  const pack = await load("gfx/players/pack.js");
  const b = fs.readFileSync(path.join(qb, "gfx/players/assets/players.bin"));
  src = await pack.readPack(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  P = pack.attributesOf(src).position.array;
});

const FAKE = { arms: { body: "quarterback", elbow: [0.45, 1.44, 0.01], wrist: [0.61, 1.29, 0.25], thumb: [-0.47, 0.55, 0.69], palm: [-0.73, -0.68, 0.05], hem: 1.5, span: [1.39, 1.73], bones: [9, 10, 19, 20], band: [0.55, 0.5, -0.96] } };

test("a pack without the arms geometry is left alone", () => {
  for (const c of [undefined, { head: null }, { head: { mats: [] } }]) {
    for (const f of Object.values(arms.add)) assert.equal(f(c), "");
    assert.deepEqual(arms.uniforms(c), {});
    assert.deepEqual(arms.squad(c), {});
  }
  const row = new Array(16).fill(0.5);
  arms.paint(row, { kind: util.KIND.gear, slot: "gear" }, {});
  assert.deepEqual(row, new Array(16).fill(0.5));
});

test("the shader code is complete and the inside view switches on for the quarterback alone", () => {
  const c = { head: src.head.arms ? src.head : FAKE };
  for (const [k, f] of Object.entries(arms.add)) {
    const s = f(c);
    assert.ok(s.length && !/undefined|NaN|sampler/.test(s), k);
  }
  const S = arms.squad(c), A = c.head.arms;
  const man = (body, cover) => ({ look: { body, worn: ["wristband"], arms: { l: { cover }, r: { cover } } }, u: arms.uniforms(c) });
  const me = man(A.body, [-1, A.hem]);
  S.make(me); S.show(me, -2);
  assert.deepEqual([...me.u.uArms.value], [1, 1, 0, 1]);
  S.show(me, 0);
  assert.equal(me.u.uArms.value[0], 0);
  const bare = man(A.body, [9, 9]); S.make(bare);
  assert.equal(bare.u.uArms.value[3], 0);
  const other = man("lineman", [-1, A.hem]); S.make(other); S.show(other, -2);
  assert.deepEqual([...other.u.uArms.value], [0, 0, 0, 0]);
});

test("the band and the hem are tagged and colored", () => {
  const L = { own: { wristband: ["#101820", "#fff"] }, dress: { sleeveColor: "#e31837" }, phase: 3 };
  for (const tag of [50, 51]) {
    const row = new Array(16).fill(0.25);
    arms.paint(row, { kind: util.KIND.gear, arms: tag }, L);
    assert.ok(row.every(Number.isFinite));
    assert.equal(row[14], tag);
    assert.notDeepEqual(row.slice(0, 3), [0.25, 0.25, 0.25]);
  }
});

const verts = (key, l) => { const r = src.head.pieces[key].r; return [...new Set(src.A.index.subarray(r[l * 2], r[l * 2] + r[l * 2 + 1]))]; };
const weight = (i, j) => { let w = 0; for (let k = 0; k < 4; k++) if (src.A.joints[i * 4 + k] === j) w += src.A.weights[i * 4 + k] / 255; return w; };
const seat = (i) => (src.A.aux[i * 4 + 3] / 32767) * 4;
const gap = (i, j) => Math.hypot(P[i * 3] - P[j * 3], P[i * 3 + 1] - P[j * 3 + 1], P[i * 3 + 2] - P[j * 3 + 2]);
const nearest = (i, list) => list.reduce((b, j) => (gap(i, j) < gap(i, b) ? j : b), list[0]);

test("the band moves with the forearm under it", (t) => {
  const { head, A } = src, M = head.arms;
  if (!M || !M.band) return t.skip("pack built without the arms");
  const hand = M.bones[1];
  const along = (i) => { const d = M.wrist.map((v, k) => v - M.elbow[k]), L2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2; return 1 + d.reduce((s, v, k) => s + v * (P[i * 3 + k] - M.elbow[k]), 0) / L2; };
  const skin = verts(`${M.body}/body`, 0).filter((i) => head.mats[A.info[i * 4]].kind === util.KIND.arm && P[i * 3] > 0);
  const band = verts(`${M.body}/wristband`, 0);
  assert.ok(band.length > 100);
  // Weights and the hand offset follow the distance along the arm.
  const byT = skin.map((i) => [along(i), i]).sort((a, b) => a[0] - b[0]);
  for (const i of band.filter((_, n) => n % 7 === 0)) {
    const at = along(i), j = byT.reduce((b, e) => (Math.abs(e[0] - at) < Math.abs(b[0] - at) ? e : b))[1];
    assert.ok(Math.abs(weight(i, hand) - weight(j, hand)) < 0.1, `weight at ${at}`);
    assert.ok(Math.abs(seat(i) - seat(j)) < 0.12, `seat at ${at}`);
  }
});

test("the inside forearm meets the hand", (t) => {
  const { head, A } = src, M = head.arms;
  if (!M) return t.skip("pack built without the arms");
  const have = util.partsOf(head, M.body), body = `${M.body}/body`;
  const outside = new Set(verts(body, 0));
  for (const [s, hand] of [["l", M.bones[1]], ["r", M.bones[3]]]) {
    const key = (have[`fphand_${s}`] || have[`hand_${s}`] || [])[0];
    if (!key) continue;
    const rim = verts(body, 3).filter((i) => !outside.has(i) && head.mats[A.info[i * 4]].kind === util.KIND.arm && weight(i, hand) > 0.4);
    assert.ok(rim.length > 20, "an inside forearm");
    const H = verts(key, 3).filter((i) => weight(i, hand) < 0.6);
    let met = 0;
    for (const i of rim) {
      const j = nearest(i, H);
      if (gap(i, j) > 5e-4) continue;
      met++;
      assert.ok(Math.abs(weight(i, hand) - weight(j, hand)) < 0.05, "weights agree at the seam");
      assert.ok(seat(i) !== 0 && Math.abs(seat(i)) > 0.9, "the seam follows the hand");
    }
    assert.ok(met >= 10, `${met} points on the seam`);
  }
});
