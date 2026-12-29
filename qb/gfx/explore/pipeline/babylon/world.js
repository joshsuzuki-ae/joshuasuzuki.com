// The prototype world drawn by Babylon.js. The prototype's factories build
// and animate the scene as three.js objects; mirror.js keeps Babylon meshes
// in step and materials.js rebuilds their shading.
import { Scene, DirectionalLight, ShadowGenerator, Vector3, Color3, Color4 } from "./vendor/babylon.js";
import { THREE, CENTER_X } from "../../../render/shared.js";
import { loadAssets } from "../../../render/assets.js";
import { LOOK } from "../../../render/lighting.js";
import { createTurf } from "../../../render/turf.js";
import { createStadium, BOWL } from "../../../render/stadium.js";
import { createCrowd } from "../../../render/crowd.js";
import { createSideline } from "../../../render/sideline.js";
import { createPlayers, loadPlayers } from "../../../render/players.js";
import { createEngine } from "./engine.js";
import { createStubLight } from "./light.js";
import { createTextures } from "./textures.js";
import { createMaterials } from "./materials.js";
import { createMirror, SEEN, LIVE } from "./mirror.js";
import { makeCamera, bakeShadow, capture } from "./stage.js";
import { createMatchPipeline } from "./post-match.js";
import { bestSetup } from "./best.js";

export const LEVELS = [
  { scale: 1, samples: 4, ao: true, bloom: true, shadow: 2048, near: 10 },
  { scale: 0.85, samples: 4, ao: true, bloom: true, shadow: 2048, near: 6 },
  { scale: 0.7, samples: 2, ao: false, bloom: true, shadow: 1024, near: 3 },
];

