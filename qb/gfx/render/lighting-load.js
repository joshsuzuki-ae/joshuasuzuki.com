// Keeps the page answering while a build's programs compile.
import { THREE } from "./shared.js";
import { parallel, warmUp } from "./lighting-warm.js";

const PLAIN = "00000000";
const nap = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const pending = (p) => !!p && !!p.program && !!p.isReady && !p.isReady();
const programsOf = (renderer, m) => {
  const P = renderer.properties.get(m);
  return P.programs ? [...P.programs.values()] : P.currentProgram ? [P.currentProgram] : [];
};

// Starts compiling the caster's program before any caster exists. The
// stand-in has a position, since three.js keys programs on that.
export function warmStandIn(renderer, material, cam, scene) {
  const g = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0], 3));
  warmUp(renderer, new THREE.Mesh(g, material), cam, scene);
  g.dispose();
  return material;
}

// Starts compiling each variant of `material` that drawing `scene` through
// `cam` with it needs. Plain meshes keep the stand-in's program: three.js
// reuses it whatever other attributes they have.
export function warmCasters(renderer, scene, cam, material) {
  const seen = new Set(programsOf(renderer, material).length ? [PLAIN] : []), one = new THREE.Object3D();
  let at = null;
  one.traverse = (fn) => fn(at);
  scene.traverseVisible((o) => {
    if (!o.isMesh || !o.geometry || !o.geometry.attributes || !o.material || !o.layers.test(cam.layers)) return;
    const M = o.geometry.morphAttributes || {};
    const kind = [o.isInstancedMesh, o.instanceColor, o.morphTexture, o.isBatchedMesh, o.isSkinnedMesh, M.position, M.normal, M.color].map((v) => +!!v).join("");
    if (seen.has(kind)) return;
    seen.add(kind);
    const own = o.material;
    o.material = material; at = o;
    try { warmUp(renderer, one, cam, scene); } finally { o.material = own; at = null; }
  });
}

// True while any program of these materials is still compiling.
export const stillCompiling = (renderer, materials) => parallel(renderer) && materials.some((m) => programsOf(renderer, m).some(pending));

// Resolves once every program of these materials has compiled.
export async function compiled(renderer, materials, alive, most = 10000) {
  const until = performance.now() + most;
  while (alive() && stillCompiling(renderer, materials) && performance.now() < until) await nap();
}

// three.js asks after a program at its first use, and each answer waits
// for the draws already queued. Asking before those draws costs little.
// Given `materials`, only theirs are asked after.
export async function askReady(renderer, materials, alive) {
  if (!parallel(renderer)) return;
  try {
    const all = materials ? materials.flatMap((m) => programsOf(renderer, m)) : [...((renderer.info && renderer.info.programs) || [])];
    let since = performance.now();
    for (const p of all) {
      if (!alive()) return;
      if (!p.program || !p.getUniforms || pending(p)) continue;
      p.getUniforms();
      if (performance.now() - since > 16) { await nap(0); since = performance.now(); }
    }
  } catch { /* Left to the first draw, which reports it. */ }
}

// Resolves once the GPU has done what was queued so far. Otherwise the
// next upload in the first frame holds the page until then.
export async function drained(renderer, alive, most = 3000) {
  if (!parallel(renderer)) return;
  const gl = renderer.getContext();
  if (!gl.fenceSync) return;
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!fence) return;
  gl.flush();
  const until = performance.now() + most;
  try {
    while (alive() && gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.UNSIGNALED && performance.now() < until) await nap(5);
  } finally { gl.deleteSync(fence); }
}
