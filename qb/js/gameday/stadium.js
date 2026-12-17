import * as THREE from "./vendor/three.module.min.js";
import { FIELD_WIDTH, CENTER_X } from "../sim/field.js";
import { createBodies } from "./bodies.js";
import { sidelinePeople, cheering, idle, chainSpots, BENCHES, CHAINS } from "./sideline.js";
import { clothAt } from "./atmosphere.js";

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
// recolored when the teams, down/distance, or light change.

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
function band(path, d0, h0, d1, h1, tile, vRep = 1) {
  const pos = [];
  const uv = [];
  const idx = [];
  const per = path.per;
  path.forEach((p, i) => {
    pos.push(p.x + p.nx * d0, p.y + p.ny * d0, h0, p.x + p.nx * d1, p.y + p.ny * d1, h1);
    const u = (per - p.u) / tile;
    uv.push(u, 0, u, vRep);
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

// Merges several indexed BufferGeometries that share position/normal/uv
// attributes into one draw call.
function mergeBands(geos) {
  let vTotal = 0;
  let iTotal = 0;
  for (const g of geos) {
    vTotal += g.attributes.position.count;
    iTotal += g.index.count;
  }
  const pos = new Float32Array(vTotal * 3);
  const norm = new Float32Array(vTotal * 3);
  const uv = new Float32Array(vTotal * 2);
  const idx = new Uint32Array(iTotal);
  let vOff = 0;
  let iOff = 0;
  for (const g of geos) {
    pos.set(g.attributes.position.array, vOff * 3);
    norm.set(g.attributes.normal.array, vOff * 3);
    uv.set(g.attributes.uv.array, vOff * 2);
    const src = g.index.array;
    for (let k = 0; k < src.length; k++) idx[iOff + k] = src[k] + vOff;
    vOff += g.attributes.position.count;
    iOff += src.length;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(norm, 3));
  out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

// Padded field wall around the perimeter: pale concrete apron curb, cushioned
// team-tinted wall panels with seams and subtle geometric stadium trim (no
// logos or marks), topped with a weathered concrete coping ledge.
function paintFieldWall(canvas, home, vibrant = false) {
  const g = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;

  const darkTeam = luma(home.primary) < 0.16;
  const padTone = vibrant
    ? darkTeam
      ? mixHex(home.primary, "#2d3c54", 0.28)
      : mixHex(home.primary, "#1c2536", 0.14)
    : darkTeam
      ? mixHex(home.primary, "#465164", 0.56)
      : mixHex(home.primary, "#333c4c", 0.34);
  const padLight = mixHex(padTone, vibrant ? "#a4b3c9" : "#7f8aa0", 0.24);
  const padDark = mixHex(padTone, "#141a24", 0.30);
  const accent = mixHex(home.secondary, "#ffffff", vibrant ? 0.08 : 0.12);

  // Top weathered concrete coping ledge (y = 0 .. 0.20)
  const cope = g.createLinearGradient(0, 0, 0, H * 0.2);
  cope.addColorStop(0, vibrant ? "#ded9cf" : "#b4bcc7");
  cope.addColorStop(0.6, vibrant ? "#c2bcb2" : "#969fab");
  cope.addColorStop(1, vibrant ? "#8c877f" : "#6b7380");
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
  g.globalAlpha = vibrant ? 0.94 : 0.85;
  g.fillRect(0, py + ph * 0.1, W, Math.max(3, ph * 0.09));
  g.fillStyle = vibrant ? "#f7f9fc" : "#e8edf4";
  g.globalAlpha = vibrant ? 0.56 : 0.42;
  g.fillRect(0, py + ph * 0.22, W, 2);
  g.fillStyle = accent;
  g.globalAlpha = vibrant ? 0.62 : 0.45;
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
  curb.addColorStop(0, vibrant ? "#c9c4ba" : "#979faa");
  curb.addColorStop(0.45, vibrant ? "#b2ada4" : "#838b96");
  curb.addColorStop(1, vibrant ? "#8c8880" : "#666e7a");
  g.fillStyle = curb;
  g.fillRect(0, curbY, W, H - curbY);
  for (let i = 0; i < panels; i++) {
    g.fillStyle = "rgba(28,33,42,0.3)";
    g.fillRect(i * pw, curbY, 2, H - curbY);
  }
}

export function stadiumPalette(atm, vibrant = false) {
  const isNight = !!(atm && atm.time === "night");
  const isDusk = !!(atm && atm.time === "dusk");
  if (!vibrant) {
    return {
      concrete: isNight ? 0x454e5d : isDusk ? 0x918b86 : 0x828b99,
      steel: isNight ? 0x3b4454 : isDusk ? 0x7b7d85 : 0x717b8a,
      canopy: isNight ? 0x3b4454 : isDusk ? 0x7b7d85 : 0x717b8a,
      canopyEmissive: 0x000000,
      rail: isNight ? 0x6c7788 : 0xbec6d2,
      concourse: isNight ? 0xffd79e : isDusk ? 0xffe4b8 : 0xa3acb8,
      board: 0.96,
    };
  }
  return {
    concrete: isNight ? 0x4a586e : isDusk ? 0xcab69f : 0xbbb4a9,
    steel: isNight ? 0x404e64 : isDusk ? 0xb4a496 : 0xa8b2c0,
    // Downward-facing canopy soffit: subtle neutral architectural emissive keeps
    // it clean shaded stadium steel instead of picking up green turf bounce.
    canopy: isNight ? 0x263246 : isDusk ? 0x6f6860 : 0x6e7682,
    canopyEmissive: isNight ? 0x162032 : isDusk ? 0x4c443c : 0x48505e,
    rail: isNight ? 0x7b8ba3 : isDusk ? 0xe6d6bf : 0xd6dce5,
    concourse: isNight ? 0xffdfaa : isDusk ? 0xffe8bf : 0xd9d2c5,
    board: 1.0,
  };
}

export function crowdTone(atm, calm = false, vibrant = false) {
  const isNight = !!(atm && atm.time === "night");
  const isDusk = !!(atm && atm.time === "dusk");
  const baseCrowd = atm ? atm.crowd : 1;
  const baseUpper = isNight ? baseCrowd * 0.94 : baseCrowd;
  const baseRibbon = isNight ? 0.9 : isDusk ? 0.98 : 0.92;
  const baseWall = isNight ? 0.72 : 1;
  if (!calm) {
    return {
      lower: baseCrowd,
      upper: baseUpper,
      ribbon: baseRibbon,
      wall: baseWall,
      blurLower: 1.9,
      blurUpper: 2.4,
      shirtWash: 0,
      washAlpha: 0,
    };
  }
  if (vibrant) {
    // Calm soft-focus stands without flat battleship-grey crush: keeps high-
    // frequency confetti noise suppressed so players pop cleanly while letting
    // warm sunlit architecture, team crowd tones, and LED ribbons breathe.
    return {
      lower: baseCrowd * (isNight ? 0.84 : 0.82),
      upper: baseUpper * (isNight ? 0.68 : 0.75),
      ribbon: Math.min(1, baseRibbon * (isNight ? 1.06 : 0.94)),
      wall: Math.min(1, baseWall * (isNight ? 1.08 : 0.96)),
      blurLower: 3.1,
      blurUpper: 3.6,
      shirtWash: 0.34,
      washAlpha: 0.08,
    };
  }
  return {
    lower: baseCrowd * (isNight ? 0.84 : 0.72),
    upper: baseUpper * (isNight ? 0.80 : 0.66),
    ribbon: baseRibbon * 0.64,
    wall: baseWall * 0.78,
    blurLower: 3.0,
    blurUpper: 3.5,
    shirtWash: 0.68,
    washAlpha: 0.20,
  };
}

// Tiered seating sections with stepped concrete aisles, handrails, a concrete
// cross-aisle concourse band, and soft rounded spectators in home colors.
// Soft-blended to prevent shimmer during helmet head-turns.
function paintCrowd(canvas, home, away, { up = false, upper = false, seed0 = 4242, calm = false, vibrant = false } = {}) {
  const g = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  g.filter = "none";

  const bg = g.createLinearGradient(0, 0, 0, H);
  if (vibrant && calm) {
    bg.addColorStop(0, upper ? "#525760" : "#494f58");
    bg.addColorStop(1, upper ? "#3f454e" : "#383e47");
  } else {
    bg.addColorStop(0, calm ? (upper ? "#343d4b" : "#2e3643") : upper ? "#4a5260" : "#414957");
    bg.addColorStop(1, calm ? (upper ? "#28303c" : "#242b36") : upper ? "#383f4c" : "#343b47");
  }
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);

  let seed = seed0;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);

  const toneCfg = crowdTone(null, calm, vibrant);
  const washTarget = vibrant ? "#605d58" : "#303846";
  const mute = (hex, amt = toneCfg.shirtWash) => (amt > 0 ? mixHex(hex, washTarget, amt) : hex);
  const darkHome = luma(home.primary) < 0.16;
  const h1 = mute(
    vibrant
      ? darkHome
        ? mixHex(home.primary, "#4e596c", 0.28)
        : mixHex(home.primary, "#4f5560", 0.14)
      : darkHome
        ? mixHex(home.primary, "#474f5e", 0.44)
        : mixHex(home.primary, "#424a58", 0.24)
  );
  const h1d = mute(
    vibrant
      ? darkHome
        ? mixHex(home.primary, "#3a4454", 0.34)
        : mixHex(home.primary, "#333a44", 0.24)
      : darkHome
        ? mixHex(home.primary, "#363d4a", 0.52)
        : mixHex(home.primary, "#2d3440", 0.36)
  );
  const h2 = mute(mixHex(home.secondary, vibrant ? "#6e6c67" : "#58606e", vibrant ? 0.22 : 0.34));
  const aw = mute(mixHex(away.primary, vibrant ? "#5e646e" : "#4c5462", vibrant ? 0.24 : 0.32));
  const shirts = vibrant
    ? [
        h1, h1, h1, h1, h1d, h1d,
        h2, h2, h2,
        mute("#c4c0b8"), mute("#b6b3ab"), mute("#b2bac6"), mute("#9fa8b6"),
        mute("#596476"), mute("#687384"), mute("#4a5464"), mute("#768090"),
        mute("#897766"), mute("#5f7086"), aw,
      ]
    : [
        h1, h1, h1, h1, h1d, h1d,
        h2, h2, h2,
        mute("#b8c0cb"), mute("#a7b0bc"), mute("#c2c5be"), mute("#98a1ae"),
        mute("#4c5565"), mute("#5a6475"), mute("#414958"), mute("#687283"),
        mute("#7c6b5e"), mute("#56667a"), aw,
      ];
  const skins = ["#be977b", "#a1795e", "#7c5842", "#c9a88f", "#664838"].map((c) => mute(c, calm ? (vibrant ? 0.32 : 0.55) : 0));
  const seatBack = mute(mixHex(home.primary, vibrant ? "#666b74" : "#4e5665", vibrant ? 0.66 : 0.76), calm ? (vibrant ? 0.26 : 0.55) : 0);

  const rows = upper ? 22 : 18;
  const cols = upper ? 76 : 68;
  const rh = H / rows;
  const cw = W / cols;

  const crossRow = upper ? Math.floor(rows * 0.48) : Math.floor(rows * 0.56);
  const aisleHalfPx = upper ? 16 : 19;
  const inAisle = (x) => x < aisleHalfPx || x > W - aisleHalfPx || Math.abs(x - W * 0.5) < aisleHalfPx;

  const fans = document.createElement("canvas");
  fans.width = W;
  fans.height = H;
  const fg = fans.getContext("2d");
  fg.fillStyle = bg;
  fg.fillRect(0, 0, W, H);

  for (let r = 0; r < rows; r++) {
    const ry = r * rh;
    fg.fillStyle = vibrant ? "rgba(28,32,40,0.16)" : "rgba(22,26,34,0.2)";
    fg.fillRect(0, ry + rh * 0.8, W, rh * 0.2);
    fg.fillStyle = vibrant ? "rgba(225,222,214,0.12)" : "rgba(165,173,186,0.08)";
    fg.fillRect(0, ry, W, Math.max(1.2, rh * 0.06));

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

      if (rEmpty < (upper ? 0.06 : 0.04)) {
        fg.fillStyle = seatBack;
        fg.fillRect(k * cw + 1, ry + rh * 0.36, cw - 2, rh * 0.42);
        continue;
      }

      if (clusterLeft <= 0 && rEmpty > 0.78) {
        clusterColor = shirts[Math.floor(rShirt * 11)];
        clusterLeft = 2 + Math.floor(rJitS * 2);
      }
      const baseShirt = clusterLeft-- > 0 && clusterColor ? clusterColor : shirts[Math.floor(rShirt * shirts.length)];
      const rowLum = upper ? 0.92 + (1 - r / rows) * 0.08 : 0.88 + (1 - r / rows) * 0.12;
      const tone = shadeHex(baseShirt, rowLum * (0.9 + rShade * 0.18));
      const skin = skins[Math.floor(rSkin * skins.length)];

      const standing = up && rStand < 0.62;
      const lift = standing ? rh * 0.22 : 0;
      const jx = (rJitX - 0.5) * cw * 0.22;
      const jy = (rJitY - 0.5) * rh * 0.12;
      const sw = cw * (0.9 + rJitS * 0.2);
      const sx = cx + jx;
      const sy = ry + rh * 0.58 + jy - lift;

      fg.fillStyle = tone;
      fg.beginPath();
      fg.ellipse(sx, sy, sw * 0.6, rh * (standing ? 0.48 : 0.42), 0, 0, Math.PI * 2);
      fg.fill();

      fg.fillStyle = "rgba(18,22,30,0.12)";
      fg.fillRect(sx - sw * 0.46, ry + rh * 0.72 + jy - lift * 0.4, sw * 0.92, rh * 0.18);

      fg.fillStyle = skin;
      fg.beginPath();
      fg.ellipse(sx, ry + rh * 0.26 + jy - lift, cw * 0.26, rh * 0.2, 0, 0, Math.PI * 2);
      fg.fill();

      if (rJitS > 0.35) {
        fg.fillStyle = rJitS > 0.72 ? h1 : "#3a3836";
        fg.beginPath();
        fg.ellipse(sx, ry + rh * 0.18 + jy - lift, cw * 0.26, rh * 0.11, 0, Math.PI, Math.PI * 2);
        fg.fill();
      }

      if (standing) {
        fg.fillStyle = tone;
        fg.fillRect(sx - sw * 0.54, ry + rh * 0.04 + jy - lift, cw * 0.2, rh * 0.46);
        fg.fillRect(sx + sw * 0.34, ry + rh * 0.04 + jy - lift, cw * 0.2, rh * 0.46);
      }
    }
  }

  const blurPx = upper ? toneCfg.blurUpper : toneCfg.blurLower;
  g.filter = `blur(${blurPx}px)`;
  g.drawImage(fans, 0, 0);
  g.filter = "none";

  if (toneCfg.washAlpha > 0) {
    g.fillStyle = vibrant ? `rgba(38, 42, 52, ${toneCfg.washAlpha})` : `rgba(14, 20, 30, ${toneCfg.washAlpha})`;
    g.fillRect(0, 0, W, H);
  }

  if (upper) {
    const haze = g.createLinearGradient(0, 0, 0, H * 0.48);
    if (vibrant && calm) {
      haze.addColorStop(0, "rgba(180,196,216,0.10)");
      haze.addColorStop(1, "rgba(180,196,216,0)");
    } else {
      haze.addColorStop(0, calm ? "rgba(28,36,48,0.28)" : "rgba(125,142,168,0.16)");
      haze.addColorStop(1, calm ? "rgba(28,36,48,0)" : "rgba(125,142,168,0)");
    }
    g.fillStyle = haze;
    g.fillRect(0, 0, W, H * 0.48);
  }

  // Horizontal concrete cross-aisle walkway & front safety wall
  const cy = crossRow * rh;
  const ch = rh * 1.1;
  g.fillStyle = vibrant ? "#8c877f" : calm ? "#4c5461" : "#8a929e";
  g.fillRect(0, cy, W, ch);
  g.fillStyle = vibrant ? "#76716a" : calm ? "#3d4450" : "#727a87";
  g.fillRect(0, cy + ch * 0.62, W, ch * 0.38);
  g.fillStyle = vibrant ? "#4d4a46" : calm ? "#2a303a" : "#4d5562";
  g.fillRect(0, cy, W, Math.max(2, ch * 0.14));
  g.fillStyle = vibrant ? "#aca69d" : calm ? "#616a78" : "#adb6c3";
  g.fillRect(0, cy + ch * 0.12, W, Math.max(1.5, ch * 0.09));

  // Stepped concrete vertical aisles (at x = 0, W/2, W so wrap is seamless).
  // Kept low-contrast & softly filtered so stairs never cause pixel-crawl on pan.
  const drawAisle = (ax) => {
    const aw = aisleHalfPx * 2;
    const x0 = ax - aisleHalfPx;
    g.fillStyle = vibrant ? "#837f77" : calm ? "#464e5a" : "#828a96";
    g.fillRect(x0, 0, aw, H);
    g.fillStyle = vibrant ? "#504d48" : calm ? "#2d333e" : "#4f5764";
    g.fillRect(x0, 0, 3, H);
    g.fillRect(x0 + aw - 3, 0, 3, H);
    const steps = rows;
    const sh = H / steps;
    for (let s = 0; s < steps; s++) {
      const sy = s * sh;
      g.fillStyle = vibrant ? "#918c84" : calm ? "#4f5764" : "#8e96a3";
      g.fillRect(x0 + 3, sy, aw - 6, sh * 0.48);
      g.fillStyle = vibrant ? "#747069" : calm ? "#3e4551" : "#737b87";
      g.fillRect(x0 + 3, sy + sh * 0.7, aw - 6, sh * 0.3);
    }
    g.fillStyle = "rgba(32,36,44,0.24)";
    g.fillRect(ax + 1, 0, 3, H);
    g.fillStyle = vibrant ? "#c9b364" : calm ? "#70664a" : "#c8b262";
    g.fillRect(ax - 1.5, 0, 3, H);
  };
  g.filter = "blur(0.7px)";
  drawAisle(0);
  drawAisle(W * 0.5);
  drawAisle(W);
  g.filter = "none";

  g.fillStyle = vibrant ? "#78736c" : calm ? "#3e4551" : "#737a86";
  g.fillRect(0, H - 5, W, 5);
}

// Mid-deck LED ribbon board: rich dark base with team-colored geometric bars
// and generic game-day stadium graphics (zero real team marks or sponsors).
function paintRibbon(canvas, home, away, vibrant = false) {
  const g = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  const darkBase = mixHex(home.primary, "#0d1118", vibrant ? 0.54 : 0.72);
  g.fillStyle = darkBase;
  g.fillRect(0, 0, W, H);

  g.fillStyle = home.secondary;
  g.fillRect(0, 0, W, 5);
  g.fillRect(0, H - 5, W, 5);

  const panels = ["GAME DAY", `${home.abbr} · ${away.abbr}`, "MAKE NOISE", "FIRST DOWN"];
  const pw = W / panels.length;
  for (let i = 0; i < panels.length; i++) {
    const x0 = i * pw;
    g.fillStyle =
      i % 2 === 0
        ? mixHex(home.primary, "#141d2c", vibrant ? 0.12 : 0.22)
        : mixHex(home.secondary, "#141c2a", vibrant ? 0.44 : 0.62);
    g.fillRect(x0 + 4, 8, pw - 8, H - 16);

    g.fillStyle = home.secondary;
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

    g.fillStyle = vibrant ? "#ffffff" : "#f2f4f8";
    g.font = "bold 26px sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(panels[i], x0 + pw * 0.56, H * 0.52);

    g.fillStyle = "#0b0e14";
    g.fillRect(x0, 0, 4, H);
  }

  g.fillStyle = "rgba(0,0,0,0.14)";
  for (let y = 0; y < H; y += 4) g.fillRect(0, y, W, 1);
}

// Mid-deck luxury suite & press-box glass facade: tinted dark-blue/slate
// windows separated by pale architectural concrete/steel mullions, with warm
// interior booth/suite lighting that comes alive at dusk and night.
function paintSuites(canvas, litAmt, vibrant = false) {
  const g = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  g.fillStyle = vibrant ? "#9b9891" : "#626b7a";
  g.fillRect(0, 0, W, H);
  g.fillStyle = vibrant ? "#c2bdb4" : "#858e9e";
  g.fillRect(0, 0, W, 11);
  g.fillStyle = vibrant ? "#6b6965" : "#454d5b";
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
    } else if (vibrant) {
      wg.addColorStop(0, "#7ea9d8");
      wg.addColorStop(0.45, "#466a94");
      wg.addColorStop(1, "#273d59");
    } else {
      wg.addColorStop(0, "#5c7596");
      wg.addColorStop(0.45, "#33465e");
      wg.addColorStop(1, "#1e2a3a");
    }
    g.fillStyle = wg;
    g.fillRect(x0, y0, w, h);

    if (warm > 0.25) {
      g.fillStyle = `rgba(255,238,196,${Math.min(0.92, warm * 0.9)})`;
      g.fillRect(x0 + 4, y0 + 4, w - 8, 6);
    }

    g.fillStyle = vibrant ? "rgba(225,240,255,0.22)" : "rgba(215,232,255,0.14)";
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x0 + w * 0.48, y0);
    g.lineTo(x0 + w * 0.2, y0 + h);
    g.lineTo(x0, y0 + h);
    g.closePath();
    g.fill();

    g.fillStyle = vibrant ? "#5e646e" : "#3f4754";
    g.fillRect(x0 + w * 0.33, y0, 2, h);
    g.fillRect(x0 + w * 0.67, y0, 2, h);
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
function paintBoard(canvas, home, away, snap, vibrant = false) {
  const g = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;

  g.fillStyle = vibrant ? "#0b1322" : "#0b0f17";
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
    bg.addColorStop(0, mixHex(team.primary, "#1a2230", vibrant ? 0.12 : 0.28));
    bg.addColorStop(1, mixHex(team.primary, "#0a0e16", vibrant ? 0.48 : 0.62));
    g.fillStyle = bg;
    g.fillRect(x0, 36, w, H - 56);
    g.fillStyle = team.secondary;
    g.fillRect(x0, 36, 10, H - 56);
    g.fillRect(x0 + w - 10, 36, 10, H - 56);

    g.fillStyle = "rgba(255,255,255,0.72)";
    g.font = "bold 24px sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(tag, x0 + w * 0.5, 76);

    g.fillStyle = "#f5f7fa";
    g.font = "bold 96px sans-serif";
    g.fillText(team.abbr || tag, x0 + w * 0.5, 168);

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
  g.font = "bold 24px sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(lines.top, cx0 + cw * 0.5, 68);

  g.fillStyle = "#ffffff";
  g.font = `bold ${lines.main.length > 10 ? 68 : 84}px sans-serif`;
  g.fillText(lines.main, cx0 + cw * 0.5, 152);

  g.fillStyle = "rgba(255,255,255,0.09)";
  g.fillRect(cx0 + 28, 212, cw - 56, 54);
  g.fillStyle = "#dce4f0";
  g.font = `bold ${lines.sub.length > 20 ? 24 : 30}px sans-serif`;
  g.fillText(lines.sub, cx0 + cw * 0.5, 240);

  g.fillStyle = "rgba(0,0,0,0.16)";
  for (let y = 0; y < H; y += 4) g.fillRect(0, y, W, 1);
}

