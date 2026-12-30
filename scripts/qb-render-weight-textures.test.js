// Block-compressed textures in the new renderer (qb/gfx/textures/): which
// format a GPU gets, that a texture keeps what it was wherever
// compression cannot be had, and that memory.js still frees it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { THREE } from "../qb/gfx/render/shared.js";
import { isFreed, uploadAll, freeLate } from "../qb/gfx/perf/memory.js";
import { hooks } from "../qb/gfx/perf/memory-hooks.js";
import { warmBuild } from "../qb/gfx/perf/stalls.js";
import { createWeight, FULL } from "../qb/js/gameday/weight.js";
import { KINDS, packable, markOf } from "../qb/gfx/textures/marks.js";
import { MODES, modeOf, runCodes, tritsOf, quintsOf, colorLevels, weightLevels, blockMode } from "../qb/gfx/textures/astc.js";
import { encoderFor, TABLE_W } from "../qb/gfx/textures/glsl.js";
import { levelsOf } from "../qb/gfx/textures/gpu.js";
import { loadCrowdAssets } from "../qb/gfx/render/crowd.js";
import { readOnce, AS_IMAGE } from "../qb/gfx/textures/once.js";
import { FORMATS, asked, choose, sample, halved, dbOf, sourceOf, adopt, createPacker } from "../qb/gfx/textures/index.js";

const src = (f) => fs.readFileSync(new URL(`../qb/${f}`, import.meta.url), "utf8");
const quiet = (t) => t.mock.method(console, "warn", () => {});

// ---------------------------------------------------------------- stand-ins

function fakeRenderer(kinds = ["bc7", "bc5"], { failUpload = false } = {}) {
  const props = new Map(), r = { lost: false, err: 0, up: [], target: null };
  const gl = { NO_ERROR: 0, isContextLost: () => r.lost, getError: () => { const e = r.err; r.err = 0; return e; } };
  const exts = kinds.map((k) => FORMATS[k].ext);
  return Object.assign(r, {
    getContext: () => gl,
    extensions: { get: (e) => (exts.includes(e) ? {} : null) },
    properties: { has: (t) => props.has(t), get: (t) => props.get(t) || {} },
    capabilities: { maxTextureSize: 8192 },
    initTexture(t) {
      if (props.has(t)) return;
      if (t.isCompressedTexture) {
        assert.ok(!t.isDataTexture && !t.generateMipmaps && !t.flipY);
        assert.ok(t.mipmaps.every((m) => m.data), "blocks are there to upload");
        if (failUpload) r.err = 1282;
      }
      props.set(t, { __webglTexture: {} });
      t.addEventListener("dispose", () => props.delete(t));
      r.up.push(t);
    },
  });
}

// An encoder that keeps the texels themselves, or spoils them.
function fakeEncoder({ spoil = [], fail = null, hang = false } = {}) {
  const made = { calls: [], disposed: 0, made: 0 };
  const make = () => {
    made.made++;
    return {
      warm() {},
      dispose() { made.disposed++; },
      async encode(s, o) {
        made.calls.push({ ...o, width: s.width, flipY: s.flipY });
        if (s.width > 32 && fail) throw new Error(fail);
        if (s.width > 32 && hang) await new Promise(() => {});
        const L = o.mips === false ? levelsOf(s.width, s.height).slice(0, 1) : levelsOf(s.width, s.height);
        let px = s.data;
        return L.map((l, i) => {
          if (i && s.width === 32) px = halved(px, l.width * 2);
          return { data: new Uint8Array(l.across * l.down * 16), width: l.width, height: l.height, px, kind: o.kind };
        });
      },
      async decode(f, l) { return spoil.includes(l.kind) ? new Uint8Array(l.px.length) : l.px; },
    };
  };
  return { made, make };
}

const free = (t, kind) => { t.userData.freeAfterUpload = true; t.generateMipmaps = true; t.needsUpdate = true; return packable(t, kind); };
const data = (n = 64, kind = "playerData") => free(new THREE.DataTexture(new Uint8Array(n * n * 4), n, n), kind);
const image = (kind = "players") => free(new THREE.Texture({ width: 128, height: 64 }), kind);

// ---------------------------------------------------------------- choosing

test("compression is on where asked and the address can overrule it", () => {
  assert.equal(asked(false, ""), null);
  assert.equal(asked(true, "?debug"), "");
  assert.equal(asked(true, "?textures=off"), null);
  assert.equal(asked(false, "?textures=on"), "");
  assert.equal(asked(true, "?textures=astc"), "astc");
  assert.equal(asked(false, "?textures=bc7"), "bc7");
});

