// The one material every player is drawn with. Each vertex names a
// material in the player's palette; the atlases hold normals, shading and
// masks for kit and true color for skin. Build, corrective and hand shapes
// are applied here before skinning.
import { THREE } from "../render/shared.js";
import { weatherInputs } from "../weather/inputs.js";
import { MORPH_W } from "./pack.js";
import { TEXELS } from "./util.js";
import { FINGER_TEXELS } from "./hands.js";
import { call, merged, layout, blocks, hooked } from "./hooks.js";

const K = Object.assign({
  sun: 0.8, creases: 0.6, spec: 0.45, clothMin: 0.55, sheen: 0.3,
  shell: 0.8, gloss: 1.5, cavity: 0.3,
  digits: 0.82, // height of the number in its square
  squeeze: 0.9, gap: 0.12,
}, merged("tune"));
const f = (v) => v.toFixed(4);
// How much fill and floodlight reach a point.
const OCC = "mix(mix(0.5, 1.0, gxAo), 0.8 - 0.5 * plIn, plSkin)";

// A tiling map of fine surface: rg the slope of a knit, b its height,
// a soft blotches.
export function detailMap(n = 256) {
  const out = new Uint8Array(n * n * 4);
  let s = 1234567;
  const rnd = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296);
  const grid = (g) => { const v = Float32Array.from({ length: g * g }, rnd); return (x, y) => {
    const X = (x / n) * g, Y = (y / n) * g, i = Math.floor(X), j = Math.floor(Y), u = X - i, w = Y - j, a = u * u * (3 - 2 * u), b = w * w * (3 - 2 * w);
    const at = (p, q) => v[(q % g) * g + (p % g)];
    return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
  }; };
  const g4 = grid(4), g8 = grid(8), g16 = grid(16), g32 = grid(32), g64 = grid(64);
  const H = new Float32Array(n * n), cells = 16;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const v = (y / n) * cells, row = Math.floor(v), u = (x / n) * cells + (row & 1) * 0.5;
    const du = u - Math.floor(u) - 0.5, dv = v - row - 0.5;
    const hole = Math.min(1, Math.hypot(du, dv) * 2.6);
    H[y * n + x] = 0.75 * hole * hole * (3 - 2 * hole) + 0.25 * g64(x, y);
  }
  const h = (x, y) => H[((y + n) % n) * n + ((x + n) % n)];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const o = (y * n + x) * 4, dx = (h(x + 1, y) - h(x - 1, y)) * 2.5, dy = (h(x, y + 1) - h(x, y - 1)) * 2.5;
    const blot = 0.4 * g4(x, y) + 0.3 * g8(x, y) + 0.2 * g16(x, y) + 0.1 * g32(x, y);
    out[o] = 128 - clamp8(dx); out[o + 1] = 128 - clamp8(dy); out[o + 2] = 255 * h(x, y);
    out[o + 3] = 255 * Math.max(0, Math.min(1, (blot - 0.5) * 1.8 + 0.5));
  }
  const t = new THREE.DataTexture(out, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4; t.needsUpdate = true;
  t.userData.freeAfterUpload = true;
  return t;
}
const clamp8 = (v) => Math.max(-127, Math.min(127, v * 127));

const VARY = `varying vec2 vPlUv; varying vec3 vPlAux; varying vec3 vPlRest;
flat varying vec4 vPl0; flat varying vec4 vPl1; flat varying vec4 vPl2; flat varying vec4 vPl3;`;

const driveVecs = (head) => Math.max(5, Math.ceil(((head && head.drivers) || []).length / 4));

