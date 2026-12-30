// The contact map's blotches (blot.js) stamped on the GPU. Each blotch is
// one quad of a single draw into a small target, so the CPU only lists
// them and nothing the size of the map is uploaded.
import { THREE } from "../render/shared.js";
import { kitFor, shared, unshare } from "../render/lighting-warm.js";

const N = 512; // texels a side
const REACH = Math.sqrt(4 / 1.2); // radii out to where e reaches 4, as in blot.js
// Maps drawn in turn. The blades read the map in their vertex shader, and
// on Apple GPUs redrawing the one the last frame read holds up the next
// frame by over half a millisecond.
const TURN = 3;
const STRIDE = 8; // x, y, rx, ry, ax, ay, k (negative for g), run

const VERT = /* glsl */ `
attribute vec4 aAt, aWay;
varying vec4 vQ; varying vec2 vK;
void main(){
  float run = aWay.w, k = aWay.z;
  vec2 q = position.xy * (aAt.zw * ${REACH.toFixed(5)} + vec2(run, 0.0));
  vec2 p = aAt.xy + vec2(aWay.x * q.x - aWay.y * q.y, aWay.y * q.x + aWay.x * q.y);
  vQ = vec4(q.x, q.y / aAt.w, run, 1.0 / aAt.z);
  vK = vec2(max(k, 0.0), max(-k, 0.0));
  gl_Position = vec4(p * ${(2 / N).toFixed(8)} - 1.0, 0.0, 1.0);
}`;
const FRAG = /* glsl */ `
varying vec4 vQ; varying vec2 vK;
void main(){
  float u = max(abs(vQ.x) - vQ.z, 0.0) * vQ.w;
  float e = 1.2 * (u * u + vQ.y * vQ.y);
  // The border stays clear, so outside the map reads 0.
  vec2 edge = min(gl_FragCoord.xy, ${N}.0 - gl_FragCoord.xy);
  float s = e > 4.0 || min(edge.x, edge.y) < 1.0 ? 0.0 : exp(-e);
  gl_FragColor = vec4(vK * s, 0.0, 0.0);
}`;

function material() {
  return new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG,
    side: THREE.DoubleSide, forceSinglePass: true, depthTest: false, depthWrite: false, transparent: true,
    // Each blotch takes its share of what the others left.
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor,
    blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
}

// Blotches are given in texels of a 512 x 512 map, as to blot(). `most`
// is several times what a crowded line of scrimmage lists.
export function createStamp(renderer, most = 1024, turn = TURN) {
  const make = () => new THREE.WebGLRenderTarget(N, N, { format: THREE.RGFormat, type: THREE.UnsignedByteType, depthBuffer: false, stencilBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const targets = Array.from({ length: turn }, make);
  let target = targets[0], at = 0;
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const buf = new Float32Array(most * STRIDE), was = new Float32Array(most * STRIDE);
  const store = new THREE.InstancedInterleavedBuffer(buf, STRIDE).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute("aAt", new THREE.InterleavedBufferAttribute(store, 4, 0));
  g.setAttribute("aWay", new THREE.InterleavedBufferAttribute(store, 4, 4));
  g.instanceCount = 0;
  const mat = shared(renderer, "turf-stamp", material);
  const mesh = new THREE.Mesh(g, mat), scene = new THREE.Scene(), cam = new THREE.Camera();
  mesh.frustumCulled = false;
  scene.matrixWorldAutoUpdate = false;
  scene.add(mesh);
  const clear = new THREE.Color(), kit = kitFor(renderer);
  let count = 0, drawn = -1, owed = null, first = null, gone = false;

  function draw(then) {
    at = (at + 1) % turn; target = targets[at];
    const back = then || renderer.getRenderTarget(), auto = renderer.autoClear, alpha = renderer.getClearAlpha();
    renderer.getClearColor(clear);
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, false, false);
    g.instanceCount = count;
    if (count) {
      store.clearUpdateRanges(); store.addUpdateRange(0, count * STRIDE); store.needsUpdate = true;
      renderer.autoClear = false;
      renderer.render(scene, cam);
      renderer.autoClear = auto;
    }
    renderer.setClearColor(clear, alpha);
    renderer.setRenderTarget(back);
    for (let i = 0, m = count * STRIDE; i < m; i++) was[i] = buf[i];
    drawn = count;
  }
  const same = () => {
    if (count !== drawn) return false;
    for (let i = 0, m = count * STRIDE; i < m; i++) if (buf[i] !== was[i]) return false;
    return true;
  };
  // Runs after whatever lighting queued ahead of the scene.
  const ahead = (then) => {
    const a = first, b = owed;
    first = owed = null;
    if (a) a(then);
    if (b && !gone) b(then);
  };

  const api = {
    get texture() { return target.texture; },
    get target() { return target; },
    get bytes() { return turn * N * N * 2; },
    get count() { return count; },
    get list() { return buf.subarray(0, count * STRIDE); },
    begin() { count = 0; },
    put(x, y, rx, ry, ax, ay, k, c, run = 0) {
      if (!(k > 0.004) || !(rx > 0) || !(ry > 0)) return;
      const r = Math.max(rx, ry) * REACH + run;
      if (x + r < 0 || y + r < 0 || x - r > N || y - r > N) return;
      if (count >= most) return;
      const o = count++ * STRIDE;
      buf[o] = x; buf[o + 1] = y; buf[o + 2] = rx; buf[o + 3] = ry;
      buf[o + 4] = ax; buf[o + 5] = ay; buf[o + 6] = c ? -k : k; buf[o + 7] = run;
    },
    // Draws what was listed, unless the map holds just that already.
    end(then) { if (!same()) draw(then); },
    // Has `fn(then)` run just ahead of the scene the pipeline draws next,
    // which spares binding the canvas in between.
    ahead(fn) {
      if (!kit.kept) return void fn(null);
      if (kit.ahead !== ahead) { first = kit.ahead; kit.ahead = ahead; }
      owed = fn;
    },
    // Makes the target and its program before the first frame.
    warm() { count = 1; buf.fill(0, 0, STRIDE); buf[2] = buf[3] = buf[4] = 1; draw(null); count = 0; for (let i = 0; i < turn; i++) draw(null); },
    dispose() {
      gone = true;
      if (kit.ahead === ahead) kit.ahead = first;
      first = owed = null;
      for (const t of targets) t.dispose(); g.dispose(); unshare(renderer, "turf-stamp", mat);
    },
  };
  return api;
}
