// Shader code the ground and the standing blades share, so both agree on
// color, light and paint. `W` is what ../weather/turf.js makes of the
// weather inputs.
import { FIELD_WIDTH as FW, CENTER_X } from "../render/shared.js";
import { marks, FILTER, f } from "./marks.js";

// Yards each tiling map spans.
export const TILE = { canopy: 1.0, tuft: 3.1, macro: 23, scars: 8 };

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
// Each mowing band reads the fine maps from its own offset; the seams hide
// under the yard lines.
vec2 tOff(vec2 p){ float i = floor(p.y / 5.0); return fract(i * vec2(0.371, 0.613)) * 4.0; }

struct Ground { vec3 col; vec2 lean; float wear; float divot; float scuff; float tone; float relief; float live; float soil; float heat; float site; float churn; vec3 mac; };

float tBallD(vec2 p){
  vec2 r = p - uBall.xy, ax = uBallA.xy * 0.7;
  return clamp(dot(r, ax) / max(dot(ax, ax), 1e-6), -1.0, 1.0);
}
// x: sky left open by bodies, y: light left open right at the soles.
vec2 tOpen(vec2 p){
  vec2 c = textureLod(tDyn, (p - uDyn.xy) * uDyn.z, 0.0).rg;
  vec2 o = 1.0 - c;
  vec2 r = p - uBall.xy;
  if (uBallA.w > 0.0 && dot(r, r) < 4.0) {
    // Sky hidden by the ball, treated as a capsule: a tight core where it
    // touches and a soft skirt that widens and fades as it lifts.
    vec3 b = uBall.xyz + uBallA.xyz * 0.7 * tBallD(p);
    float z = max(b.z, uBall.w * 0.7);
    vec2 q = p - b.xy;
    float d = sqrt(dot(q, q) + z * z);
    float occ = uBall.w * uBall.w / (d * d) * (z / d);
    float wide = exp(-dot(q, q) / (uBall.w * uBall.w * 4.0 + z * z)) / (1.0 + z * z * 4.0);
    o.x *= 1.0 - saturate((occ * 1.8 + wide * 0.6) * uBallA.w) * 0.93;
    o.y *= 1.0 - saturate(occ * 1.6 * uBallA.w) * 0.8;
  }
  return o;
}
// The ball's own tight shadow where it meets the grass.
float tBallSun(vec2 p){
  vec2 r = p - uBall.xy;
  if (uBallA.w <= 0.0 || dot(r, r) > 2.25) return 1.0;
  vec2 sq = uBall.xy - uSunW.xy / max(uSunW.z, 0.3) * uBall.z;
  vec2 ax = uBallA.xy * 0.7;
  float tt = clamp(dot(p - sq, ax) / max(dot(ax, ax), 1e-6), -1.0, 1.0);
  float z = max(uBall.z + uBallA.z * 0.7 * tt, 0.02);
  float soft = uBall.w * (0.6 + 2.5 * z);
  return 1.0 - 0.8 * uBallA.w * (1.0 - smoothstep(uBall.w * 0.6, uBall.w + soft, distance(p, sq + ax * tt))) / (1.0 + 10.0 * z * z);
}

// Where the scar map is read. Every ten yards it turns and shifts.
vec2 tScarUv(vec2 p, out float flip){
  float i = floor(p.y / 10.0);
  flip = 1.0 - 2.0 * mod(i, 2.0);
  return p * flip * ST + fract(i * vec2(0.618, 0.382));
}
// Marks in the scar map are ranked by brightness; k reveals that share.
float tRank(float v, float k, float soft){
  float th = 1.02 - 0.74 * k;
  return smoothstep(th - soft, th + soft, v) * step(0.001, k);
}

