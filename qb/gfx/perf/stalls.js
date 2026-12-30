// Spreading the work of a build so the page keeps answering.
import { createSlicer, STOPPED } from "./pace.js";
import { texturesFor, uploadAll, freeLate } from "./memory.js";

// The slicer between the steps of one build.
export const buildSlicer = (alive) => createSlicer(20, alive);

// Programs compile and textures go up side by side, in slices.
// Inside capture() nothing may throw, or its first probe stays behind.
export async function warmBuild(world, b, job, meshes) {
  const { renderer, stages, compiler, shared } = world;
  const { alive, kept, dress } = job;
  const { light, look } = b;
  const calm = createSlicer(20);
  let begun;
  const started = new Promise((r) => (begun = r));
  if (alive()) compiler.overlay(world);
  const compiled = compiler.all(meshes, calm, alive, begun);
  compiled.catch(() => {});
  await started;
  if (alive()) {
    const sets = [light.U, light.more, look.hook && look.hook.uniforms, ...[b.turf, b.stadium, b.crowd, b.sideline, b.players, b.extra].map((p) => p && p.uniforms)];
    // Without a snap to dress, the players' maps go up all the same.
    const ahead = dress ? [] : (shared.get(job.data.players) || { textures: [] }).textures;
    const list = texturesFor(renderer, job.materials(), sets, [b.assets.sky, ...kept], ahead);
    // Textures still being compressed go up compressed.
    if (job.packing) await job.packing;
    await uploadAll(renderer, list, () => (alive() ? calm() : Promise.reject(STOPPED)), (k) => stages.at("shaders", 0.1 + 0.5 * k), kept).catch((e) => { if (e !== STOPPED) throw e; });
  }
  await compiled;
  await calm();
}

// One unseen frame uploads geometry and makes the shadow programs.
export async function firstFrame(world, b, job) {
  const { renderer, scene, pipe, lens, overlay } = world;
  b.sideline.update(0, lens);
  pipe.render(scene, lens, overlay.draw);
  // With no snap yet the next frame may be a while off.
  if (!job.dress) { renderer.setRenderTarget(null); renderer.clear(); }
  freeLate(renderer, job.materials(), job.kept);
}

// Calls this module takes in a world's life (hooks.js lists them).
export function hooks() {
  return {};
}
