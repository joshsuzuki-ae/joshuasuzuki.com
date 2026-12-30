// Calls this module takes in a world's life (perf/hooks.js lists them).
// world.weight.lean says whether the lighter picture is asked for.
//
// Fewer texture uploads a frame, with the same picture: every player's
// bones go up together (submit-bones.js) and tables that did not change
// stay where they are (submit-upload.js). First Person only.
import { FULL } from "../../js/gameday/weight.js";
import { NB } from "../anim/skeleton.js";
import { createUploads } from "./submit-upload.js";
import { createSharedBones, TAG } from "./submit-bones.js";

export function hooks(world) {
  const weight = world && world.weight, renderer = world && world.renderer;
  if (!weight || weight === FULL || !renderer || !renderer.isWebGLRenderer) return {};
  let uploads = null, bones = null, of = null;
  try { uploads = createUploads(renderer); } catch (e) { console.warn("[gfx] submit: every table goes up:", e); }

  // A program changed here that fails to link ends the sharing, and
  // nothing else: the players' own programs are then made as usual.
  const debug = renderer.debug, told = debug && debug.onShaderError;
  const caught = (gl, program, vertex, fragment) => {
    const own = renderer.info.programs.find((p) => p.program === program);
    if (!own || !String(own.cacheKey).includes(TAG)) return told ? told(gl, program, vertex, fragment) : console.error("[gfx] submit: a shader failed");
    if (!bones || gl.isContextLost()) return;
    const log = [gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment), gl.getProgramInfoLog(program)].map((l) => String(l || "").trim()).find(Boolean) || "";
    bones.fail(new Error(`submit: shader failed: ${log.slice(0, 300)}`));
  };
  if (debug) debug.onShaderError = caught;

  const drop = (b) => {
    if (!bones || (b && b !== of)) return;
    const was = bones;
    bones = of = null;
    was.dispose();
  };

  return {
    get uploads() { return uploads; },
    get bones() { return bones; },
    dressed(b, job) {
      drop();
      const squad = b.players && b.players.squad, P = job.data && job.data.players && job.data.players.anim;
      // Only the packed players (players/squad.js).
      if (!squad || !squad.men || !P || !P.data || !P.data.pack) return;
      try {
        bones = createSharedBones({ renderer, squad, bones: NB });
        of = b;
        if (uploads) uploads.spare(bones.buffer);
        // Freed with the build, so that its program outlives it.
        if (job.owned) for (const m of bones.materials) job.owned.add(m);
      } catch (e) {
        console.warn("[gfx] submit: each player sends his own bones:", e);
        drop();
      }
    },
    compiled(b) {
      if (!bones || b !== of) return;
      for (const m of bones.patched()) {
        const p = renderer.properties.has(m) && renderer.properties.get(m).currentProgram;
        if (p) p.getUniforms();
        if (!bones || bones.broken) break;
      }
      // Failed while compiling: make the players' own programs now.
      if (bones && bones.broken && world.compiler) {
        const squad = b.players.squad;
        return Promise.resolve(world.compiler.now(world.compiler.meshesIn(squad.group))).catch(() => {});
      }
    },
    failed: (b) => drop(b),
    freeing: (b) => drop(b),
    dispose() {
      drop();
      if (uploads) uploads.dispose();
      uploads = null;
      if (debug && debug.onShaderError === caught) debug.onShaderError = told;
    },
  };
}
