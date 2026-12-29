// The stadium's materials. Each answers rain, snow and floodlight itself.
import { THREE, CENTER_X, MID_Y } from "../render/shared.js";
import { LIGHT_GLSL } from "../render/lighting.js";
import { weatherInputs } from "../weather/inputs.js";
import { DYES } from "./dye.js";

const f = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(+v.toFixed(4)));
const MID = `vec2(${f(CENTER_X)}, ${f(MID_Y)})`;

const HELP = /* glsl */ `
float stH(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
// Coverage of a line of half width w at distance d, filtered over px.
float stLine(float d, float w, float px){ px = max(px, 1e-4); return (clamp(d + w, -px * 0.5, px * 0.5) - clamp(d - w, -px * 0.5, px * 0.5)) / px; }
float stRep(float v, float p, float w, float px){ return mix(stLine(v - floor(v / p + 0.5) * p, w, px), 2.0 * w / p, smoothstep(0.3, 1.0, px / p)); }
float stVis(float per, float px){ return 1.0 - smoothstep(0.15, 0.5, px / per); }
`;

// Floodlight on the stands where lighting's rig doesn't supply it.
const nightLight = (wx, seen) => (wx.lit && !wx.rigged ? `
  reflectedLight.directDiffuse = vec3(0.0);
  reflectedLight.directSpecular *= 0.2;
  reflectedLight.indirectDiffuse += diffuseColor.rgb * wxStandsOn(vGxW, gwn) * (0.3183 * (${seen}));
  reflectedLight.indirectSpecular *= ${seen};` : wx.lit ? `reflectedLight.indirectDiffuse *= ${seen}; reflectedLight.indirectSpecular *= ${seen};` : "");

