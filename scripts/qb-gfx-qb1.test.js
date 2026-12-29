"use strict";

// QB1 on the new renderer under ?gfx=new: the switch between renderers
// (qb/js/gameday/gfx-switch.js) and the glue in qb/gfx/qb1/.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const root = path.join(__dirname, "..");
const url = (file) => pathToFileURL(path.join(root, file)).href;
const load = (file) => import(url(`qb/${file}`));
const src = (file) => fs.readFileSync(path.join(root, file), "utf8");
const DT = 1 / 60;
const settle = async (n = 4) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

let M;
test.before(async () => {
  const names = { gate: "js/gameday/gfx-gate.js", sw: "js/gameday/gfx-switch.js", back: "gfx/qb1/backend.js", cam: "gfx/qb1/camera.js", rp: "gfx/qb1/replay.js", pace: "gfx/qb1/pace.js", dir: "gfx/camera/director.js", replay: "gfx/camera/replay.js", geom: "gfx/camera/geom.js", rigs: "js/gameday/rigs.js", vision: "js/sim/vision.js", knobs: "js/sim/knobs.js" };
  M = Object.fromEntries(await Promise.all(Object.entries(names).map(async ([k, f]) => [k, await load(f)])));
  M.plays = await import(url("scripts/gfx-preview/plays.js"));
});

const day = (date) => JSON.parse(src(`qb/data/first-snaps/${date}.json`));
const play = (id, pre = 0.1) => {
  const spec = M.plays.PLAYS.find((p) => p.id === id);
  return M.plays.createPlay(day(spec.date), { ...spec, pre });
};
const lit = (key = "a") => ({ key, time: "dusk", weather: "clear", road: false, home: {} });
const unlit = (key = "z") => ({ key, time: "dusk", weather: "hail", road: false, home: {} });
const DEVICE = { side: 900, memory: 8, webgl: true, hardware3d: true, halfFloat: true };
const quietly = async (fn) => {
  const was = console.warn;
  console.warn = () => {};
  try { return await fn(); } finally { console.warn = was; }
};

// ---------------------------------------------------------------- switching

function rig(opts = {}) {
  const made = [], queue = [], held = [];
  let loads = 0, lost = 0, veil = false;
  const T = { covered: false };
  const host = (kind) => ({
    kind, frames: [], eased: [], gone: false,
    cameraGoal: () => ({ kind }),
    ease(cam, goal, dt, snap) { this.eased.push(snap); cam.by = kind; return cam; },
    project: () => ({ by: kind }), unproject: () => ({ by: kind }),
    render(cam, s, view) { if (this.boom) throw new Error("boom"); this.frames.push(view); },
    drawn: () => ({}), stats: () => ({ calls: 1, players: { ready: true } }),
    dispose() { this.gone = true; if (this.onLost) this.onLost(); },
  });
  const mod = {
    createNext(o) {
      if (opts.refuse) throw new Error("no context");
      const h = host("new");
      h.o = o;
      h.onLost = o.onLost;
      const back = { built: [], prepare: async (t) => { back.built.push(t.key); if (opts.prepare) await opts.prepare(); }, canReplay: () => true, replay: () => true, skip: () => true };
      h.back = back;
      made.push(h);
      return { host: h, back };
    },
  };
  const gate = M.gate.createGate({ flag: "new", device: opts.device || DEVICE, storage: null, timeoutMs: opts.timeoutMs || 5000, load: async () => { loads++; if (opts.fail) throw new Error("offline"); return mod; } });
  const sw = M.sw.createGfxSwitch({
    gate,
    current: ({ onLost }) => { if (opts.noToday) throw new Error("none"); const h = host("current"); h.lose = onLost; made.push(h); return h; },
    page: { covered: () => T.covered, framing: () => ({}), changed() {}, hold: (on) => held.push(on) },
    onLost: () => lost++, veil: (on) => (veil = on), later: (fn) => queue.push(fn),
  });
  const cam = {};
  const frame = (theme, view = {}) => {
    const s = { phase: "presnap" };
    sw.ease(cam, sw.cameraGoal(cam, s, 1.7, false), DT, false);
    sw.render(cam, s, { theme, ...view }, 1280, 720, 1, 0);
  };
  return { sw, gate, made, cam, T, frame, held, last: () => made[made.length - 1], flush: () => queue.splice(0).forEach((f) => f()), get loads() { return loads; }, get lost() { return lost; }, get veil() { return veil; } };
}

test("a game with a look loads the new renderer, holds play meanwhile and seats its camera", async () => {
  const R = rig();
  R.frame(lit());
  assert.equal(R.sw.holding, true);
  assert.equal(R.sw.paced, true);
  assert.equal(R.veil, true);
  assert.equal(R.sw.project(0, 0, 0), null);
  await settle();
  assert.equal(R.sw.holding, false);
  assert.equal(R.veil, false);
  assert.deepEqual(R.held, [true, false]);
  R.frame(lit());
  const h = R.last();
  assert.equal(h.kind, "new");
  assert.equal(h.o.strict, true);
  assert.deepEqual(h.eased, [true]);
  assert.equal(h.frames.length, 1);
  assert.equal(R.sw.stats().renderer, "new");
  assert.equal(R.sw.stats().why, "flag");
  // The next game's stadium is built in the same world.
  R.frame(lit("b"));
  await settle();
  assert.equal(R.made.length, 1);
  assert.deepEqual(h.back.built, ["a", "b"]);
});

