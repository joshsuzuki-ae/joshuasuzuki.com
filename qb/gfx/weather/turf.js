// Floodlit, wet and snow-covered turf. These edits go over the shaders of
// ../turf/ through the look's hook, so the dry daylight turf is untouched.
import { FIELD_WIDTH as FW, CENTER_X, MID_Y } from "../render/shared.js";
import { num, v3, swap, before } from "./glsl.js";

export const dirOf = ({ yaw, elev }) => [Math.cos(elev) * Math.cos(yaw), Math.cos(elev) * Math.sin(yaw), Math.sin(elev)];

// How much of the key light falls on the field at a point.
export const poolGlsl = (L) => L.pool ? /* glsl */ `
float wxPool(vec2 p){
  vec2 q = (p - vec2(${num(CENTER_X)}, ${num(MID_Y)})) / vec2(34.0, 68.0);
  return 1.0 - ${num(L.pool)} * smoothstep(0.55, 1.45, length(q));
}` : "float wxPool(vec2 p){ return 1.0; }";

// Players' shadows from the other banks, kept in the map the daylight turf
// reads the stadium's shade from.
const crossFn = (L) => L.cross ? /* glsl */ `uniform vec4 uWxBox;
float wxCross(vec2 p){
  vec2 uv = (p - uWxBox.xy) * uWxBox.z, e = abs(uv - 0.5);
  return textureLod(uGxGround, uv, 0.0).r * (1.0 - smoothstep(0.4, 0.5, max(e.x, e.y)));
}` : "float wxCross(vec2 p){ return 0.0; }";

// What lies on the ground at one point, shared by ground and blades.
function common(L) {
  return /* glsl */ `
float wxC = 0.0;    // snow lying here, or water standing here
float wxPoolK = 1.0;
float wxCov = 0.0;  // share of this point under snow
float wxG = 0.0;    // fine breakup of that
float wxChurn = 0.0;
float wxMid = 0.0;
${poolGlsl(L)}
void wxSite(vec2 p, vec3 fld, float fp){
  // The field's own noise, read once more at other scales.
  float far = 1.0 - smoothstep(0.05, 0.4, fp);
  vec3 a = (textureLod(tMeso, ROT * p * 0.021 + 0.11, max(0.0, log2(fp * 0.021 * 1024.0))).rgb - 0.5) * 5.88;
  vec3 b = (textureLod(tMeso, ROT2 * p * 0.13 + 0.71, max(0.0, log2(fp * 0.13 * 1024.0))).rgb - 0.5) * 5.88 * (0.35 + 0.65 * far);
  vec3 ins = tIn(p);
  float out_ = smoothstep(0.5, 5.0, -ins.z - 2.0 + a.g * 0.6);
  float heat = saturate(fld.r * 1.1 + fld.b * 0.5);
  wxMid = 1.0 - smoothstep(4.0, 17.0, abs(p.x - ${num(CENTER_X)}));
${L.snow ? `  wxChurn = saturate(0.4 * wxMid + 0.7 * heat + 0.12 * a.b) * (1.0 - out_);
  float c = 0.9 + 0.08 * a.r + 0.09 * b.r - 0.34 * wxChurn;
  // A little thinner over the painted end zones.
  c *= mix(1.0, 0.62, step(ins.y, 0.0));
  wxC = mix(c, 1.05, out_);` : `  wxChurn = heat;
  // Water gathers in the low, trodden and flat places.
  wxC = saturate(0.55 + 0.2 * a.r + 0.14 * b.g + 0.25 * heat * (1.0 - out_));`}
  wxG = b.g;
}
`;
}

function light(L, banks) {
  const others = L.night ? L.banks.reduce((s, v, i) => s + v * dirOf(banks[i + 1])[2], 0) / (L.sun * dirOf(banks[0])[2]) : 0;
  return /* glsl */ `
vec3 wxLight(vec3 alb, vec3 N, vec3 V, float sh, float ao, float sheen, float paint, vec3 sunL, vec3 irr, float cross_, float cov, float pool){
  float leafy = (1.0 - 0.8 * paint) * (1.0 - cov);
  float graze = 1.0 - saturate(V.z), g2 = graze * graze;
  float s = sheen * leafy * ${L.rain ? "0.7" : L.night ? "0.75" : "0.6"};
  vec3 dAlb = alb * (1.0 + s) * (vec3(1.0) + vec3(0.2, 0.0, -0.1) * s);
  float nl = mix(uSunW.z, max(0.0, dot(N, uSunW)), ${L.night ? "0.6" : "0.45"});
  vec3 dir = dAlb * sunL * (nl * sh * 0.3183 * 1.08);
  ${L.night ? `// The other three banks, together. Their shadows are separate.
  dir += dAlb * sunL * (uSunW.z * 0.3183 * 1.08 * ${num(others)} * (0.4 + 0.6 * ao) * (1.0 - cross_));
  dir *= pool;` : ``}
  vec3 amb = dAlb * irr * (0.3183 * ao * (1.0 + 0.3 * g2 * graze * leafy));
  amb += irr * (0.3183 * 0.012 * g2 * graze * ao);
  ${L.snow ? "// Snow scatters light sideways under a low view.\n  amb *= 1.0 - 0.12 * g2 * cov;" : ""}
  return dir + amb;
}
// Stands in for tLight() on blades.
vec3 wxBlade(vec3 alb, vec3 N, vec3 V, float sh, float ao, float sheen, float paint, vec3 sunL, vec3 irr){
  return wxLight(alb, N, V, sh, ao, sheen, paint, sunL, irr, 0.0, ${L.snow ? "wxCov" : "0.0"}, wxPoolK);
}`;
}

