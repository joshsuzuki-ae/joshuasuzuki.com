// How cloth takes the light and the weather. See ../hooks.js for what a piece may do.
//
// Each cloth material is sorted into a fabric by its slot. The weave is
// projected in the rest pose, so it never stretches, and fades out before
// its cells get small enough to shimmer. Light on cloth
// is reshaped after the renderer has lit it: creases keep their color,
// highlights roll off, and a soft sheen in the cloth's own hue takes the
// place of a plastic gloss.
//
// Every pixel of a player pays for this code, so little is carried from
// one stage to the next and each look compiles only what it uses.
import { KIND, f, clamp } from "../util.js";
import { weaveMap, CELLS } from "./cloth/weave.js";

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

// The code each fabric travels to the shader as, in vCloth.w. Ordered so
// that one comparison picks out the matte knits and one the satin pants.
const CODE = { other: 0, sock: 1, towel: 2, jersey: 3, trim: 3, sleeve: 4, pants: 5 };
// Added to the code of materials whose own blocks read `fine` or `blot`.
const READS = 8;
const reads = (m) => !!m && (m.kind === KIND.skin || m.kind === KIND.arm || m.gearKit === 40 || m.gearKit === 42);

const T = {
  cell: 0.0038, // yards across one cell of the mesh
  mesh: 0.36, // how far the mesh shades the color
  bump: 0.1, // how far it bends the normal
  ribs: 46,
  rib: 0.36,
  knee: 0.8, // exposed level where highlights start to roll off
  top: 1.6,
};
const f6 = (v) => Number(v).toFixed(6);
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
  const list = ((head && head.mats) || []).map((m) => CODE[Object.keys(FABRIC)[fabricOf(m)]] + (reads(m) ? READS : 0));
  if (!list.length) list.push(0);
  return `const int clothKinds[${list.length}] = int[${list.length}](${list.join(",")});`;
};

// The light's own scale on players, and how exposed the picture is.
function scene(c) {
  const L = c.light || {}, look = L.look || {}, wx = c.wx || {}, rig = L.rig;
  const rigged = L.version >= 2 && rig && rig.apply !== false;
  const key = rigged && rig.given && rig.key && Number.isFinite(rig.key.player) ? rig.key.player : 1;
  const over = clamp(Number(wx.overcast) || 0, 0, 1), night = clamp(Number(wx.night) || 0, 0, 1);
  return {
    exposure: clamp(Number(look.exposure) || 0.75, 0.3, 2), key, late: !!(wx.lit && !wx.rigged),
    wet: wx.wet > 0, snow: wx.snow > 0, clear: (1 - over) * (1 - night), open: 1 - over,
    glint: Math.max(0, ...(wx.banks || []).map((b) => b.glint || 0)),
  };
}

const VARY = "varying vec4 vCloth;";
const MATTE = "clothK < 2.5", SATIN = "clothK > 4.5";
// Where this man's damp and snow fall.
const SEED = "uPlNum.xy * vec2(0.371, 0.613)";

const fPars = (c) => {
  const shin = shinOf(c.head);
  return `${VARY}
uniform sampler2D tCloth;
const vec4 clothShin = ${v4(shin.slice(0, 4))};
const float clothAnkle = ${f(shin[4] ?? 0.1)};
float clothMax(vec3 c) { return max(c.r, max(c.g, c.b)); }`;
};

// Only skin, arms, towels and elbow sleeves read the shared detail.
const fine = () => `vec3 clothN = vCloth.xyz;
float clothK = vCloth.w;
// Yards under one pixel.
float clothPx = max(length(fwidth(vPlRest)) * 0.65, 1e-5);
vec4 fine = vec4(0.5);
float blot = 0.5;
if (clothK > 7.5) {
  clothK -= 8.0;
  if (uPlQ.x > 0.0) {
    vec2 fq = vPlRest.xy + vPlRest.z * vec2(0.6, 0.45);
    float lod = log2(clothPx * 256.0);
    fine = textureLod(tPlFine, fq * 38.0, lod + 5.248);
    blot = textureLod(tPlFine, fq * 1.7, lod + 0.766).a;
  }
}`;

