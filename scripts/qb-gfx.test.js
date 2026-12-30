// The new renderer under qb/gfx/: who gets it, what is fetched for it,
// how a game falls back from it, and First Person's side of it.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const qb = path.join(root, "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? (d.name === "vendor" ? [] : walk(path.join(dir, d.name))) : [path.join(dir, d.name)]));

const [policy, gateMod, follow, looks, next, picture, perf, view, teams, clearance, layout] = await Promise.all(
  ["js/gameday/policy.js", "js/gameday/gfx-gate.js", "gfx/render/follow.js", "gfx/render/looks/index.js", "fp/js/picture-next.js", "fp/js/picture.js", "fp/js/perf.js", "fp/js/view.js", "js/render/teams.js", "gfx/camera/clearance.js", "gfx/sideline/layout.js"].map(load),
);
const { chooseRenderer, GFX_LOOKS, GFX_DEFAULT, gfxLook, RETRY_MS } = policy;
const { createGate, createSwitchingWorld, gfxFlag, gfxFellAt, GFX_CREDITS } = gateMod;

const theme = teams.resolveTheme({ team: "PIT", opponent: "TEN", kickoff: "dusk", weather: "clear" });
const other = teams.resolveTheme({ team: "KC", opponent: "BUF", kickoff: "day", weather: "clear" });
const noLook = { ...theme, weather: "hailstorm" };
const GOOD = { side: 900, memory: 8, webgl: true, hardware3d: true, halfFloat: true };
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const tick = () => new Promise((r) => setImmediate(r));
const quiet = (t) => t.mock.method(console, "warn", () => {});
// Every way a rule keeps today's renderer from being replaced.
const REFUSED = [
  ["no-look", { theme: noLook }],
  ["no-webgl", { webgl: false }],
  ["quality-low", { quality: "low" }],
  ["software", { hardware3d: false }],
  ["small-screen", { side: 599 }],
  ["low-memory", { memory: 4 }],
  ["no-half-float", { halfFloat: false }],
];

test("GFX_DEFAULT, ?gfx=new and ?gfx=force decide who can get the new renderer", () => {
  for (const flag of [null, undefined]) assert.equal(chooseRenderer({ flag, theme, ...GOOD }).reason, GFX_DEFAULT ? "default" : "no-flag");
  for (const flag of ["", "1", "on", "NEW", "true"]) assert.equal(chooseRenderer({ flag, theme, ...GOOD }).reason, "no-flag");
  assert.equal(chooseRenderer({ flag: "old", theme, ...GOOD }).renderer, "current");
  assert.deepEqual(chooseRenderer({ flag: "new", theme, ...GOOD }), { renderer: "new", look: gfxLook(theme), reason: "flag" });
  assert.equal(chooseRenderer({ flag: "new", theme, ...GOOD, memory: undefined }).renderer, "new", "browsers that do not tell their memory");
  for (const [reason, o] of REFUSED) {
    assert.deepEqual(chooseRenderer({ flag: "new", theme, ...GOOD, ...o }), { renderer: "current", look: null, reason });
    const forced = chooseRenderer({ flag: "force", theme, ...GOOD, ...o }).renderer;
    assert.equal(forced, reason === "no-look" || reason === "no-webgl" ? "current" : "new", reason);
  }
  const now = 1e12;
  assert.equal(chooseRenderer({ flag: "new", theme, ...GOOD, fellAt: now - RETRY_MS + 1, now }).reason, "too-slow-before");
  assert.equal(chooseRenderer({ flag: "new", theme, ...GOOD, fellAt: now - RETRY_MS, now }).renderer, "new");
  assert.equal(gfxFlag("?debug&gfx=new"), "new");
  assert.equal(gfxFlag(""), null);
});

test("each time and weather sent to the new renderer has a look there", async () => {
  for (const [key, name] of Object.entries(GFX_LOOKS)) {
    const [time, weather] = key.split("/");
    assert.match(key, /^(day|dusk|night)\/[a-z]+$/);
    assert.ok(Object.hasOwn(looks.LOOKS, name), `${key} names look ${name}`);
    assert.equal(looks.lookName(undefined, { time, weather }), name);
  }
  for (const name of new Set(Object.values(GFX_LOOKS))) {
    // Looks fetched on demand may need a browser.
    if (typeof looks.LOOKS[name] === "function") continue;
    const l = await looks.resolveLook(name);
    assert.equal(l.id, name);
    for (const k of ["yaw", "elev", "exposure"]) assert.ok(Number.isFinite(l[k]), `${name}.${k}`);
  }
  assert.equal(gfxLook(noLook), null);
  await assert.rejects(looks.resolveLook("nothing"));
});

