import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { snapPlayName } from "../qb/js/app/snap-flow.js";
import { createGame as newTestGame, startSnap as startTestSnap, recordSnap } from "../qb/js/sim/game.js";
import { command, step } from "../qb/js/sim/engine.js";
import { KNOBS as TEST_KNOBS } from "../qb/js/sim/knobs.js";
import { unpack } from "../qb/js/app/first-snaps.js";
import { createScaler } from "../qb/js/gameday/policy.js";
import * as sheet from "../qb/js/ui/qb1-sheet.js";
import { SITUATIONS as ALL_SITUATIONS, startSituation } from "../qb/js/sim/situations.js";
import { applyPlay, applyTry } from "../qb/js/sim/series.js";
import * as sitUi from "../qb/js/ui/situations-ui.js";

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
  const fontPreload = attr("data-font-preload");
  const preload = attr("data-preload");
  const main = attr("data-main");
  assert.ok(css.length > 0, "data-css must list at least one stylesheet");
  assert.equal(fontPreload.length, 3, "data-font-preload must preload the three Barlow Condensed woff2 weights");
  assert.ok(preload.length > 0, "data-preload must list preloaded modules");
  assert.equal(main.length, 1, "data-main must name one entry module");

  for (const rel of [...css, ...fontPreload, ...preload, ...main]) {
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

  const withFonts = runBoot({
    pathname: "/qb/",
    attrs: {
      "data-css": "./styles.css?v=3 ./broadcast.css?v=1",
      "data-font-preload": "./fonts/barlow-condensed-latin-600-normal.woff2",
      "data-main": "./js/main.js?v=3",
    },
  });
  assert.equal(
    withFonts.written[0],
    '<link rel="stylesheet" href="./styles.css?v=3">' +
      '<link rel="stylesheet" href="./broadcast.css?v=1">' +
      '<link rel="preload" as="font" type="font/woff2" href="./fonts/barlow-condensed-latin-600-normal.woff2" crossorigin>' +
      '<script type="module" src="./js/main.js?v=3"></script>'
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

test("shared broadcast menu files stand on their own and cover all 30 situations", async () => {
  const bCss = fs.readFileSync(path.join(QB_DIR, "broadcast.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const bJs = fs.readFileSync(path.join(QB_DIR, "js", "broadcast.js"), "utf8");
  const styles = fs.readFileSync(path.join(QB_DIR, "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const mainSrc = fs.readFileSync(path.join(QB_DIR, "js", "main.js"), "utf8");
  const html = fs.readFileSync(path.join(QB_DIR, "index.html"), "utf8");

  const fonts = [...bCss.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.equal(fonts.length, 3, "broadcast.css loads the three local Barlow Condensed font faces");
  assert.doesNotMatch(bCss, /font-display:\s*block/, "broadcast.css uses font-display: swap so words never go blank");
  const gCss = fs.readFileSync(path.join(QB_DIR, "gameday.css"), "utf8");
  assert.doesNotMatch(gCss, /font-display:\s*block/, "gameday.css uses font-display: swap");
  const gFonts = [...gCss.matchAll(/url\("([^"]+)"\)/g)].map((m) => path.resolve(QB_DIR, m[1]));
  assert.equal(gFonts.length, 4, "gameday.css keeps all four Barlow Condensed faces for standalone callers like bench.html and HC1");
  for (const rel of fonts) assert.ok(gFonts.includes(path.resolve(QB_DIR, rel)), `gameday.css shares exact font URL: ${rel}`);
  const bootFonts = html.match(/data-font-preload="([^"]+)"/)[1].trim().split(/\s+/);
  assert.deepEqual(bootFonts, fonts, "qb/index.html preloads the exact font URLs broadcast.css asks for");
  for (const rel of fonts) assert.ok(fs.existsSync(path.resolve(QB_DIR, rel)), `missing font: ${rel}`);
  assert.doesNotMatch(bCss, /(^|[\s,(])\.(?!tv\b|long\b|more\b)[a-z]/m, "broadcast.css depends on no game-specific classes");
  assert.deepEqual([...bJs.matchAll(/from "([^"]+)"/g)].map((m) => m[1]), ["./ui/dom.js", "./situation-words.js"]);
  assert.match(bJs, /el\.tabIndex = -1[\s\S]*el\.focus\(\{ preventScroll: true \}\)/, "opening Situations focuses the list container");
  assert.match(bCss, /\.tv-back:focus-visible\s*\{[^}]*outline-offset:\s*-8px/, "Back button focus ring stays clear of the paper beside it");
  assert.match(bCss, /\.tv-controls li > span:last-child\s*\{[^}]*flex-shrink:\s*0/, "control keycap groups do not shrink");
  assert.match(bCss, /\.tv-controls kbd\s*\{[^}]*white-space:\s*nowrap/, "control keycaps do not wrap");
  assert.match(bCss, /@media\s*\(max-width:\s*760px\)\s*\{[^}]*\.tv-sheet:has\(\.tv-controls ~ \.tv-controls\)/, "control lists stack to one column at <= 760px in either orientation");

  const slowBuildJs = fs.readFileSync(path.join(QB_DIR, "js", "ui", "slow-build.js"), "utf8");
  const drawn = new Set((bJs + mainSrc + slowBuildJs + html).match(/\btv-[a-z-]+[a-z]\b/g));
  const styled = new Set([...(bCss + "\n" + styles).matchAll(/\.(tv-[a-z-]+)/g)].map((m) => m[1]));
  assert.deepEqual([...drawn].filter((c) => !styled.has(c)), [], "every drawn tv-* class has CSS rules");
  assert.deepEqual([...styled].filter((c) => !drawn.has(c)), [], "no orphaned tv-* CSS rules");

  const { ALL, GROUPS, SHORT_NAMES, byId } = await import("../qb/js/situation-words.js");
  const { SITUATIONS } = await import("../qb/js/sim/situations.js");
  assert.deepEqual(ALL.map((s) => s.id), SITUATIONS.map((s) => s.id));
  assert.deepEqual(Object.keys(SHORT_NAMES).sort(), SITUATIONS.map((s) => s.id).sort());
  assert.equal(new Set(Object.values(SHORT_NAMES)).size, ALL.length);
  for (const s of ALL) {
    assert.ok(s.name.length <= 30, `${s.name} fits its line`);
    assert.ok(GROUPS.some((g) => g.id === s.group));
    assert.deepEqual([s.us.score, s.them.score], [s.sit.start.us, s.sit.start.them]);
    const behind = s.them.score - s.us.score;
    if (s.need === "Three scores") assert.ok(behind > 16, `${s.id}: down ${behind}`);
    if (s.need === "Two scores") assert.ok(behind > 8 && behind <= 16, `${s.id}: down ${behind}`);
    if (/to tie$/.test(s.need)) assert.equal(behind, { F: 3, T: /two/.test(s.need) ? 8 : 7 }[s.need[0]], `${s.id}: ${s.need}`);
    if (/to win$/.test(s.need)) assert.ok(behind >= 0 && behind < (s.need[0] === "F" ? 3 : 7), `${s.id}: ${s.need}`);
  }
  assert.equal(byId("sb51-patriots-down-19-falcons").need, "Three scores");
  assert.equal(byId("2003-mnf-colts-down-21-bucs").need, "Three scores");
});

test("QB1 menu keeps every mode, setting, link and after-game modal while removing old menu code", async () => {
  const html = fs.readFileSync(path.join(QB_DIR, "index.html"), "utf8");
  const styles = fs.readFileSync(path.join(QB_DIR, "styles.css"), "utf8");
  const mainSrc = fs.readFileSync(path.join(QB_DIR, "js", "main.js"), "utf8");

  assert.match(html, /data-css="\.\/styles\.css\?v=\d+ \.\/broadcast\.css\?v=\d+ \.\/qb1\.css\?v=\d+"/);
  assert.match(html, /<div class="overlay" data-overlay>\s*<div class="tv">\s*<div class="tv-third tv-loading" role="status">[\s\S]*?<p class="tv-wait">Setting the field…<\/p>/);

  for (const label of ["Sound", "Look", "Camera", "Huddle", "Play calls", "QB vision", "Kickoff", "Team colors", "Past daily", "Credits"]) {
    assert.ok(mainSrc.includes(`"${label}"`), `Settings keeps "${label}"`);
  }
  assert.match(mainSrc, /href: "\/"[\s\S]*?joshuasuzuki\.com/, "Settings keeps site home link");
  assert.match(mainSrc, /ev\.target\.closest\("button, a, select, input, textarea, summary"\)/, "Space/Enter does not hijack focused menu controls");
  assert.match(mainSrc, /const back = \(\) => \(activeGame\(\) \? closeOverlay\(\) : showMenu\(\)\);/, "Situations Back returns to an active game directly");
  assert.match(mainSrc, /\["scroll", "click", "toggle"\]/, "More cue updates on scroll, click, and Credits details toggle");
  assert.match(mainSrc, /your QB drops and reads on his own/, "first Daily snap explains snap, auto-drop/reads, and throw at the line");
  assert.match(mainSrc, /RPO: \$\{snapHow\}, then read the ringed defender/, "RPO first snap tells the player to read the ringed defender");
  assert.match(mainSrc, /Shovel option: \$\{snapHow\}, then read the ringed defender/, "shovel first snap tells the player to read the ringed defender");
  assert.match(mainSrc, /Option: \$\{snapHow\}, then read the ringed defender/, "option first snap tells the player to read the ringed defender");
  assert.match(styles, /\.stage-col:where\(:has\(> \.hint\.coach:not\(:empty\)\)/, "2D portrait phones keep the coached hint above the sticky dock");
  assert.match(fs.readFileSync(path.join(QB_DIR, "gameday.css"), "utf8"), /\.stage-col:where\(:has\(> \.hint\.coach:not\(:empty\)\)/, "3D portrait phones keep the coached hint above the sticky dock");
  assert.match(mainSrc, /tv-help-lead/, "Controls sheet keeps the orientation line on auto-drop and reads");
  assert.match(mainSrc, /function showSummary\([\s\S]*?class: "modal summary"/, "Daily summary stays a modal");
  assert.match(mainSrc, /function showSituationSummary\(/, "Situation summary stays intact");

  for (const gone of ["function showIntro(", "function showPlaybookPick(", "function playbookCards(", "function leaveIntro("]) {
    assert.ok(!mainSrc.includes(gone), `removed unused menu helper: ${gone}`);
  }
  for (const goneCss of [".intro-modal", ".menu-modal", ".picker-modal", ".slow-modal", ".sit-modal", ".pb-cards"]) {
    assert.ok(!styles.includes(goneCss), `removed unused menu CSS: ${goneCss}`);
  }
  assert.match(styles, /\.stage > :not\(canvas, \.gameday-view\)/, "full-bleed menu keeps both 2D canvas and 3D gameday-view visible");

  // 2D Classic camera respects opts.safe for both bottom lower-third and left Situations board.
  const { createCamera, cameraGoal, updateBasis, project } = await import("../qb/js/render/camera.js");
  const { createGame, buildScenario, startSnap } = await import("../qb/js/sim/game.js");
  const { createRng } = await import("../qb/js/sim/rng.js");
  const { KNOBS } = await import("../qb/js/sim/knobs.js");
  const { CENTER_X } = await import("../qb/js/sim/field.js");
  const game = createGame("daily", KNOBS, { prebuilt: { scenarios: [], weather: null }, playbook: "shanahan" });
  const snap = startSnap(game, buildScenario(createRng(7), { down: 1, togo: 10, los: 35, ballX: CENTER_X }, KNOBS, { book: "shanahan" }));
  const cam = createCamera();
  const safeBoard = { left: 0.42, right: 0.96, top: 0.08, bottom: 0.65 };
  const goal = cameraGoal(cam, snap, 1440 / 900, false, { huddle: false, figScale: 1, safe: safeBoard });
  Object.assign(cam, goal);
  updateBasis(cam, 1440, 900);
  const qbPt = project(cam, snap.qb.x, snap.qb.y, 0);
  assert.ok(qbPt && qbPt.x >= 1440 * 0.42 && qbPt.x <= 1440 * 0.96, `2D Situations framing places QB inside open right pane (got x=${qbPt && Math.round(qbPt.x)})`);
  assert.ok(qbPt.y >= 900 * 0.08 && qbPt.y <= 900 * 0.65, `2D Situations framing places QB above detail card (got y=${Math.round(qbPt.y)})`);
});

test("shared slowBuildSheet builds the Taking a while sheet and QB1 wires it to slow builds and line-call key waits", async () => {
  const { SLOW_BUILD_MS, slowBuildSheet } = await import("../qb/js/ui/slow-build.js");
  assert.equal(SLOW_BUILD_MS, 10000);
  const hadDoc = globalThis.document;
  const hadNode = globalThis.Node;
  class MockNode {}
  class MockEl extends MockNode {
    constructor(tag) {
      super();
      this.tag = tag;
      this.className = "";
      this.textContent = "";
      this.children = [];
      this.attrs = {};
      this.listeners = {};
      this.style = { setProperty() {} };
      this.dataset = {};
    }
    append(...kids) { this.children.push(...kids); }
    setAttribute(k, v) { this.attrs[k] = v; }
    addEventListener(e, fn) { (this.listeners[e] ||= []).push(fn); }
  }
  globalThis.Node = MockNode;
  globalThis.document = {
    createElement: (tag) => new MockEl(tag),
    createTextNode: (t) => ({ tag: "#text", textContent: String(t), children: [] }),
  };
  try {
    let retries = 0;
    let menus = 0;
    let closes = 0;
    let titleSeen = null;
    let onCloseSeen = null;
    const fakeTv = {
      sheet(title, close, ...body) {
        titleSeen = title;
        onCloseSeen = close;
        const sec = new MockEl("section");
        sec.className = "tv-sheet";
        sec.append(...body);
        return sec;
      },
    };
    const { sheet, again } = slowBuildSheet({
      tv: fakeTv,
      text: "Reading the defense…",
      onTryAgain: () => retries++,
      onMenu: () => menus++,
      onClose: () => closes++,
    });
    assert.equal(titleSeen, "Taking a while");
    const all = (n) => (n && n.children ? [n, ...n.children.flatMap(all)] : [n]);
    const textOf = (n) => (n.textContent || "") + (n.children || []).map(textOf).join("");
    const nodes = all(sheet);
    const copy = nodes.find((n) => n.className === "tv-slow-copy");
    assert.equal(copy.textContent, "Reading the defense… It starts by itself when ready. Try again, or go back to the menu.");
    const buttons = nodes.filter((n) => n.tag === "button");
    assert.deepEqual(buttons.map(textOf), ["Try again", "Menu"]);
    assert.equal(again, buttons[0]);
    for (const fn of buttons[0].listeners.click || []) fn();
    for (const fn of buttons[1].listeners.click || []) fn();
    onCloseSeen();
    assert.deepEqual([retries, menus, closes], [1, 1, 1]);
  } finally {
    globalThis.document = hadDoc;
    globalThis.Node = hadNode;
  }

  const mainSrc = fs.readFileSync(path.join(QB_DIR, "js", "main.js"), "utf8");
  assert.match(mainSrc, /import \{ SLOW_BUILD_MS, slowBuildSheet \} from "\.\/ui\/slow-build\.js";/);
  assert.match(mainSrc, /flow\.drawHere\(\);/);
  assert.match(mainSrc, /showSlowBuild\("Reading the defense…"/);
});

test("portrait-phone hint rule matches at the line with a hidden huddle relay and stays off during the huddle", () => {
  // Evaluate the portrait-phone .stage-col selector against concrete DOM states,
  // including the lingering div.radio.relay[hidden] left by hideRadio() after a coached huddle.
  function extractHintBlock(css, file) {
    const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const m = clean.match(/@media\s*\(max-width:\s*680px\)\s*and\s*\(min-height:\s*460px\)\s*\{([\s\S]*?)\n\}/);
    assert.ok(m, `${file} defines the portrait-phone coached-hint @media block`);
    return m[1];
  }

  function extractCall(str, prefix) {
    const start = str.indexOf(prefix);
    if (start === -1) return null;
    let depth = 0;
    const bodyStart = start + prefix.length;
    for (let i = start; i < str.length; i++) {
      if (str[i] === "(") depth++;
      else if (str[i] === ")") {
        depth--;
        if (depth === 0) return str.slice(bodyStart, i - 1);
      }
    }
    return null;
  }

  function selectorMatches(selector, state) {
    if (selector.includes('html:not([data-look="gameday"])') && state.look === "gameday") return false;
    if (selector.includes('html[data-look="gameday"]') && state.look !== "gameday") return false;
    if (/\.game\.broadcast\b/.test(selector) && !state.broadcast) return false;
    if (selector.includes(":has(> .hint.coach:not(:empty))") && !state.hintCoachNonEmpty) return false;
    const relayInner = extractCall(selector, ":not(:has(");
    if (relayInner && relayInner.includes(".relay")) {
      const excludesHidden = relayInner.includes(":not([hidden])");
      const hasMatchingRelay = state.relays.some((r) => (excludesHidden ? !r.hidden : true));
      if (hasMatchingRelay) return false;
    }
    return true;
  }

  // Sanity check: the old bare :not(:has(.relay)) selector is blocked by a hidden relay.
  assert.equal(
    selectorMatches(".game.broadcast .stage-col:where(:has(> .hint.coach:not(:empty)):not(:has(.relay)))", {
      look: "classic",
      broadcast: true,
      hintCoachNonEmpty: true,
      relays: [{ hidden: true }],
    }),
    false
  );

  for (const [file, look] of [["styles.css", "classic"], ["gameday.css", "gameday"]]) {
    const block = extractHintBlock(fs.readFileSync(path.join(QB_DIR, file), "utf8"), file);
    const colRule = block.match(/([^{}]+stage-col[^{}]*)\{([^}]*)\}/);
    const stageRule = block.match(/([^{}]+stage-col[^{}]*>\s*\.stage)\s*\{([^}]*)\}/);
    assert.ok(colRule, `${file} has portrait-phone .stage-col rule`);
    assert.ok(stageRule, `${file} has portrait-phone > .stage rule`);
    const sel = colRule[1].trim();
    const colDecl = colRule[2];
    const stageDecl = stageRule[2];

    assert.equal(
      selectorMatches(sel, { look, broadcast: true, hintCoachNonEmpty: true, relays: [{ hidden: true }] }),
      true,
      `${file}: hidden div.radio.relay[hidden] after coached huddle must not block the hint rule`
    );
    assert.equal(
      selectorMatches(sel, { look, broadcast: true, hintCoachNonEmpty: true, relays: [{ hidden: false }] }),
      false,
      `${file}: visible .relay must still exclude the hint rule`
    );
    assert.equal(
      selectorMatches(sel, { look, broadcast: false, hintCoachNonEmpty: true, relays: [] }),
      false,
      `${file}: coached huddle call stage (not broadcast) must not trigger the hint rule`
    );
    assert.equal(
      selectorMatches(sel, { look, broadcast: false, hintCoachNonEmpty: true, relays: [{ hidden: false }] }),
      false,
      `${file}: coached huddle relay stage must not trigger the hint rule`
    );
    assert.match(colDecl, /\bmax-height\s*:/, `${file}: .stage-col caps height with max-height instead of forcing growth`);
    assert.doesNotMatch(colDecl, /(?:^|[\s;])height\s*:/, `${file}: .stage-col must not set a fixed height that stretches the field`);
    assert.match(stageDecl, /\bflex\s*:\s*0\s+1\s+auto\b/, `${file}: .stage only shrinks when needed (flex-grow: 0)`);
  }

  const stylesBlock = extractHintBlock(fs.readFileSync(path.join(QB_DIR, "styles.css"), "utf8"), "styles.css");
  assert.match(stylesBlock, /html:not\(\[data-look="gameday"\]\)/, "2D portrait-phone rule is scoped away from 3D Gameday");
});

// A small stand-in DOM for QB1's own cards.
async function withDom(fn) {
  class N {
    constructor(tag, text = "") {
      Object.assign(this, { tag, textContent: text, className: "", children: [], dataset: {}, style: { setProperty() {} }, nodeType: tag === "#text" ? 3 : 1 });
    }
    get firstChild() { return this.children[0]; }
    get lastChild() { return this.children.at(-1); }
    setAttribute() {}
    addEventListener() {}
    append(...k) { for (let c of k) { if (typeof c !== "object" || !c) c = new N("#text", String(c)); c.parentElement = this; this.children.push(c); } }
    replaceChildren(...k) { this.children = []; this.append(...k); }
    querySelectorAll(sel) {
      const all = this.all();
      return sel.startsWith("td") ? all.filter((n) => n.tag === "tr").map((n) => n.lastChild) : [];
    }
    get classList() { return { add: (c) => (this.className += ` ${c}`) }; }
    all() { return this.children.flatMap((c) => [c, ...c.all()]); }
    text() { return this.textContent + this.children.map((c) => c.text()).join(""); }
  }
  const [d, n] = [globalThis.document, globalThis.Node];
  globalThis.Node = N;
  globalThis.document = { createElement: (t) => new N(t), createTextNode: (t) => new N("#text", t) };
  try { await fn(); } finally { globalThis.document = d; globalThis.Node = n; }
}

test("QB1's huddle sheet and grade card hold their rules across shipped snaps", async () => {
  const dir = path.join(QB_DIR, "data", "first-snaps");
  const files = fs.readdirSync(dir).filter((f) => /^\d{4}-.*\.json$/.test(f)).sort().slice(0, 8);
  const tones = {};
  let n = 0;
  await withDom(() => {
    for (const f of files) {
      const day = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
      for (const [book, packed] of Object.entries(day.books)) {
        for (const how of ["on", "early", "late", "away"]) {
          const game = newTestGame("daily", TEST_KNOBS, { dateKey: day.date, playbook: book, prebuilt: unpack(packed) });
          const scenario = game.scenarios[0];
          const s = startTestSnap(game, scenario);
          const app = { game, scenario, state: s, huddle: true };
          const id = `${day.date} ${book} ${how}`;
          if (how === "on") {
            const card = sheet.huddleSheet(app, { touch: true });
            assert.equal(card.all().find((x) => x.tag === "h2").text(), snapPlayName(s, scenario), id);
            assert.equal(card.all().find((x) => x.className === "codes-kill").all().filter((x) => x.tag === "kbd").length, 0, `${id}: no key hints on touch`);
            assert.ok(!/undefined|NaN/.test(card.text()), id);
            const hidden = sheet.huddleSheet({ ...app, wristband: { num: 42, found: false } });
            assert.ok(!hidden.text().includes(snapPlayName(s, scenario)), `${id}: wristband keeps the play hidden`);
            assert.equal(hidden.all().find((x) => x.tag === "details").parentElement.className, "sheet-folds", id);
          }
          command(s, { type: "set" });
          command(s, { type: "snap" });
          const rd = scenario.analysis.reads[0];
          const at = how === "early" ? 0.5 : how === "late" ? rd.idealT + 1.2 : rd.idealT;
          let done = false;
          for (let i = 0; i < 1200 && s.phase !== "dead"; i++) {
            if (!done && s.phase === "live" && s.t >= at) done = command(s, how === "away" ? { type: "throwAway" } : { type: "throw", id: rd.id, throwType: rd.type || "bullet" }) || true;
            step(s);
          }
          if (s.phase !== "dead") continue;
          const entry = recordSnap(game, scenario, s);
          const graded = sheet.gradeCard(app, entry);
          const text = graded.text();
          const ti = s.throwInfo;
          if (ti) assert.equal(graded.all().find((x) => x.className.startsWith("vs-when")).firstChild.text(), `${(ti.commandT ?? ti.t).toFixed(2)} s`, `${id}: timed from the press`);
          n++;
          assert.ok(!/undefined|NaN|null/.test(text), `${id}: ${text}`);
          assert.ok(!/, (bullet|lob|touch), at/.test(text), `${id}: no throw type`);
          const t = sheet.timingOf(entry.grade, s.throwInfo);
          if (!s.throwInfo || s.throwInfo.throwaway) assert.equal(t, null, id);
          else if (t) {
            tones[t.tone] = (tones[t.tone] || 0) + 1;
            if (how === "early" && rd.idealT > 1.6) assert.notEqual(t.tone, "good", `${id}: an early throw isn't green`);
            if (/^Right read\.$/.test(entry.grade.release || "")) assert.equal(t.tone, "good", id);
            if (/^Right man, late\.$/.test(entry.grade.release || "")) assert.notEqual(t.tone, "good", id);
          }
          const kept = sheet.keepDaily(game);
          assert.ok(sheet.keptDaily({ resume: JSON.parse(JSON.stringify(kept)) }, day.date, book), id);
          assert.equal(sheet.keptDaily({ resume: kept }, "1999-01-01", book), null);
        }
      }
    }
  });
  assert.ok(n > 100 && tones.good && tones.bad, JSON.stringify({ n, tones }));
  assert.equal(sheet.shownYards({ result: { yards: 7.9 }, scenario: { togo: 8 } }), 7);
  assert.equal(sheet.shownYards({ result: { yards: 8.2 }, firstDown: true, scenario: { togo: 8 } }), 8);
});

test("the route menu offers Release only where the engine carries it out", async () => {
  const p = { id: "rb", pos: "RB", routeKey: "block" };
  assert.equal(sheet.protectChoice({ keptIn: {} }, p, "block"), null);
  assert.equal(sheet.protectChoice({ keptIn: {} }, p, "flat"), null);
  assert.equal(sheet.protectChoice({ keptIn: { rb: true }, maxProtect: true }, p, "flat"), null);
  assert.equal(sheet.protectChoice({ keptIn: { rb: true } }, p, "flat"), "Release into his route");
  assert.equal(sheet.protectChoice({ keptIn: {} }, { ...p, routeKey: "flat" }, "flat"), "Keep him in to block");
});

test("QB1 layout and input guards", () => {
  const css = fs.readFileSync(path.join(QB_DIR, "gameday.css"), "utf8");
  const main = fs.readFileSync(path.join(QB_DIR, "js", "main.js"), "utf8");
  assert.doesNotMatch(css, /\.game:has\(\.relay\)/, "only the recall picker in the dock moves the layout");
  assert.match(main, /if \(ev\.ctrlKey \|\| ev\.metaKey \|\| ev\.altKey\) return;/);
  assert.match(main, /"touchend"/);
  assert.match(main, /audio\.setPaused\(/);
  assert.match(main, /window\.qbApp = /);
});

test("Situations UI: live clock, sensible try and kickoff defaults, current need", async () => {
  const s = { quarter: 4, clock: 50, us: 18, them: 20, timeouts: 1, running: false };
  assert.equal(sitUi.wantsTwo(s), true);
  assert.equal(sitUi.wantsTwo({ ...s, us: 19 }), false);
  assert.equal(sitUi.wantsOnside({ ...s, us: 19, clock: 274 }), false);
  assert.equal(sitUi.wantsOnside({ ...s, us: 19, clock: 100, timeouts: 0 }), true);
  assert.equal(sitUi.wantsOnside({ ...s, us: 25 }), false);
  assert.equal(sitUi.needNow({ need: "run-out", category: "run-out" }, { ...s, us: 32, them: 36, clock: 20 }).text, "Need TD");
  assert.equal(sitUi.needNow({ need: "two-scores", category: "comeback" }, { ...s, us: 0, them: 21 }).text, "Three scores");
  let running = null;
  const node = { nodeType: 3, nodeValue: "" };
  const hud = { querySelector: () => ({ classList: { toggle: (c, on) => (running = on) }, lastChild: node }) };
  const game = { sitGame: { series: { ...s, clock: 113 } } };
  sitUi.updateSituationClockHud(hud, game, null, 5);
  assert.deepEqual([node.nodeValue, running], ["Q4 1:48", true]);
  sitUi.updateSituationClockHud(hud, game, null, 500);
  assert.equal(node.nodeValue, "Q4 0:00");
  sitUi.updateSituationClockHud(hud, game, null);
  assert.deepEqual([node.nodeValue, running], ["Q4 1:53", false]);
  await withDom(() => {
    const [pat, two] = sitUi.situationClockTools({ availableActions: () => ({ pendingTry: true, series: s }) }, { phase: "dead" });
    assert.match(two.className, /primary/);
    assert.doesNotMatch(pat.className, /primary/);
    assert.match(two.text(), /ties it/);
  });
});

test("QB1's quality scaler judges frames against the screen's own pace", () => {
  const run = (gap, pace) => {
    const scaler = createScaler();
    let level = 0;
    for (let t = 0; t < 12000; t += gap) level = scaler.push(gap, t, pace);
    return level;
  };
  assert.equal(run(16.7, 16.7), 0);
  assert.equal(run(33.3, 33.3), 0, "a 30 Hz screen keeps full quality");
  assert.equal(run(33.3, null), 0, "nothing is judged while the pace is timed");
  assert.equal(run(33.3, 16.7), 3, "30 fps on a 60 Hz screen still steps down");
  assert.equal(run(33.3, 0), 3);
  assert.equal(run(66.7, 33.3), 3, "missed frames on a 30 Hz screen still step down");
});

test("Situations UI: the goal on a try after a touchdown is about the try", async () => {
  const tie = { need: "td+2", category: "two-minute", goal: { kind: "tie_or_win" } };
  const win = { ...tie, goal: { kind: "win" } };
  const at = (margin, clock = 50) => ({ quarter: 4, clock, us: 30 + margin, them: 30, pendingTry: { atClock: clock } });
  const pill = (sit, margin, two = false, clock = 50) => sitUi.needNow(sit, at(margin, clock), two).text;
  const cases = [
    [tie, 3, "Up 3"], [tie, 0, "Need 1 to lead"], [tie, -1, "Need 1 to tie"], [tie, -2, "Need 2 to tie"],
    [tie, -3, "Then need FG"], [tie, -5, "Then need FG"], [tie, -6, "Then need TD"], [tie, -9, "Then TD + 2"],
    [tie, -10, "Then 2 scores"], [tie, -18, "Then 3 scores"],
    [win, 1, "Up 1"], [win, 0, "Need 1 to lead"], [win, -1, "Need 2 to lead"], [win, -2, "Then need FG"], [win, -8, "Then TD + 2"],
  ];
  for (const [sit, margin, text] of cases) assert.equal(pill(sit, margin), text, `${sit.goal.kind} ${margin}`);
  assert.equal(pill(tie, -5, false, 600), "Then need TD", "early on the extra point is the suggestion");
  assert.equal(pill(tie, -2, true), "Convert to tie");
  assert.equal(pill(tie, -1, true), "Convert to lead");
  assert.equal(pill(tie, -5, true, 600), "Then need FG");
  const half = { need: "td", category: "two-minute", start: { us: 10, them: 10 }, goal: { kind: "score_half", targetPoints: 6 } };
  const halfPill = (them) => sitUi.needNow(half, { quarter: 2, clock: 30, us: 16, them, pendingTry: {} }).text;
  assert.deepEqual([halfPill(10), halfPill(18), halfPill(20)], ["Target met", "Need 2 more", "Then need FG"]);

  // Every shipped situation that offers a try, through the real series.
  let tried = 0;
  for (const sit of ALL_SITUATIONS.filter((x) => x.goal.tryChoice)) {
    const sg = startSituation(sit);
    const s = sg.series;
    s.clock = Math.max(s.clock, 30);
    applyPlay(s, { kind: "complete", yards: 100 - s.los, td: true, t: 4 }, { playTime: 6 });
    assert.ok(s.pendingTry, sit.id);
    tried++;
    const game = { situation: sit, sitGame: sg, snaps: [], stats: {} };
    await withDom(() => {
      const shown = () => sitUi.situationSideCard(game, { compact: true }).all().find((x) => x.className.includes("sit-pill")).text();
      assert.match(shown(), /^(Up \d+|Need [12] to (tie|lead)|Then )/, sit.id);
      game.pendingTwoPt = true;
      assert.match(shown(), /^(Up \d+|Convert to (tie|lead)|Then )/, sit.id);
      game.pendingTwoPt = false;
      applyTry(s, "two", null, { kind: "complete", yards: 2, td: true });
      assert.doesNotMatch(shown(), /^(Need [12]|Convert|Then) /, sit.id);
    });
  }
  assert.ok(tried > 0);
});
