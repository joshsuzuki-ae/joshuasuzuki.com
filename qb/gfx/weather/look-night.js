// Clear night under floodlights, as a prime-time broadcast shows it: the
// field is the brightest thing in the bowl, players stand out from it,
// the stands sit a step below, and a deep blue sky glows over the rim.
// Fields are explained in looks.js; those of `air` and `skyLook` that only
// this look reads, in clear-night-sky.js.
import { clearSky, clearAir } from "./clear-night-sky.js";

const DEG = Math.PI / 180;
// A color scaled by k and tinted by t, for tuning one venue.
const by = (c, k, t = [1, 1, 1]) => c.map((v, i) => +(v * k * t[i]).toFixed(4));
const WARM = [1.08, 1, 0.9], COOL = [0.94, 1, 1.08], TEAL = [0.93, 1.03, 1.04];

const STANDS = [1.92, 1.94, 2.14], AIR = [0.006, 0.007, 0.0105], GLOW = [0.044, 0.052, 0.082];

const NIGHT = {
  night: true, yaw: 212 * DEG, elev: 42 * DEG,
  sunColor: [0.98, 0.98, 1], sun: 2.7, shadow: 0.85, onPlayers: 0.75, lift: 0.08,
  banks: [1.9, 1.4, 1.4], bankShadow: 1, pool: 0.48,
  env: 1.25, exposure: 0.88, fill: 0.42, rim: 1.7,
  skyAvg: [0.12, 0.135, 0.17], probeFill: [0.14, 0.155, 0.19],
  // What the turf mirrors stays as it was, whatever the sky over the rim.
  inputs: { mirror: { high: [0.12, 0.148, 0.25] } },
  skyLook: {
    pic: "mackerel", contrast: 1, cloud: 0.7, wisp: 0.6,
    zenith: [0.0008, 0.002, 0.009], mid: [0.003, 0.0095, 0.04], horizon: [0.016, 0.025, 0.062], rise: 0.6,
    glow: GLOW, fall: 5.5, rim: 0.4, bank: [0.06, 0.062, 0.074],
    city: [0.05, 0.028, 0.018], cityFall: 4, cityYaw: 80,
    cloudCol: [0.004, 0.006, 0.013], stars: 0.12,
    mist: [0.035, 0.036, 0.052], mistTop: 0.05, ground: [0.02, 0.03, 0.02],
  },
  haze: 0.0014, hazeCol: [0.014, 0.018, 0.03], hazeGlow: 0.025,
  air: { start: 24, most: 0.5, beams: 0.8, height: 0, glow: AIR, from: 40, full: 100, low: 0.1, high: 45 },
  stands: STANDS, crowd: 1, roof: 0.14,
  lamp: 1.5, glow: 1, led: 0.8, glass: 1.6, house: 1.7,
  // `spread` sizes the halo apart from its strength (lamps.js).
  flare: { core: 0.95, halo: 1.15, spread: 1.2, streak: 0.6, beam: 0.75 },
  lines: 1.25,
  vis: { tint: [0.002, 0.003, 0.007], amt: 0.66 },
  post: { bloom: 0.3, vignette: 0.4, clarity: 0.36 },
  grade: { contrast: 0.44, vib: 0.2, sat: 1.06, green: 0.36, olive: 0.02, teal: 0.07, shadow: [-0.014, -0.002, 0.027], high: [0.012, 0.008, 0] },
  venues: {
    // The ring roof already glows.
    halo: { stands: by(STANDS, 0.92), air: { glow: by(AIR, 0.8) }, led: 0.75 },
    // Dark stands under deep roofs.
    span: { stands: by(STANDS, 1.15, TEAL), air: { glow: by(AIR, 1.1, TEAL) } },
    // Open to the river and the town beyond.
    open: { stands: by(STANDS, 1.1), skyLook: { city: [0.07, 0.037, 0.018], cityFall: 8, cityYaw: 90, glow: by(GLOW, 0.8), rim: 0.28, fall: 4.2, cloud: 0.55 } },
    // Thin mountain air: a deeper sky, less town, more stars.
    DEN: { skyLook: { city: [0.03, 0.022, 0.022], cityFall: 7, glow: by(GLOW, 0.72, COOL), wisp: 0.4, stars: 0.25, mid: [0.003, 0.008, 0.036] } },
    // Warmer light on old stone.
    heritage: { stands: by(STANDS, 1, WARM), air: { glow: by(AIR, 1, WARM) }, skyLook: { glow: by(GLOW, 0.95, WARM) } },
  },
};

export const looks = { "night-clear": NIGHT };

// Optional GLSL of these looks' own. Return null to keep the shared code.
// sky(L, K): { pars, body, after } for sky.js. `body` replaces the shared
//   body and sets vec3 c from vec3 d; up, hz, st, deck, tone, scud (and cu,
//   cover with a paired picture) are in scope. `after` runs after the body,
//   before the mist. `pars` declares functions. K = { S, turn, sunYaw, con, pic, num, v3 }.
export const sky = (L, K) => clearSky(L, K);

// air(L, K): { body, after } for air.js. `body` replaces the body of
//   vec3 gxAir(vec3 col, vec3 w). `after` runs before the final mix, with
//   d, dist, dir, dens, f and air in scope. K = { BANKS, dirOf, num, v3 }.
export const air = (L, K) => clearAir(L, K);

// effect(ctx): something more to draw in these looks, or null. See effects.js.
export const effect = (ctx) => null;
