// Floodlight, rain and snow on everything but the turf: players, the
// stadium and what stands along the sideline.
import { CENTER_X, MID_Y } from "../render/shared.js";
import { num, swap, wrap } from "./glsl.js";
import { standsOf, ledOf, withVenue, sharesGlsl, VENUE_PARS } from "./venue-uniforms.js";
import { withAir } from "./air.js";
import { lightPlayer, lightProp } from "./surfaces-flood.js";
import { spill, lightCrowd } from "./surfaces-stands.js";

const SNOW_COL = "vec3(0.6, 0.62, 0.66)";
const Q = `vec2(${num(CENTER_X)}, ${num(MID_Y)})`;

// Haze and the stadium's shade as this weather has them.
// Both night light and an overcast sky come from all around, so the bowl
// throws no hard shadow.
export function sharedGlsl(src, L) {
  return withAir(wrap(src, "gxBaked", "return 1.0;"), L);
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
    } else lightPlayer(L, { tag, gear, people, ball, skin, occ }, pars, light);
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
    if (L.night && sharesGlsl(L)) pars.push(VENUE_PARS);
    if (L.night && rigged) {
      light.push(flag ? `reflectedLight.indirectDiffuse += diffuseColor.rgb * ${standsOf(L, 0.12)};` : `{ float seen = 0.25 + 0.75 * vFin.x;
  if (${fabric} && gwn.z < -0.3) reflectedLight.indirectDiffuse += diffuseColor.rgb * ${standsOf(L, 0.3183 * 0.2)} * seen;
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
  reflectedLight.indirectDiffuse += diffuseColor.rgb * ${standsOf(L)} * (0.3183 * face * seen * wxSpill(vGxW) * mix(0.15, 1.0, inside));
  ${flag ? `reflectedLight.indirectDiffuse += diffuseColor.rgb * ${standsOf(L, 0.12)};` : `if (${fabric} && gwn.z < -0.3) reflectedLight.indirectDiffuse += diffuseColor.rgb * ${standsOf(L, 0.3183 * 0.2)} * seen;`}
  reflectedLight.indirectSpecular *= seen;
}`;
    }
  } else if (tag === "led") {
    n.surface = swap(o.surface, "* 1.9;", `* ${ledOf(L)};`);
    if (sharesGlsl(L)) pars.push(VENUE_PARS);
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
    if (L.night && !rigged) lightProp(L, tag, pars, light);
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
    if (L.night) [v, f] = lightCrowd(v, f, L);
    if (L.rain) f = swap(f, "vec3 c = alb * ao * (direct + amb);", "vec3 c = alb * ao * (direct + amb) * 0.85;");
    if (L.snow) f = swap(f, "vec3 c = alb * ao * (direct + amb);", `// Snow on seats and shoulders.
      alb = mix(alb, ${SNOW_COL}, clamp(m.b * k, 0.0, 1.0) * 0.6 + max(n.y, 0.0) * 0.25 * (1.0 - 0.5 * far));
      vec3 c = mix(alb, vec3(dot(alb, vec3(0.33))), 0.15) * ao * (direct + amb);`);
    return [v, f];
  }
  if (tag === "rails") {
    if (L.night) f = swap(f, "uSunCol * 0.3183 * 0.6 * vI.z", `${standsOf(L, 0.3183 * 0.6)}`);
    return [v, L.night ? withVenue(f, L) : f];
  }
  throw new Error(`weather: no edits for "${tag}"`);
}
