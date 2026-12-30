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

// Every player is drawn with one shader, so code kept here costs time on
// every pixel of every player. Only what shows most is kept, inside the
// branches for skin.
const meanOf = (c) => (c.head && c.head.skinMean) || [0.5, 0.3, 0.21];

function light(c) {
  const L = c.light || {}, R = L.version >= 2 ? L.rig : null, own = !!(R && R.apply);
  const num = (v, d = 1) => (Number.isFinite(v) ? v : d);
  const key = own && R.given ? num(R.key && R.key.player) : 1;
  const scatter = 1 - 0.6 * clamp(own ? num(R.overcast, 0) : num(c.wx && c.wx.overcast, 0), 0, 1);
  const mean = lum(meanOf(c));
  return `float skinFair = smoothstep(0.06, 0.42, dot(vPl0.rgb, PL_W) * ${f(mean)});
    float skinArm = plK == 4 ? 1.0 : 0.0;
    float skinNl = dot(gwn, uSunDir);
    vec3 skinSun = uSunCol * (RECIPROCAL_PI * ${f(key)} * gxSun${own && R.pool > 0 ? " * gxPool(vGxW.xy)" : ""});
    float skinEdge = 1.0 - kv;
    ${own ? "" : `// This light treats every rough surface as cloth; take that back off skin.
    float skinCl = smoothstep(0.3, 0.55, material.roughness) * plSkin;
    reflectedLight.directDiffuse = max(reflectedLight.directDiffuse - alb * skinSun * skinCl * 0.8 * max(0.0, saturate((skinNl + 0.5) / 1.5) - saturate(skinNl)), 0.0);
    reflectedLight.directSpecular = max(reflectedLight.directSpecular - skinSun * skinCl * 0.9 * skinEdge * skinEdge * skinEdge * saturate(skinNl + 0.3) * (0.3 + 0.7 * alb), 0.0);`}
    // Light under the skin: red travels furthest past the terminator.
    vec3 skinA = saturate(1.0 - abs(skinNl) / vec3(0.8, 0.5, 0.38));
    vec3 skinD = max(reflectedLight.directDiffuse + alb * skinSun * vec3(0.27, 0.13, 0.085) * skinA * skinA * ${f(scatter)}, 0.0);
    // Hold back the strongest casts of low sun, blue sky and green turf.
    vec3 skinInv = 1.0 / max(alb, vec3(0.004));
    vec3 skinDir = skinD * skinInv, skinAmb = reflectedLight.indirectDiffuse * skinInv;
    float skinCast = saturate((skinDir.r - skinDir.b) / max(skinDir.r, 1e-4) - 0.15);
    skinDir = mix(skinDir, vec3(dot(skinDir, PL_W)), 0.48 * skinCast);
    // Full sun on fair arms rolls off gently.
    skinDir /= 1.0 + 0.35 * max(dot(alb * skinDir, PL_W) - 0.45, 0.0) * skinArm * skinFair;
    reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, alb * skinDir, plSkin);
    skinAmb = mix(skinAmb, vec3(dot(skinAmb, PL_W)), 0.55) * vec3(1.06, 0.99, 0.93);
    // Arms and hands: deeper skin keeps a little more light in shade and
    // the turning edge falls off, red last.
    skinAmb *= mix(vec3(1.0), mix(1.2, 1.0, skinFair) * mix(vec3(0.78, 0.68, 0.66), vec3(1.1), smoothstep(0.0, 0.85, kv)), skinArm);
    reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, alb * skinAmb, plSkin);
    reflectedLight.directSpecular *= mix(1.0, mix(0.6, 0.85, skinFair), plSkin);
    reflectedLight.indirectSpecular *= mix(1.0, mix(0.45, 0.7, skinFair), plSkin);`;
}

export default {
  name: "skin",
  paint(row, m, L, c) {
    if (m.kind !== KIND.skin && m.kind !== KIND.arm) return;
    const a = skinAlbedo(L.dress && L.dress.skin), mean = c.head && c.head.skinMean;
    if (!a || !mean) return;
    for (let i = 0; i < 3; i++) row[i] = clamp(a[i] / Math.max(mean[i], 1e-3), 0.05, 3);
  },
  blocks: {
    // A touch glossier than the maps hold, with their differences kept.
    skin: () => `plC = t * vPl0.rgb;
    plSkin = 1.0;
    plRough = clamp(0.48 + (plRough - 0.54) * 1.4 + (blot - 0.5) * 0.14, 0.36, 0.8);`,
    skinLight: light,
  },
};
