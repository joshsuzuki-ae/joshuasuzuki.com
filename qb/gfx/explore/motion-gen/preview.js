// Side-by-side preview of the generated clips against the character library.
// Needs qb/gfx/characters/ from the characters branch beside this folder (see README.md).
import { loadPlayers, createPlayer } from "../../characters/players.js";
import { createStage, football } from "../../characters/stage.js";
import * as THREE from "../../../js/gameday/vendor/three.module.min.js";
import { resolveTheme } from "../../../js/render/teams.js";
import { CLIPS_URL, VERSUS } from "./clips.js";

const q = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
const manual = q.has("manual");
if (q.has("bare")) document.body.classList.add("bare");
const stage = createStage($("view"));
const theme = resolveTheme({ team: "SF", opponent: "SEA", kickoff: "day" });
stage.setTheme(theme);
const extra = q.get("anims");
const lib = await loadPlayers({ clips: [extra && extra.startsWith("/") && !extra.startsWith("//") ? extra : CLIPS_URL.href] });
const clips = lib.rig.clips;
const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 1700);
const X = 26.65, Y = 45, FACE = -Math.PI / 2;
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), FWD = new THREE.Vector3(0, 0, 1);
const focus = new THREE.Vector3();
const pool = {};
let panes = [];
let now = 0;

function actor(key, build, kit) {
  if (!pool[key]) {
    const p = createPlayer(lib, build, kit);
    const ball = football();
    stage.scene.add(p.root, ball);
    p.model.traverse((o) => (o.frustumCulled = false));
    pool[key] = { p, ball };
  }
  return pool[key];
}

function show(list) {
  panes = list.map((s, i) => ({
    side: 0.7, dist: 5.2, z: 1.5, build: "receiver", ...s,
    c: clips[s.clip],
    ...actor(`${s.grid ? 0 : i}:${s.build || "receiver"}`, s.build || "receiver", theme.offense),
  }));
  const [cols, rows] = panes[0].grid || [panes.length, 1];
  $("labels").style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
  $("labels").style.gridTemplateRows = `repeat(${rows}, 1fr)`;
  $("labels").replaceChildren(...panes.map((s) => {
    const d = document.createElement("div"), t = document.createElement("span");
    t.textContent = s.label ?? s.clip;
    if (t.textContent) d.append(t);
    return d;
  }));
}

function pose(s, t) {
  const { p, c, ball } = s;
  if (s.at !== undefined) t = s.at;
  let time = t * (s.rate || 1) + (s.from || 0);
  time = c.loop ? ((time % c.duration) + c.duration) % c.duration : Math.min(Math.max(time, 0), c.duration);
  const f = time * c.fps, a = Math.min(Math.floor(f), c.n - 1), b = Math.min(a + 1, c.n - 1), k = f - a;
  const nb = p.bones.length * 4;
  p.bones.forEach((o, i) => o.quaternion.slerpQuaternions(q1.fromArray(c.rot, a * nb + i * 4), q2.fromArray(c.rot, b * nb + i * 4), k));
  if (p.splay && !c.fitted) {
    for (const [n, w] of [["upperarm_l", 1], ["upperarm_r", -1], ["thigh_l", 0.45], ["foot_l", -0.45], ["thigh_r", -0.45], ["foot_r", 0.45]])
      p.bones[lib.rig.index[n]].quaternion.premultiply(q1.setFromAxisAngle(FWD, p.splay * w));
  }
  const L = (i) => c.pos[a * 6 + i] + (c.pos[b * 6 + i] - c.pos[a * 6 + i]) * k;
  p.bones[lib.rig.index.pelvis].position.set(L(0), L(1), L(2));
  p.socket.position.set(L(3), L(4), L(5));
  let tx = 0, tz = 0;
  if (c.travel) {
    tx = c.travel[a * 2] + (c.travel[b * 2] - c.travel[a * 2]) * k;
    tz = c.travel[a * 2 + 1] + (c.travel[b * 2 + 1] - c.travel[a * 2 + 1]) * k;
  } else if (c.speed) {
    tx = Math.sin(c.heading || 0) * c.speed * t;
    tz = Math.cos(c.heading || 0) * c.speed * t;
  }
  const face = FACE + (s.turn || 0);
  const co = Math.cos(face), si = Math.sin(face);
  p.root.position.set(X + (tz * co - tx * si) * p.scale, Y + (tz * si + tx * co) * p.scale, 0);
  p.root.rotation.z = face;
  p.root.updateMatrixWorld(true);
  const has = s.ball ?? (Boolean(c.ball) || /(_hold|_carry|^qb_set)$|^throw$/.test(c.name));
  ball.visible = Boolean(has) && (c.release === undefined || time < c.release);
  p.socket.getWorldPosition(ball.position);
  p.socket.getWorldQuaternion(ball.quaternion);
}

function draw(t) {
  const cv = $("view"), W = cv.clientWidth, H = cv.clientHeight, R = stage.renderer;
  if (cv.width !== W || cv.height !== H) R.setSize(W, H, false);
  const [cols, rows] = panes[0].grid || [panes.length, 1];
  const w = W / cols, h = H / rows;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  R.setScissorTest(true);
  panes.forEach((s, i) => {
    for (const o of Object.values(pool)) o.p.root.visible = o.ball.visible = false;
    s.p.root.visible = true;
    const tt = s.at ?? t;
    pose(s, tt);
    focus.set(s.fixed ? X : s.p.root.position.x, s.fixed ? Y : s.p.root.position.y, s.look ?? 1.0);
    const ang = FACE + s.side;
    const far = s.dist * (manual ? 1 : Math.max(1, 0.8 / camera.aspect));
    camera.position.set(focus.x + Math.cos(ang) * far, focus.y + Math.sin(ang) * far, s.z);
    camera.lookAt(focus);
    const x = (i % cols) * w, y = H - (Math.floor(i / cols) + 1) * h;
    R.setViewport(x, y, w, h);
    R.setScissor(x, y, w, h);
    stage.render(camera, focus, tt);
  });
}

function choose(name) {
  const v = VERSUS[name] || {};
  const gen = { ...v, clip: name, label: `Generated: ${name.replace(/^gen_/, "")}` };
  show(clips[v.base] ? [{ ...v, clip: v.base, label: `${v.baseLabel}: ${v.base}` }, gen] : [gen]);
  const c = clips[name];
  $("note").textContent = [c.speed ? `${c.speed.toFixed(1)} yd/s` : "", c.entry_speed ? `${c.entry_speed} in, ${c.exit_speed} out yd/s` : "", c.source || ""].filter(Boolean).join(" · ");
  now = 0;
}
for (const n of Object.keys(VERSUS)) if (clips[n]) $("clip").add(new Option(n, n));
if (q.get("clip")) $("clip").value = q.get("clip");
window.preview = { show, draw, clips: Object.fromEntries(Object.entries(clips).map(([n, c]) => [n, { duration: c.duration, speed: c.speed, loop: c.loop }])) };
if (!manual) {
  choose($("clip").value);
  $("clip").onchange = () => choose($("clip").value);
  window.preview.current = () => ({ clip: panes.map((s) => s.clip), t: now });
  let before = performance.now();
  stage.renderer.setAnimationLoop((ms) => {
    now += Math.min(0.05, Math.max(0, (ms - before) / 1000)) * ($("slow").checked ? 0.25 : 1);
    before = ms;
    const len = Math.max(...panes.map((s) => (s.c.loop ? 4 : s.c.duration + 0.6)));
    draw(now % len);
  });
}
window.ready = true;
