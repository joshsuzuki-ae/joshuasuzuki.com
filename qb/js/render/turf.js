import { surface } from "./surface.js";
import { FIELD_WIDTH, HASH_LEFT, HASH_RIGHT, GOAL_OPP, END_LINE_OPP, END_LINE_OWN } from "../sim/field.js";

// The turf is painted once per theme into a top-down texture (grass, mowing
// stripes, end zones, midfield, sideline paint), then drawn every frame in
// horizontal strips. The broadcast camera never yaws, so each screen row is
// one line of constant field y and the strips are exact. Lines and numbers
// stay vector so they're crisp up close.

export const TEX_X0 = -16;
export const TEX_X1 = FIELD_WIDTH + 16;
export const TEX_Y0 = -24;
export const TEX_Y1 = 124;

const BORDER = 2; // the 6-foot white border outside the sidelines and end lines

function rand(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}


// Fine grass grain: per-pixel light and dark speckles plus blade streaks.
let grainTile = null;
function grain() {
  if (grainTile) return grainTile;
  const n = 128;
  const c = surface(n, n);
  const g = c.getContext("2d");
  const img = g.createImageData(n, n);
  const r = rand(91);
  for (let i = 0; i < n * n; i++) {
    const v = r();
    const light = v > 0.5;
    const a = Math.abs(v - 0.5) * 2;
    img.data[i * 4] = light ? 200 : 0;
    img.data[i * 4 + 1] = light ? 230 : 18;
    img.data[i * 4 + 2] = light ? 160 : 0;
    img.data[i * 4 + 3] = Math.round(a * a * 70);
  }
  g.putImageData(img, 0, 0);
  // Short blade streaks along the mowing direction.
  for (let i = 0; i < 260; i++) {
    g.fillStyle = r() > 0.5 ? "rgba(190,230,150,0.10)" : "rgba(0,20,0,0.12)";
    g.fillRect(r() * n, r() * n, 1, 2 + r() * 3);
  }
  grainTile = c;
  return c;
}

// Low-frequency mottling so the grass isn't a flat color.
let mottleTile = null;
function mottle() {
  if (mottleTile) return mottleTile;
  const n = 32;
  const small = surface(n, n);
  const g = small.getContext("2d");
  const img = g.createImageData(n, n);
  const r = rand(17);
  for (let i = 0; i < n * n; i++) {
    const v = r();
    img.data[i * 4] = v > 0.5 ? 120 : 10;
    img.data[i * 4 + 1] = v > 0.5 ? 150 : 30;
    img.data[i * 4 + 2] = v > 0.5 ? 60 : 5;
    img.data[i * 4 + 3] = Math.round(Math.abs(v - 0.5) * 2 * 60);
  }
  g.putImageData(img, 0, 0);
  const big = surface(256, 256);
  const bg = big.getContext("2d");
  bg.imageSmoothingEnabled = true;
  bg.imageSmoothingQuality = "high";
  bg.drawImage(small, 0, 0, 256, 256);
  mottleTile = big;
  return big;
}

const GRASS = {
  day: { base: "#3d7f37", light: "#4a9141", dark: "#367333", out: "#2f6a2e" },
  dusk: { base: "#3a7334", light: "#47833e", dark: "#336830", out: "#2b5e2a" },
  night: { base: "#2f7a37", light: "#3a8a41", dark: "#2b6e32", out: "#1f4f25" },
};

function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.max(0, Math.min(255, Math.round(k > 0 ? v + (255 - v) * k : v * (1 + k))));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

