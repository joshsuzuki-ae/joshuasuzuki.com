// Shade that moves with people. Each limb is laid on the turf along the
// light as a soft stroke. The turf under the strokes is cut into tiles,
// and each tile darkens what was drawn there by the share of light its
// strokes take. Tiles never overlap, so crossing shadows stay one shadow.
import { THREE, FIELD_WIDTH, CENTER_X } from "../render/shared.js";
import { editLast } from "../render/lighting.js";
import { weatherInputs } from "../weather/inputs.js";
import { B, armOf, foreOf, thighOf, shinOf } from "./rig.js";

const W = 256;               // texels across the table
export const LIMBS = 14;     // strokes a caster may have
const BLOCK = 2 + LIMBS * 2; // texels an entry: bounds, (light, count, strength), strokes
const TILE = 1.5;
const X0 = CENTER_X - 45, Y0 = -30, NX = 60, NY = 107;
const MAX_TILES = 1200, MAX_REFS = 8192, MAX_PER = 16;
const f = (v) => (+v).toFixed(4);
const v3 = (c) => `vec3(${c.map(f).join(", ")})`;

// The lights that throw shadows here and how hard. `spread` is penumbra
// per yard of height; `thin` is how fast strength falls off with height.
export function shadeLights(light) {
  const wx = weatherInputs(light), v2 = light.version >= 2, rig = v2 ? light.rig || null : null;
  const d = light.U.uSunDir.value;
  const overcast = Math.max(wx.overcast || 0, (rig && rig.overcast) || 0);
  const useRig = !!(rig && rig.floodlit && (rig.banks || []).length);
  const useWx = !useRig && !!wx.lit && !(v2 && wx.rigged);
  const flood = useRig || useWx;
  const relit = !!wx.relit || !!(rig && rig.stadiumShadow === false);
  const soft = rig && rig.softness ? rig.softness : overcast > 0 ? 1 + 2 * overcast : 1;
  const lights = [flood
    ? { dir: [d.x, d.y, d.z], k: 1, base: 0.03, spread: 0.035, thin: 0.12 }
    : overcast > 0
      ? { dir: [d.x, d.y, d.z], k: 1, base: 0.05 * soft, spread: 0.05 * soft, thin: 0.6 }
      : { dir: [d.x, d.y, d.z], k: 1, base: 0.03 * soft, spread: 0.022 * soft, thin: 0 }];
  const banks = useRig ? rig.banks.map((b, i) => ({ dir: b.dir, i }))
    : useWx ? wx.banks.map((b, i) => ({ ...b, i })).filter((b) => !b.key && b.color.some((c) => c > 0)) : [];
  const cross = useRig && rig.floods && rig.floods.shadows !== undefined ? Math.min(1, rig.floods.shadows) * 0.9 : 0.9;
  if (cross > 0) for (const b of banks.slice(0, 3)) {
    const dir = Array.isArray(b.dir) || ArrayBuffer.isView(b.dir) ? Array.from(b.dir) : b.dir.toArray();
    lights.push({ dir, bank: b.i, k: cross, base: 0.05, spread: 0.09, thin: 0.28 });
  }
  lights.forEach((L, i) => {
    const h = Math.hypot(L.dir[0], L.dir[1]);
    L.ch = i;
    L.ax = h > 1e-4 ? L.dir[0] / h : 1; L.ay = h > 1e-4 ? L.dir[1] / h : 0;
    L.z = Math.max(L.dir[2], 0.3); L.h = Math.sqrt(1 - L.z * L.z);
  });
  return { lights, wx, rig, v2, overcast, flood, useRig, useWx, relit };
}

