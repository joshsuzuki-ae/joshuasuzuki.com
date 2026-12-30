// The light of every kickoff and weather the game can draw, as plain
// numbers. Clear and windy daylight keep the renderer's own light.
// Levels follow render/lighting.js: `sun` and `banks` are irradiance on a
// surface facing the light, and colors of sky and haze are radiance.

export const TIMES = ["day", "dusk", "night"];
export const KINDS = ["clear", "wind", "rain", "snow"];

const DEG = Math.PI / 180;
// Four banks of floodlights over the long sides. The first casts the
// shadow map; the other three cast softer shadows of their own. Venues
// hang their banks along these directions.
export const BANKS = [[212, 42], [-32, 44], [-146, 46], [34, 46]].map(([yaw, elev]) => ({ yaw: yaw * DEG, elev: elev * DEG }));

// Night under floodlights: the field is the brightest thing in a deep
// blue bowl, the stands fall away upward, and the air over the rim glows.
const NIGHT = {
  night: true,
  yaw: BANKS[0].yaw, elev: BANKS[0].elev,
  sunColor: [0.95, 0.97, 1.0], sun: 2.7, shadow: 0.85, onPlayers: 0.62, lift: 0.05,
  banks: [1.95, 1.45, 1.45], bankShadow: 1.0,
  pool: 0.46,
  env: 1.25, exposure: 0.88, fill: 0.4,
  skyAvg: [0.12, 0.135, 0.17], probeFill: [0.15, 0.165, 0.2],
  skyLook: { pic: "mackerel", zenith: [0.002, 0.005, 0.016], horizon: [0.02, 0.032, 0.075], glow: [0.09, 0.1, 0.14], cloud: 0.6, contrast: 1.6, cloudCol: [0.014, 0.02, 0.04], ground: [0.02, 0.03, 0.02], fall: 3.2, mistTop: 0.08 },
  haze: 0.0014, hazeCol: [0.014, 0.018, 0.03], hazeGlow: 0.025,
  air: { start: 24, beams: 0.5, height: 0 },
  stands: [1.7, 1.8, 2.15], crowd: 1.0, roof: 0.14,
  lamp: 1.5, glow: 1.0, led: 0.8, glass: 1.6, house: 1.7,
  flare: { core: 1, halo: 1.1, streak: 1, beam: 0.4 },
  rim: 1.3,
  vis: { tint: [0.002, 0.003, 0.007], amt: 0.66 },
  lines: 1.25,
  post: { bloom: 0.3, vignette: 0.42, clarity: 0.36 },
  grade: { contrast: 0.44, vib: 0.2, sat: 1.06, green: 0.36, olive: 0.02, teal: 0.07, shadow: [-0.016, -0.002, 0.03], high: [0.012, 0.008, 0.0] },
};

const NIGHT_WIND = {
  ...NIGHT,
  skyLook: { ...NIGHT.skyLook, pic: "gale", turn: 0.75, cloud: 0.9, contrast: 1.5, scud: 0.25, drift: 2.2, cloudCol: [0.012, 0.016, 0.03] },
  flare: { ...NIGHT.flare, beam: 0.45 },
};

const NIGHT_RAIN = {
  ...NIGHT,
  sunColor: [0.9, 0.96, 1.0],
  skyAvg: [0.14, 0.155, 0.19],
  skyLook: { pic: "storm", zenith: [0.008, 0.011, 0.02], horizon: [0.035, 0.042, 0.062], glow: [0.075, 0.08, 0.1], cloud: 0.85, contrast: 1.3, cloudCol: [0.022, 0.026, 0.036], ground: [0.02, 0.025, 0.02], scud: 0.4, fall: 2.8 },
  haze: 0.0034, hazeCol: [0.04, 0.048, 0.066], hazeGlow: 0.06,
  air: { start: 20, beams: 1.2, height: 0 },
  exposure: 0.9, glow: 1.15, onPlayers: 0.56,
  flare: { core: 1, halo: 1.5, streak: 0.8, beam: 1.5 },
  drops: { col: [1.0, 1.08, 1.25], alpha: 0.57, veil: [0.3, 0.34, 0.42, 0.12] },
  sheen: 1.4,
  vis: { tint: NIGHT.vis.tint, amt: 0.68 },
  post: { ...NIGHT.post, bloom: 0.32 },
  grade: { ...NIGHT.grade, contrast: 0.38, shadow: [-0.012, 0.0, 0.022], high: [0.004, 0.006, 0.008] },
};

