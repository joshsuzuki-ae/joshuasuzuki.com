// Which takes are used, and each performer's neutral torso lean.
import fs from "node:fs";
import { readBvh } from "./bvh.mjs";
import { retarget } from "./retarget.mjs";

// Standing lean by subject, degrees (measured on still frames).
const NEUTRAL = { "09": -4, 16: -8, 35: -8, 102: 0, 127: 0, 128: 0, 141: -3, 143: -11, Male1: -5, Male2: 3, 38: -4, 76: 0, 136: 0 };
export const SRC = process.env.MOCAP || "/tmp/mocap";
const cache = new Map();
export function sourceName(id) { return id.startsWith("Male") ? `ACCAD ${id}` : `CMU ${id}`; }
export function rawTake(ctx, id) {
  let f;
  if (id.startsWith("Male")) f = `${SRC}/accad/` + fs.readdirSync(`${SRC}/accad`).find((n) => n === id + ".bvh" || n.startsWith(id + "_"));
  else f = `${SRC}/cmu/${id}.bvh`;
  return readBvh(f, ctx.rig.legs[0].reach).frames;
}
export function take(ctx, id) {
  if (!cache.has(id)) {
    const sub = id.split("_")[0];
    let F = rawTake(ctx, id);
    F = F.slice(2, -2);
    cache.set(id, retarget(ctx, F, { neutral: ((NEUTRAL[sub] || 0) * Math.PI) / 180 }));
  }
  return cache.get(id);
}