test("each GPU gets the best format it offers", () => {
  const of = (kinds, o) => choose((e) => kinds.some((k) => FORMATS[k].ext === e), o);
  const all = ["bc7", "astc", "bc5", "eac"];
  assert.deepEqual(of(all, { gpu: "ANGLE (Apple, ANGLE Metal Renderer: Apple M2)" }), { 2: ["bc5", "eac"], 3: ["astc", "bc7"], 4: ["astc", "bc7"] });
  assert.deepEqual(of(all, { gpu: "ANGLE (NVIDIA)" })[3], ["bc7", "astc"]);
  assert.deepEqual(of(["astc", "eac"], { gpu: "Apple Paravirtual device" }), { 2: ["eac"], 3: ["astc"], 4: ["astc"] });
  assert.deepEqual(of(["bc7", "bc5"], { gpu: "Apple GPU" })[4], ["bc7"]);
  assert.deepEqual(of(all, { first: "astc" })[2], ["eac", "bc5"]);
  assert.deepEqual(choose((e) => /s3tc/.test(e)), { 2: [], 3: [], 4: [] });
  for (const F of Object.values(FORMATS)) assert.equal(F.three, F.gl);
});

// ---------------------------------------------------------------- tables

test("every run of trits and quints has a code", () => {
  const { trits, quints } = runCodes();
  trits.forEach((c, k) => assert.equal(tritsOf(c).reduceRight((a, v) => a * 3 + v, 0), k));
  quints.forEach((c, k) => assert.equal(quintsOf(c).reduceRight((a, v) => a * 5 + v, 0), k));
});

test("ASTC levels span their range and every mode fits a block", () => {
  assert.equal(blockMode(16, false), 0x242);
  assert.equal(blockMode(8, false), 0x53);
  for (const ch of [3, 4]) for (const m of MODES[ch]) {
    const M = modeOf(m, ch);
    assert.ok(M.wbits >= 24 && M.wbits <= 96, `${m}: ${M.wbits} weight bits`);
    assert.ok(M.cbits <= M.room, `${m}: ${M.cbits} of ${M.room} bits`);
    for (const [L, top] of [[colorLevels(M.c), 255], [weightLevels(M.w), 64]]) {
      assert.equal(new Set(L.values).size, L.values.length);
      assert.equal(Math.min(...L.values), 0);
      assert.equal(Math.max(...L.values), top);
    }
  }
});