test("without a look or a strong enough device nothing new is fetched", async () => {
  for (const [opts, theme, why] of [[{}, unlit(), "no-look"], [{ device: { ...DEVICE, side: 400 } }, lit(), "small-screen"], [{ device: { ...DEVICE, hardware3d: false } }, lit(), "software"]]) {
    const R = rig(opts);
    R.frame(theme);
    await settle();
    assert.equal(R.loads, 0);
    assert.equal(R.sw.paced, false);
    assert.equal(R.sw.stats().why, why);
    assert.equal(R.sw.canReplay({}), false);
    assert.equal(R.last().frames.length, 1);
  }
});

test("the field behind a menu keeps its renderer while other games are browsed", async () => {
  const R = rig();
  R.T.covered = true;
  R.frame(lit());
  await settle();
  R.frame(unlit());
  R.frame(lit("other"));
  await settle();
  assert.equal(R.made.length, 1);
  assert.deepEqual(R.last().back.built, ["a"]);
  R.T.covered = false;
  R.frame(unlit());
  assert.equal(R.made[0].gone, true);
  assert.equal(R.last().kind, "current");
  assert.equal(R.lost, 0, "closing the new world on purpose is no loss");
});

test("a failed load, start or build and a timeout fall back to today's renderer", () => quietly(async () => {
  for (const opts of [{ fail: true }, { refuse: true }, { prepare: () => Promise.reject(new Error("bad build")) }, { prepare: () => new Promise(() => {}), timeoutMs: 10 }]) {
    const R = rig(opts);
    R.frame(lit());
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(R.sw.stats().renderer, "current");
    assert.equal(R.sw.stats().why, "load-failed");
    assert.equal(R.veil, false);
    assert.ok(R.made.filter((h) => h.kind === "new").every((h) => h.gone));
    R.frame(lit("b"));
    await settle();
    assert.equal(R.loads, 1, "it stays down for the visit");
    assert.equal(R.last().frames.length, 1);
  }
}));

test("a lost context or a failed draw goes to today's renderer, and losing that goes on to 2D", () => quietly(async () => {
  for (const how of ["context-lost", "draw-failed"]) {
    const R = rig();
    R.frame(lit());
    await settle();
    R.frame(lit());
    const first = R.last();
    if (how === "context-lost") first.onLost();
    else { first.boom = true; R.frame(lit()); assert.equal(first.gone, false, "not torn down inside its own frame"); R.flush(); }
    assert.equal(first.gone, true);
    assert.equal(R.lost, 0);
    assert.equal(R.sw.stats().why, how);
    R.frame(lit());
    assert.equal(R.cam.by, "current");
    assert.deepEqual(R.last().eased.slice(0, 1), [true]);
    R.last().lose();
    assert.equal(R.lost, 1);
  }
  const R = rig({ noToday: true });
  R.frame(lit());
  await settle();
  R.last().onLost();
  R.frame(lit());
  R.flush();
  assert.equal(R.lost, 1, "no 3D at all is 2D at once");
}));

test("a renderer too slow at its lowest level gives way to today's", async () => {
  const R = rig();
  R.frame(lit());
  await settle();
  R.last().o.onSpent();
  R.flush();
  assert.equal(R.sw.stats().why, "too-slow");
  R.frame(lit("next"));
  await settle();
  assert.equal(R.sw.stats().why, "too-slow-before");
});

test("changing games while one loads keeps the latest; disposing leaves nothing", async () => {
  const waits = [];
  const R = rig({ prepare: () => new Promise((r) => waits.push(r)) });
  R.frame(lit("a"));
  await settle();
  R.frame(lit("b"));
  waits[1]();
  waits[0]();
  await settle();
  assert.equal(R.made.length, 1);
  R.frame(lit("c"));
  R.sw.dispose();
  waits[2]();
  await settle();
  assert.equal(R.last().gone, true);
  assert.equal(R.veil, false);
  assert.equal(R.sw.stats().loading, false);
});

// ---------------------------------------------------------------- the whole chain

// look.js, gameday/index.js, host.js and the switch as they are, with
// every renderer they draw with replaced.
function mirrored(fake) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qb-gfx-"));
  fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
  const real = ["js/look.js", "js/gameday/index.js", "js/gameday/host.js", "js/gameday/gfx-gate.js", "js/gameday/gfx-switch.js", "gfx/qb1/index.js"];
  globalThis[fake.key] = fake;
  const F = `const F = globalThis[${JSON.stringify(fake.key)}];`;
  const stubs = {
    "js/render/renderer.js": `${F} export const cheer = { level: 0 }; export const prepareTheme = () => {}; export const render = () => F.log.push("2d");`,
    "js/gameday/overlay.js": "export const drawOverlay = () => {};",
    "js/gameday/scene.js": `${F} export const RUNGS = [1, 2, 3, 4, 5].map(() => ({ scale: 1 }));
      export const createScene = ({ canvas }) => { F.today = canvas; return { resize() {}, setQuality() {}, update: () => ({ info: new Map() }), render: () => F.log.push("current"), stats: () => ({ rung: 0, players: {} }), gpu: () => "", dispose() {} }; };`,
    "gfx/render/world.js": `${F} F.asked++; export const createWorld = (canvas) => { F.next = canvas; return F.world(); };`,
  };
  const put = (f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
  for (const [f, text] of Object.entries(stubs)) put(f, text);
  for (const f of real) {
    const text = src(`qb/${f}`);
    put(f, text);
    for (const m of text.matchAll(/(?:from|import\()\s*"(\.[^"]+)"/g)) {
      const dep = path.posix.join(path.posix.dirname(f), m[1]);
      if (real.includes(dep) || stubs[dep] || !fs.existsSync(path.join(root, "qb", dep))) continue;
      put(dep, `export * from ${JSON.stringify(url(`qb/${dep}`))};`);
    }
  }
  return { get: (f) => import(pathToFileURL(path.join(dir, f)).href), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function element() {
  const el = {
    style: {}, on: {}, children: [], className: "", clientWidth: 1280, clientHeight: 720, parent: null,
    append(...k) { for (const c of k) { c.parent = el; el.children.push(c); } },
    after(c) { c.parent = el.parent; el.parent.children.splice(el.parent.children.indexOf(el) + 1, 0, c); },
    remove() { if (el.parent) el.parent.children = el.parent.children.filter((c) => c !== el); el.parent = null; },
    addEventListener(k, fn) { (el.on[k] ||= []).push(fn); }, removeEventListener() {}, setAttribute() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 1280, bottom: 720, width: 1280, height: 720 }),
    getContext: () => ({ setTransform() {}, clearRect() {}, getExtension: (n) => (n === "WEBGL_debug_renderer_info" ? {} : { loseContext() {} }), getParameter: () => "Test GPU" }),
    lose() { for (const fn of el.on.webglcontextlost || []) fn({ preventDefault() {} }); },
    querySelector: (q) => (q === "[data-canvas]" ? el.children[0] : null),
  };
  return el;
}

