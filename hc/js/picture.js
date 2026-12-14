import {
  initLook,
  createCamera,
  cameraGoal,
  easeCamera,
  render,
  project,
  prepareTheme,
  cheer,
  lookSetting,
  CREDITS,
  lookState,
} from "../../qb/js/look.js";
import { FIELD_WIDTH, CENTER_X } from "../../qb/js/sim/field.js";
import { sin, cos } from "../../qb/js/sim/math.js";
import { drawDiagram, routeList } from "./diagram.js";
import { playOf } from "./call.js";
import { isRun } from "./install.js";

export { lookSetting, CREDITS, cheer };

// Where a camera behind the near goal line may sit without clipping the bowl
// (same stadium bounds as qb/js/gameday/rigs.js).
const WALL = -25;
const RIM_BACK = 52;
const CLEAR = 3;
const seatsAt = (d) =>
  d <= 28 ? 1.7 + (Math.max(0, d - 0.4) * 13.3) / 27.6 : Math.max(18.2, 18.2 + ((d - 26.5) * 19.8) / 25.5);
function inStadium(y, z) {
  const d = WALL - y;
  if (d <= 0) return z > 2;
  return d <= RIM_BACK && z >= seatsAt(d) + CLEAR;
}

// Normalized [0..1] screen projection for a candidate pose { x, y, z, lx, ly, lz, fov }.
// Uses qb/js/sim/math.js sin/cos and exact sqrt so hc-sim.test.js's determinism scan stays green.
function poseBasis(pose, aspect) {
  const fx = pose.lx - pose.x;
  const fy = pose.ly - pose.y;
  const fz = pose.lz - pose.z;
  const fl = Math.sqrt(fx * fx + fy * fy + fz * fz) || 1;
  const F = [fx / fl, fy / fl, fz / fl];
  const rl = Math.sqrt(F[0] * F[0] + F[1] * F[1]) || 1;
  const R = [F[1] / rl, -F[0] / rl, 0];
  const U = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
  const half = (pose.fov * Math.PI) / 360;
  const tanHalf = sin(half) / cos(half);
  return { pose, F, R, U, tanHalf, aspect };
}

function projectNorm(b, x, y, z) {
  const dx = x - b.pose.x;
  const dy = y - b.pose.y;
  const dz = z - b.pose.z;
  const depth = dx * b.F[0] + dy * b.F[1] + dz * b.F[2];
  if (depth < 0.4) return null;
  const cx = dx * b.R[0] + dy * b.R[1] + dz * b.R[2];
  const cy = dx * b.U[0] + dy * b.U[1] + dz * b.U[2];
  return {
    x: 0.5 + cx / (2 * depth * b.tanHalf * b.aspect),
    y: 0.5 - cy / (2 * depth * b.tanHalf),
  };
}

function sheetPoints(state, routes, isRunPlay) {
  const all = [...state.offense, ...state.defense];
  const pts = all.map((p) => [p.x, p.y]);
  let x0 = Infinity;
  let x1 = -Infinity;
  for (const [x] of pts) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
  }
  const xa = Math.max(1, x0 - 2);
  const xb = Math.min(FIELD_WIDTH - 1, x1 + 2);
  pts.push([xa, state.los], [xb, state.los]);
  if (routes) {
    for (const r of routes) {
      if (r.block) continue;
      const cap = r.readNum ? 4 : 3;
      for (const q of r.pts.slice(0, cap)) {
        pts.push([Math.max(xa - 1, Math.min(xb + 1, q.x)), Math.min(q.y, state.los + 12)]);
      }
    }
  } else if (isRunPlay) {
    pts.push([state.ballX, state.los + 6.5]);
  }
  return pts;
}

