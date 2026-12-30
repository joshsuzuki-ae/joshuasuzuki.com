// Standing blades for low and replay cameras. Blades keep fixed places in
// cells of ground. Cells come in sizes that double, each holding the same
// number of blades, and each frame only the cells in view are drawn, at
// the size that keeps about as many blades on every patch of screen.
// Neighboring sizes hand over gradually, so density has no seams and
// nothing pops as the camera moves.
//
// Every blade is a quad a little wider than itself. The fragment shader
// blends in the share of each pixel the blade covers, so thin blades glide
// across pixels where opaque slivers would pop. One small batch of quads
// is drawn many times over, and each blade finds its place from its number.
import { THREE } from "../render/shared.js";
import { common, overlayOnly } from "./glsl.js";

export const BATCH = 128;          // blades drawn per instance
const PARTS = 8;                   // instances that fill one cell
const FULL = BATCH * PARTS;
const C0 = 0.25, LEVELS = 9;       // cells from a quarter yard to 64 yards
const MOST = 4096;                 // instances at most
const REACH = 15;                  // how far out blades run, in frame heights
const DENSE = 54000;               // blades per square frame height of ground
const NEAREST = 3.8;               // nearer than this (frame heights) no more are added
const FADE = 6;                    // how quickly one blade fades in

export function bladeBatch() {
  const P = new Float32Array(BATCH * 12), N = new Float32Array(BATCH * 12), I = new Uint16Array(BATCH * 6);
  const Q = [-1, 0, 1, 0, -1, 1, 1, 1], T = [0, 1, 2, 2, 1, 3];
  for (let i = 0; i < BATCH; i++) {
    for (let v = 0; v < 4; v++) {
      const o = (i * 4 + v) * 3;
      P[o] = Q[v * 2]; P[o + 1] = Q[v * 2 + 1]; P[o + 2] = i; N[o + 2] = 1;
    }
    for (let k = 0; k < 6; k++) I[i * 6 + k] = i * 4 + T[k];
  }
  return { position: new THREE.BufferAttribute(P, 3), normal: new THREE.BufferAttribute(N, 3), index: new THREE.BufferAttribute(I, 1) };
}

const farthest = (p, o) => o.d - p.d;
const ease = (x) => { const t = Math.min(1, Math.max(0, x - 1)); return t * t * (3 - 2 * t); };
// Share of a cell's blades shown at x times the distance where that size
// of cell is full. This size and the next add up to 1/x².
export function shareAt(x) {
  if (x <= 0.5 || x >= 2) return 0;
  return x < 1 ? ease(2 * x) : 1 / (x * x) - 0.25 * ease(x);
}
export const farOf = (d, h) => d * Math.sqrt(Math.sqrt(Math.max(d / h, 1)));
const nearOf = (f, h) => (f <= h ? f : h * (f / h) ** 0.8);

const VARS = "varying vec3 vSun, vAmb;\nvarying vec4 vEdge, vAt;\n";
// uSward: frame heights per yard of distance, where blades end in frame
// heights, overall strength, density share.
// uLod: x is the distance at which a cell is full per yard of its width,
// y the distance inside which density stops rising, z the eye's height.
// Distance here is stretched by how flatly the ground is seen, since one
// pixel then covers more of it.
// tCells, one texel per instance: corner, width, and size number * 16 + part.
const vpars = (W) => "uniform vec4 uSward;\nuniform vec3 uLod;\nuniform float uPxK;\nuniform highp sampler2D tCells;\n" + common(W) + VARS + /* glsl */ `
vec2 tJit = vec2(0.0); // where the blade reads the live shadow map
uint tMix(uint x){ x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
float tU(uint x){ return float(x >> 8) * (1.0 / 16777216.0); }
float tFar(float d){ return max(d * sqrt(sqrt(max(d / uLod.z, 1.0))), uLod.y); }
float tShare(float x){
  if (x < 1.0) return smoothstep(1.0, 2.0, 2.0 * x);
  return max(0.0, 1.0 / (x * x) - 0.25 * smoothstep(1.0, 2.0, x));
}
`;

