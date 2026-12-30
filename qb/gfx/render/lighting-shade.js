// What shade() adds to a standard material once three.js has lit it:
// bounce off the turf and around the bowl, shaping and fill for players,
// and whatever the look's rig asks for.
import { glf, baseTag } from "./lighting-rig.js";
import { STANDS_PARS, standsGlsl } from "./lighting-stands.js";
import { overcastGlsl, floodGlsl } from "./lighting-night.js";

export { bankPars } from "./lighting-night.js";
export { fieldPost } from "./lighting-cross.js";
export { rawStands } from "./lighting-stands.js";

// The shading hand-lit looks were tuned against.
export const PLAYER_WAS = `{ float gnv = saturate(dot(normal, geometryViewDir));
    #ifdef USE_AOMAP
      float gocc = ambientOcclusion;
    #else
      float gocc = 1.0;
    #endif
    float gup = saturate(gwn.z * 0.5 + 0.5);
    // Sky reaches shoulders more than the undersides of arms and legs.
    float gshape = mix(0.55, 1.2, gup) * mix(0.7, 1.0, smoothstep(0.0, 1.4, vGxW.z));
    reflectedLight.indirectDiffuse *= gshape;
    reflectedLight.indirectSpecular *= 0.6 + 0.5 * gup;
    reflectedLight.indirectDiffuse += material.diffuseContribution * uSkyAvg * uFill * (0.4 + 0.6 * gnv) * (0.5 + 0.8 * gup) * gocc * mix(1.5, 1.0, gxSun);
    // Cloth passes a little sunlight around the terminator and along edges.
    float gnl = dot(gwn, uSunDir);
    float glit = gxSun * gxLiveV;
    float cloth = smoothstep(0.3, 0.55, material.roughness);
    vec3 gsun = uSunCol * RECIPROCAL_PI * glit * cloth;
    reflectedLight.directDiffuse += material.diffuseContribution * gsun * 0.8 * max(0.0, saturate((gnl + 0.5) / 1.5) - saturate(gnl));
    reflectedLight.directSpecular += gsun * 0.9 * pow(1.0 - gnv, 3.0) * saturate(gnl + 0.3) * (0.3 + 0.7 * material.diffuseContribution) * gocc;
    reflectedLight.indirectSpecular += uSkyAvg * 0.1 * pow(1.0 - gnv, 4.0) * mix(0.5, 1.4, gup) * gocc; }`;

export const AMBIENT_WAS = `if (vGxW.z < 30.0) {
    float lowK = 1.0 - smoothstep(8.0, 30.0, vGxW.z);
    float around = mix(uGxAmb.x, gxGround(vGxW.xy + gwn.xy * 2.0).b, uGxAmb.y);
    float under = 0.5 - 0.5 * gwn.z;
    float delta = (around - uGxAmb.x) * lowK;
    reflectedLight.indirectDiffuse *= clamp(1.0 + delta * (0.15 + 0.5 * under), 0.65, 1.2);
    reflectedLight.indirectDiffuse += diffuseColor.rgb * (1.0 - metalnessFactor) * uGxBounce * 1.5 * around * (under + 0.06) * lowK;
  }`;

// uGxTune: x bowl bounce, y rim on players, z lift of shade in the stands,
// w how far the stands' own sunlight is held back.
// uGxForm: x form across bodies, y warmth of the lift in the stands,
// z shade toward the feet, w wrap of sunlight on cloth.
// uGxForm2: x sunlight on bodies, y ambient on bodies, z lift on the crowd
// over that on the shell, w how far the lift gathers in the end stands.
// uGxForm3: x how far the lift leans to the sunlit side of the bowl,
// y how deeply it models figures and steps, z warmth of the fill on bodies.
export const SHADE_PARS = /* glsl */ `${STANDS_PARS}
// Occlusion that keeps some of the light bouncing inside the crease.
vec3 gxMulti(float a, vec3 alb) {
  vec3 x = 2.0404 * alb - 0.3324, y = -4.7951 * alb + 0.6417, z = 2.7552 * alb + 0.6903;
  return max(vec3(a), ((a * x + y) * a + z) * a);
}
`;
const k = (v) => (Number.isFinite(v) ? Math.max(0, v) : 1);
const times = (v) => (k(v) === 1 ? "" : ` * ${glf(k(v))}`);

// Scale on the key light before three.js applies it.
export function keyGlsl(rig, role, o = {}) {
  if (!rig.apply) return "";
  const parts = [];
  if (rig.given) parts.push(`${glf(rig.key[role])} / uGxRMix.z`);
  else if (role !== "field") parts.push("(1.0 / uGxRMix.z)");
  if (rig.pool > 0 && !o.ownFloods) parts.push("gxPool(vGxW.xy)");
  if (role === "stands" && rig.stadiumShadow) parts.push("uGxTune.w");
  return parts.length ? `\n\t\tdirectLight.color *= ${parts.join(" * ")};` : "";
}

