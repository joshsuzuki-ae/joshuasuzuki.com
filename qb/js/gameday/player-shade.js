import * as THREE from "./vendor/three.module.min.js";

// How the modeled players' surfaces take the light. The scene makes their
// materials (and keeps its own vision fog in them); this adds to those
// programs, so no draw call or material is added.
//
// Body: each part of the uniform has its own finish (matte jersey, satin
// pants, skin, cleats), cloth takes light softly round its form, folds and
// pads are shaded into the cloth, and less light reaches under the pads,
// the hem and the helmet. Helmet: a clear coat, a dark lining, an ear hole
// and a rubber edge. Every extra light term is a share of the scene's own
// lights, so it follows whatever light the scene is given.

// aSurf: where a corner is on the unshaped body (x forward, y left, z up)
// and which part of the uniform it wears (the model's zones).
// aTrim: the uniform's trim color.

const COMMON = /* glsl */ `
vec3 plKey() {
  vec3 k = vec3(0.0);
  #if NUM_DIR_LIGHTS > 0
    for (int i = 0; i < NUM_DIR_LIGHTS; i++) k = max(k, directionalLights[i].color);
  #endif
  return k;
}
vec3 plSky() {
  vec3 k = ambientLightColor;
  #if NUM_HEMI_LIGHTS > 0
    k += hemisphereLights[0].skyColor;
  #endif
  return k;
}
float plLum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 plWorld(vec3 v) { return inverseTransformDirection(v, viewMatrix); }
`;

const BODY_PARS = /* glsl */ `
varying vec3 vSurf;
flat varying float vZone;
varying vec3 vTrim;
float plWrap = 0.0;
float plSpec = 1.0;
float plBand(float x, float c, float w, float s) { return 1.0 - smoothstep(w, w + s, abs(x - c)); }
// A strip of trim w either side of where d is 0, drawn to a point as
// w goes to 0.
float plStrip(float d, float w, float least) {
  float aa = max(fwidth(d), least);
  return (1.0 - smoothstep(w - aa, w + aa, abs(d))) * smoothstep(0.0, aa * 2.0, w);
}
float plBox(vec2 p, vec2 b, float r) { vec2 d = abs(p) - b + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }
// Soft cloth folds: warped ridges running across the body.
float plFold(vec3 p, float f) {
  float w = sin(p.y * 19.0 + p.x * 15.0 + p.z * 7.0) * 2.2 + sin(p.y * 37.0 - p.x * 31.0 - p.z * 23.0 + 1.3) * 1.1;
  float a = sin(p.z * f + w + abs(p.y) * 26.0);
  float b = sin(p.z * f * 0.57 - p.y * 38.0 + p.x * 21.0 + w * 0.8);
  float gate = 0.55 + 0.45 * sin(p.y * 29.0 + p.z * 17.0 + p.x * 11.0);
  return (a * 0.55 + b * 0.45) * gate;
}
`;