function fakeWorld(o = {}) {
  const w = {
    isReady: false, error: null, levels: 3, level: 0, frames: [], falls: 0, records: true, staging: { sun: 3.7, clear: null }, gone: false,
    async prepare() { w.isReady = true; },
    resize(x, y, r) { w.size = [x, y, r]; },
    setQuality(i) { w.level = i; },
    draw(f) {
      if (o.boom) throw new Error("draw failed");
      const s = f.state;
      w.frames.push({ ...f });
      // Reports everyone, so the backend's own filter is what is tested.
      return { players: new Map([...s.offense, ...s.defense].map((p) => [p.id, { head: [p.x, p.y, 2], chest: [p.x, p.y, 1.4], kind: "run" }])), ball: null };
    },
    fall() { w.falls++; return null; },
    stats: () => ({ rung: w.level, players: { ready: w.isReady } }), gpu: () => "Test GPU", dispose() { w.gone = true; },
  };
  return w;
}
function fakePage(P) {
  return {
    isCovered: false, isPaused: false, tape: false, shown: null, ready: true, refreshes: 0,
    covered() { return this.isCovered; }, paused() { return this.isPaused; }, live: () => true, lead: () => 0, veiled: () => true,
    onTape() { return this.tape; }, frames: () => P.frames, layout: () => "", framing: () => ({}), hold() {},
    // main.js cannot refresh before initLook() has returned.
    changed() { if (!this.ready) throw new ReferenceError("ui before initialization"); this.refreshes++; },
    show(x) { this.shown = x; },
  };
}

async function inPage(key, search, o, fn) {
  const keep = {};
  const put = (k, v) => { keep[k] = Object.getOwnPropertyDescriptor(globalThis, k); Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true }); };
  const stage = element();
  stage.append(element());
  const realTimeout = globalThis.setTimeout;
  put("location", { search });
  put("window", { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1, addEventListener() {} });
  put("navigator", { deviceMemory: 8 });
  const made = () => { const el = element(); if (o.gpu === null) el.getContext = () => null; else if (o.gpu) { const gl = el.getContext(); gl.getParameter = () => o.gpu; el.getContext = () => gl; } return el; };
  put("document", { hidden: false, createElement: made, querySelector: () => null, head: element(), body: element(), documentElement: { style: {}, dataset: {} } });
  put("MutationObserver", class { observe() {} disconnect() {} });
  put("requestAnimationFrame", () => 0);
  put("setTimeout", (f, ms) => { const t = realTimeout(f, ms); t.unref(); return t; });
  const fake = { key, asked: 0, log: [], world: () => { if (o.refuse) throw new Error("no world"); return fakeWorld(o); } };
  const tree = mirrored(fake);
  try {
    await quietly(async () => {
      const look = await tree.get("js/look.js");
      const P = play("pass");
      const page = Object.assign(fakePage(P), { ready: false });
      look.initLook({ stage, prefs: { ...o.prefs }, savePrefs() {}, overlay: { hidden: true }, gfx: o.hc ? undefined : page });
      page.ready = true;
      for (let i = 0; i < 400 && look.lookState().pending; i++) await new Promise((r) => realTimeout(r, 5));
      const cam = look.createCamera();
      let now = 1;
      const frame = () => {
        look.easeCamera(cam, look.cameraGoal(cam, P.state, 16 / 9, false, {}), DT);
        look.render(null, cam, P.state, { theme: lit(), quality: 0, chips: [] }, 1280, 720, (now += DT));
        return fake.log[fake.log.length - 1];
      };
      frame();
      for (let i = 0; i < 400 && look.lookHolds(); i++) await new Promise((r) => realTimeout(r, 5));
      await fn({ look, fake, frame, stage, cam, P, page, wait: () => new Promise((r) => realTimeout(r, 20)) });
    });
  } finally {
    tree.done();
    for (const [k, d] of Object.entries(keep)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
  }
}
test("without the flag, with another value, and for a game that lends nothing, look.js never asks for the new renderer", async () => {
  for (const [i, [search, hc]] of [["?look=gameday", false], ["?look=gameday&gfx=old", false], ["?look=gameday&gfx=new", true]].entries()) {
    await inPage(`__gfxOff${i}`, search, { hc }, async ({ look, fake, frame }) => {
      assert.equal(frame(), "current");
      assert.equal(fake.asked, 0);
      assert.equal(look.lookHolds(), false);
      assert.equal(look.lookState().stats.renderer, undefined);
      assert.deepEqual(look.CREDITS, (await load("js/gameday/credits.js")).CREDITS);
    });
  }
});