// Everything between three.js's lighting and the material's own.
export function shadeGlsl(rig, o, role) {
  if (!rig.apply) {
    return `#ifdef STANDARD
        ${AMBIENT_WAS}
        #endif
        reflectedLight.indirectDiffuse *= gxAo;
        reflectedLight.indirectSpecular *= mix(1.0, gxAo, 0.8);
        ${o.player ? PLAYER_WAS : ""}`;
  }
  const tag = baseTag(o.tag), body = role === "player" || role === "ball";
  const keyK = (rig.given && rig.key[role] !== 1 ? ` * ${glf(rig.key[role])}` : "") + (rig.pool > 0 ? " * gxPool(vGxW.xy)" : "");
  const out = [];
  out.push("#ifdef STANDARD");
  if (rig.given && rig.ambient[role] !== rig.ambient.field) out.push(`{ float gka = ${glf(rig.ambient[role])} / uGxRMix.w; reflectedLight.indirectDiffuse *= gka; reflectedLight.indirectSpecular *= gka; }`);
  else if (!rig.given && role !== "field") out.push(`reflectedLight.indirectDiffuse /= uGxRMix.w; reflectedLight.indirectSpecular /= uGxRMix.w;`);
  if (role !== "screen" && k(o.bounce) > 0) {
    out.push(`{ vec3 galb = material.diffuseContribution;
    if (vGxW.z < 30.0) {
      // Sunlight thrown back up off the turf around this spot, and less
      // of it deep in shade.
      float lowK = 1.0 - smoothstep(8.0, 30.0, vGxW.z);
      float around = mix(uGxAmb.x, gxGround(vGxW.xy + gwn.xy * 2.0).b, uGxAmb.y);
      float under = 0.5 - 0.5 * gwn.z;
      float delta = (around - uGxAmb.x) * lowK;
      reflectedLight.indirectDiffuse *= clamp(1.0 + delta * (0.15 + 0.5 * under), 0.7, 1.2);
      reflectedLight.indirectDiffuse += galb * uGxBounce * (1.5 * around * (under + 0.06) * lowK)${times(o.bounce)};
    }
    ${rig.stadiumShadow ? `// Sunlight off the lit side of the bowl reaches faces turned from the sun.
    vec2 gaway = -normalize(uSunDir.xy + 1e-4);
    float gface = saturate(dot(gwn.xy, gaway) * 0.6 + 0.4) * (1.0 - 0.6 * abs(gwn.z));
    vec3 gbowl = uSunCol * (0.3183 * 0.05 * uGxTune.x) * vec3(1.0, 0.97, 0.93);
    reflectedLight.indirectDiffuse += galb * gbowl * (gface * mix(1.0, 0.45, gxSun * saturate(dot(gwn, uSunDir) * 2.0)))${times(o.bounce)};` : ""}
    }`);
  }
  if (role === "stands" && rig.stadiumShadow) out.push(standsGlsl(rig, o, tag));
  out.push(`reflectedLight.indirectDiffuse *= gxMulti(saturate(gxAo), saturate(diffuseColor.rgb));
        reflectedLight.indirectSpecular *= mix(1.0, gxAo, 0.8);`);

  const occ = o.occ ? `saturate(${o.occ})` : body ? "mix(0.45, 1.0, gxAo)" : "mix(0.3, 1.0, gxAo)";
  out.push(`float gxOcc = ${occ};`);

  out.push(...overcastGlsl(rig, o, role, body, keyK));

  if (body) out.push(playerGlsl(o, role, tag, keyK, !rig.given));
  out.push(...floodGlsl(rig, o, role, tag, body));
  out.push(`#else
        reflectedLight.indirectDiffuse *= gxAo;
        reflectedLight.indirectSpecular *= mix(1.0, gxAo, 0.8);
        #endif`);
  return out.join("\n        ");
}