function shadeMaterial(light, S, table, U) {
  const { lights, wx, rig, v2, flood, useRig, useWx, relit } = S;
  const grass = [0.035, 0.088, 0.023];
  const alb = wx.snow > 0 ? wx.snowColor : wx.wet > 0 ? [grass[0] * 0.66, grass[1] * 0.76, grass[2] * 0.72] : grass;
  const paint = wx.wet > 0 ? [0.47, 0.48, 0.45] : [0.53, 0.54, 0.51];
  const gain = relit ? 1.08 : 1.12;

  let extra = "float sPool = 1.0; vec3 sAdd0 = vec3(0.0), sAdd1 = vec3(0.0);";
  if (useWx) {
    const cut = lights.slice(1).map((L) => `sV1[${L.bank}] = min(sV1[${L.bank}], 1.0 - sOcc[${L.ch}]);`).join(" ");
    extra = `float sPool = wxFalloff(gp);
      vec4 sV0 = wxVisible(gp), sV1 = sV0; ${cut}
      vec3 sAdd0 = sAlb * wxAddLight(vec3(0.0, 0.0, 1.0), sV0) * (0.3183 * ${f(gain)} * sPool);
      vec3 sAdd1 = sAlb * wxAddLight(vec3(0.0, 0.0, 1.0), sV1) * (0.3183 * ${f(gain)} * sPool);`;
  } else if (v2 && rig) {
    const cut = lights.slice(1).map((L) => `if (i == ${L.bank}) sCut = sOcc[${L.ch}];`).join(" ");
    extra += `
      #ifdef GX_LIGHT
      sPool = gxPool(gp);
      ${useRig ? `#if GX_BANKS > 0
      float sOpenB = 1.0 - gxCross(gp);
      for (int i = 0; i < GX_BANKS; i++) {
        float sCut = 0.0; ${cut}
        vec3 sB = sAlb * gxBankCol(i, vGxW) * (max(gxBankDir(i, vGxW).z, 0.0) * 0.3183 * ${f(gain)});
        sAdd0 += sB * sOpenB; sAdd1 += sB * min(sOpenB, 1.0 - sCut);
      }
      #endif` : ""}
      #endif`;
  }

  const pars = `${useWx ? wx.glsl : ""}
uniform highp sampler2D tShade;
uniform vec4 uShadeK;    // strokes kept, contact strength, shadow strength
uniform vec4 uShadeB[4]; // each light's bearing xy and height
uniform vec4 uShadeS[4]; // each light's penumbra at the ground, per yard, thinning
flat varying vec2 vTile;
vec4 sAt(int i) { return texelFetch(tShade, ivec2(i % ${W}, i / ${W}), 0); }
`;
  const decl = (field) => `
vec3 sSun(out float sh) {
  sh = gxSun; vec3 c = vec3(0.0);
#if NUM_DIR_LIGHTS > 0
  c = directionalLights[0].color;
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  if (receiveShadow && sh > 0.0) {
    DirectionalLightShadow s = directionalLightShadows[0];
    ${field ? `#if defined( SHADOWMAP_TYPE_PCF )
    sh *= gxLive(vDirectionalShadowCoord[0], s.shadowMapSize, s.shadowIntensity, s.shadowBias, 1.0);
    #else` : ""}
    sh *= getShadow(directionalShadowMap[0], s.shadowMapSize, s.shadowIntensity, s.shadowBias, s.shadowRadius, vDirectionalShadowCoord[0]);
    ${field ? "#endif" : ""}
  }
  #endif
#endif
  return c;
}
vec3 sIrr(vec3 n) {
  vec3 i = getAmbientLightIrradiance(ambientLightColor);
  #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
  i += getIBLIrradiance(n);
  #endif
  ${field ? "i *= clamp(1.0 + (mix(uGxAmb.x, gxGround(vGxW.xy).b, uGxAmb.y) - uGxAmb.x) * 0.15, 0.65, 1.2);" : ""}
  return i;
}`;
  const body = `
