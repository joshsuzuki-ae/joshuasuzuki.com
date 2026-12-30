// Finishing of the late afternoon (looks/afternoon.js), reached through
// `look.extend` (see createLighting in lighting.js). It runs only where
// `look.tune.finish` asks for it, so looks that inherit `extend` without
// that key keep their own shading.
//
//   Players  With the sun behind the camera the light on a body is held
//            back and falls off across it from a key set off to one side
//            and above, so the body keeps its roundness. Pale kit gives
//            up some sun, the brightest light rolls off, and white kit
//            takes less of the sun's gold than the rest of the field.
//   Turf     Seen with the sun behind the eye, grass glows less and
//            holds its green. Some sky reaches into players' shadows,
//            and shade piled up under several bodies stops short of black.
//
// `tune.finish` scales the whole. `look.finish` overrides single
// strengths in FINISH. Levels on players are shares of the look's own
// sunlight and follow `tune.form`, so they survive a retuning.
import { THREE } from "./shared.js";
import { baseTag } from "./lighting-rig.js";

export const FINISH = {
  front: 0.08,   // sunlight given up by bodies lit from behind the camera
  round: 0.68,   // depth of the falloff across such bodies
  amb: 0.24,     // ambient given up by them
  hold: 0.06,    // sunlight the palest kit gives up from any side
  knee: 0.58,    // where light on bodies starts to roll off, in shares of full sun at exposure 0.73
  room: 0.5,     // how far above the knee it may climb
  clean: 0.7,    // how much of the sun's gold white kit is spared
  surge: 0.04,   // sunlight grass gives up when seen with the sun behind the eye
  shade: 0.1,    // share of sunlight, as sky, left inside shadows on the turf
  touch: 0.62,   // strength of the broad shade where bodies crowd together
  rich: 0.12,    // how much deeper the grass's green, seen with the sun behind the eye
};

const PARS = /* glsl */ `
// gx-finish
uniform vec4 uGxFinA; // front, round, amb, hold
uniform vec4 uGxFinB; // knee, room, clean, full sun
uniform vec4 uGxFinC; // surge, shade, touch, rich
const vec3 GX_FIN_W = vec3(0.2126, 0.7152, 0.0722);
// How far the eye looks along the sun's bearing, 0..1.
float gxFinFront(vec2 toEye, vec2 toSun) {
  return smoothstep(0.25, 0.85, dot(normalize(toEye + 1e-4), normalize(toSun + 1e-4)));
}
// Broad shade under bodies: one body's keeps most of its weight, and
// where several pile up it eases off.
float gxFinTouch(float open, float k) {
  float o = clamp((1.0 - open) * k, 0.0, 1.0);
  return 1.0 - o * mix(1.0, uGxFinC.z, smoothstep(0.15, 0.85, o));
}
// Sunlight reaching a spot on the turf, with some sky left in shadows.
vec3 gxFinShade(vec3 sun, float vis) {
  return sun * (vis + uGxFinC.y * (1.0 - clamp(vis, 0.0, 1.0)) * vec3(0.85, 1.0, 1.3));
}
`;

