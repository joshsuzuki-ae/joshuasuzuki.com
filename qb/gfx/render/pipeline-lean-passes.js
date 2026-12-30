// Lighter versions of the post passes in pipeline-passes.js, for the
// picture drawn under `weight.lean` (pipeline-lean.js sets them up).
// One set serves every quality level, so a change of level compiles
// nothing.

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

// Steps down the bloom chain. The first goes straight from the scene to
// a quarter of each side: four filtered taps cover the 4x4 block and
// four more reach into its neighbors, with bright texels counting for
// less as in DOWN. Later steps take five taps.
export const LEAN_DOWN = /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFirst; varying vec2 vUv;
vec3 tap(vec2 o){ return textureLod(tSrc, vUv + o * uTexel, 0.0).rgb; }
vec4 held(vec2 o, float w){
  vec3 m = min(tap(o), vec3(32.0));
  w /= 1.0 + dot(m, vec3(0.25, 0.5, 0.25));
  return vec4(m * w, w);
}
void main(){
  if (uFirst > 0.5) {
    vec4 o = held(vec2(-1, -1), 1.0) + held(vec2(1, -1), 1.0) + held(vec2(-1, 1), 1.0) + held(vec2(1, 1), 1.0);
    o += held(vec2(-3, 0), 0.5) + held(vec2(3, 0), 0.5) + held(vec2(0, -3), 0.5) + held(vec2(0, 3), 0.5);
    gl_FragColor = vec4(o.rgb / o.a, 1.0);
    return;
  }
  vec3 o = tap(vec2(0.0)) * 4.0 + tap(vec2(-1.5, -1.5)) + tap(vec2(1.5, -1.5)) + tap(vec2(-1.5, 1.5)) + tap(vec2(1.5, 1.5));
  gl_FragColor = vec4(min(o * 0.125, vec3(32.0)), 1.0);
}`;

// Steps back up: four filtered taps stand in for the 3x3 tent.
export const LEAN_UP = /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uGain; varying vec2 vUv;
void main(){
  vec2 t = uTexel * 0.6;
  vec3 o = textureLod(tSrc, vUv + t, 0.0).rgb + textureLod(tSrc, vUv - t, 0.0).rgb
    + textureLod(tSrc, vUv + vec2(t.x, -t.y), 0.0).rgb + textureLod(tSrc, vUv + vec2(-t.x, t.y), 0.0).rgb;
  gl_FragColor = vec4(o * 0.25 * uGain, 1.0);
}`;

// The replay lens with fewer readings.
export const leanLens = (LENS, taps = 8) => swap(LENS, "const int N = 14;", `const int N = ${taps};`);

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
