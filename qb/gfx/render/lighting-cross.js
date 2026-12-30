// Cross shadows: the soft shadows players throw away from each extra bank
// of floodlights.
import { THREE } from "./shared.js";
import { shared, unshare, warmUp } from "./lighting-warm.js";
import { createBodies, PELVIS, CHEST, NECK, HEAD, HIP, KNEE, ANKLE, TOE, SHOULDER, ELBOW, HAND } from "./lighting-cross-bodies.js";

const glf = (v) => { const r = +(+v).toFixed(5); return Number.isInteger(r) ? r.toFixed(1) : String(r); };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// How the shadows look. Lengths are in yards for a player of size 1.
export const CROSS = {
  depth: 1.6,    // darkness of one bank's shadow against the key light's own
  even: 0.6,     // how far weaker banks are brought up to the strongest
  least: 0.45, most: 0.85, // bounds on one bank's share in gxCross
  beside: 0.5,   // what is left of a bank that hangs beside the key light
  over: 0.15,    // more depth laid over the turf's finished color
  wet: 0.1, snow: 0.12, // and what wet grass and snow add to that
  base: 0.02,    // half width of the penumbra at the ground
  spread: 0.05,  // and what each yard from the blocker adds
  fade: 0.07,    // strength lost per yard from the blocker
  girth: 1.25,   // limbs a little fuller than life, so they read from afar
  reach: 1.2,    // shadows thrown a little long, so the fan opens up
  hold: 0.55,    // share of a limb's radius the penumbra never eats into
};

// Where several banks' shadows cross, the others add this share of
// theirs to the darkest, up to MOST.
const PILE = 0.25, MOST = 0.95;
const FULL_RES = 1024, MAX = 1600;

export const crossUniforms = (rig) => ({ uGxRCross: { value: null }, uGxRBox: { value: new THREE.Vector4(0, 0, 1, 1) } });

// gxCross(p): how much of the extra banks' light is blocked at a point on
// the ground, 0 in the open. Each channel of the map holds one bank's
// share; where shadows cross, the darkest counts in full and the others
// in part. The map's border is kept clear, so outside it reads 0.
// `cross` names the sampler that holds the map.
export const crossGlsl = (rig, cross) => `${cross === "uGxRCross" ? "uniform sampler2D uGxRCross;" : ""}
uniform vec4 uGxRBox;
${rig.bridge ? `uniform vec4 uGxRShare;
float gxCross(vec2 p) {
  vec2 uv = (p - uGxRBox.xy) * uGxRBox.zw, e = min(uv, 1.0 - uv);
  return dot(textureLod(${cross}, uv, 0.0), uGxRShare) * smoothstep(0.0, 0.03, min(e.x, e.y));
}` : `float gxCrossSeen = 0.0; // the last answer, for crossExt's post
float gxCross(vec2 p) {
  vec4 c = textureLod(${cross}, (p - uGxRBox.xy) * uGxRBox.zw, 0.0);
  float m = max(max(c.x, c.y), max(c.z, c.w));
  return gxCrossSeen = min(m * ${glf(1 - PILE)} + dot(c, vec4(${glf(PILE)})), ${glf(MOST)});
}`}`;
// The share of the banks' light left at `w`, inside gxFloods().
export const crossKeep = (rig) => "(1.0 - gxCross(w.xy) * (1.0 - smoothstep(0.1, 0.8, w.z)))";

// What each bank's shadow takes of the extra banks' light. `key` is
// { dir, light, ambient, shadow }: the key light's direction and what it
// and the sky put on level ground. Without it the shares follow the banks.
export function crossWeights(rig, key = null, C = CROSS) {
  const each = rig.banks.map((b) => luma(b.color) * Math.max(b.dir[2], 0.05)), total = each.reduce((s, v) => s + v, 0) || 1;
  const k0 = rig.floods.shadows, mean = total / Math.max(each.length, 1);
  return rig.banks.map((b, i) => {
    const own = each[i] + (mean - each[i]) * C.even;
    let w;
    if (key && key.light > 1e-4) {
      const all = key.light + total + key.ambient;
      // As dark on the ground as the key light's shadow, times `depth`.
      const dark = ((key.light * key.shadow) / all) * C.depth * (own / mean);
      w = clamp((dark * all) / total, C.least, C.most);
      const h = Math.hypot(b.dir[0], b.dir[1]) * Math.hypot(key.dir[0], key.dir[1]);
      if (h > 1e-4) w *= C.beside + (1 - C.beside) * smooth(0.97, 0.8, (b.dir[0] * key.dir[0] + b.dir[1] * key.dir[1]) / h);
    } else w = clamp((own / total) * 1.7, C.least, C.most);
    return Math.min(1, w * k0);
  });
}