const shade = (c) => `plC *= shade;
plRough = clamp(plRough, 0.05, 1.0);
if (clothK > 0.5) {
  // Keep some of what the maps say about roughness.
  vec2 aim = ${MATTE} ? vec2(0.92, 0.88) : ${SATIN} ? vec2(0.54, 0.52) : clothK > 3.5 ? vec2(0.66, 0.72) : vec2(0.8, 0.72);
  plRough = mix(aim.x + clamp((plRough - aim.y) * 0.5, -0.1, 0.12), 0.56, plInk * 0.6);
} else {
  plRough = mix(max(plRough, 0.55), plRough, 1.0 - step(0.5, plCloth));
  plRough *= mix(1.0, ${f(c.K.shell)}, plShell);
  plRough = mix(plRough, 0.52, plInk * 0.6);
}`;

const SC = 1 / (T.cell * CELLS);
const seen = (pitch) => `saturate((${f6(0.42 * pitch)} - clothPx) * ${f(1 / (0.22 * pitch))})`;
const RIB = (2 * Math.PI * 0.065) / T.ribs;

// Close up only: the jersey's mesh and the ribs of socks.
const weave = () => `if (uPlQ.x > 0.0 && clothPx < ${f6(0.42 * RIB)} && clothK > 0.5 && clothK < 3.5) {
  if (clothK > 2.5) {
    float seen = ${seen(T.cell)} * (1.0 - 0.7 * plInk);
    if (seen > 0.0) {
      vec3 w = abs(clothN);
      vec2 q = w.z >= max(w.x, w.y) ? vPlRest.xy : w.x >= w.y ? vPlRest.zy : vPlRest.xz;
      float h = (textureLod(tCloth, q * ${f(SC)}, log2(clothPx * ${f(SC * 256)})).b - 0.5) * seen;
      plC *= 1.0 + h * ${f(T.mesh)};
      plLift += h * ${f6(T.cell * T.bump)};
    }
  } else if (clothK < 1.5) {
    vec2 q = vec2(abs(vPlRest.x), vPlRest.z) - clothShin.xy - clothShin.zw * (vPlRest.y - clothAnkle);
    float rib = sin(atan(q.y, q.x + 1e-5) * ${f(T.ribs)}) * ${seen(RIB)} * saturate((vPlRest.y - 0.1) * 16.0);
    plC *= 1.0 + rib * ${f(0.3 * T.mesh)};
    plLift += rib * ${f6((T.rib * 0.065) / T.ribs)};
  }
}`;

const wet = (c) => !scene(c).wet ? "" : `if (plCloth > 0.0) {
  // Soaked cloth goes darker and richer, most where rain lands.
  float up = inverseTransformDirection(vNormal, viewMatrix).z;
  vec2 q = (vPlRest.xy + vPlRest.z * vec2(0.75, 0.25)) * vec2(1.6, 0.8) + ${SEED};
  float damp = saturate(wxWet * (0.6 + 0.38 * saturate(up * 0.77 + 0.385) + (textureLod(tCloth, q, log2(clothPx * 300.0)).a - 0.5) * 0.95)) * plCloth;
  vec3 rich = plC * plC / max(clothMax(plC), 0.05);
  plC = mix(plC, rich, 0.3 * damp) * (1.0 - (0.26 - 0.06 * saturate(dot(plC, PL_W) * 2.5 - 0.75)) * damp);
  // Water sits in a broken film on the raised yarn.
  float film = smoothstep(0.35, 0.95, damp);
  plRough = mix(plRough, min(plRough, ${MATTE} ? 0.64 : ${SATIN} ? 0.4 : 0.5), film * 0.8);
}
plRough *= 1.0 - 0.3 * wxWet * plSkin;
plRough *= 1.0 - 0.2 * wxWet * plShell;`;

