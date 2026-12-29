// Shading and motion shared by the cards and the 3D fans, so the two match.
import { LIGHT_GLSL } from "../../../render/lighting.js";

const FETCH = (name) => `vec4 ${name}F(int i){ return texelFetch(${name}, ivec2(i & 2047, i >> 11), 0); }`;
export const HIST = 12; // samples of recent cheering, over the time a fan takes to change pose

export const COMMON_V = /* glsl */ `
precision highp sampler2D;
uniform highp sampler2D tFan, tPose, tRect, tList;
uniform float uTime, uCheer, uPivot, uViewH;
uniform float uHist[${HIST}];
uniform vec4 uTune; // x: gain that matches cards to 3D fans, y: distance calming, z: width of view blending, w: arm swing
${FETCH("tFan")}
${FETCH("tPose")}
${FETCH("tRect")}
vec2 listAt(){ return texelFetch(tList, ivec2(gl_InstanceID & 2047, gl_InstanceID >> 11), 0).xy; }
${LIGHT_GLSL}
uniform vec3 uSkyAvg;

struct Fan { vec3 pos, root; vec2 fwd; float yaw, scale, mir, seed, front, sides, amp, phase, on, far, sun, push; int pose, pose2, idle, act, kind, actKind, sit; vec3 top, trim, amb; };

float h1(float n){ return fract(sin(n * 91.345) * 47453.5453); }

// How far this fan has moved into its cheering pose: the share of the
// last moments in which the crowd was louder than this fan needs.
float rise(float th){
  float a = uHist[0], acc = 0.0;
  for (int i = 1; i < ${HIST}; i++) {
    float b = uHist[i], lo = min(a, b), hi = max(a, b);
    acc += hi <= th ? 0.0 : lo >= th ? 1.0 : (hi - th) / (hi - lo);
    a = b;
  }
  return smoothstep(0.0, 1.0, acc / ${(HIST - 1).toFixed(1)});
}
float sitOf(int p){ return tPoseF(p * 12).x; }
vec3 rootFor(Fan F, float sit){ return F.root + vec3(F.fwd * F.push * (1.0 - sit), 0.0); }

Fan fanAt(int i){
  int I = i * 7;
  vec4 a = tFanF(I), b = tFanF(I + 1), c = tFanF(I + 2), d = tFanF(I + 3), e = tFanF(I + 4), f = tFanF(I + 5), g = tFanF(I + 6);
  Fan F;
  F.root = a.xyz; F.yaw = a.w; F.scale = abs(b.w); F.mir = sign(b.w); F.seed = b.z;
  F.idle = int(b.x); F.act = int(b.y);
  F.on = rise(c.y);
  F.pose = F.on >= 0.5 ? F.act : F.idle;
  vec4 p = tPoseF(F.pose * 12), pa = tPoseF(F.act * 12);
  F.actKind = int(pa.y); F.pose2 = int(pa.w);
  F.sit = int(p.x); F.kind = int(p.y);
  // Standing people stand in front of the seat.
  F.fwd = vec2(cos(c.w), sin(c.w)); F.push = c.z;
  F.pos = rootFor(F, p.x);
  // With distance, colours settle toward the local average.
  float depth = max(-(viewMatrix * vec4(F.root + vec3(0.0, 0.0, 1.0), 1.0)).z, 0.1);
  F.far = smoothstep(0.0, 1.0, 1.0 - clamp((abs(projectionMatrix[1][1]) * 360.0 / depth - 8.0) / 26.0, 0.0, 1.0)) * uTune.y;
  F.top = mix(d.rgb, g.rgb, F.far * 0.42); F.trim = mix(e.rgb, g.rgb, F.far * 0.55);
  F.front = d.w; F.sides = e.w;
  F.sun = c.x;
  F.amb = f.w > 0.5 ? f.rgb * dot(uSkyAvg, vec3(0.3, 0.6, 0.1)) : uSkyAvg * f.x;
  // Bursts of effort with rests between them.
  float s = F.seed * 100.0;
  float burst = sin(uTime * (0.35 + 0.3 * h1(s)) + s * 3.1) + 0.5 * sin(uTime * 0.83 + s);
  F.amp = smoothstep(-0.9, 0.3, burst + (uCheer - 0.5));
  float rate = F.actKind == 1 ? 2.6 + 0.9 * h1(s + 1.0) : F.actKind == 3 ? 1.3 + 0.5 * h1(s + 1.0) : 1.5 + 0.7 * h1(s + 1.0);
  F.phase = uTime * rate + s;
  return F;
}
// 0 = first key, 1 = second key.
float keyMix(Fan F){
  float w = 0.5 - 0.5 * cos(F.phase * 6.2832);
  if (F.actKind == 1) return w * w * (0.35 + 0.65 * F.amp);
  return mix(0.6, smoothstep(0.0, 1.0, w), F.amp);
}
// Whole-body motion in the fan's own frame (forward, left, up).
// The cheering part is scaled by up.
vec3 bodyMove(vec3 p, Fan F, float hip, float sit, float up){
  float s = F.seed * 100.0, t = uTime;
  float u = max(0.0, p.z - hip * sit);
  float k = u / 1.0;
  float idle = sin(t * (0.5 + 0.4 * h1(s + 2.0)) + s) * 0.7 + sin(t * (1.3 + h1(s + 3.0)) + s * 2.0) * 0.3;
  // Occasional shift of posture.
  float sh = t * 0.11 + s; float posture = mix(h1(floor(sh) + s), h1(floor(sh) + 1.0 + s), smoothstep(0.8, 1.0, fract(sh))) - 0.5;
  float sway = (idle * 0.012 + posture * 0.05) * min(k, 1.6) * (1.0 - F.far);
  float lean = (sin(t * (0.4 + 0.3 * h1(s + 4.0)) + s * 5.0) * 0.012) * k;
  vec3 o = vec3(lean, sway, 0.0);
  if (up > 0.0) {
    float e = F.amp * up;
    if (F.actKind >= 2) {
      float bob = sin(F.phase * 6.2832 + 1.2);
      o.z += mix(0.045, 0.025, sit) * bob * e * smoothstep(0.0, 1.0, u);
      o.y += 0.02 * sin(F.phase * 3.1416) * e * k;
    } else o.x += 0.008 * sin(F.phase * 6.2832) * k * e;
  }
  return o;
}
vec3 toWorld(vec3 l, Fan F){ float c = cos(F.yaw), s = sin(F.yaw); return vec3(c * l.x - s * l.y, s * l.x + c * l.y, l.z); }
vec3 toLocal(vec3 w, Fan F){ float c = cos(F.yaw), s = sin(F.yaw); return vec3(c * w.x + s * w.y, (-s * w.x + c * w.y) * F.mir, w.z); }
float sunOn(Fan F){ return F.sun < 0.0 ? gxBaked(F.root + vec3(0.0, 0.0, 1.4 * F.scale), vec3(0.0)) : F.sun; }
float fwdSun(Fan F){ return clamp(dot(normalize(uSunDir.xy + 1e-5), vec2(cos(F.yaw), sin(F.yaw))) * 0.5 + 0.5, 0.0, 1.0); }
`;