const vmain = (W) => /* glsl */ `
{
  vec4 aCell = texelFetch(tCells, ivec2(gl_InstanceID & 255, gl_InstanceID >> 8), 0);
  float S = aCell.z;
  uint code = uint(aCell.w + 0.5);
  uint id = (code & 15u) * ${BATCH}u + uint(position.z + 0.5);
  ivec2 ci = ivec2(floor(aCell.xy / S + 0.5)) + 8192;
  uint seed = tMix(uint(ci.x) * 73856093u ^ uint(ci.y) * 19349663u ^ (code >> 4) * 83492791u);
  uint hs = tMix(id * 2654435761u + seed);
  // An even spread over the cell, in which any first stretch is even too.
  vec2 at = vec2(tU(id * 3242174889u + seed), tU(id * 2447445413u + tMix(seed))) + (vec2(float(hs & 255u), float((hs >> 8) & 255u)) / 255.0 - 0.5) * 0.012;
  vec2 root = aCell.xy + at * S;
  vec3 toC = cameraPosition - vec3(root, 0.0);
  float dist = length(toC);
  float e = dist * uSward.x;
  float r1 = tU(hs), r4 = (float(id) + 0.5) / ${FULL}.0;
  float left = tShare(tFar(dist) / (S * uLod.x)) * (1.0 - smoothstep(uSward.y * 0.6, uSward.y, e)) * uSward.z;
  float keep = saturate((left * ${(1 + 1 / FADE).toFixed(3)} - r4) * ${FADE}.0);
  vec4 cl = projectionMatrix * viewMatrix * vec4(root, 0.02, 1.0);
  if (cl.w < 0.0 || abs(cl.x) > cl.w * 1.06 + 0.1 || cl.y > cl.w * 1.02 + 0.02 || cl.y < -cl.w * 1.1 - 0.12) keep = 0.0;
  transformed = vec3(root, -1.0);
  vSun = vAmb = vec3(0.0); vEdge = vec4(0.0); vAt = vec4(root, 1.0, 1.0);
  if (keep > 0.0) {
    uint h2 = tMix(hs ^ 0x9e3779b9u), h3 = tMix(h2 + 0x85ebca6bu);
    float r2 = tU(h2), r3 = tU(h3), r5 = tU(tMix(h3 ^ 0xc2b2ae35u));
    vec3 V = toC / dist;
    float sub = dist * uPxK; // yards per pixel
    vec2 off = tOff(root);
    Ground g = tFetch(root, vec2(0.03, 0.0), vec2(0.0, 0.03));
    keep *= (1.0 - smoothstep(0.1, 0.5, g.divot)) * saturate((1.1 - g.wear * 0.55 - r5 * 0.8) * 5.0);
    ${W.bladeKeep}
    float t = position.y;
    // How well one blade still resolves: 1 close up, 0 at the limit.
    float res = 1.0 - smoothstep(3.0, 13.0, e);

    // Neighbouring blades share vigor and facing in patches several pixels across.
    float gl = clamp(log2(e / 1080.0 * 8.0 * TT * 1024.0), 0.0, 6.0);
    vec3 grp = clamp(tN(textureLod(tTuft, (root + off) * TT, gl).rgb) * (1.0 + 0.25 * gl), -2.5, 2.5);
    // And, close up, in crowns a few centimetres across.
    ivec2 cell = ivec2(floor(root * 28.0 + grp.gb * 0.4));
    uint hc = tMix(uint(cell.x + 4096) * 73856093u ^ uint(cell.y + 4096) * 19349663u);
    vec3 crown = (vec3(float(hc & 1023u), float((hc >> 10) & 1023u), float((hc >> 20) & 1023u)) / 1023.0 - 0.5) * res;

    float lensK = smoothstep(0.34, 0.65, uSward.x); // 0 through a long lens
    // Mown short. Heights stay under 0.07 yd, which the pipeline's occlusion counts as ground.
    float h = (0.026 + 0.034 * r1 + 0.006 * step(0.94, r5)) * mix(0.8, 1.05, smoothstep(1.5, 8.0, e)) * mix(0.78, 1.0, lensK);
    h *= clamp(1.0 + 0.08 * grp.r + 0.25 * crown.x, 0.75, 1.25);
    h = min(0.066, h) * min(g.relief, 1.0) * mix(0.6, 1.0, keep) * (1.0 - 0.5 * g.live * g.live);
    float ang = r2 * 6.2832;
    vec2 dirb = normalize(vec2(cos(ang), sin(ang)) + crown.yz * 1.6);
    // Blades under the ball lie down.
    if (uBallA.w > 0.0) {
      vec3 bc = uBall.xyz + uBallA.xyz * 0.7 * tBallD(root);
      float clear = bc.z - uBall.w;
      h *= mix(1.0, mix(0.25, 1.0, smoothstep(uBall.w * 0.4, uBall.w * 1.4, distance(root, bc.xy))), 1.0 - smoothstep(0.02, 0.12, clear));
    }
    vec2 bend = (dirb * (0.2 + 0.8 * r3 * r3) + g.lean * 0.35) * h;
    ${W.bladeH}
    vec2 sx = vec2(-V.y, V.x) / max(length(V.xy), 1e-3);
    vec2 own = vec2(-dirb.y, dirb.x);
    if (dot(own, sx) < 0.0) own = -own;
    vec2 side = normalize(mix(own, sx, 0.5 + 0.4 * (1.0 - res)));

    // Long lenses get shorter, gentler blades.
    float calmK = mix(0.55, 1.0, lensK);
    // Sparse blades on lower tiers stay quieter.
    float sparse = mix(0.65, 1.0, smoothstep(0.25, 0.7, uSward.w));
    float kk = mix(0.7, 1.0, res) * calmK * sparse;
    float kg = 1.3 * calmK * sparse;
    vec3 c = g.col * (1.0 + 0.1 * grp.r + 0.1 * crown.x) * vec3(1.06, 1.0, 1.0);
    c *= mix(vec3(1.0), (0.85 + 0.3 * r5) * (1.0 + vec3(0.6, 0.05, -0.4) * (r3 - 0.5) * 0.8), kk);
    c *= 1.0 + vec3(0.6, 0.05, -0.4) * (0.14 * grp.g + 0.2 * crown.y);
    // Now and then a dry blade.
    float dry = step(0.996 - 0.05 * g.wear, fract(r5 * 31.7 + r1 * 7.1));
    c = mix(c, vec3(0.12, 0.105, 0.05), dry * 0.45 * kk);

    float cur = 0.85 * t;
    float zz = t - 0.18 * t * cur * saturate(length(bend) / max(h, 1e-4));

    // Close up a blade takes the paint at its root. Further off the lookup
    // leans toward the ground seen behind it, which keeps lines true to size.
    vec2 mid = root + bend * 0.5;
    float drag = mix(0.15, 1.0, smoothstep(2.5, 7.0, e));
    float grow = cameraPosition.z / max(cameraPosition.z - h * 0.6, 0.02);
    vec2 look = mix(root, cameraPosition.xy + (mid - cameraPosition.xy) * grow, drag);
    float fpw = max(0.005, sub * (0.6 + 1.2 * drag));
    vec2 ft = fpw * (1.0 + abs(V.xy) * drag * (1.0 / max(V.z, 0.2) - 1.0));
    ${W.bladeCover}
    float painted;
    vec3 alb = tPaint(c, g, look, vec2(ft.x, 0.0), vec2(0.0, ft.y), ft, 0.86 + 0.14 * r2, 0.92 + 0.12 * r5, painted);
    float shrink = 1.0 - 0.35 * painted;

    // Half width of one blade in pixels. Widths follow the frame rather
    // than the pixel, so coverage holds at any resolution.
    float fk = sqrt(uSward.x / uPxK / 720.0);
    float mw = mix(1.3, 0.85, res) * (0.8 + 0.4 * r2) * inversesqrt(max(uSward.w, 0.35) * 0.75 + 0.25) * mix(0.9, 1.0, lensK);
    float hw = max((0.0024 + 0.0018 * r5) / sub, mw * fk);
    float x = position.x * (hw * (1.0 - 0.4 * t) + 1.0);
    // Far off, blades give way along the edges of painted lines.
    vEdge = vec4(x, hw, t, mix(0.9, 1.0, lensK) * keep * (1.0 - 0.7 * drag * saturate(2.0 - abs(4.0 * painted - 2.0) + 0.5 * painted)));
    transformed = vec3(root + side * x * sub + bend * cur * shrink, h * zz * shrink - 0.003);

    // This blade's own facing. Wrapped diffuse lights the face turned to
    // the sun, and light through the leaf keeps the other from going black.
    vec2 face = vec2(side.y, -side.x);
    vec3 Nb = normalize(vec3(face * 0.7 - dirb * 0.3 + (vec2(fract(r2 * 7.7), r5) - 0.5) * 1.4 + side * position.x * 0.3 * res, 0.7 - 0.25 * r3));
    vec3 L = uSunW;
    float front = saturate((dot(Nb, L) + 0.25) / 1.25);
    float leaf = (1.0 - 0.6 * painted) * (1.0 - 0.7 * tCov);
    float green = (1.0 - max(painted, tCov));
    float grad = mix(1.0 - 0.55 * kg * leaf, 1.0 + 0.5 * kg * leaf, t);
    float lit = mix(1.0, 0.5 + 1.05 * front, kk * 0.8 * ${W.hard} * leaf) * clamp(1.0 - 0.13 * ${W.hard} * dot(grp.gb, L.xy), 0.55, 1.45);
    float sheen = tSheen(g.lean, V) * 1.05;
    // Shade at the soles is read where the eye sees ground behind the blade.
    vec2 op = min(tOpen(root), tOpen(cameraPosition.xy + (mid - cameraPosition.xy) * grow));
    float con = saturate(1.0 - (1.0 - op.x) * ${W.contact}) * mix(1.0, op.y * op.y, ${W.sole});
    vec3 UP = vec3(0.0, 0.0, 1.0);
    vec3 sun = tLight(alb, UP, V, 1.0, 0.0, sheen, painted, vec3(1.0), vec3(0.0));
    // In shade too, tips catch more sky than bases and each leaf its own share.
    float sky = mix(1.0, mix(0.6, 1.4, t), kg * mix(1.0, 0.5, 1.0 - green)) * mix(1.0, 0.65 + 0.7 * saturate(Nb.z + (r2 - 0.5) * 0.6), kk * leaf);
    vAmb = tLight(alb, UP, V, 0.0, 1.0, sheen, painted, vec3(0.0), vec3(1.0)) * con * sky * clamp(1.0 + 0.1 * grp.r, 0.6, 1.4) * 1.1;
    // Sunlit tips run warm, bases deep.
    vec3 tint = mix(vec3(0.9, 1.0, 1.05), vec3(1.08, 1.01, 0.94), t);
    vSun = sun * grad * lit * mix(vec3(1.0), tint, min(kg, 1.0) * green) * mix(1.0, con, 0.6) * mix(mix(1.12, mix(1.2, 1.16, res), lensK), 1.0, painted) * tBallSun(root);
    ${W.soft ? "" : `// A waxy glint where the leaf turns the sun toward the eye, and light
    // coming through the leaf when the sun stands behind it.
    vec3 Ng = normalize(vec3(Nb.xy * 1.3 + (vec2(r5, r1) - 0.5) * 0.8, 0.6));
    float sp = saturate(dot(Ng, normalize(V + L))); sp *= sp; sp *= sp; sp *= sp; sp *= sp;
    vSun += vec3(1.0, 1.0, 0.75) * (sp * t * t * 0.008 * res * green * clamp(1.0 + 1.5 * sheen, 0.4, 1.6));
    float thru = saturate(-dot(V.xy, L.xy)) * (1.0 - V.z);
    vSun += alb * vec3(0.09, 0.1, 0.02) * (thru * t * (0.4 + r5) * green * kk);`}
    ${W.bladeLit}
    vAt = vec4(root, 1.0 - 0.4 * (1.0 - con), 1.0);
    tJit = root + (vec2(r1, r3) - 0.5) * 0.05;
  }
  mvPosition = viewMatrix * vec4(transformed, 1.0);
  gl_Position = keep > 0.0 ? projectionMatrix * mvPosition : vec4(2.0, 2.0, 2.0, 1.0);
}`;

