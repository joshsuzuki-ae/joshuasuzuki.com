// Dusk in the wet: the last warm light under a cooling deck, with the
// floodlights already carrying the field. The key light stands in for the
// bank behind the offense's left shoulder, so players are lit from the
// side the quarterback sees.
// Fields are explained in looks.js; those of `air` and `skyLook` that only
// these looks read, in dusk-air.js.
import { duskAir, duskSky } from "./dusk-air.js";

const DEG = Math.PI / 180;

const DUSK_RAIN = {
  night: false, yaw: 215 * DEG, elev: 46 * DEG,
  sunColor: [1, 0.97, 0.93], sun: 2.6, shadow: 0.6,
  banks: [0, 0, 0], bankShadow: 0, pool: 0,
  env: 1.3, exposure: 1.05, fill: 1.0,
  skyAvg: [0.2, 0.23, 0.31], probeFill: [0.14, 0.16, 0.21], bounce: [0.08, 0.1, 0.07],
  inputs: { night: 0.8, flood: 1, glow: { lamp: 3.2 }, mirror: { low: [0.06, 0.062, 0.08], high: [0.08, 0.085, 0.11] } },
  skyLook: {
    pic: "storm", ahead: 0.42, lift: 0.2, sunYaw: 112 * DEG, sunElev: 6 * DEG,
    zenith: [0.045, 0.06, 0.11], horizon: [0.1, 0.115, 0.18], rise: 0.7,
    dark: [0.85, 0.93, 1.12], bright: [1.08, 1, 0.95], cloud: 1, contrast: 1.5, relief: 1.2,
    warm: [0.9, 0.46, 0.17], ember: [0.24, 0.18, 0.22], gap: 0.26, clear: 0.85,
    glow: [0.52, 0.23, 0.07], rose: [0.2, 0.085, 0.08], reach: 0.72, around: 0.4,
    over: [0.025, 0.027, 0.034], spread: 0.1,
    cloudCol: [0.06, 0.07, 0.11], ground: [0.03, 0.04, 0.025], scud: 0.3,
    mist: [0.16, 0.12, 0.13], mistTop: 0.05,
  },
  haze: 0.0022, hazeCol: [0.07, 0.08, 0.12], hazeGlow: 0,
  air: {
    start: 26, most: 0.5, beams: 0.3, height: 140, scatter: 0.1,
    field: [1.6, 1.6, 1.58], pool: 0.15, bodies: 0.85, aloft: 1.22, bowl: [0.95, 0.98, 1.08], rim: [0.82, 0.87, 1.02], land: [0.6, 0.66, 0.82], spill: 22, beyond: 0.4,
    col: [0.1, 0.11, 0.15], far: [0.07, 0.08, 0.12], glow: [0.03, 0.032, 0.038],
  },
  stands: null, crowd: 1, roof: 0.1,
  lamp: 1.6, glow: 1.1, led: 0.95, glass: 2.1, house: 2,
  flare: { core: 1.3, halo: 1.4, streak: 0.4, beam: 0.4 },
  drops: { col: [1.05, 1.08, 1.2], alpha: 0.55, veil: [0.22, 0.23, 0.3, 0.16] },
  sheen: 1.4, lines: 1.2,
  vis: { tint: [0.007, 0.01, 0.02], amt: 0.6 },
  post: { bloom: 0.3, vignette: 0.36, clarity: 0.4 },
  grade: { contrast: 0.42, vib: 0.16, sat: 1.04, green: 0.32, olive: 0.01, teal: 0.08, shadow: [-0.012, -0.002, 0.022], high: [0.014, 0.006, -0.004], lift: 0.004 },
  venues: {
    // Where the horizon shows, the last light keeps lower.
    open: { skyLook: { gap: 0.2, reach: 0.56, around: 0.32, glow: [0.46, 0.2, 0.06], rose: [0.17, 0.07, 0.075] } },
    // Snowy peaks would glare under the key light.
    DEN: { air: { land: [0.42, 0.48, 0.64] } },
  },
};

