// Shading and motion shared by the cards and the 3D fans, so the two match.
import { LIGHT_GLSL } from "../../../render/lighting.js";

const FETCH = (name) => `vec4 ${name}F(int i){ return texelFetch(${name}, ivec2(i & 2047, i >> 11), 0); }`;

export const COMMON_V = /* glsl */ `
precision highp sampler2D;
uniform highp sampler2D tFan, tPose, tRect, tList;
uniform float uTime, uCheer, uPivot;
${FETCH("tFan")}
${FETCH("tPose")}
${FETCH("tRect")}
vec2 listAt(){ return texelFetch(tList, ivec2(gl_InstanceID & 2047, gl_InstanceID >> 11), 0).xy; }
${LIGHT_GLSL}
uniform vec3 uSkyAvg;

struct Fan { vec3 pos; float yaw, scale, mir, seed, front, sides, amp, phase, on; int pose, pose2, kind, sit; vec3 top, trim, amb; float sun; };

float h1(float n){ return fract(sin(n * 91.345) * 47453.5453); }

Fan fanAt(int i){
  vec4 a = tFanF(i * 6), b = tFanF(i * 6 + 1), c = tFanF(i * 6 + 2), d = tFanF(i * 6 + 3), e = tFanF(i * 6 + 4), f = tFanF(i * 6 + 5);
  Fan F;
  F.pos = a.xyz; F.yaw = a.w; F.scale = abs(b.w); F.mir = sign(b.w); F.seed = b.z;
  F.on = step(c.y, uCheer);
  F.pose = int(F.on > 0.5 ? b.y : b.x);
  vec4 p = tPoseF(F.pose * 8);
  F.sit = int(p.x); F.kind = int(p.y); F.pose2 = int(max(p.w, 0.0)); if (p.w < 0.0) F.pose2 = F.pose;
  // Standing people stand in front of the seat.
  vec2 fw = vec2(cos(c.w), sin(c.w));
  F.pos.xy += fw * (F.sit == 1 ? 0.0 : c.z);
  F.top = d.rgb; F.front = d.w; F.trim = e.rgb; F.sides = e.w;
  F.sun = c.x < 0.0 ? -1.0 : c.x;
  F.amb = f.w > 0.5 ? f.rgb : uSkyAvg * f.x;
  // Bursts of effort with rests between them.
  float s = F.seed * 100.0;
  float burst = sin(uTime * (0.35 + 0.3 * h1(s)) + s * 3.1) + 0.5 * sin(uTime * 0.83 + s);
  F.amp = smoothstep(-0.9, 0.3, burst + (uCheer - 0.5));
  float rate = F.kind == 1 ? 2.6 + 0.9 * h1(s + 1.0) : F.kind == 3 ? 1.3 + 0.5 * h1(s + 1.0) : 1.5 + 0.7 * h1(s + 1.0);
  F.phase = uTime * rate + s;
  return F;
}
// 0 = first key, 1 = second key.
float keyMix(Fan F){
  if (F.kind == 0) return 0.0;
  float w = 0.5 - 0.5 * cos(F.phase * 6.2832);
  if (F.kind == 1) return w * w * (0.35 + 0.65 * F.amp);
  return mix(0.6, smoothstep(0.0, 1.0, w), F.amp);
}
// Whole-body motion in the fan's own frame (forward, left, up).
vec3 bodyMove(vec3 p, Fan F, float hip){
  float s = F.seed * 100.0, t = uTime;
  float base = F.sit == 1 ? hip : 0.0;
  float u = max(0.0, p.z - base);
  float k = u / 1.0;
  float idle = sin(t * (0.5 + 0.4 * h1(s + 2.0)) + s) * 0.7 + sin(t * (1.3 + h1(s + 3.0)) + s * 2.0) * 0.3;
  // Occasional shift of posture.
  float sh = t * 0.11 + s; float posture = mix(h1(floor(sh) + s), h1(floor(sh) + 1.0 + s), smoothstep(0.8, 1.0, fract(sh))) - 0.5;
  float sway = (idle * 0.012 + posture * 0.05) * k;
  float lean = (sin(t * (0.4 + 0.3 * h1(s + 4.0)) + s * 5.0) * 0.012) * k;
  vec3 o = vec3(lean, sway, 0.0);
  if (F.kind >= 2) {
    float bob = sin(F.phase * 6.2832 + 1.2);
    o.z += (F.sit == 1 ? 0.02 : 0.035) * bob * F.amp * smoothstep(0.0, 1.0, u);
    o.y += 0.02 * sin(F.phase * 3.1416) * F.amp * k;
  } else if (F.kind == 1) o.x += 0.006 * sin(F.phase * 6.2832) * k * F.amp;
  return o;
}
vec3 toWorld(vec3 l, Fan F){ float c = cos(F.yaw), s = sin(F.yaw); return vec3(c * l.x - s * l.y, s * l.x + c * l.y, l.z); }
`;

