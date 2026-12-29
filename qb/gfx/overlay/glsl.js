// Shaders of the overlay pass. Each instance is one quad on the turf, grown
// past its shape by a couple of pixels; see shapes.js for its record.

export const VERT = /* glsl */ `
precision highp float;
in vec2 corner;
in vec4 iA, iB, iC, iD, iE;
uniform mat4 projectionMatrix, viewMatrix;
uniform vec3 cameraPosition;
uniform float uAng;
out vec2 vP; out vec2 vW;
flat out vec4 vB, vC, vD, vE;
// Yards of turf one pixel covers along n at w.
float reach(vec2 w, vec2 n) {
  vec3 r = vec3(w, 0.0) - cameraPosition;
  float d = max(length(r), 0.05), k = d * uAng;
  vec2 f = r.xy / max(length(r.xy), 1e-4);
  float a = dot(n, f), b = n.x * f.y - n.y * f.x;
  return length(vec2(a * k * d / max(cameraPosition.z, 0.05), b * k));
}
void main() {
  int kind = int(iE.x + 0.5);
  vec2 u = iA.zw, v = vec2(-u.y, u.x);
  vec4 box; // u0, v0, u1, v1
  float grow = 1.5;
  if (kind == 0) {
    grow += iC.w * 0.5;
    box = vec4(iC.x < 50.0 ? -iB.y : 0.0, -iB.y, iB.x + (iC.y < 50.0 ? iB.y : 0.0), iB.y);
  } else if (kind == 1) {
    grow += iC.w * 0.5;
    box = vec4(-iB.xy - iB.z, iB.xy + iB.z);
  } else if (kind == 2) box = vec4(0.0, -iB.y, iB.x, iB.y);
  else box = vec4(0.0, -iB.y - iB.w, iB.x, iB.y + iB.w);
  vec2 s = corner * 2.0 - 1.0;
  vec2 p = vec2(corner.x > 0.5 ? box.z : box.x, corner.y > 0.5 ? box.w : box.y);
  vec2 w = iA.xy + u * p.x + v * p.y;
  vec2 m = min(vec2(reach(w, u), reach(w, v)) * grow * 1.3, vec2(12.0));
  p += s * m;
  w = iA.xy + u * p.x + v * p.y;
  vP = p; vW = w; vB = iB; vC = iC; vD = iD; vE = iE;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 0.0, 1.0);
}`;