const BODY_SURFACE = /* glsl */ `
float plZone = floor(vZone + 0.5);
vec3 plP = vSurf.xyz;
float plAy = abs(plP.y);
float plAo = 1.0;
float plH = 0.0;
float plSheen = 0.0;
float plDist = length(vViewPosition);
float plNear = 1.0 - smoothstep(7.0, 22.0, plDist);
float plMid = 1.0 - smoothstep(25.0, 70.0, plDist);
bool plBanded = false;
#ifdef PL_DRESS
  plBanded = vAlong >= vBand.x && vAlong <= vBand.y;
#endif
{
  vec3 alb = diffuseColor.rgb;
  float rough = roughnessFactor;
  if (plZone == 2.0) {
    // Jersey: matte knit.
    rough = 0.9; plWrap = 0.28; plSpec = 0.55; plSheen = 0.5;
    float front = smoothstep(-0.06, 0.0, plP.x);
    float edgeZ = mix(1.335, 1.375, front) - 0.25 * max(plAy - 0.08, 0.0);
    float trunk = 1.0 - smoothstep(0.2, 0.27, plAy);
    // The lower edge of the shoulder pads, and the shade under it.
    float under = edgeZ - plP.z;
    float padShade = smoothstep(-0.01, 0.015, under) * (1.0 - smoothstep(0.0, 0.13, under));
    plAo *= 1.0 - 0.36 * padShade * trunk;
    plAo *= 1.0 - 0.14 * smoothstep(-0.01, 0.015, under) * (1.0 - smoothstep(0.0, 0.24, under)) * trunk;
    // A panel of the trim up each flank. It narrows to a point under the
    // pads, short of where the chest flares out to the armpit and the
    // cloth stretches.
    float flank = plP.x + 0.012 + 0.08 * (plP.z - 1.2);
    float panelW = 0.019 * (1.0 - 0.25 * smoothstep(1.2, 1.29, plP.z)) * clamp((1.34 - plP.z) / 0.06, 0.0, 1.0);
    float panel = plStrip(flank, panelW, 0.0025) * smoothstep(0.1, 0.12, plAy) * (1.0 - smoothstep(0.2, 0.22, plAy));
    alb = mix(alb, vTrim, panel);
    plH += 0.014 * (1.0 - smoothstep(-0.015, 0.015, under)) * trunk;
    // The cap of the pad over the shoulder.
    float cap = plAy - 0.285;
    float capOn = smoothstep(1.47, 1.52, plP.z);
    plH += 0.006 * (1.0 - smoothstep(-0.01, 0.01, cap)) * capOn;
    plAo *= 1.0 - 0.3 * smoothstep(-0.005, 0.01, cap) * (1.0 - smoothstep(0.01, 0.05, cap)) * capOn;
    // Armpits and flanks.
    plAo *= 1.0 - 0.3 * plBand(plP.z, 1.40, 0.03, 0.12) * smoothstep(0.1, 0.2, plAy) * (1.0 - smoothstep(0.27, 0.34, plAy));
    // Tucked in at the waist.
    plAo *= 1.0 - 0.22 * (1.0 - smoothstep(1.105, 1.15, plP.z));
    // Folds: gathered at the waist, pulled across the ribs, slack on the sleeve.
    float gather = 1.0 - smoothstep(1.12, 1.36, plP.z);
    float ribs = plBand(plP.z, 1.3, 0.05, 0.08) * smoothstep(0.08, 0.16, plAy);
    float sleeve = smoothstep(0.22, 0.28, plAy) * (1.0 - smoothstep(1.55, 1.62, plP.z));
    float amt = max(gather, ribs * 0.8) * trunk + sleeve * 0.7;
    if (plMid > 0.0 && amt > 0.01) {
      float f = plFold(plP, 70.0);
      plH += 0.004 * f * amt * plNear;
      plAo *= 1.0 - 0.16 * amt * smoothstep(0.2, -0.9, f) * plMid;
    }
    // Fine mesh of the knit.
    float knit = sin(plP.y * 900.0 + plP.x * 900.0) * sin(plP.z * 900.0);
    alb *= 1.0 + 0.05 * knit * (1.0 - smoothstep(1.5, 4.0, plDist));
    // Shade round the neck, under the helmet.
    plAo *= 1.0 - 0.4 * smoothstep(1.56, 1.62, plP.z) * (1.0 - smoothstep(0.09, 0.17, length(vec2(plP.x + 0.04, plP.y))));
  } else if (plZone == 0.0) {
    // Pants: stretch satin over pads.
    rough = 0.46; plWrap = 0.45; plSpec = 1.25; plSheen = 1.0;
    vec2 leg = vec2(plP.x + 0.045, plAy - 0.118);
    float ang = atan(leg.y, leg.x);
    float arc = ang * 0.09;
    float thigh = plBox(vec2(arc - 0.012, plP.z - 0.79), vec2(0.05, 0.08), 0.04);
    float knee = plBox(vec2(arc, plP.z - 0.585), vec2(0.042, 0.048), 0.04);
    float padD = min(thigh, knee);
    plH += 0.009 * (1.0 - smoothstep(-0.03, 0.012, padD));
    plAo *= 1.0 - 0.14 * plBand(padD, 0.012, 0.0, 0.02) * plMid;
    // Under the hem, inside the thighs, at the cuff.
    plAo *= 1.0 - 0.3 * smoothstep(1.02, 1.073, plP.z);
    plAo *= 1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.08, plAy)) * (1.0 - smoothstep(0.86, 0.95, plP.z));
    plAo *= 1.0 - 0.18 * (1.0 - smoothstep(0.5, 0.53, plP.z));
    // Creases behind the knee and at the hip.
    float crease = max(plBand(plP.z, 0.6, 0.03, 0.06) * smoothstep(1.6, 2.4, abs(ang)), plBand(plP.z, 0.93, 0.02, 0.05) * (1.0 - smoothstep(0.06, 0.14, plAy)) * step(0.0, leg.x));
    if (plMid > 0.0 && crease > 0.01) {
      float f = plFold(plP, 90.0);
      plH += 0.003 * f * crease * plNear;
      plAo *= 1.0 - 0.14 * crease * smoothstep(0.2, -0.9, f) * plMid;
    }
    // A stripe down the outside seam, tapering out below the hip crease
    // so that it stays on the thigh when he crouches.
    float seam = (ang - 1.62) * 0.09;
    float stripe = plStrip(seam, 0.018 * clamp((0.95 - plP.z) / 0.11, 0.0, 1.0), 0.002) * smoothstep(0.12, 0.16, plAy);
    alb = mix(alb, vTrim, stripe);
  } else if (plZone == 1.0) {
    rough = 0.92; plWrap = 0.3; plSpec = 0.4; plSheen = 0.4;
    plAo *= 1.0 - 0.35 * smoothstep(0.45, 0.505, plP.z);
    plAo *= 1.0 - 0.2 * (1.0 - smoothstep(0.1, 0.2, plP.z));
    float rib = sin(atan(plAy - 0.13, plP.x + 0.09) * 28.0);
    alb *= 1.0 + 0.06 * rib * (1.0 - smoothstep(3.0, 9.0, plDist));
  } else if (plZone == 4.0) {
    rough = plBanded ? 0.8 : 0.42; plWrap = 0.15; plSpec = 1.1;
    float sole = 1.0 - smoothstep(0.012, 0.02, plP.z);
    alb = mix(alb, alb * 0.45 + 0.02, sole * (plBanded ? 0.0 : 1.0));
  } else if (plZone == 5.0) {
    rough = 0.55; plWrap = 0.3; plSpec = 0.9; plSheen = 0.3;
  } else if (plZone == 6.0) {
    rough = 0.2; plSpec = 1.4;
    vec2 e = vec2(plAy - 0.036, plP.z - 1.799);
    float iris = 1.0 - smoothstep(0.006, 0.008, length(e));
    alb = mix(vec3(0.42, 0.39, 0.36), alb, iris);
    plAo = 0.6;
  } else if (plZone == 8.0) {
    rough = 0.5; plWrap = 0.2;
    float buckle = 1.0 - smoothstep(0.0, 0.003, plBox(vec2(plP.y, plP.z - 1.089), vec2(0.022, 0.012), 0.003));
    alb = mix(alb, vec3(0.5), buckle * step(0.0, plP.x));
  } else if (plZone == 9.0) {
    rough = 0.85; plWrap = 0.28; plSpec = 0.5; plSheen = 0.4;
  } else {
    // Skin, or the cloth worn over it.
    rough = plBanded ? 0.7 : 0.5; plWrap = plBanded ? 0.3 : 0.4; plSpec = plBanded ? 0.6 : 1.0; plSheen = plBanded ? 0.4 : 0.0;
    if (plAy < 0.16) {
      // Inside the helmet: shade from the shell, deeper toward the brow.
      float inside = smoothstep(1.66, 1.74, plP.z);
      float open = smoothstep(0.0, 0.07, plP.x) * (1.0 - smoothstep(0.05, 0.085, plAy));
      plAo *= mix(1.0, mix(0.35, 0.95, open), inside);
      plAo *= 1.0 - 0.35 * smoothstep(1.8, 1.84, plP.z);
      plAo *= 1.0 - 0.22 * plBand(plP.z, 1.68, 0.01, 0.04);
      if (plP.x > 0.04 && plP.z > 1.7) {
        // Brows, sockets and mouth.
        float brow = plBand(plP.z, 1.821 - (plAy - 0.036) * 0.15, 0.003, 0.004) * plBand(plAy, 0.037, 0.016, 0.006);
        alb *= 1.0 - 0.6 * brow;
        plAo *= 1.0 - 0.25 * (1.0 - smoothstep(0.012, 0.03, length(vec2(plAy - 0.036, (plP.z - 1.8) * 1.4))));
        float mouth = plBand(plP.z, PL_MOUTH, 0.0015, 0.003) * plBand(plAy, 0.0, 0.02, 0.008) * step(0.08, plP.x);
        alb *= mix(vec3(1.0), vec3(0.5, 0.38, 0.36), mouth);
      }
    }
  }
  // Whites held just under white; the darkest cloth keeps some form.
  float l = plLum(alb);
  if (plZone != 3.0 || plBanded) alb = max(mix(vec3(l), alb, 1.12), 0.0);
  alb *= 1.0 - 0.12 * smoothstep(0.55, 1.0, l);
  alb += vec3(0.012) * (1.0 - smoothstep(0.0, 0.06, l));
  diffuseColor.rgb = alb;
  roughnessFactor = rough;
}
`;

