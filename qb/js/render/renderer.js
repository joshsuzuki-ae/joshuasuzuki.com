import { FIELD_WIDTH, GOAL_OPP, downLabel } from "../sim/field.js";
import { project, updateBasis } from "./camera.js";
import { predictRoute } from "../sim/engine.js";
import { seen, memoryFade } from "../sim/vision.js";
import { BRAND } from "../brand.js";
import { resolveTheme } from "./teams.js";
import { drawTurf, drawMarkings, drawVirtualLines, drawDownBox, TEX_X0, TEX_X1, TEX_Y0, TEX_Y1 } from "./turf.js";
import { drawSky, drawStands, drawHaze, drawStandShadow, drawSidelines, drawWindBlown, drawWeather, LIGHT } from "./stadium.js";
import { assetsFor, prepareTheme } from "./assets.js";
import { drawFigure, drawShadows, holdPoint } from "./figures.js";

export const READ_COLORS = ["#ef5b3a", "#3b82f6", "#16a36f", "#a855f7", "#e0458f", "#d4a017"];
const GHOST = { jersey: "#8a97b0", sleeve: "#8a97b0", trim: "#8a97b0", helmet: "#8a97b0", stripe: "#8a97b0", mask: "#8a97b0", pants: "#8a97b0", socks: "#8a97b0", number: "#8a97b0", outline: "#8a97b0" };
const OFFICIAL = { jersey: "#f4f4f2", sleeve: "#f4f4f2", trim: "#f4f4f2", helmet: "#f4f4f2", stripe: "#f4f4f2", mask: "#f4f4f2", pants: "#1d1d1f", socks: "#1d1d1f", number: "#111", outline: "#111", coach: true, stripes: true };
const DEFAULT_THEME = resolveTheme({ playbook: "mccarthy", kickoff: "night" });

function P(cam, x, y, z = 0) {
  return project(cam, x, y, z);
}

function groundPoly(ctx, cam, pts, fill, stroke, lw) {
  const minY = cam.y + 1.5;
  const proj = [];
  for (const [x, y] of pts) {
    const p = P(cam, x, Math.max(y, minY));
    if (!p) return;
    proj.push(p);
  }
  ctx.beginPath();
  proj.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw || 1;
    ctx.stroke();
  }
}

function groundPath(ctx, cam, pts, color, width, dash, alpha = 1) {
  const proj = pts.map((p) => P(cam, p.x, Math.max(p.y, cam.y + 1.5), p.z || 0)).filter(Boolean);
  if (proj.length < 2) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (dash) ctx.setLineDash(dash);
  ctx.beginPath();
  proj.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.stroke();
  ctx.restore();
  return proj;
}

function arrowHead(ctx, a, b, color, size) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(b.x, b.y);
  ctx.lineTo(b.x - Math.cos(ang - 0.45) * size, b.y - Math.sin(ang - 0.45) * size);
  ctx.lineTo(b.x - Math.cos(ang + 0.45) * size, b.y - Math.sin(ang + 0.45) * size);
  ctx.closePath();
  ctx.fill();
}

function groundEllipse(ctx, cam, cx, cy, rx, ry, fill, stroke, lw = 1, segs = 28) {
  const pts = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  groundPoly(ctx, cam, pts, fill, stroke, lw);
}

export const cheer = { level: 0 };

// Outside the QB's eyes the field fogs over: heavy outside his periphery,
// light inside it, clear where he's looking.
function wedge(ctx, cam, v, half) {
  const L = 90;
  const n = 18;
  const minY = cam.y + 1.5;
  const pts = [[v.x, v.y]];
  for (let i = 0; i <= n; i++) {
    const a = v.angle - half + (2 * half * i) / n;
    pts.push([v.x + Math.cos(a) * L, v.y + Math.sin(a) * L]);
  }
  let first = true;
  for (const [x, y] of pts) {
    const p = P(cam, x, Math.max(y, minY));
    if (!p) continue;
    if (first) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
    first = false;
  }
  ctx.closePath();
}

function drawFog(ctx, cam, v, W, H) {
  ctx.beginPath();
  ctx.rect(-20, -20, W + 40, H + 40);
  wedge(ctx, cam, v, v.periph);
  ctx.fillStyle = "rgba(6,10,20,0.5)";
  ctx.fill("evenodd");
  ctx.beginPath();
  wedge(ctx, cam, v, v.periph);
  wedge(ctx, cam, v, v.sharp);
  ctx.fillStyle = "rgba(6,10,20,0.22)";
  ctx.fill("evenodd");
}

// Reading the defense at the line: safety depth and width, corner leverage
// and cushion, and second-level defenders walked up into the box.
const DEEP = 8;
function deepDefenders(state) {
  return state.defense.filter((d) => d.y - state.los >= DEEP).sort((a, b) => a.x - b.x);
}

