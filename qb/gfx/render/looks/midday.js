// Midday: a high, near-white sun under a mostly clear sky, with short
// shadows and the whole field in sunlight. Levels are in the sky's units,
// as in LOOK (../lighting.js).
import { LOOK } from "../lighting.js";

export default {
  ...LOOK,
  id: "midday",
  // From the left and a little behind the offense. Both sides of a play
  // that face the camera take light, the end stands ahead catch some sun,
  // and the sun stays out of the quarterback's forward view.
  yaw: (200 * Math.PI) / 180,
  elev: (60 * Math.PI) / 180,
  sun: 6.8,
  sunColor: [1.0, 0.94, 0.85],
  // Kloppenheim 05 (Pure Sky), packed as SKY in ../assets.js.
  skyMap: { url: new URL("../assets/sky-midday.jpg", import.meta.url).href, range: 3, gamma: 2.4, sunU: 0.6, avg: [0.229, 0.322, 0.542] },
  sky: 1.3,
  skyTint: [1.06, 1.0, 0.95],
  skyWarm: 0.1,
  glare: 0.6,
  env: 1.35,
  exposure: 0.68,
  haze: 0.0008,
  hazeColor: [0.48, 0.51, 0.55],
  // A high sun puts less light on upright bodies and throws more back up
  // off the turf, so fill and bounce carry more of the players.
  fill: 0.52,
  bounce: [0.14, 0.15, 0.1],
  pipe: { bloom: 0.07, vignette: 0.24, clarity: 0.4 },
  grade: {
    contrast: 0.42, vib: 0.14, green: 0.45, olive: 0.13, teal: 0.0,
    shadow: [-0.006, 0.0, 0.012], high: [0.008, 0.005, -0.002],
    lift: 0.004,
  },
};
