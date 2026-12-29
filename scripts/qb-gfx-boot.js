"use strict";

// Boots the real qb/js/main.js on a stand-in page, for qb-gfx-qb1.test.js,
// which runs this in a process of its own and hands it a tree whose
// renderers are stand-ins. Prints what was drawn at each step.

const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const [dir, key] = process.argv.slice(2);
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

// Takes any call and gives back nothing in particular.
function anything() {
  const known = {};
  return new Proxy(function () {}, {
    get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator ? function* () {} : typeof k === "symbol" || k === "then" ? undefined : known[k] || (known[k] = anything())),
    set: (_, k, v) => ((known[k] = v), true),
    apply: () => anything(),
  });
}
const rect = (w, h) => ({ x: 0, y: 0, left: 0, top: 0, right: w, bottom: h, width: w, height: h });
const flat = anything();
const gl = { getExtension: (n) => (n === "WEBGL_debug_renderer_info" ? {} : { loseContext() {} }), getParameter: () => "Test GPU" };

class Node {}
class El extends Node {
  constructor(tag = "div") {
    super();
    Object.assign(this, { tagName: tag.toUpperCase(), on: {}, children: [], parentNode: null, className: "", hidden: false, inert: false, dataset: {}, attrs: {}, text: "", value: "", id: "", rect: rect(0, 0), offsetTop: 0, offsetLeft: 0 });
    this.style = { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; }, getPropertyValue: () => "" };
    const set = new Set();
    this.classList = { add: (...c) => c.forEach((x) => set.add(x)), remove: (...c) => c.forEach((x) => set.delete(x)), toggle: (c, on = !set.has(c)) => ((on ? set.add(c) : set.delete(c)), on), contains: (c) => set.has(c) };
    // Whatever else the menus reach for.
    return new Proxy(this, { get: (t, k, r) => (k in t ? Reflect.get(t, k, r) : typeof k === "symbol" || k === "then" ? undefined : (t[k] = anything())) });
  }
  get clientWidth() { return this.rect.width; }
  get clientHeight() { return this.rect.height; }
  get offsetWidth() { return this.rect.width; }
  get offsetHeight() { return this.rect.height; }
  get firstChild() { return this.children[0] || null; }
  get firstElementChild() { return this.firstChild; }
  get lastChild() { return this.children[this.children.length - 1] || null; }
  get childNodes() { return this.children; }
  get isConnected() { return true; }
  get textContent() { return this.text + this.children.map((c) => c.textContent).join(""); }
  set textContent(v) { this.text = String(v); this.children = []; }
  get innerHTML() { return ""; }
  set innerHTML(v) { this.children = []; }
  put(c, at = this.children.length) { if (typeof c !== "object") c = words(String(c)); c.remove(); this.children.splice(at, 0, c); c.parentNode = this; return c; }
  append(...k) { for (const c of k) this.put(c); }
  appendChild(c) { return this.put(c); }
  prepend(...k) { k.reverse().forEach((c) => this.put(c, 0)); }
  removeChild(c) { c.remove(); return c; }
  replaceChildren(...k) { this.children = []; this.append(...k); }
  after(c) { this.parentNode.put(c, this.parentNode.children.indexOf(this) + 1); }
  before(c) { this.parentNode.put(c, this.parentNode.children.indexOf(this)); }
  replaceWith() {}
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; }
  addEventListener(k, fn) { (this.on[k] ||= []).push(fn); }
  removeEventListener() {}
  fire(k) { for (const fn of this.on[k] || []) fn({ target: this, currentTarget: this, preventDefault() {}, stopPropagation() {} }); }
  setAttribute(k, v) { this.attrs[k] = v; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  hasAttribute(k) { return k in this.attrs; }
  getBoundingClientRect() { return this.rect; }
  getContext(kind) { return kind === "2d" ? flat : gl; }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelector(q) { if (q === "[data-canvas]") return this.children[0]; const e = new El(); e.parentNode = this; return e; }
  querySelectorAll() { return []; }
  closest() { return null; }
  contains() { return false; }
  animate() { return { finished: Promise.resolve(), cancel() {} }; }
  getAnimations() { return []; }
}
const words = (s) => Object.assign(new El("#text"), { text: s });

