import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const QB_DIR = path.join(ROOT, "qb");
const SCAN_EXTS = new Set([".html", ".css", ".js", ".mjs", ".json"]);
const ROOT_ABS_QB = /(?:^|[\s"'`(=]|https?:\/\/[^\s"'`<>\/]+)\/qb(?:\/|["'`)?\s#>]|$)/;

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (SCAN_EXTS.has(path.extname(entry.name))) out.push(full);
  }
  return out;
}

test("no root-absolute /qb/ references exist in qb/ web assets", () => {
  const hits = [];
  for (const file of walk(QB_DIR)) {
    const rel = path.relative(ROOT, file);
    if (rel === "qb/js/gameday/vendor/three.module.min.js") continue;
    const lines = fs.readFileSync(file, "utf8").split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (ROOT_ABS_QB.test(lines[i])) hits.push(`${rel}:${i + 1}: ${lines[i].trim()}`);
    }
  }
  assert.deepEqual(hits, [], `Root-absolute /qb/ references found:\n${hits.join("\n")}`);
});

test("qb/index.html boots all local assets via relative paths and dir-boot.js", () => {
  const html = fs.readFileSync(path.join(QB_DIR, "index.html"), "utf8");
  const headMatch = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i);
  assert.ok(headMatch, "qb/index.html must have a <head>");
  const bootTag = headMatch[1].match(/<script\b[^>]*\bsrc="\/dir-boot\.js(?:\?[^"]*)?"[^>]*>/i);
  assert.ok(bootTag, "qb/index.html must load /dir-boot.js inside <head>");
  assert.ok(!/\b(?:async|defer)\b/i.test(bootTag[0]), "/dir-boot.js must be synchronous so written stylesheets block rendering");
  assert.ok(!/\btype="module"/i.test(bootTag[0]), "/dir-boot.js must be a classic script so document.write works");

  const attr = (name) => {
    const m = bootTag[0].match(new RegExp(`\\b${name}="([^"]+)"`, "i"));
    return m ? m[1].trim().split(/\s+/).filter(Boolean) : [];
  };

  const css = attr("data-css");
  const preload = attr("data-preload");
  const main = attr("data-main");
  assert.ok(css.length > 0, "data-css must list at least one stylesheet");
  assert.ok(preload.length > 0, "data-preload must list preloaded modules");
  assert.equal(main.length, 1, "data-main must name one entry module");

  for (const rel of [...css, ...preload, ...main]) {
    assert.ok(rel.startsWith("./"), `boot asset must be relative (./...): ${rel}`);
    const clean = rel.split(/[?#]/)[0];
    assert.ok(fs.existsSync(path.join(QB_DIR, clean)), `boot asset missing on disk: ${rel}`);
  }

  for (const [, target] of html.matchAll(/\b(?:href|src)="([^"]+)"/gi)) {
    assert.ok(!/^\/qb(?:\/|$|\?|#)/i.test(target), `disallowed /qb path in qb/index.html: ${target}`);
  }
});

test("createGameAudio resolves manifest.json relative to engine.js, not /qb/audio/", async () => {
  const { createGameAudio } = await import("../qb/js/audio/engine.js");
  const fetched = [];
  const origWindow = globalThis.window;
  const origFetch = globalThis.fetch;
  const origWarn = console.warn;

  class FakeAudioContext {
    constructor() {
      this.destination = {};
      this.currentTime = 0;
    }
    createDynamicsCompressor() {
      return { threshold: {}, knee: {}, ratio: {}, attack: {}, release: {}, connect() {} };
    }
    createGain() {
      return { gain: { value: 1 }, connect() {} };
    }
    createBiquadFilter() {
      return { type: "", frequency: {}, connect() {} };
    }
  }

  globalThis.window = { AudioContext: FakeAudioContext };
  console.warn = () => {};
  globalThis.fetch = async (url) => {
    fetched.push(String(url));
    throw new Error("stop after manifest url capture");
  };

  try {
    const audio = createGameAudio();
    await audio.load();
  } finally {
    console.warn = origWarn;
    if (origWindow === undefined) delete globalThis.window;
    else globalThis.window = origWindow;
    if (origFetch === undefined) delete globalThis.fetch;
    else globalThis.fetch = origFetch;
  }

  const expected = new URL("../qb/audio/manifest.json", import.meta.url).href;
  assert.deepEqual(fetched, [expected]);
});

test("dir-boot.js redirects slashless URLs without painting and writes parser-blocking tags on trailing-slash URLs", () => {
  const code = fs.readFileSync(path.join(ROOT, "dir-boot.js"), "utf8");

  function runBoot({
    pathname,
    search = "",
    hash = "",
    readyState = "loading",
    attrs = {
      "data-css": "./styles.css?v=2",
      "data-preload": "./js/main.js?v=2 ./js/sim/engine.js",
      "data-main": "./js/main.js?v=2",
    },
  }) {
    const replaced = [];
    const written = [];
    const appended = [];
    const docEl = { style: {} };

    const makeEl = (tag) => {
      const listeners = new Map();
      return {
        tag,
        listeners,
        addEventListener(type, fn) {
          listeners.set(type, [...(listeners.get(type) || []), fn]);
        },
        emit(type) {
          for (const fn of listeners.get(type) || []) fn();
        },
      };
    };

    const context = vm.createContext({
      location: {
        pathname,
        search,
        hash,
        replace(url) {
          replaced.push(url);
        },
      },
      document: {
        readyState,
        documentElement: docEl,
        currentScript: { getAttribute: (k) => attrs[k] || null },
        write(html) {
          written.push(html);
        },
        head: {
          appendChild(el) {
            appended.push(el);
          },
        },
        createElement: makeEl,
      },
    });

    vm.runInContext(code, context);
    return { replaced, written, appended, docEl };
  }

  const slashless = runBoot({ pathname: "/p/7k4m9x2v/qb", search: "?look=gameday&quality=4", hash: "#top" });
  assert.deepEqual(slashless.replaced, ["/p/7k4m9x2v/qb/?look=gameday&quality=4#top"]);
  assert.equal(slashless.docEl.style.display, "none", "hides document before redirect so body never flashes unstyled");
  assert.equal(slashless.written.length, 0, "no tags written before redirect");
  assert.equal(slashless.appended.length, 0, "no tags appended before redirect");

  const withSlash = runBoot({ pathname: "/p/7k4m9x2v/qb/" });
  assert.deepEqual(withSlash.replaced, []);
  assert.equal(withSlash.docEl.style.display, undefined);
  assert.equal(withSlash.written.length, 1, "writes parser-inserted tags synchronously while loading");
  assert.equal(
    withSlash.written[0],
    '<link rel="stylesheet" href="./styles.css?v=2">' +
      '<link rel="modulepreload" href="./js/main.js?v=2">' +
      '<link rel="modulepreload" href="./js/sim/engine.js">' +
      '<script type="module" src="./js/main.js?v=2"></script>'
  );
  assert.equal(withSlash.appended.length, 0);

  const multiSheet = runBoot({
    pathname: "/p/7k4m9x2v/qb/fp/",
    attrs: {
      "data-css": "../styles.css?v=2 ./fp.css?v=5&a=1",
      "data-main": "./js/main.js?v=4",
    },
  });
  assert.equal(multiSheet.written.length, 1);
  assert.equal(
    multiSheet.written[0],
    '<link rel="stylesheet" href="../styles.css?v=2">' +
      '<link rel="stylesheet" href="./fp.css?v=5&amp;a=1">' +
      '<script type="module" src="./js/main.js?v=4"></script>'
  );

  const indexHtml = runBoot({ pathname: "/p/7k4m9x2v/qb/index.html", readyState: "loading" });
  assert.deepEqual(indexHtml.replaced, []);
  assert.equal(indexHtml.written.length, 1);

  const fallback = runBoot({ pathname: "/qb/", readyState: "complete" });
  assert.deepEqual(fallback.replaced, []);
  assert.equal(fallback.written.length, 0, "never calls document.write once parsing finished");
  assert.equal(fallback.appended.length, 3);
  fallback.appended[0].emit("load");
  assert.equal(fallback.appended.length, 4);
  assert.equal(fallback.appended[3].type, "module");
  assert.equal(fallback.appended[3].src, "./js/main.js?v=2");
});
