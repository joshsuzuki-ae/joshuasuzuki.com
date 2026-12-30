// The new renderer's default switch, the player's choice of graphics, its
// screen rule and how it gives up on a device that cannot keep up.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const url = (file) => pathToFileURL(path.join(root, "qb", file)).href;
const src = (file) => fs.readFileSync(path.join(root, "qb", file), "utf8");
const load = (file) => import(url(file));

const [policy, gateMod, pace, next] = await Promise.all(["js/gameday/policy.js", "js/gameday/gfx-gate.js", "js/gameday/gfx-pace.js", "fp/js/picture-next.js"].map(load));
const { chooseRenderer, gfxAsked, gfxSide, GFX_REST_MS, GFX_FORGET_MS, RETRY_MS } = policy;
const { createGate, gfxFellAt, gfxFalls, rememberGfxFall } = gateMod;

const theme = { key: "a", time: "dusk", weather: "clear", road: false, home: {} };
const GOOD = { side: 900, memory: 8, webgl: true, hardware3d: true, halfFloat: true };
const DAY = 24 * 3600 * 1000;
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
// Bound now: inPage() unrefs the game's timers, and a nap must keep the test alive.
const later = setTimeout;
const nap = (ms) => new Promise((r) => later(r, ms));
const snapAt = (p, ms, secs = 4) => {
  for (let t = 0, i = 0; t < secs * 1000; i++) {
    const g = typeof ms === "function" ? ms(i) : ms;
    p.tick(g, true);
    t += g;
  }
  return p.tick(16.7, false);
};
// The snap on which the pacer gives up, or 0.
function verdict(ms, o = {}, secs = 4) {
  let at = 0, i = 0;
  const p = pace.createNextPacer({ ...o, onTooSlow: () => (at = i + 1) });
  for (; i < 20 && !at; i++) snapAt(p, typeof ms === "function" ? ms(p.level, i) : ms, secs);
  return at;
}

// ---------------------------------------------------------------- default

test("GFX_DEFAULT decides for pages without ?gfx=, and the flag still wins", () => {
  assert.equal(typeof policy.GFX_DEFAULT, "boolean");
  assert.equal(gfxAsked(null), policy.GFX_DEFAULT);
  for (const byDefault of [true, false]) {
    const ask = (flag, o) => chooseRenderer({ flag, byDefault, theme, ...GOOD, ...o });
    assert.equal(gfxAsked(null, byDefault), byDefault);
    assert.deepEqual(ask(null), byDefault ? { renderer: "new", look: "afternoon", reason: "default" } : { renderer: "current", look: null, reason: "no-flag" });
    assert.equal(ask("new").reason, "flag");
    assert.equal(ask("force").reason, "forced");
    assert.equal(ask("old").reason, "off");
    for (const flag of ["", "1", "on"]) assert.equal(ask(flag).reason, "no-flag");
    // The device rules hold for the default as for the flag.
    for (const [reason, o] of [["software", { hardware3d: false }], ["small-screen", { side: 400 }], ["low-memory", { memory: 4 }], ["quality-low", { quality: "low" }]]) {
      assert.equal(ask(null, o).reason, byDefault ? reason : "no-flag");
    }
    const g = next.nextGate("?debug", { byDefault, device: GOOD, storage: memory() });
    assert.equal(!!g, byDefault);
    if (g) assert.equal(g.choose(theme).reason, "default");
    assert.equal(next.nextGate("?gfx=old", { byDefault, device: GOOD }), null);
  }
});

