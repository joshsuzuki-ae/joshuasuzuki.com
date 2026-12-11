// Developer page: the Gameday world seen from the quarterback's eyes, to
// judge it at eye level and as a worked example of js/gameday/world.js.
// Not loaded by the game.
//
//   drag or arrow keys  look around        Space  snap, then the next play
//   P  pause            H  the huddle      B  step back to see his body
//
// Query: kick=day|dusk|night, wx=rain|snow, quality=1..4, t=<seconds into the
// play to hold at>, yaw=<radians left of downfield>, pitch, fov, back=<yards
// behind his eyes>, up=<yards above them>, note=0.
//
// To look at one call instead of the stock snap: concept=<its key> with
// formation, coverage, kill, seed, throw=<seconds>, to=<receiver id>,
// type=bullet|touch|lob (see sim/offense.js and sim/defense.js for the keys). Two more cameras for checking a play from
// outside: cam=broadcast (the game's own), and follow=<player id> with
// side=<radians round him> and dist=<yards>. manual: frames advance only
// when window.eyeStep(ms) is called, for recording.
import { DT, command, step, createSnap } from "../js/sim/engine.js";
import { createRng } from "../js/sim/rng.js";
import { CENTER_X } from "../js/sim/field.js";
import { KNOBS } from "../js/sim/knobs.js";
import { createGame, startSnap, buildScenario } from "../js/sim/game.js";
import { DEFAULT_PLAYBOOK } from "../js/sim/playbooks.js";
import { resolveTheme } from "../js/render/teams.js";
import { createWorld } from "../js/gameday/world.js";
import { cameraGoal, easePose } from "../js/gameday/rigs.js";

const q = new URLSearchParams(location.search);
const num = (k, d) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
const canvas = document.querySelector("[data-canvas]");
const note = document.querySelector("[data-note]");
const world = createWorld(canvas);
const camera = world.camera({ fov: num("fov", 62), near: 0.06 });
world.setQuality(4 - Math.max(1, Math.min(4, num("quality", 4))));

const game = createGame("daily", KNOBS, { prebuilt: { scenarios: [], weather: null }, playbook: DEFAULT_PLAYBOOK });
const scenario = buildScenario(createRng(num("seed", 7)), { down: 1, togo: 10, los: num("los", 35), ballX: CENTER_X }, KNOBS, { book: DEFAULT_PLAYBOOK });
const wx = q.get("wx");
const theme = resolveTheme({ team: q.get("team") || undefined, playbook: DEFAULT_PLAYBOOK, seedKey: "eye", kickoff: q.get("kick") || "dusk", weather: wx ? { kind: wx } : null, road: q.has("road") });

// The stock snap, or the call asked for, run the way the game runs its own
// (the quarterback's drop and eyes are his).
const concept = q.get("concept");
const newSnap = () =>
  concept
    ? createSnap({ seed: num("seed", 7), knobs: KNOBS, los: num("los", 35), ballX: CENTER_X, dir: 1, down: 1, togo: 10, formation: q.get("formation") || "gunTrips", concept, kill: q.get("kill") || (concept === "stick" ? "verts" : "stick"), coverage: q.get("coverage") || "cover3", auto: true })
    : startSnap(game, scenario);
let state = newSnap();
const cam = q.get("cam") === "broadcast" ? "broadcast" : q.has("follow") ? "follow" : "eyes";
const rig = {};
const spot = { x: 0, y: 0 };
const holdAt = num("t", -1);
const look = { yaw: num("yaw", 0), pitch: num("pitch", -0.06), back: num("back", 0), up: num("up", 0) };
let paused = false;
let huddle = q.has("huddle");
let acc = 0;
let thrown = false;
let cut = true;
let last = performance.now();
let eye = null;
if (holdAt >= 0) command(state, { type: "snap" });

function advance(dt) {
  if (paused || state.phase === "presnap" || state.phase === "dead") return;
  acc = Math.min(acc + dt, 0.1);
  while (acc >= DT) {
    if (holdAt >= 0 && state.t >= holdAt) {
      acc = 0;
      return;
    }
    acc -= DT;
    if (!thrown && state.phase === "live" && state.t >= num("throw", 1.7) && state.reads.length) thrown = command(state, { type: "throw", id: q.get("to") || state.reads[0].id, throwType: q.get("type") || "bullet" }) || state.t > num("throw", 1.7) + 0.7;
    step(state);
  }
}

