// Cross shadows: the soft shadows players throw away from each extra bank
// of floodlights.
import { THREE } from "./shared.js";
import { shared, unshare, warmUp } from "./lighting-warm.js";

const glf = (v) => { const r = +(+v).toFixed(5); return Number.isInteger(r) ? r.toFixed(1) : String(r); };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

export const crossUniforms = (rig) => ({ uGxRCross: { value: null }, uGxRBox: { value: new THREE.Vector4(0, 0, 1, 1) } });

// gxCross(p): how much of the extra banks' light is blocked at a point on
// the ground. `cross` names the sampler that holds the map.
export const crossGlsl = (rig, cross) => `${cross === "uGxRCross" ? "uniform sampler2D uGxRCross;" : ""}
uniform vec4 uGxRBox;${rig.bridge ? "\nuniform vec4 uGxRShare;" : ""}
float gxCross(vec2 p) {
  vec2 uv = (p - uGxRBox.xy) * uGxRBox.zw, e = min(uv, 1.0 - uv);
  return ${rig.bridge ? `dot(textureLod(${cross}, uv, 0.0), uGxRShare)` : `textureLod(${cross}, uv, 0.0).r`} * smoothstep(0.0, 0.03, min(e.x, e.y));
}`;
// The share of the banks' light left at `w`, inside gxFloods().
export const crossKeep = (rig) => "(1.0 - gxCross(w.xy) * (1.0 - smoothstep(0.1, 0.8, w.z)))";

// More for a floodlit build (see `extend` in lighting.js).
export function crossExt(ctx) {
  return null;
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

// Soft shadows of the extra banks, laid on the ground from each player's
// limbs into one channel of a map fitted around everyone drawn.
export function createCross(renderer, rig) {
  const MAX = 2400, RES = 1024;
  const each = rig.banks.map((b) => luma(b.color) * Math.max(b.dir[2], 0.05)), total = each.reduce((s, v) => s + v, 0) || 1;
  // One bank's shadow also dims the others a little, so each one reads.
  const k0 = rig.floods.shadows;
  const list = rig.banks.map((b, i) => ({ x: -b.dir[0] / Math.max(b.dir[2], 0.2), y: -b.dir[1] / Math.max(b.dir[2], 0.2), w: Math.min(0.9, (each[i] / total) * k0 + (1 - each[i] / total) * 0.4 * k0) }));
  const target = new THREE.WebGLRenderTarget(RES, RES, { format: THREE.RGBAFormat, depthBuffer: false, generateMipmaps: false });
  const A = new Float32Array(MAX * 4), B = new Float32Array(MAX * 4);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const aA = new THREE.InstancedBufferAttribute(A, 4).setUsage(THREE.DynamicDrawUsage), aB = new THREE.InstancedBufferAttribute(B, 4).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute("aA", aA); g.setAttribute("aB", aB);
  const box = new THREE.Vector4(0, 0, 1 / 40, 1 / 40);
  const mat = shared(renderer, "cross", () => new THREE.ShaderMaterial({
    uniforms: { uBox: { value: null } },
    side: THREE.DoubleSide, forceSinglePass: true, depthTest: false, depthWrite: false, transparent: true,
    blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendEquationAlpha: THREE.MaxEquation, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
    vertexShader: `attribute vec4 aA, aB; uniform vec4 uBox; varying vec3 vP; varying vec4 vR;
      void main(){
        vec2 d = aA.zw - aA.xy; float l = length(d); vec2 u = l > 1e-4 ? d / l : vec2(1.0, 0.0);
        float R = max(aB.x, aB.y), x = mix(-R, l + R, position.x), y = position.y * R;
        vec2 p = aA.xy + u * x + vec2(-u.y, u.x) * y;
        vP = vec3(x, y, l); vR = aB;
        gl_Position = vec4((p - uBox.xy) * uBox.zw * 2.0 - 1.0, 0.0, 1.0);
      }`,
    fragmentShader: `varying vec3 vP; varying vec4 vR;
      void main(){
        float t = clamp(vP.x / max(vP.z, 1e-4), 0.0, 1.0);
        float r = mix(vR.x, vR.y, t), q = length(vec2(vP.x - t * vP.z, vP.y)) / r;
        gl_FragColor = vec4((1.0 - smoothstep(0.5, 1.0, q)) * mix(vR.z, vR.w, t));
      }`,
  }));
  const mesh = new THREE.Mesh(g, mat), scene = new THREE.Scene(), cam = new THREE.Camera();
  mesh.frustumCulled = false;
  scene.add(mesh);
  let n = 0;
  const stroke = (L, a, b, ra, rb, k) => {
    if (n >= MAX || !a || !b) return;
    const za = Math.max(a[2], 0), zb = Math.max(b[2], 0), o = n++ * 4;
    A[o] = a[0] + L.x * za; A[o + 1] = a[1] + L.y * za; A[o + 2] = b[0] + L.x * zb; A[o + 3] = b[1] + L.y * zb;
    B[o] = (ra * 1.35 + 0.1 * za) * k + 0.03; B[o + 1] = (rb * 1.35 + 0.1 * zb) * k + 0.03;
    B[o + 2] = L.w / (1 + 0.1 * za); B[o + 3] = L.w / (1 + 0.1 * zb);
  };
  const top = [0, 0, 0], foot = [0, 0, 0], clear = new THREE.Color();
  const shown = (it) => it && !it.hideBody;
  return {
    texture: target.texture, box,
    // `then`: the target to leave bound afterwards.
    draw(items, scale = 1, then) {
      n = 0;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const it of items || []) {
        if (!shown(it)) continue;
        const x = it.J ? it.J.pelvis[0] : it.x, y = it.J ? it.J.pelvis[1] : it.y;
        if (!Number.isFinite(x + y)) continue;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        const J = it.J;
        if (!J) {
          foot[0] = top[0] = x; foot[1] = top[1] = y; top[2] = 1.8 * scale;
          for (const L of list) stroke(L, foot, top, 0.16, 0.2, scale);
          continue;
        }
        const k = J.k || scale;
        for (const L of list) {
          stroke(L, J.pelvis, J.chest, 0.2, 0.26, k);
          stroke(L, J.neck, J.head, 0.13, 0.15, k);
          if (J.arms && J.arms.length > 1) stroke(L, J.arms[0].sh, J.arms[1].sh, 0.14, 0.14, k);
          for (const l of J.legs || []) { stroke(L, l.hip, l.knee, 0.11, 0.08, k); stroke(L, l.knee, l.ankle, 0.08, 0.06, k); }
          for (const a of J.arms || []) {
            if (a.elbow) { stroke(L, a.sh, a.elbow, 0.075, 0.06, k); stroke(L, a.elbow, a.hand, 0.06, 0.05, k); } else stroke(L, a.sh, a.hand, 0.07, 0.05, k);
          }
        }
      }
      if (n) {
        const pad = 6 * scale, span = clamp(Math.ceil((Math.max(x1 - x0, y1 - y0) + 2 * pad) / 8) * 8, 40, 160);
        const texel = span / RES, snap = (v) => Math.round(v / texel) * texel;
        box.set(snap((x0 + x1 - span) / 2), snap((y0 + y1 - span) / 2), 1 / span, 1 / span);
      }
      g.instanceCount = n;
      if (n) for (const a of [aA, aB]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * 4); a.needsUpdate = true; }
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
    dispose() { target.dispose(); g.dispose(); unshare(renderer, "cross", mat); },
  };
}
