"use strict";

// Corrective shapes of the players' bodies (qb/gfx/players/pieces/deform.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const NAMES = ["hip_l", "hip_r", "knee_l", "knee_r", "deform_elbow_l", "deform_elbow_r"];
const D = Object.fromEntries(NAMES.map((n, i) => [n, i]));
const CURVES = { bodies: ["lineman"], hip: [0.4, 2.2], knee: [0.4, 2.2], elbow: [0.85, 2.4] };

let piece, S, src, sk;
test.before(async () => {
  piece = (await load("gfx/players/pieces/deform.js")).default;
  S = await load("gfx/anim/skeleton.js");
  const b = fs.readFileSync(path.join(qb, "gfx/players/assets/players.bin"));
  src = await (await load("gfx/players/pack.js")).readPack(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  sk = S.createSkeleton(S.restFrom(src.head.bones));
});

const man = () => ({ sk, pose: S.newPose(sk) });
const me = (body) => ({ look: { body }, u: { uPlDrive: { value: new Float32Array(8) } } });
const about = (q, i, ax, a) => q.set([ax[0] * Math.sin(a / 2), ax[1] * Math.sin(a / 2), ax[2] * Math.sin(a / 2), Math.cos(a / 2)], i * 4);

test("a pack without the correctives is left alone", () => {
  assert.deepEqual(piece.squad({ head: {}, D: {} }), {});
  const h = piece.squad({ head: { deform: CURVES }, D });
  const other = me("other"), m = man();
  h.make(other, m);
  about(m.pose.q, sk.sides[0].leg.b, [1, 0, 0], 2);
  h.wear(other, m);
  assert.ok(other.u.uPlDrive.value.every((w) => w === 0));
});

test("each joint drives its own shape as it bends", () => {
  const h = piece.squad({ head: { deform: CURVES }, D });
  const o = me("lineman"), m = man(), W = o.u.uPlDrive.value;
  h.make(o, m);
  h.wear(o, m);
  assert.ok(W.every((w) => w === 0), "rest pose");
  for (const side of sk.sides) {
    const bends = [[`hip_${side.s}`, side.leg.a, [1, 0, 0], -2.4], [`knee_${side.s}`, side.leg.b, [1, 0, 0], 2.4], [`deform_elbow_${side.s}`, side.arm.b, side.arm.H, 1.8]];
    for (const [name, bone, ax, a] of bends) {
      about(m.pose.q, bone, ax, a / 2);
      h.wear(o, m);
      const half = W[D[name]];
      assert.ok(half > 0 && half < 1, `${name} half bent: ${half}`);
      about(m.pose.q, bone, ax, a);
      h.wear(o, m);
      assert.equal(W[D[name]], 1, name);
      assert.equal(W.reduce((x, y) => x + y, 0), 1, `${name} alone`);
      about(m.pose.q, bone, ax, 0);
    }
  }
});

test("the packed correctives fit their budget and spare ankles, wrists and neck", (t) => {
  const { head, A } = src;
  if (!head.deform) return t.skip("pack built without the correctives");
  const mine = new Set(NAMES.map((n) => head.drivers.indexOf(n)));
  assert.ok(!mine.has(-1));
  for (const b of head.deform.bodies) for (const n of NAMES) assert.ok(head.pieces[`${b}/body`].d.includes(n), `${b} has ${n}`);
  const ends = new Set(["foot_l", "foot_r", "ball_l", "ball_r", "hand_l", "hand_r", "neck_01", "head"].map((n) => S.B[n]));
  let count = 0;
  for (let i = 0; i < head.verts; i++) {
    const n = A.info[i * 4 + 3];
    if (!n || n >= 254) continue;
    let held = 0;
    for (let k = 0; k < 4; k++) if (ends.has(A.joints[i * 4 + k])) held += A.weights[i * 4 + k];
    for (let e = A.morphAt[i]; e < A.morphAt[i] + n; e++) {
      if (!mine.has(A.morph[e * 7 + 3])) continue;
      count++;
      assert.ok(held < 128, `vertex ${i} at a seam moves`);
    }
  }
  assert.ok(count > 0 && count * 16 < 2 ** 20, `${count} morph entries`);
});
