// Developer page: the game's players beside the ones it falls back to. One
// play, simulated once, drawn twice: on the left the players drawn in code
// and moved by eased poses (what a device that can't keep up gets), on the
// right the modeled character and recorded motion (the game's players). Not
// loaded by the game.
//
// Query: cam=helmet|broadcast|close (close follows one player from a few
// yards: who=<his id, the first read by default>, side=<radians round him>,
// dist=<yards>), players=skinned|drawn and motion=captured|eased (the right
// side), seed, kick, team=<abbreviation>, road, quality=0..4 (see eye.js), manual (frames advance only when
// window.trialStep(ms) is called, for recording), hold=<seconds into the play
// to stop at>.
import { DT, command, step } from "../js/sim/engine.js";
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
const $ = (s) => document.querySelector(s);
const right = { players: q.get("players") === "drawn" ? "drawn" : "skinned", motion: q.get("motion") === "eased" ? "eased" : "captured" };
$("[data-players]").value = right.players;
$("[data-motion]").value = right.motion;
$("[data-after-name]").textContent = `${right.players === "skinned" ? "The modeled character" : "Players drawn in code"}, ${right.motion === "captured" ? "recorded motion" : "poses eased together"}`;

const sides = [
  { canvas: $("[data-before]"), stat: $("[data-stat-before]"), opts: { players: "drawn", motion: "eased" } },
  { canvas: $("[data-after]"), stat: $("[data-stat-after]"), opts: right },
];
for (const s of sides) {
  s.world = createWorld(s.canvas, s.opts);
  s.world.setQuality(4 - Math.max(0, Math.min(4, num("quality", 4))));
  s.camera = s.world.camera({ fov: 62, near: 0.06 });
  s.eye = null;
}

const game = createGame("daily", KNOBS, { prebuilt: { scenarios: [], weather: null }, playbook: DEFAULT_PLAYBOOK });
const scenario = buildScenario(createRng(num("seed", 23)), { down: 1, togo: 10, los: 35, ballX: CENTER_X }, KNOBS, { book: DEFAULT_PLAYBOOK });
const theme = resolveTheme({ team: q.get("team") || undefined, playbook: DEFAULT_PLAYBOOK, seedKey: "trial", kickoff: q.get("kick") || "dusk", weather: null, road: q.has("road") });

let state = startSnap(game, scenario);
const CAMS = ["helmet", "broadcast", "close"];
let cam = CAMS.includes(q.get("cam")) ? q.get("cam") : "helmet";
const follow = { x: 0, y: 0, z: 1 };
let paused = false;
let clock = 0; // seconds of this play's show: the wait at the line, the play, the whistle
let acc = 0;
let thrown = false;
let cut = true;
let now = 0;
const hold = num("hold", -1);
const pose = {};
const look = { yaw: 0, pitch: -0.07 };
let fps = 0;

function next() {
  state = startSnap(game, scenario);
  clock = 0;
  acc = 0;
  thrown = false;
  cut = true;
  for (const s of sides) s.eye = null;
}

function advance(dt) {
  if (paused) return;
  clock += dt;
  if (state.phase === "presnap") {
    if (clock > 1.6) command(state, { type: "snap" });
    return;
  }
  if (state.phase === "dead") {
    if (clock > state.t + 1.6 + 2.2 && hold < 0) next();
    return;
  }
  acc = Math.min(acc + dt, 0.1);
  while (acc >= DT) {
    if (hold >= 0 && state.t >= hold) {
      acc = 0;
      return;
    }
    acc -= DT;
    if (!thrown && state.phase === "live" && state.t >= num("throw", 1.75) && state.reads.length) thrown = command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" }) || state.t > 2.5;
    step(state);
  }
}