test("each format has an encoder", () => {
  for (const [k, F] of Object.entries(FORMATS)) for (const ch of F.ch) {
    const { src: s, table } = encoderFor(k, ch);
    assert.match(s, /^#version 300 es/);
    assert.doesNotMatch(s, /undefined|NaN|\$\{/);
    if (table) assert.equal(table.data.length, table.height * TABLE_W);
  }
  assert.throws(() => encoderFor("bc1", 3));
});

test("levels run down to one texel", () => {
  const L = levelsOf(4096, 3648);
  assert.equal(L.length, 13);
  assert.deepEqual(L.at(-1), { width: 1, height: 1, across: 1, down: 1 });
  assert.ok(Math.max(...dbOf(sample(), sample(), 4)) > 90);
});

// ---------------------------------------------------------------- converting

test("only whole, plain textures are taken", () => {
  assert.deepEqual(sourceOf(image()), { width: 128, height: 64, depth: 1, image: { width: 128, height: 64 }, flipY: true });
  assert.equal(sourceOf(data(32)), null);
  assert.equal(sourceOf(new THREE.DataTexture(new Float32Array(64 * 64 * 4), 64, 64, THREE.RGBAFormat, THREE.FloatType)), null);
  assert.equal(sourceOf(new THREE.DataTexture(new Uint8Array(64 * 64), 64, 64, THREE.RedFormat)), null);
  assert.equal(sourceOf(new THREE.Texture({ width: 130, height: 64 })), null);
});

test("a converted texture can be turned back", () => {
  const t = data(), was = t.image, undo = adopt(t, "bc7", [{ data: new Uint8Array(16), width: 64, height: 64 }], sourceOf(t));
  assert.ok(t.isCompressedTexture && !t.isDataTexture);
  undo();
  assert.ok(t.isDataTexture && !t.isCompressedTexture && t.generateMipmaps);
  assert.equal(t.image, was);
  assert.equal(t.format, THREE.RGBAFormat);
});

test("textures go up compressed and give up their copies", async () => {
  const r = fakeRenderer(), { made, make } = fakeEncoder(), P = createPacker(r, { make });
  const a = image(), b = data();
  a.colorSpace = THREE.SRGBColorSpace;
  const arr = free(new THREE.DataArrayTexture(new Uint8Array(64 * 64 * 4 * 3), 64, 64, 3), "surfaces");
  const pair = free(new THREE.DataTexture(new Uint8Array(64 * 64 * 2), 64, 64, THREE.RGFormat), "cloth");
  const plain = data(64, "nothing");
  await P.pack([a, b, arr, pair, plain]);
  assert.deepEqual(P.report.formats.sort(), ["bc5", "bc7"]);
  assert.equal(P.report.packed.length, 4);
  assert.ok(P.report.savedMB > 0);
  for (const t of [a, b, arr, pair]) {
    assert.ok(t.isCompressedTexture && isFreed(t));
    assert.ok(t.mipmaps.every((m) => m.data === null));
  }
  assert.equal(a.colorSpace, THREE.SRGBColorSpace);
  assert.ok(made.calls.some((c) => c.srgb && c.flipY));
  assert.ok(arr.isDataArrayTexture && arr.isCompressedArrayTexture);
  assert.equal(arr.image.depth, 3);
  assert.equal(pair.format, THREE.RED_GREEN_RGTC2_Format);
  assert.ok(!plain.isCompressedTexture && !isFreed(plain));
  // memory.js takes them as they are.
  await uploadAll(r, [a, b, arr, pair, plain], async () => {});
  assert.equal(freeLate(r, [{ map: a }]), 0);
  assert.equal(r.up.length, 5);
  P.rest();
  await new Promise((res) => setImmediate(res));
  assert.equal(made.disposed, 1);
});

test("two worlds asking for one texture compress it once", async () => {
  const one = fakeEncoder(), two = fakeEncoder(), t = data();
  await Promise.all([createPacker(fakeRenderer(), one).pack([t]), createPacker(fakeRenderer(), two).pack([t])]);
  assert.equal(one.made.calls.length + two.made.calls.length, 2);
});

// An encoder that can keep blocks on the GPU.
function holdingEncoder(r, { refuse = false, failFill = false } = {}) {
  const e = fakeEncoder(), made = e.made;
  Object.assign(made, { held: 0, freed: 0, fills: [] });
  const up = r.initTexture;
  r.initTexture = (t) => {
    if (t.source.dataReady === false) { const m = t.mipmaps; t.mipmaps = m.map((l) => ({ ...l, data: true })); up(t); t.mipmaps = m; made.room = (made.room || 0) + 1; } else up(t);
  };
  const make = () => {
    const E = e.make();
    return {
      ...E,
      async hold(s, o) {
        const L = await E.encode(s, o);
        made.held++;
        let gone = false;
        return {
          L, levels: L.map((l) => ({ width: l.width, height: l.height, bytes: l.data.length })),
          fill(tex, format, layer) { assert.ok(tex && !gone); made.fills.push([format, layer]); if (failFill) r.err = 1282; },
          free() { if (!gone) { gone = true; made.freed++; } },
        };
      },
      decodeHeld: (f, H, i) => (refuse ? null : E.decode(f, H.L[i])),
    };
  };
  return { made, make };
}

test("blocks stay on the GPU where they can", async () => {
  const r = fakeRenderer(), { made, make } = holdingEncoder(r), P = createPacker(r, { make });
  const a = image(), arr = free(new THREE.DataArrayTexture(new Uint8Array(64 * 64 * 4 * 3), 64, 64, 3), "surfaces");
  a.colorSpace = THREE.SRGBColorSpace;
  await P.pack([a, arr]);
  assert.equal(made.room, 2);
  assert.deepEqual(made.fills.sort((x, y) => x[1] - y[1]), [[FORMATS.bc7.srgb, -1], [FORMATS.bc7.gl, 0], [FORMATS.bc7.gl, 1], [FORMATS.bc7.gl, 2]]);
  assert.equal(made.freed, made.held);
  for (const t of [a, arr]) assert.ok(t.isCompressedTexture && isFreed(t) && t.mipmaps.every((m) => m.data === null));
  const Q = createPacker(fakeRenderer(), fakeEncoder()), b = image();
  await Q.pack([b]);
  assert.equal(P.report.packed.find((x) => x.name === "players").after, Q.report.packed[0].after);
});

test("blocks come back through main memory where they cannot stay", async (tt) => {
  quiet(tt);
  const r = fakeRenderer(), { made, make } = holdingEncoder(r, { refuse: true }), t = data();
  await createPacker(r, { make }).pack([t]);
  assert.ok(t.isCompressedTexture && !made.room && !made.fills.length);
  assert.equal(made.freed, made.held);

  const q = fakeRenderer(), e = holdingEncoder(q, { failFill: true }), u = data(), P = createPacker(q, e);
  await P.pack([u]);
  assert.ok(!P.on && u.isDataTexture && u.image.data && u.source.dataReady && !isFreed(u));
  assert.equal(e.made.freed, e.made.held);
});

// ---------------------------------------------------------------- falling back

test("without a fitting format nothing is touched", async () => {
  const r = fakeRenderer([]), { made, make } = fakeEncoder(), P = createPacker(r, { make }), t = data();
  assert.equal(P.on, false);
  P.warm();
  await P.pack([t]);
  assert.equal(made.made, 0);
  assert.ok(t.isDataTexture && t.image.data);
});

test("a format that fails its check gives way to the next", async (tt) => {
  quiet(tt);
  const P = createPacker(fakeRenderer(["bc7", "astc"]), fakeEncoder({ spoil: ["bc7"] })), t = data();
  await P.pack([t]);
  assert.equal(t.format, THREE.RGBA_ASTC_4x4_Format);
  const Q = createPacker(fakeRenderer(["bc7"]), fakeEncoder({ spoil: ["bc7"] })), u = data();
  await Q.pack([u]);
  assert.ok(u.isDataTexture && !isFreed(u));
  assert.deepEqual(Q.report.kept, ["playerData"]);
});

test("a failure, a refused upload or a slow GPU leaves textures as they were", async (tt) => {
  quiet(tt);
  for (const [r, e, most] of [[fakeRenderer(), { fail: "no" }], [fakeRenderer(undefined, { failUpload: true }), {}], [fakeRenderer(), { hang: true }, 20]]) {
    const P = createPacker(r, { ...fakeEncoder(e), most }), t = data(), u = data();
    await P.pack([t, u]);
    assert.equal(P.on, false);
    assert.ok(P.report.error);
    for (const x of [t, u]) {
      assert.ok(x.isDataTexture && !x.isCompressedTexture && x.image.data && !isFreed(x));
      assert.equal(x.format, THREE.RGBAFormat);
    }
    await uploadAll(r, [t, u], async () => {});
    assert.ok(isFreed(t) && isFreed(u));
  }
});

test("disposing, losing the context or cancelling stops the work", async (tt) => {
  const warned = quiet(tt);
  let P = createPacker(fakeRenderer(), fakeEncoder({ hang: true }));
  const t = data(), going = P.pack([t]);
  await new Promise((res) => setTimeout(res, 5));
  P.dispose();
  await going;
  assert.ok(t.isDataTexture);

  const r = fakeRenderer(), e = fakeEncoder();
  P = createPacker(r, { make: () => { const E = e.make(), enc = E.encode; E.encode = async (s, o) => { const L = await enc(s, o); if (s.width > 32) r.lost = true; return L; }; return E; } });
  await P.pack([t]);
  assert.ok(t.isDataTexture && !isFreed(t));

  P = createPacker(fakeRenderer(), fakeEncoder());
  await P.pack([t], () => false);
  assert.ok(t.isDataTexture);
  assert.equal(warned.mock.callCount(), 0);
});

// ---------------------------------------------------------------- in a world

function fakeWorld(weight, held) {
  const shared = new Map(), store = {};
  for (const k of ["players", "assets", "crowd", "sideline"]) { store[k] = { k }; shared.set(store[k], { textures: new Set(held[k] || []) }); }
  return { weight, shared, renderer: {}, gpu: "", data: store, store: { get: async (k) => store[k] } };
}

test("First Person's worlds compress and QB1's do not", async () => {
  const r = fakeRenderer(), make = () => createPacker(r, fakeEncoder());
  assert.deepEqual(hooks(fakeWorld(FULL, {}), make), {});
  assert.deepEqual(hooks(fakeWorld(undefined, {}), make), {});
  const a = image(), signs = image("signs");
  const w = fakeWorld(createWeight(false), { players: [a] }), H = hooks(w, make);
  const group = new THREE.Group();
  group.add(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ map: signs })));
  const b = { stadium: { group } };
  const job = { data: w.data, alive: () => true };
  await H.loaded(b, job);
  await H.part("turf", b, job);
  await H.part("stadium", b, job);
  await H.compiled(b, job);
  H.ready();
  assert.ok(a.isCompressedTexture && signs.isCompressedTexture);
  assert.equal(b.textures.packed.length, 2);
  H.dispose();
});

