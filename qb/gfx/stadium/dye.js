// Team colors on the building. Geometry is built once per venue with
// stand-in colors that remember how they were mixed; the real colors are
// worked out when a game is drawn, so two teams in one venue share it.
import { mix3 } from "../render/shared.js";

export const DYES = 32;
const REF = [[0.3, 0.05, 0.05], [0.6, 0.45, 0.1], [0.6, 0.45, 0.1]];
let book = null;

export const grey = (v, w = 0) => [v * (1 + w), v, v * (1 - w)];
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const times = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
// A team color held to a brightness that sits well on a building.
export const hold = (c, lo = 0.03, hi = 0.3) => { const l = Math.max(luma(c), 1e-4); return l > hi ? times(c, hi / l) : l < lo ? mix3(c, grey(lo * 1.6), 0.5) : [c[0], c[1], c[2]]; };

// Starts a list of recipes for one build.
export function openDyes() { book = [null]; return book; }
export function closeDyes() { book = null; }
export function useDyes(b) { book = b; }

// A color from the team's colors: fn(home, second, bright).
export function dye(fn) {
  // A copy, so a recipe may hand back one of its colors.
  const c = fn(...REF).slice(0, 3);
  if (!book || book.length >= DYES) return c;
  c.dye = book.length; c.fn = fn;
  book.push(fn);
  return c;
}
const recipe = (c) => c.fn || (() => c);
// The same mix asked for twice is one dye.
const once = (c, key, make) => { const m = c.memo || (c.memo = new Map()); if (!m.has(key)) m.set(key, make()); return m.get(key); };
export const scale = (c, k) => (c.fn ? once(c, `s${k}`, () => dye((...t) => times(c.fn(...t), k))) : times(c, k));
export const blend = (a, b, k) => (a.fn || b.fn ? once(a.fn ? a : b, `b${a.dye || a}|${b.dye || b}|${k}`, () => dye((...t) => mix3(recipe(a)(...t), recipe(b)(...t), k))) : mix3(a, b, k));
export const tame = (c, lo, hi) => (c.fn ? once(c, `t${lo}|${hi}`, () => dye((...t) => hold(c.fn(...t), lo, hi))) : hold(c, lo, hi));
