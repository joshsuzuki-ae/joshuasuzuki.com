// Shadow filtering and the map of sunlight lying on the field.
import { THREE, CENTER_X, MID_Y } from "./shared.js";
import { shared, unshare, warmUp } from "./lighting-warm.js";

export const LIVE_HALF = 30;
export const LIVE_RANGE = 160;
// The stretch of ground the prefiltered map covers.
export const GROUND = { x0: CENTER_X - 44, y0: MID_Y - 78, w: 88, h: 156 };
const GW = 512, GH = 1024;

// A shadow map: 16-bit depth read by comparison, and no color. Each step
// is at most a sixteenth of the bias. three.js wants a color texture on
// every target, so its handle is left empty.
export function shadowTarget(renderer, size, tall = size) {
  const depth = new THREE.DepthTexture(size, tall, THREE.UnsignedShortType);
  depth.compareFunction = THREE.LessEqualCompare;
  depth.minFilter = depth.magFilter = THREE.LinearFilter;
  const t = new THREE.WebGLRenderTarget(size, tall, { depthTexture: depth, generateMipmaps: false });
  renderer.initTexture(depth);
  renderer.setRenderTargetTextures(t, null, renderer.properties.get(depth).__webglTexture);
  return t;
}

const fix = (v) => v.toFixed(6);
const v2 = ([x, y]) => `vec2(${x.toFixed(4)}, ${y.toFixed(4)})`;

// Players' shadows. Every tap sits at a fixed offset in the shadow map,
// so edges hold steady while the camera moves.
const LIVE_HEAD = /* glsl */ `
#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS > 0
uniform float uGxLiveK;  // depth per uv along y, on level ground
float gxTap(vec3 c, vec2 o, float slope) { return texture(directionalShadowMap[0], vec3(c.xy + o, c.z + slope * o.y)); }
`;
const liveFn = (body) => `${LIVE_HEAD}
float gxLive(vec4 coord, vec2 size, float strength, float bias, float level) {
  float slope = uGxLiveK * level;
  vec3 c = coord.xyz / coord.w;
  c.z += bias;
  if (c.x <= 0.0 || c.x >= 1.0 || c.y <= 0.0 || c.y >= 1.0 || c.z >= 1.0) return 1.0;
  const float k = 1.0 / ${(LIVE_HALF * 2).toFixed(1)};
  float texel = 1.0 / size.x;
  float s = gxTap(c, vec2(0.0), slope);
  ${body}
  vec2 e = abs(c.xy * 2.0 - 1.0);
  s = mix(s, 1.0, smoothstep(0.9, 0.99, max(e.x, e.y)));
  return mix(1.0, s, strength);
}
#endif
`;
const ring = (n, r, rot) => Array.from({ length: n }, (_, i) => [Math.cos(rot + (i * 2 * Math.PI) / n) * r, Math.sin(rot + (i * 2 * Math.PI) / n) * r]);
const vogel = (n, rot = 0.4) => Array.from({ length: n }, (_, i) => { const r = Math.sqrt((i + 0.7) / n), a = rot + i * 2.399963; return [Math.cos(a) * r, Math.sin(a) * r]; });
const taps = (list) => `const vec2 D[${list.length}] = vec2[${list.length}](${list.map(v2).join(", ")});
    for (int i = 0; i < ${list.length}; i++) s += gxTap(c, D[i] * r, slope);
    s /= ${(list.length + 1).toFixed(1)};`;

// On bodies: a tight, steady kernel. `soft` widens it.
export function liveNearGlsl(soft = 1) {
  const list = vogel(soft > 1.5 ? 8 : 6);
  return liveFn(`
  float r = max(${fix(0.05 * Math.min(soft, 2.2))} * k, texel * 1.4);
  // Off a level receiver a wide kernel leans toward the light.
  ${soft > 1.2 ? `c.z -= ${fix((0.03 * (soft - 1)) / LIVE_RANGE)};` : ""}
  ${taps(list)}`);
}
export const LIVE_NEAR_GLSL = liveNearGlsl(1);

