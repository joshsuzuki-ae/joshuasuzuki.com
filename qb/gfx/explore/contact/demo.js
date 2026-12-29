// Contact lab. Query: scene=tackle  approach=ik[,keyed]  stage=quick|stadium
// angle=deg  elev=deg  dist=yd  manual  caps  line=N
import * as THREE from "../../../js/gameday/vendor/three.module.min.js";
import { readGlb } from "../../render/gltf.js";
import { createWorld } from "../../render/world.js";
import { command, createSnap } from "../../../js/sim/engine.js";
import { KNOBS } from "../../../js/sim/knobs.js";
import { createGame, snapSetup } from "../../../js/sim/game.js";
import { resolveTheme } from "../../../js/render/teams.js";
import { createBody, apply, KITS } from "./bind.js";
import { loadClips } from "./loco.js";
import { SCENARIOS, HZ, fromRecording } from "./scenarios.js";
import { play } from "./harness.js";
import { APPROACHES, LABELS, DEFAULT, init } from "./approaches/index.js";
import { capsules } from "./body.js";
import { B } from "./rig.js";

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
const q = new URLSearchParams(location.search), $ = (s) => document.querySelector(s);
const canvas = $("[data-canvas]"), manual = q.has("manual"), stadium = q.get("stage") === "stadium";
const file = (n) => readGlb(new URL(`../../render/assets/characters/${n}.glb`, import.meta.url).href);
const [anims, receiver, quarterback, lineman] = await Promise.all(["animations", "receiver", "quarterback", "lineman"].map(file));
const models = { receiver, quarterback, lineman }, clips = loadClips(anims.clips);
const AT = [26.67, 45];
await init();
// Recorded snaps, moved to the middle of the stage.
const recorded = q.has("recorded") ? Object.fromEntries(fromRecording(await (await fetch(new URL("./tools/recorded.json", import.meta.url))).json()).map((sc) => [sc.name, sc])) : {};

// ---- stage
let stage;
if (stadium) {
  const DATE = "2027-01-12", BOOK = "reid";
  const book = (await (await fetch(new URL(`../../../data/first-snaps/${DATE}.json`, import.meta.url))).json()).books[BOOK];
  const game = createGame("daily", KNOBS, { dateKey: DATE, prebuilt: book, playbook: BOOK });
  const sc = book.scenarios[0];
  const theme = resolveTheme({ playbook: BOOK, seedKey: game.seedKey, weather: game.weather, road: game.road });
  const world = createWorld(canvas, { theme, snap: sc, preserve: true });
  world.setQuality(Number(q.get("quality") || 0));
  const parts = await world.ready;
  AT[1] = sc.los - 4;
  const s = createSnap({ ...snapSetup(game, sc), playClock: 20 });
  command(s, { type: "set" });
  const group = new THREE.Group(); world.scene.add(group);
  let list = [];
  parts.players.group.visible = false;
  parts.players.update = () => ({ info: new Map(), ballAt: null, list });
  const camera = world.camera({ near: 0.2 });
  stage = {
    camera, group, multi: false,
    material: (p, tag) => parts.light.std(p, { player: true, tag: "contact-" + tag, color: "diffuseColor.rgb *= 0.88;" }),
    draw(views, now, focus, poses) {
      world.resize(innerWidth, innerHeight, 1);
      list = poses.map((p) => ({ x: p.p[1][0], y: p.p[1][1] }));
      world.draw({ state: s, theme, now, focus, lines: false }, camera);
    },
  };
} else {
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: manual });
  r.setPixelRatio(Math.min(devicePixelRatio, 2)); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
  r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.1;
  const scene = new THREE.Scene(), group = new THREE.Group(); scene.add(group);
  scene.background = new THREE.Color("#8ea4b5"); scene.fog = new THREE.Fog("#8ea4b5", 25, 80);
  scene.add(new THREE.HemisphereLight("#dfeaff", "#4d5a35", 1.7));
  const sun = new THREE.DirectionalLight("#fff1dc", 2.6); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 40 }); sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);
  const cv = document.createElement("canvas"); cv.width = cv.height = 256; const g = cv.getContext("2d");
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? "#3f6a34" : "#44703a"; g.fillRect(i * 128, j * 128, 128, 128); }
  const tex = new THREE.CanvasTexture(cv); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(100, 100); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }));
  ground.position.set(AT[0], AT[1], 0); ground.receiveShadow = true; scene.add(ground);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.2, 200);
  stage = {
    camera, group, multi: true,
    draw(views, now, focus) {
      r.setSize(innerWidth, innerHeight, false); r.setScissorTest(true);
      sun.target.position.set(focus[0], focus[1], 0); sun.position.set(focus[0] - 6, focus[1] - 8, 12);
      for (const v of views) {
        v.show();
        r.setViewport(v.x, v.y, v.w, v.h); r.setScissor(v.x, v.y, v.w, v.h);
        camera.aspect = v.w / v.h; camera.updateProjectionMatrix();
        r.render(scene, camera);
      }
    },
  };
}