export function createWorld(canvas, { theme, snap, look = LOOK, preserve = false, dense, standIn = false, mode = "match", engine: kind = "webgl", fx = {} } = {}) {
  const root = new THREE.Scene();
  const best = mode === "best" ? bestSetup(fx) : null;
  let env, B, cam, mirror, textures, pipe, shadows, sun;
  let W = 1, H = 1, ratio = 1, level = 0, parts = null, seat = null, last = {}, lost = null, cone = null, coneAt = 0, cheer = 0, cheerAt = null;
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); if (lost) lost(); });
  const shared = { gxEye: { value: new THREE.Vector4() }, gxView: { value: new THREE.Matrix4() }, gxKey: { value: new THREE.Vector4() }, gxToSun: { value: new THREE.Vector4() } };
  const ctx = { shared, pass: 0, match: !best, msaa: best ? best.msaa : true, extra: best && best.surface };
  const timings = {};
  let mark = performance.now();
  const lap = (k) => { const t = performance.now(); timings[k] = Math.round(t - mark); mark = t; };

  const size = () => {
    if (!pipe) return;
    const L = LEVELS[level];
    const w = Math.max(1, Math.round(W * ratio * L.scale)), h = Math.max(1, Math.round(H * ratio * L.scale));
    const e = env.engine;
    if (e.getRenderWidth() !== w || e.getRenderHeight() !== h) e.setSize(w, h);
    pipe.resize(w, h, L);
    if (parts) parts.players.setNear(L.near);
  };
  const view = (c) => {
    const e = c.matrixWorld.elements;
    shared.gxEye.value.set(e[12], e[13], e[14], ctx.pass % 64);
    shared.gxView.value.copy(c.matrixWorldInverse);
    ctx.pass++;
  };
  const order = (a, b) => a.getMesh().metadata.order - b.getMesh().metadata.order || a._distanceToCamera - b._distanceToCamera;
  function drawScene(target, camera) {
    env.count.calls = env.count.triangles = 0;
    view(camera);
    cam.outputRenderTarget = target;
    if (target) env.target = target.renderTarget;
    B.render();
    if (target) env.engine.unBindFramebuffer(target.renderTarget, true);
    cam.outputRenderTarget = null;
    return { ...env.count };
  }
  function render(camera) {
    mirror.sync(root);
    textures.sync();
    cam.place(camera);
    const p = parts.light.sun.position;
    sun.position.set(p.x, p.y, p.z);
    return env.frame(() => pipe.render(camera));
  }

  const ready = (async () => {
    env = await createEngine(canvas, { engine: kind, preserve });
    const E = env.engine;
    B = new Scene(E);
    B.useRightHandedSystem = true;
    B.clearColor = new Color4(0, 0, 0, 0);
    B.skipPointerMovePicking = B.skipPointerDownPicking = B.skipPointerUpPicking = true;
    B.constantlyUpdateMeshUnderPointer = false;
    B.blockMaterialDirtyMechanism = true;
    B.imageProcessingConfiguration.applyByPostProcess = true;
    cam = makeCamera(B, "main");
    cam.layerMask = SEEN;
    B.activeCamera = cam;
    B.setRenderingOrder(0, order);
    const aniso = Math.min(16, E.getCaps().maxAnisotropy);
    lap("engine");
    const [assets, loaded] = await Promise.all([loadAssets(aniso), loadPlayers(standIn)]);
    const light = createStubLight(assets, look);
    const turf = createTurf({ light, assets, theme, aniso, bounds: { w: BOWL.hw * 2 + 4, h: BOWL.hl * 2 + 4 } });
    const stadium = createStadium({ light, assets, theme, snap });
    const crowd = createCrowd({ light, assets, seats: stadium.seats, theme, density: dense });
    const sideline = createSideline({ light, theme, snap, model: loaded.model, material: stadium.material });
    const players = createPlayers({ light, theme, loaded, aniso });
    players.group.userData.moving = true;
    root.add(light.sky, players.group, turf.mesh, sideline.group, stadium.group, crowd.mesh);
    lap("scene");

    const d = light.toSun, k = light.U.uSunCol.value;
    shared.gxKey.value.set(k.x, k.y, k.z, 1);
    shared.gxToSun.value.set(d.x, d.y, d.z, 0);
    sun = new DirectionalLight("sun", new Vector3(-d.x, -d.y, -d.z), B);
    sun.diffuse = new Color3(...look.sunColor); sun.specular = sun.diffuse.clone(); sun.intensity = look.sun;
    light.follow(CENTER_X, snap.los);

    textures = createTextures(B);
    Object.assign(ctx, { scene: B, textures, shaded: light.shaded, isSky: (m) => m === light.sky.material || m === light.plainSky, baked: null });
    const materials = createMaterials(ctx);
    const casters = [];
    mirror = createMirror({
      scene: B, materials, uniformBones: !!best && best.uniformBones,
      onAdd(it) {
        if (it.mask & LIVE) casters.push(it.mesh);
        if (it.a2c && ctx.msaa) {
          it.mesh.onBeforeRenderObservable.add(() => E.setAlphaToCoverage(true));
          it.mesh.onAfterRenderObservable.add(() => E.setAlphaToCoverage(false));
        }
      },
    });
    mirror.sync(root);
    env.next = () => ctx.pass++;
    ctx.baked = await bakeShadow(env, B, mirror.items.values(), light, fx.bake || 4096);
    lap("bake");

    // Image light: the open sky first, then the lit stadium seen from the play.
    const sky = mirror.items.get(light.sky), at = [CENTER_X, snap.los, 3];
    const shown = sky.mesh.material;
    sky.mesh.material = materials.get(light.plainSky, "sky");
    const first = await capture(env, B, [sky.mesh], at, view);
    sky.mesh.material = shown;
    B.environmentTexture = first; B.environmentIntensity = look.env;
    const open = [...mirror.items.values()].filter((i) => i.mask & SEEN && !i.moving && i.mesh.isVisible).map((i) => i.mesh);
    B.environmentTexture = await capture(env, B, open, at, view);
    first.dispose();
    lap("environment");

    if (best) shadows = best.shadows(sun, cam);
    else {
      shadows = new ShadowGenerator(2048, sun, true, null, true, true);
      shadows.usePercentageCloserFiltering = true;
      shadows.filteringQuality = ShadowGenerator.QUALITY_HIGH;
      shadows.bias = 0.0004; shadows.normalBias = 0.025;
      shadows.forceBackFacesOnly = fx.back ?? true;
      sun.autoUpdateExtends = false;
      sun.shadowFrustumSize = 60; sun.shadowMinZ = 40; sun.shadowMaxZ = 200;
    }
    shadows.getShadowMap().renderList = casters;

    pipe = best ? best.pipeline({ env, scene: B, cam, drawScene }) : createMatchPipeline(E, B, { exposure: look.exposure, drawScene });
    size();
    const probe = new THREE.PerspectiveCamera(60, W / H, 0.5, 1200);
    probe.position.set(CENTER_X, snap.los - 20, 12); probe.lookAt(CENTER_X, snap.los + 20, 0); probe.updateMatrixWorld(true);
    cam.place(probe);
    view(probe);
    cam.outputRenderTarget = await pipe.prepare(probe);
    mirror.warm(root);
    await B.whenReadyAsync(true);
    cam.outputRenderTarget = null;
    lap("compile");
    parts = { light, turf, stadium, crowd, sideline, players, assets };
    size();
    last = render(probe);
    await env.sync();
    lap("firstFrame");
    return parts;
  })();

  const v = new THREE.Vector3();
  return {
    ready, scene: root, timings,
    fx: best ? best.fx : {},
    get babylon() { return B; },
    get settings() { return pipe && pipe.settings; },
    get parts() { return parts; },
    get engine() { return env && env.engine; },
    camera({ fov = 50, near = 0.3, far = 1200 } = {}) {
      const c = new THREE.PerspectiveCamera(fov, W / H, near, far);
      c.up.set(0, 0, 1);
      return c;
    },
    resize(w, h, r = 1) {
      if (w === W && h === H && r === ratio) return;
      W = w; H = h; ratio = r; size();
    },
    setQuality(i) { const k = Math.max(0, Math.min(LEVELS.length - 1, i | 0)); if (k !== level) { level = k; size(); } },
    draw(frame, camera) {
      const s = frame.state, now = frame.now || 0;
      if (!parts) return { players: new Map(), ball: null };
      if (camera.aspect !== W / H) { camera.aspect = W / H; camera.updateProjectionMatrix(); }
      camera.updateMatrixWorld(true);
      const out = parts.players.update(frame, camera, pipe.height);
      const me = frame.eyes === undefined ? null : out.info.get(frame.eyes);
      if (me && seat && seat.id === frame.eyes && Math.hypot(camera.position.x - seat.eye[0], camera.position.y - seat.eye[1]) <= 0.2) {
        camera.position.x += me.eye[0] - seat.eye[0];
        camera.position.y += me.eye[1] - seat.eye[1];
        camera.updateMatrixWorld(true);
      }
      seat = me ? { id: frame.eyes, eye: me.eye } : null;
      parts.turf.lines(s, frame.lines !== false);
      parts.turf.contact(out.list, frame.scale || 1);
      // The shown cone turns smoothly; what is seen still follows the simulation.
      const vis = frame.vision && frame.vision.v;
      if (vis) {
        const dt = Math.max(0, Math.min(0.1, now - coneAt));
        cone = cone === null || frame.cut ? vis.angle : cone + Math.atan2(Math.sin(vis.angle - cone), Math.cos(vis.angle - cone)) * (1 - Math.exp(-dt * 18));
        coneAt = now;
        const lead = frame.lead || 0;
        parts.light.vision({ ...vis, x: vis.x + (s.qb.vx || 0) * lead, y: vis.y + (s.qb.vy || 0) * lead, angle: cone });
      } else { cone = null; parts.light.vision(null); }
      const focus = frame.focus || [s.qb.x, s.qb.y + 10];
      parts.light.follow(focus[0], focus[1]);
      const won = s.phase === "dead" && s.result && s.result.kind === "complete" && s.result.yards > 8 ? 0.7 : 0.12;
      const want = frame.cheer ?? won;
      cheer = cheerAt === null || frame.cut ? want : cheer + (want - cheer) * (1 - Math.exp(-Math.min(0.1, Math.max(0, now - cheerAt)) * 2));
      cheerAt = now;
      parts.crowd.update(now, cheer);
      if (frame.cut && pipe.cut) pipe.cut();
      if (!frame.blind) {
        last = render(camera);
      }
      return { players: out.info, ball: out.ballAt };
    },
    screen(camera, x, y, z = 0) {
      v.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
      const depth = -v.z;
      if (depth < camera.near) return null;
      v.applyMatrix4(camera.projectionMatrix);
      return { x: (v.x * 0.5 + 0.5) * W, y: (0.5 - v.y * 0.5) * H, depth };
    },
    ground(camera, sx, sy) {
      v.set((sx / W) * 2 - 1, 1 - (sy / H) * 2, 0.5).unproject(camera);
      const dz = v.z - camera.position.z;
      if (dz >= -1e-4) return null;
      const t = -camera.position.z / dz;
      return { x: camera.position.x + (v.x - camera.position.x) * t, y: camera.position.y + (v.y - camera.position.y) * t };
    },
    onLost(fn) { lost = fn; },
    retryPlayers() {},
    sync: () => env.sync(),
    image: (type, k) => env.image(type, k),
    stats: () => ({ ...last, backend: env && env.engine.isWebGPU ? "webgpu" : "webgl2", rung: level, crowd: parts ? parts.crowd.count : 0, players: { ready: !!parts, near: parts ? parts.players.near() : 0 } }),
    gpu() { const e = env.engine, i = e.isWebGPU ? e.supportedExtensions : e.getGlInfo(); return e.isWebGPU ? [i.vendor, i.architecture, i.description].filter(Boolean).join(" ") || "webgpu" : i.renderer || ""; },
    dispose() { pipe.dispose(); B.dispose(); env.engine.dispose(); },
  };
}
