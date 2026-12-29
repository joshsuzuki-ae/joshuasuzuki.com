import { bake } from "./bake.js";
import { mirrorClip } from "./clip.js";
import { LIB } from "./library.js";

const cache = new Map();

// Each clip is baked once per build pair and side, then shared.
export function getClip(name, builds, mirror = false) {
  const key = `${name}|${builds[0]}|${builds[1]}|${mirror ? 1 : 0}`;
  let c = cache.get(key);
  if (!c) {
    const def = LIB[name];
    if (mirror && !def.ball) {
      const src = getClip(name, builds, false);
      c = mirrorClip(src);
      c.start = src.start.map((s) => ({ x: s.x, y: -s.y, yaw: -s.yaw }));
      c.mirrored = true;
    } else c = bake(def, builds, mirror);
    cache.set(key, c);
  }
  return c;
}

// Bakes ahead of time so the first contact costs nothing.
export function prebake(kind, builds) {
  for (const d of Object.values(LIB)) if (!kind || d.kind === kind) for (const m of [false, true]) getClip(d.name, builds || d.builds, m);
}
