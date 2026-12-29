// Midday: a higher, whiter sun.
import { LOOK } from "../lighting.js";

export default {
  ...LOOK,
  id: "midday",
  yaw: (150 * Math.PI) / 180,
  elev: (62 * Math.PI) / 180,
  sun: 6.4,
  sunColor: [1.0, 0.95, 0.88],
  sky: 1.15,
  skyTint: [0.95, 1.0, 1.08],
  env: 1.4,
  exposure: 0.66,
  haze: 0.0008,
  fill: 0.34,
  skyWarm: 0.15,
  glare: 0.8,
  grade: { shadow: [-0.008, 0.0, 0.016], high: [0.01, 0.006, -0.006] },
};
