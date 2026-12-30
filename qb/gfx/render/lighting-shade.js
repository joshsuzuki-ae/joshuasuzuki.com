// What shade() adds to a standard material once three.js has lit it:
// bounce off the turf and around the bowl, shaping and fill for players,
// and whatever the look's rig asks for.
import { CENTER_X, MID_Y } from "./shared.js";
import { glf, glv, baseTag } from "./lighting-rig.js";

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
export const SHADE_PARS = /* glsl */ `
uniform vec4 uGxTune;
// Occlusion that keeps some of the light bouncing inside the crease.
vec3 gxMulti(float a, vec3 alb) {
  vec3 x = 2.0404 * alb - 0.3324, y = -4.7951 * alb + 0.6417, z = 2.7552 * alb + 0.6903;
  return max(vec3(a), ((a * x + y) * a + z) * a);
}
`;
const MID = `vec2(${glf(CENTER_X)}, ${glf(MID_Y)})`;
const k = (v) => (Number.isFinite(v) ? Math.max(0, v) : 1);
const times = (v) => (k(v) === 1 ? "" : ` * ${glf(k(v))}`);

// Extra declarations for a rig with banks.
export function bankPars(rig) {
  if (!rig.apply || !rig.banks.length) return "";
  return /* glsl */ `
void gxBanks(vec3 w, vec3 N, vec3 V, vec3 alb, vec3 f0, float rough, float k, float rim, inout vec3 dif, inout vec3 spe) {
  float nv = saturate(dot(N, V)), edge = 1.0 - nv, a = max(rough * rough, 0.03);
  vec3 F = f0 * 0.8 + 0.5 * (edge * edge * edge * edge * edge);
  for (int i = 0; i < GX_BANKS; i++) {
    vec3 D = gxBankDir(i, w), c = gxBankCol(i, w) * (0.3183 * k);
    float nl = dot(N, D), nh = saturate(dot(N, normalize(D + V)));
    dif += alb * c * saturate((nl + 0.15) / 1.15);
    float t = 1.0 / (nh * nh * (a * a - 1.0) + 1.0);
    spe += c * F * (min(a * a * t * t, 60.0) * saturate(nl * 4.0));
    spe += c * (0.12 + 0.88 * alb) * (pow(edge, 3.5) * saturate(nl * 1.4) * saturate(0.3 - dot(D, V)) * rim);
  }
}
`;
}