export const FRAG = /* glsl */ `
precision highp float;
precision highp int;
in vec2 vP; in vec2 vW;
flat in vec4 vB, vC, vD, vE;
uniform highp sampler2D tDepth;
uniform vec2 uZ;      // view depth = uZ.x / (z + uZ.y)
uniform vec3 uO, uX, uY; // the ray through pixel (0, 0), and its change per pixel
uniform vec2 uView;   // pixels of the canvas
uniform float uEye;   // camera height
uniform float uAng;
uniform vec4 uVis, uVisCone; // cone; sharp, periph, grey, amount
uniform vec3 uVisTint;
out vec4 outColor;

vec2 gx, gy;
// Width in yards of the filter across direction n.
float px(vec2 n) {
  vec2 f = vec2(dot(gx, n), dot(gy, n));
  return max(mix(length(f), abs(f.x) + abs(f.y), 0.5), 1e-5);
}
// Share of a pixel centered at d that lies in [lo, hi].
float span(float d, float lo, float hi, float k) {
  return clamp((min(d + 0.5 * k, hi) - max(d - 0.5 * k, lo)) / k, 0.0, 1.0);
}
float inside(float d, float k) { return clamp(0.5 - d / k, 0.0, 1.0); }
float dashes(float t, float on, float per) { float i = floor(t / per); return i * on + min(t - i * per, on); }
float widen(float h, float k) { return max(h, 0.5 * vC.w * k); }

float bar(vec2 p) {
  float L = vB.x, kv = px(vec2(0.0, 1.0)), ku = px(vec2(1.0, 0.0));
  float h = widen(vB.y, kv);
  float lo = 0.0, hi = L;
  vec2 off = vec2(0.0, abs(p.y));
  if (vC.y > 150.0) { if (p.x > L) return 0.0; hi = 1e4; }
  // A joint: each side keeps its half of the round corner.
  if (vC.x < 50.0) {
    if (dot(p, vec2(cos(vC.x), sin(vC.x))) < 0.0) return 0.0;
    lo = -1e4; off.x = max(-p.x, 0.0);
  }
  if (vC.y < 50.0) {
    if (dot(p - vec2(L, 0.0), vec2(cos(vC.y), sin(vC.y))) >= 0.0) return 0.0;
    hi = 1e4; off.x = max(off.x, p.x - L);
  }
  float across;
  if (off.x > 0.0) {
    float d = length(off);
    across = span(d, -h, h, px(vec2(p.x < 0.0 ? -off.x : off.x, p.y) / d));
  } else across = span(p.y, -h, h, kv);
  if (vB.z <= 0.0) return across * span(p.x, lo, hi, ku);
  float a = clamp(p.x - 0.5 * ku, 0.0, L), b = clamp(p.x + 0.5 * ku, 0.0, L);
  float c = (dashes(b + vC.z, vB.z, vB.w) - dashes(a + vC.z, vB.z, vB.w)) / ku;
  if (hi > L && mod(max(L + vC.z - 0.01, 0.0), vB.w) < vB.z - 0.01) c += max(p.x + 0.5 * ku - max(L, p.x - 0.5 * ku), 0.0) / ku;
  return across * clamp(c, 0.0, 1.0);
}

float oval(vec2 p) {
  vec2 r = vB.xy, q = p / r;
  float k0 = length(q), k1 = length(q / r);
  bool even = r.x == r.y;
  float d = even ? k0 * r.x - r.x : (k1 > 1e-5 ? k0 * (k0 - 1.0) / k1 : -min(r.x, r.y));
  vec2 n = k1 > 1e-5 ? q / r / k1 : vec2(0.0, 1.0);
  float k = px(n);
  if (vB.z <= 0.0) return inside(d, k);
  float h = widen(vB.z, k), c = span(d, -h, h, k);
  if (vB.w >= 1.0 || c <= 0.0) return c;
  // Clockwise from the top, in the ellipse's own parameter.
  vec2 t = vec2(-n.y, n.x);
  float kt = px(t), rad = 0.5 * (r.x + r.y), sweep = vB.w * 6.2831853;
  float ang = atan(q.x, q.y);
  ang = mod(ang - 0.5 * sweep + 0.5 * 6.2831853, 6.2831853) - 0.5 * 6.2831853;
  return c * span(ang * rad, -0.5 * sweep * rad, 0.5 * sweep * rad, kt);
}

float wedge(vec2 p) {
  float L = vB.x, B = vB.y;
  vec2 n = normalize(vec2(-B, L));
  float k = px(vec2(n.x, p.y < 0.0 ? -n.y : n.y));
  float hw = p.x / L * B * n.y;
  float side = span(abs(p.y) * n.y, -hw, hw, k);
  float ku = px(vec2(1.0, 0.0));
  float end = span(p.x, -1e4, L, ku);
  // Where a shaft meets the base the two share a cut edge.
  if (vB.z > 0.0 && abs(p.y) < vB.z) end = p.x < L ? 1.0 : 0.0;
  return side * end;
}

// Dark edging either side of a line across the field, as today's turf has
// it on snow.
float seal(vec2 p) {
  float kv = px(vec2(0.0, 1.0)), e = clamp(kv * 1.6, vB.z, vB.w);
  return span(abs(p.y), vB.y, vB.y + e, kv) * span(p.x, 0.0, vB.x, px(vec2(1.0, 0.0)));
}

// 1 where nothing stands between the eye and the turf under pixel q.
float openAt(ivec2 q, ivec2 top) {
  q = clamp(q, ivec2(0), top);
  float z = texelFetch(tDepth, q, 0).r;
  if (z >= 1.0) return 1.0;
  float d = uZ.x / (z + uZ.y);
  vec3 r = uO + uX * float(q.x) + uY * float(q.y);
  // Height over the turf of what was drawn there. Depth lost to rounding
  // and to multisampling barely moves the turf's height, even edge on.
  float up = uEye + r.z * d;
  float slack = d * uAng * 1.25 + (uEye - up) * d * abs(8.0 / (16777216.0 * uZ.x));
  return 1.0 - smoothstep(0.025 + slack, 0.06 + slack, up);
}

vec3 toLin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c) { c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }

void main() {
  gx = dFdx(vP); gy = dFdy(vP);
  int kind = int(vE.x + 0.5);
  float c;
  if (kind == 0) c = bar(vP);
  else if (kind == 1) c = oval(vP);
  else if (kind == 2) c = wedge(vP);
  else c = seal(vP);
  float a = c * (kind == 1 ? vD.a : mix(vD.a, vE.y, clamp(vP.x / max(vB.x, 1e-5), 0.0, 1.0)));
  if (a < 0.003) discard;
  ivec2 size = textureSize(tDepth, 0), top = size - 1;
  ivec2 q = ivec2(gl_FragCoord.xy * vec2(size) / uView);
  // Four neighbors soften the outline of whoever stands in front.
  float seen = openAt(q, top) * 0.4 + 0.15 * (openAt(q + ivec2(1, 0), top) + openAt(q - ivec2(1, 0), top) + openAt(q + ivec2(0, 1), top) + openAt(q - ivec2(0, 1), top));
  a *= seen;
  if (a < 0.003) discard;
  vec3 col = vD.rgb;
  // The field's lines grey out with the turf outside the vision cone.
  if (vE.z > 0.5 && uVis.w > 0.5) {
    vec2 d = vW - uVis.xy;
    float feel = 1.0 - smoothstep(4.5, 6.5, length(d));
    float t = abs(atan(d.y, d.x) - uVis.z);
    t = abs(mod(t + 3.14159265, 6.2831853) - 3.14159265);
    float s = max(feel, 1.0 - smoothstep(uVisCone.x, uVisCone.y, t));
    vec3 l = toLin(col), g = vec3(dot(l, vec3(0.299, 0.587, 0.114)));
    col = toSrgb(mix(mix(mix(l, g, uVisCone.z), uVisTint, uVisCone.w), l, s));
  }
  outColor = vec4(col * a, a);
}`;
