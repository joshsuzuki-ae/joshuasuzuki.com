// Late afternoon: the light the renderer was tuned in.
import { LOOK } from "../lighting.js";

export default {
  ...LOOK,
  id: "afternoon",
  // Kloofendal 48d Partly Cloudy (Pure Sky), evened and recolored, packed as SKY in ../assets.js.
  skyMap: { url: new URL("../assets/sky-afternoon.jpg", import.meta.url).href, range: 4, gamma: 2.4, sunU: 0.595, avg: [0.294, 0.315, 0.425] },
  skyFinish: { gain: 1.45, deep: 0.2, cloud: 0.2, haze: 0.35, warm: 0.4, glow: 1, turn: 0.5 },
  tune: { bowl: 0.5, rim: 1, stands: 0.15, standsSun: 0.85 },
  pipe: { bloom: 0.08, ao: 1.15, vignette: 0.3, clarity: 0.4, sharp: 0.5 },
  grade: {
    contrast: 0.45, vib: 0.1, sat: 0.98, green: 0.55, olive: 0.08, teal: 0.02,
    shadow: [-0.01, 0.0, 0.018], high: [0.032, 0.014, -0.028],
    lift: 0.004, toe: 0.12, red: 0.6, blue: 0.25,
  },
};
