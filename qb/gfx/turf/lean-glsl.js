// Shaders of the lighter turf (lean.js). The broad layers of tFetch are
// drawn once into two small maps over the field, and the ground reads
// them back in place of tFetch's lookups. The lighter body is made from
// the finished program, so whatever a look changed in it carries over.
import { FIELD_WIDTH as FW, CENTER_X, HASH_LEFT, HASH_RIGHT } from "../render/shared.js";
import { LIVE_HALF, LIVE_RANGE } from "../render/lighting-shadows.js";
import { common } from "./glsl.js";
import { f } from "./marks.js";
import { GATE } from "./tiers.js";

const n = (v) => { const r = +(+v).toFixed(5); return Number.isInteger(r) ? r.toFixed(1) : String(r); };

class Missing extends Error {}
// Replaces `from` (a string or a pattern) in src; throws when it is absent.
function must(src, from, to) {
  const hit = typeof from === "string" ? src.includes(from) : from.test(src);
  if (!hit) throw new Missing(String(from));
  return src.replace(from, typeof to === "function" ? to : () => to);
}
const may = (src, from, to) => src.replace(from, typeof to === "function" ? to : () => to);
const attempt = (fn) => { try { return fn(); } catch (e) { if (e instanceof Missing) return null; throw e; } };

// The stretch of ground the maps cover, in yards.
export const BOX = { x: CENTER_X - 42, y: -26, w: 84, h: 152 };

// What each channel holds and over which range. `a` is the finer map.
//   r, g, b   g.col      lean   what scales the mowing
//   broad     the enlarged tufts of canopy.js
//   wear, show, tone, site, churn   as in tFetch
const RANGE = { r: [0.012, 0.092], g: [0.025, 0.185], b: [0.01, 0.05], lean: [-0.4, 2.4], broad: [-2.6, 2.6], tone: [-3.6, 3.6], wear: [0, 1], show: [0, 1], churn: [0, 1] };
export function layout(W) {
  if (W.snow) return { a: ["r", "g", "site", "churn"], b: ["wear", "tone", "lean", "b"], site: [0, 1.4] };
  if (W.wet) return { a: ["r", "g", "lean", "broad"], b: ["wear", "show", "site", "b"], site: [0, 1] };
  return { a: ["r", "g", "lean", "broad"], b: ["wear", "show", "tone", "b"] };
}
const rangeOf = (L, k) => (k === "site" ? L.site : RANGE[k]);
const lo = (L, ks) => `vec4(${ks.map((k) => n(rangeOf(L, k)[0])).join(", ")})`;
const span = (L, ks) => `vec4(${ks.map((k) => { const [a, b] = rangeOf(L, k); return n(b - a); }).join(", ")})`;

// The text of a function from its signature to its closing brace.
function fnText(src, sig) {
  const i = src.indexOf(sig);
  if (i < 0) throw new Missing(sig);
  const j = src.indexOf("\n}", i);
  if (j < 0) throw new Missing(sig);
  return src.slice(i, j + 2);
}

const FETCH = "Ground tFetch(vec2 p, vec2 dx, vec2 dy){";
const MOW = /lean \*= 1\.0 \+ ([\d.]+) \* pass \+ ([^;]+);/;
const WORN = /g\.lean = lean \* ([^;]+);/;

// ---------------------------------------------------------------- baking

