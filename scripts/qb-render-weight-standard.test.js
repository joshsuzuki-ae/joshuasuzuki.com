"use strict";

// The standard renderer's savings for First Person (qb/js/gameday/weight-*.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qbDir = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qbDir, file)).href);
const src = (file) => fs.readFileSync(path.join(qbDir, file), "utf8");

const M = {};
test.before(async () => {
  const files = { S: "js/gameday/weight-scene.js", B: "js/gameday/weight-buffers.js", F: "js/gameday/weight-field.js", W: "js/gameday/weight.js", scene: "js/gameday/scene.js",
    paint: "js/gameday/field-paint.js", art: "js/gameday/turf-art.js", skinned: "js/gameday/skinned.js", bodies: "js/gameday/bodies.js", ball: "js/gameday/ball.js",
    motion: "js/gameday/motion.js", stadium: "js/gameday/stadium.js", T: "js/gameday/vendor/three.module.min.js", E: "js/sim/engine.js", K: "js/sim/knobs.js", teams: "js/render/teams.js", field: "js/sim/field.js" };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
});

// Just enough WebGL to keep what is put in buffers.
function fakeGL() {
  let bound = null;
  const gl = {
    live: new Set(),
    createBuffer() { const b = { bytes: null }; gl.live.add(b); return b; },
    bindBuffer(target, b) { assert.equal(target, 36662); bound = b; },
    bufferData(target, data, usage) {
      assert.equal(arguments.length, 3);
      assert.ok(usage);
      bound.bytes = typeof data === "number" ? new Uint8Array(data) : new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    },
    bufferSubData(target, at, data) { bound.bytes.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), at); },
    deleteBuffer(b) { gl.live.delete(b); },
  };
  return gl;
}
const readBack = (a) => {
  const Type = { 5126: Float32Array, 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array }[a.type];
  return new Type(a.buffer.bytes.buffer);
};