const BODY_BUMP = /* glsl */ `
{
  vec3 dpx = dFdx(-vViewPosition);
  vec3 dpy = dFdy(-vViewPosition);
  float hx = dFdx(plH);
  float hy = dFdy(plH);
  vec3 r1 = cross(dpy, normal);
  vec3 r2 = cross(normal, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (hx * r1 + hy * r2);
  vec3 bent = abs(det) * normal - grad * plMid;
  if (dot(bent, bent) > 1e-20) normal = normalize(bent);
}
`;

// After the lights: occlusion, a little fill from the camera's side and a
// faint rim, both shares of the scene's own light.
const BODY_LIGHT = /* glsl */ `
{
  vec3 wn = plWorld(normal);
  float nv = saturate(dot(normal, geometryViewDir));
  vec3 key = plKey();
  vec3 sky = plSky() + key * 0.25;
  reflectedLight.indirectDiffuse *= plAo;
  reflectedLight.indirectSpecular *= plAo * plSpec;
  reflectedLight.directDiffuse *= mix(1.0, plAo, 0.75);
  reflectedLight.directSpecular *= plAo * plSpec;
  // Fill, from above the camera.
  float fill = saturate(dot(normal, normalize(vec3(-0.45, 0.6, 0.65))) * 0.6 + 0.4);
  reflectedLight.indirectDiffuse += material.diffuseContribution * sky * RECIPROCAL_PI * 0.5 * fill * fill * plAo;
  // Form from above: what faces down is darker.
  reflectedLight.indirectDiffuse *= mix(0.6, 1.12, wn.z * 0.5 + 0.5);
  float fres = pow(1.0 - nv, 3.0);
  vec3 tint = mix(vec3(1.0), diffuseColor.rgb * 2.0, 0.5);
  reflectedLight.indirectSpecular += sky * RECIPROCAL_PI * fres * (0.10 + 0.16 * plSheen) * tint * plAo * smoothstep(-0.6, 0.3, wn.z);
}
`;

