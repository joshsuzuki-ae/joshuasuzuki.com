// Tuning shared by the clear daylight looks, and the haze over the field.
import { THREE } from "./shared.js";
import { glf } from "./lighting-rig.js";

// `look.tune` overrides these. What each does is in lighting-shade.js;
// fieldSun and fieldAmb scale sunlight and ambient on the field alone.
export const TUNE = { bowl: 0.5, rim: 1, stands: 0.15, standsSun: 1, form: 0, standsWarm: 0.3, feet: 1, wrap: 1, bodySun: 1, bodyAmb: 1, crowd: 1, ends: 0, lean: 0, model: 0.5, bodyWarm: 0, fieldSun: 1, fieldAmb: 1 };
// The uniforms that carry `T` to the shaders.
export const tuneUniforms = (T) => ({
  uGxTune: { value: new THREE.Vector4(T.bowl, T.rim, T.stands, T.standsSun) },
  uGxForm: { value: new THREE.Vector4(T.form, T.standsWarm, T.feet, T.wrap) },
  uGxForm2: { value: new THREE.Vector4(T.bodySun, T.bodyAmb, T.crowd, T.ends) },
  uGxForm3: { value: new THREE.Vector4(T.lean, T.model, T.bodyWarm, 0) },
});

// Haze through the air over the field.
export function airFor(rig, look = {}) {
  const A = rig.air, day = !rig.given;
  const height = day ? 90 : A.height, start = day ? 20 : A.start;
  const glow = A.scatter > 0 ? ` + uSunCol * ${day && A.scatter === 1 ? "" : `${glf(A.scatter)} * `}(0.03 * toward * toward + 0.08 * pow(toward, 8.0))` : "";
  return `vec3 gxAir(vec3 col, vec3 w) {
  vec3 d = w - cameraPosition;
  float dist = length(d);
  ${glow ? "float toward = max(dot(d / max(dist, 1e-3), uSunDir), 0.0);" : ""}
  float path = max(dist - ${glf(start)}, 0.0);
  ${height > 0 ? `// Air thins with height: the mean density along the ray.
  float z0 = max(cameraPosition.z, 0.0) / ${glf(height)}, z1 = max(w.z, 0.0) / ${glf(height)}, dz = z1 - z0;
  path *= abs(dz) > 1e-3 ? (exp(-z0) - exp(-z1)) / dz : exp(-z0);` : ""}
  float f = 1.0 - exp(-path * uHaze);
  vec3 air = uHazeCol${A.rise > 0 ? ` * (1.0 + ${glf(A.rise)} * smoothstep(8.0, 50.0, w.z))` : ""}${glow};
  return mix(col, air, f);
}`;
}

// More for a build in clear daylight (see `extend` in lighting.js).
export function dayExt(ctx) {
  return null;
}
