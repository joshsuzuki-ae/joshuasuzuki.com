// The shadows each floodlight bank throws. Every body's limbs are laid on
// the ground along each bank's light as soft strokes, one bank to a
// channel of a map that is fitted each frame around all the players drawn.
import { THREE } from "../render/shared.js";

const MAX = 2400, RES = 1024, LEAST = 36, MOST = 160;
export const SPAN = 40;

// banks: four { x, y, z } toward each bank. weight: strength of each, 0 skips it.
// `L` is the look, when there is one.
export function createCrossShadows(renderer, banks, weight, L = {}) {
  const target = new THREE.WebGLRenderTarget(RES, RES, { format: THREE.RGBAFormat, depthBuffer: false, generateMipmaps: false });
  const A = new Float32Array(MAX * 4), B = new Float32Array(MAX * 4), C = new Float32Array(MAX * 4);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const attr = (a) => new THREE.InstancedBufferAttribute(a, 4).setUsage(THREE.DynamicDrawUsage);
  const aA = attr(A), aB = attr(B), aC = attr(C);
  g.setAttribute("aA", aA); g.setAttribute("aB", aB); g.setAttribute("aC", aC);
  const box = new THREE.Vector4(0, 0, 1 / LEAST, 1 / LEAST);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uBox: { value: box } },
    side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true,
    blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendEquationAlpha: THREE.MaxEquation, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
    // aA: both ends. aB: radius at each end, strength at each end. aC: the bank's channel.
    vertexShader: `attribute vec4 aA, aB, aC; uniform vec4 uBox; varying vec3 vP; varying vec4 vR; varying vec4 vC;
      void main(){
        vec2 d = aA.zw - aA.xy; float l = length(d); vec2 u = l > 1e-4 ? d / l : vec2(1.0, 0.0);
        float R = max(aB.x, aB.y), x = mix(-R, l + R, position.x), y = position.y * R;
        vec2 p = aA.xy + u * x + vec2(-u.y, u.x) * y;
        vP = vec3(x, y, l); vR = aB; vC = aC;
        gl_Position = vec4((p - uBox.xy) * uBox.zw * 2.0 - 1.0, 0.0, 1.0);
      }`,
    fragmentShader: `varying vec3 vP; varying vec4 vR; varying vec4 vC;
      void main(){
        float t = clamp(vP.x / max(vP.z, 1e-4), 0.0, 1.0);
        float r = mix(vR.x, vR.y, t), q = length(vec2(vP.x - t * vP.z, vP.y)) / r;
        float a = (1.0 - smoothstep(0.5, 1.0, q)) * mix(vR.z, vR.w, t);
        gl_FragColor = vC * a;
      }`,
  });
  const mesh = new THREE.Mesh(g, mat), scene = new THREE.Scene(), cam = new THREE.Camera();
  mesh.frustumCulled = false;
  scene.add(mesh);

  const list = banks.map((d, i) => ({ x: -d.x / d.z, y: -d.y / d.z, w: weight[i] || 0, c: [0, 1, 2, 3].map((j) => (j === i ? 1 : 0)) })).filter((L) => L.w > 0);
  // How far shadows reach past a body on each side.
  const reach = [0, 0, 0, 0];
  for (const L of list) {
    reach[0] = Math.max(reach[0], -L.x * 2.4); reach[1] = Math.max(reach[1], -L.y * 2.4);
    reach[2] = Math.max(reach[2], L.x * 2.4); reach[3] = Math.max(reach[3], L.y * 2.4);
  }
  let n = 0;
  const clear = new THREE.Color();
  function stroke(L, a, b, ra, rb, k) {
    if (n >= MAX) return;
    const za = Math.max(a[2], 0), zb = Math.max(b[2], 0), o = n++ * 4;
    A[o] = a[0] + L.x * za; A[o + 1] = a[1] + L.y * za; A[o + 2] = b[0] + L.x * zb; A[o + 3] = b[1] + L.y * zb;
    // A bank is several yards across, so shadows soften and thin with height.
    B[o] = (ra * 1.35 + 0.1 * za) * k + 0.03; B[o + 1] = (rb * 1.35 + 0.1 * zb) * k + 0.03;
    B[o + 2] = L.w / (1 + 0.1 * za); B[o + 3] = L.w / (1 + 0.1 * zb);
    C.set(L.c, o);
  }
  const top = [0, 0, 0], foot = [0, 0, 0];
  // Whole steps of size and whole texels, so edges hold still.
  const fit = (lo, hi) => {
    const want = Math.min(MOST, Math.max(LEAST, (hi - lo) * 1.08 + 2));
    const size = LEAST * Math.pow(1.25, Math.ceil(Math.log(want / LEAST) / Math.log(1.25) - 1e-6));
    const texel = (size / RES) * 8;
    return [Math.round(((lo + hi) / 2 - size / 2) / texel) * texel, 1 / size];
  };
  const api = {
    texture: target.texture,
    box,
    // Draws once and clears, so the program is ready before play starts.
    warm() { api.draw([{ x: 0, y: 0 }]); api.draw([]); },
    // items: the players drawn. The map is fitted around all of them.
    draw(items) {
      n = 0;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const it of items || []) {
        if (!it || it.hideBody) continue;
        const J = it.J, cx = J ? J.pelvis[0] : it.x, cy = J ? J.pelvis[1] : it.y;
        if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
        x0 = Math.min(x0, cx); x1 = Math.max(x1, cx); y0 = Math.min(y0, cy); y1 = Math.max(y1, cy);
        if (!J) {
          foot[0] = top[0] = cx; foot[1] = top[1] = cy; top[2] = 1.8;
          for (const L of list) stroke(L, foot, top, 0.16, 0.2, 1);
          continue;
        }
        const k = J.k || 1;
        for (const L of list) {
          stroke(L, J.pelvis, J.chest, 0.2, 0.26, k);
          stroke(L, J.neck, J.head, 0.13, 0.16, k);
          stroke(L, J.arms[0].sh, J.arms[1].sh, 0.15, 0.15, k);
          for (const l of J.legs) { stroke(L, l.hip, l.knee, 0.11, 0.08, k); stroke(L, l.knee, l.ankle, 0.08, 0.06, k); }
          for (const a of J.arms) {
            if (a.elbow) { stroke(L, a.sh, a.elbow, 0.075, 0.06, k); stroke(L, a.elbow, a.hand, 0.06, 0.05, k); }
            else stroke(L, a.sh, a.hand, 0.07, 0.05, k);
          }
        }
      }
      if (n) {
        const [bx, sx] = fit(x0 - reach[0], x1 + reach[2]), [by, sy] = fit(y0 - reach[1], y1 + reach[3]);
        box.set(bx, by, sx, sy);
      }
      g.instanceCount = n;
      for (const a of [aA, aB, aC]) { a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(4, n * 4)); a.needsUpdate = true; }
      const was = renderer.getRenderTarget(), auto = renderer.autoClear, alpha = renderer.getClearAlpha();
      renderer.getClearColor(clear);
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, false, false);
      if (n) { renderer.autoClear = false; renderer.render(scene, cam); }
      renderer.setClearColor(clear, alpha);
      renderer.autoClear = auto;
      renderer.setRenderTarget(was);
    },
    dispose() { target.dispose(); g.dispose(); mat.dispose(); },
  };
  return api;
}

// How strongly each bank's shadow is drawn in look L.
export const weightsFor = (L, banks) => banks.map((b) => Math.min(1, (b.key ? L.shadow : L.bankShadow)));

// Something more to draw under the players, or null (effects.js).
export const effect = (ctx) => null;
