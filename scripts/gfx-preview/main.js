// Preview page: a few real snaps through the new renderer, with an instant
// replay after notable plays.
//   play=pass|tackle|sack|deep|pick   cam=game|eyes   renderer=old
//   wear=lush|light|worn|<0..1.5>   quality=0..2 (fixed)   ui=0   stats   vision
//   loop (repeat one snap without replays)   replay (open on the replay)
//   kickoff=day|dusk|night   weather=clear|wind|rain|snow   look=<name>
// Development harness; serve the repository root. Not deployed.
//   manual (frames advance only through window.gfx)
import { DT } from "../../qb/js/sim/engine.js";
import { KNOBS } from "../../qb/js/sim/knobs.js";
import { visionFor, updateMemory, rememberAll } from "../../qb/js/sim/vision.js";
import { resolveTheme } from "../../qb/js/render/teams.js";
import { createWorld as createOldWorld } from "../../qb/js/gameday/world.js";
import { whoFalls } from "../../qb/js/gameday/motion.js";
import { flightScale, isSack } from "../../qb/fp/js/view.js";
import { createDirector, createReplay, applyPose, createInterpolator } from "../../qb/gfx/camera/index.js";
import { createStepDown } from "../../qb/gfx/render/quality.js";
import { createWorld, WEAR } from "../../qb/gfx/render/world.js";
import { createEyeCamera, createClock } from "./cameras.js";
import { PLAYS, loadDay, createPlay, outcome } from "./plays.js";

const q = new URLSearchParams(location.search);
const $ = (s) => document.querySelector(s);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const manual = q.has("manual");
// The frame benchmark restarts and repeats one snap by itself.
const benched = !!window.__qbBench, looped = q.has("loop");
const HOLD = 2.2; // seconds on the live shot after the whistle
const REHEARSE = 2; // simulation steps per unseen frame before an early replay

const first = createPlay(await loadDay(PLAYS[0].date), PLAYS[0]);
const weather = q.get("weather") ? { ...first.game.weather, kind: q.get("weather") } : q.get("kickoff") ? { kind: "clear" } : first.game.weather;
const theme = resolveTheme({ playbook: PLAYS[0].book, seedKey: first.game.seedKey, kickoff: q.get("kickoff") || "dusk", weather, road: first.game.road });

let index = Math.max(0, PLAYS.findIndex((p) => p.id === q.get("play"))), day = await loadDay(PLAYS[index].date);
const asked = q.get("wear");
let wear = Object.hasOwn(WEAR, asked || "") ? asked : asked && Number.isFinite(+asked) ? +asked : "light";
let mode = q.get("cam") === "eyes" ? "eyes" : "game", useVision = q.has("vision"), paused = false, fixed = null;

let d, s, director, interp, rp = null, at = null, clock = 0, recent = [];
let missed = null, fallers = null, recorded = null, fall = null;
let now = 0, acc = 0, deadFor = 0, cut = true, jump = false, mem, drawn = null;
const eyeCam = createEyeCamera({ calm: true });
let preparing = null; // an early replay being recorded over several frames

// Lowers quality between snaps unless it was pinned or is being measured.
const pacer = manual || benched || q.has("quality") || q.has("replay") ? null : createStepDown();

function restart() {
  if (pacer && pacer.settle()) views.new.world.setQuality(pacer.level);
  d = createPlay(day, PLAYS[index]);
  s = d.state;
  director = createDirector(); interp = createInterpolator();
  acc = deadFor = clock = 0; rp = at = recorded = fall = fallers = preparing = null; cut = true; mem = new Map();
  eyeCam.look.yaw = eyeCam.look.pitch = 0;
}
restart();
eyeCam.look.yaw = Number(q.get("yaw") || 0);
eyeCam.look.pitch = Number(q.get("pitch") || 0);

