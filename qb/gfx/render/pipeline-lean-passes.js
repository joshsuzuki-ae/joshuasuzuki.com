// Lighter versions of the post passes in pipeline-passes.js, for the
// picture drawn under `weight.lean` (pipeline-lean.js runs them).

// Replaces one piece of a shader, and fails loudly where it is missing.
export function swap(src, from, to) {
  if (typeof from === "string" ? !src.includes(from) : !from.test(src)) throw new Error(`lean pass: no match for ${from}`);
  return src.replace(from, () => to);
}
const glf = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(v));

// Occlusion on a grid `step` scene pixels apart, with `taps` readings.
// `far` is where it has faded out.
export function leanAo(AO, { step = 3, taps = 8, far = 100 } = {}) {
  let s = swap(AO, "px = cell * 2;", `px = cell * ${step} + ${step >> 1};`);
  s = swap(s, "const int N = 12;", `const int N = ${taps};`);
  s = swap(s, "if (d > 120.0)", `if (d > ${glf(far)})`);
  s = swap(s, "smoothstep(65.0, 120.0, d)", `smoothstep(${glf(Math.round(far * 0.54))}, ${glf(far)}, d)`);
  return s;
}

// One pass over a 4x4 block, which cancels one period of the pattern.
// Each tap weighs by how near its depth lies to the center's.
export const LEAN_BLUR = /* glsl */ `
uniform sampler2D tSrc; varying vec2 vUv;
void main(){
  ivec2 q = ivec2(gl_FragCoord.xy), hi = textureSize(tSrc, 0) - 1;
  vec2 c = texelFetch(tSrc, q, 0).rg;
  vec2 a = texelFetch(tSrc, min(q + ivec2(1, 0), hi), 0).rg, b = texelFetch(tSrc, max(q - ivec2(1, 0), ivec2(0)), 0).rg;
  vec2 e = texelFetch(tSrc, min(q + ivec2(0, 1), hi), 0).rg, f = texelFetch(tSrc, max(q - ivec2(0, 1), ivec2(0)), 0).rg;
  float ax = a.g - c.g, bx = c.g - b.g, ay = e.g - c.g, by = c.g - f.g;
  vec2 slope = clamp(vec2(abs(ax) < abs(bx) ? ax : bx, abs(ay) < abs(by) ? ay : by), -0.1 * c.g, 0.1 * c.g);
  float tol = 1.0 / (c.g * 0.025 + 0.06);
  float sum = 0.0, wsum = 1e-4;
  for (int j = -1; j <= 2; j++) for (int i = -1; i <= 2; i++) {
    vec2 s = texelFetch(tSrc, clamp(q + ivec2(i, j), ivec2(0), hi), 0).rg;
    float w = max(0.0, 1.0 - abs(s.g - c.g - dot(slope, vec2(i, j))) * tol);
    sum += s.r * w; wsum += w;
  }
  gl_FragColor = vec4(wsum > 0.01 ? sum / wsum : c.r, c.g, 0.0, 1.0);
}`;