// Snow throws the floodlight back up, so the whole bowl glows.
const NIGHT_SNOW = {
  ...NIGHT,
  sunColor: [1.0, 0.97, 0.94],
  skyAvg: [0.17, 0.17, 0.19],
  skyLook: { pic: "deck", zenith: [0.035, 0.036, 0.048], horizon: [0.12, 0.11, 0.115], glow: [0.11, 0.095, 0.085], cloud: 0.7, contrast: 1.1, cloudCol: [0.07, 0.068, 0.078], ground: [0.12, 0.12, 0.13], fall: 2.4, mistTop: 0.2 },
  haze: 0.0044, hazeCol: [0.12, 0.118, 0.13], hazeGlow: 0.05,
  air: { start: 20, beams: 0.9, height: 0 },
  bounce: [0.28, 0.29, 0.31],
  exposure: 0.68, glow: 1.1, onPlayers: 0.5, env: 1.0, shadow: 0.85,
  flare: { core: 0.9, halo: 1.6, streak: 0.5, beam: 1.2 },
  drops: { col: [1.6, 1.6, 1.65], alpha: 0.95, veil: [0.4, 0.4, 0.44, 0.16] },
  vis: { tint: NIGHT.vis.tint, amt: 0.68 },
  post: { ...NIGHT.post, bloom: 0.22 },
  grade: { ...NIGHT.grade, contrast: 0.36, shadow: [-0.01, 0.0, 0.02], high: [0.012, 0.006, -0.004] },
};

const OVERCAST = {
  night: false,
  yaw: 150 * DEG, elev: 58 * DEG,
  sunColor: [0.95, 0.97, 1.0], sun: 1.5, shadow: 0.55,
  banks: [0, 0, 0], bankShadow: 0, pool: 0,
  env: 1.25,
  stands: null, crowd: 1.0, roof: 0,
  lamp: 0.9, glow: 0.3, led: 0.9, glass: 1.15, house: 1.2,
  flare: { core: 0.35, halo: 0.5, streak: 0, beam: 0 },
  lines: 1.2,
  vis: { tint: [0.007, 0.01, 0.02], amt: 0.6 },
  post: { bloom: 0.14, vignette: 0.32, clarity: 0.42 },
};

// A storm day: heavy slate cloud, wet saturated color, rain you can see.
const RAIN = {
  ...OVERCAST, exposure: 0.95, fill: 0.32, sun: 1.6, shadow: 0.5,
  sunColor: [0.92, 0.96, 1.0],
  skyAvg: [0.4, 0.45, 0.53],
  skyLook: { pic: "storm", zenith: [0.3, 0.34, 0.41], horizon: [0.55, 0.6, 0.67], warm: [0.62, 0.65, 0.7], glow: [0.12, 0.125, 0.13], cloud: 1, contrast: 1.15, cloudCol: [0.26, 0.29, 0.34], dark: [0.86, 0.93, 1.06], bright: [1.05, 1.03, 1.0], ground: [0.04, 0.06, 0.035], scud: 0.35, rise: 0.6, mistTop: 0.14 },
  haze: 0.003, hazeCol: [0.36, 0.4, 0.47], hazeGlow: 0,
  air: { start: 22, beams: 0, height: 90, scatter: 0.25 },
  drops: { col: [1.1, 1.15, 1.25], alpha: 0.6, veil: [0.5, 0.55, 0.63, 0.2] },
  sheen: 1.4,
  grade: { contrast: 0.42, vib: 0.18, sat: 1.04, green: 0.22, olive: 0.03, teal: 0.04, shadow: [-0.01, 0.0, 0.016], high: [0.0, 0.002, 0.008] },
};

// A snow day: a soft bright deck with gentle form and cool shade.
const SNOW = {
  ...OVERCAST, exposure: 0.76, fill: 0.3, sun: 1.7, shadow: 0.62,
  sunColor: [1.0, 0.98, 0.96],
  skyAvg: [0.5, 0.54, 0.62],
  skyLook: { pic: "deck", zenith: [0.56, 0.62, 0.74], horizon: [0.86, 0.9, 0.97], warm: [0.95, 0.95, 0.97], glow: [0.14, 0.13, 0.12], cloud: 0.9, contrast: 0.85, cloudCol: [0.6, 0.64, 0.72], dark: [0.9, 0.95, 1.05], bright: [1.04, 1.01, 0.98], ground: [0.3, 0.31, 0.32], mistTop: 0.2 },
  haze: 0.0038, hazeCol: [0.7, 0.75, 0.84], hazeGlow: 0,
  air: { start: 22, beams: 0, height: 120, scatter: 0.2 },
  bounce: [0.3, 0.31, 0.34],
  drops: { col: [2.1, 2.15, 2.25], alpha: 0.95, veil: [0.95, 1.0, 1.1, 0.22] },
  vis: { tint: [0.007, 0.01, 0.02], amt: 0.62 },
  post: { bloom: 0.12, vignette: 0.3, clarity: 0.42 },
  grade: { contrast: 0.36, vib: 0.14, sat: 1.04, green: 0.2, olive: 0.02, teal: 0.03, shadow: [-0.012, -0.002, 0.02], high: [0.008, 0.004, -0.002] },
};

