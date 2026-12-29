// The materials: recolorable palettes read in the vertex shader, layered
// PBR detail on props, skinned people, contact shading on the turf.
import { THREE } from "../render/shared.js";
import { LIGHT_GLSL, editLast } from "../render/lighting.js";
import { NB } from "./rig.js";
import { RUN, MESH_W, RIG } from "./skin.js";

// A small float table read by texelFetch(entry, texel).
export function createTable(width, texels = 1) {
  const w = 512, per = width * texels, cols = Math.floor(w / texels), h = Math.ceil(per / (cols * texels));
  const data = new Float32Array(w * h * 4);
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
  tex.needsUpdate = true;
  const glsl = (name) => `uniform highp sampler2D ${name};
vec4 ${name}At(int i, int k) { return texelFetch(${name}, ivec2((i % ${cols}) * ${texels} + k, i / ${cols}), 0); }`;
  return {
    tex, data, glsl,
    at: (i, k = 0) => ((i % cols) * texels + k + Math.floor(i / cols) * w) * 4,
    set(i, ...v) { for (let t = 0; t < texels; t++) for (let c = 0; c < 4; c++) data[((i % cols) * texels + t + Math.floor(i / cols) * w) * 4 + c] = v[t * 4 + c] || 0; tex.needsUpdate = true; },
  };
}

