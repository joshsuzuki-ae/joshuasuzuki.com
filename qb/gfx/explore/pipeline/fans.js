// GPU-instanced skinned spectators. They take the same seats, clothes and
// poses as the prototype's cards, skinned in the vertex shader from baked
// bone loops. On WebGPU a compute pass culls them and fills two indirect
// draws; anyone beyond `reach` stays a card.
import * as THREE from "./gpu.js";
import {
  Fn, If, vec2, vec3, vec4, ivec2, float, int, uint, uniform, uniformArray, attribute, attributeArray, storage, varying, textureLoad,
  mix, max, pow, dot, length, abs, sin, cos, floor, fract, clamp, smoothstep, normalize, instanceIndex, atomicAdd, atomicStore,
  cameraPosition, positionGeometry, normalGeometry, positionLocal, positionPrevious, renderGroup,
} from "./tsl.js";
import { adoptCards } from "./cards.js";

export async function loadFans() {
  const buf = await (await fetch(new URL("./assets/fans.bin", import.meta.url))).arrayBuffer();
  const n = new DataView(buf).getUint32(0, true);
  return { head: JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))), buf, at: 4 + n };
}

// `reach`: yards out to which bodies replace cards. `near`: where the
// detailed body gives way to the coarse one. WebGL 2 always culls on the CPU.
export function createFans({ renderer, light, cards, fans, dither = false, reach = 90, near = 30, cull: how = "gpu" }) {
  const { head, buf, at } = fans, NB = head.bones, F = head.frames;
  const tex = new THREE.DataTexture(new Uint16Array(buf, at + head.anim, NB * 12 * F * head.clips), NB * 3, F * head.clips, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;

  const g = cards.mesh.geometry.attributes, N = cards.count;
  const A = g.iA.array, B = g.iB.array;
  const time = uniform(0).setGroup(renderGroup), cheer = uniform(0).setGroup(renderGroup);
  const gpuCull = how === "gpu" && !!renderer.backend.isWebGPUBackend;
  const root = new THREE.Group();
  const view = uniform(new THREE.Vector3()), planes = uniformArray(Array.from({ length: 6 }, () => new THREE.Vector4()));

  // ---- Who is drawn as what
  let cull, slotOf, hideCard;
  let args, kinds;
  if (gpuCull) {
    const where = attributeArray(A.slice(), "vec4").toReadOnly();
    const lists = [attributeArray(N, "uint"), attributeArray(N, "uint")];
    kinds = attributeArray(N, "uint");
    const init = new Uint32Array(10);
    head.lods.forEach((l, i) => (init[i * 5] = l.indices));
    args = new THREE.IndirectStorageBufferAttribute(init, 1);
    const count = storage(args, "uint").toAtomic();
    const reset = Fn(() => { atomicStore(count.element(1), uint(0)); atomicStore(count.element(6), uint(0)); })().compute(1);
    const sort = Fn(() => {
      const p = where.element(instanceIndex).xyz.add(vec3(0, 0, 1)).toVar();
      const d = length(p.sub(view)).toVar();
      const kind = uint(0).toVar();
      If(d.lessThan(reach), () => {
        kind.assign(1);
        let seen = null;
        for (let i = 0; i < 6; i++) { const q = planes.element(i); const s = dot(q.xyz, p).add(q.w).greaterThan(-2); seen = seen ? seen.and(s) : s; }
        If(seen, () => {
          If(d.lessThan(near), () => { lists[0].element(atomicAdd(count.element(1), uint(1))).assign(instanceIndex); })
            .Else(() => { lists[1].element(atomicAdd(count.element(6), uint(1))).assign(instanceIndex); });
        });
      });
      kinds.element(instanceIndex).assign(kind);
    })().compute(N);
    const ro = lists.map((l) => storage(l.value, "uint").toReadOnly());
    const kr = storage(kinds.value, "uint").toReadOnly();
    slotOf = (i) => ro[i].element(instanceIndex);
    hideCard = kr.element(instanceIndex).equal(1);
    cull = () => renderer.compute([reset, sort]);
  } else hideCard = length(attribute("iA", "vec4").xyz.add(vec3(0, 0, 1)).sub(view)).lessThan(reach);

  // Per-person data for the shader: on WebGPU read through the culled list.
  let data = null;
  const all = new Float32Array(N * 20);
  {
    const S = g.iS.array, P = g.iP.array, K = g.iK.array, O = g.iO.array;
    for (let i = 0; i < N; i++) {
      all.set(A.subarray(i * 4, i * 4 + 4), i * 20); all.set(B.subarray(i * 4, i * 4 + 4), i * 20 + 4);
      all.set(S.subarray(i * 3, i * 3 + 3), i * 20 + 8); all[i * 20 + 11] = O[i];
      all.set(P.subarray(i * 3, i * 3 + 3), i * 20 + 12); all.set(K.subarray(i * 3, i * 3 + 3), i * 20 + 16);
    }
    if (gpuCull) data = attributeArray(all, "vec4").toReadOnly();
  }
  const cpu = [];

  class Body extends THREE.MeshBasicNodeMaterial {
    setupPosition(b) { const r = super.setupPosition(b); positionPrevious.assign(positionLocal); return r; }
  }

  head.lods.forEach((l, li) => {
    const src = new Float32Array(buf, at + l.data, l.verts * 14);
    const ib = new THREE.InterleavedBuffer(src, 14);
    // On the head, hair and shoes' class is worked out per pixel below.
    for (let v = 0; v < l.verts; v++) if (src[v * 14 + 2] > 1.5) src[v * 14 + 12] = 0;
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute("position", new THREE.InterleavedBufferAttribute(ib, 3, 0));
    geo.setAttribute("normal", new THREE.InterleavedBufferAttribute(ib, 3, 3));
    geo.setAttribute("aInf", new THREE.InterleavedBufferAttribute(ib, 4, 6));
    geo.setAttribute("aCls", new THREE.InterleavedBufferAttribute(ib, 4, 10));
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array(buf, at + l.index, l.indices), 1));
    let f;
    if (gpuCull) {
      geo.setIndirect(args, li * 20);
      const base = slotOf(li).mul(5);
      f = (k) => data.element(base.add(k));
    } else {
      const arr = new Float32Array(N * 20);
      cpu.push({ geo, arr, ib: new THREE.InstancedInterleavedBuffer(arr, 20) });
      for (let k = 0; k < 5; k++) geo.setAttribute("f" + k, new THREE.InterleavedBufferAttribute(cpu[li].ib, 4, k * 4));
      cpu[li].ib.setUsage(THREE.DynamicDrawUsage);
      f = (k) => attribute("f" + k, "vec4");
    }
    const a = f(0), b = f(1), s = f(2), pp = f(3), kk = f(4);
    const seed = b.z, inf = attribute("aInf", "vec4"), cls = attribute("aCls", "vec4");
    const up = b.x.notEqual(b.y).and(cheer.greaterThan(seed.mul(0.9).add(0.08)));
    const upF = up.select(float(1), float(0));
    const clip = mix(b.x, b.y, upF);
    const clap = clip.equal(2).or(clip.equal(4));
    const rate = mix(clap.select(float(0.9), float(0.22)), float(1), upF).mul(seed.mul(0.5).add(0.8));
    const fr = fract(time.mul(rate).add(seed.mul(13))).mul(F);
    const f0 = floor(fr), w1 = fract(fr);
    const row0 = int(clip.mul(F).add(f0).add(0.25)), row1 = int(clip.mul(F).add(f0.add(1).mod(F)).add(0.25));
    const boneRow = (bi, r) => { const x = int(bi.add(0.25)).mul(3).add(r); return mix(textureLoad(tex, ivec2(x, row0)), textureLoad(tex, ivec2(x, row1)), w1); };
    // Two influences, blended per row.
    const R = [0, 1, 2].map((r) => boneRow(inf.x, r).mul(inf.z).add(boneRow(inf.y, r).mul(inf.w)));
    const wide = fract(seed.mul(7.13)).mul(0.24).add(0.9);
    const lp = vec4(positionGeometry.mul(vec3(wide, wide, 1)), 1);
    const sp = vec3(...R.map((r) => dot(r, lp)));
    const sn = normalize(vec3(...R.map((r) => dot(r.xyz, normalGeometry))));
    const c = cos(a.w), sn2 = sin(a.w);
    const turn = (v) => vec3(v.x.mul(c).sub(v.y.mul(sn2)), v.x.mul(sn2).add(v.y.mul(c)), v.z);
    const bob = abs(sin(time.mul(seed.mul(3).add(5)).add(seed.mul(50)))).mul(0.1).mul(upF);
    const m = new Body({ fog: false });
    m.name = "fans" + li;
    m.positionNode = a.xyz.add(turn(sp).mul(b.w)).add(vec3(0, 0, bob));
    const vN = varying(turn(sn));
    const sit = b.x.lessThan(3.5).and(up.not()).select(float(1), float(0));
    // The same shading terms the cards use, so bodies and cards agree.
    const hgt = clamp(sp.z.add(0.06).div(2.35), 0, 1);
    const low = mix(0.4, 1, smoothstep(0.15, mix(0.6, 0.4, sit), hgt));
    const vLit = varying(vec3(light.bakedVertex(a.xyz.add(vec3(0, 0, 1.3))), s.w, low));
    const dim = cls.w.mul(low), calm = (c) => mix(c, vec3(dot(c, vec3(0.3, 0.59, 0.11))), 0.12).mul(dim);
    const dark = vec3(0.04, 0.03, 0.024);
    const vA = varying(calm(s.xyz.mul(cls.x).add(pp.xyz.mul(cls.y)).add(dark.mul(cls.z))));
    const vSkin = varying(calm(kk.xyz.mul(max(0, float(1).sub(cls.x).sub(cls.y).sub(cls.z)))));
    const rest = positionGeometry;
    // Height above the hairline, in the rest pose.
    const vHair = varying(vec2(rest.z.sub(float(1.85).sub(max(0, float(0.08).sub(rest.x)).mul(0.9))).sub(smoothstep(0.15, 0.25, abs(rest.y))), dim));
    const vW = varying(positionLocal);
    m.colorNode = Fn(() => {
      const n = normalize(vN).toVar(), sd = light.L.sunDir, toEye = normalize(cameraPosition.sub(vW));
      const nl = dot(n, sd).mul(0.85).add(0.15).saturate();
      const back = pow(dot(n, toEye).saturate().oneMinus(), 2).mul(dot(sd, toEye).negate().saturate());
      const direct = light.L.sunCol.mul(vLit.x).mul(nl.mul(mix(0.55, 1, vLit.z)).add(back.mul(0.3))).mul(0.3183);
      const amb = light.L.skyAvg.mul(vLit.y).mul(n.z.mul(0.35).add(0.85)).mul(1.15);
      const alb = vA.add(mix(vSkin, dark.mul(vHair.y), smoothstep(-0.01, 0.01, vHair.x)));
      return vec4(light.air(alb.mul(direct.add(amb)), vW), 1);
    })();
    const mesh = new THREE.Mesh(geo, m);
    mesh.frustumCulled = false;
    mesh.name = m.name;
    geo.instanceCount = gpuCull ? 1 : 0;
    root.add(mesh);
  });

  const far = adoptCards(cards, light, { dither, hide: hideCard });
  root.add(far.mesh);

  const frustum = new THREE.Frustum(), M = new THREE.Matrix4();
  const visible = [0, 0];
  function place(camera) {
    view.value.copy(camera.position);
    frustum.setFromProjectionMatrix(M.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    frustum.planes.forEach((p, i) => planes.array[i].set(p.normal.x, p.normal.y, p.normal.z, p.constant));
    visible[0] = visible[1] = 0;
    const e = camera.position, pl = new Float32Array(24);
    planes.array.forEach((q, i) => q.toArray(pl, i * 4));
    for (let i = 0; i < N; i++) {
      const x = A[i * 4], y = A[i * 4 + 1], z = A[i * 4 + 2] + 1, dx = x - e.x, dy = y - e.y, dz = z - e.z, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= reach * reach) continue;
      let seen = true;
      for (let k = 0; k < 24 && seen; k += 4) seen = pl[k] * x + pl[k + 1] * y + pl[k + 2] * z + pl[k + 3] > -2;
      if (!seen) continue;
      const li = d2 < near * near ? 0 : 1, k = visible[li]++;
      if (gpuCull) continue;
      const o = cpu[li].arr;
      for (let c = 0; c < 20; c++) o[k * 20 + c] = all[i * 20 + c];
    }
    cpu.forEach(({ geo, ib }, li) => {
      geo.instanceCount = visible[li];
      ib.clearUpdateRanges();
      ib.addUpdateRange(0, Math.max(1, visible[li]) * 20);
      ib.needsUpdate = true;
    });
  }
  return {
    mesh: root, count: N, gpuCull,
    update(now, c) { time.value = now; cheer.value = c; far.update(now, c); },
    before(camera) {
      if (gpuCull) {
        view.value.copy(camera.position);
        frustum.setFromProjectionMatrix(M.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
        frustum.planes.forEach((p, i) => planes.array[i].set(p.normal.x, p.normal.y, p.normal.z, p.constant));
        cull();
        return;
      }
      place(camera);
      if (gpuCull) cull();
    },
    // Counted on the CPU for reports only.
    async tally(camera) {
      place(camera);
      const out = { near: visible[0], coarse: visible[1], triangles: visible[0] * head.lods[0].indices / 3 + visible[1] * head.lods[1].indices / 3 };
      if (gpuCull) { const r = new Uint32Array(await renderer.getArrayBufferAsync(args)); out.gpu = [r[1], r[6]]; }
      return out;
    },
  };
}
