// Floodlight, rain and snow on everything but the turf: players, the
// stadium and what stands along the sideline.
import { CENTER_X, MID_Y } from "../render/shared.js";
import { num, v3, swap, wrap } from "./glsl.js";
import { BANKS } from "./looks.js";
import { dirOf } from "./spec.js";

const poolGlsl = (L) => L.pool ? `
float wxPool(vec2 p){
  vec2 q = (p - ${Q}) / vec2(34.0, 68.0);
  return 1.0 - ${num(L.pool)} * smoothstep(0.55, 1.45, length(q));
}` : "float wxPool(vec2 p){ return 1.0; }";

const SNOW_COL = "vec3(0.6, 0.62, 0.66)";
const Q = `vec2(${num(CENTER_X)}, ${num(MID_Y)})`;

// Haze and the stadium's shade as this weather has them.
// Both night light and an overcast sky come from all around, so the bowl
// throws no hard shadow.
export function sharedGlsl(src, L) {
  let s = wrap(src, "gxBaked", "return 1.0;");
  s = wrap(s, "gxAir", `vec3 d = w - cameraPosition;
  float f = 1.0 - exp(-max(length(d) - ${L.rain || L.snow ? "16.0" : "22.0"}, 0.0) * uHaze);
  ${L.night ? `// Light hangs in the air under the banks.
  vec3 air = uHazeCol * (1.0 + ${num(L.hazeGlow * 12)} * smoothstep(8.0, 50.0, w.z));
  return mix(col, air, f);` : "return mix(col, uHazeCol, f);"}`);
  return s;
}

// Floodlight spilling over the stands. `p` is a point in them.
const spill = (L) => `float wxSpill(vec3 p){
  vec2 q = p.xy - ${Q};
  // Dimmer higher up and further out, with slow swells along the rows.
  float swell = 0.86 + 0.14 * sin(atan(q.y * 0.6, q.x) * 9.0 + 1.0);
  return ${num(L.crowd)} * swell * mix(1.15, 0.62, smoothstep(4.0, 48.0, p.z));
}`;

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

const add = (a, b) => `${a || ""}\n${b}`;

