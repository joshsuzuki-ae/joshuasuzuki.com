import { project } from "../../qb/js/render/camera.js";
import { readColor } from "../../qb/js/render/renderer.js";
import { buildRoutePath } from "../../qb/js/sim/routes.js";
import { FIELD_WIDTH, OL_SPACING } from "../../qb/js/sim/field.js";
import { motionWho, slideOf, runSide, playOf } from "./call.js";
import { isRun, isDropback } from "./install.js";

// The call drawn on the field while the coach builds it: routes in read
// order, who stays in to block, the motion, the slide, or the run's path.

const MOTION_COLOR = "#ffd84a";

function line(ctx, cam, pts, color, width, dash = null, alpha = 1) {
  const out = [];
  for (const p of pts) {
    const s = project(cam, p.x, p.y, 0);
    if (s) out.push(s);
  }
  if (out.length < 2) return out;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.setLineDash(dash || []);
  ctx.beginPath();
  ctx.moveTo(out[0].x, out[0].y);
  for (let i = 1; i < out.length; i++) ctx.lineTo(out[i].x, out[i].y);
  ctx.stroke();
  ctx.restore();
  return out;
}

function arrow(ctx, pts, color, size = 9) {
  if (pts.length < 2) return;
  const a = pts[pts.length - 2];
  const b = pts[pts.length - 1];
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(b.x, b.y);
  ctx.lineTo(b.x - Math.cos(ang - 0.45) * size, b.y - Math.sin(ang - 0.45) * size);
  ctx.lineTo(b.x - Math.cos(ang + 0.45) * size, b.y - Math.sin(ang + 0.45) * size);
  ctx.closePath();
  ctx.fill();
}

function tag(ctx, cam, p, text, bg, fg = "#fff") {
  const s = project(cam, p.x, p.y, 2.3);
  if (!s) return;
  ctx.font = "700 11px system-ui, -apple-system, sans-serif";
  const w = ctx.measureText(text).width + 10;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(s.x - w / 2, s.y - 16, w, 16, 6);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, s.x, s.y - 7.5);
}

// Where the motion man ends up, as a path on the turf.
function motionPath(state, call, p) {
  const side = p.x < state.ballX ? -1 : 1;
  const los = state.los;
  const bx = state.ballX;
  switch (call.motion) {
    case "jet":
      return [{ x: p.x, y: p.y }, { x: bx - side * 9, y: los - 1.1 }];
    case "return":
      return [{ x: p.x, y: p.y }, { x: bx + side * 3.2, y: p.y - 0.7 }, { x: p.x - side * 0.6, y: p.y - 1.2 }];
    case "orbit":
      return [{ x: p.x, y: p.y }, { x: bx + side * 2.5, y: los - 3.2 }, { x: bx, y: los - 7.3 }, { x: bx - side * 3, y: los - 5.5 }, { x: bx - side * 6.2, y: los - 1.4 }];
    case "shift":
      return [{ x: p.x, y: p.y }, { x: bx + side * 1.5, y: los - 2.2 }, { x: bx - side * (2 * OL_SPACING + 1.25), y: los - 0.7 }];
    default:
      return [{ x: p.x, y: p.y }, { x: bx - side * 6.2, y: los - 1.4 }];
  }
}

export function drawDiagram(ctx, cam, state, call) {
  const play = playOf(call);
  const los = state.los;
  const far = los + 17.5;
  const skill = state.offense.filter((p) => p.pos !== "OL" && p.pos !== "QB");
  const who = motionWho(call);
  const mover = who ? skill.find((p) => p.label === who.label) : null;

  if (isRun(play)) {
    const side = runSide(call);
    const rb = state.byRole.rb;
    const gap = { insideZone: 1.5, duo: 1.1, power: 2.7, wideZone: 6.2, counter: 2.8, draw: 0.6 }[play.runType] ?? 1.5;
    if (rb) {
      const pts = [{ x: rb.x, y: rb.y }];
      if (play.runType === "counter") pts.push({ x: rb.x - side * 1.4, y: rb.y + 0.8 });
      pts.push({ x: state.ballX + side * gap, y: los - 0.2 }, { x: Math.min(FIELD_WIDTH - 3, Math.max(3, state.ballX + side * (gap + 1.5))), y: los + 6 });
      arrow(ctx, line(ctx, cam, pts, "#ffffff", 4), "#ffffff", 12);
    }
    // The line and tight ends fire out toward the run.
    for (const p of state.offense) {
      if (p.pos !== "OL" && p.pos !== "TE" && p.pos !== "FB") continue;
      const reach = play.runType === "wideZone" ? 1.6 : 0.5;
      arrow(ctx, line(ctx, cam, [{ x: p.x, y: p.y + 0.4 }, { x: p.x + side * reach, y: Math.max(p.y, los) + 1.4 }], "rgba(255,255,255,0.75)", 2), "rgba(255,255,255,0.75)", 6);
    }
  } else {
    for (const p of skill) {
      const key = p.routeKey || "checkdown";
      if (key === "block") {
        tag(ctx, cam, p, `${p.label} stays in`, "rgba(20,26,36,0.85)");
        continue;
      }
      if (key === "mesh" || key === "stalk") continue;
      const sideOf = p.x < state.ballX ? -1 : 1;
      const rp = buildRoutePath(key, sideOf, p.x, los);
      const pts = [{ x: p.x, y: p.y }];
      for (const pt of rp.pts) {
        const last = pts[pts.length - 1];
        if (pt.y > far && pt.y > last.y) {
          const k = (far - last.y) / (pt.y - last.y);
          pts.push({ x: last.x + (pt.x - last.x) * k, y: far });
          break;
        }
        pts.push({ x: pt.x, y: pt.y });
      }
      const color = p.readNum ? readColor(p.readNum) : "rgba(255,255,255,0.8)";
      const drawn = line(ctx, cam, pts, color, p.readNum ? 3.5 : 2, rp.check ? [7, 6] : null, p.readNum ? 0.95 : 0.6);
      arrow(ctx, drawn, color, p.readNum ? 10 : 7);
      if (!p.readNum) tag(ctx, cam, p, p.label, "rgba(20,26,36,0.7)");
    }
    if (isDropback(play)) {
      // The slide: the line steps this way, the back checks the other side.
      const slide = slideOf(call);
      const c = state.offense.find((p) => p.label === "C");
      if (c) arrow(ctx, line(ctx, cam, [{ x: c.x - slide * 2.4, y: c.y - 1.9 }, { x: c.x + slide * 2.4, y: c.y - 1.9 }], "#ff8a80", 3), "#ff8a80", 9);
    }
  }
  if (mover) arrow(ctx, line(ctx, cam, motionPath(state, call, mover), MOTION_COLOR, 2.5, [6, 5]), MOTION_COLOR, 9);
  if (isRun(play)) for (const p of skill) tag(ctx, cam, p, p.label, "rgba(20,26,36,0.7)");
}
