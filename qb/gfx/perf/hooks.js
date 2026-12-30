// Where the performance helpers take part in a world's life. Each module
// below exports hooks(world), called once per world, which returns any of
// the calls listed here. Leave this file as it is; add calls in a module.
//
// world: { renderer, scene, pipe, lens, canvas, gpu, aniso, stages, store,
//   skies, shared, life, programs, shaders, compiler, options, cues, weight,
//   pinned, live, anim, levels }
//   and, read when needed: built, level, size ({ w, h, ratio }), overlay,
//   gone, seated, makeOverlay(), resize()
//
// job, one per build: { key, theme, snap, alive, again (another build came
//   before in this world), data: { assets, players, crowd, sideline, turf,
//   own }, rest, undo, kept, keptGeometry, owned, dress, hidden, materials() }
//
// Awaited, in order:
//   begin(job)          a build starts, before its assets are in
//   loaded(b, job)      assets and look are in; no part is made yet
//   part(name, b, job)  after each of light, turf, stadium, crowd,
//                       sideline, players is made
//   made(b, job)        every part is in the scene, before light.finish()
//   lit(b, job)         after light.finish() and the first bake
//   dressed(b, job)     players dressed, before programs compile
//   compiled(b, job)    programs compiled and light captured
//   ready(b, job)       after the unseen frame, before the build is handed over
// Not awaited:
//   failed(b, job, e)   a build failed or was cancelled, before it is freed
//   freeing(b)          before a finished build is freed
//   freed(b)            after it is freed
//   graded(b, level, L) after a quality level is applied
//   moved(b, change)    after the world moved to another snap
//   before(b, frame, camera)        each frame, before the players move
//   frame(b, frame, camera, out)    each frame, before it is drawn
//   after(b, frame, camera, out)    each frame, after it is drawn
//   dispose()           the world goes, after its build is freed
import * as submit from "../weight/submit.js";
import * as reuse from "../weight/reuse.js";
import * as present from "../weight/present.js";
import * as start from "./start.js";
import * as stalls from "./stalls.js";
import * as compile from "./compile.js";
import * as rebuild from "./rebuild.js";
import * as memory from "./memory-hooks.js";
import * as life from "./life.js";
import * as frame from "./frame.js";
import * as pipeline from "../weight/pipeline.js";
import * as scenery from "../weight/scene.js";
import * as anim from "../weight/anim.js";
import * as turf from "../weight/turf.js";

const MODULES = [start, stalls, compile, rebuild, memory, life, frame, pipeline, scenery, anim, turf];
const AWAITED = ["begin", "loaded", "part", "made", "lit", "dressed", "compiled", "ready"];
const PLAIN = ["failed", "freeing", "freed", "graded", "moved", "before", "frame", "after", "dispose"];
const nothing = () => {};

const LATER = [submit, reuse, present];

export function createHooks(world, modules = [...MODULES, ...LATER]) {
  const all = modules.map((m) => (m.hooks ? m.hooks(world) : null)).filter(Boolean);
  const out = {};
  for (const k of AWAITED) {
    const fns = all.filter((h) => h[k]).map((h) => h[k].bind(h));
    out[k] = fns.length ? async (a, b, c) => { for (const fn of fns) await fn(a, b, c); } : nothing;
  }
  for (const k of PLAIN) {
    const fns = all.filter((h) => h[k]).map((h) => h[k].bind(h));
    out[k] = fns.length ? (a, b, c, d) => { for (let i = 0; i < fns.length; i++) fns[i](a, b, c, d); } : nothing;
  }
  return out;
}
