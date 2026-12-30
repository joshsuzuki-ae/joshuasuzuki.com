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
