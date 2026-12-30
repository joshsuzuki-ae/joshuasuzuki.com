// The new renderer's default switch, the player's choice of graphics, its
// screen rule, how it gives up on a device that cannot keep up, and how
// it loads and lets go of memory.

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
const [follow, progress, assets, mem, loader, slicer, { THREE }, { LEVELS }] = await Promise.all(["gfx/render/follow.js", "gfx/render/progress.js", "gfx/render/assets.js", "gfx/perf/memory.js", "gfx/perf/load.js", "gfx/perf/pace.js", "gfx/render/shared.js", "gfx/render/world.js"].map(load));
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
  assert.equal(verdict(60, {}, 1.8), 3);
  assert.equal(verdict((l) => (l < 2 ? 30 : 24), { start: 2 }), 4);
  assert.equal(verdict((l) => (l < 2 ? 60 : 16.7)), 0);
});

test("very short snaps on a crawling device still give up within a Daily", () => {
  for (const ms of [40, 60, 100, 150]) {
    for (const secs of [0.8, 1, 1.3, 1.8, 2.2]) {
      const at = verdict(ms, {}, secs);
      assert.ok(at >= 3 && at <= 4, `${ms} ms over ${secs} s: ${at}`);
    }
    for (const start of [0, 2]) {
      assert.equal(verdict((_, i) => (i < 2 ? ms : 16.7), { start }, 1), 0, "two short slow snaps");
      assert.equal(verdict((_, i) => (i % 3 < 2 ? ms : 16.7), { start }, 1), 0, "a good short snap in between");
    }
  }
  assert.equal(verdict((l) => (l < 2 ? 100 : 16.7), {}, 1), 0, "the lowest level may cure it");
  // Hitches as a short play starts are no crawl.
  for (const burst of [(i) => (i < 3 ? 200 : 16.7), (i) => (i > 0 && i < 7 ? 45 : 16.7), (i) => (i === 20 ? 400 : 16.7)]) {
    const p = pace.createNextPacer({ onTooSlow: assert.fail });
    for (let i = 0; i < 12; i++) snapAt(p, burst, 1.2);
    assert.equal(p.level, 0);
  }
});

test("the last play of a game is judged when the game ends", () => {
  const p = pace.createNextPacer();
  snapAt(p, 80); snapAt(p, 80);
  for (let i = 0; i < 50; i++) p.tick(80, true);
  assert.equal(p.spent, false);
  p.finish();
  assert.equal(p.spent, true);
  assert.equal(p.finish(), false, "once");
  assert.deepEqual([null, { over: false }, { over: true }, { over: false, sitGame: { over: {} } }].map(pace.gameOver), [false, false, true, true]);
});

test("a retry at the lowest level accepts a capped display", () => {
  const past = { retry: true, held() {} };
  for (const ms of [25, 33.3]) {
    for (const secs of [1.2, 4]) {
      const p = pace.createNextPacer({ past, onTooSlow: assert.fail });
      for (let i = 0; i < 12; i++) snapAt(p, ms, secs);
      assert.equal(Math.round(p.cap), Math.round(ms));
    }
  }
  assert.equal(verdict((l) => [34, 27, 23][l], { past }), 4, "a slow device is given up as soon as before");
  assert.equal(verdict((l) => [60, 45, 30][l], { past }), 4);
  assert.equal(verdict((_, i) => (i < 2 ? 25 : 16.7), { past }), 0, "slowness that passed");

  // Frames drawn while nothing is on screen tell the same without a trial.
  const p = pace.createNextPacer({ past, onTooSlow: assert.fail });
  for (let i = 0; i < 30; i++) p.idle(i % 2 ? 20 : 90);
  assert.equal(p.cap, 0, "unsteady frames say nothing");
  for (let i = 0; i < 30; i++) p.idle(33.3);
  assert.equal(p.cap, 33.3);
  for (let i = 0; i < 5; i++) assert.equal(snapAt(p, 33.3), false);
});

