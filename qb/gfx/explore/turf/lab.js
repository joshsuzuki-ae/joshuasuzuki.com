// Bench for the turf alone, under the prototype's light and grading.
//   ?t=sward|worn|flat|proto  &view=game|eyes|close|low|replay|side|reverse  &tier=high
//   &bench   times every technique and tier on this GPU
import { THREE, CENTER_X } from "../../render/shared.js";
import { loadAssets } from "../../render/assets.js";
import { createLighting, LOOK } from "../../render/lighting.js";
import { createPipeline } from "../../render/pipeline.js";
import { createTurf as protoTurf } from "../../render/turf.js";
import { resolveTheme } from "../../../js/render/teams.js";
import { createTurf, loadTurfMaps } from "./turf.js";
import { makers, options } from "./swap.js";

const q = new URLSearchParams(location.search);
const canvas = document.querySelector("canvas"), note = document.querySelector("pre");
const W = +(q.get("w") || innerWidth), H = +(q.get("h") || innerHeight);
export const VIEWS = {
  game: [26.5, 43.6, 7.1, 26.5, 70, 0.8, 50],
  eyes: [29.8, 59, 1.9, 29.8, 69, 0.6, 60],
  down: [29.8, 59, 1.9, 29.8, 62.5, 0, 60],
  close: [23.2, 58.6, 1.0, 24.0, 60.4, 0, 45],
  low: [20, 58, 0.5, 21, 62, 0, 50],
  side: [-12, 50, 14, 26, 52, 0, 45],
  reverse: [26.5, 80, 7.1, 26.5, 53.6, 0.8, 50],
  zone: [22, 90, 4, 26, 104, 0, 50],
  num: [16, 54, 3, 11, 61, 0, 50],
  // Replay shots: behind and above a runner, and a long lens from field level.
  replay: [24.0, 53.0, 3.4, 26.5, 60.5, 0.6, 36],
  tele: [14.0, 52.0, 2.4, 27.0, 60.0, 1.0, 19],
  macro: [23.4, 59.3, 0.45, 23.6, 60.1, 0, 50],
};
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, stencil: false, powerPreference: "high-performance", preserveDrawingBuffer: true });
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.setPixelRatio(1); renderer.setSize(W, H, false);
const scene = new THREE.Scene();
const pipe = createPipeline(renderer, { exposure: LOOK.exposure });
pipe.resize(W, H, { samples: q.has("aa") ? +q.get("aa") : 4, ao: !q.has("noao"), bloom: true });
const aniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
const [assets, ] = await Promise.all([loadAssets(aniso)]);
const maps = loadTurfMaps(aniso);
await maps.ready;
const theme = resolveTheme({ playbook: "reid", seedKey: "x", weather: "clear" });
const light = createLighting(renderer, scene, assets, LOOK);
// Nothing stands in the way of the sun here.
light.sun.shadow.camera.updateProjectionMatrix();
light.bake(); light.U.uBakedM.value.makeTranslation(-5, -5, 0); light.vision(null);
light.follow(CENTER_X, 62);
{
  // Light bounced off grass, as in the stadium.
  const probe = createTurf({ light, assets, theme, aniso, bounds: { w: 84, h: 152 }, technique: "flat", maps });
  await probe.ready; probe.quality(0);
  scene.add(probe.mesh); light.capture([], [CENTER_X, 62]); scene.remove(probe.mesh);
}
 