function playerGlsl(o, role, tag, keyK, day) {
  // The sideline's people take the original fill back out of their folds.
  const kept = tag === "xs-people" && o.fill === undefined && !o.occ;
  const ball = role === "ball";
  const fill = kept
    ? "reflectedLight.indirectDiffuse += material.diffuseContribution * uSkyAvg * uFill * (0.4 + 0.6 * gnv) * (0.5 + 0.8 * gup) * gocc * mix(1.5, 1.0, gxSun);"
    : k(o.fill) > 0 ? `// Fill from over the camera's shoulder, opposite the sun, so a body
    // keeps its form whichever way the light comes from.
    vec3 gV = normalize(cameraPosition - vGxW);
    vec2 gside = vec2(-gV.y, gV.x);
    gside *= -clamp(dot(gside, uSunDir.xy) * 3.0, -1.0, 1.0);
    vec3 gF = normalize(vec3(gV.xy * 0.6 + gside * 0.8, 0.5));${day ? `
    // Under raking light the fill comes from above and ahead instead, so
    // it does not undo the sun's side.
    gF = normalize(mix(gF, normalize(vec3(gV.xy * 0.7 - gside * 0.25, 0.75)), saturate(uGxForm.x)));` : ""}
    float gfk = saturate(dot(gwn, gF) * 0.65 + 0.35);
    vec3 gfill = mix(uSkyAvg, vec3(dot(uSkyAvg, vec3(0.3, 0.6, 0.1))), 0.35);${day ? `
    gfill = mix(gfill, uSunCol / max(dot(uSunCol, vec3(0.3, 0.6, 0.1)), 1e-3) * dot(gfill, vec3(0.3, 0.6, 0.1)), uGxForm3.z);` : ""}
    reflectedLight.indirectDiffuse += galb * gfill * uFill * (0.2 + 1.0 * gfk) * (0.55 + 0.7 * gup) * gocc * mix(1.4, 0.75, gxSun * mix(0.6, 1.0, gxLiveV))${times(o.fill)};` : "";
  return `{ float gnv = saturate(dot(normal, geometryViewDir));
    #ifdef USE_AOMAP
      float gocc = ambientOcclusion${o.occ ? " * gxOcc" : ""};
    #else
      float gocc = ${kept ? "1.0" : "gxOcc"};
    #endif
    vec3 galb = material.diffuseContribution;
    float gup = saturate(gwn.z * 0.5 + 0.5);
    // Sky reaches shoulders more than the undersides of arms and legs.
    float gshape = mix(0.5, 1.2, gup)${ball ? "" : day ? " * mix(max(1.0 - 0.32 * uGxForm.z, 0.3), 1.0, smoothstep(0.0, 1.4, vGxW.z))" : " * mix(0.68, 1.0, smoothstep(0.0, 1.4, vGxW.z))"};
    reflectedLight.indirectDiffuse *= gshape;
    reflectedLight.indirectSpecular *= 0.6 + 0.5 * gup;
    ${fill}
    float gnl = dot(gwn, uSunDir);
    ${day && !kept ? `// With the sun behind the camera a body reads flat, so the falloff
    // across it and down toward the feet is drawn a little deeper.
    vec2 gV2 = normalize(cameraPosition.xy - vGxW.xy + 1e-4), gS2 = normalize(uSunDir.xy + 1e-4);
    float gfront = smoothstep(0.1, 0.8, dot(gV2, gS2));
    float gturn = dot(gwn.xy, gS2 - gV2 * (0.8 * dot(gS2, gV2)));
    float gform = mix(1.0, mix(0.62, 1.08, smoothstep(-0.3, 0.5, gturn)), gfront)${ball ? "" : " * mix(0.86, 1.0, smoothstep(0.1, 1.3, vGxW.z))"};
    reflectedLight.directDiffuse *= gform * mix(1.0, gocc, 0.5);
    reflectedLight.directDiffuse *= uGxForm2.x;
    reflectedLight.indirectDiffuse *= uGxForm2.y;
    if (uGxForm.x > 0.0) {
      // Raking light: the lit side stands out and the far side falls away.
      float gkey = smoothstep(-0.15, 0.75, gnl);
      reflectedLight.directDiffuse *= mix(1.0, mix(0.8, 1.18, gkey), uGxForm.x);
      reflectedLight.indirectDiffuse *= mix(1.0, mix(0.78, 1.12, saturate(dot(gwn, normalize(vec3(gS2, 0.8))) * 0.7 + 0.4)), uGxForm.x * mix(0.4, 1.0, gxSun));
    }` : ""}
    float glit = gxSun * gxLiveV${keyK};
    float gcloth = ${o.cloth ? `saturate(${o.cloth})` : "smoothstep(0.3, 0.55, material.roughness)"};
    vec3 gsun = uSunCol * RECIPROCAL_PI * glit;
    float gedge = 1.0 - gnv, gedge3 = gedge * gedge * gedge;
    ${k(o.wrap) > 0 ? `// Cloth passes a little sunlight around the terminator.
    reflectedLight.directDiffuse += galb * gsun * (0.7 * gcloth${day ? " * uGxForm.w" : ""} * max(0.0, saturate((gnl + 0.5) / 1.5) - saturate(gnl)))${times(o.wrap)};` : ""}
    ${k(o.rim) > 0 ? `// A rim along the silhouette parts players from what is behind them.
    float grim = uGxTune.y${times(o.rim)};
    reflectedLight.directSpecular += gsun * grim * (0.35 + 0.65 * gcloth) * 0.8 * gedge3 * saturate(gnl + 0.35) * (0.25 + 0.75 * galb) * gocc;
    reflectedLight.indirectSpecular += uSkyAvg * (grim * 0.16 * gedge3 * gedge) * mix(0.5, 1.5, gup) * gocc * (0.5 + galb);` : ""} }`;
}