const HELMET_SURFACE = /* glsl */ `
vec3 plP = vSurf.xyz;
float plTrimDark = 0.0;
{
  vec3 q = normalize(vec3(plP.x / 0.97, plP.y, plP.z / 1.1));
  #ifdef PL_STRIPE
    plTrimDark = step(0.5, vSurf.w);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.036, 0.04), plTrimDark);
  #else
    // Ear hole and the snaps beside it.
    vec2 e = vec2(q.z - 0.02, q.y + 0.24);
    float side = step(0.6, abs(q.x));
    float hole = (1.0 - smoothstep(0.06, 0.08, length(e * vec2(1.25, 0.85)))) * side;
    float snap = (1.0 - smoothstep(0.03, 0.045, min(length(e - vec2(0.36, 0.12)), length(e - vec2(0.22, -0.3))))) * side;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.02), hole);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.45), snap * 0.8);
    plTrimDark = hole;
  #endif
  if (!gl_FrontFacing) { diffuseColor.rgb = vec3(0.03, 0.03, 0.033); plTrimDark = 1.0; }
  roughnessFactor = mix(min(roughnessFactor, 0.26), 0.7, plTrimDark);
}
`;

const HELMET_LIGHT = /* glsl */ `
{
  float coat = 1.0 - plTrimDark;
  vec3 V = geometryViewDir;
  float nv = saturate(dot(normal, V));
  vec3 R = plWorld(reflect(-V, normal));
  vec3 key = plKey();
  vec3 sky = plSky() + key * 0.2;
  // A clear coat: the bright sky over a darker horizon, mirrored.
  float F = 0.03 + 0.4 * pow(1.0 - nv, 5.0);
  float horizon = smoothstep(0.0, 0.08, R.z);
  vec3 env = mix(sky * 0.04, sky * (0.2 + 0.45 * smoothstep(0.2, 0.9, R.z)), horizon);
  reflectedLight.indirectSpecular = reflectedLight.indirectSpecular * mix(0.2, 1.0, coat) + env * F * coat;
  #if NUM_DIR_LIGHTS > 0
    for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
      vec3 L = directionalLights[i].direction;
      float nh = saturate(dot(normal, normalize(L + V)));
      reflectedLight.directSpecular += directionalLights[i].color * (pow(nh, 300.0) * 1.2 + pow(nh, 40.0) * 0.025) * coat * step(0.0, dot(normal, L));
    }
  #endif
}
`;