// Fragment shader that draws map `a` (uLeanBake.x = 0) or `b` (1).
export function bakeGlsl(W, K) {
  return attempt(() => {
    const L = layout(W), all = common(W);
    let fetch = fnText(all, FETCH);
    const head = all.slice(0, all.indexOf(FETCH));
    fetch = must(fetch, "float fp = sqrt(length(dx) * length(dy));", `float fp = ${n(K.bakeFp)};`);
    fetch = must(fetch, /float live = [^;]+;/, "float live = 0.0;");
    // Scuffs are a few centimetres across: average more of them than
    // there are samples of everything else.
    if (K.scuff && !W.snow) {
      fetch = must(fetch, "if (show > 0.0) {", "if (false) {");
      if (W.wet) fetch = must(fetch, /g\.scuff = step[^;]+;/, "");
    } else
    fetch = must(fetch, /g\.scuff = tRank\(sc\.g \* \(1\.0 \+ 0\.5 \* blur\), saturate\(k \* 1\.1 \+ 0\.1 \* seam\), 0\.12 \+ 0\.1 \* blur\);/, `{
      float ks = saturate(k * 1.1 + 0.1 * seam), acc = 0.0;
      for (int i = 0; i < 6; i++) {
        float an = float(i) * 2.399963 + 0.7;
        vec2 o = vec2(cos(an), sin(an)) * sqrt((float(i) + 0.5) / 6.0) * uLeanBake.z;
        acc += tRank(textureGrad(tScar, su + o * ST, dx * ST, dy * ST).g * (1.0 + 0.5 * blur), ks, 0.12 + 0.1 * blur);
      }
      g.scuff = acc / 6.0;
    }`);
    fetch = must(fetch, MOW, (_, p, rest) => `tLeanN = ${rest};`);
    fetch = must(fetch, WORN, (_, k) => `g.lean = vec2((1.0 + tLeanN * inField) * ${k}, show);`);
    const value = {
      r: "g.col.r", g: "g.col.g", b: "g.col.b", lean: "g.lean.x", show: "g.lean.y", wear: "g.wear", tone: "g.tone", churn: "g.churn",
      site: W.snow ? "g.site + (1.0 - wxSnow) * 0.8" : "g.site", broad: "0.0",
    };
    const pack = (ks) => `vec4(${ks.map((k) => value[k]).join(", ")})`;
    const bi = L.a.indexOf("broad");
    return /* glsl */ `
#include <common>
varying vec2 vUv;
uniform vec4 uLeanBake; // x: which map, y: yards a texel spans, z: reach of the scuff samples
float tLeanN = 0.0;
${head}
${fetch}
void main(){
  vec2 p = vec2(${n(BOX.x)}, ${n(BOX.y)}) + vUv * vec2(${n(BOX.w)}, ${n(BOX.h)});
  float t = uLeanBake.y;
  vec2 dx = vec2(t * 0.5, 0.0), dy = vec2(0.0, t * 0.5);
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 4; i++) {
    vec2 o = (vec2(float(i & 1), float(i >> 1)) - 0.5) * 0.5 * t;
    Ground g = tFetch(p + o, dx, dy);
    sum += uLeanBake.x < 0.5 ? ${pack(L.a)} : ${pack(L.b)};
  }
  sum *= 0.25;
  ${bi < 0 ? "" : `if (uLeanBake.x < 0.5) {
    const vec2 K2 = vec2(0.3, 0.42) * TT;
    vec2 m2 = (p + tOff(p) * 2.3) * K2;
    sum[${bi}] = (textureGrad(tTuft, m2, vec2(t * ${n(K.bakeSoft)}, 0.0) * K2, vec2(0.0, t * ${n(K.bakeSoft)}) * K2).r - 0.5) * 6.25;
  }`}
  vec4 e = uLeanBake.x < 0.5 ? (sum - ${lo(L, L.a)}) / ${span(L, L.a)} : (sum - ${lo(L, L.b)}) / ${span(L, L.b)};
  gl_FragColor = clamp(e, 0.0, 1.0);
}`;
  });
}

// ---------------------------------------------------------------- reading

const UNIFORMS = /* glsl */ `
uniform vec4 uLean;  // x: on, y: most taps a lookup takes, z: share of blades drawn, w: 1 once feet have marked the field
`;

