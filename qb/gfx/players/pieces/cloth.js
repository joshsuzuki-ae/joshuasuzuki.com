// How cloth takes the light and the weather. See ../hooks.js for what a piece may do.
//
// Each cloth material is sorted into a fabric by its slot. The weave is
// projected from three sides in the rest pose, so it never stretches, and
// fades out before its cells get small enough to shimmer. Light on cloth
// is reshaped after the renderer has lit it: creases keep their color,
// highlights roll off, and a soft sheen in the cloth's own hue takes the
// place of a plastic gloss.
import { THREE } from "../../render/shared.js";
import { KIND, f, clamp } from "../util.js";
import { weaveMap, CELLS, SLOPE } from "./cloth/weave.js";

export const FABRIC = { other: 0, jersey: 1, trim: 2, pants: 3, sock: 4, sleeve: 5, towel: 6 };

// Which fabric a material of the pack is.
export function fabricOf(m) {
  if (!m) return FABRIC.other;
  const slot = String(m.slot || "");
  if (m.kind === KIND.arm) return FABRIC.sleeve;
  if (m.kind === KIND.jersey || slot === "jersey") return FABRIC.jersey;
  if (m.kind === KIND.sock || slot.startsWith("socks")) return FABRIC.sock;
  if (m.kind !== KIND.gear || !(m.cloth > 0)) return FABRIC.other;
  if (slot.startsWith("pants")) return FABRIC.pants;
  if (slot.startsWith("trim")) return FABRIC.trim;
  if (slot === "sleeves") return FABRIC.sleeve;
  if (slot === "towel") return FABRIC.towel;
  return FABRIC.other;
}

// Per fabric: roughness aimed at, share of the renderer's gloss kept,
// sheen, satin lobe, how much water it takes.
const LOOKS = {
  other: { rough: 0.7, gloss: 1.0, sheen: 0.8, satin: 0.0, soak: 0.8 },
  jersey: { rough: 0.8, gloss: 0.75, sheen: 1.0, satin: 0.0, soak: 1.0 },
  trim: { rough: 0.78, gloss: 0.75, sheen: 0.9, satin: 0.0, soak: 1.0 },
  pants: { rough: 0.54, gloss: 1.15, sheen: 0.9, satin: 1.0, soak: 0.85 },
  sock: { rough: 0.92, gloss: 0.35, sheen: 1.35, satin: 0.0, soak: 1.0 },
  sleeve: { rough: 0.66, gloss: 0.8, sheen: 0.9, satin: 0.3, soak: 0.9 },
  towel: { rough: 0.95, gloss: 0.3, sheen: 1.4, satin: 0.0, soak: 0.8 },
};
const ORDER = Object.keys(FABRIC).sort((a, b) => FABRIC[a] - FABRIC[b]);

const T = {
  cell: 0.0038, // yards across one cell of the mesh
  mesh: 0.3, // how far the mesh shades the color
  bump: 0.08, // how far it bends the normal
  grain: 0.14,
  ribs: 46,
  rib: 0.32,
  knee: 0.8, // exposed level where highlights start to roll off
  top: 1.6,
};

const v4 = (a) => `vec4(${a.map(f).join(", ")})`;

// The middle of the left shin, from the skeleton: (x, z) at the ankle and
// their change per yard upward.
function shinOf(head) {
  const B = (head && head.bones) || [], at = [];
  B.forEach((b, i) => { const p = b.parent >= 0 && at[b.parent] ? at[b.parent] : [0, 0, 0]; at[i] = (b.at || [0, 0, 0]).map((v, k) => v + p[k]); });
  const find = (n) => at[B.findIndex((b) => b.name === n)];
  const knee = find("calf_l"), ankle = find("foot_l");
  if (!knee || !ankle || knee[1] - ankle[1] < 0.1) return [0.25, 0.0, -0.12, -0.1];
  const dy = knee[1] - ankle[1];
  // The calf swells backward of the bone.
  return [ankle[0], ankle[2] - 0.01, (knee[0] - ankle[0]) / dy, (knee[2] - ankle[2]) / dy - 0.08, ankle[1]];
}

