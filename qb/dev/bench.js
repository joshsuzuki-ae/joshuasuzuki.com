// Developer benchmark: one scripted play on a loop through the game's own
// renderers. Not loaded by the game; nothing here is saved.
import { DT, command, step } from "../js/sim/engine.js";
import { createRng } from "../js/sim/rng.js";
import { CENTER_X } from "../js/sim/field.js";
import { KNOBS } from "../js/sim/knobs.js";
import { createGame, startSnap, buildScenario } from "../js/sim/game.js";
import { DEFAULT_PLAYBOOK } from "../js/sim/playbooks.js";
import { resolveTheme } from "../js/render/teams.js";
import * as cam2d from "../js/render/camera.js";
import * as r2d from "../js/render/renderer.js";
import { createGameday } from "../js/gameday/index.js";
import { summarize } from "../js/gameday/policy.js";

const $ = (sel) => document.querySelector(sel);
const stage = $("[data-stage]");
const canvas = $("[data-canvas]");
const ctx = canvas.getContext("2d");
const rows = $("[data-rows]");
const status = $("[data-status]");
const results = [];
const LEAD = new URLSearchParams(location.search).get("lead") !== "0";

const game = createGame("daily", KNOBS, { prebuilt: { scenarios: [], weather: null }, playbook: DEFAULT_PLAYBOOK });
const scenario = buildScenario(createRng(7), { down: 1, togo: 10, los: 35, ballX: CENTER_X }, KNOBS, { book: DEFAULT_PLAYBOOK });
const themeFor = (kickoff) => resolveTheme({ playbook: DEFAULT_PLAYBOOK, seedKey: "bench", kickoff, weather: null, road: false });

// The loop: set at the line, snap, throw to the first read, the whistle.
function createPlay() {
  let state = startSnap(game, scenario);
  let phaseT = 0;
  let acc = 0;
  let thrown = false;
  return {
    get state() {
      return state;
    },
    // Seconds since the last simulation step, as the game hands it to the
    // look (snap-flow's flow.lead).
    get lead() {
      return state.phase === "presnap" || state.phase === "dead" ? 0 : acc;
    },
    advance(dt) {
      phaseT += dt;
      if (state.phase === "presnap") {
        if (phaseT > 1.2) command(state, { type: "snap" });
        return;
      }
      if (state.phase === "dead") {
        if (phaseT > state.t + 1.2 + 1.2) {
          state = startSnap(game, scenario);
          phaseT = 0;
          thrown = false;
        }
        return;
      }
      acc = Math.min(acc + dt, 0.1);
      while (acc >= DT) {
        acc -= DT;
        if (!thrown && state.phase === "live" && state.t >= 1.6 && state.reads.length) thrown = command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" }) || state.t > 2.2;
        step(state);
      }
    },
  };
}

function viewFor(theme, quality) {
  return { aids: KNOBS.readAids, routes: null, hud: [], routeNames: null, hoverId: null, keyDefender: null, huddle: false, vision: null, focusId: null, knownRoutes: null, defLabels: false, reveal: false, tele: null, quality, theme, replay: false, figScale: 1.25 };
}

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