function walkedUp(state, d) {
  return d.pos !== "DL" && d.pos !== "EDGE" && d.pos !== "CB" && d.y - state.los < 3.2 && Math.abs(d.x - state.ballX) < 8;
}

function cornerRead(state, d) {
  let r = null;
  let best = 6;
  for (const o of state.offense) {
    if (o.pos === "OL" || o.pos === "QB" || o.pos === "RB" || o.pos === "FB") continue;
    const dx = Math.abs(o.x - d.x);
    if (dx < best) {
      best = dx;
      r = o;
    }
  }
  if (!r) return null;
  const out = Math.sign(r.x - state.ballX) || 1;
  const rel = (d.x - r.x) * out;
  return { r, depth: d.y - state.los, lev: rel < -0.4 ? "inside" : rel > 0.4 ? "outside" : "head-up", out };
}

function drawDefenseRead(ctx, cam, state, level) {
  const deep = deepDefenders(state);
  for (const d of deep) groundEllipse(ctx, cam, d.x, d.y, 1.3, 1.3, "rgba(79,155,255,0.16)", "rgba(110,170,255,0.95)", 2);
  if (deep.length >= 2) {
    // Two-high: the width between the outside safeties.
    const a = deep[0];
    const b = deep[deep.length - 1];
    groundPath(ctx, cam, [{ x: a.x, y: a.y }, { x: b.x, y: b.y }], "rgba(110,170,255,0.8)", 2, [6, 6], 0.9);
  } else if (deep.length === 1) {
    // One-high: the middle of the field is closed.
    const d = deep[0];
    groundPath(ctx, cam, [{ x: d.x, y: d.y }, { x: d.x, y: state.los + 4 }], "rgba(110,170,255,0.7)", 2, [4, 6], 0.8);
  }
  if (level !== "full") return;
  for (const d of state.defense) {
    if (d.pos === "CB") {
      const c = cornerRead(state, d);
      if (!c || c.lev === "head-up") continue;
      // An arrow on the receiver's feet pointing where the corner takes away.
      const side = c.lev === "inside" ? -c.out : c.out;
      const y = c.r.y + 1.2;
      const proj = groundPath(ctx, cam, [{ x: c.r.x, y }, { x: c.r.x + side * 2.2, y }], "rgba(255,207,61,0.95)", 3, null, 0.95);
      if (proj && proj.length >= 2) arrowHead(ctx, proj[0], proj[1], "rgba(255,207,61,0.95)", 8);
    } else if (walkedUp(state, d)) groundEllipse(ctx, cam, d.x, d.y, 1.15, 1.15, "rgba(255,90,79,0.22)", "rgba(255,90,79,0.95)", 2);
  }
}

function tag(ctx, x, y, text, color) {
  ctx.font = "700 11px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(6,10,20,0.85)";
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function labelDefenseRead(ctx, cam, state, level) {
  for (const d of deepDefenders(state)) {
    const p = P(cam, d.x, d.y, 2.5);
    if (p) tag(ctx, p.x, p.y, `${Math.round(d.y - state.los)} yd`, "#9cc4ff");
  }
  if (level !== "full") return;
  for (const d of state.defense) {
    const p = P(cam, d.x, d.y, 2.5);
    if (!p) continue;
    if (d.pos === "CB") {
      const c = cornerRead(state, d);
      if (!c) continue;
      tag(ctx, p.x, p.y, `${c.depth < 2 ? "press" : `${Math.round(c.depth)} off`}${c.lev === "head-up" ? "" : ` · ${c.lev}`}`, "#ffd76a");
    } else if (walkedUp(state, d)) tag(ctx, p.x, p.y, "walked up", "#ff8a80");
  }
}

// A defender drawn where the QB last saw him.
function ghostFigure(ctx, cam, p, m, alpha, info, now, figScale) {
  const ghost = { ...p, x: m.x, y: m.y, facing: m.facing, vx: 0, vy: 0, num: 0 };
  ctx.globalAlpha = alpha;
  drawFigure(ctx, cam, ghost, GHOST, info, now, { figScale });
  ctx.globalAlpha = 1;
}

// Label pills; `placed` collects drawn boxes so overlapping labels stack.
function pill(ctx, x, y, text, bg, fg = "#fff", badge, badgeBg, placed) {
  ctx.font = "700 12px system-ui, -apple-system, sans-serif";
  const tw = ctx.measureText(text).width;
  const bw = badge ? 16 : 0;
  const w = tw + 14 + bw;
  const h = 20;
  if (placed) {
    for (let tries = 0; tries < 4; tries++) {
      const hit = placed.find((b) => x - w / 2 < b.x2 && x + w / 2 > b.x1 && y - h < b.y2 && y > b.y1);
      if (!hit) break;
      y = hit.y1 - 2;
    }
    placed.push({ x1: x - w / 2, x2: x + w / 2, y1: y - h, y2: y });
  }
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - h + 1.5, w, h, 10);
  ctx.fill();
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - h, w, h, 9);
  ctx.fill();
  if (badge) {
    ctx.fillStyle = badgeBg || "rgba(255,255,255,0.28)";
    ctx.beginPath();
    ctx.arc(x - w / 2 + 10, y - h / 2, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.font = "800 10px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(badge, x - w / 2 + 10, y - h / 2 + 0.5);
  }
  ctx.fillStyle = fg;
  ctx.font = "700 12px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + bw / 2, y - h / 2 + 0.5);
}

