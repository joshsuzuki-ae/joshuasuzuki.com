// The light of every kickoff and weather the game can draw, as plain
// numbers. Clear and windy daylight keep the renderer's own light.
// Levels follow render/lighting.js: `sun` and `banks` are irradiance on a
// surface facing the light, and colors of sky and haze are radiance.
//
// Each group of looks lives in a file of its own (look-*.js, wind.js).
// Fields of a look:
//   yaw, elev, sun, sunColor, shadow   the key light and its shadow's strength
//   banks, bankShadow, pool, onPlayers, rim, lift   the other floodlights
//   env, exposure, fill, skyAvg, probeFill, bounce   ambient light and exposure
//   skyLook        the sky (sky.js)
//   haze, hazeCol, hazeGlow, air   the air (air.js); air.most caps its cover
//   stands, crowd  floodlight spilling into the stands
//   lamp, glow, led, glass, house, roof, flare   lamps and lit surfaces
//   drops          falling rain or snow (fall.js)
//   vis, post, grade   QB1's vision cone, the pipeline and the grade
// Optional:
//   inputs         overrides for specFor() in spec.js (glow, mirror, flood, ...)
//   rig            overrides for rigFor() in spec.js
//   fields         more fields for render/lighting.js
//   venues         { <venue kind or home team>: fields } laid over the look
//                  in that venue (venues.js); nested objects merge one deep
import * as night from "./look-night.js";
import * as nightWet from "./look-night-wet.js";
import * as dayRain from "./look-day-rain.js";
import * as daySnow from "./look-day-snow.js";
import * as dusk from "./look-dusk.js";
import * as wind from "./look-wind.js";

export const TIMES = ["day", "dusk", "night"];
export const KINDS = ["clear", "wind", "rain", "snow"];

const DEG = Math.PI / 180;
// Four banks of floodlights, one over each corner. The first casts the
// shadow map; the other three cast softer shadows of their own. Venues
// hang their banks along these directions.
export const BANKS = [[212, 42], [-32, 44], [146, 46], [34, 46]].map(([yaw, elev]) => ({ yaw: yaw * DEG, elev: elev * DEG }));

const GROUPS = [night, nightWet, dayRain, daySnow, dusk, wind];
const TABLE = {}, GROUP = {};
for (const g of GROUPS) for (const [k, L] of Object.entries(g.looks)) { TABLE[k] = L; GROUP[k] = g; }

// The file's own sky, air and effect hooks for a look.
export const groupOf = (L) => GROUP[L.key] || GROUP[`${L.time}-${L.kind}`] || {};

// The weather behind one of this folder's looks, or null.
// "night", "night-wind", "day-rain", "dusk-snow" and so on.
export function weatherFor(name) {
  const [time, kind = "clear"] = String(name).split("-");
  if (!TIMES.includes(time) || !KINDS.includes(kind)) return null;
  const rain = kind === "rain", snow = kind === "snow", key = `${time}-${kind}`;
  if (!rain && !snow && time !== "night") return kind === "wind" ? { ...TABLE[key], key: name, time, kind, relit: false } : null;
  const L = TABLE[key];
  return { ...L, key, time, kind, relit: true, rain, snow, cross: L.night };
}

// The fields of a look (render/looks/index.js) that are plain numbers.
export function fieldsFor(L, skyAvg) {
  const bounce = L.bounce || (L.night ? [0.06, 0.085, 0.05] : [0.05, 0.065, 0.035]);
  const perSun = (L.sun * Math.sin(L.elev)) / Math.PI;
  const out = {
    yaw: L.yaw, elev: L.elev, sun: L.sun, sunColor: L.sunColor,
    // Floodlight and cloud both light the field from all around,
    // so replays need not favor one side.
    stageSun: false,
    sky: 1, skyTint: L.skyAvg.map((v, i) => v / skyAvg[i]),
    // Solves for the color that the mix in createLighting() turns into ours.
    hazeColor: L.hazeCol.map((v, i) => v + ((v - L.skyAvg[i]) * 0.45) / 0.55),
    hazeScatter: 0,
    bounce: bounce.map((v, i) => v / (L.sunColor[i] * perSun)),
    env: L.env, exposure: L.exposure, haze: L.haze, fill: L.fill,
    pipe: { ...L.post }, grade: { ...L.grade },
  };
  if (L.vis) out.vision = { tint: L.vis.tint, amount: L.vis.amt };
  if (L.snow) out.overlay = { snow: true };
  return { ...out, ...L.fields };
}