// What a shadow takes of the turf's finished color on top of gxCross.
// gxCross reaches only the extra banks' light, which leaves the rest,
// and the sheen of wet grass, untouched. Scaled by how much light lies
// outside the extra banks (about 0.46 in the clear night look).
export function crossOver(rig, key, C = CROSS) {
  const total = rig.banks.reduce((s, b) => s + luma(b.color) * Math.max(b.dir[2], 0.05), 0);
  const rest = key.light + key.ambient, outside = rest / Math.max(rest + total, 1e-4);
  const k = C.over + C.wet * clamp(key.wet || 0, 0, 1) + C.snow * clamp(key.snow || 0, 0, 1);
  return Math.min(0.4, k * clamp(outside / 0.46, 0, 1.4) * clamp(key.shadow / 0.85, 0.5, 1.2) * rig.floods.shadows);
}

const built = new WeakMap();
const READS = /\b(tFloods|gxFloods|gxCross)\s*\(/;

// More for a floodlit build (see `extend` in lighting.js): tells the
// shadows about the key light and where the players' skeletons hang, and
// deepens them on turf that lights itself.
export function crossExt({ scene, look, rig, dir, sunCol, skyAvg }) {
  const cross = built.get(rig);
  if (!cross) return null;
  const wx = look.weather || {};
  const key = {
    dir: dir.toArray(), shadow: rig.shadow,
    light: luma(sunCol.toArray()) * Math.max(dir.z, 0.05) * rig.key.field,
    // The captured bowl gives back about twice what the open sky does.
    ambient: luma(skyAvg.toArray()) * (look.env ?? 1) * rig.ambient.field * Math.PI * 2,
    wet: +wx.wet || 0, snow: +wx.snow || 0,
  };
  cross.tune(key, scene);
  const over = crossOver(rig, key);
  return {
    frame: (fr) => { if (fr && fr.cut) cross.cut(); },
    // Turf drops `key` and `lit`, so this goes over its finished color.
    // It reuses what the turf's own read of gxFloods found.
    post: (o, role) => {
      if (role !== "field" || !o.ownFloods || o.body === undefined || over < 0.005) return "";
      const early = !READS.test(o.body) && READS.test(`${o.vMain || ""}${o.atVertex || ""}`);
      return `outgoingLight *= 1.0 - ${glf(over)} * ${early ? "gxCross(vGxW.xy)" : "gxCrossSeen"};`;
    },
  };
}

// For a field that lights itself and knows nothing of the rig: the pool
// and the cross shadows go over its finished color.
export function fieldPost(rig, o, share) {
  if (!rig.apply || o.ownFloods || o.body === undefined) return "";
  const parts = [];
  if (rig.pool > 0) parts.push(`outgoingLight *= mix(1.0, gxPool(vGxW.xy), 0.8);`);
  if (rig.floods.shadows > 0 && share > 0) parts.push(`outgoingLight *= 1.0 - ${glf((0.8 * share) / (1 + share))} * gxCross(vGxW.xy);`);
  return parts.join("\n");
}

// Limbs as [from, to, radius at from, radius at to].
const LIMBS = [
  [CHEST, HEAD, 0.1, 0.14],
  [HEAD, HEAD, 0.17, 0.17],
  [SHOULDER, SHOULDER + 3, 0.14, 0.14],
  [HIP, SHOULDER, 0.12, 0.14],
  [HIP + 4, SHOULDER + 3, 0.12, 0.14],
  [PELVIS, NECK, 0.17, 0.16],
];
for (const s of [0, 1]) {
  const l = s * 4, a = s * 3;
  LIMBS.push([HIP + l, KNEE + l, 0.125, 0.09], [KNEE + l, ANKLE + l, 0.09, 0.07], [ANKLE + l, TOE + l, 0.065, 0.06],
    [SHOULDER + a, ELBOW + a, 0.085, 0.068], [ELBOW + a, HAND + a, 0.065, 0.055]);
}
// With more bodies than the map's buffer holds, these are left out.
const FEWER = LIMBS.filter(([a]) => a !== ELBOW && a !== ELBOW + 3 && a !== HEAD);
// How high a planted foot's joints stand.
const REST = new Float32Array(18);
REST[ANKLE] = REST[ANKLE + 4] = 0.11; REST[TOE] = REST[TOE + 4] = 0.06;

// Sizes the map's sides step through, in yards.
const SIZES = [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 200];

// One axis of the box. It stays put while everyone fits, moves in whole
// texels, and changes size only with room to spare.
function axis(RES) {
  const MARGIN = 4 / RES; // texels kept clear at the edges
  let lo = 0, size = 0;
  return {
    fit(a, b, fresh) {
      const need = (b - a) / (1 - 2 * MARGIN);
      if (size && !fresh && a >= lo + size * MARGIN && b <= lo + size * (1 - MARGIN) && need > size * 0.55) return [lo, size];
      if (!size || fresh || need > size || need < size * 0.55) size = SIZES.find((s) => s >= need * 1.12) || SIZES[SIZES.length - 1];
      const texel = size / RES;
      lo = Math.round(((a + b - size) / 2) / texel) * texel;
      return [lo, size];
    },
    get size() { return size; },
  };
}

// Soft shadows of the extra banks, laid on the ground from each player's
// limbs, one bank to a channel of a map fitted around everyone drawn.
export function createCross(renderer, rig, RES = FULL_RES) {
  const key = RES === FULL_RES ? "cross" : `cross${RES}`;
  const target = new THREE.WebGLRenderTarget(RES, RES, { format: THREE.RGBAFormat, depthBuffer: false, generateMipmaps: false });
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const attr = (name) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; };
  const attrs = ["aA", "aB", "aC", "aD"].map(attr), [A, B, C, D] = attrs.map((a) => a.array);
  const box = new THREE.Vector4(0, 0, 1 / 40, 1 / 40);
  const mat = shared(renderer, key, () => new THREE.ShaderMaterial({
    uniforms: { uBox: { value: null } },
    side: THREE.DoubleSide, forceSinglePass: true, depthTest: false, depthWrite: false, transparent: true,
    blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendEquationAlpha: THREE.MaxEquation, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
    // Strokes are shaped in the plane facing the bank, so they stretch
    // along the throw. aA: both ends there. aB: radius and penumbra at
    // each end. aC: strength at each end, channel. aD: the throw's
    // bearing and the sine of the bank's height.
    vertexShader: `attribute vec4 aA, aB, aC, aD; uniform vec4 uBox; varying vec3 vP; varying vec4 vR; varying vec2 vW; varying vec4 vM;
      void main(){
        vec2 d = aA.zw - aA.xy; float l = length(d); vec2 u = l > 1e-4 ? d / l : vec2(1.0, 0.0);
        float r0 = aB.x + aB.z, r1 = aB.y + aB.w;
        float x = mix(-r0, l + r1, position.x), y = position.y * max(r0, r1);
        vec2 q = aA.xy + u * x + vec2(-u.y, u.x) * y;
        vec2 p = vec2(-aD.y, aD.x) * q.x + aD.xy * (q.y / aD.z);
        vP = vec3(x, y, l); vR = aB; vW = aC.xy;
        vM = vec4(equal(vec4(aC.z), vec4(0.0, 1.0, 2.0, 3.0)));
        gl_Position = vec4((p - uBox.xy) * uBox.zw * 2.0 - 1.0, 0.0, 1.0);
      }`,
    fragmentShader: `varying vec3 vP; varying vec4 vR; varying vec2 vW; varying vec4 vM;
      void main(){
        float t = clamp(vP.x / max(vP.z, 1e-4), 0.0, 1.0);
        vec2 m = mix(vR.xz, vR.yw, t);
        float d = length(vec2(vP.x - t * vP.z, vP.y));
        float c = 1.0 - smoothstep(max(m.x - m.y, m.x * ${glf(CROSS.hold)}), m.x + m.y, d);
        vec2 e = min(gl_FragCoord.xy, ${glf(RES)} - gl_FragCoord.xy);
        gl_FragColor = vM * (c * mix(vW.x, vW.y, t) * step(2.0, min(e.x, e.y)));
      }`,
  }));
  const mesh = new THREE.Mesh(g, mat), scene = new THREE.Scene(), cam = new THREE.Camera();
  mesh.frustumCulled = false;
  scene.add(mesh);

  let banks = rig.banks.map((b) => ({ b, ch: 0, w: 0, hx: 1, hy: 0, s: 1, tx: 0, ty: 0 }));
  const aim = (L, x, y, z) => {
    const h = Math.hypot(x, y), s = clamp(1 / Math.hypot(1, (h / Math.max(z, 1e-3)) * CROSS.reach), 0.35, 1);
    L.hx = h > 1e-4 ? -x / h : 1; L.hy = h > 1e-4 ? -y / h : 0; L.s = s;
    const run = Math.sqrt(1 - s * s) / s;
    L.tx = L.hx * run; L.ty = L.hy * run;
  };
  for (const L of banks) aim(L, ...L.b.dir);
  const all = banks;
  const weigh = (key) => {
    crossWeights(rig, key).forEach((w, i) => (all[i].w = w));
    // One channel each: past four banks the strongest cast.
    banks = all.filter((L) => L.w > 0.004);
    if (banks.length > 4) banks = [...banks].sort((p, q) => q.w - p.w).slice(0, 4);
    banks.forEach((L, i) => (L.ch = i));
  };
  weigh(null);

  const bodies = createBodies(), P = bodies.pts, Z = new Float32Array(18);
  const ax = axis(RES), ay = axis(RES);
  let world = null, fresh = true;
  const clear = new THREE.Color();
  const { base, fade, girth } = CROSS, spread = CROSS.spread * clamp(Math.sqrt((rig.softness || 1.2) / 1.2), 0.7, 1.8);

  const api = {
    texture: target.texture, box,
    tune(key, where) { world = where || null; weigh(key); },
    cut() { fresh = true; },
    // `then`: the target to leave bound afterwards.
    draw(items, scale = 1, then) {
      let n = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      const count = bodies.gather(items, scale, world);
      // No edge finer than the map can hold.
      const floor = (Math.max(ax.size || 48, ay.size || 32) / RES) * 0.8;
      const limbs = count * banks.length * LIMBS.length > MAX ? FEWER : LIMBS;
      for (let i = 0; i < count && n + banks.length * limbs.length <= MAX; i++) {
        const o = i * bodies.stride, k = bodies.size[i];
        // A planted foot throws from the ground.
        for (let j = 0; j < 18; j++) Z[j] = Math.max(P[o + j * 3 + 2] - REST[j] * k, 0);
        for (const L of banks) {
          if (L.b.placed) aim(L, L.b.at[0] - P[o], L.b.at[1] - P[o + 1], L.b.at[2]);
          const hx = L.hx, hy = L.hy, s = L.s, tx = L.tx, ty = L.ty, far = 1 / (s * k);
          for (let j = 0; j < limbs.length; j++) {
            const M = limbs[j], ia = M[0], ib = M[1], a = o + ia * 3, b = o + ib * 3, za = Z[ia], zb = Z[ib];
            const gx0 = P[a] + tx * za, gy0 = P[a + 1] + ty * za, gx1 = P[b] + tx * zb, gy1 = P[b + 1] + ty * zb;
            const da = za * far, db = zb * far;
            const pa = Math.max((base + spread * da) * k, floor), pb = Math.max((base + spread * db) * k, floor);
            const Ra = M[2] * girth * k, Rb = M[3] * girth * k;
            const e = n++ * 4;
            A[e] = gy0 * hx - gx0 * hy; A[e + 1] = (gx0 * hx + gy0 * hy) * s;
            A[e + 2] = gy1 * hx - gx1 * hy; A[e + 3] = (gx1 * hx + gy1 * hy) * s;
            B[e] = Ra; B[e + 1] = Rb; B[e + 2] = pa; B[e + 3] = pb;
            C[e] = L.w / (1 + fade * da); C[e + 1] = L.w / (1 + fade * db); C[e + 2] = L.ch;
            D[e] = hx; D[e + 1] = hy; D[e + 2] = s;
            const r = Math.max(Ra + pa, Rb + pb) / s;
            x0 = Math.min(x0, gx0 - r, gx1 - r); x1 = Math.max(x1, gx0 + r, gx1 + r);
            y0 = Math.min(y0, gy0 - r, gy1 - r); y1 = Math.max(y1, gy0 + r, gy1 + r);
          }
        }
      }
      if (n) {
        const [bx, sx] = ax.fit(x0, x1, fresh), [by, sy] = ay.fit(y0, y1, fresh);
        box.set(bx, by, 1 / sx, 1 / sy);
        fresh = false;
      }
      g.instanceCount = n;
      if (n) for (const a of attrs) { a.clearUpdateRanges(); a.addUpdateRange(0, n * 4); a.needsUpdate = true; }
      const was = then || renderer.getRenderTarget(), auto = renderer.autoClear, alpha = renderer.getClearAlpha();
      renderer.getClearColor(clear);
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, false, false);
      if (n) { mat.uniforms.uBox.value = box; renderer.autoClear = false; renderer.render(scene, cam); }
      renderer.setClearColor(clear, alpha);
      renderer.autoClear = auto;
      renderer.setRenderTarget(was);
      return n;
    },
    warm() { warmUp(renderer, scene, cam); },
    dispose() { built.delete(rig); target.dispose(); g.dispose(); unshare(renderer, key, mat); },
  };
  built.set(rig, api);
  return api;
}
