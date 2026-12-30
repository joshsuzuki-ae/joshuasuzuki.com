"use strict";

// What players, stadium, crowd and sideline cost in First Person
// (qb/gfx/weight/scene.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL, fileURLToPath } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const PACK = "gfx/players/assets/players.bin";

const M = {};
let THREE, theme, pack, data, core, play;

test.before(async () => {
  const files = {
    weight: "js/gameday/weight.js", scene: "gfx/weight/scene.js", buffers: "gfx/weight/scene/buffers.js", indices: "gfx/weight/scene/indices.js",
    players: "gfx/weight/scene/players.js", stadium: "gfx/weight/scene/stadium.js", sideline: "gfx/weight/scene/sideline.js",
    pack: "gfx/players/pack.js", squad: "gfx/players/squad.js", core: "gfx/anim/core.js", shared: "gfx/render/shared.js",
    build: "gfx/stadium/build.js", backdrop: "gfx/camera/venue-backdrop.js", side: "gfx/sideline/index.js", batch: "gfx/sideline/batch.js",
    lighting: "gfx/render/lighting.js", looks: "gfx/render/looks/index.js", follow: "gfx/render/follow.js",
    teams: "js/render/teams.js", cap: "js/gameday/captured.js", plays: "../scripts/gfx-preview/plays.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  ({ THREE } = M.shared);
  theme = M.teams.resolveTheme({ team: "KC", opponent: "GB", kickoff: "day", weather: "clear" });
  pack = await M.pack.unpack(bytes(PACK), { images: false });
  data = M.squad.modelsOf(pack);
  core = M.core.createCore({ clips: M.cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds: M.core.describeBuilds(data.models), locomotion: false });
  const P = M.plays.PLAYS[0];
  play = M.plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
});

const fakeLight = () => ({ look: {}, U: {}, shade: (m) => m, std: (p) => new THREE.MeshStandardMaterial(p) });
const lightPack = async () => { const p = await M.pack.unpack(bytes(PACK), { images: false }); return { p, store: M.players.lightenPack(p), data: M.squad.modelsOf(p) }; };
const squadOf = (d) => M.squad.createPackedSquad({ light: fakeLight(), theme, data: d });
const drawn = (g) => { const { start, count } = g.drawRange; return g.index.array.slice(start, start + count); };
const same = (a, b, what) => assert.ok(a.length === b.length && Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength)), what);
const frame = (more = {}) => core.update({ state: play.state, theme, now: 1.1, cut: true, ...more });
const count = (squad, lod) => [...squad.men.values()].filter((m) => m.root.visible && m.lod === lod).length;

test("only a world with a weight of its own is touched", () => {
  assert.deepEqual(M.scene.hooks({ weight: M.weight.FULL }), {});
  assert.deepEqual(M.scene.hooks({}), {});
  assert.ok(M.scene.hooks({ weight: M.weight.createWeight(false) }).ready);
});

test("arrays go once uploaded, or once opened", () => {
  const g = new THREE.BoxGeometry(), pos = g.attributes.position, nor = g.attributes.normal;
  M.buffers.freeStatic(g, { held: true, keep: new Set([g.index]) });
  assert.ok(g.boundingSphere && g.boundingSphere.radius > 0);
  pos.onUploadCallback();
  assert.ok(pos.array.length > 0, "held until opened");
  M.buffers.open(pos); M.buffers.open(nor); M.buffers.open(g.index);
  assert.equal(pos.array.length, 0);
  assert.ok(pos.array instanceof Float32Array);
  assert.ok(nor.array.length > 0, "kept until uploaded");
  nor.onUploadCallback();
  assert.equal(nor.array.length, 0);
  g.index.onUploadCallback();
  assert.ok(g.index.array.length > 0);
});