// The files between a game and the renderers, copied with GFX_DEFAULT set
// and every renderer replaced.
function mirrored(on, F) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qb-perf-"));
  fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
  const key = `__perf${path.basename(dir).replace(/\W/g, "")}`;
  globalThis[key] = F;
  const G = `const F = globalThis[${JSON.stringify(key)}];`;
  const real = ["js/look.js", "js/gameday/policy.js", "js/gameday/index.js", "js/gameday/gfx-gate.js", "js/gameday/gfx-switch.js", "fp/js/picture-next.js"];
  const stubs = {
    "js/render/renderer.js": `export const cheer = { level: 0 }; export const prepareTheme = () => {}; export const render = () => {};`,
    "js/gameday/overlay.js": "export const drawOverlay = () => {};",
    "js/gameday/host.js": "export const createHost = () => ({ stats: () => ({}), drawn: () => ({}), render() {}, ease() {}, cameraGoal: () => null, dispose() {} });",
    "js/gameday/scene.js": "export const RUNGS = []; export const createScene = () => ({});",
    "gfx/qb1/index.js": `${G} F.asked++; export const createNext = () => ({ host: { stats: () => ({}), drawn: () => ({}), render() {}, ease() {}, cameraGoal: () => null, dispose() {} }, back: { prepare: async () => {} } });`,
    "gfx/render/world.js": `${G} F.asked++; export const createWorld = () => ({});`,
  };
  const put = (f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
  for (const [f, text] of Object.entries(stubs)) put(f, text);
  for (const f of real) {
    let text = src(f);
    if (f === "js/gameday/policy.js") {
      assert.match(text, /export const GFX_DEFAULT = (true|false);/);
      text = text.replace(/export const GFX_DEFAULT = (true|false);/, `export const GFX_DEFAULT = ${on};`);
    }
    put(f, text);
    for (const m of text.matchAll(/(?:from|import\()\s*"(\.[^"]+)"/g)) {
      const dep = path.posix.join(path.posix.dirname(f), m[1]);
      if (!real.includes(dep) && !stubs[dep] && fs.existsSync(path.join(root, "qb", dep))) put(dep, `export * from ${JSON.stringify(url(dep))};`);
    }
  }
  return { get: (f) => import(pathToFileURL(path.join(dir, f)).href), done: () => { delete globalThis[key]; fs.rmSync(dir, { recursive: true, force: true }); } };
}

