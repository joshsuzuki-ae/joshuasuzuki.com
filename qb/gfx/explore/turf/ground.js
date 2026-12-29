// The ground plane, for each way of giving the canopy depth.
import { CENTER_X } from "../../render/shared.js";
import { LIVE_HALF, GROUND_GLSL } from "../../render/lighting-shadows.js";
import { f } from "./marks.js";
import { COMMON, PAINT } from "./glsl.js";
import { CAN } from "./canopy-meta.js";

// Players' shadows on blades, three taps on a small ring. Each blade reads
// from its own slightly shifted spot, so overlaps make a soft edge.
const taps = [0, 1, 2].map((i) => {
  const a = 0.4 + (i * 2 * Math.PI) / 3, c = Math.cos(a).toFixed(4), s = Math.sin(a).toFixed(4);
  return `t += gxTap(c, vec2(${c}, ${s}) * r, uGxLiveK);`;
}).join("\n  ");
const BLADE_LIVE = /* glsl */ `
#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS > 0
float tLive(vec4 coord, vec2 size, float strength, float bias) {
  vec3 c = vec3(coord.xy, coord.z + bias);
  if (c.x <= 0.0 || c.x >= 1.0 || c.y <= 0.0 || c.y >= 1.0 || c.z >= 1.0) return 1.0;
  float r = max(${(0.045 / (LIVE_HALF * 2)).toFixed(6)}, 1.2 / size.x);
  float t = 0.0;
  ${taps}
  vec2 e = abs(c.xy * 2.0 - 1.0);
  return mix(1.0, mix(t / 3.0, 1.0, smoothstep(0.9, 0.99, max(e.x, e.y))), strength);
}
#endif
`;

export const lightIn = (field, blade) => (blade ? "#define T_BLADE\n" + BLADE_LIVE : "") + /* glsl */ `
vec3 tSun(out float shadow${blade ? ", float fixedSun" : ""}){
  shadow = ${blade ? "fixedSun" : "gxSun"};
  vec3 c = vec3(0.0);
#if NUM_DIR_LIGHTS > 0
  c = directionalLights[0].color;
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  if (receiveShadow && shadow > 0.0) {
    DirectionalLightShadow s = directionalLightShadows[0];
    ${field ? `#if defined( SHADOWMAP_TYPE_PCF )
    shadow *= ${blade ? "tLive(vDirectionalShadowCoord[0], s.shadowMapSize, s.shadowIntensity, s.shadowBias);" : "gxLive(vDirectionalShadowCoord[0], s.shadowMapSize, s.shadowIntensity, s.shadowBias, 1.0);"}
    #else` : ""}
    shadow *= getShadow(directionalShadowMap[0], s.shadowMapSize, s.shadowIntensity, s.shadowBias, s.shadowRadius, vDirectionalShadowCoord[0]);
    ${field ? "#endif" : ""}
  }
  #endif
