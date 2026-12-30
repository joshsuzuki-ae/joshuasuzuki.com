// Midday: a high, near-white sun under fair-weather cloud, with crisp
// shadows and the whole field in sunlight. Levels are in the sky's units,
// as in LOOK (../lighting.js).
import { LOOK } from "../lighting.js";
import { middayExt } from "../lighting-midday.js";

const D = Math.PI / 180;

export default {
  ...LOOK,
  id: "midday",
  // From the left, so shadows fall across the field in view. The stadium
  // casts from higher up to keep the whole field in sun.
  yaw: 188 * D,
  elev: 50 * D,
  shadeElev: 60 * D,
  shadeClear: 0.98,
  sun: 7.96,
  sunColor: [1.0, 0.95, 0.87],
  // Sunflowers (Pure Sky), evened and recolored, packed as SKY in ../assets.js.
  skyMap: { url: new URL("../assets/sky-midday.jpg", import.meta.url).href, range: 4, gamma: 2.4, sunU: 0.6, avg: [0.263, 0.319, 0.476] },
  sky: 1.3,
  skyTint: [1.0, 1.0, 1.0],
  env: 1.35,
  exposure: 0.77,
  haze: 0.0008,
  hazeColor: [0.5, 0.55, 0.62],
  // A high sun puts less light on upright bodies and throws more back up
  // off the turf, so fill and bounce carry more of the players.
  fill: 0.55,
  bounce: [0.15, 0.16, 0.11],
  // Turned so separate cumulus stand over the scoreboard downfield.
  skyFinish: { gain: 1.55, deep: 0.1, cloud: 0.15, haze: 0.2, warm: 0.12, glow: 0.8, halo: 0.6, rich: 0.25, turn: 44 * D },
  // Shade in the stands is lifted all round the bowl, and the turf takes
  // a little less sun than the players, who stand off it.
  tune: { bowl: 0.6, rim: 1.1, stands: 2.5, standsSun: 1.05, form: 1.4, standsWarm: 0.4, feet: 1.2, wrap: 0.9, bodySun: 1.2, bodyAmb: 1.05, crowd: 1.2, ends: 0.5, lean: 0.1, model: 0.9, bodyWarm: 0.15, fieldSun: 0.84, fieldAmb: 1.1 },
  // Held highlights on kit and opened shadows on the turf.
  extend: middayExt,
  midday: { hold: 0.18, knee: 0.42, room: 0.4, carve: 0.25, side: 0.25, shade: 0.12, stripe: 0.72, calm: 0.06, warm: 0.1, cool: 0.25, touch: 0.7, spec: 0.85 },
  pipe: { bloom: 0.07, ao: 1.0, vignette: 0.2, clarity: 0.45, sharp: 0.5, local: 0.35 },
  grade: {
    contrast: 0.56, vib: 0.14, sat: 1.03, green: 0.42, olive: 0.07, teal: 0.06,
    shadow: [-0.01, 0.0, 0.016], high: [0.016, 0.008, -0.01], reach: 0.3, spare: 0.7,
    lift: 0.004, toe: 0.15, red: 0.6, blue: 0.15, gain: 0.99,
  },
};