// tLeanFetch stands in for tFetch. `blade` reads at one fixed footprint.
function fetchGlsl(W, K, blade) {
  const L = layout(W), fetch = fnText(common(W), FETCH);
  const pass = MOW.exec(fetch);
  if (!pass) throw new Missing("mowing");
  const mowA = fetch.indexOf("float s = tStripe("), mowB = fetch.indexOf("g.lean = lean *");
  if (mowA < 0 || mowB < mowA) throw new Missing("mowing");
  const mow = must(fetch.slice(mowA, mowB), MOW, `lean *= 1.0 + ${pass[1]} * pass;`);
  const at = {};
  L.a.forEach((k, i) => (at[k] = `A.${"xyzw"[i]}`));
  L.b.forEach((k, i) => (at[k] = `B.${"xyzw"[i]}`));
  const per = K.per, perB = K.perB;
  // Tone, where no channel holds it, follows how light the grass is.
  const tone = at.tone || `clamp((${at.g} / (1.0 - 0.2 * ${at.wear}) - 0.104) * 80.0 / (0.7 + 0.9 * W), -3.0, 3.0)`;
  const read = blade
    ? `vec4 A = textureLod(tLeanA, uv, 0.0), B = textureLod(tLeanB, uv, 0.0);`
    : `float lod = log2(max(max(fp, 0.4 * max(fx, fy)) * ${n(per)}, 1.0));
  vec4 A = textureLod(tLeanA, uv, lod), B = textureLod(tLeanB, uv, max(lod - ${n(Math.log2(per / perB))}, 0.0));`;
  const worn = W.wet ? "mix(vec3(0.068, 0.082, 0.032), vec3(0.052, 0.042, 0.027), 0.7 * wxWet)" : W.snow ? "vec3(0.0646, 0.082, 0.032)" : "vec3(0.068, 0.082, 0.032)";
  let weather = "";
  const scuff = K.scuff && !W.snow;
  if (W.snow) {
    weather = /* glsl */ `
  g.churn = ${at.churn};
  g.site = ${at.site} - (1.0 - wxSnow) * 0.8;
  if (live > 0.0) {
    float off_ = smoothstep(0.5, 5.0, -ins.z - 2.0);
    float more = min(0.4 * live, 1.0 - g.churn) * (1.0 - off_ * 0.85);
    g.churn += more;
    g.site -= (0.24 * live + 0.33 * more) * mix(1.0, 0.64, saturate(-ins.y) * saturate(ins.x)) * (1.0 - off_);
  }
  float show = 0.0;
  ${W.scars}`;
  } else {
    if (W.wet) weather = `g.site = min(${at.site} + 0.12 * live * wxWet, wxWet);`;
    weather += /* glsl */ `
  float show = ${at.show};
  float blur = smoothstep(0.008, 0.08, fp);
  if (show > ${W.wet ? "0.04" : `mix(${n(K.scarNear)}, ${n(K.scarFar)}, blur)`}) {
    float flip; vec2 su = tScarUv(p, flip);
    vec3 sc = textureGrad(tScar, su, dx * ST, dy * ST).rgb;
    float seam = smoothstep(0.05, 0.4, abs(gNear(p.y, 10.0)));
    float k = show * seam;
    ${scuff ? "g.scuff = tRank(sc.g * (1.0 + 0.5 * blur), saturate(k * 1.1 + 0.1 * seam), 0.12 + 0.1 * blur);" : ""}
    g.divot = tRank(sc.r * (1.0 + 1.6 * blur), k, 0.05 + 0.1 * blur) * (1.0 - 0.35 * blur);
    ${W.wet ? "g.divot = saturate(g.divot * 1.3);" : ""}
    g.soil = (sc.b - 0.5) * 6.25;
  }${scuff ? ` else if (show > 0.002) g.scuff = (0.003 + 0.055 * smoothstep(0.02, 0.08, fp) * (1.0 - 0.6 * smoothstep(0.08, 0.2, fp)) + show * 0.1) * smoothstep(0.002, 0.008, show);` : ""}`;
  }
  const LIVED0 = `  float k0 = ${at.lean};
  if (live > 0.0) {
    float dw = live * (0.04 + 0.1 * W), tram = live * (0.3 + 0.5 * W);
    g.col = mix(g.col, ${worn}, dw * 0.8 / (1.0 - 0.8 * g.wear)) * (1.0 - 0.05 * tram);
    k0 *= (1.0 - 0.6 * tram) * (1.0 - 0.5 * dw / (1.0 - 0.5 * g.wear));
    g.wear = saturate(g.wear + dw);
  }`;
  const LIVED = `  float k0 = ${at.lean};
  if (live + g.scuff > 0.0) {
    float dw = live * (0.04 + 0.1 * W) + g.scuff * (0.15 + 0.3 * W), tram = saturate(live * (0.3 + 0.5 * W) + g.scuff * 0.7);
    g.col = mix(g.col, ${worn}, dw * 0.8 / (1.0 - 0.8 * g.wear)) * (1.0 - 0.05 * tram);
    k0 *= (1.0 - 0.6 * tram) * (1.0 - 0.5 * dw / (1.0 - 0.5 * g.wear));
    g.wear = saturate(g.wear + dw);
  }`;
  return /* glsl */ `
uniform sampler2D tLeanA, tLeanB;
float tLeanBroad = 0.0;
Ground tLeanFetch(vec2 p, vec2 dx, vec2 dy){
  float fy = length(vec2(dx.y, dy.y)), fx = length(vec2(dx.x, dy.x));
  float fp = sqrt(length(dx) * length(dy));
  float W = uLook.x;
  vec3 ins = tIn(p);
  vec2 uv = (p - vec2(${n(BOX.x)}, ${n(BOX.y)})) * vec2(${(1 / BOX.w).toFixed(7)}, ${(1 / BOX.h).toFixed(7)});
  ${read}
  A = ${lo(L, L.a)} + A * ${span(L, L.a)};
  B = ${lo(L, L.b)} + B * ${span(L, L.b)};
  Ground g;
  g.col = vec3(${at.r}, ${at.g}, ${at.b});
  g.wear = ${at.wear};
  g.tone = ${tone};
  g.divot = 0.0; g.scuff = 0.0; g.soil = 0.0; g.site = 0.0; g.churn = 0.0; g.heat = 0.0; g.mac = vec3(0.0);
  ${at.broad ? `tLeanBroad = ${at.broad};` : ""}
  float live = uLean.w > 0.5 ? textureLod(tLive, (p - uLive.xy) * uLive.zw, 0.0).r : 0.0;
  g.live = live;
${scuff ? weather + "\n" + LIVED : LIVED0 + "\n  " + weather}
  ${mow}
  g.lean = lean * k0;
  g.relief = (1.0 - 0.45 * g.wear) * clamp(1.0 + 0.08 * g.tone, 0.8, 1.2);
  return g;
}
`;
}

