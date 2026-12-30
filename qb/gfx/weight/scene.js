// What players, stadium, crowd and sideline cost in First Person.
// Memory that only serves building goes in every such world; coarser
// detail applies under world.weight.lean.
import { FULL } from "../../js/gameday/weight.js";
import { DETAIL } from "../players/squad.js";
import { lightenPack } from "./scene/players.js";
import { sourceOf, watchStadium, releaseStadium } from "./scene/stadium.js";
import { trimPeople, restoreProps, watchSideline, releaseSideline } from "./scene/sideline.js";

// The most detail players get in the lighter picture: three in full
// detail keep the center and both guards as they are.
export const LEAN_DETAIL = { full: 3, fullPx: 160, mid: 6, midPx: 80 };
// The quality level crowd and sideline take in it.
export const LEAN_LEVEL = 2;

// A table like DETAIL in which no level is richer than LEAN_DETAIL.
export const leanDetail = (table = DETAIL, L = LEAN_DETAIL) => table.map((q) => ({
  ...q, full: Math.min(q.full, L.full), fullPx: Math.max(q.fullPx, L.fullPx), mid: Math.min(q.mid, L.mid), midPx: Math.max(q.midPx, L.midPx),
}));

// Has `part.quality(level)` take the lighter level while `lean()`.
function lighten(part, lean) {
  const set = part && part.quality;
  if (typeof set !== "function") return;
  part.quality = (level) => set.call(part, lean() ? Math.max(level, LEAN_LEVEL) : level);
}

// Calls this module takes in a world's life (perf/hooks.js lists them).
// world.weight.lean says whether the lighter picture is asked for.
export function hooks(world) {
  const weight = world && world.weight;
  // Only First Person hands its world a weight of its own.
  if (!weight || weight === FULL) return {};
  const lean = () => !!weight.lean, table = leanDetail();
  const anim = world.anim || {};
  let store = null, side = null, job = null;

  const detail = (b) => { const s = b.players && b.players.squad; if (s && s.detail) s.detail(lean() ? table : null); };
  const close = () => { if (store) store.close(!!world.gone); job = null; };

  return {
    async loaded(b, j) {
      job = { G: null, watched: null, crowd: !!j.data.crowd };
      const P = j.data.players && j.data.players.anim, pack = P && P.data && P.data.pack;
      if (pack && !anim.data && !anim.models && !anim.kit) store = lightenPack(pack);
      side = j.data.sideline || null;
      trimPeople(side);
      await restoreProps(side);
    },
    part(name, b, j) {
      if (name === "stadium") job.G = sourceOf(b.theme || j.theme);
      else if (name === "crowd" || name === "sideline") lighten(b[name], lean);
      else if (name === "players") detail(b);
    },
    made(b) {
      if (job.crowd) job.watched = watchStadium(b.stadium);
      watchSideline(b.sideline);
    },
    // The world grades again after each change of weight.
    graded: detail,
    ready(b) {
      if (!job) return;
      // A crowd still loading reads the seats later.
      if (job.crowd) releaseStadium(b.stadium, job.G, job.watched);
      releaseSideline(b.sideline, side);
      job = null;
    },
    failed: close,
    freeing: close,
    dispose() { close(); store = side = null; },
  };
}
