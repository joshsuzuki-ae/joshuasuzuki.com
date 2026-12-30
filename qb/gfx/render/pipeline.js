// The frame: the scene in HDR with MSAA, ambient occlusion from depth,
// bloom, then exposure, local tone mapping and contrast, tone curve, a
// color-grading LUT, vignette, edge smoothing and sharpening onto the
// canvas. Long-lens replays add shallow focus (pipeline-lens.js).
import { THREE } from "./shared.js";
import { VERT, AO, BLUR, DOWN, UP, METER, LENS, FINAL } from "./pipeline-passes.js";
import { makeLut } from "./pipeline-grade.js";
import { lensFor } from "./pipeline-lens.js";
import { createLeanPost } from "./pipeline-lean.js";
import { sampleCounts, sampleChooser, leanSamples } from "./lighting-memory.js";
import { kitFor, keepKit, releaseKit, warmShadows, warmOverlay, warmed } from "./lighting-warm.js";

export { makeLut };

// Four bytes a texel hold the scene's light where the GPU can render to
// that format with four samples. Nothing reads the alpha it leaves out.
function lightFormat(renderer) {
  const gl = renderer.getContext();
  if (renderer.extensions.has("EXT_color_buffer_float") && (gl.getInternalformatParameter(gl.RENDERBUFFER, gl.R11F_G11F_B10F, gl.SAMPLES) || [])[0] >= 4) return { format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type };
  return { format: THREE.RGBAFormat, type: THREE.HalfFloatType };
}

const k01 = (v) => (v > 0 ? Math.min(v, 1) : 0);

