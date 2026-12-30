// What lighting keeps for as long as its renderer lives, so that building
// another stadium relinks none of its programs, and the ways it starts
// compiling programs ahead of the first draw that needs them.
import { THREE } from "./shared.js";

const kits = new WeakMap();

// True where programs compile side by side without holding the page.
export function parallel(renderer) {
  return !!(renderer && renderer.isWebGLRenderer && renderer.compileAsync && renderer.extensions && renderer.extensions.has("KHR_parallel_shader_compile"));
}

// The kit shared by every build on `renderer`. `kept` turns true once a
// pipeline promises to release it; until then each build frees its own.
export function kitFor(renderer) {
  let kit = kits.get(renderer);
  if (!kit) kits.set(renderer, (kit = { kept: false, pmrem: null, jobs: [], shared: new Map(), held: new Map(), target: null, eye: null, ahead: null }));
  return kit;
}
export function keepKit(renderer) { kitFor(renderer).kept = true; }
export function releaseKit(renderer) {
  const kit = kits.get(renderer);
  if (!kit) return;
  kits.delete(renderer);
  kit.kept = false; kit.ahead = null;
  if (kit.pmrem) kit.pmrem.dispose();
  if (kit.target) kit.target.dispose();
  for (const m of [...kit.shared.values(), ...kit.held.values()]) m.dispose();
  kit.pmrem = kit.target = null;
  kit.shared.clear(); kit.held.clear();
}

// One material for every build on this renderer, where a kit is kept.
export function shared(renderer, key, make) {
  const kit = kitFor(renderer);
  if (!kit.kept) return make();
  if (!kit.shared.has(key)) kit.shared.set(key, make());
  return kit.shared.get(key);
}
// Frees a material that came from shared(), unless the kit keeps it.
export function unshare(renderer, key, material) {
  const kit = kits.get(renderer);
  if (!kit || kit.shared.get(key) !== material) material.dispose();
}

// Lets go of a build's material. Where a kit is kept, the latest one of
// each `key` lives on so that its program does too.
export function letGo(renderer, key, material) {
  const kit = kits.get(renderer);
  if (!kit || !kit.kept || !renderer.properties.get(material).currentProgram) return void material.dispose();
  // Nothing it drew with stays alive through it.
  if (material.uniforms) material.uniforms = {};
  const was = kit.held.get(key);
  if (was) { kit.held.delete(key); was.dispose(); }
  if (kit.held.size >= 8) { const [k, m] = kit.held.entries().next().value; kit.held.delete(k); m.dispose(); }
  kit.held.set(key, material);
}

const scratch = (kit) => (kit.target ||= new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false }));

// Starts compiling what `what` draws into an offscreen target.
export function warmUp(renderer, what, camera = null, within = null) {
  if (!parallel(renderer)) return null;
  const kit = kitFor(renderer);
  kit.eye ||= new THREE.Camera();
  const was = renderer.getRenderTarget();
  try {
    renderer.setRenderTarget(scratch(kit));
    const job = renderer.compileAsync(what, camera || kit.eye, within).catch(() => {});
    kit.jobs.push(job);
    return job;
  } catch { return null; } finally { renderer.setRenderTarget(was); }
}

// True while any program of these materials is still compiling.
export function compiling(renderer, materials) {
  if (!parallel(renderer)) return false;
  return materials.some((m) => { const p = renderer.properties.get(m).currentProgram; return !!p && !p.isReady(); });
}

// Resolves once everything started so far has compiled.
export function warmed(renderer) {
  const kit = kits.get(renderer), jobs = kit ? kit.jobs.splice(0) : [];
  return jobs.length ? Promise.all(jobs) : null;
}

export function generatorFor(renderer) {
  const kit = kitFor(renderer);
  return (kit.pmrem ||= new THREE.PMREMGenerator(renderer));
}
// Frees the generator's working cube, or all of it where nothing is kept.
export function restGenerator(renderer) {
  const kit = kits.get(renderer), g = kit && kit.pmrem;
  if (!g) return;
  if (!kit.kept) { g.dispose(); kit.pmrem = null; return; }
  if (g._sourceTarget) { g._sourceTarget.dispose(); g._sourceTarget = null; }
}

// An empty target laid out as a capture's, for materials to compile
// against. Null where this three.js lays it out some other way.
export function blankCapture(renderer, size) {
  const g = generatorFor(renderer);
  if (typeof g._setSize !== "function" || typeof g._allocateTarget !== "function") return null;
  g._setSize(size);
  return g._allocateTarget();
}
// A capture drawn into `into` when given.
export function captureInto(renderer, into, ...args) {
  const g = generatorFor(renderer);
  if (!into) return g.fromScene(...args);
  g._allocateTarget = () => into;
  try { return g.fromScene(...args); } finally { delete g._allocateTarget; }
}

