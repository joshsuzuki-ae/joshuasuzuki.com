import * as THREE from "./vendor/three.module.min.js";
import { forgetSkins } from "../../gfx/football/index.js";
import { createHeld, freeGeometry, dropGeometry } from "./weight-buffers.js";
import { createFieldPaint } from "./weight-field.js";
import { FEWER } from "./weight-uploads.js";

// What the standard scene (scene.js) does to weigh less when a game hands
// it a weight (weight.js). Savings nobody can see apply always: shadow maps
// without color, geometry and paintings let go once uploaded. The lighter
// rungs and the smaller field painting apply while `weight.lean` is on.

// The lighter ladder. On a dense display half of the pixels beyond one per
// CSS pixel are drawn (1.5 on a 2x screen); a 1x screen keeps them all.
// The rungs between the top and half scale keep this share of the way up.
const SHARE = [1, 0.76, 0.56];
const LEAN = { shadow: 1024, near: [4, 3, 3] };

export function leanScale(scale, i, dpr) {
  if (!(dpr > 1) || scale <= 0.5 || i >= SHARE.length) return scale;
  const top = (1 + (dpr - 1) * 0.5) / dpr;
  return Math.min(scale, 0.5 + (top - 0.5) * SHARE[i]);
}

// `r` is rung i as scene.js has it.
export function leanRung(r, i, dpr) {
  return { ...r, scale: leanScale(r.scale, i, dpr), shadow: Math.min(r.shadow, LEAN.shadow), second: false, gear: false, near: Math.min(r.near, LEAN.near[i] ?? r.near) };
}

// A shadow map of 16-bit depth and no color. Over the 250 yards of the
// light's view a step is 0.004 yards, a fortieth of the bias. three.js
// wants a color texture on every target, so its handle is left empty.
export function shadowTarget(renderer, size) {
  const depth = new THREE.DepthTexture(size, size, THREE.UnsignedShortType);
  depth.compareFunction = THREE.LessEqualCompare;
  depth.minFilter = depth.magFilter = THREE.LinearFilter;
  const t = new THREE.WebGLRenderTarget(size, size, { depthTexture: depth, generateMipmaps: false });
  renderer.initTexture(depth);
  renderer.setRenderTargetTextures(t, null, renderer.properties.get(depth).__webglTexture);
  return t;
}

// Drops a data texture's pixels once they are uploaded.
export function freeTexture(t) {
  t.onUpdate = () => {
    const { width, height } = t.image;
    t.source.dataReady = false;
    t.source.data = { width, height, depth: 1, data: null };
    t.onUpdate = null;
  };
  return t;
}

// Empties a canvas texture's canvas once uploaded, and sizes it again when
// its painter next asks for a context. For painters that ask first and
// then cover the whole canvas.
export function freeCanvas(t) {
  const c = t.image;
  const w = c.width;
  const h = c.height;
  if (!w || !h) return t;
  const get = c.getContext;
  c.getContext = function (...args) {
    if (!c.width) {
      c.width = w;
      c.height = h;
    }
    return get.apply(c, args);
  };
  t.onUpdate = () => {
    c.width = c.height = 0;
  };
  return t;
}

// The football's material, with its roughness in one channel and none of
// its pixels kept on the page.
export function ballMaterial(make) {
  return (o) => {
    forgetSkins();
    const r = o.roughnessMap;
    if (r && r.image && r.image.data) {
      const src = r.image.data;
      const one = new Uint8Array(src.length / 4);
      for (let i = 0; i < one.length; i++) one[i] = src[i * 4 + 1];
      r.image.data = one;
      r.format = THREE.RedFormat;
      r.unpackAlignment = 1;
    }
    for (const t of [o.map, o.normalMap, r]) if (t && t.isDataTexture) freeTexture(t);
    const mat = make(o);
    if (r && r.format === THREE.RedFormat) {
      const before = mat.onBeforeCompile;
      const key = mat.customProgramCacheKey();
      mat.onBeforeCompile = function (shader, renderer) {
        before.call(this, shader, renderer);
        shader.fragmentShader = shader.fragmentShader.replace("#include <roughnessmap_fragment>", THREE.ShaderChunk.roughnessmap_fragment.replace("texelRoughness.g", "texelRoughness.r"));
      };
      mat.customProgramCacheKey = () => `${key}|r8`;
    }
    return mat;
  };
}

// The stadium's paintings that change only with the teams or the light.
// (The videoboard changes with the clock and keeps its canvas.)
const PAINTINGS = ["u_wall", "u_crowd", "u_upper", "u_ribbon", "u_suite", "u_lamp", "u_tunnel", "uDigits"];

export function createSlim(weight, renderer) {
  const held = createHeld(renderer.getContext());
  const offs = [];
  let field = null;
  return {
    held,
    fewer: FEWER,
    get lean() {
      return !!weight.lean;
    },
    rung(r, i, dpr) {
      return weight.lean ? leanRung(r, Math.max(0, i), dpr) : r;
    },
    on(fn) {
      offs.push(weight.on(fn));
    },
    // After scene.js's drawShadow().
    shadow(light, size) {
      const sh = light.shadow;
      if (!size || sh.map || size > renderer.capabilities.maxTextureSize) return;
      sh.map = shadowTarget(renderer, size);
      sh.camera.updateProjectionMatrix();
    },
    field(o) {
      field = createFieldPaint(o);
      return field;
    },
    fieldTag: () => (weight.lean ? "|lean" : ""),
    paintField(canvas, opts) {
      field.paint(opts, !!weight.lean);
    },
    ball: ballMaterial,
    drop(bodies) {
      dropGeometry(bodies.group);
      return { group: bodies.group, update: () => new Map(), info: new Map() };
    },
    // Handed to createStadium().
    stadium: {
      free: freeGeometry,
      paintings(uniforms) {
        for (const k of PAINTINGS) if (uniforms[k]) freeCanvas(uniforms[k].value);
      },
    },
    stats() {
      return { lean: !!weight.lean, fieldMB: field ? +(field.bytes / 1048576).toFixed(1) : 0, heldMB: +(held.bytes / 1048576).toFixed(1) };
    },
    dispose() {
      for (const off of offs) off();
      offs.length = 0;
      held.dispose();
    },
  };
}
