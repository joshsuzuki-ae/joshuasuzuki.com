import { project } from "../../qb/js/look.js";
import { RUN_TYPES } from "../../qb/js/sim/run-game.js";
import { motionPath } from "../../qb/js/sim/engine.js";
import { buildRoutePath } from "../../qb/js/sim/routes.js";
import { FIELD_WIDTH } from "../../qb/js/sim/field.js";
import { motionWho, slideOf, runSide, playOf } from "./call.js";
import { isRun, isDropback } from "./install.js";

// The coach's own diagram art drawn onto the transparent overlay above the
// shared 3D/2D field while building a call: run lanes, OL/TE fire-out arrows,
// protection slide, motion paths, and blocker / skill tags. Pass routes and
// read numbers are drawn by the shared renderer through `view.routes`.

const MOTION_COLOR = "#ffd84a";

function line(ctx, cam, pts, color, width, dash = null, alpha = 1) {
  const out = [];
  for (const p of pts) {
    const s = project(cam, p.x, p.y, 0.08);
    if (s) out.push(s);
  }
  if (out.length < 2) return out;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.setLineDash(dash || []);
  // Subtle dark casing so arrows stay crisp over sunlit 3D turf and yard paint.
  ctx.strokeStyle = "rgba(8, 13, 22, 0.62)";
  ctx.lineWidth = width + 2.5;
  ctx.beginPath();
  ctx.moveTo(out[0].x, out[0].y);
  for (let i = 1; i < out.length; i++) ctx.lineTo(out[i].x, out[i].y);
  ctx.stroke();

  ctx.strokeStyle = color;
  ctx.lineWidth = width;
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
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(b.x, b.y);
  ctx.lineTo(b.x - Math.cos(ang - 0.45) * size, b.y - Math.sin(ang - 0.45) * size);
  ctx.lineTo(b.x - Math.cos(ang + 0.45) * size, b.y - Math.sin(ang + 0.45) * size);
  ctx.closePath();
  ctx.lineJoin = "round";
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = "rgba(8, 13, 22, 0.65)";
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function overlaps(a, b) {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

function tag(ctx, cam, p, text, bg, placed, fg = "#fff") {
  const s = project(cam, p.x, p.y, 2.5);
  if (!s) return;
  ctx.save();
  ctx.font = "700 11px system-ui, -apple-system, sans-serif";
  const w = ctx.measureText(text).width + 12;
  const h = 18;
  let y = Math.max(6, s.y - h - 2);
  // Nudge stacked blocker / skill pills cleanly upward so adjacent players never collide.
  for (let i = 0; i < 5; i++) {
    const box = { x0: s.x - w / 2 - 2, x1: s.x + w / 2 + 2, y0: y - 2, y1: y + h + 2 };
    if (!placed.some((q) => overlaps(box, q))) {
      placed.push(box);
      break;
    }
    y = Math.max(6, y - (h + 3));
  }
  ctx.fillStyle = bg;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(s.x - w / 2, y, w, h, 5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = fg;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, s.x, y + h / 2 + 0.5);
  ctx.restore();
}

// The offense's routes for QB1's route art: every receiver's route for the
// call, the motion man's from where the motion takes him (a jet runs to the
// flat the way he is going, as the engine builds it).
export function routeList(state) {
  const list = [];
  for (const p of state.offense) {
    if (p.pos === "OL" || p.pos === "QB") continue;
    let key = p.routeKey || "checkdown";
    const moving = state.motion && !state.motion.done && state.motion.id === p.id ? state.motion : null;
    const type = moving ? moving.type : state.motionType;
    const lead = moving ? moving.path.slice(moving.idx) : !state.motion && state.motionMan === p.id ? motionPath(state, p, type) : [];
    const x = lead.length ? lead[lead.length - 1].x : p.x;
    let side = Math.abs(x - state.ballX) < 0.6 && p.alignSide ? Math.sign(p.alignSide) : x < state.ballX ? -1 : 1;
    if (lead.length && type === "jet" && key !== "block") {
      key = "flat";
      side = (moving ? moving.from.x : p.x) < state.ballX ? 1 : -1;
    }
    if (key === "mesh" || key === "stalk") continue;
    const mod = p.routeMod || null;
    const effSide = mod && (mod.side === -1 || mod.side === 1) && !(lead.length && type === "jet") ? mod.side : side;
    const rp = buildRoutePath(key, effSide, x, state.los, mod);
    list.push({ id: p.id, x: p.x, y: p.y, pts: rp.block ? rp.pts : [...lead, ...rp.pts], readNum: p.readNum, block: rp.block, check: rp.check });
  }
  return list;
}

export function drawDiagram(ctx, cam, state, call, hud = []) {
  const play = playOf(call);
  const los = state.los;
  const skill = state.offense.filter((p) => p.pos !== "OL" && p.pos !== "QB");
  const who = motionWho(call);
  const mover = who ? skill.find((p) => p.label === who.label) : null;
  const placed = [];
  for (const r of hud || []) {
    if (r && Number.isFinite(r.x0) && Number.isFinite(r.x1) && Number.isFinite(r.y1)) {
      placed.push({ x0: r.x0 - 4, x1: r.x1 + 4, y0: 0, y1: r.y1 + 4 });
    }
  }

  if (isRun(play)) {
    const side = runSide(call);
    const rb = state.byRole.rb;
    const gap = RUN_TYPES[play.runType]?.gap ?? 1.5;
    if (rb) {
      const pts = [{ x: rb.x, y: rb.y }];
      if (play.runType === "counter") pts.push({ x: rb.x - side * 1.4, y: rb.y + 0.8 });
      pts.push(
        { x: state.ballX + side * gap, y: los - 0.2 },
        { x: Math.min(FIELD_WIDTH - 3, Math.max(3, state.ballX + side * (gap + 1.5))), y: los + 6 }
      );
      arrow(ctx, line(ctx, cam, pts, "#ffffff", 4), "#ffffff", 12);
    }
    // The line and tight ends fire out toward the run.
    for (const p of state.offense) {
      if (p.pos !== "OL" && p.pos !== "TE" && p.pos !== "FB") continue;
      const reach = play.runType === "wideZone" ? 1.6 : 0.5;
      arrow(
        ctx,
        line(
          ctx,
          cam,
          [
            { x: p.x, y: p.y + 0.4 },
            { x: p.x + side * reach, y: Math.max(p.y, los) + 1.4 },
          ],
          "rgba(255,255,255,0.85)",
          2.2
        ),
        "rgba(255,255,255,0.85)",
        6.5
      );
    }
  } else {
    if (isDropback(play)) {
      // The slide: the line steps this way, the back checks the other side.
      const slide = slideOf(call);
      const c = state.offense.find((p) => p.label === "C");
      if (c) {
        const seg = line(
          ctx,
          cam,
          [
            { x: c.x - slide * 2.4, y: c.y - 1.35 },
            { x: c.x + slide * 2.4, y: c.y - 1.35 },
          ],
          "#ff8a80",
          3
        );
        arrow(ctx, seg, "#ff8a80", 9);
        if (seg.length >= 2) {
          placed.push({
            x0: Math.min(seg[0].x, seg[1].x) - 8,
            x1: Math.max(seg[0].x, seg[1].x) + 8,
            y0: Math.min(seg[0].y, seg[1].y) - 10,
            y1: Math.max(seg[0].y, seg[1].y) + 10,
          });
        }
      }
    }
    // Reserve space for the shared renderer's numbered read chips (`1 Y`, `3 RB`)
    // so blocker tags like `F stays in` nudge cleanly above them on tight frames.
    for (const p of skill) {
      if (!p.readNum || p.routeKey === "block") continue;
      const s = project(cam, p.x, p.y, 2.3);
      if (s) placed.push({ x0: s.x - 26, x1: s.x + 26, y0: s.y - 26, y1: s.y + 4 });
    }
    for (const p of skill) {
      if (p.routeKey === "block") tag(ctx, cam, p, `${p.label} stays in`, "rgba(12,18,30,0.9)", placed);
      else if (!p.readNum && p.routeKey !== "mesh" && p.routeKey !== "stalk") tag(ctx, cam, p, p.label, "rgba(12,18,30,0.78)", placed);
    }
  }
  if (mover && (isRun(play) || mover.routeKey === "block")) {
    arrow(ctx, line(ctx, cam, [{ x: mover.x, y: mover.y }, ...motionPath(state, mover, call.motion)], MOTION_COLOR, 2.5, [6, 5]), MOTION_COLOR, 9);
  }
  if (isRun(play)) {
    for (const p of skill) tag(ctx, cam, p, p.label, "rgba(12,18,30,0.78)", placed);
  }
}
