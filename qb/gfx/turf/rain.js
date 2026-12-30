// Rain on the turf. Fills in the pieces of W that ../weather/turf.js lists.
// C: { wx, light, wet, snow, relit, rig, floods, cloud, soft, wind, night }.
export function wetTurf(W, C) {
  const { wx, night } = C;
    W.site = /* glsl */ `
  {
    vec3 lo = tN(textureGrad(tMacro, ROT * p * (MT * 0.6) + 0.11, dx * (MT * 0.6), dy * (MT * 0.6)).rgb);
    g.churn = saturate(fld.r * 1.1 + fld.b * 0.5);
    // Water gathers in low and trodden places.
    g.site = saturate(0.55 + 0.18 * lo.r + 0.12 * b.g + 0.22 * g.churn + 0.12 * live) * wxWet;
  }`;
    W.scars = "show = saturate(show * 1.2 + 0.04 * g.churn * wxWet);";
    W.fetch = /* glsl */ `
  // Rain turns wear to mud.
  g.col = mix(g.col, vec3(0.052, 0.042, 0.027) * (1.0 + b.r * 0.18), saturate(g.wear * 1.4 + smoothstep(0.5, 1.0, fld.r + 0.1 * b.r) * 0.45) * 0.7 * wxWet);
  g.divot = saturate(g.divot * 1.3);`;
    W.over = "alb *= mix(vec3(1.0), mix(vec3(0.6, 0.74, 0.68), vec3(0.88), painted), wxWet);";
    const glints = (wx.banks || []).some((b) => b.glint > 0);
    W.pars = /* glsl */ `
${glints ? `// The lamps over each end zone, drawn out down the length of the field.
float tEndGlint(vec3 R, float wide){
  vec2 a = normalize(R.xy + 1e-5);
  float up = R.z - 0.42;
  return exp(-(a.x * a.x) / (wide * wide) - up * up * 4.0);
}` : ""}
vec3 tMirror(vec2 p, vec3 V, vec2 jit, float wet, float pool, float grain, float sheen, float ao){
  vec3 N = normalize(vec3(jit, 1.0));
  vec3 R = reflect(-V, N); R.z = max(R.z, 0.02);
  float F = 0.07 + 0.9 * pow(1.0 - saturate(dot(V, N)), 4.0);
  vec3 env = wxReflect(vec3(p, 0.0), R, mix(0.5, 0.25, pool));
  ${glints ? "env += wxBankCol(0) / max(max(wxBankCol(0).r, max(wxBankCol(0).g, wxBankCol(0).b)), 1e-3) * (0.4 * tEndGlint(R, mix(0.18, 0.1, pool)));" : ""}
  float k = wet * clamp(0.92 + 1.2 * (grain - 1.0) + 0.8 * sheen, 0.2, 1.6);
  k = mix(k, 1.3 * wet + 0.1, pool);
  return env * (F * k * ${night ? "0.95" : "0.36"}) * ao * ao;
}`;
    W.after = /* glsl */ `{
  float pool = smoothstep(0.72, 1.0, g.site + 0.2 * g.divot) * (1.0 - 0.7 * painted);
  vec2 jit = (tf.gb * 0.035 + (cn - 0.5).gb * 0.2 * nearK + (grain - 1.0) * 0.05) * (1.0 - 0.6 * pool) + nrm * 0.5 - g.lean * 0.02;
  lit += tMirror(gp, V, jit, saturate(g.site + 0.3 * g.divot - 0.15 * under), pool, grain, sheen, con * sole * wall) * (1.0 - 0.55 * painted);
}`;
    W.bladeH += "\n    h *= 1.0 - 0.15 * wxWet;";
    W.bladeLit = /* glsl */ `
    // Beads of water on the tips, and the sky's sheen along wet leaves.
    float bead = step(0.82, fract(r1 * 13.7 + r3)) * t * t * (1.0 - painted);
    vAmb += vec3(0.95, 1.0, 1.05) * (0.045 * bead * res + 0.012 * t * (1.0 - V.z) * (1.0 - painted)) * ${night ? "5.5" : "1.0"} * wxWet;`;
}

// Declarations and statements added to the turf's shaders (see glsl.js).
export const hooks = (W) => ({});
// Runtime state of this part (see turf.js).
export const part = (ctx) => null;
