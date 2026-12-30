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
import { createLink, prepareStadium } from "../stadium/link.js";
import { createCrowd, loadCrowdAssets } from "./crowd.js";
import { createSideline, loadSideline } from "../sideline/index.js";
import { crewSpots, crewDown } from "../sideline/layout.js";
import { createClearance } from "../camera/clearance.js";
import { createFpReplay } from "../camera/fp-replay.js";
import { createOverlay } from "../overlay/index.js";
import { createPlayers, loadPlayers } from "../anim/players.js";
import { carried } from "../../js/gameday/world.js";
import { createSteadyEye } from "../../js/gameday/interpolate.js";
import { wonBy } from "../../js/gameday/motion.js";
import { isSoftwareRenderer } from "../../js/gameday/policy.js";
import { createStages } from "./progress.js";
import { playerModels, createSkies } from "../perf/load.js";
import { materialsIn, freeMarkedGeometry, sharedIn, modelsOf } from "../perf/memory.js";
import { createHooks } from "../perf/hooks.js";
import { createCompiler, settleShaders } from "../perf/compile.js";
import { buildSlicer, warmBuild, firstFrame } from "../perf/stalls.js";
import { gather, dressFor } from "../perf/start.js";
import { createProgramKeeper, freeBuild } from "../perf/rebuild.js";
import { enterWorld, freePlayers } from "../perf/life.js";
import { drawnScale, keptShare } from "../perf/frame.js";
import { FULL } from "../../js/gameday/weight.js";
import { levelFor } from "../weight/pipeline.js";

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
export function createWorld(canvas, { theme, snap, live = null, look: pinned, strict = false, cheerCrowd = true, precipitation = true, preserve = false, overlay: cues = true, dense, wear, anim = {}, weight = FULL } = {}) {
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

  let overlay = null, built = null, drawn = LEVELS[level];
  const size = () => {
    const L = levelFor(LEVELS[level], weight.lean), k = drawnScale(L, W, H, ratio);
    // The pipeline judges samples by the full size, so it is told the
    // share really drawn.
    drawn = k === L.scale ? L : { ...L, scale: k };
    if (L.lean) L.lean.kept = keptShare(L, k, W, H, ratio);
    const w = Math.max(1, Math.round(W * ratio * k)), h = Math.max(1, Math.round(H * ratio * k));
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    pipe.resize(w, h, drawn);
    if (built) grade(built);
  };
  const grade = (b) => {
    const L = drawn.lean ? drawn : LEVELS[level];
    b.light.quality(L.shadow); b.players.setNear(L.near); b.turf.quality(L.turf);
    b.link?.quality(level);
    b.players.squad?.quality?.(level);
    if (b.extra && b.extra.quality) b.extra.quality(level, L);
    hooks.graded(b, level, L);
  };

  const lens = new THREE.PerspectiveCamera(60, 1.6, 0.1, 1200);
  lens.up.set(0, 0, 1);
  // What the build under way does when capture() asks it to compile.
  let warming = null;
  const compile = (meshes) => (warming ? warming(meshes) : compileNow(meshes));
  const compiler = createCompiler({ renderer, scene, pipe, lens });
  const compileNow = (m) => compiler.now(m), meshesIn = (r) => compiler.meshesIn(r);

  // Keeps compiled programs alive across a rebuild, so they are still
  // there for the new one.
  const programs = createProgramKeeper(renderer), ownedBy = new WeakMap();
  const world = {
    renderer, scene, pipe, lens, canvas, gpu, aniso, stages, store, skies, shared, life, programs, shaders, compiler,
    weight, options, cues, pinned, live, anim, levels: LEVELS,
    get built() { return built; }, get level() { return level; }, get size() { return { w: W, h: H, ratio }; },
    get overlay() { return overlay; }, get gone() { return gone; }, get seated() { return seated; },
    makeOverlay: () => (overlay ||= createOverlay({ renderer })), resize: () => size(),
  };
  const hooks = createHooks(world);
  const unweigh = weight.on(() => { if (!gone && pipe.target) size(); });
  let builds = 0;

  async function build(key, { theme: t, snap: s }, alive) {
    const job = { key, theme: t, snap: s, alive, again: builds++ > 0 };
    await hooks.begin(job);
    stages.begin("assets");
    stages.creep("assets", 2500);
    const turfShared = sharedTurfMaps(8, key);
    life.note(turfShared, null);
    const maps = Promise.resolve(turfShared.ready).then((m) => { arrived++; return note(m); });
    maps.catch(() => {});
    const { data, found } = await gather(world, job, { maps, looking: resolveLook(pinned, t), arrived: () => arrived++ });
    const { assets, players: loaded, crowd: crowdData, sideline: sidelineData, turf: turfMaps } = data;
    job.data = data;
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
    await prepareStadium(t, lit, aniso);
    if (!alive()) return null;
    pipe.restyle({ ...look.pipe, exposure: look.exposure }, look.grade);
    size();
    stages.at("build");
    const rest = (job.rest = buildSlicer(alive));

    const spot = spotOf(s);
    const b = { theme: t, look, spot, assets: lit, frame: { seat: null, steady: createSteadyEye(), steadyAt: 0, cone: null, coneAt: 0, cheer: 0, cheerAt: null, ms: 0, fresh: true } };
    const undo = (job.undo = []);
    b.free = () => { for (const fn of undo.reverse()) fn(); undo.length = 0; };
    let warmed = null;
    try {
      await hooks.loaded(b, job);
      b.light = createLighting(renderer, scene, lit, look);
      undo.push(() => b.light.dispose());
      const light = b.light;
      await hooks.part("light", b, job);
      b.turf = createTurf({ light, assets: lit, theme: t, aniso, maps: turfMaps, bounds: { w: BOWL.hw * 2 + 4, h: BOWL.hl * 2 + 4 }, wear: wearing ?? look.wear ?? "light" });
      undo.push(() => b.turf.dispose());
      await hooks.part("turf", b, job);
      stages.at("build", 0.3);
      await rest();
      b.stadium = createStadium({ light, assets: lit, theme: t, snap: spot });
      undo.push(() => b.stadium.dispose());
      await hooks.part("stadium", b, job);
      stages.at("build", 0.55);
      await rest();
      b.crowd = createCrowd({ light, assets: lit, seats: b.stadium.seats, theme: t, density: dense, data: crowdData });
      undo.push(() => b.crowd.dispose());
      await hooks.part("crowd", b, job);
      stages.at("build", 0.65);
      await rest();
      b.sideline = createSideline({ light, theme: t, snap: spot, loaded: sidelineData });
      undo.push(() => b.sideline.dispose());
      await hooks.part("sideline", b, job);
      stages.at("build", 0.8);
      await rest();
      const owned = (job.owned = new Set());
      const std = (p, o) => { const m = light.std(p, o); owned.add(m); return m; };
      b.players = createPlayers({ light: { ...light, std, shade: (m, o) => (owned.add(m), light.shade(m, o)) }, theme: t, loaded, aniso });
      const kept = (job.kept = new Set()), keptGeometry = (job.keptGeometry = []);
      const ownFound = own ? sharedIn(own) : null;
      for (const d of [assets, loaded, crowdData, sidelineData, turfMaps, own]) {
        const f = d && (d === own ? ownFound : shared.get(d));
        if (f) { for (const x of f.textures) kept.add(x); keptGeometry.push(...f.geometry); }
      }
      undo.push(() => freePlayers(b.players, loaded, kept, keptGeometry, owned));
      await hooks.part("players", b, job);
      b.ball = b.players.group.getObjectByName("football") || null;
      scene.add(b.players.group, b.turf.mesh, b.sideline.group, b.stadium.group, b.crowd.mesh);
      if (look.build) {
        b.extra = (await look.build({ renderer, scene, light, parts: b, theme: t, snap: spot, loaded: own, settings: pipe.settings, options })) || null;
        if (b.extra) {
          if (b.extra.group) scene.add(b.extra.group);
          undo.push(() => { b.extra.group?.removeFromParent(); b.extra.dispose?.(); });
        }
      }
      await hooks.made(b, job);
      await rest();
      light.finish(scene);
      freeMarkedGeometry(scene, keptGeometry);
      const hidden = (job.hidden = (b.extra && b.extra.hide) || []);
      b.bake = () => {
        const was = hidden.map((h) => h.visible);
        hidden.forEach((h) => (h.visible = false));
        light.bake();
        hidden.forEach((h, i) => (h.visible = was[i]));
      };
      b.bake();
      await hooks.lit(b, job);
      progressed();
      await rest();
      light.follow(CENTER_X, spot.los);
      lens.position.set(CENTER_X, spot.los - 12, 6);
      lens.lookAt(CENTER_X, spot.los + 10, 0);
      lens.updateMatrixWorld(true);
      // Dress the players now, so their programs compile with the rest.
      const dress = (job.dress = await dressFor(world, job));
      if (dress) b.players.update({ state: dress, theme: t, now: 0, cut: true, scale: 1 }, lens, pipe.target.height);
      freeMarkedGeometry(b.players.group);
      stages.at("shaders");
      stages.creep("shaders", 1500);
      const materials = (job.materials = () => materialsIn(scene, new Set(owned)));
      ownedBy.set(b, materials);
      await hooks.dressed(b, job);
      await rest();
      const warm = (meshes = meshesIn(scene)) => (warmed ||= warmBuild(world, b, job, meshes));
      warming = warm;
      b.turf.quality(0);
      const hide = [b.players.group, ...hidden];
      progressed();
      if (cues) pipe.adopt(overlay ||= createOverlay({ renderer }));
      await light.capture(hide, [CENTER_X, spot.los], () => compile(meshesIn(scene)));
      progressed();
      warming = null;
      if (alive() || warmed) await warm();
      await settleShaders(renderer, rest, stages);
      await hooks.compiled(b, job);
      if (!alive()) throw new Error("cancelled");
      b.clear = createClearance(b.sideline.obstacles());
      b.follow = createFollower(spot, crewOf);
      b.link = createLink(b, { calm: !cheerCrowd });
      overlay ||= createOverlay({ renderer });
      built = b;
      grade(b);
      await firstFrame(world, b, job);
      await hooks.ready(b, job);
      stages.at("ready", 1);
      shaders.settle();
      return b;
    } catch (e) {
      if (built === b) built = null;
      warming = null;
      if (warmed) await warmed.catch(() => {});
      hooks.failed(b, job, e);
      b.free();
      scene.clear();
      throw e;
    }
  }
  const holder = createHolder({
    build,
    free(b) {
      hooks.freeing(b);
      built = null;
      freeBuild(b, programs, ownedBy.get(b), gone);
      hooks.freed(b);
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
    if (c.crew) { if (!b.sideline.ownShade) b.bake(); b.clear = createClearance(b.sideline.obstacles()); }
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
    setSnap(next) { const c = built && built.follow(next); if (c) { moveTo(built, c); hooks.moved(built, c); } },
    // For createReplay(): where the sun is and what stands by the field.
    get staging() { return built ? { sun: built.look.stageSun === false ? null : built.look.yaw, clear: built.clear } : { sun: null, clear: null }; },
    // The far main screen: { at: [x, y, z], w, h }.
    get board() { return built ? built.stadium.screens[0] : null; },
    // True when replays show only the contact these players played live.
    get records() { return !!(built && built.players.core && built.players.core.contact); },
    // Animates a live frame unseen, to record its contact.
    rehearse(frame) { if (built && built.players.core) built.players.core.update(frame); },
    fall(state, scale = 1) { return built ? recordedFall(built.players.core, state, scale) : null; },
    fpReplay(state, frames, o) { return createFpReplay(this, state, frames, o); },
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
      if (c) hooks.moved(b, c);
      hooks.before(b, frame, camera);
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
      const to = me && F.seat && F.seat.id === frame.eyes ? carried([camera.position.x, camera.position.y], F.seat.eye, me.eye, frame) : null;
      if (to) { camera.position.x = to[0]; camera.position.y = to[1]; camera.updateMatrixWorld(true); }
      F.seat = me ? { id: frame.eyes, eye: me.eye } : null;

      b.turf.lines(s, frame.lines !== false && !(cues && overlay.ownsLines));
      b.turf.contact(out.list, frame.scale || 1, undefined, frame.focus && (frame.eyes !== undefined || frame.replay || frame.contactReplay) ? frame.focus : null);
      // Say where the ball is drawn; the turf's own search expects the older one.
      if (b.ball) b.turf.ball(out.ballAt ? b.ball : null);
      if (b.turf.frame) b.turf.frame(frame, camera, out);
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
      b.light.frame(frame, camera, { out, level }); pipe.frame(frame, camera);

      const ctx = core && core.ctx, play = (core && core.play) || s;
      const won = ctx && play.phase === "dead" && !ctx.replay ? wonBy(play) : null;
      const want = crowdCheer({ cheer: frame.cheer || 0, won, road: !!b.theme.road, cheers: cheerCrowd });
      F.cheer = F.cheerAt === null || frame.cut ? want : F.cheer + (want - F.cheer) * (1 - Math.exp(-Math.min(0.1, Math.max(0, now - F.cheerAt)) * 2));
      F.cheerAt = now;
      b.link.frame(frame, camera, { now, cheer: F.cheer, core, height: pipe.target.height });
      b.crowd.update(now, F.cheer);
      b.sideline.hideNearPost(!!frame.hideNearPost);
      b.sideline.update(now, camera);
      if (b.extra && b.extra.update) b.extra.update(frame, camera, { focus, out, core, height: pipe.target.height, level });
      if (cues) overlay.update(frame, core, { look: b.look, camera, parts: b, out });
      hooks.frame(b, frame, camera, out);
      if (!frame.blind) last = pipe.render(scene, camera, cues ? overlay.draw : null);
      shaders.check();
      hooks.after(b, frame, camera, out);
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
      const L = drawn.lean ? drawn : LEVELS[level];
      return {
        calls: 0, triangles: 0, ...last, rung: level, scale: drawn.scale, shadow: L.shadow,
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
      unweigh();
      hooks.dispose();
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
