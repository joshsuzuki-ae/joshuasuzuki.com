// The playing surface. A tiled canopy of blades with real depth (parallax
// in the ground shader, and blades of geometry close to the camera), a
// scanned grass and a worn one, a map of wear and tone over the whole
// field, mowing stripes that depend on where they are seen from, and paint
// that coats the tips of the blades. Yard lines, hashes and the border are
// drawn in the shader; numerals and end zone lettering come from masks.
import { THREE, FIELD_WIDTH as FW, CENTER_X, HASH_LEFT, HASH_RIGHT, dice } from "./shared.js";
import { GRASS } from "./assets.js";
import { endZoneColors } from "../../js/gameday/field-paint.js";

export const FONT = "'Gfx Field', 'Arial Narrow', Arial, sans-serif";

// A field numeral, 4 by 6 units with y down: heavy round-cornered strokes
// in the proportions groundskeepers use.
const GLYPHS = {
  0: "M2 .55C1 .55 .55 1.1 .55 2V4C.55 4.9 1 5.45 2 5.45C3 5.45 3.45 4.9 3.45 4V2C3.45 1.1 3 .55 2 .55Z",
  1: "M1.05 1.45C1.75 1.35 2.2 1 2.25 .55V5.45M1.1 5.45H3.35",
  2: "M.6 1.8C.6 .9 1.1 .55 2 .55C2.9 .55 3.4 1 3.4 1.85C3.4 2.7 2.9 3.15 2.2 3.7C1.4 4.3 .6 4.8 .6 5.45H3.45",
  3: "M.6 .55H3.3L1.85 2.45C2.9 2.4 3.45 2.95 3.45 3.95C3.45 4.95 2.9 5.45 1.95 5.45C1.05 5.45 .6 5.05 .55 4.35",
  4: "M2.85 5.45V.55H2.55L.5 4.1H3.6",
  5: "M3.3 .55H.85L.7 2.75C1.05 2.45 1.5 2.3 2 2.3C2.95 2.3 3.45 2.85 3.45 3.85C3.45 4.95 2.9 5.45 1.95 5.45C1.1 5.45 .65 5.1 .55 4.4",
};
const CELL = { w: 8, h: 3, k: 84 }; // yards, pixels per yard
// Cells: numerals 10 to 50 with the arrow to the right (row 0) and left (row 1).
function numerals() {
  const { w, h, k } = CELL;
  const cv = document.createElement("canvas");
  cv.width = 3 * w * k; cv.height = 3 * h * k;
  const g = cv.getContext("2d");
  g.fillStyle = "#000"; g.fillRect(0, 0, cv.width, cv.height);
  for (let i = 0; i < 9; i++) {
    const n = i < 5 ? i + 1 : i - 4, d = i < 5 ? 1 : -1;
    g.setTransform(k, 0, 0, k, ((i % 3) + 0.5) * w * k, (Math.floor(i / 3) + 0.5) * h * k);
    const glyph = (n, x, s) => {
      g.save(); g.translate(x - 0.72, -1); g.scale(0.36, 1 / 3);
      g.lineWidth = s; g.lineCap = g.lineJoin = "round";
      g.stroke(new Path2D(GLYPHS[n])); g.restore();
    };
    const all = (grow) => {
      glyph(n, -1.05, 1.05 + grow * 6); glyph(0, 1.05, 1.05 + grow * 6);
      if (n < 5) {
        g.beginPath();
        g.moveTo(d * 2.1, -0.95); g.lineTo(d * 2.1, -0.45); g.lineTo(d * 3.1, -0.7); g.closePath();
        g.fill();
        if (grow) { g.lineWidth = grow * 2; g.stroke(); }
      }
    };
    // Blue: a faint overspray. Red: the paint itself.
    g.globalCompositeOperation = "lighter";
    // (Blurred as a shadow, which every browser draws.)
    g.save(); g.translate(100, 0); g.shadowColor = "#00f"; g.shadowBlur = 8; g.shadowOffsetX = -100 * k; g.fillStyle = g.strokeStyle = "#00f"; all(0.04); g.restore();
    g.fillStyle = g.strokeStyle = "#f00"; all(0);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

// One end zone, read from the field. r: fill. g: outline and shadow. b: trim.
function endZone(label) {
  const W = 4096, k = W / FW, H = Math.round(10 * k);
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const g = cv.getContext("2d");
  g.fillStyle = "#000"; g.fillRect(0, 0, W, H);
  const text = (label || "").toUpperCase();
  g.setTransform(k, 0, 0, k, W / 2, H / 2);
  // Framing: an inset keyline and chevrons at both ends.
  g.fillStyle = g.strokeStyle = "#00f";
  g.lineWidth = 0.14; g.strokeRect(-FW / 2 + 0.7, -4.2, FW - 1.4, 8.4);
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
    const x = s * (FW / 2 - 4.4 + i * 1.05), bw = i === 1 ? 0.6 : 0.3;
    g.beginPath();
    g.moveTo(x, -3.6); g.lineTo(x + s * bw, -3.6); g.lineTo(x + s * (bw + 1.1), 0); g.lineTo(x + s * bw, 3.6); g.lineTo(x, 3.6); g.lineTo(x + s * 1.1, 0); g.fill();
  }
  if (text) {
    g.font = `800 100px ${FONT}`;
    g.textAlign = "center"; g.textBaseline = "alphabetic"; g.lineJoin = "miter"; g.miterLimit = 3;
    const m = g.measureText(text), cap = m.actualBoundingBoxAscent || 70;
    const natural = m.width / cap;
    const w = Math.min(FW - 14, natural * 5.6 * 1.45), h = Math.min(5.6, (w / natural) * 1.25);
    const sy = h / cap, sx = w / m.width;
    const put = (dx, dy, stroke, color) => {
      g.save(); g.translate(dx, dy + h / 2); g.transform(sx, 0, -sx * 0.12, sy, h * 0.06, 0);
      g.fillStyle = g.strokeStyle = color;
      if (stroke) { g.lineWidth = stroke / sy; g.strokeText(text, 0, 0); }
      g.fillText(text, 0, 0); g.restore();
    };
    put(0.2, 0.24, 0.5, "#0f0");
    put(0, 0, 0.5, "#0f0");
    g.globalCompositeOperation = "lighter";
    put(0, 0, 0, "#f00");
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

const f = (v) => v.toFixed(4);
const v3 = (a) => `vec3(${a.map(f).join(",")})`;
const PARS = /* glsl */ `
uniform sampler2D tGrass, tWorn, tCanopy, tMacro, tField, tNums, tZone;
uniform vec3 uZone, uText, uEdge, uTrim;
uniform vec4 uLines;
uniform vec3 uLosC, uGainC, uSunC;
uniform vec3 uContact[22];
// Box-filtered coverage of a band |d| < w along an axis whose pixel is px wide.
float gBand(float d, float w, float px){ px = max(px, 1e-4); return (clamp(d + w, -px * 0.5, px * 0.5) - clamp(d - w, -px * 0.5, px * 0.5)) / px; }
float gEdge(float d, float px){ return clamp(d / max(px, 1e-4) + 0.5, 0.0, 1.0); }
float gNear(float v, float s){ return v - floor(v / s + 0.5) * s; }
`;

// Shared by the ground (per pixel) and the blades (per vertex).
const LOOKUP = /* glsl */ `
float gLines(vec2 p, vec2 ft, float inX, float inY, float inF, float bpx, float onField){
  float lw = 0.06;
  float d5 = gNear(p.y, 5.0), d1 = gNear(p.y, 1.0);
  float field = step(0.5, inY) * gEdge(inX - 0.11, ft.x);
  float ln = gBand(d5, lw, ft.y) * field;
  ln = max(ln, gBand(inY + 0.05, 0.11, ft.y) * onField);
  float hx = min(abs(p.x - ${f(HASH_LEFT)}), abs(p.x - ${f(HASH_RIGHT)}));
  float hs = max(gBand(hx, 0.333, ft.x), gBand(inX - 0.44, 0.333, ft.x));
  ln = max(ln, hs * gBand(d1, lw, ft.y) * field);
  ln = max(ln, gBand(hx, lw, ft.x) * gBand(d5, 0.35, ft.y) * field);
  ln = max(ln, gBand(p.x - ${f(CENTER_X)}, 0.5, ft.x) * gBand(inY - 2.0, lw, ft.y) * onField);
  return max(ln, gBand(inF + 1.0, 1.0, bpx));
}
// Where in the numerals' atlas; mask is 0 outside every cell.
vec2 gNumUv(vec2 p, out float mask){
  bool left = p.x < ${f(CENTER_X)};
  float tens = clamp(floor(p.y / 10.0 + 0.5), 1.0, 9.0);
  vec2 q = p - vec2(left ? 11.0 : ${f(FW - 11)}, tens * 10.0);
  vec2 l = left ? vec2(q.y, -q.x) : vec2(-q.y, q.x);
  float n = tens <= 5.0 ? tens : 10.0 - tens;
  bool right = (tens < 5.0) == left;
  float i = right || tens == 5.0 ? n - 1.0 : n + 4.0;
  vec2 c = clamp(l / vec2(${f(CELL.w)}, ${f(CELL.h)}) + 0.5, 0.01, 0.99);
  mask = step(abs(l.x), ${f(CELL.w / 2 - 0.2)}) * step(abs(l.y), ${f(CELL.h / 2 - 0.1)});
  float col = mod(i, 3.0), row = floor(i / 3.0 + 0.01);
  return (vec2(col, 2.0 - row) + c) / 3.0;
}
vec2 gZoneUv(vec2 p){ return p.y > 50.0 ? vec2(p.x / ${f(FW)}, (p.y - 100.0) / 10.0) : vec2(1.0 - p.x / ${f(FW)}, -p.y / 10.0); }
vec2 gFieldUv(vec2 p){ return (p - vec2(-17.33, -28.0)) / vec2(88.0, 156.0); }
// Direction the blades lean: alternating five-yard passes.
vec2 gLean(vec2 p, float soft){
  float s = clamp(sin(3.14159265 * p.y / 5.0) / soft, -1.0, 1.0);
  float c = clamp(sin(3.14159265 * p.x / ${f(FW / 10)}) / soft, -1.0, 1.0);
  return vec2(0.4 * s + 0.25 * c, s);
}
// Brightness from the lean: faces of blades tipped away catch the light.
float gSheen(vec2 lean, vec3 V, vec3 L){
  float graze = 0.7 + 0.3 * (1.0 - saturate(V.z * 1.6));
  float toward = dot(-V.xy, lean);
  float sunward = dot(L.xy, lean);
  return (0.34 * toward - 0.1 * sunward) * graze;
}
vec3 gBase(vec3 fld, vec3 mac, float mac2){
  vec3 c = mix(vec3(0.036, 0.098, 0.03), vec3(0.052, 0.112, 0.03), smoothstep(0.25, 0.8, fld.b));
  c *= 0.88 + 0.24 * fld.g;
  c *= 0.88 + 0.24 * mac.r;
  c *= 0.93 + 0.14 * mac2;
  return mix(c, c * vec3(1.15, 1.02, 0.9), smoothstep(0.5, 0.9, mac.b) * 0.4);
}
float gWear(vec3 fld, vec3 mac){ return smoothstep(0.1, 0.75, fld.r * (0.22 + 0.55 * mac.b + 0.2 * (0.5 - mac.r))); }
`;
const DEPTH = 0.045;
const COLOR = /* glsl */ `
vec2 gp = vGxW.xy;
vec2 dpx = dFdx(gp), dpy = dFdy(gp);
vec2 gFoot = max(abs(dpx) + abs(dpy), vec2(1e-4));
float gPx = max(gFoot.x, gFoot.y);
vec3 gView = cameraPosition - vGxW;
float gDist = length(gView);
gView /= gDist;
// Depth in the canopy: walk down the view ray through its height map.
const float CT = 1.25; // tiles per yard
vec3 mac0 = textureGrad(tMacro, gp / 6.0, dpx / 6.0, dpy / 6.0).rgb;
vec3 mac1 = textureGrad(tMacro, mat2(0.6, -0.8, 0.8, 0.6) * gp / 17.0, dpx / 17.0, dpy / 17.0).rgb;
vec3 fld = textureGrad(tField, gFieldUv(gp), dpx / vec2(88.0, 156.0), dpy / vec2(88.0, 156.0)).rgb;
float wear = gWear(fld, mac0);
float deep = (1.0 - smoothstep(6.0, 20.0, gDist)) * (1.0 - 0.6 * wear);
vec2 cp = gp;
float lod = max(0.0, log2(max(length(dpx), length(dpy)) * CT * 700.0));
if (deep > 0.01) {
  vec2 run = -gView.xy / max(gView.z, 0.22) * ${f(DEPTH)} * deep;
  float prevH = 0.0, hitD = 1.0;
  for (int i = 1; i <= 10; i++) {
    float t = float(i) / 10.0;
    float h = textureLod(tCanopy, (gp + run * (t - 0.5)) * CT, lod).r;
    float gap = (1.0 - t) - h;
    if (gap <= 0.0) { hitD = t - 0.1 * clamp(-gap / max(1e-3, prevH - gap), 0.0, 1.0); break; }
    prevH = gap;
  }
  cp = gp + run * (hitD - 0.5);
}
vec3 can = textureGrad(tCanopy, cp * CT, dpx * CT, dpy * CT).rgb;
vec3 can2 = textureGrad(tCanopy, mat2(0.8, 0.6, -0.6, 0.8) * cp * 0.43, dpx * 0.43, dpy * 0.43).rgb;
float closeK = 1.0 - smoothstep(0.004, 0.02, gPx);
float cheight = mix(can2.r, can.r, closeK);
float cshade = mix(can2.g, can.g, closeK);
vec3 sc = textureGrad(tGrass, cp / 2.6, dpx / 2.6, dpy / 2.6).rgb / ${v3(GRASS.mean)};
// A coarser read of the same scan keeps structure at playing distance.
if (gDist > 10.0) sc = mix(sc, textureGrad(tGrass, mat2(0.6, 0.8, -0.8, 0.6) * gp / 9.0, dpx / 9.0, dpy / 9.0).rgb / ${v3(GRASS.mean)}, smoothstep(10.0, 40.0, gDist) * 0.6);
sc = mix(vec3(1.0), clamp(sc, 0.4, 1.9), 0.4);
float far = smoothstep(10.0, 60.0, gDist);
float grain = clamp(1.0 + ((cshade / ${f(GRASS.shade)}) - 1.0) * mix(0.8, 1.3, closeK), 0.5, 1.7);
float cavity = mix(1.0, mix(0.5, 1.3, smoothstep(0.25, 0.9, cheight)), mix(0.35, 0.8, closeK)) * 1.06;

vec3 grass = gBase(fld, mac0, mac1.r);
grass *= mix(vec3(dot(clamp(sc, 0.3, 2.2), vec3(0.333))), clamp(sc, 0.3, 2.2), 0.6);
grass *= grain * cavity;
grass = mix(grass, grass * vec3(1.5, 1.1, 0.9), (can.b - 0.35) * closeK);
grass = mix(grass, vec3(0.16, 0.13, 0.06), smoothstep(0.8, 0.92, can.b) * closeK * 0.7);

float inX = min(gp.x, ${f(FW)} - gp.x);
float inY = min(gp.y, 100.0 - gp.y);
float inF = min(inX, min(gp.y + 10.0, 110.0 - gp.y));
float bpx = abs(inX - inF) < 1e-3 ? gFoot.x : gFoot.y;
float onField = gEdge(inF, bpx);
vec2 lean = gLean(gp + (mac0.r - 0.5) * 0.25, 0.12 + min(0.5, gFoot.y)) * (1.0 - wear * 0.8);
float sheen = gSheen(lean, gView, uSunC) * onField * step(0.0, inY);
grass *= 1.0 + sheen;
// Bruising and bare soil between the hashes.
float divot = smoothstep(0.1, 0.7, mac0.g) * (0.06 + 0.9 * fld.r) * (1.0 - far * 0.5);
if (wear + divot > 0.004) {
vec3 worn = textureGrad(tWorn, cp / 2.2, dpx / 2.2, dpy / 2.2).rgb / ${v3(GRASS.worn)};
float wg = clamp(dot(worn, vec3(0.333)), 0.7, 1.5);
float soilK = saturate(worn.r - worn.g + 0.35);
vec3 bruised = mix(grass * vec3(1.2, 0.95, 0.85), vec3(0.078, 0.104, 0.036) * wg, 0.6);
vec3 soil = vec3(0.11, 0.078, 0.048) * wg;
grass = mix(grass, bruised, smoothstep(0.0, 0.6, wear));
grass = mix(grass, soil, smoothstep(0.6, 1.1, wear * (0.7 + 0.6 * soilK * (0.5 + mac0.r))) * 0.6);
grass = mix(grass, soil * 0.7, saturate(divot) * 0.7);
}
grass *= mix(0.8, 1.0, onField);

// Paint follows the blades: edges break up and the low blades stay greener.
vec2 jit = (vec2(can.r, can.g) - vec2(${f(GRASS.height)}, ${f(GRASS.shade)})) * 0.05 * closeK + (vec2(can2.r, can2.g) - vec2(${f(GRASS.height)}, ${f(GRASS.shade)})) * 0.06 * (1.0 - far);
vec2 pp = cp + jit;
float cover = mix(0.9, smoothstep(0.15, 0.7, cheight) * 0.45 + 0.55, closeK) * (1.0 - 0.25 * wear - 0.6 * saturate(divot));
float paintG = mix(1.0, grain * mix(0.55, 1.1, cheight) * mix(1.0, dot(sc, vec3(0.333)), 0.5), 0.45);
float nm;
vec2 nuv = gNumUv(pp, nm);
vec3 num = vec3(0.0), mk = vec3(0.0);
if (nm > 0.0) num = textureGrad(tNums, nuv, dpx.yx / ${f(CELL.w * 3)}, dpy.yx / ${f(CELL.w * 3)}).rgb;
if (inY < 0.0) mk = textureGrad(tZone, gZoneUv(pp), dpx / vec2(${f(FW)}, 10.0), dpy / vec2(${f(FW)}, 10.0)).rgb * onField;
num.r = mix(num.r, smoothstep(0.3, 0.7, num.r), closeK);
mk = mix(mk, smoothstep(0.3, 0.7, mk), closeK);
float zone = gEdge(-inY, gFoot.y) * onField;
float tone2 = 0.94 + 0.1 * clamp(sin((gp.x + gp.y) * 1.2566) * 4.0, 0.0, 1.0);
float zc = 0.88 + 0.12 * mac0.b;
vec3 alb = mix(grass, uZone * tone2 * zc * paintG, zone * mix(0.97, cover, 0.6));
alb = mix(alb, uTrim * paintG, mk.b * cover);
alb = mix(alb, uEdge * paintG, mk.g * cover);
alb = mix(alb, uText * mix(1.0, paintG, 0.7), mk.r * cover);
float ln = gLines(pp, max(gFoot, vec2(0.012)), min(pp.x, ${f(FW)} - pp.x), min(pp.y, 100.0 - pp.y), min(min(pp.x, ${f(FW)} - pp.x), min(pp.y + 10.0, 110.0 - pp.y)), bpx, onField);
ln = max(ln, num.r);
vec3 white = vec3(0.6, 0.61, 0.58) * mix(1.0, paintG, 0.65) * (0.9 + 0.16 * mac0.b);
alb = mix(alb, white, max(ln * cover, num.b * 0.12));
float dash = gBand(inX + 4.0, 0.06, gFoot.x) * gBand(gNear(gp.y, 1.5), 0.4, gFoot.y) * step(abs(gp.y - 50.0), 25.0);
alb = mix(alb, vec3(0.7, 0.5, 0.05) * paintG, dash * cover);
diffuseColor.rgb = alb;
`;
const SURFACE = /* glsl */ `
roughnessFactor = 0.85;
float contactOcc = 1.0;
for (int i = 0; i < 22; i++) { vec2 cd = gp - uContact[i].xy; float cr = uContact[i].z; if (cr > 0.0) contactOcc *= 1.0 - 0.6 * exp(-dot(cd, cd) / (cr * cr) * 2.5); }
vec2 bq = abs(gp - vec2(${f(CENTER_X)}, 50.0)) - vec2(${f(CENTER_X + 13 - 24)}, 50.0);
float toWall = 24.0 - length(max(bq, 0.0)) - min(max(bq.x, bq.y), 0.0);
gxAo = contactOcc * (0.9 + 0.2 * mac1.r) * (0.45 + 0.55 * smoothstep(0.0, 4.0, toWall));
`;
const NORMAL = /* glsl */ `
{
  float e = 1.5 / 1024.0;
  vec2 cu = cp * CT;
  vec2 hc = vec2(0.0);
  if (closeK > 0.0) hc = vec2(textureLod(tCanopy, cu + vec2(e, 0.0), lod).r, textureLod(tCanopy, cu + vec2(0.0, e), lod).r) - vec2(textureLod(tCanopy, cu - vec2(e, 0.0), lod).r, textureLod(tCanopy, cu - vec2(0.0, e), lod).r);
  vec2 m0 = (gp + vec2(0.12, 0.0)) / 6.0, m1 = (gp + vec2(0.0, 0.12)) / 6.0;
  vec3 ax = textureGrad(tMacro, m0, dpx / 6.0, dpy / 6.0).rgb, ay = textureGrad(tMacro, m1, dpx / 6.0, dpy / 6.0).rgb;
  float dv = 0.2 + 1.0 * fld.r;
  vec2 bump = vec2(mac0.r - ax.r, mac0.r - ay.r) * 0.7 + vec2(ax.g - mac0.g, ay.g - mac0.g) * dv;
  vec2 tn = -hc * 0.6 * closeK + bump * (1.0 - 0.6 * ln) + lean * 0.12 * onField;
  normal = normalize((viewMatrix * vec4(normalize(vec3(tn, 1.0)), 0.0)).xyz);
}
`;
const OVERLAY = /* glsl */ `
  // The broadcast lines, laid over the lit turf under the players.
  if (uLines.z > 0.5) {
    float inside = gEdge(inX, gFoot.x);
    float lit = clamp(0.55 + dot(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, vec3(0.33)) * 1.2, 0.0, 1.3);
    float a = gBand(gp.y - uLines.x, 0.14, gFoot.y) * inside * (1.0 - ln * 0.3);
    reflectedLight.directDiffuse *= 1.0 - a * 0.85; reflectedLight.indirectDiffuse = reflectedLight.indirectDiffuse * (1.0 - a * 0.85) + uLosC * a * 0.85 * lit;
    if (uLines.w > 0.5) {
      float b = gBand(gp.y - uLines.y, 0.14, gFoot.y) * inside * (1.0 - ln * 0.3);
      reflectedLight.directDiffuse *= 1.0 - b * 0.85; reflectedLight.indirectDiffuse = reflectedLight.indirectDiffuse * (1.0 - b * 0.85) + uGainC * b * 0.85 * lit;
    }
  }
`;
const LIGHT = /* glsl */ `{
  reflectedLight.directDiffuse *= mix(1.0, contactOcc, 0.35) * mix(1.0, 0.8 + 0.4 * cheight, closeK);
  reflectedLight.directSpecular *= 0.15;
  reflectedLight.indirectSpecular *= 0.12;
  float gr = pow(1.0 - saturate(gView.z), 3.0);
  reflectedLight.indirectDiffuse += diffuseColor.rgb * uSkyAvg * gr * 0.35;
  reflectedLight.directDiffuse += diffuseColor.rgb * uSunCol * gxSun * (0.03 + 0.08 * gr * saturate(0.3 + dot(-gView.xy, normalize(uSunDir.xy)))) * vec3(1.1, 1.05, 0.6) * (1.0 - ln);
  ${OVERLAY}
}`;

// Blades of geometry around the camera. Each keeps its spot on a tile of
// ground that wraps to stay under the view.
const BLADE_V = PARS + LOOKUP + /* glsl */ `
uniform vec2 uAround;
attribute vec3 aRoot;
varying vec4 vBlade;
`;
const BLADE_MAIN = /* glsl */ `
{
  bool core = fract(aRoot.z * 7.77) < 0.5;
  float S = core ? 6.0 : 12.0;
  vec2 mid = core ? mix(cameraPosition.xy, uAround, 0.55) : uAround;
  vec2 root = mid + mod(aRoot.xy * S - mid + S * 0.5, S) - S * 0.5;
  float dist = distance(vec3(root, 0.0), cameraPosition);
  float r1 = fract(aRoot.z * 17.31), r2 = fract(aRoot.z * 91.7), r3 = fract(aRoot.z * 53.3);
  vec3 fld = textureLod(tField, gFieldUv(root), 0.0).rgb;
  vec3 mac = textureLod(tMacro, root / 6.0, 2.0).rgb;
  float wear = gWear(fld, mac);
  float keep = (1.0 - smoothstep(0.0, 1.0, (dist - 4.0) / 5.0 - r1 * 0.4)) * (1.0 - smoothstep(S * 0.4, S * 0.5, distance(root, mid))) * step(wear * 0.9 + mac.g, r3 + 0.02);
  float inX = min(root.x, ${f(FW)} - root.x), inY = min(root.y, 100.0 - root.y);
  float inF = min(inX, min(root.y + 10.0, 110.0 - root.y));
  vec2 lean = gLean(root, 0.15) * step(0.0, inF);
  float ang = r2 * 6.2832;
  vec2 side = vec2(cos(ang), sin(ang));
  float h = (0.025 + 0.03 * r1) * keep * (1.0 - 0.5 * wear);
  float wdt = (0.005 + dist * 0.0008) * keep;
  float tip = position.y;
  vec2 bend = (lean * 0.55 + vec2(-side.y, side.x) * (r3 - 0.3) * 1.4) * h;
  float tall = 1.0;
  vBlade = vec4(0.0);
  if (h > 0.0) {
    vec3 V = normalize(cameraPosition - vec3(root, 0.0));
    float mac2 = textureLod(tMacro, mat2(0.6, -0.8, 0.8, 0.6) * root / 17.0, 1.0).r;
    vec3 sc = clamp(textureLod(tGrass, root / 2.6, 5.0).rgb / ${v3(GRASS.mean)}, 0.5, 1.8);
    vec3 c = gBase(fld, mac, mac2) * mix(vec3(dot(sc, vec3(0.333))), sc, 0.6);
    c *= 1.0 + gSheen(lean * (1.0 - wear * 0.8), V, uSunC) * step(0.0, inY);
    c = mix(c, c * vec3(1.4, 1.05, 0.85), r3 * 0.6);
    c *= 0.75 + 0.6 * r2;
    c = mix(c, mix(c, vec3(0.078, 0.104, 0.036), 0.6), smoothstep(0.0, 0.6, wear));
    c *= mix(0.8, 1.0, step(0.0, inF));
    float on = step(0.0, inF);
    if (on > 0.0 && inY < 0.0) {
      vec3 mk = step(0.5, textureLod(tZone, gZoneUv(root), 0.0).rgb);
      c = uZone * (0.94 + 0.1 * clamp(sin((root.x + root.y) * 1.2566) * 4.0, 0.0, 1.0));
      c = mix(mix(mix(c, uTrim, mk.b), uEdge, mk.g), uText, mk.r);
    }
    float nm; vec2 nuv = gNumUv(root, nm);
    float ln = max(gLines(root, vec2(0.002), inX, inY, inF, 0.002, on), step(0.5, textureLod(tNums, nuv, 0.0).r) * nm);
    c = mix(c, vec3(0.46, 0.47, 0.44) * (0.85 + 0.2 * r2), ln * (0.75 + 0.2 * tip));
    tall = 1.0 - 0.5 * ln;
    float occ = 1.0;
    for (int i = 0; i < 22; i++) { vec2 cd = root - uContact[i].xy; float cr = uContact[i].z; if (cr > 0.0) occ *= 1.0 - 0.6 * exp(-dot(cd, cd) / (cr * cr) * 2.5); }
    vBlade = vec4(c * mix(0.5, 1.55, tip), occ);
  }
  h *= tall;
  transformed = vec3(root + side * position.x * wdt + bend * tall * tip, h * tip - 0.004);
  // (Same arithmetic as project_vertex, which ran before this.)
  mvPosition = modelViewMatrix * vec4(transformed, 1.0);
  gl_Position = projectionMatrix * mvPosition;
}
`;

// One plain mesh: GPUs draw a long list of triangles far faster than as
// many one-triangle instances.
function bladeGeometry(count) {
  const rnd = dice(404);
  const g = new THREE.BufferGeometry();
  const P = new Float32Array(count * 9), N = new Float32Array(count * 9), R = new Float32Array(count * 9);
  for (let i = 0; i < count; i++) {
    const o = i * 9, x = rnd(), y = rnd(), z = rnd();
    P[o] = -1.3; P[o + 3] = 1.3; P[o + 7] = 1;
    for (let k = o; k < o + 9; k += 3) { N[k + 2] = 1; R[k] = x; R[k + 1] = y; R[k + 2] = z; }
  }
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  g.setAttribute("aRoot", new THREE.BufferAttribute(R, 3));
  return g;
}

const U = (c) => ({ value: c });
export function createTurf({ light, assets, theme, aniso, bounds }) {
  const z = endZoneColors(theme.home);
  // Paint on grass is never as bright or pure as the swatch.
  const muted = (hex, k = 0.7) => { const c = new THREE.Color(hex); const l = c.r * 0.3 + c.g * 0.6 + c.b * 0.1; return c.lerp(new THREE.Color(l, l, l), 0.12).multiplyScalar(k); };
  const nums = numerals(), zone = endZone(theme.home.label);
  nums.anisotropy = zone.anisotropy = aniso;
  const uniforms = {
    tGrass: U(assets.grass), tWorn: U(assets.worn), tCanopy: U(assets.canopy), tMacro: U(assets.macro), tField: U(assets.field),
    tNums: U(nums), tZone: U(zone),
    uZone: U(muted(z.ground, 0.5)), uText: U(muted(z.fill)), uEdge: U(muted(z.edge)), uTrim: U(muted(z.trim, 0.65)),
    uLines: U(new THREE.Vector4()),
    uContact: U(Array.from({ length: 22 }, () => new THREE.Vector3())),
    uLosC: U(new THREE.Color(0.04, 0.16, 0.7)), uGainC: U(new THREE.Color(0.8, 0.55, 0.02)),
    uSunC: light.U.uSunDir, uAround: U(new THREE.Vector2()),
  };
  const mat = light.std({ roughness: 0.9 }, { tag: "turf", uniforms, fPars: PARS + LOOKUP, color: COLOR, surface: SURFACE, normal: NORMAL, light: LIGHT });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(bounds.w, bounds.h), mat);
  mesh.position.set(CENTER_X, 50, 0);
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;

  const bmat = light.std({ roughness: 0.8, side: THREE.DoubleSide }, {
    tag: "blades", uniforms,
    vPars: BLADE_V,
    vMain: BLADE_MAIN,
    fPars: PARS + "varying vec4 vBlade;",
    color: "diffuseColor.rgb = vBlade.rgb; vec2 gp = vGxW.xy; vec2 gFoot = vec2(0.004); float inX = min(gp.x, " + f(FW) + " - gp.x); float ln = 0.0;",
    surface: "gxAo = vBlade.a;",
    normal: "normal = normalize((viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz); nonPerturbedNormal = normal;",
    light: `{ reflectedLight.directDiffuse *= mix(1.0, vBlade.a, 0.35);
      reflectedLight.directSpecular *= 0.2; reflectedLight.indirectSpecular *= 0.12;
      vec3 V = normalize(cameraPosition - vGxW);
      reflectedLight.indirectDiffuse += diffuseColor.rgb * uSkyAvg * pow(1.0 - saturate(V.z), 3.0) * 0.35;
      ${OVERLAY} }`,
  });
  const COUNT = 120000;
  const blades = new THREE.Mesh(bladeGeometry(COUNT), bmat);
  blades.frustumCulled = false;
  blades.receiveShadow = true;
  blades.renderOrder = 2.5;
  blades.position.set(-CENTER_X, -50, 0);
  mesh.add(blades);
  const dir = new THREE.Vector3(), eye = new THREE.Vector3();
  let count = COUNT;
  blades.onBeforeRender = (r, s, camera) => {
    camera.getWorldPosition(eye);
    blades.geometry.setDrawRange(0, eye.z < 6 && eye.z > 0 ? count * 3 : 0);
    camera.getWorldDirection(dir);
    const l = Math.hypot(dir.x, dir.y) || 1, a = 5.0 * l;
    uniforms.uAround.value.set(eye.x + (dir.x / l) * a, eye.y + (dir.y / l) * a);
  };
  return {
    mesh,
    quality(share) { count = Math.round(COUNT * share); blades.visible = count > 0; },
    // Sky hidden from the grass under each player.
    contact(list, scale) {
      uniforms.uContact.value.forEach((c, i) => { const it = list[i]; if (!it || it.hideBody) c.set(0, 0, 0); else c.set(it.J ? it.J.pelvis[0] : it.x, it.J ? it.J.pelvis[1] : it.y, 0.75 * scale); });
    },
    lines(s, on) {
      uniforms.uLines.value.set(s.los, s.los + s.togo, on ? 1 : 0, s.los + s.togo < 100 ? 1 : 0);
    },
  };
}
