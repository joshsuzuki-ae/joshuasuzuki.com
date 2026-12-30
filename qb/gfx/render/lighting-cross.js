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
  depth: 1.8,    // darkness of one bank's shadow against the key light's own
  even: 0.6,     // how far weaker banks are brought up to the strongest
  least: 0.45, most: 0.88, // bounds on one bank's share in gxCross
  beside: 0.5,   // what is left of a bank that hangs beside the key light
  wet: 1.1, snow: 0.85, // depth on wet grass and on snow
  base: 0.02,    // half width of the penumbra at the ground
  spread: 0.055, // and what each yard from the blocker adds
  fade: 0.1,     // strength lost per yard from the blocker
  girth: 1.25,   // limbs a little fuller than life, so they read from afar
  reach: 1.15,   // shadows thrown a little long, so the fan opens up
  hold: 0.55,    // share of a limb's radius the penumbra never eats into
};

// Where several banks' shadows cross, the others add this share of
// theirs to the darkest, up to MOST.
const PILE = 0.25, MOST = 0.95;
const RES = 1024, MAX = 1600;

export const crossUniforms = (rig) => ({ uGxRCross: { value: null }, uGxRBox: { value: new THREE.Vector4(0, 0, 1, 1) } });

// gxCross(p): how much of the extra banks' light is blocked at a point on
// the ground, 0 in the open. Each channel of the map holds one bank's
// share; where shadows cross, the darkest counts in full and the others
// in part.
// `cross` names the sampler that holds the map.
export const crossGlsl = (rig, cross) => `${cross === "uGxRCross" ? "uniform sampler2D uGxRCross;" : ""}
uniform vec4 uGxRBox;${rig.bridge ? "\nuniform vec4 uGxRShare;" : ""}
float gxCross(vec2 p) {
  vec2 uv = (p - uGxRBox.xy) * uGxRBox.zw;
${rig.bridge ? `  vec2 e = min(uv, 1.0 - uv);
  return dot(textureLod(${cross}, uv, 0.0), uGxRShare) * smoothstep(0.0, 0.03, min(e.x, e.y));` : `  vec4 c = textureLod(${cross}, uv, 0.0);
  float m = max(max(c.x, c.y), max(c.z, c.w));
  return min(m * ${glf(1 - PILE)} + dot(c, vec4(${glf(PILE)})), ${glf(MOST)});`}
}`;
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
      const dark = ((key.light * key.shadow) / all) * C.depth * (key.gain || 1) * (own / mean);
      w = clamp((dark * all) / total, C.least, C.most);
      const h = Math.hypot(b.dir[0], b.dir[1]) * Math.hypot(key.dir[0], key.dir[1]);
      if (h > 1e-4) w *= C.beside + (1 - C.beside) * smooth(0.97, 0.8, (b.dir[0] * key.dir[0] + b.dir[1] * key.dir[1]) / h);
    } else w = clamp((own / total) * 1.7, C.least, C.most);
    return Math.min(1, w * k0);
  });
}

const built = new WeakMap();