const snow = (c) => !scene(c).snow ? "" : `// Flakes caught on shoulders and the crown of the helmet.
float wz = inverseTransformDirection(nonPerturbedNormal, viewMatrix).z;
float lie = mix(wz, clothN.y, 0.3 * plCloth);
float on = max(plCloth, plShell);
if (lie > 0.42 && on > 0.0) {
  vec2 fu = vPlRest.xz + vPlRest.y * vec2(0.7, -0.4) + ${SEED};
  float lod = log2(clothPx * 256.0);
  float fl = (textureLod(tPlFine, fu * 3.0, lod + 1.585).a - 0.5) * 0.75 + 0.5;
  float drift = smoothstep(0.4, 0.68, fl);
  float cov;
  if (plCloth > 0.0) {
    float bed = smoothstep(0.55, 0.95, lie + (fl - 0.5) * 0.4) * smoothstep(0.55, 0.85, plOcc) * mix(0.5, 1.0, saturate((vPlRest.y - 0.9) * 2.5));
    cov = bed * (0.17 + 0.28 * drift);
    float near = saturate((0.008 - clothPx) * 166.0);
    if (near > 0.0 && bed > 0.0) {
      float thr = mix(0.86, 0.64, bed * (0.4 + 0.6 * drift));
      vec2 sq = vPlRest.xz + vPlRest.y * vec2(0.35, -0.25) + ${SEED};
      float flakes = smoothstep(thr - 0.16, thr + 0.02, textureLod(tCloth, sq * 12.0, lod + 3.585).a) * 0.85;
      cov = mix(cov, saturate(cov * 0.8 + flakes * bed), near);
    }
    cov *= wxSnow * plCloth;
    normal = normalize(mix(normal, nonPerturbedNormal, cov * 0.5));
  } else cov = smoothstep(0.68, 0.96, wz) * plShell * (0.35 + 0.65 * drift) * 0.22 * wxSnow;
  diffuseColor.rgb = mix(diffuseColor.rgb, WX_SNOW_COLOR, cov);
  roughnessFactor = mix(roughnessFactor, 0.8, cov);
  metalnessFactor *= 1.0 - cov;
}`;

// Helmet, skin and hard gear keep the response they had.
const lightBase = (c) => `reflectedLight.directSpecular *= mix(1.0, plOcc, 0.5);
if (plCloth <= 0.0) {
  reflectedLight.directDiffuse *= mix(1.0, plOcc, 0.6);
  reflectedLight.indirectSpecular *= mix(1.0, ${f(c.K.gloss)}, plShell);
}`;

// All of cloth's response to light, in one place.
const sheen = (c) => {
  const S = scene(c), K = c.K, knee = T.knee / S.exposure, r = (T.top - T.knee) / S.exposure;
  const sun = S.clear > 0;
  const gloss = (k) => f(K.spec * k);
  return `float cmax = max(clothMax(alb), 0.004), inv = 1.0 / cmax;
    vec3 D = reflectedLight.directDiffuse, I = reflectedLight.indirectDiffuse;
    float irrD = min(clothMax(D) * inv, 4.0), irrI = min(clothMax(I) * inv, 3.0);
    vec3 bend = gwn - gwn0;
    float nl = dot(gwn, uSunDir);
    // Sun on cloth: a touch more turn, and folds keep their relief.
    float dk = ${f(K.sun)} * clamp(1.0 + 0.9 * dot(bend, uSunDir), 0.8, 1.15)${sun ? ` * mix(${f(1 - 0.14 * S.clear)}, ${f(1 + 0.06 * S.clear)}, saturate(nl * 1.11))` : ""};
    float ik = (0.82 + 0.22 * saturate(kv * 1.25)) * clamp(1.0 + 0.8 * bend.z, 0.82, 1.12)${S.open > 0 ? ` * (1.0 - ${f(0.1 * S.open)} * saturate(irrD))` : ""};
    // Light bouncing inside a crease keeps the cloth's color.
    vec3 deep = 1.0 - (${f(K.creases)} * (1.0 - plOcc)) * saturate(1.1 - 0.95 * alb);
    vec3 dd = D * deep * dk;
    I *= ik;
    // Roll highlights off. A little of what is held back spills over.
    float m = clothMax(dd + I) + 1e-4, o = max(m - ${f(knee)}, 0.0);
    float held = o * o / (o + ${f(r)}), hold = 1.0 - held / m;
    // x: gloss kept, y: sheen.
    vec2 fab = ${MATTE} ? vec2(${gloss(0.35)}, ${f(K.sheen * 1.35)}) : ${SATIN} ? vec2(${gloss(1.15)}, ${f(K.sheen * 0.9)}) : vec2(${gloss(0.75)}, ${f(K.sheen)});
    float e = 1.0 - kv, dark = saturate(1.1 - cmax * 5.5);
    // Fuzz at grazing angles.
    float fuzz = fab.y * e * e * (0.35 + 0.65 * e) * (0.3 + 0.7 * plOcc) * (1.0 - 0.5 * plInk)${S.wet ? " * 0.65" : ""};
    float sunMax = max(clothMax(uSunCol), 1e-4);
    ${sun ? `float keyI = max(irrD, sunMax * ${f(0.3183 * 0.6 * S.key)} * gxSun * saturate(nl * 0.7 + 0.3));` : "float keyI = irrD;"}
    float sD = fuzz * 1.1, sI = fuzz * 0.9;
    // Dark cloth scatters a little off its fibers, so folds still read.
    float fiber = saturate(1.05 - cmax * 11.0);
    float gD = sD * (0.025 + 0.02 * fiber) + fiber * (0.0072 + 0.0096 * e), gI = sI * (0.025 + 0.02 * fiber) + fiber * (0.0042 + 0.0036 * e);
    // Both take the hue of the light that feeds them.
    vec3 keyHue = uSunCol / sunMax, skyHue = 0.55 + 0.45 * uSkyAvg / max(clothMax(uSkyAvg), 1e-4);
    vec3 addD = (alb * (0.8 * sD) + gD) * keyHue * keyI;
    vec3 addI = reflectedLight.indirectDiffuse * (0.8 * sI) + skyHue * (gI * irrI);
    reflectedLight.directDiffuse = mix(D * mix(1.0, plOcc, 0.6), dd * hold + addD + held * 0.06, plCloth);
    reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, I * hold + addI, plCloth);
    // Synthetic fibers tint what they reflect.
    vec3 g = max(fab.x * (0.6 + 0.4 * alb * inv), vec3(0.42 * dark))${S.wet ? " + 0.27" : ""};
    g = mix(vec3(1.0), g, plCloth);
    ${S.late ? "" : `reflectedLight.directSpecular *= g * (${SATIN} ? 1.6 : 1.0);`}
    reflectedLight.indirectSpecular *= g;`;
};