export function readColor(n) {
  return READ_COLORS[(n - 1) % READ_COLORS.length] || "#888";
}

export { prepareTheme };

// Per-state bookkeeping the picture needs but the sim doesn't keep: when the
// play went dead, who went to the ground, and where the officials stand.
const scene = new WeakMap();
function sceneFor(state, now, replay) {
  let sc = scene.get(state);
  if (!sc) {
    sc = { deadAt: null, fallers: null, officials: null, los: null };
    scene.set(state, sc);
  }
  if (state.phase === "dead" && !replay) {
    if (sc.deadAt === null) {
      sc.deadAt = now;
      sc.fallers = whoFalls(state);
    }
  } else if (state.phase !== "dead") {
    sc.deadAt = null;
    sc.fallers = null;
  }
  if (sc.los !== state.los || !sc.officials) {
    sc.los = state.los;
    sc.officials = officials(state);
  }
  return sc;
}

function whoFalls(state) {
  const r = state.result;
  const out = new Set();
  if (!r || r.oob || r.kind === "incomplete" || r.kind === "int" || (r.kind !== "sack" && r.kind !== "complete" && r.kind !== "scramble" && r.kind !== "run")) return out;
  const c = r.kind === "sack" ? state.qb : state.carrier ? state.byId[state.carrier] : null;
  if (!c || c.y >= GOAL_OPP) return out;
  out.add(c.id);
  let best = null;
  let bd = 1.6;
  for (const d of c.side === "O" ? state.defense : state.offense) {
    const dd = Math.hypot(d.x - c.x, d.y - c.y);
    if (dd < bd) {
      bd = dd;
      best = d;
    }
  }
  if (r.by && state.byId[r.by]) out.add(r.by);
  else if (best) out.add(best.id);
  return out;
}

// The referee behind the offense and four officials on the sidelines.
function officials(state) {
  const los = state.los;
  const rx = state.ballX > FIELD_WIDTH / 2 ? state.ballX - 6 : state.ballX + 6;
  const mk = (id, x, y, facing) => ({ id, x, y, facing, vx: 0, vy: 0, num: 0, down: 0, pos: "REF", side: "R", status: "set" });
  return [mk("r_ref", rx, los - 11.5, Math.PI / 2), mk("r_lj", -1.1, los, 0), mk("r_hl", FIELD_WIDTH + 1.1, los, Math.PI), mk("r_sj", -1.1, los + 19, 0.2), mk("r_fj", FIELD_WIDTH + 1.1, los + 21, Math.PI - 0.2)];
}

// Light directions for player shadows: one sun, or two stadium banks at night.
function shadowsFor(theme) {
  if (theme.time === "night") return [{ x: 0.7, y: 0.55, color: "rgba(0,0,0,0.2)" }, { x: -0.7, y: 0.55, color: "rgba(0,0,0,0.2)" }];
  if (theme.weather === "rain" || theme.weather === "snow") return [{ x: 0.15, y: 0.25, color: "rgba(0,0,0,0.22)" }];
  return theme.time === "dusk" ? [{ x: 1.1, y: 0.75, color: "rgba(0,0,10,0.34)" }] : [{ x: -0.55, y: 0.45, color: "rgba(0,0,0,0.32)" }];
}

const STRIP = [2, 2, 2, 3];

