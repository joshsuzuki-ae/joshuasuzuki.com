// Shared, lazily unpacked library of baked clips.
import { BUILDS } from "../../rig.js";
import { CATALOG, TAKES } from "./baked.js";
import { mirrorClip } from "./clip.js";
import { unpack } from "./pack.js";
import { refit } from "./refit.js";

export const LIB = Object.fromEntries(CATALOG.map((d) => [d.name, d]));
const cache = new Map();
const scaleOf = (b) => BUILDS[b[0]].scale + BUILDS[b[1]].scale;

// The clip for a build pair and side. Unpacked once, then shared.
export function getClip(name, builds, mirror = false) {
  const key = `${name}|${builds.join("+")}|${mirror ? 1 : 0}`;
  let c = cache.get(key);
  if (c) return c;
  const def = LIB[name];
  if (mirror && !def.socket) c = mirrorClip(getClip(name, builds, false));
  else {
    // Start from the baked pair that shares the most, the tackler first.
    const miss = (b) => (b[0] !== builds[0]) + 2 * (b[1] !== builds[1]);
    const from = [def.builds, ...(def.also || [])].reduce((p, q) => (miss(q) < miss(p) ? q : p));
    if (miss(from)) c = refit(getClip(name, from, mirror), builds);
    else {
      const into = mirror ? mirrorClip(getClip(name, builds, false)) : null, id = from === def.builds ? name : `${name}@${from.join("+")}`;
      c = unpack(name, TAKES[mirror ? `${id}~` : id], def.fps, !!def.loop, into);
      c.builds = from; c.socket = def.socket || null;
    }
  }
  // How much longer this pair's strides are than the authored ones.
  c.size = scaleOf(builds) / scaleOf(def.builds);
  c.mirrored = mirror;
  c.start = c.man.map((D) => ({ x: D[0] + c.travel[0], y: D[1] + c.travel[1] }));
  cache.set(key, c);
  return c;
}

// Unpacks ahead of time so the first contact costs nothing.
export function preload(kind, builds) {
  for (const d of CATALOG) if (!kind || d.kind === kind) for (const m of [false, true]) getClip(d.name, builds || d.builds, m);
}

// What a typical snap needs first: every baked take and linemen blocking
// smaller men.
export function warmUp() {
  preload();
  preload("tackle", ["receiver", "lineman"]);
  preload("block", ["lineman", "receiver"]);
}