function extentOf(pose, aspect, pts, headZ) {
  const b = poseBasis(pose, aspect);
  let a = Infinity;
  let bx = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const [x, y] of pts) {
    const g = projectNorm(b, x, y, 0);
    const t = projectNorm(b, x, y, headZ);
    if (!g || !t) return null;
    if (g.x < a) a = g.x;
    if (t.x < a) a = t.x;
    if (g.x > bx) bx = g.x;
    if (t.x > bx) bx = t.x;
    if (t.y < top) top = t.y;
    if (g.y > bottom) bottom = g.y;
  }
  return { a, b: bx, top, bottom };
}

function fitBand(pts, { aspect, fov, elev, headZ, minD, maxD, safe, bounded }) {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  let cx = Math.max(2, Math.min(FIELD_WIDTH - 2, (x0 + x1) / 2));
  let ly = (y0 + y1) / 2;
  const cosE = cos(elev);
  const sinE = sin(elev);
  const make = (D) => ({ x: cx, y: ly - D * cosE, z: D * sinE, lx: cx, ly, lz: 0, fov });
  const fits = (D) => {
    const e = extentOf(make(D), aspect, pts, headZ);
    return !!(e && e.a >= safe.left && e.b <= safe.right && e.top >= safe.top && e.bottom <= safe.bottom);
  };
  const allowed = (D) => !bounded || inStadium(ly - D * cosE, D * sinE);

  let D = maxD;
  let ok = false;
  const spanX = Math.max(12, x1 - x0);
  const spanY = Math.max(10, y1 - y0);
  const wantX = (safe.left + safe.right) / 2;
  const wantY = (safe.top + safe.bottom) / 2;

  for (let pass = 0; pass < 6; pass++) {
    let lo = minD;
    let hi = maxD;
    const fit = fits(hi);
    if (fit) {
      if (fits(lo)) hi = lo;
      else {
        for (let i = 0; i < 16; i++) {
          const mid = (lo + hi) / 2;
          if (fits(mid)) hi = mid;
          else lo = mid;
        }
      }
    }
    D = hi;
    ok = fit && allowed(D);
    if (!ok) {
      let far = -1;
      if (fit) for (let d = D; d <= maxD && far < 0; d += 1) if (allowed(d)) far = d;
      if (far >= 0) {
        D = far;
        ok = true;
      } else {
        while (D > minD && !allowed(D)) D -= 1;
        D = Math.max(minD, D);
      }
    }
    const e = extentOf(make(D), aspect, pts, headZ);
    if (!e) break;
    const offY = (e.top + e.bottom) / 2 - wantY;
    const offX = (e.a + e.b) / 2 - wantX;
    if (Math.abs(offY) < 0.008 && Math.abs(offX) < 0.008) break;
    const fracY = Math.max(0.08, e.bottom - e.top);
    const fracX = Math.max(0.08, e.b - e.a);
    ly -= (offY / fracY) * spanY * 0.72;
    cx += (offX / fracX) * spanX * 0.72;
  }
  return { ...make(D), ok };
}

function fitSheetGoal(cam, state, routes, isRunPlay, aspect, safe, figScale, on3d) {
  const all22 = cam.mode === "all22";
  const narrow = aspect < 1;
  const pts = all22
    ? [...state.offense, ...state.defense]
        .map((p) => [p.x, p.y])
        .concat([
          [CENTER_X, state.los + 18],
          [2, state.los],
          [FIELD_WIDTH - 2, state.los],
        ])
    : sheetPoints(state, routes, isRunPlay);
  const headZ = 2.2 * figScale;
  const fov = all22 ? (narrow ? 34 : 28) : narrow ? 40 : 42;
  const baseElev = all22 ? (narrow ? 1.0 : 0.82) : narrow ? 0.62 : 0.42;
  const minD = all22 ? 28 : narrow ? 20 : 16;
  const maxD = 175;
  const wide = { ...safe, left: 0.03, right: 0.97 };
  const tall = { ...wide, top: Math.min(safe.top, safe.rawTop) };
  let best = null;
  for (const band of [safe, wide, tall]) {
    for (const k of [1, 1.3, 1.7, 2.2, 2.7]) {
      const g = fitBand(pts, {
        aspect,
        fov,
        elev: Math.min(1.18, baseElev * k),
        headZ,
        minD,
        maxD,
        safe: band,
        bounded: on3d,
      });
      if (g.ok) return g;
      if (!best) best = g;
    }
  }
  return best;
}

