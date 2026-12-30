import * as THREE from "./vendor/three.module.min.js";
import { FIELD_WIDTH, CENTER_X } from "../sim/field.js";
import { DIM, solve } from "./rig.js";
import { dressOf } from "./looks.js";
import { sidelinePeople, cheering, chainSpots, BENCHES, CHAINS, CHEER, TEAM_AREA } from "./sideline.js";
import { clothAt } from "./atmosphere.js";
import { SHADOW_LAYER } from "./skinned.js";
import { tileNoise } from "./field-paint.js";
import { boardContent, paintScreen } from "./scoreboard.js";

// Sideline sticks and down marker dimensions (field yards): 10-foot poles
// that clear the sideline players, high-contrast targets and flip-box
// numerals readable from the pocket on either sideline, kept on across all
// quality rungs even when the sideline crowd hides.
export const STICKS = Object.freeze({ pole: 3.25, target: [0.78, 0.92], box: [0.92, 0.98], alwaysOn: true, bothSidelines: true });

// Everything around the field: the sky, the multi-tier bowl with concrete
// aisles, recessed tunnels/vomitories, padded field wall, club suites, LED
// ribbon board, sideline press box, end-zone videoboards, physical corner
// light towers, goalposts, pylons, live sidelines (clustered coaches,
// players, benches and chain crew) and what the wind moves.
// Built once in code (no external assets, no real stadium/team marks);
// recolored when the teams, down/distance, or light change. It is drawn as
// three meshes: what stands still, the two sidelines, and what of it all
// throws a shadow (a fourth, the lamps' glare, once they are lit).

