// Windy looks. By day and at dusk they lie over the renderer's own light
// and may only add `inputs` and `venues`; at night they have a full look.
// Fields are explained in looks.js. Plain numbers and GLSL only: looks.js
// imports this, so import nothing that imports looks.js.

const DEG = Math.PI / 180;

const NIGHT_WIND = {
  night: true, yaw: 212 * DEG, elev: 42 * DEG,
  sunColor: [0.95, 0.97, 1], sun: 2.7, shadow: 0.85, onPlayers: 0.62, lift: 0.05,
  banks: [1.95, 1.45, 1.45], bankShadow: 1, pool: 0.46,
  env: 1.25, exposure: 0.88, fill: 0.4, rim: 1.3,
  skyAvg: [0.12, 0.135, 0.17], probeFill: [0.15, 0.165, 0.2],
  // `driven`: the clouds are cards that wind.js drives across the dome.
  skyLook: { pic: "gale", zenith: [0.002, 0.005, 0.016], horizon: [0.02, 0.032, 0.075], glow: [0.09, 0.1, 0.14], cloud: 0.9, contrast: 1.5, cloudCol: [0.012, 0.016, 0.03], driven: true, ground: [0.02, 0.03, 0.02], fall: 3.2, mistTop: 0.08, turn: 0.75, scud: 0.2, drift: 2.5 },
  haze: 0.0014, hazeCol: [0.014, 0.018, 0.03], hazeGlow: 0.025,
  air: { start: 24, beams: 0.5, height: 0 },
  stands: [1.7, 1.8, 2.15], crowd: 1, roof: 0.14,
  lamp: 1.5, glow: 1, led: 0.8, glass: 1.6, house: 1.7,
  flare: { core: 1, halo: 1.1, streak: 1, beam: 0.45 },
  lines: 1.25,
  vis: { tint: [0.002, 0.003, 0.007], amt: 0.66 },
  post: { bloom: 0.3, vignette: 0.42, clarity: 0.36 },
  grade: { contrast: 0.44, vib: 0.2, sat: 1.06, green: 0.36, olive: 0.02, teal: 0.07, shadow: [-0.016, -0.002, 0.03], high: [0.012, 0.008, 0] },
};

export const looks = {
  "day-wind": { skyLook: { pic: "gale", drift: 2.5, turn: 0.42 } },
  "dusk-wind": { skyLook: { pic: "gale", drift: 2.5, turn: 0.5 } },
  "night-wind": NIGHT_WIND,
};

// The same hooks as in look-night.js.
// At night the dome holds only the dark and the glow over the rim; the
// clouds that cross it are drawn by wind.js.
export const sky = (L, { S, num, v3 }) => (S.driven ? {
  body: `
      c = mix(${v3(S.horizon)}, ${v3(S.zenith)}, pow(max(smoothstep(0.0, 0.8, up), 0.0), 0.6));
      float sides = abs(hz.x);
      float dome = exp(-max(up - 0.1, 0.0) * ${num(S.fall ?? 3.6)}) * (0.55 + 0.45 * sides * sides);
      c += ${v3(S.glow)} * (dome + scud * (0.25 + dome));`,
} : null);
export const air = (L, K) => null;
export const effect = (ctx) => null;