test("First Person judges the last play under the summary and before the next game", () => {
  let on = true, still = true, falls = 0;
  const today = { level: 0, tick: assert.fail };
  const g = next.createSplitGovernor(today, pace.createNextPacer({ onTooSlow: () => falls++ }), () => on, () => still);
  const run = () => { for (let i = 0; i < 50; i++) g.tick(80, true); };
  run();
  assert.equal(g.rest(16.7, { over: false }), false, "a pause mid-game judges nothing");
  assert.ok(g.tick(16.7, false) && g.level === 2);
  run(); g.tick(16.7, false);
  run();
  g.rest(16.7, { over: true });
  assert.equal(falls, 1);
  g.next.clear();
  run(); g.tick(16.7, false); run(); g.tick(16.7, false); run();
  g.end();
  assert.equal(falls, 2);

  still = false;
  for (let i = 0; i < 60; i++) g.rest(33.3, null);
  assert.equal(g.cap, 0);
  still = true;
  for (let i = 0; i < 60; i++) g.rest(33.3, null);
  assert.equal(g.cap, 33.3);
  on = false;
  assert.equal(g.rest(16.7, { over: true }) || g.end(), false);
  const main = src("fp/js/main.js");
  assert.match(main, /governor\.rest\(gap, app\.game\)/);
  assert.match(main, /governor\.end\(\)[^]*?picture\.prepare\(/);
});

test("First Person gives a snap and the replay after it one verdict", () => {
  for (const [secs, tail] of [[4, 1.5], [2, 1.2], [1, 0.8]]) {
    let falls = 0, at = 0;
    const g = next.createSplitGovernor({ tick: assert.fail }, pace.createNextPacer({ onTooSlow: () => falls++ }), () => true);
    for (let i = 1; i <= 6 && !at; i++) {
      const s = { phase: "presnap" };
      g.tick(80, false, s);
      s.phase = "live";
      for (let t = 0; t < secs * 1000; t += 80) g.tick(80, true, s);
      s.phase = "dead";
      for (let k = 0; k < 5; k++) assert.equal(g.tick(80, false, s), false);
      for (let t = 0; t < tail * 1000; t += 80) g.tick(80, true, s);
      g.tick(80, false, { phase: "presnap" });
      if (falls) at = i;
    }
    assert.ok(at >= 3 && at <= 4, `${secs} s: ${at}`);
  }
  // Leaving for the sideline closes the play, and today's governor hears every frame.
  const p = pace.createNextPacer(), heard = [];
  let on = true;
  const g = next.createSplitGovernor({ tick: (...a) => heard.push(a) }, p, () => on), s = { phase: "dead" };
  for (let i = 0; i < 50; i++) g.tick(80, true, s);
  assert.equal(g.tick(80, false, s), false);
  assert.equal(g.tick(80, false, null), true);
  on = false;
  g.tick(16, false, s);
  assert.deepEqual(heard, [[16, false]]);
  assert.match(src("fp/js/main.js"), /governor\.tick\(gap, inPlay, [^)]*app\.state\)/);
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
  for (let i = 0; i < 3; i++) snapAt(p, 16.7);
  assert.ok(gfxFellAt(storage) > 0);
  snapAt(p, 16.7);
  assert.equal(gfxFellAt(storage), 0);
  assert.equal(pace.createNextPacer({ past: g.past }).level, 0);

  // One Daily is enough, also with short snaps or one rough start.
  for (const [secs, first] of [[4, 16.7], [1, 16.7], [4, 25]]) {
    let cleared = 0;
    const q = pace.createNextPacer({ past: { retry: true, held: () => cleared++ } });
    for (let i = 0; i < 5; i++) {
      for (let t = 0, ms = i ? 16.7 : first; t < secs * 1000; t += ms) q.tick(ms, true);
      if (i < 4) q.tick(16.7, false); else q.finish();
    }
    assert.equal(cleared, 1, `${secs} s snaps after one at ${first} ms`);
  }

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

// ---------------------------------------------------------------- loading

const tex = (free = false, n = 4) => {
  const t = new THREE.DataTexture(new Uint8Array(n * n * 4), n, n);
  t.needsUpdate = true;
  if (free) t.userData.freeAfterUpload = true;
  return t;
};
const disposals = (x) => { const c = { n: 0 }; x.addEventListener("dispose", () => c.n++); return c; };
function fakeRenderer() {
  const props = new Map();
  return {
    up: [], props,
    properties: { has: (m) => props.has(m), get: (m) => { if (!props.has(m)) props.set(m, {}); return props.get(m); } },
    initTexture(t) { this.up.push(t); assert.notEqual(t.image.data, null, "uploaded before its pixels went"); },
    getContext: () => ({ isContextLost: () => false }),
  };
}
const deferred = () => { let ok, no; const p = new Promise((a, b) => { ok = a; no = b; }); return { p, ok, no }; };

test("First Person fetches the renderer's code early, only where it would be used", async (t) => {
  t.mock.method(console, "warn", () => {});
  const open = async (search, o = {}) => {
    const r = { loads: 0, probes: 0 };
    const localStorage = o.localStorage || memory();
    r.gate = next.nextGate(search, { early: true, storage: o.storage || memory(), page: { localStorage }, probe: () => (r.probes++, o.device || GOOD), load: () => { r.loads++; if (o.broken) throw new Error("offline"); return { createWorld: () => fakeWorld("new") }; } });
    await nap(1);
    return r;
  };
  const r = await open("?gfx=new");
  assert.equal(r.loads, 1);
  await r.gate.load();
  assert.equal(r.loads, 1, "the world takes the module fetched early");
  assert.equal((await open("?gfx=old")).gate, null);
  assert.equal((await open("")).loads, policy.GFX_DEFAULT ? 1 : 0);
  const saved = memory(), chose = memory(), fell = memory();
  saved.setItem("qb-fp:v1", JSON.stringify({ quality: "low" }));
  chose.setItem("qb.gfx.choice", "standard");
  rememberGfxFall(Date.now(), fell);
  for (const [q, o] of [["?gfx=new&quality=low", {}], ["?gfx=new", { localStorage: saved }], ["?gfx=new", { storage: chose }], ["?gfx=new", { storage: fell }]]) {
    for (const at of policy.GFX_DEFAULT ? [q, q.replace("gfx=new", "debug")] : [q]) {
      const x = await open(at, o);
      assert.deepEqual([x.loads, x.probes], [0, 0], at);
    }
  }
  const ask = policy.GFX_DEFAULT ? "?debug" : "?gfx=new";
  assert.equal((await open(`${ask}&quality=high`, { localStorage: saved })).loads, 1);
  for (const d of [{ hardware3d: false }, { side: 400 }, { memory: 4 }]) assert.equal((await open(ask, { device: { ...GOOD, ...d } })).loads, 0);
  const bad = await open(ask, { broken: true });
  const w = gateMod.createSwitchingWorld({}, { gate: bad.gate, first: null, mount: () => fakeWorld("current"), swap: () => ({}) });
  assert.equal((await w.change(theme)).reason, "load-failed");
  assert.equal(bad.loads, 1);
});

test("loading progress only moves forward", () => {
  let now = 0;
  const s = progress.createStages(() => now);
  assert.equal(s.now, null);
  s.at("build", 0.5);
  assert.equal(s.now, null, "nothing to tell between builds");
  s.begin();
  s.creep("assets", 1000);
  let last = s.now.share;
  const step = (fn) => { fn(); const p = s.now; assert.ok(p.share >= last && p.share <= 1); last = p.share; return p; };
  for (let i = 0; i < 20; i++) step(() => { now += 100; s.at("assets", 0.05); });
  assert.ok(last > progress.STAGES.assets[0] + 0.1, "creeps on while told the same");
  step(() => s.at("build", 0.5));
  assert.equal(step(() => s.at("assets", 1)).stage, "build");
  step(() => s.begin());
  step(() => s.at("shaders", 0.3));
  assert.deepEqual(step(() => s.at("ready", 1)), { stage: "ready", share: 1 });
  s.end();
  assert.equal(s.now, null);
  s.begin();
  assert.equal(s.now.share, progress.STAGES.assets[0]);
});

test("the picture tells how far loading has come", async (t) => {
  t.mock.method(console, "warn", () => {});
  const mod = deferred();
  let job = deferred();
  const w = Object.assign(fakeWorld("new"), { isReady: false, progress: null, seats: [] });
  w.seat = (s) => w.seats.push(s);
  w.prepare = (th) => {
    if (w.at === th) return Promise.resolve();
    w.at = th; w.isReady = false; w.progress = { stage: "assets", share: 0.2 };
    return job.p.then(() => { w.isReady = true; w.progress = null; });
  };
  const gate = next.nextGate("?gfx=new", { device: GOOD, storage: memory(), load: () => mod.p });
  const live = () => null;
  let given = null;
  const p = next.createNextPicture({}, {}, { gate, live, mount: () => fakeWorld("current"), quality: () => "auto", swap: () => ({}), onSwap() {} });
  assert.equal(p.progress, null);
  const done = p.prepare(theme);
  assert.equal(p.progress.stage, "code");
  mod.ok({ createWorld: (el, o) => ((given = o), w) });
  await nap(1);
  assert.deepEqual(p.progress, { stage: "assets", share: 0.2 });
  assert.equal(given.live, live, "the build may ask for the snap to come");
  const snap = { offense: [], qb: {} };
  p.world.draw({ state: snap }, {});
  assert.deepEqual(w.seats, [snap], "a snap drawn meanwhile reaches the build");
  w.progress = { stage: "shaders", share: 0.7 };
  assert.equal(p.progress.share, 0.7);
  w.progress = { stage: "build", share: 0.5 };
  assert.equal(p.progress.share, 0.7);
  job.ok();
  await job.p; await null;
  assert.deepEqual(p.progress, { stage: "ready", share: 1 });
  await done;
  assert.equal(p.progress, null);
  const same = p.prepare(theme);
  assert.equal(p.progress, null, "asking again for the world in hand loads nothing");
  await same;
  job = deferred();
  const other = p.prepare({ ...theme, key: "b" });
  await nap(1);
  assert.equal(p.progress.share, 0.2);
  p.world.fall("skipped", "x");
  assert.equal(p.progress, null);
  await other;
});

test("a look's own files and sky are fetched as soon as the look is known", async () => {
  const asked = [];
  const skies = loader.createSkies((href = "default") => { asked.push(href); return href === "bad" ? Promise.reject(new Error("bad")) : Promise.resolve({ href }); }, () => ({ plain: true }));
  const own = deferred();
  let got = null;
  const look = { skyMap: { url: "https://x/sky.jpg" }, load: (o) => { got = o; return own.p; } };
  const f = loader.fetchLook(Promise.resolve(look), { aniso: 8, theme, skies });
  await nap(1);
  assert.deepEqual(got, { aniso: 8, theme });
  assert.deepEqual(asked, ["https://x/sky.jpg"], "the sky does not wait for the look's files");
  own.ok({ a: 1 });
  const r = await f;
  assert.deepEqual([r.look, r.own, (await r.sky).href], [look, { a: 1 }, "https://x/sky.jpg"]);
  await skies.get(look);
  assert.equal(asked.length, 1);
  assert.deepEqual(await skies.get({ skyMap: false }), { plain: true });
  assert.equal((await skies.get({})).href, "default");
  await assert.rejects(skies.get({ skyMap: { url: "bad" } }));
  await assert.rejects(skies.get({ skyMap: { url: "bad" } }));
  assert.equal(asked.filter((a) => a === "bad").length, 2, "a failed sky is asked for again");
  const plain = assets.plainSky();
  assert.deepEqual([plain.image.width, plain.image.height, plain.version > 0], [1, 1, true]);
});

test("body.js may bring its own loader for the players' models", () => {
  let got = null;
  const data = { models: {} };
  assert.equal(loader.playerModels(undefined, { loadPlayerModels: (o) => ((got = o), data), loadModels: assert.fail }), data);
  assert.deepEqual(got, { readBody: progress.readBody, progressed: progress.progressed });
});

test("a slicer breathes when its time is up and stops a cancelled build", async () => {
  let now = 0, alive = true;
  const rest = slicer.createSlicer(20, () => alive, () => now);
  let ticked = false;
  setTimeout(() => (ticked = true), 0);
  await rest();
  assert.equal(ticked, false);
  now = 25;
  await rest();
  await nap(2);
  alive = false;
  await assert.rejects(rest(), /cancelled/);
});

test("programs still compiling are waited for without holding the page", async () => {
  let polls = 0, asked = 0;
  const slow = { program: {}, isReady: () => ++polls > 2, getUniforms: () => { assert.ok(polls > 2); asked++; } };
  const r = { info: { programs: [slow, { program: null }] }, getContext: () => ({ isContextLost: () => false }) };
  await slicer.settleShaders(r, slicer.createSlicer(20), progress.createStages());
  assert.equal(asked, 1);
  let now = 0;
  await slicer.awaitShaders({ ...r, info: { programs: [{ program: {}, isReady: () => false }] } }, async () => { now += 50; }, 100, () => now);
  assert.equal(now, 100);
  await assert.rejects(slicer.awaitShaders({ ...r, info: { programs: [{ program: {}, isReady: () => false }] } }, slicer.createSlicer(20, () => false)), /cancelled/);
});

// ---------------------------------------------------------------- memory

test("textures anywhere in loaded data outlive a build", () => {
  const deep = tex(), inMap = tex(), inSet = tex(), own = tex();
  let data = { models: { qb: { prims: [{ material: { map: deep } }] } } };
  for (let i = 0; i < 8; i++) data = { wrap: data };
  data.self = data;
  data.more = new Map([["a", { t: inMap }]]);
  data.set = new Set([inSet]);
  data.big = new Float32Array(8);
  const keep = follow.texturesIn(data);
  assert.deepEqual([...keep].map((x) => x.id).sort(), [deep, inMap, inSet].map((x) => x.id).sort());
  const a = disposals(deep), b = disposals(own);
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ map: deep, normalMap: own })));
  follow.disposeTree(g, keep);
  assert.deepEqual([a.n, b.n], [0, 1]);
});

