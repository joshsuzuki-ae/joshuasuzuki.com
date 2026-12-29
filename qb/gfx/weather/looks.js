// The light of every kickoff and weather the game can draw, as plain
// numbers. Clear and windy daylight keep the renderer's own look.
// Levels follow render/lighting.js: `sun` and `banks` are irradiance on a
// surface facing the light, and colors of sky and haze are radiance.

export const TIMES = ["day", "dusk", "night"];
export const KINDS = ["clear", "wind", "rain", "snow"];

const DEG = Math.PI / 180;
// Four banks of floodlights over the long sides. The first casts the
// shadow map; the other three cast softer shadows of their own.
export const BANKS = [[212, 42], [-32, 44], [-146, 46], [34, 46]].map(([yaw, elev]) => ({ yaw: yaw * DEG, elev: elev * DEG }));

const NIGHT = {
  night: true,
  yaw: BANKS[0].yaw, elev: BANKS[0].elev,
  sunColor: [0.93, 0.97, 1.0], sun: 2.7, shadow: 0.85, onPlayers: 0.68, lift: 0.05,
  banks: [1.7, 1.15, 1.15], bankShadow: 1.05,
  pool: 0.3,
  env: 1.3, exposure: 0.86, fill: 0.4,
  skyAvg: [0.13, 0.14, 0.17], probeFill: [0.16, 0.17, 0.2],
  skyLook: { zenith: [0.004, 0.007, 0.018], horizon: [0.02, 0.028, 0.05], glow: [0.06, 0.065, 0.08], cloud: 0.7, cloudCol: [0.022, 0.024, 0.032], ground: [0.02, 0.03, 0.02] },
  haze: 0.0016, hazeCol: [0.018, 0.021, 0.03], hazeGlow: 0.02,
  stands: [1.9, 1.95, 2.1], crowd: 1.0, roof: 0.35,
  lamp: 3.2, glow: 1.0, led: 0.8, glass: 1.5, house: 1.6,
  rim: 0.8,
  vis: { tint: [0.002, 0.003, 0.007], amt: 0.66 },
  lines: 1.25,
  post: { bloom: 0.3, vignette: 0.36, clarity: 0.28 },
  grade: { contrast: 0.32, vib: 0.14, sat: 1.04, green: 0.3, olive: 0.02, teal: 0.04, shadow: [-0.008, 0.0, 0.016], high: [0.004, 0.004, 0.004] },
};

const OVERCAST = {
  night: false,
  yaw: 150 * DEG, elev: 58 * DEG,
  sunColor: [0.95, 0.97, 1.0], sun: 1.5, shadow: 0.55,
  banks: [0, 0, 0], bankShadow: 0, pool: 0,
  env: 1.25,
  stands: null, crowd: 1.0, roof: 0,
  lamp: 1.3, glow: 0.45, led: 0.9, glass: 1.15, house: 1.2,
  rim: 0.5, lines: 1.2,
  vis: null,
  post: { bloom: 0.14, vignette: 0.3, clarity: 0.4 },
};

const RAIN = {
  ...OVERCAST, exposure: 0.9, fill: 0.3,
  skyAvg: [0.46, 0.5, 0.56],
  skyLook: { zenith: [0.5, 0.55, 0.63], horizon: [0.62, 0.66, 0.72], glow: [0.1, 0.1, 0.1], cloud: 0.9, cloudCol: [0.24, 0.27, 0.32], ground: [0.04, 0.06, 0.035] },
  haze: 0.0036, hazeCol: [0.4, 0.44, 0.5], hazeGlow: 0,
  grade: { contrast: 0.36, vib: 0.12, sat: 1.0, green: 0.25, olive: 0.02, teal: 0.03, shadow: [-0.006, 0.0, 0.012], high: [0.0, 0.0, 0.006] },
};
const SNOW = {
  ...OVERCAST, exposure: 0.74, fill: 0.3, sun: 1.4,
  skyAvg: [0.55, 0.58, 0.63],
  skyLook: { zenith: [0.66, 0.71, 0.8], horizon: [0.86, 0.89, 0.94], glow: [0.08, 0.08, 0.08], cloud: 0.6, cloudCol: [0.5, 0.54, 0.62], ground: [0.3, 0.31, 0.32] },
  haze: 0.0048, hazeCol: [0.72, 0.76, 0.83], hazeGlow: 0,
  bounce: [0.3, 0.31, 0.33],
  vis: { tint: [0.007, 0.01, 0.02], amt: 0.62 },
  post: { bloom: 0.12, vignette: 0.3, clarity: 0.4 },
  grade: { contrast: 0.3, vib: 0.1, sat: 1.02, green: 0.2, olive: 0.02, teal: 0.03, shadow: [-0.008, 0.0, 0.014], high: [0.004, 0.002, 0.0] },
};

