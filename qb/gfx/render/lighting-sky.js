import { THREE } from "./shared.js";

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
  gold: 0,      // late sun: golden cloud and warm air low on the sun's side
  halo: 0,      // how far the whole dome brightens toward the sun
  rich: 0,      // how far open sky is drawn toward a fuller blue
  turn: 0,      // radians the panorama is turned from lining up with the sun
};

export const skyLook = (look) => {
  const S = { ...SKY_LOOK, ...(look.skyFinish || {}) };
  if (look.skyWarm !== undefined) S.warm = look.skyWarm;
  if (look.glare !== undefined) S.glow = look.glare;
  return S;
};

// Uniforms beside uGxSkyA and uGxSkyB.
export const skyUniforms = (S) => ({ uGxSkyC: { value: new THREE.Vector4(S.gold, S.halo, S.rich, 0) } });

export const SKY_LOOK_PARS = /* glsl */ `
uniform vec4 uGxSkyA; // gain, deep, cloud, haze
uniform vec4 uGxSkyB; // warm, glow, mean brightness, probe
uniform vec3 uGxSkyHaze;
uniform vec3 uGxSkyProbe;
uniform vec4 uGxSkyC; // gold, halo, rich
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
  float gold = uGxSkyC.x, halo = uGxSkyC.y, rich = uGxSkyC.z;
  vec3 amber = hue / max(dot(hue, W), 1e-3);
  float side = dot(normalize(d.xy + 1e-4), normalize(uSunDir.xy + 1e-4)) * 0.5 + 0.5;
  float fall = 1.0;
  // Open sky, pale low sky included.
  float airy = smoothstep(0.06, 0.3, (c.b - c.r) / max(c.b, 1e-4)) * (1.0 - smoothstep(1.3, 2.4, rel));
  if (rich > 0.0) {
    // Open sky drawn toward a fuller blue at its own brightness.
    float rl = dot(o, W);
    vec3 blue = mix(vec3(0.76, 1.02, 1.5), vec3(0.6, 1.03, 1.9), smoothstep(0.05, 0.3, up));
    blue = mix(blue, vec3(0.58, 1.0, 2.2), smoothstep(0.3, 0.65, up));
    blue /= dot(blue, W);
    o = max(mix(o, rl * blue, rich * airy), 0.0);
  }
  if (halo > 0.0) {
    // The whole dome brightens toward the sun and deepens away from it,
    // as a scanned sky does. Cloud follows a little less.
    float ang = acos(clamp(dot(d, uSunDir), -1.0, 1.0));
    fall = 0.36 + 2.4 * exp(-ang * 1.85);
    o *= max(mix(1.0, fall, halo * mix(0.75, 1.0, airy)), 0.15);
  }
  if (gold > 0.0) {
    float gl = dot(o, W);
    // Cloud takes the color of the low sun on its bright faces and keeps
    // a cooler, duskier base.
    float lit = smoothstep(1.1, 2.8, rel);
    vec3 tinted = gl * mix(vec3(0.94, 0.97, 1.18) * 0.88, mix(vec3(1.0), amber, 0.9) * 1.08, lit);
    o = mix(o, tinted, clamp(gold * (1.0 - airy) * 0.85, 0.0, 1.0));
    // A warm band low on the sun's side, reaching a little way round.
    float band = exp(-up * 5.0) * (0.2 + 0.8 * side * side * side);
    o = mix(o, gl * amber * 1.1, clamp(gold * band * 0.8, 0.0, 1.0));
  }
  o *= uGxSkyA.x;
  vec3 air = uGxSkyHaze * (0.9 + 0.5 * s * s);
  if (halo > 0.0) air *= clamp(mix(1.0, fall * 1.2, halo), 0.5, 2.0);
  if (gold > 0.0) air *= mix(vec3(1.0), amber * (0.95 + 0.4 * side * side), clamp(gold * (0.25 + 0.6 * side * side), 0.0, 1.0));
  o = mix(o, air, uGxSkyA.w * exp(-up * 9.0));
  // Forward scatter in the air around the sun, and its disc.
  float g = 0.76, mie = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * s, 1.5);
  o += uSunCol * uGxSkyB.y * (0.0045 * mie + 0.22 * pow(s, 500.0) + 12.0 * smoothstep(0.99988, 0.99996, s));
  c = mix(c, o, above);
}`;

export const SKY_PROBE_GLSL = `c += uGxSkyProbe * (uGxSkyB.w * smoothstep(-0.1, 0.7, d.z));`;
