// The fine and middle texture of the grass on the ground plane.
import { GATE } from "./tiers.js";
import { bedCover } from "./blades.js";
import { wearGround } from "./wear.js";

// Yards each map spans.
export const CANOPY_TILE = { canopy: 1.0, tuft: 3.1 };

// Declarations before tFetch. tOff(p) is read by the blades too.
export const canopyHead = (W) => /* glsl */ `
// Each mowing band reads the fine maps from its own offset; the seams hide
// under the yard lines.
vec2 tOff(vec2 p){ float i = floor(p.y / 5.0); return fract(i * vec2(0.371, 0.613)) * 4.0; }`;

// In the ground's body, after tFetch. What follows reads nearK, off, tf,
// cn, tone, broad, hv, grain, grass, sunVis, sunL, micro, sheen, nrm and
// under, so keep those names and their ranges. GATE holds the tests that
// drop work on lower tiers.
// Under snow the ground keeps the tuning snow was built on.
export const canopyBody = (W) => body(W, (grass, snow) => (W.snow ? snow : grass));

const body = (W, pick) => /* glsl */ `
float nearK = 1.0 - smoothstep(0.005, 0.016, px);
vec2 off = tOff(gp);
// Tufts of shoots, with a lit and a shaded side.
vec3 tf = tN(textureGrad(tTuft, (gp + off) * TT, gx * TT * 1.1, gy * TT * 1.1).rgb);

// The canopy, seen from above or, at a low angle, from the side the eye is on.
vec3 cn = vec3(0.5);
float tone = 0.0;
float fineK = 1.0 - smoothstep(0.03, 0.05, px);
if (fineK > 0.0) {
  cn = textureGrad(tCan, (gp + off) * CT, gx * CT, gy * CT).rgb;
  float obl = 1.0 - smoothstep(0.45, 0.85, V.z);
  float side = cn.b;
  if (obl > 0.0 && ${GATE.side}) {
    vec2 look = -V.xy;
    float kx = smoothstep(0.35, 0.65, abs(look.x) / max(abs(look.x) + abs(look.y), 1e-4));
    if (look.y < 0.0 && kx < 1.0) {
      const vec2 cy = vec2(CT, -CT);
      side = textureGrad(tCan, (gp + off) * cy, gx * cy, gy * cy).b;
    }
    if (kx > 0.0) {
      vec2 cx = vec2(CT, look.x < 0.0 ? -CT : CT);
      side = mix(side, textureGrad(tCan, (gp.yx + off.yx) * cx + 0.31, gx.yx * cx, gy.yx * cx).b, kx);
    }
  }
  tone = (mix(cn.g, side, obl) - 0.5) * fineK;
  cn = mix(vec3(0.5), cn, fineK);
}
float hv = cn.r;
float midK = smoothstep(0.0025, 0.014, px);
// The tufts several times larger, drawn out the way the mower runs,
// carries texture out to mid field.
float broad = 0.0;
if (${GATE.broad} && midK > 0.0) {
${pick(`  const vec2 K2 = vec2(0.3, 0.42) * TT;`, `  const vec2 K2 = vec2(0.24, 0.42) * CT;`)}
  vec2 m2 = (gp + off * 2.3) * K2;
${pick(`  broad = (textureGrad(tTuft, m2, gx * K2 * 1.3, gy * K2 * 1.3).r - 0.5) * 6.25;`, `  broad = (textureGrad(tCan, m2, gx * K2 * 1.5, gy * K2 * 1.5).g - 0.5) * 9.0;`)}
}
float calm = 1.0 - (0.45 + ${pick("0.06", "0.15")} * lowCam) * smoothstep(0.006, 0.025, px) * (1.0 - 0.6 * uLook.x);
// High cameras have only this texture to show, so it runs stronger there.
float highK = 1.0 - ${pick("0.15", "0.3")} * lowCam;
float mid = (tf.r * mix(${pick("0.07", "0.06")}, 0.2, midK) + broad * ${pick("0.11", "0.1")} * midK) * calm * highK * (1.0 - uSwardCalm.y);
mid = clamp(mid, -0.45, 0.55);
float ck = (2.4 + ${pick("0.3 * (1.0 - smoothstep(0.002, 0.005, px)) + ", "")}1.0 * smoothstep(0.0015, 0.01, px)) * (1.0 - 0.3 * lowCam * smoothstep(0.003, 0.01, px));
float grain = max(0.25, 1.0 + tone * ck + mid);
vec3 grass = g.col * grain * (1.0 + vec3(0.16, 0.015, -0.13) * clamp(tf.r * 0.6 + broad * 0.5 + tone * 4.0, -2.0, 2.0));

float sunVis; vec3 sunL = tSun(sunVis);
float micro = clamp(1.0 - (${pick("0.08", "0.07")} + 0.08 * midK) * ${W.hard} * dot(tf.gb, uSunW.xy), 0.6, 1.4);
if (${GATE.micro} && nearK > 0.0 && sunVis > 0.0) {
  float lod = max(0.0, log2(px * CT * 1024.0));
  float h1 = textureLod(tCan, (gp + off + uSunW.xy / max(uSunW.z, 0.4) * 0.008) * CT, lod + 0.5).r;
  micro *= mix(1.0, clamp(1.0 - (h1 - hv) * 0.7, 0.5, 1.4), nearK * ${W.hard});
}
// Tips catch the sheen of a mown band more than the gaps between them.
float sheen = tSheen(g.lean, V) * clamp(1.0 + (grain - 1.0) * 0.5, 0.7, 1.35);
${pick(`// Clumps lie a little differently from their band, so the sheen breaks up.
sheen += clamp(tf.g * 0.6 + tf.r * 0.5 + broad * 0.5, -2.0, 2.0) * 0.035 * (1.0 - V.z) * (0.5 + 0.5 * midK) * min(1.0, length(g.lean));`, "")}
vec2 nrm = -g.lean * 0.1 - tf.gb * 0.06;
${bedCover(W)}
${wearGround(W)}`;

// Declarations and statements added to the turf's shaders (see glsl.js).
export const hooks = (W) => ({});
// Runtime state of this part (see turf.js).
export const part = (ctx) => null;
