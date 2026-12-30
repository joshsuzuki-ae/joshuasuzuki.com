// Light that keeps the stands readable in daylight. The uniforms are
// described in lighting-shade.js.
import { CENTER_X, MID_Y } from "./shared.js";
import { glf } from "./lighting-rig.js";

export const STANDS_PARS = /* glsl */ `
uniform vec4 uGxTune, uGxForm, uGxForm2, uGxForm3;
// How much of the lift reaches a point in the stands: more in the end
// stands the offense looks at, higher up, and toward the lit side.
float gxStandAt(vec3 w, vec3 toSun) {
  vec2 q = (w.xy - vec2(${glf(CENTER_X)}, ${glf(MID_Y)})) / vec2(40.0, 74.0);
  float ends = smoothstep(0.7, 1.1, abs(q.y)) * (1.0 - 0.7 * smoothstep(0.6, 1.5, abs(q.x)));
  float across = clamp(-dot(q * vec2(1.0, 1.4), normalize(toSun.xy + 1e-4)), -1.0, 1.0);
  return mix(0.75, 1.15, smoothstep(2.0, 36.0, w.z)) * mix(1.0, 0.35 + 0.85 * ends, uGxForm2.w) * max(1.0 + uGxForm3.x * across, 0.1);
}
// Light that keeps shaded stands readable: sky and sunlight thrown back
// across the bowl, in radiance. \`open\` is how much of the bowl it sees.
vec3 gxStandFill(vec3 amb, vec3 key, float open) {
  const vec3 W = vec3(0.3, 0.6, 0.1);
  float sy = dot(amb, W);
  vec3 sky = mix(amb, vec3(sy), 0.5);
  vec3 sun = key / max(dot(key, W), 1e-3) * sy;
  return max(mix(sky, sun, uGxForm.y), 0.0) * (uGxTune.z * open);
}
`;
const MID = `vec2(${glf(CENTER_X)}, ${glf(MID_Y)})`;

// For standard materials with the role "stands".
export const standsGlsl = (rig, o, tag) => `// Shade in the stands keeps its detail. Faces turned up and in toward
    // the field take most, so steps and ledges keep their form.
    { float gshade = 1.0 - gxSun * saturate(dot(gwn, uSunDir) * 2.5);
      vec2 gin = normalize(${MID} - vGxW.xy + 1e-3);
      vec3 gto = normalize(vec3(gin + uSunDir.xy * 0.5, 0.9));
      float gopen = max(mix(0.75, (0.15 + 1.0 * saturate(dot(gwn, gto) * 0.85 + 0.15)) * mix(0.5, 1.2, smoothstep(0.3, 0.95, gxAo)), uGxForm3.y), 0.0);
      gopen *= gxStandAt(vGxW, uSunDir);
      reflectedLight.indirectDiffuse += material.diffuseContribution * gxStandFill(uSkyAvg, uSunCol, gshade * gopen); }`;

// The same lift for the stands' own programs. Returns the edited fragment
// shader, or null where the program is not one this knows.
export function rawStands(tag, frag) {
  const end = "gl_FragColor = vec4(gxAir(c, vW)";
  if (typeof frag !== "string" || !frag.includes(end) || frag.includes("gxStandFill") || frag.includes("uGxTune")) return null;
  const has = (...w) => w.every((x) => frag.includes(x));
  let add = "";
  if (tag === "crowd" && has("vec3 direct", "vec3 amb", "vF.x", "vL", "vP.a", "float low", "float ao", "vec3 alb", "vec3 n")) {
    add = `{ float gnl = clamp(dot(n, vL) * 0.8 + 0.2, 0.0, 1.0);
          float gshade = 1.0 - vF.x * clamp(gnl * 1.8, 0.0, 1.0);
          // From above and from the sun's side, so figures keep their form.
          vec3 gF = normalize(vec3(vL.x * 0.9, 0.7, 0.6));
          float gform = mix(1.0, clamp(dot(n, gF) * 1.3 + 0.15, 0.15, 1.5) * mix(0.55, 1.25, smoothstep(0.35, 1.0, low)), uGxForm3.y);
          float gopen = max(gform, 0.0) * (0.3 + 0.7 * vP.a) * gxStandAt(vW, uSunDir) * uGxForm2.z;
          c += alb * ao * (gxStandFill(uSkyAvg, uSunCol, gshade * gopen) + direct * (uGxTune.w - 1.0));
          c = max(c, 0.0); }
        `;
  } else if (tag === "rails" && has("vI.z", "uSkyAvg", "vec3 alb")) {
    add = `c += alb * gxStandFill(uSkyAvg, uSunCol, 0.6 * (1.0 - vI.z) * gxStandAt(vW, uSunDir));
        `;
  } else if (tag === "stadium-rails" && has("varying vec3 vLight", "vI.w", "uSkyAvg", "vec3 alb")) {
    add = `c += alb * (0.5 + 0.5 * vI.w) * gxStandFill(uSkyAvg, uSunCol, 0.6 * (1.0 - step(0.01, vLight.r)) * gxStandAt(vW, uSunDir));
        `;
  } else return null;
  return `${STANDS_PARS}\n${frag.replace(end, () => add + end)}`;
}