const body = (W) => /* glsl */ `
float bt = saturate(vEdge.z);
// Tapers to a mown tip.
float bw = vEdge.y * (1.0 - 0.4 * bt) * (1.0 - 0.6 * smoothstep(0.55, 1.0, bt));
float ba = gBand(vEdge.x, bw, 1.8) * vEdge.w * smoothstep(0.0, 0.2, bt + 0.06) * (1.0 - smoothstep(0.85, 1.05, bt));
if (ba < 0.01) discard;
diffuseColor.a = ba;
float sVis;
#ifdef T_BLADE
vec3 sL = tSun(sVis, vAt.w);
#else
vec3 sL = tSun(sVis);
#endif
vec3 sLit = max(vSun, 0.0) * sL * (sVis * tPool(vAt.xy)) + max(vAmb, 0.0) * tIrr(viewMatrix[2].xyz);
${W.floods ? "sLit += max(vSun, 0.0) * tFloods(vAt.xy, vec3(0.0, 0.0, 1.0)) * (3.1416 / max(uSunW.z, 0.2));" : ""}
// The scrimmage overlay is a picture laid over grass, so it stays crisp.
if (uLines.z > 0.5 && min(abs(vAt.y - uLines.x), abs(vAt.y - uLines.y)) < 1.5) {
  vec2 back = cameraPosition.xy + (vGxW.xy - cameraPosition.xy) * (cameraPosition.z / max(cameraPosition.z - vGxW.z, 0.05));
  sLit = tOverlay(sLit, mix(vGxW.xy, back, 0.85), vec2(0.01), (0.7 + 0.5 * sVis) * vAt.z);
}
reflectedLight.directDiffuse = sLit;
`;