vec2 gp = vGxW.xy;
vec2 sdx = dFdx(gp), sdy = dFdy(gp);
float spx = sqrt(max(length(sdx) * length(sdy), 1e-10));
float sOcc[4] = float[4](0.0, 0.0, 0.0, 0.0);
float sOpen = 1.0;
int s0 = int(vTile.x + 0.5), sn = int(vTile.y + 0.5), kept = int(uShadeK.x + 0.5);
vec4 sRef = vec4(0.0);
for (int r = 0; r < ${MAX_PER}; r++) {
  if (r >= sn) break;
  if ((r & 3) == 0) sRef = sAt(s0 + (r >> 2));
  int e = int(sRef[r & 3] + 0.5);
  vec4 bb = sAt(e), hd = sAt(e + 1);
  int cnt = int(hd.y + 0.5);
  if (hd.x < -0.5) {
    // Sky hidden by the body and the feet.
    if (gp.x < bb.x || gp.y < bb.y || gp.x > bb.z || gp.y > bb.w) continue;
    for (int i = 0; i < 3; i++) {
      if (i >= cnt) break;
      vec4 a = sAt(e + 2 + i * 2);
      vec2 d = (gp - a.xy) / a.zw;
      float t = max(1.0 - dot(d, d), 0.0);
      sOpen *= 1.0 - sAt(e + 3 + i * 2).x * t * t * t;
    }
    continue;
  }
  int ch = int(hd.x + 0.5);
  vec4 bs = uShadeB[ch], ss = uShadeS[ch];
  vec2 q = vec2(dot(gp, vec2(-bs.y, bs.x)), dot(gp, bs.xy) * bs.z);
  if (q.x < bb.x || q.y < bb.y || q.x > bb.z || q.y > bb.w) continue;
  cnt = min(cnt, kept);
  float o = sOcc[ch];
  for (int i = 0; i < ${LIMBS}; i++) {
    if (i >= cnt || o > 0.995) break;
    vec4 a = sAt(e + 2 + i * 2), b = sAt(e + 3 + i * 2);
    vec2 ab = a.zw - a.xy;
    float t = clamp(dot(q - a.xy, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
    vec2 m = mix(b.xz, b.yw, t); // radius, height
    float pen = max(ss.x + ss.y * m.y, spx * 0.75);
    float wide = max(m.x, pen * 0.7);
    float dist = length(q - a.xy - ab * t);
    float c = (1.0 - smoothstep(wide - pen, wide + pen, dist)) * min(1.0, m.x / wide * 1.2);
    o = max(o, c * hd.z / (1.0 + ss.z * m.y));
  }
  sOcc[ch] = o;
}
if (sOpen > 0.997 && sOcc[0] + sOcc[1] + sOcc[2] + sOcc[3] < 0.003) discard;
float sVis; vec3 sL = sSun(sVis);
vec3 sIrrad = sIrr(normal);
vec3 sV = normalize(cameraPosition - vGxW);
float sGr = 1.0 - saturate(sV.z), sG2 = sGr * sGr, sG3 = sG2 * sGr;
// About what the turf under this point reflects; the white border matters most.
float sIn = min(min(gp.x, ${f(FIELD_WIDTH)} - gp.x), min(gp.y + 10.0, 110.0 - gp.y));
float sPaint = ${wx.snow > 0 ? "0.0" : "1.0 - smoothstep(0.95, 1.05, abs(sIn + 1.0))"};
vec3 sAlb = mix(${v3(alb)}, ${v3(paint)}, sPaint);
float sLeaf = ${wx.snow > 0 ? "0.0" : "1.0 - 0.8 * sPaint"};
${extra}
vec3 sKey = sAlb * sL * (uSunDir.z * 0.3183 * ${f(gain)} * sPool);
vec3 sAmb = sAlb * sIrrad * (0.3183 * (1.0 + 0.3 * sG3 * sLeaf)) + sIrrad * (0.3183 * 0.012 * sG3);
${!relit ? `float sBack = saturate(-dot(sV.xy, uSunDir.xy) * 1.5), sFwd = saturate(dot(sV, uSunDir));
sFwd *= sFwd; sFwd *= sFwd;
sKey = sKey * (1.0 + 0.3 * sFwd * sLeaf) + sAlb * sL * vec3(0.14, 0.18, 0.06) * (sBack * sBack * sG2 * sLeaf);` : ""}
float sVis1 = min(sVis, 1.0 - sOcc[0] * uShadeK.z);
vec3 sC0 = sKey * sVis + sAdd0 + sAmb;
vec3 sC1 = sKey * sVis1 + sAdd1 + sAmb;
${wx.wet > 0 ? `// Wet grass mirrors the sky, shadow or not.
vec3 sMir = mix(${v3(wx.mirror.low)}, ${v3(wx.mirror.high)}, smoothstep(0.05, 0.4, sV.z)) * ((0.07 + 0.9 * sG2 * sG2) * ${flood ? "0.4" : "0.18"} * (1.0 - 0.6 * sPaint));
sC0 += sMir; sC1 += sMir;` : ""}
// Hidden sky, as the still contact shade under everyone else has it.
sC1 *= 1.0 - (1.0 - sOpen) * mix(0.72, 0.5, sVis1) * uShadeK.y;
sC0 = gxAir(gxVision(sC0, vGxW), vGxW); sC1 = gxAir(gxVision(sC1, vGxW), vGxW);
vec3 sRatio = clamp(sC1 / max(sC0, vec3(1e-5)), 0.0, 1.0);
reflectedLight.directDiffuse = sRatio;
reflectedLight.indirectDiffuse = vec3(0.0);
`;
  const o = {
    tag: "xs-shade", weather: "own",
    uniforms: { ...(useWx ? wx.uniforms : {}), tShade: { value: table }, ...U },
    vPars: "attribute vec2 aTile; flat varying vec2 vTile;",
    vMain: "vTile = aTile;",
    fPars: pars,
  };
  if (v2) Object.assign(o, { role: "field", ownFloods: true, vision: false, air: false, post: "outgoingLight = sRatio;" });
  const m = light.std({
    roughness: 1, transparent: true, depthWrite: false, blending: THREE.CustomBlending,
    blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, blendEquation: THREE.AddEquation,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, blendEquationAlpha: THREE.AddEquation,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }, o);
  m.userData.weather = "own";
  let h = 0;
  for (let i = 0; i < body.length; i++) h = (h * 31 + body.charCodeAt(i)) | 0;
  editLast(m, `xs-shade-${h >>> 0}`, (src) => {
    const a = src.indexOf("vec3 geometryPosition = - vViewPosition;"), c = src.indexOf("vec3 totalDiffuse");
    if (a < 0 || c < a) throw new Error("sideline: unexpected lighting chunk");
    const out = (src.slice(0, a) + body + src.slice(c)).replace("void main() {", () => `${decl(src.includes("vec3 gxGround("))}\nvoid main() {`);
    // The ratio already allows for air and the vision cone.
    return out.replace("#include <opaque_fragment>", "outgoingLight = sRatio; diffuseColor.a = 1.0;\n#include <opaque_fragment>");
  });
  return m;
}

// A caster: up to LIMBS strokes (ax ay az ra bx by bz rb), the broadest
// first, and up to three blots of hidden sky (x y rx ry k).
export function createCaster() {
  return { limbs: new Float32Array(LIMBS * 8), n: 0, blots: new Float32Array(15), nb: 0, on: true, x: 0, y: 0, k: 1 };
}
export function limb(c, ax, ay, az, ra, bx, by, bz, rb) {
  if (c.n >= LIMBS) return;
  const L = c.limbs, o = c.n++ * 8;
  L[o] = ax; L[o + 1] = ay; L[o + 2] = az; L[o + 3] = ra; L[o + 4] = bx; L[o + 5] = by; L[o + 6] = bz; L[o + 7] = rb;
}
export function blot(c, x, y, rx, ry, k) {
  if (c.nb >= 3) return;
  const A = c.blots, o = c.nb++ * 5;
  A[o] = x; A[o + 1] = y; A[o + 2] = rx; A[o + 3] = ry; A[o + 4] = k;
}

// Fills a caster from a solved body. J: 17 joints then 4 ends, in model
// space; F: the model-to-world 3x4; `bulk` widens padded bodies.
const JW = new Float64Array(63);
export function bodyCaster(c, J, F, k, bulk = 1, held = null) {
  for (let i = 0; i < 63; i += 3) {
    const x = J[i], y = J[i + 1], z = J[i + 2];
    JW[i] = F[0] * x + F[1] * y + F[3]; JW[i + 1] = F[4] * x + F[5] * y + F[7]; JW[i + 2] = F[10] * z + F[11];
  }
  const s = k * bulk, g = (i) => i * 3;
  const seg = (a, b, ra, rb) => limb(c, JW[a], JW[a + 1], JW[a + 2], ra * s, JW[b], JW[b + 1], JW[b + 2], rb * s);
  c.n = c.nb = 0;
  c.x = JW[0]; c.y = JW[1];
  const hd = g(B.head), nk = g(B.neck), ch = g(B.chest);
  limb(c, JW[0], JW[1], JW[2] - 0.04 * k, 0.16 * s, JW[ch], JW[ch + 1], JW[ch + 2] + 0.08 * k, 0.17 * s);
  limb(c, JW[nk], JW[nk + 1], JW[nk + 2], 0.07 * s, JW[hd], JW[hd + 1], JW[hd + 2] + 0.1 * k, 0.12 * s);
  seg(g(armOf(0)), g(armOf(1)), 0.1, 0.1);
  for (let i = 0; i < 2; i++) { seg(g(thighOf(i)), g(shinOf(i)), 0.1, 0.07); seg(g(shinOf(i)), g(19 + i), 0.07, 0.05); }
  // What is held comes ahead of the arms, which lower levels drop.
  if (held) for (let i = 0; i < held.length; i += 8) limb(c, held[i], held[i + 1], held[i + 2], held[i + 3], held[i + 4], held[i + 5], held[i + 6], held[i + 7]);
  for (let i = 0; i < 2; i++) seg(g(armOf(i)), g(foreOf(i)), 0.06, 0.05);
  for (let i = 0; i < 2; i++) seg(g(foreOf(i)), g(17 + i), 0.05, 0.04);
  for (let i = 0; i < 2; i++) {
    const a = g(19 + i), fx = (F[0] / k) * 0.1 * k, fy = (F[4] / k) * 0.1 * k;
    limb(c, JW[a] - fx * 0.3, JW[a + 1] - fy * 0.3, JW[a + 2] - 0.04, 0.05 * k, JW[a] + fx * 1.3, JW[a + 1] + fy * 1.3, Math.max(0.03, JW[a + 2] - 0.06), 0.05 * k);
  }
  const low = Math.max(0, Math.min(1, (1.0 - J[2]) / 0.4));
  const r = (0.78 + 0.2 * low) * k;
  blot(c, JW[0], JW[1], r, r, 0.62 + 0.2 * low);
  for (let i = 0; i < 2; i++) {
    const a = g(19 + i), up = Math.max(0, 1 - (JW[a + 2] - 0.1 * k) / 0.3);
    if (up > 0.05) blot(c, JW[a] + F[0] * 0.06, JW[a + 1] + F[4] * 0.06, 0.3 * k, 0.3 * k, 0.6 * up);
  }
  return c;
}

export function createShade(light, room = 32) {
  const S = shadeLights(light);
  const per = S.lights.length + 1, entries = room * per;
  const refs0 = entries * BLOCK;
  const rows = Math.ceil((refs0 + MAX_REFS / 4) / W);
  const D = new Float32Array(W * rows * 4);
  const table = new THREE.DataTexture(D, W, rows, THREE.RGBAFormat, THREE.FloatType);
  table.needsUpdate = true;
  const four = (fn) => ({ value: [0, 1, 2, 3].map((i) => new THREE.Vector4(...(S.lights[i] ? fn(S.lights[i]) : [1, 0, 1, 0]))) });
  const K = new THREE.Vector4(LIMBS, S.relit ? 1.3 + 0.2 * Math.min(1, S.overcast) : 1, 1, 0);
  const U = {
    uShadeK: { value: K },
    uShadeB: four((L) => [L.ax, L.ay, L.z, 0]),
    uShadeS: four((L) => [L.base, L.spread, L.thin, 0]),
  };

  const P = new Float32Array(MAX_TILES * 12), N = new Float32Array(MAX_TILES * 12), T = new Float32Array(MAX_TILES * 8), I = new Uint16Array(MAX_TILES * 6);
  for (let i = 0; i < MAX_TILES; i++) {
    for (let k = 0; k < 4; k++) { P[i * 12 + k * 3 + 2] = 0.01; N[i * 12 + k * 3 + 2] = 1; }
    const v = i * 4; I.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
  }
  const g = new THREE.BufferGeometry();
  const pos = new THREE.BufferAttribute(P, 3).setUsage(THREE.DynamicDrawUsage), tile = new THREE.BufferAttribute(T, 2).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute("position", pos); g.setAttribute("normal", new THREE.BufferAttribute(N, 3)); g.setAttribute("aTile", tile);
  g.setIndex(new THREE.BufferAttribute(I, 1));
  g.setDrawRange(0, 0);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(CENTER_X, 50, 0), 100);
  const mesh = new THREE.Mesh(g, shadeMaterial(light, S, table, U));
  mesh.name = "sideline shade";
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.renderOrder = 1.1;

  // Per tile, the entries over it.
  const count = new Uint8Array(NX * NY), head = new Int32Array(NX * NY).fill(-1);
  const linkE = new Int32Array(MAX_REFS), linkN = new Int32Array(MAX_REFS), used = new Int32Array(MAX_TILES);
  let nE = 0, nL = 0, nT = 0, lightsOn = S.lights.length, refsLeft = MAX_REFS;
  const frustum = new THREE.Frustum(), M = new THREE.Matrix4(), ball = new THREE.Sphere();

  function cover(e, x0, y0, x1, y1) {
    const i0 = Math.max(0, Math.floor((x0 - X0) / TILE)), i1 = Math.min(NX - 1, Math.floor((x1 - X0) / TILE));
    const j0 = Math.max(0, Math.floor((y0 - Y0) / TILE)), j1 = Math.min(NY - 1, Math.floor((y1 - Y0) / TILE));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const t = j * NX + i, n = count[t];
      if (n >= MAX_PER) continue;
      if ((n & 3) === 0) { if (refsLeft < 4) continue; refsLeft -= 4; }
      if (!n) { if (nT >= MAX_TILES) { refsLeft += 4; continue; } used[nT++] = t; }
      count[t] = n + 1; linkE[nL] = e; linkN[nL] = head[t]; head[t] = nL++;
    }
  }
  const put = (e, a, b, c, d) => { const o = e * 4; D[o] = a; D[o + 1] = b; D[o + 2] = c; D[o + 3] = d; };

  function lay(c) {
    if (nE + per > entries) return;
    if (c.nb) {
      const e = nE++ * BLOCK, A = c.blots;
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (let i = 0; i < c.nb; i++) {
        const o = i * 5, x = A[o], y = A[o + 1], rx = A[o + 2], ry = A[o + 3];
        put(e + 2 + i * 2, x, y, rx, ry); put(e + 3 + i * 2, A[o + 4] * c.k, 0, 0, 0);
        x0 = Math.min(x0, x - rx); x1 = Math.max(x1, x + rx); y0 = Math.min(y0, y - ry); y1 = Math.max(y1, y + ry);
      }
      put(e, x0, y0, x1, y1); put(e + 1, -1, c.nb, 0, 0);
      cover(e, x0, y0, x1, y1);
    }
    if (!c.n) return;
    const A = c.limbs;
    for (let l = 0; l < lightsOn; l++) {
      const L = S.lights[l], e = nE++ * BLOCK, n = Math.min(c.n, l ? 9 : K.x);
      let u0 = 1e9, v0 = 1e9, u1 = -1e9, v1 = -1e9;
      for (let i = 0; i < n; i++) {
        const o = i * 8, za = Math.max(0, A[o + 2]), zb = Math.max(0, A[o + 6]);
        const ua = -L.ay * A[o] + L.ax * A[o + 1], va = (L.ax * A[o] + L.ay * A[o + 1]) * L.z - za * L.h;
        const ub = -L.ay * A[o + 4] + L.ax * A[o + 5], vb = (L.ax * A[o + 4] + L.ay * A[o + 5]) * L.z - zb * L.h;
        const ra = A[o + 3], rb = A[o + 7];
        put(e + 2 + i * 2, ua, va, ub, vb); put(e + 3 + i * 2, ra, rb, za, zb);
        const pa = L.base + L.spread * za, pb = L.base + L.spread * zb;
        const ma = Math.max(ra, pa * 0.7) + pa + 0.1, mb = Math.max(rb, pb * 0.7) + pb + 0.1;
        u0 = Math.min(u0, ua - ma, ub - mb); u1 = Math.max(u1, ua + ma, ub + mb);
        v0 = Math.min(v0, va - ma, vb - mb); v1 = Math.max(v1, va + ma, vb + mb);
      }
      put(e, u0, v0, u1, v1);
      put(e + 1, L.ch, n, L.k * c.k, 0);
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (let k = 0; k < 4; k++) {
        const u = k & 1 ? u1 : u0, v = (k & 2 ? v1 : v0) / L.z;
        const x = -L.ay * u + L.ax * v, y = L.ax * u + L.ay * v;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      cover(e, x0, y0, x1, y1);
    }
  }

  const casters = [];
  const api = {
    mesh, casters, lights: S.lights, relit: S.relit, tiles: 0,
    add() { const c = createCaster(); casters.push(c); return c; },
    quality(level) {
      K.x = level >= 2 ? 9 : level === 1 ? 12 : LIMBS;
      lightsOn = level >= 2 ? Math.min(2, S.lights.length) : level === 1 ? Math.min(3, S.lights.length) : S.lights.length;
    },
    // Lays the shade of every caster near the view.
    draw(camera) {
      nE = nL = nT = 0; refsLeft = MAX_REFS;
      // Looks set how hard the key light's shadows are after the parts are built.
      const hard = Math.min(S.rig?.shadow ?? 1, light.sun?.shadow?.intensity ?? 1);
      K.z = Math.min(1, Math.max(0, hard));
      if (camera) frustum.setFromProjectionMatrix(M.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      for (const c of casters) {
        if (!c.on) continue;
        if (camera) { ball.center.set(c.x, c.y, 0); ball.radius = 4.5; if (!frustum.intersectsSphere(ball)) continue; }
        lay(c);
      }
      let r = refs0;
      for (let i = 0; i < nT; i++) {
        const t = used[i], n = count[t];
        let k = 0;
        for (let l = head[t]; l >= 0; l = linkN[l]) D[r * 4 + k++] = linkE[l];
        const x = X0 + (t % NX) * TILE, y = Y0 + Math.floor(t / NX) * TILE, o = i * 12;
        P[o] = x; P[o + 1] = y; P[o + 3] = x + TILE; P[o + 4] = y; P[o + 6] = x + TILE; P[o + 7] = y + TILE; P[o + 9] = x; P[o + 10] = y + TILE;
        for (let q = 0; q < 4; q++) { T[i * 8 + q * 2] = r; T[i * 8 + q * 2 + 1] = n; }
        r += (n + 3) >> 2;
        count[t] = 0; head[t] = -1;
      }
      api.tiles = nT;
      g.setDrawRange(0, nT * 6);
      if (nT) {
        pos.clearUpdateRanges(); pos.addUpdateRange(0, nT * 12); pos.needsUpdate = true;
        tile.clearUpdateRanges(); tile.addUpdateRange(0, nT * 8); tile.needsUpdate = true;
        table.needsUpdate = true;
      }
    },
    dispose() { table.dispose(); },
  };
  return api;
}