test("packed indices read back exactly", () => {
  const I = pack.index, src = M.indices.packIndices(pack.head, I);
  assert.ok(src.bytes < I.byteLength / 2, `${src.bytes} of ${I.byteLength}`);
  for (const [k, { r }] of Object.entries(pack.head.pieces)) for (let l = 0; l < r.length; l += 2) {
    const out = new Uint32Array(r[l + 1]);
    assert.equal(src.write(r[l], r[l + 1], out, 0), r[l + 1]);
    same(out, Uint32Array.from(I.subarray(r[l], r[l] + r[l + 1])), k);
  }
  const far = Uint32Array.from([0, 70000, 3, 0, 70000, 3]);
  const two = M.indices.packIndices({ pieces: { a: { r: [0, 3, 3, 3] } } }, far);
  assert.equal(two.id(0, 3), two.id(3, 3));
  const out = new Uint32Array(3); two.write(3, 3, out, 0);
  assert.deepEqual([...out], [0, 70000, 3]);
  assert.equal(M.indices.packIndices({ pieces: { a: { r: [0, 3, 0, 6] } } }, far), null);
});

test("the lighter squad draws the same indices", async () => {
  const L = await lightPack();
  assert.equal(L.p.index, null);
  for (const a of Object.values(L.p.attrs)) assert.equal(a.array.byteLength, a.array.buffer.byteLength, "no view pins the pack");
  const was = squadOf(data), now = squadOf(L.data);
  const both = (men) => {
    was.update(men); now.update(men);
    for (const man of men) {
      const a = was.men.get(man.id), b = now.men.get(man.id);
      assert.equal(b.lod, a.lod);
      same(drawn(b.main.geometry), drawn(a.main.geometry), `${man.id} at ${a.lod}`);
      same(drawn(b.cast.geometry), drawn(a.cast.geometry), `${man.id} shade`);
      if (a.lod >= 0) {
        const into = new Uint32Array(b.list.size(a.lod) + 2);
        same(b.list.read(a.lod, into, 2).subarray(2), drawn(a.main.geometry), `${man.id} read`);
      }
      if (a.visor && a.visor.visible) same(drawn(b.visor.geometry), drawn(a.visor.geometry), `${man.id} visor`);
    }
  };
  const d = frame();
  d.men.forEach((m, i) => (m.it.tall = 600 - i * 25));
  both(d.men);
  assert.equal(count(now, 0), M.squad.DETAIL[0].full);
  const held = (s) => [...new Set([...s.men.values()].map((m) => m.attr))].reduce((n, a) => n + a.count, 0);
  assert.ok(held(now) < held(was) / 2, `${held(now)} of ${held(was)} indices`);
  // Others come near and take over the same few lists.
  for (let k = 1; k < 4; k++) { d.men.forEach((m, i) => (m.it.tall = 600 - ((i + k * 6) % 22) * 25)); both(d.men); }
  assert.ok(L.store.lists.slots <= M.squad.DETAIL[0].full);
  both(d.men.slice(3));
  both(d.men);
  const e = frame({ eyes: play.state.qb.id });
  e.men.forEach((m, i) => (m.it.tall = 500 - i * 20));
  both(e.men);
  both(d.men);
  was.quality(2); now.quality(2);
  both(d.men);
  assert.ok(L.store.lists.slots <= M.squad.DETAIL[2].full);
  // Men replaced over and over.
  for (let k = 0; k < 3; k++) both(d.men.map((m) => ({ ...m, id: `${m.id}${k}`, it: { ...m.it, p: { ...m.it.p, id: `${m.id}${k}` } } })));
});

test("shared vertices outlive a build and go with the world", async () => {
  const L = await lightPack(), d = frame();
  d.men.forEach((m, i) => (m.it.tall = 600 - i * 25));
  const freed = [];
  const watch = (s) => s.group.traverse((o) => o.geometry && o.geometry.addEventListener("dispose", () => freed.push({ ...o.geometry.attributes, index: o.geometry.index })));
  let s = squadOf(L.data);
  s.update(d.men);
  for (const a of Object.values(L.p.attrs)) { a.onUploadCallback(); assert.equal(a.array.length, 0); }
  const me = s.men.get(d.men[0].id), idx = me.attr;
  watch(s);
  me.main.geometry.addEventListener("dispose", (e) => freed.push({ ...e.target.attributes }));
  L.store.close();
  M.follow.disposeTree(s.group, new Set());
  assert.ok(freed.some((f) => f.index === idx));
  assert.ok(freed.every((f) => !f.position), "vertices stay for the next build");
  freed.length = 0;
  s = squadOf(L.data);
  s.update(d.men);
  watch(s);
  L.store.close(true);
  assert.ok(freed.some((f) => f.position === L.p.attrs.position));
});

