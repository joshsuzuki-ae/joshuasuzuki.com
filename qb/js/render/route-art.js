// The offense's own routes at the line, before the snap: every receiver's
// route for the called play, in his badge color. The QB knows his routes, so
// this is not a read aid; nothing here looks at the defense. A route that runs
// off the shot or under the score and clock bugs ends in an arrow at the edge.
import { project } from "./camera.js";

const EDGE = 8;
const OUTLINE = "rgba(6, 10, 18, 0.55)";
const NON_READ = "#e9edf4";

// routes: [{ id, x, y, pts, readNum, block, check }] (main.js routesForView)
// hud: [{ x0, x1, y1 }] canvas rectangles the routes stay out of
export function drawPresnapRoutes(ctx, cam, routes, { colorOf, focusId = null, hud = [], scale = 1 } = {}) {
  const inside = (p) => p.x > EDGE && p.x < cam.W - EDGE && p.y > EDGE && p.y < cam.H - EDGE && !hud.some((r) => p.x > r.x0 - 4 && p.x < r.x1 + 4 && p.y < r.y1 + 6);
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  for (const rt of routes) {
    if (rt.block) continue;
    const path = clipPath(cam, [{ x: rt.x, y: rt.y }, ...rt.pts], inside);
    if (path.length < 2) continue;
    const color = rt.readNum ? colorOf(rt.readNum) : NON_READ;
    const focus = focusId === rt.id;
    const w = (focus ? 3.6 : 2.8) * scale;
    const dash = rt.check ? [7 * scale, 5 * scale] : null;
    ctx.globalAlpha = focusId && !focus ? 0.7 : 1;
    stroke(ctx, path, OUTLINE, w + 2.6 * scale, dash);
    stroke(ctx, path, color, w, dash);
    arrowHead(ctx, path[path.length - 2], path[path.length - 1], color, (focus ? 12 : 10) * scale);
  }
  ctx.restore();
}

// The route on screen, up to where it leaves the clear area. Lines stay
// straight under perspective, so each leg is cut on screen.
function clipPath(cam, pts, inside) {
  const out = [];
  for (const pt of pts) {
    const p = project(cam, pt.x, Math.max(pt.y, cam.y + 1.5), 0);
    if (!p) break;
    if (inside(p)) {
      out.push(p);
      continue;
    }
    if (out.length) {
      const last = out[out.length - 1];
      const e = edgeOf(last, p, inside);
      if (Math.hypot(e.x - last.x, e.y - last.y) > 3) out.push(e);
    }
    break;
  }
  return out;
}

function edgeOf(a, b, inside) {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 12; i++) {
    const m = (lo + hi) / 2;
    if (inside({ x: a.x + (b.x - a.x) * m, y: a.y + (b.y - a.y) * m })) lo = m;
    else hi = m;
  }
  return { x: a.x + (b.x - a.x) * lo, y: a.y + (b.y - a.y) * lo };
}

function stroke(ctx, path, color, width, dash) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash || []);
  ctx.beginPath();
  path.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.stroke();
}

function arrowHead(ctx, a, b, color, size) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(b.x + Math.cos(ang) * 2, b.y + Math.sin(ang) * 2);
  ctx.lineTo(b.x - Math.cos(ang - 0.45) * size, b.y - Math.sin(ang - 0.45) * size);
  ctx.lineTo(b.x - Math.cos(ang + 0.45) * size, b.y - Math.sin(ang + 0.45) * size);
  ctx.closePath();
  ctx.lineWidth = 2;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fill();
}