export const COMMON_F = /* glsl */ `
precision highp sampler2D;
${LIGHT_GLSL}
uniform vec3 uSkyAvg;
uniform vec4 uLook; // x: shade from the row in front, y: sky gain, z: rim, w: sun gain
uniform vec4 uTune;
float dither(vec2 g){ return fract(52.9829189 * fract(dot(g, vec2(0.06711056, 0.00583715)))); }
vec3 dress(vec3 alb, vec2 m, vec3 top, vec3 trim, float far){
  alb *= alb;
  vec3 c = alb * (1.0 + m.x * (top / 0.6 - 1.0) + m.y * (trim / 0.6 - 1.0));
  // Skin and hair also draw in toward the average far away.
  return mix(c, top, far * 0.2);
}
// n: world normal. v: toward the eye. h: height above the floor, yards.
// occ: x = someone in the row in front, y = neighbours beside, z = seated.
vec3 shadeFan(vec3 alb, vec3 n, vec3 v, float ao, float h, float sun, vec3 amb, vec3 occ, float fwd, float far){
  ao = mix(ao, 0.7, far * 0.7);
  // The people in front hide the lower body from sun and sky.
  float top = mix(1.15, 0.8, occ.z);
  float crowdAo = mix(1.0, mix(0.42, 1.0, smoothstep(top * 0.3, top * 1.3, h)), max(occ.x * 0.85, occ.y * 0.5));
  float shadowTop = mix(0.6 + 0.5 * fwd, 0.55 + 0.25 * fwd, occ.z);
  float vis = mix(1.0, smoothstep(shadowTop - 0.35, shadowTop + 0.3, h), occ.x * uLook.x);
  float nl = dot(n, uSunDir);
  float diff = clamp((nl + 0.2) / 1.2, 0.0, 1.0);
  float self = smoothstep(0.15, 0.9, ao);
  // Light wrapping round edges when the sun is behind.
  float ndv = clamp(dot(n, v), 0.0, 1.0);
  float back = clamp(dot(-v, uSunDir), 0.0, 1.0);
  float e1 = 1.0 - ndv, e2 = e1 * e1;
  float rim = e2 * e1 * back * back * (0.4 + 0.6 * clamp(nl + 0.6, 0.0, 1.0)) * (1.0 - far);
  vec3 L = uSunCol * 0.3183 * sun * vis * uLook.w;
  vec3 direct = L * diff * mix(0.4, 1.0, self);
  vec3 sky = amb * (0.95 + 0.35 * n.z) * uLook.y;
  vec3 bounce = uSunCol * 0.3183 * sun * 0.05 * (0.6 - 0.4 * n.z) * vec3(1.0, 0.92, 0.85);
  float o = (0.12 + 0.95 * ao) * crowdAo;
  vec3 c = alb * (direct + (sky + bounce) * o);
  c += (alb * 0.8 + 0.03) * L * rim * uLook.z * mix(0.3, 1.0, self);
  c += sky * o * 0.02 * e2 * e2;
  return c;
}
`;