// Everything behind the players that only changes when the camera moves:
// sky, stands, turf, markings, the lines, the sidelines and haze.
function paintBackground(ctx, cam, state, view, theme, A, detail, now, W, H, moving = false) {
  const wind = state.weather && state.weather.wind ? state.weather.wind : null;
  if (A) {
    drawSky(ctx, cam, A.stadium, now, wind ? wind.x : 0, !(moving && detail));
    drawStands(ctx, cam, A.stadium, now, cheer.level || 0, detail, moving);
    drawTurf(ctx, cam, A.turf, moving && detail ? 8 : STRIP[detail] || 2);
  } else {
    // First frames, before anything is painted: flat sky and grass.
    ctx.fillStyle = LIGHT[theme.time].sky[1];
    ctx.fillRect(0, 0, W, H);
    groundPoly(ctx, cam, [[TEX_X0, TEX_Y0], [TEX_X1, TEX_Y0], [TEX_X1, TEX_Y1], [TEX_X0, TEX_Y1]], "#3d7f37");
  }
  drawMarkings(ctx, cam, theme.weather === "snow" ? 0.8 : 0.92, moving && detail >= 2);
  drawVirtualLines(ctx, cam, state.los, state.los + state.togo);
  drawStandShadow(ctx, cam, theme);
  if (A) {
    drawSidelines(ctx, cam, A.stadium, A.sprites, state, theme);
    drawHaze(ctx, cam, A.stadium);
  }
}

// The background is cached while the camera holds still (the huddle, the
// line, the pocket) and blitted in one draw; a moving camera paints it live.
const bg = { canvas: null, cam: null, key: "" };
const CAM_KEYS = ["x", "y", "z", "ly", "lz", "fov"];
function drawBackground(ctx, cam, state, view, theme, A, detail, now, W, H) {
  const cheering = (cheer.level || 0) > 0.25 ? Math.floor(now * 7) % 2 : -1;
  const key = `${theme.key}|${!!A}|${A ? A.turf.levels[0].width : 0}|${W}|${H}|${ctx.canvas.width}|${detail}|${state.los}|${state.togo}|${state.down}|${state.ballX}|${cheering}`;
  const still = bg.cam && bg.key === key && CAM_KEYS.every((k) => Math.abs(cam[k] - bg.cam[k]) < (k === "fov" ? 0.02 : 0.012));
  if (still && bg.canvas && bg.valid) {
    ctx.drawImage(bg.canvas, 0, 0, W, H);
    return;
  }
  // Settled means still for several frames: a slow drift (replays run at
  // half speed) would otherwise repaint the full-resolution cache every few
  // frames.
  const calm = bg.cam && bg.key === key && CAM_KEYS.every((k) => Math.abs(cam[k] - bg.last[k]) < (k === "fov" ? 0.004 : 0.003));
  bg.calm = calm ? (bg.calm || 0) + 1 : 0;
  const settled = bg.calm >= (detail ? 6 : 1);
  bg.last = Object.fromEntries(CAM_KEYS.map((k) => [k, cam[k]]));
  if (!settled) {
    if (bg.key !== key || !bg.cam) {
      bg.key = key;
      bg.cam = { ...bg.last };
    }
    bg.valid = false;
    if (!detail) {
      // Still moving: paint straight to the screen.
      paintBackground(ctx, cam, state, view, theme, A, detail, now, W, H);
      return;
    }
    // On weaker devices a moving camera paints it at half resolution;
    // motion hides the softness.
    if (!bg.low) bg.low = document.createElement("canvas");
    const lo = bg.low;
    const lw = Math.ceil(ctx.canvas.width / 2);
    const lh = Math.ceil(ctx.canvas.height / 2);
    if (lo.width !== lw || lo.height !== lh) {
      lo.width = lw;
      lo.height = lh;
    }
    const lg = lo.getContext("2d", { alpha: false });
    lg.setTransform(lw / W, 0, 0, lh / H, 0, 0);
    paintBackground(lg, cam, state, view, theme, A, detail, now, W, H, true);
    ctx.drawImage(lo, 0, 0, W, H);
    return;
  }
  if (!bg.canvas) bg.canvas = document.createElement("canvas");
  const c = bg.canvas;
  if (c.width !== ctx.canvas.width || c.height !== ctx.canvas.height) {
    c.width = ctx.canvas.width;
    c.height = ctx.canvas.height;
  }
  const g = c.getContext("2d", { alpha: false });
  g.setTransform(c.width / W, 0, 0, c.height / H, 0, 0);
  paintBackground(g, cam, state, view, theme, A, detail, now, W, H);
  bg.cam = { ...bg.last };
  bg.key = key;
  bg.valid = true;
  ctx.drawImage(c, 0, 0, W, H);
}