export function createPipeline(renderer, opts = {}) {
  keepKit(renderer);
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
  const meterP = pass(METER, { tSrc: null, tWas: null, uMeter: new THREE.Vector4() });
  const lensP = pass(LENS, { tColor: null, tDepth: null, uProj: aoP.uniforms.uProj.value, uTexel: V2(), uLens: new THREE.Vector4(), uMove: new THREE.Matrix4(), uShutter: 0 });
  // adapt, local, aa, grain, dof, motion: 0..1 each. `meter` is the
  // brightness in stops that auto exposure and local tone mapping hold
  // around; left null, it follows the light the scene was built with.
  const BASE = { exposure: 0.62, bloom: 0.08, ao: 1, sharp: 0.5, vignette: 0.3, grade: 1, clarity: 0.35, adapt: 0.4, meter: null, local: 0.4, aa: 0.8, grain: 0.15, dof: 1, motion: 1 };
  const settings = { ...BASE, ...opts };
  const finP = pass(FINAL, { uEdges: 0, tColor: null, tAo: null, tBloom: null, tLocal: null, tMeter: null, tLens: null, uFilm: new THREE.Vector4(), uMore: new THREE.Vector4(), tDepth: null, tLut: makeLut(), uProj: aoP.uniforms.uProj.value, uClarity: 0, uTexel: V2(), uExposure: 1, uBloom: 0, uAo: 0, uSharp: 0, uVignette: 0, uGrade: 1 });

  const light = lightFormat(renderer);
  const bytes = light.format === THREE.RGBFormat ? 4 : 8, counts = sampleCounts(renderer, bytes), choose = sampleChooser({ bytes, counts });
  let asked = 4;
  const rt = (w, h, o = {}) => new THREE.WebGLRenderTarget(w, h, { ...light, depthBuffer: false, ...o });
  const two = { format: THREE.RGFormat, type: THREE.HalfFloatType };
  let started = false, W = 0, H = 0, samples = 4, useAo = true, useBloom = true;
  let hdr = null, aoA = null, aoB = null, local = null, mips = [];
  let lensT = null, level = 0, lensWarm = false, lutKey = "", adopted = null, known = null;
  const meters = [rt(1, 1, two), rt(1, 1, two)];
  let metered = 0, settled = false, shown = false;
  const free = () => { [hdr, aoA, aoB, local, lensT, ...mips].forEach((t) => t && (t.depthTexture && t.depthTexture.dispose(), t.dispose())); lensT = null; };
  const lensTarget = () => (lensT ||= rt(Math.max(1, W >> 1), Math.max(1, H >> 1), { format: THREE.RGBAFormat, type: THREE.HalfFloatType }));
  // What frame() said about the next render.
  const shot = { dof: 0, motion: 0, focus: 20, keep: 3 };
  const F = { told: false, dt: 1 / 60, now: null, cut: true, owed: false, focus: 20, held: false };
  const vp = new THREE.Matrix4(), was = new THREE.Matrix4(), eye = new THREE.Vector3(), aim = new THREE.Vector3(), eye0 = new THREE.Vector3(), aim0 = new THREE.Vector3();
  let moved = false, tick = 0;
  let lean = null, post = null, leanWarm = null;
  function build(w, h) {
    free();
    W = w; H = h;
    hdr = rt(w, h, { depthBuffer: true, samples, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType), storeMultisampledColorBuffer: false, storeMultisampledDepthBuffer: false });
    if (post) (lean ||= createLeanPost(renderer, { draw, rt, finU: finP.uniforms, proj: aoP.uniforms.uProj.value })).build(hdr, post);
    else if (lean) lean.build(hdr, null);
    if (post) { aoA = aoB = local = null; mips = []; return; }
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
      warmShadows(renderer, scene, camera);
      if (adopted) { jobs.push(warmOverlay(renderer, adopted, camera, { depth: hdr ? hdr.depthTexture : null, width: W, height: H, color: hdr ? hdr.texture : null, exposure: settings.exposure * 1.6 })); adopted = null; }
      jobs.push(warmed(renderer));
      if (post) {
        const [into, onto] = lean.passes();
        if (leanWarm !== onto) {
          leanWarm = onto;
          for (const m of [...into, meterP]) { tri.material = m; start(quadScene, qc, hdr); }
          tri.material = onto; start(quadScene, qc, null);
        }
      } else if (!started) {
        started = true;
        for (const m of [...(useAo ? [aoP, blurP] : []), ...(useBloom ? [downP, upP, copyP, meterP] : []), lensP]) { tri.material = m; start(quadScene, qc, hdr); }
        lensWarm = true;
        tri.material = finP; start(quadScene, qc, null);
      }
      renderer.setRenderTarget(was);
      return Promise.all(jobs);
    },
    // An overlay whose programs the next compile() starts with the rest.
    // It may offer compile(renderer, camera, ctx); otherwise its draw()
    // is run once with every draw turned into a compile.
    adopt(overlay) { if (overlay && overlay !== known) known = adopted = overlay; },
    resize(w, h, q = {}) {
      const s = q.samples ?? asked;
      useAo = q.ao ?? useAo;
      useBloom = q.bloom ?? useBloom;
      level = q.level ?? (useAo ? 0 : 2);
      asked = s;
      // Fewer samples where a large picture would pass the memory budget.
      const want = q.lean || null;
      let n = choose(s, w, h, q.scale);
      if (want) n = leanSamples(n, want.samples, counts);
      const same = lean ? lean.same(want) : !want;
      post = want;
      if (w === W && h === H && n === samples && hdr && same) return;
      samples = n;
      build(w, h);
    },
    // Another look's settings and grade.
    restyle(more = {}, grade = undefined) {
      Object.assign(settings, BASE, more);
      settled = shown = false;
      const key = grade ? JSON.stringify(grade) : "";
      if (key === lutKey) return;
      lutKey = key;
      finP.uniforms.tLut.value.dispose();
      finP.uniforms.tLut.value = makeLut(32, grade);
    },
    // Tells the next render() what kind of frame it draws.
    frame(fr, camera) {
      if (!fr) return;
      if (fr.blind) { if (fr.cut) F.owed = true; return; }
      const now = typeof fr.now === "number" ? fr.now : null;
      const gap = now !== null && F.now !== null ? now - F.now : 1 / 60;
      F.now = now;
      F.cut = !!fr.cut || F.owed || gap < 0 || gap >= 0.25;
      F.owed = false;
      F.held = gap === 0 && !F.cut;
      F.dt = gap > 0 && gap < 0.25 ? gap : gap === 0 ? 0 : 1 / 60;
      F.told = true;
      lensFor(fr, camera, settings, shot);
      if (F.cut || !moved) F.focus = shot.focus;
      else F.focus += (shot.focus - F.focus) * (1 - Math.exp(-F.dt * 10));
    },
    // `over(renderer, camera, { depth, width, height, color, exposure })`
    // draws onto the graded picture, with nothing cleared. `color` is the
    // scene's light before grading and `exposure` what it was scaled by.
    render(scene, camera, over = null) {
      const kit = kitFor(renderer);
      if (kit.ahead) { const ahead = kit.ahead; kit.ahead = null; ahead(hdr); }
      renderer.autoClear = true;
      renderer.setRenderTarget(hdr);
      const info = renderer.info.render;
      renderer.render(scene, camera);
      const stats = { calls: info.calls, triangles: info.triangles };
      renderer.autoClear = false;
      const e = camera.projectionMatrix.elements;
      aoP.uniforms.uProj.value.set(camera.near, camera.far, 1 / e[0], 1 / e[5]);
      if (post) lean.ao(camera);
      else if (useAo) {
        aoP.uniforms.tDepth.value = hdr.depthTexture;
        aoP.uniforms.uTexel.value.set(1 / W, 1 / H);
        const m = camera.matrixWorldInverse.elements;
        aoP.uniforms.uUp.value.set(m[8], m[9], m[10], camera.matrixWorld.elements[14]);
        draw(aoP, aoA);
        blurP.uniforms.tSrc.value = aoA.texture; blurP.uniforms.uStep.value = [1, 0]; draw(blurP, aoB);
        blurP.uniforms.tSrc.value = aoB.texture; blurP.uniforms.uStep.value = [0, 1]; draw(blurP, aoA);
      }
      const lit = scene.userData && scene.userData.gxLight;
      const film = !(lit && lit.hand);
      const told = F.told, dt = told ? F.dt : 1 / 60;
      F.told = false;
      const expo = settings.exposure * 1.6;
      const bloom = useBloom && (post ? lean.chained : mips.length > 0);
      const adapt = film && bloom && settings.adapt > 0;
      const middle = Number.isFinite(settings.meter) ? settings.meter : lit && Number.isFinite(lit.middle) ? lit.middle + Math.log2(expo) : -2.4;
      if (bloom && post) {
        const span = adapt ? lean.due(dt, !settled || (told && (!shown || F.cut))) : -1;
        lean.bloom(span < 0 ? null : (from) => {
          const ease = !settled || (told && !shown) ? 1 : told && F.cut ? 0.8 : 1 - Math.exp(-span * 1.5);
          meterP.uniforms.tSrc.value = from; meterP.uniforms.tWas.value = meters[metered].texture;
          meterP.uniforms.uMeter.value.set(expo, middle, ease, k01(settings.adapt) * (lit && lit.given ? 0.5 : 1));
          draw(meterP, meters[1 - metered]);
          metered = 1 - metered; settled = true; shown ||= told;
        });
      } else if (bloom) {
        let src = hdr;
        mips.forEach((m, i) => {
          downP.uniforms.tSrc.value = src.texture; downP.uniforms.uTexel.value.set(1 / src.width, 1 / src.height); downP.uniforms.uFirst.value = i ? 0 : 1;
          draw(downP, m); src = m;
        });
        // What each pixel is measured against for local contrast.
        copyP.uniforms.tSrc.value = mips[Math.min(3, mips.length - 1)].texture; copyP.uniforms.uTexel.value.set(1 / local.width, 1 / local.height);
        draw(copyP, local);
        if (adapt) {
          const from = meters[metered], to = meters[1 - metered];
          meterP.uniforms.tSrc.value = mips[mips.length - 1].texture; meterP.uniforms.tWas.value = from.texture;
          // The first frame shown settles at once, whatever an unseen
          // warm-up frame metered. A cut settles most of the way at once
          // and a turn eases over.
          const ease = !settled || (told && !shown) ? 1 : told && F.cut ? 0.8 : 1 - Math.exp(-dt * 1.5);
          meterP.uniforms.uMeter.value.set(expo, middle, ease, k01(settings.adapt) * (lit && lit.given ? 0.5 : 1));
          draw(meterP, to);
          metered = 1 - metered; settled = true; shown ||= told;
        }
        for (let i = mips.length - 1; i > 0; i--) {
          upP.uniforms.tSrc.value = mips[i].texture; upP.uniforms.uTexel.value.set(1 / mips[i].width, 1 / mips[i].height); upP.uniforms.uGain.value = 0.8;
          draw(upP, mips[i - 1]);
        }
      }
      if (!adapt) settled = shown = false;
      const lensOn = film && told && (post ? !!lean.lens : level < 2) && (shot.dof > 0.01 || shot.motion > 0.01);
      let lensTex = null;
      if (lensOn) {
        const L = (post ? lean.lens : lensP).uniforms, most = H * 0.011;
        vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        eye.setFromMatrixPosition(camera.matrixWorld);
        camera.getWorldDirection(aim);
        const cut = F.cut || !moved || eye.distanceTo(eye0) > 4 || aim.dot(aim0) < 0.97;
        if (cut) L.uShutter.value = 0;
        else if (!F.held) {
          L.uMove.value.copy(vp).invert().premultiply(was);
          // A third of a 60 Hz frame, whatever the frame rate.
          L.uShutter.value = shot.motion * 0.35 * Math.min(2, 1 / 60 / Math.max(dt, 1 / 240));
        }
        if (cut) F.focus = shot.focus;
        if (!F.held || cut) { was.copy(vp); eye0.copy(eye); aim0.copy(aim); }
        moved = true;
        L.tColor.value = hdr.texture; L.tDepth.value = hdr.depthTexture; L.uTexel.value.set(1 / W, 1 / H);
        L.uLens.value.set(F.focus, most * 1.5 * shot.dof, most, shot.keep);
        if (post) lensTex = lean.lensDraw();
        else { draw(lensP, lensTarget()); lensWarm = true; }
      } else {
        moved = false;
        if (post) lean.lensRest();
        else if (!lensWarm) {
          // Make the program now, so the first replay does not wait on it.
          lensWarm = true;
          lensP.uniforms.tColor.value = hdr.texture; lensP.uniforms.tDepth.value = hdr.depthTexture;
          lensP.uniforms.uLens.value.set(20, 0, 1, 3); lensP.uniforms.uTexel.value.set(1 / W, 1 / H);
          draw(lensP, meters[1 - metered]);
        }
      }
      const u = finP.uniforms;
      if (dt > 0) tick = (tick + 1) % 64;
      u.uFilm.value.set(film ? 1 : 0, film && bloom ? k01(settings.local) * (lit && lit.floodlit ? 0.4 : 1) : 0, film ? k01(settings.aa) : 0, film && level < 2 ? k01(settings.grain) : 0);
      u.uEdges.value = samples < 4 ? 1 : 0;
      u.uMore.value.set(adapt ? 1 : 0, lensOn ? 1 : 0, tick, middle);
      u.tMeter.value = adapt ? meters[metered].texture : hdr.texture;
      u.tLens.value = lensOn ? lensTex || lensT.texture : hdr.texture;
      u.tColor.value = hdr.texture; u.tDepth.value = hdr.depthTexture;
      if (!post) {
        u.tAo.value = aoA.texture;
        u.tBloom.value = bloom ? mips[0].texture : hdr.texture; u.tLocal.value = bloom ? local.texture : hdr.texture;
      }
      u.uTexel.value.set(1 / W, 1 / H);
      u.uExposure.value = expo;
      u.uBloom.value = bloom ? settings.bloom * 0.4 : 0;
      u.uAo.value = useAo ? settings.ao * (film && lit ? 1 + 0.25 * (lit.overcast || 0) : 1) : 0;
      u.uClarity.value = bloom ? settings.clarity : 0;
      u.uSharp.value = settings.sharp; u.uVignette.value = settings.vignette; u.uGrade.value = settings.grade;
      if (post) lean.finish(u, bloom); else draw(finP, null);
      if (over) {
        renderer.info.reset();
        over(renderer, camera, { depth: hdr.depthTexture, width: W, height: H, color: hdr.texture, exposure: expo });
        stats.calls += info.calls; stats.triangles += info.triangles;
      }
      renderer.autoClear = true;
      return stats;
    },
    // Bytes the frame's targets hold.
    bytes() {
      if (!hdr) return 0;
      const n = (t, b) => (t ? t.width * t.height * b : 0);
      return W * H * (samples + 1) * (bytes + 4) + (post ? lean.bytes(bytes) : n(aoA, 4) + n(aoB, 4) + n(local, bytes) + n(lensT, 8) + mips.reduce((a, t) => a + n(t, bytes), 0));
    },
    dispose() {
      free();
      if (lean) lean.dispose();
      finP.uniforms.tLut.value.dispose();
      [aoP, blurP, downP, upP, copyP, meterP, lensP, finP, geo, ...meters].forEach((o) => o.dispose());
      releaseKit(renderer);
    },
  };
}