function viewTable(meta) {
  const NA = meta.az.length, NE = meta.el.length;
  const arr = (a) => `float[${a.length}](${a.map((d) => ((d * Math.PI) / 180).toFixed(4)).join(", ")})`;
  return /* glsl */ `
const float AZ[${NA}] = ${arr(meta.az)};
const float EL[${NE}] = ${arr(meta.el)};
uniform vec2 uAtlas;
const int NA = ${NA}, NV = ${NA * NE};
vec3 dirL(float az, float el){ return vec3(cos(el) * cos(az), cos(el) * sin(az), sin(el)); }
`;
}

// vOcc = someone in front, neighbours, seated, sun.
// mode: "warp" bends one baked key smoothly, "flip" swaps between two keys.
export function cardShaders(meta, { mode = "warp" } = {}) {
  const NE = meta.el.length, flipKey = !!meta.flip && mode === "flip";
  const V = (q) => `flat ${q} vec3 vTop, vTrim, vAmb, vView; flat ${q} vec4 vOcc, vMisc, vAng, vMix, vPull; flat ${q} ivec4 vIdx; ${q} vec2 vQ; ${q} vec3 vW; ${q} float vH;`;
  return {
    vertexShader: /* glsl */ `
${COMMON_V}
${viewTable(meta)}
${V("out")}
void pick(float x, bool az, out int i0, out int i1, out float t){
  int n = az ? NA : ${NE};
  i0 = 0; i1 = 0; t = 0.0;
  for (int i = 0; i < n - 1; i++) {
    float a = az ? AZ[i] : EL[i], b = az ? AZ[i + 1] : EL[i + 1];
    if (x > a) { i0 = i; i1 = i + 1; t = clamp((x - a) / (b - a), 0.0, 1.0); }
  }
}
vec4 rectQ(int pose, int vw){ return tRectF((pose * NV + vw) * 2 + 1); }
void main(){
  vec2 iFan = listAt();
  Fan F = fanAt(int(iFan.x));
  float km = keyMix(F);
  int act = ${flipKey ? "km > 0.5 ? F.pose2 : F.act" : "F.act"};
  vec4 pi = tPoseF(F.idle * 12), pa = tPoseF(F.act * 12);
  float sit = mix(pi.x, pa.x, F.on), hip = mix(pi.z, pa.z, F.on);
  vec3 root = rootFor(F, sit);
  vec3 piv = root + vec3(0.0, 0.0, uPivot * F.scale);
  vec3 v = normalize(cameraPosition - piv);
  vec3 l = toLocal(v, F);
  float flip = l.y < 0.0 ? -1.0 : 1.0, sx = flip * F.mir;
  float az = atan(abs(l.y), l.x), el = asin(clamp(l.z, -1.0, 1.0));
  float bw = uTune.z;
  // Fans change view at slightly different angles, so a stand never switches at once.
  vec2 jit = (vec2(h1(F.seed * 7.0), h1(F.seed * 13.0)) - 0.5) * 0.12;
  int a0, a1, e0, e1; float ta, te;
  pick(az + jit.x, true, a0, a1, ta); pick(el + jit.y, false, e0, e1, te);
  int ea = te < 0.5 ? e0 : e1, aa = ta < 0.5 ? a0 : a1;
  int v0 = ea * NA + aa, v1 = v0; float tb = 0.0;
  if (bw > 0.0) {
    ta = smoothstep(0.5 - bw, 0.5 + bw, ta); te = smoothstep(0.5 - bw, 0.5 + bw, te);
    if (abs(ta - 0.5) <= abs(te - 0.5)) { v0 = ea * NA + a0; v1 = ea * NA + a1; tb = ta; }
    else { v0 = e0 * NA + aa; v1 = e1 * NA + aa; tb = te; }
    if (tb > 0.995) { v0 = v1; tb = 0.0; } else if (tb < 0.005) { v1 = v0; tb = 0.0; }
  }
  bool moving = F.on > 0.0 && F.on < 1.0;
  // A fan getting up: both pictures travel together with heads aligned
  // and dissolve briefly half way, so there is no lingering double image.
  bool gets = moving && pi.x != pa.x;
  float tp = smoothstep(gets ? 0.3 : 0.2, gets ? 0.7 : 0.8, F.on);
  float lift = gets ? (tPoseF(F.act * 12 + 1).z - tPoseF(F.idle * 12 + 1).z) * 0.75 * cos(clamp(el, -0.6, 1.0)) : 0.0;
  float l0 = lift * (F.on - (tp >= 1.0 ? 1.0 : 0.0));
  int p0 = tp >= 1.0 ? act : F.idle, p1 = act;
  bool done = tp >= 1.0;
  if (!moving || done) tp = 0.0;
  vec2 ls = vec2(l0, tp > 0.0 ? lift * (F.on - 1.0) : 0.0);
  vec4 q0 = rectQ(p0, v0);
  vec2 lo = q0.xy + vec2(0.0, ls.x), hi = q0.xy + q0.zw + vec2(0.0, ls.x);
  if (tb > 0.0) { vec4 q1 = rectQ(p0, v1); lo = min(lo, q1.xy + vec2(0.0, ls.x)); hi = max(hi, q1.xy + q1.zw + vec2(0.0, ls.x)); }
  if (tp > 0.0) {
    vec4 q1 = rectQ(p1, v0); lo = min(lo, q1.xy + vec2(0.0, ls.y)); hi = max(hi, q1.xy + q1.zw + vec2(0.0, ls.y));
    if (tb > 0.0) { q1 = rectQ(p1, v1); lo = min(lo, q1.xy + vec2(0.0, ls.y)); hi = max(hi, q1.xy + q1.zw + vec2(0.0, ls.y)); }
  }
  vec2 q = mix(lo, hi, position.xy);
  // Card axes follow the eye, held inside the baked range of elevation.
  float elc = clamp(el, EL[0] - 0.3, EL[${NE - 1}] + 0.4);
  vec3 vc = toWorld(dirL(az * sx, elc), F);
  vec3 rt = normalize(cross(vec3(0.0, 0.0, 1.0), vc)), up = cross(vc, rt);
  float d = length(cameraPosition - piv);
  float px = 0.5 * uViewH * abs(projectionMatrix[1][1]) / max(d, 0.5);
  vPull = vec4(done ? 1.0 : 0.0, 0.0, km, 0.0);
  ${mode === "warp" ? "vPull.w = F.on > 0.0 ? 1.0 : 0.0;" : ""}
  vec3 off = (rt * q.x * sx + up * q.y) * F.scale;
  // Where on the body this corner roughly is.
  vec3 ol = toLocal(off, F) / F.scale + vec3(0.0, 0.0, uPivot);
  ol.y *= F.mir;
  vec3 w = piv + off + toWorld(bodyMove(ol, F, hip, sit, F.on), F) * F.scale;
  vW = w; vQ = q; vH = w.z - root.z;
  vTop = F.top; vTrim = F.trim; vAmb = F.amb; vView = v;
  vOcc = vec4(F.front, F.sides, sit, sunOn(F));
  vMisc = vec4(fwdSun(F), iFan.y, log2(1.0 / (F.scale * px) + 1e-6), F.far);
  // Yaw, with the side of the body the atlas view stands for.
  vAng = vec4(cos(F.yaw), sin(F.yaw), sx, flip);
  vIdx = ivec4(p0, p1, v0, v1);
  vMix = vec4(tb, tp, ls);
  vPull.y = uPivot;
  // Pulled toward the eye so steps and seats do not slice the card.
  float dw = length(cameraPosition - w);
  vec3 wd = cameraPosition + (w - cameraPosition) * (1.0 - mix(0.15, 0.25, sit) / max(dw, 1.0));
  gl_Position = projectionMatrix * viewMatrix * vec4(wd, 1.0);
}`,
    fragmentShader: /* glsl */ `
${COMMON_F}
${viewTable(meta)}
${V("in")}
uniform sampler2D tColor, tShade, tMask;
uniform highp sampler2D tRect, tPose;
${FETCH("tRect")}
${FETCH("tPose")}
uniform float uSoft;
out vec4 outC;
vec3 toW(vec3 l){ float c = vAng.x, s = vAng.y; return vec3(c * l.x - s * l.y, s * l.x + c * l.y, l.z); }
vec4 accC; vec3 accN; float accA, accL;
// Adds one baked view of one pose, weighted by w.
void layer(int pose, int vw, vec2 q, float w, bool moving){
  if (w <= 0.0) return;
  vec4 r = tRectF((pose * NV + vw) * 2), b = tRectF((pose * NV + vw) * 2 + 1);
  float az = AZ[vw % NA], el = EL[vw / NA];
  vec3 bl = dirL(az * vAng.w, el);
  vec3 rx = normalize(cross(vec3(0.0, 0.0, 1.0), bl)), ux = cross(bl, rx);
  if (moving && vPull.w > 0.0) {
    // Arms travel along the difference between the two baked keys.
    vec4 W = tPoseF(vIdx.y * 12 + 4), H = tPoseF(vIdx.y * 12 + 5);
    vec3 hc = H.xyz - vec3(0.0, 0.0, vPull.y);
    vec2 a = q - vec2(dot(hc, rx) * vAng.w, dot(hc, ux));
    float wt = H.w > 0.0
      ? 1.0 - smoothstep(H.w * 0.5, H.w, length(a))
      : smoothstep(0.16, 0.36, max(abs(a.x), a.y - 0.05)) * smoothstep(-0.6, -0.2, a.y);
    q -= vec2(W.x * cos(az) * clamp(a.x / 0.12, -1.0, 1.0), dot(vec3(W.y, 0.0, W.z), ux)) * vPull.z * wt;
  }
  vec2 t = (q - b.xy) / b.zw;
  if (t.x < 0.0 || t.y < 0.0 || t.x > 1.0 || t.y > 1.0) return;
  vec2 uv = (r.xy + vec2(t.x, 1.0 - t.y) * r.zw) / uAtlas;
  float far = vMisc.w;
  float lod = max(0.0, vMisc.z + log2(r.z / b.z));
  float lv = min(lod, 3.5);
  vec3 m = textureLod(tMask, uv, lv).rgb;
  if (m.b <= 0.001) return;
  float ml = min(lod + far * 0.6, 3.5);
  vec3 col = textureLod(tColor, uv, ml).rgb, sh = textureLod(tShade, uv, max(0.0, ml - ${(Math.log2(meta.shadeDiv || 1)).toFixed(1)})).rgb;
  accA += m.b * w; accL += lod * m.b * w;
  accC.rgb += dress(col, m.rg, vTop, vTrim, far) * (m.b * w); accC.a += sh.b * (m.b * w);
  vec2 e = (sh.rg * 2.0 - 1.0) * (1.0 - 0.55 * far * uSoft);
  vec3 nv = normalize(vec3(e, sqrt(max(0.02, 1.0 - dot(e, e)))) + vec3(0.0, 0.0, 0.2 * far));
  vec3 F = toW(dirL(az * vAng.z, el)), R = normalize(cross(vec3(0.0, 0.0, 1.0), F));
  accN += (R * vAng.z * nv.x + cross(F, R) * nv.y + F * nv.z) * (m.b * w);
}
void main(){
  accC = vec4(0.0); accN = vec3(0.0); accA = 0.0; accL = 0.0;
  float tb = vMix.x, tp = vMix.y;
  vec2 q0 = vQ - vec2(0.0, vMix.z), q1 = vQ - vec2(0.0, vMix.w);
  bool m0 = vPull.x > 0.5;
  layer(vIdx.x, vIdx.z, q0, (1.0 - tb) * (1.0 - tp), m0);
  layer(vIdx.x, vIdx.w, q0, tb * (1.0 - tp), m0);
  layer(vIdx.y, vIdx.z, q1, (1.0 - tb) * tp, true);
  layer(vIdx.y, vIdx.w, q1, tb * tp, true);
  if (accA <= 0.0) discard;
  float lod = accL / accA;
  // Minified figures lose coverage under a fixed cut; raise the coverage
  // and soften the edge as the mip level rises.
  float soft = clamp((lod - 0.5) / 2.5, 0.0, 1.0) * uSoft;
  float cc = accA * (1.0 + 0.22 * min(lod, 4.0) * uSoft);
  float width = mix(0.3, 0.8, soft), cut = mix(0.5, 0.45, soft);
  float alpha = clamp((cc - cut) / width + 0.5, 0.0, 1.0);
  // While two pictures cross, let each one's outline fade in and out.
  if (tp > 0.0 || tb > 0.0) {
    float xing = min(1.0, 6.0 * max(min(tp, 1.0 - tp), min(tb, 1.0 - tb)));
    alpha = mix(alpha, clamp((cc - 0.12) * 1.35, 0.0, 1.0), xing);
  }
  if (vMisc.y < 1.0 && dither(gl_FragCoord.xy) >= vMisc.y) discard;
  if (alpha < 0.06) discard;
  vec4 c4 = accC / accA;
  vec3 c = shadeFan(c4.rgb, normalize(accN / accA + 1e-4), vView, c4.a, vH, vOcc.w, vAmb, vOcc.xyz, vMisc.x, vMisc.w) * uTune.x;
  outC = vec4(gxAir(c, vW), alpha);
}`,
  };
}