// ---------------------------------------------------------------- ground

// Whether any paint can fall on this pixel. Wherever it says no, tPaint
// leaves the grass as it is.
const PAINT_NEAR = /* glsl */ `
bool tLeanPainted(vec2 p, vec2 ft){
  vec3 ins = tIn(p);
  vec2 m = ft * 0.86 + 0.002;
  if (ins.x < 0.9 + m.x || ins.y < 0.2 + m.y) return true;
  if (abs(gNear(p.y, 5.0)) < LW + m.y) return true;
  float cx = abs(p.x - ${f(CENTER_X)});
  if (abs(cx - ${f((HASH_RIGHT - HASH_LEFT) / 2 - 0.333)}) < 0.333 + m.x) return true;
  if (abs(ins.x - 11.0) < 1.41 + ft.x && abs(p.y - clamp(floor(p.y / 10.0 + 0.5), 1.0, 9.0) * 10.0) < 3.61 + ft.y) return true;
  return cx < 0.5 + m.x && ins.y < 2.0 + LW + m.y;
}`;

// Players' shadows with fewer taps: four probes around the middle one,
// and a short ring only along an edge. `src` is the program, whose own
// kernel gives the radii.
function shadowGlsl(src, K) {
  const m = /float r0 = max\(([\d.]+) \* k, texel \* [\d.]+\), r1 = max\(mix\([\d.]+, ([\d.]+), level\) \* k, texel \* [\d.]+\);/.exec(src);
  if (!m) return "";
  const r0 = +m[1], r1 = +m[2];
  if (r1 > K.shadowMost) return "";
  const ring = (cnt, rot) => Array.from({ length: cnt }, (_, i) => { const a = rot + (i * 2 * Math.PI) / cnt; return [Math.cos(a), Math.sin(a)]; });
  const v2 = ([x, y], s = 1) => `vec2(${(x * s).toFixed(4)}, ${(y * s).toFixed(4)})`;
  const probes = ring(4, 0.39);
  const cnt = r1 > 0.25 ? 8 : 6;
  const inner = Array.from({ length: cnt }, (_, i) => { const r = Math.sqrt((i + 0.7) / cnt), a = 1.1 + i * 2.399963; return [Math.cos(a) * r, Math.sin(a) * r]; });
  const k = (v) => (v / (LIVE_HALF * 2)).toFixed(6);
  return /* glsl */ `
#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS > 0
float tLeanLive(vec4 coord, vec2 size, float strength, float bias) {
  float slope = uGxLiveK;
  vec3 c = coord.xyz / coord.w;
  c.z += bias;
  if (c.x <= 0.0 || c.x >= 1.0 || c.y <= 0.0 || c.y >= 1.0 || c.z >= 1.0) return 1.0;
  float texel = 1.0 / size.x;
  float r0 = max(${k(r0)}, texel * 1.1), r1 = max(${k(r1)}, texel * 1.9);
  float s = gxTap(c, vec2(0.0), slope);
  float wide = (s ${probes.map((d) => `+ gxTap(c, ${v2(d, 0.85)} * r1, slope)`).join(" ")}) * 0.2;
  if (wide > 0.001 && wide < 0.999) {
    float far_ = 1.0 - 0.5 * (gxTap(vec3(c.xy, c.z - ${(1.1 / LIVE_RANGE).toFixed(6)}), ${v2(probes[1], 0.5)} * r1, slope) + gxTap(vec3(c.xy, c.z - ${(1.1 / LIVE_RANGE).toFixed(6)}), ${v2(probes[3], 0.5)} * r1, slope));
    float t = saturate(far_ * 1.6);
    float r = mix(r0, r1, t);
    ${inner.map((d) => `s += gxTap(c, ${v2(d)} * r, slope);`).join(" ")}
    s = mix(s / ${n(cnt + 1)}, wide, 0.15 * t);
  } else s = step(0.5, wide);
  vec2 e = abs(c.xy * 2.0 - 1.0);
  s = mix(s, 1.0, smoothstep(0.9, 0.99, max(e.x, e.y)));
  return mix(1.0, s, strength);
}
#endif
`;
}

