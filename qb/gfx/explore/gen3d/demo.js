import * as THREE from "../../../js/gameday/vendor/three.module.min.js";
import { loadProp, loadPlayer, loadClips } from "./gen3d.js";

const $ = (id) => document.getElementById(id), q = new URLSearchParams(location.search);
const kitOf = (a, b, c, pants, mask) => ({ jersey: a, socks: a, helmet: a, pants_trim: a, trim: b, helmet_stripe: b, trim2: c, helmet_stripe2: c, pants, facemask: mask });
const KITS = { crimson: {}, blue: kitOf("#1d3f9a", "#f0f0f0", "#e8751a", "#b9bcc2", "#2a2c30"), white: { ...kitOf("#ecebe6", "#17583c", "#c9a23a", "#17583c", "#d8d8d8"), helmet: "#17583c", helmet_stripe: "#ecebe6", socks: "#17583c", pants_trim: "#ecebe6" } };
// Camera target and distance per view. Camera sits on -y looking toward +y.
const SHOTS = { player: [[0, 0, 1.08], 5.4], all: [[-0.25, 0, 1.05], 7], coach: [[1.3, 0, 1.02], 5], helmet: [[-1.9, 0, 1.16], 1.0], cleat: [[-1.4, 0, 1.07], 0.85] };

const canvas = $("view");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: q.has("manual") });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color("#aebccb");
scene.fog = new THREE.Fog("#aebccb", 30, 90);
THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 150);

// A plain sky for reflections.
const sky = new THREE.Scene(), dome = new THREE.SphereGeometry(50, 32, 16), P = dome.attributes.position, C = new Float32Array(P.count * 3), col = new THREE.Color();
for (let i = 0; i < P.count; i++) {
  const y = P.getY(i) / 50;
  if (y < 0) col.setRGB(0.16, 0.2, 0.1); else col.setRGB(1 - y * 0.55, 1.05 - y * 0.4, 1.15 - y * 0.1);
  col.toArray(C, i * 3);
}
dome.setAttribute("color", new THREE.BufferAttribute(C, 3));
sky.add(new THREE.Mesh(dome, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
const pm = new THREE.PMREMGenerator(renderer);
scene.environment = pm.fromScene(sky, 0.02).texture;
scene.environmentRotation.x = Math.PI / 2;
scene.environmentIntensity = 0.7;

const sun = new THREE.DirectionalLight("#fff1de", 3);
sun.position.set(-5, -6, 9);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 30 });
sun.shadow.normalBias = 0.012; sun.shadow.bias = -0.0005;
const ground = new THREE.Mesh(new THREE.CircleGeometry(80, 48), new THREE.MeshStandardMaterial({ color: "#4d6b35", roughness: 1 }));
ground.receiveShadow = true;
scene.add(sun, ground);
const stand = new THREE.MeshStandardMaterial({ color: "#3a4048", roughness: 0.8 });
const stands = {};
for (const k of ["helmet", "cleat"]) {
  const [x, y] = SHOTS[k][0], s = (stands[k] = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.46, 1), stand));
  s.position.set(x, y, 0.5); s.castShadow = s.receiveShadow = true; scene.add(s);
}

const view = { yaw: Number(q.get("yaw") ?? 0.45), pitch: 0.12, zoom: Number(q.get("zoom") ?? 1) };
let paused = false;
const [lib, clips, ...props] = await Promise.all([loadPlayer(), loadClips(), ...["coach", "helmet", "cleat"].map((n) => loadProp(n))])
  .catch((e) => { $("stat").textContent = `Could not load: ${e.message}`; throw e; });
props.forEach((p, i) => {
  const [x, y] = SHOTS[p.name][0];
  p.position.set(x, y, i ? 1 : 0); p.rotation.z = -Math.PI / 2; scene.add(p);
});
const lods = props.map((p) => p.children[0].children[0]);

let player = null, time = 0;
for (const n of ["idle", "ready", "jog", "run", "throw", "celebrate", "block"]) if (clips[n]) $("clip").add(new Option(n, n));
$("clip").add(new Option("bind pose", "bind"));
for (const k of ["shot", "clip", "kit", "lod"]) if (q.has(k)) $(k).value = q.get(k);

