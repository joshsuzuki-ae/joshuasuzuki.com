"use strict";

// The helmet frame in First Person is painted once as pixels and only laid
// over the picture afterward: no live blur for the browser to redo.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb/fp/js/hud", file)).href);
const src = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const mods = Promise.all([load("live-frame.js"), load("frame-bitmap.js")]);

const at = (f, x, y) => {
  const i = (Math.min(f.height - 1, Math.floor(y * f.height)) * f.width + Math.min(f.width - 1, Math.floor(x * f.width))) * 4;
  return [...f.pixels.subarray(i, i + 4)];
};

test("the painted frame is dark in the corners, clear in the middle and the same on both sides", async () => {
  const [{ frameShape }, { framePixels, FRAME_PIXELS }] = await mods;
  for (const aspect of [1.6, 16 / 9, 844 / 390, 390 / 844]) {
    const f = framePixels(frameShape(aspect));
    assert.equal(Math.min(f.width, f.height), FRAME_PIXELS);
    assert.ok(Math.abs(f.width / f.height - aspect) < 0.01, `${aspect} keeps its shape`);
    assert.equal(f.pixels.length, f.width * f.height * 4);
    const corner = at(f, 0.002, 0.002);
    assert.ok(corner[3] > 250 && corner[0] < 12 && corner[2] < 16, `${aspect}: the corner is shell`);
    assert.equal(at(f, 0.5, 0.5)[3], 0, `${aspect}: the middle is clear`);
    assert.equal(at(f, 0.5, 0.8)[3] < 8, true, `${aspect}: the bar fades out over the middle`);
    for (let y = 0; y < f.height; y += 7) {
      for (let x = 0; x < f.width / 2; x += 5) {
        assert.equal(f.pixels[(y * f.width + x) * 4 + 3], f.pixels[(y * f.width + f.width - 1 - x) * 4 + 3]);
      }
    }
    // The brow softens steadily inward.
    let last = 256;
    for (let k = 0; k < 20; k++) {
      const a = at(f, 0.5, k * 0.01)[3];
      assert.ok(a <= last + 1, `${aspect}: the brow fades inward`);
      last = a;
    }
    assert.ok(at(f, 0.5, 0)[3] > 200);
  }
});

test("the facemask bar shows low at the sides", async () => {
  const [{ frameShape }, { framePixels }] = await mods;
  const f = framePixels(frameShape(1.6));
  let peak = 0, where = 0;
  for (let y = 0.6; y < 0.92; y += 0.005) {
    const a = at(f, 0.12, y)[3];
    if (a > peak) [peak, where] = [a, y];
  }
  assert.ok(peak > 120 && peak < 200, `bar strength ${peak}`);
  assert.ok(where > 0.8 && where < 0.88, `bar at ${where}`);
});

test("extreme shapes still paint", async () => {
  const [{ frameShape }, { framePixels }] = await mods;
  for (const aspect of [0.2, 1, 4]) {
    const f = framePixels(frameShape(aspect), 120);
    assert.ok(at(f, 0, 0)[3] > 240);
    assert.equal(at(f, 0.5, 0.5)[3], 0);
  }
});

// Just enough of a page for createFrame.
function fakePage(width, height, { context = true } = {}) {
  const page = { paints: [], listeners: {}, after: [] };
  const classes = new Set();
  page.el = {
    clientWidth: width,
    clientHeight: height,
    children: 1,
    classList: { add: (c) => classes.add(c), contains: (c) => classes.has(c) },
    replaceChildren(...c) { this.children = c.length; },
    after(n) { page.after.push(n); },
  };
  globalThis.window = { innerWidth: width, innerHeight: height, addEventListener: (t, fn) => (page.listeners[t] = fn) };
  globalThis.ImageData = class { constructor(data, w, h) { Object.assign(this, { data, width: w, height: h }); } };
  globalThis.document = {
    createElement: (tag) => ({
      tag,
      attrs: {},
      on: {},
      addEventListener(type, fn) { this.on[type] = fn; },
      setAttribute(k, v) { this.attrs[k] = v; },
      getContext: (kind) => (context && kind === "2d" ? { putImageData: (im) => page.paints.push(im) } : null),
    }),
  };
  return page;
}
const settle = async (ok) => {
  for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(ok());
};

