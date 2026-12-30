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
  scarNear: 0.04, scarFar: 0.012,
  broadGain: 1.5, broadFill: 0.3, snowBroad: 0.75,
  grain: 1.1,
  // Where blades were left out: `bed` of their shade stays, the ground's
  // fine grain runs `stand` stronger, and `hide` holds back the snow the
  // blades stood out of. `tele` holds what differs through a long lens.
  // Wet grass keeps every blade: how much sheen they hide changes too
  // much with the view to stand in for.
  dry: { bed: 0.3, stand: 3, hide: 0, tele: { bed: 0.65 } },
  night: { bed: 0.15, stand: 3, hide: 0, tele: { bed: 0.65 } },
  snow: { bed: 1, stand: 0, hide: 0.06, tele: { hide: 0.05 } },
  // By tier: taps, and how far out blades run past the nearest ground in
  // view, as a share `end` of what the tier draws. They stay at full
  // density over the share `from` of that.
  tiers: {
    2: { aniso: 8, end: 0.55, from: 0.4 },
    1: { aniso: 4, end: 1, from: 0.6 },
    0: { aniso: 2, end: 1, from: 0.6 },
  },
};

// Where the blades end and where they start to fade, in frame heights.
// `lim`: the tier's own end. `k`: frame heights a yard. `z`: eye height.
// Counted from about where the bottom of the frame meets the ground, so
// that raised cameras keep their near blades too. The guess ignores
// pitch, so looking up or down never slides the blades in and out.
export function reachOf(S, lim, k, z, out = {}) {
  const down = Math.min(1.5, Math.atan(k / 2) + 0.05 + 0.05 * Math.max(0, z - 2));
  const o = Math.min((z * k) / Math.sin(down), lim * 0.6);
  out.end = o + (lim - o) * S.end;
  out.from = Math.min(o + (out.end - o) * S.from, lim * 0.6);
  return out;
}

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
    uLean: { value: new THREE.Vector4(0, 4, 9, 0) }, uLeanB: { value: new THREE.Vector4(0, 1, 0, 0) },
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
        kit.own.uLeanBake.value.set(i, texel, 0, 0);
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

  let T = TIERS.high, S = K.tiers[2];
  const kind = W.snow ? "snow" : W.wet ? "" : W.night ? "night" : "dry";
  const trim = (lim, k, z, out) => {
    reachOf(S, lim, k, z, out);
    U.uLean.value.z = out.from;
    const C = K[kind], F = C.tele || C, t = 1 - THREE.MathUtils.smoothstep(k, 0.4, 1.1);
    const mix = (n) => C[n] + ((F[n] ?? C[n]) - C[n]) * t;
    U.uLeanB.value.set(lim, mix("bed"), mix("stand"), mix("hide"));
  };
  function grade() {
    S = K.tiers[T.detail] || K.tiers[2];
    U.uLean.value.set(on ? 1 : 0, S.aniso, U.uLean.value.z, on && trodden && tramples(T, W) ? 1 : 0);
    const C = K[kind], cut = on && S.end < 1 && !!C;
    if (cut) U.uLeanB.value.set(U.uLeanB.value.x, C.bed, C.stand, C.hide); else U.uLeanB.value.set(0, 1, 0, 0);
    sward.trim(cut ? trim : null);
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
    quality(t) { T = t; if (ok) grade(); },
    // After the wear changed.
    wear() { if (on && !baked.equals(u.uLook.value)) bake(); },
    // Each frame, once the blades are placed.
    place() {
      if (!on) return;
      look();
      U.uLean.value.w = trodden && tramples(T, W) ? 1 : 0;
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
