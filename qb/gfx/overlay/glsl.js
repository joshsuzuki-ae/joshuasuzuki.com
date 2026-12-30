// Shaders of the overlay pass. Each instance is one quad on the turf, grown
// past its shape to hold its keyline and glow; see shapes.js for its record.

const COMMON = /* glsl */ `
uniform float uAng;
uniform float uPx;    // device pixels to one reference pixel
// Most a stroke of half width h may widen to hold its pixels.
float widen(float h, float k, float least) { return max(h, min(0.5 * least * uPx * k, h * 5.0 + 0.25)); }
`;

export const VERT = /* glsl */ `
precision highp float;
in vec2 corner;
in vec4 iA, iB, iC, iD, iE, iF, iG;
uniform mat4 projectionMatrix, viewMatrix;
uniform vec3 cameraPosition;
${COMMON}
out vec2 vP; out vec2 vW;
flat out vec4 vB, vC, vD, vE, vF, vG;
flat out vec2 vS;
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
  // The glow has all but faded a fifth short of its reach.
  float halo = iG.x + iG.z * 0.8;
  vec4 box; // u0, v0, u1, v1
  vec2 S = vec2(1.0);
  vec4 F = iF;
  float most = 0.0;
  if (kind == 0) {
    float h = iB.y;
    most = iE.w > 0.0 ? h * 5.0 + 0.25 : h;
    // One size for the whole head, so it keeps its shape at a slant.
    if (iF.x > 0.0) {
      vec2 tip = iA.xy + u * (iB.x - iF.x * 0.5);
      float ku = reach(tip, u) * uPx, kv = reach(tip, v) * uPx;
      S.x = clamp(11.0 * ku / iF.x, 1.0, min(2.0, max(1.0, iB.x / iF.x)));
      S.y = clamp(5.5 * kv / iF.y, 1.0, 2.2);
      S.y = max(S.y, min(2.4, widen(h, kv / uPx, iE.w) * 2.2 / iF.y));
      // A head fitted to a short leg grows little, and evenly.
      if (iE.z > 1.5) {
        S.x = clamp(12.0 * ku / iF.x, 1.0, 1.4);
        S.y = clamp(S.y, 1.0, 1.6);
      }
    }
    float side = max(h, iF.y * S.y) + halo;
    // Past a joint only as far as its slanted cut reaches.
    float e0 = iC.x < 50.0 ? side * tan(abs(iC.x)) : iC.x > 150.0 ? h + halo : halo;
    float e1 = iC.y < 50.0 ? side * tan(abs(iC.y)) : iC.y > 150.0 ? h + halo : halo;
    if (iE.z > 1.5 && iF.x > 0.0) e0 = max(e0, iF.x * S.x - iB.x + halo + 0.1);
    box = vec4(-e0, -side, iB.x + e1, side);
  } else if (kind == 1) {
    vec2 e = iB.xy + iB.z + iC.z + halo;
    most = iE.w > 0.0 ? min(iB.z * 5.0 + 0.25, max(iB.z, iB.x * 0.3)) : iB.z;
    e += iB.z * 0.8;
    box = vec4(-e, e);
    // Seen edge on, a small round mark stretches along the line of sight
    // so that it still reads as a ring.
    vec3 r = vec3(iA.xy, 0.0) - cameraPosition;
    float far = max(length(r), 0.05), flatness = max(cameraPosition.z, 0.05) / far;
    vec2 f = r.xy / max(length(r.xy), 1e-4);
    float open = clamp(0.24 / flatness, 1.0, max(iF.x, 1.0));
    S = vec2(dot(f, u), dot(f, v)) * (open - 1.0);
    // Reference pixels across the mark, and up it.
    float across = iB.x / (far * uAng * uPx);
    F = vec4(open, across, across * flatness * open, 0.0);
  } else if (kind == 2) {
    box = vec4(0.0, -iB.x * sin(iB.y) * 1.4 - 0.5, iB.x + 0.5, iB.x * sin(iB.y) * 1.4 + 0.5);
  } else box = vec4(0.0, -iB.y, iB.x, iB.y);
  vec2 s = corner * 2.0 - 1.0;
  vec2 p = vec2(corner.x > 0.5 ? box.z : box.x, corner.y > 0.5 ? box.w : box.y);
  vec2 w = iA.xy + u * p.x + v * p.y;
  vec2 k = vec2(reach(w, u), reach(w, v));
  if (kind == 1) k /= 1.0 + abs(S);
  vec2 m = k * (2.0 + 1.2 * uPx) * 1.2 + min(max(0.5 * iE.w * uPx * k - (kind == 0 ? iB.y : iB.z), 0.0), vec2(most));
  if (kind >= 2) m = k * 2.0;
  p += s * min(m, vec2(12.0));
  vec2 q = p;
  if (kind == 1 && F.x > 1.0) { vec2 f = S / (F.x - 1.0); q += f * dot(p, f) * (F.x - 1.0); }
  w = iA.xy + u * q.x + v * q.y;
  vP = p; vW = w; vB = iB; vC = iC; vD = iD; vE = iE; vF = F; vG = iG; vS = S;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 0.0, 1.0);
}`;

