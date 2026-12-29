// Drop-in stand-in for qb/gfx/render/lighting.js on WebGPURenderer. The
// prototype's factories call shade()/std() unchanged; each call returns a
// TSL node material with the same stadium shade, haze, vision cone and fill.
import * as THREE from "./gpu.js";
import {
  Fn, vec2, vec3, vec4, float, uniform, texture, mix, max, min, abs, pow, exp, dot, length, atan, asin, clamp, smoothstep,
  positionWorld, cameraPosition, normalWorldGeometry, normalView, positionViewDirection,
  diffuseContribution, renderGroup, screenCoordinate, interleavedGradientNoise, floor, vogelDiskSample, Loop, int, normalize,
  varying, positionGeometry, velocity, mrt, cameraViewMatrix, cameraProjectionMatrix,
} from "./tsl.js";
import { CENTER_X, MID_Y, BAKED_SHADOW } from "../../render/shared.js";
import { SKY } from "../../render/assets.js";
import { LOOK, sunDir } from "../../render/lighting.js";
import { SURFACES, setLodBias } from "./surfaces.js";
import { createShadowMap, createCascades } from "./shadows.js";

// Only live casters carry this layer, so hand-drawn shadow maps skip the rest.
export const CASTER = 5;
export { LOOK, sunDir };

class GxLightingModel extends THREE.PhysicalLightingModel {
  constructor(b) { super(); this.b = b; }
  direct(data, builder) {
    const k = this.b.live && builder.object.receiveShadow ? this.b.sun.mul(this.b.live()) : this.b.sun;
    super.direct({ ...data, lightColor: data.lightColor.mul(k) }, builder);
  }
  indirect(builder) {
    super.indirect(builder);
    this.b.after(builder.context.reflectedLight);
  }
}

class GxMaterial extends THREE.MeshStandardNodeMaterial {
  constructor(params, gx) { super(); this.setValues(params); this._gx = gx; this.name = gx.key; }
  customProgramCacheKey() { return `${super.customProgramCacheKey()}|${this._gx.key}`; }
  setupDiffuseColor(builder) {
    const g = this._gx;
    const b = (this._b = { s: g.surface ? g.surface({ o: g.o, shared: g.shared }) : {}, live: g.live });
    super.setupDiffuseColor(builder);
    if (b.s.color) b.s.color();
    this.roughnessNode = b.s.rough ? float(b.s.rough) : null;
    this.normalNode = b.s.normal || null;
    this.emissiveNode = b.s.glow ? b.s.glow() : null;
    b.sun = float(g.baked ? g.baked(positionWorld, normalWorldGeometry) : 1).toVar();
    b.after = (r) => {
      if (b.s.ao) {
        r.indirectDiffuse.mulAssign(b.s.ao);
        r.indirectSpecular.mulAssign(mix(1, b.s.ao, 0.8));
      }
      if (g.fill) g.fill(r);
      if (b.s.light) b.s.light(r, b.sun);
    };
  }
  setupLightingModel() { return new GxLightingModel(this._b); }
  setupOutput(builder, out) {
    let c = out.rgb;
    if (this._gx.vision) c = this._gx.vision(c, positionWorld);
    return vec4(this._gx.air(c, positionWorld), out.a);
  }
  setup(builder) {
    super.setup(builder);
    this.roughnessNode = this.normalNode = this.emissiveNode = this._b = null;
  }
}