export function shellMaterial(light, { layers, noise, U }) {
  const wx = weatherInputs(light);
  const day = wx.relit ? 0 : 1;
  return light.shade(new THREE.MeshStandardMaterial({ roughness: 0.8 }), {
    tag: "stadium-shell", weather: "own", role: "stands", vision: false,
    uniforms: { tSurf: { value: layers }, tN: { value: noise }, ...U, ...wx.uniforms },
    vPars: `attribute vec4 aCol; attribute vec4 aMat; attribute vec4 aNrm; attribute float aSky; uniform vec3 uDye[${DYES}]; varying vec4 vCol; varying vec4 vMat; flat varying float vKind; varying vec3 vWN; varying vec2 vU;`,
    vMain: "int dye = int(aNrm.w * 127.0 + 0.5); vCol = vec4(dye > 0 ? uDye[dye] : aCol.rgb * aCol.rgb, aCol.a); vMat = vec4(aMat.y, aMat.z * 4.0, aMat.w, aSky); vKind = floor(aMat.x * 255.0 + 0.5); vWN = aNrm.xyz; vU = uv;",
    fPars: `${wx.glsl}${HELP}
precision highp sampler2DArray;
uniform sampler2DArray tSurf; uniform sampler2D tN; uniform vec3 uAccent; uniform vec3 uAccent2; uniform vec4 uSt; uniform vec4 uStQ;
varying vec4 vCol; varying vec4 vMat; flat varying float vKind; varying vec3 vWN; varying vec2 vU;
vec3 stBump = vec3(0.0); vec3 stEmit = vec3(0.0); float stRough = 0.8, stMetal = 0.0, stAo = 1.0, stGrain = 0.5, stOpen = 1.0, stThru = 0.0, stHaze = 0.0;`,
    color: `{
  int k = int(vKind + 0.5);
  vec3 N = normalize(vWN);
  vec3 T = abs(N.z) > 0.8 ? vec3(1.0, 0.0, 0.0) : normalize(vec3(-N.y, N.x, 0.0));
  vec3 Bt = cross(N, T);
  vec2 uv = vU;
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  float px = max(length(dx), length(dy)) * 0.7 + 1e-4;
  vec4 m = textureGrad(tN, uv / 37.0, dx / 37.0, dy / 37.0);
  vec3 c = vCol.rgb;
  float ex = vMat.z, glow = vMat.y;
  stRough = vMat.x; stAo = vCol.a; stGrain = m.g; stOpen = vMat.w;
  vec2 bump = vec2(0.0);
  if (k < 8) {
    // Scanned surfaces.
    float sc = k == 0 ? 5.0 : k == 1 ? 4.0 : k == 2 ? 2.6 : k == 3 ? 2.4 : k == 4 ? 2.6 : k == 5 ? 3.6 : k == 6 ? 4.0 : 6.0;
    vec3 s = textureGrad(tSurf, vec3(uv / sc, float(k)), dx / sc, dy / sc).rgb;
    float amt = k == 0 ? 1.0 : k == 5 ? 0.8 : k == 7 ? 1.0 : 1.1;
    c *= max(1.0 + (s.b * 2.0 - 1.0) * amt, 0.2) * (0.82 + 0.36 * m.r);
    bump = (s.rg * 2.0 - 1.0) * vec2(1.0, -1.0) * (k == 2 ? 1.0 : 0.75) * uStQ.x;
    stGrain = mix(m.g, s.b, 0.5);
    if (abs(N.z) < 0.6 && k != 2) {
      // Weathering that runs down walls.
      float st = textureGrad(tN, uv / vec2(5.0, 40.0), dx / vec2(5.0, 40.0), dy / vec2(5.0, 40.0)).g;
      c *= 0.86 + 0.24 * st;
    }
    if (k == 0) {
      float j = max(stRep(uv.x, 3.2, 0.02, px), stRep(uv.y, 2.4, 0.02, px));
      c *= (1.0 - 0.35 * j) * (0.95 + 0.1 * stH(floor(uv / vec2(3.2, 2.4))));
    } else if (k == 1 || k == 7) {
      float j = max(stRep(uv.x, 5.0, 0.02, px), stRep(uv.y, 5.0, 0.02, px));
      c *= 1.0 - 0.25 * j;
    } else if (k == 2) {
      stMetal = 0.25;
      c *= 1.0 - 0.2 * stRep(uv.y, 6.0, 0.03, px);
    } else if (k == 3) {
      c *= 0.94 + 0.12 * stH(floor(uv / vec2(0.3, 0.15))) * stVis(0.3, px) + 0.06 * (1.0 - stVis(0.3, px));
    }
  } else if (k == 8) {
    c *= 0.95 + 0.1 * m.g;
  } else if (k == 9) {
    // Metal cladding panels.
    vec2 per = ex > 0.5 ? vec2(1.2, 4.0) : vec2(3.0, 1.5);
    float j = max(stRep(uv.x, per.x, 0.018, px), stRep(uv.y, per.y, 0.018, px));
    float h = stH(floor(uv / per));
    float vis = stVis(per.y * 2.0, px);
    c *= (0.93 + 0.14 * mix(0.5, h, vis)) * (1.0 - 0.45 * j) * (0.92 + 0.16 * m.r);
    bump = (vec2(h, fract(h * 7.3)) - 0.5) * 0.06 * vis;
    stMetal = 0.2;
  } else if (k == 10) {
    // Membrane: seams every few yards, daylight through it.
    float j = stRep(uv.x, 2.5, 0.04, px);
    c *= (0.92 + 0.14 * m.g) * (1.0 - 0.2 * j);
    stThru = 0.35 + 0.65 * ex;
  } else if (k == 11) {
    // Louvres; ex > 0.5 runs them upright.
    float v = ex > 0.5 ? uv.x : uv.y, per = 0.5, q = fract(v / per), vis = stVis(per, px);
    float l = mix(0.35, 1.1, smoothstep(0.05, 0.3, q) * (1.0 - smoothstep(0.8, 1.0, q)));
    c *= mix(0.82, l * (0.85 + 0.3 * stH(vec2(floor(v / per), 1.0))), vis) * (0.92 + 0.16 * m.r);
    bump = (ex > 0.5 ? vec2(q - 0.5, 0.0) : vec2(0.0, q - 0.5)) * 0.8 * vis;
  } else if (k == 12) {
    // A bank of floodlights, one per unit of uv.
    vec2 q = fract(uv) - 0.5;
    float vis = stVis(1.0, px);
    float cell = mix(0.55, (1.0 - smoothstep(0.3, 0.4, max(abs(q.x), abs(q.y)))), vis);
    float on = mix(0.6, 1.0, wxFlood);
    stEmit = vec3(1.0, 0.97, 0.93) * cell * glow * uWxGlow.x * on * 2.0;
    c = mix(vec3(0.03), vec3(0.55, 0.57, 0.6), cell);
    stOpen = 0.0;
  } else if (k == 13) {
    // Rows of seats seen from afar. v counts rows.
    vec2 q = vec2(uv.x / 0.6, uv.y);
    float vis = stVis(0.6, px);
    float back = smoothstep(0.3, 0.4, fract(q.y)) * (1.0 - smoothstep(0.85, 0.95, fract(q.y))) * (1.0 - smoothstep(0.36, 0.46, abs(fract(q.x) - 0.5)));
    c = mix(vec3(0.09, 0.09, 0.09), c, mix(0.5, back, vis));
    stOpen *= 0.5;
  } else if (k == 14) {
    // Inflated roof cushions.
    vec2 per = vec2(6.0, 4.5), q = fract(uv / per) - 0.5;
    float j = max(stRep(uv.x, per.x, 0.12, px), stRep(uv.y, per.y, 0.12, px));
    float dome = 1.0 - dot(q, q) * 2.5;
    c = mix(c * (0.8 + 0.3 * dome), vec3(0.5), j);
    bump = q * 0.5 * stVis(4.0, px);
    stThru = (0.6 + 0.4 * ex) * (1.0 - j) * (0.7 + 0.5 * dome);
  } else if (k == 15) {
    // Perforated grille or speaker cloth.
    vec2 q = fract(uv / 0.25) - 0.5;
    float vis = stVis(0.25, px);
    c *= mix(0.75, 0.4 + 0.7 * smoothstep(0.2, 0.35, length(q)), vis);
    c *= 1.0 - 0.5 * max(stRep(uv.x, 2.0, 0.04, px), stRep(uv.y, 2.0, 0.04, px));
  } else if (k == 16) {
    // Distant towers.
    vec2 per = vec2(3.2, 4.2), q = fract(uv / per), id = floor(uv / per);
    float vis = stVis(4.2, px);
    float win = step(0.15, q.x) * step(q.x, 0.85) * step(0.25, q.y) * step(q.y, 0.85);
    float h = stH(id + floor(vGxW.xy / 30.0));
    float w = mix(0.42, win, vis);
    c = mix(c, c * 0.35 + uSkyAvg * 0.12, w);
    stRough = mix(0.8, 0.3, w);
    float lit = mix(0.3, win * step(0.62, h), vis);
    stEmit = vec3(1.0, 0.75, 0.45) * lit * 0.5 * wxNight;
    stHaze = 1.0;
  } else if (k == 17) {
    vec4 l = textureGrad(tN, uv / 6.0, dx / 6.0, dy / 6.0);
    c *= 0.55 + 0.9 * l.b * (0.6 + 0.8 * m.r);
    bump = (l.gb - 0.5) * 1.5;
  } else if (k == 18) {
    // House lights and accent strips. ex > 0.5: an accent that answers a score.
    float pulse = ex > 0.5 ? 1.0 + uSt.y * (0.7 + uSt.z * 0.6 * sin(uSt.x * 8.0 - (vGxW.x + vGxW.y) * 0.15)) : 1.0;
    stEmit = c * glow * uWxGlow.y * pulse * (ex > 0.5 ? mix(0.6, 1.3, wxNight) : 1.0);
    c *= 0.3; stOpen = 0.0;
  } else if (k == 19) {
    // Aisle steps with painted nosings; v runs 0..1 up each step.
    vec3 s = textureGrad(tSurf, vec3(uv / 4.0, 1.0), dx / 4.0, dy / 4.0).rgb;
    c *= mix(1.0, s.b * 2.0, 0.7);
    float nose = stLine(uv.y - 0.07, 0.05, px);
    c = mix(c, vec3(0.45, 0.33, 0.08), nose * 0.8);
  } else if (k == 20) {
    // Ceilings with downlights.
    vec2 per = vec2(4.0, 3.0), q = (fract(uv / per) - 0.5) * per;
    float d = length(q), vis = stVis(3.0, px);
    c *= (0.9 + 0.2 * m.g) * (1.0 - 0.2 * stRep(uv.x, 4.0, 0.03, px));
    float lamp = mix(0.02, 1.0 - smoothstep(0.18, 0.25 + px, d), vis);
    float halo = exp(-d * 1.6) * 0.12;
    stEmit = vec3(1.0, 0.85, 0.65) * (lamp * 3.0 + halo * c * 3.0) * uWxGlow.y * (ex > 0.0 ? ex : 1.0);
  } else if (k == 21) {
    c *= 0.92 + 0.16 * m.g;
    stMetal = 0.35;
  } else if (k == 22) {
    // Team striping.
    float q = fract(uv.y / 3.0);
    float band = stLine((q - 0.5) * 3.0, 0.5, px);
    c = mix(c, uAccent2, band);
  } else if (k == 23) {
    vec4 l = textureGrad(tN, vGxW.xy / 160.0, dFdx(vGxW.xy) / 160.0, dFdy(vGxW.xy) / 160.0);
    c *= 0.7 + 0.6 * l.r;
    c = mix(c, c * vec3(1.25, 1.1, 0.8), smoothstep(0.4, 0.7, l.g));
    stHaze = 1.0;
  } else if (k == 24) {
    // Deep upright fins.
    float per = ex > 0.5 ? 2.4 : 1.2, q = fract(uv.x / per), vis = stVis(per, px);
    float fin = smoothstep(0.0, 0.08, q) * (1.0 - smoothstep(0.45, 0.55, q));
    c *= mix(0.7, mix(0.35, 1.1, fin), vis) * (0.94 + 0.12 * m.r);
    bump.x = (q < 0.5 ? (q - 0.25) * 2.0 : 0.0) * vis;
    stMetal = 0.2;
  } else if (k == 25) {
    // An arcade: one bay per 6 yards across, v 0..8 up.
    vec2 q = vec2((fract(uv.x / 6.0) - 0.5) * 6.0, uv.y);
    float d = q.y > 4.5 ? length(q - vec2(0.0, 4.5)) - 2.0 : max(abs(q.x) - 2.0, 0.8 - q.y);
    float inside = 1.0 - smoothstep(-px, px, d);
    float ring = stLine(d - 0.25, 0.2, px);
    vec3 s = textureGrad(tSurf, vec3(uv / 3.0, ex > 0.5 ? 3.0 : 5.0), dx / 3.0, dy / 3.0).rgb;
    c *= mix(1.0, s.b * 2.0, 0.7) * (1.0 + 0.25 * ring);
    float h = stH(vec2(floor(uv.x / 6.0), 3.0));
    vec3 room = vec3(1.0, 0.72, 0.45) * (0.15 + 0.5 * h) * smoothstep(0.5, 6.0, q.y);
    stEmit = room * inside * uWxGlow.w * 0.8;
    c = mix(c, vec3(0.03), inside);
  } else if (k == 26) {
    // Water.
    vec2 w = vGxW.xy;
    float r = textureGrad(tN, w / vec2(60.0, 20.0), dFdx(w) / vec2(60.0, 20.0), dFdy(w) / vec2(60.0, 20.0)).b;
    bump = vec2(r - 0.5, m.b - 0.5) * 0.3;
    stRough = 0.15; stHaze = 1.0; stOpen = 0.0;
  } else if (k == 28) {
    // Planted wall.
    vec4 l = textureGrad(tN, uv / 5.0, dx / 5.0, dy / 5.0);
    c *= 0.45 + 1.1 * l.b;
    c = mix(c, c * vec3(1.5, 1.2, 0.7), smoothstep(0.45, 0.7, m.g));
    bump = (l.gb - 0.5) * 1.6;
  } else if (k == 29) {
    // Ribbed roof decking with seams across.
    float q = fract(uv.x / 0.8), vis = stVis(0.8, px);
    c *= mix(0.9, 0.65 + 0.45 * smoothstep(0.1, 0.4, q) * (1.0 - smoothstep(0.6, 0.9, q)), vis) * (0.9 + 0.2 * m.r);
    c *= 1.0 - 0.4 * stRep(uv.y, 6.0, 0.08, px);
    bump.x = (q - 0.5) * 0.8 * vis;
    stMetal = 0.2;
  } else if (k == 30) {
    // A lit lattice screen: diamonds of light behind dark mullions.
    vec2 q = vec2(uv.x + uv.y, uv.x - uv.y) / 4.0;
    float j = max(stRep(q.x, 1.0, 0.08, px / 3.0), stRep(q.y, 1.0, 0.08, px / 3.0));
    float h = stH(floor(q));
    stEmit = mix(vec3(1.0, 0.75, 0.5), uAccent, ex) * (0.12 + 0.4 * h) * (1.0 - j) * uWxGlow.w * (1.0 + 0.6 * uSt.y);
    c = mix(vec3(0.04), c, j);
  } else if (k == 27) {
    // Diagrid skin.
    vec2 q = vec2(uv.x + uv.y, uv.x - uv.y) / 7.0;
    float j = max(stRep(q.x, 1.0, 0.06, px / 5.0), stRep(q.y, 1.0, 0.06, px / 5.0));
    float h = stH(floor(q));
    vec3 pane = mix(vec3(0.05, 0.06, 0.07), uSkyAvg * 0.4, 0.3 + 0.5 * h);
    stEmit = uAccent * (0.1 + 0.5 * h) * (1.0 - j) * (0.1 + 0.9 * wxNight) * (1.0 + uSt.y);
    c = mix(pane, c, j);
    stRough = mix(0.2, 0.5, j);
  }
  if (glow > 0.0 && k != 12 && k != 18) { stEmit += c * glow * uWxGlow.y; stOpen *= 0.0; }
  stBump = T * bump.x + Bt * bump.y;
  diffuseColor.rgb = max(c, 0.0);
}`,
    surface: "gxAo = stAo; roughnessFactor = stRough; totalEmissiveRadiance += stEmit;",
    normal: `metalnessFactor = stMetal;
normal = normalize((viewMatrix * vec4(normalize(normalize(vWN) + stBump), 0.0)).xyz);
${wx.stdSurface({ open: "stOpen", grain: "stGrain" })}`,
    light: `{
  ${wx.lit ? "" : `// Light bounced around the bowl reaches a little of the occluded parts.
  reflectedLight.indirectDiffuse += diffuseColor.rgb * mix(vec3(0.05, 0.045, 0.04), uSkyAvg * 0.25, stAo) * (0.4 + 0.6 * stAo);`}
  ${nightLight(wx, "(0.25 + 0.75 * stAo)")}
  if (stThru > 0.0 && gwn0.z < 0.2) {
    ${day ? `reflectedLight.indirectDiffuse += diffuseColor.rgb * (uSkyAvg * 0.6 + uSunCol * 0.3183 * max(uSunDir.z, 0.0) * 0.4) * stThru;`
      : wx.lit ? `reflectedLight.indirectDiffuse += diffuseColor.rgb * wxStandsAt(vGxW) * 0.3183 * 0.22 * (0.4 + 0.6 * stAo) + uAccent * 0.03 * stThru;`
      : `reflectedLight.indirectDiffuse += diffuseColor.rgb * uSkyAvg * 0.6 * stThru;`}
  }
  if (stHaze > 0.0) {
    // Scenery beyond the stadium sits deeper in the air.
    float far = clamp((length(vGxW.xy - ${MID}) - 150.0) / 500.0, 0.0, 1.0);
    vec3 air = uHazeCol;
    float a = 0.2 + 0.45 * far;
    reflectedLight.directDiffuse *= 1.0 - a; reflectedLight.indirectDiffuse = reflectedLight.indirectDiffuse * (1.0 - a) + air * a;
    reflectedLight.directSpecular *= 1.0 - a; reflectedLight.indirectSpecular *= 1.0 - a;
  }
}`,
  });
}

