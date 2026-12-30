// Night in rain and in snow. Rain hangs heavy in the air under the
// floodlights and the soaked turf mirrors them. Snow throws the floodlight
// back up into the stands and onto the cloud, while the air outside the
// bowl stays clear and dark.
// Fields are explained in looks.js; those of `air` and `skyLook` that only
// these looks read, in night-weather-air.js.
import { wetAir, wetSky } from "./night-weather-air.js";

const DEG = Math.PI / 180;
// A color scaled by k and tinted by t, for tuning one venue.
const by = (c, k, t = [1, 1, 1]) => c.map((v, i) => +(v * k * t[i]).toFixed(4));
const WARM = [1.08, 1, 0.9], COOL = [0.94, 1, 1.08], TEAL = [0.93, 1.03, 1.04];

const RAIN_AIR = [0.08, 0.086, 0.1], RAIN_STANDS = [1.55, 1.65, 1.95];
const RAIN_OVER = [0.065, 0.071, 0.088], RAIN_GLOW = [0.052, 0.058, 0.074];

const NIGHT_RAIN = {
  night: true, yaw: 212 * DEG, elev: 42 * DEG,
  // A little less even light on the turf, so what it mirrors stands out.
  sunColor: [0.95, 0.975, 1], sun: 2.5, shadow: 0.85, onPlayers: 0.72, lift: 0.06,
  banks: [1.68, 1.24, 1.24], bankShadow: 1, pool: 0.52,
  env: 1.25, exposure: 0.9, fill: 0.45, rim: 1.6,
  skyAvg: [0.12, 0.135, 0.17], probeFill: [0.12, 0.135, 0.165],
  // Wet turf mirrors the lit air low down and draws the banks out into streaks.
  glint: 1.1,
  inputs: { mirror: { low: [0.095, 0.106, 0.135], high: [0.12, 0.132, 0.165] }, glow: { lamp: 3.5 } },
  skyLook: {
    pic: "storm", lift: 0.22, bias: -0.15, contrast: 1.9, cloud: 0.95, relief: 1.4,
    zenith: [0.008, 0.011, 0.02], horizon: [0.022, 0.028, 0.042],
    over: RAIN_OVER, spread: 0.1,
    glow: RAIN_GLOW, fall: 3.4, through: 0.8, bank: [0.08, 0.085, 0.095],
    city: [0.012, 0.01, 0.01], cityFall: 9,
    curtain: 0.35, curtainCol: [0.045, 0.052, 0.068],
    mist: [0.04, 0.046, 0.06], mistTop: 0.08,
    cloudCol: [0.022, 0.026, 0.036], ground: [0.02, 0.025, 0.02], scud: 0.5,
  },
  haze: 0.003, hazeCol: [0.026, 0.032, 0.046], hazeGlow: 0.06,
  air: { start: 22, most: 0.65, beams: 1.6, height: 0, glow: RAIN_AIR, from: 20, full: 65, reach: [100, 140], low: 0.38, high: 32, top: [60, 120], toward: 0.9, down: 0.1, aloft: 0.72, veil: 0.3 },
  stands: RAIN_STANDS, crowd: 1, roof: 0.14,
  lamp: 1.5, glow: 1.4, led: 0.8, glass: 1.5, house: 1.6,
  flare: { core: 0.85, halo: 1.75, streak: 0.38, beam: 1.25 },
  drops: { col: [1.15, 1.22, 1.36], alpha: 0.62, veil: [0.32, 0.35, 0.42, 0.24] },
  sheen: 1.4, lines: 1.25,
  vis: { tint: [0.002, 0.003, 0.007], amt: 0.68 },
  post: { bloom: 0.4, vignette: 0.46, clarity: 0.38 },
  grade: { contrast: 0.46, vib: 0.18, sat: 1.06, green: 0.3, olive: 0, teal: 0.1, shadow: [-0.012, 0, 0.02], high: [0.008, 0.006, 0.002], lift: 0.002 },
  venues: {
    // The ring roof already glows.
    halo: { air: { glow: by(RAIN_AIR, 0.85) }, stands: by(RAIN_STANDS, 0.92), flare: { halo: 1.55, beam: 1.1 }, led: 0.74 },
    // Dark stands under deep roofs, and sea air.
    span: { air: { glow: by(RAIN_AIR, 1, TEAL) }, stands: by(RAIN_STANDS, 1.12, TEAL), flare: { halo: 1.6, beam: 1.05 }, skyLook: { over: by(RAIN_OVER, 1, TEAL), glow: by(RAIN_GLOW, 1.1, TEAL) } },
    mast: { flare: { beam: 1.05 }, air: { glow: by(RAIN_AIR, 1, [1.03, 1, 0.97]) } },
    // Open to the river and the town beyond.
    open: { hazeCol: [0.022, 0.027, 0.04], skyLook: { city: [0.03, 0.022, 0.016], glow: by(RAIN_GLOW, 1.1) }, stands: by(RAIN_STANDS, 1.08) },
    // Colder air, and peaks that stand off the cloud.
    DEN: { air: { glow: by(RAIN_AIR, 0.92, COOL), far: [0.016, 0.019, 0.026] }, skyLook: { city: [0.012, 0.012, 0.016], glow: by(RAIN_GLOW, 0.85, COOL), clear: 0.2 }, stands: by(RAIN_STANDS, 1.02) },
    // Warmer light on old stone.
    heritage: { air: { glow: by(RAIN_AIR, 1.05, WARM) }, stands: by(RAIN_STANDS, 1.1, WARM), skyLook: { over: by(RAIN_OVER, 1.05, WARM), glow: by(RAIN_GLOW, 1.1, WARM) } },
  },
};

