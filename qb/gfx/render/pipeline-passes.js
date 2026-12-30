// Shaders of the frame's post passes.
export const VERT = `varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// Occlusion from resolved depth. r: visibility, g: view depth.
export const AO = /* glsl */ `
uniform highp sampler2D tDepth; uniform vec4 uProj; uniform vec2 uTexel; uniform vec4 uUp; varying vec2 vUv;
ivec2 top;
float depthAt(ivec2 q){ float z = texelFetch(tDepth, clamp(q, ivec2(0), top), 0).r; return uProj.x * uProj.y / (uProj.y + (uProj.x - uProj.y) * z); }
vec3 posAt(ivec2 q, float d){ return vec3(((vec2(q) + 0.5) * uTexel * 2.0 - 1.0) * uProj.zw * d, -d); }
vec3 at(ivec2 q){ return posAt(q, depthAt(q)); }
// 4x4 ordered pattern; the blur that follows cancels exactly one period.
const float BAYER[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.);
void main(){
  top = ivec2(1.0 / uTexel + 0.5) - 1;
  ivec2 cell = ivec2(gl_FragCoord.xy), px = cell * 2;
  float d = depthAt(px);
  if (d > 120.0) { gl_FragColor = vec4(1.0, min(d, 1000.0), 0.0, 1.0); return; }
  vec3 p = posAt(px, d);
  // Height over the turf. Blades of grass neither face nor occlude here.
  float h = dot(p, uUp.xyz) + uUp.w;
  float turf = 1.0 - smoothstep(0.06, 0.12, h);
  vec3 n = uUp.xyz;
  if (turf < 1.0) {
    vec3 l = p - at(px - ivec2(1, 0)), r = at(px + ivec2(1, 0)) - p;
    vec3 b = p - at(px - ivec2(0, 1)), t = at(px + ivec2(0, 1)) - p;
    vec3 m = cross(abs(l.z) < abs(r.z) ? l : r, abs(b.z) < abs(t.z) ? b : t);
    n = normalize(mix(normalize(m + 1e-12), uUp.xyz, turf));
  }
  int idx = (cell.x & 3) + (cell.y & 3) * 4;
  float jit = (BAYER[idx] + 0.5) / 16.0, jit2 = fract(jit * 7.0 + 0.31);
  float radius = clamp(0.55 + d * 0.03, 0.6, 1.9);
  float span = min(radius / d * 0.5 / uProj.w, 0.075);
  radius = span * d * 2.0 * uProj.w;
  span /= uTexel.y;
  float inv = 1.0 / (radius * radius), occ = 0.0;
  const int N = 12;
  const mat2 TURN = mat2(-0.73736, 0.67549, -0.67549, -0.73736);
  vec2 dir = vec2(cos(jit * 6.2831853), sin(jit * 6.2831853));
  for (int i = 0; i < N; i++) {
    float k = (float(i) + jit2) / float(N);
    dir = TURN * dir;
    vec3 q = at(px + ivec2(floor(dir * span * (0.06 + 0.94 * k * k) + 0.5)));
    vec3 v = q - p;
    float vv = dot(v, v);
    float fall = clamp(1.0 - vv * inv, 0.0, 1.0);
    float qh = dot(q, uUp.xyz) + uUp.w;
    // (On the turf, only what stands above the blades occludes.)
    fall *= mix(1.0, smoothstep(0.05, 0.2, qh), turf);
    occ += max(0.0, dot(v, n) * inversesqrt(vv + 1e-5) - 0.18) * fall;
  }
  float ao = clamp(1.0 - occ / float(N) * 3.0 * mix(1.0, 1.1, turf), 0.0, 1.0);
  ao = max(ao, 0.2);
  // Blades share the depth of the ground under them, so the blur holds.
  float down = -dot(p, uUp.xyz) / d;
  float kept = h < 0.07 && down > 0.05 ? clamp(uUp.w / down, d, d + 1.0) : d;
  gl_FragColor = vec4(mix(ao, 1.0, smoothstep(65.0, 120.0, d)), kept, 0.0, 1.0);
}`;

export const BLUR = /* glsl */ `
uniform sampler2D tSrc; uniform ivec2 uStep; varying vec2 vUv;
void main(){
  ivec2 q = ivec2(gl_FragCoord.xy), hi = textureSize(tSrc, 0) - 1;
  vec2 c = texelFetch(tSrc, q, 0).rg;
  vec2 a = texelFetch(tSrc, clamp(q + uStep, ivec2(0), hi), 0).rg, b = texelFetch(tSrc, clamp(q - uStep, ivec2(0), hi), 0).rg;
  // Follow the slope of the surface, so grazing turf still blurs.
  float da = a.g - c.g, db = c.g - b.g;
  float slope = abs(da) < abs(db) ? da : db;
  slope = clamp(slope, -0.1 * c.g, 0.1 * c.g);
  float tol = 1.0 / (c.g * 0.02 + 0.06);
  float sum = c.r, wsum = 1.0;
  for (int i = 1; i <= 3; i++) {
    vec2 s0 = i == 1 ? a : texelFetch(tSrc, min(q + uStep * i, hi), 0).rg;
    vec2 s1 = i == 1 ? b : texelFetch(tSrc, max(q - uStep * i, ivec2(0)), 0).rg;
    // Weights sum evenly over each of the four pattern phases.
    float g = i == 1 ? 0.9 : (i == 2 ? 0.5 : 0.1);
    float f = float(i) * slope;
    float w0 = g * max(0.0, 1.0 - abs(s0.g - c.g - f) * tol), w1 = g * max(0.0, 1.0 - abs(s1.g - c.g + f) * tol);
    sum += s0.r * w0 + s1.r * w1; wsum += w0 + w1;
  }
  gl_FragColor = vec4(sum / wsum, c.g, 0.0, 1.0);
}`;

export const DOWN = /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFirst; varying vec2 vUv;
vec3 tap(vec2 o){ return texture2D(tSrc, vUv + o * uTexel).rgb; }
// Bright single texels count for less, so glints do not sparkle.
vec4 box(vec3 a, vec3 b, vec3 c, vec3 d, float w){
  vec3 m = min((a + b + c + d) * 0.25, vec3(32.0));
  if (uFirst > 0.5) w /= 1.0 + dot(m, vec3(0.25, 0.5, 0.25));
  return vec4(m * w, w);
}
void main(){
  vec3 a = tap(vec2(-2, 2)), b = tap(vec2(0, 2)), c = tap(vec2(2, 2));
  vec3 d = tap(vec2(-2, 0)), e = tap(vec2(0, 0)), f = tap(vec2(2, 0));
  vec3 g = tap(vec2(-2, -2)), h = tap(vec2(0, -2)), i = tap(vec2(2, -2));
  vec3 j = tap(vec2(-1, 1)), k = tap(vec2(1, 1)), l = tap(vec2(-1, -1)), m = tap(vec2(1, -1));
  vec4 o = box(j, k, l, m, 0.5) + box(a, b, d, e, 0.125) + box(b, c, e, f, 0.125) + box(d, e, g, h, 0.125) + box(e, f, h, i, 0.125);
  gl_FragColor = vec4(o.rgb / o.a, 1.0);
}`;