// Everything printed or shown on a screen, the live board included.
// aEx: x mode (0 printed, 1 video, 2 ribbon, 3 lit sign, 4 cloth, 5 live board), y gain, z phase, w occlusion.
export function signMaterial(light, map, { U }) {
  const wx = weatherInputs(light);
  return light.std({ map, roughness: 0.6 }, {
    tag: "stadium-signs", weather: "own", role: "stands", vision: false,
    uniforms: { ...U, ...wx.uniforms },
    vPars: "attribute vec4 aEx; attribute vec2 aLoc; varying vec4 vEx; varying vec2 vL;",
    vMain: "vEx = aEx; vL = aLoc;",
    fPars: `${wx.glsl}${HELP}
uniform vec3 uAccent; uniform vec4 uSt; varying vec4 vEx; varying vec2 vL; vec3 stLed = vec3(0.0); float stMode = 0.0;`,
    color: `{
  stMode = floor(vEx.x + 0.5);
  vec3 c = diffuseColor.rgb;
  float px = length(fwidth(vL)) + 1e-4;
  if (stMode > 4.5) {
    // The live board: even and crisp, white near 1.4.
    stLed = c * 1.45 * vEx.y * mix(1.0, uWxGlow.z, 0.5);
    diffuseColor.rgb = vec3(0.01);
    stMode = 1.0;
  } else if (stMode > 0.5 && stMode < 3.5) {
    // Cabinet seams and a faint unevenness up close.
    vec2 q = vL / 1.25;
    float seam = max(stRep(q.x, 1.0, 0.012, px / 1.25), stRep(q.y, 1.0, 0.012, px / 1.25));
    float vis = stVis(1.25, px);
    c *= (1.0 - 0.25 * seam) * mix(1.0, 0.96 + 0.08 * stH(floor(q)), vis);
    float gain = vEx.y;
    if (stMode > 1.5 && stMode < 2.5) {
      // A slow sheen along the ribbons, and a chase after a home score.
      float s = vL.x * 0.04 + vEx.z;
      gain *= 0.94 + 0.08 * sin(s * 6.283 - uSt.x * 0.8);
      float chase = 0.5 + 0.5 * uSt.z * sin(vL.x * 0.5 - uSt.x * 8.0);
      c = mix(c, uAccent * (0.6 + 0.8 * chase), uSt.y * 0.5 * uSt.z);
      gain *= 1.0 + 0.3 * uSt.y;
    } else if (stMode < 1.5) gain *= 1.0 + 0.15 * uSt.y;
    stLed = pow(c, vec3(1.08)) * 1.7 * gain * (stMode > 2.5 ? uWxGlow.y * 0.6 : uWxGlow.z);
    diffuseColor.rgb = vec3(0.015);
  } else {
    if (stMode > 3.5) { c *= 0.9 + 0.1 * sin(vL.x * 5.0 + vEx.z * 6.0); }
    else c *= 0.7 + 0.3 * smoothstep(0.0, 2.5, vGxW.z);
    diffuseColor.rgb = c;
    stLed = c * vEx.y * (0.3 + 0.7 * wxNight);
  }
}`,
    surface: `totalEmissiveRadiance += stLed; gxAo = vEx.w; roughnessFactor = stMode > 3.5 ? 0.9 : stMode < 0.5 ? 0.5 : 0.55;`,
    normal: wx.wet ? "if (stMode < 0.5) { diffuseColor.rgb *= 0.85; roughnessFactor = 0.3; }" : "",
    light: wx.lit ? `if (stMode > 0.5 && stMode < 3.5) { reflectedLight.directSpecular = vec3(0.0); reflectedLight.directDiffuse = vec3(0.0); reflectedLight.indirectSpecular *= 0.3; }
  else { ${nightLight(wx, "(0.4 + 0.6 * vEx.w)")} }` : `if (stMode > 0.5 && stMode < 3.5) reflectedLight.indirectSpecular *= 0.5;`,
  });
}

