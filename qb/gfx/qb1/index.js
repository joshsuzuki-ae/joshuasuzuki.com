import { createHost } from "../../js/gameday/host.js";
import { createWorld } from "../render/world.js";
import { createNextPacer } from "../../js/gameday/gfx-pace.js";
import { createBackend, MAX_RATIO, pinnedLevel } from "./backend.js";

export { loadProgress } from "../render/progress.js";

// QB1 on the new renderer. js/gameday/gfx-switch.js fetches this only
// under ?gfx=new, once a game's time and weather have a look here.

let kept = null;

export function createNext({ stage, hud, page, strict, forced, onLost, onSpent, screen, past }) {
  let back = null;
  const host = createHost(stage, { hud, onLost }, (canvas) => {
    const q = new URLSearchParams(location.search);
    const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    // As today, rain and snow are drawn over the picture (gameday/overlay.js).
    const world = createWorld(canvas, { strict, precipitation: false });
    try {
      const lowest = world.levels - 1;
      let pinned = pinnedLevel(q.get("quality"), lowest);
      // A forced renderer is there to be looked at.
      if (pinned < 0 && forced) pinned = 0;
      // The level found earlier in this visit carries over to a later world.
      if (!kept || kept.spent) kept = createNextPacer({ lowest, enabled: pinned < 0, start: Math.max(0, pinned), past });
      const pace = kept;
      world.setQuality(pace.level);
      const r = stage.getBoundingClientRect();
      back = createBackend(world, { page, pace, steady: still, onSpent, screen });
      back.resize(Math.max(1, r.width), Math.max(1, r.height), Math.min(window.devicePixelRatio || 1, MAX_RATIO));
      return back;
    } catch (e) {
      world.dispose();
      throw e;
    }
  });
  return { host, back };
}
