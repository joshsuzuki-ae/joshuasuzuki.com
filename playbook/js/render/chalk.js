// The drawn play: routes, run paths, motion and blocks. Repainted only when the
// play or the selection changes.
import { hasSteps, holdersOf, rpoOf } from "../sim/ball-steps.js";
import { screenX, screenY } from "./viewport.js";

export const FACE = '"Barlow Condensed", "Arial Narrow", system-ui, sans-serif';

const READ_PALETTE = ["#ff6a3d", "#4cc3ff", "#c99bff", "#5ee6a8", "#ff8fc8"];
export const readColor = (n) => (n >= 1 ? READ_PALETTE[(n - 1) % READ_PALETTE.length] : "#e8ecf0");

export const MOTION_COLOR = "#9fb4c8";
export const RUN_COLOR = "#ffffff";
const EDGE = "rgba(5,9,14,0.7)";
const TAG_BACK = "rgba(7,9,12,0.9)";
const DELAY_DASH = [10, 6];
const NO_DASH = [];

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

// On a run only the man an RPO throws to runs his route, and a man who gets the
// ball follows his path. Everyone else with a route blocks.
export function routesRun(spec) {
  if (spec.playType !== "run") return null;
  const run = new Set(hasSteps(spec) ? holdersOf(spec).early : []);
  const rpo = rpoOf(spec);
  if (rpo) run.add(rpo.toId);
  return run;
}

export function motionOf(spec, playerId) {
  return (spec.presnap || []).find((s) => s.kind === "motion" && s.playerId === playerId && s.path?.length) || null;
}

function strokePath(ctx, pts, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.stroke();
}

// The zigzag a playbook draws for motion before the snap.
function zigzag(pts, size) {
  const out = [pts[0]];
  let side = 1;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.round(len / (size * 1.6)));
    const nx = len ? -(b.y - a.y) / len : 0;
    const ny = len ? (b.x - a.x) / len : 0;
    for (let k = 1; k < steps; k++) {
      const f = k / steps;
      out.push({ x: a.x + (b.x - a.x) * f + nx * size * side, y: a.y + (b.y - a.y) * f + ny * size * side });
      side = -side;
    }
    out.push(b);
  }
  return out;
}

function arrowHead(ctx, pts, color, size) {
  const b = pts[pts.length - 1];
  let a = pts[pts.length - 2];
  for (let i = pts.length - 2; i > 0 && Math.hypot(b.x - a.x, b.y - a.y) < 1; i--) a = pts[i - 1];
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(b.x + Math.cos(ang) * 2, b.y + Math.sin(ang) * 2);
  ctx.lineTo(b.x - Math.cos(ang - 0.45) * size, b.y - Math.sin(ang - 0.45) * size);
  ctx.lineTo(b.x - Math.cos(ang + 0.45) * size, b.y - Math.sin(ang + 0.45) * size);
  ctx.closePath();
  ctx.fill();
}

function tag(ctx, text, x, y, color, font, height = 14) {
  ctx.font = font;
  const w = ctx.measureText(text).width + 8;
  ctx.fillStyle = TAG_BACK;
  ctx.fillRect(x - w / 2, y - height / 2, w, height);
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y + 0.5);
  return w;
}

