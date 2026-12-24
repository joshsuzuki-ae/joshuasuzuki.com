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

export function paintField(ctx, vp, los, togo) {
  const { W, H, cam } = vp;
  const yMin = Math.max(END_BACK, vp.yMin + cam);
  const yMax = Math.min(END_FAR, vp.yMax + cam);
  ctx.fillStyle = "#0b141d";
  ctx.fillRect(0, 0, W, H);

  const left = screenX(vp, 0);
  const right = screenX(vp, FIELD_WIDTH);
  const top = screenY(vp, yMax);
  const bottom = screenY(vp, yMin);

  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, right - left, bottom - top);
  ctx.clip();

  const first = Math.floor(yMin / 5) * 5;
  for (let y = first; y < yMax; y += 5) {
    ctx.fillStyle = y >= GOAL_OPP || y < 0 ? "#16354d" : Math.floor(y / 5) % 2 === 0 ? "#1f4e2a" : "#245830";
    const a = screenY(vp, y + 5);
    ctx.fillRect(left, a, right - left, screenY(vp, y) - a + 0.6);
  }

  for (let y = Math.max(0, first); y <= Math.min(100, yMax); y += 5) {
    const goal = y === 0 || y === 100;
    const ten = y % 10 === 0;
    ctx.strokeStyle = goal ? "rgba(255,255,255,0.88)" : ten ? "rgba(255,255,255,0.34)" : "rgba(255,255,255,0.18)";
    ctx.lineWidth = goal ? 3 : ten ? 1.5 : 1;
    line(ctx, left, screenY(vp, y), right, screenY(vp, y));
  }

  ctx.strokeStyle = "rgba(255,255,255,0.28)";
  ctx.lineWidth = 1;
  const tick = Math.max(3, vp.scale * 0.42);
  for (let y = Math.max(1, Math.ceil(yMin)); y < Math.min(100, yMax); y += 1) {
    if (y % 5 === 0) continue;
    for (const hx of [HASH_LEFT, HASH_RIGHT]) line(ctx, screenX(vp, hx) - tick * 0.5, screenY(vp, y), screenX(vp, hx) + tick * 0.5, screenY(vp, y));
  }

  ctx.fillStyle = "rgba(255,255,255,0.22)";
  ctx.font = `800 ${Math.max(11, Math.round(vp.scale * 1.15))}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let y = 10; y <= 90; y += 10) {
    if (y < yMin - 2 || y > yMax + 2) continue;
    const label = String(y <= 50 ? y : 100 - y);
    ctx.fillText(label, screenX(vp, NUMBERS_LEFT), screenY(vp, y));
    ctx.fillText(label, screenX(vp, NUMBERS_RIGHT), screenY(vp, y));
  }

  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.setLineDash([4, 6]);
  for (const hx of [HASH_LEFT, HASH_RIGHT]) line(ctx, screenX(vp, hx), top, screenX(vp, hx), bottom);
  ctx.setLineDash([]);

  const toGain = Math.min(GOAL_OPP, los + togo);
  const showGain = toGain > yMin && toGain < yMax;
  if (showGain) {
    ctx.strokeStyle = "rgba(250, 204, 21, 0.85)";
    ctx.lineWidth = 2.6;
    line(ctx, left, screenY(vp, toGain), right, screenY(vp, toGain));
  }

  const losY = screenY(vp, los);
  ctx.fillStyle = "rgba(59, 158, 255, 0.08)";
  ctx.fillRect(left, losY, right - left, screenY(vp, los - LOS_BAND) - losY);
  ctx.strokeStyle = "#3b9eff";
  ctx.lineWidth = 3;
  line(ctx, left, losY, right, losY);

  ctx.font = "800 10px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "bottom";
  ctx.fillStyle = "#60b2ff";
  ctx.fillText("LOS", left + 6, losY - 3);
  if (showGain) {
    ctx.fillStyle = "#fde047";
    ctx.fillText(toGain >= GOAL_OPP ? "GOAL" : "1ST", left + 6, screenY(vp, toGain) - 3);
  }
  ctx.restore();

  ctx.strokeStyle = "rgba(255,255,255,0.72)";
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
