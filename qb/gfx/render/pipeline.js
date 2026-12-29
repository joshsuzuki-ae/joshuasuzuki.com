// The frame: the scene in HDR with MSAA, ambient occlusion from depth,
// bloom, then exposure, tone curve, a color-grading LUT, vignette and
// sharpening onto the canvas.
import { THREE } from "./shared.js";

const VERT = `varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// Depth into view space; r of the result is view depth, for the blur.
const AO = /* glsl */ `
uniform sampler2D tDepth; uniform vec4 uProj; uniform vec2 uTexel; uniform float uAspect; varying vec2 vUv;
vec2 snapUv(vec2 uv){ return (floor(uv / uTexel) + 0.5) * uTexel; }
float depthAt(vec2 uv){ float z = texture2D(tDepth, uv).r * 2.0 - 1.0; return 2.0 * uProj.x * uProj.y / (uProj.y + uProj.x - z * (uProj.y - uProj.x)); }
vec3 posAt(vec2 uv, float d){ return vec3((uv * 2.0 - 1.0) * uProj.zw * d, -d); }
void main(){
  vec2 uv0 = snapUv(vUv);
  float d = depthAt(uv0);
  if (d > 140.0) { gl_FragColor = vec4(1.0, d, 0.0, 1.0); return; }
  vec3 p = posAt(uv0, d);
  vec2 ex = vec2(uTexel.x, 0.0), ey = vec2(0.0, uTexel.y);
  vec3 l = p - posAt(uv0 - ex, depthAt(uv0 - ex)), r = posAt(uv0 + ex, depthAt(uv0 + ex)) - p;
  vec3 b = p - posAt(uv0 - ey, depthAt(uv0 - ey)), t = posAt(uv0 + ey, depthAt(uv0 + ey)) - p;
  vec3 n = normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(b.z) < abs(t.z) ? b : t));
  float radius = clamp(0.35 + d * 0.035, 0.45, 2.2);
  float span = min(radius / d * 0.5 / uProj.w, 0.08);
  float ang = 6.2831853 * fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
  float occ = 0.0;
  const int N = 12;
  for (int i = 0; i < N; i++) {
    float k = (float(i) + 0.5) / float(N);
    float a = ang + float(i) * 2.39996;
    vec2 uv = snapUv(vUv + vec2(cos(a) / uAspect, sin(a)) * span * (0.1 + 0.9 * k * k));
    vec3 v = posAt(uv, depthAt(uv)) - p;
    float vv = dot(v, v);
    float fall = clamp(1.0 - vv / (radius * radius), 0.0, 1.0);
    occ += max(0.0, dot(v, n) * inversesqrt(vv + 1e-5) - 0.12) * fall;
  }
  float ao = clamp(1.0 - occ / float(N) * 2.6, 0.0, 1.0);
  gl_FragColor = vec4(mix(ao, 1.0, smoothstep(80.0, 140.0, d)), d, 0.0, 1.0);
}`;
const BLUR = /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uStep; varying vec2 vUv;
void main(){
  vec2 c = texture2D(tSrc, vUv).rg; float sum = c.r, wsum = 1.0;
  for (int i = -3; i <= 3; i++) { if (i == 0) continue;
    vec2 s = texture2D(tSrc, vUv + uStep * float(i)).rg;
    float w = exp(-float(i * i) * 0.18) * max(0.0, 1.0 - abs(s.g - c.g) / (c.g * 0.04 + 0.05));
    sum += s.r * w; wsum += w; }
  gl_FragColor = vec4(sum / wsum, c.g, 0.0, 1.0);
}`;
const DOWN = /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFirst; varying vec2 vUv;
vec3 tap(vec2 o){ vec3 c = texture2D(tSrc, vUv + o * uTexel).rgb; return uFirst > 0.5 ? min(c, vec3(24.0)) : c; }
void main(){
  vec3 a = tap(vec2(-2, 2)), b = tap(vec2(0, 2)), c = tap(vec2(2, 2));
  vec3 d = tap(vec2(-2, 0)), e = tap(vec2(0, 0)), f = tap(vec2(2, 0));
  vec3 g = tap(vec2(-2, -2)), h = tap(vec2(0, -2)), i = tap(vec2(2, -2));
  vec3 j = tap(vec2(-1, 1)), k = tap(vec2(1, 1)), l = tap(vec2(-1, -1)), m = tap(vec2(1, -1));
  vec3 o = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  gl_FragColor = vec4(o, 1.0);
}`;
const UP = /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uGain; varying vec2 vUv;
void main(){
  vec2 t = uTexel;
  vec3 o = texture2D(tSrc, vUv).rgb * 4.0;
  o += (texture2D(tSrc, vUv + vec2(t.x, 0)).rgb + texture2D(tSrc, vUv - vec2(t.x, 0)).rgb + texture2D(tSrc, vUv + vec2(0, t.y)).rgb + texture2D(tSrc, vUv - vec2(0, t.y)).rgb) * 2.0;
  o += texture2D(tSrc, vUv + t).rgb + texture2D(tSrc, vUv - t).rgb + texture2D(tSrc, vUv + vec2(t.x, -t.y)).rgb + texture2D(tSrc, vUv + vec2(-t.x, t.y)).rgb;
  gl_FragColor = vec4(o / 16.0 * uGain, 1.0);
}`;
const FINAL = /* glsl */ `
uniform sampler2D tColor, tAo, tBloom; uniform highp sampler3D tLut;
uniform vec2 uTexel; uniform float uExposure, uBloom, uAo, uSharp, uVignette, uGrade; varying vec2 vUv;
// ACES fitted (Hill), which keeps team reds from going orange.
vec3 tone(vec3 c){
  const mat3 I = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 O = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  c = I * c;
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  return clamp(O * c, 0.0, 1.0);
}
vec3 srgb(vec3 c){ return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
uniform float uClarity;
vec3 glow;
float clarity;
// Occlusion darkens the light from the sky more than sunlit highlights.
vec3 shown(vec2 uv, float k){
  vec3 h = texture2D(tColor, uv).rgb;
  h *= mix(k, 1.0, 0.5 * smoothstep(0.4, 1.6, h.g));
  return tone((h * clarity * (1.0 - uBloom * 0.3) + glow) * uExposure);
}
void main(){
  float ao = mix(1.0, texture2D(tAo, vUv).r, uAo);
  glow = uBloom > 0.0 ? texture2D(tBloom, vUv).rgb * uBloom : vec3(0.0);
  // Local contrast: push each pixel a little away from its surroundings.
  clarity = 1.0;
  if (uClarity > 0.0) {
    const vec3 Y = vec3(0.2126, 0.7152, 0.0722);
    float here = dot(texture2D(tColor, vUv).rgb, Y) + 0.02, near = dot(glow / uBloom, Y) / 3.7 + 0.02;
    float ev = clamp(log2(here / near), -1.5, 1.5);
    clarity = exp2(ev * uClarity);
  }
  vec3 c = shown(vUv, ao);
  vec3 n = shown(vUv + vec2(0, uTexel.y), ao), s = shown(vUv - vec2(0, uTexel.y), ao), e = shown(vUv + vec2(uTexel.x, 0), ao), w = shown(vUv - vec2(uTexel.x, 0), ao);
  vec3 lo = min(c, min(min(n, s), min(e, w))), hi = max(c, max(max(n, s), max(e, w)));
  vec3 amp = sqrt(clamp(min(lo, 1.0 - hi) / max(hi, 1e-3), 0.0, 1.0)) * (-0.16 * uSharp);
  c = clamp((c + (n + s + e + w) * amp) / (1.0 + 4.0 * amp), 0.0, 1.0);
  vec2 q = vUv - 0.5;
  c *= 1.0 - uVignette * smoothstep(0.25, 0.85, length(q * vec2(1.0, 0.9)));
  vec3 o = srgb(c);
  vec3 g = texture(tLut, o * (31.0 / 32.0) + 0.5 / 32.0).rgb;
  o = mix(o, g, uGrade);
  o += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  gl_FragColor = vec4(o, 1.0);
}`;

