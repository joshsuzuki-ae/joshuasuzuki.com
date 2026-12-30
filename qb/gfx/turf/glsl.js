// Shader code the ground and the standing blades share, so both agree on
// color, light and paint. `W` is what ../weather/turf.js makes of the
// weather inputs.
import { FIELD_WIDTH as FW, CENTER_X } from "../render/shared.js";
import { marks, FILTER, f } from "./marks.js";
import { canopyHead, CANOPY_TILE } from "./canopy.js";
import { touchPars } from "./contact.js";
import { lawnMacro, lawnFetch, lawnSheen, lawnResponse, MACRO_TILE } from "./lawn.js";
import { paintPars } from "./paint.js";
import { wearPars, wearLive, wearShow, wearScars, wearSoil, SCAR_TILE } from "./wear.js";
import * as blades from "./blades.js";
import * as canopy from "./canopy.js";
import * as contact from "./contact.js";
import * as floods from "./floods.js";
import * as lawn from "./lawn.js";
import * as paint from "./paint.js";
import * as rain from "./rain.js";
import * as snow from "./snow.js";
import * as tiers from "./tiers.js";
import * as wear from "./wear.js";

// Each part of the turf may add to the shaders through hooks(W):
//   head        declarations after the uniforms
//   fields      more fields of `struct Ground`, each ending in ";"
//   fetch       statements at the end of tFetch
//   pars        declarations after tLight
//   ground      statements in the ground's body after W.cover
//   after       statements in the ground's body after W.after, before the overlay
//   blade       statements for a kept blade after W.bladeLit
//   bladeFrag   declarations for the blades' fragment shader
//   bladeBody   statements in the blades' fragment body after the floodlight
// and may keep runtime state through part(ctx), described in turf.js.
export const PARTS = [lawn, canopy, blades, wear, contact, paint, floods, rain, snow, tiers];
const cache = new WeakMap();
export function hook(W, k) {
  let h = cache.get(W);
  if (!h) cache.set(W, (h = PARTS.map((p) => p.hooks(W) || {})));
  return h.map((x) => x[k] || "").filter(Boolean).join("\n");
}

// Yards each tiling map spans.
export const TILE = { ...CANOPY_TILE, macro: MACRO_TILE, scars: SCAR_TILE };

export const overlay = (W) => /* glsl */ `
vec3 tOverlay(vec3 col, vec2 p, vec2 ft, float lit){
  if (uLines.z < 0.5) return col;
  float da = p.y - uLines.x, db = p.y - uLines.y;
  float r = 0.3 + 2.0 * ft.y;
  if (abs(da) > r && abs(db) > r) return col;
  ${W.overlayLit}
  float inside = gEdge(min(p.x, ${f(FW)} - p.x), ft.x);
  ${W.overlayEdge}
  col = mix(col, uLosC * lit, gBand(da, 0.14, ft.y) * inside * ${W.overlayK});
  if (uLines.w > 0.5) col = mix(col, uGainC * lit, gBand(db, 0.14, ft.y) * inside * ${W.overlayK});
  return col;
}
`;
export const overlayOnly = (W) => FILTER + "uniform vec4 uLines;\nuniform vec3 uLosC, uGainC;\n" + overlay(W);

export const common = (W) => W.glsl + /* glsl */ `
uniform sampler2D tCan, tTuft, tMacro, tScar, tFld, tGlyph, tDyn, tLive;
uniform vec3 uZone, uText, uEdge, uTrim, uSunW, uLosC, uGainC;
uniform vec4 uLines;
uniform vec4 uQ;     // x: detail 0..2, y: gradient scale, z: live trample on
uniform vec4 uDyn;   // contact map: origin, 1/size
uniform vec4 uLive;  // trample map: origin, 1/size
uniform vec4 uLook;  // x: wear 0..1, y: share of tears shown, z: spread beyond the hotspots
uniform vec4 uBall;  // ball center, half width
uniform vec4 uBallA; // half of the ball's long axis, strength
uniform vec4 uWord;  // end zone lettering: origin, 1/size
uniform vec4 uWordK; // x: half width of the lettering
${W.head}
${hook(W, "head")}
${marks(W.snow)}
const float CT = ${(1 / TILE.canopy).toFixed(5)};
const float TT = ${(1 / TILE.tuft).toFixed(5)};
const float MT = ${(1 / TILE.macro).toFixed(5)};
const float ST = ${(1 / TILE.scars).toFixed(5)};
const mat2 ROT = mat2(0.6, 0.8, -0.8, 0.6);
const mat2 ROT2 = mat2(0.28, -0.96, 0.96, 0.28);
vec3 tN(vec3 c){ return (c - 0.5) * 6.25; }

vec3 tIn(vec2 p){ float x = min(p.x, ${f(FW)} - p.x); return vec3(x, min(p.y, 100.0 - p.y), min(x, min(p.y + 10.0, 110.0 - p.y))); }
// +1 / -1 for alternate bands of width s, filtered over px.
float tStripe(float v, float s, float px){
  float u = v / s, i = floor(u), fr = u - i;
  float sg = 1.0 - 2.0 * mod(i, 2.0);
  float e = max(px / s, 1e-4);
  return sg * saturate(min(fr, 1.0 - fr) / e * 2.0);
}
${canopyHead(W)}
struct Ground { vec3 col; vec2 lean; float wear; float divot; float scuff; float tone; float relief; float live; float soil; float heat; float site; float churn; vec3 mac; ${hook(W, "fields")} };

${touchPars(W)}
${wearPars(W)}
Ground tFetch(vec2 p, vec2 dx, vec2 dy){
  const vec2 FS = vec2(1.0 / 88.0, 1.0 / 156.0);
  vec3 fld = textureGrad(tFld, gFieldUv(p), dx * FS, dy * FS).rgb;
  float fy = length(vec2(dx.y, dy.y)), fx = length(vec2(dx.x, dy.x));
  float fp = sqrt(length(dx) * length(dy));
  float W = uLook.x;
  vec3 ins = tIn(p);
  Ground g;
${lawnMacro(W)}
${wearLive(W)}
  ${W.site}
${wearShow(W)}
  ${W.scars}
${wearScars(W)}
${lawnFetch(W)}
  ${W.fetch}
  ${hook(W, "fetch")}
  return g;
}

${lawnSheen(W)}
vec3 tMore = vec3(0.0); // radiance the other floodlight banks draw off a white face
float tCov = 0.0;       // share of this point under snow
${W.pars}
vec3 tLight(vec3 alb, vec3 N, vec3 V, float sh, float ao, float sheen, float paint, vec3 sunL, vec3 irr){
${lawnResponse(W)}
${W.light}
}

${hook(W, "pars")}
${wearSoil(W)}
${paintPars(W)}
${overlay(W)}
`;