export function meshShaders() {
  const V = (q) => `flat ${q} vec3 vTop, vTrim, vAmb, vView; flat ${q} vec4 vOcc, vMisc; ${q} vec3 vN, vW; ${q} vec4 vT;`;
  return {
    vertexShader: /* glsl */ `
${COMMON_V}
uniform highp sampler2D tMesh;
uniform int uLod;
${FETCH("tMesh")}
${V("out")}
vec3 octd(vec2 e){ e = e * 2.0 - 1.0; vec3 n = vec3(e, 1.0 - abs(e.x) - abs(e.y)); float t = max(-n.z, 0.0); n.xy += vec2(n.x >= 0.0 ? -t : t, n.y >= 0.0 ? -t : t); return normalize(n); }
vec4 unN(float w){ float x = floor(w / 65536.0); w -= x * 65536.0; float y = floor(w / 256.0); w -= y * 256.0; return vec4(octd(vec2(x, y) / 255.0), w / 255.0); }
vec4 at(int pose, int vi){ return tMeshF(int(tPoseF(pose * 12 + 2 + uLod).z) + vi); }
// Turns v by the share t of the turn that takes direction a to b.
vec3 turn(vec3 v, vec3 a, vec3 b, float t){
  vec3 ax = cross(a, b); float sn = length(ax), cs = dot(a, b);
  if (sn < 1e-3) return v;
  ax /= sn; float an = atan(sn, cs) * t, c = cos(an), si = sin(an);
  return v * c + cross(ax, v) * si + ax * dot(ax, v) * (1.0 - c);
}
// Between two poses an arm swings about its shoulder as one piece.
void swing(int A, int B, float side, float w, float t, vec3 pa, vec3 pb, vec3 na, vec3 nb, out vec3 p, out vec3 n){
  int j = side > 0.0 ? 6 : 7;
  vec3 sa = tPoseF(A * 12 + j).xyz, sb = tPoseF(B * 12 + j).xyz, ha = tPoseF(A * 12 + j + 2).xyz, hb = tPoseF(B * 12 + j + 2).xyz;
  vec3 da = normalize(ha - sa + 1e-5), db = normalize(hb - sb + 1e-5);
  // Wide moves pass in front of the body and a little outward.
  float sg = sign(side), cd = dot(da, db), wide = smoothstep(0.9, 0.3, cd);
  vec3 dm = normalize(da + db + vec3(0.8, 0.9 * sg, 0.0) * (1.0 - cd) * 0.5 + vec3(0.01, 0.0, 0.0));
  vec3 dc = t < 0.5 ? turn(da, da, dm, t * 2.0) : turn(dm, dm, db, t * 2.0 - 1.0);
  dc = normalize(mix(turn(da, da, db, t), dc, wide) + 1e-5);
  vec3 q = mix(sa, sb, t) + mix(turn(pa - sa, da, dc, 1.0), turn(pb - sb, db, dc, 1.0), t);
  // Hands close to the shoulder give an unsteady direction.
  w *= smoothstep(0.1, 0.25, min(length(ha - sa), length(hb - sb)));
  p = mix(mix(pa, pb, t), q, w);
  n = mix(mix(na, nb, t), mix(turn(na, da, dc, 1.0), turn(nb, db, dc, 1.0), t), w);
}
void main(){
  vec2 iFan = listAt();
  Fan F = fanAt(int(iFan.x));
  vec4 L = tPoseF(F.idle * 12 + 2 + uLod);
  int tri = gl_VertexID / 3, k = gl_VertexID - tri * 3;
  if (tri >= int(L.w)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (F.mir < 0.0) k = 2 - k;
  vec4 I = tMeshF(int(L.x) + tri);
  vec4 C = tMeshF(int(L.y) + int(k == 0 ? I.x : k == 1 ? I.y : I.z));
  int vi = int(C.x); float side = C.w < 0.0 ? C.w + 2.0 : 0.0, headw = max(C.w, 0.0); // arm weights are stored shifted down by 2
  float t = F.on;
  vec4 i0 = tPoseF(F.idle * 12), i1 = tPoseF(F.act * 12);
  vec3 k0 = tPoseF(F.idle * 12 + 1).xyz, k1 = tPoseF(F.act * 12 + 1).xyz;
  float sit = mix(i0.x, i1.x, t), hip = mix(i0.z, i1.z, t);
  vec3 neck = mix(k0, k1, t), p = vec3(0.0); vec4 NA = vec4(0.0);
  if (t < 1.0) { vec4 P = at(F.idle, vi); p = P.xyz; NA = unN(P.w); }
  if (t > 0.0) {
    float km = keyMix(F);
    vec4 A = at(F.act, vi), B = at(F.pose2, vi), NB = mix(unN(A.w), unN(B.w), km);
    vec3 pb = mix(A.xyz, B.xyz, km);
    if (t < 1.0) { vec3 q = mix(p, pb, t), nq = mix(NA.xyz, NB.xyz, t); if (side != 0.0) swing(F.idle, F.act, side, abs(side) * uTune.w, t, p, pb, NA.xyz, NB.xyz, q, nq); p = q; NA = vec4(nq, mix(NA.w, NB.w, t)); }
    else { p = pb; NA = NB; }
  }
  vec3 n = normalize(NA.xyz + 1e-4);
  if (headw > 0.0) {
    // Glances about.
    float s = F.seed * 100.0, g = uTime * (0.22 + 0.15 * h1(s + 8.0)) + s;
    float turn = (mix(h1(floor(g) * 1.7 + s), h1(floor(g + 1.0) * 1.7 + s), smoothstep(0.82, 1.0, fract(g))) - 0.5) * mix(0.6, F.actKind == 3 ? 0.0 : 0.2, t) * headw;
    mat2 R = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
    p.xy = neck.xy + R * (p.xy - neck.xy); n.xy = R * n.xy;
  }
  p.y *= F.mir; n.y *= F.mir;
  p += bodyMove(p, F, hip, sit, t);
  vec3 root = rootFor(F, sit);
  vec3 w = root + toWorld(p, F) * F.scale;
  vN = toWorld(n, F); vW = w; vT = vec4(C.yz, NA.w, p.z * F.scale);
  vTop = F.top; vTrim = F.trim; vAmb = F.amb; vView = normalize(cameraPosition - root - vec3(0.0, 0.0, uPivot * F.scale));
  vOcc = vec4(F.front, F.sides, sit, sunOn(F));
  vMisc = vec4(fwdSun(F), iFan.y, 0.0, F.far);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`,
    fragmentShader: /* glsl */ `
${COMMON_F}
uniform sampler2D tBody, tBodyMask;
uniform float uMeshAo;
${V("in")}
out vec4 outC;
void main(){
  vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
  vec3 alb = dress(texture(tBody, vT.xy).rgb, texture(tBodyMask, vT.xy).rg, vTop, vTrim, vMisc.w);
  vec3 c = shadeFan(alb, n, vView, clamp(vT.z * uMeshAo, 0.0, 1.0), vT.w, vOcc.w, vAmb, vOcc.xyz, vMisc.x, vMisc.w);
  if (vMisc.y < 1.0 && dither(gl_FragCoord.xy) < 1.0 - vMisc.y) discard;
  outC = vec4(gxAir(c, vW), 1.0);
}`,
  };
}