function mixHex(hexA, hexB, t) {
  const a = parseInt(String(hexA).replace("#", ""), 16);
  const b = parseInt(String(hexB).replace("#", ""), 16);
  const r = Math.round(((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t);
  const g = Math.round(((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t);
  const bl = Math.round((a & 255) * (1 - t) + (b & 255) * t);
  return `#${((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1)}`;
}

function luma(hex) {
  const n = parseInt(String(hex).replace("#", ""), 16);
  return (((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114) / 255;
}

function shadeHex(hex, factor) {
  const n = parseInt(String(hex).replace("#", ""), 16);
  const c = (v) => Math.max(0, Math.min(255, Math.round(v * factor)));
  return `rgb(${c((n >> 16) & 255)},${c((n >> 8) & 255)},${c(n & 255)})`;
}

// Smooth Gaussian glow disc that falls all the way to exact zero before the
// sprite edge so night light halos never show a circular cutoff ring.
function smoothHalo(size, power = 4.2) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  const img = g.createImageData(size, size);
  const half = size / 2;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const r = Math.hypot((x + 0.5 - half) / half, (y + 0.5 - half) / half);
      const win = r >= 1 ? 0 : (1 - r * r) ** 2;
      const a = Math.max(0, Math.min(255, Math.round(255 * Math.exp(-r * r * power) * win)));
      const o = (y * size + x) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
      img.data[o + 3] = a;
    }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Points around a rounded rectangle centered on the field, evenly spaced,
// with outward normals and the distance along the path.
function bowlPath(hw, hl, rad, n) {
  const sx = hw - rad;
  const sy = hl - rad;
  const arc = (Math.PI * rad) / 2;
  const legs = [2 * sy, arc, 2 * sx, arc, 2 * sy, arc, 2 * sx, arc];
  const per = legs.reduce((a, b) => a + b, 0);
  const out = [];
  for (let i = 0; i <= n; i++) {
    let d = ((i % n) / n) * per;
    let k = 0;
    while (d > legs[k] && k < legs.length - 1) {
      d -= legs[k];
      k++;
    }
    const a = d / rad;
    let x;
    let y;
    let nx;
    let ny;
    if (k === 0) [x, y, nx, ny] = [hw, -sy + d, 1, 0];
    else if (k === 1) [x, y, nx, ny] = [sx + Math.cos(a) * rad, sy + Math.sin(a) * rad, Math.cos(a), Math.sin(a)];
    else if (k === 2) [x, y, nx, ny] = [sx - d, hl, 0, 1];
    else if (k === 3) [x, y, nx, ny] = [-sx - Math.sin(a) * rad, sy + Math.cos(a) * rad, -Math.sin(a), Math.cos(a)];
    else if (k === 4) [x, y, nx, ny] = [-hw, sy - d, -1, 0];
    else if (k === 5) [x, y, nx, ny] = [-sx - Math.cos(a) * rad, -sy - Math.sin(a) * rad, -Math.cos(a), -Math.sin(a)];
    else if (k === 6) [x, y, nx, ny] = [-sx + d, -hl, 0, -1];
    else [x, y, nx, ny] = [sx + Math.sin(a) * rad, -sy - Math.cos(a) * rad, Math.sin(a), -Math.cos(a)];
    out.push({ x: CENTER_X + x, y: 50 + y, nx, ny, u: (i / n) * per });
  }
  out.per = per;
  return out;
}

// Interpolated point and outward normal at fraction `frac` (0..1) around `path`.
function pathAt(path, frac) {
  const n = path.length - 1;
  const f = ((frac % 1) + 1) % 1;
  const idx = f * n;
  const i0 = Math.floor(idx) % n;
  const i1 = (i0 + 1) % n;
  const t = idx - Math.floor(idx);
  const a = path[i0];
  const b = path[i1];
  const nx = a.nx + (b.nx - a.nx) * t;
  const ny = a.ny + (b.ny - a.ny) * t;
  const l = Math.hypot(nx, ny) || 1;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, nx: nx / l, ny: ny / l };
}

// Builds a continuous ring mesh along `path`. Because `bowlPath` runs
// counter-clockwise, UV u runs from (per - p.u) / tile so text and graphics
// read left-to-right when viewed from inside the stadium.
function band(path, d0, h0, d1, h1, tile, vRep = 1, v0 = 0) {
  const pos = [];
  const uv = [];
  const idx = [];
  const per = path.per;
  path.forEach((p, i) => {
    pos.push(p.x + p.nx * d0, p.y + p.ny * d0, h0, p.x + p.nx * d1, p.y + p.ny * d1, h1);
    const u = (per - p.u) / tile;
    uv.push(u, v0, u, vRep);
    if (i < path.length - 1) {
      const b = i * 2;
      idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// The same path with every other point on its straight runs, where a
// longer span changes nothing in its outline.
function thinned(path) {
  const out = path.filter((p, i) => {
    if (i % 2 === 0 || i === path.length - 1) return true;
    const [a, b] = [path[i - 1], path[i + 1]];
    return a.nx !== p.nx || a.ny !== p.ny || b.nx !== p.nx || b.ny !== p.ny;
  });
  out.per = path.per;
  return out;
}

// Padded field wall around the perimeter: pale concrete apron curb, cushioned
// team-tinted wall panels with seams and subtle geometric stadium trim (no
// logos or marks), topped with a weathered concrete coping ledge.
function paintFieldWall(canvas, home) {
  const g = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;

  const darkTeam = luma(home.primary) < 0.16;
  const padTone = darkTeam ? mixHex(home.primary, "#3a465a", 0.42) : mixHex(home.primary, "#283040", 0.26);
  const padLight = mixHex(padTone, "#929fb4", 0.22);
  const padDark = mixHex(padTone, "#141a24", 0.3);
  const accent = mixHex(home.secondary, "#8a8c90", 0.2);

  // Top weathered concrete coping ledge (y = 0 .. 0.20)
  const cope = g.createLinearGradient(0, 0, 0, H * 0.2);
  cope.addColorStop(0, "#c6c4bf");
  cope.addColorStop(0.6, "#adaca8");
  cope.addColorStop(1, "#7c7d80");
  g.fillStyle = cope;
  g.fillRect(0, 0, W, H * 0.2);

  // Cushioned wall panels (y = 0.20 .. 0.80)
  const py = H * 0.2;
  const ph = H * 0.6;
  const panelGrad = g.createLinearGradient(0, py, 0, py + ph);
  panelGrad.addColorStop(0, padLight);
  panelGrad.addColorStop(0.18, padTone);
  panelGrad.addColorStop(0.84, padTone);
  panelGrad.addColorStop(1, padDark);
  g.fillStyle = panelGrad;
  g.fillRect(0, py, W, ph);

  // Crisp stadium horizontal trim stripes (team secondary + thin white accent)
  g.fillStyle = accent;
  g.globalAlpha = 0.9;
  g.fillRect(0, py + ph * 0.1, W, Math.max(3, ph * 0.09));
  g.fillStyle = "#eef0f4";
  g.globalAlpha = 0.4;
  g.fillRect(0, py + ph * 0.22, W, 2);
  g.fillStyle = accent;
  g.globalAlpha = 0.5;
  g.fillRect(0, py + ph * 0.84, W, Math.max(2, ph * 0.07));
  g.globalAlpha = 1;

  const panels = 6;
  const pw = W / panels;
  for (let i = 0; i < panels; i++) {
    const x0 = i * pw;
    const pg = g.createLinearGradient(x0, 0, x0 + pw, 0);
    pg.addColorStop(0, "rgba(0,0,0,0.32)");
    pg.addColorStop(0.06, "rgba(255,255,255,0.12)");
    pg.addColorStop(0.5, "rgba(255,255,255,0.04)");
    pg.addColorStop(0.94, "rgba(0,0,0,0.06)");
    pg.addColorStop(1, "rgba(0,0,0,0.36)");
    g.fillStyle = pg;
    g.fillRect(x0, py, pw, ph);

    if (i % 2 === 0) {
      g.fillStyle = "rgba(255,255,255,0.085)";
      g.fillRect(x0 + pw * 0.1, py + ph * 0.32, pw * 0.8, ph * 0.42);
    }
    g.fillStyle = "rgba(32,37,46,0.35)";
    g.fillRect(x0, 0, 2, H * 0.2);
  }

  // Bottom pale concrete apron curb (y = 0.80 .. 1.0)
  const curbY = H * 0.8;
  const curb = g.createLinearGradient(0, curbY, 0, H);
  curb.addColorStop(0, "#a8a8a6");
  curb.addColorStop(0.45, "#94948f");
  curb.addColorStop(1, "#66676a");
  g.fillStyle = curb;
  g.fillRect(0, curbY, W, H - curbY);
  for (let i = 0; i < panels; i++) {
    g.fillStyle = "rgba(28,33,42,0.3)";
    g.fillRect(i * pw, curbY, 2, H - curbY);
  }
}

// One set of architectural tones for every game. (`vibrant` is still taken.)
export function stadiumPalette(atm) {
  const isNight = !!(atm && atm.time === "night");
  const isDusk = !!(atm && atm.time === "dusk");
  const grey = !!(atm && (atm.rain || atm.snow));
  return {
    concrete: isNight ? 0x485264 : grey ? 0x9c9c9c : isDusk ? 0xb3a698 : 0xa9a59e,
    steel: isNight ? 0x3e4a5c : isDusk && !grey ? 0x9a948f : 0x8f98a5,
    // Downward-facing soffits: a neutral glow keeps them shaded steel
    // instead of picking up the green bounce from the turf.
    canopy: isNight ? 0x263040 : 0x5e626a,
    canopyEmissive: isNight ? 0x141c2a : grey ? 0x3e434c : isDusk ? 0x4a4644 : 0x474e5a,
    rail: isNight ? 0x6e7a8c : 0xa8acb2,
    concourse: isNight ? 0xffdcaa : isDusk ? 0xffe6c8 : 0xffffff,
    board: 0.96,
  };
}

// How the stands sit behind the players. Every crowd is toned down; `calm`
// (eye level) tones it further. `life` is how much it stirs.
export function crowdTone(atm, calm = false) {
  const isNight = !!(atm && atm.time === "night");
  const isDusk = !!(atm && atm.time === "dusk");
  const baseCrowd = atm ? atm.crowd : 1;
  const baseUpper = isNight ? baseCrowd * 0.9 : baseCrowd;
  const baseRibbon = isNight ? 0.86 : isDusk ? 0.9 : 0.88;
  const baseWall = isNight ? 0.74 : 1;
  if (!calm) {
    return { lower: baseCrowd, upper: baseUpper * 0.97, ribbon: baseRibbon, wall: baseWall, blurLower: 1.0, blurUpper: 1.3, shirtWash: 0.3, washAlpha: 0.05, life: 1 };
  }
  return {
    lower: baseCrowd * 0.9,
    upper: baseUpper * (isNight ? 0.8 : 0.83),
    ribbon: baseRibbon * 0.9,
    wall: baseWall * 0.95,
    blurLower: 1.7,
    blurUpper: 2.1,
    shirtWash: 0.44,
    washAlpha: 0.1,
    life: 0,
  };
}

// Where the cross-aisle runs up each deck (0 at the front, 1 at the back).
const CROWD_ROWS = { lower: { rows: 22, cols: 60, cross: 12 }, upper: { rows: 24, cols: 72, cross: 11 } };
const crossAt = ({ rows, cross }) => 1 - (cross + 0.5) / rows;

// Tiered seating sections with stepped concrete aisles, a cross-aisle, and
// dense rows of spectators leaning to the home color. It stops after each
// row (`paintCrowd` runs it to the end).
function* crowdPainter(canvas, home, away, { up = false, upper = false, seed0 = 4242, calm = false } = {}) {
  const g = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  g.filter = "none";
  const bg = upper ? "#45474d" : "#404247";
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);

  let seed = seed0;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);

  const toneCfg = crowdTone(null, calm);
  const washTarget = "#5f5e5e";
  const mute = (hex, amt = toneCfg.shirtWash) => mixHex(hex, washTarget, amt);
  // A near-black home color is lifted so the stands keep some body.
  const homeTone = luma(home.primary) < 0.16 ? mixHex(home.primary, "#566070", 0.35) : luma(home.primary) > 0.6 ? mixHex(home.primary, "#6a6660", 0.3) : mixHex(home.primary, "#4a4c54", 0.14);
  const h1 = mute(homeTone);
  const h1d = mute(mixHex(homeTone, "#2a2c32", 0.28));
  const h1l = mute(mixHex(homeTone, "#8a8a90", 0.25));
  const h2 = mute(mixHex(home.secondary, "#66666a", 0.4));
  const aw = mute(mixHex(away.primary, "#5a5e66", 0.35));
  const shirts = [
    h1, h1, h1, h1, h1d, h1d, h1d, h1l,
    h2, h2,
    ...["#b9b5ad", "#aaa9a6", "#9da3ab", "#555d6b", "#687080", "#474e5b", "#7a818c", "#8c7b6a", "#5f6f86", "#7a675f", "#8d8a80"].map((c) => mute(c)),
    aw,
  ];
  const skins = ["#bb967b", "#a07b63", "#7c5a45", "#c2a38c", "#684b3a"].map((c) => mute(c, toneCfg.shirtWash + 0.1));
  const hairs = ["#3a332e", "#4a3d32", "#6e5c48", h1, "#a8a49c"].map((c) => mute(c, 0.3));
  const seatBack = mute(mixHex(home.primary, "#5a5f68", 0.7), 0.3);

  const { rows, cols, cross: crossRow } = upper ? CROWD_ROWS.upper : CROWD_ROWS.lower;
  const rh = H / rows;
  const cw = W / cols;
  const aisleHalfPx = upper ? 15 : 20;
  const inAisle = (x) => x < aisleHalfPx || x > W - aisleHalfPx || Math.abs(x - W * 0.5) < aisleHalfPx;

  const fans = document.createElement("canvas");
  fans.width = W;
  fans.height = H;
  const fg = fans.getContext("2d");
  fg.fillStyle = bg;
  fg.fillRect(0, 0, W, H);

  for (let r = 0; r < rows; r++) {
    const ry = r * rh;
    // The riser of the row, in shade at its foot.
    fg.fillStyle = "rgba(160,160,160,0.2)";
    fg.fillRect(0, ry, W, rh * 0.5);
    if (r) yield;
    if (r === crossRow) continue;

    let clusterColor = null;
    let clusterLeft = 0;
    for (let k = 0; k < cols; k++) {
      const cx = (k + 0.5) * cw;
      const rEmpty = rnd();
      const rShirt = rnd();
      const rSkin = rnd();
      const rStand = rnd();
      const rJitX = rnd();
      const rJitY = rnd();
      const rJitS = rnd();
      const rShade = rnd();
      if (inAisle(cx)) continue;
      if (rEmpty < (upper ? 0.05 : 0.025)) {
        fg.fillStyle = seatBack;
        fg.fillRect(k * cw + 2, ry + rh * 0.4, cw - 4, rh * 0.4);
        continue;
      }
      if (clusterLeft <= 0 && rEmpty > 0.8) {
        clusterColor = shirts[Math.floor(rShirt * shirts.length)];
        clusterLeft = 2 + Math.floor(rJitS * 3);
      }
      const baseShirt = clusterLeft-- > 0 && clusterColor ? clusterColor : shirts[Math.floor(rShirt * shirts.length)];
      const lit = 0.86 + rShade * 0.26;
      const tone = shadeHex(baseShirt, lit);
      const skin = skins[Math.floor(rSkin * skins.length)];
      const standing = up && rStand < 0.62;
      const lift = standing ? rh * 0.2 : rStand > 0.85 ? rh * 0.1 : 0;
      const sw = cw * (0.95 + rJitS * 0.3);
      const sx = cx + (rJitX - 0.5) * cw * 0.45;
      const top = ry + rh * 0.34 + (rJitY - 0.5) * rh * 0.24 - lift;
      const tall = rh * (standing ? 0.85 : 0.7);
      const hw = cw * 0.24;
      const hh = rh * 0.18;

      // Shoulders and trunk, darker toward the lap.
      // (Blocks: the blur that follows rounds them off.)
      fg.fillStyle = tone;
      fg.fillRect(sx - sw * 0.34, top, sw * 0.68, rh * 0.1);
      fg.fillRect(sx - sw * 0.46, top + rh * 0.08, sw * 0.92, tall - rh * 0.08);
      fg.fillStyle = "rgba(16,18,24,0.22)";
      fg.fillRect(sx - sw * 0.42, top + tall * 0.6, sw * 0.84, tall * 0.4);

      fg.fillStyle = skin;
      fg.beginPath();
      fg.ellipse(sx, top - hh * 0.75, hw, hh, 0, 0, Math.PI * 2);
      fg.fill();
      fg.fillStyle = hairs[Math.floor(rJitX * hairs.length)];
      fg.beginPath();
      fg.ellipse(sx, top - hh * 1.05, hw * 1.05, hh * 0.75, 0, Math.PI, Math.PI * 2);
      fg.fill();

      if (standing) {
        fg.fillStyle = tone;
        fg.fillRect(sx - sw * 0.56, top - rh * 0.42, cw * 0.16, rh * 0.55);
        fg.fillRect(sx + sw * 0.56 - cw * 0.16, top - rh * 0.42, cw * 0.16, rh * 0.55);
      }
    }
  }

  yield;
  const blurPx = upper ? toneCfg.blurUpper : toneCfg.blurLower;
  g.filter = `blur(${blurPx}px)`;
  g.drawImage(fans, 0, 0);
  g.filter = "none";
  yield;

  g.fillStyle = `rgba(56, 58, 64, ${toneCfg.washAlpha})`;
  g.fillRect(0, 0, W, H);

  const stone = (hex) => mixHex(hex, "#5c5e62", calm ? 0.4 : 0.15);
  // Cross-aisle walkway and its front wall.
  const cy = crossRow * rh;
  const ch = rh;
  g.fillStyle = stone("#8a8782");
  g.fillRect(0, cy, W, ch);
  g.fillStyle = stone("#6f6d6a");
  g.fillRect(0, cy + ch * 0.6, W, ch * 0.4);
  g.fillStyle = stone("#4a4a4c");
  g.fillRect(0, cy, W, Math.max(2, ch * 0.16));

  // Stepped aisles (at x = 0, W/2, W so the wrap is seamless), kept low in
  // contrast so the stairs don't crawl as the view turns.
  const drawAisle = (ax) => {
    const aw = aisleHalfPx * 2;
    const x0 = ax - aisleHalfPx;
    fg.fillStyle = stone("#7e7c78");
    fg.fillRect(x0, 0, aw, H);
    fg.fillStyle = stone("#4c4c4e");
    fg.fillRect(x0, 0, 3, H);
    fg.fillRect(x0 + aw - 3, 0, 3, H);
    for (let s = 0; s < rows; s++) {
      const sy = s * rh;
      fg.fillStyle = stone("#8a8883");
      fg.fillRect(x0 + 3, sy, aw - 6, rh * 0.48);
      fg.fillStyle = stone("#706e6b");
      fg.fillRect(x0 + 3, sy + rh * 0.7, aw - 6, rh * 0.3);
    }
    fg.fillStyle = stone("#a89a6a");
    fg.fillRect(ax - 1.5, 0, 3, H);
  };
  // (Painted plain and softened in one pass: a filter on each step is slow.)
  fg.clearRect(0, 0, W, H);
  drawAisle(0);
  drawAisle(W * 0.5);
  drawAisle(W);
  yield;
  g.filter = "blur(0.8px)";
  g.drawImage(fans, 0, 0);
  g.filter = "none";
}

function paintCrowd(...args) {
  for (const _ of crowdPainter(...args));
}

const SIGN = "'Barlow Condensed', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif";
const sign = (px, weight = 800) => `${weight} ${px}px ${SIGN}`;
// A team color deep enough to carry white lettering.
const underWhite = (hex, t) => mixHex(hex, "#121722", luma(hex) > 0.5 ? Math.max(t, 0.5) : t);

// Mid-deck LED ribbon board: rich dark base with team-colored geometric bars
// and generic game-day stadium graphics (zero real team marks or sponsors).
function paintRibbon(canvas, home, away) {
  const g = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  g.fillStyle = mixHex(home.primary, "#0d1118", 0.64);
  g.fillRect(0, 0, W, H);

  g.fillStyle = mixHex(home.secondary, "#30343c", 0.3);
  g.fillRect(0, 0, W, 5);
  g.fillRect(0, H - 5, W, 5);

  const panels = ["GAME DAY", `${home.abbr} · ${away.abbr}`, "MAKE NOISE", "FIRST DOWN"];
  const pw = W / panels.length;
  for (let i = 0; i < panels.length; i++) {
    const x0 = i * pw;
    g.fillStyle = i % 2 === 0 ? underWhite(home.primary, 0.2) : underWhite(home.secondary, 0.58);
    g.fillRect(x0 + 4, 8, pw - 8, H - 16);

    g.fillStyle = mixHex(home.secondary, "#6a6e76", 0.25);
    for (let c = 0; c < 3; c++) {
      const cx = x0 + 14 + c * 11;
      g.beginPath();
      g.moveTo(cx, 12);
      g.lineTo(cx + 6, 12);
      g.lineTo(cx + 12, H / 2);
      g.lineTo(cx + 6, H - 12);
      g.lineTo(cx, H - 12);
      g.lineTo(cx + 6, H / 2);
      g.closePath();
      g.fill();
    }

    g.fillStyle = "#eceef2";
    g.font = sign(34);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(panels[i], x0 + pw * 0.58, H * 0.54, pw * 0.7);

    g.fillStyle = "#0b0e14";
    g.fillRect(x0, 0, 4, H);
  }

  g.fillStyle = "rgba(0,0,0,0.14)";
  for (let y = 0; y < H; y += 4) g.fillRect(0, y, W, 1);
}

// Mid-deck luxury suite & press-box glass facade: tinted dark-blue/slate
// windows separated by pale architectural concrete/steel mullions, with warm
// interior booth/suite lighting that comes alive at dusk and night.
function paintSuites(canvas, litAmt) {
  const g = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  g.fillStyle = "#83858a";
  g.fillRect(0, 0, W, H);
  g.fillStyle = "#a3a4a6";
  g.fillRect(0, 0, W, 11);
  g.fillStyle = "#5a5c62";
  g.fillRect(0, H - 9, W, 9);

  const bays = 8;
  const bw = W / bays;
  let seed = 913;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);

  for (let i = 0; i < bays; i++) {
    const x0 = i * bw + 4;
    const w = bw - 8;
    const y0 = 13;
    const h = H - 24;
    const isLit = rnd() < 0.78;
    const warm = litAmt * (isLit ? 0.62 + rnd() * 0.38 : 0.18);

    const wg = g.createLinearGradient(0, y0, 0, y0 + h);
    if (warm > 0.25) {
      const a = Math.min(0.95, warm);
      wg.addColorStop(0, `rgba(${Math.round(58 + 195 * a)},${Math.round(64 + 152 * a)},${Math.round(78 + 86 * a)},1)`);
      wg.addColorStop(0.35, `rgba(${Math.round(38 + 165 * a)},${Math.round(45 + 122 * a)},${Math.round(60 + 58 * a)},1)`);
      wg.addColorStop(1, `rgba(${Math.round(24 + 85 * a)},${Math.round(30 + 62 * a)},${Math.round(42 + 30 * a)},1)`);
    } else {
      wg.addColorStop(0, "#6c8db4");
      wg.addColorStop(0.45, "#3c5878");
      wg.addColorStop(1, "#233348");
    }
    g.fillStyle = wg;
    g.fillRect(x0, y0, w, h);

    if (warm > 0.25) {
      g.fillStyle = `rgba(255,238,196,${Math.min(0.92, warm * 0.9)})`;
      g.fillRect(x0 + 4, y0 + 4, w - 8, 6);
    }

    g.fillStyle = "rgba(220,236,255,0.16)";
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x0 + w * 0.48, y0);
    g.lineTo(x0 + w * 0.2, y0 + h);
    g.lineTo(x0, y0 + h);
    g.closePath();
    g.fill();

    g.fillStyle = "#4e555f";
    g.fillRect(x0 + w * 0.33, y0, 2, h);
    g.fillRect(x0 + w * 0.67, y0, 2, h);
    // People at the glass.
    g.fillStyle = "rgba(18,20,26,0.55)";
    for (let k = 0; k < 3; k++) {
      const px = x0 + 8 + rnd() * (w - 16);
      if (rnd() < 0.35) continue;
      g.fillRect(px - 5, y0 + h * 0.56, 10, h * 0.44);
      g.beginPath();
      g.arc(px, y0 + h * 0.52, 4, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = "rgba(20,24,32,0.4)";
    g.fillRect(x0, y0 + h * 0.68, w, 4);
  }
}

// Procedural 3x7 stadium floodlight rack face: dark structural housing holding
// circular metallic parabolic lamp reflectors by day, transitioning smoothly to
// blazing incandescent/LED bulbs at dusk and night.
function paintLampBank(canvas, litAmt) {
  const g = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  g.fillStyle = "#1d222b";
  g.fillRect(0, 0, W, H);
  g.strokeStyle = "#485160";
  g.lineWidth = 5;
  g.strokeRect(2.5, 2.5, W - 5, H - 5);

  const rows = 3;
  const cols = 7;
  const cw = (W - 14) / cols;
  const rh = (H - 14) / rows;

  for (let r = 0; r < rows; r++) {
    const cy = 7 + (r + 0.5) * rh;
    g.fillStyle = "#363e4c";
    g.fillRect(6, cy - 3, W - 12, 6);
  }
  for (let c = 0; c < cols; c++) {
    const cx = 7 + (c + 0.5) * cw;
    g.fillStyle = "#2b323e";
    g.fillRect(cx - 2, 6, 4, H - 12);
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cx = 7 + (c + 0.5) * cw;
      const cy = 7 + (r + 0.5) * rh;
      const rad = Math.min(cw, rh) * 0.39;

      g.fillStyle = "#141820";
      g.beginPath();
      g.arc(cx, cy, rad + 2, 0, Math.PI * 2);
      g.fill();

      const rg = g.createRadialGradient(cx, cy - rad * 0.12, rad * 0.08, cx, cy, rad);
      if (litAmt > 0.2) {
        const warm = litAmt < 0.75;
        rg.addColorStop(0, "#ffffff");
        rg.addColorStop(0.45, warm ? "#fff6de" : "#f2f7ff");
        rg.addColorStop(0.82, warm ? "#e8cb9b" : "#c0d6f5");
        rg.addColorStop(1, "#455066");
      } else {
        rg.addColorStop(0, "#e4eaf2");
        rg.addColorStop(0.35, "#b7c1cf");
        rg.addColorStop(0.78, "#778294");
        rg.addColorStop(1, "#39414f");
      }
      g.fillStyle = rg;
      g.beginPath();
      g.arc(cx, cy, rad, 0, Math.PI * 2);
      g.fill();

      if (litAmt <= 0.2) {
        g.fillStyle = "#525b6a";
        g.beginPath();
        g.arc(cx, cy, rad * 0.2, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
}

export function boardLines(snap) {
  if (snap && snap.board && snap.board.main) {
    return {
      top: snap.board.top || "STADIUM LIVE · GAME DAY",
      main: String(snap.board.main),
      sub: snap.board.sub || "",
    };
  }
  const down = Math.max(1, Math.min(4, (snap && snap.down) || 1));
  const ord = ["1ST", "2ND", "3RD", "4TH"][down - 1];
  const los = Math.round(Math.max(1, Math.min(99, (snap && snap.los) || 35)));
  const togo = Math.max(1, Math.round((snap && snap.togo) || 10));
  const distText = los + togo >= 100 ? "GOAL" : String(togo);
  const spotText = los === 50 ? "50 YD" : los < 50 ? `OWN ${los}` : `OPP ${100 - los}`;
  return { top: "STADIUM LIVE · GAME DAY", main: `${ord} & ${distText}`, sub: `BALL ON  ${spotText}` };
}

// End-zone stadium videoboard / scoreboard: crisp generic game-day graphics
// with live down, distance, and yard line (or score/status after kicks).
function paintBoard(canvas, home, away, snap) {
  const g = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  // First Person's live board, kept above the roof's edge as seen from the field.
  if (snap && snap.board && snap.board.live) return paintScreen(g, boardContent(snap), 0, 0, W, H, { font: SIGN, foot: 0.17 });

  g.fillStyle = "#0b0d11";
  g.fillRect(0, 0, W, H);

  g.fillStyle = home.primary;
  g.fillRect(0, 0, W, 22);
  g.fillStyle = home.secondary;
  g.fillRect(0, 22, W, 7);
  g.fillRect(0, H - 14, W, 6);
  g.fillStyle = home.primary;
  g.fillRect(0, H - 8, W, 8);

  const drawTeamWing = (x0, w, team, tag) => {
    const bg = g.createLinearGradient(x0, 32, x0, H - 20);
    bg.addColorStop(0, underWhite(team.primary, 0.2));
    bg.addColorStop(1, underWhite(team.primary, 0.55));
    g.fillStyle = bg;
    g.fillRect(x0, 36, w, H - 56);
    g.fillStyle = team.secondary;
    g.fillRect(x0, 36, 10, H - 56);
    g.fillRect(x0 + w - 10, 36, 10, H - 56);

    g.fillStyle = "rgba(255,255,255,0.72)";
    g.font = sign(30, 700);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(tag, x0 + w * 0.5, 76);

    g.fillStyle = "#f5f7fa";
    g.font = sign(128);
    g.fillText(team.abbr || tag, x0 + w * 0.5, 172, w - 40);

    g.fillStyle = team.secondary;
    g.fillRect(x0 + 36, H - 56, w - 72, 10);
  };

  drawTeamWing(16, 260, home, "HOME");
  drawTeamWing(W - 276, 260, away, "AWAY");

  const cx0 = 292;
  const cw = W - 584;
  const cg = g.createLinearGradient(cx0, 36, cx0, H - 20);
  cg.addColorStop(0, "#162030");
  cg.addColorStop(1, "#0d131e");
  g.fillStyle = cg;
  g.fillRect(cx0, 36, cw, H - 56);
  g.strokeStyle = "rgba(255,255,255,0.18)";
  g.lineWidth = 3;
  g.strokeRect(cx0 + 2, 38, cw - 4, H - 60);

  const lines = boardLines(snap);

  g.fillStyle = mixHex(home.secondary, "#ffd24d", 0.35);
  g.font = sign(30, 700);
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(lines.top, cx0 + cw * 0.5, 68, cw - 40);

  g.fillStyle = "#ffffff";
  g.font = sign(lines.main.length > 10 ? 88 : 112);
  g.fillText(lines.main, cx0 + cw * 0.5, 150, cw - 36);

  g.fillStyle = "rgba(255,255,255,0.09)";
  g.fillRect(cx0 + 28, 212, cw - 56, 54);
  g.fillStyle = "#dce4f0";
  g.font = sign(lines.sub.length > 20 ? 30 : 38, 700);
  g.fillText(lines.sub, cx0 + cw * 0.5, 241, cw - 72);

  g.fillStyle = "rgba(0,0,0,0.16)";
  for (let y = 0; y < H; y += 4) g.fillRect(0, y, W, 1);
}

// Looking into a tunnel: walls, ceiling and floor running back into the
// dark, with a strip of light overhead.
function paintTunnel(canvas) {
  const g = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  const [x0, x1, y0, y1] = [W * 0.3, W * 0.7, H * 0.3, H * 0.74];
  const face = (pts, from, to, near, far) => {
    const grad = g.createLinearGradient(...from, ...to);
    grad.addColorStop(0, near);
    grad.addColorStop(1, far);
    g.fillStyle = grad;
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.fill();
  };
  face([[0, 0], [W, 0], [x1, y0], [x0, y0]], [0, 0], [0, y0], "#3a3d44", "#121419");
  face([[0, H], [W, H], [x1, y1], [x0, y1]], [0, H], [0, y1], "#6a6c70", "#1c1e23");
  face([[0, 0], [x0, y0], [x0, y1], [0, H]], [0, 0], [x0, 0], "#55585f", "#16181d");
  face([[W, 0], [x1, y0], [x1, y1], [W, H]], [W, 0], [x1, 0], "#4a4d54", "#16181d");
  g.fillStyle = "#101216";
  g.fillRect(x0 - 1, y0 - 1, x1 - x0 + 2, y1 - y0 + 2);
  g.fillStyle = "rgba(255,226,180,0.75)";
  for (const [t, w] of [[0.25, 0.2], [0.55, 0.14], [0.8, 0.1]]) g.fillRect(W * (0.5 - w / 2), y0 * t, W * w, Math.max(2, 6 * (1 - t)));
  g.fillStyle = "rgba(255,214,160,0.35)";
  g.fillRect(W * 0.44, y0 + 8, W * 0.12, 3);
}

// --- ONE MESH FOR THE BUILDING ---
// Everything round the field that stands still is one mesh in one material:
// the stands and their boards, the steel, the lamps, the goalposts and the
// flags, so that all of it is one draw call. Each surface below keeps its own
// color (`uTint`, set in setTheme) and says which picture it wears and how it
// is lit.
const PLAIN = 1; // Its own color, whatever the light.
const AS_PAINTED = 2; // And not toned down with the rest of the picture.
const NO_HAZE = 4;
const ROOMS = 8; // Lit from inside once the lights are on.
const CANOPY_GLOW = 16; // Neutral emissive on soffits.
const CLOTH = 32;
const FIGURE = 64; // A stand-in for a man on the sideline, in a color of his own.
const PICTURES = ["wall", "crowd", "upper", "ribbon", "suite", "board", "lamp", "tunnel"];
const SURFACES = {
  wall: { picture: "wall" },
  crowd: { picture: "crowd" },
  upper: { picture: "upper" },
  ribbon: { picture: "ribbon", light: PLAIN | AS_PAINTED },
  suite: { picture: "suite", light: ROOMS },
  board: { picture: "board", light: PLAIN | AS_PAINTED | NO_HAZE },
  lamp: { picture: "lamp", light: PLAIN | AS_PAINTED | NO_HAZE },
  // Architectural concrete & structural steel palette (never pitch black!)
  concrete: { color: 0x7a8391 },
  concreteDark: { color: 0x4b525e },
  steel: { color: 0x6c7585 },
  canopy: { color: 0x6c7585, light: CANOPY_GLOW },
  steelDark: { color: 0x2f3540 },
  rail: { color: 0xb8c0cc },
  tunnel: { picture: "tunnel", light: PLAIN },
  boardTrim: { color: 0x333333 },
  flagPole: { color: 0x8a9098 },
  flagA: { light: CLOTH },
  flagB: { light: CLOTH },
  streamer: { light: PLAIN },
  post: { color: 0xf0c20c },
  pad: { color: 0x333333 },
  padTrim: { color: 0xcccccc },
  pylon: { color: 0xff6a13 },
  figure: { light: FIGURE },
};
const SURFACE_NAMES = Object.keys(SURFACES);

// Puts `text` in a three.js shader in place of `at` (or after it, with
// `after`), and says so if a new three.js no longer has it there.
function splice(source, at, text, after = false) {
  if (!source.includes(at)) throw new Error(`three.js shader has no "${at}"`);
  return source.replace(at, () => (after ? `${at}\n${text}` : text));
}

// The light on a side that faces `inView` (`inWorld` in the world). `open`
// is how much of the sky reaches it and `sunny` how much of the sun.
const LIT = `
  uniform samplerCube uAround;
  uniform vec2 uAroundAmt; // How bright, and which of its levels is the blurred one.
  vec3 litBy(vec3 inView, vec3 inWorld, float open, float sunny) {
    vec3 light = ambientLightColor + PI * uAroundAmt.x * textureLod(uAround, inWorld, uAroundAmt.y).rgb;
    #if NUM_HEMI_LIGHTS > 0
      for (int i = 0; i < NUM_HEMI_LIGHTS; i++) light += getHemisphereLightIrradiance(hemisphereLights[i], inView);
    #endif
    light *= open;
    #if NUM_DIR_LIGHTS > 0
      for (int i = 0; i < NUM_DIR_LIGHTS; i++) light += saturate(dot(inView, directionalLights[i].direction)) * directionalLights[i].color * (i == 0 ? sunny : 1.0) * mix(1.0, open, 0.5);
    #endif
    return light * RECIPROCAL_PI;
  }
  vec3 lit(vec3 inView, vec3 inWorld) { return litBy(inView, inWorld, 1.0, 1.0); }`;

// The bowl's outline (see bowlPath in createStadium) and the rim that throws
// its shadow across the stands.
const BOWL = { hw: FIELD_WIDTH / 2 + 12, hl: 75, rad: 20 };
const RIM = { back: 46, top: 42 };
const glf = (v) => v.toFixed(3);

// The building fills half of a phone's screen, so each of its pixels is one
// picture read, toned and hazed like the rest of the frame, and no more. Its
// light is worked out at its corners, the way three.js does it for each pixel
// of a Lambert material, with the shade in its corners and the shadow its
// own rim throws.
function bowlMaterial(uniforms, clothSteps) {
  const shared = `
    varying vec2 vAt;
    varying vec3 vFront; // The color of the side that faces out, and of the other one.
    varying vec3 vBack;
    varying vec2 vLook; // Its picture, and 1 if that is shown as painted.
    varying vec4 vSun; // The sun's share of each side's light (front, back), and how far over the rim the ray to it passes.
  `;
  const crowdId = PICTURES.indexOf("crowd") + 1;
  const upperId = PICTURES.indexOf("upper") + 1;
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    lights: true,
    fog: true,
    uniforms: { ...THREE.UniformsUtils.merge([THREE.UniformsLib.lights, THREE.UniformsLib.fog]), ...uniforms },
    vertexShader: `
      #include <common>
      #include <fog_pars_vertex>
      #include <lights_pars_begin>
      ${shared}
      attribute vec4 look; // Its surface, that surface's picture and light, and the step of the cloth it hangs on (from 1).
      attribute float open; // How much of the sky reaches this corner.
      uniform vec3 uTint[${SURFACE_NAMES.length}];
      uniform vec3 uCloth[${clothSteps}];
      uniform float uRooms;
      uniform vec3 uCanopyEmissive;
      uniform vec4 uSunShade; // Toward the sun, and how dark the rim's shadow is.
      ${LIT}
      // How far a ray from p along d runs before it leaves the rounded rim.
      float toRim(vec2 p, vec2 d) {
        vec2 inner = vec2(${glf(BOWL.hw - BOWL.rad)}, ${glf(BOWL.hl - BOWL.rad)});
        float R = ${glf(BOWL.rad + RIM.back)};
        vec2 s = vec2(d.x < 0.0 ? -1.0 : 1.0, d.y < 0.0 ? -1.0 : 1.0);
        vec2 q = p * s;
        vec2 e = max(abs(d), vec2(1e-4));
        vec2 t = (inner + R - q) / e;
        float hit = min(t.x, t.y);
        vec2 at = q + e * hit;
        if (at.x > inner.x && at.y > inner.y) {
          vec2 o = q - inner;
          float b = dot(o, e);
          hit = -b + sqrt(max(b * b - dot(o, o) + R * R, 0.0));
        }
        return max(hit, 0.0);
      }
      float overRim(vec3 p) {
        if (uSunShade.w <= 0.0) return 10.0;
        float run = length(uSunShade.xy);
        return p.z + toRim(p.xy - vec2(${glf(CENTER_X)}, 50.0), uSunShade.xy / run) * uSunShade.z / run - ${glf(RIM.top)};
      }
      void main() {
        vec3 transformed = position;
        int light = int(look.z + 0.5);
        bool figure = (light & ${FIGURE}) != 0;
        if (look.w > 0.5 && !figure) transformed += uCloth[int(look.w + 0.5) - 1];
        vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        vec3 tint = figure ? vec3(uv, look.w / 255.0) : uTint[int(look.x + 0.5)];
        vSun = vec4(0.0, 0.0, 10.0, 0.0);
        if ((light & ${PLAIN}) != 0) {
          vFront = vBack = tint * open;
        } else if ((light & ${CLOTH}) != 0) {
          // Cloth lets light through: lit from above and a little from the side, the same both ways.
          vec3 up = normalize(vec3(0.3, -0.4, 0.86));
          vFront = vBack = tint * lit(normalize(normalMatrix * up), up) * open;
        } else {
          vec3 inView = normalize(normalMatrix * normal);
          float sunny = 1.0 - uSunShade.w;
          vec3 glow = vec3((light & ${ROOMS}) != 0 ? uRooms : 0.0) + ((light & ${CANOPY_GLOW}) != 0 ? uCanopyEmissive : vec3(0.0));
          glow *= mix(1.0, open, 0.6);
          vFront = tint * litBy(inView, normal, open, 1.0) + glow;
          vBack = tint * litBy(-inView, -normal, open, 1.0) + glow;
          if (uSunShade.w > 0.0) {
            vec3 w = vec3(0.3, 0.59, 0.11);
            vSun.x = 1.0 - dot(tint * litBy(inView, normal, open, sunny) + glow, w) / max(dot(vFront, w), 1e-4);
            vSun.y = 1.0 - dot(tint * litBy(-inView, -normal, open, sunny) + glow, w) / max(dot(vBack, w), 1e-4);
            vSun.z = overRim(position);
          }
          if ((light & ${CANOPY_GLOW}) != 0) {
            // A soffit takes no green from below.
            vFront = vec3(dot(vFront, vec3(0.3, 0.59, 0.11))) * vec3(0.96, 1.0, 1.08);
            vBack = vec3(dot(vBack, vec3(0.3, 0.59, 0.11))) * vec3(0.96, 1.0, 1.08);
          }
          if (figure) {
            vBack = vFront;
            vSun.y = vSun.x;
          }
        }
        vAt = uv;
        vLook = vec2(look.y, (light & ${AS_PAINTED}) != 0 ? 1.0 : 0.0);
        #include <fog_vertex>
        #ifdef USE_FOG
          if ((light & ${NO_HAZE}) != 0) vFogDepth = 0.0;
        #endif
      }`,
    // (The same picture all over a triangle, so the graphics card can go to
    // the one read it needs and still knows how small the picture is there.)
    fragmentShader: `
      #include <common>
      #include <fog_pars_fragment>
      ${shared}
      ${PICTURES.map((p) => `uniform sampler2D u_${p};`).join("\n")}
      uniform vec3 uHome; // The home color, toned as the crowd's shirts are.
      uniform vec2 uStir; // Seconds, and how far the crowd bobs (in rows).
      // One section of seats: its own tone and share of home color, every
      // other one mirrored, so the one painting doesn't show its repeat.
      vec3 seats(sampler2D map, float rows, float aisle, float deck) {
        float sec = floor(vAt.x * 2.0);
        float f = fract(vAt.x * 2.0);
        float h = fract(sin(sec * 12.9898 + deck * 78.233) * 43758.5453);
        float h2 = fract(h * 17.31);
        vec2 at = vec2((sec + (h2 > 0.5 ? 1.0 - f : f)) * 0.5, vAt.y);
        vec2 dx = dFdx(vAt);
        vec2 dy = dFdy(vAt);
        float inside = smoothstep(aisle, aisle + 0.03, min(f, 1.0 - f));
        if (uStir.y > 0.0) {
          float group = floor(f * 7.0) + floor(vAt.y * rows / 3.0) * 3.7;
          float ph = group * 2.4 + sec * 1.3;
          float beat = uStir.y > 0.05 ? sin(uStir.x * 9.0 + ph) : sin(uStir.x * 1.8 + ph);
          at.y -= max(beat, 0.0) * uStir.y * inside / rows;
        }
        vec3 c = textureGrad(map, at, dx, dy).rgb;
        float l = dot(c, vec3(0.3, 0.59, 0.11));
        vec3 home = uHome * (l / max(dot(uHome, vec3(0.3, 0.59, 0.11)), 0.02));
        c = mix(c, home, inside * h * 0.22);
        return c * mix(1.0, 0.88 + 0.22 * h2, inside);
      }
      void main() {
        vec3 color = gl_FrontFacing ? vFront : vBack;
        // In the rim's shadow only the cooler sky light is left.
        float shaded = (gl_FrontFacing ? vSun.x : vSun.y) * (1.0 - smoothstep(-1.2, 1.2, vSun.z));
        color *= (1.0 - shaded) * mix(vec3(1.0), vec3(0.9, 0.98, 1.14), shaded);
        int picture = int(vLook.x + 0.5);
        ${PICTURES.map((p, i) =>
          i + 1 === crowdId ? `if (picture == ${i + 1}) color *= seats(u_crowd, ${CROWD_ROWS.lower.rows}.0, 0.04, 1.0);`
          : i + 1 === upperId ? `if (picture == ${i + 1}) color *= seats(u_upper, ${CROWD_ROWS.upper.rows}.0, 0.03, 2.0);`
          : `if (picture == ${i + 1}) color *= texture2D(u_${p}, vAt).rgb;`).join("\n else ")}
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        gl_FragColor.rgb = mix(gl_FragColor.rgb, color, vLook.y);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}

// Gathers shapes into the arrays one mesh is drawn from. `open` on each is
// how much sky reaches it: a number, or a function of the corner's index
// and height.
function createBatch() {
  const position = [];
  const normal = [];
  const uv = [];
  const look = [];
  const open = [];
  const index = [];
  const lean = []; // What is drawn in its place on the low rungs.
  let only = "";
  const place = new THREE.Object3D();
  const add = (geo, surface, cloth = null, sky = 1) => {
    const base = position.length / 3;
    const { picture, light = 0 } = SURFACES[surface];
    const id = SURFACE_NAMES.indexOf(surface);
    const g = geo.attributes;
    for (let i = 0; i < g.position.count; i++) {
      position.push(g.position.getX(i), g.position.getY(i), g.position.getZ(i));
      normal.push(g.normal.getX(i), g.normal.getY(i), g.normal.getZ(i));
      uv.push(g.uv.getX(i), g.uv.getY(i));
      look.push(id, picture ? PICTURES.indexOf(picture) + 1 : 0, light, cloth ? cloth(i) : 0);
      open.push(Math.round(255 * Math.max(0, Math.min(1, typeof sky === "function" ? sky(i, g.position.getZ(i)) : sky))));
    }
    for (let i = 0; i < geo.index.count; i++) {
      const v = geo.index.getX(i) + base;
      if (only !== "lean") index.push(v);
      if (only !== "full") lean.push(v);
    }
    geo.dispose();
  };
  return {
    add,
    // What `draw` adds is drawn on the high rungs only ("full") or the low ones ("lean").
    only(which, draw) {
      only = which;
      draw();
      only = "";
    },
    lean,
    get points() {
      return position.length / 3;
    },
    // Room for `count` corners to be filled in later.
    room(count, surface) {
      const id = SURFACE_NAMES.indexOf(surface);
      for (let i = 0; i < count; i++) {
        position.push(0, 0, 0);
        normal.push(0, 0, 1);
        uv.push(0, 0);
        look.push(id, 0, SURFACES[surface].light, 0);
        open.push(255);
      }
    },
    // A box: where its middle is, how big it is, and how it is turned. Its
    // underside, if `under` names a surface, is that surface.
    box(b, surface, sky = 1, under = null) {
      place.position.set(b.x, b.y, b.z);
      place.rotation.set(b.rx || 0, b.ry || 0, b.rz || 0, b.order || "ZXY");
      place.scale.set(b.sx, b.sy, b.sz);
      place.updateMatrix();
      const geo = new THREE.BoxGeometry(1, 1, 1).applyMatrix4(place.matrix);
      if (!under) return add(geo, surface, null, sky);
      // (BoxGeometry's last six indices are its -z face.)
      const all = Array.from(geo.index.array);
      const low = geo.clone();
      low.setIndex(all.slice(30));
      geo.setIndex(all.slice(0, 30));
      add(geo, surface, null, sky);
      add(low, under, null, sky);
    },
    // A flat picture `w` by `h`, turned.
    panel(w, h, at, turn, surface, sky = 1) {
      place.position.set(...at);
      place.rotation.set(...turn, "ZXY");
      place.scale.set(1, 1, 1);
      place.updateMatrix();
      add(new THREE.PlaneGeometry(w, h).applyMatrix4(place.matrix), surface, null, sky);
    },
    get length() {
      return index.length;
    },
    geometry() {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      g.setAttribute("look", new THREE.Uint8BufferAttribute(look, 4));
      g.setAttribute("open", new THREE.Uint8BufferAttribute(open, 1, true));
      g.setIndex(new THREE.BufferAttribute(position.length / 3 > 65535 ? new Uint32Array(index) : new Uint16Array(index), 1));
      return g;
    },
  };
}

// The parts of a goalpost, where they stand: each a pole along its own z.
function goalpoles(far) {
  const back = far ? 1 : -1;
  const y = far ? 110 : -10;
  const pole = (r, len, at, rx = 0, ry = 0) => ({ r, len, m: new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, 0)).setPosition(...at) });
  return [
    // (Up into the neck: drawn as flat strips, two that only touch show a gap.)
    pole(0.11, 3.3, [CENTER_X, y + back * 1.6, 1.65]),
    pole(0.1, 1.7, [CENTER_X, y + back * 0.8, 3.26], Math.PI / 2),
    pole(0.09, 6.17, [CENTER_X, y, 3.33], 0, Math.PI / 2),
    ...[-1, 1].map((s) => pole(0.07, 11.6, [CENTER_X + s * 3.085, y, 3.33 + 5.8])),
  ];
}
const PAD = { r: 0.34, tall: 2 };
const goalpost = (far) => goalpoles(far).map(({ r, len, m }) => new THREE.CylinderGeometry(r, r, len, 10).rotateX(Math.PI / 2).applyMatrix4(m));

// Poles for a picture drawn without antialiasing. A goalpost seen from
// midfield is thinner than a pixel there: whole stretches of it fall between
// pixels, and others as he turns his head. So each pole is a strip turned to
// the camera, never drawn thinner than a pixel, with an edge that fades over
// the next one: however it lies across the pixels, as much of it shows.
const STRIP = [-1, -0.8, -0.45, 0, 0.45, 0.8, 1];
function createPoles() {
  const position = [];
  const along = [];
  const strip = [];
  const index = { rails: [], far: [], near: [] };
  return {
    // From `a` to `b`, `r` thick from its middle. `of`: the handrails, or
    // which goalpost.
    add(a, b, r, surface, of) {
      const first = position.length / 3;
      const way = b.clone().sub(a).normalize();
      for (const end of [a, b])
        for (const u of STRIP) {
          position.push(end.x, end.y, end.z);
          along.push(way.x, way.y, way.z);
          strip.push(u, r, SURFACE_NAMES.indexOf(surface));
        }
      const n = STRIP.length;
      for (let i = first; i < first + n - 1; i++) index[of].push(i, i + 1, i + n, i + n, i + 1, i + n + 1);
    },
    // The mesh, and `show(far, near)` for the goalposts to draw.
    mesh(uniforms) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
      g.setAttribute("along", new THREE.Float32BufferAttribute(along, 3));
      g.setAttribute("strip", new THREE.Float32BufferAttribute(strip, 3));
      // (They blend with what is behind them, so the handrails, which stand
      // behind both goalposts, come first whichever of the two is drawn.)
      const { rails, far, near } = index;
      g.setIndex([...rails, ...far, ...near, ...rails, ...near]);
      const show = (seeFar, seeNear) => {
        const first = seeFar ? 0 : rails.length + far.length + near.length;
        g.setDrawRange(first, rails.length + (seeFar ? far.length : 0) + (seeNear ? near.length : 0));
      };
      const uTall = { value: 1 };
      const mesh = new THREE.Mesh(g, poleMaterial({ ...uniforms, uTall }));
      const port = new THREE.Vector4();
      mesh.onBeforeRender = (renderer) => {
        uTall.value = renderer.getCurrentViewport(port).w;
      };
      return { mesh, show };
    },
  };
}

// Lit and hazed as the building is.
function poleMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    lights: true,
    fog: true,
    uniforms: { ...THREE.UniformsUtils.merge([THREE.UniformsLib.lights, THREE.UniformsLib.fog]), ...uniforms },
    vertexShader: `
      #include <common>
      #include <fog_pars_vertex>
      #include <lights_pars_begin>
      attribute vec3 along;
      attribute vec3 strip; // How far across it (-1 to 1), its radius and its surface.
      uniform vec3 uTint[${SURFACE_NAMES.length}];
      uniform float uTall; // The picture's height in pixels.
      varying vec3 vColor;
      varying float vAcross;
      ${LIT}
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vec3 way = normalize(normalMatrix * along);
        vec3 side = normalize(cross(way, -mvPosition.xyz));
        vec3 front = cross(side, way);
        float pixel = 2.0 * max(-mvPosition.z, 0.0) / (projectionMatrix[1][1] * uTall);
        float wide = max(strip.y, 0.5 * pixel) + 0.5 * pixel;
        float across = clamp(strip.x * wide / strip.y, -1.0, 1.0);
        vec3 inView = side * across + front * sqrt(1.0 - across * across);
        vColor = uTint[int(strip.z + 0.5)] * lit(inView, inverseTransformDirection(inView, viewMatrix));
        vAcross = strip.x;
        mvPosition.xyz += side * strip.x * wide;
        // (As much nearer as it is wider, so what it stands against doesn't cut into it.)
        mvPosition.xyz *= 1.0 - min(0.5, wide / max(length(mvPosition.xyz), 0.001));
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      #include <common>
      #include <fog_pars_fragment>
      varying vec3 vColor;
      varying float vAcross;
      void main() {
        float a = (1.0 - abs(vAcross)) / max(length(vec2(dFdx(vAcross), dFdy(vAcross))), 1e-5);
        gl_FragColor = vec4(vColor, min(a, 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}

const CLOTH_STEPS = 5;
// One flag or streamer, hanging from (x, y, z), `tall` deep. Its steps are
// numbered from `first`; the wind moves them (see `blow`).
function clothShape(s, first) {
  const g = new THREE.PlaneGeometry(1, 1, CLOTH_STEPS - 1, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, s.x, s.y, s.z - (i < CLOTH_STEPS ? 0 : s.tall));
  return [g, (i) => first + (i % CLOTH_STEPS)];
}

// Draws only the parts of `mesh` that are in the picture, in one call: from
// the first part a camera (or a light) can see to the last. `parts` are in
// the order they are in the mesh's index: [{ start, end, box, on }].
function cullParts(mesh, parts) {
  mesh.intersectsFrustum = (frustum) => {
    let from = Infinity;
    let to = 0;
    for (const p of parts()) {
      if (!p.on || !frustum.intersectsBox(p.box)) continue;
      from = Math.min(from, p.start);
      to = p.end;
    }
    if (!to) return false;
    mesh.geometry.setDrawRange(from, to - from);
    return true;
  };
}

// The lamps' glare, over them and facing the camera: `halos` is
// [{ at, w, h, color, bright }].
function glareMesh(halos) {
  const at = [];
  const reach = [];
  const uv = [];
  const color = [];
  const index = [];
  const tint = new THREE.Color();
  halos.forEach((h, i) => {
    tint.set(h.color);
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      at.push(...h.at);
      reach.push((u - 0.5) * h.w, (v - 0.5) * h.h);
      uv.push(u, v);
      color.push(tint.r, tint.g, tint.b, h.bright);
    }
    index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute("reach", new THREE.Float32BufferAttribute(reach, 2));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("color", new THREE.Float32BufferAttribute(color, 4));
  g.setIndex(index);
  const m = new THREE.MeshBasicMaterial({ map: smoothHalo(96, 4.2), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  m.customProgramCacheKey = () => "glare";
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = splice(splice(shader.vertexShader, "void main() {", "attribute vec2 reach;\nvoid main() {"), "#include <project_vertex>", "vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);\nmvPosition.xy += reach;\ngl_Position = projectionMatrix * mvPosition;");
  };
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  return mesh;
}

const boxAround = (x0, x1, y0, y1, z1) => new THREE.Box3(new THREE.Vector3(x0, y0, 0), new THREE.Vector3(x1, y1, z1));

// --- THE SIDELINES ---
// The coaches, the players not in the game, the benches, the chain crew and
// the sticks are one mesh as well, a few hundred triangles a man. A man is
// built once, standing at the middle of the field facing downfield; where he
// is, and how he moves, is a column of numbers in a small texture (`COLUMN`)
// that the vertex shader reads. Nothing about him is worked out again on the
// processor from one frame to the next.
//
// What each row of a column holds. A thing (a stick) has only the first.
const COLUMN = {
  at: 0, // x, y, the way he faces, the way he looks of his own accord
  beat: 1, // his phase and how often he sways; how often he paces and pumps
  neck: 2, // what his head turns about, and how high his hips are
  neckUp: 3, // the same while he cheers
  sway: 4, // how far he leans, twists, sinks and shifts
  mind: 5, // when he starts to cheer, how closely he follows the ball, his side, how far he turns
  hands: 6, // how far they go: left up and forward, right up; whether the right one pumps
};
const ROWS = Object.keys(COLUMN).length;
// The columns before the first man's: 0 stands still, the others are STICK_SLOTS.
const FIRST_MAN = 7;
const COLUMNS = 64;
// How far to each side a coach paces (yards), as in idle() in sideline.js;
// how high the tallest man reaches when he cheers, and the tallest stick is.
const PACES = 0.85;
const REACH = 2.7;
const STICKS_TOP = 4.4;

const PLACE_GLSL = `
  attribute vec4 who; // His column; 1 for his head, 1 for the shade under him.
  uniform highp sampler2D uWho;
  vec4 column(int row) { return texelFetch(uWho, ivec2(int(who.x + 0.5), row), 0); }
`;

// How people on a sideline move: what idle() and cheering() in sideline.js
// say, for every point of them at once. `limb` is how far a point goes with
// his shoulders, with his hips, with an arm (left below 0, right above) and
// with a leg.
const MOVE_GLSL = `
  attribute vec4 limb;
  attribute vec3 cheerPosition;
  attribute vec3 cheerNormal;
  uniform vec2 uCast; // How far a man's shade runs from his feet, away from the sun.
  uniform float uNow; uniform float uBall; uniform vec2 uCheer; // The side cheering (0 for none), and for how long.
  mat2 turned(float a) { float c = cos(a); float s = sin(a); return mat2(c, s, -s, c); }
  void move(inout vec3 p, inout vec3 n) {
    vec4 at = column(${COLUMN.at});
    if (who.x < ${FIRST_MAN}.0 - 0.5) { p.xy += at.xy; return; }
    vec4 beat = column(${COLUMN.beat});
    vec4 neck = column(${COLUMN.neck});
    vec4 sway = column(${COLUMN.sway});
    vec4 mind = column(${COLUMN.mind});
    vec4 hands = column(${COLUMN.hands});
    float side = mind.z;
    float up = 0.0;
    if (uCheer.x != 0.0 && uCheer.x == side) {
      up = smoothstep(0.0, ${CHEER.rises.toFixed(3)}, uCheer.y - mind.x);
      p = mix(p, cheerPosition, up);
      n = mix(n, cheerNormal, up);
      neck = mix(neck, column(${COLUMN.neckUp}), up);
    }
    float rate = uNow * 6.2831853;
    float s1 = sin(rate * beat.y + beat.x);
    float s2 = sin(rate * (beat.y * 0.53 + 0.08) + beat.x * 1.7);
    float s3 = cos(rate * (beat.y * 1.4 + 0.12) + beat.x * 0.6);
    if (who.y > 0.5) {
      float want = clamp((uBall - at.y) / 15.0 * side, -0.72, 0.72);
      mat2 look = turned(-(mix(at.w, want, mind.y) + s2 * 0.09));
      mat2 nod = turned(-s1 * 0.035);
      p -= neck.xyz;
      p.xz = nod * p.xz; n.xz = nod * n.xz;
      p.xy = look * p.xy; n.xy = look * n.xy;
      p += neck.xyz;
    }
    mat2 twist = turned(s2 * sway.y * limb.x);
    p.xy = twist * p.xy; n.xy = twist * n.xy;
    p.x += (p.z - neck.w) * s1 * sway.x * limb.x;
    p.z += s3 * sway.z * limb.y;
    float arm = abs(limb.z);
    bool left = limb.z < 0.0;
    p.x += arm * (1.0 - up) * (left ? s1 * hands.y : 0.0);
    p.z += arm * (1.0 - up) * (left ? s1 * hands.x : s3 * hands.z);
    p.z += arm * up * ${CHEER.pumps.toFixed(3)} * (left ? 1.0 : hands.w) * sin((uCheer.y - mind.x) * 6.2831853 * beat.w);
    float turn = s2 * mind.w;
    float y = at.y + s2 * sway.w;
    if (beat.z > 0.0) {
      // A coach pacing: his feet pass each other and his hands swing.
      float pace = cos(uNow * beat.z + beat.x);
      float stride = sin(uNow * 5.2 + beat.x) * abs(pace);
      p.y += sign(limb.w) * stride * 0.14 * abs(limb.w);
      p.z += max(0.0, -sign(limb.w) * stride) * 0.08 * abs(limb.w);
      p.x += stride * 0.08 * limb.z;
      turn -= clamp(pace * 0.45, -0.45, 0.45) * side;
      y = clamp(at.y + sin(uNow * beat.z + beat.x) * ${PACES.toFixed(3)}, ${(TEAM_AREA.from + 0.8).toFixed(3)}, ${(TEAM_AREA.to - 0.8).toFixed(3)});
    }
    if (who.z < 0.5) {
      mat2 facing = turned(at.z + turn);
      p.xy = facing * p.xy; n.xy = facing * n.xy;
    }
    else {
      // The far half of his shade is drawn out along the sun's throw.
      vec2 way = normalize(uCast + 1e-4);
      float ahead = dot(p.xy, way);
      p.xy += uCast * smoothstep(-0.3, 0.5, ahead);
    }
    p.xy += vec2(at.x, y);
  }
`;

function sidelineMaterial(uniforms) {
  // (One pass, blended, for the soft shade under each man: it comes before
  // him in the index, so he is drawn over it.)
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true });
  m.customProgramCacheKey = () => "sideline";
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    // Rough, metal, how much it glows (a deeper shade of its color), and (1)
    // not lit at all.
    const shared = "varying vec4 vFinish;\nvarying vec2 vAt;";
    let v = shader.vertexShader;
    v = splice(v, "void main() {", `${shared}\nattribute vec4 finish;\nuniform float uDown;\n${PLACE_GLSL}${MOVE_GLSL}\nvoid main() {`);
    v = splice(v, "#include <beginnormal_vertex>", "vec3 objectNormal = normal;\nvec3 transformed = position;\nmove(transformed, objectNormal);");
    v = splice(v, "#include <begin_vertex>", "vFinish = finish;\nvAt = vec2(uv.x + uDown, uv.y);");
    shader.vertexShader = v;
    let f = shader.fragmentShader;
    f = splice(f, "void main() {", `${shared}\nuniform sampler2D uDigits;\nvoid main() {\nbool plain = vFinish.w > 0.5;`);
    f = splice(f, "#include <map_fragment>", "vec3 digit = texture2D(uDigits, vAt).rgb;\nif (plain) diffuseColor.rgb *= digit;");
    f = splice(f, "#include <roughnessmap_fragment>", "float roughnessFactor = vFinish.x;");
    f = splice(f, "#include <metalnessmap_fragment>", "float metalnessFactor = vFinish.y;");
    f = splice(f, "#include <emissivemap_fragment>", "totalEmissiveRadiance += pow(diffuseColor.rgb, vec3(1.35)) * vFinish.z;");
    f = splice(f, "#include <opaque_fragment>", "if (plain) outgoingLight = diffuseColor.rgb;\n#include <opaque_fragment>");
    f = splice(f, "#include <tonemapping_fragment>", "if (plain) gl_FragColor.rgb = outgoingLight;", true);
    shader.fragmentShader = f;
  };
  return m;
}

// [rough, metal, glows, plain]
const FINISH = {
  cloth: [0.8, 0, 0, 0],
  skin: [0.6, 0, 0, 0],
  shoe: [0.5, 0, 0, 0],
  shell: [0.25, 0, 0, 0],
  stripe: [0.3, 0, 0, 0],
  mask: [0.5, 0.3, 0, 0],
  seat: [0.45, 0.5, 0, 0],
  frame: [0.6, 0.4, 0, 0],
  orange: [0.42, 0, 0.34, 0],
  white: [0.45, 0, 0.16, 0],
  black: [0.55, 0, 0, 0],
  chain: [0.35, 0.75, 0, 0],
  plain: [1, 0, 0, 1],
};

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const along = (a, d, k) => [a[0] + d[0] * k, a[1] + d[1] * k, a[2] + d[2] * k];
const unit = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const mix = (a, b, k) => a + (b - a) * k;

// A small rigid shape ({ p, n, index }: points, normals, triangles) from its
// points, each normal the mean of the faces round it.
function solid(p, index) {
  const n = p.map(() => [0, 0, 0]);
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i], index[i + 1], index[i + 2]];
    const f = cross(minus(p[b], p[a]), minus(p[c], p[a]));
    for (const v of [a, b, c]) n[v] = along(n[v], f, 1);
  }
  return { p, n: n.map(unit), index };
}

// A ball in `cols` slices, with a ring at each of `rings` (radians down
// from the top), closed over the top and, with `closed`, underneath. Points
// are [forward, left, up]. `open` leaves out the panes it says yes to, and
// `shape` moves each point.
function ball(cols, rings, { closed = false, open = null, shape = (q) => q, first = 0 } = {}) {
  const p = [[0, 0, 1]];
  for (const r of rings)
    for (let j = 0; j < cols; j++) {
      const a = ((j + first) / cols) * Math.PI * 2;
      p.push([Math.sin(r) * Math.cos(a), Math.sin(r) * Math.sin(a), Math.cos(r)]);
    }
  const index = [];
  for (let j = 0; j < cols; j++) {
    const k = (j + 1) % cols;
    index.push(0, 1 + j, 1 + k);
    for (let i = 0; i < rings.length - 1; i++) {
      if (open && open(i, j)) continue;
      const a = 1 + i * cols;
      index.push(a + j, a + cols + j, a + k, a + k, a + cols + j, a + cols + k);
    }
  }
  if (closed) {
    const last = 1 + (rings.length - 1) * cols;
    for (let j = 0; j < cols; j++) index.push(p.length, last + ((j + 1) % cols), last + j);
    p.push([0, 0, -1]);
  }
  return solid(p.map(shape), index);
}

// A bar through `points`, three-sided.
function bar(points, r) {
  const p = [];
  const index = [];
  const whole = unit(minus(points[points.length - 1], points[0]));
  const ref = Math.abs(whole[2]) > 0.7 ? [1, 0, 0] : [0, 0, 1];
  points.forEach((c, i) => {
    const T = unit(minus(points[Math.min(points.length - 1, i + 1)], points[Math.max(0, i - 1)]));
    const X = unit(cross(T, ref));
    const Y = cross(T, X);
    for (let j = 0; j < 3; j++) {
      const a = (j / 3) * Math.PI * 2;
      p.push(along(along(c, X, Math.cos(a) * r), Y, Math.sin(a) * r));
      if (i === points.length - 1) continue;
      const b = i * 3;
      const k = (j + 1) % 3;
      index.push(b + j, b + k, b + 3 + j, b + k, b + 3 + k, b + 3 + j);
    }
  });
  return solid(p, index);
}

function together(solids) {
  const out = { p: [], n: [], index: [] };
  for (const s of solids) {
    for (const i of s.index) out.index.push(i + out.p.length);
    out.p.push(...s.p);
    out.n.push(...s.n);
  }
  return out;
}

// What the people are put together from, besides their tubes (see `sculpt`):
// heads in units of a helmet's radius, hands and shoes in yards, with "up"
// along the fingers and toward the toe. The helmet is bodies.js's, drawn with
// a tenth of the triangles: open at the face, down over the nape at the back.
function peopleParts() {
  const helmet = (q, out = 1) => {
    const low = Math.min(1, Math.max(0, (-0.42 - q[2]) / 0.3)) * Math.min(1, Math.max(0, (0.15 - q[0]) / 0.5));
    const r = Math.hypot(q[0], q[1]);
    const k = r > 1e-6 ? 1 + (Math.max(r, 0.86) / r - 1) * low : 1;
    return [q[0] * k * 1.1 * out, q[1] * k * 0.97 * out, q[2] * out];
  };
  const HELMET = [0.45, 0.85, 1.2, 1.38, 1.75, 2.1, 2.45];
  const rows = [[-0.02, 1.32, 0], [-0.34, 1.26, 0.06], [-0.64, 1.02, 0.1]];
  const cage = (a, up, push) => {
    const tuck = Math.max(0, Math.abs(a) - 0.84) * 0.19;
    return [Math.cos(a) * 1.11 + push * Math.max(0, Math.cos(a)), Math.sin(a) * 1.09 * (0.91 - tuck), up];
  };
  const stripe = [];
  const stripeIndex = [];
  for (let i = 0; i <= 10; i++) {
    const a = 0.3 + (i / 10) * (Math.PI + 0.62);
    for (const s of [1, -1]) stripe.push(helmet(unit([Math.cos(a), s * 0.115, Math.sin(a)]), 1.035));
    if (i < 10) stripeIndex.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  }
  const bill = [];
  const billIndex = [];
  for (let i = 0; i <= 4; i++) {
    const a = (i / 4 - 0.5) * 1.9;
    bill.push([Math.cos(a) * 0.82, Math.sin(a) * 0.78, 0.2], [Math.cos(a) * 0.82 + 0.5 * Math.cos(a * 0.85), Math.sin(a) * 0.74, 0.1 + 0.05 * Math.cos(a)]);
    if (i < 4) {
      const [a0, b0, a1, b1] = [i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 3];
      billIndex.push(a0, b0, a1, a1, b0, b1);
    }
  }
  const under = solid(bill, billIndex.map((_, i) => billIndex[i - (i % 3) + (2 - (i % 3))]));
  return {
    helmet: ball(12, HELMET, { first: 0.5, open: (i, j) => i >= 3 && (j < 1 || j > 9), shape: (q) => helmet(q) }),
    lining: ball(8, [0.7, 1.3, 1.9, 2.5], { closed: true }),
    cage: together([
      ...rows.map(([up, half, push]) => bar([0, 1, 2, 3, 4, 5].map((i) => cage(-half + (2 * half * i) / 5, up, push)), 0.05)),
      ...[-0.3, 0.3].map((y) => bar([[1.06, y, -0.02], [1.12, y, -0.34], [1.12, y, -0.64]], 0.045)),
      ...[-1, 1].map((s) => bar(rows.map(([up, half, push]) => cage(s * half, up, push)), 0.045)),
    ]),
    stripe: solid(stripe, stripeIndex),
    face: ball(9, [0.6, 1.1, 1.6, 2.1, 2.6], { closed: true }),
    hair: ball(9, [0.5, 0.95, 1.35, 1.75], {}),
    cap: together([ball(10, [0.5, 0.95, 1.4], {}), solid(bill, billIndex), under]),
    hand: ball(5, [0.8, 1.6, 2.4], { closed: true, shape: (q) => [q[0] * 0.03, q[1] * 0.045, q[2] * 0.082 + 0.055] }),
    // (Flat underneath; a heel, and lower toward the toe.)
    shoe: ball(6, [0.65, 1.3, 1.95, 2.6], { closed: true, first: 0.5, shape: (q) => [Math.max(-0.05, q[0] * (q[2] > 0.2 ? 0.05 : 0.07) - 0.006), q[1] * 0.052, q[2] * 0.142] }),
  };
}

// [how far along the limb or up the spine (yards), its radius (or half its
// width and half its depth), how far toward the front]: the outline of
// bodies.js's players in half the rings.
const LEG_RINGS = [[-0.01, 0.098, 0], [0.1, 0.12, 0], [0.28, 0.108, 0.008], [0.46, 0.081, 0.004], [0.575, 0.07, -0.002], [0.71, 0.082, -0.017], [0.8, 0.07, -0.009], [0.9, 0.061, -0.002], [1, 0.055, 0]];
const ARM_RINGS = [[-0.045, 0, 0], [0, 0.072, 0], [0.09, 0.084, 0], [0.215, 0.078, 0], [0.255, 0.075, 0], [0.33, 0.069, 0], [0.4, 0.063, 0], [0.51, 0.051, 0], [0.66, 0.057, 0], [0.9, 0.042, 0], [1, 0.036, 0]];
const TORSO_RINGS = [[-0.112, 0, 0, -0.008], [-0.078, 0.142, 0.112, -0.014], [0, 0.161, 0.122, -0.015], [0.07, 0.153, 0.111, -0.006], [0.2, 0.158, 0.11, 0.003], [0.34, 0.192, 0.128, 0.012], [0.46, 0.24, 0.146, 0.015], [0.545, 0.294, 0.151, 0.008], [0.6, 0.272, 0.134, 0.002], [0.63, 0.12, 0.092, 0], [0.645, 0.084, 0.077, 0], [0.72, 0.066, 0.066, 0]];
const HAIR = ["#15110e", "#241812", "#3a2718", "#0f0f10", "#5a4630"];

// One man as arrays of points: his joints (see solve in rig.js) with the
// clothes on.
function sculpt(it, J, parts) {
  const out = { position: [], normal: [], color: [], finish: [], limb: [], head: [], index: [] };
  const tint = new THREE.Color();
  const b = it.build;
  const u = it.uni;
  const dress = dressOf(it.p, u);
  const k = J.k;
  // A point `a`, `b` and `c` along X, Y and Z from `at`, and its normal.
  const point = (at, X, Y, Z, a, b, c, na, nb, nc, finish, limb, head = 0) => {
    const nx = X[0] * na + Y[0] * nb + Z[0] * nc;
    const ny = X[1] * na + Y[1] * nb + Z[1] * nc;
    const nz = X[2] * na + Y[2] * nb + Z[2] * nc;
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    out.position.push(at[0] + X[0] * a + Y[0] * b + Z[0] * c, at[1] + X[1] * a + Y[1] * b + Z[1] * c, at[2] + X[2] * a + Y[2] * b + Z[2] * c);
    out.normal.push(nx / l, ny / l, nz / l);
    out.color.push(tint.r, tint.g, tint.b, 1);
    out.finish.push(finish[0], finish[1], finish[2], finish[3]);
    out.limb.push(limb[0], limb[1], limb[2], limb[3]);
    out.head.push(head);
    return out.head.length - 1;
  };
  // A tube through `rings` ({ c, X, F, rx, rz, oz, limb }), with an edge
  // wherever the paint (`paint(i)`: [color, finish] from ring i on) changes.
  const tube = (rings, sides, paint) => {
    let from = 0;
    let worn = "";
    const ring = (r, finish) => {
      const first = out.head.length;
      const tip = r.rx === 0;
      for (let j = 0; j < (tip ? 1 : sides); j++) {
        const a = (j / sides) * Math.PI * 2;
        const c = Math.cos(a);
        const s = -Math.sin(a);
        point(r.c, r.X, r.F, r.tip, c * r.rx, s * r.rz + r.oz, 0, tip ? 0 : c * r.rz, tip ? 0 : s * r.rx, tip ? 1 : 0, finish, r.limb);
      }
      return first;
    };
    for (let i = 0; i < rings.length - 1; i++) {
      const [color, finish] = paint(i);
      if (color !== worn) {
        worn = color;
        tint.set(color);
        from = ring(rings[i], finish);
      }
      const to = ring(rings[i + 1], finish);
      for (let j = 0; j < sides; j++) {
        const n = (j + 1) % sides;
        if (rings[i].rx === 0) out.index.push(from, to + n, to + j);
        else out.index.push(from + j, from + n, to + j, from + n, to + n, to + j);
      }
      from = to;
    }
  };
  // A two-bone limb: straight along each bone and round its joint, bent in
  // the plane its bones are in (or, straight, across `ref`).
  const limb = (A, B, C, table, sides, ref, radius, at, paint) => {
    const [L1, L2] = [Math.hypot(...minus(B, A)), Math.hypot(...minus(C, B))];
    const [u1, u2] = [unit(minus(B, A)), unit(minus(C, B))];
    let X = cross(u1, u2);
    if (Math.hypot(...X) < 0.05) X = along(ref, u1, -dot(ref, u1));
    else if (dot(X, ref) < 0) X = X.map((v) => -v);
    X = unit(X);
    const soft = Math.min(L1, L2) * 0.3;
    const rings = table.map(([t, r, oz]) => {
      const d = t * (L1 + L2);
      let c;
      let T;
      if (d < L1 - soft) [c, T] = [along(A, u1, d), u1];
      else if (d > L1 + soft) [c, T] = [along(B, u2, d - L1), u2];
      else {
        const q = (d - (L1 - soft)) / (2 * soft);
        c = along(along(B, u1, -soft * (1 - q) * (1 - q)), u2, soft * q * q);
        T = unit(along(u1.map((v) => v * (1 - q)), u2, q));
      }
      const rad = r * radius(t) * k;
      return { c, X, F: cross(X, T), rx: rad, rz: rad, oz: oz * k, limb: at(Math.max(0, Math.min(1, t))), tip: u1.map((v) => -v) };
    });
    tube(rings, sides, paint);
  };
  // A rigid part at `at`, its forward, left and up along X, Y and Z.
  const rigid = (s, at, X, Y, Z, size, color, finish, limb, head = 0) => {
    tint.set(color);
    const first = out.head.length;
    s.p.forEach((q, i) => {
      const n = s.n[i];
      point(at, X, Y, Z, q[0] * size[0], q[1] * size[1], q[2] * size[2], n[0] / size[0], n[1] / size[1], n[2] / size[2], finish, limb, head);
    });
    for (const i of s.index) out.index.push(first + i);
  };

  const cloth = FINISH.cloth;
  const thigh = b.thigh ?? b.limb;
  const calf = 0.55 * b.limb + 0.45 * thigh;
  for (const [i, side] of [[0, -1], [1, 1]]) {
    const L = J.legs[i];
    limb(L.hip, L.knee, L.ankle, LEG_RINGS, 6, J.hipRight, (t) => mix(thigh, calf, Math.max(0, Math.min(1, (t - 0.38) / 0.2))), (t) => [0, 1 - t, 0, side * t], (g) => [g < 4 ? u.pants : g === 7 && dress.spat ? dress.spatColor : g > 5 && dress.twoToneSock ? "#f2f1ec" : u.socks, cloth]);
    const toe = unit(minus(L.toe, L.ankle));
    const across = unit(cross(toe, [0, 0, 1]));
    const mid = along(L.ankle, minus(L.toe, L.ankle), 0.5);
    mid[2] = Math.max(0.054 * k, mid[2] - 0.02 * k);
    rigid(parts.shoe, mid, cross(across, toe), across, toe, [k, k * b.limb, k], dress.cleat, FINISH.shoe, [0, 0, 0, side]);

    const A = J.arms[i];
    const sleeve = i ? dress.sleeveR : dress.sleeveL;
    const tape = i ? dress.tapeR : dress.tapeL;
    const skin = (g) => {
      if (g === 9 && tape) return tape;
      if (sleeve === "full" || (sleeve === "three_quarter" && g < 8) || (sleeve === "elbow" && (g === 6 || g === 7)) || (sleeve === "bicep" && g === 5)) return dress.sleeveColor;
      return dress.skin;
    };
    limb(A.sh, A.elbow, A.hand, ARM_RINGS, 5, J.right, () => b.limb, (t) => [1 - t, 1 - t, side * t, 0], (g) => (g < 3 ? [u.jersey, cloth] : g === 3 ? [u.trim || u.jersey, cloth] : [skin(g), cloth]));
    const fingers = unit(minus(A.hand, A.elbow));
    let palm = cross(fingers, [0, 0, 1]);
    if (Math.hypot(...palm) < 0.1) palm = cross(fingers, [1, 0, 0]);
    palm = unit(palm);
    rigid(parts.hand, along(A.hand, fingers, -0.012 * k), palm, cross(fingers, palm), fingers, [k, k, k], (i ? dress.gloveR : dress.gloveL) || dress.skin, FINISH.skin, [0, 0, side, 0]);
  }

  const T = J.spine;
  const belly = b.belly ?? 0;
  const pad = b.pad ?? 0.6;
  const left = [J.right, J.hipRight].map((v) => v.map((q) => -q));
  tube(TORSO_RINGS.map(([t, w, d, oz]) => {
    const e = THREE.MathUtils.smoothstep(t, 0, DIM.torso);
    const X = unit(along(left[1].map((v, i) => mix(v, left[0][i], e)), T, -dot(left[1].map((v, i) => mix(v, left[0][i], e)), T)));
    const middle = Math.sin(Math.max(0, Math.min(1, (t + 0.06) / 0.46)) * Math.PI) ** 1.3;
    const pads = (pad - 0.6) * Math.max(0, Math.min(1, (t - 0.36) / 0.22));
    return { c: along(J.pelvis, T, t * k), X, F: cross(X, T), rx: w * b.w * (1 + belly * 0.24 * middle) * (1 + pads * 0.26) * k, rz: d * b.d * (1 + belly * 0.28 * middle) * (1 + pads * 0.28) * k, oz: oz * k, limb: [e, 1, 0, 0], tip: T.map((v) => -v) };
  }), 10, (g) => (g < 3 ? [u.pants, cloth] : g < 9 ? [u.jersey, cloth] : g === 9 ? [u.trim || u.jersey, cloth] : [dress.skin, FINISH.skin]));

  const hr = 0.15 * k * (0.97 + b.w * 0.03);
  const X = unit(J.headFwd);
  const Y = unit(cross(J.headUp, X));
  const Z = cross(X, Y);
  const head = (s, forward, up, size, color, finish) => rigid(s, along(along(J.head, X, forward * hr), Z, up * hr), X, Y, Z, size.map((v) => v * hr), color, finish, [1, 1, 0, 0], 1);
  if (it.head) {
    head(parts.face, 0, -0.06, [0.75, 0.75, 0.79], dress.skin, FINISH.skin);
    if (it.head === "cap") head(parts.cap, -0.02, 0.12, [0.84, 0.8, 0.74], u.cap || u.helmet, FINISH.cloth);
    else head(parts.hair, -0.09, 0, [0.8, 0.79, 0.85], u.hair || HAIR[b.seed % HAIR.length], FINISH.cloth);
  } else {
    head(parts.helmet, 0, 0, [1, 1, 1], u.helmet, FINISH.shell);
    head(parts.stripe, 0, 0, [1, 1, 1], u.stripe, FINISH.stripe);
    head(parts.cage, 0, 0, [1, 1, 1], u.mask, FINISH.mask);
    tint.set(dress.skin).multiplyScalar(0.55);
    head(parts.lining, 0.12, -0.14, [0.8, 0.78, 0.8], tint.clone(), FINISH.skin);
  }
  return out;
}

// Which columns of the texture the sticks have, and the chain with its clip.
const STICK_SLOTS = { back: 1, front: 2, nearFront: 3, marker: 4, nearMarker: 5, chain: 6 };
const ORANGE = "#ff6b14";
const WHITE = "#f7f8fa";
const BLACK = "#111318";

// The boxes of a stick or a down marker, from its foot:
// [size, height of its middle, color, finish, throws a shadow].
function stickBoxes(kind) {
  const h = kind === "front" ? STICKS.pole : STICKS.pole - 0.1;
  const pole = [
    [[0.085, 0.085, h], h / 2, ORANGE, "orange", true],
    [[0.11, 0.11, 0.48], 0.24, WHITE, "white"],
  ];
  if (kind === "back") return [...pole, [[0.11, 0.56, 0.66], h + 0.3, ORANGE, "orange", true], [[0.125, 0.58, 0.14], h + 0.3, BLACK, "black"]];
  if (kind === "front") {
    const [tw, th] = STICKS.target;
    const mid = h + th * 0.46;
    return [...pole, [[0.13, tw, th], mid, WHITE, "white", true], [[0.15, tw - 0.14, th - 0.14], mid, ORANGE, "orange"], [[0.165, tw - 0.12, 0.16], mid, BLACK, "black"]];
  }
  const [bw, bh] = STICKS.box;
  return [...pole, [[0.15, bw, bh], h + bh * 0.47, WHITE, "white", true], [[0.17, bw + 0.04, 0.12], h + bh + 0.03, ORANGE, "orange"]];
}

// The numbers 1 to 4 for the down markers, side by side.
function paintDowns() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 128;
  const g = c.getContext("2d");
  for (let d = 0; d < 4; d++) {
    const ox = d * 128;
    g.fillStyle = "#0e1116";
    g.fillRect(ox, 0, 128, 128);
    g.strokeStyle = "#f7f8fa";
    g.lineWidth = 8;
    g.strokeRect(ox + 4, 4, 120, 120);
    g.fillStyle = "#ff7a1c";
    g.fillRect(ox + 8, 8, 112, 16);
    g.fillStyle = "#ffffff";
    g.font = sign(108);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(String(d + 1), ox + 64, 76);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const BENCH_BOXES = BENCHES.flatMap((b) => [
  { y: b.y, z: 0.5, size: [0.46, b.long, 0.08], color: "#aeb3ba", finish: "seat" },
  { y: b.y, z: 0.78, back: 0.3, size: [0.07, b.long, 0.26], color: "#8f959d", finish: "seat" },
  ...[-0.4, 0, 0.4].map((a) => ({ y: b.y + a * b.long, z: 0.23, size: [0.36, 0.07, 0.46], color: "#3a3e45", finish: "frame" })),
  ...[-0.4, 0.4].map((a) => ({ y: b.y + a * b.long, z: 0.6, back: 0.3, size: [0.05, 0.07, 0.3], color: "#3a3e45", finish: "frame" })),
]);
// What stands behind the benches, between them and the wall: a drinks
// table with coolers and equipment trunks.
const PROP_BOXES = [
  ...[44, 56].flatMap((y) => [
    { y, z: 0.8, back: 1.2, size: [0.8, 2.4, 0.08], color: "#d8dade", finish: "cloth" },
    { y, z: 0.4, back: 1.2, size: [0.7, 2.3, 0.76], color: "team", finish: "cloth" },
    ...[-0.6, 0.6].flatMap((a) => [
      { y: y + a, z: 1.14, back: 1.2, size: [0.5, 0.5, 0.6], color: "#b8693a", finish: "cloth" },
      { y: y + a, z: 1.48, back: 1.2, size: [0.54, 0.54, 0.08], color: "#e6e6e2", finish: "cloth" },
    ]),
  ]),
  ...[32.6, 33.9, 67.4, 68.7].flatMap((y) => [
    { y, z: 0.45, back: 1.3, size: [0.9, 1.15, 0.9], color: "#2c3038", finish: "frame" },
    { y, z: 0.93, back: 1.3, size: [0.92, 1.17, 0.06], color: "#8d939c", finish: "frame" },
  ]),
];

// The mesh of both sidelines: { geometry, parts }, the parts in the order
// they are in its index: everyone and everything behind the home sideline,
// the sticks on it, the sticks on the visitors', and everyone behind that.
function buildSidelines(people) {
  // Each shape's numbers as they come, put end to end when all are in.
  const got = { position: [], normal: [], cheerPosition: [], cheerNormal: [], color: [], finish: [], limb: [], who: [], uv: [] };
  const index = [];
  let points = 0;
  const put = (shape, corners, up = shape) => {
    const count = shape.position.length / 3;
    for (const key of ["position", "normal", "color", "finish", "limb", "who"]) got[key].push(shape[key]);
    got.cheerPosition.push(up.position);
    got.cheerNormal.push(up.normal);
    got.uv.push(shape.uv || new Float32Array(count * 2));
    for (const i of corners) index.push(points + i);
    points += count;
  };
  const same = (count, values) => Array.from({ length: count * values.length }, (_, i) => values[i % values.length]);
  const tint = new THREE.Color();
  const shape = (geo, slot, color, finish, uv = null) => {
    const { position, normal } = geo.attributes;
    const n = position.count;
    tint.set(color);
    put({ position: position.array, normal: normal.array, color: same(n, [tint.r, tint.g, tint.b, 1]), finish: same(n, FINISH[finish]), limb: same(n, [0, 0, 0, 0]), who: same(n, [slot, 0, 0, 0]), uv }, geo.index.array);
    geo.dispose();
  };
  const stick = (name, kind) => {
    for (const [size, z, color, finish] of stickBoxes(kind)) shape(new THREE.BoxGeometry(...size).translate(0, 0, z), STICK_SLOTS[name], color, finish);
    if (kind !== "marker") return;
    const [bw, bh] = STICKS.box;
    for (const way of [-1, 1]) {
      const face = new THREE.PlaneGeometry(bw - 0.06, bh - 0.06).rotateX(Math.PI / 2).rotateZ((way * Math.PI) / 2);
      const quarter = face.attributes.uv.array.map((v, i) => (i % 2 ? v : v / 4));
      shape(face.translate(way * 0.078, 0, STICKS.pole - 0.1 + bh * 0.47), STICK_SLOTS[name], "#ffffff", "plain", quarter);
    }
  };
  // The soft shade a man stands in.
  const shade = (slot) => {
    const around = 12;
    const position = [];
    const color = [];
    for (const [rx, ry, dark] of [[0.36, 0.34, 0.42], [0.66, 0.62, 0]])
      for (let i = 0; i < around; i++) {
        const w = (i / around) * Math.PI * 2;
        position.push(Math.cos(w) * rx, Math.sin(w) * ry, 0.02);
        color.push(0, 0, 0, dark);
      }
    const corners = [];
    for (let i = 0; i < around; i++) {
      const j = (i + 1) % around;
      if (i > 1) corners.push(0, i - 1, i);
      corners.push(i, around + i, around + j, i, around + j, j);
    }
    const n = around * 2;
    put({ position, color, normal: same(n, [0, 0, 1]), finish: same(n, FINISH.plain), limb: same(n, [0, 0, 0, 0]), who: same(n, [slot, 0, 1, 0]) }, corners);
  };
  const parts = people && peopleParts();
  const man = (it, n) => {
    const rest = sculpt(it, solve(easy(it.pose), STOOD, it.build), parts);
    const up = sculpt(it, solve(easy(cheerPose(people, n)), STOOD, it.build), parts);
    put({ ...rest, who: rest.head.flatMap((head) => [FIRST_MAN + n, head, 0, 0]) }, rest.index, up);
  };
  const crowd = (side) => {
    if (!people) return;
    const own = people.map((it, n) => [it, n]).filter(([it]) => sideOf(it) === side);
    for (const [, n] of own) shade(FIRST_MAN + n);
    for (const [it, n] of own) man(it, n);
    const team = teamColor(own);
    for (const b of [...BENCH_BOXES, ...PROP_BOXES]) shape(new THREE.BoxGeometry(...b.size).translate(benchX(side) + side * (b.back || 0), b.y, b.z), 0, b.color === "team" ? team : b.color, b.finish);
  };
  const parted = [];
  const part = (name, draw) => {
    const start = index.length;
    draw();
    parted.push({ name, start, end: index.length, box: new THREE.Box3(), on: index.length > start });
  };
  part("home", () => crowd(-1));
  part("homeSticks", () => {
    stick("nearFront", "front");
    stick("nearMarker", "marker");
  });
  part("awaySticks", () => {
    stick("back", "back");
    stick("front", "front");
    stick("marker", "marker");
    shape(new THREE.BoxGeometry(0.055, 10, 0.03).translate(0, 0, 0.03), STICK_SLOTS.chain, "#9aa0aa", "chain");
    shape(new THREE.BoxGeometry(0.12, 0.22, 0.08).translate(0, 0, 0.05), STICK_SLOTS.chain, ORANGE, "orange");
  });
  part("away", () => crowd(1));

  const g = new THREE.BufferGeometry();
  const attribute = (key, size, To, one = 1) => {
    const all = new To(points * size);
    let o = 0;
    for (const values of got[key]) for (let i = 0; i < values.length; i++) all[o++] = one === 1 ? values[i] : Math.round(values[i] * one);
    g.setAttribute(key, new THREE.BufferAttribute(all, size, one !== 1));
  };
  for (const key of ["position", "normal", "cheerPosition", "cheerNormal"]) attribute(key, 3, Float32Array);
  attribute("color", 4, Float32Array);
  attribute("uv", 2, Float32Array);
  attribute("finish", 4, Uint8Array, 255);
  attribute("limb", 4, Int8Array, 127);
  attribute("who", 4, Uint8Array);
  g.setIndex(index);
  return { geometry: g, parts: parted };
}

const teamColor = (own) => {
  const one = own.find(([it]) => it.role === "player") || own[0];
  return one ? mixHex(one[0].uni.jersey, "#2e323a", 0.5) : "#3a3e46";
};

// Stand-ins for the sideline on the low rungs, drawn with the bowl so that
// they cost no draw of their own: three crossed pairs of cards a man.
const STAND_INS = COLUMNS - FIRST_MAN;
const MAN_CARDS = 6;
const BENCH_CARDS = 2 * BENCHES.length;
const CARD_INDEX = [0, 1, 2, 2, 1, 3];

// Writes the cards for `people` into `g` from corner `first` on, and
// returns how many there are.
function writeStandIns(g, first, people) {
  const { position, normal, uv, look, open } = g.attributes;
  const tint = new THREE.Color();
  let n = 0;
  // A card from height z0 to z1, `w0` and `w1` half as wide along (ax, ay).
  const card = (x, y, ax, ay, z0, z1, w0, w1, color, facing, low) => {
    tint.set(color);
    for (let k = 0; k < 4; k++) {
      const v = first + n * 4 + k;
      const [s, top] = [k & 1 ? 1 : -1, k >> 1];
      const w = (top ? w1 : w0) * s;
      position.setXYZ(v, x + ax * w, y + ay * w, top ? z1 : z0);
      normal.setXYZ(v, facing * 0.7, 0, 0.714);
      uv.setXY(v, tint.r, tint.g);
      look.setW(v, Math.round(tint.b * 255));
      open.setX(v, top ? 1 : low);
    }
    n++;
  };
  for (const it of people.slice(0, STAND_INS)) {
    const st = it.pose.stance;
    const k = st === "sit" || st === "sitBack" || st === "kneel" || st === "knees" ? 0.72 : 1;
    const facing = -sideOf(it);
    for (const [z0, z1, w0, w1, color, low] of [[0, 1.0, 0.17, 0.2, it.uni.pants, 0.6], [0.98, 1.62, 0.2, 0.3, it.uni.jersey, 0.8], [1.62, 1.94, 0.12, 0.12, it.head ? "#8a6a55" : it.uni.helmet, 0.9]])
      for (const s of [-1, 1]) card(it.p.x, it.p.y, 0.6 * s, 0.8, z0 * k, z1 * k, w0, w1, color, facing, low);
  }
  for (const side of [-1, 1]) {
    const team = teamColor(people.filter((it) => sideOf(it) === side).map((it) => [it]));
    for (const b of BENCHES) card(benchX(side), b.y, 0, 1, 0.05, 0.55, b.long / 2, b.long / 2, team, -side, 0.6);
  }
  for (const a of [position, normal, uv, look, open]) {
    a.clearUpdateRanges();
    a.addUpdateRange(first * a.itemSize, n * 4 * a.itemSize);
    a.needsUpdate = true;
  }
  return n;
}

const STOOD = { x: 0, y: 0, facing: 0 };
const easy = (pose) => ({ ...pose, headYaw: 0 });
const sideOf = (it) => (it.p.x < FIELD_WIDTH / 2 ? -1 : 1);
const benchX = (side) => (side < 0 ? 0 : FIELD_WIDTH) + side * BENCHES[0].off;

// What sets one man apart from the next in how he moves: the same two
// numbers idle() and cheering() in sideline.js give the n-th of them.
function temper(n) {
  return [((n * 2654435761) >>> 0) / 4294967296, ((n * 40503 + 977) % 251) / 251];
}

// When the n-th man starts to cheer (seconds after the whistle), and how
// often he pumps his arms.
function cheerBeat(it, n) {
  const [h, g] = temper(n);
  return [mix(CHEER.starts[0], CHEER.starts[1], h) + (it.role === "seated" ? CHEER.sits : 0), mix(CHEER.beats[0], CHEER.beats[1], g)];
}

// The n-th man with his arms up: cheering() at the end of his first pump,
// when his hands are neither up nor down.
function cheerPose(people, n) {
  const it = people[n];
  const [start, beat] = cheerBeat(it, n);
  const alone = [];
  alone[n] = it;
  return cheering(alone, sideOf(it), start + 1 / beat)[n].pose;
}

// The n-th man's column (see COLUMN), as idle() in sideline.js moves him.
function columnOf(people, n) {
  const it = people[n];
  const [h, g] = temper(n);
  const [start, beat] = cheerBeat(it, n);
  const { role, talks } = it;
  const { stance } = it.pose;
  const low = stance === "kneel" || stance === "knees";
  const paces = role === "coach" && (n % 5 === 0 || n % 5 === 3);
  const J = solve(easy(it.pose), STOOD, it.build);
  const cheer = cheerPose(people, n);
  const up = solve(easy(cheer), STOOD, it.build);
  let sway = [0.03, 0.05, 0.012, 0];
  let turn = 0;
  let hands = [0, 0, 0];
  if (role === "coach") {
    sway = [0.04, 0.11, 0.018, 0.08];
    turn = 0.1;
    hands = { sheet: [0.14, 0.06, 0], point: [0.16, 0, 0], headset: [0.07, 0, 0.08] }[stance] || [0.08, 0, 0.06];
  } else if (role === "player") {
    sway = [low ? 0.06 : 0.045, talks ? 0.18 : 0.11, low ? 0.025 : 0.02, low ? 0 : 0.07];
    if (!low) {
      turn = talks ? 0.18 : 0.09;
      hands = [talks ? 0.15 : 0.09, talks ? 0.09 : 0, 0.08];
    }
  } else if (role === "seated") {
    sway = [0.07, 0.1, 0, 0];
    hands = [0.04, 0, 0.04];
  }
  return {
    at: [it.p.x, it.p.y, it.p.facing, it.pose.headYaw || 0],
    beat: [h * Math.PI * 2, 0.22 + g * 0.24, paces ? 0.72 + g * 0.28 : 0, beat],
    neck: [...J.head, J.pelvis[2]],
    neckUp: [...up.head, up.pelvis[2]],
    sway,
    mind: [role === "chains" ? 1e6 : start, talks ? 0.3 : 0.78, sideOf(it), turn],
    hands: [...hands, cheer.hands[1][2] > 1.5 ? 1 : 0],
  };
}

// Cloud cover for the sky: r the shapes, g a finer layer that breaks them up.
function cloudTexture() {
  const S = 256;
  const a = tileNoise(S, 4, 6, 41);
  const b = tileNoise(S, 8, 4, 77);
  const data = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    data[i * 4] = a[i] * 255;
    data[i * 4 + 1] = b[i] * 255;
    data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

// The colors of the lit and the shaded side of a cloud under this sky.
function cloudTones(atm) {
  const { zenith, mid, horizon } = atm.sky;
  const lerp = (p, q, t) => p.map((v, i) => v + (q[i] - v) * t);
  if (atm.time === "night") return { lit: horizon.map((v) => v * 1.5), dark: zenith.map((v) => v * 1.2) };
  if (atm.rain || atm.snow) return { lit: lerp(horizon, [1, 1, 1], 0.15), dark: zenith.map((v) => v * 0.82) };
  if (atm.time === "dusk") return { lit: [1.0, 0.82, 0.62], dark: lerp(lerp(zenith, mid, 0.6), [0.66, 0.52, 0.5], 0.55) };
  return { lit: [0.98, 0.98, 0.97], dark: lerp(mid, [0.72, 0.76, 0.82], 0.6) };
}

export function createStadium({ scene, renderer, small = false, sidelines: hasSidelines = !small, calmCrowd = false, vibrant = false, cheerCrowd = true, finePoles = false, slim = null }) {
  const skyU = { uSun: { value: new THREE.Vector3(0, 0, 1) }, uZenith: { value: new THREE.Vector3() }, uMid: { value: new THREE.Vector3() }, uHorizon: { value: new THREE.Vector3() }, uGlow: { value: new THREE.Vector3() }, uGlowAmt: { value: 0 }, uWarm: { value: 0 }, uClouds: { value: cloudTexture() }, uCloud: { value: new THREE.Vector2() }, uCloudLit: { value: new THREE.Vector3() }, uCloudDark: { value: new THREE.Vector3() } };
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: skyU,
    vertexShader: "varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
    fragmentShader: `varying vec3 vDir; uniform vec3 uSun; uniform vec3 uZenith; uniform vec3 uMid; uniform vec3 uHorizon; uniform vec3 uGlow; uniform float uGlowAmt; uniform float uWarm;
      uniform sampler2D uClouds; uniform vec2 uCloud; uniform vec3 uCloudLit; uniform vec3 uCloudDark;
      void main(){
        vec3 d = normalize(vDir);
        float h = clamp(d.z, 0.0, 1.0);
        // The warm band reaches higher on the sun's side of the sky.
        float toward = dot(normalize(d.xy + 1e-5), normalize(uSun.xy + 1e-5)) * 0.5 + 0.5;
        float reach = 0.3 + uWarm * (0.26 + 0.24 * toward * toward);
        vec3 low = mix(uHorizon, mix(uHorizon, uMid, 0.2), uWarm * (1.0 - toward));
        vec3 c = mix(low, uMid, smoothstep(0.02 + uWarm * 0.16, reach, h));
        c = mix(c, uZenith, smoothstep(reach * 0.85, 1.0, h));
        float s = max(dot(d, uSun), 0.0);
        c += uGlow * uGlowAmt * (pow(s, 6.0) * 0.35 + pow(s, 24.0) * 0.6);
        // One soft layer of cloud on a flattened dome, fading into the haze.
        vec2 at = d.xy / (h + 0.16);
        vec2 n = texture2D(uClouds, at * vec2(0.2, 0.28) + 0.13).rg;
        float fine = texture2D(uClouds, at * 0.83 + 0.4).g;
        float body = n.r * 0.68 + fine * 0.32;
        float edge = 1.0 - uCloud.x;
        float cover = smoothstep(edge - 0.08, edge + 0.22, body) * smoothstep(0.05, 0.25, h);
        float lit = smoothstep(0.25, 0.75, 1.0 - n.g * 0.6 - (body - edge) * 1.2);
        c = mix(c, mix(uCloudDark, uCloudLit, lit), cover * uCloud.y);
        c += uGlow * uGlowAmt * pow(s, 1400.0) * 6.0 * (1.0 - cover * 0.6);
        if (d.z < 0.0) c = mix(uHorizon * 0.8, uHorizon * 0.25, smoothstep(0.0, -0.2, d.z));
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const skyBall = () => new THREE.SphereGeometry(1300, 24, 16);

  // --- THE MULTI-TIER BOWL ---
  const path = bowlPath(BOWL.hw, BOWL.hl, BOWL.rad, 96);
  const per = path.per;

  const maxAniso = renderer && renderer.capabilities && renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1;
  const bowlAniso = Math.min(4, maxAniso);
  const mkTex = (w, h, repeat = true, aniso = 1) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = aniso;
    if (repeat) {
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
    }
    return [c, t];
  };

  const [wallCanvas, wallTex] = mkTex(512, 128, true, 1);
  const [crowdCanvas, crowdTex] = mkTex(1024, 512, true, bowlAniso);
  const [upperCanvas, upperTex] = mkTex(1024, 512, true, bowlAniso);
  const [ribbonCanvas, ribbonTex] = mkTex(1024, 64, true, bowlAniso);
  const [suiteCanvas, suiteTex] = mkTex(512, 128, true, 1);
  const [boardCanvas, boardTex] = mkTex(1024, 320, false, 1);
  const [lampCanvas, lampTex] = mkTex(256, 128, false, 1);
  const [tunnelCanvas, tunnelTex] = mkTex(128, 128, false, 1);
  paintTunnel(tunnelCanvas);

  const batch = createBatch();
  const tints = new Float32Array(SURFACE_NAMES.length * 3).fill(1);
  const tint = new THREE.Color();
  const setTint = (surface, color, times = 1) => {
    tint.set(color).multiplyScalar(times).toArray(tints, SURFACE_NAMES.indexOf(surface) * 3);
  };
  for (const [name, s] of Object.entries(SURFACES)) if (s.color !== undefined) setTint(name, s.color);

  // Flags along the rim over the far end, clear of the videoboard, and a
  // streamer on top of each upright.
  const UPRIGHT_TOP = 3.33 + 11.6;
  const FLAG_Z = 42.6;
  const POLE = 6.5;
  const flagSpots = [];
  // (Between the videoboard and the light towers on either corner.)
  for (const s of [-1, 1])
    [0.22, 0.36, 0.5].forEach((a, i) => {
      const R = BOWL.rad + 45;
      flagSpots.push({ x: CENTER_X + s * (BOWL.hw - BOWL.rad + Math.sin(a) * R), y: 50 + BOWL.hl - BOWL.rad + Math.cos(a) * R, z: FLAG_Z + POLE, len: 4.2, tall: 2.6, phase: i * 1.7 + s, quick: 0.8, surface: i % 2 ? "flagB" : "flagA" });
    });
  const streamerSpots = (far) => [-1, 1].map((side) => ({ x: CENTER_X + side * 3.085, y: far ? 110 : -10, z: UPRIGHT_TOP, len: 2.2, tall: 0.26, phase: side + (far ? 0 : 2), quick: 2, surface: "streamer" }));
  const cloths = [];
  const cloth = (spot) => {
    const [geo, step] = clothShape(spot, cloths.length * CLOTH_STEPS + 1);
    cloths.push(spot);
    batch.add(geo, spot.surface, step, (i) => ((i % CLOTH_STEPS) % 2 ? 0.82 : 1));
  };

  // The goalpost behind the camera isn't drawn (see `update`), so the far
  // one comes first in the index and the near one last.
  const poles = finePoles ? createPoles() : null;
  const end = (m, z) => new THREE.Vector3(0, 0, z).applyMatrix4(m);
  const post = (far) => {
    if (poles) for (const { r, len, m } of goalpoles(far)) poles.add(end(m, -len / 2), end(m, len / 2), r, "post", far ? "far" : "near");
    else for (const g of goalpost(far)) batch.add(g, "post");
    // The padded base, six feet tall, with a band of the second color.
    const y = far ? 111.6 : -11.6;
    const sleeve = (r0, r1, z0, z1, surface) => batch.add(new THREE.CylinderGeometry(r1, r0, z1 - z0, 12, 1, true).rotateX(Math.PI / 2).translate(CENTER_X, y, (z0 + z1) / 2), surface, null, (_, z) => 0.7 + 0.3 * Math.min(1, z / 1.2));
    sleeve(PAD.r, PAD.r, 0, 1.45, "pad");
    sleeve(PAD.r, PAD.r, 1.45, 1.7, "padTrim");
    sleeve(PAD.r, PAD.r, 1.7, PAD.tall - 0.12, "pad");
    sleeve(PAD.r, 0.1, PAD.tall - 0.12, PAD.tall, "pad");
    streamerSpots(far).forEach(cloth);
  };
  post(true);
  const farPostEnd = batch.length;

  const wallTile = per / 24;
  const crowdTile = per / 16; // 32 seating sections around the bowl (~13.1 yd each)
  const ribbonTile = per / 12;
  const suiteTile = per / 18;

  const lean = thinned(path);
  // A ring whose sky light runs from `a` at its first edge to `b` at its second.
  const ring = (d0, h0, d1, h1, surface, a = 1, b = a, tile = wallTile, v0 = 0, v1 = 1) => batch.add(band(lean, d0, h0, d1, h1, tile, v1, v0), surface, null, (i) => (i & 1 ? b : a));
  // A deck of seats on the line from (d0, h0) to (d1, h1), broken by a
  // level cross-aisle and the wall behind it. `stops` are [share up the
  // deck, sky light]; the aisle sits astride the line, so the profile holds.
  const deck = (d0, h0, d1, h1, surface, aisle, stops) => {
    const D = (t) => d0 + (d1 - d0) * t;
    const Z = (t) => h0 + (h1 - h0) * t;
    const half = 0.75 / (d1 - d0);
    const [ta, tb] = [aisle - half, aisle + half];
    const za = Z(aisle) - 0.15;
    const all = [...stops, [ta, 1], [tb, 0.75]].sort((p, q) => p[0] - q[0]);
    const zAt = (t) => (t === ta ? za : Z(t));
    for (let i = 0; i < all.length - 1; i++) {
      const [[t0, o0], [t1, o1]] = [all[i], all[i + 1]];
      if (t0 === ta) {
        ring(D(ta), za, D(tb), za, "concrete", 0.6, 0.45);
        ring(D(tb), za, D(tb), Z(tb), "concrete", 0.45, 0.7);
      } else ring(D(t0), zAt(t0), D(t1), zAt(t1), surface, o0, o1, crowdTile, t0, t1);
    }
  };
  // On the low rungs the deck is one slope, and its cross-aisle the painted one.
  const seats = (d0, h0, d1, h1, surface, aisle, stops) => {
    if (!hasSidelines) return deck(d0, h0, d1, h1, surface, aisle, stops);
    batch.only("full", () => deck(d0, h0, d1, h1, surface, aisle, stops));
    batch.only("lean", () => {
      for (let i = 0; i < stops.length - 1; i++) {
        const [[t0, o0], [t1, o1]] = [stops[i], stops[i + 1]];
        ring(d0 + (d1 - d0) * t0, h0 + (h1 - h0) * t0, d0 + (d1 - d0) * t1, h0 + (h1 - h0) * t1, surface, o0, o1, crowdTile, t0, t1);
      }
    });
  };
  // Fine detail that the low rungs leave out.
  const fineOnly = (draw) => (hasSidelines ? batch.only("full", draw) : draw());

  // Lower padded field wall + thin front safety rail
  ring(0, 0, 0, 1.78, "wall", 0.72, 1);
  ring(0, 1.78, 0.4, 1.78, "concrete", 0.8);
  fineOnly(() => ring(0.25, 1.78, 0.25, 2.02, "rail", 0.9));
  // Lower seating tier, falling into shade under the deck above.
  seats(0.4, 1.7, 28, 15, "crowd", crossAt(CROWD_ROWS.lower), [[0, 0.92], [0.75, 1], [1, 0.45]]);
  // Mid-tier LED ribbon & club/suite glass
  ring(27.95, 15.75, 27.95, 16.95, "ribbon", 1, 1, ribbonTile);
  fineOnly(() => ring(27.95, 16.95, 27.7, 16.95, "concrete", 0.7));
  ring(27.7, 16.95, 27.7, 18.55, "suite", 1, 0.6, suiteTile);
  // The soffit that closes the gap under the upper deck.
  ring(27.7, 18.55, 26.5, 18.55, "canopy", 0.6, 0.9);
  // Upper seating tier, shaded under the canopy.
  seats(26.5, 19.2, 52, 38, "upper", crossAt(CROWD_ROWS.upper), [[0, 1], [0.7, 1], [1, 0.5]]);
  // Concrete architectural fascia (mid overhang, upper lip, upper parapet, canopy lip)
  ring(28, 15, 28, 15.75, "concrete", 0.5, 0.75);
  ring(26.5, 18.55, 26.5, 19.25, "concrete", 0.85, 1);
  ring(52, 38, 52, 40.9, "concrete", 0.4, 0.3);
  ring(44.2, 42.3, 44.2, 42.9, "concrete", 1);
  // Upper structural steel canopy overhang & exterior concrete skirt
  ring(52, 40.9, 44.2, 42.3, "canopy", 0.5, 1);
  ring(44.2, 42.9, 52.1, 41.2, "steel", 1);
  ring(52.1, 0, 52.1, 41.2, "concreteDark");

  // --- 3D ARCHITECTURAL LANDMARKS ---
  // A mouth into the dark, facing the field from `at`.
  const mouth = (at, w, h, z, yaw) => batch.panel(w, h, [at.x, at.y, z], [Math.PI / 2, 0, yaw], "tunnel");

  // 1) Six field-level player/access tunnels cutting cleanly down to ground
  // level (z = 0) through the padded field wall and recessed into the lower bowl.
  const fieldTunnels = [
    { x: CENTER_X - 15.5, y: 125, nx: 0, ny: 1 },
    { x: CENTER_X + 15.5, y: 125, nx: 0, ny: 1 },
    { x: CENTER_X - 15.5, y: -25, nx: 0, ny: -1 },
    { x: CENTER_X + 15.5, y: -25, nx: 0, ny: -1 },
    { x: -12, y: 8, nx: -1, ny: 0 },
    { x: FIELD_WIDTH + 12, y: 92, nx: 1, ny: 0 },
  ];
  const footed = (top) => (_, z) => 0.65 + 0.35 * Math.min(1, Math.max(0, z / top));
  for (const t of fieldTunnels) {
    const yaw = Math.atan2(t.ny, t.nx) - Math.PI / 2;
    const tx = -t.ny;
    const ty = t.nx;
    const w = 5.0;
    const h = 3.25;
    const off = (along, depth) => ({ x: t.x + tx * along + t.nx * depth, y: t.y + ty * along + t.ny * depth });
    mouth(off(0, -0.06), w - 0.1, h, h / 2, yaw);
    const top = off(0, 2.2);
    batch.box({ x: top.x, y: top.y, z: h + 0.25, sx: w + 0.85, sy: 4.8, sz: 0.6, rz: yaw }, "concrete", 0.95, "canopy");
    for (const s of [-1, 1]) {
      const pier = off(s * (w * 0.5 + 0.2), 2.2);
      batch.box({ x: pier.x, y: pier.y, z: h * 0.5, sx: 0.52, sy: 4.8, sz: h, rz: yaw }, "concrete", footed(h));
    }
    const hr = off(0, -0.1);
    batch.box({ x: hr.x, y: hr.y, z: h + 0.88, sx: w + 0.75, sy: 0.14, sz: 0.16, rz: yaw }, "rail");
  }

  // 2) Sixteen low-profile vomitories opening onto the lower bowl's cross-aisle.
  const VOMS = 16;
  const vomAt = 0.4 + 27.6 * crossAt(CROWD_ROWS.lower) + 0.7;
  for (let i = 0; i < VOMS; i++) {
    const pt = pathAt(path, (i + 0.25) / VOMS);
    const yaw = Math.atan2(pt.ny, pt.nx) - Math.PI / 2;
    const tx = -pt.ny;
    const ty = pt.nx;
    const zBase = 1.7 + 13.3 * crossAt(CROWD_ROWS.lower) - 0.2;
    const w = 3.8;
    const h = 1.8;
    const at = (along, depth) => ({ x: pt.x + tx * along + pt.nx * (vomAt + depth), y: pt.y + ty * along + pt.ny * (vomAt + depth) });
    mouth(at(0, 0.3), w - 0.1, h, zBase + h / 2, yaw);
    const cap = at(0, 2.0);
    batch.box({ x: cap.x, y: cap.y, z: zBase + h + 0.14, sx: w + 0.55, sy: 3.8, sz: 0.32, rz: yaw }, "concrete", 0.55, "canopy");
    for (const s of [-1, 1]) {
      const sideP = at(s * (w * 0.5 + 0.08), 2.0);
      fineOnly(() => batch.box({ x: sideP.x, y: sideP.y, z: zBase + h * 0.4, sx: 0.34, sy: 3.8, sz: h * 1.2, rz: yaw }, "concrete", (_, z) => (z < zBase + 0.5 ? 0.55 : 0.8)));
    }
  }

  // 3) 3D Lower-bowl aisle handrail bars running up each of the 32 concrete stairs
  const AISLES = 32;
  const slopeLen = Math.hypot(27.2, 13.3);
  const slopePitch = Math.atan2(13.3, 27.2);
  for (let i = 0; i < AISLES; i++) {
    const pt = pathAt(path, i / AISLES);
    if (poles) {
      const at = (k) => new THREE.Vector3(pt.x + pt.nx * (14.2 + 13.6 * k), pt.y + pt.ny * (14.2 + 13.6 * k), 8.65 + 6.65 * k);
      poles.add(at(-0.96), at(0.96), 0.07, "rail", "rails");
      continue;
    }
    const yaw = Math.atan2(pt.ny, pt.nx) - Math.PI / 2;
    batch.box({
      x: pt.x + pt.nx * 14.2,
      y: pt.y + pt.ny * 14.2,
      z: 8.65,
      sx: 0.14,
      sy: slopeLen * 0.96,
      sz: 0.14,
      rx: slopePitch,
      rz: yaw,
      order: "ZYX",
    }, "rail");
  }

  // 4) 48 upper-rim structural steel canopy ribs framing the roofline against the sky
  const RIBS = 48;
  for (let i = 0; i < RIBS; i++) {
    const pt = pathAt(path, i / RIBS);
    const yaw = Math.atan2(pt.ny, pt.nx) - Math.PI / 2;
    batch.box({
      x: pt.x + pt.nx * 48.1,
      y: pt.y + pt.ny * 48.1,
      z: 41.95,
      sx: 0.4,
      sy: 8.6,
      sz: 0.65,
      rx: -0.17,
      rz: yaw,
      order: "ZYX",
    }, "canopy", 0.7);
  }

  // 5) Home Sideline Press Box projecting inward over the upper bowl canopy
  // edge (front glass wall at x = -54.2 facing +X) and distinct lower-profile
  // Visitor Sideline Luxury Suite Terrace (front glass wall at x = FIELD_WIDTH + 54.4).
  const pressFrontX = -54.2;
  // Height of the upper seats `d` back from the wall.
  const upperAt = (d) => 19.2 + ((d - 26.5) * 18.8) / 25.5;
  const strut = (x, y, d, top, w) => {
    const foot = upperAt(d) - 0.5;
    batch.box({ x, y, z: (foot + top) / 2, sx: w, sy: w, sz: top - foot }, "canopy", (_, z) => (z < top - 1 ? 0.6 : 0.85));
  };
  batch.box({ x: pressFrontX - 4.2, y: 50, z: 44.6, sx: 8.0, sy: 62, sz: 6.4 }, "concrete");
  batch.box({ x: pressFrontX - 1.5, y: 50, z: 41.2, sx: 9.8, sy: 64, sz: 0.9 }, "concrete", 1, "canopy");
  batch.box({ x: pressFrontX - 0.8, y: 50, z: 48.1, sx: 11.4, sy: 66, sz: 1.05 }, "steel", 1, "canopy");
  for (let y = 21; y <= 79; y += 9.6) {
    strut(pressFrontX - 0.8, y, 43, 41, 0.75);
    if (y > 28 && y < 72) {
      batch.box({ x: pressFrontX - 3.0, y, z: 49.4, sx: 2.6, sy: 3.6, sz: 1.6 }, "steelDark");
    }
  }
  batch.panel(60, 5.2, [pressFrontX - 0.05, 50, 44.6], [Math.PI / 2, Math.PI / 2, 0], "suite");

  const visFrontX = FIELD_WIDTH + 54.4;
  batch.box({ x: visFrontX + 4.0, y: 50, z: 43.4, sx: 7.4, sy: 54, sz: 4.6 }, "concrete");
  batch.box({ x: visFrontX + 1.4, y: 50, z: 40.9, sx: 8.8, sy: 56, sz: 0.8 }, "concrete", 1, "canopy");
  batch.box({ x: visFrontX + 0.8, y: 50, z: 46.1, sx: 10.4, sy: 58, sz: 0.9 }, "steel", 1, "canopy");
  for (let y = 25; y <= 75; y += 10) strut(visFrontX + 0.8, y, 43.2, 40.7, 0.7);
  batch.panel(52, 3.8, [visFrontX + 0.05, 50, 43.5], [Math.PI / 2, -Math.PI / 2, 0], "suite");

  // 6) Far & Near End-Zone Hero Videoboards / Scoreboards rising above the
  // upper bowl rim. Near board sits at y = -79.5 (behind rigs.js rim -77).
  const addVideoboard = (yPos, w, h, zBot, isFar) => {
    const zMid = zBot + h * 0.5;
    const backSign = isFar ? 1 : -1;
    batch.box({ x: CENTER_X, y: yPos + backSign * 1.15, z: zMid, sx: w + 3.2, sy: 2.2, sz: h + 2.4 }, "steelDark");
    for (const sx of [-w * 0.34, 0, w * 0.34]) {
      batch.box({ x: CENTER_X + sx, y: yPos + backSign * 1.4, z: zBot - 1.2, sx: 1.6, sy: 1.8, sz: 4.0 }, "steelDark");
      batch.box({ x: CENTER_X + sx, y: yPos + backSign * 1.3, z: zBot - 2.3, sx: 2.6, sy: 2.6, sz: 0.9 }, "steel");
    }
    batch.box({ x: CENTER_X, y: yPos + backSign * 1.0, z: zBot + h + 1.75, sx: w + 3.4, sy: 2.5, sz: 1.35 }, "boardTrim");
    batch.panel(w, h, [CENTER_X, yPos - backSign * 0.06, zMid], [Math.PI / 2, 0, isFar ? 0 : Math.PI], "board");
  };
  addVideoboard(173.8, 46, 14.2, 43.2, true);
  addVideoboard(-79.5, 40, 12.6, 43.2, false);

  // 7) Four Physical Corner Light Towers anchored on the outer upper rim corners,
  // angled squarely toward midfield, with detailed 3x7 circular reflector panels
  // and compact smooth Gaussian additive halos (zero circular cutoff or fill-rate spike).
  const towerSpots = [
    [-38, 160],
    [FIELD_WIDTH + 38, 160],
    [-38, -60],
    [FIELD_WIDTH + 38, -60],
  ];
  const halos = []; // { at, w, h, color, bright }

  for (const [tx, ty] of towerSpots) {
    const dx = CENTER_X - tx;
    const dy = 50 - ty;
    const dl = Math.hypot(dx, dy);
    const fx = dx / dl;
    const fy = dy / dl;
    const rxv = -fy;
    const ryv = fx;
    const yaw = Math.atan2(fy, fx) - Math.PI / 2;

    for (const side of [-4.6, 4.6]) {
      batch.box({ x: tx + rxv * side, y: ty + ryv * side, z: 47.8, sx: 1.05, sy: 1.05, sz: 31.5, rz: yaw }, "steel");
    }
    for (const cz of [39.5, 47.0, 54.0]) {
      batch.box({ x: tx, y: ty, z: cz, sx: 10.2, sy: 0.72, sz: 0.72, rz: yaw }, "steel");
    }
    for (const [cz, rotY] of [[43.2, 0.62], [43.2, -0.62], [50.5, 0.62], [50.5, -0.62]]) {
      fineOnly(() => batch.box({ x: tx, y: ty, z: cz, sx: 11.0, sy: 0.36, sz: 0.36, ry: rotY, rz: yaw, order: "ZYX" }, "steelDark"));
    }

    const hx = tx + fx * 1.1;
    const hy = ty + fy * 1.1;
    const hz = 59.0;
    batch.box({ x: hx, y: hy, z: hz, sx: 16.4, sy: 1.8, sz: 7.4, rx: -0.22, rz: yaw, order: "ZYX" }, "steelDark");

    batch.panel(15.4, 6.6, [hx + fx * 0.96, hy + fy * 0.96, hz - 0.16], [Math.PI / 2 - 0.22, 0, yaw + Math.PI], "lamp");
    halos.push({ at: [hx + fx * 2.0, hy + fy * 2.0, hz], w: 46, h: 30, color: 0xd6e6ff, bright: 0.5 });
  }

  // Two sleek sideline roof-edge light racks atop Press Box & Visitor Canopy
  for (const [sx, sy, sz, isHome] of [[pressFrontX + 4.4, 50, 49.4, true], [visFrontX - 4.2, 50, 47.4, false]]) {
    const fx = isHome ? 1 : -1;
    batch.box({ x: sx, y: sy, z: sz, sx: 1.2, sy: 24, sz: 2.2 }, "steelDark");
    batch.panel(23.0, 1.8, [sx + fx * 0.65, sy, sz], [Math.PI / 2, isHome ? Math.PI / 2 : -Math.PI / 2, 0], "lamp");
    halos.push({ at: [sx + fx * 1.4, sy, sz], w: 36, h: 16, color: 0xd8e5ff, bright: 0.32 });
  }
  const glare = glareMesh(halos);
  scene.add(glare);

  for (const f of flagSpots) {
    batch.box({ x: f.x, y: f.y, z: FLAG_Z + POLE / 2, sx: 0.3, sy: 0.3, sz: POLE }, "flagPole");
    cloth(f);
  }
  const pylonBoxes = [];
  for (const y of [0, 100, -10, 110])
    for (const x of [0, FIELD_WIDTH]) pylonBoxes.push({ x: x + (x ? 0.07 : -0.07), y, z: 0.25, sx: 0.14, sy: 0.14, sz: 0.5 });
  for (const b of pylonBoxes) batch.box(b, "pylon");
  const nearPostStart = batch.length;
  const leanBody = batch.lean.slice(farPostEnd);
  post(false);
  const figures = batch.points;
  if (hasSidelines) batch.room((STAND_INS * MAN_CARDS + BENCH_CARDS) * 4, "figure");

  const clothAts = new Float32Array(cloths.length * CLOTH_STEPS * 3);
  const bowlU = {
    uTint: { value: tints },
    uCloth: { value: clothAts },
    uRooms: { value: 0 },
    uCanopyEmissive: { value: new THREE.Color(0x000000) },
    uAround: { value: null },
    uAroundAmt: { value: new THREE.Vector2() },
    u_wall: { value: wallTex },
    u_crowd: { value: crowdTex },
    u_upper: { value: upperTex },
    u_ribbon: { value: ribbonTex },
    u_suite: { value: suiteTex },
    u_board: { value: boardTex },
    u_lamp: { value: lampTex },
    u_tunnel: { value: tunnelTex },
    uSunShade: { value: new THREE.Vector4(0, 0, 1, 0) },
    uHome: { value: new THREE.Color(0.2, 0.2, 0.2) },
    uStir: { value: new THREE.Vector2() },
  };
  const bowl = new THREE.Mesh(batch.geometry(), bowlMaterial(bowlU, cloths.length * CLOTH_STEPS));
  // (All round every camera, so never out of the picture; drawn after the
  // players and the field, which hide much of it.)
  bowl.frustumCulled = false;
  bowl.renderOrder = 1;
  scene.add(bowl);

  // The low rungs' order of the same corners, written over the full one:
  // a plainer bowl and the sideline's stand-ins between the two goalposts.
  const order = bowl.geometry.index;
  const fullOrder = hasSidelines ? order.array.slice() : null;
  let bodyEnd = nearPostStart;
  let orderEnd = batch.length;
  let lastCamY = 0;
  let standIns = null; // The people, until their stand-ins are written.
  let cards = 0;
  const showRange = () => {
    const from = lastCamY < 106 ? 0 : farPostEnd;
    bowl.geometry.setDrawRange(from, (lastCamY > -6 ? orderEnd : bodyEnd) - from);
  };
  const layOut = () => {
    if (!fullOrder) return;
    if (shown) {
      order.array.set(fullOrder);
      bodyEnd = nearPostStart;
    } else {
      if (standIns) {
        cards = writeStandIns(bowl.geometry, figures, standIns);
        standIns = null;
      }
      order.array.set(leanBody, farPostEnd);
      bodyEnd = farPostEnd + leanBody.length;
      for (let c = 0; c < cards; c++) for (const i of CARD_INDEX) order.array[bodyEnd++] = figures + c * 4 + i;
      order.array.set(fullOrder.subarray(nearPostStart), bodyEnd);
    }
    orderEnd = bodyEnd + order.count - nearPostStart;
    order.needsUpdate = true;
    showRange();
  };
  const fine = poles && poles.mesh({ uTint: bowlU.uTint, uAround: bowlU.uAround, uAroundAmt: bowlU.uAroundAmt });
  if (fine) {
    fine.mesh.frustumCulled = false;
    fine.mesh.renderOrder = 1;
    scene.add(fine.mesh);
  }
  // (And the sky last of all, where nothing hides it.)
  const sky = new THREE.Mesh(skyBall(), skyMat);
  sky.position.set(CENTER_X, 50, 0);
  sky.frustumCulled = false;
  sky.renderOrder = 2;
  scene.add(sky);
  const way = [0, 0, 0];
  // Up on the rim the air is never quite still.
  const aloft = { x: 0, y: 0 };
  const blow = (wind, t) => {
    let o = 0;
    const [wx, wy] = wind ? [wind.x || 0, wind.y || 0] : [0, 0];
    const sp = Math.hypot(wx, wy);
    if (sp >= 2.6) [aloft.x, aloft.y] = [wx, wy];
    else if (sp > 0.2) [aloft.x, aloft.y] = [(wx / sp) * 2.6, (wy / sp) * 2.6];
    else [aloft.x, aloft.y] = [2.6, 0];
    for (const s of cloths)
      for (let k = 0; k < CLOTH_STEPS; k++, o += 3) {
        clothAt(way, k / (CLOTH_STEPS - 1), s.len, s.surface === "streamer" ? wind : aloft, t, s.phase, s.quick);
        clothAts.set(way, o);
      }
  };

  // --- THE SIDELINES ---
  const who = new Float32Array(COLUMNS * ROWS * 4);
  const whoTex = new THREE.DataTexture(who, COLUMNS, ROWS, THREE.RGBAFormat, THREE.FloatType);
  whoTex.needsUpdate = true;
  const setRow = (slot, row, values) => who.set(values, (row * COLUMNS + slot) * 4);
  const downTex = paintDowns();
  const lineU = { uWho: { value: whoTex }, uDigits: { value: downTex }, uDown: { value: 0 }, uNow: { value: 0 }, uBall: { value: 50 }, uCheer: { value: new THREE.Vector2() }, uCast: { value: new THREE.Vector2() } };
  const chainGroup = new THREE.Group();
  const sidelines = new THREE.Mesh(new THREE.BufferGeometry(), sidelineMaterial(lineU));
  sidelines.renderOrder = -1;
  let sideParts = [];
  let unseen = true;
  cullParts(sidelines, () => sideParts);
  const inView = sidelines.intersectsFrustum;
  sidelines.intersectsFrustum = (frustum) => {
    if (inView(frustum)) return !(unseen = false);
    // The first time, one triangle of it is drawn wherever the camera looks:
    // the graphics card has it all then, and nobody waits for it later.
    if (!unseen) return false;
    unseen = false;
    sidelines.geometry.setDrawRange(0, 3);
    return true;
  };
  const buildFor = (list) => {
    const built = buildSidelines(list);
    sidelines.geometry.dispose();
    sidelines.geometry = built.geometry;
    if (slim) slim.free(built.geometry);
    sideParts = built.parts;
    unseen = true;
    showPeople();
  };
  // (On a slow machine stand-ins in the bowl take the people's place; the
  // sticks never go.)
  const showPeople = () => {
    for (const p of sideParts) if (p.name === "home" || p.name === "away") p.on = shown && p.end > p.start;
  };
  let shown = true;
  buildFor(null);
  chainGroup.add(sidelines);
  const place = (slot) => ({ slot, position: new THREE.Vector3() });
  const sticks = Object.fromEntries(Object.entries(STICK_SLOTS).map(([name, slot]) => [name, place(slot)]));
  scene.add(chainGroup);

  // --- WHAT THROWS A SHADOW ---
  // The goalposts, the pylons, the benches and the sticks, seen only by the
  // lights: the few boxes of them that throw one, in one mesh.
  const casting = { position: [], who: [], index: [] };
  const castParts = [];
  const castPart = (box, geos) => {
    const start = casting.index.length;
    for (const [geo, slot] of geos) {
      const base = casting.who.length / 4;
      for (const v of geo.attributes.position.array) casting.position.push(v);
      for (let i = 0; i < geo.attributes.position.count; i++) casting.who.push(slot, 0, 0, 0);
      for (const i of geo.index.array) casting.index.push(base + i);
      geo.dispose();
    }
    castParts.push({ start, end: casting.index.length, box, on: true });
    return castParts[castParts.length - 1];
  };
  const still = (b) => [new THREE.BoxGeometry(b.sx, b.sy, b.sz).translate(b.x, b.y, b.z), 0];
  const postBox = (y) => boxAround(CENTER_X - 3.3, CENTER_X + 3.3, y - 3.5, y + 3.5, UPRIGHT_TOP);
  const pylonsAt = (far) => pylonBoxes.filter((b) => b.y > 50 === far).map(still);
  const postCasters = (far) => [...goalpost(far).map((g) => [g, 0]), still({ x: CENTER_X, y: far ? 111.6 : -11.6, z: PAD.tall / 2, sx: 0.6, sy: 0.6, sz: PAD.tall })];
  const farPostShade = castPart(postBox(110), postCasters(true));
  castPart(boxAround(-0.2, FIELD_WIDTH + 0.2, 99.9, 110.1, 0.5), pylonsAt(true));
  if (hasSidelines) castPart(boxAround(benchX(-1) - 0.3, benchX(1) + 0.3, TEAM_AREA.from, TEAM_AREA.to, 0.6), [-1, 1].flatMap((side) => BENCHES.map((b) => still({ x: benchX(side), y: b.y, z: 0.5, sx: 0.42, sy: b.long, sz: 0.05 }))));
  const stickShade = castPart(new THREE.Box3(), Object.entries({ back: "back", front: "front", nearFront: "front", marker: "marker", nearMarker: "marker" }).flatMap(([name, kind]) =>
    stickBoxes(kind).filter((b) => b[4]).map(([size, z]) => [new THREE.BoxGeometry(...size).translate(0, 0, z), STICK_SLOTS[name]])));
  castPart(boxAround(-0.2, FIELD_WIDTH + 0.2, -10.1, 0.1, 0.5), pylonsAt(false));
  const nearPostShade = castPart(postBox(-10), postCasters(false));
  const castGeo = new THREE.BufferGeometry();
  castGeo.setAttribute("position", new THREE.Float32BufferAttribute(casting.position, 3));
  castGeo.setAttribute("who", new THREE.Uint8BufferAttribute(casting.who, 4));
  castGeo.setIndex(casting.index);
  const casters = new THREE.Mesh(castGeo, new THREE.MeshBasicMaterial());
  casters.layers.set(SHADOW_LAYER);
  casters.castShadow = true;
  casters.customDepthMaterial = new THREE.MeshDepthMaterial();
  casters.customDepthMaterial.customProgramCacheKey = () => "sideline-shadows";
  casters.customDepthMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uWho = lineU.uWho;
    shader.vertexShader = splice(splice(shader.vertexShader, "void main() {", `${PLACE_GLSL}\nvoid main() {`), "#include <begin_vertex>", `transformed.xy += column(${COLUMN.at}).xy;`, true);
  };
  cullParts(casters, () => castParts);
  scene.add(casters);

  let teamKey = "";
  let snapKey = "";
  let boardKey = "";
  let builtKey = "";
  let lastSnap = null;
  let teams = null;
  let atmKey = "";
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(skyBall(), skyMat));
  const envLamps = new THREE.Group();
  for (const [x, y, z] of [[-60, -40, 50], [110, -40, 50], [-60, 140, 50], [110, 140, 50]]) {
    const l = new THREE.Mesh(new THREE.SphereGeometry(16, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    l.position.set(x, y, z);
    envLamps.add(l);
  }
  envScene.add(envLamps);
  let envTex = null;

  // The crowd on its feet, for a cheer: painted a few rows a frame from when
  // the teams are known, and sent to the graphics card then too, so that the
  // first cheer has nothing to wait for. Pages that never cheer skip both
  // pictures altogether.
  const [riseCanvas, riseTex] = cheerCrowd ? mkTex(1024, 512, true, bowlAniso) : [null, null];
  const [upperRiseCanvas, upperRiseTex] = cheerCrowd ? mkTex(1024, 512, true, bowlAniso) : [null, null];
  const RISE_MS = 0.8;
  let rising = null;
  let risen = false;
  function* paintRise({ home, away }) {
    for (const [canvas, tex, upper, seed0] of [[riseCanvas, riseTex, false, 4242], [upperRiseCanvas, upperRiseTex, true, 9173]]) {
      yield* crowdPainter(canvas, home, away, { up: true, upper, seed0, calm: !!calmCrowd });
      tex.needsUpdate = true;
      yield;
      renderer.initTexture(tex);
      yield;
    }
  }
  const rise = () => {
    const until = performance.now() + RISE_MS;
    do {
      if (!rising.next().done) continue;
      rising = null;
      risen = true;
    } while (rising && performance.now() < until);
  };

  const paintBoardFor = (snap) => {
    if (!teams) return;
    const live = snap && snap.board && snap.board.live;
    const b = snap && snap.board ? `${snap.board.top || ""}|${snap.board.main || ""}|${snap.board.sub || ""}` : "";
    const bk = live ? `${teamKey}|live|${snap.board.key}` : `${teamKey}|${snap ? `${snap.los}|${snap.togo}|${snap.down}|${b}` : "0"}`;
    if (bk === boardKey) return;
    boardKey = bk;
    boardTex.anisotropy = live ? bowlAniso : 1;
    paintBoard(boardCanvas, teams.home, teams.away, snap);
    boardTex.needsUpdate = true;
  };

  // Everyone where he stands for this snap. Most snaps that is all there is
  // to do: who they are, and how they stand, only changes with the teams.
  const setPeople = (snap) => {
    const people = sidelinePeople(teams, snap);
    const key = `${teamKey}|${people.map((it) => [it.p.id, it.uni.jersey, it.uni.pants, it.pose.stance, it.head, it.build.w, it.build.h].join()).join()}`;
    if (key !== builtKey) {
      builtKey = key;
      buildFor(people);
      people.forEach((it, n) => {
        for (const [row, values] of Object.entries(columnOf(people, n))) setRow(FIRST_MAN + n, COLUMN[row], values);
      });
    }
    people.forEach((it, n) => setRow(FIRST_MAN + n, COLUMN.at, [it.p.x, it.p.y, it.p.facing, it.pose.headYaw || 0]));
    for (const [name, side] of [["home", -1], ["away", 1]]) {
      const box = sideParts.find((p) => p.name === name).box;
      box.copy(boxAround(benchX(side) - 0.3, benchX(side) + 0.3, TEAM_AREA.from + 2, TEAM_AREA.to, REACH));
      // (An arm's length round him, and as far as he paces.)
      for (const it of people) if (sideOf(it) === side) box.union(boxAround(it.p.x - 1, it.p.x + 1, it.p.y - 1 - PACES, it.p.y + 1 + PACES, REACH));
    }
    const had = cards;
    standIns = people;
    if (!shown) {
      if (had === Math.min(people.length, STAND_INS) * MAN_CARDS + BENCH_CARDS) {
        writeStandIns(bowl.geometry, figures, people);
        standIns = null;
      } else layOut();
    }
  };

  let clothDim = 1;
  const paintCloth = () => {
    if (teams) {
      setTint("flagA", mixHex(teams.home.primary, "#8a8c90", 0.15), clothDim);
      setTint("flagB", mixHex(teams.home.secondary, "#8a8c90", 0.2), clothDim);
    }
    setTint("streamer", 0xd8322e, Math.min(1, clothDim * 1.15));
  };
  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const life = reduced ? 0 : crowdTone(null, !!calmCrowd).life;

  // Signage painted before the page's type arrived is painted again with it.
  const fonts = typeof document !== "undefined" && document.fonts;
  if (fonts && fonts.load && !(fonts.check && fonts.check(sign(40)))) {
    fonts.load(sign(40)).then((got) => {
      if (!got || !got.length || !teams) return;
      paintRibbon(ribbonCanvas, teams.home, teams.away);
      ribbonTex.needsUpdate = true;
      boardKey = "";
      paintBoardFor(lastSnap);
    }, () => {});
  }

  if (slim) slim.paintings({ ...bowlU, uDigits: lineU.uDigits });

  return {
    setTheme(theme, atm) {
      const tk = `${theme.homeKey}|${theme.awayKey}|${theme.road}`;
      if (tk !== teamKey) {
        teamKey = tk;
        teams = theme;
        paintFieldWall(wallCanvas, theme.home);
        wallTex.needsUpdate = true;
        paintCrowd(crowdCanvas, theme.home, theme.away, { up: false, upper: false, seed0: 4242, calm: !!calmCrowd });
        crowdTex.needsUpdate = true;
        paintCrowd(upperCanvas, theme.home, theme.away, { up: false, upper: true, seed0: 9173, calm: !!calmCrowd });
        upperTex.needsUpdate = true;
        risen = false;
        rising = cheerCrowd ? paintRise(theme) : null;
        paintRibbon(ribbonCanvas, theme.home, theme.away);
        ribbonTex.needsUpdate = true;
        setTint("boardTrim", theme.home.primary);
        setTint("pad", luma(theme.home.primary) < 0.1 ? mixHex(theme.home.primary, "#3a4250", 0.4) : theme.home.primary);
        setTint("padTrim", theme.home.secondary);
        bowlU.uHome.value.set(mixHex(theme.home.primary, "#6c6a68", 0.4));
        paintCloth();
        boardKey = "";
        paintBoardFor(lastSnap);
        snapKey = "";
      }
      if (atm.key !== atmKey) {
        atmKey = atm.key;
        skyU.uSun.value.set(...atm.sun.dir).normalize();
        skyU.uZenith.value.set(...atm.sky.zenith);
        skyU.uMid.value.set(...atm.sky.mid);
        skyU.uHorizon.value.set(...atm.sky.horizon);
        skyU.uGlow.value.set(...atm.sky.glow);
        skyU.uGlowAmt.value = atm.sky.glowAmt;
        const grey = !!(atm.rain || atm.snow);
        skyU.uWarm.value = atm.time === "dusk" && !grey ? 1 : 0;
        const clouds = cloudTones(atm);
        skyU.uCloud.value.set(...(atm.sky.cloud || [0, 0]));
        skyU.uCloudLit.value.set(...clouds.lit);
        skyU.uCloudDark.value.set(...clouds.dark);
        const toSun = skyU.uSun.value;
        bowlU.uSunShade.value.set(toSun.x, toSun.y, toSun.z, atm.shade || 0);
        // How far a standing man's shade runs from his feet.
        const run = Math.min(2.4, 1.6 / toSun.z) * (grey && atm.time !== "night" ? 0.4 : atm.time === "night" ? 0.6 : 1);
        lineU.uCast.value.set(-toSun.x * run, -toSun.y * run);

        const isNight = atm.time === "night";
        const isDusk = atm.time === "dusk";
        const tone = crowdTone(atm, !!calmCrowd, !!vibrant);
        setTint("crowd", 0xffffff, tone.lower);
        setTint("upper", 0xffffff, tone.upper);
        setTint("wall", 0xffffff, tone.wall);
        clothDim = Math.min(1, atm.crowd * 1.3);
        paintCloth();

        const sp = stadiumPalette(atm, !!vibrant);
        setTint("concrete", sp.concrete);
        setTint("steel", sp.steel);
        setTint("canopy", sp.canopy);
        bowlU.uCanopyEmissive.value.setHex(sp.canopyEmissive).multiplyScalar(0.75);
        setTint("rail", sp.rail);

        setTint("ribbon", 0xffffff, tone.ribbon);
        setTint("board", 0xffffff, sp.board);

        const suiteLit = isNight ? 0.96 : isDusk || grey ? 0.66 : 0.14;
        paintSuites(suiteCanvas, suiteLit);
        suiteTex.needsUpdate = true;
        bowlU.uRooms.value = isNight ? 0.85 : isDusk || grey ? 0.45 : 0;
        setTint("tunnel", sp.concourse, isNight ? 0.6 : 0.9);

        paintLampBank(lampCanvas, isNight ? 1 : isDusk ? 0.55 : 0);
        lampTex.needsUpdate = true;
        glare.material.opacity = atm.banks;
        glare.visible = atm.banks > 0.02;

        envLamps.visible = atm.banks > 0.8;
        const pm = new THREE.PMREMGenerator(renderer);
        const next = pm.fromScene(envScene, 0.03).texture;
        pm.dispose();
        if (envTex) envTex.dispose();
        envTex = next;
        scene.environment = envTex;
        scene.environmentIntensity = atm.env;
        bowlU.uAround.value = envTex;
        bowlU.uAroundAmt.value.set(atm.env, envTex.mipmaps.length - 1);
      }
    },
    update(camY, cheer = 0, now = 0, wind = null, ballY = undefined) {
      const near = camY > -6;
      const far = camY < 106;
      lastCamY = camY;
      showRange();
      if (fine) fine.show(far, near);
      farPostShade.on = far;
      nearPostShade.on = near;
      blow(wind, now);
      if (rising) rise();
      const up = cheerCrowd && risen && cheer > 0.25 && Math.floor(now * 7) % 2 === 1;
      bowlU.u_crowd.value = up ? riseTex : crowdTex;
      bowlU.u_upper.value = up ? upperRiseTex : upperTex;
      const roar = cheerCrowd && cheer > 0.25 ? Math.min(1, cheer) : 0;
      bowlU.uStir.value.set(now % 1000, shown ? life * (0.025 + roar * 0.16) : 0);
      lineU.uNow.value = now;
      lineU.uBall.value = ballY !== undefined ? ballY : lastSnap ? lastSnap.los : 50;
    },
    setSnap(snap) {
      lastSnap = snap;
      paintBoardFor(snap);
      const key = `${teamKey}|${snap.los}|${snap.togo}|${snap.down}`;
      if (key === snapKey) return;
      snapKey = key;
      if (teams && hasSidelines) setPeople(snap);
      const at = chainSpots(snap);
      sticks.back.position.set(at.x, at.back, 0);
      sticks.front.position.set(at.x, at.front, 0);
      sticks.nearFront.position.set(-CHAINS.off, at.front, 0);
      sticks.marker.position.set(at.boxX, at.box, 0);
      sticks.nearMarker.position.set(-(CHAINS.off - CHAINS.nearer), at.box, 0);
      sticks.chain.position.set(at.x, (at.back + at.front) / 2, 0);
      lineU.uDown.value = (at.down - 1) / 4;
      for (const s of Object.values(sticks)) setRow(s.slot, COLUMN.at, [s.position.x, s.position.y, 0, 0]);
      whoTex.needsUpdate = true;
      const [y0, y1] = [Math.min(at.back, at.box) - 0.6, Math.max(at.front, at.box) + 0.6];
      for (const p of sideParts) {
        if (p.name === "homeSticks") p.box.copy(boxAround(-CHAINS.off - 0.2, 0, y0, y1, STICKS_TOP));
        if (p.name === "awaySticks") p.box.copy(boxAround(FIELD_WIDTH, at.x + 0.2, y0, y1, STICKS_TOP));
      }
      stickShade.box.copy(boxAround(-CHAINS.off - 0.2, at.x + 0.2, y0, y1, STICKS_TOP));
    },
    // side: whose sideline is celebrating (-1 the home team's, 1 the
    // visitors', 0 nobody's), and for how many seconds.
    react(side, since) {
      lineU.uCheer.value.set(side || 0, since || 0);
    },
    setDetail(detail) {
      const was = shown;
      shown = !!detail;
      showPeople();
      if (shown !== was) layOut();
    },
  };
}
