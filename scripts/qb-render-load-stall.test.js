// First Person asks the GPU what it can do in a worker, so that opening
// the first WebGL context does not hold up the page while the menu paints.
// The answers and every fallback rule stay those of the probe on the page.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const url = (file) => pathToFileURL(path.join(root, "qb", file)).href;
const src = (file) => fs.readFileSync(path.join(root, "qb", file), "utf8");
const load = (file) => import(url(file));

const scope = (globalThis.self = {});
await load("js/gameday/probe-worker.js");
delete globalThis.self;

const [policy, gateMod, next] = await Promise.all(["js/gameday/policy.js", "js/gameday/gfx-gate.js", "fp/js/picture-next.js"].map(load));
const { probeDevice, probeAside, rememberGfxFall } = gateMod;

const theme = { key: "a", time: "dusk", weather: "clear", road: false, home: {} };
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const nap = (ms = 1) => new Promise((r) => setTimeout(r, ms));

const GPU = "ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)";
const SOFT = "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)";

// A machine: what its WebGL says, and what was asked of it.
function machine({ gpu = GPU, webgl = true, fast = true, half = true, named = true, w = 1440, h = 900, mem = 8, aside = {} } = {}) {
  const M = { page: 0, aside: 0, lost: 0, workers: [] };
  const open = (kind, o, is = { gpu, webgl, fast, half, named }) => {
    assert.equal(kind, "webgl2");
    assert.equal(o.powerPreference, "high-performance");
    if (!is.webgl || (o.failIfMajorPerformanceCaveat && !is.fast)) return null;
    return {
      isContextLost: () => !!is.gone,
      getParameter: () => is.gpu,
      getExtension: (n) => (n === "WEBGL_debug_renderer_info" ? (is.named ? { UNMASKED_RENDERER_WEBGL: 0x9246 } : null)
        : n === "WEBGL_lose_context" ? { loseContext: () => M.lost++ } : is.half ? {} : null),
    };
  };
  class Worker {
    constructor(href, o) { this.href = String(href); this.type = o && o.type; M.workers.push(this); }
    postMessage() { setTimeout(() => { if (!this.ended) { scope.postMessage = (data) => this.onmessage({ data }); globalThis.self = scope; scope.onmessage(); delete globalThis.self; } }, 0); }
    terminate() { this.ended = true; }
  }
  function WebGL2RenderingContext() {}
  WebGL2RenderingContext.prototype.getParameter = function () {}.bind(null);
  M.globals = {
    window: { innerWidth: w, innerHeight: h, screen: { width: w, height: h } },
    navigator: { deviceMemory: mem },
    document: { createElement: () => ({ getContext: (k, o) => (M.page++, open(k, o)) }) },
    OffscreenCanvas: class { getContext(k, o) { M.aside++; return open(k, o, { gpu, webgl, fast, half, named, ...aside }); } },
    Worker, WebGL2RenderingContext,
  };
  return M;
}
async function on(M, fn) {
  const was = Object.keys(M.globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  for (const [k, v] of Object.entries(M.globals)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  try { return await fn(M); } finally {
    for (const [k, d] of was) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
  }
}

// Opens the gate as the page does, with the renderer counted, not fetched.
function open(M, search = "?gfx=new", o = {}) {
  const r = { loads: 0, frames: [] };
  r.page = { localStorage: o.localStorage || memory(), addEventListener() {}, requestAnimationFrame: (f) => r.frames.push(f) };
  r.gate = next.nextGate(search, { early: true, aside: probeAside, storage: o.storage || memory(), page: r.page, load: () => { r.loads++; return { createWorld: () => ({}) }; } });
  return r;
}

test("the worker's probe tells what the page's probe tells", async () => {
  for (const o of [{}, { gpu: SOFT }, { fast: false }, { half: false }, { named: false }, { w: 390, h: 844 }, { mem: 4 }]) {
    await on(machine(o), async (M) => {
      const there = await probeAside();
      assert.equal(M.page, 0, "no context on the page");
      assert.equal(M.lost, 1, "the worker lets its context go");
      assert.ok(M.workers[0].ended, "and is ended");
      assert.match(M.workers[0].href, /js\/gameday\/probe-worker\.js$/);
      assert.deepEqual(there, probeDevice(), JSON.stringify(o));
    });
  }
});

test("where a worker can't tell, the page probes as before", async () => {
  for (const aside of [{ webgl: false }, { gone: true }]) await on(machine({ aside }), async () => assert.equal(await probeAside(), null));
  await on(machine(), async () => {
    globalThis.OffscreenCanvas = class { getContext() { throw new Error("no"); } };
    assert.equal(await probeAside(), null);
  });
  let w, quiet = false;
  const mute = (how) => () => (w = { postMessage() { setTimeout(() => how(this), 0); }, terminate() { this.ended = true; } });
  assert.equal(await probeAside(mute((x) => x.onerror({ preventDefault: () => (quiet = true) }))), null);
  assert.ok(quiet && w.ended, "a worker that failed to load is no page error");
  assert.equal(await probeAside(mute(() => {}), 5), null, "a worker that never answers");
  assert.ok(w.ended);
  w.onmessage({ data: { fast: true, gpu: GPU, halfFloat: true } });
  assert.equal(await probeAside(() => ({ postMessage() { throw new Error("closed"); }, terminate() {} })), null);
  assert.equal(probeAside(() => { throw new Error("refused"); }), null);
  for (const k of ["Worker", "OffscreenCanvas", "WebGL2RenderingContext"]) {
    await on(machine(), async () => { globalThis[k] = undefined; assert.equal(probeAside(), null, k); });
  }
  // A GPU name given on the page is the one that counts.
  await on(machine(), async () => {
    globalThis.WebGL2RenderingContext.prototype.getParameter = function () { return SOFT; };
    assert.equal(probeAside(), null);
  });

  // Whatever the worker lacks, the page's answer decides.
  for (const aside of [{ webgl: false }, { fast: false }, { half: false }, { named: false }, { gpu: SOFT }]) {
    await on(machine({ aside }), async (M) => {
      const r = open(M);
      assert.equal(await r.gate.probed, false);
      await nap();
      assert.deepEqual([M.page, r.loads], [1, 1], JSON.stringify(aside));
    });
  }
  await on(machine({ webgl: false }), async (M) => {
    const r = open(M);
    await r.gate.probed;
    assert.ok(M.page > 0);
    assert.equal(r.gate.hasWebgl(), false);
    assert.equal(r.loads, 0);
  });
  await on(machine(), async (M) => {
    globalThis.Worker = undefined;
    const r = open(M);
    assert.equal(r.gate.probed, undefined);
    await nap();
    assert.deepEqual([M.page, r.loads], [1, 1]);
  });
});

test("First Person waits for the worker and opens no context on the page", async () => {
  await on(machine(), async (M) => {
    const r = open(M);
    assert.equal(M.workers.length, 1, "asked at once");
    await Promise.resolve();
    assert.deepEqual([M.page, r.loads], [0, 0], "nothing fetched before the answer");
    assert.equal(await r.gate.probed, true);
    await nap();
    assert.equal(r.loads, 1);
    assert.equal(r.gate.hasWebgl(), true);
    assert.equal(r.gate.choose(theme).renderer, "new");
    assert.equal(M.page, 0);
  });
  await on(machine({ gpu: SOFT }), async (M) => {
    const r = open(M, "?gfx=force");
    assert.equal(await r.gate.probed, true);
    await nap();
    assert.deepEqual([M.page, r.loads], [0, 1]);
  });
});

test("phones, software GPUs and ?gfx=old still fetch nothing of the new renderer", async () => {
  const saved = memory(), chose = memory(), fell = memory();
  saved.setItem("qb-fp:v1", JSON.stringify({ quality: "low" }));
  chose.setItem("qb.gfx.choice", "standard");
  rememberGfxFall(Date.now(), fell);
  for (const [o, search, g] of [
    [{ w: 390, h: 844 }], [{ mem: 4 }],
    [{}, "?gfx=new&quality=low"], [{}, "?gfx=new", { localStorage: saved }], [{}, "?gfx=new", { storage: chose }], [{}, "?gfx=new", { storage: fell }],
  ]) {
    await on(machine(o), async (M) => {
      const r = open(M, search, g);
      assert.equal(r.gate.probed, undefined);
      await nap();
      assert.deepEqual([M.workers.length, r.loads], [0, 0], JSON.stringify(o) + search);
    });
  }
  for (const o of [{ gpu: SOFT }, { fast: false }, { half: false }]) {
    await on(machine(o), async (M) => {
      const r = open(M);
      await r.gate.probed;
      await nap();
      assert.equal(r.loads, 0, JSON.stringify(o));
      assert.equal(r.gate.hasWebgl(), true, "today's renderer still draws");
      assert.equal(r.gate.choose(theme).renderer, "current");
    });
  }
  await on(machine(), async (M) => {
    assert.equal(open(M, "?gfx=old").gate, null);
    if (!policy.GFX_DEFAULT) assert.equal(open(M, "").gate, null);
    assert.equal(M.workers.length + M.page, 0);
  });
});

test("the menus' graphics row works on the worker's answer, and before it", async () => {
  for (const early of [false, true]) {
    await on(machine(), async (M) => {
      const storage = memory();
      const r = open(M, "?gfx=new", { storage });
      const row = r.page.fpMenusQueue[0];
      if (!early) await r.gate.probed;
      assert.equal(row.id, "graphics.renderer");
      assert.equal(row.when(), true);
      assert.equal(row.get(), "enhanced");
      row.set("standard");
      assert.equal(row.get(), "standard");
      assert.equal(storage.getItem("qb.gfx.choice"), "standard");
      await r.gate.probed;
      await nap();
      assert.equal(row.get(), "standard");
      if (early) assert.equal(r.loads, 0, "a choice made meanwhile holds");
      row.set("enhanced");
      assert.equal(row.get(), "enhanced");
      assert.equal(M.page, early ? 1 : 0);
    });
  }
  await on(machine({ gpu: SOFT }), async (M) => {
    const r = open(M);
    await r.gate.probed;
    assert.equal(r.page.fpMenusQueue[0].when(), false);
  });
});

// The start of main.js, run against stand-ins.
function boot(probed, search = "") {
  const main = src("fp/js/main.js");
  const code = main.slice(main.indexOf("const paintFrame"));
  const B = { made: [], games: 0, timers: [] };
  const env = {
    gfx: { probed }, params: new URLSearchParams(search), bench: null, practice: null,
    requestAnimationFrame: (f) => setTimeout(f, 0),
    setTimeout: (f, ms) => (B.timers.push(ms), setTimeout(f, 0)), clearTimeout,
    showLoading() {}, showMenu() {}, showPreview() {}, warmDaily() {},
    newGame: () => B.games++, startSituationGame: () => (B.games++, true),
    initPicture: ({ preview }) => { if (!B.made.length) B.made.push(preview ? "preview" : "game"); return true; },
  };
  const run = new Function(...Object.keys(env), `let pictureReady = false, pictureFailed = false, pictureTimer = 0;\n${code}\nreturn ensurePicture;`);
  B.ensure = run(...Object.values(env));
  return B;
}

test("the page makes its picture once the worker has answered", async () => {
  const held = () => { let ok; const p = new Promise((r) => (ok = r)); return { p, ok }; };
  let a = held(), B = boot(a.p);
  await nap(10);
  assert.deepEqual(B.made, []);
  a.ok(true);
  await nap(10);
  assert.deepEqual([B.made, B.timers], [["preview"], []], "at once");

  a = held(); B = boot(a.p);
  a.ok(false);
  await nap(15);
  assert.deepEqual([B.made, B.timers], [["preview"], [60]], "after a fallback, as before");
  B = boot(undefined);
  await nap(15);
  assert.deepEqual([B.made, B.timers], [["preview"], [60]]);

  // A game started before the answer.
  a = held(); B = boot(a.p);
  let ready = false;
  B.ensure().then((v) => (ready = v));
  await nap(15);
  assert.deepEqual([B.made, ready], [[], false]);
  a.ok(true);
  await nap(10);
  assert.deepEqual([B.made, ready], [["game"], true]);

  for (const q of ["?autostart", "?situation=x"]) {
    a = held(); B = boot(a.p, q);
    await nap(15);
    assert.equal(B.games, 0);
    a.ok(true);
    await nap(10);
    assert.equal(B.games, 1, q);
  }
});