// Fixed banks of floodlight add up to one matrix times the normal.
function floodGlsl(src) {
  const list = (name) => {
    const m = new RegExp(`const vec3 ${name}\\[\\d+\\] = vec3\\[\\d+\\]\\((.*)\\);`).exec(src);
    return m ? [...m[1].matchAll(/vec3\(([-\d.e]+), ([-\d.e]+), ([-\d.e]+)\)/g)].map((v) => v.slice(1).map(Number)) : null;
  };
  const fn = /vec3 gxFloods\(vec3 w, vec3 n\) \{[\s\S]*?\n\}/.exec(src);
  if (!fn || !src.includes("vec3 gxBankDir(int i, vec3 w) { return GX_BDIR[i]; }") || !src.includes("vec3 gxBankCol(int i, vec3 w) { return GX_BCOL[i] * gxPool(w.xy); }")) return "";
  const D = list("GX_BDIR"), C = list("GX_BCOL");
  if (!D || !C || D.length !== C.length || D.some((d) => d[2] < 0.45)) return "";
  const keep = /\n\s*s \*= (.*);\n\s*return s \* 0\.3183099;/.exec(fn[0]);
  if (!keep && !/0\.0\);\n\s*return s \* 0\.3183099;/.test(fn[0])) return "";
  const col = (j) => `vec3(${[0, 1, 2].map((i) => n(D.reduce((s, d, b) => s + (C[b][i] * d[j]) / Math.PI, 0))).join(", ")})`;
  return /* glsl */ `
vec3 tLeanFloods(vec2 p, vec3 N){
  vec3 w = vec3(p, 0.0);
  return mat3(${col(0)}, ${col(1)}, ${col(2)}) * N * (gxPool(p)${keep ? ` * ${keep[1]}` : ""});
}`;
}

const CAP = /* glsl */ `
void tLeanCap(inout vec2 a, inout vec2 b, float most){
  float la = max(length(a), 1e-6), lb = max(length(b), 1e-6);
  float over = max(la, lb) / (min(la, lb) * most);
  if (over > 1.0) {
    float wide = pow(over, 0.65), cut = wide / over;
    if (la > lb) { a *= cut; b *= wide; } else { b *= cut; a *= wide; }
  }
}`;

// Sky light from straight above, the same at every point of the turf.
const SKY_V = /* glsl */ `
varying vec3 vLeanSky;
#ifdef USE_ENVMAP
uniform samplerCube envMap;
uniform float envMapIntensity;
uniform mat3 envMapRotation;
vec3 tLeanSky(){ return 3.141592653589793 * textureLod(envMap, envMapRotation * vec3(0.0, 0.0, 1.0), 20.0).rgb * envMapIntensity; }
#else
vec3 tLeanSky(){ return vec3(0.0); }
#endif
`;
const IRR = /i \*= (clamp\(1\.0 \+ \(mix\(uGxAmb\.x, gxGround\(vGxW\.xy\)\.b, uGxAmb\.y\) - uGxAmb\.x\) \* [\d.]+, [\d.]+, [\d.]+\));/;

