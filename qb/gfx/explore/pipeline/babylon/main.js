// The pipeline comparison scene on Babylon.js.
//   mode=match|best   (p= works too)   engine=webgl|webgpu
//   cam=game|eyes|classic, vision, manual, w=, h=, ss=, stats, offscreen
//   fx={...}          override single best-mode effects (JSON)
//   crowd=N&lod=0|1   baked-animation crowd benchmark with N spectators
//   job=<url>         take tasks from the harness server
import "../offscreen.js";
import { loadSnap, createDriver, SHOTS } from "../driver.js";
import { createWorld } from "./world.js";
import { createCrowdBench } from "./crowd-bench.js";
import { jobClient } from "./jobs.js";

const q = new URLSearchParams(location.search);
const $ = (s) => document.querySelector(s);
const canvas = $("[data-canvas]"), loading = $("[data-loading]"), note = $("[data-note]");
const jobs = jobClient(q.get("job"));
const manual = q.has("manual") || !!jobs;
const mode = (q.get("mode") || q.get("p")) === "best" ? "best" : "match";
const engine = q.get("engine") === "webgpu" ? "webgpu" : "webgl";
const width = +q.get("w") || 0, height = +q.get("h") || 0, ss = +q.get("ss") || 1;
const ratio = q.has("w") ? ss : Math.min(devicePixelRatio || 1, 1.5);

let d, world, loadMs;
try {
  const opts = { mode, engine, preserve: manual, width: (width || innerWidth) * ratio, height: (height || innerHeight) * ratio, fx: JSON.parse(q.get("fx") || "{}") };
  if (q.has("crowd")) {
    const t0 = performance.now();
    d = await createCrowdBench(canvas, { ...opts, count: Math.max(0, +q.get("crowd") | 0), lod: q.get("lod") === "0" ? 0 : 1 });
    world = d.world;
    loadMs = performance.now() - t0;
  } else {
    const snap = await loadSnap();
    const t0 = performance.now();
    world = createWorld(canvas, { ...opts, theme: snap.theme, snap: snap.sc, standIn: q.get("players") === "standin" });
    world.resize(width || innerWidth, height || innerHeight, ratio);
    await world.ready;
    loadMs = performance.now() - t0;
    d = createDriver(world, canvas, snap, { supersample: ss, width, height, ratio, cam: q.get("cam") || "game", vision: q.has("vision") });
  }
} catch (e) {
  console.error(e);
  loading.textContent = `Could not start: ${(e && e.message) || e}`;
  window.gfxError = String((e && e.stack) || e);
  if (jobs) await jobs.fail(window.gfxError);
  throw e;
}
loading.hidden = true;
Object.assign(window, { gfx: d, gfxInfo: { kind: q.has("crowd") ? `babylon-crowd-${q.get("crowd")}` : `babylon-${mode}`, loadMs, gpu: world.gpu(), gl: world.stats().backend, shots: Object.keys(SHOTS) }, gfxReadyAt: performance.now(), gfxReady: true });

if (jobs) {
  await jobs.run(d, window.gfxInfo);
  loading.hidden = false; loading.textContent = "Done";
} else if (!manual) {
  const ui = $("[data-ui]");
  ui.hidden = $("[data-credits]").hidden = q.get("ui") === "0";
  $("[data-act=mode]").textContent = mode === "best" ? "Matched look" : "Best look";
  $("[data-act=engine]").textContent = engine === "webgpu" ? "WebGL" : "WebGPU";
  let paused = false, cam = q.get("cam") || "game";
  const mark = () => { for (const b of ui.querySelectorAll("[data-cam]")) b.setAttribute("aria-pressed", b.dataset.cam === cam); };
  mark();
  const go = (k, v) => { const n = new URLSearchParams(location.search); n.set(k, v); n.set("cam", cam); location.search = n.toString(); };
  ui.addEventListener("click", (e) => {
    const { cam: c, act } = e.target.dataset;
    if (c) { cam = c; d.cam(c); mark(); }
    if (act === "replay") d.restart();
    if (act === "pause") { paused = !paused; e.target.setAttribute("aria-pressed", paused); }
    if (act === "mode") go("mode", mode === "best" ? "match" : "best");
    if (act === "engine") go("engine", engine === "webgpu" ? "webgl" : "webgpu");
  });
  const label = `Babylon ${mode} · ${window.gfxInfo.gl}`;
  note.textContent = label;
  let at = performance.now(), avg = 16;
  const loop = (t) => {
    const ms = Math.max(0, t - at);
    at = t;
    avg += (ms - avg) * 0.05;
    d.step(paused ? 0 : Math.min(50, ms));
    if (d.deadFor() > 2) d.restart();
    if (q.has("stats")) { const st = world.stats(); note.textContent = `${label} · ${(1000 / avg).toFixed(0)} fps · ${st.calls} draws · ${Math.round(st.triangles / 1000)}k tris`; }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