const kinds = (head) => {
  const list = ((head && head.mats) || []).map(fabricOf);
  if (!list.length) list.push(0);
  return `const int clothKinds[${list.length}] = int[${list.length}](${list.join(",")});`;
};

// The light's own scale on players, and how exposed the picture is.
function scene(c) {
  const L = c.light || {}, look = L.look || {}, wx = c.wx || {}, rig = L.rig;
  const rigged = L.version >= 2 && rig && rig.apply !== false;
  const key = rigged && rig.given && rig.key && Number.isFinite(rig.key.player) ? rig.key.player : 1;
  return { exposure: clamp(Number(look.exposure) || 0.75, 0.3, 2), key, late: !!(wx.lit && !wx.rigged), rigged };
}

const VARY = "varying vec4 vCloth;";

const fPars = (c) => {
  const S = scene(c), shin = shinOf(c.head);
  const tab = (k) => `const float cloth${k}[7] = float[7](${ORDER.map((n) => f(LOOKS[n][k])).join(",")});`;
  return `${VARY}
uniform sampler2D tCloth;
uniform vec4 uCloth; // xy: where this man's grain, damp and snow fall
${tab("rough")}${tab("gloss")}${tab("sheen")}${tab("satin")}${tab("soak")}
const vec4 clothShin = ${v4(shin.slice(0, 4))};
const float clothAnkle = ${f(shin[4] ?? 0.1)};
const float clothExp = ${f(S.exposure)};
float clothMax(vec3 c) { return max(c.r, max(c.g, c.b)); }
// Light bouncing inside a crease keeps the cloth's color.
vec3 clothDeep(float a, vec3 alb) {
  vec3 x = 2.0404 * alb - 0.3324, y = -4.7951 * alb + 0.6417, z = 2.7552 * alb + 0.6903;
  return max(vec3(a), ((a * x + y) * a + z) * a);
}
// How much of a pattern with n cells per pixel may show.
float clothSeen(float n) { return 1.0 - smoothstep(0.2, 0.42, n); }
// How much of light c is kept under a soft ceiling on its brightest channel.
float clothHold(vec3 c) {
  float m = clothMax(c) * clothExp, k = ${f(T.knee)}, r = ${f(T.top - T.knee)};
  if (m <= k) return 1.0;
  float o = m - k;
  return (k + o / (1.0 + o / r)) / m;
}`;
};

const fine = (c, was) => `${was}
int clothK = int(vCloth.w + 0.5);
vec3 clothN = normalize(vCloth.xyz + vec3(0.0, 1e-5, 0.0));
vec3 clothD0 = dFdx(vPlRest), clothD1 = dFdy(vPlRest);
vec3 clothQ0 = dFdx(-vViewPosition), clothQ1 = dFdy(-vViewPosition);
float clothL0 = length(clothD0), clothL1 = length(clothD1);
// Yards under one pixel, leaning on the longer side.
float clothPx = max(max(clothL0, clothL1) * 0.4, sqrt(clothL0 * clothL1));
vec3 clothTilt = vec3(0.0), clothWas = vec3(0.0);
vec2 clothIrr = vec2(0.0);
float clothH = 0.0, clothG = 0.0, clothG2 = 0.0, clothDamp = 0.0, clothSnow = 0.0, clothOwn = 0.0;
vec3 clothW = max(abs(clothN) - 0.3, 0.0);
clothW *= clothW; clothW *= clothW;
clothW /= max(clothW.x + clothW.y + clothW.z, 1e-6);
vec2 clothFlat = clothW.z >= max(clothW.x, clothW.y) ? vPlRest.xy : clothW.x >= clothW.y ? vPlRest.zy : vPlRest.xz;
vec2 clothF0 = clothW.z >= max(clothW.x, clothW.y) ? clothD0.xy : clothW.x >= clothW.y ? clothD0.zy : clothD0.xz;
vec2 clothF1 = clothW.z >= max(clothW.x, clothW.y) ? clothD1.xy : clothW.x >= clothW.y ? clothD1.zy : clothD1.xz;`;

