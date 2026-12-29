// Drives one world through the same snap and the same step sequence the
// prototype page (qb/gfx/render/main.js) uses, so every pipeline under test
// draws identical content through an identical camera.
import { DT, command, step, createSnap, autoThrowType } from "../../../js/sim/engine.js";
import { KNOBS } from "../../../js/sim/knobs.js";
import { createGame, snapSetup } from "../../../js/sim/game.js";
import { visionFor, updateMemory, rememberAll } from "../../../js/sim/vision.js";
import { resolveTheme } from "../../../js/render/teams.js";
import { cameraGoal, easePose } from "../../../js/gameday/rigs.js";
import { flightScale } from "../../../fp/js/view.js";
import { createGameCamera, createEyeCamera } from "../../render/cameras.js";

const DATE = "2027-01-12", BOOK = "reid";

export async function loadSnap() {
  const book = (await (await fetch(new URL(`../../../data/first-snaps/${DATE}.json`, import.meta.url))).json()).books[BOOK];
  const game = createGame("daily", KNOBS, { dateKey: DATE, prebuilt: book, playbook: BOOK });
  const sc = book.scenarios[0];
  const read = sc.analysis.reads.find((r) => r.id === sc.analysis.bestId) || sc.analysis.reads[0];
  const theme = resolveTheme({ playbook: BOOK, seedKey: game.seedKey, weather: game.weather, road: game.road });
  return { game, sc, read, theme };
}

// The matched shots. Each is `SHOT_LEAD` blind frames, then `settle`
// rendered frames at 60 Hz ending at time t, so temporal effects and motion
// blur see real motion on the captured frame.
export const SHOTS = {
  game: { cam: "game", t: 1.5 },
  qb1: { cam: "classic", t: 1.5 },
  run: { cam: "game", t: 4.3 },
  throw: { cam: "game", t: 3.4 },
  eyes: { cam: "eyes", t: 1.5 },
  close: { cam: "game", t: 1.2, fixed: [24, 55.5, 2.4, 30, 64, 0.9, 45] },
  stands: { cam: "game", t: 1.2, fixed: [4, 84, 3.2, 2, 128, 5, 30] },
  vision: { cam: "game", t: 1.5, vision: true },
};
export const SETTLE = 24;