function fakeCanvas(log = []) {
  const c = { width: 0, height: 0, log };
  const own = {
    canvas: c,
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    measureText: (t) => ({ width: String(t || "").length * 8 }),
  };
  const ctx = new Proxy(own, {
    get: (t, k) => (k in t ? t[k] : (...args) => { log.push([k, ...args]); }),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  c.getContext = () => ctx;
  return c;
}
function withDocument(fn) {
  const was = globalThis.document;
  globalThis.document = { createElement: () => fakeCanvas() };
  try { return fn(); } finally { globalThis.document = was; }
}
const fakeRenderer = (gl = fakeGL()) => ({
  getContext: () => gl,
  capabilities: { maxTextureSize: 8192, getMaxAnisotropy: () => 4 },
  initTexture() {},
  setRenderTargetTextures(t, color, depth) { t.given = [color, depth]; },
  properties: { get: () => ({ __webglTexture: "depth" }) },
});

test("the turf art's index goes up whole", () => {
  const art = M.art.createTurfArt();
  art.begin();
  art.disc(10, 10, 1, "#ffffff", 1);
  art.end();
  const g = art.mesh.geometry;
  assert.ok(g.index.version > 0);
  assert.equal(g.index.updateRanges.length, 0);
  assert.equal(g.attributes.position.updateRanges.length, 1);
});

test("the lighter ladder draws 1.5x on a 2x screen and never more than the full one", () => {
  const { rungFor, RUNGS } = M.scene;
  const top = M.S.leanRung(rungFor(0), 0, 2);
  assert.deepEqual([top.scale, top.near, top.shadow, top.second, top.gear], [0.75, 4, 1024, false, false]);
  for (const small of [false, true])
    for (const dpr of [0.58, 1, 1.25, 1.5, 1.75, 2]) {
      let up = null;
      for (let i = 0; i < RUNGS.length; i++) {
        const full = rungFor(i, small), r = M.S.leanRung(full, i, dpr);
        assert.ok(r.scale <= full.scale && r.shadow <= full.shadow && r.near <= full.near && r.second <= full.second && r.gear <= full.gear);
        assert.equal(r.shadow > 0, full.shadow > 0, "shadows stay on where they were");
        assert.equal(r.players, full.players);
        assert.equal(r.sidelines, full.sidelines);
        if (dpr <= 1) assert.equal(r.scale, full.scale, "a 1x screen keeps its pixels");
        if (up) assert.ok(r.scale < up.scale && r.near <= up.near && r.shadow <= up.shadow, `rung ${i} at ${dpr}x`);
        up = r;
      }
    }
});

test("the scene's savings follow the switch and let go of it", () => {
  const w = M.W.createWeight(false), gl = fakeGL();
  const slim = M.S.createSlim(w, fakeRenderer(gl));
  const r = M.scene.rungFor(0);
  assert.equal(slim.rung(r, 0, 2), r);
  assert.equal(slim.fieldTag(), "");
  let heard = 0;
  slim.on(() => heard++);
  w.set(true);
  assert.equal(slim.rung(r, -1, 2).scale, 0.75);
  assert.notEqual(slim.fieldTag(), "");
  slim.held.runs("a", Float32Array, 3, 4, 2);
  slim.dispose();
  w.set(false);
  assert.equal(heard, 1);
  assert.equal(gl.live.size, 0);
});

test("only a game that passes a weight gets them", () => {
  assert.match(src("js/gameday/scene.js"), /weight = null \}\) \{/);
  assert.match(src("js/gameday/scene.js"), /const slim = weight \? createSlim\(weight, renderer\) : null;/);
  assert.match(src("js/gameday/world.js"), /weight: opts\.weight \|\| null/);
  assert.doesNotMatch(src("js/gameday/index.js"), /weight:/);
});

test("a shadow map is 16-bit depth alone and follows the rungs", () => {
  const slim = M.S.createSlim(M.W.createWeight(true), fakeRenderer());
  const light = new M.T.DirectionalLight();
  Object.assign(light.shadow.camera, { left: -34, right: 34 });
  const set = (n) => { M.scene.drawShadow(light, n); slim.shadow(light, n); };
  set(2048);
  const map = light.shadow.map;
  assert.equal(map.depthTexture.type, M.T.UnsignedShortType);
  assert.equal(map.depthTexture.compareFunction, M.T.LessEqualCompare);
  assert.deepEqual(map.given, [null, "depth"]);
  assert.ok(Math.abs(light.shadow.camera.projectionMatrix.elements[0] - 1 / 34) < 1e-6);
  set(2048);
  assert.equal(light.shadow.map, map);
  set(1024);
  assert.equal(light.shadow.map.width, 1024);
  set(0);
  assert.equal(light.shadow.map, null);
});

test("players kept on the graphics card alone get the same corners as before", () => {
  const b = fs.readFileSync(path.join(qbDir, "js/gameday/assets/player.bin"));
  const model = M.skinned.parseModel(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const mat = () => new M.T.MeshBasicMaterial();
  const gl = fakeGL(), store = M.B.createHeld(gl);
  const make = (more) => M.skinned.createSkinned({ model, capacity: 4, shadows: true, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() }, numbers: { material: mat(), version: 0, cell: (s, n) => [n / 100, 0.25, 0.1, 0.2] }, ...more });
  const [plain, kept] = [make({}), make({ store })];
  const s = M.E.createSnap({ seed: 7, knobs: M.K.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunTrips", concept: "verts", kill: "stick", coverage: "cover3", auto: true });
  const motion = M.motion.createMotion();
  const off = M.teams.uniform(M.teams.TEAMS.BUF, true), def = M.teams.uniform(M.teams.TEAMS.KC, false);
  const list = [s.offense[1], s.offense[7], s.defense[0], s.defense[8]].map((p, i) => ({ p, uni: i < 2 ? off : def, near: i < 2, pose: motion.pose(p, { state: s, snap: true }, 0) }));
  const same = (a, k, what, run = null) => {
    assert.ok(k.isGLBufferAttribute, what);
    assert.equal(k.count, a.count);
    const got = readBack(k);
    assert.equal(got.length, a.array.length, what);
    const packed = a.array instanceof Float32Array && got instanceof Uint16Array;
    const per = run === null ? got.length : got.length / 4, from = (run || 0) * per;
    for (let i = from; i < from + per; i++) {
      const v = packed ? got[i] / 65535 : got[i];
      if (Math.abs(v - a.array[i]) > (packed ? 1e-5 : 0)) assert.fail(`${what}[${i}] is ${v}, was ${a.array[i]}`);
    }
  };
  const compare = () => {
    for (const name of ["far bodies", "body shadows"]) {
      const [a, k] = [plain, kept].map((x) => x.group.getObjectByName(name).geometry.attributes);
      assert.deepEqual(Object.keys(k), Object.keys(a));
      for (const n in a) for (const it of list) same(a[n], k[n], `${name} ${n}`, plain.placeOf(it.p.id).n);
    }
    const plates = [plain, kept].map((x) => x.group.getObjectByName("numbers").geometry.attributes);
    for (const n in plates[0]) assert.deepEqual(plates[1][n].array, plates[0][n].array);
    for (const it of list) {
      const [a, k] = [plain, kept].map((x) => x.placeOf(it.p.id).near);
      assert.equal(!!k, !!a);
      if (a) for (const n in a.mesh.geometry.attributes) same(a.mesh.geometry.attributes[n], k.mesh.geometry.attributes[n], `whole ${n}`);
    }
  };
  for (const x of [plain, kept]) { x.prepare(list, Infinity); x.update(list, 1); }
  compare();
  // Dressed again, and built again often enough that old builds go.
  for (let i = 0; i < 14; i++) {
    const it = list[i % 4];
    it.build = { w: 1 + i * 0.01, d: 1, limb: 1, h: 1 };
    it.near = true;
    for (const x of [plain, kept]) x.update(list, 1);
  }
  compare();
  let bytes = 0;
  for (const buf of gl.live) bytes += buf.bytes.length;
  assert.equal(store.bytes, bytes);
  assert.ok(gl.live.size < 10 + 4 + 16 + 2 * 13, "evicted builds give their buffers back");
  for (const it of list) for (const a of Object.values(kept.placeOf(it.p.id).near.mesh.geometry.attributes)) assert.ok(gl.live.has(a.buffer));
});

test("geometry that never changes lets go of its arrays once uploaded", () => {
  const g = M.B.freeGeometry(new M.T.BoxGeometry(2, 2, 2));
  assert.ok(g.boundingSphere.radius > 1);
  const n = g.attributes.position.count;
  g.attributes.position.onUploadCallback();
  assert.equal(g.attributes.position.array.length, 0);
  assert.equal(g.attributes.position.count, n);
});

test("the bodies drawn in code give back their geometry and leave shared materials", () => {
  const mat = () => new M.T.MeshBasicMaterial();
  const shared = mat();
  let gone = 0;
  shared.addEventListener("dispose", () => gone++);
  const bodies = M.bodies.createBodies({ capacity: 2, numbers: false, shadows: false, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: shared, skin: mat(), shoe: mat() } });
  let freed = 0;
  bodies.group.traverse((o) => o.geometry && o.geometry.addEventListener("dispose", () => freed++));
  M.B.dropGeometry(bodies.group);
  assert.ok(freed > 3);
  assert.equal(gone, 0);
  assert.equal(bodies.group.children.length, 0);
});

test("the football keeps one channel of roughness and no pixels after upload", () => {
  const skin = (ball) => ball.group.getObjectByName("football").material;
  const make = (o) => new M.T.MeshStandardMaterial(o);
  const plain = skin(M.ball.createBall(make));
  const was = plain.roughnessMap.image.data.slice();
  const mat = skin(M.ball.createBall(M.S.ballMaterial(make)));
  const r = mat.roughnessMap;
  assert.equal(r.format, M.T.RedFormat);
  for (let i = 0; i < r.image.data.length; i += 97) assert.equal(r.image.data[i], was[i * 4 + 1]);
  const lib = M.T.ShaderLib.standard;
  const shader = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
  mat.onBeforeCompile(shader);
  assert.match(shader.fragmentShader, /texelRoughness\.r/);
  assert.match(mat.customProgramCacheKey(), /football-spiral/);
  for (const t of [mat.map, mat.normalMap, r]) {
    t.onUpdate(t);
    assert.equal(t.image.data, null);
    assert.ok(t.image.width > 0);
  }
  // The next ball has pixels of its own.
  assert.ok(skin(M.ball.createBall(make)).map.image.data.length > 0);
});

test("the cropped field lands where the full one does", () => {
  const { TEX } = M.paint, { CROP } = M.F;
  const L = M.F.cropLayout(4096);
  assert.ok(L.w * L.h < 0.4 * 2304 * 4096);
  assert.ok(CROP.x0 < -2 && CROP.x1 > M.field.FIELD_WIDTH + 2 && CROP.y0 < -12 && CROP.y1 > 112);
  const opts = { palette: M.paint.PALETTES.day, home: { primary: "#aa0000", secondary: "#ffffff", label: "KC" } };
  withDocument(() => {
    const c = fakeCanvas();
    M.paint.paintField(M.F.windowOn(c, L), opts);
    const [, a, , , d, e, f] = c.log.find((x) => x[0] === "setTransform" && x[4] < 0);
    assert.ok(Math.abs(a * CROP.x0 + e) < 1e-6 && Math.abs(a * CROP.x1 + e - L.w) < 1e-6);
    assert.ok(Math.abs(d * CROP.y1 + f) < 1e-6 && Math.abs(d * CROP.y0 + f - L.h) < 1e-6);
    // Outside the crop only the team areas' dashes are painted, where the shader draws them.
    const out = c.log.filter((x) => x[0] === "fillRect" && x[4] === 0.9 && x[3] === 0.2);
    assert.equal(out.length, 68);
    assert.deepEqual([...new Set(out.map((x) => +(x[1] + 0.1).toFixed(3)))], [-6.1, +(M.field.FIELD_WIDTH + 6.1).toFixed(3)]);
    assert.equal(Math.min(...out.map((x) => x[2])), 25);
    assert.equal(Math.max(...out.map((x) => x[2])), 74.5);
    const coarse = fakeCanvas();
    M.paint.paintField(M.F.windowOn(coarse, { fullW: (TEX.x1 - TEX.x0) * 6, fullH: 912 }, { dashes: false }), opts);
    assert.ok(!coarse.log.some((x) => x[0] === "fillRect" && x[3] === 0.2 && x[4] === 0.9));
  });
});

test("the clumps in the grass keep their size and place", () => {
  const opts = { palette: M.paint.PALETTES.day, home: { primary: "#aa0000", secondary: "#ffffff", label: "KC" } };
  const L = M.F.cropLayout(4096);
  const painted = (o, more = {}) => {
    const c = fakeCanvas();
    const ctx = c.getContext("2d");
    const seen = { tiles: [], scales: [] };
    ctx.createPattern = (tile) => { seen.tiles.push(tile); return { setTransform: (m) => seen.scales.push(m) }; };
    M.paint.paintField(M.F.windowOn(c, L, o), { ...opts, ...more });
    seen.whole = c.log.filter((x) => x[0] === "fillRect" && x[3] === L.fullW).length;
    return seen;
  };
  withDocument(() => {
    const kept = painted({ grain: [2304, 4096] });
    assert.equal(kept.whole, 2);
    assert.ok(Math.abs(kept.scales[0].a * 2304 - L.fullW) < 1e-6 && Math.abs(kept.scales[0].d * 4096 - L.fullH) < 1e-6);
    assert.equal(painted({ grain: null }).whole, 1);
    assert.equal(painted({ grain: null }, { snow: 0.6 }).whole, 1);
    // The shader's clumps are the painter's.
    const tile = kept.tiles[0];
    const img = tile.log.find((x) => x[0] === "putImageData")[1].data;
    const data = M.F.clumpData();
    const k = 1.5 * M.F.clumpStrength(opts.palette, 0);
    for (let i = 0; i < 65536; i += 97) {
      const dark = img[i * 4] < 128;
      assert.ok(Math.abs(data[i * 2 + (dark ? 0 : 1)] * k - img[i * 4 + 3]) <= 1);
      assert.equal(data[i * 2 + (dark ? 1 : 0)], 0);
    }
  });
  assert.ok(M.F.clumpStrength(opts.palette, 0.6) < M.F.clumpStrength(opts.palette, 0));
  assert.equal(M.F.clumpStrength({ noise: 0 }, 0), 0);
});

test("switching the field between cropped and full repaints it at the right size", () => {
  withDocument(() => {
    const canvas = fakeCanvas();
    const tex = new M.T.CanvasTexture(canvas), mat = new M.T.MeshStandardMaterial({ map: tex });
    mat.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nfloat turfBar( float d, float h, float p ) { return 0.0; }"); };
    mat.customProgramCacheKey = () => "qbvis-detail";
    const field = M.F.createFieldPaint({ tex, canvas, mat, size: [2304, 4096] });
    const opts = { palette: M.paint.PALETTES.day, home: { primary: "#aa0000", secondary: "#ffffff", label: "KC" } };
    const compile = () => { const lib = M.T.ShaderLib.standard, s = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader }; mat.onBeforeCompile(s); return s; };
    const full = field.bytes;
    let disposed = 0;
    tex.addEventListener("dispose", () => disposed++);
    field.paint(opts, true);
    assert.equal(disposed, 1);
    assert.ok(canvas.height < 3000 && field.bytes < full / 2);
    const s = compile();
    assert.ok(s.uniforms.uAround && /textureGrad/.test(s.fragmentShader) && /fieldDashes\( float/.test(s.fragmentShader));
    assert.equal(mat.customProgramCacheKey(), "qbvis-detail|crop");
    [canvas.width, canvas.height] = [2304, 4096];
    field.paint(opts, false);
    assert.equal(disposed, 2);
    assert.equal(canvas.height, 4096);
    const back = compile();
    assert.doesNotMatch(back.fragmentShader, /uAround/);
    // Going back to the cropped program, three.js reuses these uniforms.
    for (const k of ["uAround", "uDash", "uClumps", "uClump"]) assert.equal(back.uniforms[k], s.uniforms[k]);
    assert.equal(mat.customProgramCacheKey(), "qbvis-detail");
  });
});

test("the stadium's paintings are emptied after upload and sized again to repaint", () => {
  withDocument(() => {
    const slim = M.S.createSlim(M.W.createWeight(true), fakeRenderer());
    const scene = new M.T.Scene();
    const stadium = M.stadium.createStadium({ scene, renderer: fakeRenderer(), cheerCrowd: false, slim: slim.stadium });
    const seen = {};
    const bowl = scene.children.find((o) => o.isMesh && o.geometry.attributes.look);
    const shader = { uniforms: bowl.material.uniforms || {}, vertexShader: M.T.ShaderLib.standard.vertexShader, fragmentShader: M.T.ShaderLib.standard.fragmentShader };
    bowl.material.onBeforeCompile(shader, fakeRenderer());
    Object.assign(seen, shader.uniforms);
    const theme = (team) => M.teams.resolveTheme({ team, seedKey: "bowl", kickoff: "day" });
    stadium.setTheme(theme("KC"), { key: "" });
    const crowd = seen.u_crowd.value;
    crowd.onUpdate(crowd);
    assert.equal(crowd.image.width, 0);
    assert.ok(!seen.u_board.value.onUpdate, "the videoboard keeps its canvas");
    stadium.setTheme(theme("BUF"), { key: "" });
    assert.deepEqual([crowd.image.width, crowd.image.height], [1024, 512]);
  });
});
