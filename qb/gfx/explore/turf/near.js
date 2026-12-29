// Near-field geometry: stacked shells, upright cards of tufts, and
// instanced curved blades. uRing: center xy, radius, far limit in yards.
import { THREE, dice } from "../../render/shared.js";
import { f } from "./marks.js";
import { COMMON, PAINT, DEPTH } from "./glsl.js";

const R = "uniform vec4 uRing;\nuniform vec4 uRing2;\nuniform float uPxK;\n";
const NEAR = R + COMMON + PAINT + /* glsl */ `
// Ground and paint for one root.
Ground tRoot(vec2 p, float r){ return tFetch(p, vec2(r, 0.0), vec2(0.0, r)); }
vec3 tRootPaint(vec3 c, Ground g, vec2 p, float cov, out float painted){
  return tPaint(c, g, p, vec2(0.002, 0.0), vec2(0.0, 0.002), vec2(0.004), 1.0, cov, 0.95, painted);
}
// The mid-scale grain the ground carries, so geometry sits in it.
vec3 tGrain(vec2 p, Ground g, float lod){
  vec3 cn = textureLod(tCan, (p + tOff(p)) * CT, lod).rgb;
  vec3 c2 = textureLod(tCan, (p.yx + tOff(p).yx * 3.1) * CT * 0.32, max(lod - 1.0, 1.0)).rgb;
  float k = (textureLod(tClump, (p + tOff(p)) * 0.6, 2.0).r - 0.5) * 0.6;
  return tBladeCol(g.col, cn, 1.0) * (1.0 + (c2.g - CM.y) * 2.0 + k);
}
`;
const LIT = /* glsl */ `
vec3 tNearLit(vec3 c, vec2 n, float con, float sheen, float painted, float gain){
  vec3 V = normalize(cameraPosition - vGxW);
  float s; vec3 sunL = tSun(s);
  vec3 N = normalize(vec3(n, 1.0));
  vec3 lit = tLight(c, N, V, s * gain * mix(1.0, con, 0.4), con, sheen, painted, sunL, tIrr(viewMatrix[2].xyz));
  return tOverlay(lit, vGxW.xy, vec2(0.004), (0.7 + 0.5 * s) * mix(0.6, 1.0, con));
}`;
const UP = "normal = normalize((viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz); nonPerturbedNormal = normal;";
const PROJECT = `mvPosition = viewMatrix * vec4(transformed, 1.0);
gl_Position = projectionMatrix * mvPosition;`;
// Depth comes from where the view ray meets the ground, nudged toward the
// eye: the screen-space occlusion then sees a level field and makes no
// blotches of the tufts.
const FLAT_DEPTH = PROJECT + `
if (transformed.z > -0.5) {
  vec3 ray = (transformed - cameraPosition) / max(cameraPosition.z - transformed.z, 1e-3);
  vec3 hit = cameraPosition + ray * cameraPosition.z * 0.996;
  vec4 hc = projectionMatrix * viewMatrix * vec4(hit, 1.0);
  gl_Position.z = hc.z / hc.w * gl_Position.w;
}`;

