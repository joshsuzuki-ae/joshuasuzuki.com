"use strict";

// How First Person's menus offer the tutorial and follow it (qb/fp/js/menus/bridge.js, integration.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", "fp", "js", file)).href);
const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
};

async function page(search = "") {
  const B = await load("menus/bridge.js");
  const { createControlsApi } = await load("controls/api.js");
  const win = new EventTarget();
  win.localStorage = memory();
  win.location = { search };
  win.fpControls = createControlsApi({ storage: memory(), tell: (name, detail) => win.dispatchEvent(new CustomEvent(name, { detail })) });
  B.watchGuide(win);
  return { B, win };
}

test("the tutorial's action says what pressing it does", async () => {
  const { B, win } = await page();
  const g = { status: "new", owns: true, replay: () => true };
  win.fpControls.attachGuide(g);
  const seen = ["new", "active", "done", "skipped"].map((status) => {
    g.status = status;
    const o = B.guideOf(win);
    return [o.status, o.label];
  });
  assert.deepEqual(seen, [["new", "How to play"], ["active", "Restart tutorial"], ["done", "Replay tutorial"], ["skipped", "Replay tutorial"]]);
  B.registerGuide({ label: "Tour", replay: () => true });
  assert.deepEqual([B.guideOf(win).status, B.guideOf(win).label], ["", "Tour"]);
  B.registerGuide(null);
});

test("a tutorial left part way on an earlier visit still counts as under way", async () => {
  const G = await load("controls/guide-steps.js");
  const visit = async (search, enabled = true) => {
    const { B, win } = await page(search);
    G.saveProgress(win.localStorage, { ...G.blankProgress(), status: "active", learned: ["call"] });
    const fresh = G.guideGate({ params: new URLSearchParams(search) }).fresh;
    const steps = G.createSteps({ progress: fresh ? G.blankProgress() : G.loadProgress(win.localStorage), enabled, save: (p) => G.saveProgress(win.localStorage, p) });
    win.fpControls.attachGuide(steps);
    return { B, win, steps };
  };
  const { B, win, steps } = await visit("");
  assert.deepEqual([B.guideOf(win).status, B.guideOf(win).label], ["active", "Restart tutorial"]);
  steps.skip();
  assert.equal(B.guideOf(win).status, "skipped");
  for (const [search, on] of [["?guide=1", true], ["?guide=0", false]]) {
    const v = await visit(search, on);
    assert.equal(v.B.guideOf(v.win).status, "new", search);
  }
  const junk = await page();
  junk.win.localStorage.setItem(G.GUIDE_STORE, "{");
  junk.win.fpControls.attachGuide({ status: "new", owns: true, replay: () => true });
  assert.equal(junk.B.guideOf(junk.win).status, "new");
});

test("the start menu is built again when the tutorial arrives or changes", async (t) => {
  const { win } = await page();
  const { integrate } = await load("menus/integration.js");
  const S = await load("menus/settings.js");
  globalThis.window = win;
  t.after(() => delete globalThis.window);
  const shell = { top: null, asking: false, root: null };
  let api;
  let builds = 0;
  const show = (id) => api.shown(null, (shell.top = { id, el: { querySelectorAll: () => [] } }));
  api = integrate({ shell, refresh: () => (builds++, show("home")) });
  const heard = [];
  t.after(S.onSettingChange((id) => heard.push(id)));
  const settle = () => new Promise((r) => setImmediate(r));

  win.fpControls.attachGuide(null);
  show("home");
  const g = { status: "new", owns: true, replay: () => true };
  win.fpControls.attachGuide(g);
  win.fpControls.guideChanged();
  await settle();
  assert.equal(builds, 1, "once for a guide that arrives late");
  assert.deepEqual(heard, ["guide"]);
  win.fpControls.guideChanged();
  await settle();
  assert.equal(builds, 1, "not when nothing changed");

  const home = shell.top;
  show("controls");
  g.status = "skipped";
  win.fpControls.guideChanged();
  await settle();
  assert.equal(builds, 1);
  api.shown(null, (shell.top = home));
  await settle();
  assert.equal(builds, 2, "on coming back to it");

  g.status = "active";
  win.fpControls.guideChanged();
  api.shown(null, (shell.top = null));
  await settle();
  assert.equal(builds, 2, "not once the menu has closed");
});

test("how forward is read rests on touch while the stick is off", async () => {
  const { B, win } = await page();
  const S = await load("menus/settings.js");
  B.joinOthers(win);
  const row = (touch) => S.settingGroups({ touch }).flatMap((g) => g.items).find((d) => d.id === "controls.moveRelative");
  assert.equal(row(true).dim(), false);
  S.setSetting("controls.touchStick", false);
  assert.equal(row(true).dim(), true);
  assert.equal(row(false).dim(), false, "keys still move him");
});
