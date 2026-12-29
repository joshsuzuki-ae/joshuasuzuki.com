// The frame on WebGPURenderer. With the default `fx` it repeats
// qb/gfx/render/pipeline.js step for step. `fx` switches in three.js's node
// effects: TRAA, GTAO or SSGI, motion blur, another tone curve and grade.
import * as THREE from "./gpu.js";
import {
  Fn, If, Loop, vec2, vec3, vec4, float, int, uniform, texture, texture3D, uv, mix, max, min, abs, pow, dot, length, clamp,
  smoothstep, step, floor, cos, sin, cross, normalize, inversesqrt, sqrt, screenCoordinate, interleavedGradientNoise,
  acesFilmicToneMapping, agxToneMapping, neutralToneMapping, perspectiveDepthToViewZ, pass, mrt, output, velocity,
  diffuseColor, convertToTexture, packNormalToRGB, unpackRGBToNormal, normalView, sample,
} from "./tsl.js";
import { traa } from "./vendor/addons/tsl/display/TRAANode.js";
import { ao as gtao } from "./vendor/addons/tsl/display/GTAONode.js";
import { ssgi } from "./vendor/addons/tsl/display/SSGINode.js";
import { temporalDenoise } from "./vendor/addons/tsl/display/DenoiseNode.js";
import { lutFor } from "./grade.js";
import { tunedTAA } from "./taa.js";

const quad = new THREE.QuadMesh();
const lvl = (node, at) => node.sample(at).level(0);

function fullscreen(name, body, extra = {}) {
  const m = new THREE.NodeMaterial();
  Object.assign(m, { name, depthTest: false, depthWrite: false }, extra);
  m.fragmentNode = Fn(body)();
  return m;
}

// Per-object motion blur that gathers from neighbouring pixels whose own
// motion crosses this one, weighted by depth (after McGuire 2012).
function motionBlur(color, velNode, depthAt, size, shutter, noise) {
  return Fn(() => {
    const p = uv();
    const toUv = (v) => v.xy.mul(vec2(0.5, -0.5)).mul(shutter);
    const cap = (v) => { const px = length(v.mul(size)); return v.mul(min(1, float(24).div(max(px, 1e-3)))); };
    const v0 = cap(toUv(velNode.sample(p))).toVar();
    // Take the strongest velocity around, so edges smear outward.
    const vm = vec2(v0).toVar(), lm = length(v0.mul(size)).toVar();
    for (const [x, y] of [[6, 2], [-6, -2], [-2, 6], [2, -6], [10, -8], [-10, 8]]) {
      const v = cap(toUv(velNode.sample(p.add(vec2(x, y).div(size))))).toVar();
      const l = length(v.mul(size)).toVar();
      If(l.greaterThan(lm), () => { vm.assign(v); lm.assign(l); });
    }
    const c0 = color.sample(p).rgb.toVar();
    const out = vec3(c0).toVar();
    If(lm.greaterThan(0.75), () => {
      const z0 = depthAt(p).toVar();
      const l0 = length(v0.mul(size)).toVar();
      const acc = vec3(c0).toVar(), wsum = float(1).toVar();
      const j = interleavedGradientNoise(floor(screenCoordinate.xy).add(noise.mul(5.588))).sub(0.5).toVar();
      const N = 10;
      Loop({ start: int(0), end: int(N), type: "int", condition: "<" }, ({ i }) => {
        const t = float(i).add(0.5).add(j).div(N).sub(0.5).toVar();
        const q = p.add(vm.mul(t)).toVar();
        const z1 = depthAt(q).toVar();
        const l1 = length(cap(toUv(velNode.sample(q))).mul(size)).toVar();
        const d = abs(t).mul(lm);
        const soft = z0.mul(0.03).add(0.05);
        const front = clamp(float(1).sub(z1.sub(z0).div(soft)), 0, 1);
        const behind = clamp(float(1).sub(z0.sub(z1).div(soft)), 0, 1);
        const cone = (r) => clamp(float(1).sub(d.div(max(r.mul(0.5), 0.5))), 0, 1);
        const w = front.mul(cone(l1)).add(behind.mul(cone(l0))).toVar();
        acc.addAssign(lvl(color, q).rgb.mul(w));
        wsum.addAssign(w);
      });
      out.assign(acc.div(wsum));
    });
    return vec4(out, 1);
  })();
}

