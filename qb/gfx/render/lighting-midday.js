// Shading of the midday look's own (looks/midday.js), reached through
// `look.extend` (see createLighting in lighting.js).
//
//   Players  Bright kit takes a little less of the hard sun and the
//            brightest light rolls off, so white uniforms keep their
//            folds and strong colors their hue. Upright sides facing the
//            sun take a little more of it and the far side falls away,
//            which keeps form under a high sun.
//   Turf     Grass reads a touch less electric, mown bands a touch
//            quieter, and some sky reaches into players' shadows so they
//            keep their texture. Where the shade under several bodies
//            piles up, as under the line, it stops short of black.
//
// `look.midday` overrides the strengths in MIDDAY. Levels on players are
// shares of the look's own sunlight, so they follow a retuned sun.
import { THREE } from "./shared.js";
import { baseTag } from "./lighting-rig.js";
import { KIT_LOOK, KIT_PARS, kitInputs, kitUniforms, kitFold } from "./lighting-kit.js";

export const MIDDAY = {
  hold: 0.24,    // how much direct light the brightest kit gives up
  knee: 0.46,    // where light on bodies starts to roll off, in shares of full sun at exposure 0.75
  room: 0.36,    // how far above the knee it may climb
  carve: 0.25,   // how much darker the side turned from the sun
  side: 0.25,    // sunlight moved from shoulders to upright sides facing the sun
  shade: 0.11,   // share of sunlight, as sky, left inside shadows on the turf
  stripe: 0.76,  // strength of the mown bands
  calm: 0.04,    // how far the grass's green is calmed
  warm: 0.12,    // warmth of sunlit grass
  cool: 0.25,    // coolness of grass in shade
  touch: 0.7,    // strength of the broad shade where bodies crowd together
  spec: 0.85,    // scale of sunlight glinting off cloth
  ...KIT_LOOK,   // folds in cloth (lighting-kit.js)
};

const PARS = /* glsl */ `
// gx-midday
uniform vec4 uGxMidA; // hold, knee, room, carve
uniform vec4 uGxMidB; // shade, stripe, calm, warm
uniform vec4 uGxMidC; // cool, touch, spec, full sun
uniform vec4 uGxMidD; // side
const vec3 GX_MID_W = vec3(0.2126, 0.7152, 0.0722);
// Brightness that counts the strongest channel too, since that clips first.
float gxMidPeak(vec3 c) { return mix(dot(c, GX_MID_W), max(c.r, max(c.g, c.b)), 0.75); }
vec3 gxMidGrass(vec3 c, float leafy) {
  float y = dot(c, GX_MID_W);
  return mix(c, vec3(y), uGxMidB.z * leafy);
}
// Broad shade under bodies: one body's keeps most of its weight, and
// where several pile up it eases off.
float gxMidTouch(float open, float k) {
  float o = clamp((1.0 - open) * k, 0.0, 1.0);
  return 1.0 - o * mix(1.0, uGxMidC.y, smoothstep(0.2, 0.9, o));
}
// Sunlight reaching a spot on the turf, with some sky left in shadows.
vec3 gxMidShade(vec3 sun, float vis) {
  vec3 sky = vec3(1.0 - 0.5 * uGxMidC.x, 1.0, 1.0 + 1.5 * uGxMidC.x);
  return sun * (vis + uGxMidB.x * (1.0 - clamp(vis, 0.0, 1.0)) * sky);
}
`;