const found = new Map();
const byQ = (q) => found.get(q) || found.set(q, new El()).get(q);
const stage = byQ("[data-stage]"), overlay = byQ("[data-overlay]");
stage.rect = rect(1280, 720);
stage.append(byQ("[data-canvas]"));
const doc = Object.assign(new El("#document"), {
  visibilityState: "visible", body: new El("body"), head: new El("head"), documentElement: new El("html"), activeElement: null,
  createElement: (t) => new El(t), createElementNS: (_, t) => new El(t), createTextNode: words, createDocumentFragment: () => new El(),
  querySelector: byQ, getElementById: byQ, hasFocus: () => true, fonts: { ready: Promise.resolve(), load: async () => [], addEventListener() {}, check: () => true },
});

class Watch { observe() {} unobserve() {} disconnect() {} }
const store = new Map();
let due = [], slowDown = 1;
const later = globalThis.setTimeout;
const search = "?gfx=new&look=classic";
const globals = {
  Node, Element: El, HTMLElement: El, document: doc, window: globalThis, self: globalThis,
  location: { search, href: `http://localhost/qb/${search}`, pathname: "/qb/", hash: "", origin: "http://localhost" },
  history: anything(), navigator: { deviceMemory: 8, userAgent: "node", maxTouchPoints: 0 },
  innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1,
  localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
  addEventListener() {}, removeEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
  getComputedStyle: () => ({ display: "block", opacity: "1", getPropertyValue: () => "" }),
  ResizeObserver: Watch, MutationObserver: Watch, IntersectionObserver: Watch,
  Worker: class { postMessage() {} terminate() {} addEventListener() {} }, // no Daily is built here
  BroadcastChannel: undefined,
  fetch: async () => { throw new Error("offline"); },
  requestAnimationFrame: (f) => due.push(f), cancelAnimationFrame() {},
  setTimeout: (f, ms, ...a) => later(f, ms === 1000 ? slowDown * ms : ms, ...a),
};
for (const [k, v] of Object.entries(globals)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
console.warn = () => {};

const F = (globalThis[key] = { asked: 0, log: [], hold: null, builds: 0 });
F.world = () => {
  const w = {
    isReady: false, error: null, levels: 3, records: true, staging: { sun: null, clear: null },
    async prepare() { F.builds++; if (F.hold) await F.hold; w.isReady = true; },
    resize() {}, setQuality() {}, fall: () => null, gpu: () => "", dispose() {},
    draw() { F.log.push("new"); return { players: new Map(), ball: null }; },
    stats: () => ({ rung: 0, players: { ready: w.isReady } }),
  };
  return w;
};

(async () => {
  const get = (f) => import(pathToFileURL(path.join(dir, f)).href);
  const out = {};
  const { app } = await get("js/main.js");
  const look = await get("js/look.js");
  let now = performance.now();
  const frame = () => {
    F.log.length = 0;
    const q = due;
    due = [];
    now += 17;
    for (const f of q) f(now);
    return F.log[0] || "nothing";
  };
  const drawn = async () => {
    for (let i = 0; i < 300; i++) {
      await nap(5);
      const d = look.lookState().pending ? null : frame();
      if (d && d !== "nothing" && !look.lookHolds()) { await nap(5); return frame(); }
    }
    return "nothing";
  };
  const button = (text) => overlay.all().find((e) => e.tagName === "BUTTON" && e.textContent === text);

  out.boot = await drawn();
  // Whatever today is, a game the new renderer has a look for.
  app.theme = { ...app.theme, time: "dusk", weather: "clear" };

  overlay.hidden = true;
  look.setLook("gameday");
  out.on = await drawn();

  // A long rebuild in plain view: the offer, then today's renderer.
  F.hold = new Promise(() => {});
  slowDown = 0.005;
  app.theme = { ...app.theme, key: "another" };
  for (let i = 0; i < 300 && !button("Keep waiting"); i++) { frame(); await nap(5); }
  slowDown = 1;
  assert.ok(button("Keep waiting"), "the way out is offered");
  out.held = byQ("[data-actions]").inert;
  button("Use standard graphics").fire("click");
  out.left = await drawn();
  out.leftWhy = look.lookState().stats.why;
  out.closed = overlay.hidden && !byQ("[data-actions]").inert;

  look.setLook("classic");
  out.off = await drawn();
  overlay.hidden = false;
  look.setLook("gameday");
  out.again = await drawn();
  out.againWhy = look.lookState().stats.why;
  out.builds = F.builds;
  process.stdout.write(`BOOT ${JSON.stringify(out)}\n`, () => process.exit(0));
})().catch((e) => { console.error(e); process.exit(1); });