const patched = new WeakSet();

// Adds `edit` to a lit material's program, after whatever it had.
function chain(material, tag, edit) {
  if (!material || !material.isMeshStandardMaterial || patched.has(material)) return material;
  patched.add(material);
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey.bind(material);
  const own = material.customProgramCacheKey === THREE.Material.prototype.customProgramCacheKey ? before.toString() : null;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    edit(shader);
  };
  material.customProgramCacheKey = () => `${own ?? key()}|pl-${tag}`;
  material.needsUpdate = true;
  return material;
}

const DIFFUSE = "reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );";

export function shadeBody(material, mouth = 1.712) {
  return chain(material, "body", (shader) => {
    const dress = shader.fragmentShader.includes("vBand");
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 aSurf;\nattribute vec3 aTrim;\nvarying vec3 vSurf;\nflat varying float vZone;\nvarying vec3 vTrim;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSurf = aSurf.xyz;\nvZone = aSurf.w;\nvTrim = aTrim;");
    const pars = THREE.ShaderChunk.lights_physical_pars_fragment.replace(
      DIFFUSE,
      `${DIFFUSE}
	float plNl = dot( geometryNormal, directLight.direction );
	float plSoft = max( saturate( ( plNl + plWrap ) / ( 1.0 + plWrap ) ) * ( 1.0 - 0.25 * plWrap ) - dotNL, 0.0 );
	reflectedLight.directDiffuse += plSoft * directLight.color * diffuseBRDF;`
    );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${dress ? "#define PL_DRESS" : ""}\n#define PL_MOUTH ${mouth.toFixed(3)}`)
      .replace("#include <lights_physical_pars_fragment>", `${COMMON}\n${BODY_PARS}\n${pars}`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\n${BODY_SURFACE}`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${BODY_BUMP}`)
      .replace("#include <aomap_fragment>", `#include <aomap_fragment>\n${BODY_LIGHT}`);
  });
}

// The numbers take the same soft light and fill as the cloth under them.
export function shadeNumbers(material) {
  return chain(material, "numbers", (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <lights_physical_pars_fragment>", `${COMMON}\n#include <lights_physical_pars_fragment>`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = 0.85;\ndiffuseColor.rgb *= 1.0 - 0.12 * smoothstep(0.55, 1.0, plLum(diffuseColor.rgb));")
      .replace(
        "#include <aomap_fragment>",
        `#include <aomap_fragment>
{
  float fill = saturate(dot(normal, normalize(vec3(-0.45, 0.6, 0.65))) * 0.6 + 0.4);
  reflectedLight.indirectDiffuse += material.diffuseContribution * (plSky() + plKey() * 0.25) * RECIPROCAL_PI * 0.5 * fill * fill;
  reflectedLight.indirectDiffuse *= mix(0.6, 1.12, plWorld(normal).z * 0.5 + 0.5);
  totalEmissiveRadiance *= 0.7;
}`
      );
  });
}

export function shadeHelmet(material, stripe = false) {
  return chain(material, stripe ? "stripe" : "helmet", (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nvarying vec4 vSurf;\n${stripe ? "attribute float aPad;" : ""}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\nvSurf = vec4(position, ${stripe ? "aPad" : "0.0"});`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <lights_physical_pars_fragment>", `${stripe ? "#define PL_STRIPE\n" : ""}${COMMON}\nvarying vec4 vSurf;\n#include <lights_physical_pars_fragment>`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\n${HELMET_SURFACE}`)
      .replace("#include <aomap_fragment>", `#include <aomap_fragment>\n${HELMET_LIGHT}`);
  });
}

// The aSurf corners of one of the model's bodies.
export function surfOf(m) {
  const out = new Float32Array(m.verts * 4);
  for (let i = 0; i < m.verts; i++) {
    out[i * 4] = m.pos[i * 3];
    out[i * 4 + 1] = m.pos[i * 3 + 1];
    out[i * 4 + 2] = m.pos[i * 3 + 2];
    out[i * 4 + 3] = m.zone[i];
  }
  return out;
}