const START = "vec2 gp = vGxW.xy;", DERIV = "vec2 dx = dFdx(gp), dy = dFdy(gp);", END = "vec3 totalDiffuse";

function groundBody(src, body, W, K, sky) {
  let pars = fetchGlsl(W, K, false) + CAP, b = body;
  b = must(b, "if (uQ.w > 0.5) tTiersCap(gx, gy);", K.highCap ? `tLeanCap(gx, gy, mix(${n(K.highCap)}, uLean.y, lowCam));` : "tLeanCap(gx, gy, uLean.y);");
  b = must(b, "Ground g = tFetch(gp, gx, gy);", "Ground g = tLeanFetch(gp, gx, gy);");

  // The canopy.
  const [c0, c1] = W.snow ? K.canSnow : K.can;
  b = must(b, "float fineK = 1.0 - smoothstep(0.03, 0.05, px);", `float fineK = 1.0 - smoothstep(${n(c0)}, ${n(c1)}, px);`);
  const side = new RegExp(`if \\(obl > 0\\.0 && ${GATE.side.replace(/[().*]/g, "\\$&")}\\) \\{[\\s\\S]*?\\n  \\}\\n`);
  if (!(W.snow && K.snowSide) && !K.side) b = must(b, side, "");
  const broad = /if \(hiQ && midK > 0\.0\) \{[\s\S]*?\n\}/;
  if (K.broad === "baked") {
    const v = W.snow
      ? `(tf.b * ${n(K.snowBroad)} + tf.g * ${n(K.snowBroad * 0.4)})`
      : `(tLeanBroad * mix(${n(K.broadGain)}, 1.0, smoothstep(0.06, 0.3, px)) + tf.b * ${n(K.broadFill)})`;
    b = must(b, broad, `broad = ${v} * step(0.001, midK) * ${K.lowBroad ? "1.0" : "float(hiQ)"};`);
  } else if (K.broad === "tf") b = must(b, broad, "broad = tf.b * 0.9 * step(0.001, midK);");
  if (!K.micro) b = must(b, /if \(uQ\.x > 1\.5 && nearK > 0\.0 && sunVis > 0\.0\) \{[\s\S]*?\n\}/, "");
  if (K.grain !== 1) b = must(b, "float grain = max(0.25, 1.0 + tone * ck + mid);", `float grain = max(0.25, 1.0 + (tone * ck + mid) * mix(${n(K.grain)}, 1.0, lowCam));`);

  if (K.lod) {
    pars += `vec3 tLeanTap(sampler2D t, vec2 uv, vec2 a, vec2 b){
  vec2 sz = vec2(textureSize(t, 0)); a *= sz; b *= sz;
  float la = dot(a, a), lb = dot(b, b);
  return textureLod(t, uv, 0.5 * log2(max(max(max(la, lb) / ${n(K.lod * K.lod)}, min(la, lb)), 1.0))).rgb;
}\n`;
    b = b.replace(/textureGrad\((t(?:Tuft|Can)), ([^;]*?)\)\.rgb/g, "tLeanTap($1, $2)");
  }
  if (K.tuftFar) b = must(b, "vec3 tf = tN(textureGrad(tTuft, (gp + off) * TT, gx * TT * 1.1, gy * TT * 1.1).rgb);", `vec3 tf = vec3(0.0);
if (px < ${n(K.tuftFar)}) tf = tN(textureGrad(tTuft, (gp + off) * TT, gx * TT * 1.1, gy * TT * 1.1).rgb) * (1.0 - smoothstep(${n(K.tuftFar * 0.6)}, ${n(K.tuftFar)}, px));`);

  // The bed under fewer blades.
  b = must(b, /float under = [^;]+;/, (s) => `${K.bedReach ? s.replace(/uSward\.y/g, "(uSward.y * uLean.z)") : K.fade ? s.replace("uSward.y * 0.55", `uSward.y * ${n(K.fade * 0.92)}`) : s}\nunder *= uLeanB.z;`);

  // Paint.
  if (K.paint) {
    pars += PAINT_NEAR;
    b = must(b, /vec3 alb = tPaint\(grass, g, pp, \(uQ\.w > 0\.5 \? tTiersX : gx\), \(uQ\.w > 0\.5 \? tTiersY : gy\), (max\(ft, vec2\(0\.006\)\)), (.*)\);/, (_, ft, rest) =>
      `vec3 alb = grass;\npainted = 0.0;\nif (tLeanPainted(pp, ${ft})) alb = tPaint(grass, g, pp, tTiersX, tTiersY, ${ft}, ${rest});\nelse { ${W.under} ${W.over} }`);
  } else b = must(b, "(uQ.w > 0.5 ? tTiersX : gx), (uQ.w > 0.5 ? tTiersY : gy)", "tTiersX, tTiersY");

  // Light.
  const sun = fnText(src, "vec3 tSun(out float shadow){");
  const sh = K.shadow && sun.includes("gxLive(") ? shadowGlsl(src, K) : "";
  if (sh) {
    pars += sh + sun.replace("vec3 tSun(", "vec3 tLeanSun(").replace("gxLive(vDirectionalShadowCoord[0], s.shadowMapSize, s.shadowIntensity, s.shadowBias, 1.0)", "tLeanLive(vDirectionalShadowCoord[0], s.shadowMapSize, s.shadowIntensity, s.shadowBias)");
    b = must(b, "tSun(sunVis)", "tLeanSun(sunVis)");
  }
  if (sky) {
    const irr = IRR.exec(fnText(src, "vec3 tIrr(vec3 n){"));
    if (irr) b = must(b, "tIrr(normal)", `(vLeanSky * ${irr[1]})`);
  }
  if (K.floods && b.includes("tFloods(gp, N)")) {
    const fl = floodGlsl(src);
    if (fl) { pars += fl; b = b.replace("tFloods(gp, N)", "tLeanFloods(gp, N)"); }
  }
  return { pars, body: b };
}

