// How the midday shading (lighting-midday.js) treats the packed body,
// which draws kit and skin in one material.
//
// A rolloff that reads each pixel on its own flattens the folds in sunlit
// cloth. Here the folds are told apart from the broad light on the body:
// the relief of the normal map against the smooth surface, the shade
// baked into the jersey and the occlusion in its creases. The rolloff
// then follows the broad light, and the folds pass through it. Bright
// cloth gives up more of the sun evenly to make up for that.
//
// Every input is looked for in the material's own GLSL. Where one is
// missing, that part falls back to the plain shading.

export const KIT_LOOK = {
  keep: 1.0,      // share of the folds that passes through the rolloff
  deep: 0.12,     // how much deeper folds in sunlit cloth are drawn
  paleDeep: 0.3,  // the same on pale kit
  grip: 1.55,     // scale of `hold` on cloth; pale kit takes a quarter more
};

const num = (v, d) => (Number.isFinite(v) ? v : d);

// Whether `src` declares a float called `name` in a top-level statement.
const declares = (src, name) => new RegExp(`(?:^|[;\\n}])\\s*float\\s+(?:[^;{}]*,\\s*)?${name}\\s*=`).test(src);
const top = (src) => {
  // Only what stands outside every block is in reach further down.
  let out = "", depth = 0;
  for (const ch of String(src || "").replace(/\/\/[^\n]*/g, "")) {
    if (ch === "{") depth++;
    else if (ch === "}") { depth = Math.max(0, depth - 1); if (!depth) out += "}"; }
    else if (!depth) out += ch;
  }
  return out;
};

// What a body material offers: GLSL for how much of the pixel is skin
// and cloth, and for the shade baked into its jersey.
export function kitInputs(o = {}) {
  const src = top(o.color);
  const has = (n) => declares(src, n);
  const skin = has("plSkin") ? "saturate(plSkin)" : null;
  const cloth = has("plCloth") ? "saturate(plCloth)" : null;
  const baked = /\bint\s+plK\s*=/.test(src) && /\bvec3\s+pA\s*=/.test(src) && /float\s+shade\s*=\s*pA\.b\s*\*\s*pA\.b\s*;/.test(o.color);
  return { skin, cloth, baked, ink: has("plInk") ? "saturate(plInk)" : "0.0" };
}

export function kitUniforms(M, Vector4) {
  const k = (n) => Math.max(0, num(M[n], KIT_LOOK[n]));
  return { uGxKit: { value: new Vector4(Math.min(k("keep"), 1), k("deep"), k("paleDeep"), k("grip")) } };
}

export const KIT_PARS = `
uniform vec4 uGxKit; // keep, deep, paleDeep, grip
`;

// GLSL that sets `kCloth` and `kFold`, the light here over the light on
// the smooth body, `kShade`, the share of that in the color itself, and
// `kPale`, how close that color is to white.
export function kitFold({ cloth, baked, ink }) {
  return `
  float kCloth = ${cloth};
  float kShade = ${baked ? `plK == 1 ? mix(clamp(pA.b * pA.b / 0.9, 0.6, 1.12), 1.0, 0.25 * ${ink}) : 1.0` : "1.0"};
  float kFlat = dot(gwn0, uSunDir);
  float kRel = clamp((max(mNl, 0.0) + 0.2) / (max(kFlat, 0.0) + 0.2), 0.5, 1.8) * clamp(1.0 + 0.9 * (mNl - kFlat), 0.8, 1.15);
  float kLift = clamp(1.0 + 1.6 * (gwn.z - gwn0.z), 0.6, 1.4);
  float kOcc = clamp(mix(1.0, saturate(gxAo), 0.9) / 0.95, 0.6, 1.1);
  float kD = gxMidPeak(mDir), kI = gxMidPeak(mAmb);
  float kFold = mix(1.0, clamp(kShade * kOcc * (kRel * kD + kLift * kI) / max(kD + kI, 1e-4), 0.45, 1.7), kCloth);
  kShade = mix(1.0, kShade, kCloth);
  vec3 kAlb = mAlb / kShade;
  float kPale = smoothstep(0.3, 0.7, min(kAlb.r, min(kAlb.g, kAlb.b)) / max(max(kAlb.r, max(kAlb.g, kAlb.b)), 1e-3));`;
}