export const COMMON_F = /* glsl */ `
precision highp sampler2D;
${LIGHT_GLSL}
uniform vec3 uSkyAvg;
uniform vec4 uLook;
float dither(vec2 g){ return fract(52.9829189 * fract(dot(g, vec2(0.06711056, 0.00583715)))); }
vec3 dress(vec3 alb, vec2 m, vec3 top, vec3 trim){
  alb *= alb;
  vec3 c = alb * (1.0 + m.x * (top / 0.6 - 1.0) + m.y * (trim / 0.6 - 1.0));
  return c;
}
// n: world normal. v: toward the eye. h: height above the floor, yards.
// occ: x = someone in the row in front, y = neighbours beside, z = seated.
vec3 shadeFan(vec3 alb, vec3 n, vec3 v, float ao, float h, float sun, vec3 amb, vec3 occ, float fwdSun){
  // The people in front hide the lower body from sun and sky.
  float top = mix(1.15, 0.8, occ.z);
  float crowdAo = mix(1.0, mix(0.42, 1.0, smoothstep(top * 0.3, top * 1.3, h)), max(occ.x * 0.85, occ.y * 0.5));
  float shadowTop = mix(0.6 + 0.5 * fwdSun, 0.55 + 0.25 * fwdSun, occ.z);
  float vis = mix(1.0, smoothstep(shadowTop - 0.35, shadowTop + 0.3, h), occ.x * uLook.x);
  float nl = dot(n, uSunDir);
  float diff = clamp((nl + 0.18) / 1.18, 0.0, 1.0);
  float self = smoothstep(0.15, 0.85, ao);
  // Light wrapping round edges when the sun is behind.
  float ndv = clamp(dot(n, v), 0.0, 1.0);
  float back = clamp(dot(-v, uSunDir), 0.0, 1.0);
  float e1 = 1.0 - ndv, e2 = e1 * e1;
  float rim = e2 * e1 * back * back * (0.4 + 0.6 * clamp(nl + 0.6, 0.0, 1.0));
  vec3 L = uSunCol * 0.3183 * sun * vis;
  vec3 direct = L * diff * mix(0.3, 1.0, self);
  vec3 sky = amb * (0.8 + 0.4 * n.z) * uLook.y;
  // Bounce off the lit crowd and concrete.
  vec3 bounce = uSunCol * 0.3183 * sun * 0.07 * (0.6 - 0.4 * n.z) * vec3(1.0, 0.92, 0.85);
  float o = (0.1 + 0.95 * ao) * crowdAo;
  vec3 c = alb * (direct + (sky + bounce) * o);
  c += (alb * 0.8 + 0.03) * L * rim * uLook.z * mix(0.3, 1.0, self);
  c += sky * o * 0.03 * e2 * e2;
  return c;
}
`;