#endif
  return c;
}
vec3 tIrr(vec3 n){
  vec3 i = getAmbientLightIrradiance(ambientLightColor);
  #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
  i += getIBLIrradiance(n);
  #endif
  ${field ? `// Less light comes back off shaded surroundings.
  i *= clamp(1.0 + (mix(uGxAmb.x, gxGround(vGxW.xy).b, uGxAmb.y) - uGxAmb.x) * 0.15, 0.65, 1.2);` : ""}
  return i;
}
`;

// The stadium's shade, which changes slowly along the ground, is read once
// per vertex of a blade. Players' shadows stay per fragment, where Apple GPUs
// read the live shadow map faster. Goes after three's shadowmap_pars_vertex.
export const SHADE_AT_VERTEX = /* glsl */ `
uniform highp sampler2DShadow uBaked;
uniform mat4 uBakedM;
uniform vec2 uGxAmb;
${GROUND_GLSL}
float tShadeAt(vec3 w){
  vec2 g = gxGround(w.xy).rg;
  float s = 1.0;
  if (uGxAmb.y > 0.5 && g.y > 0.995) s = g.x;
  else {
    vec3 c = (uBakedM * vec4(w.xy, w.z + 0.14, 1.0)).xyz;
    if (c.x > 0.0 && c.x < 1.0 && c.y > 0.0 && c.y < 1.0 && c.z < 1.0) s = texture(uBaked, c);
    if (uGxAmb.y > 0.5 && g.y > 0.005) s = mix(s, g.x, g.y);
  }
  return s;
}
// Where this blade reads the live shadow map, near its root.
void tLiveAt(vec3 w){
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  vDirectionalShadowCoord[0] = directionalShadowMatrix[0] * vec4(w.xy, 0.5 * w.z + directionalLightShadows[0].shadowNormalBias, 1.0);
#endif
}
`;

export const groundPars = (mode) => `#define MODE_${mode.toUpperCase()}\n` + COMMON + PAINT + /* glsl */ `
#ifdef MODE_SCAN
uniform sampler2D tScan, tScanN;
uniform float uScanT;
uniform vec4 uScanM;
#endif
const vec2 BM = vec2(${f(CAN.bmean[0])}, ${f(CAN.bmean[1])});
#ifdef MODE_POM
const float SLAB = 0.7;
#else
const float SLAB = 1.0;
#endif
uniform vec4 uSward;
uniform vec2 uSwardCalm;
const float REACH = ${f(CAN.reach)};
`;

export const groundBody = /* glsl */ `
vec2 gp = vGxW.xy;
vec2 dx = dFdx(gp), dy = dFdy(gp);
vec2 ft = max(abs(dx) + abs(dy), vec2(1e-4));
float px = sqrt(max(length(dx) * length(dy), 1e-10));
vec3 V = cameraPosition - vGxW;
float dist = length(V); V /= dist;
// Low cameras lean on standing blades for detail. Under them, and through
// long lenses, the ground beneath is filtered wider to hold still.
float lowCam = uSwardCalm.x;
float gw = uQ.w * (1.0 + 0.2 * smoothstep(0.004, 0.02, px)) * (1.0 + uSwardCalm.y + 0.45 * lowCam * smoothstep(0.003, 0.012, px));
vec2 gx = dx * gw, gy = dy * gw;
bool hiQ = uQ.z > 0.5;
Ground g = tFetch(gp, gx, gy);

float nearK = 1.0 - smoothstep(0.005, 0.016, px);
vec2 off = tOff(gp);
vec2 cp = gp;
float reach = 1.0 - smoothstep(uQ.y * 0.45, uQ.y, dist);
float slab = DEP * SLAB * g.relief * reach * (1.0 - g.divot);
vec2 run = -V.xy / max(V.z, 0.28) * slab;
float lod = max(0.0, log2(px * CT * 1024.0));
vec3 cn = CM;
vec2 root = vec2(0.0), nrm = vec2(0.0);
float cav = 1.0, grain = 1.0, hv = CM.x, clump = 1.0;
vec2 jit = vec2(0.0);
vec3 grass;

#ifdef MODE_SCAN
  vec3 sc = textureGrad(tScan, (gp + off) * uScanT, gx * uScanT, gy * uScanT).rgb;
  vec3 sn = textureGrad(tScanN, (gp + off) * uScanT, gx * uScanT, gy * uScanT).rgb;
  vec3 sc2 = textureGrad(tScan, ROT * gp * uScanT * 0.37, gx * uScanT * 0.37, gy * uScanT * 0.37).rgb;
  float midK = mix(0.25, 0.7, smoothstep(0.003, 0.012, px));
  sc = sc / uScanM.xyz * mix(1.0, dot(sc2, vec3(0.25, 0.6, 0.15)) / uScanM.w, midK);
  grain = dot(sc * uScanM.xyz, vec3(0.25, 0.6, 0.15)) / uScanM.w;
  grass = g.col * mix(vec3(grain), sc, 0.5);
  nrm = (sn.xy * 2.0 - 1.0) * 0.4 * nearK;
  root = (sn.xy * 2.0 - 1.0) * 0.015;
  hv = sn.b;
#else
  bool done = false;
#if defined(MODE_POM)
  if (slab > 0.0004) {
    int N = clamp(int(uQ.x * (1.3 - 0.7 * V.z)), 3, 16);
    float st = 1.0 / float(N);
    vec2 o = gp - run * 0.5;
    float t = 0.0, prev = 1.0 - textureLod(tCan, (o + off) * CT, lod).r;
    for (int i = 0; i < 16; i++) {
      if (i >= N) break;
      float t1 = t + st;
      float gap = 1.0 - t1 - textureLod(tCan, (o + off + run * t1) * CT, lod).r;
      if (gap <= 0.0) { t += st * saturate(prev / max(prev - gap, 1e-4)); break; }
      t = t1; prev = gap;
    }
    cp = o + run * t;
  }
