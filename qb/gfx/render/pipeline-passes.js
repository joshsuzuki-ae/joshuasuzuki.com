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

export const FINAL = /* glsl */ `
uniform sampler2D tColor, tAo, tBloom, tLocal; uniform highp sampler2D tDepth; uniform highp sampler3D tLut;
uniform vec2 uTexel; uniform vec4 uProj; uniform float uExposure, uBloom, uAo, uSharp, uVignette, uGrade, uClarity; varying vec2 vUv;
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
void main(){
  vec3 h = max(texture2D(tColor, vUv).rgb, 0.0);
  float ao = occlusion();
  vec3 bl = uBloom > 0.0 || uClarity > 0.0 ? texture2D(tBloom, vUv).rgb / 3.7 : vec3(0.0);
  vec3 k = vec3(1.0);
  if (uClarity > 0.0) {
    // Edge-aware local contrast: detail at a player's scale is lifted,
    // while large steps such as the stadium's shadow get no halo.
    float here = log2(dot(h, Y) + 0.03);
    float mid = log2(dot(texture2D(tLocal, vUv).rgb, Y) + 0.03);
    float wide = log2(dot(bl, Y) + 0.03);
    float ev = here - mid, ev2 = mid - wide;
    float lift = ev * uClarity / (1.0 + ev * ev * 0.8) + ev2 * 0.1 / (1.0 + ev2 * ev2);
    k = vec3(exp2(clamp(lift, -0.8, 0.8)));
  }
  // Occlusion with some bounce color left in; it counts for less in sun.
  float lit = smoothstep(0.25, 1.2, dot(h, Y) * uExposure);
  float o1 = mix(ao, 1.0, 0.4 * lit);
  vec3 hue = h / max(max(h.r, max(h.g, h.b)), 1e-4);
  vec3 ka = max(vec3(o1), ((o1 * (2.0404 * hue - 0.3324) + (-4.7951 * hue + 0.6417)) * o1 + (2.7552 * hue + 0.6903)) * o1);
  k *= min(ka, vec3(1.0)) * (1.0 - uBloom * 0.3) * uExposure;
  vec3 glow = bl * uBloom * uExposure * vec3(1.04, 1.0, 0.95);
  vec2 qv = vUv - 0.5;
  float vig = 1.0 - uVignette * smoothstep(0.2, 0.85, length(qv * vec2(1.0, 0.9)));
  k *= vig; glow *= vig;

  vec3 c = tone(h * k + glow);
  // Neighbors go through the same ratio as the center, saving four curves.
  vec3 ratio = c / max(h * k + glow, 1e-4);
  vec3 n = min(ratio * (texture2D(tColor, vUv + vec2(0, uTexel.y)).rgb * k + glow), 1.0);
  vec3 s = min(ratio * (texture2D(tColor, vUv - vec2(0, uTexel.y)).rgb * k + glow), 1.0);
  vec3 e = min(ratio * (texture2D(tColor, vUv + vec2(uTexel.x, 0)).rgb * k + glow), 1.0);
  vec3 w = min(ratio * (texture2D(tColor, vUv - vec2(uTexel.x, 0)).rgb * k + glow), 1.0);
  float lc = dot(c, Y), ln = dot(n, Y), ls = dot(s, Y), le = dot(e, Y), lw = dot(w, Y);
  float lo = min(lc, min(min(ln, ls), min(le, lw))), hi = max(lc, max(max(ln, ls), max(le, lw)));
  float amp = sqrt(clamp(min(lo, 1.0 - hi) / max(hi, 1e-3), 0.0, 1.0)) * (-0.16 * uSharp);
  float sh = clamp((lc + (ln + ls + le + lw) * amp) / (1.0 + 4.0 * amp), 0.0, 1.0);
  c = clamp(c * clamp((sh + 0.004) / (lc + 0.004), 0.6, 1.6), 0.0, 1.0);
  vec3 o = srgb(c);
  vec3 g = texture(tLut, o * (31.0 / 32.0) + 0.5 / 32.0).rgb;
  o = mix(o, g, uGrade);
  o += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  gl_FragColor = vec4(o, 1.0);
}`;