test("a build waits for compression only before its textures go up", async () => {
  const order = [], r = fakeRenderer();
  const up = r.initTexture; r.initTexture = (t) => { order.push("up"); up(t); };
  const world = { renderer: r, shared: new Map(), stages: { at() {} }, compiler: { overlay() {}, all: async (m, rest, alive, begun) => { order.push("compile"); begun(); } } };
  const b = { light: {}, look: {}, assets: {} };
  const job = { alive: () => true, data: {}, dress: {}, kept: new Set([data()]), materials: () => [], packing: new Promise((res) => setTimeout(() => { order.push("packed"); res(); }, 10)) };
  await warmBuild(world, b, job, []);
  assert.deepEqual(order, ["compile", "packed", "up"]);
});

test("every kind has a loader that marks it", () => {
  const all = ["players/pack.js", "render/assets.js", "render/crowd.js", "sideline/load.js", "stadium/signs.js"].map((f) => src(`gfx/${f}`)).join("\n");
  for (const k of Object.keys(KINDS)) assert.match(all, new RegExp(`"${k}"`), k);
  assert.equal(markOf(packable({}, "tuft")), null);
});

// ---------------------------------------------------------------- images read once

test("an image read once is decoded as a bitmap and closed", async (t) => {
  const b = { closed: 0, close() { this.closed++; } };
  let opts;
  t.mock.method(globalThis, "fetch", async () => new Response("x"));
  globalThis.createImageBitmap = async (_, o) => { opts = o; return b; };
  t.after(() => { delete globalThis.createImageBitmap; });
  const never = () => assert.fail("no fallback needed");
  assert.equal(await readOnce("a.webp", (img) => (img === b && !b.closed ? "read" : ""), never), "read");
  assert.equal(b.closed, 1);
  assert.deepEqual(opts, { premultiplyAlpha: "premultiply", colorSpaceConversion: "default" });
  assert.equal(opts, AS_IMAGE);
  await assert.rejects(readOnce("a.webp", () => { throw new Error("bad"); }, never), /bad/);
  assert.equal(b.closed, 2);
});

