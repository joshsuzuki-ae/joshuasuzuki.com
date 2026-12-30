// A snow day: a soft deck of cloud with gentle form, a veiled key light
// that models players and relief, cool shade, and air that gives the bowl
// depth while the far stands and the land beyond stay in sight.
// Fields are explained in looks.js.

const DEG = Math.PI / 180;
// Midfield and the half size of the field's surround, in yards.
const MID = [26.67, 50], HALF = [39.67, 74];

const SNOW = {
  night: false, yaw: 205 * DEG, elev: 48 * DEG,
  sunColor: [1, 0.97, 0.93], sun: 2.3, shadow: 0.5,
  banks: [0, 0, 0], bankShadow: 0, pool: 0,
  env: 1.4, exposure: 0.82, fill: 0.42,
  skyAvg: [0.58, 0.63, 0.72], bounce: [0.24, 0.25, 0.28],
  skyLook: {
    pic: "storm", sunYaw: 165 * DEG, sunElev: 28 * DEG,
    // `horizon` and `zenith` color the deck low and high.
    horizon: [0.7, 0.75, 0.84], zenith: [0.48, 0.53, 0.63], rise: 0.6,
    glow: [0.16, 0.15, 0.13], cloud: 0.9, contrast: 1.15,
    cloudCol: [0.55, 0.6, 0.69], dark: [0.91, 0.96, 1.06], bright: [1.04, 1.01, 0.98],
    ground: [0.3, 0.31, 0.33], mist: [0.62, 0.68, 0.78], mistTop: 0.08,
    // ahead: where across the picture lies straight downfield. lift: how
    // far up the picture the horizon starts. detail, billow: drawn-up
    // form and drifting masses. top: the most the brightest cloud gives.
    ahead: 0.3, lift: 0.22, detail: 0.5, billow: 0.25, top: 1.15,
  },
  haze: 0.0026, hazeCol: [0.52, 0.58, 0.69], hazeGlow: 0,
  air: {
    start: 28, beams: 0, height: 160, scatter: 0.3, most: 0.7,
    // col, far: air in the bowl and beyond it. Past `reach` yards air
    // gathers at `beyond` the rate. deep: shade low in the bowl. veil:
    // more air over the land beyond. clear: how much thinner that lies
    // over high ground.
    col: [0.53, 0.59, 0.7], far: [0.58, 0.64, 0.75], reach: 140, beyond: 0.55, deep: 0.05, veil: 0.15, clear: 0.28,
  },
  stands: null, crowd: 1, roof: 0,
  lamp: 0.9, glow: 0.3, led: 0.8, glass: 1.2, house: 1.15,
  flare: { core: 0.35, halo: 0.45, streak: 0, beam: 0 },
  drops: { col: [1.9, 1.95, 2.05], alpha: 0.92, veil: [0.72, 0.78, 0.88, 0.14] },
  lines: 1.2,
  vis: { tint: [0.007, 0.01, 0.02], amt: 0.62 },
  inputs: { snowColor: [0.58, 0.595, 0.625] },
  post: { bloom: 0.08, vignette: 0.28, clarity: 0.48, ao: 1.1 },
  grade: { contrast: 0.42, vib: 0.1, sat: 0.98, green: 0.25, olive: 0.02, teal: 0.05, shadow: [-0.012, -0.002, 0.022], high: [0.006, 0.003, -0.002], lift: 0.008, gain: 0.985, calm: 0.12 },
  // The roofed bowl is the darkest of the six.
  venues: { span: { exposure: 0.86 } },
};

export const looks = { "day-snow": SNOW };

// Mean stops of storm.jpg at these heights, taken out so that the
// clouds' own shading shows apart from the picture's broad rise.
const KNOTS = [0.2, 0.25, 0.3, 0.4, 0.5, 0.8, 0.95];
const PROFILE = [-0.75, -0.44, -0.13, 0.07, 0.23, 0.22, 0.4];

