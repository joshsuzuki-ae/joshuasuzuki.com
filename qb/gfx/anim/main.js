// Demo page for the animation layer in the render prototype's world.
//   cam=game|eyes|follow   on=<player id>   orbit=<degrees>   dist=<yards>
//   snap=<n>   throw=0 (let the play run)   loco=0 (bridge only)
//   passer=0 (the game's own throw)
//   players=prototype   model=<glb url> for every player
//   contact=0 (none) or <folder url> of a contact exploration
//   kit=<folder url> of the sculpted players' exploration, which reads
//   sculpted=<folder url> or kitParts=<comma separated glb urls>
//   vision   ui=0   stats   quality=0..2
//   manual (frames advance only through window.gfx)
import { DT, command, step, createSnap, autoThrowType } from "../../js/sim/engine.js";
import { KNOBS } from "../../js/sim/knobs.js";
import { createGame, snapSetup } from "../../js/sim/game.js";
import { visionFor, updateMemory, rememberAll } from "../../js/sim/vision.js";
import { resolveTheme } from "../../js/render/teams.js";
import { flightScale } from "../../fp/js/view.js";
import { createWorld } from "../render/world.js";
import { createGameCamera, createEyeCamera, createClock } from "../render/cameras.js";
import { createPlayers, loadPlayers, adoptSculpted } from "./players.js";
import { loadDirector } from "./contact.js";

const q = new URLSearchParams(location.search);
const $ = (s) => document.querySelector(s);
const canvas = $("[data-canvas]");
const manual = q.has("manual"), old = q.get("players") === "prototype", loco = q.get("loco") !== "0";
const DATE = "2027-01-12", BOOK = "reid";

const book = (await (await fetch(new URL(`../../data/first-snaps/${DATE}.json`, import.meta.url))).json()).books[BOOK];
const game = createGame("daily", KNOBS, { dateKey: DATE, prebuilt: book, playbook: BOOK });
const sc = book.scenarios[Number(q.get("snap") || 0) % book.scenarios.length];
const read = sc.analysis.reads.find((r) => r.id === sc.analysis.bestId) || sc.analysis.reads[0];
const theme = resolveTheme({ playbook: BOOK, seedKey: game.seedKey, weather: game.weather, road: game.road });

const level = Number(q.get("quality") || 0);
// The prototype's world builds its own players; swap them out once loaded.
const world = createWorld(canvas, { theme, snap: sc, preserve: manual, standIn: !old });
world.setQuality(level);
const opts = { locomotion: loco, passer: q.get("passer") !== "0" };
if (q.get("model")) opts.models = { receiver: new URL(q.get("model"), location.href).href };
if (q.get("contact") === "0") opts.contact = false;
else if (q.get("contact")) opts.contact = await loadDirector(new URL(q.get("contact").replace(/\/?$/, "/"), location.href).href);
if (q.get("kit")) {
  // Present only where that exploration is served.
  const adapter = await import(new URL("render-adapter.js", new URL(q.get("kit").replace(/\/?$/, "/"), location.href)).href);
  if (q.get("kitParts")) adapter.configureSculpted({ models: { receiver: q.get("kitParts").split(",").map((u) => new URL(u, location.href).href) }, maxAtlas: 2048 });
  const data = await adapter.loadSculptedCharacters(new URL("../render/assets/characters/animations.glb", import.meta.url).href);
  if (data) opts.data = adoptSculpted(adapter, data);
}
const loading = old ? null : loadPlayers(false, opts);
let players = null;
const camera = world.camera({ near: 0.06 });
const gameCam = createGameCamera(), eyeCam = createEyeCamera();
const follow = { id: null, orbit: Number(q.get("orbit") || 30), dist: Number(q.get("dist") || 7), height: 1.8, fov: 38, rate: 8, rel: false, at: null, was: null };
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
  } else if (!thrown && q.get("throw") !== "0" && s.phase === "live" && s.t >= read.idealT - 1e-6) {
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
  } else if (mode === "follow") {
    const run = (s.phase === "air" || s.phase === "yac" || s.phase === "dead") && s.throwInfo;
    const id = follow.id || q.get("on") || (run ? s.carrier || s.throwInfo.targetId : s.t > 0.6 && s.phase === "live" ? read.id : s.qb.id);
    const p = s.byId[id] || s.qb, seen = drawn && drawn.players.get(p.id);
    const at = seen && !cut ? seen.chest : [p.x + (p.vx || 0) * lead, p.y + (p.vy || 0) * lead, 1.3];
    if (cut || !follow.at || follow.was !== p.id) follow.at = at.slice();
    const k = 1 - Math.exp(-dt * follow.rate);
    for (let i = 0; i < 3; i++) follow.at[i] += (at[i] - follow.at[i]) * k;
    follow.was = p.id;
    const [x, y, z] = follow.at, a = (follow.orbit * Math.PI) / 180 + (follow.rel ? p.facing - Math.PI / 2 : 0);
    // Orbit 0 looks from downfield.
    camera.up.set(0, 0, 1);
    camera.position.set(x + Math.sin(a) * follow.dist, y + Math.cos(a) * follow.dist, follow.height);
    camera.lookAt(x, y, follow.z ?? Math.min(1.2, Math.max(0.5, z - 0.35)));
    camera.fov = follow.fov; camera.updateProjectionMatrix();
    focus = [x, y];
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
  const f = { state: s, theme, now, lead, cut, scale, ballScale, eyes, eyesUp, hide, focus, vision: v ? { v, mem, now } : null, lines: mode !== "eyes", blind, nearPx: manual ? 70 : undefined };
  drawn = world.draw(f, camera);
  eyeCam.seen(drawn.players.get(s.qb.id));
  cut = false;
}

