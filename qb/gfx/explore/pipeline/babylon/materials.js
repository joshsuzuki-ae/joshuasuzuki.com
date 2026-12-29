// Babylon materials for three.js ones. Each is a PBRMaterial carrying a
// plugin that runs the material's own three.js GLSL inside a stand-in for
// three's shader environment and hands the results to Babylon's lighting.
import { PBRMaterial, MaterialPluginBase, Constants } from "./vendor/babylon.js";
import { THREE } from "../../../render/shared.js";
import { lift, split, layout, pack, program, rename } from "./glsl.js";

const holders = new WeakMap();

const plainCode = new WeakMap();
// Without uniform buffers PBR shaders have no `projection` uniform.
function withoutUbo(prog) {
  let c = plainCode.get(prog);
  if (!c) {
    const swap = (code) => Object.fromEntries(Object.entries(code).map(([k, v]) => [k, v.replace("#define t3_projectionMatrix projection", "#define t3_projectionMatrix gxProjection")]));
    plainCode.set(prog, (c = { vertex: swap(prog.vertex), fragment: swap(prog.fragment) }));
  }
  return c;
}

class LiftedPlugin extends MaterialPluginBase {
  constructor(mat, owner) {
    super(mat, "Lifted", 200, {}, false, false);
    this.owner = owner;
    // Babylon turns uniform buffers off for every Chrome on macOS.
    this.plain = !owner.ctx.scene.getEngine().supportsUniformBuffers;
    this.code = this.plain ? withoutUbo(owner.prog) : owner.prog;
    this.registerForExtraEvents = true;
    this.doNotSerialize = true;
    mat.pluginManager._addPlugin(this);
    this._enable(true);
  }
  getClassName() { return `Lifted${this.owner.prog.id}`; }
  getCustomCode(type) { return this.code[type] || this.owner.prog[type]; }
  getAttributes(a) { a.push(...this.owner.prog.attrs); }
  getSamplers(s) { s.push(...this.owner.tex.map((t) => t[0])); }
  getUniforms() {
    const n = this.owner.prog.L.slots;
    const ubo = [{ name: "gxU", size: 4, type: "vec4", arraySize: n }];
    if (!this.plain) return { ubo };
    // `ubo` entries register names but are not declared without uniform buffers.
    ubo.push({ name: "gxProjection", size: 16, type: "mat4" });
    const decl = `#ifndef UNIFORMBUFFERS\nuniform highp vec4 gxU[${n}];\nuniform highp mat4 gxProjection;\n#endif`;
    return { ubo, vertex: decl, fragment: decl };
  }
  hardBindForSubMesh(ubo, scene) {
    const o = this.owner;
    const stale = o.at !== o.ctx.pass;
    if (stale) { o.at = o.ctx.pass; o.fill(); }
    if (ubo.useUbo) { if (stale) ubo.updateFloatArray("gxU", o.data); return; }
    // Plain uniforms belong to the shader program, which other materials share.
    const effect = ubo.currentEffect;
    effect.setMatrix("gxProjection", scene.getProjectionMatrix());
    if (stale || holders.get(effect) !== o) { holders.set(effect, o); ubo.updateFloatArray("gxU", o.data); }
  }
  bindForSubMesh(ubo) { for (const [n, get] of this.owner.tex) ubo.setTexture(n, get()); }
}

const COMMON = /* glsl */ `
#define t3_viewMatrix gxView
#define t3_projectionMatrix projection
#define t3_cameraPosition (gxEye.xyz)
#define NUM_DIR_LIGHTS 1
#define NUM_HEMI_LIGHTS 0
#define ambientLightColor vec3(0.0)
vec3 inverseTransformDirection(vec3 d, mat4 m) { return normalize((vec4(d, 0.0) * m).xyz); }
`;
const BASE = "uniform vec4 gxEye; uniform mat4 gxView; uniform vec4 gxColor; uniform vec4 gxEmis; uniform vec4 gxSurf; uniform vec4 gxKey; uniform vec4 gxToSun;";
// Stand-ins for three's structs live in their own names so they never meet Babylon's.
const STRUCTS = /* glsl */ `
struct GxRefl { vec3 directDiffuse; vec3 directSpecular; vec3 indirectDiffuse; vec3 indirectSpecular; };
struct GxMat { vec3 diffuseColor; vec3 diffuseContribution; float roughness; float metalness; };
struct GxLight { vec3 color; vec3 direction; };
GxLight t3_directionalLights[1];
`;

