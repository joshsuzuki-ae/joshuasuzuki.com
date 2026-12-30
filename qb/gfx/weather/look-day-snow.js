// A snow day: a soft bright deck with gentle form and cool shade.
// Fields are explained in looks.js.

const DEG = Math.PI / 180;

const SNOW = {
  night: false, yaw: 150 * DEG, elev: 58 * DEG,
  sunColor: [1, 0.98, 0.96], sun: 1.7, shadow: 0.62,
  banks: [0, 0, 0], bankShadow: 0, pool: 0,
  env: 1.25, exposure: 0.76, fill: 0.3,
  skyAvg: [0.5, 0.54, 0.62], bounce: [0.3, 0.31, 0.34],
  skyLook: { pic: "deck", zenith: [0.56, 0.62, 0.74], horizon: [0.86, 0.9, 0.97], warm: [0.95, 0.95, 0.97], glow: [0.14, 0.13, 0.12], cloud: 0.9, contrast: 0.85, cloudCol: [0.6, 0.64, 0.72], dark: [0.9, 0.95, 1.05], bright: [1.04, 1.01, 0.98], ground: [0.3, 0.31, 0.32], mistTop: 0.2 },
  haze: 0.0038, hazeCol: [0.7, 0.75, 0.84], hazeGlow: 0,
  air: { start: 22, beams: 0, height: 120, scatter: 0.2 },
  stands: null, crowd: 1, roof: 0,
  lamp: 0.9, glow: 0.3, led: 0.9, glass: 1.15, house: 1.2,
  flare: { core: 0.35, halo: 0.5, streak: 0, beam: 0 },
  drops: { col: [2.1, 2.15, 2.25], alpha: 0.95, veil: [0.95, 1, 1.1, 0.22] },
  lines: 1.2,
  vis: { tint: [0.007, 0.01, 0.02], amt: 0.62 },
  post: { bloom: 0.12, vignette: 0.3, clarity: 0.42 },
  grade: { contrast: 0.36, vib: 0.14, sat: 1.04, green: 0.2, olive: 0.02, teal: 0.03, shadow: [-0.012, -0.002, 0.02], high: [0.008, 0.004, -0.002] },
};

export const looks = { "day-snow": SNOW };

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
