// The field's markings in the proportions of a pro field: four-inch yard
// lines and hash marks, eight-inch goal lines, a six-foot white border and
// block numerals with their tops twelve yards in.
import { FIELD_WIDTH as FW, CENTER_X, HASH_LEFT, HASH_RIGHT } from "../render/shared.js";
import { ATLAS, RANGE, EDGE } from "./glyphs.js";

export const FONT = "'Gfx Field', 'Arial Narrow', Arial, sans-serif";
export const f = (v) => v.toFixed(4);

// Half widths in yards.
export const LINE = { dry: 0.058, snow: 0.085 };

export const FILTER = /* glsl */ `
// Coverage of a band |d| < w along an axis whose pixel is px wide. Two box
// filters of different widths make a trapezoid, which glides where a
// single box steps.
float gBox(float d, float w, float px){ return (clamp(d + w, -px * 0.5, px * 0.5) - clamp(d - w, -px * 0.5, px * 0.5)) / px; }
float gBand(float d, float w, float px){ px = max(px, 1e-4); return 0.5 * (gBox(d, w, px * 0.8) + gBox(d, w, px * 1.7)); }
float gEdge(float d, float px){ float t = clamp(d / max(px * 1.3, 1e-4) + 0.5, 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
`;

const [cw, ch] = ATLAS.cell;
const cellW = cw / ATLAS.digit, cellH = ch / ATLAS.digit;

