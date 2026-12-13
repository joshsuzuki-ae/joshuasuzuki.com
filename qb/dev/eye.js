// Developer page: the Gameday world seen from the quarterback's eyes, to
// judge it at eye level and as a worked example of js/gameday/world.js.
// Not loaded by the game.
//
//   drag or arrow keys  look around        Space  snap, then the next play
//   P  pause            H  the huddle      B  step back to see his body
//
// Query: los=<yard line>, down, togo, kick=day|dusk|night, wx=rain|snow,
// quality=4..0 (4 is the best; 1 is everyone's far copy at half size; 0 is
// the same with the players drawn in code), players=drawn and motion=eased
// (the players the game falls back to, on every rung), t=<seconds into the
// play to hold at>, yaw=<radians left of downfield>, pitch, fov, back=<yards
// behind his eyes>, up=<yards above them: the ball he carries in the pocket
// comes up with it, as a game tells the world (eyesUp); carry=low leaves it
// where it was>, cheer=<0 to 1, how loud the crowd
// is>, wind=<x>,<y> (yards a second across and down the field, for the flags
// and the streamers on the uprights), note=0.
//
// To look at one call instead of the stock snap: concept=<its key> with
// formation, coverage, kill, seed, runType, protect=max (the backs and tight
// ends stay in), throw=<seconds> (throw=-1 never throws, so an RPO or the
// shovel option is handed off), to=<receiver id>, type=bullet|touch|lob (the
// game's own choice for the route if left out). run=<1 or -1>: he keeps the
// ball, leaves the pocket that way at two seconds, tucks it at 2.4 and runs
// until he is tackled; with slide=<yards>, he slides that far past the line.
// watch: from his eyes, he follows the ball to the man it is thrown to.
// See sim/offense.js and sim/defense.js for the keys. A handoff's run is
// played out after the whistle with sim/run-film.js, as the game does.
// tape: when the play is over it runs again at half speed from what was
// recorded each step, the way the game's teach tape does, and the world is
// told what the tape is showing (tape=loop keeps running it). Two more
// cameras for checking a play from outside: cam=broadcast or cam=all22 (the
// game's own two),
// and follow=<player id, or carrier> with side=<radians round him>,
// dist=<yards> and look=<yards up to aim at>; with still, the camera stays
// on where he was when the shot began.
// size=<n>: the players drawn n times life size (1.14 from the two
// cameras above, life size otherwise; the game draws them 1.25 times on a
// desk and 1.6 on a phone).
// line=<seconds>: with a call (concept=), the offense is set at the line
// with that long on the play clock and the time before the snap runs: the
// defense takes its steps and sways. shown=<0, 1 or 2>: the shell the
// defense shows before the snap (one that isn't the coverage's own is a
// disguise, and the men out of place step to their real spots as the clock
// runs down from 20). book=<playbook id>: the call is run from that book
// (johnson's shifts before every snap, and the defense steps to its real
// look and back).
// eyes=<player id>: the world is told the camera is in that player's eyes
// whichever camera is looking, to see from outside what it does for one
// there (he is drawn without his head, nobody is moved off him, and after
// a sack he stays down).
// manual: frames advance only when window.eyeStep(ms) is called, for
// recording.
import { DT, command, step, createSnap, autoThrowType } from "../js/sim/engine.js";
import { createRunFilm } from "../js/sim/run-film.js";
import { createRng } from "../js/sim/rng.js";
import { CENTER_X } from "../js/sim/field.js";
import { KNOBS } from "../js/sim/knobs.js";
import { createGame, startSnap, buildScenario } from "../js/sim/game.js";
import { DEFAULT_PLAYBOOK, bookSetup } from "../js/sim/playbooks.js";
import { resolveTheme } from "../js/render/teams.js";
import { createWorld } from "../js/gameday/world.js";
import { cameraGoal, easePose } from "../js/gameday/rigs.js";

const q = new URLSearchParams(location.search);
const num = (k, d) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
const canvas = document.querySelector("[data-canvas]");
const note = document.querySelector("[data-note]");
const world = createWorld(canvas, { players: q.get("players") === "drawn" ? "drawn" : "skinned", motion: q.get("motion") === "eased" ? "eased" : "captured" });
const camera = world.camera({ fov: num("fov", 62), near: 0.06 });
world.setQuality(4 - Math.max(0, Math.min(4, num("quality", 4))));

