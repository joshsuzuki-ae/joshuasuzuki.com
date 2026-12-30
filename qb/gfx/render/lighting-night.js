// What shade() adds under overcast skies and floodlights.
import { glf, glv } from "./lighting-rig.js";
import { openGround } from "./lighting-shadows.js";

const k = (v) => (Number.isFinite(v) ? Math.max(0, v) : 1);
const times = (v) => (k(v) === 1 ? "" : ` * ${glf(k(v))}`);

// Extra declarations for a rig with banks.
export function bankPars(rig) {
  if (!rig.apply || !rig.banks.length) return "";
  return /* glsl */ `
void gxBanks(vec3 w, vec3 N, vec3 V, vec3 alb, vec3 f0, float rough, float k, float rim, inout vec3 dif, inout vec3 spe) {
  float nv = saturate(dot(N, V)), edge = 1.0 - nv, a = max(rough * rough, 0.03);
  vec3 F = f0 * 0.8 + 0.5 * (edge * edge * edge * edge * edge);
  for (int i = 0; i < GX_BANKS; i++) {
    vec3 D = gxBankDir(i, w), c = gxBankCol(i, w) * (0.3183 * k);
    float nl = dot(N, D), nh = saturate(dot(N, normalize(D + V)));
    dif += alb * c * saturate((nl + 0.15) / 1.15);
    float t = 1.0 / (nh * nh * (a * a - 1.0) + 1.0);
    spe += c * F * (min(a * a * t * t, 60.0) * saturate(nl * 4.0));
    spe += c * (0.12 + 0.88 * alb) * (pow(edge, 3.5) * saturate(nl * 1.4) * saturate(0.3 - dot(D, V)) * rim);
  }
}
`;
}

// Cloud spreads the key light. Returns GLSL snippets.
export function overcastGlsl(rig, o, role, body, keyK) {
  const out = [];
  if (rig.overcast > 0 && role !== "screen") {
    const ov = rig.overcast, w = 0.5 * ov;
    out.push(`{ // Cloud spreads the key light and shapes everything from above.
      float gnl = dot(gwn, uSunDir);
      reflectedLight.directDiffuse += material.diffuseContribution * uSunCol * RECIPROCAL_PI * gxSun * gxLiveV${keyK} * max(0.0, saturate((gnl + ${glf(w)}) / ${glf(1 + w)}) - saturate(gnl)) * gxOcc${times(o.wrap)};
      float gup = saturate(gwn.z * 0.5 + 0.5);
      reflectedLight.indirectDiffuse *= mix(1.0, mix(${body ? "0.8" : "0.86"}, 1.12, gup)${role === "stands" || role === "field" ? "" : " * mix(0.85, 1.0, smoothstep(0.0, 1.0, vGxW.z))"}, ${glf(ov)}); }`);
  }
  return out;
}

// Lift on bodies, the extra banks and their spill into the stands.
export function floodGlsl(rig, o, role, tag, body) {
  const out = [];
  if (body && rig.lift) out.push(`reflectedLight.indirectDiffuse += (material.diffuseContribution * 0.5 + 0.006) * ${glv(rig.lift)};`);

  const fl = o.ownFloods || (tag === "eyes" && !o.asked && o.flood === undefined) ? 0 : k(o.flood);
  if (fl > 0 && rig.banks.length && rig.floods[role] > 0) {
    const rim = body ? 1.4 * rig.floods.rim * k(o.rim) : 0;
    out.push(`{ vec3 gd = vec3(0.0), gs = vec3(0.0);
      gxBanks(vGxW, gwn, normalize(cameraPosition - vGxW), material.diffuseContribution, material.specularColorBlended, material.roughness, gxOcc * ${glf(fl * rig.floods[role])}, ${glf(rim)}, gd, gs);
      reflectedLight.directDiffuse += gd; reflectedLight.directSpecular += gs${times(o.gloss)}; }`);
  }
  if (fl > 0 && role === "stands" && rig.floods.spill.some((c) => c > 0)) {
    // The older shell takes its occlusion out afterwards, in o.light.
    const seen = o.occ ? "gxOcc" : tag === "shell" && o.weather !== "own" ? "1.0" : "(0.25 + 0.75 * gxAo)";
    out.push(`reflectedLight.indirectDiffuse += diffuseColor.rgb * gxSpill(vGxW, gwn) * ${seen}${times(o.flood)};`);
  }
  return out;
}

// More for a build whose look brings a rig (see `extend` in lighting.js).
export function nightExt({ rig }) {
  if (rig.stadiumShadow) return null;
  return {
    // Edits stay out of the program cache key, so this marks them.
    pars: "// open ground",
    // Turf reads the ground map per blade vertex. `key` and `lit` never
    // reach it, so the read comes out in the last edit.
    edit(sh) { sh.vertexShader = openGround(sh.vertexShader); },
  };
}