const body = (skin) => /* glsl */ `
#ifdef STANDARD
{ vec3 fAlb = material.diffuseContribution;
  vec3 fDir = reflectedLight.directDiffuse, fAmb = reflectedLight.indirectDiffuse;
  vec3 fV = normalize(cameraPosition - vGxW);
  // From high above, the bearing says little and the light already models.
  float fFront = gxFinFront(fV.xy, uSunDir.xy) * (1.0 - smoothstep(0.55, 0.85, fV.z));
  float fHi = max(fAlb.r, max(fAlb.g, fAlb.b)), fLo = min(fAlb.r, min(fAlb.g, fAlb.b));
  // White and pale grey kit.
  float fPale = smoothstep(0.2, 0.45, fLo) * (1.0 - smoothstep(0.15, 0.4, (fHi - fLo) / max(fHi, 1e-3))) * (1.0 - ${skin});
  fDir *= 1.0 - uGxFinA.w * fPale;
  if (fFront > 0.0) {
    // A key off to one side of the eye and above it. The side follows
    // the sun's, and holds to the left of the frame where the sun
    // stands straight behind.
    vec2 fV2 = normalize(fV.xy + 1e-4), fS2 = normalize(uSunDir.xy + 1e-4);
    vec2 fLeft = vec2(fV2.y, -fV2.x);
    float fSide = clamp(1.0 + 5.0 * dot(fLeft, fS2), -1.0, 1.0);
    vec3 fKey = normalize(vec3(fV2 * 0.4 + fLeft * (0.9 * fSide), 0.8));
    vec3 fN = normalize(mix(gwn, gwn0, 0.5));
    float fTurn = smoothstep(-0.3, 0.8, dot(fN, fKey));
    float fEdge = smoothstep(0.0, 0.65, saturate(dot(gwn0, fV)));
    float fLow = smoothstep(0.2, 1.6, vGxW.z);
    float fR = uGxFinA.y;
    float fShape = mix(1.0 - fR, 1.0 + 0.2 * fR, fTurn) * mix(1.0 - 0.45 * fR, 1.0, fEdge) * mix(1.0 - 0.3 * fR, 1.0, fLow);
    fDir *= mix(1.0, (1.0 - uGxFinA.x) * fShape, fFront);
    fAmb *= mix(1.0, (1.0 - uGxFinA.z) * mix(1.0, fShape, 0.7), fFront);
    // The rim along edges veils a body lit from the front.
    reflectedLight.directSpecular *= 1.0 - 0.5 * fR * fFront * smoothstep(0.3, 0.55, material.roughness);
  }
  // White kit keeps a hint of the gold and no more, least of all where
  // the sun stands behind the eye.
  float fSunY = max(dot(uSunCol, GX_FIN_W), 1e-3);
  float fClean = uGxFinB.z * fPale * mix(0.5, 1.0, fFront);
  vec3 fBal = mix(vec3(1.0), fSunY / max(uSunCol, vec3(1e-3)), fClean);
  fDir *= fBal;
  fAmb *= mix(vec3(1.0), fBal, 0.6);
  vec3 fSum = fDir + fAmb;
  float fVal = mix(dot(fSum, GX_FIN_W), max(fSum.r, max(fSum.g, fSum.b)), 0.6) / uGxFinB.w, fK = uGxFinB.x;
  if (fVal > fK) {
    float fX = (fVal - fK) / uGxFinB.y;
    float fS = (fK + uGxFinB.y * fX / (1.0 + fX)) / fVal;
    fDir *= fS; fAmb *= fS;
  }
  reflectedLight.directDiffuse = fDir; reflectedLight.indirectDiffuse = fAmb; }
#endif
`;

// Each edit leaves the turf as it is where its anchor is missing.
const swap = (src, from, to) => (typeof src === "string" && src.includes(from) ? src.replace(from, () => to) : src);
const END = "return dir + amb + spec;";
const GROUND = "vec3 lit = tLight(alb, N, V, sunVis * micro * bsh * touch,";
const GROUND_SUN = "sunL * bed * fall,";
const BLADE = "vec3 sLit = max(vSun, 0.0) * sL * (sVis * tPool(vAt.xy)) + max(vAmb, 0.0) * tIrr(viewMatrix[2].xyz);";
const CON = /float con = saturate\(1\.0 - \(1\.0 - op\.x\) \* ([\d.]+)\)/;

function turfPars(src) {
  return swap(src, END, `{ float fT = leafy * gxFinFront(V.xy, L.xy);
    // Less of the sun's gold, so the green holds.
    vec3 fG = max(vec3(1.0) + vec3(-0.8, 0.45, 1.6) * (uGxFinC.w * fT), 0.0);
    dir *= fG * (1.0 - uGxFinC.x * fT); }
  ${END}`);
}
const touch = (src) => src.replace(CON, (m, k) => `float con = gxFinTouch(op.x, ${k})`);