// One canvas per renderer. The other is made the first time it is asked
// for, so switching keeps the same moment and camera.
const views = {};
let view, world, camera, canvas = $("[data-canvas]");
async function mount(kind) {
  if (views[kind]) return views[kind];
  let c = $("[data-canvas]");
  if (views.new || views.old) { c = document.createElement("canvas"); c.hidden = true; $("canvas").before(c); }
  listen(c);
  const w = kind === "old" ? createOldWorld(c) : createWorld(c, { theme, snap: s, look: q.get("look") || undefined, preserve: manual, wear });
  w.setQuality(kind === "old" ? 0 : pacer ? pacer.level : Number(q.get("quality") || 0));
  const cam = w.camera({ near: 0.06 });
  if (kind === "new") await w.ready;
  else {
    // The old renderer finishes loading between frames.
    w.resize(320, 180, 1);
    do { w.draw({ state: s, theme, now, cut: true, scale: 1, focus: [s.qb.x, s.qb.y] }, cam); await wait(50); } while (!w.stats().players.ready);
  }
  return (views[kind] = { kind, canvas: c, world: w, camera: cam });
}
function use(v) {
  if (preparing) { restart(); world.setSnap?.(d.scenario); }
  for (const o of Object.values(views)) o.canvas.hidden = o !== v;
  view = v; ({ world, camera, canvas } = v);
  world.setSnap?.(d.scenario);
  world.setWear?.(wear);
  if (v.world.records && d.frames.length && recorded !== v.world) missed = d;
  jump = true; // reseat players in a world that missed some frames
}

// Plays whatever is left of this snap through the players unseen, so
// that the replay has all of its contact. Yields after each frame played.
function recording() {
  if (world.records && recorded !== world && missed === d) { restart(); world.setSnap?.(d.scenario); }
  return (preparing = record());
}
function* record() {
  if (!world.records || recorded === world) return;
  const pose = (steps) => { now += steps * DT; world.rehearse({ state: s, theme, now, lead: 0, cut: cut || jump, scale: 1, ballScale: 1.5 }); cut = jump = false; };
  const run = (steps, until) => { let k = 0; for (; k < steps && !until(); k++) d.tick(); pose(Math.max(1, k)); };
  if (cut || jump) pose(1);
  // Contact begins at the snap, so the wait before it is covered coarsely.
  while (s.phase === "presnap" && d.steps < 2400) { run(6, () => s.phase !== "presnap"); yield; }
  while (!d.over && d.steps < 2400) { run(REHEARSE, () => d.over); yield; }
  // Contact takes the pair over on the frames just past the whistle.
  for (let i = 0; i < 3 && deadFor < 3 * DT; i++) { deadFor += DT; pose(1); }
  if (d.over && d.frames.length) d.show(d.frames.length - 1);
  recorded = world;
  fall = world.fall(s, 1);
}
const prepare = (budget) => {
  const t = performance.now();
  while (!preparing.next().done) if (performance.now() - t > budget) return false;
  preparing = null;
  return true;
};
function build(more) {
  if (!preparing) recording();
  prepare(Infinity);
  d.finish();
  d.show(d.frames.length - 1);
  return createReplay(s, d.frames, { aspect: innerWidth / innerHeight, recent, ...world.staging, fall: recorded === world ? fall : null, ...more });
}
function replay(r) {
  if (!r) return r;
  fallers = whoFalls(s);
  rp = r; at = null; clock = 0; jump = true;
  recent = [...r.shots.map((x) => x.kind), ...recent].slice(0, 4);
  return r;
}
let picks = 0;
async function choose(i, byHand = false) {
  const mine = ++picks;
  i = (i + PLAYS.length) % PLAYS.length;
  const next = await loadDay(PLAYS[i].date);
  if (mine !== picks) return;
  index = i; day = next;
  if (byHand) paused = false;
  restart();
  world.setSnap?.(d.scenario);
  sync();
}