// Glass. aEx: width, height, seed, kind (0 suite, 1 curtain wall, 2 concourse, 3 window onto the outside).
export function glassMaterial(light, { U }) {
  const wx = weatherInputs(light);
  return light.std({ color: 0x050607, roughness: 0.1, metalness: 0.0 }, {
    tag: "stadium-glass", weather: "own", role: "stands", vision: false,
    uniforms: { ...U, ...wx.uniforms },
    vPars: "attribute vec4 aEx; attribute vec2 aLoc; flat varying vec4 vEx; varying vec2 vG; varying vec3 vN; varying float vAo;",
    vMain: "vEx = aEx; vG = uv; vN = normal; vAo = aLoc.x;",
    fPars: `${wx.glsl}${HELP}
uniform vec3 uAccent; uniform vec4 uSt; uniform vec4 uStQ; flat varying vec4 vEx; varying vec2 vG; varying vec3 vN; varying float vAo; float stFrame = 0.0;`,
    surface: `{
  vec3 N = normalize(vN), T = normalize(cross(vec3(0.0, 0.0, 1.0), N) + 1e-5);
  vec3 V = normalize(vGxW - cameraPosition);
  vec3 r = vec3(dot(V, T), V.z, max(dot(V, -N), 0.08));
  vec2 sz = vEx.xy; float seed = vEx.z; int kind = int(vEx.w + 0.5);
  float px = length(fwidth(vG)) + 1e-4;
  vec3 c;
  float fres = 0.06 + 0.9 * pow(1.0 - r.z, 5.0);
  vec2 pane = kind == 0 ? vec2(sz.x / max(1.0, floor(sz.x / 1.8 + 0.5)), sz.y) : kind == 2 ? vec2(3.0, sz.y) : vec2(2.5, 4.0);
  stFrame = max(stRep(vG.x, pane.x, kind == 3 ? 0.09 : 0.04, px), kind == 1 || kind == 3 ? stRep(vG.y, pane.y, kind == 3 ? 0.12 : 0.06, px) : stLine(vG.y - sz.y * 0.78, 0.04, px));
  float ph = stH(floor(vG / pane) + seed);
  if (kind == 3) {
    // Looking out through the end wall: sky over a far skyline.
    vec3 dir = V;
    float az = atan(dir.y, dir.x) * 40.0;
    float id = floor(az), hgt = 0.02 + 0.16 * stH(vec2(id, 1.0)) * step(0.3, stH(vec2(floor(az / 5.0), 7.0)));
    vec3 sky = mix(uHazeCol, uSkyAvg * 1.3, smoothstep(0.0, 0.5, dir.z));
    ${wx.lit ? "sky = uHazeCol * 1.5 + vec3(0.03, 0.025, 0.02) * exp(-max(dir.z, 0.0) * 8.0);" : ""}
    vec3 city = mix(sky, uSkyAvg * 0.35, 0.6);
    ${wx.lit ? "city = vec3(0.01) + vec3(1.0, 0.75, 0.45) * 0.25 * step(0.8, stH(floor(vec2(az * 6.0, dir.z * 200.0))));" : ""}
    c = mix(city, sky, smoothstep(hgt - 0.004, hgt + 0.004, dir.z)) * (0.75 + 0.15 * ph) * vec3(0.85, 0.95, 1.0);
    fres *= 0.5;
  } else {
    // Rooms behind the glass, found by following the view ray into a box.
    vec2 room = kind == 0 ? sz : vec2(kind == 2 ? 12.0 : 7.5, kind == 2 ? sz.y : 4.0);
    vec2 cell = floor(vG / room);
    vec3 o = vec3(vG - cell * room, 0.0);
    float D = kind == 2 ? 10.0 : 7.0;
    seed += cell.x * 1.37 + cell.y * 7.1;
    vec3 inv = 1.0 / vec3(abs(r.x) < 1e-3 ? 1e-3 : r.x, abs(r.y) < 1e-3 ? 1e-3 : r.y, r.z);
    vec3 tt = (vec3(r.x > 0.0 ? room.x : 0.0, r.y > 0.0 ? room.y : 0.0, D) - o) * inv;
    float t = max(min(min(tt.x, tt.y), tt.z), 0.0);
    vec3 h = o + r * t;
    float on = stH(vec2(seed, 1.0));
    vec3 lightC = mix(vec3(1.0, 0.68, 0.4), vec3(1.0, 0.86, 0.7), stH(vec2(seed, 2.0))) * (on < 0.12 ? 0.3 : 0.65 + 0.8 * on);
    vec3 wallC = mix(vec3(0.32, 0.25, 0.19), vec3(0.28, 0.29, 0.3), stH(vec2(seed, 3.0)));
    if (kind == 2) { lightC = vec3(1.0, 0.86, 0.7) * 0.8; wallC = vec3(0.3); }
    if (t == tt.z) {
      c = wallC * (0.6 + 0.4 * h.y / room.y);
      vec2 tv = (h.xy - vec2(room.x * (0.3 + 0.4 * fract(seed * 0.37)), 2.1)) / vec2(1.1, 0.62);
      if (kind == 2) {
        float bay = fract(h.x / 6.0);
        if (h.y > 2.6 && h.y < 3.3 && bay > 0.15 && bay < 0.85) c = mix(uAccent, vec3(0.9), step(0.5, fract(h.x * 1.3)) * 0.3) * 1.6;
        else if (h.y < 1.1 && bay > 0.15 && bay < 0.85) c = vec3(0.15, 0.12, 0.1);
        else if (bay > 0.2 && bay < 0.8 && h.y < 2.4) c *= 1.6;
      } else if (on > 0.5 && max(abs(tv.x), abs(tv.y)) < 1.0) c = mix(vec3(0.2, 0.4, 0.25), vec3(0.5, 0.6, 0.8), step(0.3, tv.y)) / max(lightC, 0.3);
      else if (abs(h.x - room.x * 0.85) < 0.55 && h.y < 2.3) c *= 0.35;
      else if (h.y < 1.0) c = vec3(0.12, 0.08, 0.06);
    } else if (t == tt.x) c = wallC * 0.7 * (0.6 + 0.5 * h.y / room.y);
    else if (r.y > 0.0) { vec2 q = fract(h.xz / vec2(2.2, 2.4)) - 0.5; c = vec3(0.4) + 2.2 * (1.0 - smoothstep(0.05, 0.25, length(q))); }
    else c = vec3(0.08, 0.07, 0.07);
    c *= mix(1.0, 0.65, clamp(t / 10.0, 0.0, 1.0)) * lightC;
    if (px < 0.6 && uStQ.x > 0.5) for (int i = 0; i < 3; i++) {
      float k = float(i), tp = (0.8 + k * 1.4) / r.z;
      vec2 q = o.xy + r.xy * tp;
      float id = floor(q.x / 0.9), pp = stH(vec2(id, seed + k * 7.0));
      if (tp > t || pp > (kind == 2 ? 0.6 : 0.38)) continue;
      vec2 l = vec2(fract(q.x / 0.9) * 0.9 - 0.45 + (pp - 0.2) * 0.4, q.y - 1.65 - pp * 0.4);
      float body = length(max(abs(l - vec2(0.0, -0.95)) - vec2(0.14, 0.66), 0.0)) - 0.1;
      float head = length(l - vec2(0.0, 0.04)) - 0.12;
      float a = 1.0 - smoothstep(-0.03, 0.03 + px * 0.5, min(body, head));
      if (a > 0.0) { c = mix(c, mix(vec3(0.03, 0.025, 0.025), uAccent * 0.25, step(0.25, pp)) * (0.6 + k * 0.5) + lightC * 0.03, a); if (a > 0.9) break; }
    }
    c *= 0.8 * uWxGlow.w;
    if (kind == 1) { c *= 0.7; fres = max(fres, 0.2 + 0.2 * ph); }
  }
  totalEmissiveRadiance += c * (1.0 - fres) * (1.0 - stFrame);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.08), stFrame);
  roughnessFactor = mix(0.06 + 0.08 * ph, 0.5, stFrame);
  gxAo = vAo;
}`,
    light: `reflectedLight.indirectSpecular *= mix(1.8, 1.0, stFrame);${wx.lit ? " reflectedLight.directSpecular = vec3(0.0);" : ""}`,
  });
}