const DUSK_SNOW = {
  night: false, yaw: 215 * DEG, elev: 46 * DEG,
  sunColor: [1, 0.96, 0.92], sun: 1.5, shadow: 0.6,
  banks: [0, 0, 0], bankShadow: 0, pool: 0,
  env: 1.2, exposure: 0.9, fill: 1.0,
  skyAvg: [0.18, 0.22, 0.34], probeFill: [0.1, 0.12, 0.19], bounce: [0.4, 0.42, 0.48],
  inputs: { night: 0.8, flood: 1, glow: { lamp: 3.2 } },
  skyLook: {
    pic: "storm", ahead: 0.7, lift: 0.24, sunYaw: 112 * DEG, sunElev: 6 * DEG,
    zenith: [0.07, 0.09, 0.16], horizon: [0.14, 0.16, 0.26], rise: 0.7,
    dark: [0.88, 0.94, 1.1], bright: [1.06, 1, 0.96], cloud: 0.9, contrast: 1.25, relief: 1,
    warm: [0.9, 0.48, 0.24], ember: [0.27, 0.21, 0.28], gap: 0.26, clear: 0.75,
    glow: [0.52, 0.24, 0.09], rose: [0.2, 0.09, 0.11], reach: 0.68, around: 0.4,
    over: [0.06, 0.058, 0.065], spread: 0.08,
    cloudCol: [0.1, 0.11, 0.17], ground: [0.2, 0.21, 0.24],
    mist: [0.2, 0.17, 0.22], mistTop: 0.07,
  },
  haze: 0.0024, hazeCol: [0.1, 0.12, 0.19], hazeGlow: 0,
  air: {
    start: 26, most: 0.5, beams: 0.3, height: 160, scatter: 0.12,
    field: [1.14, 1.2, 1.38], pool: 0.35, bodies: 1.15, aloft: 1, bowl: [0.9, 0.96, 1.15], rim: [0.78, 0.86, 1.1], land: [0.62, 0.7, 0.95], spill: 24, beyond: 0.45,
    col: [0.14, 0.16, 0.24], far: [0.12, 0.14, 0.22], glow: [0.03, 0.03, 0.035],
  },
  stands: null, crowd: 1, roof: 0.1,
  lamp: 1.6, glow: 1.05, led: 0.95, glass: 2.2, house: 2,
  flare: { core: 1.3, halo: 1.4, streak: 0.35, beam: 0.4 },
  drops: { col: [1.6, 1.6, 1.7], alpha: 0.95, veil: [0.32, 0.34, 0.44, 0.14] },
  lines: 1.2,
  vis: { tint: [0.007, 0.01, 0.02], amt: 0.62 },
  post: { bloom: 0.26, vignette: 0.38, clarity: 0.42 },
  grade: { contrast: 0.4, vib: 0.2, sat: 1.05, green: 0.3, olive: 0, teal: 0.06, shadow: [-0.014, -0.003, 0.026], high: [0.012, 0.006, -0.002], lift: 0.004 },
  venues: {
    open: { skyLook: { gap: 0.2, reach: 0.58, around: 0.35, glow: [0.46, 0.21, 0.09], rose: [0.19, 0.085, 0.11] } },
    DEN: { air: { land: [0.5, 0.57, 0.78] } },
  },
};

export const looks = { "dusk-rain": DUSK_RAIN, "dusk-snow": DUSK_SNOW };

// Optional GLSL of these looks' own. Return null to keep the shared code.
// sky(L, K): { pars, body, after } for sky.js. `body` replaces the shared
//   body and sets vec3 c from vec3 d; up, hz, st, deck, tone, scud (and cu,
//   cover with a paired picture) are in scope. `after` runs after the body,
//   before the mist. `pars` declares functions. K = { S, turn, sunYaw, con, pic, num, v3 }.
export const sky = (L, K) => duskSky(L, K);

// air(L, K): { body, after } for air.js. `body` replaces the body of
//   vec3 gxAir(vec3 col, vec3 w). `after` runs before the final mix, with
//   d, dist, dir, dens, f and air in scope. K = { BANKS, dirOf, num, v3 }.
export const air = (L, K) => duskAir(L, K);

// effect(ctx): something more to draw in these looks, or null. See effects.js.
export const effect = (ctx) => null;
