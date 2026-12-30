// Lets go of what only drawing needs while the game holds a still
// picture: the pipeline's targets and the canvas's buffers. The world
// stays built, and the next frame makes them again.
// (js/gameday/weight-rest.js does the waiting and holds the picture.)
import { canRest, fenceOf, keepView, restFor } from "../../js/gameday/weight-rest.js";

// Calls this module takes in a world's life (perf/hooks.js lists them).
// world.weight.resting() says whether the game holds its picture.
export function hooks(world) {
  const { renderer, scene, pipe, canvas, weight } = world;
  if (!canRest(canvas, weight) || !pipe.rest) return {};
  const gl = renderer.getContext();
  if (gl.getContextAttributes && (gl.getContextAttributes() || {}).preserveDrawingBuffer) return {};

  let last = null, eye = null, of = null, job = null;
  const view = keepView();
  const forget = () => { last = eye = of = null; };

  const rest = restFor(weight, {
    canvas,
    resting: () => !world.gone && !(job && job.alive()) && weight.resting(),
    redraw() {
      if (!last || of !== world.built || !view.same(eye)) return false;
      // Told the same moment again, the pipeline holds exposure, grain
      // and blur where they were.
      pipe.frame({ ...last, cut: false }, eye);
      pipe.render(scene, eye, world.cues && world.overlay ? world.overlay.draw : null);
      return true;
    },
    release: () => pipe.rest(),
    lost: () => gl.isContextLost(),
    flush: () => gl.flush(),
    fence: () => fenceOf(gl),
  });
  canvas.addEventListener("webglcontextlost", rest.gone);

  return {
    begin(j) { job = j; forget(); rest.stale(); },
    ready(b, j) { if (job === j) job = null; },
    failed(b, j) { if (job === j) job = null; forget(); rest.stale(); },
    freeing() { forget(); rest.stale(); },
    graded() { forget(); rest.stale(); },
    moved() { forget(); rest.stale(); },
    before(b, frame) { if (!frame.blind) rest.before(); },
    after(b, frame, camera) {
      if (frame.blind) { forget(); rest.stale(); return; }
      last = frame; eye = camera; of = b;
      view.keep(camera);
      rest.drew();
    },
    dispose() {
      canvas.removeEventListener("webglcontextlost", rest.gone);
      forget();
      rest.dispose();
    },
  };
}