const game = createGame("daily", KNOBS, { prebuilt: { scenarios: [], weather: null }, playbook: DEFAULT_PLAYBOOK });
const scenario = buildScenario(createRng(num("seed", 7)), { down: num("down", 1), togo: num("togo", 10), los: num("los", 35), ballX: CENTER_X }, KNOBS, { book: DEFAULT_PLAYBOOK });
const wx = q.get("wx");
const theme = resolveTheme({ team: q.get("team") || undefined, playbook: DEFAULT_PLAYBOOK, seedKey: "eye", kickoff: q.get("kick") || "dusk", weather: wx ? { kind: wx } : null, road: q.has("road") });

// The stock snap, or the call asked for, run the way the game runs its own
// (the quarterback's drop and eyes are his).
const concept = q.get("concept");
const newSnap = () =>
  concept
    ? createSnap({ seed: num("seed", 7), knobs: KNOBS, los: num("los", 35), ballX: CENTER_X, dir: 1, down: 1, togo: 10, formation: q.get("formation") || "gunTrips", concept, kill: q.get("kill") || (concept === "stick" ? "verts" : "stick"), coverage: q.get("coverage") || "cover3", runType: q.get("runType") || undefined, auto: !q.has("run"), scramble: q.has("run"), ...(q.has("line") ? { playClock: num("line", 40) } : {}), ...(q.has("shown") ? { shownShell: num("shown", 1) } : {}), ...(q.has("book") ? { book: bookSetup(q.get("book"), null) } : {}) })
    : startSnap(game, scenario);
const blow = (q.get("wind") || "").split(",").map(Number);
const lineCalls = (s) => {
  if (concept && q.has("line")) command(s, { type: "set" });
  if (q.get("protect") === "max") command(s, { type: "maxProtect" });
  if (blow.length === 2 && blow.every(Number.isFinite)) s.weather = { kind: wx || "wind", mph: Math.round(Math.hypot(...blow) / 0.4889), wind: { x: blow[0], y: blow[1] } };
  return s;
};
let state = lineCalls(newSnap());
const cam = q.get("cam") === "broadcast" || q.get("cam") === "all22" ? q.get("cam") : q.has("follow") ? "follow" : "eyes";
const rig = {};
const spot = { x: 0, y: 0 };
const holdAt = num("t", -1);
const look = { yaw: num("yaw", 0), pitch: num("pitch", -0.06), back: num("back", 0), up: num("up", 0) };
let paused = false;
let huddle = q.has("huddle");
let acc = 0;
let thrown = false;
let left = false;
let tucked = false;
let cut = true;
let last = performance.now();
let eye = null;
if (holdAt >= 0) command(state, { type: "snap" });

let film = null;
let filmed = null;
let drawn = null;

// The tape, kept the way snap-flow keeps it: after every step, where
// everyone and the ball were, how they were moving, who was on the ground,
// the man each screen blocker had, and the phase.
const PHASES = ["live", "air", "yac", "dead"];
const SLOTS = 7;
let frames = [];
let tape = null;
function record() {
  const f = [];
  for (const p of [...state.offense, ...state.defense]) {
    const man = p.screenBlock && p.screenBlock.engaged ? state.byId[p.screenBlock.engaged] : null;
    f.push(p.x, p.y, p.facing, p.vx, p.vy, p.down > 0 ? p.down : 0, man && man.blockedUntil > state.t ? man.id : null);
  }
  f.push(state.ball.x ?? 0, state.ball.y ?? 0, state.ball.z ?? 0, PHASES.indexOf(state.phase));
  frames.push(f);
}
function show(f) {
  [...state.offense, ...state.defense].forEach((p, i) => {
    [p.x, p.y, p.facing, p.vx, p.vy, p.down] = f.slice(i * SLOTS, i * SLOTS + 6);
    if (p.screenBlock) p.screenBlock.engaged = f[i * SLOTS + 6];
  });
  [state.ball.x, state.ball.y, state.ball.z] = f.slice(-4, -1);
}
// One display frame of the tape, at half speed. False once it has run out.
function runTape(dt) {
  if (!tape) tape = { i: 0, step: 0, fraction: 0, phase: "live", t: 0 };
  else tape.i += dt * 60 * 0.5;
  if (Math.floor(tape.i) >= frames.length) {
    if (q.get("tape") !== "loop") {
      show(frames[frames.length - 1]);
      tape = null;
      frames = [];
      return false;
    }
    tape.i = 0;
    cut = true;
  }
  tape.step = Math.floor(tape.i);
  tape.fraction = tape.step < frames.length - 1 ? tape.i - tape.step : 0;
  const f = frames[tape.step];
  tape.phase = PHASES[f[f.length - 1]] ?? "live";
  tape.t = (tape.step + 1 + tape.fraction) * DT;
  show(f);
  return true;
}