// Dusk in the wet: the last warm light under a cooling deck, with the
// floodlights already carrying the field.
const DUSK = {
  yaw: 125 * DEG, elev: 34 * DEG,
  lamp: 1.3, glow: 0.7, led: 0.85, glass: 1.5, house: 1.6, roof: 0.1,
  flare: { core: 0.7, halo: 0.9, streak: 0.4, beam: 0.3 },
};

const DUSK_RAIN = {
  ...RAIN, ...DUSK,
  sun: 2.3, shadow: 0.7, sunColor: [1.0, 0.93, 0.88], exposure: 1.05, fill: 0.55, env: 1.4,
  probeFill: [0.1, 0.1, 0.12],
  skyAvg: [0.28, 0.3, 0.38],
  skyLook: { pic: "storm", turn: 0.3, sunYaw: 120 * DEG, sunElev: 8 * DEG, zenith: [0.11, 0.14, 0.23], horizon: [0.3, 0.3, 0.38], warm: [0.75, 0.45, 0.3], glow: [0.35, 0.18, 0.08], band: [0.3, 0.14, 0.06], bandFall: 5, cloud: 1, contrast: 1.2, cloudCol: [0.13, 0.14, 0.2], dark: [0.85, 0.92, 1.1], bright: [1.12, 1.0, 0.9], ground: [0.03, 0.04, 0.025], scud: 0.3, rise: 0.55, mistTop: 0.1 },
  haze: 0.003, hazeCol: [0.24, 0.24, 0.3],
  air: { start: 22, beams: 0.3, height: 90, scatter: 0.5 },
  drops: { col: [0.95, 0.95, 1.05], alpha: 0.5, veil: [0.36, 0.35, 0.42, 0.18] },
  post: { bloom: 0.2, vignette: 0.36, clarity: 0.38 },
  grade: { ...RAIN.grade, shadow: [-0.012, -0.002, 0.022], high: [0.02, 0.008, -0.01] },
};

const DUSK_SNOW = {
  ...SNOW, ...DUSK,
  sun: 1.9, shadow: 0.7, sunColor: [1.0, 0.92, 0.88], exposure: 0.92, fill: 0.45,
  skyAvg: [0.32, 0.33, 0.43],
  skyLook: { pic: "deck", sunYaw: 120 * DEG, sunElev: 10 * DEG, zenith: [0.24, 0.28, 0.44], horizon: [0.55, 0.5, 0.6], warm: [1.0, 0.66, 0.52], glow: [0.3, 0.16, 0.1], band: [0.25, 0.11, 0.07], bandFall: 4.5, cloud: 0.9, contrast: 1.0, cloudCol: [0.35, 0.35, 0.45], dark: [0.88, 0.92, 1.1], bright: [1.1, 1.0, 0.94], ground: [0.2, 0.2, 0.22], mistTop: 0.16 },
  haze: 0.0038, hazeCol: [0.46, 0.45, 0.56],
  air: { start: 22, beams: 0.3, height: 120, scatter: 0.4 },
  bounce: [0.24, 0.24, 0.28],
  drops: { col: [1.6, 1.55, 1.6], alpha: 0.95, veil: [0.7, 0.66, 0.78, 0.2] },
  post: { bloom: 0.18, vignette: 0.34, clarity: 0.38 },
  grade: { ...SNOW.grade, shadow: [-0.012, -0.004, 0.024], high: [0.02, 0.008, -0.008] },
};

const TABLE = {
  "night-clear": NIGHT, "night-wind": NIGHT_WIND, "night-rain": NIGHT_RAIN, "night-snow": NIGHT_SNOW,
  "day-rain": RAIN, "day-snow": SNOW, "dusk-rain": DUSK_RAIN, "dusk-snow": DUSK_SNOW,
};

// The weather behind one of this folder's looks, or null.
// "night", "night-wind", "day-rain", "dusk-snow" and so on.
export function weatherFor(name) {
  const [time, kind = "clear"] = String(name).split("-");
  if (!TIMES.includes(time) || !KINDS.includes(kind)) return null;
  const rain = kind === "rain", snow = kind === "snow", key = `${time}-${kind}`;
  if (!rain && !snow && time !== "night") return kind === "wind" ? { key: name, time, kind, relit: false, skyLook: { pic: "gale", drift: 2.5, turn: time === "dusk" ? 0.5 : 0.42 } } : null;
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
  return out;
}
