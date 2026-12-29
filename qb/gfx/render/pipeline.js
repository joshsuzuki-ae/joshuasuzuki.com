// The frame: the scene in HDR with MSAA, ambient occlusion from depth,
// bloom, then exposure, local contrast, tone curve, a color-grading LUT,
// vignette and sharpening onto the canvas.
import { THREE } from "./shared.js";
import { VERT, AO, BLUR, DOWN, UP, FINAL } from "./pipeline-passes.js";
import { makeLut } from "./pipeline-grade.js";

export { makeLut };

// Four bytes a texel hold the scene's light where the GPU can render to
// that format with four samples. Nothing reads the alpha it leaves out.
function lightFormat(renderer) {
  const gl = renderer.getContext();
  if (renderer.extensions.has("EXT_color_buffer_float") && (gl.getInternalformatParameter(gl.RENDERBUFFER, gl.R11F_G11F_B10F, gl.SAMPLES) || [])[0] >= 4) return { format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type };
  return { format: THREE.RGBAFormat, type: THREE.HalfFloatType };
}

export function createPipeline(renderer, opts = {}) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const tri = new THREE.Mesh(geo);
  tri.frustumCulled = false;
  const quadScene = new THREE.Scene();
  quadScene.add(tri);
  const qc = new THREE.Camera();
  const pass = (frag, uniforms, extra = {}) => {
    const u = {};
    for (const [k, v] of Object.entries(uniforms)) u[k] = { value: v };
    return new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms: u, depthTest: false, depthWrite: false, ...extra });
  };
  const V2 = () => new THREE.Vector2();
  const aoP = pass(AO, { tDepth: null, uProj: new THREE.Vector4(), uTexel: V2(), uUp: new THREE.Vector4() });
  const blurP = pass(BLUR, { tSrc: null, uStep: [1, 0] });
  const downP = pass(DOWN, { tSrc: null, uTexel: V2(), uFirst: 0 });
  const upP = pass(UP, { tSrc: null, uTexel: V2(), uGain: 1 }, { blending: THREE.AdditiveBlending, transparent: true });
  const copyP = pass(UP, { tSrc: null, uTexel: V2(), uGain: 1 });
  const BASE = { exposure: 0.62, bloom: 0.08, ao: 1, sharp: 0.5, vignette: 0.3, grade: 1, clarity: 0.35 };
  const settings = { ...BASE, ...opts };
  const finP = pass(FINAL, { tColor: null, tAo: null, tBloom: null, tLocal: null, tDepth: null, tLut: makeLut(), uProj: aoP.uniforms.uProj.value, uClarity: 0, uTexel: V2(), uExposure: 1, uBloom: 0, uAo: 0, uSharp: 0, uVignette: 0, uGrade: 1 });

  const light = lightFormat(renderer);
  const rt = (w, h, o = {}) => new THREE.WebGLRenderTarget(w, h, { ...light, depthBuffer: false, ...o });
  const two = { format: THREE.RGFormat, type: THREE.HalfFloatType };
  let started = false, W = 0, H = 0, samples = 4, useAo = true, useBloom = true;
  let hdr = null, aoA = null, aoB = null, local = null, mips = [];
  const free = () => [hdr, aoA, aoB, local, ...mips].forEach((t) => t && (t.depthTexture && t.depthTexture.dispose(), t.dispose()));
  function build(w, h) {
    free();
    W = w; H = h;
    hdr = rt(w, h, { depthBuffer: true, samples, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType), storeMultisampledColorBuffer: false, storeMultisampledDepthBuffer: false });
    const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1);
    // (Exactly half, so each occlusion texel sits on one depth texel.)
    aoA = rt(hw, hh, two);
    aoB = rt(hw, hh, two);
    mips = [];
    for (let i = 0, mw = hw, mh = hh; i < 6 && mw > 4 && mh > 4; i++, mw >>= 1, mh >>= 1) mips.push(rt(mw, mh));
    const m = mips[Math.min(3, mips.length - 1)];
    local = m && rt(m.width, m.height);
  }
  const draw = (m, to) => {
    tri.material = m;
    renderer.setRenderTarget(to);
    renderer.render(quadScene, qc);
  };

  return {
    settings,
    get target() { return hdr; },
    // Starts compiling, all at once, what a frame of these `meshes` of
    // `scene` needs, with the passes over it the first time. Resolves
    // when they are ready.
    compile(meshes, camera, scene) {
      if (!renderer.extensions.has("KHR_parallel_shader_compile")) return null;
      const was = renderer.getRenderTarget(), jobs = [];
      const start = (what, eye, to, within) => { renderer.setRenderTarget(to); jobs.push(renderer.compileAsync(what, eye, within)); };
      const some = new THREE.Object3D();
      some.traverse = (fn) => meshes.forEach(fn);
      start(some, camera, hdr, scene);
      if (!started) {
        started = true;
        for (const m of [...(useAo ? [aoP, blurP] : []), ...(useBloom && mips.length ? [downP, upP, copyP] : [])]) { tri.material = m; start(quadScene, qc, hdr); }
        tri.material = finP; start(quadScene, qc, null);
      }
      renderer.setRenderTarget(was);
      return Promise.all(jobs);
    },
    resize(w, h, q = {}) {
      const s = q.samples ?? samples;
      useAo = q.ao ?? useAo;
      useBloom = q.bloom ?? useBloom;
      if (w === W && h === H && s === samples && hdr) return;
      samples = s;
      build(w, h);
    },
    // Another look's settings and grade.
    restyle(more = {}, grade = undefined) {
      Object.assign(settings, BASE, more);
      finP.uniforms.tLut.value.dispose();
      finP.uniforms.tLut.value = makeLut(32, grade);
    },
    // `over(renderer, camera, { depth, width, height })` draws onto the
    // graded picture, with nothing cleared.
    render(scene, camera, over = null) {
      renderer.autoClear = true;
      renderer.setRenderTarget(hdr);
      const info = renderer.info.render;
      renderer.render(scene, camera);
      const stats = { calls: info.calls, triangles: info.triangles };
      renderer.autoClear = false;
      const e = camera.projectionMatrix.elements;
      aoP.uniforms.uProj.value.set(camera.near, camera.far, 1 / e[0], 1 / e[5]);
      if (useAo) {
        aoP.uniforms.tDepth.value = hdr.depthTexture;
        aoP.uniforms.uTexel.value.set(1 / W, 1 / H);
        const m = camera.matrixWorldInverse.elements;
        aoP.uniforms.uUp.value.set(m[8], m[9], m[10], camera.matrixWorld.elements[14]);
        draw(aoP, aoA);
        blurP.uniforms.tSrc.value = aoA.texture; blurP.uniforms.uStep.value = [1, 0]; draw(blurP, aoB);
        blurP.uniforms.tSrc.value = aoB.texture; blurP.uniforms.uStep.value = [0, 1]; draw(blurP, aoA);
      }
      const bloom = useBloom && mips.length > 0;
      if (bloom) {
        let src = hdr;
        mips.forEach((m, i) => {
          downP.uniforms.tSrc.value = src.texture; downP.uniforms.uTexel.value.set(1 / src.width, 1 / src.height); downP.uniforms.uFirst.value = i ? 0 : 1;
          draw(downP, m); src = m;
        });
        // What each pixel is measured against for local contrast.
        copyP.uniforms.tSrc.value = mips[Math.min(3, mips.length - 1)].texture; copyP.uniforms.uTexel.value.set(1 / local.width, 1 / local.height);
        draw(copyP, local);
        for (let i = mips.length - 1; i > 0; i--) {
          upP.uniforms.tSrc.value = mips[i].texture; upP.uniforms.uTexel.value.set(1 / mips[i].width, 1 / mips[i].height); upP.uniforms.uGain.value = 0.8;
          draw(upP, mips[i - 1]);
        }
      }
      const u = finP.uniforms;
      u.tColor.value = hdr.texture; u.tAo.value = aoA.texture; u.tDepth.value = hdr.depthTexture;
      u.tBloom.value = bloom ? mips[0].texture : hdr.texture; u.tLocal.value = bloom ? local.texture : hdr.texture;
      u.uTexel.value.set(1 / W, 1 / H);
      u.uExposure.value = settings.exposure * 1.6;
      u.uBloom.value = bloom ? settings.bloom * 0.4 : 0;
      u.uAo.value = useAo ? settings.ao : 0;
      u.uClarity.value = bloom ? settings.clarity : 0;
      u.uSharp.value = settings.sharp; u.uVignette.value = settings.vignette; u.uGrade.value = settings.grade;
      draw(finP, null);
      if (over) {
        renderer.info.reset();
        over(renderer, camera, { depth: hdr.depthTexture, width: W, height: H });
        stats.calls += info.calls; stats.triangles += info.triangles;
      }
      renderer.autoClear = true;
      return stats;
    },
    dispose() {
      free();
      finP.uniforms.tLut.value.dispose();
      [aoP, blurP, downP, upP, copyP, finP, geo].forEach((o) => o.dispose());
    },
  };
}