const addVertex = (v, pars, main) => {
  const i = v.lastIndexOf("}");
  return must(v.slice(0, i), "void main() {", `${pars}\nvoid main() {`) + `${main}\n` + v.slice(i);
};
const skyOk = (src, K) => K.sky && src.includes("i += getIBLIrradiance(n);") && src.includes("vec3 i = getAmbientLightIrradiance(ambientLightColor);");

// -> { vertexShader, fragmentShader } with the lighter ground beside the
// full one, or null where the program is not as expected.
export function leanGround(sh, W, K) {
  return attempt(() => {
    const src = sh.fragmentShader, i = src.indexOf(START), j = src.indexOf(END, i);
    if (i < 0 || j < 0) throw new Missing(START);
    const body = must(src.slice(i, j), DERIV, "vec2 dx = tLeanDx, dy = tLeanDy;");
    const sky = skyOk(src, K) && IRR.test(src);
    const L = groundBody(src, body, W, K, sky);
    const head = must(src.slice(0, i), "void main() {", `${UNIFORMS}uniform vec4 uLeanB;\n${sky ? "varying vec3 vLeanSky;\n" : ""}${L.pars}\nvoid main() {`);
    return {
      vertexShader: sky ? addVertex(sh.vertexShader, SKY_V, "vLeanSky = tLeanSky();") : sh.vertexShader,
      fragmentShader: K.solo ? `${head}vec2 tLeanDx = dFdx(vGxW.xy), tLeanDy = dFdy(vGxW.xy);\n${L.body}\n${src.slice(j)}` : `${head}vec2 tLeanDx = dFdx(vGxW.xy), tLeanDy = dFdy(vGxW.xy);\nif (uLean.x > 0.5) {\n${L.body}\n} else {\n${body}\n}\n${src.slice(j)}`,
    };
  });
}

// ---------------------------------------------------------------- blades