const shade = (c) => `{
  float clothBase = clamp(plRough, 0.05, 1.0);
  if (clothK > 0 && plCloth > 0.0) {
    // Keep some of what the maps say about roughness.
    float aim = clothrough[clothK];
    float r = clamp(aim + (clothBase - (clothK == 3 ? 0.52 : clothK == 4 ? 0.88 : 0.72)) * 0.5, max(${f(c.K.clothMin)}, aim - 0.1), min(1.0, aim + 0.12));
    plC *= shade;
    plRough = mix(clothBase, r, plCloth);
    plRough = mix(plRough, 0.56, plInk * 0.6);
  } else {
    plC *= shade;
    plRough = mix(max(clothBase, 0.55), clothBase, 1.0 - step(0.5, plCloth));
    plRough *= mix(1.0, ${f(c.K.shell)}, plShell);
    plRough = mix(plRough, 0.52, plInk * 0.6);
  }
}`;

const SC = f(1 / (T.cell * CELLS));

const weave = () => `float plWeave = plCloth * (1.0 - 0.6 * plInk) * uPlQ.x;
if (clothK > 0 && plCloth > 0.0) {
  clothOwn = plCloth;
  if (uPlQ.x > 0.0) {
    // Loose grain along the run of the knit, seen from further off.
    vec2 gs = vec2(5.0, 2.2);
    vec2 gp = vPlRest.xy + vPlRest.z * vec2(0.8, 0.3);
    vec2 g0 = clothD0.xy + clothD0.z * vec2(0.8, 0.3), g1 = clothD1.xy + clothD1.z * vec2(0.8, 0.3);
    if (clothPx < 0.02) {
      clothG = (textureGrad(tCloth, gp * gs + uCloth.xy, g0 * gs, g1 * gs).a - 0.5) * (1.0 - smoothstep(0.008, 0.02, clothPx));
    }
    float open = plCloth * (1.0 - 0.7 * plInk);
    if (clothK <= 2) {
      float seen = clothSeen(clothPx / ${f(T.cell)});
      if (seen > 0.0) {
        vec3 p = vPlRest * ${SC}, a = clothD0 * ${SC}, b = clothD1 * ${SC};
        float h = 0.0; vec3 t = vec3(0.0);
        if (clothW.z > 0.01) { vec3 s = textureGrad(tCloth, p.xy, a.xy, b.xy).rgb - 0.5; h += s.z * clothW.z; t.xy += s.xy * clothW.z; }
        if (clothW.x > 0.01) { vec3 s = textureGrad(tCloth, p.zy + 0.37, a.zy, b.zy).rgb - 0.5; h += s.z * clothW.x; t.zy += s.xy * clothW.x; }
        if (clothW.y > 0.01) { vec3 s = textureGrad(tCloth, p.xz + 0.71, a.xz, b.xz).rgb - 0.5; h += s.z * clothW.y; t.xz += s.xy * clothW.y; }
        // The yoke over the pads is a closer knit than the body.
        float yoke = smoothstep(1.6, 1.7, vPlRest.y + 0.1 * clothN.y) * (1.0 - smoothstep(0.3, 0.4, abs(vPlRest.x)));
        float k = seen * open * (clothK == 2 ? 0.55 : 1.0) * mix(1.0, 0.6, yoke) * clamp(1.0 + clothG * 1.2, 0.6, 1.4);
        clothH = h * k;
        clothTilt = t * (${f(2 * SLOPE * T.bump)} * k);
      }
    } else if (clothK == 4) {
      // Ribs run up the shin.
      vec2 mid = clothShin.xy + clothShin.zw * (vPlRest.y - clothAnkle);
      vec2 q = vec2(abs(vPlRest.x), vPlRest.z) - mid;
      float rad = max(length(q), 0.02), ph = atan(q.y, q.x) * ${f(T.ribs)};
      float seen = clothSeen(clothPx * ${f(T.ribs / (2 * Math.PI))} / rad);
      float s = sin(ph), rib = s * (1.5 - 0.5 * s * s);
      float k = seen * open * smoothstep(0.1, 0.16, vPlRest.y);
      clothH = rib * 0.3 * k;
      vec2 tang = vec2(-q.y, q.x) / rad;
      tang.x *= sign(vPlRest.x);
      clothTilt.xz = tang * (cos(ph) * ${f(T.rib)} * k);
      // Courses of loops across each rib.
      float rows = vPlRest.y * ${f(1 / 0.004)};
      float near = clothSeen(clothPx / 0.004);
      clothH += 0.12 * sin(rows * 6.2832 + 1.5 * abs(s)) * near * open;
    } else {
      // A close twill on pants and sleeves, loops on a towel.
      float pitch = clothK == 6 ? 0.004 : 0.0028;
      float seen = clothSeen(clothPx / pitch);
      if (seen > 0.0) {
        vec2 q = clothFlat / pitch * 6.2832;
        float w = clothK == 6 ? sin(q.x) * sin(q.y) : sin(q.x + q.y * 0.5) * (0.7 + 0.3 * sin(q.y * 0.5));
        clothH = w * seen * open * (clothK == 6 ? 0.3 : 0.12);
      }
    }
    // Holes read darker on pale cloth; on dark cloth the yarn catches light.
    float depth = ${f(T.mesh)} * mix(1.05, 0.95, smoothstep(0.05, 0.5, clothMax(plC)));
    float grain = ${f(T.grain)} * (clothK == 3 ? 0.6 : clothK == 6 ? 1.6 : 1.0) * open;
    plC *= max(0.3, 1.0 + clothH * depth + clothG * grain);
    plRough = clamp(plRough - clothH * 0.12 + clothG * 0.12, 0.3, 1.0);
  }
} else {
  plC *= 1.0 + (fine.b - 0.6) * 0.09 * plWeave;
}`;

