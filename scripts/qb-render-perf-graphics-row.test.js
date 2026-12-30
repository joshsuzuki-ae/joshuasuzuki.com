// QB1's Graphics row stays in step with the picture while Settings is open
// (qb/js/gameday/gfx-row.js, driven by gfx-switch.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createGate, rememberGfxFall } from "../qb/js/gameday/gfx-gate.js";
import { createGfxSwitch } from "../qb/js/gameday/gfx-switch.js";
import { GFX_DEFAULT } from "../qb/js/gameday/policy.js";
import * as tv from "../qb/js/broadcast.js";
import { h } from "../qb/js/ui/dom.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = (file) => fs.readFileSync(path.join(root, "qb", file), "utf8");
const theme = { key: "a", time: "dusk", weather: "clear", road: false, home: {} };
const GOOD = { side: 900, memory: 8, webgl: true, hardware3d: true, halfFloat: true };
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

// ---------------------------------------------------------------- a small page

const observers = new Set();
const doc = { activeElement: null, writes: [] };
class El {
  constructor(tag) { Object.assign(this, { tag, children: [], parentNode: null, className: "", textContent: "", on: {}, attrs: {}, scrollTop: 0, ownerDocument: doc, on_: false }); }
  get classList() { return { contains: (c) => this.className.split(" ").includes(c) }; }
  get isConnected() { let e = this; while (e.parentNode) e = e.parentNode; return e === doc.body; }
  get value() { return this.attrs.value; }
  get checked() { return this.on_; }
  set checked(v) {
    if (v) for (const o of this.parentNode.parentNode.children.map((l) => l.children[0])) if (o !== this) o.on_ = false;
    if (this.attrs.name === "tv-graphics" && this.on_ !== v) doc.writes.push(`${this.value}:${v}`);
    this.on_ = v;
  }
  setAttribute(k, v) { this.attrs[k] = v; if (k === "checked") this.on_ = true; }
  addEventListener(k, fn) { (this.on[k] ||= []).push(fn); }
  put(c, at) { c.remove(); this.children.splice(at, 0, c); c.parentNode = this; }
  append(...k) { for (const c of k) this.put(c, this.children.length); }
  after(c) { c.remove(); this.parentNode.put(c, this.parentNode.children.indexOf(this) + 1); }
  remove() {
    const up = this.parentNode;
    if (!up) return;
    up.children = up.children.filter((c) => c !== this);
    this.parentNode = null;
    for (const o of observers) if (o.on.has(up)) queueMicrotask(() => observers.has(o) && o.fn());
  }
  focus(o) { assert.ok(o && o.preventScroll, "focus moves without scrolling"); doc.activeElement = this; }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(q) { return this.all().filter((e) => e.classList.contains(q.slice(1))); }
}
Object.assign(doc, { body: new El("body"), createElement: (t) => new El(t), createTextNode: (t) => Object.assign(new El("#text"), { textContent: t }) });
doc.body.parentNode = null;
Object.assign(globalThis, {
  Node: El, document: doc,
  MutationObserver: class { constructor(fn) { this.fn = fn; this.on = new Set(); } observe(e) { this.on.add(e); observers.add(this); } disconnect() { observers.delete(this); } },
});
console.warn = () => {};

const LOOK = { label: "Look", value: "auto", options: [["auto", "Auto"], ["gameday", "3D"], ["classic", "2D"]], set() {} };
const CAMERA = { label: "Camera", value: "broadcast", options: [["broadcast", "Broadcast"]], set() {} };

