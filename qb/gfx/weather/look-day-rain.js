// A storm day: heavy slate cloud, wet saturated color, rain you can see.
// Fields are explained in looks.js.

const DEG = Math.PI / 180;

const RAIN = {
  night: false, yaw: 150 * DEG, elev: 58 * DEG,
  sunColor: [0.92, 0.96, 1], sun: 1.6, shadow: 0.5,
  banks: [0, 0, 0], bankShadow: 0, pool: 0,
  env: 1.25, exposure: 0.95, fill: 0.32,
  skyAvg: [0.4, 0.45, 0.53],
  skyLook: { pic: "storm", zenith: [0.3, 0.34, 0.41], horizon: [0.55, 0.6, 0.67], warm: [0.62, 0.65, 0.7], glow: [0.12, 0.125, 0.13], cloud: 1, contrast: 1.15, cloudCol: [0.26, 0.29, 0.34], dark: [0.86, 0.93, 1.06], bright: [1.05, 1.03, 1], ground: [0.04, 0.06, 0.035], scud: 0.35, rise: 0.6, mistTop: 0.14 },
  haze: 0.003, hazeCol: [0.36, 0.4, 0.47], hazeGlow: 0,
  air: { start: 22, beams: 0, height: 90, scatter: 0.25 },
  stands: null, crowd: 1, roof: 0,
  lamp: 0.9, glow: 0.3, led: 0.9, glass: 1.15, house: 1.2,
  flare: { core: 0.35, halo: 0.5, streak: 0, beam: 0 },
  drops: { col: [1.1, 1.15, 1.25], alpha: 0.6, veil: [0.5, 0.55, 0.63, 0.2] },
  sheen: 1.4, lines: 1.2,
  vis: { tint: [0.007, 0.01, 0.02], amt: 0.6 },
  post: { bloom: 0.14, vignette: 0.32, clarity: 0.42 },
  grade: { contrast: 0.42, vib: 0.18, sat: 1.04, green: 0.22, olive: 0.03, teal: 0.04, shadow: [-0.01, 0, 0.016], high: [0, 0.002, 0.008] },
};

export const looks = { "day-rain": RAIN };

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