// Per-pixel, per-frame noise (gxEye.w counts frames).
const NOISE = "float gxNoise() { vec2 p = floor(gl_FragCoord.xy) + 5.588238 * mod(gxEye.w, 64.0); return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }";
const used = (L, src) => new Set([...L.uniforms.keys(), ...L.samplers.keys()].filter((n) => src.includes(n)));
const join = (sec, keys) => keys.map((k) => sec[k] || "").filter(Boolean).join("\n");
function assemble(L, { vDefs = "", fDefs = "", vPars = "", vPre = "", vPost = "", vEnd = "", fPars = "", frag, extraAttrs = [] }) {
  L.strip(BASE);
  const vu = used(L, `gxEye gxView ${vPars}${vPre}${vPost}${vEnd}`);
  const fu = used(L, `gxEye gxView gxKey gxToSun ${fPars}${Object.values(frag).join("\n")}`);
  const V = L.globals(vu), F = L.globals(fu), vary = [...L.varyings.values()].join("\n");
  return {
    L, attrs: [...extraAttrs, ...[...L.attrs.keys()].filter((n) => !["position", "uv"].includes(n))],
    vertex: {
      CUSTOM_VERTEX_DEFINITIONS: `${vDefs}\n${COMMON}\n${V.decl}\n${[...L.attrs].map(([n, t]) => `attribute ${t} ${n};`).join("\n")}\n${vary}\n${vPars}\n`,
      CUSTOM_VERTEX_UPDATE_POSITION: `${V.load}\n${vPre}`,
      CUSTOM_VERTEX_UPDATE_WORLDPOS: vPost, CUSTOM_VERTEX_MAIN_END: vEnd,
    },
    fragment: {
      CUSTOM_FRAGMENT_DEFINITIONS: `${fDefs}\n${COMMON}\n${F.decl}\n${NOISE}\n${STRUCTS}\n${vary}\n${fPars}\n`,
      CUSTOM_FRAGMENT_MAIN_BEGIN: `${F.load}\nt3_directionalLights[0] = GxLight(gxKey.rgb, normalize(mat3(gxView) * gxToSun.xyz));`,
      ...frag,
    },
  };
}

// Full ShaderMaterials (sky and crowd cards), hosted by an unlit PBRMaterial.
function shaderProgram(m, fx) {
  return program(`S${m.vertexShader}|${m.fragmentShader}|${JSON.stringify(fx)}`, () => {
    const L = layout(), v = split(m.vertexShader), f = split(m.fragmentShader);
    const vb = rename(L.strip(v.body), true).replace(/gl_Position/g, "gxClip");
    const where = fx.sky
      ? "worldPos = vec4(gxEye.xyz + position, 1.0); vPositionW = worldPos.xyz;"
      : "worldPos = vec4(vW, 1.0); vPositionW = vW;";
    return assemble(L, {
      vPars: rename(L.strip(v.pars), true), fPars: `vec4 t3_gl_FragColor;\n${rename(L.strip(f.pars))}`,
      vPost: `vec4 gxClip;\n{ ${vb} }\n${where}
#ifdef PREPASS_DEPTH
vViewPos = (view * worldPos).xyz;
#endif
#if defined(PREPASS_VELOCITY) || defined(PREPASS_VELOCITY_LINEAR)
vCurrentPosition = gxClip; vPreviousPosition = previousViewProjection * worldPos;
#endif`,
      vEnd: fx.sky ? "gl_Position = vec4(gxClip.xy, gxClip.w * 0.99999, gxClip.w);" : "gl_Position = gxClip;",
      frag: {
        CUSTOM_FRAGMENT_UPDATE_ALPHA: `{ ${rename(L.strip(f.body))} }\nsurfaceAlbedo = t3_gl_FragColor.rgb;\n${fx.msaa || !m.alphaToCoverage ? "alpha = t3_gl_FragColor.a;" : `if (t3_gl_FragColor.a < ${fx.dither ? "clamp(gxNoise(), 0.05, 0.95)" : "0.5"}) discard; alpha = 1.0;`}`,
        ...(fx.sky ? {} : { CUSTOM_FRAGMENT_BEFORE_LIGHTS: "normalW = viewDirectionW;" }),
      },
    });
  });
}