export function render(ctx, cam, state, view, W, H, now) {
  updateBasis(cam, W, H);
  const theme = view.theme || DEFAULT_THEME;
  const detail = view.quality || 0;
  const A = assetsFor(theme);
  const wind = state.weather && state.weather.wind ? state.weather.wind : null;
  drawBackground(ctx, cam, state, view, theme, A, detail, now, W, H);
  if (A) drawWindBlown(ctx, cam, theme, now, wind);
  if (state.phase === "presnap" && !view.replay) {
    const dd = state.los + state.togo >= GOAL_OPP ? "Goal" : Math.max(1, Math.round(state.togo));
    drawDownBox(ctx, cam, `${downLabel(state.down)} & ${dd}`, state.ballX > FIELD_WIDTH / 2 ? 8.5 : FIELD_WIDTH - 8.5, state.los - 2.2);
  }
  const presnap = state.phase === "presnap";
  const aids = view.aids;
  const sc = sceneFor(state, now, view.replay);
  const info = { state, huddle: !!view.huddle, deadFor: sc.deadAt === null ? 0 : now - sc.deadAt, fallers: sc.fallers, replay: !!view.replay };

  // Coverage reveal (after the play).
  if (state.phase === "dead" && view.reveal) drawReveal(ctx, cam, state);

  const vis = view.vision;
  if (vis) drawFog(ctx, cam, vis.v, W, H);

  // Route art at the line: the man you're looking at (or pointing to) in full,
  // the other reads faint; Rookie shows every read. Nothing in the huddle.
  if (presnap && view.routes && !view.huddle) {
    for (const rt of view.routes) {
      if (rt.block) continue;
      const focus = view.focusId === rt.id;
      if (!rt.readNum && !focus) continue;
      const strong = focus || aids.keyRing;
      const color = rt.readNum ? readColor(rt.readNum) : "rgba(255,255,255,0.7)";
      const pts = [{ x: rt.x, y: rt.y }, ...rt.pts.slice(0, 4)];
      const proj = groundPath(ctx, cam, pts, color, strong ? 3 : 2, rt.check ? [6, 5] : strong ? null : [2, 6], strong ? 0.9 : 0.4);
      if (strong && proj && proj.length >= 2) arrowHead(ctx, proj[proj.length - 2], proj[proj.length - 1], color, 9);
    }
  }
  // After the snap he still knows where his routes go: faint paths for the
  // reads outside his eyes, live ghosts (an aid) for the ones he can see.
  if ((state.phase === "live" || state.phase === "air") && view.knownRoutes) {
    for (const rt of view.knownRoutes) {
      if (rt.block || !rt.readNum) continue;
      const r = state.byId[rt.id];
      if (!r || r.status === "blocking" || (vis && seen(vis.v, r.x, r.y) >= 1)) continue;
      groundPath(ctx, cam, [{ x: rt.x, y: rt.y }, ...rt.pts], readColor(rt.readNum), 1.5, [2, 6], 0.28);
    }
  }
  if (state.phase === "live" && aids.ghost > 0) {
    for (const r of state.receivers) {
      if (r.status === "blocking" || !r.readNum) continue;
      if (vis && seen(vis.v, r.x, r.y) < 1) continue;
      const pts = [];
      for (let k = 0; k <= 6; k++) pts.push(predictRoute(r, (k / 6) * aids.ghost, state));
      groundPath(ctx, cam, pts, readColor(r.readNum), 2, [3, 5], 0.55);
    }
  }

  // QB eye cone (the vision fog replaces it when vision is on) and the pocket clock ring.
  if (state.qbEyes && state.phase !== "dead" && !state.blind && !view.huddle && !vis) {
    const q = state.qb;
    const a = state.qbEyes.angle;
    const len = 16;
    const spread = 0.16;
    groundPoly(ctx, cam, [[q.x, q.y], [q.x + Math.cos(a - spread) * len, q.y + Math.sin(a - spread) * len], [q.x + Math.cos(a + spread) * len, q.y + Math.sin(a + spread) * len]], `rgba(255,255,255,${0.08 + Math.min(state.qbEyes.stare, 1.2) * 0.1})`);
  }
  if ((state.phase === "live" || presnap) && state.ball.state === "held" && !view.huddle) {
    const q = state.qb;
    const ttc = presnap ? 3 : state.pressure.ttc;
    const frac = Math.max(0, Math.min(1, ttc / 2.6));
    const col = frac > 0.55 ? "#3ddc84" : frac > 0.3 ? "#ffd23f" : "#ff4d4d";
    const pts = [];
    const segs = 40;
    for (let i = 0; i <= segs * frac; i++) {
      const ang = -Math.PI / 2 + (i / segs) * Math.PI * 2;
      pts.push({ x: q.x + Math.cos(ang) * 1.4, y: q.y + Math.sin(ang) * 1.4 });
    }
    groundEllipse(ctx, cam, q.x, q.y, 1.4, 1.4, null, "rgba(255,255,255,0.18)", 3);
    if (pts.length > 1) groundPath(ctx, cam, pts, col, 4, null, 0.95);
  }

  // Key defender and predicted free rusher markers.
  if (view.keyDefender && !view.huddle && (aids.keyRing || state.conflictId === view.keyDefender)) {
    const d = state.byId[view.keyDefender];
    if (d) groundEllipse(ctx, cam, d.x, d.y, 1.4, 1.4, null, "rgba(255,214,0,0.9)", 2);
  }
  if (presnap && state.predictedFree && view.showFree) {
    for (const id of state.predictedFree) {
      const d = state.byId[id];
      if (d) groundEllipse(ctx, cam, d.x, d.y, 1.1, 1.1, "rgba(255,60,60,0.25)", "rgba(255,60,60,0.95)", 2);
    }
  }
  if (state.mikeId && presnap) {
    const d = state.byId[state.mikeId];
    if (d) groundEllipse(ctx, cam, d.x, d.y, 1.2, 1.2, null, "rgba(255,255,255,0.9)", 2);
  }

  // Ball target marker while in flight.
  if (state.phase === "air" && !state.ball.throwaway) {
    const b = state.ball;
    groundEllipse(ctx, cam, b.target.x, b.target.y, 0.8, 0.8, null, "rgba(255,255,255,0.5)", 1.5);
  }

  const readLevel = presnap && !view.huddle ? view.defenseRead : null;
  if (readLevel) drawDefenseRead(ctx, cam, state, readLevel);

  // Players, officials and ball, far to near.
  // The deep sideline officials sit out on the lowest quality.
  const bodies = [...state.defense, ...state.offense, ...(detail >= 3 ? sc.officials.slice(0, 1) : sc.officials)];
  drawShadows(ctx, cam, vis ? bodies.filter((p) => p.side !== "D" || seen(vis.v, p.x, p.y) >= 0.2) : bodies, shadowsFor(theme), view.figScale);
  const all = bodies.map((p) => ({ p, d: P(cam, p.x, p.y) }));
  all.sort((a, b) => (b.d ? b.d.depth : 0) - (a.d ? a.d.depth : 0));
  const heads = new Map();
  const sight = new Map();
  for (const { p, d } of all) {
    if (!d) continue;
    if (p.side === "R") {
      drawFigure(ctx, cam, p, OFFICIAL, info, now, { figScale: view.figScale });
      continue;
    }
    let hl = view.hoverId === p.id ? "rgba(255,255,255,0.9)" : null;
    if (aids.readNums && p.side === "D" && state.phase === "live" && p.hipFlipAt && state.t - p.hipFlipAt < 0.45) hl = "rgba(255,150,40,0.95)";
    let alpha = 1;
    if (vis && p.pos !== "OL" && p.pos !== "QB") {
      const sv = seen(vis.v, p.x, p.y);
      sight.set(p.id, sv);
      if (p.side === "D" && sv < 0.2) {
        // Out of sight: where he last saw him, fading.
        const m = vis.mem.get(p.id);
        const f = m ? memoryFade(vis.v, m, vis.now) : 0;
        if (f > 0.02) ghostFigure(ctx, cam, p, m, f * 0.45, info, now, view.figScale);
        continue;
      }
      alpha = sv >= 1 ? 1 : p.side === "O" ? Math.max(0.55, sv) : 0.3 + sv;
    }
    if (alpha < 1) ctx.globalAlpha = alpha;
    const res = drawFigure(ctx, cam, p, p.side === "O" ? theme.offense : theme.defense, info, now, { highlight: hl, figScale: view.figScale });
    if (alpha < 1) ctx.globalAlpha = 1;
    if (res) heads.set(p.id, res);
  }
  drawBall(ctx, cam, state);
  if (view.stickHint) {
    // One-time touch hint: drag from your QB to move him.
    const q = P(cam, state.qb.x, state.qb.y, 0);
    if (q) {
      const pulse = 22 + Math.sin(now * 5) * 4;
      ctx.strokeStyle = "rgba(255,255,255,0.75)";
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(q.x, q.y - 8, pulse, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      pill(ctx, q.x, q.y - pulse - 22, "Drag your QB to move", "rgba(20,24,32,0.85)");
    }
  }

  // Labels above heads, nearest first so the closest players keep their spot.
  const placed = [];
  const labeled = state.offense.filter((p) => heads.has(p.id)).sort((a, b) => heads.get(b.id).foot.y - heads.get(a.id).foot.y);
  for (const p of labeled) {
    const h = heads.get(p.id);
    if (!h || p.pos === "OL" || view.huddle) continue;
    if (p.pos === "QB") continue;
    if (p.routeKey === "block" && !presnap) continue;
    // Only the reads get a label; the route name only for the man in focus.
    if (!p.readNum && view.focusId !== p.id) continue;
    if (!presnap && !aids.readNums && view.focusId !== p.id) continue;
    if (state.phase !== "presnap" && state.phase !== "live") continue;
    const focus = view.focusId === p.id;
    const bg = p.readNum ? readColor(p.readNum) : "rgba(20,24,32,0.75)";
    const badge = p.readNum ? String(p.readNum) : null;
    const hot = state.hotId === p.id && presnap ? " \u{1F525}" : "";
    const sv = sight.has(p.id) ? sight.get(p.id) : 1;
    if (sv < 1 && !focus) ctx.globalAlpha = 0.6;
    pill(ctx, h.head.x, h.head.y - 4, `${p.label}${presnap && focus && view.routeNames ? " " + view.routeNames[p.id] : ""}${hot}`, bg, "#fff", badge, null, placed);
    ctx.globalAlpha = 1;
  }
  if (view.defLabels && !readLevel) {
    for (const d of state.defense) {
      const h = heads.get(d.id);
      if (!h || ((d.pos === "DL" || d.pos === "EDGE") && state.phase !== "dead")) continue;
      if (sight.has(d.id) && sight.get(d.id) < 0.2) continue;
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.font = "600 10px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(shortRole(d.role), h.head.x, h.head.y - 6);
    }
  }

  if (readLevel) labelDefenseRead(ctx, cam, state, readLevel);

  // Play-action: the QB has his back to the defense.
  if (state.blind) {
    ctx.fillStyle = "rgba(5,10,20,0.55)";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    ctx.font = "600 15px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Back to the defense: selling the fake", W / 2, H * 0.3);
  }
  if (view.tele) drawTele(ctx, cam, view.tele);
  drawWeather(ctx, state.weather, cam, now, detail, theme);
  drawPressure(ctx, cam, state, W, H);
  drawReplayGraphics(ctx, W, H, now, !!view.replay, theme);
}