test("marked textures go up in slices and then give up their pixels", async () => {
  const r = fakeRenderer();
  const free = tex(true), stay = tex(), twin = free.clone();
  twin.userData = {};
  twin.wrapS = THREE.RepeatWrapping;
  twin.needsUpdate = true;
  const target = new THREE.WebGLRenderTarget(4, 4);
  const m = new THREE.MeshStandardMaterial({ map: free, normalMap: stay });
  const hidden = tex(true), hooked = tex(true);
  r.properties.get(m).uniforms = { tA: { value: hooked }, tB: { value: target.texture } };
  const list = mem.texturesFor(r, [m], [{ tC: { value: [stay] } }, null], [hidden, twin, tex()]);
  assert.ok(![...list].some((x) => x !== hidden && x !== twin && x !== free && x !== stay && x !== hooked && x !== target.texture));
  let rests = 0;
  const told = [];
  const n = await mem.uploadAll(r, list, async () => { rests++; }, (k) => told.push(k), [twin]);
  assert.equal(n, 5);
  assert.equal(rests, 4);
  assert.equal(told.at(-1), 1);
  assert.ok(r.up.includes(twin) && !r.up.includes(target.texture));
  assert.deepEqual(free.image, { width: 4, height: 4, depth: 1, data: null });
  assert.equal(free.source.dataReady, false);
  assert.ok(mem.isFreed(twin) && mem.isFreed(hidden) && mem.isFreed(hooked));
  assert.ok(!mem.isFreed(stay) && stay.image.data);
  assert.equal(mem.freeLate(r, [m]), 0);
  const late = tex(true), listed = tex(true);
  const lights = new THREE.MeshStandardMaterial();
  const untouched = new Proxy([{}], { get: (a, k) => (k === "0" ? assert.fail("three.js's light lists stay untouched") : Reflect.get(a, k)) });
  r.properties.get(lights).uniforms = { directionalLights: { value: untouched }, tList: { value: [listed] } };
  assert.equal(mem.freeLate(r, [lights]), 1);
  assert.equal(mem.freeLate(r, [new THREE.MeshBasicMaterial({ map: late })]), 1);
  assert.ok(mem.isFreed(late) && r.up.includes(late));
  const arr = new THREE.DataArrayTexture(new Uint8Array(2 * 2 * 3 * 4), 2, 2, 3);
  assert.ok(mem.freeTexture(arr));
  assert.equal(arr.image.depth, 3);
  const img = new THREE.Texture({ width: 8, height: 2 });
  mem.freeTexture(img);
  assert.deepEqual(img.image, { width: 8, height: 2, depth: 1 });
});