// The sky and the bowl as wet grass mirrors them.
function mirror(L, banks) {
  const S = L.skyLook;
  const lobes = L.night ? banks.map((b) => { const d = dirOf(b); return `f += wxLobe(R, ${v3(d)}, wide);`; }).join("\n  ") + "\n  f += wxLobe(R, vec3(0.0, 0.906, 0.423), wide * 1.5) * 0.45 + wxLobe(R, vec3(0.0, -0.906, 0.423), wide * 1.5) * 0.45;" : "";
  return /* glsl */ `
${L.night ? `float wxLobe(vec3 R, vec3 D, float wide){
  vec2 a = normalize(R.xy + 1e-5), b = normalize(D.xy);
  float side = a.x * b.y - a.y * b.x;
  float up = R.z - D.z;
  return step(0.0, dot(a, b)) * exp(-(side * side) / (wide * wide) - up * up * 4.0);
}` : ""}
vec3 wxMirror(vec3 V, vec2 jit, float wet, float grain, float sheen, float ao){
  vec3 N = normalize(vec3(jit, 1.0));
  vec3 R = reflect(-V, N); R.z = max(R.z, 0.02);
  float F = ${L.night ? "0.06" : "0.07"} + 0.9 * pow(1.0 - saturate(dot(V, N)), 4.0);
  float sky = smoothstep(0.05, 0.4, R.z);
  ${L.night ? `vec3 env = mix(${v3(L.stands, 0.03)}, ${v3(S.horizon, 1.5)} + ${v3(S.glow)}, sky);
  float f = 0.0, wide = mix(0.16, 0.09, wet);
  ${lobes}
  env += ${v3(L.sunColor)} * f * 0.9;`
    : `vec3 env = mix(${v3(L.skyAvg, 0.5)}, mix(${v3(S.horizon)}, ${v3(S.zenith)}, 0.4) * 1.3, sky);`}
  float k = wet * clamp(0.55 + 0.9 * (grain - 0.6) + 0.8 * sheen, 0.15, 1.5);
  return env * (F * k * ${L.night ? "0.75" : "0.32"}) * ao * ao;
}`;
}

function paint(src, L) {
  if (L.rain) return before(src, "  return alb;\n}\nvec3 tOverlay", "  alb *= mix(vec3(0.66, 0.76, 0.72), vec3(0.88), painted);");
  if (!L.snow) return src;
  // Wider lines in the dark grey today's renderer paints on snow.
  let s = swap(src, "float lw = 0.06;", `float lw = 0.085;`);
  // Yard lines run on to meet the boundary.
  s = swap(s, "gEdge(inX - 0.11, ft.x)", "gEdge(inX, ft.x)");
  // The sidelines and end lines lie just outside the field, 0.34 yd wide.
  // Far off they widen outward, as far as the two yards of the white
  // border, so that they stay a couple of pixels across.
  s = swap(s, "return max(ln, gBand(inF + 1.0, 1.0, bpx));", "return ln;");
  s = before(s, "float gLines(", `float wxBound(vec2 p, vec2 ft, float inX){
  vec2 h = 0.5 * clamp(ft * 2.2, 0.34, 2.0), e = vec2(inX, min(p.y + 10.0, 110.0 - p.y)) + h;
  return saturate(gBand(e.x, h.x, ft.x) * gEdge(e.y + h.y, ft.y) + gBand(e.y, h.y, ft.y) * gEdge(e.x + h.x, ft.x));
}`);
  s = before(s, "  float zone = gEdge(-ins.y, ft.y) * onField;", `  alb = mix(alb, WXSNOW * (mix(1.0, shade, 0.3) * (1.0 + 0.025 * g.tone)), wxCov);`);
  s = before(s, "  float nm; vec2 nuv = gNumUv(p, nm);", "  alb = mix(alb, WXSNOW * (mix(1.0, shade, 0.3) * (1.0 + 0.025 * g.tone)), wxCov * zone);");
  s = swap(s, "vec3 white = vec3(0.56, 0.57, 0.54)", "vec3 white = mix(WXLINE, WXSNOW, 0.08)");
  s = swap(s, "float w = ln * keep;", "float w = ln * max(keep, 0.92);");
  s = swap(s, "painted = max(painted, w);", `// The white border lies under the snow, and the boundary keeps its full color.
  float bd = gBand(ins.z + 1.17, 0.83, bpx);
  alb = mix(alb, WXSNOW * 1.08, bd * 0.6);
  float bound = wxBound(p, ft, ins.x) * max(keep, 0.97);
  alb = mix(alb, WXLINE * mix(1.0, shade, 0.6), bound);
  painted = max(painted, max(w, bound));`);
  return before(s, "vec3 tPaint(", `const vec3 WXSNOW = ${v3([0.56, 0.58, 0.62])};\nconst vec3 WXLINE = ${v3([0.04, 0.043, 0.05])};`);
}

