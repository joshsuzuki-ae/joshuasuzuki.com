// What a look tunes to each venue (venues.js) that reaches shaders every
// venue shares. Looks whose file exports `shared` hand these over as
// uniforms, so their GLSL reads the same in every venue and a change of
// stadium compiles nothing anew.
import { THREE } from "../render/shared.js";
import { num, v3 } from "./glsl.js";
import { groupOf } from "./looks.js";

export const sharesGlsl = (L) => !!(L && L.relit && L.night && groupOf(L).shared);

// Declared in the shared GLSL (air.js) and wherever else they are read.
export const VENUE_PARS = `
#ifndef WX_VENUE
#define WX_VENUE
uniform vec3 uWxAirGlow, uWxAirFar;
uniform vec4 uWxVenue; // rgb: floodlight over the stands, w: strength of screens
#endif
`;

// As precise as the constants these stand in for.
const r = (v) => +(+v).toFixed(5);
const vec = (c = [0, 0, 0]) => ({ value: new THREE.Vector3(...c.map(r)) });

export function venueUniforms(L) {
  const A = L.air || {};
  return { uWxAirGlow: vec(A.glow), uWxAirFar: vec(A.far), uWxVenue: { value: new THREE.Vector4(...L.stands.map(r), r(1.9 * L.led)) } };
}

// L.stands scaled by k, as GLSL.
export const standsOf = (L, k = 1) => (!sharesGlsl(L) ? v3(L.stands, k) : k === 1 ? "uWxVenue.rgb" : `(uWxVenue.rgb * ${num(k)})`);
// Strength of screens, as GLSL.
export const ledOf = (L) => (sharesGlsl(L) ? "uWxVenue.w" : num(1.9 * L.led));
// `src` with the declarations ahead of it, once.
export const withVenue = (src, L) => (sharesGlsl(L) && !src.includes("#define WX_VENUE") ? `${VENUE_PARS}${src}` : src);

// The cloth's options (cloth.js) with the same light read from the uniform.
// Should that code change shape, a note in `post`, which lighting keys
// programs on, keeps each venue's program apart.
export function shareCloth(o, L) {
  if (!sharesGlsl(L)) return o;
  const was = v3(L.stands, 0.14);
  if (typeof o.light === "string" && o.light.includes(was)) return { ...o, fPars: `${VENUE_PARS}${o.fPars || ""}`, light: o.light.split(was).join(standsOf(L, 0.14)) };
  return L.tuned ? { ...o, post: `${o.post || ""}\n// ${L.tuned}` } : o;
}
