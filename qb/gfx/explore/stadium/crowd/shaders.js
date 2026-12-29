// Shading and motion shared by the cards and the 3D fans, so the two match.
import { LIGHT_GLSL } from "../../../render/lighting.js";

const FETCH = (name) => `vec4 ${name}F(int i){ return texelFetch(${name}, ivec2(i & 2047, i >> 11), 0); }`;

export const COMMON_V = /* glsl */ `
precision highp sampler2D;
uniform highp sampler2D tFan, tPose, tRect;
uniform float uTime, uCheer, uPivot;
${FETCH("tFan")}
${FETCH("tPose")}
${FETCH("tRect")}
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
  vec4 p = tPoseF(F.pose * 4);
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
  return mix(0.75, smoothstep(0.0, 1.0, w), F.amp);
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
  float top = mix(0.95, 0.72, occ.z);
  float crowdAo = mix(1.0, mix(0.45, 1.0, smoothstep(top * 0.2, top * 1.35, h)), max(occ.x * 0.8, occ.y * 0.6));
  float shadowTop = mix(0.55 + 0.5 * fwdSun, 0.5 + 0.25 * fwdSun, occ.z);
  float vis = mix(1.0, smoothstep(shadowTop - 0.35, shadowTop + 0.3, h), occ.x * uLook.x);
  float nl = dot(n, uSunDir);
  float diff = clamp((nl + 0.12) / 1.12, 0.0, 1.0);
  float self = smoothstep(0.1, 0.75, ao);
  // Light wrapping round edges when the sun is behind.
  float ndv = clamp(dot(n, v), 0.0, 1.0);
  float back = clamp(dot(-v, uSunDir), 0.0, 1.0);
  float e1 = 1.0 - ndv, e2 = e1 * e1;
  float rim = e2 * e1 * back * back * (0.4 + 0.6 * clamp(nl + 0.6, 0.0, 1.0));
  vec3 L = uSunCol * 0.3183 * sun * vis;
  vec3 direct = L * diff * mix(0.35, 1.0, self);
  vec3 sky = amb * (0.78 + 0.4 * n.z) * uLook.y;
  // Bounce off the lit crowd and concrete.
  vec3 bounce = uSunCol * 0.3183 * sun * 0.07 * (0.6 - 0.4 * n.z) * vec3(1.0, 0.92, 0.85);
  float o = ao * crowdAo;
  vec3 c = alb * (direct + (sky + bounce) * o);
  c += (alb * 0.8 + 0.03) * L * rim * uLook.z * mix(0.3, 1.0, self);
  c += sky * o * 0.025 * e2 * e2;
  return c;
}
`;