const height = () => `plLift + (clothK > 0 ? 0.0 : (fine.b - 0.5) * 0.00025 * plWeave)`;

// Carries the weave's slope from the rest pose onto the posed surface.
const normal = () => `if (clothOwn > 0.0 && dot(clothTilt, clothTilt) > 1e-8) {
  vec3 cr1 = cross(clothQ1, nonPerturbedNormal), cr2 = cross(nonPerturbedNormal, clothQ0);
  float cdet = dot(clothQ0, cr1);
  if (abs(cdet) > 1e-14) {
    vec3 cg = (dot(clothTilt, clothD0) * cr1 + dot(clothTilt, clothD1) * cr2) / cdet;
    cg -= normal * dot(cg, normal);
    cg *= min(1.0, 0.6 / max(length(cg), 1e-5));
    normal = normalize(normal - cg);
  }
}`;

const wet = () => `// Soaked cloth goes darker and richer, most where rain lands.
float plWet = wxWet * (0.75 + 0.25 * blot);
if (clothOwn > 0.0) {
  float cup = inverseTransformDirection(normalize(vNormal), viewMatrix).z;
  vec2 dp = (vPlRest.xy + vPlRest.z * vec2(0.75, 0.25)) * vec2(1.6, 0.8) + uCloth.yx;
  vec2 d0 = (clothD0.xy + clothD0.z * vec2(0.75, 0.25)) * vec2(1.6, 0.8), d1 = (clothD1.xy + clothD1.z * vec2(0.75, 0.25)) * vec2(1.6, 0.8);
  float patchy = textureGrad(tCloth, dp, d0, d1).a;
  float land = smoothstep(-0.5, 0.8, cup);
  clothDamp = saturate(wxWet * clothsoak[clothK] * (0.62 + 0.38 * land + (patchy - 0.5) * 0.9 + (blot - 0.5) * 0.3)) * clothOwn;
  plWet = clothDamp;
  float pale = smoothstep(0.3, 0.7, dot(plC, PL_W));
  vec3 rich = plC * plC / max(clothMax(plC), 0.05);
  plC = mix(plC, rich, 0.3 * clothDamp) * mix(1.0, mix(0.74, 0.8, pale), clothDamp);
  // Water sits in a broken film on the raised yarn.
  float film = smoothstep(0.35, 0.95, clothDamp);
  plRough = mix(plRough, min(plRough, clothK == 3 ? 0.4 : clothK == 4 || clothK == 6 ? 0.64 : 0.5), film * 0.8);
  clothG2 = film;
} else {
  plC = mix(plC, plC * plC / max(max(plC.r, max(plC.g, plC.b)), 0.05), 0.25 * plWet * plCloth) * mix(1.0, 0.78, plWet * plCloth);
  plRough = mix(plRough, min(plRough, 0.58), plWet * plCloth * 0.75);
}
plRough *= 1.0 - 0.3 * wxWet * plSkin;
plRough *= 1.0 - 0.2 * wxWet * plShell;`;