function pick() {
  const name = $("clip").value;
  if (name === "bind") return dress(true);
  player.play(clips[name], player.fresh || q.has("manual") ? 0 : 0.25);
  player.fresh = false;
}
function dress(keep) {
  if (player) scene.remove(player.root);
  player = lib.make(KITS[$("kit").value]);
  player.root.rotation.z = -Math.PI / 2; player.fresh = true;
  scene.add(player.root);
  if ($("clip").value !== "bind") { pick(); player.mixer.update(keep ? time : 0); }
  detail();
}
function detail() {
  const l = Number($("lod").value);
  player.setLevel(l);
  for (const o of lods) { o.autoUpdate = false; o.levels.forEach((v, i) => (v.object.visible = i === l)); }
  const shot = $("shot").value, on = { coach: 0, helmet: 1, cleat: 2 }[shot];
  player.root.visible = on === undefined;
  for (const p of props) { p.visible = shot === "all" || shot === p.name; if (stands[p.name]) stands[p.name].visible = p.visible; }
  const n = on === undefined ? player.triangles : lods[on].levels[l].object.geometry.index.count / 3;
  $("stat").textContent = `${n.toLocaleString("en-US")} triangles${shot === "all" ? " on the player" : ""}`;
}
function step(dt) {
  player.mixer.update(dt); time += dt;
  const a = clips[$("clip").value] && player.mixer.existingAction(clips[$("clip").value]);
  if (a && a.loop === THREE.LoopOnce && a.time >= a.getClip().duration) { if ((a.idle = (a.idle || 0) + dt) > 0.6) { a.idle = 0; a.reset().play(); } }
}
function draw() {
  const w = innerWidth, h = innerHeight;
  if (canvas.width !== Math.round(w * renderer.getPixelRatio()) || canvas.height !== Math.round(h * renderer.getPixelRatio())) { renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(w, h, false); }
  camera.aspect = w / h; camera.updateProjectionMatrix();
  const [t, d0] = SHOTS[$("shot").value], at = new THREE.Vector3(...t);
  if (q.has("z")) at.z = Number(q.get("z"));
  const d = d0 / view.zoom * Math.max(1, ($("shot").value === "all" ? 1.4 : 0.7) / camera.aspect);
  camera.position.set(at.x + d * Math.cos(view.pitch) * Math.sin(view.yaw), at.y - d * Math.cos(view.pitch) * Math.cos(view.yaw), at.z + d * Math.sin(view.pitch));
  camera.lookAt(at);
  renderer.render(scene, camera);
}
$("clip").onchange = () => { time = 0; pick(); draw(); };
$("kit").onchange = () => { dress(true); draw(); };
$("lod").onchange = $("shot").onchange = () => { detail(); draw(); };
$("pause").onclick = () => $("pause").setAttribute("aria-pressed", (paused = !paused));
let drag = null;
const orbit = (x, y) => { view.yaw -= x; view.pitch = THREE.MathUtils.clamp(view.pitch + y, -0.05, 1.3); draw(); };
canvas.onpointerdown = (e) => { canvas.setPointerCapture(e.pointerId); drag = [e.clientX, e.clientY]; };
canvas.onpointerup = canvas.onpointercancel = () => (drag = null);
canvas.onpointermove = (e) => { if (drag) { orbit((e.clientX - drag[0]) * 0.008, (e.clientY - drag[1]) * 0.006); drag = [e.clientX, e.clientY]; } };
canvas.onwheel = (e) => { e.preventDefault(); view.zoom = THREE.MathUtils.clamp(view.zoom * Math.exp(-e.deltaY * 0.001), 0.4, 5); draw(); };
canvas.onkeydown = (e) => { const k = { ArrowLeft: [-0.1, 0], ArrowRight: [0.1, 0], ArrowUp: [0, 0.08], ArrowDown: [0, -0.08] }[e.key]; if (k) { e.preventDefault(); orbit(...k); } };

dress();
step(Number(q.get("t") ?? 0));
draw();
window.demo = { scene, camera, renderer, view, step, draw, player: () => player, ready: true };
if (!q.has("manual")) {
  let last = performance.now();
  renderer.setAnimationLoop((now) => { const dt = Math.min(0.05, (now - last) / 1000); last = now; if (!paused) step(Math.max(0, dt)); draw(); });
}
