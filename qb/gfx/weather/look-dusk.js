// Dusk in the wet: the last warm light under a cooling deck, with the
// floodlights already carrying the field.
// Fields are explained in looks.js.

const DEG = Math.PI / 180;

const DUSK_RAIN = {
  night: false, yaw: 125 * DEG, elev: 34 * DEG,
  sunColor: [1, 0.93, 0.88], sun: 2.3, shadow: 0.7,
  banks: [0, 0, 0], bankShadow: 0, pool: 0,
  env: 1.4, exposure: 1.05, fill: 0.55,
  skyAvg: [0.28, 0.3, 0.38], probeFill: [0.1, 0.1, 0.12],
  skyLook: { pic: "storm", turn: 0.3, sunYaw: 120 * DEG, sunElev: 8 * DEG, zenith: [0.11, 0.14, 0.23], horizon: [0.3, 0.3, 0.38], warm: [0.75, 0.45, 0.3], glow: [0.35, 0.18, 0.08], band: [0.3, 0.14, 0.06], bandFall: 5, cloud: 1, contrast: 1.2, cloudCol: [0.13, 0.14, 0.2], dark: [0.85, 0.92, 1.1], bright: [1.12, 1, 0.9], ground: [0.03, 0.04, 0.025], scud: 0.3, rise: 0.55, mistTop: 0.1 },
  haze: 0.003, hazeCol: [0.24, 0.24, 0.3], hazeGlow: 0,
  air: { start: 22, beams: 0.3, height: 90, scatter: 0.5 },
  stands: null, crowd: 1, roof: 0.1,
  lamp: 1.3, glow: 0.7, led: 0.85, glass: 1.5, house: 1.6,
  flare: { core: 0.7, halo: 0.9, streak: 0.4, beam: 0.3 },
  drops: { col: [0.95, 0.95, 1.05], alpha: 0.5, veil: [0.36, 0.35, 0.42, 0.18] },
  sheen: 1.4, lines: 1.2,
  vis: { tint: [0.007, 0.01, 0.02], amt: 0.6 },
  post: { bloom: 0.2, vignette: 0.36, clarity: 0.38 },
  grade: { contrast: 0.42, vib: 0.18, sat: 1.04, green: 0.22, olive: 0.03, teal: 0.04, shadow: [-0.012, -0.002, 0.022], high: [0.02, 0.008, -0.01] },
};

const DUSK_SNOW = {
  night: false, yaw: 125 * DEG, elev: 34 * DEG,
  sunColor: [1, 0.92, 0.88], sun: 1.9, shadow: 0.7,
  banks: [0, 0, 0], bankShadow: 0, pool: 0,
  env: 1.25, exposure: 0.92, fill: 0.45,
  skyAvg: [0.32, 0.33, 0.43], bounce: [0.24, 0.24, 0.28],
  skyLook: { pic: "deck", sunYaw: 120 * DEG, sunElev: 10 * DEG, zenith: [0.24, 0.28, 0.44], horizon: [0.55, 0.5, 0.6], warm: [1, 0.66, 0.52], glow: [0.3, 0.16, 0.1], band: [0.25, 0.11, 0.07], bandFall: 4.5, cloud: 0.9, contrast: 1, cloudCol: [0.35, 0.35, 0.45], dark: [0.88, 0.92, 1.1], bright: [1.1, 1, 0.94], ground: [0.2, 0.2, 0.22], mistTop: 0.16 },
  haze: 0.0038, hazeCol: [0.46, 0.45, 0.56], hazeGlow: 0,
  air: { start: 22, beams: 0.3, height: 120, scatter: 0.4 },
  stands: null, crowd: 1, roof: 0.1,
  lamp: 1.3, glow: 0.7, led: 0.85, glass: 1.5, house: 1.6,
  flare: { core: 0.7, halo: 0.9, streak: 0.4, beam: 0.3 },
  drops: { col: [1.6, 1.55, 1.6], alpha: 0.95, veil: [0.7, 0.66, 0.78, 0.2] },
  lines: 1.2,
  vis: { tint: [0.007, 0.01, 0.02], amt: 0.62 },
  post: { bloom: 0.18, vignette: 0.34, clarity: 0.38 },
  grade: { contrast: 0.36, vib: 0.14, sat: 1.04, green: 0.2, olive: 0.02, teal: 0.03, shadow: [-0.012, -0.004, 0.024], high: [0.02, 0.008, -0.008] },
};

export const looks = { "dusk-rain": DUSK_RAIN, "dusk-snow": DUSK_SNOW };

// Optional GLSL of these looks' own. Return null to keep the shared code.
// sky(L, K): { pars, body, after } for sky.js. `body` replaces the shared
//   body and sets vec3 c from vec3 d; up, hz, st, deck, tone, scud (and cu,
//   cover with a paired picture) are in scope. `after` runs after the body,
//   before the mist. `pars` declares functions. K = { S, turn, sunYaw, con, pic, num, v3 }.
export const sky = (L, K) => null;

// air(L, K): { body, after } for air.js. `body` replaces the body of
//   vec3 gxAir(vec3 col, vec3 w). `after` runs before the final mix, with
//   d, dist, dir, dens, f and air in scope. K = { BANKS, dirOf, num, v3 }.
export const air = (L, K) => null;

// effect(ctx): something more to draw in these looks, or null. See effects.js.
export const effect = (ctx) => null;
