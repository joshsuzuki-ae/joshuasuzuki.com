// The lit strip some stadiums hang just under their far screen, so the
// sideline stack can stand clear of it. No DOM or WebGL here.
import { CENTER_X } from "../../../js/sim/field.js";

// A strip is { at: [x, y, z], w, h }, as a screen is.
// The first new stadium's decorative sign, on the plinth under its screen.
export const FIRST_STRIP = Object.freeze({ screen: [CENTER_X, 161.35, 42.73], at: [CENTER_X, 159.4, 28.88], w: 27, h: 3.5 });

// How far under the screen's foot and how far before or behind it a strip may hang, in yards.
const UNDER = 12, DEPTH = 14;

const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 0.5);

// The box around the cards of a mesh that hang under `screen`, or null.
// `pos` holds x, y, z for each corner; `idx` three corners a triangle.
export function stripIn(pos, idx, screen) {
  if (!pos || !pos.length || !screen || !screen.at) return null;
  const [x, y, z] = screen.at, foot = z - screen.h / 2;
  const reach = screen.w * 0.3;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, ys = 0, n = 0;
  const count = idx && idx.length ? idx.length : pos.length / 3;
  for (let i = 0; i + 2 < count; i += 3) {
    let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity, e = 0;
    for (let k = 0; k < 3; k++) {
      const j = (idx && idx.length ? idx[k + i] : i + k) * 3;
      a = Math.min(a, pos[j]); b = Math.max(b, pos[j]);
      c = Math.min(c, pos[j + 2]); d = Math.max(d, pos[j + 2]);
      e += pos[j + 1] / 3;
    }
    if (d > foot + 0.2 || c < foot - UNDER || Math.abs(e - y) > DEPTH || b < x - reach || a > x + reach) continue;
    x0 = Math.min(x0, a); x1 = Math.max(x1, b); z0 = Math.min(z0, c); z1 = Math.max(z1, d);
    ys += e; n++;
  }
  if (!n || x1 - x0 < 4) return null;
  // A ribbon that runs the width of the stands counts only under the screen.
  x0 = Math.max(x0, x - screen.w / 2); x1 = Math.min(x1, x + screen.w / 2);
  return { at: [(x0 + x1) / 2, ys / n, (z0 + z1) / 2], w: x1 - x0, h: z1 - z0 };
}

const known = new WeakMap();

// The strip under `screen` in the new renderer's `world`, or null. Read
// once for each stadium from the mesh that carries its live board.
export function stripUnder(world, screen) {
  if (!world || !screen || !screen.at) return null;
  if (known.has(screen)) return known.get(screen);
  let strip = null;
  const stadium = world.parts && world.parts.stadium;
  if (!screen.facing && near(screen.at, FIRST_STRIP.screen)) strip = FIRST_STRIP;
  else if (stadium && stadium.group && stadium.group.children) {
    const tex = stadium.board && stadium.board.texture;
    for (const m of stadium.group.children) {
      if (!(m.name === "scoreboard" || (tex && m.material && m.material.map === tex))) continue;
      const g = m.geometry, pos = g && g.attributes && g.attributes.position;
      if (!pos || !pos.array || pos.itemSize !== 3) continue;
      strip = stripIn(pos.array, g.index && g.index.array, screen);
      if (strip) break;
    }
  }
  known.set(screen, strip);
  return strip;
}
