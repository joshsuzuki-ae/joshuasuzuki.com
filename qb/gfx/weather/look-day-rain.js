// A storm day: a heavy cell of cloud bearing down, soft daylight from the
// thinner side of the sky, wet saturated color and rain you can see.
// Fields are explained in looks.js; those of `air` and `skyLook` that only
// this look reads, in day-rain-air.js.
import { stormAir, stormSky } from "./day-rain-air.js";

const DEG = Math.PI / 180;

const RAIN = {
  night: false, yaw: -35 * DEG, elev: 50 * DEG,
  sunColor: [0.98, 0.99, 1], sun: 2.3, shadow: 0.35,
  banks: [0, 0, 0], bankShadow: 0, pool: 0,
  env: 1.35, exposure: 1.0, fill: 0.6,
  skyAvg: [0.42, 0.45, 0.5], probeFill: [0.16, 0.165, 0.175], bounce: [0.07, 0.09, 0.06],
  inputs: { mirror: { low: [0.34, 0.36, 0.4], high: [0.78, 0.82, 0.88] } },
  // Lighting v2: softer shadows, a little less key on stands and scenery,
  // and a breath of lift in dark uniforms.
  rig: { softness: 4, key: { stands: 0.85 }, lift: 0.2 },
  skyLook: {
    pic: "storm", ahead: 0.52, lift: 0.1, span: 0.88, detail: 0.45, sunYaw: 50 * DEG, sunElev: 24 * DEG, drift: 1.6,
    zenith: [0.22, 0.24, 0.275], horizon: [0.46, 0.49, 0.53], rise: 0.6,
    dark: [0.9, 0.96, 1.06], bright: [1.02, 1.01, 1], cloud: 1, contrast: 1.95, relief: 0.9,
    cell: 0.9, cellYaw: 125 * DEG, cellTint: [0.93, 1.0, 1.02],
    glow: [0.17, 0.175, 0.18],
    scudCol: [0.17, 0.185, 0.21], torn: 0.55,
    shafts: 0.6, shaftCol: [0.3, 0.32, 0.355], base: 0.3,
    top: 0.85,
    cloudCol: [0.2, 0.22, 0.25], ground: [0.05, 0.07, 0.045], mist: [0.34, 0.36, 0.4], mistTop: 0.06,
  },
  haze: 0.0026, hazeCol: [0.17, 0.19, 0.22], hazeGlow: 0,
  air: {
    start: 30, most: 0.55, beams: 0, height: 140, scatter: 0.25, reach: 120, beyond: 0.4,
    field: [1.4, 1.46, 1.44], bodies: 0.8, aloft: 1.12, bowl: [0.88, 0.9, 0.94], rim: [1, 1, 1.02],
    col: [0.28, 0.3, 0.34], far: [0.24, 0.26, 0.295], veil: 0.2, low: 0.1, shade: 0.2,
  },
  stands: null, crowd: 1, roof: 0,
  lamp: 0.9, glow: 0.3, led: 0.9, glass: 1.15, house: 1.2,
  flare: { core: 0.35, halo: 0.5, streak: 0, beam: 0 },
  drops: { col: [1.1, 1.15, 1.25], alpha: 0.6, veil: [0.36, 0.39, 0.44, 0.14] },
  sheen: 1.4, lines: 1.2,
  vis: { tint: [0.007, 0.01, 0.02], amt: 0.6 },
  post: { bloom: 0.1, vignette: 0.34, clarity: 0.5, ao: 1.1 },
  grade: { contrast: 0.46, vib: 0.24, sat: 1.06, green: 0.28, olive: 0, teal: 0.09, shadow: [-0.008, 0, 0.012], high: [0, 0.002, 0.004], lift: 0.004 },
};

export const looks = { "day-rain": RAIN };


// Optional GLSL of these looks' own. Return null to keep the shared code.
// sky(L, K): { pars, body, after } for sky.js. `body` replaces the shared
//   body and sets vec3 c from vec3 d; up, hz, st, deck, tone, scud (and cu,
//   cover with a paired picture) are in scope. `after` runs after the body,
//   before the mist. `pars` declares functions. K = { S, turn, sunYaw, con, pic, num, v3 }.
export const sky = (L, K) => stormSky(L, K);

// air(L, K): { body, after } for air.js. `body` replaces the body of
//   vec3 gxAir(vec3 col, vec3 w). `after` runs before the final mix, with
//   d, dist, dir, dens, f and air in scope. K = { BANKS, dirOf, num, v3 }.
export const air = (L, K) => stormAir(L, K);

// effect(ctx): something more to draw in these looks, or null. See effects.js.
export const effect = (ctx) => null;
