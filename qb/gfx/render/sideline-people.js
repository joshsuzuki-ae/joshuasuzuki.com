// The people along the sideline. Each figure was posed and frozen ahead
// of time (assets/sideline/people.bin) with a material slot and baked
// shading per vertex; here they are placed and dressed.
import { THREE } from "./shared.js";

// Slots, in the order the bake wrote them.
const SLOT = { skin: 0, top: 1, pants: 2, hair: 3, shoes: 4, hat: 5, white: 6, dark: 7, top2: 8, trim: 10, socks: 12, helmet: 13, stripe: 14, mask: 15, sleeve: 16, glove: 17 };
const ROUGH = [0.6, 0.85, 0.75, 0.7, 0.55, 0.8, 0.5, 0.45, 0.85, 0.85, 0.85, 0.7, 0.9, 0.28, 0.28, 0.35, 0.8, 0.6];
const FIXED = { 6: [0.62, 0.62, 0.6], 7: [0.02, 0.02, 0.024] };

export async function loadSidelineAssets() {
  const r = await fetch(new URL(`./assets/sideline/people.bin`, import.meta.url).href);
  if (!r.ok) throw new Error(`could not load sideline people: ${r.status}`);
  const buf = await r.arrayBuffer(), dv = new DataView(buf), n = dv.getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  const at = 4 + n, V = head.nv;
  const pos = new Float32Array(V * 3), nor = new Float32Array(V * 3), slot = new Uint8Array(V), shade = new Float32Array(V);
  for (let i = 0; i < V; i++) {
    const o = at + i * 12;
    for (let k = 0; k < 3; k++) { pos[i * 3 + k] = dv.getInt16(o + k * 2, true) / 8000; nor[i * 3 + k] = dv.getInt8(o + 6 + k) / 127; }
    slot[i] = dv.getUint8(o + 9); shade[i] = dv.getUint8(o + 10) / 180;
  }
  return { figs: head.figs, pos, nor, slot, shade, idx: new Uint16Array(buf.slice(at + V * 12, at + V * 12 + head.ni * 2)) };
}

// One geometry for a list of [{ fig, x, y, z, yaw, k, colors }].
export function peopleGeometry(data, list) {
  let nv = 0, ni = 0;
  for (const p of list) { const f = data.figs[p.fig]; nv += f[1]; ni += f[3]; }
  const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), C = new Float32Array(nv * 3), F = new Float32Array(nv * 4), I = new Uint32Array(ni);
  let v = 0, t = 0;
  for (const p of list) {
    const [v0, vc, i0, ic] = data.figs[p.fig], c = Math.cos(p.yaw), s = Math.sin(p.yaw), k = p.k || 1, z0 = p.z || 0;
    const pal = [];
    for (const key in p.colors) pal[SLOT[key]] = p.colors[key];
    for (let i = v0; i < v0 + vc; i++, v++) {
      const a = i * 3, b = v * 3, x = data.pos[a] * k, y = data.pos[a + 1] * k, z = data.pos[a + 2] * k + z0;
      P[b] = p.x + c * x - s * y; P[b + 1] = p.y + s * x + c * y; P[b + 2] = z;
      N[b] = c * data.nor[a] - s * data.nor[a + 1]; N[b + 1] = s * data.nor[a] + c * data.nor[a + 1]; N[b + 2] = data.nor[a + 2];
      const sl = data.slot[i], col = pal[sl] || FIXED[sl] || pal[1], sh = data.shade[i];
      // Half of the baked shading darkens the albedo so it also holds in sun.
      const g = 0.55 + 0.45 * Math.min(1, sh);
      C[b] = col[0] * g; C[b + 1] = col[1] * g; C[b + 2] = col[2] * g;
      F[v * 4] = Math.min(1, sh) * (0.7 + 0.3 * Math.min(1, Math.max(0, z / 0.8))); F[v * 4 + 1] = ROUGH[sl];
    }
    for (let i = 0; i < ic; i++) I[t++] = v - vc + data.idx[i0 + i];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  g.setAttribute("color", new THREE.BufferAttribute(C, 3));
  g.setAttribute("aFin", new THREE.BufferAttribute(F, 4));
  g.setIndex(new THREE.BufferAttribute(I, 1));
  g.computeBoundingSphere();
  return g;
}

export const peopleMaterial = (light) => light.std({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }, {
  tag: "sideline-people",
  vPars: "attribute vec4 aFin; varying vec2 vFin;", vMain: "vFin = aFin.xy;",
  fPars: "varying vec2 vFin;", surface: "gxAo = vFin.x; roughnessFactor = vFin.y;",
});
