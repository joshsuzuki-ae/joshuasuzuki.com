"use strict";

// The hooks further parts of the controls and further tips plug into.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const DIR = path.join(ROOT, "qb", "fp", "js", "controls");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);
const ctl = (file) => load(`fp/js/controls/${file}`);
const memory = () => {
  const data = {};
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => (data[k] = String(v)) };
};

async function rig(hooks) {
  const [{ createInput }, { createControlSettings }, { createHooks }, v] = await Promise.all([ctl("input.js"), ctl("settings.js"), ctl("host.js"), load("fp/js/view.js")]);
  const app = { look: { yaw: 0, pitch: 0 }, lookSource: "mouse", mouseLook: v.createMouseLook(), held: {}, visibleTargets: [], aimId: null, ease: null, touch: false, state: null };
  const input = createInput({ app, view: { mode: "helmet" }, values: createControlSettings().values, now: () => 0, manual: () => true });
  if (hooks) input.hooks = createHooks(hooks);
  return { app, input };
}

test("without hooks the controls answer as before", async () => {
  for (const hooks of [null, [["none", {}]]]) {
    const { input } = await rig(hooks);
    assert.equal(input.fallback({}, "x"), "x");
    assert.equal(input.noTarget({}, "hi"), "hi");
    assert.equal(input.press("x", null, false), undefined);
    assert.equal(input.dragged({}, true), true);
    assert.equal(input.rightClick({}, "field"), false);
    assert.equal(input.away(1, 1), null);
    const v = { x: 1, y: 0 };
    assert.equal(input.move(v, {}), v);
  }
});

test("hooks answer in order, chain values, and a broken one steps aside", async () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    const { app, input } = await rig([
      ["a", { press: () => { throw new Error("x"); }, noTarget: (s, t) => `${t}!` }],
      ["b", { press: () => "lob", noTarget: (s, t) => `${t}?`, choose: () => ({ id: "z", by: "b" }) }],
    ]);
    assert.equal(input.press("x"), "lob");
    assert.equal(input.noTarget({}, "hi"), "hi!?");
    assert.equal(input.choose({ byId: {} }, {}), "z");
    assert.equal(input.st.by, "b");
    input.st.drive = { x: 0, y: 1 };
    assert.deepEqual(input.move({ x: 0, y: 0 }, {}), { x: 0, y: 1 });
    input.lifted();
    assert.deepEqual(input.move({ x: 0, y: 0 }, {}), { x: 0, y: 0 });
    input.turn(0.2);
    assert.equal(app.look.yaw, 0.2);
  } finally {
    console.warn = warn;
  }
});

test("tips wait for quiet, show once, and are remembered", async () => {
  const { createTips } = await ctl("guide-tips.js");
  const packs = { one: { create: () => ({ offer: (o) => (o.phase === "line" ? { id: "a", copy: { mode: "card", title: "A" } } : null) }) } };
  const storage = memory();
  const tips = createTips({ storage, packs });
  const o = { key: 1, phase: "line", clock: 20, device: "desktop" };
  assert.equal(tips.tick(o, 0.1, { id: "throw" }, true), null);
  const shown = tips.tick(o, 0.1);
  assert.equal(shown.id, "one:a");
  assert.equal(shown.copy.tip, true);
  for (let i = 0; i < 20; i++) tips.tick(o, 0.1);
  assert.equal(tips.tick({ ...o, phase: "live" }, 0.1), null);
  const again = createTips({ storage, packs });
  assert.equal(again.tick({ ...o, key: 5 }, 0.1), null);
  again.reset();
  assert.ok(again.tick({ ...o, key: 6 }, 0.1));
  assert.ok(again.dismiss());
  assert.equal(again.tick({ ...o, key: 9 }, 0.1), null);
  assert.equal(createTips({ storage: memory(), packs, allowed: false }).on, false);
  assert.equal(createTips({ storage: memory(), packs }).tick({ ...o, urgent: true }, 0.1), null);
  assert.ok(createTips({ storage, packs, only: "a" }).tick(o, 0.1));
});

test("every part's files keep the page's rules", () => {
  const files = fs.readdirSync(DIR, { recursive: true }).filter((f) => fs.statSync(path.join(DIR, f)).isFile());
  const css = fs.readFileSync(path.join(ROOT, "qb", "fp", "controls.css"), "utf8");
  for (const f of files) {
    const src = fs.readFileSync(path.join(DIR, f), "utf8");
    assert.ok(!/https?:\/\/|innerHTML|setAttribute\("style"/.test(src), f);
    if (f.endsWith(".css")) {
      assert.ok(!/backdrop-filter/.test(src), f);
      if (f.includes(path.sep)) assert.ok(css.includes(`./js/controls/${f.split(path.sep).join("/")}`), `${f} is imported`);
    }
    if (/^guide-/.test(f)) {
      assert.ok(!/\bcommand\(|flow\.\w+\(|\b(app|view|flow|s)\.[\w.]+\s*=[^=]/.test(src), `${f} touches the game`);
      assert.ok(!/setTimeout|setInterval|requestAnimationFrame|Date\.now/.test(src), `${f} keeps its own time`);
    }
  }
});
