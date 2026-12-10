import { FIELD_WIDTH, HASH_LEFT, HASH_RIGHT, GOAL_OPP, END_LINE_OPP, END_LINE_OWN } from "../sim/field.js";
import { project, updateBasis } from "./camera.js";
import { predictRoute } from "../sim/engine.js";
import { createRng } from "../sim/rng.js";
import { seen, memoryFade } from "../sim/vision.js";
import { BRAND } from "../brand.js";

export const READ_COLORS = ["#ef5b3a", "#3b82f6", "#16a36f", "#a855f7", "#e0458f", "#d4a017"];
const OFF = { jersey: "#f3f2ee", trim: "#f54e00", helmet: "#f6f5f0", stripe: "#f54e00", pants: "#d9d6cc", skin: "#7a5a43" };
const GHOST = { jersey: "#8a97b0", trim: "#8a97b0", helmet: "#8a97b0", stripe: "#8a97b0", pants: "#8a97b0", skin: "#8a97b0" };
const DEF = { jersey: "#1c2c4c", trim: "#c9a227", helmet: "#1c2c4c", stripe: "#c9a227", pants: "#c9c2a8", skin: "#6b4b36" };

const crowdRng = createRng(7);
const CROWD_RAW = Array.from({ length: 900 }, () => ({ side: crowdRng.chance(0.5) ? -1 : 1, d: crowdRng.range(0, 1), y: crowdRng.range(-40, 150), hue: crowdRng.pick(["#d8d3c6", "#3b4a6b", "#f54e00", "#9aa3b5", "#1c2c4c", "#e8e2cf", "#5b6b8c"]), ph: crowdRng.range(0, 6.28) }));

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