export function createLighting(renderer, scene, assets, look = LOOK, fx = {}) {
  setLodBias(fx.lodBias);
  const dir = sunDir(look);
  const sunCol = new THREE.Vector3(...look.sunColor).multiplyScalar(look.sun);
  const tint = new THREE.Vector3(...look.skyTint);
  const skyAvg = new THREE.Vector3(...SKY.avg).multiply(tint).multiplyScalar(look.sky);
  const U = {
    uSunDir: { value: dir }, uSunCol: { value: sunCol },
    uHazeCol: { value: skyAvg.clone().lerp(new THREE.Vector3(0.45, 0.46, 0.48).multiplyScalar(look.sky), 0.5) },
    uHaze: { value: look.haze }, uVis: { value: new THREE.Vector4() }, uVisCone: { value: new THREE.Vector2(0.4, 1.2) },
    uFill: { value: look.fill }, uSkyAvg: { value: skyAvg },
  };
  const u = (v) => uniform(v).setGroup(renderGroup);
  const L = { sunDir: u(dir), sunCol: u(sunCol), hazeCol: u(U.uHazeCol.value), haze: u(look.haze), vis: u(U.uVis.value), cone: u(U.uVisCone.value), fill: u(look.fill), skyAvg: u(skyAvg) };
  const frameNoise = u(0);

  const baked = createShadowMap(renderer, dir, { size: 4096, half: 150, near: 50, far: 650, dist: 350, bias: 0.00025, layers: [BAKED_SHADOW] });
  baked.material.side = THREE.DoubleSide;
  baked.place(CENTER_X, MID_Y);
  const bakedV = createShadowMap(renderer, dir, { size: 2048, half: 150, near: 50, far: 650, dist: 350, bias: 0.0004, layers: [BAKED_SHADOW], raw: true });
  bakedV.material.side = THREE.DoubleSide;
  bakedV.place(CENTER_X, MID_Y);
  const live = fx.cascades
    ? createCascades(renderer, dir, { noise: frameNoise, layers: [CASTER], count: fx.cascades, soft: fx.soft !== false, steady: !fx.taa })
    : (() => {
        const m = createShadowMap(renderer, dir, { size: 2048, half: 30, near: 40, far: 200, dist: 120, bias: 0.0004, layers: [CASTER] });
        m.place(CENTER_X, MID_Y);
        return {
          maps: [m], follow: (cam, x, y) => m.place(x, y), draw: (root) => m.draw(root),
          lookup: (w, n) => { const s = m.coord(w.add(n.mul(0.025))); return m.inside(s).select(m.five(s, 2.5), float(1)); },
        };
      })();
  const liveOn = u(1);

  // The stadium's fixed shade. With `softBaked` the penumbra widens with the
  // distance to whatever blocks the sun.
  const bakedAt = (w, n) => {
    const s = baked.coord(w.add(n.mul(0.12))).toVar();
    let v;
    if (fx.softBaked) {
      v = Fn(() => {
        const ph = (fx.taa ? interleavedGradientNoise(floor(screenCoordinate.xy).add(frameNoise.mul(5.588238))).mul(6.2831853) : float(0.7)).toVar();
        // Find how far away the blocker is from a few depth probes.
        let gap = float(0);
        for (const d of [4, 10, 25]) gap = gap.add(float(baked.tap(s.xy, s.z.sub(d / 600))).oneMinus());
        const r = gap.mul(0.22).add(0.16).div(300).toVar();
        const acc = float(0).toVar();
        Loop({ start: int(0), end: int(8), type: "int", condition: "<" }, ({ i }) => acc.addAssign(baked.tap(s.xy.add(vogelDiskSample(i, 8, ph).mul(r)), s.z)));
        return acc.div(8);
      })();
    } else v = baked.four(s);
    return baked.inside(s).select(v, float(1));
  };
  const bakedVertex = (w) => { const s = bakedV.coord(w); return varying(bakedV.inside(s).select(bakedV.four(s), float(1))); };

  const air = (col, w) => {
    const d = w.sub(cameraPosition), dist = length(d);
    const toward = pow(max(dot(d.div(max(dist, 1e-3)), L.sunDir), 0), 6);
    const f = exp(max(dist.sub(20), 0).mul(L.haze).negate()).oneMinus();
    return mix(col, L.hazeCol.add(L.sunCol.mul(toward.mul(0.04))), f);
  };
  const visionFx = (col, w) => {
    const d = w.xy.sub(L.vis.xy);
    const feel = smoothstep(4.5, 6.5, length(d)).oneMinus();
    const a0 = abs(atan(d.y, d.x).sub(L.vis.z));
    const a = min(a0, float(6.2831853).sub(a0));
    const s = max(feel, smoothstep(L.cone.x, L.cone.y, a).oneMinus());
    const g = vec3(dot(col, vec3(0.299, 0.587, 0.114)));
    const dimmed = mix(mix(mix(col, g, 0.9), vec3(0.007, 0.01, 0.02), 0.5), col, s);
    return L.vis.w.greaterThan(0.5).select(dimmed, col);
  };
  const fill = (r) => {
    const nv = dot(normalView, positionViewDirection).saturate();
    r.indirectDiffuse.addAssign(diffuseContribution.mul(L.skyAvg).mul(L.fill).mul(nv.mul(0.6).add(0.4)));
    r.indirectSpecular.addAssign(L.skyAvg.mul(pow(nv.oneMinus(), 4).mul(0.05)));
  };

  const sun = new THREE.DirectionalLight(new THREE.Color().setRGB(...look.sunColor, THREE.LinearSRGBColorSpace), look.sun);
  sun.position.copy(dir).multiplyScalar(120);
  scene.add(sun, sun.target);

  // The dome follows the eye, so only the camera's turn moves it.
  const skyVelocity = (d) => {
    const w = vec4(d, 0);
    const a = velocity.currentProjectionMatrix.mul(cameraViewMatrix.mul(w)), b = velocity.previousProjectionMatrix.mul(velocity.previousCameraViewMatrix.mul(w));
    return a.xy.div(max(a.w, 1e-3)).sub(b.xy.div(max(b.w, 1e-3)));
  };
  const skyTint = u(tint), skyOff = SKY.sunU - look.yaw / (Math.PI * 2);
  const dome = (disc) => {
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
    const d = normalize(varying(positionGeometry));
    const p = cameraProjectionMatrix.mul(vec4(cameraViewMatrix.mul(vec4(positionGeometry, 0)).xyz, 1));
    m.vertexNode = vec4(p.xy, p.w, p.w);
    const az = atan(d.y, d.x).mul(0.15915494).add(skyOff);
    const el = clamp(asin(clamp(d.z, 0, 1)).mul(0.63661977), 0.004, 0.998);
    let c = mix(vec3(0.07, 0.09, 0.04).mul(look.sky), pow(texture(assets.sky, vec2(az, el)).rgb, vec3(SKY.gamma)).mul(SKY.range * look.sky).mul(skyTint), smoothstep(-0.02, 0.01, d.z));
    if (disc) {
      const s = max(dot(d, L.sunDir), 0);
      c = c.add(L.sunCol.mul(pow(s, 24).mul(0.05).add(pow(s, 400).mul(0.25)).add(smoothstep(0.99985, 0.99995, s).mul(12))));
    }
    m.colorNode = c;
    if (disc && fx.taa) m.mrtNode = mrt({ velocity: skyVelocity(d).add(velocity.mul(0)) });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), m);
    mesh.frustumCulled = false;
    mesh.renderOrder = 100;
    mesh.userData.sky = true;
    return mesh;
  };
  const sky = dome(true);
  scene.add(sky);

  const liveAt = () => mix(float(1), live.lookup(positionWorld, normalWorldGeometry), liveOn);
  const kinds = new Map();
  const missing = new Set();
  function shade(material, o = {}) {
    const tag = o.tag || (o.player ? "player" : "plain");
    // Per-player or per-use materials of one tag share one build.
    const key = `${tag}${o.fPars ? o.fPars.length : ""}`;
    let g = kinds.get(key);
    if (!g) {
      const surface = SURFACES[tag] || null;
      if (!surface && (o.color || o.surface || o.light || o.normal)) missing.add(tag);
      g = { key, tag, o, surface, shared: surface && surface.init ? surface.init(o.uniforms, L) : {}, baked: o.noBaked ? null : bakedAt, live: liveAt, fill: o.player ? fill : null, vision: o.vision === false ? null : visionFx, air };
      kinds.set(key, g);
    }
    const params = {};
    for (const k of ["color", "map", "roughness", "metalness", "emissive", "emissiveMap", "emissiveIntensity", "alphaTest", "alphaToCoverage", "transparent", "opacity", "side", "vertexColors", "depthWrite", "polygonOffset", "polygonOffsetFactor", "polygonOffsetUnits", "normalMap", "roughnessMap", "aoMap"]) if (material[k] !== undefined) params[k] = material[k];
    const m = new GxMaterial(params, g);
    if (g.surface && g.surface.each) g.surface.each(m, o.uniforms);
    return m;
  }
  const std = (params, o) => shade(new THREE.MeshStandardMaterial(params), o);

  function bake() { renderer.updateFrame(0); baked.draw(scene); bakedV.draw(scene); }
  function capture(hide, at) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const open = new THREE.Scene();
    open.add(dome(false));
    renderer.updateFrame(0);
    const first = pmrem.fromScene(open, 0.02, 1, 200);
    scene.environment = first.texture;
    scene.environmentIntensity = look.env;
    const was = hide.map((h) => h.visible);
    for (const h of hide) h.visible = false;
    liveOn.value = 0;
    renderer.updateFrame(0);
    const env = pmrem.fromScene(scene, 0.02, 0.5, 900, { position: new THREE.Vector3(at[0], at[1], 3), size: 256 });
    liveOn.value = 1;
    hide.forEach((h, i) => (h.visible = was[i]));
    scene.environment = env.texture;
    first.dispose();
    pmrem.dispose();
  }
  function follow(x, y, camera) { live.follow(camera, x, y); live.draw(scene); }
  function vision(v) {
    if (!v) return void (U.uVis.value.w = 0);
    U.uVis.value.set(v.x, v.y, v.angle, 1);
    U.uVisCone.value.set(v.sharp, v.periph);
  }
  return { U, L, sun, sky, frameNoise, missing, air, bakedAt, bakedVertex, shade, std, bake, capture, follow, vision, live };
}
