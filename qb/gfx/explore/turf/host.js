// Copy of qb/gfx/render/main.js with the turf swapped in. ?turf=… &tier=…
import { swapTurf, makers } from "./swap.js";
// Prototype page: one real snap through the new renderer.
//   cam=game|eyes|classic   renderer=old   vision   ui=0   stats
//   manual (frames advance only through window.gfx), quality=0..2
//   players=standin
import { DT, command, step, createSnap, autoThrowType } from "../../../js/sim/engine.js";
import { KNOBS } from "../../../js/sim/knobs.js";
import { createGame, snapSetup } from "../../../js/sim/game.js";
import { visionFor, updateMemory, rememberAll } from "../../../js/sim/vision.js";
import { resolveTheme } from "../../../js/render/teams.js";
import { createWorld as createOldWorld } from "../../../js/gameday/world.js";
import { cameraGoal, easePose } from "../../../js/gameday/rigs.js";
import { flightScale } from "../../../fp/js/view.js";
import { createWorld } from "../../render/world.js";
import { createGameCamera, createEyeCamera, createClock } from "../../render/cameras.js";

const q = new URLSearchParams(location.search);
const $ = (s) => document.querySelector(s);
const canvas = $("[data-canvas]");
const manual = q.has("manual"), old = q.get("renderer") === "old", standIn = q.get("players") === "standin";
const DATE = "2027-01-12", BOOK = "reid";

const book = (await (await fetch(new URL(`../../../data/first-snaps/${DATE}.json`, import.meta.url))).json()).books[BOOK];
const game = createGame("daily", KNOBS, { dateKey: DATE, prebuilt: book, playbook: BOOK });
const sc = book.scenarios[0];
const read = sc.analysis.reads.find((r) => r.id === sc.analysis.bestId) || sc.analysis.reads[0];
const theme = resolveTheme({ playbook: BOOK, seedKey: game.seedKey, weather: game.weather, road: game.road });

const share = [1, 0.6, 0][Number(q.get("quality") || 0)] ?? 0;
const world = old ? createOldWorld(canvas) : createWorld(canvas, { theme, snap: sc, preserve: manual, standIn });
if (old) world.setQuality(0);
// Quality is fixed for the session: nothing here switches it by itself.
else world.setQuality(Number(q.get("quality") || 0));
const camera = world.camera({ near: 0.06 });
const gameCam = createGameCamera(), eyeCam = createEyeCamera(), classic = {};
eyeCam.look.yaw = Number(q.get("yaw") || 0);
eyeCam.look.pitch = Number(q.get("pitch") || 0);

let mode = q.get("cam") || "game", useVision = q.has("vision"), paused = false, speed = 1, fixed = null;
let s, now = 0, acc = 0, wait = 0, deadFor = 0, thrown = false, cut = true, mem = new Map(), drawn = null;

function restart() {
  s = createSnap({ ...snapSetup(game, sc), playClock: 20 });
  s.analysis = sc.analysis;
  command(s, { type: "set" });
  acc = wait = deadFor = 0; thrown = false; cut = true; mem = new Map();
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
  const w = innerWidth, h = innerHeight, aspect = w / h;
  now += dt;
  acc += dt;
  while (acc >= DT - 1e-9) { acc = Math.max(0, acc - DT); tick(); }
  const lead = s.phase === "live" || s.phase === "air" || s.phase === "yac" ? acc : 0;
  world.resize(w, h, Math.min(devicePixelRatio || 1, 1.5));
  let eyes, eyesUp = 0, focus, scale = 1, ballScale = 1.5;
  const near = mode === "eyes" ? 0.06 : 0.5;
  if (camera.near !== near) { camera.near = near; camera.updateProjectionMatrix(); }
  if (mode === "eyes") {
    ({ eyes, eyesUp, focus } = eyeCam.update(camera, s, { aspect, dt, now, cut, lead, deadFor }));
    ballScale = flightScale(s, lead);
  } else if (mode === "classic") {
    // QB1 today: its framing and its enlargement.
    scale = 1.14; ballScale = 1.7 * scale;
    easePose(classic, cameraGoal("broadcast", s, { aspect, huddle: false, replay: false, routes: null, safe: { left: 0.03, right: 0.97, top: 0.1, bottom: 0.9 }, figScale: scale }), dt, cut);
    camera.up.set(0, 0, 1);
    camera.position.set(classic.x, classic.y, classic.z);
    camera.lookAt(classic.lx, classic.ly, classic.lz);
    camera.fov = classic.fov;
    camera.updateProjectionMatrix();
    focus = [classic.lx, classic.ly];
  } else focus = gameCam.update(camera, s, { aspect, dt, cut, lead });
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
  // The page knows when this snap's throw comes, so the windup can start early.
  const tgt = s.byId[read.id];
  const releaseIn = !thrown && s.phase === "live" ? { t: Math.max(0, read.idealT - s.t - lead), aim: Math.atan2(tgt.y - s.qb.y, tgt.x - s.qb.x) } : null;
  const f = { state: s, theme, now, lead, cut, scale, ballScale, eyes, eyesUp, hide, focus, vision: v ? { v, mem, now } : null, lines: mode !== "eyes", releaseIn };
  if (!old) { f.blind = blind; if (manual) f.nearPx = 70; }
  drawn = world.draw(f, camera);
  eyeCam.seen(drawn.players.get(s.qb.id));
  cut = false;
}