const STAGES = {
  vPre: ["uv_vertex", "color_vertex", "morphinstance_vertex", "morphcolor_vertex", "batching_vertex", "beginnormal_vertex", "morphnormal_vertex", "skinbase_vertex", "skinnormal_vertex", "defaultnormal_vertex", "normal_vertex", "begin_vertex", "morphtarget_vertex"],
  vLate: ["skinning_vertex", "displacementmap_vertex", "project_vertex", "logdepthbuf_vertex", "clipping_planes_vertex", "worldpos_vertex", "shadowmap_vertex", "fog_vertex", "end"],
  col: ["clipping_planes_fragment", "logdepthbuf_fragment", "map_fragment", "color_fragment", "alphamap_fragment", "alphatest_fragment", "alphahash_fragment"],
  rough: ["roughnessmap_fragment", "metalnessmap_fragment"],
  norm: ["normal_fragment_begin", "normal_fragment_maps", "clearcoat_normal_fragment_begin", "clearcoat_normal_fragment_maps", "emissivemap_fragment"],
  pre: ["lights_physical_fragment", "lights_fragment_begin", "lights_fragment_maps", "lights_fragment_end"],
  post: ["aomap_fragment"],
  out: ["transmission_fragment", "opaque_fragment", "tonemapping_fragment", "colorspace_fragment", "fog_fragment", "premultiplied_alpha_fragment", "dithering_fragment", "end"],
};
const BODY = new Set(Object.values(STAGES).flat());
const LIFTED = "vec3 t3_totalEmissiveRadiance, t3_normal, t3_nonPerturbedNormal, t3_vViewPosition, t3_geometryNormal, t3_geometryViewDir, t3_outgoingLight; float t3_roughnessFactor, t3_metalnessFactor; GxMat t3_material; GxRefl t3_reflectedLight;";
const pars = (sec) => Object.keys(sec).filter((k) => !BODY.has(k));