// `kit` (see kitInputs in lighting-kit.js) lets folds in cloth pass
// through the rolloff.
const body = (side, kit = null) => {
  const folds = kit && kit.cloth;
  return /* glsl */ `
#ifdef STANDARD
{ vec3 mAlb = material.diffuseContribution;
  vec3 mDir = reflectedLight.directDiffuse, mAmb = reflectedLight.indirectDiffuse;
  float mNl = dot(gwn, uSunDir);${folds ? `${kitFold(kit)}
  vec3 mN = normalize(mix(gwn, gwn0, kCloth * min(uGxKit.x, 1.0)));
  float mTurn = dot(mN, uSunDir);` : ""}
  // A high sun piles onto shoulders and leaves upright sides dim, so
  // some of it moves from the one to the other. Bare arms take less.
  float mUp = smoothstep(0.3, 0.85, ${folds ? "mN" : "gwn"}.z);
  mDir *= 1.0 + uGxMidD.x * mix(smoothstep(0.0, 0.5, ${folds ? "mTurn" : "mNl"}) * ${side}, -0.6, mUp);
  // Bright kit gives up some of the sun evenly, so its shading stays.${folds ? `
  vec3 kAlb = mAlb / kShade;
  float kBright = smoothstep(0.25, 0.7, gxMidPeak(kAlb));
  mDir *= 1.0 - uGxMidA.x * kBright;
  mAmb *= 1.0 - uGxKit.w * kBright * kCloth;` : `
  mDir *= 1.0 - uGxMidA.x * smoothstep(0.25, 0.7, gxMidPeak(mAlb));`}
  // The far side falls away.
  mAmb *= 1.0 - uGxMidA.w * (1.0 - smoothstep(-0.6, 0.3, ${folds ? "mTurn" : "mNl"}));
  float mV = gxMidPeak(mDir + mAmb) / uGxMidC.w, mK = uGxMidA.y;${folds ? `
  // The rolloff follows the broad light, so folds keep their depth. On
  // pale kit their bright side is held back more, short of clipping.
  float kPale = smoothstep(0.3, 0.7, min(kAlb.r, min(kAlb.g, kAlb.b)) / max(max(kAlb.r, max(kAlb.g, kAlb.b)), 1e-3));
  float kKeep = uGxKit.x * (kFold > 1.0 ? mix(1.0, uGxKit.y, kPale) : 1.0);
  float mB = max(mV / pow(kFold, kKeep), 1e-4), mS = 1.0;
  if (mB > mK) {
    float mX = (mB - mK) / uGxMidA.z;
    mS = (mK + uGxMidA.z * mX / (1.0 + mX)) / mB;
  }
  mS *= pow(min(kFold, 1.0), uGxKit.z * smoothstep(0.2, 0.45, mB));
  mDir *= mS; mAmb *= mS;` : `
  if (mV > mK) {
    float mX = (mV - mK) / uGxMidA.z;
    float mTo = mK + uGxMidA.z * mX / (1.0 + mX);
    float mS = mTo / mV;
    mDir *= mS; mAmb *= mS;
  }`}
  reflectedLight.directDiffuse = mDir; reflectedLight.indirectDiffuse = mAmb;
  reflectedLight.directSpecular *= mix(1.0, uGxMidC.z, smoothstep(0.3, 0.55, material.roughness));
}
#endif
`;
};

const KIT = body("1.0"), SKIN = body("0.3");
const bodies = new Map();
function bodyFor(o) {
  if (/^skin/.test(baseTag(o.tag))) return SKIN;
  const kit = kitInputs(o);
  if (!kit.skin && !kit.cloth) return KIT;
  const key = JSON.stringify(kit);
  if (!bodies.has(key)) bodies.set(key, body(kit.skin ? `mix(1.0, 0.3, ${kit.skin})` : "1.0", kit));
  return bodies.get(key);
}

// Each edit leaves the turf as it is where its anchor is missing.
const swap = (src, from, to) => (typeof src === "string" && src.includes(from) ? src.replace(from, () => to) : src);

const SHEEN = "return r / (1.0 + abs(r) * 0.7);";
const RESP = "vec3 dAlb = alb * (1.0 + s)";
const END = "return dir + amb + spec;";
const GROUND = "vec3 lit = tLight(alb, N, V, sunVis * micro * bsh * touch,";
const GROUND_SUN = "sunL * bed * fall,";
const BLADE = "vec3 sLit = max(vSun, 0.0) * sL * (sVis * tPool(vAt.xy)) + max(vAmb, 0.0) * tIrr(viewMatrix[2].xyz);";
const CON = /float con = saturate\(1\.0 - \(1\.0 - op\.x\) \* ([\d.]+)\)/;