function overlay(src, L) {
  // The lines of play are the overlay pass's. Only when a host turns that
  // off does the turf draw them (uLines.z), and then at an even brightness
  // whatever the light on the grass.
  const head = "vec3 tOverlay(vec3 col, vec2 p, vec2 ft, float lit){";
  return swap(swap(src, head, `${head}\n  lit = ${num(L.lines)} * (0.55 + 0.4 * lit);`), "ft.x) * 0.82;", "ft.x) * 0.9;");
}

function turfCommon(src, L, banks) {
  let s = src;
  s = before(s, "Ground tFetch(", common(L) + light(L, banks));
  if (L.rain || L.snow) {
    s = before(s, "  return g;\n}", `  wxSite(p, fld, fp);${L.snow ? "\n  wxC -= 0.25 * live;\n  wxChurn = max(wxChurn, live * 0.6);\n  g.col *= vec3(0.9, 0.95, 1.0);" : "\n  // Rain turns wear to mud.\n  g.col = mix(g.col, vec3(0.06, 0.05, 0.03) * (1.0 + a.r * 0.2), saturate(g.wear * 1.3 + smoothstep(0.45, 1.0, fld.r + 0.1 * a.r) * 0.5) * 0.7);\n  g.divot = saturate(g.divot * 1.4);"}`);
  }
  return paint(overlay(s, L), L);
}

// Share of the banks' light that the softer shadows take.
function share(L, banks) {
  const key = L.sun * dirOf(banks[0])[2], rest = L.banks.reduce((s, v, i) => s + v * dirOf(banks[i + 1])[2], 0);
  return rest / (key + rest);
}

export function turfMaterial(o, L, banks) {
  if (o.tag === "sward") return blades(o, L, banks);
  let fPars = turfCommon(o.fPars, L, banks) + "\n" + crossFn(L) + (L.rain ? mirror(L, banks) : "");
  let b = o.body;
  b = swap(b, "vec3 soil = textureGrad(tSoil, cp * 1.6, gx * 1.6, gy * 1.6).rgb * vec3(1.65, 1.7, 1.5);", `vec3 soil = textureGrad(tSoil, cp * 1.6, gx * 1.6, gy * 1.6).rgb * ${L.rain || L.snow ? "vec3(0.95, 0.85, 0.75)" : "vec3(1.65, 1.7, 1.5)"};`);
  if (L.snow) {
    b = before(b, "float painted;", `{
  // Snow fills the gaps between blades first; far off that settles to its share.
  float fine = ((0.5 - saturate((hv - 0.3) / 0.6)) * 0.5 * nearK + (1.0 - clamp(grain, 0.6, 1.4)) * 0.7) * (0.6 + 0.8 * wxChurn);
  float soft = mix(0.2, 0.4, smoothstep(0.003, 0.05, px));
  float c = wxC + fine * mix(1.0, 0.5, smoothstep(0.01, 0.05, px)) + wxG * 0.06;
  wxCov = smoothstep(0.5 - soft, 0.5 + soft, c) * 0.95;
  grass = mix(grass, vec3(0.07, 0.075, 0.05), 0.35 * wxChurn);
}
under *= 1.0 - wxCov;`);
  }
  // Written out in full, so that a change to it has to be carried over here.
  b = swap(b, "vec3 lit = tLight(alb, normalize(vec3(nrm, 1.0)), V, sunVis * micro * bsh * mix(1.0, con, 0.4 + 0.3 * bNear), ao * mix(1.0, 0.7, under), sheen, max(painted, g.divot * 0.6), sunL * bed, tIrr(normal));", `float wcr = wxCross(gp);
vec3 lit = wxLight(${L.night ? "alb, normalize(vec3(nrm, 1.0)), V, sunVis * micro * mix(1.0, bsh, 0.5) * mix(1.0, con, 0.5), ao * mix(1.0, 0.75, under), sheen, max(painted, g.divot * 0.6), sunL * bed, tIrr(normal)" : "alb, normalize(vec3(nrm, 1.0)), V, sunVis * micro * bsh * mix(1.0, con, 0.5), ao * ao * mix(1.0, 0.75, under), sheen, max(painted, g.divot * 0.6), sunL * bed, tIrr(normal)"}, wcr, ${L.snow ? "wxCov" : "0.0"}, wxPool(gp));
${L.rain ? "{ float wet = saturate(wxC + 0.5 * g.divot - 0.2 * under); lit += wxMirror(V, jit * 6.0 + nrm * 0.6 + (grain - 1.0) * 0.05 - g.lean * 0.02, wet, grain, sheen, con * wall) * (1.0 - 0.6 * painted); }" : ""}`);
  if (L.snow) b = before(b, "reflectedLight.directDiffuse = tOverlay(", `if (uLines.z > 0.5) {
  // A dark edge keeps the lines of play readable on white.
  float inside = gEdge(min(gp.x, ${num(FW)} - gp.x), ft.x), ew = 0.14 + max(0.09, ft.y);
  float e = gBand(gp.y - uLines.x, ew, ft.y);
  if (uLines.w > 0.5) e = max(e, gBand(gp.y - uLines.y, ew, ft.y));
  lit *= 1.0 - 0.8 * e * inside;
}`);
  return { ...o, fPars, body: b };
}