// Picks the baked view nearest the eye. Shared so 3D fans can borrow the
// same baked detail as their cards.
function viewCode(meta) {
  const NA = meta.az.length, NE = meta.el.length;
  const arr = (a) => `float[${a.length}](${a.map((d) => ((d * Math.PI) / 180).toFixed(4)).join(", ")})`;
  return /* glsl */ `
const float AZ[${NA}] = ${arr(meta.az)};
const float EL[${NE}] = ${arr(meta.el)};
uniform vec2 uAtlas;
void pick(float x, bool az, out int i0, out int i1, out float t){
  int n = az ? ${NA} : ${NE};
  i0 = 0; i1 = 0; t = 0.0;
  for (int i = 0; i < n - 1; i++) {
    float a = az ? AZ[i] : EL[i], b = az ? AZ[i + 1] : EL[i + 1];
    if (x > a) { i0 = i; i1 = i + 1; t = clamp((x - a) / (b - a), 0.0, 1.0); }
  }
}
vec3 dirL(float az, float el){ return vec3(cos(el) * cos(az), cos(el) * sin(az), sin(el)); }
// World vector into the fan's (mirrored) frame.
vec3 toLocal(vec3 w, Fan F){ float c = cos(F.yaw), s = sin(F.yaw); return vec3(c * w.x + s * w.y, (-s * w.x + c * w.y) * F.mir, w.z); }
vec2 jitter(Fan F){ return (vec2(h1(F.seed * 7.0), h1(F.seed * 13.0)) - 0.5) * 0.12; }
float sunOn(Fan F){ return F.sun < 0.0 ? gxBaked(F.pos + vec3(0.0, 0.0, (F.sit == 1 ? 1.2 : 1.6) * F.scale), vec3(0.0)) : F.sun; }
float fwdSun(Fan F){ return clamp(dot(normalize(uSunDir.xy + 1e-5), vec2(cos(F.yaw), sin(F.yaw))) * 0.5 + 0.5, 0.0, 1.0); }
vec2 uvAt(vec4 r, vec4 q, vec2 p){ vec2 t = (p - q.xy) / q.zw; t.y = 1.0 - t.y; return (r.xy + t * r.zw) / uAtlas; }
`;
}
const ATLAS_F = /* glsl */ `
uniform sampler2D tColor, tShade, tMask;
vec3 unview(vec2 e){ vec2 n = e * 2.0 - 1.0; return normalize(vec3(n, sqrt(max(0.02, 1.0 - dot(n, n))))); }
`;

