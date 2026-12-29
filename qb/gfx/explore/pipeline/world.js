// The prototype world on three.js's WebGPURenderer, with the interface of
// qb/gfx/render/world.js. The scene is built by the prototype's own
// factories; only lighting, materials and the frame differ.
import * as THREE from "./gpu.js";
import { CENTER_X } from "../../render/shared.js";
import { loadAssets } from "../../render/assets.js";
import { createTurf } from "../../render/turf.js";
import { createStadium, BOWL } from "../../render/stadium.js";
import { createCrowd } from "../../render/crowd.js";
import { createSideline } from "../../render/sideline.js";
import { createPlayers, loadPlayers } from "../../render/players.js";
import { createLighting, LOOK, CASTER } from "./lighting.js";
import { createPipeline } from "./post.js";
import { adoptCards } from "./cards.js";
import { createGLSync } from "./sync.js";
import { createFans, loadFans } from "./fans.js";

export { THREE };

export const PRESETS = {
  // The prototype's frame, repeated.
  match: {},
  // What held up in review: multisampling kept, half-size filtered GTAO,
  // a near shadow cascade with contact-hardening edges.
  best: { ao: "gtao", aoRes: 0.5, aoRadius: 1.0, aoScale: 1.5, aoThick: 4, cascades: 2, soft: true },
  // The first attempt, with every effect on.
  full: {
    taa: true, ao: "gtao", aoRadius: 1.2, aoScale: 1.3, cascades: 2, soft: true, softBaked: true, blur: 0.4,
    tone: "agx", lut: "film", settings: { exposure: 0.85, bloom: 0.14, sharp: 1 },
  },
  // The same effects under the prototype's grade, to isolate them.
  fxonly: { taa: true, ao: "gtao", aoRadius: 1.2, aoScale: 1.3, cascades: 2, soft: true, softBaked: true, blur: 0.4 },
  // Screen-space global illumination in place of GTAO.
  gi: { taa: true, ao: "ssgi", giDenoise: true, cascades: 2, soft: true, softBaked: true, blur: 0.4 },
  // The temporal set retuned: narrower jitter, sharper mips, filtered GTAO.
  temporal: {
    taa: "tuned", tune: { jitter: 0.6, moving: 0.2, span: 8 }, lodBias: -0.5,
    ao: "gtao", aoRes: 0.5, aoRadius: 1.0, aoScale: 1.5, aoThick: 4, aoClean: true, cascades: 2, soft: true, blur: 0.3, settings: { sharp: 1 },
  },
};