// Edits what shade() is handed for any surface but the turf's.
// `rigged`: lighting adds floodlight and overcast shading itself.
export function dress(o, L, rigged = false) {
  const tag = (o.tag || (o.player ? "player" : "plain")).replace(/-(fade|flag)$/, "");
  const n = { ...o, noBaked: true };
  const pars = [], light = [];
  const put = (k, s) => { n[k] = add(n[k], s); };

  if (o.player) {
    const gear = /^gear-(pbr|mask|low)$/.test(tag), people = tag === "xs-people", ball = tag === "ball", skin = tag.startsWith("skin");
    if (gear) {
      if (L.rain) {
        put("surface", "diffuseColor.rgb *= mix(1.0, 0.8, saturate(vSurf.w)); roughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.6), saturate(vSurf.w) * 0.7);");
      }
      if (L.snow) {
        // Flakes caught on shoulders and the crown of the helmet.
        pars.push("uniform sampler2D tWxN;");
        put("normal", `{ float up = smoothstep(0.7, 0.97, inverseTransformDirection(nonPerturbedNormal, viewMatrix).z) * saturate(abs(vSurf.w));
  vec2 fu = (vRest.xz + vRest.y * vec2(0.7, -0.4)) * 0.9;
  float fl = texture2D(tWxN, fu).b * 0.6 + texture2D(tWxN, fu * 0.37).g * 0.4;
  {
    float cov = up * (0.35 + 0.65 * smoothstep(0.4, 0.65, fl)) * (vSurf.w < 0.0 ? 0.22 : 0.32);
    diffuseColor.rgb = mix(diffuseColor.rgb, ${SNOW_COL}, cov);
    roughnessFactor = mix(roughnessFactor, 0.8, cov);
    metalnessFactor *= 1.0 - cov;
  } }`);
      }
    }
    if (tag === "skin-pbr" && L.rain) put("surface", "roughnessFactor *= 0.7;");
    if (people) {
      if (L.rain) put("surface", "diffuseColor.rgb *= 0.85; roughnessFactor *= 0.75;");
      if (L.snow) put("normal", "diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.6, 0.62, 0.66) * pshade, smoothstep(0.6, 0.95, inverseTransformDirection(normal, viewMatrix).z) * smoothstep(0.1, 0.3, vGxW.z) * 0.45);");
    }
    if (ball) put("surface", `totalEmissiveRadiance *= ${L.snow ? "1.3" : "1.4"};${L.rain ? " roughnessFactor = 0.38;" : ""}`);
    const occ = gear && tag !== "gear-low" ? "mix(0.5, 1.0, gxAo)" : people ? "mix(0.35, 1.0, gxAo)" : tag === "skin-pbr" ? "(0.8 - 0.5 * vIn)" : "0.85";
    if (rigged) {
      if (ball) n.gloss = 0.6;
    } else if (L.night) {
      pars.push(poolGlsl(L), banksDecl(L, true));
      light.push(banksUse(L, L.onPlayers ?? 1, occ, ball ? "0.6" : skin ? "0.6" : L.rain ? "1.15" : "1.0"));
      // A breath of fill keeps dark uniforms apart from dark stands.
      light.push(`reflectedLight.indirectDiffuse += (material.diffuseContribution * 0.5 + 0.006) * ${v3(L.sunColor, L.lift ?? 0.12)};`);
    } else {
      // Form on an overcast day: brighter from above, darker below.
      light.push(`{ float wu = gwn.z; reflectedLight.indirectDiffuse *= mix(0.82, 1.12, saturate(wu * 0.5 + 0.5)); }`);
    }
    if (L.rain && gear) light.push("reflectedLight.indirectSpecular *= 1.0 + 0.3 * saturate(vSurf.w);");
    n.fPars = add(n.fPars, pars.join("\n"));
    put("light", light.join("\n"));
    return n;
  }

  if (tag === "shell") {
    const fabric = "abs(vSurf - 4.0) < 0.5", flag = o.tag === "shell-flag";
    n.surface = swap(o.surface, "totalEmissiveRadiance += diffuseColor.rgb * vFin.w * 8.0;", flag ? `totalEmissiveRadiance += diffuseColor.rgb * ${L.night ? "0.05" : "0.2"};` : `{
  // Floodlights, the cloth of the roof with light through it, and house lights.
  bool cloth = ${fabric};
  float g = cloth ? ${num(L.roof)} : vFin.w > 1.2 ? ${num(L.lamp)} : ${num(L.house)};
  vec3 e = vFin.w > 1.2 ? vec3(1.0, 0.97, 0.93) : cloth && ${L.night ? "true" : "false"} ? vec3(0.6, 0.55, 0.5) : diffuseColor.rgb;
  totalEmissiveRadiance += e * vFin.w * 8.0 * g;
}`);
    if (!flag) winter(n, L, `(${fabric} && vWN.z < 0.0) ? 0.0 : smoothstep(0.25, 0.6, vFin.x) * (1.0 - step(0.01, vFin.w)) * (vSurf > 0.5 && vSurf < 1.5 ? 0.5 : 1.0)`, "vWN", "texture2D(tN, vGxW.xy / 5.0).g");
    if (flag) put("normal", "if (!gl_FrontFacing) normal = -normal;");
    if (L.night && rigged) {
      light.push(flag ? `reflectedLight.indirectDiffuse += diffuseColor.rgb * ${v3(L.stands, 0.12)};` : `{ float seen = 0.25 + 0.75 * vFin.x;
  if (${fabric} && gwn.z < -0.3) reflectedLight.indirectDiffuse += diffuseColor.rgb * ${v3(L.stands, 0.3183 * 0.2)} * seen;
  reflectedLight.indirectDiffuse *= seen; reflectedLight.indirectSpecular *= seen; }`);
    } else if (L.night) {
      pars.push(spill(L));
      n.light = `{
  vec3 toF = normalize(vec3((${Q} - vGxW.xy) * vec2(1.0, 0.5), 30.0));
  float face = saturate(dot(gwn, toF) * 0.6 + 0.45);
  float seen = 0.25 + 0.75 * vFin.x;
  // Beyond the rim of the bowl the light gives out.
  vec2 bq = abs(vGxW.xy - ${Q}) - vec2(${num(CENTER_X + 13)}, 74.0);
  float inside = 1.0 - smoothstep(62.0, 80.0, length(max(bq, 0.0)));
  reflectedLight.directDiffuse = vec3(0.0);
  reflectedLight.directSpecular *= 0.2;
  reflectedLight.indirectDiffuse += diffuseColor.rgb * ${v3(L.stands)} * (0.3183 * face * seen * wxSpill(vGxW) * mix(0.15, 1.0, inside));
  ${flag ? `reflectedLight.indirectDiffuse += diffuseColor.rgb * ${v3(L.stands, 0.12)};` : `if (${fabric} && gwn.z < -0.3) reflectedLight.indirectDiffuse += diffuseColor.rgb * ${v3(L.stands, 0.3183 * 0.2)} * seen;`}
  reflectedLight.indirectSpecular *= seen;
}`;
    }
  } else if (tag === "led") {
    n.surface = swap(o.surface, "* 1.9;", `* ${num(1.9 * L.led)};`);
    if (L.night) light.push("reflectedLight.directSpecular = vec3(0.0);");
  } else if (tag === "glass") {
    n.surface = swap(o.surface, "lightC * 0.75;", `lightC * ${num(0.75 * L.glass)};`);
    if (L.night) light.push("reflectedLight.directSpecular = vec3(0.0);");
  } else if (tag === "eyes" || tag === "built") {
    return n;
  } else {
    // Sideline equipment, padded walls, and anything else by the field.
    const props = tag === "xs-props";
    if (props) {
      winter(n, L, "(1.0 - step(0.01, vSurf.y)) * smoothstep(0.2, 0.7, sao) * step(vGxW.z, 6.0)", "nonPerturbedNormal", "svar * 2.0 + 0.5", true);
      if (L.night) n.light = swap(o.light, "sc * vSurf.y * 4.0;", "sc * vSurf.y * 3.0;");
    }
    if (L.night && !rigged) {
      pars.push(poolGlsl(L), banksDecl(L, false));
      light.push(banksUse(L, 1, "mix(0.3, 1.0, gxAo)"));
    }
  }
  if (pars.length) n.fPars = add(n.fPars, pars.join("\n"));
  if (light.length) put("light", light.join("\n"));
  return n;
}

