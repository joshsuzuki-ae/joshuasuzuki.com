// Floodlight on the turf, and the shadows each bank throws.
// C: { wx, light, wet, snow, relit, rig, floods, cloud, soft, wind, night }.
export function floodlight(C) {
  const { rig, floods } = C;
  // Light from the banks the key light does not carry, as radiance off a
  // white face, and the share of the key light reaching that point.
  const floodPars = rig ? /* glsl */ `
#ifdef GX_LIGHT
float tPool(vec2 p){ return gxPool(p); }
vec3 tFloods(vec2 p, vec3 N){ return ${floods ? "gxFloods(vec3(p, 0.0), N)" : "vec3(0.0)"}; }
#else
float tPool(vec2 p){ return 1.0; }
vec3 tFloods(vec2 p, vec3 N){ return vec3(0.0); }
#endif
` : floods ? /* glsl */ `
float tPool(vec2 p){ return wxFalloff(p); }
vec3 tFloods(vec2 p, vec3 N){ return wxAddLight(N, wxVisible(p)) * (0.3183 * wxFalloff(p)); }
` : "float tPool(vec2 p){ return 1.0; }\nvec3 tFloods(vec2 p, vec3 N){ return vec3(0.0); }";
  return {
    pars: floodPars,
    // Overrides for any field of W (sheen, hard, contact, sole, ...).
    set: {},
    // Inside tLight, adding to `dir`.
    light: floods ? "dir += dAlb * tMore * (1.08 * (0.4 + 0.6 * ao));" : "",
    // In the ground's body, before tLight.
    ground: floods ? "tMore = tFloods(gp, N) * bed * touch * mix(1.0, micro, 0.5);" : "",
    // In a blade's fragment body, adding to `sLit`.
    blade: floods ? "sLit += max(vSun, 0.0) * tFloods(vAt.xy, vec3(0.0, 0.0, 1.0)) * (3.1416 / max(uSunW.z, 0.2));" : "",
  };
}

// Declarations and statements added to the turf's shaders (see glsl.js).
export const hooks = (W) => ({});
// Runtime state of this part (see turf.js).
export const part = (ctx) => null;