export const UP = /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uGain; varying vec2 vUv;
void main(){
  vec2 t = uTexel;
  vec3 o = texture2D(tSrc, vUv).rgb * 4.0;
  o += (texture2D(tSrc, vUv + vec2(t.x, 0)).rgb + texture2D(tSrc, vUv - vec2(t.x, 0)).rgb + texture2D(tSrc, vUv + vec2(0, t.y)).rgb + texture2D(tSrc, vUv - vec2(0, t.y)).rgb) * 2.0;
  o += texture2D(tSrc, vUv + t).rgb + texture2D(tSrc, vUv - t).rgb + texture2D(tSrc, vUv + vec2(t.x, -t.y)).rgb + texture2D(tSrc, vUv + vec2(-t.x, t.y)).rgb;
  gl_FragColor = vec4(o / 16.0 * uGain, 1.0);
}`;

// Meters the frame into one texel and eases toward it. r: stops of
// correction, eased. g: what was measured.
export const METER = /* glsl */ `
uniform sampler2D tSrc, tWas; uniform vec4 uMeter; varying vec2 vUv; // exposure, reference in stops, ease, strength
void main(){
  float sum = 0.0, ws = 0.0;
  for (int j = 0; j < 6; j++) for (int i = 0; i < 8; i++) {
    vec2 uv = (vec2(float(i), float(j)) + 0.5) / vec2(8.0, 6.0);
    vec2 q = (uv - vec2(0.5, 0.45)) * vec2(1.6, 2.0);
    float w = exp(-dot(q, q) * 2.0);
    float y = dot(texture2D(tSrc, uv).rgb, vec3(0.2126, 0.7152, 0.0722)) * uMeter.x;
    sum += clamp(log2(y + 0.004), -7.0, 2.0) * w; ws += w;
  }
  float off = uMeter.y - sum / ws;
  // A dead band, so ordinary framing moves nothing.
  off = sign(off) * max(abs(off) - 0.25, 0.0);
  float want = clamp(off * uMeter.w, -0.4, 0.4);
  float was = texelFetch(tWas, ivec2(0), 0).r;
  if (!(abs(was) < 4.0)) was = want;
  gl_FragColor = vec4(mix(was, want, uMeter.z), sum / ws, 0.0, 1.0);
}`;

// Replay lens at half size: depth of field and the blur of a moving
// camera. rgb: blurred light, a: how much of it to lay over the frame.
export const LENS = /* glsl */ `
uniform sampler2D tColor; uniform highp sampler2D tDepth; uniform vec4 uProj; uniform vec2 uTexel;
uniform vec4 uLens; // focus distance, blur scale, most blur in pixels, depth kept sharp
uniform mat4 uMove; // this frame's clip space to the last one's
uniform float uShutter; varying vec2 vUv;
float depthAt(vec2 uv){ float z = textureLod(tDepth, uv, 0.0).r; return uProj.x * uProj.y / (uProj.y + (uProj.x - uProj.y) * z); }
float coc(float d){
  float off = d - uLens.x;
  off = sign(off) * max(abs(off) - uLens.w, 0.0);
  // What lies in front blurs less, so near players stay readable.
  return clamp(off / max(d, 0.5) * uLens.y * (off < 0.0 ? 0.5 : 1.0), -uLens.z, uLens.z);
}
void main(){
  float z = textureLod(tDepth, vUv, 0.0).r;
  float d = uProj.x * uProj.y / (uProj.y + (uProj.x - uProj.y) * z);
  float c0 = coc(d), r = abs(c0);
  vec2 mv = vec2(0.0);
  if (uShutter > 0.0) {
    vec4 was = uMove * vec4(vUv * 2.0 - 1.0, min(z, 0.9999) * 2.0 - 1.0, 1.0);
    mv = (vUv - (was.xy / max(was.w, 1e-4) * 0.5 + 0.5)) / uTexel * uShutter;
    // The subject the camera follows stays sharp.
    mv *= smoothstep(uLens.w, uLens.w * 3.0 + 2.0, abs(d - uLens.x));
    float l = length(mv);
    if (l > uLens.z * 2.0) mv *= uLens.z * 2.0 / l;
  }
  float ml = length(mv);
  vec3 c = textureLod(tColor, vUv, 0.0).rgb;
  float amount = smoothstep(0.6, 3.0, max(r, ml * 0.5));
  if (amount <= 0.0) { gl_FragColor = vec4(c, 0.0); return; }
  float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 sum = c; float ws = 1.0;
  const int N = 14;
  for (int i = 0; i < N; i++) {
    float t = (float(i) + 0.5) / float(N), a = float(i) * 2.399963 + jit * 6.2831853;
    float rr = sqrt(t) * r;
    vec2 o = vec2(cos(a), sin(a)) * rr + mv * (fract(t * 5.0 + jit) - 0.5);
    vec2 uv = vUv + o * uTexel;
    float dq = depthAt(uv), cq = abs(coc(dq));
    // A sharp surface does not bleed into the blur behind it.
    float w = dq < d ? clamp(cq - rr + 1.0 + ml * 0.25, 0.0, 1.0) : 1.0;
    vec3 s = min(textureLod(tColor, uv, 0.0).rgb, vec3(12.0));
    sum += s * w; ws += w;
  }
  gl_FragColor = vec4(sum / ws, amount);
}`;

export const FINAL = /* glsl */ `
uniform sampler2D tColor, tAo, tBloom, tLocal, tMeter, tLens; uniform highp sampler2D tDepth; uniform highp sampler3D tLut;
uniform vec2 uTexel; uniform vec4 uProj; uniform float uExposure, uBloom, uAo, uSharp, uVignette, uGrade, uClarity; varying vec2 vUv;
uniform vec4 uFilm; // x: 1 for the newer finish, y: local tone mapping, z: anti-aliasing, w: grain
uniform float uEdges; // 1 where the scene has fewer than four samples
uniform vec4 uMore; // x: metering on, y: lens on, z: grain seed, w: middle grey in stops
const vec3 Y = vec3(0.2126, 0.7152, 0.0722);
vec3 curve(vec3 c){ return max((c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081), 0.0); }
// ACES fitted (Hill), blended partway toward a curve on one brightness
// value, so team colors hold their hue and highlights roll off gently.
vec3 tone(vec3 c){
  const mat3 I = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 O = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  const vec3 A = vec3(0.2722, 0.6741, 0.0537);
  vec3 a = max(I * c, 0.0);
  vec3 per = curve(a);
  float y = max(dot(a, A), 1e-5);
  vec3 held = a * (curve(vec3(y)).x / y);
  float pk = max(held.r, max(held.g, held.b));
  float hy = min(dot(held, A), 1.0);
  if (uFilm.x > 0.5) {
    // Ease toward the gamut's edge before reaching it, and hold hue
    // further up the highlights.
    float room = max(1.0 - hy, 1e-4), reach = (pk - hy) / room;
    if (reach > 0.85) { float e = 0.85 + 0.15 * (1.0 - exp(-(reach - 0.85) / 0.15)); held = hy + (held - hy) * (e / reach); }
    return clamp(O * mix(per, held, 0.38 * (1.0 - smoothstep(1.2, 6.0, y))), 0.0, 1.0);
  }
  if (pk > 1.0) held = hy + (held - hy) * ((1.0 - hy) / max(pk - hy, 1e-4));
  return clamp(O * mix(per, held, 0.3 * (1.0 - smoothstep(1.0, 4.0, y))), 0.0, 1.0);
}
vec3 srgb(vec3 c){ return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float occlusion(){
  if (uAo <= 0.0) return 1.0;
  float z = texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).r;
  float d = uProj.x * uProj.y / (uProj.y + (uProj.x - uProj.y) * z);
  vec2 f = gl_FragCoord.xy * 0.5 - 0.25;
  ivec2 q = ivec2(floor(f)), top = textureSize(tAo, 0) - 1;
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
}
float noise(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
// Brightness squeezed toward what the eye sees, for finding edges.
float seen(vec3 c, float e){ float y = dot(c, Y) * e; return sqrt(y / (1.0 + y)); }
// How far along an edge its step lies, from two readings at 1.5 and 4 texels.
float edgeRun(float a, float b, float thr){
  a = abs(a); b = abs(b);
  return a > thr ? 1.5 * thr / a : b > thr ? 1.5 + 2.5 * (thr - a) / max(b - a, 1e-4) : 6.0;
}
// Smoothing for a scene drawn with two samples a pixel. It reaches
// gentler contrast than the four-sample path, leans on detail finer than
// a pixel, and follows long steps only halfway, since MSAA has already
// covered part of each texel.
vec3 smoothEdge(vec3 h, vec3 hn, vec3 hs, vec3 he, vec3 hw, float expo, out float edge){
  float m = seen(h, expo), n = seen(hn, expo), s = seen(hs, expo), e = seen(he, expo), w = seen(hw, expo);
  float lo = min(m, min(min(n, s), min(e, w))), hi = max(m, max(max(n, s), max(e, w))), span = hi - lo;
  edge = smoothstep(0.08, 0.22, span) * min(uFilm.z * 1.25, 1.0);
  if (edge <= 0.0) return h;
  float lone = clamp(abs((n + s + e + w) * 0.25 - m) / span, 0.0, 1.0);
  bool level = abs(n + s - 2.0 * m) >= abs(e + w - 2.0 * m);
  bool up = level ? abs(n - m) > abs(s - m) : abs(e - m) > abs(w - m);
  vec3 cn = level ? (up ? hn : hs) : (up ? he : hw);
  vec2 dir = (level ? vec2(0.0, 1.0) : vec2(1.0, 0.0)) * (up ? 1.0 : -1.0);
  vec2 along = vec2(dir.y, dir.x) * uTexel, at = vUv + dir * uTexel * 0.5;
  float g0 = seen((h + cn) * 0.5, expo), thr = span * 0.3;
  float g1 = seen(textureLod(tColor, at + along * 1.5, 0.0).rgb, expo) - g0, g2 = seen(textureLod(tColor, at - along * 1.5, 0.0).rgb, expo) - g0;
  float g3 = seen(textureLod(tColor, at + along * 4.0, 0.0).rgb, expo) - g0, g4 = seen(textureLod(tColor, at - along * 4.0, 0.0).rgb, expo) - g0;
  float d1 = edgeRun(g1, g3, thr), d2 = edgeRun(g2, g4, thr), d = min(d1, d2);
  float gEnd = d1 < d2 ? (d1 < 1.5 ? g1 : g3) : (d2 < 1.5 ? g2 : g4);
  float stair = d < 6.0 && ((gEnd < 0.0) != (m < g0)) ? 0.5 * (0.5 - d / (d1 + d2)) : 0.0;
  h = mix(h, cn, max(stair, lone * lone * 0.5) * edge);
  float top = max(max(n, s), max(e, w));
  if (m > top) h = mix(h, (hn + hs + he + hw) * 0.25, edge * 0.4 * smoothstep(0.1, 0.35, m - top));
  return max(h, 0.0);
}
void main(){
  vec3 h = max(texture2D(tColor, vUv).rgb, 0.0);
  float ao = occlusion();
  bool film = uFilm.x > 0.5;
  float expo = uExposure;
  if (uMore.x > 0.5) expo *= exp2(texelFetch(tMeter, ivec2(0), 0).r);
  vec3 hn = texture2D(tColor, vUv + vec2(0, 1) * uTexel).rgb, hs = texture2D(tColor, vUv + vec2(0, -1) * uTexel).rgb;
  vec3 he = texture2D(tColor, vUv + vec2(1, 0) * uTexel).rgb, hw = texture2D(tColor, vUv + vec2(-1, 0) * uTexel).rgb;
  float edge = 0.0, soft = 0.0;
  if (uFilm.z > 0.0 && uEdges > 0.5) h = smoothEdge(h, hn, hs, he, hw, expo, edge);
  else if (uFilm.z > 0.0) {
    // What MSAA leaves: hard steps inside surfaces and lone bright texels.
    float m = seen(h, expo), n = seen(hn, expo), s = seen(hs, expo), e = seen(he, expo), w = seen(hw, expo);
    float lo = min(m, min(min(n, s), min(e, w))), hi = max(m, max(max(n, s), max(e, w))), span = hi - lo;
    edge = smoothstep(0.16, 0.36, span) * uFilm.z;
    if (edge > 0.0) {
      float avg = (n + s + e + w) * 0.25;
      float lone = clamp(abs(avg - m) / span, 0.0, 1.0);
      float horiz = abs(n + s - 2.0 * m), vert = abs(e + w - 2.0 * m);
      vec2 dir = horiz >= vert ? vec2(0.0, abs(n - m) > abs(s - m) ? 1.0 : -1.0) : vec2(abs(e - m) > abs(w - m) ? 1.0 : -1.0, 0.0);
      // Along the edge, which way it runs on.
      vec2 along = vec2(dir.y, dir.x) * uTexel;
      vec2 at = vUv + dir * uTexel * 0.5;
      float g0 = seen(texture2D(tColor, at).rgb, expo);
      float g1 = seen(texture2D(tColor, at + along * 1.5).rgb, expo) - g0, g2 = seen(texture2D(tColor, at - along * 1.5).rgb, expo) - g0;
      float g3 = seen(texture2D(tColor, at + along * 4.0).rgb, expo) - g0, g4 = seen(texture2D(tColor, at - along * 4.0).rgb, expo) - g0;
      float thr = span * 0.2;
      float d1 = abs(g1) > thr ? 1.0 : abs(g3) > thr ? 3.0 : 8.0, d2 = abs(g2) > thr ? 1.0 : abs(g4) > thr ? 3.0 : 8.0;
      float gEnd = d1 < d2 ? (d1 < 2.0 ? g1 : g3) : (d2 < 2.0 ? g2 : g4);
      float stair = min(d1, d2) < 8.0 && ((gEnd < 0.0) != (m < g0)) ? 0.5 - min(d1, d2) / (d1 + d2) : 0.0;
      float sub = lone * lone * 0.3;
      h = max(mix(h, texture2D(tColor, vUv + dir * uTexel * max(stair, sub)).rgb, edge), 0.0);
      // A lone sparkle is drawn toward its neighbors.
      float top = max(max(n, s), max(e, w));
      if (m > top) h = mix(h, (hn + hs + he + hw) * 0.25, edge * 0.4 * smoothstep(0.1, 0.35, m - top));
    }
  }
  if (uMore.y > 0.5) {
    vec4 L = texture2D(tLens, vUv);
    soft = L.a;
    h = mix(h, L.rgb, soft);
  }
  bool chain = uBloom > 0.0 || uClarity > 0.0 || uFilm.y > 0.0;
  vec3 bl = chain ? texture2D(tBloom, vUv).rgb / 3.7 : vec3(0.0);
  vec3 k = vec3(1.0);
  if (uClarity > 0.0 || uFilm.y > 0.0) {
    // Edge-aware local contrast: detail at a player's scale is lifted,
    // while large steps such as the stadium's shadow get no halo.
    float here = log2(dot(h, Y) + 0.03);
    float mid = log2(dot(texture2D(tLocal, vUv).rgb, Y) + 0.03);
    float wide = log2(dot(bl, Y) + 0.03);
    float ev = here - mid, ev2 = mid - wide;
    float lift = ev * uClarity / (1.0 + ev * ev * 0.8) + ev2 * 0.1 * (film ? min(uClarity * 4.0, 1.0) : 1.0) / (1.0 + ev2 * ev2);
    lift = clamp(lift, -0.8, 0.8);
    if (uFilm.y > 0.0) {
      // Broad shade opens and broad highlights are held. Where the
      // surroundings say little about this pixel, it speaks for itself.
      float base = mix(mid, wide, 0.5);
      float trust = 1.0 / (1.0 + (here - base) * (here - base) * 0.6);
      float rel = mix(here, base, 0.35 + 0.65 * trust) + log2(expo) - uMore.w;
      float adj = rel < 0.0 ? max(-rel - 1.0, 0.0) * 0.3 : -max(rel - 1.3, 0.0) * 0.3;
      lift += clamp(adj, -0.5, 0.7) * uFilm.y;
    }
    k = vec3(exp2(lift));
  }
  // Occlusion with some bounce color left in; it counts for less in sun.
  float lit = smoothstep(0.25, 1.2, dot(h, Y) * expo);
  float o1 = mix(ao, 1.0, 0.4 * lit);
  vec3 hue = h / max(max(h.r, max(h.g, h.b)), 1e-4);
  vec3 ka = max(vec3(o1), ((o1 * (2.0404 * hue - 0.3324) + (-4.7951 * hue + 0.6417)) * o1 + (2.7552 * hue + 0.6903)) * o1);
  k *= min(ka, vec3(1.0)) * (1.0 - uBloom * 0.3) * expo;
  vec3 glow = bl * uBloom * expo * vec3(1.04, 1.0, 0.95);
  if (film) {
    // Less veil from the mid-tones, more from what is truly bright.
    float by = dot(bl, Y) * expo;
    glow *= mix(0.7, 1.35, smoothstep(0.2, 2.5, by));
  }
  vec2 qv = vUv - 0.5;
  float vig = 1.0 - uVignette * smoothstep(0.2, 0.85, length(qv * vec2(1.0, 0.9)));
  k *= vig; glow *= vig;

  vec3 c = tone(h * k + glow);
  // Neighbors' brightness scales by the center's ratio, which saves four
  // passes through the curve.
  float lc = dot(c, Y), ky = dot(k, Y), gy = dot(glow, Y);
  float ratio = lc / max(dot(h, Y) * ky + gy, 1e-4);
  #define NB(v) min(ratio * (dot(v, Y) * ky + gy), 1.0)
  float ln = NB(hn), ls = NB(hs), le = NB(he), lw = NB(hw);
  float lo = min(lc, min(min(ln, ls), min(le, lw))), hi = max(lc, max(max(ln, ls), max(le, lw)));
  float amp = sqrt(clamp(min(lo, 1.0 - hi) / max(hi, 1e-3), 0.0, 1.0)) * (-0.16 * uSharp) * (1.0 - edge) * (1.0 - soft);
  float sh = clamp((lc + (ln + ls + le + lw) * amp) / (1.0 + 4.0 * amp), 0.0, 1.0);
  c = clamp(c * clamp((sh + 0.004) / (lc + 0.004), 0.6, 1.6), 0.0, 1.0);
  vec3 o = srgb(c);
  vec3 g = texture(tLut, o * (31.0 / 32.0) + 0.5 / 32.0).rgb;
  o = mix(o, g, uGrade);
  o += (noise(gl_FragCoord.xy) - 0.5) / 255.0;
  if (uFilm.w > 0.0) {
    vec2 p = gl_FragCoord.xy + uMore.z * vec2(37.0, 17.0);
    float gr = noise(p) + noise(p * 1.37 + 11.0) - 1.0, oy = dot(o, Y);
    o += gr * uFilm.w * 0.035 * (1.0 - abs(oy * 2.0 - 0.9) * 0.8);
  }
  gl_FragColor = vec4(o, 1.0);
}`;
