// The prototype's post chain, pass for pass. Its own createPipeline() runs
// against a stand-in renderer, and each pass it issues is replayed on Babylon
// render targets with the same shader and the same uniforms.
import { EffectRenderer, EffectWrapper, RenderTargetTexture, ThinTexture, RawTexture3D } from "./vendor/babylon.js";
import { THREE } from "../../../render/shared.js";
import { createPipeline } from "../../../render/pipeline.js";
import { until } from "./engine.js";

const VERT = "attribute vec2 position; varying vec2 vUv; void main(void) { vUv = position * 0.5 + 0.5; gl_Position = vec4(position, 0.0, 1.0); }";

export function createMatchPipeline(engine, scene, { exposure, drawScene }) {
  const fx = new EffectRenderer(engine), passes = new Map(), targets = new Map(), luts = new Map();
  let to = null, dry = false;

  function target(t) {
    let r = targets.get(t);
    if (!r) {
      const format = t.texture.format === THREE.RGFormat ? 7 : 5;
      r = new RenderTargetTexture("post", { width: t.width, height: t.height }, scene, { type: 2, format, generateDepthBuffer: !!t.depthTexture && t.samples > 1, samplingMode: 2 });
      r.wrapU = r.wrapV = 0;
      if (t.depthTexture) {
        // WebGPU needs the sample count up front to make a resolvable depth texture.
        r.createDepthStencilTexture(0, false, false, engine.isWebGPU ? Math.max(1, t.samples) : 1);
        if (t.samples > 1) { r.samples = t.samples; r.renderTarget.resolveMSAADepth = true; }
        targets.set(t.depthTexture, new ThinTexture(r.depthStencilTexture));
      }
      targets.set(t, r);
      targets.set(t.texture, r);
    }
    return r;
  }
  function texture(t) {
    if (!t.isData3DTexture) return targets.get(t);
    let l = luts.get(t);
    if (!l) {
      const { data, width: n } = t.image;
      l = new RawTexture3D(data, n, n, n, 5, scene, false, false, 2);
      l.wrapU = l.wrapV = l.wrapR = 0;
      luts.set(t, l);
    }
    return l;
  }
  function effect(m) {
    let w = passes.get(m);
    if (w) return w;
    const keys = Object.keys(m.uniforms), isTex = (k) => k[0] === "t";
    w = new EffectWrapper({ engine, name: `gx${passes.size}`, vertexShader: VERT, fragmentShader: m.fragmentShader.replace(/uniform (\w+) ([\w\s,]+);/g, (_, t, l) => l.split(",").map((n) => `uniform ${t} ${n.trim()};`).join(" ")), uniforms: keys.filter((k) => !isTex(k)), samplers: keys.filter(isTex), onError: (e, msg) => console.error(msg) });
    const blend = m.blending === THREE.AdditiveBlending ? 6 : 0;
    w.onApplyObservable.add(() => {
      engine.setAlphaMode(blend);
      for (const k of keys) {
        const v = m.uniforms[k].value;
        if (isTex(k)) w.effect.setTexture(k, texture(v));
        else if (typeof v === "number") w.effect.setFloat(k, v);
        else if (v.isVector2) w.effect.setFloat2(k, v.x, v.y);
        else w.effect.setFloat4(k, v.x, v.y, v.z, v.w);
      }
    });
    passes.set(m, w);
    return w;
  }
  function free() {
    for (const [k, r] of targets) if (k.isWebGLRenderTarget) r.dispose();
    targets.clear();
  }

  const main = {};
  const stand = {
    info: { render: { calls: 0, triangles: 0 } },
    setRenderTarget(t) { to = t; },
    render(s, camera) {
      const out = to && target(to);
      if (s === main) {
        if (!dry) Object.assign(stand.info.render, drawScene(out, camera));
        return;
      }
      const w = effect(s.children[0].material);
      if (dry) return;
      if (!out) engine.restoreDefaultFramebuffer();
      fx.render(w, out);
      engine.setAlphaMode(0);
    },
  };
  const pipe = createPipeline(stand, { exposure });
  return {
    settings: pipe.settings,
    get height() { return pipe.target.height; },
    resize(w, h, q) {
      const old = pipe.target;
      pipe.resize(w, h, q);
      if (pipe.target !== old) free();
    },
    async prepare(camera) {
      dry = true;
      pipe.render(main, camera);
      dry = false;
      await until(() => [...passes.values()].every((w) => w.effect.isReady()), "post shaders");
      return target(pipe.target);
    },
    render: (camera) => pipe.render(main, camera),
    dispose: free,
  };
}
