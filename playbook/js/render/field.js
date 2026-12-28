// The grass, lines and numbers that are in view.
import { FIELD_WIDTH, HASH_LEFT, HASH_RIGHT, NUMBERS_LEFT, NUMBERS_RIGHT, GOAL_OPP } from "../../../qb/js/sim/field.js";
import { LOS_BAND } from "../sim/nfl-rules.js";
import { MAX_DX, MAX_DY, MIN_DX, MIN_DY } from "../app/grid.js";
import { screenX, screenY } from "./viewport.js";

export const FONT = '"Barlow Condensed", "Barlow Condensed Fallback", "Arial Narrow", sans-serif';
export const INK = "#0b0d11";
export const PAPER = "#f4f5f6";
export const ACCENT = "#ffd400";
// The colors of the two sides when no situation names them.
export const LAB_TEAMS = { offense: "#1d4f9c", offenseTrim: "#f4f5f6", defense: "#b3262e", defenseTrim: "#f4f5f6", defenseInk: "#ffffff", offenseInk: "#ffffff" };

function line(ctx, x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

// Flat colors for the mown stripes. A gradient over the whole field costs too
// much each time the view follows the ball, so the late sun is mixed in here:
// warmer and lighter downfield of the line, deeper behind it.
const turf = new Map();
function turfAt(y, los) {
  const light = Math.max(-6, Math.min(6, Math.round((y + 2.5 - los - 8) / 4)));
  const key = light * 2 + ((y / 5) % 2);
  let color = turf.get(key);
  if (!color) {
    const [r, g, b] = (y / 5) % 2 === 0 ? [44, 90, 49] : [49, 98, 54];
    const k = 0.94 + light * 0.018;
    const warm = Math.max(0, light) * 0.8;
    color = `rgb(${Math.round(r * k + warm)}, ${Math.round(g * k + warm * 0.4)}, ${Math.round(b * k)})`;
    turf.set(key, color);
  }
  return color;
}

const END_BACK = -10;
const END_FAR = 110;
const APRON = "#1b3320";

function endZone(ctx, vp, from, to, color, trim) {
  const left = screenX(vp, 0);
  const w = FIELD_WIDTH * vp.scale;
  const top = screenY(vp, to);
  const h = (to - from) * vp.scale;
  ctx.fillStyle = color;
  ctx.fillRect(left, top, w, h);
  // Held down so the players in it still read first.
  ctx.fillStyle = "rgba(8, 14, 10, 0.5)";
  ctx.fillRect(left, top, w, h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, w, h);
  ctx.clip();
  ctx.globalAlpha = 0.1;
  ctx.strokeStyle = trim;
  ctx.lineWidth = Math.max(2, vp.scale * 0.5);
  ctx.beginPath();
  for (let x = left - h; x < left + w; x += vp.scale * 3) {
    ctx.moveTo(x, top + h);
    ctx.lineTo(x + h, top);
  }
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = "rgba(244, 245, 246, 0.16)";
  ctx.font = `800 ${Math.round(vp.scale * 4.6)}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("E N D   Z O N E", left + w / 2, top + h / 2);
}

// A small slab on the edge of the field naming a line.
function lineTag(ctx, text, x, y, color, outside) {
  ctx.font = `800 12px ${FONT}`;
  const w = ctx.measureText(text).width + 10;
  const bx = outside ? x - w - 6 : x + 4;
  const by = outside ? y - 8 : y - 20;
  ctx.fillStyle = color;
  ctx.fillRect(bx, by, w, 16);
  ctx.fillStyle = INK;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, bx + w / 2, by + 8.5);
}

export function paintField(ctx, vp, los, togo, teams = LAB_TEAMS) {
  const { W, H, cam, scale } = vp;
  const yMin = Math.max(END_BACK, vp.yMin + cam - vp.oy / scale);
  const yMax = Math.min(END_FAR, vp.yMax + cam + vp.oy / scale);
  ctx.fillStyle = APRON;
  ctx.fillRect(0, 0, W, H);

  const left = screenX(vp, 0);
  const right = screenX(vp, FIELD_WIDTH);
  const top = screenY(vp, yMax);
  const bottom = screenY(vp, yMin);
  const w = right - left;

  // The white border around the field, and the team areas beyond it.
  const border = Math.max(2, Math.min(8, scale * 0.4));
  const farTop = yMax === END_FAR ? top - border : 0;
  const farBottom = yMin === END_BACK ? bottom + border : H;
  ctx.fillStyle = "rgba(226, 230, 222, 0.55)";
  ctx.fillRect(left - border, farTop, w + border * 2, farBottom - farTop);
  if (left > 60) {
    const a = Math.max(0, screenY(vp, 75));
    const b = Math.min(H, screenY(vp, 25));
    const gap = border + scale * 2;
    if (b > a) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.16)";
      ctx.fillRect(0, a, Math.max(0, left - gap), b - a);
      ctx.fillRect(right + gap, a, Math.max(0, W - right - gap), b - a);
      ctx.fillStyle = teams.offense;
      ctx.globalAlpha = 0.55;
      ctx.fillRect(left - gap - 5, a, 5, b - a);
      ctx.fillStyle = teams.defense;
      ctx.fillRect(right + gap, a, 5, b - a);
      ctx.globalAlpha = 1;
    }
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, w, bottom - top);
  ctx.clip();

  const first = Math.floor(yMin / 5) * 5;
  for (let y = Math.max(0, first); y < Math.min(GOAL_OPP, yMax); y += 5) {
    ctx.fillStyle = turfAt(y, los);
    const a = screenY(vp, y + 5);
    ctx.fillRect(left, a, w, screenY(vp, y) - a + 0.6);
  }
  if (yMax > GOAL_OPP) endZone(ctx, vp, GOAL_OPP, END_FAR, teams.endZone || teams.defense, teams.endTrim || teams.defenseTrim);
  if (yMin < 0) endZone(ctx, vp, END_BACK, 0, teams.offense, teams.offenseTrim);

  for (let y = Math.max(0, first); y <= Math.min(100, yMax); y += 5) {
    const goal = y === 0 || y === 100;
    const ten = y % 10 === 0;
    ctx.strokeStyle = goal ? "rgba(240,240,232,0.85)" : ten ? "rgba(240,240,232,0.3)" : "rgba(240,240,232,0.17)";
    ctx.lineWidth = goal ? 3 : ten ? 1.5 : 1;
    line(ctx, left, screenY(vp, y), right, screenY(vp, y));
  }

  ctx.strokeStyle = "rgba(240,240,232,0.24)";
  ctx.lineWidth = 1;
  const tick = Math.max(3, scale * 0.6);
  const inset = scale * 0.35;
  ctx.beginPath();
  for (let y = Math.max(1, Math.ceil(yMin)); y < Math.min(100, yMax); y += 1) {
    if (y % 5 === 0) continue;
    const sy = screenY(vp, y);
    for (const x of [screenX(vp, HASH_LEFT) - tick / 2, screenX(vp, HASH_RIGHT) - tick / 2, left + inset, right - inset - tick]) {
      ctx.moveTo(x, sy);
      ctx.lineTo(x + tick, sy);
    }
  }
  ctx.stroke();

  ctx.fillStyle = "rgba(240,240,232,0.16)";
  ctx.font = `800 ${Math.max(12, Math.round(scale * 1.7))}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let y = 10; y <= 90; y += 10) {
    if (y < yMin - 2 || y > yMax + 2) continue;
    const label = String(y <= 50 ? y : 100 - y);
    ctx.fillText(label, screenX(vp, NUMBERS_LEFT), screenY(vp, y));
    ctx.fillText(label, screenX(vp, NUMBERS_RIGHT), screenY(vp, y));
  }

  const toGain = Math.min(GOAL_OPP, los + togo);
  const showGain = toGain > yMin && toGain < yMax;
  if (showGain) {
    ctx.strokeStyle = "rgba(255, 212, 0, 0.62)";
    ctx.lineWidth = 2.5;
    line(ctx, left, screenY(vp, toGain), right, screenY(vp, toGain));
  }

  const losY = screenY(vp, los);
  ctx.fillStyle = "rgba(70, 150, 255, 0.1)";
  ctx.fillRect(left, losY, w, screenY(vp, los - LOS_BAND) - losY);
  ctx.strokeStyle = "rgba(74, 154, 255, 0.85)";
  ctx.lineWidth = 2.5;
  line(ctx, left, losY, right, losY);
  ctx.restore();

  const outside = left >= 48;
  if (los > yMin && los < yMax) lineTag(ctx, "LOS", left, losY, "#6fb0ff", outside);
  if (showGain && losY - screenY(vp, toGain) > 18) lineTag(ctx, toGain >= GOAL_OPP ? "GOAL" : "1ST", left, screenY(vp, toGain), ACCENT, outside);
}

// One dot for every spot a player can stand on, shown while one is being moved.
export function paintDots(ctx, vp, ballX, los) {
  const r = Math.max(0.9, vp.scale * 0.085);
  for (const ahead of [false, true]) {
    ctx.fillStyle = ahead ? "rgba(255, 90, 79, 0.6)" : "rgba(255, 255, 255, 0.42)";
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
