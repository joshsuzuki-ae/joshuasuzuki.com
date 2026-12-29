// The prototype world behind the same interface as js/gameday/world.js
// (camera, resize, setQuality, draw, screen, ground, stats, dispose), so
// either game can mount one or the other. Loading is asynchronous; draw()
// does nothing until `ready` resolves.
import { THREE, CENTER_X } from "./shared.js";
import { loadAssets } from "./assets.js";
import { createLighting, LOOK } from "./lighting.js";
import { createPipeline } from "./pipeline.js";
import { createTurf, WEAR } from "../turf/turf.js";
import { createStadium, BOWL } from "./stadium.js";
import { createCrowd, loadCrowdAssets } from "./crowd.js";
import { createSideline, loadSideline } from "../sideline/index.js";
import { createClearance } from "../camera/clearance.js";
import { createPlayers, loadPlayers } from "../anim/players.js";

export { THREE, WEAR };

// No change between these recompiles a shader.
export const LEVELS = [
  { scale: 1, samples: 4, ao: true, bloom: true, shadow: 2048, near: 10, turf: "high" },
  { scale: 0.85, samples: 4, ao: true, bloom: true, shadow: 2048, near: 6, turf: "medium" },
  { scale: 0.7, samples: 2, ao: false, bloom: true, shadow: 1024, near: 3, turf: "low" },
];

// Where recorded contact lays the men brought down in a finished play,
// for createReplay(). Ends the recording of that play, so ask only on
// the way into a replay. Returns null when nobody was brought down.
function recordedFall(core, s, scale) {
  const slot = core && core.contact;
  if (!slot || !slot.recording || s.phase !== "dead") return null;
  const hz = 15, n = 42, paths = new Map();
  try {
    for (let i = 0; i <= n; i++) {
      slot.update({ state: s, live: s, dt: 0, scale, cut: !i, replay: true, deadFor: Math.max(0.02, i / hz), get: () => null });
      for (const [id, b] of slot.bodies || []) {
        if (!b || (b.kind !== "tackle" && b.kind !== "sack")) continue;
        let at = paths.get(id);
        const row = { x: b.x, y: b.y, down: b.down, pts: [b.head, b.pelvis, ...b.feet].map((p) => [p[0], p[1], p[2]]) };
        if (!at) {
          // Playback eases him in from his own pose: bridge that gap.
          const p = s.byId[id];
          at = Array.from({ length: i }, (_, j) => {
            const k = i ? j / i : 1, dx = (p.x - b.x) * (1 - k), dy = (p.y - b.y) * (1 - k);
            return { x: b.x + dx, y: b.y + dy, down: false, pts: row.pts.map((q) => [q[0] + dx, q[1] + dy, q[2]]) };
          });
          paths.set(id, at);
        }
        while (at.length <= i) at.push(row);
      }
    }
  } catch (err) {
    console.warn("[gfx] could not read the recorded fall:", err);
    return null;
  }
  if (!paths.size) return null;
  // Until the bodies have all but come to rest.
  let still = 0;
  for (const at of paths.values()) {
    while (at.length <= n) at.push(at[at.length - 1]);
    const end = at[n].pts;
    at.forEach((r, i) => { if (r.pts.some((p, j) => Math.hypot(p[0] - end[j][0], p[1] - end[j][1], p[2] - end[j][2]) > 0.25)) still = Math.max(still, (i + 1) / hz); });
  }
  return { hz, still, ids: [...paths.keys()], at: (id, t) => { const at = paths.get(id); return at ? at[Math.min(n, Math.max(0, Math.round(t * hz)))] : null; } };
}

