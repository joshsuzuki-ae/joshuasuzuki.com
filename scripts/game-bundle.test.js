import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dailyRequest } from "../qb/js/app/daily-request.js";
import { createGame, snapSetup } from "../qb/js/sim/game.js";
import { GFX_LOOKS, GFX_DEFAULT } from "../qb/js/gameday/policy.js";
import { bundleGames, PAGES, IMMUTABLE, NO_STORE, DEFAULT_PREFIX } from "./game-bundle/bundle.js";
import { narrow } from "./game-bundle/narrow.js";
import { publish, planRetention, RETAIN_DAYS } from "./game-bundle/publish.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PREFIX = DEFAULT_PREFIX;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "game-bundle-test-"));
let built;

before(async () => {
  built = await bundleGames({ root: ROOT, out: path.join(tmp, "site"), prefix: PREFIX });
});
after(() => {
  try {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (e) {
    // A leftover temp folder is no reason to fail the check.
    console.warn(`could not remove ${tmp}: ${e.message}`);
  }
});

const readOut = (file) => fs.readFileSync(path.join(built.out, file), "utf8");
const attr = (html, name) => {
  const m = html.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? m[1].trim().split(/\s+/).filter(Boolean) : [];
};
const fromPage = (page, ref) =>
  ref.startsWith("/") ? ref.slice(`/${PREFIX}/`.length) : path.posix.join(path.posix.dirname(page), ref);

test("each page loads one hashed entry bundle and no single modules", () => {
  const hashed = new Set(built.files);
  for (const e of built.entries) {
    const html = readOut(e.page);
    assert.deepEqual(attr(html, "data-main").map((r) => fromPage(e.page, r)), [e.file]);
    assert.deepEqual(attr(html, "data-preload"), []);
    const refs = [...attr(html, "data-css"), ...attr(html, "data-font-preload"), ...attr(html, "data-main")];
    refs.push(html.match(/<script\s[^>]*src="([^"]+)"/)[1], html.match(/rel="icon"[^>]*href="([^"]+)"/)[1]);
    for (const r of refs) assert.ok(hashed.has(fromPage(e.page, r)), `${e.page} loads ${r}`);
    const csp = (s) => s.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/)[1];
    assert.equal(csp(html), csp(fs.readFileSync(path.join(ROOT, e.page), "utf8")));
  }
  for (const f of built.files) assert.match(f, /-[0-9a-f]{12}(\.[a-z0-9]+|\/)/, f);
});