// The grade: a gentle S, cooler shadows and warmer highlights, a little
// vibrance, and neon greens pulled toward olive.
export function makeLut(size = 32) {
  const data = new Uint8Array(size ** 3 * 4);
  let i = 0;
  const sm = (a, b, x) => ((x = Math.min(1, Math.max(0, (x - a) / (b - a)))), x * x * (3 - 2 * x));
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        let c = [r, g, b].map((v) => v / (size - 1));
        const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        const sat = Math.max(...c) - Math.min(...c);
        const green = Math.max(0, c[1] - Math.max(c[0], c[2]));
        const vib = 1.04 + 0.18 * (1 - sat) - 0.5 * green;
        c = c.map((v) => l + (v - l) * vib);
        c[0] += green * 0.06;
        const sh = 1 - sm(0.0, 0.45, l), hi = sm(0.45, 1, l);
        const split = [-0.018 * sh + 0.03 * hi, 0.008 * hi, 0.032 * sh - 0.028 * hi];
        c = c.map((v, k) => {
          v = Math.min(1, Math.max(0, v + split[k] * sm(0, 0.08, l + 0.02)));
          const s = v * v * (3 - 2 * v);
          return (v + (s - v) * 0.36) * 0.99 + 0.004;
        });
        for (let k = 0; k < 3; k++) data[i++] = Math.round(Math.min(1, Math.max(0, c[k])) * 255);
        data[i++] = 255;
      }
  const t = new THREE.Data3DTexture(data, size, size, size);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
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
  const aoP = pass(AO, { tDepth: null, uProj: new THREE.Vector4(), uTexel: V2(), uAspect: 1 });
  const blurP = pass(BLUR, { tSrc: null, uStep: V2() });
  const downP = pass(DOWN, { tSrc: null, uTexel: V2(), uFirst: 0 });
  const upP = pass(UP, { tSrc: null, uTexel: V2(), uGain: 1 }, { blending: THREE.AdditiveBlending, transparent: true });
  const settings = { exposure: 0.62, bloom: 0.14, ao: 1, sharp: 0.7, vignette: 0.3, grade: 1, clarity: 0.16, ...opts };
  const finP = pass(FINAL, { tColor: null, tAo: null, tBloom: null, tLut: makeLut(), uClarity: 0, uTexel: V2(), uExposure: 1, uBloom: 0, uAo: 0, uSharp: 0, uVignette: 0, uGrade: 1 });

  const rt = (w, h, o = {}) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, ...o });
  let W = 0, H = 0, samples = 4, useAo = true, useBloom = true;
  let hdr = null, aoA = null, aoB = null, mips = [];
  const free = () => [hdr, aoA, aoB, ...mips].forEach((t) => t && (t.depthTexture && t.depthTexture.dispose(), t.dispose()));
  function build(w, h) {
    free();
    W = w; H = h;
    hdr = rt(w, h, { depthBuffer: true, samples, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType), storeMultisampledColorBuffer: false, storeMultisampledDepthBuffer: false });
    const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1);
    // (Exactly half, so each occlusion texel sits on one depth texel.)
    aoA = rt(hw, hh, { format: THREE.RGFormat });
    aoB = rt(hw, hh, { format: THREE.RGFormat });
    mips = [];
    for (let i = 0, mw = hw, mh = hh; i < 6 && mw > 4 && mh > 4; i++, mw >>= 1, mh >>= 1) mips.push(rt(mw, mh));
  }
  const draw = (m, to) => {
    tri.material = m;
    renderer.setRenderTarget(to);
    renderer.render(quadScene, qc);
  };

  return {
    settings,
    get target() { return hdr; },
    resize(w, h, q = {}) {
      const s = q.samples ?? samples;
      useAo = q.ao ?? useAo;
      useBloom = q.bloom ?? useBloom;
      if (w === W && h === H && s === samples && hdr) return;
      samples = s;
      build(w, h);
    },
    render(scene, camera) {
      renderer.autoClear = true;
      renderer.setRenderTarget(hdr);
      const info = renderer.info.render;
      renderer.render(scene, camera);
      const stats = { calls: info.calls, triangles: info.triangles };
      renderer.autoClear = false;
      if (useAo) {
        const e = camera.projectionMatrix.elements;
        aoP.uniforms.tDepth.value = hdr.depthTexture;
        aoP.uniforms.uProj.value.set(camera.near, camera.far, 1 / e[0], 1 / e[5]);
        aoP.uniforms.uTexel.value.set(1 / W, 1 / H);
        aoP.uniforms.uAspect.value = W / H;
        draw(aoP, aoA);
        blurP.uniforms.tSrc.value = aoA.texture; blurP.uniforms.uStep.value.set(1 / aoA.width, 0); draw(blurP, aoB);
        blurP.uniforms.tSrc.value = aoB.texture; blurP.uniforms.uStep.value.set(0, 1 / aoA.height); draw(blurP, aoA);
      }
      if (useBloom) {
        let src = hdr;
        mips.forEach((m, i) => {
          downP.uniforms.tSrc.value = src.texture; downP.uniforms.uTexel.value.set(1 / src.width, 1 / src.height); downP.uniforms.uFirst.value = i ? 0 : 1;
          draw(downP, m); src = m;
        });
        for (let i = mips.length - 1; i > 0; i--) {
          upP.uniforms.tSrc.value = mips[i].texture; upP.uniforms.uTexel.value.set(1 / mips[i].width, 1 / mips[i].height); upP.uniforms.uGain.value = 0.8;
          draw(upP, mips[i - 1]);
        }
      }
      const u = finP.uniforms;
      u.tColor.value = hdr.texture; u.tAo.value = aoA.texture; u.tBloom.value = mips[0].texture;
      u.uTexel.value.set(1 / W, 1 / H);
      u.uExposure.value = settings.exposure * 1.6;
      u.uBloom.value = useBloom ? settings.bloom / 3.2 : 0;
      u.uAo.value = useAo ? settings.ao : 0;
      u.uClarity.value = useBloom ? settings.clarity : 0;
      u.uSharp.value = settings.sharp; u.uVignette.value = settings.vignette; u.uGrade.value = settings.grade;
      draw(finP, null);
      renderer.autoClear = true;
      return stats;
    },
    dispose: free,
  };
}
