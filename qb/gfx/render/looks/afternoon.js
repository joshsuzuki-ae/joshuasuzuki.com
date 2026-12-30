// Late afternoon: the light the renderer was tuned in.
import { LOOK } from "../lighting.js";
import { finishExt } from "../lighting-finish.js";

const D = Math.PI / 180;

export default {
  ...LOOK,
  id: "afternoon",
  // A raking side light from the left, a little ahead of the offense, so
  // shadows fall across the field in view. The stadium casts from higher
  // up to keep most of the field in sun.
  yaw: 168 * D,
  elev: 43 * D,
  shadeElev: 51 * D,
  shadeClear: 0.75,
  sun: 7.33,
  sunColor: [1.0, 0.76, 0.53],
  env: 1.3,
  exposure: 0.73,
  fill: 0.4,
  haze: 0.0011,
  hazeColor: [0.6, 0.52, 0.45],
  // Kloofendal 48d Partly Cloudy (Pure Sky), evened and recolored, packed as SKY in ../assets.js.
  skyMap: { url: new URL("../assets/sky-afternoon.jpg", import.meta.url).href, range: 4, gamma: 2.4, sunU: 0.595, avg: [0.294, 0.315, 0.425] },
  skyFinish: { gain: 1.4, deep: 0.15, cloud: 0.2, haze: 0.25, warm: 0.3, glow: 1, gold: 0.85, halo: 1, rich: 0.9, turn: 7 * D },
  // `finish` shapes bodies lit from behind the camera (../lighting-finish.js).
  tune: { bowl: 0.55, rim: 1.4, stands: 2.2, standsSun: 0.95, form: 1.6, standsWarm: 0.4, feet: 1.3, wrap: 0.8, bodySun: 1.2, bodyAmb: 1.05, crowd: 1.1, ends: 0.8, lean: 0.5, model: 0.9, bodyWarm: 0.12, fieldSun: 1.03, fieldAmb: 0.82, finish: 1 },
  extend: finishExt,
  pipe: { bloom: 0.075, ao: 1.25, vignette: 0.3, clarity: 0.45, sharp: 0.5, local: 0.12, adapt: 0.3 },
  grade: {
    contrast: 0.54, vib: 0.13, sat: 0.99, green: 0.55, olive: 0.07, teal: 0.04,
    shadow: [-0.012, 0.0, 0.02], high: [0.046, 0.018, -0.038], mid: [0.011, 0.003, -0.011], reach: 0.55, spare: 0.8, clean: 0.6,
    lift: 0.004, toe: 0.05, red: 0.45, blue: 0,
  },
};