function tick() {
  if (d.over) { deadFor += DT; return; }
  if (s.phase === "presnap") rememberAll(mem, s, now);
  d.tick();
  if (s.phase === "live" || s.phase === "air") { const v = visionFor(s, KNOBS); if (v) updateMemory(mem, s, v, now); }
}

function liveFrame(dt, aspect) {
  now += dt;
  acc += dt;
  while (acc >= DT - 1e-9) { acc = Math.max(0, acc - DT); tick(); }
  const lead = s.phase === "live" || s.phase === "air" || s.phase === "yac" ? Math.min(acc, DT) : 0;
  let eyes, eyesUp = 0, focus, ballScale = 1.5, hard = cut;
  const seated = mode === "eyes";
  if (seated) {
    ({ eyes, eyesUp, focus } = eyeCam.update(camera, s, { aspect, dt, now, cut, lead, deadFor }));
    ballScale = flightScale(s, lead);
  } else {
    const pose = director.update(s, interp.sample(s, lead, { cut }), { dt, aspect, cut });
    applyPose(camera, pose);
    focus = pose.focus; hard = cut || !!pose.cut;
  }
  if (fixed) { eyes = undefined; eyesUp = 0; }
  let hide;
  // As in First Person, nobody is hidden on a sack: the man who made it belongs in view.
  if (eyes !== undefined && (s.phase === "air" || s.phase === "yac" || (s.phase === "dead" && !isSack(s)))) {
    hide = new Set([...s.offense, ...s.defense].filter((p) => p !== s.qb && p.id !== s.carrier && Math.hypot(p.x - camera.position.x, p.y - camera.position.y) < 1.3).map((p) => p.id));
  }
  const v = useVision && !seated && (s.phase === "live" || s.phase === "air") ? visionFor(s, KNOBS) : null;
  return { state: s, theme, now, lead, cut: hard || jump, scale: 1, ballScale, eyes, eyesUp, hide, focus, vision: v ? { v, mem, now } : null, lines: !seated };
}
function replayFrame(dt) {
  clock += dt;
  at = rp.sample(clock);
  d.show(at.tape.step);
  now += dt * at.speed;
  applyPose(camera, at.pose);
  return { ...at.view, tape: at.view.tape && { ...at.view.tape }, theme, now, cut: cut || jump || at.pose.cut, scale: 1, ballScale: 1.1, focus: at.pose.focus, lines: false, cheer: 0.6,
    ...(at.after > 0 ? { contactReplay: true, fallers, deadFor: at.after } : null) };
}
let more = null; // (state) => extra frame fields, such as { art }
function frame(dt, blind = false) {
  const w = innerWidth, h = innerHeight;
  world.resize(w, h, Math.min(devicePixelRatio || 1, 1.5));
  const near = mode === "eyes" && !rp ? 0.06 : 0.4;
  if (camera.near !== near) { camera.near = near; camera.updateProjectionMatrix(); }
  const f = rp ? replayFrame(dt) : liveFrame(dt, w / h);
  if (fixed) {
    camera.up.set(0, 0, 1);
    camera.position.set(fixed[0], fixed[1], fixed[2]);
    camera.lookAt(fixed[3], fixed[4], fixed[5]);
    camera.fov = fixed[6] || 40;
    camera.updateProjectionMatrix();
  }
  if (more) Object.assign(f, more(s));
  if (view.kind === "new") { f.blind = blind; if (manual) f.nearPx = 70; }
  drawn = world.draw(f, camera);
  if (!rp) eyeCam.seen(drawn.players.get(s.qb.id));
  cut = jump = false;
}

let drag = null;
function listen(c) {
  c.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY }; c.setPointerCapture(e.pointerId); });
  c.addEventListener("pointermove", (e) => {
    if (!drag || mode !== "eyes" || rp) return;
    // The head turns the way the pointer goes, as in First Person.
    eyeCam.look.yaw = Math.max(-1.3, Math.min(1.3, eyeCam.look.yaw - (e.clientX - drag.x) * 0.004));
    eyeCam.look.pitch = Math.max(-0.6, Math.min(0.6, eyeCam.look.pitch - (e.clientY - drag.y) * 0.004));
    drag = { x: e.clientX, y: e.clientY };
  });
  c.addEventListener("pointerup", () => (drag = null));
}