#endif
#if defined(MODE_VOLUME)
  if (slab > 0.0004) {
    // Slices through the canopy, composited front to back. Each covers the
    // share of its footprint standing above it, so it stays smooth in mips.
    int N = clamp(int(uQ.x * (1.25 - 0.6 * V.z) * (0.5 + 0.5 * reach)), 3, 12);
    float invN = 1.0 / float(N);
    float w = 0.04 + ${f(CAN.sd)} * 1.4 * sqrt(1.0 - exp2(-0.8 * lod));
    vec2 o = gp - run * 0.6;
    vec2 shear = g.lean * slab * 0.5;
    float T = 1.0;
    vec3 cs = vec3(0.0); vec2 acc = vec2(0.0);
    float gain = (9.0 + 8.0 * (1.0 - V.z)) * invN;
    for (int i = 0; i < 12; i++) {
      if (i >= N) break;
      float z = 0.95 - 0.75 * (float(i) + 0.5) * invN;
      vec2 q = o + run * (1.0 - z);
      vec3 c = textureLod(tCan, (q + off - shear * z) * CT, lod + 0.3).rgb;
      float cov = smoothstep(z - w, z + w, c.r);
      float k = i == N - 1 ? T : T * min(1.0, cov * gain);
      cs += c * k; acc.x += (1.0 - z) * k; T *= 1.0 - min(1.0, cov * gain);
      if (i == N - 1) T = 0.0;
      if (T < 0.04) { cs /= 1.0 - T; acc.x /= 1.0 - T; break; }
    }
    cp = o + run * acc.x;
    off -= shear * (1.0 - acc.x);
    cn = cs - vec3(0.0, 0.04 * mix(0.5, 1.1, 1.0 - V.z), 0.0);
    done = true;
  }
#endif
  // Past this footprint the fine layer is its mean.
  float fineK = 1.0 - smoothstep(0.03, 0.045, px);
  if (!done && fineK > 0.0) cn = mix(CM, textureGrad(tCan, (cp + off) * CT, gx * CT, gy * CT).rgb, fineK);
#if defined(MODE_VOLUME)
  else if (reach < 0.999) cn = mix(textureGrad(tCan, (cp + off) * CT, gx * CT, gy * CT).rgb, cn, smoothstep(0.0, 0.6, reach));
#endif
#if defined(MODE_POM)
  cn.g -= 0.032 * reach * reach * (1.2 - V.z);
#endif
  hv = cn.r;
  if (nearK > 0.0 && hiQ) {
    vec3 nb = textureGrad(tCanN, (cp + off) * CT, gx * CT, gy * CT).rgb;
    root = (nb.xy * 2.0 - 1.0 - BM) * REACH;
    nrm = (nb.xy * 2.0 - 1.0 - BM) * 0.2 * nearK;
    cav = nb.b / ${f(CAN.ao)};
  } else root = (cn.rg - CM.xy) * 0.03;
  // The same canopy, several times larger, carries texture out to mid field.
  float midK = smoothstep(0.0025, 0.014, px);
  // Shifted per band with the fine layer so no row of repeats runs on.
  vec2 m2 = gp.yx + tOff(gp).yx * 3.1;
  // Layers read with boosted contrast are filtered a little wider, or the
  // boost would bring shimmer with it.
  vec3 cc = textureGrad(tCan, m2 * CT * 0.32, gx.yx * CT * 0.38, gy.yx * CT * 0.38).rgb - CM;
  jit = cc.rg * 0.04 * (0.5 + midK);
  bool top = uQ.z > 1.5;
  float calm = 1.0 - 0.6 * smoothstep(0.006, 0.025, px) * (1.0 - 0.6 * uLook.x);
  // High cameras have only this texture to show, so it runs a little stronger there.
  float mid = cc.g * 2.0 * mix(0.6, (top ? 1.9 : 2.2) * (1.15 - 0.15 * lowCam), midK) * (0.4 + 0.6 * calm);
  // Clumps of shoots with a lit and a shaded side.
  if (top) {
    const float K1 = 0.4;
    vec3 k1 = (textureGrad(tClump, (gp + off) * K1, gx * K1 * 1.1, gy * K1 * 1.1).rgb - 0.5) * 5.88;
    float kc = 1.2 - 0.15 * lowCam;
    mid += k1.r * (0.06 + 0.07 * midK) * kc;
    clump = 1.0 - (0.06 + 0.06 * midK) * kc * dot(k1.gb, uSunW.xy);
    jit += k1.gb * 0.004;
  }
  mid = clamp(mid, -0.5, 0.6) * (1.0 - uSwardCalm.y);
  float ck = (0.8 + 0.4 * smoothstep(0.0015, 0.01, px)) * (1.0 - 0.15 * lowCam * smoothstep(0.003, 0.01, px));
  grain = max(0.2, 1.0 + (cn.g - CM.y) * 2.0 * ck + mid);
  grass = tBladeCol(g.col, cn, ck) * max(0.3, 1.0 + mid);
