// Orthographic sun shadow maps drawn by hand, so the maps, their casters and
// their filtering are under the pipeline's control on both backends. The
// lookup goes from world yards to [0,1] shadow space without depending on
// the backend's clip convention.
import * as THREE from "./gpu.js";
import {
  Fn, If, Loop, vec2, vec3, vec4, float, int, uniform, texture, textureLoad, add, max, clamp, smoothstep,
  screenCoordinate, interleavedGradientNoise, vogelDiskSample, positionView, renderGroup, ivec2, floor, positionGeometry,
} from "./tsl.js";

// One box of world space seen from the sun.
export function createShadowMap(renderer, dir, { size, half, near, far, dist, bias = 0, blockers = false, raw: plain = false, layers = [0] }) {
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 0, 1), dir).normalize();
  const up = new THREE.Vector3().crossVectors(dir, right);
  const depth = new THREE.DepthTexture(size, size);
  if (plain) { depth.type = THREE.FloatType; depth.minFilter = depth.magFilter = THREE.NearestFilter; }
  else { depth.compareFunction = THREE.LessEqualCompare; depth.minFilter = depth.magFilter = THREE.LinearFilter; }
  const target = blockers
    ? new THREE.RenderTarget(size, size, { depthTexture: depth, format: THREE.RedFormat, type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
    : new THREE.RenderTarget(size, size, { depthTexture: depth, count: 0 });
  const cam = new THREE.OrthographicCamera(-half, half, half, -half, near, far);
  cam.up.set(0, 0, 1);
  cam.coordinateSystem = renderer.coordinateSystem;
  cam.layers.set(layers[0]);
  for (const l of layers.slice(1)) cam.layers.enable(l);
  cam.updateProjectionMatrix();
  let material;
  if (blockers) {
    material = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide });
    material.fog = false;
    // Yards from the shadow camera; half floats hold a few centimetres here.
    material.fragmentNode = vec4(vec3(positionView.z.negate().sub(near)), 1);
  } else material = new THREE.MeshBasicNodeMaterial({ colorWrite: false, side: THREE.BackSide });
  material.blending = THREE.NoBlending;
  material.name = "shadow caster";

  const M = uniform(new THREE.Matrix4()).setGroup(renderGroup);
  const c = new THREE.Vector3();
  const texel = (half * 2) / size, range = far - near;

  function place(x, y, z = 0) {
    c.set(x, y, z);
    const r = Math.round(c.dot(right) / texel) * texel, u = Math.round(c.dot(up) / texel) * texel, f = c.dot(dir);
    c.copy(right).multiplyScalar(r).addScaledVector(up, u).addScaledVector(dir, f);
    cam.position.copy(c).addScaledVector(dir, dist);
    cam.lookAt(c);
    cam.updateMatrixWorld(true);
    // Rows: u, v (flipped, as TSL samples render targets), depth in [0,1].
    const e = cam.position, k = 0.5 / half;
    M.value.set(
      right.x * k, right.y * k, right.z * k, 0.5 - e.dot(right) * k,
      -up.x * k, -up.y * k, -up.z * k, 0.5 + e.dot(up) * k,
      -dir.x / range, -dir.y / range, -dir.z / range, (e.dot(dir) - near) / range - bias,
      0, 0, 0, 1
    );
  }

  function draw(root) {
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    if (blockers) {
      // A cleared value beyond the far plane.
      renderer.render(clearScene, cam);
    }
    const auto = renderer.autoClear;
    root.overrideMaterial = material;
    if (blockers) { renderer.autoClear = false; renderer.clearDepth(); }
    renderer.render(root, cam);
    root.overrideMaterial = null;
    renderer.autoClear = auto;
    renderer.setRenderTarget(prev);
  }
  let clearScene = null;
  if (blockers) {
    clearScene = new THREE.Scene();
    const m = new THREE.NodeMaterial({ depthTest: false, depthWrite: false });
    m.vertexNode = vec4(positionGeometry.xy, 0, 1);
    m.fragmentNode = vec4(60000, 0, 0, 1);
    m.side = THREE.DoubleSide;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const q = new THREE.Mesh(g, m);
    q.frustumCulled = false;
    q.layers.mask = cam.layers.mask;
    clearScene.add(q);
  }

  const coord = (w) => M.mul(vec4(w, 1)).xyz;
  const inside = (s) => s.x.greaterThan(0).and(s.x.lessThan(1)).and(s.y.greaterThan(0)).and(s.y.lessThan(1)).and(s.z.lessThan(1));
  // TSL cannot run a comparison sampler in a vertex shader, so a map read there holds plain depth.
  const tap = plain ? (uv, z) => z.lessThanEqual(texture(depth, uv).level(0).r).select(float(1), float(0)) : (uv, z) => texture(depth, uv).compare(z);

  // The prototype's fixed four-tap filter.
  const four = (s) => {
    const t = 1.6 / size;
    return add(tap(s.xy.add(vec2(t, 0.4 * t)), s.z), tap(s.xy.add(vec2(-t, -0.4 * t)), s.z), tap(s.xy.add(vec2(-0.4 * t, t)), s.z), tap(s.xy.add(vec2(0.4 * t, -t)), s.z)).mul(0.25);
  };
  // three.js r187's five-tap disk.
  const five = (s, radius) => {
    const phi = interleavedGradientNoise(floor(screenCoordinate.xy)).mul(6.28318530718);
    const r = radius / size;
    return add(...[0, 1, 2, 3, 4].map((i) => tap(s.xy.add(vogelDiskSample(i, 5, phi).mul(r)), s.z))).mul(0.2);
  };
  const raw = (uv) => textureLoad(target.texture, ivec2(clamp(uv.mul(size), vec2(0), vec2(size - 1)))).r;

  // Contact-hardening: find the mean blocker distance, widen the penumbra with it.
  const soft = (s, { light = 0.03, minR = 1.0, maxR = 0.35, search = 6, taps = 10, phi }) =>
    Fn(() => {
      const z = s.z.add(bias).mul(range).toVar();
      const sum = float(0).toVar(), n = float(0).toVar();
      const sr = (maxR * 0.8) / (half * 2);
      for (let i = 0; i < search; i++) {
        const b = raw(s.xy.add(vogelDiskSample(i, search, phi).mul(sr))).toVar();
        const hit = b.lessThan(z).select(float(1), float(0));
        sum.addAssign(b.mul(hit));
        n.addAssign(hit);
      }
      // Always keep the centre tap so thin casters are not missed.
      const b0 = raw(s.xy).toVar();
      const h0 = b0.lessThan(z).select(float(1), float(0));
      sum.addAssign(b0.mul(h0));
      n.addAssign(h0);
      const out = float(1).toVar();
      If(n.greaterThan(0), () => {
        const gap = z.sub(sum.div(n));
        const r = clamp(gap.mul(light), minR * texel, maxR).div(half * 2).toVar();
        const acc = float(0).toVar();
        Loop({ start: int(0), end: int(taps), type: "int", condition: "<" }, ({ i }) => {
          acc.addAssign(tap(s.xy.add(vogelDiskSample(i, taps, phi.add(1.3)).mul(r)), s.z));
        });
        out.assign(acc.div(taps));
      });
      return out;
    })();

  return { target, depth, cam, M, size, half, texel, material, place, draw, coord, inside, tap, four, five, soft };
}