export function createWorld(canvas, { theme, snap, look = LOOK, dense, standIn = false, preset = "best", fx: extra = {}, forceWebGL = false } = {}) {
  const fx = { ...PRESETS[preset], ...extra };
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: false, depth: false, stencil: false, alpha: false, powerPreference: "high-performance", forceWebGL });
  renderer.toneMapping = THREE.NoToneMapping;
  // The final pass writes encoded sRGB itself.
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.frameAutoUpdate = false;
  const scene = new THREE.Scene();
  const pipe = createPipeline(renderer, { exposure: look.exposure }, fx);
  let wait = null;
  let W = 1, H = 1, ratio = 1, pxH = 1, parts = null, seat = null, last = {}, lost = null, cone = null, coneAt = 0, cheer = 0, cheerAt = null;
  renderer.onDeviceLost = (info) => { console.error("device lost", info && info.message); if (lost) lost(); };

  const size = () => {
    if (!parts) return;
    const w = Math.max(1, Math.round(W * ratio)), h = Math.max(1, Math.round(H * ratio));
    pxH = h;
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    pipe.resize(w, h);
    parts.players.setNear(10);
  };

  const ready = (async () => {
    const aniso = 16;
    const [, assets, loaded, fans] = await Promise.all([renderer.init(), loadAssets(aniso), loadPlayers(standIn), fx.fans ? loadFans() : null]);
    const light = createLighting(renderer, scene, assets, look, fx);
    const turf = createTurf({ light, assets, theme, aniso, bounds: { w: BOWL.hw * 2 + 4, h: BOWL.hl * 2 + 4 } });
    const stadium = createStadium({ light, assets, theme, snap });
    const cards = createCrowd({ light, assets, seats: stadium.seats, theme, density: dense });
    const crowd = fx.fans ? createFans({ renderer, light, cards, fans, dither: !!fx.taa, ...fx.fans }) : adoptCards(cards, light, { dither: !!fx.taa });
    const sideline = createSideline({ light, theme, snap, model: loaded.model, material: stadium.material });
    const players = createPlayers({ light, theme, loaded, aniso });
    scene.add(players.group, turf.mesh, sideline.group, stadium.group, crowd.mesh);
    light.bake();
    light.capture([players.group], [CENTER_X, snap.los]);
    parts = { light, turf, stadium, crowd, sideline, players, assets };
    size();
    if (light.missing.size) console.warn("no TSL surface for", [...light.missing].join(", "));
    return parts;
  })();

  const v = new THREE.Vector3();
  return {
    ready, scene, renderer, fx, settings: pipe.settings,
    tally: (camera) => (parts.crowd.tally ? parts.crowd.tally(camera) : null),
    get parts() { return parts; },
    camera({ fov = 50, near = 0.3, far = 1200 } = {}) {
      const c = new THREE.PerspectiveCamera(fov, W / H, near, far);
      c.up.set(0, 0, 1);
      return c;
    },
    resize(w, h, r = 1) {
      if (w === W && h === H && r === ratio) return;
      W = w; H = h; ratio = r; size();
    },
    setQuality() {},
    draw(frame, camera) {
      const s = frame.state, now = frame.now || 0;
      if (!parts) return { players: new Map(), ball: null };
      if (camera.aspect !== W / H) { camera.aspect = W / H; camera.updateProjectionMatrix(); }
      camera.updateMatrixWorld(true);
      const out = parts.players.update(frame, camera, pxH);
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
      
      const won = s.phase === "dead" && s.result && s.result.kind === "complete" && s.result.yards > 8 ? 0.7 : 0.12;
      const want = frame.cheer ?? won;
      cheer = cheerAt === null || frame.cut ? want : cheer + (want - cheer) * (1 - Math.exp(-Math.min(0.1, Math.max(0, now - cheerAt)) * 2));
      cheerAt = now;
      parts.crowd.update(now, cheer);
      if (!frame.blind) {
        renderer.updateFrame(1 / 60);
        if (fx.taa) parts.light.frameNoise.value = (parts.light.frameNoise.value + 1) % 64;
        for (const root of [parts.players.group]) root.traverse((o) => { if (o.castShadow) o.layers.enable(CASTER); else o.layers.disable(CASTER); });
        parts.light.follow(focus[0], focus[1], camera);
        if (parts.crowd.before) parts.crowd.before(camera);
        pipe.render(scene, camera);
        last = { calls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles };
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
    async sync() {
      const be = renderer.backend;
      if (be.device) await be.device.queue.onSubmittedWorkDone();
      else {
        wait ||= createGLSync(be.gl, (fb) => be.state.bindFramebuffer(be.gl.FRAMEBUFFER, fb));
        const fbs = pipe.tail && be.get(pipe.tail).framebuffers;
        wait(fbs && Object.values(fbs)[0]);
      }
    },
    stats: () => ({ ...last, backend: renderer.backend.isWebGPUBackend ? "webgpu" : "webgl2", crowd: parts ? parts.crowd.count : 0, players: { ready: !!parts, near: parts ? parts.players.near() : 0 } }),
    gpu() {
      const be = renderer.backend;
      if (be.device) { const i = be.device.adapterInfo || (be.adapter && be.adapter.info) || {}; return [i.vendor, i.architecture, i.device, i.description].filter(Boolean).join(" "); }
      const e = be.gl.getExtension("WEBGL_debug_renderer_info"); return e ? be.gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : "";
    },
    dispose() { pipe.dispose(); renderer.dispose(); },
  };
}