export function createWorld(canvas, { theme, snap, look = LOOK, preserve = false, dense, standIn = false, wear = "light", anim = {} } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, stencil: false, powerPreference: "high-performance", preserveDrawingBuffer: preserve });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene();
  const pipe = createPipeline(renderer, { exposure: look.exposure });
  const aniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  let W = 1, H = 1, ratio = 1, level = 0, parts = null, seat = null, last = {}, lost = null, cone = null, coneAt = 0, cheer = 0, cheerAt = null, wearing = wear, ballMesh = null, clear = null, spot = snap;
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); if (lost) lost(); });

  const size = () => {
    const L = LEVELS[level];
    const w = Math.max(1, Math.round(W * ratio * L.scale)), h = Math.max(1, Math.round(H * ratio * L.scale));
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    pipe.resize(w, h, L);
    if (parts) { parts.light.quality(L.shadow); parts.players.setNear(L.near); parts.turf.quality(L.turf); }
  };

  // Compiles in parallel what the scene has gained since last asked.
  // Levels of detail count too, so that coming closer compiles nothing.
  const compiled = new WeakSet();
  function compile(camera) {
    const fresh = [];
    scene.traverse((o) => {
      if (!o.isMesh || !o.layers.test(camera.layers) || compiled.has(o)) return;
      compiled.add(o);
      fresh.push(o);
    });
    return fresh.length ? pipe.compile(fresh, camera, scene) : null;
  }
  let settled = false;

  const ready = (async () => {
    const [assets, loaded, crowdData, sidelineData] = await Promise.all([loadAssets(aniso), loadPlayers(standIn, anim), loadCrowdAssets(), loadSideline()]);
    const light = createLighting(renderer, scene, assets, look);
    const turf = createTurf({ light, assets, theme, aniso, bounds: { w: BOWL.hw * 2 + 4, h: BOWL.hl * 2 + 4 }, wear: wearing });
    const stadium = createStadium({ light, assets, theme, snap });
    const crowd = createCrowd({ light, assets, seats: stadium.seats, theme, density: dense, data: crowdData });
    const sideline = createSideline({ light, theme, snap, loaded: sidelineData });
    const players = createPlayers({ light, theme, loaded, aniso });
    ballMesh = players.group.getObjectByName("football") || null;
    await turf.ready; // the light captured below includes its bounce
    turf.wear(wearing);
    scene.add(players.group, turf.mesh, sideline.group, stadium.group, crowd.mesh);
    light.bake();
    light.follow(CENTER_X, snap.los);
    turf.quality(0);
    size();
    const lens = new THREE.PerspectiveCamera();
    lens.up.set(0, 0, 1);
    await light.capture([players.group], [CENTER_X, snap.los], () => compile(lens));
    clear = createClearance(sideline.obstacles());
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
    // Moves chains, scoreboard and heads to another snap in the same world.
    setSnap(next) {
      if (!parts || (next.los === spot.los && next.togo === spot.togo && next.down === spot.down)) return;
      spot = next;
      parts.sideline.setSnap(next);
      parts.stadium.setSnap(next);
      parts.turf.clearWear();
      parts.light.bake();
      clear = createClearance(parts.sideline.obstacles());
    },
    // For createReplay(): where the sun is and what stands by the field.
    get staging() { return { sun: look.yaw, clear }; },
    // True when replays show only the contact these players played live.
    get records() { return !!(parts && parts.players.core && parts.players.core.contact); },
    // Animates a live frame unseen, to record its contact.
    rehearse(frame) { if (parts && parts.players.core) parts.players.core.update(frame); },
    fall(state, scale = 1) { return parts ? recordedFall(parts.players.core, state, scale) : null; },
    setWear(w) { wearing = w; if (parts) parts.turf.wear(w); },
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
      parts.turf.contact(out.list, frame.scale || 1, undefined, frame.focus && (frame.eyes !== undefined || frame.replay || frame.contactReplay) ? frame.focus : null);
      // Say where the ball is drawn; the turf's own search expects the older one.
      if (ballMesh) parts.turf.ball(out.ballAt ? ballMesh : null);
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
      parts.sideline.update(now, camera);
      if (!frame.blind) {
        // The first update built the players: start all their programs now.
        if (!settled) { settled = true; compile(camera); }
        last = pipe.render(scene, camera);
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
    stats: () => ({ ...last, rung: level, crowd: parts ? parts.crowd.count : 0, players: { ready: !!parts, near: parts ? parts.players.near() : 0 } }),
    gpu() { const gl = renderer.getContext(), e = gl.getExtension("WEBGL_debug_renderer_info"); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : ""; },
    dispose() { pipe.dispose(); renderer.dispose(); renderer.forceContextLoss(); },
  };
}