// Scale on the key light before three.js applies it.
export function keyGlsl(rig, role, o = {}) {
  if (!rig.apply) return "";
  const parts = [];
  if (rig.given) parts.push(`${glf(rig.key[role])} / uGxRMix.z`);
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
  if (role === "stands" && rig.stadiumShadow) out.push(`// Shade in the stands keeps its detail.
    { float gshade = 1.0 - gxSun * saturate(dot(gwn, uSunDir) * 3.0);
      vec2 gin = normalize(${MID} - vGxW.xy + 1e-3);
      float gopen = 0.6 + 0.4 * saturate(dot(gwn.xy, gin) + 0.5 * gwn.z);
      reflectedLight.indirectDiffuse += material.diffuseContribution * mix(uSkyAvg, vec3(dot(uSkyAvg, vec3(0.3, 0.6, 0.1))), 0.45) * (uGxTune.z * gshade * gopen); }`);
  out.push(`reflectedLight.indirectDiffuse *= gxMulti(saturate(gxAo), saturate(diffuseColor.rgb));
        reflectedLight.indirectSpecular *= mix(1.0, gxAo, 0.8);`);

  const occ = o.occ ? `saturate(${o.occ})` : body ? "mix(0.45, 1.0, gxAo)" : "mix(0.3, 1.0, gxAo)";
  out.push(`float gxOcc = ${occ};`);

  if (rig.overcast > 0 && role !== "screen") {
    const ov = rig.overcast, w = 0.5 * ov;
    out.push(`{ // Cloud spreads the key light and shapes everything from above.
      float gnl = dot(gwn, uSunDir);
      reflectedLight.directDiffuse += material.diffuseContribution * uSunCol * RECIPROCAL_PI * gxSun * gxLiveV${keyK} * max(0.0, saturate((gnl + ${glf(w)}) / ${glf(1 + w)}) - saturate(gnl)) * gxOcc${times(o.wrap)};
      float gup = saturate(gwn.z * 0.5 + 0.5);
      reflectedLight.indirectDiffuse *= mix(1.0, mix(${body ? "0.8" : "0.86"}, 1.12, gup)${role === "stands" || role === "field" ? "" : " * mix(0.85, 1.0, smoothstep(0.0, 1.0, vGxW.z))"}, ${glf(ov)}); }`);
  }

  if (body) out.push(playerGlsl(o, role, tag, keyK, !rig.given));
  if (body && rig.lift) out.push(`reflectedLight.indirectDiffuse += (material.diffuseContribution * 0.5 + 0.006) * ${glv(rig.lift)};`);

  const fl = o.ownFloods || (tag === "eyes" && !o.asked && o.flood === undefined) ? 0 : k(o.flood);
  if (fl > 0 && rig.banks.length && rig.floods[role] > 0) {
    const rim = body ? 1.4 * rig.floods.rim * k(o.rim) : 0;
    out.push(`{ vec3 gd = vec3(0.0), gs = vec3(0.0);
      gxBanks(vGxW, gwn, normalize(cameraPosition - vGxW), material.diffuseContribution, material.specularColorBlended, material.roughness, gxOcc * ${glf(fl * rig.floods[role])}, ${glf(rim)}, gd, gs);
      reflectedLight.directDiffuse += gd; reflectedLight.directSpecular += gs${times(o.gloss)}; }`);
  }
  if (fl > 0 && role === "stands" && rig.floods.spill.some((c) => c > 0)) {
    // The older shell takes its occlusion out afterwards, in o.light.
    const seen = o.occ ? "gxOcc" : tag === "shell" && o.weather !== "own" ? "1.0" : "(0.25 + 0.75 * gxAo)";
    out.push(`reflectedLight.indirectDiffuse += diffuseColor.rgb * gxSpill(vGxW, gwn) * ${seen}${times(o.flood)};`);
  }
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
    vec3 gF = normalize(vec3(gV.xy * 0.6 + gside * 0.8, 0.5));
    float gfk = saturate(dot(gwn, gF) * 0.65 + 0.35);
    vec3 gfill = mix(uSkyAvg, vec3(dot(uSkyAvg, vec3(0.3, 0.6, 0.1))), 0.35);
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
    float gshape = mix(0.5, 1.2, gup)${ball ? "" : " * mix(0.68, 1.0, smoothstep(0.0, 1.4, vGxW.z))"};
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
    reflectedLight.directDiffuse *= gform * mix(1.0, gocc, 0.5);` : ""}
    float glit = gxSun * gxLiveV${keyK};
    float gcloth = ${o.cloth ? `saturate(${o.cloth})` : "smoothstep(0.3, 0.55, material.roughness)"};
    vec3 gsun = uSunCol * RECIPROCAL_PI * glit;
    float gedge = 1.0 - gnv, gedge3 = gedge * gedge * gedge;
    ${k(o.wrap) > 0 ? `// Cloth passes a little sunlight around the terminator.
    reflectedLight.directDiffuse += galb * gsun * (0.7 * gcloth * max(0.0, saturate((gnl + 0.5) / 1.5) - saturate(gnl)))${times(o.wrap)};` : ""}
    ${k(o.rim) > 0 ? `// A rim along the silhouette parts players from what is behind them.
    float grim = uGxTune.y${times(o.rim)};
    reflectedLight.directSpecular += gsun * grim * (0.35 + 0.65 * gcloth) * 0.8 * gedge3 * saturate(gnl + 0.35) * (0.25 + 0.75 * galb) * gocc;
    reflectedLight.indirectSpecular += uSkyAvg * (grim * 0.16 * gedge3 * gedge) * mix(0.5, 1.5, gup) * gocc * (0.5 + galb);` : ""} }`;
}

// For a field that lights itself and knows nothing of the rig: the pool
// and the cross shadows go over its finished color.
export function fieldPost(rig, o, share) {
  if (!rig.apply || o.ownFloods || o.body === undefined) return "";
  const parts = [];
  if (rig.pool > 0) parts.push(`outgoingLight *= mix(1.0, gxPool(vGxW.xy), 0.8);`);
  if (rig.floods.shadows > 0 && share > 0) parts.push(`outgoingLight *= 1.0 - ${glf((0.8 * share) / (1 + share))} * gxCross(vGxW.xy);`);
  return parts.join("\n");
}
