// Night in rain and in snow. Snow throws the floodlight back up, so the
// whole bowl glows.
// Fields are explained in looks.js.

const DEG = Math.PI / 180;

const NIGHT_RAIN = {
  night: true, yaw: 212 * DEG, elev: 42 * DEG,
  sunColor: [0.9, 0.96, 1], sun: 2.7, shadow: 0.85, onPlayers: 0.56, lift: 0.05,
  banks: [1.95, 1.45, 1.45], bankShadow: 1, pool: 0.46,
  env: 1.25, exposure: 0.9, fill: 0.4, rim: 1.3,
  skyAvg: [0.14, 0.155, 0.19], probeFill: [0.15, 0.165, 0.2],
  skyLook: { pic: "storm", zenith: [0.008, 0.011, 0.02], horizon: [0.035, 0.042, 0.062], glow: [0.075, 0.08, 0.1], cloud: 0.85, contrast: 1.3, cloudCol: [0.022, 0.026, 0.036], ground: [0.02, 0.025, 0.02], scud: 0.4, fall: 2.8 },
  haze: 0.0034, hazeCol: [0.04, 0.048, 0.066], hazeGlow: 0.06,
  air: { start: 20, beams: 1.2, height: 0 },
  stands: [1.7, 1.8, 2.15], crowd: 1, roof: 0.14,
  lamp: 1.5, glow: 1.15, led: 0.8, glass: 1.6, house: 1.7,
  flare: { core: 1, halo: 1.5, streak: 0.8, beam: 1.5 },
  drops: { col: [1, 1.08, 1.25], alpha: 0.57, veil: [0.3, 0.34, 0.42, 0.12] },
  sheen: 1.4, lines: 1.25,
  vis: { tint: [0.002, 0.003, 0.007], amt: 0.68 },
  post: { bloom: 0.32, vignette: 0.42, clarity: 0.36 },
  grade: { contrast: 0.38, vib: 0.2, sat: 1.06, green: 0.36, olive: 0.02, teal: 0.07, shadow: [-0.012, 0, 0.022], high: [0.004, 0.006, 0.008] },
};

const NIGHT_SNOW = {
  night: true, yaw: 212 * DEG, elev: 42 * DEG,
  sunColor: [1, 0.97, 0.94], sun: 2.7, shadow: 0.85, onPlayers: 0.5, lift: 0.05,
  banks: [1.95, 1.45, 1.45], bankShadow: 1, pool: 0.46,
  env: 1, exposure: 0.68, fill: 0.4, rim: 1.3,
  skyAvg: [0.17, 0.17, 0.19], probeFill: [0.15, 0.165, 0.2], bounce: [0.28, 0.29, 0.31],
  skyLook: { pic: "deck", zenith: [0.035, 0.036, 0.048], horizon: [0.12, 0.11, 0.115], glow: [0.11, 0.095, 0.085], cloud: 0.7, contrast: 1.1, cloudCol: [0.07, 0.068, 0.078], ground: [0.12, 0.12, 0.13], fall: 2.4, mistTop: 0.2 },
  haze: 0.0044, hazeCol: [0.12, 0.118, 0.13], hazeGlow: 0.05,
  air: { start: 20, beams: 0.9, height: 0 },
  stands: [1.7, 1.8, 2.15], crowd: 1, roof: 0.14,
  lamp: 1.5, glow: 1.1, led: 0.8, glass: 1.6, house: 1.7,
  flare: { core: 0.9, halo: 1.6, streak: 0.5, beam: 1.2 },
  drops: { col: [1.6, 1.6, 1.65], alpha: 0.95, veil: [0.4, 0.4, 0.44, 0.16] },
  lines: 1.25,
  vis: { tint: [0.002, 0.003, 0.007], amt: 0.68 },
  post: { bloom: 0.22, vignette: 0.42, clarity: 0.36 },
  grade: { contrast: 0.36, vib: 0.2, sat: 1.06, green: 0.36, olive: 0.02, teal: 0.07, shadow: [-0.01, 0, 0.02], high: [0.012, 0.006, -0.004] },
};

export const looks = { "night-rain": NIGHT_RAIN, "night-snow": NIGHT_SNOW };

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
