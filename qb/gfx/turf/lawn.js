// The lawn as a whole: its color, broad variation, mowing and the way it
// answers daylight.
import { FIELD_WIDTH as FW, CENTER_X } from "../render/shared.js";
import { f } from "./marks.js";
import { GATE } from "./tiers.js";
import { wearFetch, wearColor, wearLean } from "./wear.js";

export const MACRO_TILE = 23; // yards the macro map spans

// Under snow the lawn keeps the tuning snow was built on.
const pick = (W, grass, snow) => (W.snow ? snow : grass);

// In tFetch. Sets `a`, `b` and g.mac.
export const lawnMacro = (W) => /* glsl */ `
  // Broad variation, and mower streaks running across the field.
  vec3 a = tN(textureGrad(tMacro, p * MT, dx * MT, dy * MT).rgb);
  vec3 b = a.grb * 0.6;
  if (${GATE.macro}) b = tN(textureGrad(tMacro, ROT2 * p * (MT * 3.7) + 0.37, ROT2 * dx * (MT * 3.7), ROT2 * dy * (MT * 3.7)).rgb);
  g.mac = vec3(a.r, b.g, a.g);`;

// In tFetch. Sets g.tone, g.col, g.lean, g.relief, and calls on wear.js.
export const lawnFetch = (W) => /* glsl */ `
  g.tone = b.r * 0.7 + a.r * 0.6;
  float farK = smoothstep(0.006, 0.05, fp);
  ${wearFetch(W)}
  float hue = saturate(0.45 + (fld.g - 0.5) * 0.6 + a.g * 0.1 * (1.0 + W) + b.g * 0.09);
  vec3 base = mix(vec3(0.032, 0.099, 0.026), vec3(0.046, 0.11, 0.027), hue);
  float even = 0.7 + 0.9 * W;
  base *= max(0.6, 1.0 + (fld.g - 0.5) * 0.22 * even + a.r * (0.04 + 0.015 * farK) * even + b.r * (0.045 + 0.01 * farK) * even);
  ${wearColor(W)}

  // Mowing. Bands run across the field every five yards. The lie is turned
  // partly downfield so the stripes read from behind the quarterback too.
  float s = tStripe(p.y, 5.0, max(0.12, fy * 1.5));
  float c = tStripe(p.x - ${f(CENTER_X)} + ${f(FW / 20)}, ${f(FW / 10)}, max(0.6, fx * 1.5));
  float inField = saturate(ins.x * 4.0 + 0.5) * saturate(ins.y * 4.0 + 0.5);
  // Three passes of the mower make one band.
  float pass = tStripe(p.y, ${f(5 / 3)}, max(0.2, fy * 2.0));
  vec2 lean = vec2(0.85 * s + 0.14 * c, 1.0 * s + 0.06 * c) * inField;
  lean *= 1.0 + ${pick(W, "0.15", "0.1")} * pass + (${pick(W, "0.11", "0.07")} + 0.12 * W) * a.b + (${pick(W, "0.07", "0.04")} + 0.1 * W) * b.b;
  // The apron is mown the long way round.
  float out_ = saturate(-ins.z * 0.5 - 0.9);
  float along = step(ins.x, min(p.y + 10.0, 110.0 - p.y));
  float ap = tStripe(ins.z + 2.0, 2.75, max(0.3, max(fx, fy) * 1.5));
  lean += mix(vec2(ap, 0.5 * ap), vec2(0.5 * ap, ap), along) * 0.55 * out_;
  ${wearLean(W)}
  g.relief = (1.0 - 0.45 * g.wear) * clamp(1.0 + 0.1 * b.r, 0.8, 1.2);`;

export const lawnSheen = (W) => /* glsl */ `
// Blades tipped away show their faces and read light.
float tSheen(vec2 lean, vec3 V){
  vec2 away = -V.xy * lean;
  // The axis the eye looks along mostly decides, which evens out a band
  // from one screen edge to the other.
  float kx = smoothstep(0.35, 0.85, abs(V.x) / max(length(V.xy), 1e-3));
  float r = ${pick(W, "0.42", "0.39")} * (away.y * (1.0 - 0.5 * kx) + away.x * (0.4 + 0.8 * kx)) * (1.12 - 0.4 * V.z);
  r -= 0.03 * dot(uSunW.xy, lean);
  return r / (1.0 + abs(r) * 0.7);
}`;

// The start of tLight. Sets L, leafy, graze, g2, s, dAlb.
export const lawnResponse = (W) => /* glsl */ `
  vec3 L = uSunW;
  float leafy = (1.0 - 0.8 * paint) * (1.0 - tCov);
  float graze = 1.0 - saturate(V.z);
  float g2 = graze * graze;
  float s = sheen * leafy * ${W.sheen};
  vec3 dAlb = alb * (1.0 + s) * (vec3(1.0) + vec3(${pick(W, "0.27", "0.22")}, 0.02, ${pick(W, "-0.12", "-0.1")}) * s);
  // A little of the light off a band laid away from the eye is the satin
  // of the leaf faces themselves, paler than the green.
  dAlb += vec3(0.010, 0.013, ${pick(W, "0.007", "0.006")}) * max(s, 0.0) * ${pick(W, "0.95", "0.7")};`;

// The rest of tLight under a clear sun. `amb` sets `amb`.
export const dayLight = (amb) => /* glsl */ `
  // Steeper light response eases off at grazing views, where only tips show.
  float nl = max(0.0, mix(L.z, dot(N, L), 0.8));
  nl = mix(nl, L.z * (1.0 + 0.1 * g2), 0.3 * g2);
  float o = saturate(dot(V, L)); o *= o; o *= o;
  vec3 dir = dAlb * sunL * (nl * sh * 0.3183 * 1.12 * (1.0 + 0.3 * o * leafy));
  float back = saturate(-dot(V.xy, L.xy) * 1.5);
  dir += alb * sunL * vec3(0.13, 0.18, 0.06) * (back * back * g2 * sh * leafy * 1.4);
  vec3 H = normalize(V + L);
  float sp = saturate(dot(N, H)); sp *= sp; sp *= sp; sp *= sp;
  float lobe = (0.004 + 0.019 * g2) * clamp(1.0 + 3.5 * s, 0.3, 2.4);
  vec3 spec = sunL * (sh * sp * lobe);${amb}
  return dir + amb + spec;`;

// Declarations and statements added to the turf's shaders (see glsl.js).
export const hooks = (W) => ({});
// Runtime state of this part (see turf.js).
export const part = (ctx) => null;
