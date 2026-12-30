// Wet and snow on surfaces, and what wet surfaces mirror.
// Part of inputs.js, which every surface imports: import nothing here but
// ../render/shared.js. Keep each function's name, signature and meaning.
// The GLSL runs in vertex and fragment stages alike.

const num = (v) => { const r = +(+v).toFixed(5); return Number.isInteger(r) ? r.toFixed(1) : String(r); };

export const surfaceGlsl = (W) => /* glsl */ `// Share of a point under snow. up: world normal z. open: 0 sheltered .. 1 open sky. grain: noise about 0.5.
float wxSnowOn(float up, float open, float grain){
  return smoothstep(0.45, 0.8, up + 0.6 * (grain - 0.5)) * open * uWxState.y;
}
// How wet a point is, with the same arguments.
float wxWetOn(float up, float open){
  return (0.4 + 0.6 * smoothstep(0.2, 0.8, up)) * open * uWxState.x;
}
`;

export const reflectGlsl = (W, glints) => /* glsl */ `// Radiance a wet face at p mirrors along R: stands low, sky high, and the
// banks drawn out into streaks. rough 0..1 widens them. No Fresnel applied.
vec3 wxReflect(vec3 p, vec3 R, float rough){
  vec3 env = mix(uWxMirrorLo.rgb, uWxMirrorHi.rgb, smoothstep(0.05, 0.4, R.z));
${glints ? `  float wide = mix(0.05, 0.3, rough);
  vec2 a = normalize(R.xy + 1e-5);
  for (int i = 0; i < 4; i++) {
    vec3 D = normalize(uWxBankAt[i].xyz - p);
    vec2 b = normalize(D.xy + 1e-5);
    float side = a.x * b.y - a.y * b.x, up = R.z - D.z;
    float f = step(0.0, dot(a, b)) * exp(-(side * side) / (wide * wide) - up * up / (0.04 + 0.5 * rough));
    env += uWxBankCol[i].rgb / max(max(uWxBankCol[i].r, max(uWxBankCol[i].g, uWxBankCol[i].b)), 1e-3) * (f * uWxBankCol[i].w);
  }
` : ""}  return env;
}
`;

export function stdSurface(W, { open, grain, wet, snow }) {
  if (!W.wet && !W.snow) return "";
  const up = "float wxUp = inverseTransformDirection(nonPerturbedNormal, viewMatrix).z;";
  return `{ ${up}
  ${W.wet ? `float wxW = wxWetOn(wxUp, ${open}) * ${num(wet)};
  diffuseColor.rgb *= 1.0 - 0.25 * wxW * (1.0 - metalnessFactor);
  roughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.3 + 0.3 * roughnessFactor), wxW * 0.8);` : ""}
  ${W.snow ? `float wxN = wxSnowOn(wxUp, ${open}, ${grain}) * ${num(snow)};
  diffuseColor.rgb = mix(diffuseColor.rgb, WX_SNOW_COLOR, wxN * 0.92);
  roughnessFactor = mix(roughnessFactor, 0.85, wxN);
  metalnessFactor *= 1.0 - wxN;` : ""}
}`;
}

// More uniforms of this part, as { name: { value } }.
export const more = (W) => ({});
