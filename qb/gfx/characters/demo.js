// Prototype page for the rigged players. Not loaded by the game.
// Query: cam, clip (a clip name, "pair", "lineup" or "crowd"), build, team, kick,
// side and dist (camera angle round the player and distance), z (camera
// height), pose (three clips for the lineup), bare (no
// controls), manual (frames advance only through window.demo.step()), anims, model.
import * as THREE from "../../js/gameday/vendor/three.module.min.js";
import { TEAMS, TEAM_KEYS, resolveTheme } from "../../js/render/teams.js";
import { OrbitControls } from "./vendor/three-addons.min.js";
import { BUILDS, loadPlayers, createPlayer } from "./players.js";
import { Animator } from "./animator.js";
import { createStage, football } from "./stage.js";
import { createPlay, createPair, STEP, X, LOS, LENGTH } from "./play.js";

const q = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
const UP = Math.PI / 2;
if (q.has("bare")) document.body.classList.add("bare");

const stage = createStage($("view"));
// `anims` adds clips from another glb on this site.
// `model=<build>:<url>` swaps in another model for that build.
const models = Object.fromEntries(q.getAll("model").filter((v) => v.includes(":")).map((v) => [v.slice(0, v.indexOf(":")), v.slice(v.indexOf(":") + 1)]));
const lib = await loadPlayers({ far: true, clips: q.getAll("anims"), models });
const clips = lib.rig.clips;
const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 1700);
const controls = new OrbitControls(camera, $("view"));
controls.maxPolarAngle = 1.6;
controls.minDistance = 1.2;
controls.maxDistance = 40;

for (const n of Object.keys(clips)) $("clip").add(new Option(n, n));
for (const b of BUILDS) $("build").add(new Option(b, b));
for (const k of TEAM_KEYS) $("team").add(new Option(TEAMS[k].label, k));
function pick(id, v) {
  if ([...$(id).options].some((o) => o.value === v)) $(id).value = v;
}
pick("cam", q.get("cam"));
pick("clip", q.get("clip"));
pick("build", q.get("build") || "quarterback");
pick("team", q.get("team") || "SF");

const ball = football();
stage.scene.add(ball);
let theme;
let cast = {};
let play = null;
let pair = null;
let flight = null;
let last = { who: null, since: 1, from: new THREE.Vector3(), q: new THREE.Quaternion() };
let paused = false;
let now = 0;
let shot = null;
let rest = 0;
let orbit = 0;
let fps = 0;

function add(name, build, kit, gait) {
  const a = new Animator(lib, createPlayer(lib, build, kit), { gait });
  a.lockFeet = $("lock").checked;
  stage.scene.add(a.p.root);
  return (cast[name] = a);
}

function dress() {
  theme = resolveTheme({ team: $("team").value, opponent: $("team").value === "SEA" ? "DAL" : "SEA", kickoff: q.get("kick") || "day" });
  stage.setTheme(theme);
}

function start() {
  for (const a of Object.values(cast)) stage.scene.remove(a.p.root);
  cast = {};
  play = pair = flight = shot = null;
  now = rest = 0;
  last = { who: null, since: 1, from: new THREE.Vector3(), q: new THREE.Quaternion() };
  const mode = $("clip").value;
  const us = theme.offense;
  if (!mode) {
    add("qb", "quarterback", us);
    add("wr", "receiver", us);
    add("ol", "lineman", us);
    add("dl", "lineman", theme.defense);
    // a rehearsal finds where the hands will be at the catch
    const dry = createPlay(cast, clips);
    while (dry.holder() !== cast.wr) dry.step();
    flight = { to: cast.wr.p.socket.getWorldPosition(new THREE.Vector3()), from: null };
    play = createPlay(cast, clips);
    pair = play.pair;
  } else if (mode === "pair") {
    pair = createPair(add("ol", "lineman", us).place(X, LOS, UP), add("dl", "lineman", theme.defense).place(X, LOS, -UP), clips, X, LOS + 1);
    pair.engage();
    pair.step(0, 0);
    for (const a of Object.values(cast)) a.update(STEP);
  } else if (mode === "lineup") {
    ["receiver", "quarterback", "lineman"].forEach((b, i) => {
      const a = add(b, b, us, b === "quarterback" ? "hold" : "free").place(X + (i - 1) * 1.5, LOS, -UP);
      a.clock = i * 1.3;
      if (q.get("pose")) a.play(q.get("pose").split(",")[i]);
      a.update(STEP);
    });
  } else if (mode === "crowd") {
    for (let i = 0; i < 22; i++) {
      const a = add(`p${i}`, i < 4 ? BUILDS[i % 3] : `${BUILDS[i % 3]}_lod1`, i % 2 ? theme.defense : us).place(X - 10 + (i % 11) * 2, LOS + (i < 11 ? 0 : -3), UP);
      a.phase = (i * 0.37) % 1;
    }
  } else {
    const a = add("solo", $("build").value, us).place(X, LOS, -UP);
    a.play(mode, { rootMotion: false });
    if (clips[mode].speed || clips[mode].root_motion) a.lockFeet = false; // it runs on the spot
  }
  controls.target.set(0, 0, 0);
  move(0);
  frame(true);
}