Ground tFetch(vec2 p, vec2 dx, vec2 dy){
  const vec2 FS = vec2(1.0 / 88.0, 1.0 / 156.0);
  vec3 fld = textureGrad(tFld, gFieldUv(p), dx * FS, dy * FS).rgb;
  float fy = length(vec2(dx.y, dy.y)), fx = length(vec2(dx.x, dy.x));
  float fp = sqrt(length(dx) * length(dy));
  float W = uLook.x;
  vec3 ins = tIn(p);
  Ground g;
  // Broad variation, and mower streaks running across the field.
  vec3 a = tN(textureGrad(tMacro, p * MT, dx * MT, dy * MT).rgb);
  vec3 b = a.grb * 0.6;
  if (uQ.x > 0.5) b = tN(textureGrad(tMacro, ROT2 * p * (MT * 3.7) + 0.37, ROT2 * dx * (MT * 3.7), ROT2 * dy * (MT * 3.7)).rgb);
  g.mac = vec3(a.r, b.g, a.g);
  float live = uQ.z > 0.5 ? textureLod(tLive, (p - uLive.xy) * uLive.zw, 0.0).r : 0.0;
  g.live = live;

  float heat = max(fld.b * smoothstep(0.03, 0.35, fld.r), uLook.z * smoothstep(0.15, 0.8, fld.r));
  heat = max(heat, fld.b * 0.6);
  g.heat = heat;
  g.divot = 0.0; g.scuff = 0.0; g.soil = 0.0; g.site = 0.0; g.churn = 0.0;
  ${W.site}
  float show = saturate(uLook.y * smoothstep(0.08, 0.85, heat + 0.08 * b.g));
  ${W.scars}
  if (show > 0.0) {
    float flip; vec2 su = tScarUv(p, flip);
    vec3 sc = textureGrad(tScar, su, dx * ST, dy * ST).rgb;
    // Far off, filtered marks sink below their rank; lower the bar to match.
    float blur = smoothstep(0.008, 0.08, fp);
    float seam = smoothstep(0.05, 0.4, abs(gNear(p.y, 10.0)));
    float k = show * seam;
    g.divot = tRank(sc.r * (1.0 + 1.6 * blur), k, 0.05 + 0.1 * blur) * (1.0 - 0.35 * blur);
    g.scuff = tRank(sc.g * (1.0 + 0.5 * blur), saturate(k * 1.1 + 0.1 * seam), 0.12 + 0.1 * blur);
    g.soil = (sc.b - 0.5) * 6.25;
    ${W.scarred}
  }

  g.tone = b.r * 0.7 + a.r * 0.6;
  float farK = smoothstep(0.006, 0.05, fp);
  float worn = fld.r * (0.1 + 1.0 * W) * (0.85 + 0.2 * a.g + 0.15 * b.g);
  g.wear = saturate(smoothstep(0.08, 1.0, worn) * (0.2 + 0.8 * W) + g.scuff * (0.15 + 0.3 * W) + live * (0.04 + 0.1 * W));
  float tram = saturate(live * (0.3 + 0.5 * W) + g.scuff * 0.7);
  float hue = saturate(0.45 + (fld.g - 0.5) * 0.6 + a.g * 0.1 * (1.0 + W) + b.g * 0.09);
  vec3 base = mix(vec3(0.032, 0.099, 0.026), vec3(0.046, 0.11, 0.027), hue);
  float even = 0.7 + 0.9 * W;
  base *= max(0.6, 1.0 + (fld.g - 0.5) * 0.22 * even + a.r * (0.04 + 0.015 * farK) * even + b.r * (0.045 + 0.01 * farK) * even);
  g.col = mix(base, vec3(0.068, 0.082, 0.032) * (1.0 + b.r * 0.12), g.wear * 0.8);
  g.col *= 1.0 - 0.05 * tram;

  // Mowing. Bands run across the field every five yards. The lie is turned
  // partly downfield so the stripes read from behind the quarterback too.
  float s = tStripe(p.y, 5.0, max(0.12, fy * 1.5));
  float c = tStripe(p.x - ${f(CENTER_X)} + ${f(FW / 20)}, ${f(FW / 10)}, max(0.6, fx * 1.5));
  float inField = saturate(ins.x * 4.0 + 0.5) * saturate(ins.y * 4.0 + 0.5);
  // Three passes of the mower make one band.
  float pass = tStripe(p.y, ${f(5 / 3)}, max(0.2, fy * 2.0));
  vec2 lean = vec2(0.85 * s + 0.14 * c, 1.0 * s + 0.06 * c) * inField;
  lean *= 1.0 + 0.1 * pass + (0.07 + 0.12 * W) * a.b + (0.04 + 0.1 * W) * b.b;
  // The apron is mown the long way round.
  float out_ = saturate(-ins.z * 0.5 - 0.9);
  float along = step(ins.x, min(p.y + 10.0, 110.0 - p.y));
  float ap = tStripe(ins.z + 2.0, 2.75, max(0.3, max(fx, fy) * 1.5));
  lean += mix(vec2(ap, 0.5 * ap), vec2(0.5 * ap, ap), along) * 0.55 * out_;
  g.lean = lean * (1.0 - 0.6 * tram) * (1.0 - 0.5 * g.wear);
  g.relief = (1.0 - 0.45 * g.wear) * clamp(1.0 + 0.1 * b.r, 0.8, 1.2);
  ${W.fetch}
  return g;
}