function turfPars(src) {
  if (typeof src !== "string") return src;
  let s = swap(src, SHEEN, "return uGxMidB.y * r / (1.0 + abs(r) * 0.7);");
  s = swap(s, RESP, `alb = gxMidGrass(alb, leafy);\n  ${RESP}`);
  s = swap(s, END, `dir *= mix(vec3(1.0), vec3(1.0 + uGxMidB.w, 1.0, 1.0 - uGxMidB.w), leafy);
  amb *= mix(vec3(1.0), vec3(1.0 - 0.5 * uGxMidC.x, 1.0, 1.0 + uGxMidC.x), leafy);
  ${END}`);
  return s;
}
const touch = (src) => src.replace(CON, (m, k) => `float con = gxMidTouch(op.x, ${k})`);

// The turf puts its own body into the program after shade(), so these
// edits wait until the program is whole.
function turfBody(src, tag) {
  if (tag === "g-flat") {
    const s = touch(src);
    if (!s.includes(GROUND) || !s.includes(GROUND_SUN)) return s;
    return swap(swap(s, GROUND, "vec3 lit = tLight(alb, N, V, micro * bsh * touch,"), GROUND_SUN, "gxMidShade(sunL, sunVis) * bed * fall,");
  }
  if (tag === "sward") return swap(src, BLADE, "vec3 sLit = gxMidShade(max(vSun, 0.0) * sL, sVis) * tPool(vAt.xy) + max(vAmb, 0.0) * tIrr(viewMatrix[2].xyz);");
  return src;
}

function turf(o) {
  if (o.tag === "g-flat") return { ...o, fPars: turfPars(o.fPars) };
  if (o.tag === "sward" && typeof o.vPars === "string" && typeof o.vMain === "string") return { ...o, vPars: PARS + turfPars(o.vPars), vMain: touch(o.vMain) };
  return o;
}

const isBody = (role, tag) => role === "player" && baseTag(tag) !== "xs-people";

export function middayExt({ look, rig, sunCol }) {
  if (rig.given) return null;
  const M = { ...MIDDAY, ...(look.midday || {}) };
  // Radiance off a white face square to the sun, taken back to an
  // exposure of 0.75 so the rolloff sits at the same place on screen.
  const expo = Number.isFinite(look.exposure) && look.exposure > 0 ? look.exposure : 0.75;
  const full = Math.max(0.05, ((0.2126 * sunCol.x + 0.7152 * sunCol.y + 0.0722 * sunCol.z) / Math.PI) * (0.75 / expo));
  const ground = new WeakSet();
  return {
    uniforms: {
      uGxMidA: { value: new THREE.Vector4(M.hold, M.knee, Math.max(M.room, 0.01), M.carve) },
      uGxMidB: { value: new THREE.Vector4(M.shade, M.stripe, M.calm, M.warm) },
      uGxMidC: { value: new THREE.Vector4(M.cool, M.touch, M.spec, full) },
      uGxMidD: { value: new THREE.Vector4(M.side, 0, 0, 0) },
      ...kitUniforms(M, THREE.Vector4),
    },
    pars: PARS + KIT_PARS,
    shade(o, m) {
      if (o.role === "field") {
        if (m && (o.tag === "g-flat" || o.tag === "sward")) ground.add(m);
        return turf(o);
      }
      // After the material's own light, which scales what reaches here.
      if (isBody(o.role, o.tag)) return { ...o, light: `${o.light || ""}\n${bodyFor(o)}` };
      return o;
    },
    edit(sh, tag, m) {
      if (m && ground.has(m) && sh.fragmentShader.includes("gx-midday")) sh.fragmentShader = turfBody(sh.fragmentShader, tag);
    },
  };
}