// `world` follows createWorld in qb/gfx/render/world.js. Optional extras:
//   async sync()   resolves when the GPU has finished the queued work
//   image()        may return a promise of a data URL
export function createDriver(world, canvas, { game, sc, read, theme }, { width, height, ratio = 1, supersample = 1, cam = "game", vision = false } = {}) {
  const camera = world.camera({ near: 0.06 });
  let gameCam, eyeCam, classic;
  let mode = cam, useVision = vision, fixed = null;
  let s, now = 0, acc = 0, wait = 0, deadFor = 0, thrown = false, cut = true, mem = new Map(), drawn = null;
  let lastCost = 0, pan = null;

  function restart() {
    s = createSnap({ ...snapSetup(game, sc), playClock: 20 });
    s.analysis = sc.analysis;
    command(s, { type: "set" });
    acc = wait = deadFor = now = 0; thrown = false; cut = true; mem = new Map();
    gameCam = createGameCamera(); eyeCam = createEyeCamera(); classic = {};
  }
  function tick() {
    if (s.phase === "presnap") {
      const before = wait;
      wait += DT;
      if (wait >= 2 && Math.floor((wait - 2) / 0.45) !== Math.floor((before - 2) / 0.45)) command(s, { type: "hut" });
    } else if (!thrown && s.phase === "live" && s.t >= read.idealT - 1e-6) {
      thrown = true;
      command(s, { type: "throw", id: read.id, throwType: autoThrowType(s, s.byId[read.id]) });
    }
    if (s.phase === "dead") { deadFor += DT; return; }
    if (s.phase === "presnap") rememberAll(mem, s, now);
    step(s);
    if (s.phase === "live" || s.phase === "air") { const v = visionFor(s, KNOBS); if (v) updateMemory(mem, s, v, now); }
  }
  restart();

  function frame(dt, blind = false) {
    const w = width || innerWidth, h = height || innerHeight, aspect = w / h;
    now += dt;
    acc += dt;
    while (acc >= DT - 1e-9) { acc = Math.max(0, acc - DT); tick(); }
    const lead = s.phase === "live" || s.phase === "air" || s.phase === "yac" ? acc : 0;
    world.resize(w, h, ratio);
    let eyes, eyesUp = 0, focus, scale = 1, ballScale = 1.5;
    const near = mode === "eyes" ? 0.06 : 0.5;
    if (camera.near !== near) { camera.near = near; camera.updateProjectionMatrix(); }
    if (mode === "eyes") {
      ({ eyes, eyesUp, focus } = eyeCam.update(camera, s, { aspect, dt, now, cut, lead, deadFor }));
      ballScale = flightScale(s, lead);
    } else if (mode === "classic") {
      scale = 1.14; ballScale = 1.7 * scale;
      easePose(classic, cameraGoal("broadcast", s, { aspect, huddle: false, replay: false, routes: null, safe: { left: 0.03, right: 0.97, top: 0.1, bottom: 0.9 }, figScale: scale }), dt, cut);
      camera.up.set(0, 0, 1);
      camera.position.set(classic.x, classic.y, classic.z);
      camera.lookAt(classic.lx, classic.ly, classic.lz);
      camera.fov = classic.fov;
      camera.updateProjectionMatrix();
      focus = [classic.lx, classic.ly];
    } else focus = gameCam.update(camera, s, { aspect, dt, cut, lead });
    if (pan) {
      eyes = undefined; eyesUp = 0;
      fixed = [pan[0] + pan[7], pan[1], pan[2], pan[3] + pan[7], pan[4], pan[5], pan[6]];
    }
    if (fixed) {
      eyes = undefined; eyesUp = 0;
      camera.up.set(0, 0, 1);
      camera.position.set(fixed[0], fixed[1], fixed[2]);
      camera.lookAt(fixed[3], fixed[4], fixed[5]);
      camera.fov = fixed[6] || 40;
      camera.updateProjectionMatrix();
    }
    let hide;
    if (eyes !== undefined && (s.phase === "air" || s.phase === "yac" || s.phase === "dead")) {
      hide = new Set([...s.offense, ...s.defense].filter((p) => p !== s.qb && p.id !== s.carrier && Math.hypot(p.x - camera.position.x, p.y - camera.position.y) < 1.3).map((p) => p.id));
    }
    const v = useVision && mode !== "eyes" && (s.phase === "live" || s.phase === "air") ? visionFor(s, KNOBS) : null;
    const tgt = s.byId[read.id];
    const releaseIn = !thrown && s.phase === "live" ? { t: Math.max(0, read.idealT - s.t - lead), aim: Math.atan2(tgt.y - s.qb.y, tgt.x - s.qb.x) } : null;
    const f = { state: s, theme, now, lead, cut, scale, ballScale, eyes, eyesUp, hide, focus, vision: v ? { v, mem, now } : null, lines: mode !== "eyes", releaseIn, blind, nearPx: 70 * (supersample || 1) };
    const t0 = performance.now();
    drawn = world.draw(f, camera);
    lastCost = performance.now() - t0;
    eyeCam.seen(drawn.players.get(s.qb.id));
    cut = false;
  }

  const pause = () => new Promise((r) => setTimeout(r));
  const sync = async () => { if (world.sync) await world.sync(); };

  async function seek(t) {
    frame(0, true);
    let i = 0;
    while ((s.phase === "presnap" || s.t < t - 1e-6) && s.phase !== "dead") {
      frame(s.phase !== "presnap" && s.t > t - DT * 2.5 ? DT : DT * 2, true);
      if (++i % 30 === 0) await pause();
    }
  }
  function aim(spec) {
    const sh = typeof spec === "string" ? SHOTS[spec] : spec;
    mode = sh.cam || "game"; useVision = !!sh.vision; fixed = sh.fixed || null; pan = null;
    restart();
    return sh;
  }

  const api = {
    world, camera,
    state: () => s,
    drawn: () => drawn,
    restart,
    seek,
    step(ms = 0, blind = false) { frame(ms / 1000, blind); return s.t; },
    deadFor: () => deadFor,
    cam(m) { mode = m; cut = true; },
    fixed(a) { fixed = a; },
    image: (type = "image/png", k = 0.95) => (world.image ? world.image(type, k) : canvas.toDataURL(type, k)),
    // Plays up to a shot and returns its picture plus the camera used.
    async shot(spec, { settle = SETTLE, type = "image/png", each = false } = {}) {
      const sh = aim(spec);
      await seek(sh.t - settle * DT);
      const t0 = performance.now();
      for (let i = 0; i < settle; i++) {
        frame(DT);
        if (i < settle - 1 && (each || i % 6 === 5)) { await sync(); await pause(); }
      }
      const img = await api.image(type);
      await sync();
      const tally = world.tally ? await world.tally(camera) : undefined;
      return { tally, img, ms: performance.now() - t0, stats: world.stats(), cam: [...camera.position.toArray(), ...camera.quaternion.toArray(), camera.fov].map((v) => +v.toFixed(3)), t: s.t };
    },
    // `count` consecutive 60 Hz frames following a settled shot.
    async clip(spec, { settle = SETTLE, count = 60, type = "image/jpeg" } = {}, each) {
      const sh = aim(spec);
      await seek(sh.t - settle * DT);
      for (let i = 0; i < settle; i++) { frame(DT); if (i % 6 === 5) await sync(); }
      for (let i = 0; i < count; i++) {
        frame(DT);
        const img = await api.image(type, 0.92);
        await sync();
        await each(img, i);
      }
    },
    // The frozen scene under a camera sliding sideways at `speed` yards a frame.
    async pan(spec, { settle = SETTLE, count = 16, speed = 0.05, type = "image/png" } = {}, each) {
      const sh = aim(spec);
      await seek(sh.t);
      const e = camera.matrixWorld.elements;
      pan = sh.fixed ? [...sh.fixed] : [e[12], e[13], e[14], e[12] - e[8] * 10, e[13] - e[9] * 10, e[14] - e[10] * 10, camera.fov];
      pan[7] = -speed * settle;
      for (let i = 0; i < settle + count; i++) {
        pan[7] = speed * (i - settle);
        frame(0);
        if (i >= settle) { const img = await api.image(type); await sync(); await each(img, i - settle); }
        else if (i % 6 === 5) await sync();
      }
    },
    // Times `frames` rendered frames of live play. `mode`: "throughput"
    // queues frames and waits once; "serial" waits for each.
    async bench(spec = "game", { frames = 120, warmup = 30, serial = false } = {}) {
      const sh = aim(spec);
      await seek(Math.max(0, sh.t - warmup * DT));
      for (let i = 0; i < warmup; i++) frame(DT);
      await sync();
      const cpu = [], wall = [];
      const t0 = performance.now();
      for (let i = 0; i < frames; i++) {
        if (s.phase === "dead") break;
        const a = performance.now();
        frame(DT);
        cpu.push(lastCost);
        if (serial) { await sync(); wall.push(performance.now() - a); }
      }
      await sync();
      const total = performance.now() - t0;
      const q = (arr, p) => (arr.length ? [...arr].sort((x, y) => x - y)[Math.min(arr.length - 1, Math.floor(arr.length * p))] : null);
      return { frames: cpu.length, msPerFrame: total / cpu.length, cpuMedian: q(cpu, 0.5), cpuP95: q(cpu, 0.95), wallMedian: q(wall, 0.5), wallP95: q(wall, 0.95), stats: world.stats() };
    },
  };
  return api;
}
