// Frame-time bench for the looks, without the game's page around them:
// plays snap after snap by itself and times every frame.
//
//   /qb/lab/bench.html?look=a|b|c|current&secs=20[&q=low][&hold=1]
//
// Results land in window.qbBench.result and on screen.
import { DT, command, step, autoThrowType } from "../js/sim/engine.js";
import { createRng } from "../js/sim/rng.js";
import { CENTER_X } from "../js/sim/field.js";
import { KNOBS } from "../js/sim/knobs.js";
import { createGame, startSnap, buildScenario } from "../js/sim/game.js";
import { buildRoutePath } from "../js/sim/routes.js";
import { visionFor, updateMemory, rememberAll } from "../js/sim/vision.js";
import { resolveTheme } from "../js/render/teams.js";
import { render as renderShipped, prepareTheme } from "../js/render/renderer.js";
import { createCamera, cameraGoal, easeCamera } from "../js/render/camera.js";

const params = new URLSearchParams(location.search);
const look = params.get("look") || "a";
const secs = Number(params.get("secs") || 20);
// ?hold=1 stays at the line: a steady picture, for the cost of a frame in
// which nothing new has to be prepared.
const hold = params.has("hold");
const book = "mccarthy";
const LOOKS = { a: () => import("./looks/a-gameday.js"), b: () => import("./looks/b-primetime.js"), c: () => import("./looks/c-filmroom.js") };

document.documentElement.style.height = "100%";
document.body.style.cssText = "";
Object.assign(document.body.style, { margin: "0", height: "100%", background: "#000", overflow: "hidden" });
const host = document.createElement("div");
Object.assign(host.style, { position: "fixed", inset: "0" });
host.className = "lab-view";
document.body.append(host);
const out = document.createElement("pre");
Object.assign(out.style, { position: "fixed", left: "8px", top: "8px", margin: "0", padding: "6px 8px", background: "rgba(0,0,0,0.7)", color: "#fff", font: "12px/1.4 ui-monospace, monospace", zIndex: "5", whiteSpace: "pre-wrap" });
document.body.append(out);

const game = createGame("daily", KNOBS, { prebuilt: { scenarios: [], weather: null }, playbook: book });
const theme = resolveTheme({ playbook: book, seedKey: "bench", kickoff: "day" });
let s = null;
let snapNo = 0;
let presnapFor = 0;
let deadFor = 0;
let acc = 0;
let mem = new Map();
let routes = null;
let known = null;

function newSnap() {
  const sc = buildScenario(createRng(100 + snapNo), { daily: true, down: 1 + (snapNo % 3), togo: 10, los: 30 + ((snapNo * 7) % 30), ballX: CENTER_X }, KNOBS, { book });
  s = startSnap(game, sc);
  snapNo++;
  presnapFor = 0;
  deadFor = 0;
  mem = new Map();
  known = null;
  routes = [];
  for (const p of s.offense) {
    if (p.pos === "OL" || p.pos === "QB") continue;
    const rp = buildRoutePath(p.routeKey || "checkdown", p.x < s.ballX ? -1 : 1, p.x, s.los);
    routes.push({ id: p.id, x: p.x, y: p.y, pts: rp.pts, readNum: p.readNum, block: rp.block, check: rp.check });
  }
}

function advance(dt) {
  acc += dt;
  while (acc >= DT) {
    acc -= DT;
    if (s.phase === "presnap") {
      presnapFor += DT;
      if (presnapFor > 2.2 && !hold) {
        command(s, { type: "snap" });
        if (s.phase === "presnap") command(s, { type: "snap" });
        if (s.phase !== "presnap") {
          rememberAll(mem, s, performance.now() / 1000);
          known = (s.receivers || []).filter((r) => r.route).map((r) => ({ id: r.id, x: r.x, y: r.y, pts: r.route.pts, readNum: r.readNum, block: r.route.block }));
        } else if (presnapFor > 6) newSnap();
      }
    } else if (s.phase === "dead") {
      deadFor += DT;
      if (deadFor > 1.4) newSnap();
      continue;
    } else if (s.phase === "live" && s.ball.state === "held" && s.t >= 1.5 && s.reads.length && !s.noPass) {
      const r = s.byId[s.reads[snapNo % s.reads.length].id];
      command(s, { type: "throw", id: r.id, throwType: autoThrowType(s, r) });
    }
    step(s, DT);
  }
}

