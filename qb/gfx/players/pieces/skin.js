// Skin shading, tones and the skin of the arms. See ../hooks.js for what a piece may do.
import { KIND, clamp, f, lum } from "../util.js";

// The eight tones of js/gameday/looks.js and the albedo each is drawn with:
// luminance, then green and blue over red. Deeper tones keep enough green
// and blue to read as brown under a warm sun, and the fair ones stay apart.
export const SKIN_TONES = [
  ["#4b2d1e", 0.058, 0.44, 0.25],
  ["#5e3a26", 0.085, 0.45, 0.25],
  ["#734930", 0.122, 0.46, 0.255],
  ["#8d5b3c", 0.175, 0.48, 0.265],
  ["#a97550", 0.245, 0.52, 0.29],
  ["#c5926e", 0.31, 0.555, 0.33],
  ["#d7ab86", 0.37, 0.59, 0.375],
  ["#e5be9c", 0.43, 0.625, 0.42],
];
const ALBEDO = new Map(SKIN_TONES.map(([hex, l, g, b]) => {
  const r = l / lum([1, g, b]);
  return [hex, [r, r * g, r * b]];
}));

// Linear albedo for a skin color; colors outside the eight keep the shared rule.
export function skinAlbedo(hex) { return ALBEDO.get(String(hex || "").toLowerCase()) || null; }

const S = {
  wrap: [0.8, 0.5, 0.38],   // how far past the terminator red, green and blue travel
  bleed: [0.27, 0.13, 0.085], // and how much of each arrives at it
  scatter: 1.0,
  soft: 0.5,      // share of fine relief that diffuse light smooths over
  calm: 0.3,      // share of a strong cast taken out of the key light
  calmAmb: 0.55,  // and out of the ambient light
  spec: [0.5, 0.7], // broad lobe on deep and on fair skin
  glint: 0.32,    // tighter lobe
  env: [0.45, 0.7], // sky reflection on deep and on fair skin
  pores: 18,      // tiles of the pore map per yard
  depth: 0.00018, // relief of the pores, yards
};
const v3 = (a) => `vec3(${a.map(f).join(", ")})`;

// A tiling map of skin up close: r height of pores and fine creases,
// g patches of oil, b patches of blood.
export function skinPores(n = 256) {
  let s = 90210;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const N = n * n, wrapI = (i) => ((i % n) + n) % n;
  // Smooth value noise over the whole map, gx by gy cells.
  const noise = (gx, gy = gx) => {
    const v = Float32Array.from({ length: gx * gy }, rnd), out = new Float32Array(N);
    const ease = (u) => u * u * (3 - 2 * u);
    const col = Int32Array.from({ length: n }, (_, x) => Math.floor((x / n) * gx)), fu = Float32Array.from({ length: n }, (_, x) => ease((x / n) * gx - col[x]));
    for (let y = 0; y < n; y++) {
      const Y = (y / n) * gy, j = Math.floor(Y), w = ease(Y - j), r0 = j * gx, r1 = ((j + 1) % gy) * gx;
      for (let x = 0; x < n; x++) {
        const i = col[x], i1 = (i + 1) % gx, u = fu[x];
        const a = v[r0 + i] + (v[r0 + i1] - v[r0 + i]) * u, b = v[r1 + i] + (v[r1 + i1] - v[r1 + i]) * u;
        out[y * n + x] = a + (b - a) * w;
      }
    }
    return out;
  };
  const k = n / 256, H = new Float32Array(N);
  const g16 = noise(16), g32 = noise(32), g64 = noise(64), h16 = noise(16);
  for (let i = 0; i < N; i++) H[i] = 0.22 * (g32[i] - 0.5) + 0.2 * (g64[i] - 0.5);

  // Short creases crossing at two angles, each fading in and out.
  const crease = (fx, fy, gate, amp) => {
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, ph = (fx * x + fy * y) / n + 1.6 * (g16[i] - 0.5) + 0.5 * (g32[i] - 0.5);
      const d = Math.abs(ph - Math.round(ph)) * 2, line = Math.max(0, 1 - d / 0.3);
      H[i] -= amp * line * line * clamp((gate[i] - 0.4) * 3, 0, 1);
    }
  };
  crease(9, 14, h16, 0.16);
  crease(-12, 10, noise(16), 0.13);

  // Pores: soft pits of mixed size, one to a cell.
  const g = 26, cell = n / g;
  for (let cy = 0; cy < g; cy++) for (let cx = 0; cx < g; cx++) {
    const px = (cx + 0.15 + 0.7 * rnd()) * cell, py = (cy + 0.15 + 0.7 * rnd()) * cell, r = (1.6 + 2.0 * rnd()) * k, dep = rnd() < 0.2 ? 0.12 : 0.3 + 0.25 * rnd();
    const R = Math.ceil(r);
    for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) {
      const x = Math.floor(px) + a, y = Math.floor(py) + b, d = ((x + 0.5 - px) ** 2 + (y + 0.5 - py) ** 2) / (r * r);
      if (d < 1) H[wrapI(y) * n + wrapI(x)] -= dep * (1 - d) * (1 - d);
    }
  }
  let mean = 0;
  for (let i = 0; i < N; i++) mean += H[i];
  mean /= N;

  const patches = () => {
    const a = noise(4), b = noise(8), c = noise(16), o = new Float32Array(N);
    let m = 0;
    for (let i = 0; i < N; i++) { o[i] = 0.5 * a[i] + 0.3 * b[i] + 0.2 * c[i]; m += o[i]; }
    m /= N;
    for (let i = 0; i < N; i++) o[i] = (o[i] - m) * 2 + 0.5;
    return o;
  };
  const oil = patches(), blood = patches();
  const out = new Uint8Array(N * 4), byte = (v) => Math.round(255 * clamp(v, 0, 1));
  for (let i = 0; i < N; i++) {
    out[i * 4] = byte(0.6 + H[i] - mean);
    out[i * 4 + 1] = byte(oil[i]);
    out[i * 4 + 2] = byte(blood[i]);
    out[i * 4 + 3] = 255;
  }
  return out;
}

