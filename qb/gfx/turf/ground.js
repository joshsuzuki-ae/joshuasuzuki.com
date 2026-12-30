// The ground plane and the way the renderer's light reaches the turf.
import { CENTER_X } from "../render/shared.js";
import { LIVE_HALF, GROUND_GLSL } from "../render/lighting-shadows.js";
import { f } from "./marks.js";
import { common } from "./glsl.js";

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

export const groundPars = (W) => common(W) + W.floodPars + /* glsl */ `
uniform vec4 uSward;
uniform vec2 uSwardCalm;
`;

export const groundBody = (W) => /* glsl */ `
vec2 gp = vGxW.xy;
vec2 dx = dFdx(gp), dy = dFdy(gp);
vec2 ft = max(abs(dx) + abs(dy), vec2(1e-4));
float px = sqrt(max(length(dx) * length(dy), 1e-10));
vec3 V = cameraPosition - vGxW;
float dist = length(V); V /= dist;
// Low cameras lean on standing blades for detail. Under them, and through
// long lenses, the ground beneath is filtered wider to hold still.
float lowCam = uSwardCalm.x;
float gw = uQ.y * (1.0 + 0.15 * smoothstep(0.004, 0.02, px)) * (1.0 + uSwardCalm.y + 0.35 * lowCam * smoothstep(0.003, 0.012, px));
vec2 gx = dx * gw, gy = dy * gw;
bool hiQ = uQ.x > 0.5;
Ground g = tFetch(gp, gx, gy);

float nearK = 1.0 - smoothstep(0.005, 0.016, px);
vec2 off = tOff(gp);
// Tufts of shoots, with a lit and a shaded side.
vec3 tf = tN(textureGrad(tTuft, (gp + off) * TT, gx * TT * 1.1, gy * TT * 1.1).rgb);

// The canopy, seen from above or, at a low angle, from the side the eye is on.
vec3 cn = vec3(0.5);
float tone = 0.0;
float fineK = 1.0 - smoothstep(0.03, 0.05, px);
if (fineK > 0.0) {
  cn = textureGrad(tCan, (gp + off) * CT, gx * CT, gy * CT).rgb;
  float obl = 1.0 - smoothstep(0.45, 0.85, V.z);
  float side = cn.b;
  if (obl > 0.0 && hiQ) {
    vec2 look = -V.xy;
    float kx = smoothstep(0.35, 0.65, abs(look.x) / max(abs(look.x) + abs(look.y), 1e-4));
    if (look.y < 0.0 && kx < 1.0) {
      const vec2 cy = vec2(CT, -CT);
      side = textureGrad(tCan, (gp + off) * cy, gx * cy, gy * cy).b;
    }
    if (kx > 0.0) {
      vec2 cx = vec2(CT, look.x < 0.0 ? -CT : CT);
      side = mix(side, textureGrad(tCan, (gp.yx + off.yx) * cx + 0.31, gx.yx * cx, gy.yx * cx).b, kx);
    }
  }
  tone = (mix(cn.g, side, obl) - 0.5) * fineK;
  cn = mix(vec3(0.5), cn, fineK);
}
float hv = cn.r;
float midK = smoothstep(0.0025, 0.014, px);
// The same canopy several times larger, drawn out the way the mower runs,
// carries texture out to mid field.
float broad = 0.0;
if (hiQ && midK > 0.0) {
  const vec2 K2 = vec2(0.24, 0.42) * CT;
  vec2 m2 = (gp + off * 2.3) * K2;
  broad = (textureGrad(tCan, m2, gx * K2 * 1.5, gy * K2 * 1.5).g - 0.5) * 9.0;
}
float calm = 1.0 - (0.45 + 0.15 * lowCam) * smoothstep(0.006, 0.025, px) * (1.0 - 0.6 * uLook.x);
// High cameras have only this texture to show, so it runs stronger there.
float highK = 1.0 - 0.3 * lowCam;
float mid = (tf.r * mix(0.06, 0.2, midK) + broad * 0.1 * midK) * calm * highK * (1.0 - uSwardCalm.y);
mid = clamp(mid, -0.45, 0.55);
float ck = (2.4 + 1.0 * smoothstep(0.0015, 0.01, px)) * (1.0 - 0.3 * lowCam * smoothstep(0.003, 0.01, px));
float grain = max(0.25, 1.0 + tone * ck + mid);
vec3 grass = g.col * grain * (1.0 + vec3(0.16, 0.015, -0.13) * clamp(tf.r * 0.6 + broad * 0.5 + tone * 4.0, -2.0, 2.0));

float sunVis; vec3 sunL = tSun(sunVis);
float micro = clamp(1.0 - (0.07 + 0.08 * midK) * ${W.hard} * dot(tf.gb, uSunW.xy), 0.6, 1.4);
if (uQ.x > 1.5 && nearK > 0.0 && sunVis > 0.0) {
  float lod = max(0.0, log2(px * CT * 1024.0));
  float h1 = textureLod(tCan, (gp + off + uSunW.xy / max(uSunW.z, 0.4) * 0.008) * CT, lod + 0.5).r;
  micro *= mix(1.0, clamp(1.0 - (h1 - hv) * 0.7, 0.5, 1.4), nearK * ${W.hard});
}
// Tips catch the sheen of a mown band more than the gaps between them.
float sheen = tSheen(g.lean, V) * clamp(1.0 + (grain - 1.0) * 0.5, 0.7, 1.35);
vec2 nrm = -g.lean * 0.1 - tf.gb * 0.06;
// Under standing blades the ground is the shaded bed between them.
float under = uSward.z * (1.0 - smoothstep(uSward.y * 0.55, uSward.y, dist * uSward.x)) * min(1.0, uSward.w * 2.0);
if (g.divot > 0.005) {
  // Bare soil shows first between the blades, then swallows them.
  float ragged = (hv - 0.5) * 1.2 * nearK + (grain - 1.0) * 0.5;
  // Seen from afar, blades around a tear hide much of its floor.
  float seen = mix(1.0, 0.7, smoothstep(0.006, 0.03, px) * (1.0 - 0.5 * uLook.x)) * mix(0.85, 1.0, saturate(V.z * 2.0));
  float bare = smoothstep(0.2, 0.8, g.divot - ragged * 0.5 * (1.0 - g.divot * 0.6));
  vec3 soil = mix(tSoil(g), g.col, 0.15) * mix(1.0, clamp(grain, 0.6, 1.4), 0.4);
  // The floor of a tear lies in its own shade.
  soil *= 1.0 - 0.3 * (1.0 - smoothstep(0.5, 1.0, g.divot)) * nearK;
  grass = mix(grass, soil, bare * 0.95 * seen);
  bare *= seen;
  nrm *= 1.0 - bare; micro = mix(micro, 1.0, bare); under *= 1.0 - 0.7 * bare;
  g.divot = bare;
}
${W.cover}
float edgeK = 1.0 - smoothstep(0.01, 0.03, px);
vec2 pp = gp + ((cn.rg - 0.5) * 0.022 + tf.gb * 0.0025) * edgeK;
float cov = mix(0.96, 0.82 + 0.18 * smoothstep(0.15, 0.55, hv), nearK);
float pshade = clamp(1.0 + (grain - 1.0) * (0.7 - 0.3 * nearK) + (hv - 0.5) * 0.25 * nearK, 0.55, 1.2);
float painted;
vec3 alb = tPaint(grass, g, pp, gx, gy, max(ft, vec2(0.006)), cov, pshade, painted);

vec2 op = tOpen(gp);
float con = saturate(1.0 - (1.0 - op.x) * ${W.contact});
float sole = mix(1.0, op.y * op.y * (1.5 - 0.5 * op.y), ${W.sole});
float bNear = uBallA.w * (1.0 - smoothstep(0.3, 0.9, distance(gp, uBall.xy)));
vec2 bq = abs(gp - vec2(${f(CENTER_X)}, 50.0)) - vec2(${f(CENTER_X - 11)}, 50.0);
float wall = 0.45 + 0.55 * smoothstep(0.0, 4.0, 24.0 - length(max(bq, 0.0)) - min(max(bq.x, bq.y), 0.0));
float ao = (1.0 + (hv - 0.5) * 0.4 * nearK * (1.0 - tCov)) * con * sole * wall;
float bsh = tBallSun(gp);
under *= 1.0 - 0.6 * painted;
vec3 bed = mix(vec3(1.0), vec3(0.7, 0.72, 0.7), under);
vec3 N = normalize(vec3(nrm, 1.0));
float fall = tPool(gp);
float touch = mix(1.0, con, 0.42 + 0.28 * bNear) * mix(1.0, sole, 0.8);
${W.floods ? "tMore = tFloods(gp, N) * bed * touch * mix(1.0, micro, 0.5);" : ""}
vec3 lit = tLight(alb, N, V, sunVis * micro * bsh * touch, ao * mix(1.0, 0.72, under), sheen, max(painted, g.divot * 0.6), sunL * bed * fall, tIrr(normal));
${W.after}
reflectedLight.directDiffuse = tOverlay(lit, gp, ft, (0.7 + 0.5 * sunVis) * mix(0.6, 1.0, con) * (0.92 + 0.08 * grain));
`;
