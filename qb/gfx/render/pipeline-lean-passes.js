// Lighter versions of the post passes in pipeline-passes.js, for the
// picture drawn under `weight.lean` (pipeline-lean.js runs them). One set
// serves every quality level, so a change of level compiles nothing.

// Replaces one piece of a shader, and fails loudly where it is missing.
export function swap(src, from, to) {
  if (typeof from === "string" ? !src.includes(from) : !from.test(src)) throw new Error(`lean pass: no match for ${from}`);
  return src.replace(from, () => to);
}
const glf = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(v));

// Occlusion with `taps` readings, faded out by `far` yards. uGrid: scene
// pixels per texel, and which of them it reads.
export function leanAo(AO, { taps = 8, far = 100 } = {}) {
  let s = swap(AO, "uniform vec4 uUp;", "uniform vec4 uUp; uniform ivec2 uGrid;");
  s = swap(s, "px = cell * 2;", "px = cell * uGrid.x + uGrid.y;");
  s = swap(s, "const int N = 12;", `const int N = ${taps};`);
  s = swap(s, "if (d > 120.0)", `if (d > ${glf(far)})`);
  return swap(s, "smoothstep(65.0, 120.0, d)", `smoothstep(${glf(Math.round(far * 0.54))}, ${glf(far)}, d)`);
}

// Both of BLUR's passes in one: a 4x4 block holds each phase of the
// pattern once. Taps weigh by how near their depth lies to the surface
// through the center.
export const LEAN_BLUR = /* glsl */ `
uniform sampler2D tSrc; varying vec2 vUv;
ivec2 hi;
vec2 at(ivec2 q){ return texelFetch(tSrc, clamp(q, ivec2(0), hi), 0).rg; }
void main(){
  ivec2 q = ivec2(gl_FragCoord.xy);
  hi = textureSize(tSrc, 0) - 1;
  vec2 c = at(q);
  if (c.g > 100.0) { gl_FragColor = vec4(c, 0.0, 1.0); return; }
  float ax = at(q + ivec2(1, 0)).g - c.g, bx = c.g - at(q - ivec2(1, 0)).g;
  float ay = at(q + ivec2(0, 1)).g - c.g, by = c.g - at(q - ivec2(0, 1)).g;
  vec2 slope = clamp(vec2(abs(ax) < abs(bx) ? ax : bx, abs(ay) < abs(by) ? ay : by), -0.1 * c.g, 0.1 * c.g);
  float tol = 1.0 / (c.g * 0.025 + 0.06);
  float sum = 0.0, wsum = 0.0;
  for (int j = -1; j <= 2; j++) for (int i = -1; i <= 2; i++) {
    vec2 s = at(q + ivec2(i, j));
    float w = max(0.0, 1.0 - abs(s.g - c.g - dot(slope, vec2(i, j))) * tol);
    sum += s.r * w; wsum += w;
  }
  gl_FragColor = vec4(wsum > 0.01 ? sum / wsum : c.r, c.g, 0.0, 1.0);
}`;

// The bloom chain's first step, straight from the scene to a quarter of
// each side. Four filtered taps cover the 4x4 block and four more reach
// into its neighbors. Bright texels count for less, as in DOWN.
export const LEAN_FIRST = /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
vec4 held(vec2 o, float w){
  vec3 m = min(textureLod(tSrc, vUv + o * uTexel, 0.0).rgb, vec3(32.0));
  w /= 1.0 + dot(m, vec3(0.25, 0.5, 0.25));
  return vec4(m * w, w);
}
void main(){
  vec4 o = held(vec2(-1, -1), 1.0) + held(vec2(1, -1), 1.0) + held(vec2(-1, 1), 1.0) + held(vec2(1, 1), 1.0);
  o += held(vec2(-3, 0), 0.5) + held(vec2(3, 0), 0.5) + held(vec2(0, -3), 0.5) + held(vec2(0, 3), 0.5);
  gl_FragColor = vec4(o.rgb / o.a, 1.0);
}`;

// Two of DOWN's steps in one, to a quarter of each side. Filtered taps
// two texels apart read every texel, so small lights do not flicker.
// `uTexel` halved makes it one step.
export const LEAN_DOWN = /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
const float G[6] = float[6](0.6, 0.8, 1.0, 1.0, 0.8, 0.6);
void main(){
  vec3 o = vec3(0.0);
  for (int j = 0; j < 6; j++) for (int i = 0; i < 6; i++) {
    if ((i == 0 || i == 5) && (j == 0 || j == 5)) continue;
    o += textureLod(tSrc, vUv + (vec2(i, j) * 2.0 - 5.0) * uTexel, 0.0).rgb * (G[i] * G[j]);
  }
  // (The weights add up to 4.8 squared less the four corners.)
  gl_FragColor = vec4(min(o / 21.6, vec3(32.0)), 1.0);
}`;

// Every step back up in one pass, added onto the first step. uMix: the
// weights of the middle and the widest step.
export const LEAN_UP = /* glsl */ `
uniform sampler2D tMid, tWide; uniform vec2 uMix; varying vec2 vUv;
vec3 soft(sampler2D t){
  vec2 h = 0.5 / vec2(textureSize(t, 0));
  return (textureLod(t, vUv + h, 0.0).rgb + textureLod(t, vUv - h, 0.0).rgb
    + textureLod(t, vUv + vec2(h.x, -h.y), 0.0).rgb + textureLod(t, vUv + vec2(-h.x, h.y), 0.0).rgb) * 0.25;
}
void main(){
  vec3 o = soft(tMid) * uMix.x;
  if (uMix.y > 0.0) o += soft(tWide) * uMix.y;
  gl_FragColor = vec4(o, 1.0);
}`;

// The replay lens with fewer readings.
export const leanLens = (LENS, taps = 10) => swap(LENS, "const int N = 14;", `const int N = ${taps};`);

// One filtered reading of occlusion, and FINAL's four depth-aware ones
// only across an edge.
const OCCLUSION = `float occlusion(){
  if (uAo <= 0.0) return 1.0;
  float z = texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).r;
  float d = uProj.x * uProj.y / (uProj.y + (uProj.x - uProj.y) * z);
  if (d > 120.0) return 1.0;
  ivec2 top = textureSize(tAo, 0) - 1;
  vec2 f = (gl_FragCoord.xy - uLean.y) * uLean.x;
  vec2 one = textureLod(tAo, (f + 0.5) / vec2(top + 1), 0.0).rg;
  if (abs(one.g - d) < d * 0.04 + 0.05) return mix(1.0, one.r, uAo);
  ivec2 q = ivec2(floor(f));
  f = fract(f);
  float sum = 0.0, ws = 1e-4;
  for (int i = 0; i < 4; i++) {
    ivec2 o = ivec2(i & 1, i >> 1);
    vec2 s = texelFetch(tAo, clamp(q + o, ivec2(0), top), 0).rg;
    vec2 bw = mix(1.0 - f, f, vec2(o)) + 0.01;
    float w = bw.x * bw.y / (0.02 + abs(s.g - d) / d * 20.0);
    sum += s.r * w; ws += w;
  }
  return mix(1.0, sum / ws, uAo);
}`;

// uLean: x occlusion texels per pixel, y offset of the first in pixels,
// z one over what the bloom chain adds up to.
export function leanFinal(FINAL) {
  let s = swap(FINAL, "uniform float uEdges;", "uniform vec3 uLean; uniform float uEdges;");
  s = swap(s, /float occlusion\(\)\{[\s\S]*?\n\}/, OCCLUSION);
  return swap(s, ".rgb / 3.7 :", ".rgb * uLean.z :");
}