// make(params, o) builds a material on the turf's own light path.
export function createSward(make, uniforms, W) {
  const share = uniforms.uSward, lod = (uniforms.uLod = { value: new THREE.Vector3(3, 1, 1) }).value, calm = uniforms.uSwardCalm.value;
  const batch = bladeBatch();
  const FPARS = (W.floods ? W.glsl : "") + overlayOnly(W) + VARS + W.floodPars + (W.floods ? "uniform vec3 uSunW;\n" : "");
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", batch.position);
  g.setAttribute("normal", batch.normal);
  g.setIndex(batch.index);
  // Kept in a texture, which three uploads as the blades are drawn. Vertex
  // buffers go up before the ground's onBeforeRender has chosen the cells.
  const cells = new Float32Array(MOST * 4);
  const list = new THREE.DataTexture(cells, 256, MOST / 256, THREE.RGBAFormat, THREE.FloatType);
  list.needsUpdate = true;
  uniforms.tCells = { value: list };
  g.instanceCount = 0;
  const mat = make({ side: THREE.DoubleSide, transparent: true, depthWrite: false, forceSinglePass: true }, {
    tag: "sward", uniforms, vPars: vpars(W), vMain: vmain(W), atVertex: "if (transformed.z > -0.5) { vAt.w = tShadeAt(transformed); tLiveAt(vec3(tJit, transformed.z)); }", fPars: FPARS, body: body(W),
    normal: "normal = normalize((viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz); nonPerturbedNormal = normal;",
  });
  const m = new THREE.Mesh(g, mat);
  m.name = "sward";
  // Before other blended things.
  m.frustumCulled = false; m.receiveShadow = true; m.renderOrder = -5;

  const ray = new THREE.Vector3(), eye = new THREE.Vector3(), vp = new THREE.Matrix4(), view = new THREE.Frustum();
  const { smoothstep } = THREE.MathUtils;
  let density = 1, span = REACH;
  // Yards along the ground to where this point of the screen meets it.
  const hit = (cam, x, y) => {
    ray.set(x, y, 0.5).unproject(cam).sub(eye).normalize();
    return ray.z > -0.004 ? 1e4 : (Math.hypot(ray.x, ray.y) * eye.z) / -ray.z;
  };
  // Cells found this frame: corner, width, code, instances, distance.
  const pool = [], found = [];
  let count = 0;
  const put = (x, y, S, code) => { const o = count++ * 4; cells[o] = x; cells[o + 1] = y; cells[o + 2] = S; cells[o + 3] = code; };

  // Whether any of a cell lies in view, with a little room for blades.
  function seen(x, y, S) {
    const P = view.planes;
    for (let i = 0; i < 6; i++) {
      const n = P[i].normal;
      const px = n.x > 0 ? x + S : x, py = n.y > 0 ? y + S : y, pz = n.z > 0 ? 0.08 : 0;
      if (n.x * px + n.y * py + n.z * pz + P[i].constant < -0.08) return false;
    }
    return true;
  }

  function fill(cam, k, lim, dmax, tall) {
    // Distance at which a cell one yard wide is full.
    // Narrow lenses see more ground for each frame height, and right at
    // the grass each blade covers many pixels.
    const per = DENSE * density * (1 - 0.68 * (1 - smoothstep(k, 0.38, 0.95))) * (0.8 + 0.2 * smoothstep(eye.z, 0.8, 1.8));
    const q = Math.sqrt(per / FULL) / k, h = Math.max(eye.z, 0.2);
    const near = Math.max(NEAREST / k, q * C0);
    lod.set(q, near, h);
    view.setFromProjectionMatrix(vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    // The box around the ground in view.
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) {
      if (i > 0 && i < 8 && j > 0 && j < 8 && (i & 1 || j & 1)) continue;
      const d = Math.min(hit(cam, i / 4 - 1, j / 4 - 1), dmax), l = Math.hypot(ray.x, ray.y) || 1;
      const x = eye.x + (ray.x / l) * d, y = eye.y + (ray.y / l) * d;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const pad = dmax * 0.02 + 0.05;
    x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
    const z2 = eye.z * eye.z, far = lim / k;
    const first = Math.max(0, Math.floor(Math.log2(Math.max(near, eye.z) / (q * C0))));
    const last = Math.min(LEVELS - 1, Math.ceil(Math.log2(farOf(far, h) / (q * C0))));
    found.length = 0;
    for (let i = first; i <= last; i++) {
      const S = C0 * 2 ** i, r = S * q;
      const outer = Math.min(far, nearOf(2 * r, h));
      if (outer <= eye.z) continue;
      const R = Math.sqrt(outer * outer - z2);
      const a0 = Math.floor(Math.max(x0, eye.x - R) / S), a1 = Math.floor(Math.min(x1, eye.x + R) / S);
      const b0 = Math.floor(Math.max(y0, eye.y - R) / S), b1 = Math.floor(Math.min(y1, eye.y + R) / S);
      const inner = nearOf(r / 2, h), hole = inner > eye.z && r / 2 > near ? (inner * inner - z2) : 0;
      for (let b = b0; b <= b1; b++) {
        const cy = b * S, ny = Math.max(cy - eye.y, 0, eye.y - cy - S);
        if (ny >= R) continue;
        const span_ = Math.sqrt(R * R - ny * ny), fy = Math.max(Math.abs(cy - eye.y), Math.abs(cy + S - eye.y));
        const c0 = Math.max(a0, Math.floor((eye.x - span_) / S)), c1 = Math.min(a1, Math.floor((eye.x + span_) / S));
        for (let a = c0; a <= c1; a++) {
          const cx = a * S;
          const fx = Math.max(Math.abs(cx - eye.x), Math.abs(cx + S - eye.x));
          if (fx * fx + fy * fy <= hole) continue;
          if (!seen(cx, cy, S)) continue;
          const nx = Math.max(cx - eye.x, 0, eye.x - cx - S);
          const lo = Math.sqrt(nx * nx + ny * ny + z2), hi = Math.sqrt(fx * fx + fy * fy + z2);
          if (lo >= outer) continue;
          // The share peaks at x = 1.
          const most = shareAt(Math.max(near, Math.min(Math.max(r, farOf(lo, h)), farOf(hi, h))) / r) * (1 - smoothstep(lo * k, lim * 0.6, lim)) * tall;
          if (most <= 0) continue;
          const c = pool[found.length] || (pool[found.length] = {});
          c.cx = cx; c.cy = cy; c.S = S; c.code = i * 16; c.d = lo;
          c.n = Math.min(PARTS, Math.ceil(most * (1 + 1 / FADE) * PARTS));
          found.push(c);
        }
      }
    }
    // Farthest first.
    found.sort(farthest);
    let total = 0;
    for (const c of found) total += c.n;
    const cut = total > MOST ? MOST / total : 1;
    for (const c of found) {
      const n = cut < 1 ? Math.floor(c.n * cut) : c.n;
      for (let p = 0; p < n; p++) put(c.cx, c.cy, c.S, c.code + p);
    }
    list.needsUpdate = true;
  }

  return {
    meshes: [m], cells, dispose: () => list.dispose(),
    get blades() { return count * BATCH; },
    set(d, r = 1) { density = d; span = REACH * r; m.visible = d > 0; if (d <= 0) { share.value.z = 0; count = g.instanceCount = 0; } },
    // Raising the camera fades the blades, so a descent never pops.
    place(cam, fx, fy, on) {
      eye.setFromMatrixPosition(cam.matrixWorld);
      const k = 2 / cam.projectionMatrix.elements[5];
      const tele = 1 - smoothstep(k, 0.35, 0.8);
      const lim = span * (1 - 0.25 * tele);
      const dmax = Math.sqrt(Math.max(0, (lim / k) ** 2 - eye.z ** 2));
      const low = on && density > 0 && eye.z > 0 ? 1 - smoothstep(eye.z, 4.6, 5.8) : 0;
      calm.set(low, low * 0.3 * (1 - smoothstep(k, 0.35, 0.7)));
      const d0 = low > 0 ? Math.min(hit(cam, 0, -1), hit(cam, -1, -1), hit(cam, 1, -1)) : 1e4;
      const tall = low * (1 - smoothstep(d0 / Math.max(dmax, 1e-3), 0.7, 0.95));
      count = 0;
      if (tall > 0) fill(cam, k, lim, dmax, tall);
      g.instanceCount = count;
      share.value.set(k, lim, tall, Math.max(density, 0.01));
    },
  };
}