export function createPipeline(renderer, opts = {}, fx = {}) {
  const settings = { exposure: 0.62, bloom: 0.12, ao: 0.85, sharp: 0.6, vignette: 0.22, grade: 1, ...opts, ...(fx.settings || {}) };
  const u = (v) => uniform(v);
  const proj = u(new THREE.Vector4()), texel = u(new THREE.Vector2()), noise = u(0);
  const k = { exposure: u(1), bloom: u(0), ao: u(0), sharp: u(0), vignette: u(0), grade: u(1) };
  const size = u(new THREE.Vector2()), aspect = u(1);
  let W = 0, H = 0, targets = [], chain = null, inner = null, tail = null;

  const rt = (w, h, o = {}) => { const t = new THREE.RenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, ...o }); targets.push(t); return t; };
  const draw = (m, to) => { quad.material = m; quad.name = m.name; renderer.setRenderTarget(to); quad.render(renderer); };
  const free = () => { targets.forEach((t) => t.dispose()); targets = []; if (inner) inner.dispose(); inner = null; chain = null; };

  const linZ = (raw) => perspectiveDepthToViewZ(raw, proj.x, proj.y).negate();

  function build(scene, camera) {
    const hw = Math.max(1, W >> 1), hh = Math.max(1, H >> 1);
    let src, ownAo = null;

    const horizon = (dep, nrm) => {
      const g = gtao(dep, nrm, camera);
      g.radius.value = fx.aoRadius ?? 1.0; g.thickness.value = fx.aoThick ?? 1.0; g.scale.value = fx.aoScale ?? 1.2; g.samples.value = fx.aoSamples ?? 12;
      g.resolutionScale = fx.aoRes ?? (fx.taa ? 1 : 0.5);
      g.useTemporalFiltering = !!fx.taa;
      targets.push(g);
      return g;
    };

    if (!fx.taa && (!fx.ao || fx.ao === "stock" || fx.ao === "none" || fx.ao === "gtao")) {
      const hdr = rt(W, H, { depthBuffer: true, samples: fx.samples ?? 4, depthTexture: new THREE.DepthTexture(W, H, THREE.UnsignedIntType) });
      src = hdr;
      if (fx.ao === "gtao") {
        // Kept beside multisampling: half size, then the prototype's blur.
        const k2 = fx.aoRes ?? 0.5;
        ownAo = stockAo(hdr, Math.round(W * k2), Math.round(H * k2), horizon(texture(hdr.depthTexture), null).getTextureNode());
      } else if (fx.ao !== "none") ownAo = stockAo(hdr, hw, hh);
      chain = { scene() { renderer.setRenderTarget(hdr); renderer.render(scene, camera); if (ownAo) ownAo.run(); } };
    } else {
      const sp = pass(scene, camera, { samples: fx.taa ? 0 : 4 });
      const gi = fx.ao === "ssgi";
      const outs = { output };
      if (fx.taa) outs.velocity = velocity;
      if (gi) outs.diffuse = vec4(diffuseColor.rgb, diffuseColor.a);
      if (fx.normals) outs.normal = packNormalToRGB(normalView);
      if (Object.keys(outs).length > 1) sp.setMRT(mrt(outs));
      if (fx.taa) sp.getTexture("velocity").format = THREE.RGFormat;
      if (gi) sp.getTexture("diffuse").type = THREE.UnsignedByteType;
      const color = sp.getTextureNode("output"), dep = sp.getTextureNode("depth");
      const vn = fx.taa ? sp.getTextureNode("velocity") : null;
      const nrm = fx.normals ? sample((q) => unpackRGBToNormal(sp.getTextureNode("normal").sample(q))) : null;
      const zAt = (q) => linZ(lvl(dep, q).r);
      let lit = color;
      const shade = (h, a) => h.mul(mix(a.mul(k.ao).add(k.ao.oneMinus()), 1, smoothstep(0.4, 1.6, h.g).mul(0.5)));
      const fade = (a) => mix(a, 1, smoothstep(90, 150, zAt(uv())));
      if (fx.ao === "gtao") {
        const g = horizon(dep, nrm);
        let an = g.getTextureNode();
        if (fx.aoClean) {
          const r = g.resolutionScale, aw = Math.floor(W * r), ah = Math.floor(H * r);
          const pack = convertToTexture(vec4(an.r, min(zAt(uv()), 1000), 0, 1), null, null, { depthBuffer: false, format: THREE.RGFormat, resolutionScale: r });
          const b1 = convertToTexture(Fn(blurBody(pack, vec2(1 / aw, 0)))(), null, null, { depthBuffer: false, format: THREE.RGFormat, resolutionScale: r });
          an = convertToTexture(Fn(blurBody(b1, vec2(0, 1 / ah)))(), null, null, { depthBuffer: false, format: THREE.RGFormat, resolutionScale: r });
        }
        lit = convertToTexture(Fn(() => vec4(fx.show === "ao" ? vec3(an.sample(uv()).r) : shade(color.sample(uv()).rgb, fade(an.sample(uv()).r)), 1))(), null, null, { depthBuffer: false });
      } else if (gi) {
        const g = ssgi(color, dep, nrm, camera);
        g.sliceCount.value = fx.giSlices ?? 2; g.stepCount.value = fx.giSteps ?? 8;
        g.radius.value = fx.giRadius ?? 6; g.thickness.value = 0.8; g.giIntensity.value = fx.giGain ?? 6; g.aoIntensity.value = fx.giAo ?? 1.2;
        g.resolutionScale = fx.aoRes ?? 1;
        const pack = vec4(g.getGINode().rgb, g.getAONode().r);
        const d = fx.giDenoise ? temporalDenoise(pack, { depth: dep, camera, velocity: vn, alpha: true }) : convertToTexture(pack, null, null, { depthBuffer: false });
        const dif = sp.getTextureNode("diffuse");
        lit = convertToTexture(Fn(() => {
          const s = d.sample(uv()).toVar(), h = color.sample(uv()).rgb;
          const bounce = dif.sample(uv()).rgb.mul(s.rgb).mul(smoothstep(90, 150, zAt(uv())).oneMinus());
          return vec4(fx.show === "ao" ? vec3(s.a) : fx.show === "gi" ? bounce : shade(h, fade(s.a)).add(bounce), 1);
        })(), null, null, { depthBuffer: false });
      } else if (!fx.ao || fx.ao === "stock") {
        ownAo = stockAo({ depthTexture: sp.getTexture("depth") }, hw, hh);
      }
      let out = lit;
      if (fx.taa) {
        const t = fx.taa === "tuned" ? tunedTAA(lit, dep, vn, camera, fx.tune) : traa(lit, dep, vn, camera);
        if (fx.taaParams) Object.assign(t, fx.taaParams);
        out = t.getTextureNode();
        if (fx.blur) out = convertToTexture(motionBlur(out, vn, zAt, size, fx.blur, noise), null, null, { depthBuffer: false });
      }
      src = rt(W, H);
      inner = new THREE.RenderPipeline(renderer, out);
      inner.outputColorTransform = false;
      chain = { sp, scene() { renderer.setRenderTarget(src); inner.render(); if (ownAo) ownAo.run(); renderer.setRenderTarget(null); } };
    }

    // Bloom: the prototype's mip chain.
    const mips = [];
    for (let i = 0, mw = hw, mh = hh; i < 6 && mw > 4 && mh > 4; i++, mw >>= 1, mh >>= 1) mips.push(rt(mw, mh));
    const steps = [];
    let from = src;
    const threshold = fx.bloomThreshold || 0;
    mips.forEach((m, i) => {
      const t = texture(from.texture), tx = new THREE.Vector2(1 / from.width, 1 / from.height);
      steps.push([fullscreen("bloom down", () => {
        const p = uv();
        const tap = (x, y) => { const c = lvl(t, p.add(vec2(x * tx.x, -y * tx.y))).rgb; return i ? c : min(c, vec3(24)); };
        const add = (...a) => a.reduce((s, v) => s.add(v));
        let o = tap(0, 0).mul(0.125).add(add(tap(-2, 2), tap(2, 2), tap(-2, -2), tap(2, -2)).mul(0.03125)).add(add(tap(0, 2), tap(-2, 0), tap(2, 0), tap(0, -2)).mul(0.0625)).add(add(tap(-1, 1), tap(1, 1), tap(-1, -1), tap(1, -1)).mul(0.125));
        if (!i && threshold) o = o.mul(smoothstep(threshold * 0.5, threshold * 1.5, dot(o, vec3(0.2126, 0.7152, 0.0722))));
        return vec4(o, 1);
      }), m]);
      from = m;
    });
    for (let i = mips.length - 1; i > 0; i--) {
      const t = texture(mips[i].texture), x = 1 / mips[i].width, y = 1 / mips[i].height;
      steps.push([fullscreen("bloom up", () => {
        const p = uv(), tap = (a, b) => lvl(t, p.add(vec2(a * x, b * y))).rgb;
        const o = tap(0, 0).mul(4).add(tap(1, 0).add(tap(-1, 0)).add(tap(0, 1)).add(tap(0, -1)).mul(2)).add(tap(1, 1)).add(tap(-1, -1)).add(tap(1, -1)).add(tap(-1, 1));
        return vec4(o.mul(0.8 / 16), 1);
      }, { blending: THREE.AdditiveBlending, transparent: true }), mips[i - 1], true]);
    }
    tail = mips[0];
    chain.bloom = () => {
      for (const [m, to, addTo] of steps) { renderer.autoClear = !addTo; draw(m, to); }
      renderer.autoClear = true;
    };

    const tc = texture(src.texture), tb = texture(mips[0].texture), ta = ownAo && texture(ownAo.target.texture), lut = lutFor(fx.lut);
    targets.push(lut);
    // Plain AgX is flat; restore contrast and color after the curve.
    const punch = fx.punch ?? 1.25, sat = fx.sat ?? 1.45, L3 = vec3(0.2126, 0.7152, 0.0722);
    const agx = (c) => { const o = pow(agxToneMapping(c, k.exposure), vec3(punch)).toVar(), l = dot(o, L3); return clamp(mix(vec3(l), o, sat), 0, 1); };
    const tone = fx.tone === "agx" ? agx : fx.tone === "neutral" ? (c) => neutralToneMapping(c, k.exposure) : (c) => acesFilmicToneMapping(c, k.exposure.mul(0.6));
    chain.final = fullscreen("final", () => {
      const p = uv();
      const a = ta ? mix(1, lvl(ta, p).r, k.ao).toVar() : null;
      if (a && fx.show === "ao") return vec4(vec3(a), 1);
      const glow = lvl(tb, p).rgb.mul(k.bloom).toVar();
      const shown = (q) => {
        let h = lvl(tc, q).rgb;
        if (a) h = h.mul(mix(a, 1, smoothstep(0.4, 1.6, h.g).mul(0.5)));
        return tone(h.mul(float(1).sub(threshold ? float(0) : k.bloom.mul(0.3))).add(glow)).toVar();
      };
      const dx = vec2(texel.x, 0), dy = vec2(0, texel.y);
      const c = shown(p), n = shown(p.sub(dy)), s = shown(p.add(dy)), e = shown(p.add(dx)), w = shown(p.sub(dx));
      const lo = min(c, min(min(n, s), min(e, w))), hi = max(c, max(max(n, s), max(e, w)));
      const amp = sqrt(clamp(min(lo, vec3(1).sub(hi)).div(max(hi, vec3(1e-3))), 0, 1)).mul(k.sharp.mul(-0.16)).toVar();
      c.assign(clamp(c.add(n.add(s).add(e).add(w).mul(amp)).div(amp.mul(4).add(1)), 0, 1));
      c.mulAssign(k.vignette.mul(smoothstep(0.25, 0.85, length(p.sub(0.5).mul(vec2(1, 0.9))))).oneMinus());
      const o = mix(c.mul(12.92), pow(c, vec3(1 / 2.4)).mul(1.055).sub(0.055), step(0.0031308, c)).toVar();
      const g = texture3D(lut, o.mul(31 / 32).add(0.5 / 32)).rgb;
      o.assign(mix(o, g, k.grade));
      return vec4(o.add(interleavedGradientNoise(floor(screenCoordinate.xy)).sub(0.5).div(255)), 1);
    });
  }

  function blurBody(t, st) {
    return () => {
      const p = uv(), c = lvl(t, p).rg.toVar(), sum = float(c.r).toVar(), ws = float(1).toVar();
      for (let i = -3; i <= 3; i++) {
        if (!i) continue;
        const s = lvl(t, p.add(st.mul(i))).rg.toVar();
        const w = max(0, float(1).sub(abs(s.g.sub(c.g)).div(c.g.mul(0.04).add(0.05)))).mul(Math.exp(-i * i * 0.18)).toVar();
        sum.addAssign(s.r.mul(w)); ws.addAssign(w);
      }
      return vec4(sum.div(ws), c.g, 0, 1);
    };
  }

  // `source`: an occlusion texture to filter in place of the prototype's own.
  function stockAo(hdr, hw, hh, source = null) {
    const A = rt(hw, hh, { format: THREE.RGFormat }), B = rt(hw, hh, { format: THREE.RGFormat });
    const dep = texture(hdr.depthTexture);
    const snap = (q) => floor(q.div(texel)).add(0.5).mul(texel);
    const zAt = (q) => linZ(lvl(dep, q).r);
    // View space, with TSL's downward v turned back up.
    const posAt = (q, d) => vec3(vec2(q.x, q.y.oneMinus()).mul(2).sub(1).mul(proj.zw).mul(d), d.negate());
    const aoM = source ? fullscreen("ao pack", () => {
      const d = min(zAt(uv()), 1000).toVar();
      return vec4(mix(source.sample(uv()).r, 1, smoothstep(80, 140, d)), d, 0, 1);
    }) : fullscreen("ao", () => {
      const p0 = snap(uv()).toVar(), d = zAt(p0).toVar(), res = vec4(1, d, 0, 1).toVar();
      If(d.lessThanEqual(140), () => {
        const p = posAt(p0, d).toVar(), ex = vec2(texel.x, 0), ey = vec2(0, texel.y.negate());
        const at = (q) => posAt(q, zAt(q));
        const l = p.sub(at(p0.sub(ex))).toVar(), r = at(p0.add(ex)).sub(p).toVar();
        const b = p.sub(at(p0.sub(ey))).toVar(), t = at(p0.add(ey)).sub(p).toVar();
        const n = normalize(cross(abs(l.z).lessThan(abs(r.z)).select(l, r), abs(b.z).lessThan(abs(t.z)).select(b, t))).toVar();
        const radius = clamp(d.mul(0.035).add(0.35), 0.45, 2.2).toVar();
        const span = min(radius.div(d).mul(0.5).div(proj.w), 0.08).toVar();
        const ang = interleavedGradientNoise(floor(screenCoordinate.xy)).mul(6.2831853).toVar();
        const occ = float(0).toVar();
        Loop({ start: int(0), end: int(12), type: "int", condition: "<" }, ({ i }) => {
          const fi = float(i), kk = fi.add(0.5).div(12), a = ang.add(fi.mul(2.39996));
          const q = snap(uv().add(vec2(cos(a).div(aspect), sin(a).negate()).mul(span).mul(kk.mul(kk).mul(0.9).add(0.1))));
          const v = at(q).sub(p).toVar(), vv = dot(v, v).toVar();
          const fall = clamp(float(1).sub(vv.div(radius.mul(radius))), 0, 1);
          occ.addAssign(max(0, dot(v, n).mul(inversesqrt(vv.add(1e-5))).sub(0.12)).mul(fall));
        });
        res.x.assign(mix(clamp(float(1).sub(occ.mul(2.6 / 12)), 0, 1), 1, smoothstep(80, 140, d)));
      });
      return res;
    });
    const blur = (from, st) => fullscreen("ao blur", blurBody(texture(from.texture), st));
    const b1 = blur(A, vec2(1 / hw, 0)), b2 = blur(B, vec2(0, 1 / hh));
    return { target: A, run() { draw(aoM, A); draw(b1, B); draw(b2, A); } };
  }

  let frameNo = 0;
  return {
    settings,
    get chain() { return chain; },
    get tail() { return tail; },
    resize(w, h) {
      if (w === W && h === H) return;
      free();
      W = w; H = h;
      texel.value.set(1 / w, 1 / h); size.value.set(w, h); aspect.value = w / h;
    },
    render(scene, camera) {
      if (!chain) build(scene, camera);
      const e = camera.projectionMatrix.elements;
      proj.value.set(camera.near, camera.far, 1 / e[0], 1 / e[5]);
      k.exposure.value = settings.exposure * 1.6;
      k.bloom.value = settings.bloom / 3.2;
      k.ao.value = settings.ao; k.sharp.value = settings.sharp; k.vignette.value = settings.vignette; k.grade.value = settings.grade;
      noise.value = frameNo++ % 64;
      renderer.autoClear = true;
      chain.scene();
      chain.bloom();
      draw(chain.final, null);
    },
    dispose: free,
  };
}