// The pore map, made as a texture of the same class as the shared detail map.
function poreMap(like) {
  if (!like || !like.isDataTexture) return null;
  const n = 256, t = new like.constructor(skinPores(n), n, n, like.format, like.type);
  t.wrapS = t.wrapT = like.wrapS;
  t.generateMipmaps = true; t.minFilter = like.minFilter; t.magFilter = like.magFilter;
  t.anisotropy = like.anisotropy; t.needsUpdate = true;
  t.userData.freeAfterUpload = true;
  t.name = "skinPores";
  return t;
}

// How the light this squad stands in treats players.
function rigOf(c) {
  const L = c.light || {}, R = L.version >= 2 ? L.rig : null, own = !!(R && R.apply);
  const num = (v, d = 1) => (Number.isFinite(v) ? v : d);
  return {
    own,
    key: own && R.given ? num(R.key && R.key.player) : 1,
    pool: own && R.pool > 0,
    banks: own && R.banks && R.banks.length ? num(R.floods && R.floods.player) : 0,
    overcast: own ? num(R.overcast, 0) : num(c.wx && c.wx.overcast, 0),
  };
}

const hasPores = (c) => !!(c.maps && c.maps.skinPores);
const meanOf = (c) => (c.head && c.head.skinMean) || [0.5, 0.3, 0.21];

const floods = (c) => !!(c.wx && c.wx.lit && !c.wx.rigged);

const pars = (c) => `
${hasPores(c) ? `uniform sampler2D tSkinPores;
varying vec3 vSkinN;` : ""}
const vec3 SKIN_MEAN = ${v3(meanOf(c))};
const vec3 SKIN_WRAP = ${v3(S.wrap)};
const vec3 SKIN_BLEED = ${v3(S.bleed)};
// What light passing under the skin adds to a plain diffuse falloff.
vec3 skinBleed(vec3 d) {
  vec3 a = saturate(1.0 + d / SKIN_WRAP), b = saturate(1.0 - d / SKIN_WRAP);
  return SKIN_BLEED * mix(a * a, b * b, step(0.0, d));
}
// Takes some of the cast out of a light, keeping its strength.
vec3 skinCalm(vec3 l, float k) { return mix(l, vec3(dot(l, PL_W)), k); }
float skinLobe(float nh, float r) { float a = r * r, a2 = a * a, q = nh * nh * (a2 - 1.0) + 1.0; return a2 / (PI * q * q); }
`;