const SNOW_AIR = [0.048, 0.049, 0.054], SNOW_STANDS = [2.45, 2.48, 2.62];
const SNOW_OVER = [0.17, 0.16, 0.16], SNOW_GLOW = [0.1, 0.094, 0.094];

const NIGHT_SNOW = {
  night: true, yaw: 212 * DEG, elev: 42 * DEG,
  // Less direct light on the snow and a wider exposure, so what the snow
  // throws back fills the bowl while the field keeps its detail.
  sunColor: [1, 0.98, 0.955], sun: 2.5, shadow: 0.85, onPlayers: 0.76, lift: 0.06,
  banks: [1.22, 0.85, 0.85], bankShadow: 1, pool: 0.55,
  env: 1.1, exposure: 0.82, fill: 0.45, rim: 1.3,
  skyAvg: [0.16, 0.175, 0.21], probeFill: [0.12, 0.135, 0.17], bounce: [0.65, 0.67, 0.72],
  skyLook: {
    pic: "storm", lift: 0.26, bias: -0.2, contrast: 0.95, cloud: 0.9, relief: 0.7, clear: 0.3,
    zenith: [0.022, 0.028, 0.046], horizon: [0.04, 0.048, 0.07],
    over: SNOW_OVER, spread: 0.08,
    glow: SNOW_GLOW, fall: 3.6, through: 0.6, bank: [0.06, 0.06, 0.064],
    city: [0.05, 0.036, 0.03], cityFall: 10,
    mist: [0.1, 0.1, 0.115], mistTop: 0.06,
    cloudCol: [0.07, 0.068, 0.078], ground: [0.2, 0.21, 0.23],
  },
  haze: 0.0024, hazeCol: [0.055, 0.062, 0.084], hazeGlow: 0.05,
  air: { start: 26, most: 0.5, beams: 1, height: 0, glow: SNOW_AIR, from: 24, full: 60, reach: [100, 140], low: 0.8, high: 20, top: [35, 100], toward: 0.5, down: 0.1, aloft: 0.75, veil: 0.15 },
  stands: SNOW_STANDS, crowd: 1.05, roof: 0.18,
  lamp: 1.4, glow: 1.12, led: 0.75, glass: 1.4, house: 1.5,
  flare: { core: 0.76, halo: 1.7, streak: 0.3, beam: 0.9 },
  drops: { col: [1.6, 1.6, 1.62], alpha: 0.95, veil: [0.34, 0.35, 0.4, 0.12] },
  lines: 1.25,
  vis: { tint: [0.002, 0.003, 0.007], amt: 0.68 },
  post: { bloom: 0.28, vignette: 0.4, clarity: 0.44 },
  grade: { contrast: 0.4, vib: 0.22, sat: 1.06, green: 0.4, olive: 0, teal: 0.08, shadow: [-0.01, 0, 0.02], high: [0.01, 0.006, 0], lift: 0.002, gain: 0.975 },
  venues: {
    halo: { air: { glow: by(SNOW_AIR, 0.85) }, stands: by(SNOW_STANDS, 0.9), flare: { halo: 1.5, beam: 0.8 }, led: 0.7 },
    span: { air: { glow: by(SNOW_AIR, 1.05, TEAL) }, stands: by(SNOW_STANDS, 1.1, TEAL), skyLook: { over: by(SNOW_OVER, 1, TEAL) } },
    mast: { flare: { beam: 0.8 }, stands: by(SNOW_STANDS, 0.96) },
    // The town stands clear of the glow behind it.
    open: { hazeCol: [0.04, 0.046, 0.064], skyLook: { city: [0.07, 0.048, 0.034], glow: by(SNOW_GLOW, 1.15) }, stands: by(SNOW_STANDS, 1.06) },
    // Snowy peaks stand pale against a deeper sky.
    DEN: { hazeCol: [0.08, 0.088, 0.112], air: { glow: by(SNOW_AIR, 0.9, COOL), far: [0.06, 0.066, 0.084] }, skyLook: { city: [0.015, 0.015, 0.02], clear: 0.4, contrast: 0.7, over: by(SNOW_OVER, 0.55, COOL), glow: by(SNOW_GLOW, 0.45, COOL), mist: [0.05, 0.056, 0.075] }, stands: by(SNOW_STANDS, 1, COOL) },
    heritage: { air: { glow: by(SNOW_AIR, 1.05, WARM) }, stands: by(SNOW_STANDS, 1.08, WARM), skyLook: { over: by(SNOW_OVER, 1.05, WARM), glow: by(SNOW_GLOW, 1.1, WARM) } },
  },
};

export const looks = { "night-rain": NIGHT_RAIN, "night-snow": NIGHT_SNOW };

// Every venue shares these looks' shaders: air.glow, air.far, stands and
// led go in as uniforms (venue-uniforms.js). Only skyLook and flare may
// still differ in code, and hazeCol is a uniform already.
export const shared = true;

// Optional GLSL of these looks' own. Return null to keep the shared code.
// sky(L, K): { pars, body, after } for sky.js. `body` replaces the shared
//   body and sets vec3 c from vec3 d; up, hz, st, deck, tone, scud (and cu,
//   cover with a paired picture) are in scope. `after` runs after the body,
//   before the mist. `pars` declares functions. K = { S, turn, sunYaw, con, pic, num, v3 }.
export const sky = (L, K) => wetSky(L, K);

// air(L, K): { body, after } for air.js. `body` replaces the body of
//   vec3 gxAir(vec3 col, vec3 w). `after` runs before the final mix, with
//   d, dist, dir, dens, f and air in scope. K = { BANKS, dirOf, num, v3 }.
export const air = (L, K) => wetAir(L, K);

// effect(ctx): something more to draw in these looks, or null. See effects.js.
export const effect = (ctx) => null;