// Shared varyings: vOcc = someone in front, neighbours, seated, sun.
// mode: "warp" bends one baked key smoothly, "flip" swaps between two keys.
export function cardShaders(meta, { mode = "warp", blend = false } = {}) {
  const NA = meta.az.length, NE = meta.el.length, N = NA * meta.el.length;
  const vary = (q) => `${q} vec3 vTop, vTrim, vAmb, vView, vR, vU, vF; ${q} vec4 vOcc, vMisc;`;
  return {
    vertexShader: /* glsl */ `
${COMMON_V}
${viewCode(meta)}
uniform float uViewH;
${vary("flat out")}
${blend ? "flat out vec4 vA0, vB0;" : ""}
out vec4 vUV; out vec3 vW; out vec2 vHL;
// Arms' motion on cards: offset from the anchor (yards) there, and how far to pull.
out vec2 vWarp; flat out vec4 vPull;
void main(){
  vec2 iFan = listAt();
  Fan F = fanAt(int(iFan.x));
  float hip = tPoseF(F.pose * 4).z;
  float km = keyMix(F);
  int pose = ${meta.flip && mode === "flip" ? "km > 0.5 ? F.pose2 : F.pose" : "F.pose"};
  vec3 piv = F.pos + vec3(0.0, 0.0, uPivot * F.scale);
  vec3 v = normalize(cameraPosition - piv);
  vec3 l = toLocal(v, F);
  float flip = l.y < 0.0 ? -1.0 : 1.0;
  float az = atan(abs(l.y), l.x), el = asin(clamp(l.z, -1.0, 1.0));
  vec2 jit = jitter(F) * ${blend ? "0.0" : "1.0"};
  int a0, a1, e0, e1; float ta, te;
  pick(az + jit.x, true, a0, a1, ta); pick(el + jit.y, false, e0, e1, te);
  int ea = te < 0.5 ? e0 : e1, aa = ta < 0.5 ? a0 : a1;
  int v0 = ea * ${NA} + aa, v1 = v0; float tb = 0.0;
  ${blend ? `v0 = ea * ${NA} + a0; v1 = ea * ${NA} + a1; tb = ta;
  if (te > 0.35 && te < 0.65) { v0 = e0 * ${NA} + aa; v1 = e1 * ${NA} + aa; tb = te; }
  tb = smoothstep(0.35, 0.65, tb);
  if (tb > 0.99) { v0 = v1; tb = 0.0; }
  if (tb < 0.01) { v1 = v0; tb = 0.0; }` : ""}
  vec4 r0 = tRectF((pose * ${N} + v0) * 2), q0 = tRectF((pose * ${N} + v0) * 2 + 1);
  vec2 lo = q0.xy, hi = q0.xy + q0.zw;
  ${blend ? `vec4 r1 = tRectF((pose * ${N} + v1) * 2), q1 = tRectF((pose * ${N} + v1) * 2 + 1);
  lo = min(lo, q1.xy); hi = max(hi, q1.xy + q1.zw); vA0 = vec4(r0.xy / uAtlas, (r0.xy + r0.zw) / uAtlas); vB0 = vec4(r1.xy / uAtlas, (r1.xy + r1.zw) / uAtlas);` : ""}
  vec2 q = mix(lo, hi, position.xy);
  // Card axes follow the eye, held inside the baked range of elevation.
  float sx = flip * F.mir;
  float elc = clamp(el, EL[0] - 0.3, EL[${NE - 1}] + 0.4);
  vec3 vc = toWorld(dirL(az * sx, elc), F);
  vec3 rt = normalize(cross(vec3(0.0, 0.0, 1.0), vc)), up = cross(vc, rt);
  float d = length(cameraPosition - piv);
  float px = 0.5 * uViewH * abs(projectionMatrix[1][1]) / max(d, 0.5);
  float texels = r0.z / q0.z;
  vUV = vec4(uvAt(r0, q0, q), 0.0, 0.0);
  ${blend ? "vUV.zw = uvAt(r1, q1, q);" : ""}
  // Normals are in the baked view's frame.
  int vi = tb < 0.5 ? v0 : v1;
  vF = toWorld(dirL(AZ[vi % ${NA}] * sx, EL[vi / ${NA}]), F);
  vec3 br = normalize(cross(vec3(0.0, 0.0, 1.0), vF));
  vU = cross(vF, br); vR = br * sx;
  vWarp = vec2(0.0); vPull = vec4(0.0);
  ${mode === "warp" ? `if (F.kind > 0) {
    // Arms travel along the difference between the two baked keys.
    vec4 W = tPoseF(F.pose * 8 + 4), H = tPoseF(F.pose * 8 + 5);
    vec3 bl = dirL(AZ[v0 % ${NA}] * flip, EL[v0 / ${NA}]);
    vec3 rx = normalize(cross(vec3(0.0, 0.0, 1.0), bl)), ux = cross(bl, rx);
    // W: outward, forward and upward travel of the hands.
    float side = W.x * cos(AZ[v0 % ${NA}]);
    vec2 dl = vec2(side, dot(vec3(W.y, 0.0, W.z), ux)) * km * texels / uAtlas * vec2(1.0, -1.0);
    vec3 hc = H.xyz - vec3(0.0, 0.0, uPivot);
    vec2 c0 = vec2(dot(hc, rx) * flip, dot(hc, ux));
    vPull = vec4(dl, H.w, 1.0);
    vWarp = q - c0;
  }` : ""}
  vec3 off = (rt * q.x * sx + up * q.y) * F.scale;
  // Where on the body this corner roughly is.
  vec3 ol = toLocal(off, F) / F.scale + vec3(0.0, 0.0, uPivot);
  ol.y *= F.mir;
  vec3 w = piv + off + toWorld(bodyMove(ol, F, hip), F) * F.scale;
  vW = w;
  vHL = vec2(w.z - F.pos.z, log2(texels / (F.scale * px) + 1e-4));
  vTop = F.top; vTrim = F.trim; vAmb = F.amb; vView = v;
  vOcc = vec4(F.front, F.sides, float(F.sit), sunOn(F));
  vMisc = vec4(fwdSun(F), iFan.y, tb, 0.0);
  // Pulled toward the eye so steps and seats do not slice the card.
  float dw = length(cameraPosition - w);
  vec3 wd = cameraPosition + (w - cameraPosition) * (1.0 - (F.sit == 1 ? 0.25 : 0.15) / max(dw, 1.0));
  gl_Position = projectionMatrix * viewMatrix * vec4(wd, 1.0);
}`,
    fragmentShader: /* glsl */ `
${COMMON_F}
${ATLAS_F}
uniform float uSoft;
${vary("flat in")}
${blend ? "flat in vec4 vA0, vB0;\nfloat inside(vec4 b, vec2 t){ return step(b.x, t.x) * step(b.y, t.y) * step(t.x, b.z) * step(t.y, b.w); }" : ""}
in vec4 vUV; in vec3 vW; in vec2 vHL; in vec2 vWarp; flat in vec4 vPull;
out vec4 outC;
void main(){
  float lod = max(0.0, vHL.y);
  float lv = min(lod, 3.5);
  vec2 uv = vUV.xy;
  vec2 pull = vec2(0.0);
  if (vPull.w > 0.0) {
    vec2 a = vWarp;
    float wt = vPull.z > 0.0
      ? 1.0 - smoothstep(vPull.z * 0.5, vPull.z, length(a))
      : smoothstep(0.16, 0.36, max(abs(a.x), a.y - 0.05)) * smoothstep(-0.6, -0.2, a.y);
    pull = vPull.xy * vec2(clamp(a.x / 0.12, -1.0, 1.0), 1.0) * wt;
    uv -= pull;
  }
  vec3 m = textureLod(tMask, uv, lv).rgb, col = textureLod(tColor, uv, lv).rgb, sh = textureLod(tShade, uv, lv).rgb;
  float cov = m.b;
  ${blend ? `{
    vec2 uv1 = vUV.zw - pull;
    cov *= inside(vA0, uv);
    vec3 m1 = textureLod(tMask, uv1, lv).rgb, col1 = textureLod(tColor, uv1, lv).rgb, sh1 = textureLod(tShade, uv1, lv).rgb;
    float w0 = cov * (1.0 - vMisc.z), w1 = m1.b * inside(vB0, uv1) * vMisc.z; cov = w0 + w1;
    float t = w1 / max(cov, 1e-4);
    m = mix(m, m1, t); col = mix(col, col1, t); sh = mix(sh, sh1, t);
  }` : ""}
  // Minified figures lose coverage under a fixed cut; raise the coverage
  // and soften the edge as the mip level rises.
  float far = clamp((lod - 0.5) / 2.5, 0.0, 1.0) * uSoft;
  float cc = cov * (1.0 + 0.22 * min(lod, 4.0) * uSoft);
  float width = mix(0.35, 0.8, far);
  float alpha = clamp((cc - 0.5) / width + 0.5, 0.0, 1.0);
  alpha = vMisc.y < 1.0 && dither(gl_FragCoord.xy) >= vMisc.y ? 0.0 : alpha;
  vec3 nv = unview(sh.rg);
  nv = normalize(mix(nv, vec3(nv.xy * 0.7, nv.z + 0.35), far));
  vec3 n = normalize(vR * nv.x + vU * nv.y + vF * nv.z);
  vec3 alb = dress(col, m.rg, vTop, vTrim);
  vec3 c = shadeFan(alb, n, vView, sh.b, vHL.x, vOcc.w, vAmb, vOcc.xyz, vMisc.x);
  if (alpha < 0.08) discard;
  outC = vec4(gxAir(c, vW), alpha);
}`,
  };
}