// Everywhere else, contact hardening. The comparison sampler returns no
// depth, so some taps are tested again nearer the sun: blockers close by
// give a tight penumbra and far ones a wide one. Pixels off a shadow's
// edge stop after the probes.
const probes = [...ring(4, 0.92, 0.39), ...ring(2, 0.45, 1.175)];
const blocked = (f, i, j) => `(1.0 - (gxTap(${f}, vec2(0.0), slope) + gxTap(${f}, p${i}, slope) + gxTap(${f}, p${j}, slope)) / 3.0)`;
export function liveSoftGlsl(soft = 1) {
  const wideK = Math.max(0.5, Math.min(4, soft));
  const kernel = vogel(wideK > 1.6 ? 14 : 10, 1.1);
  return liveFn(`
  // Off level ground the kernel stays narrower, clear of the surface.
  float r0 = max(${fix(0.035 * wideK)} * k, texel * 1.1), r1 = max(mix(${fix(0.07 * Math.min(wideK, 2))}, ${fix(0.15 * wideK)}, level) * k, texel * 1.9);
  ${wideK > 1.2 ? `c.z -= (1.0 - level) * ${fix((0.04 * (Math.min(wideK, 2) - 1)) / LIVE_RANGE)};` : ""}
  ${probes.map((d, i) => `vec2 p${i} = ${v2(d)} * r1; float q${i} = gxTap(c, p${i}, slope);`).join("\n  ")}
  float wide = (s + ${probes.map((_, i) => `q${i}`).join(" + ")}) / ${(probes.length + 1).toFixed(1)};
  if (wide > 0.001 && wide < 0.999) {
    vec3 f1 = vec3(c.xy, c.z - ${fix(0.6 / LIVE_RANGE)}), f2 = vec3(c.xy, c.z - ${fix(1.7 / LIVE_RANGE)});
    // Share of the occlusion owed to blockers past each distance; where
    // one pair of taps sees none, lean on the other.
    float n1 = max(1.0 - (s + q1 + q4) / 3.0, 0.0), n2 = max(1.0 - (s + q3 + q5) / 3.0, 0.0);
    float a1 = ${blocked("f1", 1, 4)}, a2 = ${blocked("f2", 3, 5)};
    float t1 = (a1 + 0.05 * a2) / (n1 + 0.05 * n2 + 1e-3), t2 = (a2 + 0.05 * a1 * 0.6) / (n2 + 0.05 * n1 + 1e-3);
    float t = clamp(0.55 * min(t1, 1.0) + 0.6 * min(t2, 1.0), 0.0, 1.0);
    // Inside the probes' reach, so the early exit leaves no seam.
    float r = mix(r0, r1, t);
    ${taps(kernel)}
    // A touch of the probes' own average rounds off the kernel's steps.
    s = mix(s, wide, 0.15 * t);
  } else s = step(0.5, wide);`);
}
export const LIVE_SOFT_GLSL = liveSoftGlsl(1);

// The original kernels, for looks that light the scene by hand.
export const LIVE_NEAR_WAS = liveFn(`
  float r = max(0.04 * k, texel * 1.1);
  ${ring(4, 1, 0.4).map((d) => `s += gxTap(c, ${v2(d)} * r, slope);`).join(" ")}
  s /= 5.0;`);
const probesWas = ring(4, 0.88, 0.39);
export const LIVE_SOFT_WAS = liveFn(`
  float r0 = max(0.03 * k, texel * 0.9), r1 = max(mix(0.06, 0.11, level) * k, texel * 1.6);
  ${probesWas.map((d, i) => `vec2 p${i} = ${v2(d)} * r1; float q${i} = gxTap(c, p${i}, slope);`).join("\n  ")}
  float wide = (s + q0 + q1 + q2 + q3) * 0.2;
  if (wide > 0.001 && wide < 0.999) {
    vec3 f1 = vec3(c.xy, c.z - ${fix(0.7 / LIVE_RANGE)}), f2 = vec3(c.xy, c.z - ${fix(1.9 / LIVE_RANGE)});
    float n1 = max(1.0 - (s + q1 + q3) / 3.0, 0.0), n2 = max(1.0 - (s + q0 + q2) / 3.0, 0.0);
    float a1 = ${blocked("f1", 1, 3)}, a2 = ${blocked("f2", 0, 2)};
    float t1 = (a1 + 0.05 * a2) / (n1 + 0.05 * n2 + 1e-3), t2 = (a2 + 0.05 * a1 * 0.6) / (n2 + 0.05 * n1 + 1e-3);
    float t = clamp(0.55 * min(t1, 1.0) + 0.6 * min(t2, 1.0), 0.0, 1.0);
    float r = mix(r0, r1, t);
    ${taps([...ring(4, 0.86, 1.175), ...ring(4, 0.45, 0.78)])}
  } else s = step(0.5, wide);`);

