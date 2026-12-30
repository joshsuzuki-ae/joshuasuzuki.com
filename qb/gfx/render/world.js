// The new renderer, behind the interface of js/gameday/world.js. Games
// reach it through js/gameday/gfx-gate.js. Creating it starts fetching
// assets; prepare(theme, snap), or the first draw(), builds the world for
// that theme. draw() returns nothing until the build is done.
import { THREE, CENTER_X } from "./shared.js";
import { loadAssets, withoutSky } from "./assets.js";
import { createLighting } from "./lighting.js";
import { createPipeline } from "./pipeline.js";
import { resolveLook, lookName } from "./looks/index.js";
import { buildKey, spotOf, createFollower, boardFrame, crowdCheer, createStore, createHolder, disposeTree, texturesIn, watchShaders } from "./follow.js";
import { recordedFall } from "./fall.js";
import { readBody, progressed, loadProgress } from "./progress.js";
import { createTurf, sharedTurfMaps, WEAR } from "../turf/turf.js";
import { createStadium, BOWL } from "./stadium.js";
import { createCrowd, loadCrowdAssets } from "./crowd.js";
import { createSideline, loadSideline } from "../sideline/index.js";
import { crewSpots, crewDown } from "../sideline/layout.js";
import { createClearance } from "../camera/clearance.js";
import { createOverlay } from "../overlay/index.js";
import { createPlayers, loadPlayers } from "../anim/players.js";
import { carried } from "../../js/gameday/world.js";
import { createSteadyEye } from "../../js/gameday/interpolate.js";
import { wonBy } from "../../js/gameday/motion.js";
import { isSoftwareRenderer } from "../../js/gameday/policy.js";
import { createStages } from "./progress.js";
import { createSlicer, settleShaders, STOPPED } from "../perf/pace.js";
import { playerModels, createSkies, fetchLook } from "../perf/load.js";
import { enterWorld, createProgramKeeper, materialsIn, freeMarkedGeometry, texturesFor, uploadAll, freeLate, sharedIn, modelsOf } from "../perf/memory.js";

export { THREE, WEAR };

// No change between these recompiles a shader. `samples` stays the same
// throughout: a new count makes some GPUs rebuild every pipeline, which
// held the picture for a third of a second.
export const LEVELS = [
  { level: 0, scale: 1, samples: 4, ao: true, bloom: true, shadow: 2048, near: 10, turf: "high" },
  { level: 1, scale: 0.85, samples: 4, ao: true, bloom: true, shadow: 2048, near: 6, turf: "medium" },
  { level: 2, scale: 0.7, samples: 4, ao: false, bloom: true, shadow: 1024, near: 3, turf: "low" },
];

export { loadProgress };

const hasPlayers = (s) => !!(s && s.offense && s.qb);

const crewOf = (s) => `${crewDown(s)}:${crewSpots(s).map((p) => p[1]).join(",")}`;
const gpuOf = (gl) => { const e = gl.getExtension("WEBGL_debug_renderer_info"); return e ? String(gl.getParameter(e.UNMASKED_RENDERER_WEBGL)) : ""; };

