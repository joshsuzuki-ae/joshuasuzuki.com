// Compiling a world's shader programs ahead of its first frame.
import { THREE } from "../render/shared.js";
import { progressed } from "../render/progress.js";

// The compiler of one world. `lens` is the camera builds compile for.
export function createCompiler({ renderer, scene, pipe, lens }) {
  function now(meshes) {
    if (!meshes.length) return null;
    if (renderer.extensions.has("KHR_parallel_shader_compile")) return pipe.compile(meshes, lens, scene);
    const some = new THREE.Object3D();
    some.traverse = (fn) => meshes.forEach(fn);
    const was = renderer.getRenderTarget();
    renderer.setRenderTarget(pipe.target);
    renderer.compile(some, lens, scene);
    renderer.setRenderTarget(was);
    return null;
  }
  const meshesIn = (root) => {
    const out = [];
    root.traverse((o) => { if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && o.layers.test(lens.layers)) out.push(o); });
    return out;
  };

  // Asked to draw nothing, the overlay starts on its program. (A
  // pipeline with adopt() sees to that itself.)
  function overlay(world) {
    if (world.cues && !pipe.adopt && renderer.extensions.has("KHR_parallel_shader_compile")) {
      const o = world.makeOverlay();
      const was = renderer.getRenderTarget();
      renderer.setRenderTarget(null);
      try { o.draw(renderer, lens, { depth: null, width: 1, height: 1 }); } finally { renderer.setRenderTarget(was); }
    }
  }

  // Starts on the programs a few materials at a time, so the page can
  // answer in between. `begun()` hears once all have started.
  async function all(meshes, rest, alive, begun) {
    const jobs = [], seen = new Set();
    let batch = [], first = true;
    const flush = async () => {
      if (!batch.length || !alive()) return;
      let job;
      if (first || !renderer.extensions.has("KHR_parallel_shader_compile")) job = now(batch);
      else {
        // (The pipeline's own passes started with the first.)
        const these = batch, some = new THREE.Object3D(), was = renderer.getRenderTarget();
        some.traverse = (fn) => these.forEach(fn);
        renderer.setRenderTarget(pipe.target);
        try { job = renderer.compileAsync(some, lens, scene); } finally { renderer.setRenderTarget(was); }
      }
      first = false;
      if (job) { job.catch?.(() => {}); jobs.push(job); }
      batch = [];
      seen.clear();
      progressed();
      await rest();
    };
    try {
      for (const o of meshes) {
        batch.push(o);
        for (const m of [].concat(o.material || [])) seen.add(m);
        if (seen.size >= 6) await flush();
      }
      await flush();
    } finally { begun(); }
    return Promise.all(jobs);
  }

  return { now, all, meshesIn, overlay };
}

// Waits, without holding the page, for programs still compiling. Gives
// up after `most` ms and leaves the rest to whoever asks next.
export async function awaitShaders(renderer, rest, most = 20000, clock = () => performance.now()) {
  const until = clock() + most;
  let left = renderer.info.programs.filter((p) => p.program && p.isReady && !p.isReady());
  while (left.length && clock() < until) {
    await new Promise((r) => setTimeout(r, 10));
    await rest();
    progressed();
    if (renderer.getContext().isContextLost()) return;
    left = left.filter((p) => p.program && !p.isReady());
  }
}

// three.js asks after each program at its first use. This asks ahead, a
// few at a time, and then lets the page breathe before the first frame.
export async function settleShaders(renderer, rest, stages) {
  stages.at("shaders", 0.8);
  await awaitShaders(renderer, rest);
  rest.mark();
  const all = [...renderer.info.programs];
  for (let i = 0; i < all.length; i++) {
    if (all[i].program) all[i].getUniforms();
    stages.at("shaders", 0.8 + (0.15 * (i + 1)) / all.length);
    await rest();
  }
  await rest(true);
}

// Calls this module takes in a world's life (hooks.js lists them).
export function hooks() {
  return {};
}