// Shared varyings: vOcc = someone in front, neighbours, seated, sun.
// vMisc = how far the sun is in front, fade, view blend.
export function cardShaders(meta) {
  const NA = meta.az.length, NE = meta.el.length, NV = NA * NE;
  const arr = (a) => `float[${a.length}](${a.map((d) => ((d * Math.PI) / 180).toFixed(4)).join(", ")})`;
  return {
    vertexShader: /* glsl */ `
${COMMON_V}
const float AZ[${NA}] = ${arr(meta.az)};
const float EL[${NE}] = ${arr(meta.el)};
uniform vec2 uAtlas;
uniform float uBlend;
in vec2 iFan;
flat out vec3 vTop, vTrim, vAmb, vView; flat out vec4 vOcc, vMisc;
flat out mat3 vFrame;
flat out vec4 vA0, vB0; // atlas rect and card rect of the two views
out vec4 vUV; out vec3 vW; out vec2 vHL;
vec2 uvAt(vec4 r, vec4 q, vec2 p){ vec2 t = (p - q.xy) / q.zw; t.y = 1.0 - t.y; return (r.xy + t * r.zw) / uAtlas; }

void pick(float x, bool az, out int i0, out int i1, out float t){
  int n = az ? ${NA} : ${NE};
  i0 = 0; i1 = 0; t = 0.0;
  for (int i = 0; i < n - 1; i++) {
    float a = az ? AZ[i] : EL[i], b = az ? AZ[i + 1] : EL[i + 1];
    if (x > a) { i0 = i; i1 = i + 1; t = clamp((x - a) / (b - a), 0.0, 1.0); }
  }
}
vec3 dirL(float az, float el){ return vec3(cos(el) * cos(az), cos(el) * sin(az), sin(el)); }

void main(){
  Fan F = fanAt(int(iFan.x));
  float hip = tPoseF(F.pose * 4).z;
  float km = keyMix(F);
  int pose = km > 0.5 ? F.pose2 : F.pose;
  vec3 piv = F.pos + vec3(0.0, 0.0, uPivot * F.scale);
  vec3 v = normalize(cameraPosition - piv);
  float c = cos(F.yaw), s = sin(F.yaw);
  vec3 l = vec3(c * v.x + s * v.y, (-s * v.x + c * v.y) * F.mir, v.z);
  float flip = l.y < 0.0 ? -1.0 : 1.0;
  float az = atan(abs(l.y), l.x), el = asin(clamp(l.z, -1.0, 1.0));
  vec2 jit = (vec2(h1(F.seed * 7.0), h1(F.seed * 13.0)) - 0.5) * 0.12 * (1.0 - uBlend);
  int a0, a1, e0, e1; float ta, te;
  pick(az + jit.x, true, a0, a1, ta); pick(el + jit.y, false, e0, e1, te);
  int ea = te < 0.5 ? e0 : e1, aa = ta < 0.5 ? a0 : a1;
  int v0 = ea * ${NA} + a0, v1 = ea * ${NA} + a1; float tb = ta;
  if (te > 0.3 && te < 0.7) { v0 = e0 * ${NA} + aa; v1 = e1 * ${NA} + aa; tb = te; }
  if (uBlend < 0.5) { v0 = ea * ${NA} + aa; v1 = v0; tb = 0.0; }
  tb = smoothstep(0.3, 0.7, tb);
  if (tb > 0.99) { v0 = v1; tb = 0.0; }
  vec4 r0 = tRectF((pose * ${NV} + v0) * 2), q0 = tRectF((pose * ${NV} + v0) * 2 + 1);
  vec4 r1 = tRectF((pose * ${NV} + v1) * 2), q1 = tRectF((pose * ${NV} + v1) * 2 + 1);
  if (tb <= 0.01) { tb = 0.0; q1 = q0; r1 = r0; }
  vec2 lo = min(q0.xy, q1.xy), hi = max(q0.xy + q0.zw, q1.xy + q1.zw);
  vec2 q = mix(lo, hi, position.xy);
  // Card axes follow the eye, held inside the baked range of elevation.
  float elc = clamp(el, EL[0] - 0.3, EL[${NE - 1}] + 0.4);
  vec3 vc = toWorld(dirL(az * flip * F.mir, elc), F);
  vec3 rt = normalize(cross(vec3(0.0, 0.0, 1.0), vc)), up = cross(vc, rt);
  float sx = flip * F.mir;
  vec3 off = (rt * q.x * sx + up * q.y) * F.scale;
  // Where on the body this corner roughly is.
  vec3 ol = vec3(c * off.x + s * off.y, -s * off.x + c * off.y, off.z) / F.scale + vec3(0.0, 0.0, uPivot);
  vec3 w = piv + off + toWorld(bodyMove(ol, F, hip), F) * F.scale;
  vUV = vec4(uvAt(r0, q0, q), uvAt(r1, q1, q)); vW = w;
  // Mip level from the card's texel density and its size on screen (a 1000 px tall view).
  float px = 500.0 * abs(projectionMatrix[1][1]) / max(length(cameraPosition - piv), 0.5);
  vHL = vec2(w.z - F.pos.z, 0.5 * log2((r0.z * r0.w) / (q0.z * q0.w * F.scale * F.scale) / (px * px) + 1e-4));
  vA0 = r0; vB0 = r1; 
  // Normals are in the baked view's frame.
  int vi = tb < 0.5 ? v0 : v1;
  vec3 bv = toWorld(dirL(AZ[vi % ${NA}] * sx, EL[vi / ${NA}]), F);
  vec3 br = normalize(cross(vec3(0.0, 0.0, 1.0), bv)), bu = cross(bv, br);
  vFrame = mat3(br * sx, bu, bv);
  float sun = F.sun < 0.0 ? gxBaked(F.pos + vec3(0.0, 0.0, (F.sit == 1 ? 1.2 : 1.6) * F.scale), vec3(0.0)) : F.sun;
  vTop = F.top; vTrim = F.trim; vAmb = F.amb; vView = v;
  vOcc = vec4(F.front, F.sides, float(F.sit), sun);
  vMisc = vec4(clamp(dot(normalize(uSunDir.xy + 1e-5), vec2(c, s)) * 0.5 + 0.5, 0.0, 1.0), iFan.y, tb, 0.0);
  // Pulled toward the eye so steps and seats do not slice the card.
  float d = length(cameraPosition - w);
  vec3 wd = cameraPosition + (w - cameraPosition) * (1.0 - (F.sit == 1 ? 0.25 : 0.15) / max(d, 1.0));
  gl_Position = projectionMatrix * viewMatrix * vec4(wd, 1.0);
}`,
    fragmentShader: /* glsl */ `
${COMMON_F}
uniform sampler2D tColor, tShade, tMask;
uniform vec2 uAtlas;
uniform float uSoft;
flat in vec3 vTop, vTrim, vAmb, vView; flat in vec4 vOcc, vMisc;
flat in mat3 vFrame;
flat in vec4 vA0, vB0;
in vec4 vUV; in vec3 vW; in vec2 vHL;
out vec4 outC;
float inside(vec4 r, vec2 uv){
  vec2 t = (uv * uAtlas - r.xy) / r.zw;
  return step(0.0, min(t.x, t.y)) * step(max(t.x, t.y), 1.0);
}
void main(){
  float in0 = vMisc.z > 0.0 ? inside(vA0, vUV.xy) : 1.0; vec2 uv = vUV.xy;
  float lod = max(0.0, vHL.y);
  float lv = min(lod, 4.0);
  vec3 m = textureLod(tMask, uv, lv).rgb;
  float cov = m.b * in0;
  vec3 col = textureLod(tColor, uv, lv).rgb, sh = textureLod(tShade, uv, lv).rgb;
  if (vMisc.z > 0.0) {
    vec2 uv1 = vUV.zw; float in1 = inside(vB0, uv1), lv1 = lv;
    vec3 m1 = textureLod(tMask, uv1, lv1).rgb;
    float c1 = m1.b * in1;
    vec3 col1 = textureLod(tColor, uv1, lv1).rgb, sh1 = textureLod(tShade, uv1, lv1).rgb;
    float w0 = cov * (1.0 - vMisc.z), w1 = c1 * vMisc.z; cov = w0 + w1;
    float t = w1 / max(cov, 1e-4);
    m = mix(m, m1, t); col = mix(col, col1, t); sh = mix(sh, sh1, t);
  }
  // Minified figures lose coverage under a fixed cut; lower the cut and
  // soften the edge as the mip level rises.
  float far = clamp(lod / 3.0, 0.0, 1.0) * uSoft;
  float cut = mix(0.5, 0.32, far);
  float width = mix(0.4, 0.6, far);
  float alpha = clamp((cov - cut) / width + 0.5, 0.0, 1.0) * step(0.03, cov);
  vec2 nxy = sh.rg * 2.0 - 1.0;
  vec3 nv = normalize(vec3(nxy, sqrt(max(0.02, 1.0 - dot(nxy, nxy)))));
  nv = normalize(mix(nv, vec3(nxy * 0.8, nv.z + 0.3), far));
  vec3 alb = dress(col, m.rg, vTop, vTrim);
  vec3 c = shadeFan(alb, normalize(vFrame * nv), vView, sh.b, vHL.x, vOcc.w, vAmb, vOcc.xyz, vMisc.x);
  if (alpha < 0.04 || (vMisc.y < 1.0 && dither(gl_FragCoord.xy) >= vMisc.y)) discard;
  outC = vec4(gxAir(c, vW), alpha);
}`,
  };
}