test("bundles name only hashed files", () => {
  const hashed = new Set(built.files);
  for (const f of built.files.filter((x) => /\.(js|css)$/.test(x))) {
    const text = readOut(f);
    const dir = path.posix.dirname(f);
    const refs = [
      ...[...text.matchAll(/new URL\(["`]([^"`$]*)[^)]*import\.meta\.url\)/g)].map((m) => m[1]),
      ...[...text.matchAll(/(?:import\(|from)"(\.\.?\/[^"]+\.js)"/g)].map((m) => m[1]),
      ...(f.endsWith(".css") ? [...text.matchAll(/url\("(\.\.?\/[^"]+)"\)/g)].map((m) => m[1]) : []),
    ];
    for (const r of refs) {
      const target = path.posix.join(dir, r);
      if (r.endsWith("/")) assert.ok(fs.statSync(path.join(built.out, target)).isDirectory(), `${f}: ${r}`);
      else assert.ok(hashed.has(target), `${f}: ${r}`);
    }
    assert.doesNotMatch(text, /cache:"no-cache"/, f);
  }
});

test("Gameday is one lazy file and the workers are bundled", () => {
  const qb = built.entries.find((e) => e.page === "qb/index.html");
  assert.ok(qb.lazy);
  const main = readOut(qb.file);
  assert.ok(main.includes(`import("./${path.posix.basename(qb.lazy)}")`));
  assert.ok(!main.includes("Three.js Authors"));
  assert.ok(readOut(qb.lazy).includes(`from"./${path.posix.basename(qb.file)}"`));
  const sources = built.workers.map((w) => w.source);
  assert.ok(sources.includes("qb/js/sim/oracle-worker.js"));
  assert.ok(sources.includes("qb/js/render/paint-worker.js"));
});

const GFX = "qb/gfx/render/world.js";
const refsOf = (f) => {
  const dir = path.posix.dirname(f), text = readOut(f);
  return [...text.matchAll(/new URL\(["`]([^"`$]*)[^)]*import\.meta\.url\)/g)].map((m) => path.posix.join(dir, m[1]));
};
const chunksUnder = (under) => built.entries.flatMap((e) => Object.entries(e.chunks).filter(([s]) => s.startsWith(under)).map(([, f]) => f));
// The new renderer's files: its chunks and the assets only they name.
function gfxFiles() {
  const chunks = chunksUnder("qb/gfx/");
  const rest = [...built.files.filter((f) => /\.(js|css)$/.test(f) && !chunks.includes(f)), ...built.entries.map((e) => e.page)];
  const others = [...new Set(rest.map(readOut))].join("\n");
  const assets = new Set([...chunks.flatMap(refsOf).filter((r) => !others.includes(r.replace(/\/$/, "").split("/").pop()))]);
  return {
    has: (f) => chunks.includes(f) || assets.has(f) || [...assets].some((a) => a.endsWith("/") && f.startsWith(a)),
    assets,
  };
}

test("the new renderer ships apart from the games' own bundles", () => {
  const fp = built.entries.find((e) => e.page === "qb/fp/index.html");
  const chunk = fp.chunks[GFX];
  assert.ok(chunk, "First Person has the new renderer's chunk");
  const main = readOut(fp.file), lazy = readOut(chunk);
  assert.ok(main.includes(`import("./${path.posix.basename(chunk)}")`));
  assert.ok(!main.includes(`from"./${path.posix.basename(chunk)}"`));
  assert.ok(lazy.includes(`from"./${path.posix.basename(fp.file)}"`), "it shares the entry's modules");
  assert.ok(!main.includes("gfx: software rendering"), "its code is not in the entry bundle");
  assert.ok(lazy.includes("gfx: software rendering"));
  assert.ok(gfxFiles().assets.size >= 5);
  for (const own of ["characters", "crowd"]) assert.ok(!built.files.some((f) => /\/bundles\/assets-[0-9a-f]+\//.test(f) && f.includes(`/${own}/`)), `the ${own} assets ship once`);
  for (const e of built.entries) for (const c of chunksUnder("qb/gfx/")) assert.ok(!readOut(e.page).includes(path.posix.basename(c)));
});

test("the same source builds the same names", async () => {
  const again = await bundleGames({ root: ROOT, out: path.join(tmp, "again"), prefix: PREFIX });
  assert.deepEqual(again.files, built.files);
});

test("worker bundles load and the oracle keys a snap as the source does", async () => {
  const run = async (file, msg) => {
    const sent = [];
    globalThis.self = globalThis;
    globalThis.postMessage = (m) => sent.push(m);
    delete globalThis.onmessage;
    await import(pathToFileURL(file).href);
    assert.equal(typeof globalThis.onmessage, "function", file);
    if (msg) globalThis.onmessage({ data: msg });
    return sent;
  };
  try {
    for (const w of built.workers) {
      const file = path.join(built.out, w.file);
      if (w.source !== "qb/js/sim/oracle-worker.js") {
        await run(file);
        continue;
      }
      const { knobs, options } = dailyRequest("2026-12-20", "reid");
      const g = createGame("daily", knobs, { ...options, firstOnly: true });
      const setup = structuredClone(snapSetup(g, { ...g.scenarios[0], analysis: null }));
      const msg = { id: 1, type: "analyze", setup };
      const got = await run(file, msg);
      const want = await run(path.join(ROOT, w.source), msg);
      assert.ok(got.length > 0);
      assert.deepEqual(structuredClone(got), structuredClone(want));
    }
  } finally {
    delete globalThis.self;
    delete globalThis.postMessage;
    delete globalThis.onmessage;
  }
});

test("publishing uploads hashed files before pages and sets their caching", async () => {
  const calls = [];
  const aws = (args) => {
    calls.push(args);
    return args[1] === "list-objects-v2" ? "{}" : "";
  };
  await publish({ bucket: "b", prefix: PREFIX, aws, now: 0 });
  const flag = (args, k) => args[args.indexOf(k) + 1];
  const copies = calls.filter((c) => c[1] === "cp");
  assert.equal(copies.length, 2);
  for (const c of copies) assert.equal(flag(c, "--cache-control"), IMMUTABLE);
  const puts = calls.filter((c) => c[1] === "put-object");
  for (const c of puts) assert.equal(flag(c, "--cache-control"), NO_STORE);
  const keys = puts.map((c) => flag(c, "--key"));
  for (const { page } of PAGES) {
    const dir = `${PREFIX}/${path.posix.dirname(page)}`;
    for (const k of [`${PREFIX}/${page}`, dir, `${dir}/`]) assert.ok(keys.includes(k), k);
  }
  assert.ok(calls.indexOf(copies[1]) < calls.indexOf(puts[0]));
  for (const c of calls.filter((x) => x[1] === "sync" && /\/(qb|playbook)\/$/.test(x[3]))) {
    assert.ok(c.includes("bundles/*") && c.includes("index.html"));
  }
});

test("retired bundles stay for a while after a deploy", () => {
  const day = 24 * 60 * 60 * 1000;
  const first = planRetention({ existing: [], current: ["a", "b"], previous: null, now: 0 }).record;
  const later = 30 * day;
  const second = planRetention({ existing: ["a", "b"], current: ["b", "c"], previous: first, now: later });
  assert.deepEqual(second.drop, []);
  const third = planRetention({ existing: ["a", "b", "c"], current: ["b", "c"], previous: second.record, now: later + day });
  assert.deepEqual(third.drop, []);
  const fourth = planRetention({ existing: ["a", "b", "c"], current: ["b", "c"], previous: third.record, now: later + (RETAIN_DAYS + 1) * day });
  assert.deepEqual(fourth.drop, ["a"]);
});

test("both deploy paths publish the bundles", () => {
  for (const f of [".github/workflows/deploy.yml", "deploy.sh"]) {
    const text = fs.readFileSync(path.join(ROOT, f), "utf8");
    assert.match(text, /node scripts\/game-bundle\/publish\.js "\$\{S3_BUCKET\}" "\$\{GAMES_PREFIX\}"/, f);
  }
});

function findChrome() {
  const list = [
    process.env.CHROME_PATH,
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ];
  return list.find((p) => p && fs.existsSync(p));
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".mp3": "audio/mpeg" };

function serve(seen, instead = new Map()) {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = url.startsWith(`/${PREFIX}/`) ? url.slice(PREFIX.length + 2) : url.slice(1);
    if (file.endsWith("/")) file += "index.html";
    if (instead.has(file)) {
      const body = instead.get(file);
      seen.push({ file, status: body === null ? 404 : 200 });
      res.writeHead(body === null ? 404 : 200, { "content-type": TYPES[".js"], "cache-control": "no-store" }).end(body || "");
      return;
    }
    const full = path.join(built.out, file);
    if (!full.startsWith(built.out) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
      seen.push({ file, status: 404 });
      res.writeHead(404).end();
      return;
    }
    seen.push({ file, status: 200 });
    res.writeHead(200, { "content-type": TYPES[path.extname(full)] || "application/octet-stream" });
    res.end(fs.readFileSync(full));
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

async function launch(chrome) {
  const dir = fs.mkdtempSync(path.join(tmp, "chrome-"));
  const proc = spawn(chrome, ["--headless=new", "--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"], detached: true });
  const ws = await new Promise((resolve, reject) => {
    let buf = "";
    proc.stderr.on("data", (d) => {
      buf += d;
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) resolve(m[1]);
    });
    proc.on("exit", (c) => reject(new Error(`Chrome exited ${c}: ${buf}`)));
  });
  const sock = new WebSocket(ws);
  await new Promise((r, j) => ((sock.onopen = r), (sock.onerror = j)));
  let id = 0;
  const waiting = new Map();
  const listeners = [];
  sock.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && waiting.has(m.id)) {
      const [ok, no] = waiting.get(m.id);
      waiting.delete(m.id);
      m.error ? no(new Error(m.error.message)) : ok(m.result);
    } else if (m.method) for (const l of listeners) l(m);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((ok, no) => {
      waiting.set(++id, [ok, no]);
      sock.send(JSON.stringify({ id, method, params, sessionId }));
    });
  const close = async () => {
    const gone = new Promise((r) => proc.once("exit", r));
    send("Browser.close").catch(() => {});
    let timer;
    await Promise.race([gone, new Promise((r) => (timer = setTimeout(r, 5000)))]);
    clearTimeout(timer);
    sock.close();
    // Chrome's helpers share its process group and can outlive it.
    try { process.kill(-proc.pid, "SIGKILL"); } catch {}
    await gone;
    for (let i = 0; i < 50; i++) {
      try { process.kill(-proc.pid, 0); } catch { break; }
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  return { send, listeners, close };
}

const READY = {
  "qb/index.html": `!!document.querySelector(".tv-lead") && !document.querySelector("[data-overlay] .tv-loading")`,
  // Without WebGL 2 the page says so, which also shows its bundle ran.
  "qb/fp/index.html": `(!!document.querySelector(".tv-lead") && !document.querySelector("[data-overlay] .tv-loading")) || /needs WebGL 2/.test(document.body?.innerText || "")`,
  "playbook/index.html": `!!window.__playbookDebug`,
};

test("the bundled pages load in a browser", async (t) => {
  const chrome = findChrome();
  if (!chrome) {
    assert.ok(!process.env.CI, "CI needs Chrome to load the bundled pages");
    t.skip("no Chrome found; set CHROME_PATH to load the bundled pages");
    return;
  }
  const seen = [];
  const server = await serve(seen);
  const browser = await launch(chrome);
  const hashed = new Set(built.files);
  try {
    const base = `http://127.0.0.1:${server.address().port}/${PREFIX}/`;
    for (const e of built.entries) {
      seen.length = 0;
      const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
      const errors = [];
      const workers = [];
      browser.listeners.length = 0;
      browser.listeners.push((m) => {
        if (m.sessionId !== sessionId) return;
        if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
        if (m.method === "Target.attachedToTarget" && m.params.targetInfo.type === "worker") workers.push(m.params.targetInfo.url);
      });
      await browser.send("Runtime.enable", {}, sessionId);
      await browser.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId);
      const evaluate = async (expression) => {
        const r = await browser.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
      };
      // First Person opens on a date whose Daily is shipped.
      const shipped = e.page === "qb/fp/index.html" ? built.files.find((f) => /\/bundles\/dailies-[0-9a-f]+\/\d{4}-\d\d-\d\d-mccarthy\.json$/.test(f)) : null;
      if (e.page === "qb/fp/index.html") assert.ok(shipped, "the shipped Dailies are bundled");
      const query = [GFX_DEFAULT && "gfx=old", shipped && `debug&date=${path.posix.basename(shipped).slice(0, 10)}`].filter(Boolean).join("&");
      await browser.send("Page.navigate", { url: base + path.posix.dirname(e.page) + (query ? `/?${query}` : "/") }, sessionId);
      const until = Date.now() + 90000;
      while (!(await evaluate(READY[e.page]).catch(() => false))) {
        assert.deepEqual(errors, [], e.page);
        assert.ok(Date.now() < until, `${e.page} did not come up`);
        await new Promise((r) => setTimeout(r, 200));
      }
      const own = gfxFiles();
      for (const s of seen) assert.ok(!own.has(s.file), `${e.page} fetched ${s.file} of the new renderer unasked`);
      for (const [source, lazy] of Object.entries(e.chunks)) {
        const names = await evaluate(`import(${JSON.stringify(`/${PREFIX}/${lazy}`)}).then((m) => Object.keys(m))`);
        if (source === "qb/js/gameday/index.js") assert.ok(names.includes("createGameday"));
        if (source === GFX) assert.ok(names.includes("createWorld"));
      }
      await new Promise((r) => setTimeout(r, 1000));
      assert.deepEqual(errors, [], e.page);
      for (const s of seen) {
        if (s.file === e.page || s.file === "favicon.ico" || s.file === "") continue;
        // A date with no shipped first snap is asked for and not found.
        if (s.status === 404 && /\/bundles\/first-snaps-/.test(s.file)) continue;
        assert.ok(s.status === 200 && hashed.has(s.file), `${e.page} fetched ${s.file} (${s.status})`);
      }
      assert.ok(seen.some((s) => s.file === e.file));
      if (shipped) {
        const dailies = () => seen.filter((s) => /\/bundles\/dailies-/.test(s.file)).map((s) => s.file);
        assert.deepEqual(dailies(), [shipped], "First Person fetched the one Daily it needs");
        assert.ok(!workers.some((w) => /oracle-worker/.test(w)), "and started no worker for it");
        // A date with none is drawn by the worker.
        await evaluate(`(window.qbFp.flow.buildDaily("2020-01-01"), true)`);
        const by = Date.now() + 20000;
        while (!workers.some((w) => /oracle-worker/.test(w)) && Date.now() < by) await new Promise((r) => setTimeout(r, 100));
        assert.ok(workers.some((w) => /oracle-worker/.test(w)), `${e.page} started no oracle worker for an unshipped date`);
      }
      if (e.page.startsWith("qb/")) {
        assert.ok(workers.length > 0, `${e.page} started no worker`);
        for (const w of workers) assert.ok(hashed.has(new URL(w).pathname.slice(PREFIX.length + 2)), w);
      }
      await browser.send("Target.closeTarget", { targetId });
    }
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
});

// Stands in for the new renderer's chunk, whose world takes software
// rendering too long to build here. It lets the test take its context away.
const STAND_IN = `export function createWorld(canvas) {
  const gl = canvas.getContext("webgl2");
  let lost = null, ready = false;
  window.__standIn = { draws: 0, lose: () => gl.getExtension("WEBGL_lose_context").loseContext() };
  canvas.addEventListener("webglcontextlost", () => lost && lost());
  return {
    get isReady() { return ready; }, error: "",
    prepare: async () => { ready = true; },
    resize() {}, setQuality() {}, setSnap() {}, dispose() {}, retryPlayers() {},
    onLost(fn) { lost = fn; },
    draw() { window.__standIn.draws++; return { players: new Map(), ball: null }; },
    screen: () => null, ground: () => null, gpu: () => "stand-in",
    stats: () => ({ calls: 0, triangles: 0, rung: 0, scale: 1, shadow: 0, players: { ready, error: "" } }),
  };
}`;

// Makes this machine pass for a desktop with a GPU, so that the rules
// about the device let the new renderer in without ?gfx=force.
const CAPABLE = `(() => {
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, o) { return get.call(this, kind, o && { ...o, failIfMajorPerformanceCaveat: false }); };
  for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) {
    const param = C.prototype.getParameter;
    C.prototype.getParameter = function (p) { return p === 0x9246 ? "Test GPU" : param.call(this, p); };
  }
  for (const k of ["width", "height"]) Object.defineProperty(Screen.prototype, k, { get: () => 1200 });
  Object.defineProperty(Navigator.prototype, "deviceMemory", { get: () => 8 });
})()`;

test("in a browser the new renderer loads only when chosen, and fails back to today's", async (t) => {
  const chrome = findChrome();
  if (!chrome) {
    assert.ok(!process.env.CI, "CI needs Chrome to load First Person");
    t.skip("no Chrome found; set CHROME_PATH");
    return;
  }
  const chunk = built.entries.find((e) => e.page === "qb/fp/index.html").chunks[GFX];
  const own = gfxFiles();
  const kickoff = Object.keys(GFX_LOOKS).find((k) => k.endsWith("/clear")).split("/")[0];
  // A clear day. Later looks only add to GFX_LOOKS.
  const game = `debug&autostart&date=2026-12-29&kickoff=${kickoff}`;
  const seen = [], instead = new Map();
  const server = await serve(seen, instead);
  const browser = await launch(chrome);
  const shown = `(() => { const q = window.qbFp; return !!q && !!q.app.state && !!q.picture && q.picture.stats().players.ready && document.querySelector("[data-overlay]").hidden; })()`;
  const choice = `(window.qbFp.picture.choice || { renderer: "default", reason: "" })`;
  try {
    const open = async (query, { capable = false } = {}) => {
      seen.length = 0;
      const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
      const errors = [];
      browser.listeners.length = 0;
      browser.listeners.push((m) => m.sessionId === sessionId && m.method === "Runtime.exceptionThrown" && errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
      await browser.send("Runtime.enable", {}, sessionId);
      await browser.send("Emulation.setDeviceMetricsOverride", { width: capable ? 1000 : 640, height: 400, deviceScaleFactor: 0.5, mobile: false }, sessionId);
      if (capable) {
        await browser.send("Page.enable", {}, sessionId);
        await browser.send("Page.addScriptToEvaluateOnNewDocument", { source: CAPABLE }, sessionId);
      }
      const evaluate = async (expression) => {
        const r = await browser.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
      };
      await browser.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/${PREFIX}/qb/fp/?${game}&${query}` }, sessionId);
      const until = async (expression) => {
        const end = Date.now() + 60000;
        while (!(await evaluate(expression).catch(() => false))) {
          assert.deepEqual(errors, [], query);
          assert.ok(Date.now() < end, `${query || "no flag"}: never ${expression}`);
          await new Promise((r) => setTimeout(r, 200));
        }
      };
      await until(shown);
      return { evaluate, until, done: async () => { assert.deepEqual(errors, [], query); await browser.send("Target.closeTarget", { targetId }); } };
    };
    const fetched = () => seen.filter((s) => own.has(s.file)).map((s) => s.file);

    let p = await open(GFX_DEFAULT ? "gfx=old" : "");
    assert.equal((await p.evaluate(choice)).renderer, "default");
    assert.deepEqual(fetched(), [], "nothing of the new renderer unasked");
    await p.done();

    // Software rendering and a short window each keep today's renderer.
    instead.set(chunk, null);
    const asked = GFX_DEFAULT ? "" : "gfx=new";
    p = await open(asked);
    assert.deepEqual(await p.evaluate(choice), { renderer: "current", look: null, reason: (await p.evaluate(choice)).reason });
    assert.notEqual((await p.evaluate(choice)).reason, "load-failed");
    assert.deepEqual(fetched(), [], "nothing of the new renderer when a rule says no");
    await p.done();

    // The same page on a device that may have it. A fixed level keeps the
    // pace of this machine out of it.
    const able = { capable: true }, fixed = `${asked}&level=0`;
    p = await open(fixed, able);
    assert.equal((await p.evaluate(choice)).reason, "load-failed");
    assert.deepEqual(fetched(), [chunk]);
    await p.done();

    instead.set(chunk, STAND_IN);
    p = await open(fixed, able);
    assert.deepEqual([(await p.evaluate(choice)).renderer, (await p.evaluate(choice)).reason], ["new", GFX_DEFAULT ? "default" : "flag"]);
    await p.until("window.__standIn.draws > 0");
    await p.evaluate(`(window.__old = document.querySelector("[data-canvas]"), window.__standIn.lose())`);
    await p.until(`${choice}.reason === "context-lost" && ${shown}`);
    assert.ok(await p.evaluate(`document.querySelector("[data-canvas]") !== window.__old && document.querySelectorAll("[data-canvas]").length === 1`));
    assert.ok(await p.evaluate(`window.qbFp.picture.stats().renderer === "current" && !document.querySelector(".fp-lost")`));
    await p.done();
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
});

test("qb bundles stay within Latin-1 and their patterns mean the same", async () => {
  for (const f of built.files.filter((x) => x.startsWith("qb/") && x.endsWith(".js"))) {
    const at = readOut(f).search(/[\u0100-\uffff]/);
    assert.equal(at, -1, `${f}: ${readOut(f).slice(Math.max(0, at - 40), at + 40)}`);
  }
  const esbuild = createRequire(import.meta.url)("./game-bundle/node_modules/esbuild");
  const pats = [/[–—]/g, /a\/b[/–]+/u, /\–x/i, /[😀]/u, /x\\→/];
  const src = `const q=8/2/2;export default [${pats.map(String).join(",")},q];`;
  const out = await narrow(esbuild, src);
  assert.doesNotMatch(out, /[\u0100-\uffff]/);
  const got = (await import(`data:text/javascript,${encodeURIComponent(out)}`)).default;
  assert.equal(got.pop(), 2);
  pats.forEach((p, i) => {
    assert.equal(got[i].flags, p.flags);
    for (const s of ["–", "—", "a/b/–", "–X", "😀", "x\\→", "u2013", "b"]) assert.equal(s.replace(new RegExp(got[i]), "#"), s.replace(new RegExp(p), "#"));
  });
  // What is no pattern is left alone.
  for (const t of ["const a=`/→/`;", "/*! /→/ */\nlet a=1;", "const a='→';"]) assert.equal(await narrow(esbuild, t), t);
  assert.equal(await narrow(esbuild, "const a=`/→/`,b=/←/;"), "const a=`/→/`,b=/\\u2190/;");
});
