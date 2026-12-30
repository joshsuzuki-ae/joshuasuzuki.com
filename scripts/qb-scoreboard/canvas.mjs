// A recording 2D context and board fixtures for the scoreboard's tests.
import assert from "node:assert/strict";
import { boardTeam, liveBoard } from "../../qb/js/gameday/scoreboard.js";
import { TEAMS, resolveTheme } from "../../qb/js/render/teams.js";

// A 2D context that keeps the text drawn on it, in canvas pixels.
export function recorder() {
  const said = [];
  let m = [1, 0, 0], depth = 0;
  const stack = [];
  const size = () => parseFloat(/(\d+(?:\.\d+)?)px/.exec(g.font)[1]);
  const own = {
    font: "10px x", textAlign: "left",
    save() { stack.push(m); depth++; },
    restore() { m = stack.pop(); depth--; },
    translate(x, y) { m = [m[0], m[1] + x * m[0], m[2] + y * m[0]]; },
    scale(k) { m = [m[0] * k, m[1], m[2]]; },
    measureText: (s) => ({ width: String(s).length * size() * 0.42 }),
    fillText(s, x, y) {
      for (const v of [x, y, size()]) assert.ok(Number.isFinite(v), `"${s}" has a place`);
      said.push({ s: String(s), x: m[1] + x * m[0], y: m[2] + y * m[0], px: size() * m[0], w: String(s).length * size() * 0.42 * m[0] });
    },
    fillRect(...a) { assert.ok(a.every(Number.isFinite), `rect ${a}`); },
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  };
  const g = new Proxy(own, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => ((t[k] = v), true) });
  return { g, said, text: () => said.map((t) => t.s).join(""), depth: () => depth };
}
export const canvases = [];
globalThis.document = {
  createElement() {
    const r = recorder(), c = { width: 0, height: 0, style: {}, r, getContext: () => r.g };
    canvases.push(c);
    return c;
  },
};

export const theme = resolveTheme({ team: "TB", opponent: "BAL", road: true, kickoff: "day" });
export const live = (more = {}) => liveBoard({
  teams: [boardTeam(TEAMS.TB, { points: 21, timeouts: 3, ball: true }), boardTeam(TEAMS.BAL, { points: 30, timeouts: 2 })],
  quarter: "Q4", clock: "9:55", down: "2ND & 1", spot: "OWN 44", los: 44, togo: 1, ...more,
});
export const spot = (board, more = {}) => ({ los: 44, togo: 1, down: 2, ballX: 26, board, ...more });