// Reads the prefiltered ground map. r: sunlight reaching the ground,
// softened by the distance to what blocks it. g: 1 where that holds for
// anything standing nearby. b: sunlight averaged over the surroundings.
export const GROUND_GLSL = /* glsl */ `
uniform sampler2D uGxGround;
vec3 gxGround(vec2 p) {
  vec2 uv = (p - vec2(${GROUND.x0.toFixed(3)}, ${GROUND.y0.toFixed(3)})) / vec2(${GROUND.w.toFixed(1)}, ${GROUND.h.toFixed(1)});
  vec3 g = textureLod(uGxGround, uv, 0.0).rgb;
  vec2 e = min(uv, 1.0 - uv);
  g.g *= step(0.02, min(e.x, e.y));
  return g;
}
`;

const VERT = `varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const BW = 44, BH = 78;

// Fits the baked shadow camera to what casts into it. Returns the box in
// the camera's view space. The field's surround is always inside, since
// some casters place their vertices in a shader.
export function fitBox(scene, cam, margin = 4) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const v = new THREE.Vector3(), m = new THREE.Matrix4();
  const take = (x, y, z) => {
    v.set(x, y, z).applyMatrix4(m);
    if (!Number.isFinite(v.x + v.y + v.z)) return;
    lo[0] = Math.min(lo[0], v.x); hi[0] = Math.max(hi[0], v.x);
    lo[1] = Math.min(lo[1], v.y); hi[1] = Math.max(hi[1], v.y);
    lo[2] = Math.min(lo[2], v.z); hi[2] = Math.max(hi[2], v.z);
  };
  const box = (b) => { for (let i = 0; i < 8; i++) take(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z); };
  m.copy(cam.matrixWorldInverse);
  box({ min: { x: GROUND.x0 - 4, y: GROUND.y0 - 4, z: 0 }, max: { x: GROUND.x0 + GROUND.w + 4, y: GROUND.y0 + GROUND.h + 4, z: 20 } });
  let seen = 0;
  scene.updateMatrixWorld();
  scene.traverseVisible((o) => {
    const g = o.geometry, P = g && g.attributes && g.attributes.position;
    if (!o.isMesh || !P || !o.layers.test(cam.layers) || o.isSkinnedMesh || g.isInstancedBufferGeometry) return;
    m.multiplyMatrices(cam.matrixWorldInverse, o.matrixWorld);
    if (o.isInstancedMesh) {
      if (!o.count) return;
      o.computeBoundingBox();
      if (o.boundingBox && !o.boundingBox.isEmpty()) { box(o.boundingBox); seen++; }
      return;
    }
    if (!g.boundingSphere) g.computeBoundingSphere();
    // Small things by the field lie inside the surround.
    if (!g.boundingSphere || g.boundingSphere.radius < 30) return;
    // (Packed positions, or ones freed after upload, go by their box.)
    if (P.isInterleavedBufferAttribute || P.normalized || !P.array || P.array.length < P.count * 3 || P.itemSize !== 3) {
      if (!g.boundingBox) g.computeBoundingBox();
      if (g.boundingBox) box(g.boundingBox);
    } else {
      const a = P.array, step = Math.max(1, Math.floor(P.count / 20000));
      for (let i = 0; i < P.count; i += step) take(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]);
    }
    seen++;
  });
  if (!seen) return null;
  const cap = 220;
  return { left: Math.max(-cap, lo[0] - margin), right: Math.min(cap, hi[0] + margin), bottom: Math.max(-cap, lo[1] - margin), top: Math.min(cap, hi[1] + margin), near: Math.max(1, -hi[2] - margin), far: -lo[2] + margin };
}

// Texels for a box of that size: up to 13 to the yard, within 10 MB.
export const BAKED_MOST = 2560 * 2048;
export function bakedSize(box, most = BAKED_MOST) {
  const w = box.right - box.left, h = box.top - box.bottom;
  const k = Math.min(13, Math.sqrt(most / (w * h)), 4096 / Math.max(w, h));
  const r = (x) => Math.max(512, Math.floor((x * k) / 64) * 64);
  return [r(w), r(h)];
}

// Bakes that map from the stadium's depth as the sun sees it. Programs
// and targets are kept, and nothing is read back, so a rebake between
// snaps never waits on the GPU.
export function createGroundMap(renderer) {
  const target = new THREE.WebGLRenderTarget(GW, GH, { depthBuffer: false, generateMipmaps: false });
  const data = new Uint8Array(BW * BH * 4).fill(255);
  let kit = null, baked = false;

  function make() {
    const head = `varying vec2 vUv; uniform highp sampler2DShadow tMap; uniform sampler2D tLo; uniform mat4 uM;
      uniform vec4 uK; // x, y: uv per yard; z: depth per yard; w: depth per uv along level ground
      uniform float uSpread;
      const vec4 G = vec4(${GROUND.x0.toFixed(3)}, ${GROUND.y0.toFixed(3)}, ${GROUND.w.toFixed(1)}, ${GROUND.h.toFixed(1)});
      // 1 where the light reaches a point \`up\` yards nearer the sun.
      float open(vec3 c, vec2 o, float up){ vec2 q = o * uK.xy; return texture(tMap, vec3(c.xy + q, c.z + uK.w * q.y - up * uK.z)); }
      vec2 vogel(int i, int n){ float r = sqrt((float(i) + 0.5) / float(n)); float a = float(i) * 2.399963; return vec2(cos(a), sin(a)) * r; }`;
    const lo = new THREE.WebGLRenderTarget(BW, BH, { depthBuffer: false, generateMipmaps: false });
    const pass = (name, body) => shared(renderer, name, () => new THREE.ShaderMaterial({
      uniforms: { tMap: { value: null }, tLo: { value: null }, uM: { value: new THREE.Matrix4() }, uK: { value: new THREE.Vector4() }, uSpread: { value: 0.016 } },
      vertexShader: VERT, depthTest: false, depthWrite: false, fragmentShader: `${head}\nvoid main(){ ${body} }`,
    }));
    const broad = pass("ground-broad", `
        vec2 p = G.xy + vUv * G.zw; float vis = 0.0;
        for (int i = 0; i < 48; i++) {
          vec2 q = clamp(p + vogel(i, 48) * 12.0, G.xy + 5.0, G.xy + G.zw - 5.0);
          vis += open((uM * vec4(q, 0.5, 1.0)).xyz, vec2(0.0), 0.0);
        }
        gl_FragColor = vec4(vec3(vis / 48.0), 1.0);`);
    // The map answers only comparisons, so the distance up to a blocker
    // is found by halving the range it can lie in.
    const fine = pass("ground-fine", `
        vec3 c = (uM * vec4(G.xy + vUv * G.zw, 0.05, 1.0)).xyz;
        float sum = 0.0, n = 0.0, nearest = 1e4;
        for (int i = 0; i < 12; i++) {
          vec2 o = vogel(i, 12) * 1.6;
          if (open(c, o, 0.0) < 0.5) {
            float a = 0.0, b = 128.0;
            for (int j = 0; j < 7; j++) { float mid = 0.5 * (a + b); if (open(c, o, mid) < 0.5) a = mid; else b = mid; }
            float g = 0.5 * (a + b);
            sum += g; n += 1.0; nearest = min(nearest, g);
          } else if (open(c, o, -16.0) < 0.5) nearest = min(nearest, open(c, o, -9.0) < 0.5 ? 4.0 : 12.5);
        }
        float r = n > 0.0 ? clamp(sum / n * uSpread, 0.08, 1.5) : 0.3;
        float vis = 1.0;
        if (n > 0.0) {
          vis = 0.0;
          for (int i = 0; i < 32; i++) vis += open(c, vogel(i, 32) * r, 0.0);
          vis /= 32.0;
        }
        gl_FragColor = vec4(vis, smoothstep(9.0, 16.0, nearest), texture2D(tLo, vUv).r, 1.0);`);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const tri = new THREE.Mesh(geo, broad);
    tri.frustumCulled = false;
    const quad = new THREE.Scene();
    quad.add(tri);
    return { lo, broad, fine, geo, tri, quad, qc: new THREE.Camera() };
  }

  // Given `depth`, the comparison map already drawn, nothing is drawn
  // again. Without it the casters are drawn into a small map of its own.
  function bake(scene, cam, matrix, caster, spread, depth = null) {
    kit ||= make();
    if (!depth) {
      kit.own ||= shadowTarget(renderer, 2048);
      scene.overrideMaterial = caster;
      renderer.setRenderTarget(kit.own);
      renderer.clear();
      renderer.render(scene, cam);
      scene.overrideMaterial = null;
      depth = kit.own.depthTexture;
    }
    // How depth changes across the map along level ground.
    const e = matrix.elements;
    const ex = new THREE.Vector3(e[0], e[4], e[8]), ey = new THREE.Vector3(e[1], e[5], e[9]), ez = new THREE.Vector3(e[2], e[6], e[10]);
    const sx = ex.length(), sy = ey.length(), sz = ez.length();
    const grad = (-(ey.z / sy) / Math.min(ez.z / sz, -0.05)) * (sz / sy);
    const { tri } = kit;
    const draw = (m, to, lo) => {
      const U = m.uniforms;
      U.tMap.value = depth; U.tLo.value = lo; U.uM.value.copy(matrix); U.uK.value.set(sx, sy, sz, grad); U.uSpread.value = spread;
      tri.material = m;
      renderer.setRenderTarget(to);
      renderer.render(kit.quad, kit.qc);
      U.tMap.value = U.tLo.value = null;
    };
    draw(kit.broad, kit.lo, null);
    draw(kit.fine, target, kit.lo.texture);
    renderer.setRenderTarget(null);
    baked = true;
  }
  // Fetches the broad map for around(), without holding up the page.
  // Only the choice of where to capture light needs it, so a GPU that
  // keeps it longer than `most` milliseconds is not waited for.
  async function measure(most = 3000) {
    if (!baked || !renderer.readRenderTargetPixelsAsync) return false;
    const got = new Uint8Array(data.length);
    let timer = null;
    try {
      const late = new Promise((done) => { timer = setTimeout(done, most, false); });
      const read = renderer.readRenderTargetPixelsAsync(kit.lo, 0, 0, BW, BH, got).then(() => true, () => false);
      if (!(await Promise.race([read, late]))) return false;
      data.set(got);
      return true;
    } catch { return false; } finally { clearTimeout(timer); }
  }
  // Smoothed sunlight around a point on the ground.
  function around(x, y) {
    const i = Math.min(BW - 1, Math.max(0, Math.floor(((x - GROUND.x0) / GROUND.w) * BW)));
    const j = Math.min(BH - 1, Math.max(0, Math.floor(((y - GROUND.y0) / GROUND.h) * BH)));
    return data[(j * BW + i) * 4] / 255;
  }
  // Starts compiling its programs and returns their materials.
  function warm() {
    kit ||= make();
    for (const m of [kit.broad, kit.fine]) { kit.tri.material = m; warmUp(renderer, kit.quad, kit.qc); }
    return [kit.broad, kit.fine];
  }
  function dispose() {
    target.dispose();
    if (kit) {
      [kit.lo, kit.geo, kit.own].forEach((o) => o && o.dispose());
      unshare(renderer, "ground-broad", kit.broad); unshare(renderer, "ground-fine", kit.fine);
    }
    kit = null;
  }
  return { texture: target.texture, bake, warm, measure, around, dispose };
}
