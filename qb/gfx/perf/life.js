// What outlives a build, and letting go of it.
import { disposeTree, texturesIn } from "../render/follow.js";
import { sharedIn, modelsOf } from "./memory.js";

// Worlds alive on this page, and what to call once none is.
const worlds = new Set(), owed = new Map(), kept = new Set();
export function enterWorld() {
  const me = {};
  worlds.add(me);
  return {
    // Remembers the onWorldGone() calls inside `data` and the textures
    // in it. Returns what sharedIn() found.
    // `inside` is the part of `data` to search, when not all of it.
    // `passing`: `data` serves one build, which disposes of it itself.
    note(data, inside = data, passing = false) {
      const found = sharedIn(inside);
      if (inside !== data && data && typeof data.onWorldGone === "function") found.gone.push(data);
      for (const d of found.gone) owed.set(d, d.onWorldGone);
      if (!passing) for (const t of found.textures) kept.add(t);
      if (!worlds.size) settle();
      return found;
    },
    leave() {
      if (!worlds.delete(me)) return;
      if (!worlds.size) settle();
    },
  };
}
function settle() {
  // A texture on the GPU holds on to the renderer that put it there.
  for (const t of kept) t.dispose();
  kept.clear();
  const all = [...owed];
  owed.clear();
  for (const [d, fn] of all) {
    try { fn.call(d); } catch (e) { console.warn("[gfx] onWorldGone failed:", e); }
  }
}

// Frees the players of one build. `kept` and `keptGeometry` outlive it;
// `owned` are the materials made for it.
export function freePlayers(players, loaded, kept, keptGeometry, owned) {
  // (Read again: a squad may add shared textures to its data.)
  const keep = texturesIn(modelsOf(loaded), new Set([...kept, ...keptGeometry]));
  disposeTree(players.group, keep);
  for (const m of owned) { if (m.map && !keep.has(m.map)) m.map.dispose(); m.dispose(); }
}

// Calls this module takes in a world's life (hooks.js lists them).
export function hooks() {
  return {};
}
