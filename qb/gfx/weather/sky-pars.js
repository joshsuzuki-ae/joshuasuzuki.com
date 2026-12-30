// Reading the cloud pictures of sky.js.
export const SKY_PARS = /* glsl */ `
uniform sampler2D tWxN;
uniform sampler2D tWxSky;
uniform float uWxProbe;
uniform vec4 uWxSky; // x: turn of the picture, yz: drift of the low scud, w: 1 with a picture
// Stops above or below the middle of the cloud deck along d.
float wxDeck(vec3 d, float turn){
  float up = max(d.z, 0.0);
  if (uWxSky.w > 0.5) {
    float az = atan(d.y, d.x + 1e-6) * 0.15915494 + turn + uWxSky.x;
    float el = asin(clamp(up, 0.0, 1.0)) * 0.63661977;
    return (textureLod(tWxSky, vec2(az, clamp(el, 0.002, 0.998)), 0.0).r - 0.5) * 4.0;
  }
  vec2 uv = d.xy / (up + 0.12);
  float a = textureLod(tWxN, uv * 0.16 + 0.3, 0.0).r, b = textureLod(tWxN, mat2(0.6, 0.8, -0.8, 0.6) * uv * 0.47, 0.0).g;
  return (a * 0.65 + b * 0.35 - 0.5) * 5.0;
}
// Separate clouds along d: x shading (-1..1), y cover.
vec2 wxCumulus(vec3 d, float turn){
  float up = max(d.z, 0.0);
  if (uWxSky.w > 0.5) {
    float az = atan(d.y, d.x + 1e-6) * 0.15915494 + turn + uWxSky.x;
    float el = clamp(asin(clamp(up, 0.0, 1.0)) * 0.63661977, 0.004, 0.996) * 0.5;
    return vec2(textureLod(tWxSky, vec2(az, el + 0.5), 0.0).r * 2.0 - 1.0, textureLod(tWxSky, vec2(az, el), 0.0).r);
  }
  float n = wxDeck(d, turn);
  return vec2(n * 0.3, smoothstep(0.3, 1.2, n));
}
// Ragged low cloud racing under the deck.
float wxScud(vec3 d){
  vec2 uv = d.xy / (max(d.z, 0.0) + 0.1);
  float a = textureLod(tWxN, uv * 0.11 + uWxSky.yz, 0.0).r;
  float b = textureLod(tWxN, mat2(0.8, 0.6, -0.6, 0.8) * uv * 0.31 + uWxSky.yz * 2.6, 0.0).g;
  return smoothstep(0.5, 0.78, a * 0.7 + b * 0.3) * smoothstep(0.04, 0.3, d.z);
}
`;