function move(dt) {
  now += dt;
  if (play) {
    if (dt > 0) play.step(dt);
    if (play.t > LENGTH) return start();
  } else if (pair && now > 8) return start();
  else {
    if (pair && dt > 0) pair.step(now, dt);
    for (const a of Object.values(cast)) {
      if ($("clip").value === "crowd") a.drive(0, 5 + (a.x % 3), UP, dt);
      if (a === cast.solo && !a.action) {
        // one-shot clips repeat after a short rest
        rest += dt;
        if (rest > 0.8) {
          rest = 0;
          a.x = X;
          a.y = LOS;
          a.play($("clip").value, { blend: 0.12, rootMotion: false });
        }
      }
      if (dt > 0 || a.fresh) a.update(dt || STEP);
    }
    if (now > 5 && $("clip").value === "crowd") return start();
  }
  carry(dt);
}

const pos = new THREE.Vector3();
const dir = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);
const spin = new THREE.Quaternion();

function carry(dt) {
  let who = cast.quarterback || cast.solo || null;
  let show = !!cast.quarterback;
  if (cast.solo) show = /hold|carry|qb_set/.test($("clip").value) || ($("clip").value === "throw" && cast.solo.action && cast.solo.action.t < clips.throw.release);
  if (play) {
    show = true;
    who = play.holder();
    if (!who) {
      flight.from ??= ball.position.clone();
      const u = Math.min(1, (play.t - play.release) / (play.caught - play.release + STEP));
      const T = play.caught - play.release;
      const h = (10.7 * T * T) / 2;
      pos.lerpVectors(flight.from, flight.to, u);
      pos.z += h * u * (1 - u);
      dir.subVectors(flight.to, flight.from);
      dir.z += h * (1 - 2 * u);
      ball.position.copy(pos);
      ball.quaternion.setFromUnitVectors(Z, dir.normalize()).multiply(spin.setFromAxisAngle(Z, u * 50));
    }
  }
  ball.visible = show;
  if (who) {
    who.p.socket.getWorldPosition(pos);
    const rot = who.p.socket.getWorldQuaternion(new THREE.Quaternion());
    if (play && who !== last.who && now > STEP * 2) Object.assign(last, { since: 0, from: ball.position.clone(), q: ball.quaternion.clone() });
    last.since += dt;
    const k = Math.min(1, last.since / 0.12);
    ball.position.lerpVectors(last.from, pos, k);
    ball.quaternion.slerpQuaternions(last.q, rot, k);
  }
  last.who = who;
}

// Camera shots for the play, each from a fixed direction in field radians.
const SHOTS = [
  { until: 3.15, who: "ol", angle: 3.45, dist: 5.4 },
  { until: 4.35, who: "qb", angle: 3.0, dist: 4.8 },
  { until: 5.6, who: "wr", angle: -2.35, dist: 5.2 },
  { until: 7.3, who: "wr", angle: 3.5, dist: 5.2 },
  { until: Infinity, who: "ol", angle: -0.45, dist: 5.4 },
];