if (q.get("fixed")) fixed = q.get("fixed").split(",").map(Number);
try {
  use(await mount(q.get("renderer") === "old" ? "old" : "new"));
} catch (err) {
  $("[data-loading]").textContent = `Could not start: ${err.message}`;
  throw err;
}
$("[data-loading]").hidden = true;

// ---- controls
const ui = $("[data-ui]"), chip = $("[data-chip]"), note = $("[data-note]");
const btn = (k) => ui.querySelector(`[data-act=${k}]`);
const WEARS = { lush: "Lush", light: "Light wear", worn: "Worn" }, ORDER = ["light", "worn", "lush"];
let swapping = false;

function sync() {
  for (const b of ui.querySelectorAll("[data-play]")) b.setAttribute("aria-pressed", +b.dataset.play === index);
  for (const b of ui.querySelectorAll("[data-cam]")) b.setAttribute("aria-pressed", !rp && b.dataset.cam === mode);
  for (const b of ui.querySelectorAll("[data-look]")) b.setAttribute("aria-pressed", b.dataset.look === view.kind);
  btn("replay").setAttribute("aria-pressed", !!rp || !!preparing);
  btn("pause").textContent = paused ? "Play" : "Pause";
  btn("wear").disabled = view.kind === "old";
  btn("wear").textContent = `Turf: ${WEARS[wear] ?? wear}`;
  ui.classList.toggle("busy", swapping);
}
async function show(kind) {
  if (swapping || kind === view.kind) return;
  swapping = true; sync(); label();
  try { use(await mount(kind)); } finally { swapping = false; sync(); label(); }
}
function setMode(m) {
  mode = m === "eyes" ? "eyes" : "game";
  cut = true; eyeCam.look.yaw = eyeCam.look.pitch = 0;
  if (rp || preparing) restart();
  sync();
}
let said = "";
function label() {
  const t = swapping ? "Loading…" : preparing ? "Replay" : rp && at ? `Replay · ${at.label}` : d.over ? outcome(s.result) : mode === "eyes" && s.phase === "presnap" ? "Drag to look around" : "";
  if (t === said) return;
  chip.textContent = said = t;
  chip.hidden = !t || ui.hidden;
  chip.classList.toggle("replay", !!rp || !!preparing);
}
const acts = {
  replay: () => {
    if (rp || preparing) restart();
    else if (!d.over && world.records && !manual) { recording(); paused = false; }
    else if (replay(build())) paused = false;
  },
  again: () => { restart(); paused = false; },
  pause: () => (paused = !paused),
  wear: () => { if (view.kind === "old") return; wear = ORDER[(ORDER.indexOf(wear) + 1) % ORDER.length]; world.setWear(wear); },
};
PLAYS.forEach((p, i) => {
  const b = document.createElement("button");
  b.dataset.play = i; b.textContent = p.label; b.title = `Key ${i + 1}`;
  $("[data-plays]").append(b);
});
ui.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  b.blur();
  const k = b.dataset;
  if (k.play) choose(+k.play, true);
  else if (k.cam) setMode(k.cam);
  else if (k.look) show(k.look);
  else acts[k.act]();
  sync();
});
addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const n = /^Digit([1-9])$/.exec(e.code);
  const a = { Space: "pause", KeyR: "again", KeyI: "replay", KeyT: "wear" }[e.code];
  if (e.repeat) { if (a || n || /^Arrow|^Key[BCV]$/.test(e.code)) e.preventDefault(); return; }
  if (a) acts[a]();
  else if (n && +n[1] <= PLAYS.length) choose(n[1] - 1, true);
  else if (e.code === "ArrowRight") choose(index + 1, true);
  else if (e.code === "ArrowLeft") choose(index - 1, true);
  else if (e.code === "KeyB") show(view.kind === "old" ? "new" : "old");
  else if (e.code === "KeyC") setMode(mode === "eyes" ? "game" : "eyes");
  else if (e.code === "KeyV") useVision = !useVision;
  else return;
  e.preventDefault(); sync();
});