// ---- bodies
const pool = {};
function take(build, kit, n) {
  const k = build + kit; pool[k] = pool[k] || [];
  if (!pool[k][n]) { pool[k][n] = createBody(THREE, models[build], build, { colors: KITS[kit], material: stage.material }); stage.group.add(pool[k][n].root); }
  return pool[k][n];
}
const balls = [];
function ball(n) {
  if (balls[n]) return balls[n];
  const g = new THREE.Group(), m = stage.material || ((p) => new THREE.MeshStandardMaterial(p));
  const pts = []; for (let i = 0; i <= 16; i++) { const t = i / 16 * 2 - 1; pts.push(new THREE.Vector2(0.093 * Math.pow(Math.max(0, 1 - t * t), 0.75), t * 0.155)); }
  const geo = new THREE.LatheGeometry(pts, 20); geo.rotateX(Math.PI / 2);
  const b = new THREE.Mesh(geo, m({ color: "#6b3518", roughness: 0.6 }, "ball")); b.castShadow = true; b.layers.enable(1);
  const lace = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.02, 0.1), m({ color: "#eee", roughness: 0.7 }, "lace")); lace.position.y = 0.088;
  g.add(b, lace); stage.group.add(g);
  return (balls[n] = g);
}
const capGroup = new THREE.Group(); stage.group.add(capGroup);
function drawCaps(poses) {
  capGroup.clear();
  poses.forEach((p, k) => { for (const c of capsules(p)) {
    const a = new THREE.Vector3(...c.a), b = new THREE.Vector3(...c.b), L = a.distanceTo(b);
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(c.r, L, 4, 10), new THREE.MeshStandardMaterial({ color: k ? "#5599ee" : "#dd6644", roughness: 0.6 }));
    m.position.copy(a).lerp(b, 0.5); if (L > 1e-4) m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.sub(a).normalize());
    capGroup.add(m);
  } });
}

// ---- state
const st = { scene: q.get("scene") || "tackle", approaches: (q.get("approach") || DEFAULT).split(","), angle: +(q.get("angle") ?? 200), elev: +(q.get("elev") ?? 12), dist: +(q.get("dist") || 0), t: 0, paused: false, speed: 1, caps: q.has("caps"), fixed: null, extra: q.get("move") ? JSON.stringify({ move: q.get("move") }) : q.get("clip") ? JSON.stringify({ clip: q.get("clip") }) : "" };
if (!stage.multi) st.approaches = st.approaches.slice(0, 1);
const cache = new Map();
function bake(scene, ap, i = 0) {
  const key = `${scene}|${ap}|${i}|${st.extra}`;
  if (cache.has(key)) return cache.get(key);
  const opts = { at: [AT[0] + 0, AT[1]] };
  if (q.has("line")) Object.assign(opts, { at: [AT[0] + (i - (+q.get("line") - 1) / 2) * 1.5, AT[1]], seed: 11 + i * 7, push: 0.6 + 0.5 * ((i * 0.37) % 1) });
  let sc = recorded[scene];
  if (sc) {
    const o = sc.a[sc.start], mv = (m) => ({ ...m, x: m.x - o.x + AT[0], y: m.y - o.y + AT[1] });
    sc = { ...sc, a: sc.a.map(mv), b: sc.b.map(mv) };
  } else sc = SCENARIOS[scene](opts);
  const frames = [], track = [];
  for (const f of play(sc, APPROACHES[ap], clips, st.extra ? JSON.parse(st.extra) : {})) frames.push(f.poses.map((p) => p.clone()));
  // Smoothed midpoint for the camera.
  const raw = frames.map(([a, b]) => [(a.p[1][0] + b.p[1][0]) / 2, (a.p[1][1] + b.p[1][1]) / 2, (a.p[1][2] + b.p[1][2]) / 2]);
  for (let j = 0; j < raw.length; j++) { const s = [0, 0, 0]; let n = 0; for (let d = -20; d <= 20; d++) { const r = raw[Math.min(raw.length - 1, Math.max(0, j + d))]; s[0] += r[0]; s[1] += r[1]; s[2] += r[2]; n++; } track.push(s.map((v) => v / n)); }
  const out = { sc, frames, track };
  cache.set(key, out);
  return out;
}

