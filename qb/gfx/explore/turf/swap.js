// Puts another turf into a running prototype world, for side-by-side views
// from the same frame. ?turf=proto|sward|worn|flat|... and &tier=high|medium|low
import { createTurf, TECHNIQUES, WEAR } from "./turf.js";

export const makers = {};
export function options(name = "sward", wear) {
  if (makers[name]) return { make: makers[name], technique: undefined, wear };
  if (!TECHNIQUES[name] && name in WEAR) return { make: createTurf, technique: undefined, wear: name };
  return { make: createTurf, technique: TECHNIQUES[name] ? name : undefined, wear };
}

export async function swapTurf(world, theme, name = "sward", tier, share = 1) {
  const parts = await world.ready;
  parts.turfs ||= { proto: parts.turf };
  const key = `${name}:${tier || ""}`;
  if (name !== "proto" && !parts.turfs[key]) {
    const g = parts.turfs.proto.mesh.geometry.parameters;
    const { make, ...o } = options(name);
    const t = make({ light: parts.light, assets: parts.assets, theme, aniso: 16, bounds: { w: g.width, h: g.height }, ...o, tier: tier || undefined });
    await t.ready;
    parts.turfs[key] = t;
  }
  const next = parts.turfs[name === "proto" ? "proto" : key];
  if (next.quality) next.quality(share);
  world.scene.remove(parts.turf.mesh);
  world.scene.add(next.mesh);
  parts.turf = next;
  return next;
}