function blades(o, L, banks) {
  let v = turfCommon(o.vPars, L, banks);
  let m = o.vMain;
  if (L.snow) {
    m = before(m, "    float t = position.y;", `    // Fewer blades stand out of deeper snow.
    float open = saturate((1.0 - wxC) * 1.5);
    keep *= saturate((open - fract(r5 * 7.3 + r2) * 0.9) * 3.0);
    // The boundary is kept clear.
    float bound = tIn(root).z;
    keep *= smoothstep(0.17, 0.24, abs(bound + 0.17));`);
    m = before(m, "    float ang = r2 * 6.2832;", "    h *= mix(1.0, 0.6, saturate(wxC));");
    m = before(m, "vec3 alb = tPaint(c,", "wxCov = saturate((wxC - 0.25) * 1.4) * mix(0.55, 1.0, fract(r3 * 5.1 + r1)) * (0.6 + 0.3 * t);");
  }
  if (L.rain) m = before(m, "    float ang = r2 * 6.2832;", "    h *= 0.85;");
  m = swap(before(m, "    vec3 sun = tLight(", "    wxPoolK = wxPool(root);"), "tLight(", "wxBlade(");
  if (!L.night) m = swap(m, "float lit = mix(1.0, 0.5 + 1.05 * front, kk * 0.8 * leaf)", "float lit = mix(1.0, 0.7 + 0.6 * front, kk * 0.6 * leaf)");
  if (L.rain) m = before(m, "    vAt = vec4(root,", `    // Beads of water on the tips.
    float bead = step(0.8, fract(r1 * 13.7 + r3)) * t * t * (1.0 - painted);
    vAmb += vec3(0.95, 1.0, 1.05) * (0.05 * bead * res + 0.012 * t * (1.0 - V.z) * (1.0 - painted)) * ${L.night ? "6.0" : "1.0"};`);
  if (!L.night) m = swap(m, "sp * t * t * 0.006", "sp * t * t * 0.004");
  let fPars = overlay(o.fPars, L), b = o.body;
  if (L.cross) {
    fPars += "\n" + crossFn(L);
    b = swap(b, "vec3 sLit = max(vSun, 0.0) * sL * sVis", `vec3 sLit = max(vSun, 0.0) * sL * mix(sVis, 1.0 - wxCross(vAt.xy), ${num(share(L, banks))})`);
  }
  if (L.snow) b = before(b, "  sLit = tOverlay(", `  // Only where the turf draws the lines of play.
  if (uLines.z > 0.5) { float e = max(gBand(back.y - uLines.x, 0.23, 0.01), uLines.w > 0.5 ? gBand(back.y - uLines.y, 0.23, 0.01) : 0.0) * gEdge(min(back.x, ${num(FW)} - back.x), 0.01); sLit *= 1.0 - 0.8 * e; }`);
  return { ...o, vPars: v, vMain: m, fPars, body: b };
}
