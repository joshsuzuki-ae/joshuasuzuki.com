// Midday: a high, near-white sun under fair-weather cloud, with short
// shadows and the whole field in sunlight. Levels are in the sky's units,
// as in LOOK (../lighting.js).
import { LOOK } from "../lighting.js";

export default {
  ...LOOK,
  id: "midday",
  // From the left and a little behind the offense. The end stands ahead
  // are in sun and the sun stays out of the quarterback's forward view.
  yaw: (216 * Math.PI) / 180,
  elev: (56 * Math.PI) / 180,
  sun: 6.9,
  sunColor: [1.0, 0.94, 0.85],
  // Sunflowers (Pure Sky), evened and recolored, packed as SKY in ../assets.js.
  skyMap: { url: new URL("../assets/sky-midday.jpg", import.meta.url).href, range: 4, gamma: 2.4, sunU: 0.6, avg: [0.269, 0.321, 0.441] },
  sky: 1.3,
  skyTint: [1.0, 1.0, 1.0],
  env: 1.35,
  exposure: 0.66,
  haze: 0.0009,
  hazeColor: [0.48, 0.52, 0.58],
  // A high sun puts less light on upright bodies and throws more back up
  // off the turf, so fill and bounce carry more of the players.
  fill: 0.5,
  bounce: [0.14, 0.15, 0.1],
  skyFinish: { gain: 1.4, deep: 0.25, cloud: 0.2, haze: 0.3, warm: 0.08, glow: 0.7, turn: -0.635 },
  tune: { bowl: 0.5, rim: 1, stands: 0.15, standsSun: 0.9 },
  pipe: { bloom: 0.07, ao: 1.15, vignette: 0.26, clarity: 0.42, sharp: 0.5 },
  grade: {
    contrast: 0.44, vib: 0.14, sat: 1.02, green: 0.45, olive: 0.13, teal: 0.0,
    shadow: [-0.006, 0.0, 0.012], high: [0.008, 0.005, -0.002],
    lift: 0.004, toe: 0.12, red: 0.45, blue: 0.25,
  },
};
