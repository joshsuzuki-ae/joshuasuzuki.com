import { project } from "../../qb/js/look.js";
import { RUN_TYPES } from "../../qb/js/sim/run-game.js";
import { motionPath } from "../../qb/js/sim/engine.js";
import { buildRoutePath } from "../../qb/js/sim/routes.js";
import { FIELD_WIDTH } from "../../qb/js/sim/field.js";
import { READ_COLORS } from "../../qb/js/render/renderer.js";
import { motionWho, slideOf, runSide, playOf } from "./call.js";
import { isRun, isDropback } from "./install.js";

// The coach's own diagram art drawn onto the transparent overlay above the
// shared 3D/2D field while building a call: run lanes, OL/TE fire-out arrows,
// protection slide, motion paths, and blocker / skill tags. Pass routes and
// non-backfield read numbers are drawn by the shared renderer through `view.routes`.

const MOTION_COLOR = "#ffd84a";
const CHIP_FONT = '"Barlow Condensed", "Arial Narrow", system-ui, sans-serif';
const TAG_FONT = "700 11px system-ui, -apple-system, sans-serif";
const readColor = (n) => READ_COLORS[(n - 1) % READ_COLORS.length] || "#888";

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

function overlapArea(a, b) {
  const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  if (ox <= 0) return 0;
  const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return oy > 0 ? ox * oy : 0;
}

function bodyBox(cam, p, figScale = 1.25) {
  const head = project(cam, p.x, p.y, 1.95 * Math.min(figScale, 1.15));
  const feet = project(cam, p.x, p.y, 0.05);
  if (!head || !feet) return null;
  const tall = Math.max(18, feet.y - head.y);
  const hw = Math.max(10, Math.min(20, tall * 0.32));
  return { id: p.id, pos: p.pos, x0: Math.min(head.x, feet.x) - hw, x1: Math.max(head.x, feet.x) + hw, y0: head.y - 4, y1: feet.y + 2, head, feet };
}

function playerBodies(cam, state, figScale) {
  const out = [];
  for (const p of [...state.offense, ...state.defense]) {
    const b = bodyBox(cam, p, figScale);
    if (b) out.push(b);
  }
  return out;
}

// Compute the nearest anchor point on box [x0..x1, y0..y1] to target (tx, ty)
// for a crisp 1px leader tick pointing straight at the player.
function stemFromBox(box, tx, ty) {
  const sx = Math.max(box.x0, Math.min(box.x1, tx));
  const sy = Math.max(box.y0, Math.min(box.y1, ty));
  return { sx, sy };
}

