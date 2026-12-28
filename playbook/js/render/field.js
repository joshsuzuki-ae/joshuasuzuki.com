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

// A gradient where the canvas can make one.
function shade(ctx, x0, y0, x1, y1, stops, flat) {
  const g = ctx.createLinearGradient?.(x0, y0, x1, y1);
  if (!g?.addColorStop) return flat;
  for (const [at, color] of stops) g.addColorStop(at, color);
  return g;
}

// The apron and the benches beside the field.
function paintSidelines(ctx, vp, left, right, top, bottom) {
  const { W, scale } = vp;
  ctx.fillStyle = "#1a3620";
  ctx.fillRect(0, top, W, bottom - top);
  const apron = Math.max(3, scale * 1.2);
  ctx.fillStyle = "rgba(244, 245, 246, 0.16)";
  ctx.fillRect(left - apron, top, apron, bottom - top);
  ctx.fillRect(right, top, apron, bottom - top);
  if (left < 40) return;
  const bench = Math.max(4, scale * 0.5);
  const y0 = screenY(vp, 70);
  const y1 = screenY(vp, 30);
  const gap = apron + scale * 2.5;
  for (const [x, color] of [[left - gap - bench, "rgba(31, 95, 191, 0.55)"], [right + gap, "rgba(194, 65, 12, 0.5)"]]) {
    ctx.fillStyle = "rgba(0, 0, 0, 0.22)";
    ctx.fillRect(x - scale * 0.8, y0, bench + scale * 1.6, y1 - y0);
    ctx.fillStyle = color;
    for (let y = y0 + scale * 3; y < y1 - scale * 8; y += scale * 10) ctx.fillRect(x, y, bench, scale * 6);
  }
  ctx.fillStyle = shade(ctx, 0, 0, left, 0, [[0, "rgba(7,9,12,0.9)"], [1, "rgba(7,9,12,0.1)"]], "rgba(7,9,12,0.4)");
  ctx.fillRect(0, top, left - apron, bottom - top);
  ctx.fillStyle = shade(ctx, W, 0, right, 0, [[0, "rgba(7,9,12,0.9)"], [1, "rgba(7,9,12,0.1)"]], "rgba(7,9,12,0.4)");
  ctx.fillRect(right + apron, top, W - right - apron, bottom - top);
}

export function paintField(ctx, vp, los, togo) {
  const { W, H, cam } = vp;
  const yMin = Math.max(END_BACK, vp.yMin + cam);
  const yMax = Math.min(END_FAR, vp.yMax + cam);
  ctx.fillStyle = "#0c1016";
  ctx.fillRect(0, 0, W, H);

  const left = screenX(vp, 0);
  const right = screenX(vp, FIELD_WIDTH);
  const top = screenY(vp, yMax);
  const bottom = screenY(vp, yMin);
  paintSidelines(ctx, vp, left, right, top, bottom);

  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, right - left, bottom - top);
  ctx.clip();

  const first = Math.floor(yMin / 5) * 5;
  for (let y = first; y < yMax; y += 5) {
    ctx.fillStyle = y >= GOAL_OPP || y < 0 ? END_ZONE : TURF[Math.floor(y / 5) % 2 === 0 ? 0 : 1];
    const a = screenY(vp, y + 5);
    ctx.fillRect(left, a, right - left, screenY(vp, y) - a + 0.6);
  }
  // Broad light across the middle and darker edges, as under stadium lights.
  ctx.fillStyle = shade(ctx, left, 0, right, 0, [[0, "rgba(0,0,0,0.22)"], [0.5, "rgba(255,250,220,0.05)"], [1, "rgba(0,0,0,0.22)"]], "rgba(0,0,0,0)");
  ctx.fillRect(left, top, right - left, bottom - top);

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

  // Block numerals facing the sidelines, as on a real field.
  ctx.fillStyle = "rgba(255,255,255,0.3)";
  ctx.font = `700 ${Math.max(12, Math.round(vp.scale * 2))}px ${FACE}`;
  for (let y = 10; y <= 90; y += 10) {
    if (y < yMin - 2 || y > yMax + 2) continue;
    const label = String(y <= 50 ? y : 100 - y);
    for (const [x, turn] of [[NUMBERS_LEFT, 1], [NUMBERS_RIGHT, -1]]) {
      ctx.save();
      ctx.translate(screenX(vp, x), screenY(vp, y));
      ctx.rotate((turn * Math.PI) / 2);
      ctx.fillText(label, 0, 0);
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
