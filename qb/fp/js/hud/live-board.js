// Keeps toasts off the stadium's far screen, which carries the score and the
// clock. No DOM, so tests run under Node.
import { farScreen } from "../scoreboard/sideline.js";
import { overlaps } from "./live-words.js";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// A world point in pixels as camera `c` ({ x, y, z, yaw, pitch, roll, fov })
// draws it on a w×h picture, or null behind it.
export function projector(c, w, h) {
  const cp = Math.cos(c.pitch);
  const sp = Math.sin(c.pitch);
  const cy = Math.cos(c.yaw);
  const sy = Math.sin(c.yaw);
  const f = [cy * cp, sy * cp, sp];
  const r0 = [sy, -cy, 0];
  const u0 = [-cy * sp, -sy * sp, cp];
  const cr = Math.cos(c.roll || 0);
  const sr = Math.sin(c.roll || 0);
  const r = r0.map((v, i) => v * cr + u0[i] * sr);
  const u = u0.map((v, i) => v * cr - r0[i] * sr);
  const k = h / 2 / Math.tan((c.fov * Math.PI) / 360);
  return (x, y, z) => {
    const dx = x - c.x;
    const dy = y - c.y;
    const dz = z - c.z;
    const depth = dx * f[0] + dy * f[1] + dz * f[2];
    if (depth < 0.06) return null;
    return { x: w / 2 + ((dx * r[0] + dy * r[1] + dz * r[2]) / depth) * k, y: h / 2 - ((dx * u[0] + dy * u[1] + dz * u[2]) / depth) * k, depth };
  };
}

// The screen's box in a w×h picture, its frame included, or null out of view.
export function boardRect(screen, project, w, h) {
  if (!screen || !screen.at || !(screen.w > 0) || !(screen.h > 0)) return null;
  const [x, y, z] = screen.at;
  const pad = Math.max(1, screen.h * 0.07);
  const hw = screen.w / 2 + pad;
  const hh = screen.h / 2 + pad;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const dx of [-hw, hw]) {
    for (const dz of [-hh, hh]) {
      const p = project(x + dx, y, z + dz);
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
      left = Math.min(left, p.x);
      right = Math.max(right, p.x);
      top = Math.min(top, p.y);
      bottom = Math.max(bottom, p.y);
    }
  }
  if (right <= 0 || left >= w || bottom <= 0 || top >= h) return null;
  return { name: "board", left, top, right, bottom };
}

// Where the far screen and the players' heads are in the picture.
// `camera(out, aspect)` fills in the camera about to be drawn, or returns
// null to read the last frame drawn.
export function createBoardWatch({ picture, camera, los }) {
  const c = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 60 };
  return (w, h) => {
    const pic = picture();
    const screen = farScreen(pic);
    if (!screen || !(w > 0) || !(h > 0)) return null;
    const cam = camera(c, w / h);
    const project = cam ? projector(cam, w, h) : (x, y, z) => pic.screen(x, y, z);
    const rect = boardRect(screen, project, w, h);
    if (!rect) return null;
    const line = los();
    const heads = cam && Number.isFinite(line) ? project(cam.x, line + 14, 2.2) : null;
    return { rect, heads: heads ? heads.y : null };
  };
}

// The lowest a toast's foot goes before it sits on the players' tags, which
// ride higher in play.
export function toastFloor(seen, H, z = 1, live = false) {
  if (!seen || !Number.isFinite(seen.heads)) return H * 0.6;
  return clamp(seen.heads - (live ? 60 : 42) * z, H * 0.25, H * 0.6);
}

// Where a toast goes with the far screen in view, or null when nowhere is
// clear of both the screen and the HUD.
//   y      the top it would take with no screen there
//   strip  top of the row between the score bug and the clock, or null
//   floor  lowest its foot should go before covering players
//   high   prefers to stay high (in play, short windows)
//   from   where it is now, when it has to move
// Returns { left, top, cost, low }, `low` when it reaches past the floor.
export function toastSpot({ w, h, cx, y, bounds, obstacles, board, gap = 10, air = gap, strip = null, floor = Infinity, high = false, from = null, view = 720 }) {
  const x0 = clamp(cx - w / 2, bounds.left, Math.max(bounds.left, bounds.right - w));
  const y0 = clamp(y, bounds.top, Math.max(bounds.top, bounds.bottom - h));
  const ceiling = strip === null ? bounds.top : Math.min(strip, bounds.top);
  const free = (x, v) => {
    if (x < bounds.left - 0.5 || x + w > bounds.right + 0.5 || v < ceiling - 0.5 || v + h > bounds.bottom + 0.5) return false;
    const b = { left: x, top: v, right: x + w, bottom: v + h };
    return !overlaps(b, board, air - 0.5) && !obstacles.some((o) => overlaps(b, o, gap - 0.5));
  };
  const below = Math.max(bounds.top, board.bottom + air);
  const above = board.top - air - h;
  const ys = new Set([y0, below, above, ceiling]);
  if (Number.isFinite(floor) && floor - h >= bounds.top) ys.add(floor - h);
  const xs = new Set([x0, board.right + air, board.left - air - w]);
  if (from) {
    ys.add(from.top);
    xs.add(from.left);
  }
  for (const o of obstacles) {
    ys.add(o.bottom + gap);
    ys.add(o.top - gap - h);
    xs.add(o.right + gap);
    xs.add(o.left - gap - w);
  }
  let best = null;
  for (const v of ys) {
    if (v < ceiling - 0.5 || v + h > bounds.bottom + 0.5) continue;
    const dy = v - y0;
    const over = Math.max(0, v + h - floor);
    const level = v < board.bottom + air - 0.5 && v + h > board.top - air + 0.5;
    let row = dy >= 0 ? dy : -dy * (high ? 0.6 : 1.6);
    // Level with the screen, a turn of the head brings it back across.
    if (level) row += view * 0.06;
    // Between the score bug and the clock only when it belongs high.
    if (v < bounds.top - 0.5) row += view * (high ? 0.02 : 0.12);
    if (over > 0) row += over * 6 + (over > 8 ? 120 + view * 0.3 : 0);
    for (const x of xs) {
      const dx = Math.abs(x - x0);
      // Off to one side reads as an accident unless nothing else will do.
      let c = row + (dx > 1 ? dx * 0.7 + view * 0.08 : 0);
      if (from) c = c * 0.5 + Math.hypot(x - from.left, v - from.top) * 0.8;
      if ((!best || c < best.cost) && free(x, v)) best = { left: x, top: v, cost: c, low: over > 8 };
    }
  }
  return best;
}

// Decides when a toast already up moves off the screen. It stays while it is
// clear, moves at once just after it appeared or the camera cut, and
// otherwise waits out a passing glance.
export function createBoardDodge({ fresh = 450, wait = 220, rest = 700 } = {}) {
  let since = -1;
  let movedAt = -1e9;
  return {
    reset() {
      since = -1;
      movedAt = -1e9;
    },
    due(hit, now, age) {
      if (!hit) {
        since = -1;
        return false;
      }
      if (since < 0) since = now;
      if (age > fresh && (now - since < wait || now - movedAt < rest)) return false;
      since = -1;
      movedAt = now;
      return true;
    },
  };
}