function advance(dt) {
  if (paused) return;
  if (state.phase === "presnap") {
    // (The time before the snap, when asked for.)
    if (!concept || !q.has("line")) return;
    acc = Math.min(acc + dt, 0.1);
    while (acc >= DT && state.phase === "presnap") {
      acc -= DT;
      step(state);
    }
    return;
  }
  // A handoff's run, played out from its result once the play is dead.
  if (state.phase === "dead" && filmed !== state && state.result && state.result.kind === "run" && state.run) {
    filmed = state;
    film = createRunFilm(state);
  }
  if (film) {
    acc = Math.min(acc + dt, 0.1);
    while (film && acc >= DT) {
      acc -= DT;
      if (film.step(DT)) film = null;
      record();
    }
    return;
  }
  if (state.phase === "dead") {
    if (q.has("tape") && frames.length) runTape(dt);
    return;
  }
  acc = Math.min(acc + dt, 0.1);
  while (acc >= DT) {
    if (holdAt >= 0 && state.t >= holdAt) {
      acc = 0;
      return;
    }
    acc -= DT;
    if (q.has("run") && state.phase === "live") {
      if (!left && state.t >= 2) left = command(state, { type: "escape", dir: num("run", 1) < 0 ? -1 : 1 });
      if (left && !tucked && state.t >= 2.4) tucked = command(state, { type: "run" });
      if (q.has("slide") && state.qb.y > state.los + num("slide", 4)) command(state, { type: "slide" });
    } else if (!thrown && num("throw", 1.7) >= 0 && state.phase === "live" && state.t >= num("throw", 1.7) && state.reads.length) {
      const to = state.byId[q.get("to")] || state.byId[state.reads[0].id];
      thrown = command(state, { type: "throw", id: to.id, throwType: q.get("type") || autoThrowType(state, to) }) || state.t > num("throw", 1.7) + 0.7;
    }
    step(state);
    record();
  }
}

