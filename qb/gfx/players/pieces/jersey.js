// The jersey: cut, folds, seams and trim. See ../hooks.js for what a piece may do.
// The folds, pad edges and seams are baked into the kit tile by
// scripts/qb-players-pack/pieces/jersey.py, which tags each jersey material.
import { lum } from "../util.js";

// Tags 1-3 are the jersey of each body, 4-6 its trim. vPl3.w holds how dark
// the cloth is, where shading in the color alone hardly shows.
const MINE = "vPl3.z > 0.5 && vPl3.z < 9.5";
// A pack built without the packer half gets no code.
const when = (glsl) => (c) => (c.head && c.head.mats && c.head.mats.some((m) => m.jersey) ? glsl : "");

export default {
  name: "jersey",
  paint(row, m) {
    if (!m.jersey) return row;
    const r = row.slice();
    r[14] = m.jersey;
    r[15] = 1 - Math.min(1, Math.max(0, (lum(r) - 0.03) / 0.25));
    return r;
  },
  add: {
    gear: when(`if (${MINE}) {
  // Dark cloth shows its folds through the light on them.
  plN *= 1.0 + 0.2 * vPl3.w * uPlQ.x;
  // The gathers over the belt crowd and cross, most on the lineman. Easing
  // their baked shade and relief there keeps them from reading as smudges.
  float jerseyHeavy = step(2.0, mod(vPl3.z - 0.5, 3.0));
  float jerseyUp = vPlRest.y - mix(1.231, 1.209, jerseyHeavy);
  float jerseyLow = (1.0 - smoothstep(mix(0.025, 0.04, jerseyHeavy), mix(0.1, 0.12, jerseyHeavy), jerseyUp)) * mix(0.8, 1.0, jerseyHeavy);
  // The thin shade right at the tuck stays.
  float jerseyBand = jerseyLow * smoothstep(0.0, 0.025, jerseyUp);
  shade = mix(shade, max(shade, 0.9), 0.85 * jerseyBand);
  plOcc = mix(plOcc, max(plOcc, 0.95), 0.9 * jerseyBand);
  plN *= 1.0 - 0.6 * jerseyLow;
}`),
    // The edge of the pads stays faint across the digits.
    number: when(`if (${MINE}) shade = mix(shade, max(shade, 0.55 + 0.45 * shade), plInk * 0.7);`),
    shaded: when(`if (${MINE} && plInk > 0.0) {
  // Sewn-on numbers lie flatter than the cloth around them.
  plN *= 1.0 - 0.5 * plInk;
  plOcc = mix(plOcc, 1.0, 0.4 * plInk);
}`),
  },
};