// Choose a label rectangle around player `p` that never floats far downfield
// and avoids other labels, OL/QB helmets, and HUD/viewport edges.
export function placeLabelBox({ p, w, h, head, mid, feet, placed, bodies, bounds, preferSide = 0, backfield = false }) {
  const bw = Math.max(14, Math.min(24, (feet.y - head.y) * 0.36));
  const bx0 = bounds ? bounds.x0 : 8;
  const bx1 = bounds ? bounds.x1 : 10000;
  const by0 = bounds ? bounds.y0 : 8;
  const by1 = bounds ? bounds.y1 : 10000;
  const sideA = preferSide < 0 ? -1 : 1;
  const sideB = -sideA;

  // For backfield players behind the OL/QB, prefer beside the torso/shoulder
  // or just below feet so the pill never lands on OL/QB helmets or floats upfield.
  const cands = backfield
    ? [
        { cx: mid.x + sideA * (bw + w / 2 + 9), y: mid.y - h / 2 - 2, anchor: mid, bias: 0 },
        { cx: mid.x + sideB * (bw + w / 2 + 9), y: mid.y - h / 2 - 2, anchor: mid, bias: 1.5 },
        { cx: mid.x + sideA * (bw + w / 2 + 16), y: head.y - h / 2, anchor: head, bias: 3 },
        { cx: mid.x + sideB * (bw + w / 2 + 16), y: head.y - h / 2, anchor: head, bias: 4 },
        { cx: feet.x, y: feet.y + 6, anchor: feet, bias: 5 },
        { cx: feet.x + sideA * (bw + w / 2 + 6), y: feet.y - h + 2, anchor: feet, bias: 6 },
        { cx: feet.x + sideB * (bw + w / 2 + 6), y: feet.y - h + 2, anchor: feet, bias: 7 },
        { cx: head.x, y: head.y - h - 6, anchor: head, bias: 14 },
      ]
    : [
        { cx: head.x, y: head.y - h - 6, anchor: head, bias: 0 },
        { cx: head.x + sideA * (bw + w / 2 + 7), y: head.y - h - 4, anchor: head, bias: 2 },
        { cx: head.x + sideB * (bw + w / 2 + 7), y: head.y - h - 4, anchor: head, bias: 2.5 },
        { cx: mid.x + sideA * (bw + w / 2 + 8), y: mid.y - h / 2, anchor: mid, bias: 4 },
        { cx: mid.x + sideB * (bw + w / 2 + 8), y: mid.y - h / 2, anchor: mid, bias: 4.5 },
        { cx: head.x, y: head.y - 2 * h - 10, anchor: head, bias: 9 },
        { cx: feet.x, y: feet.y + 6, anchor: feet, bias: 10 },
      ];

  let best = null;
  let bestScore = Infinity;
  for (const c of cands) {
    const cx = Math.max(bx0 + w / 2, Math.min(bx1 - w / 2, c.cx));
    const y = Math.max(by0, Math.min(by1 - h, c.y));
    const box = { x0: cx - w / 2, x1: cx + w / 2, y0: y, y1: y + h };
    const pad = { x0: box.x0 - 2, x1: box.x1 + 2, y0: box.y0 - 2, y1: box.y1 + 2 };

    let score = c.bias * 10;
    // Penalize any overlap with already-placed chips/tags heavily.
    for (const q of placed) {
      const a = overlapArea(pad, q);
      if (a > 0) score += 20000 + a * 20;
    }
    // Penalize overlapping any other player's body/helmet (especially OL & QB).
    for (const b of bodies) {
      if (b.id === p.id) continue;
      const a = overlapArea(box, b);
      if (a > 0) score += (b.pos === "OL" || b.pos === "QB" ? 4500 : 1800) + a * 6;
    }
    // Slight penalty if clamping pushed the box off its intended spot.
    score += (Math.abs(cx - c.cx) + Math.abs(y - c.y)) * 8;
    // Keep tags close to the player's actual screen position.
    const dist = Math.hypot(cx - c.anchor.x, y + h / 2 - c.anchor.y);
    score += dist * 0.4;

    if (score < bestScore) {
      bestScore = score;
      best = { box, cx, y, anchor: c.anchor };
    }
  }
  placed.push({ x0: best.box.x0 - 2, x1: best.box.x1 + 2, y0: best.box.y0 - 2, y1: best.box.y1 + 2 });
  return best;
}

function drawStem(ctx, box, anchor, color = "rgba(255,255,255,0.55)") {
  const { sx, sy } = stemFromBox(box, anchor.x, anchor.y);
  if (Math.hypot(anchor.x - sx, anchor.y - sy) < 3) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(anchor.x, anchor.y);
  ctx.stroke();
  ctx.restore();
}

