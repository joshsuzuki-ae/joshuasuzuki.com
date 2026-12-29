// Puts another turf into a running prototype world, for side-by-side views
// from the same frame. ?turf=proto|hybrid|pom|... and &tier=high|medium|low
import { createTurf } from "./turf.js";

export async function swapTurf(world, theme, name, tier, share = 1) {
  const parts = await world.ready;
  parts.turfs ||= { proto: parts.turf };
  const key = `${name}:${tier || ""}`;
  if (name !== "proto" && !parts.turfs[key]) {
    const g = parts.turfs.proto.mesh.geometry.parameters;
    const t = createTurf({ light: parts.light, assets: parts.assets, theme, aniso: 16, bounds: { w: g.width, h: g.height }, technique: name, tier: tier || undefined });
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