const wetLight = (c) => {
  const S = scene(c);
  if (!S.wet) return "";
  return `if (plCloth > 0.0 && gwn.z > -0.2) {
  vec3 V = normalize(cameraPosition - vGxW);
  vec3 R = reflect(-V, gwn);
  float e = 1.0 - saturate(dot(gwn, V)); e *= e;
  vec3 env = mix(uWxMirrorLo.rgb, uWxMirrorHi.rgb, smoothstep(0.05, 0.4, R.z));${S.glint > 0 ? `
  // The floodlights, drawn out into streaks.
  vec2 a = normalize(R.xy + 1e-5);
  float side = abs(abs(a.x) - abs(a.y) * 1.6) * 0.53, up = R.z - 0.7;
  env += ${f(S.glint)} * exp(-side * side * 38.0 - up * up * 3.8);` : ""}
  reflectedLight.indirectSpecular += env * ((0.0225 + 0.288 * e * e) * (0.3 + 0.7 * plOcc) * saturate(gwn.z * 1.43 + 0.286) * saturate(gwn.z + 0.75) * wxWet * plCloth);
}`;
};

// Without a rig the other floodlights arrive after our response.
const lit = (c) => (scene(c).late ? `if (plCloth > 0.0) reflectedLight.directSpecular *= mix(1.0, ${f(c.K.spec * 1.1)}${scene(c).wet ? " + 0.25" : ""}, plCloth);` : "");

export default {
  name: "cloth",
  tune: { sun: 0.86, creases: 0.7, spec: 0.45, clothMin: 0.42, sheen: 0.3 },
  maps: () => ({ cloth: weaveMap() }),
  shared: (c) => ({ tCloth: { value: (c.maps && c.maps.cloth) || null } }),
  blocks: { fine, shade, weave, height: "plLift", wet, snow, lightBase, sheen, wetLight },
  add: {
    vPars: (c) => `${VARY}\n${kinds(c.head)}`,
    vMain: "vCloth = vec4(normal, float(clothKinds[int(aInfo.x + 0.5)]));",
    fPars,
    lit,
  },
};