// opts:
//   theme, snap   build at once with these (optional)
//   live()        the snap a host will draw next, asked when a build
//                 began without one
//   look          a look's name or object, in place of the theme's
//   strict        throw when only a software renderer is to be had
//   cheerCrowd, precipitation   as js/gameday/world.js
//   overlay   false leaves out the art on the turf
//   wear, dense, anim, preserve            set dressing and capture
export function createWorld(canvas, { theme, snap, live = null, look: pinned, strict = false, cheerCrowd = true, precipitation = true, preserve = false, overlay: cues = true, dense, wear, anim = {} } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, stencil: false, powerPreference: "high-performance", preserveDrawingBuffer: preserve, failIfMajorPerformanceCaveat: !!strict });
  const gpu = gpuOf(renderer.getContext());
  if (strict && isSoftwareRenderer(gpu)) {
    renderer.dispose(); renderer.forceContextLoss();
    throw new Error("gfx: software rendering");
  }
  const shaders = watchShaders(renderer);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene();
  const pipe = createPipeline(renderer);
  const aniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  const options = { cheerCrowd, precipitation };
  let W = 1, H = 1, ratio = 1, level = 0, last = {}, lost = null, gone = false, wearing = wear, ready = null, seated = null;

  const life = enterWorld(), stages = createStages(), shared = new Map();
  let arrived = 0;
  const note = (data, inside = data) => {
    const found = life.note(data, inside);
    if (!gone) shared.set(data, found);
    return data;
  };
  const counted = (load, inside) => async () => { const got = await withoutSky(load); progressed(); arrived++; return note(got, inside ? inside(got) : got); };
  const store = createStore({
    assets: counted(() => loadAssets(aniso)),
    players: counted(() => loadPlayers(false, anim.models || anim.data ? anim : { ...anim, data: playerModels({ readBody, progressed }) }), modelsOf),
    crowd: counted(() => loadCrowdAssets()),
    sideline: counted(() => loadSideline()),
  });
  store.all().catch(() => {});
  const skies = createSkies();

  const onContextLost = (e) => { e.preventDefault(); if (!gone && lost) lost(); };
  canvas.addEventListener("webglcontextlost", onContextLost);

  let overlay = null, built = null;
  const size = () => {
    const L = LEVELS[level];
    const w = Math.max(1, Math.round(W * ratio * L.scale)), h = Math.max(1, Math.round(H * ratio * L.scale));
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    pipe.resize(w, h, L);
    if (built) grade(built);
  };
  const grade = (b) => {
    const L = LEVELS[level];
    b.light.quality(L.shadow); b.players.setNear(L.near); b.turf.quality(L.turf);
    if (b.extra && b.extra.quality) b.extra.quality(level, L);
  };

  const lens = new THREE.PerspectiveCamera(60, 1.6, 0.1, 1200);
  lens.up.set(0, 0, 1);
  // What the build under way does when capture() asks it to compile.
  let warming = null;
  const compile = (meshes) => (warming ? warming(meshes) : compileNow(meshes));
  function compileNow(meshes) {
    if (!meshes.length) return null;
    if (renderer.extensions.has("KHR_parallel_shader_compile")) return pipe.compile(meshes, lens, scene);
    const some = new THREE.Object3D();
    some.traverse = (fn) => meshes.forEach(fn);
    const was = renderer.getRenderTarget();
    renderer.setRenderTarget(pipe.target);
    renderer.compile(some, lens, scene);
    renderer.setRenderTarget(was);
    return null;
  }
  const meshesIn = (root) => {
    const out = [];
    root.traverse((o) => { if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && o.layers.test(lens.layers)) out.push(o); });
    return out;
  };

  // Starts on the programs a few materials at a time, so the page can
  // answer in between. `begun()` hears once all have started.
  async function compileAll(meshes, rest, alive, begun) {
    const jobs = [], seen = new Set();
    let batch = [], first = true;
    const flush = async () => {
      if (!batch.length || !alive()) return;
      let job;
      if (first || !renderer.extensions.has("KHR_parallel_shader_compile")) job = compileNow(batch);
      else {
        // (The pipeline's own passes started with the first.)
        const these = batch, some = new THREE.Object3D(), was = renderer.getRenderTarget();
        some.traverse = (fn) => these.forEach(fn);
        renderer.setRenderTarget(pipe.target);
        try { job = renderer.compileAsync(some, lens, scene); } finally { renderer.setRenderTarget(was); }
      }
      first = false;
      if (job) { job.catch?.(() => {}); jobs.push(job); }
      batch = [];
      seen.clear();
      progressed();
      await rest();
    };
    try {
      for (const o of meshes) {
        batch.push(o);
        for (const m of [].concat(o.material || [])) seen.add(m);
        if (seen.size >= 6) await flush();
      }
      await flush();
    } finally { begun(); }
    return Promise.all(jobs);
  }

  // Keeps compiled programs alive across a rebuild, so they are still
  // there for the new one.
  const programs = createProgramKeeper(renderer), ownedBy = new WeakMap();

  async function build(key, { theme: t, snap: s }, alive) {
    stages.begin("assets");
    stages.creep("assets", 2500);
    const turfShared = sharedTurfMaps(8);
    life.note(turfShared, null);
    const maps = Promise.resolve(turfShared.ready).then((m) => { arrived++; return note(m); });
    maps.catch(() => {});
    const looking = fetchLook(resolveLook(pinned, t), { aniso, theme: t, skies }).then((f) => { arrived++; if (f.own) life.note(f.own, f.own, true); return f; });
    const [[assets, loaded, crowdData, sidelineData, turfMaps], found] = await Promise.all([store.all().then(async (a) => [...a, await maps]), looking]);
    let look = found.look;
    const own = found.own;
    progressed();
    if (!alive()) return null;
    pipe.restyle({ ...look.pipe, exposure: look.exposure }, look.grade);
    if (look.setup) look = { ...look, ...(await look.setup({ renderer, scene, settings: pipe.settings, theme: t, loaded: own, aniso, options })) };
    const sky = await (look === found.look ? found.sky : skies.get(look));
    progressed();
    if (!alive()) return null;
    const lit = { ...assets, sky };
    pipe.restyle({ ...look.pipe, exposure: look.exposure }, look.grade);
    size();
    stages.at("build");
    const rest = createSlicer(20, alive);

    const spot = spotOf(s);
    const b = { theme: t, look, spot, assets: lit, frame: { seat: null, steady: createSteadyEye(), steadyAt: 0, cone: null, coneAt: 0, cheer: 0, cheerAt: null, ms: 0, fresh: true } };
    const undo = [];
    b.free = () => { for (const fn of undo.reverse()) fn(); undo.length = 0; };
    let warmed = null;
    try {
      b.light = createLighting(renderer, scene, lit, look);
      undo.push(() => b.light.dispose());
      const light = b.light;
      b.turf = createTurf({ light, assets: lit, theme: t, aniso, maps: turfMaps, bounds: { w: BOWL.hw * 2 + 4, h: BOWL.hl * 2 + 4 }, wear: wearing ?? look.wear ?? "light" });
      undo.push(() => b.turf.dispose());
      stages.at("build", 0.3);
      await rest();
      b.stadium = createStadium({ light, assets: lit, theme: t, snap: spot });
      undo.push(() => b.stadium.dispose());
      stages.at("build", 0.55);
      await rest();
      b.crowd = createCrowd({ light, assets: lit, seats: b.stadium.seats, theme: t, density: dense, data: crowdData });
      undo.push(() => b.crowd.dispose());
      stages.at("build", 0.65);
      await rest();
      b.sideline = createSideline({ light, theme: t, snap: spot, loaded: sidelineData });
      undo.push(() => b.sideline.dispose());
      stages.at("build", 0.8);
      await rest();
      const owned = new Set();
      const std = (p, o) => { const m = light.std(p, o); owned.add(m); return m; };
      b.players = createPlayers({ light: { ...light, std, shade: (m, o) => (owned.add(m), light.shade(m, o)) }, theme: t, loaded, aniso });
      const kept = new Set(), keptGeometry = [];
      const ownFound = own ? sharedIn(own) : null;
      for (const d of [assets, loaded, crowdData, sidelineData, turfMaps, own]) {
        const f = d && (d === own ? ownFound : shared.get(d));
        if (f) { for (const x of f.textures) kept.add(x); keptGeometry.push(...f.geometry); }
      }
      undo.push(() => {
        // (Read again: a squad may add shared textures to its data.)
        const keep = texturesIn(modelsOf(loaded), new Set([...kept, ...keptGeometry]));
        disposeTree(b.players.group, keep);
        for (const m of owned) { if (m.map && !keep.has(m.map)) m.map.dispose(); m.dispose(); }
      });
      b.ball = b.players.group.getObjectByName("football") || null;
      scene.add(b.players.group, b.turf.mesh, b.sideline.group, b.stadium.group, b.crowd.mesh);
      if (look.build) {
        b.extra = (await look.build({ renderer, scene, light, parts: b, theme: t, snap: spot, loaded: own, settings: pipe.settings, options })) || null;
        if (b.extra) {
          if (b.extra.group) scene.add(b.extra.group);
          undo.push(() => { b.extra.group?.removeFromParent(); b.extra.dispose?.(); });
        }
      }
      await rest();
      light.finish(scene);
      freeMarkedGeometry(scene, keptGeometry);
      const hidden = (b.extra && b.extra.hide) || [];
      b.bake = () => {
        const was = hidden.map((h) => h.visible);
        hidden.forEach((h) => (h.visible = false));
        light.bake();
        hidden.forEach((h, i) => (h.visible = was[i]));
      };
      b.bake();
      progressed();
      await rest();
      light.follow(CENTER_X, spot.los);
      lens.position.set(CENTER_X, spot.los - 12, 6);
      lens.lookAt(CENTER_X, spot.los + 10, 0);
      lens.updateMatrixWorld(true);
      // Dress the players now, so their programs compile with the rest.
      const soon = hasPlayers(s) ? s : live && live();
      const dress = hasPlayers(soon) ? soon : hasPlayers(seated) ? seated : null;
      if (dress) b.players.update({ state: dress, theme: t, now: 0, cut: true, scale: 1 }, lens, pipe.target.height);
      freeMarkedGeometry(b.players.group);
      stages.at("shaders");
      stages.creep("shaders", 1500);
      await rest();
      const materials = () => materialsIn(scene, new Set(owned));
      ownedBy.set(b, materials);
      // Programs compile and textures go up side by side, in slices.
      // Inside capture() nothing may throw, or its first probe stays behind.
      const warm = (meshes = meshesIn(scene)) => (warmed ||= (async () => {
        const calm = createSlicer(20);
        let begun;
        const started = new Promise((r) => (begun = r));
        // Asked to draw nothing, the overlay starts on its program. (A
        // pipeline with adopt() sees to that itself.)
        if (cues && !pipe.adopt && alive() && renderer.extensions.has("KHR_parallel_shader_compile")) {
          overlay ||= createOverlay({ renderer });
          const was = renderer.getRenderTarget();
          renderer.setRenderTarget(null);
          try { overlay.draw(renderer, lens, { depth: null, width: 1, height: 1 }); } finally { renderer.setRenderTarget(was); }
        }
        const compiled = compileAll(meshes, calm, alive, begun);
        compiled.catch(() => {});
        await started;
        if (alive()) {
          const sets = [light.U, light.more, look.hook && look.hook.uniforms, ...[b.turf, b.stadium, b.crowd, b.sideline, b.players, b.extra].map((p) => p && p.uniforms)];
          // Without a snap to dress, the players' maps go up all the same.
          const ahead = dress ? [] : (shared.get(loaded) || { textures: [] }).textures;
          const list = texturesFor(renderer, materials(), sets, [sky, ...kept], ahead);
          await uploadAll(renderer, list, () => (alive() ? calm() : Promise.reject(STOPPED)), (k) => stages.at("shaders", 0.1 + 0.5 * k), kept).catch((e) => { if (e !== STOPPED) throw e; });
        }
        await compiled;
        await calm();
      })());
      warming = warm;
      b.turf.quality(0);
      const hide = [b.players.group, ...hidden];
      progressed();
      await light.capture(hide, [CENTER_X, spot.los], () => compile(meshesIn(scene)));
      progressed();
      warming = null;
      if (alive() || warmed) await warm();
      await settleShaders(renderer, rest, stages);
      if (!alive()) throw new Error("cancelled");
      b.clear = createClearance(b.sideline.obstacles());
      b.follow = createFollower(spot, crewOf);
      overlay ||= createOverlay({ renderer });
      built = b;
      grade(b);
      // One unseen frame uploads geometry and makes the shadow programs.
      b.sideline.update(0, lens);
      pipe.render(scene, lens, overlay.draw);
      // With no snap yet the next frame may be a while off.
      if (!dress) { renderer.setRenderTarget(null); renderer.clear(); }
      freeLate(renderer, materials(), kept);
      stages.at("ready", 1);
      shaders.settle();
      return b;
    } catch (e) {
      if (built === b) built = null;
      warming = null;
      if (warmed) await warmed.catch(() => {});
      b.free();
      scene.clear();
      throw e;
    }
  }
  const holder = createHolder({
    build,
    free(b) {
      const release = gone ? () => {} : programs.hold(ownedBy.get(b)());
      built = null;
      b.free();
      release();
    },
  });
  const track = (p) => {
    if (p && p !== ready && !holder.state.ready) {
      stages.begin("assets");
      const over = () => { if (ready === p) stages.end(); };
      p.then(over, over);
    }
    return (ready = p);
  };
  const seat = (s) => { if (s && !gone && (hasPlayers(s) || !hasPlayers(seated))) seated = s; };
  const prepare = (t, s = null) => {
    if (gone) return Promise.resolve(null);
    seat(s);
    return track(holder.need(buildKey(t, lookName(pinned, t)), { theme: t, snap: s || seated }));
  };
  const quiet = (p) => { if (p) p.catch(() => {}); return p; };
  if (theme) quiet(prepare(theme, snap));

  function moveTo(b, c) {
    b.spot = c.spot;
    if (c.moved) b.sideline.setSnap(c.spot);
    if (c.moved || c.board) b.stadium.setSnap(c.spot);
    if (c.moved || c.fresh) b.turf.clearWear();
    if (c.crew) { b.bake(); b.clear = createClearance(b.sideline.obstacles()); }
  }

  const v = new THREE.Vector3();
  const nothing = () => ({ players: new Map(), ball: null });
  return {
    get ready() { return ready; },
    prepare,
    // A snap about to be drawn, for a build that began without one.
    seat,
    get isReady() { return !!built; },
    // { stage, share } while a build is under way, else null.
    get progress() {
      const p = stages.now;
      if (p && p.stage === "assets") { stages.at("assets", Math.min(0.9, arrived / 6)); return stages.now; }
      return p;
    },
    get error() { return holder.state.error; },
    levels: LEVELS.length,
    scene, renderer, settings: pipe.settings,
    get parts() { return built; },
    get look() { return built ? built.look : null; },
    camera({ fov = 50, near = 0.3, far = 1200 } = {}) {
      const c = new THREE.PerspectiveCamera(fov, W / H, near, far);
      c.up.set(0, 0, 1);
      return c;
    },
    resize(w, h, r = 1) {
      w = Math.max(1, w); h = Math.max(1, h);
      if (w === W && h === H && r === ratio && pipe.target) return;
      W = w; H = h; ratio = r; size();
    },
    // draw() follows the snap by itself; this moves ahead of a frame.
    setSnap(next) { const c = built && built.follow(next); if (c) moveTo(built, c); },
    // For createReplay(): where the sun is and what stands by the field.
    get staging() { return built ? { sun: built.look.stageSun === false ? null : built.look.yaw, clear: built.clear } : { sun: null, clear: null }; },
    // The far main screen: { at: [x, y, z], w, h }.
    get board() { return built ? built.stadium.screens[0] : null; },
    // True when replays show only the contact these players played live.
    get records() { return !!(built && built.players.core && built.players.core.contact); },
    // Animates a live frame unseen, to record its contact.
    rehearse(frame) { if (built && built.players.core) built.players.core.update(frame); },
    fall(state, scale = 1) { return built ? recordedFall(built.players.core, state, scale) : null; },
    setWear(w) { wearing = w; if (built) built.turf.wear(w); },
    setQuality(i) { const k = Math.max(0, Math.min(LEVELS.length - 1, i | 0)); if (k !== level) { level = k; size(); } },
    draw(frame, camera) {
      const s = frame.state, now = frame.now || 0;
      if (frame.theme && !gone && built?.theme !== frame.theme) quiet(prepare(frame.theme, s));
      const b = built;
      if (camera.aspect !== W / H) { camera.aspect = W / H; camera.updateProjectionMatrix(); }
      camera.updateMatrixWorld(true);
      if (!b || gone) return nothing();
      const F = b.frame;
      if (F.fresh) { F.fresh = false; frame = { ...frame, cut: true }; }
      const c = b.follow(boardFrame(frame));
      if (c) moveTo(b, c);
      const out = b.players.update(frame, camera, pipe.target.height);
      F.ms = F.ms ? F.ms * 0.95 + b.players.ms * 0.05 : b.players.ms;
      const core = b.players.frame;
      const me = frame.eyes === undefined ? null : out.info.get(frame.eyes);
      if (frame.steadyEye && me && me.eye && s.byId[frame.eyes]) {
        const p = s.byId[frame.eyes];
        const lead = Math.min(0.05, Math.max(0, frame.tape ? frame.tape.fraction / 60 : frame.lead || 0));
        const bx = p.x + (p.vx || 0) * lead, by = p.y + (p.vy || 0) * lead;
        const phase = frame.tape ? frame.tape.phase : s.phase;
        const fresh = !!frame.cut || !F.seat || F.seat.id !== frame.eyes;
        const o = F.steady.place(me.eye[0] - bx, me.eye[1] - by, Math.min(0.1, Math.max(0, now - F.steadyAt)), phase === "air" || phase === "yac", fresh);
        F.steadyAt = now;
        if (o[0] !== me.eye[0] - bx || o[1] !== me.eye[1] - by) me.eye = [bx + o[0], by + o[1], me.eye[2]];
      }
      const to = me && F.seat && F.seat.id === frame.eyes ? carried([camera.position.x, camera.position.y], F.seat.eye, me.eye) : null;
      if (to) { camera.position.x = to[0]; camera.position.y = to[1]; camera.updateMatrixWorld(true); }
      F.seat = me ? { id: frame.eyes, eye: me.eye } : null;

      b.turf.lines(s, frame.lines !== false && !(cues && overlay.ownsLines));
      b.turf.contact(out.list, frame.scale || 1, undefined, frame.focus && (frame.eyes !== undefined || frame.replay || frame.contactReplay) ? frame.focus : null);
      // Say where the ball is drawn; the turf's own search expects the older one.
      if (b.ball) b.turf.ball(out.ballAt ? b.ball : null);
      // The shown cone turns smoothly; what is seen still follows the simulation.
      const vis = frame.vision && frame.vision.v;
      if (vis) {
        const dt = Math.max(0, Math.min(0.1, now - F.coneAt));
        F.cone = F.cone === null || frame.cut ? vis.angle : F.cone + Math.atan2(Math.sin(vis.angle - F.cone), Math.cos(vis.angle - F.cone)) * (1 - Math.exp(-dt * 18));
        F.coneAt = now;
        const lead = frame.lead || 0;
        b.light.vision({ ...vis, x: vis.x + (s.qb.vx || 0) * lead, y: vis.y + (s.qb.vy || 0) * lead, angle: F.cone });
      } else { F.cone = null; b.light.vision(null); }
      const focus = frame.focus || [s.qb.x, s.qb.y + 10];
      b.light.follow(focus[0], focus[1]);

      const ctx = core && core.ctx, play = (core && core.play) || s;
      const won = ctx && play.phase === "dead" && !ctx.replay ? wonBy(play) : null;
      const want = crowdCheer({ cheer: frame.cheer || 0, won, road: !!b.theme.road, cheers: cheerCrowd });
      F.cheer = F.cheerAt === null || frame.cut ? want : F.cheer + (want - F.cheer) * (1 - Math.exp(-Math.min(0.1, Math.max(0, now - F.cheerAt)) * 2));
      F.cheerAt = now;
      b.crowd.update(now, F.cheer);
      b.sideline.hideNearPost(!!frame.hideNearPost);
      b.sideline.update(now, camera);
      if (b.extra && b.extra.update) b.extra.update(frame, camera, { focus, out, core, height: pipe.target.height, level });
      if (cues) overlay.update(frame, core, { look: b.look, camera, parts: b, out });
      if (!frame.blind) last = pipe.render(scene, camera, cues ? overlay.draw : null);
      shaders.check();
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
    retryPlayers() { quiet(track(holder.retry())); },
    stats() {
      const L = LEVELS[level];
      return {
        calls: 0, triangles: 0, ...last, rung: level, scale: L.scale, shadow: L.shadow,
        width: pipe.target ? pipe.target.width : 0, height: pipe.target ? pipe.target.height : 0,
        look: built ? built.look.id : null, crowd: built ? built.crowd.count : 0, playersMs: built ? built.frame.ms : 0,
        players: { as: "skinned", near: built ? built.players.near() : 0, motion: "captured", bytes: 0, ...holder.state },
      };
    },
    gpu: () => gpu,
    dispose() {
      if (gone) return;
      gone = true;
      const end = () => {
        if (overlay) overlay.dispose();
        overlay = null;
        programs.clear();
        pipe.dispose();
        const dead = renderer.getContext().isContextLost();
        renderer.dispose();
        if (!dead) renderer.forceContextLoss();
      };
      canvas.removeEventListener("webglcontextlost", onContextLost);
      const waiting = holder.close();
      // An unfinished build finds out it is unwanted at its next step.
      end();
      // Whoever still holds this object holds none of its assets.
      ready = seated = lost = built = null;
      stages.end();
      scene.clear();
      scene.environment = null;
      store.drop();
      skies.clear();
      shared.clear();
      life.leave();
      return waiting;
    },
  };
}