const snow = () => `// Flakes caught on shoulders and the crown of the helmet.
float up = smoothstep(0.68, 0.96, inverseTransformDirection(nonPerturbedNormal, viewMatrix).z) * max(plCloth, plShell);
vec2 fu = vPlRest.xz + vPlRest.y * vec2(0.7, -0.4);
float fl = texture2D(tPlFine, fu * 2.3).a * 0.6 + texture2D(tPlFine, fu * 9.0 + 0.3).a * 0.4;
float cov = up * (0.35 + 0.65 * smoothstep(0.4, 0.65, fl)) * mix(0.34, 0.22, plShell) * wxSnow;
if (clothOwn > 0.0) {
  // Mostly where it lands now, partly where it lay while he stood.
  float wz = inverseTransformDirection(nonPerturbedNormal, viewMatrix).z;
  float lie = mix(wz, clothN.y, 0.3);
  float bed = smoothstep(0.55, 0.95, lie + (fl - 0.5) * 0.4);
  bed *= smoothstep(0.55, 0.85, plOcc) * mix(0.5, 1.0, smoothstep(0.9, 1.3, vPlRest.y));
  if (bed > 0.0) {
    float drift = smoothstep(0.4, 0.7, fl);
    float far = bed * (0.14 + 0.26 * drift);
    float near = 1.0 - smoothstep(0.002, 0.008, clothPx);
    float close = far;
    if (near > 0.0) {
      vec2 sp = clothFlat + uCloth.xy;
      float big = textureGrad(tCloth, sp * 7.0, clothF0 * 7.0, clothF1 * 7.0).a;
      float small = textureGrad(tCloth, sp * 17.0 + 0.5, clothF0 * 17.0, clothF1 * 17.0).a;
      float thr = mix(0.86, 0.64, bed * (0.4 + 0.6 * drift));
      float flakes = max(smoothstep(thr, thr + 0.12, big) * 0.6, smoothstep(thr - 0.04, thr + 0.08, small) * 0.55);
      close = saturate(far * 0.6 + flakes * bed);
    }
    clothSnow = mix(far, close, near) * wxSnow * clothOwn;
    cov = clothSnow;
    normal = normalize(mix(normal, nonPerturbedNormal, clothSnow * 0.5));
  } else cov = 0.0;
}
diffuseColor.rgb = mix(diffuseColor.rgb, WX_SNOW_COLOR, cov);
roughnessFactor = mix(roughnessFactor, 0.8, cov);
metalnessFactor *= 1.0 - cov;`;