// A painted line as a quad on the turf, so its width foreshortens correctly.
// With `batch`, the quad is added to the current path for one fill later.
function groundLine(ctx, cam, x1, y1, x2, y2, color, widthYards, batch = false) {
  const minY = cam.y + 1.5;
  if (y1 < minY && y2 < minY) return;
  if (y1 < minY) {
    x1 = x1 + ((x2 - x1) * (minY - y1)) / (y2 - y1);
    y1 = minY;
  }
  if (y2 < minY) {
    x2 = x2 + ((x1 - x2) * (minY - y2)) / (y1 - y2);
    y2 = minY;
  }
  const l = Math.hypot(x2 - x1, y2 - y1) || 1;
  const nx = (-(y2 - y1) / l) * widthYards * 0.5;
  const ny = ((x2 - x1) / l) * widthYards * 0.5;
  const pts = [P(cam, x1 + nx, y1 + ny), P(cam, x2 + nx, y2 + ny), P(cam, x2 - nx, y2 - ny), P(cam, x1 - nx, y1 - ny)];
  if (pts.some((p) => !p)) return;
  if (batch) {
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.lineTo(pts[2].x, pts[2].y);
    ctx.lineTo(pts[3].x, pts[3].y);
    ctx.closePath();
    return;
  }
  ctx.fillStyle = color;
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.fill();
  // Keep hairlines visible in the distance.
  const a = pts[0];
  const b = pts[1];
  if (Math.abs(a.x - pts[3].x) + Math.abs(a.y - pts[3].y) < 1) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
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

// Text painted on the turf: `rot` is the direction of the baseline in field coords.
function groundText(ctx, cam, text, x, y, sizeYards, rot, color) {
  const o = P(cam, x, y);
  const bx = P(cam, x + Math.cos(rot), y + Math.sin(rot));
  const up = rot + Math.PI / 2;
  const ux = P(cam, x + Math.cos(up), y + Math.sin(up));
  if (!o || !bx || !ux) return;
  ctx.save();
  const k = sizeYards / 20;
  ctx.transform((bx.x - o.x) * k, (bx.y - o.y) * k, -(ux.x - o.x) * k, -(ux.y - o.y) * k, o.x, o.y);
  ctx.fillStyle = color;
  ctx.font = "700 20px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

let skyCache = { H: 0, g: null };
function drawStadium(ctx, cam, W, H, t, crowdCount) {
  if (skyCache.H !== H || skyCache.ctx !== ctx) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#0b1220");
    g.addColorStop(0.45, "#16213a");
    g.addColorStop(1, "#0d1526");
    skyCache = { H, g, ctx };
  }
  ctx.fillStyle = skyCache.g;
  ctx.fillRect(0, 0, W, H);
  // Stands rise away from both sidelines.
  const y0 = cam.y + 2;
  const y1 = cam.y + 140;
  for (const side of [-1, 1]) {
    const edge = side < 0 ? -5 : FIELD_WIDTH + 5;
    const far = side < 0 ? -30 : FIELD_WIDTH + 30;
    const pts = [
      [edge, y0, 0],
      [edge, y1, 0],
      [far, y1, 16],
      [far, y0, 16],
    ].map(([x, y, z]) => P(cam, x, y, z));
    if (pts.every(Boolean)) {
      ctx.fillStyle = "#1a2438";
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      ctx.fill();
    }
  }
  drawLights(ctx, cam, W);
  let hue = null;
  for (let i = 0; i < crowdCount; i++) {
    const c = CROWD[i];
    const y = c.y;
    if (y < cam.y + 3 || y > cam.y + 140) continue;
    const x = c.side < 0 ? -6 - c.d * 22 : FIELD_WIDTH + 6 + c.d * 22;
    const z = c.d * 14 + 0.6 + Math.max(0, Math.sin(t * 6 + c.ph)) * 0.12 * (cheer.level || 0);
    const p = P(cam, x, y, z);
    if (!p || p.x < -10 || p.x > W + 10) continue;
    if (c.hue !== hue) {
      hue = c.hue;
      ctx.fillStyle = hue;
    }
    const s = Math.max(1, p.scale * 0.45);
    ctx.fillRect(p.x - s / 2, p.y - s, s, s * 1.2);
  }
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
function ghostFigure(ctx, cam, p, m, alpha, now, figScale) {
  const save = [p.x, p.y, p.facing, p.vx, p.vy];
  p.x = m.x;
  p.y = m.y;
  p.facing = m.facing;
  p.vx = 0;
  p.vy = 0;
  ctx.globalAlpha = alpha;
  figure(ctx, cam, p, GHOST, now, { figScale });
  ctx.globalAlpha = 1;
  [p.x, p.y, p.facing, p.vx, p.vy] = save;
}

// Light towers above both stands, with a soft bloom.
const TOWERS = [];
for (const y of [-5, 30, 70, 105]) for (const side of [-1, 1]) TOWERS.push({ x: side < 0 ? -32 : FIELD_WIDTH + 32, y });
function drawLights(ctx, cam, W) {
  for (const t of TOWERS) {
    if (t.y < cam.y + 4) continue;
    const top = P(cam, t.x, t.y, 34);
    const base = P(cam, t.x, t.y, 16);
    if (!top || !base || top.x < -80 || top.x > W + 80) continue;
    const s = Math.max(2, top.scale);
    ctx.strokeStyle = "#141c2c";
    ctx.lineWidth = Math.max(1, s * 0.5);
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(top.x, top.y);
    ctx.stroke();
    const r = s * 7;
    const g = ctx.createRadialGradient(top.x, top.y, 0, top.x, top.y, r);
    g.addColorStop(0, "rgba(255,248,225,0.55)");
    g.addColorStop(0.25, "rgba(255,240,200,0.16)");
    g.addColorStop(1, "rgba(255,240,200,0)");
    ctx.fillStyle = g;
    ctx.fillRect(top.x - r, top.y - r, r * 2, r * 2);
    ctx.fillStyle = "#fff8e6";
    ctx.fillRect(top.x - s * 1.6, top.y - s * 0.7, s * 3.2, s * 1.2);
  }
}

function drawField(ctx, cam, state) {
  const minY = Math.max(END_LINE_OWN - 2, cam.y + 1.5);
  const maxY = Math.min(END_LINE_OPP + 4, cam.y + 150);
  groundPoly(ctx, cam, [[-5, minY], [FIELD_WIDTH + 5, minY], [FIELD_WIDTH + 5, maxY], [-5, maxY]], "#1f5a2b");
  // Mowed stripes every 5 yards.
  for (let y = Math.floor(minY / 5) * 5; y < Math.min(maxY, END_LINE_OPP); y += 5) {
    const ya = Math.max(y, minY);
    const yb = Math.min(y + 5, END_LINE_OPP);
    if (yb <= ya) continue;
    const dark = Math.floor(y / 5) % 2 === 0;
    groundPoly(ctx, cam, [[0, ya], [FIELD_WIDTH, ya], [FIELD_WIDTH, yb], [0, yb]], dark ? "#2b7437" : "#318040");
  }
  if (state.weather && state.weather.kind === "snow") {
    groundPoly(ctx, cam, [[-5, minY], [FIELD_WIDTH + 5, minY], [FIELD_WIDTH + 5, maxY], [-5, maxY]], "rgba(235,240,248,0.32)");
  }
  // End zones
  for (const [a, b, label] of [[END_LINE_OWN, 0, "QB"], [GOAL_OPP, END_LINE_OPP, BRAND.endZone]]) {
    if (b < minY || a > maxY) continue;
    groundPoly(ctx, cam, [[0, Math.max(a, minY)], [FIELD_WIDTH, Math.max(a, minY)], [FIELD_WIDTH, b], [0, b]], "#1d3f6e");
    if (label === BRAND.endZone) groundText(ctx, cam, label, FIELD_WIDTH / 2, GOAL_OPP + 3.2, 5.5, 0, "rgba(255,255,255,0.85)");
  }
  // Every white line in one path and one fill. Hash marks fade out of sight
  // past ~70 yards, so they're culled there.
  const lineMax = Math.min(maxY, cam.y + 115);
  const hashMax = Math.min(maxY, cam.y + 70);
  ctx.beginPath();
  groundLine(ctx, cam, 0, minY, 0, Math.min(END_LINE_OPP, lineMax), null, 0.22, true);
  groundLine(ctx, cam, FIELD_WIDTH, minY, FIELD_WIDTH, Math.min(END_LINE_OPP, lineMax), null, 0.22, true);
  for (let y = 0; y <= 100; y += 5) {
    if (y < minY || y > lineMax) continue;
    groundLine(ctx, cam, 0, y, FIELD_WIDTH, y, null, y % 50 === 0 ? 0.2 : 0.12, true);
  }
  for (let y = Math.max(1, Math.ceil(minY)); y < Math.min(100, hashMax); y++) {
    if (y % 5 === 0) continue;
    groundLine(ctx, cam, HASH_LEFT - 0.33, y, HASH_LEFT + 0.33, y, null, 0.1, true);
    groundLine(ctx, cam, HASH_RIGHT - 0.33, y, HASH_RIGHT + 0.33, y, null, 0.1, true);
    groundLine(ctx, cam, 0.2, y, 0.9, y, null, 0.1, true);
    groundLine(ctx, cam, FIELD_WIDTH - 0.9, y, FIELD_WIDTH - 0.2, y, null, 0.1, true);
  }
  if (END_LINE_OPP <= lineMax) groundLine(ctx, cam, 0, END_LINE_OPP, FIELD_WIDTH, END_LINE_OPP, null, 0.2, true);
  ctx.fillStyle = "rgba(255,255,255,0.88)";
  ctx.fill();
  for (let y = 10; y < 100; y += 10) {
    if (y < minY || y > lineMax) continue;
    const n = String(y <= 50 ? y : 100 - y);
    groundText(ctx, cam, n, 12 - 0.6, y, 2.1, -Math.PI / 2, "rgba(255,255,255,0.88)");
    groundText(ctx, cam, n, FIELD_WIDTH - 12 + 0.6, y, 2.1, Math.PI / 2, "rgba(255,255,255,0.88)");
  }
  // Line of scrimmage and line to gain.
  const los = state.los;
  groundLine(ctx, cam, 0, los, FIELD_WIDTH, los, "rgba(80,150,255,0.95)", 0.22);
  const ltg = los + state.togo;
  if (ltg < GOAL_OPP) groundLine(ctx, cam, 0, ltg, FIELD_WIDTH, ltg, "rgba(255,214,0,0.95)", 0.22);
}

function figure(ctx, cam, p, colors, t, opts) {
  const fs = (opts && opts.figScale) || 1;
  const foot = P(cam, p.x, p.y, 0);
  const head = P(cam, p.x, p.y, 1.88 * fs);
  if (!foot || !head) return null;
  const s = foot.scale * fs;
  // Shadow
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.beginPath();
  ctx.ellipse(foot.x + s * 0.12, foot.y, s * 0.42, s * 0.16, 0, 0, Math.PI * 2);
  ctx.fill();
  const camAng = Math.atan2(cam.basis.f[1], cam.basis.f[0]);
  const rel = p.facing - camAng; // 0 = facing away from camera
  const broad = 0.5 + 0.22 * Math.abs(Math.cos(rel));
  const sp = Math.hypot(p.vx, p.vy);
  const stride = Math.min(1, sp / 7) * Math.sin(t * 13 + p.x);
  const h = foot.y - head.y;
  const hip = foot.y - h * 0.47;
  const shoulder = foot.y - h * 0.8;
  const w = s * broad;
  const down = p.down > 0;
  if (down) {
    // On the ground: a flattened body.
    ctx.fillStyle = colors.jersey;
    ctx.beginPath();
    ctx.ellipse(foot.x, foot.y - s * 0.15, s * 0.8, s * 0.22, 0, 0, Math.PI * 2);
    ctx.fill();
    return { head, foot, s };
  }
  // Legs
  ctx.strokeStyle = colors.pants;
  ctx.lineCap = "round";
  ctx.lineWidth = Math.max(1.5, s * 0.17);
  ctx.beginPath();
  ctx.moveTo(foot.x - w * 0.18, hip);
  ctx.lineTo(foot.x - w * 0.2 + stride * s * 0.25, foot.y - s * 0.04);
  ctx.moveTo(foot.x + w * 0.18, hip);
  ctx.lineTo(foot.x + w * 0.2 - stride * s * 0.25, foot.y - s * 0.04);
  ctx.stroke();
  // Torso
  ctx.fillStyle = colors.jersey;
  ctx.beginPath();
  ctx.roundRect(foot.x - w / 2, shoulder, w, hip - shoulder + s * 0.08, Math.max(1, s * 0.12));
  ctx.fill();
  ctx.fillStyle = colors.trim;
  ctx.fillRect(foot.x - w / 2, shoulder + (hip - shoulder) * 0.18, w, Math.max(1, s * 0.06));
  // Arms
  ctx.strokeStyle = colors.jersey;
  ctx.lineWidth = Math.max(1.2, s * 0.13);
  ctx.beginPath();
  const armSwing = stride * s * 0.2;
  ctx.moveTo(foot.x - w / 2, shoulder + s * 0.08);
  ctx.lineTo(foot.x - w / 2 - s * 0.06 + armSwing, hip - s * 0.05);
  ctx.moveTo(foot.x + w / 2, shoulder + s * 0.08);
  ctx.lineTo(foot.x + w / 2 + s * 0.06 - armSwing, hip - s * 0.05);
  ctx.stroke();
  // Number on the back when facing away
  if (s > 9 && p.num && Math.cos(rel) > 0.3) {
    ctx.fillStyle = colors.trim;
    ctx.font = `700 ${Math.round(s * 0.34)}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(p.num), foot.x, (shoulder + hip) / 2 + s * 0.04);
  }
  // Helmet with a facemask on the side he's looking.
  const hr = Math.max(2, s * 0.26);
  const hy = head.y + hr * 0.6;
  ctx.fillStyle = colors.helmet;
  ctx.beginPath();
  ctx.arc(head.x, hy, hr, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = colors.stripe;
  ctx.lineWidth = Math.max(1, hr * 0.28);
  ctx.beginPath();
  ctx.arc(head.x, hy, hr * 0.98, -Math.PI * 0.95, -Math.PI * 0.05);
  ctx.stroke();
  const fx = Math.sin(rel);
  const away = Math.cos(rel);
  if (away < 0.6) {
    ctx.strokeStyle = "rgba(40,40,40,0.85)";
    ctx.lineWidth = Math.max(1, hr * 0.22);
    ctx.beginPath();
    const cx = head.x - fx * hr * 0.55;
    ctx.arc(cx, hy + hr * 0.15, hr * 0.5, Math.PI * 0.1, Math.PI * 0.9);
    ctx.stroke();
  }
  if (opts && opts.highlight) {
    ctx.strokeStyle = opts.highlight;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(foot.x, foot.y, s * 0.75, s * 0.3, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  return { head: { x: head.x, y: head.y - hr * 0.4 }, foot, s };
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

export function render(ctx, cam, state, view, W, H, now) {
  updateBasis(cam, W, H);
  drawStadium(ctx, cam, W, H, now, view.crowd ?? 900);
  drawField(ctx, cam, state);
  const presnap = state.phase === "presnap";
  const aids = view.aids;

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

  // Players and ball, far to near.
  const all = [...state.defense, ...state.offense].map((p) => ({ p, d: P(cam, p.x, p.y) }));
  all.sort((a, b) => (b.d ? b.d.depth : 0) - (a.d ? a.d.depth : 0));
  const heads = new Map();
  const sight = new Map();
  for (const { p, d } of all) {
    if (!d) continue;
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
        if (f > 0.02) ghostFigure(ctx, cam, p, m, f * 0.45, now, view.figScale);
        continue;
      }
      alpha = sv >= 1 ? 1 : p.side === "O" ? Math.max(0.55, sv) : 0.3 + sv;
    }
    if (alpha < 1) ctx.globalAlpha = alpha;
    const res = figure(ctx, cam, p, p.side === "O" ? OFF : DEF, now, { highlight: hl, figScale: view.figScale });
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
  drawWeather(ctx, state.weather, W, H, now);
  drawPressure(ctx, cam, state, W, H);
}

const FLAKES = Array.from({ length: 220 }, (_, i) => ({ a: (i * 0.618034) % 1, b: (i * 0.41421356) % 1, s: 0.6 + ((i * 7) % 10) / 10 }));

// Grouped by color in chunks so a shorter prefix is still an even spread.
const CROWD = [];
for (let i = 0; i < CROWD_RAW.length; i += 150) CROWD.push(...CROWD_RAW.slice(i, i + 150).sort((a, b) => (a.hue < b.hue ? -1 : 1)));

// Rain streaks or snowflakes in screen space; the wind leans them.
function drawWeather(ctx, w, W, H, t) {
  if (!w || (w.kind !== "rain" && w.kind !== "snow")) return;
  const lean = Math.max(-1, Math.min(1, (w.wind ? w.wind.x : 0) / 6));
  ctx.save();
  if (w.kind === "rain") {
    ctx.strokeStyle = "rgba(200,215,235,0.35)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const f of FLAKES) {
      const x = ((f.a * W + t * 60 * lean * f.s) % W + W) % W;
      const y = ((f.b * H + t * 900 * f.s) % H + H) % H;
      ctx.moveTo(x, y);
      ctx.lineTo(x + lean * 6, y + 16 * f.s);
    }
    ctx.stroke();
    ctx.fillStyle = "rgba(20,30,50,0.12)";
    ctx.fillRect(0, 0, W, H);
  } else {
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    for (const f of FLAKES) {
      const x = ((f.a * W + t * 40 * lean * f.s + Math.sin(t + f.b * 9) * 12) % W + W) % W;
      const y = ((f.b * H + t * 60 * f.s) % H + H) % H;
      ctx.beginPath();
      ctx.arc(x, y, 1.2 * f.s + 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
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
    x = holder.x + Math.cos(holder.facing) * 0.25;
    y = holder.y + Math.sin(holder.facing) * 0.25;
    z = 1.3;
  }
  if (b.state === "dead" && state.result && state.result.kind !== "incomplete") return;
  const g = P(cam, x, y, 0);
  const p = P(cam, x, y, Math.max(0.1, z));
  if (!g || !p) return;
  if (b.state === "air") {
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.beginPath();
    ctx.ellipse(g.x, g.y, Math.max(2, p.scale * 0.2), Math.max(1, p.scale * 0.08), 0, 0, Math.PI * 2);
    ctx.fill();
  }
  const r = Math.max(2.5, p.scale * 0.16);
  let ang = 0;
  if (b.state === "air") {
    const ahead = P(cam, b.target.x, b.target.y, 1);
    if (ahead) ang = Math.atan2(ahead.y - p.y, ahead.x - p.x);
  }
  ctx.fillStyle = "#7a3f17";
  ctx.beginPath();
  ctx.ellipse(p.x, p.y, r * 1.6, r, ang, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.85)";
  ctx.lineWidth = Math.max(0.8, r * 0.25);
  ctx.beginPath();
  ctx.moveTo(p.x - Math.cos(ang) * r * 0.6, p.y - Math.sin(ang) * r * 0.6);
  ctx.lineTo(p.x + Math.cos(ang) * r * 0.6, p.y + Math.sin(ang) * r * 0.6);
  ctx.stroke();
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