function draw() {
  const W = innerWidth, H = innerHeight, N = st.approaches.length, line = +(q.get("line") || 1);
  const sets = st.approaches.map((ap) => Array.from({ length: line }, (_, i) => bake(st.scene, ap, i)));
  const cols = N > 2 && W / H < 2.4 ? 2 : N, rows = Math.ceil(N / cols), w = W / cols, h = H / rows;
  const lead = sets[0][0], i0 = Math.max(0, Math.min(lead.frames.length - 1, Math.round(st.t * HZ)));
  // Follow a common track so side-by-side views share a camera.
  const f = line > 1 ? [AT[0], lead.track[i0][1], 1] : lead.track[i0];
  const fz = 0.35 + f[2] * 0.55;
  const D = st.dist || (line > 1 ? 15 : lead.sc.kind === "block" ? 7.2 : 8.2) * (w / h < 1.3 ? 1.3 : 1);
  const A = (st.angle * Math.PI) / 180, E = (st.elev * Math.PI) / 180, cam = stage.camera;
  cam.up.set(0, 0, 1);
  cam.position.set(f[0] + Math.cos(A) * Math.cos(E) * D, f[1] + Math.sin(A) * Math.cos(E) * D, fz + Math.sin(E) * D);
  cam.lookAt(f[0], f[1], fz); cam.fov = 30; cam.updateProjectionMatrix();
  const show = (set) => {
    for (const k in pool) pool[k].forEach((b) => (b.root.visible = false));
    balls.forEach((b) => (b.visible = false)); capGroup.visible = st.caps;
    const all = [], used = {};
    set.forEach((S, i) => {
      const fr = S.frames[Math.min(i0, S.frames.length - 1)];
      fr.forEach((p, k) => {
        const kit = k ? "away" : "home", key = p.build + kit; used[key] = (used[key] || 0) + 1;
        const body = take(p.build, kit, used[key] - 1); apply(body, p); body.root.visible = !st.caps || q.get("caps") === "2"; all.push(p);
        if (k === 0 && S.sc.kind !== "block") { const b = ball(i); b.visible = true; b.position.fromArray(p.p[B.socket_ball]); b.quaternion.fromArray(p.q[B.socket_ball]); }
      });
    });
    if (st.caps) drawCaps(all);
    return all;
  };
  const views = sets.map((set, n) => ({ x: (n % cols) * w, y: H - (Math.floor(n / cols) + 1) * h, w, h, show: () => show(set) }));
  stage.draw(views, st.t, [f[0], f[1]], stage.multi ? [] : show(sets[0]));
  const labels = $("[data-labels]");
  labels.replaceChildren(...(N > 1 ? st.approaches.map((ap, n) => { const s = document.createElement("span"); s.textContent = LABELS[ap]; s.style.left = `${(n % cols) * w + w / 2}px`; s.style.top = `${Math.floor(n / cols) * h + 10}px`; return s; }) : []));
  return lead;
}

window.lab = {
  st,
  shot({ scene, approaches, t = 0, angle, across, elev, dist, caps, opts } = {}) {
    if (opts !== undefined) st.extra = opts ? JSON.stringify(opts) : "";
    if (scene) st.scene = scene; if (approaches) st.approaches = approaches;
    if (angle !== undefined) st.angle = angle; if (elev !== undefined) st.elev = elev; if (dist !== undefined) st.dist = dist; if (caps !== undefined) st.caps = caps;
    const S = bake(st.scene, st.approaches[0], 0);
    // `across` places the camera off the line between the two men.
    if (across !== undefined) { const A = S.sc.a[S.sc.start], O = S.sc.b[S.sc.start]; st.angle = (Math.atan2(O.y - A.y, O.x - A.x) * 180) / Math.PI + across; }
    st.t = S.sc.start / HZ + t;
    draw();
    return canvas.toDataURL("image/jpeg", 0.9);
  },
};
$("[data-note]").textContent = "";

if (!manual) {
  const ui = $("[data-ui]"); ui.hidden = false;
  const row = (items) => { const d = document.createElement("div"); for (const [label, on, act] of items) { const b = document.createElement("button"); b.textContent = label; b.onclick = () => { act(); b.blur(); sync(); }; b.sync = () => b.setAttribute("aria-pressed", !!on()); d.append(b); } ui.append(d); };
  const sync = () => ui.querySelectorAll("button").forEach((b) => b.sync());
  row(Object.keys(SCENARIOS).map((n) => [n, () => st.scene === n, () => { st.scene = n; st.t = 0.2; }]));
  const names = Object.keys(APPROACHES);
  row([...names.map((n) => [LABELS[n], () => st.approaches.length === 1 && st.approaches[0] === n, () => { st.approaches = [n]; st.t = 0.2; }]),
    ...(stage.multi ? [["Compare", () => st.approaches.length > 1, () => { const own = names.filter((n) => n !== "baseline"); st.approaches = own.length > 1 ? own : names; st.t = 0.2; }]] : []),
    ["Pause", () => st.paused, () => (st.paused = !st.paused)], ["Slow", () => st.speed < 1, () => (st.speed = st.speed < 1 ? 1 : 0.3)]]);
  sync();
  addEventListener("keydown", (e) => { if (e.code === "Space") { st.paused = !st.paused; e.preventDefault(); sync(); } });
  let drag = null;
  canvas.onpointerdown = (e) => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); };
  canvas.onpointermove = (e) => { if (!drag) return; st.angle -= (e.clientX - drag[0]) * 0.4; st.elev = Math.max(3, Math.min(85, st.elev + (e.clientY - drag[1]) * 0.3)); drag = [e.clientX, e.clientY]; };
  canvas.onpointerup = () => (drag = null);
  let last = performance.now();
  const loop = (now) => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (!st.paused) st.t += dt * st.speed;
    const S = bake(st.scene, st.approaches[0], 0);
    if (st.t > S.frames.length / HZ + 0.4) st.t = 0.2;
    draw();
    $("[data-note]").textContent = `${(st.t - S.sc.start / HZ).toFixed(2)} s from contact · drag to orbit`;
  };
  requestAnimationFrame(loop);
}
window.labReady = true;