// Cascades for the live casters: a tight box where the view first meets the
// play and a wide one over the rest of it.
export function createCascades(renderer, dir, { noise, layers, count = 2, soft = true, steady = false }) {
  const spec = (count === 1 ? [30] : count === 2 ? [9, 34] : [5, 14, 38]).map((half, i) =>
    createShadowMap(renderer, dir, { size: 2048, half, near: 20, far: 100, dist: 60, bias: 0.02 / 80 + (0.5 * half * 2) / 2048 / 80, blockers: soft, layers })
  );
  // Without a temporal filter a fixed kernel holds steadier than noise.
  const phi = steady ? float(0.4) : interleavedGradientNoise(floor(screenCoordinate.xy).add(noise.mul(5.588238))).mul(6.28318530718);
  const shape = steady ? { light: 0.05, maxR: 0.14 } : {};

  // `w` world position, `n` world normal.
  const lookup = (w, n) =>
    Fn(() => {
      const out = float(1).toVar(), done = float(0).toVar();
      const ph = phi.toVar();
      spec.forEach((m, i) => {
        const nb = Math.max(0.012, m.texel * 1.2);
        const s = m.coord(w.add(n.mul(nb))).toVar();
        const edge = max(s.x.sub(0.5).abs(), s.y.sub(0.5).abs()).toVar();
        const last = i === spec.length - 1;
        If(done.lessThan(1).and(edge.lessThan(0.48)), () => {
          const v = (soft ? m.soft(s, { ...shape, phi: ph, minR: last ? 1.2 : 1.0, taps: last ? 8 : 12 }) : m.five(s, 2.5)).toVar();
          const k = last ? float(1) : smoothstep(0.4, 0.48, edge).oneMinus();
          // Blend this cascade into what remains.
          const share = k.mul(done.oneMinus());
          out.subAssign(v.oneMinus().mul(share));
          done.addAssign(share);
        });
      });
      return out;
    })();

  const f = new THREE.Vector3();
  function follow(camera, fx, fy) {
    camera.getWorldDirection(f);
    const p = camera.position;
    // Where the middle of the view meets knee height.
    const reach = f.z < -0.02 ? (p.z - 0.6) / -f.z : 60;
    spec.forEach((m, i) => {
      if (i === spec.length - 1) return m.place(fx, fy);
      const d = Math.min(Math.max(reach, m.half * 0.6), m.half * 4);
      m.place(p.x + f.x * d, p.y + f.y * d);
    });
  }
  function draw(root) { for (const m of spec) m.draw(root); }
  return { maps: spec, lookup, follow, draw };
}
