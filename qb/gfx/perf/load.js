// Fetching what a world needs, as early and as much at once as it can.
import * as body from "../anim/body.js";
import { parseGlb } from "../anim/gltf.js";
import { BUILDS } from "../anim/core.js";
import { readBody, progressed } from "../render/progress.js";
import { loadSky, plainSky } from "../render/assets.js";

// Named here so the bundler can place them.
const models = () => Object.fromEntries(Object.keys(BUILDS).map((n) => [n, {
  url: new URL(`../render/assets/characters/${n}.glb`, import.meta.url).href,
  low: new URL(`../anim/assets/${n}_lod1.glb`, import.meta.url).href,
  skinSet: "characters",
}]));

// Fetched here so that each piece arriving counts as progress. As
// loadModels() does, a build may go without its lighter model.
function fetchModels() {
  const read = async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    return parseGlb(await readBody(res));
  };
  return Object.fromEntries(Object.entries(models()).map(([n, m]) => {
    const low = read(m.low).catch(() => null);
    return [n, { ...m, url: read(m.url), low }];
  }));
}

// The players' models, from anim/body.js's own loader where it has one.
export function playerModels(tools = { readBody, progressed }, from = body) {
  if (typeof from.loadPlayerModels === "function") return from.loadPlayerModels(tools);
  return from.loadModels(fetchModels());
}

// Which sky a look wants: its own address, false for none, or "".
export const skyKey = (look) => (look.skyMap === false ? false : look.skyMap && look.skyMap.url ? String(look.skyMap.url) : "");

// The skies one world has fetched, each once.
export function createSkies(load = loadSky, plain = plainSky) {
  const held = new Map();
  return {
    get(look) {
      const key = skyKey(look);
      if (!held.has(key)) {
        const p = key === false ? Promise.resolve(plain()) : Promise.resolve(key ? load(key) : load());
        held.set(key, p);
        p.catch(() => { if (held.get(key) === p) held.delete(key); });
      }
      return held.get(key);
    },
    clear() { held.clear(); },
  };
}

// Starts on everything a look fetches as soon as the look is known.
// Resolves to { look, own, sky }, where `sky` may reject later.
export async function fetchLook(resolving, { aniso, theme, skies }) {
  const look = await resolving;
  progressed();
  const sky = skies.get(look);
  sky.catch(() => {});
  const own = look.load ? await look.load({ aniso, theme }) : null;
  progressed();
  return { look, own, sky };
}