test("no game code imports the new renderer except through the gate", () => {
  const dirs = ["js", "fp"].map((d) => path.join(qb, d)).concat([path.join(root, "playbook"), path.join(root, "hc")].filter(fs.existsSync));
  const dynamic = [];
  for (const f of dirs.flatMap(walk)) {
    const rel = path.relative(root, f);
    if (f.endsWith(".html")) assert.doesNotMatch(fs.readFileSync(f, "utf8"), /gfx\//, rel);
    if (!f.endsWith(".js")) continue;
    const src = fs.readFileSync(f, "utf8").replace(/^\s*\/\/.*$/gm, "");
    const under = (spec) => spec.startsWith(".") && /^gfx\/(?!football\/)/.test(path.relative(qb, path.resolve(path.dirname(f), spec)));
    for (const m of src.matchAll(/(?:^|[;\n])\s*(?:import|export)\s*(?:[^"'`;]*?\sfrom\s*)?["']([^"']+)["']/g)) assert.ok(!under(m[1]), `${rel} imports ${m[1]}`);
    for (const m of src.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)) if (under(m[1])) dynamic.push(rel);
    assert.doesNotMatch(src, /new URL\(\s*["'`][^"'`]*gfx\/(render|anim|turf|sideline|overlay)/, rel);
  }
  assert.ok(dynamic.includes("qb/js/gameday/gfx-gate.js"));
  assert.ok(!dynamic.some((f) => f.startsWith("qb/fp/")));
});

test("qb/gfx holds no demo pages or tools", () => {
  for (const f of walk(path.join(qb, "gfx"))) {
    const rel = path.relative(qb, f);
    assert.doesNotMatch(rel, /\.html$|(^|\/)(demo|tools|preview|plays)\.js$|\.test\.js$/, rel);
  }
});

test("where the new renderer is not asked for, First Person makes no gate and shows today's credits", () => {
  for (const q of [...(GFX_DEFAULT ? [] : ["", "?debug"]), "?gfx=old", "?gfx=1"]) {
    const g = next.nextGate(q, { probe: () => assert.fail("probed") });
    assert.equal(g, null);
    assert.equal(next.creditsWith(g, picture.CREDITS), picture.CREDITS);
  }
  for (const q of ["?gfx=new", ...(GFX_DEFAULT ? ["", "?debug"] : [])]) {
    const g = next.nextGate(q);
    assert.deepEqual(next.creditsWith(g, picture.CREDITS), [...picture.CREDITS, ...GFX_CREDITS], q);
  }
});

function fakeWorld(kind, o = {}) {
  const w = {
    kind, calls: [], rungs: [], frames: [], lost: null, gone: false, isReady: false, error: "",
    prepare(t) { w.calls.push(t); if (o.prepare) return o.prepare(w, t); w.isReady = true; return Promise.resolve(); },
    camera: () => ({ aspect: 1, position: { set() {} }, up: { set() {} }, lookAt() {}, rotateZ() {}, updateProjectionMatrix() {} }),
    resize(...a) { w.size = a; },
    setQuality(i) { w.rungs.push(i); },
    draw(f) { if (o.draw) o.draw(f); w.frames.push(f); return { players: new Map(), ball: null }; },
    screen: () => kind, ground: () => kind, gpu: () => kind, retryPlayers() {},
    onLost(fn) { w.lost = fn; },
    stats: () => ({ players: { ready: kind === "current" || w.isReady, error: w.error } }),
    dispose() { w.gone = true; },
  };
  return w;
}
// How a page asks for the new renderer: with no flag once it is the default.
const ASK = GFX_DEFAULT ? null : "new";
function rig({ flag = ASK, device = GOOD, quality = "auto", storage = memory(), timeoutMs = 1000, module, ...o } = {}) {
  const r = { loads: 0, probes: 0, swaps: [], canvases: 0, made: [], quality, later: [] };
  r.gate = createGate({ flag, storage, timeoutMs, probe: () => (r.probes++, device), load: () => { r.loads++; return module ? module() : { createWorld: (el, opts) => { r.opts = opts; const w = fakeWorld("new", o); w.el = el; r.made.push(w); return w; } }; } });
  const mount = (el) => { const w = fakeWorld("current"); w.el = el; r.made.push(w); return w; };
  r.world = createSwitchingWorld({ n: 0 }, { gate: r.gate, mount, first: null, camera: () => ({}), swap: () => ({ n: ++r.canvases }), quality: () => r.quality, onSwap: (k, c) => r.swaps.push(`${k}:${c.reason}`), later: (fn) => r.later.push(fn) });
  return r;
}

test("the new renderer is not loaded when a rule keeps today's", async () => {
  for (const [reason, o] of REFUSED) {
    const r = rig({ device: { ...GOOD, ...o }, quality: o.quality });
    const c = await r.world.change(o.theme || theme);
    assert.equal(c.reason, reason);
    assert.equal(r.loads, 0, reason);
    assert.equal(r.world.renderer, "current");
    if (reason === "no-look" || reason === "quality-low") assert.equal(r.probes, 0, `${reason} needs no probe`);
  }
  for (const flag of GFX_DEFAULT ? ["old"] : [null, "old"]) {
    const r = rig({ flag });
    assert.equal((await r.world.change(theme)).renderer, "current");
    assert.deepEqual([r.loads, r.probes], [0, 0]);
  }
});

test("one world serves every game and keeps each renderer's level", async () => {
  const r = rig();
  r.world.resize(800, 600, 2);
  r.world.setQuality(3);
  r.world.setLevel(1);
  assert.equal(r.world.draw({}, {}).players.size, 0, "nothing before a game");
  const p = r.world.change(theme);
  assert.ok(r.world.building && !r.world.stats().players.ready);
  await p;
  assert.ok(!r.world.building);
  assert.equal(r.opts.strict, true);
  const w = r.world.world;
  assert.deepEqual([w.size, w.rungs, r.canvases], [[800, 600, 2], [1], 0]);
  r.world.draw({}, {}); r.world.draw({}, {});
  assert.deepEqual(w.frames.map((f) => !!f.cut), [true, false]);
  await r.world.change(other);
  assert.equal(r.made.length, 1);
  assert.deepEqual(w.calls, [theme, other]);
  await r.world.change(noLook);
  assert.ok(w.gone);
  assert.deepEqual([r.world.world.kind, r.world.world.rungs, r.canvases], ["current", [3], 1]);
  await r.world.change(theme);
  assert.deepEqual([r.loads, r.canvases, r.world.world.rungs], [1, 2, [1]]);
  r.world.dispose();
  assert.ok(r.made.every((m) => m.gone));
  const f = rig({ flag: "force" });
  await f.world.change(theme);
  assert.equal(f.opts.strict, false);
});

test("a failed or late load falls back to today's renderer for the visit", async (t) => {
  quiet(t);
  const never = () => new Promise(() => {});
  for (const o of [
    { module: () => { throw new Error("no module"); } },
    { module: () => Promise.reject(new Error("404")) },
    { module: () => ({ createWorld() { throw new Error("no context"); } }) },
    { prepare: () => Promise.reject(new Error("asset")) },
    { module: never, timeoutMs: 20 },
    { prepare: never, timeoutMs: 20 },
  ]) {
    const r = rig(o);
    const c = await r.world.change(theme);
    assert.deepEqual(c, { renderer: "current", look: null, reason: "load-failed" });
    assert.equal(r.world.world.kind, "current");
    assert.ok(r.made.every((m) => m.kind === "current" || m.gone));
    assert.equal((await r.world.change(other)).reason, "failed");
    assert.equal(r.loads, 1);
  }
  // A module that arrives after its time is up mounts nothing.
  let arrive;
  const r = rig({ module: () => new Promise((ok) => (arrive = ok)), timeoutMs: 20 });
  await r.world.change(theme);
  arrive({ createWorld: () => assert.fail("mounted late") });
  await tick();
  assert.equal(r.world.world.kind, "current");
});

test("a patient gate waits on while a load makes progress", async (t) => {
  quiet(t);
  assert.equal(createGate({ flag: "force" }).timeoutMs, gateMod.GFX_FORCED_TIMEOUT_MS);
  assert.ok(gateMod.GFX_PATIENT_MS > gateMod.GFX_TIMEOUT_MS * 2 && gateMod.GFX_IDLE_MS < gateMod.GFX_TIMEOUT_MS);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pass = async (ms) => { for (let i = 0; i < ms; i += 1000) { t.mock.timers.tick(1000); await tick(); } };
  const watch = (p) => { const r = { why: null }; p.catch((e) => (r.why = e.message)); return r; };
  const never = () => new Promise(() => {});
  let n = 0, moving = true;
  const progress = () => (moving ? ++n : n);
  const { GFX_TIMEOUT_MS: T, GFX_PATIENT_MS: MOST, GFX_IDLE_MS: IDLE } = gateMod;

  let w = watch(gateMod.withPatience(never(), T, { progress }));
  await pass(MOST - 1000);
  assert.equal(w.why, null, "a slow download goes on");
  await pass(1000);
  assert.match(w.why, new RegExp(`over ${MOST} ms`));
  w = watch(gateMod.withPatience(never(), T, { progress }));
  await pass(T + 10000);
  moving = false;
  await pass(IDLE - 1000);
  assert.equal(w.why, null);
  await pass(1000);
  assert.match(w.why, /over 75000 ms/, "until it stalls");
  w = watch(gateMod.withPatience(never(), T, { progress }));
  await pass(T);
  assert.match(w.why, new RegExp(`over ${T} ms`), "one that never moved gets no longer");

  moving = true;
  for (const [opt, limit] of [[{ patient: true }, MOST], [{}, T], [{ patient: true, flag: "force" }, gateMod.GFX_FORCED_TIMEOUT_MS]]) {
    const g = createGate({ flag: "new", storage: memory(), device: GOOD, load: () => ({ loadProgress: progress }), ...opt });
    const r = watch(g.wait(g.load().then(never)));
    await tick();
    await pass(limit - 1000);
    assert.equal(r.why, null);
    t.mock.timers.tick(1000); await tick();
    assert.match(String(r.why), new RegExp(`over ${limit} ms`));
  }
  t.mock.timers.reset();

  const { readBody, loadProgress } = await load("gfx/render/progress.js");
  const before = loadProgress();
  assert.deepEqual([...new Uint8Array(await readBody(new Response(new Uint8Array([1, 2, 3]))))], [1, 2, 3]);
  assert.ok(loadProgress() > before + 1);
  assert.equal((await load("gfx/render/world.js")).loadProgress, loadProgress);
});

test("a failed texture is reported by name", async (t) => {
  quiet(t);
  const g = createGate({ flag: "new", storage: memory() });
  g.fail({ type: "error", target: { src: "https://example.test/b/crowd/atlas.webp?x=1" } });
  assert.equal(g.failed, "could not load atlas.webp");
  g.fail(new Event("error"));
  assert.equal(g.failed, "error event");
  g.fail(new Error("nope"));
  assert.equal(g.failed, "nope");
  g.fail("");
  assert.equal(g.failed, "failed");
});

test("a lost context or a failed draw falls back on a fresh canvas", async (t) => {
  quiet(t);
  const r = rig();
  let told = 0;
  r.world.onLost(() => told++);
  await r.world.change(theme);
  const w = r.world.world;
  w.lost();
  assert.deepEqual(r.swaps, [GFX_DEFAULT ? "new:default" : "new:flag", "current:context-lost"]);
  assert.ok(w.gone && told === 0 && r.world.world.el !== w.el);
  r.world.world.lost();
  assert.equal(told, 1, "losing today's is the game's to handle");

  const d = rig({ draw: () => { throw new Error("bad"); } });
  await d.world.change(theme);
  d.world.draw({}, {});
  d.world.draw({}, {});
  assert.equal(d.later.length, 1, "never inside its own draw");
  d.later[0]();
  assert.equal(d.world.choice.reason, "draw-failed");
  assert.equal(d.world.world.kind, "current");

  const e = rig();
  await e.world.change(theme);
  e.world.world.error = "late";
  e.world.draw({}, {});
  await e.world.change(other);
  e.later[0]();
  assert.equal(e.world.world.kind, "current");
});

// Just enough of a WebGL2 context for three.js to compile and draw with.
function stubCanvas() {
  const gl = { links: true, lost: false };
  const canvas = { width: 64, height: 64, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => context };
  const params = { VERSION: "WebGL 2.0", SHADING_LANGUAGE_VERSION: "WebGL GLSL ES 3.00", SCISSOR_BOX: [0, 0, 64, 64], VIEWPORT: [0, 0, 64, 64] };
  const context = new Proxy({
    canvas,
    getParameter: (p) => params[p] ?? 4096,
    getExtension: () => null,
    getSupportedExtensions: () => [],
    getContextAttributes: () => ({ alpha: false }),
    getShaderPrecisionFormat: () => ({ precision: 23 }),
    getProgramParameter: (_, k) => (k === "LINK_STATUS" ? (gl.lost ? null : gl.links) : 0),
    getProgramInfoLog: () => "",
    getShaderInfoLog: () => (gl.links ? "" : "ERROR: 0:12: 'pshade' : no matching overloaded function found\n"),
    getError: () => 0,
    isContextLost: () => gl.lost,
  }, { get: (o, k) => (k in o ? o[k] : /^[A-Z_0-9]+$/.test(k) ? k : () => ({})) });
  return { gl, canvas, context };
}

test("a shader that fails to compile fails the build or draw, and the game falls back", async (t) => {
  quiet(t);
  const { THREE } = await load("js/gameday/world.js");
  const SHADER = /shader failed to compile \(turf, ShaderMaterial\): ERROR: 0:12: 'pshade'/;
  const scene = () => {
    const stub = stubCanvas(), renderer = new THREE.WebGLRenderer({ canvas: stub.canvas, context: stub.context });
    const shaders = follow.watchShaders(renderer);
    const root = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
    const add = (name, n = 0) => root.add(new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.ShaderMaterial({ name, fragmentShader: `void main() { gl_FragColor = vec4(${n}.0); }` })));
    add("turf");
    return { ...stub, renderer, shaders, add, compile: () => renderer.compile(root, camera), draw: () => { renderer.render(root, camera); shaders.check(); } };
  };

  const good = scene();
  good.compile();
  good.shaders.settle();
  good.draw();
  // A lost context has its own way back.
  good.gl.lost = true;
  const some = good.renderer.info.programs[0];
  good.renderer.debug.onShaderError(good.context, some.program, some.vertexShader, some.fragmentShader);
  good.shaders.check();
  good.renderer.dispose();

  // While building, before anything has been drawn with it.
  const early = scene();
  early.gl.links = false;
  const h = follow.createHolder({ free: () => {}, build: async () => { early.compile(); early.shaders.settle(); return {}; } });
  const a = rig({ prepare: (w) => h.need("a").then((x) => ((w.isReady = true), x)) });
  assert.equal((await a.world.change(theme)).reason, "load-failed");
  assert.equal(a.world.world.kind, "current");
  assert.match(a.gate.failed, SHADER);
  assert.match(h.state.error, SHADER);
  early.renderer.dispose();

  // In the middle of a game.
  const late = scene();
  late.draw();
  const d = rig({ draw: late.draw });
  await d.world.change(theme);
  d.world.draw({}, {});
  assert.equal(d.gate.failed, null);
  late.gl.links = false;
  late.add("turf", 1);
  d.world.draw({}, {});
  assert.match(String(d.gate.failed), SHADER);
  d.later[0]();
  assert.deepEqual([d.world.choice.reason, d.world.world.kind], ["draw-failed", "current"]);
  assert.throws(late.draw, SHADER, "three.js reports it once, and it stays failed");
  late.renderer.dispose();

  // The world itself listens, and checks in both places.
  const world = await load("gfx/render/world.js");
  const w = world.createWorld(stubCanvas().canvas);
  assert.equal(w.renderer.debug.checkShaderErrors, true);
  assert.equal(typeof w.renderer.debug.onShaderError, "function");
  await w.dispose();
  const src = fs.readFileSync(path.join(qb, "gfx/render/world.js"), "utf8");
  assert.match(src, /shaders\.settle\(\);\s*return b;/);
  assert.match(src, /last = pipe\.render\([^;]*;[^\n]*\n\s*shaders\.check\(\);/);
});

test("a device that could not keep up waits out RETRY_MS", async () => {
  const storage = memory();
  const r = rig({ storage });
  await r.world.change(theme);
  r.world.tooSlow();
  assert.equal(r.world.renderer, "new", "the game in hand goes on");
  assert.equal((await r.world.change(other)).reason, "too-slow-before");
  assert.ok(gfxFellAt(storage) > 0);
  assert.equal((await rig({ storage }).world.change(theme)).reason, "too-slow-before");
  const s2 = memory();
  rig({ storage: s2, flag: "force" }).world.tooSlow();
  assert.equal(gfxFellAt(s2), 0);
});

test("the world follows each snap and knows when the chain crew moves", () => {
  const crew = (s) => `${layout.crewDown(s)}:${layout.crewSpots(s).map((p) => p[1]).join(",")}`;
  const a = { los: 30, togo: 10, down: 1, ballX: 26, offense: [{}] };
  const f = follow.createFollower(a, crew);
  assert.equal(f(a), null);
  assert.equal(f({ ...a, los: 30 }), null);
  assert.equal(f({ ...a, ballX: 24 }).crew, false);
  const c = f({ los: 42, togo: 10, down: 1, ballX: 24, offense: [{}] });
  assert.ok(c.moved && c.crew && c.fresh && c.spot.los === 42);
  const b = { ...c.spot, board: { main: "21 - 24" } };
  assert.ok(f(b).board);
  assert.equal(f(b), null);
  assert.notEqual(follow.buildKey(theme, "afternoon"), follow.buildKey({ ...theme, road: true }, "afternoon"));
  assert.notEqual(follow.buildKey(theme, "afternoon"), follow.buildKey(theme, "midday"));
  assert.equal(follow.crowdCheer({ cheer: 1, cheers: false }), follow.RESTING_CHEER);
  assert.equal(follow.crowdCheer({ cheer: 1 }), 1);
  assert.ok(follow.crowdCheer({ won: "O" }) > follow.crowdCheer({ won: "O", road: true }));
  assert.ok(follow.crowdCheer({ won: "D", road: true }) > follow.RESTING_CHEER);
});

test("one build at a time, and each is freed once", async () => {
  const freed = [], started = [];
  let fail = false, open;
  const h = follow.createHolder({
    now: () => 0,
    free: (x) => freed.push(x),
    build: async (key, _, alive) => { started.push(key); if (open) await open; if (fail) throw new Error("nope"); return alive() ? key : null; },
  });
  const a = h.need("a");
  assert.equal(h.need("a"), a);
  await a;
  assert.ok(h.state.ready);
  let go;
  open = new Promise((r) => (go = r));
  const b = h.need("b");
  await tick();
  assert.ok(!h.state.ready);
  const c = h.need("c");
  open = null; go();
  assert.equal(await b, null);
  assert.equal(await c, "c");
  assert.deepEqual([started, freed], [["a", "b", "c"], ["a"]]);
  fail = true;
  await assert.rejects(h.need("d"));
  assert.deepEqual([h.state.ready, h.state.error], [false, "nope"]);
  fail = false;
  assert.equal(await h.retry(), "d");
  await h.close();
  assert.deepEqual(freed, ["a", "c", "d"]);

  let n = 0;
  const s = follow.createStore({ x: () => { if (++n === 1) throw new Error("flaky"); return n; } });
  await assert.rejects(s.all());
  assert.deepEqual(await s.all(), [2]);
  assert.deepEqual(await s.all(), [2]);
});

test("disposal frees shared things once and keeps what is loaded for good", async () => {
  const { THREE } = await load("js/gameday/world.js");
  const gone = [];
  const name = (x, n) => (x.addEventListener("dispose", () => gone.push(n)), x);
  const keep = name(new THREE.Texture(), "keep"), own = name(new THREE.Texture(), "own");
  const g = name(new THREE.BufferGeometry(), "g"), m = name(new THREE.MeshStandardMaterial({ map: keep, normalMap: own }), "m");
  const scene = new THREE.Scene(), rootG = new THREE.Group();
  scene.add(rootG); rootG.add(new THREE.Mesh(g, m), new THREE.Mesh(g, m));
  follow.disposeTree(rootG, follow.texturesIn({ list: [{ map: keep }] }));
  assert.deepEqual(gone.sort(), ["g", "m", "own"]);
  assert.equal(scene.children.length, 0);
});

const snapAt = (p, ms, secs = 4) => {
  for (let t = 0; t < secs * 1000; t += ms) assert.equal(p.tick(ms, true), false, "no change during a play");
  return p.tick(16.7, false);
};
test("First Person's levels for the new renderer change between snaps", async () => {
  const world = await load("gfx/render/world.js");
  assert.equal(next.NEXT_LEVELS, world.LEVELS.length);
  assert.deepEqual(["high", "medium", "low", "auto"].map((q) => next.nextLevel(q)), [0, 1, 2, null]);
  assert.equal(next.nextLevel("auto", 7), 2);

  const ok = next.createNextPacer({ onTooSlow: assert.fail });
  for (let i = 0; i < 6; i++) assert.equal(snapAt(ok, 16.7), false);
  assert.equal(snapAt(ok, 25), false, "one slow snap is forgiven");
  // A lone stall does not count.
  for (let i = 0; i < 200; i++) ok.tick(i === 100 ? 900 : 16.7, true);
  assert.equal(ok.tick(16, false), false);

  const p = next.createNextPacer({ onTooSlow: assert.fail });
  snapAt(p, 24);
  assert.ok(snapAt(p, 24) && p.level === 1);
  for (let i = 0; i < 5; i++) assert.equal(snapAt(p, 16.7), false);
  assert.ok(snapAt(p, 16.7) && p.level === 0, "climbs back after calm snaps");

  let slow = 0;
  const bad = next.createNextPacer({ onTooSlow: () => slow++ });
  for (const ms of [30, 30, 25, 25, 22]) snapAt(bad, ms);
  assert.equal(bad.level, 2);
  assert.equal(slow, 0);
  for (let i = 0; i < 4; i++) snapAt(bad, 22);
  assert.equal(slow, 1);

  const capped = next.createNextPacer({ onTooSlow: assert.fail });
  for (let i = 0; i < 12; i++) snapAt(capped, 33.3);
  assert.deepEqual([capped.level, Math.round(capped.cap)], [0, 33], "a 30 Hz display is accepted");

  const off = next.createNextPacer({ enabled: false });
  assert.equal(snapAt(off, 100), false);
});

test("below 28 fps the new renderer is given up on after three snaps", async () => {
  const pace = await load("js/gameday/gfx-pace.js");
  assert.equal(pace.createNextPacer, next.createNextPacer, "First Person uses the shared chooser");
  const verdict = (msAt, o = {}) => {
    let at = 0;
    const p = pace.createNextPacer({ ...o, onTooSlow: () => (at = i + 1) });
    let i = 0;
    for (; i < 10 && !at; i++) snapAt(p, msAt(p.level, i));
    assert.equal(p.spent, at > 0);
    return at;
  };
  for (const ms of [37, 45, 80, 300]) assert.equal(verdict(() => ms), 3, `${ms} ms`);
  for (const by of [[60, 45, 38], [50, 45, 40]]) assert.equal(verdict((l) => by[l]), 3);
  assert.equal(verdict(() => 50, { start: 2 }), 3, "never on one or two snaps");
  assert.equal(verdict(() => 50, { lowest: 3, climb: false }), 3);
  assert.equal(verdict((l) => (l < 2 ? 40 : 17)), 0, "the lowest level may cure it");

  const p = pace.createNextPacer({ onTooSlow: assert.fail });
  assert.ok(snapAt(p, 45) && p.level === 2, "a crawl tries the lowest level at once");
  snapAt(p, 17); snapAt(p, 45);
  for (let i = 0; i < 8; i++) snapAt(p, 17);
  assert.equal(p.level, 1, "and climbs back later");

  // Lone hitches, early or late, do not make a 30 fps display look slower.
  for (const climb of [true, false]) {
    const c = pace.createNextPacer({ climb, onTooSlow: assert.fail });
    for (let s = 0; s < 12; s++) {
      for (let i = 0; i < 100; i++) c.tick(i === 12 || i === 60 ? 240 : i === 90 ? 900 : 33.3, true);
      c.tick(33.3, false);
    }
    assert.deepEqual([c.level, Math.round(c.cap)], [climb ? 0 : 2, 33]);
  }
  // Long frames that keep coming do count.
  let slow = 0;
  const rough = pace.createNextPacer({ onTooSlow: () => slow++ });
  for (let s = 0; s < 3; s++) {
    for (let i = 0; i < 100; i++) rough.tick(i % 5 ? 20 : 150, true);
    rough.tick(20, false);
  }
  assert.equal(slow, 1);
});

test("each renderer keeps its own level", () => {
  let on = false;
  const g = next.createSplitGovernor(perf.createGovernor({ levels: 8 }), next.createNextPacer(), () => on);
  g.level = 6;
  on = true;
  assert.equal(g.level, 0);
  g.enabled = false;
  assert.ok(!g.today.enabled && !g.next.enabled);
  on = false;
  assert.equal(g.level, 6);
});

test("the picture adapts for either renderer", async (t) => {
  quiet(t);
  const made = [];
  const gate = next.nextGate("?gfx=new", { device: GOOD, storage: memory(), load: () => ({ createWorld: () => { const w = Object.assign(fakeWorld("new"), { board: { at: [26.67, 161.35, 42.73], w: 38, h: 19 }, staging: { clear: clearance.createClearance([]) }, setSnap(s) { w.snap = s; } }); made.push(w); return w; } }) });
  const mount = () => { made.push(fakeWorld("current")); return made.at(-1); };
  const p = next.createNextPicture({}, { calmCrowd: true }, { gate, mount, quality: () => "auto", swap: () => ({}), onSwap() {} });
  for (const k of ["resize", "aim", "draw", "screen", "ground", "stats", "onLost", "retryPlayers", "dispose", "gpu", "software", "size"]) assert.ok(k in p, k);
  const going = p.prepare(theme);
  assert.ok(p.building && p.patience === 0, "the slow-loading sheet comes on time");
  await going;
  assert.ok(p.isNew && p.levels === 3 && p.patience === 0);
  assert.equal(p.wayOut({}), null);
  p.resize(1440, 900, 2, 1);
  assert.ok(2880 * 1800 * (p.size.ratio / 2) ** 2 <= 4.21e6);
  assert.equal(made[0].rungs.at(-1), 1);
  p.aim({ x: 26, y: 30, z: 1.8, yaw: Math.PI / 2, pitch: 0, fov: 60 });
  const state = { phase: "live", ball: { x: 26, y: 30 } };
  p.draw({ state, theme, eyes: "qb" });
  assert.ok(made[0].frames[0].focus[1] > 35);
  assert.deepEqual(next.focusFor({ state: { phase: "yac", ball: { x: 10, y: 60 } } }, { x: 0, y: 0, z: 30, yaw: 0, pitch: -1 }), [10, 60]);
  const cam = p.sideline(view.sidelineCamera(false, 40, {}, 10), { los: 40, togo: 10 });
  assert.ok(cam.x > -2.4 && made[0].snap.los === 40);

  t.mock.timers.enable({ apis: ["setTimeout"] });
  p.prepare({ ...other, key: "x" }, null, true);
  p.prepare(other, null, true);
  p.draw({ state, theme: other });
  assert.equal(made[0].frames.at(-1).theme, theme, "the stadium in hand until the list rests");
  t.mock.timers.tick(2000);
  t.mock.timers.reset();
  await p.world.settled();
  assert.deepEqual(made[0].calls, [theme, other]);

  made[0].lost();
  assert.ok(!p.isNew && p.levels === null);
  p.resize(800, 600, 1, 5);
  assert.equal(made[1].rungs.at(-1), picture.LEVELS[5].rung);
  p.draw({ state, theme });
  assert.ok(!("focus" in made[1].frames[0]));
  assert.equal(next.createNextPicture({}, {}, { gate: next.nextGate("?gfx=new", { device: { ...GOOD, webgl: false } }) }), null);
});

test("the slow-loading sheet offers today's renderer while the new one loads", async (t) => {
  quiet(t);
  const el = (text = "") => ({
    textContent: text, kids: [], on: [], style: {},
    addEventListener(_, fn) { this.on.push(fn); }, setAttribute() {}, append(k) { this.kids.push(k); this.textContent += k.text; },
    click() { this.on.forEach((f) => f()); },
    after(...k) { this.added = k; }, remove() { this.gone = true; },
  });
  const had = [globalThis.document, globalThis.Node];
  globalThis.Node = class {};
  globalThis.document = { createElement: () => el(), createTextNode: (text) => ({ text }) };
  t.after(() => { [globalThis.document, globalThis.Node] = had; });
  const sheet = () => {
    const s = { copy: el("old"), again: el("Try again"), waited: 0 };
    s.sheet = { querySelector: () => s.copy };
    s.again.on.push(() => s.waited++);
    return s;
  };
  const storage = memory();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const host = (flag) => {
    const made = [];
    const gate = next.nextGate(flag ? `?gfx=${flag}` : "", { device: GOOD, storage, load: () => ({ createWorld: () => { const w = fakeWorld("new", { prepare: () => new Promise(() => {}) }); made.push(w); return w; } }) });
    const p = next.createNextPicture({}, {}, { gate, mount: () => fakeWorld("current"), quality: () => "auto", swap: () => ({}), onSwap() {} });
    return { p, gate, made, going: p.prepare(theme) };
  };
  const { p, gate, made, going } = host(ASK);
  await tick();
  const s = sheet(), out = p.wayOut(s);
  assert.ok(s.again.gone && s.copy.textContent === next.WAY_OUT.say);
  assert.deepEqual(s.again.added.map((b) => [b.textContent, b.className]), [[next.WAY_OUT.leave, "tv-slow-primary"], [next.WAY_OUT.wait, undefined]]);
  s.again.added[1].click();
  assert.ok(p.building && p.isNew && s.waited === 1, "waiting on changes nothing");
  out.button.click();
  assert.deepEqual([p.isNew, p.building, p.choice.reason, s.waited, made[0].gone], [false, false, "skipped", 2, true]);
  assert.equal((await p.prepare(other)).reason, "failed");
  assert.equal(gfxFellAt(storage), 0, "the choice lasts this visit only");
  assert.ok(gate.failed && (await going).renderer === "current");

  const f = host("force");
  assert.equal(f.p.patience, gateMod.GFX_FORCED_TIMEOUT_MS);
  f.p.world.fall("skipped", "done");
});

test("the sideline view stands clear and holds the main screen", () => {
  const board = { at: [26.67, 161.35, 42.73], w: 38, h: 19 };
  const things = [];
  for (let y = 10; y < 90; y += 2.5) things.push({ x: -4.5, y, r: 0.5, h: 2 }, { x: 58, y, r: 0.5, h: 2 });
  for (const road of [false, true]) {
    for (let los = 5; los < 100; los += 5) {
      const crew = layout.crewSpots({ los, togo: 10, down: 1 }).map(([x, y]) => ({ x, y, r: 0.5, h: 2.5 }));
      const clear = clearance.createClearance([...things, ...crew]);
      const c = next.nextSideline(view.sidelineCamera(road, los, {}, 10), board, clear);
      for (const o of clear.things) assert.ok(Math.hypot(o.x - c.x, o.y - c.y) - o.r > 1, `clear at ${los}`);
      const d = Math.hypot(board.at[0] - c.x, board.at[1] - c.y), half = (c.fov * Math.PI) / 360;
      assert.ok(Math.atan2(board.at[2] + board.h / 2 - c.z, d) < c.pitch + half, `screen's top in view at ${los}`);
      assert.ok(c.pitch - half < 0, "some field in view");
    }
  }
});

test("a replay does not watch a catch from behind another player", async () => {
  const { createReplay, readTape, analyze } = await load("gfx/camera/replay.js");
  const { blocked } = await load("gfx/camera/geom.js");
  const { createPlay } = await load("../scripts/gfx-preview/plays.js");
  // A long pass hidden on the approach, and a short one clear only from
  // the side opposite the usual opening.
  for (const [date, book, pick] of [["2027-02-03", "johnson", "o_Z"], ["2027-02-09", "reid", "o_RB"]]) {
    const d = createPlay(JSON.parse(fs.readFileSync(path.join(root, `scripts/fixtures/first-snaps/${date}.json`))), { book, pick, pre: 0.5 }).finish();
    d.show(d.frames.length - 1);
    const tape = readTape(d.state, d.frames), A = analyze(tape);
    // One fall as two frame rates might record it.
    const fallOf = (still, nudge) => ({ ids: [A.subject, A.other], still, at: (id, t) => {
      const p = tape.P(id, tape.len), x = p.x + nudge * Math.min(1, t), z = Math.max(0.3, 1.6 - t);
      return { x, y: p.y, down: t > 0.4, pts: [[x, p.y + 0.7, z], [x, p.y, z * 0.6], [x, p.y - 0.8, 0.2]] };
    } });
    const picks = [fallOf(1.0, 0.2), fallOf(1.08, 0.23)].map((fall) => {
      const r = createReplay(d.state, d.frames, { aspect: 16 / 9, sun: (138 * Math.PI) / 180, fall });
      const sh = r.shots[1];
      assert.equal(sh.beat, "catch");
      assert.ok(!r.shots.some((x) => x.crossed), `${date}: stays on one side`);
      assert.equal(sh.start, r.shots[0].dur);
      let hidden = 0;
      for (let u = 0; u <= sh.keyU; u += 0.1) {
        const e = sh.poseAt(u), all = tape.everyone(Math.min(tape.len, sh.timeAt(u)[0])), p = all[tape.idx.get(sh.subject)];
        const a = Math.atan2(p.y - e.y, p.x - e.x) + Math.PI / 2;
        let n = 0;
        for (const s of [-0.2, 0, 0.2]) for (const z of [0.9, 1.4, 1.8]) if (blocked(e.x, e.y, e.z, p.x + Math.cos(a) * s, p.y + Math.sin(a) * s, z, all, p.id, 1, null, 0.2)) n++;
        if (n >= 5) hidden += 0.1;
      }
      assert.ok(hidden < 0.45, `${date}: catcher hidden ${hidden.toFixed(1)} s in ${sh.kind}`);
      return r.shots.map((x) => `${x.kind}${x.side}/${x.v}`).join(" ");
    });
    assert.equal(picks[0], picks[1]);
  }
});
