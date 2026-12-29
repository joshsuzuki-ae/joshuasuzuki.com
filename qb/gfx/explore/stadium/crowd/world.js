// Preview copy of qb/gfx/render/world.js with only the crowd swapped.
// The prototype world behind the same interface as js/gameday/world.js
// (camera, resize, setQuality, draw, screen, ground, stats, dispose), so
// either game can mount one or the other. Loading is asynchronous; draw()
// does nothing until `ready` resolves.
import { THREE, CENTER_X } from "../../../render/shared.js";
import { loadAssets } from "../../../render/assets.js";
import { createLighting, LOOK } from "../../../render/lighting.js";
import { createPipeline } from "../../../render/pipeline.js";
import { createTurf } from "../../../render/turf.js";
import { createStadium, BOWL } from "../../../render/stadium.js";
import { createCrowd as oldCrowd } from "../../../render/crowd.js";
import { createCrowd, loadCrowd } from "./index.js";
import { loadFrom } from "./load.js";
import { tagSeats, crowdOptions, make } from "./preview-seats.js";
import { createSideline } from "../../../render/sideline.js";
import { createPlayers, loadPlayers } from "../../../render/players.js";

export { THREE };

// No change between these recompiles a shader.
export const LEVELS = [
  { scale: 1, samples: 4, ao: true, bloom: true, shadow: 2048, near: 10, blades: 1 },
  { scale: 0.85, samples: 4, ao: true, bloom: true, shadow: 2048, near: 6, blades: 0.6 },
  { scale: 0.7, samples: 2, ao: false, bloom: true, shadow: 1024, near: 3, blades: 0 },
];

export function createWorld(canvas, { theme, snap, look = LOOK, preserve = false, dense, standIn = false } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, stencil: false, powerPreference: "high-performance", preserveDrawingBuffer: preserve });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene();
  const pipe = createPipeline(renderer, { exposure: look.exposure });
  const aniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  let W = 1, H = 1, ratio = 1, level = 0, parts = null, seat = null, last = {}, lost = null, cone = null, coneAt = 0, cheer = 0, cheerAt = null;
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); if (lost) lost(); });

  const size = () => {
    const L = LEVELS[level];
    const w = Math.max(1, Math.round(W * ratio * L.scale)), h = Math.max(1, Math.round(H * ratio * L.scale));
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    pipe.resize(w, h, L);
    if (parts) { parts.light.quality(L.shadow); parts.players.setNear(L.near); parts.turf.quality(L.blades); }
  };

  const ready = (async () => {
    const q = new URLSearchParams(location.search), alt = q.get("pack");
    const at = (f) => new URL(`./alt/${alt}/${f}`, import.meta.url);
    const [assets, loaded, fans] = await Promise.all([loadAssets(aniso), loadPlayers(standIn), q.has("old") ? null
      : alt ? loadFrom({ meta: at("crowd.json"), bin: at("crowd.bin"), color: at("color.webp"), shade: at("shade.webp"), mask: at("mask.webp") }) : loadCrowd()]);
    const light = createLighting(renderer, scene, assets, look);
    const turf = createTurf({ light, assets, theme, aniso, bounds: { w: BOWL.hw * 2 + 4, h: BOWL.hl * 2 + 4 } });
    const stadium = createStadium({ light, assets, theme, snap });
    const crowd = fans ? make({ light, assets, seats: tagSeats(stadium.seats), theme, density: dense, loaded: fans, options: crowdOptions(q) }, q, createCrowd) : oldCrowd({ light, assets, seats: stadium.seats, theme, density: dense });
    const sideline = createSideline({ light, theme, snap, model: loaded.model, material: stadium.material });
    const players = createPlayers({ light, theme, loaded, aniso });
    scene.add(players.group, turf.mesh, sideline.group, stadium.group, crowd.mesh);
    light.bake();
    light.follow(CENTER_X, snap.los);
    light.capture([players.group], [CENTER_X, snap.los]);
    scene.add(turf.blades);
    parts = { light, turf, stadium, crowd, sideline, players, assets };
    size();
    return parts;
  })();

  const v = new THREE.Vector3();
  return {
    ready, scene, renderer, settings: pipe.settings,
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
    setQuality(i) { const k = Math.max(0, Math.min(LEVELS.length - 1, i | 0)); if (k !== level) { level = k; size(); } },
    draw(frame, camera) {
      const s = frame.state, now = frame.now || 0;
      if (!parts) return { players: new Map(), ball: null };
      if (camera.aspect !== W / H) { camera.aspect = W / H; camera.updateProjectionMatrix(); }
      camera.updateMatrixWorld(true);
      const out = parts.players.update(frame, camera, pipe.target.height);
      const me = frame.eyes === undefined ? null : out.info.get(frame.eyes);
      if (me && seat && seat.id === frame.eyes && Math.hypot(camera.position.x - seat.eye[0], camera.position.y - seat.eye[1]) <= 0.2) {
        camera.position.x += me.eye[0] - seat.eye[0];
        camera.position.y += me.eye[1] - seat.eye[1];
        camera.updateMatrixWorld(true);
      }
      seat = me ? { id: frame.eyes, eye: me.eye } : null;
      parts.turf.follow(camera);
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
      parts.crowd.update(now, cheer, camera);
      if (!frame.blind) last = pipe.render(scene, camera);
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
    stats: () => ({ ...last, rung: level, crowd: parts ? parts.crowd.count : 0, players: { ready: !!parts, near: parts ? parts.players.near() : 0 } }),
    gpu() { const gl = renderer.getContext(), e = gl.getExtension("WEBGL_debug_renderer_info"); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : ""; },
    dispose() { pipe.dispose(); renderer.dispose(); renderer.forceContextLoss(); },
  };
}
