import { surface } from "./surface.js";
import { FIELD_WIDTH, END_LINE_OPP, GOAL_OPP, END_LINE_OWN } from "../sim/field.js";
import { drawSpriteFigure } from "./figures.js";
import { uniform } from "./teams.js";

// The bowl around the field: sky, stands with a home crowd and ribbon
// boards, light rigs, the sidelines, goalposts, and the weather. Everything
// textured is painted once per theme; per frame it's affine-mapped quads.

const EDGE = 16; // stands start this far outside each sideline
const END_Y = 126; // and behind the far end line
const PERIOD = 32; // yards of crowd texture before it repeats
const TPY = 16; // crowd texture pixels per yard along the stands
const U = 160; // crowd texture height (top of the stands to the wall)
const END_X0 = -EDGE - 36;
const END_X1 = FIELD_WIDTH + EDGE + 36;


function rand(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

function mix(hex, to, k) {
  const a = rgb(hex);
  const b = rgb(to);
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * k)},${Math.round(a[1] + (b[1] - a[1]) * k)},${Math.round(a[2] + (b[2] - a[2]) * k)})`;
}

export const LIGHT = {
  day: { sky: ["#4f8fd1", "#a9cdea", "#dce9f2"], haze: "rgba(200,220,236,", hazeA: 0.38, crowdTint: null, structure: "#5d636c", shadow: "rgba(0,0,0,0.34)", glow: 0 },
  dusk: { sky: ["#2c3f72", "#c47f6a", "#f2b072"], haze: "rgba(240,180,130,", hazeA: 0.34, crowdTint: "rgba(255,140,60,0.10)", structure: "#4a4648", shadow: "rgba(10,10,30,0.4)", glow: 0.6 },
  night: { sky: ["#03060d", "#0c1426", "#1d2b48"], haze: "rgba(40,60,100,", hazeA: 0.32, crowdTint: "rgba(0,4,16,0.42)", structure: "#20242c", shadow: "rgba(0,0,0,0.2)", glow: 1 },
};

function lightFor(theme) {
  const L = { ...LIGHT[theme.time] };
  if (theme.weather === "rain") {
    L.sky = theme.time === "night" ? ["#05070c", "#121822", "#252f3e"] : ["#59616d", "#7e8792", "#9aa3ad"];
    L.haze = theme.time === "night" ? "rgba(70,80,100," : "rgba(150,160,172,";
    L.hazeA = 0.55;
    L.shadow = "rgba(0,0,0,0.18)";
  } else if (theme.weather === "snow") {
    L.sky = theme.time === "night" ? ["#0a0d14", "#1c2330", "#3a4252"] : ["#7d8795", "#b4bcc7", "#d6dbe2"];
    L.haze = theme.time === "night" ? "rgba(120,130,150," : "rgba(225,230,238,";
    L.hazeA = 0.48;
    L.shadow = "rgba(0,0,0,0.16)";
  }
  return L;
}

// ---------------------------------------------------------------- assets

// One crowd texture: rim, upper bowl, ribbon board, lower bowl, wall.
// Rows run top (rim) to bottom (wall); x runs along the stands.
const ROWS = { rim: [0, 10], upper: [10, 72], ribbon: [72, 84], lower: [84, 150], wall: [150, 160] };

function paintCrowd(theme, light, cheer, seed) {
  const w = PERIOD * TPY;
  const c = surface(w, U);
  const g = c.getContext("2d");
  const home = theme.home;
  const away = theme.away;
  const r = rand(seed);
  g.fillStyle = light.structure;
  g.fillRect(0, 0, w, U);
  // Seats: dark team color between fans.
  g.fillStyle = mix(home.primary, "#000000", 0.55);
  g.fillRect(0, ROWS.upper[0], w, ROWS.upper[1] - ROWS.upper[0]);
  g.fillRect(0, ROWS.lower[0], w, ROWS.lower[1] - ROWS.lower[0]);
  const skins = ["#8d5a3b", "#c69472", "#e0b48f", "#6b432c", "#a8754f"];
  const shirts = [];
  const add = (col, n) => {
    for (let i = 0; i < n; i++) shirts.push(col);
  };
  add(home.primary, 34);
  add(home.secondary, 18);
  add("#f2f2f0", 10);
  add("#151515", 10);
  add(mix(home.primary, "#ffffff", 0.3), 6);
  add("#6e7480", 6);
  add(home.accent || "#ffffff", 4);
  const awayCols = [away.primary, away.secondary];
  for (const [y0, y1] of [ROWS.upper, ROWS.lower]) {
    for (let y = y0 + 1; y < y1 - 3; y += 4) {
      for (let x = 0; x < w; x += 3) {
        if (r() < 0.04) continue; // an empty seat
        // A pocket of visiting fans in each section.
        const visitor = x % 256 > 200 && x % 256 < 226 && r() < 0.7;
        const shirt = visitor ? awayCols[(r() * 2) | 0] : shirts[(r() * shirts.length) | 0];
        const jx = x + (r() < 0.5 ? 0 : 1);
        const up = cheer && r() < 0.55 ? 1 : 0;
        g.fillStyle = shirt;
        g.fillRect(jx, y + 1 - up, 2, 2);
        g.fillStyle = skins[(r() * skins.length) | 0];
        g.fillRect(jx, y - up, 2, 1);
        if (cheer && up && r() < 0.5) {
          g.fillStyle = shirt;
          g.fillRect(jx + (r() < 0.5 ? -1 : 2), y - 2, 1, 2);
        }
      }
    }
  }
  // Aisles between sections, and the tunnel mouths in the lower bowl.
  g.fillStyle = mix(light.structure, "#ffffff", 0.12);
  for (let x = 46; x < w; x += 96) {
    g.fillRect(x, ROWS.upper[0], 4, ROWS.upper[1] - ROWS.upper[0]);
    g.fillRect(x + 48, ROWS.lower[0], 4, ROWS.lower[1] - ROWS.lower[0]);
  }
  g.fillStyle = "#0c0d10";
  for (let x = 20; x < w; x += 192) g.fillRect(x, ROWS.lower[0] + 22, 14, 12);
  // Ribbon board: LED band in team color with the city.
  const [rb0, rb1] = ROWS.ribbon;
  g.fillStyle = "#0b0d12";
  g.fillRect(0, rb0, w, rb1 - rb0);
  g.fillStyle = home.primary;
  g.fillRect(0, rb0 + 2, w, rb1 - rb0 - 4);
  g.fillStyle = home.secondary;
  g.fillRect(0, rb0 + 2, w, 1);
  g.fillRect(0, rb1 - 3, w, 1);
  g.font = "900 8px 'Arial Narrow', Arial, sans-serif";
  g.textBaseline = "middle";
  g.fillStyle = "#ffffff";
  const label = home.label.toUpperCase();
  const step = Math.max(140, g.measureText(label).width + 50);
  for (let x = 8; x < w; x += step) g.fillText(label, x, (rb0 + rb1) / 2 + 0.5);
  // Rim fascia and padded wall.
  g.fillStyle = mix(light.structure, "#000000", 0.25);
  g.fillRect(0, 0, w, 3);
  g.fillStyle = home.primary;
  g.fillRect(0, ROWS.wall[0], w, ROWS.wall[1] - ROWS.wall[0]);
  g.fillStyle = home.secondary;
  g.fillRect(0, ROWS.wall[0] + 1, w, 1);
  if (light.crowdTint) {
    g.fillStyle = light.crowdTint;
    g.fillRect(0, 0, w, U);
  }
  if (theme.weather === "snow") {
    g.fillStyle = "rgba(230,236,245,0.18)";
    g.fillRect(0, 0, w, U);
  }
  // Repaint the ribbon over any tint: it's lit from inside.
  if (theme.time === "night") {
    g.globalAlpha = 0.85;
    g.fillStyle = home.primary;
    g.fillRect(0, rb0 + 3, w, rb1 - rb0 - 6);
    g.fillStyle = "#ffffff";
    for (let x = 8; x < w; x += step) g.fillText(label, x, (rb0 + rb1) / 2 + 0.5);
    g.globalAlpha = 1;
  }
  return c;
}

function paintGlow() {
  const c = surface(64, 64);
  const g = c.getContext("2d");
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,250,235,0.95)");
  gr.addColorStop(0.18, "rgba(255,244,214,0.45)");
  gr.addColorStop(0.5, "rgba(255,236,200,0.12)");
  gr.addColorStop(1, "rgba(255,236,200,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  return c;
}

function paintClouds(theme) {
  const c = surface(512, 96);
  const g = c.getContext("2d");
  const r = rand(23);
  const col = theme.weather === "rain" || theme.weather === "snow" ? "rgba(120,128,140,0.5)" : theme.time === "dusk" ? "rgba(255,200,170,0.4)" : theme.time === "night" ? "rgba(60,70,95,0.25)" : "rgba(255,255,255,0.55)";
  for (let i = 0; i < 26; i++) {
    const x = r() * 512;
    const y = 30 + r() * 50;
    const rx = 24 + r() * 50;
    const ry = 8 + r() * 14;
    for (const dx of [-512, 0, 512]) {
      const gr = g.createRadialGradient(x + dx, y, 0, x + dx, y, rx);
      gr.addColorStop(0, col);
      gr.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = gr;
      g.beginPath();
      g.ellipse(x + dx, y, rx, ry, 0, 0, Math.PI * 2);
      g.fill();
    }
  }
  return c;
}

// Sideline sprites: players and coaches in each team's colors, facing the
// field from either side.
// Painted on first use, a couple per frame, so a new theme never stalls one.
function paintSideline(theme) {
  const S = 30; // pixels per yard in the sprite
  const specs = {};
  for (const [key, team, home] of [["home", theme.home, true], ["away", theme.away, false]]) {
    const uni = uniform(team, home);
    const coach = { ...uni, coach: true, jersey: team.primary, sleeve: team.primary, pants: "#2a2a2c", helmet: team.secondary === "#FFFFFF" ? "#111111" : team.secondary, socks: "#2a2a2c", trim: "#c79d7a" };
    specs[key] = [[uni, "stand", 1], [uni, "lean", 2], [uni, "stand", 3], [coach, "stand", 4]];
  }
  const made = { home: [], away: [] };
  let budget = 0;
  return {
    newFrame() {
      budget = 2;
    },
    get(key, kind) {
      let c = made[key][kind];
      if (c || budget <= 0) return c || null;
      budget--;
      const [uni, pose, seed] = specs[key][kind];
      c = surface(S * 1.6, S * 2.3);
      const g = c.getContext("2d");
      if (key === "away") {
        g.translate(c.width, 0);
        g.scale(-1, 1);
      }
      drawSpriteFigure(g, c.width / 2, c.height - 2, S, uni, seed, pose);
      made[key][kind] = c;
      return c;
    },
  };
}

let glowSprite = null;

// Crowd, clouds and the sideline layout. Runs in the paint worker.
export function buildStadium(theme) {
  const light = lightFor(theme);
  const people = [];
  const r = rand(77);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 34; i++) {
      const coach = i < 4;
      const y = coach ? 40 + r() * 20 : 33 + r() * 34;
      const off = coach ? 2.8 + r() * 0.6 : 3.6 + r() * 4.2;
      people.push({ side, y, x: side < 0 ? -off : FIELD_WIDTH + off, kind: coach ? 3 : (r() * 3) | 0 });
    }
  }
  people.sort((a, b) => b.y - a.y);
  const crowd = [paintCrowd(theme, light, false, 11), paintCrowd(theme, light, true, 11)];
  return { light, crowd, end: crowd.map(tileEnd), clouds: paintClouds(theme), people };
}

// The crowd texture tiled across the whole end-stand width.
function tileEnd(src) {
  const c = surface((END_X1 - END_X0) * TPY, U);
  const g = c.getContext("2d");
  for (let x = 0; x < c.width; x += src.width) g.drawImage(src, x, 0);
  return c;
}

// Sideline sprites draw players with the figure code; cheap, main thread.
export function buildSideline(theme) {
  return paintSideline(theme);
}

// ---------------------------------------------------------------- drawing

function P(cam, x, y, z = 0) {
  const { pos, f, r, u, focal } = cam.basis;
  const dx = x - pos[0];
  const dy = y - pos[1];
  const dz = z - pos[2];
  const zc = dx * f[0] + dy * f[1] + dz * f[2];
  if (zc < 0.4) return null;
  return { x: cam.W / 2 + (focal * (dx * r[0] + dy * r[1] + dz * r[2])) / zc, y: cam.H / 2 - (focal * (dx * u[0] + dy * u[1] + dz * u[2])) / zc, scale: focal / zc, depth: zc };
}

// Screen row of the horizon.
export function horizonRow(cam) {
  const { f, u, focal } = cam.basis;
  if (Math.abs(u[2]) < 1e-6) return -1e4;
  return cam.H / 2 + (f[2] / u[2]) * focal;
}

export function drawSky(ctx, cam, A, t, wind, clouds = true) {
  const W = cam.W;
  const H = cam.H;
  const hz = horizonRow(cam);
  const sky = A.light.sky;
  const g = ctx.createLinearGradient(0, Math.min(hz - H * 0.9, -10), 0, hz);
  g.addColorStop(0, sky[0]);
  g.addColorStop(0.7, sky[1]);
  g.addColorStop(1, sky[2]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, Math.max(0, Math.min(H, hz + 2)));
  ctx.fillStyle = A.light.structure;
  if (hz < H) ctx.fillRect(0, Math.max(0, hz), W, H - Math.max(0, hz));
  if (hz > 0 && clouds) {
    const drift = (t * (2 + Math.abs(wind) * 3)) % 512;
    const ch = Math.min(hz * 0.9, 140);
    const cw = (512 * ch) / 96;
    for (let x = -drift * (cw / 512); x < W; x += cw) ctx.drawImage(A.clouds, x, hz - ch * 1.05, cw, ch);
  }
}

// Map texture rect (sx, sy, sw, sh) onto the parallelogram at O spanned by
// A (texture x) and B (texture y).
function texQuad(ctx, m, img, sx, sy, sw, sh, O, Ax, Ay, Bx, By) {
  const a = Ax / sw;
  const b = Ay / sw;
  const c = Bx / sh;
  const d = By / sh;
  ctx.setTransform(m.a * a + m.c * b, m.b * a + m.d * b, m.a * c + m.c * d, m.b * c + m.d * d, m.a * O.x + m.c * O.y + m.e, m.b * O.x + m.d * O.y + m.f);
  ctx.drawImage(img, sx, sy, sw + 0.6, sh, 0, 0, sw + 0.6, sh);
}

// Stand profile: (outward, up) points from the wall to the rim, and the
// crowd texture rows each segment shows.
const PROFILE = [
  [0, 0],
  [17, 11.2],
  [17.5, 12.8],
  [36, 26],
];
// One quad for the whole profile, for a moving camera on weak devices.
const WHOLE = [{ a: 0, b: 3, v0: 0, v1: U }];
const SEGMENTS = [
  { a: 0, b: 1, v0: ROWS.lower[0], v1: ROWS.wall[1] },
  { a: 1, b: 2, v0: ROWS.ribbon[0], v1: ROWS.ribbon[1] },
  { a: 2, b: 3, v0: 0, v1: ROWS.upper[1] },
];

export function drawStands(ctx, cam, A, t, cheer, detail, moving = false) {
  const segments = moving && detail ? WHOLE : SEGMENTS;
  const m = ctx.getTransform();
  const img = A.crowd[cheer > 0.25 && Math.floor(t * 7) % 2 ? 1 : 0];
  const W = cam.W;
  drawEndStands(ctx, cam, A, cheer > 0.25 && Math.floor(t * 7) % 2 ? 1 : 0, moving && detail ? 4 : 2);
  // Side stands, far to near, in bands sized by distance.
  const yNear = Math.max(END_LINE_OWN - 14, cam.y + 3);
  const bandK = moving && detail ? 0.4 : detail >= 2 ? 0.22 : detail ? 0.14 : 0.08;
  for (const side of [-1, 1]) {
    const edgeX = side < 0 ? -EDGE : FIELD_WIDTH + EDGE;
    let y1 = END_Y + 36;
    let prev = null;
    while (y1 > yNear) {
      const depth = Math.max(1, y1 - cam.y);
      let L = Math.min(8, Math.max(1, depth * bandK));
      // Don't cross the texture's repeat.
      const k = side < 0 ? ((y1 % PERIOD) + PERIOD) % PERIOD : ((-y1 % PERIOD) + PERIOD) % PERIOD;
      if (side < 0 && k > 0 && k < L) L = k;
      if (side > 0) {
        const room = PERIOD - k;
        if (room > 0 && room < L) L = room;
      }
      const y0 = Math.max(yNear, y1 - L);
      const row1 = prev || PROFILE.map(([out, up]) => P(cam, edgeX + side * out, y1, up));
      const row0 = PROFILE.map(([out, up]) => P(cam, edgeX + side * out, y0, up));
      prev = row0;
      const pts = [...row0, ...row1];
      if (pts.some((p) => !p) || (side < 0 && Math.max(row0[0].x, row1[0].x) < 0) || (side > 0 && Math.min(row0[0].x, row1[0].x) > W)) {
        y1 = y0;
        continue;
      }
      // Texture x runs along the stands so the ribbon reads left to right.
      const ya = side < 0 ? y0 : y1;
      const yb = side < 0 ? y1 : y0;
      const ra = side < 0 ? row0 : row1;
      const rb = side < 0 ? row1 : row0;
      const tx = side < 0 ? (((ya % PERIOD) + PERIOD) % PERIOD) * TPY : (((-ya % PERIOD) + PERIOD) % PERIOD) * TPY;
      const sw = Math.abs(yb - ya) * TPY;
      for (const sg of segments) {
        const O = ra[sg.b];
        // The lowest segment takes its width from the wall line along the
        // field, so that edge is exact; the rest from their tops.
        const e = sg.a === 0 ? sg.a : sg.b;
        texQuad(ctx, m, img, tx, sg.v0, sw, sg.v1 - sg.v0, O, rb[e].x - ra[e].x, rb[e].y - ra[e].y, ra[sg.a].x - O.x, ra[sg.a].y - O.y);
      }
      y1 = y0;
    }
  }
  ctx.setTransform(m);
  drawRigs(ctx, cam, A);
}

// End stands behind the far end zone. The camera never yaws, so each screen
// row is one point on the stands' profile: draw them in strips like the turf.
function drawEndStands(ctx, cam, A, frame, step) {
  const img = A.end[frame];
  const { pos, f, u, focal } = cam.basis;
  const W = cam.W;
  const H = cam.H;
  const pts = PROFILE.map(([out, up]) => [END_Y + out * 0.9, up]);
  const rowOf = (y, z) => {
    const dy = y - pos[1];
    const dz = z - pos[2];
    const d = dy * f[1] + dz * f[2];
    return d > 0.4 ? H / 2 - (focal * (dy * u[1] + dz * u[2])) / d : null;
  };
  for (const sg of SEGMENTS) {
    const [ya, za] = pts[sg.a];
    const [yb, zb] = pts[sg.b];
    const rb = rowOf(ya, za);
    const rt = rowOf(yb, zb);
    if (rb === null || rt === null || rb <= rt) continue;
    const dy0 = ya - pos[1];
    const dz0 = za - pos[2];
    const n0 = dy0 * u[1] + dz0 * u[2];
    const n1 = (yb - ya) * u[1] + (zb - za) * u[2];
    const d0 = dy0 * f[1] + dz0 * f[2];
    const d1 = (yb - ya) * f[1] + (zb - za) * f[2];
    const top = Math.max(0, Math.floor(rt));
    const bottom = Math.min(H, Math.ceil(rb));
    const tAt = (sy) => {
      const k = (H / 2 - sy) / focal;
      return Math.min(1, Math.max(0, (k * d0 - n0) / (n1 - k * d1)));
    };
    let tA = tAt(top);
    for (let sy = top; sy < bottom; sy += step) {
      const tB = tAt(Math.min(bottom, sy + step));
      const tm = (tA + tB) / 2;
      const den = d0 + tm * d1;
      if (den > 0.4) {
        const k = focal / den;
        const xl = W / 2 + (END_X0 - pos[0]) * k;
        const xr = W / 2 + (END_X1 - pos[0]) * k;
        const v0 = sg.v1 - tA * (sg.v1 - sg.v0);
        const v1 = sg.v1 - tB * (sg.v1 - sg.v0);
        ctx.drawImage(img, 0, v0, img.width, Math.max(0.5, v1 - v0), xl, sy - 0.25, xr - xl, step + 0.5);
      }
      tA = tB;
    }
  }
}

// Light rigs along the rim: lit with bloom at night and dusk.
function drawRigs(ctx, cam, A) {
  const glow = A.light.glow;
  const rim = PROFILE[3][1] + 2.5;
  const spots = [];
  for (let y = END_LINE_OWN - 8; y <= END_Y + 20; y += 14) {
    spots.push([-EDGE - 36, y], [FIELD_WIDTH + EDGE + 36, y]);
  }
  for (let x = -20; x <= FIELD_WIDTH + 20; x += 18) spots.push([x, END_Y + 34]);
  ctx.fillStyle = glow ? "#fff6dc" : "#3b4049";
  const lit = [];
  for (const [x, y] of spots) {
    if (y < cam.y + 4) continue;
    const p = P(cam, x, y, rim);
    if (!p || p.x < -60 || p.x > cam.W + 60 || p.y < -60) continue;
    const s = Math.max(1.5, p.scale);
    ctx.fillRect(p.x - s * 2.2, p.y - s * 0.6, s * 4.4, s * 1.2);
    lit.push(p);
  }
  if (!glow || !lit.length) return;
  if (!glowSprite) glowSprite = paintGlow();
  const prev = ctx.globalCompositeOperation;
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = glow;
  for (const p of lit) {
    const r = Math.max(10, p.scale * 11);
    ctx.drawImage(glowSprite, p.x - r, p.y - r, r * 2, r * 2);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = prev;
}

// Distance haze over the stands and the far field.
export function drawHaze(ctx, cam, A, extra = 0) {
  const top = P(cam, FIELD_WIDTH / 2, END_Y + 36, 28);
  const near = P(cam, FIELD_WIDTH / 2, cam.y + 55, 0);
  if (!top || !near || near.y <= top.y) return;
  const L = A.light;
  const a = Math.min(0.85, L.hazeA + extra);
  const g = ctx.createLinearGradient(0, top.y, 0, near.y);
  g.addColorStop(0, `${L.haze}${a * 0.55})`);
  g.addColorStop(0.35, `${L.haze}${a})`);
  g.addColorStop(1, `${L.haze}0)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, top.y, cam.W, near.y - top.y);
}