// The first step of the bloom chain, straight from the scene to a quarter
// of each side. Four filtered taps cover the 4x4 block and four more
// reach into its neighbors. Bright texels count for less, as in DOWN.
export const LEAN_FIRST = /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
vec4 tap(vec2 o, float w){
  vec3 m = min(textureLod(tSrc, vUv + o * uTexel, 0.0).rgb, vec3(32.0));
  w /= 1.0 + dot(m, vec3(0.25, 0.5, 0.25));
  return vec4(m * w, w);
}
void main(){
  vec4 o = tap(vec2(-1, -1), 1.0) + tap(vec2(1, -1), 1.0) + tap(vec2(-1, 1), 1.0) + tap(vec2(1, 1), 1.0);
  o += tap(vec2(-3, 0), 0.5) + tap(vec2(3, 0), 0.5) + tap(vec2(0, -3), 0.5) + tap(vec2(0, 3), 0.5);
  gl_FragColor = vec4(o.rgb / o.a, 1.0);
}`;

// Later steps down: five filtered taps.
export const LEAN_DOWN = /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
vec3 tap(vec2 o){ return textureLod(tSrc, vUv + o * uTexel, 0.0).rgb; }
void main(){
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

const OCC = /float occlusion\(\)\{[\s\S]*?\n\}/;
const SMOOTH = /vec3 smoothEdge\([\s\S]*?\n\}/;
const FOUR = /else if \(uFilm\.z > 0\.0\) \{[\s\S]*?\n  \}\n/;

// `step`: scene pixels per occlusion texel. `how`:
//   "exact"  four depth-aware readings, as FINAL
//   "quick"  one filtered reading, and the four only across an edge
//   "plain"  one filtered reading
function occlusion(step, how) {
  const at = `(gl_FragCoord.xy - ${glf((step >> 1) + 0.5)}) / ${glf(step)}`;
  const four = `vec2 f = ${at};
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
  return mix(1.0, sum / ws, uAo);`;
  const one = `vec2 one = textureLod(tAo, (${at} + 0.5) / vec2(top + 1), 0.0).rg;`;
  if (how === "plain") return `float occlusion(){
  ivec2 top = textureSize(tAo, 0) - 1;
  ${one}
  return mix(1.0, one.r, uAo);
}`;
  return `float occlusion(){
  float z = texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).r;
  float d = uProj.x * uProj.y / (uProj.y + (uProj.x - uProj.y) * z);
  if (d > 120.0) return 1.0;
  ivec2 top = textureSize(tAo, 0) - 1;
  ${how === "quick" ? `${one}
  if (abs(one.g - d) < d * 0.04 + 0.05) return mix(1.0, one.r, uAo);` : ""}
  ${four}
}`;
}

// Edge smoothing from the four neighbors already read.
const QUICK_EDGE = `vec3 smoothEdge(vec3 h, vec3 hn, vec3 hs, vec3 he, vec3 hw, float expo, out float edge){
  float m = seen(h, expo), n = seen(hn, expo), s = seen(hs, expo), e = seen(he, expo), w = seen(hw, expo);
  float top = max(max(n, s), max(e, w));
  float lo = min(m, min(min(n, s), min(e, w))), hi = max(m, top), span = hi - lo;
  edge = smoothstep(0.1, 0.3, span) * uFilm.z;
  if (edge <= 0.0) return h;
  float lone = clamp(abs((n + s + e + w) * 0.25 - m) / span, 0.0, 1.0);
  bool level = abs(n + s - 2.0 * m) >= abs(e + w - 2.0 * m);
  bool up = level ? abs(n - m) > abs(s - m) : abs(e - m) > abs(w - m);
  vec3 cn = level ? (up ? hn : hs) : (up ? he : hw);
  h = mix(h, cn, max(0.12, lone * lone * 0.5) * edge);
  if (m > top) h = mix(h, (hn + hs + he + hw) * 0.25, edge * 0.4 * smoothstep(0.1, 0.35, m - top));
  return max(h, 0.0);
}`;

// FINAL for one set of choices. `ao` is false or { step, how }; `sum`
// is what the bloom chain adds up to; `edges` is "full", "quick" or
// "none"; `crisp` widens the sharpening that makes up for fewer pixels.
export function leanFinal(FINAL, { ao = { step: 3, how: "quick" }, sum = 3.7, edges = "full", crisp = 1 } = {}) {
  let s = swap(FINAL, "bool film = uFilm.x > 0.5;", "const bool film = true;");
  s = swap(s, "if (uFilm.x > 0.5) {", "{");
  s = swap(s, OCC, ao ? occlusion(ao.step, ao.how) : "float occlusion(){ return 1.0; }");
  if (!ao) s = swap(s, /float lit = smoothstep[\s\S]*?k \*= min\(ka, vec3\(1\.0\)\) \* /, "k *= ");
  if (sum !== 3.7) s = swap(s, ".rgb / 3.7 :", `.rgb / ${sum.toFixed(4)} :`);
  if (edges !== "full") {
    s = swap(s, FOUR, "");
    s = swap(s, "if (uFilm.z > 0.0 && uEdges > 0.5) h = smoothEdge(h, hn, hs, he, hw, expo, edge);", edges === "none" ? "" : "if (uFilm.z > 0.0) h = smoothEdge(h, hn, hs, he, hw, expo, edge);");
    s = swap(s, SMOOTH, edges === "none" ? "" : QUICK_EDGE);
  }
  if (crisp !== 1) {
    s = swap(s, "(-0.16 * uSharp)", `(${(-0.16 * crisp).toFixed(3)} * uSharp)`);
    s = swap(s, "0.6, 1.6), 0.0, 1.0);", "0.55, 1.7), 0.0, 1.0);");
  }
  return s;
}
