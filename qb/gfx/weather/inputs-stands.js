// Floodlight spilling over the stands.
// Part of inputs.js, which every surface imports: import nothing here but
// ../render/shared.js. Keep each function's name, signature and meaning.
// The GLSL runs in vertex and fragment stages alike.

// Only when W.lit.
export const standsGlsl = (W) => /* glsl */ `// Floodlight spilling over the stands at p, as irradiance. Multiply by 0.3183 * albedo.
vec3 wxStandsAt(vec3 p){
  vec2 q = p.xy - uWxBowl.xy;
  float swell = 0.86 + 0.14 * sin(atan(q.y * 0.6, q.x + 1e-4) * 9.0 + 1.0);
  float out_ = length(max(abs(q) - uWxBowl.zw, 0.0));
  float inside = 1.0 - smoothstep(uWxBowlK.x * 0.88, uWxBowlK.x * 1.14, out_);
  return uWxStands.rgb * (swell * mix(1.2, 0.42, smoothstep(8.0, uWxBowlK.y * 0.95, p.z)) * mix(0.15, 1.0, inside));
}
// The same on a face turned to N: faces looking into the bowl take more.
vec3 wxStandsOn(vec3 p, vec3 N){
  vec3 toF = normalize(vec3((uWxBowl.xy - p.xy) * vec2(1.0, 0.5), 30.0));
  return wxStandsAt(p) * clamp(dot(N, toF) * 0.6 + 0.45, 0.0, 1.0);
}
`;

// More uniforms of this part, as { name: { value } }.
export const more = (W) => ({});