// Blades tipped away show their faces and read light.
float tSheen(vec2 lean, vec3 V){
  vec2 away = -V.xy * lean;
  // The axis the eye looks along mostly decides, which evens out a band
  // from one screen edge to the other.
  float kx = smoothstep(0.35, 0.85, abs(V.x) / max(length(V.xy), 1e-3));
  float r = 0.39 * (away.y * (1.0 - 0.5 * kx) + away.x * (0.4 + 0.8 * kx)) * (1.12 - 0.4 * V.z);
  r -= 0.03 * dot(uSunW.xy, lean);
  return r / (1.0 + abs(r) * 0.7);
}

vec3 tMore = vec3(0.0); // radiance the other floodlight banks draw off a white face
float tCov = 0.0;       // share of this point under snow
${W.pars}
vec3 tLight(vec3 alb, vec3 N, vec3 V, float sh, float ao, float sheen, float paint, vec3 sunL, vec3 irr){
  vec3 L = uSunW;
  float leafy = (1.0 - 0.8 * paint) * (1.0 - tCov);
  float graze = 1.0 - saturate(V.z);
  float g2 = graze * graze;
  float s = sheen * leafy * ${W.sheen};
  vec3 dAlb = alb * (1.0 + s) * (vec3(1.0) + vec3(0.22, 0.02, -0.1) * s);
  // A little of the light off a band laid away from the eye is the satin
  // of the leaf faces themselves, paler than the green.
  dAlb += vec3(0.010, 0.013, 0.006) * max(s, 0.0) * 0.7;
${W.light}
}

vec3 tSoil(Ground g){ return ${W.soil} * (1.0 + 0.22 * g.soil + 0.08 * g.tone); }

// grass: albedo of the turf here. keep: how much paint the blades hold.
// shade: the canopy's own light and dark, carried into the paint.
vec3 tPaint(vec3 grass, Ground g, vec2 p, vec2 dx, vec2 dy, vec2 ft, float cov, float shade, out float painted){
  vec3 ins = tIn(p);
  float bpx = abs(ins.x - ins.z) < 1e-3 ? ft.x : ft.y;
  float onField = gEdge(ins.z, bpx);
  float keep = cov * (1.0 - 0.22 * g.wear) * (1.0 - 0.9 * g.divot);
  // The apron is a deeper, cooler cut.
  vec3 alb = grass * mix(vec3(0.74, 0.8, 0.8), vec3(1.0), onField);
  painted = 0.0;
  float zone = gEdge(-ins.y, ft.y) * onField;
  ${W.under}
  if (zone > 0.0) {
    vec2 z = gZone(p);
    vec2 wd = gWord(z, dx, dy, ft), tr = gTrim(z, ft);
    vec3 zc = uZone * mix(0.86, 1.08, tr.y);
    zc = mix(mix(zc, uTrim, tr.x), uEdge, wd.y);
    zc = mix(zc, uText, wd.x);
    painted = zone * mix(1.0, keep, 0.5);
    alb = mix(alb, zc * shade * (1.0 + 0.025 * g.tone), painted);
    ${W.zone}
  }
  vec2 num = gNums(p, dx, dy, ft);
  float ln = max(gLines(p, ft, ins.x, ins.y, onField), num.x);
${W.lines}
  // The team areas, between the thirty-yard lines.
  if (ins.x < -2.5 && ins.x > -11.5 && abs(p.y - 50.0) < 21.5) {
    float o = -ins.x, e = 20.0 - abs(p.y - 50.0);
    float front = gBand(o - 4.0, LW, ft.x) * gTrain(p.y, 1.0, 0.17, ft.y) * gEdge(e, ft.y);
    float ends = gBand(e, LW, ft.y) * gTrain(o, 1.0, 0.17, ft.x) * gEdge(o - 2.0, ft.x) * gEdge(10.5 - o, ft.x);
    float back = gBand(o - 10.5, LW, ft.x) * gTrain(p.y, 1.0, 0.17, ft.y) * gEdge(e, ft.y);
    float dash = max(front, max(ends, back)) * ${W.snow ? "0.8" : "keep"};
    alb = mix(alb, ${W.snow ? "TLINE" : "vec3(0.62, 0.46, 0.06)"} * shade, dash);
    painted = max(painted, dash);
  }
  ${W.over}
  return alb;
}
${overlay(W)}
`;
