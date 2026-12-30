// Standing blades for low and replay cameras. Blades keep fixed places in
// cells of ground. Cells come in sizes that double, each holding the same
// number of blades, and each frame only the cells in view are drawn, at
// the size that keeps about as many blades on every patch of screen.
// Neighboring sizes hand over gradually, so density has no seams and
// nothing pops as the camera moves.
//
// This file places them; blades.js shapes and shades each one.
// Every blade is a quad a little wider than itself. The fragment shader
// blends in the share of each pixel the blade covers, so thin blades glide
// across pixels where opaque slivers would pop. One small batch of quads
// is drawn many times over, and each blade finds its place from its number.
import { THREE } from "../render/shared.js";
import { common, overlayOnly, hook } from "./glsl.js";
import { BATCH, bladeBatch, VARS, bladePars, bladeVertex, bladeFrag, bladeShape } from "./blades.js";
import { tierBlade, tierBladeBody } from "./tiers.js";

export { BATCH, bladeBatch };

const PARTS = 8;                   // instances that fill one cell
const FULL = BATCH * PARTS;
const C0 = 0.25, LEVELS = 9;       // cells from a quarter yard to 64 yards
const MOST = 4096;                 // instances at most
const REACH = 15;                  // how far out blades run, in frame heights
const DENSE = 54000;               // blades per square frame height of ground
const NEAREST = 3.8;               // nearer than this (frame heights) no more are added
const FADE = 6;                    // how quickly one blade fades in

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

// uSward: frame heights per yard of distance, where blades end in frame
// heights, overall strength, density share.
// uLod: x is the distance at which a cell is full per yard of its width,
// y the distance inside which density stops rising, z the eye's height.
// Distance here is stretched by how flatly the ground is seen, since one
// pixel then covers more of it.
// tCells, one texel per instance: corner, width, and size number * 16 + part.
const vpars = (W) => "uniform vec4 uSward;\nuniform vec3 uLod;\nuniform float uPxK;\nuniform highp sampler2D tCells;\n" + common(W) + VARS + bladePars(W) + /* glsl */ `
vec2 tJit = vec2(0.0); // where the blade reads the live shadow map
uint tMix(uint x){ x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
float tU(uint x){ return float(x >> 8) * (1.0 / 16777216.0); }
float tFar(float d){ return max(d * sqrt(sqrt(max(d / uLod.z, 1.0))), uLod.y); }
float tShare(float x){
  if (x < 1.0) return smoothstep(1.0, 2.0, 2.0 * x);
  return max(0.0, 1.0 / (x * x) - 0.25 * smoothstep(1.0, 2.0, x));
}
`;

const vmain = (W) => tierBlade(/* glsl */ `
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
    ${bladeVertex(W)}
  }
  mvPosition = viewMatrix * vec4(transformed, 1.0);
  gl_Position = keep > 0.0 ? projectionMatrix * mvPosition : vec4(2.0, 2.0, 2.0, 1.0);
}`, W);

const body = (W) => tierBladeBody(/* glsl */ `
${bladeShape(W)}
float sVis;
#ifdef T_BLADE
vec3 sL = tSun(sVis, vAt.w);
#else
vec3 sL = tSun(sVis);
#endif
vec3 sLit = max(vSun, 0.0) * sL * (sVis * tPool(vAt.xy)) + max(vAmb, 0.0) * tIrr(viewMatrix[2].xyz);
${W.floodBlade}
${hook(W, "bladeBody")}
// The scrimmage overlay is a picture laid over grass, so it stays crisp.
if (uLines.z > 0.5 && min(abs(vAt.y - uLines.x), abs(vAt.y - uLines.y)) < 1.5) {
  vec2 back = cameraPosition.xy + (vGxW.xy - cameraPosition.xy) * (cameraPosition.z / max(cameraPosition.z - vGxW.z, 0.05));
  sLit = tOverlay(sLit, mix(vGxW.xy, back, 0.85), vec2(0.01), (0.7 + 0.5 * sVis) * vAt.z);
}
reflectedLight.directDiffuse = sLit;
`, W);

// make(params, o) builds a material on the turf's own light path.
export function createSward(make, uniforms, W) {
  const share = uniforms.uSward, lod = (uniforms.uLod = { value: new THREE.Vector3(3, 1, 1) }).value, calm = uniforms.uSwardCalm.value;
  const batch = bladeBatch();
  const FPARS = (W.floods ? W.glsl : "") + overlayOnly(W) + VARS + W.floodPars + (W.floods ? "uniform vec3 uSunW;\n" : "") + bladeFrag(W) + hook(W, "bladeFrag");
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
  let density = 1, span = REACH, from = 0.6, trim = null;
  // Yards along the ground to where this point of the screen meets it.
  const hit = (cam, x, y) => {
    ray.set(x, y, 0.5).unproject(cam).sub(eye).normalize();
    return ray.z > -0.004 ? 1e4 : (Math.hypot(ray.x, ray.y) * eye.z) / -ray.z;
  };
  // Cells found this frame: corner, width, code, instances, distance.
  const pool = [], found = [], cutTo = { end: 0, from: 0 };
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
          const most = shareAt(Math.max(near, Math.min(Math.max(r, farOf(lo, h)), farOf(hi, h))) / r) * (1 - smoothstep(lo * k, lim * from, lim)) * tall;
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
    // `fn(lim, k, z, out)` may end the blades sooner than `lim`, given
    // frame heights a yard and the eye's height: it sets out.end and
    // out.from, where they start to fade.
    trim(fn) { trim = fn; },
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
      let end = lim, reach = dmax;
      from = 0.6;
      if (trim && tall > 0) {
        trim(lim, k, eye.z, cutTo);
        end = Math.min(lim, cutTo.end); from = cutTo.from / end;
        reach = Math.sqrt(Math.max(0, (end / k) ** 2 - eye.z ** 2));
      }
      if (tall > 0) fill(cam, k, end, reach, tall);
      g.instanceCount = count;
      share.value.set(k, end, tall, Math.max(density, 0.01));
    },
  };
}
