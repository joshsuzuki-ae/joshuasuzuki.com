// The drawn play: routes, run paths, motion and blocks. Repainted only when the
// play or the selection changes.
import { rpoOf } from "../sim/ball-steps.js";
import { screenX, screenY } from "./viewport.js";

const READ_PALETTE = ["#ff5a36", "#38bdf8", "#facc15", "#c084fc", "#34d399"];
export const readColor = (n) => (n >= 1 ? READ_PALETTE[(n - 1) % READ_PALETTE.length] : "#e2e8f0");

const MOTION_COLOR = "#facc15";
const RUN_COLOR = "#fde047";
const EDGE = "rgba(6,12,20,0.65)";
const TAG_BACK = "rgba(9,14,22,0.88)";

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

function strokePath(ctx, pts, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.stroke();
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
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - height / 2, w, height, 4);
  ctx.fill();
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
  ctx.strokeStyle = kind === "pullLead" ? "#f59e0b" : "#94a3b8";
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

// `ui.selectedId` shows that player's dots; `ui.armed` ("route", "run" or
// "motion") means his next click replaces that path, so it is drawn faint.
// `fade` under 1 shows the whole play faint, as it is under a running play.
export function paintChalk(ctx, vp, spec, ballX, los, ui, fade = 1) {
  const reads = passReads(spec);
  const throwTo = rpoOf(spec)?.toId;
  const small = vp.scale < 9;
  const thin = small ? 0.75 : 1;
  const at = (pt) => ({ x: screenX(vp, ballX + pt.dx), y: screenY(vp, los + pt.dy) });
  const isActive = (id, kind, idx) => ui.vertex?.playerId === id && ui.vertex.kind === kind && ui.vertex.idx === idx;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalAlpha = fade;

  for (const p of spec.players) {
    const a = spec.assignments[p.id];
    if (a?.role === "block") paintBlock(ctx, vp, ballX + p.align.dx, los + p.align.dy, a.block);
  }

  for (const step of spec.presnap || []) {
    if (step.kind !== "motion" || !step.path?.length) continue;
    const mover = spec.players.find((p) => p.id === step.playerId);
    if (!mover) continue;
    const selected = ui.selectedId === mover.id;
    const pts = [at(mover.align), ...step.path.map(at)];
    ctx.globalAlpha = selected && ui.armed === "motion" ? 0.3 : fade;
    ctx.setLineDash([7, 5]);
    strokePath(ctx, pts, MOTION_COLOR, 2.6 * thin);
    ctx.setLineDash([]);
    arrowHead(ctx, pts, MOTION_COLOR, 9);
    if (selected) step.path.forEach((_, i) => handle(ctx, pts[i + 1].x, pts[i + 1].y, MOTION_COLOR, isActive(mover.id, "motion", i), "run", small));
    const last = pts[pts.length - 1];
    tag(ctx, step.trigger === "snapOnCross" ? "JET SNAP" : "MOTION", last.x, last.y + 16, MOTION_COLOR, "800 10px system-ui, -apple-system, sans-serif", 15);
    ctx.globalAlpha = fade;
  }

  for (const p of spec.players) {
    const a = spec.assignments[p.id];
    const drawn = a?.role === "route" ? a.route?.pts : a?.role === "runner" ? a.run?.pts : null;
    if (!drawn?.length) continue;
    const isRun = a.role === "runner";
    const kind = isRun ? "run" : "route";
    const selected = ui.selectedId === p.id;
    const color = isRun ? RUN_COLOR : readColor(reads.indexOf(p.id) + 1 || (p.id === throwTo ? 1 : 0));
    const motion = motionOf(spec, p.id);
    const pts = [at(motion ? motion.path[motion.path.length - 1] : p.align), ...drawn.map(at)];
    const delay = isRun ? 0 : a.route.releaseDelay || 0;

    const rest = ui.selectedId && !ui.pitching ? 0.72 : fade;
    ctx.globalAlpha = selected ? (ui.armed === "route" || ui.armed === "run" ? 0.3 : 1) : rest;
    if (delay > 0.05) ctx.setLineDash([7, 5]);
    if (fade === 1) strokePath(ctx, pts, EDGE, (selected ? 6.2 : 5) * thin);
    strokePath(ctx, pts, color, (selected ? 3.6 : isRun ? 3.2 : 2.6) * thin);
    ctx.setLineDash([]);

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
      arrowHead(ctx, pts, color, (selected ? 12 : 10) * (small ? 0.75 : 1));
    }
    if (delay > 0.05 && !small) tag(ctx, `CHIP +${delay.toFixed(1)}s`, pts[0].x, pts[0].y + vp.scale * 0.6 + 12, "#fde68a", "700 9.5px system-ui, -apple-system, sans-serif");

    if (selected) {
      drawn.forEach((pt, i) => {
        const s = pts[i + 1];
        handle(ctx, s.x, s.y, color, isActive(p.id, kind, i), isRun ? "run" : pt.action, small);
        if (!isRun) tag(ctx, `${Math.round(pt.dy)}y`, s.x + 23, s.y, "#f8fafc", "700 10px ui-monospace, SFMono-Regular, Menlo, monospace", 15);
      });
    }
    ctx.globalAlpha = fade;
  }
  ctx.globalAlpha = 1;
}
