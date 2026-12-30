"use strict";

// Fewer uploads a frame from the standard renderer (qb/js/gameday/weight-uploads.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qbDir = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qbDir, file)).href);

const M = {};
test.before(async () => {
  const files = { U: "js/gameday/weight-uploads.js", art: "js/gameday/turf-art.js", skinned: "js/gameday/skinned.js", hold: "js/gameday/helmet-hold.js",
    motion: "js/gameday/motion.js", T: "js/gameday/vendor/three.module.min.js", E: "js/sim/engine.js", K: "js/sim/knobs.js", teams: "js/render/teams.js" };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const b = fs.readFileSync(path.join(qbDir, "js/gameday/assets/player.bin"));
  M.model = M.skinned.parseModel(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
});

// What the graphics card would hold of an attribute, and how often it was sent.
function card() {
  const held = new Map();
  return {
    sent: 0,
    take(a) {
      const d = a.isInterleavedBufferAttribute ? a.data : a;
      let h = held.get(d);
      if (!h) held.set(d, (h = { v: d.version, a: d.array.slice() }));
      else if (h.v !== d.version) {
        this.sent++;
        h.v = d.version;
        const r = d.updateRanges[0] || { start: 0, count: d.array.length };
        h.a.set(d.array.subarray(r.start, r.start + r.count), r.start);
      }
      d.clearUpdateRanges();
      return h.a;
    },
  };
}

test("a buffer is sent only when its values change", () => {
  const a = new M.T.BufferAttribute(new Float32Array(12), 3);
  const send = M.U.whenChanged(a);
  const gpu = card();
  gpu.take(a);
  assert.equal(send(12), false);
  a.array[7] = 0.5;
  assert.equal(send(6), false, "beyond what is drawn");
  assert.equal(send(9), true);
  a.array[1] = 0.25;
  assert.equal(send(3), true);
  assert.deepEqual(gpu.take(a), a.array, "a shorter frame keeps what the longer one asked for");
  assert.equal(gpu.sent, 1);
  assert.equal(send(9), false);
});

test("instanced meshes share one buffer and each keeps its own matrices", () => {
  const make = (n) => { const m = new M.T.InstancedMesh(new M.T.BufferGeometry(), new M.T.MeshBasicMaterial(), n); m.setColorAt(0, new M.T.Color(1, 1, 1)); return m; };
  const [a, twin, b] = [make(3), make(3), make(5)];
  const send = M.U.shareInstances([a, twin, b], [a, twin]);
  const data = a.instanceMatrix.data;
  assert.equal(data.array.length, 8 * 16);
  for (const m of [twin, b]) assert.equal(m.instanceMatrix.data, data);
  assert.deepEqual([a, twin, b].map((m) => m.instanceMatrix.count), [3, 3, 5]);
  const at = (x) => new M.T.Matrix4().makeTranslation(x, 2, 3);
  a.setMatrixAt(2, at(7));
  b.setMatrixAt(4, at(9));
  const read = (m, i) => Array.from(data.array.subarray(m.instanceMatrix.offset + i * 16, m.instanceMatrix.offset + i * 16 + 16));
  assert.deepEqual(read(twin, 2), at(7).toArray());
  assert.deepEqual(read(b, 4), at(9).toArray());
  assert.deepEqual(read(a, 0), new M.T.Matrix4().toArray());
  const v = data.version;
  b.instanceMatrix.needsUpdate = true;
  assert.equal(data.version, v + 1);
  b.dispose();

  send();
  const was = b.instanceColor.version;
  b.setColorAt(3, new M.T.Color(1, 1, 1));
  send();
  assert.equal(b.instanceColor.version, was);
  b.setColorAt(3, new M.T.Color(1, 0, 0));
  send();
  assert.equal(b.instanceColor.version, was + 1);
});

test("the skinning reads from the bone the mesh names", () => {
  const S = M.U.OFFSET_SKINNING;
  assert.match(S, /int\( i \) \+ int\( bindMatrixInverse\[ 0 \]\[ 3 \] \)/);
  assert.match(S, /m\[ 0 \]\[ 3 \] = 0\.0;/);
  assert.match(S, /#define bindMatrixInverse qbUnbind\(\)/);
  assert.equal(M.U.shareBones(new M.T.MeshBasicMaterial(), null), null);

  const mat = new M.T.MeshStandardMaterial();
  mat.onBeforeCompile = (sh) => { sh.mine = true; };
  mat.customProgramCacheKey = () => "mine";
  const sheet = new M.T.Skeleton([]);
  const shared = M.U.shareBones(mat, sheet);
  const sh = { vertexShader: M.T.ShaderLib.standard.vertexShader };
  mat.onBeforeCompile(sh);
  assert.ok(sh.mine && sh.vertexShader.includes(S));
  assert.match(mat.customProgramCacheKey(), /^mine\|/);

  const mesh = new M.T.SkinnedMesh(new M.T.BufferGeometry(), mat);
  const group = new M.T.Group();
  group.add(mesh);
  shared.bind(mesh, 130);
  group.updateMatrixWorld();
  assert.equal(mesh.skeleton, sheet);
  assert.equal(mesh.bindMatrixInverse.elements[3], 130);
  shared.read(mesh, 65);
  group.position.set(4, 5, 6);
  group.updateMatrixWorld();
  const want = new M.T.Matrix4().makeTranslation(-4, -5, -6).toArray();
  want[3] = 65;
  assert.deepEqual(mesh.bindMatrixInverse.toArray(), want);
});

test("the turf art goes up in one buffer with the same corners", () => {
  const [plain, packed] = [M.art.createTurfArt(), M.art.createTurfArt(undefined, M.U.packArt)];
  const g = packed.mesh.geometry;
  const gpu = card();
  const draw = (x, more = false) => {
    for (const art of [plain, packed]) {
      art.begin();
      art.disc(x, 20, 1, "#ff8800", 0.7);
      art.rect(1, 10, 40, 12, "#00ff00", 0.2, 0.4);
      if (more) art.disc(5, 5, 2, "#ffffff", 1);
      art.end();
    }
  };
  const check = () => {
    const was = plain.mesh.geometry;
    const idx = gpu.take(g.index), all = gpu.take(g.attributes.position);
    assert.equal(g.drawRange.count, was.drawRange.count);
    for (let i = 0; i < was.drawRange.count; i++) {
      const v = was.index.array[i];
      assert.equal(idx[i], v);
      for (const k of ["position", "color", "soft"]) {
        const a = was.attributes[k], p = g.attributes[k];
        for (let c = 0; c < a.itemSize; c++) assert.equal(all[v * p.data.stride + p.offset + c], a.array[v * a.itemSize + c]);
      }
    }
  };
  draw(10); check();
  gpu.sent = 0;
  draw(11); check();
  assert.equal(gpu.sent, 1, "moved art sends its corners alone");
  assert.equal(g.index.updateRanges.length, 0);
  draw(12, true); draw(13); check();
  draw(14, true); check();
});

test("players drawn with fewer uploads get the same bones, helmets and gear", () => {
  const mat = () => new M.T.MeshStandardMaterial();
  const make = (more) => M.skinned.createSkinned({ model: M.model, capacity: 6, shadows: true, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() }, numbers: { material: mat(), version: 0, cell: () => [0, 0, 1, 1] }, ...more });
  const [plain, fewer] = [make({}), make({ fewer: M.U.FEWER })];
  const s = M.E.createSnap({ seed: 7, knobs: M.K.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunTrips", concept: "verts", kill: "stick", coverage: "cover3", auto: true });
  M.E.command(s, { type: "snap" });
  const motion = M.motion.createMotion();
  const off = M.teams.uniform(M.teams.TEAMS.BUF, true), def = M.teams.uniform(M.teams.TEAMS.KC, false);
  const who = [s.offense[7], s.defense[0], s.qb, s.defense[8], s.offense[1], s.defense[5]];
  const view = { at: [0, 0, 1.8], f: [0, 1, 0], r: [1, 0, 0], u: [0, 0, 1], half: Math.tan(0.57), aspect: 16 / 9 };
  const lens = { windup: null, view(eye) { if (eye) view.at = eye; return view; } };
  const holds = [M.hold.createHelmetHold(), M.hold.createHelmetHold()];
  const gpu = card();
  const instanced = (x) => { const out = []; x.group.traverse((o) => o.isInstancedMesh && out.push(o)); return out; };
  const [A, B] = [instanced(plain), instanced(fewer)];
  assert.equal(A.length, B.length);
  const nb = plain.bones;
  let tucked = 0;

  const frame = (i, { own = 0, hide = false, order = who } = {}) => {
    for (let k = 0; k < 6; k++) M.E.step(s);
    const ctx = { state: s, eyes: s.qb.id, lead: 0, snap: i === 0 };
    const list = order.map((p) => ({ p, uni: s.offense.includes(p) ? off : def, near: true, pose: motion.pose(p, ctx, 1 / 60) }));
    for (const it of list.slice(0, own)) {
      const h = holds[list.indexOf(it)].begin(ctx, lens, it.pose.kind);
      Object.assign(it, { headless: true, hideBody: hide, hold: h && { ...h, lower: true } });
    }
    plain.update(list, 1);
    fewer.update(list, 1);
    fewer.group.updateMatrixWorld();
    const sheets = new Set();
    for (const it of list) {
      const a = plain.placeOf(it.p.id).near.mesh, b = fewer.placeOf(it.p.id).near.mesh;
      assert.equal(b.visible, a.visible);
      if (!a.visible) continue;
      const from = b.bindMatrixInverse.elements[3] * 16;
      assert.deepEqual(Array.from(b.skeleton.boneMatrices.subarray(from, from + nb * 16)), Array.from(a.skeleton.boneMatrices.subarray(0, nb * 16)));
      if (it.hold && from === 6 * nb * 16) tucked++;
      sheets.add(b.skeleton);
    }
    assert.equal(sheets.size, own > 1 ? 2 : 1);
    assert.deepEqual(Array.from(fewer.sheet.boneMatrices.subarray(0, 6 * nb * 16)), Array.from(plain.sheet.boneMatrices.subarray(0, 6 * nb * 16)));
    A.forEach((a, k) => {
      const b = B[k];
      assert.equal(b.count, a.count);
      if (!a.count) return;
      const all = gpu.take(b.instanceMatrix), o = b.instanceMatrix.offset;
      assert.deepEqual(Array.from(all.subarray(o, o + a.count * 16)), Array.from(a.instanceMatrix.array.subarray(0, a.count * 16)));
      if (a.instanceColor) assert.deepEqual(Array.from(gpu.take(b.instanceColor).subarray(0, a.count * 3)), Array.from(a.instanceColor.array.subarray(0, a.count * 3)));
    });
  };
  frame(0);
  gpu.sent = 0;
  frame(1);
  assert.equal(gpu.sent, 1, "every helmet and piece of gear in one upload");
  frame(2, { order: [...who].reverse() });
  frame(3, { order: who.slice(2) });
  frame(4);
  frame(5, { own: 1 });
  frame(6, { own: 1, hide: true });
  assert.equal(tucked, 2);
  frame(7, { own: 2 });
  frame(8);
});

test("ghosts are not warmed up in a game that never shows them", () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".js") ? [path.join(d, e.name)] : []));
  for (const f of walk(path.join(qbDir, "fp"))) assert.doesNotMatch(fs.readFileSync(f, "utf8"), /[{,]\s*vision\s*[:,}]|\.vision\s*=/, `${f} passes a vision cone: warm the ghosts up again`);
  assert.deepEqual(M.U.warmedUp("ghosts", "ball"), ["ball"]);
  const scene = fs.readFileSync(path.join(qbDir, "js/gameday/scene.js"), "utf8");
  assert.match(scene, /createFirstDraws\(slim \? slim\.fewer\.warmup\(ghosts\.group, ball\.group\) : \[ghosts\.group, ball\.group\]\)/);
  assert.match(scene, /fewer: slim && slim\.fewer,/);
  assert.match(scene, /createTurfArt\(undefined, slim && slim\.fewer\.art\)/);
});