function goalpost(mat, far) {
  const g = new THREE.Group();
  const cyl = (r, len) => {
    const c = new THREE.CylinderGeometry(r, r, len, 10);
    c.rotateX(Math.PI / 2);
    return c;
  };
  const add = (geo, x, y, z, rx = 0, ry = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, 0);
    m.castShadow = true;
    g.add(m);
  };
  const back = far ? 1 : -1;
  const y = far ? 110 : -10;
  add(cyl(0.11, 3.2), CENTER_X, y + back * 1.6, 1.6);
  add(cyl(0.1, 1.7), CENTER_X, y + back * 0.8, 3.26, Math.PI / 2);
  add(cyl(0.09, 6.17), CENTER_X, y, 3.33, 0, Math.PI / 2);
  for (const s of [-1, 1]) add(cyl(0.07, 11.6), CENTER_X + s * 3.085, y, 3.33 + 5.8);
  return g;
}

const CLOTH_STEPS = 5;
function createCloth(spots, material) {
  const n = spots.length;
  const pos = new Float32Array(n * CLOTH_STEPS * 2 * 3);
  const col = new Float32Array(n * CLOTH_STEPS * 2 * 3).fill(1);
  const idx = [];
  for (let i = 0; i < n; i++)
    for (let k = 0; k < CLOTH_STEPS - 1; k++) {
      const a = (i * CLOTH_STEPS + k) * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  const geo = new THREE.BufferGeometry();
  const aPos = new THREE.BufferAttribute(pos, 3);
  aPos.setUsage(THREE.DynamicDrawUsage);
  const aCol = new THREE.BufferAttribute(col, 3);
  geo.setAttribute("position", aPos);
  geo.setAttribute("color", aCol);
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  const c = new THREE.Color();
  const at = [0, 0, 0];
  return {
    mesh,
    paint(colors) {
      for (let i = 0; i < n; i++) {
        c.set(colors[i % colors.length]);
        for (let k = 0; k < CLOTH_STEPS * 2; k++) col.set([c.r, c.g, c.b], (i * CLOTH_STEPS * 2 + k) * 3);
      }
      aCol.needsUpdate = true;
    },
    update(wind, t) {
      for (let i = 0; i < n; i++) {
        const s = spots[i];
        for (let k = 0; k < CLOTH_STEPS; k++) {
          clothAt(at, k / (CLOTH_STEPS - 1), s.len, wind, t, s.phase, s.quick);
          const o = (i * CLOTH_STEPS + k) * 6;
          pos[o] = pos[o + 3] = s.x + at[0];
          pos[o + 1] = pos[o + 4] = s.y + at[1];
          pos[o + 2] = s.z + at[2];
          pos[o + 5] = s.z + at[2] - s.tall;
        }
      }
      aPos.needsUpdate = true;
    },
  };
}

function instancedBoxes(items, material) {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, items.length);
  const dummy = new THREE.Object3D();
  items.forEach((b, i) => {
    dummy.position.set(b.x, b.y, b.z);
    dummy.rotation.set(b.rx || 0, b.ry || 0, b.rz || 0, b.order || "ZXY");
    dummy.scale.set(b.sx, b.sy, b.sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  return mesh;
}

const SKY_FRAG = `varying vec3 vDir; uniform vec3 sun; uniform vec3 zenith; uniform vec3 mid; uniform vec3 horizon; uniform vec3 glow; uniform float glowAmt;
  void main(){
    vec3 d = normalize(vDir);
    float h = clamp(d.z, 0.0, 1.0);
    vec3 c = mix(horizon, mid, smoothstep(0.0, 0.22, h));
    c = mix(c, zenith, smoothstep(0.18, 0.85, h));
    float s = max(dot(d, sun), 0.0);
    c += glow * glowAmt * (pow(s, 18.0) + pow(s, 400.0) * 8.0);
    if (d.z < 0.0) c = mix(horizon * 0.8, horizon * 0.25, smoothstep(0.0, -0.2, d.z));
    gl_FragColor = vec4(c, 1.0);
  }`;

export function createStadium({ scene, renderer, small, calmCrowd = false, vibrant = false }) {
  const skyU = { sun: { value: new THREE.Vector3(0, 0, 1) }, zenith: { value: new THREE.Vector3() }, mid: { value: new THREE.Vector3() }, horizon: { value: new THREE.Vector3() }, glow: { value: new THREE.Vector3() }, glowAmt: { value: 0 } };
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: skyU,
    vertexShader: "varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
    fragmentShader: SKY_FRAG,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1300, 32, 20), skyMat);
  sky.renderOrder = -10;
  sky.position.set(CENTER_X, 50, 0);
  sky.frustumCulled = false;
  scene.add(sky);

  // --- THE MULTI-TIER BOWL ---
  const path = bowlPath(FIELD_WIDTH / 2 + 12, 60 + 15, 20, 96);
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

  const wallMat = new THREE.MeshLambertMaterial({ map: wallTex, side: THREE.DoubleSide });
  const crowdMat = new THREE.MeshLambertMaterial({ map: crowdTex, side: THREE.DoubleSide });
  const upperCrowdMat = new THREE.MeshLambertMaterial({ map: upperTex, side: THREE.DoubleSide });
  const ribbonMat = new THREE.MeshBasicMaterial({ map: ribbonTex, side: THREE.DoubleSide, toneMapped: false });
  const suiteMat = new THREE.MeshLambertMaterial({ map: suiteTex, emissiveMap: suiteTex, emissive: new THREE.Color(0xffffff), emissiveIntensity: 0, side: THREE.DoubleSide });
  const boardMat = new THREE.MeshBasicMaterial({ map: boardTex, toneMapped: false, fog: false });
  const lampFaceMat = new THREE.MeshBasicMaterial({ map: lampTex, toneMapped: false, fog: false });

  // Architectural concrete & structural steel palette (never pitch black!)
  const concrete = new THREE.MeshLambertMaterial({ color: 0x7a8391, side: THREE.DoubleSide });
  const concreteDark = new THREE.MeshLambertMaterial({ color: 0x4b525e, side: THREE.DoubleSide });
  const steel = new THREE.MeshLambertMaterial({ color: 0x6c7585, side: THREE.DoubleSide });
  const canopyMat = vibrant
    ? new THREE.MeshLambertMaterial({ color: 0x6e7682, emissive: 0x48505e, emissiveIntensity: 0.75, side: THREE.DoubleSide })
    : steel;
  const boxConcrete = new THREE.MeshLambertMaterial({ color: 0x7a8391 });
  const boxSteel = new THREE.MeshLambertMaterial({ color: 0x6c7585 });
  const steelDark = new THREE.MeshLambertMaterial({ color: 0x2f3540 });
  const railMat = new THREE.MeshLambertMaterial({ color: 0xb8c0cc, side: THREE.DoubleSide });
  const boxRail = new THREE.MeshLambertMaterial({ color: 0xb8c0cc });
  const voidMat = new THREE.MeshBasicMaterial({ color: 0x0b0e14 });
  const concourseGlowMat = new THREE.MeshBasicMaterial({ color: 0xffe0b2, fog: false });
  const boardTrimMat = new THREE.MeshLambertMaterial({ color: 0x333333 });

  let upTex = null;
  let upUpperTex = null;
  let upFor = "";
  let teams = null;

  const bowl = new THREE.Group();
  const addBand = (geo, mat) => {
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    bowl.add(m);
    return m;
  };
  const wallTile = per / 24;
  const crowdTile = per / 16; // 32 seating sections around the bowl (~13.1 yd each)
  const ribbonTile = per / 12;
  const suiteTile = per / 18;

  // Lower padded field wall + thin front safety rail
  addBand(band(path, 0, 0, 0, 1.78, wallTile, 1), wallMat);
  addBand(band(path, 0.25, 1.78, 0.25, 2.02, wallTile, 1), railMat);
  // Lower seating tier
  addBand(band(path, 0.4, 1.7, 28, 15, crowdTile, 1), crowdMat);
  // Mid-tier LED ribbon & club/suite glass
  addBand(band(path, 27.95, 15.75, 27.95, 16.95, ribbonTile, 1), ribbonMat);
  addBand(band(path, 27.7, 16.95, 27.7, 18.55, suiteTile, 1), suiteMat);
  // Upper seating tier
  addBand(band(path, 26.5, 19.2, 52, 38, crowdTile, 1.05), upperCrowdMat);
  // Merged concrete architectural fascia (mid overhang, upper lip, upper parapet, canopy lip)
  addBand(
    mergeBands([
      band(path, 28, 15, 28, 15.75, wallTile, 1),
      band(path, 26.5, 18.55, 26.5, 19.25, wallTile, 1),
      band(path, 52, 38, 52, 40.9, wallTile, 1),
      band(path, 44.2, 42.3, 44.2, 42.9, wallTile, 1),
    ]),
    concrete
  );
  // Upper structural steel canopy overhang & exterior concrete skirt
  addBand(band(path, 52, 40.9, 44.2, 42.3, wallTile, 1), canopyMat);
  addBand(band(path, 52.1, 0, 52.1, 41.2, wallTile, 1), concreteDark);
  scene.add(bowl);

  // --- 3D ARCHITECTURAL LANDMARKS (packed into instanced batches) ---
  const concreteParts = [];
  const darkSteelParts = [];
  const steelParts = [];
  const voidParts = [];
  const glowParts = [];
  const railParts = [];

  // 1) Six field-level player/access tunnels cutting cleanly down to ground
  // level (z = 0) through the padded field wall and recessed into the lower
  // bowl (framed cleanly between the end-zone flags at CENTER_X ± 15.5).
  const fieldTunnels = [
    { x: CENTER_X - 15.5, y: 125, nx: 0, ny: 1 },
    { x: CENTER_X + 15.5, y: 125, nx: 0, ny: 1 },
    { x: CENTER_X - 15.5, y: -25, nx: 0, ny: -1 },
    { x: CENTER_X + 15.5, y: -25, nx: 0, ny: -1 },
    { x: -12, y: 8, nx: -1, ny: 0 },
    { x: FIELD_WIDTH + 12, y: 92, nx: 1, ny: 0 },
  ];
  for (const t of fieldTunnels) {
    const yaw = Math.atan2(t.ny, t.nx) - Math.PI / 2;
    const tx = -t.ny;
    const ty = t.nx;
    const w = 5.0;
    const h = 3.25;
    const off = (along, depth) => ({ x: t.x + tx * along + t.nx * depth, y: t.y + ty * along + t.ny * depth });
    const m = off(0, 1.85);
    voidParts.push({ x: m.x, y: m.y, z: h * 0.48, sx: w - 0.72, sy: 3.85, sz: h - 0.25, rz: yaw });
    const gl = off(0, 1.25);
    glowParts.push({ x: gl.x, y: gl.y, z: h - 0.42, sx: w - 1.2, sy: 1.9, sz: 0.2, rz: yaw });
    const top = off(0, 1.85);
    concreteParts.push({ x: top.x, y: top.y, z: h + 0.25, sx: w + 0.85, sy: 4.1, sz: 0.6, rz: yaw });
    for (const s of [-1, 1]) {
      const pier = off(s * (w * 0.5 + 0.2), 1.8);
      concreteParts.push({ x: pier.x, y: pier.y, z: h * 0.5, sx: 0.52, sy: 4.0, sz: h, rz: yaw });
    }
    const hr = off(0, -0.1);
    railParts.push({ x: hr.x, y: hr.y, z: h + 0.88, sx: w + 0.75, sy: 0.14, sz: 0.16, rz: yaw });
  }

  // 2) Sixteen low-profile mid-bowl vomitories nestled cleanly along the lower
  // bowl's cross-aisle (d = 12.54, z = 7.55).
  const VOMS = 16;
  for (let i = 0; i < VOMS; i++) {
    const pt = pathAt(path, (i + 0.25) / VOMS);
    const yaw = Math.atan2(pt.ny, pt.nx) - Math.PI / 2;
    const tx = -pt.ny;
    const ty = pt.nx;
    const zBase = 7.55;
    const w = 3.8;
    const h = 2.05;
    const at = (along, depth) => ({ x: pt.x + tx * along + pt.nx * depth, y: pt.y + ty * along + pt.ny * depth });
    const vp = at(0, 14.5);
    voidParts.push({ x: vp.x, y: vp.y, z: zBase + h * 0.48, sx: w - 0.58, sy: 3.9, sz: h - 0.22, rz: yaw });
    const gp = at(0, 13.8);
    glowParts.push({ x: gp.x, y: gp.y, z: zBase + h - 0.3, sx: w - 1.0, sy: 1.5, sz: 0.16, rz: yaw });
    const cap = at(0, 15.2);
    concreteParts.push({ x: cap.x, y: cap.y, z: zBase + h + 0.16, sx: w + 0.55, sy: 3.5, sz: 0.36, rz: yaw });
    for (const s of [-1, 1]) {
      const sideP = at(s * (w * 0.5 + 0.08), 14.8);
      concreteParts.push({ x: sideP.x, y: sideP.y, z: zBase + h * 0.48, sx: 0.34, sy: 3.8, sz: h, rz: yaw });
    }
  }

  // 3) 3D Lower-bowl aisle handrail bars running up each of the 32 concrete stairs
  const AISLES = 32;
  const slopeLen = Math.hypot(27.2, 13.3);
  const slopePitch = Math.atan2(13.3, 27.2);
  for (let i = 0; i < AISLES; i++) {
    const pt = pathAt(path, i / AISLES);
    const yaw = Math.atan2(pt.ny, pt.nx) - Math.PI / 2;
    railParts.push({
      x: pt.x + pt.nx * 14.2,
      y: pt.y + pt.ny * 14.2,
      z: 8.65,
      sx: 0.14,
      sy: slopeLen * 0.96,
      sz: 0.14,
      rx: slopePitch,
      rz: yaw,
      order: "ZYX",
    });
  }

  // 4) 48 upper-rim structural steel canopy ribs framing the roofline against the sky
  const RIBS = 48;
  for (let i = 0; i < RIBS; i++) {
    const pt = pathAt(path, i / RIBS);
    const yaw = Math.atan2(pt.ny, pt.nx) - Math.PI / 2;
    steelParts.push({
      x: pt.x + pt.nx * 48.1,
      y: pt.y + pt.ny * 48.1,
      z: 41.95,
      sx: 0.4,
      sy: 8.6,
      sz: 0.65,
      rx: -0.17,
      rz: yaw,
      order: "ZYX",
    });
  }

  // 5) Home Sideline Press Box projecting inward over the upper bowl canopy
  // edge (front glass wall at x = -54.2 facing +X) and distinct lower-profile
  // Visitor Sideline Luxury Suite Terrace (front glass wall at x = FIELD_WIDTH + 54.4).
  const pressFrontX = -54.2;
  concreteParts.push({ x: pressFrontX - 4.2, y: 50, z: 44.6, sx: 8.0, sy: 62, sz: 6.4 });
  concreteParts.push({ x: pressFrontX - 1.5, y: 50, z: 41.2, sx: 9.8, sy: 64, sz: 0.9 });
  steelParts.push({ x: pressFrontX - 0.8, y: 50, z: 48.1, sx: 11.4, sy: 66, sz: 1.05 });
  for (let y = 21; y <= 79; y += 9.6) {
    darkSteelParts.push({ x: pressFrontX - 0.8, y, z: 39.0, sx: 0.75, sy: 0.75, sz: 4.4 });
    if (y > 28 && y < 72) {
      darkSteelParts.push({ x: pressFrontX - 3.0, y, z: 49.4, sx: 2.6, sy: 3.6, sz: 1.6 });
    }
  }
  const pressWin = new THREE.Mesh(new THREE.PlaneGeometry(60, 5.2), suiteMat);
  pressWin.position.set(pressFrontX - 0.05, 50, 44.6);
  pressWin.rotation.set(Math.PI / 2, Math.PI / 2, 0, "ZXY");
  scene.add(pressWin);

  const visFrontX = FIELD_WIDTH + 54.4;
  concreteParts.push({ x: visFrontX + 4.0, y: 50, z: 43.4, sx: 7.4, sy: 54, sz: 4.6 });
  concreteParts.push({ x: visFrontX + 1.4, y: 50, z: 40.9, sx: 8.8, sy: 56, sz: 0.8 });
  steelParts.push({ x: visFrontX + 0.8, y: 50, z: 46.1, sx: 10.4, sy: 58, sz: 0.9 });
  for (let y = 25; y <= 75; y += 10) {
    darkSteelParts.push({ x: visFrontX + 0.8, y, z: 39.1, sx: 0.7, sy: 0.7, sz: 3.8 });
  }
  const visWin = new THREE.Mesh(new THREE.PlaneGeometry(52, 3.8), suiteMat);
  visWin.position.set(visFrontX + 0.05, 50, 43.5);
  visWin.rotation.set(Math.PI / 2, -Math.PI / 2, 0, "ZXY");
  scene.add(visWin);

  // 6) Far & Near End-Zone Hero Videoboards / Scoreboards rising above the
  // upper bowl rim. Near board sits at y = -79.5 (behind rigs.js rim -77).
  const addVideoboard = (yPos, w, h, zBot, isFar) => {
    const zMid = zBot + h * 0.5;
    const backSign = isFar ? 1 : -1;
    darkSteelParts.push({ x: CENTER_X, y: yPos + backSign * 1.15, z: zMid, sx: w + 3.2, sy: 2.2, sz: h + 2.4 });
    for (const sx of [-w * 0.34, 0, w * 0.34]) {
      darkSteelParts.push({ x: CENTER_X + sx, y: yPos + backSign * 1.4, z: zBot - 1.2, sx: 1.6, sy: 1.8, sz: 4.0 });
      steelParts.push({ x: CENTER_X + sx, y: yPos + backSign * 1.3, z: zBot - 2.3, sx: 2.6, sy: 2.6, sz: 0.9 });
    }
    const crown = new THREE.Mesh(new THREE.BoxGeometry(w + 3.4, 2.5, 1.35), boardTrimMat);
    crown.position.set(CENTER_X, yPos + backSign * 1.0, zBot + h + 1.75);
    scene.add(crown);

    const screen = new THREE.Mesh(new THREE.PlaneGeometry(w, h), boardMat);
    screen.position.set(CENTER_X, yPos - backSign * 0.06, zMid);
    screen.rotation.set(Math.PI / 2, 0, isFar ? 0 : Math.PI, "ZXY");
    scene.add(screen);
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
  const banks = new THREE.Group();
  const glowTex = smoothHalo(96, 4.2);
  const bankMats = [];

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
      steelParts.push({ x: tx + rxv * side, y: ty + ryv * side, z: 47.8, sx: 1.05, sy: 1.05, sz: 31.5, rz: yaw });
    }
    for (const cz of [39.5, 47.0, 54.0]) {
      steelParts.push({ x: tx, y: ty, z: cz, sx: 10.2, sy: 0.72, sz: 0.72, rz: yaw });
    }
    for (const [cz, rotY] of [[43.2, 0.62], [43.2, -0.62], [50.5, 0.62], [50.5, -0.62]]) {
      darkSteelParts.push({ x: tx, y: ty, z: cz, sx: 11.0, sy: 0.36, sz: 0.36, ry: rotY, rz: yaw, order: "ZYX" });
    }

    const hx = tx + fx * 1.1;
    const hy = ty + fy * 1.1;
    const hz = 59.0;
    darkSteelParts.push({ x: hx, y: hy, z: hz, sx: 16.4, sy: 1.8, sz: 7.4, rx: -0.22, rz: yaw, order: "ZYX" });

    const face = new THREE.Mesh(new THREE.PlaneGeometry(15.4, 6.6), lampFaceMat);
    face.position.set(hx + fx * 0.96, hy + fy * 0.96, hz - 0.16);
    face.rotation.set(Math.PI / 2 - 0.22, 0, yaw + Math.PI, "ZXY");
    scene.add(face);

    const hm = new THREE.SpriteMaterial({ map: glowTex, color: 0xd6e6ff, transparent: true, opacity: 0.48, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const halo = new THREE.Sprite(hm);
    halo.position.set(hx + fx * 2.0, hy + fy * 2.0, hz);
    halo.scale.set(46, 30, 1);
    banks.add(halo);
    bankMats.push([hm, 0.5]);
  }

  // Two sleek sideline roof-edge light racks atop Press Box & Visitor Canopy
  for (const [sx, sy, sz, isHome] of [[pressFrontX + 4.4, 50, 49.4, true], [visFrontX - 4.2, 50, 47.4, false]]) {
    const fx = isHome ? 1 : -1;
    darkSteelParts.push({ x: sx, y: sy, z: sz, sx: 1.2, sy: 24, sz: 2.2 });
    const sideFace = new THREE.Mesh(new THREE.PlaneGeometry(23.0, 1.8), lampFaceMat);
    sideFace.position.set(sx + fx * 0.65, sy, sz);
    sideFace.rotation.set(Math.PI / 2, isHome ? Math.PI / 2 : -Math.PI / 2, 0, "ZXY");
    scene.add(sideFace);
    const hm = new THREE.SpriteMaterial({ map: glowTex, color: 0xd8e5ff, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const halo = new THREE.Sprite(hm);
    halo.position.set(sx + fx * 1.4, sy, sz);
    halo.scale.set(36, 16, 1);
    banks.add(halo);
    bankMats.push([hm, 0.32]);
  }

  scene.add(
    instancedBoxes(concreteParts, boxConcrete),
    instancedBoxes(steelParts, boxSteel),
    instancedBoxes(darkSteelParts, steelDark),
    instancedBoxes(railParts, boxRail),
    instancedBoxes(voidParts, voidMat),
    instancedBoxes(glowParts, concourseGlowMat),
    banks
  );

  const postMat = new THREE.MeshStandardMaterial({ color: vibrant ? 0xffd000 : 0xf2c200, roughness: vibrant ? 0.32 : 0.4, metalness: 0.2 });
  const farPost = goalpost(postMat, true);
  const nearPost = goalpost(postMat, false);
  scene.add(farPost, nearPost);

  const clothMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const UPRIGHT_TOP = 3.33 + 11.6;
  const streamers = [farPost, nearPost].map((post, n) => {
    const y = n === 0 ? 110 : -10;
    const cloth = createCloth(
      [-1, 1].map((side) => ({ x: CENTER_X + side * 3.085, y, z: UPRIGHT_TOP, len: 2.2, tall: 0.26, phase: side + n * 2, quick: 2 })),
      clothMat
    );
    cloth.paint(["#e3262b"]);
    post.add(cloth.mesh);
    return cloth;
  });
  const FLAGS = 7;
  const FLAG_Z = 1.7;
  const POLE = 6.2;
  const straight = FIELD_WIDTH / 2 + 12 - 20;
  const flagSpots = [];
  for (let i = 0; i < FLAGS; i++) {
    const x = CENTER_X - 31 + (i * 62) / (FLAGS - 1);
    const dx = Math.abs(x - CENTER_X);
    const y = dx <= straight ? 125 : 105 + Math.sqrt(20 * 20 - (dx - straight) ** 2);
    flagSpots.push({ x, y: y + 0.4, z: FLAG_Z + POLE, len: 3.6, tall: 2, phase: i * 1.7, quick: 1 });
  }
  const flags = createCloth(flagSpots, clothMat);
  const poles = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 0.16, POLE), new THREE.MeshLambertMaterial({ color: 0x3a404c }), FLAGS);
  const pm = new THREE.Matrix4();
  flagSpots.forEach((f, i) => poles.setMatrixAt(i, pm.makeTranslation(f.x, f.y, FLAG_Z + POLE / 2)));
  poles.frustumCulled = false;
  scene.add(flags.mesh, poles);

  const pylonGeo = new THREE.BoxGeometry(0.14, 0.14, 0.5);
  const pylonMat = new THREE.MeshStandardMaterial({ color: 0xff6a13, roughness: 0.6 });
  const pylons = new THREE.InstancedMesh(pylonGeo, pylonMat, 8);
  pylons.castShadow = true;
  pylons.frustumCulled = false;
  let pyi = 0;
  for (const y of [0, 100, -10, 110])
    for (const x of [0, FIELD_WIDTH]) {
      pylons.setMatrixAt(pyi++, pm.makeTranslation(x + (x ? 0.07 : -0.07), y, 0.25));
    }
  pylons.instanceMatrix.needsUpdate = true;
  scene.add(pylons);

  const part = (o) => new THREE.MeshStandardMaterial(o);
  const PEOPLE = 60;
  const bench = small
    ? null
    : createBodies({ capacity: PEOPLE, numbers: false, shadows: false, materials: { body: part({ vertexColors: true, roughness: 0.8 }), helmet: part({ roughness: 0.25, side: THREE.DoubleSide }), stripe: part({ roughness: 0.3 }), mask: part({ roughness: 0.5, metalness: 0.3 }), skin: part({ roughness: 0.6 }), shoe: part({ roughness: 0.5 }) } });
  const props = small ? null : new THREE.Group();
  let under = null;
  let shown = true;
  const box = new THREE.BoxGeometry(1, 1, 1);
  if (bench) {
    scene.add(bench.group);
    under = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 14), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.26, depthWrite: false }), PEOPLE);
    under.count = 0;
    under.frustumCulled = false;
    under.renderOrder = 1;
    props.add(under);
    const seat = part({ color: 0xb9bec6, roughness: 0.45, metalness: 0.5 });
    const frame = part({ color: 0x3a3e45, roughness: 0.6, metalness: 0.4 });
    const seatMesh = new THREE.InstancedMesh(box, seat, BENCHES.length * 2);
    seatMesh.castShadow = true;
    seatMesh.receiveShadow = true;
    seatMesh.frustumCulled = false;
    const frameMesh = new THREE.InstancedMesh(box, frame, BENCHES.length * 6);
    frameMesh.receiveShadow = true;
    frameMesh.frustumCulled = false;
    let si = 0;
    let fi = 0;
    const bm = new THREE.Matrix4();
    for (const side of [-1, 1])
      for (const b of BENCHES) {
        const x = (side < 0 ? 0 : FIELD_WIDTH) + side * b.off;
        seatMesh.setMatrixAt(si++, bm.makeScale(0.42, b.long, 0.05).setPosition(x, b.y, 0.5));
        for (const along of [-0.4, 0, 0.4]) frameMesh.setMatrixAt(fi++, bm.makeScale(0.36, 0.07, 0.48).setPosition(x, b.y + along * b.long, 0.24));
      }
    seatMesh.instanceMatrix.needsUpdate = true;
    frameMesh.instanceMatrix.needsUpdate = true;
    props.add(seatMesh, frameMesh);
    scene.add(props);
  }
  // The sticks, the chain between them, and the down marker: built in their
  // own group outside `props` so they stay readable even when lower quality
  // rungs hide the sideline crowd and benches.
  const chainGroup = new THREE.Group();
  const hiOrange = part({ color: 0xff6b14, emissive: 0xff4d00, emissiveIntensity: 0.34, roughness: 0.42 });
  const hiWhite = part({ color: 0xf7f8fa, emissive: 0xffffff, emissiveIntensity: 0.16, roughness: 0.45 });
  const hiBlack = part({ color: 0x111318, roughness: 0.55 });
  const STICK_H = STICKS.pole;
  const stick = (front = false) => {
    const g = new THREE.Group();
    const h = front ? STICK_H : STICK_H - 0.1;
    const pole = new THREE.Mesh(box, hiOrange);
    pole.scale.set(0.085, 0.085, h);
    pole.position.z = h / 2;
    const base = new THREE.Mesh(box, hiWhite);
    base.scale.set(0.11, 0.11, 0.48);
    base.position.z = 0.24;
    if (front) {
      const [tw, th] = STICKS.target;
      const rim = new THREE.Mesh(box, hiWhite);
      rim.scale.set(0.13, tw, th);
      rim.position.z = h + th * 0.46;
      const face = new THREE.Mesh(box, hiOrange);
      face.scale.set(0.15, tw - 0.14, th - 0.14);
      face.position.z = h + th * 0.46;
      const bandM = new THREE.Mesh(box, hiBlack);
      bandM.scale.set(0.165, tw - 0.12, 0.16);
      bandM.position.z = h + th * 0.46;
      for (const m of [pole, rim, face, bandM]) m.castShadow = true;
      g.add(pole, base, rim, face, bandM);
    } else {
      const top = new THREE.Mesh(box, hiOrange);
      top.scale.set(0.11, 0.56, 0.66);
      top.position.z = h + 0.3;
      const bandM = new THREE.Mesh(box, hiBlack);
      bandM.scale.set(0.125, 0.58, 0.14);
      bandM.position.z = h + 0.3;
      for (const m of [pole, top, bandM]) m.castShadow = true;
      g.add(pole, base, top, bandM);
    }
    chainGroup.add(g);
    return g;
  };
  const downs = document.createElement("canvas");
  downs.width = 512;
  downs.height = 128;
  const g2 = downs.getContext("2d");
  for (let d = 0; d < 4; d++) {
    const ox = d * 128;
    g2.fillStyle = "#0e1116";
    g2.fillRect(ox, 0, 128, 128);
    g2.strokeStyle = "#f7f8fa";
    g2.lineWidth = 8;
    g2.strokeRect(ox + 4, 4, 120, 120);
    g2.fillStyle = "#ff7a1c";
    g2.fillRect(ox + 8, 8, 112, 16);
    g2.fillStyle = "#ffffff";
    g2.font = "900 94px sans-serif";
    g2.textAlign = "center";
    g2.textBaseline = "middle";
    g2.fillText(String(d + 1), ox + 64, 76);
  }
  const downTex = new THREE.CanvasTexture(downs);
  downTex.colorSpace = THREE.SRGBColorSpace;
  downTex.repeat.set(0.25, 1);
  const faceMat = new THREE.MeshBasicMaterial({ map: downTex, toneMapped: false });
  const makeMarker = () => {
    const [bw, bh] = STICKS.box;
    const h = STICK_H - 0.1;
    const m = new THREE.Group();
    const mPole = new THREE.Mesh(box, hiOrange);
    mPole.scale.set(0.085, 0.085, h);
    mPole.position.z = h / 2;
    const mBase = new THREE.Mesh(box, hiWhite);
    mBase.scale.set(0.11, 0.11, 0.48);
    mBase.position.z = 0.24;
    const mBox = new THREE.Mesh(box, hiWhite);
    mBox.scale.set(0.15, bw, bh);
    mBox.position.z = h + bh * 0.47;
    const mCap = new THREE.Mesh(box, hiOrange);
    mCap.scale.set(0.17, bw + 0.04, 0.12);
    mCap.position.z = h + bh + 0.03;
    mPole.castShadow = mBox.castShadow = true;
    m.add(mPole, mBase, mBox, mCap);
    for (const way of [-1, 1]) {
      const f = new THREE.Mesh(new THREE.PlaneGeometry(bw - 0.06, bh - 0.06), faceMat);
      f.position.set(way * 0.078, 0, h + bh * 0.47);
      f.rotation.set(Math.PI / 2, way * (Math.PI / 2), 0, "ZXY");
      m.add(f);
    }
    chainGroup.add(m);
    return m;
  };
  const chain = new THREE.Mesh(box, part({ color: 0x9aa0aa, roughness: 0.35, metalness: 0.75 }));
  chain.scale.set(0.055, 10, 0.03);
  chainGroup.add(chain);
  const clip = new THREE.Mesh(box, hiOrange);
  clip.scale.set(0.12, 0.22, 0.08);
  chainGroup.add(clip);
  const sticks = {
    back: stick(false),
    front: stick(true),
    nearFront: stick(true),
    marker: makeMarker(),
    nearMarker: makeMarker(),
    chain,
    clip,
    downTex,
  };
  scene.add(chainGroup);

  let teamKey = "";
  let snapKey = "";
  let boardKey = "";
  let lastSnap = null;
  let people = null;
  let reacting = false;
  let reactedAt = 0;
  let idledAt = -999;
  const underM4 = new THREE.Matrix4();
  let atmKey = "";
  const envScene = new THREE.Scene();
  const envSky = new THREE.Mesh(sky.geometry, skyMat);
  envScene.add(envSky);
  const envLamps = new THREE.Group();
  for (const [x, y, z] of [[-60, -40, 50], [110, -40, 50], [-60, 140, 50], [110, 140, 50]]) {
    const l = new THREE.Mesh(new THREE.SphereGeometry(16, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    l.position.set(x, y, z);
    envLamps.add(l);
  }
  envScene.add(envLamps);
  let envTex = null;

  const paintBoardFor = (snap) => {
    if (!teams) return;
    const b = snap && snap.board ? `${snap.board.top || ""}|${snap.board.main || ""}|${snap.board.sub || ""}` : "";
    const bk = `${teamKey}|${snap ? `${snap.los}|${snap.togo}|${snap.down}|${b}` : "0"}`;
    if (bk === boardKey) return;
    boardKey = bk;
    paintBoard(boardCanvas, teams.home, teams.away, snap, !!vibrant);
    boardTex.needsUpdate = true;
  };

  const syncUnder = (list) => {
    if (!under) return;
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      under.setMatrixAt(i, underM4.makeScale(0.5, 0.42, 1).setPosition(it.p.x + 0.1, it.p.y + 0.12, 0.02));
    }
    under.count = list.length;
    under.instanceMatrix.needsUpdate = true;
  };

  return {
    setTheme(theme, atm) {
      const tk = `${theme.homeKey}|${theme.awayKey}|${theme.road}`;
      if (tk !== teamKey) {
        teamKey = tk;
        teams = theme;
        paintFieldWall(wallCanvas, theme.home, !!vibrant);
        wallTex.needsUpdate = true;
        paintCrowd(crowdCanvas, theme.home, theme.away, { up: false, upper: false, seed0: 4242, calm: !!calmCrowd, vibrant: !!vibrant });
        crowdTex.needsUpdate = true;
        paintCrowd(upperCanvas, theme.home, theme.away, { up: false, upper: true, seed0: 9173, calm: !!calmCrowd, vibrant: !!vibrant });
        upperTex.needsUpdate = true;
        paintRibbon(ribbonCanvas, theme.home, theme.away, !!vibrant);
        ribbonTex.needsUpdate = true;
        boardTrimMat.color.set(theme.home.primary);
        flags.paint([theme.home.primary, theme.home.secondary]);
        boardKey = "";
        paintBoardFor(lastSnap);
        snapKey = "";
      }
      if (atm.key !== atmKey) {
        atmKey = atm.key;
        skyU.sun.value.set(...atm.sun.dir).normalize();
        skyU.zenith.value.set(...atm.sky.zenith);
        skyU.mid.value.set(...atm.sky.mid);
        skyU.horizon.value.set(...atm.sky.horizon);
        skyU.glow.value.set(...atm.sky.glow);
        skyU.glowAmt.value = atm.sky.glowAmt;

        const isNight = atm.time === "night";
        const isDusk = atm.time === "dusk";
        const tone = crowdTone(atm, !!calmCrowd, !!vibrant);
        crowdMat.color.setScalar(tone.lower);
        upperCrowdMat.color.setScalar(tone.upper);
        wallMat.color.setScalar(tone.wall);
        clothMat.color.setScalar(Math.min(1, atm.crowd * 1.15));

        const sp = stadiumPalette(atm, !!vibrant);
        concrete.color.setHex(sp.concrete);
        boxConcrete.color.setHex(sp.concrete);
        steel.color.setHex(sp.steel);
        boxSteel.color.setHex(sp.steel);
        if (canopyMat !== steel) {
          canopyMat.color.setHex(sp.canopy);
          canopyMat.emissive.setHex(sp.canopyEmissive);
        }
        railMat.color.setHex(sp.rail);
        boxRail.color.setHex(sp.rail);

        ribbonMat.color.setScalar(tone.ribbon);
        boardMat.color.setScalar(sp.board);

        const suiteLit = isNight ? 0.96 : isDusk ? 0.72 : 0.14;
        paintSuites(suiteCanvas, suiteLit, !!vibrant);
        suiteTex.needsUpdate = true;
        suiteMat.emissiveIntensity = isNight ? 0.85 : isDusk ? 0.45 : 0;
        concourseGlowMat.color.setHex(sp.concourse);

        paintLampBank(lampCanvas, isNight ? 1 : isDusk ? 0.55 : 0);
        lampTex.needsUpdate = true;
        for (const [m, o] of bankMats) m.opacity = o * atm.banks;
        banks.visible = atm.banks > 0.02;

        envLamps.visible = atm.banks > 0.8;
        const pm = new THREE.PMREMGenerator(renderer);
        const next = pm.fromScene(envScene, 0.03).texture;
        pm.dispose();
        if (envTex) envTex.dispose();
        envTex = next;
        scene.environment = envTex;
        scene.environmentIntensity = atm.env;
      }
    },
    update(camY, cheer = 0, now = 0, wind = null, ballY = undefined) {
      nearPost.visible = camY > -6;
      farPost.visible = camY < 106;
      flags.update(wind, now);
      for (const s of streamers) s.update(wind, now);
      const up = cheer > 0.25 && Math.floor(now * 7) % 2 === 1 && !!teams;
      if (up && upFor !== teamKey) {
        const mkUp = (src, upper, seed0) => {
          const c = document.createElement("canvas");
          c.width = src.width;
          c.height = src.height;
          paintCrowd(c, teams.home, teams.away, { up: true, upper, seed0, calm: !!calmCrowd, vibrant: !!vibrant });
          const t = new THREE.CanvasTexture(c);
          t.colorSpace = THREE.SRGBColorSpace;
          t.wrapS = THREE.RepeatWrapping;
          t.wrapT = THREE.RepeatWrapping;
          t.anisotropy = crowdTex.anisotropy;
          return t;
        };
        if (upTex) upTex.dispose();
        if (upUpperTex) upUpperTex.dispose();
        upTex = mkUp(crowdCanvas, false, 4242);
        upUpperTex = mkUp(upperCanvas, true, 9173);
        upFor = teamKey;
      }
      const map = up ? upTex : crowdTex;
      if (crowdMat.map !== map) crowdMat.map = map;
      const uMap = up ? upUpperTex : upperTex;
      if (upperCrowdMat.map !== uMap) upperCrowdMat.map = uMap;

      if (bench && people && shown && !reacting && Math.abs(now - idledAt) >= 1 / 15) {
        idledAt = now;
        const live = idle(people, now, ballY !== undefined ? ballY : lastSnap ? lastSnap.los : 50);
        bench.update(live, 1);
        syncUnder(live);
      }
    },
    setSnap(snap) {
      lastSnap = snap;
      paintBoardFor(snap);
      const at = chainSpots(snap);
      sticks.back.position.set(at.x, at.back, 0);
      sticks.front.position.set(at.x, at.front, 0);
      sticks.nearFront.position.set(-CHAINS.off, at.front, 0);
      sticks.marker.position.set(at.boxX, at.box, 0);
      sticks.nearMarker.position.set(-(CHAINS.off - CHAINS.nearer), at.box, 0);
      sticks.chain.position.set(at.x, (at.back + at.front) / 2, 0.03);
      sticks.clip.position.set(at.x, (at.back + at.front) / 2, 0.05);
      sticks.downTex.offset.x = (at.down - 1) / 4;
      if (!bench || !teams) return;
      const key = `${teamKey}|${snap.los}|${snap.togo}|${snap.down}`;
      if (key === snapKey) return;
      snapKey = key;
      people = sidelinePeople(teams, snap);
      reacting = false;
      idledAt = -999;
      bench.update(people, 1);
      bench.group.visible = shown;
      syncUnder(people);
    },
    react(side, since) {
      if (!bench || !people || !shown) return;
      if (!side) {
        if (reacting) {
          bench.update(people, 1);
          syncUnder(people);
          idledAt = -999;
        }
        reacting = false;
        return;
      }
      if (reacting && Math.abs(since - reactedAt) < 1 / 31) return;
      reacting = true;
      reactedAt = since;
      bench.update(cheering(people, side, since), 1);
      bench.group.visible = shown;
    },
    setDetail(sidelines) {
      shown = !!sidelines;
      if (bench) bench.group.visible = props.visible = shown;
    },
  };
}