// The turf puts its own body into the program after shade(), so these
// edits wait until the program is whole.
function turfBody(src, tag) {
  if (tag === "g-flat") {
    const s = touch(src);
    if (!s.includes(GROUND) || !s.includes(GROUND_SUN)) return s;
    return swap(swap(s, GROUND, "vec3 lit = tLight(alb, N, V, micro * bsh * touch,"), GROUND_SUN, "gxFinShade(sunL, sunVis) * bed * fall,");
  }
  if (tag === "sward") return swap(src, BLADE, "vec3 sLit = gxFinShade(max(vSun, 0.0) * sL, sVis) * tPool(vAt.xy) + max(vAmb, 0.0) * tIrr(viewMatrix[2].xyz);");
  return src;
}

function turf(o) {
  if (o.tag === "g-flat") return { ...o, fPars: turfPars(o.fPars) };
  if (o.tag === "sward" && typeof o.vPars === "string" && typeof o.vMain === "string") return { ...o, vPars: PARS + turfPars(o.vPars), vMain: touch(o.vMain) };
  return o;
}

// Which part of a body is skin, where the material says.
function skinOf(o, tag) {
  if (/^skin/.test(tag)) return "1.0";
  if (tag === "pl-body" && /\bplSkin\s*=/.test(o.color || "")) return "saturate(plSkin)";
  if (/^gear-/.test(tag) && /varying vec4 vSurf/.test(o.fPars || "")) return "step(1.5, vSurf.z)";
  return "0.0";
}

const num = (v, d) => (Number.isFinite(v) ? Math.max(0, v) : d);

// The uniforms for a look, or null where it asks for no finish.
export function finishUniforms(look, T, sunCol) {
  const k = Math.min(num(T.finish, 0), 2);
  if (!(k > 0)) return null;
  const F = {};
  for (const n of Object.keys(FINISH)) F[n] = num(look.finish && look.finish[n], FINISH[n]);
  // Radiance off a white face square to the sun, taken back to an
  // exposure of 0.73 so the rolloff sits at the same place on screen.
  const expo = look.exposure > 0 ? look.exposure : 0.73;
  const full = Math.max(0.05, ((0.2126 * sunCol.x + 0.7152 * sunCol.y + 0.0722 * sunCol.z) / Math.PI) * (0.73 / expo));
  const form = Math.min(num(T.form, 1.6) / 1.6, 1.5);
  const c = (v) => Math.min(v * k, 0.95);
  return {
    uGxFinA: { value: new THREE.Vector4(c(F.front), Math.min(F.round * k * form, 0.9), c(F.amb), c(F.hold)) },
    uGxFinB: { value: new THREE.Vector4(F.knee, Math.max(F.room / k, 0.05), Math.min(F.clean * k, 1), full) },
    uGxFinC: { value: new THREE.Vector4(c(F.surge), F.shade * k, Math.max(0, 1 - (1 - F.touch) * k), F.rich * k) },
  };
}

export function finishExt({ look, rig, T, sunCol }) {
  if (rig.given) return null;
  const uniforms = finishUniforms(look, T, sunCol);
  if (!uniforms) return null;
  const ground = new WeakSet();
  return {
    uniforms,
    pars: PARS,
    shade(o, m) {
      if (o.role === "field") {
        if (m && (o.tag === "g-flat" || o.tag === "sward")) ground.add(m);
        return turf(o);
      }
      const tag = baseTag(o.tag);
      if (o.role !== "player" || tag === "xs-people" || o.fill === 0) return o;
      // After the material's own light, which scales what reaches here.
      return { ...o, light: `${o.light || ""}\n${body(skinOf(o, tag))}` };
    },
    edit(sh, tag, m) {
      if (m && ground.has(m) && sh.fragmentShader.includes("gx-finish")) sh.fragmentShader = turfBody(sh.fragmentShader, tag);
    },
  };
}