// uLeanB: x blade width, y blade brightness, z bed shade, w blade contrast.
export function leanBlades(sh, W, K) {
  return attempt(() => {
    let v = sh.vertexShader, fr = sh.fragmentShader;
    const fetch = fnText(v, FETCH);
    const sky = skyOk(fr, K) && K.bladeSky && IRR.test(fr) && v.includes("float tShadeAt(vec3 w){");
    v = must(v, fetch, `${fetch}\n${UNIFORMS}uniform vec4 uLeanB;\n${K.bladeFetch ? fetchGlsl(W, K, true) : ""}`);
    if (K.bpaint) { v = must(v, "float tLeanBroad = 0.0;", "float tLeanBroad = 0.0;" + PAINT_NEAR); v = must(v, "vec3 alb = tPaint(c, g, look, vec2(ft.x, 0.0), vec2(0.0, ft.y), ft, 0.86 + 0.14 * r2, 0.92 + 0.12 * r5, painted);", `vec3 alb = c; painted = 0.0; if (tLeanPainted(look, ft)) alb = tPaint(c, g, look, vec2(ft.x, 0.0), vec2(0.0, ft.y), ft, 0.86 + 0.14 * r2, 0.92 + 0.12 * r5, painted); else { ${W.under} ${W.over} }`); }
    if (K.bladeFetch) v = must(v, "Ground g = tFetch(root, vec2(0.03, 0.0), vec2(0.0, 0.03));", "Ground g;\n    if (uLean.x > 0.5) g = tLeanFetch(root, vec2(0.03, 0.0), vec2(0.0, 0.03)); else g = tFetch(root, vec2(0.03, 0.0), vec2(0.0, 0.03));");
    v = must(v, /(float kg = [^;]+;)/, (s) => `${s}\n    kk *= uLeanB.w; kg *= uLeanB.w;`);
    v = must(v, /(float hw = max\([^;]+;)/, (s) => `${s}\n    hw *= uLeanB.x;`);
    if (K.pad !== 1 || K.tip !== 0) v = must(v, "float x = position.x * (hw * (1.0 - 0.4 * t) + 1.0);", `float x = position.x * (uLean.x > 0.5 ? hw * (1.0 - ${n(0.4 + K.tip)} * t) + ${n(K.pad)} : hw * (1.0 - 0.4 * t) + 1.0);`);
    v = must(v, /(tJit = root \+ \(vec2\(r1, r3\) - 0\.5\) \* )0\.05;/, (_, a) => `${a}(uLean.x > 0.5 ? ${n(K.jitter)} : 0.05);\n    vSun *= uLeanB.y; vAmb *= uLeanB.y;`);

    if (K.fade) v = must(v, "smoothstep(uSward.y * 0.6, uSward.y, e)", `smoothstep(uSward.y * (uLean.x > 0.5 ? ${n(K.fade)} : 0.6), uSward.y, e)`);
    let pars = UNIFORMS;
    if (K.edge) fr = must(fr, "gBand(vEdge.x, bw, 1.8)", "(uLean.x > 0.5 ? gBox(vEdge.x, bw, 2.1) : gBand(vEdge.x, bw, 1.8))");
    if (K.keep) fr = must(fr, "if (ba < 0.01) discard;", "if (ba < 0.01 && uLean.x < 0.5) discard;");
    if (K.bladeTaps === 1 && fr.includes("float tLive(vec4 coord")) {
      const live = fnText(fr, "float tLive(vec4 coord, vec2 size, float strength, float bias) {");
      const one = must(must(live, "float tLive(", "float tLeanTap("), /float t = 0\.0;[\s\S]*?vec2 e/, "float t = gxTap(c, vec2(0.0), uGxLiveK);\n  vec2 e").replace("t / 3.0", "t");
      fr = must(fr, live + "\n#endif", `${live}\n${one}\n#endif`);
      fr = must(fr, "shadow *= tLive(", "shadow *= uLean.x > 0.5 ? tLeanTap(vDirectionalShadowCoord[0], s.shadowMapSize, s.shadowIntensity, s.shadowBias) : tLive(");
      fr = fr.replace(/shadow \*= (uLean[^;]*);/, "shadow *= ($1);");
    }
    if (sky) {
      const irr = IRR.exec(fr)[1].replace("vGxW.xy", "transformed.xy");
      v = must(v, "float tShadeAt(vec3 w){", `${SKY_V}\nfloat tShadeAt(vec3 w){`);
      v = must(v, "if (transformed.z > -0.5) {", `vLeanSky = vec3(0.0);\nif (transformed.z > -0.5) { if (uLean.x > 0.5) vLeanSky = tLeanSky() * ${irr};`);
      pars += "varying vec3 vLeanSky;\n";
      fr = must(fr, "tIrr(viewMatrix[2].xyz)", "(uLean.x > 0.5 ? vLeanSky : tIrr(viewMatrix[2].xyz))");
    }
    fr = must(fr, "vec3 tSun(out float shadow", `${pars}\nvec3 tSun(out float shadow`);
    return { vertexShader: v, fragmentShader: fr };
  });
}
