import { GOAL_OPP, GRAVITY } from "../sim/field.js";
import { project, updateBasis } from "./camera.js";
import { predictRoute } from "../sim/engine.js";
import { ballHeightAt } from "../sim/ball.js";
import { seen, memoryFade } from "../sim/vision.js";
import { BRAND } from "../brand.js";
import { resolveTheme } from "./teams.js";
import { drawTurf, drawMarkings, drawVirtualLines, TEX_X0, TEX_X1, TEX_Y0, TEX_Y1 } from "./turf.js";
import { drawSky, drawStands, drawHaze, drawStandShadow, drawSidelines, drawWindBlown, drawWeather, LIGHT } from "./stadium.js";
import { assetsFor, prepareTheme } from "./assets.js";
import { drawFigure, drawShadows, holdPoint } from "./figures.js";
import { drawPresnapRoutes } from "./route-art.js";
import { READ_COLORS, readColor } from "./read-colors.js";
import { bodyMoment } from "./body-moment.js";
import { fightSways } from "../sim/solid-read.js";

export { READ_COLORS, readColor };
const GHOST = { jersey: "#8a97b0", sleeve: "#8a97b0", trim: "#8a97b0", helmet: "#8a97b0", stripe: "#8a97b0", mask: "#8a97b0", pants: "#8a97b0", socks: "#8a97b0", number: "#8a97b0", outline: "#8a97b0" };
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