export const marks = (snow) => FILTER + /* glsl */ `
float gNear(float v, float s){ return v - floor(v / s + 0.5) * s; }
// Running integral of bands |fract| < w repeated every unit.
float gSum(float v, float w){ v += w; float i = floor(v); return i * 2.0 * w + min(v - i, 2.0 * w); }
// Bands every s yards, exact however many fall in one pixel.
float gTrain(float v, float s, float w, float px){
  v /= s; w /= s; px = max(px / s, 1e-4);
  float a = px * 0.4, b = px * 0.85;
  return 0.25 * ((gSum(v + a, w) - gSum(v - a, w)) / a + (gSum(v + b, w) - gSum(v - b, w)) / b);
}
const float LW = ${f(snow ? LINE.snow : LINE.dry)};
// inX, inY, inF: yards inside the sideline, the goal line and the whole field.
float gLines(vec2 p, vec2 ft, float inX, float inY, float onField){
  float field = gEdge(inY, ft.y) * gEdge(inX - ${snow ? "0.0" : "0.22"}, ft.x);
  float ln = 0.0;
  if (field > 0.0) {
    ln = gTrain(p.y, 5.0, LW, ft.y);
    // Inbound lines: two feet long, their outer ends on the hash line.
    float hx = abs(p.x - ${f(CENTER_X)}) - ${f((HASH_RIGHT - HASH_LEFT) / 2 - 0.333)};
    float hs = max(gBand(hx, 0.333, ft.x), gBand(inX - 0.553, 0.333, ft.x));
    if (hs > 0.0) ln = max(ln, hs * gTrain(p.y, 1.0, LW, ft.y));
    // The try line, three feet long.
    ln = max(ln, gBand(p.x - ${f(CENTER_X)}, 0.5, ft.x) * gBand(inY - 2.0, LW, ft.y));
    ln *= field;
  }
  // Goal lines lie wholly inside the end zone.
  return max(ln, gBand(inY + 0.111, 0.111, ft.y) * onField);
}
${snow ? `// On snow the sidelines and end lines lie just outside the field. Far off
// they widen outward so that they stay a couple of pixels across.
float gBound(vec2 p, vec2 ft, float inX){
  vec2 h = 0.5 * clamp(ft * 2.2, 0.4, 2.0), e = vec2(inX, min(p.y + 10.0, 110.0 - p.y)) + h;
  return saturate(gBand(e.x, h.x, ft.x) * gEdge(e.y + h.y, ft.y) + gBand(e.y, h.y, ft.y) * gEdge(e.x + h.x, ft.x));
}` : ""}
// Coverage from a glyph texel: crisp from the distance up close, filtered
// from the stored coverage far off. grow widens the shape.
float gInk(float sd, float cov, float range, float grow, float px){
  float d = (sd - 0.5) * 2.0 * range + grow;
  float near = clamp(d / max(px * 1.15, 1e-4) + 0.5, 0.0, 1.0);
  return mix(near, cov, smoothstep(range * 0.25, range * 0.7, px));
}
float gTri(vec2 q, vec2 ft){
  // Arrow pointing along +x: base 0.5 tall at x = 0, tip at x = 1.
  vec2 n = normalize(vec2(0.25, 1.0));
  float side = dot(vec2(1.0 - q.x, -abs(q.y)), n);
  float px = length(ft * n);
  return gEdge(side, px) * gEdge(q.x, ft.x);
}
// x: paint of the numerals and arrows, y: overspray.
vec2 gNums(vec2 p, vec2 dx, vec2 dy, vec2 ft){
  bool left = p.x < ${f(CENTER_X)};
  float inX = left ? p.x : ${f(FW)} - p.x;
  if (abs(inX - 11.0) > 1.4 + ft.x) return vec2(0.0);
  float tens = clamp(floor(p.y / 10.0 + 0.5), 1.0, 9.0);
  vec2 q = vec2(p.y - tens * 10.0, inX - 11.0);
  if (abs(q.x) > 3.6 + ft.y) return vec2(0.0);
  vec2 l = vec2(left ? -q.x : q.x, q.y);
  vec2 lf = ft.yx;
  float n = tens <= 5.0 ? tens : 10.0 - tens;
  float which = l.x < 0.0 ? n : 0.0;
  vec2 c = (l - vec2(l.x < 0.0 ? -1.0 : 1.0, 0.0)) / vec2(${f(cellW)}, ${f(cellH)}) + 0.5;
  const vec2 K = vec2(${(cw / ATLAS.w).toFixed(6)}, ${(ch / ATLAS.h).toFixed(6)});
  const vec2 G = K / vec2(${f(cellW)}, ${f(cellH)});
  vec2 uv = vec2(which, 0.0) * K + vec2(0.0, ${(ATLAS.text / ATLAS.h).toFixed(6)}) + clamp(c, 0.02, 0.98) * K;
  vec3 t = textureGrad(tGlyph, uv, dx.yx * G, dy.yx * G).rgb;
  float inside = step(abs(c.x - 0.5), 0.48) * step(abs(c.y - 0.5), 0.48);
  float px = sqrt(lf.x * lf.y) * 0.6 + max(lf.x, lf.y) * 0.4;
  float ink = gInk(t.r, t.g, ${f(RANGE.digit)}, ${snow ? "0.03" : "0.0"}, px) * inside;
  if (tens != 5.0) {
    float dir = (tens < 5.0) == left ? 1.0 : -1.0;
    ink = max(ink, gTri(vec2(l.x * dir - 2.15, l.y - 0.72), lf));
  }
  return vec2(ink, t.b * inside);
}
// Yards from the middle of an end zone, read from the field.
vec2 gZone(vec2 p){ return p.y > 50.0 ? vec2(p.x - ${f(CENTER_X)}, p.y - 105.0) : vec2(${f(CENTER_X)} - p.x, -5.0 - p.y); }
// x: fill of the lettering, y: its outline and shadow.
vec2 gWord(vec2 z, vec2 dx, vec2 dy, vec2 ft){
  if (uWord.z <= 0.0) return vec2(0.0);
  vec2 c = (z - uWord.xy) * uWord.zw;
  if (c.x <= 0.0 || c.x >= 1.0 || c.y <= 0.0 || c.y >= 1.0) return vec2(0.0);
  const vec2 K = vec2(1.0, ${(ATLAS.text / ATLAS.h).toFixed(6)});
  vec2 G = uWord.zw * K;
  vec3 t = textureGrad(tGlyph, c * K, dx * G, dy * G).rgb;
  float px = sqrt(ft.x * ft.y) * 0.6 + max(ft.x, ft.y) * 0.4;
  float ink = gInk(t.r, t.g, ${f(RANGE.text)}, 0.0, px);
  float far = smoothstep(${f(RANGE.text * 0.2)}, ${f(RANGE.text * 0.5)}, px);
  float rim = t.b;
  if (far < 1.0) {
    vec2 s = clamp(c - vec2(${f(EDGE.dx)}, ${f(EDGE.dy)}) * uWord.zw, 0.0, 1.0);
    float sd = max(t.r, textureGrad(tGlyph, s * K, dx * G, dy * G).r);
    float d = (sd - 0.5) * ${f(2 * RANGE.text)} + ${f(EDGE.line)};
    rim = mix(clamp(d / max(px * 1.15, 1e-4) + 0.5, 0.0, 1.0), t.b, far);
  }
  return vec2(ink, max(rim, ink));
}
// Trim around the lettering. x: trim paint, y: tone laid into the ground.
vec2 gTrim(vec2 z, vec2 ft){
  vec2 a = abs(z);
  // A keyline set in from the goal line and end line, and a finer one inside it.
  float half_ = ${f(FW / 2)};
  vec2 r = vec2(half_ - 0.75, 4.15) - a;
  float frame = max(gBand(r.y, 0.09, ft.y) * gEdge(r.x + 0.09, ft.x), gBand(r.x, 0.09, ft.x) * gEdge(r.y + 0.09, ft.y));
  vec2 r2 = r - 0.36;
  frame = max(frame, max(gBand(r2.y, 0.035, ft.y) * gEdge(r2.x + 0.035, ft.x), gBand(r2.x, 0.035, ft.x) * gEdge(r2.y + 0.035, ft.y)));
  // Chevrons fill what the lettering leaves at either end, as many whole
  // ones as fit.
  const float SL = 0.5, HT = 2.9;
  float room0 = uWordK.x + 1.3, room = half_ - 1.7 - room0 - SL * HT;
  float k = a.x - room0 + a.y * SL - SL * HT;
  float bars = 0.0;
  if (room > 1.3 && k > -0.5 && k < room + 0.5) {
    float px = length(ft * vec2(1.0, SL));
    float lead = 1.2;
    bars = gBand(k - lead * 0.5, lead * 0.5, px);
    float rest = floor((room - lead - 0.2) / 1.0);
    if (rest >= 1.0) {
      float q = k - lead - 0.5;
      bars = max(bars, gTrain(q - 0.25, 1.0, 0.25, px) * step(-0.5, q) * step(q, rest - 0.0));
    }
    bars *= gEdge(HT - a.y, ft.y);
  }
  // Broad chevrons in the ground itself.
  float ch = gTrain(a.x + z.y * 0.6, 4.0, 1.0, max(length(ft * vec2(1.0, 0.6)), 0.05));
  return vec2(max(frame, bars), ch);
}
vec2 gFieldUv(vec2 p){ return (p - vec2(-17.33, -28.0)) / vec2(88.0, 156.0); }
`;
