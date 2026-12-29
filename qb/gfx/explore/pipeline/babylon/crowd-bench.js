// ?crowd=N: N GPU-instanced skinned spectators through Babylon's stock
// BakedVertexAnimationManager and thin instances. Bodies and bone loops are
// the ones ../fans.js uses (../assets/fans.bin); every spectator is on screen.
import { Scene, Mesh, Skeleton, Bone, PBRMaterial, DirectionalLight, HemisphericLight, BakedVertexAnimationManager, VertexAnimationBaker, Vector3, Color3, Color4 } from "./vendor/babylon.js";
import { THREE } from "../../../render/shared.js";
import { createEngine } from "./engine.js";
import { makeCamera } from "./stage.js";
import { SETTLE } from "../driver.js";

const DT = 1000 / 60;
const SHIRTS = [[0.6, 0.03, 0.04], [0.8, 0.8, 0.78], [0.75, 0.5, 0.05], [0.05, 0.05, 0.06], [0.35, 0.02, 0.03], [0.3, 0.32, 0.36]];
const PANTS = [0.12, 0.14, 0.2], SKIN = [0.62, 0.42, 0.32];

async function loadFans() {
  const buf = await (await fetch(new URL("../assets/fans.bin", import.meta.url))).arrayBuffer();
  const n = new DataView(buf).getUint32(0, true);
  return { head: JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))), buf, at: 4 + n };
}

// fans.bin stores three rows per bone; Babylon wants full column-major matrices.
function matrices({ head, buf, at }) {
  const frames = head.frames * head.clips, nb = head.bones;
  const src = new Uint16Array(buf, at + head.anim, nb * 12 * frames), out = new Uint16Array((nb + 1) * 16 * frames);
  const one = THREE.DataUtils.toHalfFloat(1);
  for (let f = 0; f < frames; f++) for (let b = 0; b <= nb; b++) {
    const o = (f * (nb + 1) + b) * 16, s = (f * nb + b) * 12;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) out[o + c * 4 + r] = b < nb ? src[s + r * 4 + c] : r === c ? one : 0;
    out[o + 15] = one;
  }
  return out;
}