// Wet or snow-dusted tops. `open` is how exposed the point is to the sky.
function winter(n, L, open, N, grain, inView = false) {
  if (!L.rain && !L.snow) return;
  const z = inView ? `inverseTransformDirection(${N}, viewMatrix).z` : `${N}.z`;
  const body = L.snow
    ? `float up = smoothstep(0.45, 0.8, ${z} + 0.6 * (${grain} - 0.5)) * (${open});
  diffuseColor.rgb = mix(diffuseColor.rgb, ${SNOW_COL}, up * 0.92);
  roughnessFactor = mix(roughnessFactor, 0.85, up);
  metalnessFactor *= 1.0 - up;`
    : `float up = (0.4 + 0.6 * smoothstep(0.2, 0.8, ${z})) * (${open});
  diffuseColor.rgb *= 1.0 - 0.25 * up;
  roughnessFactor = mix(roughnessFactor, 0.3 + 0.3 * roughnessFactor, up * 0.8);`;
  n.normal = add(n.normal, `{ ${body} }`);
}

// Stadium materials with programs of their own, by their tag.
export function rawGlsl(tag, vert, frag, L) {
  let v = vert, f = frag;
  if (tag === "crowd") {
    if (L.night) {
      v = swap(v, "void main(){", `${spill(L)}\nvoid main(){`);
      v = swap(v, "float shade = gxBaked(mid + vec3(0.0, 0.0, 0.3), vec3(0.0));", "float shade = wxSpill(mid);");
      v = swap(v, "vL = vec3(dot(uSunDir, right) * flip, uSunDir.z, dot(uSunDir, toCam));", "vL = normalize(vec3(0.25 * flip, 0.75, 0.6));");
      f = swap(f, "vec3 direct = uSunCol * vF.x", `vec3 direct = ${v3(L.stands, 1.25)} * (0.35 + 0.65 * vP.a) * vF.x`);
    }
    if (L.rain) f = swap(f, "vec3 c = alb * ao * (direct + amb);", "vec3 c = alb * ao * (direct + amb) * 0.85;");
    if (L.snow) f = swap(f, "vec3 c = alb * ao * (direct + amb);", `// Snow on seats and shoulders.
      alb = mix(alb, ${SNOW_COL}, clamp(m.b * k, 0.0, 1.0) * 0.6 + max(n.y, 0.0) * 0.25 * (1.0 - 0.5 * far));
      vec3 c = mix(alb, vec3(dot(alb, vec3(0.33))), 0.15) * ao * (direct + amb);`);
    return [v, f];
  }
  if (tag === "rails") {
    if (L.night) f = swap(f, "uSunCol * 0.3183 * 0.6 * vI.z", `${v3(L.stands, 0.3183 * 0.6)}`);
    return [v, f];
  }
  throw new Error(`weather: no edits for "${tag}"`);
}