test.afterEach(() => {
  delete globalThis.window;
  delete globalThis.document;
  delete globalThis.ImageData;
});

test("the frame goes on a canvas beside the element the game toggles, and repaints only for a new shape", async () => {
  const [{ createFrame }] = await mods;
  const page = fakePage(1440, 900);
  const frame = createFrame(page.el);
  assert.equal(page.paints.length, 0, "loading does not wait for the paint");
  assert.deepEqual(page.after, [frame.el]);
  assert.equal(frame.el.tag, "canvas");
  assert.match(frame.el.className, /\bfp-helmet\b/);
  assert.equal(frame.el.attrs["aria-hidden"], "true");
  assert.equal(page.el.children, 0);
  await settle(() => page.paints.length === 1);
  assert.equal(frame.el.width, page.paints[0].width);

  page.el.clientWidth = 1600;
  page.el.clientHeight = 1000;
  page.listeners.resize();
  frame.build();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(page.paints.length, 1, "the same shape is not painted again");

  // Two changes in a row paint once, for the last.
  page.el.clientWidth = 844;
  page.el.clientHeight = 390;
  page.listeners.resize();
  page.el.clientWidth = 390;
  page.el.clientHeight = 844;
  page.listeners.resize();
  await settle(() => page.paints.length === 2);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(page.paints.length, 2);
  assert.ok(frame.el.height > frame.el.width);
});

test("the frame is painted again when its canvas comes back from a GPU reset", async () => {
  const [{ createFrame }] = await mods;
  const page = fakePage(1440, 900);
  const frame = createFrame(page.el);
  await settle(() => page.paints.length === 1);
  frame.el.on.contextrestored();
  await settle(() => page.paints.length === 2);
  assert.deepEqual(page.paints[1].data, page.paints[0].data);

  // A reset during a repaint ends on the newer shape.
  page.el.clientWidth = 390;
  page.el.clientHeight = 844;
  page.listeners.resize();
  frame.el.on.contextrestored();
  await settle(() => page.paints.length === 3);
  assert.ok(page.paints[2].height > page.paints[2].width);
});

test("without a canvas the page keeps its own frame", async () => {
  const [{ createFrame }] = await mods;
  const page = fakePage(1440, 900, { context: false });
  const frame = createFrame(page.el);
  frame.build();
  assert.equal(frame.el, page.el);
  assert.equal(page.el.children, 1);
  assert.ok(!page.el.classList.contains("hud-frame"));
});

test("the frame uses no live filter and keeps its place and rules", async () => {
  const [Fr] = await mods;
  for (const name of ["frameShape", "createFrame", "RUSH_FROM", "RUSH_FULL", "rushAmount", "rushCue", "rushMark", "createRush"]) assert.ok(name in Fr, name);
  for (const f of ["live-frame.js", "frame-bitmap.js"]) {
    const js = src(`qb/fp/js/hud/${f}`);
    assert.doesNotMatch(js, /feGaussianBlur|filter\s*:|\.filter\s*=|shadowBlur|toDataURL|toBlob|createObjectURL/, f);
  }
  const css = src("qb/fp/hud-live-choice.css");
  assert.match(css, /\.fp-helmet\.off \+ canvas\.hud-frame \{\s*display: none;/);
  const own = /canvas\.fp-helmet\.hud-frame \{([^}]*)\}/.exec(css)[1];
  assert.match(own, /pointer-events: none;/);
  assert.match(own, /filter: none;/, "slow motion leaves the frame alone");
  assert.match(css, /:has\(\.fp-final\) \.fp-stage > canvas\.fp-helmet\.hud-frame \{\s*visibility: hidden;/);
  assert.match(src("qb/fp/js/hud/live-choice.js"), /frame\.after\(edges\[k\]\)/, "the rush goes over the frame");
});