// The sky of this look. K = { S, turn, sunYaw, con, pic, num, v3 }.
export const sky = (L, K) => {
  const { S, sunYaw, con, num, v3 } = K;
  const P = PROFILE;
  let mean = num(P[0]);
  for (let i = 1; i < KNOTS.length; i++) {
    mean += ` + (${num(P[i] - P[i - 1])}) * clamp((e - ${num(KNOTS[i - 1])}) / ${num(KNOTS[i] - KNOTS[i - 1])}, 0.0, 1.0)`;
  }
  const el = S.sunElev ?? L.elev;
  const sd = [Math.cos(el) * Math.cos(sunYaw), Math.cos(el) * Math.sin(sunYaw), Math.sin(el)];
  const knee = S.top * 0.6;
  return {
    pars: /* glsl */ `
float dsMean(float e){ return ${mean}; }
float dsAt(vec2 uv){
  float e = clamp(uv.y, ${num(S.lift)}, 0.996);
  return (textureLod(tWxSky, vec2(uv.x, e), 0.0).r - 0.5) * 4.0 - dsMean(e);
}
// Stops of the cloud deck along d, with its form drawn up.
float dsDeck(vec3 d){
  if (uWxSky.w < 0.5) return clamp(wxDeck(d, 0.0), -1.5, 1.5) * 0.7;
  float az = atan(d.y, d.x + 1e-6) * 0.15915494 + ${num(S.ahead - 0.25)} + uWxSky.x;
  // The fullest cloud is brought down to where it shows over the rim.
  vec2 uv = vec2(az, ${num(S.lift)} + ${num(1 - S.lift)} * asin(clamp(d.z, 0.0, 1.0)) * 0.63661977);
  float s = dsAt(uv);
  float wide = 0.25 * (dsAt(uv + vec2(0.02, 0.03)) + dsAt(uv + vec2(-0.02, 0.03)) + dsAt(uv + vec2(0.02, -0.03)) + dsAt(uv + vec2(-0.02, -0.03)));
  return s + (s - wide) * ${num(S.detail)};
}`,
    body: /* glsl */ `
      float f = dsDeck(d);
      // Slow masses of thicker and thinner cloud drift under the deck.
      vec2 q = d.xy / (up + 0.2);
      float b1 = textureLod(tWxN, q * 0.16 + uWxSky.yz * 0.5, 0.0).r;
      float b2 = textureLod(tWxN, mat2(0.6, 0.8, -0.8, 0.6) * q * 0.41 + uWxSky.yz, 0.0).g;
      f += ((b1 - 0.5) * 3.0 + (b2 - 0.5) * 1.8) * ${num(S.billow)} * smoothstep(0.03, 0.25, up);
      // Held to a soft range either side.
      f *= ${num(con)};
      f /= 1.0 + abs(f) * 0.7;
      float t = clamp(f * 0.6 + 0.5, 0.0, 1.0);
      float r = clamp(up / ${num(S.rise)}, 0.0, 1.0);
      r = 1.0 - (1.0 - r) * (1.0 - r);
      c = mix(${v3(S.horizon)}, ${v3(S.zenith)}, r);
      // Thick cloud is darker and cooler than the thin places light comes through.
      c *= mix(${v3(S.dark)}, ${v3(S.bright)}, t) * exp2(f * mix(0.5, 1.0, smoothstep(0.0, 0.2, up)));
      float s = max(dot(d, ${v3(sd)}), 0.0), s2 = s * s;
      c += ${v3(S.glow)} * (s2 * 0.5 + s2 * s2 * s2 * 0.8) * (0.4 + 1.2 * t);
      // A soft shoulder keeps the brightest cloud under white.
      float y = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4), over = max(y - ${num(knee)}, 0.0);
      c *= (min(y, ${num(knee)}) + over / (1.0 + over / ${num(S.top - knee)})) / y;`,
  };
};

// The air of this look. K = { BANKS, dirOf, num, v3 }. The result stays
// affine in col, since the crowd works it out per vertex.
export const air = (L, K) => {
  const { num, v3 } = K, A = L.air, S = L.skyLook;
  const yaw = S.sunYaw ?? L.yaw;
  const v2 = (a) => `vec2(${num(a[0])}, ${num(a[1])})`;
  return {
    body: /* glsl */ `vec3 d = w - cameraPosition;
  float dist = length(d);
  vec3 dir = d / max(dist, 1e-3);
  float h0 = max(cameraPosition.z, 0.0) / ${num(A.height)}, h1 = max(w.z, 0.0) / ${num(A.height)}, dh = h1 - h0;
  float dens = abs(dh) > 0.01 ? (exp(-h0) - exp(-h1)) / dh : exp(-h0);
  // Past the bowl the air gathers more slowly and never closes over.
  float run = max(dist - ${num(A.start)}, 0.0);
  run = min(run, ${num(A.reach)}) + max(run - ${num(A.reach)}, 0.0) * ${num(A.beyond)};
  float f = ${num(A.most)} * (1.0 - exp(-run * uHaze * dens / ${num(A.most)}));
  // Yards out from the field's surround.
  float away = length(max(abs(w.xy - ${v2(MID)}) - ${v2(HALF)}, 0.0));
  float land = smoothstep(80.0, 220.0, away);
  // The lower bowl sees less sky than the rim.
  col *= 1.0 - ${num(A.deep)} * (1.0 - smoothstep(4.0, 48.0, w.z)) * smoothstep(0.0, 14.0, away) * (1.0 - land);
  // Snow hangs in the valleys; summits and rooftops stand a little clearer.
  f += ${num(A.veil)} * land * (1.0 - f);
  f *= 1.0 - ${num(A.clear)} * land * smoothstep(10.0, 140.0, w.z);
  vec3 air = mix(${v3(A.col)}, ${v3(A.far)}, land);
  float tw = max(dot(normalize(dir.xy + 1e-5), ${v2([Math.cos(yaw), Math.sin(yaw)])}), 0.0);
  air += ${v3(S.glow, A.scatter)} * (tw * tw * tw);
  return mix(col, air, clamp(f, 0.0, 1.0));`,
  };
};

// effect(ctx): something more to draw in these looks, or null. See effects.js.
export const effect = (ctx) => null;