function setMode(m) { mode = m; cut = true; eyeCam.look.yaw = eyeCam.look.pitch = 0; sync(); }
const ui = $("[data-ui]");
function sync() {
  for (const b of ui.querySelectorAll("[data-cam]")) b.setAttribute("aria-pressed", b.dataset.cam === mode);
  const on = { pause: paused, slow: speed < 1, vision: useVision };
  for (const [k, val] of Object.entries(on)) ui.querySelector(`[data-act=${k}]`).setAttribute("aria-pressed", val);
  ui.querySelector("[data-act=vision]").hidden = mode === "eyes";
  if (!q.has("stats")) $("[data-note]").textContent = mode === "eyes" ? "Drag to look around" : "";
}
let shown = q.get("turf") || "default", mine = shown === "proto" ? "default" : shown;
const swapBtn = ui.querySelector("[data-act=look]"), wearBtn = ui.querySelector("[data-act=wear]");
const label = () => {
  swapBtn.textContent = shown === "proto" ? "New turf" : "Prototype turf";
  wearBtn.textContent = mine === "worn" ? "Lush field" : "Worn field";
  wearBtn.hidden = shown === "proto";
};
const swap = (n) => { shown = n; label(); swapTurf(world, theme, n === "default" ? undefined : n, q.get("tier"), share); };
label();
ui.querySelector("[data-act=bodies]").textContent = standIn ? "New players" : "Old players";
ui.querySelector("[data-act=bodies]").hidden = old;
function go(edit) {
  const n = new URLSearchParams(location.search);
  n.set("cam", mode);
  if (useVision) n.set("vision", ""); else n.delete("vision");
  edit(n);
  location.search = n.toString();
}
const acts = {
  replay: restart,
  pause: () => (paused = !paused),
  slow: () => (speed = speed < 1 ? 1 : 0.3),
  vision: () => (useVision = !useVision),
  look: () => swap(shown === "proto" ? mine : "proto"),
  wear: () => swap((mine = mine === "worn" ? "default" : "worn")),
  bodies: () => go((n) => (standIn ? n.delete("players") : n.set("players", "standin"))),
};
ui.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.cam) setMode(b.dataset.cam); else acts[b.dataset.act]();
  b.blur();
  sync();
});
addEventListener("keydown", (e) => {
  if (e.code === "Space") acts.pause();
  else if (e.code === "KeyR") restart();
  else if (e.code === "KeyC") setMode(mode === "eyes" ? "game" : "eyes");
  else if (e.code === "KeyV") acts.vision();
  else return;
  e.preventDefault(); sync();
});
let drag = null;
canvas.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener("pointermove", (e) => {
  if (!drag || mode !== "eyes") return;
  eyeCam.look.yaw = Math.max(-1.3, Math.min(1.3, eyeCam.look.yaw + (e.clientX - drag.x) * 0.004));
  eyeCam.look.pitch = Math.max(-0.6, Math.min(0.6, eyeCam.look.pitch + (e.clientY - drag.y) * 0.004));
  drag = { x: e.clientX, y: e.clientY };
});
canvas.addEventListener("pointerup", () => (drag = null));

if (q.get("fixed")) fixed = q.get("fixed").split(",").map(Number);
try {
  if (old) {
    world.resize(320, 180, 1);
    frame(0);
    while (!world.stats().players.ready) { await new Promise((r) => setTimeout(r, 50)); frame(0); }
  } else { await world.ready; const t = q.get("turf") || "default"; if (t !== "proto") await swapTurf(world, theme, t === "default" ? undefined : t, q.get("tier"), share); }
} catch (err) {
  $("[data-loading]").textContent = `Could not start: ${err.message}`;
  throw err;
}
$("[data-loading]").hidden = true;
cut = true;
now = 0;

window.gfx = {
  turf: async (n, t) => void (await swapTurf(world, theme, n, t, share)), theme, make: (n, fn) => { makers[n] = fn; },
  world, camera,
  state: () => s,
  drawn: () => drawn,
  restart() { restart(); now = 0; },
  // Runs the play up to `t` seconds after the snap in fixed steps.
  async seek(t, every = 2) {
    frame(0, true);
    let i = 0;
    while (s.phase === "presnap" || s.t < t - 1e-6) {
      frame(DT * every, true);
      if (++i % 30 === 0) await new Promise((r) => setTimeout(r));
      if (s.phase === "dead") break;
    }
  },
  step(ms = 0, blind = false) { frame(ms / 1000, blind); return s.t; },
  cam(m) { setMode(m); },
  fixed(a) { fixed = a; },
  image: (type = "image/jpeg", k = 0.92) => canvas.toDataURL(type, k),
};
if (!manual) {
  ui.hidden = $("[data-credits]").hidden = q.get("ui") === "0";
  sync();
  let prev = performance.now(), avg = 16;
  const steady = createClock();
  const note = $("[data-note]");
  const loop = (t) => {
    requestAnimationFrame(loop);
    const ms = Math.min(100, Math.max(0, t - prev));
    prev = t;
    avg += (ms - avg) * 0.05;
    if (deadFor > 3.5 && !paused) restart();
    const dt = steady(ms) / 1000;
    frame(paused ? 0 : dt * speed);
    if (q.has("stats")) { const st = world.stats(); note.textContent = `${(1000 / avg).toFixed(0)} fps · ${st.calls} draws · ${Math.round(st.triangles / 1000)}k tris`; }
  };
  requestAnimationFrame(loop);
}
window.gfxReady = true;