export function createPicture({ stage, canvas, overlay, bug, sheet, scout, prefs, savePrefs }) {
  const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
  const diagramCanvas = document.createElement("canvas");
  diagramCanvas.className = "hc-diagram";
  diagramCanvas.setAttribute("aria-hidden", "true");
  if (bug && bug.parentNode === stage) stage.insertBefore(diagramCanvas, bug);
  else stage.append(diagramCanvas);
  const dctx = diagramCanvas.getContext("2d");

  const cam = createCamera();
  let W = 1280;
  let H = 720;
  let snapNext = true;
  let lastLookName = "";
  let settledFrames = 0;
  let lastSheetH = -1;

  function syncSheetVar() {
    if (!sheet) return;
    const sh = Math.round(sheet.offsetHeight || 0);
    if (sh !== lastSheetH) {
      lastSheetH = sh;
      stage.style.setProperty("--sheet-h", `${sh}px`);
    }
  }

  // Live HUD elements only; the Play Sheet and Scout panel are framed explicitly
  // while calling a play so Gameday's live inset heuristic does not treat the
  // narrow right-hand scout panel as a full-width top bar.
  initLook({
    stage,
    prefs,
    savePrefs,
    overlay,
    hud: [".topbar", ".scorebug", ".radio", ".hc-result"],
  });

  function resize() {
    const r = stage.getBoundingClientRect();
    const w = Math.max(2, Math.round(r.width));
    const h = Math.max(2, Math.round(r.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.max(2, Math.round(w * dpr));
    const ph = Math.max(2, Math.round(h * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (diagramCanvas.width !== pw || diagramCanvas.height !== ph) {
      diagramCanvas.width = pw;
      diagramCanvas.height = ph;
    }
    dctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    W = r.width || w;
    H = r.height || h;
  }

  window.addEventListener("resize", resize);
  new ResizeObserver(() => {
    const r = stage.getBoundingClientRect();
    if (Math.round(r.width) !== Math.round(W) || Math.round(r.height) !== Math.round(H)) resize();
    syncSheetVar();
  }).observe(stage);
  if (sheet) new ResizeObserver(syncSheetVar).observe(sheet);

  function hudRects(live) {
    const base = stage.getBoundingClientRect();
    return [bug, live ? null : scout].filter(Boolean).map((el) => {
      const r = el.getBoundingClientRect();
      return { x0: r.left - base.left, x1: r.right - base.left, y1: r.bottom - base.top };
    });
  }

  function sheetSafe() {
    const sr = stage.getBoundingClientRect();
    const w = sr.width || W;
    const h = sr.height || H;
    let topPx = 16;
    for (const el of [document.querySelector(".topbar"), bug]) {
      if (!el || el.hidden) continue;
      const r = el.getBoundingClientRect();
      if (r.height > 2 && r.bottom > sr.top) topPx = Math.max(topPx, r.bottom - sr.top);
    }
    const rawTop = Math.min(0.28, (topPx + 12) / h);
    // Use offsetHeight/offsetWidth rather than animated bounding rects so the
    // camera locks onto the Play Sheet's resting band on frame 1 with no drift.
    const sheetH = sheet && !sheet.classList.contains("is-hidden") ? sheet.offsetHeight || h * 0.43 : 0;
    const bottom = Math.max(rawTop + 0.18, 1 - (sheetH + 14) / h);
    const scoutW = w > 900 && scout && !scout.classList.contains("is-hidden") ? (scout.offsetWidth || 0) + 28 : 28;
    const top = bottom - rawTop < 0.38 ? rawTop : Math.max(rawTop, Math.min(0.22, bottom - 0.42));
    return {
      left: 28 / w,
      right: Math.max(0.55, 1 - scoutW / w),
      top,
      rawTop,
      bottom,
    };
  }

  function goalFor(state, call, routes, live, figScale) {
    const aspect = W / Math.max(1, H);
    if (live) return cameraGoal(cam, state, aspect, false, { figScale });
    const safe = sheetSafe();
    const isRunPlay = call ? isRun(playOf(call)) : false;
    const ls = lookState();
    const on3d = ls.name === "gameday";
    // Frame the Play Sheet through shared cameraGoal's holdBottom band on 3D;
    // fall back to fitSheetGoal in Classic 2D or if a formation clips the band.
    if (on3d) {
      const candidate = cameraGoal(cam, state, aspect, false, { safe, routes, holdBottom: true, figScale });
      if (candidate) {
        const off = state.offense.map((p) => [p.x, p.y]);
        const ext = extentOf(candidate, aspect, off, 2.2 * figScale);
        if (ext && ext.top >= safe.rawTop - 0.01 && ext.bottom <= safe.bottom && ext.a >= safe.left - 0.03 && ext.b <= safe.right + 0.03) {
          return candidate;
        }
      }
    }
    return fitSheetGoal(cam, state, routes, isRunPlay, aspect, safe, figScale, on3d);
  }

  function draw({ state, call, theme, live, dead, dt, now, lead }) {
    const sr = stage.getBoundingClientRect();
    if (Math.round(sr.width) !== Math.round(W) || Math.round(sr.height) !== Math.round(H)) resize();
    syncSheetVar();

    const ls = lookState();
    if (ls.name !== lastLookName) {
      lastLookName = ls.name;
      settledFrames = 0;
      snapNext = true;
    }

    dctx.clearRect(0, 0, W, H);
    if (!state || !theme) {
      diagramCanvas.hidden = true;
      if (ls.name !== "gameday") {
        ctx.fillStyle = "#0d1526";
        ctx.fillRect(0, 0, W, H);
      }
      return;
    }

    const play = live ? state.hc && state.hc.play : call ? playOf(call) : null;
    const showRoutes = state.phase === "presnap" && play && !isRun(play);
    const routes = showRoutes ? routeList(state) : null;
    const figScale = cam.mode === "all22" ? 1 : 1.25;
    const goal = goalFor(state, call, routes, live, figScale);
    easeCamera(cam, goal, dt, snapNext);
    snapNext = false;

    const hud = hudRects(live);
    const view = {
      coach: true,
      aids: { readNums: false, ghost: 0 },
      routes,
      routeNames: null,
      hud,
      hoverId: null,
      keyDefender: null,
      huddle: false,
      vision: null,
      focusId: null,
      knownRoutes: null,
      defLabels: dead,
      reveal: dead,
      tele: null,
      quality: 0,
      theme,
      replay: false,
      figScale,
      lead: lead || 0,
    };

    render(ctx, cam, state, view, W, H, now);

    const lsAfter = lookState();
    const rendered = !lsAfter.pending && (lsAfter.name === "classic" || (lsAfter.drawn && Object.keys(lsAfter.drawn).length > 0));
    if (rendered) settledFrames += 1;

    const showDiagram = !live && !!call && rendered && state.phase === "presnap";
    diagramCanvas.hidden = !showDiagram;
    if (showDiagram) {
      // Only draw HC1's own run-block / protection / blocker-tag overlay once
      // the active renderer has synced its camera projection matrix.
      const anchor = project(cam, state.ballX, state.los, 0);
      if (anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)) {
        drawDiagram(dctx, cam, state, call, hud);
      }
    }
  }

  function settled() {
    const ls = lookState();
    if (ls.pending) return false;
    if (ls.name === "gameday" && (!ls.drawn || Object.keys(ls.drawn).length === 0)) return false;
    return settledFrames >= 3;
  }

  function snap() {
    snapNext = true;
  }

  resize();

  return {
    cam,
    get W() {
      return W;
    },
    get H() {
      return H;
    },
    resize,
    draw,
    snap,
    settled,
    prepareTheme,
    cheer,
    lookSetting,
    CREDITS,
    lookState,
  };
}