// Railings, nets and lattices as cards whose bars are filtered, so they
// thin out with distance and don't shimmer.
// aEx: x style, y height, z tone, w occlusion.
export function railMaterial(light, { U }) {
  const wx = weatherInputs(light);
  const glsl = light.glsl || LIGHT_GLSL;
  const rig = wx.rigged && wx.lit && light.glslMore;
  const m = new THREE.ShaderMaterial({
    uniforms: { ...light.U, ...U, ...wx.uniforms },
    side: THREE.DoubleSide, alphaToCoverage: true,
    vertexShader: `${glsl}${rig ? light.glslMore : wx.glsl} attribute vec4 aEx; varying vec2 vR; varying vec3 vW; varying vec4 vI; varying vec3 vLight;
      void main(){ vR = uv; vW = position; vI = aEx;
        ${rig ? "vLight = gxSpill(position, vec3(0.0, 0.0, 1.0)) * 0.6;" : wx.lit ? "vLight = wxStandsAt(position) * 0.3183 * 0.6;" : "vLight = uSunCol * 0.3183 * 0.6 * gxBaked(position, vec3(0.0));"}
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `${glsl}${HELP} uniform vec3 uSkyAvg; uniform vec3 uAccent; varying vec2 vR; varying vec3 vW; varying vec4 vI; varying vec3 vLight;
      void main(){
        vec2 f = fwidth(vR); float h = vI.y, s = vI.x, a, infill = 0.0;
        vec3 alb = mix(vec3(0.12, 0.125, 0.135), vec3(0.5), clamp(vI.z, 0.0, 1.0));
        if (vI.z > 1.5) alb = uAccent * 0.6;
        vec3 L = uSkyAvg * 0.9 * (0.5 + 0.5 * vI.w) + vLight;
        vec3 c = alb * L;
        if (s < 2.5) {
          a = max(stLine(vR.y - h + 0.04, 0.04, f.y), stRep(vR.x, 2.4, 0.035, f.x));
          a = max(a, stLine(vR.y - 0.12, 0.025, f.y));
          infill = s < 0.5 ? stRep(vR.x, 0.16, 0.016, f.x) : s < 1.5 ? stRep(vR.y, 0.22, 0.014, f.y) : 0.14;
          if (s > 1.5) c = mix(uSkyAvg * vec3(0.7, 0.9, 1.0) * 0.7, c, a);
        } else if (s < 3.5) {
          // Lattice girder: chords, posts and diagonals.
          float p = h, x = fract(vR.x / p) * p, y = vR.y;
          a = max(stLine(y - 0.15, 0.15, f.y), stLine(y - h + 0.15, 0.15, f.y));
          a = max(a, stRep(vR.x, p, 0.08, f.x));
          float dg = mod(floor(vR.x / p), 2.0) < 0.5 ? x - y : p - x - y;
          a = max(a, mix(stLine(dg * 0.707, 0.08, f.x), 0.1, smoothstep(0.3, 1.0, f.x / p)));
        } else if (s < 4.5) {
          // Open mesh screen.
          a = max(stRep(vR.x, 0.5, 0.06, f.x), stRep(vR.y, 0.5, 0.06, f.y));
          a = max(a, stRep(vR.x, 6.0, 0.15, f.x));
        } else {
          // Louvred screen.
          a = max(stRep(vR.y, 0.8, 0.22, f.y), stRep(vR.x, 5.0, 0.12, f.x));
        }
        a = 1.0 - (1.0 - a) * (1.0 - infill);
        if (a < 0.02) discard;
        gl_FragColor = vec4(gxAir(c, vW), a);
      }`,
  });
  m.userData.gxTag = "stadium-rails";
  m.userData.weather = "own";
  return m;
}

// Flags in a light breeze, for looks where weather doesn't fly its own.
export function flagMesh(light, flags, U) {
  const pos = [], col = [], ex = [], idx = [], N = 6;
  flags.forEach((F, i) => {
    const i0 = pos.length / 3;
    for (let k = 0; k <= N; k++) for (let j = 0; j < 2; j++) {
      pos.push(...F.at); col.push(...F.color); ex.push(k / N, j * F.tall, F.len, i * 1.7);
    }
    for (let k = 0; k < N; k++) { const a = i0 + k * 2; idx.push(a, a + 2, a + 3, a, a + 3, a + 1); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aCol", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("aEx", new THREE.Float32BufferAttribute(ex, 4));
  g.setIndex(idx);
  const glsl = light.glsl || LIGHT_GLSL;
  const m = new THREE.ShaderMaterial({
    uniforms: { ...light.U, ...U }, side: THREE.DoubleSide,
    vertexShader: `${glsl} attribute vec3 aCol; attribute vec4 aEx; uniform vec4 uSt; uniform vec3 uSkyAvg; varying vec3 vC; varying vec3 vW;
      void main(){
        float a = aEx.x, d = a * aEx.z, ph = uSt.x * 3.0 + aEx.w - a * 5.0;
        vec2 dir = vec2(0.8, 0.6), side = vec2(-0.6, 0.8);
        vW = position + vec3(dir * d * 0.85 + side * sin(ph + aEx.y) * 0.16 * d, -aEx.y * (1.0 - 0.15 * a) - d * 0.3 + sin(ph * 0.7) * 0.05 * d);
        vC = aCol * (uSkyAvg * 1.1 + uSunCol * 0.3183 * 0.5 * gxBaked(vW, vec3(0.0))) * (0.8 + 0.3 * cos(ph + aEx.y));
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
      }`,
    fragmentShader: `${glsl} varying vec3 vC; varying vec3 vW; void main(){ gl_FragColor = vec4(gxAir(vC, vW), 1.0); }`,
  });
  m.userData.gxTag = "stadium-flags";
  m.userData.weather = "own";
  const mesh = new THREE.Mesh(g, m);
  mesh.name = "stadium flags"; mesh.frustumCulled = false; mesh.renderOrder = 3;
  return mesh;
}
