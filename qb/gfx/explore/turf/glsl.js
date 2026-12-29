// Shader code every layer of the turf shares, so ground, shells, cards and
// blades agree on color, light and paint.
import { FIELD_WIDTH as FW, CENTER_X } from "../../render/shared.js";
import { MARKS, CELL, f } from "./marks.js";
import { CAN } from "./canopy-meta.js";

const v3 = (a) => `vec3(${a.map(f).join(", ")})`;
export const DEPTH = CAN.depth;

export const COMMON = MARKS + /* glsl */ `
uniform sampler2D tCan, tCanN, tMeso, tClump, tWear, tFld, tNums, tZone, tSoil, tDyn, tLive;
uniform vec3 uZone, uText, uEdge, uTrim, uSunW, uLosC, uGainC;
uniform vec4 uLines;
uniform vec4 uQ;     // x: march steps, y: reach (yd), z: detail 0..2, w: gradient scale
uniform vec4 uDyn;   // contact map: origin, 1/size
uniform vec4 uLive;  // trample map: origin, 1/size
uniform vec4 uLook;  // x: wear 0..1, y: share of cells with a gouge where play is heaviest, z: spread beyond the hotspots
uniform vec4 uBall;  // ball center, half width
uniform vec4 uBallA; // half of the ball's long axis, strength
const float CT = ${f(1 / CAN.tile)};
const vec3 CM = ${v3(CAN.mean)};
const float DEP = ${f(DEPTH)};
const mat2 ROT = mat2(0.6, 0.8, -0.8, 0.6);
const mat2 ROT2 = mat2(0.28, -0.96, 0.96, 0.28);

vec3 tIn(vec2 p){ float x = min(p.x, ${f(FW)} - p.x); return vec3(x, min(p.y, 100.0 - p.y), min(x, min(p.y + 10.0, 110.0 - p.y))); }
// +1 / -1 for alternate bands of width s, box filtered over px.
float tStripe(float v, float s, float px){
  float u = v / s, i = floor(u), fr = u - i;
  float sg = 1.0 - 2.0 * mod(i, 2.0);
  float e = max(px / s, 1e-4);
  return sg * saturate(min(fr, 1.0 - fr) / e * 2.0);
}
// Each mowing band reads the canopy from its own offset; the seams hide
// under the yard lines.
vec2 tOff(vec2 p){ float i = floor(p.y / 5.0); return i * vec2(0.371, 0.613); }

struct Ground { vec3 col; vec2 lean; float wear; float divot; float tone; float relief; float d0; float live; };

float tBallD(vec2 p){
  vec2 r = p - uBall.xy, ax = uBallA.xy * 0.7;
  return clamp(dot(r, ax) / max(dot(ax, ax), 1e-6), -1.0, 1.0);
}
float tOpen(vec2 p){
  float o = 1.0 - textureLod(tDyn, (p - uDyn.xy) * uDyn.z, 0.0).r;
  vec2 r = p - uBall.xy;
  if (uBallA.w > 0.0 && dot(r, r) < 4.0) {
    // Sky hidden by the ball, treated as a capsule: a tight core where it
    // touches and a soft skirt that widens and fades as it lifts.
    vec3 c = uBall.xyz + uBallA.xyz * 0.7 * tBallD(p);
    float z = max(c.z, uBall.w * 0.7);
    vec2 q = p - c.xy;
    float d = sqrt(dot(q, q) + z * z);
    float occ = uBall.w * uBall.w / (d * d) * (z / d);
    float wide = exp(-dot(q, q) / (uBall.w * uBall.w * 4.0 + z * z)) / (1.0 + z * z * 4.0);
    o *= 1.0 - saturate((occ * 1.8 + wide * 0.6) * uBallA.w) * 0.93;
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

vec3 tHash(vec2 c){
  vec3 p3 = fract(vec3(c.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yzz) * p3.zyx);
}
// Cleat gouges. At most one starts in each cell of a slanted grid, and
// only where play gathers. Each reads one of four shapes.
// Returns x: bare soil, y: hollow (<0) or raised lip (>0), z: scuffed grass.
const float GC = 0.7;
vec3 tGouge(vec2 p, float lod){
  vec2 q = ROT * p / GC;
  vec2 b = floor(q - 0.5);
  vec3 o = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    vec2 id = b + vec2(float(i & 1), float(i >> 1));
    vec3 h = tHash(id + 64.0);
    if (h.x > uLook.y) continue;
    vec2 c = id + 0.15 + 0.7 * h.yz;
    vec3 h2 = tHash(id + 211.0);
    float sz = 0.23 + 0.11 * h2.y; // half the atlas cell, in yards
    vec2 l = (q - c) * (GC / sz);
    float rr = dot(l, l);
    if (rr > 0.95) continue;
    vec2 cw = (c * GC) * ROT;
    vec3 f = textureLod(tFld, gFieldUv(cw), 0.0).rgb;
    float heat = max(f.b * smoothstep(0.05, 0.4, f.r), uLook.z * smoothstep(0.15, 0.8, f.r));
    heat = max(heat, f.b * 0.5);
    if (h.x > uLook.y * smoothstep(0.1, 0.9, heat)) continue;
    // Most run along the field, the way players push off.
    float an = 2.498 + (h2.x - 0.5) * 2.2 + step(0.5, fract(h2.z * 7.0)) * 3.1416;
    vec2 cs = vec2(cos(an), sin(an));
    vec2 uv = vec2(cs.x * l.x + cs.y * l.y, cs.x * l.y - cs.y * l.x) * 0.5 + 0.5;
    float k = floor(h2.z * 4.0);
    uv = (clamp(uv, 0.03, 0.97) + vec2(mod(k, 2.0), floor(k / 2.0))) * 0.5;
    vec3 t = textureLod(tWear, uv, min(lod, 5.0)).rgb;
    o.x = max(o.x, t.r); o.y += t.g - 0.5; o.z = max(o.z, t.b);
  }
  return o;
}

Ground tFetch(vec2 p, vec2 dx, vec2 dy){
  const vec2 FS = vec2(1.0 / 88.0, 1.0 / 156.0);
  vec3 fld = textureGrad(tFld, gFieldUv(p), dx * FS, dy * FS).rgb;
  float fy = length(vec2(dx.y, dy.y)), fx = length(vec2(dx.x, dy.x));
  float fp = sqrt(length(dx) * length(dy));
  float farK = smoothstep(0.006, 0.05, fp);
  float W = uLook.x;
  vec3 a, b;
  if (uQ.z > 0.5) {
    a = (textureGrad(tMeso, p * 0.23, dx * 0.23, dy * 0.23).rgb - 0.5) * 5.88;
    b = (textureGrad(tMeso, ROT2 * p * 0.061 + 0.37, dx * 0.061, dy * 0.061).rgb - 0.5) * 5.88;
  } else {
    vec3 m = (textureGrad(tMeso, ROT2 * p * 0.12 + 0.37, dx * 0.12, dy * 0.12).rgb - 0.5) * 5.88;
    a = m; b = m * 0.5;
  }
  vec3 gg = (fld.r + fld.b > 0.02) ? tGouge(p, max(0.0, log2(fp * 1100.0))) : vec3(0.0);
  float live = 0.0;
  if (uQ.z > 1.5) live = textureLod(tLive, (p - uLive.xy) * uLive.zw, 0.0).r;
  Ground g;
  g.live = live;
  g.d0 = gg.y;
  g.tone = a.r + 0.6 * b.r;
  float rough = 1.0 + 1.2 * W; // a worn field is less even
  float worn = fld.r * (0.12 + 1.0 * W) * (0.85 + 0.25 * b.g + 0.15 * a.g);
  g.wear = saturate(smoothstep(0.05, 1.0, worn) * (0.25 + 0.75 * W) + gg.z * (0.4 + 0.35 * W) + live * (0.05 + 0.1 * W));
  g.divot = gg.x;
  float tram = saturate(live * (0.35 + 0.5 * W) + gg.z * 0.8);
  float hue = saturate(0.42 + (fld.g - 0.5) * 0.5 + b.g * 0.1 * rough + a.g * 0.08);
  vec3 base = mix(vec3(0.036, 0.100, 0.027), vec3(0.048, 0.111, 0.028), hue);
  float even = 0.75 + 0.85 * W;
  base *= max(0.5, 1.0 + (fld.g - 0.5) * 0.25 * even + a.r * (0.08 + 0.04 * farK) * (0.85 + 0.3 * W) + b.r * (0.045 + 0.035 * farK) * even);
  g.col = mix(base, vec3(0.070, 0.086, 0.034) * (1.0 + a.r * 0.15), g.wear * 0.8);
  // Mowing. Bands run across the field every five yards. The lie is turned
  // partly downfield so that the stripes read from behind the quarterback
  // as well as from the sideline.
  vec3 ins = tIn(p);
  float s = tStripe(p.y + a.b * 0.025, 5.0, max(0.15, fy * 1.5));
  float c = tStripe(p.x - ${f(CENTER_X)} + ${f(FW / 20)}, ${f(FW / 10)}, max(0.5, fx * 1.5));
  float inField = saturate(ins.x * 4.0 + 0.5) * step(0.0, ins.y);
  // Three passes of a mower make one band.
  float pass = tStripe(p.y, ${f(5 / 3)}, max(0.15, fy * 2.0));
  vec2 lean = vec2(0.8 * s + 0.18 * c, 1.0 * s + 0.08 * c) * inField;
  lean *= 1.0 + 0.08 * pass + (0.05 + 0.1 * W) * a.b + (0.03 + 0.14 * W) * b.b;
  g.lean = lean * (1.0 - 0.6 * tram) * (1.0 - 0.5 * g.wear);
  g.col *= 1.0 - 0.04 * tram;
  g.relief = (1.0 - 0.4 * g.wear) * clamp(1.0 + 0.12 * a.r, 0.75, 1.25);
  return g;
}

// Blades tipped away show their faces and read light.
float tSheen(vec2 lean, vec3 V){
  vec2 away = -V.xy * lean;
  // The axis the eye looks along mostly decides, which evens out a band
  // from one screen edge to the other.
  float kx = smoothstep(0.35, 0.85, abs(V.x) / max(length(V.xy), 1e-3));
  float r = 0.38 * (away.y * (1.0 - 0.5 * kx) + away.x * (0.35 + 0.85 * kx)) * (1.15 - 0.45 * V.z);
  r -= 0.04 * dot(uSunW.xy, lean);
  return r / (1.0 + abs(r) * 0.6);
}

vec3 tLight(vec3 alb, vec3 N, vec3 V, float sh, float ao, float sheen, float paint, vec3 sunL, vec3 irr){
  vec3 L = uSunW;
  float leafy = 1.0 - 0.8 * paint;
  float graze = 1.0 - saturate(V.z);
  float g2 = graze * graze;
  // Steeper light response eases off at grazing views, where only tips show.
  float nl = max(0.0, mix(L.z, dot(N, L), 0.8));
  nl = mix(nl, L.z * (1.0 + 0.1 * g2), 0.3 * g2);
  float s = sheen * leafy;
  vec3 dAlb = alb * (1.0 + s) * (vec3(1.0) + vec3(0.25, 0.0, -0.1) * s);
  float o = saturate(dot(V, L)); o *= o; o *= o;
  vec3 dir = dAlb * sunL * (nl * sh * 0.3183 * 1.12 * (1.0 + 0.3 * o * leafy));
  float back = saturate(-dot(V.xy, L.xy) * 1.5);
  dir += alb * sunL * vec3(0.14, 0.18, 0.06) * (back * back * g2 * sh * leafy);
  vec3 H = normalize(V + L);
  float sp = saturate(dot(N, H)); sp *= sp; sp *= sp; sp *= sp;
  float lobe = (0.004 + 0.012 * g2) * clamp(1.0 + 3.0 * s, 0.3, 2.2);
  vec3 spec = sunL * (sh * sp * lobe);
  vec3 amb = dAlb * irr * (0.3183 * ao * (1.0 + 0.3 * g2 * graze * leafy));
  amb += irr * (0.3183 * 0.012 * g2 * graze * ao);
  return dir + amb + spec;
}
`;