function fitText(g, text, x, y, maxW, h, color, outline) {
  g.save();
  g.translate(x, y);
  // Glyphs' up is toward the far end of the field.
  g.scale(1, -1);
  g.font = `900 ${h}px 'Arial Narrow', 'Roboto Condensed', 'Helvetica Neue', Arial, sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const w = g.measureText(text).width;
  if (w > maxW) g.scale(maxW / w, 1);
  if (outline) {
    g.lineWidth = h * 0.12;
    g.lineJoin = "round";
    g.strokeStyle = outline;
    g.strokeText(text, 0, 0);
  }
  g.fillStyle = color;
  g.fillText(text, 0, 0);
  g.restore();
}

// Paints the field for a theme. `ppy` is texture pixels per yard. Texture
// rows run from the far end toward the camera, the same way screen rows do,
// so each strip's slice is drawn the right way up.
export function buildTurf(theme, ppy) {
  const w = (TEX_X1 - TEX_X0) * ppy;
  const h = (TEX_Y1 - TEX_Y0) * ppy;
  const c = surface(w, h);
  const g = c.getContext("2d");
  const pal = GRASS[theme.time] || GRASS.day;
  const home = theme.home;
  // Field coordinates: x right, y downfield (up in the texture).
  g.setTransform(ppy, 0, 0, -ppy, -TEX_X0 * ppy, TEX_Y1 * ppy);
  g.fillStyle = pal.out;
  g.fillRect(TEX_X0, TEX_Y0, TEX_X1 - TEX_X0, TEX_Y1 - TEX_Y0);
  g.fillStyle = pal.base;
  g.fillRect(-BORDER - 4, END_LINE_OWN - BORDER - 4, FIELD_WIDTH + 2 * BORDER + 8, END_LINE_OPP - END_LINE_OWN + 2 * BORDER + 8);
  // Mowing stripes, 5 yards each, goal line to goal line.
  for (let y = 0; y < 100; y += 5) {
    g.fillStyle = (y / 5) % 2 ? pal.light : pal.dark;
    g.fillRect(0, y, FIELD_WIDTH, 5);
  }
  // Grain and mottling over all the grass.
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = g.createPattern(mottle(), "repeat");
  g.globalAlpha = 0.9;
  g.fillRect(0, 0, w, h);
  g.fillStyle = g.createPattern(grain(), "repeat");
  g.globalAlpha = 1;
  g.fillRect(0, 0, w, h);
  g.restore();
  // Worn turf between the hashes, heaviest around midfield.
  const r = rand(5);
  for (let i = 0; i < 60; i++) {
    const y = 6 + r() * 88;
    const x = HASH_LEFT - 1 + r() * (HASH_RIGHT - HASH_LEFT + 2);
    const rad = 0.6 + r() * 1.6;
    g.fillStyle = `rgba(150,140,90,${0.04 + r() * 0.05 * (1 - Math.abs(y - 50) / 60)})`;
    g.beginPath();
    g.ellipse(x, y, rad * 1.4, rad, 0, 0, Math.PI * 2);
    g.fill();
  }

  // End zones in the home team's color, the city across each.
  for (const [a, b, dir] of [[END_LINE_OWN, 0, -1], [GOAL_OPP, END_LINE_OPP, 1]]) {
    g.fillStyle = home.primary;
    g.fillRect(0, a, FIELD_WIDTH, b - a);
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 0.35;
    g.fillStyle = g.createPattern(grain(), "repeat");
    g.fillRect(0, (TEX_Y1 - b) * ppy, w, (b - a) * ppy);
    g.restore();
    const midY = (a + b) / 2;
    // Letters face the field of play.
    g.save();
    g.translate(FIELD_WIDTH / 2, midY);
    if (dir < 0) g.rotate(Math.PI);
    fitText(g, home.label.toUpperCase(), 0, 0, FIELD_WIDTH - 12, 5.2, "#ffffff", home.secondary);
    g.restore();
    g.fillStyle = home.secondary;
    g.globalAlpha = 0.9;
    g.fillRect(0.6, a + 0.6, FIELD_WIDTH - 1.2, 0.35);
    g.fillRect(0.6, b - 0.95, FIELD_WIDTH - 1.2, 0.35);
    g.globalAlpha = 1;
  }

  // Midfield: a team-color disc with the city.
  g.save();
  g.translate(FIELD_WIDTH / 2, 50);
  g.fillStyle = shade(home.secondary, -0.05);
  g.beginPath();
  g.arc(0, 0, 4.9, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = home.primary;
  g.beginPath();
  g.arc(0, 0, 4.4, 0, Math.PI * 2);
  g.fill();
  fitText(g, home.label.toUpperCase(), 0, 0, 7.6, 1.6, "#ffffff", null);
  g.restore();

  // Team areas between the 32s: a dark apron and the yellow coaching line.
  for (const side of [-1, 1]) {
    const x0 = side < 0 ? -BORDER - 12 : FIELD_WIDTH + BORDER;
    g.fillStyle = side < 0 ? shade(home.primary, -0.55) : shade(theme.away.primary, -0.55);
    g.globalAlpha = 0.55;
    g.fillRect(x0 + (side < 0 ? 0 : 2), 32, 10, 36);
    g.globalAlpha = 1;
    g.fillStyle = "rgba(250,214,40,0.9)";
    const lx = side < 0 ? -BORDER - 2 : FIELD_WIDTH + BORDER + 1.85;
    for (let y = 25; y < 75; y += 1.5) g.fillRect(lx, y, 0.15, 0.9);
  }

  if (theme.weather === "snow") {
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 0.42;
    g.fillStyle = "#e9eef5";
    g.fillRect(0, 0, w, h);
    g.globalAlpha = 0.6;
    g.fillStyle = g.createPattern(grain(), "repeat");
    g.fillRect(0, 0, w, h);
    g.restore();
    // Plowed paths along the yard lines show green through.
    g.fillStyle = "rgba(60,110,55,0.28)";
    for (let y = 0; y <= 100; y += 5) g.fillRect(0, y - 0.35, FIELD_WIDTH, 0.7);
  } else if (theme.weather === "rain") {
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = "rgba(10,30,20,0.18)";
    g.fillRect(0, 0, w, h);
    g.restore();
  }

  // Mip levels so distant rows don't shimmer.
  const levels = [c];
  let prev = c;
  for (let i = 0; i < 3; i++) {
    const m = surface(prev.width / 2, prev.height / 2);
    const mg = m.getContext("2d");
    mg.imageSmoothingEnabled = true;
    mg.imageSmoothingQuality = "high";
    mg.drawImage(prev, 0, 0, m.width, m.height);
    levels.push(m);
    prev = m;
  }
  return { levels, ppy, key: theme.key };
}

// Field y under screen row `sy` (camera looks straight downfield).
function groundY(b, H, sy) {
  const py = -(sy - H / 2) / b.focal;
  const dz = b.f[2] + b.u[2] * py;
  if (dz >= -1e-5) return Infinity;
  const dy = b.f[1] + b.u[1] * py;
  return b.pos[1] + dy * (-b.pos[2] / dz);
}

// Draws the turf texture in strips `step` pixels tall. `smooth` false trades
// filtering for speed on weak devices.
export function drawTurf(ctx, cam, turf, step, smooth = true) {
  const b = cam.basis;
  const W = cam.W;
  const H = cam.H;
  // First row: where the far edge of the texture sits (or the horizon).
  const fy = b.pos[2];
  let top = 0;
  {
    const d1 = TEX_Y1 - b.pos[1];
    const zc = d1 * b.f[1] - fy * b.f[2];
    if (zc > 0.4) top = Math.max(0, Math.floor(H / 2 - (b.focal * (d1 * b.u[1] - fy * b.u[2])) / zc));
  }
  const tw = turf.levels[0].width;
  const ppy = turf.ppy;
  const prevSmooth = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = smooth;
  let yA = groundY(b, H, top);
  if (yA > TEX_Y1) yA = TEX_Y1;
  for (let sy = top; sy < H; sy += step) {
    let yB = groundY(b, H, sy + step);
    if (yB > TEX_Y1) yB = TEX_Y1;
    if (yA < TEX_Y0) break;
    const y0 = Math.max(TEX_Y0, yB);
    const y1 = yA;
    yA = yB;
    if (y1 <= y0) continue;
    const ym = (y0 + y1) / 2;
    const zc = (ym - b.pos[1]) * b.f[1] - fy * b.f[2];
    if (zc < 0.4) continue;
    const k = b.focal / zc;
    const xl0 = W / 2 + (TEX_X0 - b.pos[0]) * k;
    const xr0 = W / 2 + (TEX_X1 - b.pos[0]) * k;
    const xl = Math.max(0, xl0);
    const xr = Math.min(W, xr0);
    const u0 = (xl - xl0) / (xr0 - xl0);
    const u1 = (xr - xl0) / (xr0 - xl0);
    if (xr <= xl || u1 <= u0) continue;
    // Texture pixels per screen pixel decides the mip level.
    const ratio = Math.max(((u1 - u0) * tw) / (xr - xl), ((y1 - y0) * ppy) / step / 3);
    const lv = ratio < 1.6 ? 0 : ratio < 3.2 ? 1 : ratio < 6.4 ? 2 : 3;
    const img = turf.levels[lv];
    const sc = img.width / tw;
    const sx = u0 * img.width;
    const sw = (u1 - u0) * img.width;
    const syy = (TEX_Y1 - y1) * ppy * sc;
    const sh = Math.max(0.5, (y1 - y0) * ppy * sc);
    ctx.drawImage(img, sx, syy, sw, sh, xl, sy - 0.25, xr - xl, step + 0.5);
  }
  ctx.imageSmoothingEnabled = prevSmooth;
}

// ---------------------------------------------------------------- markings

function P(cam, x, y, z = 0) {
  const { pos, f, r, u, focal } = cam.basis;
  const dx = x - pos[0];
  const dy = y - pos[1];
  const dz = z - pos[2];
  const zc = dx * f[0] + dy * f[1] + dz * f[2];
  if (zc < 0.4) return null;
  return { x: cam.W / 2 + (focal * (dx * r[0] + dy * r[1] + dz * r[2])) / zc, y: cam.H / 2 - (focal * (dx * u[0] + dy * u[1] + dz * u[2])) / zc, scale: focal / zc };
}

// A painted quad added to the current path.
function quad(ctx, cam, x0, y0, x1, y1) {
  const a = P(cam, x0, y0);
  const b = P(cam, x1, y0);
  const c = P(cam, x1, y1);
  const d = P(cam, x0, y1);
  if (!a || !b || !c || !d) return;
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.lineTo(c.x, c.y);
  ctx.lineTo(d.x, d.y);
  ctx.closePath();
}

// Yard-number digits baked once; drawing a glyph sprite is far cheaper than
// rasterizing text every frame.
const DIGIT_PX = 64;
let digits = null;
function digitSprites() {
  if (digits) return digits;
  digits = {};
  for (const ch of "012345") {
    const c = surface(DIGIT_PX * 0.72, DIGIT_PX * 0.86);
    const g = c.getContext("2d");
    g.font = `800 ${DIGIT_PX}px 'Arial Narrow', 'Roboto Condensed', 'Helvetica Neue', Arial, sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    g.fillStyle = "#fafaf6";
    const w = g.measureText(ch).width;
    g.setTransform(Math.min(1, (c.width - 4) / w), 0, 0, 1, c.width / 2, c.height - 4);
    g.fillText(ch, 0, 0);
    digits[ch] = c;
  }
  return digits;
}