// One measured run: `seconds` of the loop, after a warm-up of a second and
// twenty frames (shaders compile and textures upload on the first ones).
async function measure({ look, light, rung, seconds }) {
  const theme = themeFor(light);
  const play = createPlay();
  const W = stage.clientWidth;
  const H = stage.clientHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cam = cam2d.createCamera();
  const gameday = look === "gameday" ? createGameday(stage) : null;
  stage.classList.toggle("three", !!gameday);
  if (!gameday) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    r2d.prepareTheme(theme);
  }
  const samples = [];
  const script = [];
  let last = await frame();
  const t0 = last;
  let first = true;
  let stats = null;
  let drawn = 0;
  let warmAt = 0;
  while (!warmAt || last - warmAt < seconds * 1000) {
    const now = await frame();
    const dt = now - last;
    last = now;
    const s0 = performance.now();
    play.advance(Math.min(dt, 100) / 1000);
    const state = play.state;
    const view = viewFor(theme, rung);
    // ?lead=0 draws on simulation steps only, to compare.
    if (LEAD) view.lead = play.lead;
    if (gameday) {
      gameday.ease(cam, gameday.cameraGoal(cam, state, W / H, false, {}), dt / 1000, first);
      gameday.render(cam, state, view, W, H, now / 1000);
      stats = gameday.stats();
    } else {
      cam2d.easeCamera(cam, cam2d.cameraGoal(cam, state, W / H, false, { figScale: 1.25 }), dt / 1000, first);
      cam2d.updateBasis(cam, W, H);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      r2d.render(ctx, cam, state, view, W, H, now / 1000);
    }
    first = false;
    drawn++;
    // The page's own work for this frame: the simulation and handing the
    // picture over, not the graphics card's share.
    if (warmAt) script.push(performance.now() - s0);
    if (warmAt) samples.push(dt);
    else if (drawn >= 20 && now - t0 > 1000) warmAt = now;
  }
  if (gameday) gameday.dispose();
  const s = summarize(samples);
  return {
    look: gameday ? "Gameday 3D" : "Classic 2D",
    light,
    quality: gameday ? `${4 - rung}/4` : "full",
    pixels: gameday ? `${stats.width}x${stats.height}` : `${canvas.width}x${canvas.height}`,
    fps: s.fps.toFixed(1),
    median: `${s.p50.toFixed(1)} ms`,
    p95: `${s.p95.toFixed(1)} ms`,
    script: `${summarize(script).p50.toFixed(2)} ms`,
    calls: gameday ? stats.calls : "",
    triangles: gameday ? `${Math.round(stats.triangles / 1000)}k` : "",
    gpu: gameday ? stats.gpu : "",
  };
}

function addRow(r) {
  results.push(r);
  const tr = document.createElement("tr");
  for (const key of ["look", "light", "quality", "pixels", "fps", "median", "p95", "script", "calls", "triangles"]) {
    const td = document.createElement("td");
    td.textContent = String(r[key]);
    tr.append(td);
  }
  rows.append(tr);
}

function deviceLine(gpu) {
  return [`GPU: ${gpu || "unknown"}`, `Screen: ${stage.clientWidth}x${stage.clientHeight} CSS px at ${window.devicePixelRatio || 1}x`, navigator.userAgent].join("\n");
}

async function run(seconds) {
  for (const b of document.querySelectorAll("button")) b.disabled = true;
  rows.replaceChildren();
  results.length = 0;
  const plan = [];
  for (const light of ["day", "night"]) for (const rung of [0, 1, 2, 3]) plan.push({ look: "gameday", light, rung, seconds });
  plan.push({ look: "classic", light: "day", rung: 0, seconds });
  let gpu = "";
  for (let i = 0; i < plan.length; i++) {
    status.textContent = `Running ${i + 1} of ${plan.length}…`;
    try {
      const r = await measure(plan[i]);
      gpu = gpu || r.gpu;
      addRow(r);
    } catch (e) {
      addRow({ look: plan[i].look, light: plan[i].light, quality: "", pixels: "", fps: "failed", median: String(e.message || e), p95: "", calls: "", triangles: "" });
    }
    $("[data-device]").textContent = deviceLine(gpu);
  }
  status.textContent = "Done.";
  for (const b of document.querySelectorAll("button")) b.disabled = false;
  window.benchResults = { device: deviceLine(gpu), results };
}

$("[data-run]").addEventListener("click", () => run(5));
$("[data-quick]").addEventListener("click", () => run(2));
$("[data-copy]").addEventListener("click", () => {
  const text = [deviceLine(results.find((r) => r.gpu)?.gpu), "", ["look", "light", "quality", "pixels", "fps", "median", "p95", "script", "calls", "triangles"].join("\t"), ...results.map((r) => [r.look, r.light, r.quality, r.pixels, r.fps, r.median, r.p95, r.script, r.calls, r.triangles].join("\t"))].join("\n");
  navigator.clipboard.writeText(text).then(() => (status.textContent = "Copied."), () => (status.textContent = "Copy failed; select the table instead."));
});
$("[data-device]").textContent = deviceLine("");
if (new URLSearchParams(location.search).has("auto")) run(new URLSearchParams(location.search).has("quick") ? 2 : 5);