function surfaceProgram(G, fx) {
  const s = { vPars: rename(join(G.v, pars(G.v)), true), fPars: rename(join(G.f, pars(G.f))) };
  for (const k in STAGES) s[k] = rename(join(k[0] === "v" ? G.v : G.f, STAGES[k]), k[0] === "v");
  return program(`M${JSON.stringify(s)}${G.sunScale}${G.direct}${JSON.stringify(fx)}`, () => {
    const L = layout();
    for (const k in s) s[k] = L.strip(s[k]);
    if (fx.baked) s.fPars = s.fPars.replace(/float gxBaked[\s\S]*?return s \* 0\.25;\s*\}/, fx.baked);
    const uv = fx.map || fx.emisMap, lit = fx.kind !== "basic";
    const test = !fx.test ? "" : fx.a2c
      ? "t3_diffuseColor.a = smoothstep(gxSurf.z, gxSurf.z + fwidth(t3_diffuseColor.a), t3_diffuseColor.a); if (t3_diffuseColor.a == 0.0) discard;"
      : "if (t3_diffuseColor.a < gxSurf.z) discard;";
    const frag = {
      CUSTOM_FRAGMENT_UPDATE_ALPHA: `
vec4 t3_diffuseColor = gxColor${fx.map ? " * texture(gxMap, gxUv)" : ""};
#if defined(VERTEXCOLOR) || defined(INSTANCESCOLOR) && defined(INSTANCES)
t3_diffuseColor *= vColor;
#endif
${lit ? `t3_totalEmissiveRadiance = gxEmis.rgb${fx.emisMap ? " * texture(gxEmisMap, gxUv).rgb" : ""};
t3_roughnessFactor = gxSurf.x; t3_metalnessFactor = gxSurf.y;` : ""}
${s.col}
${test}
alpha = ${fx.alpha ? "t3_diffuseColor.a" : "1.0"};
surfaceAlbedo = t3_diffuseColor.rgb;`,
    };
    if (lit) {
      frag.CUSTOM_FRAGMENT_BEFORE_LIGHTS = `
${s.rough}
mat3 gxV3 = mat3(gxView);
t3_normal = gxV3 * normalW, t3_nonPerturbedNormal = t3_normal;
t3_vViewPosition = -(gxView * vec4(vPositionW, 1.0)).xyz;
${s.norm}
vec3 gxDxy = max(abs(dFdx(t3_nonPerturbedNormal)), abs(dFdy(t3_nonPerturbedNormal)));
vec4 gxRefl = vec4(t3_metalnessFactor, min(max(t3_roughnessFactor, 0.0525) + ${fx.match ? "max(max(gxDxy.x, gxDxy.y), gxDxy.z)" : "0.0"}, 1.0), vReflectivityColor.ba);
t3_material = GxMat(t3_diffuseColor.rgb, t3_diffuseColor.rgb * (1.0 - t3_metalnessFactor), gxRefl.y, t3_metalnessFactor);
t3_geometryNormal = t3_normal, t3_geometryViewDir = normalize(t3_vViewPosition);
${s.pre}
GxLight gxDirect = t3_directionalLights[0];
${rename(G.sunScale).replace(/directLight/g, "gxDirect")}
normalW = t3_normal * gxV3;
surfaceAlbedo = t3_diffuseColor.rgb;`;
      frag["!reflectivityOut=reflectivityBlock\\(\\s*vReflectivityColor"] = "reflectivityOut=reflectivityBlock(gxRefl";
      if (G.sunScale) frag.CUSTOM_LIGHT0_COLOR = "diffuse0.rgb *= gxDirect.color / max(gxKey.rgb, vec3(1e-5));";
      frag.CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION = `
t3_reflectedLight = GxRefl(finalDiffuse, vec3(0.0), vec3(0.0), vec3(0.0));
#ifdef SPECULARTERM
t3_reflectedLight.directSpecular = finalSpecularScaled;
#endif
#ifdef REFLECTION
t3_reflectedLight.indirectDiffuse = finalIrradiance; t3_reflectedLight.indirectSpecular = finalRadianceScaled;
#endif
${G.direct ? `{ float dotNL = saturate(dot(t3_geometryNormal, gxDirect.direction)); vec3 diffuseBRDF = t3_material.diffuseContribution * RECIPROCAL_PI; gxDirect.color *= shadow;
${rename(G.direct).replace(/directLight/g, "gxDirect")} }` : ""}
${s.post}
finalDiffuse = t3_reflectedLight.directDiffuse; finalEmissive = t3_totalEmissiveRadiance;
#ifdef SPECULARTERM
finalSpecularScaled = t3_reflectedLight.directSpecular;
#else
finalDiffuse += t3_reflectedLight.directSpecular;
#endif
#ifdef REFLECTION
finalIrradiance = t3_reflectedLight.indirectDiffuse; finalRadianceScaled = t3_reflectedLight.indirectSpecular;
#else
finalDiffuse += t3_reflectedLight.indirectDiffuse + t3_reflectedLight.indirectSpecular;
#endif`;
    } else frag.CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION = "finalEmissive = vec3(0.0);";
    if (s.out) frag.CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR = `t3_outgoingLight = finalColor.rgb;\n${s.out}\nfinalColor.rgb = t3_outgoingLight;`;
    return assemble(L, {
      vDefs: "#ifdef INSTANCES\n#define USE_INSTANCING\n#define t3_instanceMatrix mat4(world0, world1, world2, world3)\n#endif\n#define t3_modelMatrix world",
      vPars: `${uv ? "attribute vec2 gxUvIn;\nvarying vec2 gxUv;\n" : ""}${s.vPars}`,
      vPre: `${uv ? "gxUv = gxUvIn;" : ""}\nvec3 t3_transformed = positionUpdated;\nvec3 t3_objectNormal = vec3(0.0, 0.0, 1.0);\n#ifdef NORMAL\nt3_objectNormal = normalUpdated;\n#endif\n${s.vPre}`,
      // Babylon folds skinning into finalWorld; three's snippets expect it in `transformed`.
      vPost: s.vLate ? `#if NUM_BONE_INFLUENCERS > 0\nt3_transformed = (influence * vec4(positionUpdated, 1.0)).xyz; t3_objectNormal = mat3(influence) * t3_objectNormal;\n#endif\n{ ${s.vLate} }` : "",
      fPars: `${fx.map ? "uniform sampler2D gxMap;\n" : ""}${fx.emisMap ? "uniform sampler2D gxEmisMap;\n" : ""}${uv ? "varying vec2 gxUv;\n" : ""}${LIFTED}\n${s.fPars}`,
      frag, extraAttrs: uv ? ["gxUvIn"] : [],
    });
  });
}