export function meshShaders() {
  return {
    vertexShader: /* glsl */ `
${COMMON_V}
uniform highp sampler2D tMesh;
uniform int uLod;
${FETCH("tMesh")}
in vec2 iFan;
flat out vec3 vTop, vTrim, vAmb, vView; flat out vec4 vOcc, vMisc;
out vec3 vN, vW, vC; out vec4 vM;
vec3 octd(vec2 e){ e = e * 2.0 - 1.0; vec3 n = vec3(e, 1.0 - abs(e.x) - abs(e.y)); float t = max(-n.z, 0.0); n.xy += vec2(n.x >= 0.0 ? -t : t, n.y >= 0.0 ? -t : t); return normalize(n); }
vec4 unN(float w){ float x = floor(w / 65536.0); w -= x * 65536.0; float y = floor(w / 256.0); w -= y * 256.0; return vec4(octd(vec2(x, y) / 255.0), w / 255.0); }
void main(){
  Fan F = fanAt(int(iFan.x));
  vec4 L = tPoseF(F.pose * 4 + 2 + uLod);
  int tri = gl_VertexID / 3, k = gl_VertexID - tri * 3;
  if (tri >= int(L.w)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (F.mir < 0.0) k = 2 - k;
  vec4 I = tMeshF(int(L.x) + tri);
  int vi = int(k == 0 ? I.x : k == 1 ? I.y : I.z);
  vec4 S0 = tMeshF(int(L.y) + vi * 2), S1 = tMeshF(int(L.y) + vi * 2 + 1);
  vec4 P = tMeshF(int(L.z) + vi), NA = unN(P.w);
  vec3 p = P.xyz, n = NA.xyz;
  vec4 info = tPoseF(F.pose * 4); vec3 neck = tPoseF(F.pose * 4 + 1).xyz;
  if (F.kind > 0) {
    float km = keyMix(F);
    vec4 P2 = tMeshF(int(tPoseF(F.pose2 * 4 + 2 + uLod).z) + vi), NB = unN(P2.w);
    p = mix(p, P2.xyz, km); n = normalize(mix(n, NB.xyz, km) + 1e-4); NA.w = mix(NA.w, NB.w, km);
  }
  if (S0.w > 0.0 && F.kind != 3) {
    // Glances about.
    float s = F.seed * 100.0, g = uTime * (0.22 + 0.15 * h1(s + 8.0)) + s;
    float a = (mix(h1(floor(g) * 1.7 + s), h1(floor(g + 1.0) * 1.7 + s), smoothstep(0.82, 1.0, fract(g))) - 0.5) * (F.kind == 0 ? 0.7 : 0.25) * S0.w;
    mat2 R = mat2(cos(a), sin(a), -sin(a), cos(a));
    p.xy = neck.xy + R * (p.xy - neck.xy); n.xy = R * n.xy;
  }
  p.y *= F.mir; n.y *= F.mir;
  p += bodyMove(p, F, info.z);
  vec3 w = F.pos + toWorld(p, F) * F.scale;
  vN = toWorld(n, F); vW = w; vC = S0.rgb; vM = vec4(S1.xy, NA.w, p.z * F.scale);
  float sun = F.sun < 0.0 ? gxBaked(F.pos + vec3(0.0, 0.0, (F.sit == 1 ? 1.2 : 1.6) * F.scale), vec3(0.0)) : F.sun;
  vTop = F.top; vTrim = F.trim; vAmb = F.amb; vView = normalize(cameraPosition - F.pos - vec3(0.0, 0.0, uPivot));
  vOcc = vec4(F.front, F.sides, float(F.sit), sun);
  vMisc = vec4(clamp(dot(normalize(uSunDir.xy + 1e-5), vec2(cos(F.yaw), sin(F.yaw))) * 0.5 + 0.5, 0.0, 1.0), iFan.y, 0.0, 0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`,
    fragmentShader: /* glsl */ `
${COMMON_F}
uniform float uMeshAo;
flat in vec3 vTop, vTrim, vAmb, vView; flat in vec4 vOcc, vMisc;
in vec3 vN, vW, vC; in vec4 vM;
out vec4 outC;
void main(){
  if (vMisc.y < 1.0 && dither(gl_FragCoord.xy) < 1.0 - vMisc.y) discard;
  vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
  vec3 alb = dress(vC, vM.xy, vTop, vTrim);
  vec3 c = shadeFan(alb, n, vView, clamp(vM.z * uMeshAo, 0.0, 1.0), vM.w, vOcc.w, vAmb, vOcc.xyz, vMisc.x);
  outC = vec4(gxAir(c, vW), 1.0);
}`,
  };
}