// The sheet as showSettings() in main.js lays it out.
function openSheet(row) {
  const overlay = h("div");
  doc.body.append(overlay);
  const page = tv.page(h("div"));
  overlay.append(page);
  const sheet = tv.sheet("Settings", () => {}, ...[LOOK, row, CAMERA].filter(Boolean).flatMap((c) => [tv.choice(c), c.note ? h("p", { class: "tv-note", text: c.note }) : null]));
  page.append(sheet);
  const S = { overlay, page, sheet, resized: 0, closed: 0 };
  S.ask = { sheet, choice: tv.choice, resized: () => S.resized++, closed: () => S.closed++ };
  S.labels = () => sheet.children.filter((e) => e.tag === "fieldset").map((e) => e.children[0].textContent).join(",");
  S.group = (name) => sheet.children.find((e) => e.tag === "fieldset" && e.children[0].textContent === name) || null;
  S.radios = (name = "Graphics") => S.group(name).children[1].children.map((l) => l.children[0]);
  S.radio = (v, name) => S.radios(name).find((r) => r.value === v);
  S.read = () => {
    const g = S.group("Graphics");
    if (!g) return null;
    const n = sheet.children[sheet.children.indexOf(g) + 1];
    return [S.radios().find((r) => r.checked).value, n.className === "tv-note" ? n.textContent : ""];
  };
  S.pick = (v) => { const r = S.radio(v); r.checked = true; doc.activeElement = r; for (const fn of r.on.change) fn(); };
  S.close = () => sheet.remove();
  return S;
}

function rig({ storage = memory(), device = GOOD, page = {} } = {}) {
  const R = { made: [], queue: [], storage };
  const host = (kind) => ({ kind, cameraGoal: () => null, ease() {}, render() { if (this.boom) throw new Error("boom"); }, drawn: () => ({}), stats: () => ({}), dispose() {} });
  const mod = { createNext(o) { const x = host("new"); x.o = o; R.made.push(x); return { host: x, back: { prepare: async () => { if (R.broken) throw new Error("bad build"); if (R.hold) await R.hold; } } }; } };
  R.gate = createGate({ flag: "new", device, storage, load: async () => mod });
  R.start = () => (R.sw = createGfxSwitch({ gate: R.gate, current: () => host("current"), page: { covered: () => true, framing: () => ({}), changed() {}, hold() {}, ...page }, later: (fn) => R.queue.push(fn) }));
  R.frame = () => R.sw.render({}, { phase: "presnap" }, { theme }, 1280, 720, 1, 0);
  R.run = async () => { R.frame(); await settle(); R.queue.splice(0).forEach((f) => f()); await settle(); R.frame(); };
  R.last = () => R.made[R.made.length - 1];
  R.open = () => { const S = openSheet(R.sw.setting()); R.sw.follow(S.ask); return S; };
  R.start();
  return R;
}
const resting = () => { const s = memory(); rememberGfxFall(Date.now(), s); return s; };

// ---------------------------------------------------------------- tests

test("picking Enhanced after a fall clears the note at once and keeps focus and scroll", async () => {
  const R = rig({ storage: resting() });
  await R.run();
  const S = R.open(), row = S.group("Graphics");
  assert.equal(S.read()[0], "standard");
  assert.match(S.read()[1], /slowly/);
  S.sheet.scrollTop = 80;
  S.pick("enhanced");
  doc.writes.length = 0;
  await Promise.resolve();
  assert.deepEqual(S.read(), ["enhanced", ""], "before the next frame");
  await R.run();
  assert.equal(R.sw.stats().renderer, "new");
  assert.deepEqual(S.read(), ["enhanced", ""]);
  assert.deepEqual(doc.writes, [], "the old value never comes back");
  assert.equal(S.group("Graphics"), row);
  assert.equal(doc.activeElement, S.radio("enhanced"));
  assert.equal(S.sheet.scrollTop, 80);
  assert.equal(S.resized, 1);
  S.close();
});

test("a choice shows at once though it applies on the next frame", async () => {
  const R = rig();
  await R.run();
  const S = R.open();
  S.pick("standard");
  doc.writes.length = 0;
  assert.equal(R.sw.setting().value, "standard");
  await settle();
  assert.equal(R.sw.stats().renderer, "new", "not applied yet");
  assert.deepEqual(S.read(), ["standard", ""]);
  await R.run();
  assert.equal(R.sw.stats().renderer, "current");
  S.pick("enhanced");
  doc.writes.length = 0;
  await R.run();
  assert.deepEqual(doc.writes, []);
  // There and back within one frame.
  S.pick("standard"); S.pick("enhanced");
  doc.writes.length = 0;
  await R.run();
  assert.deepEqual([S.read(), doc.writes, R.sw.stats().renderer], [["enhanced", ""], [], "new"]);
  S.close();
});