// ctx: { scene, textures, baked, shaded, isSky, pass, shared: { gxEye, gxView, gxKey, gxToSun }, match, msaa, extra }
export function createMaterials(ctx) {
  const held = new Map();
  function make(m, name) {
    const o = ctx.shaded.get(m) || {};
    const shader = !!m.isShaderMaterial, kind = m.isMeshBasicMaterial || shader ? "basic" : m.isMeshLambertMaterial ? "lambert" : "std";
    let prog, U;
    if (shader) { U = { ...m.uniforms }; prog = shaderProgram(m, { sky: !!ctx.isSky(m), msaa: ctx.msaa, dither: !!(ctx.extra && ctx.extra.dither) }); }
    else {
      const G = lift(m);
      U = G.uniforms;
      prog = surfaceProgram(G, { kind, map: !!m.map, emisMap: !!m.emissiveMap, test: m.alphaTest > 0, a2c: !!m.alphaToCoverage && ctx.msaa, alpha: m.transparent || (!!m.alphaToCoverage && ctx.msaa), match: ctx.match, baked: (ctx.extra && ctx.extra.baked) || "" });
      const c = m.color, e = m.emissive || c;
      U.gxColor = { value: new THREE.Vector4() }; U.gxEmis = { value: new THREE.Vector4() };
      U.gxSurf = { value: new THREE.Vector4(kind === "lambert" ? 1 : m.roughness ?? 1, m.metalness ?? 0, m.alphaTest, 0) };
      U.paint = () => {
        U.gxColor.value.set(c.r, c.g, c.b, m.opacity);
        const k = m.emissive ? m.emissiveIntensity : 0;
        U.gxEmis.value.set(e.r * k, e.g * k, e.b * k, 0);
      };
    }
    Object.assign(U, ctx.shared);
    const mat = new PBRMaterial(o.tag || name || m.type, ctx.scene, true);
    const paint = U.paint; delete U.paint;
    const owner = {
      ctx, prog, at: -1, data: new Float32Array(prog.L.slots * 4), tex: [],
      fill() { if (paint) paint(); pack(prog.L, U, owner.data); },
    };
    for (const n of prog.L.samplers.keys()) owner.tex.push([n, n === "uBaked" ? () => ctx.baked : ((t) => () => t)(ctx.textures.get(U[n].value))]);
    if (m.map) { const t = ctx.textures.get(m.map); owner.tex.push(["gxMap", () => t]); }
    if (m.emissiveMap) { const t = ctx.textures.get(m.emissiveMap); owner.tex.push(["gxEmisMap", () => t]); }
    new LiftedPlugin(mat, owner);

    mat.maxSimultaneousLights = 1;
    mat.metallic = 0; mat.roughness = 1;
    mat.backFaceCulling = m.side === THREE.FrontSide || (m.side === THREE.BackSide);
    mat.sideOrientation = m.side === THREE.BackSide ? Constants.MATERIAL_ClockWiseSideOrientation : Constants.MATERIAL_CounterClockWiseSideOrientation;
    mat.twoSidedLighting = m.side === THREE.DoubleSide;
    mat.disableDepthWrite = !m.depthWrite;
    if (m.polygonOffset) { mat.zOffset = m.polygonOffsetFactor; mat.zOffsetUnits = m.polygonOffsetUnits; }
    if (m.transparent) {
      mat.transparencyMode = 2; mat.alphaMode = m.blending === THREE.AdditiveBlending ? 1 : 2;
      mat.separateCullingPass = false;
      if (m.depthWrite) mat.forceDepthWrite = true;
    } else mat.transparencyMode = 0;
    if (kind === "basic") mat.unlit = true;
    else {
      mat.useRadianceOverAlpha = mat.useSpecularOverAlpha = false;
      mat.forceIrradianceInFragment = true;
      mat.brdf.useSpecularGlossinessInputEnergyConservation = true;
      mat.brdf.useLegacySpecularEnergyConservation = false;
      mat.brdf.baseDiffuseModel = Constants.MATERIAL_DIFFUSE_MODEL_LAMBERT;
      mat.brdf.mixIblRadianceWithIrradiance = false;
      mat.enableSpecularAntiAliasing = !ctx.match;
      if (kind === "lambert") { mat.specularIntensity = 0; mat.metallicF0Factor = 0; }
    }
    return mat;
  }
  return { get(m, name) { let b = held.get(m); if (!b) held.set(m, (b = make(m, name))); return b; } };
}
