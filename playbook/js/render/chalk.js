// The drawn play: routes, run paths, motion and blocks. Repainted only when the
// play or the selection changes.
import { hasSteps, lineOf, rpoOf, stepsOf } from "../sim/ball-steps.js";
import { screenX, screenY } from "./viewport.js";
import { FONT, INK, PAPER } from "./field.js";

// Yellow is left to the first-down line.
const READ_PALETTE = ["#ff6b4a", "#5cc8ff", "#e08cff", "#7ee081", "#ffa8c5"];
export const readColor = (n) => (n >= 1 ? READ_PALETTE[(n - 1) % READ_PALETTE.length] : "#d5dae1");

export const MOTION_COLOR = "#e8ecf1";
export const RUN_COLOR = "#ff9f1c";
export const BALL_COLOR = "#f4f5f6";
const EDGE = "rgba(6,10,14,0.6)";
const TAG_BACK = "rgba(11,13,17,0.9)";
const NO_DASH = [];
const MOTION_DASH = [2, 6];
const DELAY_DASH = [8, 5];

const BLOCK_LINES = {
  passPro: () => [0, 1.1],
  chipRelease: () => [0, 1.1],
  slideLeft: () => [-1.1, 0.85],
  slideRight: () => [1.1, 0.85],
  runDrive: (dir) => [dir * 0.8, 1.5],
  pullLead: (dir) => [dir * 3.2, 1.2],
  stalk: () => [0, 2.4],
};

export const passReads = (spec) => (spec.ballGraph?.nodes || []).find((n) => n.kind === "pass")?.reads || [];

export function motionOf(spec, playerId) {
  return (spec.presnap || []).find((s) => s.kind === "motion" && s.playerId === playerId && s.path?.length) || null;
}

// Where a run hits the line, in yards right of the ball, worked out as the
// blockers work it out. Null when the play is no run or has no path for it.
export function holeOf(spec) {
  if (spec.playType !== "run") return null;
  let id = null;
  if (hasSteps(spec)) {
    const { before } = stepsOf(spec);
    const read = before.find((s) => s.read);
    id = read ? (read.mode === "handoff" ? read.toId : read.actorId) : before.at(-1)?.toId;
  } else id = spec.players.find((p) => spec.assignments[p.id]?.role === "runner")?.id;
  const line = id ? lineOf(spec, id) : [];
  if (line.length < 2) return null;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    if (b.dy >= 1 && b.dy > a.dy) return a.dx + (b.dx - a.dx) * Math.max(0, Math.min(1, (1 - a.dy) / (b.dy - a.dy)));
  }
  return line.at(-1).dx;
}

// Which way a block goes. On a run a puller always heads for the hole.
export function blockDir(spec, p, block, hole = holeOf(spec)) {
  if (block?.kind === "pullLead" && hole !== null) {
    const side = hole >= 0 ? 1 : -1;
    const from = (motionOf(spec, p.id)?.path.at(-1) || p.align).dx;
    return Math.abs(hole - from) < 0.5 ? side : Math.sign(hole - from);
  }
  return block?.dir || 1;
}

function strokePath(ctx, pts, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.stroke();
}

function arrowHead(ctx, pts, color, size, edge) {
  const b = pts[pts.length - 1];
  let a = pts[pts.length - 2];
  for (let i = pts.length - 2; i > 0 && Math.hypot(b.x - a.x, b.y - a.y) < 1; i--) a = pts[i - 1];
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(b.x + Math.cos(ang) * 3, b.y + Math.sin(ang) * 3);
  ctx.lineTo(b.x - Math.cos(ang - 0.48) * size, b.y - Math.sin(ang - 0.48) * size);
  ctx.lineTo(b.x - Math.cos(ang) * size * 0.72, b.y - Math.sin(ang) * size * 0.72);
  ctx.lineTo(b.x - Math.cos(ang + 0.48) * size, b.y - Math.sin(ang + 0.48) * size);
  ctx.closePath();
  if (edge) {
    ctx.strokeStyle = EDGE;
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }
  ctx.fill();
}