function frame(now) {
  if (!q.has("manual")) requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  advance(dt);
  const moving = !paused && state.phase !== "presnap" && state.phase !== "dead" && !(holdAt >= 0 && state.t >= holdAt);
  const lead = moving ? acc : 0;
  const qb = state.qb;
  // The camera goes where his eyes were on the last frame (the world says
  // where that is), turned by the look angles; before the first frame, a
  // standing man's eye height.
  const ex = eye ? eye[0] : qb.x;
  const ey = eye ? eye[1] : qb.y;
  const ez = eye ? eye[2] : 1.9;
  const yaw = Math.PI / 2 + look.yaw;
  const cp = Math.cos(look.pitch);
  const dir = [Math.cos(yaw) * cp, Math.sin(yaw) * cp, Math.sin(look.pitch)];
  let scale = 1;
  if (cam === "broadcast") {
    scale = 1.14;
    easePose(rig, cameraGoal("broadcast", state, { aspect: window.innerWidth / window.innerHeight, huddle, replay: false, routes: null, safe: { left: 0.05, right: 0.95, top: 0.12, bottom: 0.86 }, figScale: scale }), dt, cut);
    camera.fov = rig.fov;
    camera.position.set(rig.x, rig.y, rig.z);
    camera.lookAt(rig.lx, rig.ly, rig.lz);
    camera.updateProjectionMatrix();
  } else if (cam === "follow") {
    const who = state.byId[q.get("follow")] || qb;
    const k = cut ? 1 : 1 - Math.exp(-dt * 18);
    spot.x += (who.x - spot.x) * k;
    spot.y += (who.y - spot.y) * k;
    const a = num("side", 0.9);
    const d = num("dist", 5);
    camera.position.set(spot.x + Math.cos(a) * d, spot.y + Math.sin(a) * d, 1.25 + num("up", 0));
    camera.lookAt(spot.x, spot.y, 1.02);
  } else {
    camera.position.set(ex - dir[0] * look.back, ey - dir[1] * look.back, ez + look.up);
    camera.lookAt(camera.position.x + dir[0], camera.position.y + dir[1], camera.position.z + dir[2]);
  }
  world.resize(window.innerWidth, window.innerHeight, Math.min(window.devicePixelRatio || 1, 2));
  const out = world.draw({ state, theme, now: now / 1000, lead, huddle, cut, scale, ballScale: scale > 1 ? 1.94 : 1, eyes: cam !== "eyes" || look.back > 0.5 || look.up > 0.5 ? undefined : qb.id }, camera);
  cut = false;
  const me = out.players.get(qb.id);
  if (me) eye = me.eye;
  if (q.get("note") !== "0") {
    const st = world.stats();
    note.textContent = `${state.phase} t=${state.t.toFixed(2)}  yaw ${look.yaw.toFixed(2)} pitch ${look.pitch.toFixed(2)}  ${st.calls} calls ${Math.round(st.triangles / 1000)}k tris  quality ${4 - st.rung}/4\ndrag or arrows: look   Space: snap / next   P: pause   H: huddle   B: step back`;
  }
  window.eyeReady = true;
}

window.addEventListener("keydown", (ev) => {
  const k = ev.code;
  if (k === "ArrowLeft") look.yaw += 0.06;
  else if (k === "ArrowRight") look.yaw -= 0.06;
  else if (k === "ArrowUp") look.pitch = Math.min(1.2, look.pitch + 0.04);
  else if (k === "ArrowDown") look.pitch = Math.max(-1.3, look.pitch - 0.04);
  else if (k === "KeyP") paused = !paused;
  else if (k === "KeyH") {
    huddle = !huddle;
    cut = true;
  } else if (k === "KeyB") {
    look.back = look.back ? 0 : 2.2;
    look.up = look.back ? 0.5 : 0;
  } else if (k === "Space") {
    if (state.phase === "presnap") command(state, { type: "snap" });
    else {
      state = newSnap();
      thrown = false;
      cut = true;
      eye = null;
    }
  } else return;
  ev.preventDefault();
});
let drag = null;
canvas.addEventListener("pointerdown", (ev) => {
  drag = { x: ev.clientX, y: ev.clientY, yaw: look.yaw, pitch: look.pitch };
  canvas.setPointerCapture(ev.pointerId);
});
canvas.addEventListener("pointermove", (ev) => {
  if (!drag) return;
  look.yaw = drag.yaw + (ev.clientX - drag.x) * 0.004;
  look.pitch = Math.max(-1.3, Math.min(1.2, drag.pitch + (ev.clientY - drag.y) * 0.004));
});
canvas.addEventListener("pointerup", () => (drag = null));
if (q.has("manual")) {
  let clock = 0;
  window.eyeStep = (ms) => frame((clock += ms));
  window.eyeState = () => state;
  last = 0;
} else requestAnimationFrame(frame);
