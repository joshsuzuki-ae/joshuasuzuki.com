// Every look of the new renderer, by the names GFX_LOOKS in
// js/gameday/policy.js gives out.
//
// A look is the fields of LOOK in ../lighting.js plus any of:
//   id          its name here
//   stageSun    false to tell cameras there is no sun (staging.sun = null)
//   pipe        overrides for the pipeline's settings (bloom, ao, clarity, ...)
//   grade       overrides for GRADE in ../pipeline-grade.js
//   wear        default turf wear
//   rig         overcast and floodlight inputs (../lighting-rig.js)
//   load({ aniso, theme })          async; whatever the look fetches
//   setup({ renderer, scene, settings, theme, loaded, aniso, options })
//               called before anything is built. May return any of the
//               look's fields, such as { hook, build, sun }, merged over it. Give changing uniforms
//               and edits here, in `hook` (see createLighting).
//   build({ renderer, scene, light, parts, theme, snap, loaded, settings, options })
//               called (and awaited) once the parts stand, before shadows
//               are baked and light is captured. May change parts and return
//               { group, hide, update(frame, camera, ctx), quality(level, L), dispose() }.
//               `group` joins the scene; update() runs every frame.
// options holds what the host asked for, such as { precipitation }.
import { LOOK } from "../lighting.js";
import afternoon from "./afternoon.js";
import midday from "./midday.js";
import { venueLook } from "../lighting-venue.js";
import { gfxLook } from "../../../js/gameday/policy.js";

// Entries are looks, or functions that resolve to one, such as
// () => import("../../weather/night.js").then((m) => m.default).
const weather = (name, base) => () => import("../../weather/index.js").then((m) => m.weatherLook(name, base));

export const LOOKS = {
  midday, afternoon,
  "day-wind": weather("day-wind", midday),
  "day-rain": weather("day-rain"),
  "day-snow": weather("day-snow"),
  "dusk-wind": weather("dusk-wind", afternoon),
  "dusk-rain": weather("dusk-rain"),
  "dusk-snow": weather("dusk-snow"),
  night: weather("night"),
  "night-wind": weather("night-wind"),
  "night-rain": weather("night-rain"),
  "night-snow": weather("night-snow"),
};

export const DEFAULT_LOOK = "afternoon";

// The look for a name, a look object, or a theme.
export async function resolveLook(which, theme) {
  let name = typeof which === "string" ? which : which ? which.id || "custom" : gfxLook(theme) || DEFAULT_LOOK;
  let look = which && typeof which === "object" ? which : LOOKS[name];
  if (!look) throw new Error(`gfx: no look "${name}"`);
  if (typeof look === "function") look = (await look(theme)) || {};
  // A look that brings its own light inherits none of the afternoon's finish.
  const under = look.setup && look.stageSun === false ? LOOK : afternoon;
  const whole = { ...under, ...look, id: name };
  // A sky of its own keeps the finish only if it brings one.
  if (look.skyGlsl && look.skyFinish === undefined) delete whole.skyFinish;
  return theme && typeof which !== "object" ? venueLook(whole, theme) || whole : whole;
}

// What tells one theme's choice of look from another's, before loading.
export const lookName = (which, theme) => (typeof which === "string" ? which : which ? which.id || "custom" : gfxLook(theme) || DEFAULT_LOOK);