// ---- Shells: discs of (unit xy, layer 0..1), drawn bottom up.
function shellGeometry(layers = 12, seg = 24) {
  const pos = [], idx = [];
  for (let l = 0; l < layers; l++) {
    const z = (l + 0.5) / layers, b = pos.length / 3;
    pos.push(0, 0, z);
    for (let i = 0; i < seg; i++) { const a = (i / seg) * Math.PI * 2; pos.push(Math.cos(a), Math.sin(a), z); idx.push(b, b + 1 + i, b + 1 + ((i + 1) % seg)); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  g.setIndex(idx);
  return g;
}
export const shell = {
  params: { transparent: true, depthWrite: false, side: THREE.DoubleSide },
  geometry: () => shellGeometry(),
  order: 3, limit: 9, reach: 0.35, radius: 0.7,
  tag: "shell",
  vPars: R + "varying float vLayer;",
  vMain: `vLayer = position.z; transformed = vec3(uRing.xy + position.xy * uRing.z, position.z * ${f(DEPTH * 0.75)}); ${PROJECT}`,
  fPars: R + COMMON + PAINT + "varying float vLayer;\nvec3 sAlb; float sP, sSheen;",
  lit: LIT,
  color: /* glsl */ `
vec2 gp = vGxW.xy;
vec2 dx = dFdx(gp), dy = dFdy(gp);
float fade = 1.0 - smoothstep(uRing.w * 0.4, uRing.w, distance(gp, cameraPosition.xy));
fade *= 1.0 - smoothstep(uRing.z * 0.8, uRing.z, distance(gp, uRing.xy));
if (fade <= 0.0) discard;
float lod = max(0.0, log2(sqrt(length(dx) * length(dy)) * CT * 1024.0));
float z = mix(0.3, 0.97, vLayer) / max(fade, 0.05);
float w = 0.03 + 0.16 * (1.0 - exp2(-0.5 * lod));
Ground sG = tFetch(gp, dx, dy);
vec2 sp = (gp + tOff(gp) - sG.lean * vLayer * DEP * 0.6) * CT;
vec3 cn = textureGrad(tCan, sp, dx * CT, dy * CT).rgb;
z += (1.0 - sG.relief) + sG.divot;
float a = smoothstep(z - w, z + w, cn.r) * mix(1.0, 0.6, saturate(lod / 4.0)) * min(1.0, fade * 3.0);
if (a < 0.03) discard;
diffuseColor.a = a;
vec3 c2 = textureGrad(tCan, (gp.yx + tOff(gp).yx * 3.1) * CT * 0.32, dx.yx * CT * 0.32, dy.yx * CT * 0.32).rgb;
float k = mix(1.0, 0.75 + 0.4 * vLayer, fade);
vec3 c = tBladeCol(sG.col, cn, 0.7) * (1.0 + (c2.g - CM.y) * 0.6) * k;
sAlb = tPaint(c, sG, gp, dx, dy, max(abs(dx) + abs(dy), vec2(0.004)), 1.0, 0.7 + 0.3 * vLayer, clamp((0.8 + 0.3 * vLayer) * (1.0 + (cn.g - CM.y)), 0.5, 1.3), sP);
sSheen = tSheen(sG.lean, normalize(cameraPosition - vGxW));
`,
  body: "reflectedLight.directDiffuse = tNearLit(sAlb, vec2(0.0), tOpen(gp), sSheen, sP, 1.0);",
};

// One plain mesh in random order: GPUs draw it far faster than as many
// tiny instances, and a shorter draw range thins it evenly.
function merged(pos, idx, count) {
  const rnd = dice(911), nv = pos.length / 3, ni = idx.length;
  const P = new Float32Array(count * nv * 3), N = new Float32Array(count * nv * 3), A = new Float32Array(count * nv * 4), I = new Uint32Array(count * ni);
  for (let i = 0; i < count; i++) {
    const r = [rnd(), rnd(), rnd(), (i + 0.5) / count];
    for (let v = 0; v < nv; v++) {
      const o = (i * nv + v) * 3;
      P[o] = pos[v * 3]; P[o + 1] = pos[v * 3 + 1]; N[o + 2] = 1;
      A.set(r, (i * nv + v) * 4);
    }
    for (let k = 0; k < ni; k++) I[i * ni + k] = i * nv + idx[k];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  g.setAttribute("aRoot", new THREE.BufferAttribute(A, 4));
  g.setIndex(new THREE.BufferAttribute(I, 1));
  g.userData = { count, per: ni };
  return g;
}
// uRing2: center xy of the outer ring. uRing2.z carries the share of instances drawn.
const ROOTS = NEAR + /* glsl */ `
attribute vec4 aRoot;
varying vec4 vC; varying vec4 vN;
float hsh(float n){ return fract(sin(n * 91.345) * 47453.5453); }
// Where this instance stands, and how much of it is left at this distance.
// uRing2.w > 0 splits off half the instances onto a ring twice as wide.
bool tOuter(){ return uRing2.w > 0.0 && fract(aRoot.w * 9973.0) > 0.5; }
vec4 tPlace(out float dens, out float r4){
  bool outer = tOuter();
  float rad = outer ? uRing.z * 2.0 : uRing.z;
  vec2 c = outer ? uRing2.xy : uRing.xy;
  float S = rad * 2.0;
  vec2 root = c + mod(aRoot.xy * S - c + rad, S) - rad;
  vec3 toC = cameraPosition - vec3(root, 0.0);
  float dist = length(toC);
  r4 = hsh(aRoot.z * 7.3 + 0.1);
  float far = (uRing2.w > 0.0 && !outer) ? uRing.w * 0.5 : uRing.w;
  float d = max(abs(root.x - c.x), abs(root.y - c.y));
  dens = (1.0 - smoothstep(far * 0.5, far, dist)) * (1.0 - smoothstep(rad * 0.7, rad, d));
  vec4 cl = projectionMatrix * viewMatrix * vec4(root, 0.0, 1.0);
  float keep = saturate((dens * 1.15 - r4 * 0.95 - 0.05) * 7.0);
  if (cl.w < -0.3 || abs(cl.x) > cl.w * 1.1 + 0.4 || abs(cl.y) > cl.w * 1.1 + 0.4) keep = 0.0;
  return vec4(root, dist, keep);
}
`;
const VARS = "varying vec4 vC; varying vec4 vN;\n" + COMMON + PAINT;

// ---- Blades of five vertices each.
export const blades = {
  params: { side: THREE.DoubleSide },
  count: 120000,
  geometry(n = 120000) { return merged([-1, 0, 0, 1, 0, 0, -0.8, 0.55, 0, 0.8, 0.55, 0, 0, 1, 0], [0, 1, 2, 2, 1, 3, 2, 3, 4], n); },
  order: 2.6, limit: 10, reach: 0.2, radius: 0.3, split: true,
  tag: "blade", normal: UP,
  vPars: ROOTS,
  vMain: /* glsl */ `
{
  float dens, r4; vec4 P = tPlace(dens, r4);
  vec2 root = P.xy; float dist = P.z, keep = P.w;
  vC = vec4(0.0); vN = vec4(0.0, 0.0, 1.0, 0.0);
  transformed = vec3(root, -1.0);
  if (keep > 0.0) {
    float r1 = aRoot.z, r2 = hsh(r1), r3 = hsh(r1 * 3.1 + 0.7);
    vec3 V = normalize(cameraPosition - vec3(root, 0.0));
    Ground g = tRoot(root, 0.02);
    float con = tOpen(root);
    keep *= step(r3 * 0.95 + 0.02, 1.0 - g.wear * 0.45) * (1.0 - smoothstep(0.1, 0.5, g.divot));
    float t = position.y, tt = t * t;
    float h = ${f(DEPTH)} * (0.8 + 0.5 * r1) * g.relief * keep * (1.0 - 0.5 * g.live * g.live);
    float ang = r2 * 6.2832;
    vec2 bend = (vec2(cos(ang), sin(ang)) * (0.4 + 1.0 * r3) + g.lean * 0.6) * h;
    vec2 sx = vec2(-V.y, V.x); sx /= max(length(sx), 1e-3);
    vec2 own = normalize(vec2(-bend.y, bend.x) + 1e-4);
    if (dot(own, sx) < 0.0) own = -own;
    sx = normalize(mix(own, sx, 0.6));
    // Never thinner than most of a pixel; width makes up for what was thinned.
    float wid = max((0.0022 + 0.0015 * r4) / sqrt(max(uRing2.z, 0.4)), dist * uPxK * 1.1) * min(1.0, keep * 3.0);
    transformed = vec3(root + sx * position.x * wid + bend * (0.35 * t + 0.65 * tt), h * (t - 0.25 * tt * saturate(length(bend) / max(h, 1e-4))) - 0.004);
    vec3 c = tGrain(root, g, 2.0) * (0.8 + 0.45 * r3) * (1.0 + vec3(0.6, 0.08, -0.5) * (r1 - 0.45) * 0.6);
    float painted, vis = saturate(dens * 2.5);
    c = tRootPaint(c, g, root, 0.6 + 0.4 * r2, painted);
    h *= 1.0 - 0.4 * painted;
    c *= mix(1.0, mix(0.66, 1.36, t), vis * (1.0 - 0.5 * painted));
    vec2 nn = -bend / max(h, 1e-4) * 0.3 + sx * position.x * 0.15;
    vC = vec4(c, tSheen(g.lean, V));
    vN = vec4(nn * vis, con, painted);
  }
  ${FLAT_DEPTH}
}`,
  fPars: VARS, lit: LIT,
  body: "reflectedLight.directDiffuse = tNearLit(vC.rgb, vN.xy, vN.z, vC.a, vN.w, 1.0);",
};

// ---- Cards: upright strips carrying a side view of the canopy, each
// fixed in place and angle, so nothing swims as the eye moves.
export const cards = {
  params: { side: THREE.DoubleSide, alphaToCoverage: true },
  count: 16000,
  geometry(n = 16000) { return merged([-1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 1, 0, 0, 1, 0, 1, 1, 0], [0, 1, 3, 3, 1, 4, 1, 2, 4, 4, 2, 5], n); },
  order: 2.5, limit: 10, reach: 0.2, radius: 0.3, split: true,
  tag: "card", normal: UP,
  vPars: ROOTS + "varying vec4 vT; varying vec4 vW;\n",
  vMain: /* glsl */ `
{
  float dens, r4; vec4 P = tPlace(dens, r4);
  vec2 root = P.xy; float dist = P.z, keep = P.w;
  vC = vec4(0.0); vN = vec4(0.0); vT = vec4(0.0); vW = vec4(0.0);
  transformed = vec3(root, -1.0);
  vec3 V = (cameraPosition - vec3(root, 0.0)) / dist;
  float r1 = aRoot.z;
  float ang = r1 * 3.14159;
  vec2 sd = vec2(cos(ang), sin(ang));
  // Cards add nothing seen from above or edge on.
  float a = keep * (1.0 - smoothstep(0.5, 0.85, V.z)) * smoothstep(0.2, 0.55, abs(sd.x * V.y - sd.y * V.x) / max(length(V.xy), 1e-3));
  if (a > 0.02) {
    float r2 = hsh(r1), r3 = hsh(r1 * 3.1 + 0.7);
    float len = clamp(dist * uPxK * 30.0, 0.1, 0.24) * (0.8 + 0.4 * r2);
    vec2 at = root + sd * position.x * len;
    Ground g = tRoot(at, max(0.01, dist * uPxK));
    a *= (1.0 - smoothstep(0.1, 0.6, g.divot)) * (1.0 - 0.4 * g.wear);
    float h = ${f(DEPTH)} * (0.9 + 0.4 * r3) * g.relief * sqrt(a) * mix(1.1, 0.85, smoothstep(1.5, 4.0, dist)) * (1.0 - 0.5 * abs(position.x));
    transformed = vec3(at - normalize(V.xy + 1e-4) * h * 0.5 * position.y, h * position.y - 0.004);
    vC = vec4(tGrain(at, g, clamp(log2(dist * uPxK * CT * 1024.0) + 1.0, 1.5, 6.0)), tSheen(g.lean, V));
    vN = vec4(g.wear, g.tone, tOpen(at), a);
    // Farther off each drawn blade stands for a tuft, so it stays over a pixel wide.
    vT = vec4(r3 * 7.0 + position.x * len / (tOuter() ? 1.8 : 1.1), floor(fract(r2 * 13.7) * 4.0), position.y, position.x);
    vW = vec4(at, smoothstep(1.2, 3.5, dist), g.divot);
  }
  ${FLAT_DEPTH}
}`,
  fPars: VARS + "varying vec4 vT; varying vec4 vW; uniform sampler2D tTuft;\nvec3 cAlb; float cP;",
  lit: LIT,
  color: /* glsl */ `
{
  vec2 tu = vec2(vT.x, (vT.y + mix(0.95, 0.05, vT.z)) * 0.25);
  vec2 ux = dFdx(tu), uy = dFdy(tu);
  uy.y *= 0.5;
  vec3 tf = textureGrad(tTuft, tu, ux, uy).rgb;
  // Mip levels thin the cover out; lower the cut to hold it.
  float lod = max(0.0, log2(max(abs(ux.x), abs(uy.x)) * 1024.0));
  float cut = 0.42 - 0.07 * min(lod, 3.0);
  float a = saturate((tf.g * mix(0.6, 1.15, vN.w) - cut) * 2.2 + 0.5);
  if (a < 0.13) discard;
  diffuseColor.a = a;
  float tone = clamp(1.0 + (tf.r - 0.48) * 1.8 + (vT.z - 0.5) * 0.25, 0.5, 1.6);
  Ground g;
  g.col = vC.rgb; g.lean = vec2(0.0); g.wear = vN.x; g.divot = vW.w; g.tone = vN.y; g.relief = 1.0; g.d0 = 0.0; g.live = 0.0;
  // Columns of the strip stand for single blades.
  float lane = fract(sin(floor(vT.x * 300.0) * 12.9898) * 43758.5453);
  vec2 dx = dFdx(vW.xy), dy = dFdy(vW.xy);
  // Between the root and the ground behind this fragment: edges stay
  // broken but lines keep their width from standing height.
  float reachK = mix(0.35, 0.7, vW.z);
  vec2 root = mix(vW.xy, cameraPosition.xy + (vGxW.xy - cameraPosition.xy) * (cameraPosition.z / max(cameraPosition.z - vGxW.z, 0.01)), reachK) + (vec2(lane, fract(lane * 7.1)) - 0.5) * 0.016;
  vec3 c = vC.rgb * tone * (1.0 + vec3(0.6, 0.08, -0.5) * (tf.b - 0.453));
  cAlb = tPaint(c, g, root, dx + vec2(0.002, 0.0), dy + vec2(0.0, 0.002), max(abs(dx) + abs(dy), vec2(0.006)), 0.8, 0.68 + 0.32 * lane, mix(1.0, tone, 0.7), cP);
}`,
  body: "reflectedLight.directDiffuse = tNearLit(cAlb, vec2(0.0), vN.z, vC.a, cP, 1.0) * mix(1.05, 1.0, cP);",
};