// ---- tags that keep off each other ------------------------------------------------

export const tagFont = (vp) => `700 ${vp.scale < 9 ? 11 : 13}px ${FONT}`;
export const tagHeight = (vp) => (vp.scale < 9 ? 14 : 17);

// Keeps track of what is taken on the board: boxes for men and tags, and the
// lines of the paths.
export function createLayout(vp) {
  return { vp, boxes: [], lines: [] };
}

export function take(layout, x, y, w, h = w) {
  layout.boxes.push({ x0: x - w / 2, y0: y - h / 2, x1: x + w / 2, y1: y + h / 2 });
}

function crosses(a, b, box) {
  // Liang-Barsky clipping of one segment against a box.
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (let k = 0; k < 4; k++) {
    const p = k === 0 ? -dx : k === 1 ? dx : k === 2 ? -dy : dy;
    const q = k === 0 ? a.x - box.x0 : k === 1 ? box.x1 - a.x : k === 2 ? a.y - box.y0 : box.y1 - a.y;
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

// The sides a tag tries, in order: [across, down].
const SIDES = {
  right: [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]],
  below: [[0, 1], [1, 0.6], [-1, 0.6], [1, 0], [-1, 0], [0, -1], [1, -0.8], [-1, -0.8]],
  above: [[0, -1], [1, -0.6], [-1, -0.6], [1, 0], [-1, 0], [0, 1], [1, 0.8], [-1, 0.8]],
};

// Finds the clearest place for a w by h tag beside a point and takes it.
export function placeTag(layout, x, y, w, h, gap, side = "right") {
  const { vp, boxes, lines } = layout;
  let best = null;
  let least = Infinity;
  const sides = SIDES[side];
  for (let ring = 0; ring < 3 && least >= 40; ring++) {
    const far = gap + ring * (h + 2);
    for (let i = 0; i < sides.length; i++) {
      const [sx, sy] = sides[i];
      const cx = Math.max(w / 2 + 3, Math.min(vp.W - w / 2 - 3, x + sx * (far + w / 2)));
      const cy = Math.max(h / 2 + 3, Math.min(vp.H - h / 2 - 3, y + sy * (far + h / 2)));
      const box = { x0: cx - w / 2 - 1, y0: cy - h / 2 - 1, x1: cx + w / 2 + 1, y1: cy + h / 2 + 1 };
      let cost = i * 2 + ring * 30;
      // Pushed back over its own point by the edge of the board.
      if (Math.abs(cx - x) < w / 2 + gap * 0.5 && Math.abs(cy - y) < h / 2 + gap * 0.5) cost += 400;
      for (const o of boxes) {
        const ox = Math.min(box.x1, o.x1) - Math.max(box.x0, o.x0);
        const oy = Math.min(box.y1, o.y1) - Math.max(box.y0, o.y0);
        if (ox > 0 && oy > 0) cost += 200 + ox * oy;
      }
      if (cost < least) for (const pts of lines) for (let k = 1; k < pts.length; k++) if (crosses(pts[k - 1], pts[k], box)) cost += 25;
      if (cost < least) {
        least = cost;
        best = { x: cx, y: cy };
      }
    }
  }
  take(layout, best.x, best.y, w, h);
  return best;
}

// A squared label with a bar of its color on one edge.
export function drawTag(ctx, layout, text, x, y, { color = PAPER, back = TAG_BACK, bar = null, gap = 9, side = "right" } = {}) {
  const h = tagHeight(layout.vp);
  ctx.font = tagFont(layout.vp);
  const w = Math.ceil(ctx.measureText(text).width) + (bar ? 12 : 10);
  const at = placeTag(layout, x, y, w, h, gap, side);
  ctx.fillStyle = back;
  ctx.fillRect(at.x - w / 2, at.y - h / 2, w, h);
  if (bar) {
    ctx.fillStyle = bar;
    ctx.fillRect(at.x - w / 2, at.y - h / 2, 3, h);
  }
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, at.x + (bar ? 1.5 : 0), at.y + 0.5);
  return at;
}