function shaders(head, wx, c) {
  const D = head.digits, cw = D.aspect + 2 * D.pad, ch = 1 + 2 * D.pad, most = head.maxMorphs || 5;
  const { block: B, add: A } = blocks(c);
  const vPars = `attribute vec4 aInfo; attribute vec4 aAux; attribute float aMorph;
uniform highp sampler2D tPlPal; uniform highp sampler2D tPlMorph;
uniform vec4 uPlDrive[${driveVecs(head)}]; uniform vec4 uPlFace; uniform vec4 uPlSway; uniform vec3 uPlSeat[2];
${VARY}
vec4 plMorph(int i) { return texelFetch(tPlMorph, ivec2(i & ${MORPH_W - 1}, i >> ${Math.log2(MORPH_W)}), 0); }
vec4 plData(int i) { return texelFetch(tPlPal, ivec2(i, int(uPlFace.w + 0.5)), 0); }
vec3 plTurn(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }${A("vPars")}`;
  const shape = `vec3 plPos = position;${A("rest")}
int plN = int(aInfo.w + 0.5);
if (plN > 0) {
  int at = int(aMorph + 0.5) * 2;
  if (plN == 255) { at += int(uPlFace.z + 0.5) * 2; plPos += plMorph(at).xyz; objectNormal += plMorph(at + 1).xyz; }
  else if (plN == 254) {
    // Fingers, blended as dual quaternions.
    vec4 e = plMorph(at), g = plMorph(at + 1);
    vec4 r = vec4(0.0, 0.0, 0.0, max(1.0 - e.w - g.x - g.y, 0.0)), d = vec4(0.0);
    int o = ${c.at.fingers} + int(e.x + 0.5) * 2;
    r += plData(o) * e.w; d += plData(o + 1) * e.w;
    if (g.x > 0.0) { o = ${c.at.fingers} + int(e.y + 0.5) * 2; r += plData(o) * g.x; d += plData(o + 1) * g.x; }
    if (g.y > 0.0) { o = ${c.at.fingers} + int(e.z + 0.5) * 2; r += plData(o) * g.y; d += plData(o + 1) * g.y; }
    float l = inversesqrt(max(dot(r, r), 1e-12)); r *= l; d *= l;
    plPos = plTurn(r, plPos) + 2.0 * (r.w * d.xyz - d.w * r.xyz + cross(r.xyz, d.xyz));
    objectNormal = plTurn(r, objectNormal);
  }
  else for (int i = 0; i < ${most}; i++) {
    if (i >= plN) break;
    vec4 e = plMorph(at + i * 2);
    int d = int(e.w + 0.5);
    float w = uPlDrive[d >> 2][d & 3];
    plPos += e.xyz * w;
    objectNormal += plMorph(at + i * 2 + 1).xyz * w;
  }
  objectNormal = normalize(objectNormal);
}${A("shape")}`;
  // Towels and hair trail behind the motion and flutter.
  const sway = B("sway", `if (aInfo.z > 0.0) {
  float s = aInfo.z / 255.0, k = s * s;
  vec3 o = uPlSway.xyz * k;
  float sp = length(uPlSway.xyz);
  o.x += sin(uPlSway.w - s * 4.0) * 0.12 * sp * k;
  o.z += sin(uPlSway.w * 1.3 - s * 5.0 + position.x * 20.0) * 0.15 * sp * k;
  transformed += o;
}`) + A("sway");
  // A hand on the ball sits a little off it, and the forearm follows.
  const seat = B("seat", `if (aAux.w != 0.0) { float s = aAux.w * 4.0; transformed += (s > 0.0 ? uPlSeat[0] : uPlSeat[1]) * abs(s); }`) + A("skinned");
  const vMain = `int pm = int(aInfo.x + 0.5) * 4, pr = int(uPlFace.w + 0.5);
vPl0 = texelFetch(tPlPal, ivec2(pm, pr), 0); vPl1 = texelFetch(tPlPal, ivec2(pm + 1, pr), 0);
vPl2 = texelFetch(tPlPal, ivec2(pm + 2, pr), 0); vPl3 = texelFetch(tPlPal, ivec2(pm + 3, pr), 0);
vPlUv = uv + uPlFace.xy * aInfo.y; vPlAux = aAux.xyz * 4.0; vPlRest = position;${A("vMain")}`;

  const fPars = `${wx.glsl}
uniform sampler2D tPlA; uniform sampler2D tPlB; uniform sampler2D tPlNum; uniform sampler2D tPlFine;
uniform vec4 uPlNum; uniform vec3 uPlFill; uniform vec3 uPlLine; uniform vec4 uPlSock; uniform vec2 uPlQ;
${VARY}
const vec3 PL_W = vec3(0.2126, 0.7152, 0.0722);
vec3 plLin(vec3 c) { return c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878); }
${B("digitPars", `// Distance outside digit d, in digit heights. q runs from the digit's lower left.
float plDigit(float d, vec2 q, vec2 gx, vec2 gy) {
  vec2 c = vec2((q.x + ${f(D.pad)}) / ${f(cw)}, (${f(1 + D.pad)} - q.y) / ${f(ch)});
  vec2 cell = vec2(mod(d, ${f(D.cols)}), floor(d / ${f(D.cols)} + 0.01)), k = vec2(${f(1 / D.cols)}, ${f(1 / D.rows)});
  vec2 g = k / vec2(${f(cw)}, ${f(-ch)});
  float v = textureGrad(tPlNum, (cell + clamp(c, 0.01, 0.99)) * k, gx * g, gy * g).r;
  return (0.5 - v) * ${f(2 * D.range)};
}`)}
float plBand(float t, float a, float b, float e) { return smoothstep(a - e, a + e, t) * (1.0 - smoothstep(b - e, b + e, t)); }
${A("fPars")}`;

  const wide = D.aspect * 2 + K.gap;
  const color = `int plK = int(vPl0.w + 0.5);
vec3 pA = texture2D(tPlA, vPlUv).rgb; vec4 pB = texture2D(tPlB, vPlUv);${A("maps")}
vec2 plN = vec2(0.0);
float plCloth = 0.0, plShell = 0.0, plSkin = 0.0, plOcc = 1.0, plRough = 0.6, plMetal = 0.0, plIn = 0.0, plLift = 0.0, plInk = 0.0;
// Derivatives are taken outside the branches.
${B("numberPrep", `vec2 nq = (vPlAux.xy - 0.5) / vec2(${f(K.digits * K.squeeze)}, ${f(K.digits)}) + vec2(0.0, 0.5);
vec2 ngx = dFdx(nq), ngy = dFdy(nq);
float nEdge = clamp(length(fwidth(nq)) * 0.7, 0.002, 0.06);`)}
float tEdge = clamp(fwidth(vPlAux.x), 0.004, 0.08);
${B("fine", `vec2 fq = vPlRest.xy + vPlRest.z * vec2(0.6, 0.45);
vec4 fine = vec4(0.5, 0.5, 0.5, 0.5);
float blot = 0.5;
if (uPlQ.x > 0.0) { fine = texture2D(tPlFine, fq * 38.0); blot = texture2D(tPlFine, fq * 1.7).a; }`)}${A("prep")}
vec3 plC;
if (plK == 3 || plK == 4 || plK == 5) {
  vec3 t = plLin(pA);
  plN = (pB.rg * 2.0 - 1.0) * vPl3.y; plRough = pB.b;
  if (plK == 5) { ${B("eyes", `plC = t * vPl0.rgb; plIn = vPlAux.x; plRough = max(plRough, 0.12);`)}${A("eyes")} }
  else {
    ${B("skin", `plC = t * vPl0.rgb;
    plSkin = 1.0;
    plRough = clamp(plRough + (blot - 0.5) * 0.12, 0.3, 0.9);`)}${A("skin")}
    if (plK == 3) {
      ${B("face", `// Beards and brows are stored as a known gray over the skin.
      float h = pB.a;
      vec3 hair = min(t, vec3(h * ${f(head.hair0 || 0.06)} * mix(1.0, 1.8, smoothstep(0.8, 1.0, h))));
      plC = (t - hair) * vPl0.rgb + hair * vPl1.rgb;
      plSkin = 1.0 - h;
      plRough = mix(plRough, 0.62, h);
      plIn = vPlAux.x;`)}${A("face")}
    }
    else {
      ${B("arm", `float at = vPlAux.x, sl = plBand(at, vPl1.w, vPl2.w, tEdge), tp = plBand(at, vPl3.x, vPl3.z, tEdge);
      float grain = dot(t, PL_W) / ${f(0.2126 * head.skinMean[0] + 0.7152 * head.skinMean[1] + 0.0722 * head.skinMean[2])};
      // A cuff casts a thin shade on the skin beside it.
      float lip = max(plBand(at, vPl1.w - 0.03, vPl2.w + 0.03, 0.03), plBand(at, vPl3.x - 0.03, vPl3.z + 0.03, 0.03));
      plC *= 1.0 - 0.25 * lip;
      float folds = 0.94 + 0.12 * blot + 0.05 * (fine.b - 0.5);
      float around = atan(vPlAux.z, vPlAux.y), near = 1.0 - smoothstep(0.01, 0.03, tEdge);
      // A bound hem at each end of a sleeve, a few soft creases at the elbow.
      float hem = min(at - vPl1.w, vPl2.w - at);
      float bind = 1.0 - smoothstep(0.035, 0.05, hem);
      float crease = sin(at * 42.0 + 1.8 * sin(around) + 5.0 * blot) * exp(-(at - 1.0) * (at - 1.0) * 30.0) * near;
      // A padded panel on an elbow sleeve, wound strips on tape.
      float pad = vPl3.w > 0.5 ? smoothstep(0.07, 0.16, hem) : 0.0;
      float seam = vPl3.w > 0.5 ? 1.0 - smoothstep(0.0, 0.012, abs(hem - 0.08)) : 0.0;
      float wind = 0.5 + 0.5 * sin(at * 110.0 + around);
      vec3 knit = vPl1.rgb * folds * (1.0 - 0.1 * bind) * (1.0 + 0.04 * crease * (1.0 - pad)) * (1.0 + 0.12 * pad) * (1.0 - 0.3 * seam) * mix(1.0, clamp(grain, 0.8, 1.2), 0.2);
      plC = mix(plC, knit, sl);
      plC = mix(plC, vPl2.rgb * (0.95 + 0.05 * wind) * (0.96 + 0.06 * blot), tp);
      plCloth = max(sl, tp * 0.7); plSkin *= 1.0 - max(sl, tp);
      plRough = mix(plRough, mix(0.72 - 0.12 * pad, 0.8, tp), max(sl, tp));
      plN *= 1.0 - 0.6 * plCloth;
      plLift = max(sl, tp) * 0.0012 + sl * (0.0003 * crease * (1.0 - pad) + pad * 0.0025) + tp * 0.0002 * wind;`)}${A("arm")}
    }
  }
} else {
  ${B("gear", `plN = (pA.rg * 2.0 - 1.0) * vPl3.y;
  float shade = pA.b * pA.b;
  plC = mix(mix(vPl0.rgb, vPl1.rgb, pB.b), vPl2.rgb, pB.a);
  plOcc = pB.r; plRough = vPl3.x < 0.0 ? pB.g : vPl3.x; plMetal = vPl2.w;
  plCloth = saturate(vPl1.w); plShell = saturate(-vPl1.w);`)}${A("gear")}
  if (plK == 1 && vPlAux.z > 0.01) {
    ${B("number", `// Folds push the print about a little.
    vec2 q = nq + plN * 0.012;
    float d;
    if (uPlNum.y < 0.0) d = plDigit(uPlNum.x, q + vec2(${f(D.aspect / 2)}, 0.0), ngx, ngy);
    else d = min(plDigit(uPlNum.x, q + vec2(${f(wide / 2)}, 0.0), ngx, ngy), plDigit(uPlNum.y, q + vec2(${f(wide / 2 - D.aspect - K.gap)}, 0.0), ngx, ngy));
    float on = smoothstep(0.2, 0.7, vPlAux.z);
    float fill = (1.0 - smoothstep(-nEdge, nEdge, d)) * on;
    float all_ = uPlNum.z > 0.0 ? (1.0 - smoothstep(-nEdge, nEdge, d - uPlNum.z)) * on : fill;
    plC = mix(mix(plC, uPlLine, all_), uPlFill, fill);
    plInk = all_;
    plLift = (1.0 - smoothstep(-0.012, 0.012, d - uPlNum.z)) * on * 0.0007;
    shade = mix(shade, 0.35 + 0.65 * shade, all_ * 0.25);`)}${A("number")}
  } else if (plK == 2) { ${B("sock", `plC = mix(uPlSock.rgb, plC, smoothstep(uPlSock.w - tEdge, uPlSock.w + tEdge, vPlAux.x));`)}${A("sock")} }
  else if (plK == 6) { ${B("hair", `plRough = max(plRough, 0.45);`)}${A("hair")} }
  ${B("shade", `plC *= shade;
  plRough = clamp(plRough, 0.05, 1.0);
  plRough = mix(max(plRough, ${f(K.clothMin)}), plRough, 1.0 - step(0.5, plCloth));
  plRough *= mix(1.0, ${f(K.shell)}, plShell);
  plRough = mix(plRough, 0.52, plInk * 0.6);`)}${A("shaded")}
}
${B("weave", `float plWeave = plCloth * (1.0 - 0.6 * plInk) * uPlQ.x;
plC *= 1.0 + (fine.b - 0.6) * 0.09 * plWeave;`)}
#ifdef WX_WET
  ${B("wet", `// Soaked cloth goes darker and richer.
  float plWet = wxWet * (0.75 + 0.25 * blot);
  plC = mix(plC, plC * plC / max(max(plC.r, max(plC.g, plC.b)), 0.05), 0.25 * plWet * plCloth) * mix(1.0, 0.78, plWet * plCloth);
  plRough = mix(plRough, min(plRough, 0.58), plWet * plCloth * 0.75);
  plRough *= 1.0 - 0.3 * wxWet * plSkin;
  plRough *= 1.0 - 0.2 * wxWet * plShell;`)}${A("wet")}
#endif
${A("color")}
diffuseColor.rgb = plC;`;

  const surface = `roughnessFactor = plRough; gxAo = plOcc;${A("surface")}`;

  const normal = `metalnessFactor = plMetal;
{
  vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition);
  vec2 s0 = dFdx(vPlUv), s1 = dFdy(vPlUv);
  vec3 r1 = cross(q1, normal), r2 = cross(normal, q0);
  vec3 T = r1 * s0.x + r2 * s1.x, Bt = r1 * s0.y + r2 * s1.y;
  float inv = inversesqrt(max(max(dot(T, T), dot(Bt, Bt)), 1e-30));
  vec3 mn = vec3(plN.x, -plN.y, sqrt(saturate(1.0 - dot(plN, plN))));
  vec3 bent = T * inv * mn.x + Bt * inv * mn.y + normal * max(mn.z, 0.2);
  // Raised edges of print and cuffs, and the knit.
  float hgt = ${B("height", `plLift + (fine.b - 0.5) * 0.00025 * plWeave`)};
  vec2 dh = vec2(dFdx(hgt), dFdy(hgt));
  float det = dot(q0, r1);
  vec3 grad = sign(det) * (dh.x * r1 + dh.y * r2);
  bent = normalize(bent);
  if (uPlQ.x > 0.0 && abs(det) > 1e-14) bent = normalize(abs(det) * bent - grad * uPlQ.x);
  normal = bent;
}${A("normal")}
#ifdef WX_SNOW
{
  ${B("snow", `// Flakes caught on shoulders and the crown of the helmet.
  float up = smoothstep(0.68, 0.96, inverseTransformDirection(nonPerturbedNormal, viewMatrix).z) * max(plCloth, plShell);
  vec2 fu = vPlRest.xz + vPlRest.y * vec2(0.7, -0.4);
  float fl = texture2D(tPlFine, fu * 2.3).a * 0.6 + texture2D(tPlFine, fu * 9.0 + 0.3).a * 0.4;
  float cov = up * (0.35 + 0.65 * smoothstep(0.4, 0.65, fl)) * mix(0.34, 0.22, plShell) * wxSnow;
  diffuseColor.rgb = mix(diffuseColor.rgb, WX_SNOW_COLOR, cov);
  roughnessFactor = mix(roughnessFactor, 0.8, cov);
  metalnessFactor *= 1.0 - cov;`)}${A("snow")}
}
#endif`;

  const light = `{ float kv = saturate(dot(normal, geometryViewDir));
  ${B("lightBase", `reflectedLight.directDiffuse *= mix(1.0, plOcc, ${f(K.creases)}) * mix(1.0, ${f(K.sun)}, plCloth);
  reflectedLight.directSpecular *= mix(1.0, ${f(K.spec)}, plCloth) * mix(1.0, plOcc, 0.5);
  reflectedLight.indirectSpecular *= mix(mix(1.0, ${f(K.spec)}, plCloth), ${f(K.gloss)}, plShell);`)}
  vec3 alb = material.diffuseContribution;
  if (plCloth > 0.0) {
    ${B("sheen", `// Sheen in the cloth's own hue, fed by the light already on it.
    float lit = min(dot(reflectedLight.directDiffuse + 1.6 * reflectedLight.indirectDiffuse, PL_W) / max(dot(alb, PL_W), 0.01), 2.5);
    reflectedLight.indirectDiffuse += plCloth * ${f(K.sheen)} * pow(1.0 - kv, 3.0) * lit * (mix(alb, vec3(dot(alb, PL_W)), 0.25) + 0.03);`)}${A("sheen")}
  }
  if (plSkin > 0.0) {
    ${B("skinLight", `// A little warmth where the light turns away.
    float d = dot(normal, (viewMatrix * vec4(uSunDir, 0.0)).xyz);
    reflectedLight.directDiffuse += alb * uSunCol * gxSun * vec3(0.06, 0.02, 0.009) * saturate(1.0 - abs(d) * 2.2) * plSkin;
    reflectedLight.directSpecular *= mix(1.0, 0.65, plSkin);`)}${A("skinLight")}
  }
  ${B("cavity", `// The shadow map is too coarse for the brim of a helmet.
  float h = plIn * ${f(K.cavity)};
  reflectedLight.directDiffuse *= 1.0 - h; reflectedLight.directSpecular *= 1.0 - h;
  reflectedLight.indirectDiffuse *= 1.0 - 0.6 * h; reflectedLight.indirectSpecular *= 1.0 - 0.8 * h;`)}${A("cavity")}
}${A("light")}
${wx.stdLight({ player: true, occ: B("occ", OCC), gloss: wx.wet > 0 ? 1.15 : 1 })}
#ifdef WX_WET
  ${B("wetLight", `reflectedLight.indirectSpecular *= 1.0 + 0.3 * plCloth * wxWet;`)}${A("wetLight")}
#endif${A("lit")}`;
  return { vPars, shape, sway, seat, vMain, fPars, color, surface, normal, light };
}