// The late-afternoon shadow of the stands across part of the field.
export function drawStandShadow(ctx, cam, theme) {
  if (theme.weather === "rain" || theme.weather === "snow") return;
  let pts;
  if (theme.time === "dusk") pts = [[-20, -30], [17, -30], [9, 130], [-20, 130]];
  else if (theme.time === "day") pts = [[FIELD_WIDTH + 20, -30], [FIELD_WIDTH + 1.5, -30], [FIELD_WIDTH + 4.5, 130], [FIELD_WIDTH + 20, 130]];
  else return;
  const minY = cam.y + 1.5;
  ctx.beginPath();
  let first = true;
  for (const [x, y] of pts) {
    const p = P(cam, x, Math.max(y, minY));
    if (!p) return;
    if (first) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
    first = false;
  }
  ctx.closePath();
  ctx.fillStyle = theme.time === "dusk" ? "rgba(20,24,60,0.3)" : "rgba(10,20,30,0.22)";
  ctx.fill();
}

function pole(ctx, cam, x, y, z0, z1, color, w) {
  const a = P(cam, x, y, z0);
  const b = P(cam, x, y, z1);
  if (!a || !b) return null;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, a.scale * w);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  return b;
}

// Benches, players and coaches on both sidelines, the chain crew, pylons
// and the far goalposts.
export function drawSidelines(ctx, cam, A, sprites, state, theme) {
  const W = cam.W;
  // Benches.
  for (const side of [-1, 1]) {
    const bx = side < 0 ? -9.5 : FIELD_WIDTH + 9.5;
    const col = side < 0 ? theme.home.primary : theme.away.primary;
    const y0 = Math.max(36, cam.y + 2);
    if (y0 >= 64) continue;
    const a = P(cam, bx, y0, 0.55);
    const b = P(cam, bx, 64, 0.55);
    const c = P(cam, bx + side * 0.6, 64, 0.55);
    const d = P(cam, bx + side * 0.6, y0, 0.55);
    const e = P(cam, bx, 64, 0);
    const f = P(cam, bx, y0, 0);
    if (a && b && c && d && e && f && Math.max(a.x, b.x) > -50 && Math.min(a.x, b.x) < W + 50) {
      ctx.fillStyle = "#1c1f25";
      ctx.beginPath();
      ctx.moveTo(f.x, f.y);
      ctx.lineTo(e.x, e.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineTo(a.x, a.y);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineTo(c.x, c.y);
      ctx.lineTo(d.x, d.y);
      ctx.closePath();
      ctx.fill();
    }
  }
  // People on the sidelines.
  sprites.newFrame();
  for (const pp of A.people) {
    if (pp.y < cam.y + 3) continue;
    const p = P(cam, pp.x, pp.y, 0);
    if (!p || p.x < -40 || p.x > W + 40 || p.y < -10) continue;
    const h = p.scale * 2.3;
    if (h < 3) {
      ctx.fillStyle = pp.side < 0 ? theme.home.primary : "#e8e6e0";
      ctx.fillRect(p.x - 0.6, p.y - h, 1.2, h);
      continue;
    }
    const spr = sprites.get(pp.side < 0 ? "home" : "away", pp.kind);
    if (!spr) continue;
    const w = (h * spr.width) / spr.height;
    ctx.drawImage(spr, p.x - w / 2, p.y - h, w, h);
  }
  // Chain crew on the far sideline: down box at the line, rods at the
  // ends of the ten yards.
  const cx = FIELD_WIDTH + 2.6;
  const ltg = state.los + state.togo;
  if (state.los > cam.y + 3) {
    const top = pole(ctx, cam, cx, state.los, 0, 2.6, "#111", 0.06);
    if (top) {
      const s = Math.max(4, top.scale * 0.5);
      ctx.fillStyle = "#ff7a1a";
      ctx.fillRect(top.x - s / 2, top.y - s, s, s);
      if (s > 7) {
        ctx.fillStyle = "#111";
        ctx.font = `800 ${Math.round(s * 0.8)}px system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(state.down || 1), top.x, top.y - s / 2 + 0.5);
      }
    }
  }
  if (ltg < GOAL_OPP) {
    const a = pole(ctx, cam, cx + 0.4, ltg - 10, 0, 2.4, "#ff7a1a", 0.06);
    const b = pole(ctx, cam, cx + 0.4, ltg, 0, 2.4, "#ff7a1a", 0.06);
    const ca = P(cam, cx + 0.4, Math.max(ltg - 10, cam.y + 2), 0.5);
    const cb = P(cam, cx + 0.4, ltg, 0.5);
    if (ca && cb) {
      ctx.strokeStyle = "rgba(220,220,220,0.8)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(ca.x, ca.y);
      ctx.lineTo(cb.x, cb.y);
      ctx.stroke();
    }
    if (a && b) {
      ctx.fillStyle = "#ff7a1a";
      for (const q of [a, b]) ctx.fillRect(q.x - 2, q.y - 3, 4, 3);
    }
  }
  // Pylons at the corners of both end zones.
  for (const y of [END_LINE_OWN, 0, GOAL_OPP, END_LINE_OPP]) {
    if (y < cam.y + 2) continue;
    for (const x of [0, FIELD_WIDTH]) pole(ctx, cam, x, y, 0, 0.5, "#ff6a13", 0.13);
  }
}

// What the wind moves, drawn every frame: streamers on the far goalposts
// and team flags along the end-zone rim.
export function drawWindBlown(ctx, cam, theme, t, wind) {
  drawGoalpost(ctx, cam, END_LINE_OPP, 1, t, wind);
  drawFlags(ctx, cam, theme, t, wind);
}

function drawFlags(ctx, cam, theme, t, wind) {
  const wx = wind ? wind.x : 0;
  const wy = wind ? wind.y : 0;
  const sp = Math.hypot(wx, wy);
  // Flags stream with the wind's direction; slack ones hang.
  const lift = Math.min(1, sp / 4);
  const dir = sp > 0.2 ? Math.atan2(wy, wx) : 0;
  const ux = Math.cos(dir);
  const uy = Math.sin(dir);
  const y = END_Y + PROFILE[3][0] * 0.9;
  const base = PROFILE[3][1] + 1;
  const len = 2.6;
  for (let i = 0; i < 7; i++) {
    const x = -20 + i * ((FIELD_WIDTH + 40) / 6);
    const a = P(cam, x, y, base);
    const top = P(cam, x, y, base + 4.5);
    if (!a || !top || top.x < -40 || top.x > cam.W + 40) continue;
    ctx.strokeStyle = "#2a2d33";
    ctx.lineWidth = Math.max(1, top.scale * 0.1);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(top.x, top.y);
    ctx.stroke();
    const pts = [];
    for (let k = 0; k <= 4; k++) {
      const d = (k / 4) * len;
      const wave = Math.sin(t * (3 + sp * 0.8) - k * 1.3 + i) * 0.25 * (0.3 + lift) * (k / 4);
      const drop = (1 - lift) * d * 0.9;
      pts.push([x + ux * d * lift - uy * wave, y + uy * d * lift + ux * wave, base + 4.5 - drop]);
    }
    const upper = pts.map(([px, py, pz]) => P(cam, px, py, pz));
    const lower = pts.map(([px, py, pz]) => P(cam, px, py, pz - 1.4));
    if (upper.some((q) => !q) || lower.some((q) => !q)) continue;
    ctx.fillStyle = i % 2 ? theme.home.secondary : theme.home.primary;
    ctx.beginPath();
    ctx.moveTo(upper[0].x, upper[0].y);
    for (const q of upper) ctx.lineTo(q.x, q.y);
    for (let k = lower.length - 1; k >= 0; k--) ctx.lineTo(lower[k].x, lower[k].y);
    ctx.closePath();
    ctx.fill();
  }
}

function drawGoalpost(ctx, cam, y, dir, t, wind) {
  if (y < cam.y + 3) return;
  const cx = FIELD_WIDTH / 2;
  const half = 3.08;
  const bar = 3.33;
  const top = 15;
  const col = "#f5d21c";
  const base = P(cam, cx, y + dir * 2, 0);
  const neck = P(cam, cx, y + dir * 2, bar);
  const mid = P(cam, cx, y, bar);
  const l0 = P(cam, cx - half, y, bar);
  const r0 = P(cam, cx + half, y, bar);
  const l1 = P(cam, cx - half, y, top);
  const r1 = P(cam, cx + half, y, top);
  if (!base || !neck || !mid || !l0 || !r0 || !l1 || !r1) return;
  const w = Math.max(1.2, mid.scale * 0.13);
  ctx.strokeStyle = col;
  ctx.lineCap = "round";
  ctx.lineWidth = w * 1.5;
  ctx.beginPath();
  ctx.moveTo(base.x, base.y);
  ctx.lineTo(neck.x, neck.y);
  ctx.lineTo(mid.x, mid.y);
  ctx.stroke();
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(l1.x, l1.y);
  ctx.lineTo(l0.x, l0.y);
  ctx.lineTo(r0.x, r0.y);
  ctx.lineTo(r1.x, r1.y);
  ctx.stroke();
  // Wind streamers on top of the uprights.
  const wx = wind ? wind.x : 0;
  const wy = wind ? wind.y : 0;
  const sp = Math.hypot(wx, wy);
  const len = 1.4;
  ctx.strokeStyle = "#e3262b";
  ctx.lineWidth = Math.max(1, mid.scale * 0.1);
  for (const x of [cx - half, cx + half]) {
    const a = P(cam, x, y, top);
    if (!a) continue;
    const ux = sp > 0.2 ? wx / sp : 0;
    const uy = sp > 0.2 ? wy / sp : 0;
    const hang = Math.max(0.1, 1 - sp / 5);
    const fl = Math.sin(t * (6 + sp) + x) * 0.18 * Math.min(1, sp / 2);
    const b = P(cam, x + (ux + fl * uy) * len * (1 - hang * 0.7), y + (uy - fl * ux) * len * (1 - hang * 0.7), top - len * hang);
    if (!b) continue;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
}

// ---------------------------------------------------------------- weather

const DROPS = Array.from({ length: 360 }, (_, i) => ({ a: (i * 0.618034) % 1, b: (i * 0.41421356) % 1, s: 0.55 + ((i * 7) % 10) / 20, near: i % 3 === 0 }));

export function drawWeather(ctx, w, cam, t, detail, theme) {
  if (!w || (w.kind !== "rain" && w.kind !== "snow")) return;
  const W = cam.W;
  const H = cam.H;
  const lean = Math.max(-1, Math.min(1, (w.wind ? w.wind.x : 0) / 6));
  const n = Math.round(DROPS.length * [1, 0.75, 0.5, 0.35][detail || 0] * (W < 600 ? 0.6 : 1));
  if (w.kind === "rain") {
    const night = theme.time === "night";
    for (const near of [false, true]) {
      ctx.strokeStyle = near ? (night ? "rgba(220,230,255,0.42)" : "rgba(210,222,238,0.38)") : "rgba(200,212,230,0.22)";
      ctx.lineWidth = near ? 1.4 : 0.8;
      ctx.beginPath();
      const len = near ? 26 : 12;
      const speed = near ? 1250 : 700;
      for (let i = 0; i < n; i++) {
        const f = DROPS[i];
        if (f.near !== near) continue;
        const x = (((f.a * W + t * 90 * lean * f.s) % W) + W) % W;
        const y = (((f.b * H + t * speed * f.s) % H) + H) % H;
        ctx.moveTo(x, y);
        ctx.lineTo(x + lean * len * 0.35, y + len * f.s);
      }
      ctx.stroke();
    }
    ctx.fillStyle = night ? "rgba(10,16,30,0.14)" : "rgba(40,50,64,0.12)";
    ctx.fillRect(0, 0, W, H);
  } else {
    for (const near of [false, true]) {
      ctx.fillStyle = near ? "rgba(255,255,255,0.9)" : "rgba(240,244,250,0.6)";
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const f = DROPS[i];
        if (f.near !== near) continue;
        const sway = Math.sin(t * 1.3 + f.b * 9) * 14;
        const x = (((f.a * W + t * 55 * lean * f.s + sway) % W) + W) % W;
        const y = (((f.b * H + t * (near ? 75 : 40) * f.s) % H) + H) % H;
        const r = near ? 1.6 * f.s + 0.8 : 0.9 * f.s + 0.3;
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    ctx.fillStyle = "rgba(225,232,242,0.08)";
    ctx.fillRect(0, 0, W, H);
  }
}