test("look.js: losing the new renderer's context brings today's, and losing that brings 2D", async () => {
  await inPage("__gfxLost", "?look=gameday&gfx=new", {}, async ({ look, fake, frame, stage, cam, P }) => {
    frame();
    assert.equal(fake.asked, 1);
    assert.equal(look.lookState().stats.renderer, "new");
    assert.equal(fake.today, undefined);
    assert.ok(look.CREDITS.length > 2);
    // Clicks land on the turf under them.
    const at = look.project(cam, P.state.qb.x, P.state.qb.y, 0), g = look.unproject(cam, at.x, at.y);
    assert.ok(Math.hypot(g.x - P.state.qb.x, g.y - P.state.qb.y) < 1e-6);
    fake.next.lose();
    assert.equal(frame(), "current");
    assert.equal(stage.children.length, 2);
    fake.today.lose();
    assert.equal(look.lookState().name, "classic");
    assert.equal(frame(), "2d");
  });
});

test("look.js: a page under ?gfx=new that starts in 2D boots, and leaving 3D later still refreshes", async () => {
  const starts = [
    ["?gfx=new&look=classic", {}],
    ["?gfx=force", { prefs: { look: "classic" } }],
    ["?gfx=new", { prefs: { lookFell: Date.now() } }],
    ["?gfx=new", { gpu: null }],
    ["?gfx=new", { gpu: "Google SwiftShader" }],
  ];
  for (const [i, [search, o]] of starts.entries()) {
    await inPage(`__gfx2d${i}`, search, o, async ({ look, fake, frame, page, wait }) => {
      assert.equal(look.lookState().name, "classic");
      assert.equal(frame(), "2d");
      assert.equal(fake.asked, 0);
      if ("gpu" in o) return;
      look.setLook("gameday");
      for (let n = 0; n < 50 && look.lookState().pending; n++) await wait();
      frame();
      for (let n = 0; n < 50 && look.lookHolds(); n++) await wait();
      assert.equal(look.lookState().stats.renderer, "new");
      const before = page.refreshes;
      look.setLook("classic");
      assert.equal(page.refreshes, before + 1);
    });
  }
});

test("look.js: turning 3D on again after the new renderer failed draws with today's", async () => {
  for (const how of ["lost", "refuse", "boom"]) {
    await inPage(`__gfxAgain${how}`, "?look=gameday&gfx=new", how === "lost" ? {} : { [how]: true }, async ({ look, fake, frame, stage, wait }) => {
      if (how === "lost") fake.next.lose();
      for (let n = 0; n < 3; n++) { frame(); await wait(); }
      assert.equal(frame(), "current");
      const why = look.lookState().stats.why;
      frame();
      assert.equal(look.lookState().stats.why, why, "the switch that fell back keeps its reason");
      for (let round = 0; round < 2; round++) {
        const old = fake.today;
        look.setLook("classic");
        assert.equal(frame(), "2d");
        look.setLook("gameday");
        for (let n = 0; n < 50 && look.lookState().pending; n++) await wait();
        fake.log.length = 0;
        assert.equal(frame(), "current");
        assert.notEqual(fake.today, old);
        assert.equal(stage.children.length, 2);
        assert.deepEqual([look.lookState().stats.renderer, look.lookState().stats.why, look.lookHolds()], ["current", "failed", false]);
      }
    });
  }
});

test("look.js: a new renderer that cannot start or draw gives way to today's, then 2D", async () => {
  for (const o of [{ refuse: true }, { boom: true }]) {
    await inPage(`__gfxFail${Object.keys(o)[0]}`, "?look=gameday&gfx=new", o, async ({ look, fake, frame, wait }) => {
      frame();
      await wait();
      frame();
      await wait();
      assert.equal(frame(), "current");
      fake.today.lose();
      assert.equal(look.lookState().name, "classic");
    });
  }
});

test("the game's own code reaches the new renderer only through the switch's lazy import", () => {
  const walk = (d) => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : e.name.endsWith(".js") ? [`${d}/${e.name}`] : []));
  const hits = walk("qb/js").filter((f) => /from\s+"[^"]*gfx\/(qb1|render|camera|anim)\//.test(src(f)));
  assert.deepEqual(hits, []);
  assert.match(src("qb/js/gameday/index.js"), /if \(gfxAsked\(flag\)\) \{\s*gate \|\|= createGate\(\{ flag, load: \(\) => import\("\.\.\/\.\.\/gfx\/qb1\/index\.js"\) \}\);/);
  assert.match(src("scripts/game-bundle/bundle.js"), /"qb\/gfx\/qb1\/index\.js"/);
});

// ---------------------------------------------------------------- backend

const SAFE = { left: 0.02, right: 0.98, top: 0.1, bottom: 0.82 };
const BESIDE = { ...SAFE, right: 0.67 };
const shot = (more = {}) => ({ aspect: 16 / 9, huddle: false, replay: false, routes: null, safe: SAFE, figScale: 1, ...more });