const bounds = { w: (CENTER_X + 13) * 2 + 4, h: 152 };
const props = new THREE.Group(); scene.add(props);
const people = [[28.5, 61.5], [31, 63], [30.5, 66]].map(([x, y]) => ({ x, y, feet: [[x - 0.2, y, 0.08], [x + 0.2, y + 0.1, 0.08]] }));
const pm = light.std({ color: 0x8a2020, roughness: 0.6 });
for (const p of people) for (const f of p.feet) { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.07, 0.9).rotateX(Math.PI / 2), pm); m.position.set(f[0], f[1], 0.45); m.castShadow = true; props.add(m); }
props.visible = q.has("props");
const cam = new THREE.PerspectiveCamera(50, W / H, 0.06, 1200); cam.up.set(0, 0, 1);
const made = {};
async function get(name) {
  if (!made[name]) {
    const [t, tier] = name.split(":");
    const o = { light, assets, theme, aniso, bounds };
    const { make, ...x } = options(t);
    const turf = t === "proto" ? protoTurf(o) : make({ ...o, ...(makers[t] ? { tier } : { ...x, tier, maps: t === "scan" ? undefined : maps }) });
    if (tier) turf.quality({ high: 1, medium: 0.6, low: 0 }[tier]);
    await turf.ready;
    made[name] = turf;
  }
  return made[name];
}
let cur;
const gl = renderer.getContext(), one = new Uint8Array(4);
const sync = () => { renderer.setRenderTarget(null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one); };
function pose(v) { const a = typeof v === "string" ? VIEWS[v] : v; cam.position.set(a[0], a[1], a[2]); cam.lookAt(a[3], a[4], a[5]); cam.fov = a[6]; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true); }
async function show(name, view = "game", o = {}) {
  const turf = await get(name);
  if (cur !== turf) { if (cur) scene.remove(cur.mesh); scene.add(turf.mesh); cur = turf; }
  props.visible = o.props ?? q.has("props");
  pose(view);
  turf.lines({ los: 64, togo: 7 }, !!o.lines); turf.contact(props.visible ? people : [], 1);
  if (o.dbg && turf.uniforms) Object.entries(o.dbg).forEach(([k, v]) => { const u = turf.uniforms[k]; typeof v === "number" ? (u.value = v) : u.value.fromArray(v); });
  const t0 = performance.now();
  const st = pipe.render(scene, cam); sync();
  return { ...st, ms: performance.now() - t0 };
}
// Cost of the turf pass alone: batches of draws into the HDR target, less
// the same batches with a blank material. Uses the GPU timer where there is
// one and the wall clock always.
const blank = new THREE.MeshBasicMaterial({ color: 0x112211 });
const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
const tick = () => new Promise((r) => setTimeout(r, 5));
// Reading the canvas does not wait for draws into another target on every GPU.
const px16 = new Uint16Array(4);
const done = () => renderer.readRenderTargetPixels(pipe.target, 0, 0, 1, 1, px16);
async function time(n) {
  done();
  const tq = ext && gl.createQuery();
  if (tq) gl.beginQuery(ext.TIME_ELAPSED_EXT, tq);
  const t0 = performance.now();
  for (let i = 0; i < n; i++) { renderer.setRenderTarget(pipe.target); renderer.render(scene, cam); }
  if (tq) gl.endQuery(ext.TIME_ELAPSED_EXT);
  done();
  const wall = (performance.now() - t0) / n;
  let gpu = null;
  if (tq) {
    for (let i = 0; i < 200 && !gl.getQueryParameter(tq, gl.QUERY_RESULT_AVAILABLE); i++) await tick();
    if (gl.getQueryParameter(tq, gl.QUERY_RESULT_AVAILABLE)) gpu = gl.getQueryParameter(tq, gl.QUERY_RESULT) / 1e6 / n;
    gl.deleteQuery(tq);
  }
  return { wall, gpu };
}
const med = (x) => x.slice().sort((p, q) => p - q)[x.length >> 1];
async function bench(names, views = ["game", "eyes"], n = 30, rounds = 5) {
  renderer.shadowMap.autoUpdate = false;
  const rows = [];
  for (const v of views) for (const name of names) {
    const st = await show(name, v, { lines: v === "game" });
    const turf = cur, m = turf.mesh.material, kids = turf.mesh.children, vis = kids.map((k) => k.visible);
    await time(n);
    const a = [], b = [];
    for (let r = 0; r < rounds; r++) {
      a.push(await time(n));
      turf.mesh.material = blank; kids.forEach((k) => (k.visible = false)); b.push(await time(n));
      turf.mesh.material = m; kids.forEach((k, i) => (k.visible = vis[i]));
    }
    const d = (k) => (a[0][k] === null ? null : +(med(a.map((x) => x[k])) - med(b.map((x) => x[k]))).toFixed(3));
    const runs = a.map((x) => (x.gpu ?? x.wall).toFixed(2)).join(" ");
    rows.push({ view: v, name, gpu: d("gpu"), wall: d("wall"), base: +med(b.map((x) => x.gpu ?? x.wall)).toFixed(3), runs, tris: st.triangles });
    note.textContent = rows.map((r) => `${r.view}\t${r.name}\t${r.gpu ?? r.wall} ms`).join("\n");
    await tick();
  }
  renderer.shadowMap.autoUpdate = true;
  return rows;
}
window.lab = { make: (n, fn) => { makers[n] = fn; delete made[n]; }, makeNew: createTurf, maps, light, scene, renderer, show, bench, VIEWS, cur: () => cur, pipe, cam, pose, image: (t = "image/jpeg", k = 0.93) => canvas.toDataURL(t, k) };
if (q.has("bench")) {
  const names = q.get("t") ? q.get("t").split(",") : ["proto:high", "sward:high", "sward:medium", "sward:low", "flat"];
  window.benchRows = await bench(names);
  console.log(JSON.stringify(window.benchRows));
} else await show(q.get("t") || "sward", q.get("view") || "game");
window.labReady = true;
