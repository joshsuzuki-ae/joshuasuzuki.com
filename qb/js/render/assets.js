import { buildTurf } from "./turf.js";
import { buildStadium, buildSideline } from "./stadium.js";

// Painted assets per theme. The worker paints them; until a theme's assets
// arrive, the renderer keeps drawing the last ones it had. Without worker
// canvas support they're painted here in an idle moment instead.

const small = typeof screen !== "undefined" && Math.min(screen.width, screen.height) < 700;
const PPY = small ? 9 : 12;

let worker = null;
try {
  if (typeof OffscreenCanvas !== "undefined") worker = new Worker(new URL("./paint-worker.js", import.meta.url), { type: "module" });
} catch {
  worker = null;
}

const cache = new Map();
const requested = new Map();
let current = null;
let nextId = 1;
const sideline = { key: null, sprites: null };

function store(key, assets) {
  cache.set(key, assets);
  // Keep the newest two themes.
  while (cache.size > 2) cache.delete(cache.keys().next().value);
  requested.delete(key);
}

function paintHere(theme) {
  const t = buildTurf(theme, PPY);
  const st = buildStadium(theme);
  store(theme.key, { turf: { levels: t.levels, ppy: t.ppy }, stadium: st });
}

if (worker) {
  worker.onmessage = (e) => {
    const { id, error, turf, stadium } = e.data;
    const key = [...requested.entries()].find(([, v]) => v.id === id)?.[0];
    if (!key) return;
    const theme = requested.get(key).theme;
    if (error) {
      worker = null;
      setTimeout(() => paintHere(theme), 0);
      return;
    }
    store(key, { turf, stadium });
  };
  worker.onerror = () => {
    worker = null;
    for (const { theme } of requested.values()) setTimeout(() => paintHere(theme), 0);
  };
}

// Start painting a theme's assets if they aren't ready or on the way.
export function prepareTheme(theme) {
  if (cache.has(theme.key) || requested.has(theme.key)) return;
  const id = nextId++;
  requested.set(theme.key, { id, theme });
  if (worker) worker.postMessage({ id, theme: { ...theme }, ppy: PPY });
  else setTimeout(() => paintHere(theme), 0);
}

// The best assets to draw this theme with right now (possibly the previous
// theme's), or null before anything has been painted.
export function assetsFor(theme) {
  const a = cache.get(theme.key);
  if (a) current = a;
  else prepareTheme(theme);
  if (sideline.key !== `${theme.homeKey}|${theme.awayKey}`) {
    sideline.key = `${theme.homeKey}|${theme.awayKey}`;
    sideline.sprites = buildSideline(theme);
  }
  return current ? { ...current, sprites: sideline.sprites } : null;
}
