// Seeded RNG so a daily set of snaps is identical for everyone and tests are deterministic.

import { cos, log } from "./math.js";

export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function createRng(seed) {
  return streamAt((typeof seed === "string" ? hashString(seed) : seed >>> 0) || 1);
}

// Where each stream stands, so a snap's state can be copied or compared
// (oracle-replay.js). Kept off the stream itself.
const stands = new WeakMap();
export const rngStands = (rng) => (stands.has(rng) ? stands.get(rng)() : undefined);
export const copyRng = (rng) => (stands.has(rng) ? streamAt(stands.get(rng)()) : null);

function streamAt(s) {
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng = {
    next,
    range: (a, b) => a + (b - a) * next(),
    int: (a, b) => Math.floor(a + (b - a + 1) * next()),
    chance: (p) => next() < p,
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    gauss: (mean = 0, sd = 1) => {
      const u = Math.max(next(), 1e-9);
      const v = next();
      return mean + sd * Math.sqrt(-2 * log(u)) * cos(2 * Math.PI * v);
    },
    weighted: (entries) => {
      const total = entries.reduce((acc, [, w]) => acc + w, 0);
      let r = next() * total;
      for (const [value, w] of entries) {
        r -= w;
        if (r <= 0) return value;
      }
      return entries[entries.length - 1][0];
    },
    fork: (label) => createRng(hashString(`${s}:${label}`)),
  };
  stands.set(rng, () => s);
  return rng;
}
