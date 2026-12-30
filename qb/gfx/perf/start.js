// Reaching a world's first frame sooner.
import { fetchLook } from "./load.js";

const hasPlayers = (s) => !!(s && s.offense && s.qb);

// Gathers what one build needs. `maps` resolves to the turf's maps,
// `looking` to the look. Resolves to { data, found }.
export async function gather(world, job, { maps, looking, arrived }) {
  const found = fetchLook(looking, { aniso: world.aniso, theme: job.theme, skies: world.skies }).then((f) => { arrived(); if (f.own) world.life.note(f.own, f.own, true); return f; });
  const [[assets, players, crowd, sideline, turf], got] = await Promise.all([world.store.all().then(async (a) => [...a, await maps]), found]);
  return { data: { assets, players, crowd, sideline, turf, own: got.own }, found: got };
}

// The snap whose players a build dresses ahead of time, or null.
export function dressFor(world, job) {
  const s = job.snap;
  const soon = hasPlayers(s) ? s : world.live && world.live();
  return hasPlayers(soon) ? soon : hasPlayers(world.seated) ? world.seated : null;
}

// Calls this module takes in a world's life (hooks.js lists them).
export function hooks() {
  return {};
}
