// The grass, lines and numbers that are in view.
import { FIELD_WIDTH, HASH_LEFT, HASH_RIGHT, NUMBERS_LEFT, NUMBERS_RIGHT, GOAL_OPP } from "../../../qb/js/sim/field.js";
import { LOS_BAND } from "../sim/nfl-rules.js";
import { MAX_DX, MAX_DY, MIN_DX, MIN_DY } from "../app/grid.js";
import { screenX, screenY } from "./viewport.js";

function line(ctx, x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

const END_BACK = -10;
const END_FAR = 110;

const FACE = '"Barlow Condensed", "Arial Narrow", system-ui, sans-serif';
const TURF = ["#2a5a2c", "#306331"];
const END_ZONE = "#163f7d";

// Light across the field changes only from side to side, so each shaded color
// is drawn once as a strip one pixel tall and stretched down the field.
const strips = new Map();
function strip(w, color, from, to, stops) {
  const key = `${Math.round(w)}|${color}|${Math.round(from)}|${Math.round(to)}`;
  let c = strips.get(key);
  if (c) return c;
  if (strips.size > 16) strips.clear();
  c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = 1;
  const g = c.getContext("2d", { alpha: false });
  const grad = g.createLinearGradient?.(from, 0, to, 0);
  if (!grad?.addColorStop) return null;
  g.fillStyle = color;
  g.fillRect(0, 0, c.width, 1);
  for (const [at, tone] of stops) grad.addColorStop(at, tone);
  g.fillStyle = grad;
  g.fillRect(0, 0, c.width, 1);
  strips.set(key, c);
  return c;
}

function band(ctx, c, color, x, y, w, h) {
  if (w <= 0 || h <= 0) return;
  if (c) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(c, x, y, w, h);
    ctx.imageSmoothingEnabled = true;
  } else {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  }
}

const EDGE = [[0, "rgba(7,9,12,0.9)"], [1, "rgba(7,9,12,0.1)"]];
const LIGHTS = [[0, "rgba(0,0,0,0.22)"], [0.5, "rgba(255,250,220,0.05)"], [1, "rgba(0,0,0,0.22)"]];
const APRON = "#1a3620";

// The apron and the benches beside the field.
function paintSidelines(ctx, vp, left, right, top, bottom) {
  const { W, scale } = vp;
  const apron = Math.max(3, scale * 1.2);
  const lw = left - apron;
  const rw = W - right - apron;
  ctx.fillStyle = "#3c5441";
  ctx.fillRect(left - apron, top, apron, bottom - top);
  ctx.fillRect(right, top, apron, bottom - top);
  if (left < 40) {
    ctx.fillStyle = APRON;
    ctx.fillRect(0, top, Math.max(0, lw), bottom - top);
    ctx.fillRect(right + apron, top, Math.max(0, rw), bottom - top);
    return;
  }
  const bench = Math.max(4, scale * 0.5);
  const y0 = screenY(vp, 70);
  const y1 = screenY(vp, 30);
  const gap = apron + scale * 2.5;
  band(ctx, strip(lw, APRON, 0, left, EDGE), APRON, 0, top, lw, bottom - top);
  band(ctx, strip(rw, APRON, rw, -apron, EDGE), APRON, right + apron, top, rw, bottom - top);
  for (const [x, color] of [[left - gap - bench, "rgba(31, 95, 191, 0.4)"], [right + gap, "rgba(194, 65, 12, 0.38)"]]) {
    ctx.fillStyle = "rgba(0, 0, 0, 0.18)";
    ctx.fillRect(x - scale * 0.8, y0, bench + scale * 1.6, y1 - y0);
    ctx.fillStyle = color;
    for (let y = y0 + scale * 3; y < y1 - scale * 8; y += scale * 10) ctx.fillRect(x, y, bench, scale * 6);
  }
}