const prep = (c) => `
vec3 skinTone = vPl0.rgb * SKIN_MEAN;
float skinFair = smoothstep(0.06, 0.42, dot(skinTone, PL_W));
float skinPx = length(fwidth(vPlRest));
vec3 skinD0 = dFdx(vPlRest), skinD1 = dFdy(vPlRest);
vec2 skinQ = vPlRest.xy + vPlRest.z * vec2(0.83, 0.57);
vec2 skinGx = skinD0.xy + skinD0.z * vec2(0.83, 0.57), skinGy = skinD1.xy + skinD1.z * vec2(0.83, 0.57);
float skinNear = (1.0 - smoothstep(0.001, 0.003, skinPx)) * uPlQ.x;
float skinPore = 0.0, skinOil = 0.5;
vec3 skinWas = vec3(0.0);
vec2 skinPatch = vec2(0.5);
${hasPores(c) ? `if ((plK == 3 || plK == 4) && uPlQ.x > 0.0) {
  skinPatch = textureGrad(tSkinPores, skinQ * 5.0, skinGx * 5.0, skinGy * 5.0).gb;
  if (skinNear > 0.0) {
    // Pores lie flat on the two planes the surface faces most.
    float skinS = ${f(S.pores)};
    vec3 w = abs(normalize(vSkinN)); w *= w; w *= w; w /= w.x + w.y + w.z;
    vec3 p = vPlRest * skinS, dx = skinD0 * skinS, dy = skinD1 * skinS;
    float h = 0.0;
    if (w.x > 0.02) h += w.x * (textureGrad(tSkinPores, p.zy, dx.zy, dy.zy).r - 0.6);
    if (w.y > 0.02) h += w.y * (textureGrad(tSkinPores, p.xz + 0.37, dx.xz, dy.xz).r - 0.6);
    if (w.z > 0.02) h += w.z * (textureGrad(tSkinPores, p.xy + 0.71, dx.xy, dy.xy).r - 0.6);
    skinPore = h * skinNear;
  }
}` : ""}
`;

const skinBlock = () => `plC = t * vPl0.rgb;
    plSkin = 1.0;
    // A touch glossier than the maps hold, with their differences kept.
    plRough = clamp(0.48 + (plRough - 0.54) * 1.4 + (blot - 0.5) * 0.1 + (skinPatch.x - 0.5) * 0.14, 0.36, 0.8);`;

// After faces and sleeves have had their say.
const color = () => `if ((plK == 3 || plK == 4) && plSkin > 0.0) {
  float skinK = plSkin;
  // Uneven blood and pigment, fainter on faces, which carry their own.
  float skinVar = skinK * (plK == 4 ? mix(1.0, 0.6, step(1.95, vPlAux.x)) : 0.5);
  float skinBlood = (skinPatch.y - 0.5) * 2.0, skinPig = (skinPatch.x - 0.5) * 2.0;
  plC *= 1.0 + skinVar * (skinBlood * vec3(0.015, -0.07, -0.055) * mix(0.6, 1.25, skinFair) + skinPig * vec3(0.035, 0.045, 0.05));
  float skinH0 = skinPore * skinK * mix(0.75, 1.0, skinFair);
  plC *= 1.0 + skinH0 * vec3(0.09, 0.15, 0.16);
  plRough = clamp(plRough - skinH0 * 0.2, 0.3, 0.9);
  plLift += skinH0 * ${S.depth.toFixed(6)};
}`;