// The original response, for everything that is not one of our fabrics.
const lightBase = (c) => `if (clothOwn <= 0.0) {
  // Helmet, skin and hard gear keep the response they had.
  reflectedLight.directDiffuse *= mix(1.0, plOcc, 0.6) * mix(1.0, 0.8, plCloth);
  reflectedLight.directSpecular *= mix(1.0, 0.45, plCloth) * mix(1.0, plOcc, 0.5);
  reflectedLight.indirectSpecular *= mix(mix(1.0, 0.45, plCloth), ${f(c.K.gloss)}, plShell);
} else {
  vec3 ca = material.diffuseContribution;
  float cmax = max(clothMax(ca), 0.004);
  // Light arriving here, read off the brightest channel.
  vec3 pick = step(vec3(cmax - 1e-4), ca); pick /= max(pick.x + pick.y + pick.z, 1.0);
  float irrD = dot(reflectedLight.directDiffuse, pick) / cmax;
  float irrI = dot(reflectedLight.indirectDiffuse, pick) / cmax;
  clothIrr = vec2(min(irrD, 4.0), min(irrI, 3.0));
  float crease = mix(1.0, plOcc, ${f(c.K.creases)});
  vec3 deep = clothDeep(crease, saturate(ca));
  float dry = 1.0 - clothSnow;
  // Sun on cloth: a touch more turn across the form.
  float nl = dot(gwn, uSunDir);
  float turnK = mix(1.0, mix(0.86, 1.06, smoothstep(0.0, 0.9, nl)), (1.0 - wxOvercast) * (1.0 - wxNight));
  // Folds keep their relief once the gloss is gone.
  float relief = clamp(1.0 + 0.9 * (nl - dot(gwn0, uSunDir)), 0.8, 1.15);
  float lift = clamp(1.0 + 0.8 * (gwn.z - gwn0.z), 0.82, 1.12);
  vec3 dd = reflectedLight.directDiffuse * deep * (${f(c.K.sun)} * turnK * relief);
  // Fill is held back a little in full sun and toward the silhouette.
  float form = mix(0.82, 1.04, smoothstep(0.0, 0.8, kv));
  vec3 id = reflectedLight.indirectDiffuse * form * lift * mix(1.0, 0.9, saturate(irrD) * (1.0 - wxOvercast));
  // Roll highlights off.
  vec3 sum = dd + id;
  float hold = clothHold(sum);
  // A little of what is held back spills over, so strong colors stay natural.
  dd += vec3(clothMax(sum - sum * hold) * 0.06) / hold;
  reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse * mix(1.0, plOcc, 0.6), dd * hold, clothOwn);
  reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, id * hold, clothOwn);

  float gloss = ${f(c.K.spec)} * clothgloss[clothK] * dry;
  gloss = mix(gloss, gloss * 1.2, plInk);
  float dark = 1.0 - smoothstep(0.02, 0.2, cmax);
  // On dark cloth the fibers' own reflection is most of what shows.
  gloss = mix(gloss, max(gloss, 0.42), dark);
  gloss += clothG2 * 0.4;
  vec3 hue = ca / cmax;
  // Synthetic fibers tint what they reflect.
  vec3 tint = mix(vec3(1.0), mix(vec3(1.0), hue, 0.4 * (1.0 - 0.8 * dark)), dry * (1.0 - clothG2 * 0.7));
  vec3 ds = reflectedLight.directSpecular * mix(1.0, plOcc, 0.5);
  vec3 is = reflectedLight.indirectSpecular;
  reflectedLight.directSpecular = mix(ds, ds * tint * gloss, clothOwn);
  reflectedLight.indirectSpecular = mix(is, is * tint * gloss, clothOwn);
}`;

const sheen = (c) => `if (clothOwn <= 0.0) {
  float lit = min(dot(reflectedLight.directDiffuse + 1.6 * reflectedLight.indirectDiffuse, PL_W) / max(dot(alb, PL_W), 0.01), 2.5);
  reflectedLight.indirectDiffuse += plCloth * 0.3 * pow(1.0 - kv, 3.0) * lit * (mix(alb, vec3(dot(alb, PL_W)), 0.25) + 0.03);
} else {
  float cmax = max(clothMax(alb), 0.004);
  vec3 hue = alb / cmax;
  float e = 1.0 - kv;
  float occ = mix(0.3, 1.0, plOcc);
  vec3 L = (viewMatrix * vec4(uSunDir, 0.0)).xyz;
  float nl = dot(normal, L);
  vec3 key = uSunCol / max(clothMax(uSunCol), 1e-4);
  vec3 sky = uSkyAvg / max(clothMax(uSkyAvg), 1e-4);
  // Fuzz at grazing angles, in a paler shade of the cloth.
  vec3 fuzz = mix(alb, mix(hue, vec3(1.0), 0.5 * (1.0 - smoothstep(0.02, 0.2, cmax))) * max(cmax, 0.1), 0.35) * 0.8 + 0.025;
  float amt = ${f(c.K.sheen)} * clothsheen[clothK] * clothOwn * occ * (1.0 - 0.6 * clothG2) * (1.0 - 0.5 * plInk);
  amt *= 1.0 + clothH * 0.8 + clothG * 0.8;
  float lobe = e * e * (0.35 + 0.65 * e);
  float toward = saturate(nl * 0.7 + 0.3);
  float back = saturate(0.5 - 0.5 * dot(L, geometryViewDir));
  float keyI = max(clothIrr.x, clothMax(uSunCol) * 0.3183 * gxSun * ${f(scene(c).key)} * toward * 0.6);
  reflectedLight.directDiffuse += fuzz * key * (amt * lobe * keyI * (0.7 + 0.8 * back));
  reflectedLight.indirectDiffuse += fuzz * mix(vec3(1.0), sky, 0.5) * (amt * lobe * clothIrr.y * 0.9);
  // A broad satin lobe on tight stretch cloth.
  float sat = clothsatin[clothK] * clothOwn * occ * (1.0 - clothSnow);
  if (sat > 0.0) {
    vec3 H = normalize(L + geometryViewDir);
    float nh = saturate(dot(normal, H));
    float g = nh * nh; g *= g; g *= g;
    reflectedLight.directSpecular += key * mix(vec3(1.0), hue, 0.6) * (sat * g * clothIrr.x * mix(0.02, 0.06, smoothstep(0.02, 0.4, cmax)));
  }
  // Dark cloth scatters a little off its fibers, so folds still read.
  float dark = (1.0 - smoothstep(0.01, 0.1, cmax)) * clothOwn * (1.0 - clothSnow);
  vec3 fiber = mix(vec3(1.0), hue, 0.25) * dark;
  reflectedLight.directDiffuse += fiber * key * (clothIrr.x * 0.012 * (0.6 + 0.8 * e));
  reflectedLight.indirectDiffuse += fiber * mix(vec3(1.0), sky, 0.4) * (clothIrr.y * 0.006 * (0.7 + 0.6 * e));
}`;