// The uniforms of one player.
export function playerUniforms(head = null, c = { head }) {
  const v4 = () => ({ value: new THREE.Vector4() }), v3 = () => ({ value: new THREE.Vector3() });
  return { uPlDrive: { value: new Float32Array(driveVecs(head) * 4) }, uPlFace: v4(), uPlSway: v4(), uPlSeat: { value: new Float32Array(6) }, uPlNum: v4(), uPlFill: v3(), uPlLine: v3(), uPlSock: v4(), ...merged("uniforms", c) };
}

// Makes the materials of one build.
export function createMaterials(light, pack, palette, theme = null) {
  const wx = weatherInputs(light), { head, maps } = pack;
  const c = { head, maps, wx, light, K, at: layout(head, TEXELS, FINGER_TEXELS), theme, f }, S = shaders(head, wx, c), edits = hooked("compile");
  const quality = { value: new THREE.Vector2(1, 0) };
  const shared = { tPlA: { value: maps.a || null }, tPlB: { value: maps.b || null }, tPlNum: { value: maps.digits }, tPlMorph: { value: maps.morph }, tPlFine: { value: maps.fine || null }, tPlPal: { value: palette }, uPlQ: quality, ...merged("shared", c) };
  const more = light.version >= 2 ? { role: "player", cloth: "plCloth" } : {};
  let visor = null;
  return {
    wx, quality, at: c.at, uniforms: () => playerUniforms(head, c),
    body(u) {
      const m = new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0 });
      m.name = "player";
      m.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader
          .replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>\n${S.shape}`)
          .replace("#include <begin_vertex>", "vec3 transformed = plPos;")
          .replace("#include <displacementmap_vertex>", `#include <displacementmap_vertex>\n${S.sway}`)
          .replace("#include <skinning_vertex>", `#include <skinning_vertex>\n${S.seat}`);
        for (const p of edits) p.compile(sh, c);
      };
      const o = {
        player: true, tag: "pl-body", weather: "own", ...more,
        uniforms: { ...wx.uniforms, ...shared, ...u },
        vPars: S.vPars, vMain: S.vMain, fPars: S.fPars, color: S.color, surface: S.surface, normal: S.normal, light: S.light,
      };
      call("shade", o, c);
      return light.shade(m, o);
    },
    // A lightly smoked shield over the eyes.
    visor() {
      if (visor) return visor;
      const params = { color: 0x10151b, roughness: 0.08, metalness: 0, transparent: true, opacity: 0.25, depthWrite: false }, o = {
        player: true, tag: "pl-visor", weather: "own", ...(light.version >= 2 ? { role: "player", fill: 0, rim: 0 } : {}),
        uniforms: { ...wx.uniforms }, fPars: wx.glsl,
        normal: "diffuseColor.a = mix(0.16, 0.6, pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0));",
        light: wx.stdLight({ player: true, gloss: 1.2 }) + "\nreflectedLight.indirectSpecular *= 1.6;",
      };
      call("visor", params, o, c);
      return (visor = light.std(params, o));
    },
  };
}
