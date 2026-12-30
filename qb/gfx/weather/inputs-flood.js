// Floodlight over the field, the shadows it throws, and its light on players.
// Part of inputs.js, which every surface imports: import nothing here but
// ../render/shared.js. Keep each function's name, signature and meaning.
// The GLSL runs in vertex and fragment stages alike.

const num = (v) => { const r = +(+v).toFixed(5); return Number.isInteger(r) ? r.toFixed(1) : String(r); };

// Only when W.lit.
export const shadeGlsl = (W) => /* glsl */ `// Share of the floodlight reaching ground point p. Multiply the key light by it too.
float wxFalloff(vec2 p){
  vec2 q = (p - uWxBowl.xy) / vec2(34.0, 68.0);
  return 1.0 - uWxRig.z * smoothstep(0.55, 1.45, length(q));
}
// Players' shadows from each bank on the ground: 1 lit .. 0 blocked.
vec4 wxVisible(vec2 p){
  vec2 uv = (p - uWxShadeBox.xy) * uWxShadeBox.zw, e = min(uv, 1.0 - uv);
${W.deepen ? `  vec4 s = textureLod(tWxShade, uv, 0.0) * smoothstep(0.0, 0.03, min(e.x, e.y));
  vec4 o = s * step(0.001, uWxShadeMix);
  return 1.0 - max(s, vec4(max(max(o.x, o.y), max(o.z, o.w)) * ${num(W.deepen)}));` : "  return 1.0 - textureLod(tWxShade, uv, 0.0) * smoothstep(0.0, 0.03, min(e.x, e.y));"}
}
// The same for all extra banks together.
float wxAddVisible(vec2 p){ return dot(wxVisible(p), uWxShadeMix); }
`;

export const addShadeGlsl = (W) => /* glsl */ `// Diffuse and one glint from the extra banks, for a standing surface.
void wxAddShade(vec3 p, vec3 N, vec3 V, vec3 alb, float rough, float k, float rim, inout vec3 dif, inout vec3 spe){
  float nv = clamp(dot(N, V), 0.0, 1.0), a = max(rough * rough, 0.03), edge = 1.0 - nv;
  float F = 0.03 + 0.5 * edge * edge * edge * edge * edge;
  for (int i = 0; i < 4; i++) {
    vec3 D = uWxBankDir[i].xyz, c = wxBankAdd(i) * (0.3183 * k);
    float nl = dot(N, D), nh = clamp(dot(N, normalize(D + V)), 0.0, 1.0);
    dif += alb * c * clamp((nl + 0.15) / 1.15, 0.0, 1.0);
    float t = 1.0 / (nh * nh * (a * a - 1.0) + 1.0);
    spe += c * (min(a * a * t * t, 60.0) * F * clamp(nl * 4.0, 0.0, 1.0));
    spe += c * (0.12 + 0.88 * alb) * (pow(edge, 3.5) * clamp(nl * 1.4, 0.0, 1.0) * clamp(0.3 - dot(D, V), 0.0, 1.0) * rim);
  }
}
`;

// Never called under a rig.
export function stdLight(W, { player, occ, scale, gloss }) {
  if (W.lit) return `{
  float wxK = wxFalloff(vGxW.xy);
  vec3 wxD = vec3(0.0), wxS = vec3(0.0);
  wxAddShade(vGxW, gwn, normalize(cameraPosition - vGxW), material.diffuseContribution, material.roughness, (${occ}) * wxK * ${player ? "uWxRig.y" : "1.0"} * ${num(scale)}, ${player ? "uWxRig.w * 1.4" : "0.0"}, wxD, wxS);
  reflectedLight.directDiffuse = reflectedLight.directDiffuse * wxK + wxD;
  reflectedLight.directSpecular = reflectedLight.directSpecular * wxK + wxS * ${num(gloss)};
  ${player && W.lift ? "reflectedLight.indirectDiffuse += (material.diffuseContribution * 0.5 + 0.006) * uWxStands.w;" : ""}
}`;
  if (player && W.overcast > 0) return "reflectedLight.indirectDiffuse *= mix(0.82, 1.12, clamp(gwn.z * 0.5 + 0.5, 0.0, 1.0));";
  return "";
}

// More uniforms of this part, as { name: { value } }.
export const more = (W) => ({});