function setMode(m) { mode = m; cut = true; eyeCam.look.yaw = eyeCam.look.pitch = 0; sync(); }
const ui = $("[data-ui]");
function sync() {
  for (const b of ui.querySelectorAll("[data-cam]")) b.setAttribute("aria-pressed", b.dataset.cam === mode);
  const on = { pause: paused, slow: speed < 1, vision: useVision, loco };
  for (const [k, val] of Object.entries(on)) ui.querySelector(`[data-act=${k}]`).setAttribute("aria-pressed", val);
  ui.querySelector("[data-act=vision]").hidden = mode === "eyes";
  if (!q.has("stats")) $("[data-note]").textContent = mode === "eyes" ? "Drag to look around" : "";
}
ui.querySelector("[data-act=bodies]").textContent = old ? "Animated players" : "Prototype players";
ui.querySelector("[data-act=loco]").hidden = old;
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
  loco: () => go((n) => (loco ? n.set("loco", "0") : n.delete("loco"))),
  bodies: () => go((n) => (old ? n.delete("players") : n.set("players", "prototype"))),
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
  else if (e.code === "KeyC") setMode({ game: "follow", follow: "eyes" }[mode] || "game");
  else if (e.code === "KeyV") acts.vision();
  else return;
  e.preventDefault(); sync();
});
let drag = null;
canvas.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener("pointermove", (e) => {
  if (drag && mode === "follow") { follow.orbit += (e.clientX - drag.x) * 0.3; drag = { x: e.clientX, y: e.clientY }; return; }
  if (!drag || mode !== "eyes") return;
  eyeCam.look.yaw = Math.max(-1.3, Math.min(1.3, eyeCam.look.yaw + (e.clientX - drag.x) * 0.004));
  eyeCam.look.pitch = Math.max(-0.6, Math.min(0.6, eyeCam.look.pitch + (e.clientY - drag.y) * 0.004));
  drag = { x: e.clientX, y: e.clientY };
});
canvas.addEventListener("pointerup", () => (drag = null));

if (q.get("fixed")) fixed = q.get("fixed").split(",").map(Number);
try {
  const [parts, loaded] = await Promise.all([world.ready, loading]);
  if (loaded) {
    world.scene.remove(parts.players.group);
    players = parts.players = createPlayers({ light: parts.light, theme, loaded, aniso: Math.min(16, world.renderer.capabilities.getMaxAnisotropy()) });
    world.scene.add(players.group);
  }
} catch (err) {
  $("[data-loading]").textContent = `Could not start: ${err.message}`;
  throw err;
}
$("[data-loading]").hidden = true;
cut = true;
now = 0;
drawn = null;

window.gfx = {
  world, camera, players, eyeCam, target: read.id,
  follow(o) { Object.assign(follow, o); follow.at = null; if (mode !== "follow") mode = "follow"; },
  throwNow(id = read.id) { thrown = true; command(s, { type: "throw", id, throwType: autoThrowType(s, s.byId[id]) }); },
  state: () => s,
  drawn: () => drawn,
  restart() { restart(); now = 0; drawn = null; },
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
    if (q.has("stats")) { const st = world.stats(); note.textContent = `${(1000 / avg).toFixed(0)} fps · ${players ? players.ms.toFixed(1) + " ms players · " : ""}${st.calls} draws · ${Math.round(st.triangles / 1000)}k tris`; }
  };
  requestAnimationFrame(loop);
}
window.gfxReady = true;