test("every fall with the sheet open shows Standard and why, and a retry that fails does again", async () => {
  for (const [how, note] of [["lost", /stopped working/], ["draw", /stopped working/], ["slow", /slowly/]]) {
    const R = rig();
    await R.run();
    const S = R.open();
    doc.activeElement = S.radio("enhanced");
    if (how === "lost") R.last().o.onLost();
    if (how === "draw") { R.last().boom = true; R.frame(); }
    if (how === "slow") R.last().o.onSpent();
    await settle();
    assert.equal(S.read()[0], "standard", how);
    assert.match(S.read()[1], note);
    assert.equal(doc.activeElement, S.radio("standard"), "focus goes with the choice");
    await R.run();

    let land;
    R.hold = new Promise((r) => (land = r));
    S.pick("enhanced");
    await R.run();
    assert.deepEqual(S.read(), ["enhanced", ""]);
    R.last().o.onLost();
    land();
    R.hold = null;
    await R.run();
    assert.match(S.read()[1], /stopped working/);
    R.broken = true;
    S.pick("enhanced");
    await R.run();
    assert.equal(S.read()[0], "standard");
    assert.equal(S.sheet.children.filter((e) => e.className === "tv-note").length, 1);
    S.close();
  }
});

test("a fall on a game's last play leaves the row on Enhanced until the next game", async () => {
  let game = {};
  const R = rig({ page: { covered: () => false, game: () => game } });
  await R.run();
  const S = R.open();
  R.last().o.onSpent(true);
  await R.run();
  assert.deepEqual(S.read(), ["enhanced", ""]);
  game = {};
  await R.run();
  assert.match(S.read()[1], /slowly/);
  S.close();
});

test("the row leaves with 3D and comes back under Look", async () => {
  const R = rig({ storage: resting() });
  await R.run();
  const S = R.open();
  doc.activeElement = S.radio("standard");
  R.sw.dispose();
  await settle();
  assert.equal(S.labels(), "Look,Camera");
  assert.ok(!S.sheet.children.some((e) => e.className === "tv-note"));
  assert.equal(doc.activeElement, S.radio("auto", "Look"));
  R.start().follow(S.ask);
  assert.equal(S.labels(), "Look,Graphics,Camera");
  assert.match(S.read()[1], /slowly/);
  assert.equal(doc.activeElement, S.radio("auto", "Look"), "focus elsewhere stays");
  await R.run();
  S.pick("enhanced");
  assert.deepEqual(S.read(), ["enhanced", ""]);
  await R.run();
  assert.equal(R.sw.stats().renderer, "new");
  // Out and in within one tick.
  R.sw.dispose();
  R.start().follow(S.ask);
  await settle();
  assert.equal(S.labels(), "Look,Graphics,Camera");
  S.close();

  // Opened in 2D.
  R.sw.dispose();
  const T = openSheet(null);
  R.start().follow(T.ask);
  assert.equal(T.labels(), "Look,Graphics,Camera");
  T.close();

  // A device that can't run it never gets one.
  const N = rig({ device: { ...GOOD, hardware3d: false } });
  const U = N.open();
  await N.run();
  assert.equal(U.labels(), "Look,Camera");
  U.close();
});

test("it stops listening however the sheet goes", async () => {
  for (const how of ["sheet", "page"]) {
    const R = rig();
    await R.run();
    let on = 0;
    const watch = R.sw.watch;
    R.sw.watch = (fn) => { on++; const off = watch(fn); return () => { on--; off(); }; };
    const S = R.open(), row = S.group("Graphics");
    assert.equal(on, 1);
    S[how].remove();
    await settle();
    assert.deepEqual([on, S.closed, observers.size], [0, 1, 0]);
    R.last().o.onLost();
    await R.run();
    assert.equal(row.children[1].children[0].children[0].checked, true, "left alone");
    // A sheet closed before 3D arrived is not taken up.
    R.sw.follow(S.ask);
    assert.deepEqual([on, S.closed], [0, 2]);
  }
  const R = rig();
  const A = R.open(), B = R.open();
  assert.deepEqual([A.closed, B.closed], [1, 0], "one sheet at a time");
  B.close();
  await settle();
});