export async function createCrowdBench(canvas, { count = 10000, lod = 1, engine = "webgl", preserve = false, width, height }) {
  const env = await createEngine(canvas, { engine, preserve });
  const e = env.engine;
  e.setSize(Math.round(width), Math.round(height));
  const fans = await loadFans();
  const { head, buf, at } = fans, L = head.lods[lod] || head.lods[1], F = head.frames;

  const scene = new Scene(e);
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(0.32, 0.36, 0.42, 1);
  scene.skipPointerMovePicking = scene.skipPointerDownPicking = scene.skipPointerUpPicking = true;
  scene.constantlyUpdateMeshUnderPointer = false;
  new DirectionalLight("sun", new Vector3(-0.4, 0.6, -0.7).normalize(), scene).intensity = 3;
  const fill = new HemisphericLight("fill", new Vector3(0, 0, 1), scene);
  fill.intensity = 0.8; fill.groundColor = new Color3(0.25, 0.22, 0.2);

  const skel = new Skeleton("fan", "fan", scene);
  for (let i = 0; i < head.bones; i++) new Bone("", skel);
  const vat = new BakedVertexAnimationManager(scene);
  vat.texture = new VertexAnimationBaker(scene, skel).textureFromBakedVertexData(matrices(fans));

  const src = new Float32Array(buf, at + L.data, L.verts * 14), n = L.verts;
  const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), idx = new Float32Array(n * 4), wgt = new Float32Array(n * 4), col = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const v = src.subarray(i * 14, i * 14 + 14);
    pos.set(v.subarray(0, 3), i * 3); nrm.set(v.subarray(3, 6), i * 3);
    idx[i * 4] = v[6]; idx[i * 4 + 1] = v[7]; wgt[i * 4] = v[8]; wgt[i * 4 + 1] = v[9];
    // One dressed body; the per-instance color tints it.
    const skin = Math.max(0, 1 - v[10] - v[11] - v[12]);
    for (let k = 0; k < 3; k++) col[i * 4 + k] = v[13] * (v[10] + v[11] * PANTS[k] + skin * SKIN[k] + v[12] * 0.06);
    col[i * 4 + 3] = 1;
  }
  const mesh = new Mesh("fans", scene);
  mesh.setVerticesData("position", pos); mesh.setVerticesData("normal", nrm); mesh.setVerticesData("color", col);
  mesh.setVerticesData("matricesIndices", idx); mesh.setVerticesData("matricesWeights", wgt);
  mesh.setIndices(new Uint16Array(buf, at + L.index, L.indices));
  const mat = new PBRMaterial("fan", scene, true);
  mat.metallic = 0; mat.roughness = 0.8; mat.backFaceCulling = false; mat.twoSidedLighting = true;
  mesh.material = mat;
  mesh.skeleton = skel; mesh.numBoneInfluencers = 2;
  mesh.bakedVertexAnimationManager = vat;
  mesh.alwaysSelectAsActiveMesh = true; mesh.isPickable = false;

  // Raked rows facing -y; the bodies look along +x.
  const aspect = width / height, cols = Math.max(1, Math.ceil(Math.sqrt(count * aspect))), rows = Math.max(1, Math.ceil(count / cols));
  const M = new Float32Array(Math.max(1, count) * 16), C = new Float32Array(Math.max(1, count) * 4), A = new Float32Array(Math.max(1, count) * 4);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < count; i++) {
    const r = Math.floor(i / cols), c = i % cols, s = 0.92 + rnd() * 0.16;
    M.set([0, -s, 0, 0, s, 0, 0, 0, 0, 0, s, 0, (c - cols / 2) * 0.7, r * 1.0, r * 0.5, 1], i * 16);
    C.set([...SHIRTS[Math.floor(rnd() * SHIRTS.length)], 1], i * 4);
    const clip = Math.floor(rnd() * head.clips);
    A.set([clip * F, clip * F + F - 1, rnd() * F, F * (0.5 + rnd() * 0.6)], i * 4);
  }
  if (count > 0) {
    mesh.thinInstanceSetBuffer("matrix", M, 16, true);
    mesh.thinInstanceSetBuffer("color", C, 4, true);
    mesh.thinInstanceSetBuffer("bakedVertexAnimationSettingsInstanced", A, 4, true);
  } else mesh.isVisible = false;

  const camera = new THREE.PerspectiveCamera(40, aspect, 0.5, 3000);
  const span = Math.max(rows * 0.95, (cols * 0.7) / aspect), mid = new THREE.Vector3(0, rows / 2, rows / 4);
  const dist = (span / 2 / Math.tan((20 * Math.PI) / 180)) + rows * 0.3;
  camera.up.set(0, 0, 1);
  camera.position.set(mid.x, mid.y - dist * 0.94, mid.z + dist * 0.34);
  camera.lookAt(mid); camera.updateMatrixWorld(true);
  scene.activeCamera = makeCamera(scene, "main").place(camera);
  scene.blockMaterialDirtyMechanism = true;

  let t = 100, last = { calls: 0, triangles: 0 };
  const draw = () => {
    env.count.calls = env.count.triangles = 0;
    vat.time = t;
    env.frame(() => scene.render());
    last = { ...env.count };
  };
  await scene.whenReadyAsync(true);
  draw();
  await env.sync();

  const gl = e.isWebGPU ? "webgpu" : "webgl2";
  const world = {
    ready: Promise.resolve(), babylon: scene, engine: e,
    sync: () => env.sync(), image: (type, k) => env.image(type, k),
    stats: () => ({ ...last, backend: gl, crowd: count, lod, trisEach: L.indices / 3 }),
    gpu: () => (e.isWebGPU ? [e.supportedExtensions.vendor, e.supportedExtensions.architecture, e.supportedExtensions.description].filter(Boolean).join(" ") || "webgpu" : e.getGlInfo().renderer || ""),
  };
  const q = (arr, p) => (arr.length ? [...arr].sort((x, y) => x - y)[Math.min(arr.length - 1, Math.floor(arr.length * p))] : null);
  const api = {
    world, camera,
    restart() { t = 100; }, cam() {}, deadFor: () => 0,
    step(ms = 0) { t += ms / 1000; draw(); return t; },
    image: (type, k) => env.image(type, k),
    async shot(_, { settle = SETTLE, type = "image/png" } = {}) {
      api.restart();
      const t0 = performance.now();
      for (let i = 0; i < settle; i++) api.step(DT);
      const img = await api.image(type);
      await env.sync();
      return { img, ms: performance.now() - t0, stats: world.stats() };
    },
    async clip(spec, { settle = SETTLE, count: frames = 60, type = "image/jpeg" } = {}, each) {
      await api.shot(spec, { settle });
      for (let i = 0; i < frames; i++) { api.step(DT); await each(await api.image(type), i); }
    },
    async pan(spec, opts, each) { return api.clip(spec, { type: "image/png", ...opts }, each); },
    async bench(_, { frames = 120, warmup = 30, serial = false } = {}) {
      for (let i = 0; i < warmup; i++) api.step(DT);
      await env.sync();
      const cpu = [], wall = [], t0 = performance.now();
      for (let i = 0; i < frames; i++) {
        const a = performance.now();
        api.step(DT);
        cpu.push(performance.now() - a);
        if (serial) { await env.sync(); wall.push(performance.now() - a); }
      }
      await env.sync();
      return { frames, msPerFrame: (performance.now() - t0) / frames, cpuMedian: q(cpu, 0.5), cpuP95: q(cpu, 0.95), wallMedian: q(wall, 0.5), wallP95: q(wall, 0.95), stats: world.stats() };
    },
  };
  return api;
}