function draw(dt) {
  const moving = !paused && state.phase !== "presnap" && state.phase !== "dead" && !(hold >= 0 && state.t >= hold);
  const lead = moving ? acc : 0;
  const qb = state.qb;
  // Helmet: downfield until the ball is thrown, then the head turns to it.
  const b = state.ball;
  const want = (b.state === "air" || state.phase === "dead") && b.target ? Math.atan2(b.target.y - qb.y, b.target.x - qb.x) - Math.PI / 2 : 0;
  look.yaw += (Math.atan2(Math.sin(want - look.yaw), Math.cos(want - look.yaw))) * (cut ? 1 : 1 - Math.exp(-dt * 5));
  const figScale = cam === "broadcast" ? 1.14 : 1;
  sides.forEach((s) => {
    const r = s.canvas.getBoundingClientRect();
    s.world.resize(r.width, r.height, 1);
    if (cam === "broadcast") {
      const goal = cameraGoal("broadcast", state, { aspect: r.width / r.height, huddle: false, replay: false, routes: null, safe: { left: 0.05, right: 0.95, top: 0.12, bottom: 0.86 }, figScale });
      easePose(pose, goal, dt, cut);
      s.camera.fov = pose.fov;
      s.camera.position.set(pose.x, pose.y, pose.z);
      s.camera.lookAt(pose.lx, pose.ly, pose.lz);
    } else if (cam === "close") {
      // A few yards off one player, turning with the play.
      const who = state.byId[q.get("who")] || (state.reads[0] && state.byId[state.reads[0].id]) || qb;
      const k = cut ? 1 : 1 - Math.exp(-dt * 18);
      follow.x += (who.x - follow.x) * k;
      follow.y += (who.y - follow.y) * k;
      const a = num("side", 0.9);
      const d = num("dist", 4.2);
      s.camera.fov = 38;
      s.camera.position.set(follow.x + Math.cos(a) * d, follow.y + Math.sin(a) * d, 1.25);
      s.camera.lookAt(follow.x, follow.y, 1.02);
    } else {
      const e = s.eye || [qb.x, qb.y, 1.9];
      const yaw = Math.PI / 2 + look.yaw;
      const cp = Math.cos(look.pitch);
      s.camera.fov = 62;
      s.camera.position.set(e[0], e[1], e[2]);
      s.camera.lookAt(e[0] + Math.cos(yaw) * cp, e[1] + Math.sin(yaw) * cp, e[2] + Math.sin(look.pitch));
    }
    s.camera.updateProjectionMatrix();
    const t0 = performance.now();
    s.shot = { state, theme, now, lead, cut, scale: figScale, ballScale: cam === "broadcast" ? 1.94 : 1, eyes: cam === "helmet" ? qb.id : undefined };
    const out = s.world.draw(s.shot, s.camera);
    // What this side's frame cost the page's own thread: posing the players
    // and handing the picture to the graphics card (not the card's own work).
    s.ms = (s.ms || 0) + (performance.now() - t0 - (s.ms || 0)) * 0.08;
    const me = out.players.get(qb.id);
    if (me) s.eye = me.eye;
    const st = s.world.stats();
    const t = st.players;
    s.stat.textContent = `this side's frame ${s.ms.toFixed(1)} ms on the page's thread, ${st.playersMs.toFixed(2)} ms of it posing players · ${st.calls} draw calls · ${Math.round(st.triangles / 1000)}k triangles${s === sides[1] ? `\n${t.ready ? (t.error ? `failed to load: ${t.error}` : `loaded ${(t.bytes / 1024).toFixed(0)} KB in ${t.loadMs.toFixed(0)} ms · players ${t.as}${t.as === "skinned" ? `, ${t.near} from the whole body` : ""}, motion ${t.motion}`) : "loading…"}` : ""}${s.measured ? `\nmeasured: ${s.measured.toFixed(1)} ms for a finished frame of this side alone (${(1000 / s.measured).toFixed(0)} a second)` : ""}`;
  });
  cut = false;
  $("[data-clock]").textContent = `${q.has("manual") ? "" : `${fps.toFixed(0)} frames a second, both sides · `}${state.phase} ${state.t.toFixed(2)} s`;
}

function tick(ms) {
  const dt = Math.min(0.1, ms / 1000);
  now += dt;
  advance(dt);
  draw(dt);
}

$("[data-cam]").addEventListener("click", () => {
  cam = CAMS[(CAMS.indexOf(cam) + 1) % CAMS.length];
  $("[data-cam]").textContent = `Camera: ${cam}`;
  cut = true;
});
$("[data-cam]").textContent = `Camera: ${cam}`;
$("[data-pause]").addEventListener("click", () => {
  paused = !paused;
  $("[data-pause]").textContent = paused ? "Play" : "Pause";
});
$("[data-next]").addEventListener("click", next);
for (const sel of ["players", "motion"])
  $(`[data-${sel}]`).addEventListener("change", (ev) => {
    q.set(sel, ev.target.value);
    location.search = q.toString();
  });

// What a whole frame of each side costs, graphics card included: the side
// is drawn over and over on its own, and after each frame one pixel is read
// back, which makes the browser wait until the card has finished it.
function measure() {
  const px = new Uint8Array(4);
  for (const s of sides) {
    if (!s.shot) continue;
    const gl = s.canvas.getContext("webgl2");
    let total = 0;
    let n = 0;
    const until = performance.now() + 1500;
    for (let i = 0; i < 150 && (n < 4 || performance.now() < until); i++) {
      const t0 = performance.now();
      s.world.draw({ ...s.shot, cut: false }, s.camera);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      // The first frames pay for anything not yet uploaded.
      if (i >= 2) {
        total += performance.now() - t0;
        n++;
      }
    }
    s.measured = total / n;
  }
  return sides.map((s) => s.measured);
}
$("[data-measure]").addEventListener("click", () => {
  measure();
  draw(0);
});
window.trialMeasure = measure;

// For recording and tests: who is ready, and a way to drive the frames.
window.trialReady = () => sides.every((s) => s.world.stats().players.ready);
window.trialStats = () => sides.map((s) => ({ ...s.world.stats(), frameMs: s.ms }));
window.trialSet = (o) => {
  if (o.cam) {
    cam = o.cam;
    cut = true;
  }
  if (o.next) next();
};
if (q.has("manual")) window.trialStep = tick;
else {
  let last = performance.now();
  const frame = (t) => {
    requestAnimationFrame(frame);
    // The true rate, however slow: tick() caps the step it plays.
    if (t > last) fps += (1000 / (t - last) - fps) * (fps ? 0.1 : 1);
    tick(t - last);
    last = t;
  };
  requestAnimationFrame(frame);
}
