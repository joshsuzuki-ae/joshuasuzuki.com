// More things weather draws in a built world. Each maker takes
//   ctx = { L, W, uniforms, renderer, scene, light, parts, stadium, venue,
//           theme, noise, precipitation, rigged, fixtures, base }
// where `venue` is the kind the stadium built (null for the older bowl),
// `fixtures` the floodlights found (lamps.js) and `precipitation` false in
// QB1. It returns null or
//   { object, hide = true, update(frame, camera, ctx, wind), quality(level), dispose() }.
// `object` joins the weather group. Without `dispose`, its geometry and
// materials are freed. Mark static geometry freeAfterUpload. Tests build
// with a stand-in renderer and bare parts, so guard what may be missing.
import * as wind from "./wind.js";
import * as rain from "./fall-rain.js";
import * as snow from "./fall-snow.js";
import * as splash from "./fall-splash.js";
import * as lamps from "./lamps.js";
import * as cloth from "./cloth.js";
import * as cross from "./cross.js";

export const EFFECTS = [wind, rain, snow, splash, lamps, cloth, cross];

export function createEffects(makers, ctx, group, hide, owned) {
  const made = [];
  for (const make of makers) {
    const e = make && make(ctx);
    if (!e) continue;
    made.push(e);
    if (e.object) {
      group.add(e.object);
      if (e.hide !== false) hide.push(e.object);
    }
    owned.push({
      dispose() {
        if (e.dispose) return e.dispose();
        if (e.object) e.object.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
      },
    });
  }
  return {
    update(frame, camera, c, wind) { for (const e of made) if (e.update) e.update(frame, camera, c, wind); },
    quality(level) { for (const e of made) if (e.quality) e.quality(level); },
  };
}