function handle(ctx, x, y, color, active, action, small) {
  const r = (active ? 7 : 5) * (small ? 0.85 : 1);
  ctx.fillStyle = active ? "#ffffff" : color;
  ctx.strokeStyle = active ? color : INK;
  ctx.lineWidth = active ? 3 : 2;
  ctx.beginPath();
  if (action === "cut") {
    ctx.rect(x - r, y - r, r * 2, r * 2);
  } else if (action === "stemFake") {
    ctx.moveTo(x, y - r - 1);
    ctx.lineTo(x + r + 1, y);
    ctx.lineTo(x, y + r + 1);
    ctx.lineTo(x - r - 1, y);
    ctx.closePath();
  } else {
    ctx.arc(x, y, r, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.stroke();
}

function paintBlock(ctx, vp, x, y, block, dir) {
  const kind = block?.kind || "passPro";
  const [dx, dy] = (BLOCK_LINES[kind] || BLOCK_LINES.passPro)(block?.dir || kind === "pullLead" ? dir : 1);
  const x0 = screenX(vp, x);
  const y0 = screenY(vp, y + 0.5);
  const x1 = screenX(vp, x + dx);
  const y1 = screenY(vp, y + dy);
  ctx.strokeStyle = kind === "pullLead" ? RUN_COLOR : "rgba(214, 220, 228, 0.75)";
  ctx.lineWidth = kind === "pullLead" ? 2.4 : 1.6;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  const ang = Math.atan2(y1 - y0, x1 - x0) + Math.PI / 2;
  const bar = Math.min(5.5, vp.scale * 0.32);
  ctx.moveTo(x1 - Math.cos(ang) * bar, y1 - Math.sin(ang) * bar);
  ctx.lineTo(x1 + Math.cos(ang) * bar, y1 + Math.sin(ang) * bar);
  ctx.stroke();
}

// `ui.selectedId` shows that player's dots; `ui.armed` ("route", "run" or
// "motion") means his next click replaces that path, so it is drawn faint.
// `fade` under 1 shows the whole play faint, as it is under a running play,
// and without its tags.
export function paintChalk(ctx, vp, spec, ballX, los, ui, fade = 1, layout = createLayout(vp), manSize = 10) {
  const reads = passReads(spec);
  const throwTo = rpoOf(spec)?.toId;
  const small = vp.scale < 9;
  const thin = small ? 0.75 : vp.scale > 18 ? 1.2 : 1;
  const at = (pt) => ({ x: screenX(vp, ballX + pt.dx), y: screenY(vp, los + pt.dy) });
  const isActive = (id, kind, idx) => ui.vertex?.playerId === id && ui.vertex.kind === kind && ui.vertex.idx === idx;
  const tags = [];
  const hole = holeOf(spec);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalAlpha = fade;

  for (const p of spec.players) {
    const a = spec.assignments[p.id];
    if (a?.role === "block") paintBlock(ctx, vp, ballX + p.align.dx, los + p.align.dy, a.block, blockDir(spec, p, a.block, hole));
  }

  for (const step of spec.presnap || []) {
    if (step.kind !== "motion" || !step.path?.length) continue;
    const mover = spec.players.find((p) => p.id === step.playerId);
    if (!mover) continue;
    const selected = ui.selectedId === mover.id;
    const pts = [at(mover.align), ...step.path.map(at)];
    layout.lines.push(pts);
    ctx.globalAlpha = selected && ui.armed === "motion" ? 0.3 : fade;
    ctx.setLineDash(MOTION_DASH);
    strokePath(ctx, pts, MOTION_COLOR, 2.6 * thin);
    ctx.setLineDash(NO_DASH);
    arrowHead(ctx, pts, MOTION_COLOR, 9 * thin, false);
    if (selected) step.path.forEach((_, i) => handle(ctx, pts[i + 1].x, pts[i + 1].y, MOTION_COLOR, isActive(mover.id, "motion", i), "run", small));
    const last = pts[pts.length - 1];
    take(layout, last.x, last.y, 14);
    tags.push({ order: 1, text: step.trigger === "snapOnCross" ? "JET SNAP" : "MOTION", at: last, look: { color: MOTION_COLOR, bar: MOTION_COLOR, side: "below", gap: 8 } });
    ctx.globalAlpha = fade;
  }

  // The picked man's path goes over the others.
  const men = ui.selectedId ? [...spec.players].sort((a, b) => (a.id === ui.selectedId) - (b.id === ui.selectedId)) : spec.players;
  for (const p of men) {
    const a = spec.assignments[p.id];
    const drawn = a?.role === "route" ? a.route?.pts : a?.role === "runner" ? a.run?.pts : null;
    if (!drawn?.length) continue;
    const isRun = a.role === "runner";
    const kind = isRun ? "run" : "route";
    const selected = ui.selectedId === p.id;
    const color = isRun ? RUN_COLOR : readColor(reads.indexOf(p.id) + 1 || (p.id === throwTo ? 1 : 0));
    const motion = motionOf(spec, p.id);
    const pts = [at(motion ? motion.path[motion.path.length - 1] : p.align), ...drawn.map(at)];
    layout.lines.push(pts);
    const delay = isRun ? 0 : a.route.releaseDelay || 0;

    const rest = ui.selectedId && !ui.pitching ? 0.8 : fade;
    ctx.globalAlpha = selected ? (ui.armed === "route" || ui.armed === "run" ? 0.3 : 1) : rest;
    const width = (isRun ? (selected ? 5.4 : 4.6) : selected ? 3.8 : 2.8) * thin;
    if (delay > 0.05) ctx.setLineDash(DELAY_DASH);
    if (fade === 1) strokePath(ctx, pts, EDGE, width + 2.6 * thin);
    strokePath(ctx, pts, color, width);
    ctx.setLineDash(NO_DASH);
    // A run path has a dark seam down its middle.
    if (isRun && fade === 1) strokePath(ctx, pts, "rgba(11,13,17,0.55)", 1.2 * thin);

    const last = pts[pts.length - 1];
    if (drawn[drawn.length - 1].action === "sit") {
      ctx.fillStyle = color;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(last.x, last.y, small ? 4.5 : 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      arrowHead(ctx, pts, color, (isRun ? 15 : selected ? 13 : 11) * thin, fade === 1);
    }
    take(layout, last.x, last.y, 14);
    if (delay > 0.05 && !small) tags.push({ order: 2, text: `CHIP +${delay.toFixed(1)}s`, at: pts[0], look: { color: PAPER, bar: color, side: "below", gap: manSize + 3 } });

    if (selected) {
      drawn.forEach((pt, i) => {
        const s = pts[i + 1];
        const active = isActive(p.id, kind, i);
        handle(ctx, s.x, s.y, color, active, isRun ? "run" : pt.action, small);
        take(layout, s.x, s.y, 14);
        if (!isRun) tags.push({ order: active ? -1 : 0, text: `${Math.round(pt.dy)} YD`, at: s, look: active ? { color: INK, back: PAPER, gap: 10 } : { color: PAPER, bar: color, gap: 9 } });
      });
    }
    ctx.globalAlpha = fade;
  }
  if (fade === 1) {
    tags.sort((a, b) => a.order - b.order);
    for (const t of tags) drawTag(ctx, layout, t.text, t.at.x, t.at.y, t.look);
  }
  ctx.globalAlpha = 1;
}
