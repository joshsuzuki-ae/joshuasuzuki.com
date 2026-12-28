import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dailyRequest } from "../qb/js/app/daily-request.js";
import { createGame, snapSetup } from "../qb/js/sim/game.js";
import { bundleGames, PAGES, IMMUTABLE, NO_STORE, DEFAULT_PREFIX } from "./game-bundle/bundle.js";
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

function serve(seen) {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = url.startsWith(`/${PREFIX}/`) ? url.slice(PREFIX.length + 2) : url.slice(1);
    if (file.endsWith("/")) file += "index.html";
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
      await browser.send("Page.navigate", { url: base + path.posix.dirname(e.page) + "/" }, sessionId);
      const until = Date.now() + 90000;
      while (!(await evaluate(READY[e.page]).catch(() => false))) {
        assert.deepEqual(errors, [], e.page);
        assert.ok(Date.now() < until, `${e.page} did not come up`);
        await new Promise((r) => setTimeout(r, 200));
      }
      if (e.lazy) {
        const names = await evaluate(`import(${JSON.stringify(`/${PREFIX}/${e.lazy}`)}).then((m) => Object.keys(m))`);
        assert.ok(names.includes("createGameday"));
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