async function mounted(P, o = {}) {
  const world = fakeWorld(), page = fakePage(P), cam = {};
  let ms = 0, now = 1;
  const back = M.back.createBackend(world, { page, pace: o.pace || M.pace.createPace(), clock: () => ms, onSpent: o.onSpent, replays: o.replays });
  back.resize(1280, 720, 2);
  await back.prepare(lit(), P.state);
  const s = P.state;
  const frame = (view = {}, dt = DT, more = {}, mode = "broadcast") => {
    ms += o.gap || dt * 1000;
    if (!page.isPaused) now += dt;
    back.ease(cam, back.goal(mode, s, shot({ replay: !!view.replay, ...more })), dt, false);
    return back.update({ state: s, view: { theme: lit(), ...view }, now, camera: { position: { y: B.eye ?? cam.y } }, cut: false, lead: 0, cheer: 0 });
  };
  const step = (view, n = 3) => { for (let i = 0; i < n; i++) P.tick(); return frame(view, DT * n); };
  const B = { world, page, cam, back, frame, step, last: () => world.frames[world.frames.length - 1] };
  return B;
}

test("the backend passes QB1's view on as the world's contract names it", async () => {
  const P = play("pass");
  const B = await mounted(P);
  assert.deepEqual(B.world.size, [1280, 720, M.back.MAX_RATIO]);
  const view = { routes: [{ id: "o_X", pts: [] }], knownRoutes: null, focusId: "o_X", hoverId: "o_X", keyDefender: null, reveal: false, tele: null, aids: { readNums: true }, coach: false, huddle: true, chips: [], shake: 1 };
  B.frame(view, DT, { routes: [] });
  const f = B.last();
  assert.deepEqual(f.art, { routes: view.routes, knownRoutes: null, focusId: "o_X", hoverId: "o_X", keyDefender: null, reveal: false, tele: null, aids: view.aids, coach: false });
  assert.equal(f.huddle, true);
  assert.equal(f.cut, true);
  assert.equal(f.lines, true);
  assert.equal(f.scale, 1);
  assert.equal(f.focus.length, 2);
  assert.equal(B.back.shake, false);
  // Everything today's scene reads from the view has a way through.
  const read = new Set([...src("qb/js/gameday/scene.js").matchAll(/view\.([a-zA-Z]+)/g)].map((m) => m[1]));
  for (const k of read) assert.ok(M.back.ART.includes(k) || ["theme", "coach", "huddle", "replay", "tape", "vision"].includes(k), `frame.art has no ${k}`);
});

test("defenders outside the vision cone are never reported, also under the pause menu", async () => {
  const P = play("pass");
  const B = await mounted(P);
  const s = P.state;
  B.frame();
  while (s.phase !== "live" || s.t < 1) B.step();
  // Facing sideways, so much of the defense is out of sight.
  const v = { ...M.vision.visionFor(s, M.knobs.KNOBS), angle: 0, periph: Math.min(1.2, M.knobs.KNOBS.vision.periph) };
  const vision = { v, mem: new Map(), now: 1 };
  const out = s.defense.filter((d) => M.vision.seen(v, d.x, d.y) < 0.2);
  assert.ok(out.length > 0);
  const check = ({ info }) => {
    for (const d of s.defense) assert.equal(info.has(d.id), M.vision.seen(v, d.x, d.y) >= M.back.HIDDEN, d.id);
    assert.equal(B.last().vision, vision);
  };
  check(B.frame({ vision }));
  assert.equal(B.back.stats().hidden, out.length);
  const was = { ...B.cam };
  B.page.isCovered = B.page.isPaused = true;
  check(B.frame({ clean: true, coach: true, vision: null }, DT, { safe: BESIDE }));
  assert.deepEqual(B.cam, was, "a held play keeps its shot");
  B.page.isCovered = B.page.isPaused = false;
  check(B.frame({ vision }));
  assert.equal(B.frame({ vision: null }).info.size, 22);
  assert.match(src("qb/gfx/anim/driver.js"), /seen\(vis\.v, p\.x, p\.y\) < 0\.2/, "the animation layer hides by the same rule");
});

test("live play is filmed by the director and the teach tape by today's rigs", async () => {
  const P = play("pass"), s = P.state;
  const cam = M.cam.createCamera({ lead: () => 0, scale: () => 1, veiled: () => true, page: () => ({}) });
  const dir = M.dir.createDirector({ preset: "director" });
  const c = {};
  for (let i = 0; i < 400 && s.phase !== "dead"; i++) {
    cam.ease(c, cam.goal("broadcast", s, shot()), DT * 2, false);
    const pose = dir.update(s, null, { dt: DT * 2, aspect: 16 / 9, safe: M.cam.roomy(SAFE), mode: "broadcast", huddle: false, routes: null, scale: 1, lead: 0, veiled: true, cut: i === 0 });
    for (const k of ["x", "y", "z", "lx", "ly", "lz", "fov"]) assert.ok(Math.abs(c[k] - pose[k]) < 1e-9, k);
    P.tick(); P.tick();
  }
  P.finish();
  const tape = shot({ replay: true });
  cam.ease(c, cam.goal("broadcast", s, tape), DT, false);
  const want = {};
  M.rigs.easePose(want, M.rigs.cameraGoal("broadcast", s, tape), DT, true);
  for (const k of ["x", "y", "z", "fov"]) assert.equal(c[k], want[k]);
  assert.equal(cam.shot(), "tape");
  cam.ease(c, cam.goal("all22", s, shot()), DT, false);
  assert.equal(cam.shot(), "all22");
});