function handle(ctx, x, y, color, active, action, small) {
  const r = (active ? 7.5 : 5.5) * (small ? 0.85 : 1);
  ctx.fillStyle = active ? "#ffffff" : color;
  ctx.strokeStyle = active ? color : "#0b141d";
  ctx.lineWidth = active ? 2.8 : 2;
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

function paintBlock(ctx, vp, x, y, block) {
  const kind = block?.kind || "passPro";
  const [dx, dy] = (BLOCK_LINES[kind] || BLOCK_LINES.passPro)(block?.dir || 1);
  const x0 = screenX(vp, x);
  const y0 = screenY(vp, y + 0.5);
  const x1 = screenX(vp, x + dx);
  const y1 = screenY(vp, y + dy);
  ctx.strokeStyle = kind === "pullLead" ? "#e8ecf0" : "rgba(214, 222, 230, 0.72)";
  ctx.lineWidth = kind === "pullLead" ? 2.6 : 1.8;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  const ang = Math.atan2(y1 - y0, x1 - x0) + Math.PI / 2;
  const bar = Math.min(5.5, vp.scale * 0.32);
  ctx.moveTo(x1 - Math.cos(ang) * bar, y1 - Math.sin(ang) * bar);
  ctx.lineTo(x1 + Math.cos(ang) * bar, y1 + Math.sin(ang) * bar);
  ctx.stroke();
}

const STALK = { kind: "stalk", dir: 0 };
const DRIVE = { kind: "runDrive", dir: 1 };
const DRIVE_L = { kind: "runDrive", dir: -1 };

// Which way the run goes: where the carrier's path crosses the line.
export function runSide(spec) {
  const { last } = holdersOf(spec);
  const a = spec.assignments[last];
  const pts = a?.run?.pts || a?.route?.pts || [];
  const cross = pts.find((pt) => pt.dy >= 0) || pts[pts.length - 1];
  if (cross && Math.abs(cross.dx) >= 0.5) return Math.sign(cross.dx);
  const other = Object.values(spec.assignments).find((b) => (b.block?.kind === "runDrive" || b.block?.kind === "pullLead") && b.block.dir);
  return other ? other.block.dir : spec.protection?.slide === -1 ? -1 : 1;
}

// `ui.selectedId` shows that player's dots; `ui.armed` ("route", "run" or
// "motion") means his next click replaces that path, so it is drawn faint.
// `fade` under 1 shows the whole play faint, as it is under a running play.
export function paintChalk(ctx, vp, spec, ballX, los, ui, fade = 1) {
  const reads = passReads(spec);
  const throwTo = rpoOf(spec)?.toId;
  const only = routesRun(spec);
  const small = vp.scale < 9;
  const thin = small ? 0.75 : 1;
  const at = (pt) => ({ x: screenX(vp, ballX + pt.dx), y: screenY(vp, los + pt.dy) });
  const isActive = (id, kind, idx) => ui.vertex?.playerId === id && ui.vertex.kind === kind && ui.vertex.idx === idx;
  const tagFont = `700 11px ${FACE}`;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalAlpha = fade;

  const drive = only && runSide(spec) < 0 ? DRIVE_L : DRIVE;
  for (const p of spec.players) {
    const a = spec.assignments[p.id];
    if (a?.role === "block") paintBlock(ctx, vp, ballX + p.align.dx, los + p.align.dy, a.block);
    else if (only && a?.role === "route" && !only.has(p.id)) {
      const motion = motionOf(spec, p.id);
      const from = motion ? motion.path[motion.path.length - 1] : p.align;
      paintBlock(ctx, vp, ballX + from.dx, los + from.dy, p.pos === "WR" ? STALK : drive);
    }
  }

  for (const step of spec.presnap || []) {
    if (step.kind !== "motion" || !step.path?.length) continue;
    const mover = spec.players.find((p) => p.id === step.playerId);
    if (!mover) continue;
    const selected = ui.selectedId === mover.id;
    const pts = [at(mover.align), ...step.path.map(at)];
    ctx.globalAlpha = selected && ui.armed === "motion" ? 0.3 : fade;
    const wave = zigzag(pts, small ? 2.2 : 3.2);
    if (fade === 1) strokePath(ctx, wave, EDGE, 4.4 * thin);
    strokePath(ctx, wave, MOTION_COLOR, 2.2 * thin);
    arrowHead(ctx, pts, MOTION_COLOR, 9);
    if (selected) step.path.forEach((_, i) => handle(ctx, pts[i + 1].x, pts[i + 1].y, MOTION_COLOR, isActive(mover.id, "motion", i), "run", small));
    const last = pts[pts.length - 1];
    if (fade === 1) tag(ctx, step.trigger === "snapOnCross" ? "JET SNAP" : "MOTION", last.x, last.y + 16, MOTION_COLOR, tagFont, 15);
    ctx.globalAlpha = fade;
  }

  for (const p of spec.players) {
    const a = spec.assignments[p.id];
    const drawn = a?.role === "route" ? a.route?.pts : a?.role === "runner" ? a.run?.pts : null;
    if (!drawn?.length) continue;
    const isRun = a.role === "runner";
    const kind = isRun ? "run" : "route";
    const selected = ui.selectedId === p.id;
    const idle = !isRun && only && !only.has(p.id);
    // A route nobody runs on a run play shows only for the man picked, faint.
    if (idle && !selected) continue;
    const color = isRun ? RUN_COLOR : only ? (p.id === throwTo ? readColor(1) : RUN_COLOR) : readColor(reads.indexOf(p.id) + 1);
    const motion = motionOf(spec, p.id);
    const pts = [at(motion ? motion.path[motion.path.length - 1] : p.align), ...drawn.map(at)];
    const delay = isRun || only ? 0 : a.route.releaseDelay || 0;

    const rest = ui.selectedId && !ui.pitching ? 0.78 : fade;
    ctx.globalAlpha = idle ? 0.3 : selected ? (ui.armed === "route" || ui.armed === "run" ? 0.3 : 1) : rest;
    if (delay > 0.05) ctx.setLineDash(DELAY_DASH);
    const width = (selected ? 3.6 : isRun ? 4.4 : 2.8) * thin;
    if (fade === 1) strokePath(ctx, pts, EDGE, width + 2.6 * thin);
    strokePath(ctx, pts, color, isRun ? width + 1.2 * thin : width);
    if (isRun) strokePath(ctx, pts, "rgba(12,16,22,0.85)", 1.3 * thin);
    ctx.setLineDash(NO_DASH);

    const last = pts[pts.length - 1];
    if (drawn[drawn.length - 1].action === "sit") {
      ctx.fillStyle = color;
      ctx.strokeStyle = "#0b141d";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(last.x, last.y, small ? 4.5 : 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      arrowHead(ctx, pts, color, (selected || isRun ? 12 : 10) * (small ? 0.75 : 1));
    }
    if (delay > 0.05 && !small && fade === 1) {
      // Under the tags his token carries below him.
      const below = p.reportedEligible || p.label.length > 2 ? 15 : 0;
      const r = Math.max(6.5, Math.min(15, vp.scale * 0.62));
      tag(ctx, `HOLD +${delay.toFixed(1)}s`, pts[0].x, pts[0].y + r + 11 + below, color, tagFont);
    }

    if (selected) {
      if (idle) ctx.globalAlpha = 0.7;
      drawn.forEach((pt, i) => {
        const s = pts[i + 1];
        handle(ctx, s.x, s.y, color, isActive(p.id, kind, i), isRun ? "run" : pt.action, small);
        if (!isRun) tag(ctx, `${Math.round(pt.dy)}y`, s.x + 21, s.y, "#f4f5f6", `700 12px ${FACE}`, 15);
      });
    }
    ctx.globalAlpha = fade;
  }
  ctx.globalAlpha = 1;
}