async function inPage(on, search, lends, fn) {
  const el = () => ({
    style: {}, dataset: {}, append() {}, remove() {}, setAttribute() {}, addEventListener() {}, removeEventListener() {},
    getContext: () => ({ getExtension: () => ({ loseContext() {} }), getParameter: () => "Test GPU" }),
  });
  const globals = {
    location: { search }, window: { innerWidth: 1280, innerHeight: 720, addEventListener() {} }, navigator: { deviceMemory: 8 },
    document: { hidden: false, createElement: el, querySelector: () => null, head: el(), body: el(), documentElement: el() },
    requestAnimationFrame: () => 0, localStorage: memory(),
  };
  const keep = Object.fromEntries(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, value] of Object.entries(globals)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  const F = { asked: 0 }, tree = mirrored(on, F), realTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (f, ms) => realTimeout(f, ms).unref();
  try {
    const look = await tree.get("js/look.js");
    const page = { covered: () => false, framing: () => ({}), changed() {}, hold() {} };
    look.initLook({ stage: el(), prefs: {}, savePrefs() {}, overlay: { hidden: true }, gfx: lends ? page : undefined });
    for (let i = 0; i < 400 && look.lookState().pending; i++) await nap(5);
    const draw = () => look.render(null, {}, { phase: "presnap" }, { theme }, 1280, 720, 1);
    draw();
    for (let i = 0; i < 400 && look.lookHolds(); i++) await nap(5);
    draw();
    await fn({ F, tree, page, look, draw, stats: look.lookState().stats });
  } finally {
    globalThis.setTimeout = realTimeout;
    tree.done();
    for (const [k, d] of Object.entries(keep)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
  }
}

test("flipping the one constant reaches both games and leaves other hosts alone", async () => {
  await inPage(true, "?look=gameday", true, async ({ F, tree, stats }) => {
    assert.deepEqual([stats.renderer, stats.why, F.asked], ["new", "default", 1]);
    const fp = await tree.get("fp/js/picture-next.js");
    assert.equal(fp.nextGate("").choose(theme).reason, "default");
    assert.equal(fp.nextGate("?gfx=old"), null);
  });
  await inPage(true, "?look=gameday&gfx=old", true, ({ F, stats }) => assert.deepEqual([stats.renderer, F.asked], [undefined, 0]));
  await inPage(false, "?look=gameday", true, async ({ F, tree, stats }) => {
    assert.deepEqual([stats.renderer, F.asked], [undefined, 0]);
    assert.equal((await tree.get("fp/js/picture-next.js")).nextGate(""), null);
  });
  // HC1 and any other host that lends the renderer nothing.
  await inPage(true, "?look=gameday", false, async ({ F, tree, stats }) => {
    assert.deepEqual([stats.renderer, F.asked], [undefined, 0]);
    const { createGameday } = await tree.get("js/gameday/index.js");
    assert.equal(createGameday({}, {}).paced, undefined);
  });
});

test("no other code reads ?gfx= on its own", () => {
  const walk = (d) => fs.readdirSync(path.join(root, "qb", d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === "vendor" ? [] : walk(`${d}/${e.name}`)) : e.name.endsWith(".js") ? [`${d}/${e.name}`] : []));
  const readers = ["js", "fp", "gfx"].flatMap(walk).filter((f) => /\.(get|has)\(\s*["']gfx["']\s*\)/.test(src(f)));
  assert.deepEqual(readers.sort(), ["js/gameday/gfx-gate.js", "js/look.js"]);
});

// ---------------------------------------------------------------- screen

test("the screen rule keeps phones out and lets short desktop windows in", () => {
  const ok = (win, screen) => chooseRenderer({ flag: "new", theme, ...GOOD, side: gfxSide(win, screen) }).renderer === "new";
  assert.ok(ok([1440, 800], [1440, 900]));
  assert.ok(ok([1366, 560], [1366, 768]), "a short laptop window");
  assert.ok(ok([1280, 590], [1280, 720]));
  assert.ok(ok([580, 1000], [1920, 1080]), "a narrow window beside another");
  assert.ok(ok([1280, 720]), "no screen size known");
  assert.ok(ok([0, 0], [1920, 1080]), "a window not laid out yet");
  assert.ok(!ok([390, 700], [390, 844]), "a phone upright");
  assert.ok(!ok([844, 340], [390, 844]), "a phone on its side");
  assert.ok(!ok([932, 430], [932, 430]));
  assert.ok(!ok([640, 400], [1920, 1080]), "a window small both ways");
  assert.ok(!ok([1400, 300], [1920, 1080]), "a sliver");
  assert.ok(!ok([1366, 560]), "without a screen size the window decides");
});

test("each game is judged on the window as it is then", () => {
  let side = 400, probes = 0;
  const g = createGate({ flag: "new", storage: memory(), probe: () => (probes++, { ...GOOD, side }), side: () => side });
  assert.equal(g.choose(theme).reason, "small-screen");
  side = 900;
  assert.equal(g.choose(theme).renderer, "new");
  assert.equal(probes, 1);
  assert.equal(createGate({ flag: "new", storage: memory(), device: { ...GOOD, side: 400 } }).choose(theme).reason, "small-screen", "a given device stands");
});

// ---------------------------------------------------------------- pacing

test("two slow snaps never give the renderer up; a lasting crawl does", () => {
  for (const ms of [25, 40, 80, 300]) {
    for (const start of [0, 2]) {
      assert.equal(verdict((_, i) => (i < 2 ? ms : 16.7), { start }), 0, `${ms} ms from ${start}`);
      assert.equal(verdict((_, i) => (i % 3 < 2 ? ms : 16.7), { start }), 0, "a good snap in between");
    }
  }
  for (const ms of [40, 80, 300]) assert.equal(verdict(ms), 3);
  assert.equal(verdict(60, {}, 1.8), 5, "brief snaps need more of them, still within a Daily");
  assert.equal(verdict(24, { start: 2 }), 4);
  assert.equal(verdict((l) => (l < 2 ? 60 : 16.7)), 0);
});

test("on a 120 Hz screen 60 fps stays the target", () => {
  for (const ms of [1000 / 120, 1000 / 90, (i) => (i % 2 ? 1000 / 120 : 1000 / 60), 1000 / 60]) {
    const p = pace.createNextPacer({ onTooSlow: assert.fail });
    for (let i = 0; i < 10; i++) assert.equal(snapAt(p, ms), false);
    assert.equal(p.level, 0);
  }
  const p = pace.createNextPacer({ start: 1 });
  for (let i = 0; i < 6; i++) snapAt(p, 1000 / 120);
  assert.equal(p.level, 0, "climbs back as on 60 Hz");
  assert.equal(verdict(40), 3, "25 fps is slow there too");
});

// ---------------------------------------------------------------- memory

test("a fall rests the renderer for a day, then longer each time it repeats", () => {
  assert.deepEqual(GFX_REST_MS, [DAY, 4 * DAY, RETRY_MS]);
  const storage = memory();
  let now = 1e12;
  const visit = () => createGate({ flag: "new", device: GOOD, storage, now: () => now });
  for (const [i, rest] of [...GFX_REST_MS, RETRY_MS].entries()) {
    const g = visit();
    assert.equal(g.choose(theme).renderer, "new");
    assert.equal(g.past.retry, i > 0);
    g.tooSlow();
    g.tooSlow();
    assert.equal(gfxFalls(storage, now), i + 1, "counted once a visit");
    now += rest - 1;
    assert.equal(visit().choose(theme).reason, "too-slow-before");
    now += 1;
    assert.equal(g.choose(theme).reason, "too-slow-before", "for the whole visit it fell in");
  }
  now += GFX_FORGET_MS;
  assert.equal(gfxFalls(storage, now), 0);
  assert.equal(visit().past.retry, false);
  rememberGfxFall(now, storage);
  assert.equal(gfxFalls(storage, now), 1);
});

test("a retry starts at the lowest level, and holding up there clears the record", () => {
  const storage = memory();
  rememberGfxFall(1e12, storage);
  const g = createGate({ flag: "new", device: GOOD, storage, now: () => 1e12 + 2 * DAY });
  assert.equal(pace.createNextPacer({ past: g.past, enabled: false, start: 1 }).level, 1, "a pinned level stands");
  const p = pace.createNextPacer({ past: g.past });
  assert.equal(p.level, 2);
  for (let i = 0; i < 4; i++) snapAt(p, 16.7);
  assert.ok(gfxFellAt(storage) > 0);
  snapAt(p, 16.7);
  assert.equal(gfxFellAt(storage), 0);
  assert.equal(pace.createNextPacer({ past: g.past }).level, 0);

  // A record from before falls were counted rests one day.
  const old = memory();
  old.setItem("qb.gfx.fell", String(1e12));
  assert.equal(createGate({ flag: "new", device: GOOD, storage: old, now: () => 1e12 + DAY }).choose(theme).renderer, "new");
  assert.equal(createGate({ flag: "force", device: GOOD, storage: old, now: () => 1e12 + 1 }).past.retry, false);
  assert.equal(createGate({ flag: "new", device: GOOD, storage: null }).past.retry, false);
});

// ---------------------------------------------------------------- choice

const { gfxChoice, setGfxChoice, onGfxChoice, gfxSetting, GFX_CHOICES } = gateMod;
const fakeWorld = (kind) => {
  const w = {
    kind, isReady: true, error: "", gone: false, built: [],
    prepare(t, s) { w.built.push(s); return Promise.resolve(); },
    camera: () => ({ aspect: 1, position: { set() {} }, up: { set() {} }, lookAt() {}, rotateZ() {}, updateProjectionMatrix() {} }),
    resize() {}, setQuality() {}, onLost() {}, retryPlayers() {}, dispose() { w.gone = true; },
    draw: () => ({ players: new Map(), ball: null }), screen: () => null, ground: () => null, gpu: () => kind,
    stats: () => ({ players: { ready: true, error: "" } }),
  };
  return w;
};
function fpRig() {
  const r = { made: [], loads: 0, quality: "auto", storage: memory() };
  const make = (kind) => { const w = fakeWorld(kind); r.made.push(w); return w; };
  r.gate = next.nextGate("?gfx=new", { device: GOOD, storage: r.storage, load: () => { r.loads++; if (r.broken) throw new Error("offline"); return { createWorld: () => make("new") }; } });
  r.picture = next.createNextPicture({}, {}, { gate: r.gate, mount: () => make("current"), quality: () => r.quality, swap: () => ({}), onSwap() {} });
  r.world = r.picture.world;
  return r;
}

test("the stored choice of graphics holds across visits and never opens a page that did not ask", (t) => {
  t.mock.method(console, "warn", () => {});
  const storage = memory();
  const visit = (flag = "new", o = {}) => createGate({ flag, device: GOOD, storage, ...o });
  assert.deepEqual(Object.keys(GFX_CHOICES), ["enhanced", "standard"]);
  let g = visit();
  assert.equal(gfxChoice(), "enhanced");
  const heard = [];
  const stop = onGfxChoice((v) => heard.push(v));
  assert.equal(setGfxChoice("ultra"), false);
  assert.equal(setGfxChoice("toString"), false);
  assert.equal(setGfxChoice("standard"), true);
  stop();
  assert.deepEqual(heard, ["standard"]);
  assert.equal(storage.getItem("qb.gfx.choice"), "standard");
  assert.equal(g.choose(theme).reason, "setting");
  for (const [flag, byDefault] of [["new", false], ["force", false], [null, true]]) {
    g = visit(flag, { byDefault, device: null, probe: () => assert.fail("probed") });
    assert.deepEqual(g.choose(theme), { renderer: "current", look: null, reason: "setting" });
  }
  g = visit();
  assert.equal(gfxSetting().value, "standard");
  gfxSetting().set("enhanced");
  assert.equal(g.choose(theme).reason, "flag");
  assert.equal(visit("old").choose(theme).reason, "off");
  assert.equal(visit(null, { byDefault: false }).choose(theme).reason, "no-flag");
  assert.equal(visit("old").setting(), null);
  storage.setItem("qb.gfx.choice", "nonsense");
  assert.equal(gfxChoice(storage), "enhanced");
  // Without storage the choice lasts the visit.
  const bare = visit("new", { storage: null });
  bare.setting().set("standard");
  assert.equal(bare.choose(theme).reason, "setting");
  bare.setting().set("enhanced");
});

test("there is a control only where the device can run the new renderer", () => {
  for (const o of [{ side: 400 }, { memory: 4 }, { hardware3d: false }, { halfFloat: false }, { webgl: false }]) {
    createGate({ flag: "new", device: { ...GOOD, ...o }, storage: memory() });
    assert.equal(gfxSetting(), null);
  }
  createGate({ flag: "force", device: { ...GOOD, hardware3d: false }, storage: memory() });
  const row = gfxSetting();
  assert.deepEqual([row.label, row.value, row.note, row.options], ["Graphics", "enhanced", "", [["enhanced", "Enhanced"], ["standard", "Standard"]]]);
});

test("First Person follows the choice at once, at the same snap", async (t) => {
  t.mock.method(console, "warn", () => {});
  const r = fpRig();
  assert.equal(gfxSetting().value, "enhanced", "offered before the first game");
  await r.picture.prepare(theme, { n: 1 });
  const state = { n: 2, phase: "presnap" };
  r.picture.draw({ state, theme });
  gfxSetting().set("standard");
  assert.deepEqual([r.picture.isNew, r.picture.choice.reason, r.made[0].gone], [false, "setting", true]);
  gfxSetting().set("enhanced");
  await r.world.settled();
  assert.ok(r.picture.isNew);
  assert.deepEqual(r.made[2].built, [state]);
  gfxSetting().set("enhanced");
  assert.equal(r.made.length, 3, "the same choice rebuilds nothing");

  // Too slow: the picture in use stays until the next game.
  r.gate.tooSlow();
  assert.equal(gfxSetting().value, "enhanced");
  await r.picture.prepare(theme);
  assert.equal(gfxSetting().value, "standard");
  assert.match(gfxSetting().note, /slowly/);
  gfxSetting().set("enhanced");
  await r.world.settled();
  assert.ok(r.picture.isNew && r.gate.past.retry, "another try, with the fall still counted");

  r.world.fall("skipped", "later");
  assert.match(gfxSetting().note, /this visit/);
  gfxSetting().set("enhanced");
  await r.world.settled();
  r.world.fall("draw-failed", "boom");
  await nap(5);
  assert.match(gfxSetting().note, /stopped working/);
  gfxSetting().set("enhanced");
  await r.world.settled();
  assert.ok(r.picture.isNew);
  r.picture.dispose();
  gfxSetting().set("standard");
  assert.ok(r.made.every((w) => w.gone));

  const b = fpRig();
  b.broken = true;
  assert.equal((await b.picture.prepare(theme)).reason, "load-failed");
  b.broken = false;
  gfxSetting().set("enhanced");
  await b.world.settled();
  assert.ok(b.picture.isNew && b.loads === 2, "a module that failed is asked for again");

  const q = fpRig();
  q.quality = "low";
  await q.picture.prepare(theme);
  assert.match(gfxSetting().note, /Quality is Low/);
  gfxSetting().set("enhanced");
  assert.equal(q.picture.isNew, false);
  q.quality = "high";
  q.picture.resize(1280, 720, 1, 0);
  await nap(5);
  await q.world.settled();
  assert.ok(q.picture.isNew);
});

test("a pacer that gave up can give up again after another try", () => {
  let falls = 0;
  const p = pace.createNextPacer({ start: 2, onTooSlow: () => falls++ });
  for (let i = 0; i < 10; i++) snapAt(p, 60);
  assert.equal(falls, 1);
  p.clear();
  for (let i = 0; i < 10; i++) snapAt(p, 60);
  assert.equal(falls, 2);
});

test("QB1 offers the choice only with the new renderer on offer, and follows it behind the menu", async () => {
  assert.match(src("js/main.js"), /\.\.\.\[lookGraphics\(\)\]\.filter\(Boolean\)/);
  await inPage(false, "?look=gameday", true, ({ look, tree }) => tree.get("js/gameday/gfx-gate.js").then((g) => assert.deepEqual([look.lookGraphics(), g.gfxSetting()], [null, null])));
  await inPage(true, "?look=gameday&gfx=old", true, ({ look }) => assert.equal(look.lookGraphics(), null));
  await inPage(true, "?look=gameday", false, ({ look, tree }) => tree.get("js/gameday/gfx-gate.js").then((g) => assert.deepEqual([look.lookGraphics(), g.gfxSetting()], [null, null])));
  await inPage(true, "?look=gameday", true, async ({ look, draw, page, tree }) => {
    const now = () => look.lookState().stats;
    page.covered = () => true;
    look.lookGraphics().set("standard");
    draw();
    assert.deepEqual([now().renderer, now().why], ["current", "setting"]);
    assert.equal(look.lookGraphics().value, "standard");
    // One choice for both games.
    const fp = await tree.get("fp/js/picture-next.js");
    assert.equal(fp.nextGate("").choose(theme).reason, "setting");
    look.lookGraphics().set("enhanced");
    draw();
    assert.ok(look.lookHolds());
    for (let i = 0; i < 400 && look.lookHolds(); i++) await nap(5);
    draw();
    assert.deepEqual([now().renderer, now().why], ["new", "default"]);
    look.setLook("classic");
    assert.equal(look.lookGraphics(), null);
  });
});

test("First Person hands the choice to menus that collect settings", async () => {
  const told = [];
  const page = { addEventListener() {}, fpMenus: { changed: (id) => told.push(id) } };
  const gate = next.nextGate("?gfx=new", { device: GOOD, storage: memory(), page, load: () => ({ createWorld: () => fakeWorld("new") }) });
  const [spec] = page.fpMenusQueue;
  assert.deepEqual([spec.id, spec.group, spec.type, spec.when(), spec.get(), spec.hint()], ["graphics.renderer", "Graphics", "choice", true, "enhanced", ""]);
  const p = next.createNextPicture({}, {}, { gate, mount: () => fakeWorld("current"), quality: () => "auto", swap: () => ({}), onSwap() {} });
  await p.prepare(theme);
  spec.set("standard");
  await nap(1);
  assert.deepEqual([p.isNew, spec.get(), told.at(-1)], [false, "standard", spec.id]);
  const none = { addEventListener() {} };
  next.nextGate("?gfx=old", { page: none });
  assert.equal(none.fpMenusQueue, undefined);
});
