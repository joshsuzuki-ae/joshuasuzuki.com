// The ground plane and the way the renderer's light reaches the turf.
import { CENTER_X } from "../render/shared.js";
import { LIVE_HALF, GROUND_GLSL } from "../render/lighting-shadows.js";
import { f } from "./marks.js";
import { common, hook } from "./glsl.js";
import { bedShade } from "./blades.js";
import { canopyBody } from "./canopy.js";
import { touchGround, touchSun } from "./contact.js";
import { paintEdge } from "./paint.js";
import { tierGround, tierFilter } from "./tiers.js";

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

export const groundBody = (W) => tierGround(/* glsl */ `
vec2 gp = vGxW.xy;
vec2 dx = dFdx(gp), dy = dFdy(gp);
vec2 ft = max(abs(dx) + abs(dy), vec2(1e-4));
float px = sqrt(max(length(dx) * length(dy), 1e-10));
vec3 V = cameraPosition - vGxW;
float dist = length(V); V /= dist;
// Low cameras lean on standing blades for detail. Under them, and through
// long lenses, the ground beneath is filtered wider to hold still.
float lowCam = uSwardCalm.x;
${tierFilter(W)}
vec2 gx = dx * gw, gy = dy * gw;
bool hiQ = uQ.x > 0.5;
Ground g = tFetch(gp, gx, gy);

${canopyBody(W)}
${W.cover}
${hook(W, "ground")}
${paintEdge(W)}
${touchGround(W)}
vec2 bq = abs(gp - vec2(${f(CENTER_X)}, 50.0)) - vec2(${f(CENTER_X - 11)}, 50.0);
float wall = 0.45 + 0.55 * smoothstep(0.0, 4.0, 24.0 - length(max(bq, 0.0)) - min(max(bq.x, bq.y), 0.0));
float ao = (1.0 + (hv - 0.5) * 0.4 * nearK * (1.0 - tCov)) * con * sole * wall;
float bsh = tBallSun(gp);
${bedShade(W)}
vec3 N = normalize(vec3(nrm, 1.0));
float fall = tPool(gp);
${touchSun(W)}
${W.floodGround}
vec3 lit = tLight(alb, N, V, sunVis * micro * bsh * touch, ao * mix(1.0, 0.72, under), sheen, max(painted, g.divot * 0.6), sunL * bed * fall, tIrr(normal));
${W.after}
${hook(W, "after")}
reflectedLight.directDiffuse = tOverlay(lit, gp, ft, (0.7 + 0.5 * sunVis) * mix(0.6, 1.0, con) * (0.92 + 0.08 * grain));
`, W);