#endif

float sunVis; vec3 sunL = tSun(sunVis);
float micro = 1.0;
#if !defined(MODE_SCAN)
if (uQ.z > 1.5 && nearK > 0.0 && sunVis > 0.0) {
  float h1 = textureLod(tCan, (cp + off + uSunW.xy / max(uSunW.z, 0.4) * DEP * 0.25) * CT, lod + 0.5).r;
  micro = mix(1.0, clamp(1.0 - (h1 - hv) * 0.8, 0.4, 1.4), nearK);
}
micro *= mix(1.0, clamp(cav, 0.6, 1.4), 0.35 * nearK);
#endif
float sheen = tSheen(g.lean, V);
micro *= clamp(clump, 0.6, 1.4);
nrm -= g.lean * 0.1;
// Under standing blades the ground is the shaded bed between them.
float under = uSward.z * (1.0 - smoothstep(uSward.y * 0.55, uSward.y, dist * uSward.x)) * min(1.0, uSward.w * 1.6);
if (g.divot > 0.005 || abs(g.d0) > 0.01) {
  // Bare soil shows first between the blades, then swallows them.
  float ragged = (hv - CM.x) * 1.4 * nearK + (grain - 1.0) * 0.5;
  // Seen from afar, blades around a gouge hide much of its floor.
  float seen = mix(1.0, 0.7, smoothstep(0.006, 0.03, px) * (1.0 - 0.5 * uLook.x)) * mix(0.85, 1.0, saturate(V.z * 2.0));
  float bare = saturate(smoothstep(0.2, 0.8, g.divot - ragged * 0.5 * (1.0 - g.divot * 0.6)));
  vec3 soil = textureGrad(tSoil, cp * 1.6, gx * 1.6, gy * 1.6).rgb * vec3(1.65, 1.7, 1.5);
  soil = mix(soil, g.col, 0.12);
  soil *= mix(1.0, clamp(grain, 0.6, 1.4), 0.6 - 0.4 * nearK) * (1.0 + 0.7 * g.d0);
  grass = mix(grass * (1.0 + 0.5 * g.d0), soil, bare * 0.95 * seen);
  bare *= seen;
  nrm *= 1.0 - bare; micro = mix(micro, 1.0, bare); under *= 1.0 - 0.7 * bare;
  g.divot = bare;
}
float edgeK = 1.0 - smoothstep(0.012, 0.035, px);
float jitK = 0.7 * (1.0 - smoothstep(0.015, 0.045, px));
vec2 pp = cp + (root * 0.6 + (cn.rg - CM.xy) * 0.01) * edgeK + jit * jitK;
float cov = mix(0.95, 0.78 + 0.22 * smoothstep(0.25, 0.65, hv), nearK);
float pshade = clamp(1.0 + (grain - 1.0) * (0.8 - 0.35 * nearK) + (hv - CM.x) * 0.3 * nearK, 0.5, 1.2);
float painted;
vec3 alb = tPaint(grass, g, pp, gx, gy, max(ft, vec2(0.009)), nearK, cov, pshade, painted);

float con = tOpen(gp);
float bNear = uBallA.w * (1.0 - smoothstep(0.3, 0.9, distance(gp, uBall.xy)));
vec2 bq = abs(gp - vec2(${f(CENTER_X)}, 50.0)) - vec2(${f(CENTER_X - 11)}, 50.0);
float wall = 0.45 + 0.55 * smoothstep(0.0, 4.0, 24.0 - length(max(bq, 0.0)) - min(max(bq.x, bq.y), 0.0));
float ao = (1.0 + (clamp(cav, 0.5, 1.6) - 1.0) * 0.5 * nearK) * con * wall;
float bsh = tBallSun(gp);
under *= 1.0 - 0.6 * painted;
vec3 bed = mix(vec3(1.0), vec3(0.72, 0.72, 0.7), under);
vec3 lit = tLight(alb, normalize(vec3(nrm, 1.0)), V, sunVis * micro * bsh * mix(1.0, con, 0.4 + 0.3 * bNear), ao * mix(1.0, 0.7, under), sheen, max(painted, g.divot * 0.6), sunL * bed, tIrr(normal));
reflectedLight.directDiffuse = tOverlay(lit, gp, ft, (0.7 + 0.5 * sunVis) * mix(0.6, 1.0, con) * (0.92 + 0.08 * grain));
`;