function viewFor(now, W, H) {
  const presnap = s.phase === "presnap";
  let vision = null;
  if (s.phase === "live" || s.phase === "air") {
    const v = visionFor(s, KNOBS);
    if (v) {
      updateMemory(mem, s, v, now);
      vision = { v, mem, now };
    }
  }
  return { state: s, live: true, huddleK: 1, huddle: false, vision, theme, routes: presnap ? routes : null, knownRoutes: presnap ? null : known, focusId: presnap ? null : s.qbEyes && s.qbEyes.id, reveal: s.phase === "dead", replay: false, tele: null, now, snap: false, W, H, insets: { top: 0, bottom: 0, left: 0, right: 0 } };
}

async function start() {
  let L;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let W = window.innerWidth;
  let H = window.innerHeight;
  if (look === "current") {
    const canvas = document.createElement("canvas");
    host.append(canvas);
    Object.assign(canvas.style, { width: "100%", height: "100%", display: "block" });
    const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
    const cam = createCamera();
    prepareTheme(theme);
    let last = 0;
    L = {
      resize(w, h, r) {
        canvas.width = Math.round(w * r);
        canvas.height = Math.round(h * r);
        ctx.setTransform(r, 0, 0, r, 0, 0);
      },
      render(view) {
        const fs = W < 600 ? 1.6 : 1.25;
        const dt = Math.min(0.1, view.now - last);
        last = view.now;
        easeCamera(cam, cameraGoal(cam, s, W / H, false, { huddle: false, figScale: fs, cardTop: 1 }), dt);
        renderShipped(ctx, cam, s, { aids: KNOBS.readAids, routes: view.routes, routeNames: null, hoverId: null, keyDefender: null, huddle: false, vision: view.vision, focusId: view.focusId, knownRoutes: view.knownRoutes, defLabels: view.reveal, reveal: view.reveal, tele: null, quality: 0, theme, replay: false, figScale: fs, hud: [] }, W, H, view.now);
      },
      info: () => null,
    };
  } else {
    const mod = await LOOKS[look]();
    L = await mod.create(host);
  }
  L.resize(W, H, dpr);
  newSnap();
  const gaps = [];
  const js = [];
  let prev = 0;
  let t0 = 0;
  let frames = 0;
  const tick = (t) => {
    if (!prev) {
      prev = t;
      t0 = t;
      requestAnimationFrame(tick);
      return;
    }
    const gap = t - prev;
    prev = t;
    advance(Math.min(0.1, gap / 1000));
    const a = performance.now();
    L.render(viewFor(t / 1000, W, H));
    const ms = performance.now() - a;
    frames++;
    // The first second is warm-up: textures, shaders, the first sprites.
    if (t - t0 > 1000) {
      gaps.push(gap);
      js.push(ms);
    }
    if (t - t0 < secs * 1000) requestAnimationFrame(tick);
    else finish();
  };
  const pct = (arr, p) => {
    const v = [...arr].sort((x, y) => x - y);
    return v.length ? v[Math.min(v.length - 1, Math.floor(v.length * p))] : 0;
  };
  function finish() {
    const total = gaps.reduce((x, y) => x + y, 0);
    const result = {
      look,
      size: `${W}x${H}@${dpr}`,
      seconds: +(total / 1000).toFixed(1),
      fps: +((gaps.length / total) * 1000).toFixed(1),
      frameMs: { p50: +pct(gaps, 0.5).toFixed(1), p95: +pct(gaps, 0.95).toFixed(1), over20: gaps.filter((g) => g > 20).length, frames: gaps.length },
      jsMs: { p50: +pct(js, 0.5).toFixed(2), avg: +(js.reduce((x, y) => x + y, 0) / Math.max(1, js.length)).toFixed(2), p95: +pct(js, 0.95).toFixed(2), max: +Math.max(...js).toFixed(1) },
      snaps: snapNo,
      info: L.info ? L.info() : null,
      renderer: (() => {
        const c = document.createElement("canvas");
        const gl = c.getContext("webgl2");
        const ext = gl && gl.getExtension("WEBGL_debug_renderer_info");
        return gl ? (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "webgl2") : "none";
      })(),
    };
    window.qbBench = { done: true, result };
    out.textContent = JSON.stringify(result, null, 1);
  }
  requestAnimationFrame(tick);
}

window.qbBench = { done: false };
start().catch((e) => {
  window.qbBench = { done: true, error: String((e && e.stack) || e) };
  out.textContent = String((e && e.stack) || e);
});