function light(c) {
  const R = rigOf(c);
  const keyK = `${f(R.key)}${R.pool ? " * gxPool(vGxW.xy)" : ""}`;
  const scatter = S.scatter * (1 - 0.6 * clamp(R.overcast, 0, 1));
  return `vec3 skinL = (viewMatrix * vec4(uSunDir, 0.0)).xyz;
    vec3 skinKey = uSunCol * RECIPROCAL_PI * ${keyK};
    vec3 skinSun = skinKey * gxSun;
    float skinNl = dot(normal, skinL);
    float skinEdge = 1.0 - kv;
    float skinArm = plK == 4 ? 1.0 : 0.0;
    ${R.own ? "" : `// This light treats every rough surface as cloth; take that back off skin.
    {
      float skinCl = smoothstep(0.3, 0.55, material.roughness), skinUp = saturate(gwn.z * 0.5 + 0.5);
      vec3 skinOld = skinSun * skinCl;
      reflectedLight.directDiffuse = max(reflectedLight.directDiffuse - alb * skinOld * 0.8 * max(0.0, saturate((skinNl + 0.5) / 1.5) - saturate(skinNl)) * plSkin, 0.0);
      reflectedLight.directSpecular = max(reflectedLight.directSpecular - skinOld * 0.9 * pow(skinEdge, 3.0) * saturate(skinNl + 0.3) * (0.3 + 0.7 * alb) * plSkin, 0.0);
      reflectedLight.indirectSpecular = max(reflectedLight.indirectSpecular - uSkyAvg * 0.1 * pow(skinEdge, 4.0) * mix(0.5, 1.4, skinUp) * plSkin, 0.0);
    }`}
    // Diffuse light under the skin: red follows the smooth form furthest.
    float skinNs = dot(nonPerturbedNormal, skinL);
    vec3 skinD = mix(vec3(skinNl), vec3(skinNs), ${f(S.soft)} * vec3(1.0, 0.5, 0.3));
    vec3 skinSc = skinBleed(skinD) + (saturate(skinD) - saturate(skinNl)) * 0.6;
    // The rim of a cast shadow warms the same way.
    float skinPen = gxLiveV * (1.0 - gxLiveV) * 4.0 * saturate(skinNs * 2.0 + 0.3);
    vec3 skinOpen = skinKey * min(gxSun / max(gxLiveV, 0.05), 1.0);
    reflectedLight.directDiffuse = max(reflectedLight.directDiffuse + alb * (skinSun * skinSc * ${f(scatter)} + skinOpen * skinPen * vec3(0.14, 0.05, 0.02)) * plSkin, 0.0);
    ${R.banks > 0 ? `#if defined(GX_BANKS) && GX_BANKS > 0
    {
      vec3 skinW = inverseTransformDirection(normalize(mix(normal, nonPerturbedNormal, 0.5)), viewMatrix);
      for (int i = 0; i < GX_BANKS; i++) {
        float b = dot(skinW, gxBankDir(i, vGxW));
        reflectedLight.directDiffuse += alb * gxBankCol(i, vGxW) * (0.3183 * ${f(R.banks * 0.7)}) * max(skinBleed(vec3(b)) - (saturate((b + 0.15) / 1.15) - saturate(b)), 0.0) * plSkin;
      }
    }
    #endif` : ""}
    // Hold back the strongest casts of low sun, blue sky and green turf.
    vec3 skinInv = 1.0 / max(alb, vec3(0.004));
    vec3 skinDir = reflectedLight.directDiffuse * skinInv, skinAmb = reflectedLight.indirectDiffuse * skinInv;
    float skinCast = saturate((skinDir.r - skinDir.b) / max(skinDir.r, 1e-4) - 0.15);
    vec3 skinDir2 = skinCalm(skinDir, ${f(S.calm)} * skinCast * 1.6);
    // Full sun on fair skin rolls off gently, so the form is not lost.
    float skinE = dot(alb * skinDir2, PL_W);
    skinDir2 *= mix(1.0, 1.0 / (1.0 + 0.35 * max(skinE - 0.45, 0.0)), skinArm * skinFair);
    reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, alb * skinDir2, plSkin);
    vec3 skinAmb2 = skinCalm(skinAmb, ${f(S.calmAmb)}) * vec3(1.06, 0.99, 0.93);
    // Arms and hands: deeper skin keeps a little more light in shade, the
    // turning edge falls off, red last, and relief reads under flat light.
    // Faces have fill and shaping of their own.
    skinAmb2 *= mix(1.0, mix(1.2, 1.0, skinFair), skinArm);
    float skinTurn = smoothstep(0.0, 0.85, saturate(dot(normalize(mix(normal, nonPerturbedNormal, 0.3)), geometryViewDir)));
    skinAmb2 *= mix(vec3(1.0), mix(vec3(0.78, 0.68, 0.66), vec3(1.1), skinTurn), skinArm);
    vec3 skinTop = normalize((viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz + 0.5 * geometryViewDir + vec3(0.25, 0.0, 0.0));
    float skinRel = clamp(dot(normal - nonPerturbedNormal, skinTop) * 1.0, -0.2, 0.2) * skinArm * (1.0 - 0.6 * skinNear);
    skinAmb2 *= 1.0 + skinRel * vec3(0.8, 1.0, 1.05);
    reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, alb * skinAmb2, plSkin);

    // Sheen in two lobes: a broad soft one and a tighter one from oil.
    skinOil = saturate(0.5 + (skinPatch.x - 0.5) * 1.5 + (0.48 - material.roughness) * 3.0);
    vec3 skinH = normalize(skinL + geometryViewDir);
    float skinNh = saturate(dot(normal, skinH)), skinVh = saturate(dot(geometryViewDir, skinH));
    float skinF = 0.028 + 0.972 * pow(1.0 - skinVh, 5.0);
    float skinG = skinLobe(skinNh, clamp(material.roughness * 0.85, 0.36, 0.6)) * skinF * 0.25 / max(kv * 0.6 + 0.4, 0.4);
    vec3 skinSpec = reflectedLight.directSpecular * mix(${f(S.spec[0])}, ${f(S.spec[1])}, skinFair);
    skinSpec += skinSun * PI * min(skinG, 2.0) * saturate(skinNl) * ${f(S.glint)} * mix(0.4, 1.4, skinOil) * mix(0.7, 1.1, skinFair);
    // Fine hairs catch light along the edge, in the skin's own color.
    float skinFuzz = skinEdge * skinEdge * skinEdge;
    skinSpec += skinSun * (0.05 + 0.6 * alb) * skinFuzz * saturate(skinNs + 0.4) * 0.6;
    reflectedLight.directSpecular = mix(reflectedLight.directSpecular, skinSpec, plSkin);
    vec3 skinEnv = skinCalm(reflectedLight.indirectSpecular, 0.4) * mix(${f(S.env[0])}, ${f(S.env[1])}, skinFair) * mix(0.8, 1.15, skinOil);
    reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, skinEnv, plSkin);`;
}

// What the sun left, before the weather adds its floodlight.
const before = (c) => (floods(c) ? "skinWas = reflectedLight.directSpecular;" : "");

// Floodlight the weather adds after the skin's own light.
const lit = (c) => (floods(c) ? `if (plSkin > 0.0) {
  vec3 skinA = material.diffuseContribution;
  vec3 skinW = inverseTransformDirection(normalize(mix(normal, nonPerturbedNormal, 0.5)), viewMatrix);
  vec3 skinAdd = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    float b = dot(skinW, wxBankDir(i));
    skinAdd += wxBankAdd(i) * max(skinBleed(vec3(b)) - (saturate((b + 0.15) / 1.15) - saturate(b)), 0.0);
  }
  reflectedLight.directDiffuse += skinA * skinAdd * (0.3183 * 0.7 * uWxRig.y * wxFalloff(vGxW.xy)) * (0.8 - 0.5 * plIn) * plSkin;
  vec3 skinDir = reflectedLight.directDiffuse / max(skinA, vec3(0.004));
  float skinCast = saturate((skinDir.r - skinDir.b) / max(skinDir.r, 1e-4) - 0.15);
  reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, skinA * skinCalm(skinDir, ${f(S.calm)} * skinCast), plSkin);
  // The banks' glints are softened like the sun's.
  vec3 skinKept = min(skinWas, reflectedLight.directSpecular);
  vec3 skinBank = (reflectedLight.directSpecular - skinKept) * mix(${f(S.spec[0])}, ${f(S.spec[1])}, skinFair) * mix(0.8, 1.2, skinOil);
  reflectedLight.directSpecular = mix(reflectedLight.directSpecular, skinKept + skinBank, plSkin);
}` : "");

export default {
  name: "skin",
  paint(row, m, L, c) {
    if (m.kind !== KIND.skin && m.kind !== KIND.arm) return;
    const a = skinAlbedo(L.dress && L.dress.skin), mean = c.head && c.head.skinMean;
    if (!a || !mean) return;
    for (let i = 0; i < 3; i++) row[i] = clamp(a[i] / Math.max(mean[i], 1e-3), 0.05, 3);
  },
  maps(pack) {
    const t = poreMap(pack.maps && pack.maps.fine);
    return t ? { skinPores: t } : {};
  },
  shared: (c) => (hasPores(c) ? { tSkinPores: { value: c.maps.skinPores } } : {}),
  blocks: { skin: skinBlock, skinLight: light },
  add: {
    vPars: (c) => (hasPores(c) ? "varying vec3 vSkinN;" : ""),
    vMain: (c) => (hasPores(c) ? "vSkinN = normal;" : ""),
    prep, fPars: pars, color, light: before, lit,
  },
};