// A defender drawn where the QB last saw him.
function ghostFigure(ctx, cam, p, m, alpha, info, now, figScale) {
  const ghost = { ...p, x: m.x, y: m.y, facing: m.facing, vx: 0, vy: 0, num: 0 };
  ctx.globalAlpha = alpha;
  drawFigure(ctx, cam, ghost, GHOST, info.moment ? { ...info, moment: null } : info, now, { figScale });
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

export { prepareTheme };

// Per-state bookkeeping the picture needs but the sim doesn't keep: when the
// play went dead and who went to the ground.
const scene = new WeakMap();
function sceneFor(state, now, replay) {
  let sc = scene.get(state);
  if (!sc) {
    sc = { deadAt: null, fallers: null };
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
  return sc;
}

// Who goes to the ground when the play ends: the ball carrier (or the QB,
// sacked or tackled running with it himself, whom the simulation never
// names as the carrier) and the man who brought him down. A QB who slides
// goes down by himself.
export function whoFalls(state) {
  const r = state.result;
  const out = new Set();
  if (!r || r.oob || r.kind === "incomplete" || r.kind === "int" || (r.kind !== "sack" && r.kind !== "complete" && r.kind !== "scramble" && r.kind !== "run")) return out;
  const c = r.kind === "sack" || r.kind === "scramble" ? state.qb : state.carrier ? state.byId[state.carrier] : null;
  if (!c || c.y >= GOAL_OPP) return out;
  out.add(c.id);
  if (r.kind === "scramble" && !r.by) return out;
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

const SWAY = 0.12;
const SWAY_EASE = 0.3;
// Before the snap the simulation moves a defender in steps, one each half
// second of the clock (engine.js, the tell's lattice): he is drawn walking
// each step, over STEP_DRAWN seconds, and finishes the one he is on after
// the snap.
const STEP_DRAWN = 0.45;
// One drawn stand-in per defender for good (what's kept per figure is kept
// on it), with where he is drawn.
const standIns = new WeakMap();
function swayed(state, d, now) {
  let q = standIns.get(d);
  if (!q) standIns.set(d, (q = Object.assign(Object.create(d), { simX: d.x, simY: d.y, offX: 0, offY: 0, offT: -1 })));
  const ok = Number.isFinite(now);
  const left = (t) => (ok && q.offT >= 0 ? Math.max(0, 1 - (t - q.offT) / STEP_DRAWN) : 0);
  if (state.phase === "presnap" && ok && Math.hypot(d.x - q.simX, d.y - q.simY) > 0.02) {
    // A step: he is drawn from where he was drawn.
    const k = left(now);
    q.offX = q.offX * k + q.simX - d.x;
    q.offY = q.offY * k + q.simY - d.y;
    q.offT = now;
  }
  q.simX = d.x;
  q.simY = d.y;
  const k = left(now);
  const sway = state.phase === "presnap" ? (state.atLine ? 1 : 0) : state.phase === "live" ? Math.max(0, 1 - state.t / SWAY_EASE) : 0;
  q.x = d.x + q.offX * k + (sway && ok ? Math.sin(now * 1.7 + d.id.length) * SWAY * sway : 0);
  q.y = d.y + q.offY * k;
  return q;
}

// The push and give inside a held block, drawn only (sim/solid-read.js).
const fightAt = new Map();
function fought(p, q) {
  const o = fightAt.get(p.id);
  q.x += o ? o.x : 0;
  q.y += o ? o.y : 0;
  q.vx = (p.vx || 0) + (o ? o.vx : 0);
  q.vy = (p.vy || 0) + (o ? o.vy : 0);
  return q;
}
// One stand-in for each of the offense too, for as long as the snap lasts.
function foughtMate(state, p) {
  if (p === state.qb) return p;
  let q = standIns.get(p);
  if (!q) standIns.set(p, (q = Object.create(p)));
  q.x = p.x;
  q.y = p.y;
  return fought(p, q);
}

export function render(ctx, cam, state, view, W, H, now) {
  updateBasis(cam, W, H);
  const theme = view.theme || DEFAULT_THEME;
  const detail = view.quality || 0;
  const A = assetsFor(theme);
  const wind = state.weather && state.weather.wind ? state.weather.wind : null;
  drawBackground(ctx, cam, state, view, theme, A, detail, now, W, H);
  if (A) drawWindBlown(ctx, cam, theme, now, wind);
  const presnap = state.phase === "presnap";
  const aids = view.aids;
  const sc = sceneFor(state, now, view.replay);
  const info = { state, huddle: !!view.huddle, deadFor: sc.deadAt === null ? 0 : now - sc.deadAt, fallers: sc.fallers, replay: !!view.replay, moment: bodyMoment(state, view.tape, !!view.replay) };
  // Once he is hit there is nothing left to read or throw.
  const reading = state.phase === "live" && !state.tackle;

  // Coverage reveal (after the play).
  if (state.phase === "dead" && view.reveal) drawReveal(ctx, cam, state);

  const vis = view.vision;
  if (vis) drawFog(ctx, cam, vis.v, W, H);

  // Every route of the called play at the line; nothing in the huddle.
  if (presnap && view.routes && !view.huddle) drawPresnapRoutes(ctx, cam, view.routes, { colorOf: readColor, focusId: view.focusId, hud: view.hud, scale: Math.min(1.3, view.figScale || 1) });
  // After the snap he still knows where his routes go: faint paths for the
  // reads outside his eyes, live ghosts (an aid) for the ones he can see.
  if ((reading || state.phase === "air") && view.knownRoutes) {
    for (const rt of view.knownRoutes) {
      if (rt.block || !rt.readNum) continue;
      const r = state.byId[rt.id];
      if (!r || r.status === "blocking" || (vis && seen(vis.v, r.x, r.y) >= 1)) continue;
      groundPath(ctx, cam, [{ x: rt.x, y: rt.y }, ...rt.pts], readColor(rt.readNum), 1.5, [2, 6], 0.28);
    }
  }
  if (reading && aids.ghost > 0) {
    for (const r of state.receivers) {
      if (r.status === "blocking" || !r.readNum) continue;
      if (vis && seen(vis.v, r.x, r.y) < 1) continue;
      const pts = [];
      for (let k = 0; k <= 6; k++) pts.push(predictRoute(r, (k / 6) * aids.ghost, state));
      groundPath(ctx, cam, pts, readColor(r.readNum), 2, [3, 5], 0.55);
    }
  }

  // QB eye cone (the vision fog replaces it when vision is on) and the pocket clock ring.
  if (!view.coach && state.qbEyes && state.phase !== "dead" && !state.tackle && !state.blind && !view.huddle && !vis) {
    const q = state.qb;
    const a = state.qbEyes.angle;
    const len = 16;
    const spread = 0.16;
    groundPoly(ctx, cam, [[q.x, q.y], [q.x + Math.cos(a - spread) * len, q.y + Math.sin(a - spread) * len], [q.x + Math.cos(a + spread) * len, q.y + Math.sin(a + spread) * len]], `rgba(255,255,255,${0.08 + Math.min(state.qbEyes.stare, 1.2) * 0.1})`);
  }
  if (!view.coach && (reading || presnap) && state.ball.state === "held" && !view.huddle) {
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

  const fights = state.physics === 2 && !!state.fights;
  if (fights && info.moment) fightSways(state, info.moment.t, fightAt);
  else fightAt.clear();

  // The RPO or option conflict defender, once the ball is live.
  if (view.keyDefender) {
    const d = state.byId[view.keyDefender];
    const o = d && fightAt.get(d.id);
    if (d) groundEllipse(ctx, cam, d.x + (o ? o.x : 0), d.y + (o ? o.y : 0), 1.4, 1.4, null, "rgba(255,214,0,0.9)", 2);
  }

  // Ball target marker while in flight.
  if (state.phase === "air" && !state.ball.throwaway) {
    const b = state.ball;
    groundEllipse(ctx, cam, b.target.x, b.target.y, 0.8, 0.8, null, "rgba(255,255,255,0.5)", 1.5);
  }


  // Players and ball, far to near. The defense at the line sways a little
  // (drawn only: the simulation has them stand on their spots), easing out
  // at the snap.
  const bodies = fights ? [...state.defense.map((d) => fought(d, swayed(state, d, now))), ...state.offense.map((p) => foughtMate(state, p))] : [...state.defense.map((d) => swayed(state, d, now)), ...state.offense];
  drawShadows(ctx, cam, vis ? bodies.filter((p) => p.side !== "D" || seen(vis.v, p.x, p.y) >= 0.2) : bodies, shadowsFor(theme), view.figScale);
  const all = bodies.map((p) => ({ p, d: P(cam, p.x, p.y) }));
  all.sort((a, b) => (b.d ? b.d.depth : 0) - (a.d ? a.d.depth : 0));
  const heads = new Map();
  const sight = new Map();
  for (const { p, d } of all) {
    if (!d) continue;
    let hl = view.hoverId === p.id ? "rgba(255,255,255,0.9)" : null;
    let alpha = 1;
    if (vis && p.pos !== "OL" && p.pos !== "QB") {
      const sv = seen(vis.v, p.x, p.y);
      sight.set(p.id, sv);
      // The man who has him is felt, seen or not.
      if (p.side === "D" && sv < 0.2 && !(state.tackle && state.tackle.by === p.id)) {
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
  drawBall(ctx, cam, state, view.figScale || 1, info.moment);

  // Labels above heads, nearest first so the closest players keep their spot.
  const placed = [];
  const labeled = state.offense.filter((p) => heads.has(p.id)).sort((a, b) => heads.get(b.id).foot.y - heads.get(a.id).foot.y);
  for (const p of labeled) {
    const h = heads.get(p.id);
    if (!h || p.pos === "OL" || view.huddle || view.clean) continue;
    if (p.pos === "QB") continue;
    if (p.routeKey === "block" && !presnap) continue;
    // Only the reads get a label; the route name only for the man in focus.
    if (!p.readNum && view.focusId !== p.id) continue;
    if (!presnap && !aids.readNums && view.focusId !== p.id) continue;
    if (state.phase !== "presnap" && !reading) continue;
    const focus = view.focusId === p.id;
    const bg = p.readNum ? readColor(p.readNum) : "rgba(20,24,32,0.75)";
    const badge = p.readNum ? String(p.readNum) : null;
    const hot = state.hotId === p.id && presnap ? " \u{1F525}" : "";
    const sv = sight.has(p.id) ? sight.get(p.id) : 1;
    if (sv < 1 && !focus) ctx.globalAlpha = 0.6;
    pill(ctx, h.head.x, h.head.y - 4, `${p.label}${presnap && focus && view.routeNames ? " " + view.routeNames[p.id] : ""}${hot}`, bg, "#fff", badge, null, placed);
    if (view.chips) view.chips.push({ id: p.id, ...placed[placed.length - 1] });
    ctx.globalAlpha = 1;
  }
  if (view.defLabels) {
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


  // Play-action: the QB has his back to the defense.
  if (!view.coach && state.blind) {
    ctx.fillStyle = "rgba(5,10,20,0.55)";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    ctx.font = "600 15px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Back to the defense: selling the fake", W / 2, H * 0.3);
  }
  if (view.tele) drawTele(ctx, cam, view.tele);
  drawWeather(ctx, state.weather, cam, now, detail, theme);
  if (!view.coach) drawPressure(ctx, cam, state, W, H);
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

// How each throw type reads in flight: spin rate (turns a second), how long
// a trail it leaves (seconds), the trail corkscrew's radius and pitch (yards
// per turn, tighter than life so it reads), and how much the nose wobbles
// (radians). Bullets are a tight white streak on a flat line; lobs hang,
// wobble a touch and leave a looser, warmer coil.
const FLIGHT = {
  bullet: { spin: 11, trail: 0.2, coil: 0.08, pitch: 0.55, wobble: 0, color: "255,255,255" },
  touch: { spin: 8.5, trail: 0.26, coil: 0.11, pitch: 0.75, wobble: 0.05, color: "255,240,200" },
  lob: { spin: 6, trail: 0.32, coil: 0.15, pitch: 1.0, wobble: 0.14, color: "255,214,150" },
};

// A point on the throw's arc `s` seconds after release.
function arcAt(b, s) {
  const k = Math.max(0, Math.min(1, s / b.T));
  return { x: b.from.x + (b.target.x - b.from.x) * k, y: b.from.y + (b.target.y - b.from.y) * k, z: ballHeightAt(b, s) };
}

// The ball drawn larger than life with a white outline and a ground shadow.
// In flight it's a spiral: the nose follows the arc (up on the way up, down
// on the way down), the laces turn around the long axis, and the trail is a
// tight corkscrew; bullets, touch throws and lobs each read differently.
function drawBall(ctx, cam, state, figScale = 1, moment = null) {
  const b = state.ball;
  let x;
  let y;
  let z;
  if (b.state === "air" || b.state === "dead") {
    x = b.x;
    y = b.y;
    z = b.z;
  } else {
    const carrier = moment ? moment.carrier : state.carrier;
    const holder = carrier ? state.byId[carrier] : state.qb;
    if (!holder) return;
    ({ x, y, z } = holdPoint(holder, state, moment));
  }
  if (b.state === "dead" && state.result && state.result.kind !== "incomplete") return;
  const g = P(cam, x, y, 0);
  const p = P(cam, x, y, Math.max(0.1, z));
  if (!g || !p) return;
  const r = Math.max(3.2, p.scale * 0.14 * figScale);
  if (b.state === "air" && b.from && b.T) {
    drawSpiral(ctx, cam, b, x, y, g, p, r);
    return;
  }
  ctx.fillStyle = "#7a3b16";
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = Math.max(1.5, r * 0.3);
  ctx.beginPath();
  ctx.ellipse(p.x, p.y, r * 1.7, r, -0.4, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fill();
}

function drawSpiral(ctx, cam, b, x, y, g, p, r) {
  const f = FLIGHT[b.type] || FLIGHT.bullet;
  // Time since release, from how far along the line the ball is (the replay
  // only records positions).
  const total = Math.hypot(b.target.x - b.from.x, b.target.y - b.from.y) || 1;
  const s = (Math.hypot(x - b.from.x, y - b.from.y) / total) * b.T;
  const turn = (t) => Math.PI * 2 * f.spin * t;
  // Heading in 3D, and a sideways axis for the corkscrew.
  const vh = total / b.T;
  const ux = (b.target.x - b.from.x) / total;
  const uy = (b.target.y - b.from.y) / total;
  const vz = b.vz0 - GRAVITY * s;

  // Trail: a tight corkscrew around a faint core line along the arc behind
  // the ball, fading to the tail.
  const n = 40;
  const core = [];
  const coil = [];
  for (let i = 0; i <= n; i++) {
    const t = Math.max(0, s - f.trail * (1 - i / n));
    const a = arcAt(b, t);
    const ph = (Math.PI * 2 * vh * t) / f.pitch;
    const c = P(cam, a.x, a.y, a.z);
    const q = P(cam, a.x - uy * Math.cos(ph) * f.coil, a.y + ux * Math.cos(ph) * f.coil, a.z + Math.sin(ph) * f.coil);
    if (c) core.push(c);
    if (q) coil.push(q);
  }
  if (coil.length > 2 && core.length > 2) {
    const tail = core[0];
    const head = core[core.length - 1];
    const fade = (a) => {
      const grad = ctx.createLinearGradient(tail.x, tail.y, head.x, head.y);
      grad.addColorStop(0, `rgba(${f.color},0)`);
      grad.addColorStop(1, `rgba(${f.color},${a})`);
      return grad;
    };
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = fade(0.3);
    ctx.lineWidth = Math.max(2, r * 0.9);
    ctx.beginPath();
    core.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
    ctx.stroke();
    ctx.strokeStyle = fade(0.95);
    ctx.lineWidth = Math.max(1, r * 0.22);
    ctx.beginPath();
    coil.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
    ctx.stroke();
    ctx.restore();
  }

  // Ground shadow: farther from the ball the higher it flies.
  ctx.fillStyle = "rgba(0,0,0,0.45)";
  ctx.beginPath();
  ctx.ellipse(g.x, g.y, r * 1.5, r * 0.6, 0, 0, Math.PI * 2);
  ctx.fill();

  // The nose along the velocity on screen; a ball flying away from the
  // camera foreshortens toward its tip.
  const L = 0.25;
  const wob = f.wobble * Math.sin(turn(s) * 0.17);
  const sp = Math.hypot(vh, vz) || 1;
  const nx = (ux * vh) / sp;
  const ny = (uy * vh) / sp;
  const nz = vz / sp;
  const tip = P(cam, x + (nx - ny * wob) * L, y + (ny + nx * wob) * L, Math.max(0.1, b.z) + nz * L);
  let ang = 0;
  let len = 1;
  if (tip) {
    ang = Math.atan2(tip.y - p.y, tip.x - p.x);
    len = Math.max(0.62, Math.min(1, Math.hypot(tip.x - p.x, tip.y - p.y) / (L * p.scale)));
  }
  const rx = r * 1.7 * len;
  const ry = r;
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  ctx.fillStyle = "#7a3b16";
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = Math.max(1.5, r * 0.3);
  ctx.beginPath();
  ctx.ellipse(p.x, p.y, rx, ry, ang, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fill();
  // Laces turning around the long axis: they cross the visible face, then
  // go around the back.
  const ph = turn(s);
  const side = Math.sin(ph);
  if (Math.cos(ph) > -0.2) {
    const off = side * ry * 0.6;
    const cx = p.x - sa * off;
    const cy = p.y + ca * off;
    ctx.strokeStyle = "rgba(255,255,255,0.95)";
    ctx.lineWidth = Math.max(1, r * 0.26);
    ctx.beginPath();
    ctx.moveTo(cx - ca * rx * 0.45, cy - sa * rx * 0.45);
    ctx.lineTo(cx + ca * rx * 0.45, cy + sa * rx * 0.45);
    ctx.stroke();
  }
  // The shaded half turns with the spin.
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.beginPath();
  ctx.ellipse(p.x + sa * side * ry * 0.35, p.y - ca * side * ry * 0.35, rx * 0.9, ry * 0.45, ang, 0, Math.PI * 2);
  ctx.fill();
}

function drawPressure(ctx, cam, state, W, H) {
  if (state.phase !== "live" || state.ball.state !== "held" || state.tackle) return;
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