const onScreen = (pose, x, y, z = 1, aspect = 16 / 9) => M.geom.project(M.geom.basis(pose, aspect, {}), x, y, z, {});
const inside = (q, r) => q.u >= r.left && q.u <= r.right && q.v >= r.top && q.v <= r.bottom;

test("after the whistle the shot moves clear of the result card", () => {
  for (const id of ["pass", "sack"]) {
    const P = play(id), s = P.state, dir = M.dir.createDirector();
    let pose;
    const go = (safe) => (pose = dir.update(s, null, { dt: DT * 3, aspect: 16 / 9, safe }));
    go(SAFE);
    while (!P.over) { P.tick(); P.tick(); P.tick(); go(SAFE); }
    for (let i = 0; i < 90; i++) go(BESIDE);
    const who = s.byId[pose.subject];
    assert.ok(inside(onScreen(pose, who.x, who.y), BESIDE), `${id}: ${JSON.stringify(onScreen(pose, who.x, who.y))}`);
    // And back again, to the same place however often.
    for (let i = 0; i < 90; i++) go(SAFE);
    const a = { ...pose };
    for (let i = 0; i < 90; i++) go(BESIDE);
    for (let i = 0; i < 90; i++) go(SAFE);
    assert.ok(Math.abs(a.z - pose.z) < 0.5);
  }
});

test("All-22 frames the formation and ignores defenders hidden from the quarterback", () => {
  const run = (shift) => {
    const P = play("pass"), s = P.state, dir = M.dir.createDirector();
    const go = () => dir.update(s, null, { dt: 0.05, aspect: 16 / 9, safe: SAFE, mode: "all22", veiled: true });
    let pose = go();
    for (const p of s.offense) assert.ok(inside(onScreen(pose, p.x, p.y, 0), SAFE));
    while (s.phase === "presnap") { P.tick(); pose = go(); }
    for (let i = 0; i < 30; i++) {
      P.tick();
      const d = s.defense[0], y = d.y;
      d.y += shift;
      pose = go();
      d.y = y;
    }
    return { ...pose };
  };
  assert.equal(run(40).z, run(0).z);
});

test("leaving the huddle the shot glides to the line without a cut", () => {
  const HUDDLE = { left: 30 / 1280, right: 0.7, top: 74 / 720, bottom: 1 - 200 / 720 };
  const LINE = M.cam.lineGuess(HUDDLE, 1280, 720);
  const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  for (const mode of ["broadcast", "all22"]) {
    for (const [walks, line] of [[true, LINE], [true, { ...LINE, bottom: LINE.bottom - 0.06 }], [false, LINE]]) {
      const s = play("pass", 30).state, c = {};
      let k = 0;
      const cam = M.cam.createCamera({ lead: () => 0, scale: () => 1, veiled: () => true, page: () => ({}), size: () => [1280, 720], walk: () => (walks && k > 0 && k < 1 ? { k, seconds: 1.6, routes: null } : null) });
      const go = (huddle, safe) => { const was = { ...c }; cam.ease(c, cam.goal(mode, s, shot({ huddle, safe })), DT, false); return gap(was, c); };
      s.t = 3;
      go(true, HUDDLE);
      for (let i = 0; i < 30; i++) { s.t += DT; go(true, HUDDLE); }
      const start = { ...c };
      let most = 0;
      for (let i = 1; i < 96; i++) { k = i / 96; s.t += DT; most = Math.max(most, go(true, HUDDLE)); }
      if (walks) assert.ok(gap(start, c) > 1, "the move begins with the walk");
      // The clock starts over and the layout follows a frame later.
      k = 1; s.t = 0;
      most = Math.max(most, go(false, HUDDLE));
      assert.equal(cam.shot(), mode === "all22" ? "all22" : "presnap");
      const arrived = { ...c };
      let late;
      for (let i = 1; i <= 180; i++) { s.t += DT; most = Math.max(most, go(false, line)); if (i === 48) late = { ...c }; }
      const want = { ...M.dir.createDirector({ preset: "director" }).update(s, null, { dt: DT, aspect: 16 / 9, safe: M.cam.roomy(line), mode, cut: true, veiled: true }) };
      const whole = gap(start, c);
      assert.ok(gap(want, c) < 0.05, `${mode} ends on the pre-snap framing`);
      assert.ok(most < Math.max(0.3, whole / 20), `${mode}: ${most} yd in one frame of ${whole}`);
      if (walks && line === LINE) assert.ok(gap(late, c) < 0.02 && gap(arrived, c) < whole / 2, `${mode} is settled 0.8 s after arriving`);
    }
  }
});

test("a snap taken during the glide carries the move on", () => {
  const P = play("pass"), s = P.state, dir = M.dir.createDirector({ preset: "director" });
  const go = (huddle) => ({ ...dir.update(s, null, { dt: DT, aspect: 16 / 9, safe: huddle ? BESIDE : SAFE, huddle, veiled: true }) });
  s.t = 2; go(true);
  s.t = 0;
  const seen = [go(false), go(false)];
  assert.equal(seen[0].cut, false);
  for (let i = 0; i < 120; i++) { P.tick(); seen.push(go(false)); }
  assert.notEqual(s.phase, "presnap");
  const steps = seen.slice(1).map((q, i) => Math.hypot(q.x - seen[i].x, q.y - seen[i].y, q.z - seen[i].z));
  const whole = Math.hypot(seen[0].x - seen.at(-1).x, seen[0].y - seen.at(-1).y, seen[0].z - seen.at(-1).z);
  assert.ok(Math.max(...steps) < whole / 15, `${Math.max(...steps)} of ${whole}`);
});

