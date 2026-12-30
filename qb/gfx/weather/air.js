// The air between the eye and what it sees: haze that gathers with
// distance, thins with height, and lights up toward the sun or the
// floodlight banks. Everything here is constant but what a look tunes to
// each venue, which comes in as uniforms (venue-uniforms.js).
import { num, v3, wrap } from "./glsl.js";
import { sharesGlsl, withVenue } from "./venue-uniforms.js";
import { BANKS, groupOf } from "./looks.js";
import { dirOf } from "./spec.js";

export function airBody(L) {
  const A = L.air || {}, S = L.skyLook;
  const G = groupOf(L), own = (G.air && G.air(L, { BANKS, dirOf, num, v3, shared: sharesGlsl(L) })) || {};
  if (own.body) return own.body;
  const start = num(A.start ?? 22);
  // Mean density along the ray when haze thins with height.
  const thick = A.height
    ? `float h0 = max(cameraPosition.z, 0.0) / ${num(A.height)}, h1 = max(w.z, 0.0) / ${num(A.height)}, dh = h1 - h0;
  float dens = abs(dh) > 0.01 ? (exp(-h0) - exp(-h1)) / dh : exp(-h0);`
    : "float dens = 1.0;";
  let tint = "";
  if (L.night) {
    const lobes = BANKS.map((b) => `max(dot(dir, ${v3(dirOf(b))}), 0.0)`);
    tint = `// Light hangs in the air under the banks.
  air *= 1.0 + ${num(L.hazeGlow * 12)} * smoothstep(6.0, 50.0, w.z);
  float lb = max(max(${lobes[0]}, ${lobes[1]}), max(${lobes[2]}, ${lobes[3]}));
  lb *= lb; lb *= lb; lb *= lb;
  air += ${v3(L.sunColor, 0.05 * (A.beams ?? 0.5))} * lb;`;
  } else {
    const yaw = S.sunYaw ?? L.yaw;
    tint = `float tw = max(dot(normalize(dir.xy + 1e-5), vec2(${num(Math.cos(yaw))}, ${num(Math.sin(yaw))})), 0.0);
  air += ${v3(S.glow, A.scatter ?? 0.2)} * (tw * tw * tw);`;
  }
  return `vec3 d = w - cameraPosition;
  float dist = length(d);
  vec3 dir = d / max(dist, 1e-3);
  ${thick}
  float f = 1.0 - exp(-max(dist - ${start}, 0.0) * uHaze * dens);
  vec3 air = uHazeCol;
  ${tint}${A.most !== undefined ? `\n  f = min(f, ${num(A.most)});` : ""}${own.after ? `\n  ${own.after}` : ""}
  return mix(col, air, f);`;
}

export const withAir = (src, L) => withVenue(wrap(src, "gxAir", airBody(L)), L);
// Under a rig the rig's own air stands in should gxAir ever change shape.
export const withAirIf = (src, L) => (/vec3\s+gxAir\s*\(\s*vec3\s+col\s*,\s*vec3\s+w\s*\)/.test(src) ? withAir(src, L) : withVenue(src, L));
