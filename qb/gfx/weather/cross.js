// The softer shadows the other floodlight banks throw. Each body's limbs
// are laid on the ground along each bank's light as soft strokes, into one
// small map over the same ground as the turf's contact shade.
import { THREE } from "../render/shared.js";

const MAX = 1400, RES = 768;
export const SPAN = 40;

export function createCrossShadows(renderer, banks, weight) {
  const target = new THREE.WebGLRenderTarget(RES, RES, { format: THREE.RedFormat, depthBuffer: false, generateMipmaps: false });
  const A = new Float32Array(MAX * 4), B = new Float32Array(MAX * 4);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const aA = new THREE.InstancedBufferAttribute(A, 4).setUsage(THREE.DynamicDrawUsage), aB = new THREE.InstancedBufferAttribute(B, 4).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute("aA", aA); g.setAttribute("aB", aB);
  const origin = new THREE.Vector2();
  const mat = new THREE.ShaderMaterial({
    uniforms: { uO: { value: origin } },
    side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true,
    blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    // aA: both ends. aB: radius at each end, strength at each end.
    vertexShader: `attribute vec4 aA, aB; uniform vec2 uO; varying vec3 vP; varying vec4 vR; varying float vL;
      void main(){
        vec2 d = aA.zw - aA.xy; float l = length(d); vec2 u = l > 1e-4 ? d / l : vec2(1.0, 0.0);
        float R = max(aB.x, aB.y), x = mix(-R, l + R, position.x), y = position.y * R;
        vec2 p = aA.xy + u * x + vec2(-u.y, u.x) * y;
        vP = vec3(x, y, 0.0); vR = aB; vL = l;
        gl_Position = vec4((p - uO) / ${(SPAN / 2).toFixed(1)} - 1.0, 0.0, 1.0);
      }`,
    fragmentShader: `varying vec3 vP; varying vec4 vR; varying float vL;
      void main(){
        float t = clamp(vP.x / max(vL, 1e-4), 0.0, 1.0);
        float r = mix(vR.x, vR.y, t), q = length(vec2(vP.x - t * vL, vP.y)) / r;
        float a = (1.0 - smoothstep(0.35, 1.0, q)) * mix(vR.z, vR.w, t);
        gl_FragColor = vec4(a, a, a, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(g, mat), scene = new THREE.Scene(), cam = new THREE.Camera();
  mesh.frustumCulled = false;
  scene.add(mesh);

  const list = banks.map((d, i) => ({ x: -d.x / d.z, y: -d.y / d.z, w: weight[i] }));
  let n = 0, ox = 0, oy = 0;
  const clear = new THREE.Color();
  function stroke(L, a, b, ra, rb, k) {
    if (n >= MAX) return;
    const za = Math.max(a[2], 0), zb = Math.max(b[2], 0), o = n++ * 4;
    A[o] = a[0] + L.x * za; A[o + 1] = a[1] + L.y * za; A[o + 2] = b[0] + L.x * zb; A[o + 3] = b[1] + L.y * zb;
    B[o] = (ra * 1.25 + 0.1 * za) * k + 0.03; B[o + 1] = (rb * 1.25 + 0.1 * zb) * k + 0.03;
    B[o + 2] = L.w / (1 + 0.3 * za); B[o + 3] = L.w / (1 + 0.3 * zb);
  }
  const top = [0, 0, 0], foot = [0, 0, 0];
  return {
    texture: target.texture,
    // items: the players drawn. at: lower corner of the covered ground.
    draw(items, x0, y0) {
      ox = x0; oy = y0; n = 0;
      for (const it of items || []) {
        if (!it || it.hideBody) continue;
        const J = it.J, cx = J ? J.pelvis[0] : it.x, cy = J ? J.pelvis[1] : it.y;
        if (cx < ox - 4 || cx > ox + SPAN + 4 || cy < oy - 4 || cy > oy + SPAN + 4) continue;
        if (!J) {
          foot[0] = top[0] = cx; foot[1] = top[1] = cy; top[2] = 1.8;
          for (const L of list) stroke(L, foot, top, 0.16, 0.2, 1);
          continue;
        }
        const k = J.k || 1;
        for (const L of list) {
          stroke(L, J.pelvis, J.chest, 0.2, 0.26, k);
          stroke(L, J.neck, J.head, 0.13, 0.15, k);
          stroke(L, J.arms[0].sh, J.arms[1].sh, 0.14, 0.14, k);
          for (const l of J.legs) { stroke(L, l.hip, l.knee, 0.11, 0.08, k); stroke(L, l.knee, l.ankle, 0.08, 0.06, k); }
          for (const a of J.arms) stroke(L, a.sh, a.hand, 0.07, 0.05, k);
        }
      }
      g.instanceCount = n;
      aA.needsUpdate = aB.needsUpdate = true;
      origin.set(ox, oy);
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
}