// look.js and the switch as they are, with the renderers replaced.
async function inPage(search, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qb-row-"));
  fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
  const put = (f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
  const real = ["js/look.js", "js/gameday/index.js", "js/gameday/gfx-gate.js", "js/gameday/gfx-switch.js", "js/gameday/gfx-row.js"];
  const fake = "{ stats: () => ({}), drawn: () => ({}), render() {}, ease() {}, cameraGoal: () => null, dispose() {} }";
  const stubs = {
    "js/render/renderer.js": "export const cheer = { level: 0 }; export const prepareTheme = () => {}; export const render = () => {};",
    "js/gameday/host.js": `export const createHost = () => (${fake});`,
    "js/gameday/scene.js": "export const RUNGS = []; export const createScene = () => ({});",
    "gfx/qb1/index.js": `export const createNext = () => ({ host: ${fake}, back: { prepare: async () => {} } });`,
    "gfx/render/world.js": "export const createWorld = () => ({});",
  };
  for (const [f, text] of Object.entries(stubs)) put(f, text);
  for (const f of real) {
    put(f, src(f));
    for (const m of src(f).matchAll(/(?:from|import\()\s*"(\.[^"]+)"/g)) {
      const dep = path.posix.join(path.posix.dirname(f), m[1]);
      if (!real.includes(dep) && !stubs[dep]) put(dep, `export * from ${JSON.stringify(pathToFileURL(path.join(root, "qb", dep)).href)};`);
    }
  }
  const gl = () => ({ style: {}, dataset: {}, append() {}, remove() {}, setAttribute() {}, addEventListener() {}, getContext: () => ({ getExtension: () => ({ loseContext() {} }), getParameter: () => "Test GPU" }) });
  const page = { ...doc, hidden: false, createElement: (t) => (t === "canvas" || t === "link" ? gl() : new El(t)), querySelector: () => null, head: gl(), body: gl(), documentElement: gl() };
  const globals = {
    location: { search }, window: { innerWidth: 1280, innerHeight: 720, addEventListener() {} }, navigator: { deviceMemory: 8 },
    document: page,
    requestAnimationFrame: () => 0, localStorage: memory(),
  };
  const keep = Object.fromEntries(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, value] of Object.entries(globals)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  const realTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (f, ms) => realTimeout(f, ms).unref();
  try {
    const look = await import(pathToFileURL(path.join(dir, "js/look.js")).href);
    const ready = async () => { for (let i = 0; i < 400 && look.lookState().pending; i++) await new Promise((r) => realTimeout(r, 5)); await settle(); };
    look.initLook({ stage: gl(), prefs: {}, savePrefs() {}, overlay: { hidden: false }, gfx: { covered: () => true, framing: () => ({}), changed() {}, hold() {} } });
    await ready();
    await fn(look, ready);
  } finally {
    globalThis.setTimeout = realTimeout;
    for (const [k, d] of Object.entries(keep)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("look.js follows the row from 2D into 3D and out again", async () => {
  assert.match(src("js/main.js"), /\{ name: "settings", closed \}\n\s*\);\n\s*followGraphics\(overlay, tv\.choice, syncMore\);/);
  assert.match(src("js/main.js"), /\{ label: "Look",[^\n]*\n\s*\.\.\.\[lookGraphics\(\)\]/, "the row sits under Look");
  await inPage(GFX_DEFAULT ? "?look=classic" : "?look=classic&gfx=new", async (look, ready) => {
    const S = openSheet(look.lookGraphics());
    look.followGraphics(S.overlay, tv.choice, () => {});
    assert.equal(S.labels(), "Look,Camera");
    look.setLook("gameday");
    await ready();
    assert.equal(S.labels(), "Look,Graphics,Camera");
    look.setLook("classic");
    await settle();
    assert.equal(S.labels(), "Look,Camera");
    look.setLook("gameday");
    await ready();
    assert.equal(S.labels(), "Look,Graphics,Camera");
    S.close();
    await settle();
    assert.equal(observers.size, 0);
  });
});

test("without the new renderer asked for, nothing is followed", async () => {
  for (const search of ["?look=gameday&gfx=old", ...(GFX_DEFAULT ? [] : ["?look=gameday"])]) {
    await inPage(search, async (look) => {
      look.followGraphics({ querySelectorAll: () => assert.fail("looked at the sheet") }, assert.fail, assert.fail);
      assert.equal(observers.size, 0);
    });
  }
});
