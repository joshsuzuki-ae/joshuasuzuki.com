// Shadow filtering and the map of sunlight lying on the field.
import { THREE, CENTER_X, MID_Y } from "./shared.js";

const BAKED_RANGE = 600;
export const LIVE_HALF = 30;
export const LIVE_RANGE = 160;
// The stretch of ground the prefiltered map covers.
const GROUND = { x0: CENTER_X - 44, y0: MID_Y - 78, w: 88, h: 156 };
const GW = 512, GH = 1024;

// A shadow map: 16-bit depth read by comparison, and no color. Each step
// is at most a sixteenth of the bias. three.js wants a color texture on
// every target, so its handle is left empty.
export function shadowTarget(renderer, size) {
  const depth = new THREE.DepthTexture(size, size, THREE.UnsignedShortType);
  depth.compareFunction = THREE.LessEqualCompare;
  depth.minFilter = depth.magFilter = THREE.LinearFilter;
  const t = new THREE.WebGLRenderTarget(size, size, { depthTexture: depth, generateMipmaps: false });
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

// On bodies: a tight, steady kernel.
export const LIVE_NEAR_GLSL = liveFn(`
  float r = max(0.04 * k, texel * 1.1);
  ${ring(4, 1, 0.4).map((d) => `s += gxTap(c, ${v2(d)} * r, slope);`).join(" ")}
  s /= 5.0;`);

// Everywhere else, contact hardening. The comparison sampler returns no
// depth, so some taps are tested again nearer the sun: blockers close by
// give a tight penumbra and far ones a wide one. Pixels off a shadow's
// edge stop after five taps.
const probes = ring(4, 0.88, 0.39);
const blocked = (f, i, j) => `(1.0 - (gxTap(${f}, vec2(0.0), slope) + gxTap(${f}, p${i}, slope) + gxTap(${f}, p${j}, slope)) / 3.0)`;
const kernel = [...ring(4, 0.86, 1.175), ...ring(4, 0.45, 0.78)];
export const LIVE_SOFT_GLSL = liveFn(`
  // Off level ground the kernel stays narrower, clear of the surface.
  float r0 = max(0.03 * k, texel * 0.9), r1 = max(mix(0.06, 0.11, level) * k, texel * 1.6);
  ${probes.map((d, i) => `vec2 p${i} = ${v2(d)} * r1; float q${i} = gxTap(c, p${i}, slope);`).join("\n  ")}
  float wide = (s + q0 + q1 + q2 + q3) * 0.2;
  if (wide > 0.001 && wide < 0.999) {
    vec3 f1 = vec3(c.xy, c.z - ${fix(0.7 / LIVE_RANGE)}), f2 = vec3(c.xy, c.z - ${fix(1.9 / LIVE_RANGE)});
    // Share of the occlusion owed to blockers past each distance; where
    // one pair of taps sees none, lean on the other.
    float n1 = max(1.0 - (s + q1 + q3) / 3.0, 0.0), n2 = max(1.0 - (s + q0 + q2) / 3.0, 0.0);
    float a1 = ${blocked("f1", 1, 3)}, a2 = ${blocked("f2", 0, 2)};
    float t1 = (a1 + 0.05 * a2) / (n1 + 0.05 * n2 + 1e-3), t2 = (a2 + 0.05 * a1 * 0.6) / (n2 + 0.05 * n1 + 1e-3);
    float t = clamp(0.55 * min(t1, 1.0) + 0.6 * min(t2, 1.0), 0.0, 1.0);
    // Inside the probes' reach, so the early exit leaves no seam.
    float r = mix(r0, r1, t);
    const vec2 D[8] = vec2[8](${kernel.map(v2).join(", ")});
    for (int i = 0; i < 8; i++) s += gxTap(c, D[i] * r, slope);
    s /= 9.0;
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

// Bakes that map once from the stadium's depth as the sun sees it.
export function createGroundMap(renderer) {
  const target = new THREE.WebGLRenderTarget(GW, GH, { depthBuffer: false, generateMipmaps: false });
  const BW = 44, BH = 78;
  const data = new Uint8Array(BW * BH * 4);

  function bake(scene, cam, matrix, caster, spread) {
    const depth = new THREE.DepthTexture(2048, 2048, THREE.UnsignedIntType);
    const raw = new THREE.WebGLRenderTarget(2048, 2048, { depthTexture: depth, format: THREE.RedFormat, generateMipmaps: false });
    scene.overrideMaterial = caster;
    renderer.setRenderTarget(raw);
    renderer.clear();
    renderer.render(scene, cam);
    scene.overrideMaterial = null;

    // How depth changes across the map along level ground.
    const e = matrix.elements;
    const ey = new THREE.Vector3(e[1], e[5], e[9]), ez = new THREE.Vector3(e[2], e[6], e[10]);
    const sy = ey.length(), sz = ez.length();
    const grad = (-(ey.z / sy) / Math.min(ez.z / sz, -0.05)) * (sz / sy);
    const head = `varying vec2 vUv; uniform highp sampler2D tRaw; uniform sampler2D tLo; uniform mat4 uM;
      const vec4 G = vec4(${GROUND.x0.toFixed(3)}, ${GROUND.y0.toFixed(3)}, ${GROUND.w.toFixed(1)}, ${GROUND.h.toFixed(1)});
      const float K = 1.0 / 300.0, PL = ${(grad * BAKED_RANGE).toFixed(4)};
      // Yards from a point on that light ray up to what blocks it.
      float gap(vec3 c, vec2 o){ return (c.z - texture2D(tRaw, c.xy + o).r) * ${BAKED_RANGE.toFixed(1)} + PL * o.y; }
      vec2 vogel(int i, int n){ float r = sqrt((float(i) + 0.5) / float(n)); float a = float(i) * 2.399963; return vec2(cos(a), sin(a)) * r; }`;
    const lo = new THREE.WebGLRenderTarget(BW, BH, { depthBuffer: false, generateMipmaps: false });
    const U = { tRaw: { value: depth }, tLo: { value: null }, uM: { value: matrix } };
    const make = (body) => new THREE.ShaderMaterial({ uniforms: U, vertexShader: VERT, depthTest: false, depthWrite: false, fragmentShader: `${head}\nvoid main(){ ${body} }` });
    const broad = make(`
        vec2 p = G.xy + vUv * G.zw; float vis = 0.0;
        for (int i = 0; i < 48; i++) {
          vec2 q = clamp(p + vogel(i, 48) * 12.0, G.xy + 5.0, G.xy + G.zw - 5.0);
          vis += step(gap((uM * vec4(q, 0.5, 1.0)).xyz, vec2(0.0)), 0.0);
        }
        gl_FragColor = vec4(vec3(vis / 48.0), 1.0);`);
    const fine = make(`
        vec3 c = (uM * vec4(G.xy + vUv * G.zw, 0.05, 1.0)).xyz;
        float sum = 0.0, n = 0.0, nearest = 1e4;
        for (int i = 0; i < 16; i++) {
          float g = gap(c, vogel(i, 16) * 1.5 * K);
          if (g > 0.0) { sum += g; n += 1.0; }
          nearest = min(nearest, abs(g));
        }
        float r = n > 0.0 ? clamp(sum / n * ${spread.toFixed(4)}, 0.08, 1.3) : 0.3;
        float vis = n > 0.0 ? 0.0 : 32.0;
        if (n > 0.0) for (int i = 0; i < 32; i++) vis += step(gap(c, vogel(i, 32) * r * K), 0.0);
        gl_FragColor = vec4(vis / 32.0, smoothstep(9.0, 16.0, nearest), texture2D(tLo, vUv).r, 1.0);`);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const tri = new THREE.Mesh(geo, broad);
    tri.frustumCulled = false;
    const quad = new THREE.Scene();
    quad.add(tri);
    const qc = new THREE.Camera();
    renderer.setRenderTarget(lo);
    renderer.render(quad, qc);
    renderer.readRenderTargetPixels(lo, 0, 0, BW, BH, data);
    U.tLo.value = lo.texture;
    tri.material = fine;
    renderer.setRenderTarget(target);
    renderer.render(quad, qc);
    renderer.setRenderTarget(null);
    [raw, depth, lo, fine, broad, geo].forEach((o) => o.dispose());
  }
  // Smoothed sunlight around a point on the ground.
  function around(x, y) {
    const i = Math.min(BW - 1, Math.max(0, Math.floor(((x - GROUND.x0) / GROUND.w) * BW)));
    const j = Math.min(BH - 1, Math.max(0, Math.floor(((y - GROUND.y0) / GROUND.h) * BH)));
    return data[(j * BW + i) * 4] / 255;
  }
  return { texture: target.texture, bake, around, dispose: () => target.dispose() };
}