export const FRAG = /* glsl */ `
precision highp float;
precision highp int;
in vec2 vP; in vec2 vW;
flat in vec4 vB, vC, vD, vE, vF, vG;
flat in vec2 vS;
uniform highp sampler2D tDepth;
uniform highp sampler2D tColor;
uniform vec2 uZ;      // view depth = uZ.x / (z + uZ.y)
uniform vec3 uO, uX, uY; // the ray through pixel (0, 0), and its change per pixel
uniform vec2 uView;   // pixels of the canvas
uniform float uEye;   // camera height
uniform vec4 uVis, uVisCone; // cone; sharp, periph, grey, amount
uniform vec3 uVisTint;
uniform vec4 uLook;   // snow, night, glow gain, grain
uniform vec3 uTint;   // the light the paint takes on
uniform vec2 uKey;    // 1 / expected turf light (0 off), strength
${COMMON}
out vec4 outColor;

const float PI = 3.14159265, TAU = 6.2831853;
const vec3 INK = vec3(0.04, 0.048, 0.068);

vec2 gx, gy;
vec4 acc = vec4(0.0);
float paintW = 0.0;   // how much of acc is paint that takes the turf's grain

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
float sat(float x) { return clamp(x, 0.0, 1.0); }
// 1 while a detail size yards across holds several pixels, 0 once it would shimmer.
float holds(float size, float k) { return smoothstep(1.5, 4.0, size / k); }

void over(vec3 c, float a) { a = sat(a); acc = vec4(c * a, a) + acc * (1.0 - a); }
// Light added over what is there, hiding little of it.
void shine(vec3 c, float a) { a = sat(a); acc.rgb += c * a; acc.a += a * 0.4 * (1.0 - acc.a); }

float keyW(float k) { return vG.x <= 0.0 ? 0.0 : min(max(vG.x, (uLook.x > 0.5 ? 1.4 : 0.8) * uPx * k), vG.x * 3.0 + 0.12); }
float glowAt(float d) {
  if (vG.z <= 0.0) return 0.0;
  float t = sat(1.0 - max(d, 0.0) / (vG.z * 0.8 + vG.x));
  return t * t * vG.w * uLook.z;
}
void halo(float d, float outer, vec3 col, float a) {
  float g = glowAt(d) * a;
  if (uLook.x > 0.5) over(INK, g * 0.6 * (1.0 - outer));
  else shine(col, g * (1.0 - outer * 0.8));
}
// Glow, keyline and paint of a stroke whose edge is d yards off.
// core is the paint's coverage, outer that of paint and keyline together.
void stroke(float d, float core, float outer, vec3 col, float a) {
  halo(d, outer, col, a);
  over(INK, (outer - core) * vG.y * min(1.0, a * 1.2));
  over(col, core * a);
  paintW = max(paintW, core * a);
}
void strokeD(float d, float k, vec3 col, float a) {
  float core = inside(d, k);
  stroke(d, core, max(core, inside(d - keyW(k), k)), col, a);
}
vec3 lighter(vec3 c, float t) { return mix(c, vec3(1.0), t); }

// ---- Ribbons.

float sdSeg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; return length(pa - ba * sat(dot(pa, ba) / max(dot(ba, ba), 1e-8))); }
// A swept arrowhead with its tip at x = L.
float sdHead(vec2 p, float L, float len, float hw) {
  vec2 q = vec2(p.x, abs(p.y));
  vec2 tip = vec2(L, 0.0), barb = vec2(L - len, hw), notch = vec2(L - len * 0.86, 0.0);
  float d = min(sdSeg(q, tip, barb), sdSeg(q, barb, notch));
  vec2 e1 = barb - tip, e2 = notch - barb;
  float s1 = e1.x * (q.y - tip.y) - e1.y * (q.x - tip.x);
  float s2 = e2.x * (q.y - barb.y) - e2.y * (q.x - barb.x);
  return (s1 > 0.0 && s2 > 0.0) ? -d : d;
}
float smin(float a, float b, float k) { float h = sat(0.5 + 0.5 * (b - a) / k); return mix(b, a, h) - k * h * (1.0 - h); }

void ribbon(vec2 p, int how) {
  float L = vB.x, kv = px(vec2(0.0, 1.0)), ku = px(vec2(1.0, 0.0));
  float h = widen(vB.y, kv, vE.w);
  float edge = max(vB.y * 5.0 + 0.25, vF.y * vS.y) + vG.x * 3.0 + 0.12 + vG.z + max(ku, kv);
  if (abs(p.y) > edge) return;
  float t = vC.z + clamp(p.x, 0.0, L), total = max(vC.w, 1e-3);
  float a = vD.a * mix(1.0, vF.w, t / total);
  vec3 col = vD.rgb;
  float kw = keyW(kv);

  if (how == 0 || how == 4) {
    // A straight line of play, easing out at the sidelines.
    float end = span(p.x, 0.0, L, ku) * smoothstep(-0.2, how == 0 ? 0.5 : 0.2, min(p.x, L - p.x));
    float core = span(p.y, -h, h, kv);
    float outer = max(core, span(p.y, -h - kw, h + kw, kv));
    float across = sat(abs(p.y) / h);
    float fine = holds(h * 2.0, kv * 1.5);
    vec3 c = lighter(col, (1.0 - smoothstep(0.2, 1.0, across)) * (how == 0 ? 0.08 : 0.14) * fine);
    stroke(abs(p.y) - h, core, outer, c, a * end);
    return;
  }

  bool j0 = vC.x < 50.0, j1 = vC.y < 50.0;
  bool r0 = vC.x > 150.0, r1 = vC.y > 150.0;
  // A joint: each side keeps its half, and both agree on the width there.
  float reachJ = min(L * 0.5, max(1.0, h * 4.0));
  // Behind the joint only a fitted head that reaches back is drawn.
  bool behind = false;
  if (j0) {
    vec2 b = vec2(cos(vC.x), sin(vC.x));
    if (dot(p, b) < -2e-3) { if (vE.z < 1.5 || vF.x <= 0.0) return; behind = true; }
    h = mix(widen(vB.y, px(vec2(-b.y, b.x)), vE.w), h, smoothstep(0.0, reachJ, p.x));
  }
  if (j1) {
    vec2 b = vec2(cos(vC.y), sin(vC.y));
    if (dot(p - vec2(L, 0.0), b) >= 0.0) return;
    h = mix(widen(vB.y, px(vec2(-b.y, b.x)), vE.w), h, smoothstep(0.0, reachJ, L - p.x));
  }

  // The tail rises out of the turf.
  if (vF.z > 0.0) {
    float rise = smoothstep(0.0, vF.z, t);
    a *= mix(how == 5 ? 0.35 : 0.3, 1.0, rise);
    h = max(h * mix(how == 5 ? 0.55 : 0.7, 1.0, rise), min(h, 0.7 * uPx * kv));
  }

  float head = vF.x * vS.x, hw = vF.y * vS.y;
  float stop = head > 0.0 ? L - head * 0.5 : L;
  float x0 = j0 || r0 ? 0.0 : min(h, L * 0.5), x1 = j1 || r1 ? L : max(stop - (head > 0.0 ? 0.0 : h), x0);
  vec2 off = p - vec2(clamp(p.x, x0, x1), 0.0);
  float r = length(off);
  vec2 n = r > 1e-5 ? off / r : vec2(0.0, 1.0);
  float k = px(n);
  float d = r - h;
  float core = span(r, -h, h, k);
  float outer = max(core, span(r, -h - kw, h + kw, k));
  float across = sat(r / h);

  if (vB.z > 0.0) {
    // Dashes, each a piece of its own.
    float on = vB.z, per = vB.w;
    float tt = vC.z + p.x;
    float i = floor((tt - on * 0.5) / per + 0.5);
    float c = i * per + on * 0.5;
    float rr = min(h, on * 0.5) * 0.55;
    vec2 e = vec2(abs(tt - c) - (on * 0.5 - rr), abs(p.y) - (h - rr));
    float dd = length(max(e, 0.0)) + min(max(e.x, e.y), 0.0) - rr;
    float lim = head > 0.0 ? L - head * 0.95 : L;
    float ends = max(j0 ? -1e4 : -p.x, j1 ? -1e4 : p.x - lim);
    dd = max(dd, ends);
    float kd = 0.5 * (kv + max(ku, kv));
    float fine = holds(per - on, ku * 0.8);
    float dc = inside(dd, kd), dout = max(dc, inside(dd - kw, kd));
    // Far off, the share of the pixel the dashes cover.
    float lo = max(p.x - 0.5 * ku, j0 ? -1e4 : 0.0), hi = min(p.x + 0.5 * ku, j1 ? 1e4 : lim);
    float avg = hi > lo ? sat((dashes(hi + vC.z, on, per) - dashes(lo + vC.z, on, per)) / ku) : 0.0;
    core = mix(core * avg, dc, fine);
    outer = mix(outer * avg, dout, fine);
    d = mix(max(d, ends), dd, fine);
    across = sat(abs(p.y) / h);
  }

  float fine = holds(h * 2.0, k * 1.5);
  if (how == 1 || how == 2 || how == 5) {
    // Flat paint, a touch brighter down its middle.
    col = lighter(col, (0.12 * (1.0 - smoothstep(0.0, 0.85, across))) * fine * (how == 2 ? 1.6 : 1.0));
  }
  if (how == 2 || how == 5) {
    // Chevrons pointing the way. Those of a gain mark stay put on the turf
    // while its tip follows the carrier.
    float per = how == 5 ? 2.0 : max(2.2, vB.y * 10.0);
    float back = (how == 5 ? -(vC.z + p.x) : total - (vC.z + p.x) + per * 0.2) - abs(p.y);
    float ph = mod(back, per) - per * 0.5;
    float ch = span(ph, -vB.y * 0.35, vB.y * 0.35, ku * 1.3) * holds(per * 0.25, ku) * fine;
    ch *= (1.0 - smoothstep(0.5, 0.75, across)) * smoothstep(head + 0.2, head + 0.8, total - t);
    if (how == 5) a *= 1.0 - 0.4 * ch;
    else col = lighter(col, ch * 0.55);
  }

  if (behind) { core = 0.0; outer = 0.0; d = 1e3; }
  if (head > 0.0) {
    float dh = sdHead(p, L, head, hw) - 0.015;
    float kh = mix(min(ku, kv), max(ku, kv), 0.6);
    float hc = inside(dh, kh), ho = max(hc, inside(dh - kw, kh));
    float tipward = sat((p.x - (L - head)) / head);
    vec3 hcol = lighter(vD.rgb, 0.06 + 0.1 * tipward * fine);
    col = mix(col, hcol, smoothstep(L - head, L - head * 0.7, p.x));
    a = mix(a, vD.a * vF.w, smoothstep(L - head * 1.2, L - head * 0.8, p.x));
    d = vB.z > 0.0 ? min(d, dh) : smin(d, dh, 0.06);
    core = max(core, hc); outer = max(outer, ho);
  }
  stroke(d, core, outer, col, a);
}

// ---- Dials.

// Distance to an arc of the circle r, centered on angle mid, clockwise from +v.
float sdArc(vec2 p, float r, float mid, float halfSw) {
  float ang = atan(p.x, dot(p, p) > 1e-12 ? p.y : 1.0);
  float rel = mod(ang - mid + PI, TAU) - PI;
  if (abs(rel) <= halfSw) return abs(length(p) - r);
  float e = mid + sign(rel) * halfSw;
  return length(p - r * vec2(sin(e), cos(e)));
}
// Folds p into one of n sectors; x points out along the sector's middle.
vec2 fold(float len, float ang, float n, float shift) {
  float c = TAU / n, q = (fract(ang / c + shift) - 0.5) * c;
  return vec2(cos(q), abs(sin(q))) * len;
}
float sdFoldArc(vec2 m, float len, float r, float sw) {
  vec2 e = r * vec2(cos(sw), sin(sw));
  return m.y * e.x <= m.x * e.y ? abs(len - r) : length(m - e);
}

void dial(vec2 p, int how) {
  vec2 R = vB.xy;
  vec3 col = vD.rgb;
  float a = vD.a;

  if (how == 3) {
    // A coverage zone: clear in the middle, gathering toward its rim.
    vec2 q = p / R;
    float k0 = length(q), k1 = length(q / R);
    float d = k1 > 1e-5 ? k0 * (k0 - 1.0) / k1 : -min(R.x, R.y);
    vec2 n = k1 > 1e-5 ? q / R / k1 : vec2(0.0, 1.0);
    float k = px(n), h = widen(vB.z, k, vE.w), kw = keyW(k);
    float body = inside(d, k);
    float rimward = smoothstep(0.2, 1.0, k0);
    float fill = vC.x * (0.7 + 1.1 * rimward * rimward);
    over(col, body * fill);
    paintW = body * fill;
    float inset = 0.4 * min(R.x, R.y) / 2.6;
    float hair = span(d + inset, -h * 0.35, h * 0.35, k) * holds(inset, k * 2.0);
    over(col, hair * a * 0.4);
    float core = span(d, -h, h, k);
    stroke(abs(d) - h, core, max(core, span(d, -h - kw, h + kw, k)), lighter(col, 0.12), a);
    return;
  }

  float r = R.x, len = length(p);
  vec2 n = len > 1e-5 ? p / len : vec2(0.0, 1.0);
  float k = px(n), kt = px(vec2(-n.y, n.x));
  // A stroke never widens so far that the ring fills in.
  // Seen at a slant, the near and far sides keep some of the weight the
  // left and right sides show.
  float even = vB.z * clamp(sqrt(k * uPx * vF.y / r), 1.0, 1.8);
  float h = min(max(even, widen(vB.z, k, vE.w)), max(vB.z, r * 0.3)), kw = keyW(k);
  float d = len - r;
  if (d > h + kw + vC.z + vG.z + k) return;
  float ang = atan(n.x, n.y); // clockwise from downfield
  // How well the whole mark reads, the same all round it.
  float whole = smoothstep(3.0, 7.0, vF.z);
  float body = inside(d, k);
  float rimward = sat(len / r);
  float soft = rimward * rimward * rimward;
  float fine = holds(h * 2.0, k * 1.5);

  if (how == 8) { strokeD(d, k, col, a); return; }

  if (how == 1) {
    // The pocket clock: an arc running down over a recessed track.
    float f = vB.w, sw = f * TAU, u = r / 1.35;
    bool full = f >= 0.999;
    float rel = mod(ang - 0.5 * sw + PI, TAU) - PI;
    float inArc = full ? 1.0 : span(rel * r, -0.5 * sw * r, 0.5 * sw * r, max(kt, 0.25 * u));
    float da = full ? abs(d) : sdArc(p, r, 0.5 * sw, 0.5 * sw);
    bool snowy = uLook.x > 0.5;
    over(col, body * vC.x * (0.2 + 1.8 * soft) * mix(0.3, 1.0, inArc));
    float core = span(da, -h, h, k);
    float outer = max(core, span(da, -h - kw, h + kw, k));
    halo(da - h, outer, col, a);
    // The track left behind.
    float th = max(h * 0.7, min(h, 0.8 * uPx * k));
    over(INK, span(d, -th - kw * 0.6, th + kw * 0.6, k) * (snowy ? 0.4 : 0.28) * (1.0 - outer));
    float hairT = max(h * 0.22, min(th, 0.5 * uPx * k));
    over(vec3(1.0), span(d, -hairT, hairT, k) * (snowy ? 0.55 : 0.4) * (1.0 - core));
    // A fine inner ring that follows the arc.
    float inset = h + kw + 0.12 * u;
    float ih = max(0.018 * u, 0.5 * uPx * k);
    float inner = span(d + inset, -ih, ih, k) * holds(inset, k * 1.2);
    over(snowy ? INK : col, inner * 0.5 * inArc);
    over(INK, (outer - core) * vG.y);
    float gone = clamp(0.5 * sw + rel, 0.0, sw);
    float lead = full ? 0.0 : 1.0 - smoothstep(0.0, 0.55 * u, (sw - gone) * r);
    vec3 c = lighter(col, (1.0 - smoothstep(0.0, 1.0, da / h)) * 0.1 * fine + lead * 0.3);
    over(c, core * a);
    paintW = core * 0.12;
    return;
  }

  if (how == 2) {
    // Where the ball comes down.
    float ph = vC.y; // share of the flight gone
    over(col, body * vC.x * (0.15 + 1.5 * soft));
    // A ring closing in as the ball arrives.
    float ease = ph * ph * (3.0 - 2.0 * ph);
    float rc = r * mix(2.1 / sqrt(vF.x), 1.1, ease);
    float ca = a * 0.6 * smoothstep(0.0, 0.12, ph) * (1.0 - smoothstep(0.7, 1.0, ph)) * mix(0.5, 1.0, whole);
    if (ca > 0.0) {
      float hc = min(max(h * 0.45, 0.6 * uPx * k), r * 0.2);
      float cc = span(len - rc, -hc, hc, k);
      over(INK, (span(len - rc, -hc - kw, hc + kw, k) - cc) * vG.y * ca);
      over(col, cc * ca);
    }
    // Four arcs, open on the diagonals, and a mark in the middle. Seen at
    // a slant the gaps still show across the ring; far off they close so
    // the ring holds together.
    vec2 m = fold(len, ang, 4.0, 0.5);
    float size = sqrt(vF.y * vF.z);
    float gaps = smoothstep(7.5, 11.5, size) * smoothstep(3.0, 5.5, vF.z);
    // Smaller marks open wider, so that stroke and keyline leave a gap.
    float small = 1.0 - smoothstep(8.0, 16.0, vF.z);
    float thick = min(max(vB.z / r, 0.5 * vE.w / size), 0.3);
    float sw = mix(0.58, clamp(0.785 - thick - 2.0 / size, 0.36, 0.58), small);
    float da = mix(abs(d), sdFoldArc(m, len, r, sw), gaps) - h;
    float dc = len - min(max(r * 0.14, 1.1 * uPx * k), r * 0.3);
    strokeD(da, k, col, a);
    if (whole > 0.0) strokeD(dc, k, col, a * whole);
    return;
  }

  // Rings under players, telestration, spots.
  float fill = body * vC.x * (how == 7 ? 1.0 + 0.5 * soft : 0.35 + 1.65 * soft);
  over(col, fill);
  paintW = fill * 0.5;
  float dd = abs(d) - h;
  if (how == 4) {
    // The defender to read: a ring held in four brackets.
    vec2 m = fold(len, ang, 4.0, 0.0);
    float db = sdFoldArc(m, len, r + vC.w * whole, 0.36) - h * 0.9;
    dd = min(abs(d) - mix(h, max(h * 0.7, min(h, 0.7 * uPx * k)), whole), db);
  } else if (how == 5) {
    float inset = max(r * 0.17, h * 2.6);
    float hair = span(d + inset, -h * 0.3, h * 0.3, k) * holds(inset, k * 1.5);
    over(col, hair * a * 0.5);
  } else if (how == 6) {
    dd = min(dd, len - r * 0.4);
  } else if (how == 0 && vC.w > 0.0) {
    // Four short marks on the outside.
    vec2 m = fold(len, ang, 4.0, 0.5);
    dd = min(dd, sdSeg(m, vec2(r, 0.0), vec2(r + vC.w, 0.0)) - h * 0.85);
  }
  vec3 c = lighter(col, (1.0 - smoothstep(0.0, 1.0, sat(1.0 + dd / h))) * 0.15 * fine);
  strokeD(dd, k, c, a);
}

// ---- The quarterback's eyes.
void beam(vec2 p) {
  if (p.x <= 0.0) return;
  float L = vB.x, hw = vB.y;
  float len = length(p);
  vec2 dir = p / max(len, 1e-4);
  float k = min(px(vec2(-dir.y, dir.x)), 1.0), kr = px(dir);
  float sn = sin(hw), cs = cos(hw);
  float side = abs(p.y) * cs - p.x * sn; // yards outside the edge
  float along = sat(len / L);
  float fall = pow(1.0 - along, 1.3) * smoothstep(0.3, 1.8, len);
  float softE = 0.1 + len * 0.025;
  float body = 1.0 - smoothstep(-softE, softE, side);
  float mid = 0.6 + 0.4 * sat(-side / max(len * sn, 1e-3));
  float a = vD.a;
  float w = max(0.045, 0.6 * uPx * k);
  float edge = span(side, -w, w, k) * (1.0 - smoothstep(0.45, 0.9, along));
  // Faint arcs stepping out along the look.
  float st = L / 4.0;
  float ar = mod(len + st * 0.5, st) - st * 0.5;
  float arc = span(ar, -0.05, 0.05, kr) * inside(side, k) * holds(st * 0.25, kr) * step(st * 0.5, len);
  float v = (body * mid * 1.15 + edge * 1.9 + arc * 0.7) * fall * a;
  if (uLook.x > 0.5) {
    // On snow a tinted fan with drawn edges, unlike a cast shadow.
    float ws = max(0.06, 0.9 * uPx * k);
    float rim = span(side, -ws, ws, k) * (1.0 - smoothstep(0.5, 0.95, along));
    float wa = max(0.06, 0.7 * uPx * kr);
    float rung = span(ar, -wa, wa, kr) * inside(side, k) * holds(st * 0.25, kr) * step(st * 0.5, len);
    float hold = pow(1.0 - along, 0.9) * smoothstep(0.3, 1.8, len);
    over(vec3(0.05, 0.68, 0.9), body * mid * fall * a * 1.2);
    over(vec3(0.0, 0.46, 0.72), (rim * 3.0 + rung * 2.0) * hold * a);
  } else shine(vD.rgb, v);
}

// ---- Ground gained.
void band(vec2 p, int how) {
  float L = vB.x, ku = px(vec2(1.0, 0.0)), kv = px(vec2(0.0, 1.0));
  float c = span(p.x, 0.0, L, ku) * span(p.y, -vB.y, vB.y, kv);
  float t = sat(p.x / L);
  float a = mix(vB.z, vB.w, t);
  if (how == 1) { over(vD.rgb, c * a); paintW = c * a; return; }
  // Gathers under the end line and around the spot.
  float back = max(L - p.x, 0.0);
  a += 0.16 * exp(-back / 1.6);
  float away = abs(p.y - vC.x);
  a *= mix(1.2, 0.75, smoothstep(3.0, 28.0, away));
  // A fine rule at every yard from the start, stronger at five.
  float i = floor(p.x + 0.5), yd = p.x - i;
  float major = mod(i, 5.0) < 0.5 ? 1.0 : 0.0;
  float rw = mix(0.03, 0.06, major);
  float rule = span(yd, -rw, rw, ku) * holds(0.5, ku) * step(0.5, i) * smoothstep(0.3, 1.0, L - i);
  over(vD.rgb, c * (a + rule * mix(0.1, 0.22, major)));
  paintW = c * a;
}

// ---- Turf.

float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// Fine grain of the grass under the paint, about 0, gone before it can shimmer.
float grain(vec2 w, float k) {
  float f1 = holds(0.04, k);
  if (f1 <= 0.0) return 0.0;
  vec2 q = mat2(0.8, 0.6, -0.6, 0.8) * w;
  return ((noise(q * 25.0) - 0.5) + 0.7 * (noise(w * 40.0 + 17.0) - 0.5) * holds(0.025, k)) * f1;
}
float lumOf(vec3 c) { return dot(max(c, 0.0), vec3(0.2126, 0.7152, 0.0722)); }
// Light of the scene at q, held near the expected level so that a body or
// a bright line nearby cannot throw the average off.
float tapAt(ivec2 q, ivec2 top) { return clamp(log2(max(lumOf(texelFetch(tColor, clamp(q, ivec2(0), top), 0).rgb) * uKey.x, 1e-3)), -2.5, 1.5); }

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
  vec2 wx = dFdx(vW), wy = dFdy(vW);
  int kind = int(vE.x + 0.5), how = int(vE.y + 0.5);
  if (kind == 0) ribbon(vP, how);
  else if (kind == 1) dial(vP, how);
  else if (kind == 2) beam(vP);
  else band(vP, how);
  if (max(acc.a, max(acc.r, max(acc.g, acc.b))) < 0.004) discard;

  ivec2 size = textureSize(tDepth, 0), top = size - 1;
  ivec2 q = ivec2(gl_FragCoord.xy * vec2(size) / uView);
  // Four neighbors soften the outline of whoever stands in front.
  float seen = openAt(q, top) * 0.4 + 0.15 * (openAt(q + ivec2(1, 0), top) + openAt(q - ivec2(1, 0), top) + openAt(q + ivec2(0, 1), top) + openAt(q - ivec2(0, 1), top));
  if (seen < 0.004) discard;

  // How far inside the vision cone this is.
  float sight = 1.0;
  bool fog = mod(vE.z, 2.0) > 0.5;
  if (uVis.w > 0.5 && (fog || uKey.x > 0.0)) {
    vec2 d = vW - uVis.xy;
    float feel = 1.0 - smoothstep(4.5, 6.5, length(d));
    float t = abs(atan(d.y, d.x) - uVis.z);
    t = abs(mod(t + PI, TAU) - PI);
    sight = max(feel, 1.0 - smoothstep(uVisCone.x, uVisCone.y, t));
  }

  float pw = sat(paintW * 1.3);
  if (pw > 0.0) {
    float m = 1.0;
    if (uKey.x > 0.0) {
      // The turf's own light and shade come through, as in a keyed graphic:
      // its grain against the ground around it, and its broad shade.
      ivec2 cs = textureSize(tColor, 0);
      ivec2 cq = cs == size ? q : ivec2(gl_FragCoord.xy * vec2(cs) / uView), ct = cs - 1;
      vec3 s = max(texelFetch(tColor, clamp(cq, ivec2(0), ct), 0).rgb, 0.0);
      float y = lumOf(s);
      float lit = clamp(log2(max(y * uKey.x, 1e-3)), -2.5, 1.5);
      int o = int(max(3.0, 4.0 * uPx));
      float near = 0.25 * (tapAt(cq + ivec2(o, o / 2), ct) + tapAt(cq - ivec2(o, o / 2), ct) + tapAt(cq + ivec2(-o / 2, o), ct) + tapAt(cq + ivec2(o / 2, -o), ct));
      float detail = clamp(lit - near, -0.6, 0.6);
      // Outside the vision cone the turf is dimmed on purpose.
      float broad = clamp(mix(lit, near, 0.6), -2.0, 0.8) * sight;
      m = 1.0 + uKey.y * (detail * 0.1 + (broad < 0.0 ? broad * 0.12 : broad * 0.05));
      if (uLook.x < 0.5) {
        // White paint on the field shows faintly through.
        float hi = max(s.r, max(s.g, s.b)), lo = min(s.r, min(s.g, s.b));
        float chalk = (1.0 - smoothstep(0.25, 0.5, (hi - lo) / max(hi, 1e-4))) * smoothstep(0.8, 1.6, log2(max(y * uKey.x, 1e-3)));
        acc *= 1.0 - 0.22 * chalk * pw * uKey.y;
      }
    } else if (uLook.w > 0.0) m = 1.0 + grain(vW, max(length(wx), length(wy))) * uLook.w;
    acc.rgb *= mix(vec3(1.0), uTint * m, pw);
  }

  // The field's lines grey out with the turf outside the vision cone.
  if (fog && uVis.w > 0.5) {
    float al = max(acc.a, max(acc.r, max(acc.g, acc.b)));
    vec3 l = toLin(acc.rgb / max(al, 1e-4)), g = vec3(dot(l, vec3(0.299, 0.587, 0.114)));
    acc.rgb = toSrgb(mix(mix(mix(l, g, uVisCone.z), uVisTint, uVisCone.w), l, sight)) * al;
  }
  acc.rgb = min(acc.rgb, vec3(1.0));
  outColor = acc * seen;
}`;