test("where bitmaps cannot be had, images load the old way", async (t) => {
  const old = async () => "old", same = (x) => x;
  assert.equal(await readOnce("a.webp", same, old), "old");
  globalThis.createImageBitmap = async () => { throw new Error("cannot decode"); };
  t.after(() => { delete globalThis.createImageBitmap; });
  const f = t.mock.method(globalThis, "fetch", async () => new Response("x"));
  assert.equal(await readOnce("a.webp", same, old), "old");
  f.mock.mockImplementation(async () => new Response("", { status: 404 }));
  await assert.rejects(readOnce("a.webp", same, async () => { throw new Error("could not load"); }), /could not load/);
  f.mock.mockImplementation(async () => { throw new TypeError("offline"); });
  assert.equal(await readOnce("a.webp", same, old), "old");
});

test("the crowd reads masks and normals as bitmaps and still reports a missing atlas", async (t) => {
  const asked = [], made = [];
  t.mock.method(globalThis, "fetch", async (u) => new Response(fs.readFileSync(new URL(u))));
  const img = t.mock.method(THREE.ImageLoader.prototype, "loadAsync", async (u) => { asked.push(u.split("/").pop()); return { width: 8, height: 8 }; });
  globalThis.document = { createElement: () => ({ getContext: () => ({ drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }) }) };
  globalThis.createImageBitmap = async () => { const b = { width: 8, height: 8, closed: false, close() { this.closed = true; } }; made.push(b); return b; };
  t.after(() => { delete globalThis.document; delete globalThis.createImageBitmap; });
  const c = await loadCrowdAssets();
  assert.deepEqual(asked, ["atlas.webp"]);
  assert.deepEqual(made.map((b) => b.closed), [true, true]);
  assert.equal(c.masks.image.data.length, 128);
  img.mock.mockImplementation(async () => { throw new Error("404"); });
  await assert.rejects(loadCrowdAssets(), /could not load crowd atlas/);
});