const scale = (c, k) => c.map((v, i) => v * (Array.isArray(k) ? k[i] : k));

// Late in the afternoon the cloud deck is dimmer and warmer toward the
// sun's side, and the floodlights count for more.
function late(L) {
  const k = [0.7, 0.63, 0.6], s = L.skyLook;
  return {
    ...L, sun: L.sun * 0.85, sunColor: [1.0, 0.93, 0.86], elev: 46 * DEG,
    skyAvg: scale(L.skyAvg, k), hazeCol: scale(L.hazeCol, [0.78, 0.68, 0.64]),
    skyLook: { ...s, zenith: scale(s.zenith, [0.6, 0.6, 0.66]), horizon: scale(s.horizon, [0.86, 0.72, 0.64]), glow: [0.3, 0.18, 0.1], cloudCol: scale(s.cloudCol, [0.66, 0.62, 0.66]), ground: scale(s.ground, k) },
    exposure: L.exposure * 1.3, lamp: 1.9, glow: 0.7, led: 0.8, glass: 1.2,
    grade: { ...L.grade, high: [0.016, 0.006, -0.008] },
  };
}

function wetNight(kind) {
  const snow = kind === "snow", N = NIGHT;
  return {
    ...N,
    skyAvg: [0.16, 0.165, 0.19],
    skyLook: snow
      ? { zenith: [0.03, 0.032, 0.04], horizon: [0.1, 0.098, 0.105], glow: [0.08, 0.075, 0.075], cloud: 0.5, cloudCol: [0.07, 0.07, 0.078], ground: [0.12, 0.12, 0.13] }
      : { zenith: [0.01, 0.012, 0.018], horizon: [0.04, 0.043, 0.055], glow: [0.07, 0.07, 0.08], cloud: 0.7, cloudCol: [0.03, 0.03, 0.034], ground: [0.02, 0.025, 0.02] },
    haze: snow ? 0.0052 : 0.004, hazeCol: snow ? [0.13, 0.135, 0.155] : [0.06, 0.066, 0.082], hazeGlow: 0.05,
    bounce: snow ? [0.28, 0.29, 0.31] : undefined,
    exposure: snow ? 0.68 : 0.88, glow: 1.2, onPlayers: snow ? 0.55 : 0.6, env: snow ? 1.0 : 1.3,
    vis: { tint: N.vis.tint, amt: 0.68 },
    post: { ...N.post, bloom: snow ? 0.24 : 0.34 },
  };
}

export const NAME = (time, kind) => (kind === "clear" ? time : `${time}-${kind}`);

// The weather behind one of this folder's looks, or null.
// "night", "night-wind", "day-rain", "dusk-snow" and so on.
export function weatherFor(name) {
  const [time, kind = "clear"] = String(name).split("-");
  if (!TIMES.includes(time) || !KINDS.includes(kind)) return null;
  const rain = kind === "rain", snow = kind === "snow";
  if (!rain && !snow && time !== "night") return kind === "wind" ? { key: name, time, kind, relit: false } : null;
  const W = snow ? SNOW : RAIN;
  const L = time === "night" ? (rain || snow ? wetNight(kind) : NIGHT) : time === "dusk" ? late(W) : W;
  return { ...L, key: `${time}-${rain || snow ? kind : "clear"}`, time, kind, relit: true, rain, snow, cross: L.night };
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