function tag(ctx, cam, p, text, bg, placed, bodies, bounds, opts = {}) {
  const figScale = opts.figScale || 1.25;
  const head = project(cam, p.x, p.y, 1.95 * Math.min(figScale, 1.15));
  const mid = project(cam, p.x, p.y, 1.1 * Math.min(figScale, 1.15));
  const feet = project(cam, p.x, p.y, 0.08);
  if (!head || !mid || !feet) return;
  ctx.save();
  ctx.font = TAG_FONT;
  const w = ctx.measureText(text).width + 12;
  const h = 18;
  const chosen = placeLabelBox({
    p,
    w,
    h,
    head,
    mid,
    feet,
    placed,
    bodies,
    bounds,
    preferSide: opts.preferSide || 0,
    backfield: !!opts.backfield,
  });
  drawStem(ctx, chosen.box, chosen.anchor, "rgba(255,255,255,0.5)");
  ctx.fillStyle = bg;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(chosen.box.x0, chosen.box.y0, w, h, 5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = opts.fg || "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, chosen.cx, chosen.box.y0 + h / 2 + 0.5);
  ctx.restore();
}

// Numbered receiver read chip matching qb/js/gameday/overlay.js visually,
// placed with body-box avoidance so backfield reads (`4 RB`, `3 RB`, `1 F`)
// never sit on OL/QB helmets or float downfield.
function readChip(ctx, cam, p, readNum, hot, placed, bodies, bounds, opts = {}) {
  const figScale = opts.figScale || 1.25;
  const small = !!opts.small;
  const s = small ? 0.9 : 1;
  const head = project(cam, p.x, p.y, 1.95 * Math.min(figScale, 1.15));
  const mid = project(cam, p.x, p.y, 1.1 * Math.min(figScale, 1.15));
  const feet = project(cam, p.x, p.y, 0.08);
  if (!head || !mid || !feet) return;
  ctx.save();
  const h = 22 * s;
  const text = String(p.label || "").toUpperCase();
  ctx.font = `700 ${Math.round(15 * s)}px ${CHIP_FONT}`;
  const tw = ctx.measureText(text).width;
  const badge = readNum ? h : 0;
  const w = badge + tw + 12 * s + (hot ? 12 * s : 0);
  const chosen = placeLabelBox({
    p,
    w,
    h,
    head,
    mid,
    feet,
    placed,
    bodies,
    bounds,
    preferSide: opts.preferSide || 0,
    backfield: true,
  });
  drawStem(ctx, chosen.box, chosen.anchor, "rgba(255,255,255,0.62)");
  const x0 = chosen.box.x0;
  const top = chosen.box.y0;
  ctx.fillStyle = "rgba(10,12,16,0.86)";
  ctx.fillRect(x0, top, w, h);
  if (readNum) {
    ctx.fillStyle = readColor(readNum);
    ctx.fillRect(x0, top, h, h);
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `800 ${Math.round(15 * s)}px ${CHIP_FONT}`;
    ctx.fillText(String(readNum), x0 + h / 2, top + h / 2 + 1);
  }
  ctx.font = `700 ${Math.round(15 * s)}px ${CHIP_FONT}`;
  ctx.fillStyle = "#fff";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x0 + badge + 6 * s, top + h / 2 + 1);
  if (hot) {
    ctx.fillStyle = "#ff8a1f";
    ctx.beginPath();
    ctx.arc(x0 + w - 8 * s, top + h / 2, 3.2 * s, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// Whether a pre-snap player stands in the backfield behind the tackle box
// where a straight-above-head label would project onto OL/QB helmets.
export function isBackfieldBehindLine(state, p) {
  if (!state || !p) return false;
  if (p.pos === "OL" || p.pos === "QB") return false;
  return p.y < state.los - 1.75 && Math.abs(p.x - state.ballX) < 5.5;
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

function reserveOverlayChips(cam, state, skipIds, figScale, placed) {
  for (const p of state.offense) {
    if (p.pos === "OL" || p.pos === "QB") continue;
    if (!p.readNum || p.routeKey === "block") continue;
    if (skipIds && skipIds.has(p.id)) continue;
    const s = project(cam, p.x, p.y, 2.05 * Math.min(figScale, 1.15));
    if (s) placed.push({ x0: s.x - 28, x1: s.x + 28, y0: s.y - 30, y1: s.y + 4 });
  }
}

export function drawBackfieldChips(ctx, cam, state, readMap, backfieldIds, opts = {}) {
  if (!backfieldIds || !backfieldIds.size) return;
  const figScale = opts.figScale || 1.25;
  const bounds = opts.bounds || null;
  const placed = [];
  const bodies = playerBodies(cam, state, figScale);
  reserveOverlayChips(cam, state, backfieldIds, figScale, placed);

  // Order deepest back first so stacked I-form backs claim cleanly opposite sides.
  const list = state.offense
    .filter((p) => backfieldIds.has(p.id) && readMap.has(p.id))
    .sort((a, b) => a.y - b.y);
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    const sideHint = Math.abs(p.x - state.ballX) > 0.6 ? Math.sign(p.x - state.ballX) : i % 2 === 0 ? 1 : -1;
    readChip(ctx, cam, p, readMap.get(p.id), state.hotId === p.id, placed, bodies, bounds, {
      figScale,
      small: opts.small,
      preferSide: sideHint,
    });
  }
}

export function drawDiagram(ctx, cam, state, call, opts = {}) {
  const play = playOf(call);
  const los = state.los;
  const figScale = opts.figScale || 1.25;
  const bounds = opts.bounds || null;
  const backfieldChips = opts.backfieldChips || null;
  const readMap = opts.readMap || null;
  const skill = state.offense.filter((p) => p.pos !== "OL" && p.pos !== "QB");
  const who = motionWho(call);
  const mover = who ? skill.find((p) => p.label === who.label) : null;
  const placed = [];
  const bodies = playerBodies(cam, state, figScale);
  let runArrowSide = 0;

  if (isRun(play)) {
    const side = runSide(call);
    runArrowSide = side;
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
        arrow(
          ctx,
          line(
            ctx,
            cam,
            [
              { x: c.x - slide * 2.4, y: c.y - 1.35 },
              { x: c.x + slide * 2.4, y: c.y - 1.35 },
            ],
            "#ff8a80",
            3
          ),
          "#ff8a80",
          9
        );
      }
    }
    // Reserve space for the shared renderer's numbered read chips (`1 Y`, `2 Z`)
    // so blocker tags like `F stays in` never collide with them.
    reserveOverlayChips(cam, state, backfieldChips, figScale, placed);

    // Draw handed-off backfield numbered read chips (`3 RB`, `4 RB`, `1 F`)
    // cleanly beside each back with body avoidance before blocker tags.
    if (backfieldChips && backfieldChips.size && readMap) {
      const bfList = skill
        .filter((p) => backfieldChips.has(p.id) && readMap.has(p.id))
        .sort((a, b) => a.y - b.y);
      for (let i = 0; i < bfList.length; i++) {
        const p = bfList[i];
        const sideHint = Math.abs(p.x - state.ballX) > 0.6 ? Math.sign(p.x - state.ballX) : i % 2 === 0 ? 1 : -1;
        readChip(ctx, cam, p, readMap.get(p.id), state.hotId === p.id, placed, bodies, bounds, {
          figScale,
          small: opts.small,
          preferSide: sideHint,
        });
      }
    }

    const tags = skill.filter((p) => p.routeKey === "block" || (!p.readNum && (!readMap || !readMap.has(p.id)) && p.routeKey !== "mesh" && p.routeKey !== "stalk"));
    tags.sort((a, b) => a.y - b.y);
    for (let i = 0; i < tags.length; i++) {
      const p = tags[i];
      const bf = isBackfieldBehindLine(state, p);
      const sideHint = Math.abs(p.x - state.ballX) > 0.6 ? Math.sign(p.x - state.ballX) : i % 2 === 0 ? -1 : 1;
      if (p.routeKey === "block") {
        tag(ctx, cam, p, `${p.label} stays in`, "rgba(12,18,30,0.9)", placed, bodies, bounds, {
          figScale,
          backfield: bf,
          preferSide: sideHint,
        });
      } else {
        tag(ctx, cam, p, p.label, "rgba(12,18,30,0.78)", placed, bodies, bounds, {
          figScale,
          backfield: bf,
          preferSide: sideHint,
        });
      }
    }
  }
  if (mover && (isRun(play) || mover.routeKey === "block")) {
    arrow(ctx, line(ctx, cam, [{ x: mover.x, y: mover.y }, ...motionPath(state, mover, call.motion)], MOTION_COLOR, 2.5, [6, 5]), MOTION_COLOR, 9);
  }
  if (isRun(play)) {
    // Place deeper backs away from the white run-lane arrow, alternating sides
    // when F and RB are stacked directly behind center.
    const ordered = [...skill].sort((a, b) => a.y - b.y);
    let bfIdx = 0;
    for (const p of ordered) {
      const bf = isBackfieldBehindLine(state, p);
      let sideHint = 0;
      if (bf) {
        if (Math.abs(p.x - state.ballX) > 0.6) sideHint = Math.sign(p.x - state.ballX);
        else sideHint = bfIdx % 2 === 0 ? -(runArrowSide || 1) : runArrowSide || 1;
        bfIdx += 1;
      }
      tag(ctx, cam, p, p.label, "rgba(12,18,30,0.78)", placed, bodies, bounds, {
        figScale,
        backfield: bf,
        preferSide: sideHint,
      });
    }
  }
}