function standard(light, params, move, o) {
  const m = new THREE.MeshStandardMaterial(params);
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>\nvec3 moved = position;\n${move}`)
      .replace("#include <begin_vertex>", "vec3 transformed = moved;");
  };
  return light.shade(m, o);
}

// ---- props: aSurf = layer, occlusion, wear, flutter
// `fade` is the table of crossfades, given only for the pass that uses it.
export function propMaterial(light, maps, pal, time, fade = null) {
  const move = `
    if (aSurf.w > 0.0) {
      float t = aSurf.w, ph = uTime * 9.0 - t * 7.0 + moved.y * 0.7;
      moved.x += sin(ph * 0.7) * 0.03 * t;
      moved.y += (sin(ph) * 0.07 + sin(ph * 1.9) * 0.025) * t;
      moved.z += sin(ph * 0.6 + 1.0) * 0.05 * t;
    }`, o = {
    tag: "xs-props",
    uniforms: { tPal: { value: pal.tex }, tDecal: { value: maps.decals }, tSurf: { value: maps.surfaces }, uTime: time },
    vPars: `attribute vec2 aPal; attribute vec2 aUv; attribute vec4 aSurf; uniform float uTime;
      ${pal.glsl("tPal")}
      varying vec4 vCol; varying vec4 vSurf; varying vec2 vUv; flat varying float vLayer;`,
    vMain: `int pi = int(aPal.x + 0.5); vCol = tPalAt(pi, 0); vSurf = vec4(tPalAt(pi, 1).rg, aSurf.g, aSurf.b); vUv = aUv * 32.0 - 16.0; vLayer = floor(aSurf.r * 255.0 + 0.5);`,
    fPars: `uniform sampler2D tDecal; uniform highp sampler2DArray tSurf;
      varying vec4 vCol; varying vec4 vSurf; varying vec2 vUv; flat varying float vLayer;`,
    color: `vec3 sc = vCol.rgb; float sao = vSurf.z;
      vec2 sdx = dFdx(vUv), sdy = dFdy(vUv);
      vec3 det = textureGrad(tSurf, vec3(vUv, min(vLayer, 7.0)), sdx, sdy).rgb;
      vec3 dec = textureGrad(tDecal, vUv, sdx, sdy).rgb;
      float svar = 0.0;
      if (vLayer < 7.5) { svar = det.b - 0.5; sc *= 1.0 + svar * 1.3; }
      else if (vLayer < 8.5) sc = dec * 0.8;
      else sc *= min(dec.g * 1.75, 1.5);
      // Paint rubbed thin along the bevels.
      float worn = vSurf.w * smoothstep(-0.01, 0.08, svar) ;
      sc = mix(sc, vec3(0.32, 0.31, 0.3), clamp(worn * 0.5, 0.0, 0.5));
      // Dust near the turf.
      sc *= mix(0.82, 1.0, smoothstep(0.0, 0.35, vGxW.z));
      diffuseColor.rgb = sc * mix(1.0, sao, 0.35);`,
    surface: `gxAo = 0.12 + 0.88 * sao; roughnessFactor = clamp(vCol.a + svar * 1.2 - worn * 0.15, 0.08, 1.0);`,
    normal: `if (vLayer < 7.5) {
      vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
      vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
      vec3 T = r1 * sdx.x + r2 * sdy.x, B = r1 * sdx.y + r2 * sdy.y;
      float inv = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
      vec2 dn = det.rg * 2.0 - 1.0;
      normal = normalize(normal + (T * dn.x + B * dn.y) * inv * 0.8);
    }`,
    light: `reflectedLight.directDiffuse *= mix(1.0, sao, 0.3);
      totalEmissiveRadiance += sc * vSurf.y * 4.0;`,
  };
  const m = standard(light, { roughness: 0.6, metalness: 0 }, move, fade
    ? crossfade(o, fadeV("tFadeAt(int(floor(aPal.y / 4.0 + 0.01)), 0)", "mod(aPal.y, 4.0)"), { vPars: fade.glsl("tFade"), uniforms: { ...o.uniforms, tFade: { value: fade.tex } } })
    : o);
  editLast(m, "metal", (f) => f.replace("#include <metalnessmap_fragment>", "float metalnessFactor = vSurf.x;"));
  return m;
}

// ---- crossfade between levels: the two share the pixels of a dither.
const FADE_V = "varying vec2 vFade;";
const fadeV = (f, level) => `vFade = vec2(${f}.x, abs(${f}.y - ${level}) < 0.5 ? 1.0 : 0.0);`;
const FADE_F = `{ float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      if ((n < vFade.x) == (vFade.y > 0.5)) discard; }`;
function crossfade(o, vMain, more = {}) {
  return { ...o, ...more, tag: `${o.tag}-fade`, vPars: `${o.vPars} ${more.vPars || ""} ${FADE_V}`, vMain: `${o.vMain} ${vMain}`, fPars: `${o.fPars} ${FADE_V}`, color: `${FADE_F} ${o.color}` };
}

// ---- people. Each vertex number names a run (tRuns: person, first vertex,
// fading out, palette) and so one vertex of the shared meshes (tMesh).
// tRig holds each person's bones (skin.js).
const RIG_COLS = Math.floor(512 / RIG);
const SKIN_PARS = `uniform highp sampler2D tMesh, tRuns, tRig;
  ivec2 rigAt;
  vec4 rig(int k) { return texelFetch(tRig, ivec2(rigAt.x + k, rigAt.y), 0); }
  void bone(uint b, float w, inout vec4 r0, inout vec4 r1, inout vec4 r2) {
    int k = int(b) * 3;
    r0 += rig(k) * w; r1 += rig(k + 1) * w; r2 += rig(k + 2) * w;
  }`;
const SKIN_MOVE = `
    vec4 run = texelFetch(tRuns, ivec2((gl_VertexID / ${RUN}) % 512, gl_VertexID / ${RUN * 512}), 0);
    int fi = int(run.x + 0.5), mv = (int(run.y + 0.5) + gl_VertexID % ${RUN}) * 2;
    rigAt = ivec2((fi % ${RIG_COLS}) * ${RIG}, fi / ${RIG_COLS});
    ivec2 mt = ivec2(mv % ${MESH_W}, mv / ${MESH_W});
    vec4 m0 = texelFetch(tMesh, mt, 0);
    uvec4 m1 = uvec4(texelFetch(tMesh, mt + ivec2(1, 0), 0));
    uint mn = uint(m0.w);
    vec4 mp = vec4(m0.xyz, 1.0);
    vec3 nr = vec3(mn & 255u, (mn >> 8u) & 255u, mn >> 16u) / 127.5 - 1.0;
    vec4 r0 = vec4(0.0), r1 = vec4(0.0), r2 = vec4(0.0);
    bone(m1.z & 31u, float(m1.w & 255u) / 255.0, r0, r1, r2);
    if ((m1.w >> 8u) > 0u) bone((m1.z >> 5u) & 31u, float((m1.w >> 8u) & 255u) / 255.0, r0, r1, r2);
    if ((m1.w >> 16u) > 0u) bone((m1.z >> 10u) & 31u, float(m1.w >> 16u) / 255.0, r0, r1, r2);
    moved = vec3(dot(r0, mp), dot(r1, mp), dot(r2, mp));
    objectNormal = normalize(vec3(dot(r0.xyz, nr), dot(r1.xyz, nr), dot(r2.xyz, nr)));
    vec4 who = rig(${NB * 3});`;

export function peopleMaterial(light, maps, pal, rig, faded = false, skins = null) {
  const o = {
    tag: "xs-people",
    player: true,
    uniforms: { tPal: { value: pal.tex }, tRig: { value: rig.tex }, tCloth: { value: maps.cloth }, tTint: { value: maps.tint || maps.cloth }, tMesh: { value: skins && skins.mesh }, tRuns: { value: skins && skins.runs } },
    vPars: `${pal.glsl("tPal")} ${SKIN_PARS}
      varying vec4 vCol; varying vec4 vAlt; varying vec4 vUv;`,
    vMain: `int pal0 = int(run.w + 0.5);
      vCol = tPalAt(pal0 + int((m1.x >> 16u) & 31u), 0);
      float low = mix(1.0, 0.78 + 0.22 * clamp((moved.z - who.z) / 0.8, 0.0, 1.0), who.w);
      vAlt = vec4(tPalAt(pal0 + int(m1.y >> 16u), 0).rgb, float(m1.z >> 15u) / 180.0 * low);
      uint calm = m1.x >> 21u;
      vUv = vec4(vec2(m1.xy & 65535u) / 65535.0, calm == 1u ? 0.92 : 0.8, calm == 1u ? 0.42 : calm == 2u ? 0.4 : 0.85);`,
    fPars: "uniform sampler2D tCloth; uniform sampler2D tTint; varying vec4 vCol; varying vec4 vAlt; varying vec4 vUv;",
    // Part of the baked shading darkens the albedo so it holds in the sun.
    color: `vec3 pd = vec3(texture2D(tCloth, vUv.xy).rg, texture2D(tTint, vUv.xy).r);
      pd.g = 0.8 + (pd.g - mix(vUv.z, 0.8, pd.r)) * vUv.w;
      float pshade = vAlt.a * pd.g * 1.25;
      vec3 pc = mix(vCol.rgb, vAlt.rgb, pd.r) * mix(vec3(1.0), vec3(1.12, 0.82, 0.8), pd.b);
      diffuseColor.rgb = pc * (0.4 + 0.6 * pshade);`,
    surface: "gxAo = clamp(pshade, 0.0, 1.0); roughnessFactor = vCol.a;",
    // The players' fill ignores our occlusion; take it back out of folds.
    light: `float occ = smoothstep(0.35, 1.0, pshade);
      float nv = saturate(dot(normal, geometryViewDir)), sky = saturate(gwn.z * 0.5 + 0.5);
      reflectedLight.indirectDiffuse -= material.diffuseContribution * uSkyAvg * uFill * (0.4 + 0.6 * nv) * (0.5 + 0.8 * sky) * mix(1.5, 1.0, gxSun) * (1.0 - (0.3 + 0.7 * occ));`,
  };
  return standard(light, { roughness: 0.8, side: THREE.DoubleSide }, SKIN_MOVE, faded ? crossfade(o, "vFade = vec2(who.y, run.z);") : o);
}

// ---- sky hidden from the turf under things, multiplied over it.
export function contactMaterial(light, maps) {
  const U = light.U;
  const m = new THREE.ShaderMaterial({
    uniforms: { ...(light.look?.hook?.uniforms || {}), tShade: { value: maps.shadows }, uBaked: U.uBaked, uBakedM: U.uBakedM, uSunDir: U.uSunDir, uSunCol: U.uSunCol, uHazeCol: U.uHazeCol, uHaze: U.uHaze, uVis: U.uVis, uVisCone: U.uVisCone, uFill: U.uFill },
    vertexShader: `attribute float aK; varying vec2 vUv; varying vec3 vW; varying float vK;
      void main() { vUv = uv; vK = aK; vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }`,
    fragmentShader: `uniform sampler2D tShade; varying vec2 vUv; varying vec3 vW; varying float vK; ${light.glsl || LIGHT_GLSL}
      void main() {
        float o = clamp(texture2D(tShade, vUv).r * vK, 0.0, 1.0);
        // In sunlight occlusion takes a smaller share of the light.
        float lit = gxBaked(vW, vec3(0.0, 0.0, 1.0));
        float k = 1.0 - o * mix(0.72, 0.5, lit);
        gl_FragColor = vec4(vec3(k), 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.CustomBlending,
    blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, blendEquation: THREE.AddEquation,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  m.userData.gxTag = "xs-contact";
  return m;
}