// More for a floodlit build (see `extend` in lighting.js): tells the
// shadows about the key light and where the players' skeletons hang.
export function crossExt({ scene, look, rig, dir, sunCol, skyAvg }) {
  const cross = built.get(rig);
  if (!cross) return null;
  const wx = look.weather || {};
  const arr = (v) => (v.toArray ? v.toArray() : v);
  cross.tune({
    dir: arr(dir), shadow: rig.shadow,
    light: luma(arr(sunCol)) * Math.max(dir.z, 0.05) * rig.key.field,
    // The captured bowl gives back about twice what the open sky does.
    ambient: luma(arr(skyAvg)) * (look.env ?? 1) * rig.ambient.field * Math.PI * 2,
    wet: wx.wet || 0, snow: wx.snow || 0,
  }, scene);
  return { frame(fr, camera, ctx) { cross.see(fr, ctx); } };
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
const FOOT = new Set([ANKLE, ANKLE + 4, TOE, TOE + 4]);

// Sizes the map's sides step through, in yards.
const SIZES = [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 200];
const MARGIN = 4 / RES; // texels kept clear at the edges

// One axis of the box. It stays put while everyone fits, moves in whole
// texels, and changes size only with room to spare.
function axis() {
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
export function createCross(renderer, rig) {
  const target = new THREE.WebGLRenderTarget(RES, RES, { format: THREE.RGBAFormat, depthBuffer: false, generateMipmaps: false });
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const attr = (name) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; };
  const attrs = ["aA", "aB", "aC", "aD"].map(attr), [A, B, C, D] = attrs.map((a) => a.array);
  const box = new THREE.Vector4(0, 0, 1 / 40, 1 / 40);
  const mat = shared(renderer, "cross", () => new THREE.ShaderMaterial({
    uniforms: { uBox: { value: null }, uHold: { value: 0 } },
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
    fragmentShader: `uniform float uHold; varying vec3 vP; varying vec4 vR; varying vec2 vW; varying vec4 vM;
      void main(){
        float t = clamp(vP.x / max(vP.z, 1e-4), 0.0, 1.0);
        vec2 m = mix(vR.xz, vR.yw, t);
        float d = length(vec2(vP.x - t * vP.z, vP.y));
        float c = 1.0 - smoothstep(max(m.x - m.y, m.x * uHold), m.x + m.y, d);
        gl_FragColor = vM * (c * mix(vW.x, vW.y, t));
      }`,
  }));
  const mesh = new THREE.Mesh(g, mat), scene = new THREE.Scene(), cam = new THREE.Camera();
  mesh.frustumCulled = false;
  scene.add(mesh);

  const banks = rig.banks.map((b, i) => ({ b, ch: i % 4, w: 0, hx: 1, hy: 0, s: 1, tx: 0, ty: 0 }));
  const aim = (L, x, y, z) => {
    const h = Math.hypot(x, y), run0 = (h / Math.max(z, 1e-3)) * CROSS.reach, s = clamp(1 / Math.hypot(1, run0), 0.35, 1);
    L.hx = h > 1e-4 ? -x / h : 1; L.hy = h > 1e-4 ? -y / h : 0; L.s = s;
    const run = Math.sqrt(1 - s * s) / s;
    L.tx = L.hx * run; L.ty = L.hy * run;
  };
  for (const L of banks) aim(L, ...L.b.dir);

  const bodies = createBodies(), P = bodies.pts;
  const ax = axis(), ay = axis();
  let key = null, world = null, fresh = true, level = 0;
  const weigh = () => {
    const gain = key ? 1 + (CROSS.wet - 1) * key.wet + (CROSS.snow - 1) * key.snow : 1;
    crossWeights(rig, key && { ...key, gain }).forEach((w, i) => (banks[i].w = w));
    for (const L of banks) aim(L, ...L.b.dir);
  };
  weigh();

  let n = 0, x0, y0, x1, y1;
  const clear = new THREE.Color();
  const soft = clamp(Math.sqrt((rig.softness || 1.2) / 1.2), 0.7, 1.8);

  // Height a joint throws from: a planted foot starts at the ground.
  const lift = (i, z, k) => {
    if (!FOOT.has(i)) return Math.max(z, 0);
    const rest = (i === ANKLE || i === ANKLE + 4 ? 0.11 : 0.06) * k;
    return Math.max(z - rest, 0);
  };

  const api = {
    texture: target.texture, box,
    tune(k, where) { key = k; world = where || null; weigh(); },
    retune: weigh,
    see(fr, ctx) { if (fr && fr.cut) fresh = true; level = (ctx && ctx.level) || 0; },
    // `then`: the target to leave bound afterwards.
    draw(items, scale = 1, then) {
      n = 0;
      x0 = y0 = Infinity; x1 = y1 = -Infinity;
      const count = bodies.gather(items, scale, world);
      const { base, spread, fade, girth } = CROSS;
      // No edge finer than the map can hold.
      const fine = Math.max(ax.size || 48, ay.size || 32) / RES;
      const many = count * banks.length * LIMBS.length > MAX;
      for (let i = 0; i < count; i++) {
        const o = i * bodies.stride, k = bodies.size[i];
        for (const L of banks) {
          if (L.w <= 0.004) continue;
          if (L.b.placed) aim(L, L.b.at[0] - P[o], L.b.at[1] - P[o + 1], L.b.at[2]);
          const qx = -L.hy, qy = L.hx, floor = fine * 0.8;
          for (let j = 0; j < LIMBS.length; j++) {
            if (n >= MAX) break;
            const [ia, ib, ra, rb] = LIMBS[j];
            if (many && (ia === ELBOW || ia === ELBOW + 3 || ia === HEAD)) continue;
            const a = o + ia * 3, b = o + ib * 3;
            const za = lift(ia, P[a + 2], k), zb = lift(ib, P[b + 2], k);
            const gx0 = P[a] + L.tx * za, gy0 = P[a + 1] + L.ty * za, gx1 = P[b] + L.tx * zb, gy1 = P[b + 1] + L.ty * zb;
            const da = za / L.s / k, db = zb / L.s / k;
            const pa = Math.max((base + spread * soft * da) * k, floor), pb = Math.max((base + spread * soft * db) * k, floor);
            const Ra = ra * girth * k, Rb = rb * girth * k;
            const e = n++ * 4;
            A[e] = gx0 * qx + gy0 * qy; A[e + 1] = (gx0 * L.hx + gy0 * L.hy) * L.s;
            A[e + 2] = gx1 * qx + gy1 * qy; A[e + 3] = (gx1 * L.hx + gy1 * L.hy) * L.s;
            B[e] = Ra; B[e + 1] = Rb; B[e + 2] = pa; B[e + 3] = pb;
            C[e] = L.w / (1 + fade * da); C[e + 1] = L.w / (1 + fade * db); C[e + 2] = L.ch;
            D[e] = L.hx; D[e + 1] = L.hy; D[e + 2] = L.s;
            const r = Math.max(Ra + pa, Rb + pb) / L.s;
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
      if (n) { mat.uniforms.uBox.value = box; mat.uniforms.uHold.value = CROSS.hold; renderer.autoClear = false; renderer.render(scene, cam); }
      renderer.setClearColor(clear, alpha);
      renderer.autoClear = auto;
      renderer.setRenderTarget(was);
      return n;
    },
    warm() { warmUp(renderer, scene, cam); },
    dispose() { built.delete(rig); target.dispose(); g.dispose(); unshare(renderer, "cross", mat); },
  };
  built.set(rig, api);
  return api;
}
