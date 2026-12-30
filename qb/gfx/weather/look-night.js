// Clear night under floodlights: the field is the brightest thing in a
// deep blue bowl, the stands fall away upward, and the air over the rim glows.
// Fields are explained in looks.js.

const DEG = Math.PI / 180;

const NIGHT = {
  night: true, yaw: 212 * DEG, elev: 42 * DEG,
  sunColor: [0.95, 0.97, 1], sun: 2.7, shadow: 0.85, onPlayers: 0.62, lift: 0.05,
  banks: [1.95, 1.45, 1.45], bankShadow: 1, pool: 0.46,
  env: 1.25, exposure: 0.88, fill: 0.4, rim: 1.3,
  skyAvg: [0.12, 0.135, 0.17], probeFill: [0.15, 0.165, 0.2],
  skyLook: { pic: "mackerel", zenith: [0.002, 0.005, 0.016], horizon: [0.02, 0.032, 0.075], glow: [0.09, 0.1, 0.14], cloud: 0.6, contrast: 1.6, cloudCol: [0.014, 0.02, 0.04], ground: [0.02, 0.03, 0.02], fall: 3.2, mistTop: 0.08 },
  haze: 0.0014, hazeCol: [0.014, 0.018, 0.03], hazeGlow: 0.025,
  air: { start: 24, beams: 0.5, height: 0 },
  stands: [1.7, 1.8, 2.15], crowd: 1, roof: 0.14,
  lamp: 1.5, glow: 1, led: 0.8, glass: 1.6, house: 1.7,
  flare: { core: 1, halo: 1.1, streak: 1, beam: 0.4 },
  lines: 1.25,
  vis: { tint: [0.002, 0.003, 0.007], amt: 0.66 },
  post: { bloom: 0.3, vignette: 0.42, clarity: 0.36 },
  grade: { contrast: 0.44, vib: 0.2, sat: 1.06, green: 0.36, olive: 0.02, teal: 0.07, shadow: [-0.016, -0.002, 0.03], high: [0.012, 0.008, 0] },
};

export const looks = { "night-clear": NIGHT };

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