test("the teach tape is placed again once the host knows what it shows", async () => {
  const { momentOf } = await load("js/gameday/motion.js");
  const s = play("pass").finish().state, tape = shot({ replay: true }), c = {};
  const cam = M.cam.createCamera({ lead: () => 0, scale: () => 1, veiled: () => true, page: () => ({}) });
  cam.ease(c, cam.goal("broadcast", { ...s, phase: "live", carrier: null, qbRunner: false }, tape), DT, false);
  const m = momentOf(s, { phase: "yac", step: 100 });
  cam.ease(c, cam.goal("broadcast", m, tape), DT, false);
  const want = {};
  M.rigs.easePose(want, M.rigs.cameraGoal("broadcast", m, tape), DT, true);
  for (const k of ["x", "y", "z", "fov"]) assert.equal(c[k], want[k]);
});

test("the near goal post is left out while play is filmed from behind it, and kept in replays", async () => {
  assert.equal(M.back.hidesPost(-5.8), false);
  assert.equal(M.back.hidesPost(-6.1), true);
  assert.equal(M.back.hidesPost(-5.8, true), true);
  assert.equal(M.back.hidesPost(-5.4, true), false);
  const P = play("sack"), s = P.state, B = await mounted(P);
  B.eye = 20;
  B.frame();
  assert.equal(B.last().hideNearPost, false);
  B.eye = -15;
  B.frame();
  assert.equal(B.last().hideNearPost, true);
  assert.equal(B.back.stats().nearPost, false);
  while (!P.over) B.step();
  B.back.replay(s);
  const from = B.world.frames.length;
  for (let i = 0; i < 30; i++) B.frame({}, 0.1);
  const shown = B.world.frames.slice(from).filter((f) => f.lines === false);
  assert.ok(shown.length > 0 && shown.every((f) => !f.hideNearPost));
  assert.equal(B.back.stats().nearPost, true);
  B.back.skip();
  B.frame();
  assert.equal(B.last().hideNearPost, true);
  B.page.tape = true;
  B.frame({ replay: true });
  assert.equal(B.last().hideNearPost, false);

  // In the stadium the post leaves the view and stays in the shade bake.
  const { createChooser } = await load("gfx/sideline/batch.js");
  const { THREE } = await load("gfx/render/shared.js");
  const it = { at: new THREE.Sphere(new THREE.Vector3(0, 0, -10), 2), tris: [3, 2, 1], near: 65, mid: 14, level: 1, away: true };
  const chooser = createChooser([it], 1e6), eye = new THREE.PerspectiveCamera(40, 1.6);
  chooser.choose(eye);
  assert.equal(it.want, -1);
  chooser.all(1);
  assert.equal(it.level, 1);
  it.away = false;
  chooser.choose(eye);
  assert.ok(it.want >= 0);
  assert.match(src("qb/gfx/render/world.js"), /sideline\.hideNearPost\(!!frame\.hideNearPost\);\s*b\.sideline\.update/);
});

// ---------------------------------------------------------------- replay

const snapshot = (s) => JSON.stringify([[...s.offense, ...s.defense].map((p) => [p.x, p.y, p.facing, p.vx, p.vy, p.down, "down" in p, p.screenBlock && p.screenBlock.engaged]), s.ball, "_replayBallAir" in s, s.phase, s.result, s.t]);

test("a directed replay runs apart from the game and leaves it as it was", async () => {
  const P = play("sack"), s = P.state;
  const B = await mounted(P);
  B.frame();
  assert.equal(B.back.canReplay(s), false);
  while (!P.over) B.step();
  assert.equal(M.rp.notable(s), true);
  assert.equal(B.back.canReplay(s), true, "offered at the whistle");
  const before = snapshot(s);
  assert.equal(B.back.replay(s), true);
  assert.ok(B.page.shown);
  B.frame({}, 0.2);
  assert.equal(B.last().replay, false, "an early press lets contact finish recording");
  assert.equal(B.world.falls, 0);
  const from = B.world.frames.length;
  let n = 0;
  do {
    const out = B.frame({}, 0.1);
    if (B.back.stats().replay) { assert.equal(out.view.replay, true); assert.equal(out.view.coach, true); }
    assert.equal(snapshot(s), before);
  } while (B.back.replaying && ++n < 400);
  assert.ok(n > 10 && n < 400);
  assert.equal(B.world.falls, 1);
  assert.equal(B.page.shown, null);
  const shown = B.world.frames.slice(from).filter((f) => f.lines === false);
  assert.ok(shown[0].cut && shown[0].tape && shown[0].replay);
  const after = shown.filter((f) => f.contactReplay);
  assert.ok(after.length > 0 && after.every((f) => f.fallers instanceof Set && f.deadFor > 0 && f.state !== s && f.state.byId === s.byId));
  assert.ok(shown.every((f) => f.art === null && f.vision === null));
  assert.equal(snapshot(s), before);
  assert.equal(B.last().state, s);
  assert.equal(B.last().cut, true, "back to live play with a cut");

  // Again, held under a menu, then skipped.
  B.back.replay(s);
  B.frame();
  B.frame({}, 0.1);
  const share = B.page.shown.share;
  B.page.isCovered = B.page.isPaused = true;
  assert.equal(B.frame({ clean: true }).view.clean, true);
  assert.equal(B.page.shown.share, share);
  assert.equal(B.last().cut, false);
  B.page.isCovered = B.page.isPaused = false;
  assert.equal(B.back.skip(), true);
  assert.equal(B.page.shown, null);
  assert.equal(B.world.falls, 1, "the fall is read once");
  // The teach tape takes over.
  B.back.replay(s);
  B.frame();
  B.page.tape = true;
  B.frame({ replay: true }, DT, { replay: true });
  assert.equal(B.back.replaying, false);
  assert.equal(B.back.stats().shot, "tape");
});

