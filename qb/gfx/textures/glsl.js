// Fragment shaders that turn each 4x4 block of texels into one compressed
// block. Every fragment writes 128 bits to an RGBA32UI target.
import { MODES, modeOf, runCodes } from "./astc.js";

export const VERTEX = `#version 300 es
void main(){ gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0, 0.0, 1.0); }`;

// Halves one level into the next. `uLin` averages sRGB texels as light.
export const HALVE = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D uSrc; uniform int uLevel; uniform ivec2 uFrom, uTo; uniform bool uLin;
out vec4 o;
vec3 toLin(vec3 c){ return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c){ return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec4 at(ivec2 p){ vec4 c = texelFetch(uSrc, clamp(p, ivec2(0), uFrom - 1), uLevel); if (uLin) c.rgb = toLin(c.rgb); return c; }
void main(){
  ivec2 d = ivec2(gl_FragCoord.xy);
  vec4 c;
  if ((uFrom.x == 1 || uFrom.x == uTo.x * 2) && (uFrom.y == 1 || uFrom.y == uTo.y * 2)) {
    ivec2 p = d * 2;
    c = 0.25 * (at(p) + at(p + ivec2(1, 0)) + at(p + ivec2(0, 1)) + at(p + ivec2(1, 1)));
  } else {
    // An odd side: each texel takes its share of up to three.
    vec2 k = vec2(uFrom) / vec2(uTo), a = vec2(d) * k, b = a + k;
    ivec2 i0 = ivec2(floor(a));
    c = vec4(0.0);
    for (int y = 0; y < 3; y++) for (int x = 0; x < 3; x++) {
      vec2 q = vec2(i0 + ivec2(x, y));
      vec2 w = max(min(b, q + 1.0) - max(a, q), 0.0);
      c += at(i0 + ivec2(x, y)) * (w.x * w.y);
    }
    c /= k.x * k.y;
  }
  if (uLin) c.rgb = toSrgb(c.rgb);
  o = c;
}`;

// Copies one level of a texture, for checking what an encoder wrote.
export const COPY = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D uSrc; uniform int uLevel;
out vec4 o;
void main(){ o = texelFetch(uSrc, ivec2(gl_FragCoord.xy), uLevel); }`;

const HEAD = (ch) => `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp usampler2D;
#define CH ${ch}
uniform sampler2D uSrc; uniform usampler2D uTab;
uniform int uLevel; uniform ivec2 uSize;
uniform ivec3 uRun;    // first block in the target, blocks across the level, blocks in all
uniform int uAcross;   // blocks across the target
uniform vec4 uW;       // how much each channel's error counts
uniform float uGood;   // error (summed over the block) below which no more is tried
layout(location = 0) out uvec4 o;

vec4 px[16];
uvec4 bits;
void put(int at, uint v, int n){
  if (n <= 0) return;
  v &= n >= 32 ? 0xffffffffu : (1u << uint(n)) - 1u;
  int i = at >> 5, s = at & 31;
  uint lo = v << uint(s), hi = s + n > 32 ? v >> uint(32 - s) : 0u;
  if (i == 0) { bits.x |= lo; bits.y |= hi; }
  else if (i == 1) { bits.y |= lo; bits.z |= hi; }
  else if (i == 2) { bits.z |= lo; bits.w |= hi; }
  else bits.w |= lo;
}
const vec4 ALL = ${ch === 4 ? "vec4(1.0)" : ch === 3 ? "vec4(1.0, 1.0, 1.0, 0.0)" : "vec4(1.0, 1.0, 0.0, 0.0)"};
vec4 only(int c){ return vec4(c == 0, c == 1, c == 2, c == 3); }
float ch(vec4 v, int c){ return c == 0 ? v.x : c == 1 ? v.y : c == 2 ? v.z : v.w; }

bool fetch(){
  ivec2 f = ivec2(gl_FragCoord.xy);
  int n = f.y * uAcross + f.x - uRun.x;
  bits = uvec4(0u);
  if (n < 0 || n >= uRun.z) return false;
  ivec2 b = ivec2(n % uRun.y, n / uRun.y) * 4;
  for (int i = 0; i < 16; i++) {
    vec4 c = floor(texelFetch(uSrc, min(b + ivec2(i & 3, i >> 2), uSize - 1), uLevel) * 255.0 + 0.5);
    px[i] = ${ch === 4 ? "c" : ch === 3 ? "vec4(c.rgb, 255.0)" : "vec4(c.rg, 0.0, 255.0)"};
  }
  return true;
}
`;

// Finding the line through a block's texels and fitting it.
const FIT = `
vec4 mean;
// The ends of the principal axis of the channels in m.
void span(vec4 m, out vec4 e0, out vec4 e1){
  vec4 c0 = vec4(0.0), c1 = vec4(0.0), c2 = vec4(0.0), c3 = vec4(0.0), lo = vec4(255.0), hi = vec4(0.0);
  for (int i = 0; i < 16; i++) {
    vec4 d = (px[i] - mean) * m;
    c0 += d.x * d; c1 += d.y * d; c2 += d.z * d; c3 += d.w * d;
    lo = min(lo, px[i]); hi = max(hi, px[i]);
  }
  vec4 v = vec4(c0.x, c1.y, c2.z, c3.w);
  float big = max(max(v.x, v.y), max(v.z, v.w));
  if (big < 1e-3) { e0 = e1 = mean; return; }
  vec4 a = v.x == big ? c0 : v.y == big ? c1 : v.z == big ? c2 : c3;
  a /= big;
  for (int k = 0; k < 5; k++) {
    a = vec4(dot(c0, a), dot(c1, a), dot(c2, a), dot(c3, a));
    a /= max(max(max(abs(a.x), abs(a.y)), max(abs(a.z), abs(a.w))), 1e-12);
  }
  a = normalize(a);
  float t0 = 1e9, t1 = -1e9;
  for (int i = 0; i < 16; i++) { float t = dot((px[i] - mean) * m, a); t0 = min(t0, t); t1 = max(t1, t); }
  e0 = clamp(mean + a * t0, 0.0, 255.0); e1 = clamp(mean + a * t1, 0.0, 255.0);
}

int idx[16];
// Gives each texel its nearest step between e0 and e1. Returns the error.
float steps(vec4 e0, vec4 e1, vec4 m, int wr){
  vec4 w = m * uW, d = e1 - e0, dw = d * w;
  float k = 64.0 / max(dot(d, dw), 1e-6), err = 0.0;
  for (int i = 0; i < 16; i++) {
    int t = int(clamp(dot(px[i] - e0, dw) * k + 0.5, 0.0, 64.0));
    uvec2 s = stepAt(wr, t);
    idx[i] = int(s.x);
    vec4 e = (e0 + d * (float(s.y) / 64.0) - px[i]);
    err += dot(e * e, w);
  }
  return err;
}
// The ends that best fit the steps chosen.
bool refit(vec4 m, int wr, inout vec4 e0, inout vec4 e1){
  float aa = 0.0, ab = 0.0, bb = 0.0; vec4 ax = vec4(0.0), bx = vec4(0.0);
  for (int i = 0; i < 16; i++) {
    float t = weightOf(wr, idx[i]) / 64.0, s = 1.0 - t;
    aa += s * s; ab += s * t; bb += t * t; ax += s * px[i]; bx += t * px[i];
  }
  float det = aa * bb - ab * ab;
  if (det < 1e-3) return false;
  e0 = mix(e0, clamp((ax * bb - bx * ab) / det, 0.0, 255.0), m);
  e1 = mix(e1, clamp((bx * aa - ax * ab) / det, 0.0, 255.0), m);
  return true;
}
// Error left beside the best line through the channels in m.
float beside(vec4 m){
  vec4 e0, e1; span(m, e0, e1);
  vec4 d = (e1 - e0) * m; float k = 1.0 / max(dot(d, d), 1e-6), err = 0.0;
  for (int i = 0; i < 16; i++) {
    vec4 r = (px[i] - e0) * m; r -= d * (dot(r, d) * k);
    err += dot(r * r, uW);
  }
  return err;
}
`;

// ---------------------------------------------------------------- tables

// Rows of the table the shaders read, 256 texels across.
// 0 trits, 1 quints; then for each set of weights two rows (nearest step
// for 0..64 as step | weight << 8; weight | code << 8 for each step); then
// for each set of endpoint levels two rows (nearest code | value << 8 for
// 0..255; value for each code).
export const TABLE_W = 256;
function table() {
  const rows = [], { trits, quints } = runCodes();
  const row = (a) => { const r = new Uint32Array(TABLE_W); r.set(a); rows.push(r); return rows.length - 1; };
  row(trits); row(quints);
  const near = (vals, top) => Array.from({ length: top + 1 }, (_, x) => {
    let b = 0;
    for (let i = 1; i < vals.length; i++) if (Math.abs(vals[i] - x) < Math.abs(vals[b] - x)) b = i;
    return b;
  });
  const seen = new Map();
  const once = (k, make) => { if (!seen.has(k)) seen.set(k, make()); return seen.get(k); };
  return {
    // Steps are kept in rising order; `code` is what the block stores.
    weights: (key, vals) => once("w" + key, () => {
      const order = vals.map((v, code) => ({ v, code })).sort((a, b) => a.v - b.v), sorted = order.map((s) => s.v);
      const r = row(near(sorted, 64).map((i) => i | (sorted[i] << 8)));
      row(order.map((s) => s.v | (s.code << 8)));
      return r;
    }),
    colors: (key, vals) => once("c" + key, () => {
      const r = row(near(vals, 255).map((i) => i | (vals[i] << 8)));
      row(vals);
      return r;
    }),
    done() { const data = new Uint32Array(TABLE_W * rows.length); rows.forEach((r, i) => data.set(r, i * TABLE_W)); return { data, height: rows.length }; },
  };
}

const LOOKUP = `
uint tab(int x, int r){ return texelFetch(uTab, ivec2(x, r), 0).r; }
uvec2 stepAt(int r, int t){ uint v = tab(t, r); return uvec2(v & 255u, v >> 8); }
float weightOf(int r, int i){ return float(tab(i, r + 1) & 255u); }
uint codeOf(int r, int i){ return tab(i, r + 1) >> 8; }
`;

// ---------------------------------------------------------------- ASTC

function astc(ch) {
  const T = table();
  const modes = MODES[ch].map((m) => {
    const M = modeOf(m, ch);
    return { ...M, wr: T.weights(M.w, M.W.values), cr: T.colors(M.c, M.C.values) };
  });
  const arr = (name, f) => `const int ${name}[${modes.length}] = int[${modes.length}](${modes.map((m) => f(m)).join(",")});`;
  const src = `${HEAD(ch)}${LOOKUP}${FIT}
${arr("M_W", (m) => m.wr)}${arr("M_C", (m) => m.cr)}${arr("M_DUAL", (m) => (m.dual ? 1 : 0))}${arr("M_MODE", (m) => m.mode)}
${arr("M_WK", (m) => m.W.kind)}${arr("M_WB", (m) => m.W.bits)}${arr("M_WN", (m) => m.wbits)}
${arr("M_CK", (m) => m.C.kind)}${arr("M_CB", (m) => m.C.bits)}${arr("M_CN", (m) => m.cbits)}

vec4 quant(int r, vec4 e, out uvec4 code){
  vec4 o4; uvec4 c;
  for (int i = 0; i < 4; i++) { uint v = tab(int(clamp(ch(e, i) + 0.5, 0.0, 255.0)), r); c[i] = v & 255u; o4[i] = float(v >> 8); }
  code = c; return o4;
}
// Fits the channels in m; leaves steps in idx.
float fit(vec4 m, int wr, int cr, vec4 a, vec4 b, int rounds, out vec4 q0, out vec4 q1, out uvec4 k0, out uvec4 k1){
  q0 = quant(cr, a, k0); q1 = quant(cr, b, k1);
  float err = steps(q0, q1, m, wr);
  for (int n = 0; n < rounds; n++) {
    vec4 a2 = q0, b2 = q1;
    if (err < 1.0 || !refit(m, wr, a2, b2)) break;
    uvec4 j0, j1; vec4 p0 = quant(cr, a2, j0), p1 = quant(cr, b2, j1);
    float e2 = steps(p0, p1, m, wr);
    if (e2 >= err) { steps(q0, q1, m, wr); break; }
    err = e2; q0 = p0; q1 = p1; k0 = j0; k1 = j1;
  }
  return err;
}

uint seq[32];
// Writes n values of seq from bit \`at\`, in \`total\` bits.
void run(int at, int n, int kind, int nb, int total){
  int end = at + total;
  if (kind == 0) { for (int i = 0; i < n; i++) { put(at, seq[i], nb); at += nb; } return; }
  uint low = (1u << uint(nb)) - 1u;
  int g = kind == 1 ? 5 : 3; uint base = kind == 1 ? 3u : 5u;
  for (int i = 0; i < n; i += g) {
    uint key = 0u, p = 1u;
    for (int j = 0; j < g; j++) { if (i + j < n) key += (seq[i + j] >> uint(nb)) * p; p *= base; }
    uint code = tab(int(key), kind - 1);
    for (int j = 0; j < g; j++) {
      if (i + j >= n) break;
      put(at, seq[i + j] & low, nb); at += nb;
      int c = kind == 1 ? (j == 2 || j == 4 ? 1 : 2) : (j == 0 ? 3 : 2);
      put(at, code, min(c, end - at)); at += c; code >>= uint(c);
    }
  }
}
uint rev(uint v){
  v = ((v >> 1) & 0x55555555u) | ((v & 0x55555555u) << 1);
  v = ((v >> 2) & 0x33333333u) | ((v & 0x33333333u) << 2);
  v = ((v >> 4) & 0x0f0f0f0fu) | ((v & 0x0f0f0f0fu) << 4);
  v = ((v >> 8) & 0x00ff00ffu) | ((v & 0x00ff00ffu) << 8);
  return (v >> 16) | (v << 16);
}

void main(){
  if (!fetch()) discard;
  vec4 lo = px[0], hi = px[0]; mean = vec4(0.0);
  for (int i = 0; i < 16; i++) { mean += px[i]; lo = min(lo, px[i]); hi = max(hi, px[i]); }
  mean /= 16.0;
  if (lo == hi) {
    uvec4 c = uvec4(lo) * 257u;
    o = uvec4(0xfffffdfcu, 0xffffffffu, c.x | (c.y << 16), c.z | (c.w << 16));
    return;
  }
  vec4 a, b; span(ALL, a, b);
  float best = 1e30; int bm = 0, split = -1;
  uvec4 bk0 = uvec4(0u), bk1 = uvec4(0u); vec4 bq0 = a, bq1 = b;
  int bi[16], bj[16];
  vec4 sa = a, sb = b, ta = a, tb = b;
  for (int md = 0; md < ${modes.length}; md++) {
    if (md > 0 && best <= uGood) break;
    int wr = M_W[md], cr = M_C[md];
    vec4 q0, q1; uvec4 k0, k1;
    if (M_DUAL[md] == 0) {
      float e = fit(ALL, wr, cr, a, b, 2, q0, q1, k0, k1);
      if (e < best) { best = e; bm = md; bk0 = k0; bk1 = k1; bq0 = q0; bq1 = q1; for (int i = 0; i < 16; i++) bi[i] = idx[i]; }
    } else {
      if (split < 0) {
        float r = 1e30; split = 0;
        for (int c = 0; c < CH; c++) { float x = beside(ALL - only(c)); if (x < r) { r = x; split = c; } }
        span(ALL - only(split), sa, sb); span(only(split), ta, tb);
      }
      vec4 one = only(split), rest = ALL - one;
      vec4 p0, p1; uvec4 j0, j1;
      float e = fit(one, wr, cr, ta, tb, 1, p0, p1, j0, j1);
      int tj[16]; for (int i = 0; i < 16; i++) tj[i] = idx[i];
      e += fit(rest, wr, cr, sa, sb, 1, q0, q1, k0, k1);
      if (e < best) {
        best = e; bm = md;
        bq0 = mix(q0, p0, one); bq1 = mix(q1, p1, one);
        bk0 = uvec4(mix(vec4(k0), vec4(j0), one)); bk1 = uvec4(mix(vec4(k1), vec4(j1), one));
        for (int i = 0; i < 16; i++) { bi[i] = idx[i]; bj[i] = tj[i]; }
      }
    }
  }
  bool dual = M_DUAL[bm] == 1;
  int wr = M_W[bm];
  // The second end must not be the darker, or the block reads another way.
  if (bq1.r + bq1.g + bq1.b < bq0.r + bq0.g + bq0.b) {
    uvec4 t = bk0; bk0 = bk1; bk1 = t;
    vec4 f = bq0; bq0 = bq1; bq1 = f;
    vec4 one = dual ? only(split) : vec4(0.0);
    if (dual) { steps(bq0, bq1, one, wr); for (int i = 0; i < 16; i++) bj[i] = idx[i]; }
    steps(bq0, bq1, ALL - one, wr); for (int i = 0; i < 16; i++) bi[i] = idx[i];
  }
  for (int i = 0; i < 32; i++) seq[i] = dual ? codeOf(wr, (i & 1) == 0 ? bi[i >> 1] : bj[i >> 1]) : codeOf(wr, bi[i & 15]);
  int wn = M_WN[bm];
  run(0, dual ? 32 : 16, M_WK[bm], M_WB[bm], wn);
  uvec4 w = uvec4(rev(bits.w), rev(bits.z), rev(bits.y), rev(bits.x));
  bits = w;
  put(0, uint(M_MODE[bm]), 11);
  put(13, ${ch === 4 ? 12 : 8}u, 4);
  seq[0] = bk0.x; seq[1] = bk1.x; seq[2] = bk0.y; seq[3] = bk1.y; seq[4] = bk0.z; seq[5] = bk1.z; seq[6] = bk0.w; seq[7] = bk1.w;
  run(17, ${ch * 2}, M_CK[bm], M_CB[bm], M_CN[bm]);
  if (dual) put(126 - wn, uint(split), 2);
  o = bits;
}`;
  return { src, table: T.done() };
}

// ---------------------------------------------------------------- BC7

const W2 = [0, 21, 43, 64], W3 = [0, 9, 18, 27, 37, 46, 55, 64], W4 = [0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64];
const expand = (bits) => Array.from({ length: 1 << bits }, (_, v) => ((v << (8 - bits)) | (v >> (2 * bits - 8))) & 255);

function bc7(ch) {
  const T = table();
  const w2 = T.weights(2, W2), w3 = T.weights(3, W3), w4 = T.weights(4, W4);
  const c5 = T.colors(5, expand(5)), c6 = T.colors(6, expand(6)), c7 = T.colors(7, expand(7));
  const src = `${HEAD(ch)}${LOOKUP}${FIT}
const int W2 = ${w2}, W3 = ${w3}, W4 = ${w4}, C5 = ${c5}, C6 = ${c6}, C7 = ${c7};

// Mode 6: seven bits a channel and one shared low bit.
vec4 q6(vec4 e, out uvec4 code){
  vec4 w = ALL * uW;
  ${ch === 4 ? `vec4 a = clamp(floor(e * 0.5 + 0.5), 0.0, 127.0) * 2.0, b = clamp(floor((e - 1.0) * 0.5 + 0.5), 0.0, 127.0) * 2.0 + 1.0;
  vec4 da = (a - e) * (a - e), db = (b - e) * (b - e);
  vec4 q = dot(da, w) <= dot(db, w) ? a : b;` : `vec4 q = vec4(clamp(floor((e.rgb - 1.0) * 0.5 + 0.5), 0.0, 127.0) * 2.0 + 1.0, 255.0);`}
  code = uvec4(q);
  return q;
}
float fit6(vec4 a, vec4 b, out vec4 q0, out vec4 q1, out uvec4 k0, out uvec4 k1){
  q0 = q6(a, k0); q1 = q6(b, k1);
  float err = steps(q0, q1, ALL, W4);
  for (int n = 0; n < 2; n++) {
    vec4 a2 = q0, b2 = q1;
    if (err < 1.0 || !refit(ALL, W4, a2, b2)) break;
    uvec4 j0, j1; vec4 p0 = q6(a2, j0), p1 = q6(b2, j1);
    float e2 = steps(p0, p1, ALL, W4);
    if (e2 >= err) { steps(q0, q1, ALL, W4); break; }
    err = e2; q0 = p0; q1 = p1; k0 = j0; k1 = j1;
  }
  return err;
}
vec4 quant(int r, vec4 e, out uvec4 code){
  if (r < 0) { vec4 q = clamp(floor(e + 0.5), 0.0, 255.0); code = uvec4(q); return q; }
  vec4 o4; uvec4 c;
  for (int i = 0; i < 4; i++) { uint v = tab(int(clamp(ch(e, i) + 0.5, 0.0, 255.0)), r); c[i] = v & 255u; o4[i] = float(v >> 8); }
  code = c; return o4;
}
float fit(vec4 m, int wr, int cr, vec4 a, vec4 b, out uvec4 k0, out uvec4 k1){
  vec4 q0 = quant(cr, a, k0), q1 = quant(cr, b, k1);
  float err = steps(q0, q1, m, wr);
  vec4 a2 = q0, b2 = q1;
  if (err >= 1.0 && refit(m, wr, a2, b2)) {
    uvec4 j0, j1; vec4 p0 = quant(cr, a2, j0), p1 = quant(cr, b2, j1);
    float e2 = steps(p0, p1, m, wr);
    if (e2 >= err) steps(q0, q1, m, wr); else { err = e2; k0 = j0; k1 = j1; }
  }
  return err;
}
void indices(int at, int nb, int s[16], bool flip){
  int top = (1 << nb) - 1;
  for (int i = 0; i < 16; i++) {
    int n = i == 0 ? nb - 1 : nb;
    put(at, uint(flip ? top - s[i] : s[i]), n); at += n;
  }
}

void main(){
  if (!fetch()) discard;
  mean = vec4(0.0);
  for (int i = 0; i < 16; i++) mean += px[i];
  mean /= 16.0;
  vec4 a, b; span(ALL, a, b);
  vec4 q0, q1; uvec4 k0, k1;
  float best = fit6(a, b, q0, q1, k0, k1);
  int bi[16], bj[16];
  for (int i = 0; i < 16; i++) { bi[i] = idx[i]; bj[i] = 0; }
  int mode = 6, split = 3, swapI = 0;
  if (best > uGood) {
    float r = 1e30;
    for (int c = 0; c < CH; c++) { float x = beside(ALL - only(c)); if (x < r) { r = x; split = c; } }
    vec4 one = only(split), rest = ALL - one, sa, sb, ta, tb;
    span(rest, sa, sb); span(one, ta, tb);
    for (int v = 0; v < 3; v++) {
      // v 0: mode 5; 1: mode 4, finer steps apart; 2: mode 4, finer steps together
      int wc = v == 2 ? W3 : W2, wa = v == 1 ? W3 : W2, cc = v == 0 ? C7 : C5, ca = v == 0 ? -1 : C6;
      uvec4 j0, j1, i0, i1;
      float e = fit(one, wa, ca, ta, tb, j0, j1);
      if (e >= best) continue;
      int tj[16]; for (int i = 0; i < 16; i++) tj[i] = idx[i];
      e += fit(rest, wc, cc, sa, sb, i0, i1);
      if (e < best) {
        best = e; mode = v == 0 ? 5 : 4; swapI = v == 2 ? 1 : 0;
        k0 = uvec4(mix(vec4(i0), vec4(j0), one)); k1 = uvec4(mix(vec4(i1), vec4(j1), one));
        for (int i = 0; i < 16; i++) { bi[i] = idx[i]; bj[i] = tj[i]; }
      }
    }
  }
  if (mode == 6) {
    bool flip = bi[0] > 7;
    if (flip) { uvec4 t = k0; k0 = k1; k1 = t; }
    put(0, 64u, 7);
    for (int c = 0; c < 4; c++) { put(7 + c * 14, k0[c] >> 1, 7); put(14 + c * 14, k1[c] >> 1, 7); }
    put(63, k0.x & 1u, 1); put(64, k1.x & 1u, 1);
    indices(65, 4, bi, flip);
  } else {
    // The channel kept apart travels as alpha.
    uint rot = split == 3 ? 0u : uint(split + 1);
    if (split < 3) {
      uint f = ${ch === 4 ? "k0.w" : mode5top()}, g = ${ch === 4 ? "k1.w" : mode5top()};
      k0.w = k0[split]; k1.w = k1[split]; k0[split] = f; k1[split] = g;
    }
    int nc = swapI == 1 ? 3 : 2, na = mode == 4 && swapI == 0 ? 3 : 2;
    bool fc = bi[0] >= (1 << (nc - 1)), fa = bj[0] >= (1 << (na - 1));
    if (fc) { uvec3 t = k0.xyz; k0.xyz = k1.xyz; k1.xyz = t; }
    if (fa) { uint t = k0.w; k0.w = k1.w; k1.w = t; }
    int at, cb, ab;
    if (mode == 5) { put(0, 32u, 6); put(6, rot, 2); at = 8; cb = 7; ab = 8; }
    else { put(0, 16u, 5); put(5, rot, 2); put(7, uint(swapI), 1); at = 8; cb = 5; ab = 6; }
    for (int c = 0; c < 3; c++) { put(at, k0[c], cb); put(at + cb, k1[c], cb); at += 2 * cb; }
    put(at, k0.w, ab); put(at + ab, k1.w, ab); at += 2 * ab;
    if (swapI == 1) { indices(at, 2, bj, fa); indices(at + 31, 3, bi, fc); }
    else { indices(at, 2, bi, fc); indices(at + 31, na, bj, fa); }
  }
  o = bits;
}`;
  return { src, table: T.done() };
}
const mode5top = () => "(mode == 5 ? 127u : 31u)";

// ---------------------------------------------------------------- BC5

function bc5() {
  const src = `${HEAD(2)}
// One channel in 64 bits: two ends and eight steps between them.
float tryEnds(int c, float hi, float lo, out uint i0, out uint i1){
  i0 = 0u; i1 = 0u; float err = 0.0, k = 7.0 / max(hi - lo, 1.0);
  for (int i = 0; i < 16; i++) {
    float v = ch(px[i], c);
    int s = int(clamp(floor((hi - v) * k + 0.5), 0.0, 7.0));
    float e = hi + (lo - hi) * (float(s) / 7.0) - v; err += e * e;
    uint code = s == 0 ? 0u : s == 7 ? 1u : uint(s + 1);
    int at = i * 3;
    if (at < 24) i0 |= code << uint(at); else i1 |= code << uint(at - 24);
  }
  return err;
}
uvec2 one(int c){
  float lo = 255.0, hi = 0.0;
  for (int i = 0; i < 16; i++) { float v = ch(px[i], c); lo = min(lo, v); hi = max(hi, v); }
  if (hi == lo) return uvec2(uint(hi) | (uint(lo) << 8), 0u);
  uint a, b; float best = tryEnds(c, hi, lo, a, b);
  float bh = hi, bl = lo;
  for (int n = 0; n < 2; n++) {
    float aa = 0.0, ab = 0.0, bb = 0.0, ax = 0.0, bx = 0.0, k = 7.0 / (bh - bl);
    for (int i = 0; i < 16; i++) {
      float v = ch(px[i], c), t = clamp(floor((bh - v) * k + 0.5), 0.0, 7.0) / 7.0, s = 1.0 - t;
      aa += s * s; ab += s * t; bb += t * t; ax += s * v; bx += t * v;
    }
    float det = aa * bb - ab * ab;
    if (det < 1e-3) break;
    float h2 = clamp(floor((ax * bb - bx * ab) / det + 0.5), 1.0, 255.0), l2 = clamp(floor((bx * aa - ax * ab) / det + 0.5), 0.0, 254.0);
    if (h2 <= l2) break;
    uint a2, b2; float e = tryEnds(c, h2, l2, a2, b2);
    if (e >= best) break;
    best = e; bh = h2; bl = l2; a = a2; b = b2;
  }
  return uvec2(uint(bh) | (uint(bl) << 8) | ((a & 0xffffu) << 16), (a >> 16) | (b << 8));
}
void main(){ if (!fetch()) discard; o = uvec4(one(0), one(1)); }`;
  return { src, table: null };
}

// ---------------------------------------------------------------- EAC RG11

const EAC = [[-3, -6, -9, -15, 2, 5, 8, 14], [-3, -7, -10, -13, 2, 6, 9, 12], [-2, -5, -8, -13, 1, 4, 7, 12], [-2, -4, -6, -13, 1, 3, 5, 12],
  [-3, -6, -8, -12, 2, 5, 7, 11], [-3, -7, -9, -11, 2, 6, 8, 10], [-4, -7, -8, -11, 3, 6, 7, 10], [-3, -5, -8, -11, 2, 4, 7, 10],
  [-2, -6, -8, -10, 1, 5, 7, 9], [-2, -5, -8, -10, 1, 4, 7, 9], [-2, -4, -8, -10, 1, 3, 7, 9], [-2, -5, -7, -10, 1, 4, 6, 9],
  [-3, -4, -7, -10, 2, 3, 6, 9], [-1, -2, -3, -10, 0, 1, 2, 9], [-4, -6, -8, -9, 3, 5, 7, 8], [-3, -5, -7, -9, 2, 4, 6, 8]];

function eac() {
  const src = `${HEAD(2)}
const float MOD[128] = float[128](${EAC.flat().map((v) => v.toFixed(1)).join(",")});
uint swap32(uint v){ return (v >> 24) | ((v >> 8) & 0xff00u) | ((v << 8) & 0xff0000u) | (v << 24); }
// Values in the 11 bits EAC decodes to.
uvec2 one(int c){
  float v[16]; float lo = 1e9, hi = -1e9;
  for (int i = 0; i < 16; i++) {
    // EAC counts down columns.
    float x = ch(px[(i & 3) * 4 + (i >> 2)], c) * (2047.0 / 255.0);
    v[i] = x; lo = min(lo, x); hi = max(hi, x);
  }
  if (hi == lo) {
    // Table 13 with its zero step.
    uint h0 = (uint(clamp(floor((lo - 4.0) / 8.0 + 0.5), 0.0, 255.0)) << 24) | (13u << 16) | 0x9249u;
    return uvec2(swap32(h0), swap32(0x24924924u));
  }
  float best = 1e30; int bt = 0, bm = 1; float bb = 0.0;
  for (int t = 0; t < 16; t++) {
    float mn = MOD[t * 8 + 3], mx = MOD[t * 8 + 7];
    vec4 neg = vec4(MOD[t * 8], MOD[t * 8 + 1], MOD[t * 8 + 2], mn), pos = vec4(MOD[t * 8 + 4], MOD[t * 8 + 5], MOD[t * 8 + 6], mx);
    int m = int(clamp(floor((hi - lo) / ((mx - mn) * 8.0) + 0.6), 0.0, 15.0));
    float sc = m == 0 ? 1.0 : float(m) * 8.0;
    float base = clamp(floor(((lo + hi) * 0.5 - (mn + mx) * 0.5 * sc - 4.0) / 8.0 + 0.5), 0.0, 255.0);
    float mid = base * 8.0 + 4.0, err = 0.0;
    vec4 N = clamp(mid + neg * sc, 0.0, 2047.0), P = clamp(mid + pos * sc, 0.0, 2047.0);
    for (int i = 0; i < 16; i++) {
      vec4 d = abs(N - v[i]), e = abs(P - v[i]);
      vec4 k = min(d, e); vec2 j = min(k.xy, k.zw); float r = min(j.x, j.y);
      err += r * r;
    }
    if (err < best) { best = err; bt = t; bm = m; bb = base; }
  }
  float sc = bm == 0 ? 1.0 : float(bm) * 8.0, mid = bb * 8.0 + 4.0;
  uint h = (uint(bb) << 24) | (uint(bm) << 20) | (uint(bt) << 16), l = 0u;
  for (int i = 0; i < 16; i++) {
    float e = 1e30; uint s = 0u;
    for (int k = 0; k < 8; k++) { float d = clamp(mid + MOD[bt * 8 + k] * sc, 0.0, 2047.0) - v[i]; d *= d; if (d < e) { e = d; s = uint(k); } }
    int at = 45 - 3 * i; // lowest bit of this index in the 64-bit word
    if (at >= 32) h |= s << uint(at - 32);
    else { l |= s << uint(at); if (at > 29) h |= s >> uint(32 - at); }
  }
  return uvec2(swap32(h), swap32(l));
}
void main(){ if (!fetch()) discard; o = uvec4(one(0), one(1)); }`;
  return { src, table: null };
}

// The shader and lookup table for a format and a count of channels.
export function encoderFor(kind, ch) {
  if (kind === "astc") return astc(ch);
  if (kind === "bc7") return bc7(ch);
  if (kind === "bc5") return bc5();
  if (kind === "eac") return eac();
  throw new Error(`textures: no encoder for ${kind}`);
}
