// The stadium's geometry and seats are read only while a world is built.
// After that the GPU holds the one copy, and a later build in the same
// venue makes them again (stadium/build.js prepareStadium).
import { stadiumGeometry, forgetStadium } from "../../stadium/build.js";
import { backdropOf } from "../../camera/venue-backdrop.js";
import { buffersOf, freeStatic, open } from "./buffers.js";

// Right after createStadium(): the venue's source, to let go of later.
export const sourceOf = (theme) => stadiumGeometry(theme);

// Before anything is drawn. Lighting still reads the shell in its first
// bake, so arrays wait for `release`.
export function watchStadium(st) {
  const all = new Set();
  for (const m of st.group.children) {
    const g = m.geometry;
    if (!g || !g.isBufferGeometry) continue;
    // The sideline camera finds the strip under the board from these.
    const keep = m.name === "scoreboard" ? new Set([g.attributes.position, g.index]) : null;
    freeStatic(g, { held: true, keep });
    for (const b of buffersOf(g)) all.add(b);
  }
  return all;
}

// After the first bake.
export function releaseStadium(st, G, watched) {
  for (const b of watched) open(b);
  // Replay cameras ask what stands behind a play; work it out now.
  try { backdropOf(st); } catch { return; }
  forgetStadium(G);
  st.seats = [];
}
