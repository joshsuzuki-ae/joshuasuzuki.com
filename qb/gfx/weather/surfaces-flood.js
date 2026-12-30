// Floodlight and overcast form on players and props that leave their
// lighting to weather (surfaces.js).
import { BANKS } from "./looks.js";
import { dirOf } from "./spec.js";
import { CENTER_X, MID_Y } from "../render/shared.js";
import { num, v3 } from "./glsl.js";

const Q = `vec2(${num(CENTER_X)}, ${num(MID_Y)})`;

const poolGlsl = (L) => L.pool ? `
float wxPool(vec2 p){
  vec2 q = (p - ${Q}) / vec2(34.0, 68.0);
  return 1.0 - ${num(L.pool)} * smoothstep(0.55, 1.45, length(q));
}` : "float wxPool(vec2 p){ return 1.0; }";

// The other three banks on a standing surface, as diffuse and one glint.
function banksDecl(L, player) {
  return `
// The other floodlight banks.
void wxBank(vec3 D, float k, vec3 N, vec3 alb, vec3 V, float nv, float occ, float r, inout vec3 dif, inout vec3 spe){
  vec3 c = ${v3(L.sunColor)} * (k * 0.3183 * occ);
  float nl = dot(N, D);
  dif += alb * c * saturate((nl + 0.15) / 1.15);
  float a = max(r * r, 0.03), nh = saturate(dot(N, normalize(D + V)));
  float t = 1.0 / (nh * nh * (a * a - 1.0) + 1.0);
  spe += c * (min(a * a * t * t, 60.0) * (0.03 + 0.5 * pow(1.0 - nv, 5.0)) * saturate(nl * 4.0));
${player ? `  spe += c * (0.12 + 0.88 * alb) * (pow(1.0 - nv, 3.5) * saturate(nl * 1.4) * saturate(0.3 - dot(D, V)) * ${num(1.4 * L.rim)});` : ""}
}
`;
}
function banksUse(L, k, occ, gloss = "1.0") {
  return `{
  vec3 wV = normalize(cameraPosition - vGxW);
  float wnv = saturate(dot(gwn, wV));
  float wpool = wxPool(vGxW.xy);
  vec3 wAlb = material.diffuseContribution, wD = vec3(0.0), wS = vec3(0.0);
${BANKS.slice(1).map((B, i) => `  wxBank(${v3(dirOf(B))}, ${num(L.banks[i] * k)}, gwn, wAlb, wV, wnv, ${occ} * wpool, material.roughness, wD, wS);`).join("\n")}
  reflectedLight.directDiffuse = reflectedLight.directDiffuse * wpool + wD;
  reflectedLight.directSpecular = reflectedLight.directSpecular * wpool + wS * ${gloss};
}`;
}

// Push declarations onto `pars` and light code onto `light`.
export function lightPlayer(L, { tag, gear, people, ball, skin, occ }, pars, light) {
  if (L.night) {
    pars.push(poolGlsl(L), banksDecl(L, true));
    light.push(banksUse(L, L.onPlayers ?? 1, occ, ball ? "0.6" : skin ? "0.6" : L.rain ? "1.15" : "1.0"));
    // A breath of fill keeps dark uniforms apart from dark stands.
    light.push(`reflectedLight.indirectDiffuse += (material.diffuseContribution * 0.5 + 0.006) * ${v3(L.sunColor, L.lift ?? 0.12)};`);
  } else {
    // Form on an overcast day: brighter from above, darker below.
    light.push(`{ float wu = gwn.z; reflectedLight.indirectDiffuse *= mix(0.82, 1.12, saturate(wu * 0.5 + 0.5)); }`);
  }
}

export function lightProp(L, tag, pars, light) {
  pars.push(poolGlsl(L), banksDecl(L, false));
  light.push(banksUse(L, 1, "mix(0.3, 1.0, gxAo)"));
}