function frame(jump) {
  const cam = $("cam").value;
  const focus = controls.target.clone();
  let dist = Number(q.get("dist")) || 5;
  let angle = Number(q.get("side") ?? 0.8);
  let cut = jump;
  if (play && cam === "wide") {
    focus.set(X, LOS + 6, 1);
    dist = 32;
    angle = -1.9;
  } else if (play) {
    const i = cam === "director" ? SHOTS.findIndex((s) => play.t < s.until) : -1;
    const a = cast[i < 0 ? cam : SHOTS[i].who];
    cut ||= i !== shot;
    shot = i;
    if (cut) orbit = i < 0 ? a.facing + angle : SHOTS[i].angle;
    if (i >= 0) dist = SHOTS[i].dist;
    angle = orbit;
    const on = a === cast.ol ? { x: (cast.ol.x + cast.dl.x) / 2, y: (cast.ol.y + cast.dl.y) / 2 } : a;
    focus.set(on.x, on.y, 1.05);
  } else if (pair) {
    focus.set(pair.x, pair.y, 0.95);
    dist = Number(q.get("dist")) || 5;
    angle = Number(q.get("side") ?? 3.55);
  } else if (cast.p0) {
    focus.set(X, cast.p0.y, 1);
    dist = 22;
    angle = 1.9;
  } else {
    focus.set(X, LOS, 1.05);
    dist = Number(q.get("dist")) || (cast.solo ? 4.6 : 6.5);
    angle = -UP + Number(q.get("side") ?? 0.5);
  }
  if (cut) {
    const z = Number(q.get("z")) || (dist > 15 ? 7 : 1.4);
    camera.position.set(focus.x + Math.cos(angle) * dist, focus.y + Math.sin(angle) * dist, z);
  } else camera.position.add(pos.subVectors(focus, controls.target));
  controls.target.copy(focus);
  controls.update();
}
function resize() {
  const c = $("view");
  stage.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  stage.renderer.setSize(c.clientWidth, c.clientHeight, false);
  camera.aspect = c.clientWidth / c.clientHeight;
  camera.updateProjectionMatrix();
}

function draw() {
  stage.render(camera, controls.target, now);
  const r = stage.renderer.info.render;
  $("stat").textContent = `${fps ? `${fps.toFixed(0)} fps · ` : ""}${r.calls} draws · ${Math.round(r.triangles / 1000)}k triangles`;
}

$("clip").onchange = $("build").onchange = $("lock").onchange = start;
$("team").onchange = () => {
  dress();
  start();
};
$("cam").onchange = () => frame(true);
$("pause").onclick = () => {
  paused = !paused;
  $("pause").textContent = paused ? "Play" : "Pause";
};
addEventListener("resize", resize);

resize();
dress();
start();

window.demo = {
  // Advances n fixed 1/60 s steps and draws.
  step(n = 1) {
    for (let i = 0; i < n; i++) {
      move(STEP);
      frame(false);
    }
    draw();
    return now;
  },
  camera,
  // Chest jerk (cm per 1/60 s off a straight-line prediction) and peak turn
  // rate (deg/s) of each player over one run of the play.
  measure() {
    $("clip").value = "";
    start();
    const out = {};
    const log = Object.fromEntries(Object.keys(cast).map((k) => [k, []]));
    while (play.t < LENGTH - 2 * STEP) {
      move(STEP);
      for (const [k, a] of Object.entries(cast)) log[k].push({ p: a.p.bones[lib.rig.index.spine_03].getWorldPosition(new THREE.Vector3()), f: a.facing });
    }
    for (const [k, L] of Object.entries(log)) {
      let sum = 0, max = 0, at = 0, pops = 0, turn = 0;
      for (let i = 2; i < L.length; i++) {
        const v0 = L[i - 1].p.clone().sub(L[i - 2].p);
        const j = L[i].p.clone().sub(L[i - 1].p).sub(v0).length() * 91.44;
        sum += j * j;
        if (j > 4.6) pops++;
        if (j > max) [max, at] = [j, i * STEP];
        const d = L[i].f - L[i - 1].f;
        turn = Math.max(turn, (Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) / STEP) * 57.3);
      }
      out[k] = { rms: +Math.sqrt(sum / L.length).toFixed(2), max: +max.toFixed(2), at: +at.toFixed(2), pops, turn: Math.round(turn) };
    }
    start();
    return out;
  },
};

if (q.has("manual")) draw();
else {
  let before = performance.now();
  stage.renderer.setAnimationLoop((ms) => {
    const dt = Math.min(0.05, Math.max(0, (ms - before) / 1000));
    before = ms;
    if (dt > 0) fps += (1 / dt - fps) * (fps ? 0.05 : 1);
    if (!paused && dt > 0) move(dt * ($("slow").checked ? 0.25 : 1));
    frame(false);
    draw();
  });
}