test("players stand on the tape's frame only while drawing, also when drawing fails", () => {
  const P = play("pass").finish(), s = P.state;
  const before = snapshot(s);
  const k = [...s.offense].indexOf(s.qb) * 7, f = P.frames[10];
  assert.throws(() => M.rp.onFrame(s, f, () => { assert.equal(s.qb.x, f[k]); assert.equal(s.qb.down, f[k + 5]); throw new Error("x"); }), /x/);
  assert.equal(snapshot(s), before);
});

test("replays build in slices to the same shots, and only notable plays are offered", () => {
  for (const id of ["pass", "pick"]) {
    const P = play(id).finish();
    const a = M.replay.createReplay(P.state, P.frames, { aspect: 1.6 });
    const job = M.replay.replayJob(P.state, P.frames, { aspect: 1.6, scale: 1 });
    let r, slices = 0;
    while (!(r = job.next()).done) slices++;
    assert.ok(slices > 3);
    assert.deepEqual(r.value.shots.map((x) => [x.kind, x.start, x.dur, x.score]), a.shots.map((x) => [x.kind, x.start, x.dur, x.score]));
    assert.equal(M.rp.notable(P.state), a.notable);
    const big = M.replay.createReplay(P.state, P.frames, { aspect: 0.6, scale: 1.75, style: "fixed" });
    const pose = big.sample(big.duration / 2).pose;
    assert.ok([pose.x, pose.y, pose.z, pose.fov].every(Number.isFinite));
  }
  assert.equal(M.rp.notable({ phase: "dead", result: { kind: "complete", yards: 6 } }), false);
  assert.equal(M.rp.notable({ phase: "dead", result: { kind: "delay", yards: 20 } }), false);
  assert.equal(M.replay.createReplay({}, []), null);
});

test("a replay that cannot be built is withdrawn; one without a fall is built ahead", () => quietly(() => {
  const P = play("pass").finish(), s = P.state;
  const world = { staging: () => ({}), fall: () => { throw new Error("unread"); } };
  const bad = M.rp.createReplays(world, { job: () => { throw new Error("no"); } });
  const w = { now: 0, aspect: 1.6, scale: 1, whole: false };
  bad.watch(s, P.frames, w);
  bad.watch(s, P.frames, { ...w, now: 2 });
  assert.equal(bad.offered(s, P.frames), false);
  const good = M.rp.createReplays(world, { budget: 1e9, job: (a, b, o) => M.replay.replayJob(a, b, { ...o, style: "fixed" }) });
  good.watch(s, P.frames, w);
  good.watch(s, P.frames, { ...w, now: 2 });
  good.watch(s, P.frames, { ...w, now: 2.1 });
  assert.ok(good.built);
}));

// ---------------------------------------------------------------- pace

test("players keep their size through a play; quality steps down between snaps", async () => {
  assert.equal(M.back.figureScale(16 / 9, 1280), 1);
  assert.ok(M.back.figureScale(0.6, 500) > 1);
  assert.equal(M.back.figureScale(1030 / 900, 1030), 1.3);
  assert.deepEqual([null, "", "4", "3", "0", "x"].map((q) => M.pace.pinnedLevel(q, 2)), [-1, -1, 0, 1, 2, -1]);
  const P = play("pass");
  const B = await mounted(P);
  B.frame();
  while (P.state.phase === "presnap") B.step();
  B.back.resize(700, 900, 1);
  B.step();
  assert.equal(B.last().scale, 1);
  const next = play("pass").state;
  B.back.ease(B.cam, B.back.goal("broadcast", next, shot()), DT, true);
  assert.equal(B.back.stats().figures, 1.75);

  const judge = (ms, screen = 0, pace = M.pace.createPace()) => {
    for (let i = 0; i < 300; i++) pace.frame(ms);
    return [pace, pace.settle(screen)][1];
  };
  const pace = M.pace.createPace();
  assert.equal(judge(16.7, 16.7, pace), "");
  assert.equal(judge(33.3, 33.3, pace), "", "a 30 Hz screen is no fault of the picture");
  assert.equal(judge(8.3, 8.3, pace), "");
  assert.equal(judge(25, 16.7, pace), "");
  assert.equal(judge(25, 16.7, pace), "lower");
  assert.equal(judge(50, 16.7, pace), "lower");
  assert.equal(pace.level, 2);
  assert.equal(judge(50, 16.7, pace), "spent");
  assert.equal(judge(50, 16.7, pace), "");
  assert.equal(judge(90, 16.7, M.pace.createPace({ pinned: 1 })), "");
});

test("during a replay Space keeps to a top-bar button only after keyboard navigation", () => {
  assert.match(src("qb/js/main.js"), /if \(\(film \|\| lookHolds\(\)\) && !\[[^\]]*"Tab"[^\]]*\][^\n]*\n\s*if \(keyNav && \(code === "Enter" \|\| code === "Space"\)/);
});
