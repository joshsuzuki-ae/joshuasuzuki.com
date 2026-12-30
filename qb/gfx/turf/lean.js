// The lighter turf First Person draws under `lean` (js/gameday/weight.js).
// attach() adds a second, cheaper body to the turf's programs before they
// compile; set() chooses between the two with a uniform, so switching
// later compiles nothing. Turf nobody attaches stays exactly as it was.
import { THREE } from "../render/shared.js";
import { letGo, warmUp } from "../render/lighting-warm.js";
import { TIERS, tramples } from "./tiers.js";
import { BOX, bakeGlsl, leanGround, leanBlades } from "./lean-glsl.js";

export const LEAN = {
  per: 6, perB: 4,          // texels a yard in the finer and the coarser map
  bakeFp: 0.025, bakeSoft: 0.8,
  scarNear: 0.04, scarFar: 0.012, scuff: true,
  can: [0.03, 0.05], canSnow: [0.03, 0.05],
  snowSide: false, micro: true,
  broad: "baked", broadGain: 1.5, broadFill: 0.3, snowBroad: 0.75, lowBroad: true,
  grain: 1, highCap: 0,
  paint: true, shadow: false, shadowMost: 1, sky: false, floods: true,
  bladeFetch: true, bladeTaps: 3, bladeSky: false, jitter: 0.05, pad: 1, tip: 0,
  // By tier: taps, share of the tier's blades and reach, and what makes
  // up for the blades left out (width, brightness, bed shade, contrast).
  tiers: {
    2: { aniso: 4, near: 1, reach: 0.7, fix: [1, 1, 1, 1] },
    1: { aniso: 4, near: 1, reach: 1, fix: [1, 1, 1, 1] },
    0: { aniso: 2, near: 1, reach: 1, fix: [1, 1, 1, 1] },
  },
};

const VERT = "varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }";

// Runs a material's edits over a blank program, to learn whether the
// lighter one can be made of it.
function trial(m, renderer) {
  const lib = THREE.ShaderLib.standard;
  const sh = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: {}, defines: {} };
  m.onBeforeCompile(sh, renderer);
  return sh;
}