test("marked geometry keeps its bounds and gives up its arrays after upload", () => {
  const g = new THREE.BoxGeometry(2, 2, 2), other = new THREE.BoxGeometry(1, 1, 1);
  g.userData.freeAfterUpload = true;
  const count = g.attributes.position.count;
  let heard = 0;
  g.index.onUpload(() => heard++);
  const root = new THREE.Group();
  root.add(new THREE.Mesh(g), new THREE.Mesh(other));
  mem.freeMarkedGeometry(root);
  assert.ok(g.boundingSphere.radius > 1 && g.boundingBox.max.x === 1);
  assert.ok(g.attributes.position.array.length > 0, "kept until uploaded");
  g.attributes.position.onUploadCallback();
  g.index.onUploadCallback();
  other.attributes.position.onUploadCallback();
  assert.equal(g.attributes.position.array.length, 0);
  assert.ok(g.attributes.position.array instanceof Float32Array);
  assert.equal(g.attributes.position.count, count);
  assert.deepEqual([g.index.array.length, heard], [0, 1]);
  assert.ok(other.attributes.position.array.length > 0);
});

test("onWorldGone runs once the last world is gone", (t) => {
  t.mock.method(console, "warn", () => {});
  let n = 0;
  const map = tex(), gone = disposals(map);
  const cache = { map, onWorldGone() { assert.equal(this, cache); n++; } };
  const a = mem.enterWorld(), b = mem.enterWorld();
  a.note(cache); b.note(cache);
  b.note({ inner: { onWorldGone() { throw new Error("x"); } } });
  a.leave(); a.leave();
  assert.equal(n, 0);
  b.leave();
  assert.deepEqual([n, gone.n], [1, 1]);
  // What a look loads for one build is the look's to dispose.
  const c = mem.enterWorld(), once = tex(), left = disposals(once);
  c.note({ once, onWorldGone: () => n++ }, undefined, true);
  c.leave();
  assert.deepEqual([n, left.n], [2, 0]);
  const ball = { onWorldGone() {} };
  assert.deepEqual(mem.sharedIn(mem.modelsOf({ model: {}, clips: {}, ball, anim: { lib: { onWorldGone() {} }, data: { map }, pairs: {} } })).gone, [ball]);
  // Loaded after its world went.
  let late = 0;
  a.note({ onWorldGone: () => late++ }, null);
  assert.equal(late, 1);
});