export function meshShaders(meta) {
  const NA = meta.az.length, N = NA * meta.el.length;
  const vary = (q) => `${q} vec3 vTop, vTrim, vAmb, vView, vR, vU, vF; ${q} vec4 vOcc, vMisc;`;
  return {
    vertexShader: /* glsl */ `
${COMMON_V}
${viewCode(meta)}
uniform highp sampler2D tMesh;
uniform int uLod;
uniform vec2 uProj;
${FETCH("tMesh")}
${vary("flat out")}
out vec3 vN, vW, vC; out vec4 vM; out vec3 vP;
vec3 octd(vec2 e){ e = e * 2.0 - 1.0; vec3 n = vec3(e, 1.0 - abs(e.x) - abs(e.y)); float t = max(-n.z, 0.0); n.xy += vec2(n.x >= 0.0 ? -t : t, n.y >= 0.0 ? -t : t); return normalize(n); }
vec4 unN(float w){ float x = floor(w / 65536.0); w -= x * 65536.0; float y = floor(w / 256.0); w -= y * 256.0; return vec4(octd(vec2(x, y) / 255.0), w / 255.0); }
void main(){
  vec2 iFan = listAt();
  Fan F = fanAt(int(iFan.x));
  vec4 L = tPoseF(F.pose * 8 + 2 + uLod);
  int tri = gl_VertexID / 3, k = gl_VertexID - tri * 3;
  if (tri >= int(L.w)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (F.mir < 0.0) k = 2 - k;
  vec4 I = tMeshF(int(L.x) + tri);
  int vi = int(k == 0 ? I.x : k == 1 ? I.y : I.z);
  vec4 S0 = tMeshF(int(L.y) + vi * 2), S1 = tMeshF(int(L.y) + vi * 2 + 1);
  vec4 P = tMeshF(int(L.z) + vi), NA = unN(P.w);
  vec3 p = P.xyz, n = NA.xyz;
  vec4 info = tPoseF(F.pose * 8); vec3 neck = tPoseF(F.pose * 8 + 1).xyz;
  // Where this vertex sits in the nearest baked view.
  vec3 v = normalize(cameraPosition - F.pos - vec3(0.0, 0.0, uPivot * F.scale));
  vec3 l = toLocal(v, F);
  float flip = l.y < 0.0 ? -1.0 : 1.0, sx = flip * F.mir;
  int a0, a1, e0, e1; float ta, te;
  pick(atan(abs(l.y), l.x), true, a0, a1, ta); pick(asin(clamp(l.z, -1.0, 1.0)), false, e0, e1, te);
  int vw = (te < 0.5 ? e0 : e1) * ${NA} + (ta < 0.5 ? a0 : a1);
  vec4 r0 = tRectF((F.pose * ${N} + vw) * 2), q0 = tRectF((F.pose * ${N} + vw) * 2 + 1);
  float az = AZ[vw % ${NA}], elv = EL[vw / ${NA}];
  vec3 bl = dirL(az * flip, elv), rx = normalize(cross(vec3(0.0, 0.0, 1.0), bl)), ux = cross(bl, rx);
  vec3 o = P.xyz - vec3(0.0, 0.0, uPivot);
  vec4 at = tPoseF(F.pose * 8 + 6);
  vec4 bits = tMeshF(int(uLod == 0 ? at.x : at.y) + vi / 4);
  float seen = float((int(bits[vi % 4]) >> vw) & 1);
  vP = vec3(uvAt(r0, q0, vec2(dot(o, rx) * flip, dot(o, ux))), step(0.0, dot(n, bl) + 0.2) * seen * uProj.x);
  vF = toWorld(dirL(az * sx, elv), F);
  vec3 br = normalize(cross(vec3(0.0, 0.0, 1.0), vF));
  vU = cross(vF, br); vR = br * sx;
  if (F.kind > 0) {
    float km = keyMix(F);
    vec4 P2 = tMeshF(int(tPoseF(F.pose2 * 8 + 2 + uLod).z) + vi), NB = unN(P2.w);
    p = mix(p, P2.xyz, km); n = normalize(mix(n, NB.xyz, km) + 1e-4); NA.w = mix(NA.w, NB.w, km);
  }
  if (S0.w > 0.0 && F.kind != 3) {
    // Glances about.
    float s = F.seed * 100.0, g = uTime * (0.22 + 0.15 * h1(s + 8.0)) + s;
    float turn = (mix(h1(floor(g) * 1.7 + s), h1(floor(g + 1.0) * 1.7 + s), smoothstep(0.82, 1.0, fract(g))) - 0.5) * (F.kind == 0 ? 0.6 : 0.2) * S0.w;
    mat2 R = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
    p.xy = neck.xy + R * (p.xy - neck.xy); n.xy = R * n.xy;
  }
  p.y *= F.mir; n.y *= F.mir;
  p += bodyMove(p, F, info.z);
  vec3 w = F.pos + toWorld(p, F) * F.scale;
  vN = toWorld(n, F); vW = w; vC = S0.rgb; vM = vec4(S1.xy, NA.w, p.z * F.scale);
  vTop = F.top; vTrim = F.trim; vAmb = F.amb; vView = v;
  vOcc = vec4(F.front, F.sides, float(F.sit), sunOn(F));
  vMisc = vec4(fwdSun(F), iFan.y, 0.0, 0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`,
    fragmentShader: /* glsl */ `
${COMMON_F}
${ATLAS_F}
uniform float uMeshAo;
uniform vec2 uProj;
${vary("flat in")}
in vec3 vN, vW, vC; in vec4 vM; in vec3 vP;
out vec4 outC;
void main(){
  vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
  // Thin stripes cannot be held per vertex; trust them only where clear.
  float tot = vM.x + vM.y, tr = vM.y / max(tot, 1e-3);
  vec2 mk = vec2(1.0 - smoothstep(0.3, 0.6, tr), smoothstep(0.3, 0.6, tr)) * tot;
  vec3 base = dress(vC, mk, vTop, vTrim);
  float ao = clamp(vM.z * uMeshAo, 0.0, 1.0);
  // Detail (faces, folds, stripes) borrowed from the baked view wherever
  // the two agree on what is there.
  vec3 m = textureLod(tMask, vP.xy, 0.0).rgb, col = textureLod(tColor, vP.xy, 0.0).rgb, sh = textureLod(tShade, vP.xy, 0.0).rgb;
  vec3 nv = unview(sh.rg), np = normalize(vR * nv.x + vU * nv.y + vF * nv.z);
  float gap = length(col - vC) * (1.0 - (vM.x + vM.y));
  float same = 1.0 - abs((m.r + m.g) - (vM.x + vM.y));
  float t = smoothstep(0.2, 0.8, vP.z) * smoothstep(0.3, 0.8, m.b) * smoothstep(0.0, 0.5, same) * (1.0 - smoothstep(0.3, 0.5, gap));
  vec3 alb = mix(base, dress(col, m.rg, vTop, vTrim), t);
  n = normalize(mix(n, np, t * uProj.y));
  ao = mix(ao, sh.b, t * 0.85);
  vec3 c = shadeFan(alb, n, vView, ao, vM.w, vOcc.w, vAmb, vOcc.xyz, vMisc.x);
  if (vMisc.y < 1.0 && dither(gl_FragCoord.xy) < 1.0 - vMisc.y) discard;
  outC = vec4(gxAir(c, vW), 1.0);
}`,
  };
}