export const PAINT = /* glsl */ `
vec3 tBladeCol(vec3 col, vec3 cn, float k){
  float tone = 1.0 + clamp((cn.g - CM.y) * 2.0, -0.6, 0.7);
  float hue = clamp(cn.b - CM.z, -0.3, 0.3) * k;
  vec3 c = col * max(0.1, 1.0 + (tone - 1.0) * k) * (1.0 + vec3(0.6, 0.08, -0.5) * hue);
  return mix(c, vec3(0.12, 0.11, 0.05) * tone, smoothstep(0.78, 0.95, cn.b) * 0.4 * uLook.x);
}
vec3 tPaint(vec3 grass, Ground g, vec2 p, vec2 dx, vec2 dy, vec2 ft, float sharp, float cov, float shade, out float painted){
  vec3 ins = tIn(p);
  float bpx = abs(ins.x - ins.z) < 1e-3 ? ft.x : ft.y;
  float onField = gEdge(ins.z, bpx);
  float keep = cov * (1.0 - 0.2 * g.wear) * (1.0 - 0.9 * g.divot);
  vec3 alb = grass * mix(0.84, 1.0, onField);
  painted = 0.0;
  float zone = gEdge(-ins.y, ft.y) * onField;
  if (zone > 0.0) {
    vec3 mk = textureGrad(tZone, gZoneUv(p), dx / vec2(${f(FW)}, 10.0), dy / vec2(${f(FW)}, 10.0)).rgb;
    mk = mix(mk, smoothstep(0.3, 0.7, mk), sharp);
    vec3 zc = mix(mix(mix(uZone, uTrim, mk.b), uEdge, mk.g), uText, mk.r);
    painted = zone * mix(1.0, keep, 0.55);
    alb = mix(alb, zc * shade * (1.0 + 0.03 * g.tone), painted);
  }
  float nm; vec2 nuv = gNumUv(p, nm);
  vec2 num = vec2(0.0);
  if (nm > 0.0) {
    num = textureGrad(tNums, nuv, dx.yx / ${f(CELL.w * 3)}, dy.yx / ${f(CELL.w * 3)}).rb;
    num.x = mix(num.x, smoothstep(0.3, 0.7, num.x), sharp);
  }
  float ln = max(gLines(p, ft, ins.x, ins.y, ins.z, bpx, onField), num.x);
  vec3 white = vec3(0.56, 0.57, 0.54) * mix(1.0, shade, 0.9) * (1.0 + 0.025 * g.tone);
  float w = ln * keep;
  alb = mix(alb, white, max(w, num.y * 0.1 * keep));
  painted = max(painted, w);
  if (abs(ins.x + 4.0) < 0.5) {
    float dash = gBand(ins.x + 4.0, 0.06, ft.x) * gBand(gNear(p.y, 1.5), 0.4, ft.y) * step(abs(p.y - 50.0), 25.0) * keep;
    alb = mix(alb, vec3(0.7, 0.5, 0.05) * shade, dash);
    painted = max(painted, dash);
  }
  return alb;
}
vec3 tOverlay(vec3 col, vec2 p, vec2 ft, float lit){
  if (uLines.z < 0.5) return col;
  float da = p.y - uLines.x, db = p.y - uLines.y;
  float r = 0.14 + ft.y;
  if (abs(da) > r && abs(db) > r) return col;
  float inside = gEdge(min(p.x, ${f(FW)} - p.x), ft.x) * 0.82;
  col = mix(col, uLosC * lit, gBand(da, 0.14, ft.y) * inside);
  if (uLines.w > 0.5) col = mix(col, uGainC * lit, gBand(db, 0.14, ft.y) * inside);
  return col;
}
`;