test("the lighter picture lowers detail and gives it back", async () => {
  const { DETAIL } = M.squad, before = DETAIL.map((q) => ({ ...q }));
  const T = M.scene.leanDetail();
  assert.deepEqual(T[0], { ...DETAIL[0], full: 2, fullPx: 200, mid: 5, midPx: 95 });
  T.forEach((q, i) => { assert.ok(q.full <= DETAIL[i].full && q.mid <= DETAIL[i].mid && q.fullPx >= DETAIL[i].fullPx && q.midPx >= DETAIL[i].midPx); assert.equal(q.fine, DETAIL[i].fine); });

  const weight = M.weight.createWeight(false), h = M.scene.hooks({ weight, anim: {} });
  const L = await lightPack(), job = { theme, data: { players: { anim: { data: L.data } } } };
  const got = {}, part = (k) => ({ group: new THREE.Group(), quality(l) { got[k] = l; } });
  const b = { theme, crowd: part("crowd"), sideline: part("sideline"), players: { squad: squadOf(L.data) } };
  const grade = (l) => { b.crowd.quality(l); b.sideline.quality(l); b.players.squad.quality(l); h.graded(b, l); };
  await h.loaded(b, job);
  for (const k of ["crowd", "sideline", "players"]) await h.part(k, b, job);
  await h.made(b, job); await h.ready(b, job);
  const s = b.players.squad, d = frame();
  d.men.forEach((m, i) => (m.it.tall = 600 - i * 25));
  grade(0); s.update(d.men);
  assert.deepEqual([got.crowd, got.sideline, count(s, 0), count(s, 1)], [0, 0, DETAIL[0].full, DETAIL[0].mid]);
  weight.set(true); grade(0); s.update(d.men);
  assert.deepEqual([got.crowd, got.sideline, count(s, 0), count(s, 1)], [2, 2, 2, 5]);
  assert.deepEqual(DETAIL, before, "the shared table is left alone");
  grade(2); s.update(d.men);
  assert.deepEqual([count(s, 0), count(s, 1)], [DETAIL[2].full, DETAIL[2].mid]);
  weight.set(false); grade(0); s.update(d.men);
  assert.deepEqual([got.crowd, got.sideline, count(s, 0), count(s, 1)], [0, 0, DETAIL[0].full, DETAIL[0].mid]);
  h.freeing(b);
  assert.equal(L.store.lists, null);
});

test("the stadium's source goes and is made again", () => {
  const G = M.stadium.sourceOf(theme), n = G.shell.idx.length, seats = G.seats.length, screens = G.screens.length;
  const mesh = (name, C) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(C.pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(C.nrm, C.nrm.length / C.count));
    g.setIndex(new THREE.BufferAttribute(C.idx, 1));
    const m = new THREE.Mesh(g); m.name = name; return m;
  };
  const group = new THREE.Group(), shell = mesh("shell", G.shell), board = mesh("scoreboard", G.live);
  group.add(shell, board);
  const st = { group, seats: G.seats, screens: G.screens, banks: G.banks, venue: G.venue.kind, bowl: { hw: 39, hl: 74, depth: 65, top: 50 } };
  const watched = M.stadium.watchStadium(st);
  for (const b of watched) b.onUploadCallback();
  assert.ok(shell.geometry.index.array.length > 0, "lighting may still read it");
  M.stadium.releaseStadium(st, G, watched);
  assert.equal(shell.geometry.index.array.length, 0);
  assert.equal(board.geometry.attributes.normal.array.length, 0);
  assert.ok(board.geometry.attributes.position.array.length > 0 && board.geometry.index.array.length > 0);
  assert.equal(st.seats.length, 0);
  assert.ok(M.backdrop.backdropOf(st).real, "replay cameras still know the stands");
  assert.equal(st.screens.length, screens);
  assert.equal(M.build.forgetStadium(G), false);
  const again = M.build.stadiumGeometry(theme);
  assert.equal(again.shell.idx.length, n);
  assert.equal(again.seats.length, seats);
});