// TV replay: a team-color stinger over the cut in and out of the replay,
// and a REPLAY bug while it runs. The game cuts on the frame the replay
// starts, so the stinger opens fully covering, holds, then sweeps off.
const replayFx = { on: false, at: -9 };
function drawReplayGraphics(ctx, W, H, now, on, theme) {
  if (on !== replayFx.on) {
    replayFx.on = on;
    replayFx.at = now;
  }
  const k = now - replayFx.at;
  if (k >= 0 && k < 0.5) {
    const u = Math.max(0, (k - 0.12) / 0.38);
    const e = u * u * (3 - 2 * u);
    const slant = H * 0.4;
    const band = W + slant + 24;
    const x = e * (W + slant + 30);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + band, 0);
    ctx.lineTo(x + band - slant, H);
    ctx.lineTo(x - slant, H);
    ctx.closePath();
    ctx.fillStyle = theme.home.primary;
    ctx.fill();
    ctx.fillStyle = theme.home.secondary;
    ctx.beginPath();
    ctx.moveTo(x - 16, 0);
    ctx.lineTo(x, 0);
    ctx.lineTo(x - slant, H);
    ctx.lineTo(x - slant - 16, H);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = `900 italic ${Math.round(Math.min(64, H * 0.12))}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(on ? `${BRAND.wordmark} REPLAY` : theme.home.label.toUpperCase(), x + W / 2 - slant / 2, H / 2);
    ctx.restore();
  }
  if (!on || k < 0.3) return;
  // Bug, top right under the clock.
  const w = 118;
  const h = 26;
  const x0 = W - w - 12;
  const y0 = 58;
  ctx.fillStyle = "rgba(8,12,20,0.88)";
  ctx.beginPath();
  ctx.moveTo(x0 + 8, y0);
  ctx.lineTo(x0 + w, y0);
  ctx.lineTo(x0 + w - 8, y0 + h);
  ctx.lineTo(x0, y0 + h);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = theme.home.primary;
  ctx.fillRect(x0 + 4, y0 + h - 3, w - 12, 3);
  ctx.fillStyle = (now * 2) % 2 < 1.3 ? "#ff3b30" : "rgba(255,59,48,0.25)";
  ctx.beginPath();
  ctx.arc(x0 + 18, y0 + h / 2, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.font = "800 italic 13px system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("REPLAY", x0 + 30, y0 + h / 2 + 0.5);
}

// Teach-tape telestration: rings on the turf with a label.
function drawTele(ctx, cam, marks) {
  for (const m of marks) {
    groundEllipse(ctx, cam, m.x, m.y, m.r || 1.6, m.r || 1.6, m.fill || null, m.color, 3);
    if (!m.label) continue;
    const p = P(cam, m.x, m.y, 2.6);
    if (!p) continue;
    ctx.font = "700 13px system-ui, -apple-system, sans-serif";
    const w = ctx.measureText(m.label).width + 14;
    ctx.fillStyle = m.color;
    ctx.beginPath();
    ctx.roundRect(p.x - w / 2, p.y - 26, w, 20, 6);
    ctx.fill();
    ctx.fillStyle = "#111";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(m.label, p.x, p.y - 16);
  }
}

function shortRole(r) {
  return { LE: "DE", RE: "DE", LDT: "DT", RDT: "DT", LCB: "CB", RCB: "CB", NB: "NB", FS: "FS", SS: "SS", MIKE: "M", WILL: "W", SAM: "S", DIME: "DB" }[r] || r;
}

function drawBall(ctx, cam, state) {
  const b = state.ball;
  let x;
  let y;
  let z;
  if (b.state === "air" || b.state === "dead") {
    x = b.x;
    y = b.y;
    z = b.z;
  } else {
    const holder = state.carrier ? state.byId[state.carrier] : state.qb;
    if (!holder) return;
    ({ x, y, z } = holdPoint(holder, state));
  }
  if (b.state === "dead" && state.result && state.result.kind !== "incomplete") return;
  const g = P(cam, x, y, 0);
  const p = P(cam, x, y, Math.max(0.1, z));
  if (!g || !p) return;
  if (b.state === "air") {
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.beginPath();
    ctx.ellipse(g.x, g.y, Math.max(2, p.scale * 0.18), Math.max(1, p.scale * 0.07), 0, 0, Math.PI * 2);
    ctx.fill();
  }
  const r = Math.max(2.2, p.scale * 0.1);
  let ang = -0.4;
  if (b.state === "air") {
    const ahead = P(cam, b.target.x, b.target.y, 1);
    if (ahead) ang = Math.atan2(ahead.y - p.y, ahead.x - p.x);
  }
  ctx.fillStyle = "#6e3514";
  ctx.beginPath();
  ctx.ellipse(p.x, p.y, r * 1.7, r, ang, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255,210,170,0.35)";
  ctx.beginPath();
  ctx.ellipse(p.x - Math.sin(ang) * r * 0.3, p.y - r * 0.35, r * 1.1, r * 0.4, ang, 0, Math.PI * 2);
  ctx.fill();
  if (r > 3) {
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = Math.max(0.8, r * 0.22);
    ctx.beginPath();
    ctx.moveTo(p.x - Math.cos(ang) * r * 0.55, p.y - Math.sin(ang) * r * 0.55 - r * 0.25);
    ctx.lineTo(p.x + Math.cos(ang) * r * 0.55, p.y + Math.sin(ang) * r * 0.55 - r * 0.25);
    ctx.stroke();
  }
}

function drawPressure(ctx, cam, state, W, H) {
  if (state.phase !== "live" || state.ball.state !== "held") return;
  const pr = state.pressure;
  const k = pr.level === "hurried" ? 0.75 : pr.level === "muddy" ? 0.4 : pr.ttc < 1.6 ? 0.15 : 0;
  if (!k) return;
  const q = state.qb;
  const r = state.byId[pr.rusherId];
  if (!r) return;
  const a = P(cam, q.x, q.y);
  const b = P(cam, r.x, r.y);
  if (!a || !b) return;
  const dx = b.x - a.x;
  const side = Math.abs(dx) < 30 ? "bottom" : dx < 0 ? "left" : "right";
  let g;
  if (side === "left") g = ctx.createLinearGradient(0, 0, W * 0.22, 0);
  else if (side === "right") g = ctx.createLinearGradient(W, 0, W * 0.78, 0);
  else g = ctx.createLinearGradient(0, H, 0, H * 0.75);
  g.addColorStop(0, `rgba(255,40,40,${0.55 * k})`);
  g.addColorStop(1, "rgba(255,40,40,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

function drawReveal(ctx, cam, state) {
  for (const d of state.defense) {
    const a = d.ai.assign;
    if (a.t === "zone") {
      const z = state.zones[a.zone];
      if (!z) continue;
      const deep = z.kind === "deep";
      groundEllipse(ctx, cam, z.lx, state.los + z.ld, deep ? 6 : 3.6, deep ? 4 : 2.6, deep ? "rgba(90,160,255,0.14)" : "rgba(255,190,60,0.16)", deep ? "rgba(90,160,255,0.7)" : "rgba(255,190,60,0.75)", 1.5);
    } else if (a.t === "man" && a.targetId) {
      const r = state.byId[a.targetId];
      if (r) groundPath(ctx, cam, [{ x: d.x, y: d.y }, { x: r.x, y: r.y }], "rgba(255,90,90,0.8)", 2, [5, 5]);
    } else if (d.rush) {
      groundEllipse(ctx, cam, d.x, d.y, 0.9, 0.9, "rgba(255,60,60,0.35)", null);
    }
  }
}