// ctx: { mesh, uniforms, W, sward, ready, apply }.
export function createLean({ mesh, uniforms: u, W, sward, ready, apply }, K = LEAN) {
  const ground = mesh.material, blades = sward.meshes[0] && sward.meshes[0].material;
  const U = {
    uLean: { value: new THREE.Vector4(0, 4, 1, 0) }, uLeanB: { value: new THREE.Vector4(1, 1, 1, 1) },
    tLeanA: { value: null }, tLeanB: { value: null },
  };
  let renderer = null, kit = null, targets = null, on = false, want = false, ok = false, gone = false;
  const baked = new THREE.Vector4(-1, -1, -1, -1);
  let trodden = false, seen = -1;

  function makeKit(frag) {
    const own = { uQ: { value: new THREE.Vector4(2, 1, 0, 0) }, uLeanBake: { value: new THREE.Vector4() } };
    const mat = new THREE.ShaderMaterial({ uniforms: { ...u, ...own }, vertexShader: VERT, fragmentShader: frag, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const tri = new THREE.Mesh(geo, mat);
    tri.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(tri);
    return { mat, geo, scene, cam: new THREE.Camera(), own };
  }
  const target = (per) => new THREE.WebGLRenderTarget(Math.round(BOX.w * per), Math.round(BOX.h * per), {
    depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
  });

  function bake() {
    targets ||= [target(K.per), target(K.perB)];
    const was = renderer.getRenderTarget(), face = renderer.getActiveCubeFace ? renderer.getActiveCubeFace() : 0, mip = renderer.getActiveMipmapLevel ? renderer.getActiveMipmapLevel() : 0;
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    try {
      targets.forEach((t, i) => {
        const texel = BOX.w / t.width;
        kit.own.uLeanBake.value.set(i, texel, texel * 0.3, 0);
        kit.mat.uniformsNeedUpdate = true;
        renderer.setRenderTarget(t);
        renderer.render(kit.scene, kit.cam);
      });
    } finally {
      renderer.autoClear = auto;
      renderer.setRenderTarget(was, face, mip);
    }
    U.tLeanA.value = targets[0].texture; U.tLeanB.value = targets[1].texture;
    baked.copy(u.uLook.value);
  }

  // Whether any foot has marked the field yet.
  function look() {
    const t = u.tLive.value;
    if (trodden || t.version === seen) return;
    seen = t.version;
    const d = t.image && t.image.data;
    if (!d) { trodden = true; return; }
    const w = new Uint32Array(d.buffer, d.byteOffset, d.length >> 2);
    for (let i = 0; i < w.length; i++) if (w[i] !== 0) { trodden = true; return; }
  }

  let T = TIERS.high, still = false, low = 0;
  function grade() {
    const S = K.tiers[T.detail] || K.tiers[2];
    U.uLean.value.set(on ? 1 : 0, S.aniso, 1 / S.reach, on && trodden && tramples(T, W) ? 1 : 0);
    if (on) {
      U.uLeanB.value.fromArray(S.fix);
      if (S.low) for (let i = 0; i < 4; i++) U.uLeanB.value.setComponent(i, S.fix[i] + (S.low[i] - S.fix[i]) * low);
      if (!still) sward.set(T.near * (S.near + ((S.lowNear ?? S.near) - S.near) * low), T.reach * S.reach, S.fade);
    } else U.uLeanB.value.set(1, 1, 1, 1);
  }

  function wrap(m, edit) {
    const before = m.onBeforeCompile, key = m.customProgramCacheKey();
    m.onBeforeCompile = (sh, r) => {
      before.call(m, sh, r);
      const out = edit(sh, W, K);
      if (!out) { ok = false; on = false; grade(); return; }
      sh.vertexShader = out.vertexShader; sh.fragmentShader = out.fragmentShader;
      Object.assign(sh.uniforms, U);
    };
    m.customProgramCacheKey = () => `${key}|lean`;
    m.needsUpdate = true;
  }

  return {
    uniforms: U,
    get on() { return on; },
    // Bytes the baked maps hold on the GPU.
    get bytes() { return targets ? targets.reduce((s, t) => s + Math.round((t.width * t.height * 4 * 4) / 3), 0) : 0; },
    // Call after light.finish() and before the programs compile.
    // `now` bakes at once, while the build still has time for it.
    async attach(r, now = false) {
      if (renderer || gone) return ok;
      try { await ready; } catch { return false; }
      if (gone) return false;
      const frag = bakeGlsl(W, K);
      const g = (sh) => leanGround(sh, W, K), b = (sh) => leanBlades(sh, W, K);
      try { if (!frag || !g(trial(ground, r)) || (blades && !b(trial(blades, r)))) return false; } catch { return false; }
      renderer = r; ok = true;
      wrap(ground, leanGround);
      if (blades) wrap(blades, leanBlades);
      kit = makeKit(frag);
      // Compiled now, so that turning it on in play compiles nothing.
      if (!warmUp(r, kit.scene, kit.cam) && r.compile) {
        const was = r.getRenderTarget(), t = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
        try { r.setRenderTarget(t); r.compile(kit.scene, kit.cam); } finally { r.setRenderTarget(was); t.dispose(); }
      }
      if (now) bake();
      if (want) this.set(true);
      return true;
    },
    set(v) {
      want = !!v;
      const next = want && ok && !gone;
      if (next && !baked.equals(u.uLook.value)) bake();
      if (next === on) return;
      on = next;
      apply();
    },
    // After the turf applied a tier.
    quality(t, s) { T = t; still = s; if (ok) grade(); },
    // After the wear changed.
    wear() { if (on && !baked.equals(u.uLook.value)) bake(); },
    // Each frame, once the blades are placed.
    place(cam, fx, fy) {
      if (!on) return;
      const S = K.tiers[T.detail] || K.tiers[2];
      if (S.low || S.lowNear) {
        const z = cam.matrixWorld.elements[14], k = 2 / cam.projectionMatrix.elements[5];
        const next = 1 - THREE.MathUtils.smoothstep(z * k, 1.0, 2.1);
        if (Math.abs(next - low) > 0.02 || (next !== low && (next === 0 || next === 1))) { low = next; grade(); if (!still) sward.place(cam, fx, fy, true); }
      }
      look();
      U.uLean.value.w = trodden && tramples(T, W) ? 1 : 0;
      // Blades and bed keep the character of the tier's own density.
      if (!still) u.uSward.value.w = Math.max(T.near, 0.01);
    },
    clear() { trodden = false; seen = -1; U.uLean.value.w = 0; },
    dispose() {
      gone = true; on = false;
      if (targets) for (const t of targets) t.dispose();
      if (kit) { kit.geo.dispose(); letGo(renderer, `turf-lean${W.snow ? "-snow" : W.wet ? "-wet" : ""}`, kit.mat); }
      targets = kit = null;
    },
  };
}
