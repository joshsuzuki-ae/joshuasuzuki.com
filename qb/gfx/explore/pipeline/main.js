// Same snap, same cameras, different render pipelines.
//   p=gl      the prototype (three.js WebGLRenderer)
//   p=match   WebGPURenderer repeating the prototype's frame
//   p=best    WebGPURenderer with the stronger frame (other presets in world.js)
//   gl2       run p=match|best on WebGPURenderer's WebGL 2 backend
//   fx={...}  override single effects (JSON)
//   cam=game|eyes|classic, vision, manual, w=, h=
import "./offscreen.js";
import { createWorld as createGL } from "../../render/world.js";
import { createWorld as createGPU } from "./world.js";
import { createGLSync } from "./sync.js";
import { loadSnap, createDriver, SHOTS } from "./driver.js";

const q = new URLSearchParams(location.search);
const canvas = document.querySelector("[data-canvas]"), loading = document.querySelector("[data-loading]"), note = document.querySelector("[data-note]");
const kind = q.get("p") || "best", manual = q.has("manual");
const snap = await loadSnap();
const t0 = performance.now();
const common = { theme: snap.theme, snap: snap.sc };
const world = kind === "gl"
  ? createGL(canvas, { ...common, preserve: true })
  : createGPU(canvas, { ...common, preset: kind, fx: JSON.parse(q.get("fx") || "{}"), forceWebGL: q.has("gl2") });
if (kind === "gl") {
  const r = world.renderer, gl = r.getContext(), set = r.setRenderTarget.bind(r), wait = createGLSync(gl);
  let last = null;
  r.setRenderTarget = (t, ...a) => { set(t, ...a); if (t && !t.samples) last = gl.getParameter(gl.FRAMEBUFFER_BINDING); };
  world.sync = async () => wait(last);
} else if (window.offscreenImage) world.image = window.offscreenImage;
const job = q.has("job");
const post = (path, body) => fetch(`${q.get("job")}/${path}`, { method: "POST", body }).then((r) => r.json());
if (job) { addEventListener("error", (e) => post("fail", String(e.message))); addEventListener("unhandledrejection", (e) => post("fail", String((e.reason && e.reason.stack) || e.reason))); }
try { await world.ready; } catch (e) { loading.textContent = "Could not start: " + e.message; window.gfxError = String(e && e.stack || e); if (job) await post("fail", window.gfxError); throw e; }
const loadMs = performance.now() - t0;
loading.hidden = true;
const d = createDriver(world, canvas, snap, { supersample: +q.get("ss") || 1, width: +q.get("w") || 0, height: +q.get("h") || 0, ratio: q.has("w") ? +q.get("ss") || 1 : Math.min(devicePixelRatio || 1, 1.5), cam: q.get("cam") || "game", vision: q.has("vision") });
Object.assign(window, { gfx: d, gfxInfo: { kind, loadMs, gpu: world.gpu(), gl: kind === "gl" ? "webgl2" : world.stats().backend, shots: Object.keys(SHOTS) }, gfxReady: true });
if (job) {
  // Driven by the test harness server, so any browser can run the same list.
  for (let task; (task = await post("next", JSON.stringify(window.gfxInfo))); ) {
    let r = {};
    if (task.do === "shot") { r = await d.shot(task.shot, { settle: task.settle, type: task.type }); await post(`file/${task.out}`, r.img); delete r.img; }
    if (task.do === "clip") await d.clip(task.shot, task, (img, i) => post(`file/${task.out}-${String(i).padStart(3, "0")}.jpg`, img));
    if (task.do === "pan") await d.pan(task.shot, task, (img, i) => post(`file/${task.out}-${String(i).padStart(3, "0")}.png`, img));
    if (task.do === "bench") r = await d.bench(task.shot, task);
    if (task.do === "raf") {
      await d.bench(task.shot, { frames: 10, warmup: 10 });
      const ts = [];
      await new Promise((done) => { const go = (t) => { d.step(1000 / 60); ts.push(t); if (ts.length < (task.frames || 120)) requestAnimationFrame(go); else done(); }; requestAnimationFrame(go); });
      const iv = ts.slice(1).map((t, i) => t - ts[i]).sort((a, b) => a - b);
      r = { fps: (1000 * (ts.length - 1)) / (ts.at(-1) - ts[0]), median: iv[iv.length >> 1], p95: iv[Math.floor(iv.length * 0.95)] };
    }
    await post(`done/${task.id}`, JSON.stringify(r));
  }
  loading.hidden = false; loading.textContent = "Done";
} else if (!manual) {
  note.textContent = `${kind} · ${window.gfxInfo.gl}`;
  let at = performance.now();
  const loop = (t) => { d.step(Math.min(50, t - at)); at = t; if (d.deadFor() > 2) d.restart(); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
}