test("one material per program outlives its build, emptied", () => {
  const r = fakeRenderer();
  const p1 = { id: 1 }, p2 = { id: 2 }, freed = [];
  const mat = (...ps) => {
    const m = new THREE.MeshStandardMaterial({ map: tex() });
    m.onBeforeCompile = () => {};
    r.props.set(m, { programs: new Map(ps.map((p) => [p.id, p])), uniforms: { a: 1 } });
    m.addEventListener("dispose", () => { freed.push(m); r.props.delete(m); });
    return m;
  };
  const k = mem.createProgramKeeper(r);
  const a = mat(p1), b = mat(p1), c = mat(p1, p2), kept = mat({ id: 3 }), watched = mat({ id: 4 });
  watched.addEventListener("dispose", () => {});
  const after = k.hold([a, b, c, kept, watched]);
  for (const m of [a, b, c, watched, a]) m.dispose();
  after();
  assert.equal(k.size, 2);
  assert.deepEqual(freed, [b, watched]);
  assert.equal(a.map, null);
  assert.ok(!Object.hasOwn(a, "onBeforeCompile") && !Object.hasOwn(kept, "dispose"));
  const d = mat(p1);
  const again = k.hold([d]);
  d.dispose();
  again();
  assert.deepEqual(freed, [b, watched, a, c]);
  k.clear();
  assert.equal(freed.at(-1), d);
});

test("every quality level names itself and keeps one sample count", () => {
  LEVELS.forEach((q, i) => {
    assert.equal(q.level, i);
    assert.equal(q.samples, LEVELS[0].samples);
    if (i) assert.ok(q.scale < LEVELS[i - 1].scale);
  });
});