// Runs a capture without drawing, so its programs start compiling.
export function rehearseCapture(renderer, scene, sigma, size) {
  if (!parallel(renderer)) return;
  const g = generatorFor(renderer), kit = kitFor(renderer);
  const render = renderer.render, seen = new Set();
  renderer.render = (what, camera) => {
    const key = what.material || what;
    if (seen.has(key)) return;
    seen.add(key);
    try { kit.jobs.push(renderer.compileAsync(what, camera).catch(() => {})); } catch { /* Left to compile on first use. */ }
  };
  try { g.fromScene(scene, sigma, 1, 200, { size }).dispose(); } finally { renderer.render = render; }
}

// Starts compiling the depth programs that drawing `scene`'s shadows
// needs, which renderer.compile() leaves out.
export function warmShadows(renderer, scene, camera) {
  if (!parallel(renderer) || !renderer.shadowMap || !renderer.shadowMap.enabled) return;
  const kit = kitFor(renderer);
  const lights = [], culled = [];
  scene.updateMatrixWorld();
  scene.traverseVisible((o) => {
    if (o.isLight && o.castShadow && o.shadow && o.isDirectionalLight) lights.push(o);
    else if (o.castShadow && o.frustumCulled) { culled.push(o); o.frustumCulled = false; }
  });
  if (!lights.length) { for (const o of culled) o.frustumCulled = true; return; }
  const direct = renderer.renderBufferDirect, was = renderer.getRenderTarget(), seen = new Set();
  const one = new THREE.Object3D();
  let at = null;
  one.traverse = (fn) => fn(at);
  const state = lights.map((l) => ({ needs: l.shadow.needsUpdate, map: l.shadow.map, size: l.shadow.mapSize.clone() }));
  const auto = renderer.shadowMap.autoUpdate;
  renderer.renderBufferDirect = (eye, _, geometry, material, object) => {
    const key = `${material.uuid}|${material.side}|${!!object.isSkinnedMesh}|${!!object.isInstancedMesh}|${!!object.isBatchedMesh}|${!!object.instanceColor}|${!!material.map}|${!!material.alphaMap}|${material.alphaTest > 0}|${!!geometry.morphAttributes.position}`;
    if (seen.has(key)) return;
    seen.add(key);
    const own = object.material;
    object.material = material; at = object;
    try { kit.jobs.push(renderer.compileAsync(one, eye, scene).catch(() => {})); } finally { object.material = own; at = null; }
  };
  try {
    for (const l of lights) {
      l.shadow.needsUpdate = true;
      // A light whose map comes later borrows a texel meanwhile.
      if (!l.shadow.map) { l.shadow.map = scratch(kit); l.shadow.mapSize.set(1, 1); }
    }
    renderer.shadowMap.autoUpdate = true;
    renderer.shadowMap.render(lights, scene, camera);
  } catch {
    // Left to compile on first use.
  } finally {
    renderer.renderBufferDirect = direct;
    renderer.shadowMap.autoUpdate = auto;
    lights.forEach((l, i) => {
      const s = state[i];
      l.shadow.needsUpdate = s.needs;
      if (!s.map) {
        if (l.shadow.map && l.shadow.map !== kit.target) l.shadow.map.dispose();
        l.shadow.map = null; l.shadow.mapSize.copy(s.size);
      }
    });
    for (const o of culled) o.frustumCulled = true;
    renderer.setRenderTarget(was);
  }
}

// Starts compiling what an overlay draws over the picture.
export function warmOverlay(renderer, overlay, camera, ctx) {
  if (!overlay || !parallel(renderer)) return null;
  const jobs = [];
  const render = renderer.render, compile = renderer.compile, was = renderer.getRenderTarget();
  const start = (what, eye, within) => { jobs.push(renderer.compileAsync(what, eye, within).catch(() => {})); };
  try {
    renderer.setRenderTarget(null);
    if (typeof overlay.compile === "function") {
      const job = overlay.compile(renderer, camera, ctx);
      if (job) jobs.push(Promise.resolve(job).catch(() => {}));
    } else if (typeof overlay.draw === "function") {
      const swap = (what, eye, within) => {
        renderer.compile = compile;
        try { start(what, eye, within); } finally { renderer.compile = swap; }
        return new Set();
      };
      renderer.render = (what, eye) => start(what, eye);
      renderer.compile = swap;
      overlay.draw(renderer, camera, ctx);
    }
  } catch {
    // Left to compile on first use.
  } finally {
    renderer.render = render; renderer.compile = compile;
    renderer.setRenderTarget(was);
  }
  return jobs.length ? Promise.all(jobs) : null;
}