export function paintField(ctx, vp, los, togo) {
  const { W, H, cam } = vp;
  const yMin = Math.max(END_BACK, vp.yMin + cam);
  const yMax = Math.min(END_FAR, vp.yMax + cam);
  const left = screenX(vp, 0);
  const right = screenX(vp, FIELD_WIDTH);
  const top = screenY(vp, yMax);
  const bottom = screenY(vp, yMin);
  ctx.fillStyle = "#0c1016";
  if (top > 0) ctx.fillRect(0, 0, W, top + 1);
  if (bottom < H) ctx.fillRect(0, bottom - 1, W, H - bottom + 1);
  paintSidelines(ctx, vp, left, right, top, bottom);

  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, right - left, bottom - top);
  ctx.clip();

  // Broad light across the middle and darker edges, as under stadium lights.
  const fw = right - left;
  const lit = [TURF[0], TURF[1], END_ZONE].map((color) => strip(fw, color, 0, fw, LIGHTS));
  const first = Math.floor(yMin / 5) * 5;
  for (let y = first; y < yMax; y += 5) {
    const k = y >= GOAL_OPP || y < 0 ? 2 : Math.floor(y / 5) % 2 === 0 ? 0 : 1;
    const a = screenY(vp, y + 5);
    band(ctx, lit[k], k === 2 ? END_ZONE : TURF[k], left, a, fw, screenY(vp, y) - a + 0.6);
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const y of [105, -5]) {
    if (y < yMin - 5 || y > yMax + 5) continue;
    ctx.fillStyle = "rgba(244, 245, 246, 0.28)";
    ctx.font = `700 ${Math.round(vp.scale * 6)}px ${FACE}`;
    ctx.fillText("PLAYBOOK", screenX(vp, FIELD_WIDTH / 2), screenY(vp, y));
  }

  for (let y = Math.max(0, first); y <= Math.min(100, yMax); y += 5) {
    const goal = y === 0 || y === 100;
    const ten = y % 10 === 0;
    ctx.strokeStyle = goal ? "rgba(255,255,255,0.9)" : ten ? "rgba(255,255,255,0.42)" : "rgba(255,255,255,0.24)";
    ctx.lineWidth = goal ? 3 : ten ? 1.5 : 1;
    line(ctx, left, screenY(vp, y), right, screenY(vp, y));
  }

  ctx.strokeStyle = "rgba(255,255,255,0.36)";
  ctx.lineWidth = 1;
  const tick = Math.max(3, vp.scale * 0.5);
  ctx.beginPath();
  for (let y = Math.max(1, Math.ceil(yMin)); y < Math.min(100, yMax); y += 1) {
    if (y % 5 === 0) continue;
    const sy = screenY(vp, y);
    for (const hx of [HASH_LEFT, HASH_RIGHT, 0.6, FIELD_WIDTH - 0.6]) {
      ctx.moveTo(screenX(vp, hx) - tick * 0.5, sy);
      ctx.lineTo(screenX(vp, hx) + tick * 0.5, sy);
    }
  }
  ctx.stroke();

  // Block numerals facing the sidelines, one digit on each side of the yard line.
  const size = Math.max(12, Math.round(vp.scale * 2.2));
  const gap = Math.max(3, size * 0.14);
  ctx.fillStyle = "rgba(255,255,255,0.34)";
  ctx.font = `700 ${size}px ${FACE}`;
  for (let y = 10; y <= 90; y += 10) {
    if (y < yMin - 2 || y > yMax + 2) continue;
    const label = String(y <= 50 ? y : 100 - y);
    for (const [x, turn] of [[NUMBERS_LEFT, 1], [NUMBERS_RIGHT, -1]]) {
      ctx.save();
      ctx.translate(Math.round(screenX(vp, x)), Math.round(screenY(vp, y)));
      ctx.rotate((turn * Math.PI) / 2);
      ctx.textAlign = "right";
      ctx.fillText(label[0], -gap, 0);
      ctx.textAlign = "left";
      ctx.fillText(label[1], gap, 0);
      ctx.restore();
    }
  }

  const toGain = Math.min(GOAL_OPP, los + togo);
  const showGain = toGain > yMin && toGain < yMax;
  if (showGain) {
    ctx.strokeStyle = "rgba(255, 212, 0, 0.8)";
    ctx.lineWidth = 2.4;
    line(ctx, left, screenY(vp, toGain), right, screenY(vp, toGain));
  }

  const losY = screenY(vp, los);
  ctx.fillStyle = "rgba(76, 160, 255, 0.1)";
  ctx.fillRect(left, losY, right - left, screenY(vp, los - LOS_BAND) - losY);
  ctx.strokeStyle = "#4ca0ff";
  ctx.lineWidth = 3;
  line(ctx, left, losY, right, losY);

  ctx.font = `700 12px ${FACE}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const mark = (text, y, color) => {
    const w = ctx.measureText(text).width + 8;
    ctx.fillStyle = color;
    ctx.fillRect(left + 4, y - 15, w, 13);
    ctx.fillStyle = "#07090c";
    ctx.fillText(text, left + 8, y - 8);
  };
  mark("LINE", losY, "#4ca0ff");
  if (showGain) mark("1ST DOWN", screenY(vp, toGain), "#ffd400");
  ctx.restore();

  ctx.strokeStyle = "rgba(255,255,255,0.8)";
  ctx.lineWidth = 2;
  line(ctx, left, top, left, bottom);
  line(ctx, right, top, right, bottom);
  if (yMin === END_BACK) line(ctx, left, bottom, right, bottom);
  if (yMax === END_FAR) line(ctx, left, top, right, top);
}

// One dot for every spot a player can stand on, shown while one is being moved.
export function paintDots(ctx, vp, ballX, los) {
  const r = Math.max(0.9, vp.scale * 0.085);
  for (const ahead of [false, true]) {
    ctx.fillStyle = ahead ? "rgba(248, 113, 113, 0.55)" : "rgba(255, 255, 255, 0.42)";
    ctx.beginPath();
    for (let dy = MIN_DY; dy <= MAX_DY; dy++) {
      if (dy > 0 !== ahead) continue;
      for (let dx = MIN_DX; dx <= MAX_DX; dx++) {
        const x = screenX(vp, ballX + dx);
        const y = screenY(vp, los + dy);
        const size = dx % 5 === 0 ? r * 1.5 : r;
        ctx.moveTo(x + size, y);
        ctx.arc(x, y, size, 0, Math.PI * 2);
      }
    }
    ctx.fill();
  }
}
