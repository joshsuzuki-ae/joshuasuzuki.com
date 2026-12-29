// The prototype world behind the same interface as js/gameday/world.js
// (camera, resize, setQuality, draw, screen, ground, stats, dispose), so
// either game can mount one or the other. Loading is asynchronous; draw()
// does nothing until `ready` resolves.
import { THREE, CENTER_X } from "../../render/shared.js";
import { loadAssets } from "../../render/assets.js";
import { createLighting, LOOK } from "../../render/lighting.js";
import { createPipeline } from "../../render/pipeline.js";
import { createTurf } from "../../render/turf.js";
import { createStadium as oldStadium, BOWL } from "../../render/stadium.js";
import { createStadium, loadStadium } from "./index.js";
import { createCrowd, loadCrowdAssets } from "../../render/crowd.js";
import { createSideline, loadSidelineAssets } from "../../render/sideline.js";
import { createCrowd as newCrowd, loadCrowd } from "./crowd/index.js";
import { createSideline as newSideline, loadSideline } from "./sideline/index.js";
import { createPlayers, loadPlayers } from "../../render/players.js";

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
  let W = 1, H = 1, ratio = 1, level = 0, parts = null, seat = null, last = {}, lost = null, cone = null, coneAt = 0, cheer = 0, cheerAt = null, forced = null;
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); if (lost) lost(); });

  const size = () => {
    const L = LEVELS[level];
    const w = Math.max(1, Math.round(W * ratio * L.scale)), h = Math.max(1, Math.round(H * ratio * L.scale));
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    pipe.resize(w, h, L);
    if (parts) { parts.light.quality(L.shadow); parts.players.setNear(L.near); if (parts.turf.quality) parts.turf.quality(L.blades); }
  };

  const q = new URLSearchParams(location.search), mode = q.get("mode") || "hybrid";
  const ready = (async () => {
    // ?old shows the whole prototype; ?shell=old, ?crowd=old or ?side=old one part of it.
    const fresh = (k) => !q.has("old") && q.get(k) !== "old";
    const [assets, loaded, crowdData, sidelineData, built] = await Promise.all([loadAssets(aniso), loadPlayers(standIn), fresh("crowd") ? loadCrowd() : loadCrowdAssets(), fresh("side") ? loadSideline() : loadSidelineAssets(), !fresh("shell") ? null : loadStadium({ aniso, compare: mode === "baked" || q.has("compare") })]);
    const light = createLighting(renderer, scene, assets, look);
    const turf = createTurf({ light, assets, theme, aniso, bounds: { w: BOWL.hw * 2 + 4, h: BOWL.hl * 2 + 4 } });
    const stadium = built ? createStadium({ light, assets, theme, snap, loaded: built, mode }) : oldStadium({ light, assets, theme, snap });
    const crowd = fresh("crowd") ? newCrowd({ light, assets, seats: stadium.seats, theme, density: dense, loaded: crowdData, options: JSON.parse(q.get("o") || "{}") }) : createCrowd({ light, assets, seats: stadium.seats, theme, density: dense, data: crowdData });
    const sideline = fresh("side") ? newSideline({ light, assets, theme, snap, loaded: sidelineData, model: loaded.model, material: stadium.material }) : createSideline({ light, theme, snap, model: loaded.model, material: stadium.material, data: sidelineData });
    const players = createPlayers({ light, theme, loaded, aniso });
    scene.add(players.group, turf.mesh, sideline.group, stadium.group, crowd.mesh);
    light.bake();
    light.follow(CENTER_X, snap.los);
    if (turf.quality) turf.quality(0);
    light.capture([players.group], [CENTER_X, snap.los]);
    if (q.has("nocrowd")) crowd.mesh.visible = false;
    parts = { light, turf, stadium, crowd, sideline, players, assets };
    size();
    return parts;
  })();

  const v = new THREE.Vector3();
  return {
    ready, scene, renderer, settings: pipe.settings,
    get parts() { return parts; },
    cheer(v, snapTo) { forced = v; if (snapTo) cheerAt = null; },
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
      const want = forced ?? frame.cheer ?? won;
      const jump = cheerAt === null || frame.cut;
      cheer = cheerAt === null || frame.cut ? want : cheer + (want - cheer) * (1 - Math.exp(-Math.min(0.1, Math.max(0, now - cheerAt)) * 2));
      cheerAt = now;
      parts.crowd.update(now, cheer, camera);
      if (jump && parts.crowd.settle) parts.crowd.settle(cheer);
      if (parts.sideline.update) parts.sideline.update(now, camera);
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
    stats: () => ({ ...last, rung: level, crowd: parts ? parts.crowd.count : 0, fans: parts && parts.crowd.stats, side: parts && parts.sideline.stats && (typeof parts.sideline.stats === "function" ? parts.sideline.stats() : parts.sideline.stats), players: { ready: !!parts, near: parts ? parts.players.near() : 0 } }),
    gpu() { const gl = renderer.getContext(), e = gl.getExtension("WEBGL_debug_renderer_info"); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : ""; },
    dispose() { if (parts) for (const k of ["stadium", "crowd", "sideline"]) if (parts[k].dispose) parts[k].dispose(); pipe.dispose(); renderer.dispose(); renderer.forceContextLoss(); },
  };
}