const wetLight = () => `if (clothOwn <= 0.0) {
  reflectedLight.indirectSpecular *= 1.0 + 0.3 * plCloth * wxWet;
} else if (clothG2 > 0.0) {
  vec3 V = normalize(cameraPosition - vGxW);
  vec3 R = reflect(-V, gwn);
  float e = 1.0 - saturate(dot(gwn, V));
  float F = 0.025 + 0.32 * e * e * e * e;
  float open = mix(0.3, 1.0, plOcc) * smoothstep(-0.2, 0.5, gwn.z);
  reflectedLight.indirectSpecular += wxReflect(vGxW, R, 0.45) * (F * open * clothG2 * 0.9);
}`;

// Without a rig the other floodlights arrive after our response.
const lit = (c) => (scene(c).late ? `if (clothOwn > 0.0) {
  vec3 ca = material.diffuseContribution;
  float cmax = max(clothMax(ca), 0.004);
  vec3 tint = mix(vec3(1.0), ca / cmax, 0.4 * smoothstep(0.02, 0.2, cmax) * (1.0 - clothG2 * 0.7));
  float gloss = min(1.0, 0.7 * clothgloss[clothK] + clothG2 * 0.4);
  reflectedLight.directSpecular = clothWas + max(reflectedLight.directSpecular - clothWas, 0.0) * mix(vec3(1.0), tint * gloss, clothOwn);
}` : "");

export default {
  name: "cloth",
  tune: { sun: 0.86, creases: 0.7, spec: 0.45, clothMin: 0.42, sheen: 0.3 },
  maps: () => ({ cloth: weaveMap() }),
  shared: (c) => ({ tCloth: { value: (c.maps && c.maps.cloth) || null } }),
  uniforms: () => ({ uCloth: { value: new THREE.Vector4() } }),
  look(L, c) {
    L.cloth = { x: c.roll(9103), y: c.roll(9107) };
  },
  squad: () => ({
    make(me) {
      const w = me.look && me.look.cloth;
      if (w && me.u && me.u.uCloth) me.u.uCloth.value.set(w.x, w.y, 0, 0);
    },
  }),
  blocks: { fine, shade, weave, height, wet, snow, lightBase, sheen, wetLight },
  add: {
    vPars: (c) => `${VARY}\n${kinds(c.head)}`,
    vMain: "vCloth = vec4(normal, float(clothKinds[int(aInfo.x + 0.5)]));",
    fPars,
    normal,
    light: (c) => (scene(c).late ? "clothWas = reflectedLight.directSpecular * wxFalloff(vGxW.xy);" : ""),
    lit,
  },
};
