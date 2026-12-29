// The sky as seen over the stadium: the scanned panorama, deepened
// overhead, paler toward the horizon, with clouds that keep their form
// and a glow around the sun. Only the dome on screen takes this; the
// light captured from the sky stays as scanned.

export const SKY_LOOK = {
  gain: 1,      // brightness of the dome on screen
  deep: 0.15,   // how much deeper and bluer the clear sky overhead
  cloud: 0.15,  // contrast between clouds and clear sky
  haze: 0.35,   // how far the low sky melts into the haze
  warm: 0.3,    // how far low air takes the sun's color
  glow: 1,      // scale of the glow around the sun
  turn: 0,      // radians the panorama is turned from lining up with the sun
};

export const skyLook = (look) => {
  const S = { ...SKY_LOOK, ...(look.skyFinish || {}) };
  if (look.skyWarm !== undefined) S.warm = look.skyWarm;
  if (look.glare !== undefined) S.glow = look.glare;
  return S;
};

export const SKY_LOOK_PARS = /* glsl */ `
uniform vec4 uGxSkyA; // gain, deep, cloud, haze
uniform vec4 uGxSkyB; // warm, glow, mean brightness, probe
uniform vec3 uGxSkyHaze;
uniform vec3 uGxSkyProbe;
`;

export const SKY_LOOK_GLSL = /* glsl */ `{
  const vec3 W = vec3(0.2126, 0.7152, 0.0722);
  float up = max(d.z, 0.0), above = smoothstep(-0.02, 0.01, d.z);
  float s = max(dot(d, uSunDir), 0.0);
  vec3 hue = uSunCol / max(max(uSunCol.r, max(uSunCol.g, uSunCol.b)), 1e-3);
  float l = dot(c, W), mean = uGxSkyB.z;
  // Clear sky is blue and darker than cloud.
  float clear = smoothstep(0.08, 0.4, (c.b - c.r) / max(c.b, 1e-4)) * (1.0 - smoothstep(1.2, 2.6, l / mean));
  float high = smoothstep(0.05, 0.7, up);
  vec3 deeper = c * mix(vec3(1.0), vec3(0.72, 0.9, 1.12), uGxSkyA.y * clear * (0.35 + 0.65 * high));
  // Clouds stand out from the sky behind them and roll off softly.
  float rel = l / mean;
  float shaped = rel * (1.0 + uGxSkyA.z * (smoothstep(0.8, 2.2, rel) - 0.35 * clear));
  shaped = shaped / (1.0 + 0.06 * uGxSkyA.z * max(shaped - 2.0, 0.0));
  vec3 o = deeper * (shaped / max(rel, 1e-4));
  o *= mix(vec3(1.0), hue, 0.35 * (1.0 - clear) * uGxSkyB.x);
  // Low air: warmer toward the sun, and melting into the haze.
  float low = exp(-up * 5.0);
  float ol = dot(o, W);
  o = mix(o, mix(vec3(ol), ol * hue, 0.6) * 1.1, low * uGxSkyB.x * (0.4 + 0.6 * s * s));
  o *= uGxSkyA.x;
  vec3 air = uGxSkyHaze * (0.9 + 0.5 * s * s);
  o = mix(o, air, uGxSkyA.w * exp(-up * 9.0));
  // Forward scatter in the air around the sun, and its disc.
  float g = 0.76, mie = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * s, 1.5);
  o += uSunCol * uGxSkyB.y * (0.0045 * mie + 0.22 * pow(s, 500.0) + 12.0 * smoothstep(0.99988, 0.99996, s));
  c = mix(c, o, above);
}`;

export const SKY_PROBE_GLSL = `c += uGxSkyProbe * (uGxSkyB.w * smoothstep(-0.1, 0.7, d.z));`;