// A digit flat on the turf, bottom-center at (x, y); `rot` is the baseline
// direction in field coords.
function groundDigit(ctx, cam, ch, x, y, sizeYards, rot) {
  const img = digitSprites()[ch];
  const o = P(cam, x, y);
  const bx = P(cam, x + Math.cos(rot), y + Math.sin(rot));
  const up = rot + Math.PI / 2;
  const ux = P(cam, x + Math.cos(up), y + Math.sin(up));
  if (!o || !bx || !ux) return;
  const k = sizeYards / DIGIT_PX;
  ctx.save();
  ctx.transform((bx.x - o.x) * k, (bx.y - o.y) * k, -(ux.x - o.x) * k, -(ux.y - o.y) * k, o.x, o.y);
  ctx.drawImage(img, -img.width / 2, -img.height + 4);
  ctx.restore();
}

// Text flat on the turf; `rot` is the baseline direction in field coords.
function groundText(ctx, cam, text, x, y, sizeYards, rot, scaleX = 1) {
  const o = P(cam, x, y);
  const bx = P(cam, x + Math.cos(rot), y + Math.sin(rot));
  const up = rot + Math.PI / 2;
  const ux = P(cam, x + Math.cos(up), y + Math.sin(up));
  if (!o || !bx || !ux) return;
  const k = sizeYards / 20;
  ctx.save();
  ctx.transform((bx.x - o.x) * k * scaleX, (bx.y - o.y) * k * scaleX, -(ux.x - o.x) * k, -(ux.y - o.y) * k, o.x, o.y);
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

// Yard lines, hashes, sideline marks, numbers with direction arrows, the
// try line, and goal and end lines: NFL dimensions. One path for the lines.
// `light` drops the sideline ticks and far hashes, for a moving camera on
// weak devices.
export function drawMarkings(ctx, cam, alpha = 0.92, light = false) {
  const y0 = Math.max(END_LINE_OWN, cam.y + 1.5);
  const far = cam.y + 130;
  const hashFar = cam.y + (light ? 50 : 75);
  ctx.beginPath();
  const lw = 0.111; // 4 inches
  // The 6-foot white border outside the sidelines and end lines.
  const yEnd = Math.min(END_LINE_OPP + BORDER, far);
  const yb = Math.max(END_LINE_OWN - BORDER, cam.y + 1.5);
  quad(ctx, cam, -BORDER, yb, 0, yEnd);
  quad(ctx, cam, FIELD_WIDTH, yb, FIELD_WIDTH + BORDER, yEnd);
  if (END_LINE_OPP < far) quad(ctx, cam, 0, END_LINE_OPP, FIELD_WIDTH, END_LINE_OPP + BORDER);
  if (END_LINE_OWN - BORDER > yb) quad(ctx, cam, 0, END_LINE_OWN - BORDER, FIELD_WIDTH, END_LINE_OWN);
  for (let y = 0; y <= 100; y += 5) {
    if (y < y0 || y > far) continue;
    const w = y === 0 || y === 100 ? 0.222 : lw;
    // Yard lines stop 8 inches short of the white border.
    quad(ctx, cam, 0.22, y - w / 2, FIELD_WIDTH - 0.22, y + w / 2);
  }
  for (let y = Math.max(1, Math.ceil(y0)); y < Math.min(100, hashFar); y++) {
    if (y % 5 === 0) continue;
    const a = y - lw / 2;
    const b = y + lw / 2;
    quad(ctx, cam, HASH_LEFT - 0.667, a, HASH_LEFT, b);
    quad(ctx, cam, HASH_RIGHT, a, HASH_RIGHT + 0.667, b);
    if (light) continue;
    quad(ctx, cam, 0.13, a, 0.8, b);
    quad(ctx, cam, FIELD_WIDTH - 0.8, a, FIELD_WIDTH - 0.13, b);
  }
  // Try lines at both 2-yard lines.
  for (const y of [2, 98]) if (y >= y0 && y <= far) quad(ctx, cam, FIELD_WIDTH / 2 - 0.5, y - lw / 2, FIELD_WIDTH / 2 + 0.5, y + lw / 2);
  ctx.fillStyle = `rgba(250,250,246,${alpha})`;
  ctx.fill();

  // Numbers: 6 feet tall, tops 9 yards from the sideline, tops toward it.
  const prevAlpha = ctx.globalAlpha;
  ctx.globalAlpha = prevAlpha * alpha;
  const arrows = [];
  for (let y = 10; y < 100; y += 10) {
    if (y < y0 || y > far - 10) continue;
    const n = y <= 50 ? y : 100 - y;
    const tens = String(Math.floor(n / 10));
    for (const side of [-1, 1]) {
      // Bottoms 11 yards in from the sideline, tops toward it; the yard line
      // runs between the two digits.
      const xBase = side < 0 ? 11 : FIELD_WIDTH - 11;
      const rot = side < 0 ? Math.PI / 2 : -Math.PI / 2;
      const dir = side < 0 ? 1 : -1;
      groundDigit(ctx, cam, tens, xBase, y - dir * 0.98, 2.75, rot);
      groundDigit(ctx, cam, "0", xBase, y + dir * 0.98, 2.75, rot);
      if (n !== 50) arrows.push({ side, y, toward: y < 50 ? -1 : 1 });
    }
  }
  ctx.beginPath();
  for (const a of arrows) {
    const xm = a.side < 0 ? 9.7 : FIELD_WIDTH - 9.7;
    const tip = a.y + a.toward * 2.75;
    const back = a.y + a.toward * 2.1;
    const p1 = P(cam, xm, tip);
    const p2 = P(cam, xm - 0.32, back);
    const p3 = P(cam, xm + 0.32, back);
    if (!p1 || !p2 || !p3) continue;
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.lineTo(p3.x, p3.y);
    ctx.closePath();
  }
  ctx.fill();
  ctx.globalAlpha = prevAlpha;
}

// The yellow line to gain and blue line of scrimmage, painted under the
// players like the broadcast's virtual lines.
export function drawVirtualLines(ctx, cam, los, ltg) {
  ctx.beginPath();
  quad(ctx, cam, 0, los - 0.17, FIELD_WIDTH, los + 0.17);
  ctx.fillStyle = "rgba(60,130,255,0.9)";
  ctx.fill();
  if (ltg < GOAL_OPP) {
    ctx.beginPath();
    quad(ctx, cam, 0, ltg - 0.3, FIELD_WIDTH, ltg + 0.3);
    ctx.fillStyle = "rgba(255,221,0,0.25)";
    ctx.fill();
    ctx.beginPath();
    quad(ctx, cam, 0, ltg - 0.16, FIELD_WIDTH, ltg + 0.16);
    ctx.fillStyle = "rgba(255,226,20,0.96)";
    ctx.fill();
  }
}

// The broadcast's down-and-distance box painted on the turf at the line.
export function drawDownBox(ctx, cam, text, x, y) {
  const a = P(cam, x - 3.2, y - 0.9);
  const b = P(cam, x + 3.2, y - 0.9);
  const c = P(cam, x + 3.2, y + 0.9);
  const d = P(cam, x - 3.2, y + 0.9);
  if (!a || !b || !c || !d) return;
  ctx.fillStyle = "rgba(10,16,30,0.62)";
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.lineTo(c.x, c.y);
  ctx.lineTo(d.x, d.y);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "rgba(255,221,0,0.95)";
  ctx.beginPath();
  const e = P(cam, x - 3.2, y + 0.9);
  const f = P(cam, x - 2.9, y + 0.9);
  const g = P(cam, x - 2.9, y - 0.9);
  if (e && f && g) {
    ctx.moveTo(e.x, e.y);
    ctx.lineTo(f.x, f.y);
    ctx.lineTo(g.x, g.y);
    ctx.lineTo(a.x, a.y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.font = "800 20px system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#ffffff";
  groundText(ctx, cam, text, x + 0.15, y, 1.25, 0, 1);
}