function frame(now) {
  if (!q.has("manual")) requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  advance(dt);
  const moving = !paused && state.phase !== "presnap" && (state.phase !== "dead" || !!film) && !(holdAt >= 0 && state.t >= holdAt);
  const lead = moving && !tape ? acc : 0;
  const qb = state.qb;
  // The camera goes where his eyes were on the last frame (the world says
  // where that is), turned by the look angles; before the first frame, a
  // standing man's eye height.
  const ex = eye ? eye[0] : qb.x;
  const ey = eye ? eye[1] : qb.y;
  const ez = eye ? eye[2] : 1.9;
  // (watch: once the ball is away his eyes go with it to the man it is
  // for, and stay on whoever has it, as first person's do.)
  const seen = q.has("watch") && cam === "eyes" && state.phase !== "presnap" ? (state.carrier && state.carrier !== qb.id ? state.byId[state.carrier] : state.ball.target) : null;
  if (seen && Math.hypot(seen.x - ex, seen.y - ey) > 0.8) {
    const k = cut ? 1 : 1 - Math.exp(-dt * 7);
    const turn = Math.atan2(seen.y - ey, seen.x - ex) - Math.PI / 2 - look.yaw;
    look.yaw += Math.atan2(Math.sin(turn), Math.cos(turn)) * k;
    look.pitch += (Math.atan2(1.2 - ez, Math.hypot(seen.x - ex, seen.y - ey)) - look.pitch) * k;
  }
  const yaw = Math.PI / 2 + look.yaw;
  const cp = Math.cos(look.pitch);
  const dir = [Math.cos(yaw) * cp, Math.sin(yaw) * cp, Math.sin(look.pitch)];
  let scale = num("size", 1);
  if (cam === "broadcast" || cam === "all22") {
    scale = num("size", 1.14);
    easePose(rig, cameraGoal(cam, state, { aspect: window.innerWidth / window.innerHeight, huddle, replay: false, routes: null, safe: { left: 0.05, right: 0.95, top: 0.12, bottom: 0.86 }, figScale: scale }), dt, cut);
    camera.fov = rig.fov;
    camera.position.set(rig.x, rig.y, rig.z);
    camera.lookAt(rig.lx, rig.ly, rig.lz);
    camera.updateProjectionMatrix();
  } else if (cam === "follow") {
    // (follow=carrier is whoever has the ball once someone has; look=<yards
    // up> aims lower or higher than his chest.)
    const who = (q.get("follow") === "carrier" ? state.byId[state.carrier] : state.byId[q.get("follow")]) || qb;
    const k = cut ? 1 : 1 - Math.exp(-dt * 18);
    // (still: the camera stays where it was when the shot began, so a man
    // who moves is seen to move.)
    if (cut || !q.has("still")) {
      spot.x += (who.x - spot.x) * k;
      spot.y += (who.y - spot.y) * k;
    }
    const a = num("side", 0.9);
    const d = num("dist", 5);
    camera.position.set(spot.x + Math.cos(a) * d, spot.y + Math.sin(a) * d, 1.25 + num("up", 0));
    camera.lookAt(spot.x, spot.y, num("look", 1.02));
  } else {
    camera.position.set(ex - dir[0] * look.back, ey - dir[1] * look.back, ez + look.up);
    camera.lookAt(camera.position.x + dir[0], camera.position.y + dir[1], camera.position.z + dir[2]);
  }
  world.resize(window.innerWidth, window.innerHeight, Math.min(window.devicePixelRatio || 1, 2));
  const out = world.draw({ state, theme, now: now / 1000, lead, huddle, cut, scale, ballScale: scale > 1 ? 1.94 : 1, replay: !!tape, tape, cheer: num("cheer", 0), eyes: q.get("eyes") || (cam !== "eyes" || look.back > 0.5 || look.up > 0.5 ? undefined : qb.id), eyesUp: cam === "eyes" && !q.has("carry") ? look.up : 0 }, camera);
  drawn = out;
  cut = false;
  const me = out.players.get(qb.id);
  if (me) eye = me.eye;
  if (q.get("note") !== "0") {
    const st = world.stats();
    note.textContent = `${state.phase} t=${state.t.toFixed(2)}  yaw ${look.yaw.toFixed(2)} pitch ${look.pitch.toFixed(2)}  ${st.calls} calls ${Math.round(st.triangles / 1000)}k tris  quality ${4 - st.rung}/4\ndrag or arrows: look   Space: snap / next   P: pause   H: huddle   B: step back`;
  }
  window.eyeReady = world.stats().players.ready;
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
      state = lineCalls(newSnap());
      thrown = false;
      left = false;
      tucked = false;
      cut = true;
      eye = null;
      frames = [];
      tape = null;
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
  // Where the world drew the quarterback: his eye, hands, chest and ball.
  window.eyeInfo = () => (drawn ? drawn.players.get(state.qb.id) : null);
  window.eyeFilm = () => !!film;
  // What was drawn last: the step recorded or shown, and each man's pose.
  window.eyeDrawn = () => ({ step: tape ? tape.step : frames.length - 1, tape: tape && { ...tape }, taped: frames.length, phase: tape ? tape.phase : state.phase, ball: drawn && drawn.ball, kinds: drawn ? Object.fromEntries([...drawn.players].map(([id, v]) => [id, v.kind])) : {}, chests: drawn ? Object.fromEntries([...drawn.players].map(([id, v]) => [id, v.chest])) : {} });
  // A point in the world, in pixels on the page (null behind the camera).
  window.eyeScreen = (x, y, z) => world.screen(camera, x, y, z);
  last = 0;
} else requestAnimationFrame(frame);