window.gfx = {
  theme,
  get world() { return world; },
  get camera() { return camera; },
  state: () => s,
  drawn: () => drawn,
  restart() { restart(); now = 0; },
  play: (id) => choose(Math.max(0, PLAYS.findIndex((p) => p.id === id))),
  // Starts this snap's instant replay and describes it. `force` names one
  // kind of shot for every beat.
  replay(force) {
    const r = replay(build(force ? { force } : { recent: [] }));
    return r && { story: r.story, duration: r.duration, shots: r.shots.map((x) => ({ kind: x.kind, beat: x.beat, start: x.start, dur: x.dur, key: x.start + x.keyU, post: x.j.post })) };
  },
  // Runs the play up to `t` seconds after the snap, or `t` seconds into
  // the replay, in fixed steps.
  async seek(t, every = 2) {
    frame(0, true);
    for (let i = 1; rp ? clock < t - 1e-6 && !at.done : s.phase === "presnap" || (s.t < t - 1e-6 && !d.over); i++) {
      frame(DT * every, true);
      if (i % 30 === 0) await wait();
    }
  },
  step(ms = 0, blind = false) { if (!preparing) frame(ms / 1000, blind); return rp ? clock : s.t; },
  cam: setMode,
  wear(w) { wear = w; world.setWear?.(w); },
  look: show,
  fixed(a) { fixed = a; },
  more(fn) { more = fn; },
  image: (type = "image/jpeg", k = 0.92) => canvas.toDataURL(type, k),
};
if (q.has("replay")) {
  // Lets the frame benchmark time a replay when this page is served
  // under another file name.
  window.benchHooks = { ready: true, start: () => gfx.replay(), phase: () => (rp && !at?.done ? "live" : "dead"), stats: () => world.stats() };
  gfx.replay();
}

if (!manual) {
  ui.hidden = $("[data-credits]").hidden = q.get("ui") === "0";
  sync();
  if (!looped && !benched) for (const p of PLAYS) loadDay(p.date).catch(() => {});
  let prev = performance.now(), avg = 16, over = 0, moving = false;
  const steady = createClock();
  const next = () => { over = 0; moving = true; choose(index + 1).catch(restart).finally(() => (moving = false)); };
  const advance = (dt) => {
    if (benched || moving) return;
    if (preparing) {
      // The picture holds while the rest of the play is recorded in slices.
      if (!swapping && prepare(20)) { if (!replay(build())) restart(); sync(); }
      return;
    }
    if (rp) { if (at?.done && (over += dt) > 0.8) next(); }
    else if (looped) { if (deadFor > 3.5) restart(); }
    else if (deadFor > HOLD) {
      const r = build();
      if (r?.notable) { replay(r); sync(); } else next();
    }
  };
  const loop = (t) => {
    requestAnimationFrame(loop);
    if (pacer && !paused && !swapping && !moving && !rp && !preparing && view.kind === "new" && s.phase !== "presnap" && !d.over) pacer.frame(t - prev);
    const ms = Math.min(100, Math.max(0, t - prev));
    prev = t;
    avg += (ms - avg) * 0.05;
    const dt = paused ? 0 : steady(ms) / 1000;
    advance(dt);
    if (!preparing) frame(dt);
    label();
    if (q.has("stats")) { const st = world.stats(); note.textContent = `${(1000 / avg).toFixed(0)} fps · ${st.calls} draws · ${Math.round(st.triangles / 1000)}k tris`; }
  };
  requestAnimationFrame(loop);
}
window.gfxReady = true;