test("the sideline draws the same after letting go of its models", async () => {
  const had = { fetch: globalThis.fetch, document: globalThis.document, load: THREE.TextureLoader.prototype.loadAsync };
  globalThis.fetch = async (u) => new Response(fs.readFileSync(fileURLToPath(u)));
  THREE.TextureLoader.prototype.loadAsync = async () => new THREE.Texture({ width: 64, height: 128 });
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }) }) };
  try {
    const renderer = { initTexture() {}, setRenderTargetTextures() {}, setRenderTarget() {}, getRenderTarget: () => null, clear() {}, render() {}, getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) } };
    const look = await M.looks.resolveLook("midday");
    const make = (loaded) => {
      const scene = new THREE.Scene(), light = M.lighting.createLighting(renderer, scene, { sky: new THREE.Texture() }, look);
      const s = M.side.createSideline({ light, theme, snap: { los: 40, togo: 10, down: 1, ballX: 26 }, loaded });
      scene.add(s.group); light.finish(scene);
      return s;
    };
    const views = [[[26, 30, 2], [26, 60, 1]], [[2, 40, 2], [-6, 50, 1]], [[26, 20, 18], [26, 50, 0]]].map(([at, to]) => {
      const c = new THREE.PerspectiveCamera(60, 16 / 9, 0.06, 1000); c.up.set(0, 0, 1); c.position.set(...at); c.lookAt(...to); c.updateMatrixWorld(true); return c;
    });
    const seen = (s) => {
      const out = [];
      views.forEach((c, i) => {
        s.update(10 + i * 5, c); s.update(11 + i * 5, c);
        s.group.traverse((o) => { if (o.geometry && o.geometry.index && o.geometry.drawRange.count !== Infinity) out.push(drawn(o.geometry)); });
      });
      return out;
    };
    const plain = await M.side.loadSideline(), light = await M.side.loadSideline();
    const a = make(plain), want = seen(a);
    const still = a.group.getObjectByName("sideline people (baked shade)");
    assert.ok(still);
    const shade = still.geometry.attributes.position.array.slice();
    assert.ok(want.some((w) => w.length > 0));

    M.sideline.trimPeople(light);
    for (let k = 0; k < 2; k++) {
      await M.sideline.restoreProps(light);
      const b = make(light);
      same(b.group.getObjectByName("sideline people (baked shade)").geometry.attributes.position.array, shade, "baked shade");
      M.sideline.watchSideline(b);
      const g = b.group.getObjectByName("sideline props").geometry;
      for (const x of M.buffers.buffersOf(g)) x.onUploadCallback();
      assert.equal(g.attributes.aSurf.array.length, 0);
      assert.ok(g.attributes.position.array.length > 0);
      M.sideline.releaseSideline(b, light);
      assert.ok(b.items.filter((it) => it.model).every((it) => it.ranges[0].src));
      assert.ok(Object.values(light.props).every((p) => !p.lods.length));
      const got = seen(b);
      assert.equal(got.length, want.length);
      got.forEach((x, i) => same(x, want[i], `view ${i}`));
      b.setSnap({ los: 60, togo: 10, down: 1, ballX: 26 });
      assert.ok(b.obstacles().length > 0);
      b.dispose();
    }
  } finally {
    globalThis.fetch = had.fetch; globalThis.document = had.document; THREE.TextureLoader.prototype.loadAsync = had.load;
    if (had.document === undefined) delete globalThis.document;
  }
});
